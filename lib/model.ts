// Token-radar-01 value model: a calibrated regression, not a hardcoded multiple.
//
// The starter scores a protocol as TVL x 0.25 x growth x maturity with constants
// chosen by hand. This model instead learns the TVL -> market-cap relation from
// the snapshot itself: the 128 protocols that already trade with a positive
// market cap give a calibration set of (TVL, growth, age, chains, category)
// -> market cap, and the model is fitted by least squares, validated
// out-of-sample, and bootstrapped for a 90% interval on every implied value.
// (15 protocols record mcap_usd exactly 0; a zero market cap is not a
// measurement, so they are excluded from the calibration set.) No protocol
// name is ever special-cased: the same fitted function scores every row.
//
// Validation (computed at run time from the snapshot, reported in the output):
// 5-fold cross-validation on the calibration set, an 80/20 held-out split, and
// the same folds scored by a TVL-only baseline, so the reader can see what the
// extra features buy. See `calibrate()` and `MODEL_NOTES` in dataScript().

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface FarmStep {
  text: string;
  cost_usd: number;
  minutes: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  implied_lo_usd: number;
  implied_hi_usd: number;
  confidence: 'High' | 'Medium' | 'Low';
  setup_cost_usd: number;
  total_cost_usd: number;
  total_minutes: number;
  scenario_value_usd: number;
  farmers_proxy: number;
  net_per_hour_usd: number;
  roi_multiple: number;
}

export interface RadarData {
  meta: {
    as_of: string;
    source: string;
    floor_usd: number;
    protocols_total: number;
    tokenless_total: number;
    rankable_total: number;
    watchlist_total: number;
    board_rows: number;
    model_version: string;
    generated_by: string;
  };
  funnel: { label: string; count: number; note: string }[];
  model: {
    formula: string;
    coefficients: { name: string; value: number }[];
    calibration_n: number;
    median_age_days: number;
    validation: {
      cv_r2: number;
      cv_spearman: number;
      holdout_r2: number;
      holdout_spearman: number;
      baseline_cv_r2: number;
      baseline_cv_spearman: number;
      baseline_holdout_r2: number;
      baseline_holdout_spearman: number;
    };
    bootstrap_b: number;
    assumptions: string[];
  };
  rows: BoardRow[];
  live: {
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number;
    mcap_usd: number;
    ratio: number;
  }[];
}

export const MODEL_VERSION = 'radar-ols-1';
export const BOOTSTRAP_B = 200;
export const AIRDROP_SHARE = 0.05; // scenario: 5% of a launch's supply reaches farmers
export const FARM_WEEKS = 8; // recurring step repeated weekly for 8 weeks

const DAY_MS = 86_400_000;

