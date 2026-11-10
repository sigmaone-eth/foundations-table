// When a human's priority can be skipped. Pure: reads the game and settings, changes nothing, needs no DOM.
(function (root) {
  'use strict';
  const defaults = () => ({ stops: { mine: {}, theirs: {} }, cautious: true });

  // Things that could be done right now besides playing a land or tapping for mana.
  const responses = d => d.actions.filter(a => a.type !== 'float' && a.type !== 'land');
  const real = d => d.actions.filter(a => a.type !== 'float');

  // A physical hand is unseen, so any open mana might be an instant.
  function maybeHolding(g, me, d) {
    const p = g.players[me];
    return p.physical && (responses(d).length > 0 || (p.physHand > 0 && g.availableMana(me) > 0));
  }

  // s: { fullControl, undoable, stops, cautious, passMode: null | 'opp' | 'turn' }. True means pass automatically.
  function autoPass(g, d, s) {
    const me = d.player, p = g.players[me];
    if (s.fullControl || s.undoable) return false;
    if (Object.entries(p.pool).some(([k, n]) => n - (k === 'R' ? p.keepR || 0 : 0) > 0)) return false;
    const cautious = s.cautious && maybeHolding(g, me, d);
    const canRespond = responses(d).length > 0 || cautious;
    const top = g.stack[g.stack.length - 1];
    if (top) {
      if (top.controller === me && top.kind !== 'trigger') return !!s.passMode;
      if (top.controller === me && s.passMode) return true;
      return !canRespond;
    }
    const myTurn = g.active === me;
    if (s.stops[myTurn ? 'mine' : 'theirs'][g.phase]) return false;
    if (s.passMode) return true;
    if (cautious) return false;
    const fighting = g.combat && g.combat.attackers.length > 0;
    if (myTurn) {
      if (g.phase === 'main1' || g.phase === 'main2') return real(d).length === 0;
      if ((g.phase === 'attackers' || g.phase === 'blockers') && fighting) return responses(d).length === 0;
      return true;
    }
    if ((g.phase === 'attackers' || g.phase === 'blockers') && fighting) return responses(d).length === 0;
    if (g.phase === 'end') return responses(d).length === 0;
    return true;
  }
  // Why a card that has no legal action right now can't be played. Mirrors the checks in legalActions.
  function whyNot(g, pid, card) {
    const d = card.def, p = g.players[pid];
    const main = g.active === pid && (g.phase === 'main1' || g.phase === 'main2') && !g.stack.length;
    if (d.types.includes('Land')) return !main ? 'Lands are played in your main phase, with an empty stack.' : p.landsPlayed >= g.landDrops(pid) ? 'You already played your land this turn.' : "Can't be played right now.";
    if (d.castIf && !d.castIf(g, card, pid)) return "Its casting condition isn't met.";
    if (!g.canCastTiming(pid, card)) return 'Only in your main phase, with an empty stack.';
    const cost = g.spellCost(pid, card, {});
    if (!g.canPay(pid, cost, g.payCtx(card))) {
      const need = Object.values(cost).reduce((n, v) => n + (typeof v === 'number' ? v : 0), 0) + (cost.h ? cost.h.length : 0), have = g.availableMana(pid);
      return have < need ? `Needs ${need} mana. You have ${have} available.` : "You can't make the right colors of mana.";
    }
    const sp = d.spell;
    if (sp && sp.targets && !g.targetsPossible(sp.targets, card, pid)) return 'No legal targets.';
    if (sp && sp.modes && !sp.modes.some(m => !m.targets || g.targetsPossible(m.targets, card, pid))) return 'No legal targets.';
    if (sp && sp.addCost && sp.addCost.discard && g.handSize(pid) - (card.zone === 'hand' ? 1 : 0) < 1) return 'Needs another card to discard.';
    return "Can't be played right now.";
  }
  function whyNotAttack(g, o) {
    if (!g.isCreature(o)) return null;
    if (o.tapped) return 'Tapped.';
    if (o.sick && !g.has(o, 'Haste')) return 'Summoning sick: it came in this turn.';
    return "Can't attack right now.";
  }
  function whyNotBlock(g, o) {
    if (!g.isCreature(o)) return null;
    return o.tapped ? 'Tapped.' : "Can't block right now.";
  }
  root.MTG_POLICY = { autoPass, defaults, responses, whyNot, whyNotAttack, whyNotBlock };
})(globalThis);
