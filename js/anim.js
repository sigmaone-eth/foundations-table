// Turns what the engine just did into beats shown one at a time. Pure timing and order: no DOM, and the engine never waits for it.
(function (root) {
  'use strict';
  const MS = { flip: 420, hold: 1000, taps: 350, stack: 320, beat: 350, announce: 800, land: 300, stagger: 130, settle: 400, resolve: 300, fight: 500, block: 800 };
  const thinkMs = rand => 400 + Math.floor(rand() * 801);

  // ctx: { isCpu(pid), active, action }. action is the priority action, attack or block that produced these events.
  function plan(evs, ctx) {
    const beats = [], cpu = ctx.isCpu, act = ctx.action;
    let taps = [], effects = 0;
    const payFor = () => { if (taps.length) beats.push({ t: 'taps', ids: taps, ms: MS.taps }); taps = []; };
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.type === 'tap') taps.push(e.id);
      else if (e.type === 'cast') {
        const st = evs[i + 1] && evs[i + 1].type === 'stack' ? evs[++i] : null;
        if (!cpu(e.pid)) { if (st) beats.push({ t: 'stack', ms: 0 }); taps = []; continue; }
        beats.push({ t: 'flip', id: e.id, pid: e.pid, ms: MS.flip }, { t: 'hold', targets: st ? st.targets : [], ms: MS.hold });
        payFor();
        if (st) beats.push({ t: 'stack', ms: MS.stack });
        beats.push({ t: 'beat', ms: MS.beat });
      } else if (e.type === 'stack') {
        if (!cpu(e.pid)) { beats.push({ t: 'stack', ms: 0 }); taps = []; continue; }
        beats.push({ t: 'announce', id: e.id, label: e.label, targets: e.targets, ms: MS.announce });
        payFor();
        beats.push({ t: 'stack', ms: MS.stack / 2 }, { t: 'beat', ms: MS.beat });
      } else if (e.type === 'attack') {
        if (cpu(ctx.active)) for (const id of e.ids) beats.push({ t: 'attack', id, ms: MS.stagger });
        beats.push({ t: 'beat', ms: MS.settle });
        taps = [];
      } else if (e.type === 'resolve' || e.type === 'fizzle' || e.type === 'countered') {
        beats.push(e.kind === 'spell' ? { t: 'resolve', id: e.id, ms: MS.resolve } : { t: 'beat', ms: e.type === 'resolve' && !cpu(ctx.active) ? 0 : MS.beat / 2 });
      } else if (e.type === 'dmg' || e.type === 'life') { beats.push({ t: 'fx', e, ms: 0 }); effects++; }
    }
    if (act && act.type === 'land') beats.unshift({ t: 'flip', id: act.id, pid: act.pid, ms: MS.flip }, { t: 'land', id: act.id, ms: MS.land }, { t: 'beat', ms: MS.beat });
    else if (act && act.type === 'block') beats.push({ t: 'beat', ms: MS.block });
    else if (act && act.id !== undefined && act.type !== 'float' && !beats.some(b => b.t === 'flip' || b.t === 'announce')) beats.unshift({ t: 'announce', id: act.id, label: act.label, targets: [], ms: MS.announce }, { t: 'beat', ms: MS.beat });
    if (effects) beats.push({ t: 'beat', ms: MS.fight });
    return beats.some(b => b.ms > 0) ? beats : [];
  }
  // What the table must not show until its beat arrives.
  function veilFor(beats) {
    const v = { tap: new Set(), attack: new Set(), hide: new Set(), stackHide: 0, arrows: null };
    for (const b of beats) {
      if (b.t === 'taps') b.ids.forEach(id => v.tap.add(id));
      if (b.t === 'stack') v.stackHide++;
      if (b.t === 'land' || b.t === 'resolve') v.hide.add(b.id);
      if (b.t === 'attack') { v.attack.add(b.id); v.tap.add(b.id); }
    }
    return v;
  }
  // Runs beats strictly in order. wait(ms, fn) is the only clock, so a test can drive it.
  function run(beats, show, wait, done) {
    let i = 0;
    const tick = () => {
      for (;;) {
        if (i >= beats.length) return done();
        const b = beats[i++];
        show(b);
        if (b.ms > 0) return wait(b.ms, tick);
      }
    };
    tick();
  }
  root.MTG_ANIM = { MS, thinkMs, plan, veilFor, run };
})(globalThis);