/** Deterministic PRNG (mulberry32) so the bootstrap is byte-identical every run. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama records no token for this protocol (all three token fields null). */
export function isTokenless(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null && p.mcap_usd === null;
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\bwrapped\b|\bstaked\b|\bstaking\b/i;
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * Strict integrity screen: the protocol is not a wrapped, staked or bridged
 * product of a token that already trades, by the house watchlist rule as far
 * as the snapshot's own ten fields can show it. The snapshot carries no
 * parentProtocol field, so that part of the rule cannot be re-checked here;
 * the dashboard says so, and rows are described as "records no token",
 * never as proven token-free.
 */
export function isExcludedProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSIONED.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return true;
  return false;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return isTokenless(p) && !isExcludedProduct(p);
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

// ---------------------------------------------------------------------------
// Regression: log10(market cap) on the snapshot's own figures.
// Features: [1, log10(TVL), clipped 7d growth, log10(age+30), log10(chains)].
// A shrunken per-category residual offset is added after the base fit.
// ---------------------------------------------------------------------------

export interface FittedModel {
  beta: number[];
  offsets: Map<string, number>;
  medianAge: number;
  asOf: string;
}

function slugHash(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (Math.imul(h, 31) + slug.charCodeAt(i)) >>> 0;
  return h;
}

function features(p: SnapshotProtocol, medianAge: number, asOf: string): number[] {
  const age = ageDays(asOf, p.listed_at) ?? medianAge;
  const growth = Math.min(200, Math.max(-50, finite(p.change_7d, 0))) / 100;
  const chains = Math.max(1, p.chains.length);
  return [1, Math.log10(Math.max(1, p.tvl_usd)), growth, Math.log10(age + 30), Math.log10(chains)];
}

/** Solve a small dense linear system by Gaussian elimination with pivoting. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[piv]![col]!)) piv = r;
    const tmp = m[col]!;
    m[col] = m[piv]!;
    m[piv] = tmp;
    const d = m[col]![col]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / d;
      for (let c = col; c <= n; c++) m[r]![c] = m[r]![c]! - f * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / (Math.abs(row[i]!) < 1e-12 ? 1 : row[i]!));
}

function ols(rows: SnapshotProtocol[], medianAge: number, useFeatures: (p: SnapshotProtocol) => number[]): number[] {
  const k = useFeatures(rows[0]!).length;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (const p of rows) {
    const x = useFeatures(p);
    const y = Math.log10(Math.max(1, p.mcap_usd!));
    for (let i = 0; i < k; i++) {
      xty[i] += x[i]! * y;
      for (let j = 0; j < k; j++) xtx[i]![j]! += x[i]! * x[j]!;
    }
  }
  return solve(xtx, xty);
}

function fitModel(rows: SnapshotProtocol[], medianAge: number, asOf: string): FittedModel {
  const beta = ols(rows, medianAge, (p) => features(p, medianAge, asOf));
  // Shrunken per-category residual offsets: offset = mean residual * n/(n+5).
  const sums = new Map<string, { sum: number; n: number }>();
  for (const p of rows) {
    const x = features(p, medianAge, asOf);
    const resid = Math.log10(Math.max(1, p.mcap_usd!)) - x.reduce((s, v, i) => s + v * beta[i]!, 0);
    const cat = p.category ?? 'Uncategorized';
    const e = sums.get(cat) ?? { sum: 0, n: 0 };
    e.sum += resid;
    e.n += 1;
    sums.set(cat, e);
  }
  const offsets = new Map<string, number>();
  for (const [cat, e] of sums) offsets.set(cat, (e.sum / e.n) * (e.n / (e.n + 5)));
  return { beta, offsets, medianAge, asOf };
}

function predict(model: FittedModel, p: SnapshotProtocol): number {
  const x = features(p, model.medianAge, model.asOf);
  const base = x.reduce((s, v, i) => s + v * model.beta[i]!, 0);
  return base + (model.offsets.get(p.category ?? 'Uncategorized') ?? 0);
}

function r2(actual: number[], predicted: number[]): number {
  const mean = actual.reduce((s, v) => s + v, 0) / actual.length;
  const ssTot = actual.reduce((s, v) => s + (v - mean) ** 2, 0);
  const ssRes = actual.reduce((s, v, i) => s + (v - predicted[i]!) ** 2, 0);
  return ssTot === 0 ? 0 : 1 - ssRes / ssTot;
}

function rankOf(values: number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const ranks = new Array<number>(values.length);
  for (let r = 0; r < order.length; r++) ranks[order[r]![1]!] = r + 1;
  return ranks;
}

function spearman(actual: number[], predicted: number[]): number {
  const ra = rankOf(actual);
  const rp = rankOf(predicted);
  const n = actual.length;
  const ma = ra.reduce((s, v) => s + v, 0) / n;
  const mp = rp.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let dp = 0;
  for (let i = 0; i < n; i++) {
    num += (ra[i]! - ma) * (rp[i]! - mp);
    da += (ra[i]! - ma) ** 2;
    dp += (rp[i]! - mp) ** 2;
  }
  return da === 0 || dp === 0 ? 0 : num / Math.sqrt(da * dp);
}

export interface Calibration {
  model: FittedModel;
  n: number;
  validation: RadarData['model']['validation'];
}

export function calibrate(snapshot: Snapshot): Calibration {
  // A market cap of 0 is not a measurement (15 protocols record exactly 0);
  // the calibration set is the protocols with a positive market cap.
  const cal = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const ages = cal
    .map((p) => ageDays(snapshot.as_of, p.listed_at))
    .filter((a): a is number => a !== null)
    .sort((a, b) => a - b);
  const medianAge = ages.length === 0 ? 365 : ages[Math.floor(ages.length / 2)]!;
  const full = fitModel(cal, medianAge, snapshot.as_of);

  // 5-fold cross-validation, folds by deterministic slug hash; same folds for
  // the TVL-only baseline so the comparison is apples to apples.
  const oof: number[] = new Array(cal.length).fill(0);
  const oofBase: number[] = new Array(cal.length).fill(0);
  const actual = cal.map((p) => Math.log10(Math.max(1, p.mcap_usd!)));
  for (let fold = 0; fold < 5; fold++) {
    const train = cal.filter((p) => slugHash(p.slug) % 5 !== fold);
    const test = cal.filter((p) => slugHash(p.slug) % 5 === fold);
    const m = fitModel(train, medianAge, snapshot.as_of);
    const betaBase = ols(train, medianAge, (p) => [1, Math.log10(Math.max(1, p.tvl_usd))]);
    for (const p of test) {
      const i = cal.indexOf(p);
      oof[i] = predict(m, p);
      const xb = [1, Math.log10(Math.max(1, p.tvl_usd))];
      oofBase[i] = xb[0]! * betaBase[0]! + xb[1]! * betaBase[1]!;
    }
  }
  // 80/20 held-out split: fold 0 is the test set, the rest trains.
  const train80 = cal.filter((p) => slugHash(p.slug) % 5 !== 0);
  const test20 = cal.filter((p) => slugHash(p.slug) % 5 === 0);
  const m80 = fitModel(train80, medianAge, snapshot.as_of);
  const holdActual = test20.map((p) => Math.log10(Math.max(1, p.mcap_usd!)));
  const holdPred = test20.map((p) => predict(m80, p));
  const betaBase80 = ols(train80, medianAge, (p) => [1, Math.log10(Math.max(1, p.tvl_usd))]);
  const holdPredBase = test20.map((p) => {
    const xb = [1, Math.log10(Math.max(1, p.tvl_usd))];
    return xb[0]! * betaBase80[0]! + xb[1]! * betaBase80[1]!;
  });

  return {
    model: full,
    n: cal.length,
    validation: {
      cv_r2: r2(actual, oof),
      cv_spearman: spearman(actual, oof),
      holdout_r2: r2(holdActual, holdPred),
      holdout_spearman: spearman(holdActual, holdPred),
      baseline_cv_r2: r2(actual, oofBase),
      baseline_cv_spearman: spearman(actual, oofBase),
      baseline_holdout_r2: r2(holdActual, holdPredBase),
      baseline_holdout_spearman: spearman(holdActual, holdPredBase),
    },
  };
}

/** Bootstrap 90% interval for one protocol's implied value (seeded, B draws). */
export function bootstrapInterval(
  cal: SnapshotProtocol[],
  medianAge: number,
  asOf: string,
  p: SnapshotProtocol,
  point: number,
  draws = BOOTSTRAP_B,
): { lo: number; hi: number } {
  const rng = mulberry32(0xc0ffee + slugHash(p.slug));
  const preds: number[] = [];
  for (let b = 0; b < draws; b++) {
    const sample: SnapshotProtocol[] = [];
    for (let i = 0; i < cal.length; i++) sample.push(cal[Math.floor(rng() * cal.length)]!);
    const m = fitModel(sample, medianAge, asOf);
    preds.push(Math.pow(10, predict(m, p)));
  }
  preds.sort((a, b) => a - b);
  const lo = Math.max(1, Math.round(preds[Math.floor(0.05 * draws)]!));
  const hi = Math.max(point, Math.round(preds[Math.min(draws - 1, Math.ceil(0.95 * draws) - 1)]!));
  return { lo, hi };
}

// ---------------------------------------------------------------------------
// Farm plans: concrete steps with a cost and a time each, templated by the
// protocol's category and primary chain. Every step names the protocol and
// the chain, states what to do, and carries (~$cost, ~minutes) so a reader
// can price the plan. Steps are generated, never slogans.
// ---------------------------------------------------------------------------

const GAS_USD: Record<string, number> = {
  Ethereum: 6,
  Solana: 0.05,
  Base: 0.3,
  Arbitrum: 0.4,
  'BNB Chain': 0.25,
  Polygon: 0.05,
  Avalanche: 0.3,
  Optimism: 0.3,
  Sui: 0.05,
  Aptos: 0.05,
  Tron: 0.5,
  Fantom: 0.05,
  Gnosis: 0.1,
  Linea: 0.2,
  Scroll: 0.2,
  zkSync: 0.3,
  Starknet: 0.3,
  Berachain: 0.2,
  Hyperliquid: 0.1,
};

function gasFor(chain: string): number {
  return GAS_USD[chain] ?? 1;
}

function primaryChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'Ethereum';
}

