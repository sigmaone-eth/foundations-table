// Reads the Avatar Beginner Box pack lists saved from the MTG Wiki and pulls oracle data for their cards from Scryfall.
// Usage: node tools/fetch-avatar.mjs <wiki page source file>
import fs from 'node:fs';
const UA = { 'User-Agent': 'foundations-table/1.0', 'Accept': 'application/json', 'Content-Type': 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const raw = fs.readFileSync(process.argv[2], 'utf8');
const packs = [];
let color = '';
for (const m of raw.matchAll(/===\s*(White|Blue|Black|Red|Green)\s*===|<d title="([^"]+)">([\s\S]*?)<\/d>/g)) {
  if (m[1]) { color = m[1]; continue; }
  const cards = {};
  for (const line of m[3].split('\n')) { const c = line.trim().match(/^(\d+)\s+(.+)$/); if (c) cards[c[2].trim()] = (cards[c[2].trim()] || 0) + +c[1]; }
  packs.push({ title: m[2], color, id: m[2].toLowerCase().replace(/[^a-z0-9]+/g, '-'), cards });
}
const names = [...new Set(packs.flatMap(p => Object.keys(p.cards)))];
const out = {};
for (let i = 0; i < names.length; i += 75) {
  const r = await fetch('https://api.scryfall.com/cards/collection', { method: 'POST', headers: UA, body: JSON.stringify({ identifiers: names.slice(i, i + 75).map(name => ({ name })) }) });
  const j = await r.json(); await sleep(120);
  for (const c of j.data || []) out[c.name.split(' // ')[0]] = c;
  for (const n of j.not_found || []) console.log('NOT FOUND', n.name);
}
fs.writeFileSync('tools/avatar.packs.json', JSON.stringify(packs, null, 1));
fs.writeFileSync('tools/avatar.raw.json', JSON.stringify(out));
console.log('packs', packs.length, 'sizes', packs.map(p => `${p.title}:${Object.values(p.cards).reduce((a, b) => a + b, 0)}`).join(', '), 'unique', names.length, 'found', Object.keys(out).length);
const scripted = fs.readFileSync('js/avatar.js', 'utf8');
const sb = {}; new Function('globalThis', fs.readFileSync('data/oracle.js', 'utf8'))(sb);
for (const [n, c] of Object.entries(out)) {
  if (sb.MTG_ORACLE[n] || scripted.includes(JSON.stringify(n).slice(1, -1)) || scripted.includes(n.replace(/'/g, "\\'"))) continue;
  const text = (c.oracle_text ?? '').replace(/\n/g, ' / ').replace(/\s*\([^)]*\)/g, '');
  console.log(`NEW? ${n} | ${c.mana_cost || ''} | ${c.type_line} | ${c.power ?? ''}/${c.toughness ?? ''} | ${text}`);
}
const tok = new Set(); for (const c of Object.values(out)) for (const p of c.all_parts || []) if (p.component === 'token') tok.add(p.name);
console.log('tokens', [...tok].join(', '));
