// Token Radar dashboard: renders window.RADAR (written by main.ts) with no network.
// Every byte it shows ships with the page. Hash routes: #/p/<slug> opens a
// protocol's detail view; #/f?cat=..&chain=..&watch=1&sort=.. applies a filter.

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const state = { q: '', cat: '', chain: '', watch: false, sort: 'value', limit: 60, sel: null };

/** Short dollars: 1,234,567 -> $1.23M. */
function fmtUsd(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(n);
}

/** Full dollars with thousands separators. */
function fmtFull(n) { return '$' + Math.round(n).toLocaleString('en-US'); }

/** Signed percent, one decimal. */
function fmtPct(n) {
  if (n === null || n === undefined) return '—';
  return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
}

/** Age in days -> "2.1y" or "134d". */
function fmtAge(d) {
  if (d === null || d === undefined) return '—';
  return d >= 365 ? (d / 365).toFixed(1) + 'y' : d + 'd';
}

/** The 90% bootstrap interval as text, e.g. "$180M – $640M". */
function fmtInterval(row) { return fmtUsd(row.implied_lo_usd) + ' – ' + fmtUsd(row.implied_hi_usd); }

/** Confidence band from the interval width: High <3x, Medium <8x, else Low. */
function confidenceLabel(row) {
  return row.confidence + ' · ' + (row.implied_hi_usd / Math.max(row.implied_lo_usd, 1)).toFixed(1) + 'x spread';
}

/** Sort key for the board's current sort mode. */
function sortRows(rows) {
  const by = {
    value: (a, b) => b.implied_value_usd - a.implied_value_usd,
    net: (a, b) => b.net_per_hour_usd - a.net_per_hour_usd,
    roi: (a, b) => b.roi_multiple - a.roi_multiple,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -1e9) - (a.change_7d ?? -1e9),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
  }[state.sort] || ((a, b) => a.rank - b.rank);
  return [...rows].sort((a, b) => by(a, b) || a.rank - b.rank);
}

/** The board's rows after the search, category, chain and watchlist filters. */
function applyFilters() {
  const q = state.q.trim().toLowerCase();
  return R.rows.filter((r) => {
    if (state.watch && !r.watchlist) return false;
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (q && !(r.name.toLowerCase().includes(q) || r.slug.includes(q))) return false;
    return true;
  });
}

