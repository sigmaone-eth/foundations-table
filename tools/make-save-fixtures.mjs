// Writes tools/fixtures/saves.json. Run only against code whose save format is the one being preserved.
import fs from 'node:fs';
import vm from 'node:vm';
import { replay, stateOf, applyManual } from './savecheck.mjs';
vm.runInThisContext(fs.readFileSync('data/oracle.js', 'utf8'));
for (const f of ['engine', 'cards', 'ai']) vm.runInThisContext(fs.readFileSync(`js/${f}.js`, 'utf8'), { filename: f + '.js' });
const { Game } = globalThis.MTG; const AI = globalThis.MTG_AI;
const decks = Object.keys(globalThis.MTG_DECKS);
const out = [];
function capture(label, cfg, stopTurn, manualAt) {
  const g = new Game(cfg); g.events = [];
  let x = cfg.seed * 31 + 7; const rnd = n => { x = (x * 1664525 + 1013904223) >>> 0; return Math.floor((x / 4294967296) * n); };
  const human = d => {
    switch (d.kind) {
      case 'priority': { const real = d.actions.map((q, k) => [q, k]).filter(([q]) => q.type !== 'float'); const land = real.find(([q]) => q.type === 'land'); if (land) return land[1]; if (!real.length || rnd(3) === 0) return -1; return real[rnd(real.length)][1]; }
      case 'choose': { const span = d.max - d.min; const n = d.min + (span > 0 ? rnd(span + 1) : 0); const idx = [...d.options.keys()]; for (let k = idx.length - 1; k > 0; k--) { const j = rnd(k + 1); [idx[k], idx[j]] = [idx[j], idx[k]]; } return idx.slice(0, n); }
      case 'number': return d.min + rnd(d.max - d.min + 1);
      case 'attackers': return d.options.filter(() => rnd(3) > 0);
      case 'blocks': { const o = []; for (const b of d.blockers) if (rnd(2)) o.push([b, d.attackers[rnd(d.attackers.length)]]); return o; }
      case 'mulligan': return true;
    }
  };
  const it = g.main(); let r = it.next(); const answers = [], manual = [];
  while (!r.done) {
    const d = r.value;
    const mine = g.players[d.player ?? 0].kind === 'human';
    if (mine && d.kind === 'priority' && g.turnNo >= stopTurn) break;
    if (manualAt && answers.length === manualAt) { for (const m of [{ pid: 0, key: 'life', n: 3 }, { pid: 0, key: 'hand', n: 1 }, { pid: 0, key: 'lib', n: -1 }]) { const e = { ...m, at: answers.length }; manual.push(e); applyManual(g, e); } }
    const a = mine ? human(d) : AI.decide(g, d);
    answers.push(a === undefined ? null : a); r = it.next(a);
  }
  const save = JSON.parse(JSON.stringify({ cfg, answers, manual, label }));
  const again = replay(save);
  const expect = JSON.parse(JSON.stringify(stateOf(again.g, again.r)));
  if (JSON.stringify(expect) !== JSON.stringify(JSON.parse(JSON.stringify(stateOf(g, r))))) throw new Error('replay mismatch while capturing ' + label);
  out.push({ ...save, expect });
  console.log(label, 'answers', answers.length, 'turn', expect.turn, 'phase', expect.phase, 'bf', expect.bf.length);
}
const seat = (deck, physical) => ({ deck, kind: 'human', physical, name: 'You' });
const cpu = deck => ({ deck, kind: 'ai', name: 'Computer' });
decks.forEach((d, i) => {
  const b = decks[(i + 2) % 5];
  capture(`digital ${d} early`, { seed: 21000 + i, ui: true, mode: 'play', seats: [seat(d, false), cpu(b)] }, 5);
  capture(`digital ${d} late`, { seed: 22000 + i, ui: true, mode: 'play', seats: [seat(d, false), cpu(b)] }, 16);
});
decks.forEach((b, i) => {
  capture(`physical v ${b}`, { seed: 23000 + i, ui: true, mode: 'physical', seats: [seat('wretched-ranks', true), cpu(b)] }, 12);
});
capture('physical with manual corrections', { seed: 24000, ui: true, mode: 'physical', seats: [seat('wretched-ranks', true), cpu('reign-of-dragons')] }, 10, 40);
fs.mkdirSync('tools/fixtures', { recursive: true });
fs.writeFileSync('tools/fixtures/saves.json', JSON.stringify(out));
console.log('wrote', out.length, 'fixtures');
