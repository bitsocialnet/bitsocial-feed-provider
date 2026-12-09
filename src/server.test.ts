import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BEST_ID, BEST_VERSION } from './algorithms/best.js';
import { RankingCache } from './rankings.js';
import { samplePass } from './sampler.js';
import { buildServer } from './server.js';
import { SampleStore } from './store.js';

const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ communityAddress: 'a.bso', commentCid: `cid${i}`, score: -i, reasons: [] }));

function setup(n = 30) {
  let nowMs = 1_000_000;
  const cache = new RankingCache(60_000, () => nowMs);
  const publish = (generatedAt: number, count: number) =>
    cache.publish({
      algorithmId: BEST_ID,
      algorithmVersion: BEST_VERSION,
      generatedAt,
      items: items(count),
      coverage: { communities: 1, candidates: count, sampledAt: generatedAt },
    });
  publish(1000, n);
  const app = buildServer({ cache, providerName: 'test provider', providerVersion: '0.0.0' });
  return { app, publish, advance: (ms: number) => (nowMs += ms) };
}

const get = (app: ReturnType<typeof setup>['app'], qs: string) => app.inject({ method: 'GET', url: `/v0/skeleton?${qs}` });

test('first page carries identity, items, cursor, coverage and CORS', async () => {
  const { app } = setup();
  const res = await get(app, 'scope=all&algorithm=best&limit=10');
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['access-control-allow-origin'], '*');
  const body = res.json();
  assert.deepEqual(body.provider, { name: 'test provider', version: '0.0.0' });
  assert.deepEqual(body.algorithm, { id: 'best', version: BEST_VERSION });
  assert.equal(body.generatedAt, 1000);
  assert.equal(body.items.length, 10);
  assert.equal(body.items[0].commentCid, 'cid0');
  assert.equal(typeof body.cursor, 'string');
  assert.deepEqual(body.coverage, { communities: 1, candidates: 30, sampledAt: 1000 });
});

test('cursors keep the first page\'s ranking after a newer one is published', async () => {
  const { app, publish } = setup();
  const first = (await get(app, 'scope=all&algorithm=best&limit=25')).json();
  publish(2000, 3);
  const second = (await get(app, `scope=all&algorithm=best&limit=25&cursor=${first.cursor}`)).json();
  assert.equal(second.generatedAt, 1000);
  assert.deepEqual(second.items.map((i: { commentCid: string }) => i.commentCid), ['cid25', 'cid26', 'cid27', 'cid28', 'cid29']);
  assert.equal(second.cursor, null);
  const fresh = (await get(app, 'scope=all&algorithm=best')).json();
  assert.equal(fresh.generatedAt, 2000);
});

test('a cursor expires once its ranking has been replaced for longer than the TTL', async () => {
  const { app, publish, advance } = setup();
  const first = (await get(app, 'scope=all&algorithm=best&limit=5')).json();
  publish(2000, 3);
  advance(60_001);
  const res = await get(app, `scope=all&algorithm=best&cursor=${first.cursor}`);
  assert.equal(res.statusCode, 410);
  assert.equal(res.json().error.code, 'expired_cursor');
});

test('request errors use the documented codes', async () => {
  const { app } = setup();
  const cases: [string, number, string][] = [
    ['scope=home&algorithm=best', 400, 'unsupported_scope'],
    ['scope=all&algorithm=hot', 400, 'unknown_algorithm'],
    ['scope=all&algorithm=best&cursor=bm90LWpzb24', 400, 'invalid_cursor'],
    ['scope=all&algorithm=best&limit=0', 400, 'invalid_request'],
    ['algorithm=best', 400, 'invalid_request'],
  ];
  for (const [qs, status, code] of cases) {
    const res = await get(app, qs);
    assert.equal(res.statusCode, status, qs);
    assert.equal(res.json().error.code, code, qs);
    assert.equal(res.headers['access-control-allow-origin'], '*', qs);
  }
});

test('not_ready before the first sample pass', async () => {
  const app = buildServer({ cache: new RankingCache(60_000), providerName: 'p', providerVersion: '0' });
  const res = await get(app, 'scope=all&algorithm=best');
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, 'not_ready');
});

test('a sample pass pages through the indexer and ranks top-level posts', async () => {
  const urls: string[] = [];
  const page = (n: number, from: number) =>
    Array.from({ length: n }, (_, i) => ({
      cid: `q${from + i}`,
      community_address: i % 2 ? 'a.bso' : 'b.bso',
      depth: 0,
      timestamp: 5000 - (from + i),
      first_seen_at: 5000 - (from + i),
      upvote_count: from + i === 150 ? 9 : 0,
      downvote_count: 0,
      removed: from + i === 0 ? 1 : 0,
    }));
  const fakeFetch = (async (url: string) => {
    urls.push(url);
    const pageNo = Number(new URL(url).searchParams.get('page'));
    const posts = pageNo === 1 ? page(100, 0) : page(60, 100);
    return new Response(JSON.stringify({ posts, total: 160, page: pageNo, limit: 100 }));
  }) as typeof fetch;

  const store = new SampleStore(':memory:');
  const cache = new RankingCache(60_000);
  const { candidates } = await samplePass(
    { indexerUrl: 'https://indexer.test', candidateWindow: 'year', candidateMaxPages: 20 },
    store,
    cache,
    () => 5000,
    fakeFetch,
  );
  assert.equal(candidates, 160);
  assert.equal(urls.length, 2);
  assert.match(urls[0] ?? '', /sort=new&time=year&limit=100&page=1$/);
  const ranking = cache.latestFor('best');
  assert.equal(ranking?.items.length, 159, 'the removed post is dropped');
  assert.equal(ranking?.items[0]?.commentCid, 'q150', 'the voted post leads');
  assert.equal(ranking?.coverage.communities, 2);
});
