// Token Launch Radar dashboard. Static, no network: renders window.RADAR (data.js,
// written by main.ts from the same board as board.json), so screen and code agree.
// Features: search + segment/category/chain/rising filters, six sorts, a detail
// sheet with the model waterfall and the 7-step farm plan, a 3-way compare tray,
// a model sandbox that re-prices/re-ranks live, CSV export, and hash deep-links
// (#detail=<slug>, #segment=early&category=Lending) used for the screenshots.
'use strict';
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B`
  : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M`
  : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${Math.round(v)}`;
const full = (v) => `$${Math.round(v).toLocaleString('en-US')}`;
const pct = (v) => v === null ? '<span class="dim">n/a</span>'
  : `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${v.toFixed(1)}%</span>`;
const age = (d) => d === null ? '<span class="dim">unknown</span>'
  : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`;

const state = { q: '', segment: 'all', category: 'all', chain: 'all',
  sort: 'rank', rising: false, scale: 1, gweight: 1, compare: new Set(), selected: null };

/** Sandbox-adjusted implied value: rescale the multiple, re-weight growth. */
function adjValue(r) {
  const g = 1 + (r.model.growth_multiplier - 1) * state.gweight;
  return r.implied_value_usd * state.scale * (g / r.model.growth_multiplier);
}
const sandboxOn = () => state.scale !== 1 || state.gweight !== 1;

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let rows = R.rows.filter((r) =>
    (state.segment === 'all' || r.segment === state.segment)
    && (state.category === 'all' || (r.category ?? 'Uncategorised') === state.category)
    && (state.chain === 'all' || r.chains.includes(state.chain))
    && (!state.rising || (r.change_7d !== null && r.change_7d > 0))
    && (!q || `${r.name} ${r.slug} ${r.category ?? ''} ${r.chains.join(' ')}`.toLowerCase().includes(q)));
  const by = {
    rank: (a, b) => adjValue(b) - adjValue(a),
    priority: (a, b) => b.priority - a.priority || a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -1e9) - (a.change_7d ?? -1e9),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    efficiency: (a, b) => adjValue(b) / b.capital.core - adjValue(a) / a.capital.core,
  }[state.sort];
  return rows.sort(by);
}

function renderBoard() {
  const rows = visibleRows();
  const maxV = Math.max(...R.rows.map(adjValue), 1);
  $('count').textContent = `${rows.length} of ${R.board_size} protocols`
    + (sandboxOn() ? ' · sandbox model' : '');
  $('empty').hidden = rows.length > 0;
  $('rows').innerHTML = rows.map((r, i) => {
    const v = adjValue(r);
    const band = sandboxOn() ? '' :
      `<span class="band">${money(r.implied_low_usd)} – ${money(r.implied_high_usd)} · ${(r.implied_per_tvl).toFixed(2)}× TVL</span>`;
    return `<tr data-slug="${esc(r.slug)}" tabindex="0" class="${state.selected === r.slug ? 'sel' : ''}"
      aria-label="Rank ${r.rank}, ${esc(r.name)}">
      <td class="rank">${state.sort === 'rank' && sandboxOn() ? i + 1 : r.rank}</td>
      <td><span class="name">${esc(r.name)}</span><span class="slug">${esc(r.slug)}</span>
        <span class="chains">${esc(r.chains.slice(0, 3).join(' · '))}${r.chains.length > 3 ? ` +${r.chains.length - 3}` : ''}</span></td>
      <td><span class="badge ${r.segment}">${r.segment === 'watchlist' ? 'Watchlist' : 'Early'}</span>
        <span class="cat">${esc(r.category ?? 'Uncategorised')}</span></td>
      <td class="num">${money(r.tvl_usd)}</td>
      <td class="num">${pct(r.change_7d)}</td>
      <td class="num">${age(r.age_days)}</td>
      <td class="num"><span class="value">${money(v)}</span>${band}
        <span class="vbar"><i style="width:${Math.max(2, 100 * Math.log10(v + 1) / Math.log10(maxV + 1)).toFixed(1)}%"></i></span></td>
      <td><span class="pri">${r.priority}<span class="pribar"><i style="width:${r.priority}%"></i></span></span>
        ${r.flags.length ? `<span class="flags">${esc(r.flags[0])}</span>` : ''}</td>
      <td class="num">${full(r.capital.core)}<span class="band">test ${full(r.capital.test)}</span></td>
      <td><label title="Compare (up to 3)"><input type="checkbox" data-compare="${esc(r.slug)}"
        ${state.compare.has(r.slug) ? 'checked' : ''}> ⇄</label></td></tr>`;
  }).join('');
  for (const tr of $('rows').querySelectorAll('tr')) {
    tr.addEventListener('click', (e) => {
      if (e.target.dataset.compare) return;
      openDetail(tr.dataset.slug);
    });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDetail(tr.dataset.slug); });
  }
  for (const box of $('rows').querySelectorAll('[data-compare]')) {
    box.addEventListener('change', () => {
      if (box.checked && state.compare.size >= 3) { box.checked = false; return; }
      box.checked ? state.compare.add(box.dataset.compare) : state.compare.delete(box.dataset.compare);
      renderTray();
    });
  }
}

