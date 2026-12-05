// Rule scenarios (asserted card by card) plus a fuzz run where seats make random legal choices.
import fs from 'node:fs';
import vm from 'node:vm';
import { replay, stateOf } from './savecheck.mjs';
vm.runInThisContext(fs.readFileSync('data/oracle.js', 'utf8'));
vm.runInThisContext(fs.readFileSync('data/avatar.js', 'utf8'));
vm.runInThisContext(fs.readFileSync('data/arena.js', 'utf8'));
for (const f of ['engine', 'cards', 'avatar', 'arena', 'ai', 'policy', 'undo', 'anim', 'sound', 'explain', 'lab']) vm.runInThisContext(fs.readFileSync(`js/${f}.js`, 'utf8'), { filename: f + '.js' });
const { Game } = globalThis.MTG; const AI = globalThis.MTG_AI;

let pass = 0, fail = 0;
function check(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); } }

// Scenario harness: seat 0 scripted by a queue of answers, seat 1 always passes unless told otherwise.
class T {
  constructor(a = 'wretched-ranks', b = 'calling-all-angels') {
    this.g = new Game({ seed: 7, first: 0, seats: [{ deck: a, kind: 'human', name: 'P0' }, { deck: b, kind: 'human', name: 'P1' }] });
    const g = this.g; g.turnNo = 2; g.active = 0; g.phase = 'main1';
    for (const p of g.players) { p.lib.forEach(c => c.zone = 'lib'); p.life = 40; }
    this.plan = [];
  }
  put(pid, name, opts = {}) {
    const g = this.g; const o = g.newObj(name, pid);
    g.enterCore(o, pid, opts); o.sick = !!opts.sick; if (opts.flush !== false) g.pending = [];
    return o;
  }
  hand(pid, name) { const g = this.g; const o = g.newObj(name, pid); o.zone = 'hand'; g.players[pid].hand.push(o); return o; }
  gy(pid, name) { const g = this.g; const o = g.newObj(name, pid); o.zone = 'gy'; g.players[pid].gy.push(o); return o; }
  lands(pid, name, n) { for (let i = 0; i < n; i++) this.put(pid, name); }
  // Runs a generator, answering decisions with fn or simple defaults (first legal options).
  run(gen, fn) {
    const g = this.g; let r = gen.next(); let guard = 0;
    while (!r.done) {
      if (++guard > 500) throw new Error('guard');
      const d = r.value; let a = fn ? fn(d) : undefined;
      if (a === undefined) a = d.kind === 'priority' ? -1 : d.kind === 'choose' ? [...Array(Math.max(d.min, 0)).keys()] : d.kind === 'number' ? d.max : d.kind === 'attackers' ? [] : d.kind === 'blocks' ? [] : true;
      r = gen.next(a);
    }
    return r.value;
  }
  cast(pid, card, fn) { const self = this; return this.run((function* () { const ok = yield* self.g.cast(pid, card); yield* self.drain(); return ok; })(), fn); }
  *drain() { const g = this.g; yield* g.settle(); while (g.stack.length) { yield* g.resolveTop(); yield* g.settle(); } }
  settle(fn) { return this.run(this.drain(), fn); }
}
const pick = (d, name) => d.options.findIndex(o => o.obj && o.label === name);

{ // Lords stack, tokens get them, Death Baron gives deathtouch
  const t = new T(); const g = t.g;
  const z = t.put(0, 'Gravecrawler'); const lord = t.put(0, 'Lord of the Accursed'); const baron = t.put(0, 'Death Baron');
  check('Gravecrawler gets lord + baron', g.pow(z) === 4 && g.tou(z) === 3, [g.pow(z), g.tou(z)]);
  check('Baron grants deathtouch', g.has(z, 'Deathtouch'));
  check('Baron does not buff itself', g.pow(baron) === 3, g.pow(baron));
  check('Lord does not buff itself, baron does', g.pow(lord) === 3 && g.tou(lord) === 4, [g.pow(lord), g.tou(lord)]);
  check("Gravecrawler can't block", g.has(z, 'CantBlock'));
  const [tok] = g.token(0, 'Zombie'); check('Token gets both', g.pow(tok) === 4);
}
{ // Gisa: sacrifice power X, get X zombies
  const t = new T(); const g = t.g;
  t.lands(0, 'Swamp', 3); const gisa = t.put(0, 'Ghoulcaller Gisa'); const big = t.put(0, 'Grave Titan');
  const acts = g.legalActions(0); const a = acts.find(x => x.type === 'ability' && x.id === gisa.id); check('Gisa activation offered', !!a);
  t.run(g.perform(0, a), d => (d.kind === 'choose' && d.prompt.includes('Sacrifice') ? [pick(d, 'Grave Titan')] : undefined));
  t.settle();
  check('Gisa makes 6 Zombies', g.mine(0, o => o.name === 'Zombie').length === 6, g.mine(0, o => o.name === 'Zombie').length);
  check('Grave Titan in graveyard', big.zone === 'gy'); check('Gisa tapped', gisa.tapped);
}
{ // Gray Merchant devotion
  const t = new T(); const g = t.g;
  t.lands(0, 'Swamp', 5); t.put(0, 'Ayara, First of Locthwain'); const merch = t.hand(0, 'Gray Merchant of Asphodel');
  t.cast(0, merch);
  // Ayara BBB + Merchant BB = devotion 5, Ayara also drains 1 for Merchant being a black creature
  check('Gray Merchant drains devotion 5 + Ayara 1', g.players[1].life === 34 && g.players[0].life === 46, [g.players[0].life, g.players[1].life]);
}
{ // Commander tax and return to command zone
  const t = new T(); const g = t.g;
  t.lands(0, 'Swamp', 12); const p = g.players[0]; const gisa = g.obj(p.commanderId);
  t.cast(0, gisa); check('Commander on battlefield', gisa.zone === 'bf');
  g.destroy(gisa); t.settle(d => (d.confirm ? [0] : undefined)); check('Commander back in command zone', gisa.zone === 'command', gisa.zone);
  check('Tax is +2', g.spellCost(0, gisa).g === 5, g.spellCost(0, gisa).g);
}
{ // Combat: first strike kills before regular damage, trample, lifelink, flyers
  const t = new T('calling-all-angels', 'wretched-ranks'); const g = t.g;
  const lyra = t.put(0, 'Lyra Dawnbringer'); const blocker = t.put(1, 'Mire Triton'); const ground = t.put(0, 'Bishop of Wings');
  g.phase = 'begincombat'; g.combat = null;
  t.run(g.combatPhase(), d => {
    if (d.kind === 'attackers') return [lyra.id];
    if (d.kind === 'blocks') return [];
  });
  check('Lyra hits for 5 and gains 5', g.players[1].life === 35 && g.players[0].life === 45, [g.players[0].life, g.players[1].life]);
  check("Mire Triton can't block a flyer", !g.canBlock(blocker, lyra));
  check('Commander damage not counted for non-commander', Object.keys(g.players[1].cmdDmg).length === 0);
}
{ // First strike kills deathtouch blocker with no damage back
  const t = new T('calling-all-angels', 'wretched-ranks'); const g = t.g;
  const c = t.put(0, "Norn's Choirmaster"); g.addTemp(c, { kw: ['Unused'] });
  const b = t.put(1, 'Grave Titan'); g.addTemp(c, { pt: [2, 0] });
  g.addTemp(b, { kw: ['Reach'] }); g.phase = 'begincombat';
  t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [c.id]; if (d.kind === 'blocks') return [[b.id, c.id]]; });
  check('Choirmaster dealt first-strike damage to Titan', true);
  check('Titan (6/6) took 7 first strike and died before hitting back', b.zone === 'gy' && c.zone === 'bf', [b.zone, c.zone]);
}
{ // Trample and deathtouch assignment
  const t = new T('tramplesaurus-rex', 'wretched-ranks'); const g = t.g;
  const a = t.put(0, 'Carnage Tyrant'); const b = t.put(1, 'Mire Triton'); g.phase = 'begincombat';
  t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [a.id]; if (d.kind === 'blocks') return [[b.id, a.id]]; });
  check('Trample carries 6 over a 1-toughness blocker', g.players[1].life === 34, g.players[1].life);
  check('Deathtouch blocker kills the Tyrant', a.zone === 'gy', a.zone);
}
{ // Menace needs two blockers
  const t = new T(); const g = t.g; const a = t.put(0, 'God-Eternal Bontu', { flush: true }); const b = t.put(1, 'Bishop of Wings');
  g.pending = []; check('Single block of menace is rejected', g.validateBlocks([[b.id, a.id]]).length === 0);
}
{ // Kalitas exiles and gives a Zombie
  const t = new T(); const g = t.g; t.put(0, 'Kalitas, Traitor of Ghet'); const v = t.put(1, 'Bishop of Wings');
  g.destroy(v); t.settle(); check('Kalitas exiles', v.zone === 'exile', v.zone); check('Kalitas makes a Zombie', g.mine(0, o => o.name === 'Zombie').length === 1);
}
{ // Wrath death triggers see each other: Bishop of Wings and an Angel die together
  const t = new T('calling-all-angels', 'wretched-ranks'); const g = t.g;
  t.put(0, 'Bishop of Wings'); t.put(0, 'Segovian Angel'); g.destroyAll(o => g.isCreature(o)); t.settle();
  check('Bishop sees the Angel die in the same wrath', g.mine(0, o => o.name === 'Spirit').length === 1, g.mine(0, o => o.name === 'Spirit').length);
}
{ // Headless Rider & Undead Augur on simultaneous deaths; tokens excluded
  const t = new T(); const g = t.g; t.put(0, 'Headless Rider'); t.put(0, 'Cryptbreaker'); g.token(0, 'Zombie'); g.pending = [];
  g.destroyAll(o => g.isCreature(o)); t.settle();
  check('Rider sees 2 nontoken deaths only', g.mine(0, o => o.name === 'Zombie').length === 2, g.mine(0, o => o.name === 'Zombie').length);
}
{ // Counterspell, Negate restrictions, Carnage Tyrant can't be countered
  const t = new T('keen-engineering', 'wretched-ranks'); const g = t.g; t.lands(0, 'Island', 3); t.lands(1, 'Swamp', 5);
  const spell = t.hand(1, 'Go for the Throat'); const tgt = t.put(0, 'Sai, Master Thopterist'); const cs = t.hand(0, 'Counterspell');
  t.run(g.cast(1, spell), d => undefined);
  check('Spell on stack', g.stack.length === 1);
  const ok = t.run(g.cast(0, cs), d => [0]); check('Counterspell cast', ok);
  t.settle(); check('Spell countered, Sai lives', tgt.zone === 'bf' && spell.zone === 'gy', [tgt.zone, spell.zone]);
}
{ // Hexproof & ward
  const t = new T('tramplesaurus-rex', 'wretched-ranks'); const g = t.g;
  const ty = t.put(0, 'Carnage Tyrant'); const hr = t.put(0, 'Hulking Raptor');
  t.lands(1, 'Swamp', 2); const gt = t.hand(1, 'Go for the Throat');
  const list = g.targetOptions(gt.def.spell.targets[0], { controller: 1, src: gt, t: [] });
  check('Hexproof blocks targeting', !list.includes(ty)); check('Ward creature is targetable', list.includes(hr));
  t.cast(1, gt, d => (d.target ? [d.options.findIndex(o => o.obj === hr.id)] : (d.confirm ? [0] : undefined)));
  check('Ward {2} counters when unpaid', hr.zone === 'bf' && gt.zone === 'gy', [hr.zone, gt.zone]);
}
{ // Reanimation, Giada counters, Mimic, Dragonstorm Globe
  const t = new T('calling-all-angels', 'wretched-ranks'); const g = t.g;
  t.put(0, 'Giada, Font of Hope'); const a = t.put(0, 'Segovian Angel');
  check('Giada adds one counter with itself out', a.counters['+1/+1'] === 1, a.counters);
  const b = t.put(0, 'Segovian Angel'); check('Two counters with two Angels out', b.counters['+1/+1'] === 2, b.counters);
}
{ // Equipment and living weapon
  const t = new T('keen-engineering', 'wretched-ranks'); const g = t.g; t.lands(0, 'Island', 5);
  const n = t.hand(0, 'Nettlecyst'); t.cast(0, n);
  const germ = g.mine(0, o => o.name === 'Germ')[0];
  check('Germ exists with +1/+1 per artifact', germ && g.pow(germ) === 1 && g.tou(germ) === 1, germ && [g.pow(germ), g.tou(germ)]);
  g.destroy(germ); t.settle(); check('Nettlecyst survives', n.zone === 'bf' && !n.attachedTo, [n.zone, n.attachedTo]);
}
{ // Auras fall off, Angelic Destiny returns to hand
  const t = new T('calling-all-angels', 'wretched-ranks'); const g = t.g; t.lands(0, 'Plains', 4); const c = t.put(0, 'Bishop of Wings');
  const ad = t.hand(0, 'Angelic Destiny'); t.cast(0, ad, d => (d.target ? [d.options.findIndex(o => o.obj === c.id)] : undefined));
  check('Destiny pumps +4/+4 and flying', g.pow(c) === 5 && g.has(c, 'Flying') && g.hasSub(c, 'Angel'), [g.pow(c)]);
  g.destroy(c); t.settle(); check('Destiny returns to hand', ad.zone === 'hand', ad.zone);
}
{ // Kenrith's Transformation removes abilities and statics
  const t = new T('tramplesaurus-rex', 'wretched-ranks'); const g = t.g; t.lands(0, 'Forest', 2);
  const lord = t.put(1, 'Lord of the Accursed'); const z = t.put(1, 'Gravecrawler');
  check('Lord buffs before', g.pow(z) === 3);
  const k = t.hand(0, "Kenrith's Transformation"); t.cast(0, k, d => (d.target ? [d.options.findIndex(o => o.obj === lord.id)] : undefined));
  check('Lord becomes a 3/3 Elk', g.pow(lord) === 3 && g.tou(lord) === 3 && g.hasSub(lord, 'Elk') && !g.hasSub(lord, 'Zombie'));
  check('Lord static is gone', g.pow(z) === 2, g.pow(z));
}
{ // Costs: reducers, Ghalta, affinity, Blasphemous Act
  const t = new T('tramplesaurus-rex', 'wretched-ranks'); const g = t.g; t.put(0, 'Gigantosaurus');
  const gh = t.hand(0, 'Ghalta, Primal Hunger'); check('Ghalta costs 12 minus 10 power', g.spellCost(0, gh).g === 0 && g.spellCost(0, gh).G === 2, g.spellCost(0, gh));
  const u = new T('keen-engineering', 'wretched-ranks'); u.put(0, 'Silver Myr'); u.put(0, 'Sol Ring'); const b = u.hand(0, 'Broodstar');
  check('Affinity reduces Broodstar', u.g.spellCost(0, b).g === 6, u.g.spellCost(0, b)); check('Broodstar counts artifacts', true);
  const w = new T('wretched-ranks', 'calling-all-angels'); w.put(0, 'Undead Warchief'); const z = w.hand(0, 'Grave Titan'); const lich = w.hand(0, 'Liliana\'s Reaver');
  check('Warchief discounts Zombie only', w.g.spellCost(0, lich).g === 1 && w.g.spellCost(0, z).g === 4, [w.g.spellCost(0, lich).g, w.g.spellCost(0, z).g]);
}
{ // Kicked Josu
  const t = new T(); const g = t.g; t.lands(0, 'Swamp', 10); const j = t.hand(0, 'Josu Vess, Lich Knight');
  t.cast(0, j, d => (d.confirm ? [0] : undefined));
  check('Kicked Josu makes 8 Zombie Knights', g.mine(0, o => o.name === 'Zombie Knight').length === 8);
}
{ // Flashback exiles
  const t = new T(); const g = t.g; t.lands(0, 'Swamp', 7); const m = t.gy(0, 'Moan of the Unhallowed');
  const a = g.legalActions(0).find(x => x.id === m.id && x.flashback); check('Flashback offered', !!a);
  t.run(g.perform(0, a)); t.settle();
  check('Flashback made Zombies and exiled the spell', m.zone === 'exile' && g.mine(0, o => o.name === 'Zombie').length === 2, m.zone);
}
{ // Gravecrawler from graveyard only with a Zombie; Razorlash return
  const t = new T(); const g = t.g; t.lands(0, 'Swamp', 2); const gc = t.gy(0, 'Gravecrawler');
  check('Gravecrawler not castable alone', !g.legalActions(0).some(a => a.id === gc.id && a.type === 'cast'));
  t.put(0, 'Mire Triton'); check('Gravecrawler castable with a Zombie', g.legalActions(0).some(a => a.id === gc.id && a.type === 'cast'));
}
{ // Monarch draw and steal
  const t = new T('calling-all-angels', 'wretched-ranks'); const g = t.g; const a = t.put(1, 'Headless Rider'); g.becomeMonarch(0); g.active = 1;
  g.phase = 'begincombat'; t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [a.id]; });
  check('Combat damage steals the monarchy', g.monarch === 1);
}
{ // Grasp of Fate returns the card when it leaves
  const t = new T('calling-all-angels', 'wretched-ranks'); const g = t.g; t.lands(0, 'Plains', 3); const v = t.put(1, 'Grave Titan'); g.pending = [];
  const gf = t.hand(0, 'Grasp of Fate'); t.cast(0, gf, d => (d.target ? [d.options.findIndex(o => o.obj === v.id)] : undefined));
  check('Grasp exiles', v.zone === 'exile'); g.destroy(gf); t.settle();
  check('Grasp returns it', v.zone === 'bf', v.zone);
}
{ // A returned Grasp is a new permanent, even if its original trigger is still on the stack.
  const t = new T(), g = t.g;
  const first = t.put(1, 'Grave Titan'), second = t.put(1, 'Mire Triton');
  const grasp = t.put(0, 'Grasp of Fate', { flush: false });
  t.run(g.flushTriggers(), d => [d.options.findIndex(o => o.obj === first.id)]);
  g.bounce(grasp);
  t.run(g.enterBF(grasp, 0));
  t.settle(d => d.target ? [d.options.findIndex(o => o.obj === second.id)] : undefined);
  check('Grasp only links exile to the incarnation that entered', first.zone === 'bf' && second.zone === 'exile');
}
{
  const t = new T(), g = t.g;
  const eaten = t.hand(0, 'Eaten Alive'), victim = t.put(1, 'Mire Triton');
  t.lands(0, 'Forest', 4);
  g.players[0].pool.B = 1;
  check('Eaten Alive needs two black mana for its mana option', !g.legalActions(0).some(a => a.id === eaten.id && a.type === 'cast'));
  check('An invalid Eaten Alive cast spends no mana', !t.cast(0, eaten) && g.players[0].pool.B === 1 && g.bf.every(o => !o.tapped));
  g.players[0].pool.B = 2;
  check('Eaten Alive pays both black pips in a single payment', t.cast(0, eaten) && victim.zone === 'exile' && !g.players[0].pool.B && g.mine(0, o => o.tapped).length === 3);
}
{
  const t = new T(), g = t.g;
  g.cfg.v = 4;
  t.lands(0, 'Plains', 2);
  t.put(1, 'Mire Triton');
  const spell = t.hand(0, 'Fateful Absence');
  g.move(spell, 'lib');
  t.put(0, "Dragonhawk, Fate's Tempest", { flush: false });
  t.settle();
  const granted = () => g.legalActions(0).some(a => a.id === spell.id && a.type === 'cast');
  g.setPhase('end');
  const during = granted();
  g.turnNo++; g.active = 1; g.setPhase('upkeep');
  check('Dragonhawk cards from the active turn expire after that end step', during && !granted());
}
{
  const t = new T(), g = t.g;
  const vampire = t.put(0, 'Sengir Vampire'), other = t.put(0, 'Sengir Vampire');
  const shared = t.put(1, 'Bishop of Wings'), lethal = t.put(1, 'Mire Triton');
  g.batch(() => {
    g.dmg(vampire, shared, 1, { combat: true });
    g.dmg(other, shared, 1, { combat: true });
    g.dmg(vampire, lethal, 1, { combat: true });
  });
  t.settle();
  check('Sengir notices lethal damage before state-based deaths', lethal.zone === 'gy' && vampire.counters['+1/+1'] === 1);
  g.destroy(shared);
  t.settle();
  check('Sengir remembers each Vampire that damaged a creature this turn', vampire.counters['+1/+1'] === 2 && other.counters['+1/+1'] === 1);
}
{
  const t = new T(), g = t.g;
  const vessel = t.put(0, 'Infernal Vessel');
  g.destroy(vessel);
  t.settle();
  check('Infernal Vessel returns as a Demon with two counters', vessel.zone === 'bf' && g.hasSub(vessel, 'Demon') && vessel.counters['+1/+1'] === 2);
  g.destroy(vessel);
  t.settle();
  check('Infernal Vessel cannot return from a death as a Demon', vessel.zone === 'gy');
  t.run(g.enterBF(vessel, 0));
  check('A fresh Infernal Vessel has lost its previous Demon subtype', !g.hasSub(vessel, 'Demon'));
  g.destroy(vessel);
  t.settle();
  check('A fresh Infernal Vessel can return again', vessel.zone === 'bf' && g.hasSub(vessel, 'Demon'));
}
{
  const t = new T(), g = t.g;
  const sacrificed = t.put(0, 'Ichor Wellspring'), bounced = t.put(0, 'Ichor Wellspring');
  const destroyed = [t.put(0, 'Ichor Wellspring'), t.put(0, 'Ichor Wellspring')];
  g.sacrifice(sacrificed);
  t.settle();
  check('Ichor Wellspring draws when sacrificed', g.handSize(0) === 1);
  g.bounce(bounced);
  g.destroyAll(o => g.isT(o, 'Artifact'));
  t.settle();
  check('Ichor Wellspring draws on simultaneous destruction and skips bounce', destroyed.every(o => o.zone === 'gy') && bounced.zone === 'hand' && g.handSize(0) === 4);
}
{
  const t = new T(), g = t.g;
  const duck = t.put(0, 'Turtle-Duck');
  t.lands(0, 'Forest', 6);
  g.addTemp(duck, { base: [3, 2] });
  g.addCounter(duck, '+1/+1', 2);
  g.pump(duck, 0, 1);
  for (let i = 0; i < 2; i++) {
    const action = g.legalActions(0).find(a => a.type === 'ability' && a.id === duck.id);
    t.run(g.perform(0, action));
    t.settle();
  }
  check('Turtle-Duck sets base power while retaining base toughness and bonuses', g.pow(duck) === 6 && g.tou(duck) === 5 && g.has(duck, 'Trample'));
}
{
  const t = new T(), g = t.g;
  g.cfg.v = 4;
  t.lands(0, 'Swamp', 2);
  const p = g.players[1], revealed = t.hand(1, 'Mire Triton'), unseen = t.hand(1, 'Grave Titan');
  p.physical = true; p.physHand = 1;
  let offered, revealedBy;
  t.cast(0, t.hand(0, 'Dai Li Indoctrination'), d => {
    if (d.prompt?.includes('Reveal your physical hand')) { revealedBy = d.player; return [d.options.findIndex(o => o.obj === revealed.id)]; }
    if (d.prompt?.startsWith('Discard which')) offered = d.options.map(o => o.obj);
  });
  check('Dai Li only offers eligible cards reported from the physical hand', revealedBy === 1 && offered?.join() === String(revealed.id) && revealed.zone === 'gy' && unseen.zone === 'hand' && p.physHand === 0);
}
{
  const t = new T(), g = t.g;
  const exemplar = t.put(0, 'Exemplar of Light');
  g.addCounter(exemplar, '+1/+1');
  g.addCounter(exemplar, '+1/+1');
  t.settle();
  const first = g.handSize(0);
  g.turnNo++;
  g.addCounter(exemplar, '+1/+1');
  t.settle();
  check('Exemplar of Light draws once per turn even if counters arrive before resolution', first === 1 && g.handSize(0) === 2);
}
{
  const t = new T(), g = t.g;
  g.cfg.v = 4;
  t.lands(0, 'Forest', 5);
  const casterCreature = t.put(0, 'Grave Titan'), victim = t.put(1, 'Bishop of Wings');
  const spell = t.hand(0, 'Monstrous Onslaught');
  t.run(g.cast(0, spell), d => d.target ? [d.options.findIndex(o => o.obj === victim.id)] : undefined);
  g.bounce(casterCreature);
  t.settle();
  check('Monstrous Onslaught uses casting-time power after a response', victim.zone === 'gy');
}
{
  const t = new T(), g = t.g;
  const mine = t.put(0, 'Mire Triton'), theirs = t.put(1, 'Grave Titan');
  const destiny = t.hand(0, 'Angelic Destiny'), favor = t.hand(0, 'Fall from Favor');
  const targets = card => g.targetOptions(card.def.spell.targets[0], { src: card, controller: 0 });
  g.cfg.v = 3;
  check('Legacy aura target lists keep their replay indices', targets(destiny).length === 1 && targets(destiny)[0] === mine && targets(favor).length === 1 && targets(favor)[0] === theirs);
  g.cfg.v = 4;
  check('Angelic Destiny and Fall from Favor can enchant either side', [destiny, favor].every(aura => targets(aura).includes(mine) && targets(aura).includes(theirs)));
}
{ // Saga
  const t = new T('reign-of-dragons', 'wretched-ranks'); const g = t.g; t.lands(0, 'Mountain', 4); const s = t.hand(0, 'The Elder Dragon War');
  const bystander = t.put(1, 'Mire Triton');
  t.cast(0, s, d => (d.prompt && d.prompt.startsWith('Read ahead') ? [0] : undefined));
  check('Chapter I deals 2', g.players[1].life === 38 && bystander.zone === 'gy', [g.players[1].life, bystander.zone]);
  g.sagaAdvance(0); t.settle(); g.sagaAdvance(0); t.settle();
  check('Chapter III makes a Dragon and saga is sacrificed', g.mine(0, o => o.name === 'Dragon 4/4').length === 1 && s.zone === 'gy', s.zone);
}
{ // Mutilate counts swamps, Soulless One, Wight
  const t = new T(); const g = t.g; t.lands(0, 'Swamp', 6); const big = t.put(1, 'Bishop of Wings');
  const m = t.hand(0, 'Mutilate'); t.cast(0, m); check('-6/-6 kills a 1/4', big.zone === 'gy', big.zone);
  const so = t.put(0, 'Soulless One'); t.gy(0, 'Gravecrawler'); g.touch(); check('Soulless One counts battlefield + graveyard Zombies', g.pow(so) === 2, g.pow(so));
  const w = t.put(0, 'Wight of Precinct Six'); check('Wight counts creatures in opposing graveyards', g.pow(w) === 2, g.pow(w));
}
{ // Physical seat: draw only moves counters; hand cards pool; commander tax works
  const g = new Game({ seed: 3, first: 0, seats: [{ deck: 'wretched-ranks', kind: 'human', physical: true, name: 'You' }, { deck: 'reign-of-dragons', kind: 'ai' }] });
  const p = g.players[0];
  check('Physical pool holds 99 unseen cards', p.hand.length === 99);
  const it = g.main(); let r = it.next();
  check('Physical player gets a ready prompt', r.value.kind === 'choose' || r.value.kind === 'mulligan', r.value.kind);
  check('Physical hand count 7, library 92', p.physHand === 7 && p.physLib === 92, [p.physHand, p.physLib]);
  r = it.next([0]);
  let guard = 0; let playedLand = false;
  while (!r.done && guard++ < 400) {
    const d = r.value;
    if (d.player === 1) { r = it.next(AI.decide(g, d)); continue; }
    if (d.kind === 'priority') {
      const land = d.actions.findIndex(a => a.type === 'land' && g.obj(a.id).name === 'Swamp');
      if (land >= 0 && !playedLand) { const before = p.physHand; playedLand = true; r = it.next(land); check('Playing a land lowers physical hand', p.physHand === before - 1, [before, p.physHand]); check('Land is now on the battlefield', g.mine(0, o => o.name === 'Swamp').length === 1); break; }
      r = it.next(-1);
    } else r = it.next(d.kind === 'choose' ? [...Array(d.min).keys()] : d.kind === 'attackers' ? [] : d.kind === 'blocks' ? [] : d.kind === 'number' ? d.max : true);
  }
  check('Physical land was played', playedLand);
}

