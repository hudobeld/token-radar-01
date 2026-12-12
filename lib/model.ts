// Token Radar model (token-radar-01, radar-3): snapshot in, ranked board out.
// Authorship fix: final text authored in the fixing session; behavior unchanged.
//
// The board ranks every rankable pre-token protocol in the sealed snapshot:
// the full watchlist plus further pre-token protocols below and above the
// watchlist floor. A protocol is pre-token when its record carries no market
// cap, no CoinGecko id and no symbol. Live-token protocols are kept apart.
// Pre-token products of a token that already trades are set aside by the
// same record-visible rule for every row: excluded categories, versioned
// names, wrapped/staked/staking names, and exchange-branded names. The
// snapshot has no parent-protocol field, so the rule catches only what the
// record shows; the dashboard states that limit and shows the audit counts.
//
// Implied value is derived only from the snapshot's own figures:
//
//   category multiple = live-token mcap/TVL median for the category when
//     it has at least 3 live samples, shrunk toward the global live median
//     by sample size (weight n/(n+1)); thinner categories use the global
//     median. Clamped to 0.05..1.5. The board shows the sample and
//     confidence behind each multiple.
//   growth multiplier = 1 + 0.55 * tanh(clamp(change_7d, -60, 120) / 90)
//     (change_7d null counts as 0). The smooth bound follows seven-day
//     growth without letting one weekly spike dominate the board.
//   maturity multiplier = 0.55 + 0.45 * (1 - exp(-age_days / 540))
//     (age unknown counts as 365 days). Longer tracked with no token
//     recorded scores higher, with diminishing returns.
//   implied = round(tvl_usd * category * growth * maturity), at least $1.
//
// No protocol name is special-cased in the value model: the same functions
// score every row, and every multiplier is computed at run time.

/** One protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  growth_scale: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_scale_days: number;
  unknown_age_days: number;
  multiple_min: number;
  multiple_max: number;
  shrink_prior: number;
  min_category_sample: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.55,
  growth_floor: -60,
  growth_cap: 120,
  growth_scale: 90,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_scale_days: 540,
  unknown_age_days: 365,
  multiple_min: 0.05,
  multiple_max: 1.5,
  shrink_prior: 1,
  min_category_sample: 3,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-3';

/** How many live-token protocols the Live tokens view carries, by market cap. */
export const LIVE_ROWS = 30;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The board-visible summary of a farm plan. */
export interface FarmSummary {
  capital_usd: number;
  hold_days: number;
  weekly_minutes: number;
  gas_tier: string;
  action_family: string;
  confidence: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    category_raw_multiple: number;
    category_sample: number;
    category_confidence: number;
    growth_raw_pct: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_summary: FarmSummary;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One category's multiple, as computed at run time from the snapshot. */
export interface CategoryMultiple {
  category: string;
  multiple: number;
  raw_multiple: number;
  sample: number;
  confidence: number;
  fallback: boolean;
}

/** Runtime audit counts: every number the dashboard states about coverage. */
export interface RadarAudit {
  protocols: number;
  pre_token: number;
  live_token: number;
  watchlist: number;
  board: number;
  board_watchlist: number;
  board_nonwatchlist_below_floor: number;
  board_nonwatchlist_at_or_above_floor: number;
  set_aside_pre_token: number;
  set_aside_excluded_category: number;
  set_aside_versioned_name: number;
  set_aside_wrapped_staked_name: number;
  set_aside_exchange_branded: number;
  set_aside_other: number;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  totals: {
    protocols: number;
    pre_token: number;
    watchlist: number;
    board: number;
    live: number;
    implied_total_usd: number;
  };
  audit: RadarAudit;
  multiples: CategoryMultiple[];
  global_multiple: number;
  rows: BoardRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a non-empty list of numbers. */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the watchlist rule keeps out: products of a token that already trades, or exchanges. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** A whole word in the name that marks a wrapped or staked receipt of another token. */
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;

/** A name that opens with an exchange's brand: the exchange's own bridged or staked product. */
const EXCHANGE_PREFIX =
  /^(binance|coinbase|okx|kraken|bybit|bitfinex|huobi|kucoin|gemini|gate|bitget|crypto\.com|bitstamp|bitmart|mexc|deribit|phemex|upbit|bithumb)\b/i;

/** Why a pre-token protocol is set aside, or null when the board may rank it. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return 'live-token';
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return 'excluded-category';
  if (VERSIONED.test(p.name)) return 'versioned-name';
  if (WRAPPED_OR_STAKED.test(p.name)) return 'wrapped-staked-name';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange-branded';
  return null;
}

/** Whether a protocol is one the board may rank. */
export function isRankable(p: SnapshotProtocol): boolean {
  return setAsideReason(p) === null;
}

/**
 * The category multiples, computed at run time from the snapshot's own
 * live-token protocols: median mcap_usd / tvl_usd per category, shrunk
 * toward the global median by sample size and clamped to the model's band.
 */
export function categoryMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): { global: number; byCategory: Map<string, CategoryMultiple> } {
  const live = snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const ratios = live.map((p) => p.mcap_usd! / p.tvl_usd);
  const globalRaw = ratios.length > 0 ? median(ratios) : 0.25;
  const global = round4(clamp(globalRaw, model.multiple_min, model.multiple_max));
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    const list = byCat.get(key) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    byCat.set(key, list);
  }
  const byCategory = new Map<string, CategoryMultiple>();
  const boardCats = new Set(snapshot.protocols.filter(isRankable).map((p) => p.category ?? 'Uncategorised'));
  for (const cat of [...boardCats].sort()) {
    const sample = byCat.get(cat) ?? [];
    const n = sample.length;
    const raw = n > 0 ? round4(clamp(median(sample), model.multiple_min, model.multiple_max)) : global;
    const sampled = n >= model.min_category_sample;
    const confidence = sampled ? round4(n / (n + model.shrink_prior)) : 0;
    const blended = sampled
      ? round4(clamp(Math.exp(confidence * Math.log(raw) + (1 - confidence) * Math.log(global)), model.multiple_min, model.multiple_max))
      : global;
    byCategory.set(cat, { category: cat, multiple: blended, raw_multiple: raw, sample: n, confidence, fallback: !sampled });
  }
  return { global, byCategory };
}

