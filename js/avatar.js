// Avatar: The Last Airbender Beginner Box. Decks are two 20-card packs shuffled together: 20 life, no commander.
(function (root) {
  'use strict';
  const S = root.MTG_SCRIPTS;
  const isC = (g, o) => g.isCreature(o);
  const lesson = c => c.def.subs.includes('Lesson');
  const crC = c => c.def.types.includes('Creature');
  const lessons = (g, pid) => g.players[pid].gy.filter(lesson).length;
  const ally = (g, o) => g.hasSub(o, 'Ally');
  const opp = (g, pid) => g.players[g.opp(pid)];
  const T = {
    creature: { text: 'Choose target creature.', f: isC, ai: 'bad' },
    pumpAny: { text: 'Choose target creature.', f: isC, ai: 'good' },
    mine: { text: 'Choose a creature you control.', f: (g, o, c) => isC(g, o) && o.controller === c.controller, ai: 'good' },
    foe: { text: "Choose a creature an opponent controls.", f: (g, o, c) => isC(g, o) && o.controller !== c.controller, ai: 'bad' },
    any: { text: 'Choose any target.', any: true, ai: 'bad' },
    player: { text: 'Choose target player.', player: true, ai: 'oppPlayer' },
    self: { text: 'Choose target player.', player: true, ai: 'selfPlayer' },
    opponent: { text: 'Choose target opponent.', player: true, opponent: true, ai: 'oppPlayer' },
    nonland: { text: 'Choose target nonland permanent.', f: (g, o) => !g.isT(o, 'Land'), ai: 'bad' },
    artEnch: { text: 'Choose target artifact or enchantment.', f: (g, o) => g.isT(o, 'Artifact') || g.isT(o, 'Enchantment'), ai: 'bad' },
    permanent: { text: 'Choose target permanent.', f: () => true, ai: 'bad' },
    gyCreature: { text: 'Choose a creature card in your graveyard.', zone: 'gy', own: true, f: (g, o) => crC(o), ai: 'bestCard' },
    gySpell: { text: 'Choose an instant or sorcery card in your graveyard.', zone: 'gy', own: true, f: (g, o) => o.def.types.includes('Instant') || o.def.types.includes('Sorcery'), ai: 'bestCard' },
    gyAny: { text: 'Choose a card in a graveyard.', zone: 'gy', f: () => true, ai: 'oppCard' },
    gyPerm: { text: 'Choose a permanent card in your graveyard.', zone: 'gy', own: true, f: (g, o) => !o.def.types.includes('Instant') && !o.def.types.includes('Sorcery'), ai: 'bestCard' },
  };
  const opt = s => ({ ...s, opt: true });
  // Triggers
  const etb = (run, x = {}) => ({ on: 'etb', when: (g, s, e) => e.obj === s, run, ...x });
  const attacks = (run, x = {}) => ({ on: 'attack', when: (g, s, e) => e.obj === s, run, ...x });
  const dies = (run, x = {}) => ({ on: 'dies', when: (g, s, e) => e.obj === s, run, ...x });
  const upkeep = (run, x = {}) => ({ on: 'upkeep', when: (g, s, e) => e.player === s.controller, run, ...x });
  const endStep = (run, x = {}) => ({ on: 'endStep', when: (g, s, e) => e.player === s.controller, run, ...x });
  const myCombat = (run, x = {}) => ({ on: 'beginCombat', when: (g, s, e) => e.player === s.controller, run, ...x });
  const onCast = (f, run, x = {}) => ({ on: 'cast', when: (g, s, e) => e.player === s.controller && f(g, e.card, e), run, ...x });
  const second = (run, x = {}) => ({ on: 'draw', when: (g, s, e) => e.player === s.controller && e.nth === 2, run, ...x });
  const landfall = (run, x = {}) => ({ on: 'etb', when: (g, s, e) => e.controller === s.controller && e.viaLand, run, ...x });
  const sacrificed = (run, x = {}) => ({ on: 'sacrificed', when: (g, s, e) => e.controller === s.controller && e.obj !== s, run, ...x });
  const noncreature = (g, card) => !crC(card);
  const self = (g, s, o) => o === s;
  const eq = (g, s, o) => g.attached(s) === o;
  const mineOther = f => (g, s, o) => o !== s && o.controller === s.controller && isC(g, o) && (!f || f(g, o, s));
  const mineAll = f => (g, s, o) => o.controller === s.controller && isC(g, o) && (!f || f(g, o, s));
  const fb = (n, x = {}) => attacks(function* (g, c) { g.firebend(c.controller, typeof n === 'function' ? n(g, c.src) : n); }, { text: 'Firebending', ...x });
  const prowess = onCast(noncreature, function* (g, c) { g.pump(c.src, 1, 1); }, { text: 'Prowess' });
  const saga = (...chapters) => ({ triggers: [
    etb(function* () { }, { ifNow: (g, s) => { s.counters.lore = 1; g.touch(); g.emit('lore', { obj: s, n: 1 }); return false; } }),
    { on: 'lore', when: (g, s, e) => e.obj === s, *run(g, c) { const n = c.ev.n; const f = chapters[n - 1]; if (f) yield* f(g, c); if (n >= chapters.length && c.src.zone === 'bf') g.sacrifice(c.src); } },
  ] });
  const shrineCount = (g, pid) => g.count(pid, o => g.hasSub(o, 'Shrine'));
  const otherShrine = (run) => ({ on: 'etb', when: (g, s, e) => e.obj !== s && e.controller === s.controller && g.hasSub(e.obj, 'Shrine'), run });
  const basic = c => c.def.supers.includes('Basic') && c.def.types.includes('Land');
  const fetchLand = (g, pid, tapped = true) => g.search(pid, basic, 'Search for a basic land card.', tapped ? 'bf' : 'hand', { tapped });
  // Computer hints
  const late = (g, s, pid) => (g.active === pid && g.phase === 'main2' ? 5 : g.phase === 'end' && g.active !== pid ? 6 : 0);
  const fighting = g => g.combat && g.phase === 'blockers' && g.combat.attackers.length > 0;
  const trick = (g, pid) => (fighting(g) && g.creatures(pid).length ? 5 : -1);
  const pumpLate = (g, s, pid) => (fighting(g) && g.active === pid ? 4 : 0);
  const always = () => 4;
  const main = (g, s, pid) => (g.active === pid && g.phase === 'main1' ? 4 : 0);
  const haveFoes = (g, pid) => (opp(g, pid).id !== undefined && g.creatures(g.opp(pid)).length ? 6 : -1);
  const counterIf = 'counter';
  // Several Lessons and spells share these effects.
  const pumpSpell = (a, b, kw, more) => ({ spell: { targets: [T.pumpAny], ai: trick, *run(g, c) { const o = c.t[0]; g.pump(o, a, b, kw); if (more) yield* more(g, c, o); } } });
  const biteRun = function* (g, c) { const a = c.t[0], b = c.t[1]; if (a && b) g.dmg(a, b, g.pow(a)); };
  const askDiscardDraw = function* (g, c) { if (g.handSize(c.controller) && (yield* g.may(c.controller, 'Discard a card to draw a card?', { ai: 'no' }))) { yield* g.discard(c.controller, 1); g.draw(c.controller); } };
  const sacFor = function* (g, pid, f, prompt, src) { const list = g.mine(pid, o => o !== src && f(g, o)); if (!list.length) return null; const ok = yield* g.may(pid, prompt, { ai: 'no' }); if (!ok) return null; const pick = yield* g.chooseObjs(pid, list, 'Choose what to sacrifice.', 1, 1, { ai: 'sacrifice' }); const lki = g.snapshot(pick[0]); g.sacrifice(pick[0]); return lki; };
  const artOrCr = (g, o) => g.isT(o, 'Artifact') || isC(g, o);

  Object.assign(S, {
    'Aang, Air Nomad': { statics: [{ f: mineOther(), kw: ['Vigilance'] }] },
    "Appa, Aang's Companion": { triggers: [attacks(function* (g, c) { if (c.t[0]) g.grant(c.t[0], ['Flying']); }, { targets: [opt({ text: 'Another attacking creature without flying gains flying.', f: (g, o, c) => g.attacking(o) && o !== c.src && !g.has(o, 'Flying'), ai: 'good' })] })] },
    'Katara, Heroic Healer': { triggers: [etb(function* (g, c) { for (const o of g.creatures(c.controller)) if (o !== c.src) g.addCounter(o, '+1/+1'); })] },
    'Sledding Otter-Penguin': { abilities: [{ mana: '{3}', text: 'Put a +1/+1 counter on this', *run(g, c) { g.addCounter(c.src, '+1/+1'); }, ai: late }] },
    "Aang's Defense": { spell: { targets: [{ text: 'Choose a blocking creature you control.', f: (g, o, c) => g.blocking(o) && o.controller === c.controller, ai: 'good' }], ai: (g, pid) => (fighting(g) && g.active !== pid ? 5 : -1), *run(g, c) { g.pump(c.t[0], 2, 2); g.draw(c.controller); } } },
    'Avatar Enthusiasts': { triggers: [{ on: 'etb', when: (g, s, e) => e.obj !== s && e.controller === s.controller && ally(g, e.obj), *run(g, c) { g.addCounter(c.src, '+1/+1'); } }] },
    'Allied Teamwork': { statics: [{ f: mineAll(ally), pt: [1, 1] }], triggers: [etb(function* (g, c) { g.token(c.controller, 'Ally'); })] },
    'First-Time Flyer': { statics: [{ f: self, cond: (g, s) => lessons(g, s.controller) > 0, pt: [1, 1] }] },
    'Abandon Attachments': { spell: { ai: (g, pid) => (g.handSize(pid) >= 2 && g.phase === 'end' && g.active !== pid ? 5 : -1), *run(g, c) { if (g.handSize(c.controller) && (yield* g.may(c.controller, 'Discard a card to draw two?', { ai: 'yes' }))) { yield* g.discard(c.controller, 1); g.draw(c.controller, 2); } } } },
    'Water Whip': { selfExtra: 5, spell: { waterbend: true, targets: [{ ...T.creature, text: "Return up to two creatures to their owners' hands.", n: 2, min: 0, ai: 'badMany' }], ai: (g, pid) => (g.creatures(g.opp(pid)).length ? 5 : -1), *run(g, c) { for (const o of c.t[0] || []) g.bounce(o); g.draw(c.controller, 2); } } },
    'Deny Entry': { spell: { ai: 'counter', targets: [{ spell: true, text: 'Counter target creature spell.', f: (g, o) => crC(o), ai: 'bad' }], *run(g, c) { const it = c.t[0] && g.stackItemOf(c.t[0]); if (it) g.counterItem(it); g.draw(c.controller); yield* g.discard(c.controller, 1); } } },
    "Bender's Waterskin": { mana: [{ make: '*' }], triggers: [{ on: 'upkeep', when: (g, s, e) => e.player !== s.controller, ifNow: (g, s) => { if (s.tapped) g.untap(s); return false; }, *run() { } }] },
    'Cat-Gator': { triggers: [etb(function* (g, c) { g.dmg(c.src, c.t[0], g.controlsSubLand(c.controller, 'Swamp')); }, { targets: [T.any] })] },
    'Lion Vulture': { triggers: [endStep(function* (g, c) { g.addCounter(c.src, '+1/+1'); g.draw(c.controller); }, { ifNow: (g, s) => g.players[g.opp(s.controller)].lostLifeTurn === g.turnNo, intervening: true })] },
    'Fire Nation Sentinels': { triggers: [{ on: 'dies', when: (g, s, e) => e.lki.controller !== s.controller && !e.lki.token, *run(g, c) { for (const o of g.creatures(c.controller)) g.addCounter(o, '+1/+1'); } }] },
    'Zuko, Avatar Hunter': { triggers: [onCast((g, card) => card.def.colors.includes('R'), function* (g, c) { g.token(c.controller, 'Soldier'); })] },
    'Iroh, Firebending Instructor': { triggers: [attacks(function* (g, c) { g.addTemp(g.creatures(c.controller).filter(o => g.attacking(o)), { pt: [1, 1] }); })] },
    "Zuko's Offense": { spell: { targets: [T.any], *run(g, c) { g.dmg(c.src, c.t[0], 2); } } },
    "Fire Nation's Conquest": { statics: [{ f: mineAll(), pt: [1, 0] }] },
    'Fire Nation Archers': { abilities: [{ mana: '{5}', text: '2 damage to each opponent; create a Soldier', *run(g, c) { g.dmg(c.src, g.players[g.opp(c.controller)], 2); g.token(c.controller, 'Soldier'); }, ai: late }] },
    'Vindictive Warden': { triggers: [fb(1)], abilities: [{ mana: '{3}', text: '1 damage to each opponent', *run(g, c) { g.dmg(c.src, g.players[g.opp(c.controller)], 1); }, ai: late }] },
    'Bumi, Eclectic Earthbender': { triggers: [etb(function* (g, c) { yield* g.earthbend(c.controller, 1); }), attacks(function* (g, c) { for (const o of g.creatures(c.controller)) if (g.isT(o, 'Land')) g.addCounter(o, '+1/+1', 2); })] },
    'Seismic Tutelage': { spell: { targets: [T.mine] }, triggers: [etb(function* (g, c) { const o = g.attached(c.src); if (o) g.addCounter(o, '+1/+1'); }), { on: 'attack', when: (g, s, e) => g.attached(s) === e.obj, *run(g, c) { const o = c.ev.obj; g.addCounter(o, '+1/+1', o.counters['+1/+1'] || 0); } }] },
    'Aang, the Last Airbender': { triggers: [etb(function* (g, c) { g.airbend(c.t[0]); }, { targets: [opt({ text: 'Airbend up to one other target nonland permanent.', f: (g, o, c) => !g.isT(o, 'Land') && o !== c.src, ai: 'bad' })] }), onCast((g, card) => lesson(card), function* (g, c) { g.grant(c.src, ['Lifelink']); })] },
    'Airbending Lesson': { spell: { targets: [T.nonland], *run(g, c) { g.airbend(c.t[0]); g.draw(c.controller); } } },
    'Azula Always Lies': { spell: { modeCount: [1, 2], modes: [{ text: 'Target creature gets -1/-1', targets: [T.foe], *run(g, c) { g.pump(c.t[0], -1, -1); } }, { text: 'Put a +1/+1 counter on target creature', targets: [T.mine], *run(g, c) { const o = g.cfg.v >= 5 ? c.t[0] : c.t.find(x => x && x.controller === c.controller); g.addCounter(o, '+1/+1'); } }], ai: trick } },
    'Badgermole': { statics: [{ f: mineAll((g, o) => (o.counters['+1/+1'] || 0) > 0), kw: ['Trample'] }], triggers: [etb(function* (g, c) { yield* g.earthbend(c.controller, 2); })] },
    'Barrels of Blasting Jelly': { abilities: [{ mana: '{1}', once: true, text: 'Filter a mana of any color', *run(g, c) { const col = yield* g.chooseColor(c.controller, 'Add one mana of which color?'); g.players[c.controller].pool[col]++; g.touch(); }, ai: () => 0 }, { mana: '{5}', tap: true, sac: 'self', text: '5 damage to target creature', targets: [T.creature], *run(g, c) { g.dmg(c.lkiSrc ? c.src : c.src, c.t[0], 5); }, ai: (g, s, pid) => (g.creatures(g.opp(pid)).length ? 4 : 0) }] },
    'Beetle-Headed Merchants': { triggers: [attacks(function* (g, c) { if (yield* sacFor(g, c.controller, artOrCr, 'Sacrifice another creature or artifact to draw and grow?', c.src)) { g.draw(c.controller); g.addCounter(c.src, '+1/+1'); } })] },
    'Buzzard-Wasp Colony': { triggers: [etb(function* (g, c) { if (yield* sacFor(g, c.controller, artOrCr, 'Sacrifice an artifact or creature to draw a card?', c.src)) g.draw(c.controller); }), { on: 'dies', when: (g, s, e) => e.obj !== s && e.lki.controller === s.controller && e.lki.hasCounters, *run(g, c) { for (const [k, n] of Object.entries(c.ev.lki.counters)) if (n > 0) g.addCounter(c.src, k, n); } }] },
    'Cat-Owl': { triggers: [attacks(function* (g, c) { g.untap(c.t[0]); }, { targets: [{ text: 'Untap target artifact or creature.', f: artOrCr, ai: 'good' }] })] },
    'Corrupt Court Official': { triggers: [etb(function* (g, c) { if (c.t[0]) yield* g.discard(c.t[0].id, 1); }, { targets: [T.opponent] })] },
    'Dai Li Indoctrination': { spell: { modes: [{ text: 'Opponent reveals their hand; choose a nonland permanent card to discard', targets: [T.opponent], *run(g, c) {
      const p = c.t[0];
      if (!p) return;
      const reportHand = p.physical && g.cfg.v >= 4;
      let list = p.hand.filter(x => !x.def.types.includes('Land') && !x.def.types.includes('Instant') && !x.def.types.includes('Sorcery'));
      if (reportHand) {
        if (!p.physHand) return;
        list = yield* g.pickCards(p.id, list, 'Reveal your physical hand. Select every nonland permanent card you actually have in hand.', 0, p.physHand);
      }
      const pick = yield* g.pickCards(c.controller, list, `Discard which of ${p.name}'s cards?`, 1, 1, { ai: 'best' });
      if (pick[0]) {
        const card = pick[0];
        g.say(`${p.name} discards ${card.name}.`, 'discard');
        if (reportHand) g.tell(p.id, `Discard ${card.name} from your physical hand.`);
        g.move(card, 'gy');
        g.emit('discarded', { player: p.id, cards: pick });
      }
    } }, { text: 'Earthbend 2', *run(g, c) { yield* g.earthbend(c.controller, 2); } }] } },
    'Deserter\'s Disciple': { abilities: [{ tap: true, text: 'A small creature can\'t be blocked', targets: [{ text: 'Choose another creature you control with power 2 or less.', f: (g, o, c) => isC(g, o) && o.controller === c.controller && o !== c.src && g.pow(o) <= 2, ai: 'good' }], *run(g, c) { g.grant(c.t[0], ['Unblockable']); }, ai: () => 0 }] },
    'Earth Kingdom Soldier': { triggers: [etb(function* (g, c) { for (const o of c.t[0] || []) g.addCounter(o, '+1/+1'); }, { targets: [{ ...T.mine, text: 'Up to two creatures get a +1/+1 counter.', n: 2, min: 0, ai: 'goodMany' }] })] },
    'Earth Rumble': (() => {
      const v3 = g => g.cfg.v < 4;
      const fight = [{ ...opt(T.mine), ai: 'fightMine' }, { ...T.foe, ai: 'fightFoe' }];
      return { spell: {
        targets: [{ ...opt(T.mine), when: v3 }, { ...T.foe, when: v3 }],
        ai: (g, pid) => {
          if (v3(g)) return g.creatures(pid).length ? haveFoes(g, pid) : -1;
          if (!g.mine(pid, o => g.isT(o, 'Land')).length) return -1;
          const foes = g.oppCreatures(pid).filter(o => g.canTarget(o, pid));
          const maxP = Math.max(2, ...g.creatures(pid).map(o => g.pow(o)));
          return foes.some(o => !g.has(o, 'Indestructible') && g.tou(o) - o.damage <= maxP) ? 6 : 4;
        },
        *run(g, c) {
          if (v3(g)) { yield* g.earthbend(c.controller, 2); if (c.t[0] && c.t[1]) g.fight(c.t[0], c.t[1]); return; }
          // CR 603.12: "When you do" is a reflexive trigger, so fight targets are chosen after earthbending.
          if (yield* g.earthbend(c.controller, 2)) g.reflexive(c, { targets: fight, *run(gg, cc) { if (cc.t[0] && cc.t[1]) gg.fight(cc.t[0], cc.t[1]); } });
        },
      } };
    })(),
    'Earth Village Ruffians': { triggers: [dies(function* (g, c) { yield* g.earthbend(c.controller, 2); })] },
    'Earthbending Lesson': { spell: { ai: always, *run(g, c) { yield* g.earthbend(c.controller, 4); } } },
    'Eel-Hounds': { triggers: [attacks(function* (g, c) { if (c.t[0]) g.pump(c.t[0], 2, 2, ['Trample']); }, { targets: [opt({ ...T.mine, text: 'Another creature gets +2/+2 and trample.', f: (g, o, c) => isC(g, o) && o.controller === c.controller && o !== c.src })] })] },
    'Epic Downfall': { spell: { targets: [{ text: 'Exile target creature with mana value 3 or greater.', f: (g, o) => isC(g, o) && g.v(o).cmc >= 3, ai: 'bad' }], *run(g, c) { g.exile(c.t[0]); } } },
    'Explore': { spell: { ai: always, *run(g, c) { g.players[c.controller].extraDrops = g.turnNo; g.draw(c.controller); g.touch(); } } },
    'Explosive Shot': { spell: { targets: [T.creature], *run(g, c) { g.dmg(c.src, c.t[0], 4); } } },
    'Feed the Swarm': { spell: { targets: [{ text: 'Destroy target creature or enchantment an opponent controls.', f: (g, o, c) => o.controller !== c.controller && (isC(g, o) || g.isT(o, 'Enchantment')), ai: 'bad' }], *run(g, c) { const o = c.t[0]; if (!o) return; const n = g.v(o).cmc; if (g.destroy(o)) g.lose(c.controller, n); } } },
    'Fire Nation Engineer': { triggers: [endStep(function* (g, c) { if (c.t[0]) g.addCounter(c.t[0], '+1/+1'); }, { ifNow: (g, s) => g.players[s.controller].attackedWith > 0, intervening: true, targets: [opt({ text: 'Put a +1/+1 counter on another creature or Vehicle.', f: (g, o, c) => o.controller === c.controller && o !== c.src && (isC(g, o) || g.hasSub(o, 'Vehicle')), ai: 'good' })] })] },
    'Fire Sages': { triggers: [fb(1)], abilities: [{ mana: '{1}{R}{R}', text: 'Put a +1/+1 counter on this', *run(g, c) { g.addCounter(c.src, '+1/+1'); }, ai: late }] },
    'Flexible Waterbender': { abilities: [{ mana: '{3}', waterbend: true, text: 'Base 5/2 until end of turn', *run(g, c) { g.addTemp(c.src, { base: [5, 2] }); }, ai: 'waterbend52' }] },
    'Flopsie, Bumi\'s Buddy': { triggers: [etb(function* (g, c) { for (const o of g.creatures(c.controller)) g.addCounter(o, '+1/+1'); })] },
    'Geyser Leaper': { abilities: [{ mana: '{4}', waterbend: true, text: 'Draw a card, then discard a card', *run(g, c) { g.draw(c.controller); yield* g.discard(c.controller, 1); }, ai: 'waterbendLoot' }] },
    'Giant Koi': { abilities: [{ mana: '{3}', waterbend: true, text: "Can't be blocked this turn", *run(g, c) { g.grant(c.src, ['Unblockable']); }, ai: 'waterbendUnblockable' }] },
    'Glider Kids': { triggers: [etb(function* (g, c) { yield* g.scry(c.controller, 1); })] },
    'Haru, Hidden Talent': { triggers: [{ on: 'etb', when: (g, s, e) => e.obj !== s && e.controller === s.controller && ally(g, e.obj), *run(g, c) { yield* g.earthbend(c.controller, 1); } }] },
    'Heartless Act': { spell: { modes: [{ text: 'Destroy target creature with no counters', targets: [{ text: 'Choose a creature with no counters.', f: (g, o) => isC(g, o) && !Object.values(o.counters).some(n => n > 0), ai: 'bad' }], *run(g, c) { g.destroy(c.t[0]); } }, { text: 'Remove up to three counters from target creature', targets: [T.creature], *run(g, c) { const o = c.t[0]; if (!o) return; let left = 3; for (const k of Object.keys(o.counters)) { const n = Math.min(left, o.counters[k]); o.counters[k] -= n; left -= n; } g.touch(); } }] } },
    'Hei Bai, Spirit of Balance': (() => { const run = function* (g, c) { if (yield* sacFor(g, c.controller, artOrCr, 'Sacrifice another creature or artifact for two counters?', c.src)) g.addCounter(c.src, '+1/+1', 2); }; return { triggers: [etb(run), attacks(run), { on: 'ltb', when: (g, s, e) => e.obj === s && (e.lki.counters['+1/+1'] || 0) > 0, targets: [T.mine], *run(g, c) { g.addCounter(c.t[0], '+1/+1', c.ev.lki.counters['+1/+1']); } }] }; })(),
    'Hog-Monkey': { triggers: [myCombat(function* (g, c) { if (c.t[0]) g.grant(c.t[0], ['Menace']); }, { targets: [opt({ text: 'Choose a creature you control with a +1/+1 counter.', f: (g, o, c) => isC(g, o) && o.controller === c.controller && (o.counters['+1/+1'] || 0) > 0, ai: 'good' })] })], abilities: [{ mana: '{5}', exhaust: true, text: 'Exhaust: two +1/+1 counters', *run(g, c) { g.addCounter(c.src, '+1/+1', 2); }, ai: late }] },
    'Hog-Monkey Rampage': { spell: { targets: [T.mine, T.foe], ai: (g, pid) => (g.creatures(pid).length ? haveFoes(g, pid) : -1), *run(g, c) { const a = c.t[0], b = c.t[1]; if (a && g.pow(a) >= 4) g.addCounter(a, '+1/+1'); if (a && b) g.fight(a, b); } } },
    'How to Start a Riot': { spell: { targets: [T.pumpAny, { ...T.self }], ai: trick, *run(g, c) { g.grant(c.t[0], ['Menace']); if (c.t[1]) g.addTemp(g.creatures(c.t[1].id), { pt: [2, 0] }); } } },
    'Iguana Parrot': { triggers: [prowess] },
    "It'll Quench Ya!": { spell: { ai: counterIf, targets: [{ spell: true, text: 'Counter target spell unless its controller pays {2}.', ai: 'bad' }], *run(g, c) { const it = c.t[0] && g.stackItemOf(c.t[0]); if (!it) return; const pay = { ...root.MTG.parseCost(''), g: 2 }; if (g.canPay(it.controller, pay) && (yield* g.may(it.controller, `Pay {2} or ${it.src.name} is countered?`, { ai: 'yes' }))) { g.pay(it.controller, pay); return; } g.counterItem(it); } } },
    "Jeong Jeong's Deserters": { triggers: [etb(function* (g, c) { g.addCounter(c.t[0], '+1/+1'); }, { targets: [T.pumpAny] })] },
    'Katara, Bending Prodigy': { triggers: [endStep(function* (g, c) { g.addCounter(c.src, '+1/+1'); }, { ifNow: (g, s) => s.tapped, intervening: true })], abilities: [{ mana: '{6}', waterbend: true, text: 'Draw a card', *run(g, c) { g.draw(c.controller); }, ai: late }] },
    'Lightning Strike': { spell: { targets: [T.any], *run(g, c) { g.dmg(c.src, c.t[0], 3); } } },
    'Long Feng, Grand Secretariat': { triggers: [{ on: 'toGy', when: (g, s, e) => e.obj !== s && e.lki.controller === s.controller && (e.lki.types.has('Creature') || e.lki.types.has('Land')), targets: [T.mine], *run(g, c) { g.addCounter(c.t[0], '+1/+1'); } }] },
    'Lost in the Spirit World': { spell: { targets: [opt(T.foe)], *run(g, c) { g.bounce(c.t[0]); g.token(c.controller, 'Spirit C'); } } },
    'Loyal Fire Sage': { triggers: [fb(1)], abilities: [{ mana: '{5}', text: 'Create an Ally', *run(g, c) { g.token(c.controller, 'Ally'); }, ai: late }] },
    'Master Pakku': { triggers: [prowess, { on: 'tapped', when: (g, s, e) => e.obj === s, targets: [T.player], *run(g, c) { if (c.t[0]) yield* g.mill(c.t[0].id, lessons(g, c.controller)); } }] },
    'Master Piandao': { triggers: [attacks(function* (g, c) { yield* g.lookTake(c.controller, 4, x => x.def.subs.includes('Ally') || x.def.subs.includes('Equipment') || lesson(x), 'You may take an Ally, Equipment or Lesson.'); })] },
    'Match the Odds': { spell: { ai: always, *run(g, c) { const [t] = g.token(c.controller, 'Ally'); g.addCounter(t, '+1/+1', g.creatures(g.opp(c.controller)).length); } } },
    'Mechanical Glider': { statics: [{ f: eq, kw: ['Flying'] }], triggers: [etb(function* (g, c) { if (c.t[0]) g.attach(c.src, c.t[0]); }, { targets: [T.mine] })] },
    'Merchant of Many Hats': { abilities: [{ zone: 'gy', mana: '{2}{B}', text: 'Return this card to your hand', *run(g, c) { if (c.src.zone === 'gy') g.move(c.src, 'hand'); }, ai: late }] },
    'Momo, Rambunctious Rascal': { triggers: [etb(function* (g, c) { g.dmg(c.src, c.t[0], 4); }, { targets: [{ ...T.foe, text: 'Choose a tapped creature an opponent controls.', f: (g, o, c) => isC(g, o) && o.controller !== c.controller && o.tapped }] })] },
    'Mongoose Lizard': { triggers: [etb(function* (g, c) { g.dmg(c.src, c.t[0], 1); }, { targets: [T.any] })] },
    'Ostrich-Horse': { triggers: [etb(function* (g, c) { const cards = yield* g.mill(c.controller, 3); const lands = cards.filter(x => x.def.types.includes('Land') && x.zone === 'gy'); const pick = lands.length ? yield* g.pickCards(c.controller, lands, 'Put a land card into your hand?', 0, 1, { ai: 'best' }) : []; if (pick[0]) g.move(pick[0], 'hand'); else g.addCounter(c.src, '+1/+1'); })] },
    'Otter-Penguin': { triggers: [second(function* (g, c) { g.pump(c.src, 1, 2, ['Unblockable']); })] },
    "Ozai's Cruelty": { spell: { targets: [T.player], *run(g, c) { const p = c.t[0]; if (!p) return; g.dmg(c.src, p, 2); yield* g.discard(p.id, 2); } } },
    'Path to Redemption': { spell: { targets: [T.foe] }, statics: [{ f: eq, kw: ['CantAttack', 'CantBlock'] }], abilities: [{ mana: '{5}', sac: 'self', cond: (g, o, pid) => g.active === pid, text: 'Exile enchanted creature; make an Ally', preRun: null, *run(g, c) { const t = c.src.lastAttached ? g.obj(c.src.lastAttached) : null; if (t && t.zone === 'bf') g.exile(t); g.token(c.controller, 'Ally'); }, ai: 'pathExile' }] },
    'Pillar Launch': pumpSpell(2, 2, ['Reach'], function* (g, c, o) { g.untap(o); }),
    'Pretending Poxbearers': { triggers: [dies(function* (g, c) { g.token(c.controller, 'Ally'); })] },
    'Purple Pentapus': { triggers: [etb(function* (g, c) { yield* g.surveil(c.controller, 1); })], abilities: [{ zone: 'gy', mana: '{2}{B}', tapN: { n: 1, f: (g, x) => isC(g, x), text: 'Tap an untapped creature you control.' }, text: 'Return to the battlefield tapped', *run(g, c) { if (c.src.zone === 'gy') yield* g.enterBF(c.src, c.controller, { tapped: true }); }, ai: 'endReturn' }] },
    'Rabaroo Troop': { triggers: [landfall(function* (g, c) { g.grant(c.src, ['Flying']); g.gain(c.controller, 1); })] },
    'Raucous Audience': { mana: [{ make: 'GG', cond: (g, o, pid) => g.hasPower4(pid) }, { make: 'G' }] },
    'Razor Rings': { spell: { targets: [{ text: 'Choose an attacking or blocking creature.', f: (g, o) => g.attacking(o) || g.blocking(o), ai: 'bad' }], *run(g, c) { const o = c.t[0]; if (!o) return; const left = g.tou(o) - o.damage; g.dmg(c.src, o, 4); g.gain(c.controller, Math.max(0, 4 - left)); } } },
    'Rebellious Captives': { abilities: [{ mana: '{6}', exhaust: true, text: 'Exhaust: two counters, earthbend 2', *run(g, c) { g.addCounter(c.src, '+1/+1', 2); yield* g.earthbend(c.controller, 2); }, ai: late }] },
    'Rocky Rebuke': { spell: { targets: [T.mine, T.foe], ai: (g, pid) => (g.creatures(pid).length ? haveFoes(g, pid) : -1), run: biteRun } },
    "Roku's Mastery": { spell: { targets: [T.creature], ai: 'burnX', aiX: 'burnX', *run(g, c) { g.dmg(c.src, c.t[0], c.x); if (c.x >= 4) yield* g.scry(c.controller, 2); } } },
    'Rough Rhino Cavalry': { triggers: [fb(2)], abilities: [{ mana: '{8}', exhaust: true, text: 'Exhaust: two counters and trample', *run(g, c) { g.addCounter(c.src, '+1/+1', 2); g.grant(c.src, ['Trample']); }, ai: late }] },
    'Rowdy Snowballers': { triggers: [etb(function* (g, c) { const o = c.t[0]; if (o) { g.tap(o); o.counters.stun = (o.counters.stun || 0) + 1; g.touch(); } }, { targets: [T.foe] })] },
    'Run Amok': { spell: { targets: [{ text: 'Choose an attacking creature.', f: (g, o) => g.attacking(o), ai: 'good' }], ai: (g, pid) => (fighting(g) && g.active === pid ? 5 : -1), *run(g, c) { g.pump(c.t[0], 3, 3, ['Trample']); } } },
    'Serpent of the Pass': { flashIf: (g, card, pid) => lessons(g, pid) >= 3, selfReduce: (g, card, pid) => g.players[pid].gy.filter(x => !crC(x) && !x.def.types.includes('Land')).length },
    'Sokka, Lateral Strategist': { triggers: [attacks(function* (g, c) { g.draw(c.controller); }, { ifNow: g => !!g.combat && g.combat.attackers.length >= 2 })] },
    'Suki, Kyoshi Warrior': { cda: (g, o) => [g.creatures(o.controller).length, 4], triggers: [attacks(function* (g, c) { g.token(c.controller, 'Ally', 1, { tapped: true, attacking: true }); })] },
    'Toph, the Blind Bandit': { cda: (g, o) => [g.mine(o.controller, x => g.isT(x, 'Land')).reduce((n, x) => n + (x.counters['+1/+1'] || 0), 0), 3], triggers: [etb(function* (g, c) { yield* g.earthbend(c.controller, 2); })] },
    'Turtle-Duck': { abilities: [{ mana: '{3}', text: 'Base power 4 and trample', *run(g, c) {
      if (c.src.zone !== 'bf') return;
      // Read toughness during the base-setting pass, before counters and pumps are applied.
      const base = [4, 0];
      Object.defineProperty(base, 1, { get: () => g.tou(c.src) });
      g.addTemp(c.src, { base, kw: ['Trample'] });
    }, ai: pumpLate }] },
    'Waterbending Lesson': { spell: { ai: 'draw', *run(g, c) { g.draw(c.controller, 3); const two = { ...root.MTG.parseCost(''), g: 2 }, ctx = { waterbend: true }; if (g.canPay(c.controller, two, ctx) && (yield* g.may(c.controller, 'Waterbend {2} to keep all three cards?', { ai: 'yes' }))) { if (g.cfg.v >= 5) { if (yield* g.payPrompted(c.controller, two, ctx)) return; } else { g.pay(c.controller, two, ctx); return; } } yield* g.discard(c.controller, 1); } } },
    'Watery Grasp': { spell: { targets: [T.foe] }, keepTapped: (g, s, o) => g.attached(s) === o, abilities: [{ mana: '{5}', waterbend: true, text: "Shuffle enchanted creature into its owner's library", *run(g, c) { const t = g.attached(c.src); if (t) { const owner = t.owner; g.move(t, 'lib'); g.shuffleLib(owner); } }, ai: late }] },
    'Yuyan Archers': { triggers: [etb(askDiscardDraw)] },
    'Zuko, Exiled Prince': { triggers: [fb(3)], abilities: [{ mana: '{3}', text: 'Exile top card; you may play it this turn', *run(g, c) { const cards = yield* g.exileTop(c.controller, 1); for (const x of cards) g.allowPlay(x, c.controller, g.turnNo); }, ai: late }] },
  });
  // Thriving lands: one fixed color plus one chosen as they enter.
  for (const [name, col] of [['Thriving Bluff', 'R'], ['Thriving Grove', 'G'], ['Thriving Heath', 'W'], ['Thriving Isle', 'U'], ['Thriving Moor', 'B']]) {
    S[name] = { entersTapped: true, asEnters: function* (g, o, pid) { const deck = root.MTG_deckOf(g.players[pid].deck); const list = [...(deck.colors || []).filter(k => k !== col), ...root.MTG.COLORS.filter(k => k !== col && !(deck.colors || []).includes(k))]; const a = yield* g.choose(pid, `${o.name}: choose a color.`, list.map(k => ({ label: root.MTG.COLOR_NAME[k] })), 1, 1, { force: true, ai: 'first' }); o.chosen = list[a[0]]; }, mana: [{ make: (g, o) => `${col}/${o.chosen || col}` }] };
  }
  Object.assign(root.MTG_TOKENS, {
    'Ally': { types: ['Creature'], subs: ['Ally'], p: 1, t: 1, colors: ['W'], ci: ['W'], kw: [], supers: [] },
    'Human Soldier': { types: ['Creature'], subs: ['Human', 'Soldier'], p: 1, t: 1, colors: ['W'], ci: ['W'], kw: [], supers: [] },
    'Soldier': { types: ['Creature'], subs: ['Soldier'], p: 2, t: 2, colors: ['R'], ci: ['R'], kw: [], supers: [], triggers: [fb(1)] },
    'Monk': { types: ['Creature'], subs: ['Monk'], p: 1, t: 1, colors: ['R'], ci: ['R'], kw: ['Prowess'], supers: [], triggers: [prowess] },
    'Bear': { types: ['Creature'], subs: ['Bear'], p: 4, t: 4, colors: ['G'], ci: ['G'], kw: [], supers: [] },
    'Spirit C': { types: ['Creature'], subs: ['Spirit'], p: 1, t: 1, colors: [], ci: [], kw: ['SpiritOnly'], supers: [], label: '1/1 Spirit' },
    'Food': { types: ['Artifact'], subs: ['Food'], p: 0, t: 0, colors: [], ci: [], kw: [], supers: [], abilities: [{ mana: '{2}', tap: true, sac: 'self', text: 'Sacrifice: gain 3 life', *run(g, c) { g.gain(c.controller, 3); }, ai: (g, s, pid) => (g.players[pid].life <= 10 && late(g, s, pid) ? 4 : 0) }] },
    'Ballistic Boulder': { types: ['Artifact', 'Creature'], subs: ['Construct'], p: 2, t: 1, colors: [], ci: [], kw: ['Flying'], supers: [], triggers: [{ on: 'endStep', when: () => true, *run(g, c) { g.sacrifice(c.src); } }] },
  });
  Object.assign(root.MTG_TOKEN_IMG, { 'Ally': 'Ally 1/1', 'Human Soldier': 'Human Soldier 1/1', 'Soldier': 'Soldier 2/2', 'Monk': 'Monk 1/1', 'Bear': 'Bear 4/4', 'Spirit C': 'Spirit C', 'Food': 'Food', 'Ballistic Boulder': 'Ballistic Boulder 2/1' });

  // A deck id is "packA+packB". Decks built this way are hidden from the Foundations list.
  root.MTG_deckOf = id => {
    if (root.MTG_DECKS[id]) return root.MTG_DECKS[id];
    const ids = String(id).split('+'), packs = ids.map(k => root.MTG_PACKS[k]);
    if (packs.length !== 2 || packs.some(p => !p)) throw new Error('Unknown deck ' + id);
    const count = {};
    for (const p of packs) for (const [n, k] of Object.entries(p.cards)) count[n] = (count[n] || 0) + k;
    const cards = [];
    for (const [n, k] of Object.entries(count)) for (let i = 0; i < k; i++) cards.push(n);
    const colors = [...new Set(packs.flatMap(p => p.colors))];
    const deck = { id, name: packs.map(p => p.title).join(' + '), cards, basic: ['Plains', 0], life: 20, face: packs[0].face, colors, jump: true };
    Object.defineProperty(root.MTG_DECKS, id, { value: deck, enumerable: false });
    return deck;
  };
})(globalThis);