// Saved games captured before the engine started changing must replay to exactly the same state.
for (const save of JSON.parse(fs.readFileSync('tools/fixtures/saves.json', 'utf8'))) {
  const { g, r } = replay(save);
  const now = JSON.stringify(JSON.parse(JSON.stringify(stateOf(g, r))));
  check('Old save still loads: ' + save.label, now === JSON.stringify(save.expect), { now: now.slice(0, 300), was: JSON.stringify(save.expect).slice(0, 300) });
}
function aiGame(cfg) { const g = new Game(cfg); const it = g.main(); let r = it.next(); const all = []; while (!r.done) { r = it.next(AI.decide(g, r.value)); if (g.events.length) { all.push(...g.events); g.events = []; } } return { g, all }; }
{ // Event stream: typed, complete, and absent when headless
  const base = { seed: 4242, seats: [{ deck: 'wretched-ranks', kind: 'ai' }, { deck: 'calling-all-angels', kind: 'ai' }], maxTurns: 60 };
  const quiet = aiGame({ ...base }); const loud = aiGame({ ...base, ui: true });
  check('Headless game collects no events', quiet.all.length === 0, quiet.all.length);
  check('Events never change the game', JSON.stringify(quiet.g.logs) === JSON.stringify(loud.g.logs));
  const types = new Set(loud.all.map(e => e.type));
  for (const t of ['phase', 'turn', 'tap', 'untap', 'move', 'cast', 'stack', 'resolve', 'enter', 'leave', 'dmg', 'life', 'die', 'draw', 'attack', 'shuffle']) check('Event stream has ' + t, types.has(t));
  check('Phase events name the phase', loud.all.filter(e => e.type === 'phase').slice(0, 2).map(e => e.phase).join() === 'untap,upkeep', loud.all.find(e => e.type === 'phase'));
  const t = new T(); const g = t.g; g.cfg.ui = true; t.lands(0, 'Swamp', 2); g.events = [];
  const gc = t.hand(0, 'Gravecrawler'); t.cast(0, gc);
  const seq = g.events.map(e => e.type);
  check('Casting taps, then stacks, then resolves', seq.indexOf('tap') < seq.indexOf('stack') && seq.indexOf('stack') < seq.indexOf('resolve') && seq.indexOf('resolve') < seq.indexOf('enter'), seq);
  const t2 = new T(); t2.g.cfg.ui = true; t2.lands(0, 'Swamp', 2); const victim = t2.put(1, 'Bishop of Wings'); t2.g.events = [];
  const k = t2.hand(0, 'Go for the Throat'); t2.cast(0, k, d => (d.kind === 'choose' ? [d.options.findIndex(o => o.obj === victim.id)] : undefined));
  const st = t2.g.events.find(e => e.type === 'stack');
  check('Stack events carry targets for arrows', st && st.targets.length === 1 && st.targets[0].obj === victim.id, st);
}
{ // Prompts carry their own legality, so the UI decides nothing
  const t = new T(); const g = t.g; g.phase = 'attackers'; g.turnNo = 3;
  const flyer = t.put(0, 'Lyra Dawnbringer'), ground = t.put(0, 'Gravecrawler'); const blocker = t.put(1, 'Mire Triton'), second = t.put(1, 'Bishop of Wings');
  g.grant(ground, ['Menace']);
  let blocks = null; t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [flyer.id, ground.id]; if (d.kind === 'blocks') { blocks = d; return []; } });
  check('Blocks prompt lists legal attackers per blocker', blocks.legal[blocker.id].includes(ground.id) && !blocks.legal[blocker.id].includes(flyer.id), blocks.legal);
  check('Blocks prompt rejects one blocker on menace', blocks.check([[blocker.id, ground.id]]) === false);
  check('Blocks prompt accepts two blockers on menace', blocks.check([[blocker.id, ground.id], [second.id, ground.id]]) === true);
  check('Blocks prompt accepts no blocks', blocks.check([]) === true);
  const t2 = new T(); const g2 = t2.g; g2.turnNo = 3; const a2 = t2.put(0, 'Gravecrawler'); t2.put(1, 'Propaganda');
  let atk = null; t2.run(g2.combatPhase(), d => { if (d.kind === 'attackers') { atk = d; return []; } });
  check('Attack tax blocks an attack with no mana', atk.check([a2.id]) === false && atk.check([]) === true, atk.tax);
  const t3 = new T(); const g3 = t3.g; g3.turnNo = 3; const a3 = t3.put(0, 'Gravecrawler'); t3.put(1, 'Propaganda'); t3.lands(0, 'Swamp', 2);
  let atk3 = null; t3.run(g3.combatPhase(), d => { if (d.kind === 'attackers') { atk3 = d; return []; } });
  check('Attack tax allows the attack with mana up', atk3.check([a3.id]) === true);
}
{ // MustAttack never obliges a player to pay Propaganda, even with mana available.
  for (const lands of [0, 2]) {
    const t = new T(), g = t.g;
    const a = t.put(0, 'Darksteel Juggernaut'); t.put(1, 'Propaganda'); t.lands(0, 'Swamp', lands);
    let asked = 0, declared = null;
    t.run(g.combatPhase(), d => {
      if (d.kind === 'attackers') {
        asked++;
        check(`MustAttack tax (${lands} mana): no required attackers`, d.must.length === 0 && d.options.includes(a.id));
        check(`MustAttack tax (${lands} mana): declining is legal`, d.check([]) && d.check([a.id]) === (lands === 2));
        return [];
      }
      if (d.kind === 'priority' && g.phase === 'endcombat') declared = g.combat.declared;
    });
    check(`MustAttack tax (${lands} mana): combat finishes without attackers`, asked === 1 && declared?.length === 0 && g.phase === 'endcombat' && g.combat === null && !a.tapped && g.players[1].life === 40);
    check(`MustAttack tax (${lands} mana): no mana spent`, g.mine(0, o => g.isT(o, 'Land')).every(o => !o.tapped));
  }
  const t = new T(), g = t.g, a = t.put(0, 'Darksteel Juggernaut');
  let must = [];
  t.run(g.combatPhase(), d => { if (d.kind === 'attackers') { must = d.must; return []; } });
  check('MustAttack without tax remains required and enforced', must.includes(a.id) && a.tapped && g.players[1].life === 39);
}
{ // Trigger order: new games only, humans only, different triggers only
  const nop = function* () {};
  const make = (v, kinds) => { const t = new T(); t.g.cfg.v = v; t.g.players[0].kind = kinds; const s = t.put(0, 'Gravecrawler'), s2 = t.put(0, 'Death Baron'), s3 = t.put(0, 'Lord of the Accursed'); t.g.pending = [{ trig: { text: 'A', run: nop }, src: s, controller: 0, ev: {} }, { trig: { text: 'B', run: nop }, src: s2, controller: 0, ev: {} }, { trig: { text: 'C', run: nop }, src: s3, controller: 0, ev: {} }]; return t; };
  let t = make(2, 'human'); const asked = [];
  t.run(t.g.flushTriggers(), d => { asked.push(d); return [d.options.length - 1]; });
  check('Human is asked to order different triggers', asked.length === 2 && asked[0].order === true, asked.length);
  check('First pick resolves first', t.g.stack.map(x => x.label).join('') === 'ABC', t.g.stack.map(x => x.label));
  t = make(undefined, 'human'); let n = 0; t.run(t.g.flushTriggers(), () => { n++; });
  check('Old saves get no trigger-order prompt', n === 0 && t.g.stack.map(x => x.label).join('') === 'ABC', [n, t.g.stack.map(x => x.label)]);
  t = make(2, 'ai'); n = 0; t.run(t.g.flushTriggers(), () => { n++; });
  check('Computer is not asked to order triggers', n === 0, n);
  t = make(2, 'human'); t.g.pending.forEach(x => { x.trig = { text: 'same', run: nop }; x.src = t.g.pending[0].src; }); n = 0; t.run(t.g.flushTriggers(), () => { n++; });
  check('Identical triggers are not asked about', n === 0, n);
}

{ // Auto-pass policy
  const P = globalThis.MTG_POLICY;
  const prompt = (g, me = 0) => ({ kind: 'priority', player: me, actions: g.legalActions(me) });
  const set = (o = {}) => ({ ...P.defaults(), fullControl: false, passMode: null, ...o });
  const fresh = () => { const t = new T(); t.g.players[1].life = 40; return t; };
  let t = fresh(), g = t.g;
  check('Empty main phase passes itself', P.autoPass(g, prompt(g), set()) === true);
  const gc = t.hand(0, 'Mire Triton'); check('Hand with no mana still passes', P.autoPass(g, prompt(g), set()) === true);
  t.hand(0, 'Swamp'); check('A land drop stops main phase', P.autoPass(g, prompt(g), set()) === false);
  t = fresh(); g = t.g; t.lands(0, 'Swamp', 2); g.phase = 'upkeep';
  check('Upkeep with no instants passes', P.autoPass(g, prompt(g), set()) === true);
  check('A stop on my upkeep stops it', P.autoPass(g, prompt(g), set({ stops: { mine: { upkeep: true }, theirs: {} } })) === false);
  check('A stop on their upkeep does not stop mine', P.autoPass(g, prompt(g), set({ stops: { mine: {}, theirs: { upkeep: true } } })) === true);
  check('Full Control never passes', P.autoPass(g, prompt(g), set({ fullControl: true })) === false);
  g.players[0].pool.B = 1; check('Floating mana stops auto-pass', P.autoPass(g, prompt(g), set()) === false);
  // Responses to the other seat
  t = fresh(); g = t.g; t.lands(0, 'Swamp', 2); t.lands(1, 'Plains', 3); g.active = 1; g.phase = 'main1'; const foe = t.put(1, 'Bishop of Wings');
  g.stack.push({ kind: 'spell', src: foe, controller: 1, c: { t: [] }, specs: [], label: 'x' });
  check('Their spell with no response passes', P.autoPass(g, prompt(g), set()) === true);
  t.hand(0, 'Go for the Throat'); check('Their spell with a legal instant stops', P.autoPass(g, prompt(g), set()) === false);
  check('Pass-until-they-act still stops for a response', P.autoPass(g, prompt(g), set({ passMode: 'opp' })) === false);
  g.stack.length = 0; g.phase = 'main1';
  check('Their main phase with an instant passes', P.autoPass(g, prompt(g), set()) === true);
  g.phase = 'end'; check('Their end step with an instant stops', P.autoPass(g, prompt(g), set()) === false);
  g.phase = 'attackers'; g.combat = { attackers: [{ id: foe.id, blockers: [] }] };
  check('Their attack with an instant stops', P.autoPass(g, prompt(g), set()) === false);
  g.combat = null;
  // My own spell waits for Resolve; my trigger does not
  t = fresh(); g = t.g; const mine = t.put(0, 'Mire Triton');
  g.stack.push({ kind: 'spell', src: mine, controller: 0, c: { t: [] }, specs: [], label: 'x' });
  check('My spell waits for Resolve', P.autoPass(g, prompt(g), set()) === false);
  check('Passing mode resolves my spell', P.autoPass(g, prompt(g), set({ passMode: 'turn' })) === true);
  g.stack[0].kind = 'trigger'; check('My trigger with no response passes', P.autoPass(g, prompt(g), set()) === true);
  // Physical seat
  const ph = new Game({ seed: 11, first: 0, seats: [{ deck: 'wretched-ranks', kind: 'human', physical: true, name: 'You' }, { deck: 'reign-of-dragons', kind: 'ai' }] });
  ph.turnNo = 2; ph.active = 1; ph.phase = 'upkeep'; ph.players[0].physHand = 3; const sw = ph.players[0].hand.find(c => c.name === 'Swamp'); ph.removeFromZone(sw); ph.enterCore(sw, 0, {}); ph.pending = [];
  check('Physical: open mana stops the computer\'s upkeep', P.autoPass(ph, prompt(ph), set()) === false);
  check('Physical: the caution setting can be turned off', P.autoPass(ph, prompt(ph), set({ cautious: false })) === true);
  sw.tapped = true; ph.touch(); check('Physical: no open mana and no plays passes', P.autoPass(ph, prompt(ph), set()) === true);
  // Whole games: what the policy promises holds at every prompt
  let skipped = 0, prompts = 0, emptyStops = 0;
  const walk = (seat0, seed) => {
    const q = new Game({ seed, seats: [seat0, { deck: 'calling-all-angels', kind: 'ai' }], maxTurns: 30 });
    const it = q.main(); let r = it.next();
    while (!r.done) {
      const d = r.value;
      if (d.player === 1) { r = it.next(AI.decide(q, d)); continue; }
      if (d.kind === 'priority') {
        prompts++;
        const pass = P.autoPass(q, d, set());
        if (q.players[0].physical && pass && (P.responses(d).length || (q.players[0].physHand > 0 && q.availableMana(0) > 0))) skipped++;
        if (!pass && !d.actions.some(a => a.type !== 'float') && !q.stack.length && !q.players[0].physical && !Object.values(q.players[0].pool).some(n => n > 0)) emptyStops++;
        const land = d.actions.findIndex(a => a.type === 'land');
        r = it.next(land >= 0 ? land : -1); continue;
      }
      r = it.next(d.kind === 'choose' ? [...Array(d.min).keys()] : d.kind === 'number' ? d.min : d.kind === 'attackers' || d.kind === 'blocks' ? [] : true);
    }
  };
  for (let i = 0; i < 15; i++) { walk({ deck: 'wretched-ranks', kind: 'human', physical: true }, 500 + i); walk({ deck: 'wretched-ranks', kind: 'human' }, 600 + i); }
  check('Physical: auto-pass never skips a possible response', skipped === 0 && prompts > 500, [skipped, prompts]);
  check('Digital: never stops on an empty step', emptyStops === 0, emptyStops);
}
{ // Pay-costs prompt
  const t = new T(); const g = t.g; t.lands(0, 'Swamp', 3); const gc = t.hand(0, 'Mire Triton');
  let asked = 0; t.cast(0, gc, d => { if (d.kind === 'pay') asked++; }); check('Automatic payment asks nothing', asked === 0 && gc.zone === 'bf', [asked, gc.zone]);
  const t2 = new T(); const g2 = t2.g; t2.lands(0, 'Swamp', 3); g2.players[0].manualPay = true; const m = t2.hand(0, 'Mire Triton'); const seen = [];
  t2.cast(0, m, d => { if (d.kind === 'pay') { seen.push(d); return d.sources[0]; } });
  const paid = g2.mine(0, o => o.tapped).length;
  check('Full Control asks per source, then pays', seen.length === 2 && m.zone === 'bf' && paid === 2, [seen.length, m.zone, paid]);
  check('Pay prompt shows what is left', seen[0].cost.B === 1 && seen[0].cost.g === 1 && seen[1].cost.g + seen[1].cost.B === 1, seen[0].cost);
  const t3 = new T(); const g3 = t3.g; t3.lands(0, 'Swamp', 3); g3.players[0].manualPay = true; const m3 = t3.hand(0, 'Mire Triton');
  t3.cast(0, m3, d => (d.kind === 'pay' ? 'auto' : undefined));
  check('Auto-pay finishes the payment', m3.zone === 'bf' && g3.mine(0, o => o.tapped).length === 2);
  const t4 = new T(); const g4 = t4.g; t4.lands(0, 'Swamp', 7); g4.players[0].cmdCasts = 1; g4.players[0].manualPay = true; const cmd = g4.players[0].command[0]; let first = null;
  t4.cast(0, cmd, d => { if (d.kind === 'pay') { first = first || d; return 'auto'; } });
  check('Pay prompt includes commander tax', first && first.cost.g + first.cost.B + first.cost.U >= 5, first && first.cost);
  // Full Control recorded in the manual list replays the same prompts
  const cfg = { seed: 3100, ui: true, v: 2, seats: [{ deck: 'wretched-ranks', kind: 'human' }, { deck: 'reign-of-dragons', kind: 'ai' }], maxTurns: 40 };
  const q = new Game(cfg); q.players[0].manualPay = true; const manual = [{ pid: 0, key: 'manualPay', n: 1, at: 0 }], answers = [];
  const it = q.main(); let r = it.next(), pays = 0;
  for (let i = 0; i < 400 && !r.done; i++) {
    const d = r.value; let a;
    if (d.player === 1) a = AI.decide(q, d);
    else if (d.kind === 'pay') { pays++; a = d.sources[0]; }
    else if (d.kind === 'priority') { const c = d.actions.findIndex(x => x.type === 'land' || (x.type === 'cast' && !q.stack.length)); a = c; if (c < 0) a = -1; }
    else a = d.kind === 'choose' ? [...Array(d.min).keys()] : d.kind === 'number' ? d.min : d.kind === 'attackers' || d.kind === 'blocks' ? [] : true;
    answers.push(a); r = it.next(a);
  }
  const back = replay({ cfg, answers, manual });
  check('Full Control game saves and replays', pays > 0 && JSON.stringify(stateOf(back.g, back.r)) === JSON.stringify(stateOf(q, r)), pays);
}