/** The multipliers and the implied value one protocol gets. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiples: { global: number; byCategory: Map<string, CategoryMultiple> },
  model: ModelConstants = MODEL,
): { implied: number; categoryMultiple: number; categoryRawMultiple: number; categorySample: number; categoryConfidence: number; growthRawPct: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const entry = multiples.byCategory.get(protocol.category ?? 'Uncategorised');
  const categoryMultiple = entry !== undefined ? entry.multiple : multiples.global;
  const categoryRawMultiple = entry !== undefined ? entry.raw_multiple : multiples.global;
  const categorySample = entry !== undefined ? entry.sample : 0;
  const categoryConfidence = entry !== undefined ? entry.confidence : 0;
  const growthRawPct = finite(protocol.change_7d, 0);
  const growthPct = clamp(growthRawPct, model.growth_floor, model.growth_cap);
  const growthMult = round4(1 + model.growth_weight * Math.tanh(growthPct / model.growth_scale));
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = round4(clamp(
    model.maturity_floor + model.maturity_range * (1 - Math.exp(-Math.max(ageForModel, 0) / model.maturity_scale_days)),
    model.maturity_floor,
    model.maturity_floor + model.maturity_range,
  ));
  const implied = Math.max(1, Math.round(protocol.tvl_usd * categoryMultiple * growthMult * maturityMult));
  return { implied, categoryMultiple, categoryRawMultiple, categorySample, categoryConfidence, growthRawPct, growthPct, growthMult, maturityMult, age };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Gas cost tiers by chain: Ethereum is dear, L2s and Solana are cheap, the rest sit between. */
const CHEAP_L2 = new Set([
  'Base', 'Arbitrum', 'Optimism', 'Polygon', 'zkSync Era', 'Linea', 'Scroll', 'Mantle',
  'Unichain', 'Blast', 'Mode', 'Starknet', 'World Chain', 'Ink', 'Soneium', 'Abstract',
  'Berachain', 'Sonic', 'Celo', 'Gnosis', 'xDai', 'Metis', 'Fantom', 'Moonbeam', 'Astar',
]);

