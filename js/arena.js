// MTG Arena starter decks: the five Color Challenge decks and the ten Foundations Starter Decks. 60 cards, 20 life.
(function (root) {
  'use strict';
  const S = root.MTG_SCRIPTS, MTG = root.MTG;
  const isC = (g, o) => g.isCreature(o);
  const crC = c => c.def.types.includes('Creature');
  const isSpellCard = c => c.def.types.includes('Instant') || c.def.types.includes('Sorcery');
  const T = {
    creature: { text: 'Choose target creature.', f: isC, ai: 'bad' },
    pump: { text: 'Choose target creature.', f: isC, ai: 'good' },
    mine: { text: 'Choose a creature you control.', f: (g, o, c) => isC(g, o) && o.controller === c.controller, ai: 'good' },
    foe: { text: 'Choose a creature an opponent controls.', f: (g, o, c) => isC(g, o) && o.controller !== c.controller, ai: 'bad' },
    any: { text: 'Choose any target.', any: true, ai: 'bad' },
    player: { text: 'Choose target player.', player: true, ai: 'oppPlayer' },
    opponent: { text: 'Choose target opponent.', player: true, opponent: true, ai: 'oppPlayer' },
    artifact: { text: 'Choose target artifact.', f: (g, o) => g.isT(o, 'Artifact'), ai: 'bad' },
    gyCreature: { text: 'Choose a creature card in your graveyard.', zone: 'gy', own: true, f: (g, o) => crC(o), ai: 'bestCard' },
  };
  const opt = s => ({ ...s, opt: true });
  // Triggers
  const etb = (run, x = {}) => ({ on: 'etb', when: (g, s, e) => e.obj === s, run, ...x });
  const enters = (f, run, x = {}) => ({ on: 'etb', when: (g, s, e) => e.controller === s.controller && f(g, e.obj, s), run, ...x });
  const othersEnter = (f, run, x = {}) => enters((g, o, s) => o !== s && isC(g, o) && (!f || f(g, o, s)), run, x);
  const attacks = (run, x = {}) => ({ on: 'attack', when: (g, s, e) => e.obj === s, run, ...x });
  const dies = (run, x = {}) => ({ on: 'dies', when: (g, s, e) => e.obj === s, run, ...x });
  const endStep = (run, x = {}) => ({ on: 'endStep', when: (g, s, e) => e.player === s.controller, run, ...x });
  const myCombat = (run, x = {}) => ({ on: 'beginCombat', when: (g, s, e) => e.player === s.controller, run, ...x });
  const onCast = (f, run, x = {}) => ({ on: 'cast', when: (g, s, e) => e.player === s.controller && f(g, e.card, e), run, ...x });
  const gainLife = (run, x = {}) => ({ on: 'gain', when: (g, s, e) => e.player === s.controller, run, ...x });
  const hitsPlayer = (run, x = {}) => ({ on: 'dmgPlayer', when: (g, s, e) => e.src === s && e.combat, run, ...x });
  const landfall = (run, x = {}) => ({ on: 'etb', when: (g, s, e) => e.controller === s.controller && e.viaLand, run, ...x });
  const noncreature = (g, card) => !crC(card);
  const instantSorcery = (g, card) => isSpellCard(card);
  const eatenAliveMana = MTG.parseCost('{3}{B}{B}');
  const canPayEatenAlive = (g, card, pid) => g.canPay(pid, g.spellCost(pid, card, { alt: eatenAliveMana }), g.payCtx(card));
  const prowess = onCast(noncreature, function* (g, c) { g.pump(c.src, 1, 1); }, { text: 'Prowess' });
  // Conditions
  const raid = (g, s) => g.players[s.controller].attackedWith > 0;
  const morbid = g => g.creatureDiedTurn === g.turnNo;
  const threshold = (g, pid) => g.players[pid].gy.length >= 7;
  const spellsInGy = (g, pid) => g.players[pid].gy.filter(isSpellCard).length;
  const power4 = (g, pid, but) => g.creatures(pid).some(o => o !== but && g.pow(o) >= 4);
  const self = (g, s, o) => o === s;
  const eq = (g, s, o) => g.attached(s) === o;
  const mineOther = f => (g, s, o) => o !== s && o.controller === s.controller && isC(g, o) && (!f || f(g, o, s));
  const mineAll = f => (g, s, o) => o.controller === s.controller && isC(g, o) && (!f || f(g, o, s));
  const costLess = (f, n) => (g, s, card, pid) => (f(g, card, s, pid) ? (typeof n === 'function' ? n(g, s, pid) : n) : 0);
  // AI timing
  const late = (g, s, pid) => (g.active === pid && g.phase === 'main2' ? 5 : (g.phase === 'end' && g.active !== pid ? 6 : 0));
  const combatPump = (g, s, pid) => (g.phase === 'blockers' && g.combat && g.combat.attackers.length ? 4 : 0);
  const preCombat = (g, s, pid) => (g.active === pid && g.phase === 'main1' ? 4 : 0);
  // Effects
  const pumpTeam = (g, pid, a, b, kw) => g.addTemp(g.creatures(pid), { pt: [a, b], kw });
  const exileUntil = function* (g, c) { const o = c.t[0]; if (o && c.src.zone === 'bf') { (c.src.linkExile = c.src.linkExile || []).push(o.id); g.exile(o); } };
  const fightTarget = (g, a, b) => { if (a && b && a.zone === 'bf' && b.zone === 'bf') g.dmg(a, b, Math.max(0, g.pow(a))); };
  const reanimate = (g, o, pid, opts = {}) => (o && o.zone === 'gy' ? g.enterBF(o, pid, opts) : null);
  const drawDiscard = function* (g, pid, n = 1) { g.draw(pid, n); yield* g.discard(pid, n); };
  // Counter: nothing better than a sorcery-speed cast for these. Each "named" card counts copies.
  const named = (g, pid, name) => g.mine(pid, o => o.name === name);
  const gyNamed = (g, pid, name) => g.players[pid].gy.filter(x => x.name === name).length;
  const dmgTo = (g, src, t, n) => { if (t) g.dmg(src, t, n); };

  // ---------- Keep the Peace (white) ----------
  Object.assign(S, {
    'Charmed Stray': { triggers: [etb(function* (g, c) { for (const o of named(g, c.controller, 'Charmed Stray')) if (o !== c.src) g.addCounter(o, '+1/+1'); })] },
    'Hallowed Priest': { triggers: [gainLife(function* (g, c) { g.addCounter(c.src, '+1/+1'); })] },
    'Impassioned Orator': { triggers: [othersEnter(null, function* (g, c) { g.gain(c.controller, 1); })] },
    'Moorland Inquisitor': { abilities: [{ mana: '{2}{W}', text: 'First strike until end of turn', *run(g, c) { g.grant(c.src, ['First strike']); }, ai: combatPump }] },
    'Leonin Warleader': { triggers: [attacks(function* (g, c) { g.token(c.controller, 'Cat Lifelink', 2, { tapped: true, attacking: true }); })] },
    'Spiritual Guardian': { triggers: [etb(function* (g, c) { g.gain(c.controller, 4); })] },
    'Angelic Guardian': { triggers: [{ on: 'attackAll', when: (g, s, e) => e.player === s.controller, *run(g, c) { g.addTemp(c.ev.attackers.map(id => g.obj(id)), { kw: ['Indestructible'] }); } }] },
    'Inspiring Commander': { triggers: [othersEnter((g, o) => g.pow(o) <= 2, function* (g, c) { g.gain(c.controller, 1); g.draw(c.controller); })] },
    'Goring Ceratops': { triggers: [attacks(function* (g, c) { g.addTemp(g.creatures(c.controller).filter(o => o !== c.src), { kw: ['Double strike'] }); })] },
    'Pacifism': { spell: { targets: [T.foe] }, statics: [{ f: eq, kw: ['CantAttack', 'CantBlock'] }] },
    'Angelic Reward': { spell: { targets: [T.mine] }, statics: [{ f: eq, pt: [3, 3], kw: ['Flying'] }] },
    'Tactical Advantage': { spell: { ai: (g, pid) => (g.phase === 'blockers' && g.combat && g.creatures(pid).some(o => g.blocking(o) || (g.attackEntry(o) || {}).blocked) ? 5 : -1), targets: [{ text: 'Choose a blocking or blocked creature you control.', f: (g, o, c) => isC(g, o) && o.controller === c.controller && (g.blocking(o) || !!(g.attackEntry(o) || {}).blocked), ai: 'good' }], *run(g, c) { g.pump(c.t[0], 2, 2); } } },
    'Confront the Assault': { castIf: (g, card, pid) => !!g.combat && g.combat.attackers.some(e => (e.defender ?? g.opp(g.active)) === pid), spell: { ai: (g, pid) => (g.combat && g.active !== pid ? 6 : -1), *run(g, c) { g.token(c.controller, 'Spirit', 3); } } },
    'Bond of Discipline': { spell: { ai: (g, pid) => (g.active === pid && g.phase === 'main1' && g.oppCreatures(pid).length >= 2 ? 7 : -1), *run(g, c) { for (const o of g.oppCreatures(c.controller)) g.tap(o); g.addTemp(g.creatures(c.controller), { kw: ['Lifelink'] }); } } },
  });

  // ---------- Aerial Domination (blue) ----------
  Object.assign(S, {
    'Wall of Runes': { triggers: [etb(function* (g, c) { yield* g.scry(c.controller, 1); })] },
    'Waterkin Shaman': { triggers: [enters((g, o) => isC(g, o) && g.has(o, 'Flying'), function* (g, c) { g.pump(c.src, 1, 1); })] },
    'Cloudkin Seer': { triggers: [etb(function* (g, c) { g.draw(c.controller); })] },
    'Warden of Evos Isle': { costMod: costLess((g, card) => crC(card) && card.def.kw.includes('Flying'), 1) },
    'Octoprophet': { triggers: [etb(function* (g, c) { yield* g.scry(c.controller, 2); })] },
    'Soulblade Djinn': { triggers: [onCast(noncreature, function* (g, c) { pumpTeam(g, c.controller, 1, 1); })] },
    'Windstorm Drake': { statics: [{ f: mineOther((g, o) => g.has(o, 'Flying')), pt: [1, 0] }] },
    'Frilled Sea Serpent': { abilities: [{ mana: '{5}{U}{U}', text: "Can't be blocked this turn", *run(g, c) { g.grant(c.src, ['Unblockable']); }, ai: preCombat }] },
    'Riddlemaster Sphinx': { triggers: [etb(function* (g, c) { if (c.t[0]) g.bounce(c.t[0]); }, { targets: [opt(T.foe)] })] },
    'Windreader Sphinx': { triggers: [{ on: 'attack', when: (g, s, e) => g.has(e.obj, 'Flying'), *run(g, c) { if (yield* g.may(c.controller, 'Windreader Sphinx: draw a card?', { ai: 'yes' })) g.draw(c.controller); } }] },
    'Waterknot': { spell: { targets: [T.foe] }, keepTapped: (g, s, o) => g.attached(s) === o, triggers: [etb(function* (g, c) { const t = g.attached(c.src); if (t) g.tap(t); })] },
    'Unsummon': { spell: { targets: [T.creature], *run(g, c) { g.bounce(c.t[0]); } } },
    'Glint': { spell: { ai: 'protect', targets: [T.mine], *run(g, c) { g.pump(c.t[0], 0, 3, ['Hexproof']); } } },
    'Winged Words': { selfReduce: (g, card, pid) => (g.creatures(pid).some(o => g.has(o, 'Flying')) ? 1 : 0), spell: { ai: 'draw', *run(g, c) { g.draw(c.controller, 2); } } },
    'Sleep': { spell: { targets: [{ ...T.opponent, text: 'Tap all creatures of which player?' }], ai: (g, pid) => (g.active === pid && g.phase === 'main1' && g.oppCreatures(pid).length >= 2 ? 7 : -1), *run(g, c) { const p = c.t[0]; if (!p) return; for (const o of g.creatures(p.id)) { g.tap(o); o.counters.stun = Math.max(1, o.counters.stun || 0); } g.touch(); } } },
    'Overflowing Insight': { spell: { ai: 'draw', targets: [{ ...T.player, ai: 'selfPlayer' }], *run(g, c) { if (c.t[0]) g.draw(c.t[0].id, 7); } } },
  });

  // ---------- Cold-Blooded Killers (black) ----------
  Object.assign(S, {
    'Sanitarium Skeleton': { abilities: [{ zone: 'gy', mana: '{2}{B}', text: 'Return this card to your hand', *run(g, c) { if (c.src.zone === 'gy') g.move(c.src, 'hand'); }, ai: late }] },
    'Malakir Cullblade': { triggers: [{ on: 'dies', when: (g, s, e) => e.lki.controller !== s.controller, *run(g, c) { g.addCounter(c.src, '+1/+1'); } }] },
    'Vampire Opportunist': { abilities: [{ mana: '{6}{B}', text: 'Each opponent loses 2, you gain 2', *run(g, c) { for (const q of g.opps(c.controller)) g.lose(q, 2); g.gain(c.controller, 2); }, ai: late }] },
    'Mardu Outrider': { spell: { addCost: { discard: 1 } } },
    'Savage Gorger': { triggers: [endStep(function* (g, c) { g.addCounter(c.src, '+1/+1'); }, { ifNow: (g, s) => g.opps(s.controller).some(q => g.players[q].lostLifeTurn === g.turnNo), intervening: true })] },
    'Skeleton Archer': { triggers: [etb(function* (g, c) { dmgTo(g, c.src, c.t[0], 1); }, { targets: [T.any] })] },
    'Sengir Vampire': { triggers: [{ on: 'dmgObj', when(g, s, e) {
      if (e.src === s) {
        (e.obj.sengirHits ||= new Map()).set(s.id, { turn: g.turnNo, victimZcc: e.obj.zcc, sourceZcc: s.zcc });
      }
      return false; // Tracking damage is part of the dies condition, not a separate trigger.
    } }, { on: 'dies', when(g, s, e) {
      const hit = e.obj.sengirHits?.get(s.id);
      const sourceZcc = s.zone === 'bf' ? s.zcc : s.zcc - 1;
      return hit?.turn === g.turnNo && hit.victimZcc === e.obj.zcc - 1 && hit.sourceZcc === sourceZcc;
    }, ifNow(g, s, e, c) {
      c.sourceZcc = e.obj.sengirHits.get(s.id).sourceZcc;
      return true;
    }, *run(g, c) {
      if (c.src.zone === 'bf' && c.src.zcc === c.sourceZcc) g.addCounter(c.src, '+1/+1');
    } }] },
    'Soulhunter Rakshasa': { kw: ['CantBlock'], triggers: [etb(function* (g, c) { const p = c.t[0]; if (p) g.dmg(c.src, p, g.controlsSubLand(c.controller, 'Swamp')); }, { ifNow: (g, s) => s.castInfo && s.castInfo.from === 'hand', targets: [T.opponent] })] },
    'Nightmare': { cda: (g, o) => { const n = g.controlsSubLand(o.controller, 'Swamp'); return [n, n]; } },
    'Demon of Loathing': { triggers: [hitsPlayer(function* (g, c) { yield* g.sacChoose(c.ev.player, o => isC(g, o), 1, 'Sacrifice a creature (Demon of Loathing).'); })] },
    'Eternal Thirst': { spell: { targets: [T.mine] }, statics: [{ f: eq, kw: ['Lifelink'] }], triggers: [{ on: 'dies', when: (g, s, e) => !!g.attached(s) && e.lki.controller !== s.controller, *run(g, c) { const t = g.attached(c.src); if (t) g.addCounter(t, '+1/+1'); } }] },
    'Compound Fracture': { spell: { targets: [T.creature], *run(g, c) { const n = 1 + gyNamed(g, c.controller, 'Compound Fracture'); if (c.t[0]) g.pump(c.t[0], -n, -n); } } },
    'Cruel Cut': { spell: { targets: [{ text: 'Destroy target creature with power 2 or less.', f: (g, o) => isC(g, o) && g.pow(o) <= 2, ai: 'bad' }], *run(g, c) { g.destroy(c.t[0]); } } },
    'Unlikely Aid': { spell: { ai: 'protect', targets: [T.mine], *run(g, c) { g.pump(c.t[0], 2, 0, ['Indestructible']); } } },
    'Murder': { spell: { targets: [T.creature], *run(g, c) { g.destroy(c.t[0]); } } },
    'Bad Deal': { spell: { ai: (g, pid) => (g.players[pid].life > 6 && g.active === pid ? 6 : -1), *run(g, c) { g.draw(c.controller, 2); for (const q of g.opps(c.controller)) yield* g.discard(q, 2); for (const q of g.apnap()) g.lose(q, 2); } } },
  });

  // ---------- Goblins Everywhere! (red) ----------
  const goblin = (g, o) => g.hasSub(o, 'Goblin');
  Object.assign(S, {
    'Tin Street Cadet': { triggers: [{ on: 'block', when: (g, s, e) => e.attacker === s && s.cadetTurn !== g.turnNo + ':' + g.phase, ifNow: (g, s) => { s.cadetTurn = g.turnNo + ':' + g.phase; return true; }, *run(g, c) { g.token(c.controller, 'Goblin'); } }] },
    'Goblin Tunneler': { abilities: [{ tap: true, text: 'Power 2 or less: unblockable this turn', targets: [{ text: 'Choose a creature with power 2 or less.', f: (g, o) => isC(g, o) && g.pow(o) <= 2, ai: 'good' }], *run(g, c) { g.grant(c.t[0], ['Unblockable']); }, ai: preCombat }] },
    'Molten Ravager': { abilities: [{ mana: '{R}', text: '+1/+0', *run(g, c) { g.pump(c.src, 1, 0); }, ai: combatPump }] },
    'Goblin Gang Leader': { triggers: [etb(function* (g, c) { g.token(c.controller, 'Goblin', 2); })] },
    'Goblin Trashmaster': { statics: [{ f: mineOther(goblin), pt: [1, 1] }], abilities: [{ sacFilter: (g, x) => goblin(g, x) && isC(g, x), text: 'Sacrifice a Goblin: destroy an artifact', targets: [T.artifact], *run(g, c) { g.destroy(c.t[0]); }, ai: (g, s, pid) => (g.perms(o => o.controller !== pid && g.isT(o, 'Artifact')).length ? 3 : 0) }] },
    'Ogre Battledriver': { triggers: [othersEnter(null, function* (g, c) { g.pump(c.ev.obj, 2, 0, ['Haste']); })] },
    'Immortal Phoenix': { triggers: [dies(function* (g, c) { if (c.src.zone === 'gy') g.move(c.src, 'hand'); })] },
    'Siege Dragon': { triggers: [etb(function* (g, c) { g.destroyAll(o => o.controller !== c.controller && g.hasSub(o, 'Wall')); }), attacks(function* (g, c) { const d = (g.attackEntry(c.src) || {}).defender ?? g.opp(c.controller); g.batch(() => { for (const o of g.creatures(d)) if (!g.has(o, 'Flying')) g.dmg(c.src, o, 2); }); }, { ifNow: (g, s, e) => !g.mine(e.defender ?? g.opp(s.controller), o => g.hasSub(o, 'Wall')).length, intervening: true })] },
    'Raid Bombardment': { triggers: [{ on: 'attack', when: (g, s, e) => e.player === s.controller && g.pow(e.obj) <= 2, *run(g, c) { const d = c.ev.defender ?? g.opp(c.controller); if (!g.players[d].out) g.dmg(c.src, g.players[d], 1); } }] },
    'Shock': { spell: { targets: [T.any], *run(g, c) { dmgTo(g, c.src, c.t[0], 2); } } },
    'Storm Strike': { spell: { targets: [T.pump], ai: 'protect', *run(g, c) { g.pump(c.t[0], 1, 0, ['First strike']); yield* g.scry(c.controller, 1); } } },
    'Burn Bright': { spell: { ai: (g, pid) => (g.active === pid && g.phase === 'blockers' && g.combat && g.combat.attackers.length >= 2 ? 6 : -1), *run(g, c) { pumpTeam(g, c.controller, 2, 0); } } },
    'Inescapable Blaze': { cantCounter: true, spell: { targets: [T.any], *run(g, c) { dmgTo(g, c.src, c.t[0], 6); } } },
    'Goblin Gathering': { spell: { ai: 'token', *run(g, c) { g.token(c.controller, 'Goblin', 2 + gyNamed(g, c.controller, 'Goblin Gathering')); } } },
  });

  // ---------- Large and in Charge (green) ----------
  Object.assign(S, {
    'Jungle Delver': { abilities: [{ mana: '{3}{G}', text: '+1/+1 counter', *run(g, c) { g.addCounter(c.src, '+1/+1'); }, ai: late }] },
    'Baloth Packhunter': { triggers: [etb(function* (g, c) { for (const o of named(g, c.controller, 'Baloth Packhunter')) if (o !== c.src) g.addCounter(o, '+1/+1', 2); })] },
    'Prized Unicorn': { lure: true },
    'World Shaper': { triggers: [attacks(function* (g, c) { if (yield* g.may(c.controller, 'World Shaper: mill three cards?', { ai: 'yes' })) yield* g.mill(c.controller, 3); }), dies(function* (g, c) { const lands = g.players[c.controller].gy.filter(x => x.def.types.includes('Land')); for (const x of lands) yield* g.enterBF(x, c.controller, { tapped: true }); })] },
    'Affectionate Indrik': { triggers: [etb(function* (g, c) { if (c.t[0] && (yield* g.may(c.controller, 'Affectionate Indrik: fight that creature?', { ai: 'yes' }))) g.fight(c.src, c.t[0]); }, { targets: [opt(T.foe)] })] },
    'Rampaging Brontodon': { triggers: [attacks(function* (g, c) { const n = g.count(c.controller, o => g.isT(o, 'Land')); g.pump(c.src, n, n); })] },
    'Epic Proportions': { spell: { targets: [T.mine] }, statics: [{ f: eq, pt: [5, 5], kw: ['Trample'] }] },
    'Stony Strength': { spell: { targets: [T.mine], ai: 'protect', *run(g, c) { const o = c.t[0]; if (o) { g.addCounter(o, '+1/+1'); g.untap(o); } } } },
    'Rabid Bite': { spell: { ai: 'bite', targets: [T.mine, T.foe], *run(g, c) { fightTarget(g, c.t[0], c.t[1]); } } },
  });

  // ---------- Arcane Aerialists (white-blue) ----------
  Object.assign(S, {
    'Cloudblazer': { triggers: [etb(function* (g, c) { g.gain(c.controller, 2); g.draw(c.controller, 2); })] },
    // An opponent picks a pile; the computer gives you the smaller one.
    'Curator of Destinies': { cantCounter: true, triggers: [etb(function* (g, c) {
      const pid = c.controller, p = g.players[pid];
      if (p.physical) {
        if (!(g.cfg.v >= 5)) { g.tell(pid, 'Look at your top five cards and split them into two piles.'); return; }
        const n = Math.min(5, p.physLib, p.hand.length); if (n <= 0) return;
        const up = [...new Set(yield* g.pickCards(pid, p.hand, `Curator of Destinies: look at the top ${n} cards of your physical library and separate them into a face-up pile and a face-down pile. Select the face-up cards (0 to ${n}).`, 0, n))];
        const downCount = n - up.length;
        const opp = yield* g.chooseOpp(pid, 'Which opponent picks the pile?', 'oppStrong');
        const a = yield* g.choose(opp, `Curator of Destinies: which pile does ${p.name} get? (face up: ${up.map(x => x.name).join(', ') || 'nothing'}; face down: ${downCount} card${downCount === 1 ? '' : 's'})`, [{ label: `Face-up pile (${up.length})` }, { label: `Face-down pile (${downCount})` }], 1, 1, { force: true, ai: up.length <= downCount ? 'first' : 'second' });
        const keepCount = a[0] === 1 ? downCount : up.length;
        if (a[0] === 1) {
          for (const x of up) g.move(x, 'gy', { fromLib: true });
          p.physLib = Math.max(0, p.physLib - downCount); p.physHand += downCount;
          g.tell(pid, `${g.players[opp].name} chose the face-down pile: put those ${downCount} card${downCount === 1 ? '' : 's'} into your hand and the face-up pile into your graveyard.`);
        } else {
          p.physLib = Math.max(0, p.physLib - up.length); p.physHand += up.length;
          if (downCount > 0) {
            const pool = p.hand.filter(x => !up.includes(x));
            const mill = yield* g.pickCards(pid, pool, `Curator of Destinies: ${g.players[opp].name} chose the face-up pile. Which ${downCount} face-down card${downCount === 1 ? '' : 's'} go to your graveyard?`, downCount, downCount);
            for (const x of mill) g.move(x, 'gy', { fromLib: true });
          }
          g.tell(pid, `${g.players[opp].name} chose the face-up pile: put those ${up.length} card${up.length === 1 ? '' : 's'} into your hand and the face-down pile into your graveyard.`);
        }
        g.touch();
        g.say(`${p.name} puts ${keepCount} card${keepCount === 1 ? '' : 's'} into hand and the rest into the graveyard.`);
        return;
      }
      const top = p.lib.slice(0, 5); if (!top.length) return;
      const up = yield* g.pickCards(pid, top, 'Curator of Destinies: pick the cards for the face-up pile. The rest go face down.', 0, top.length, { ai: 'best' });
      const down = top.filter(x => !up.includes(x));
      const opp = yield* g.chooseOpp(pid, 'Which opponent picks the pile?', 'oppStrong');
      const a = yield* g.choose(opp, `Curator of Destinies: which pile does ${p.name} get? (face up: ${up.map(x => x.name).join(', ') || 'nothing'}; face down: ${down.length} card${down.length === 1 ? '' : 's'})`, [{ label: `Face-up pile (${up.length})` }, { label: `Face-down pile (${down.length})` }], 1, 1, { force: true, ai: up.length <= down.length ? 'first' : 'second' });
      const keep = a[0] === 1 ? down : up;
      for (const x of top) g.move(x, keep.includes(x) ? 'hand' : 'gy', { fromLib: true });
      g.say(`${p.name} puts ${keep.length} card${keep.length === 1 ? '' : 's'} into hand and the rest into the graveyard.`);
    })] },
    'Empyrean Eagle': { statics: [{ f: mineOther((g, o) => g.has(o, 'Flying')), pt: [1, 1] }] },
    'Fog Bank': { preventCombatToSelf: true, preventCombatBySelf: true },
    'High Fae Trickster': { flashFor: () => true },
    'Spectral Sailor': { abilities: [{ mana: '{3}{U}', text: 'Draw a card', *run(g, c) { g.draw(c.controller); }, ai: late }] },
    'Faebloom Trick': { spell: { ai: (g, pid) => (g.active !== pid && g.phase === 'attackers' ? 6 : g.phase === 'end' && g.active !== pid ? 4 : -1), *run(g, c) { g.token(c.controller, 'Faerie', 2); const d = { controller: c.controller, src: c.src, t: [] }; if (yield* g.chooseTargets([T.foe], d)) { if (d.t[0]) g.tap(d.t[0]); } } } },
    'Chart a Course': { spell: { ai: 'draw', *run(g, c) { g.draw(c.controller, 2); if (!(g.players[c.controller].attackedWith > 0)) yield* g.discard(c.controller, 1); } } },
    'Goldvein Pick': { statics: [{ f: eq, pt: [1, 1] }], triggers: [{ on: 'dmgPlayer', when: (g, s, e) => e.combat && e.src === g.attached(s), *run(g, c) { g.token(c.controller, 'Treasure'); } }] },
    'Stasis Snare': { triggers: [etb(exileUntil, { targets: [T.foe] })] },
  });

  // ---------- Graveyard Gifts (blue-black) ----------
  const harvestTok = (g, pid) => g.mine(pid, o => o.token && o.harvested);
  Object.assign(S, {
    'Abyssal Harvester': { abilities: [{ tap: true, text: 'Copy a creature that died this turn', targets: [{ text: 'Choose a creature card put into a graveyard this turn.', zone: 'gy', f: (g, o) => crC(o) && o.movedTurn === g.turnNo, ai: 'bestCard' }], *run(g, c) {
      const card = c.t[0]; if (!card || card.zone !== 'gy') return;
      g.exile(card);
      const old = harvestTok(g, c.controller);
      const t = g.newObj(card.name, c.controller, { token: true }); t.harvested = true; g.enterCore(t, c.controller);
      g.say(`${g.players[c.controller].name} creates a token copy of ${card.name}.`, 'token');
      for (const o of old) g.exile(o);
    }, ai: (g, s, pid) => (g.players.some(p => p.gy.some(x => crC(x) && x.movedTurn === g.turnNo)) ? 6 : 0) }] },
    'Arbiter of Woe': { spell: { addCost: {
      can: (g, card, pid, cost, ctx) => g.cfg.v >= 4 ? g.canPayWithChoice(pid, cost || g.spellCost(pid, card, {}), ctx || g.payCtx(card), g.creatures(pid), 1) : g.creatures(pid).length > 0,
      *fn(g, c) {
        if (g.cfg.v >= 4) return yield* g.planSacCost(c, o => isC(g, o), 1, 'Sacrifice a creature to cast Arbiter of Woe.');
        const pick = yield* g.sacChoose(c.controller, o => isC(g, o), 1, 'Sacrifice a creature to cast Arbiter of Woe.'); return pick.length > 0;
      }
    } }, triggers: [etb(function* (g, c) { for (const q of g.opps(c.controller)) { yield* g.discard(q, 1); g.lose(q, 2); } g.draw(c.controller); g.gain(c.controller, 2); })] },
    'Arcanis the Omnipotent': { abilities: [{ tap: true, text: 'Draw three cards', *run(g, c) { g.draw(c.controller, 3); }, ai: () => 7 }, { mana: '{2}{U}{U}', text: 'Return Arcanis to hand', *run(g, c) { g.bounce(c.src); }, ai: () => 0 }] },
    'Billowing Shriekmass': { statics: [{ f: self, cond: (g, s) => threshold(g, s.controller), pt: [2, 1] }], triggers: [etb(function* (g, c) { yield* g.mill(c.controller, 3); })] },
    'Brineborn Cutthroat': { triggers: [onCast(() => true, function* (g, c) { g.addCounter(c.src, '+1/+1'); }, { when: (g, s, e) => e.player === s.controller && g.active !== s.controller })] },
    'Crow of Dark Tidings': { triggers: [etb(function* (g, c) { yield* g.mill(c.controller, 2); }), dies(function* (g, c) { yield* g.mill(c.controller, 2); })] },
    'Dreadwing Scavenger': { statics: [{ f: self, cond: (g, s) => threshold(g, s.controller), pt: [1, 1], kw: ['Deathtouch'] }], triggers: [etb(function* (g, c) { yield* drawDiscard(g, c.controller); }), attacks(function* (g, c) { yield* drawDiscard(g, c.controller); })] },
    'Gleaming Barrier': { triggers: [dies(function* (g, c) { g.token(c.controller, 'Treasure'); })] },
    'Kiora, the Rising Tide': { triggers: [etb(function* (g, c) { yield* drawDiscard(g, c.controller, 2); }), attacks(function* (g, c) { if (yield* g.may(c.controller, 'Kiora: create Scion of the Deep, an 8/8 Octopus?', { ai: 'yes' })) g.token(c.controller, 'Scion of the Deep'); }, { ifNow: (g, s) => threshold(g, s.controller), intervening: true })] },
    'Bake into a Pie': { spell: { targets: [T.creature], *run(g, c) { g.destroy(c.t[0]); g.token(c.controller, 'Food'); } } },
    'Essence Scatter': { spell: { ai: 'counter', targets: [{ spell: true, text: 'Counter which creature spell?', f: (g, o) => crC(o), ai: 'bad' }], *run(g, c) { const it = c.t[0] && g.stackItemOf(c.t[0]); if (it) g.counterItem(it); } } },
    'Opt': { spell: { ai: 'drawInstant', *run(g, c) { yield* g.scry(c.controller, 1); g.draw(c.controller); } } },
    'Stab': { spell: { targets: [T.creature], *run(g, c) { g.pump(c.t[0], -2, -2); } } },
    'Inspiration from Beyond': { spell: { ai: 'draw', *run(g, c) { yield* g.mill(c.controller, 3); const list = g.players[c.controller].gy.filter(isSpellCard); const pick = yield* g.pickCards(c.controller, list, 'Return an instant or sorcery card to your hand.', list.length ? 1 : 0, 1, { ai: 'best' }); if (pick[0]) g.move(pick[0], 'hand'); } } },
    'Rise of the Dark Realms': { spell: { ai: (g, pid) => (g.players.reduce((n, p) => n + p.gy.filter(crC).length, 0) >= 4 ? 10 : -1), *run(g, c) { for (const p of g.live()) for (const x of p.gy.filter(crC)) yield* g.enterBF(x, c.controller); } } },
    'Zombify': { spell: { targets: [T.gyCreature], ai: (g, pid) => (g.players[pid].gy.some(crC) ? 6 : -1), *run(g, c) { yield* reanimate(g, c.t[0], c.controller) || []; } } },
  });

  // ---------- Reckless Raid (black-red) ----------
  const maySacOther = function* (g, c, prompt) {
    const list = g.mine(c.controller, o => isC(g, o) && o !== c.src); if (!list.length) return false;
    const pick = yield* g.chooseObjs(c.controller, list, prompt, 0, 1, { ai: 'sacrifice' });
    if (!pick[0]) return false; g.sacrifice(pick[0]); return true;
  };
  Object.assign(S, {
    'Alesha, Who Laughs at Fate': { triggers: [attacks(function* (g, c) { g.addCounter(c.src, '+1/+1'); }), endStep(function* (g, c) { const o = c.t[0]; if (o) yield* reanimate(g, o, c.controller) || []; }, { ifNow: raid, intervening: true, targets: [{ ...T.gyCreature, text: 'Return a creature card with mana value up to Alesha\'s power.', f: (g, o, c) => crC(o) && o.def.cmc <= g.pow(c.src) }] })] },
    'Battlesong Berserker': { triggers: [{ on: 'attackAll', when: (g, s, e) => e.player === s.controller, targets: [T.mine], *run(g, c) { g.pump(c.t[0], 1, 0, ['Menace']); } }] },
    'Goblin Boarders': { selfCounters: (g, o) => (g.players[o.controller].attackedWith > 0 ? 1 : 0) },
    'High-Society Hunter': { triggers: [attacks(function* (g, c) { if (yield* maySacOther(g, c, 'High-Society Hunter: sacrifice another creature for a +1/+1 counter?')) g.addCounter(c.src, '+1/+1'); }), { on: 'dies', when: (g, s, e) => e.obj !== s && !e.lki.token, *run(g, c) { g.draw(c.controller); } }] },
    'Infestation Sage': { triggers: [dies(function* (g, c) { g.token(c.controller, 'Insect'); })] },
    'Massacre Wurm': { triggers: [etb(function* (g, c) { g.addTemp(g.oppCreatures(c.controller), { pt: [-2, -2] }); }), { on: 'dies', when: (g, s, e) => e.lki.controller !== s.controller, *run(g, c) { if (!g.players[c.ev.lki.controller].out) g.lose(c.ev.lki.controller, 2); } }] },
    'Perforating Artist': { triggers: [endStep(function* (g, c) {
      for (const q of g.opps(c.controller)) {
        const perms = g.mine(q, o => !g.isT(o, 'Land')), hand = g.handSize(q);
        const opts = [...(perms.length ? [{ label: 'Sacrifice a nonland permanent', k: 's' }] : []), ...(hand ? [{ label: 'Discard a card', k: 'd' }] : []), { label: 'Lose 3 life', k: 'l' }];
        const a = yield* g.choose(q, 'Perforating Artist: choose one.', opts, 1, 1, { force: true, ai: g.players[q].life <= 6 ? 'first' : (hand > 2 ? 'first' : 'first') });
        const k = opts[a[0] || 0].k;
        if (k === 's') yield* g.sacChoose(q, o => !g.isT(o, 'Land'), 1, 'Sacrifice a nonland permanent.');
        else if (k === 'd') yield* g.discard(q, 1); else g.lose(q, 3);
      }
    }, { ifNow: raid, intervening: true })] },
    'Searslicer Goblin': { triggers: [endStep(function* (g, c) { g.token(c.controller, 'Goblin'); }, { ifNow: raid, intervening: true })] },
    'Slumbering Cerberus': { keepTapped: (g, s, o) => o === s, triggers: [{ on: 'endStep', when: () => true, *run(g, c) { g.untap(c.src); }, ifNow: (g, s) => morbid(g) && s.tapped, ifRes: morbid }] },
    'Strongbox Raider': { triggers: [etb(function* (g, c) { const cards = yield* g.exileTop(c.controller, 2); if (!cards.length) return; const pick = yield* g.pickCards(c.controller, cards, 'Strongbox Raider: choose a card you may play until the end of your next turn.', 1, 1, { ai: 'best' }); if (pick[0]) g.allowPlay(pick[0], c.controller, g.nextOwnTurn(c.controller)); }, { ifNow: raid, intervening: true })] },
    'Vampire Gourmand': { triggers: [attacks(function* (g, c) { if (yield* maySacOther(g, c, 'Vampire Gourmand: sacrifice another creature to draw and be unblockable?')) { g.draw(c.controller); g.grant(c.src, ['Unblockable']); } })] },
    'Burst Lightning': { spell: { targets: [T.any], *run(g, c) { dmgTo(g, c.src, c.t[0], c.kicked ? 4 : 2); } } },
    'Fake Your Own Death': { spell: { ai: 'protect', targets: [T.mine], *run(g, c) { const o = c.t[0]; if (!o) return; g.pump(o, 2, 0); const pid = c.controller; o.onDie = { turn: g.turnNo, pid, text: 'Fake Your Own Death', *run(gg, x) { if (x.zone === 'gy') yield* gg.enterBF(x, x.owner, { tapped: true }); gg.token(pid, 'Treasure'); } }; } } },
    "Hero's Downfall": { spell: { targets: [T.creature], *run(g, c) { g.destroy(c.t[0]); } } },
  });

  // ---------- Path of Power (red-green) ----------
  Object.assign(S, {
    'Ashroot Animist': { triggers: [attacks(function* (g, c) { const o = c.t[0]; if (o) { const n = g.pow(c.src); g.pump(o, n, n, ['Trample']); } }, { targets: [{ ...T.mine, text: 'Another creature you control gets +X/+X and trample.', f: (g, o, c) => isC(g, o) && o.controller === c.controller && o !== c.src }] })] },
    'Axgard Cavalry': { abilities: [{ tap: true, text: 'Target creature gains haste', targets: [{ ...T.mine, f: (g, o, c) => isC(g, o) && o.controller === c.controller && o.sick }], *run(g, c) { g.grant(c.t[0], ['Haste']); }, ai: preCombat }] },
    'Beast-Kin Ranger': { triggers: [othersEnter(null, function* (g, c) { g.pump(c.src, 1, 0); })] },
    'Courageous Goblin': { triggers: [attacks(function* (g, c) { g.pump(c.src, 1, 0, ['Menace']); }, { ifNow: (g, s) => power4(g, s.controller) })] },
    'Eager Trufflesnout': { triggers: [hitsPlayer(function* (g, c) { g.token(c.controller, 'Food'); })] },
    'Giant Cindermaw': { noLifeGain: true },
    'Halana and Alena, Partners': { triggers: [myCombat(function* (g, c) { const o = c.t[0]; if (o) { g.addCounter(o, '+1/+1', Math.max(0, g.pow(c.src))); g.grant(o, ['Haste']); } }, { targets: [{ ...T.mine, text: 'Put counters on another creature you control.', f: (g, o, c) => isC(g, o) && o.controller === c.controller && o !== c.src }] })] },
    'Mild-Mannered Librarian': { abilities: [{ mana: '{3}{G}', text: 'Become a Werewolf: two counters, draw', cond: (g, s) => !s.librarianUsed, *preRun(g, c) { c.src.librarianUsed = true; }, *run(g, c) { g.addCounter(c.src, '+1/+1', 2); g.draw(c.controller); }, ai: late }] },
    'Nessian Hornbeetle': { triggers: [myCombat(function* (g, c) { g.addCounter(c.src, '+1/+1'); }, { ifNow: (g, s) => power4(g, s.controller, s), intervening: true })] },
    'Ruby, Daring Tracker': { triggers: [attacks(function* (g, c) { g.pump(c.src, 2, 2); }, { ifNow: (g, s) => power4(g, s.controller) })] },
    'Spinner of Souls': { triggers: [{ on: 'dies', when: (g, s, e) => e.obj !== s && e.lki.controller === s.controller && !e.lki.token, *run(g, c) {
      const pid = c.controller, p = g.players[pid];
      if (p.physical) {
        if (!(g.cfg.v >= 5) || p.physLib <= 0 || !(yield* g.may(pid, 'Spinner of Souls: reveal until a creature card?', { ai: 'yes' }))) return;
        const pick = yield* g.pickCards(pid, p.hand.filter(crC), 'Spinner of Souls: reveal cards from the top of your physical library until a creature card. Which creature card did you put into your hand? Pick none if there were none.', 0, 1);
        g.tell(pid, 'Put the other revealed cards on the bottom of your library in a random order.');
        if (pick[0]) { p.physLib = Math.max(0, p.physLib - 1); p.physHand++; g.touch(); g.say(`${p.name} reveals ${pick[0].name} and puts it into hand.`); }
        return;
      }
      if (!(yield* g.may(pid, 'Spinner of Souls: reveal until a creature card?', { ai: 'yes' }))) return;
      const i = p.lib.findIndex(crC); if (i < 0) return;
      const rest = p.lib.splice(0, i), card = p.lib.shift();
      card.zone = 'hand'; p.hand.push(card); p.lib.push(...g.shuffle(rest)); g.touch();
      g.say(`${p.name} reveals ${card.name} and puts it into hand.`);
    } }] },
    'Vizier of the Menagerie': { topCast: (g, top) => crC(top) },
    'Bulk Up': { spell: { ai: (g, pid) => (g.active === pid && g.phase === 'blockers' && g.combat && g.combat.attackers.some(e => !e.blocked) ? 6 : -1), targets: [T.pump], *run(g, c) { const o = c.t[0]; if (o) g.pump(o, Math.max(0, g.pow(o)), 0); } } },
    'Scorching Dragonfire': { spell: { targets: [T.creature], *run(g, c) { const o = c.t[0]; if (o) { o.exileIfDiesTurn = g.turnNo; g.dmg(c.src, o, 3); } } } },
    'Snakeskin Veil': { spell: { ai: 'protect', targets: [T.mine], *run(g, c) { const o = c.t[0]; if (o) { g.addCounter(o, '+1/+1'); g.grant(o, ['Hexproof']); } } } },
    'Bushwhack': { spell: { modes: [{ text: 'Search for a basic land card', *run(g, c) { yield* g.search(c.controller, x => x.def.supers.includes('Basic') && x.def.types.includes('Land'), 'Choose a basic land card.'); } }, { text: 'Your creature fights one you don\'t control', targets: [T.mine, T.foe], *run(g, c) { const [a, b] = c.t.filter(Boolean); if (a && b) g.fight(a, b); } }] } },
    'Felling Blow': { spell: { ai: 'bite', targets: [T.mine, T.foe], *run(g, c) { const a = c.t[0]; if (a) g.addCounter(a, '+1/+1'); fightTarget(g, a, c.t[1]); } } },
  });

  // ---------- Cat Attack (green-white) ----------
  const cat = (g, o) => g.hasSub(o, 'Cat');
  Object.assign(S, {
    'Arahbo, the First Fang': { statics: [{ f: mineOther(cat), pt: [1, 1] }], triggers: [enters((g, o, s) => o === s || (cat(g, o) && !o.token && isC(g, o)), function* (g, c) { g.token(c.controller, 'Cat'); })] },
    'Dawnwing Marshal': { abilities: [{ mana: '{4}{W}', text: 'Creatures you control get +1/+1', *run(g, c) { pumpTeam(g, c.controller, 1, 1); }, ai: combatPump }] },
    'Felidar Savior': { triggers: [etb(function* (g, c) { for (const o of c.t[0] || []) g.addCounter(o, '+1/+1'); }, { targets: [{ text: 'Choose up to two other creatures you control.', f: (g, o, c) => isC(g, o) && o.controller === c.controller && o !== c.src, n: 2, min: 0, ai: 'goodMany' }] })] },
    'Good-Fortune Unicorn': { triggers: [othersEnter(null, function* (g, c) { g.addCounter(c.ev.obj, '+1/+1'); })] },
    'Helpful Hunter': { triggers: [etb(function* (g, c) { g.draw(c.controller); })] },
    'Leonin Vanguard': { triggers: [myCombat(function* (g, c) { g.pump(c.src, 1, 1); g.gain(c.controller, 1); }, { ifNow: (g, s) => g.creatures(s.controller).length >= 3, intervening: true })] },
    'Regal Caracal': { statics: [{ f: mineOther(cat), pt: [1, 1], kw: ['Lifelink'] }], triggers: [etb(function* (g, c) { g.token(c.controller, 'Cat Lifelink', 2); })] },
    'Wary Thespian': { triggers: [etb(function* (g, c) { yield* g.surveil(c.controller, 1); }), dies(function* (g, c) { yield* g.surveil(c.controller, 1); })] },
    'Claws Out': { spell: { ai: (g, pid) => (g.active === pid && g.phase === 'blockers' && g.combat && g.combat.attackers.length >= 2 ? 7 : -1), *run(g, c) { pumpTeam(g, c.controller, 2, 2); } } },
    'Giant Growth': { spell: { ai: 'protect', targets: [T.pump], *run(g, c) { g.pump(c.t[0], 3, 3); } } },
    'Anthem of Champions': { statics: [{ f: mineAll(), pt: [1, 1] }] },
    'Banishing Light': { triggers: [etb(exileUntil, { targets: [{ text: 'Exile a nonland permanent an opponent controls.', f: (g, o, c) => o.controller !== c.controller && !g.isT(o, 'Land'), ai: 'bad' }] })] },
    'Unflinching Courage': { spell: { targets: [T.mine] }, statics: [{ f: eq, pt: [2, 2], kw: ['Trample', 'Lifelink'] }] },
  });

  // ---------- Vampiric Hunger (white-black) ----------
  const startLife = (g, pid) => { try { return root.MTG_deckOf(g.players[pid].deck).life || 40; } catch { return 40; } };
  const gainCounter = gainLife(function* (g, c) { g.addCounter(c.src, '+1/+1'); });
  Object.assign(S, {
    "Ajani's Pridemate": { triggers: [gainCounter] },
    'Cat Collector': { triggers: [etb(function* (g, c) { g.token(c.controller, 'Food'); }), gainLife(function* (g, c) { g.token(c.controller, 'Cat'); }, { when: (g, s, e) => e.player === s.controller && g.active === s.controller && s.catTurn !== g.turnNo, ifNow: (g, s) => { s.catTurn = g.turnNo; return true; } })] },
    // Hexproof from instants is not modeled.
    'Elenda, Saint of Dusk': { kw: ['Lifelink'], statics: [{ f: self, cond: (g, s) => g.players[s.controller].life > startLife(g, s.controller), pt: [1, 1], kw: ['Menace'] }, { f: self, cond: (g, s) => g.players[s.controller].life >= startLife(g, s.controller) + 10, pt: [5, 5] }] },
    'Fiendish Panda': { triggers: [gainCounter, dies(function* (g, c) { const o = c.t[0]; if (o) yield* reanimate(g, o, c.controller) || []; }, { targets: [{ ...T.gyCreature, text: 'Return a non-Bear creature card with mana value up to its power.', f: (g, o, c) => crC(o) && o !== c.src && !o.def.subs.includes('Bear') && o.def.cmc <= ((c.ev && c.ev.lki && c.ev.lki.p) ?? 3) }] })] },
    'Hinterland Sanctifier': { triggers: [othersEnter(null, function* (g, c) { g.gain(c.controller, 1); })] },
    'Sanguine Syphoner': { triggers: [attacks(function* (g, c) { for (const q of g.opps(c.controller)) g.lose(q, 1); g.gain(c.controller, 1); })] },
    'Sun-Blessed Healer': { triggers: [etb(function* (g, c) { const o = c.t[0]; if (o && o.zone === 'gy') yield* g.enterBF(o, c.controller); }, { ifNow: (g, s) => !!(s.castInfo && s.castInfo.kicked), targets: [{ text: 'Return a nonland permanent card with mana value 2 or less.', zone: 'gy', own: true, f: (g, o) => !o.def.types.includes('Land') && !isSpellCard(o) && o.def.cmc <= 2, ai: 'bestCard' }] })] },
    'Twinblade Paladin': { statics: [{ f: self, cond: (g, s) => g.players[s.controller].life >= 25, kw: ['Double strike'] }], triggers: [gainCounter] },
    'Vengeful Bloodwitch': { triggers: [{ on: 'dies', when: (g, s, e) => e.lki.controller === s.controller, targets: [T.opponent], *run(g, c) { if (c.t[0]) g.lose(c.t[0].id, 1); g.gain(c.controller, 1); } }] },
    'Moment of Craving': { spell: { targets: [T.creature], *run(g, c) { g.pump(c.t[0], -2, -2); g.gain(c.controller, 2); } } },
    'Moment of Triumph': { spell: { ai: 'protect', targets: [T.pump], *run(g, c) { g.pump(c.t[0], 2, 2); g.gain(c.controller, 2); } } },
    'Mortify': { spell: { targets: [{ text: 'Destroy target creature or enchantment.', f: (g, o) => isC(g, o) || g.isT(o, 'Enchantment'), ai: 'bad' }], *run(g, c) { g.destroy(c.t[0]); } } },
    'Tribute to Hunger': { spell: { ai: 'edict', targets: [T.opponent], *run(g, c) { const p = c.t[0]; if (!p) return; const pick = yield* g.sacChoose(p.id, o => isC(g, o), 1, 'Sacrifice a creature (Tribute to Hunger).'); const o = pick[0]; if (o) g.gain(c.controller, Math.max(0, (o.lastLki && o.lastLki.t) ?? +(o.def.t || 0))); } } },
  });

  // ---------- Wondrous Wizardry (blue-red) ----------
  const powerOf = o => (o.zone === 'bf' ? null : o.lastLki && o.lastLki.p);
  Object.assign(S, {
    'Archmage of Runes': { costMod: costLess((g, card) => isSpellCard(card), 1), triggers: [onCast(instantSorcery, function* (g, c) { g.draw(c.controller); })] },
    'Balmor, Battlemage Captain': { triggers: [onCast(instantSorcery, function* (g, c) { pumpTeam(g, c.controller, 1, 0, ['Trample']); })] },
    'Drake Hatcher': { triggers: [prowess, hitsPlayer(function* (g, c) { g.addCounter(c.src, 'incubation', c.ev.n); })], abilities: [{ text: 'Remove three incubation counters: create a Drake', removeCounters: { type: 'incubation', n: 3 }, *run(g, c) { g.token(c.controller, 'Drake'); }, ai: () => 6 }] },
    'Enigma Drake': { cda: (g, o) => [spellsInGy(g, o.controller), 4] },
    'Ghitu Lavarunner': { statics: [{ f: self, cond: (g, s) => spellsInGy(g, s.controller) >= 2, pt: [1, 0], kw: ['Haste'] }] },
    'Heartfire Immolator': { triggers: [prowess], abilities: [{ mana: '{R}', sac: 'self', text: 'Deal damage equal to its power', targets: [T.foe], *run(g, c) { const n = (c.lkiSrc && c.lkiSrc.p) ?? powerOf(c.src) ?? g.pow(c.src); dmgTo(g, c.src, c.t[0], Math.max(0, n)); }, ai: (g, s, pid) => (g.oppCreatures(pid).some(o => g.tou(o) - o.damage <= g.pow(s) && g.tou(o) >= 2) ? 4 : 0) }] },
    'Mischievous Mystic': { triggers: [{ on: 'draw', when: (g, s, e) => e.player === s.controller && e.nth === 2, *run(g, c) { g.token(c.controller, 'Faerie'); } }] },
    'Niv-Mizzet, Visionary': { noMaxHand: true, triggers: [{ on: 'dmgPlayer', when: (g, s, e) => !e.combat && e.src.controller === s.controller && e.player !== s.controller, *run(g, c) { g.draw(c.controller, c.ev.n); } }] },
    // Ward is {3} here; the extra 3 life is not modeled.
    'Ovika, Enigma Goliath': { ward: { mana: MTG.parseCost('{3}') }, triggers: [onCast(noncreature, function* (g, c) { const n = c.ev.card.def.cmc || 0; if (n) g.addTemp(g.token(c.controller, 'Phyrexian Goblin', n), { kw: ['Haste'] }); })] },
    'Tolarian Terror': { selfReduce: (g, card, pid) => spellsInGy(g, pid) },
    'Arcane Epiphany': { selfReduce: (g, card, pid) => (g.creatures(pid).some(o => g.hasSub(o, 'Wizard')) ? 1 : 0), spell: { ai: 'drawInstant', *run(g, c) { g.draw(c.controller, 3); } } },
    'Dive Down': { spell: { ai: 'protect', targets: [T.mine], *run(g, c) { g.pump(c.t[0], 0, 3, ['Hexproof']); } } },
    'Fiery Annihilation': { spell: { targets: [T.creature], *run(g, c) { const o = c.t[0]; if (o) { o.exileIfDiesTurn = g.turnNo; g.dmg(c.src, o, 5); } } } },
  });

  // ---------- Morbid Machinations (black-green) ----------
  Object.assign(S, {
    'Cackling Prowler': { triggers: [endStep(function* (g, c) { g.addCounter(c.src, '+1/+1'); }, { ifNow: morbid, intervening: true })] },
    'Infernal Vessel': { *asEnters(g, o) {
      if (o.vesselReturnZcc !== o.zcc) return;
      delete o.vesselReturnZcc;
      g.addTemp(o, { sub: ['Demon'], until: 'ltb' });
    }, triggers: [dies(function* (g, c) {
      const o = c.src;
      if (o.zone !== 'gy' || o.zcc !== c.ev.vesselDeathZcc) return;
      o.vesselReturnZcc = o.zcc + 1;
      yield* g.enterBF(o, o.owner, { counters: 2 });
      g.say(`${o.name} returns as a Demon.`);
    }, { when(g, s, e) {
      if (e.obj !== s || e.lki.subs.has('Demon')) return false;
      e.vesselDeathZcc = s.zcc;
      return true;
    } })] },
    'Needletooth Pack': { triggers: [endStep(function* (g, c) { if (c.t[0]) g.addCounter(c.t[0], '+1/+1', 2); }, { ifNow: morbid, intervening: true, targets: [T.mine] })] },
    // Casting it from the graveyard by removing six counters is not modeled.
    'Quilled Greatwurm': { triggers: [{ on: 'dmgPlayer', when: (g, s, e) => e.combat && e.src.controller === s.controller && g.active === s.controller && e.src.zone === 'bf', *run(g, c) { g.addCounter(c.ev.src, '+1/+1', c.ev.n); } }, { on: 'dmgObj', when: (g, s, e) => e.combat && e.src.controller === s.controller && g.active === s.controller && e.src.zone === 'bf', *run(g, c) { g.addCounter(c.ev.src, '+1/+1', c.ev.n); } }] },
    'Reassembling Skeleton': { abilities: [{ zone: 'gy', mana: '{1}{B}', text: 'Return to the battlefield tapped', *run(g, c) { if (c.src.zone === 'gy') yield* g.enterBF(c.src, c.controller, { tapped: true }); }, ai: late }] },
    'Tragic Banshee': { triggers: [etb(function* (g, c) { const o = c.t[0]; if (!o) return; const n = morbid(g) ? 13 : 1; g.pump(o, -n, -n); }, { targets: [T.foe] })] },
    'Wardens of the Cycle': { triggers: [endStep(function* (g, c) { const pid = c.controller; const a = yield* g.choose(pid, 'Wardens of the Cycle: choose one.', [{ label: 'Gain 2 life' }, { label: 'Draw a card and lose 1 life' }], 1, 1, { force: true, ai: g.players[pid].life > 8 ? 'second' : 'first' }); if (a[0] === 1) { g.draw(pid); g.lose(pid, 1); } else g.gain(pid, 2); }, { ifNow: morbid, intervening: true })] },
    'Undying Malice': { spell: { ai: 'protect', targets: [T.mine], *run(g, c) { const o = c.t[0]; if (o) o.onDie = { turn: g.turnNo, pid: c.controller, text: 'Undying Malice', *run(gg, x) { if (x.zone === 'gy') yield* gg.enterBF(x, x.owner, { tapped: true, counters: 1 }); } }; } } },
    'Eaten Alive': { spell: { targets: [{ text: 'Exile target creature.', f: isC, ai: 'bad' }], addCost: {
      can: (g, card, pid, cost, ctx) => (g.cfg.v >= 4 ? g.canPayWithChoice(pid, cost || g.spellCost(pid, card, {}), ctx || g.payCtx(card), g.creatures(pid), 1) : g.creatures(pid).length > 0) || canPayEatenAlive(g, card, pid),
      *fn(g, c) {
        const pid = c.controller, canSac = g.cfg.v >= 4 ? g.canPayWithChoice(pid, g.spellCost(pid, c.src, c), g.payCtx(c.src, { exclude: c._exclude }), g.creatures(pid), 1) : g.creatures(pid).length > 0, canPay = canPayEatenAlive(g, c.src, pid);
        const opts = [...(canSac ? [{ label: 'Sacrifice a creature' }] : []), ...(canPay ? [{ label: 'Pay {3}{B}' }] : [])]; if (!opts.length) return false;
        const a = opts.length > 1 ? yield* g.choose(pid, 'Eaten Alive: extra cost.', opts, 1, 1, { force: true, ai: 'first' }) : [0];
        if (opts[a[0] || 0].label.startsWith('Sacrifice')) {
          if (g.cfg.v >= 4) return yield* g.planSacCost(c, o => isC(g, o), 1, 'Sacrifice a creature to cast Eaten Alive.');
          const pick = yield* g.sacChoose(pid, o => isC(g, o), 1, 'Sacrifice a creature to cast Eaten Alive.'); return pick.length > 0;
        }
        c.alt = eatenAliveMana;
        return true;
      } }, *run(g, c) { if (c.t[0]) g.exile(c.t[0]); } } },
    'Vampiric Rites': { abilities: [{ mana: '{1}{B}', sacFilter: (g, x) => isC(g, x), text: 'Sacrifice a creature: gain 1, draw', *run(g, c) { g.gain(c.controller, 1); g.draw(c.controller); }, ai: (g, s, pid) => (g.creatures(pid).some(o => o.token) && late(g, s, pid) ? 4 : 0) }] },
  });

  // ---------- Might of the Legion (red-white) ----------
  Object.assign(S, {
    'Aurelia, the Warleader': { triggers: [attacks(function* (g, c) { c.src.aureliaTurn = g.turnNo; for (const o of g.creatures(c.controller)) g.untap(o); g.extraCombats++; }, { ifNow: (g, s) => s.aureliaTurn !== g.turnNo })] },
    'Crusader of Odric': { cda: (g, o) => { const n = g.creatures(o.controller).length; return [n, n]; } },
    'Dauntless Veteran': { triggers: [attacks(function* (g, c) { pumpTeam(g, c.controller, 1, 1); })] },
    'Fanatical Firebrand': { abilities: [{ tap: true, sac: 'self', text: '1 damage to any target', targets: [T.any], *run(g, c) { dmgTo(g, c.src, c.t[0], 1); }, ai: (g, s, pid) => (g.oppCreatures(pid).some(o => g.tou(o) - o.damage === 1 && g.pow(o) >= 2) ? 4 : 0) }] },
    'Frenzied Goblin': { triggers: [attacks(function* (g, c) { const o = c.t[0]; const cost = MTG.parseCost('{R}'); if (o && g.canPay(c.controller, cost) && (yield* g.may(c.controller, `Frenzied Goblin: pay {R} so ${o.name} can't block?`, { ai: 'yes' }))) { g.pay(c.controller, cost); g.grant(o, ['CantBlock']); } }, { targets: [opt(T.foe)] })] },
    'Krenko, Mob Boss': { abilities: [{ tap: true, text: 'Create a Goblin for each Goblin', *run(g, c) { g.token(c.controller, 'Goblin', g.count(c.controller, o => isC(g, o) && goblin(g, o))); }, ai: () => 7 }] },
    'Resolute Reinforcements': { triggers: [etb(function* (g, c) { g.token(c.controller, 'Soldier W'); })] },
    'Goblin Surprise': { spell: { modes: [{ text: 'Creatures you control get +2/+0', *run(g, c) { pumpTeam(g, c.controller, 2, 0); } }, { text: 'Create two 1/1 Goblins', *run(g, c) { g.token(c.controller, 'Goblin', 2); } }] } },
    'Dragon Fodder': { spell: { ai: 'token', *run(g, c) { g.token(c.controller, 'Goblin', 2); } } },
    'Heroic Reinforcements': { spell: { ai: (g, pid) => (g.active === pid && g.phase === 'main1' ? 7 : -1), *run(g, c) { g.token(c.controller, 'Soldier W', 2); g.addTemp(g.creatures(c.controller), { pt: [1, 1], kw: ['Haste'] }); } } },
    'Release the Dogs': { spell: { ai: 'token', *run(g, c) { g.token(c.controller, 'Dog', 4); } } },
    'Celestial Armor': { statics: [{ f: eq, pt: [2, 0], kw: ['Flying'] }], triggers: [etb(function* (g, c) { const o = c.t[0]; if (o) { g.attach(c.src, o); g.grant(o, ['Hexproof', 'Indestructible']); } }, { targets: [T.mine] })] },
  });

  // ---------- Learn From the Land (green-blue) ----------
  Object.assign(S, {
    'Apothecary Stomper': { triggers: [etb(function* (g, c) {
      const pid = c.controller, mine = g.creatures(pid);
      const a = yield* g.choose(pid, 'Apothecary Stomper: choose one.', [{ label: 'Two +1/+1 counters on a creature you control' }, { label: 'Gain 4 life' }], 1, 1, { force: true, ai: mine.length ? 'first' : 'second' });
      if (a[0] === 1) { g.gain(pid, 4); return; }
      const d = { controller: pid, src: c.src, t: [] }; if (yield* g.chooseTargets([T.mine], d)) { if (d.t[0]) g.addCounter(d.t[0], '+1/+1', 2); }
    })] },
    'Bigfin Bouncer': { triggers: [etb(function* (g, c) { if (c.t[0]) g.bounce(c.t[0]); }, { targets: [T.foe] })] },
    'Elfsworn Giant': { triggers: [landfall(function* (g, c) { g.token(c.controller, 'Elf Warrior'); })] },
    'Exclusion Mage': { triggers: [etb(function* (g, c) { if (c.t[0]) g.bounce(c.t[0]); }, { targets: [T.foe] })] },
    'Mossborn Hydra': { selfCounters: () => 1, triggers: [landfall(function* (g, c) { const n = c.src.counters['+1/+1'] || 0; if (n) g.addCounter(c.src, '+1/+1', n); })] },
    'Rampaging Baloths': { triggers: [landfall(function* (g, c) { g.token(c.controller, 'Beast 4/4'); })] },
    'Tatyova, Benthic Druid': { triggers: [landfall(function* (g, c) { g.gain(c.controller, 1); g.draw(c.controller); })] },
    'Quick Study': { spell: { ai: 'drawInstant', *run(g, c) { g.draw(c.controller, 2); } } },
    'Circuitous Route': { spell: { ai: (g, pid) => (g.active === pid && g.phase === 'main1' ? 6 : -1), *run(g, c) { const f = x => x.def.types.includes('Land') && (x.def.supers.includes('Basic') || x.def.subs.includes('Gate')); for (let i = 0; i < 2; i++) { const got = yield* g.search(c.controller, f, 'Put a basic land or Gate card onto the battlefield tapped.', 'bf', { tapped: true }); if (!got) break; } } } },
    'Primeval Bounty': { triggers: [onCast((g, card) => crC(card), function* (g, c) { g.token(c.controller, 'Beast'); }), onCast(noncreature, function* (g, c) { if (c.t[0]) g.addCounter(c.t[0], '+1/+1', 3); }, { targets: [T.mine] }), landfall(function* (g, c) { g.gain(c.controller, 3); })] },
  });

  // ---------- Tokens ----------
  const tok = (types, subs, p, t, colors, kw = [], extra = {}) => ({ types, subs, p, t, colors, ci: colors, kw, supers: [], ...extra });
  Object.assign(root.MTG_TOKENS, {
    'Cat': tok(['Creature'], ['Cat'], 1, 1, ['W']),
    'Cat Lifelink': tok(['Creature'], ['Cat'], 1, 1, ['W'], ['Lifelink'], { label: '1/1 Cat with lifelink' }),
    'Goblin': tok(['Creature'], ['Goblin'], 1, 1, ['R']),
    'Faerie': tok(['Creature'], ['Faerie'], 1, 1, ['U'], ['Flying']),
    'Insect': tok(['Creature'], ['Insect'], 1, 1, ['B', 'G'], ['Flying']),
    'Drake': tok(['Creature'], ['Drake'], 2, 2, ['U'], ['Flying']),
    'Phyrexian Goblin': tok(['Creature'], ['Phyrexian', 'Goblin'], 1, 1, ['R']),
    'Soldier W': tok(['Creature'], ['Soldier'], 1, 1, ['W'], [], { label: '1/1 Soldier' }),
    'Dog': tok(['Creature'], ['Dog'], 1, 1, ['W']),
    'Elf Warrior': tok(['Creature'], ['Elf', 'Warrior'], 1, 1, ['G']),
    'Beast 4/4': tok(['Creature'], ['Beast'], 4, 4, ['G'], [], { label: '4/4 Beast' }),
    'Scion of the Deep': tok(['Creature'], ['Octopus'], 8, 8, ['U'], [], { supers: ['Legendary'], label: 'Scion of the Deep' }),
  });
  Object.assign(root.MTG_TOKEN_IMG, { 'Cat': 'Cat', 'Cat Lifelink': 'Cat Lifelink', 'Goblin': 'Goblin', 'Faerie': 'Faerie', 'Insect': 'Insect', 'Drake': 'Drake', 'Phyrexian Goblin': 'Phyrexian Goblin', 'Soldier W': 'Soldier W', 'Dog': 'Dog', 'Elf Warrior': 'Elf Warrior', 'Beast 4/4': 'Beast 4/4', 'Scion of the Deep': 'Scion of the Deep' });

  // ---------- Decks ----------
  // An Arena deck id is its name in lower case ("keep-the-peace"). Built on demand and hidden from the Foundations list.
  const prevDeckOf = root.MTG_deckOf;
  root.MTG_deckOf = id => {
    const a = root.MTG_ARENA && root.MTG_ARENA[id];
    if (!a) return prevDeckOf ? prevDeckOf(id) : root.MTG_DECKS[id];
    if (root.MTG_DECKS[id]) return root.MTG_DECKS[id];
    const cards = []; for (const [n, k] of Object.entries(a.cards)) for (let i = 0; i < k; i++) cards.push(n);
    const deck = { id, name: a.name, cards, basic: ['Plains', 0], life: 20, face: a.face, colors: a.colors, arena: true };
    Object.defineProperty(root.MTG_DECKS, id, { value: deck, enumerable: false });
    return deck;
  };

  // ---------- Lands: gates, temples and gain lands ----------
  const LANDS = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
  for (const [pair, gate, temple, gainLand] of [['WU', 'Azorius', 'Enlightenment', 'Tranquil Cove'], ['UB', 'Dimir', 'Deceit', 'Dismal Backwater'], ['BR', 'Rakdos', 'Malice', 'Bloodfell Caves'], ['RG', 'Gruul', 'Abandon', 'Rugged Highlands'], ['GW', 'Selesnya', 'Plenty', 'Blossoming Sands'], ['WB', 'Orzhov', 'Silence', 'Scoured Barrens'], ['UR', 'Izzet', 'Epiphany', 'Swiftwater Cliffs'], ['BG', 'Golgari', 'Malady', 'Jungle Hollow'], ['RW', 'Boros', 'Triumph', 'Wind-Scarred Crag'], ['GU', 'Simic', 'Mystery', 'Thornwood Falls']]) {
    S[`Temple of ${temple}`] = { triggers: [etb(function* (g, c) { yield* g.scry(c.controller, 1); })] };
    S[gainLand] = { triggers: [etb(function* (g, c) { g.gain(c.controller, 1); })] };
    void gate; void LANDS; void pair;
  }
})(globalThis);