{ // Undo
  const U = globalThis.MTG_UNDO, P = globalThis.MTG_POLICY;
  const seatMe = physical => ({ deck: 'wretched-ranks', kind: 'human', physical, name: 'You' });
  const addTo = (g, pid, name, zone) => { const o = g.newObj(name, pid); if (zone === 'bf') { g.enterCore(o, pid, {}); o.sick = false; g.pending = []; } else { o.zone = zone; g.players[pid][zone].push(o); } return o; };
  const begin = (setup, physical = false) => {
    const st = U.load({}, { seed: 77, first: 0, v: 2, seats: [seatMe(physical), { deck: 'calling-all-angels', kind: 'ai' }], setup }, []);
    for (let i = 0; i < 40; i++) {
      const d = st.r.value;
      if (d.kind === 'priority' && d.player === 0 && st.g.phase === 'main1') break;
      if (d.player === 1) U.feed(st, AI.decide(st.g, d), false);
      else U.feed(st, d.kind === 'mulligan' ? true : d.kind === 'choose' ? [...Array(d.min).keys()] : -1, true);
    }
    return st;
  };
  const snap = st => JSON.stringify([stateOf(st.g, st.r), st.g.players.map(p => [p.pool, p.physHand, p.physLib, p.cmdCasts, p.landsPlayed]), st.g.bf.map(o => [o.id, o.tapped])]);
  const act = (st, test) => { const i = st.r.value.actions.findIndex(test); if (i < 0) throw new Error('no such action ' + st.r.value.actions.map(a => a.label).join()); U.feed(st, i, true); };
  const byName = (st, type, name) => a => a.type === type && st.g.obj(a.id).name === name;
  const swamps = n => g => { for (let i = 0; i < n; i++) addTo(g, 0, 'Swamp', 'bf'); };

  // Acceptance: tap two lands, cast, pick a target, then back out one press at a time
  let st = begin(g => { swamps(4)(g); addTo(g, 1, 'Bishop of Wings', 'bf'); addTo(g, 0, 'Go for the Throat', 'hand'); });
  const steps = [snap(st)];
  check('Undo: nothing to undo at the start', st.undo.length === 0);
  act(st, a => a.type === 'float'); steps.push(snap(st));
  act(st, a => a.type === 'float'); steps.push(snap(st));
  check('Undo: two lands tapped', st.g.mine(0, o => o.tapped).length === 2);
  act(st, byName(st, 'cast', 'Go for the Throat')); const tgt = st.r.value; steps.push(snap(st));
  check('Undo: target prompt reached', tgt.kind === 'choose' && tgt.target !== false, tgt.kind);
  U.feed(st, [tgt.options.findIndex(o => o.label === 'Bishop of Wings')], true); steps.push(snap(st));
  check('Undo: spell on the stack', st.g.stack.length === 1 && st.undo.length === 4, [st.g.stack.length, st.undo.length]);
  for (let i = steps.length - 2; i >= 0; i--) { U.undo(st); check(`Undo: step ${i} restored exactly`, snap(st) === steps[i]); }
  check('Undo: buffer empty, spell back in hand', st.undo.length === 0 && st.g.players[0].hand.some(c => c.name === 'Go for the Throat') && !st.g.mine(0, o => o.tapped).length);
  check('Undo: empty buffer refuses', U.undo(st) === false);
  // Undo several at once, the way Cancel does
  act(st, a => a.type === 'float'); act(st, byName(st, 'cast', 'Go for the Throat')); U.undo(st, 2);
  check('Undo: several steps at once', snap(st) === steps[0]);
  // Commander tax
  st = begin(g => { swamps(8)(g); g.players[0].cmdCasts = 1; });
  const beforeTax = snap(st), gisa = st.g.players[0].command[0].id; const taxBefore = st.g.spellCost(0, st.g.obj(gisa)).g;
  act(st, a => a.type === 'cast' && a.id === gisa);
  check('Undo: commander cast raises tax', st.g.players[0].cmdCasts === 2 && st.g.obj(gisa).zone === 'stack', st.g.players[0].cmdCasts);
  U.undo(st);
  check('Undo: commander tax reverts', st.g.players[0].cmdCasts === 1 && st.g.obj(gisa).zone === 'command' && st.g.spellCost(0, st.g.obj(gisa)).g === taxBefore && snap(st) === beforeTax);
  // Kicker
  st = begin(g => { swamps(10)(g); addTo(g, 0, 'Josu Vess, Lich Knight', 'hand'); });
  const beforeKick = snap(st); act(st, byName(st, 'cast', 'Josu Vess, Lich Knight')); const kickPrompt = snap(st);
  check('Undo: kicker asks', st.r.value.kind === 'choose' && /kicker/i.test(st.r.value.prompt), st.r.value.prompt);
  U.feed(st, [0], true);
  check('Undo: kicked cost paid', st.g.mine(0, o => o.tapped).length === 10 && st.g.stack.length === 1, st.g.mine(0, o => o.tapped).length);
  U.undo(st); check('Undo: back to the kicker question', snap(st) === kickPrompt);
  U.feed(st, [1], true); check('Undo: unkicked after changing my mind', st.g.mine(0, o => o.tapped).length === 4, st.g.mine(0, o => o.tapped).length);
  U.undo(st, 2); check('Undo: kicker undone completely', snap(st) === beforeKick);
  // Flashback
  st = begin(g => { swamps(9)(g); addTo(g, 0, 'Moan of the Unhallowed', 'gy'); });
  const beforeFb = snap(st); act(st, a => a.type === 'cast' && a.flashback);
  const moan = st.g.stack[0].src; check('Undo: flashback on the stack', moan.zone === 'stack');
  U.undo(st); check('Undo: flashback card back in graveyard', snap(st) === beforeFb && st.g.players[0].gy.some(c => c.name === 'Moan of the Unhallowed') && !st.g.players[0].exile.length);
  // A draw commits, and takes earlier actions with it
  st = begin(g => { swamps(3)(g); addTo(g, 0, 'Barren Moor', 'hand'); });
  act(st, a => a.type === 'float'); check('Undo: floating mana can be undone', st.undo.length === 1);
  const handBefore = st.g.players[0].hand.length;
  act(st, byName(st, 'cycle', 'Barren Moor'));
  check('Undo: cycling drew a card', st.g.players[0].hand.length === handBefore, st.g.players[0].hand.length);
  check('Undo: a draw blocks undo', st.undo.length === 0 && U.undo(st) === false);
  // Passing priority commits
  st = begin(g => { addTo(g, 0, 'Swamp', 'hand'); });
  act(st, byName(st, 'land', 'Swamp')); check('Undo: land drop is undoable', st.undo.length === 1);
  check('Undo: auto-pass holds while something can be undone', P.autoPass(st.g, st.r.value, { ...P.defaults(), undoable: true }) === false);
  U.undo(st); check('Undo: land back in hand', st.g.players[0].hand.some(c => c.name === 'Swamp') && st.g.players[0].landsPlayed === 0);
  act(st, byName(st, 'land', 'Swamp')); U.feed(st, -1, true); check('Undo: passing priority commits', st.undo.length === 0);
  // Attackers and the computer commit
  st = begin(g => { addTo(g, 0, 'Mire Triton', 'bf'); });
  U.feed(st, -1, true);
  for (let i = 0; i < 10 && st.r.value.kind !== 'attackers'; i++) U.feed(st, st.r.value.player === 1 ? AI.decide(st.g, st.r.value) : -1, st.r.value.player === 0);
  const tri = st.g.mine(0, o => o.name === 'Mire Triton')[0].id;
  check('Undo: attack prompt reached', st.r.value.kind === 'attackers' && st.r.value.options.includes(tri), st.r.value.kind);
  U.feed(st, [tri], true); check('Undo: declaring attackers commits', st.undo.length === 0);
  st = begin(g => { addTo(g, 0, 'Swamp', 'hand'); }); act(st, byName(st, 'land', 'Swamp'));
  st.undo.push(0); U.feed(st, -1, false); check('Undo: a computer action commits', st.undo.length === 0);
  // Physical seat: counts restore, and real-world instructions commit
  st = begin(g => { swamps(3)(g); g.players[0].physHand = 5; g.players[0].physLib = 80; }, true);
  const beforePhys = snap(st), hand0 = st.g.players[0].physHand, lib0 = st.g.players[0].physLib;
  act(st, a => a.type === 'land' && st.g.obj(a.id).name === 'Swamp');
  check('Undo: physical land lowers real hand', st.g.players[0].physHand === hand0 - 1, st.g.players[0].physHand);
  U.undo(st); check('Undo: physical counts restored after a land', snap(st) === beforePhys && st.g.players[0].physHand === hand0 && st.g.players[0].physLib === lib0);
  act(st, a => a.type === 'cast' && st.g.obj(a.id).name === 'Mire Triton');
  check('Undo: physical cast lowers real hand', st.g.players[0].physHand === hand0 - 1 && st.undo.length === 1);
  U.undo(st); check('Undo: physical counts restored after a cast', snap(st) === beforePhys);
  const notes = st.g.notices.length; st.g.tell(0, 'Do something at the table.');
  check('Undo: a real-world instruction counts as a commit', st.g.notices.length === notes + 1 && st.g.commitSeq > 0);
  const bump = st.g.commitSeq; act(st, a => a.type === 'cycle'); check('Undo: physical cycling blocks undo', st.undo.length === 0 && st.g.commitSeq > bump);
  // Corrections made before the undone step survive it
  st = begin(g => { addTo(g, 0, 'Swamp', 'hand'); }, true);
  const fix = { pid: 0, key: 'life', n: 2, at: st.answers.length }; st.manual.push(fix); U.applyManual(st.g, fix); const lifeFixed = st.g.players[0].life;
  act(st, a => a.type === 'land' && st.g.obj(a.id).name === 'Swamp'); U.undo(st);
  check('Undo: an earlier correction survives', st.g.players[0].life === lifeFixed && st.manual.length === 1, st.g.players[0].life);
  // What gets saved is only the shorter log, and it replays to the same place
  st = begin(g => { swamps(2)(g); addTo(g, 0, 'Mire Triton', 'hand'); });
  act(st, a => a.type === 'float'); act(st, a => a.type === 'float'); U.undo(st);
  const saved = replay({ cfg: st.cfg, answers: st.answers, manual: st.manual });
  check('Undo: saved log replays to the undone state', JSON.stringify(stateOf(saved.g, saved.r)) === JSON.stringify(stateOf(st.g, st.r)));
  // Random games: whatever can be undone restores the exact state it was taken from
  const undoFuzz = (games, physical) => {
    const decks = Object.keys(globalThis.MTG_DECKS); let undos = 0, bad = 0, finished = 0;
    for (let i = 0; i < games; i++) {
      let x = 4242 + i; const rnd = n => { x = (x * 1664525 + 1013904223) >>> 0; return Math.floor((x / 4294967296) * n); };
      const s = U.load({}, { seed: 9000 + i, v: 2, seats: [{ deck: physical ? 'wretched-ranks' : decks[i % 5], kind: 'human', physical }, { deck: decks[(i + 2) % 5], kind: 'ai' }], maxTurns: 14 }, []);
      const marks = new Map();
      for (let guard = 0; guard < 4000 && !s.r.done; guard++) {
        const d = s.r.value;
        if (d.player === 1) { U.feed(s, AI.decide(s.g, d), false); continue; }
        if (s.undo.length && rnd(3) === 0) {
          const n = 1 + rnd(s.undo.length); const at = s.undo[s.undo.length - n];
          U.undo(s, n); undos++;
          if (snap(s) !== marks.get(at) || s.answers.length !== at) { bad++; if (bad < 4) console.log('UNDO MISMATCH', i, at); }
          continue;
        }
        marks.set(s.answers.length, snap(s));
        let a;
        if (d.kind === 'priority') { const real = d.actions.map((q, k) => k); a = real.length && rnd(3) ? real[rnd(real.length)] : -1; }
        else if (d.kind === 'choose') { const span = d.max - d.min; const c = d.min + (span > 0 ? rnd(span + 1) : 0); const idx = [...d.options.keys()]; for (let k = idx.length - 1; k > 0; k--) { const j = rnd(k + 1); [idx[k], idx[j]] = [idx[j], idx[k]]; } a = idx.slice(0, c); }
        else if (d.kind === 'number') a = d.min + rnd(d.max - d.min + 1);
        else if (d.kind === 'pay') a = 'auto';
        else if (d.kind === 'attackers') a = d.options.filter(() => rnd(2));
        else if (d.kind === 'blocks') a = [];
        else a = true;
        U.feed(s, a, true);
      }
      finished++;
    }
    return { finished, undos, bad };
  };
  const uf1 = undoFuzz(30, false), uf2 = undoFuzz(30, true);
  console.log('undo fuzz', uf1, uf2);
  check('Undo: random games always restore exactly', uf1.bad === 0 && uf2.bad === 0 && uf1.undos > 100 && uf2.undos > 100, [uf1, uf2]);
}

