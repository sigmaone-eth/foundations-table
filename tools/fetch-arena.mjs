// Reads tools/arena-lists.txt (the 15 MTG Arena starter decks) and pulls oracle data for their cards from Scryfall.
// Usage: node tools/fetch-arena.mjs
import fs from 'node:fs';
const UA = { 'User-Agent': 'foundations-table/1.0', 'Accept': 'application/json', 'Content-Type': 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
export function readLists(file = 'tools/arena-lists.txt') {
  const decks = []; let cur = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line.startsWith('==')) { const [id, name, colors, group] = line.slice(2).split('|').map(s => s.trim()); cur = { id, name, colors, group, cards: {} }; decks.push(cur); continue; }
    const m = line.match(/^(\d+) (.+)$/); if (m && cur) cur.cards[m[2].trim()] = (cur.cards[m[2].trim()] || 0) + +m[1];
  }
  return decks;
}
if (import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const decks = readLists();
  const names = [...new Set(decks.flatMap(d => Object.keys(d.cards)))];
  const out = {};
  for (let i = 0; i < names.length; i += 75) {
    const r = await fetch('https://api.scryfall.com/cards/collection', { method: 'POST', headers: UA, body: JSON.stringify({ identifiers: names.slice(i, i + 75).map(name => ({ name })) }) });
    const j = await r.json(); await sleep(120);
    for (const c of j.data || []) out[c.name.split(' // ')[0]] = c;
    for (const n of j.not_found || []) console.log('NOT FOUND', n.name);
  }
  fs.writeFileSync('tools/arena.raw.json', JSON.stringify(out));
  console.log('decks', decks.length, 'unique', names.length, 'found', Object.keys(out).length);
  const tok = new Set(); for (const c of Object.values(out)) for (const p of c.all_parts || []) if (p.component === 'token') tok.add(p.name);
  console.log('tokens', [...tok].join(', '));
}
