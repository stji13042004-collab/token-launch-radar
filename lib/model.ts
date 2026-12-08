// Token Launch Radar — value model (Node 22, standard library only, deterministic).
//
// Question answered: "if this protocol issued a token and its record stayed as it is,
// what would that token plausibly be worth, and is it worth a farmer's next dollar?"
// It never predicts whether or when a token launches. "Records no token" is DefiLlama's
// record, not proof that none exists.
//
// Selection (the watchlist is a floor, never a ceiling):
//   * every watchlist slug is ranked, unconditionally (the gate's coverage row);
//   * plus EVERY eligible pre-token protocol below the watchlist floor — the early
//     radar — not an arbitrary top-N slice;
//   * above-floor protocols the house list left out are set aside, not ranked: the
//     snapshot hides parentProtocol, so the reason (wrapped/staked/bridged product of
//     a trading token) is invisible here and guessing would pollute the board;
//   * protocols recording a token are never ranked; they are the pricing evidence.
//
// Implied value, derived only from the snapshot's own figures:
//   implied = TVL x categoryMultiple x growthMult x ageMult x breadthMult
//   categoryMultiple: median mcap/TVL of live-token protocols in the same category,
//     log-shrunk toward the global median by comp count n/(n+5), clamped [0.04, 0.90].
//     A category the market prices richly (DEXs) is not priced like a curator vault.
//   growthMult = 1 + 0.28*tanh(change_7d/35)  (bounded, outlier-proof; missing = 0.97)
//   ageMult    = 0.82 + 0.18*(1-exp(-ageDays/900))  (survival without a token is
//     evidence of real demand, capped so age alone never wins; unknown age = 0.90)
//   breadthMult = 1 + 0.02*min(chains-1, 5)  (distribution across chains)
// Low/high scenarios reuse the category comps' 25th/75th percentile multiples with
// the same shrinkage, so the band is the market's dispersion, not a made-up +/-x%.
// Farm priority (0-100) is a separate claim from implied value: log value, momentum,
// confidence, capital efficiency and an early-discovery bonus. Rank stays by implied
// value; priority tells a small farmer where the next dollar works hardest.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: Protocol[]; watchlist: string[];
}

const EXCLUDED = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const DAY = 86_400_000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export const recordsNoToken = (p: Protocol) =>
  p.mcap_usd === null && p.gecko_id === null && p.symbol === null;

