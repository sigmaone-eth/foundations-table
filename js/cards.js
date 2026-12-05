// Card behaviour. Anything oracle parsing cannot read (see parseOracle in engine.js) is scripted here.
(function (root) {
  'use strict';
  const isC = (g, o) => g.isCreature(o);
  const T = {
    creature: { text: 'Choose target creature.', f: isC, ai: 'bad' },
    myCreature: { text: 'Choose a creature you control.', f: (g, o, c) => isC(g, o) && o.controller === c.controller, ai: 'good' },
    oppCreature: { text: "Choose a creature you don't control.", f: (g, o, c) => isC(g, o) && o.controller !== c.controller, ai: 'bad' },
    any: { text: 'Choose any target.', any: true, ai: 'bad' },
    player: { text: 'Choose target player.', player: true, ai: 'oppPlayer' },
    opponent: { text: 'Choose target opponent.', player: true, opponent: true, ai: 'oppPlayer' },
    artifact: { text: 'Choose target artifact.', f: (g, o) => g.isT(o, 'Artifact'), ai: 'bad' },
    enchantment: { text: 'Choose target enchantment.', f: (g, o) => g.isT(o, 'Enchantment'), ai: 'bad' },
    artEnch: { text: 'Choose target artifact or enchantment.', f: (g, o) => g.isT(o, 'Artifact') || g.isT(o, 'Enchantment'), ai: 'bad' },
    permanent: { text: 'Choose target permanent.', f: () => true, ai: 'bad' },
    gyCreature: { text: 'Choose a creature card in your graveyard.', zone: 'gy', own: true, f: (g, o) => o.def.types.includes('Creature'), ai: 'bestCard' },
    gyAnyCreature: { text: 'Choose a creature card in a graveyard.', zone: 'gy', f: (g, o) => o.def.types.includes('Creature'), ai: 'oppCard' },
    gyAny: { text: 'Choose a card in a graveyard.', zone: 'gy', f: () => true, ai: 'oppCard' },
    tough4: { text: 'Choose a creature with toughness 4 or greater.', f: (g, o) => isC(g, o) && g.tou(o) >= 4, ai: 'bad' },
  };
  const self = (g, s, o) => o === s;
  const mineOther = f => (g, s, o) => o !== s && o.controller === s.controller && g.isCreature(o) && (!f || f(g, o, s));
  const mineAll = f => (g, s, o) => o.controller === s.controller && g.isCreature(o) && (!f || f(g, o, s));
  const zombie = (g, o) => g.hasSub(o, 'Zombie');
  const dragon = (g, o) => g.hasSub(o, 'Dragon');
  const angel = (g, o) => g.hasSub(o, 'Angel');
  const etb = (run, x = {}) => ({ on: 'etb', when: (g, s, e) => e.obj === s, run, ...x });
  const entersOther = (f, run, x = {}) => ({ on: 'etb', when: (g, s, e) => e.obj !== s && e.controller === s.controller && f(g, e.obj, s), run, ...x });
  const enters = (f, run, x = {}) => ({ on: 'etb', when: (g, s, e) => e.controller === s.controller && f(g, e.obj, s), run, ...x });
  const attacks = (run, x = {}) => ({ on: 'attack', when: (g, s, e) => e.obj === s, run, ...x });
  const diesSelf = (run, x = {}) => ({ on: 'dies', when: (g, s, e) => e.obj === s, run, ...x });
  const upkeep = (run, x = {}) => ({ on: 'upkeep', when: (g, s, e) => e.player === s.controller && (!x.cond || x.cond(g, s)), ifNow: x.cond ? (g, s) => x.cond(g, s) : undefined, intervening: !!x.cond, run, ...x });
  const endStep = (run, x = {}) => ({ on: 'endStep', when: (g, s, e) => e.player === s.controller, run, ...x });
  const onCast = (f, run, x = {}) => ({ on: 'cast', when: (g, s, e) => e.player === s.controller && f(g, e.card, e), run, ...x });
  const oppCast = (f, run, x = {}) => ({ on: 'cast', when: (g, s, e) => e.player !== s.controller && f(g, e.card, e), run, ...x });
  const combatHitsPlayer = (run, x = {}) => ({ on: 'dmgPlayer', when: (g, s, e) => e.src === s && e.combat, run, ...x });
  const tooled = {
    eq: (g, s, o) => { const a = g.attached(s); return a === o; },
  };
  const eqStatic = extra => ({ f: tooled.eq, ...extra });
  const crC = c => c.def.types.includes('Creature');
  const isArtifactCard = c => c.def.types.includes('Artifact');
  const costLess = (f, n) => (g, s, card, pid) => (f(g, card, s) ? (typeof n === 'function' ? n(g, s) : n) : 0);
  const hasCounters = o => Object.values(o.counters).some(n => n > 0);
  const LW = { on: 'etb', when: (g, s, e) => e.obj === s, *run(g, c) { const [t] = g.token(c.controller, 'Germ'); g.attach(c.src, t); g.say(`Germ token carries ${c.src.name}.`); } };
  const AI = {
    atEOT: (g, s, pid) => (g.phase === 'end' && g.active !== pid ? 6 : 0),
    mainLate: (g, s, pid) => (g.active === pid && g.phase === 'main2' ? 5 : (g.phase === 'end' && g.active !== pid ? 6 : 0)),
    always: () => 4,
    combatPump: (g, s, pid) => (g.phase === 'blockers' && g.active === pid && g.combat && g.combat.attackers.length ? 4 : 0),
  };
  const drawAb = (mana, x = {}) => ({ mana, text: x.text || 'Draw a card', *run(g, c) { g.draw(c.controller); }, ai: AI.mainLate, ...x });
  const sacDraw = (mana, x = {}) => ({ mana, sac: 'self', text: 'Sacrifice: draw a card', *run(g, c) { g.draw(c.controller); }, ai: (g, s, pid) => (g.availableMana(pid) >= 6 && AI.mainLate(g, s, pid) ? 4 : 0), ...x });
  const hideaway = n => ({ on: 'etb', when: (g, s, e) => e.obj === s, *run(g, c) {
    const p = g.players[c.controller]; const src = c.src;
    const top = yield* g.topCards(c.controller, n, 'look at');
    if (!top.length) return;
    const pick = yield* g.pickCards(c.controller, top, 'Hideaway: exile one card face down.', 1, 1, { ai: 'best' });
    if (pick[0]) { g.move(pick[0], 'exile', { fromLib: true }); src.hidden = pick[0].id; }
    if (!p.physical) { const rest = p.lib.slice(0, top.length - 1); p.lib.splice(0, rest.length); p.lib.push(...g.shuffle(rest)); } else g.tell(c.controller, 'Put the rest on the bottom in a random order.');
  } });
  const playHidden = (mana, cond) => ({ mana, tap: true, text: 'Play the hidden card', cond: (g, s, pid) => s.hidden && (!(g.cfg.v >= 5) || g.obj(s.hidden)?.zone === 'exile') && cond(g, s, pid), *run(g, c) {
    const card = g.obj(c.src.hidden); if (!card || card.zone !== 'exile') return;
    if (!(g.cfg.v >= 5)) {
      c.src.hidden = null;
      if (!(yield* g.may(c.controller, `Play ${card.name} without paying its mana cost?`, { ai: 'yes', card: card.id }))) return;
      if (card.def.types.includes('Land')) yield* g.enterBF(card, c.controller);
      else yield* g.castFree(c.controller, card);
      return;
    }
    if (!(yield* g.may(c.controller, `Play ${card.name} without paying its mana cost?`, { ai: 'yes', card: card.id }))) return;
    if (card.def.types.includes('Land')) { yield* g.enterBF(card, c.controller); if (card.zone !== 'exile') c.src.hidden = null; }
    else if (yield* g.castFree(c.controller, card)) c.src.hidden = null;
  }, ai: () => 8 });
  const reviveFilter = (g, o) => o.def.types.includes('Creature');
  const greatest = (g, list) => { let m = -Infinity; for (const o of list) m = Math.max(m, g.pow(o)); return list.filter(o => g.pow(o) === m); };
  const untilEOTPlay = (g, cards, pid, until) => { for (const c of cards) g.allowPlay(c, pid, until === undefined ? g.turnNo : until); };
  const chooseType = (prompt = 'Choose a creature type.') => function* (g, o, pid) { o.chosen = yield* g.chooseType(pid, prompt); };
  const typed = (o, g, s) => g.hasSub(o, s.chosen);
  const manaAny = { make: '*' };
  const typedPump = pt => ({ f: (g, s, o) => o.controller === s.controller && g.isCreature(o) && s.chosen && g.hasSub(o, s.chosen), pt });

  const S = {};
  S['Abrade'] = { spell: { modes: [{ text: 'Deal 3 damage to target creature', targets: [T.creature], *run(g, c) { g.dmg(c.src, c.t[0], 3); } }, { text: 'Destroy target artifact', targets: [T.artifact], *run(g, c) { g.destroy(c.t.find(Boolean)); } }] } };
  S['Adaptive Omnitool'] = { statics: [eqStatic({ pt: (g, s) => { const n = g.count(s.controller, o => g.isT(o, 'Artifact')); return [n, n]; } })], triggers: [{ on: 'attack', when: (g, s, e) => g.attached(s) === e.obj, *run(g, c) { yield* g.lookTake(c.controller, 6, isArtifactCard, 'You may take an artifact card.'); } }] };
  S['Aether Spellbomb'] = { abilities: [{ mana: '{U}', sac: 'self', text: 'Return target creature to hand', targets: [T.creature], *run(g, c) { g.bounce(c.t[0]); }, ai: (g, s, pid) => (g.oppCreatures(pid).some(o => g.pow(o) >= 5) ? 5 : 0) }, sacDraw('{1}')] };
  S['Aetherize'] = { spell: { ai: 'fog', *run(g, c) { for (const e of g.combat ? g.combat.attackers.slice() : []) g.bounce(g.obj(e.id)); } } };
  S['All Is Dust'] = { spell: { ai: 'dust', *run(g, c) { g.batch(() => { for (const o of g.perms(o => g.v(o).colors.length > 0)) g.sacrifice(o); }); } } };
  S['Always Watching'] = { statics: [{ f: mineAll((g, o) => !o.token), pt: [1, 1], kw: ['Vigilance'] }] };
  S["Ambition's Cost"] = { spell: { ai: 'draw', *run(g, c) { g.draw(c.controller, 3); g.lose(c.controller, 3); } } };
  S['Angel of Finality'] = { triggers: [etb(function* (g, c) { const p = c.t[0]; if (p) for (const x of p.gy.slice()) g.move(x, 'exile'); }, { targets: [T.opponent] })] };
  S['Angel of Vitality'] = { lifeBonus: 1, statics: [{ f: self, cond: (g, s) => g.players[s.controller].life >= 25, pt: [2, 2] }] };
  S['Angel of the Ruins'] = { triggers: [etb(function* (g, c) { for (const o of c.t[0] || []) g.exile(o); }, { targets: [{ ...T.artEnch, text: 'Exile up to two artifacts or enchantments.', n: 2, min: 0 }] })] };
  S['Angelic Destiny'] = { spell: { targets: [{ ...T.myCreature, f: (g, o, c) => g.cfg.v >= 4 ? isC(g, o) : T.myCreature.f(g, o, c), text: 'Enchant which creature?' }], ai: 'aura' }, statics: [{ f: tooled.eq, pt: [4, 4], kw: ['Flying', 'First strike'], sub: ['Angel'] }], triggers: [{ on: 'dies', when: (g, s, e) => s.attachedTo === e.obj.id, *run(g, c) { if (c.src.zone === 'gy') { g.move(c.src, 'hand'); g.say(`${c.src.name} returns to hand.`); } } }] };
  S['Angelic Field Marshal'] = { statics: [{ f: self, cond: (g, s) => g.controlsCommander(s.controller), pt: [2, 2] }, { f: mineAll(), cond: (g, s) => g.controlsCommander(s.controller), kw: ['Vigilance'] }] };
  S['Angelic Sleuth'] = { triggers: [{ on: 'ltb', when: (g, s, e) => e.obj !== s && e.controller === s.controller && e.lki.hasCounters, *run(g, c) { g.investigate(c.controller); } }] };
  S['Anger'] = { gyKw: { kw: ['Haste'], cond: (g, pid) => g.controlsSubLand(pid, 'Mountain') > 0 } };
  S['Arachnogenesis'] = { spell: { ai: 'fog', *run(g, c) { const n = g.combat ? g.combat.attackers.filter(e => !g.multi || e.defender === c.controller).length : 0; g.token(c.controller, 'Spider', n); g.preventCombat = o => !g.hasSub(o, 'Spider'); g.say('Combat damage from non-Spiders is prevented this turn.'); } } };
  S['Arasta of the Endless Web'] = { triggers: [oppCast((g, card) => card.def.types.includes('Instant') || card.def.types.includes('Sorcery'), function* (g, c) { g.token(c.controller, 'Spider'); })] };
  S['Archangel of Tithes'] = { attackTaxPer: (g, o) => (o.tapped ? 0 : 1), blockTaxWhileAttacking: true };
  S['Army of the Damned'] = { spell: { ai: 'token', *run(g, c) { g.token(c.controller, 'Zombie', 13, { tapped: true }); } } };
  S['Atsushi, the Blazing Sky'] = { triggers: [diesSelf(function* (g, c) {
    const a = yield* g.choose(c.controller, 'Atsushi dies. Choose one.', [{ label: 'Exile the top two cards, playable until the end of your next turn' }, { label: 'Create three Treasure tokens' }], 1, 1, { force: true, ai: 'first' });
    if (a[0] === 1) g.token(c.controller, 'Treasure', 3);
    else untilEOTPlay(g, yield* g.exileTop(c.controller, 2), c.controller, g.nextOwnTurn(c.controller));
  })] };
  S['Austere Command'] = { spell: { ai: 'wrath', modeCount: [2, 2], modes: [
    { text: 'Destroy all artifacts', *run(g) { g.destroyAll(o => g.isT(o, 'Artifact')); } },
    { text: 'Destroy all enchantments', *run(g) { g.destroyAll(o => g.isT(o, 'Enchantment')); } },
    { text: 'Destroy creatures with mana value 3 or less', *run(g) { g.destroyAll(o => isC(g, o) && g.v(o).cmc <= 3); } },
    { text: 'Destroy creatures with mana value 4 or more', *run(g) { g.destroyAll(o => isC(g, o) && g.v(o).cmc >= 4); } }] } };
  S['Ayara, First of Locthwain'] = { triggers: [enters((g, o, s) => o === s || (isC(g, o) && g.v(o).colors.includes('B')), function* (g, c) { for (const q of g.opps(c.controller)) g.lose(q, 1); g.gain(c.controller, 1); })], abilities: [{ tap: true, text: 'Sacrifice a black creature: draw', sacFilter: (g, x, s) => x !== s && isC(g, x) && g.v(x).colors.includes('B'), *run(g, c) { g.draw(c.controller); }, ai: (g, s, pid) => (g.creatures(pid).length > 4 && g.phase === 'main2' ? 3 : 0) }] };
  S['Bad Moon'] = { statics: [{ f: (g, s, o) => isC(g, o) && g.v(o).colors.includes('B'), pt: [1, 1] }] };
  S['Basilisk Collar'] = { statics: [eqStatic({ kw: ['Deathtouch', 'Lifelink'] })] };
  S['Beast Whisperer'] = { triggers: [onCast((g, card) => crC(card), function* (g, c) { g.draw(c.controller); })] };
  S['Beast Within'] = { spell: { targets: [T.permanent], *run(g, c) { const o = c.t[0]; if (o) { const ctl = o.controller; g.destroy(o); g.token(ctl, 'Beast'); } } } };
  S['Bishop of Wings'] = { triggers: [enters(angel, function* (g, c) { g.gain(c.controller, 4); }), { on: 'dies', when: (g, s, e) => e.lki.controller === s.controller && g.lkSub(e.lki, 'Angel'), *run(g, c) { g.token(c.controller, 'Spirit'); } }] };
  S['Bite Down'] = { spell: { targets: [T.myCreature, T.oppCreature], ai: 'bite', *run(g, c) { if (c.t[0] && c.t[1]) g.dmg(c.t[0], c.t[1], g.pow(c.t[0])); } } };
  S['Bitter Reunion'] = { triggers: [etb(function* (g, c) { if (g.handSize(c.controller) && (yield* g.may(c.controller, 'Discard a card to draw two?', { ai: 'yes' }))) { yield* g.discard(c.controller, 1); g.draw(c.controller, 2); } })], abilities: [{ mana: '{1}', sac: 'self', text: 'Creatures gain haste', *run(g, c) { g.addTemp(g.creatures(c.controller), { kw: ['Haste'] }); }, ai: () => 0 }] };
  S['Blasphemous Act'] = { selfReduce: (g) => g.creatures().length, spell: { ai: 'wrath', *run(g, c) { const src = c.src; g.batch(() => { for (const o of g.creatures()) g.dmg(src, o, 13); }); } } };
  S['Bojuka Bog'] = { triggers: [etb(function* (g, c) { const p = c.t[0]; if (p) for (const x of p.gy.slice()) g.move(x, 'exile'); }, { targets: [T.opponent] })] };
  S["Bonders' Enclave"] = { abilities: [drawAb('{3}', { tap: true, cond: (g, s, pid) => g.hasPower4(pid) })] };
  S["Bontu's Monument"] = { costMod: costLess((g, card) => crC(card) && card.def.colors.includes('B'), 1), triggers: [onCast((g, card) => crC(card), function* (g, c) { for (const q of g.opps(c.controller)) g.lose(q, 1); g.gain(c.controller, 1); })] };
  S['Breaching Dragonstorm'] = { triggers: [etb(function* (g, c) {
    const pid = c.controller, p = g.players[pid];
    let card;
    if (p.physical) { const pick = yield* g.pickCards(pid, p.hand.filter(x => !x.def.types.includes('Land')), 'Exile cards from the top of your physical library until a nonland card. Which nonland card was it?', 1, 1); card = pick[0]; if (card) g.move(card, 'exile', { fromLib: true }); }
    else { while (p.lib.length) { const x = p.lib[0]; g.move(x, 'exile', { fromLib: true }); if (!x.def.types.includes('Land')) { card = x; break; } } }
    if (!card) return;
    g.say(`Breaching Dragonstorm reveals ${card.name}.`);
    if (card.def.cmc <= 8 && (yield* g.may(pid, `Cast ${card.name} for free? If not, it goes to hand.`, { ai: 'yes', card: card.id }))) yield* g.castFree(pid, card);
    else g.move(card, 'hand');
  }), enters(dragon, function* (g, c) { g.bounce(c.src); })] };
  S['Breath Weapon'] = { spell: { ai: 'sweep2', *run(g, c) { const src = c.src; g.batch(() => { for (const o of g.creatures()) if (!dragon(g, o)) g.dmg(src, o, 2); }); } } };
  S['Broodstar'] = { cda: (g, o) => { const n = g.count(o.controller, x => g.isT(x, 'Artifact')); return [n, n]; } };
  S['Buried Ruin'] = { abilities: [{ mana: '{2}', tap: true, sac: 'self', text: 'Return an artifact card to hand', targets: [{ zone: 'gy', own: true, text: 'Choose an artifact card in your graveyard.', f: (g, o) => isArtifactCard(o), ai: 'bestCard' }], *run(g, c) { if (c.t[0]) g.move(c.t[0], 'hand'); }, ai: (g, s, pid) => (g.availableMana(pid) >= 7 ? 2 : 0) }] };
  S['Carnage Tyrant'] = { cantCounter: true };
  S['Carnelian Orb of Dragonkind'] = { mana: [{ make: 'R', onSpend: (g, card) => { if (card.def.subs.includes('Dragon') && crC(card)) card.spellHaste = true; } }] };
  S['Carrion Feeder'] = { kw: ['CantBlock'], abilities: [{ text: 'Sacrifice a creature: +1/+1 counter', sacFilter: (g, x) => isC(g, x), *run(g, c) { g.addCounter(c.src, '+1/+1'); }, ai: () => 0 }] };
  S['Castle Locthwain'] = { entersTappedIf: (g, o, pid) => g.controlsSubLand(pid, 'Swamp') === 0, abilities: [{ mana: '{1}{B}{B}', tap: true, text: 'Draw, then lose life per card in hand', *run(g, c) { g.draw(c.controller); g.lose(c.controller, g.handSize(c.controller)); }, ai: (g, s, pid) => (g.handSize(pid) < 4 && g.players[pid].life > 10 ? AI.mainLate(g, s, pid) : 0) }] };
  S['Cemetery Reaper'] = { statics: [{ f: mineOther(zombie), pt: [1, 1] }], abilities: [{ mana: '{2}{B}', tap: true, text: 'Exile a creature card: make a Zombie', targets: [T.gyAnyCreature], *run(g, c) { if (c.t[0]) { g.exile(c.t[0]); g.token(c.controller, 'Zombie'); } }, ai: AI.mainLate }] };
  S['Cemetery Recruitment'] = { spell: { targets: [T.gyCreature], *run(g, c) { const x = c.t[0]; if (x) { const z = x.def.subs.includes('Zombie'); g.move(x, 'hand'); if (z) g.draw(c.controller); } } } };
  S['Chain Reaction'] = { spell: { ai: 'wrath', *run(g, c) { const n = g.creatures().length, src = c.src; g.batch(() => { for (const o of g.creatures()) g.dmg(src, o, n); }); } } };
  S['Challenger Troll'] = { noGangBlocks: true };
  S['Champion of the Perished'] = { triggers: [entersOther(zombie, function* (g, c) { g.addCounter(c.src, '+1/+1'); })] };
  S["Chandra's Ignition"] = { spell: { targets: [T.myCreature], ai: 'bite', *run(g, c) { const a = c.t[0]; if (!a) return; const n = g.pow(a); g.batch(() => { for (const o of g.creatures()) if (o !== a) g.dmg(a, o, n); for (const q of g.opps(c.controller)) g.dmg(a, g.players[q], n); }); } } };
  S['Chaos Warp'] = { spell: { targets: [T.permanent], *run(g, c) {
    const o = c.t[0]; if (!o) return; const owner = o.owner;
    g.say(`${o.name} is shuffled into its owner's library.`);
    g.move(o, 'lib'); g.shuffleLib(owner);
    const top = yield* g.topCards(owner, 1, 'reveal');
    if (top[0] && top[0].def.types.some(t => ['Creature', 'Artifact', 'Enchantment', 'Land', 'Planeswalker'].includes(t))) { g.say(`Chaos Warp reveals ${top[0].name}, a permanent card.`); yield* g.enterBF(top[0], owner, { fromLib: true }); }
    else if (top[0]) g.say(`Chaos Warp reveals ${top[0].name}.`);
  } } };
  S['Chief of the Foundry'] = { statics: [{ f: mineOther((g, o) => g.isT(o, 'Artifact')), pt: [1, 1] }] };
  S['Cleansing Nova'] = { spell: { ai: 'wrath', modes: [{ text: 'Destroy all creatures', *run(g) { g.destroyAll(o => isC(g, o)); } }, { text: 'Destroy all artifacts and enchantments', *run(g) { g.destroyAll(o => g.isT(o, 'Artifact') || g.isT(o, 'Enchantment')); } }] } };
  S['Clifftop Lookout'] = { triggers: [etb(function* (g, c) {
    const pid = c.controller, p = g.players[pid];
    if (p.physical) { const pick = yield* g.pickCards(pid, p.hand.filter(x => x.def.types.includes('Land')), 'Reveal cards from the top of your physical library until a land. Which land? The rest go on the bottom.', 0, 1); if (pick[0]) yield* g.enterBF(pick[0], pid, { fromLib: true, tapped: true }); return; }
    const i = p.lib.findIndex(x => x.def.types.includes('Land')); if (i < 0) return;
    const land = p.lib[i]; const rest = p.lib.splice(0, i); p.lib.push(...g.shuffle(rest));
    yield* g.enterBF(land, pid, { tapped: true });
  })] };
  S['Collective Resistance'] = { spell: { modes: [{ text: 'Destroy target artifact', targets: [T.artifact], *run(g, c) { const o = g.cfg.v >= 5 ? c.t[0] : c.t.find(x => x && !g.isPlayer(x) && g.isT(x, 'Artifact')); g.destroy(o); } }, { text: 'Destroy target enchantment', targets: [T.enchantment], *run(g, c) { const o = g.cfg.v >= 5 ? c.t[0] : c.t.find(x => x && !g.isPlayer(x) && g.isT(x, 'Enchantment')); g.destroy(o); } }, { text: 'Target creature gains hexproof and indestructible', targets: [{ ...T.myCreature, ai: 'good' }], *run(g, c) { const o = g.cfg.v >= 5 ? c.t[0] : c.t.find(x => x && !g.isPlayer(x) && g.isCreature(x) && x.controller === c.controller); if (o) g.grant(o, ['Hexproof', 'Indestructible']); } }], aiMode: 'first' } };
  S['Colossal Majesty'] = { triggers: [upkeep(function* (g, c) { g.draw(c.controller); }, { cond: (g, s) => g.hasPower4(s.controller) })] };
  S["Commander's Sphere"] = { abilities: [sacDraw('')] };
  S['Consumed by Greed'] = { spell: { targets: [T.opponent, { ...T.gyCreature, opt: true, when: (g, c) => !(g.cfg.v >= 5) || !!c.gift }], *run(g, c) {
    const opp = c.t[0]; if (opp) { const list = greatest(g, g.creatures(opp.id)); const pick = yield* g.chooseObjs(opp.id, list, 'Sacrifice a creature with the greatest power.', 1, 1, { ai: 'sacrifice' }); if (pick[0]) g.sacrifice(pick[0]); }
    if (c.gift && c.t[1]) g.move(c.t[1], 'hand');
  }, aiGift: 'no' } };
  S['Consuming Corruption'] = { spell: { targets: [T.creature], *run(g, c) { const n = g.controlsSubLand(c.controller, 'Swamp'); g.dmg(c.src, c.t[0], n); g.gain(c.controller, n); } } };
  S['Count on Luck'] = { triggers: [upkeep(function* (g, c) { untilEOTPlay(g, yield* g.exileTop(c.controller, 1), c.controller); })] };
  S['Counterspell'] = { spell: { ai: 'counter', targets: [{ spell: true, text: 'Counter which spell?', ai: 'bad' }], *run(g, c) { const it = c.t[0] && g.stackItemOf(c.t[0]); if (it) g.counterItem(it); } } };
  S['Court of Grace'] = { triggers: [etb(function* (g, c) { g.becomeMonarch(c.controller); }), upkeep(function* (g, c) { if (g.monarch === c.controller) g.token(c.controller, 'Angel 4/4'); else g.token(c.controller, 'Spirit'); })] };
  S['Crucible of Fire'] = { statics: [{ f: mineAll(dragon), pt: [3, 3] }] };
  S['Cryptbreaker'] = { abilities: [{ mana: '{1}{B}', tap: true, discard: 1, text: 'Discard: create a Zombie', *run(g, c) { g.token(c.controller, 'Zombie'); }, ai: (g, s, pid) => (g.phase === 'main2' && g.active === pid && g.handSize(pid) >= 2 ? 3 : 0) }, { tapN: { n: 3, f: (g, x) => isC(g, x) && zombie(g, x), text: 'Tap three untapped Zombies.' }, text: 'Tap three Zombies: draw, lose 1', *run(g, c) { g.draw(c.controller); g.lose(c.controller, 1); }, ai: (g, s, pid) => (g.phase === 'end' && g.active !== pid ? 5 : 0) }] };
  S['Curious Altisaur'] = { triggers: [{ on: 'dmgPlayer', when: (g, s, e) => e.combat && e.src.controller === s.controller && e.src.zone === 'bf' && g.hasSub(e.src, 'Dinosaur'), *run(g, c) { g.draw(c.controller); } }] };
  S['Cursed Mirror'] = { asEnters: function* (g, o, pid) {
    const list = g.creatures();
    if (!list.length || !(yield* g.may(pid, 'Have Cursed Mirror become a copy of a creature until end of turn?', { ai: 'yes' }))) return;
    const pick = yield* g.chooseObjs(pid, list, 'Copy which creature?', 1, 1, { ai: 'best' });
    if (pick[0]) { o.copyDef = pick[0].copyDef || pick[0].def; o.copyTemp = true; g.touch(); }
  } };
  S['Cut a Deal'] = { spell: { ai: 'draw', *run(g, c) { const list = g.opps(c.controller); for (const q of list) g.draw(q); g.draw(c.controller, list.length); } } };
  S['Darksteel Juggernaut'] = { kw: ['MustAttack'], cda: (g, o) => { const n = g.count(o.controller, x => g.isT(x, 'Artifact')); return [n, n]; } };
  S['Day of Judgment'] = { spell: { ai: 'wrath', *run(g) { g.destroyAll(o => isC(g, o)); } } };
  S['Dazzling Angel'] = { triggers: [entersOther(isC, function* (g, c) { g.gain(c.controller, 1); })] };
  S['Death Baron'] = { statics: [{ f: (g, s, o) => o.controller === s.controller && isC(g, o) && (g.hasSub(o, 'Skeleton') || (o !== s && zombie(g, o))), pt: [1, 1], kw: ['Deathtouch'] }] };
  S['Defy Death'] = { spell: { targets: [T.gyCreature], *run(g, c) { const x = c.t[0]; if (!x) return; const isAngel = x.def.subs.includes('Angel'); yield* g.enterBF(x, c.controller); if (isAngel) g.addCounter(x, '+1/+1', 2); } } };
  S['Destroy Evil'] = { spell: { modes: [{ text: 'Destroy target creature with toughness 4 or greater', targets: [T.tough4], *run(g, c) { g.destroy(c.t[0]); } }, { text: 'Destroy target enchantment', targets: [T.enchantment], *run(g, c) { g.destroy(c.t[0]); } }] } };
  S['Diregraf Colossus'] = { selfCounters: (g, o) => g.players[o.controller].gy.filter(x => x.def.subs.includes('Zombie')).length, triggers: [onCast((g, card) => card.def.subs.includes('Zombie'), function* (g, c) { g.token(c.controller, 'Zombie', 1, { tapped: true }); })] };
  S['Dragon Tempest'] = { triggers: [enters((g, o) => isC(g, o) && g.has(o, 'Flying'), function* (g, c) { g.grant(c.ev.obj, ['Haste']); }), enters(dragon, function* (g, c) { const n = g.count(c.controller, x => isC(g, x) && dragon(g, x)); g.dmg(c.ev.obj, c.t[0], n); }, { targets: [T.any] })] };
  S["Dragon's Hoard"] = { triggers: [enters(dragon, function* (g, c) { g.addCounter(c.src, 'gold'); })], abilities: [{ tap: true, removeCounter: 'gold', text: 'Remove a gold counter: draw', *run(g, c) { g.draw(c.controller); }, ai: AI.mainLate }] };
  S["Dragonhawk, Fate's Tempest"] = { triggers: (() => {
    const run = function* (g, c) {
      const pid = c.controller, n = g.count(pid, o => isC(g, o) && g.pow(o) >= 4);
      const cards = yield* g.exileTop(pid, n);
      const endStepStarted = g.phase === 'end' || (g.cfg.v >= 4 && g.phase === 'cleanup');
      const currentEndStep = g.cfg.v >= 4 && g.active === pid && !endStepStarted;
      untilEOTPlay(g, cards, pid, currentEndStep ? g.turnNo : g.nextOwnTurn(pid));
      const afterTurn = g.active === pid && endStepStarted ? g.turnNo : g.turnNo - 1;
      if (cards.length) (g.delayedEnd = g.delayedEnd || []).push({ pid, afterTurn, label: 'Dragonhawk', *run(gg) { const left = cards.filter(x => x.zone === 'exile').length; if (left) for (const q of gg.opps(pid)) gg.dmg(c.src, gg.players[q], left * 2); } });
    };
    return [etb(run), attacks(run)];
  })() };
  S["Dragonlord's Servant"] = { costMod: costLess((g, card) => card.def.subs.includes('Dragon'), 1) };
  S['Dragonmaster Outcast'] = { triggers: [upkeep(function* (g, c) { g.token(c.controller, 'Dragon 5/5'); }, { cond: (g, s) => g.count(s.controller, o => g.isT(o, 'Land')) >= 6 })] };
  S['Dragonspeaker Shaman'] = { costMod: costLess((g, card) => card.def.subs.includes('Dragon'), 2) };
  S['Dragonstorm Globe'] = { entersCounters: (g, s, o) => (o.controller === s.controller && dragon(g, o) ? 1 : 0) };
  S['Drakuseth, Maw of Flames'] = { triggers: [attacks(function* (g, c) { const s = c.src; g.batch(() => { g.dmg(s, c.t[0], 4); g.dmg(s, c.t[1], 3); g.dmg(s, c.t[2], 3); }); }, { targets: [{ ...T.any, text: '4 damage to any target.' }, { ...T.any, text: '3 damage to another target.', opt: true, distinct: true }, { ...T.any, text: '3 damage to another target.', opt: true, distinct: true }] })] };
  S['Dungrove Elder'] = { cda: (g, o) => { const n = g.controlsSubLand(o.controller, 'Forest'); return [n, n]; } };
  const imprinted = (g, o) => { const x = o.imprint && g.obj(o.imprint); return x && (!(g.cfg.v >= 5) || (x.zone === 'exile' && (o.imprintZcc === undefined || x.zcc === o.imprintZcc))) ? x : null; };
  S['Duplicant'] = { cda: (g, o) => { const x = imprinted(g, o); return x && x.def.types.includes('Creature') ? [+(x.def.p) || 0, +(x.def.t) || 0] : [2, 4]; }, statics: [{ f: self, sub: (g, o) => { const x = imprinted(g, o); return x && (!(g.cfg.v >= 5) || x.def.types.includes('Creature')) ? x.def.subs : []; } }], triggers: [etb(function* (g, c) { const o = c.t[0]; if (o && (yield* g.may(c.controller, `Exile ${o.name} with Duplicant?`, { ai: 'yes' }))) { g.exile(o); if (!(g.cfg.v >= 5) || c.src.zone === 'bf') { c.src.imprint = o.id; c.src.imprintZcc = o.zcc; } g.touch(); } }, { targets: [{ text: 'You may exile target nontoken creature.', f: (g, o) => isC(g, o) && !o.token, ai: 'bad', opt: true }] })] };
  S['Elder Gargaroth'] = { triggers: (() => {
    const run = function* (g, c) {
      const a = yield* g.choose(c.controller, 'Elder Gargaroth: choose one.', [{ label: 'Create a 3/3 Beast' }, { label: 'Gain 3 life' }, { label: 'Draw a card' }], 1, 1, { force: true, ai: 'first' });
      if (a[0] === 0) g.token(c.controller, 'Beast'); else if (a[0] === 1) g.gain(c.controller, 3); else g.draw(c.controller);
    };
    return [attacks(run), { on: 'block', when: (g, s, e) => e.obj === s, run }];
  })() };
  S['Elemental Bond'] = { triggers: [enters((g, o) => isC(g, o) && g.pow(o) >= 3, function* (g, c) { g.draw(c.controller); })] };
  S['Emeria Shepherd'] = { triggers: [enters((g, o) => g.isT(o, 'Land'), function* (g, c) {
    const x = c.t[0]; if (!x) return;
    const plains = c.ev.obj && g.hasSub(c.ev.obj, 'Plains');
    if (plains && (yield* g.may(c.controller, `Return ${x.name} to the battlefield instead of hand?`, { ai: 'yes', card: x.id }))) yield* g.enterBF(x, c.controller);
    else g.move(x, 'hand');
  }, { targets: [{ zone: 'gy', own: true, opt: true, text: 'You may return a nonland permanent card from your graveyard.', f: (g, o) => o.def.types.some(t => ['Creature', 'Artifact', 'Enchantment'].includes(t)) && !o.def.types.includes('Land'), ai: 'bestCard' }] })] };
  S['Endless Atlas'] = { abilities: [drawAb('{2}', { tap: true, cond: (g, s, pid) => { const n = {}; for (const o of g.mine(pid, x => g.isT(x, 'Land'))) n[o.name] = (n[o.name] || 0) + 1; return Object.values(n).some(k => k >= 3); } })] };
  S['Endless Ranks of the Dead'] = { triggers: [upkeep(function* (g, c) { const n = g.count(c.controller, o => isC(g, o) && zombie(g, o)); g.token(c.controller, 'Zombie', Math.floor(n / 2)); })] };
  S['Eternal Taskmaster'] = { triggers: [attacks(function* (g, c) { const x = c.t[0]; if (!x) return; const cost = MTG.parseCost('{2}{B}'); if (g.canPay(c.controller, cost) && (yield* g.may(c.controller, `Pay {2}{B} to return ${x.name} to hand?`, { ai: 'yes', card: x.id }))) { g.pay(c.controller, cost); g.move(x, 'hand'); } }, { targets: [{ ...T.gyCreature, opt: true }] })] };
  S['Etherium Sculptor'] = { costMod: costLess((g, card) => isArtifactCard(card), 1) };
  S['Exemplar of Light'] = { triggers: [{ on: 'gain', when: (g, s, e) => e.player === s.controller, *run(g, c) { g.addCounter(c.src, '+1/+1'); } }, { on: 'counter', when(g, s, e) {
    if (e.obj !== s || e.type !== '+1/+1' || (s.exemplarTurn === g.turnNo && s.exemplarZcc === s.zcc)) return false;
    s.exemplarTurn = g.turnNo;
    s.exemplarZcc = s.zcc;
    return true;
  }, *run(g, c) { g.draw(c.controller); } }] };
  S['Exorcise'] = { spell: { targets: [{ text: 'Exile an artifact, enchantment, or creature with power 4 or greater.', f: (g, o) => g.isT(o, 'Artifact') || g.isT(o, 'Enchantment') || (isC(g, o) && g.pow(o) >= 4), ai: 'bad' }], *run(g, c) { g.exile(c.t[0]); } } };
  S["Ezuri's Predation"] = { spell: { ai: 'ezuri', *run(g, c) { const list = g.oppCreatures(c.controller); const toks = g.token(c.controller, 'Phyrexian Beast', list.length); list.forEach((o, i) => g.fight(toks[i], o)); } } };
  S['Fall from Favor'] = { spell: { targets: [{ ...T.oppCreature, text: T.creature.text, f: (g, o, c) => g.cfg.v >= 4 ? isC(g, o) : T.oppCreature.f(g, o, c) }] }, keepTapped: (g, s, o) => g.attached(s) === o && g.monarch !== o.controller, triggers: [etb(function* (g, c) { const t = g.attached(c.src) || (c.src.castInfo && c.src.castInfo.t[0]); if (t) g.tap(t); g.becomeMonarch(c.controller); })] };
  S['Fateful Absence'] = { spell: { targets: [T.creature], *run(g, c) { const o = c.t[0]; if (o) { const ctl = o.controller; g.destroy(o); g.investigate(ctl); } } } };
  S['Firemane Commando'] = { triggers: [{ on: 'attackAll', when: (g, s, e) => e.player === s.controller && e.attackers.length >= 2, *run(g, c) { g.draw(c.controller); } }, { on: 'attackAll', when: (g, s, e) => g.multi && e.player !== s.controller && e.attackers.length >= 2 && !e.attackers.some(id => e.defenders[id] === s.controller), *run(g, c) { g.draw(c.ev.player); } }] };
  S['Firespitter Whelp'] = { triggers: [onCast((g, card) => !crC(card) || card.def.subs.includes('Dragon'), function* (g, c) { for (const q of g.opps(c.controller)) g.dmg(c.src, g.players[q], 1); })] };
  S['Fleshbag Marauder'] = { triggers: [etb(function* (g, c) { for (const pid of g.apnap()) yield* g.sacChoose(pid, o => isC(g, o), 1, 'Sacrifice a creature (Fleshbag Marauder).'); })] };
  S['Forsaken Monument'] = { doubleC: true, statics: [{ f: mineAll((g, o) => g.v(o).colors.length === 0), pt: [2, 2] }], triggers: [onCast((g, card) => card.def.colors.length === 0, function* (g, c) { g.gain(c.controller, 2); })] };
  S['Foundry Inspector'] = { costMod: costLess((g, card) => isArtifactCard(card), 1) };
  S['Foundry of the Consuls'] = { abilities: [{ mana: '{5}', tap: true, sac: 'self', text: 'Create two Thopters', *run(g, c) { g.token(c.controller, 'Thopter', 2); }, ai: (g, s, pid) => (g.availableMana(pid) >= 11 ? 3 : 0) }] };
  S["Garruk's Packleader"] = { triggers: [entersOther((g, o) => isC(g, o) && g.pow(o) >= 3, function* (g, c) { if (yield* g.may(c.controller, 'Draw a card?', { ai: 'yes' })) g.draw(c.controller); })] };
  S["Garruk's Uprising"] = { statics: [{ f: mineAll(), kw: ['Trample'] }], triggers: [etb(function* (g, c) { if (g.hasPower4(c.controller)) g.draw(c.controller); }, { ifRes: (g, s) => g.hasPower4(s.controller) }), enters((g, o) => isC(g, o) && g.pow(o) >= 4, function* (g, c) { g.draw(c.controller); })] };
  S['Geier Reach Sanitarium'] = { abilities: [{ mana: '{2}', tap: true, text: 'Each player draws, then discards', *run(g, c) { for (const pid of g.apnap()) { g.draw(pid); } for (const pid of g.apnap()) yield* g.discard(pid, 1); }, ai: (g, s, pid) => (g.phase === 'end' && g.active !== pid && g.players[pid].gy.length ? 2 : 0) }] };
  S['Ghalta, Primal Hunger'] = { selfReduce: (g, card, pid) => { let n = 0; for (const o of g.creatures(pid)) n += Math.max(0, g.pow(o)); return n; } };
  S['Ghoulcaller Gisa'] = { abilities: [{ mana: '{B}', tap: true, text: 'Sacrifice a creature: make that many Zombies', sacFilter: (g, x, s) => x !== s && isC(g, x), *run(g, c) { const n = Math.max(0, c.sacrificed[0].p); g.token(c.controller, 'Zombie', n); }, sacAi: 'sacPower', ai: (g, s, pid) => globalThis.MTG_AI.sacForTokens(g, s, pid) }] };
  S['Giada, Font of Hope'] = { entersCounters: (g, s, o) => (o.controller === s.controller && angel(g, o) ? g.count(s.controller, x => x !== o && isC(g, x) && angel(g, x)) : 0), mana: [{ make: 'W', only: (g, card) => !!(card && card.def.subs.includes('Angel')) }] };
  S['Go for the Throat'] = { spell: { targets: [{ text: 'Destroy target nonartifact creature.', f: (g, o) => isC(g, o) && !g.isT(o, 'Artifact'), ai: 'bad' }], *run(g, c) { g.destroy(c.t[0]); } } };
  S['God-Eternal Bontu'] = { triggers: [etb(function* (g, c) {
    const list = g.mine(c.controller, o => o !== c.src);
    const pick = yield* g.chooseObjs(c.controller, list, 'Sacrifice any number of other permanents, then draw that many.', 0, list.length, { ai: 'bontu' });
    g.batch(() => pick.forEach(o => g.sacrifice(o)));
    g.draw(c.controller, pick.length);
  }), { on: 'ltb', when: (g, s, e) => e.obj === s && (e.to === 'gy' || e.to === 'exile'), *run(g, c) { const o = c.src; if ((o.zone === 'gy' || o.zone === 'exile') && (yield* g.may(c.controller, 'Put God-Eternal Bontu third from the top of your library?', { ai: 'yes', card: o.id }))) { g.move(o, 'lib', { third: true }); g.tell(c.controller, 'Put God-Eternal Bontu third from the top of your library.'); } } }] };
  S['Goddric, Cloaked Reveler'] = { statics: [{ f: self, cond: (g, s) => g.players[s.controller].nonlandEntered >= 2, setSub: ['Dragon'], base: [4, 4], kw: ['Flying'] }], abilities: [{ mana: '{R}', text: 'Dragons get +1/+0', cond: (g, s, pid) => g.players[pid].nonlandEntered >= 2, *run(g, c) { g.addTemp(g.creatures(c.controller).filter(o => dragon(g, o)), { pt: [1, 0] }); }, ai: AI.combatPump }] };
  S['Goldlust Triad'] = { triggers: [combatHitsPlayer(function* (g, c) { g.token(c.controller, 'Treasure'); }), attacks(function* (g, c) { yield* g.myriad(c.src); }, { ifNow: g => g.multi })] };
  S['Goreclaw, Terror of Qal Sisma'] = { costMod: costLess((g, card) => crC(card) && +(card.def.p || 0) >= 4, 2), triggers: [attacks(function* (g, c) { g.addTemp(g.creatures(c.controller).filter(o => g.pow(o) >= 4), { pt: [1, 1], kw: ['Trample'] }); })] };
  S['Graaz, Unstoppable Juggernaut'] = { statics: [{ f: (g, s, o) => o !== s && o.controller === s.controller && isC(g, o), sub: ['Juggernaut'], base: [5, 3] }, { f: (g, s, o) => o.controller === s.controller && isC(g, o) && g.hasSub(o, 'Juggernaut'), kw: ['MustAttack'] }] };
  S['Grasp of Fate'] = { triggers: [etb(function* (g, c) {
    if (c.src.zone !== 'bf' || c.src.zcc !== c.ev.graspZcc) return;
    for (const o of c.t) if (o) { (c.src.linkExile ||= []).push(o.id); g.exile(o); }
  }, { when(g, s, e) {
    if (e.obj !== s) return false;
    e.graspZcc = s.zcc;
    return true;
  }, targets: (g, c) => g.opps(c.controller).map(q => ({ text: g.multi ? `Exile up to one nonland permanent ${g.players[q].name} controls.` : 'Exile up to one nonland permanent an opponent controls.', opt: true, f: (gg, o) => o.controller === q && !gg.isT(o, 'Land'), ai: 'bad' })) })] };
  S['Grave Titan'] = { triggers: [etb(function* (g, c) { g.token(c.controller, 'Zombie', 2); }), attacks(function* (g, c) { g.token(c.controller, 'Zombie', 2); })] };
  S['Graveborn Muse'] = { triggers: [upkeep(function* (g, c) { const n = g.count(c.controller, o => isC(g, o) && zombie(g, o)); g.draw(c.controller, n); g.lose(c.controller, n); })] };
  S['Gravecrawler'] = { kw: ['CantBlock'], gyCast: (g, card, pid) => g.count(pid, o => isC(g, o) && zombie(g, o)) > 0 };
  S['Gray Merchant of Asphodel'] = { triggers: [etb(function* (g, c) {
    let n = 0; for (const o of g.mine(c.controller)) n += (o.def.costText || '').split('{B}').length - 1;
    let lost = 0; for (const q of g.opps(c.controller)) lost += g.lose(q, n); g.gain(c.controller, lost);
  })] };
  S['Harmonize'] = { spell: { ai: 'draw', *run(g, c) { g.draw(c.controller, 3); } } };
  S['Haven of the Spirit Dragon'] = { mana: [{ make: '*', only: (g, card) => !!(card && card.def.subs.includes('Dragon') && crC(card)) }, { make: 'C' }], abilities: [{ mana: '{2}', tap: true, sac: 'self', text: 'Return a Dragon card to hand', targets: [{ zone: 'gy', own: true, text: 'Choose a Dragon card in your graveyard.', f: (g, o) => o.def.subs.includes('Dragon'), ai: 'bestCard' }], *run(g, c) { if (c.t[0]) g.move(c.t[0], 'hand'); }, ai: (g, s, pid) => (g.handSize(pid) === 0 ? 3 : 0) }] };
  S["Hazoret's Monument"] = { costMod: costLess((g, card) => crC(card) && card.def.colors.includes('R'), 1), triggers: [onCast((g, card) => crC(card), function* (g, c) { if (g.handSize(c.controller) && (yield* g.may(c.controller, 'Discard a card to draw a card?', { ai: 'rummage' }))) { yield* g.discard(c.controller, 1); g.draw(c.controller); } })] };
  S['Headless Rider'] = { triggers: [{ on: 'dies', when: (g, s, e) => e.lki.controller === s.controller && g.lkSub(e.lki, 'Zombie') && !e.lki.token, *run(g, c) { g.token(c.controller, 'Zombie'); } }] };
  S['Hedron Archive'] = { abilities: [{ mana: '{2}', tap: true, sac: 'self', text: 'Sacrifice: draw two', *run(g, c) { g.draw(c.controller, 2); }, ai: (g, s, pid) => (g.handSize(pid) === 0 && AI.mainLate(g, s, pid) ? 3 : 0) }] };
  S['Hellkite Charger'] = { triggers: [attacks(function* (g, c) { const cost = MTG.parseCost('{5}{R}{R}'); if (g.canPay(c.controller, cost) && (yield* g.may(c.controller, 'Pay {5}{R}{R} to untap attackers and take another combat?', { ai: 'yes' }))) { g.pay(c.controller, cost); for (const e of g.combat.attackers) g.untap(g.obj(e.id)); g.extraCombats++; } })] };
  S['Herald of Eternal Dawn'] = { cantLose: true };
  S['Herald of War'] = { triggers: [attacks(function* (g, c) { g.addCounter(c.src, '+1/+1'); })], costMod: (g, s, card) => ((card.def.subs.includes('Angel') || card.def.subs.includes('Human')) ? (s.counters['+1/+1'] || 0) : 0) };
  S["Herald's Horn"] = { asEnters: chooseType(), costMod: (g, s, card) => (crC(card) && s.chosen && g.hasSub(card, s.chosen) ? 1 : 0), triggers: [upkeep(function* (g, c) { const type = c.src.chosen; yield* takeTopIf(g, c.controller, x => crC(x) && x.def.subs.includes(type), `${type} creature`); })] };
  function* takeTopIf(g, pid, f, what) {
    const p = g.players[pid];
    if (p.physical) { const pick = yield* g.pickCards(pid, p.hand.filter(f), `Look at the top card of your physical library. If it is a ${what}, pick it to put it in hand.`, 0, 1); if (pick[0]) { p.physLib--; p.physHand++; g.say(`${p.name} reveals ${pick[0].name}.`); } return; }
    const top = p.lib[0]; if (top && f(top) && (yield* g.may(pid, `Reveal ${top.name} and put it into your hand?`, { ai: 'yes', card: top.id }))) { p.lib.shift(); top.zone = 'hand'; p.hand.push(top); g.touch(); g.say(`${p.name} reveals ${top.name}.`); }
  }
  S['Heraldic Banner'] = { asEnters: function* (g, o, pid) { o.chosen = yield* g.chooseColor(pid, 'Choose a color for Heraldic Banner.'); }, statics: [{ f: (g, s, o) => o.controller === s.controller && isC(g, o) && g.v(o).colors.includes(s.chosen), pt: [1, 0] }], mana: [{ make: (g, o) => o.chosen || 'C' }] };
  S['Hit the Mother Lode'] = { spell: { ai: () => 9, *run(g, c) { const card = yield* discover(g, c.controller, 10); const mv = card ? card.def.cmc : 0; if (mv < 10) g.token(c.controller, 'Treasure', 10 - mv, { tapped: true }); } } };
  function* discover(g, pid, n) {
    const p = g.players[pid]; let card = null;
    if (p.physical) { const pick = yield* g.pickCards(pid, p.hand.filter(x => !x.def.types.includes('Land') && x.def.cmc <= n), `Discover ${n}: exile from the top of your physical library until a nonland card with mana value ${n} or less. Which card? The rest go on the bottom.`, 0, 1); card = pick[0]; if (card) g.move(card, 'exile', { fromLib: true }); }
    else { const rest = []; while (p.lib.length) { const x = p.lib[0]; g.move(x, 'exile', { fromLib: true }); if (!x.def.types.includes('Land') && x.def.cmc <= n) { card = x; break; } rest.push(x); } for (const r of g.shuffle(rest)) g.move(r, 'lib', { bottom: true }); }
    if (!card) return null;
    g.say(`${p.name} discovers ${card.name}.`);
    if (yield* g.may(pid, `Cast ${card.name} for free? If not, it goes to hand.`, { ai: 'yes', card: card.id })) yield* g.castFree(pid, card); else g.move(card, 'hand');
    return card;
  }
  S['Hulking Raptor'] = { triggers: [{ on: 'main1', when: (g, s, e) => e.player === s.controller, *run(g, c) { g.players[c.controller].pool.G += 2; g.touch(); g.say('Hulking Raptor adds {G}{G}.'); } }] };
  S['Ichor Wellspring'] = { triggers: [etb(function* (g, c) { g.draw(c.controller); }), { on: 'ltb', when: (g, s, e) => e.obj === s && e.to === 'gy', *run(g, c) { g.draw(c.ev.controller); } }] };
  S['Ilysian Caryatid'] = { mana: [{ make: '**', cond: (g, o, pid) => g.hasPower4(pid), anyTwo: true }, { make: '*' }] };
  S['Infernal Idol'] = { abilities: [{ mana: '{1}{B}{B}', tap: true, sac: 'self', text: 'Sacrifice: draw two, lose 2', *run(g, c) { g.draw(c.controller, 2); g.lose(c.controller, 2); }, ai: (g, s, pid) => (g.handSize(pid) <= 1 && AI.mainLate(g, s, pid) ? 3 : 0) }] };
  S['Inspiring Overseer'] = { triggers: [etb(function* (g, c) { g.gain(c.controller, 1); g.draw(c.controller); })] };
  S['Invoke the Divine'] = { spell: { targets: [T.artEnch], *run(g, c) { g.destroy(c.t[0]); g.gain(c.controller, 4); } } };
  S['Josu Vess, Lich Knight'] = { triggers: [etb(function* (g, c) { g.token(c.controller, 'Zombie Knight', 8); }, { ifNow: (g, s) => s.castInfo && s.castInfo.kicked })] };
  S['Kalitas, Traitor of Ghet'] = { kalitas: true, abilities: [{ mana: '{2}{B}', text: 'Sacrifice Vampire/Zombie: two +1/+1 counters', sacFilter: (g, x, s) => x !== s && (g.hasSub(x, 'Vampire') || zombie(g, x)), *run(g, c) { g.addCounter(c.src, '+1/+1', 2); }, ai: () => 0 }] };
  S['Kappa Cannoneer'] = { triggers: [enters((g, o, s) => o === s || g.isT(o, 'Artifact'), function* (g, c) { g.addCounter(c.src, '+1/+1'); g.grant(c.src, ['Unblockable']); })] };
  S["Kenrith's Transformation"] = { spell: { targets: [{ ...T.creature, ai: 'bad' }] }, statics: [{ f: tooled.eq, lose: true }, { f: tooled.eq, setSub: ['Elk'], color: ['G'], base: [3, 3], type: ['Creature'] }], triggers: [etb(function* (g, c) { g.draw(c.controller); })] };
  S['Lathliss, Dragon Queen'] = { triggers: [entersOther((g, o) => dragon(g, o) && !o.token, function* (g, c) { g.token(c.controller, 'Dragon 5/5'); })], abilities: [{ mana: '{1}{R}', text: 'Dragons get +1/+0', *run(g, c) { g.addTemp(g.creatures(c.controller).filter(o => dragon(g, o)), { pt: [1, 0] }); }, ai: AI.combatPump }] };
  S['Launch Mishap'] = { spell: { ai: 'counter', targets: [{ spell: true, text: 'Counter which creature spell?', f: (g, o) => crC(o), ai: 'bad' }], *run(g, c) { const it = c.t[0] && g.stackItemOf(c.t[0]); if (it) g.counterItem(it); g.token(c.controller, 'Thopter'); } } };
  S['Leyline Tyrant'] = { keepRed: true, triggers: [diesSelf(function* (g, c) {
    let max = 0; const one = MTG.parseCost('{R}');
    const probe = n => ({ ...MTG.parseCost(''), R: n });
    while (max < 30 && g.canPay(c.controller, probe(max + 1))) max++;
    if (!max) return;
    const n = yield { kind: 'number', player: c.controller, prompt: 'Leyline Tyrant dies: pay how much {R}? It deals that much damage to any target.', min: 0, max, ai: 'max' };
    if (!n) return;
    g.pay(c.controller, probe(n));
    const d = { controller: c.controller, src: c.src, t: [] };
    if (yield* g.chooseTargets([T.any], d)) g.dmg(c.src, d.t[0], n);
  })] };
  S['Lightning Bolt'] = { spell: { targets: [T.any], *run(g, c) { g.dmg(c.src, c.t[0], 3); } } };
  S["Liliana's Mastery"] = { statics: [{ f: mineAll(zombie), pt: [1, 1] }], triggers: [etb(function* (g, c) { g.token(c.controller, 'Zombie', 2); })] };
  S["Liliana's Reaver"] = { triggers: [combatHitsPlayer(function* (g, c) { yield* g.discard(c.ev.player, 1); g.token(c.controller, 'Zombie', 1, { tapped: true }); })] };
  S['Linvala, the Preserver'] = { triggers: [etb(function* (g, c) { g.gain(c.controller, 5); }, { ifNow: (g, s) => g.opps(s.controller).some(q => g.players[q].life > g.players[s.controller].life), intervening: true }), etb(function* (g, c) { g.token(c.controller, 'Angel 3/3'); }, { ifNow: (g, s) => g.opps(s.controller).some(q => g.creatures(q).length > g.creatures(s.controller).length), intervening: true })] };
  S['Loot, Exuberant Explorer'] = { extraLand: true, abilities: [{ mana: '{4}{G}{G}', tap: true, text: 'Look at top 6 for a creature', *run(g, c) { const lands = g.count(c.controller, o => g.isT(o, 'Land')); yield* g.lookTake(c.controller, 6, x => crC(x) && x.def.cmc <= lands, 'You may put a creature onto the battlefield.', 'bf'); }, ai: AI.mainLate }] };
  S['Lord of the Accursed'] = { statics: [{ f: mineOther(zombie), pt: [1, 1] }], abilities: [{ mana: '{1}{B}', tap: true, text: 'Zombies gain menace', *run(g, c) { g.addTemp(g.creatures().filter(o => zombie(g, o)), { kw: ['Menace'] }); }, ai: () => 0 }] };
  S['Lord of the Undead'] = { statics: [{ f: (g, s, o) => o !== s && isC(g, o) && zombie(g, o), pt: [1, 1] }], abilities: [{ mana: '{1}{B}', tap: true, text: 'Return a Zombie card to hand', targets: [{ zone: 'gy', own: true, text: 'Choose a Zombie card in your graveyard.', f: (g, o) => o.def.subs.includes('Zombie'), ai: 'bestCard' }], *run(g, c) { if (c.t[0]) g.move(c.t[0], 'hand'); }, ai: AI.mainLate }] };
  S['Lyra Dawnbringer'] = { statics: [{ f: mineOther(angel), pt: [1, 1], kw: ['Lifelink'] }] };
  S['Magmaquake'] = { spell: { ai: 'sweepX', aiX: 'sweep', *run(g, c) { const n = c.x, src = c.src; g.batch(() => { for (const o of g.creatures()) if (!g.has(o, 'Flying')) g.dmg(src, o, n); }); } } };
  S['Mana Geyser'] = { spell: { ai: (g, pid, card) => {
    // Their lands stay tapped through my turn. Worth it only when the extra mana pays for a card I couldn't otherwise cast.
    const open = g.availableMana(pid), after = open - card.def.cmc + g.opps(pid).reduce((a, q) => a + g.count(q, o => g.isT(o, 'Land') && o.tapped), 0);
    if (after <= open) return -1;
    const p = g.players[pid], wanted = c => !c.def.types.includes('Land') && (/\{X\}/.test(c.def.costText || '') || (c.def.cmc > open && c.def.cmc <= after));
    const taxed = p.command.some(c => { const n = c.def.cmc + 2 * p.cmdCasts; return n > open && n <= after; });
    return taxed || p.hand.some(c => c !== card && wanted(c)) ? 11 : -1;
  }, *run(g, c) { const n = g.opps(c.controller).reduce((a, q) => a + g.count(q, o => g.isT(o, 'Land') && o.tapped), 0); g.players[c.controller].pool.R += n; g.touch(); g.say(`Mana Geyser adds ${n} red mana.`); } } };
  S['Managorger Hydra'] = { triggers: [{ on: 'cast', *run(g, c) { g.addCounter(c.src, '+1/+1'); } }] };
  S["Marchesa's Decree"] = { triggers: [etb(function* (g, c) { g.becomeMonarch(c.controller); }), { on: 'attack', when: (g, s, e) => e.defender === s.controller, *run(g, c) { g.lose(c.ev.player, 1); } }] };
  S['Master Transmuter'] = { abilities: [{ mana: '{U}', tap: true, returnFilter: (g, x) => g.isT(x, 'Artifact'), text: 'Return an artifact: put an artifact from hand', *run(g, c) { const p = g.players[c.controller]; const pick = yield* g.pickCards(c.controller, p.hand.filter(isArtifactCard), 'You may put an artifact card from your hand onto the battlefield.', 0, 1, { ai: 'best' }); if (pick[0]) yield* g.enterBF(pick[0], c.controller); }, ai: (g, s, pid) => (g.players[pid].hand.some(x => isArtifactCard(x) && x.def.cmc >= 5) && !g.players[pid].physical && g.count(pid, x => g.isT(x, 'Artifact') && x.def.cmc <= 2) ? 6 : 0) }] };
  S['Master of Etherium'] = { cda: (g, o) => { const n = g.count(o.controller, x => g.isT(x, 'Artifact')); return [n, n]; }, statics: [{ f: mineOther((g, o) => g.isT(o, 'Artifact')), pt: [1, 1] }] };
  S['Mazemind Tome'] = { stateCheck: (g, o) => { if ((o.counters.page || 0) >= 4) { g.exile(o); g.gain(o.controller, 4); return true; } return false; }, abilities: [{ tap: true, text: 'Page counter: scry 1', *run(g, c) { g.addCounter(c.src, 'page'); yield* g.scry(c.controller, 1); }, ai: () => 0 }, { mana: '{2}', tap: true, text: 'Page counter: draw', *run(g, c) { g.addCounter(c.src, 'page'); g.draw(c.controller); }, ai: AI.mainLate }] };
  S['Memorial to Folly'] = { abilities: [{ mana: '{2}{B}', tap: true, sac: 'self', text: 'Return a creature card to hand', targets: [T.gyCreature], *run(g, c) { if (c.t[0]) g.move(c.t[0], 'hand'); }, ai: (g, s, pid) => (g.handSize(pid) <= 1 ? AI.mainLate(g, s, pid) : 0) }] };
  S['Merchant of Truth'] = { triggers: [{ on: 'dies', when: (g, s, e) => e.lki.controller === s.controller && !e.lki.token, *run(g, c) { g.investigate(c.controller); } }, { on: 'attack', when: (g, s, e) => e.player === s.controller && e.alone, *run(g, c) { const n = g.count(c.controller, o => g.hasSub(o, 'Clue')); if (n && c.ev.obj.zone === 'bf') g.pump(c.ev.obj, n, n); } }] };
  S['Metallic Mimic'] = { asEnters: chooseType('Choose a creature type for Metallic Mimic.'), statics: [{ f: self, sub: (g, o) => [o.chosen] }], entersCounters: (g, s, o) => (o.controller === s.controller && s.chosen && isC(g, o) && g.hasSub(o, s.chosen) ? 1 : 0) };
  S['Meteor Golem'] = { triggers: [etb(function* (g, c) { g.destroy(c.t[0]); }, { targets: [{ text: 'Destroy target nonland permanent an opponent controls.', f: (g, o, c) => o.controller !== c.controller && !g.isT(o, 'Land'), ai: 'bad' }] })] };
  S['Metropolis Reformer'] = { playerHexproof: true, triggers: [{ on: 'dmgObj', when: (g, s, e) => e.obj === s, *run(g, c) { g.gain(c.controller, c.ev.n); } }] };
  S['Midnight Reaper'] = { triggers: [{ on: 'dies', when: (g, s, e) => e.lki.controller === s.controller && !e.lki.token, *run(g, c) { g.dmg(c.src, g.players[c.controller], 1); g.draw(c.controller); } }] };
  S['Mind Stone'] = { abilities: [sacDraw('{1}', { tap: true })] };
  S["Mind's Eye"] = { triggers: [{ on: 'draw', when: (g, s, e) => e.player !== s.controller && g.phase !== 'cleanup', *run(g, c) { const cost = MTG.parseCost('{1}'); if (g.canPay(c.controller, cost) && (yield* g.may(c.controller, "Mind's Eye: pay {1} to draw a card?", { ai: 'yes' }))) { g.pay(c.controller, cost); g.draw(c.controller); } } }] };
  S['Minion of the Mighty'] = { triggers: [attacks(function* (g, c) {
    let total = 0; for (const e of g.combat.attackers) total += g.pow(g.obj(e.id));
    if (total < 6) return;
    const p = g.players[c.controller];
    const pick = yield* g.pickCards(c.controller, p.hand.filter(x => crC(x) && x.def.subs.includes('Dragon')), 'You may put a Dragon from hand onto the battlefield tapped and attacking.', 0, 1, { ai: 'best' });
    if (pick[0]) yield* g.enterBF(pick[0], c.controller, { tapped: true, attacking: true });
  })] };
  S['Mire Triton'] = { triggers: [etb(function* (g, c) { yield* g.mill(c.controller, 2); g.gain(c.controller, 2); })] };
  // Only possible with three or more players: an attacker can be sent at someone else.
  S['Misleading Signpost'] = { triggers: [etb(function* (g, c) {
    const e = c.t[0] && g.attackEntry(c.t[0]); if (!e) return;
    const a = c.t[0], to = g.opps(a.controller).filter(q => q !== e.defender).sort((x, y) => (x === c.controller) - (y === c.controller));
    if (!to.length) return;
    const pick = yield* g.choose(c.controller, `Misleading Signpost: who does ${a.name} attack now?`, [...to.map(q => ({ label: g.players[q].name, player: q })), { label: `Keep attacking ${g.players[e.defender].name}` }], 1, 1, { force: true, ai: 'first' });
    const q = to[pick[0]]; if (q === undefined) return;
    e.defender = q; g.touch(); g.say(`${a.name} now attacks ${g.players[q].name}.`, 'attack');
  }, { ifNow: g => g.multi && g.phase === 'attackers' && !!g.combat && g.combat.attackers.length > 0, targets: [{ text: 'Choose an attacking creature to redirect.', opt: true, f: (g, o) => g.attacking(o), ai: 'bad' }] })] };
  S['Moan of the Unhallowed'] = { spell: { ai: 'token', *run(g, c) { g.token(c.controller, 'Zombie', 2); } } };
  S['Monstrous Onslaught'] = { spell: { ai: 'onslaught', targets: [{ text: 'Choose creatures to split the damage among.', f(g, o, c) {
    // The target selection runs during casting even when the spell is cast for free.
    if (g.cfg.v >= 4 && c.src?.zone === 'stack-pending' && c.onslaughtPower === undefined) c.onslaughtPower = g.maxPower(c.controller);
    return isC(g, o);
  }, n: 6, min: 0, ai: 'badMany' }], *run(g, c) {
    let left = c.onslaughtPower ?? g.maxPower(c.controller);
    const list = c.t[0] || [];
    for (let i = 0; i < list.length && left > 0; i++) {
      const o = list[i];
      const n = i === list.length - 1 ? left : yield { kind: 'number', player: c.controller, prompt: `Damage to ${o.name}? (${left} left)`, min: 0, max: left, ai: 'lethal', obj: o.id };
      g.dmg(c.src, o, n); left -= n;
    }
  } } };
  S['Mosswort Bridge'] = { triggers: [hideaway(4)], abilities: [playHidden('{G}', (g, s, pid) => { let t = 0; for (const o of g.creatures(pid)) t += Math.max(0, g.pow(o)); return t >= 10; })] };
  S['Mutilate'] = { spell: { ai: 'mutilate', *run(g, c) { const n = g.controlsSubLand(c.controller, 'Swamp'); g.addTemp(g.creatures(), { pt: [-n, -n] }); } } };
  S['Myr Battlesphere'] = { triggers: [etb(function* (g, c) { g.token(c.controller, 'Myr', 4); }), attacks(function* (g, c) {
    const list = g.mine(c.controller, o => !o.tapped && isC(g, o) && g.hasSub(o, 'Myr'));
    if (!list.length) return;
    const pick = yield* g.chooseObjs(c.controller, list, 'Tap any number of untapped Myr to pump and burn.', 0, list.length, { ai: 'all' });
    pick.forEach(o => g.tap(o)); const n = pick.length;
    if (!n) return;
    const samePermanent = c.src.zone === 'bf' && c.src.zcc === c.ev.battlesphereZcc;
    if (samePermanent) g.pump(c.src, n, 0);
    const lki = samePermanent ? undefined : c.src.lastLki;
    const source = samePermanent ? c.src : { ...c.src, zone: 'none', controller: lki?.controller ?? c.controller };
    const defender = g.players[c.ev.defender ?? g.opp(c.controller)];
    if (defender && !defender.out) g.dmg(source, defender, n, { lki });
  }, { when(g, s, e) {
    if (e.obj !== s) return false;
    e.battlesphereZcc = s.zcc;
    return true;
  } })] };
  S['Myr Retriever'] = { triggers: [diesSelf(function* (g, c) { if (c.t[0]) g.move(c.t[0], 'hand'); }, { targets: (g, c) => [{ zone: 'gy', own: true, text: 'Return another artifact card to hand.', f: (gg, o) => isArtifactCard(o) && o !== c.src, ai: 'bestCard' }] })] };
  S['Necrotic Hex'] = { spell: { ai: 'hex', *run(g, c) { for (const pid of g.apnap()) yield* g.sacChoose(pid, o => isC(g, o), 6, 'Sacrifice six creatures.'); g.token(c.controller, 'Zombie', 6, { tapped: true }); } } };
  S['Negate'] = { spell: { ai: 'counter', targets: [{ spell: true, text: 'Counter which noncreature spell?', f: (g, o) => !crC(o), ai: 'bad' }], *run(g, c) { const it = c.t[0] && g.stackItemOf(c.t[0]); if (it) g.counterItem(it); } } };
  S['Nettlecyst'] = { statics: [eqStatic({ pt: (g, s) => { const n = g.count(s.controller, o => g.isT(o, 'Artifact') || g.isT(o, 'Enchantment')); return [n, n]; } })], triggers: [LW] };
  S["Nevinyrral's Disk"] = { abilities: [{ mana: '{1}', tap: true, text: 'Destroy all artifacts, creatures, and enchantments', *run(g, c) { g.destroyAll(o => g.isT(o, 'Artifact') || isC(g, o) || g.isT(o, 'Enchantment')); }, ai: (g, s, pid) => { const me = g.creatures(pid).reduce((a, o) => a + g.pow(o), 0); const op = g.oppCreatures(pid).reduce((a, o) => a + g.pow(o), 0); return g.active === pid && g.phase === 'main1' && op >= me + 8 ? 9 : 0; } }] };
  S["Night's Whisper"] = { spell: { ai: 'draw', *run(g, c) { g.draw(c.controller, 2); g.lose(c.controller, 2); } } };
  S['Nogi, Draco-Zealot'] = { costMod: costLess((g, card) => card.def.subs.includes('Dragon'), 1), triggers: [attacks(function* (g, c) { g.addTemp(c.src, { setSub: ['Dragon'], base: [5, 5], kw: ['Flying'] }); }, { ifNow: (g, s) => g.count(s.controller, o => isC(g, o) && dragon(g, o)) >= 3, intervening: true })] };
  S["Norn's Choirmaster"] = { triggers: [{ on: 'etb', when: (g, s, e) => e.controller === s.controller && e.obj.commander, *run(g, c) { yield* g.proliferate(c.controller); } }, { on: 'attack', when: (g, s, e) => e.player === s.controller && e.obj.commander, *run(g, c) { yield* g.proliferate(c.controller); } }] };
  S['Noxious Ghoul'] = { triggers: [{ on: 'etb', when: (g, s, e) => e.obj === s || (isC(g, e.obj) && zombie(g, e.obj)), *run(g, c) { g.addTemp(g.creatures().filter(o => !zombie(g, o)), { pt: [-1, -1] }); } }] };
  S['Open the Graves'] = { triggers: [{ on: 'dies', when: (g, s, e) => e.lki.controller === s.controller && !e.lki.token, *run(g, c) { g.token(c.controller, 'Zombie'); } }] };
  S['Orb of Dragonkind'] = { mana: [{ make: g => (g.cfg.v >= 4 ? '**' : '*'), net: true, only: (g, card, ctx) => (card ? (g.cfg.v >= 4 ? g.hasSub(card, 'Dragon') : card.def.subs.includes('Dragon')) : !!(g.cfg.v >= 4 && ctx && ctx.ability && ctx.src && dragon(g, ctx.src))), payOne: true }], abilities: [{ mana: '{R}', tap: true, sac: 'self', text: 'Look at top 7 for a Dragon', *run(g, c) { yield* g.lookTake(c.controller, 7, x => x.def.subs.includes('Dragon'), 'You may take a Dragon card.'); }, ai: (g, s, pid) => (g.handSize(pid) <= 1 && AI.mainLate(g, s, pid) ? 3 : 0) }] };
  S['Outpost Siege'] = { asEnters: function* (g, o, pid) { const a = yield* g.choose(pid, 'Outpost Siege: choose one.', [{ label: 'Khans: exile the top card each upkeep and you may play it' }, { label: 'Dragons: when your creature leaves, deal 1 damage' }], 1, 1, { force: true, ai: 'first' }); o.chosen = a[0] === 0 ? 'Khans' : 'Dragons'; }, triggers: [{ on: 'upkeep', when: (g, s, e) => e.player === s.controller && s.chosen === 'Khans', *run(g, c) { untilEOTPlay(g, yield* g.exileTop(c.controller, 1), c.controller); } }, { on: 'ltb', when: (g, s, e) => s.chosen === 'Dragons' && e.lki.controller === s.controller && e.lki.types.has('Creature'), targets: [T.any], *run(g, c) { g.dmg(c.src, c.t[0], 1); } }] };
  S['Oversold Cemetery'] = { triggers: [upkeep(function* (g, c) { if (c.t[0]) g.move(c.t[0], 'hand'); }, { cond: (g, s) => g.players[s.controller].gy.filter(crC).length >= 4, targets: [{ ...T.gyCreature, opt: true }] })] };
  S['Overwhelming Stampede'] = { spell: { ai: 'overrun', *run(g, c) { const n = g.maxPower(c.controller); g.addTemp(g.creatures(c.controller), { pt: [n, n], kw: ['Trample'] }); } } };
  S['Padeem, Consul of Innovation'] = { statics: [{ f: (g, s, o) => o.controller === s.controller && g.isT(o, 'Artifact'), kw: ['Hexproof'] }], triggers: [upkeep(function* (g, c) { g.draw(c.controller); }, { cond: (g, s) => { const m = pid => Math.max(-1, ...g.mine(pid, o => g.isT(o, 'Artifact')).map(o => g.v(o).cmc)); const mine = m(s.controller); return mine >= 0 && g.opps(s.controller).every(q => mine >= m(q)); } })] };
  S['Paradise Druid'] = { statics: [{ f: (g, s, o) => o === s && !s.tapped, kw: ['Hexproof'] }] };
  S['Parapet Thrasher'] = { triggers: [{ on: 'dmgPlayer', when: (g, s, e) => e.combat && e.src.controller === s.controller && e.src.zone === 'bf' && dragon(g, e.src) && s.thrashStep !== g.turnNo + ':' + g.phase, ifNow: (g, s) => { s.thrashStep = g.turnNo + ':' + g.phase; return true; }, *run(g, c) {
    const src = c.src; src.thrashUsed = src.thrashTurn === g.turnNo ? (src.thrashUsed || []) : []; src.thrashTurn = g.turnNo;
    const hit = c.ev.player, others = g.opps(c.controller).filter(q => q !== hit);
    const opts = [{ k: 'a', label: 'Destroy an artifact that opponent controls' }, ...(g.multi && others.length ? [{ k: 'b', label: 'Deal 4 damage to each other opponent' }] : []), { k: 'c', label: 'Exile the top card; you may play it this turn' }].filter(o => !src.thrashUsed.includes(o.k));
    if (!opts.length) return;
    const a = yield* g.choose(c.controller, 'Parapet Thrasher: choose one.', opts, 1, 1, { force: true, ai: 'first' });
    const k = opts[a[0]].k; src.thrashUsed.push(k);
    if (k === 'a') { const d = { controller: c.controller, src, t: [] }; if (yield* g.chooseTargets([{ ...T.artifact, f: (gg, o) => gg.isT(o, 'Artifact') && (g.multi ? o.controller === hit : o.controller !== c.controller) }], d)) g.destroy(d.t[0]); }
    else if (k === 'b') g.batch(() => { for (const q of others) g.dmg(src, g.players[q], 4); });
    else untilEOTPlay(g, yield* g.exileTop(c.controller, 1), c.controller);
  } }] };
  S['Patchwork Banner'] = { asEnters: chooseType(), statics: [typedPump([1, 1])] };
  S['Phyrexian Arena'] = { triggers: [upkeep(function* (g, c) { g.draw(c.controller); g.lose(c.controller, 1); })] };
  S['Propaganda'] = { attackTaxPer: () => 2 };
  S['Psychosis Crawler'] = { cda: (g, o) => { const n = g.handSize(o.controller); return [n, n]; }, triggers: [{ on: 'draw', when: (g, s, e) => e.player === s.controller, *run(g, c) { for (const q of g.opps(c.controller)) g.lose(q, 1); } }] };
  S['Pugnacious Hammerskull'] = { triggers: [attacks(function* (g, c) { g.addCounter(c.src, 'stun'); }, { ifNow: (g, s) => !g.mine(s.controller, o => o !== s && isC(g, o) && g.hasSub(o, 'Dinosaur')).length })] };
  S['Pull from Tomorrow'] = { spell: { ai: 'drawX', *run(g, c) { g.draw(c.controller, c.x); yield* g.discard(c.controller, 1); } } };
  S['Radiant Fountain'] = { triggers: [etb(function* (g, c) { g.gain(c.controller, 2); })] };
  S['Ram Through'] = { spell: { targets: [T.myCreature, T.oppCreature], ai: 'bite', *run(g, c) {
    const a = c.t[0], b = c.t[1]; if (!a || !b) return;
    const n = g.pow(a);
    if (g.has(a, 'Trample')) { const lethal = g.has(a, 'Deathtouch') ? 1 : Math.max(0, g.tou(b) - b.damage); g.dmg(a, b, Math.min(n, lethal)); if (n > lethal) g.dmg(a, g.players[b.controller], n - lethal); }
    else g.dmg(a, b, n);
  } } };
  S['Rapacious Dragon'] = { triggers: [etb(function* (g, c) { g.token(c.controller, 'Treasure', 2); })] };
  S['Razorlash Transmogrant'] = { kw: ['CantBlock'], abilities: [{ zone: 'gy', costFn: (g, o, pid) => MTG.parseCost(g.opps(pid).some(q => g.count(q, x => g.isT(x, 'Land') && !g.v(x).supers.has('Basic')) >= 4) ? '{B}{B}' : '{4}{B}{B}'), text: 'Return Razorlash Transmogrant from graveyard', *run(g, c) { if (c.src.zone === 'gy') yield* g.enterBF(c.src, c.controller, { counters: 1 }); }, ai: AI.mainLate }] };
  S['Regal Imperiosaur'] = { statics: [{ f: mineOther((g, o) => g.hasSub(o, 'Dinosaur')), pt: [1, 1] }] };
  S['Research Thief'] = { triggers: [{ on: 'dmgPlayer', when: (g, s, e) => e.combat && e.src.controller === s.controller && e.src.zone === 'bf' && g.isT(e.src, 'Artifact') && g.isCreature(e.src), *run(g, c) { g.draw(c.controller); } }] };
  S['Reya Dawnbringer'] = { triggers: [upkeep(function* (g, c) { if (c.t[0]) yield* g.enterBF(c.t[0], c.controller); }, { targets: [{ ...T.gyCreature, opt: true }] })] };
  S['Rhonas the Indomitable'] = { attackIf: (g, o) => g.creatures(o.controller).some(x => x !== o && g.pow(x) >= 4), abilities: [{ mana: '{2}{G}', text: 'Another creature gets +2/+0 and trample', targets: [{ text: 'Another target creature.', f: (g, o, c) => isC(g, o) && o !== c.src, ai: 'good' }], *run(g, c) { g.pump(c.t[0], 2, 0, ['Trample']); }, ai: (g, s, pid) => (g.phase === 'begincombat' && g.active === pid && g.creatures(pid).some(o => o !== s && g.pow(o) === 2 || g.pow(o) === 3) ? 3 : 0) }] };
  S["Rhonas's Monument"] = { costMod: costLess((g, card) => crC(card) && card.def.colors.includes('G'), 1), triggers: [onCast((g, card) => crC(card), function* (g, c) { g.pump(c.t[0], 2, 2, ['Trample']); }, { targets: [T.myCreature] })] };
  S['Righteous Valkyrie'] = { statics: [{ f: mineAll(), cond: (g, s) => g.players[s.controller].life >= 47, pt: [2, 2] }], triggers: [entersOther((g, o) => angel(g, o) || g.hasSub(o, 'Cleric'), function* (g, c) { g.gain(c.controller, g.tou(c.ev.obj)); })] };
  S['Ripjaw Raptor'] = { triggers: [{ on: 'dmgObj', when: (g, s, e) => e.obj === s, *run(g, c) { g.draw(c.controller); } }] };
  S["Rishkar's Expertise"] = { spell: { ai: (g, pid) => { const n = g.maxPower(pid); return n >= 3 ? 4 + n * 1.5 : -1; }, *run(g, c) {
    g.draw(c.controller, g.maxPower(c.controller));
    const p = g.players[c.controller];
    const list = p.hand.filter(x => !x.def.types.includes('Land') && x.def.cmc <= 5);
    const pick = yield* g.pickCards(c.controller, list, 'You may cast a spell with mana value 5 or less for free.', 0, 1, { ai: 'best' });
    if (pick[0]) yield* g.castFree(c.controller, pick[0]);
  } } };
  S['Rishkar, Peema Renegade'] = { rishkarGrant: true, triggers: [etb(function* (g, c) { for (const o of c.t[0] || []) g.addCounter(o, '+1/+1'); }, { targets: [{ ...T.creature, text: 'Up to two creatures get a +1/+1 counter.', n: 2, min: 0, ai: 'goodMany' }] })] };
  S["Rogue's Passage"] = { abilities: [{ mana: '{4}', tap: true, text: 'Target creature cannot be blocked', targets: [{ text: 'Choose a creature.', f: isC, ai: 'good' }], *run(g, c) { g.grant(c.t[0], ['Unblockable']); }, ai: (g, s, pid) => (g.phase === 'begincombat' && g.active === pid && g.availableMana(pid) >= 7 ? 3 : 0) }] };
  S['Sai, Master Thopterist'] = { triggers: [onCast((g, card) => isArtifactCard(card), function* (g, c) { g.token(c.controller, 'Thopter'); })], abilities: [{ mana: '{1}{U}', text: 'Sacrifice two artifacts: draw', sacFilter: (g, x) => g.isT(x, 'Artifact'), sacN: 2, *run(g, c) { g.draw(c.controller); }, ai: (g, s, pid) => (g.phase === 'main2' && g.active === pid && g.mine(pid, o => o.token && g.isT(o, 'Artifact')).length >= 4 ? 2 : 0) }] };
  S['Sarkhan, Dragon Ascendant'] = { triggers: [etb(function* (g, c) {
    const p = g.players[c.controller];
    const hasOnBf = g.count(c.controller, o => dragon(g, o)) > 0;
    const inHand = p.hand.filter(x => x.def.subs.includes('Dragon'));
    if ((hasOnBf || inHand.length) && (yield* g.may(c.controller, 'Behold a Dragon to create a Treasure?', { ai: 'yes' }))) g.token(c.controller, 'Treasure');
  }), entersOther(dragon, function* (g, c) { g.addCounter(c.src, '+1/+1'); g.addTemp(c.src, { sub: ['Dragon'], kw: ['Flying'] }); })] };
  S['Scavenger Grounds'] = { abilities: [{ mana: '{2}', tap: true, text: 'Sacrifice a Desert: exile all graveyards', sacFilter: (g, x) => g.hasSub(x, 'Desert'), *run(g, c) { for (const p of g.players) for (const x of p.gy.slice()) g.move(x, 'exile'); }, ai: () => 0 }] };
  S['Scavenging Ooze'] = { abilities: [{ mana: '{G}', text: 'Exile a card from a graveyard', targets: [{ ...T.gyAny, ai: 'oopsCreature' }], *run(g, c) { const x = c.t[0]; if (!x) return; const cr = crC(x); g.exile(x); if (cr) { g.addCounter(c.src, '+1/+1'); g.gain(c.controller, 1); } }, ai: (g, s, pid) => (g.players.some(p => p.gy.some(crC)) && AI.mainLate(g, s, pid) ? 5 : 0) }] };
  S['Scourge of Valkas'] = { triggers: [enters((g, o, s) => o === s || dragon(g, o), function* (g, c) { const n = g.count(c.controller, x => isC(g, x) && dragon(g, x)); g.dmg(c.ev.obj, c.t[0], n); }, { targets: [T.any] })], abilities: [{ mana: '{R}', text: '+1/+0', *run(g, c) { g.pump(c.src, 1, 0); }, ai: AI.combatPump }] };
  const mostLife = (g, pid) => pid !== undefined && g.live().every(p => g.players[pid].life >= p.life);
  S['Scourge of the Throne'] = { triggers: [attacks(function* (g, c) { g.addCounter(c.src, '+1/+1'); }, { ifNow: (g, s, e) => mostLife(g, e.defender) }), attacks(function* (g, c) { c.src.throneTurn = g.turnNo; for (const e of g.combat.attackers) g.untap(g.obj(e.id)); g.extraCombats++; }, { ifNow: (g, s, e) => s.throneTurn !== g.turnNo && mostLife(g, e.defender), ifRes: (g, s) => { const a = g.attackEntry(s); return !!a && mostLife(g, a.defender); } })] };
  S['Scrapshooter'] = { triggers: [etb(function* (g, c) { g.destroy(c.t[0]); }, { ifNow: (g, s) => s.castInfo && s.castInfo.gift, targets: [{ text: 'Destroy an artifact or enchantment an opponent controls.', f: (g, o, c) => (g.isT(o, 'Artifact') || g.isT(o, 'Enchantment')) && o.controller !== c.controller, ai: 'bad' }] })], spell: { aiGift: 'ifArtEnch' } };
  S['Scrawling Crawler'] = { triggers: [upkeep(function* (g, c) { for (const pid of g.apnap()) g.draw(pid); }), { on: 'draw', when: (g, s, e) => e.player !== s.controller, *run(g, c) { g.lose(c.ev.player, 1); } }] };
  S['Search the Premises'] = { triggers: [{ on: 'attack', when: (g, s, e) => e.defender === s.controller, *run(g, c) { g.investigate(c.controller); } }] };
  S['Secret Rendezvous'] = { spell: { ai: 'draw', targets: [T.opponent], *run(g, c) { g.draw(c.controller, 3); if (c.t[0]) g.draw(c.t[0].id, 3); } } };
  S['Sephara, Sky\'s Blade'] = { statics: [{ f: mineOther((g, o) => g.has(o, 'Flying')), kw: ['Indestructible'], second: true }], altCost: { mana: MTG.parseCost('{W}'), can: (g, card, pid) => g.cfg.v >= 4 ? g.canPayWithChoice(pid, g.spellCost(pid, card, { alt: MTG.parseCost('{W}') }), g.payCtx(card), g.mine(pid, o => isC(g, o) && !o.tapped && g.has(o, 'Flying')), 4) : g.count(pid, o => isC(g, o) && !o.tapped && g.has(o, 'Flying')) >= 4, *extra(g, c) { if (g.cfg.v >= 4) return yield* g.planTapCost(c, o => isC(g, o) && !o.tapped && g.has(o, 'Flying'), 4, 'Tap four flying creatures.'); const list = g.mine(c.controller, o => isC(g, o) && !o.tapped && g.has(o, 'Flying')); const pick = yield* g.chooseObjs(c.controller, list, 'Tap four flying creatures.', 4, 4, { ai: 'tapCost' }); pick.forEach(o => g.tap(o)); } } };
  S['Seraph Sanctuary'] = { triggers: [etb(function* (g, c) { g.gain(c.controller, 1); }), enters(angel, function* (g, c) { g.gain(c.controller, 1); })] };
  S['Seraph of the Sword'] = { preventCombatToSelf: true };
  S['Serra Avenger'] = { castIf: (g, card, pid) => g.players[pid].turnsTaken > 3 };
  S['Shamanic Revelation'] = { spell: { ai: (g, pid) => { const n = g.creatures(pid).length; return n >= 2 ? 4 + n * 1.5 : -1; }, *run(g, c) { g.draw(c.controller, g.creatures(c.controller).length); g.gain(c.controller, 4 * g.count(c.controller, o => isC(g, o) && g.pow(o) >= 4)); } } };
  S['Shimmer Dragon'] = { statics: [{ f: self, cond: (g, s) => g.count(s.controller, o => g.isT(o, 'Artifact')) >= 4, kw: ['Hexproof'] }], abilities: [{ tapN: { n: 2, f: (g, x) => g.isT(x, 'Artifact'), text: 'Tap two untapped artifacts.' }, text: 'Tap two artifacts: draw', *run(g, c) { g.draw(c.controller); }, ai: (g, s, pid) => (g.phase === 'end' && g.active !== pid ? 6 : 0) }] };
  S['Shimmer Myr'] = { flashFor: (g, s, card) => isArtifactCard(card) };
  S['Shivan Devastator'] = { xCounters: true, spell: { aiX: 'max' } };
  S['Sign in Blood'] = { spell: { ai: 'draw', targets: [{ ...T.player, ai: 'selfPlayer' }], *run(g, c) { if (c.t[0]) { g.draw(c.t[0].id, 2); g.lose(c.t[0].id, 2); } } } };
  S['Skyline Despot'] = { triggers: [etb(function* (g, c) { g.becomeMonarch(c.controller); }), upkeep(function* (g, c) { g.token(c.controller, 'Dragon 5/5'); }, { cond: (g, s) => g.monarch === s.controller })] };
  const skyHit = function* (g, c) { g.dmg(c.src, c.t[0], 3); };
  const oppCr = { text: 'Deal 3 damage to a creature an opponent controls.', f: (g, o, c) => isC(g, o) && o.controller !== c.controller, ai: 'bad' };
  S['Skysovereign, Consul Flagship'] = { triggers: [etb(skyHit, { targets: [oppCr] }), attacks(skyHit, { targets: [oppCr] })] };
  S['Soul-Guide Lantern'] = { triggers: [etb(function* (g, c) { if (c.t[0]) g.exile(c.t[0]); }, { targets: [{ ...T.gyAny, opt: true }] })], abilities: [{ tap: true, sac: 'self', text: "Exile opponent's graveyard", *run(g, c) { for (const q of g.opps(c.controller)) for (const x of g.players[q].gy.slice()) g.move(x, 'exile'); }, ai: (g, s, pid) => (g.opps(pid).reduce((a, q) => a + g.players[q].gy.filter(crC).length, 0) >= 5 ? 3 : 0) }, sacDraw('{1}', { tap: true })] };
  S['Soulless One'] = { cda: (g, o) => { let n = g.creatures().filter(x => zombie(g, x)).length; for (const p of g.players) n += p.gy.filter(x => x.def.subs.includes('Zombie')).length; return [n, n]; } };
  S['Speaker of the Heavens'] = { abilities: [{ tap: true, sorcery: true, text: 'Create a 4/4 Angel', cond: (g, s, pid) => g.players[pid].life >= 47, *run(g, c) { g.token(c.controller, 'Angel 4/4'); }, ai: () => 8 }] };
  S['Spinerock Knoll'] = { triggers: [hideaway(4)], abilities: [playHidden('{R}', (g, s, pid) => g.opps(pid).some(q => g.players[q].dmgTakenThisTurn >= 7))] };
  S['Spit Flame'] = { spell: { targets: [T.creature], *run(g, c) { g.dmg(c.src, c.t[0], 4); } }, gyTrig: true, triggers: [{ fromGy: true, on: 'etb', when: (g, s, e) => e.controller === s.owner && e.obj.zone === 'bf' && dragon(g, e.obj), *run(g, c) { const cost = MTG.parseCost('{R}'); if (c.src.zone === 'gy' && g.canPay(c.controller, cost) && (yield* g.may(c.controller, 'Pay {R} to return Spit Flame to hand?', { ai: 'yes', card: c.src.id }))) { g.pay(c.controller, cost); g.move(c.src, 'hand'); } } }] };
  S['Starnheim Aspirant'] = { costMod: costLess((g, card) => card.def.subs.includes('Angel'), 2) };
  S['Steel Hellkite'] = { abilities: [{ mana: '{2}', text: '+1/+0', *run(g, c) { g.pump(c.src, 1, 0); }, ai: AI.combatPump }, { xCost: true, once: true, text: 'Destroy permanents with mana value X', aiX: 'hellkite', cond: (g, s) => s.dmgPlayers && Object.values(s.dmgPlayers).includes(g.turnNo), *run(g, c) { const src = c.src; const hit = Object.keys(src.dmgPlayers || {}).filter(k => src.dmgPlayers[k] === g.turnNo).map(Number); g.destroyAll(o => hit.includes(o.controller) && !g.isT(o, 'Land') && g.v(o).cmc === c.x); }, ai: (g, s, pid) => (g.phase === 'main2' && g.active === pid ? 5 : 0) }] };
  S['Steel Leaf Champion'] = { kw: ['BlockPow3'] };
  S['Steel Overseer'] = { abilities: [{ tap: true, text: 'Put +1/+1 counters on artifact creatures', *run(g, c) { for (const o of g.creatures(c.controller)) if (g.isT(o, 'Artifact')) g.addCounter(o, '+1/+1'); }, ai: (g, s, pid) => (g.phase === 'end' && g.active !== pid ? 7 : (g.active === pid && g.phase === 'main2' ? 6 : 0)) }] };
  S['Sunblast Angel'] = { triggers: [etb(function* (g) { g.destroyAll(o => isC(g, o) && o.tapped); })] };
  S['Surrak and Goreclaw'] = { statics: [{ f: mineOther(), kw: ['Trample'] }], triggers: [entersOther((g, o) => isC(g, o) && !o.token, function* (g, c) { g.addCounter(c.ev.obj, '+1/+1'); g.grant(c.ev.obj, ['Haste']); })] };
  const formidable = (g, s) => g.creatures(s.controller).reduce((t, o) => t + Math.max(0, g.pow(o)), 0) >= 8;
  S['Surrak, the Hunt Caller'] = { triggers: [{ on: 'beginCombat', when: (g, s, e) => e.player === s.controller && formidable(g, s), ifRes: formidable, targets: [T.myCreature], *run(g, c) { g.grant(c.t[0], ['Haste']); } }] };
  S['Swiftfoot Boots'] = { statics: [eqStatic({ kw: ['Hexproof', 'Haste'] })] };
  S['Swords to Plowshares'] = { spell: { targets: [T.creature], *run(g, c) { const o = c.t[0]; if (o) { const n = g.pow(o), ctl = o.controller; g.exile(o); g.gain(ctl, n); } } } };
  S['Syphon Flesh'] = { spell: { ai: 'edict', *run(g, c) { let got = 0; for (const q of g.opps(c.controller)) got += (yield* g.sacChoose(q, o => isC(g, o), 1, 'Sacrifice a creature (Syphon Flesh).')).length; g.token(c.controller, 'Zombie', got); } } };
  S["Tamiyo's Logbook"] = { abilities: [{ costFn: (g, o, pid) => { const n = g.count(pid, x => x !== o && g.isT(x, 'Artifact')); const c = MTG.parseCost('{5}{U}'); c.g = Math.max(0, c.g - n); return c; }, tap: true, text: 'Draw a card', *run(g, c) { g.draw(c.controller); }, ai: AI.mainLate }] };
  S["Tamiyo's Safekeeping"] = { spell: { ai: 'protect', targets: [{ text: 'Choose a permanent you control.', f: (g, o, c) => o.controller === c.controller, ai: 'good' }], *run(g, c) { g.grant(c.t[0], ['Hexproof', 'Indestructible']); g.gain(c.controller, 2); } } };
  S['Tangleweave Armor'] = { statics: [eqStatic({ pt: (g, s) => { const m = g.obj(g.players[s.controller].commanderId).def.cmc; return [m, m]; } })], triggers: [LW] };
  S['Taurean Mauler'] = { triggers: [oppCast(() => true, function* (g, c) { g.addCounter(c.src, '+1/+1'); })] };
  S['Temple of the False God'] = { mana: [{ make: 'CC', cond: (g, o, pid) => g.count(pid, x => g.isT(x, 'Land')) >= 5 }] };
  S['Tendrils of Corruption'] = { spell: { targets: [T.creature], *run(g, c) { const n = g.controlsSubLand(c.controller, 'Swamp'); g.dmg(c.src, c.t[0], n); g.gain(c.controller, n); } } };
  S['Terror of Mount Velus'] = { triggers: [etb(function* (g, c) { g.addTemp(g.creatures(c.controller), { kw: ['Double strike'] }); })] };
  S['The Elder Dragon War'] = { asEnters: function* (g, o, pid) { const a = yield* g.choose(pid, 'Read ahead: start on which chapter?', [{ label: 'I: 2 damage to each creature and each opponent' }, { label: 'II: discard any number, draw that many' }, { label: 'III: create a 4/4 Dragon' }], 1, 1, { force: true, ai: 'sagaThird' }); o.readAhead = a[0] + 1; }, keepLink: true, triggers: [etb(function* () { }, { ifNow: (g, s) => { s.counters.lore = s.readAhead; g.touch(); g.emit('lore', { obj: s, n: s.readAhead }); return false; } }), { on: 'lore', when: (g, s, e) => e.obj === s, *run(g, c) {
    const n = c.ev.n, src = c.src, pid = c.controller;
    if (n === 1) g.batch(() => { for (const o of g.creatures()) g.dmg(src, o, 2); for (const q of g.opps(pid)) g.dmg(src, g.players[q], 2); });
    if (n === 2) { const p = g.players[pid]; const k = g.handSize(pid); const pick = yield* g.pickCards(pid, p.hand, 'Discard any number of cards, then draw that many.', 0, k, { ai: 'rummageMany' }); for (const x of pick) g.move(x, 'gy'); g.draw(pid, pick.length); }
    if (n >= 3) { g.token(pid, 'Dragon 4/4'); if (src.zone === 'bf') g.sacrifice(src); }
  } }] };
  S['Thickest in the Thicket'] = { triggers: [etb(function* (g, c) { if (c.t[0]) g.addCounter(c.t[0], '+1/+1', Math.max(0, g.pow(c.t[0]))); }, { targets: [{ ...T.creature, ai: 'good' }] }), endStep(function* (g, c) { const m = g.maxPower(c.controller); if (g.creatures(c.controller).length && g.opps(c.controller).every(q => m >= g.maxPower(q))) g.draw(c.controller, 2); })] };
  S['Thirst for Knowledge'] = { spell: { ai: 'drawInstant', *run(g, c) {
    g.draw(c.controller, 3);
    const p = g.players[c.controller];
    const arts = p.hand.filter(isArtifactCard);
    if (arts.length && (yield* g.may(c.controller, 'Discard an artifact card instead of two cards?', { ai: 'yes' }))) {
      const pick = yield* g.pickCards(c.controller, arts, 'Discard an artifact card.', 1, 1, { ai: 'discard' });
      if (pick[0]) { g.say(`${p.name} discards ${pick[0].name}.`, 'discard'); g.move(pick[0], 'gy'); }
    } else yield* g.discard(c.controller, 2);
  } } };
  S['Thopter Fabricator'] = { triggers: [{ on: 'draw', when: (g, s, e) => e.player === s.controller && e.nth === 2, *run(g, c) { g.token(c.controller, 'Thopter'); } }] };
  S['Thopter Spy Network'] = { triggers: [upkeep(function* (g, c) { g.token(c.controller, 'Thopter'); }, { cond: (g, s) => g.count(s.controller, o => g.isT(o, 'Artifact')) > 0 }), { on: 'dmgPlayer', when(g, s, e) {
    if (!e.combat || e.src.controller !== s.controller || e.src.zone !== 'bf' || !g.isT(e.src, 'Artifact') || !isC(g, e.src)) return false;
    // Combat damage uses one event batch for each first-strike or regular damage step.
    const step = e.together ?? `${g.turnNo}:${g.phase}:${!!g.combat?.fsDone}`;
    if (s.spyHits?.step !== step || s.spyHits.zcc !== s.zcc) s.spyHits = { step, zcc: s.zcc, players: new Set() };
    if (s.spyHits.players.has(e.player)) return false;
    s.spyHits.players.add(e.player);
    return true;
  }, *run(g, c) { g.draw(c.controller); } }] };
  S['Thought Monitor'] = { triggers: [etb(function* (g, c) { g.draw(c.controller, 2); })] };
  S['Thought Vessel'] = { noMaxHand: true };
  S['Thoughtcast'] = { spell: { ai: 'draw', *run(g, c) { g.draw(c.controller, 2); } } };
  S['Thraben Watcher'] = { statics: [{ f: mineOther((g, o) => !o.token), pt: [1, 1], kw: ['Vigilance'] }] };
  S['Thrashing Brontodon'] = { abilities: [{ mana: '{1}', sac: 'self', text: 'Destroy target artifact or enchantment', targets: [{ ...T.artEnch, f: (g, o, c) => (g.isT(o, 'Artifact') || g.isT(o, 'Enchantment')) && o !== c.src }], *run(g, c) { g.destroy(c.t[0]); }, ai: (g, s, pid) => (g.perms(o => o.controller !== pid && (g.isT(o, 'Enchantment') || g.v(o).cmc >= 4 && g.isT(o, 'Artifact'))).length ? 3 : 0) }] };
  S['Thrill of Possibility'] = { spell: { ai: 'drawInstant', addCost: { discard: 1 }, *run(g, c) { g.draw(c.controller, 2); } } };
  S['Thunderbreak Regent'] = { triggers: [{ on: 'targeted', when: (g, s, e) => e.by !== s.controller && e.obj.controller === s.controller && dragon(g, e.obj), *run(g, c) { g.dmg(c.src, g.players[c.ev.by], 3); } }] };
  S['Thundermane Dragon'] = { topCast: true };
  S['Tome of Legends'] = { triggers: [etb(function* (g, c) { g.addCounter(c.src, 'page'); }), { on: 'etb', when: (g, s, e) => e.controller === s.controller && e.obj.commander && e.obj !== s, *run(g, c) { g.addCounter(c.src, 'page'); } }, { on: 'attack', when: (g, s, e) => e.player === s.controller && e.obj.commander, *run(g, c) { g.addCounter(c.src, 'page'); } }], abilities: [{ mana: '{1}', tap: true, removeCounter: 'page', text: 'Remove a page counter: draw', *run(g, c) { g.draw(c.controller); }, ai: AI.mainLate }] };
  S["Tyrant's Familiar"] = { statics: [{ f: self, cond: (g, s) => g.controlsCommander(s.controller), pt: [2, 2] }], triggers: [attacks(function* (g, c) { g.dmg(c.src, c.t[0], 7); }, { ifNow: (g, s) => g.controlsCommander(s.controller), targets: [{ text: '7 damage to a creature the defending player controls.', f: (g, o, c) => isC(g, o) && (c.ev && c.ev.defender !== undefined ? o.controller === c.ev.defender : o.controller !== c.controller), ai: 'bad' }] })] };
  S['Undead Augur'] = { triggers: [{ on: 'dies', when: (g, s, e) => e.lki.controller === s.controller && g.lkSub(e.lki, 'Zombie'), *run(g, c) { g.draw(c.controller); g.lose(c.controller, 1); } }] };
  S['Undead Butler'] = { triggers: [etb(function* (g, c) { yield* g.mill(c.controller, 3); }), diesSelf(function* (g, c) {
    if (c.src.zone !== 'gy' || !(yield* g.may(c.controller, 'Exile Undead Butler to return a creature card to hand?', { ai: 'yes', card: c.src.id }))) return;
    g.exile(c.src);
    const d = { controller: c.controller, src: c.src, t: [] };
    if (yield* g.chooseTargets([T.gyCreature], d)) if (d.t[0]) g.move(d.t[0], 'hand');
  })] };
  S['Undead Warchief'] = { costMod: costLess((g, card) => card.def.subs.includes('Zombie'), 1), statics: [{ f: mineAll(zombie), pt: [2, 1] }] };
  S['Unexpected Windfall'] = { spell: { ai: 'drawInstant', addCost: { discard: 1 }, *run(g, c) { g.draw(c.controller, 2); g.token(c.controller, 'Treasure', 2); } } };
  S['Unnatural Growth'] = { triggers: [{ on: 'beginCombat', *run(g, c) { for (const o of g.creatures(c.controller)) { const a = g.pow(o), b = g.tou(o); g.pump(o, a, b); } } }] };
  S['Utvara Hellkite'] = { triggers: [{ on: 'attack', when: (g, s, e) => e.player === s.controller && dragon(g, e.obj), *run(g, c) { g.token(c.controller, 'Dragon 6/6'); } }] };
  S['Valorous Stance'] = { spell: { modes: [{ text: 'Target creature gains indestructible', targets: [{ ...T.myCreature, ai: 'good' }], ai: 'protect', *run(g, c) { g.grant(c.t[0], ['Indestructible']); } }, { text: 'Destroy target creature with toughness 4 or greater', targets: [T.tough4], *run(g, c) { g.destroy(c.t[0]); } }], aiMode: 'last' } };
  S['Vanguard Seraph'] = { triggers: [{ on: 'gain', when: (g, s, e) => e.player === s.controller && s.seraphTurn !== g.turnNo, ifNow: (g, s) => { s.seraphTurn = g.turnNo; return true; }, *run(g, c) { yield* g.surveil(c.controller, 1); } }] };
  S["Vanquisher's Banner"] = { asEnters: chooseType(), statics: [typedPump([1, 1])], triggers: [{ on: 'cast', when: (g, s, e) => e.player === s.controller && crC(e.card) && s.chosen && g.hasSub(e.card, s.chosen), *run(g, c) { g.draw(c.controller); } }] };
  S['Vedalken Archmage'] = { triggers: [onCast((g, card) => isArtifactCard(card), function* (g, c) { g.draw(c.controller); })] };
  S['Vengeful Dead'] = { triggers: [{ on: 'dies', when: (g, s, e) => g.lkSub(e.lki, 'Zombie') && e.lki.types.has('Creature'), *run(g, c) { for (const q of g.opps(c.controller)) g.lose(q, 1); } }] };
  S["Verdant Sun's Avatar"] = { triggers: [enters((g, o, s) => isC(g, o), function* (g, c) { const o = c.ev.obj; g.gain(c.controller, o.zone === 'bf' ? g.tou(o) : 0); })] };
  S['War Room'] = { abilities: [{ mana: '{3}', tap: true, lifeCost: (g, pid) => g.players[pid].ci.length, text: 'Pay life: draw a card', *run(g, c) { g.draw(c.controller); }, ai: AI.mainLate }] };
  S['Warstorm Surge'] = { triggers: [enters(isC, function* (g, c) { const o = c.ev.obj; if (o.zone === 'bf') g.dmg(o, c.t[0], g.pow(o)); }, { targets: [T.any] })] };
  S['Whiptongue Hydra'] = { triggers: [etb(function* (g, c) { const n = g.destroyAll(o => isC(g, o) && g.has(o, 'Flying')); g.addCounter(c.src, '+1/+1', n); })] };
  S['Whirler Rogue'] = { triggers: [etb(function* (g, c) { g.token(c.controller, 'Thopter', 2); })], abilities: [{ tapN: { n: 2, f: (g, x) => g.isT(x, 'Artifact'), text: 'Tap two untapped artifacts.' }, text: 'Target creature cannot be blocked', targets: [{ text: 'Choose a creature.', f: isC, ai: 'good' }], *run(g, c) { g.grant(c.t[0], ['Unblockable']); }, ai: () => 0 }] };
  S['Whisperer of the Wilds'] = { mana: [{ make: 'GG', cond: (g, o, pid) => g.hasPower4(pid) }, { make: 'G' }] };
  S["Witch's Clinic"] = { abilities: [{ mana: '{2}', tap: true, text: 'Target commander gains lifelink', targets: [{ text: 'Choose a commander.', f: (g, o) => o.commander, ai: 'good' }], *run(g, c) { g.grant(c.t[0], ['Lifelink']); }, ai: () => 0 }] };
  S["Witch's Cottage"] = { entersTappedIf: (g, o, pid) => g.count(pid, x => x !== o && g.hasSub(x, 'Swamp')) < 3, triggers: [etb(function* (g, c) { if (c.t[0]) { g.move(c.t[0], 'lib'); g.tell(c.controller, `Put ${c.t[0].name} on top of your library.`); } }, { ifNow: (g, s) => !s.tapped, targets: [{ ...T.gyCreature, opt: true }] })] };
  S['Withering Torment'] = { spell: { targets: [{ text: 'Destroy target creature or enchantment.', f: (g, o) => isC(g, o) || g.isT(o, 'Enchantment'), ai: 'bad' }], *run(g, c) { g.destroy(c.t[0]); g.lose(c.controller, 2); } } };
  // Two players keep the original behavior (checked when it triggers) so old saves replay the same.
  const wojekCount = (g, pid) => g.opps(pid).filter(q => g.handSize(q) > g.handSize(pid)).length;
  S['Wojek Investigator'] = { triggers: [upkeep(function* (g, c) { for (let i = g.multi ? wojekCount(g, c.controller) : 1; i > 0; i--) g.investigate(c.controller); }, { cond: (g, s) => wojekCount(g, s.controller) > 0, intervening: false })] };
  S["Wight of Precinct Six"] = { statics: [{ f: self, pt: (g, s) => { const n = g.opps(s.controller).reduce((a, q) => a + g.players[q].gy.filter(crC).length, 0); return [n, n]; } }] };
  S['Yeva, Nature\'s Herald'] = { flashFor: (g, s, card) => crC(card) && card.def.colors.includes('G') };
  S['Youthful Valkyrie'] = { triggers: [entersOther(angel, function* (g, c) { g.addCounter(c.src, '+1/+1'); })] };
  S['Zul Ashur, Lich Lord'] = { abilities: [{ tap: true, text: 'Cast a Zombie card from your graveyard this turn', targets: [{ zone: 'gy', own: true, text: 'Choose a Zombie creature card in your graveyard.', f: (g, o) => crC(o) && o.def.subs.includes('Zombie'), ai: 'bestCard' }], *run(g, c) { const x = c.t[0]; if (x) { x.playBy = { pid: c.controller, until: g.turnNo }; g.touch(); } }, ai: (g, s, pid) => (g.active === pid && g.phase === 'main1' && g.availableMana(pid) >= 3 && g.players[pid].gy.some(x => crC(x) && x.def.subs.includes('Zombie')) ? 4 : 0) }] };
  S['Sephara, Sky\'s Blade'].kw = [];
  S['Scourge of the Throne'].kw = [];

  // Tokens. Names map to Scryfall images via MTG_IMAGES "T:<name>".
  const tok = (types, subs, p, t, colors, kw = [], extra = {}) => ({ types, subs, p, t, colors, ci: colors, kw, supers: [], ...extra });
  root.MTG_TOKENS = {
    'Zombie': tok(['Creature'], ['Zombie'], 2, 2, ['B']),
    'Zombie Knight': tok(['Creature'], ['Zombie', 'Knight'], 2, 2, ['B'], ['Menace']),
    'Thopter': tok(['Artifact', 'Creature'], ['Thopter'], 1, 1, [], ['Flying']),
    'Spirit': tok(['Creature'], ['Spirit'], 1, 1, ['W'], ['Flying']),
    'Angel 3/3': tok(['Creature'], ['Angel'], 3, 3, ['W'], ['Flying'], { label: '3/3 Angel' }),
    'Angel 4/4': tok(['Creature'], ['Angel'], 4, 4, ['W'], ['Flying'], { label: '4/4 Angel' }),
    'Beast': tok(['Creature'], ['Beast'], 3, 3, ['G']),
    'Phyrexian Beast': tok(['Creature'], ['Phyrexian', 'Beast'], 4, 4, ['G']),
    'Dragon 4/4': tok(['Creature'], ['Dragon'], 4, 4, ['R'], ['Flying'], { label: '4/4 Dragon' }),
    'Dragon 5/5': tok(['Creature'], ['Dragon'], 5, 5, ['R'], ['Flying'], { label: '5/5 Dragon' }),
    'Dragon 6/6': tok(['Creature'], ['Dragon'], 6, 6, ['R'], ['Flying'], { label: '6/6 Dragon' }),
    'Myr': tok(['Artifact', 'Creature'], ['Myr'], 1, 1, []),
    'Germ': tok(['Creature'], ['Phyrexian', 'Germ'], 0, 0, ['B']),
    'Spider': tok(['Creature'], ['Spider'], 1, 2, ['G'], ['Reach']),
    'Clue': tok(['Artifact'], ['Clue'], 0, 0, [], [], { abilities: [{ mana: '{2}', sac: 'self', text: 'Sacrifice: draw a card', *run(g, c) { g.draw(c.controller); }, ai: AI.mainLate }] }),
    'Treasure': tok(['Artifact'], ['Treasure'], 0, 0, [], [], { mana: [{ make: '*', sac: true }] }),
  };
  root.MTG_TOKEN_IMG = { 'Zombie': 'Zombie 2/2', 'Zombie Knight': 'Zombie Knight 2/2', 'Thopter': 'Thopter 1/1', 'Spirit': 'Spirit 1/1', 'Angel 3/3': 'Angel 3/3', 'Angel 4/4': 'Angel 4/4', 'Beast': 'Beast 3/3', 'Phyrexian Beast': 'Phyrexian Beast 4/4', 'Dragon 4/4': 'Dragon 4/4', 'Dragon 5/5': 'Dragon 5/5', 'Dragon 6/6': 'Dragon 6/6', 'Myr': 'Myr 1/1', 'Germ': 'Phyrexian Germ 0/0', 'Spider': 'Spider 1/2', 'Clue': 'Clue', 'Treasure': 'Treasure' };
  root.MTG_SCRIPTS = S;
})(globalThis);
