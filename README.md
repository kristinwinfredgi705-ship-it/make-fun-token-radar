# make-fun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kristinwinfredgi705-ship-it/make-fun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kristinwinfredgi705-ship-it/make-fun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Launch Radar** — a token launch radar built for the make.fun bounty
"Build the best token launch radar" (`token-radar-01`).

It reads the sealed DefiLlama snapshot, finds every protocol that records
no token and is not a wrapped, staked or bridged product of a token that
already trades, and ranks every one of them — 195 on this snapshot,
covering the full 40-protocol watchlist plus the early candidates below
the $50M floor — by implied launch value. Each row carries a concrete farm plan with working-capital budget
and duration.

## The value model

```
implied value = TVL × category multiple × momentum × maturity × breadth × risk discount
```

- **Category multiple** — calibrated inside the snapshot: the median
  market-cap / TVL ratio of same-category protocols whose token already
  trades, shrunk toward the global median when the peer sample is thin.
  The dashboard prints the calibration table, so the multiples are shown,
  not hidden.
- **Momentum** — the 7-day TVL change, damped and clamped.
- **Maturity** — how long the protocol has run while recording no token.
- **Breadth** — chain count, log-scaled.
- **Risk discount** — single-chain concentration, sharp outflows, youth
  and a small TVL base all discount the headline number, and so does a
  vertical inflow spike (one incentivised wallet can print it); each
  protocol also gets an A–D risk grade with the itemised reasons behind
  it, a model-confidence score, and a scenario band around the implied
  value that widens as the peer sample thins and snapshot fields go
  missing (unreported 7-day change or listing date are flagged, never
  silently assumed away).

Selection is tiered and labelled: every watchlist protocol is on the
board even if the candidate filter would exclude it, then launch
candidates fill the board; only a snapshot with too few candidates for a
valid board admits labelled fallback rows (no-token products first,
token-bearing protocols last, priced by their recorded market cap and
marked as already trading).

Farm plans are category playbooks (curated vaults, lending, DEX liquidity,
RWA holding, restaking, chain activity, prediction markets, insurance,
indexes…) parameterised by the protocol's own chains and size tier, each
stating money, cadence, duration and a risk-control exit rule.

The dashboard is a static page with no network access: search, category /
chain / set / risk / minimum-TVL filters with a reset, eight sort orders
(including safest-first and scenario-band upside), signal tags
(Watchlist, Momentum, Spike check, Steady TVL, Long overdue,
Multi-chain…), and a detail view for every protocol showing the value
build-up factor by factor, the risk grade's reasons, any data gaps, and
its farm plan. "Records no token" is DefiLlama's record, never proof that
none exists; the board predicts neither whether nor when a token is
issued, and nothing here is financial advice.

## Run it

Requires Node.js 22.18 or later. No dependencies, no network.

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

That writes `out/board.json` (the ranked board), `out/data.js` (the same
board for the page), copies `dashboard/` and `screenshots/` into `out/`,
and writes `out/dossier.json` with `buildDossier` from
`vendor/makefun-board.ts`. Open `out/dashboard/index.html` in a browser.
In the grader the program reads `/input/snapshot.json` and writes
`/output` with no arguments. Two runs write identical bytes.

Layout: `main.ts` (entry program), `lib/model.ts` (candidate filter,
calibration, scoring, farm plans), `dashboard/` (`index.html`, `app.css`,
`app.js`), `screenshots/` (board, detail view, filtered view),
`vendor/makefun-board.ts` (the kit's dossier library).

## License

MIT — see `LICENSE`.

---

Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
for the `token-radar-01` bounty.