/** Eligible for the early radar: pre-token and not a product of a trading token. */
export function isEligibleEarly(p: Protocol): boolean {
  return recordsNoToken(p) && !(p.category && EXCLUDED.has(p.category))
    && !VERSIONED.test(p.name) && !WRAPPED_WORD.test(p.name)
    && !EXCHANGE_PREFIX.test(p.name);
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`), b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY));
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const i = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}

export interface CategoryComps {
  category: string; n: number; median_ratio: number; source: string;
  multiple: number; low_multiple: number; high_multiple: number;
}

/** Economic families: a category with <4 live comps borrows its family's pool.
 *  One live curator priced at 3x TVL must not price every curator vault. */
const FAMILIES: Record<string, string[]> = {
  'vault/curator': ['Risk Curators', 'Onchain Capital Allocator', 'Yield Aggregator',
    'Liquidity Manager', 'Yield', 'Leveraged Farming', 'Farm', 'Options Vault'],
  'credit/stable': ['Lending', 'CDP', 'CDP Manager', 'Collateral Management',
    'Collateral Markets', 'Dual-Token Stablecoin', 'Algo-Stables', 'Stablecoin Issuer',
    'Stablecoin Wrapper', 'Uncollateralized Lending', 'Reserve Currency', 'CeDeFi'],
  'trading': ['Dexs', 'Derivatives', 'Options', 'Prediction Market', 'Synthetics',
    'Interest Rate Derivatives'],
  'staking': ['Restaking', 'Staking Pool', 'Anchor BTC', 'Decentralized BTC'],
};

/** Live-token pricing evidence: winsorised mcap/TVL, family-pooled when thin,
 *  log-shrunk to the global median; thin pools also widen the low-high band. */
export function categoryComps(snapshot: Snapshot): { global_median: number; comps: CategoryComps[] } {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0
    && p.tvl_usd >= 5_000_000 && !(p.category && EXCLUDED.has(p.category)));
  // Winsorise: a 400x outlier (tiny TVL, huge mcap) is not pricing evidence.
  const ratio = (p: Protocol) => clamp(p.mcap_usd! / p.tvl_usd, 0.002, 2.5);
  const all = live.map(ratio).sort((a, b) => a - b);
  const globalMedian = all.length ? quantile(all, 0.5) : 0.25;
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    byCat.set(key, [...(byCat.get(key) ?? []), ratio(p)]);
  }
  const familyOf = new Map<string, string>();
  for (const [fam, cats] of Object.entries(FAMILIES)) for (const c of cats) familyOf.set(c, fam);
  const shrink = (r: number, n: number) => {
    const w = n / (n + 6); // thin pools borrow strength from the whole market
    return clamp(Math.exp(w * Math.log(Math.max(r, 1e-6)) + (1 - w) * Math.log(globalMedian)), 0.04, 0.90);
  };
  const categories = [...new Set(snapshot.protocols.map((p) => p.category ?? 'Uncategorised'))]
    .filter((c) => !EXCLUDED.has(c));
  const comps = categories.map((category) => {
    const own = byCat.get(category) ?? [];
    let pool = own, source = `${own.length} live comps`;
    if (own.length < 4 && familyOf.has(category)) {
      pool = FAMILIES[familyOf.get(category)!]!.flatMap((c) => byCat.get(c) ?? []);
      source = `${familyOf.get(category)} family pool (${pool.length} comps, ${own.length} own)`;
    }
    if (!pool.length) { pool = all; source = 'global pool (no category comps)'; }
    const s = [...pool].sort((a, b) => a - b);
    const n = s.length;
    const widen = n >= 8 ? 1 : n >= 4 ? 1.3 : 1.7; // uncertainty, not false precision
    const multiple = shrink(quantile(s, 0.5), n);
    return {
      category, n, median_ratio: r4(quantile(s, 0.5)), source,
      multiple: r4(multiple),
      low_multiple: r4(clamp(Math.min(shrink(quantile(s, 0.25), n), multiple) / widen, 0.02, 0.90)),
      high_multiple: r4(clamp(Math.max(shrink(quantile(s, 0.75), n), multiple) * widen, 0.04, 1.20)),
    };
  }).sort((a, b) => b.n - a.n || (a.category < b.category ? -1 : 1));
  return { global_median: r4(globalMedian), comps };
}

export interface Scored {
  p: Protocol; segment: 'watchlist' | 'early'; age: number | null;
  multiple: number; comp_n: number; growth_mult: number; age_mult: number;
  breadth_mult: number; implied: number; low: number; high: number;
  confidence: number; flags: string[];
}

export function score(p: Protocol, snapshot: Snapshot, comps: Map<string, CategoryComps>,
  globalMedian: number, segment: 'watchlist' | 'early'): Scored {
  const c = comps.get(p.category ?? 'Uncategorised');
  const multiple = c ? c.multiple : clamp(globalMedian, 0.04, 0.90);
  const lowM = c ? c.low_multiple : multiple * 0.45;
  const highM = c ? c.high_multiple : Math.min(0.9, multiple * 2.2);
  const growthMult = p.change_7d === null ? 0.97 : 1 + 0.28 * Math.tanh(p.change_7d / 35);
  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageMult = age === null ? 0.90 : 0.82 + 0.18 * (1 - Math.exp(-age / 900));
  const breadthMult = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 5);
  const rest = growthMult * ageMult * breadthMult;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * rest));
  const flags: string[] = [];
  if (p.change_7d !== null && p.change_7d <= -10) flags.push('Sharp 7d outflow');
  if (p.change_7d !== null && p.change_7d >= 15) flags.push('Hot 7d inflow — check it is not one wallet');
  if (p.change_7d === null) flags.push('No 7d change reported');
  if (age === null) flags.push('Listing date unknown');
  if (age !== null && age < 120) flags.push('Newly tracked (<120d)');
  if (p.chains.length <= 1) flags.push('Single-chain concentration');
  if (!c || c.n < 3) flags.push('Thin category comps');
  if (p.tvl_usd >= 1_000_000_000) flags.push('Very large TVL — airdrop likely diluted');
  const confidence = Math.round(clamp(
    26 + Math.min(20, 5 * Math.log2((c?.n ?? 0) + 1)) + (age === null ? 0 : 14)
    + (p.change_7d === null ? 0 : 12) + Math.min(10, p.chains.length * 2)
    + (p.tvl_usd >= snapshot.floor_usd ? 8 : p.tvl_usd >= 15_000_000 ? 5 : 2), 5, 94));
  return {
    p, segment, age, multiple: r4(multiple), comp_n: c?.n ?? 0,
    growth_mult: r4(growthMult), age_mult: r4(ageMult), breadth_mult: r4(breadthMult),
    implied, low: Math.max(1, Math.round(p.tvl_usd * lowM * rest)),
    high: Math.max(implied, Math.round(p.tvl_usd * highM * rest)),
    confidence, flags,
  };
}

/** Capital tiers a farmer actually chooses between, scaled to protocol size. */
export function capitalTiers(p: Protocol): { test: number; core: number; serious: number } {
  if (p.tvl_usd >= 1_000_000_000) return { test: 100, core: 500, serious: 2500 };
  if (p.tvl_usd >= 200_000_000) return { test: 50, core: 250, serious: 1000 };
  if (p.tvl_usd >= 50_000_000) return { test: 25, core: 150, serious: 750 };
  return { test: 10, core: 75, serious: 400 };
}

const chainOf = (p: Protocol) => p.chains[0] ?? 'its main chain';
const secondChain = (p: Protocol) => p.chains[1] ?? null;

/** The category's genuine-use action — what a real user does, not wash activity. */
function coreAction(p: Protocol, amount: number): string {
  const c = (p.category ?? '').toLowerCase(), ch = chainOf(p), n = p.name;
  if (/lend|cdp|collateral|money market/.test(c))
    return `Supply $${amount} of a major stablecoin to ${n} on ${ch}, then borrow a small amount against it and repay it — both sides of the market, kept open`;
  if (/dex|swap|amm/.test(c))
    return `Add $${amount} to a major-pair pool on ${n} (${ch}) and make two genuine swaps of $20-$50 a week apart; keep the LP position open`;
  if (/curator|allocator|vault|yield aggregator/.test(c))
    return `Deposit $${amount} into a mainstream ${n} vault on ${ch} (not the highest-APY exotic one) and keep the vault shares in the same wallet`;
  if (/rwa|treasury|credit/.test(c))
    return `Mint or buy $${amount} of ${n}'s yield-bearing asset on ${ch} after checking redemption terms, lockups and who the issuer is; hold it, do not flip it`;
  if (/basis|delta|hedg/.test(c))
    return `Deposit $${amount} into ${n}'s delta-neutral vault on ${ch} and read how the hedge is maintained before adding more; keep the receipt token`;
  if (/derivative|perpetual|options|prediction/.test(c))
    return `Deposit $${amount} of margin on ${n} (${ch}) and trade small, real positions you would take anyway — volume from wash trades is usually filtered out`;
  if (/restak|staking pool|liquid/.test(c))
    return `Stake $${amount} of the base asset through ${n} on ${ch}, keep the receipt, and delegate/assign it to an operator if the app asks`;
  if (/insurance|cover/.test(c))
    return `Buy $${amount} of cover (or underwrite a small pool) on ${n} via ${ch} and keep the policy until it expires naturally`;
  if (/payments|stable/.test(c))
    return `Mint/hold $${amount} of ${n}'s stable asset on ${ch} and use it in one real payment or pool deposit rather than parking it idle`;
  if (/chain|rollup|layer/.test(c))
    return `Bridge $${amount} to ${n}, then use two native apps there (a swap and a lending/vault deposit) and leave a balance on-chain`;
  if (/yield|farm/.test(c))
    return `Deposit $${amount} into ${n}'s flagship yield strategy on ${ch}, auto-compound if offered, and keep the position through at least one rebalance`;
  return `Deposit $${amount} into ${n}'s main product on ${ch} and use it the way a normal user would, keeping the position in one wallet`;
}

