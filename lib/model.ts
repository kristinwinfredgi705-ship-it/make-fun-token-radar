// Launch Radar value model.
//
// The snapshot gives no ranking and no airdrop flag, so every number on the
// board is derived here from the snapshot's own figures:
//
//   implied value = TVL x category multiple x momentum x maturity
//                   x breadth x risk discount
//
// The category multiple is not a guess typed in by hand. It is calibrated
// from the protocols in the same snapshot whose token already trades:
// for each category we take the median market-cap / TVL ratio of its
// token-bearing members, shrunk toward the global median when the sample
// is thin. A pre-token protocol is then priced the way its already-listed
// peers are priced, adjusted for its own seven-day TVL momentum, how long
// it has run while recording no token, how many chains it spans, and a
// risk discount for concentration and sharp outflows.
//
// Wording rule kept throughout: a protocol "records no token" in the
// snapshot. That is DefiLlama's record, never proof that none exists.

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
  protocols: Protocol[];
  watchlist: string[];
}

export interface Calibration {
  category: string;
  peers: number;
  medianRatio: number;
  multiple: number;
}

export interface Scored {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl: number;
  change7d: number | null;
  listedAt: string | null;
  ageYears: number;
  watchlist: boolean;
  // Which tier put the row on the board: the house watchlist, an ordinary
  // launch candidate, or a fallback row used only when a snapshot holds
  // too few candidates to fill a valid board. The page labels each tier,
  // so a fallback can never masquerade as a pre-token find.
  tier: 'watchlist' | 'candidate' | 'fallback';
  tokenRecorded: boolean;
  implied: number;
  impliedLow: number;
  impliedHigh: number;
  multiple: number;
  peerCount: number;
  peerMedian: number | null;
  momentum: number;
  maturity: number;
  breadth: number;
  riskDiscount: number;
  riskScore: number;
  riskGrade: string;
  riskReasons: string[];
  dataFlags: string[];
  confidence: number;
  signals: string[];
  poolUsd: number;
  farmSteps: string[];
  farmCost: string;
  farmWeeks: string;
}

// Categories that are a wrapped, staked or bridged claim on a token that
// already trades, plus centralised exchanges: not a launch still to come.
const PRODUCT_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX', 'Anchor BTC',
]);
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