function waterfall(r) {
  const parts = [
    ['TVL', r.tvl_usd, money(r.tvl_usd)],
    [`× category ${r.model.category_multiple.toFixed(2)} (${r.model.comp_n} comps)`,
      r.tvl_usd * r.model.category_multiple, money(r.tvl_usd * r.model.category_multiple)],
    [`× growth ${r.model.growth_multiplier.toFixed(2)}`,
      r.tvl_usd * r.model.category_multiple * r.model.growth_multiplier, ''],
    [`× age ${r.model.age_multiplier.toFixed(2)} · breadth ${r.model.breadth_multiplier.toFixed(2)}`,
      r.implied_value_usd, money(r.implied_value_usd)],
  ];
  const max = Math.max(...parts.map((p) => p[1]));
  return `<div class="water">${parts.map(([label, v, shown]) =>
    `<div><span>${esc(label)}</span><i style="width:${Math.max(3, 100 * Math.log10(v + 1) / Math.log10(max + 1)).toFixed(1)}%"></i><b>${shown}</b></div>`).join('')}</div>`;
}

function openDetail(slug) {
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) return;
  state.selected = slug;
  $('detail').innerHTML = `
    <div class="d-head"><div>
      <h2 id="dTitle">#${r.rank} ${esc(r.name)}</h2>
      <p>${esc(r.category ?? 'Uncategorised')} · ${esc(r.chains.slice(0, 6).join(', ') || 'chain unlisted')}${r.chains.length > 6 ? ` +${r.chains.length - 6} more` : ''} ·
      ${r.segment === 'watchlist' ? 'Watchlist (≥ $50M floor)' : 'Early radar (below floor)'} ·
      records no token in the snapshot</p>
      ${r.flags.map((f) => `<span class="pill">${esc(f)}</span>`).join('')}
    </div><div class="d-value"><span>Implied launch value</span><b>${money(r.implied_value_usd)}</b>
      <span class="band">${full(r.implied_value_usd)} · band ${money(r.implied_low_usd)} – ${money(r.implied_high_usd)}</span></div></div>
    <div class="d-grid"><div>
      <h3>Why this value</h3>${waterfall(r)}
      <dl class="kv">
        <dt>TVL</dt><dd>${full(r.tvl_usd)}</dd>
        <dt>7-day TVL change</dt><dd>${r.change_7d === null ? 'unreported' : `${r.change_7d > 0 ? '+' : ''}${r.change_7d.toFixed(2)}%`}</dd>
        <dt>Tracked since</dt><dd>${esc(r.listed_at ?? 'unknown')} (${age(r.age_days).replace(/<[^>]+>/g, '')} without a token)</dd>
        <dt>Category multiple</dt><dd>${r.model.category_multiple.toFixed(3)}× TVL from ${r.model.comp_n} live comps</dd>
        <dt>Implied / TVL</dt><dd>${r.implied_per_tvl.toFixed(3)}×</dd>
        <dt>Farm priority / confidence</dt><dd>${r.priority}/100 · ${r.confidence}/100</dd>
        <dt>Capital tiers</dt><dd>test ${full(r.capital.test)} · core ${full(r.capital.core)} · serious ${full(r.capital.serious)}</dd>
      </dl>
      <p class="sub">The band is the category comps' 25th–75th percentile multiple. A launch is not
      predicted: if no token ever comes, the farm's return is only the yield and use along the way.</p>
    </div><div>
      <h3>Farm plan — 7 steps, costed</h3>
      <ol class="steps">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    </div></div>`;
  $('overlay').hidden = false;
  $('closeDetail').focus();
  renderBoard();
}
function closeDetail() { $('overlay').hidden = true; state.selected = null; renderBoard(); }

