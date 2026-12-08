# Token Radar — which pre-token protocol is worth farming next

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ch3423368-cell/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ch3423368-cell/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC. It reads the sealed DefiLlama snapshot, finds the protocols that record no token and are not a wrapped, staked or bridged product of one that trades, and ranks them by what a launch would be worth — then shows a reader how to farm each one.

## What is different here

Most entries rank by TVL times a hand-picked multiple. This one **learns the multiple from the snapshot itself**: the 128 protocols that already trade with a positive market cap give a calibration set, and an OLS regression of log market cap on log TVL, 7-day growth, age and chain count — with shrunken per-category offsets — predicts each pre-token protocol's implied value. The model is validated out of sample (5-fold cross-validation and a held-out 20% split, against a TVL-only baseline), and every implied value carries a **90% bootstrap interval** from 200 seeded resamples, so the board shows its uncertainty instead of hiding it.

Each farm plan states what every step costs and how long it takes, prices an 8-week window, and turns it into a **net value per hour** under a stated scenario (5% of a launch's supply reaches farmers, split across a crowd proxied from TVL). The board covers all 198 protocols that pass the integrity screen — the 40 on the house watchlist plus the 158 early ones below the $50M floor.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22.18 or later (standard library only, no install). The program is deterministic: two runs write the same bytes. It writes `board.json`, `data.js`, `dashboard/` and `screenshots/` to the output directory, plus `dossier.json` built with the kit's `vendor/makefun-board.ts`.

Open `out/dashboard/index.html` in a browser (no network needed). Hash routes: `#/p/<slug>` opens a protocol's detail view, `#/f?cat=Lending&watch=1` opens a filtered board.

## Files

- `main.ts` — entrypoint: reads the snapshot, builds the board, writes the outputs.
- `lib/model.ts` — the calibrated value model, bootstrap intervals, farm plans.
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte.
- `dashboard/` — the static page (index.html, app.css, app.js), no network.
- `screenshots/` — the board, a protocol detail view, and a filtered view.

---

<sub>Entered on [make.fun](https://make.fun/?ref=witty-fox-72-4373&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
