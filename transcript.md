# Build transcript — token launch radar (make.fun bounty token-radar-01)

Build-only record: the entry was built in this session; it has NOT been submitted
and no GitHub repository has been created yet.

## 1. Rules and kit (2026-12-08)

- Read the bounty page (https://make.fun/bounty/token-radar-01): $1,325 total,
  $1,000 for 1st place, 10 places paid, deadline 2026-12-14 10:00 UTC
  (18:00 Beijing). Deliverables and gate rules confirmed from the page and
  from GET /api/competitions/token-radar-01/requirements.
- Downloaded the kit from https://make.fun/c/token-radar-01/kit and unpacked it
  to kit/token-radar-01-kit/. Read the sealed snapshot
  (input/snapshot.json: 758 protocols, 40 on the watchlist, as_of 2026-11-14,
  floor $50,000,000) and the starter's main.ts / lib/model.ts / dashboard as
  reference for the required I/O contract only. The starter's model
  (TVL x 0.25 x growth x maturity, constants chosen by hand) was NOT reused.

## 2. Model (lib/model.ts, written in this session)

- Replaced the hand-picked multiple with an OLS regression calibrated on the
  snapshot itself: log10(market cap) on log10(TVL), clipped 7-day growth,
  log10(age+30) and log10(chain count), plus shrunken per-category residual
  offsets. Calibration set: the 128 protocols that already trade with a
  positive market cap (15 protocols record mcap_usd exactly 0; a zero market
  cap is not a measurement, so they are excluded — an earlier build included
  them as log10(1) = 0 and the fit was badly distorted, CV R² 0.050).
- Final validation numbers printed by the program at run time: 5-fold CV
  R² 0.172, rank correlation 0.412; held-out 20% R² 0.249, rank correlation
  0.519; TVL-only baseline CV R² 0.179, rank 0.422, held-out R² 0.181, rank
  0.386. The extra features add little beyond TVL on cross-validation and
  beat it on the held-out split; the board reports both numbers instead of
  claiming more. The fitted 7-day growth weight is negative: in the
  calibration set, sharp one-week TVL spikes predict lower market caps
  (hot money, not durable value); the dashboard's assumptions list says so.
- Validation computed at run time: 5-fold cross-validation (deterministic
  slug-hash folds) and an 80/20 held-out split, each also scored by a
  TVL-only baseline so the gain over a TVL table is visible.
- Uncertainty: 200-draw bootstrap (seeded mulberry32) gives a 90% interval
  per implied value, shown on the board and in the detail view.
- Integrity screen: tokenless (gecko_id, symbol and mcap_usd all null) and
  not a wrapped/staked/bridged product, by category and name, following the
  house watchlist rule as far as the snapshot's ten fields allow. 198
  protocols pass (40 watchlist + 158 below the floor); all 198 are ranked.
- Farm plans: category-templated concrete steps, each with a cost and a time,
  priced over an 8-week window, with a net-value-per-hour scenario metric
  under a stated 5% supply assumption and a crowd-size proxy.

## 3. Program (main.ts, written in this session)

- Reads the snapshot from --input (default /input), writes board.json,
  data.js, dashboard/ and screenshots/ to MAKEFUN_OUTPUT_DIR (default
  /output), then dossier.json via the kit's vendor/makefun-board.ts
  (copied byte for byte, sha256 verified against the kit).
- Deterministic: seeded bootstrap, slug tie-breaks, no clock or environment
  value in any output. Self-checks the board against the gate's board rows
  before writing.

## 4. Dashboard (dashboard/index.html, app.css, app.js, written in this session)

- Static page, no network: board with search, category/chain filters,
  watchlist toggle and six sort modes; click a row for the detail view with
  implied value, 90% interval, costs and the full farm plan; methodology
  panel with the formula, coefficients and validation numbers; a reference
  table of the 50 largest already-trading protocols.
- Hash routes (#/p/<slug>, #/f?...) so screenshots open exact views.
- Total dashboard source kept under the 64 KiB dossier-text cap.

## 5. Screenshots

- Taken with headless Chromium (Playwright, Scrapling venv) at 1440x900
  from the generated dashboard: 1-board.png (board), 2-detail.png (detail
  view of the rank-1 protocol), 3-filtered.png (filtered board).

## 6. Checks

- Ran main.ts twice; outputs byte-identical (determinism check): board.json,
  data.js, dossier.json, dashboard/ and screenshots/ all identical across
  runs (compared with cmp).
- Ran a local gate validator replicating the scorer's seven rows
  (dashboard files, board file, sorted-by-value, coverage, farm steps,
  screenshots, dossier_matches via buildDossier): all pass.
- The kit's `check` command needs the transcript bundle, which is made at
  submission time by the parent agent; it was not run here.

## 7. Fixes made while verifying (same session)

- Dashboard table: the implied-value cell overflowed its column (value,
  interval bar and range ran together on one nowrap line). Fixed by stacking
  the cell (value, block interval bar, block range), a colgroup with fixed
  layout, and shortening the column header to "Implied value".
- Dashboard hash routing: there was no `hashchange` listener, so opening
  #/p/<slug> or #/f?... by changing the hash on an already-loaded page did
  nothing (fresh loads worked). Added the listener; readHash now also clears
  the selected protocol on #/f routes so the filtered screenshot shows the
  filter, not a stale detail.
- Screenshots were re-taken after the fixes and visually inspected:
  1-board.png (board with funnel and methodology), 2-detail.png (Steakhouse
  Financial detail, rank #1), 3-filtered.png (Lending, sorted by net/hour,
  16 of 198 protocols). All 1440x900 PNG, each under the 512 KiB cap.
- Gate validator bug found and fixed during verification: buildDossier
  returns a Uint8Array, so comparing it to the dossier string always failed;
  the validator now compares bytes (Buffer.compare). The dossier itself was
  byte-identical all along.
