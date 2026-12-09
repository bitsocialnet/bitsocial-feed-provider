import type { RankedItem } from './algorithms/best.js';

export interface Coverage {
  communities: number;
  candidates: number;
  sampledAt: number;
}

export interface Ranking {
  id: string;
  algorithmId: string;
  algorithmVersion: string;
  /** Unix seconds. */
  generatedAt: number;
  items: RankedItem[];
  coverage: Coverage;
}

interface CursorPayload {
  a: string;
  r: string;
  o: number;
}

export class CursorError extends Error {
  constructor(readonly code: 'invalid_cursor' | 'expired_cursor') {
    super(code === 'invalid_cursor' ? 'cursor is not one this provider issued' : 'the ranking behind this cursor has expired');
  }
}

export function encodeCursor(algorithmId: string, rankingId: string, offset: number): string {
  const payload: CursorPayload = { a: algorithmId, r: rankingId, o: offset };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

export function decodeCursor(cursor: string, algorithmId: string): { rankingId: string; offset: number } {
  let payload: Partial<CursorPayload>;
  try {
    payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<CursorPayload>;
  } catch {
    throw new CursorError('invalid_cursor');
  }
  if (
    payload === null ||
    typeof payload !== 'object' ||
    payload.a !== algorithmId ||
    typeof payload.r !== 'string' ||
    !Number.isInteger(payload.o) ||
    (payload.o as number) < 0
  ) {
    throw new CursorError('invalid_cursor');
  }
  return { rankingId: payload.r, offset: payload.o as number };
}

/**
 * Holds the latest ranking per algorithm plus recent ones that cursors still
 * point at, so later pages keep the order of the first while scores move.
 */
export class RankingCache {
  private latest = new Map<string, Ranking>();
  private byId = new Map<string, { ranking: Ranking; replacedAt: number | null }>();
  private seq = 0;

  constructor(private ttlMs: number, private nowMs: () => number = Date.now) {}

  publish(ranking: Omit<Ranking, 'id'>): Ranking {
    const full: Ranking = { ...ranking, id: `${ranking.generatedAt.toString(36)}.${(this.seq++).toString(36)}` };
    const previous = this.latest.get(full.algorithmId);
    if (previous) {
      const entry = this.byId.get(previous.id);
      if (entry) entry.replacedAt = this.nowMs();
    }
    this.latest.set(full.algorithmId, full);
    this.byId.set(full.id, { ranking: full, replacedAt: null });
    this.evict();
    return full;
  }

  latestFor(algorithmId: string): Ranking | undefined {
    return this.latest.get(algorithmId);
  }

  get(rankingId: string): Ranking | undefined {
    this.evict();
    return this.byId.get(rankingId)?.ranking;
  }

  private evict(): void {
    const now = this.nowMs();
    for (const [id, entry] of this.byId) {
      if (entry.replacedAt !== null && now - entry.replacedAt > this.ttlMs) this.byId.delete(id);
    }
  }
}
