// Rules-version 4 checks (audit fixes). Each fix also leaves cfg.v < 4 games unchanged.
import fs from 'node:fs';
import vm from 'node:vm';
for (const f of ['oracle', 'avatar', 'arena']) vm.runInThisContext(fs.readFileSync(`data/${f}.js`, 'utf8'));
for (const f of ['engine', 'cards', 'avatar', 'arena', 'ai', 'policy', 'undo']) vm.runInThisContext(fs.readFileSync(`js/${f}.js`, 'utf8'), { filename: f + '.js' });
const { Game } = globalThis.MTG; const AI = globalThis.MTG_AI; const U = globalThis.MTG_UNDO;
let pass = 0, fail = 0;
const check = (name, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); } };
const mk = (v, a = 'wretched-ranks', b = 'calling-all-angels') => {
  const g = new Game({ seed: 7, first: 0, v, seats: [{ deck: a, kind: 'human', name: 'P0' }, { deck: b, kind: 'human', name: 'P1' }] });
  g.turnNo = 2; g.active = 0; g.phase = 'main1';
  for (const p of g.players) { p.lib.forEach(c => c.zone = 'lib'); p.life = 40; p.hand.forEach(c => { c.zone = 'lib'; p.lib.push(c); }); p.hand = []; }
  return g;
};
const put = (g, pid, name) => { const o = g.newObj(name, pid); g.enterCore(o, pid); o.sick = false; g.pending = []; return o; };
const hand = (g, pid, name) => { const o = g.newObj(name, pid); o.zone = 'hand'; g.players[pid].hand.push(o); return o; };

// Mind Stone can't tap itself for the {1} of its own {1},{T} ability.
for (const v of [3, 4]) {
  const g = mk(v); const ms = put(g, 0, 'Mind Stone');
  const can = g.legalActions(0).some(a => a.type === 'ability' && a.id === ms.id);
  check(`v${v}: Mind Stone alone ${v >= 4 ? 'cannot' : 'still can'} pay its own ability`, v >= 4 ? !can : can, g.legalActions(0).map(a => a.label));
}
// Two dual lands sharing a color still pay {W}{U} even when greedy grabs the wrong one first.
for (const v of [3, 4]) {
  const g = mk(v); put(g, 0, 'Tranquil Cove'); put(g, 0, 'Scoured Barrens');
  const ok = g.canPay(0, MTG.parseCost('{W}{U}'));
  check(`v${v}: Cove + Barrens pay {W}{U} -> ${v >= 4}`, ok === (v >= 4));
}
// Tapping a dual land by hand makes the color the cards in hand want (Arena decks have no commander).
{
  const g = mk(4); const cove = put(g, 0, 'Tranquil Cove'); g.players[0].ci = [];
  hand(g, 0, 'Mind Stone'); // colorless: no preference
  const blue = Object.keys(MTG_ORACLE).find(n => { const c = MTG_ORACLE[n]; return /\{U\}/.test(c.cost || '') && !/[WBRG]\}/.test(c.cost || '') && /Instant|Sorcery|Creature/.test(c.type); });
  hand(g, 0, blue);
  g.float(0, cove);
  check('v4: hand-tapped Cove makes blue for a blue hand', g.players[0].pool.U === 1, g.players[0].pool);
  const g3 = mk(3); const c3 = put(g3, 0, 'Tranquil Cove'); g3.players[0].ci = []; hand(g3, 0, blue); g3.float(0, c3);
  check('v3: hand-tapped Cove keeps the old first-color rule', g3.players[0].pool.W === 1, g3.players[0].pool);
}
// The starting player draws on turn 1 in a 3-player game, not in a 2-player one.
for (const [v, seats, draws] of [[4, 3, true], [4, 2, false], [3, 3, false]]) {
  const decks = ['wretched-ranks', 'calling-all-angels', 'keen-engineering'];
  const g = new Game({ seed: 21, first: 0, v, seats: decks.slice(0, seats).map((deck, i) => ({ deck, kind: 'ai', name: 'P' + i })), maxTurns: 3 });
  const it = g.main(); let r = it.next(), size = null;
  for (let guard = 0; !r.done && guard < 3000; guard++) {
    if (g.turnNo === 1 && g.phase === 'main1' && size === null) size = g.players[0].hand.length + g.bf.filter(o => o.controller === 0).length;
    if (size !== null) break;
    r = it.next(AI.decide(g, r.value));
  }
  check(`v${v} ${seats}p: starting player ${draws ? 'draws' : 'skips'} on turn 1`, size === (draws ? 8 : 7), size);
}
// A correction that removes the land drop: the answer is read from the refreshed list.
{
  const g = mk(4); hand(g, 0, 'Swamp'); hand(g, 0, 'Mind Stone'); put(g, 0, 'Swamp'); put(g, 0, 'Swamp');
  const st = { g, it: g.priority(), answers: [], undo: [], cfg: g.cfg };
  st.r = st.it.next();
  const before = st.r.value.actions.map(a => a.type + ':' + a.label);
  U.applyManual(g, { pid: 0, key: 'lands', n: 1 }); U.refresh(g, st.r.value);
  const after = st.r.value.actions;
  const i = after.findIndex(a => /Mind Stone/.test(a.label) && a.type === 'cast');
  check('refresh drops the land play', before.some(x => x.startsWith('land')) && !after.some(a => a.type === 'land'), after.map(a => a.label));
  st.r = st.it.next(i);
  check('v4: the clicked spell is cast, not the land', g.stack.some(s => (s.card && s.card.name === 'Mind Stone') || s.label === 'Mind Stone') || g.bf.some(o => o.name === 'Mind Stone'), g.stack.map(s => s.label));
}
// Stun counter stays when something else keeps the permanent tapped.
{
  const lock = 'Waterknot';
  for (const v of [3, 4]) {
    const g = mk(v); const bear = put(g, 0, Object.keys(MTG_ORACLE).find(n => /^Creature/.test(MTG_ORACLE[n].type) && !MTG_ORACLE[n].text));
    bear.tapped = true; bear.counters.stun = 1;
    const k = g.newObj(lock, 1); g.enterCore(k, 1, { attach: bear }); k.attachedTo = bear.id; k.attachZcc = bear.zcc; g.pending = [];
    g.active = 0; const it = g.turn(); let r = it.next(); for (let n = 0; n < 5 && !r.done && g.phase === 'untap'; n++) r = it.next(-1);
    const stay = g.bf.some(s => g.adef(s).keepTapped && g.adef(s).keepTapped(g, s, bear));
    if (!stay) { check('stun test setup: Waterknot holds the bear', false); continue; }
    check(`v${v}: stun ${v >= 4 ? 'kept' : 'removed'} under Waterknot`, (bear.counters.stun || 0) === (v >= 4 ? 1 : 0), bear.counters);
  }
}