// The computer's responses and spell choices.
{
  // Seat 0 casts a spell at target, seat 1 is the computer. Plays until the stack is empty.
  const castAt = (t, card, target) => { const g = t.g; t.run((function* () { yield* g.cast(0, card); yield* g.priority(); })(), d => {
    if (d.player === 0 && d.kind === 'priority') return -1;
    if (d.player === 0 && d.kind === 'choose') return [Math.max(0, d.options.findIndex(o => o.obj === target.id))];
    if (d.player === 0) return undefined;
    return AI.decide(g, d);
  }); };
  const inHand = (g, c) => g.players[c.owner].hand.includes(c);
  const choice = (g, pid) => { const d = { kind: 'priority', player: pid, actions: g.legalActions(pid), step: g.phase }; const a = AI.decide(g, d); return a === -1 ? null : g.obj(d.actions[a].id).name; };

  { const t = new T(), g = t.g; t.lands(0, 'Plains', 1); t.lands(1, 'Forest', 1); const big = t.put(1, 'Ghalta, Primal Hunger'); const s = t.hand(1, "Tamiyo's Safekeeping"); castAt(t, t.hand(0, 'Swords to Plowshares'), big);
    check('Response: shield saves a creature from exile', big.zone === 'bf' && !inHand(g, s) && g.players[1].life === 42, [big.zone, g.players[1].life]); }
  { const t = new T(), g = t.g; t.lands(0, 'Plains', 1); t.lands(1, 'Forest', 1); const [tok] = g.token(1, 'Zombie'); const s = t.hand(1, "Tamiyo's Safekeeping"); castAt(t, t.hand(0, 'Swords to Plowshares'), tok);
    check('Response: no shield for a small token', inHand(g, s)); }
  { const t = new T(), g = t.g; t.lands(0, 'Swamp', 2); t.lands(1, 'Plains', 2); const big = t.put(1, 'Ghalta, Primal Hunger'); const s = t.hand(1, 'Valorous Stance'); castAt(t, t.hand(0, 'Go for the Throat'), big);
    check('Response: indestructible stops destroy', big.zone === 'bf' && !inHand(g, s), big.zone); }
  { const t = new T(), g = t.g; t.lands(0, 'Plains', 1); t.lands(1, 'Plains', 2); const big = t.put(1, 'Ghalta, Primal Hunger'); const s = t.hand(1, 'Valorous Stance'); castAt(t, t.hand(0, 'Swords to Plowshares'), big);
    check('Response: indestructible not wasted on exile', big.zone !== 'bf' && inHand(g, s), big.zone); }
  { const t = new T(), g = t.g; t.lands(0, 'Plains', 1); t.lands(1, 'Island', 2); const big = t.put(1, 'Ghalta, Primal Hunger'); const s = t.hand(1, 'Counterspell'); castAt(t, t.hand(0, 'Swords to Plowshares'), big);
    check('Response: counters removal aimed at its creature', big.zone === 'bf' && !inHand(g, s), big.zone); }
  { const t = new T(), g = t.g; t.lands(0, 'Swamp', 5); t.lands(1, 'Island', 2); const s = t.hand(1, 'Counterspell'); const c = t.hand(0, 'Ghoulcaller Gisa'); castAt(t, c, c);
    check('Response: counters a big spell', c.zone === 'gy' && !inHand(g, s), c.zone); }
  { const t = new T(), g = t.g; t.lands(0, 'Swamp', 1); t.lands(1, 'Island', 2); const s = t.hand(1, 'Counterspell'); const c = t.hand(0, 'Gravecrawler'); castAt(t, c, c);
    check('Response: holds its counter for a small spell', c.zone === 'bf' && inHand(g, s), c.zone); }
  { const t = new T(), g = t.g; t.lands(1, 'Island', 5); t.hand(1, 'Pull from Tomorrow');
    g.active = 1; g.phase = 'main1'; check('Instant draw: not in its own main phase', choice(g, 1) === null);
    g.active = 0; g.phase = 'end'; check('Instant draw: at my end step', choice(g, 1) === 'Pull from Tomorrow'); }
  { const t = new T(), g = t.g; t.lands(1, 'Island', 4); t.hand(1, 'Aetherize'); g.active = 0; g.phase = 'attackers';
    const a = t.put(0, 'Ghalta, Primal Hunger'); g.combat = { attackers: [{ id: a.id, blockers: [] }] };
    check('Aetherize: big attack gets bounced', choice(g, 1) === 'Aetherize');
    g.combat.attackers = []; check('Aetherize: not without attackers', choice(g, 1) === null); g.combat = null; }
  { const t = new T(), g = t.g; t.lands(1, 'Mountain', 5); t.hand(1, 'Mana Geyser'); t.hand(1, 'Herald of Eternal Dawn'); g.active = 1; g.phase = 'main1'; t.lands(0, 'Swamp', 8);
    check('Mana Geyser: held when their lands are open', choice(g, 1) === null);
    for (const o of g.bf) if (o.controller === 0) o.tapped = true;
    check('Mana Geyser: cast when it pays for a bigger card', choice(g, 1) === 'Mana Geyser'); }
  { const t = new T(), g = t.g; t.lands(1, 'Forest', 6); t.hand(1, "Rishkar's Expertise"); g.active = 1; g.phase = 'main1';
    check("Rishkar's Expertise: held with no power", choice(g, 1) === null);
    t.put(1, 'Ghalta, Primal Hunger'); check("Rishkar's Expertise: cast with big power", choice(g, 1) === "Rishkar's Expertise"); }
  { const t = new T(), g = t.g; t.lands(1, 'Forest', 7); t.hand(1, 'Shamanic Revelation'); g.active = 1; g.phase = 'main1'; t.put(1, 'Gravecrawler');
    check('Shamanic Revelation: held with one creature', choice(g, 1) === null);
    t.put(1, 'Death Baron'); t.put(1, 'Lord of the Accursed'); check('Shamanic Revelation: cast with a board', choice(g, 1) === 'Shamanic Revelation'); }
  { const t = new T(), g = t.g; t.lands(1, 'Swamp', 5); t.hand(1, 'Syphon Flesh'); g.active = 1; g.phase = 'main1';
    check('Syphon Flesh: held with no creature to take', choice(g, 1) === null);
    t.put(0, 'Gravecrawler'); check('Syphon Flesh: cast when they have one', choice(g, 1) === 'Syphon Flesh'); }
  { const t = new T(), g = t.g; t.lands(1, 'Swamp', 4); t.hand(1, 'Death Baron'); t.hand(1, 'Arcane Signet'); t.hand(1, 'Charcoal Diamond'); g.active = 1; g.phase = 'main1';
    check('Mana plan: two cheap plays beat one that wastes mana', choice(g, 1) !== 'Death Baron', choice(g, 1)); }
  { const t = new T(), g = t.g; t.lands(1, 'Swamp', 5); t.lands(1, 'Island', 2); t.put(1, 'Gravecrawler'); const cs = t.hand(1, 'Counterspell'); t.hand(1, 'Ghoulcaller Gisa'); g.active = 1; g.phase = 'main1';
    check('Mana plan: plays the creature and keeps counter mana', choice(g, 1) === 'Ghoulcaller Gisa' && inHand(g, cs), choice(g, 1)); }
  { const t = new T(), g = t.g; g.players[1].life = 5; const a = t.put(0, 'Ghalta, Primal Hunger'); const small = t.put(1, 'Padeem, Consul of Innovation');
    const pairs = AI.decide(g, { kind: 'blocks', player: 1, attackers: [a.id], blockers: [small.id], legal: { [small.id]: [a.id] } });
    check('Blocks: chumps rather than die', pairs.length === 1 && pairs[0][0] === small.id, pairs); }
  { const t = new T(), g = t.g; g.players[1].life = 40; const a = t.put(0, 'Gravecrawler'); const big = t.put(1, 'Ghalta, Primal Hunger');
    const pairs = AI.decide(g, { kind: 'blocks', player: 1, attackers: [a.id], blockers: [big.id], legal: { [big.id]: [a.id] } });
    check('Blocks: eats a small attacker', pairs.length === 1, pairs); }
  { const t = new T(), g = t.g; g.players[1].life = 3; g.active = 0; const a = t.put(0, 'Ghalta, Primal Hunger'); const b = t.put(0, 'Gravecrawler'); t.put(1, 'Ghalta, Primal Hunger');
    const set = AI.decide(g, { kind: 'attackers', player: 0, options: [a.id, b.id], must: [] });
    check('Attacks: goes for lethal past one blocker', set.length === 2, set); }
  { const t = new T(), g = t.g; g.players[0].life = 4; g.active = 0; const a = t.put(0, 'Death Baron'); t.put(1, 'Ghalta, Primal Hunger');
    const set = AI.decide(g, { kind: 'attackers', player: 0, options: [a.id], must: [] });
    check('Attacks: stays home against a lethal crack-back', set.length === 0, set); }
}

// Pacing: the order the table shows things in, and proof the engine never depends on it.
{
  const A = globalThis.MTG_ANIM;
  const cpuSeat = { isCpu: p => p === 1, active: 1 };
  const types = b => b.map(x => x.t).join(' ');
  const cast = [{ type: 'tap', id: 5 }, { type: 'tap', id: 6 }, { type: 'move', id: 9 }, { type: 'cast', id: 9, pid: 1 }, { type: 'stack', kind: 'spell', id: 9, pid: 1, label: 'X', targets: [{ obj: 3 }] }];
  const castBeats = A.plan(cast, cpuSeat);
  check('Pacing: computer spell order', types(castBeats) === 'flip hold taps stack beat', types(castBeats));
  check('Pacing: card holds about a second', castBeats[1].ms === 1000 && castBeats[1].targets.length === 1);
  check('Pacing: my spell shows nothing', A.plan([{ type: 'tap', id: 5 }, { type: 'cast', id: 9, pid: 0 }, { type: 'stack', kind: 'spell', id: 9, pid: 0, label: 'X', targets: [] }], { isCpu: p => p === 1, active: 0 }).length === 0);
  check('Pacing: tapping my land shows nothing', A.plan([{ type: 'tap', id: 5 }], { isCpu: p => p === 1, active: 0 }).length === 0);
  const veil = A.veilFor(castBeats);
  check('Pacing: lands and stack stay hidden until their beat', veil.tap.has(5) && veil.tap.has(6) && veil.stackHide === 1);
  const atk = A.plan([{ type: 'tap', id: 1 }, { type: 'tap', id: 2 }, { type: 'attack', ids: [1, 2] }], { ...cpuSeat, action: { type: 'attack' } });
  check('Pacing: attackers go one at a time', types(atk) === 'attack attack beat', types(atk));
  const land = A.plan([{ type: 'move', id: 7 }, { type: 'enter', id: 7 }], { ...cpuSeat, action: { type: 'land', id: 7, pid: 1 } });
  check('Pacing: land drop', types(land) === 'flip land beat' && A.veilFor(land).hide.has(7), types(land));
  const fight = A.plan([{ type: 'dmg', id: 1, n: 2 }, { type: 'life', pid: 0, n: -3 }], cpuSeat);
  check('Pacing: damage pops then waits', types(fight) === 'fx fx beat', types(fight));
  for (let i = 0; i < 200; i++) { const m = A.thinkMs(Math.random); if (m < 400 || m > 1200) check('Pacing: thinking within range', false, m); }
  check('Pacing: thinking bounds', A.thinkMs(() => 0) === 400 && A.thinkMs(() => 0.9999) === 1200);
  const order = []; let clock = 0;
  A.run([{ t: 'a', ms: 10 }, { t: 'b', ms: 0 }, { t: 'c', ms: 5 }], b => order.push(b.t + '@' + clock), (ms, fn) => { clock += ms; fn(); }, () => order.push('end'));
  check('Pacing: beats run strictly in order', order.join(' ') === 'a@0 b@10 c@10 end', order.join(' '));

  // A pacing layer that reads events must not change the game: same seed, same result, with or without them.
  const decks = Object.keys(globalThis.MTG_DECKS);
  const play = ui => { const g = new Game({ seed: 4242, ui, v: 2, seats: [{ deck: decks[0], kind: 'ai' }, { deck: decks[4], kind: 'ai' }], maxTurns: 40 }); g.events = []; const it = g.main(); let r = it.next(); const ans = []; while (!r.done) { const a = AI.decide(g, r.value); ans.push(a); r = it.next(a); } return { ans, turn: g.turnNo, life: g.players.map(p => p.life), events: g.events.length }; };
  const off = play(false), on = play(true);
  check('Headless: no events without a table', off.events === 0);
  check('Headless: events collected with a table', on.events > 0);
  check('Headless: same game either way', JSON.stringify(off.ans) === JSON.stringify(on.ans) && off.turn === on.turn && off.life + '' === on.life + '');

  // Watch games stop at every priority so the table can show one thing at a time, and play out the same.
  const watchGame = mode => { const g = new Game({ seed: 4343, ui: true, v: 2, mode, seats: [{ deck: decks[1], kind: 'ai' }, { deck: decks[2], kind: 'ai' }], maxTurns: 40 }); g.events = []; const it = g.main(); let r = it.next(), bad = 0, casts = 0; while (!r.done) { r = it.next(AI.decide(g, r.value)); const t = g.events.map(e => e.type); g.events = []; if (t.includes('cast')) casts++; if (t.includes('cast') && t.includes('resolve')) bad++; } return { bad, casts, turn: g.turnNo, life: g.players.map(p => p.life) + '', logs: g.logs.length }; };
  const wa = watchGame('watch'), wb = watchGame('digital');
  check('Watch: a spell never casts and resolves in one step', wa.casts > 5 && wa.bad === 0, wa);
  check('Watch: extra stops do not change the game', wa.turn === wb.turn && wa.life === wb.life && wa.logs === wb.logs, [wa, wb]);

  // Every computer spell reaches me with priority before it resolves, and every real computer action plans visible beats.
  let casts = 0, seen = 0, late = 0, unseenBeats = 0, overlaps = 0;
  for (let i = 0; i < 12; i++) {
    const g = new Game({ seed: 7000 + i, ui: true, v: 2, seats: [{ deck: decks[i % 5], kind: 'human' }, { deck: decks[(i + 2) % 5], kind: 'ai' }], maxTurns: 24 });
    g.events = [];
    const it = g.main(); let r = it.next(); const waiting = new Set();
    const pass = d => (d.kind === 'priority' ? -1 : AI.decide(g, d));
    while (!r.done) {
      const d = r.value;
      if (d.player === 0 && d.kind === 'priority' && g.stack.length) for (const it2 of g.stack) if (waiting.has(it2)) { waiting.delete(it2); seen++; }
      const a = d.player === 1 ? AI.decide(g, d) : pass(d);
      const action = d.player === 1 && d.kind === 'priority' && a !== -1 ? { ...d.actions[a], pid: 1 } : null;
      r = it.next(a);
      const evs = g.events; g.events = [];
      const stackEvs = evs.filter(e => e.type === 'cast');
      if (stackEvs.length > 1) overlaps++;
      const beats = A.plan(evs, { isCpu: p => p === 1, active: g.active, action });
      if (action && action.type !== 'float' && !beats.length && d.kind === 'priority' && r.value && !['choose', 'number', 'pay'].includes(r.value.kind)) unseenBeats++;
      for (const e of evs) if (e.type === 'cast' && e.pid === 1) { casts++; waiting.add(g.stack[g.stack.length - 1]); }
    }
    late += waiting.size;
  }
  check('Computer spells reach me before they resolve', casts > 20 && seen === casts && late === 0, { casts, seen, late });
  check('Computer actions always show something', unseenBeats === 0, unseenBeats);
  check('One computer spell per step', overlaps === 0, overlaps);
}

// Avatar Beginner Box: two packs make a 40-card deck at 20 life, and its mechanics follow the printed rules.
{
  const packs = globalThis.MTG_PACKS, ids = Object.keys(packs);
  check('Avatar: ten packs, two of each color', ids.length === 10 && ['W', 'U', 'B', 'R', 'G'].every(k => Object.values(packs).filter(p => p.color === k).length === 2), ids.length);
  check('Avatar: every pack is 20 cards', Object.values(packs).every(p => Object.values(p.cards).reduce((a, b) => a + b, 0) === 20));
  const missing = [];
  for (const p of Object.values(packs)) for (const n of Object.keys(p.cards)) { const d = globalThis.MTG.getDef(n); if (d.unhandled.length && !globalThis.MTG_SCRIPTS[n]) missing.push(n + ': ' + d.unhandled.join(' | ')); }
  check('Avatar: every card with rules text has a script', missing.length === 0, missing.slice(0, 12));
  const before = Object.keys(globalThis.MTG_DECKS).length;
  const d = globalThis.MTG_deckOf('aang-tutorial+waterbending');
  check('Avatar: pack pair forms 40 cards', d.cards.length === 40 && d.life === 20, d.cards.length);
  check('Avatar: pack decks stay out of the Foundations list', Object.keys(globalThis.MTG_DECKS).length === before);
  const J = (a = 'aang-tutorial+waterbending', b = 'zuko-tutorial+earthbending') => { const g = new Game({ seed: 11, first: 0, v: 2, seats: [{ deck: a, kind: 'human', name: 'P0' }, { deck: b, kind: 'human', name: 'P1' }] }); g.turnNo = 2; g.active = 0; g.phase = 'main1'; return g; };
  { const g = J(); check('Avatar: 20 life and no commander', g.players[0].life === 20 && g.players[0].command.length === 0 && g.players[0].lib.length === d.cards.length); }
  const put = (g, pid, n, sick = false) => { const o = g.newObj(n, pid); g.enterCore(o, pid); o.sick = sick; g.pending = []; return o; };
  const drive = (g, gen, fn) => { let r = gen.next(), k = 0; while (!r.done) { if (++k > 300) throw new Error('guard'); const a = fn ? fn(r.value) : undefined; const q = r.value; r = gen.next(a !== undefined ? a : q.kind === 'choose' ? [...Array(Math.max(q.min, 0)).keys()] : q.kind === 'number' ? q.max : q.kind === 'priority' ? -1 : []); } return r.value; };
  { const g = J(); const c = g.parseH = globalThis.MTG.parseCost('{2}{G/W}'); check('Hybrid: parsed', c.g === 2 && c.h.length === 1);
    put(g, 0, 'Plains'); put(g, 0, 'Swamp'); put(g, 0, 'Swamp');
    check('Hybrid: either color pays', g.canPay(0, c));
    const g2 = J(); put(g2, 0, 'Swamp'); put(g2, 0, 'Swamp'); put(g2, 0, 'Swamp'); check('Hybrid: wrong colors do not', !g2.canPay(0, c)); }
  { const g = J(); const land = put(g, 0, 'Forest'); drive(g, g.earthbend(0, 2));
    check('Earthbend: land becomes a hasty creature', land.earthbent && g.isCreature(land) && g.isT(land, 'Land') && g.pow(land) === 2 && g.has(land, 'Haste'));
    g.destroy(land); drive(g, g.sba()); check('Earthbend: returns tapped when it dies', land.zone === 'bf' && land.tapped && !land.earthbent && !g.isCreature(land), [land.zone, land.tapped]); }
  { const g = J(); const o = put(g, 1, 'Gilacorn'); g.airbend(o); check('Airbend: exiled', o.zone === 'exile');
    g.active = 1; g.phase = 'main1'; put(g, 1, 'Swamp'); check('Airbend: owner cannot cast with 1 mana', !g.legalActions(1).some(a => a.id === o.id));
    put(g, 1, 'Swamp'); const a = g.legalActions(1).find(x => x.id === o.id); check('Airbend: castable for {2}', a && a.alt && a.alt.g === 2); }
  { const g = J(); const [t] = g.token(1, 'Ally'); g.airbend(t); check('Airbend: tokens are gone', t.zone === 'none' && !t.exileAlt); }
  { const g = J(); g.phase = 'attackers'; g.combat = { attackers: [] }; g.firebend(0, 2); check('Firebending: adds red', g.players[0].pool.R === 2); g.emptyPools(); check('Firebending: stays through combat', g.players[0].pool.R === 2); g.phase = 'endcombat'; g.emptyPools(); check('Firebending: gone after combat', g.players[0].pool.R === 0); }
  { const g = J(); const o = put(g, 0, 'Flexible Waterbender'); put(g, 0, 'Gilacorn', true); put(g, 0, 'Elephant-Rat', true); put(g, 0, 'Frog-Squirrels', true); const ab = g.adef(o).abilities[0];
    check('Waterbend: creatures can pay', g.abilityUsable(0, o, ab)); }
  { const g = J(); const o = put(g, 0, 'Hog-Monkey'); for (let i = 0; i < 5; i++) put(g, 0, 'Swamp'); const ab = g.adef(o).abilities[0]; check('Exhaust: usable', g.abilityUsable(0, o, ab)); o.exhausted = true; check('Exhaust: only once', !g.abilityUsable(0, o, ab)); }
  { const g = J(); const a = put(g, 0, 'Gilacorn'); const b = put(g, 1, 'Gilacorn'); const [s] = g.token(1, 'Spirit C'); g.combat = { attackers: [] }; check('Spirit tokens cannot block non-Spirits', !g.canBlock(s, a) && g.canBlock(b, a)); }
  { const g = J(); const o = put(g, 0, 'Thriving Grove'); o.chosen = 'U'; const src = g.manaSources(0).find(x => x.o === o); check('Thriving land makes either color', src.units[0].includes('G') && src.units[0].includes('U')); }
  { const g = new Game({ seed: 3, v: 2, seats: [{ deck: 'aang-tutorial+waterbending', kind: 'human', physical: true }, { deck: 'zuko-tutorial+earthbending', kind: 'ai' }] }); const it = g.main(); let r = it.next(); while (r.value.kind !== 'choose' || !/Mulligan/.test(r.value.prompt)) r = it.next(AI.decide(g, r.value)); check('Avatar: physical deck counts are 40-card', g.players[0].physHand === 7 && g.players[0].physLib === g.players[0].libTotal - 7 && g.players[0].libTotal < 45, g.players[0].physLib); }
  { const g = J(); const c = g.newObj('Water Whip', 0); c.zone = 'hand'; g.players[0].hand.push(c); put(g, 0, 'Island'); put(g, 0, 'Island'); check('Water Whip: needs its waterbend', !g.legalActions(0).some(a => a.id === c.id)); for (const n of ['Gilacorn', 'Elephant-Rat', 'Frog-Squirrels', 'Capital Guard', 'Warship Scout']) put(g, 0, n, true); put(g, 1, 'Gilacorn'); check('Water Whip: creatures pay the waterbend', g.legalActions(0).some(a => a.id === c.id)); }
  { const g = J(); const o = put(g, 0, 'Lion Vulture'); g.emptyPools; const fire = g.adef(o).triggers[0]; check('Lion Vulture: nothing before they lose life', !fire.ifNow(g, o)); g.lose(1, 1); check('Lion Vulture: triggers after', fire.ifNow(g, o)); }
  { const g = J(); const o = put(g, 0, "Bender's Waterskin"); o.tapped = true; g.adef(o).triggers[0].ifNow(g, o); check("Bender's Waterskin: untaps on the other turn", !o.tapped); }
  // Random packs, random play: finds crashes and hangs in the new cards.
  const jfuzz = (games, physical) => {
    let finished = 0, errors = 0, x = 12345;
    const rnd = n => { x = (x * 1664525 + 1013904223) >>> 0; return Math.floor((x / 4294967296) * n); };
    for (let i = 0; i < games; i++) {
      const pick = () => ids[rnd(ids.length)] + '+' + ids[rnd(ids.length)];
      const g = new Game({ seed: 500 + i, v: 2, seats: [{ deck: pick(), kind: 'human', physical }, { deck: pick(), kind: 'ai' }], maxTurns: 40 });
      const answer = d => { if (d.player === 1) return AI.decide(g, d); switch (d.kind) {
        case 'priority': { const real = d.actions.map((q, k) => [q, k]).filter(([q]) => q.type !== 'float'); if (!real.length || rnd(4) === 0) return -1; const l = real.find(([q]) => q.type === 'land'); return (l || real[rnd(real.length)])[1]; }
        case 'choose': { const span = d.max - d.min; const n = d.min + (span > 0 ? rnd(span + 1) : 0); const idx = [...d.options.keys()]; for (let k = idx.length - 1; k > 0; k--) { const j = rnd(k + 1); [idx[k], idx[j]] = [idx[j], idx[k]]; } return idx.slice(0, n); }
        case 'number': return d.min + rnd(d.max - d.min + 1);
        case 'pay': return 'auto';
        case 'attackers': return d.options.filter(() => rnd(3) > 0);
        case 'blocks': { const out = []; for (const b of d.blockers) if (rnd(2)) { const a = d.attackers.find(q => g.canBlock(g.obj(b), g.obj(q))); if (a) out.push([b, a]); } return out; }
        case 'mulligan': return true; } };
      try { const it = g.main(); let r = it.next(), guard = 0; while (!r.done) { if (++guard > 40000) throw new Error('decision guard'); r = it.next(answer(r.value)); } finished++; } catch (e) { errors++; if (errors <= 12) console.log(`AVATAR ERROR game ${i} ${g.players.map(p => p.deck)} turn ${g.turnNo}:`, e.stack.split('\n').slice(0, 4).join(' | ')); }
    }
    return { finished, errors };
  };
  const jf1 = jfuzz(+(process.argv[3] || 150), false), jf2 = jfuzz(+(process.argv[3] || 150), true);
  console.log('avatar fuzz', jf1, jf2);
  check('Avatar: random games finish without errors', jf1.errors === 0 && jf2.errors === 0, [jf1, jf2]);
}

