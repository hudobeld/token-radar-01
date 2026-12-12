# Token Radar — token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/hudobeld/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/hudobeld/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot, ranks the
rankable pre-token protocols by what a token launch would be worth if the
record stayed as it is, and gives every ranked protocol a concrete
seven-step farm plan with capital, hold window and weekly time. Live-token
protocols are kept apart and shown at their real market caps.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

Node 22+ (standard library only, no install). `main.ts` reads the snapshot,
writes `out/board.json`, `out/data.js`, copies `dashboard/` and
`screenshots/` into `out/`, and writes `out/dossier.json` with
`vendor/makefun-board.ts`. Two runs write byte-identical output.

Serve the built dashboard locally and open it in a browser:

```sh
node serve.mjs out
```

Then open the printed address. Screenshots live in `screenshots/`: the board,
a protocol detail view and a filtered view.

## The model (radar-3)

```
implied value = TVL × shrunk category multiple × smooth growth × maturity
```

- **Category multiple** — the median market-cap / TVL of live-token
  protocols in the same category when it has at least 3 live samples,
  computed at run time from the snapshot and shrunk toward the global live
  median by sample size (weight n/(n+1)). Thinner categories use the global
  median. Clamped to 0.05–1.50. The board shows each multiple's live
  sample and confidence, so thin categories move the value less.
- **Growth multiplier** — 1 + 0.55 × tanh(clamp(7d TVL change, −60%,
  +120%) / 90). It follows seven-day growth smoothly; no reported change
  counts as 0%.
- **Maturity multiplier** — 0.55 + 0.45 × (1 − exp(−age / 540)), so a
  protocol tracked longer with no token recorded scores higher, with
  diminishing returns. Unknown age counts as 365 days.

The board ranks every rankable pre-token protocol: the snapshot's whole
watchlist plus further pre-token protocols below and above the watchlist
floor. Pre-token products of a token that already trades are set aside by
one record-visible rule for every row — excluded categories, versioned
names, wrapped/staked/staking names and exchange-branded names. The
dashboard's coverage audit is computed at run time, so the counts it
states always match the board it renders. One limit the snapshot forces:
each record carries ten fields and no parent-protocol field, so a product
of another protocol whose own record does not name it as one cannot be
excluded automatically; the dashboard's Model page says so plainly.

## Farm plans

Each row carries 7 steps, each ending with its cost and time, plus a
board-visible summary: farm capital, hold days, weekly minutes, gas tier,
action family and model confidence. Steps are derived from the protocol's
own record: the action follows its category family (lending supply/borrow,
DEX liquidity, vault deposit, RWA mint-and-hold, derivatives margin,
stable mint/redeem, prediction position, staking, bridge use, payments,
governance, and so on); gas follows its main chain; capital follows its
TVL; the hold window follows its age and seven-day change. Every plan also
covers a clean wallet, a weekly qualifying action, a mid-hold review,
checking the protocol's own points page before claiming, never paying to
claim, keeping a farm log, and unwinding after the review if no season is
shown.

## The dashboard

Dark "radar" theme, system fonts only, zero network: all data comes from
`window.RADAR` in `data.js`, rendered client-side. Three views:

- **Board** — sortable columns, text search, category / chain / minimum-TVL
  filters, watchlist-only switch, paged at 50 rows with "Show more". The
  board shows implied value beside farm capital, hold days and model
  confidence. Click a row for the detail drawer: full fields, the model
  breakdown with raw and shrunk multiples, and the 7 farm steps.
- **Live tokens** — the top 30 live-token protocols by market cap, labelled
  as market values, never implied values.
- **Model & method** — the formula, the runtime coverage audit, the
  category-multiple table with raw medians, samples and confidence, how to
  read the board, and the disclaimer.

URL parameters set the initial state (used for the screenshots):
`?tab=live|model`, `?detail=<slug>`, `?filter=watchlist`,
`?category=RWA`, `?chain=Ethereum`, `?q=<text>`, `?mintvl=50000000`.

## Wording

A protocol on the board "records no token" in the snapshot — never "has no
token". The snapshot is DefiLlama's record, not proof, and implied value is
this entry's own claim: it does not predict whether or when a token is issued.

## Layout

```
main.ts                  entrypoint (Node stdlib only)
lib/model.ts             value model, farm plans, audit counts, snapshot parsing, board self-check
vendor/makefun-board.ts  make.fun dossier library (copied byte-for-byte from the kit)
dashboard/               index.html, app.css, app.js (static, no network)
screenshots/             1-board.png, 2-detail.png, 3-filtered.png
LICENSE                  MIT (from the kit starter)
```
