import { readFileSync } from 'node:fs';
import { loadConfig } from './config.js';
import { RankingCache } from './rankings.js';
import { startSampler } from './sampler.js';
import { buildServer } from './server.js';
import { SampleStore } from './store.js';

const config = loadConfig();
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

const store = new SampleStore(config.dbPath);
const cache = new RankingCache(config.rankingTtlMs);
const app = buildServer({ cache, providerName: config.providerName, providerVersion: version, logger: true });
const sampler = startSampler(config, store, cache, app.log);

await app.listen({ host: config.host, port: config.port });
app.log.info({ indexer: config.indexerUrl, window: config.candidateWindow }, 'feed provider ready');

const shutdown = async () => {
  sampler.stop();
  await app.close();
  store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