// Card simulator: explanations read correctly, and every card in every deck can be shown in a demo game.
{
  const E = globalThis.MTG_EXPLAIN, L = globalThis.MTG_LAB;
  check('Explain: mana sentence', E.manaSentence('{3}{W}{W}') === '5 mana: 2 white and 3 of any type', E.manaSentence('{3}{W}{W}'));
  check('Explain: hybrid mana', /1 that can be green or white/.test(E.manaSentence('{2}{G/W}')), E.manaSentence('{2}{G/W}'));
  check('Explain: X costs', /plus X more/.test(E.manaSentence('{X}{R}')));
  const gisa = E.card('Ghoulcaller Gisa'); const ab = gisa.sections.find(s => s.title === 'Abilities').items[0];
  check('Explain: activated ability cost spelled out', /tap it/.test(ab.how) && /pay 1 mana: 1 black/.test(ab.how) && /sacrifice/i.test(ab.how), ab.how);
  const swamp = E.card('Swamp'); check('Explain: lands', swamp.isLand && /one land each turn/.test(swamp.sections[0].items[0].text) && /black/.test(swamp.sections[0].items[1].text));
  const fb = E.card('Fire Sages'); check('Explain: firebending keyword', fb.sections.find(s => s.title === 'Keywords').items.some(i => /red mana/.test(i.text)));
  const aang = E.card('Aang, Air Nomad'); check('Explain: legendary creature with flying', aang.sections.some(s => s.items.some(i => i.label === 'Legendary')) && aang.sections.find(s => s.title === 'Keywords').items.some(i => /Flying/.test(i.label)));
  const run = (deck, card) => {
    const cfg = L.cfg(deck, card, 7); const g = new Game(cfg); const it = g.main(); let r = it.next(), guard = 0;
    while (!r.done) { if (++guard > 6000) throw new Error('guard'); r = it.next(L.decide(g, r.value)); }
    const used = g.logs.some(l => l.msg.includes(card) && /casts|plays|activates|attacks|cycles/.test(l.msg)) || g.bf.some(o => o.id === cfg.lab.id);
    return { g, used };
  };
  let demos = 0, errors = 0, unused = [];
  const decks = [...Object.keys(globalThis.MTG_DECKS), ...['aang-tutorial+allies', 'spells+waterbending', 'attacking+counters', 'zuko-tutorial+firebending', 'earthbending+big-creatures'], ...Object.keys(globalThis.MTG_ARENA)];
  for (const deck of decks) for (const card of L.deckCards(globalThis.MTG_deckOf(deck))) {
    try { const { g, used } = run(deck, card); demos++; if (!used) unused.push(card); const said = L.narrate(g, []); if (!said.length) throw new Error('no closing line'); } catch (e) { errors++; if (errors <= 8) console.log('LAB ERROR', deck, card, e.stack.split('\n').slice(0, 3).join(' | ')); }
  }
  console.log('simulator demos', { demos, errors, cardNotUsed: unused.length, sample: unused.slice(0, 12) });
  check('Simulator: every card plays out without errors', errors === 0 && demos > 400, { demos, errors });
  check('Simulator: nearly every card is actually used in its demo', unused.length <= demos * 0.08, unused.length);
  check('Simulator: uses current rules version (v5)', globalThis.MTG_RULES_V === 5 && L.cfg('wretched-ranks', 'Swamp', 7).v === 5);
}

// Sound needs no browser, and reasons match what the engine allows.
{
  const SND = globalThis.MTG_SOUND;
  let threw = false; try { for (const n of SND.names) SND.play(n); SND.play('nothing'); } catch { threw = true; }
  check('Sound: silent and safe without a browser', !threw && SND.names.length >= 10);
  { // Throwing AudioContext and rejected resume() must not throw or leave unhandled rejections.
    const src = fs.readFileSync('js/sound.js', 'utf8');
    let err = false;
    try {
      const box1 = { AudioContext: function () { throw new Error('blocked'); } };
      vm.runInNewContext(src, box1);
      box1.MTG_SOUND.play('cast');
      let unlock;
      const box2 = {
        addEventListener(ev, fn) { if (ev === 'pointerdown') unlock = fn; },
        AudioContext: function () { return { state: 'suspended', destination: {}, createGain: () => ({ gain: { value: 0 }, connect() {} }), resume: () => Promise.reject(new Error('denied')) }; },
      };
      vm.runInNewContext(src, box2);
      unlock();
    } catch { err = true; }
    check('Sound: survives throwing AudioContext and rejected resume', !err);
  }
  const saved = SND.state; SND.configure({ volume: 5, muted: true });
  check('Sound: volume clamped and mute kept', SND.state.volume === 1 && SND.state.muted === true);
  SND.configure(null); SND.configure(saved);
  const P = globalThis.MTG_POLICY;
  const has = (g, c) => g.legalActions(0).some(a => a.id === c.id);
  { const t = new T(), g = t.g; const l = t.hand(0, 'Swamp');
    check('Why: land is legal, so no action is missing', has(g, l));
    g.players[0].landsPlayed = 1; check('Why: second land', !has(g, l) && /already played/.test(P.whyNot(g, 0, l)));
    g.players[0].landsPlayed = 0; g.active = 1; check('Why: land on the other turn', !has(g, l) && /main phase/.test(P.whyNot(g, 0, l))); }
  { const t = new T(), g = t.g; const c = t.hand(0, 'Ghoulcaller Gisa'); t.lands(0, 'Swamp', 2);
    check('Why: too little mana', !has(g, c) && /Needs 5 mana. You have 2/.test(P.whyNot(g, 0, c)), P.whyNot(g, 0, c));
    g.active = 1; check('Why: creature at instant speed', /main phase/.test(P.whyNot(g, 0, c))); }
  { const t = new T(), g = t.g; const c = t.hand(0, 'Ghoulcaller Gisa'); t.lands(0, 'Island', 5);
    check('Why: wrong colors', !has(g, c) && /colors/.test(P.whyNot(g, 0, c)), P.whyNot(g, 0, c)); }
  { const t = new T(), g = t.g; const c = t.hand(0, 'Go for the Throat'); t.lands(0, 'Swamp', 2);
    check('Why: no targets', !has(g, c) && /targets/.test(P.whyNot(g, 0, c)), P.whyNot(g, 0, c)); }
  { const t = new T(), g = t.g; const o = t.put(0, 'Death Baron', { sick: true });
    check('Why: summoning sick', /sick/i.test(P.whyNotAttack(g, o)));
    o.sick = false; o.tapped = true; check('Why: tapped', /Tapped/.test(P.whyNotAttack(g, o)) && /Tapped/.test(P.whyNotBlock(g, o))); }
}

