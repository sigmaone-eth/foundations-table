// Card simulator: builds a small table around one card and plays it out, so a player can watch what the card does. No DOM.
(function (root) {
  'use strict';
  const { getDef, parseCost } = root.MTG;
  const RULES_V = root.MTG_RULES_V = 4;
  const BASIC = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
  const deckCards = deck => [...new Set([...(deck.commander ? [deck.commander] : []), ...deck.cards])];

  // Lands to give the demo player: enough of the right colors to cast the card and use an ability in the same turn.
  function manaFor(def) {
    const add = (c, cost) => { for (const k of ['W', 'U', 'B', 'R', 'G']) c[k] += cost[k] || 0; for (const h of cost.h || []) c[h[0]] = (c[h[0]] || 0) + 1; c.g += (cost.g || 0) + (cost.C || 0) + (cost.x ? 3 : 0); };
    const need = { W: 0, U: 0, B: 0, R: 0, G: 0, g: 0 };
    if (!def.types.includes('Land')) add(need, def.cost);
    if (def.kicker) add(need, def.kicker);
    if (def.selfExtra) need.g += def.selfExtra;
    let ab = null;
    for (const a of def.abilities || []) if (a.mana) { const c = parseCost(a.mana); const n = Object.values(c).reduce((x, v) => x + (typeof v === 'number' ? v : 0), 0); if (!ab || n > ab.n) ab = { c, n }; }
    if (def.equip) { const n = def.equip.g || 0; if (!ab || n > ab.n) ab = { c: def.equip, n }; }
    if (ab) add(need, ab.c);
    return need;
  }
  function landsFor(def, deck) {
    const need = manaFor(def), out = [];
    for (const k of ['W', 'U', 'B', 'R', 'G']) for (let i = 0; i < need[k]; i++) out.push(BASIC[k]);
    const main = (def.colors && def.colors[0]) || (deck.colors && deck.colors[0]) || (getDef(deck.commander || deck.cards[0]).ci || [])[0] || 'G';
    for (let i = 0; i < need.g; i++) out.push(BASIC[main] || 'Forest');
    while (out.length < 3) out.push(BASIC[main] || 'Forest');
    return out.slice(0, 11);
  }
  const isCounter = def => !!(def.spell && def.spell.targets && def.spell.targets.some(s => s.spell));
  // The table is the same for every card: your lands, two of your creatures, one card of each kind in your graveyard, and two enemy creatures.
  function setup(cardName) {
    return g => {
      const lab = g.cfg.lab, me = g.players[0], foe = g.players[1];
      const deck = root.MTG_deckOf(me.deck), def = getDef(cardName);
      const pull = (p, pred) => { const i = p.lib.findIndex(pred); return i >= 0 ? p.lib.splice(i, 1)[0] : null; };
      let card = me.command.find(c => c.name === cardName) || pull(me, c => c.name === cardName);
      if (!card) card = g.newObj(cardName, 0);
      if (card.zone !== 'command') { card.zone = 'hand'; me.hand.push(card); }
      lab.id = card.id;
      const put = (pid, name, sick = false) => { const o = g.newObj(name, pid); g.enterCore(o, pid); o.sick = sick; return o; };
      for (const n of landsFor(def, deck)) put(0, n);
      const names = deckCards(deck).filter(n => n !== cardName);
      const small = names.filter(n => { const d = getDef(n); return d.types.includes('Creature') && !d.supers.includes('Legendary') && !d.kw.includes('Defender'); }).sort((a, b) => getDef(a).cmc - getDef(b).cmc).slice(0, 2);
      for (const n of small) { const o = pull(me, c => c.name === n); if (o) { g.enterCore(o, 0); o.sick = false; } else put(0, n); }
      const gyCard = (pred) => { const n = names.find(x => pred(getDef(x))); if (!n) return; const o = pull(me, c => c.name === n) || g.newObj(n, 0); o.zone = 'gy'; me.gy.push(o); };
      gyCard(d => d.types.includes('Creature'));
      gyCard(d => d.types.includes('Instant') || d.types.includes('Sorcery'));
      // The opponent has a small creature, a big one (mana value 3+, power 4+ if the deck has one) and a Clue, so most removal has a target.
      { const [z] = g.token(1, 'Zombie'); if (z) z.sick = false; }
      const big = names.filter(n => { const d = getDef(n); return d.types.includes('Creature') && d.cmc >= 3 && !d.supers.includes('Legendary'); }).sort((a, b) => (+getDef(b).p || 0) - (+getDef(a).p || 0))[0];
      if (big && +getDef(big).p >= 4) put(1, big); else { const [b] = g.token(1, 'Phyrexian Beast'); if (b) b.sick = false; if (big) put(1, big); }
      g.token(1, 'Clue');
      me.turnsTaken = 3;
      if (isCounter(def)) {
        // A counterspell needs something to counter: the opponent gets a spell it can answer, and the lands to cast it.
        const spec = def.spell.targets.find(s => s.spell);
        const fits = n => { const o = g.newObj(n, 1); const ok = !spec.f || spec.f(g, o, { controller: 0 }); return ok ? o : null; };
        const pool = [...names.filter(n => getDef(n).types.includes('Creature')), ...names.filter(n => { const d = getDef(n); return (d.types.includes('Sorcery') || d.types.includes('Instant')) && !(d.spell && d.spell.targets && d.spell.targets.length); })].sort((a, b) => getDef(a).cmc - getDef(b).cmc);
        let o = null; for (const n of pool) { o = fits(n); if (o) break; }
        if (o) { o.zone = 'hand'; foe.hand.push(o); lab.oppCast = o.id; for (const n of landsFor(o.def, deck)) put(1, n); }
      }
      g.pending = [];
      g.say(`Card simulator: ${cardName}.`);
    };
  }
  function cfg(deckId, cardName, seed) {
    return { seed: seed >>> 0, mode: 'watch', ui: true, v: RULES_V, first: 0, maxTurns: 3, lab: { card: cardName }, setup: setup(cardName),
      seats: [{ deck: deckId, kind: 'ai', name: 'You' }, { deck: deckId, kind: 'ai', name: 'Opponent' }] };
  }
  // The demo player only ever uses the card being shown. The opponent blocks and attacks but casts nothing,
  // except the one creature a counterspell demo needs.
  function decide(g, d) {
    const lab = g.cfg.lab, AI = root.MTG_AI;
    if (!lab) return AI.decide(g, d);
    const def = getDef(lab.card);
    if (d.player === 1) {
      if (d.kind === 'priority') { const i = d.actions.findIndex(a => a.type === 'cast' && a.id === lab.oppCast); return i >= 0 && !g.stack.length ? i : -1; }
      // It attacks with everything, so blocking, combat tricks and "attacking creature" cards get shown too.
      if (d.kind === 'attackers') return d.options.slice();
      return AI.decide(g, d);
    }
    if (d.kind === 'priority') {
      const acts = d.actions, mine = a => a.id === lab.id;
      const used = lab.used = lab.used || {};
      const once = key => { const k = `${g.turnNo}:${g.phase}:${key}`; if (used[k]) return false; used[k] = true; return true; };
      const land = acts.findIndex(a => a.type === 'land' && mine(a));
      if (land >= 0) return land;
      const cast = acts.findIndex(a => a.type === 'cast' && mine(a));
      if (cast >= 0) {
        const trick = def.types.includes('Instant') && def.spell && (def.spell.targets || []).some(s => s.ai === 'good');
        const ok = isCounter(def) ? g.stack.some(s => s.controller === 1) : !trick ? !g.stack.length : (g.phase === 'blockers' && g.combat && g.combat.attackers.length) || (g.phase === 'main2' && g.turnNo >= 3);
        if (ok) return cast;
      }
      if (!g.stack.length) {
        const ab = acts.findIndex(a => mine(a) && ['ability', 'equip', 'crew'].includes(a.type) && (() => { const s = def.abilities[a.ab] || {}; if (s.sac === 'self' && !(g.phase === 'main2' && g.turnNo >= 3)) return false; if (s.tap && def.types.includes('Creature') && g.phase !== 'main2') return false; return true; })() && once(a.type + (a.ab || 0)));
        if (ab >= 0) return ab;
        const fl = acts.findIndex(a => a.type === 'float' && mine(a) && g.phase === 'main2' && once('float'));
        if (fl >= 0) return fl;
      }
      return -1;
    }
    if (d.kind === 'attackers') return d.options.includes(lab.id) ? [...new Set([...d.must, lab.id])] : d.must.slice();
    if (d.kind === 'blocks') {
      // The shown creature blocks if it can. Otherwise one other creature blocks, so blocking cards have a blocker.
      const who = d.blockers.includes(lab.id) ? lab.id : !def.types.includes('Creature') ? d.blockers[0] : null;
      const a = who ? d.attackers.find(x => (d.legal[who] || []).includes(x)) : null;
      return a ? [[who, a]] : [];
    }
    return AI.decide(g, d);
  }
  // Turns engine events about the shown card into sentences for the side panel.
  function narrate(g, evs) {
    const lab = g.cfg.lab; if (!lab) return [];
    const out = [], def = getDef(lab.card), ex = root.MTG_EXPLAIN.card(lab.card);
    const abil = (ex.sections.find(s => s.title === 'Abilities' || s.title === 'What it does') || { items: [] }).items;
    const pick = re => (abil.find(a => re.test(a.label + ' ' + a.text)) || abil[0] || {}).text;
    let taps = 0;
    for (const e of evs) {
      if (e.type === 'turn') out.push({ kind: 'turn', text: `Turn ${e.turn}: ${e.pid === 0 ? 'your turn' : "the opponent's turn"}.` });
      if (e.type === 'tap' && g.obj(e.id) && g.obj(e.id).controller === 0 && g.isT(g.obj(e.id), 'Land')) taps++;
      if (e.type === 'cast' && e.id === lab.id) out.push({ kind: 'key', text: `You cast ${lab.card}${taps ? `, tapping ${taps} land${taps > 1 ? 's' : ''} to pay ${root.MTG_EXPLAIN.manaSentence(def.costText)}` : ''}. It goes on the stack, where your opponent could respond.` });
      if (e.type === 'cast' && e.pid === 1) out.push({ kind: 'key', text: `The opponent casts ${g.obj(e.id).name}. Now ${lab.card} has something to answer.` });
      if (e.type === 'stack' && e.id === lab.id && e.kind === 'trigger') out.push({ kind: 'key', text: `Its triggered ability goes on the stack: ${pick(g.phase === 'attackers' ? /attack/i : g.phase === 'end' ? /end step/i : g.phase === 'upkeep' ? /upkeep/i : /enter/i) || e.label}` });
      if (e.type === 'stack' && e.id === lab.id && e.kind === 'ability') out.push({ kind: 'key', text: `You activate its ability (${e.label.replace(/^.*?: /, '')}). It goes on the stack and resolves when both players pass.` });
      if (e.type === 'resolve' && e.id === lab.id && e.kind === 'spell') out.push({ kind: 'key', text: def.types.includes('Instant') || def.types.includes('Sorcery') ? `${lab.card} resolves: ${pick(/./) || 'its effect happens'}. Then it goes to your graveyard.` : `${lab.card} resolves and enters the battlefield.` });
      if (e.type === 'enter' && e.id === lab.id) { const o = g.obj(e.id); if (g.isT(o, 'Land')) out.push({ kind: 'key', text: `${lab.card} enters the battlefield. You can tap it for mana right away.` }); else if (g.isCreature(o) && !g.has(o, 'Haste')) out.push({ kind: 'note', text: 'It just arrived, so it has summoning sickness: it can attack starting your next turn.' }); }
      if (e.type === 'attack' && e.ids.includes(lab.id)) { const o = g.obj(lab.id), k = [...g.v(o).kw].filter(x => /Flying|Menace|Trample|First strike|Double strike|Deathtouch|Lifelink|Vigilance/.test(x)); out.push({ kind: 'key', text: `${lab.card} attacks${k.length ? ` with ${k.join(', ').toLowerCase()}` : ''}.${g.has(o, 'Vigilance') ? ' Vigilance means it does not tap.' : ''}` }); }
      if (e.type === 'dmg' && e.id === lab.id) out.push({ kind: 'note', text: `${lab.card} takes ${e.n} damage.` });
      // Counter events carry the counter's kind in place of their type.
      if (e.id === lab.id && typeof e.n === 'number' && /\+1\/\+1|lore|quest|stun|fire|gold|double strike/.test(e.type)) out.push({ kind: 'note', text: `${lab.card} gets ${e.n > 1 ? e.n : 'a'} ${e.type} counter${e.n > 1 ? 's' : ''}.` });
      if (e.type === 'die' && e.id === lab.id) out.push({ kind: 'key', text: `${lab.card} dies and goes to your graveyard.` });
      if (e.type === 'leave' && e.id === lab.id && e.to === 'exile') out.push({ kind: 'key', text: `${lab.card} is exiled.` });
    }
    if (g.over) out.push({ kind: 'end', text: 'That is the end of the demonstration. Pick another card, or watch this one again.' });
    return out;
  }
  root.MTG_LAB = { cfg, decide, narrate, setup, landsFor, deckCards };
})(globalThis);
