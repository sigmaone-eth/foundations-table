// Browser test driver: plays a game by clicking real controls, reports state and errors.
window.__drive = async function (maxSteps = 3000, stopAtTurn = 999) {
  const { G } = __FT; const errs = window.__errs = window.__errs || [];
  window.onerror = (m, s, l) => { errs.push(m + ' @' + l); };
  G.speed = 200; let steps = 0; const tally = {};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const q = s => document.querySelector(s);
  while (steps++ < maxSteps) {
    await sleep(8);
    const g = G.g; if (g.over) break; if (g.turnNo >= stopAtTurn) break;
    const d = G.dec; if (!d) continue;
    tally[d.kind] = (tally[d.kind] || 0) + 1;
    const mbg = q('#mbg');
    if (d.kind === 'mulligan') { q('#keep').click(); continue; }
    if (mbg) {
      const opts = [...mbg.querySelectorAll('.opts [data-i]')];
      if (opts.length && mbg.querySelector('#ok')) { for (let i = 0; i < Math.max(1, d.min) && i < opts.length; i++) if (!opts[i].classList.contains('picked')) opts[i].click(); const ok = mbg.querySelector('#ok'); if (ok && !ok.disabled) ok.click(); continue; }
      if (opts.length) { opts[0].click(); continue; }
      const range = mbg.querySelector('#numv'); if (range) { mbg.querySelector('#ok').click(); continue; }
      const cards = [...mbg.querySelectorAll('.grid [data-i]')];
      const need = Math.max(d.min, Math.min(1, d.max));
      for (let i = 0; i < need && cards.length; i++) { const cs = [...mbg.querySelectorAll('.grid [data-i]')]; if (!document.body.contains(mbg)) break; cs[i] && cs[i].click(); }
      if (document.querySelector('#mbg')) { const ok = mbg.querySelector('#ok'); if (ok) ok.click(); }
      continue;
    }
    if (d.kind === 'priority') {
      const me = g.players[d.player];
      const acts = d.actions.map((a, i) => [a, i]);
      const land = acts.find(([a]) => a.type === 'land');
      const cast = acts.find(([a]) => a.type === 'cast' && !g.stack.length);
      const ch = land || cast;
      if (ch && Math.random() < .9) {
        if (me.physical && ch[0].from === 'hand') {
          q('[data-act=pickphys]').click(); await sleep(4);
          const el = q(`#gridp [data-a="${ch[1]}"]`);
          if (el) { el.click(); continue; }
          q('#cl').click();
        } else {
          const el = q(`.card[data-group*=",${ch[0].id},"]`);
          if (el) { el.click(); await sleep(4); const pop = q('#pop button'); if (pop) pop.click(); continue; }
        }
      }
      q('[data-act=pass]').click(); continue;
    }
    if (d.kind === 'attackers') { q('[data-act=attackAll]').click(); await sleep(2); q('[data-act=attackGo]').click(); continue; }
    if (d.kind === 'blocks') { const blk = d.blockers[0]; const atk = d.attackers.find(a => g.canBlock(g.obj(blk), g.obj(a))); if (atk && Math.random() < .5) { q(`.card[data-group*=",${blk},"]`).click(); await sleep(2); q(`.card[data-id="${atk}"]`)?.click(); await sleep(2); } q('[data-act=blockGo]').click(); continue; }
    if (d.kind === 'choose') {
      const pick = q('.card.pickable') || q('.avatar.pick');
      if (pick && (d.min > 0 || Math.random() < .7)) { pick.click(); await sleep(2); if (G.dec === d) { const c = q('[data-act=confirmPicks]'); if (c && !c.disabled) c.click(); } continue; }
      const c = q('[data-act=confirmPicks]'); if (c) { c.click(); continue; }
      errs.push('stuck choose: ' + d.prompt); break;
    }
    errs.push('unhandled decision ' + d.kind); break;
  }
  while (G.presenting) await sleep(8);
  const g = G.g;
  return { over: g.over, turn: g.turnNo, steps, tally, errs: errs.slice(0, 8), life: g.players.map(p => p.life), bf: g.bf.length };
};