/** Seven concrete steps: verify, fund, act, broaden, persist, review, claim safely. */
export function farmSteps(s: Scored): string[] {
  const p = s.p, t = capitalTiers(p), ch = chainOf(p), ch2 = secondChain(p);
  const weeks = s.age !== null && s.age < 180 ? 8 : 6;
  const gas = /ethereum/i.test(ch) ? '$3-$15' : '$0.10-$2';
  const steps = [
    `Verify first (15 min, $0): reach ${p.name} only via links from its own docs/socials, bookmark it, and confirm the app shows no token/points claim yet — it records no token in this snapshot, which is not proof none exists. Never connect to a site sent by DM.`,
    `Fund one dedicated wallet on ${ch} with $${t.core} plus gas money (about ${gas} per transaction on ${ch}); start with a $${t.test} test deposit, confirm it lands and can be withdrawn, then top up to $${t.core}. One genuine wallet beats many sybil wallets, which are routinely filtered.`,
    `Core position (15-30 min, $${t.core} capital + ${gas} gas): ${coreAction(p, t.core)}. Screenshot the position and note the date, amount and transaction hash in a farm log.`,
    ch2
      ? `Broaden the footprint (20 min, ~$${t.test} + gas): repeat a smaller version on ${ch2}, ${p.name}'s second chain (${p.chains.length} chains in total), so activity is not single-chain if a snapshot weights breadth.`
      : `Broaden the footprint (20 min, ~$${t.test} + gas): use a second product surface of ${p.name} on ${ch} (another pool, vault or market) so the wallet is not a one-transaction address.`,
    `Persist ${weeks} weeks (10 min/week, ~${gas} gas/week): one genuine action a week — add $10-$25, rebalance, vote if governance exists, or claim/re-stake rewards. Steady age and varied actions survive snapshot filters better than one big deposit.`,
    `Review at week ${Math.ceil(weeks / 2)} and week ${weeks} (10 min, $0): check TVL trend (snapshot 7d change: ${p.change_7d === null ? 'unreported' : `${p.change_7d > 0 ? '+' : ''}${p.change_7d.toFixed(1)}%`}), any points page, and whether implied value still justifies the capital; exit if TVL halves or withdrawals pause. Serious tier if it holds up: $${t.serious}.`,
    `Claim safely when/if a token launches (10 min, gas only): claim only from the bookmarked official site, never pay a "claim fee", never sign a blind approval, and revoke token approvals afterwards. If no token comes, unwind in reverse order and keep the log for taxes.`,
  ];
  return steps.map((x) => x.slice(0, 600));
}