function rowHtml(r) {
  const g = r.change_7d;
  const gCls = g === null ? '' : g >= 0 ? 'up' : 'down';
  const maxV = R.rows[0].implied_value_usd;
  const w = Math.max(4, Math.round((r.implied_value_usd / maxV) * 100));
  return '<tr data-slug="' + r.slug + '" class="' + (r.watchlist ? 'watch' : '') + (state.sel === r.slug ? ' sel' : '') + '">' +
    '<td class="num">' + r.rank + '</td>' +
    '<td><span class="pname">' + esc(r.name) + '</span> <span class="pslug">' + esc(r.slug) + '</span>' +
    (r.watchlist ? ' <span class="tag wl">WATCHLIST</span>' : '') + '</td>' +
    '<td><span class="tag">' + esc(r.category) + '</span></td>' +
    '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
    '<td class="num ' + gCls + '">' + fmtPct(g) + '</td>' +
    '<td class="num">' + fmtAge(r.age_days) + '</td>' +
    '<td class="num"><span class="ival">' + fmtUsd(r.implied_value_usd) + '</span>' +
    '<span class="ibar"><i style="width:' + w + '%"></i></span>' +
    '<span class="ilo">' + fmtInterval(r) + '</span></td>' +
    '<td class="num">' + fmtUsd(r.net_per_hour_usd) + '/h</td>' +
    '<td class="num">' + r.roi_multiple.toFixed(1) + 'x</td></tr>';
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Render the board table for the current filter state. */
function renderBoard() {
  const rows = sortRows(applyFilters());
  $('count').textContent = rows.length + ' of ' + R.rows.length + ' protocols';
  const shown = rows.slice(0, state.limit);
  $('rows').innerHTML = shown.map(rowHtml).join('');
  $('more').style.display = rows.length > state.limit ? '' : 'none';
  $('more').textContent = 'Show more (' + (rows.length - state.limit) + ' remaining)';
}

/** Render one protocol's detail view: value, uncertainty, costs, farm plan. */
function renderDetail() {
  const r = R.rows.find((x) => x.slug === state.sel);
  if (!r) { $('detailEmpty').hidden = false; $('detailBody').hidden = true; return; }
  $('detailEmpty').hidden = true;
  const body = $('detailBody');
  body.hidden = false;
  const steps = r.farm_steps.map((s, i) => {
    const m = s.match(/\(~(\$[\d.,]+(?:\.\d+)?)[^,]*, ~(\d+) min\)\s*$/);
    const ct = m ? 'Cost ' + m[1] + ' · ' + m[2] + ' min' : '';
    const text = s.replace(/\s*\(~\$[^)]*\)\s*$/, '');
    return '<li>' + esc(text) + '<span class="ct">' + ct + '</span></li>';
  }).join('');
  body.innerHTML =
    '<div class="d-head"><div><div class="d-name">' + esc(r.name) + '</div>' +
    '<div class="d-sub">' + esc(r.slug) + ' · ' + esc(r.category) + ' · ' + r.chains.map(esc).join(', ') +
    (r.watchlist ? ' · <span class="tag wl">WATCHLIST</span>' : '') + '</div></div>' +
    '<div class="d-rank">RANK #' + r.rank + '</div></div>' +
    '<div class="kv">' +
    '<div><b>' + fmtFull(r.implied_value_usd) + '</b><span>Implied value (model point estimate)</span></div>' +
    '<div><b>' + fmtInterval(r) + '</b><span>90% bootstrap interval · ' + confidenceLabel(r) + '</span></div>' +
    '<div><b>' + fmtUsd(r.tvl_usd) + '</b><span>Total value locked</span></div>' +
    '<div><b>' + fmtPct(r.change_7d) + '</b><span>TVL change, 7 days</span></div>' +
    '<div><b>' + fmtAge(r.age_days) + '</b><span>Tracked with no token</span></div>' +
    '<div><b>' + fmtUsd(r.net_per_hour_usd) + '/h</b><span>Net value per hour, farmer scenario</span></div>' +
    '</div>' +
    '<div class="d-total">' +
    '<span class="pill">Setup cost <b>' + fmtFull(r.setup_cost_usd) + '</b></span>' +
    '<span class="pill">8-week cost <b>' + fmtFull(r.total_cost_usd) + '</b></span>' +
    '<span class="pill">8-week time <b>' + Math.round(r.total_minutes / 60) + 'h</b></span>' +
    '<span class="pill">Scenario value <b>' + fmtFull(r.scenario_value_usd) + '</b></span>' +
    '<span class="pill">ROI <b>' + r.roi_multiple.toFixed(1) + 'x</b></span>' +
    '</div>' +
    '<p class="d-math">Scenario: 5% of a launch’s supply reaches farmers, split across ~' +
    r.farmers_proxy.toLocaleString('en-US') + ' farmers (crowd proxy 500 + 40·√(TVL/$1M)). ' +
    'Net per hour = (scenario value − total cost) ÷ total hours.</p>' +
    '<h3>Farm plan — ' + r.farm_steps.length + ' steps</h3>' +
    '<ol class="d-steps">' + steps + '</ol>' +
    '<p class="d-math">This protocol records no token in the snapshot. That is DefiLlama’s record, not proof it has none — verify the official app before sending funds.</p>';
}

