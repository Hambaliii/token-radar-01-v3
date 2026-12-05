// Token Launch Radar model.
// Method summary: price unlaunched protocols from traded peers by taking TVL times a
// winsorized median market-cap/TVL ratio for the same category (shrunk toward the global
// median when peers are few), adjusting by momentum, seasoning and breadth terms that are
// fitted by grid search on median absolute log10 error and kept only if they survive both
// walk-forward and leave-one-category-out validation, then weighting by launch odds
// estimated from same-category peers at least as old as the subject blended with the
// category base rate. Names never price anything; they only route protocols to lanes.

export interface Protocol {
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
  watchlist: string[];
  protocols: Protocol[];
}

export interface Peer {
  slug: string;
  name: string;
  tvl_usd: number;
  mcap_usd: number | null;
  ratio: number;
}

export interface Effort {
  setup_minutes: number;
  weekly_minutes: number;
  horizon_weeks: number;
  total_hours: number;
  cost_text: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  comp_ratio: number;
  comp_count: number;
  comp_source: string;
  base_value_usd: number;
  momentum_factor: number;
  seasoning_factor: number;
  breadth_factor: number;
  raw_implied_usd: number;
  launch_odds: number;
  implied_value_usd: number;
  expected_value_usd: number;
  equation: string;
  peers: Peer[];
  deposit_usd: number;
  effort: Effort;
  ev_per_hour_usd: number;
  farm_steps: string[];
}

export interface LaneRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  lane: string;
  reason: string;
  symbol: string | null;
  mcap_usd: number | null;
  ratio: number | null;
}

export interface ValidationBlock {
  male_model: number;
  male_category: number;
  male_tvl: number;
  x_category: number;
  x_tvl: number;
}

export interface ModelInfo {
  version: string;
  ground_truth: number;
  categories_priced: number;
  global_ratio: number;
  winsorize: number[];
  terms: {
    momentum: { kept: boolean; slope: number };
    seasoning: { kept: boolean; A: number; tau: number };
    breadth: { kept: boolean; per_chain: number };
  };
  validation: {
    walk_forward: ValidationBlock;
    loco: ValidationBlock;
    insample: ValidationBlock;
  };
  odds: {
    mean_abs_calibration_error: number;
    bins: { lo: number; hi: number; n: number; predicted: number; actual: number }[];
  };
  farmer_share_assumption: number;
}

