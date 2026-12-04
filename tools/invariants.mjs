// Plays many games and checks the whole game state after every decision. Anything impossible is a bug.
// Usage: node tools/invariants.mjs [random games per size] [computer games per size]
import fs from 'node:fs';
import vm from 'node:vm';
vm.runInThisContext(fs.readFileSync('data/oracle.js', 'utf8'));
vm.runInThisContext(fs.readFileSync('data/avatar.js', 'utf8'));
vm.runInThisContext(fs.readFileSync('data/arena.js', 'utf8'));
for (const f of ['engine', 'cards', 'avatar', 'arena', 'ai']) vm.runInThisContext(fs.readFileSync(`js/${f}.js`, 'utf8'), { filename: f + '.js' });
const { Game } = globalThis.MTG, AI = globalThis.MTG_AI;
const [nRand = 150, nAi = 60] = process.argv.slice(2).map(Number);
const ZONES = ['lib', 'hand', 'gy', 'exile', 'command'];

function problems(g, d) {
  const out = [], seen = new Map();
  const note = (o, where) => { if (seen.has(o)) out.push(`${o.name} is in ${seen.get(o)} and ${where}`); else seen.set(o, where); };
  for (const p of g.players) {
    if (typeof p.life !== 'number' || Number.isNaN(p.life)) out.push(`${p.name} life is ${p.life}`);
    for (const z of ZONES) for (const o of p[z]) {
      note(o, `${p.name}'s ${z}`);
      // A card being cast stays listed where it came from until it reaches the stack.
      if (o.zone !== z && o.zone !== 'stack-pending') out.push(`${o.name} sits in ${p.name}'s ${z} but says ${o.zone}`);
      if (o.owner !== p.id) out.push(`${o.name} in ${p.name}'s ${z} belongs to player ${o.owner}`);
    }
    if (p.out && (p.hand.length || p.lib.length || g.bf.some(o => o.owner === p.id || o.controller === p.id))) out.push(`${p.name} is out but still has cards`);
  }
  for (const o of g.bf) {
    note(o, 'the battlefield');
    if (o.zone !== 'bf') out.push(`${o.name} on the battlefield says ${o.zone}`);
    if (o.damage < 0 || Object.values(o.counters).some(n => n < 0)) out.push(`${o.name} has negative damage or counters`);
  }
  for (const o of g.objs.values()) if (o.zone === 'bf' && !g.bf.includes(o)) out.push(`${o.name} says battlefield but is not there`);
  for (const s of g.stack) {
    if (g.players[s.controller].out) out.push(`stack item ${s.label} belongs to a player who is out`);
    if (s.kind === 'spell' && s.src.zone !== 'stack') out.push(`spell ${s.src.name} on the stack says ${s.src.zone}`);
  }
  if (g.combat) for (const e of g.combat.attackers) {
    const a = g.obj(e.id);
    if (a.zone !== 'bf') out.push(`attacker ${a.name} is not on the battlefield`);
    if (a.controller !== g.active) out.push(`attacker ${a.name} is not the active player's`);
    if (g.multi) {
      if (e.defender === a.controller) out.push(`${a.name} attacks its own controller`);
      if (e.defender === undefined || g.players[e.defender].out) out.push(`${a.name} attacks a player who is out or nobody`);
    }
    for (const b of e.blockers) { const bo = g.obj(b); if (bo.zone === 'bf' && g.multi && bo.controller !== e.defender) out.push(`${bo.name} blocks an attacker that is not attacking its controller`); }
  }
  if (d && g.players[d.player].out) out.push(`${g.players[d.player].name} is out but was asked: ${d.kind} ${d.prompt || ''}`);
  return out;
}

