// Turns a tools/matrix.mjs result file into a standalone HTML report.
// Usage: node tools/matrix-report.mjs <matrix.json> <out.html>
import fs from 'node:fs';
// A third argument also writes the numbers as a script the game loads for its Pack matchups screen.
const [inp, out, dataOut] = process.argv.slice(2);
const M = JSON.parse(fs.readFileSync(inp, 'utf8'));
const D = M.decks, idx = Object.fromEntries(D.map((d, i) => [d, i]));
const W = D.map(() => D.map(() => null)); // W[i][j] = deck i's score vs deck j (draws count half)
const G = D.map(() => D.map(() => 0));
let games = 0, first = 0, decided = 0, draws = 0, turns = 0, errors = 0;
for (const r of M.results) {
  const i = idx[r.a], j = idx[r.b], n = r.games || 1;
  W[i][j] = (r.wa + r.dr / 2) / n; W[j][i] = (r.wb + r.dr / 2) / n; G[i][j] = G[j][i] = r.games;
  games += r.games; first += r.firstWins; decided += r.games - r.dr; draws += r.dr; turns += r.turns; errors += r.errors;
}
const deckRate = D.map((d, i) => { const v = W[i].filter(x => x !== null); return v.reduce((a, b) => a + b, 0) / v.length; });
const packIds = Object.keys(M.packs);
const packsOf = d => d.split('+');
// Pack rate: average of the deck rates of the 9 decks that contain the pack.
const packRate = Object.fromEntries(packIds.map(p => { const ds = D.filter(d => packsOf(d).includes(p)); return [p, ds.reduce((a, d) => a + deckRate[idx[d]], 0) / ds.length]; }));
// Pack vs pack: decks holding pack X against decks holding pack Y, skipping decks that hold both.
const PP = packIds.map(x => packIds.map(y => {
  if (x === y) return null; let s = 0, c = 0;
  D.forEach((a, i) => { const pa = packsOf(a); if (!pa.includes(x) || pa.includes(y)) return; D.forEach((b, j) => { const pb = packsOf(b); if (!pb.includes(y) || pb.includes(x) || W[i][j] === null) return; s += W[i][j] * G[i][j]; c += G[i][j]; }); });
  return c ? s / c : null;
}));
const data = {
  set: M.set, n: M.gamesPerPairing, decks: D, names: M.names, packs: M.packs, packIds,
  W: W.map(r => r.map(x => (x === null ? null : Math.round(x * 1000) / 10))),
  deckRate: deckRate.map(x => Math.round(x * 1000) / 10),
  packRate: Object.fromEntries(Object.entries(packRate).map(([k, v]) => [k, Math.round(v * 1000) / 10])),
  PP: PP.map(r => r.map(x => (x === null ? null : Math.round(x * 1000) / 10))),
  totals: { games, pairings: M.results.length, firstRate: Math.round((first / decided) * 1000) / 10, drawRate: Math.round((draws / games) * 1000) / 10, avgTurns: Math.round((turns / games) * 10) / 10, errors },
};

