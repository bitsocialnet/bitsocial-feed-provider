import type { Candidate } from '../indexer.js';

export const BEST_ID = 'best';
/** Bump on any change to the constants or the formula, so clients can tell rankings apart. */
export const BEST_VERSION = '1';

/** Vote velocity is the change in net votes over this window. */
export const VELOCITY_WINDOW_S = 6 * 3600;
/** Each this many hours of age costs as much as doubling a post's net votes. */
const AGE_HOURS_PER_DOUBLING = 24;
const NEW_POST_HOURS = 6;
const RISING_MIN_DELTA = 2;
const POPULAR_MIN_NET = 10;

export interface Reason {
  code: string;
  text: string;
}

export interface RankedItem {
  communityAddress: string;
  commentCid: string;
  score: number;
  reasons: Reason[];
}

const signedLog2 = (n: number): number => Math.sign(n) * Math.log2(1 + Math.abs(n));

/**
 * The creation time the score trusts. The post's own timestamp is author-claimed,
 * so a post cannot look newer than the moment the indexer first saw it.
 */
export function effectiveTime(c: Candidate): number {
  return c.firstSeenAt === null ? c.timestamp : Math.min(c.timestamp, c.firstSeenAt);
}

/**
 * Net votes gained over the velocity window, or 0 when the count at the start of
 * the window is unknown. A post created inside the window started at 0, so all
 * its votes are recent even without an older sample.
 */
export function velocityDelta(c: Candidate, netAtWindowStart: number | undefined, now: number): number {
  const net = c.upvotes - c.downvotes;
  if (netAtWindowStart !== undefined) return Math.max(0, net - netAtWindowStart);
  if (effectiveTime(c) >= now - VELOCITY_WINDOW_S) return Math.max(0, net);
  return 0;
}

/**
 * `best` v1: votes, vote velocity and recency, added in log space as Reddit's
 * `hot` does, so the order is stable under negative scores and the terms trade
 * off at fixed rates. No per-viewer input.
 */
export function rankBest(candidates: Candidate[], netAtWindowStart: Map<string, number>, now: number): RankedItem[] {
  const scored = candidates
    .filter((c) => !c.hidden)
    .map((c) => {
      const net = c.upvotes - c.downvotes;
      const delta = velocityDelta(c, netAtWindowStart.get(c.cid), now);
      const ageHours = Math.max(0, now - effectiveTime(c)) / 3600;
      const score = signedLog2(net) + Math.log2(1 + delta) - ageHours / AGE_HOURS_PER_DOUBLING;

      const reasons: Reason[] = [];
      if (delta >= RISING_MIN_DELTA) reasons.push({ code: 'rising', text: `+${delta} net votes in the last 6 hours` });
      if (net >= POPULAR_MIN_NET) reasons.push({ code: 'popular', text: `${net} net votes` });
      if (ageHours < NEW_POST_HOURS) reasons.push({ code: 'new', text: 'Posted in the last 6 hours' });

      return { c, score, time: effectiveTime(c), reasons };
    });

  scored.sort((a, b) => b.score - a.score || b.time - a.time || (a.c.cid < b.c.cid ? -1 : a.c.cid > b.c.cid ? 1 : 0));

  return scored.map(({ c, score, reasons }) => ({
    communityAddress: c.communityAddress,
    commentCid: c.cid,
    score: Math.round(score * 1000) / 1000,
    reasons,
  }));
}