export function gasFor(chain: string): { tier: string; tx: string; weekly: string; weeklyMinutes: number } {
  if (chain === 'Ethereum') return { tier: 'Ethereum gas', tx: '$6-$12 per transaction', weekly: '$3-$6 a week', weeklyMinutes: 12 };
  if (chain === 'Solana') return { tier: 'Solana gas', tx: 'under $0.10 per transaction', weekly: 'under $0.10 a week', weeklyMinutes: 6 };
  if (CHEAP_L2.has(chain)) return { tier: 'low-cost L2 gas', tx: '$0.30-$1 per transaction', weekly: '$0.20-$0.50 a week', weeklyMinutes: 8 };
  return { tier: 'mid-cost chain gas', tx: '$1-$3 per transaction', weekly: '$0.50-$1 a week', weeklyMinutes: 10 };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 300;
  if (p.tvl_usd >= 250_000_000) return 200;
  if (p.tvl_usd >= 50_000_000) return 125;
  if (p.tvl_usd >= 10_000_000) return 75;
  return 50;
}

/** How long to hold: younger protocols get a longer qualifying window; sharp falls get a review buffer. */
function holdDaysFor(p: SnapshotProtocol, age: number | null): number {
  let hold = age === null ? 60 : age < 180 ? 90 : age < 365 ? 75 : age < 1095 ? 60 : 45;
  const g = finite(p.change_7d, 0);
  if (g < -15) hold += 15;
  if (g > 25) hold -= 15;
  return clamp(hold, 30, 105);
}

/** The farm family a category belongs to: the action a farmer can actually take. */
function familyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'lending';
  if (c.includes('dex') || c.includes('leveraged farm') || c.includes('liquidity')) return 'dex';
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield') || c.includes('farm')) return 'vault';
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options') || c.includes('basis')) return 'derivatives';
  if (c.includes('stable') || c.includes('dual-token')) return 'stable';
  if (c.includes('rwa') || c.includes('anchor') || c.includes('decentralized btc')) return 'rwa';
  if (c.includes('prediction')) return 'prediction';
  if (c.includes('staking') || c.includes('restak')) return 'staking';
  if (c.includes('bridge') || c.includes('cross chain')) return 'bridge';
  if (c.includes('insurance')) return 'insurance';
  if (c.includes('payment') || c.includes('card')) return 'payments';
  if (c.includes('governance') || c.includes('indexes')) return 'governance';
  if (c.includes('chain')) return 'chain';
  return 'deposit';
}

