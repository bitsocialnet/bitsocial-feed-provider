/** Time windows the indexer's /api/posts accepts. */
export const INDEXER_TIME_WINDOWS = ['hour', 'day', 'week', 'month', 'year', 'all'] as const;
export type IndexerTimeWindow = (typeof INDEXER_TIME_WINDOWS)[number];

export interface Config {
  host: string;
  port: number;
  /** Base URL of a bitsocial-indexer API, without a trailing slash. */
  indexerUrl: string;
  /** How far back candidate posts reach, in the indexer's own windows. */
  candidateWindow: IndexerTimeWindow;
  /** Upper bound on indexer pages (100 posts each) read per sampling pass. */
  candidateMaxPages: number;
  sampleIntervalMs: number;
  /** How long a ranking stays reachable through cursors after a newer one replaces it. */
  rankingTtlMs: number;
  dbPath: string;
  providerName: string;
}

function positiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a positive integer`);
  return n;
}

function timeWindow(value: string | undefined): IndexerTimeWindow {
  if (value === undefined || value === '') return 'year';
  if (!(INDEXER_TIME_WINDOWS as readonly string[]).includes(value)) {
    throw new Error(`CANDIDATE_WINDOW must be one of ${INDEXER_TIME_WINDOWS.join(', ')}`);
  }
  return value as IndexerTimeWindow;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    host: env.HOST || '127.0.0.1',
    port: positiveInt(env.PORT, 4310, 'PORT'),
    indexerUrl: (env.INDEXER_URL || 'https://api.seeditarchive.org').replace(/\/+$/, ''),
    candidateWindow: timeWindow(env.CANDIDATE_WINDOW),
    candidateMaxPages: positiveInt(env.CANDIDATE_MAX_PAGES, 20, 'CANDIDATE_MAX_PAGES'),
    sampleIntervalMs: positiveInt(env.SAMPLE_INTERVAL_MS, 60_000, 'SAMPLE_INTERVAL_MS'),
    rankingTtlMs: positiveInt(env.RANKING_TTL_MS, 30 * 60_000, 'RANKING_TTL_MS'),
    dbPath: env.DB_PATH || 'data/provider.db',
    providerName: env.PROVIDER_NAME || 'Bitsocial reference feed provider',
  };
}
