// Head-to-head benchmark: js/ai.js against a saved baseline, every deck pairing, both seats, same seeds.
// Usage: node tools/duel.mjs <baseline.js> [gamesPerSeating] [seedStart]
import fs from 'node:fs';
import vm from 'node:vm';
const [baseline, gamesArg, seedArg] = process.argv.slice(2);
const load = f => vm.runInThisContext(fs.readFileSync(f, 'utf8'), { filename: f });
load('data/oracle.js'); load('js/engine.js'); load('js/cards.js');
load(baseline); const OLD = globalThis.MTG_AI;
load('js/ai.js'); const NEW = globalThis.MTG_AI;
const { Game } = globalThis.MTG;
const games = +(gamesArg || 4); let seed = +(seedArg || 1);
const decks = Object.keys(globalThis.MTG_DECKS);
const byDeck = {}; decks.forEach(d => (byDeck[d] = { w: 0, l: 0, d: 0 }));
const pair = {};
let w = 0, l = 0, dr = 0, turns = 0, errors = 0, n = 0, slow = 0;
const t0 = Date.now();
function play(a, b, sd, ais) {
  const g = new Game({ seed: sd, seats: [{ deck: a, kind: 'ai' }, { deck: b, kind: 'ai' }], maxTurns: 60 });
  const it = g.main(); let r = it.next(), guard = 0;
  while (!r.done) {
    if (++guard > 40000) throw new Error('decision guard, turn ' + g.turnNo);
    const t = Date.now(); const ans = ais[r.value.player ?? 0].decide(g, r.value); slow = Math.max(slow, Date.now() - t);
    r = it.next(ans);
  }
  return g;
}
for (const a of decks) for (const b of decks) for (let k = 0; k < games; k++) {
  const sd = seed++;
  for (const newSeat of [0, 1]) {
    try {
      const ais = newSeat === 0 ? [NEW, OLD] : [OLD, NEW];
      // Seat 0 plays deck a; the new computer takes deck a or deck b in turn.
      const g = play(a, b, sd, ais); n++; turns += g.turnNo;
      const mine = newSeat === 0 ? a : b;
      const key = `${a} v ${b}`; pair[key] = pair[key] || [0, 0];
      const win = g.over && g.over.winner;
      if (win === null || win === undefined) { dr++; byDeck[mine].d++; }
      else if (win === newSeat) { w++; byDeck[mine].w++; pair[key][newSeat]++; }
      else { l++; byDeck[mine].l++; }
    } catch (e) { errors++; if (errors <= 5) console.log('ERROR', a, b, sd, e.stack.split('\n').slice(0, 6).join('\n')); }
  }
}
const pct = (x, y) => (100 * x / Math.max(1, y)).toFixed(1) + '%';
console.log(`games ${n}, errors ${errors}, avg turns ${(turns / Math.max(1, n)).toFixed(1)}, ${((Date.now() - t0) / Math.max(1, n)).toFixed(0)} ms/game, slowest decision ${slow} ms`);
console.log(`new computer: ${w} wins, ${l} losses, ${dr} draws = ${pct(w, w + l + dr)}`);
for (const d of decks) console.log(`  piloting ${d.padEnd(20)} ${byDeck[d].w}-${byDeck[d].l}-${byDeck[d].d}  ${pct(byDeck[d].w, byDeck[d].w + byDeck[d].l + byDeck[d].d)}`);
