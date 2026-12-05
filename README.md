# token-radar-01-v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Hambaliii/token-radar-01-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Hambaliii/token-radar-01-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

This entry reads a sealed snapshot of protocols that record no token yet and produces a static dashboard that ranks them by expected launch value. Every number on the page — the ranking, the validation scores, the calibration of the launch odds — is computed from that one snapshot at run time, so the board argues for its own model on the same data it prices. The dashboard is plain HTML, CSS and JavaScript with no external references and renders fully offline. Each board row carries its full pricing equation, its priced peers, an odds-calibration table and its category context in the detail view, so any single number on the board can be traced back to the evidence that produced it.

## Method

**Comparables pricing.** Each untraded protocol is priced from traded protocols in the same category: the median market-cap-to-TVL ratio of its priced peers, with individual ratios winsorized to a fixed band so a single outlier cannot set a price. Rows with too few priced peers in their category fall back to the global ratio across all categories. No protocol name is ever a model input.

**Terms kept or dropped by held-out tests.** On top of the base value, three candidate terms are fitted — momentum (recent TVL change), seasoning (age, with a saturating curve), and breadth (number of chains). A term is kept only if it beats the simpler model on held-out data in two tests: a walk-forward split (fit on the oldest 60% of traded protocols, test on the newest 40%) and leave-one-category-out validation. Terms that fail either test are dropped, and the dashboard's validation band reports the fitted coefficients and the error improvements either way.

**Cohort launch odds.** Implied value is not expected value. Each row's launch odds are the share of same-category traded peers at least as old as the row that record a token, calibrated leave-one-out across the whole snapshot; expected value is implied value multiplied by those odds.

**Lanes.** Traded comparables and set-aside protocols (excluded categories, superseded versions, wrapped or staked products, exchange products) are kept in their own lanes, apart from the ranked board, so nothing silently disappears and nothing untradable inflates the ranking.

**Farm plans.** Every board row carries a six-step farm plan with chain-costed steps, a deposit, setup and weekly minutes, and a horizon in weeks. Dividing the row's expected value — scaled by a stated 3% farmer-share assumption — by the plan's total hours gives an expected-value-per-hour figure, so rows can be compared on effort as well as on size.

## Run it

```sh
node main.ts --input <snapshot.json> --output <dir>
```

Requires Node 22. Standard library only; there is nothing to install. The run writes the dashboard (including a generated data file) into the output directory. Open the generated `index.html` in a browser to read the board. The page also accepts `?detail=<slug>`, `?lane=traded`, `?lane=aside` and `?watchlist=1` parameters to open a deterministic initial view.

The licence is MIT (see LICENSE).

---
<sub>Entered on [make.fun](https://make.fun/?ref=jjjfbbvm&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
