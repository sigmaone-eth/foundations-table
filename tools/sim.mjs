// Headless checks: script coverage audit, then AI-vs-AI games for every deck pairing.
// Usage: node tools/sim.mjs [gamesPerPairing] [seedStart]
import fs from 'node:fs';
import vm from 'node:vm';
const oracleSrc = fs.existsSync('data/oracle.js') ? fs.readFileSync('data/oracle.js', 'utf8') : `globalThis.MTG_ORACLE=${fs.readFileSync('data/oracle.json', 'utf8')};globalThis.MTG_DECKS=${fs.readFileSync('data/decks.json', 'utf8')};`;
vm.runInThisContext(oracleSrc);
vm.runInThisContext(fs.readFileSync('js/engine.js', 'utf8'), { filename: 'engine.js' });
vm.runInThisContext(fs.readFileSync('js/cards.js', 'utf8'), { filename: 'cards.js' });
vm.runInThisContext(fs.readFileSync('js/ai.js', 'utf8'), { filename: 'ai.js' });
const { Game, parseOracle } = globalThis.MTG;
const AI = globalThis.MTG_AI;

const missing = [];
for (const [name, c] of Object.entries(globalThis.MTG_ORACLE)) {
  const d = parseOracle(c);
  if (d.unhandled.length && !globalThis.MTG_SCRIPTS[name]) missing.push(name + ' :: ' + d.unhandled.join(' | '));
}
for (const n of Object.keys(globalThis.MTG_SCRIPTS)) if (!globalThis.MTG_ORACLE[n]) console.log('SCRIPT FOR UNKNOWN CARD', n);
console.log('Cards with text but no script:', missing.length); missing.forEach(m => console.log('  ' + m));

const games = +(process.argv[2] || 2); let seed = +(process.argv[3] || 1);
const decks = Object.keys(globalThis.MTG_DECKS);
const wins = {}; decks.forEach(d => (wins[d] = { w: 0, l: 0, d: 0 }));
let errors = 0, totalTurns = 0, n = 0, steps = 0; const reasons = {}; const seenCast = new Set();
const t0 = Date.now();
function play(a, b, sd, physical) {
  const g = new Game({ seed: sd, seats: [{ deck: a, kind: 'ai' }, { deck: b, kind: 'ai' }], maxTurns: 60 });
  const it = g.main(); let r = it.next(); let guard = 0;
  while (!r.done) {
    if (++guard > 40000) throw new Error('decision guard hit, phase ' + g.phase + ' turn ' + g.turnNo + ' last: ' + JSON.stringify(g.logs.slice(-5)));
    r = it.next(AI.decide(g, r.value));
  }
  steps += guard;
  for (const l of g.logs) { const m = l.msg.match(/casts (.+?)( targeting|\.)/); if (m) seenCast.add(m[1]); }
  return g;
}
for (let i = 0; i < decks.length; i++) for (let j = i + 1; j < decks.length; j++) for (let k = 0; k < games; k++) {
  const sd = seed++;
  try {
    const g = play(decks[i], decks[j], sd);
    n++; totalTurns += g.turnNo;
    const o = g.over || { winner: null, reason: 'none' };
    reasons[o.reason] = (reasons[o.reason] || 0) + 1;
    if (o.winner === null) { wins[decks[i]].d++; wins[decks[j]].d++; }
    else { const w = g.players[o.winner].deck, l = g.players[1 - o.winner].deck; wins[w].w++; wins[l].l++; }
  } catch (e) { errors++; if (errors <= 8) console.log(`ERROR seed ${sd} ${decks[i]} vs ${decks[j]}:`, e.stack.split('\n').slice(0, 5).join('\n')); }
}
console.log(`games ${n}, errors ${errors}, avg turns ${(totalTurns / Math.max(1, n)).toFixed(1)}, decisions/game ${(steps / Math.max(1, n)).toFixed(0)}, ${((Date.now() - t0) / Math.max(1, n)).toFixed(0)} ms/game`);
console.log(reasons); console.log(wins);
const allNames = new Set(Object.values(globalThis.MTG_DECKS).flatMap(d => d.cards));
const never = [...allNames].filter(x => !seenCast.has(x) && !globalThis.MTG_ORACLE[x].type.includes('Land'));
console.log(`Distinct spells cast: ${seenCast.size}; never cast (${never.length}):`, never.join(', '));
