// Plays every pairing of decks against each other, computer vs computer, in parallel worker threads.
// Usage: node tools/matrix.mjs <foundations|avatar> <games per pairing> <out.json>
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

function load() {
  vm.runInThisContext(fs.readFileSync('data/oracle.js', 'utf8'));
  vm.runInThisContext(fs.readFileSync('data/avatar.js', 'utf8'));
vm.runInThisContext(fs.readFileSync('data/arena.js', 'utf8'));
  for (const f of ['engine', 'cards', 'avatar', 'arena', 'ai']) vm.runInThisContext(fs.readFileSync(`js/${f}.js`, 'utf8'), { filename: f + '.js' });
}

if (isMainThread) {
  const [set = 'avatar', nArg = '100', out = 'matrix.json'] = process.argv.slice(2);
  load();
  const n = +nArg;
  let decks;
  if (set === 'avatar') { const ids = Object.keys(MTG_PACKS); decks = []; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) decks.push(ids[i] + '+' + ids[j]); }
  else decks = Object.keys(MTG_DECKS);
  const jobs = [];
  for (let i = 0; i < decks.length; i++) for (let j = i + 1; j < decks.length; j++) jobs.push({ a: decks[i], b: decks[j], n, seed: 1000 * jobs.length + 1 });
  const threads = Math.max(1, Math.min(os.cpus().length - 2, jobs.length));
  const results = []; let next = 0, live = 0, t0 = Date.now();
  const names = Object.fromEntries(decks.map(d => [d, MTG_deckOf(d).name]));
  const finish = () => {
    fs.writeFileSync(out, JSON.stringify({ set, gamesPerPairing: n, decks, names, packs: set === 'avatar' ? Object.fromEntries(Object.entries(MTG_PACKS).map(([k, p]) => [k, { title: p.title, colors: p.colors, theme: p.theme }])) : null, results, seconds: Math.round((Date.now() - t0) / 1000) }));
    console.log(`done ${results.length} pairings in ${Math.round((Date.now() - t0) / 1000)}s, errors ${results.reduce((a, r) => a + r.errors, 0)}`);
  };
  const feed = w => { if (next >= jobs.length) { w.terminate(); if (--live === 0) finish(); return; } w.postMessage(jobs[next++]); };
  for (let t = 0; t < threads; t++) {
    const w = new Worker(new URL(import.meta.url), { workerData: {} }); live++;
    w.on('message', r => { results.push(r); if (results.length % 50 === 0) console.log(`${results.length}/${jobs.length} pairings, ${Math.round((Date.now() - t0) / 1000)}s`); feed(w); });
    w.on('error', e => { console.error(e); });
    feed(w);
  }
} else {
  load();
  const { Game } = MTG, AI = MTG_AI;
  parentPort.on('message', ({ a, b, n, seed }) => {
    const r = { a, b, games: 0, wa: 0, wb: 0, dr: 0, turns: 0, firstWins: 0, cmd: 0, errors: 0 };
    for (let k = 0; k < n; k++) {
      const swap = k % 2 === 1, ds = swap ? [b, a] : [a, b];
      try {
        const g = new Game({ seed: seed + k, first: 0, seats: [{ deck: ds[0], kind: 'ai' }, { deck: ds[1], kind: 'ai' }], maxTurns: 60 });
        const it = g.main(); let s = it.next(); while (!s.done) s = it.next(AI.decide(g, s.value));
        const o = g.over || { winner: null };
        r.games++; r.turns += g.turnNo;
        if (o.winner === null) r.dr++;
        else {
          if (o.winner === 0) r.firstWins++;
          if ((o.winner === 0) !== swap) r.wa++; else r.wb++;
          if (o.reason && o.reason.includes('commander')) r.cmd++;
        }
      } catch (e) { r.errors++; }
    }
    parentPort.postMessage(r);
  });
}
