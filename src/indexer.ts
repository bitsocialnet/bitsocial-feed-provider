import type { IndexerTimeWindow } from './config.js';

/** One top-level post as the provider needs it; everything else the indexer returns is ignored. */
export interface Candidate {
  cid: string;
  communityAddress: string;
  /** Author-claimed creation time, unix seconds. */
  timestamp: number;
  /** When the indexer first saw the post, unix seconds; null on rows older than that column. */
  firstSeenAt: number | null;
  upvotes: number;
  downvotes: number;
  /** Removed by a moderator, deleted by its author, or taken down by the indexer operator. */
  hidden: boolean;
}

interface IndexerPost {
  cid: string;
  community_address: string;
  depth: number;
  timestamp: number;
  first_seen_at: number | null;
  upvote_count: number;
  downvote_count: number;
  removed?: number | boolean;
  deleted?: number | boolean;
  takedown?: number | boolean;
}

interface IndexerPage {
  posts: IndexerPost[];
  total: number;
}

const PAGE_SIZE = 100;

export async function fetchCandidates(
  indexerUrl: string,
  window: IndexerTimeWindow,
  maxPages: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url = `${indexerUrl}/api/posts?sort=new&time=${window}&limit=${PAGE_SIZE}&page=${page}`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`indexer answered ${res.status} for ${url}`);
    const body = (await res.json()) as IndexerPage;
    if (!Array.isArray(body.posts)) throw new Error(`indexer returned no posts array for ${url}`);

    for (const p of body.posts) {
      if (p.depth !== 0) continue;
      candidates.push({
        cid: p.cid,
        communityAddress: p.community_address,
        timestamp: p.timestamp,
        firstSeenAt: p.first_seen_at ?? null,
        upvotes: p.upvote_count,
        downvotes: p.downvote_count,
        hidden: Boolean(p.removed) || Boolean(p.deleted) || Boolean(p.takedown),
      });
    }
    if (body.posts.length < PAGE_SIZE || page * PAGE_SIZE >= body.total) break;
  }
  return candidates;
}