export function isLaunchCandidate(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (PRODUCT_WORD.test(p.name) || VERSION_SUFFIX.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

// Boundary hygiene. The sealed snapshot is well formed, but the model
// should degrade gracefully on a malformed record instead of emitting
// NaN values, duplicate slugs or a farm step outside the gate's length
// limits: non-finite numbers become null/zero, chains are de-duplicated,
// an unparseable listing date counts as unreported, and the first record
// wins when a slug repeats.
export function normalizeProtocol(raw: Protocol): Protocol {
  const slug = String(raw.slug ?? '').trim();
  const finiteOrNull = (v: number | null): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const listed = typeof raw.listed_at === 'string' && !Number.isNaN(Date.parse(raw.listed_at))
    ? raw.listed_at : null;
  return {
    slug,
    name: String(raw.name ?? '').trim() || slug,
    category: typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : null,
    chains: [...new Set((Array.isArray(raw.chains) ? raw.chains : [])
      .map((c) => String(c).trim()).filter(Boolean))],
    tvl_usd: Math.max(0, finiteOrNull(raw.tvl_usd) ?? 0),
    change_7d: finiteOrNull(raw.change_7d),
    mcap_usd: finiteOrNull(raw.mcap_usd),
    listed_at: listed,
    gecko_id: raw.gecko_id ? String(raw.gecko_id) : null,
    symbol: raw.symbol ? String(raw.symbol) : null,
  };
}

export function normalizeSnapshot(snapshot: Snapshot): Snapshot {
  const seen = new Set<string>();
  const protocols: Protocol[] = [];
  for (const raw of snapshot.protocols ?? []) {
    const p = normalizeProtocol(raw);
    if (!p.slug || /\s/.test(p.slug) || seen.has(p.slug)) continue;
    seen.add(p.slug);
    protocols.push(p);
  }
  return {
    as_of: snapshot.as_of,
    source: snapshot.source ?? '',
    floor_usd: Number.isFinite(snapshot.floor_usd) ? snapshot.floor_usd : 0,
    protocols,
    watchlist: [...new Set(snapshot.watchlist ?? [])].filter((s) => seen.has(s)),
  };
}

function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// Calibrate one multiple per category from token-bearing peers, and keep
// the calibration table itself so the dashboard can show its working.
export function calibrate(snapshot: Snapshot): { global: number; byCategory: Map<string, Calibration> } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (recordsNoToken(p) || p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!(ratio > 0) || ratio > 20) continue; // drop broken records, keep the field
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  // No token-bearing peer at all: fall back to a stated 0.20x prior rather
  // than pricing the board off NaN. Confidence scores flag the thin sample.
  const global = all.length ? clamp(median(all), 0.03, 1.2) : 0.2;
  const byCategory = new Map<string, Calibration>();
  for (const [category, ratios] of ratiosByCategory) {
    // Winsorise the peer median first: one outlier peer must not price a
    // whole category. Then shrink thin samples toward the global median
    // with weight n/(n+8), so a single peer barely moves the multiple.
    const med = clamp(median(ratios), 0.02, 1.0);
    const weight = ratios.length / (ratios.length + 8);
    const multiple = clamp(weight * med + (1 - weight) * global, 0.03, 1.2);
    byCategory.set(category, { category, peers: ratios.length, medianRatio: med, multiple });
  }
  return { global, byCategory };
}

function ageYears(listedAt: string | null, asOf: string): number {
  if (listedAt === null) return 1.5; // unreported: assume mid-life, flagged in confidence
  const ms = Date.parse(asOf) - Date.parse(listedAt);
  if (!Number.isFinite(ms)) return 1.5;
  // A listing date after the snapshot clamps to zero, never negative age.
  return clamp(ms / (365.25 * 24 * 3600 * 1000), 0, 12);
}

// Risk points: higher is riskier. Concentration, outflows, youth and a
// small base all argue the launch, if it comes, prices at a discount.
// Every point carries its reason, so the detail view can show the grade's
// working instead of asking the reader to trust a letter.
const RISKY_CATEGORIES = new Set([
  'Basis Trading', 'Derivatives', 'Farm', 'Leveraged Farming',
  'Prediction Market', 'Interest Rate Derivatives', 'Uncollateralized Lending',
]);

function riskAssessment(p: Protocol, age: number): { points: number; reasons: string[] } {
  let points = 0;
  const reasons: string[] = [];
  const add = (n: number, why: string) => { points += n; reasons.push(`+${n} ${why}`); };
  if (p.chains.length <= 1) add(16, 'single-chain concentration');
  else if (p.chains.length === 2) add(7, 'only two chains');
  const change = p.change_7d;
  if (change === null) add(6, '7-day change unreported');
  else if (change <= -15) add(24, `sharp outflow (${change.toFixed(1)}% in 7d)`);
  else if (change <= -8) add(16, `outflow (${change.toFixed(1)}% in 7d)`);
  else if (change < 0) add(7, `mild outflow (${change.toFixed(1)}% in 7d)`);
  // A vertical inflow is not pure good news: one incentivised wallet or a
  // points campaign can print it, and it often mean-reverts before launch.
  else if (change >= 50) add(10, `spike inflow (+${change.toFixed(0)}% in 7d) may be incentivised`);
  else if (change >= 25) add(5, `fast inflow (+${change.toFixed(0)}% in 7d), durability unproven`);
  if (p.listed_at === null) add(4, 'listing date unreported');
  else if (age < 0.35) add(15, 'tracked for under five months');
  else if (age < 1) add(8, 'tracked for under a year');
  if (p.tvl_usd < 15_000_000) add(12, 'small TVL base');
  else if (p.tvl_usd < 50_000_000) add(6, 'below the watchlist floor');
  if (p.category !== null && RISKY_CATEGORIES.has(p.category)) add(8, `${p.category} economics are reflexive`);
  if (reasons.length === 0) reasons.push('no concentration, outflow or youth flags in the snapshot');
  return { points: clamp(points, 0, 85), reasons };
}

function signalsFor(p: Protocol, age: number, watchlist: boolean, floor: number, peerCount: number): string[] {
  const signals: string[] = [];
  if (watchlist) signals.push('Watchlist');
  else if (p.tvl_usd < floor) signals.push('Early, below floor');
  const change = p.change_7d;
  if (change !== null && change >= 50) signals.push('Spike check');
  else if (change !== null && change >= 5) signals.push('Momentum');
  if (change !== null && change <= -10) signals.push('Outflow watch');
  if (change !== null && Math.abs(change) < 2 && age >= 1.5) signals.push('Steady TVL');
  if (age >= 2.5 && p.listed_at !== null) signals.push('Long overdue');
  if (p.chains.length >= 4) signals.push('Multi-chain');
  if (p.tvl_usd >= 500_000_000) signals.push('Whale TVL');
  if (age < 0.5 && p.listed_at !== null) signals.push('New listing');
  if (peerCount <= 1) signals.push('Thin peer sample');
  return signals.slice(0, 4);
}

function dataFlagsFor(p: Protocol, peerCount: number): string[] {
  const flags: string[] = [];
  if (p.change_7d === null) flags.push('7-day change unreported: momentum held neutral');
  if (p.listed_at === null) flags.push('listing date unreported: age assumed 1.5 years');
  if (peerCount === 0) flags.push('no token-bearing category peers: global multiple used');
  else if (peerCount <= 2) flags.push(`only ${peerCount} token-bearing category peer(s): multiple heavily shrunk to global`);
  if (p.chains.length === 0) flags.push('no chains recorded in the snapshot');
  return flags;
}

// ---- Farm plans -------------------------------------------------------
// One playbook per category family, parameterised by the protocol's own
// name, chains and size. Every plan states money and time, because a
// step without a cost is a slogan. Amounts scale with TVL tier: a whale
// protocol needs a bigger deposit to register; a small one rewards
// consistency over size.

interface Playbook {
  action: string;
  second: string;
  cadence: string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  'Risk Curators': {
    action: 'deposit into two different curated vaults rather than one, so both the curator and the underlying market see your address',
    second: 'rebalance a slice between vaults once, and leave a small balance in the oldest vault you used',
    cadence: 'top up the smaller vault by about 10% every two weeks instead of one lump sum',
  },
  'Onchain Capital Allocator': {
    action: 'allocate into the flagship vault and one newer strategy vault, splitting roughly 70/30',
    second: 'claim and restake any yield or points balance the dashboard shows, in the same wallet',
    cadence: 'add a fixed weekly tranche and never withdraw in the first month',
  },
  Lending: {
    action: 'supply a blue-chip asset, borrow a small amount against it, and keep the health factor above 2',
    second: 'open a second position in a different market so you are not a single-pool user',
    cadence: 'repay and re-borrow a small slice monthly to show recurring activity',
  },
  Dexs: {
    action: 'provide liquidity in a major pair and route a few ordinary swaps through the same wallet',
    second: 'add a second, smaller LP position in a newer pool the protocol is promoting',
    cadence: 'swap once a week in varying sizes rather than wash-trading round trips',
  },
  Yield: {
    action: 'stake into the main yield vault and leave the receipt token unstaked in your wallet',
    second: 'compound the yield once by hand instead of auto-compounding everything',
    cadence: 'add a small deposit every two weeks and log the points balance each time',
  },
  'Yield Aggregator': {
    action: 'deposit into two strategies with different risk profiles and keep both positions open',
    second: 'migrate one position when a new strategy launches, early users of new vaults are usually counted',
    cadence: 'top up monthly and keep at least one position untouched for 90 days',
  },
  RWA: {
    action: 'buy and hold the tokenised asset through the official app, completing any KYC the issuer requires',
    second: 'reinvest the first yield payout instead of withdrawing it to cash',
    cadence: 'hold through at least two payout cycles and add one small purchase per cycle',
  },
  Derivatives: {
    action: 'trade small, real size on the main market and keep margin deposited between sessions',
    second: 'provide a modest amount of liquidity to the vault or insurance fund if one exists',
    cadence: 'trade on at least three separate days a week for a month, avoiding self-matched volume',
  },
  CDP: {
    action: 'open a collateralised position at a conservative ratio and mint a small amount of the stablecoin',
    second: 'use the minted stablecoin in one partner protocol so the position leaves a second footprint',
    cadence: 'adjust the position monthly and never let it sit at liquidation risk',
  },
  Restaking: {
    action: 'restake through the protocol and delegate to an operator rather than leaving funds undelegated',
    second: 'opt into one actively validated service or module when the option appears',
    cadence: 'add a small amount monthly and keep the original stake untouched',
  },
  'Basis Trading': {
    action: 'deposit into the basis vault and hold through a full funding-rate cycle',
    second: 'split across two vaults or epochs so a single epoch snapshot cannot miss you',
    cadence: 'top up when funding is calm, not after a spike, and hold at least 60 days',
  },
  Chain: {
    action: 'bridge a working balance in and use three native apps: a swap, a lend and a mint or stake',
    second: 'keep a small balance of the native asset and transact in different weeks, not one afternoon',
    cadence: 'make one genuine transaction a week for eight weeks',
  },
  Payments: {
    action: 'route real payments through the network and keep a channel or balance open between them',
    second: 'pay a second counterparty so the activity is not a single loop back to yourself',
    cadence: 'transact weekly in ordinary amounts for at least two months',
  },
  'Prediction Market': {
    action: 'take small, genuine positions on both sides of different markets rather than one directional bet',
    second: 'provide a modest amount of liquidity to one market and leave it through settlement',
    cadence: 'trade in at least four separate weeks, keeping each position small enough to hold to resolution',
  },
  Farm: {
    action: 'stake into the main farm with a blue-chip pair and harvest by hand at least once',
    second: 'open a second, smaller position in a newer pool instead of concentrating in the highest-APY farm',
    cadence: 'compound weekly for two months and exit any pool whose emissions are cut to zero',
  },
  'Liquidity Manager': {
    action: 'deposit into a managed concentrated-liquidity vault and leave the position in range through a rebalance',
    second: 'add a second vault on a different pair so both strategies record your address',
    cadence: 'top up monthly and keep one position untouched for at least 60 days',
  },
  'Staking Pool': {
    action: 'stake through the pool and keep the receipt token in the same wallet rather than selling it',
    second: 'claim rewards once and restake them, so the wallet shows a full earn-and-compound cycle',
    cadence: 'add a small amount every two weeks and hold through one full reward epoch',
  },
  Insurance: {
    action: 'buy a small cover policy on a protocol you actually use, sized to a real position',
    second: 'provide a modest amount of underwriting capital if the pool is open to retail',
    cadence: 'renew once at expiry instead of letting the first policy lapse silently',
  },
  Indexes: {
    action: 'buy the index token through the official app and hold it rather than trading in and out',
    second: 'add a second index or rebalance into the newest constituent set when it launches',
    cadence: 'add a fixed small amount monthly for at least three rebalances',
  },
  'Leveraged Farming': {
    action: 'open a low-leverage position (under 2x) with a wide liquidation buffer and monitor it weekly',
    second: 'close and reopen once at a smaller size, showing the wallet can manage risk, not just open',
    cadence: 'keep the position for 6-8 weeks and never add leverage to chase a rumoured snapshot',
  },
  CeDeFi: {
    action: 'complete any required verification, then use both the custodial balance and one on-chain feature',
    second: 'make one withdrawal to self-custody and one deposit back, so both rails record activity',
    cadence: 'transact monthly in ordinary amounts and keep a small standing balance',
  },
  'Stablecoin Wrapper': {
    action: 'wrap a modest amount and use the wrapped asset in one partner protocol',
    second: 'unwrap part of the position and re-wrap it later, completing a full round trip',
    cadence: 'hold a wrapped balance for at least 60 days with one small top-up midway',
  },
  'Dual-Token Stablecoin': {
    action: 'hold both the stable leg and a small amount of the volatile leg, as the design intends',
    second: 'provide liquidity to the pair or stake the volatile leg if a module exists',
    cadence: 'rebalance monthly and hold through one peg-stress week without panic-selling',
  },
  'Decentralized BTC': {
    action: 'mint or buy a small amount through the official route and hold it in self-custody',
    second: 'use it as collateral or in a liquidity pool on one partner protocol',
    cadence: 'hold for at least two months and add one small purchase in a different week',
  },
  'Uncollateralized Lending': {
    action: 'lend a small amount to a named borrower pool after reading its default history',
    second: 'spread across two pools or maturities so one default cannot end the plan',
    cadence: 'roll the position once at maturity instead of withdrawing at the first unlock',
  },
  'Governance Incentives': {
    action: 'delegate or vote with a small governance position in at least two separate proposals',
    second: 'claim the incentive once and keep part of it rather than selling the whole amount',
    cadence: 'vote monthly; governance snapshots usually reward repeated participation, not one vote',
  },
  'Crypto Card Issuer': {
    action: 'order the card if eligible and route ordinary small spending through it',
    second: 'top up from a second chain or asset so the account shows more than one funding rail',
    cadence: 'spend in at least six separate weeks, keeping receipts for any points dispute',
  },
  'OTC Marketplace': {
    action: 'complete one small genuine trade through the official escrow or settlement flow',
    second: 'leave a standing quote or listing open for a few weeks rather than only taking offers',
    cadence: 'trade once a month in ordinary size and never wash-trade with your own wallets',
  },
  'Collateral Markets': {
    action: 'post collateral and borrow a small amount, keeping a wide health buffer',
    second: 'use a second collateral type so the wallet is not tied to one market',
    cadence: 'adjust monthly and repay in full once before borrowing again',
  },
  'CDP Manager': {
    action: 'open a managed vault at a conservative ratio and let the automation run for a month',
    second: 'change one automation parameter by hand so the wallet shows active management',
    cadence: 'top up collateral monthly and never run the vault near liquidation',
  },
};

const DEFAULT_PLAYBOOK: Playbook = {
  action: 'use the core product with real size: deposit, stake or trade through the official app',
  second: 'use a second feature of the same protocol so the wallet is not a one-action address',
  cadence: 'return weekly with a small genuine action for at least eight weeks',
};

function sizeTier(tvl: number): { deposit: string; gas: string; weeks: string } {
  if (tvl >= 500_000_000) return { deposit: '$2,000-$10,000', gas: '$30-$80', weeks: '10-14 weeks' };
  if (tvl >= 100_000_000) return { deposit: '$500-$3,000', gas: '$15-$50', weeks: '8-12 weeks' };
  if (tvl >= 50_000_000) return { deposit: '$250-$1,500', gas: '$10-$40', weeks: '8-10 weeks' };
  return { deposit: '$100-$750', gas: '$5-$25', weeks: '6-10 weeks' };
}

// Near-duplicate categories share a playbook instead of falling through
// to the generic plan.
const PLAYBOOK_ALIASES: Record<string, string> = {
  'Interest Rate Derivatives': 'Derivatives',
  'Collateral Management': 'Collateral Markets',
  'Options Vault': 'Yield',
  Options: 'Derivatives',
  Synthetics: 'Derivatives',
  Launchpad: 'Chain',
  Privacy: 'Payments',
  'Token Locker': 'Yield',
  'NFT Marketplace': 'OTC Marketplace',
  'AI Agents': 'Chain',
  'Decentralized AI': 'Chain',
  'Reserve Currency': 'CDP',
  'Algo-Stables': 'CDP',
  'Stablecoin Issuer': 'CDP',
  DOR: 'Yield',
};

// The gate wants every step 20-600 characters once trimmed. Playbook text
// is well inside that, but a very long chain name interpolated into a step
// must not push it out, so clamp on a word boundary as a last resort.
function clampStep(step: string): string {
  const trimmed = step.trim();
  if (trimmed.length <= 600) return trimmed;
  return `${trimmed.slice(0, 597).replace(/\s+\S*$/, '')}...`;
}

export function farmPlan(p: Protocol): { steps: string[]; cost: string; weeks: string } {
  const category = p.category ?? '';
  const book = PLAYBOOKS[category] ?? PLAYBOOKS[PLAYBOOK_ALIASES[category] ?? ''] ?? DEFAULT_PLAYBOOK;
  const tier = sizeTier(p.tvl_usd);
  const shortChain = (c: string | undefined): string | undefined =>
    c === undefined ? undefined : c.length > 48 ? `${c.slice(0, 45)}...` : c;
  const homeChain = shortChain(p.chains[0]) ?? 'its home chain';
  const secondChain = shortChain(p.chains[1]);
  const steps = [
    `Start on ${homeChain}: ${book.action}. Budget ${tier.deposit} of working capital and ${tier.gas} for gas and bridging over the whole plan.`,
    secondChain
      ? `Repeat a smaller version on ${secondChain}: multi-chain users are the cheapest sybil filter to pass, and it costs one extra bridge fee.`
      : `Stay on ${homeChain} but split activity across two sessions a week apart, so the address does not look like a one-day snapshot farmer.`,
    `Then ${book.second}. Keep screenshots or a note of dates and amounts; if a points page exists, check it weekly.`,
    `Cadence: ${book.cadence}. Plan on ${tier.weeks} total; most snapshots reward duration and consistency over a single large deposit.`,
    `Risk control: cap this protocol at 5% of your farm budget, withdraw if TVL falls another 25% in a week, and never chase a rumoured snapshot date with borrowed money.`,
  ];
  return { steps: steps.map(clampStep), cost: `${tier.deposit} + ${tier.gas} gas`, weeks: tier.weeks };
}

// ---- Scoring ----------------------------------------------------------

export function scoreAll(snapshot: Snapshot, boardSize: number): {
  rows: Scored[];
  calibration: Calibration[];
  globalMultiple: number;
  universe: { protocols: number; noToken: number; candidates: number; tokenPeers: number };
} {
  const snap = normalizeSnapshot(snapshot);
  const { global, byCategory } = calibrate(snap);
  const watchlist = new Set(snap.watchlist);
  const candidates = snap.protocols.filter(isLaunchCandidate);
  const candidateSlugs = new Set(candidates.map((p) => p.slug));
  // Score every protocol once, then choose tiers. Scoring only candidates
  // would silently drop a watchlist protocol the candidate filter happens
  // to exclude (a category or name pattern the house rule reads
  // differently), and coverage of the watchlist is a hard gate, not a hope.
  const scored: Scored[] = snap.protocols.map((p) => {
    const category = p.category ?? 'Uncategorised';
    const cal = byCategory.get(category);
    const multiple = cal?.multiple ?? global;
    const age = ageYears(p.listed_at, snap.as_of);
    const momentum = clamp(1 + clamp(p.change_7d ?? 0, -30, 30) * 0.006, 0.82, 1.18);
    const maturity = clamp(0.82 + 0.14 * Math.sqrt(age), 0.82, 1.28);
    const breadth = clamp(0.94 + 0.045 * Math.log2(1 + p.chains.length), 0.94, 1.14);
    const { points: risk, reasons: riskReasons } = riskAssessment(p, age);
    const riskDiscount = 1 - risk / 220;
    const tokenRecorded = !recordsNoToken(p);
    // A token that already trades is priced by its own market cap when the
    // snapshot carries one; it only reaches the board as a labelled
    // fallback, never mixed silently into the pre-token ranking.
    const modelled = p.tvl_usd * multiple * momentum * maturity * breadth * riskDiscount;
    const implied = clamp(
      Math.round(tokenRecorded && p.mcap_usd !== null && p.mcap_usd > 0 ? p.mcap_usd : modelled),
      1000, 100_000_000_000_000);
    const spikePenalty = p.change_7d !== null && Math.abs(p.change_7d) >= 50 ? 8 : 0;
    const confidence = Math.round(clamp(
      38 + Math.min(24, (cal?.peers ?? 0) * 2) + (p.listed_at ? 12 : 0) +
      (p.change_7d !== null ? 10 : 0) + Math.min(16, p.chains.length * 3) - spikePenalty, 5, 97));
    // Scenario band, not false precision: the less the snapshot supports
    // the estimate (thin peers, missing fields), the wider the band.
    const spread = clamp(0.18 + (100 - confidence) / 160, 0.2, 0.75);
    const impliedLow = Math.max(1000, Math.round(implied * (1 - spread)));
    const impliedHigh = Math.min(100_000_000_000_000, Math.round(implied * (1 + spread)));
    const plan = farmPlan(p);
    return {
      slug: p.slug, name: p.name, category, chains: p.chains, tvl: p.tvl_usd,
      change7d: p.change_7d, listedAt: p.listed_at, ageYears: Math.round(age * 100) / 100,
      watchlist: watchlist.has(p.slug),
      tier: watchlist.has(p.slug) ? 'watchlist' : candidateSlugs.has(p.slug) ? 'candidate' : 'fallback',
      tokenRecorded, implied, impliedLow, impliedHigh,
      multiple: Math.round(multiple * 1000) / 1000,
      peerCount: cal?.peers ?? 0,
      peerMedian: cal ? Math.round(cal.medianRatio * 1000) / 1000 : null,
      momentum: Math.round(momentum * 1000) / 1000,
      maturity: Math.round(maturity * 1000) / 1000, breadth: Math.round(breadth * 1000) / 1000,
      riskDiscount: Math.round(riskDiscount * 1000) / 1000, riskScore: risk,
      riskGrade: risk <= 18 ? 'A' : risk <= 34 ? 'B' : risk <= 50 ? 'C' : 'D',
      riskReasons, dataFlags: dataFlagsFor(p, cal?.peers ?? 0),
      confidence,
      signals: signalsFor(p, age, watchlist.has(p.slug), snap.floor_usd, cal?.peers ?? 0),
      // Illustrative community pool if 8% of implied value were allocated.
      poolUsd: Math.round(implied * 0.08),
      farmSteps: plan.steps, farmCost: plan.cost, farmWeeks: plan.weeks,
    };
  });
  const byValue = (a: Scored, b: Scored) =>
    b.implied - a.implied || b.tvl - a.tvl || a.slug.localeCompare(b.slug);
  scored.sort(byValue);
  // The watchlist is the floor: every watchlist protocol is on the board
  // even if it outnumbers the target size, then the highest-implied early
  // candidates fill the rest. Only if a snapshot holds too few candidates
  // for a valid 100-row board do labelled fallbacks enter, no-token
  // products first and token-bearing protocols last.
  const target = Math.max(boardSize, watchlist.size);
  const chosen = new Map<string, Scored>();
  for (const row of scored) if (row.tier === 'watchlist') chosen.set(row.slug, row);
  for (const row of scored) {
    if (chosen.size >= target) break;
    if (row.tier === 'candidate') chosen.set(row.slug, row);
  }
  if (chosen.size < 100) {
    for (const row of scored) {
      if (chosen.size >= Math.min(100, snap.protocols.length)) break;
      if (!row.tokenRecorded) chosen.set(row.slug, row);
    }
    for (const row of scored) {
      if (chosen.size >= Math.min(100, snap.protocols.length)) break;
      chosen.set(row.slug, row);
    }
  }
  const rows = [...chosen.values()].sort(byValue);
  // Rank order must never see implied value rise. Sorting already ensures
  // it; this pass also absorbs any future rounding change in scoring.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied > rows[i - 1]!.implied) rows[i]!.implied = rows[i - 1]!.implied;
  }
  const calibration = [...byCategory.values()]
    .sort((a, b) => b.peers - a.peers || a.category.localeCompare(b.category));
  return {
    rows, calibration, globalMultiple: Math.round(global * 1000) / 1000,
    universe: {
      protocols: snap.protocols.length,
      noToken: snap.protocols.filter(recordsNoToken).length,
      candidates: candidates.length,
      tokenPeers: snap.protocols.filter((p) => !recordsNoToken(p) && p.mcap_usd !== null).length,
    },
  };
}