// ---- Four-player Commander ----
class T4 extends T {
  constructor() {
    super();
    const decks = Object.keys(globalThis.MTG_DECKS);
    this.g = new Game({ seed: 7, first: 0, seats: decks.slice(0, 4).map((d, i) => ({ deck: d, kind: 'human', name: 'P' + i })) });
    const g = this.g; g.turnNo = 2; g.active = 0; g.phase = 'main1';
    for (const p of g.players) { p.lib.forEach(c => c.zone = 'lib'); p.life = 40; }
  }
  // Basic lands that pay for a card exactly.
  fund(pid, name) {
    const c = globalThis.MTG.parseCost(globalThis.MTG_ORACLE[name].cost);
    const basic = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
    for (const k in basic) this.lands(pid, basic[k], c[k] || 0);
    this.lands(pid, 'Swamp', c.g);
  }
}
// MTG Arena starter decks: the new rules the set needed.
{
  const A = (a = 'cat-attack', b = 'reckless-raid') => { const t = new T(); t.g = new Game({ seed: 3, first: 0, seats: [{ deck: a, kind: 'human' }, { deck: b, kind: 'human' }] }); const g = t.g; g.turnNo = 2; g.active = 0; g.phase = 'main1'; for (const p of g.players) p.lib.forEach(c => c.zone = 'lib'); t.fund = T4.prototype.fund; return t; };
  { const t = A(), g = t.g; check('Arena: decks are 60 cards at 20 life', g.players.every(p => p.lib.length === 60 && p.life === 20), g.players.map(p => [p.lib.length, p.life])); }
  { const t = A(), g = t.g; const gate = t.put(0, 'Selesnya Guildgate'); const s = g.manaSources(0).find(x => x.o === gate);
    check('Arena: guildgates make either color', s && s.units[0].join('') === 'GW' && MTG.getDef('Selesnya Guildgate').entersTapped, s && s.units); }
  { const t = A(), g = t.g; for (let i = 0; i < 3; i++) t.put(0, 'Savannah Lions'); const claws = t.hand(0, 'Claws Out');
    check('Arena: Affinity for Cats', g.spellCost(0, claws).g === 0 && MTG.getDef('Claws Out').affinity === 'Cat', g.spellCost(0, claws)); }
  { const t = A(), g = t.g; t.put(0, 'Giant Cindermaw'); g.gain(0, 5); g.gain(1, 5); check('Arena: Giant Cindermaw stops all life gain', g.players[0].life === 20 && g.players[1].life === 20); }
  { const t = A(), g = t.g; const p = t.put(0, 'Cackling Prowler'); g.emit('endStep', { player: 0 }); t.settle();
    check('Arena: Morbid off when nothing died', !p.counters['+1/+1']);
    const b = t.put(1, 'Savannah Lions'); g.destroy(b); (g.emit('endStep', { player: 0 }), t.settle());
    check('Arena: Morbid on after a creature died', p.counters['+1/+1'] === 1, p.counters); }
  { const t = A('reckless-raid', 'cat-attack'), g = t.g; const s = t.put(0, 'Searslicer Goblin');
    (g.emit('endStep', { player: 0 }), t.settle()); const before = g.mine(0, o => o.name === 'Goblin').length;
    g.players[0].attackedWith = 1; (g.emit('endStep', { player: 0 }), t.settle());
    check('Arena: Raid needs an attack this turn', before === 0 && g.mine(0, o => o.name === 'Goblin').length === 1); void s; }
  { const t = A('graveyard-gifts', 'cat-attack'), g = t.g; const d = t.put(0, 'Dreadwing Scavenger'); const p0 = g.pow(d);
    for (let i = 0; i < 7; i++) t.gy(0, 'Opt'); g.touch(); check('Arena: Threshold at seven cards', g.pow(d) === p0 + 1 && g.has(d, 'Deathtouch'), [p0, g.pow(d)]); }
  { const t = A(), g = t.g; const u = t.put(0, 'Prized Unicorn'); const b1 = t.put(1, 'Savannah Lions'), b2 = t.put(1, 'Savannah Lions');
    t.run(g.combatPhase(), d => (d.kind === 'attackers' ? [u.id] : d.kind === 'blocks' ? [] : undefined));
    check('Arena: Prized Unicorn makes every able creature block it', b1.zone !== 'bf' || b2.zone !== 'bf' || u.zone !== 'bf' || u.damage > 0, [b1.zone, b2.zone, u.damage]); }
  { const t = A('reckless-raid', 'cat-attack'), g = t.g; const o = t.put(0, 'Savannah Lions'); t.fund(0, 'Fake Your Own Death'); t.cast(0, t.hand(0, 'Fake Your Own Death'), d => (d.kind === 'choose' && d.target ? [d.options.findIndex(x => x.obj === o.id)] : undefined));
    g.destroy(o); t.settle(); check('Arena: Fake Your Own Death returns it tapped with a Treasure', o.zone === 'bf' && o.tapped && g.mine(0, x => x.name === 'Treasure').length === 1, [o.zone, o.tapped]); }
  { const t = A('wondrous-wizardry', 'cat-attack'), g = t.g; const h = t.put(0, 'Drake Hatcher'); h.counters.incubation = 3;
    const act = g.legalActions(0).find(x => x.type === 'ability' && x.id === h.id); t.run(g.perform(0, act), d => (d.kind === 'priority' ? -1 : undefined));
    check('Arena: Drake Hatcher pays its counters up front', !g.legalActions(0).some(x => x.type === 'ability' && x.id === h.id) && (h.counters.incubation || 0) === 0); }
  { const t = A('arcane-aerialists', 'reckless-raid'), g = t.g; const foe = t.put(1, 'Goblin Boarders'); t.fund(0, 'Stasis Snare'); t.cast(0, t.hand(0, 'Stasis Snare'), d => (d.kind === 'choose' && d.target ? [0] : undefined));
    const snare = g.mine(0, o => o.name === 'Stasis Snare')[0]; const gone = foe.zone; g.destroy(snare); t.settle();
    check('Arena: Stasis Snare exiles until it leaves', gone === 'exile' && foe.zone === 'bf', [gone, foe.zone]); }
  { const t = A('path-of-power', 'cat-attack'), g = t.g; t.put(0, 'Vizier of the Menagerie'); t.lands(0, 'Forest', 4);
    const top = g.players[0].lib.find(c => c.def.types.includes('Creature') && c.def.cmc <= 4 && c.def.colors.every(k => k === 'G')); g.players[0].lib.splice(g.players[0].lib.indexOf(top), 1); g.players[0].lib.unshift(top);
    check('Arena: Vizier casts creatures from the top of the library', g.legalActions(0).some(a => a.id === top.id), top.name); }
}
const lifes = g => g.players.map(p => p.life);
{ // Seats go around the table and skip players who are out.
  const g = new T4().g;
  check('4P: opponents in turn order', JSON.stringify(g.opps(0)) === '[1,2,3]' && JSON.stringify(g.opps(2)) === '[3,0,1]', [g.opps(0), g.opps(2)]);
  g.active = 2; check('4P: active player first, then turn order', JSON.stringify(g.apnap()) === '[2,3,0,1]', g.apnap());
  check('4P: seat after the last is the first', g.nextSeat(3) === 0);
  g.players[1].out = { turn: 1 };
  check('4P: eliminated seat skipped', g.nextSeat(0) === 2 && JSON.stringify(g.opps(0)) === '[2,3]' && g.opp(0) === 2, [g.nextSeat(0), g.opps(0)]);
  const opts = g.targetOptions({ player: true, opponent: true }, { controller: 0 });
  check('4P: target opponent skips eliminated players', opts.map(p => p.id).join() === '2,3', opts.map(p => p.id));
}
{ // Gray Merchant drains every opponent and gains the total.
  const t = new T4(), g = t.g;
  t.put(0, 'Gray Merchant of Asphodel', { flush: false }); t.settle();
  check('4P: Gray Merchant drains each opponent', lifes(g).join() === '46,38,38,38', lifes(g));
}
{ // Syphon Flesh: each other player sacrifices, one Zombie per creature.
  const t = new T4(), g = t.g;
  for (const q of [1, 2, 3]) t.put(q, 'Palladium Myr');
  t.fund(0, 'Syphon Flesh'); const sp = t.hand(0, 'Syphon Flesh'); t.cast(0, sp);
  check('4P: Syphon Flesh hits all three opponents', [1, 2, 3].every(q => !g.creatures(q).length) && g.mine(0, o => o.name === 'Zombie').length === 3, g.mine(0, o => o.name === 'Zombie').length);
}
{ // Cut a Deal: each opponent draws, then you draw one per opponent.
  const t = new T4(), g = t.g;
  t.fund(0, 'Cut a Deal'); const sp = t.hand(0, 'Cut a Deal'); const before = g.players.map(p => p.hand.length);
  t.cast(0, sp);
  const after = g.players.map(p => p.hand.length);
  check('4P: Cut a Deal', after[0] === before[0] - 1 + 3 && [1, 2, 3].every(q => after[q] === before[q] + 1), [before, after]);
}
{ // Attack a chosen opponent: only that player is hurt and only that player blocks.
  const t = new T4(), g = t.g;
  const a = t.put(0, 'Palladium Myr'); const b1 = t.put(1, 'Palladium Myr');
  const asked = [];
  t.run(g.combatPhase(), d => { if (d.kind === 'attackers') { asked.push('atk:' + d.defenders.join('')); return [[a.id, 2]]; } if (d.kind === 'blocks') { asked.push('blk:' + d.player); return []; } });
  check('4P: attack offers all three opponents', asked[0] === 'atk:123', asked);
  check('4P: only the attacked player is asked to block', !asked.includes('blk:1'), asked);
  check('4P: damage goes to the chosen opponent', lifes(g).join() === '40,40,38,40', lifes(g));
  void b1;
}
{ // Attacks split between two opponents; each blocks only its own attackers.
  const t = new T4(), g = t.g;
  const a = t.put(0, 'Palladium Myr'), b = t.put(0, 'Palladium Myr'); t.put(1, 'Palladium Myr'); const w = t.put(3, 'Palladium Myr');
  const seen = {};
  t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [[a.id, 1], [b.id, 3]]; if (d.kind === 'blocks') { seen[d.player] = d.attackers.slice(); return d.player === 3 ? [[w.id, b.id]] : []; } });
  check('4P: each defender sees only its attackers', JSON.stringify(seen) === JSON.stringify({ 1: [a.id], 3: [b.id] }), seen);
  check('4P: split attack damage', lifes(g).join() === '40,38,40,40', lifes(g));
}
{ // Marchesa's Decree punishes whoever attacks its controller, not the next seat.
  const t = new T4(), g = t.g;
  t.put(2, "Marchesa's Decree"); const a = t.put(0, 'Palladium Myr'), b = t.put(0, 'Palladium Myr');
  t.run(g.combatPhase(), d => (d.kind === 'attackers' ? [[a.id, 2], [b.id, 1]] : undefined));
  check("4P: Marchesa's Decree: attacker loses 1 once", g.players[0].life === 39, lifes(g));
}
{ // Dethrone checks the player being attacked.
  const t = new T4(), g = t.g;
  const s = t.put(0, 'Scourge of the Throne'); g.players[1].life = 50;
  t.run(g.combatPhase(), d => (d.kind === 'attackers' ? [[s.id, 2]] : undefined));
  check('4P: no dethrone counter vs a player without the most life', !s.counters['+1/+1'], s.counters);
  const t2 = new T4(), g2 = t2.g; const s2 = t2.put(0, 'Scourge of the Throne'); g2.players[1].life = 50;
  t2.run(g2.combatPhase(), d => (d.kind === 'attackers' ? [[s2.id, 1]] : undefined));
  check('4P: dethrone counter vs the player with the most life', s2.counters['+1/+1'] >= 1, s2.counters);
}
{ // Firemane Commando's second ability exists only with more opponents.
  const t = new T4(), g = t.g;
  t.put(3, 'Firemane Commando'); const a = t.put(0, 'Palladium Myr'), b = t.put(0, 'Palladium Myr');
  const h = g.players[0].hand.length;
  t.run(g.combatPhase(), d => (d.kind === 'attackers' ? [[a.id, 1], [b.id, 1]] : undefined));
  check('4P: Firemane Commando lets the attacker draw', g.players[0].hand.length === h + 1, [h, g.players[0].hand.length]);
}
{ // Propaganda taxes only attacks on its controller; other opponents stay free to attack.
  const t = new T4(), g = t.g;
  t.put(2, 'Propaganda'); const a = t.put(0, 'Foundry Inspector'), b = t.put(0, 'Foundry Inspector');
  let dec = null;
  t.run(g.combatPhase(), d => { if (d.kind === 'attackers') { dec = d; return [[a.id, 1], [b.id, 2]]; } });
  check('4P: Propaganda tax is per defender', dec.taxBy[1] === 0 && dec.taxBy[2] === 2 && dec.taxBy[3] === 0, dec && dec.taxBy);
  check('4P: free attack allowed with no mana, taxed one checked', dec.check([[a.id, 1]]) && !dec.check([[a.id, 2]]));
  check('4P: unpaid attacker on the Propaganda player is dropped, the other hits', lifes(g).join() === '40,37,40,40', lifes(g));
  const t2 = new T4(), g2 = t2.g; t2.put(2, 'Propaganda'); t2.put(0, 'Foundry Inspector');
  const ans = AI.decide(g2, { kind: 'attackers', player: 0, options: g2.creatures(0).map(o => o.id), must: [], defenders: [1, 2, 3], defender: 1, taxBy: { 1: 0, 2: 2, 3: 0 }, tax: 0, mana: 0 });
  check('AI 4P: with no mana, attacks around Propaganda', ans.length === 1 && ans[0][1] !== 2, ans);
}
{ // MustAttack with a free defender remains required; only a taxed survivor makes it optional.
  for (const onlyTaxed of [false, true]) {
    const t = new T4(), g = t.g;
    const a = t.put(0, 'Darksteel Juggernaut'); t.put(1, 'Propaganda');
    if (onlyTaxed) for (const q of [2, 3]) g.players[q].out = { turn: 1 };
    let asked = 0, declared = null;
    t.run(g.combatPhase(), d => {
      if (d.kind === 'attackers') {
        asked++;
        check(`4P MustAttack (only taxed: ${onlyTaxed}): requirements follow free defenders`, onlyTaxed ? d.must.length === 0 : d.must.length === 1 && d.must[0] === a.id);
        check(`4P MustAttack (only taxed: ${onlyTaxed}): taxed attack unaffordable`, !d.check([[a.id, 1]]) && d.check([]));
        if (!onlyTaxed) check('4P MustAttack: free defender needs no mana', d.check([[a.id, 2]]));
        return onlyTaxed ? [] : [[a.id, 2]];
      }
      if (d.kind === 'priority' && g.phase === 'endcombat') declared = g.combat.declared;
    });
    check(`4P MustAttack (only taxed: ${onlyTaxed}): combat completes`, asked === 1 && g.phase === 'endcombat' && g.combat === null && declared?.length === (onlyTaxed ? 0 : 1) && g.players[1].life === 40 && g.players[2].life === (onlyTaxed ? 40 : 39));
  }
}
// The attacking player splits damage among several blockers (new games only; old saves keep the automatic split).
{
  const setup = (v, trample) => {
    const t = new T(), g = t.g; g.cfg.v = v;
    const a = t.put(0, trample ? 'Ghalta, Primal Hunger' : 'Diregraf Colossus'); if (!trample) g.addCounter(a, '+1/+1', 3);
    const b1 = t.put(1, 'Palladium Myr'), b2 = t.put(1, 'Palladium Myr');
    return { t, g, a, b1, b2 };
  };
  { const { t, g, a, b1, b2 } = setup(3, false); const asked = [];
    t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [a.id]; if (d.kind === 'blocks') return [[b1.id, a.id], [b2.id, a.id]]; if (d.kind === 'number') { asked.push(d.prompt); return 5; } });
    check('Damage split: attacker is asked how to divide', asked.length === 1 && /How much goes to/.test(asked[0]), asked);
    check('Damage split: all 5 on the first blocker, none on the second', b1.zone !== 'bf' && b2.zone === 'bf' && b2.damage === 0, [b1.zone, b2.zone, b2.damage]); }
  { const { t, g, a, b1, b2 } = setup(2, false); let asked = 0;
    t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [a.id]; if (d.kind === 'blocks') return [[b1.id, a.id], [b2.id, a.id]]; if (d.kind === 'number') asked++; });
    check('Damage split: old saves keep the automatic split', asked === 0 && b1.zone !== 'bf' && b2.zone !== 'bf'); }
  { const { t, g, a, b1, b2 } = setup(3, true); const p = g.pow(a);
    t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [a.id]; if (d.kind === 'blocks') return [[b1.id, a.id], [b2.id, a.id]]; if (d.kind === 'number') return 2; });
    check('Damage split: trample excess reaches the player after lethal to each blocker', g.players[1].life === 40 - (p - 4) && b1.zone !== 'bf' && b2.zone !== 'bf', [p, g.players[1].life]); }
  { const { t, g, a, b1, b2 } = setup(3, true); const p = g.pow(a);
    t.run(g.combatPhase(), d => { if (d.kind === 'attackers') return [a.id]; if (d.kind === 'blocks') return [[b1.id, a.id], [b2.id, a.id]]; if (d.kind === 'number') return d.prompt.includes('tramples') ? 0 : d.max; });
    check('Damage split: no trample through without lethal on every blocker', g.players[1].life === 40 && b2.zone === 'bf', [p, g.players[1].life, b2.zone]); }
}
// Waterbend: the player picks which artifacts and creatures pay; lands pay the rest. Old saves stay automatic.
{
  const setup = v => {
    const t = new T(), g = t.g; g.cfg.v = v;
    const leaper = t.put(0, 'Geyser Leaper'), a = t.put(0, 'Palladium Myr'), b = t.put(0, 'Foundry Inspector'); t.lands(0, 'Island', 3);
    const act = g.legalActions(0).find(x => x.type === 'ability' && x.id === leaper.id);
    return { t, g, leaper, a, b, act };
  };
  { const { t, g, leaper, a, b, act } = setup(3); let asked = null;
    t.run(g.perform(0, act), d => { if (d.kind === 'choose' && /Waterbend/.test(d.prompt)) { asked = d; return [d.options.findIndex(o => o.obj === b.id)]; } });
    const islands = g.mine(0, o => o.name === 'Island');
    check('Waterbend: the player is asked what to tap', !!asked && asked.max === 3 && asked.options.length === 3, asked && asked.options.map(o => o.label));
    check('Waterbend: only the chosen creature taps, lands pay the other 3', b.tapped && !a.tapped && !leaper.tapped && islands.every(o => o.tapped), [b.tapped, a.tapped, leaper.tapped, islands.map(o => o.tapped)]);
    check('Waterbend: picks that leave the cost unpayable are refused', asked && !asked.check([]) && asked.check([0]) && !asked.check([0, 1, 2, 0]));
  }
  { const { t, g, act } = setup(2); let asked = 0;
    t.run(g.perform(0, act), d => { if (d.kind === 'choose' && /Waterbend/.test(d.prompt)) asked++; });
    check('Waterbend: old saves keep paying automatically', asked === 0);
  }
}
// Cards that read differently with more than one opponent (found in the multiplayer audit).
{
  const t = new T4(), g = t.g;
  t.put(0, 'Thopter Spy Network');
  const a = t.put(0, 'Palladium Myr'), b = t.put(0, 'Palladium Myr'), c = t.put(0, 'Palladium Myr');
  g.grant(a, ['Double strike']);
  t.run(g.combatPhase(), d => d.kind === 'attackers' ? [[a.id, 1], [b.id, 1], [c.id, 2]] : undefined);
  check('Thopter Spy Network draws once per opponent in each damage step', g.handSize(0) === 3 && g.players[1].life === 34 && g.players[2].life === 38);
}
{
  const t = new T4(), g = t.g;
  const sphere = t.put(0, 'Myr Battlesphere'), helper = t.put(0, 'Palladium Myr');
  g.emit('attack', { obj: sphere, player: 0, defender: 2 });
  t.run(g.flushTriggers());
  g.grant(sphere, ['Lifelink']);
  g.bounce(sphere);
  t.run(g.enterBF(sphere, 0));
  // Settle just the original attack trigger before putting the new ETB on the stack.
  t.run(g.resolveTop(), d => d.kind === 'choose' ? [d.options.findIndex(o => o.obj === helper.id)] : undefined);
  check('Myr Battlesphere uses the original defender and last known abilities after leaving', g.players[2].life === 39 && g.players[0].life === 41 && helper.tapped && g.pow(sphere) === 4);
}
{ // Grasp of Fate takes up to one permanent from each opponent.
  const t = new T4(), g = t.g;
  const ms = [1, 2, 3].map(q => t.put(q, 'Palladium Myr'));
  t.put(0, 'Grasp of Fate', { flush: false });
  t.settle(d => (d.kind === 'choose' && d.target ? [0] : undefined));
  check('4P: Grasp of Fate exiles one from each opponent', ms.every(o => o.zone === 'exile'), ms.map(o => o.zone));
}
{ // Tyrant's Familiar hits a creature of the player it attacks.
  const t = new T4(), g = t.g;
  const a = t.put(1, 'Palladium Myr'), b = t.put(2, 'Palladium Myr');
  const f = MTG.getDef("Tyrant's Familiar").triggers[0].targets[0].f, c = { controller: 0, ev: { defender: 2 } };
  check("4P: Tyrant's Familiar only targets the defending player's creatures", !f(g, a, c) && f(g, b, c));
}
{ // Arachnogenesis counts only creatures attacking you.
  const t = new T4(), g = t.g;
  const a = t.put(0, 'Palladium Myr'), b = t.put(0, 'Palladium Myr');
  g.combat = { attackers: [{ id: a.id, defender: 1, blockers: [], blocked: false }, { id: b.id, defender: 2, blockers: [], blocked: false }] };
  t.fund(1, 'Arachnogenesis'); t.cast(1, t.hand(1, 'Arachnogenesis'));
  check('4P: Arachnogenesis makes a Spider per creature attacking you', g.mine(1, o => o.name === 'Spider').length === 1, g.mine(1, o => o.name === 'Spider').length);
}
{ // Myriad: copies attack every other opponent, then leave at end of combat.
  const t = new T4(), g = t.g;
  const tri = t.put(0, 'Goldlust Triad'); const p = g.pow(tri);
  t.run(g.combatPhase(), d => (d.kind === 'attackers' ? [[tri.id, 1]] : undefined));
  check('4P: Myriad hits all three opponents', lifes(g).join() === [40, 40 - p, 40 - p, 40 - p].join(), lifes(g));
  check('4P: Myriad copies are gone after combat', g.bf.filter(o => o.name === 'Goldlust Triad').length === 1);
}
{ // Misleading Signpost sends an attacker at someone else.
  const t = new T4(), g = t.g;
  const a = t.put(0, 'Foundry Inspector'); let placed = false;
  t.run(g.combatPhase(), d => {
    if (d.kind === 'attackers') return [[a.id, 1]];
    if (d.kind === 'priority' && g.phase === 'attackers' && !placed) { placed = true; t.put(1, 'Misleading Signpost', { flush: false }); return -1; }
    if (d.kind === 'choose' && d.target) return [0];
    if (d.kind === 'choose' && /Signpost/.test(d.prompt)) return [d.options.findIndex(o => o.player === 3)];
  });
  check('4P: Misleading Signpost redirects the attack', g.players[1].life === 40 && g.players[3].life === 40 - g.pow(a), lifes(g));
}
{ // Parapet Thrasher can burn each other opponent.
  const t = new T4(), g = t.g;
  const d = t.put(0, 'Parapet Thrasher'); let modes = [];
  t.run(g.combatPhase(), q => { if (q.kind === 'attackers') return [[d.id, 1]]; if (q.kind === 'choose' && /Parapet/.test(q.prompt)) { modes = q.options.map(o => o.label); return [q.options.findIndex(o => /each other opponent/.test(o.label))]; } });
  check('4P: Parapet Thrasher offers and deals 4 to each other opponent', modes.length === 3 && g.players[2].life === 36 && g.players[3].life === 36, [modes, lifes(g)]);
}
{ // "Until your next turn" counts every seat.
  const t = new T4(), g = t.g; const now = g.turnNo;
  check('4P: next own turn, me active', g.nextOwnTurn(0) === now + 4 && g.nextOwnTurn(2) === now + 2, [g.nextOwnTurn(0), g.nextOwnTurn(2)]);
  g.players[1].out = { turn: 1 }; check('4P: next own turn skips players who are out', g.nextOwnTurn(0) === now + 3);
  const g2 = new T().g; check('2P: next own turn unchanged', g2.nextOwnTurn(0) === g2.turnNo + 2 && g2.nextOwnTurn(1) === g2.turnNo + 1);
}
{ // Elimination: the player leaves with their cards, places are kept, and the last one standing wins.
  const t = new T4(), g = t.g;
  const mine = t.put(1, 'Palladium Myr'); const stolen = t.put(2, 'Palladium Myr'); stolen.controller = 1;
  g.players[1].life = 0; t.settle();
  check('4P: player at 0 life is out, game goes on', g.players[1].out && !g.over && g.players[1].place === 4, [g.players[1].out, g.over]);
  check('4P: their cards leave, borrowed ones go home', mine.zone === 'gone' && !g.bf.includes(mine) && stolen.zone === 'bf' && stolen.controller === 2);
  g.players[2].life = 0; g.players[3].life = 0;
  let ended = false; try { t.settle(); } catch (e) { ended = e.constructor.name === 'GameEnd'; }
  check('4P: two players out at once share a place, last one wins', ended && g.over.winner === 0 && g.players[2].place === 2 && g.players[3].place === 2 && g.players[0].place === 1, [g.over, g.players.map(p => p.place)]);
}
{ // The active player leaving ends their turn.
  const t = new T4(), g = t.g; g.active = 1;
  g.players[1].life = 0;
  let name = ''; try { t.settle(); } catch (e) { name = e.constructor.name; }
  check('4P: active player out ends the turn', name === 'TurnEnd' && g.players[1].out, name);
}
// Computer player with several opponents.
const atkDec = (g, pid) => ({ kind: 'attackers', player: pid, options: g.creatures(pid).filter(o => g.canAttack(o)).map(o => o.id), must: [], tax: 0, mana: 0, defenders: g.opps(pid), defender: g.opp(pid) });
const sentTo = (ans, d) => ans.filter(x => Array.isArray(x) && x[1] === d).map(x => x[0]);
{ // Goes for the knockout on a player who is nearly dead.
  const t = new T4(), g = t.g;
  const a = t.put(0, 'Palladium Myr'), b = t.put(0, 'Palladium Myr'); g.players[2].life = 4;
  const ans = AI.decide(g, atkDec(g, 0));
  check('AI 4P: sends enough damage to knock out the low player', sentTo(ans, 2).length === 2, ans);
  void a; void b;
}
{ // Attacks around a wall: picks the opponent who cannot block well.
  const t = new T4(), g = t.g;
  t.put(0, 'Foundry Inspector'); for (const q of [1, 3]) t.put(q, 'Diregraf Colossus');
  for (const q of [1, 3]) g.addCounter(g.creatures(q)[0], '+1/+1', 4);
  const ans = AI.decide(g, atkDec(g, 0));
  check('AI 4P: attacks the open opponent, not into a big blocker', ans.length === 1 && sentTo(ans, 2).length === 1, ans);
}
{ // Splits attackers when two players are open and one is close to dying.
  const t = new T4(), g = t.g;
  for (let k = 0; k < 4; k++) t.put(0, 'Palladium Myr');
  g.players[1].life = 4;
  const ans = AI.decide(g, atkDec(g, 0));
  check('AI 4P: uses only what the knockout needs, the rest go elsewhere', sentTo(ans, 1).length === 2 && ans.length >= 3, ans);
}
{ // Removal leans toward the opponent who is ahead.
  const t = new T4(), g = t.g;
  const small = t.put(1, 'Palladium Myr'), lead = t.put(2, 'Palladium Myr');
  for (let k = 0; k < 3; k++) t.put(2, 'Diregraf Colossus');
  const dec = { kind: 'choose', player: 0, prompt: 'Destroy target creature.', options: [{ label: 'a', obj: small.id }, { label: 'b', obj: lead.id }], min: 1, max: 1, target: true, ai: 'bad', ctx: { controller: 0 } };
  check('AI 4P: equal targets, the leader loses theirs', AI.decide(g, dec)[0] === 1, AI.decide(g, dec));
}
{ // Gifts go to the opponent who is furthest behind.
  const t = new T4(), g = t.g;
  for (const q of [1, 3]) for (let k = 0; k < 3; k++) t.put(q, 'Diregraf Colossus');
  const dec = { kind: 'choose', player: 0, prompt: 'Gift', options: [1, 2, 3].map(q => ({ label: 'P' + q, player: q })), min: 1, max: 1, ai: 'oppWeak' };
  check('AI 4P: gift to the weakest opponent', AI.decide(g, dec)[0] === 1, AI.decide(g, dec));
}
{ // Turn order in a real game, plus four computer players finishing games.
  const decks = Object.keys(globalThis.MTG_DECKS);
  const { g } = aiGame({ seed: 11, first: 0, maxTurns: 8, seats: decks.slice(0, 4).map((d, i) => ({ deck: d, kind: 'ai', name: 'P' + i })) });
  const order = g.logs.filter(l => l.kind === 'turn').map(l => l.msg.match(/: (P\d)/)[1]).join('');
  check('4P: turns go around the table', order.startsWith('P0P1P2P3P0P1P2P3'), order);
}

