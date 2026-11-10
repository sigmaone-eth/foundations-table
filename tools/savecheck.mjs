// Replays a save the way the UI does and describes the result. Expects the game scripts to be loaded.
export function applyManual(g, x) {
  const p = g.players[x.pid];
  if (x.key === 'life') p.life += x.n;
  if (x.key === 'hand') p.physHand = Math.max(0, p.physHand + x.n);
  if (x.key === 'lib') p.physLib = Math.max(0, p.physLib + x.n);
  if (x.key === 'lands') p.landsPlayed = Math.max(0, p.landsPlayed + x.n);
  if (x.key === 'manualPay') p.manualPay = !!x.n;
  g.touch();
}
export function replay(save) {
  const g = new globalThis.MTG.Game(save.cfg); g.events = [];
  const it = g.main(); let r = it.next();
  const manualQ = (save.manual || []).slice();
  for (let i = 0; i < save.answers.length && !r.done; i++) {
    while (manualQ.length && manualQ[0].at <= i) applyManual(g, manualQ.shift());
    r = it.next(save.answers[i]);
  }
  while (manualQ.length) applyManual(g, manualQ.shift());
  return { g, r, it };
}
// Everything a player could notice, plus the prompt: its action order is what old answers point at.
export function stateOf(g, r) {
  const names = list => list.map(o => o.name);
  return {
    turn: g.turnNo, phase: g.phase, active: g.active, over: g.over ? [g.over.winner, g.over.reason] : null, logs: g.logs.length, monarch: g.monarch,
    players: g.players.map(p => ({ life: p.life, hand: p.physical ? p.physHand : names(p.hand), lib: p.physical ? p.physLib : names(p.lib), gy: names(p.gy), exile: names(p.exile), command: names(p.command), cmdCasts: p.cmdCasts, cmdDmg: p.cmdDmg, stats: p.stats })),
    bf: g.bf.map(o => [o.id, o.name, o.controller, !!o.tapped, o.damage, o.counters]),
    stack: g.stack.map(s => s.label),
    prompt: r && !r.done ? { kind: r.value.kind, player: r.value.player, actions: (r.value.actions || []).map(a => a.label), options: (r.value.options || []).map(o => o.label || o) } : null,
  };
}
