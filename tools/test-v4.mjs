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
// Whole-declaration block validation (CR 509.1b-d): restrictions, requirements and costs together in v4; v3 unchanged.
{
  const runCombat = (g, atkIds, onBlocks) => {
    const it = g.combatPhase(); let blkDec = null, declared = null;
    try {
      let r = it.next();
      for (let n = 0; !r.done && n < 80; n++) {
        const d = r.value;
        if (d.kind === 'attackers') { r = it.next(atkIds); continue; }
        if (d.kind === 'blocks') {
          blkDec = d;
          const ans = onBlocks(d);
          r = it.next(ans);
          if (g.combat) declared = g.combat.attackers.map(e => ({ id: e.id, blockers: e.blockers.slice() }));
          continue;
        }
        r = it.next(d.kind === 'priority' ? -1 : d.kind === 'choose' ? [0] : d.kind === 'number' ? d.min : true);
      }
    } catch (e) { if (e.constructor.name !== 'GameEnd') throw e; }
    return { blkDec, declared };
  };
  // 1. Prized Unicorn + another attacker: v4 rejects blocking the other creature or skipping; v3 still accepts blocking the other creature.
  for (const v of [3, 4]) {
    const g = mk(v); const u = put(g, 0, 'Prized Unicorn'); const other = put(g, 0, 'Savannah Lions');
    const b1 = put(g, 1, 'Savannah Lions');
    let chkOther = null, chkEmpty = null, chkUnicorn = null, aiAns = null, aiOk = null;
    runCombat(g, [u.id, other.id], d => {
      chkOther = d.check([[b1.id, other.id]]);
      chkEmpty = d.check([]);
      chkUnicorn = d.check([[b1.id, u.id]]);
      aiAns = AI.decide(g, d);
      aiOk = d.check(aiAns);
      return v >= 4 ? [[b1.id, u.id]] : [[b1.id, other.id]];
    });
    if (v >= 4) {
      check('v4: Prized Unicorn rejects blocking another creature or skipping, accepts blocking Unicorn',
        chkOther === false && chkEmpty === false && chkUnicorn === true, { chkOther, chkEmpty, chkUnicorn });
      check('v4: AI blocks Prized Unicorn legally',
        aiOk === true && aiAns.length === 1 && aiAns[0][0] === b1.id && aiAns[0][1] === u.id, { aiAns, aiOk });
    } else {
      check('v3: Prized Unicorn keeps old check accepting block on another attacker',
        chkOther === true && chkEmpty === true, { chkOther, chkEmpty });
    }
  }
  // 1b. Prized Unicorn + Menace (1 vs 2 blockers) and Prized Unicorn (4+ power) + Challenger Troll in v4.
  {
    const g = mk(4); const u = put(g, 0, 'Prized Unicorn'); const other = put(g, 0, 'Savannah Lions');
    g.grant(u, ['Menace']); const b1 = put(g, 1, 'Savannah Lions');
    let res = {};
    runCombat(g, [u.id, other.id], d => {
      res = { empty: d.check([]), oneU: d.check([[b1.id, u.id]]), oneO: d.check([[b1.id, other.id]]), ai: d.check(AI.decide(g, d)) };
      return [];
    });
    check('v4: Menace Prized Unicorn with 1 blocker allows 0 blocks or blocking another attacker, rejects 1 on Unicorn',
      res.empty === true && res.oneU === false && res.oneO === true && res.ai === true, res);
  }
  {
    const g = mk(4); const u = put(g, 0, 'Prized Unicorn'); const other = put(g, 0, 'Savannah Lions');
    g.grant(u, ['Menace']); const b1 = put(g, 1, 'Savannah Lions'), b2 = put(g, 1, 'Savannah Lions');
    let res = {};
    runCombat(g, [u.id, other.id], d => {
      res = { empty: d.check([]), oneU: d.check([[b1.id, u.id]]), twoO: d.check([[b1.id, other.id], [b2.id, other.id]]), twoU: d.check([[b1.id, u.id], [b2.id, u.id]]), ai: AI.decide(g, d), aiOk: d.check(AI.decide(g, d)) };
      return res.ai;
    });
    check('v4: Menace Prized Unicorn with 2 blockers requires both on Unicorn',
      res.empty === false && res.oneU === false && res.twoO === false && res.twoU === true && res.aiOk === true && res.ai.length === 2, res);
  }
  {
    const g = mk(4); put(g, 0, 'Challenger Troll'); const u = put(g, 0, 'Prized Unicorn'); const other = put(g, 0, 'Savannah Lions');
    g.pump(u, 2, 2); // 4/4 so Challenger Troll caps blockers on Unicorn at 1
    const b1 = put(g, 1, 'Savannah Lions'), b2 = put(g, 1, 'Savannah Lions');
    let res = {};
    runCombat(g, [u.id, other.id], d => {
      res = { empty: d.check([]), twoU: d.check([[b1.id, u.id], [b2.id, u.id]]), oneU: d.check([[b1.id, u.id]]), split: d.check([[b1.id, u.id], [b2.id, other.id]]), twoO: d.check([[b1.id, other.id], [b2.id, other.id]]), aiOk: d.check(AI.decide(g, d)) };
      return [[b1.id, u.id], [b2.id, other.id]];
    });
    check('v4: 4/4 Prized Unicorn + Challenger Troll caps lure at 1 blocker and allows 2nd blocker elsewhere',
      res.empty === false && res.twoU === false && res.oneU === true && res.split === true && res.twoO === false && res.aiOk === true, res);
  }
  // 2. Prized Unicorn + Archangel of Tithes: v4 does NOT force paying {1} or auto-assign a blocker on []; v3 still auto-assigns and spends mana.
  for (const v of [3, 4]) {
    const g = mk(v); const arch = put(g, 0, 'Archangel of Tithes'); const u = put(g, 0, 'Prized Unicorn'); const other = put(g, 0, 'Savannah Lions');
    const b1 = put(g, 1, 'Savannah Lions'); const land = put(g, 1, 'Plains');
    let chkEmpty = null, chkU = null, chkOther = null, aiAns = null, aiOk = null;
    const { declared } = runCombat(g, [arch.id, u.id, other.id], d => {
      chkEmpty = d.check([]);
      chkU = d.check([[b1.id, u.id]]);
      chkOther = d.check([[b1.id, other.id]]);
      aiAns = AI.decide(g, d);
      aiOk = d.check(aiAns);
      return [];
    });
    const uEntry = declared.find(e => e.id === u.id);
    if (v >= 4) {
      check('v4: Archangel of Tithes + Prized Unicorn allows declining block with [] and spends no mana',
        chkEmpty === true && chkU === true && chkOther === false && uEntry.blockers.length === 0 && !land.tapped,
        { chkEmpty, chkU, chkOther, uBlockers: uEntry.blockers, tapped: land.tapped });
      check('v4: AI with Archangel of Tithes + Prized Unicorn produces legal declaration',
        aiOk === true, { aiAns, aiOk });
    } else {
      check('v3: Archangel of Tithes + Prized Unicorn keeps old auto-assign and taps land on []',
        uEntry.blockers.includes(b1.id) && land.tapped === true, { uBlockers: uEntry.blockers, tapped: land.tapped });
    }
  }
  {
    const g = mk(4); const arch = put(g, 0, 'Archangel of Tithes'); const u = put(g, 0, 'Prized Unicorn');
    const b1 = put(g, 1, 'Savannah Lions'); // no lands -> cannot pay {1}
    let res = {};
    runCombat(g, [arch.id, u.id], d => { res = { empty: d.check([]), blockU: d.check([[b1.id, u.id]]), ai: AI.decide(g, d), aiOk: d.check(AI.decide(g, d)) }; return []; });
    check('v4: Archangel of Tithes + Prized Unicorn with 0 mana rejects blocking and accepts []',
      res.empty === true && res.blockU === false && res.ai.length === 0 && res.aiOk === true, res);
  }
  // 3. Challenger Troll + Menace: v4 rejects 1 and 2 blockers (only 0 legal, AI returns []); v3 still truncates 2 to 1.
  for (const v of [3, 4]) {
    const g = mk(v); put(g, 0, 'Challenger Troll'); const big = put(g, 0, 'Grave Titan'); // 6/6
    g.grant(big, ['Menace']);
    const b1 = put(g, 1, 'Savannah Lions'), b2 = put(g, 1, 'Savannah Lions');
    g.players[1].life = 5; // lethal on board so AI tries to chump-block
    let chk0 = null, chk1 = null, chk2 = null, aiAns = null, aiOk = null;
    const { declared } = runCombat(g, [big.id], d => {
      chk0 = d.check([]);
      chk1 = d.check([[b1.id, big.id]]);
      chk2 = d.check([[b1.id, big.id], [b2.id, big.id]]);
      aiAns = AI.decide(g, d);
      aiOk = d.check(aiAns);
      return [[b1.id, big.id], [b2.id, big.id]];
    });
    const bigEntry = declared.find(e => e.id === big.id);
    if (v >= 4) {
      check('v4: Challenger Troll + Menace rejects 1 and 2 blockers, accepts only 0, and never truncates to 1',
        chk0 === true && chk1 === false && chk2 === false && bigEntry.blockers.length === 0,
        { chk0, chk1, chk2, blockers: bigEntry.blockers });
      check('v4: AI facing lethal Challenger Troll + Menace declares 0 blockers legally',
        aiOk === true && aiAns.length === 0, { aiAns, aiOk });
    } else {
      check('v3: Challenger Troll + Menace keeps old truncation to 1 blocker',
        bigEntry.blockers.length === 1, bigEntry.blockers);
    }
  }
  // 4. Extra edge cases in v4: Archangel + Menace with 1 mana (AI must not slice Menace pair), two lures (Menace vs Flying), and Unicorn + Troll + Menace.
  {
    const g = mk(4); const arch = put(g, 0, 'Archangel of Tithes'); const big = put(g, 0, 'Grave Titan');
    g.grant(big, ['Menace']); put(g, 1, 'Plains'); // only 1 mana -> cannot pay {2} to double-block Menace
    put(g, 1, 'Savannah Lions'); put(g, 1, 'Savannah Lions'); g.players[1].life = 5;
    let aiAns = null, aiOk = null;
    runCombat(g, [arch.id, big.id], d => { aiAns = AI.decide(g, d); aiOk = d.check(aiAns); return aiAns; });
    check('v4: AI under blockTax does not split a Menace double-block into an illegal single block',
      aiOk === true && aiAns.length === 0, { aiAns, aiOk });
  }
  {
    const g = mk(4); const uMen = put(g, 0, 'Prized Unicorn'); const uFly = put(g, 0, 'Prized Unicorn');
    g.grant(uMen, ['Menace']); g.grant(uFly, ['Flying']);
    const ground = put(g, 1, 'Savannah Lions'); const reach = put(g, 1, 'Savannah Lions'); g.grant(reach, ['Reach']);
    let res = {};
    runCombat(g, [uMen.id, uFly.id], d => {
      res = { flyOnly: d.check([[reach.id, uFly.id]]), bothMen: d.check([[ground.id, uMen.id], [reach.id, uMen.id]]), ai: AI.decide(g, d), aiOk: d.check(AI.decide(g, d)) };
      return res.ai;
    });
    check('v4: two lures (Menace + Flying) require maximizing total requirements (2 on Menace beats 1 on Flying)',
      res.flyOnly === false && res.bothMen === true && res.aiOk === true && res.ai.length === 2, res);
  }
  {
    const g = mk(4); put(g, 0, 'Challenger Troll'); const u = put(g, 0, 'Prized Unicorn');
    g.pump(u, 2, 2); g.grant(u, ['Menace']);
    const b1 = put(g, 1, 'Savannah Lions'), b2 = put(g, 1, 'Savannah Lions');
    let res = {};
    runCombat(g, [u.id], d => {
      res = { c0: d.check([]), c1: d.check([[b1.id, u.id]]), c2: d.check([[b1.id, u.id], [b2.id, u.id]]), ai: AI.decide(g, d), aiOk: d.check(AI.decide(g, d)) };
      return res.ai;
    });
    check('v4: 4/4 Menace Prized Unicorn + Challenger Troll can only be blocked by 0 creatures',
      res.c0 === true && res.c1 === false && res.c2 === false && res.ai.length === 0 && res.aiOk === true, res);
  }
}
// Monarch inherent triggered abilities use the stack in v4 (CR 726.2); v3 keeps immediate draw/steal.
{
  // 1. End-step draw: v4 puts "Monarch: draw a card" on the stack before drawing and lets opponent respond; v3 draws immediately.
  for (const v of [3, 4]) {
    const g = mk(v); g.becomeMonarch(0); g.active = 0;
    put(g, 1, 'Mountain'); hand(g, 1, 'Lightning Bolt');
    const it = g.turn(); let r = it.next();
    let seenOnStack = false, handAtOppPrio = null, oppResponded = false, handBeforeBoltResolves = null;
    for (let guard = 0; !r.done && guard < 200; guard++) {
      const d = r.value;
      if (g.phase === 'end' && d.kind === 'priority' && d.player === 1 && !oppResponded) {
        seenOnStack = g.stack.some(s => s.kind === 'trigger' && s.controller === 0 && s.label === 'Monarch: draw a card');
        handAtOppPrio = g.players[0].hand.length;
        const bi = d.actions.findIndex(a => a.type === 'cast' && /Lightning Bolt/.test(a.label));
        if (bi >= 0) { oppResponded = true; r = it.next(bi); continue; }
      }
      if (g.phase === 'end' && d.kind === 'choose' && d.target) {
        const idx = d.options.findIndex(o => o.label === 'P0');
        r = it.next([idx >= 0 ? idx : 0]); continue;
      }
      if (g.phase === 'end' && oppResponded && handBeforeBoltResolves === null && g.players[0].life === 37) handBeforeBoltResolves = g.players[0].hand.length;
      r = it.next(d.kind === 'priority' ? -1 : d.kind === 'choose' ? [0] : []);
    }
    // P0 drew 1 in draw step + 1 from monarch end step = 2 total at turn end.
    if (v >= 4) {
      check('v4: monarch end step stacks trigger, lets opponent respond before draw, then draws on resolution',
        seenOnStack && oppResponded && handAtOppPrio === 1 && handBeforeBoltResolves === 1 && g.players[0].life === 37 && g.players[0].hand.length === 2,
        { seenOnStack, oppResponded, handAtOppPrio, handBeforeBoltResolves, life: g.players[0].life, hand: g.players[0].hand.length });
    } else {
      check('v3: monarch end step still draws immediately without stacking a trigger',
        !seenOnStack && handAtOppPrio === 2 && g.players[0].hand.length === 2,
        { seenOnStack, handAtOppPrio, hand: g.players[0].hand.length });
    }
  }
  // 2. End-step trigger ordering in v4: monarch draw can be ordered with another simultaneous end-step trigger.
  {
    const g = mk(4); g.becomeMonarch(0); g.active = 0;
    put(g, 0, 'Thickest in the Thicket');
    const it = g.turn(); let r = it.next();
    let orderOpts = null, stackOrder = null;
    for (let guard = 0; !r.done && guard < 200; guard++) {
      const d = r.value;
      if (g.phase === 'end' && d.kind === 'choose' && d.order) {
        orderOpts = d.options.map(o => o.label);
        const thickIdx = orderOpts.findIndex(l => /Thickest/.test(l));
        r = it.next([thickIdx >= 0 ? thickIdx : 0]); continue;
      }
      if (g.phase === 'end' && d.kind === 'priority' && stackOrder === null && g.stack.length >= 2) {
        stackOrder = g.stack.map(s => s.label);
      }
      r = it.next(d.kind === 'priority' ? -1 : d.kind === 'choose' ? [0] : []);
    }
    check('v4: monarch end-step trigger participates in simultaneous trigger ordering',
      orderOpts && orderOpts.includes('Monarch: draw a card') && orderOpts.some(l => /Thickest/.test(l)) && stackOrder && stackOrder[0] === 'Monarch: draw a card',
      { orderOpts, stackOrder });
  }
  // 3. Combat-damage steal: v4 stacks "Becomes the monarch" controlled by attacker's controller and steals on resolution; v3 steals immediately.
  for (const v of [3, 4]) {
    const g = mk(v); g.becomeMonarch(0); g.active = 1;
    const atk = put(g, 1, 'Savannah Lions');
    put(g, 0, 'Mountain'); hand(g, 0, 'Lightning Bolt');
    const it = g.combatPhase(); let r = it.next();
    let seenOnStack = false, monarchDuringPrio = null, oppResponded = false;
    for (let guard = 0; !r.done && guard < 120; guard++) {
      const d = r.value;
      if (d.kind === 'attackers') { r = it.next([atk.id]); continue; }
      if (g.phase === 'damage' && d.kind === 'priority' && d.player === 0 && !oppResponded) {
        seenOnStack = g.stack.some(s => s.kind === 'trigger' && s.controller === 1 && s.label === 'Becomes the monarch');
        monarchDuringPrio = g.monarch;
        const bi = d.actions.findIndex(a => a.type === 'cast' && /Lightning Bolt/.test(a.label));
        if (bi >= 0) { oppResponded = true; r = it.next(bi); continue; }
      }
      if (g.phase === 'damage' && d.kind === 'choose' && d.target) {
        const idx = d.options.findIndex(o => o.obj === atk.id);
        r = it.next([idx >= 0 ? idx : 0]); continue;
      }
      r = it.next(d.kind === 'priority' ? -1 : d.kind === 'choose' ? [0] : []);
    }
    if (v >= 4) {
      check('v4: combat damage to monarch stacks trigger, lets monarch respond (even killing attacker), and steals on resolution',
        seenOnStack && monarchDuringPrio === 0 && oppResponded && atk.zone === 'gy' && g.monarch === 1,
        { seenOnStack, monarchDuringPrio, oppResponded, atkZone: atk.zone, monarch: g.monarch });
    } else {
      check('v3: combat damage to monarch still steals immediately without a stack trigger',
        !seenOnStack && monarchDuringPrio === 1 && g.monarch === 1,
        { seenOnStack, monarchDuringPrio, monarch: g.monarch });
    }
  }
}
// Cast/activate cost verification & rollback (CR 601.2g-h): no half-paid states in v4; v3 unchanged.
{
  const runGen = (it, fn) => {
    let r = it.next();
    for (let n = 0; !r.done && n < 60; n++) {
      const d = r.value;
      const a = fn ? fn(d) : undefined;
      r = it.next(a !== undefined ? a : (d.kind === 'choose' ? [...Array(Math.max(d.min, 0)).keys()] : d.kind === 'number' ? d.min : true));
    }
    return r.value;
  };
  // 1. Eaten Alive with a mana dork as the only mana source and only creature: not offered / nothing sacrificed in v4; v3 unchanged.
  for (const v of [3, 4]) {
    const g = mk(v);
    const dork = put(g, 0, 'Ilysian Caryatid');
    put(g, 1, 'Savannah Lions');
    const ea = hand(g, 0, 'Eaten Alive');
    const offered = g.legalActions(0).some(a => a.type === 'cast' && a.id === ea.id);
    const ok = runGen(g.cast(0, ea));
    if (v >= 4) {
      check('v4: Eaten Alive with only a mana dork is not offered and sacrifices nothing on cast attempt',
        !offered && !ok && dork.zone === 'bf' && !dork.tapped && ea.zone === 'hand' && g.stack.length === 0,
        { offered, ok, dorkZone: dork.zone, tapped: dork.tapped, eaZone: ea.zone });
    } else {
      check('v3: Eaten Alive with only a mana dork keeps old behaviour (offered and sacrifices before failing mana)',
        offered && !ok && dork.zone === 'gy' && ea.zone === 'hand',
        { offered, ok, dorkZone: dork.zone, eaZone: ea.zone });
    }
  }
  // 2. Arbiter of Woe ({4}{B}{B}, sac a creature): 5 Swamps + mana dork cannot cast in v4; adding a 2nd creature only allows sacrificing the 2nd creature.
  for (const v of [3, 4]) {
    const g = mk(v);
    for (let i = 0; i < 5; i++) put(g, 0, 'Swamp');
    const dork = put(g, 0, 'Ilysian Caryatid');
    const arb = hand(g, 0, 'Arbiter of Woe');
    const offered = g.legalActions(0).some(a => a.type === 'cast' && a.id === arb.id);
    const ok = runGen(g.cast(0, arb));
    if (v >= 4) {
      check('v4: Arbiter of Woe cannot sacrifice its needed mana dork (not offered, nothing sacrificed or tapped)',
        !offered && !ok && dork.zone === 'bf' && !dork.tapped && g.mine(0, o => o.tapped).length === 0 && arb.zone === 'hand',
        { offered, ok, dorkZone: dork.zone, tapped: g.mine(0, o => o.tapped).length });
    } else {
      check('v3: Arbiter of Woe keeps old behaviour (offered and sacrifices dork before failing mana)',
        offered && !ok && dork.zone === 'gy' && arb.zone === 'hand',
        { offered, ok, dorkZone: dork.zone, arbZone: arb.zone });
    }
  }
  {
    const g = mk(4);
    for (let i = 0; i < 5; i++) put(g, 0, 'Swamp');
    const dork = put(g, 0, 'Ilysian Caryatid');
    const fodder = put(g, 0, 'Savannah Lions');
    const arb = hand(g, 0, 'Arbiter of Woe');
    const offered = g.legalActions(0).some(a => a.type === 'cast' && a.id === arb.id);
    const ok = runGen(g.cast(0, arb));
    check('v4: Arbiter of Woe with mana dork + fodder sacrifices fodder, taps dork for mana, and reaches the stack',
      offered && ok && fodder.zone === 'gy' && dork.zone === 'bf' && dork.tapped && g.stack.some(s => s.src === arb),
      { offered, ok, fodder: fodder.zone, dork: [dork.zone, dork.tapped], stack: g.stack.map(s => s.label) });
  }
  // 3. Discard-cost spell (Thrill of Possibility) with insufficient mana: v4 does not discard; v3 still discards.
  for (const v of [3, 4]) {
    const g = mk(v);
    const mtn = put(g, 0, 'Mountain'); // only 1 mana for {1}{R}
    const thrill = hand(g, 0, 'Thrill of Possibility');
    const other = hand(g, 0, 'Savannah Lions');
    const ok = runGen(g.cast(0, thrill));
    if (v >= 4) {
      check('v4: Thrill of Possibility with insufficient mana does not discard or tap lands',
        !ok && other.zone === 'hand' && thrill.zone === 'hand' && !mtn.tapped && g.stack.length === 0,
        { ok, other: other.zone, thrill: thrill.zone, tapped: mtn.tapped });
    } else {
      check('v3: Thrill of Possibility with insufficient mana keeps old behaviour (discards before failing mana)',
        !ok && other.zone === 'gy' && thrill.zone === 'hand',
        { ok, other: other.zone, thrill: thrill.zone });
    }
  }
  // 4. Sephara alternate cost ({W} + tap 4 flyers) with a flying mana dork and 0 Plains.
  for (const v of [3, 4]) {
    const g = mk(v);
    const dork = put(g, 0, 'Ilysian Caryatid'); g.grant(dork, ['Flying']);
    const flyers = [put(g, 0, 'Dazzling Angel'), put(g, 0, 'Dazzling Angel'), put(g, 0, 'Dazzling Angel')];
    const seph = hand(g, 0, "Sephara, Sky's Blade");
    const offered = g.legalActions(0).some(a => a.type === 'cast' && a.id === seph.id && a.altKey);
    const ok = runGen(g.cast(0, seph, { alt: seph.def.altCost.mana, altExtra: seph.def.altCost.extra }));
    const anyTapped = [dork, ...flyers].some(o => o.tapped);
    if (v >= 4) {
      check('v4: Sephara alt cost with flying mana dork as only {W} source + 3 flyers is not offered and taps nothing',
        !offered && !ok && !anyTapped && seph.zone === 'hand',
        { offered, ok, anyTapped, zone: seph.zone });
    } else {
      check('v3: Sephara alt cost keeps old behaviour (offered and leaves flyers tapped when mana fails)',
        offered && !ok && anyTapped && seph.zone === 'hand',
        { offered, ok, anyTapped, zone: seph.zone });
    }
  }
  {
    const g = mk(4);
    const giada = put(g, 0, 'Giada, Font of Hope');
    const flyers = [0, 1, 2, 3].map(() => put(g, 0, 'Dazzling Angel'));
    const seph = hand(g, 0, "Sephara, Sky's Blade");
    const offered = g.legalActions(0).some(a => a.type === 'cast' && a.id === seph.id && a.altKey);
    const ok = runGen(g.cast(0, seph, { alt: seph.def.altCost.mana, altExtra: seph.def.altCost.extra }));
    check('v4: Sephara alt cost with Giada + 4 other flyers taps Giada for {W} and the 4 flyers for alt cost',
      offered && ok && giada.tapped && flyers.every(f => f.tapped) && g.stack.some(s => s.src === seph),
      { offered, ok, giadaTapped: giada.tapped, flyersTapped: flyers.map(f => f.tapped) });
  }
  // 5. Activated abilities in v4: tapN (Purple Pentapus), sacFilter (Sai + Treasures), discard/lifeCost (Cryptbreaker, War Room).
  {
    const g = mk(4);
    put(g, 0, 'Swamp'); put(g, 0, 'Swamp');
    const dork = put(g, 0, 'Ilysian Caryatid');
    const pent = g.newObj('Purple Pentapus', 0); pent.zone = 'gy'; g.players[0].gy.push(pent);
    const offered = g.legalActions(0).some(a => a.type === 'ability' && a.id === pent.id);
    runGen(g.activate(0, pent, pent.def.abilities[0]));
    check('v4: Purple Pentapus cannot double-use a mana dork for both {2}{B} and tapN',
      !offered && g.mine(0, o => o.tapped).length === 0 && pent.zone === 'gy' && g.stack.length === 0,
      { offered, tapped: g.mine(0, o => o.tapped).length, stack: g.stack.length });
    const fodder = put(g, 0, 'Savannah Lions');
    const offered2 = g.legalActions(0).some(a => a.type === 'ability' && a.id === pent.id);
    runGen(g.activate(0, pent, pent.def.abilities[0]));
    check('v4: Purple Pentapus activates cleanly when a separate untapped creature is available',
      offered2 && dork.tapped && fodder.tapped && g.stack.some(s => s.src === pent),
      { offered2, dorkTapped: dork.tapped, fodderTapped: fodder.tapped, stack: g.stack.map(s => s.label) });
  }
  {
    const g = mk(4);
    const sai = put(g, 0, 'Sai, Master Thopterist');
    g.token(0, 'Treasure', 2); g.pending = [];
    const offered2 = g.legalActions(0).some(a => a.type === 'ability' && a.id === sai.id);
    runGen(g.activate(0, sai, sai.def.abilities[0]));
    const leftAfterFail = g.mine(0, o => o.name === 'Treasure').length;
    check('v4: Sai with only 2 Treasures cannot pay both {1}{U} and sac 2 artifacts (nothing sacrificed)',
      !offered2 && leftAfterFail === 2 && g.stack.length === 0,
      { offered2, leftAfterFail, stack: g.stack.length });
    g.token(0, 'Treasure', 2); g.pending = [];
    const offered4 = g.legalActions(0).some(a => a.type === 'ability' && a.id === sai.id);
    runGen(g.activate(0, sai, sai.def.abilities[0]));
    check('v4: Sai with 4 Treasures pays {1}{U} with 2 and sacrifices the other 2',
      offered4 && g.mine(0, o => o.name === 'Treasure').length === 0 && g.stack.some(s => s.src === sai),
      { offered4, left: g.mine(0, o => o.name === 'Treasure').length, stack: g.stack.map(s => s.label) });
  }
  {
    const g = mk(4);
    const cb = put(g, 0, 'Cryptbreaker');
    put(g, 0, 'Swamp'); put(g, 0, 'Swamp');
    // 0 cards in hand: activate must not spend mana or tap Cryptbreaker.
    runGen(g.activate(0, cb, cb.def.abilities[0]));
    check('v4: Cryptbreaker with 0 cards in hand spends no mana and stays untapped',
      !cb.tapped && g.mine(0, o => o.tapped).length === 0 && g.stack.length === 0,
      { cbTapped: cb.tapped, tapped: g.mine(0, o => o.tapped).length });
    // Insufficient life for War Room: must not tap lands or lose life.
    const g2 = mk(4);
    const wr = put(g2, 0, 'War Room');
    for (let i = 0; i < 3; i++) put(g2, 0, 'Plains');
    g2.players[0].ci = ['W', 'U']; g2.players[0].life = 1;
    runGen(g2.activate(0, wr, wr.def.abilities[0]));
    check('v4: War Room with insufficient life spends no mana and loses no life',
      !wr.tapped && g2.mine(0, o => o.tapped).length === 0 && g2.players[0].life === 1 && g2.stack.length === 0,
      { wrTapped: wr.tapped, tapped: g2.mine(0, o => o.tapped).length, life: g2.players[0].life });
  }
}
// Ilysian Caryatid (Opus F15): two mana of any one color in v4; v3 keeps two independent colors.
{
  const setup = v => {
    const g = mk(v);
    const big = put(g, 0, 'Savannah Lions'); big.counters['+1/+1'] = 2;
    const dork = put(g, 0, 'Ilysian Caryatid');
    return { g, dork };
  };
  for (const v of [3, 4]) {
    const { g } = setup(v);
    const gg = g.canPay(0, MTG.parseCost('{G}{G}'));
    const oneG = g.canPay(0, MTG.parseCost('{1}{G}'));
    const wu = g.canPay(0, MTG.parseCost('{W}{U}'));
    const hybOk = g.canPay(0, MTG.parseCost('{W/U}{U/B}'));
    const hybNo = g.canPay(0, MTG.parseCost('{W/R}{U/B}'));
    if (v >= 4) {
      check('v4: Caryatid (power 4+) pays {G}{G} and {1}{G} but not {W}{U}', gg && oneG && !wu, { gg, oneG, wu });
      check('v4: Caryatid (power 4+) pays overlapping hybrids {W/U}{U/B} via search but not disjoint {W/R}{U/B}', hybOk && !hybNo, { hybOk, hybNo });
    } else {
      check('v3: Caryatid (power 4+) still pays {W}{U} (old independent-color behaviour)', gg && oneG && wu, { gg, oneG, wu });
    }
  }
  // Backtracking search + dual land: Caryatid + Tranquil Cove pays {W}{W}{U} (Caryatid for {W}{W}, Cove for {U}).
  {
    const { g } = setup(4);
    put(g, 0, 'Tranquil Cove');
    check('v4: Caryatid + Tranquil Cove pays {W}{W}{U} via backtracking search', g.canPay(0, MTG.parseCost('{W}{W}{U}')));
  }
  // Leftover mana in pay(): paying {G} with Caryatid alone floats {G} (same color) in v4; v3 keeps {W}.
  for (const v of [3, 4]) {
    const { g } = setup(v);
    const ok = g.pay(0, MTG.parseCost('{G}'));
    check(`v${v}: paying {G} with Caryatid floats ${v >= 4 ? '{G}' : '{W}'}`,
      ok && (v >= 4 ? g.players[0].pool.G === 1 && g.players[0].pool.W === 0 : g.players[0].pool.W === 1),
      g.players[0].pool);
  }
  // Hand-tapping (float): gives two of the same color both without a cost and with a two-color cost.
  {
    const { g, dork } = setup(4); g.players[0].ci = [];
    hand(g, 0, 'Ilysian Caryatid'); // green card in hand
    g.float(0, dork);
    const vals = Object.values(g.players[0].pool).filter(n => n > 0);
    check('v4: hand-tapping Caryatid gives two of the same color (green for a green hand)',
      g.players[0].pool.G === 2 && vals.length === 1, g.players[0].pool);
    const { g: g2, dork: d2 } = setup(4); g2.players[0].ci = [];
    g2.float(0, d2, MTG.parseCost('{W}{U}'));
    const vals2 = Object.values(g2.players[0].pool).filter(n => n > 0);
    check('v4: floating Caryatid against {W}{U} still gives two of one color, not {W}{U}',
      vals2.length === 1 && vals2[0] === 2, g2.players[0].pool);
  }
  // Full Control (stillPayable + payPrompted): Caryatid alone is not stillPayable for {W}{U}; with Plains it picks {U}{U}.
  {
    const { g, dork } = setup(4);
    const src = g.manaSources(0).find(s => s.o === dork);
    check('v4: stillPayable rejects Caryatid alone for {W}{U}', !g.stillPayable(0, MTG.parseCost('{W}{U}'), {}, src));
    const plains = put(g, 0, 'Plains');
    check('v4: stillPayable accepts Caryatid + Plains for {W}{U}', g.stillPayable(0, MTG.parseCost('{W}{U}'), {}, src));
    g.players[0].manualPay = true;
    const it = g.payPrompted(0, MTG.parseCost('{W}{U}'), {});
    let r = it.next(), firstPool = null;
    if (!r.done && r.value.kind === 'pay' && r.value.sources.includes(dork.id)) {
      r = it.next(dork.id);
      firstPool = { ...g.players[0].pool };
    }
    while (!r.done) r = it.next(null);
    check('v4: Full Control tapping Caryatid first for {W}{U} with Plains floats {U}{U} and finishes paying',
      r.value === true && firstPool && firstPool.U === 2 && firstPool.W === 0 && dork.tapped && plains.tapped && g.players[0].pool.U === 1,
      { paid: r.value, firstPool, finalPool: g.players[0].pool, tapped: [dork.tapped, plains.tapped] });
  }
}
// Orb of Dragonkind (Gemini G-18): {1}, {T}: add two mana in any combination of colors for Dragon spells/abilities (v4); v3 unchanged.
{
  // 1. Orb alone (no lands) cannot pay for a Dragon spell in v4; v3 still gives 1 free mana.
  for (const v of [3, 4]) {
    const g = mk(v, 'reign-of-dragons', 'calling-all-angels');
    put(g, 0, 'Orb of Dragonkind');
    const dev = hand(g, 0, 'Shivan Devastator'); // {X}{R} (min {R})
    const offered = g.legalActions(0).some(a => a.type === 'cast' && a.id === dev.id);
    const can = g.canPay(0, MTG.parseCost('{R}'), g.payCtx(dev));
    check(`v${v}: Orb alone ${v >= 4 ? 'cannot' : 'still can'} pay {R} for Shivan Devastator`,
      offered === (v < 4) && can === (v < 4), { offered, can });
  }
  // 2. Orb + lands: net +1 mana and 2 colored pips of any combination for Dragons in v4; v3 only gave 1 pip.
  for (const v of [3, 4]) {
    const g = mk(v, 'reign-of-dragons', 'calling-all-angels');
    put(g, 0, 'Orb of Dragonkind');
    put(g, 0, 'Island'); put(g, 0, 'Island'); put(g, 0, 'Island');
    const ats = hand(g, 0, 'Atsushi, the Blazing Sky'); // {2}{R}{R}
    const ok = g.canPay(0, MTG.parseCost('{2}{R}{R}'), g.payCtx(ats));
    check(`v${v}: Orb + 3 Islands ${v >= 4 ? 'pays' : 'cannot pay'} Atsushi {2}{R}{R}`, ok === (v >= 4), ok);
  }
  {
    const g = mk(4, 'reign-of-dragons', 'calling-all-angels');
    const orb = put(g, 0, 'Orb of Dragonkind');
    const p1 = put(g, 0, 'Plains'), p2 = put(g, 0, 'Plains');
    const whelp = hand(g, 0, 'Firespitter Whelp'); // {2}{R}
    const ats = hand(g, 0, 'Atsushi, the Blazing Sky'); // {2}{R}{R}
    check('v4: Orb + 2 Plains pays {R}{U} (any combination of colors) and Firespitter Whelp {2}{R}, not Atsushi {2}{R}{R}',
      g.canPay(0, MTG.parseCost('{R}{U}'), g.payCtx(whelp)) && g.canPay(0, MTG.parseCost('{2}{R}'), g.payCtx(whelp)) && !g.canPay(0, MTG.parseCost('{2}{R}{R}'), g.payCtx(ats)));
    const paid = g.pay(0, MTG.parseCost('{2}{R}'), g.payCtx(whelp));
    check('v4: paying Firespitter Whelp taps Orb + both Plains with empty pool',
      paid && orb.tapped && p1.tapped && p2.tapped && Object.values(g.players[0].pool).every(n => n === 0),
      { paid, tapped: [orb.tapped, p1.tapped, p2.tapped], pool: g.players[0].pool });
  }
  // 3. Orb cannot pay non-Dragon spells, cannot float outside a Dragon payment, and two Orbs cannot fund each other.
  {
    const g = mk(4, 'reign-of-dragons', 'calling-all-angels');
    const orb = put(g, 0, 'Orb of Dragonkind');
    put(g, 0, 'Plains');
    const tempest = hand(g, 0, 'Dragon Tempest'); // {1}{R} Enchantment (not a Dragon)
    const bolt = hand(g, 0, 'Lightning Bolt'); // {R}
    const acts = g.legalActions(0);
    const hasFloat = acts.some(a => a.type === 'float' && a.id === orb.id);
    g.float(0, orb);
    check('v4: Orb cannot pay non-Dragon spells and is never offered/usable as float',
      !g.canPay(0, MTG.parseCost('{1}{R}'), g.payCtx(tempest)) && !g.canPay(0, MTG.parseCost('{R}'), g.payCtx(bolt)) && !hasFloat && !orb.tapped && Object.values(g.players[0].pool).every(n => n === 0),
      { hasFloat, tapped: orb.tapped, pool: g.players[0].pool });
    put(g, 0, 'Orb of Dragonkind'); // 2nd Orb + 1 Plains = net 2 mana (cannot chain Orbs)
    const whelp = hand(g, 0, 'Firespitter Whelp'); // {2}{R}
    const ats = hand(g, 0, 'Atsushi, the Blazing Sky'); // {2}{R}{R}
    check('v4: 2 Orbs + 1 Plains cannot fund both Orbs for {2}{R}', !g.canPay(0, MTG.parseCost('{2}{R}'), g.payCtx(whelp)));
    put(g, 0, 'Plains'); // 2 Orbs + 2 Plains = net 4 mana
    check('v4: 2 Orbs + 2 Plains pays Atsushi {2}{R}{R}', g.canPay(0, MTG.parseCost('{2}{R}{R}'), g.payCtx(ats)));
  }
  // 4. Dragon activated abilities: Orb pays Lathliss {1}{R}, Scourge of Valkas {R}, Steel Hellkite {2} in v4; v3 unchanged.
  for (const v of [3, 4]) {
    const g = mk(v, 'reign-of-dragons', 'calling-all-angels');
    put(g, 0, 'Orb of Dragonkind'); put(g, 0, 'Plains');
    const lath = put(g, 0, 'Lathliss, Dragon Queen'); // {1}{R}: Dragons get +1/+0
    const can = g.legalActions(0).some(a => a.type === 'ability' && a.id === lath.id);
    check(`v${v}: Orb + Plains ${v >= 4 ? 'can' : 'cannot'} activate Lathliss {1}{R}`, can === (v >= 4), can);
  }
  {
    const g = mk(4, 'reign-of-dragons', 'calling-all-angels');
    const orb = put(g, 0, 'Orb of Dragonkind');
    const lath = put(g, 0, 'Lathliss, Dragon Queen');
    const scourge = put(g, 0, 'Scourge of Valkas'); // {R}: +1/+0
    const hellkite = put(g, 0, 'Steel Hellkite'); // {2}: +1/+0
    const noneAlone = !g.legalActions(0).some(a => a.type === 'ability' && [lath.id, scourge.id, hellkite.id].includes(a.id));
    // Floating {R} alone + Orb pays Lathliss {1}{R}.
    g.players[0].pool.R = 1;
    const withPool = g.abilityUsable(0, lath, lath.def.abilities[0]) && g.pay(0, MTG.parseCost('{1}{R}'), { ability: lath.def.abilities[0], src: lath });
    const poolEmpty = orb.tapped && Object.values(g.players[0].pool).every(n => n === 0);
    orb.tapped = false;
    const plains = put(g, 0, 'Plains');
    const canAll = g.abilityUsable(0, lath, lath.def.abilities[0]) && g.abilityUsable(0, scourge, scourge.def.abilities[0]) && g.abilityUsable(0, hellkite, hellkite.def.abilities[0]);
    const paidHellkite = g.pay(0, MTG.parseCost('{2}'), { ability: hellkite.def.abilities[0], src: hellkite });
    check('v4: Orb pays Dragon abilities with floating mana or land (and never alone)',
      noneAlone && withPool && poolEmpty && canAll && paidHellkite && orb.tapped && plains.tapped,
      { noneAlone, withPool, poolEmpty, canAll, paidHellkite });
  }
  // 5. Full Control (stillPayable + payPrompted): Orb requires floating mana first, never leaks restricted mana.
  {
    const g = mk(4, 'reign-of-dragons', 'calling-all-angels');
    const orb = put(g, 0, 'Orb of Dragonkind');
    const plains = put(g, 0, 'Plains');
    const scourge = put(g, 0, 'Scourge of Valkas');
    const ctx = { ability: scourge.def.abilities[0], src: scourge };
    const orbSrc = g.manaSources(0, ctx).find(s => s.o === orb);
    const orbEmptyOk = g.stillPayable(0, MTG.parseCost('{R}'), ctx, orbSrc);
    g.players[0].manualPay = true;
    const it = g.payPrompted(0, MTG.parseCost('{R}'), ctx);
    let r = it.next();
    const firstChoices = r.value && r.value.kind === 'pay' ? r.value.sources.slice() : [];
    if (firstChoices.includes(plains.id)) r = it.next(plains.id);
    const secondChoices = !r.done && r.value.kind === 'pay' ? r.value.sources.slice() : [];
    if (secondChoices.includes(orb.id)) r = it.next(orb.id);
    while (!r.done) r = it.next(null);
    check('v4: Full Control Scourge {R} with Plains + Orb taps Plains then Orb with no leaked restricted mana',
      !orbEmptyOk && firstChoices.includes(plains.id) && !firstChoices.includes(orb.id) && secondChoices.includes(orb.id) && r.value === true && plains.tapped && orb.tapped && Object.values(g.players[0].pool).every(n => n === 0),
      { orbEmptyOk, firstChoices, secondChoices, paid: r.value, pool: g.players[0].pool });
  }
  {
    const g = mk(4, 'reign-of-dragons', 'calling-all-angels');
    const orb = put(g, 0, 'Orb of Dragonkind');
    const lands = [put(g, 0, 'Island'), put(g, 0, 'Island'), put(g, 0, 'Island')];
    const ats = hand(g, 0, 'Atsushi, the Blazing Sky');
    const ctx = g.payCtx(ats);
    g.players[0].manualPay = true;
    const it = g.payPrompted(0, MTG.parseCost('{2}{R}{R}'), ctx);
    let r = it.next(), orbOfferedAfterLand = false;
    if (!r.done && r.value.kind === 'pay') r = it.next(lands[0].id);
    if (!r.done && r.value.kind === 'pay' && r.value.sources.includes(orb.id)) { orbOfferedAfterLand = true; r = it.next(orb.id); }
    for (let k = 0; !r.done && k < 10; k++) r = it.next(r.value.sources[0]);
    check('v4: Full Control Atsushi {2}{R}{R} with 3 Islands + Orb taps Island -> Orb -> 2 Islands cleanly',
      orbOfferedAfterLand && r.value === true && orb.tapped && lands.every(l => l.tapped) && Object.values(g.players[0].pool).every(n => n === 0),
      { orbOfferedAfterLand, paid: r.value, orbTapped: orb.tapped, landsTapped: lands.map(l => l.tapped), pool: g.players[0].pool });
  }
}
// Earth Rumble (Gemini G-15): no spell targets + reflexive fight trigger after earthbend 2 in v4; v3 unchanged.
{
  const mkAv = v => mk(v, 'zuko-tutorial+earthbending', 'aang-tutorial+waterbending');
  const drive = (g, it, onDec) => {
    let r = it.next();
    for (let n = 0; !r.done && n < 120; n++) {
      const d = r.value;
      const ans = onDec ? onDec(d) : undefined;
      r = it.next(ans !== undefined ? ans : (d.kind === 'priority' ? -1 : d.kind === 'choose' ? [...Array(Math.max(d.min, 0)).keys()] : []));
    }
    return r.value;
  };
  // 1. No opposing creature: v4 is castable and earthbends without target prompts; v3 is not castable.
  for (const v of [3, 4]) {
    const g = mkAv(v);
    const lands = [0, 1, 2, 3].map(() => put(g, 0, 'Forest'));
    const er = hand(g, 0, 'Earth Rumble');
    const offered = g.legalActions(0).some(a => a.type === 'cast' && a.id === er.id);
    if (v >= 4) {
      let targetPrompts = 0, castDone = false;
      drive(g, g.priority(), d => {
        if (d.kind === 'choose' && d.target) targetPrompts++;
        if (d.kind === 'priority' && d.player === 0 && !castDone) {
          const i = d.actions.findIndex(a => a.type === 'cast' && a.id === er.id);
          if (i >= 0) { castDone = true; return i; }
        }
        return undefined;
      });
      const bent = lands.find(l => l.earthbent);
      check('v4: Earth Rumble is castable with no opposing creature and earthbends 2 with no fight prompts',
        offered && targetPrompts === 0 && !!bent && g.isCreature(bent) && g.pow(bent) === 2 && g.tou(bent) === 2 && g.stack.length === 0 && er.zone === 'gy',
        { offered, targetPrompts, bent: bent && [bent.earthbent, g.pow(bent), g.tou(bent)], stack: g.stack.length, zone: er.zone });
    } else {
      check('v3: Earth Rumble still requires an opposing creature to cast', !offered, offered);
    }
  }
  // 2. Freshly earthbent land can be chosen to fight via reflexive trigger on the stack after earthbend (v4); v3 targets at cast time.
  for (const v of [3, 4]) {
    const g = mkAv(v);
    const lands = [0, 1, 2, 3].map(() => put(g, 0, 'Forest'));
    const foe = put(g, 1, 'Corrupt Court Official'); // 1/1
    const er = hand(g, 0, 'Earth Rumble');
    let castDone = false, castTargets = 0, spellSpecs = null, sawTriggerOnStack = false, sawBentInFightOpts = false, foeAliveWhenTriggerStacked = null;
    drive(g, g.priority(), d => {
      if (d.kind === 'priority' && d.player === 0 && !castDone) {
        const i = d.actions.findIndex(a => a.type === 'cast' && a.id === er.id);
        if (i >= 0) { castDone = true; return i; }
      }
      if (d.kind === 'priority' && g.stack.length) {
        const top = g.stack[g.stack.length - 1];
        if (top.kind === 'spell' && top.src === er && spellSpecs === null) spellSpecs = top.specs.length;
        if (top.kind === 'trigger' && top.src === er) { sawTriggerOnStack = true; foeAliveWhenTriggerStacked = foe.zone === 'bf' && foe.damage === 0; }
      }
      if (d.kind === 'choose' && d.target) {
        if (g.stack.length === 0 && er.zone !== 'gy') castTargets++;
        const bent = lands.find(l => l.earthbent);
        if (bent && d.options.some(o => o.obj === bent.id)) {
          sawBentInFightOpts = true;
          return [d.options.findIndex(o => o.obj === bent.id)];
        }
        return [0];
      }
      return undefined;
    });
    const bent = lands.find(l => l.earthbent);
    if (v >= 4) {
      check('v4: Earth Rumble casts untargeted, earthbends, stacks reflexive trigger offering the earthbent land, then fights',
        castTargets === 0 && spellSpecs === 0 && sawTriggerOnStack && foeAliveWhenTriggerStacked && sawBentInFightOpts && foe.zone === 'gy' && bent && bent.zone === 'bf' && bent.damage === 1,
        { castTargets, spellSpecs, sawTriggerOnStack, foeAliveWhenTriggerStacked, sawBentInFightOpts, foeZone: foe.zone, bent: bent && [bent.zone, bent.damage] });
    } else {
      check('v3: Earth Rumble keeps cast-time targets and cannot choose the earthbent land to fight',
        castTargets === 1 && spellSpecs === 2 && !sawTriggerOnStack && !sawBentInFightOpts && foe.zone === 'bf' && bent && bent.damage === 0,
        { castTargets, spellSpecs, sawTriggerOnStack, sawBentInFightOpts, foeZone: foe.zone, bent: bent && bent.damage });
    }
  }
  // 3. v4 reflexive trigger rechecks targets on resolution (making foe Hexproof in response prevents the fight).
  {
    const g = mkAv(4);
    const lands = [0, 1, 2, 3].map(() => put(g, 0, 'Forest'));
    const foe = put(g, 1, 'Frog-Squirrels'); // 2/2
    const er = hand(g, 0, 'Earth Rumble');
    let castDone = false, hexed = false;
    drive(g, g.priority(), d => {
      if (d.kind === 'priority' && d.player === 0 && !castDone) {
        const i = d.actions.findIndex(a => a.type === 'cast' && a.id === er.id);
        if (i >= 0) { castDone = true; return i; }
      }
      if (d.kind === 'priority' && !hexed && g.stack.some(s => s.kind === 'trigger' && s.src === er)) {
        hexed = true; g.grant(foe, ['Hexproof']);
      }
      if (d.kind === 'choose' && d.target) return [0];
      return undefined;
    });
    const bent = lands.find(l => l.earthbent);
    check('v4: Earth Rumble reflexive trigger rechecks targets and skips fight when foe gains Hexproof in response',
      hexed && foe.zone === 'bf' && foe.damage === 0 && bent && bent.zone === 'bf' && bent.damage === 0,
      { hexed, foe: [foe.zone, foe.damage], bent: bent && [bent.zone, bent.damage] });
  }
  // 4. v4: if no land is earthbent ("When you do"), no reflexive trigger fires.
  {
    const g = mkAv(4);
    g.players[0].pool.G = 4;
    put(g, 0, 'Badgermole'); // 4/4, no lands
    const foe = put(g, 1, 'Gilacorn'); // 1/1
    const er = hand(g, 0, 'Earth Rumble');
    let castDone = false, targetPrompts = 0, sawTrigger = false;
    drive(g, g.priority(), d => {
      if (d.kind === 'priority' && d.player === 0 && !castDone) {
        const i = d.actions.findIndex(a => a.type === 'cast' && a.id === er.id);
        if (i >= 0) { castDone = true; return i; }
      }
      if (d.kind === 'priority' && g.stack.some(s => s.kind === 'trigger' && s.src === er)) sawTrigger = true;
      if (d.kind === 'choose' && d.target) targetPrompts++;
      return undefined;
    });
    check('v4: Earth Rumble with no lands to earthbend does not trigger the reflexive fight',
      castDone && !sawTrigger && targetPrompts === 0 && foe.zone === 'bf' && foe.damage === 0,
      { castDone, sawTrigger, targetPrompts, foeZone: foe.zone });
  }
  // 5. v4 AI: casts Earth Rumble with no foe (just earthbends), fights killable foe with earthbent land, declines suicidal fight vs 4/4, holds with 0 lands.
  {
    const g1 = mkAv(4); for (let i = 0; i < 4; i++) put(g1, 0, 'Forest'); hand(g1, 0, 'Earth Rumble');
    drive(g1, g1.priority(), d => d.player === 0 ? AI.decide(g1, d) : -1);
    check('v4 AI: casts Earth Rumble with no opposing creature to earthbend 2', g1.mine(0, o => o.earthbent).length === 1);

    const g2 = mkAv(4); for (let i = 0; i < 4; i++) put(g2, 0, 'Forest'); const foe2 = put(g2, 1, 'Corrupt Court Official'); hand(g2, 0, 'Earth Rumble');
    drive(g2, g2.priority(), d => d.player === 0 ? AI.decide(g2, d) : -1);
    const bent2 = g2.mine(0, o => o.earthbent)[0];
    check('v4 AI: casts Earth Rumble with 0 creatures and fights killable foe using the earthbent land',
      foe2.zone === 'gy' && !!bent2 && bent2.damage === 1, { foe: foe2.zone, bent: bent2 && bent2.damage });

    const g3 = mkAv(4); for (let i = 0; i < 4; i++) put(g3, 0, 'Forest'); const big = put(g3, 1, 'Badgermole'); hand(g3, 0, 'Earth Rumble');
    drive(g3, g3.priority(), d => d.player === 0 ? AI.decide(g3, d) : -1);
    const bent3 = g3.mine(0, o => o.earthbent)[0];
    check('v4 AI: declines suicidal fight against 4/4 Badgermole and keeps its 2/2 earthbent land',
      big.zone === 'bf' && big.damage === 0 && !!bent3 && bent3.zone === 'bf' && bent3.damage === 0,
      { big: [big.zone, big.damage], bent: bent3 && [bent3.zone, bent3.damage] });

    const g4 = mkAv(4); g4.players[0].pool.G = 4; put(g4, 1, 'Gilacorn'); const er4 = hand(g4, 0, 'Earth Rumble');
    const acts4 = g4.legalActions(0);
    const pick4 = AI.decide(g4, { kind: 'priority', player: 0, actions: acts4, step: 'main1' });
    check('v4 AI: does not cast Earth Rumble with 0 lands', pick4 === -1 && er4.zone === 'hand', pick4);
  }
}
console.log(`v4 checks: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
