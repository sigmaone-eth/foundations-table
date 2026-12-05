// Heuristic opponent. It only reads what a player could know: never the other seat's hand or library order.
(function (root) {
  'use strict';
  const { parseCost } = root.MTG;

  function evalCreature(g, o) {
    const v = g.v(o);
    let s = v.p * 2 + v.t + v.cmc * 0.4;
    for (const [k, w] of [['Flying', 3], ['Double strike', 4], ['First strike', 1.5], ['Deathtouch', 3], ['Lifelink', 2.5], ['Trample', 1.5], ['Menace', 1.5], ['Hexproof', 2], ['Indestructible', 5], ['Vigilance', 1], ['Haste', 0.5], ['Reach', 0.5]]) if (v.kw.has(k)) s += w;
    if (o.commander) s += 4;
    if (o.token) s -= 1.5;
    const d = g.adef(o);
    s += (d.abilities.length + d.triggers.length + d.statics.length) * 1.5;
    if (o.tapped) s -= 0.5;
    return s;
  }
  function evalPerm(g, o) {
    if (g.isCreature(o)) return evalCreature(g, o);
    const v = g.v(o);
    if (v.types.has('Land')) return 1 + (v.supers.has('Basic') ? 0 : 1);
    if (o.def.subs && o.def.subs.includes('Clue')) return 1;
    if (o.def.subs && o.def.subs.includes('Treasure')) return 1.5;
    return 3 + v.cmc * 1.4;
  }
  function evalCard(c) {
    const d = c.def;
    if (d.types.includes('Land')) return 1;
    let s = d.cmc * 1.6;
    if (d.types.includes('Creature')) s += (+d.p || 0) + (+d.t || 0) * 0.5;
    return s + 2;
  }
  const boardValue = (g, pid) => g.creatures(pid).reduce((a, o) => a + evalCreature(g, o), 0);
  const power = (g, pid) => g.creatures(pid).reduce((a, o) => a + Math.max(0, g.pow(o)), 0);

  function fightGain(g, a, b) {
    const kills = (x, y) => !g.has(y, 'Indestructible') && (g.pow(x) >= g.tou(y) - y.damage || (g.has(x, 'Deathtouch') && g.pow(x) > 0));
    return (kills(a, b) ? evalCreature(g, b) : -50) - (kills(b, a) ? evalCreature(g, a) * (a.earthbent ? 0.5 : 1) : 0);
  }
  function bestFight(g, pid) {
    const mine = g.creatures(pid), foes = g.oppCreatures(pid).filter(f => g.canTarget(f, pid));
    let best = null;
    for (const a of mine) for (const b of foes) {
      const gain = fightGain(g, a, b);
      if (gain > 0 && (!best || gain > best.gain)) best = { a, b, gain };
    }
    return best;
  }
  function bestBurnX(g, pid, card, maxOverride) {
    const max = maxOverride !== undefined ? maxOverride : g.maxX(pid, card, {});
    if (max <= 0) return null;
    const sp = card.def.spell || {}, specs = sp.targets || [];
    if (specs.some(s => s.any || s.player)) {
      const lethal = g.opps(pid).filter(q => g.players[q].life <= max).sort((a, b) => g.players[a].life - g.players[b].life)[0];
      if (lethal !== undefined) return { x: Math.max(1, g.players[lethal].life), lethal: true, target: null, player: lethal, val: 20 };
    }
    const c = { controller: pid, src: card, t: [] };
    const top = g.multi ? Math.max(1, ...g.opps(pid).map(q => threatOf(g, q))) : 1;
    const lean = o => (g.multi && o.controller !== pid ? 0.8 + 0.4 * threatOf(g, o.controller) / top : 1);
    const seen = new Set();
    let best = null;
    for (const s of specs) {
      for (const o of g.targetOptions(s, c)) {
        if (g.isPlayer(o) || seen.has(o) || o.controller === pid || !g.isCreature(o) || g.has(o, 'Indestructible')) continue;
        seen.add(o);
        const need = Math.max(1, g.tou(o) - o.damage);
        if (need > max) continue;
        const val = evalCreature(g, o) * lean(o);
        if (!best || val > best.val || (val === best.val && need < best.x)) best = { x: need, lethal: false, target: o, val };
      }
    }
    if (!best || best.val < Math.max(5, best.x + 2)) return null;
    return best;
  }
  function trickSpec(card) {
    const text = (card.def && card.def.text) || '';
    const m = text.match(/gets ([+-]\d+)\/([+-]\d+)/i);
    let dp = m ? +m[1] : 0, dt = m ? +m[2] : 0;
    const dbl = /double target creature's power/i.test(text);
    if (/\+1\/\+1 counter on target creature/i.test(text)) { dp += 1; dt += 1; }
    const kw = [];
    if (/gains? [^.\n]*first strike/i.test(text)) kw.push('First strike');
    if (/gains? [^.\n]*double strike/i.test(text)) kw.push('Double strike');
    if (/gains? [^.\n]*trample/i.test(text)) kw.push('Trample');
    if (/gains? [^.\n]*indestructible/i.test(text)) kw.push('Indestructible');
    if (/gains? [^.\n]*deathtouch/i.test(text)) kw.push('Deathtouch');
    if (/gains? [^.\n]*lifelink/i.test(text)) kw.push('Lifelink');
    const save = /when this creature dies, return it/i.test(text);
    if (!dp && !dt && !dbl && !kw.length && !save) return null;
    return { dp, dt, dbl, kw, save };
  }
  function bestCombatTrick(g, pid, card) {
    if (!g.combat || g.phase !== 'blockers' || !g.combat.attackers.length || g.stack.length) return null;
    const ts = trickSpec(card);
    if (!ts) return null;
    const sp = card.def.spell || {}, spec = sp.targets && sp.targets[0];
    if (!spec) return null;
    const legal = new Set(g.targetOptions(spec, { controller: pid, src: card, t: [] }));
    if (!legal.size) return null;
    const dmgToDef = {}, fights = [];
    for (const e of g.combat.attackers) {
      const a = g.obj(e.id); if (a.zone !== 'bf') continue;
      const bs = e.blockers.map(id => g.obj(id)).filter(b => b.zone === 'bf');
      const def = e.defender ?? g.opp(a.controller);
      const base = duel(g, a, bs);
      dmgToDef[def] = (dmgToDef[def] || 0) + base.through;
      fights.push({ a, bs, def, base });
    }
    let best = null;
    const consider = (target, score) => { if (score > 0 && (!best || score > best.score)) best = { target, score }; };
    for (const { a, bs, def, base } of fights) {
      const baseDead = new Set(base.dead);
      if (a.controller === pid && legal.has(a)) {
        const mod = { target: a, dp: ts.dbl ? Math.max(0, g.pow(a)) : ts.dp, dt: ts.dt, kw: ts.kw, save: ts.save };
        const after = duel(g, a, bs, mod);
        const defLife = g.players[def].life, baseDmg = dmgToDef[def] || 0, newDmg = baseDmg - base.through + after.through;
        const wasLethal = baseDmg >= defLife || (a.commander && base.through >= effectiveLife(g, def, a));
        const nowLethal = newDmg >= defLife || (a.commander && after.through >= effectiveLife(g, def, a));
        if (!wasLethal && nowLethal) { consider(a, 14 + (after.through - base.through) * 0.1); continue; }
        if (bs.length) {
          const saved = base.aDies && !after.aDies;
          const newKills = after.dead.filter(o => !baseDead.has(o));
          const killVal = newKills.reduce((n, o) => n + evalCreature(g, o), 0);
          const swing = (saved ? evalCreature(g, a) : 0) + killVal;
          if ((saved || newKills.length) && swing >= 5 && (!after.aDies || killVal >= evalCreature(g, a))) {
            consider(a, 5 + swing / 3);
          }
        }
      }
      if (a.controller !== pid && def === pid) {
        const myLife = g.players[pid].life, baseDmg = dmgToDef[pid] || 0;
        for (const b of bs) {
          if (b.controller !== pid || !legal.has(b)) continue;
          const mod = { target: b, dp: ts.dbl ? Math.max(0, g.pow(b)) : ts.dp, dt: ts.dt, kw: ts.kw, save: ts.save };
          const after = duel(g, a, bs, mod);
          const afterDead = new Set(after.dead);
          const savedList = base.dead.filter(o => o.controller === pid && !afterDead.has(o));
          const killedAtk = !base.aDies && after.aDies;
          const newDmg = baseDmg - base.through + after.through;
          if (baseDmg >= myLife && newDmg < myLife) { consider(b, 14); continue; }
          const swing = savedList.reduce((n, o) => n + evalCreature(g, o), 0) + (killedAtk ? evalCreature(g, a) : 0);
          if ((savedList.length || killedAtk) && swing >= 5 && (!afterDead.has(b) || (killedAtk && evalCreature(g, a) >= evalCreature(g, b)))) {
            consider(b, 5 + swing / 3);
          }
        }
      }
    }
    return best;
  }
  function teamPumpScore(g, pid, dp, dt) {
    if (g.active !== pid || g.phase !== 'blockers' || !g.combat || !g.combat.attackers.length || g.stack.length) return -1;
    const dmgBefore = {}, dmgAfter = {};
    let extraDmg = 0, swing = 0, lethalNow = false;
    for (const e of g.combat.attackers) {
      const a = g.obj(e.id); if (a.zone !== 'bf' || a.controller !== pid) continue;
      const bs = e.blockers.map(id => g.obj(id)).filter(b => b.zone === 'bf');
      const def = e.defender ?? g.opp(pid);
      const base = duel(g, a, bs);
      const after = duel(g, a, bs, { target: a, dp, dt });
      dmgBefore[def] = (dmgBefore[def] || 0) + base.through;
      dmgAfter[def] = (dmgAfter[def] || 0) + after.through;
      extraDmg += after.through - base.through;
      const baseDead = new Set(base.dead);
      if (base.aDies && !after.aDies) swing += evalCreature(g, a);
      for (const o of after.dead) if (!baseDead.has(o)) swing += evalCreature(g, o);
    }
    for (const def of Object.keys(dmgAfter)) {
      const life = g.players[+def].life;
      if (dmgBefore[def] < life && dmgAfter[def] >= life) lethalNow = true;
    }
    if (lethalNow) return 14;
    if (swing >= 5) return 6 + swing / 4;
    if (extraDmg >= 4) return 5.5 + extraDmg * 0.25;
    return -1;
  }
  function bestTargetFor(g, opts, ai, c) {
    const me = c ? c.controller : 0, threat = threatened(g, me);
    const top = g.multi ? Math.max(1, ...g.opps(me).map(q => threatOf(g, q))) : 1;
    const lean = o => (g.multi && o.controller !== me ? 0.8 + 0.4 * threatOf(g, o.controller) / top : 1);
    const burnX = ai === 'bad' && c && c.src && c.src.def && c.src.def.spell && c.src.def.spell.ai === 'burnX';
    const trickTarget = ai === 'good' && c && c.src && c.isSpell && g.phase === 'blockers' && g.combat && !g.stack.length
      ? (bestCombatTrick(g, me, c.src) || {}).target
      : null;
    const scored = opts.map((op, i) => {
      if (op.player !== undefined) {
        const isMe = op.player === me;
        if (ai === 'selfPlayer') return [isMe ? 10 : 1, i];
        if (ai === 'good') return [isMe ? 1 : -5, i];
        if (burnX && !isMe && c.x >= g.players[op.player].life) return [1000, i];
        return [isMe ? -100 : 3 + (g.players[op.player].life < 8 ? 15 : 0) + (g.multi ? threatOf(g, op.player) * 0.01 : 0), i];
      }
      const o = g.obj(op.obj);
      if (o.zone === 'stack') return [o.controller === me ? -100 : evalCard(o), i];
      if (o.zone !== 'bf') {
        const mine = o.owner === me;
        if (ai === 'bestCard') return [(mine ? 10 : 0) + evalCard(o), i];
        if (ai === 'oppCard' || ai === 'oopsCreature') return [(mine ? -20 : 10) + (o.def.types.includes('Creature') ? 8 : 0) + evalCard(o) * 0.1, i];
        return [evalCard(o), i];
      }
      const val = evalPerm(g, o);
      const isMine = o.controller === me;
      if (ai === 'fightMine') {
        const foes = g.oppCreatures(me).filter(f => g.canTarget(f, me));
        const best = foes.length ? Math.max(...foes.map(f => fightGain(g, o, f))) : -50;
        return [best > 0 ? best : -50, i];
      }
      if (ai === 'fightFoe' && c && c.t && c.t[0]) return [fightGain(g, c.t[0], o), i];
      if (ai === 'good' || ai === 'goodMany') return [isMine ? val + (threat.includes(o) ? 100 : 0) + (o === trickTarget ? 200 : 0) : -50, i];
      if (burnX && !isMine && g.isCreature(o)) {
        const kills = !g.has(o, 'Indestructible') && g.tou(o) - o.damage <= c.x;
        return [kills ? 50 + val * lean(o) : val * lean(o) * 0.2, i];
      }
      return [isMine ? -val - 50 : val * lean(o), i];
    });
    return scored.sort((a, b) => b[0] - a[0]);
  }

  // A 2/2 token scores below this. A real creature or a commander scores above it.
  const WORTH_SAVING = 7;
  // My permanents the top of the stack is about to hurt, most valuable first. Stack targets are public.
  function threatened(g, pid) {
    const top = g.stack[g.stack.length - 1];
    if (!top || top.controller === pid) return [];
    if (top.kind === 'spell' && top.src.def.spell && top.src.def.spell.ai === 'wrath') return g.creatures(pid).slice().sort((a, b) => evalCreature(g, b) - evalCreature(g, a)).slice(0, 1);
    return ((top.c && top.c._picked) || []).filter(o => !g.isPlayer(o) && o.zone === 'bf' && o.controller === pid).sort((a, b) => evalPerm(g, b) - evalPerm(g, a));
  }
  // Hexproof makes a targeted effect fizzle. Indestructible only stops damage and "destroy".
  function shieldWorks(g, top, card) {
    const text = (top.src && top.src.def.text) || '';
    const stopsDestroy = /destroy|damage/i.test(text) && !/exile|return|sacrifice|gets? -/i.test(text);
    const targeted = top.c && top.c._picked && top.c._picked.length > 0;
    if (card.def.spell.ai !== 'protect') return stopsDestroy;
    // A protect spell only helps if what it gives answers the threat: hexproof beats any targeted spell,
    // indestructible or a return-when-it-dies beats destroy and damage, a pump only beats damage.
    const mine = card.def.text || '';
    if (/hexproof|shroud|protection from/i.test(mine)) return targeted || stopsDestroy;
    if (/indestructible|dies|graveyard/i.test(mine)) return stopsDestroy;
    if (/[+]\d+\/[+]\d+/.test(mine)) return stopsDestroy && /damage/i.test(text) && !/destroy/i.test(text);
    return stopsDestroy;
  }
  function shieldScore(g, pid, card) {
    const top = g.stack[g.stack.length - 1], at = threatened(g, pid)[0];
    if (!at || !shieldWorks(g, top, card)) return -1;
    const val = evalPerm(g, at);
    return val >= WORTH_SAVING ? 6 + val / 3 : -1;
  }
  // A counterspell is for something that matters: three mana or more, a commander, or a threat to my board.
  function counterWorthIt(g, pid, top) {
    const at = threatened(g, pid)[0];
    // Opponents fighting each other are not my problem unless the spell is big.
    if (g.multi) return top.src.commander || top.src.def.cmc >= 5 || (!!at && evalPerm(g, at) >= WORTH_SAVING) || (top.src.def.cmc >= 3 && (top.c && top.c._picked || []).some(o => (g.isPlayer(o) ? o.id : o.controller) === pid));
    if (top.src.def.cmc >= 3 || top.src.commander) return true;
    return !!at && evalPerm(g, at) >= WORTH_SAVING;
  }

  // Score a castable spell; <=0 means hold it.
  function scoreSpell(g, pid, a) {
    const card = g.obj(a.id), d = card.def, sp = d.spell || {};
    const opp = g.opp(pid);
    // Several opponents: board-wide effects compare against the biggest board plus a share of the rest,
    // creature counts cover everyone, and "finish a player" looks at the lowest life.
    const opps = g.opps(pid), multi = g.multi;
    const agg = fn => { const v = opps.map(fn).sort((x, y) => y - x); return v.length ? v[0] + 0.35 * v.slice(1).reduce((s, x) => s + x, 0) : 0; };
    const foeC = multi ? g.oppCreatures(pid) : g.creatures(opp);
    const foeLife = multi ? Math.min(...opps.map(q => g.players[q].life)) : g.players[opp].life;
    const myBoard = boardValue(g, pid), oppBoard = multi ? agg(q => boardValue(g, q)) : boardValue(g, opp);
    const onStack = g.stack.length > 0;
    const myTurn = g.active === pid;
    const instantSpeed = d.types.includes('Instant') || d.kw.includes('Flash');
    const ai = sp.ai;
    if (ai === 'never') return -1;
    if (onStack && (ai === 'protect' || (sp.modes && sp.modes.some(m => m.ai === 'protect')))) return shieldScore(g, pid, card);
    if (ai === 'counter') {
      const top = g.stack[g.stack.length - 1];
      if (!top || top.kind !== 'spell' || top.controller === pid) return -1;
      if (top.src.def.cantCounter) return -1;
      const spec = sp.targets[0];
      if (spec.f && !spec.f(g, top.src, {})) return -1;
      if (!counterWorthIt(g, pid, top)) return -1;
      return 4 + top.src.def.cmc;
    }
    if (onStack) return -1;
    if (ai === 'fog') {
      if (myTurn || g.phase !== 'attackers' || !g.combat) return -1;
      const incoming = g.combat.attackers.filter(e => !multi || e.defender === pid).reduce((n, e) => n + g.pow(g.obj(e.id)), 0);
      return incoming >= Math.min(8, g.players[pid].life) ? 9 : -1;
    }
    if (instantSpeed && !d.types.includes('Creature') && !ai) {
      if (myTurn && g.phase !== 'main1') return -1;
    }
    if (d.types.includes('Instant') && (ai === 'drawInstant' || ai === 'drawX')) {
      if (g.active === pid || g.phase !== 'end') return -1;
      if (ai === 'drawX') { return g.availableMana(pid) >= 4 ? 6 : -1; }
      return 5;
    }
    const hasFn = typeof ai === 'function';
    if (hasFn) return ai(g, pid, card);
    switch (ai) {
      case 'wrath': {
        if (!myTurn) return -1;
        if (oppBoard > myBoard && (multi ? opps.reduce((t, q) => t + power(g, q), 0) * 0.6 : power(g, opp)) >= g.players[pid].life - 3 && foeC.length >= 1) return 14;
        return oppBoard > myBoard + 12 && foeC.length >= 2 ? 9 + (oppBoard - myBoard) / 8 : -1;
      }
      case 'sweep2': {
        const mine = g.creatures(pid).filter(o => g.tou(o) <= 2 && !g.hasSub(o, 'Dragon')).length;
        const theirs = foeC.filter(o => g.tou(o) <= 2 && !g.hasSub(o, 'Dragon')).length;
        return theirs >= mine + 2 ? 6 : -1;
      }
      case 'sweepX': {
        const avail = g.availableMana(pid) - 2;
        const theirs = foeC.filter(o => !g.has(o, 'Flying') && g.tou(o) <= avail).length;
        const mine = g.creatures(pid).filter(o => !g.has(o, 'Flying') && g.tou(o) <= avail).length;
        return myTurn && theirs >= mine + 2 ? 6 : -1;
      }
      case 'mutilate': {
        const n = g.controlsSubLand(pid, 'Swamp');
        const theirs = foeC.filter(o => g.tou(o) <= n).reduce((a, o) => a + evalCreature(g, o), 0);
        const mine = g.creatures(pid).filter(o => g.tou(o) <= n).reduce((a, o) => a + evalCreature(g, o), 0);
        return myTurn && theirs > mine + 10 ? 8 : -1;
      }
      case 'dust': {
        const col = q => g.mine(q, o => g.v(o).colors.length > 0).reduce((a, o) => a + evalPerm(g, o), 0);
        return myTurn && (multi ? agg(col) : col(opp)) > col(pid) + 15 ? 10 : -1;
      }
      case 'hex': return myTurn && foeC.length >= 3 && oppBoard > myBoard ? 9 : -1;
      case 'edict': return foeC.length >= 1 ? 5 + d.cmc * 0.8 : -1;
      case 'ezuri': return myTurn && foeC.length >= 2 ? 10 : -1;
      case 'overrun': {
        if (!myTurn || g.phase !== 'main1') return -1;
        const n = g.maxPower(pid);
        const ready = g.creatures(pid).filter(o => g.canAttack(o)).length;
        return ready >= 2 && n * ready + power(g, pid) >= foeLife ? 12 : (ready >= 3 ? 5 : -1);
      }
      case 'onslaught': return g.maxPower(pid) >= 4 && foeC.length ? 6 : -1;
      case 'bite': {
        if (!myTurn && !instantSpeed) return -1;
        const best = g.creatures(pid).filter(o => g.pow(o) > 0).sort((x, y) => g.pow(y) - g.pow(x))[0];
        const foe = foeC.filter(o => !g.has(o, 'Hexproof'));
        if (!best || !foe.length) return -1;
        const pw = g.pow(best);
        return foe.some(o => g.tou(o) <= pw) ? 6 : -1;
      }
      case 'draw': return myTurn && g.phase === 'main2' ? 4 : (myTurn ? 1.5 : -1);
      case 'protect':
      case 'combatTrick': {
        const trick = bestCombatTrick(g, pid, card);
        return trick ? trick.score : -1;
      }
      case 'burnX': {
        const plan = bestBurnX(g, pid, card);
        if (!plan) return -1;
        if (plan.lethal) return 14;
        if (instantSpeed && myTurn && g.phase !== 'main1' && g.phase !== 'blockers') return -1;
        return 4 + plan.val / 2;
      }
      case 'goblinSurprise': {
        const ps = teamPumpScore(g, pid, 2, 0);
        if (ps > 0) return ps;
        if (!myTurn && g.phase === 'end') return 6;
        if (!myTurn && g.phase === 'attackers' && g.combat && g.combat.attackers.some(e => (e.defender ?? g.opp(g.active)) === pid)) return 6;
        return -1;
      }
      case 'bushwhack': {
        if (!myTurn) return -1;
        const bf = bestFight(g, pid);
        if (bf && bf.gain >= 4) return 5 + bf.gain / 2;
        const lands = g.count(pid, o => g.isT(o, 'Land'));
        const hasLand = g.players[pid].hand.some(c => c.def.types.includes('Land'));
        return lands < 5 || (lands < 7 && !hasLand) ? 4.5 : -1;
      }
      case 'token': return 5 + d.cmc;
      case 'aura': return g.creatures(pid).length ? 6 : -1;
    }
    // Targeted removal
    const specs = sp.targets || (sp.modes && sp.modes.flatMap(m => m.targets || [])) || [];
    if (specs.some(s => s.ai === 'bad' && !s.any && s.player !== true)) {
      const c = { controller: pid, src: card, t: [] };
      const tOpts = specs.filter(s => s.ai === 'bad').flatMap(s => g.targetOptions(s, c));
      const foes = tOpts.filter(o => !g.isPlayer(o) && o.controller !== pid);
      if (!foes.length) return -1;
      const best = Math.max(...foes.map(o => evalPerm(g, o)));
      if (best < 5) return -1;
      if (instantSpeed && myTurn && g.phase !== 'main1' ) return -1;
      return 4 + best / 2;
    }
    if (specs.some(s => s.any)) {
      const foes = foeC.filter(o => !g.has(o, 'Hexproof'));
      if (foeLife <= 3) return 12;
      if (foes.some(o => g.tou(o) - o.damage <= 3 && evalCreature(g, o) >= 4)) return 5;
      return g.phase === 'end' && !myTurn ? 2 : -1;
    }
    // Permanents
    if (d.name === 'Graveborn Muse' && g.players[pid].life < 16) return -1;
    if (d.types.includes('Creature')) return 3 + d.cmc * 1.2 + (+d.p || 0) * 0.2 + (card.zone === 'command' ? 1 : 0);
    if (d.types.includes('Artifact') || d.types.includes('Enchantment')) {
      const manaRock = d.mana && d.mana.length;
      const lands = g.count(pid, o => g.isT(o, 'Land'));
      return manaRock && lands < 8 ? 7 : 3 + d.cmc;
    }
    return 2;
  }

  function scoreAbility(g, o, ab, pid) {
    if (g.stack.length) return 0;
    switch (ab.ai) {
      case 'waterbend52': {
        if (!g.combat || g.phase !== 'blockers' || !g.combat.attackers.length) return 0;
        if (g.temps.some(t => t.ids.includes(o.id) && t.base)) return 0;
        const dp = 5 - (+o.def.p || 2), dt = 2 - (+o.def.t || 5);
        if (leftOf(g, o) + dt <= 0) return 0;
        const atkE = g.attackEntry(o);
        if (atkE) {
          const bs = atkE.blockers.map(id => g.obj(id)).filter(b => b.zone === 'bf');
          const def = atkE.defender ?? g.opp(pid);
          const base = duel(g, o, bs), after = duel(g, o, bs, { target: o, dp, dt });
          if (!bs.length) return after.through >= g.players[def].life ? 12 : 5;
          const baseDead = new Set(base.dead);
          const killVal = after.dead.filter(x => !baseDead.has(x)).reduce((n, x) => n + evalCreature(g, x), 0);
          const lostSelf = !base.aDies && after.aDies ? evalCreature(g, o) : 0;
          return killVal > lostSelf + 1 ? 6 : 0;
        }
        const blkE = g.combat.attackers.find(e => e.blockers.includes(o.id));
        const blkA = blkE ? g.obj(blkE.id) : null;
        if (blkA && blkA.zone === 'bf') {
          const bs = blkE.blockers.map(id => g.obj(id)).filter(b => b.zone === 'bf');
          const base = duel(g, blkA, bs), after = duel(g, blkA, bs, { target: o, dp, dt });
          const killedAtk = !base.aDies && after.aDies ? evalCreature(g, blkA) : 0;
          const lostSelf = !base.dead.includes(o) && after.dead.includes(o) ? evalCreature(g, o) : 0;
          return killedAtk > lostSelf + 1 ? 6 : 0;
        }
        return 0;
      }
      case 'waterbendLoot': {
        if (g.active === pid || g.phase !== 'end') return 0;
        if (g.handSize(pid) < 1 || g.players[pid].lib.length <= 5) return 0;
        return 5;
      }
      case 'waterbendUnblockable': {
        if (g.active !== pid || g.phase !== 'begincombat') return 0;
        if (!g.canAttack(o) || g.has(o, 'Unblockable') || g.pow(o) <= 0) return 0;
        if (!g.oppCreatures(pid).some(b => !b.tapped && g.canBlock(b, o))) return 0;
        const plan = g.planPayment(pid, g.abCost(o, ab, pid), { waterbend: true, src: o });
        if (!plan || plan.sources.some(x => x.o === o)) return 0;
        return 5;
      }
      case 'pathExile': {
        if (g.active !== pid || g.phase !== 'main2') return 0;
        const t = g.attached(o);
        if (!t || t.controller === pid) return 0;
        return 2 + Math.min(1.8, evalCreature(g, t) / 12);
      }
      case 'endReturn': {
        return g.active !== pid && g.phase === 'end' ? 5 : 0;
      }
    }
    return 0;
  }

  function chooseMain(g, dec) {
    const pid = dec.player, acts = dec.actions;
    // Play a land first
    const lands = acts.map((a, i) => [a, i]).filter(([a]) => a.type === 'land');
    if (lands.length) {
      lands.sort(([a], [b]) => landValue(g, pid, g.obj(b.id)) - landValue(g, pid, g.obj(a.id)));
      return lands[0][1];
    }
    const scored = [];
    acts.forEach((a, i) => {
      let s = -1;
      if (a.type === 'cast') { s = scoreSpell(g, pid, a); }
      else if (a.type === 'ability') {
        const o = g.obj(a.id); const ab = (o.zone === 'bf' ? g.adef(o) : o.def).abilities[a.ab];
        s = typeof ab.ai === 'function' ? ab.ai(g, o, pid) : (ab.ai ? scoreAbility(g, o, ab, pid) : 0);
      } else if (a.type === 'equip') {
        const o = g.obj(a.id);
        s = !g.attached(o) && g.active === pid && g.phase === 'main1' && g.creatures(pid).some(c => g.canAttack(c) || c.commander) ? 3 : 0;
      } else if (a.type === 'crew') {
        const o = g.obj(a.id);
        const idle = g.creatures(pid).filter(x => !x.tapped && !g.canAttack(x));
        let pw = idle.reduce((n, x) => n + g.pow(x), 0);
        s = g.phase === 'begincombat' && g.active === pid && pw >= o.def.crew ? 5 : 0;
      } else if (a.type === 'cycle') {
        const lands2 = g.count(pid, x => g.isT(x, 'Land'));
        s = lands2 >= 7 && g.phase === 'end' && g.active !== pid ? 2 : 0;
      }
      if (s > 0) scored.push({ i, s, a });
    });
    if (!scored.length) return -1;
    scored.sort((x, y) => y.s - x.s);
    const mainPhase = g.active === pid && (g.phase === 'main1' || g.phase === 'main2') && !g.stack.length;
    return (mainPhase ? planMana(g, pid, scored) : scored[0]).i;
  }
  const costSize = a => {
    const c = a.alt || a.cost; if (!c) return 0;
    return Object.values(c).reduce((n, v) => n + (typeof v === 'number' ? v : 0), 0) + (c.h ? c.h.length : 0);
  };
  // Spends this turn's mana on the best-fitting set of plays rather than the single biggest one.
  function planMana(g, pid, scored) {
    const list = scored.slice(0, 10);
    const pay = list.map(x => (x.a.type === 'cast' ? costSize(x.a) : 0));
    const open = g.availableMana(pid);
    const keep = reserveFor(g, pid);
    let best = 0, top = -1;
    for (let m = 1; m < (1 << list.length); m++) {
      let mana = 0, s = 0;
      for (let k = 0; k < list.length; k++) if (m & (1 << k)) { mana += pay[k]; s += list[k].s; }
      if (mana > open) continue;
      const v = s + mana - (keep && open - mana < keep ? holdCost(g, pid) : 0);
      if (v > top) { top = v; best = m; }
    }
    for (let k = 0; k < list.length; k++) if (best & (1 << k)) return list[k];
    return list[0];
  }
  // What tapping below the held mana costs when comparing plays. A settled board can afford to wait.
  const holdCost = (g, pid) => (g.count(pid, o => g.isT(o, 'Land')) >= 6 ? 9 : 3);
  // Mana worth leaving up for an instant held in hand, once the board can afford to wait.
  function reserveFor(g, pid) {
    const p = g.players[pid];
    if (g.count(pid, o => g.isT(o, 'Land')) < 4 || !g.creatures(pid).length) return 0;
    let need = 0;
    for (const c of p.hand) {
      const ai = c.def.spell && c.def.spell.ai;
      if (['counter', 'fog', 'protect', 'drawX', 'drawInstant'].includes(ai)) { const size = g.spellCost(pid, c, {}); const n = Object.values(size).reduce((t, v) => t + (typeof v === 'number' ? v : 0), 0) + (ai === 'drawX' ? 3 : 0); need = need ? Math.min(need, n) : n; }
    }
    return need;
  }
  function landValue(g, pid, c) {
    const lands = g.count(pid, o => g.isT(o, 'Land'));
    let v = 1;
    if (c.def.entersTapped || (c.def.entersTappedIf && c.def.entersTappedIf(g, c, pid))) v -= lands < 4 ? 1 : 0;
    if (c.def.mana && c.def.mana.some(m => m.make !== 'C')) v += 0.5;
    if (c.def.abilities && c.def.abilities.length) v += 0.2;
    return v;
  }

  // How much a point of life is worth, in creature-value terms. Rises steeply near zero.
  const lifeWeight = life => 14 / (Math.max(1, life) + 6);
  const leftOf = (g, o) => g.tou(o) - o.damage;

  // Plays out one attacker against its blockers: first strike, deathtouch, trample, indestructible.
  function duel(g, a, blockers, mod) {
    const isMod = o => mod && mod.target === o;
    const hasK = (o, k) => g.has(o, k) || (isMod(o) && mod.kw && mod.kw.includes(k));
    const powOf = o => Math.max(0, g.pow(o) + (isMod(o) ? (mod.dp || 0) : 0));
    const hpOf = o => leftOf(g, o) + (isMod(o) ? (mod.dt || 0) : 0);
    const firstS = o => hasK(o, 'First strike') || hasK(o, 'Double strike');
    const deals = (o, first) => (first ? firstS(o) : (!hasK(o, 'First strike') || hasK(o, 'Double strike')));
    const pa = powOf(a);
    const aDT = hasK(a, 'Deathtouch'), aInd = hasK(a, 'Indestructible') || (isMod(a) && !!mod.save);
    let aHp = hpOf(a), aPoison = false, through = 0;
    const live = blockers.map(o => ({ o, hp: hpOf(o), dead: false, ind: hasK(o, 'Indestructible') || (isMod(o) && !!mod.save) }));
    const wasBlocked = blockers.length > 0;
    for (const first of [true, false]) {
      const aAlive = (aHp > 0 && !aPoison) || aInd;
      const hits = live.filter(x => !x.dead && deals(x.o, first)).map(x => [powOf(x.o), hasK(x.o, 'Deathtouch')]);
      if (aAlive && deals(a, first) && pa > 0) {
        if (!wasBlocked) through += pa;
        else {
          const alive = live.filter(x => !x.dead).sort((x, y) => x.hp - y.hp);
          if (!alive.length) { if (hasK(a, 'Trample')) through += pa; }
          else {
            let left = pa;
            alive.forEach((x, i) => {
              const lethal = aDT ? 1 : Math.max(1, x.hp);
              const give = i === alive.length - 1 && !hasK(a, 'Trample') ? left : Math.min(lethal, left);
              if (give > 0) { x.hp -= give; if (aDT) x.hp = Math.min(x.hp, 0); left -= give; }
            });
            if (left > 0 && hasK(a, 'Trample')) through += left;
          }
        }
      }
      for (const [n, dt] of hits) { if (n > 0) { aHp -= n; if (dt) aPoison = true; } }
      for (const x of live) if (x.hp <= 0 && !x.ind) x.dead = true;
    }
    return { aDies: (aHp <= 0 || aPoison) && !aInd, dead: live.filter(x => x.dead).map(x => x.o), through };
  }

  // Life this attacker threatens, counting commander damage as its own smaller life total.
  function effectiveLife(g, pid, a) {
    const life = g.players[pid].life;
    if (!a.commander) return life;
    return Math.min(life, 21 - (g.players[pid].cmdDmg[a.id] || 0));
  }

  // Which blocks are worth making. Reads the board only. Also used to predict the other seat's blocks.
  function planBlocks(g, pid, atks, avail, fast) {
    const life = g.players[pid].life;
    const lw = lifeWeight(life);
    const order = atks.slice().sort((x, y) => g.pow(y) - g.pow(x));
    const used = new Set(); const pairs = [];
    const blockedBy = new Map();
    for (const a of order) {
      const list = avail.filter(b => !used.has(b) && g.canBlock(b, a));
      if (!list.length) continue;
      const open = duel(g, a, []).through;
      const w = a.commander ? Math.max(lw, lifeWeight(effectiveLife(g, pid, a))) : lw;
      const worth = bs => {
        const r = duel(g, a, bs);
        return (r.aDies ? evalCreature(g, a) : 0) - r.dead.reduce((n, o) => n + evalCreature(g, o), 0) + (open - r.through) * w;
      };
      let best = null, bestS = 0.25;
      if (!g.has(a, 'Menace')) for (const b of list) { const v = worth([b]); if (v > bestS) { bestS = v; best = [b]; } }
      const noGang = g.pow(a) >= 4 && g.bf.some(o => o.controller === a.controller && g.adef(o).noGangBlocks);
      if (!noGang && list.length >= 2 && !(fast && !g.has(a, 'Menace') && list.length > 4)) {
        const top = list.slice().sort((x, y) => g.pow(y) - g.pow(x)).slice(0, fast ? 4 : 6);
        for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) {
          const v = worth([top[i], top[j]]) - 0.5;
          if (v > bestS) { bestS = v; best = [top[i], top[j]]; }
        }
      }
      if (best) { best.forEach(b => { used.add(b); pairs.push([b.id, a.id]); }); blockedBy.set(a, best); }
    }
    // Not dying comes first: throw the cheapest bodies in front of whatever is left.
    const damageNow = () => order.reduce((n, a) => n + duel(g, a, blockedBy.get(a) || []).through, 0);
    const lethalNow = () => damageNow() >= life || order.some(a => a.commander && duel(g, a, blockedBy.get(a) || []).through >= effectiveLife(g, pid, a));
    const canChump = x => {
      if (blockedBy.has(x)) return false;
      if (g.cfg.v >= 4 && g.has(x, 'Menace') && g.noGangBlocks(x)) return false;
      return avail.filter(b => !used.has(b) && g.canBlock(b, x)).length >= (g.has(x, 'Menace') ? 2 : 1);
    };
    for (let guard = 0; guard < 40 && lethalNow(); guard++) {
      const a = order.filter(x => !g.has(x, 'Trample')).find(canChump) || order.find(canChump);
      if (!a) break;
      const free = avail.filter(b => !used.has(b) && g.canBlock(b, a)).sort((x, y) => evalCreature(g, x) - evalCreature(g, y)).slice(0, g.has(a, 'Menace') ? 2 : 1);
      free.forEach(b => { used.add(b); pairs.push([b.id, a.id]); }); blockedBy.set(a, free);
    }
    return { pairs, blockedBy };
  }

  // Damage the other seat could swing back with on its next turn, given who is left to block.
  function crackBack(g, opp, oppDead, homeBlockers) {
    const threats = g.creatures(opp).filter(o => !oppDead.has(o) && g.pow(o) > 0 && !g.has(o, 'Defender') && !g.has(o, 'CantAttack')).sort((x, y) => g.pow(y) - g.pow(x));
    const free = homeBlockers.slice();
    let total = 0;
    for (const a of threats) {
      if (g.has(a, 'Menace')) { const two = free.filter(b => g.canBlock({ ...b, tapped: false }, a) || g.canBlock(b, a)); if (two.length >= 2) { free.splice(free.indexOf(two[0]), 1); free.splice(free.indexOf(two[1]), 1); continue; } total += g.pow(a); continue; }
      const i = free.findIndex(b => blockerCould(g, b, a));
      if (i >= 0) { const [blk] = free.splice(i, 1); if (g.has(a, 'Trample')) total += Math.max(0, g.pow(a) - g.tou(blk)); continue; }
      total += g.pow(a);
    }
    return total;
  }
  // canBlock also checks tapped, which does not apply: attackers are judged for next turn.
  function blockerCould(g, b, a) {
    if (g.has(b, 'CantBlock')) return false;
    if (g.has(a, 'Unblockable')) return false;
    if (g.has(a, 'Flying') && !g.has(b, 'Flying') && !g.has(b, 'Reach')) return false;
    if (g.has(a, 'BlockPow3') && g.pow(b) <= 2) return false;
    return true;
  }

  // Two players: attack the opponent. More: each attacker goes to whichever opponent it does most against,
  // or stays home to block.
  function chooseAttackers(g, dec) {
    const defenders = dec.defenders || [g.opp(dec.player)];
    if (defenders.length <= 1) return attackPlan(g, dec, defenders[0] ?? g.opp(dec.player)).chosen;
    return multiAttack(g, dec, defenders);
  }
  function multiAttack(g, dec, defs) {
    const pid = dec.player, myLife = g.players[pid].life, homeAll = g.creatures(pid);
    const taxFor = d => (dec.taxBy ? dec.taxBy[d] || 0 : dec.tax || 0);
    const mustSet = new Set(dec.must || []);
    const atk = dec.options.map(id => g.obj(id)).filter(o => g.pow(o) > 0 || mustSet.has(o.id));
    const must = atk.filter(o => mustSet.has(o.id));
    const freeDef = defs.find(d => taxFor(d) === 0);
    const threat = Object.fromEntries(defs.map(d => [d, threatOf(g, d)]));
    const top = Math.max(1, ...Object.values(threat));
    const blockersOf = Object.fromEntries(defs.map(d => [d, g.creatures(d).filter(o => !o.tapped)]));
    const fast = atk.length + defs.reduce((n, d) => n + blockersOf[d].length, 0) > 14;
    const score = asg => {
      let val = 0, gain = 0; const lost = new Set(), dead = new Set();
      for (const d of defs) {
        const set = atk.filter(a => asg.get(a) === d);
        if (!set.length) continue;
        const life = g.players[d].life;
        const { blockedBy } = planBlocks(g, d, set, blockersOf[d], fast);
        let dmg = 0, cmdLethal = false;
        for (const a of set) {
          const r = duel(g, a, blockedBy.get(a) || []);
          dmg += r.through;
          if (g.has(a, 'Lifelink')) gain += g.pow(a);
          if (r.aDies) { lost.add(a); val -= evalCreature(g, a); }
          for (const o of r.dead) { dead.add(o); val += evalCreature(g, o); }
          if (a.commander && r.through >= effectiveLife(g, d, a)) cmdLethal = true;
          if (g.adef(a).abilities.some(ab => ab.tap)) val -= 1.5;
        }
        // Knocking a player out removes a whole opponent; otherwise damage counts more against the leader.
        if (dmg >= life || cmdLethal) val += 60 + threat[d] * 0.5;
        else val += dmg * Math.max(0.45, lifeWeight(life)) * (0.75 + 0.5 * threat[d] / top);
      }
      const home = homeAll.filter(o => !lost.has(o) && (!asg.has(o) || g.has(o, 'Vigilance')));
      // Every opponent takes a turn before mine. They can also hit each other, so count part of each swing.
      const back = defs.reduce((n, d) => n + crackBack(g, d, dead, home), 0) * 0.6;
      const after = myLife + gain - back;
      val += gain * lifeWeight(myLife) * 0.5;
      if (after <= 0) val -= 200 + back; else if (after <= 3) val -= 40; else val -= back * lifeWeight(after) * 0.35;
      return val - [...asg.values()].reduce((n, d) => n + taxFor(d), 0) * 0.8;
    };
    // Start from the best all-in-on-one-player plan, then move single attackers while it helps.
    let cur = new Map();
    for (const d of defs) {
      const plan = attackPlan(g, dec, d), m = new Map(plan.chosen.map(id => [g.obj(id), d]));
      if (!cur.size || score(m) > score(cur)) cur = m;
    }
    for (const a of must) if (!cur.has(a)) cur.set(a, freeDef !== undefined ? freeDef : defs[0]);
    let curS = score(cur);
    for (let round = 0; round < 12; round++) {
      let best = null, bestS = curS + 0.01;
      for (const a of atk) {
        for (const d of [undefined, ...defs]) {
          if (cur.get(a) === d || (d === undefined && must.includes(a))) continue;
          const next = new Map(cur); if (d === undefined) next.delete(a); else next.set(a, d);
          const v = score(next);
          if (v > bestS) { bestS = v; best = next; }
        }
      }
      if (!best) break;
      cur = best; curS = bestS;
    }
    let pairs = [...cur].map(([o, d]) => [o.id, d]);
    // Keep the strongest attackers whose taxes fit the open mana.
    if (pairs.some(([, d]) => taxFor(d) > 0)) {
      let left = dec.mana;
      const free = pairs.filter(([, d]) => taxFor(d) === 0);
      const taxed = pairs.filter(([, d]) => taxFor(d) > 0).sort((x, y) => g.pow(g.obj(y[0])) - g.pow(g.obj(x[0])));
      const kept = [...free];
      for (const p of taxed) {
        const t = taxFor(p[1]);
        if (t <= left) { kept.push(p); left -= t; }
        else if (mustSet.has(p[0]) && freeDef !== undefined) kept.push([p[0], freeDef]);
      }
      pairs = kept;
    }
    return pairs;
  }
  function attackPlan(g, dec, opp) {
    const pid = dec.player;
    const mustSet = new Set(dec.must || []);
    const atk = dec.options.map(id => g.obj(id)).filter(o => g.pow(o) > 0 || mustSet.has(o.id));
    const blockers = g.creatures(opp).filter(o => !o.tapped);
    const oppLife = g.players[opp].life, myLife = g.players[pid].life;
    const homeAll = g.creatures(pid);
    const fast = atk.length + blockers.length > 14;
    const offense = Math.max(0.45, lifeWeight(oppLife));
    // The tax for attacking this opponent only (Propaganda belongs to the player who controls it).
    const T = dec.taxBy ? dec.taxBy[opp] || 0 : dec.tax;
    const must = T > 0 ? [] : atk.filter(o => mustSet.has(o.id));
    const taxOf = n => (T > 0 ? n * T * 0.8 : 0);
    const score = set => {
      const { blockedBy } = planBlocks(g, opp, set, blockers, fast);
      let dmg = 0, gain = 0, val = 0, cmdLethal = false; const dead = new Set(), lost = new Set();
      for (const a of set) {
        const bs = blockedBy.get(a) || [];
        const r = duel(g, a, bs);
        dmg += r.through;
        if (g.has(a, 'Lifelink')) gain += g.pow(a);
        if (r.aDies) { lost.add(a); val -= evalCreature(g, a); }
        for (const o of r.dead) { dead.add(o); val += evalCreature(g, o); }
        if (a.commander && r.through >= effectiveLife(g, opp, a)) cmdLethal = true;
        if (g.adef(a).abilities.some(ab => ab.tap)) val -= 1.5;
      }
      if (dmg >= oppLife || cmdLethal) return 100000 + dmg;
      const home = homeAll.filter(o => !lost.has(o) && (!set.includes(o) || g.has(o, 'Vigilance')));
      const back = crackBack(g, opp, dead, home);
      const after = myLife + gain - back;
      val += dmg * offense + gain * lifeWeight(myLife) * 0.5;
      // A margin of 3 stands in for tricks and new threats the other seat may have.
      if (after <= 0) val -= 200 + back; else if (after <= 3) val -= 40; else val -= back * lifeWeight(after) * 0.35;
      return val - taxOf(set.length);
    };
    let cur = must.slice(), curS = score(cur);
    const allIn = atk.slice(), allS = score(allIn);
    if (allS > curS) { cur = allIn; curS = allS; }
    for (let round = 0; round < 12; round++) {
      let best = null, bestS = curS + 0.01;
      for (const o of atk) {
        if (must.includes(o)) continue;
        const next = cur.includes(o) ? cur.filter(x => x !== o) : [...cur, o];
        const v = score(next);
        if (v > bestS) { bestS = v; best = next; }
      }
      if (!best) break;
      cur = best; curS = bestS;
    }
    const chosen = cur.map(o => o.id);
    if (T > 0) {
      const afford = Math.floor(dec.mana / T);
      chosen.sort((a, b) => g.pow(g.obj(b)) - g.pow(g.obj(a)));
      return { chosen: chosen.slice(0, afford), score: curS };
    }
    return { chosen, score: curS };
  }
  // How dangerous an opponent looks: their board, plus a pull toward whoever is close to dying.
  function threatOf(g, pid) {
    const p = g.players[pid];
    return boardValue(g, pid) + power(g, pid) * 0.5 + g.handSize(pid) * 0.6 + Math.max(0, p.life - 20) * 0.1;
  }

  function chooseBlocksV4(g, dec, atks, avail) {
    const pid = dec.player, tax = dec.blockTax || 0;
    const lures = atks.filter(a => g.adef(a).lure);
    const ok = pairs => !dec.check || dec.check(pairs);
    const canAfford = n => !tax || !n || g.canPay(pid, { ...parseCost(''), g: n * tax });
    const trimTax = blockedBy => {
      const out = [];
      for (const [a, bs] of blockedBy) if (canAfford(out.length + bs.length)) for (const b of bs) out.push([b.id, a.id]);
      return out;
    };
    const scorePlan = pairs => {
      const by = new Map(); for (const [b, a] of pairs) { const ao = g.obj(a); (by.get(ao) || (by.set(ao, []), by.get(ao))).push(g.obj(b)); }
      const life = g.players[pid].life, lw = lifeWeight(life);
      let s = 0, dmg = 0, cmdLethal = false;
      for (const a of atks) {
        const bs = by.get(a) || [], r = duel(g, a, bs);
        dmg += r.through;
        if (a.commander && r.through >= effectiveLife(g, pid, a)) cmdLethal = true;
        s += (r.aDies ? evalCreature(g, a) : 0) - r.dead.reduce((n, o) => n + evalCreature(g, o), 0) - r.through * lw;
      }
      if (dmg >= life || cmdLethal) s -= 10000;
      return s - pairs.length * tax * 0.4;
    };
    if (!lures.length) {
      const { pairs, blockedBy } = planBlocks(g, pid, atks, avail, false);
      const out = tax ? trimTax(blockedBy) : pairs;
      return ok(out) ? out : [];
    }
    if (!tax) {
      // Maximize lure requirements first (cheapest bodies first for single-blocker lures), then plan remaining blocks.
      const cheap = avail.slice().sort((x, y) => evalCreature(g, x) - evalCreature(g, y));
      const lurePairs = g.bestLureBlocks(cheap, lures);
      const usedLure = new Set(lurePairs.map(([b]) => b)), lureSet = new Set(lures);
      const restAvail = avail.filter(b => !usedLure.has(b.id)), restAtks = atks.filter(a => !lureSet.has(a));
      const out = restAvail.length && restAtks.length ? [...lurePairs, ...planBlocks(g, pid, restAtks, restAvail, false).pairs] : lurePairs;
      return ok(out) ? out : lurePairs;
    }
    const { blockedBy } = planBlocks(g, pid, atks, avail, false);
    const base = trimTax(blockedBy);
    if (ok(base)) return base;
    const cands = [[]], lureIds = new Set(lures.map(a => a.id));
    const onlyLure = base.filter(([, a]) => lureIds.has(a));
    if (onlyLure.length && ok(onlyLure)) cands.push(onlyLure);
    const reass = g.bestLureBlocks(base.map(([b]) => g.obj(b)), lures);
    if (reass.length) {
      const usedR = new Set(reass.map(([b]) => b)), kept = [];
      for (const [a, bs] of blockedBy) {
        if (lureIds.has(a.id) || bs.some(b => usedR.has(b.id))) continue;
        if (canAfford(reass.length + kept.length + bs.length)) for (const b of bs) kept.push([b.id, a.id]);
      }
      const combo = [...reass, ...kept];
      if (ok(combo)) cands.push(combo);
      else if (ok(reass)) cands.push(reass);
    }
    let best = cands[0], bestS = scorePlan(best);
    for (let i = 1; i < cands.length; i++) { const s = scorePlan(cands[i]); if (s > bestS) { bestS = s; best = cands[i]; } }
    return best;
  }

  function chooseBlocks(g, dec) {
    const pid = dec.player;
    const atks = dec.attackers.map(id => g.obj(id));
    const avail = dec.blockers.map(id => g.obj(id));
    if (g.cfg.v >= 4) return chooseBlocksV4(g, dec, atks, avail);
    const { pairs } = planBlocks(g, pid, atks, avail, false);
    if (dec.blockTax) { const afford = g.availableMana(pid); return pairs.slice(0, afford); }
    return pairs;
  }

  // Creatures that this combat is about to kill: free to sacrifice for value.
  function doomed(g, pid) {
    const out = new Set();
    if (!g.combat || g.phase !== 'blockers') return out;
    for (const e of g.combat.attackers) {
      const a = g.obj(e.id), bs = e.blockers.map(id => g.obj(id)).filter(b => b.zone === 'bf');
      const r = duel(g, a, bs);
      if (a.controller === pid && r.aDies && bs.length) out.add(a);
      for (const o of r.dead) if (o.controller === pid) out.add(o);
    }
    return out;
  }
  // Sacrifice outlets: worth it for a dying creature, or when the payoff beats what goes away.
  function sacForTokens(g, s, pid) {
    const others = g.creatures(pid).filter(o => o !== s);
    const dying = doomed(g, pid);
    if ([...dying].some(o => o !== s && g.pow(o) > 0)) return 6;
    if (g.phase !== 'main2' || g.active !== pid) return 0;
    return others.some(o => g.pow(o) * 4.5 - evalCreature(g, o) >= 2) ? 5 : 0;
  }
  function sacDoomed(g, s, pid) {
    return [...doomed(g, pid)].some(o => o !== s) ? 4 : 0;
  }

  function chooseOptions(g, dec) {
    const { options, min, max, ai } = dec;
    const n = options.length;
    const idx = [...Array(n).keys()];
    const take = k => idx.slice(0, k);
    const objOf = op => (op.obj ? g.obj(op.obj) : null);
    if (dec.target) {
      const ranked = bestTargetFor(g, options, ai, dec.ctx);
      // Damage split by power (Monstrous Onslaught) fits a budget; anything else (Water Whip) takes the best enemy targets.
      if (ai === 'badMany' && !/damage/i.test((dec.spec && dec.spec.text) || '')) {
        const me = dec.ctx.controller, out = [];
        for (const [score, i] of ranked) { const o = objOf(options[i]); if (!o || o.controller === me || score < 0) continue; out.push(i); if (out.length === max) break; }
        return out.length >= min ? out : take(min);
      }
      if (ai === 'badMany') {
        const me = dec.ctx.controller; let left = g.maxPower(me); const out = [];
        for (const [score, i] of ranked) { const o = objOf(options[i]); if (!o || o.controller === me || score < 0) continue; const need = g.tou(o) - o.damage; if (need <= left) { out.push(i); left -= need; } if (out.length === max) break; }
        return out.length ? out : (min ? [ranked[0][1]] : []);
      }
      const good = ranked.filter(([s]) => s > -40);
      const wanted = Math.max(min, Math.min(max, ai === 'goodMany' ? max : (dec.spec && dec.spec.opt ? (good.length ? 1 : 0) : (dec.spec && dec.spec.n ? good.length : 1))));
      const list = wanted > good.length ? ranked : good;
      return list.slice(0, Math.min(wanted, max)).map(x => x[1]);
    }
    if (dec.confirm) {
      if (ai === 'no') return [1];
      if (ai === 'giftyes') return [g.handSize(dec.player) > 2 ? 0 : 0];
      if (ai === 'rummage') { const p = g.players[dec.player]; return [p.hand.length > 3 ? 0 : 1]; }
      if (ai === 'ifArtEnch') return [g.perms(o => o.controller !== dec.player && (g.isT(o, 'Enchantment') || g.isT(o, 'Artifact'))).length ? 0 : 1];
      return [0];
    }
    if (ai === 'first') return [0];
    if (ai === 'second') return [Math.min(1, n - 1)];
    // Choosing an opponent (not a target): the biggest threat for harm, the smallest for gifts.
    if (ai === 'oppStrong' || ai === 'oppWeak') {
      const r = options.map((op, i) => [threatOf(g, op.player), i]).sort((a, b) => (ai === 'oppStrong' ? b[0] - a[0] : a[0] - b[0]));
      return [r[0][1]];
    }
    if (ai === 'best') {
      const r = options.map((op, i) => { const o = objOf(op); return [o ? (o.zone === 'bf' ? evalPerm(g, o) : evalCard(o)) : 0, i]; }).sort((a, b) => b[0] - a[0]);
      return r.slice(0, Math.max(min, Math.min(max, 1))).map(x => x[1]);
    }
    if (ai === 'discard') {
      const lands = g.count(dec.player, o => g.isT(o, 'Land'));
      const r = options.map((op, i) => { const o = objOf(op); const isLand = o.def.types.includes('Land'); return [(isLand ? (lands >= 6 ? 0 : 20) : evalCard(o)), i]; }).sort((a, b) => a[0] - b[0]);
      return r.slice(0, min).map(x => x[1]);
    }
    if (ai === 'sacPower') {
      const dying = doomed(g, dec.player);
      const r = options.map((op, i) => { const o = objOf(op); return [g.pow(o) * 4.5 - (dying.has(o) ? 0 : evalCreature(g, o)), i]; }).sort((a, b) => b[0] - a[0]);
      return r.slice(0, Math.max(min, 1)).map(x => x[1]);
    }
    if (ai === 'sacrifice') {
      const dying = doomed(g, dec.player);
      const r = options.map((op, i) => { const o = objOf(op); return [dying.has(o) ? -1 : evalPerm(g, o), i]; }).sort((a, b) => a[0] - b[0]);
      return r.slice(0, Math.max(min, 0)).map(x => x[1]);
    }
    if (ai === 'bontu') {
      const lands = g.count(dec.player, o => g.isT(o, 'Land'));
      return options.map((op, i) => { const o = objOf(op); return [o, i]; }).filter(([o]) => (o.token && !g.isCreature(o)) || (g.isT(o, 'Land') && lands >= 8)).slice(0, 2).map(x => x[1]);
    }
    if (ai === 'proliferate') return options.map((op, i) => [objOf(op), i]).filter(([o]) => o.controller === dec.player).map(x => x[1]);
    if (ai === 'crew') {
      const list = options.map((op, i) => [objOf(op), i]).sort((a, b) => evalCreature(g, a[0]) - evalCreature(g, b[0]));
      let pw = 0; const out = [];
      for (const [o, i] of list) { out.push(i); pw += g.pow(o); if (pw >= dec.need) break; }
      return out;
    }
    if (ai === 'tapCost') {
      const r = options.map((op, i) => [evalPerm(g, objOf(op)), i]).sort((a, b) => a[0] - b[0]);
      return r.slice(0, min).map(x => x[1]);
    }
    if (ai === 'returnArtifact') {
      const r = options.map((op, i) => [objOf(op).def.cmc, i]).sort((a, b) => a[0] - b[0]);
      return [r[0][1]];
    }
    if (ai === 'all') return take(max);
    if (ai === 'rummageMany') return options.map((op, i) => [objOf(op), i]).filter(([o]) => o.def.types.includes('Land') && g.count(dec.player, x => g.isT(x, 'Land')) >= 6).map(x => x[1]);
    if (ai === 'scry') {
      const c = dec.card; const lands = g.count(dec.player, o => g.isT(o, 'Land')); const isLand = c.def.types.includes('Land');
      return [(isLand && lands >= 6) || (!isLand && lands < 3) ? 1 : 0];
    }
    if (ai === 'sagaThird') return [0];
    if (ai === 'modes') {
      const pid = dec.player, card = dec.card ? g.obj(dec.card) : null;
      const r = dec.modes.map((m, i) => {
        let s = 1;
        if (m.ai === 'pumpTeam2') { const ps = teamPumpScore(g, pid, 2, 0); s = ps > 0 ? ps + 4 : -5; }
        else if (m.ai === 'token') s = 6;
        else if (m.ai === 'landSearch') { const lands = g.count(pid, o => g.isT(o, 'Land')); s = lands < 6 ? 5 : 2; }
        else if (m.ai === 'fight') { const bf = bestFight(g, pid); s = bf && bf.gain >= 4 ? 6 + bf.gain / 2 : -10; }
        else {
          if (m.ai === 'protect') s = g.stack.length && threatened(g, pid).length ? 51 : -2;
          if (m.targets) {
            const c = { controller: pid, src: card, t: [] };
            for (const spec of m.targets) {
              const tOpts = g.targetOptions(spec, c);
              if (spec.ai === 'bad') {
                const foes = tOpts.filter(o => !g.isPlayer(o) && o.controller !== pid);
                s += foes.length ? 5 + Math.max(...foes.map(o => evalPerm(g, o))) / 2 : -5;
              } else if (spec.ai === 'good') {
                const mine = tOpts.filter(o => !g.isPlayer(o) && o.controller === pid);
                s += mine.length ? 3 : -5;
              }
            }
          } else {
            const t = m.text.toLowerCase();
            const val = f => g.perms(f).reduce((a, o) => a + (o.controller === pid ? -evalPerm(g, o) : evalPerm(g, o)), 0);
            if (t.includes('all creatures')) s += val(o => g.isCreature(o));
            else if (t.includes('artifacts and enchantments')) s += val(o => g.isT(o, 'Artifact') || g.isT(o, 'Enchantment'));
            else if (t.includes('all artifacts')) s += val(o => g.isT(o, 'Artifact'));
            else if (t.includes('all enchantments')) s += val(o => g.isT(o, 'Enchantment'));
            else if (t.includes('3 or less')) s += val(o => g.isCreature(o) && g.v(o).cmc <= 3);
            else if (t.includes('4 or more')) s += val(o => g.isCreature(o) && g.v(o).cmc >= 4);
          }
        }
        return [s, i];
      }).sort((a, b) => b[0] - a[0]);
      const freeExtra = !(card && card.def && card.def.escalate);
      const floor = Math.max(min, min === 0 ? 0 : 1);
      const want = freeExtra ? Math.max(floor, Math.min(max, r.filter(([s]) => s > 0).length)) : floor;
      return r.slice(0, Math.min(want, r.length)).map(x => x[1]).sort((a, b) => a - b);
    }
    return take(Math.max(min, 0) || (min === 0 ? 0 : 1));
  }

  function chooseNumber(g, dec) {
    if (dec.ai === 'lethal') { const o = g.obj(dec.obj); return Math.min(dec.max, Math.max(0, g.tou(o) - o.damage)); }
    if (dec.ai === 'burnX') {
      const card = dec.card ? g.obj(dec.card) : null;
      const plan = card ? bestBurnX(g, dec.player, card, dec.max) : null;
      return plan ? Math.min(dec.max, Math.max(dec.min, plan.x)) : dec.max;
    }
    if (dec.ai === 'sweep') {
      const pid = dec.player, opp = g.opp(pid);
      let best = 0, bs = -1;
      for (let x = 0; x <= dec.max; x++) { const s = (g.multi ? g.oppCreatures(pid) : g.creatures(opp)).filter(o => !g.has(o, 'Flying') && g.tou(o) <= x).length - g.creatures(pid).filter(o => !g.has(o, 'Flying') && g.tou(o) <= x).length; if (s > bs) { bs = s; best = x; } }
      return best;
    }
    if (dec.ai === 'hellkite') {
      const pid = dec.player, opp = g.opp(pid);
      const counts = {};
      for (const o of (g.multi ? g.opps(pid).flatMap(q => g.mine(q, o => !g.isT(o, 'Land'))) : g.mine(opp, o => !g.isT(o, 'Land')))) { const k = g.v(o).cmc; if (k <= dec.max) counts[k] = (counts[k] || 0) + evalPerm(g, o); }
      const e = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      return e ? +e[0] : 0;
    }
    return dec.max;
  }
  function keepHand(g, dec) {
    const hand = dec.hand.map(id => g.obj(id));
    const lands = hand.filter(c => c.def.types.includes('Land')).length;
    if (dec.mulls >= 2) return true;
    if (lands >= 3 && lands <= 5) return true;
    if (lands !== 2) return false;
    return hand.some(c => !c.def.types.includes('Land') && c.def.cmc <= 2);
  }

  function decide(g, dec) {
    switch (dec.kind) {
      case 'priority': return chooseMain(g, dec);
      case 'attackers': return chooseAttackers(g, dec);
      case 'blocks': return chooseBlocks(g, dec);
      case 'choose': return chooseOptions(g, dec);
      case 'number': return chooseNumber(g, dec);
      case 'mulligan': return keepHand(g, dec);
    }
    return null;
  }
  root.MTG_AI = { decide, evalCreature, evalPerm, boardValue, sacForTokens, sacDoomed };
})(globalThis);