export interface BoardRow {
  rank: number; slug: string; name: string; category: string | null;
  chains: string[]; tvl_usd: number; change_7d: number | null;
  listed_at: string | null; age_days: number | null; segment: string;
  implied_value_usd: number; implied_low_usd: number; implied_high_usd: number;
  implied_per_tvl: number; priority: number; confidence: number; flags: string[];
  capital: { test: number; core: number; serious: number };
  model: { category_multiple: number; comp_n: number; growth_multiplier: number;
    age_multiplier: number; breadth_multiplier: number };
  farm_steps: string[];
}

export function buildBoard(snapshot: Snapshot) {
  const { global_median, comps } = categoryComps(snapshot);
  const compMap = new Map(comps.map((c) => [c.category, c]));
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, Scored>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) chosen.set(slug, score(p, snapshot, compMap, global_median, 'watchlist'));
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && p.tvl_usd < snapshot.floor_usd && isEligibleEarly(p))
      chosen.set(p.slug, score(p, snapshot, compMap, global_median, 'early'));
  }
  const scored = [...chosen.values()].sort((a, b) =>
    b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const maxLog = Math.log10(Math.max(...scored.map((s) => s.implied)));
  const minLog = Math.log10(Math.min(...scored.map((s) => s.implied)));
  const rows: BoardRow[] = scored.map((s, i) => {
    const t = capitalTiers(s.p);
    const valuePart = maxLog === minLog ? 0.5 : (Math.log10(s.implied) - minLog) / (maxLog - minLog);
    const momentum = s.p.change_7d === null ? 0.45 : clamp(0.5 + s.p.change_7d / 60, 0, 1);
    const efficiency = clamp(Math.log10(s.implied / t.core) / 7, 0, 1);
    const priority = Math.round(100 * clamp(
      0.42 * valuePart + 0.18 * momentum + 0.16 * (s.confidence / 100)
      + 0.14 * efficiency + (s.segment === 'early' ? 0.10 : 0.04), 0, 1));
    return {
      rank: i + 1, slug: s.p.slug, name: s.p.name, category: s.p.category,
      chains: s.p.chains, tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d,
      listed_at: s.p.listed_at, age_days: s.age, segment: s.segment,
      implied_value_usd: s.implied, implied_low_usd: s.low, implied_high_usd: s.high,
      implied_per_tvl: r4(s.implied / s.p.tvl_usd), priority,
      confidence: s.confidence, flags: s.flags, capital: t,
      model: { category_multiple: s.multiple, comp_n: s.comp_n,
        growth_multiplier: s.growth_mult, age_multiplier: s.age_mult,
        breadth_multiplier: s.breadth_mult },
      farm_steps: farmSteps(s),
    };
  });
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && !(p.category && EXCLUDED.has(p.category)))
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, 30)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
      symbol: p.symbol, mcap_per_tvl: r4(p.mcap_usd! / p.tvl_usd) }));
  const setAside = snapshot.protocols.filter((p) => recordsNoToken(p)
    && p.tvl_usd >= snapshot.floor_usd && !snapshot.watchlist.includes(p.slug)).length;
  return { rows, live, comps, global_median, set_aside_above_floor: setAside };
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols)
    || !Array.isArray(raw.watchlist) || typeof raw.floor_usd !== 'number')
    throw new Error('snapshot.json is not the sealed shape (as_of/protocols/watchlist/floor_usd)');
  const protocols = (raw.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug), name: String(p.name),
    category: typeof p.category === 'string' ? p.category : null,
    chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: Number(p.tvl_usd),
    change_7d: typeof p.change_7d === 'number' ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  }));
  return { as_of: raw.as_of, source: String(raw.source ?? ''),
    floor_usd: raw.floor_usd, protocols, watchlist: raw.watchlist as string[] };
}

/** Self-check mirroring the gate's board rows; returns the first issue or null. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows, gate wants 100-4000`;
  const slugs = new Set(rows.map((r) => r.slug));
  if (slugs.size !== rows.length) return 'duplicate slug';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of rows) if (!known.has(r.slug)) return `invented slug ${r.slug}`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length) return `watchlist missing: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank gap at ${i + 1}`;
    if (i && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `value rises at rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `bad value ${r.slug}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm steps ${r.slug}`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600)
      return `farm step length ${s.length} for ${r.slug}`;
  }
  if (rows[0]!.implied_value_usd === rows[rows.length - 1]!.implied_value_usd)
    return 'all implied values equal';
  return null;
}
