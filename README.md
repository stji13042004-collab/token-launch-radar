# Token Launch Radar

Entry for make.fun bounty `token-radar-01` ("Build the best token launch radar").

A Node 22 program (standard library only, no network, deterministic) that reads the
sealed DefiLlama snapshot and writes a ranked board plus a static dashboard of
protocols that **record no token yet** — priced by what a launch would plausibly be
worth if their record stayed as it is, each with a concrete, costed farm plan.
It never predicts whether or when a token launches.

## Run

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# then open out/dashboard/index.html
node test.mjs <snapshot.json>   # model + gate-shape checks
```

Outputs: `board.json` (ranked rows), `data.js` (dashboard data, same run),
`dashboard/`, `screenshots/`, `dossier.json` (via `vendor/makefun-board.ts`).

## Model

- **Selection:** every watchlist slug (the floor) plus *every* eligible pre-token
  protocol below the $50M floor (the early radar). Above-floor protocols the house
  list excluded are set aside, not ranked — the snapshot hides `parentProtocol`, so
  the exclusion reason is invisible and guessing would pollute the board.
  Live-token protocols are never ranked; they are the pricing evidence.
- **Implied value** = TVL × category multiple × growth × age × chain breadth.
  The category multiple is the median market-cap/TVL of live-token protocols in
  that category, log-shrunk toward the global median by comp count `n/(n+5)`,
  clamped to [0.04, 0.90]. Growth is `1 + 0.28·tanh(change_7d/35)` (missing =
  0.97). Age is `0.82 + 0.18·(1 − exp(−days/900))` (unknown = 0.90). Breadth is
  `1 + 0.02·min(chains−1, 5)`. The low–high band reuses the comps' 25th/75th
  percentile multiples.
- **Farm priority** (0–100) is separate from rank: value, momentum, confidence,
  capital efficiency and an early-discovery bonus.
- **Farm plans:** 7 category-specific steps per protocol with capital tiers
  (test/core/serious), gas ranges, weekly cadence, review/exit criteria and
  claim-safety. One genuine wallet; no sybil or wash activity.

## Dashboard

Search, segment/category/chain/rising filters, six sorts, detail sheet with the
model waterfall and farm plan, 3-way compare, a model sandbox that re-prices and
re-ranks live, CSV export, hash deep-links (`#detail=<slug>`,
`#segment=early&category=Lending`). No network, no framework.

## License

MIT — see `LICENSE`.