// A commander bounced to hand may go to the command zone instead (v4); old games keep it in hand silently.
for (const v of [3, 4]) {
  const g = mk(v); const p = g.players[0]; const cmd = g.obj(p.commanderId);
  g.removeFromZone(cmd); cmd.zone = 'none'; g.enterCore(cmd, 0); g.pending = [];
  g.move(cmd, 'hand');
  const it = g.settle(); let r = it.next(), asked = false;
  for (let n = 0; !r.done && n < 20; n++) { if (/command zone/.test(r.value.prompt || '')) { asked = true; r = it.next([0]); } else r = it.next(r.value.kind === 'choose' ? [0] : -1); }
  check(`v${v}: bounced commander ${v >= 4 ? 'offers' : 'does not offer'} the command zone`, asked === (v >= 4) && cmd.zone === (v >= 4 ? 'command' : 'hand'), [asked, cmd.zone]);
}
// A player leaving a 3-player game returns what their Grasp of Fate exiled (v4).
{
  const decks = ['wretched-ranks', 'calling-all-angels', 'keen-engineering'];
  const g = new Game({ seed: 5, first: 0, v: 4, seats: decks.map((deck, i) => ({ deck, kind: 'human', name: 'P' + i })) });
  g.turnNo = 2; g.active = 1; g.phase = 'main1';
  const grasp = put(g, 0, 'Grasp of Fate'); const foe = put(g, 1, 'Mind Stone');
  grasp.linkExile = [foe.id]; g.move(foe, 'exile');
  g.eliminate(0, 'test', 3);
  const it = g.settle(); let r = it.next(); for (let n = 0; !r.done && n < 20; n++) r = it.next(r.value.kind === 'choose' ? [0] : -1);
  check('v4: Grasp exile ends when its owner leaves', foe.zone === 'bf', foe.zone);
}
// Active player eliminated mid-turn (CR 800.4j): v4 finishes the turn and resolves the stack; v3 skips to the next turn.
for (const v of [3, 4]) {
  const decks = ['wretched-ranks', 'calling-all-angels', 'keen-engineering'];
  const g = new Game({ seed: 13, first: 0, v, seats: decks.map((deck, i) => ({ deck, kind: 'human', name: 'P' + i })), maxTurns: 3 });
  for (const p of g.players) { p.hand.forEach(c => { c.zone = 'lib'; p.lib.push(c); }); p.hand = []; }
  g.players[0].life = 3;
  const bear = put(g, 1, Object.keys(MTG_ORACLE).find(n => /^Creature/.test(MTG_ORACLE[n].type) && !MTG_ORACLE[n].text));
  bear.damage = 1; g.pump(bear, 2, 2);
  put(g, 1, 'Mountain'); hand(g, 1, 'Lightning Bolt'); hand(g, 1, 'Mountain');
  put(g, 2, 'Mountain'); hand(g, 2, 'Lightning Bolt');
  const it = g.main(); let r = it.next();
  let bCast = false, cCast = false, boltTurn = null, firstAfterOut = null, askedDead = false, sawEnd = false, bHadLandT1 = false, keptEotInMain = false;
  for (let guard = 0; !r.done && guard < 400; guard++) {
    const d = r.value;
    if (d.kind === 'mulligan') { r = it.next(true); continue; }
    if (g.players[d.player].out) askedDead = true;
    if (g.players[0].out && firstAfterOut === null && d.kind === 'priority') firstAfterOut = d.player;
    if (g.players[0].out && g.turnNo === 1 && g.phase === 'main1' && d.kind === 'priority' && d.player === 1) {
      if (d.actions.some(a => a.type === 'land')) bHadLandT1 = true;
      if (bear.damage === 1 && g.temps.length > 0) keptEotInMain = true;
    }
    if (g.players[0].out && g.turnNo === 1 && g.phase === 'end') sawEnd = true;
    if (boltTurn === null && g.players[2].life === 37) boltTurn = g.turnNo;
    if (g.turnNo >= 2 && boltTurn !== null) break;
    if (d.kind === 'priority' && g.turnNo === 1 && g.phase === 'upkeep') {
      if (d.player === 1 && !bCast) {
        const i = d.actions.findIndex(a => a.type === 'cast' && /Lightning Bolt/.test(a.label));
        if (i >= 0) { bCast = true; r = it.next(i); continue; }
      }
      if (d.player === 2 && bCast && !cCast) {
        const i = d.actions.findIndex(a => a.type === 'cast' && /Lightning Bolt/.test(a.label));
        if (i >= 0) { cCast = true; r = it.next(i); continue; }
      }
    }
    if (d.kind === 'choose' && d.target) {
      const want = d.player === 1 ? 'P2' : 'P0';
      const idx = d.options.findIndex(o => o.label === want);
      r = it.next([idx >= 0 ? idx : 0]); continue;
    }
    r = it.next(d.kind === 'priority' ? -1 : d.kind === 'choose' ? [0] : []);
  }
  if (boltTurn === null && g.players[2].life === 37) boltTurn = g.turnNo;
  check(`v${v}: B's spell resolves on turn ${v >= 4 ? 1 : 2} when A dies in response`, boltTurn === (v >= 4 ? 1 : 2), { boltTurn, turnNo: g.turnNo, life: g.players.map(p => p.life) });
  check(`v${v}: after A leaves, priority starts at B and never asks A`, firstAfterOut === 1 && !askedDead && g.active === 1, { firstAfterOut, askedDead, active: g.active, sawEnd });
  if (v >= 4) check('v4: remaining steps keep eot/damage until cleanup, no active actions for A or B', g.players[0].drewThisTurn === 0 && !g.players[0].drewFromEmpty && sawEnd && !bHadLandT1 && keptEotInMain && bear.damage === 0 && g.temps.length === 0, { drew: g.players[0].drewThisTurn, sawEnd, bHadLandT1, keptEotInMain, dmg: bear.damage, temps: g.temps.length });
}
console.log(`v4 checks: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
