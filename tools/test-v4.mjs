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
// Leaves-the-battlefield triggers use pre-move last-known-information snapshots (CR 603.10a).
{
  const drain = g => {
    const run = it => { let r = it.next(); for (let n = 0; !r.done && n < 40; n++) r = it.next(r.value.kind === 'choose' ? [0] : -1); };
    run(g.settle());
    for (let n = 0; g.stack.length && n < 20; n++) { run(g.resolveTop()); run(g.settle()); }
  };
  const attach = (g, pid, name, tgt) => { const a = put(g, pid, name); g.attach(a, tgt); g.pending = []; return a; };
  // 1. Midnight Reaper under Kenrith's Transformation: no draw/damage in v4, still triggers in v3.
  for (const v of [3, 4]) {
    const g = mk(v); const r = put(g, 0, 'Midnight Reaper'); attach(g, 1, "Kenrith's Transformation", r);
    g.destroy(r); drain(g);
    check(`v${v}: Elk'd Midnight Reaper ${v >= 4 ? 'does not trigger' : 'still triggers'} on own death`, g.players[0].life === (v >= 4 ? 40 : 39) && g.players[0].hand.length === (v >= 4 ? 0 : 1), { life: g.players[0].life, hand: g.players[0].hand.length });
  }
  // 2. Normal Midnight Reaper still triggers for itself in v4.
  {
    const g = mk(4); const r = put(g, 0, 'Midnight Reaper');
    g.destroy(r); drain(g);
    check('v4: normal Midnight Reaper triggers on own death', g.players[0].life === 39 && g.players[0].hand.length === 1, { life: g.players[0].life, hand: g.players[0].hand.length });
  }
  // 3. Simultaneous deaths in one batch: each permanent uses its own pre-batch snapshot (even when the Aura leaves first).
  {
    const g = mk(4); const k = put(g, 1, "Kenrith's Transformation"); const elkReaper = put(g, 0, 'Midnight Reaper'); const liveReaper = put(g, 0, 'Midnight Reaper');
    g.attach(k, elkReaper); g.pending = [];
    g.destroyAll(o => g.isCreature(o) || g.isT(o, 'Enchantment')); drain(g);
    check('v4: batch uses per-object snapshots (live Reaper triggers twice, Elk Reaper zero)', g.players[0].life === 38 && g.players[0].hand.length === 2, { life: g.players[0].life, hand: g.players[0].hand.length });
  }
  // 4. Cursed Mirror copying Midnight Reaper uses copied triggers on death (and loses them if Elk'd).
  for (const v of [3, 4]) {
    const g = mk(v); const r = put(g, 1, 'Midnight Reaper'); const cm = put(g, 0, 'Cursed Mirror');
    cm.copyDef = r.def; cm.copyTemp = true; g.touch();
    g.destroy(cm); drain(g);
    check(`v${v}: Cursed Mirror copy of Midnight Reaper ${v >= 4 ? 'triggers' : 'misses'} on death`, g.players[0].life === (v >= 4 ? 39 : 40) && g.players[0].hand.length === (v >= 4 ? 1 : 0), { life: g.players[0].life, hand: g.players[0].hand.length });
  }
  {
    const g = mk(4); const r = put(g, 1, 'Midnight Reaper'); const cm = put(g, 0, 'Cursed Mirror');
    cm.copyDef = r.def; cm.copyTemp = true; g.touch();
    attach(g, 1, "Kenrith's Transformation", cm);
    g.destroy(cm); drain(g);
    check("v4: Elk'd Cursed Mirror copy does not trigger on death", g.players[0].life === 40 && g.players[0].hand.length === 0, { life: g.players[0].life, hand: g.players[0].hand.length });
  }
  // 5. Angelic Destiny + enchanted creature destroyed simultaneously: returns to hand in v4, stays in gy in v3.
  for (const v of [3, 4]) {
    const g = mk(v); const angel = put(g, 0, 'Dazzling Angel'); const ad = attach(g, 0, 'Angelic Destiny', angel);
    g.destroyAll(o => g.isCreature(o) || g.isT(o, 'Enchantment')); drain(g);
    check(`v${v}: simultaneous wipe ${v >= 4 ? 'returns' : 'leaves'} Angelic Destiny`, ad.zone === (v >= 4 ? 'hand' : 'gy'), ad.zone);
  }
  // 6. Outpost Siege (Dragons) + creature wiped simultaneously: triggers in v4, misses in v3.
  for (const v of [3, 4]) {
    const g = mk(v); const os = put(g, 0, 'Outpost Siege'); os.chosen = 'Dragons'; put(g, 0, 'Dazzling Angel');
    g.destroyAll(o => g.isCreature(o) || g.isT(o, 'Enchantment'));
    check(`v${v}: Outpost Siege Dragons ${v >= 4 ? 'triggers' : 'misses'} on simultaneous wipe`, g.pending.length === (v >= 4 ? 1 : 0), g.pending.length);
  }
  // 7. toGy LTB trigger (Long Feng) sees simultaneous graveyard move in v4.
  {
    const g = mk(4); const lf = put(g, 0, 'Long Feng, Grand Secretariat'); put(g, 0, 'Dazzling Angel');
    const survivor = put(g, 0, 'Dazzling Angel'); g.grant(survivor, ['Indestructible']);
    g.destroyAll(o => g.isCreature(o)); drain(g);
    check('v4: Long Feng toGy trigger fires on simultaneous death', lf.zone === 'gy' && (survivor.counters['+1/+1'] || 0) === 1, survivor.counters);
  }
  // 8. Surviving permanent whose Kenrith's Transformation leaves in the same batch still had lost abilities for that batch.
  {
    const g = mk(4); const k = put(g, 1, "Kenrith's Transformation"); const r = put(g, 0, 'Midnight Reaper');
    g.attach(k, r); g.grant(r, ['Indestructible']); put(g, 0, 'Dazzling Angel'); g.pending = [];
    g.destroyAll(o => g.isCreature(o) || g.isT(o, 'Enchantment')); drain(g);
    check("v4: surviving Elk'd Reaper does not trigger when its Transformation and ally die together", r.zone === 'bf' && k.zone === 'gy' && g.players[0].life === 40 && g.players[0].hand.length === 0, { zone: r.zone, life: g.players[0].life, hand: g.players[0].hand.length });
  }
}
// Intervening-if conditions are rechecked on resolution in v4 (CR 603.4); v3 keeps old behaviour.
{
  const run = it => { let r = it.next(); for (let n = 0; !r.done && n < 40; n++) r = it.next(r.value.kind === 'choose' ? [0] : -1); };
  // 1. Leonin Vanguard: three creatures at beginCombat, one removed in response -> no life/no pump in v4, unchanged in v3.
  for (const v of [3, 4]) {
    const g = mk(v); const lv = put(g, 0, 'Leonin Vanguard'); const a = put(g, 0, 'Savannah Lions'); put(g, 0, 'Savannah Lions');
    g.emit('beginCombat', { player: 0 }); run(g.settle());
    g.destroy(a); run(g.settle());
    run(g.resolveTop());
    const logged = g.logs.some(x => x.msg === 'Leonin Vanguard: condition no longer true.');
    check(`v${v}: Leonin Vanguard ${v >= 4 ? 'fizzles' : 'still resolves'} when 3rd creature removed in response`,
      v >= 4 ? (g.players[0].life === 40 && g.pow(lv) === 1 && g.tou(lv) === 1 && logged) : (g.players[0].life === 41 && g.pow(lv) === 2 && g.tou(lv) === 2),
      { life: g.players[0].life, pt: [g.pow(lv), g.tou(lv)], logged });
  }
  // 1b. Leonin Vanguard still resolves in v4 when three creatures remain.
  {
    const g = mk(4); const lv = put(g, 0, 'Leonin Vanguard'); put(g, 0, 'Savannah Lions'); put(g, 0, 'Savannah Lions');
    g.emit('beginCombat', { player: 0 }); run(g.settle()); run(g.resolveTop());
    check('v4: Leonin Vanguard resolves when three creatures remain', g.players[0].life === 41 && g.pow(lv) === 2 && g.tou(lv) === 2, { life: g.players[0].life, pt: [g.pow(lv), g.tou(lv)] });
  }
  // 2. Morbid end-step trigger (Cackling Prowler): rechecked on resolution in v4, works normally when morbid holds.
  for (const v of [3, 4]) {
    const g = mk(v); const cp = put(g, 0, 'Cackling Prowler'); const foe = put(g, 1, 'Savannah Lions');
    g.destroy(foe); run(g.settle());
    g.emit('endStep', { player: 0 }); run(g.settle());
    g.creatureDiedTurn = 0; // simulate condition no longer true before resolution
    run(g.resolveTop());
    const logged = g.logs.some(x => x.msg === 'Cackling Prowler: condition no longer true.');
    check(`v${v}: Cackling Prowler morbid trigger ${v >= 4 ? 'rechecked on resolution' : 'resolves without recheck'}`,
      v >= 4 ? (!(cp.counters['+1/+1']) && logged) : cp.counters['+1/+1'] === 1, { counters: cp.counters, logged });
  }
  {
    const g = mk(4); const cp = put(g, 0, 'Cackling Prowler'); const foe = put(g, 1, 'Savannah Lions');
    g.emit('endStep', { player: 0 });
    const skippedWhenFalse = g.pending.length === 0;
    g.destroy(foe); run(g.settle());
    g.emit('endStep', { player: 0 }); run(g.settle()); run(g.resolveTop());
    check('v4: Cackling Prowler skips without morbid and resolves normally with morbid', skippedWhenFalse && cp.counters['+1/+1'] === 1, { skippedWhenFalse, counters: cp.counters });
  }
  // 3. Upkeep intervening-if (Colossal Majesty): removing the 4-power creature in response prevents the draw in v4.
  for (const v of [3, 4]) {
    const g = mk(v); put(g, 0, 'Colossal Majesty'); const big = put(g, 0, 'Grave Titan');
    g.emit('upkeep', { player: 0 }); run(g.settle());
    g.destroy(big); run(g.settle());
    run(g.resolveTop());
    check(`v${v}: Colossal Majesty ${v >= 4 ? 'does not draw' : 'still draws'} when 4-power creature removed in response`,
      g.players[0].hand.length === (v >= 4 ? 0 : 1), g.players[0].hand.length);
  }
  // 4. Non-intervening / mutating ifNow hooks stay intact in v4: Vanguard Seraph still surveils; kicked Josu Vess removed in response still makes tokens.
  {
    const g = mk(4); put(g, 0, 'Vanguard Seraph');
    g.gain(0, 1); run(g.settle());
    const stacked = g.stack.length === 1;
    run(g.resolveTop());
    check('v4: Vanguard Seraph mutating ifNow still triggers and resolves once', stacked && g.stack.length === 0, { stacked, left: g.stack.length });
    const g2 = mk(4); const jv = g2.newObj('Josu Vess, Lich Knight', 0); run(g2.enterBF(jv, 0, { castInfo: { kicked: true } })); run(g2.settle());
    g2.destroy(jv); run(g2.settle()); run(g2.resolveTop());
    check('v4: kicked Josu Vess removed in response still creates 8 Zombie Knights', g2.creatures(0).length === 8, g2.creatures(0).length);
  }
}
// London mulligan (CR 103.5) with free first mulligan in v4; v3 keeps old prompt order and counts.
{
  const runMulls = (cfg, plan) => {
    const g = new Game(cfg); const it = g.main(); let r = it.next();
    const seq = []; let bottomedId = null;
    for (let guard = 0; !r.done && guard < 100 && g.turnNo === 0; guard++) {
      const d = r.value;
      if (d.kind === 'mulligan') {
        seq.push(`m:${d.player}:${d.mulls}:${d.hand.length}`);
        r = it.next(plan(g, d));
      } else if (d.kind === 'choose') {
        seq.push(`c:${d.player}:${d.min}:${d.options.length}`);
        if (d.options[0] && d.options[0].obj) bottomedId = d.options[0].obj;
        r = it.next(plan(g, d));
      } else break;
    }
    return { g, seq, bottomedId };
  };
  // 1. v4: player mulligans twice — every decision is on 7 cards, bottoming (1 card) happens only after keep.
  {
    const { g, seq, bottomedId } = runMulls(
      { seed: 19, first: 0, v: 4, seats: [{ deck: 'wretched-ranks', kind: 'human', name: 'P0' }, { deck: 'calling-all-angels', kind: 'human', name: 'P1' }] },
      (g, d) => d.kind === 'mulligan' ? (d.player === 0 ? d.mulls >= 2 : true) : [...Array(d.min).keys()]
    );
    const want = ['m:0:0:7', 'm:1:0:7', 'm:0:1:7', 'm:0:2:7', 'c:0:1:7'];
    check('v4: mulligan twice decides on 7 cards each time and bottoms 1 only after keep',
      seq.join(',') === want.join(',') && g.players[0].hand.length === 6 && g.players[1].hand.length === 7 && g.players[0].lib[g.players[0].lib.length - 1].id === bottomedId,
      { seq, hands: g.players.map(p => p.hand.length) });
  }
  // 2. v4: two seats alternate decisions per round (both human-human and human-AI), and free first mulligan stays in Arena.
  {
    const { g, seq } = runMulls(
      { seed: 19, first: 1, v: 4, seats: [{ deck: 'cat-attack', kind: 'human', name: 'P0' }, { deck: 'reckless-raid', kind: 'human', name: 'P1' }] },
      (g, d) => d.kind === 'mulligan' ? (d.player === 1 ? d.mulls >= 2 : d.mulls >= 1) : [...Array(d.min).keys()]
    );
    const want = ['m:1:0:7', 'm:0:0:7', 'm:1:1:7', 'm:0:1:7', 'm:1:2:7', 'c:1:1:7'];
    check('v4: seats alternate per round starting with first seat; Arena keeps free first mulligan',
      seq.join(',') === want.join(',') && g.players[0].hand.length === 7 && g.players[1].hand.length === 6,
      { seq, hands: g.players.map(p => p.hand.length) });
  }
  {
    const { seq } = runMulls(
      { seed: 19, first: 0, v: 4, seats: [{ deck: 'wretched-ranks', kind: 'human', name: 'P0' }, { deck: 'calling-all-angels', kind: 'ai', name: 'P1' }] },
      (g, d) => d.player === 1 ? AI.decide(g, d) : (d.kind === 'mulligan' ? d.mulls >= 1 : [0])
    );
    check('v4: human and AI seats alternate round 0 before human sees round 1',
      seq[0] === 'm:0:0:7' && seq[1] === 'm:1:0:7' && seq[2] === 'm:0:1:7', seq);
  }
  // 3. v4: can mulligan down to a 0-card keep (and down to a 1-card keep).
  {
    const { g: g0, seq: s0 } = runMulls(
      { seed: 19, first: 0, v: 4, seats: [{ deck: 'wretched-ranks', kind: 'human', name: 'P0' }, { deck: 'calling-all-angels', kind: 'human', name: 'P1' }] },
      (g, d) => d.kind === 'mulligan' ? d.player === 1 : [...Array(d.min).keys()]
    );
    const p0Mulls = s0.filter(x => x.startsWith('m:0:'));
    check('v4: mulliganing to 0 sees 8 full-7 hands and ends with 0 cards in hand',
      p0Mulls.length === 8 && p0Mulls.every(x => x.endsWith(':7')) && g0.players[0].hand.length === 0 && g0.players[0].lib.length === g0.players[0].libTotal,
      { p0Mulls, hand: g0.players[0].hand.length, lib: g0.players[0].lib.length });
    const { g: g1 } = runMulls(
      { seed: 19, first: 0, v: 4, seats: [{ deck: 'wretched-ranks', kind: 'human', name: 'P0' }, { deck: 'calling-all-angels', kind: 'human', name: 'P1' }] },
      (g, d) => d.kind === 'mulligan' ? (d.player === 1 || d.mulls >= 7) : [...Array(d.min).keys()]
    );
    check('v4: keeping after 7 mulligans bottoms 6 and leaves 1 card', g1.players[0].hand.length === 1, g1.players[0].hand.length);
  }
  // 4. Physical mode offers final sizes 7..0 in v4 and keeps 7..4 in v3.
  for (const v of [3, 4]) {
    const g = new Game({ seed: 3, first: 0, v, seats: [{ deck: 'wretched-ranks', kind: 'human', physical: true, name: 'You' }, { deck: 'reign-of-dragons', kind: 'ai' }] });
    const it = g.main(); let r = it.next();
    const d = r.value;
    const opts = d.options.map(o => o.label);
    if (v >= 4) {
      r = it.next([7]); // 0 cards
      check('v4: physical mulligan offers 7..0 and sets 0-card hand', opts.length === 8 && opts[7] === '0 cards' && g.players[0].physHand === 0 && g.players[0].physLib === g.players[0].libTotal, { opts, hand: g.players[0].physHand, lib: g.players[0].physLib });
    } else {
      check('v3: physical mulligan keeps 7..4 options', opts.length === 4 && opts[3] === '4 cards', opts);
    }
  }
  // 5. v3 sequence unchanged for fixed seed (each seat finishes before next seat; bottoms before keep).
  {
    const { g, seq } = runMulls(
      { seed: 19, first: 0, v: 3, seats: [{ deck: 'wretched-ranks', kind: 'human', name: 'P0' }, { deck: 'calling-all-angels', kind: 'human', name: 'P1' }] },
      (g, d) => d.kind === 'mulligan' ? d.mulls >= 2 : [...Array(d.min).keys()]
    );
    const want = ['m:0:0:7', 'm:0:1:7', 'c:0:1:7', 'm:0:2:6', 'm:1:0:7', 'm:1:1:7', 'c:1:1:7', 'm:1:2:6'];
    check('v3: mulligan sequence unchanged (seat-by-seat, bottom before keep)',
      seq.join(',') === want.join(',') && g.players[0].hand.length === 6 && g.players[1].hand.length === 6,
      { seq, hands: g.players.map(p => p.hand.length) });
  }
}
console.log(`v4 checks: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