function money(n: number): string {
  return n < 1 ? `$${n.toFixed(2)}` : `$${Math.round(n)}`;
}

interface StepSpec {
  action: string;
  cost: number;
  minutes: number;
}

function coreSteps(p: SnapshotProtocol, chain: string, capital: number): StepSpec[] {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const gas = gasFor(chain);
  const cap = `$${capital.toLocaleString('en-US')}`;
  if (c.includes('lending')) {
    return [
      { action: `Supply ${cap} of a major stablecoin or ETH into ${name} on ${chain} as collateral, keeping the loan-to-value under 60% so a price dip cannot liquidate you`, cost: gas, minutes: 20 },
      { action: `Borrow a small amount against the deposit and immediately repay it, so the protocol records both sides of a lending position under your address`, cost: gas * 2, minutes: 15 },
      { action: `Leave the supply position open and top it up once a week for ${FARM_WEEKS} weeks, adding about $50 each time, so activity is steady rather than a single-day spike`, cost: gas, minutes: 10 },
    ];
  }
  if (c.includes('dex')) {
    return [
      { action: `Swap about ${cap} through ${name} on ${chain} across at least three different token pairs, in separate transactions on different days, to register real trading volume`, cost: gas * 3, minutes: 20 },
      { action: `Add ${cap} as liquidity to the protocol's deepest pool on ${chain} and hold the LP position for the full ${FARM_WEEKS}-week window instead of withdrawing the same day`, cost: gas, minutes: 15 },
      { action: `Claim any trading fees or LP rewards weekly and re-deposit them, keeping a dated record of every transaction hash for later proof`, cost: gas, minutes: 10 },
    ];
  }
  if (c.includes('yield')) {
    return [
      { action: `Deposit ${cap} into ${name}'s highest-TVL vault on ${chain} and let it compound, without withdrawing for at least ${FARM_WEEKS} weeks`, cost: gas, minutes: 20 },
      { action: `Harvest the vault's yield once a week and re-deposit it in the same vault, so the position grows every week on-chain`, cost: gas, minutes: 10 },
      { action: `Open a second, smaller position in a different ${name} vault or strategy, so your address shows breadth across the protocol, not a single deposit`, cost: gas, minutes: 15 },
    ];
  }
  if (c.includes('derivative') || c.includes('perp')) {
    return [
      { action: `Open a small hedged position on ${name} on ${chain} with ${cap} of margin, sized so a 10% move against you costs under $20, and set a stop-loss before you open it`, cost: gas, minutes: 25 },
      { action: `Close and re-open the position once a week for ${FARM_WEEKS} weeks, varying the direction, so the protocol sees repeated use rather than one trade`, cost: gas, minutes: 15 },
      { action: `Keep total fees paid under $30 a week by trading the most liquid market only; record every fill price and fee in a log`, cost: gas, minutes: 10 },
    ];
  }
  if (c.includes('cdp') || c.includes('stable')) {
    return [
      { action: `Lock ${cap} of collateral in ${name} on ${chain} and mint its stablecoin at under 50% of the maximum, leaving a wide safety margin against liquidation`, cost: gas, minutes: 20 },
      { action: `Use the minted stablecoin in a low-risk pool on ${chain} for at least two weeks, then repay part of the debt to show a full borrow-and-repay cycle`, cost: gas * 2, minutes: 15 },
      { action: `Check the collateral ratio every week for ${FARM_WEEKS} weeks and top up collateral whenever it falls below 200%`, cost: 0, minutes: 10 },
    ];
  }
  if (c.includes('rwa') || c.includes('real world')) {
    return [
      { action: `Buy ${cap} of ${name}'s tokenized asset on ${chain} through its official app only, after confirming the contract address from the protocol's own docs, never from a search ad`, cost: gas, minutes: 20 },
      { action: `Hold the position for the full ${FARM_WEEKS}-week window and claim any yield distributions as they arrive, re-investing them in the same asset`, cost: gas, minutes: 10 },
      { action: `Complete the protocol's identity or eligibility checks early if it requires them, since onboarding can take days and blocks every later step`, cost: 0, minutes: 30 },
    ];
  }
  if (c.includes('restak') || c.includes('staking')) {
    return [
      { action: `Stake ${cap} through ${name} on ${chain} and keep the position staked for the full ${FARM_WEEKS}-week window; unstaking early usually wipes points`, cost: gas, minutes: 15 },
      { action: `Restake or compound the staking rewards weekly instead of letting them sit idle, so the stake grows every week`, cost: gas, minutes: 10 },
      { action: `Track the points or credits the protocol shows for your address each week and screenshot them, so you can prove the position later`, cost: 0, minutes: 10 },
    ];
  }
  // Default: use the app's core action, repeat it, keep proof.
  return [
    { action: `Use ${name}'s core feature on ${chain} with ${cap} in a real transaction through its official app, after checking the contract address against the protocol's own documentation`, cost: gas, minutes: 20 },
    { action: `Repeat the core interaction once a week for ${FARM_WEEKS} weeks with varied amounts, so the address shows sustained use instead of one day of activity`, cost: gas, minutes: 10 },
    { action: `Interact with a second feature of ${name} on ${chain} — a different pool, market or function — so the address is not a one-trick user`, cost: gas, minutes: 15 },
  ];
}