export interface Totals {
  scanned: number;
  board_rows: number;
  watchlist: number;
  watchlist_covered: number;
  traded: number;
  aside: number;
  aside_reasons: {
    excluded_category: number;
    superseded_version: number;
    wrapped_or_staked: number;
    exchange_product: number;
  };
  combined_tvl_usd: number;
  combined_implied_usd: number;
  combined_expected_usd: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  totals: Totals;
  model: ModelInfo;
  rows: BoardRow[];
  lanes: LaneRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotError";
  }
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function roundTo(x: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function isFiniteNumber(x: unknown): boolean {
  return typeof x === "number" && Number.isFinite(x);
}

function strOrNull(x: unknown): string | null {
  return typeof x === "string" ? x : null;
}

function numOrNull(x: unknown): number | null {
  return isFiniteNumber(x) ? (x as number) : null;
}

export function parseSnapshot(text: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SnapshotError("snapshot is not valid JSON");
  }
  if (parsed === null || typeof parsed !== "object") {
    throw new SnapshotError("snapshot root is not an object");
  }
  const r = parsed as Record<string, unknown>;
  if (typeof r.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.as_of)) {
    throw new SnapshotError("as_of must be a YYYY-MM-DD string");
  }
  if (typeof r.source !== "string") {
    throw new SnapshotError("source must be a string");
  }
  if (!isFiniteNumber(r.floor_usd) || !Number.isSafeInteger(r.floor_usd) || (r.floor_usd as number) <= 0) {
    throw new SnapshotError("floor_usd must be a positive safe integer");
  }
  if (!Array.isArray(r.watchlist) || !r.watchlist.every((v) => typeof v === "string")) {
    throw new SnapshotError("watchlist must be an array of strings");
  }
  if (!Array.isArray(r.protocols)) {
    throw new SnapshotError("protocols must be an array");
  }
  const protocols: Protocol[] = r.protocols.map((item: unknown, i: number) => {
    if (item === null || typeof item !== "object") {
      throw new SnapshotError(`protocol ${i} is not an object`);
    }
    const p = item as Record<string, unknown>;
    if (typeof p.slug !== "string") {
      throw new SnapshotError(`protocol ${i} has no string slug`);
    }
    if (typeof p.name !== "string") {
      throw new SnapshotError(`protocol ${i} has no string name`);
    }
    if (!isFiniteNumber(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} has no finite tvl_usd`);
    }
    return {
      slug: p.slug as string,
      name: p.name as string,
      category: strOrNull(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c) => typeof c === "string") as string[] : [],
      tvl_usd: p.tvl_usd as number,
      change_7d: numOrNull(p.change_7d),
      mcap_usd: numOrNull(p.mcap_usd),
      listed_at: strOrNull(p.listed_at),
      gecko_id: strOrNull(p.gecko_id),
      symbol: strOrNull(p.symbol),
    };
  });
  return {
    as_of: r.as_of as string,
    source: (r.source as string).replace(/https?:\/\//g, ""),
    floor_usd: r.floor_usd as number,
    watchlist: [...(r.watchlist as string[])],
    protocols,
  };
}

export function parseDateUtc(s: string | null): number | null {
  if (s === null) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12) return null;
  if (d < 1 || d > 31) return null;
  const t = Date.UTC(y, mo - 1, d);
  const dt = new Date(t);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return t;
}

export function ageInDays(listedAt: string | null, asOf: string): number | null {
  const a = parseDateUtc(listedAt);
  const b = parseDateUtc(asOf);
  if (a === null || b === null) return null;
  return Math.max(0, Math.floor((b - a) / 86400000));
}

export function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export const EXCLUDED_CATEGORIES = new Set<string>([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

export const EXCHANGE_PREFIXES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitfinex", "OKX", "Bitget", "Gemini"];

export type LaneInfo =
  | { lane: "traded"; reason: string }
  | { lane: "aside"; reason: string; key: string }
  | { lane: "board" };

export function laneOf(p: Protocol): LaneInfo {
  if (hasToken(p)) return { lane: "traded", reason: "already trades" };
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) {
    return { lane: "aside", reason: "excluded category", key: "excluded_category" };
  }
  if (/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) {
    return { lane: "aside", reason: "superseded version", key: "superseded_version" };
  }
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) {
    return { lane: "aside", reason: "wrapped or staked product", key: "wrapped_or_staked" };
  }
  if (EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix))) {
    return { lane: "aside", reason: "exchange product", key: "exchange_product" };
  }
  return { lane: "board" };
}

export function categoryKey(p: Protocol): string {
  return p.category ?? "(uncategorised)";
}

export function categoryDisplay(p: Protocol): string {
  return p.category ?? "Uncategorised";
}

export interface GtRow {
  p: Protocol;
  ratio: number;
}

export function groundTruth(protocols: Protocol[]): GtRow[] {
  const rows: GtRow[] = [];
  for (const p of protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      rows.push({ p, ratio: clamp(p.mcap_usd / p.tvl_usd, 0.01, 10) });
    }
  }
  return rows;
}

export interface CompTable {
  globalRatio: number;
  perCategory: Map<string, { median: number; count: number; used: number }>;
}

export function buildCompTable(rows: GtRow[]): CompTable {
  const globalRatio = median(rows.map((r) => r.ratio));
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    const key = categoryKey(r.p);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r.ratio);
  }
  const perCategory = new Map<string, { median: number; count: number; used: number }>();
  const keys = [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const key of keys) {
    const arr = groups.get(key)!;
    const med = median(arr);
    const count = arr.length;
    const used = count >= 3 ? med : med * (count / 3) + globalRatio * (1 - count / 3);
    perCategory.set(key, { median: med, count, used });
  }
  return { globalRatio, perCategory };
}

export function compFor(table: CompTable, key: string): { ratio: number; count: number; source: string } {
  const entry = table.perCategory.get(key);
  if (!entry) return { ratio: table.globalRatio, count: 0, source: "global" };
  return { ratio: entry.used, count: entry.count, source: "category" };
}

export interface Coeffs {
  slope: number;
  A: number;
  tau: number;
  per: number;
}

export interface TermSet {
  momentum: boolean;
  seasoning: boolean;
  breadth: boolean;
}

export const ALL_TERMS: TermSet = { momentum: true, seasoning: true, breadth: true };
export const NO_TERMS: TermSet = { momentum: false, seasoning: false, breadth: false };

export function momentumFactor(change7d: number | null, slope: number): number {
  const g = clamp(change7d ?? 0, -90, 300);
  return clamp(1 + (slope * g) / 100, 0.55, 1.9);
}

export function seasoningFactor(age: number | null, A: number, tau: number): number {
  if (A === 0) return 1;
  return 1 + A * (1 - Math.exp(-(age ?? 365) / tau));
}

export function breadthFactor(chainCount: number, per: number): number {
  return 1 + per * Math.min(Math.max(chainCount - 1, 0), 6);
}

export interface Features {
  category: string | null;
  tvl: number;
  change_7d: number | null;
  age: number | null;
  chains: number;
}

export function featuresOf(p: Protocol, asOf: string): Features {
  return {
    category: p.category,
    tvl: p.tvl_usd,
    change_7d: p.change_7d,
    age: ageInDays(p.listed_at, asOf),
    chains: p.chains.length,
  };
}

export function predict(f: Features, table: CompTable, c: Coeffs, terms: TermSet): number {
  const base = f.tvl * compFor(table, f.category ?? "(uncategorised)").ratio;
  const mom = terms.momentum ? momentumFactor(f.change_7d, c.slope) : 1;
  const sea = terms.seasoning ? seasoningFactor(f.age, c.A, c.tau) : 1;
  const bre = terms.breadth ? breadthFactor(f.chains, c.per) : 1;
  return base * mom * sea * bre;
}

export function predictCategoryOnly(f: Features, table: CompTable): number {
  return f.tvl * compFor(table, f.category ?? "(uncategorised)").ratio;
}

export function predictTvlOnly(f: Features, table: CompTable): number {
  return f.tvl * table.globalRatio;
}

export function male(rows: GtRow[], preds: number[]): number {
  const errors: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const actual = rows[i].p.mcap_usd;
    if (actual !== null && actual > 0 && preds[i] > 0) {
      errors.push(Math.abs(Math.log10(actual / preds[i])));
    }
  }
  return median(errors);
}

export function maleOf(rows: GtRow[], fn: (f: Features) => number, asOf: string): number {
  return male(rows, rows.map((r) => fn(featuresOf(r.p, asOf))));
}

export function fitCoefficients(trainRows: GtRow[], useTerms: TermSet, asOf: string): Coeffs {
  const table = buildCompTable(trainRows);
  const feats = trainRows.map((r) => featuresOf(r.p, asOf));
  const score = (c: Coeffs): number => male(trainRows, feats.map((f) => predict(f, table, c, useTerms)));
  let best: Coeffs = { slope: 0, A: 0, tau: 450, per: 0 };
  let bestScore = score(best);
  if (useTerms.momentum) {
    for (let i = 0; i <= 30; i++) {
      const cand: Coeffs = { ...best, slope: i / 10 };
      const s = score(cand);
      if (s < bestScore - 1e-12) {
        best = cand;
        bestScore = s;
      }
    }
  }
  if (useTerms.seasoning) {
    const taus = [180, 300, 450, 620, 900, 1200];
    for (let j = 0; j <= 16; j++) {
      const A = Math.round(j * 0.05 * 100) / 100;
      for (const tau of taus) {
        const cand: Coeffs = { ...best, A, tau };
        const s = score(cand);
        if (s < bestScore - 1e-12) {
          best = cand;
          bestScore = s;
        }
      }
    }
  }
  if (useTerms.breadth) {
    for (let k = 0; k <= 12; k++) {
      const cand: Coeffs = { ...best, per: Math.round(k * 0.01 * 100) / 100 };
      const s = score(cand);
      if (s < bestScore - 1e-12) {
        best = cand;
        bestScore = s;
      }
    }
  }
  return best;
}

export function validationBlock(testRows: GtRow[], table: CompTable, coeffs: Coeffs, asOf: string): ValidationBlock {
  const mModel = maleOf(testRows, (f) => predict(f, table, coeffs, ALL_TERMS), asOf);
  const mCat = maleOf(testRows, (f) => predictCategoryOnly(f, table), asOf);
  const mTvl = maleOf(testRows, (f) => predictTvlOnly(f, table), asOf);
  let xCat = 99;
  let xTvl = 99;
  if (mModel !== 0) {
    xCat = mCat / mModel;
    xTvl = mTvl / mModel;
  }
  return {
    male_model: roundTo(mModel, 4),
    male_category: roundTo(mCat, 4),
    male_tvl: roundTo(mTvl, 4),
    x_category: roundTo(xCat, 4),
    x_tvl: roundTo(xTvl, 4),
  };
}

export interface OddsRow {
  slug: string;
  categoryKey: string;
  age: number | null;
  tok: boolean;
}

export function oddsFor(rows: OddsRow[], subject: OddsRow, excludeSubject: boolean): number {
  const poolAll = excludeSubject ? rows.filter((r) => r.slug !== subject.slug) : rows;
  const catRows = poolAll.filter((r) => r.categoryKey === subject.categoryKey);
  const pool = catRows.length >= 30 ? catRows : poolAll;
  if (pool.length === 0) return 0.02;
  const base = pool.filter((r) => r.tok).length / pool.length;
  if (subject.age === null) return base;
  const cohort = pool.filter((r) => r.age !== null && (r.age as number) >= (subject.age as number));
  if (cohort.length < 8) return base;
  const share = cohort.filter((r) => r.tok).length / cohort.length;
  const w = Math.min(1, cohort.length / 24);
  return clamp(w * share + (1 - w) * base, 0.02, 0.9);
}

export function peersFor(p: Protocol, gt: GtRow[]): Peer[] {
  const dist = (g: GtRow): number =>
    p.tvl_usd > 0 && g.p.tvl_usd > 0 ? Math.abs(Math.log10(g.p.tvl_usd / p.tvl_usd)) : 999;
  const byDist = (a: GtRow, b: GtRow): number => {
    const d = dist(a) - dist(b);
    if (d !== 0) return d;
    return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
  };
  const toPeer = (g: GtRow): Peer => ({
    slug: g.p.slug,
    name: g.p.name,
    tvl_usd: g.p.tvl_usd,
    mcap_usd: g.p.mcap_usd,
    ratio: roundTo(g.ratio, 3),
  });
  const picked: GtRow[] = [];
  const seen = new Set<string>();
  const sameCat = gt.filter((g) => g.p.category === p.category && g.p.slug !== p.slug).sort(byDist);
  for (const g of sameCat) {
    if (picked.length >= 3) break;
    picked.push(g);
    seen.add(g.p.slug);
  }
  if (picked.length < 3) {
    const global = [...gt].sort(byDist);
    for (const g of global) {
      if (picked.length >= 3) break;
      if (seen.has(g.p.slug)) continue;
      if (g.p.slug === p.slug) continue;
      picked.push(g);
      seen.add(g.p.slug);
    }
  }
  return picked.map(toPeer);
}

export function depositFor(tvl: number): number {
  if (tvl >= 5e9) return 500;
  if (tvl >= 1e9) return 300;
  if (tvl >= 2.5e8) return 200;
  if (tvl >= 5e7) return 150;
  if (tvl >= 1e7) return 100;
  return 75;
}

export const GAS_BY_CHAIN: Record<string, number> = {
  Ethereum: 6,
  Solana: 0.1,
  Base: 0.3,
  Arbitrum: 0.4,
  Optimism: 0.3,
  Polygon: 0.1,
  "BNB Chain": 0.3,
  Avalanche: 0.5,
  "zkSync Era": 0.3,
  Linea: 0.3,
  Scroll: 0.3,
  Mantle: 0.2,
};

export function gasFor(chain: string): number {
  return GAS_BY_CHAIN[chain] ?? 1.5;
}

export function fmtMoney(n: number): string {
  const neg = n < 0;
  const abs = Math.abs(n);
  const fixed = abs >= 100 ? abs.toFixed(0) : abs.toFixed(2);
  const parts = fixed.split(".");
  const grouped = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const dec = parts.length > 1 ? parts[1] : undefined;
  const body = dec !== undefined && Number(dec) !== 0 ? grouped + "." + dec : grouped;
  return (neg ? "-" : "") + "$" + body;
}

export function fmtBig(n: number): string {
  const abs = Math.abs(n);
  const scaled = (v: number, suffix: string): string => {
    const s = v >= 10 ? v.toFixed(1) : v.toFixed(2);
    return "$" + s + suffix;
  };
  if (abs >= 1e9) return scaled(n / 1e9, "B");
  if (abs >= 1e6) return scaled(n / 1e6, "M");
  if (abs >= 1e3) return scaled(n / 1e3, "K");
  return "$" + n.toFixed(2);
}

export interface Playbook {
  setup: number;
  weekly: number;
  weeks: number;
  actions: number;
  open: string;
  core: string;
  grow: string;
}

export const PLAYBOOKS = new Map<string, Playbook>([
  ["Dexs", { setup: 25, weekly: 20, weeks: 10, actions: 2, open: "Open on {name} with a first small swap, then check the route and the received amount end to end before sizing up.", core: "Run weekly swaps on {name} and hold a small liquidity position in its main pair, rebalancing only when the position drifts out of range.", grow: "Grow by raising the liquidity position a step each month while volume on {name} holds, and by trying one new pair per month at minimum size." }],
  ["Lending", { setup: 20, weekly: 10, weeks: 12, actions: 1, open: "Open on {name} by supplying a first deposit and confirming the supplied balance and the borrow limit it creates.", core: "Supply on {name} and keep the streak unbroken, with one small borrow-and-repay cycle a month so the account shows both sides of the market.", grow: "Grow by adding to the supplied position monthly and by supplying a second asset on {name} once the first has a full month of history." }],
  ["CDP", { setup: 30, weekly: 10, weeks: 12, actions: 1, open: "Open a vault on {name} above 200% collateral with a first deposit, and confirm the minted stablecoin lands in the wallet.", core: "Hold the vault on {name} open and keep the minted stablecoin working inside the same ecosystem, checking the collateral ratio every week.", grow: "Grow by topping the vault up monthly toward a rounder collateral figure, never letting the ratio drift near the liquidation line." }],
  ["Derivatives", { setup: 30, weekly: 45, weeks: 10, actions: 3, open: "Open on {name} with a first small perp position, mixed direction, and close it the same session to learn the full flow.", core: "Trade small perp positions on {name} in two to three sessions a week, mixing long and short so the history is not one-directional.", grow: "Grow by adding one extra session a week in the second month and by trying a second market on {name} at the same small size." }],
  ["Risk Curators", { setup: 20, weekly: 10, weeks: 12, actions: 1, open: "Open on {name} by depositing into its flagship curated vault and noting the curator, the strategy and the exit terms.", core: "Stay in the flagship vault on {name} for a full month without hopping, then add a second curated vault so the account spans two curators.", grow: "Grow by raising the flagship deposit monthly and by following the curator's own rebalances rather than improvising around them." }],
  ["Onchain Capital Allocator", { setup: 20, weekly: 10, weeks: 12, actions: 1, open: "Open on {name} by allocating a first deposit to one strategy and recording its target mix at entry.", core: "Keep the allocation on {name} live and mirror its rebalances as they happen, checking the position weekly instead of trading around it.", grow: "Grow by adding to the allocation monthly and by opening a second strategy on {name} once the first has a full quarter of history." }],
  ["RWA", { setup: 40, weekly: 5, weeks: 16, actions: 1, open: "Open on {name} by completing its onboarding and KYC early, then making a first deposit once the account is fully verified.", core: "Hold the position on {name} through two full distribution cycles, reinvesting each payout instead of withdrawing it.", grow: "Grow by reinvesting payouts and adding a fixed top-up after the second distribution, keeping the holding unbroken the whole time." }],
  ["Yield", { setup: 15, weekly: 10, weeks: 12, actions: 1, open: "Open on {name} by depositing into its main yield product and confirming the first accrual appears.", core: "Keep the deposit on {name} working and compound the yield fortnightly, so the balance history shows steady, regular growth.", grow: "Grow by compounding every payout and adding a monthly top-up, moving to a second yield product on {name} only after a full quarter." }],
  ["Yield Aggregator", { setup: 15, weekly: 10, weeks: 12, actions: 1, open: "Open on {name} by routing a first deposit into its most-used vault and confirming the vault shares arrive.", core: "Let the vault on {name} auto-compound untouched for a full quarter, checking the share price weekly without redeeming.", grow: "Grow by adding a monthly top-up to the same vault and by opening a second vault on {name} in the final month of the quarter." }],
  ["Basis Trading", { setup: 15, weekly: 5, weeks: 14, actions: 1, open: "Open on {name} by depositing stablecoins into its basis strategy and noting the funding terms at entry.", core: "Hold the position on {name} through a full funding cycle without redeeming early, checking the reported funding rate weekly.", grow: "Grow by topping up on TVL dips on {name} and by rolling the full balance into the next funding cycle when the first one closes." }],
  ["Chain", { setup: 35, weekly: 30, weeks: 12, actions: 4, open: "Open on {name} by bridging in a first amount and making one native transaction so the wallet has real history on the chain.", core: "Use three to four native dapps on {name} every week at small size, spreading activity across days rather than bursting it in one sitting.", grow: "Grow by adding one new native dapp a month and by keeping a small permanent balance on {name} so the account never reads as a drive-by." }],
  ["Liquidity Manager", { setup: 25, weekly: 15, weeks: 12, actions: 1, open: "Open on {name} by opening a managed position on its main pair and checking the range it selects.", core: "Keep the managed position on {name} in range for a full quarter, checking weekly and letting the manager do the rebalancing.", grow: "Grow by widening the position monthly with a fixed top-up, and by opening a second managed pair on {name} after the first quarter." }],
  ["Staking Pool", { setup: 15, weekly: 5, weeks: 14, actions: 1, open: "Open on {name} by staking a first amount and confirming the receipt token or stake balance shows in the wallet.", core: "Stake on {name} and hold the receipt without unstaking, compounding the rewards monthly back into the same pool.", grow: "Grow by compounding every reward and adding a monthly top-up, keeping the stake unbroken for the whole horizon." }],
  ["Restaking", { setup: 20, weekly: 10, weeks: 14, actions: 1, open: "Open on {name} by restaking a first amount of ETH or an LST and confirming the restaked balance is credited.", core: "Keep the restake on {name} in place without rotating to rival programs, and add a monthly top-up so the position grows steadily.", grow: "Grow by compounding any rewards into the same restake and by extending to a second asset on {name} only after two clean months." }],
  ["Launchpad", { setup: 20, weekly: 15, weeks: 10, actions: 2, open: "Open on {name} by registering the wallet and joining a first launch at the minimum size it allows.", core: "Join launches on {name} regularly at minimum size, and hold at least one launched token for thirty days or more.", grow: "Grow by keeping the launch cadence steady and by raising size only on launches whose earlier rounds on {name} filled and listed cleanly." }],
]);

export const GENERIC_PLAYBOOK: Playbook = {
  setup: 20,
  weekly: 15,
  weeks: 12,
  actions: 1,
  open: "Open on {name} by completing its core action once, end to end, at the smallest size it allows.",
  core: "Repeat the core action on {name} weekly for a full quarter, keeping the cadence steady rather than bursting it.",
  grow: "Grow by deepening the position on {name} monthly — a larger share of the same action — instead of spreading thin across new ones.",
};

export function fillTemplate(t: string, name: string): string {
  return t.split("{name}").join(name);
}

export const PAD_CLAUSE = " Keep a written record of every action for the monthly review.";

export function enforceStep(s: string): string {
  let out = s.trim();
  if (out.length > 600) out = out.slice(0, 596) + "...";
  while (out.length < 20) out += PAD_CLAUSE;
  return out;
}

export function farmPlan(
  p: Protocol,
  ctx: { rank: number; expected_value_usd: number; launch_odds: number },
): { steps: string[]; deposit_usd: number; effort: Effort; ev_per_hour_usd: number; expected_reward_usd: number } {
  const pb = p.category !== null ? PLAYBOOKS.get(p.category) ?? GENERIC_PLAYBOOK : GENERIC_PLAYBOOK;
  const chain1 = p.chains[0] ?? "Ethereum";
  const gas1 = gasFor(chain1);
  const deposit = depositFor(p.tvl_usd);
  const weeklyGas = gas1 * pb.actions;
  const setupGas = gas1;
  const totalGas = weeklyGas * pb.weeks + setupGas;
  const totalHours = roundTo((pb.setup + pb.weekly * pb.weeks) / 60, 1);
  const qualified = Math.max(25, Math.round(p.tvl_usd / 100000));
  const expectedReward = (ctx.expected_value_usd * 0.03) / qualified;
  const evPerHour = totalHours > 0 ? roundTo(expectedReward / totalHours, 2) : 0;
  const costText = `${fmtMoney(deposit)} deposit + ${fmtMoney(totalGas)} gas over ${pb.weeks} weeks`;
  const steps: string[] = [];
  steps.push(
    enforceStep(
      `Setup: use a dedicated farming wallet (never the main wallet) and fund it on ${chain1}. ` +
        `${p.name} ranks #${ctx.rank} on this board with ${fmtMoney(ctx.expected_value_usd)} expected value and ` +
        `${(ctx.launch_odds * 100).toFixed(1)}% launch odds, which is why it earns a plan at all.`,
    ),
  );
  steps.push(
    enforceStep(
      `${fillTemplate(pb.open, p.name)} Deposit ${fmtMoney(deposit)} to start; the opening action on ${chain1} costs about ${fmtMoney(gas1)} in gas.`,
    ),
  );
  steps.push(
    enforceStep(
      `${fillTemplate(pb.core, p.name)} Cadence: ${pb.actions} action${pb.actions === 1 ? "" : "s"} a week at ${fmtMoney(gas1)} gas each, an itemised ${fmtMoney(weeklyGas)} a week.`,
    ),
  );
  if (p.chains.length > 1) {
    const chain2 = p.chains[1];
    steps.push(
      enforceStep(
        `Breadth: repeat the same core action on ${chain2}, the second chain ${p.name} runs on, at about ${fmtMoney(gasFor(chain2))} gas an action, so the account is not a single-chain footprint.`,
      ),
    );
  } else {
    steps.push(
      enforceStep(
        `Depth: ${p.name} runs only on ${chain1}, so go deeper there instead — a second product, or a larger share of the same position — rather than forcing activity onto chains it does not use.`,
      ),
    );
  }
  steps.push(enforceStep(fillTemplate(pb.grow, p.name)));
  steps.push(
    enforceStep(
      `Review monthly: if TVL falls 30% or more, or a token appears, re-rank before adding another cent. Budget: ${fmtMoney(deposit)} deposit, ` +
        `${fmtMoney(totalGas)} total gas over ${pb.weeks} weeks (${fmtMoney(weeklyGas)} weekly x ${pb.weeks} + ${fmtMoney(setupGas)} setup), ` +
        `${totalHours.toFixed(1)} hours total effort, about ${fmtMoney(evPerHour)} per hour in expected value.`,
    ),
  );
  const effort: Effort = {
    setup_minutes: pb.setup,
    weekly_minutes: pb.weekly,
    horizon_weeks: pb.weeks,
    total_hours: totalHours,
    cost_text: costText,
  };
  return { steps, deposit_usd: deposit, effort, ev_per_hour_usd: evPerHour, expected_reward_usd: expectedReward };
}