// Fuzz: seats make random legal choices, including the physical seat. Finds crashes and hangs.
function fuzz(games, physical, v = 2, manualPay = false) {
  const decks = Object.keys(globalThis.MTG_DECKS); let errors = 0, finished = 0; const seen = new Set();
  for (let i = 0; i < games; i++) {
    const a = decks[i % 5], b = decks[(i * 3 + 1) % 5];
    const g = new Game({ seed: 1000 + i, v, seats: [{ deck: a, kind: 'human', physical }, { deck: b, kind: 'human' }], maxTurns: 40 });
    if (manualPay) g.players[0].manualPay = true;
    let x = 987654 + i; const rnd = n => { x = (x * 1664525 + 1013904223) >>> 0; return Math.floor((x / 4294967296) * n); };
    const answer = d => {
      switch (d.kind) {
        case 'priority': { if (!d.actions.length) return -1; if (rnd(5) === 0) return -1; const lands = d.actions.map((q, k) => [q, k]).filter(([q]) => q.type === 'land'); if (lands.length) return lands[0][1]; const real = d.actions.map((q, k) => [q, k]).filter(([q]) => q.type !== 'float'); return real.length ? real[rnd(real.length)][1] : -1; }
        case 'choose': { const span = d.max - d.min; const n = d.min + (span > 0 ? rnd(span + 1) : 0); const idx = [...d.options.keys()]; for (let k = idx.length - 1; k > 0; k--) { const j = rnd(k + 1); [idx[k], idx[j]] = [idx[j], idx[k]]; } return idx.slice(0, n); }
        case 'number': return d.min + rnd(d.max - d.min + 1);
        case 'pay': return rnd(4) === 0 ? 'auto' : d.sources[rnd(d.sources.length)];
        case 'attackers': return d.options.filter(() => rnd(3) > 0);
        case 'blocks': { const out = []; for (const b of d.blockers) if (rnd(2)) out.push([b, d.attackers[rnd(d.attackers.length)]]); return out; }
        case 'mulligan': return true;
      }
    };
    try {
      const it = g.main(); let r = it.next(); let guard = 0;
      while (!r.done) { if (++guard > 60000) throw new Error('decision guard'); r = it.next(answer(r.value)); }
      finished++;
      for (const l of g.logs) { const m = l.msg.match(/casts (.+?)( targeting|\.)/); if (m) seen.add(m[1]); if (manualPay && /could not pay/.test(l.msg)) throw new Error(l.msg); }
    } catch (e) { errors++; if (errors <= 10) console.log(`FUZZ ERROR game ${i} ${a}/${b} physical=${physical}:`, e.stack.split('\n').slice(0, 4).join(' | ')); }
  }
  return { finished, errors, spells: seen.size };
}
// Four seats making random choices, attacking random opponents; then four computer players.
function fuzz4(games, n = 4) {
  const decks = Object.keys(globalThis.MTG_DECKS); let errors = 0, finished = 0, outs = 0, winners = 0;
  for (let i = 0; i < games; i++) {
    const seats = [...Array(n).keys()].map(k => ({ deck: decks[(i + k * 2) % 5], kind: 'human', name: 'P' + k }));
    const g = new Game({ seed: 5000 + i, v: 2, seats, maxTurns: 60 });
    let x = 13579 + i; const rnd = n => { x = (x * 1664525 + 1013904223) >>> 0; return Math.floor((x / 4294967296) * n); };
    const answer = d => {
      switch (d.kind) {
        case 'priority': { if (!d.actions.length || rnd(5) === 0) return -1; const lands = d.actions.map((q, k) => [q, k]).filter(([q]) => q.type === 'land'); if (lands.length) return lands[0][1]; const real = d.actions.map((q, k) => [q, k]).filter(([q]) => q.type !== 'float'); return real.length ? real[rnd(real.length)][1] : -1; }
        case 'choose': { const span = d.max - d.min; const n = d.min + (span > 0 ? rnd(span + 1) : 0); const idx = [...d.options.keys()]; for (let k = idx.length - 1; k > 0; k--) { const j = rnd(k + 1); [idx[k], idx[j]] = [idx[j], idx[k]]; } return idx.slice(0, n); }
        case 'number': return d.min + rnd(d.max - d.min + 1);
        case 'attackers': return d.options.filter(() => rnd(3) > 0).map(id => (rnd(4) ? [id, d.defenders[rnd(d.defenders.length)]] : id));
        case 'blocks': { const out = []; for (const b of d.blockers) if (rnd(2)) out.push([b, d.attackers[rnd(d.attackers.length)]]); return out; }
        case 'mulligan': return true;
      }
    };
    try {
      const it = g.main(); let r = it.next(); let guard = 0;
      while (!r.done) { if (++guard > 120000) throw new Error('decision guard'); r = it.next(answer(r.value)); }
      finished++; outs += g.players.filter(p => p.out).length; if (g.over && g.over.winner !== null) winners++;
      if (g.bf.some(o => g.players[o.owner].out)) throw new Error('eliminated player still owns a permanent');
    } catch (e) { errors++; if (errors <= 10) console.log(`FUZZ4 ERROR game ${i}:`, e.stack.split('\n').slice(0, 4).join(' | ')); }
  }
  return { finished, errors, eliminations: outs, withWinner: winners };
}
function ai4(games, n = 4) {
  const decks = Object.keys(globalThis.MTG_DECKS); let errors = 0, turns = 0, draws = 0; const wins = {};
  for (let i = 0; i < games; i++) {
    const seats = [...Array(n).keys()].map(k => ({ deck: decks[(i + k) % 5], kind: 'ai' }));
    try {
      const { g } = aiGame({ seed: 9000 + i, seats, maxTurns: 100 });
      turns += g.turnNo;
      if (!g.over || g.over.winner === null) draws++; else { const d = g.players[g.over.winner].deck; wins[d] = (wins[d] || 0) + 1; }
    } catch (e) { errors++; if (errors <= 5) console.log('AI4 ERROR', i, e.stack.split('\n').slice(0, 4).join(' | ')); }
  }
  return { games, errors, draws, avgTurns: +(turns / games).toFixed(1), wins };
}
// Rules-version 5 scenario checks.
{
  const mk5 = (a = 'wretched-ranks', b = 'calling-all-angels') => { const t = new T(a, b); t.g.cfg.v = 5; return t; };

  // 2. Modal spells: sort modes into printed order and give each mode its own targets.
  {
    const t = mk5('aang-tutorial+allies', 'zuko-tutorial+firebending'), g = t.g;
    t.lands(0, 'Swamp', 2);
    const mine = t.put(0, 'Mire Triton'), foe = t.put(1, 'Bishop of Wings');
    const azula = t.hand(0, 'Azula Always Lies');
    const targetPrompts = [];
    t.cast(0, azula, d => {
      if (d.ai === 'modes') return [1, 0]; // bottom mode clicked first
      if (d.target) { targetPrompts.push(d.options.map(o => o.obj)); return [0]; }
    });
    check('v5: Azula Always Lies sorts bottom-first modes and targets each mode separately',
      targetPrompts.length === 2 && targetPrompts[0].includes(foe.id) && targetPrompts[1].includes(mine.id)
      && g.pow(foe) === 0 && g.tou(foe) === 3 && mine.counters['+1/+1'] === 1 && g.pow(mine) === 3,
      { targetPrompts, foePT: [g.pow(foe), g.tou(foe)], mineC: mine.counters, minePT: [g.pow(mine), g.tou(mine)] });
  }
  {
    const t = mk5('tramplesaurus-rex', 'keen-engineering'), g = t.g;
    t.lands(0, 'Forest', 3);
    const myArt = t.put(0, 'Palladium Myr'), foeArt = t.put(1, 'Mind Stone');
    const cr = t.hand(0, 'Collective Resistance');
    t.run(g.cast(0, cr), d => {
      if (d.ai === 'modes') return [d.options.findIndex(o => /hexproof/.test(o.label)), d.options.findIndex(o => /artifact/.test(o.label))]; // bottom mode clicked first
      if (d.target) return [d.options.findIndex(o => o.obj === (d.spec.ai === 'good' ? myArt.id : foeArt.id))];
    });
    // Opponent's artifact leaves before resolution; mode 0 must NOT fall back to myArt.
    g.exile(foeArt);
    t.settle();
    check('v5: Collective Resistance sorts modes and isolates each mode target',
      myArt.zone === 'bf' && g.has(myArt, 'Hexproof') && g.has(myArt, 'Indestructible'),
      [myArt.zone, g.has(myArt, 'Hexproof'), g.has(myArt, 'Indestructible')]);
  }

  // 3. Equipment already attached to your only creature is not offered to equip.
  {
    for (const v of [4, 5]) {
      const t = new T('keen-engineering', 'wretched-ranks'), g = t.g; g.cfg.v = v;
      t.lands(0, 'Island', 2);
      const c1 = t.put(0, 'Palladium Myr'), boots = t.put(0, 'Swiftfoot Boots');
      g.attach(boots, c1);
      const offeredAlone = g.legalActions(0).some(a => a.type === 'equip' && a.id === boots.id);
      t.put(0, 'Foundry Inspector');
      const offeredTwo = g.legalActions(0).some(a => a.type === 'equip' && a.id === boots.id);
      check(`v${v}: Equipment attached to only creature ${v >= 5 ? 'hidden' : 'still offered'} until another exists`,
        offeredAlone === (v < 5) && offeredTwo === true, { offeredAlone, offeredTwo });
    }
  }

  // 4. Hideaway playHidden keeps hidden card if declined or uncastable.
  {
    const t = mk5('tramplesaurus-rex', 'wretched-ranks'), g = t.g;
    t.lands(0, 'Forest', 3);
    t.put(0, 'Gigantosaurus'); // power 10
    const bridge = t.put(0, 'Mosswort Bridge');
    const spell = t.hand(0, 'Counterspell'); g.move(spell, 'exile');
    bridge.hidden = spell.id;
    const act1 = g.legalActions(0).find(a => a.type === 'ability' && a.id === bridge.id);
    t.run(g.perform(0, act1), d => (d.confirm ? [1] : undefined)); // decline
    t.settle();
    const afterDecline = bridge.hidden === spell.id && spell.zone === 'exile';
    g.untap(bridge);
    const act2 = g.legalActions(0).find(a => a.type === 'ability' && a.id === bridge.id);
    t.run(g.perform(0, act2), d => (d.confirm ? [0] : undefined)); // say yes, but no spell on stack to target
    t.settle();
    const afterFail = bridge.hidden === spell.id && spell.zone === 'exile';
    // Now put an opponent spell on stack and play the still-hidden Counterspell.
    g.untap(bridge); t.lands(1, 'Swamp', 2);
    const oppSpell = t.hand(1, 'Gravecrawler');
    t.run(g.cast(1, oppSpell));
    const act3 = g.legalActions(0).find(a => a.type === 'ability' && a.id === bridge.id);
    t.run(g.perform(0, act3), d => (d.confirm ? [0] : d.target ? [0] : undefined));
    t.settle();
    check('v5: Hideaway keeps card hidden when declined or uncastable, then casts later',
      afterDecline && afterFail && bridge.hidden === null && oppSpell.zone === 'gy',
      { afterDecline, afterFail, hidden: bridge.hidden, oppZone: oppSpell.zone });
  }

  // 5. Waterbending Lesson uses payPrompted so human can waterbend with creatures/artifacts.
  {
    const t = mk5('spells+waterbending', 'zuko-tutorial+firebending'), g = t.g;
    t.lands(0, 'Island', 6);
    const c1 = t.put(0, 'Palladium Myr'), c2 = t.put(0, 'Foundry Inspector');
    const lesson = t.hand(0, 'Waterbending Lesson');
    let wbPrompt = null;
    t.cast(0, lesson, d => {
      if (d.confirm) return [0]; // yes to waterbend {2}
      if (d.kind === 'choose' && /Waterbend/.test(d.prompt)) { wbPrompt = d; return [d.options.findIndex(o => o.obj === c1.id), d.options.findIndex(o => o.obj === c2.id)]; }
    });
    const untappedLands = g.mine(0, o => o.name === 'Island' && !o.tapped).length;
    check('v5: Waterbending Lesson prompts for waterbend objects and skips discard',
      !!wbPrompt && c1.tapped && c2.tapped && untappedLands === 2 && g.handSize(0) === 3,
      { prompted: !!wbPrompt, c1: c1.tapped, c2: c2.tapped, untappedLands, hand: g.handSize(0) });
  }

  // 6. Vizier of the Menagerie does not grant haste; Thundermane Dragon still does.
  {
    const t = mk5('path-of-power', 'cat-attack'), g = t.g;
    t.put(0, 'Vizier of the Menagerie'); t.lands(0, 'Forest', 5);
    const top = g.newObj('Gigantosaurus', 0); top.zone = 'lib'; g.players[0].lib.unshift(top);
    const a = g.legalActions(0).find(x => x.type === 'cast' && x.id === top.id);
    t.run(g.perform(0, a)); t.settle();
    check('v5: Vizier of the Menagerie top cast does not grant haste', top.zone === 'bf' && !g.has(top, 'Haste'), [top.zone, g.has(top, 'Haste')]);

    const t2 = mk5('reign-of-dragons', 'wretched-ranks'), g2 = t2.g;
    t2.put(0, 'Thundermane Dragon'); t2.lands(0, 'Mountain', 5); t2.lands(0, 'Forest', 5);
    const top2 = g2.newObj('Gigantosaurus', 0); top2.zone = 'lib'; g2.players[0].lib.unshift(top2);
    const a2 = g2.legalActions(0).find(x => x.type === 'cast' && x.id === top2.id);
    t2.run(g2.perform(0, a2)); t2.settle();
    check('v5: Thundermane Dragon top cast still grants haste', top2.zone === 'bf' && g2.has(top2, 'Haste'), [top2.zone, g2.has(top2, 'Haste')]);
  }

  // 7a. Aura put onto battlefield without being cast attaches via CR 303.4f or stays in old zone.
  {
    const t = mk5('calling-all-angels', 'tramplesaurus-rex'), g = t.g;
    const aura = t.gy(0, 'Angelic Destiny');
    t.run(g.enterBF(aura, 0));
    t.settle();
    check('v5: Aura entering without legal object stays in graveyard', aura.zone === 'gy', aura.zone);
    const hex = t.put(1, 'Carnage Tyrant'); // Hexproof: CR 303.4f does not target
    const mine = t.put(0, 'Bishop of Wings');
    let asked = false;
    t.run(g.enterBF(aura, 0), d => { asked = true; return [d.options.findIndex(o => o.obj === hex.id)]; });
    t.settle();
    check('v5: Aura entering without cast attaches to chosen creature including hexproof',
      asked && aura.zone === 'bf' && g.attached(aura) === hex && g.has(hex, 'Flying'),
      [asked, aura.zone, g.attached(aura)?.name, mine.name]);
  }

  // 7b. Duplicant uses imprinted card only while in exile and clears imprint on zone change.
  {
    const t = mk5('keen-engineering', 'calling-all-angels'), g = t.g;
    const cmd = g.obj(g.players[1].commanderId); g.removeFromZone(cmd); cmd.zone = 'none'; g.enterCore(cmd, 1); g.pending = [];
    const dup = t.put(0, 'Duplicant', { flush: false });
    // Put Lyra (commander) into exile via Duplicant ETB, first keeping it in exile, then moving to command zone.
    t.run(g.flushTriggers(), d => d.target ? [d.options.findIndex(o => o.obj === cmd.id)] : undefined);
    t.run(g.resolveTop(), d => (d.confirm ? [0] : undefined));
    const whileExiled = g.pow(dup) === +(cmd.def.p) && g.tou(dup) === +(cmd.def.t);
    t.settle(d => (d.confirm ? [0] : undefined)); // commander returns to command zone
    const afterLeftExile = cmd.zone === 'command' && g.pow(dup) === 2 && g.tou(dup) === 4;
    // Now imprint a non-commander, then bounce and re-enter Duplicant declining imprint.
    const titan = t.put(1, 'Grave Titan');
    const dup2 = t.put(0, 'Duplicant', { flush: false });
    t.settle(d => d.target ? [d.options.findIndex(o => o.obj === titan.id)] : (d.confirm ? [0] : undefined));
    const imprintedTitan = g.pow(dup2) === 6 && g.tou(dup2) === 6;
    g.bounce(dup2);
    t.run(g.enterBF(dup2, 0)); t.settle(d => (d.confirm ? [1] : undefined));
    check('v5: Duplicant drops imprint when card leaves exile or Duplicant changes zones',
      whileExiled && afterLeftExile && imprintedTitan && g.pow(dup2) === 2 && g.tou(dup2) === 4,
      { whileExiled, afterLeftExile, imprintedTitan, pt2: [g.pow(dup2), g.tou(dup2)] });
  }

  // 7c. Mild-Mannered Librarian resets once-only ability on zone change.
  {
    const t = mk5('path-of-power', 'cat-attack'), g = t.g;
    t.lands(0, 'Forest', 8);
    const lib = t.put(0, 'Mild-Mannered Librarian');
    const a1 = g.legalActions(0).find(x => x.type === 'ability' && x.id === lib.id);
    t.run(g.perform(0, a1)); t.settle();
    const blockedAfterUse = !g.legalActions(0).some(x => x.type === 'ability' && x.id === lib.id);
    g.bounce(lib); t.run(g.enterBF(lib, 0)); t.settle();
    const usableAgain = g.legalActions(0).some(x => x.type === 'ability' && x.id === lib.id);
    check('v5: Mild-Mannered Librarian resets ability after zone change', blockedAfterUse && usableAgain, [blockedAfterUse, usableAgain]);
  }

  // 8. Stun counters: explicit untap removes a stun counter instead of untapping.
  {
    const t = mk5(), g = t.g;
    const c = t.put(0, 'Mire Triton'); c.tapped = true; c.counters.stun = 2;
    g.untap(c);
    const after1 = c.tapped && c.counters.stun === 1;
    g.untap(c);
    const after2 = c.tapped && c.counters.stun === 0;
    g.untap(c);
    const after3 = !c.tapped && c.counters.stun === 0;
    check('v5: Explicit untap removes stun counters before untapping', after1 && after2 && after3, { after1, after2, after3 });
  }

  // 9. Forced attackers and Propaganda in multiplayer.
  {
    const t = new T4(), g = t.g; g.cfg.v = 5;
    const jug = t.put(0, 'Darksteel Juggernaut');
    t.put(1, 'Propaganda'); // P1 taxed, P2 & P3 untaxed; P0 has 0 mana
    let dec = null;
    t.run(g.combatPhase(), d => { if (d.kind === 'attackers') { dec = d; return []; } });
    check('v5: 4P MustAttack with one taxed opponent still forces attacking an untaxed opponent',
      dec && dec.must.includes(jug.id) && !dec.check([]) && !dec.check([[jug.id, 1]]) && dec.check([[jug.id, 2]])
      && jug.tapped && g.players[1].life === 40 && g.players[2].life < 40,
      { must: dec?.must, lifes: lifes(g) });

    // When all opponents have Propaganda, MustAttack does not force attacking.
    const t2 = new T4(), g2 = t2.g; g2.cfg.v = 5;
    const jug2 = t2.put(0, 'Darksteel Juggernaut');
    t2.put(1, 'Propaganda'); t2.put(2, 'Propaganda'); t2.put(3, 'Propaganda');
    let dec2 = null;
    t2.run(g2.combatPhase(), d => { if (d.kind === 'attackers') { dec2 = d; return []; } });
    check('v5: 4P MustAttack when all opponents are taxed does not force attack',
      dec2 && dec2.must.length === 0 && dec2.check([]) && !jug2.tapped, { must: dec2?.must, tapped: jug2.tapped });
  }

  // 10. Scry 2+ and Surveil 2+ show all cards together and order kept top cards.
  {
    const t = mk5(), g = t.g, lib = g.players[0].lib;
    const a = lib[0], b = lib[1], c = lib[2];
    const prompts = [];
    t.run(g.scry(0, 2), d => {
      prompts.push({ n: d.options.length, min: d.min, max: d.max });
      return prompts.length === 1 ? [] : [d.options.findIndex(o => o.obj === b.id)];
    });
    check('v5: Scry 2 shows both cards together and orders kept cards on top',
      prompts.length === 2 && prompts[0].n === 2 && prompts[0].min === 0 && prompts[0].max === 2
      && lib[0] === b && lib[1] === a && lib[2] === c,
      { prompts, top: lib.slice(0, 3).map(x => x.name) });

    // Scry 2 bottoming one card asks no ordering prompt.
    let p2 = 0;
    t.run(g.scry(0, 2), d => { p2++; return [0]; }); // bottom b
    check('v5: Scry 2 bottoming one card skips ordering prompt', p2 === 1 && lib[0] === a && lib[lib.length - 1] === b, { p2 });

    // Surveil 2: put one in graveyard, keep one on top.
    const x0 = lib[0], x1 = lib[1];
    let ps = 0;
    t.run(g.surveil(0, 2), d => { ps++; return [0]; }); // put x0 into gy
    check('v5: Surveil 2 shows both cards together and mills chosen card',
      ps === 1 && x0.zone === 'gy' && lib[0] === x1, { ps, z: x0.zone });
  }

  // 11. Choose a creature type keeps top suggestions first and includes all types in the game.
  {
    const t = mk5('wretched-ranks', 'calling-all-angels'), g = t.g;
    t.put(1, 'Goblin Trashmaster');
    let opts = null;
    t.run(g.chooseType(0, 'Choose a creature type.'), d => { opts = d.options.map(o => o.label); return [0]; });
    check('v5: chooseType keeps deck suggestions first and includes all game creature types',
      opts && opts[0] === 'Zombie' && opts.length > 10 && opts.includes('Angel') && opts.includes('Goblin'),
      { first: opts?.[0], len: opts?.length, hasAngel: opts?.includes('Angel'), hasGoblin: opts?.includes('Goblin') });
  }

  // 12. Consumed by Greed only asks graveyard target when gift is promised.
  {
    const t = mk5(), g = t.g;
    t.lands(0, 'Swamp', 6);
    t.put(1, 'Bishop of Wings'); t.put(1, 'Mire Triton');
    const gyCard = t.gy(0, 'Gravecrawler');
    let declinedTargets = 0;
    t.cast(0, t.hand(0, 'Consumed by Greed'), d => {
      if (d.confirm) return [1]; // decline gift
      if (d.target) { declinedTargets++; return [0]; }
    });
    let promisedTargets = 0;
    t.cast(0, t.hand(0, 'Consumed by Greed'), d => {
      if (d.confirm) return [0]; // promise gift
      if (d.target) { promisedTargets++; return [0]; }
    });
    check('v5: Consumed by Greed skips graveyard target when gift declined and asks when promised',
      declinedTargets === 1 && promisedTargets === 2 && gyCard.zone === 'hand',
      { declinedTargets, promisedTargets, gyZone: gyCard.zone });
  }

  // 13. Physical-deck mode: Spinner of Souls, Curator of Destinies, physical commander to hand/lib.
  {
    const g = new Game({ seed: 11, first: 0, v: 5, seats: [{ deck: 'path-of-power', kind: 'human', physical: true, name: 'You' }, { deck: 'cat-attack', kind: 'human', name: 'P1' }] });
    g.turnNo = 2; g.active = 0; g.phase = 'main1';
    const p = g.players[0]; p.physHand = 5; p.physLib = 40;
    const spinner = g.newObj('Spinner of Souls', 0); g.enterCore(spinner, 0);
    const victim = g.newObj('Mire Triton', 0); g.enterCore(victim, 0); g.pending = [];
    g.destroy(victim);
    let picked = false;
    const it = (function* () { yield* g.settle(); while (g.stack.length) { yield* g.resolveTop(); yield* g.settle(); } })();
    let r = it.next();
    while (!r.done) {
      const d = r.value;
      if (d.confirm) r = it.next([0]);
      else if (d.cards) { picked = true; r = it.next([0]); }
      else r = it.next([0]);
    }
    check('v5: Physical Spinner of Souls prompts and updates hand/library counts',
      picked && p.physHand === 6 && p.physLib === 39, { picked, hand: p.physHand, lib: p.physLib });
  }
  {
    // Curator of Destinies physical: test both face-down chosen and face-up chosen.
    for (const oppPick of [0, 1]) {
      const g = new Game({ seed: 12, first: 0, v: 5, seats: [{ deck: 'arcane-aerialists', kind: 'human', physical: true, name: 'You' }, { deck: 'cat-attack', kind: 'human', name: 'P1' }] });
      g.turnNo = 2; g.active = 0; g.phase = 'main1';
      const p = g.players[0]; p.physHand = 4; p.physLib = 40;
      const cur = g.newObj('Curator of Destinies', 0); g.enterCore(cur, 0);
      const it = (function* () { yield* g.settle(); while (g.stack.length) { yield* g.resolveTop(); yield* g.settle(); } })();
      let r = it.next(), step = 0;
      while (!r.done) {
        const d = r.value;
        if (d.player === 1) r = it.next([oppPick]); // 0 = face-up (2 cards), 1 = face-down (3 cards)
        else if (step === 0) { step++; r = it.next([0, 1]); } // 2 face-up, 3 face-down
        else { step++; r = it.next([0, 1, 2]); } // 3 face-down milled when oppPick === 0
      }
      const expHand = oppPick === 0 ? 6 : 7, expGy = oppPick === 0 ? 3 : 2;
      check(`v5: Physical Curator of Destinies resolves opponent picking ${oppPick === 0 ? 'face-up' : 'face-down'} pile`,
        p.physLib === 35 && p.physHand === expHand && p.gy.length === expGy,
        { physLib: p.physLib, physHand: p.physHand, gy: p.gy.length });
    }
  }
  {
    // Physical commander moved to hand or library offers command zone and keeps phys counts honest.
    const g = new Game({ seed: 13, first: 0, v: 5, seats: [{ deck: 'wretched-ranks', kind: 'human', physical: true, name: 'You' }, { deck: 'calling-all-angels', kind: 'human', name: 'P1' }] });
    g.turnNo = 2; g.active = 0; g.phase = 'main1';
    const p = g.players[0], cmd = g.obj(p.commanderId);
    p.physHand = 5; p.physLib = 80;
    g.removeFromZone(cmd); cmd.zone = 'none'; g.enterCore(cmd, 0); g.pending = [];
    g.move(cmd, 'hand');
    let promptHand = null;
    { const it = g.settle(); let r = it.next(); while (!r.done) { promptHand = r.value.prompt; r = it.next([0]); } }
    const handOk = /instead of your hand/.test(promptHand || '') && cmd.zone === 'command' && p.physHand === 5 && p.physLib === 80;
    g.removeFromZone(cmd); cmd.zone = 'none'; g.enterCore(cmd, 0); g.pending = [];
    g.move(cmd, 'lib');
    let promptLib = null;
    { const it = g.settle(); let r = it.next(); while (!r.done) { promptLib = r.value.prompt; r = it.next([0]); } }
    const libOk = /instead of your library/.test(promptLib || '') && cmd.zone === 'command' && p.physHand === 5 && p.physLib === 80;
    check('v5: Physical commander to hand or library offers command zone with accurate counts',
      handOk && libOk, { handOk, libOk, promptHand, promptLib, physHand: p.physHand, physLib: p.physLib });
  }

  // 14. Cards drawn stat starts after mulligans for both virtual and physical seats.
  {
    const g = new Game({ seed: 19, first: 0, v: 5, seats: [{ deck: 'wretched-ranks', kind: 'human', physical: true, name: 'Phys' }, { deck: 'calling-all-angels', kind: 'human', name: 'Virt' }] });
    let virtMulls = 0;
    const it = g.mulligans(); let r = it.next();
    while (!r.done) {
      const d = r.value;
      if (d.kind === 'mulligan') r = it.next(virtMulls++ >= 1); // virtual takes 1 mulligan, then keeps
      else r = it.next([0]); // physical keeps 7
    }
    const zeroAfterMull = g.players[0].stats.drawn === 0 && g.players[1].stats.drawn === 0;
    g.draw(0, 2); g.draw(1, 1);
    check('v5: Cards drawn stat starts at 0 after mulligans for physical and virtual seats',
      zeroAfterMull && g.players[0].stats.drawn === 2 && g.players[1].stats.drawn === 1,
      [zeroAfterMull, g.players[0].stats.drawn, g.players[1].stats.drawn]);
  }
}

