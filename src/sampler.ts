import { BEST_ID, BEST_VERSION, rankBest, VELOCITY_WINDOW_S } from './algorithms/best.js';
import type { Config } from './config.js';
import { fetchCandidates } from './indexer.js';
import type { RankingCache } from './rankings.js';
import type { SampleStore } from './store.js';

interface Logger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/**
 * One pass: read candidates from the indexer, record their vote counts, rank
 * them and publish the ranking. A failed pass leaves the previous ranking in
 * place; its coverage.sampledAt shows how stale it is.
 */
export async function samplePass(
  config: Pick<Config, 'indexerUrl' | 'candidateWindow' | 'candidateMaxPages'>,
  store: SampleStore,
  cache: RankingCache,
  nowS: () => number = () => Math.floor(Date.now() / 1000),
  fetchImpl: typeof fetch = fetch,
): Promise<{ candidates: number }> {
  const candidates = await fetchCandidates(config.indexerUrl, config.candidateWindow, config.candidateMaxPages, fetchImpl);
  const now = nowS();
  store.record(candidates, now);
  const windowStart = now - VELOCITY_WINDOW_S;
  store.prune(windowStart);
  const baselines = store.netVotesAt(
    candidates.map((c) => c.cid),
    windowStart,
  );
  const items = rankBest(candidates, baselines, now);
  cache.publish({
    algorithmId: BEST_ID,
    algorithmVersion: BEST_VERSION,
    generatedAt: now,
    items,
    coverage: {
      communities: new Set(candidates.map((c) => c.communityAddress)).size,
      candidates: candidates.length,
      sampledAt: now,
    },
  });
  return { candidates: candidates.length };
}

export function startSampler(
  config: Config,
  store: SampleStore,
  cache: RankingCache,
  log: Logger,
): { stop: () => void } {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  const tick = async () => {
    try {
      const { candidates } = await samplePass(config, store, cache);
      log.info({ candidates, samples: store.count() }, 'sample pass done');
    } catch (err) {
      log.error({ err }, 'sample pass failed; keeping the previous ranking');
    }
    if (!stopped) timer = setTimeout(tick, config.sampleIntervalMs);
  };
  void tick();

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