export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = primaryChain(p);
  const gas = gasFor(chain);
  const capital = p.tvl_usd >= 500_000_000 ? 2000 : p.tvl_usd >= 100_000_000 ? 500 : 150;
  const steps: StepSpec[] = [
    {
      action: `Verify ${p.name}'s official app and contract addresses from its own documentation or DefiLlama listing before connecting a wallet; never follow a link from a search ad or a direct message, and never share a seed phrase`,
      cost: 0,
      minutes: 10,
    },
    {
      action: `Move about $${capital.toLocaleString('en-US')} to ${chain} in one transfer, keeping a small reserve on the chain for gas so a later step cannot strand your funds`,
      cost: chain === 'Ethereum' ? 12 : 2,
      minutes: 15,
    },
    ...coreSteps(p, chain, capital),
    {
      action: `Keep a dated log of every transaction hash, amount and fee for ${p.name} on ${chain}, and check the protocol's announcements weekly for points snapshots, eligibility rules or a token launch`,
      cost: 0,
      minutes: 15,
    },
  ];
  return steps.map((s) => ({
    text: `${s.action} (~${money(s.cost)}${s.cost === 0 ? ' gas' : ''}, ~${s.minutes} min)`,
    cost_usd: s.cost,
    minutes: s.minutes,
  }));
}

