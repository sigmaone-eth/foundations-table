// Pulls oracle data for every card in the five decks from Scryfall, prefers the Foundations Commander printing.
import fs from 'node:fs';
const UA = { 'User-Agent': 'foundations-table/1.0', 'Accept': 'application/json', 'Content-Type': 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const src = JSON.parse(fs.readFileSync('tools/decks.source.json', 'utf8'));
fs.mkdirSync('data', { recursive: true });
const decks = {}; const names = new Set();
for (const [id, d] of Object.entries(src)) {
  const list = d.cards.split(';').map(s => s.trim()).filter(Boolean);
  const total = 1 + list.length + d.basic[1];
  console.log(id, 'unique', list.length + 1, 'total', total, new Set(list).size === list.length ? '' : 'DUPES');
  decks[id] = { id, name: d.name, commander: d.commander, cards: [d.commander, ...list], basic: d.basic };
  [d.commander, ...list, d.basic[0]].forEach(n => names.add(n));
}
const out = {}; const all = [...names];
const API_ORIGIN = 'https://api.scryfall.com';
const onApiOrigin = u => { try { return new URL(u).origin === API_ORIGIN; } catch { return false; } };
async function coll(ids) {
  const r = await fetch(`${API_ORIGIN}/cards/collection`, { method: 'POST', headers: UA, body: JSON.stringify({ identifiers: ids }), redirect: 'error' });
  if (!r.ok) throw new Error(`Scryfall collection failed: HTTP ${r.status}`);
  return r.json();
}
for (let i = 0; i < all.length; i += 75) {
  const chunk = all.slice(i, i + 75);
  const j = await coll(chunk.map(name => ({ name, set: 'fdc' }))); await sleep(120);
  for (const c of j.data) out[c.name.split(' // ')[0]] = c;
  const miss = (j.not_found || []).map(x => x.name);
  if (miss.length) {
    const k = await coll(miss.map(name => ({ name }))); await sleep(120);
    for (const c of k.data) out[c.name.split(' // ')[0]] = c;
    for (const n of k.not_found || []) console.log('NOT FOUND', n.name);
    console.log('non-fdc printing:', miss.length);
  }
}
const toks = []; let url = `${API_ORIGIN}/cards/search?q=set%3Atfdc&unique=prints`;
while (url) {
  if (!onApiOrigin(url)) throw new Error(`Unexpected pagination origin: ${url}`);
  const resp = await fetch(url, { headers: UA, redirect: 'error' });
  if (!resp.ok) throw new Error(`Scryfall search failed: HTTP ${resp.status}`);
  const r = await resp.json();
  toks.push(...r.data);
  url = r.next_page;
  await sleep(120);
}
fs.writeFileSync('tools/raw.json', JSON.stringify({ cards: out, tokens: toks }));
const slim = c => {
  const f = c.card_faces?.[0];
  return { name: c.name.split(' // ')[0], cost: c.mana_cost || f?.mana_cost || '', cmc: c.cmc, type: c.type_line, text: c.oracle_text ?? c.card_faces?.map(x => x.oracle_text).join('\n//\n') ?? '', p: c.power ?? f?.power, t: c.toughness ?? f?.toughness, loyalty: c.loyalty ?? f?.loyalty, colors: c.colors ?? f?.colors ?? [], ci: c.color_identity, kw: c.keywords, set: c.set, layout: c.layout };
};
fs.writeFileSync('data/oracle.json', JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, c]) => [k, slim(c)]))));
fs.writeFileSync('data/decks.json', JSON.stringify(decks, null, 1));
console.log('cards', Object.keys(out).length, 'tokens', toks.length);
console.log(toks.map(t => `${t.name} ${t.power ?? ''}/${t.toughness ?? ''} [${t.colors}] ${t.type_line} :: ${(t.oracle_text || '').replace(/\n/g, ' ')}`).join('\n'));
