// Writes data/avatar.js (card text and pack lists) and data/avatar-img-*.js (card images grouped so they load on demand).
// Images go into a few script bundles because a published page may only hold so many separate files.
import fs from 'node:fs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const raw = JSON.parse(fs.readFileSync('tools/avatar.raw.json', 'utf8'));
const packs = JSON.parse(fs.readFileSync('tools/avatar.packs.json', 'utf8'));
// Each pack's rare and theme, as printed on its insert.
const META = { 'Aang Tutorial': ['Aang, Air Nomad', "Learn the game with Aang"], Allies: ['Allied Teamwork', 'Creatures work together'], Spells: ['Water Whip', 'Noncreature spellcasting'], Waterbending: ["The Terror of Serpent's Pass", 'Power up your spells'], Attacking: ['Lion Vulture', 'Find ways to always attack'], Counters: ['Fire Nation Sentinels', 'Buff your team'], 'Zuko Tutorial': ['Zuko, Avatar Hunter', 'Learn the game with Zuko'], Firebending: ['Fire Nation Archers', 'Fight with a burst of mana'], Earthbending: ['Bumi, Eclectic Earthbender', 'Wield lands in combat'], 'Big Creatures': ['Seismic Tutelage', 'Battle with the biggest'] };
const old = JSON.parse(fs.readFileSync('data/oracle.json', 'utf8'));
const UA = { 'User-Agent': 'foundations-table/1.0', 'Accept': 'application/json' };
const slim = c => {
  const f = c.card_faces?.[0];
  return { name: c.name.split(' // ')[0], cost: c.mana_cost || f?.mana_cost || '', cmc: c.cmc, type: c.type_line, text: c.oracle_text ?? c.card_faces?.map(x => x.oracle_text).join('\n//\n') ?? '', p: c.power ?? f?.power, t: c.toughness ?? f?.toughness, colors: c.colors ?? f?.colors ?? [], ci: c.color_identity, kw: c.keywords, set: c.set, layout: c.layout };
};
const oracle = {};
for (const [k, c] of Object.entries(raw)) if (!old[k]) oracle[k] = slim(c);
const COLOR = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' };
const out = {};
for (const p of packs) {
  const names = Object.keys(p.cards), real = names.filter(n => !raw[n].type_line.includes('Basic'));
  const [face, theme] = META[p.title];
  const colors = [...new Set(real.flatMap(n => raw[n].colors ?? raw[n].card_faces?.[0]?.colors ?? []))];
  out[p.id] = { id: p.id, title: p.title, theme, color: COLOR[p.color], colors: colors.length ? colors : [COLOR[p.color]], cards: p.cards, face };
}
const tokenMap = { 'Ally 1/1': 'Ally', 'Soldier 2/2': 'Soldier', 'Spirit C': 'Spirit' };
const tokenUri = {};
for (const c of Object.values(raw)) for (const part of c.all_parts || []) if (part.component === 'token') for (const [k, n] of Object.entries(tokenMap)) if (part.name === n && !tokenUri[k]) tokenUri[k] = part.uri;
// A card image lives in the bundle of the first pack color that uses it. Pack faces are always loaded.
const bundleOf = {}; const faces = new Set(Object.values(out).map(p => p.face));
for (const p of Object.values(out)) for (const n of Object.keys(p.cards)) { if (old[n]) continue; if (!bundleOf[n]) bundleOf[n] = faces.has(n) ? 'faces' : p.color; }
const bundles = { faces: {}, W: {}, U: {}, B: {}, R: {}, G: {}, T: {} };
fs.mkdirSync('tools/avatar-img', { recursive: true });
// Only card images from Scryfall's image host are fetched; any other URL in the API data is skipped.
const IMG_ORIGIN = 'https://cards.scryfall.io', API_ORIGIN = 'https://api.scryfall.com';
const onOrigin = (u, origin) => { try { return new URL(u).origin === origin; } catch { return false; } };
const b64 = async (url, file) => {
  if (!fs.existsSync(file) && !onOrigin(url, IMG_ORIGIN)) { console.warn(`SKIP ${file}: image URL is not on ${IMG_ORIGIN}: ${url}`); return null; }
  if (!fs.existsSync(file)) {
    const r = await fetch(url, { headers: UA, redirect: 'error' });
    if (!r.ok) throw new Error(`Image fetch failed (${r.status}): ${url}`);
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); await sleep(70);
  }
  return fs.readFileSync(file).toString('base64');
};
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
let n = 0;
for (const [name, b] of Object.entries(bundleOf)) {
  const c = raw[name]; const u = c.image_uris?.normal || c.card_faces?.[0]?.image_uris?.normal;
  const img = await b64(u, `tools/avatar-img/${slug(name)}.jpg`); if (img) { bundles[b][name] = img; n++; }
}
for (const [k, uri] of Object.entries(tokenUri)) {
  if (!onOrigin(uri, API_ORIGIN)) { console.warn(`SKIP token ${k}: card URL is not on ${API_ORIGIN}: ${uri}`); continue; }
  const resp = await fetch(uri, { headers: UA, redirect: 'error' });
  if (!resp.ok) throw new Error(`Token fetch failed (${resp.status}) for ${k}: ${uri}`);
  const t = await resp.json(); await sleep(90);
  const img = await b64(t.image_uris?.normal || t.card_faces?.[0]?.image_uris?.normal, `tools/avatar-img/t-${slug(k)}.jpg`); if (img) { bundles.T['T:' + k] = img; n++; }
}
for (const [k, v] of Object.entries(bundles)) { fs.writeFileSync(`data/avatar-img-${k}.js`, `globalThis.MTG_AVATAR_IMG(${JSON.stringify(v)});\n`); console.log(k, Object.keys(v).length, 'images', (fs.statSync(`data/avatar-img-${k}.js`).size / 1e6).toFixed(1), 'MB'); }
fs.writeFileSync('data/avatar.js', `Object.assign(globalThis.MTG_ORACLE,${JSON.stringify(oracle)});\nglobalThis.MTG_PACKS=${JSON.stringify(out)};\nglobalThis.MTG_AVATAR_BUNDLE=${JSON.stringify(bundleOf)};\n`);
console.log('packs', Object.keys(out).length, 'new cards', Object.keys(oracle).length, 'images', n, 'tokens', Object.keys(tokenUri).join(','));
