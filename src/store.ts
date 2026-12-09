import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type { Candidate } from './indexer.js';

/**
 * Vote-count history. The indexer keeps only the latest counts, so velocity needs
 * the provider's own samples. A row is written when a post is first seen and
 * whenever its counts change; the count at any past time is the newest row at or
 * before it.
 */
export class SampleStore {
  private db: Database.Database;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS samples (
        cid        TEXT NOT NULL,
        sampled_at INTEGER NOT NULL,
        upvotes    INTEGER NOT NULL,
        downvotes  INTEGER NOT NULL,
        PRIMARY KEY (cid, sampled_at)
      );
    `);
  }

  /** Record the counts seen at `now` (unix seconds) for every candidate whose counts changed. */
  record(candidates: Candidate[], now: number): void {
    const latest = this.db.prepare<[string], { upvotes: number; downvotes: number }>(
      'SELECT upvotes, downvotes FROM samples WHERE cid = ? ORDER BY sampled_at DESC LIMIT 1',
    );
    const insert = this.db.prepare(
      'INSERT OR REPLACE INTO samples (cid, sampled_at, upvotes, downvotes) VALUES (?, ?, ?, ?)',
    );
    this.db.transaction(() => {
      for (const c of candidates) {
        const prev = latest.get(c.cid);
        if (prev && prev.upvotes === c.upvotes && prev.downvotes === c.downvotes) continue;
        insert.run(c.cid, now, c.upvotes, c.downvotes);
      }
    })();
  }

  /**
   * Net votes (up minus down) each post had at `at`, for posts with a sample at
   * or before that time. A post missing from the map has no known count then.
   */
  netVotesAt(cids: string[], at: number): Map<string, number> {
    const stmt = this.db.prepare<[string, number], { net: number }>(
      'SELECT upvotes - downvotes AS net FROM samples WHERE cid = ? AND sampled_at <= ? ORDER BY sampled_at DESC LIMIT 1',
    );
    const out = new Map<string, number>();
    for (const cid of cids) {
      const row = stmt.get(cid, at);
      if (row) out.set(cid, row.net);
    }
    return out;
  }

  /** Drop samples no longer needed to answer netVotesAt for any time at or after `cutoff`. */
  prune(cutoff: number): void {
    this.db
      .prepare(
        `DELETE FROM samples WHERE sampled_at < (
           SELECT MAX(s2.sampled_at) FROM samples s2
           WHERE s2.cid = samples.cid AND s2.sampled_at <= ?
         )`,
      )
      .run(cutoff);
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM samples').get() as { n: number }).n;
  }

  close(): void {
    this.db.close();
  }
}
