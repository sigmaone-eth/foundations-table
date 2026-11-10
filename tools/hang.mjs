// Finds games that loop: caps decisions low and prints what the AI keeps repeating.
import fs from 'node:fs';
import vm from 'node:vm';
vm.runInThisContext(fs.readFileSync('data/oracle.js', 'utf8'));
for (const f of ['engine', 'cards', 'ai']) vm.runInThisContext(fs.readFileSync(`js/${f}.js`, 'utf8'), { filename: f + '.js' });
const { Game } = globalThis.MTG; const AI = globalThis.MTG_AI;
const decks = Object.keys(globalThis.MTG_DECKS);
let seed = 100, slow = 0;
for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) for (let k = 0; k < 20; k++) {
  const sd = seed++;
  const g = new Game({ seed: sd, seats: [{ deck: decks[i], kind: 'ai' }, { deck: decks[j], kind: 'ai' }], maxTurns: 60 });
  const it = g.main(); let r = it.next(); let n = 0; const t0 = Date.now(); const counts = {};
  while (!r.done) {
    const d = r.value; const a = AI.decide(g, d);
    if (d.kind === 'priority' && a >= 0) { const key = d.actions[a].label + ' @' + g.phase; counts[key] = (counts[key] || 0) + 1; }
    if (++n > 3000) break;
    r = it.next(a);
  }
  if (n > 3000 || Date.now() - t0 > 3000) {
    slow++;
    console.log(`seed ${sd} ${decks[i]}/${decks[j]} decisions ${n} ms ${Date.now() - t0} turn ${g.turnNo}`);
    console.log(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4));
    console.log(g.logs.slice(-4).map(l => l.msg));
    if (slow >= 3) process.exit(0);
  }
}
console.log('done, slow games', slow);
