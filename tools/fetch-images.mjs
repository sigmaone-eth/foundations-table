// Downloads card and token images, then writes data/oracle.js and data/images.js for the browser.
import fs from 'node:fs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { cards, tokens } = JSON.parse(fs.readFileSync('tools/raw.json', 'utf8'));
// Only card images from Scryfall's image host are fetched; any other URL in the API data is skipped.
const IMG_ORIGIN = 'https://cards.scryfall.io';
const okImg = u => { try { return new URL(u).origin === IMG_ORIGIN; } catch { return false; } };
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
fs.mkdirSync('img', { recursive: true });
const map = {}; const jobs = [];
for (const [name, c] of Object.entries(cards)) {
  const u = c.image_uris?.normal || c.card_faces?.[0]?.image_uris?.normal;
  map[name] = `img/${slug(name)}.jpg`; jobs.push([u, map[name], name]);
}
for (const t of tokens) {
  const u = t.image_uris?.normal || t.card_faces?.[0]?.image_uris?.normal;
  const key = `${t.name}${t.power != null ? ' ' + t.power + '/' + t.toughness : ''}`;
  if (!u || map['T:' + key]) continue;
  map['T:' + key] = `img/t-${slug(key)}.jpg`; jobs.push([u, map['T:' + key], 'T:' + key]);
}
let n = 0, bytes = 0;
for (const [u, f, key] of jobs) {
  if (!fs.existsSync(f)) {
    if (!okImg(u)) { console.warn(`SKIP ${key}: image URL is not on ${IMG_ORIGIN}: ${u}`); delete map[key]; continue; }
    const r = await fetch(u, { headers: { 'User-Agent': 'foundations-table/1.0' }, redirect: 'error' });
    if (!r.ok) throw new Error(`Image fetch failed (${r.status}) for ${key}: ${u}`);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); await sleep(60);
  }
  bytes += fs.statSync(f).size; n++;
}
const oracle = JSON.parse(fs.readFileSync('data/oracle.json', 'utf8'));
const decks = JSON.parse(fs.readFileSync('data/decks.json', 'utf8'));
fs.writeFileSync('data/oracle.js', `globalThis.MTG_ORACLE=${JSON.stringify(oracle)};\nglobalThis.MTG_DECKS=${JSON.stringify(decks)};\nglobalThis.MTG_IMAGES=${JSON.stringify(map)};\n`);
console.log('images', n, 'MB', (bytes / 1e6).toFixed(1));