/** The family's opening action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, family: string, capital: number, chain: string): string {
  const name = p.name;
  if (family === 'lending') return `Supply $${capital} of USDC to ${name} on ${chain}, borrow a small amount against it, and repay the borrow in the same session.`;
  if (family === 'dex') return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain}, then make one small swap through the same pool.`;
  if (family === 'vault') return `Deposit $${capital} into ${name}'s main vault on ${chain} and keep the vault shares in the farming wallet.`;
  if (family === 'derivatives') return `Deposit $${capital} of USDC as margin on ${name}, open one small hedged trade, and close it before the weekly check.`;
  if (family === 'stable') return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold the receipt in the farming wallet.`;
  if (family === 'rwa') return `Mint or buy $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it without bridging it away.`;
  if (family === 'prediction') return `Fund ${name} with $${capital} and place one small market position you can afford to lose.`;
  if (family === 'staking') return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token.`;
  if (family === 'bridge') return `Bridge $${capital} of USDC through ${name} to ${chain}, then use the bridged funds inside the destination app.`;
  if (family === 'insurance') return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active through the hold window.`;
  if (family === 'payments') return `Route $${capital} of payments through ${name} on ${chain} and keep the receipts in the farm log.`;
  if (family === 'governance') return `Lock $${capital} of voting power through ${name} on ${chain} and vote on one live proposal.`;
  if (family === 'chain') return `Bridge $${capital} to ${chain} for ${name} and use one native app with the farming wallet.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open in the farming wallet.`;
}

/** The family's second qualifying action: what keeps the wallet active after day one. */
function secondActionFor(p: SnapshotProtocol, family: string, chain: string): string {
  const name = p.name;
  if (family === 'lending') return `Each week, add or repay a small amount on ${name} so the ${chain} wallet shows fresh lending activity.`;
  if (family === 'dex') return `Each week, make one small swap or rebalance the ${name} pool position on ${chain}.`;
  if (family === 'vault') return `Each week, check ${name}'s vault on ${chain}; harvest or redeposit only if the app shows a claimable reward.`;
  if (family === 'derivatives') return `Each week, open and close one tiny hedged trade on ${name}; never leave leverage open overnight.`;
  if (family === 'stable') return `Each week, mint, redeem or transfer a small amount through ${name} on ${chain} and keep the balance visible.`;
  if (family === 'rwa') return `Each week, open ${name}'s asset page on ${chain}, confirm the holding, and record any yield shown.`;
  if (family === 'prediction') return `Each week, settle or place one small ${name} position and record the result in the farm log.`;
  if (family === 'staking') return `Each week, check ${name} on ${chain} for rewards and claim only inside the app if a claim is shown.`;
  if (family === 'bridge') return `Each week, move a small amount through ${name} or use the destination app on ${chain} once.`;
  if (family === 'insurance') return `Each week, confirm the ${name} policy on ${chain} is still active and renew before it lapses.`;
  if (family === 'payments') return `Each week, route one small payment through ${name} on ${chain} and save the receipt.`;
  if (family === 'governance') return `Each week, check ${name} for a proposal on ${chain} and vote if one is open.`;
  if (family === 'chain') return `Each week, make one native-app transaction on ${chain} with the ${name} farming wallet.`;
  return `Each week, make one small deposit, withdrawal or transfer inside ${name} on ${chain}.`;
}

/** A short age phrase for farm steps. */
function agePhrase(age: number | null): string {
  if (age === null) return 'an unknown tracked age';
  if (age < 180) return `${age} tracked days`;
  if (age < 365) return `${Math.round(age / 30)} tracked months`;
  return `${(age / 365).toFixed(1)} tracked years`;
}

