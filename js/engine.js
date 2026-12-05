// Rules engine: Commander for two to four players. The whole game is one generator; every decision is yielded to the driver.
(function (root) {
  'use strict';
  const COLORS = ['W', 'U', 'B', 'R', 'G'];
  const COLOR_NAME = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
  const KW = ['Flying', 'First strike', 'Double strike', 'Deathtouch', 'Lifelink', 'Trample', 'Vigilance', 'Haste', 'Reach', 'Menace', 'Hexproof', 'Indestructible', 'Defender', 'Flash', 'Changeling', 'Myriad', 'Dethrone', 'Improvise', 'Living weapon', 'Read ahead', 'Prowess', 'Mentor'];
  const KW_LOWER = Object.fromEntries(KW.map(k => [k.toLowerCase(), k]));
  const PHASES = ['untap', 'upkeep', 'draw', 'main1', 'begincombat', 'attackers', 'blockers', 'damage', 'endcombat', 'main2', 'end', 'cleanup'];

  function parseCost(s) {
    const c = { g: 0, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, x: 0 };
    for (const m of String(s || '').matchAll(/\{([^}]+)\}/g)) {
      const k = m[1];
      if (/^\d+$/.test(k)) c.g += +k; else if (k === 'X') c.x++; else if (c[k] !== undefined) c[k]++; else if (k.includes('/')) (c.h = c.h || []).push(k.split('/'));
    }
    return c;
  }
  const addCost = (a, b) => { const c = { ...a }; for (const k in b) c[k] = k === 'h' ? (c.h || []).concat(b.h) : (c[k] || 0) + b[k]; return c; };
  const costStr = c => (c.x ? '{X}'.repeat(c.x) : '') + (c.g ? `{${c.g}}` : '') + ['C', ...COLORS].map(k => `{${k}}`.repeat(c[k] || 0)).join('') + (c.h || []).map(h => `{${h.join('/')}}`).join('');
  const RX_REMINDER = /\s*\([^)]*\)/g;

  // Turns oracle text into data wherever the wording is mechanical. Scripts in cards.js cover the rest.
  function parseOracle(card) {
    const d = { name: card.name, cost: parseCost(card.cost), costText: card.cost, cmc: card.cmc || 0, typeLine: card.type, text: card.text, colors: card.colors || [], ci: card.ci || [], kw: [], mana: [], unhandled: [] };
    const [left, right] = (card.type || '').split(' — ');
    d.types = left.split(' ').filter(t => ['Creature', 'Artifact', 'Enchantment', 'Land', 'Instant', 'Sorcery', 'Planeswalker', 'Kindred'].includes(t));
    d.supers = left.split(' ').filter(t => ['Legendary', 'Basic'].includes(t));
    d.subs = right ? right.split(' ') : [];
    d.p = card.p; d.t = card.t;
    if (d.types.includes('Land')) {
      if (d.subs.includes('Plains')) d.mana.push({ make: 'W' });
      if (d.subs.includes('Island')) d.mana.push({ make: 'U' });
      if (d.subs.includes('Swamp')) d.mana.push({ make: 'B' });
      if (d.subs.includes('Mountain')) d.mana.push({ make: 'R' });
      if (d.subs.includes('Forest')) d.mana.push({ make: 'G' });
    }
    for (let line of (card.text || '').split('\n')) {
      line = line.replace(RX_REMINDER, '').trim();
      if (!line) continue;
      const lower = line.toLowerCase();
      const parts = lower.split(', ');
      if (parts.every(p => KW_LOWER[p])) { parts.forEach(p => d.kw.push(KW_LOWER[p])); continue; }
      let m;
      if ((m = line.match(/^\{T\}: Add (.+)\.$/))) {
        const what = m[1];
        if (/^(\{[WUBRGC]\})+$/.test(what)) d.mana.push({ make: [...what.matchAll(/\{([WUBRGC])\}/g)].map(x => x[1]).join('') });
        else if (what === 'one mana of any color') d.mana.push({ make: '*' });
        else if (/^\{[WUBRGC]\} or \{[WUBRGC]\}$/.test(what)) d.mana.push({ make: what.replace(/[{}]/g, '').replace(' or ', '/') });
        else if (what === "one mana of any color in your commander's color identity") d.mana.push({ make: 'ci' });
        else d.unhandled.push(line);
        continue;
      }
      if (/^This (land|artifact|creature) enters tapped\.$/.test(line)) { d.entersTapped = true; continue; }
      if ((m = line.match(/^Cycling (\{.+\})$/))) { d.cycling = parseCost(m[1]); continue; }
      if ((m = line.match(/^(Plains|Island|Swamp|Mountain|Forest)cycling (\{.+\})$/))) { d.landcycling = { cost: parseCost(m[2]), sub: m[1] }; continue; }
      if ((m = line.match(/^Equip (\{.+\})$/))) { d.equip = parseCost(m[1]); continue; }
      if ((m = line.match(/^Crew (\d+)$/))) { d.crew = +m[1]; continue; }
      if ((m = line.match(/^Flashback (\{.+\})$/))) { d.flashback = parseCost(m[1]); continue; }
      if ((m = line.match(/^Kicker (\{.+\})$/))) { d.kicker = parseCost(m[1]); continue; }
      if ((m = line.match(/^Escalate (\{.+\})$/))) { d.escalate = parseCost(m[1]); continue; }
      if (line === 'Affinity for artifacts') { d.affinity = 'Artifact'; continue; }
      if (line === 'Affinity for Islands') { d.affinity = 'Island'; continue; }
      if ((m = line.match(/^Affinity for (\w+)s$/))) { d.affinity = m[1]; continue; }
      if ((m = line.match(/^Hideaway (\d+)$/))) { d.hideaway = +m[1]; continue; }
      if (line === 'Gift a card') { d.gift = true; continue; }
      if ((m = line.match(/^Ward (\{.+\})$/))) { d.ward = { mana: parseCost(m[1]) }; continue; }
      if (line === 'Ward—Pay 2 life.') { d.ward = { life: 2 }; continue; }
      d.unhandled.push(line);
    }
    return d;
  }

  function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  class GameEnd extends Error { }
  // Multiplayer only: the active player left the game, so the rest of their turn is skipped.
  class TurnEnd extends Error { }

  const DEFS = {};
  function getDef(name) {
    if (DEFS[name]) return DEFS[name];
    const tok = root.MTG_TOKENS && root.MTG_TOKENS[name];
    let d;
    if (tok) d = Object.assign({ name, token: true, cost: parseCost(''), cmc: 0, kw: [], mana: [], supers: [], typeLine: 'Token', text: '' }, tok);
    else {
      const o = root.MTG_ORACLE[name];
      if (!o) throw new Error('Unknown card ' + name);
      d = parseOracle(o);
      const s = root.MTG_SCRIPTS[name];
      if (s) { const { kw, mana, ...rest } = s; Object.assign(d, rest); if (kw) d.kw = d.kw.concat(kw); if (mana) d.mana = mana; }
    }
    for (const k of ['statics', 'triggers', 'abilities']) d[k] = d[k] || [];
    return (DEFS[name] = d);
  }
  const EMPTY = { statics: [], triggers: [], abilities: [], mana: [], kw: [] };

  class Game {
    constructor(cfg) {
      this.cfg = cfg; this.seed = cfg.seed >>> 0; this.commitSeq = 0;
      const roll = mulberry(this.seed); this.rand = () => { this.commitSeq++; return roll(); };
      this.nid = 0; this.objs = new Map(); this.bf = []; this.stack = []; this.pending = []; this.temps = [];
      this.logs = []; this.notices = []; this.turnNo = 0; this.active = 0; this.phase = 'untap'; this.combat = null;
      this.over = null; this.ver = 0; this._calcVer = -1; this.monarch = null; this.extraCombats = 0; this.preventCombat = null; this.batchQ = null; this.batchSnap = null;
      this.players = cfg.seats.map((s, i) => this.makePlayer(s, i));
      this.events = []; // short-lived list for the UI (animations)
      if (cfg.setup) cfg.setup(this); // scenario tests only: never present in a saved game
    }
    makePlayer(seat, i) {
      const deck = root.MTG_deckOf ? root.MTG_deckOf(seat.deck) : root.MTG_DECKS[seat.deck];
      const p = { id: i, name: seat.name || deck.name, deck: seat.deck, deckName: deck.name, life: deck.life || 40, libTotal: deck.commander ? 99 : deck.cards.length + deck.basic[1], lib: [], hand: [], gy: [], exile: [], command: [], pool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, landsPlayed: 0, cmdDmg: {}, cmdCasts: 0, physical: !!seat.physical, physHand: 0, physLib: 0, drewThisTurn: 0, gainedThisTurn: 0, dmgTakenThisTurn: 0, nonlandEntered: 0, exp: 0, ci: deck.commander ? getDef(deck.commander).ci : [], kind: seat.kind, turnsTaken: 0, seat, attackedWith: 0, stats: { spells: 0, drawn: 0, damage: 0, lifeGained: 0 } };
      if (deck.commander) { const cmd = this.newObj(deck.commander, i, { commander: true }); cmd.zone = 'command'; p.command.push(cmd); p.commanderId = cmd.id; }
      const put = o => { o.zone = p.physical ? 'hand' : 'lib'; (p.physical ? p.hand : p.lib).push(o); };
      for (const n of deck.cards) if (n !== deck.commander) put(this.newObj(n, i));
      for (let k = 0; k < deck.basic[1]; k++) put(this.newObj(deck.basic[0], i));
      if (p.physical) p.physLib = p.libTotal;
      return p;
    }
    newObj(name, owner, extra = {}) { const o = { id: ++this.nid, name, def: getDef(name), owner, controller: owner, zone: null, tapped: false, sick: false, damage: 0, counters: {}, attachedTo: null, token: false, commander: false, zcc: 0, ...extra }; this.objs.set(o.id, o); return o; }
    obj(id) { return this.objs.get(id); }
    // Seats. Two players keep the old 1 - pid shortcut; with more, opp() is the next opponent in turn order
    // and anything that says "each opponent" goes through opps().
    get multi() { return this.players.length > 2; }
    opp(pid) { return this.players.length === 2 ? 1 - pid : (this.opps(pid)[0] ?? pid); }
    opps(pid) { const n = this.players.length, out = []; for (let k = 1; k < n; k++) { const q = (pid + k) % n; if (!this.players[q].out) out.push(q); } return out; }
    nextSeat(pid) { const n = this.players.length; for (let k = 1; k <= n; k++) { const q = (pid + k) % n; if (!this.players[q].out) return q; } return pid; }
    live() { return this.players.filter(p => !p.out); }
    // Active player first, then the others in turn order.
    apnap() { return [this.active, ...this.opps(this.active)].filter(i => !this.players[i].out); }
    oppCreatures(pid) { return this.opps(pid).flatMap(q => this.creatures(q)); }
    // "Target opponent" style choices that are not targets. One opponent left means no question.
    *chooseOpp(pid, prompt, ai = 'oppStrong') {
      const list = this.opps(pid);
      if (list.length <= 1) return list[0] ?? this.opp(pid);
      const a = yield { kind: 'choose', player: pid, prompt, options: list.map(q => ({ label: this.players[q].name, player: q })), min: 1, max: 1, ai, force: true };
      return list[(a && a[0]) || 0];
    }
    player(p) { return typeof p === 'number' ? this.players[p] : p; }
    touch() { this.ver++; }
    say(msg, kind) { this.logs.push({ turn: this.turnNo, msg, kind }); if (this.logs.length > 800) this.logs.shift(); }
    tell(pid, msg) { if (this.players[pid].physical) { this.commitSeq++; this.notices.push({ pid, msg, seq: this.notices.length }); } }
    fx(type, data) { if (this.cfg.ui) this.events.push({ type, ...data }); }
    setPhase(name) { this.phase = name; this.touch(); this.fx('phase', { phase: name, active: this.active, turn: this.turnNo }); }
    targetIds(c) { return ((c && c._picked) || []).map(o => (this.isPlayer(o) ? { player: o.id } : { obj: o.id })); }
    fxStack(item) { this.fx('stack', { kind: item.kind, id: item.src ? item.src.id : null, pid: item.controller, label: item.label, targets: this.targetIds(item.c) }); }
    shuffle(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1));[arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }
    shuffleLib(pid) { const p = this.players[pid]; this.fx('shuffle', { pid }); if (p.physical) this.tell(pid, 'Shuffle your library.'); else this.shuffle(p.lib); }
    handSize(pid) { const p = this.players[pid]; return p.physical ? p.physHand : p.hand.length; }
    libSize(pid) { const p = this.players[pid]; return p.physical ? p.physLib : p.lib.length; }
    adef(o) { return o._lost ? EMPTY : (o.copyDef || o.def); }

    // ---- characteristics (layers, simplified to types → abilities → P/T) ----
    baseView(o) {
      const d = o.copyDef || o.def;
      const v = { p: d.p === '*' ? 0 : +(d.p || 0), t: d.t === '*' ? 0 : +(d.t || 0), types: new Set(d.types), subs: new Set(d.subs), supers: new Set(d.supers), colors: d.colors, kw: new Set(d.kw), cmc: o.token ? 0 : d.cmc };
      if (o.copyTemp) v.kw.add('Haste');
      if (o.earthbent) { v.types.add('Creature'); v.p = 0; v.t = 0; v.kw.add('Haste'); }
      if (o.notLegendary) v.supers.delete('Legendary');
      if (o.moonForm) { v.types = new Set(['Land']); v.kw = new Set(); v.subs = new Set(); v.p = 0; v.t = 0; v.supers.delete('Legendary'); }
      return v;
    }
    recalc() {
      if (this._calcVer === this.ver) return;
      this._calcVer = this.ver;
      const V = this.V = new Map();
      const statics = [];
      for (const o of this.bf) { o._lost = false; V.set(o.id, this.baseView(o)); }
      for (const o of this.bf) for (const st of (o.copyDef || o.def).statics) statics.push([o, st]);
      const temps = this.temps;
      for (const [s, st] of statics) if (st.lose) for (const o of this.bf) if (st.f(this, s, o)) o._lost = true;
      for (const o of this.bf) if (o._lost) { const v = V.get(o.id); v.kw = new Set(); }
      for (const p of this.players) for (const c of p.gy) if (c.def.gyKw && c.def.gyKw.cond(this, p.id)) for (const o of this.bf) if (o.controller === p.id && V.get(o.id).types.has('Creature')) c.def.gyKw.kw.forEach(k => V.get(o.id).kw.add(k));
      const live = statics.filter(([s]) => !s._lost);
      const run = (fn) => {
        for (const [s, st] of live) { if (st.cond && !st.cond(this, s)) continue; fn(st, o => st.f(this, s, o), s); }
        for (const t of temps) fn(t, o => t.ids.includes(o.id), null);
      };
      run((st, match) => {
        if (!st.type && !st.sub && !st.color && !st.setSub) return;
        for (const o of this.bf) if (match(o)) {
          const v = V.get(o.id);
          if (st.type) st.type.forEach(x => v.types.add(x));
          if (st.setSub) v.subs = new Set(st.setSub);
          if (st.sub) (typeof st.sub === 'function' ? st.sub(this, o) : st.sub).forEach(x => x && v.subs.add(x));
          if (st.color) v.colors = st.color;
        }
      });
      run((st, match, s) => {
        if (!st.kw) return;
        for (const o of this.bf) if (match(o)) st.kw.forEach(k => V.get(o.id).kw.add(k));
      });
      // Sephara-style grants that read another granted keyword take a second look
      run((st, match) => { if (st.kw && st.second) for (const o of this.bf) if (match(o)) st.kw.forEach(k => V.get(o.id).kw.add(k)); });
      for (const o of this.bf) { const d = this.adef(o); if (d.cda) { const [a, b] = d.cda(this, o); const v = V.get(o.id); v.p = a; v.t = b; } }
      run((st, match) => { if (st.base) for (const o of this.bf) if (match(o)) { const v = V.get(o.id); v.p = st.base[0]; v.t = st.base[1]; } });
      for (const o of this.bf) { const n = o.counters['+1/+1'] || 0; if (n) { const v = V.get(o.id); v.p += n; v.t += n; } }
      run((st, match, s) => {
        if (!st.pt) return;
        for (const o of this.bf) if (match(o)) { const v = V.get(o.id); const q = typeof st.pt === 'function' ? st.pt(this, s, o) : st.pt; v.p += q[0]; v.t += q[1]; }
      });
    }
    v(o) {
      this.recalc();
      if (o.zone === 'bf') { const x = this.V.get(o.id); if (x) return x; }
      return this.baseView(o);
    }
    isT(o, t) { return this.v(o).types.has(t); }
    isCreature(o) { return this.isT(o, 'Creature'); }
    hasSub(o, s) { const v = this.v(o); return v.subs.has(s) || (v.kw.has('Changeling') && !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Desert', 'Equipment', 'Vehicle', 'Aura', 'Saga', 'Clue', 'Treasure', 'Book'].includes(s)); }
    has(o, k) { return this.v(o).kw.has(k); }
    pow(o) { return this.v(o).p; }
    tou(o) { return this.v(o).t; }
    perms(f) { return f ? this.bf.filter(o => f(o)) : this.bf.slice(); }
    mine(pid, f) { return this.bf.filter(o => o.controller === pid && (!f || f(o))); }
    creatures(pid) { return this.bf.filter(o => (pid === undefined || o.controller === pid) && this.isCreature(o)); }
    count(pid, f) { let n = 0; for (const o of this.bf) if (o.controller === pid && f(o)) n++; return n; }
    maxPower(pid) { let m = 0; for (const o of this.creatures(pid)) m = Math.max(m, this.pow(o)); return m; }
    hasPower4(pid) { return this.creatures(pid).some(o => this.pow(o) >= 4); }
    controlsCommander(pid) { return this.bf.some(o => o.controller === pid && o.commander && o.owner === pid); }
    controlsSubLand(pid, sub) { return this.count(pid, o => this.hasSub(o, sub)); }
    snapshot(o) { const v = this.v(o); return { id: o.id, name: o.name, p: v.p, t: v.t, types: v.types, subs: v.subs, colors: v.colors, kw: v.kw, cmc: v.cmc, controller: o.controller, owner: o.owner, token: o.token, commander: o.commander, counters: { ...o.counters }, attachedTo: o.attachedTo, chosen: o.chosen ?? null, lost: !!o._lost, copyDef: o.copyDef || null, hasCounters: Object.values(o.counters).some(n => n > 0) }; }
    lkSub(l, s) { return l.subs.has(s) || l.kw.has('Changeling'); }

    // ---- zones ----
    zoneArr(o, zone) { const p = this.players[o.owner]; return { lib: p.lib, hand: p.hand, gy: p.gy, exile: p.exile, command: p.command }[zone || o.zone]; }
    removeFromZone(o) {
      if (o.zone === 'bf') { const i = this.bf.indexOf(o); if (i >= 0) this.bf.splice(i, 1); }
      else if (o.zone === 'stack') { const i = this.stack.findIndex(s => s.src === o && s.kind === 'spell'); if (i >= 0) this.stack.splice(i, 1); }
      else { const a = this.zoneArr(o); if (a) { const i = a.indexOf(o); if (i >= 0) a.splice(i, 1); } }
    }
    // Physical seats keep every unseen card in "hand"; this keeps the real hand and library counts honest.
    physCount(o, from, to, opts) {
      const p = this.players[o.owner]; if (!p.physical || o.token) return;
      if (from === 'hand') { if (opts.fromLib) p.physLib = Math.max(0, p.physLib - 1); else p.physHand = Math.max(0, p.physHand - 1); }
      if (from === 'lib') p.physLib = Math.max(0, p.physLib - 1);
      if (to === 'hand') p.physHand++;
      if (to === 'lib') p.physLib++;
    }
    move(o, to, opts = {}) {
      const from = o.zone;
      let lki = null;
      if (from === 'bf') {
        if (this.cfg.v >= 4 && this.batchQ && !this.batchSnap) this.batchSnap = new Map(this.bf.map(x => [x.id, this.snapshot(x)]));
        lki = (this.batchSnap && this.batchSnap.get(o.id)) || this.snapshot(o); o.lastLki = lki;
        if (this.batchSnap && !this.batchSnap.has(o.id)) this.batchSnap.set(o.id, lki);
        this.temps.forEach(t => { const i = t.ids.indexOf(o.id); if (i >= 0) t.ids.splice(i, 1); });
        if (this.combat) this.removeFromCombat(o);
        if (o.linkExile && !(this.adef(o).keepLink)) this.pendingReturn(o);
      }
      const bent = from === 'bf' && o.earthbent && !o.token && (to === 'gy' || to === 'exile') ? lki.controller : null;
      if (from === 'bf') this.players[lki.controller].leftTurn = this.turnNo;
      o.lastAttached = o.attachedTo; o.earthbent = false; o.exhausted = false; o.exileAlt = null; o.moonForm = false; o.permCreature = false; o.permStrike = false;
      if (this.cfg.v >= 5) { o.imprint = null; o.imprintZcc = null; o.librarianUsed = false; }
      // "Until end of turn, it gains: when this creature dies, ..." (Fake Your Own Death, Undying Malice).
      if (from === 'bf' && to === 'gy' && o.onDie && o.onDie.turn === this.turnNo) { const f = o.onDie; o.onDie = null; this.pending.push({ trig: { text: f.text, *run(g) { yield* f.run(g, o); } }, src: o, ev: {}, controller: f.pid }); }
      if (from === 'bf' && to === 'gy' && o.fissure !== undefined && o.fissureTurn === this.turnNo) { const pid = o.fissure; o.fissure = undefined; this.pending.push({ trig: { text: 'Fatal Fissure', *run(g) { yield* g.earthbend(pid, 4); } }, src: o, ev: {}, controller: pid }); }
      this.removeFromZone(o);
      this.physCount(o, from, to, opts);
      o.zone = to; o.movedTurn = this.turnNo; o.zcc++; o.tapped = false; o.damage = 0; o.dtDamage = false; o.counters = {}; o.attachedTo = null; o.sick = false; o.copyDef = null; o.copyTemp = false; o.chosen = null; o.castInfo = opts.castInfo || null; o.playBy = null; o._lost = false;
      if (this.cfg.v >= 5 && this.players[o.owner].physical) o._physDest = to;
      if (o.token && to !== 'bf') { o.zone = 'none'; }
      else if (to === 'lib') { const a = this.players[o.owner].lib; if (!this.players[o.owner].physical) { if (opts.bottom) a.push(o); else if (opts.third) a.splice(Math.min(2, a.length), 0, o); else a.unshift(o); } else { o.zone = 'hand'; a.length; this.players[o.owner].hand.push(o); } }
      else if (to === 'bf') { this.bf.push(o); }
      else if (to === 'stack') { /* caller pushes */ }
      else { const a = this.zoneArr(o, to); if (a) a.push(o); }
      this.touch();
      if (bent !== null) this.returnQueue = (this.returnQueue || []).concat([{ c: o, pid: bent, opts: { tapped: true } }]);
      if (to === 'lib') this.emit('toLib', { obj: o });
      this.fx('move', { id: o.id, from, to: o.zone });
      if (lki) {
        this.fx('leave', { id: o.id, to });
        const ev = { obj: o, lki, to, controller: lki.controller };
        this.emit('ltb', ev);
        if (to === 'gy' || (o.token && opts.wouldDie)) if (lki.types.has('Creature')) { this.creatureDiedTurn = this.turnNo; this.emit('dies', ev); }
        if (to === 'gy') this.emit('toGy', ev);
      }
      return o;
    }
    pendingReturn(o) {
      const ids = o.linkExile; o.linkExile = null;
      for (const id of ids) { const c = this.obj(id); if (c && c.zone === 'exile' && !c.token) this.returnQueue = (this.returnQueue || []).concat([{ c, pid: c.owner }]); }
    }
    batch(fn) {
      if (this.batchQ) { fn(); return; }
      this.batchQ = []; this.batchLeft = []; this.batchSnap = null;
      try { fn(); } finally {
        const q = this.batchQ; const left = this.batchLeft; const snap = this.batchSnap;
        this.batchQ = null; this.batchLeft = null; this.batchSnap = null;
        for (const [n, e] of q) { e.together = left; if (snap) e.togetherSnap = snap; this.emit(n, e); }
      }
    }
    emit(name, ev) {
      if (this.batchQ) { this.batchQ.push([name, ev]); if (name === 'ltb') this.batchLeft.push(ev.obj); return; }
      ev.name = name;
      const check = (s, inGy) => {
        for (const t of this.adef(s).triggers) {
          if (t.on !== name) continue;
          if (inGy !== !!t.fromGy) continue;
          if (t.when && !t.when(this, s, ev)) continue;
          const ifRes = t.ifRes || (t.intervening ? t.ifNow : null);
          if (this.cfg.v >= 4 && ifRes && !ifRes(this, s, ev)) continue;
          this.pending.push({ trig: t, src: s, ev, controller: inGy ? s.owner : (s.zone === 'bf' ? s.controller : s.controller) });
        }
      };
      const ltbEv = name === 'ltb' || name === 'dies' || (this.cfg.v >= 4 && name === 'toGy');
      for (const s of this.bf.slice()) {
        if (this.cfg.v >= 4 && ltbEv && ev.togetherSnap && ev.togetherSnap.has(s.id)) this.leftCheck(s, ev, check);
        else check(s, false);
      }
      if (ltbEv) {
        const seen = new Set(this.bf);
        for (const s of (ev.together || [ev.obj])) if (!seen.has(s)) { seen.add(s); this.leftCheck(s, ev, check); }
      }
      if (name === 'etb') for (const p of this.players) for (const c of p.gy) if (c.def.gyTrig) check(c, true);
    }
    leftCheck(s, ev, check) {
      // Leaves-the-battlefield triggers look back in time, using what the permanent was (CR 603.10a).
      if (this.cfg.v >= 4) {
        const lki = (ev.togetherSnap && ev.togetherSnap.get(s.id)) || (s === ev.obj ? ev.lki : s.lastLki);
        if (!lki) return;
        const prev = { _lost: s._lost, copyDef: s.copyDef, attachedTo: s.attachedTo, chosen: s.chosen, controller: s.controller };
        s._lost = lki.lost; s.copyDef = lki.copyDef; s.attachedTo = lki.attachedTo; s.chosen = lki.chosen; s.controller = lki.controller;
        try { check(s, false); } finally { Object.assign(s, prev); }
        return;
      }
      const prev = s._lost; s._lost = false;
      check(s, false);
      s._lost = prev;
    }
    addCounter(o, type, n = 1) {
      if (!o || o.zone !== 'bf' || n <= 0) return;
      o.counters[type] = (o.counters[type] || 0) + n; this.touch();
      this.fx('counter', { id: o.id, type, n });
      this.emit('counter', { obj: o, type, n });
    }
    removeCounter(o, type, n = 1) { o.counters[type] = Math.max(0, (o.counters[type] || 0) - n); this.touch(); }
    tap(o) { if (!o.tapped) { o.tapped = true; this.touch(); this.fx('tap', { id: o.id }); this.emit('tapped', { obj: o }); return true; } return false; }
    untap(o) {
      if (!o.tapped) return;
      // CR 122.1d: an effect that would untap a permanent with a stun counter removes one instead.
      if (this.cfg.v >= 5 && o.counters.stun > 0) { o.counters.stun--; this.touch(); return; }
      o.tapped = false; this.touch(); this.fx('untap', { id: o.id }); this.emit('untapped', { obj: o });
    }
    // Avatar mechanics. Each is the rule as printed; only cards from that set call them.
    airbend(o) { if (!o || o.zone !== 'bf') return; const owner = o.owner, token = o.token; this.say(`${o.name} is airbent.`); this.move(o, 'exile'); if (!token) { o.exileAlt = { pid: owner, cost: parseCost('{2}') }; this.touch(); } }
    firebend(pid, n) { if (n <= 0) return; const p = this.players[pid]; p.pool.R += n; p.keepR = (p.keepR || 0) + n; this.touch(); this.say(`${p.name} firebends for ${n} red mana.`); }
    *earthbend(pid, n) {
      const lands = this.mine(pid, o => this.isT(o, 'Land'));
      if (!lands.length || n <= 0) return null;
      const pick = yield* this.chooseObjs(pid, lands, `Earthbend ${n}: choose a land you control.`, 1, 1, { ai: 'tapCost' });
      const o = pick[0]; if (!o) return null;
      o.earthbent = true; this.touch(); this.say(`${this.players[pid].name} earthbends ${o.name} (${n}).`);
      this.addCounter(o, '+1/+1', n);
      return o;
    }
    afterEnd(pid, run, label) { (this.delayedEnd = this.delayedEnd || []).push({ pid: this.active, afterTurn: this.phase === 'end' ? this.turnNo : this.turnNo - 1, run, label }); }
    gainExp(pid, n = 1) { if (n <= 0) return; const p = this.players[pid]; p.exp += n; this.touch(); this.say(`${p.name} gets ${n > 1 ? n + ' experience counters' : 'an experience counter'} (${p.exp}).`); }
    addTemp(ids, eff) { const list = Array.isArray(ids) ? ids : [ids]; this.temps.push({ ids: list.map(o => o.id), until: 'eot', ...eff }); this.touch(); }
    pump(o, a, b, kw) { if (o && o.zone === 'bf') this.addTemp(o, { pt: [a, b], kw }); }
    grant(o, kw) { if (o && o.zone === 'bf') this.addTemp(o, { kw }); }

    // ---- life, damage ----
    gain(pid, n) {
      if (n <= 0) return 0; const p = this.players[pid];
      if (this.bf.some(o => this.adef(o).noLifeGain)) return 0;
      for (const o of this.bf) if (o.controller === pid && this.adef(o).lifeBonus) n += this.adef(o).lifeBonus;
      p.life += n; p.gainedThisTurn += n; p.stats.lifeGained += n; this.touch();
      this.say(`${p.name} gains ${n} life (${p.life}).`, 'life'); this.fx('life', { pid, n });
      this.emit('gain', { player: pid, n }); return n;
    }
    lose(pid, n) { if (n <= 0) return 0; const p = this.players[pid]; p.life -= n; p.lostLifeTurn = this.turnNo; this.touch(); this.say(`${p.name} loses ${n} life (${p.life}).`, 'life'); this.fx('life', { pid, n: -n }); this.emit('loseLife', { player: pid, n }); return n; }
    isPlayer(t) { return t && t.lib !== undefined; }
    dmg(src, tgt, n, opts = {}) {
      if (!tgt || n <= 0) return 0;
      const srcV = opts.lki || (src.zone === 'bf' || src.zone === 'stack' ? this.v(src) : (src.lastLki || this.v(src)));
      if (opts.combat && this.preventCombat && this.preventCombat(src)) return 0;
      if (opts.combat && src.zone === 'bf' && this.adef(src).preventCombatBySelf) return 0;
      if (this.isPlayer(tgt)) {
        tgt.life -= n; tgt.lostLifeTurn = this.turnNo; tgt.dmgTakenThisTurn += n; this.players[src.controller].stats.damage += n; this.touch();
        this.say(`${src.name} deals ${n} to ${tgt.name} (${tgt.life}).`, opts.combat ? 'combat' : 'damage'); this.fx('life', { pid: tgt.id, n: -n, dmg: true });
        if (opts.combat && src.commander && src.zone === 'bf') { tgt.cmdDmg[src.id] = (tgt.cmdDmg[src.id] || 0) + n; }
        if (opts.combat && this.monarch === tgt.id) {
          if (this.cfg.v >= 4) this.pending.push({ trig: { text: 'Becomes the monarch', *run(g, c) { if (!g.players[c.controller].out) g.becomeMonarch(c.controller); } }, src: null, ev: { src, player: tgt.id }, controller: src.controller });
          else this.becomeMonarch(src.controller);
        }
        if (src.zone === 'bf') { (src.dmgPlayers = src.dmgPlayers || {})[tgt.id] = this.turnNo; }
        if (srcV.kw && srcV.kw.has('Lifelink')) this.gain(src.controller, n);
        this.emit('dmgPlayer', { src, player: tgt.id, n, combat: !!opts.combat });
        return n;
      }
      if (tgt.zone !== 'bf') return 0;
      if (opts.combat && this.adef(tgt).preventCombatToSelf) return 0;
      tgt.damage += n; if (srcV.kw && srcV.kw.has('Deathtouch')) tgt.dtDamage = true; this.touch();
      this.say(`${src.name} deals ${n} to ${tgt.name}.`, opts.combat ? 'combat' : 'damage'); this.fx('dmg', { id: tgt.id, n });
      if (srcV.kw && srcV.kw.has('Lifelink')) this.gain(src.controller, n);
      this.emit('dmgObj', { src, obj: tgt, n, combat: !!opts.combat });
      return n;
    }
    fight(a, b) { if (!a || !b || a.zone !== 'bf' || b.zone !== 'bf') return; const x = this.pow(a), y = this.pow(b); this.batch(() => { this.dmg(a, b, x); this.dmg(b, a, y); }); }

    // ---- moving permanents ----
    kalitasCheck(o) {
      if (!this.isCreature(o) || o.token) return null;
      for (const s of this.bf) if (this.adef(s).kalitas && s.controller !== o.controller) return s;
      return null;
    }
    die(o) {
      const k = this.kalitasCheck(o);
      if (k) { this.say(`${o.name} is exiled by ${k.name}.`); this.move(o, 'exile'); this.token(k.controller, 'Zombie'); return; }
      if (o.exileIfDiesTurn === this.turnNo) { this.say(`${o.name} is exiled instead of dying.`); this.move(o, 'exile'); return; }
      this.say(`${o.name} dies.`, 'death');
      for (const p of this.players) if (p.ruinousTurn === this.turnNo) this.gain(p.id, 1);
      if (this.isCreature(o)) this.fx('die', { id: o.id });
      this.move(o, 'gy', { wouldDie: true });
    }
    destroy(o) { if (!o || o.zone !== 'bf') return false; if (this.has(o, 'Indestructible')) return false; if (this.isCreature(o)) this.die(o); else { this.say(`${o.name} is destroyed.`); this.move(o, 'gy'); } return true; }
    destroyAll(f) { let n = 0; const list = this.perms(f); this.batch(() => { for (const o of list) if (this.destroy(o)) n++; }); return n; }
    sacrifice(o) { if (!o || o.zone !== 'bf') return false; this.emit('sacrificed', { obj: o, controller: o.controller }); if (this.isCreature(o)) { const k = this.kalitasCheck(o); if (k) { this.die(o); return true; } this.say(`${o.controller === o.owner ? this.players[o.owner].name : 'Controller'} sacrifices ${o.name}.`); this.fx('die', { id: o.id }); this.move(o, 'gy', { wouldDie: true }); } else { this.say(`${o.name} is sacrificed.`); this.move(o, 'gy'); } return true; }
    exile(o) { if (!o) return; this.say(`${o.name} is exiled.`); this.move(o, 'exile'); }
    bounce(o) { if (!o || o.zone !== 'bf') return; this.say(`${o.name} returns to hand.`); this.move(o, 'hand'); }
    token(pid, name, n = 1, opts = {}) {
      const made = [];
      for (let i = 0; i < n; i++) {
        const o = this.newObj(name, pid, { token: true });
        this.enterCore(o, pid, opts); made.push(o);
      }
      if (n) this.say(`${this.players[pid].name} creates ${n > 1 ? n + ' ' : 'a '}${getDef(name).label || name} token${n > 1 ? 's' : ''}.`, 'token');
      return made;
    }
    enterCore(o, pid, opts = {}) {
      o.zone = 'bf'; o.controller = pid; this.bf.push(o);
      o.tapped = !!opts.tapped; o.sick = true; o.enteredTurn = this.turnNo; o.dmgPlayers = null;
      this.touch();
      for (const s of this.bf) { const f = this.adef(s).entersCounters; if (f && s !== o) { const k = f(this, s, o); if (k) o.counters['+1/+1'] = (o.counters['+1/+1'] || 0) + k; } }
      if (this.adef(o).selfCounters) { const k = this.adef(o).selfCounters(this, o); if (k) o.counters['+1/+1'] = (o.counters['+1/+1'] || 0) + k; }
      if (opts.counters) o.counters['+1/+1'] = (o.counters['+1/+1'] || 0) + opts.counters;
      if (opts.haste) this.addTemp(o, { kw: ['Haste'] });
      if (opts.attacking && this.combat) {
        // Enters attacking the same player as the first attacker unless told otherwise.
        const first = this.combat.attackers.find(e => e.defender !== undefined);
        this.combat.attackers.push({ id: o.id, blockers: [], blocked: false, defender: opts.defender ?? (first ? first.defender : this.opp(pid)) });
      }
      this.touch();
      const v = this.v(o);
      if (!v.types.has('Land')) this.players[pid].nonlandEntered++;
      this.fx('enter', { id: o.id });
      this.emit('etb', { obj: o, controller: pid, viaLand: v.types.has('Land') });
      return o;
    }
    auraLegal(o, pid) {
      const d = o.def;
      if (/^Enchant creature$/m.test(d.text || '')) return this.bf.filter(x => x !== o && this.isCreature(x));
      const spec = d.spell && d.spell.targets && d.spell.targets[0];
      if (!spec) return [];
      const c = { controller: pid, src: o, t: [] };
      return this.bf.filter(x => x !== o && (!spec.f || spec.f(this, x, c)));
    }
    *enterBF(o, pid, opts = {}) {
      const d = o.def;
      const from = o.zone;
      let attachTo = null;
      // CR 303.4f: an Aura put onto the battlefield without being cast attaches to a chosen legal object (doesn't target); if none, it stays in its old zone.
      if (this.cfg.v >= 5 && d.subs && d.subs.includes('Aura') && !(opts.castInfo && opts.castInfo.isSpell) && !opts.attach) {
        const list = this.auraLegal(o, pid);
        if (!list.length) return null;
        const spec = d.spell && d.spell.targets && d.spell.targets[0];
        const good = spec && (spec.ai === 'good' || spec.ai === 'goodMany');
        const ordered = list.slice().sort((a, b) => ((b.controller === pid) - (a.controller === pid)) * (good ? 1 : -1));
        const pick = yield* this.chooseObjs(pid, ordered, `Attach ${o.name} to which permanent?`, 1, 1, { ai: 'first', card: o.id });
        attachTo = pick[0];
        if (!attachTo) return null;
      }
      this.removeFromZone(o); this.physCount(o, from, 'bf', opts);
      o.zcc++; o.zone = 'limbo'; o.castInfo = opts.castInfo || o.castInfo || null;
      o.counters = {}; o.damage = 0; o.dtDamage = false; o.attachedTo = null; o.chosen = null; o.controller = pid;
      if (this.cfg.v >= 5) { o.imprint = null; o.imprintZcc = null; o.librarianUsed = false; }
      if (attachTo) { o.attachedTo = attachTo.id; o.attachZcc = attachTo.zcc; }
      if (d.asEnters) yield* d.asEnters(this, o, pid);
      const tapped = opts.tapped || (d.entersTapped === true) || (typeof d.entersTappedIf === 'function' && d.entersTappedIf(this, o, pid));
      this.say(`${o.name} enters the battlefield.`, 'etb');
      this.enterCore(o, pid, { ...opts, tapped });
      if (d.hasteOnEnter || o.spellHaste) { this.addTemp(o, { kw: ['Haste'] }); o.spellHaste = false; }
      return o;
    }
    *attachOnEnter(o, pid) {
      const t = (o.castInfo && o.castInfo.t && o.castInfo.t[0]) || null;
      if (t && t.zone === 'bf') { o.attachedTo = t.id; o.attachZcc = t.zcc; this.touch(); }
    }
    attach(eq, tgt) { eq.attachedTo = tgt ? tgt.id : null; eq.attachZcc = tgt ? tgt.zcc : 0; this.touch(); }
    attached(eq) { if (!eq.attachedTo) return null; const t = this.obj(eq.attachedTo); return t && t.zone === 'bf' && t.zcc === eq.attachZcc ? t : null; }

    // ---- library ----
    draw(pid, n = 1) {
      this.commitSeq++;
      const p = this.players[pid];
      for (let i = 0; i < n; i++) {
        if (p.physical) {
          if (p.physLib <= 0) { p.drewFromEmpty = true; continue; }
          p.physLib--; p.physHand++;
        } else {
          if (!p.lib.length) { p.drewFromEmpty = true; continue; }
          const c = p.lib.shift(); c.zone = 'hand'; p.hand.push(c);
        }
        p.drewThisTurn++; p.stats.drawn++; this.touch();
        this.emit('draw', { player: pid, nth: p.drewThisTurn });
      }
      if (n > 0) { this.say(`${p.name} draws ${n > 1 ? n + ' cards' : 'a card'}.`, 'draw'); this.tell(pid, `Draw ${n > 1 ? n + ' cards' : 'a card'} from your deck.`); this.fx('draw', { pid, n }); }
    }
    // Returns real top cards for a digital seat; a physical seat is asked what they revealed.
    *topCards(pid, n, verb = 'reveal') {
      this.commitSeq++;
      const p = this.players[pid];
      if (!p.physical) return p.lib.slice(0, n);
      n = Math.min(n, p.physLib); if (n <= 0) return [];
      const picks = yield* this.pickCards(pid, p.hand, `${verb[0].toUpperCase() + verb.slice(1)} the top ${n > 1 ? n + ' cards' : 'card'} of your physical library. Which ${n > 1 ? 'cards were they' : 'card was it'}?`, n, n);
      return picks;
    }
    *mill(pid, n) {
      this.commitSeq++;
      const cards = yield* this.topCards(pid, n, 'mill');
      for (const c of cards) this.move(c, 'gy', { fromLib: true });
      if (cards.length) { this.say(`${this.players[pid].name} mills ${cards.map(c => c.name).join(', ')}.`, 'mill'); this.emit('milled', { player: pid, cards }); }
      return cards;
    }
    *exileTop(pid, n) {
      this.commitSeq++;
      const cards = yield* this.topCards(pid, n, 'exile');
      for (const c of cards) { this.move(c, 'exile', { fromLib: true }); this.say(`${this.players[pid].name} exiles ${c.name} from the top of the library.`); }
      return cards;
    }
    allowPlay(c, pid, untilTurn) { if (c && c.zone === 'exile') { c.playBy = { pid, until: untilTurn }; this.touch(); } }
    nextOwnTurn(pid) {
      if (!this.multi) return this.turnNo + (this.active === pid ? 2 : 1);
      let q = this.active, k = 0;
      do { q = this.nextSeat(q); k++; } while (q !== pid && k < this.players.length);
      return this.turnNo + k;
    }
    // Myriad: a copy attacks each other opponent, and the copies are exiled when combat ends.
    *myriad(o) {
      const e = this.attackEntry(o); if (!e) return;
      for (const q of this.opps(o.controller)) {
        if (q === e.defender || !(yield* this.may(o.controller, `Myriad: create a copy of ${o.name} attacking ${this.players[q].name}?`, { ai: 'yes', card: o.id }))) continue;
        const t = this.newObj(o.name, o.controller, { token: true });
        this.enterCore(t, o.controller, { tapped: true, attacking: true, defender: q });
        (this.combat.myriad = this.combat.myriad || []).push(t.id);
        this.say(`A copy of ${o.name} attacks ${this.players[q].name}.`, 'token');
      }
    }
    // Look at the top N, optionally take one matching card, rest to the bottom in random order.
    *lookTake(pid, n, f, prompt, to = 'hand', opts = {}) {
      this.commitSeq++;
      const p = this.players[pid];
      if (p.physical) {
        const pool = p.hand.filter(f);
        const pick = yield* this.pickCards(pid, pool, `Look at the top ${n} cards of your physical library. ${prompt} Pick none if there is no match.`, 0, 1);
        this.tell(pid, `Put the other cards on the bottom of your library in a random order.`);
        const c = pick[0];
        if (c) { if (to === 'hand') { p.physLib--; p.physHand++; c.zone = 'hand'; this.say(`${p.name} takes ${c.name}.`); return c; } yield* this.enterBF(c, pid, { fromLib: true, ...opts }); return c; }
        return null;
      }
      const top = p.lib.slice(0, n);
      const ok = top.filter(f);
      const pick = ok.length ? yield* this.pickCards(pid, ok, `Top ${top.length} cards: ${prompt}`, 0, 1, { show: top, ai: 'best' }) : [];
      const c = pick[0];
      const rest = top.filter(x => x !== c);
      p.lib.splice(0, top.length); p.lib.push(...this.shuffle(rest));
      if (c) {
        this.say(`${p.name} reveals ${c.name}.`);
        if (to === 'hand') { c.zone = 'hand'; p.hand.push(c); this.touch(); } else { c.zone = 'lib'; yield* this.enterBF(c, pid, opts); }
      }
      return c || null;
    }
    *search(pid, f, prompt, to = 'hand', opts = {}) {
      this.commitSeq++;
      const p = this.players[pid];
      const pool = (p.physical ? p.hand : p.lib).filter(f);
      const pick = yield* this.pickCards(pid, pool, prompt, 0, 1, { ai: 'best' });
      const c = pick[0];
      if (c) {
        if (to === 'hand') { if (p.physical) { p.physLib--; p.physHand++; } else { p.lib.splice(p.lib.indexOf(c), 1); c.zone = 'hand'; p.hand.push(c); } this.touch(); this.say(`${p.name} searches and takes ${c.name}.`); }
        else { yield* this.enterBF(c, pid, { fromLib: true, ...opts }); }
      }
      this.shuffleLib(pid);
      return c;
    }
    *orderTop(pid, keep, verb) {
      const ordered = [], rem = keep.slice();
      while (rem.length > 1) {
        const one = yield* this.pickCards(pid, rem, ordered.length ? `${verb}: which card goes next from the top?` : `${verb}: which card goes on top of your library?`, 1, 1, { ai: 'best' });
        const c = one[0] || rem[0];
        ordered.push(c); rem.splice(rem.indexOf(c), 1);
      }
      ordered.push(...rem);
      return ordered;
    }
    *scry(pid, n) {
      this.commitSeq++;
      const p = this.players[pid];
      if (p.physical) { this.tell(pid, `Scry ${n}: look at the top ${n > 1 ? n + ' cards' : 'card'} of your deck and sort as you like.`); return; }
      const top = p.lib.slice(0, n);
      if (this.cfg.v >= 5 && top.length > 1) {
        const bot = [...new Set(yield* this.pickCards(pid, top, `Scry ${top.length}: pick cards to put on the bottom of your library. The rest stay on top.`, 0, top.length, { ai: 'rummageMany' }))];
        const botSet = new Set(bot), keep = top.filter(c => !botSet.has(c));
        const ordered = keep.length > 1 ? yield* this.orderTop(pid, keep, 'Scry') : keep;
        p.lib.splice(0, top.length, ...ordered);
        p.lib.push(...bot);
        this.touch();
        return;
      }
      for (const c of top) {
        const a = yield* this.choose(pid, `Scry: keep ${c.name} on top?`, [{ label: 'Keep on top', value: 'top', card: c }, { label: 'Put on bottom', value: 'bot', card: c }], 1, 1, { ai: 'scry', card: c });
        if (a[0] === 1) { p.lib.splice(p.lib.indexOf(c), 1); p.lib.push(c); }
      }
    }
    *surveil(pid, n) {
      this.commitSeq++;
      const p = this.players[pid];
      if (p.physical) {
        if (this.cfg.v >= 5 && n > 1) {
          const k = Math.min(n, p.physLib); if (k <= 0) return;
          const cs = [...new Set(yield* this.pickCards(pid, p.hand, `Surveil ${n}: look at the top ${k} cards of your deck. Pick any you put into your graveyard, or none to keep them.`, 0, k))];
          for (const x of cs) this.move(x, 'gy', { fromLib: true });
          return;
        }
        const c = yield* this.pickCards(pid, p.hand, `Surveil ${n}: look at the top card of your deck. If you put it into your graveyard, pick it. Pick none to keep it.`, 0, 1);
        if (c[0]) this.move(c[0], 'gy', { fromLib: true });
        return;
      }
      const top = p.lib.slice(0, n);
      if (this.cfg.v >= 5 && top.length > 1) {
        const gy = [...new Set(yield* this.pickCards(pid, top, `Surveil ${top.length}: pick cards to put into your graveyard. The rest stay on top.`, 0, top.length, { ai: 'rummageMany' }))];
        const gySet = new Set(gy), keep = top.filter(c => !gySet.has(c));
        const ordered = keep.length > 1 ? yield* this.orderTop(pid, keep, 'Surveil') : keep;
        p.lib.splice(0, top.length, ...ordered, ...gy);
        for (const c of gy) this.move(c, 'gy');
        this.touch();
        return;
      }
      for (const c of top) {
        const a = yield* this.choose(pid, `Surveil: ${c.name}`, [{ label: 'Keep on top', card: c }, { label: 'Put in graveyard', card: c }], 1, 1, { ai: 'scry', card: c });
        if (a[0] === 1) this.move(c, 'gy');
      }
    }
    *proliferate(pid) {
      const opts = this.perms(o => Object.values(o.counters).some(n => n > 0));
      if (!opts.length) return;
      const pick = yield* this.chooseObjs(pid, opts, 'Proliferate: choose permanents to add a counter to.', 0, opts.length, { ai: 'proliferate' });
      for (const o of pick) for (const k of Object.keys(o.counters)) if (o.counters[k] > 0) this.addCounter(o, k, 1);
    }
    investigate(pid, n = 1) { this.token(pid, 'Clue', n); }
    becomeMonarch(pid) { if (this.monarch !== pid) { this.monarch = pid; this.say(`${this.players[pid].name} becomes the monarch.`, 'monarch'); this.touch(); } }

    // ---- decisions ----
    *choose(player, prompt, options, min = 1, max = 1, extra = {}) {
      if (!options.length) return [];
      if (options.length === min && min === max && !extra.force) return options.map((_, i) => i);
      const check = extra.validPower ? picks => picks.reduce((n, i) => n + this.pow(this.obj(options[i].obj)), 0) >= extra.validPower : undefined;
      const a = yield { kind: 'choose', player, prompt, options, min, max, check, ...extra };
      return Array.isArray(a) ? a : [];
    }
    *chooseObjs(player, objs, prompt, min = 1, max = 1, extra = {}) {
      const a = yield* this.choose(player, prompt, objs.map(o => ({ label: o.name, obj: o.id })), Math.min(min, objs.length), Math.min(max, objs.length), extra);
      return a.map(i => objs[i]);
    }
    *pickCards(player, cards, prompt, min, max, extra = {}) {
      if (!cards.length) return [];
      const seen = new Set(); const uniq = [];
      for (const c of cards) { if (this.players[player].physical && !c.commander && seen.has(c.name) && max === 1) continue; seen.add(c.name); uniq.push(c); }
      const a = yield { kind: 'choose', player, prompt, options: uniq.map(o => ({ label: o.name, obj: o.id })), min: Math.min(min, uniq.length), max: Math.min(max, uniq.length), cards: true, ...extra };
      return (a || []).map(i => uniq[i]);
    }
    *may(player, prompt, extra = {}) { const a = yield* this.choose(player, prompt, [{ label: 'Yes' }, { label: 'No' }], 1, 1, { force: true, confirm: true, ...extra }); return a[0] === 0; }
    *chooseColor(pid, prompt) { const col = this.players[pid].ci.length ? this.players[pid].ci : COLORS; const a = yield* this.choose(pid, prompt, col.map(c => ({ label: COLOR_NAME[c], value: c })), 1, 1, { force: true, ai: 'first' }); return col[a[0]]; }
    *chooseType(pid, prompt) {
      const counts = {};
      for (const c of [...this.players[pid].lib, ...this.players[pid].hand, ...this.players[pid].command, ...this.bf.filter(o => o.controller === pid)]) if ((c.def.types || []).includes('Creature')) for (const s of c.def.subs) counts[s] = (counts[s] || 0) + 1;
      let types = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
      if (this.cfg.v >= 5) {
        const all = new Set();
        for (const o of this.objs.values()) if ((o.def.types || []).includes('Creature') || (o.def.types || []).includes('Kindred')) for (const s of o.def.subs || []) all.add(s);
        types = types.concat([...all].filter(s => !(s in counts)).sort());
      } else types = types.slice(0, 10);
      if (!types.length) types.push('Zombie');
      const a = yield* this.choose(pid, prompt, types.map(t => ({ label: t })), 1, 1, { force: true, ai: 'first' });
      return types[a[0]];
    }
    *discard(pid, n = 1, prompt) {
      const p = this.players[pid];
      const size = this.handSize(pid);
      n = Math.min(n, size); if (n <= 0) return [];
      const pick = yield* this.pickCards(pid, p.hand, prompt || `Discard ${n > 1 ? n + ' cards' : 'a card'}.`, n, n, { ai: 'discard' });
      for (const c of pick) { this.say(`${p.name} discards ${c.name}.`, 'discard'); this.move(c, 'gy'); }
      this.emit('discarded', { player: pid, cards: pick });
      return pick;
    }
    *sacChoose(pid, f, n = 1, prompt, min) {
      const opts = this.mine(pid, f);
      if (!opts.length) return [];
      const k = Math.min(n, opts.length);
      const pick = yield* this.chooseObjs(pid, opts, prompt || `Sacrifice ${k > 1 ? k + ' permanents' : 'a permanent'}.`, min === undefined ? k : min, k, { ai: 'sacrifice' });
      this.batch(() => { for (const o of pick) this.sacrifice(o); });
      return pick;
    }
    canTarget(o, ctrl) {
      if (o.zone === 'bf') {
        if (this.has(o, 'Hexproof') && o.controller !== ctrl) return false;
      }
      return true;
    }
    playerHexproof(pid) { return this.bf.some(o => o.controller === pid && this.adef(o).playerHexproof); }
    targetOptions(spec, c) {
      const out = [];
      const ctrl = c.controller;
      const push = o => { if (spec.distinct && c._picked && c._picked.includes(o)) return; out.push(o); };
      if (spec.player || spec.any) for (const p of this.players) {
        if (p.out) continue;
        if (spec.opponent && p.id === ctrl) continue;
        if (p.id !== ctrl && this.playerHexproof(p.id)) continue;
        if (spec.pf && !spec.pf(this, p, c)) continue;
        push(p);
      }
      if (spec.spell) { for (const s of this.stack) if (s.kind === 'spell' && s.src !== c.src && (!spec.f || spec.f(this, s.src, c))) push(s.src); return out; }
      if (spec.zone) {
        const players = spec.own ? [this.players[ctrl]] : spec.oppZone ? this.opps(ctrl).map(q => this.players[q]) : this.live();
        for (const p of players) for (const x of p[spec.zone]) if (!spec.f || spec.f(this, x, c)) push(x);
        return out;
      }
      if (spec.player && !spec.any && !spec.f) return out;
      for (const o of this.bf) {
        if (spec.any ? !this.isCreature(o) : false) continue;
        if (spec.f && !spec.f(this, o, c)) continue;
        if (!this.canTarget(o, ctrl)) continue;
        push(o);
      }
      return out;
    }
    optLabel(o) { return this.isPlayer(o) ? { label: o.name, player: o.id } : { label: o.name, obj: o.id }; }
    // Fills c.t, one entry per spec. Returns false when a required target has no legal choice.
    *chooseTargets(specs, c) {
      c.t = []; c._picked = []; c.tz = [];
      for (const spec of specs) {
        const opts = this.targetOptions(spec, c);
        const max = spec.n || 1; const min = spec.opt ? 0 : (spec.min !== undefined ? spec.min : max);
        if (opts.length < min) { if (spec.opt || spec.min === 0) { c.t.push(spec.n ? [] : null); continue; } return false; }
        if (!opts.length) { c.t.push(spec.n ? [] : null); continue; }
        const a = yield { kind: 'choose', player: c.controller, prompt: spec.text || 'Choose a target.', options: opts.map(o => this.optLabel(o)), min: Math.min(min, opts.length), max: Math.min(max, opts.length), target: true, ai: spec.ai, spec, src: c.src && c.src.id, ctx: c };
        const picked = (a || []).map(i => opts[i]);
        c._picked.push(...picked);
        c.t.push(spec.n ? picked : (picked[0] || null));
      }
      c.tz = c._picked.map(o => this.isPlayer(o) ? null : [o, o.zcc]);
      if (!c._deferTargeted) this.emitTargeted(c);
      return true;
    }
    emitTargeted(c) { for (const o of c._picked || []) if (!this.isPlayer(o)) this.emit('targeted', { obj: o, by: c.controller, c }); }
    wardChecks(c) {
      for (const o of c._picked || []) {
        if (this.isPlayer(o) || o.zone !== 'bf' || o.controller === c.controller) continue;
        const d = this.adef(o);
        if (d.ward) this.pending.push({ ward: d.ward, src: o, controller: o.controller, target: c, ev: {} });
      }
    }
    // Rechecks targets when resolving; a target that moved or became illegal turns into null.
    refreshTargets(specs, c) {
      let any = false, had = false;
      const check = (o, spec) => {
        if (!o) return null; had = true;
        const v4 = this.cfg.v >= 4;
        if (this.isPlayer(o)) {
          if (v4 && (o.out || (o.id !== c.controller && this.playerHexproof(o.id)))) return null;
          any = true; return o;
        }
        const z = (c.tz || []).find(x => x && x[0] === o);
        if (v4 && spec && spec.any && !spec.f && o.zone === 'bf' && !this.isCreature(o) && !this.isT(o, 'Planeswalker') && !this.isT(o, 'Battle')) return null;
        if (z && o.zcc !== z[1]) return null;
        if (o.zone === 'bf' && !this.canTarget(o, c.controller)) return null;
        if (spec.f && !spec.f(this, o, c)) return null;
        any = true; return o;
      };
      c.t = c.t.map((x, i) => Array.isArray(x) ? x.map(o => check(o, specs[i])).filter(Boolean) : check(x, specs[i]));
      return !had || any;
    }

    // ---- mana ----
    manaSources(pid, ctx = {}) {
      const out = [];
      const p = this.players[pid];
      const monument = this.bf.some(o => o.controller === pid && this.adef(o).doubleC);
      const rishkar = this.bf.some(o => o.controller === pid && this.adef(o).rishkarGrant);
      const grantAny = this.bf.some(o => o.controller === pid && this.adef(o).anyColorGrant), triple = this.bf.some(o => o.controller === pid && this.adef(o).tripleLands);
      for (const o of this.bf) {
        if (o.controller !== pid || o.tapped) continue;
        // Its own {T} or "sacrifice this" is part of the cost, so it can't also make mana for it.
        if (this.cfg.v >= 4 && ctx.src === o && ctx.ability && (ctx.ability.tap || ctx.ability.sac === 'self')) continue;
        if (this.cfg.v >= 4 && ctx.exclude && ctx.exclude.includes(o)) continue;
        if (this.isCreature(o) && o.sick && !this.has(o, 'Haste')) {
          if (!(ctx.improvise && this.isT(o, 'Artifact')) && !ctx.waterbend) continue;
        }
        const list = this.adef(o).mana.slice();
        if (grantAny && (this.isT(o, 'Land') || this.hasSub(o, 'Ally')) && !(this.isCreature(o) && o.sick)) list.unshift({ make: '*' });
        if (triple && this.isT(o, 'Land')) list.unshift({ make: '***' });
        if (rishkar && this.isCreature(o) && Object.values(o.counters).some(n => n > 0)) list.push({ make: 'G' });
        let picked = null;
        for (const m of list) {
          if (m.cond && !m.cond(this, o, pid)) continue;
          if (m.only && !(ctx.card ? m.only(this, ctx.card, ctx) : (this.cfg.v >= 4 && ctx.ability && ctx.src && m.only(this, null, ctx)))) continue;
          if (m.needMana && ctx.noExtraCost) continue;
          picked = m; break;
        }
        if (this.isCreature(o) && o.sick && !this.has(o, 'Haste')) picked = null;
        if (picked) {
          const units = [];
          const make = typeof picked.make === 'function' ? picked.make(this, o, pid) : picked.make;
          if (make === '*') units.push(COLORS);
          else if (make === '**') units.push(COLORS, COLORS);
          else if (make === '***') units.push(COLORS, COLORS, COLORS);
          else if (make.includes('/')) units.push(make.split('/'));
          else if (make === 'ci') units.push(p.ci.length ? p.ci : ['C']);
          else for (const ch of make) units.push([ch]);
          if (monument && make === 'C' || (monument && /^C+$/.test(make))) units.push(['C']);
          const isLand = this.isT(o, 'Land');
          const rank = (isLand ? (this.v(o).supers.has('Basic') ? 1 : 2) : this.isCreature(o) ? 5 : 3) + (units[0].length > 1 ? 0.5 : 0) + (picked.sac ? 6 : 0) + (picked.only ? -0.2 : 0);
          const payOne = !!(this.cfg.v >= 4 && picked.payOne);
          const fund = !payOne && (!picked.only || list.some(m => !m.only && !m.payOne && (!m.cond || m.cond(this, o, pid))));
          out.push({ o, units, rank, sac: !!picked.sac, restricted: !!picked.only, m: picked, net: picked.net, anyTwo: !!(this.cfg.v >= 4 && picked.anyTwo), payOne, fund });
          continue;
        }
        if ((ctx.improvise && this.isT(o, 'Artifact')) || (ctx.waterbend && (this.isT(o, 'Artifact') || this.isCreature(o)))) out.push({ o, units: [['*imp']], rank: 7, improv: true });
      }
      out.sort((a, b) => a.rank - b.rank);
      return out;
    }
    // Plans who pays what; pool first, then the cheapest sources. Colored pips go first.
    planPayment(pid, cost, ctx = {}) {
      const p = this.players[pid];
      const allSrc = this.manaSources(pid, ctx);
      const payOnes = this.cfg.v >= 4 ? allSrc.filter(s => s.payOne) : [];
      const baseSrc = payOnes.length ? allSrc.filter(s => !s.payOne) : allSrc;
      const planBase = () => {
        const pool = { ...p.pool };
        const need = { ...cost };
        for (const k of ['W', 'U', 'B', 'R', 'G', 'C']) { const u = Math.min(pool[k], need[k] || 0); pool[k] -= u; need[k] = (need[k] || 0) - u; }
        const hybrids = [];
        for (const pair of cost.h || []) { const k = pair.find(x => pool[x] > 0); if (k) pool[k]--; else hybrids.push(pair); }
        let g = need.g || 0;
        for (const k of ['C', 'W', 'U', 'B', 'R', 'G']) { const u = Math.min(pool[k], g); pool[k] -= u; g -= u; }
        const fresh = () => baseSrc.map(s => ({ ...s, left: s.units.slice(), used: false }));
        let sources = fresh();
        const greedy = () => {
          for (const col of ['W', 'U', 'B', 'R', 'G', 'C']) {
            let n = need[col] || 0;
            while (n > 0) {
              let s = sources.find(x => x.used && x.left.some(u => u.includes(col)));
              if (!s) s = sources.find(x => !x.used && !x.improv && x.left.some(u => u.includes(col)));
              if (!s) return false;
              s.used = true; s.left.splice(s.left.findIndex(u => u.includes(col)), 1);
              if (s.anyTwo) s.left = s.left.map(() => [col]);
              n--;
            }
          }
          for (const pair of hybrids) {
            const fits = x => x.left.some(u => u.some(k => pair.includes(k)));
            const s = sources.find(x => x.used && fits(x)) || sources.find(x => !x.used && !x.improv && fits(x));
            if (!s) return false;
            const j = s.left.findIndex(u => u.some(k => pair.includes(k))), col = s.left[j].find(k => pair.includes(k));
            s.used = true; s.left.splice(j, 1);
            if (s.anyTwo) s.left = s.left.map(() => [col]);
          }
          return true;
        };
        // Greedy picks the cheapest source per pip and can paint itself into a corner with dual lands.
        // When it fails, a small search tries the other assignments (cfg.v >= 4; older saves keep greedy only).
        const search = () => {
          const pips = [];
          for (const col of ['W', 'U', 'B', 'R', 'G', 'C']) for (let i = 0; i < (need[col] || 0); i++) pips.push([col]);
          for (const pair of hybrids) pips.push(pair);
          let budget = 20000;
          const dfs = i => {
            if (i === pips.length) return true;
            if (--budget < 0) return false;
            for (const s of [...sources.filter(x => x.used), ...sources.filter(x => !x.used && !x.improv)]) {
              const j = s.left.findIndex(u => u.some(k => pips[i].includes(k)));
              if (j < 0) continue;
              const was = s.used, prev = s.left;
              const cols = s.anyTwo ? prev[j].filter(k => pips[i].includes(k)) : [null];
              for (const col of cols) {
                const next = prev.slice(); next.splice(j, 1);
                s.left = s.anyTwo ? next.map(() => [col]) : next;
                s.used = true;
                if (dfs(i + 1)) return true;
              }
              s.left = prev; s.used = was;
            }
            return false;
          };
          return dfs(0);
        };
        if (!greedy()) {
          if (!(this.cfg.v >= 4)) return null;
          sources = fresh();
          if (!search()) return null;
        }
        while (g > 0) {
          let s = sources.find(x => x.used && x.left.length);
          if (!s) {
            // Prefer sources that only make colorless for generic costs, keeping colored ones back.
            const genericRank = x => x.rank - (x.units.every(u => u[0] === 'C') && !x.sac ? 2.5 : 0);
            s = sources.filter(x => !x.used).sort((a, b) => genericRank(a) - genericRank(b))[0];
          }
          if (!s) return null;
          s.used = true; s.left.shift(); g--;
        }
        return { pool: { before: p.pool, after: pool }, sources: sources.filter(s => s.used) };
      };
      let best = planBase();
      if (!payOnes.length || (best && !best.sources.some(s => s.sac))) return best;
      // payOne sources (Orb of Dragonkind, cfg.v >= 4): consume {1} of unrestricted mana each to add 2 colored mana for ctx.
      const genericRank = x => x.rank - (x.units.every(u => u[0] === 'C') && !x.sac ? 2.5 : 0);
      const pips = [];
      for (const col of ['W', 'U', 'B', 'R', 'G', 'C']) for (let i = 0; i < (cost[col] || 0); i++) pips.push([col]);
      for (const pair of cost.h || []) pips.push(pair);
      const gNeed = cost.g || 0;
      const planWithPayOne = k => {
        const pool = { ...p.pool };
        const active = payOnes.slice(0, k).map(s => ({ ...s, left: s.units.slice(), used: true }));
        const rest = baseSrc.map(s => ({ ...s, left: s.units.slice(), used: false }));
        const sig = s => (s.anyTwo ? '2:' : '') + (s.fund ? 'f:' : '') + (s.sac ? 's:' : '') + s.left.map(u => u.join('/')).join('+');
        let budget = 20000;
        const finish = () => {
          let poolN = 0; for (const c of ['C', 'W', 'U', 'B', 'R', 'G']) poolN += pool[c] || 0;
          let remFund = poolN, remAll = poolN;
          for (const s of rest) { remAll += s.left.length; if (s.fund) remFund += s.left.length; }
          for (const s of active) remAll += s.left.length;
          if (remFund < k || remAll < k + gNeed) return false;
          let fk = k;
          for (const c of ['C', 'W', 'U', 'B', 'R', 'G']) { const u = Math.min(pool[c] || 0, fk); pool[c] -= u; fk -= u; }
          while (fk > 0) {
            const s = rest.find(x => x.used && x.fund && x.left.length) || rest.filter(x => !x.used && x.fund && x.left.length).sort((a, b) => genericRank(a) - genericRank(b))[0];
            if (!s) return false;
            s.used = true; s.left.shift(); fk--;
          }
          let gg = gNeed;
          while (gg > 0) { const s = active.find(x => x.left.length); if (!s) break; s.left.shift(); gg--; }
          for (const c of ['C', 'W', 'U', 'B', 'R', 'G']) { const u = Math.min(pool[c] || 0, gg); pool[c] -= u; gg -= u; }
          while (gg > 0) {
            const s = rest.find(x => x.used && x.left.length) || rest.filter(x => !x.used && x.left.length).sort((a, b) => genericRank(a) - genericRank(b))[0];
            if (!s) return false;
            s.used = true; s.left.shift(); gg--;
          }
          return true;
        };
        const dfs = i => {
          if (i === pips.length) return finish();
          if (--budget < 0) return false;
          const seen = new Set();
          for (const s of active) {
            const j = s.left.findIndex(u => u.some(c => pips[i].includes(c)));
            if (j < 0) continue;
            const key = 'a:' + sig(s); if (seen.has(key)) continue; seen.add(key);
            const prev = s.left;
            const next = prev.slice(); next.splice(j, 1); s.left = next;
            if (dfs(i + 1)) return true;
            s.left = prev;
          }
          for (const c of pips[i]) {
            if ((pool[c] || 0) > 0) { pool[c]--; if (dfs(i + 1)) return true; pool[c]++; }
          }
          for (const s of [...rest.filter(x => x.used), ...rest.filter(x => !x.used && !x.improv)]) {
            const j = s.left.findIndex(u => u.some(c => pips[i].includes(c)));
            if (j < 0) continue;
            const key = (s.used ? 'u:' : 'n:') + sig(s); if (seen.has(key)) continue; seen.add(key);
            const was = s.used, prev = s.left;
            const cols = s.anyTwo ? prev[j].filter(c => pips[i].includes(c)) : [null];
            for (const col of cols) {
              const next = prev.slice(); next.splice(j, 1);
              s.left = s.anyTwo ? next.map(() => [col]) : next;
              s.used = true;
              if (dfs(i + 1)) return true;
            }
            s.left = prev; s.used = was;
          }
          return false;
        };
        if (!dfs(0)) return null;
        return { pool: { before: p.pool, after: pool }, sources: [...active, ...rest].filter(s => s.used) };
      };
      for (let k = 1; k <= payOnes.length; k++) {
        const alt = planWithPayOne(k);
        if (alt && (!best || (!alt.sources.some(s => s.sac) && best.sources.some(s => s.sac)))) {
          best = alt;
          if (!best.sources.some(s => s.sac)) break;
        }
      }
      return best;
    }
    canPay(pid, cost, ctx) { return !!this.planPayment(pid, cost, ctx); }
    // True if n distinct objects from cands can be excluded (sacrificed/tapped/bounced) while leaving cost payable.
    canPayWithChoice(pid, cost, ctx, cands, n = 1) {
      if (cands.length < n) return false;
      const baseEx = ctx && ctx.exclude ? ctx.exclude : [];
      if (n <= 0) return this.canPay(pid, cost, ctx);
      const byObj = new Map(this.manaSources(pid, ctx).map(s => [s.o, s]));
      const manaCands = []; let nonMana = 0;
      for (const o of cands) { if (byObj.has(o)) manaCands.push(o); else nonMana++; }
      const need = Math.max(0, n - nonMana);
      if (need === 0) return this.canPay(pid, cost, ctx);
      if (need === manaCands.length) return this.canPay(pid, cost, { ...ctx, exclude: baseEx.concat(manaCands) });
      // Group identical mana profiles so many copies (e.g. Treasures) don't explode combinations.
      const groups = [], idx = new Map();
      for (const o of manaCands) {
        const s = byObj.get(o), key = s.units.map(u => u.join('/')).join('+') + (s.improv ? '|i' : '') + (s.anyTwo ? '|2' : '') + (s.payOne ? '|p' : '') + (s.fund ? '|f' : '');
        let g = idx.get(key); if (g === undefined) { g = groups.length; idx.set(key, g); groups.push([]); }
        groups[g].push(o);
      }
      let budget = 128; const picked = [];
      const dfs = (gi, left) => {
        if (left === 0) return --budget >= 0 && this.canPay(pid, cost, { ...ctx, exclude: baseEx.concat(picked) });
        if (gi >= groups.length) return false;
        let remAfter = 0; for (let k = gi + 1; k < groups.length; k++) remAfter += groups[k].length;
        const grp = groups[gi], lo = Math.max(0, left - remAfter), hi = Math.min(left, grp.length);
        for (let take = lo; take <= hi; take++) {
          for (let j = 0; j < take; j++) picked.push(grp[j]);
          if (dfs(gi + 1, left - take)) return true;
          picked.length -= take;
        }
        return false;
      };
      return dfs(0, need);
    }
    // Picks n objects from cands for an additional cost without breaking mana payment (v4).
    *chooseCostObjs(pid, cands, n, cost, ctx, prompt, extra = {}) {
      if (cands.length < n || !this.canPayWithChoice(pid, cost, ctx, cands, n)) return null;
      const baseEx = ctx && ctx.exclude ? ctx.exclude : [];
      const manaSet = new Set(this.manaSources(pid, ctx).map(s => s.o));
      // Non-mana objects can always participate once a valid n-subset exists; only mana sources need checking.
      const legal = cands.filter(x => !manaSet.has(x) || (n === 1
        ? this.canPay(pid, cost, { ...ctx, exclude: baseEx.concat([x]) })
        : this.canPayWithChoice(pid, cost, { ...ctx, exclude: baseEx.concat([x]) }, cands.filter(y => y !== x), n - 1)));
      if (legal.length < n) return null;
      const valid = arr => arr.length === n && this.canPay(pid, cost, { ...ctx, exclude: baseEx.concat(arr) });
      const ok = picks => valid([...new Set(picks)].map(i => legal[i]).filter(Boolean));
      const pick = yield* this.chooseObjs(pid, legal, prompt, n, n, n > 1 ? { ...extra, check: ok } : extra);
      const uniq = [...new Set(pick)];
      if (valid(uniq)) return uniq;
      if (this.players[pid].kind === 'ai') {
        const ordered = legal.filter(x => !manaSet.has(x)).concat(legal.filter(x => manaSet.has(x)));
        let budget = 128; const sub = [];
        const find = i => {
          if (sub.length === n) return --budget >= 0 && valid(sub);
          if (ordered.length - i < n - sub.length) return false;
          sub.push(ordered[i]); if (find(i + 1)) return true; sub.pop();
          return find(i + 1);
        };
        if (find(0)) return sub;
      }
      return null;
    }
    *planSacCost(c, f, n = 1, prompt) {
      c._exclude = c._exclude || []; c._commit = c._commit || [];
      const pid = c.controller, cost = this.spellCost(pid, c.src, c), ctx = this.payCtx(c.src, { exclude: c._exclude });
      const pick = yield* this.chooseCostObjs(pid, this.mine(pid, f), n, cost, ctx, prompt, { ai: 'sacrifice' });
      if (!pick) return false;
      c._exclude.push(...pick);
      c._commit.push(() => this.batch(() => { for (const o of pick) this.sacrifice(o); }));
      return true;
    }
    *planTapCost(c, f, n = 1, prompt) {
      c._exclude = c._exclude || []; c._commit = c._commit || [];
      const pid = c.controller, cost = this.spellCost(pid, c.src, c), ctx = this.payCtx(c.src, { exclude: c._exclude });
      const pick = yield* this.chooseCostObjs(pid, this.mine(pid, f), n, cost, ctx, prompt, { ai: 'tapCost' });
      if (!pick) return false;
      c._exclude.push(...pick);
      c._commit.push(() => pick.forEach(o => this.tap(o)));
      return true;
    }
    availableMana(pid, ctx = {}) {
      const poolN = Object.values(this.players[pid].pool).reduce((a, b) => a + b, 0);
      const srcs = this.manaSources(pid, ctx);
      if (!(this.cfg.v >= 4)) { let n = poolN; for (const s of srcs) n += s.units.length; return n; }
      let n = poolN, fund = poolN, payOnes = 0;
      for (const s of srcs) {
        if (s.payOne) { payOnes++; continue; }
        n += s.units.length;
        if (s.fund) fund += s.units.length;
      }
      return n + Math.min(payOnes, fund);
    }
    pay(pid, cost, ctx = {}) {
      const plan = this.planPayment(pid, cost, ctx);
      if (!plan) return false;
      const p = this.players[pid];
      p.pool = plan.pool.after;
      for (const s of plan.sources) {
        s.o.tapped = true; this.fx('tap', { id: s.o.id }); this.emit('tapped', { obj: s.o });
        if (s.sac) this.sacrifice(s.o);
        if (s.m && s.m.onSpend && ctx.card) s.m.onSpend(this, ctx.card);
        if (!s.restricted && s.left.length) {
          const chosen = s.anyTwo ? this.floatColor(pid, s.left[0]) : null;
          for (const u of s.left) { const col = chosen || u[0]; if (col !== '*imp') p.pool[col] = (p.pool[col] || 0) + 1; }
        }
      }
      this.touch();
      return true;
    }
    // What a cost still needs after spending floating mana.
    unpaid(pid, cost) {
      const pool = { ...this.players[pid].pool }, need = { ...parseCost(''), g: cost.g || 0 };
      for (const k of ['W', 'U', 'B', 'R', 'G', 'C']) { need[k] = cost[k] || 0; const u = Math.min(pool[k], need[k]); pool[k] -= u; need[k] -= u; }
      for (const k of ['C', 'W', 'U', 'B', 'R', 'G']) { const u = Math.min(pool[k], need.g); pool[k] -= u; need.g -= u; }
      return need;
    }
    // Picks a single color for an anyTwo source that keeps cost payable (when cost is given).
    anyTwoColor(pid, src, cost, ctx) {
      const u = src.units[0], pref = this.floatColor(pid, u, cost);
      if (!cost) return pref;
      const p = this.players[pid], pool = p.pool, was = src.o.tapped;
      const order = [pref, ...u.filter(k => k !== pref && k !== '*imp')];
      let hit = null;
      src.o.tapped = true;
      for (const k of order) {
        p.pool = { ...pool }; p.pool[k] = (p.pool[k] || 0) + src.units.length;
        if (this.canPay(pid, cost, ctx)) { hit = k; break; }
      }
      p.pool = pool; src.o.tapped = was;
      return hit;
    }
    unpaidCount(pid, cost) {
      const pool = { ...this.players[pid].pool };
      let t = 0, g = cost.g || 0;
      for (const k of ['W', 'U', 'B', 'R', 'G', 'C']) { const u = Math.min(pool[k], cost[k] || 0); pool[k] -= u; t += (cost[k] || 0) - u; }
      for (const pair of cost.h || []) { const k = pair.find(x => pool[x] > 0); if (k) pool[k]--; else t++; }
      for (const k of ['C', 'W', 'U', 'B', 'R', 'G']) { const u = Math.min(pool[k], g); pool[k] -= u; g -= u; }
      return t + g;
    }
    // Picks 1 floating mana to pay a payOne source's {1} cost, sparing colors needed by cost.
    payOnePoolKey(pool, cost) {
      const hyb = (cost && cost.h) || [], needCol = k => ((cost && cost[k]) || 0), ord = ['C', 'W', 'U', 'B', 'R', 'G'];
      const excess = ord.find(k => (pool[k] || 0) > needCol(k) && !hyb.some(p => p.includes(k) && !p.some(x => x !== k && (pool[x] || 0) > needCol(x))));
      return excess || ord.find(k => (pool[k] || 0) > needCol(k)) || ['W', 'U', 'B', 'R', 'G', 'C'].find(k => (pool[k] || 0) > 0) || null;
    }
    // Would tapping this source now still leave the cost payable? A land can make a color only for some spells.
    stillPayable(pid, cost, ctx, src) {
      if (src.anyTwo) return this.anyTwoColor(pid, src, cost, ctx) !== null;
      const p = this.players[pid], pool = p.pool;
      if (this.cfg.v >= 4 && src.payOne) {
        const k = this.payOnePoolKey(pool, cost);
        if (!k) return false;
        p.pool = { ...pool }; p.pool[k]--; src.o.tapped = true;
        const add = Math.min(src.units.length, this.unpaidCount(pid, cost));
        for (let i = 0; i < add; i++) p.pool[this.floatColor(pid, src.units[i], cost)]++;
        const ok = this.canPay(pid, cost, ctx);
        p.pool = pool; src.o.tapped = false;
        return ok;
      }
      p.pool = { ...pool }; src.o.tapped = true;
      for (const u of src.units) p.pool[this.floatColor(pid, u, cost)]++;
      const ok = this.canPay(pid, cost, ctx);
      p.pool = pool; src.o.tapped = false;
      return ok;
    }
    // Full Control: the player taps sources one by one, or hands the rest to automatic payment.
    *payPrompted(pid, cost, ctx = {}) {
      // Waterbend: a person picks which of their artifacts and creatures to tap, {1} each; lands pay the rest.
      // Games saved before this (cfg.v < 3) keep the automatic choice so they replay the same.
      if (ctx.waterbend && this.cfg.v >= 3 && this.players[pid].kind === 'human' && !this.players[pid].physical) {
        const need = this.unpaid(pid, cost);
        const skip = o => this.cfg.v >= 4 && ((ctx.exclude && ctx.exclude.includes(o)) || (ctx.src === o && ctx.ability && (ctx.ability.tap || ctx.ability.sac === 'self')));
        const opts = this.bf.filter(o => o.controller === pid && !o.tapped && !skip(o) && (this.isT(o, 'Artifact') || this.isCreature(o)));
        const max = Math.min(need.g, opts.length);
        if (max > 0) {
          const rest = picks => ({ ...cost, g: Math.max(0, (cost.g || 0) - picks.length) });
          const ok = picks => {
            if (picks.length > max) return false;
            const os = picks.map(i => opts[i]).filter(Boolean); os.forEach(o => { o.tapped = true; });
            const r = this.canPay(pid, rest(os), { ...ctx, waterbend: false }); os.forEach(o => { o.tapped = false; });
            return r;
          };
          const a = yield { kind: 'choose', player: pid, prompt: `Waterbend: tap up to ${max} of your artifacts or creatures, {1} each. Your lands pay the rest.`, options: opts.map(o => ({ label: o.name, obj: o.id })), min: 0, max, check: ok, ai: 'tapCost' };
          const picks = [...new Set(a || [])].filter(i => opts[i]).slice(0, max);
          if (ok(picks)) {
            for (const i of picks) { const o = opts[i]; o.tapped = true; this.fx('tap', { id: o.id }); this.emit('tapped', { obj: o }); }
            if (picks.length) this.say(`${this.players[pid].name} waterbends, tapping ${picks.map(i => opts[i].name).join(', ')}.`);
            cost = rest(picks); ctx = { ...ctx, waterbend: false }; this.touch();
          }
        }
      }
      for (let guard = 0; this.players[pid].manualPay && guard < 60; guard++) {
        const need = this.unpaid(pid, cost);
        const colors = ['W', 'U', 'B', 'R', 'G', 'C'].filter(k => need[k] > 0);
        if (!colors.length && !need.g) break;
        const skipSrc = x => this.cfg.v >= 4 && ((ctx.exclude && ctx.exclude.includes(x.o)) || (ctx.src === x.o && ctx.ability && (ctx.ability.tap || ctx.ability.sac === 'self')));
        const payOnes = this.cfg.v >= 4 ? this.manaSources(pid, ctx).filter(x => x.payOne && !skipSrc(x)) : [];
        const base = this.manaSources(pid), allSrc = payOnes.length ? base.concat(payOnes) : base;
        const sources = allSrc.filter(x => !x.improv && !skipSrc(x) && (need.g > 0 || (payOnes.length && !x.restricted) || x.units.some(u => colors.some(k => u.includes(k)))) && this.stillPayable(pid, cost, ctx, x)).map(x => x.o.id);
        if (!sources.length) break;
        const a = yield { kind: 'pay', player: pid, prompt: `Pay ${costStr(need)}: tap your mana sources.`, cost: need, sources };
        const o = sources.includes(a) ? this.obj(a) : null;
        if (!o) break;
        this.float(pid, o, cost, ctx);
      }
      return this.pay(pid, cost, ctx);
    }
    float(pid, o, cost, ctx) {
      let m = this.manaSources(pid).find(s => s.o === o);
      if (!m && this.cfg.v >= 4 && cost && ctx) m = this.manaSources(pid, ctx).find(s => s.o === o && s.payOne);
      if (!m || (m.restricted && !(this.cfg.v >= 4 && m.payOne && cost))) return;
      if (this.cfg.v >= 4 && m.payOne) {
        const k = this.payOnePoolKey(this.players[pid].pool, cost);
        if (!k) return;
        this.players[pid].pool[k]--;
        o.tapped = true; this.fx('tap', { id: o.id });
        if (m.sac) this.sacrifice(o);
        const add = Math.min(m.units.length, this.unpaidCount(pid, cost));
        for (let i = 0; i < add; i++) this.players[pid].pool[this.floatColor(pid, m.units[i], cost)]++;
        this.touch();
        return;
      }
      const anyCol = m.anyTwo ? (this.anyTwoColor(pid, m, cost, ctx) || this.floatColor(pid, m.units[0], cost)) : null;
      o.tapped = true; this.fx('tap', { id: o.id });
      if (m.sac) this.sacrifice(o);
      if (anyCol) this.players[pid].pool[anyCol] += m.units.length;
      else for (const u of m.units) this.players[pid].pool[this.floatColor(pid, u, cost)]++;
      this.touch();
    }
    // Which color a source that can make several makes when tapped by hand.
    // Old games (cfg.v < 4) always took the commander's first color, or the first listed one.
    floatColor(pid, u, cost) {
      const p = this.players[pid];
      if (u.length === 1) return u[0];
      if (!(this.cfg.v >= 4)) return u.includes(p.ci[0]) ? p.ci[0] : u[0];
      const real = u.filter(k => k !== '*imp');
      if (cost) {
        const need = this.unpaid(pid, cost);
        const hit = real.find(k => need[k] > 0) || real.find(k => (cost.h || []).some(pair => pair.includes(k) && !pair.some(x => p.pool[x] > 0)));
        if (hit) return hit;
      }
      // No cost yet: the color the cards in hand ask for most.
      const want = {};
      for (const c of p.hand) for (const k of real) { const n = (c.def.cost && c.def.cost[k]) || 0; want[k] = (want[k] || 0) + n; }
      const best = real.slice().sort((a, b) => (want[b] || 0) - (want[a] || 0))[0];
      if (best && want[best] > 0) return best;
      return real.includes(p.ci[0]) ? p.ci[0] : real[0];
    }

    // ---- casting ----
    spellCost(pid, card, c = {}) {
      const d = card.def;
      let cost = { ...d.cost };
      if (c.alt) cost = { ...c.alt };
      if (c.flashback) cost = { ...d.flashback };
      if (c.free) cost = parseCost('');
      if (c.extraG) cost.g = (cost.g || 0) + c.extraG;
      if (d.selfExtra && !c.free) cost.g = (cost.g || 0) + d.selfExtra;
      if (c.kicked && d.kicker) cost = addCost(cost, d.kicker);
      if (c.escalations && d.escalate) for (let i = 0; i < c.escalations; i++) cost = addCost(cost, d.escalate);
      cost.g += (c.x || 0) * (d.cost.x || 0);
      cost.x = 0;
      if (c.free) return cost;
      if (card.zone === 'command') cost.g += 2 * this.players[pid].cmdCasts;
      let off = 0;
      for (const s of this.bf) if (s.controller === pid) { const f = this.adef(s).costMod; if (f) off += f(this, s, card, pid) || 0; }
      if (d.affinity) off += this.count(pid, o => d.affinity === 'Artifact' ? this.isT(o, 'Artifact') : this.hasSub(o, d.affinity));
      if (d.selfReduce) off += d.selfReduce(this, card, pid);
      cost.g = Math.max(0, cost.g - off);
      return cost;
    }
    payCtx(card, extra = {}) { return { card, improvise: card.def.kw.includes('Improvise'), waterbend: !!((card.def.spell && card.def.spell.waterbend) || (card.exileAlt && card.exileAlt.waterbend)), ...extra }; }
    maxX(pid, card, c = {}) {
      let x = 0;
      while (x < 40 && this.canPay(pid, this.spellCost(pid, card, { ...c, x: x + 1 }), this.payCtx(card))) x++;
      return x;
    }
    canCastTiming(pid, card) {
      const d = card.def;
      const sorceryOK = this.active === pid && (this.phase === 'main1' || this.phase === 'main2') && this.stack.length === 0;
      if (sorceryOK) return true;
      if (d.types.includes('Instant') || d.kw.includes('Flash')) return true;
      if (d.flashIf && d.flashIf(this, card, pid)) return true;
      for (const s of this.bf) if (s.controller === pid) { const f = this.adef(s).flashFor; if (f && f(this, s, card)) return true; }
      return false;
    }
    *cast(pid, card, opt = {}) {
      const d = card.def; const sp = d.spell || {};
      const from = card.zone;
      const c = { src: card, controller: pid, isSpell: true, from, x: 0, t: [], ...opt };
      if (d.cost.x && !c.free) {
        const max = this.maxX(pid, card, c);
        c.x = yield { kind: 'number', player: pid, prompt: `Choose X for ${card.name}.`, min: 0, max, ai: sp.aiX || 'max', card: card.id };
      }
      if (d.kicker && !c.free && !c.flashback && this.canPay(pid, this.spellCost(pid, card, { ...c, kicked: true }), this.payCtx(card))) {
        c.kicked = yield* this.may(pid, `Pay kicker ${costStr(d.kicker)} for ${card.name}?`, { ai: 'yes', card: card.id });
      }
      if (d.gift) {
        c.gift = yield* this.may(pid, `Promise a gift to ${card.name}? (${this.multi ? 'An opponent you choose' : 'Your opponent'} draws a card.)`, { ai: sp.aiGift || 'giftyes', card: card.id });
        if (c.gift && this.multi) c.giftTo = yield* this.chooseOpp(pid, `Which opponent gets the gift from ${card.name}?`, 'oppWeak');
      }
      let specs = sp.targets || [];
      let runModes = null;
      if (sp.modes) {
        const legal = [];
        sp.modes.forEach((m, i) => { const test = { controller: pid, src: card, t: [] }; if (!m.targets || m.targets.every(s => s.opt || this.targetOptions(s, test).length)) legal.push(i); });
        let [min, max] = sp.modeCount || [1, 1];
        if (d.escalate) { min = 1; max = sp.modes.length; while (max > 1 && !this.canPay(pid, this.spellCost(pid, card, { ...c, escalations: max - 1 }), this.payCtx(card))) max--; }
        const avail = d.escalate ? legal.filter(() => true) : legal;
        const a = yield* this.choose(pid, `Choose mode for ${card.name}.`, avail.map(i => ({ label: sp.modes[i].text })), Math.min(min, avail.length), Math.min(max, avail.length), { force: true, ai: 'modes', modes: avail.map(i => sp.modes[i]), card: card.id });
        // CR 700.2: chosen modes are processed in printed order regardless of click order.
        const picked = this.cfg.v >= 5 ? [...new Set(a)].sort((x, y) => x - y) : a;
        runModes = picked.map(i => sp.modes[avail[i]]);
        specs = runModes.flatMap(m => m.targets || []);
        c.modes = runModes;
        if (d.escalate) c.escalations = Math.max(0, runModes.length - 1);
      }
      if (d.types.includes('Enchantment') && d.subs.includes('Aura')) specs = sp.targets;
      specs = (specs || []).filter(s => !s.when || s.when(this, c));
      card.zone = 'stack-pending';
      // From v4 a spell's "becomes the target" triggers wait until the cast is complete (CR 601.2i).
      if (this.cfg.v >= 4) c._deferTargeted = true;
      if (!(yield* this.chooseTargets(specs, c))) { card.zone = from; return false; }
      card.zone = from;
      if (this.cfg.v >= 4) {
        // v4 (CR 601.2g-h): verify/choose additional costs with mana reserved, pay mana, then commit non-mana costs.
        c._exclude = []; c._commit = [];
        const untappedBefore = new Set(this.bf.filter(o => !o.tapped)), poolBefore = { ...this.players[pid].pool };
        const fail = () => {
          card.zone = from;
          for (const o of untappedBefore) if (o.zone === 'bf' && o.tapped) o.tapped = false;
          this.players[pid].pool = poolBefore; this.touch();
          return false;
        };
        if (sp.addCost && sp.addCost.discard) {
          const handLeft = (this.players[pid].physical ? this.players[pid].hand : this.players[pid].hand.filter(x => x !== card));
          if ((this.handSize(pid) - (card.zone === 'hand' ? 1 : 0)) < 1 || !handLeft.length) return fail();
          if (!this.canPay(pid, this.spellCost(pid, card, c), this.payCtx(card, { exclude: c._exclude }))) { this.say(`${this.players[pid].name} could not pay for ${card.name}.`); return fail(); }
          const pick = yield* this.pickCards(pid, handLeft, `Discard a card to cast ${card.name}.`, 1, 1, { ai: 'discard' });
          if (!pick.length) return fail();
          c._commit.push(() => { for (const x of pick) { this.say(`${this.players[pid].name} discards ${x.name}.`, 'discard'); this.move(x, 'gy'); } c.discarded = pick; });
        }
        if (c.altExtra && (yield* c.altExtra(this, c)) === false) return fail();
        if (sp.addCost && sp.addCost.fn && !c.free && (yield* sp.addCost.fn(this, c)) === false) return fail();
        const cost = this.spellCost(pid, card, c), pctx = this.payCtx(card, { exclude: c._exclude });
        if (!this.canPay(pid, cost, pctx) || !(yield* this.payPrompted(pid, cost, pctx))) { this.say(`${this.players[pid].name} could not pay for ${card.name}.`); return fail(); }
        for (const fn of c._commit) fn();
      } else {
        if (sp.addCost) {
          if (sp.addCost.discard) {
            const handLeft = (this.players[pid].physical ? this.players[pid].hand : this.players[pid].hand.filter(x => x !== card));
            const pick = yield* this.pickCards(pid, handLeft, `Discard a card to cast ${card.name}.`, 1, 1, { ai: 'discard' });
            for (const x of pick) { this.say(`${this.players[pid].name} discards ${x.name}.`, 'discard'); this.move(x, 'gy'); }
            c.discarded = pick;
          }
        }
        if (c.altExtra) yield* c.altExtra(this, c);
        if (sp.addCost && sp.addCost.fn && !c.free) { if ((yield* sp.addCost.fn(this, c)) === false) return false; }
        const cost = this.spellCost(pid, card, c);
        if (!(yield* this.payPrompted(pid, cost, this.payCtx(card)))) { this.say(`${this.players[pid].name} could not pay for ${card.name}.`); return false; }
      }
      if (from === 'command') this.players[pid].cmdCasts++;
      card.exileAlt = null;
      if (opt.fromTop) { /* library top is not hand */ }
      this.removeFromZone(card);
      this.physCount(card, from, 'stack', { fromLib: opt.fromTop });
      card.zone = 'stack'; card.zcc++; card.playBy = null;
      c.tz = c._picked.map(o => this.isPlayer(o) ? null : [o, o.zcc]);
      const item = { kind: 'spell', src: card, controller: pid, c, specs, label: card.name };
      c.item = item; this.stack.push(item); this.touch();
      this.say(`${this.players[pid].name} casts ${card.name}${c._picked.length ? ' targeting ' + c._picked.map(o => o.name).join(', ') : ''}.`, 'cast');
      this.fx('cast', { id: card.id, pid });
      this.fxStack(item);
      this.players[pid].spellsThisTurn = (this.players[pid].spellsThisTurn || 0) + 1;
      this.players[pid].stats.spells++;
      if (c._deferTargeted) { c._deferTargeted = false; this.emitTargeted(c); }
      this.wardChecks(c);
      this.emit('cast', { card, player: pid, c, v: this.v(card) });
      return true;
    }
    *castFree(pid, card, prompt, extra = {}) {
      const c = { free: true, ...extra };
      return yield* this.cast(pid, card, c);
    }
    *resolveTop() {
      const it = this.stack[this.stack.length - 1];
      const c = it.c;
      if (it.kind === 'spell') {
        const card = it.src, d = card.def, sp = d.spell || {};
        if (!this.refreshTargets(it.specs, c)) {
          this.stack.pop(); this.fx('fizzle', { id: card.id, kind: it.kind, label: it.label }); this.say(`${card.name} fizzles: its targets are gone.`);
          card.zone = 'limbo'; this.move(card, c.flashback ? 'exile' : 'gy'); return;
        }
        this.stack.pop(); this.touch();
        this.fx('resolve', { id: card.id, kind: it.kind, label: it.label });
        this.say(`${card.name} resolves.`, 'resolve');
        if (d.gift && c.gift) { const to = c.giftTo ?? this.opp(c.controller); if (!this.players[to].out) this.draw(to); }
        const perm = d.types.some(t => ['Creature', 'Artifact', 'Enchantment', 'Land', 'Planeswalker'].includes(t));
        if (perm) {
          card.zone = 'limbo';
          card.spellHaste = !!(c.spellHaste || card.spellHaste);
          yield* this.enterBF(card, c.controller, { castInfo: c, counters: d.xCounters ? c.x : 0 });
          if (d.subs.includes('Aura')) yield* this.attachOnEnter(card, c.controller);
        } else {
          if (c.modes) {
            if (this.cfg.v >= 5) {
              const allT = c.t; let off = 0;
              for (const m of c.modes) {
                const n = (m.targets || []).length;
                c.t = allT.slice(off, off + n); off += n;
                if (m.run) { c.m = m; yield* m.run(this, c); }
              }
              c.t = allT;
            } else for (const m of c.modes) { if (m.run) { c.m = m; yield* m.run(this, c); } }
          }
          else if (sp.run) yield* sp.run(this, c);
          if (card.zone === 'stack') { card.zone = 'limbo'; this.move(card, c.flashback ? 'exile' : 'gy'); }
        }
        return;
      }
      this.stack.pop(); this.touch();
      const specs = it.specs || [];
      if (it.ward) {
        this.fx('resolve', { id: it.src ? it.src.id : null, kind: it.kind, label: it.label });
        const target = it.ward.c; const inStack = this.stack.includes(target.item) || (target.item && this.stack.includes(target.item));
        if (!inStack) return;
        const w = it.ward.def; const pid = target.controller;
        let paid = false;
        if (w.life) { if ((this.cfg.v >= 4 ? this.players[pid].life >= w.life : this.players[pid].life > w.life) && (yield* this.may(pid, `Ward: pay ${w.life} life or ${target.src.name} is countered?`, { ai: 'yes' }))) { this.lose(pid, w.life); paid = true; } }
        else if (this.canPay(pid, w.mana) && (yield* this.may(pid, `Ward: pay ${costStr(w.mana)} or ${target.src.name} is countered?`, { ai: 'yes' }))) { paid = this.pay(pid, w.mana); }
        if (!paid) { this.say(`Ward counters ${target.src.name}.`); this.counterItem(target.item); }
        return;
      }
      // CR 603.4 / 608.2a: recheck intervening-if conditions on resolution.
      if (this.cfg.v >= 4 && it.ifRes && !it.ifRes(this, it.src, c.ev, c)) { this.fx('fizzle', { id: it.src ? it.src.id : null, kind: it.kind, label: it.label }); this.say(`${it.src ? it.src.name : it.label}: condition no longer true.`); return; }
      if (!this.refreshTargets(specs, c)) { this.fx('fizzle', { id: it.src ? it.src.id : null, kind: it.kind, label: it.label }); this.say(`${it.label} fizzles.`); return; }
      this.fx('resolve', { id: it.src ? it.src.id : null, kind: it.kind, label: it.label });
      if (it.run) yield* it.run(this, c);
    }
    counterItem(it, opts = {}) {
      const i = this.stack.indexOf(it); if (i < 0) return false;
      if (it.kind === 'spell' && it.src.def.cantCounter) { this.say(`${it.src.name} can't be countered.`); return false; }
      this.fx('countered', { id: it.src ? it.src.id : null, kind: it.kind, label: it.label });
      if (it.kind === 'spell') {
        this.stack.splice(i, 1); it.src.zone = 'limbo'; this.move(it.src, it.c.flashback ? 'exile' : 'gy');
        this.say(`${it.src.name} is countered.`, 'counter'); this.touch(); return true;
      }
      this.stack.splice(i, 1); this.touch(); return true;
    }
    stackItemOf(card) { return this.stack.find(s => s.src === card && s.kind === 'spell'); }

    // ---- triggers ----
    // A human with different triggers going on the stack together picks the order they resolve in.
    *orderTriggers(list) {
      const out = list.filter(x => x.ward);
      const textOf = x => x.src ? `${x.src.name}: ${x.trig.text || 'triggered ability'}` : (x.trig.text || 'triggered ability');
      for (const pid of this.apnap()) {
        let group = list.filter(x => !x.ward && x.controller === pid);
        if (this.players[pid].kind === 'human' && new Set(group.map(textOf)).size > 1) {
          const first = [];
          while (group.length > 1) {
            const a = yield* this.choose(pid, first.length ? 'Which of your triggers resolves next?' : 'Order your triggers: which resolves first?', group.map(x => ({ label: textOf(x) })), 1, 1, { force: true, ai: 'first', order: true });
            first.push(group.splice(a[0] || 0, 1)[0]);
          }
          group = group.concat(first.reverse());
        }
        out.push(...group);
      }
      return out;
    }
    // CR 603.12: queues a reflexive triggered ability from a resolving spell or ability.
    reflexive(c, trig) { this.pending.push({ trig, src: c.src, ev: c.ev || {}, controller: c.controller }); }
    *flushTriggers() {
      while (this.pending.length) {
        const list = this.pending; this.pending = [];
        const seatOrder = this.apnap();
        let ordered = this.multi ? seatOrder.flatMap(pid => list.filter(x => x.controller === pid)) : list.filter(x => x.controller === this.active).concat(list.filter(x => x.controller !== this.active));
        if (this.cfg.v >= 2) ordered = yield* this.orderTriggers(ordered);
        for (const pt of ordered) {
          if (pt.ward) {
            this.stack.push({ kind: 'trigger', src: pt.src, controller: pt.controller, label: `Ward (${pt.src.name})`, ward: { c: pt.target, def: pt.ward }, c: { src: pt.src, controller: pt.controller, t: [] }, specs: [] });
            this.fxStack(this.stack[this.stack.length - 1]);
            continue;
          }
          const t = pt.trig;
          const c = { src: pt.src, controller: pt.controller, ev: pt.ev, t: [] };
          if (t.ifNow && !t.ifNow(this, pt.src, pt.ev, c)) continue;
          let specs = t.targets || [];
          if (typeof specs === 'function') specs = specs(this, c);
          if (this.cfg.v >= 4 && specs.length && !this.targetsPossible(specs, pt.src, pt.controller, c)) continue;
          if (!(yield* this.chooseTargets(specs, c))) continue;
          const ifRes = t.ifRes || (t.intervening ? t.ifNow : null);
          const item = { kind: 'trigger', src: pt.src, controller: pt.controller, c, specs, run: t.run, ifRes, label: t.text || `${pt.src ? pt.src.name : 'Ability'} ability` };
          c.item = item; this.stack.push(item);
          this.wardChecks(c);
          this.touch();
          this.fxStack(item);
          this.say(`${pt.src ? pt.src.name : item.label} triggers.`, 'trigger');
        }
      }
    }
    *settle() {
      for (let i = 0; i < 40; i++) {
        const acted = yield* this.sba();
        if (this.pending.length) { yield* this.flushTriggers(); continue; }
        if (!acted) break;
      }
      this.checkOver();
    }
    canLose(pid) { return !this.bf.some(o => o.controller === pid && this.adef(o).cantLose); }
    checkOver() {
      const losers = [];
      for (const p of this.players) {
        if (p.out) continue;
        let why = null;
        if (p.life <= 0) why = 'life';
        else if (p.drewFromEmpty) why = 'library';
        else if (Object.values(p.cmdDmg).some(n => n >= 21)) why = 'commander';
        if (why && this.canLose(p.id) && !this.bf.some(o => o.controller !== p.id && this.adef(o).cantWin)) losers.push([p, why]);
        p.drewFromEmpty = false;
      }
      const REASON = { life: 'life total reached 0', library: 'drew from an empty library', commander: 'took 21 commander damage' };
      if (losers.length && this.multi) {
        const left = this.live().length - losers.length;
        if (left > 0) {
          // Everyone who loses at the same moment shares the same place.
          const place = left + 1, activeOut = losers.some(([p]) => p.id === this.active);
          for (const [p, why] of losers) this.eliminate(p.id, REASON[why], place);
          if (left === 1) {
            const w = this.live()[0];
            this.over = { winner: w.id, reason: REASON[losers[0][1]], turn: this.turnNo };
            this.say(`${w.name} wins: last player standing.`, 'over');
            throw new GameEnd();
          }
          // From cfg.v 4, the turn continues without an active player (CR 800.4j) instead of throwing out.
          if (activeOut && !(this.cfg.v >= 4)) throw new TurnEnd();
          return;
        }
      }
      if (losers.length) {
        const winner = losers.length >= this.live().length ? null : this.opp(losers[0][0].id);
        if (this.multi) for (const [p] of losers) p.place = 1;
        const reason = REASON[losers[0][1]];
        this.over = { winner, reason, turn: this.turnNo };
        this.say(winner === null ? 'The game is a draw.' : `${this.players[winner].name} wins: ${losers[0][0].name} ${reason}.`, 'over');
        throw new GameEnd();
      }
    }
    // A player leaving a multiplayer game takes everything they own with them (rule 800.4a). Cards they
    // controlled but someone else owns go back to their owners, and their spells and abilities vanish.
    eliminate(pid, reason, place) {
      const p = this.players[pid];
      p.out = { turn: this.turnNo, reason }; p.place = place;
      if (this.live().length === 1) this.live()[0].place = 1;
      const gone = o => o.owner === pid;
      for (const o of this.bf) if (!gone(o) && o.controller === pid) { o.controller = o.owner; if (this.cfg.v >= 4 && this.combat) this.removeFromCombat(o); }
      // "Until this leaves the battlefield" exiles end when it leaves the game with its owner (v4).
      if (this.cfg.v >= 4) for (const o of this.bf) if (gone(o) && o.linkExile && !this.adef(o).keepLink) this.pendingReturn(o);
      for (const o of this.objs.values()) if (gone(o)) o.zone = 'gone';
      this.bf = this.bf.filter(o => !gone(o));
      this.stack = this.stack.filter(s => s.controller !== pid && !(s.src && gone(s.src)));
      this.pending = this.pending.filter(t => t.controller !== pid);
      if (this.cfg.v >= 4 && this.delayedEnd) this.delayedEnd = this.delayedEnd.filter(d => d.pid !== pid);
      for (const q of this.players) for (const z of ['lib', 'hand', 'gy', 'exile', 'command']) q[z] = q[z].filter(o => !gone(o));
      for (const k in p.pool) p.pool[k] = 0;
      if (this.combat) {
        this.combat.attackers = this.combat.attackers.filter(e => this.obj(e.id).zone === 'bf' && e.defender !== pid);
        for (const e of this.combat.attackers) e.blockers = e.blockers.filter(b => this.obj(b).zone === 'bf');
      }
      if (this.monarch === pid) { this.monarch = null; const heir = pid === this.active || (this.cfg.v >= 4 && this.players[this.active].out) ? this.nextSeat(pid) : this.active; if (!(this.cfg.v >= 4 && this.players[heir].out)) this.becomeMonarch(heir); }
      this.say(`${p.name} is out of the game: ${reason}.`, 'over');
      this.fx('eliminated', { pid, place });
      this.touch();
    }
    *sba() {
      let acted = false;
      this.checkOver();
      const dying = [];
      for (const o of this.bf) {
        const v = this.v(o);
        if (v.types.has('Creature')) {
          if (v.t <= 0) dying.push([o, true]);
          else if ((o.damage >= v.t || o.dtDamage) && !v.kw.has('Indestructible')) dying.push([o, false]);
        }
      }
      if (dying.length) {
        acted = true;
        this.batch(() => { for (const [o, noReg] of dying) { if (o.zone !== 'bf') continue; this.die(o); } });
      }
      for (const o of this.bf.slice()) {
        const d = o.def;
        // From cfg.v 4: an "Enchant creature" Aura on a non-creature goes to the graveyard and Equipment
        // on a non-creature (an uncrewed Vehicle) becomes unattached (CR 704.5m, 704.5n).
        const v4 = this.cfg.v >= 4;
        if (d.subs && d.subs.includes('Aura')) {
          const t = this.attached(o);
          const wrong = v4 && t && /^Enchant creature$/m.test(d.text || '') && !this.isCreature(t);
          if (!t || wrong) { acted = true; this.say(`${o.name} falls off.`); this.move(o, 'gy'); }
        } else if (o.attachedTo && !this.attached(o)) { o.attachedTo = null; this.touch(); }
        else if (v4 && o.attachedTo && d.subs && d.subs.includes('Equipment') && !this.isCreature(this.attached(o))) { o.attachedTo = null; acted = true; this.say(`${o.name} becomes unattached.`); this.touch(); }
      }
      // Legend rule
      for (const p of this.players) {
        const seen = {};
        for (const o of this.bf) if (o.controller === p.id && this.v(o).supers.has('Legendary')) (seen[o.name] = seen[o.name] || []).push(o);
        for (const n in seen) if (seen[n].length > 1) {
          acted = true;
          const keep = yield* this.chooseObjs(p.id, seen[n], `Legend rule: keep one ${n}.`, 1, 1, { ai: 'best' });
          this.batch(() => { for (const o of seen[n]) if (o !== keep[0]) { this.say(`${o.name} goes to the graveyard (legend rule).`); this.move(o, 'gy', { wouldDie: true }); } });
        }
      }
      // Commanders that hit graveyard or exile may go to the command zone. From cfg.v 4 also hand and
      // library (CR 903.9b); a draw doesn't change zcc, so drawing a commander that stayed in the library asks nothing.
      for (const p of this.players) {
        const cmd = this.obj(p.commanderId);
        const toHandLib = this.cfg.v >= 4 && (this.cfg.v >= 5 || !p.physical) && !p.out && cmd && (cmd.zone === 'hand' || cmd.zone === 'lib');
        if (cmd && (cmd.zone === 'gy' || cmd.zone === 'exile' || toHandLib) && cmd._askedZcc !== cmd.zcc) {
          cmd._askedZcc = cmd.zcc; acted = true;
          const dest = this.cfg.v >= 5 && p.physical && cmd.zone === 'hand' ? (cmd._physDest || 'hand') : cmd.zone;
          const yes = yield* this.may(p.id, `Put ${cmd.name} into the command zone${dest === 'hand' ? ' instead of your hand' : dest === 'lib' ? ' instead of your library' : ''}?`, { ai: dest === 'hand' ? 'no' : 'yes', card: cmd.id });
          if (yes) {
            this.removeFromZone(cmd);
            if (this.cfg.v >= 5 && p.physical) {
              if (dest === 'lib') p.physLib = Math.max(0, p.physLib - 1);
              else if (dest === 'hand') p.physHand = Math.max(0, p.physHand - 1);
            }
            cmd.zone = 'command'; cmd.zcc++; p.command.push(cmd); this.touch(); this.say(`${cmd.name} returns to the command zone.`);
          }
        }
      }
      if (this.returnQueue && this.returnQueue.length) {
        acted = true;
        const q = this.returnQueue; this.returnQueue = [];
        for (const { c, pid, opts } of q) if (c.zone === 'exile' || c.zone === 'gy') yield* this.enterBF(c, pid, opts);
      }
      // Mazemind Tome and sagas that finished
      for (const o of this.bf.slice()) { const f = this.adef(o).stateCheck; if (f && f(this, o)) acted = true; }
      return acted;
    }

    // ---- legal actions ----
    legalActions(pid) {
      const acts = [];
      const p = this.players[pid];
      const sorc = this.active === pid && (this.phase === 'main1' || this.phase === 'main2') && this.stack.length === 0;
      const canLand = sorc && p.landsPlayed < this.landDrops(pid);
      const tryCard = (card, extra) => {
        const d = card.def;
        if (d.types.includes('Land')) {
          if (canLand && !extra.alt) acts.push({ type: 'land', id: card.id, label: `Play ${card.name}`, from: card.zone, ...extra });
          return;
        }
        if (d.castIf && !d.castIf(this, card, pid)) return;
        if (!this.canCastTiming(pid, card)) return;
        const sp = d.spell;
        const c = { ...extra };
        const cost = this.spellCost(pid, card, c);
        if (!this.canPay(pid, cost, this.payCtx(card))) return;
        if (sp && sp.targets && !this.targetsPossible(sp.targets, card, pid)) return;
        if (sp && sp.modes && !sp.modes.some(m => !m.targets || this.targetsPossible(m.targets, card, pid))) return;
        if (sp && sp.addCost && sp.addCost.can && !sp.addCost.can(this, card, pid, cost, this.payCtx(card))) return;
        if (sp && sp.addCost && sp.addCost.discard && (this.handSize(pid) - (card.zone === 'hand' ? 1 : 0)) < 1) return;
        acts.push({ type: 'cast', id: card.id, label: `Cast ${card.name}${extra.note ? ' ' + extra.note : ''}`, cost, from: card.zone, ...extra });
      };
      const physicalSeen = new Set();
      for (const card of p.hand) {
        if (p.physical) { if (physicalSeen.has(card.name)) continue; physicalSeen.add(card.name); if (p.physHand <= 0) break; }
        tryCard(card, {});
        const d = card.def;
        if (d.altCost && d.altCost.can(this, card, pid) && this.canCastTiming(pid, card)) {
          const altMana = this.cfg.v >= 4 ? this.spellCost(pid, card, { alt: d.altCost.mana }) : d.altCost.mana;
          if (this.canPay(pid, altMana, this.cfg.v >= 4 ? this.payCtx(card) : undefined)) acts.push({ type: 'cast', id: card.id, label: `Cast ${card.name} (alternate cost)`, alt: d.altCost.mana, altKey: true, from: 'hand' });
        }
        if (d.cycling && this.canPay(pid, d.cycling)) acts.push({ type: 'cycle', id: card.id, label: `Cycle ${card.name}`, cost: d.cycling, from: 'hand' });
        if (d.landcycling && this.canPay(pid, d.landcycling.cost)) acts.push({ type: 'cycle', id: card.id, label: `${d.landcycling.sub}cycle ${card.name}`, cost: d.landcycling.cost, land: d.landcycling.sub, from: 'hand' });
      }
      for (const card of p.command) tryCard(card, {});
      for (const card of p.exile) if (card.playBy && card.playBy.pid === pid && card.playBy.until >= this.turnNo) tryCard(card, { fromExile: true });
      for (const pl of this.players) for (const card of pl.exile) if (card.exileAlt && card.exileAlt.pid === pid && !card.def.types.includes('Land') && (!card.exileAlt.cond || card.exileAlt.cond(this))) tryCard(card, { fromExile: true, alt: card.exileAlt.cost, altExile: true, note: `(for ${costStr(card.exileAlt.cost)})` });
      for (const pl of this.players) for (const card of pl.exile) if (pl.id !== pid && card.playBy && card.playBy.pid === pid && card.playBy.until >= this.turnNo) tryCard(card, { fromExile: true });
      for (const card of p.gy) {
        const d = card.def;
        if (d.flashback) tryCard(card, { flashback: true, note: '(flashback)' });
        if (d.gyCast && d.gyCast(this, card, pid)) tryCard(card, { note: '(from graveyard)' });
        if (card.playBy && card.playBy.pid === pid && card.playBy.until >= this.turnNo) tryCard(card, { note: '(from graveyard)' });
        for (let i = 0; i < d.abilities.length; i++) { const ab = d.abilities[i]; if (ab.zone === 'gy' && this.abilityUsable(pid, card, ab)) acts.push({ type: 'ability', id: card.id, ab: i, label: ab.text || 'Activate', from: 'gy' }); }
      }
      // Top of library (Thundermane Dragon)
      const topCasters = this.mine(pid, o => this.adef(o).topCast);
      if (topCasters.length && !p.physical && p.lib[0]) {
        const top = p.lib[0];
        if (top.def.types.includes('Creature') && +(top.def.p || 0) >= 4 && topCasters.some(o => this.adef(o).topCast === true)) tryCard(top, { fromTop: true, note: '(top of library)', spellHasteTop: true });
        else if (topCasters.some(o => typeof this.adef(o).topCast === 'function' && this.adef(o).topCast(this, top, pid))) tryCard(top, { fromTop: true, note: '(top of library)' });
      }
      for (const o of this.bf) {
        if (o.controller !== pid) continue;
        const d = this.adef(o);
        d.abilities.forEach((ab, i) => { if (!ab.zone && this.abilityUsable(pid, o, ab)) acts.push({ type: 'ability', id: o.id, ab: i, label: `${ab.text || 'Activate'}`, name: o.name }); });
        const canEquip = this.cfg.v >= 5 ? this.creatures(pid).some(x => x !== this.attached(o)) : this.creatures(pid).length > 0;
        if (d.equip && sorc && this.canPay(pid, d.equip) && canEquip) acts.push({ type: 'equip', id: o.id, label: `Equip ${o.name} ${costStr(d.equip)}`, cost: d.equip });
        if (d.crew && !this.isCreature(o)) {
          let pw = 0; for (const x of this.creatures(pid)) if (!x.tapped && x !== o) pw += this.pow(x);
          if (pw >= d.crew) acts.push({ type: 'crew', id: o.id, label: `Crew ${o.name} (${d.crew})` });
        }
        if (this.manaSources(pid).some(s => s.o === o && !s.restricted && !s.improv)) acts.push({ type: 'float', id: o.id, label: `Tap ${o.name} for mana` });
      }
      return acts;
    }
    landDrops(pid) { let n = this.players[pid].extraDrops === this.turnNo ? 2 : 1; for (const o of this.bf) if (o.controller === pid && this.adef(o).extraLand) n++; return n; }
    targetsPossible(specs, card, pid, ctx) { const c = ctx || { controller: pid, src: card, t: [] }; return specs.every(s => (s.when && !s.when(this, c)) || s.opt || s.min === 0 || this.targetOptions(s, c).length > 0); }
    abCost(o, ab, pid) {
      let m = ab.mana ? parseCost(ab.mana) : parseCost('');
      if (ab.costFn) m = ab.costFn(this, o, pid);
      return m;
    }
    abilityUsable(pid, o, ab) {
      if (ab.cond && !ab.cond(this, o, pid)) return false;
      const sorc = this.active === pid && (this.phase === 'main1' || this.phase === 'main2') && this.stack.length === 0;
      if (ab.sorcery && !sorc) return false;
      if (ab.once && o.usedTurn === this.turnNo) return false;
      // Removing counters is part of the cost (Drake Hatcher): paid on activation, so it can't be stacked up.
      if (ab.removeCounters && (o.counters[ab.removeCounters.type] || 0) < ab.removeCounters.n) return false;
      if (ab.exhaust && o.exhausted) return false;
      if (ab.tap) { if (o.tapped) return false; if (this.isCreature(o) && o.sick && !this.has(o, 'Haste')) return false; }
      if (ab.sac === 'self' && o.zone !== 'bf') return false;
      const abCost = this.abCost(o, ab, pid), abCtx = { ability: ab, src: o, noExtraCost: false, waterbend: !!ab.waterbend };
      if (ab.sacFilter) {
        const list = this.mine(pid, x => ab.sacFilter(this, x, o)), n = ab.sacN || 1;
        if (this.cfg.v >= 4 ? !this.canPayWithChoice(pid, abCost, abCtx, list, n) : list.length < n) return false;
      }
      if (ab.discard && this.handSize(pid) < ab.discard) return false;
      if (ab.lifeCost && this.players[pid].life < ab.lifeCost(this, pid)) return false;
      if (ab.removeCounter && !(o.counters[ab.removeCounter] > 0)) return false;
      if (ab.tapN) {
        const list = this.mine(pid, x => !x.tapped && (x !== o || !ab.tap) && ab.tapN.f(this, x));
        if (this.cfg.v >= 4 ? !this.canPayWithChoice(pid, abCost, abCtx, list, ab.tapN.n) : list.length < ab.tapN.n) return false;
      }
      if (ab.returnFilter) {
        const list = this.mine(pid, x => ab.returnFilter(this, x));
        if (this.cfg.v >= 4 ? !this.canPayWithChoice(pid, abCost, abCtx, list, 1) : !list.length) return false;
      }
      if (!this.canPay(pid, abCost, abCtx)) return false;
      if (ab.targets && !this.targetsPossible(ab.targets, o, pid)) return false;
      return true;
    }
    *perform(pid, a) {
      const o = this.obj(a.id);
      switch (a.type) {
        case 'land': {
          const p = this.players[pid];
          p.landsPlayed++; this.say(`${p.name} plays ${o.name}.`, 'land');
          yield* this.enterBF(o, pid);
          return;
        }
        case 'cast': {
          const opt = {};
          if (a.flashback) opt.flashback = true;
          if (a.fromTop) { opt.fromTop = true; if (!(this.cfg.v >= 5) || a.spellHasteTop) opt.spellHaste = true; }
          if (a.altKey) { opt.alt = a.alt; opt.altExtra = o.def.altCost.extra; }
          if (a.altExile) opt.alt = a.alt;
          yield* this.cast(pid, o, opt);
          return;
        }
        case 'cycle': {
          if (!(yield* this.payPrompted(pid, a.cost))) return;
          this.say(`${this.players[pid].name} cycles ${o.name}.`); this.move(o, 'gy');
          if (a.land) { const f = x => x.def.subs.includes(a.land); yield* this.search(pid, f, `Search for a ${a.land} card.`); }
          else this.draw(pid);
          this.emit('cycled', { player: pid, card: o });
          return;
        }
        case 'ability': return yield* this.activate(pid, o, (o.zone === 'bf' ? this.adef(o) : o.def).abilities[a.ab]);
        case 'equip': {
          const list = this.creatures(pid).filter(x => (this.cfg.v >= 5 ? x !== this.attached(o) : x.id !== o.attachedTo));
          if (!list.length) return;
          const c = { src: o, controller: pid, t: [] };
          const specs = [{ text: `Equip ${o.name} to which creature?`, f: (g, x) => g.isCreature(x) && x.controller === pid, ai: 'equip' }];
          if (!(yield* this.chooseTargets(specs, c))) return;
          if (!(yield* this.payPrompted(pid, a.cost))) return;
          this.stack.push({ kind: 'ability', src: o, controller: pid, c, specs, label: `Equip ${o.name}`, run: function* (g, cc) { if (cc.t[0] && o.zone === 'bf') { g.attach(o, cc.t[0]); g.say(`${o.name} is attached to ${cc.t[0].name}.`); } } });
          this.fxStack(this.stack[this.stack.length - 1]);
          this.wardChecks(c); this.touch();
          return;
        }
        case 'crew': {
          const list = this.creatures(pid).filter(x => !x.tapped && x !== o);
          const need = o.def.crew;
          const sorted = list.slice().sort((x, y) => this.pow(y) - this.pow(x));
          const pick = yield* this.chooseObjs(pid, sorted, `Tap creatures with total power ${need} or more to crew ${o.name}.`, 1, sorted.length, { ai: 'crew', need, validPower: need });
          let pw = 0; pick.forEach(x => { pw += this.pow(x); });
          if (pw < need) { this.say('Not enough power to crew.'); return; }
          pick.forEach(x => this.tap(x));
          this.addTemp(o, { type: ['Creature'] });
          this.say(`${o.name} is crewed.`);
          return;
        }
        case 'float': this.float(pid, o); return;
      }
    }
    *activate(pid, o, ab) {
      const v4 = this.cfg.v >= 4;
      if (v4) {
        if (ab.exhaust && o.exhausted) return;
        if (ab.once && o.usedTurn === this.turnNo) return;
        if (ab.tap && (o.tapped || (this.isCreature(o) && o.sick && !this.has(o, 'Haste')))) return;
        if (ab.sac === 'self' && o.zone !== 'bf') return;
        if (ab.lifeCost && this.players[pid].life < ab.lifeCost(this, pid)) return;
        if (ab.discard && this.handSize(pid) < ab.discard) return;
        if (ab.removeCounter && !(o.counters[ab.removeCounter] > 0)) return;
        if (ab.removeCounters && (o.counters[ab.removeCounters.type] || 0) < ab.removeCounters.n) return;
      }
      const c = { src: o, controller: pid, t: [], x: 0, ab, lkiSrc: o.zone === 'bf' ? this.snapshot(o) : null };
      const abCtx = { ability: ab, src: o, waterbend: !!ab.waterbend };
      if (ab.xCost) {
        let max = 0; const base = this.abCost(o, ab, pid);
        while (max < 40 && this.canPay(pid, addCost(base, { g: max + 1 }), v4 ? abCtx : undefined)) max++;
        c.x = yield { kind: 'number', player: pid, prompt: `Choose X for ${o.name}.`, min: 0, max, ai: ab.aiX || 'max', card: o.id };
      }
      if (v4) c._deferTargeted = true;
      if (ab.targets && !(yield* this.chooseTargets(ab.targets, c))) return;
      const cost = addCost(this.abCost(o, ab, pid), { g: c.x });
      let tapPick = null, retPick = null, sacPick = null;
      if (v4) {
        // Choose permanent-based non-mana costs before paying mana so they can't double as mana sources.
        const exclude = [];
        if (ab.tapN) {
          const list = this.mine(pid, x => !x.tapped && (x !== o || !ab.tap) && ab.tapN.f(this, x));
          tapPick = yield* this.chooseCostObjs(pid, list, ab.tapN.n, cost, { ...abCtx, exclude }, ab.tapN.text || `Tap ${ab.tapN.n} permanents.`, { ai: 'tapCost' });
          if (!tapPick) return;
          exclude.push(...tapPick);
        }
        if (ab.returnFilter) {
          const list = this.mine(pid, x => !exclude.includes(x) && ab.returnFilter(this, x));
          retPick = yield* this.chooseCostObjs(pid, list, 1, cost, { ...abCtx, exclude }, 'Return an artifact you control to hand.', { ai: 'returnArtifact' });
          if (!retPick) return;
          exclude.push(...retPick);
        }
        if (ab.sacFilter) {
          const list = this.mine(pid, x => !exclude.includes(x) && ab.sacFilter(this, x, o)), n = ab.sacN || 1;
          sacPick = yield* this.chooseCostObjs(pid, list, n, cost, { ...abCtx, exclude }, `Sacrifice ${n > 1 ? n + ' permanents' : 'a permanent'} (${o.name}).`, { ai: ab.sacAi || 'sacrifice' });
          if (!sacPick) return;
          exclude.push(...sacPick);
        }
        const pctx = { ...abCtx, exclude };
        if (!this.canPay(pid, cost, pctx) || !(yield* this.payPrompted(pid, cost, pctx))) return;
      } else {
        if (!(yield* this.payPrompted(pid, cost, abCtx))) return;
      }
      if (ab.exhaust) o.exhausted = true;
      if (ab.tap) { o.tapped = true; this.touch(); this.fx('tap', { id: o.id }); this.emit('tapped', { obj: o }); }
      if (ab.lifeCost) this.lose(pid, ab.lifeCost(this, pid));
      if (ab.discard) { const d = yield* this.discard(pid, ab.discard); c.discarded = d; }
      if (ab.tapN) {
        const pick = v4 ? tapPick : yield* this.chooseObjs(pid, this.mine(pid, x => !x.tapped && ab.tapN.f(this, x)), ab.tapN.text || `Tap ${ab.tapN.n} permanents.`, ab.tapN.n, ab.tapN.n, { ai: 'tapCost' });
        pick.forEach(x => this.tap(x));
      }
      if (ab.removeCounter) this.removeCounter(o, ab.removeCounter);
      if (ab.addCounterCost) o.counters[ab.addCounterCost] = (o.counters[ab.addCounterCost] || 0) + 1;
      if (ab.returnFilter) {
        const pick = v4 ? retPick : yield* this.chooseObjs(pid, this.mine(pid, x => ab.returnFilter(this, x)), 'Return an artifact you control to hand.', 1, 1, { ai: 'returnArtifact' });
        pick.forEach(x => this.bounce(x)); c.returned = pick;
      }
      if (ab.sacFilter) {
        const list = this.mine(pid, x => ab.sacFilter(this, x, o));
        const n = ab.sacN || 1;
        const pick = v4 ? sacPick : yield* this.chooseObjs(pid, list, `Sacrifice ${n > 1 ? n + ' permanents' : 'a permanent'} (${o.name}).`, n, n, { ai: ab.sacAi || 'sacrifice' });
        c.sacrificed = pick.map(x => this.snapshot(x));
        this.batch(() => pick.forEach(x => this.sacrifice(x)));
      }
      if (ab.sac === 'self') { c.lkiSrc = this.snapshot(o); this.sacrifice(o); }
      if (ab.once) o.usedTurn = this.turnNo;
      if (ab.removeCounters) { o.counters[ab.removeCounters.type] -= ab.removeCounters.n; this.touch(); }
      if (ab.preRun) yield* ab.preRun(this, c);
      const item = { kind: 'ability', src: o, controller: pid, c, specs: ab.targets || [], run: ab.run, label: `${o.name}: ${ab.text || 'ability'}` };
      c.item = item; this.stack.push(item); this.touch();
      this.fxStack(item);
      this.say(`${this.players[pid].name} activates ${o.name}.`, 'ability');
      if (c._deferTargeted) { c._deferTargeted = false; this.emitTargeted(c); }
      this.wardChecks(c);
      this.emit('activated', { src: o, player: pid });
    }

    // ---- combat ----
    canAttack(o) {
      if (o.tapped || o.zone !== 'bf') return false;
      const v = this.v(o);
      const d = this.adef(o);
      if (!v.types.has('Creature') || (v.kw.has('Defender') && !(d.defenderOk && d.defenderOk(this, o))) || v.kw.has('CantAttack')) return false;
      if (o.sick && !v.kw.has('Haste')) return false;
      if (d.attackIf && !d.attackIf(this, o)) return false;
      return true;
    }
    canBlock(b, a) {
      const vb = this.v(b), va = this.v(a);
      if (b.tapped || !vb.types.has('Creature') || vb.kw.has('CantBlock')) return false;
      const db = this.adef(b); if (db.attackIf && !db.attackIf(this, b)) return false;
      if (va.kw.has('Unblockable')) return false;
      if (va.kw.has('Flying') && !vb.kw.has('Flying') && !vb.kw.has('Reach')) return false;
      if (va.kw.has('BlockPow3') && vb.p <= 2) return false;
      if ((vb.kw.has('SpiritOnly') && !va.subs.has('Spirit')) || (va.kw.has('SpiritOnly') && !vb.subs.has('Spirit'))) return false;
      return true;
    }
    // Propaganda-style taxes belong to the defending player: only creatures attacking them pay.
    attackTax(pid, def) {
      let per = 0;
      for (const o of this.bf) {
        if (o.controller === pid || (def !== undefined && o.controller !== def)) continue;
        const d = this.adef(o);
        if (d.attackTaxPer) { const t = d.attackTaxPer(this, o); if (t) per += t; }
      }
      return per;
    }
    removeFromCombat(o) { if (!this.combat) return; this.combat.attackers = this.combat.attackers.filter(a => a.id !== o.id); for (const a of this.combat.attackers) { const i = a.blockers.indexOf(o.id); if (i >= 0) a.blockers.splice(i, 1); } }
    attacking(o) { return !!(this.combat && this.combat.attackers.find(a => a.id === o.id)); }
    attackEntry(o) { return this.combat && this.combat.attackers.find(a => a.id === o.id); }
    blocking(o) { return !!(this.combat && this.combat.attackers.some(a => a.blockers.includes(o.id))); }
    *combatPhase() {
      const pid = this.active, opp = this.opp(pid), defenders = this.opps(pid);
      this.combat = { attackers: [] };
      this.setPhase('begincombat');
      this.emit('beginCombat', { player: pid });
      yield* this.priority();
      this.setPhase('attackers');
      const options = this.cfg.v >= 4 && this.players[pid].out ? [] : this.creatures(pid).filter(o => this.canAttack(o));
      if (options.length) {
        // taxBy: what each attacker pays, by the player it attacks. tax is that for the default defender.
        const taxBy = Object.fromEntries(defenders.map(d => [d, this.attackTax(pid, d)]));
        // Attack requirements never require paying a cost, even when mana is available (CR 508.1d).
        const must = options.filter(o => this.has(o, 'MustAttack') && defenders.some(d => taxBy[d] === 0));
        const tax = taxBy[opp] || 0, anyTax = defenders.some(d => taxBy[d] > 0);
        const defIn = x => (Array.isArray(x) && defenders.includes(x[1]) ? x[1] : opp);
        const costOf = list => list.reduce((n, x) => n + (taxBy[defIn(x)] || 0), 0);
        const mana = this.availableMana(pid);
        const mustIds = must.map(o => o.id);
        const check = this.cfg.v >= 5
          ? list => (!costOf(list) || this.canPay(pid, { ...parseCost(''), g: costOf(list) })) && mustIds.every(id => list.some(x => (Array.isArray(x) ? x[0] : x) === id))
          : list => !costOf(list) || this.canPay(pid, { ...parseCost(''), g: costOf(list) });
        // With several opponents the answer may pair each attacker with the player it attacks: [id, pid].
        // A bare id attacks the default defender, the next opponent in turn order.
        const ans = yield { kind: 'attackers', player: pid, options: options.map(o => o.id), must: mustIds, tax, taxBy, mana, defenders, defender: opp, check };
        const defOf = {};
        let ids = [];
        for (const x of ans || []) {
          const id = Array.isArray(x) ? x[0] : x;
          if (!options.some(o => o.id === id) || ids.includes(id)) continue;
          ids.push(id); defOf[id] = defIn(x);
        }
        if (anyTax) {
          const cost = () => ids.reduce((n, id) => n + taxBy[defOf[id]], 0);
          while (ids.length && !this.canPay(pid, { ...parseCost(''), g: cost() })) {
            let k = ids.length - 1;
            if (this.cfg.v >= 5) while (k >= 0 && !(taxBy[defOf[ids[k]]] > 0)) k--;
            if (k < 0) break;
            ids.splice(k, 1);
          }
          if (cost()) this.pay(pid, { ...parseCost(''), g: cost() });
        }
        if (this.cfg.v >= 5) {
          const freeDef = defenders.find(d => taxBy[d] === 0);
          if (freeDef !== undefined) for (const m of must) if (!ids.includes(m.id)) { ids.push(m.id); defOf[m.id] = freeDef; }
        } else if (!anyTax) {
          for (const m of must) if (!ids.includes(m.id)) { ids.push(m.id); defOf[m.id] = opp; }
        }
        for (const id of ids) {
          const o = this.obj(id);
          if (!this.has(o, 'Vigilance')) { o.tapped = true; this.fx('tap', { id: o.id }); this.emit('tapped', { obj: o }); }
          this.combat.attackers.push({ id, blockers: [], blocked: false, defender: defOf[id] });
        }
        this.touch();
        this.combat.declared = ids.slice();
        if (ids.length) {
          this.players[pid].attackedWith = ids.length;
          if (this.multi) for (const d of defenders) { const at = ids.filter(i => defOf[i] === d); if (at.length) this.say(`${this.players[pid].name} attacks ${this.players[d].name} with ${at.map(i => this.obj(i).name).join(', ')}.`, 'attack'); }
          else this.say(`${this.players[pid].name} attacks with ${ids.map(i => this.obj(i).name).join(', ')}.`, 'attack');
          this.fx('attack', { ids, defenders: defOf });
          for (const id of ids) this.emit('attack', { obj: this.obj(id), player: pid, defender: defOf[id], attackers: ids, alone: ids.length === 1 });
          this.emit('attackAll', { player: pid, defender: opp, defenders: defOf, attackers: ids });
        }
      }
      yield* this.priority();
      if (!this.combat.attackers.length) { yield* this.endCombat(); return; }
      this.setPhase('blockers');
      // Each attacked player declares blocks for the creatures attacking them, in turn order.
      for (const d of defenders) {
        const atks = this.combat.attackers.filter(e => e.defender === d).map(e => this.obj(e.id));
        if (!atks.length || this.players[d].out) continue;
        const blockers = this.creatures(d).filter(b => !b.tapped && !this.blocking(b) && atks.some(a => this.canBlock(b, a)));
        if (!blockers.length) continue;
        const blockTax = this.cfg.v >= 4
          ? this.bf.filter(o => this.adef(o).blockTaxWhileAttacking && this.attacking(o)).length
          : (this.bf.some(o => this.adef(o).blockTaxWhileAttacking && this.attacking(o)) ? 1 : 0);
        const legal = {}; for (const b of blockers) legal[b.id] = atks.filter(a => this.canBlock(b, a)).map(a => a.id);
        const lures = atks.filter(a => this.adef(a).lure);
        const check = this.cfg.v >= 4
          ? pairs => this.blocksLegal(d, atks, blockers, blockTax, lures, pairs)
          : pairs => this.validateBlocks(pairs).length === pairs.length && (!blockTax || !pairs.length || this.canPay(d, { ...parseCost(''), g: new Set(pairs.map(x => x[0])).size }));
        const ans = yield { kind: 'blocks', player: d, attackers: atks.map(a => a.id), blockers: blockers.map(b => b.id), blockTax, legal, check };
        let pairs = (ans || []).filter(x => Array.isArray(x) && blockers.some(o => o.id === x[0]) && atks.some(o => o.id === x[1]) && this.canBlock(this.obj(x[0]), this.obj(x[1])));
        pairs = this.validateBlocks(pairs);
        if (this.cfg.v >= 4) {
          // CR 509.1b-d: validate the declaration as a whole; never auto-assign lure blockers or spend optional mana.
          if (lures.length && !this.lureOk(pairs, blockers, lures, blockTax)) pairs = [];
          if (blockTax && pairs.length) { const cost = { ...parseCost(''), g: pairs.length * blockTax }; if (this.canPay(d, cost)) this.pay(d, cost); else pairs = []; }
        } else {
          // "All creatures able to block this creature do so" (Prized Unicorn): free creatures are added as blockers.
          if (lures.length) for (const b of blockers) { if (pairs.some(x => x[0] === b.id)) continue; const a = lures.find(x => this.canBlock(b, x)); if (a) pairs.push([b.id, a.id]); }
          if (blockTax && pairs.length) { const uniq = new Set(pairs.map(x => x[0])).size; if (this.canPay(d, { ...parseCost(''), g: uniq })) this.pay(d, { ...parseCost(''), g: uniq }); else pairs = []; }
        }
        for (const [b, a] of pairs) { const e = this.attackEntry(this.obj(a)); if (e && !e.blockers.includes(b)) { e.blockers.push(b); e.blocked = true; } }
        if (pairs.length) {
          this.say(`${this.players[d].name} blocks: ${pairs.map(([b, a]) => `${this.obj(b).name} → ${this.obj(a).name}`).join(', ')}.`, 'block');
          for (const [b, a] of pairs) this.emit('block', { obj: this.obj(b), attacker: this.obj(a), player: d });
        }
        this.touch();
      }
      yield* this.priority();
      if (this.combat.attackers.length) {
        this.setPhase('damage');
        const anyFS = () => this.combat.attackers.some(e => { const a = this.obj(a0(e)); return this.has(a, 'First strike') || this.has(a, 'Double strike') || e.blockers.some(b => this.has(this.obj(b), 'First strike') || this.has(this.obj(b), 'Double strike')); });
        const a0 = e => e.id;
        if (anyFS()) { yield* this.splitDamage(true); this.dealCombat(true); yield* this.priority(); }
        if (this.combat.attackers.length) { yield* this.splitDamage(false); this.dealCombat(false); yield* this.priority(); }
      }
      yield* this.endCombat();
    }
    noGangBlocks(atk) { return this.pow(atk) >= 4 && this.bf.some(o => o.controller === atk.controller && this.adef(o).noGangBlocks); }
    // Optimal legal assignment of blockers in pool onto lures (respects canBlock, Menace and Challenger Troll).
    bestLureBlocks(pool, lures) {
      if (!pool.length || !lures.length) return [];
      const U = [], G = [], M = [];
      for (const a of lures) {
        const men = this.has(a, 'Menace'), ng = this.noGangBlocks(a);
        if (men && ng) continue;
        if (ng) G.push(a);
        else if (men) { if (pool.filter(b => this.canBlock(b, a)).length >= 2) M.push(a); }
        else U.push(a);
      }
      if (!U.length && !G.length && !M.length) return [];
      const match = (L, R, adj) => {
        const mr = new Array(R).fill(-1); let n = 0;
        const dfs = (u, seen) => {
          for (const v of adj[u]) {
            if (seen[v]) continue;
            seen[v] = 1;
            if (mr[v] < 0 || dfs(mr[v], seen)) { mr[v] = u; return true; }
          }
          return false;
        };
        for (let u = 0; u < L; u++) if (dfs(u, new Uint8Array(R))) n++;
        return { n, mr };
      };
      const lim = M.length <= 12 ? (1 << M.length) : 1;
      let best = -1, bestPairs = [];
      for (let mask = 0; mask < lim; mask++) {
        const mAct = []; for (let i = 0; i < M.length; i++) if ((mask >> i) & 1) mAct.push(M[i]);
        const free = [...U, ...mAct], pFree = [], pG = [];
        for (const b of pool) (free.some(a => this.canBlock(b, a)) ? pFree : pG).push(b);
        let resM = null;
        if (mAct.length) {
          if (pFree.length < 2 * mAct.length) continue;
          const adj = [];
          for (const a of mAct) {
            const row = []; for (let j = 0; j < pFree.length; j++) if (this.canBlock(pFree[j], a)) row.push(j);
            adj.push(row, row);
          }
          resM = match(2 * mAct.length, pFree.length, adj);
          if (resM.n < 2 * mAct.length) continue;
        }
        let resG = null;
        if (G.length && pG.length) {
          const adjG = pG.map(b => { const row = []; for (let j = 0; j < G.length; j++) if (this.canBlock(b, G[j])) row.push(j); return row; });
          resG = match(pG.length, G.length, adjG);
        }
        const total = pFree.length + (resG ? resG.n : 0);
        if (total > best) {
          best = total; bestPairs = [];
          for (let j = 0; j < pFree.length; j++) {
            const a = resM && resM.mr[j] >= 0 ? mAct[resM.mr[j] >> 1] : free.find(x => this.canBlock(pFree[j], x));
            bestPairs.push([pFree[j].id, a.id]);
          }
          if (resG) for (let j = 0; j < G.length; j++) if (resG.mr[j] >= 0) bestPairs.push([pG[resG.mr[j]].id, G[j].id]);
        }
      }
      return bestPairs;
    }
    lureOk(pairs, blockers, lures, blockTax) {
      if (!lures.length) return true;
      // CR 509.1c: never force paying a block cost, so only paid blockers count toward requirements under blockTax.
      const pool = blockTax ? pairs.map(([b]) => this.obj(b)) : blockers;
      const need = this.bestLureBlocks(pool, lures).length;
      const lureIds = new Set(lures.map(a => a.id));
      let have = 0; for (const [, a] of pairs) if (lureIds.has(a)) have++;
      return have >= need;
    }
    blocksLegal(d, atks, blockers, blockTax, lures, pairs) {
      if (!Array.isArray(pairs)) return false;
      const bIds = new Set(blockers.map(x => x.id)), aIds = new Set(atks.map(x => x.id)), seen = new Set();
      for (const x of pairs) {
        if (!Array.isArray(x) || x.length < 2) return false;
        const [b, a] = x;
        if (!bIds.has(b) || !aIds.has(a) || seen.has(b) || !this.canBlock(this.obj(b), this.obj(a))) return false;
        seen.add(b);
      }
      if (this.validateBlocks(pairs).length !== pairs.length) return false;
      if (blockTax && pairs.length && !this.canPay(d, { ...parseCost(''), g: pairs.length * blockTax })) return false;
      return this.lureOk(pairs, blockers, lures, blockTax);
    }
    validateBlocks(pairs) {
      // Menace needs two blockers; Challenger Troll stops gang blocks.
      const by = {};
      for (const [b, a] of pairs) (by[a] = by[a] || []).push(b);
      const used = new Set(); const out = [];
      for (const a in by) {
        const atk = this.obj(+a);
        let list = this.cfg.v >= 4 ? [...new Set(by[a])].filter(b => !used.has(b)) : by[a].filter(b => !used.has(b));
        if (this.cfg.v >= 4) {
          if ((this.has(atk, 'Menace') && list.length < 2) || (this.noGangBlocks(atk) && list.length > 1)) list = [];
        } else {
          if (this.has(atk, 'Menace') && list.length < 2) list = [];
          if (this.pow(atk) >= 4 && this.bf.some(o => o.controller === atk.controller && this.adef(o).noGangBlocks)) list = list.slice(0, 1);
        }
        list.forEach(b => { used.add(b); out.push([b, +a]); });
      }
      return out;
    }
    dealsIn(o, firstStep) { const first = this.has(o, 'First strike') || this.has(o, 'Double strike'); return firstStep ? first : (!this.combatFSdone(o) || this.has(o, 'Double strike')); }
    // A person attacking into two or more blockers chooses how its damage is split (rule 510.1c).
    // With trample, whatever is left after every blocker has lethal damage can go to the player.
    // Games saved before this (cfg.v < 3) keep the automatic split so they replay the same.
    *splitDamage(firstStep) {
      for (const e of this.combat.attackers) {
        e.split = null;
        const a = this.obj(e.id), pid = a.controller;
        if (!(this.cfg.v >= 3) || this.players[pid].kind !== 'human' || !e.blocked || !this.dealsIn(a, firstStep)) continue;
        const blockers = e.blockers.map(id => this.obj(id)).filter(b => b.zone === 'bf'), pwr = this.pow(a);
        if (blockers.length < 2 || pwr <= 0) continue;
        const dt = this.has(a, 'Deathtouch'), tr = this.has(a, 'Trample'), lethalOf = b => (dt ? 1 : Math.max(1, this.tou(b) - b.damage));
        let left = pwr; const split = [];
        for (let i = 0; i < blockers.length && left > 0; i++) {
          const b = blockers[i], last = i === blockers.length - 1;
          if (last && !tr) { split.push([b.id, left]); left = 0; break; }
          const n = yield { kind: 'number', player: pid, prompt: `${a.name} has ${left} damage left to assign. How much goes to ${b.name}? ${lethalOf(b)} is lethal${tr && last ? '; the rest tramples over to the player' : ''}.`, min: 0, max: left, ai: 'lethal', obj: b.id };
          const k = Math.max(0, Math.min(left, Math.floor(+n) || 0)); split.push([b.id, k]); left -= k;
        }
        // Trample damage reaches the player only once every blocker has lethal damage; otherwise it stays on the last blocker.
        if (left > 0) { if (tr && split.every(([id, k]) => k >= lethalOf(this.obj(id)))) split.push(['player', left]); else split[split.length - 1][1] += left; }
        e.split = split;
        this.say(`${this.players[pid].name} assigns ${a.name}'s damage: ${split.map(([id, k]) => `${k} to ${id === 'player' ? this.players[e.defender ?? this.opp(pid)].name : this.obj(id).name}`).join(', ')}.`);
      }
    }
    dealCombat(firstStep) {
      const events = [];
      const isFirst = o => this.has(o, 'First strike') || this.has(o, 'Double strike');
      const shouldDeal = o => this.dealsIn(o, firstStep);
      this.batch(() => {
        const plans = [];
        for (const e of this.combat.attackers) {
          const a = this.obj(e.id); const pwr = this.pow(a);
          const def = this.players[e.defender ?? this.opp(this.active)];
          if (shouldDeal(a) && pwr > 0) {
            if (!e.blocked) plans.push([a, def, pwr]);
            else {
              const blockers = e.blockers.map(id => this.obj(id)).filter(b => b.zone === 'bf');
              if (!blockers.length) { if (this.has(a, 'Trample')) plans.push([a, def, pwr]); }
              else if (e.split) { for (const [id, k] of e.split) if (k > 0) plans.push([a, id === 'player' ? def : this.obj(id), k]); }
              else {
                let left = pwr;
                const dt = this.has(a, 'Deathtouch');
                blockers.sort((x, y) => (this.tou(x) - x.damage) - (this.tou(y) - y.damage));
                blockers.forEach((b, i) => {
                  const lethal = dt ? 1 : Math.max(1, this.tou(b) - b.damage);
                  const last = i === blockers.length - 1;
                  const give = last && !this.has(a, 'Trample') ? left : Math.min(lethal, left);
                  if (give > 0) { plans.push([a, b, give]); left -= give; }
                });
                if (left > 0 && this.has(a, 'Trample')) plans.push([a, def, left]);
              }
            }
          }
          for (const id of e.blockers) { const b = this.obj(id); if (b.zone === 'bf' && shouldDeal(b) && this.pow(b) > 0) plans.push([b, a, this.pow(b)]); }
        }
        for (const [s, t, n] of plans) { this.dmg(s, t, n, { combat: true }); }
      });
      if (firstStep) this.combat.fsDone = new Set(this.bf.filter(isFirst).map(o => o.id));
    }
    combatFSdone(o) { return this.combat.fsDone && this.combat.fsDone.has(o.id); }
    *endCombat() {
      this.setPhase('endcombat');
      yield* this.priority();
      if (this.combat && this.combat.myriad) for (const id of this.combat.myriad) { const t = this.obj(id); if (t.zone === 'bf') this.exile(t); }
      this.combat = null; this.touch();
      if (this.extraCombats > 0) { this.extraCombats--; yield* this.combatPhase(); }
    }

    // ---- turns ----
    *priority() {
      let passes = 0; let p = this.active;
      for (; ;) {
        yield* this.settle();
        if (this.over) return;
        if (this.players[p].out) { p = this.nextSeat(p); continue; }
        const acts = this.legalActions(p);
        const real = acts.filter(a => a.type !== 'float');
        const seat = this.players[p];
        let ans = -1;
        // Watch games are never saved, and stopping here lets the table show each pass.
        const dec = { kind: 'priority', player: p, actions: acts, step: this.phase };
        if (real.length || seat.kind !== 'ai' || this.cfg.mode === 'watch') ans = yield dec;
        if (ans === -1 || ans === null || ans === undefined) {
          if (!(this.cfg.v >= 4 && seat.out)) passes++;
          if (passes >= this.live().length) {
            if (this.stack.length) { yield* this.resolveTop(); passes = 0; p = this.active; yield* this.settle(); continue; }
            this.emptyPools();
            return;
          }
          p = this.nextSeat(p); continue;
        }
        const a = (this.cfg.v >= 4 ? dec.actions : acts)[ans];
        if (!a) { if (this.cfg.v >= 4) throw new Error(`priority answer ${ans} matches no action`); continue; }
        yield* this.perform(p, a);
        passes = a.type === 'float' ? passes : 0;
      }
    }
    emptyPools() {
      for (const p of this.players) {
        const keepRed = this.bf.some(o => o.controller === p.id && this.adef(o).keepRed);
        const fire = this.combat && this.phase !== 'endcombat' && this.phase !== 'cleanup' ? p.keepR || 0 : 0;
        if (!fire) p.keepR = 0;
        for (const k in p.pool) if (!(keepRed && k === 'R')) p.pool[k] = k === 'R' ? Math.min(p.pool.R, fire) : 0;
      }
    }
    *mulligans() {
      for (const p of this.players) {
        if (p.physical) { p.physHand = 7; p.physLib = p.libTotal - 7; this.tell(p.id, 'Shuffle your deck and draw 7 cards.'); continue; }
        this.shuffle(p.lib); this.fx('shuffle', { pid: p.id });
        this.draw(p.id, 7);
      }
      this.players.forEach(p => { p.drewThisTurn = 0; });
      if (this.cfg.v >= 4) {
        // London mulligan (CR 103.5) with free first mulligan: rounds in turn order, full 7 shown before keep, bottom only after keeping.
        const order = this.apnap(), mulls = this.players.map(() => 0), kept = this.players.map(() => false);
        while (order.some(i => !kept[i] && !this.players[i].out)) {
          const toMull = [];
          for (const i of order) {
            const p = this.players[i];
            if (kept[i] || p.out) continue;
            if (p.physical) {
              const a = yield { kind: 'choose', player: i, prompt: 'Mulligan your real cards until you are happy: reshuffle and draw 7, the first mulligan is free, then bottom one card for each later mulligan. How many cards did you keep?', options: [7, 6, 5, 4, 3, 2, 1, 0].map(n => ({ label: `${n} card${n === 1 ? '' : 's'}` })), min: 1, max: 1, confirm: true, ai: 'first' };
              const bottom = (a && a[0]) || 0; p.physHand = 7 - bottom; p.physLib = p.libTotal - 7 + bottom; this.touch(); kept[i] = true; continue;
            }
            const bottom = Math.max(0, mulls[i] - 1);
            const keep = bottom >= p.hand.length ? true : yield { kind: 'mulligan', player: i, hand: p.hand.map(c => c.id), mulls: mulls[i] };
            if (p.out) { kept[i] = true; continue; }
            if (keep) {
              kept[i] = true;
              if (bottom >= p.hand.length) {
                for (const c of p.hand.slice()) { c.zone = 'lib'; p.lib.push(c); }
                p.hand.length = 0; this.touch();
                this.say(`${p.name} keeps 0 cards.`);
              } else if (bottom) {
                const pick = yield* this.pickCards(i, p.hand, `Put ${bottom} card${bottom > 1 ? 's' : ''} on the bottom of your library.`, bottom, bottom, { ai: 'discard' });
                for (const c of pick) { p.hand.splice(p.hand.indexOf(c), 1); c.zone = 'lib'; p.lib.push(c); }
                this.touch();
              }
            } else toMull.push(i);
          }
          for (const i of toMull) {
            const p = this.players[i];
            if (p.out) { kept[i] = true; continue; }
            mulls[i]++;
            for (const c of p.hand.slice()) { c.zone = 'lib'; p.lib.push(c); }
            p.hand.length = 0;
            this.shuffle(p.lib); this.fx('shuffle', { pid: p.id });
            this.say(`${p.name} takes a mulligan.`);
            if (mulls[i] - 1 >= 7) { kept[i] = true; this.touch(); this.say(`${p.name} keeps 0 cards.`); continue; }
            this.draw(i, 7);
          }
        }
        this.players.forEach(p => { p.drewThisTurn = 0; if (this.cfg.v >= 5) p.stats.drawn = 0; });
        return;
      }
      for (const i of this.apnap()) {
        const p = this.players[i];
        if (p.physical) {
          const a = yield { kind: 'choose', player: i, prompt: 'Mulligan your real cards until you are happy: reshuffle and draw 7, the first mulligan is free, then bottom one card for each later mulligan. How many cards did you keep?', options: [7, 6, 5, 4].map(n => ({ label: `${n} cards` })), min: 1, max: 1, confirm: true, ai: 'first' };
          const bottom = (a && a[0]) || 0; p.physHand = 7 - bottom; p.physLib = p.libTotal - 7 + bottom; this.touch(); continue;
        }
        let mulls = 0;
        for (; ;) {
          const keep = yield { kind: 'mulligan', player: i, hand: p.hand.map(c => c.id), mulls };
          if (keep || mulls >= 6) break;
          mulls++;
          for (const c of p.hand.slice()) { c.zone = 'lib'; p.lib.push(c); }
          p.hand.length = 0;
          this.shuffle(p.lib); this.fx('shuffle', { pid: p.id });
          this.draw(i, 7);
          this.say(`${p.name} takes a mulligan.`);
          const bottom = Math.max(0, mulls - 1);
          if (bottom) {
            const pick = yield* this.pickCards(i, p.hand, `Put ${bottom} card${bottom > 1 ? 's' : ''} on the bottom of your library.`, bottom, bottom, { ai: 'discard' });
            for (const c of pick) { p.hand.splice(p.hand.indexOf(c), 1); c.zone = 'lib'; p.lib.push(c); }
          }
        }
        p.drewThisTurn = 0;
      }
    }
    *turn() {
      const pid = this.active, p = this.players[pid];
      this.turnNo++; p.turnsTaken++;
      for (const q of this.players) { q.drewThisTurn = 0; q.gainedThisTurn = 0; q.dmgTakenThisTurn = 0; q.nonlandEntered = 0; q.spellsThisTurn = 0; q.attackedWith = 0; }
      p.landsPlayed = 0; this.preventCombat = null; this.extraCombats = 0;
      this.say(`── Turn ${this.turnNo}: ${p.name} ──`, 'turn');
      this.fx('turn', { turn: this.turnNo, pid });
      this.setPhase('untap');
      for (const o of this.bf) {
        if (o.controller !== pid) continue;
        o.sick = false;
        const stay = this.bf.some(s => this.adef(s).keepTapped && this.adef(s).keepTapped(this, s, o));
        if (o.counters.stun > 0 && o.tapped && !(this.cfg.v >= 4 && stay)) { o.counters.stun--; continue; }
        if (!stay && o.tapped) { o.tapped = false; this.fx('untap', { id: o.id }); this.emit('untapped', { obj: o }); }
      }
      this.touch();
      this.setPhase('upkeep');
      this.emit('upkeep', { player: pid });
      yield* this.priority();
      this.setPhase('draw');
      if (!(this.cfg.v >= 4 && p.out) && (!(this.turnNo === 1) || (this.cfg.v >= 4 && this.players.length > 2))) this.draw(pid);
      this.emit('drawStep', { player: pid });
      yield* this.priority();
      this.setPhase('main1');
      if (!(this.cfg.v >= 4 && p.out)) this.sagaAdvance(pid);
      this.emit('main1', { player: pid });
      yield* this.priority();
      yield* this.combatPhase();
      this.setPhase('main2');
      yield* this.priority();
      this.setPhase('end');
      if (!(this.cfg.v >= 4 && p.out)) {
        if (this.monarch === pid) {
          if (this.cfg.v >= 4) this.pending.push({ trig: { text: 'Monarch: draw a card', *run(g, c) { if (!g.players[c.controller].out) { g.say(`${g.players[c.controller].name} draws as the monarch.`); g.draw(c.controller); } } }, src: null, ev: {}, controller: pid });
          else { this.say(`${p.name} draws as the monarch.`); this.draw(pid); }
        }
        for (const d of (this.delayedEnd || []).filter(x => x.pid === pid && x.afterTurn < this.turnNo)) {
          this.delayedEnd.splice(this.delayedEnd.indexOf(d), 1);
          this.stack.push({ kind: 'trigger', src: p.commanderId ? this.obj(p.commanderId) : null, controller: pid, label: d.label, c: { controller: pid, t: [] }, specs: [], run: d.run });
          this.fxStack(this.stack[this.stack.length - 1]);
        }
      }
      this.emit('endStep', { player: pid });
      yield* this.priority();
      this.setPhase('cleanup');
      if (!(this.cfg.v >= 4 && p.out)) {
        const max = this.bf.some(o => o.controller === pid && this.adef(o).noMaxHand) ? 99 : 7;
        const over = this.handSize(pid) - max;
        if (over > 0) yield* this.discard(pid, over, `Discard down to ${max} cards.`);
      }
      for (const o of this.bf) { o.damage = 0; o.dtDamage = false; }
      this.temps = this.temps.filter(t => t.until !== 'eot');
      for (const o of this.bf.slice()) if (o.copyTemp) { o.copyDef = null; o.copyTemp = false; }
      this.preventCombat = null;
      this.emptyPools();
      this.touch();
      yield* this.settle();
      for (let guard = 0; this.cfg.v >= 4 && this.stack.length && !this.over && guard < 20; guard++) {
        yield* this.priority();
        if (this.over) return;
        for (const o of this.bf) { o.damage = 0; o.dtDamage = false; }
        this.temps = this.temps.filter(t => t.until !== 'eot');
        this.emptyPools(); this.touch();
        yield* this.settle();
      }
      this.active = this.nextSeat(pid);
    }
    // The active player left mid-turn: clear what belonged to the turn and move on.
    endTurnEarly(pid) {
      this.combat = null; this.extraCombats = 0; this.preventCombat = null;
      for (const o of this.bf) { o.damage = 0; o.dtDamage = false; }
      this.temps = this.temps.filter(t => t.until !== 'eot');
      for (const o of this.bf.slice()) if (o.copyTemp) { o.copyDef = null; o.copyTemp = false; }
      this.emptyPools();
      this.say(`The rest of ${this.players[pid].name}'s turn is skipped.`);
      this.active = this.nextSeat(pid); this.touch();
    }
    sagaAdvance(pid) {
      for (const o of this.bf) if (o.controller === pid && o.def.subs && o.def.subs.includes('Saga')) {
        o.counters.lore = (o.counters.lore || 0) + 1; this.touch();
        this.emit('lore', { obj: o, n: o.counters.lore });
      }
    }
    *main() {
      try {
        const n = this.players.length;
        this.active = this.cfg.first !== undefined ? this.cfg.first : (n === 2 ? (this.rand() < 0.5 ? 0 : 1) : Math.floor(this.rand() * n));
        this.firstPlayer = this.active;
        this.say(`${this.players[this.active].name} ${this.players[this.active].name === 'You' ? 'go' : 'goes'} first.`);
        if (!this.cfg.lab) yield* this.mulligans();
        for (; ;) {
          const pid = this.active;
          try { yield* this.turn(); } catch (e) { if (!(e instanceof TurnEnd)) throw e; this.endTurnEarly(pid); }
          if (this.turnNo >= (this.cfg.maxTurns || 500)) { this.over = { winner: null, reason: 'turn limit', turn: this.turnNo }; return; }
        }
      } catch (e) {
        if (!(e instanceof GameEnd)) throw e;
      }
    }
  }

  root.MTG = { Game, parseCost, costStr, parseOracle, getDef, COLORS, COLOR_NAME, PHASES, addCost, DEFS };
})(globalThis);