const safeJson = v => JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, c => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' }[c]));
const html = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>Avatar Pack Matchups</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&family=Source+Sans+3:wght@400;600&family=JetBrains+Mono:wght@400;600&display=swap">
<style>
/* Layout: one reading column; summary first, then pack ranking, deck ranking, pack grid, full grid and a lookup. */
:root {
  --bg: #f3f1ec; --panel: #fbfaf7; --ink: #1f2430; --ink-2: #5c6170; --line: #dcd8cf;
  --win: #2f7d5b; --lose: #b8483a; --mid: #ece9e2; --accent: #2b5d8c;
  --W: #c9a85a; --U: #3c7ac2; --B: #6b5a78; --R: #c4513b; --G: #3f8a4f;
  --display: 'Cinzel', 'Trajan Pro', Georgia, serif; --body: 'Source Sans 3', 'Segoe UI', system-ui, sans-serif; --mono: 'JetBrains Mono', ui-monospace, Consolas, monospace;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #171a21; --panel: #1f232c; --ink: #e8e6e1; --ink-2: #a3a7b3; --line: #343947; --win: #4fae84; --lose: #df6f5f; --mid: #2a2f3a; --accent: #7fb0e0; color-scheme: dark } }
:root[data-theme="dark"] { --bg: #171a21; --panel: #1f232c; --ink: #e8e6e1; --ink-2: #a3a7b3; --line: #343947; --win: #4fae84; --lose: #df6f5f; --mid: #2a2f3a; --accent: #7fb0e0; color-scheme: dark }
body { background: var(--bg); color: var(--ink); font: 16px/1.5 var(--body); }
.wrap { max-width: 1080px; margin: 0 auto; padding-block: 32px 64px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); display: grid; grid-template-columns: minmax(0, 1fr); gap: 40px; }
.wrap > *, section > * { min-width: 0; }
h1, h2 { font-family: var(--display); font-weight: 700; text-wrap: balance; margin: 0; letter-spacing: .02em; }
h1 { font-size: clamp(28px, 5vw, 42px); }
h2 { font-size: 22px; }
p { margin: 0; max-width: 68ch; }
.lede { color: var(--ink-2); }
section { display: grid; gap: 14px; min-width: 0; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.stat { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 12px 14px; }
.stat b { display: block; font: 600 24px var(--mono); font-variant-numeric: tabular-nums; }
.stat span { color: var(--ink-2); font-size: 13px; }
.bars { display: grid; gap: 6px; }
.bar { display: grid; grid-template-columns: minmax(0, 190px) minmax(60px, 1fr) 54px; gap: 10px; align-items: center; }
.bar .track { height: 14px; background: var(--mid); border-radius: 3px; position: relative; overflow: hidden; }
.bar .fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; }
.bar .half { position: absolute; left: 50%; top: -2px; bottom: -2px; width: 1px; background: var(--ink-2); opacity: .6; }
.num { font: 600 14px var(--mono); font-variant-numeric: tabular-nums; text-align: right; }
.pip { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: 1px; }
.scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); }
table { border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 14px; width: 100%; }
th, td { padding: 6px 10px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
th:first-child, td:first-child { text-align: left; }
th { color: var(--ink-2); font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
td.rank { color: var(--ink-2); font-family: var(--mono); width: 2em; }
.grid { width: auto; }
.scroll:has(.grid) { width: fit-content; max-width: 100%; padding: 8px 12px 8px 0; }
.grid td, .grid th { padding: 0; border: 0; }
.grid td.c { width: 34px; height: 26px; text-align: center; font: 11px var(--mono); color: var(--ink); }
.grid th.rowh { text-align: right; padding-right: 8px; font-size: 12px; text-transform: none; letter-spacing: 0; color: var(--ink); font-weight: 400; position: sticky; left: 0; background: var(--panel); }
.grid th.colh { height: 150px; vertical-align: bottom; font-size: 12px; text-transform: none; letter-spacing: 0; font-weight: 400; color: var(--ink); }
.grid th.colh div { writing-mode: vertical-rl; transform: rotate(180deg); margin: 0 auto; padding-bottom: 6px; }
.grid td.self { background: var(--line); }
.big td.c { width: 22px; height: 18px; font-size: 0; cursor: pointer; }
.big td.c.on { outline: 2px solid var(--ink); outline-offset: -2px; }
.big th.hl, .big th.hl div { color: var(--accent); font-weight: 600; }
.cellr { position: sticky; top: env(safe-area-inset-top, 0px); z-index: 2; background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 10px 14px; min-height: 1.5em; }
.cellr b { font: 600 18px var(--mono); }
.legend { display: flex; gap: 10px; align-items: center; font-size: 13px; color: var(--ink-2); flex-wrap: wrap; }
.ramp { width: 180px; height: 10px; border-radius: 3px; background: linear-gradient(90deg, var(--lose), var(--mid), var(--win)); }
.lookup { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
select { font: inherit; padding: 6px 8px; border: 1px solid var(--line); border-radius: 4px; background: var(--panel); color: var(--ink); max-width: 100%; }
select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.result { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 14px; display: grid; gap: 8px; }
.result b { font: 600 20px var(--mono); }
.fine { font-size: 13px; color: var(--ink-2); }
</style>
<div class="wrap">
  <header style="display:grid;gap:10px">
    <h1>Avatar Pack Matchups</h1>
    <p class="lede" id="lede"></p>
  </header>
  <section><div class="stats" id="stats"></div></section>
  <section><h2>Packs</h2><p class="fine">Each pack's average win rate across the nine decks it can be part of. The line marks 50%.</p><div class="bars" id="packs"></div></section>
  <section><h2>All 45 two-pack decks</h2><p class="fine">Overall win rate is the average against the other 44 decks. The two "Wins vs it" columns show how often the deck wins against its easiest and its hardest opponent.</p><div class="scroll"><table id="decks"></table></div></section>
  <section><h2>Pack against pack</h2><p class="fine">Each number is how often decks with the pack on the left beat decks with the pack on top, in percent. Read across a row: in the Allies row, 71 under Earthbending means any deck with Allies beat any deck with Earthbending 71% of the time. Decks that hold both packs are left out of that square. Green means the left pack usually wins, red means it usually loses. The blank diagonal is a pack against itself.</p><div class="legend"><span>Row loses</span><span class="ramp"></span><span>Row wins</span></div><div class="scroll"><table class="grid" id="pp"></table></div></section>
  <section><h2>Look up a matchup</h2><div class="lookup"><select id="la" aria-label="First deck"></select><span>vs</span><select id="lb" aria-label="Second deck"></select></div><div class="result" id="lr"></div></section>
  <section><h2>Every matchup</h2><p class="fine">Row deck's win rate against the column deck. Point at or tap a square to see the number. Tapping also fills in the lookup above.</p><div class="cellr" id="cellr" aria-live="polite"><span class="fine">No square picked yet.</span></div><div class="scroll"><table class="grid big" id="all"></table></div></section>
  <p class="fine" id="method"></p>
</div>
<script>
const R = ${safeJson(data)};
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pc = v => v === null ? '–' : v.toFixed(1) + '%';
const packName = p => R.packs[p].title;
const deckName = d => R.names[d] || d.split('+').map(packName).join(' + ');
const colorVar = p => 'var(--' + (R.packs[p].colors[0] || 'W') + ')';
const pips = d => d.split('+').map(p => '<span class="pip" style="background:' + colorVar(p) + '"></span>').join('');
function heat(v) {
  if (v === null) return '';
  const t = Math.max(-1, Math.min(1, (v - 50) / 25));
  const pct = Math.round(Math.abs(t) * 100);
  return 'background:color-mix(in srgb, ' + (t >= 0 ? 'var(--win)' : 'var(--lose)') + ' ' + pct + '%, var(--mid))';
}
const T = R.totals;
$('#lede').textContent = 'Every two-pack deck from the Avatar Beginner Box played every other one, ' + R.n + ' games per matchup, computer against computer. Players alternate who goes first.';
$('#stats').innerHTML = [[T.games.toLocaleString(), 'games played'], [T.pairings, 'matchups'], [pc(T.firstRate), 'wins for the player going first'], [T.avgTurns, 'turns per game (both players)'], [pc(T.drawRate), 'games drawn at 60 turns']].map(([b, s]) => '<div class="stat"><b>' + b + '</b><span>' + s + '</span></div>').join('');
const packs = [...R.packIds].sort((a, b) => R.packRate[b] - R.packRate[a]);
$('#packs').innerHTML = packs.map(p => '<div class="bar"><span><span class="pip" style="background:' + colorVar(p) + '"></span>' + esc(packName(p)) + '</span><span class="track"><span class="fill" style="width:' + R.packRate[p] + '%;background:' + colorVar(p) + '"></span><span class="half"></span></span><span class="num">' + pc(R.packRate[p]) + '</span></div>').join('');
const order = R.decks.map((d, i) => i).sort((a, b) => R.deckRate[b] - R.deckRate[a]);
$('#decks').innerHTML = '<thead><tr><th></th><th>Deck</th><th>Overall win rate</th><th>Easiest opponent</th><th>Wins vs it</th><th>Hardest opponent</th><th>Wins vs it</th></tr></thead><tbody>' + order.map((i, k) => {
  const row = R.W[i]; let best = -1, worst = -1;
  row.forEach((v, j) => { if (v === null) return; if (best < 0 || v > row[best]) best = j; if (worst < 0 || v < row[worst]) worst = j; });
  return '<tr><td class="rank">' + (k + 1) + '</td><td>' + pips(R.decks[i]) + esc(deckName(R.decks[i])) + '</td><td class="num">' + pc(R.deckRate[i]) + '</td><td style="text-align:left">' + esc(deckName(R.decks[best])) + '</td><td class="num">' + pc(row[best]) + '</td><td style="text-align:left">' + esc(deckName(R.decks[worst])) + '</td><td class="num">' + pc(row[worst]) + '</td></tr>';
}).join('') + '</tbody>';
const pidx = R.packIds;
$('#pp').innerHTML = '<thead><tr><th></th>' + packs.map(p => '<th class="colh"><div>' + esc(packName(p)) + '</div></th>').join('') + '</tr></thead><tbody>' + packs.map(x => '<tr><th class="rowh">' + esc(packName(x)) + '</th>' + packs.map(y => { const v = R.PP[pidx.indexOf(x)][pidx.indexOf(y)]; return x === y ? '<td class="c self"></td>' : '<td class="c" style="' + heat(v) + '" title="' + esc(packName(x) + ' vs ' + packName(y) + ': ' + pc(v)) + '">' + (v === null ? '' : Math.round(v)) + '</td>'; }).join('') + '</tr>').join('') + '</tbody>';
$('#all').innerHTML = '<thead><tr><th></th>' + order.map(j => '<th class="colh" data-col="' + j + '"><div>' + esc(deckName(R.decks[j])) + '</div></th>').join('') + '</tr></thead><tbody>' + order.map(i => '<tr><th class="rowh" data-row="' + i + '">' + esc(deckName(R.decks[i])) + '</th>' + order.map(j => i === j ? '<td class="c self"></td>' : '<td class="c" data-i="' + i + '" data-j="' + j + '" style="' + heat(R.W[i][j]) + '"></td>').join('') + '</tr>').join('') + '</tbody>';
let pinned = null;
function showCell(td) {
  document.querySelectorAll('#all .on, #all .hl').forEach(e => e.classList.remove('on', 'hl'));
  if (!td) { $('#cellr').innerHTML = '<span class="fine">No square picked yet.</span>'; return; }
  const i = +td.dataset.i, j = +td.dataset.j;
  td.classList.add('on');
  document.querySelector('#all [data-row="' + i + '"]').classList.add('hl');
  document.querySelector('#all [data-col="' + j + '"]').classList.add('hl');
  $('#cellr').innerHTML = pips(R.decks[i]) + esc(deckName(R.decks[i])) + ' wins <b>' + pc(R.W[i][j]) + '</b> against ' + pips(R.decks[j]) + esc(deckName(R.decks[j]));
}
const cellOf = e => e.target.closest && e.target.closest('#all td.c[data-i]');
$('#all').addEventListener('pointerover', e => { const td = cellOf(e); if (td && e.pointerType === 'mouse') showCell(td); });
$('#all').addEventListener('pointerleave', () => showCell(pinned));
$('#all').addEventListener('click', e => { const td = cellOf(e); if (!td) return; pinned = td; showCell(td); $('#la').value = td.dataset.i; $('#lb').value = td.dataset.j; look(); });
const opts = order.map(i => '<option value="' + i + '">' + esc(deckName(R.decks[i])) + '</option>').join('');
$('#la').innerHTML = opts; $('#lb').innerHTML = opts; $('#lb').value = order[order.length - 1];
function look() {
  const a = +$('#la').value, b = +$('#lb').value;
  if (a === b) { $('#lr').innerHTML = '<span class="fine">Pick two different decks. Mirror matches were not simulated.</span>'; return; }
  const v = R.W[a][b];
  $('#lr').innerHTML = '<div>' + pips(R.decks[a]) + esc(deckName(R.decks[a])) + ' wins <b>' + pc(v) + '</b> against ' + pips(R.decks[b]) + esc(deckName(R.decks[b])) + '</div><div class="fine">Overall: ' + esc(deckName(R.decks[a])) + ' ' + pc(R.deckRate[a]) + ', ' + esc(deckName(R.decks[b])) + ' ' + pc(R.deckRate[b]) + '. Based on ' + R.n + ' games, so the number can move by about ±7 points by chance.</div>';
}
$('#la').onchange = look; $('#lb').onchange = look; look();
$('#method').textContent = 'Method: the game engine\\'s computer player ran both sides. Draws count as half a win. ' + (T.errors ? T.errors + ' games stopped on an error and were left out. ' : 'No games stopped on an error. ') + 'These numbers measure how well the computer plays each deck as well as the deck itself, so a human player may see different results.';
</script>`;
fs.writeFileSync(out, html);
if (dataOut) {
  const { n, decks, W, deckRate, packRate, PP, packIds, totals } = data;
  fs.writeFileSync(dataOut, '// Simulated Avatar pack matchups, written by tools/matrix-report.mjs.\nwindow.MTG_MATCHUPS = ' + JSON.stringify({ n, decks, packIds, W, deckRate, packRate, PP, totals }) + ';\n');
  console.log('wrote', dataOut);
}
console.log('wrote', out, Math.round(html.length / 1024) + 'KB');
