import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Candidate } from './indexer.js';
import { SampleStore } from './store.js';

const c = (cid: string, upvotes: number, downvotes = 0): Candidate => ({
  cid,
  communityAddress: 'a.bso',
  timestamp: 0,
  firstSeenAt: 0,
  upvotes,
  downvotes,
  hidden: false,
});

test('netVotesAt returns the newest count at or before the time asked', () => {
  const store = new SampleStore(':memory:');
  store.record([c('p', 1)], 100);
  store.record([c('p', 3, 1)], 200);
  assert.equal(store.netVotesAt(['p'], 99).get('p'), undefined);
  assert.equal(store.netVotesAt(['p'], 150).get('p'), 1);
  assert.equal(store.netVotesAt(['p'], 200).get('p'), 2);
});

test('unchanged counts do not add rows', () => {
  const store = new SampleStore(':memory:');
  store.record([c('p', 1)], 100);
  store.record([c('p', 1)], 200);
  store.record([c('p', 1)], 300);
  assert.equal(store.count(), 1);
  assert.equal(store.netVotesAt(['p'], 250).get('p'), 1);
});

test('prune keeps the baseline sample and everything after it', () => {
  const store = new SampleStore(':memory:');
  store.record([c('p', 1)], 100);
  store.record([c('p', 2)], 200);
  store.record([c('p', 5)], 400);
  store.prune(300);
  assert.equal(store.count(), 2);
  assert.equal(store.netVotesAt(['p'], 300).get('p'), 2);
  assert.equal(store.netVotesAt(['p'], 400).get('p'), 5);
});