function renderTray() {
  const rows = [...state.compare].map((s) => R.rows.find((r) => r.slug === s)).filter(Boolean);
  $('tray').hidden = rows.length < 2;
  if (rows.length < 2) return;
  const line = (label, f) => `<tr><th>${label}</th>${rows.map((r) => `<td>${f(r)}</td>`).join('')}</tr>`;
  $('tray').innerHTML = `<b>Compare</b><table>
    ${line('', (r) => `<b>#${r.rank} ${esc(r.name)}</b>`)}
    ${line('Implied', (r) => money(r.implied_value_usd))}
    ${line('TVL / 7d', (r) => `${money(r.tvl_usd)} / ${r.change_7d === null ? 'n/a' : `${r.change_7d.toFixed(1)}%`}`)}
    ${line('Priority · core $', (r) => `${r.priority} · ${full(r.capital.core)}`)}
    ${line('Confidence', (r) => `${r.confidence}/100`)}</table>
    <button type="button" id="clearTray">Clear</button>`;
  $('clearTray').addEventListener('click', () => { state.compare.clear(); renderTray(); renderBoard(); });
}

function renderStatic() {
  $('asof').innerHTML = `<b>Snapshot ${esc(R.as_of)}</b>${esc(R.source)}<br>Sealed input — same bytes every run`;
  const totalImplied = R.rows.reduce((a, r) => a + r.implied_value_usd, 0);
  const rising = R.rows.filter((r) => r.change_7d !== null && r.change_7d > 0).length;
  const kpis = [
    [R.universe, 'protocols in snapshot'],
    [`${R.watchlist_size}<em>/40</em>`, 'watchlist covered'],
    [R.early_size, 'early finds below floor'],
    [money(totalImplied), 'total implied value'],
    [rising, 'rising over 7 days'],
    [R.set_aside_above_floor, 'above-floor set aside*'],
  ];
  $('kpis').innerHTML = kpis.map(([v, s]) => `<div class="kpi"><b>${v}</b><span>${s}</span></div>`).join('');
  const usedCats = new Set(R.rows.map((r) => r.category ?? 'Uncategorised'));
  $('comps').innerHTML = R.comps.filter((c) => usedCats.has(c.category)).slice(0, 12).map((c) =>
    `<div class="comp"><b>${c.multiple.toFixed(2)}×</b> ${esc(c.category)}
     <span>${esc(c.source)} · median ${c.median_ratio.toFixed(2)}× · band ${c.low_multiple.toFixed(2)}–${c.high_multiple.toFixed(2)}×</span></div>`).join('')
    + `<div class="comp"><b>${R.global_median.toFixed(2)}×</b> Global median<span>all live-token comps; thin categories shrink toward it</span></div>`;
  $('live').innerHTML = R.live.slice(0, 12).map((p) =>
    `<div class="live-row"><div><b>${esc(p.name)}</b> <span>${esc(p.symbol ?? '')} · ${esc(p.category ?? '')}</span></div>
     <span>mcap ${money(p.mcap_usd)}</span><b>${p.mcap_per_tvl.toFixed(2)}× TVL</b></div>`).join('');
  $('foot').textContent = `*Set aside: above the $${(R.floor_usd / 1e6)}M floor, records no token, but the house watchlist excluded it `
    + `(wrapped/staked/bridged/parent product) — the snapshot hides the reason, so it is not ranked. `
    + `Board: ${R.board_size} rows in board.json, ranked by implied value; this page and the board are written from the same model run. `
    + `Not financial advice; a token may never launch.`;
  const cats = [...new Set(R.rows.map((r) => r.category ?? 'Uncategorised'))].sort();
  $('category').innerHTML = '<option value="all">All categories</option>'
    + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  $('chain').innerHTML = '<option value="all">All chains</option>'
    + chains.map((c) => `<option>${esc(c)}</option>`).join('');
}

function applyHash() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (h.get('segment')) { state.segment = h.get('segment'); $('segment').value = state.segment; }
  if (h.get('category')) { state.category = h.get('category'); $('category').value = state.category; }
  if (h.get('chain')) { state.chain = h.get('chain'); $('chain').value = state.chain; }
  if (h.get('sort')) { state.sort = h.get('sort'); $('sort').value = state.sort; }
  if (h.get('q')) { state.q = h.get('q'); $('q').value = state.q; }
  renderBoard();
  if (h.get('detail')) openDetail(h.get('detail'));
}

function wire() {
  $('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
  $('segment').addEventListener('change', (e) => { state.segment = e.target.value; renderBoard(); });
  $('category').addEventListener('change', (e) => { state.category = e.target.value; renderBoard(); });
  $('chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
  $('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
  $('rising').addEventListener('change', (e) => { state.rising = e.target.checked; renderBoard(); });
  $('scale').addEventListener('input', (e) => {
    state.scale = e.target.value / 100; $('scaleV').textContent = `${state.scale.toFixed(2)}×`; renderBoard();
  });
  $('gweight').addEventListener('input', (e) => {
    state.gweight = e.target.value / 100; $('gweightV').textContent = `${state.gweight.toFixed(2)}×`; renderBoard();
  });
  $('resetModel').addEventListener('click', () => {
    state.scale = 1; state.gweight = 1;
    $('scale').value = 100; $('gweight').value = 100;
    $('scaleV').textContent = '1.00×'; $('gweightV').textContent = '1.00×'; renderBoard();
  });
  $('closeDetail').addEventListener('click', closeDetail);
  $('overlay').addEventListener('click', (e) => { if (e.target === $('overlay')) closeDetail(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });
  $('csv').addEventListener('click', () => {
    const head = 'rank,slug,name,segment,category,tvl_usd,change_7d,implied_value_usd,implied_low_usd,implied_high_usd,priority,core_capital_usd\n';
    const body = visibleRows().map((r) => [r.rank, r.slug, `"${r.name.replace(/"/g, '""')}"`, r.segment,
      `"${(r.category ?? '').replace(/"/g, '""')}"`, r.tvl_usd, r.change_7d ?? '',
      Math.round(adjValue(r)), r.implied_low_usd, r.implied_high_usd, r.priority, r.capital.core].join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }));
    a.download = 'token-launch-radar.csv'; a.click(); URL.revokeObjectURL(a.href);
  });
}

renderStatic();
wire();
applyHash();