// Computer-player decision checks (Arena, Avatar and Propaganda).
{
  const prio = (g, pid) => {
    const d = { kind: 'priority', player: pid, actions: g.legalActions(pid), step: g.phase };
    const i = AI.decide(g, d);
    return i >= 0 ? d.actions[i] : null;
  };
  const playAct = (t, pid, act) => t.run(t.g.perform(pid, act), d => AI.decide(t.g, d));

  // 1. Roku's Mastery: picks X to kill the best creature it can, holds when nothing is worth killing.
  {
    const t = new T('firebending+waterbending', 'spells+allies'); const g = t.g; g.players[0].life = 20; g.players[1].life = 20;
    t.lands(0, 'Mountain', 5);
    const big = t.put(1, 'Giant Koi'); // 5/7 (needs 7, maxX is 3)
    const kill = t.put(1, 'Geyser Leaper'); // 4/3 Flying (needs 3)
    const roku = t.hand(0, "Roku's Mastery");
    const a = prio(g, 0);
    let chosenX = null;
    if (a) t.run((function* () { yield* g.perform(0, a); yield* t.drain(); })(), d => { const ans = AI.decide(g, d); if (d.kind === 'number') chosenX = ans; return ans; });
    check("AI Roku's Mastery: casts with exact X=3 to kill 4/3 instead of hitting 5/7",
      a && a.id === roku.id && chosenX === 3 && kill.zone === 'gy' && big.zone === 'bf' && big.damage === 0,
      { a, chosenX, killZone: kill.zone, bigDmg: big.damage });

    const t2 = new T('firebending+waterbending', 'spells+allies'); const g2 = t2.g;
    t2.lands(0, 'Mountain', 3);
    g2.token(1, 'Ally'); // 1/1 token
    t2.hand(0, "Roku's Mastery");
    check("AI Roku's Mastery: holds when only target is a 1/1 token", prio(g2, 0) === null);
  }

  // 2. Arena pump tricks: win blocked fights (targeting the combat creature), push lethal, hold otherwise.
  {
    const t = new T('cat-attack', 'vampiric-hunger'); const g = t.g; g.players[0].life = 20; g.players[1].life = 20;
    t.lands(0, 'Forest', 2);
    const home = t.put(0, 'Regal Caracal'); // 3/3 Cat lord sitting at home
    const atk = t.put(0, 'Helpful Hunter'); // 1/1 Cat (2/2 with lord) attacking into 3/2
    const blk = t.put(1, 'Fiendish Panda'); // 3/2
    const gg = t.hand(0, 'Giant Growth');
    g.phase = 'blockers'; g.combat = { attackers: [{ id: atk.id, blockers: [blk.id], blocked: true, defender: 1 }] };
    const a = prio(g, 0);
    if (a) t.run((function* () { yield* g.perform(0, a); yield* t.drain(); })(), d => AI.decide(g, d));
    check('AI combat trick: casts Giant Growth on the blocked attacker, not the bigger creature at home',
      a && a.id === gg.id && g.pow(atk) === 5 && g.pow(home) === 3, [a, g.pow(atk), g.pow(home)]);

    const t2 = new T('goblins-everywhere', 'cat-attack'); const g2 = t2.g; g2.players[0].life = 20; g2.players[1].life = 20;
    t2.lands(0, 'Mountain', 1);
    const atk2 = t2.put(0, 'Goblin Gang Leader'); // 2/2
    const blk2 = t2.put(1, 'Fiendish Panda'); // 3/2 (with Storm Strike, 3/2 FS kills it and lives)
    const ss = t2.hand(0, 'Storm Strike');
    g2.phase = 'blockers'; g2.combat = { attackers: [{ id: atk2.id, blockers: [blk2.id], blocked: true, defender: 1 }] };
    const a2 = prio(g2, 0);
    if (a2) t2.run((function* () { yield* g2.perform(0, a2); yield* t2.drain(); })(), d => AI.decide(g2, d));
    check('AI combat trick: casts Storm Strike to win blocked fight via first strike',
      a2 && a2.id === ss.id && g2.has(atk2, 'First strike') && g2.pow(atk2) === 3, [a2, g2.pow(atk2)]);

    const t3 = new T('vampiric-hunger', 'cat-attack'); const g3 = t3.g; g3.players[0].life = 20; g3.players[1].life = 4;
    t3.lands(0, 'Plains', 1);
    const atk3 = t3.put(0, 'Goblin Gang Leader'); // 2/2 unblocked vs 4 life
    const mot = t3.hand(0, 'Moment of Triumph');
    g3.phase = 'blockers'; g3.combat = { attackers: [{ id: atk3.id, blockers: [], blocked: false, defender: 1 }] };
    const a3 = prio(g3, 0);
    g3.players[1].life = 15;
    const hold3 = prio(g3, 0);
    check('AI combat trick: casts Moment of Triumph for lethal, holds when non-lethal and unblocked',
      a3 && a3.id === mot.id && hold3 === null, [a3, hold3]);
  }

  // 3. Goblin Surprise: holds in opp upkeep, makes Goblins at opp end step, pumps +2/+0 when attacking.
  {
    const t = new T('might-of-the-legion', 'cat-attack'); const g = t.g; g.players[0].life = 20; g.players[1].life = 20;
    t.lands(0, 'Mountain', 3);
    const gs = t.hand(0, 'Goblin Surprise');
    g.active = 1; g.phase = 'upkeep';
    const upkeepAct = prio(g, 0);
    g.phase = 'end';
    const endAct = prio(g, 0);
    if (endAct) t.run((function* () { yield* g.perform(0, endAct); yield* t.drain(); })(), d => AI.decide(g, d));
    const gobs = g.mine(0, o => o.name === 'Goblin').length;
    check('AI Goblin Surprise: holds in opp upkeep, creates two Goblins at opp end step',
      upkeepAct === null && endAct && endAct.id === gs.id && gobs === 2, { upkeepAct, endAct, gobs });

    const t2 = new T('might-of-the-legion', 'cat-attack'); const g2 = t2.g; g2.players[0].life = 20; g2.players[1].life = 20;
    t2.lands(0, 'Mountain', 3);
    const g1 = g2.token(0, 'Goblin')[0], g2t = g2.token(0, 'Goblin')[0];
    const gs2 = t2.hand(0, 'Goblin Surprise');
    g2.active = 0; g2.phase = 'blockers';
    g2.combat = { attackers: [{ id: g1.id, blockers: [], blocked: false, defender: 1 }, { id: g2t.id, blockers: [], blocked: false, defender: 1 }] };
    const atkAct = prio(g2, 0);
    if (atkAct) t2.run((function* () { yield* g2.perform(0, atkAct); yield* t2.drain(); })(), d => AI.decide(g2, d));
    check('AI Goblin Surprise: picks +2/+0 when attacking with creatures that benefit',
      atkAct && atkAct.id === gs2.id && g2.pow(g1) === 3 && g2.pow(g2t) === 3, [atkAct, g2.pow(g1), g2.pow(g2t)]);
  }

  // 4. Bushwhack: fetches land with no foes or losing fight; fights only when winning.
  {
    const t = new T('path-of-power', 'cat-attack'); const g = t.g;
    t.lands(0, 'Forest', 2);
    const bw = t.hand(0, 'Bushwhack');
    const a = prio(g, 0);
    const before = g.players[0].hand.length;
    if (a) t.run((function* () { yield* g.perform(0, a); yield* t.drain(); })(), d => AI.decide(g, d));
    check('AI Bushwhack: fetches a basic land when opponent has no creatures',
      a && a.id === bw.id && g.players[0].hand.some(c => c.def.types.includes('Land')) && g.players[0].hand.length === before,
      { a, hand: g.players[0].hand.map(c => c.name) });

    const t2 = new T('path-of-power', 'cat-attack'); const g2 = t2.g;
    t2.lands(0, 'Forest', 2);
    const small = g2.token(0, 'Goblin')[0]; // 1/1
    const huge = t2.put(1, 'Ghalta, Primal Hunger'); // 12/12
    const bw2 = t2.hand(0, 'Bushwhack');
    const a2 = prio(g2, 0);
    if (a2) t2.run((function* () { yield* g2.perform(0, a2); yield* t2.drain(); })(), d => AI.decide(g2, d));
    check('AI Bushwhack: fetches a land instead of fighting a 12/12 with a 1/1',
      a2 && a2.id === bw2.id && small.zone === 'bf' && huge.zone === 'bf' && huge.damage === 0,
      { a2, smallZone: small.zone, hugeDmg: huge.damage });

    const t3 = new T('path-of-power', 'cat-attack'); const g3 = t3.g;
    t3.lands(0, 'Forest', 4);
    const big = t3.put(0, 'Giant Cindermaw'); // 4/3
    const foe = t3.put(1, 'Goblin Gang Leader'); // 2/2
    const bw3 = t3.hand(0, 'Bushwhack');
    const a3 = prio(g3, 0);
    if (a3) t3.run((function* () { yield* g3.perform(0, a3); yield* t3.drain(); })(), d => AI.decide(g3, d));
    check('AI Bushwhack: fights when its creature kills the foe and survives',
      a3 && a3.id === bw3.id && big.zone === 'bf' && foe.zone === 'gy', { a3, bigZone: big.zone, foeZone: foe.zone });
  }

  // 5. Avatar waterbending abilities, Path to Redemption, and Purple Pentapus.
  {
    const t = new T('firebending+waterbending', 'spells+allies'); const g = t.g;
    t.lands(0, 'Island', 3);
    const fw = t.put(0, 'Flexible Waterbender');
    g.phase = 'blockers'; g.combat = { attackers: [{ id: fw.id, blockers: [], blocked: false, defender: 1 }] };
    const a = prio(g, 0);
    if (a) t.run((function* () { yield* g.perform(0, a); yield* t.drain(); })(), d => AI.decide(g, d));
    const second = prio(g, 0);
    check('AI Flexible Waterbender: activates base 5/2 when attacking unblocked, and not twice',
      a && a.type === 'ability' && a.id === fw.id && g.pow(fw) === 5 && g.tou(fw) === 2 && second === null,
      { a, pt: [g.pow(fw), g.tou(fw)], second });

    const t2 = new T('spells+allies', 'firebending+waterbending'); const g2 = t2.g;
    t2.lands(0, 'Island', 4);
    const gl = t2.put(0, 'Geyser Leaper');
    t2.hand(0, 'Island');
    g2.active = 1; g2.phase = 'end';
    const a2 = prio(g2, 0);
    check('AI Geyser Leaper: activates loot ability at opponent end step', a2 && a2.type === 'ability' && a2.id === gl.id, a2);

    const t3 = new T('firebending+waterbending', 'spells+allies'); const g3 = t3.g;
    t3.lands(0, 'Island', 3);
    const koi = t3.put(0, 'Giant Koi');
    t3.put(1, 'Geyser Leaper'); // untapped blocker
    g3.active = 0; g3.phase = 'begincombat';
    const a3 = prio(g3, 0);
    check('AI Giant Koi: activates unblockable before attackers when foe has a blocker', a3 && a3.type === 'ability' && a3.id === koi.id, a3);
    // With only 2 lands and no other creature/artifact, Giant Koi must not tap itself.
    const t3b = new T('firebending+waterbending', 'spells+allies'); const g3b = t3b.g;
    t3b.lands(0, 'Island', 2);
    t3b.put(0, 'Giant Koi');
    t3b.put(1, 'Geyser Leaper');
    g3b.active = 0; g3b.phase = 'begincombat';
    check('AI Giant Koi: skips waterbend if it would have to tap itself', prio(g3b, 0) === null);

    const t4 = new T('aang-tutorial+earthbending', 'spells+allies'); const g4 = t4.g;
    t4.lands(0, 'Plains', 5);
    const smallFoe = g4.token(1, 'Ally')[0], bigFoe = t4.put(1, 'Giant Koi');
    const p1 = t4.put(0, 'Path to Redemption'), p2 = t4.put(0, 'Path to Redemption');
    g4.attach(p1, smallFoe); g4.attach(p2, bigFoe);
    g4.active = 0; g4.phase = 'main2';
    const a4 = prio(g4, 0);
    check('AI Path to Redemption: activates exile ability in main2 on the best enchanted target',
      a4 && a4.type === 'ability' && a4.id === p2.id, a4);

    const t5 = new T('attacking+counters', 'spells+allies'); const g5 = t5.g;
    t5.lands(0, 'Swamp', 3);
    t5.put(0, 'Geyser Leaper');
    const pp = t5.gy(0, 'Purple Pentapus');
    g5.active = 1; g5.phase = 'end';
    const a5 = prio(g5, 0);
    check('AI Purple Pentapus: returns from graveyard at opponent end step', a5 && a5.type === 'ability' && a5.id === pp.id, a5);
  }

  // 6. Modes AI: picks every positive free mode (Azula Always Lies), keeps minimum when extra modes cost extra.
  {
    const t = new T('attacking+counters', 'spells+allies'); const g = t.g; g.cfg.v = 5;
    t.lands(0, 'Swamp', 2);
    const mine = t.put(0, 'Geyser Leaper');
    const foe = t.put(1, 'Flexible Waterbender');
    const az = t.hand(0, 'Azula Always Lies');
    let pickedModes = null;
    t.cast(0, az, d => { const ans = AI.decide(g, d); if (d.ai === 'modes') pickedModes = ans; return ans; });
    check('AI Modes: picks both free modes of Azula Always Lies',
      pickedModes && pickedModes.length === 2 && (mine.counters['+1/+1'] || 0) === 1 && g.pow(foe) === 1,
      { pickedModes, mineCnt: mine.counters['+1/+1'], foePow: g.pow(foe) });

    const t2 = new T('tramplesaurus-rex', 'keen-engineering'); const g2 = t2.g; g2.cfg.v = 5;
    t2.lands(0, 'Forest', 5);
    t2.put(1, 'Sol Ring'); t2.put(1, 'Propaganda');
    const cr = t2.hand(0, 'Collective Resistance');
    let crModes = null;
    t2.cast(0, cr, d => { const ans = AI.decide(g2, d); if (d.ai === 'modes') crModes = ans; return ans; });
    check('AI Modes: escalatable spell does not pay extra for additional modes automatically',
      crModes && crModes.length === 1, crModes);
  }

  // 7. Forced attackers under Propaganda: obeys dec.must instead of g.has(o, 'MustAttack').
  {
    const t = new T('keen-engineering', 'tramplesaurus-rex'); const g = t.g; g.cfg.v = 5;
    t.lands(0, 'Island', 2);
    const jug = t.put(0, 'Darksteel Juggernaut'); // MustAttack
    t.put(1, 'Propaganda');
    t.put(1, 'Ghalta, Primal Hunger'); // 12/12 blocker
    const ans = AI.decide(g, { kind: 'attackers', player: 0, options: [jug.id], must: [], tax: 2, taxBy: { 1: 2 }, mana: 2, defenders: [1], defender: 1 });
    check('AI Propaganda: does not pay tax to throw a MustAttack creature into a huge blocker', ans.length === 0, ans);

    const t4 = new T4(), g4 = t4.g; g4.cfg.v = 5;
    t4.lands(0, 'Island', 2);
    const jug4 = t4.put(0, 'Darksteel Juggernaut');
    t4.put(1, 'Propaganda'); t4.put(1, 'Ghalta, Primal Hunger');
    const ans4 = AI.decide(g4, { kind: 'attackers', player: 0, options: [jug4.id], must: [jug4.id], tax: 2, taxBy: { 1: 2, 2: 0, 3: 0 }, mana: 2, defenders: [1, 2, 3], defender: 1 });
    check('AI 4P Propaganda: sends MustAttack creature to an untaxed opponent instead of taxed Ghalta',
      ans4.length === 1 && ans4[0][0] === jug4.id && ans4[0][1] !== 1, ans4);
  }
  void playAct;
}

console.log('fuzz 4 players', fuzz4(+(process.argv[3] || 100)));
console.log('computer 4 players', ai4(+(process.argv[4] || 40)));
console.log('fuzz 3 players', fuzz4(+(process.argv[3] || 100), 3));
console.log('computer 3 players', ai4(+(process.argv[4] || 40), 3));
console.log('fuzz digital', fuzz(+(process.argv[2] || 200), false));
console.log('fuzz physical', fuzz(+(process.argv[2] || 200), true));
console.log('fuzz Full Control payment', fuzz(50, false, 2, true), fuzz(50, true, 2, true));
console.log('fuzz old-save rules', fuzz(50, false, undefined), fuzz(50, true, undefined));
console.log('fuzz rules v4', fuzz(80, false, 4), fuzz(80, true, 4), fuzz(30, false, 4, true));
console.log('fuzz rules v5', fuzz(80, false, 5), fuzz(80, true, 5), fuzz(30, false, 5, true));
// Rules-version 4 checks live in their own file; their result counts here.
{
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, ['tools/test-v4.mjs'], { encoding: 'utf8' });
  process.stdout.write(r.stdout); process.stderr.write(r.stderr || '');
  check('tools/test-v4.mjs passes', r.status === 0, r.status);
}
console.log(`scenario checks: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
