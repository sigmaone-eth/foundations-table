// Writes data/arena.js (card text and the 15 Arena starter decks) and data/arena-img-*.js (card images).
// Images are grouped one bundle per deck (a card lives in the first deck that uses it) so a game loads only its two decks.
import fs from 'node:fs';
import { readLists } from './fetch-arena.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const raw = JSON.parse(fs.readFileSync('tools/arena.raw.json', 'utf8'));
const decks = readLists();
// The card on each deck's box, and a one-line theme.
const META = {
  'keep-the-peace': ['Leonin Warleader', 'Small creatures and lifegain'],
  'aerial-domination': ['Riddlemaster Sphinx', 'Fliers and tempo'],
  'cold-blooded-killers': ['Demon of Loathing', 'Removal and big Demons'],
  'goblins-everywhere': ['Goblin Trashmaster', 'Go wide with Goblins'],
  'large-and-in-charge': ['Gigantosaurus', 'Ramp into huge creatures'],
  'arcane-aerialists': ['Lyra Dawnbringer', 'Angels and fliers'],
  'graveyard-gifts': ['Kiora, the Rising Tide', 'Mill yourself, reanimate'],
  'reckless-raid': ['Alesha, Who Laughs at Fate', 'Attack to trigger Raid'],
  'path-of-power': ['Halana and Alena, Partners', 'Power 4 or greater'],
  'cat-attack': ['Arahbo, the First Fang', 'Cats, together'],
  'vampiric-hunger': ['Elenda, Saint of Dusk', 'Gain life, grow'],
  'wondrous-wizardry': ['Niv-Mizzet, Visionary', 'Instants, sorceries, Wizards'],
  'morbid-machinations': ['Quilled Greatwurm', 'Creatures dying is fuel'],
  'might-of-the-legion': ['Aurelia, the Warleader', 'Tokens and fast attacks'],
  'learn-from-the-land': ['Tatyova, Benthic Druid', 'Landfall'],
};
const old = JSON.parse(fs.readFileSync('data/oracle.json', 'utf8'));
const avatarNames = new Set(Object.keys(JSON.parse(fs.readFileSync('tools/avatar.raw.json', 'utf8'))));
const UA = { 'User-Agent': 'foundations-table/1.0', 'Accept': 'application/json' };
const slim = c => {
  const f = c.card_faces?.[0];
  return { name: c.name.split(' // ')[0], cost: c.mana_cost || f?.mana_cost || '', cmc: c.cmc, type: c.type_line, text: c.oracle_text ?? c.card_faces?.map(x => x.oracle_text).join('\n//\n') ?? '', p: c.power ?? f?.power, t: c.toughness ?? f?.toughness, colors: c.colors ?? f?.colors ?? [], ci: c.color_identity, kw: c.keywords, set: c.set, layout: c.layout };
};
const oracle = {};
for (const [k, c] of Object.entries(raw)) if (!old[k] && !avatarNames.has(k)) oracle[k] = slim(c);
const out = {};
for (const d of decks) {
  const [face, theme] = META[d.id];
  out[d.id] = { id: d.id, name: d.name, colors: d.colors.split(''), group: d.group, theme, face, cards: d.cards };
}
// Token art: [our token name, a card that makes it, the token's Scryfall name].
const TOKENS = [['Cat', 'Arahbo, the First Fang', 'Cat'], ['Cat Lifelink', 'Leonin Warleader', 'Cat'], ['Goblin', 'Dragon Fodder', 'Goblin'], ['Faerie', 'Faebloom Trick', 'Faerie'],
  ['Insect', 'Infestation Sage', 'Insect'], ['Drake', 'Drake Hatcher', 'Drake'], ['Phyrexian Goblin', 'Ovika, Enigma Goliath', 'Phyrexian Goblin'], ['Soldier W', 'Resolute Reinforcements', 'Soldier'],
  ['Dog', 'Release the Dogs', 'Dog'], ['Elf Warrior', 'Elfsworn Giant', 'Elf Warrior'], ['Beast 4/4', 'Rampaging Baloths', 'Beast'], ['Scion of the Deep', 'Kiora, the Rising Tide', 'Scion of the Deep'],
  ['Spirit', 'Confront the Assault', 'Spirit'], ['Food', 'Cat Collector', 'Food']];
const tokenUri = {};
for (const [key, card, tname] of TOKENS) { const part = (raw[card]?.all_parts || []).find(p => p.component === 'token' && p.name === tname); if (part) tokenUri[key] = part.uri; else console.warn('no token art for', key); }
const bundleOf = {}; const faces = new Set(Object.values(out).map(d => d.face));
for (const d of Object.values(out)) for (const n of Object.keys(d.cards)) { if (old[n] || avatarNames.has(n) || bundleOf[n]) continue; bundleOf[n] = faces.has(n) ? 'faces' : d.id; }
const bundles = { faces: {}, T: {} }; for (const d of decks) bundles[d.id] = {};
fs.mkdirSync('tools/arena-img', { recursive: true });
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
  const img = await b64(u, `tools/arena-img/${slug(name)}.jpg`); if (img) { bundles[b][name] = img; n++; }
}
for (const [k, uri] of Object.entries(tokenUri)) {
  if (!onOrigin(uri, API_ORIGIN)) { console.warn(`SKIP token ${k}: card URL is not on ${API_ORIGIN}: ${uri}`); continue; }
  const resp = await fetch(uri, { headers: UA, redirect: 'error' });
  if (!resp.ok) throw new Error(`Token fetch failed (${resp.status}) for ${k}: ${uri}`);
  const t = await resp.json(); await sleep(90);
  const img = await b64(t.image_uris?.normal || t.card_faces?.[0]?.image_uris?.normal, `tools/arena-img/t-${slug(k)}.jpg`); if (img) { bundles.T['T:' + k] = img; n++; }
}
for (const [k, v] of Object.entries(bundles)) { fs.writeFileSync(`data/arena-img-${k}.js`, `globalThis.MTG_AVATAR_IMG(${JSON.stringify(v)});\n`); console.log(k, Object.keys(v).length, 'images', (fs.statSync(`data/arena-img-${k}.js`).size / 1e6).toFixed(1), 'MB'); }
fs.writeFileSync('data/arena.js', `Object.assign(globalThis.MTG_ORACLE,${JSON.stringify(oracle)});\nglobalThis.MTG_ARENA=${JSON.stringify(out)};\nglobalThis.MTG_ARENA_BUNDLE=${JSON.stringify(bundleOf)};\n`);
console.log('decks', Object.keys(out).length, 'new cards', Object.keys(oracle).length, 'images', n, 'tokens', Object.keys(tokenUri).join(','));
