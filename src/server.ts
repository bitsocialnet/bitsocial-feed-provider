import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { BEST_ID } from './algorithms/best.js';
import { CursorError, decodeCursor, encodeCursor, type Ranking, type RankingCache } from './rankings.js';

const ALGORITHMS = new Set([BEST_ID]);
const SCOPES = new Set(['all']);

interface SkeletonQuery {
  scope: string;
  algorithm: string;
  limit: number;
  cursor?: string;
}

const skeletonQuerySchema = {
  type: 'object',
  required: ['scope', 'algorithm'],
  properties: {
    scope: { type: 'string' },
    algorithm: { type: 'string' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
    cursor: { type: 'string', maxLength: 512 },
  },
} as const;

function sendError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

export interface ServerOptions {
  cache: RankingCache;
  providerName: string;
  providerVersion: string;
  logger?: boolean;
}

export function buildServer({ cache, providerName, providerVersion, logger = false }: ServerOptions): FastifyInstance {
  const app = Fastify({ logger: logger ? { level: process.env.LOG_LEVEL ?? 'info' } : false });

  // v0 has no credentials, so any origin may read it (feed-skeleton-v0.md, "Transport").
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
  });

  app.setErrorHandler((err: { validation?: unknown; message: string; statusCode?: number }, _req, reply) => {
    if (err.validation) return sendError(reply, 400, 'invalid_request', err.message);
    app.log.error(err);
    return sendError(reply, 500, 'internal_error', 'internal error');
  });

  app.setNotFoundHandler((_req, reply) => sendError(reply, 404, 'not_found', 'no such endpoint'));

  app.get('/v0/skeleton', { schema: { querystring: skeletonQuerySchema } }, async (req, reply) => {
    const q = req.query as SkeletonQuery;
    if (!SCOPES.has(q.scope)) return sendError(reply, 400, 'unsupported_scope', `scope "${q.scope}" is not supported; use "all"`);
    if (!ALGORITHMS.has(q.algorithm)) return sendError(reply, 400, 'unknown_algorithm', `algorithm "${q.algorithm}" is not offered here`);

    let ranking: Ranking | undefined;
    let offset = 0;
    if (q.cursor !== undefined) {
      try {
        const decoded = decodeCursor(q.cursor, q.algorithm);
        ranking = cache.get(decoded.rankingId);
        offset = decoded.offset;
        if (!ranking) throw new CursorError('expired_cursor');
      } catch (err) {
        if (!(err instanceof CursorError)) throw err;
        return sendError(reply, err.code === 'expired_cursor' ? 410 : 400, err.code, err.message);
      }
    } else {
      ranking = cache.latestFor(q.algorithm);
      if (!ranking) return sendError(reply, 503, 'not_ready', 'the provider has not sampled its candidates yet');
    }

    const end = offset + q.limit;
    return {
      provider: { name: providerName, version: providerVersion },
      algorithm: { id: ranking.algorithmId, version: ranking.algorithmVersion },
      generatedAt: ranking.generatedAt,
      items: ranking.items.slice(offset, end),
      cursor: end < ranking.items.length ? encodeCursor(ranking.algorithmId, ranking.id, end) : null,
      coverage: ranking.coverage,
    };
  });

  return app;
}
