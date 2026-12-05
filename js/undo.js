// Loading, answering and undoing a game. Needs no DOM. A generator can't be copied, so undo replays the answer log.
(function (root) {
  'use strict';
  // Prompts that end what can be taken back, whatever else happened.
  const COMMITS = ['attackers', 'blocks', 'mulligan'];

  // Manual corrections made at the physical table, and the Full Control flag.
  function applyManual(g, x) {
    if (!x || typeof x !== 'object') return;
    const p = g.players[x.pid];
    if (!p) return;
    const n = Number(x.n);
    if (x.key === 'life' && Number.isFinite(n)) p.life += n;
    if (x.key === 'hand' && Number.isFinite(n)) p.physHand = Math.max(0, p.physHand + n);
    if (x.key === 'lib' && Number.isFinite(n)) p.physLib = Math.max(0, p.physLib + n);
    if (x.key === 'lands' && Number.isFinite(n)) p.landsPlayed = Math.max(0, p.landsPlayed + n);
    if (x.key === 'manualPay') p.manualPay = !!x.n;
    g.touch();
  }
  // After a correction the open priority prompt lists what is legal now. From cfg.v 4 the engine reads
  // the answer from this refreshed list; older games read their original list, so their replays are unchanged.
  function refresh(g, d) { if (d && d.kind === 'priority') d.actions = g.legalActions(d.player); }
  // st holds g, it, r, cfg, answers, manual and undo. The UI passes its own state object.
  function load(st, cfg, answers, manual = []) {
    const g = new root.MTG.Game(cfg); g.events = [];
    const it = g.main(); let r = it.next();
    const queue = manual.slice(), done = [];
    // A correction while a priority prompt is open refreshes its list, the same as at the table.
    const fix = () => { applyManual(g, queue.shift()); if (!r.done) refresh(g, r.value); };
    for (let i = 0; i < answers.length && !r.done; i++) {
      while (queue.length && queue[0].at <= i) fix();
      done.push(answers[i]);
      r = it.next(answers[i]);
    }
    while (queue.length) fix();
    g.events = [];
    Object.assign(st, { cfg, g, it, r, answers: done, manual: manual.slice(), undo: [] });
    return st;
  }
  function feed(st, a, isHuman) {
    const d = st.r.value, seq = st.g.commitSeq, at = st.answers.length;
    st.answers.push(a);
    st.r = st.it.next(a);
    const final = !isHuman || st.r.done || st.g.over || st.g.commitSeq !== seq || (d.kind === 'priority' && a === -1) || COMMITS.includes(d.kind);
    if (final) st.undo.length = 0; else st.undo.push(at);
  }
  // Takes back the last n answers. Returns false when nothing can be undone.
  function undo(st, n = 1) {
    if (!st.undo.length) return false;
    const keep = st.undo.slice();
    let at = 0;
    for (let i = 0; i < n && keep.length; i++) at = keep.pop();
    load(st, st.cfg, st.answers.slice(0, at), st.manual.filter(m => m.at <= at));
    st.undo = keep;
    return true;
  }
  root.MTG_UNDO = { load, feed, undo, applyManual, refresh };
})(globalThis);
