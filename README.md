[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Syafriip/makefun-token-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Syafriip/makefun-token-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar — entry

A token launch radar over a sealed DefiLlama snapshot: it finds the protocols that record no token, ranks them by implied launch value, and hands in a static dashboard (board, per-protocol detail, filters) plus a farm plan for every row.

The model (radar-2, in `lib/model.ts`) calibrates its own prices from the snapshot: each category's multiple is the median market-cap-to-TVL ratio of that category's already-traded protocols (at least five, or the board falls back to the global median), then adjusts for seven-day TVL momentum and for how long the protocol has run with no token. Every row carries the multiple it was priced with and the comp set behind it, so any price on the board can be audited back to the snapshot's own figures. Language discipline: a protocol "records no token" — the snapshot is an index, not a proof — and an implied value is this board's own claim, not a prediction.

Run: `node main.ts --input <snapshot.json|dir>` with `MAKEFUN_OUTPUT_DIR` set (Node 22+, standard library only). It writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output directory.