function renderMeta() {
  const m = R.meta;
  $('meta').innerHTML = 'Snapshot <b>' + esc(m.as_of) + '</b> · ' + m.protocols_total + ' protocols · ' +
    m.rankable_total + ' pre-token passing the integrity screen · ' + m.board_rows + ' rows ranked · ' +
    'Model ' + esc(m.model_version);
  $('modelVer').textContent = m.model_version;
  $('funnel').innerHTML = R.funnel.map((f) =>
    '<div class="fstep"><div class="n">' + f.count.toLocaleString('en-US') + '</div>' +
    '<div class="l">' + esc(f.label) + '</div><div class="d">' + esc(f.note) + '</div></div>').join('');
  $('formula').textContent = R.model.formula;
  const v = R.model.validation;
  const stat = (val, label) => '<div class="stat"><b>' + val + '</b><span>' + label + '</span></div>';
  $('validation').innerHTML =
    stat(v.cv_r2.toFixed(3), '5-fold CV R² (log market cap)') +
    stat(v.cv_spearman.toFixed(3), '5-fold CV rank correlation') +
    stat(v.holdout_r2.toFixed(3), 'Held-out 20% R²') +
    stat(v.holdout_spearman.toFixed(3), 'Held-out 20% rank correlation') +
    stat(v.baseline_cv_r2.toFixed(3), 'TVL-only baseline CV R²') +
    stat(v.baseline_cv_spearman.toFixed(3), 'TVL-only baseline rank correlation') +
    stat(v.baseline_holdout_r2.toFixed(3), 'TVL-only baseline held-out R²') +
    stat(v.baseline_holdout_spearman.toFixed(3), 'TVL-only baseline held-out rank') +
    stat(R.model.calibration_n, 'Protocols the model learned from') +
    stat(R.model.bootstrap_b, 'Bootstrap draws per interval');
  $('assumptions').innerHTML = R.model.assumptions.map((a) => '<li>' + esc(a) + '</li>').join('');
  $('liveRows').innerHTML = R.live.map((p) =>
    '<tr><td><span class="pname">' + esc(p.name) + '</span> <span class="pslug">' + esc(p.slug) + '</span></td>' +
    '<td><span class="tag">' + esc(p.category) + '</span></td>' +
    '<td class="num">' + fmtUsd(p.tvl_usd) + '</td>' +
    '<td class="num">' + fmtUsd(p.mcap_usd) + '</td>' +
    '<td class="num">' + p.ratio.toFixed(3) + '</td></tr>').join('');
}

function fillSelects() {
  const cats = [...new Set(R.rows.map((r) => r.category))].sort();
  $('cat').innerHTML = '<option value="">All categories</option>' +
    cats.map((c) => '<option>' + esc(c) + '</option>').join('');
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  $('chain').innerHTML = '<option value="">All chains</option>' +
    chains.map((c) => '<option>' + esc(c) + '</option>').join('');
}

/** Read #/p/<slug> and #/f?... routes so screenshots can open exact views. */
function readHash() {
  const h = location.hash || '';
  state.sel = null;
  const pm = h.match(/^#\/p\/([A-Za-z0-9._-]+)/);
  if (pm) { state.sel = pm[1]; return; }
  const fm = h.match(/^#\/f\?(.*)$/);
  if (fm) {
    const q = new URLSearchParams(fm[1]);
    if (q.get('cat')) state.cat = q.get('cat');
    if (q.get('chain')) state.chain = q.get('chain');
    if (q.get('watch')) state.watch = q.get('watch') === '1';
    if (q.get('sort')) state.sort = q.get('sort');
    if (q.get('q')) state.q = q.get('q');
  }
}

function syncControls() {
  $('q').value = state.q; $('cat').value = state.cat; $('chain').value = state.chain;
  $('watch').checked = state.watch; $('sort').value = state.sort;
}

function render() { renderBoard(); renderDetail(); }

$('q').addEventListener('input', (e) => { state.q = e.target.value; state.limit = 60; renderBoard(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; state.limit = 60; renderBoard(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; state.limit = 60; renderBoard(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
$('watch').addEventListener('change', (e) => { state.watch = e.target.checked; state.limit = 60; renderBoard(); });
$('more').addEventListener('click', () => { state.limit += 120; renderBoard(); });
$('rows').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-slug]');
  if (!tr) return;
  state.sel = tr.dataset.slug;
  history.replaceState(null, '', '#/p/' + state.sel);
  render();
});
document.querySelectorAll('#board thead th[data-k]').forEach((th) => {
  th.addEventListener('click', () => {
    const map = { rank: 'value', name: 'value', category: 'value', tvl: 'tvl', growth: 'growth', age: 'age', value: 'value', net: 'net', roi: 'roi' };
    state.sort = map[th.dataset.k] || 'value';
    $('sort').value = state.sort;
    renderBoard();
  });
});

fillSelects();
readHash();
syncControls();
renderMeta();
render();
window.addEventListener('hashchange', () => { readHash(); syncControls(); render(); });