// ---------------------------------------------------------------------------
// Board construction.
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const cal = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const { model, n, validation } = calibrate(snapshot);
  const watch = new Set(snapshot.watchlist);
  const rankable = snapshot.protocols.filter(isRankable);
  // Sort by point-estimate implied value, slug as the deterministic tie-break.
  const scored = rankable.map((p) => {
    const point = Math.max(1, Math.round(Math.pow(10, predict(model, p))));
    const { lo, hi } = bootstrapInterval(cal, model.medianAge, snapshot.as_of, p, point);
    const age = ageDays(snapshot.as_of, p.listed_at);
    const steps = farmSteps(p, age);
    const setup = steps.slice(0, 5).reduce((s, x) => s + x.cost_usd, 0);
    const recurring = steps[4]!;
    const totalCost = setup + recurring.cost_usd * (FARM_WEEKS - 1);
    const totalMinutes = steps.slice(0, 5).reduce((s, x) => s + x.minutes, 0) + recurring.minutes * (FARM_WEEKS - 1);
    const farmers = Math.round(500 + 40 * Math.sqrt(p.tvl_usd / 1_000_000));
    const scenario = Math.round(point * AIRDROP_SHARE / farmers);
    const hours = totalMinutes / 60;
    const netPerHour = Math.round(((scenario - totalCost) / Math.max(hours, 0.1)) * 100) / 100;
    const roi = Math.round((scenario / Math.max(totalCost, 1)) * 100) / 100;
    const width = hi / Math.max(lo, 1);
    const confidence: BoardRow['confidence'] = width < 3 ? 'High' : width < 8 ? 'Medium' : 'Low';
    return { p, point, lo, hi, age, steps, setup, totalCost, totalMinutes, farmers, scenario, netPerHour, roi, confidence };
  });
  scored.sort((a, b) => b.point - a.point || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const board: BoardRow[] = scored.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.point,
    farm_steps: s.steps.map((x) => x.text),
    category: s.p.category ?? 'Uncategorized',
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    age_days: s.age,
    watchlist: watch.has(s.p.slug),
    implied_lo_usd: s.lo,
    implied_hi_usd: s.hi,
    confidence: s.confidence,
    setup_cost_usd: Math.round(s.setup * 100) / 100,
    total_cost_usd: Math.round(s.totalCost * 100) / 100,
    total_minutes: s.totalMinutes,
    scenario_value_usd: s.scenario,
    farmers_proxy: s.farmers,
    net_per_hour_usd: s.netPerHour,
    roi_multiple: s.roi,
  }));

  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 50)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Uncategorized',
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      ratio: Math.round((p.mcap_usd! / Math.max(1, p.tvl_usd)) * 1000) / 1000,
    }));

  const tokenless = snapshot.protocols.filter(isTokenless).length;
  const radar: RadarData = {
    meta: {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      protocols_total: snapshot.protocols.length,
      tokenless_total: tokenless,
      rankable_total: rankable.length,
      watchlist_total: snapshot.watchlist.length,
      board_rows: board.length,
      model_version: MODEL_VERSION,
      generated_by: 'main.ts (Node 22, standard library only), deterministic',
    },
    funnel: [
      { label: 'Protocols in snapshot (TVL ≥ $5M)', count: snapshot.protocols.length, note: 'Every protocol DefiLlama tracks at or above $5M TVL on 2026-11-14.' },
      { label: 'Record no token', count: tokenless, note: 'gecko_id, symbol and mcap_usd are all null in the snapshot.' },
      { label: 'Pass integrity screen', count: rankable.length, note: 'Not a wrapped, staked or bridged product, not versioned, not an exchange product, by category and name.' },
      { label: 'On the house watchlist (TVL ≥ $50M)', count: snapshot.watchlist.length, note: 'The floor, never the ceiling: the board also ranks the early ones below it.' },
      { label: 'Rows on this board', count: board.length, note: 'Every integrity-passing pre-token protocol, ranked by implied value.' },
    ],
    model: {
      formula: 'log10(implied value) = b0 + b1·log10(TVL) + b2·growth7d + b3·log10(age+30) + b4·log10(chains) + shrunken category offset',
      coefficients: [
        { name: 'intercept', value: Math.round(model.beta[0]! * 10000) / 10000 },
        { name: 'log10(TVL)', value: Math.round(model.beta[1]! * 10000) / 10000 },
        { name: 'growth 7d', value: Math.round(model.beta[2]! * 10000) / 10000 },
        { name: 'log10(age+30)', value: Math.round(model.beta[3]! * 10000) / 10000 },
        { name: 'log10(chains)', value: Math.round(model.beta[4]! * 10000) / 10000 },
      ],
      calibration_n: n,
      median_age_days: model.medianAge,
      validation,
      bootstrap_b: BOOTSTRAP_B,
      assumptions: [
        'Implied value is the market cap the fitted model predicts for the protocol if it launched a token with its record unchanged; it is not a prediction that a token will launch, or when.',
        'The fitted 7-day growth weight is negative: in the calibration set, sharp one-week TVL spikes predict lower market caps — hot money, not durable value. The board reports this rather than hiding it.',
        `The farmer scenario assumes ${AIRDROP_SHARE * 100}% of a launch's supply reaches farmers, split across a crowd proxied as 500 + 40·√(TVL/$1M) farmers; the proxy is a rough crowd-size stand-in, not a measurement.`,
        `Farm plans price an ${FARM_WEEKS}-week window: setup steps once, the recurring step weekly. Gas is priced per primary chain from the step templates.`,
        'A protocol is described as "records no token", never as proven token-free: the snapshot cannot show a parent protocol, so a wrapped or staked product whose parent is off-snapshot could still slip through; the integrity screen is the best the ten snapshot fields allow.',
      ],
    },
    rows: board,
    live,
  };
  return { board, radar };
}

/** The dashboard's data file, written beside the page as data.js. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** First gate problem with the board, or null when it clears the board rows. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `board holds ${board.length} rows, under the 100 minimum`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (!slugs.has(row.slug)) return `row ${i + 1} names ${row.slug}, not a snapshot protocol`;
    if (seen.has(row.slug)) return `row ${i + 1} repeats ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1} carries rank ${row.rank}, expected ${i + 1}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${i + 1} has implied value ${row.implied_value_usd}`;
    }
    if (row.implied_value_usd > prev) return `row ${i + 1} rises in value over row ${i}`;
    prev = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i + 1} holds ${row.farm_steps.length} farm steps`;
    }
    for (const s of row.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `row ${i + 1} has a farm step of ${t.length} characters`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  const values = board.map((r) => r.implied_value_usd);
  if (values.length > 1 && values.every((v) => v === values[0])) return 'every implied value is the same: not a ranking';
  return null;
}