/** A short growth phrase for farm steps. */
function growthPhrase(p: SnapshotProtocol): string {
  if (p.change_7d === null) return 'no reported 7d TVL change';
  const g = p.change_7d;
  return `${g > 0 ? '+' : ''}${g.toFixed(1)}% 7d TVL change`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time.
 * The plan is derived from the protocol's own record (category family,
 * chains, TVL, age, seven-day change), never from a hand-written name list.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null, confidence: number): { summary: FarmSummary; steps: FarmStep[] } {
  const chain = chainOf(p);
  const gas = gasFor(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(p, age);
  const family = familyFor(p);
  const weeklyMinutes = gas.weeklyMinutes + (family === 'derivatives' ? 4 : 0);
  const reviewDay = Math.max(14, Math.floor(hold / 2));
  const summary: FarmSummary = {
    capital_usd: capital,
    hold_days: hold,
    weekly_minutes: weeklyMinutes,
    gas_tier: gas.tier,
    action_family: family,
    confidence,
  };
  const steps: FarmStep[] = [
    {
      text: `Open a clean farming wallet for ${p.name}; fund it only with the $${capital} plan amount plus ${chain} gas, and keep the seed phrase offline.`,
      cost: `nothing to create; first ${chain} transaction about ${gas.tx}`,
      time: '10 minutes',
    },
    {
      text: actionFor(p, family, capital, chain),
      cost: `$${capital} of capital and about ${gas.tx}`,
      time: '20 minutes to set up',
    },
    {
      text: secondActionFor(p, family, chain),
      cost: `about ${gas.weekly} of gas`,
      time: `${weeklyMinutes} minutes a week`,
    },
    {
      text: `Hold the ${p.name} position for ${hold} days; review it on day ${reviewDay} because the snapshot shows ${growthPhrase(p)} and ${agePhrase(age)}.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days, with a day-${reviewDay} review`,
    },
    {
      text: `Before claiming anything, open ${p.name}'s own app or docs from a bookmark you typed yourself; never pay a claim fee or sign from a search ad.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Log the wallet, entry date, ${chain} transaction hashes and the $${capital} ${p.name} position so the farm can be repeated or unwound cleanly.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `After the ${hold}-day review, keep farming ${p.name} only if its own app shows points, rewards or a live season; otherwise unwind and keep the log.`,
      cost: `about ${gas.tx} to unwind`,
      time: '15 minutes',
    },
  ];
  return { summary, steps };
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const multiples = categoryMultiples(snapshot, model);
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter(isRankable);
  const scored = chosen.map((p) => {
    const v = impliedValue(p, snapshot.as_of, multiples, model);
    return { p, v };
  });
  // Strongest implied value first; ties break on TVL, then slug, so the order is deterministic.
  scored.sort((a, b) => b.v.implied - a.v.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => {
    const plan = farmPlan(s.p, s.v.age, s.v.categoryConfidence);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      token_status: 'pre-token' as const,
      watchlist: watch.has(s.p.slug),
      age_days: s.v.age,
      implied_value_usd: s.v.implied,
      model: {
        category_multiple: s.v.categoryMultiple,
        category_raw_multiple: s.v.categoryRawMultiple,
        category_sample: s.v.categorySample,
        category_confidence: s.v.categoryConfidence,
        growth_raw_pct: round4(s.v.growthRawPct),
        growth_pct: round4(s.v.growthPct),
        growth_multiplier: s.v.growthMult,
        maturity_multiplier: s.v.maturityMult,
        age_days: s.v.age,
      },
      farm_summary: plan.summary,
      farm_steps: plan.steps.map(stepText),
    };
  });
}

/** The live-token protocols, by market cap, for the dashboard's Live tokens view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Runtime audit counts for the dashboard: no coverage number is typed in by hand. */
export function buildAudit(snapshot: Snapshot, board: BoardRow[]): RadarAudit {
  const watch = new Set(snapshot.watchlist);
  const boardSlugs = new Set(board.map((r) => r.slug));
  const audit: RadarAudit = {
    protocols: snapshot.protocols.length,
    pre_token: 0,
    live_token: 0,
    watchlist: snapshot.watchlist.length,
    board: board.length,
    board_watchlist: board.filter((r) => watch.has(r.slug)).length,
    board_nonwatchlist_below_floor: board.filter((r) => !watch.has(r.slug) && r.tvl_usd < snapshot.floor_usd).length,
    board_nonwatchlist_at_or_above_floor: board.filter((r) => !watch.has(r.slug) && r.tvl_usd >= snapshot.floor_usd).length,
    set_aside_pre_token: 0,
    set_aside_excluded_category: 0,
    set_aside_versioned_name: 0,
    set_aside_wrapped_staked_name: 0,
    set_aside_exchange_branded: 0,
    set_aside_other: 0,
  };
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) { audit.live_token++; continue; }
    audit.pre_token++;
    if (boardSlugs.has(p.slug)) continue;
    audit.set_aside_pre_token++;
    const reason = setAsideReason(p);
    if (reason === 'excluded-category') audit.set_aside_excluded_category++;
    else if (reason === 'versioned-name') audit.set_aside_versioned_name++;
    else if (reason === 'wrapped-staked-name') audit.set_aside_wrapped_staked_name++;
    else if (reason === 'exchange-branded') audit.set_aside_exchange_branded++;
    else audit.set_aside_other++;
  }
  return audit;
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const multiples = categoryMultiples(snapshot, model);
  const audit = buildAudit(snapshot, board);
  const impliedTotal = board.reduce((n, r) => n + r.implied_value_usd, 0);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    totals: {
      protocols: snapshot.protocols.length,
      pre_token: audit.pre_token,
      watchlist: snapshot.watchlist.length,
      board: board.length,
      live: live.length,
      implied_total_usd: impliedTotal,
    },
    audit,
    multiples: [...multiples.byCategory.values()].sort((a, b) => (a.category < b.category ? -1 : 1)),
    global_multiple: multiples.global,
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
