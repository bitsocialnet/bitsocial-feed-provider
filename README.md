# bitsocial-feed-provider

A reference implementation of a Bitsocial feed provider, and one provider among many. It exists so
that the feed-skeleton interface is tested against working code before anything is standardized.
It is not "the" Bitsocial feed provider, and nothing in the protocol depends on it: clients choose a
provider, or none, and any other implementation of the same interface is equally valid.

What a feed provider is, what it may and may not do, and how it relates to node RPC and indexers is
set out in [bitsocial-algorithms](https://github.com/bitsocialnet/bitsocial-algorithms), in
`DECISION.md`. The interface this code serves is `experiments/feed-skeleton-v0.md` in that
repository. Where the two disagree, the documents win and this code is the bug.

## What it does

It reads top-level posts from a [bitsocial-indexer](https://github.com/bitsocialnet/bitsocial-indexer)
API, records their vote counts over time in its own SQLite database, ranks them, and serves the
ranking as a feed skeleton over HTTP: references to signed posts plus provider and algorithm
identity, a cursor and coverage. It never serves post content; clients load and verify each post
themselves.

It offers one scope, `all` (every post the indexer covers), and one algorithm, `best` version 1.
`best` adds three terms in log space: net votes, net votes gained in the last six hours, and age,
where each day of age costs as much as doubling a post's votes. It uses no per-viewer input and no
model. A post's age is measured from the earlier of its claimed timestamp and the time the indexer
first saw it, so a future-dated post gains nothing.

The indexer stores only the latest vote counts, so vote velocity comes from this provider's own
samples. After a fresh start, velocity is known only for posts younger than six hours until six
hours of samples exist; older posts rank by votes and age alone in the meantime.

## Run it

Node 22.19 or later.

```sh
npm install
npm run dev
```

It listens on `http://127.0.0.1:4310` and by default reads Seedit's public archive at
`https://api.seeditarchive.org`, which indexes the same communities as Seedit's `/s/all`. The first
ranking is ready after one sampling pass, a few seconds after start.

```sh
curl 'http://127.0.0.1:4310/v0/skeleton?scope=all&algorithm=best&limit=5'
```

Configuration is through environment variables; see `.env.example`.

## Tests

```sh
npm test
npm run typecheck
```

## License

GPL-3.0-or-later.