function play(seats, seed, answer) {
  const g = new Game({ seed, v: 4, seats, maxTurns: 70 });
  const it = g.main(); let r = it.next(), guard = 0;
  while (!r.done) {
    const bad = problems(g, r.value);
    if (bad.length) return { g, bad };
    if (++guard > 150000) return { g, bad: ['decision guard: game never ends'] };
    r = it.next(answer(g, r.value));
  }
  return { g, bad: problems(g, null) };
}
function randomAnswerer(seed) {
  let x = seed; const rnd = n => { x = (x * 1664525 + 1013904223) >>> 0; return Math.floor((x / 4294967296) * n); };
  return (g, d) => {
    switch (d.kind) {
      case 'priority': { if (!d.actions.length || rnd(5) === 0) return -1; const lands = d.actions.map((q, k) => [q, k]).filter(([q]) => q.type === 'land'); if (lands.length) return lands[0][1]; const real = d.actions.map((q, k) => [q, k]).filter(([q]) => q.type !== 'float'); return real.length ? real[rnd(real.length)][1] : -1; }
      case 'choose': { const span = d.max - d.min; const n = d.min + (span > 0 ? rnd(span + 1) : 0); const idx = [...d.options.keys()]; for (let k = idx.length - 1; k > 0; k--) { const j = rnd(k + 1); [idx[k], idx[j]] = [idx[j], idx[k]]; } return idx.slice(0, n); }
      case 'number': return d.min + rnd(d.max - d.min + 1);
      case 'pay': return rnd(4) === 0 ? 'auto' : d.sources[rnd(d.sources.length)];
      case 'attackers': return d.options.filter(() => rnd(3) > 0).map(id => (d.defenders && d.defenders.length > 1 && rnd(4) ? [id, d.defenders[rnd(d.defenders.length)]] : id));
      case 'blocks': { const o = []; for (const b of d.blockers) if (rnd(2)) o.push([b, d.attackers[rnd(d.attackers.length)]]); return o; }
      case 'mulligan': return true;
    }
  };
}
const decks = Object.keys(MTG_DECKS), packs = Object.keys(MTG_PACKS);
const report = {}; const found = new Map(); let crashes = 0;
const run = (label, n, mk) => {
  let ok = 0;
  for (let i = 0; i < n; i++) {
    const { seats, seed, answer } = mk(i);
    try { const { bad } = play(seats, seed, answer); if (bad.length) { const k = bad[0].replace(/\d+/g, '#'); if (!found.has(k)) found.set(k, `${label} game ${i}: ${bad.join(' | ')}`); } else ok++; }
    catch (e) { crashes++; const k = e.message; if (!found.has(k)) found.set(k, `${label} game ${i} crashed: ${e.stack.split('\n').slice(0, 3).join(' | ')}`); }
  }
  report[label] = `${ok}/${n} clean`;
};
for (const size of [2, 3, 4]) {
  run(`random ${size}p`, nRand, i => ({ seed: 70000 + size * 1000 + i, answer: randomAnswerer(4242 + i), seats: [...Array(size).keys()].map(k => ({ deck: decks[(i + k * 2) % 5], kind: 'human', physical: size === 2 && k === 0 && i % 3 === 0 })) }));
  run(`computer ${size}p`, nAi, i => ({ seed: 80000 + size * 1000 + i, answer: (g, d) => AI.decide(g, d), seats: [...Array(size).keys()].map(k => ({ deck: decks[(i + k) % 5], kind: 'ai' })) }));
}
const arena = Object.keys(globalThis.MTG_ARENA);
run('random arena 2p', nRand, i => ({ seed: 95000 + i, answer: randomAnswerer(999 + i), seats: [0, 1].map(k => ({ deck: arena[(i + k * 7) % 15], kind: 'human' })) }));
run('computer arena 2p', nAi, i => ({ seed: 96000 + i, answer: (g, d) => AI.decide(g, d), seats: [0, 1].map(k => ({ deck: arena[(i * 2 + k * 5) % 15], kind: 'ai' })) }));
run('random avatar 2p', nRand, i => ({ seed: 90000 + i, answer: randomAnswerer(777 + i), seats: [0, 1].map(k => ({ deck: packs[(i + k * 3) % 10] + '+' + packs[(i + k * 3 + 1) % 10], kind: 'human' })) }));
console.log(report, 'crashes:', crashes);
for (const v of found.values()) console.log('PROBLEM', v);