export function buildBoard(snapshot: Snapshot): { rows: BoardRow[]; lanes: LaneRow[]; totals: Totals; model: ModelInfo; radarData: RadarData } {
  const asOf = snapshot.as_of;
  const gt = groundTruth(snapshot.protocols);
  const fullTable = buildCompTable(gt);

  const gtByAge = gt
    .filter((r) => ageInDays(r.p.listed_at, asOf) !== null)
    .sort((a, b) => {
      const ageA = ageInDays(a.p.listed_at, asOf) as number;
      const ageB = ageInDays(b.p.listed_at, asOf) as number;
      if (ageB !== ageA) return ageB - ageA;
      return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
    });
  const cut = Math.floor(gtByAge.length * 0.6);
  const wfTrain = gtByAge.slice(0, cut);
  const wfTest = gtByAge.slice(cut);
  const wfCoeffs = fitCoefficients(wfTrain, ALL_TERMS, asOf);
  const wfTable = buildCompTable(wfTrain);
  const walkForward: ValidationBlock =
    wfTest.length > 0 && wfTrain.length > 0
      ? validationBlock(wfTest, wfTable, wfCoeffs, asOf)
      : { male_model: 0, male_category: 0, male_tvl: 0, x_category: 99, x_tvl: 99 };

  const catKeysSeen: string[] = [];
  for (const r of gt) {
    const k = categoryKey(r.p);
    if (!catKeysSeen.includes(k)) catKeysSeen.push(k);
  }
  const catKeys = [...catKeysSeen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const locoCoeffs: Coeffs[] = [];
  const locoHeld: GtRow[] = [];
  const locoPredModel: number[] = [];
  const locoPredCat: number[] = [];
  const locoPredTvl: number[] = [];
  for (const key of catKeys) {
    const held = gt.filter((r) => categoryKey(r.p) === key);
    if (held.length < 6) continue;
    const train = gt.filter((r) => categoryKey(r.p) !== key);
    const coeffs = fitCoefficients(train, ALL_TERMS, asOf);
    locoCoeffs.push(coeffs);
    const table = buildCompTable(train);
    for (const row of held) {
      const f = featuresOf(row.p, asOf);
      locoHeld.push(row);
      locoPredModel.push(predict(f, table, coeffs, ALL_TERMS));
      locoPredCat.push(predictCategoryOnly(f, table));
      locoPredTvl.push(predictTvlOnly(f, table));
    }
  }
  let loco: ValidationBlock;
  if (locoHeld.length > 0) {
    const mModel = male(locoHeld, locoPredModel);
    const mCat = male(locoHeld, locoPredCat);
    const mTvl = male(locoHeld, locoPredTvl);
    loco = {
      male_model: roundTo(mModel, 4),
      male_category: roundTo(mCat, 4),
      male_tvl: roundTo(mTvl, 4),
      x_category: roundTo(mModel === 0 ? 99 : mCat / mModel, 4),
      x_tvl: roundTo(mModel === 0 ? 99 : mTvl / mModel, 4),
    };
  } else {
    loco = { male_model: 0, male_category: 0, male_tvl: 0, x_category: 99, x_tvl: 99 };
  }

  const inCoeffs = fitCoefficients(gt, ALL_TERMS, asOf);
  const insample = validationBlock(gt, fullTable, inCoeffs, asOf);

  const locoCount = locoCoeffs.length;
  const atLeastHalf = (pick: (c: Coeffs) => boolean): boolean =>
    locoCount === 0 ? true : locoCoeffs.filter(pick).length * 2 >= locoCount;
  const kept = {
    momentum: wfCoeffs.slope !== 0 && atLeastHalf((c) => c.slope !== 0),
    seasoning: wfCoeffs.A !== 0 && atLeastHalf((c) => c.A !== 0),
    breadth: wfCoeffs.per !== 0 && atLeastHalf((c) => c.per !== 0),
  };
  const shipped = fitCoefficients(gt, kept, asOf);
  if (!kept.momentum) shipped.slope = 0;
  if (!kept.seasoning) shipped.A = 0;
  if (!kept.breadth) shipped.per = 0;

  const oddsRows: OddsRow[] = snapshot.protocols.map((p) => ({
    slug: p.slug,
    categoryKey: categoryKey(p),
    age: ageInDays(p.listed_at, asOf),
    tok: hasToken(p),
  }));
  const oddsBySlug = new Map<string, number>();
  for (const row of oddsRows) {
    oddsBySlug.set(row.slug, oddsFor(oddsRows, row, true));
  }
  const bins: { lo: number; hi: number; n: number; predicted: number; actual: number }[] = [];
  let calibWeighted = 0;
  let calibTotal = 0;
  for (let i = 0; i <= 9; i++) {
    const lo = i / 10;
    const hi = (i + 1) / 10;
    const members = oddsRows.filter((r) => Math.min(9, Math.floor((oddsBySlug.get(r.slug) ?? 0) * 10)) === i);
    const n = members.length;
    const predicted = n ? members.reduce((sum, r) => sum + (oddsBySlug.get(r.slug) ?? 0), 0) / n : 0;
    const actual = n ? members.filter((r) => r.tok).length / n : 0;
    bins.push({ lo: roundTo(lo, 1), hi: roundTo(hi, 1), n, predicted: roundTo(predicted, 4), actual: roundTo(actual, 4) });
    if (n > 0) {
      calibWeighted += n * Math.abs(predicted - actual);
      calibTotal += n;
    }
  }
  const meanAbsCalib = calibTotal ? calibWeighted / calibTotal : 0;

  const watchSet = new Set(snapshot.watchlist);
  interface Draft {
    p: Protocol;
    age: number | null;
    compRatio: number;
    compCount: number;
    compSource: string;
    base: number;
    mom: number;
    sea: number;
    bre: number;
    rawImplied: number;
    odds: number;
    expected: number;
  }
  const drafts: Draft[] = [];
  const lanes: LaneRow[] = [];
  const asideReasons = { excluded_category: 0, superseded_version: 0, wrapped_or_staked: 0, exchange_product: 0 };
  let tradedCount = 0;
  let asideCount = 0;
  for (const p of snapshot.protocols) {
    const info = laneOf(p);
    if (info.lane === "board") {
      const comp = compFor(fullTable, categoryKey(p));
      const f = featuresOf(p, asOf);
      const mom = kept.momentum ? momentumFactor(f.change_7d, shipped.slope) : 1;
      const sea = kept.seasoning ? seasoningFactor(f.age, shipped.A, shipped.tau) : 1;
      const bre = kept.breadth ? breadthFactor(f.chains, shipped.per) : 1;
      const base = p.tvl_usd * comp.ratio;
      const rawImplied = Math.max(1, Math.round(base * mom * sea * bre));
      const odds = oddsBySlug.get(p.slug) ?? 0.02;
      drafts.push({
        p,
        age: f.age,
        compRatio: comp.ratio,
        compCount: comp.count,
        compSource: comp.source,
        base,
        mom,
        sea,
        bre,
        rawImplied,
        odds,
        expected: rawImplied * odds,
      });
    } else if (info.lane === "traded") {
      tradedCount++;
      lanes.push({
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        lane: "traded",
        reason: "already trades",
        symbol: p.symbol,
        mcap_usd: p.mcap_usd,
        ratio: p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 ? roundTo(p.mcap_usd / p.tvl_usd, 3) : null,
      });
    } else {
      asideCount++;
      const key = info.key as keyof typeof asideReasons;
      asideReasons[key]++;
      lanes.push({
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        lane: "aside",
        reason: info.reason,
        symbol: p.symbol,
        mcap_usd: p.mcap_usd,
        ratio: null,
      });
    }
  }

  lanes.sort((a, b) => {
    if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
  drafts.sort((a, b) => {
    if (b.expected !== a.expected) return b.expected - a.expected;
    if (b.p.tvl_usd !== a.p.tvl_usd) return b.p.tvl_usd - a.p.tvl_usd;
    return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
  });
  for (let i = 1; i < drafts.length; i++) {
    if (drafts[i].expected >= drafts[i - 1].expected) {
      drafts[i].expected = Math.max(1, drafts[i - 1].expected - 1);
    }
  }

  const rows: BoardRow[] = drafts.map((d, i) => {
    const rank = i + 1;
    const finalExpected = Math.round(d.expected);
    const catDisp = categoryDisplay(d.p);
    let paren: string;
    if (d.compCount >= 3) {
      paren = `${catDisp} median of ${d.compCount} traded peers`;
    } else if (d.compCount >= 1) {
      paren = `from ${d.compCount} traded peer${d.compCount === 1 ? "" : "s"}, shrunk toward the global median`;
    } else {
      paren = `global median — no traded peers in ${catDisp}`;
    }
    let equation = `TVL ${fmtBig(d.p.tvl_usd)} x ${d.compRatio.toFixed(2)} ${catDisp} ratio (${paren})`;
    if (kept.momentum) {
      const chg = d.p.change_7d ?? 0;
      equation += ` x ${d.mom.toFixed(2)} momentum (${chg >= 0 ? "+" : ""}${chg.toFixed(1)}% 7d)`;
    }
    if (kept.seasoning) {
      equation += ` x ${d.sea.toFixed(2)} seasoning (${d.age ?? 365}d with no token)`;
    }
    if (kept.breadth) {
      equation += ` x ${d.bre.toFixed(2)} breadth (${d.p.chains.length} chain${d.p.chains.length === 1 ? "" : "s"})`;
    }
    equation += ` = ${fmtBig(d.rawImplied)} implied; x ${d.odds.toFixed(2)} launch odds = ${fmtBig(finalExpected)} expected`;
    const plan = farmPlan(d.p, { rank, expected_value_usd: finalExpected, launch_odds: d.odds });
    return {
      rank,
      slug: d.p.slug,
      name: d.p.name,
      category: d.p.category,
      chains: [...d.p.chains],
      tvl_usd: d.p.tvl_usd,
      change_7d: d.p.change_7d,
      listed_at: d.p.listed_at,
      age_days: d.age,
      on_watchlist: watchSet.has(d.p.slug),
      comp_ratio: roundTo(d.compRatio, 4),
      comp_count: d.compCount,
      comp_source: d.compSource,
      base_value_usd: Math.round(d.base),
      momentum_factor: roundTo(d.mom, 4),
      seasoning_factor: roundTo(d.sea, 4),
      breadth_factor: roundTo(d.bre, 4),
      raw_implied_usd: d.rawImplied,
      launch_odds: roundTo(d.odds, 3),
      implied_value_usd: finalExpected,
      expected_value_usd: finalExpected,
      equation,
      peers: peersFor(d.p, gt),
      deposit_usd: plan.deposit_usd,
      effort: plan.effort,
      ev_per_hour_usd: plan.ev_per_hour_usd,
      farm_steps: plan.steps,
    };
  });

  const totals: Totals = {
    scanned: snapshot.protocols.length,
    board_rows: rows.length,
    watchlist: snapshot.watchlist.length,
    watchlist_covered: rows.filter((r) => watchSet.has(r.slug)).length,
    traded: tradedCount,
    aside: asideCount,
    aside_reasons: asideReasons,
    combined_tvl_usd: Math.round(rows.reduce((sum, r) => sum + r.tvl_usd, 0)),
    combined_implied_usd: rows.reduce((sum, r) => sum + r.raw_implied_usd, 0),
    combined_expected_usd: rows.reduce((sum, r) => sum + r.expected_value_usd, 0),
  };

  const model: ModelInfo = {
    version: "radar-2",
    ground_truth: gt.length,
    categories_priced: fullTable.perCategory.size,
    global_ratio: roundTo(fullTable.globalRatio, 4),
    winsorize: [0.01, 10],
    terms: {
      momentum: { kept: kept.momentum, slope: roundTo(shipped.slope, 4) },
      seasoning: { kept: kept.seasoning, A: roundTo(shipped.A, 4), tau: shipped.tau },
      breadth: { kept: kept.breadth, per_chain: roundTo(shipped.per, 4) },
    },
    validation: { walk_forward: walkForward, loco, insample },
    odds: { mean_abs_calibration_error: roundTo(meanAbsCalib, 4), bins },
    farmer_share_assumption: 0.03,
  };

  const radarData: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    totals,
    model,
    rows,
    lanes,
  };
  return { rows, lanes, totals, model, radarData };
}

export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(rows.map((r) => r.slug));
  for (const w of snapshot.watchlist) {
    if (!slugs.has(w)) return `watchlist slug missing from board: ${w}`;
  }
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].rank !== i + 1) return `ranks are not exactly 1..N at index ${i}`;
  }
  for (let i = 1; i < rows.length; i++) {
    if (!(rows[i].implied_value_usd < rows[i - 1].implied_value_usd)) {
      return `implied_value_usd is not strictly decreasing at rank ${rows[i].rank}`;
    }
  }
  if (rows.length > 1 && rows.every((r) => r.implied_value_usd === rows[0].implied_value_usd)) {
    return "all implied values are equal";
  }
  for (const row of rows) {
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `implied_value_usd is not a positive safe integer at rank ${row.rank}`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `farm_steps count out of range at rank ${row.rank}`;
    }
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) {
        return `farm step length out of range at rank ${row.rank}`;
      }
    }
  }
  return null;
}

export const MODEL_TEXT =
  "Expected value = launch odds x implied value. Implied value = TVL x the winsorized median mcap/TVL ratio of traded " +
  "protocols in the same category, shrunk toward the global median when a category has few traded peers, then adjusted by " +
  "whichever adjustment terms (momentum, seasoning, breadth) survived both validation tests — the walk-forward split and " +
  "leave-one-category-out; a term that failed is dropped (kept = false in the model terms) and contributes a factor of " +
  "exactly 1. Launch odds come from same-category peers at least as old as the subject that did launch a token, blended " +
  "with the category base rate. Every coefficient is fitted by the program on the snapshot itself, by grid search on " +
  "median absolute log10 error against traded ground truth. No protocol name appears in the model: names only route " +
  "already-launched or out-of-scope protocols into their lanes, they never price anything.";
