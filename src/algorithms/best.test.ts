import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Candidate } from '../indexer.js';
import { effectiveTime, rankBest, velocityDelta, VELOCITY_WINDOW_S } from './best.js';

const NOW = 1_800_000_000;
const H = 3600;

const post = (cid: string, over: Partial<Candidate> = {}): Candidate => ({
  cid,
  communityAddress: 'a.bso',
  timestamp: NOW - 2 * H,
  firstSeenAt: NOW - 2 * H,
  upvotes: 0,
  downvotes: 0,
  hidden: false,
  ...over,
});

const order = (items: { commentCid: string }[]) => items.map((i) => i.commentCid);

test('with no votes the order is newest first', () => {
  const ranked = rankBest([post('old', { timestamp: NOW - 30 * H, firstSeenAt: NOW - 30 * H }), post('new')], new Map(), NOW);
  assert.deepEqual(order(ranked), ['new', 'old']);
});

test('votes outweigh a day of age at the documented rate', () => {
  // 3 net votes = log2(4) = 2 doublings, worth 48 hours of age.
  const voted = post('voted', { upvotes: 3, timestamp: NOW - 40 * H, firstSeenAt: NOW - 40 * H });
  const ranked = rankBest([voted, post('fresh', { timestamp: NOW, firstSeenAt: NOW })], new Map([['voted', 3]]), NOW);
  assert.deepEqual(order(ranked), ['voted', 'fresh']);
});

test('velocity lifts a post that is gaining votes now over one with the same total', () => {
  const t = NOW - 20 * H;
  const steady = post('steady', { upvotes: 8, timestamp: t, firstSeenAt: t });
  const rising = post('rising', { upvotes: 8, timestamp: t, firstSeenAt: t });
  const ranked = rankBest([steady, rising], new Map([['steady', 8], ['rising', 2]]), NOW);
  assert.deepEqual(order(ranked), ['rising', 'steady']);
  assert.deepEqual(ranked[0]?.reasons.map((r) => r.code), ['rising']);
});

test('downvoted posts sink below unvoted ones of the same age', () => {
  const ranked = rankBest([post('down', { downvotes: 5 }), post('zero')], new Map(), NOW);
  assert.deepEqual(order(ranked), ['zero', 'down']);
});

test('hidden posts are excluded', () => {
  assert.deepEqual(order(rankBest([post('gone', { hidden: true }), post('kept')], new Map(), NOW)), ['kept']);
});

test('a future-dated post is aged from when the indexer first saw it', () => {
  const c = post('future', { timestamp: NOW + 100 * H, firstSeenAt: NOW - 10 * H });
  assert.equal(effectiveTime(c), NOW - 10 * H);
  const ranked = rankBest([c, post('honest', { timestamp: NOW - 5 * H, firstSeenAt: NOW - 5 * H })], new Map(), NOW);
  assert.deepEqual(order(ranked), ['honest', 'future']);
});

test('velocity without an old sample counts only for posts younger than the window', () => {
  const young = post('young', { upvotes: 4, timestamp: NOW - H, firstSeenAt: NOW - H });
  const old = post('old', { upvotes: 4, timestamp: NOW - VELOCITY_WINDOW_S - H, firstSeenAt: NOW - VELOCITY_WINDOW_S - H });
  assert.equal(velocityDelta(young, undefined, NOW), 4);
  assert.equal(velocityDelta(old, undefined, NOW), 0);
  assert.equal(velocityDelta(old, 1, NOW), 3);
  assert.equal(velocityDelta(old, 6, NOW), 0, 'losing votes is not negative velocity');
});

test('ties break by time, then by cid, so the order is deterministic', () => {
  const ranked = rankBest([post('b'), post('a'), post('c', { timestamp: NOW - H, firstSeenAt: NOW - H })], new Map(), NOW);
  assert.deepEqual(order(ranked), ['c', 'a', 'b']);
});
