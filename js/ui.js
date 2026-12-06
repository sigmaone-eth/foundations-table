// Table UI: drives the engine generator, renders the board, turns clicks into answers.
(function () {
  'use strict';
  const { Game } = MTG; const AI = MTG_AI;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage may be blocked */ } }, del(k) { try { localStorage.removeItem(k); } catch { /* storage may be blocked */ } } };
  const DECK_COLOR = { 'calling-all-angels': 'W', 'keen-engineering': 'U', 'wretched-ranks': 'B', 'reign-of-dragons': 'R', 'tramplesaurus-rex': 'G' };
  const deckPip = id => (DECK_COLOR[id] ? `<span class="mupip" style="background:var(--${DECK_COLOR[id]})"></span>` : '');
  const DECK_BLURB = { 'calling-all-angels': 'Flying Angels and big life swings', 'keen-engineering': 'Artifacts and a swarm of Thopters', 'wretched-ranks': 'Zombie hordes and sacrifice', 'reign-of-dragons': 'Ramp into huge Dragons', 'tramplesaurus-rex': 'Giant Dinosaurs with trample' };
  const RULES_V = globalThis.MTG_RULES_V || 4;
  const PHASE_SHORT = { upkeep: 'UP', draw: 'DR', main1: 'M1', begincombat: 'CB', attackers: 'AT', blockers: 'BL', damage: 'DM', main2: 'M2', end: 'EN' };
  const PHASE_PHONE = { upkeep: 'Upkeep', draw: 'Draw', main1: 'Main 1', begincombat: 'Combat', attackers: 'Attackers', blockers: 'Blockers', damage: 'Damage', main2: 'Main 2', end: 'End' };
  const PHASE_LABEL = [['upkeep', 'Upkeep'], ['draw', 'Draw'], ['main1', 'Main 1'], ['begincombat', 'Beginning of combat'], ['attackers', 'Declare attackers'], ['blockers', 'Declare blockers'], ['damage', 'Combat damage'], ['main2', 'Main 2'], ['end', 'End step']];
  const PHASE_NAME = { untap: 'untap step', upkeep: 'upkeep step', draw: 'draw step', main1: 'first main phase', begincombat: 'beginning of combat', attackers: 'declare attackers step', blockers: 'declare blockers step', damage: 'combat damage step', endcombat: 'end of combat', main2: 'second main phase', end: 'end step', cleanup: 'cleanup step' };
  const phaseName = p => PHASE_NAME[p] || p;
  const deckOf = id => MTG_deckOf(id);
  const deckNameOf = id => { try { return deckOf(id).name; } catch { return String(id); } };
  const colorOf = id => DECK_COLOR[id] || (window.MTG_ARENA && MTG_ARENA[id] ? MTG_ARENA[id].colors[0] : (MTG_PACKS[String(id).split('+')[0]] || { color: 'C' }).color);
  const packIds = () => Object.keys(MTG_PACKS);
  // Avatar images come in a few large script bundles, loaded only when a game needs them.
  const imgBundles = {}; const rawImg = {}; let blobOk = true;
  globalThis.MTG_AVATAR_IMG = list => {
    for (const [k, b64] of Object.entries(list)) {
      rawImg[k] = b64;
      if (!blobOk) { MTG_IMAGES[k] = `data:image/jpeg;base64,${b64}`; continue; }
      const bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      MTG_IMAGES[k] = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    }
    const first = Object.keys(list)[0];
    if (first && blobOk) { const probe = new Image(); probe.onerror = () => { blobOk = false; for (const [k, b] of Object.entries(rawImg)) MTG_IMAGES[k] = `data:image/jpeg;base64,${b}`; if (S.screen === 'menu' || S.screen === 'intro') (S.screen === 'menu' ? menu : intro)(); else if (S.screen === 'game') { for (const id of ['hudT', 'hudM', 'hudP0', 'hudP1', 'hudP2', 'hudP3', 'landsT', 'othersT', 'crT', 'landsM', 'othersM', 'crM', 'handbar', 'feed', 'stackview']) { const e = $('#' + id); if (e) e._html = null; } render(); } }; probe.src = MTG_IMAGES[first]; }
  };
  function loadBundle(name) {
    return (imgBundles[name] = imgBundles[name] || new Promise((ok, no) => { const s = document.createElement('script'); s.src = name.startsWith('arena:') ? `data/arena-img-${name.slice(6)}.js` : `data/avatar-img-${name}.js`; s.onload = ok; s.onerror = () => { delete imgBundles[name]; no(new Error('Could not load ' + name)); }; document.head.appendChild(s); }));
  }
  const bundlesFor = cfg => {
    const set = new Set();
    for (const s of cfg.seats) {
      // Avatar decks make Food too, and its art lives with the Arena tokens.
      if (String(s.deck).includes('+')) { set.add('T'); set.add('arena:T'); set.add('faces'); for (const n of deckOf(s.deck).cards) { const b = MTG_AVATAR_BUNDLE[n]; if (b) set.add(b); } }
      // Arena decks also use Avatar's Food token art.
      else if (window.MTG_ARENA && MTG_ARENA[s.deck]) { set.add('T'); set.add('arena:T'); set.add('arena:faces'); for (const n of deckOf(s.deck).cards) { const b = MTG_ARENA_BUNDLE[n]; if (b) set.add('arena:' + b); } }
    }
    return [...set];
  };
  // Holding each loaded image keeps it decoded, so cards don't flash black when the board redraws.
  const imgKeep = new Map();
  const imgOf = o => {
    const name = typeof o === 'string' ? o : o.name; const key = MTG_TOKEN_IMG[name]; const url = (key && MTG_IMAGES['T:' + key]) || MTG_IMAGES[name] || '';
    if (url && !imgKeep.has(url)) { const im = new Image(); im.src = url; imgKeep.set(url, im); }
    return url;
  };

  // Finished games. Saved with the page when the viewer is signed in; the browser copy covers everything else.
  const Stats = {
    key: 'ft-stats', delKey: 'ft-stats-del',
    list: store.get('ft-stats') || [], deleted: store.get('ft-stats-del') || [], col: null,
    saveLocal() { store.set(this.key, this.list); },
    saveDeleted() { if (this.deleted.length) store.set(this.delKey, this.deleted); else store.del(this.delKey); },
    push(rec) {
      if (!this.col) return;
      const { synced, ...doc } = rec;
      this.col.doc(rec.id).set(doc).then(() => { rec.synced = true; this.saveLocal(); }).catch(e => console.warn('Could not save game to the page', e));
    },
    flushDelete(id) {
      if (!this.col) return;
      this.col.doc(id).delete().then(() => { this.deleted = this.deleted.filter(x => x !== id); this.saveDeleted(); }).catch(e => console.warn('Could not delete game', e));
    },
    async init() {
      try {
        if (!globalThis.claude) return;
        const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
        if (!db || !user || user.can('data.write') === false) return;
        // Scope local cache and pending deletes to the signed-in user so shared browsers never cross accounts.
        const uid = String(await user.id());
        this.key = 'ft-stats:' + uid;
        this.delKey = 'ft-stats-del:' + uid;
        this.list = store.get(this.key) || [];
        this.deleted = store.get(this.delKey) || [];
        // Each player's own subtree, so people with the page link can't read anyone else's games.
        const col = db.collection('data/users/' + uid);
        const snap = await col.orderBy('at', 'desc').limit(1000).get();
        this.col = col;
        const pending = new Set(this.deleted);
        const remote = snap.docs.map(d => ({ ...d.data(), synced: true })).filter(r => !pending.has(r.id));
        const known = new Set(remote.map(r => r.id));
        const waiting = this.list.filter(r => !r.synced && !known.has(r.id) && !pending.has(r.id));
        this.list = [...remote, ...waiting].sort((a, b) => b.at - a.at);
        this.saveLocal(); waiting.forEach(r => this.push(r));
        [...pending].forEach(id => this.flushDelete(id));
        const b = $('#stats'); if (b) b.textContent = `My stats (${this.list.length})`;
        if (S.screen === 'stats') statsScreen();
      } catch (e) { console.warn('Stats are in this browser only', e); }
    },
    add(rec) {
      if (this.deleted.includes(rec.id)) { this.deleted = this.deleted.filter(x => x !== rec.id); this.saveDeleted(); }
      this.list = [rec, ...this.list.filter(r => r.id !== rec.id)]; this.saveLocal(); this.push(rec);
    },
    remove(id) {
      this.list = this.list.filter(r => r.id !== id); this.saveLocal();
      if (!this.deleted.includes(id)) { this.deleted.push(id); this.saveDeleted(); }
      this.flushDelete(id);
    },
  };
  // Multiplayer games are saved too, as soon as I am out: the result, my placing and every opponent's deck.
  function recordGame() {
    const g = G.g, me = g.players[G.me], o = g.over || { winner: null, reason: me.out ? me.out.reason : '' }, others = g.players.filter(p => p.id !== G.me);
    const them = !g.multi ? g.players[1 - G.me] : o.winner !== null && o.winner !== G.me ? g.players[o.winner] : others[0];
    const result = me.out ? 'loss' : o.winner === null ? 'draw' : o.winner === G.me ? 'win' : 'loss';
    G.recorded = true;
    Stats.add({ id: `g${G.cfg.seed}`, at: Date.now(), mode: G.cfg.mode, deck: me.deck, oppDeck: them.deck, ...(g.multi ? { players: g.players.length, place: me.place || null, oppDecks: others.map(p => p.deck) } : {}), result, reason: me.out ? me.out.reason : o.reason, turns: g.turnNo, life: me.life, oppLife: them.life, first: g.firstPlayer === G.me, spells: me.stats.spells, oppSpells: them.stats.spells, drawn: me.stats.drawn, damage: me.stats.damage, oppDamage: them.stats.damage, lifeGained: me.stats.lifeGained, commanderCasts: me.cmdCasts });
  }

  const app = $('#app');
  const S = { screen: 'intro', set: store.get('ft-set') || 'foundations', mode: store.get('ft-mode') || 'digital', decks: store.get('ft-decks') || ['wretched-ranks', 'reign-of-dragons'], jump: store.get('ft-jump') || [[], []], arena: store.get('ft-arena') || ['keep-the-peace', 'goblins-everywhere', 'arcane-aerialists', 'path-of-power'], players: [3, 4].includes(store.get('ft-players')) ? store.get('ft-players') : 2, game: null, sim: null };
  const AVATAR_ART = ['aang-tutorial', 'zuko-tutorial', 'earthbending'].map(id => MTG_PACKS[id].face);
  const ARENA_ART = ['goblins-everywhere', 'arcane-aerialists', 'cat-attack'].map(id => MTG_ARENA[id].face);
  // A save from a pack list that no longer exists can't be resumed.
  const savedGame = () => { const v = store.get('ft-save'); if (!v) return null; try { v.cfg.seats.forEach(s => deckOf(s.deck)); return v; } catch { store.del('ft-save'); return null; } };
  function resumeCard(saved) {
    if (!saved) return '';
    const seats = saved.cfg && saved.cfg.seats ? saved.cfg.seats : [];
    const fallback = seats.length ? `${deckNameOf(seats[0].deck)} vs ${seats.slice(1).map(x => deckNameOf(x.deck)).join(', ')}` : 'Saved game';
    const info = saved.label || fallback;
    const modeTag = saved.cfg && saved.cfg.mode === 'physical' ? 'Physical deck · ' : '';
    return `<div class="resumecard"><div class="resumemeta"><strong>Continue your game</strong><span>${modeTag}${esc(info)}</span></div><button class="cta" id="resume">Continue</button></div>`;
  }
  const clearAppHandlers = () => { app.oncontextmenu = app.onmouseover = app.onmouseout = app.onmousemove = app.ontouchstart = app.ontouchend = app.ontouchmove = app.onchange = null; };
  // ---------- Intro ----------
  function intro() {
    stopBatch(); clearAppHandlers();
    S.screen = 'intro';
    const saved = savedGame();
    const avatarArt = AVATAR_ART.map(n => `<img src="${MTG_IMAGES[n] || ''}" alt="">`).join('');
    const found = ['Ghoulcaller Gisa', 'Giada, Font of Hope', 'Ghalta, Primal Hunger'].map(n => `<img src="${imgOf(n)}" alt="">`).join('');
    app.innerHTML = `<div class="menu"><div class="menu-inner">
      <div class="brand"><div class="brandtop"><h1>Foundations Table</h1><div class="brandbtns"><button class="ghost" id="snd">${soundLabel()}</button><button class="ghost" id="stats">My stats (${Stats.list.length})</button></div></div><p>Choose what you want to play.</p></div>
      ${resumeCard(saved)}
      <div class="setpick">
        <button class="setcard" data-set="foundations"><div class="setfan">${found}</div><h2>Foundations Commander</h2><p>Five ready-made 100-card decks. Commander for two to four players: 40 life, the command zone, commander tax and 21 commander damage.</p></button>
        <button class="setcard" data-set="avatar"><div class="setfan">${avatarArt}</div><h2>Avatar: The Last Airbender</h2><p>Beginner Box. Ten 20-card packs, two of each color. Pick any two and shuffle them into a 40-card deck, then play at 20 life.</p></button>
        <button class="setcard" data-set="arena"><div class="setfan">${ARENA_ART.map(n => `<img src="${MTG_IMAGES[n] || ''}" alt="">`).join('')}</div><h2>MTG Arena starter decks</h2><p>Fifteen ready-made 60-card decks from MTG Arena: five single-color and ten two-color. Play at 20 life, for two to four players.</p></button>
      </div>
      <p class="fineprint">Unofficial fan project for personal play. Card names, text and images belong to Wizards of the Coast. Card data and images come from Scryfall. Not affiliated with or endorsed by Wizards of the Coast.</p>
    </div></div>`;
    app.onclick = e => {
      const s = e.target.closest('[data-set]');
      if (s) { S.set = s.dataset.set; store.set('ft-set', S.set); return menu(); }
      if (e.target.id === 'stats') return statsScreen();
      if (e.target.id === 'snd') return toggleMute();
      if (e.target.closest('#resume')) return resume(saved);
    };
    loadBundle('faces').then(() => { if (S.screen === 'intro') $$('.setcard[data-set=avatar] .setfan img').forEach((im, i) => { im.src = MTG_IMAGES[AVATAR_ART[i]] || ''; }); }).catch(() => {});
    loadBundle('arena:faces').then(() => { if (S.screen === 'intro') $$('.setcard[data-set=arena] .setfan img').forEach((im, i) => { im.src = MTG_IMAGES[ARENA_ART[i]] || ''; }); }).catch(() => {});
  }
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  function jumpSeat(seat, label) {
    const picks = S.jump[seat];
    const tile = p => { const at = picks.indexOf(p.id); return `<button class="pack ${at >= 0 ? 'on' : ''}" style="--deck:var(--${p.color})" data-pack="${p.id}" data-seat="${seat}" aria-pressed="${at >= 0}">${at >= 0 ? `<span class="nth">${at + 1}</span>` : ''}<span class="packart"><img src="${MTG_IMAGES[p.face] || ''}" alt=""></span><b>${esc(p.title)}</b><small>${esc(p.theme)}</small></button>`; };
    const list = Object.values(MTG_PACKS);
    const slot = i => (picks[i] ? `<span class="slot">${esc(MTG_PACKS[picks[i]].title)}</span>` : '<span class="slot empty">Choose a pack</span>');
    return `<div class="seat-row"><h3>${label}<small>${picks.length === 2 ? `${deckOf(picks.join('+')).cards.length} cards, 20 life` : 'Pick two packs to shuffle together'}</small></h3>
      <div class="jumpsum">${slot(0)}<span>+</span>${slot(1)}<button class="ghost sm" data-rand="${seat}">Random</button></div>
      <div class="packs">${list.map(tile).join('')}</div>${muPanel(seat)}</div>`;
  }
  // Simulated results for the two packs a seat picked (data/avatar-matchups.js, from tools/matrix.mjs).
  const muIndex = picks => { const M = window.MTG_MATCHUPS; if (!M || picks.length !== 2) return -1; const i = M.decks.indexOf(picks.join('+')); return i >= 0 ? i : M.decks.indexOf([picks[1], picks[0]].join('+')); };
  const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  function muPanel(seat) {
    const M = window.MTG_MATCHUPS, i = muIndex(S.jump[seat]);
    if (i < 0) return '';
    const pc = v => Math.round(v) + '%', nm = k => esc(deckNameOf(M.decks[k]));
    const row = M.W[i]; let best = -1, worst = -1;
    row.forEach((v, j) => { if (v === null) return; if (best < 0 || v > row[best]) best = j; if (worst < 0 || v < row[worst]) worst = j; });
    const rank = 1 + M.deckRate.filter(v => v > M.deckRate[i]).length;
    const o = S.mode === 'lab' ? -1 : muIndex(S.jump[1 - seat]);
    const other = seat === 0 ? (S.mode === 'watch' || S.mode === 'batch' ? 'Deck B' : 'the computer') : (S.mode === 'watch' || S.mode === 'batch' ? 'Deck A' : 'your packs');
    const vs = o < 0 ? '' : o === i ? `<div class="mustat"><span>Against ${other}</span><b>Same deck</b><small>Mirror matches were not simulated</small></div>` : `<div class="mustat"><span>Against ${other}</span><b class="${row[o] >= 50 ? 'up' : 'down'}">${pc(row[o])}</b><small>wins against ${nm(o)}</small></div>`;
    return `<div class="mupanel"><div class="mustat"><span>Overall win rate</span><b>${pc(M.deckRate[i])}</b><small>${ordinal(rank)} best of 45 two-pack decks</small></div>${vs}<div class="mustat"><span>Easiest opponent</span><b class="up">${pc(row[best])}</b><small>wins against ${nm(best)}</small></div><div class="mustat"><span>Hardest opponent</span><b class="down">${pc(row[worst])}</b><small>wins against ${nm(worst)}</small></div><p class="fineprint">From ${M.totals.games.toLocaleString()} simulated games, computer against computer, ${M.n} per matchup. <button class="linkbtn" id="matchups">See all pack matchups</button></p></div>`;
  }
  // Simulated results for the Foundations deck a seat picked (data/foundations-matchups.js, from tools/foundations-matchups.mjs).
  function fndPanel(seat) {
    const M = window.MTG_FND_MATCHUPS;
    if (!M || S.set === 'avatar' || arenaSet() || multiOn()) return '';
    const i = M.decks.indexOf(curDecks()[seat]);
    if (i < 0) return '';
    const pc = v => Math.round(v) + '%', nm = k => deckPip(M.decks[k]) + esc(deckNameOf(M.decks[k]));
    const row = M.W[i]; let best = -1, worst = -1;
    row.forEach((v, j) => { if (v === null) return; if (best < 0 || v > row[best]) best = j; if (worst < 0 || v < row[worst]) worst = j; });
    const rank = 1 + M.deckRate.filter(v => v > M.deckRate[i]).length;
    const o = S.mode === 'lab' ? -1 : M.decks.indexOf(curDecks()[1 - seat]);
    const other = seat === 0 ? (S.mode === 'watch' || S.mode === 'batch' ? 'Deck B' : 'the computer') : (S.mode === 'watch' || S.mode === 'batch' ? 'Deck A' : 'your deck');
    const vs = o < 0 ? '' : o === i ? `<div class="mustat"><span>Against ${other}</span><b>Same deck</b><small>Mirror matches were not simulated</small></div>` : `<div class="mustat"><span>Against ${other}</span><b class="${row[o] >= 50 ? 'up' : 'down'}">${pc(row[o])}</b><small>wins against ${nm(o)}</small></div>`;
    return `<div class="mupanel"><div class="mustat"><span>Overall win rate</span><b>${pc(M.deckRate[i])}</b><small>${ordinal(rank)} best of ${M.decks.length} decks</small></div>${vs}<div class="mustat"><span>Easiest opponent</span><b class="${row[best] >= 50 ? 'up' : 'down'}">${pc(row[best])}</b><small>wins against ${nm(best)}</small></div><div class="mustat"><span>Hardest opponent</span><b class="${row[worst] >= 50 ? 'up' : 'down'}">${pc(row[worst])}</b><small>wins against ${nm(worst)}</small></div><p class="fineprint">From ${M.totals.games.toLocaleString()} simulated two-player games, computer against computer, ${M.n} per matchup. <button class="linkbtn" id="fndmatchups">See all deck matchups</button></p></div>`;
  }
  function randomPacks() { const ids = packIds(), a = ids[Math.floor(Math.random() * ids.length)]; let b = a; while (b === a) b = ids[Math.floor(Math.random() * ids.length)]; return [a, b]; }

  // ---------- Menu ----------
  const MODES = [
    { id: 'digital', t: 'Virtual deck vs computer', d: 'Play on screen with the full deck, like an online client.' },
    { id: 'watch', t: 'Watch a match', d: 'Two computer players, with pause and speed controls.' },
    { id: 'batch', t: 'Simulate many games', d: 'Run a batch and see win rates for any two decks.' },
    { id: 'lab', t: 'Card simulator', d: 'Pick any card in a deck. Read how it works, then watch it played on a real table.' },
    { id: 'physical', t: 'Physical deck vs computer', d: 'Play your real cards at the table. You report plays here and the computer runs the other deck.' },
  ];
  function menu() {
    stopBatch(); clearAppHandlers();
    S.screen = 'menu';
    const saved = savedGame(), avatar = S.set === 'avatar';
    if (avatar) {
      S.jump = S.jump.map(p => (Array.isArray(p) ? p.filter(id => MTG_PACKS[id]) : []));
      if (S.jump[1].length < 2 && !S.jumpSeen) S.jump[1] = randomPacks();
      S.jumpSeen = true;
      if (!imgBundles.faces) loadBundle('faces').then(() => { if (S.screen === 'menu') menu(); }).catch(() => {});
    }
    if (!avatar) fillDecks();
    if (arenaSet() && !imgBundles['arena:faces']) loadBundle('arena:faces').then(() => { if (S.screen === 'menu') menu(); }).catch(() => {});
    const lab = S.mode === 'lab', seats = lab ? [0] : [...Array(avatar ? 2 : seatCount()).keys()];
    const ready = !avatar || seats.every(s => S.jump[s].length === 2);
    const simIds = avatar ? S.jump.map(p => p.join('+')) : seatDecks();
    const seatLabel = lab ? [avatar ? 'Packs to explore' : 'Deck to explore'] : S.mode === 'watch' || S.mode === 'batch' ? ['Deck A', 'Deck B', 'Deck C', 'Deck D'] : [S.mode === 'physical' ? 'Your physical deck' : 'Your deck', ...(seats.length > 2 ? ['Computer 1', 'Computer 2', 'Computer 3'] : ['Computer plays'])];
    const deckBtn = (id, seat) => {
      const on = curDecks()[seat] === id;
      if (arenaSet()) {
        const a = MTG_ARENA[id];
        return `<button class="deck ${on ? 'on' : ''}" style="--deck:var(--${a.colors[0]})" data-deck="${id}" data-seat="${seat}" aria-pressed="${on}">
        <img src="${MTG_IMAGES[a.face] || imgOf(a.face)}" alt="" loading="lazy"><div class="meta"><b>${esc(a.name)}</b><span>${a.colors.map(k => `<span class="mana m${k}">${k}</span>`).join('')} ${esc(a.colors.map(k => MTG.COLOR_NAME[k]).join(' and '))}</span><span>${esc(a.theme)}</span></div></button>`;
      }
      const d = MTG_DECKS[id];
      return `<button class="deck ${on ? 'on' : ''}" style="--deck:var(--${DECK_COLOR[id]})" data-deck="${id}" data-seat="${seat}" aria-pressed="${on}">
        <img src="${imgOf(d.commander)}" alt="" loading="lazy"><div class="meta"><b>${esc(d.name)}</b><span class="deckcol"><span class="mana m${DECK_COLOR[id]}">${DECK_COLOR[id]}</span> ${esc(d.commander)}</span><span>${DECK_BLURB[id]}</span></div></button>`;
    };
    // Arena decks come in two groups: one color and two colors.
    const deckRows = s => arenaSet()
      ? [['mono', 'Single color'], ['duo', 'Two colors']].map(([grp, t]) => `<div class="arenagrp"><h4>${t}</h4><div class="decks">${deckIds().filter(id => MTG_ARENA[id].group === grp).map(id => deckBtn(id, s)).join('')}</div></div>`).join('')
      : `<div class="decks">${deckIds().map(id => deckBtn(id, s)).join('')}</div>`;
    app.innerHTML = `<div class="menu"><div class="menu-inner">
      <div class="brand"><div class="brandtop"><h1>${avatar ? 'Avatar Beginner Box' : arenaSet() ? 'MTG Arena starter decks' : 'Foundations Commander'}</h1><div class="brandbtns"><button class="ghost" id="setback">Change set</button>${avatar && window.MTG_MATCHUPS ? '<button class="ghost" id="matchups">Pack matchups</button>' : ''}${!avatar && !arenaSet() && window.MTG_FND_MATCHUPS ? '<button class="ghost" id="fndmatchups">Deck matchups</button>' : ''}<button class="ghost" id="snd">${soundLabel()}</button><button class="ghost" id="stats">My stats (${Stats.list.length})</button></div></div><p>${avatar ? 'There are two packs of each color. Each player picks any two, which shuffle into one 40-card deck, and starts at 20 life.' : arenaSet() ? 'The fifteen 60-card starter decks from MTG Arena: five single-color decks and ten two-color decks. Each player starts at 20 life.' : 'All five Foundations Commander decks with full 100-card lists, played under Commander rules for two to four players: 40 life, the command zone, commander tax and 21 commander damage.'}</p></div>
      ${resumeCard(saved)}
      <div class="modes">${MODES.map(m => `<button class="mode ${S.mode === m.id ? 'on' : ''}" data-mode="${m.id}" aria-pressed="${S.mode === m.id}"><b>${m.t}</b><span>${m.d}</span></button>`).join('')}</div>
      ${!avatar && ['digital', 'watch', 'batch'].includes(S.mode) ? `<div class="playersrow"><span>Players</span><div class="tabs">${[[2, 'Two'], [3, 'Three'], [4, 'Four']].map(([n, t]) => `<button class="${S.players === n ? 'on' : ''}" data-players="${n}" aria-pressed="${S.players === n}">${t}</button>`).join('')}</div>${multiOn() ? `<small>Pick a deck for every seat below. A deck can sit at more than one seat.</small><button class="ghost sm" id="randDecks">${S.mode === 'digital' ? 'Random computer decks' : 'Random decks'}</button>` : ''}</div>` : ''}
      <div class="seats">${avatar ? seats.map(s => jumpSeat(s, seatLabel[s].replace('Your physical deck', 'Your real packs').replace('Your deck', 'Your packs').replace('Computer plays', 'Computer packs'))).join('') : seats.map(s => `<div class="seat-row"><h3>${seatLabel[s]}<small>${deckPip(curDecks()[s])}${esc(deckNameOf(curDecks()[s]))}</small></h3>${deckRows(s)}${fndPanel(s)}</div>`).join('')}</div>
      ${S.mode === 'batch' ? `<div class="simbox" id="simbox"><div class="start-row"><label>Games <input id="simN" type="number" min="10" max="2000" value="${S.simN || 100}" style="width:90px"></label><button class="cta" id="simGo" ${ready ? '' : 'data-notready="1" disabled style="opacity:.5;cursor:default"'}>${!ready ? 'Pick two packs for each deck' : multiOn() ? `Run this ${simIds.length}-player table` : `Run ${esc(deckNameOf(simIds[0]))} vs ${esc(deckNameOf(simIds[1]))}`}</button>${multiOn() && arenaSet() ? '' : `<button class="ghost" id="simAll">${avatar ? 'Rank all 45 pack pairs' : arenaSet() ? 'Rank all 15 decks' : multiOn() ? `Run every ${S.players}-deck table (${tablesOf(S.players).length})` : 'Run all ten pairings'}</button>`}<button class="ghost" id="simStop" style="display:none">Stop</button></div>${multiOn() ? '<p class="fineprint" style="margin:0">Seats rotate every game, so each deck sits in each position equally. Every table is a different set of decks.</p>' : ''}${arenaSet() && !multiOn() ? '<p class="fineprint" style="margin:0">Ranking plays each of the 15 decks against random other decks, the number of games above each.</p>' : ''}${avatar ? '<p class="fineprint" style="margin:0">Ranking plays each of the 45 two-pack decks against random other pairs, the number of games above each. 100 games each takes about three minutes.</p>' : ''}<div class="sim-wrap" id="simOut">${(avatar ? S.simHtmlA : multiOn() ? S.simHtmlM : arenaSet() ? S.simHtmlR : S.simHtml) || '<span style="color:var(--ink-2)">Results appear here. A hundred games take a few seconds.</span>'}</div></div>` : `<div class="start-row"><button class="cta" id="go" ${ready ? '' : 'disabled style="opacity:.5;cursor:default"'}>${!ready ? (lab ? 'Pick two packs' : 'Pick two packs for each player') : lab ? 'Open the simulator' : S.mode === 'watch' ? 'Start the match' : 'Start the game'}</button></div>`}
      <p class="fineprint">Unofficial fan project for personal play. Card names, text and images belong to Wizards of the Coast. Card data and images come from Scryfall. Not affiliated with or endorsed by Wizards of the Coast.</p>
    </div></div>`;
    app.onclick = e => {
      const pl = e.target.closest('[data-players]'); if (pl) { S.players = +pl.dataset.players; store.set('ft-players', S.players); return menu(); }
      const m = e.target.closest('[data-mode]'); if (m) { S.mode = m.dataset.mode; store.set('ft-mode', S.mode); return menu(); }
      const d = e.target.closest('[data-deck]'); if (d) { curDecks()[+d.dataset.seat] = d.dataset.deck; saveDecks(); const top = $('.menu').scrollTop; menu(); $('.menu').scrollTop = top; return; }
      const keep = () => { const m = $('.menu'), top = m ? m.scrollTop : 0, inner = $$('.packs').map(x => x.scrollTop); menu(); if ($('.menu')) $('.menu').scrollTop = top; $$('.packs').forEach((x, i) => { x.scrollTop = inner[i] || 0; }); };
      const pk = e.target.closest('[data-pack]');
      if (pk) { const seat = +pk.dataset.seat, id = pk.dataset.pack, p = S.jump[seat], at = p.indexOf(id); if (at >= 0) p.splice(at, 1); else { if (p.length >= 2) p.shift(); p.push(id); } store.set('ft-jump', S.jump); return keep(); }
      const rd = e.target.closest('[data-rand]'); if (rd) { S.jump[+rd.dataset.rand] = randomPacks(); store.set('ft-jump', S.jump); return keep(); }
      if (e.target.id === 'randDecks') { if (S.mode !== 'digital') { const all = deckIds(); curDecks()[0] = all[Math.floor(Math.random() * all.length)]; } randomComputerDecks(); return menu(); }
      if (e.target.id === 'setback') return intro();
      if (e.target.id === 'matchups') return matchupScreen();
      if (e.target.id === 'fndmatchups') return fndMatchupScreen();
      if (e.target.id === 'stats') return statsScreen();
      if (e.target.id === 'snd') return toggleMute();
      if (e.target.id === 'go') return ready && (lab ? labStart() : startGame());
      if (e.target.closest('#resume')) return resume(saved);
      if (e.target.id === 'simStop') return stopBatch();
      if (e.target.id === 'simGo' && multiOn()) return runMulti([simIds]);
      if (e.target.id === 'simAll' && arenaSet()) return runBatch(deckIds().map(id => [id, null]));
      if (e.target.id === 'simAll' && multiOn()) return runMulti(tablesOf(S.players));
      if (e.target.id === 'simGo') return ready && runBatch([[simIds[0], simIds[1]]]);
      if (e.target.id === 'simAll' && avatar) { const ids = packIds(), pairs = []; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.push([ids[i] + '+' + ids[j], null]); return runBatch(pairs); }
      if (e.target.id === 'simAll') { const k = Object.keys(MTG_DECKS); const pairs = []; for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) pairs.push([k[i], k[j]]); return runBatch(pairs); }
    };
  }
  function statsScreen(filter = S.statsFilter || 'all') {
    stopBatch(); clearAppHandlers();
    S.screen = 'stats'; S.statsFilter = filter;
    hideZoom(); hideSpot();
    const games = Stats.list.filter(r => filter === 'all' || r.mode === filter);
    const deckName = deckNameOf;
    const tally = list => { const w = list.filter(r => r.result === 'win').length, l = list.filter(r => r.result === 'loss').length, d = list.length - w - l; return { n: list.length, w, l, d, rate: list.length ? Math.round((w / list.length) * 100) + '%' : '–' }; };
    const all = tally(games);
    let streak = 0; const newest = games[0];
    if (newest && newest.result !== 'draw') for (const r of games) { if (r.result !== newest.result) break; streak++; }
    const streakText = newest && newest.result !== 'draw' ? `${streak} ${newest.result === 'win' ? (streak > 1 ? 'wins' : 'win') : (streak > 1 ? 'losses' : 'loss')}` : '–';
    const avg = key => (games.length ? (games.reduce((a, r) => a + (+r[key] || 0), 0) / games.length).toFixed(1) : '–');
    const firstT = tally(games.filter(r => r.first)), secondT = tally(games.filter(r => !r.first));
    const multiAll = games.filter(r => r.players > 2), multiG = multiAll.filter(r => r.place), avgPlace = multiG.length ? (multiG.reduce((a, r) => a + r.place, 0) / multiG.length).toFixed(1) : null;
    const tile = (label, value, sub) => `<div class="tile"><span>${label}</span><b>${esc(value)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
    // The computer-deck table counts two-player games only: a multiplayer game has several computer decks.
    const breakdown = (title, key, list = games) => {
      const ids = [...new Set(list.map(r => r[key]))];
      const rows = ids.map(id => [id, tally(list.filter(r => r[key] === id))]).sort((a, b) => b[1].n - a[1].n);
      return `<div class="simbox"><h3>${title}</h3><div class="sim-wrap"><table><thead><tr><th>Deck</th><th>Games</th><th>Wins</th><th>Losses</th><th>Draws</th><th>Win rate</th></tr></thead><tbody>${rows.map(([id, t]) => `<tr><td>${esc(deckName(id))}</td><td>${t.n}</td><td>${t.w}</td><td>${t.l}</td><td>${t.d}</td><td>${t.rate}</td></tr>`).join('')}</tbody></table></div></div>`;
    };
    const label = { win: 'Win', loss: 'Loss', draw: 'Draw' };
    const modeName = m => (m === 'physical' ? 'Physical' : 'Virtual');
    const when = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const reasonText = r => { const t = String(r || ''); return t ? t[0].toUpperCase() + t.slice(1) : ''; };
    const recent = games.slice(0, 100).map(r => {
      const pl = Number(r.players) || 0, place = Number(r.place) || 0;
      const resText = r.result === 'draw' ? (pl ? `Draw (${pl}p)` : 'Draw') : pl ? `${place ? ordinal(place) : '–'} of ${pl}` : label[r.result] || '';
      return `<tr><td><button class="ghost del" data-del="${esc(r.id)}">Delete</button></td><td>${esc(when(r.at))}</td><td class="res res-${esc(r.result)}">${esc(resText)}</td><td class="left">${esc(deckName(r.deck))} vs ${esc((r.oppDecks || [r.oppDeck]).map(deckName).join(', '))}</td><td>${esc(modeName(r.mode))}</td><td>${+r.turns || 0}</td><td>${+r.life || 0} / ${+r.oppLife || 0}</td><td>${+r.spells || 0}</td><td>${+r.damage || 0}</td><td class="left">${esc(reasonText(r.reason))}</td></tr>`;
    }).join('');
    const where = Stats.col ? 'Saved privately to your Claude account, so only you can see them.' : 'Saved in this browser only.';
    app.innerHTML = `<div class="menu"><div class="menu-inner">
      <div class="brandtop"><div class="brand"><h1>My stats</h1><p>Every game you finish or concede against the computer. ${where}</p></div><button class="ghost" id="back">Back</button></div>
      <div class="brandtop"><div class="tabs">${[['all', 'All games'], ['physical', 'Physical deck'], ['digital', 'Virtual deck']].map(([k, t]) => `<button class="${filter === k ? 'on' : ''}" data-f="${k}" aria-pressed="${filter === k}">${t}</button>`).join('')}</div>${games.length ? `<button class="ghost" id="reset">${{ all: 'Reset all stats', physical: 'Reset physical stats', digital: 'Reset virtual stats' }[filter]}</button>` : ''}</div>
      ${games.length ? `<div class="tiles">
        ${tile('Games', String(all.n))}${tile('Record', `${all.w}–${all.l}${all.d ? '–' + all.d : ''}`, all.d ? 'wins, losses, draws' : 'wins and losses')}${tile('Win rate', all.rate)}${tile('Current streak', streakText)}
        ${tile('Avg game length', avg('turns'), 'turns, counting both players')}${tile('Avg damage dealt', avg('damage'), 'to the computer, per game')}
        ${tile('Going first', firstT.rate, `${firstT.n} game${firstT.n === 1 ? '' : 's'}`)}${tile('Going second', secondT.rate, `${secondT.n} game${secondT.n === 1 ? '' : 's'}`)}${multiAll.length ? tile('Three and four players', `${multiAll.filter(r => r.result === 'win').length} of ${multiAll.length} won`, avgPlace ? `average placing ${avgPlace}` : 'no placings') : ''}
      </div>
      ${breakdown('By your deck', 'deck')}${breakdown(multiAll.length ? 'By the computer deck, two-player games' : 'By the computer deck', 'oppDeck', games.filter(r => !(r.players > 2)))}
      <div class="simbox"><h3>Recent games</h3><div class="sim-wrap"><table class="games"><thead><tr><th></th><th>When</th><th>Result</th><th class="left">Decks</th><th>Mode</th><th>Turns</th><th>Life (you / them)</th><th>Spells</th><th>Damage</th><th class="left">How it ended</th></tr></thead><tbody>${recent}</tbody></table></div></div>
      <p class="fineprint">Physical-deck stats count what you reported on screen. Quitting a game without conceding does not count, and watched or simulated games are left out.</p>`
      : `<div class="simbox"><h3>No games here yet</h3><p style="margin:0;color:var(--ink-2);line-height:1.45">Finish or concede a game against the computer and your record, win rate and game history show up here.</p><div class="start-row"><button class="cta" id="back2">Pick your decks</button></div></div>`}
    </div></div>`;
    app.oncontextmenu = null; app.onmouseover = null; app.onmouseout = null; app.onmousemove = null; app.ontouchstart = null; app.ontouchend = null; app.ontouchmove = null;
    app.onclick = e => {
      if (e.target.id === 'back' || e.target.id === 'back2') return intro();
      const f = e.target.closest('[data-f]'); if (f) return statsScreen(f.dataset.f);
      if (e.target.id === 'reset') {
        const n = games.length, ids = games.map(r => r.id);
        const m = modal(`<h2>Delete ${n} game${n === 1 ? '' : 's'} from your stats?</h2><p style="margin:0;color:var(--ink-2)">This can't be undone.</p><div class="row-btns"><button class="btn" id="no">Keep them</button><button class="btn main" id="yes">Delete ${n === 1 ? 'game' : 'all ' + n}</button></div>`);
        $('#no', m).onclick = closeModal;
        $('#yes', m).onclick = () => { closeModal(); ids.forEach(id => Stats.remove(id)); statsScreen(); };
        return;
      }
      const d = e.target.closest('[data-del]');
      if (d) {
        if (d.dataset.armed) { Stats.remove(d.dataset.del); return statsScreen(); }
        d.dataset.armed = '1'; d.textContent = 'Really delete?';
      }
    };
  }
  // ---------- Pack matchups (Avatar) ----------
  // Results of tools/matrix.mjs: every two-pack deck against every other, computer vs computer.
  function matchupScreen(pick) {
    stopBatch(); clearAppHandlers();
    const M = window.MTG_MATCHUPS;
    S.screen = 'matchups'; hideZoom(); hideSpot();
    if (!M) { app.innerHTML = `<div class="menu"><div class="menu-inner"><div class="brandtop"><div class="brand"><h1>Pack matchups</h1><p>The matchup results did not load. Reload the page to try again.</p></div><button class="ghost" id="back">Back</button></div></div></div>`; app.onclick = e => { if (e.target.id === 'back') menu(); }; return; }
    const D = M.decks, at = Object.fromEntries(D.map((d, i) => [d, i]));
    const pc = v => (v === null || v === undefined ? '–' : v.toFixed(1) + '%');
    const pips = d => d.split('+').map(p => `<span class="mupip" style="background:var(--${MTG_PACKS[p].color})"></span>`).join('');
    const nm = d => esc(deckNameOf(d));
    const heat = v => { if (v === null) return ''; const t = Math.max(-1, Math.min(1, (v - 50) / 25)); return `background:color-mix(in srgb, ${t >= 0 ? 'var(--ok)' : 'var(--bad)'} ${Math.round(Math.abs(t) * 70)}%, var(--felt-2))`; };
    const T = M.totals;
    const order = D.map((d, i) => i).sort((a, b) => M.deckRate[b] - M.deckRate[a]);
    const packs = [...M.packIds].sort((a, b) => M.packRate[b] - M.packRate[a]);
    const mine = S.jump.map(p => (p.length === 2 ? at[p.join('+')] ?? at[[p[1], p[0]].join('+')] : undefined));
    const sel = pick || (mine[0] !== undefined && mine[1] !== undefined && mine[0] !== mine[1] ? mine : [order[0], order[order.length - 1]]);
    const tile = (b, s) => `<div class="tile"><span>${s}</span><b>${b}</b></div>`;
    const opts = v => order.map(i => `<option value="${i}" ${i === v ? 'selected' : ''}>${nm(D[i])}</option>`).join('');
    const lookup = () => {
      const [a, b] = S.muPick;
      if (a === b) return '<span class="fineprint">Pick two different decks. Mirror matches were not simulated.</span>';
      return `<div>${pips(D[a])}<b>${nm(D[a])}</b> wins <b class="mubig">${pc(M.W[a][b])}</b> against ${pips(D[b])}<b>${nm(D[b])}</b></div><div class="fineprint">Overall: ${nm(D[a])} ${pc(M.deckRate[a])}, ${nm(D[b])} ${pc(M.deckRate[b])}. Based on ${M.n} games, so the number can move by about ±7 points by chance.</div>`;
    };
    S.muPick = sel;
    const deckRows = order.map((i, k) => {
      const row = M.W[i]; let best = -1, worst = -1;
      row.forEach((v, j) => { if (v === null) return; if (best < 0 || v > row[best]) best = j; if (worst < 0 || v < row[worst]) worst = j; });
      const you = mine.includes(i) ? ' class="muyou"' : '';
      return `<tr${you}><td class="murank">${k + 1}</td><td class="left">${pips(D[i])}${nm(D[i])}${mine[0] === i ? ' <small>your packs</small>' : mine[1] === i ? ' <small>computer</small>' : ''}</td><td>${pc(M.deckRate[i])}</td><td class="left">${nm(D[best])}</td><td>${pc(row[best])}</td><td class="left">${nm(D[worst])}</td><td>${pc(row[worst])}</td></tr>`;
    }).join('');
    const ppGrid = `<thead><tr><th></th>${packs.map(p => `<th class="mucol"><div>${esc(MTG_PACKS[p].title)}</div></th>`).join('')}</tr></thead><tbody>${packs.map(x => `<tr><th class="murow">${esc(MTG_PACKS[x].title)}</th>${packs.map(y => { const v = M.PP[M.packIds.indexOf(x)][M.packIds.indexOf(y)]; return x === y ? '<td class="muc self"></td>' : `<td class="muc" style="${heat(v)}">${v === null ? '' : Math.round(v)}</td>`; }).join('')}</tr>`).join('')}</tbody>`;
    const allGrid = `<thead><tr><th></th>${order.map(j => `<th class="mucol" data-col="${j}"><div>${nm(D[j])}</div></th>`).join('')}</tr></thead><tbody>${order.map(i => `<tr><th class="murow" data-row="${i}">${nm(D[i])}</th>${order.map(j => (i === j ? '<td class="muc self"></td>' : `<td class="muc" data-i="${i}" data-j="${j}" style="${heat(M.W[i][j])}"></td>`)).join('')}</tr>`).join('')}</tbody>`;
    app.innerHTML = `<div class="menu"><div class="menu-inner mu">
      <div class="brandtop"><div class="brand"><h1>Pack matchups</h1><p>Every two-pack deck from the Beginner Box played every other one, ${M.n} games per matchup, computer against computer, taking turns going first.</p></div><button class="ghost" id="back">Back to packs</button></div>
      <div class="tiles">${tile(T.games.toLocaleString(), 'games played')}${tile(T.pairings, 'matchups')}${tile(pc(T.firstRate), 'wins for the player going first')}${tile(T.avgTurns, 'turns per game, both players')}</div>
      <div class="simbox"><h3>Look up a matchup</h3><div class="start-row"><select id="mua" aria-label="First deck">${opts(sel[0])}</select><span>vs</span><select id="mub" aria-label="Second deck">${opts(sel[1])}</select></div><div id="mulr">${lookup()}</div></div>
      <div class="simbox"><h3>Packs</h3><p class="fineprint" style="margin:0">Each pack's average win rate across the nine decks it can be part of. The line marks 50%.</p><div class="mubars">${packs.map(p => `<div class="mubar"><span>${pips(p)}${esc(MTG_PACKS[p].title)}</span><span class="mutrack"><span style="width:${M.packRate[p]}%;background:var(--${MTG_PACKS[p].color})"></span><i></i></span><b>${pc(M.packRate[p])}</b></div>`).join('')}</div></div>
      <div class="simbox"><h3>All 45 two-pack decks</h3><p class="fineprint" style="margin:0">Overall win rate is the average against the other 44 decks. The two "Wins vs it" columns show how often the deck wins against its easiest and its hardest opponent.</p><div class="sim-wrap"><table><thead><tr><th></th><th class="left">Deck</th><th>Overall win rate</th><th class="left">Easiest opponent</th><th>Wins vs it</th><th class="left">Hardest opponent</th><th>Wins vs it</th></tr></thead><tbody>${deckRows}</tbody></table></div></div>
      <div class="simbox"><h3>Pack against pack</h3><p class="fineprint" style="margin:0">Each number is how often decks with the pack on the left beat decks with the pack on top, in percent. In the Allies row, 71 under Earthbending means a deck with Allies beat a deck with Earthbending 71% of the time. Decks that hold both packs are left out of that square. Green means the left pack usually wins, red means it usually loses.</p><div class="sim-wrap"><table class="mugrid">${ppGrid}</table></div></div>
      <div class="simbox"><h3>Every matchup</h3><p class="fineprint" style="margin:0">Row deck's win rate against the column deck. Point at or tap a square to see the number. Tapping also fills in the lookup at the top.</p><div class="mucell" id="mucell">No square picked yet.</div><div class="sim-wrap"><table class="mugrid big" id="muall">${allGrid}</table></div></div>
      <p class="fineprint">The computer plays both sides, so these numbers measure how well it plays each deck as well as the deck itself. Decks that rely on timing, like Counters and Waterbending, may do better in a person's hands. Draws count as half a win.</p>
    </div></div>`;
    let pinned = null;
    const showCell = td => {
      $$('#muall .on, #muall .hl').forEach(e => e.classList.remove('on', 'hl'));
      if (!td) { $('#mucell').textContent = 'No square picked yet.'; return; }
      const i = +td.dataset.i, j = +td.dataset.j;
      td.classList.add('on'); $(`#muall [data-row="${i}"]`).classList.add('hl'); $(`#muall [data-col="${j}"]`).classList.add('hl');
      $('#mucell').innerHTML = `${pips(D[i])}<b>${nm(D[i])}</b> wins <b class="mubig">${pc(M.W[i][j])}</b> against ${pips(D[j])}<b>${nm(D[j])}</b>`;
    };
    const setPick = (a, b) => { S.muPick = [a, b]; $('#mua').value = a; $('#mub').value = b; $('#mulr').innerHTML = lookup(); };
    app.oncontextmenu = null; app.onmouseout = null; app.onmousemove = null; app.ontouchstart = null; app.ontouchend = null; app.ontouchmove = null;
    app.onmouseover = e => { const td = e.target.closest('#muall td.muc[data-i]'); if (td) showCell(td); else if (!e.target.closest('#muall')) showCell(pinned); };
    app.onchange = e => { if (e.target.id === 'mua' || e.target.id === 'mub') setPick(+$('#mua').value, +$('#mub').value); };
    app.onclick = e => {
      if (e.target.id === 'back') return menu();
      const td = e.target.closest('#muall td.muc[data-i]');
      if (td) { pinned = td; showCell(td); setPick(+td.dataset.i, +td.dataset.j); }
    };
  }
  // ---------- Deck matchups (Foundations) ----------
  // Results of tools/matrix.mjs foundations: every deck against every other, two players, computer vs computer.
  function fndMatchupScreen() {
    stopBatch(); clearAppHandlers();
    const M = window.MTG_FND_MATCHUPS;
    S.screen = 'matchups'; hideZoom(); hideSpot();
    if (!M) { app.innerHTML = `<div class="menu"><div class="menu-inner"><div class="brandtop"><div class="brand"><h1>Deck matchups</h1><p>The matchup results did not load. Reload the page to try again.</p></div><button class="ghost" id="back">Back</button></div></div></div>`; app.onclick = e => { if (e.target.id === 'back') menu(); }; return; }
    const D = M.decks, T = M.totals;
    const pc = v => (v === null || v === undefined ? '–' : v.toFixed(1) + '%');
    const pip = d => `<span class="mupip" style="background:var(--${DECK_COLOR[d] || 'C'})"></span>`;
    const nm = d => esc(deckNameOf(d));
    const heat = v => { if (v === null) return ''; const t = Math.max(-1, Math.min(1, (v - 50) / 25)); return `background:color-mix(in srgb, ${t >= 0 ? 'var(--ok)' : 'var(--bad)'} ${Math.round(Math.abs(t) * 70)}%, var(--felt-2))`; };
    const order = D.map((d, i) => i).sort((a, b) => M.deckRate[b] - M.deckRate[a]);
    const mine = S.decks.slice(0, 2).map(id => D.indexOf(id));
    const sel = mine[0] >= 0 && mine[1] >= 0 && mine[0] !== mine[1] ? mine : [order[0], order[order.length - 1]];
    S.muPick = sel;
    const tile = (b, s) => `<div class="tile"><span>${s}</span><b>${b}</b></div>`;
    const opts = v => order.map(i => `<option value="${i}" ${i === v ? 'selected' : ''}>${nm(D[i])}</option>`).join('');
    const lookup = () => {
      const [a, b] = S.muPick;
      if (a === b) return '<span class="fineprint">Pick two different decks. Mirror matches were not simulated.</span>';
      return `<div>${pip(D[a])}<b>${nm(D[a])}</b> wins <b class="mubig">${pc(M.W[a][b])}</b> against ${pip(D[b])}<b>${nm(D[b])}</b></div><div class="fineprint">Overall: ${nm(D[a])} ${pc(M.deckRate[a])}, ${nm(D[b])} ${pc(M.deckRate[b])}. Based on ${M.n} games, so the number can move by about ±${Math.round(100 / Math.sqrt(M.n))} points by chance.</div>`;
    };
    const bars = order.map(i => `<div class="mubar"><span>${pip(D[i])}${nm(D[i])}</span><span class="mutrack"><span style="width:${M.deckRate[i]}%;background:var(--${DECK_COLOR[D[i]] || 'C'})"></span><i></i></span><b>${pc(M.deckRate[i])}</b></div>`).join('');
    const grid = `<thead><tr><th></th>${order.map(j => `<th class="mucol" data-col="${j}"><div>${pip(D[j])}${nm(D[j])}</div></th>`).join('')}</tr></thead><tbody>${order.map(i => `<tr><th class="murow" data-row="${i}">${pip(D[i])}${nm(D[i])}</th>${order.map(j => (i === j ? '<td class="muc self"></td>' : `<td class="muc fnd" data-i="${i}" data-j="${j}" style="${heat(M.W[i][j])}">${Math.round(M.W[i][j])}</td>`)).join('')}</tr>`).join('')}</tbody>`;
    app.innerHTML = `<div class="menu"><div class="menu-inner mu">
      <div class="brandtop"><div class="brand"><h1>Deck matchups</h1><p>Each of the five Foundations Commander decks played every other one head to head, ${M.n} games per matchup, computer against computer at 40 life, taking turns going first.</p></div><button class="ghost" id="back">Back to decks</button></div>
      <div class="tiles">${tile(T.games.toLocaleString(), 'games played')}${tile(T.pairings, 'matchups')}${tile(pc(T.firstRate), 'wins for the player going first')}${tile(T.avgTurns, 'turns per game, both players')}${T.cmdRate !== undefined ? tile(pc(T.cmdRate), 'wins by commander damage') : ''}</div>
      <div class="simbox"><h3>Look up a matchup</h3><div class="start-row"><select id="mua" aria-label="First deck">${opts(sel[0])}</select><span>vs</span><select id="mub" aria-label="Second deck">${opts(sel[1])}</select></div><div id="mulr">${lookup()}</div></div>
      <div class="simbox"><h3>Decks</h3><p class="fineprint" style="margin:0">Each deck's average win rate against the other four. The line marks 50%.</p><div class="mubars">${bars}</div></div>
      <div class="simbox"><h3>Every matchup</h3><p class="fineprint" style="margin:0">How often the deck on the left beats the deck on top, in percent. Green means the left deck usually wins, red means it usually loses. Tap a square to fill in the lookup at the top.</p><div class="sim-wrap"><table class="mugrid" id="muall">${grid}</table></div></div>
      <p class="fineprint">The computer plays both sides, so these numbers measure how well it plays each deck as well as the deck itself. Draws (games still going at turn 60) count as half a win.${T.errors ? ` ${T.errors} games stopped on an error and were left out.` : ''}</p>
    </div></div>`;
    const setPick = (a, b) => { S.muPick = [a, b]; $('#mua').value = a; $('#mub').value = b; $('#mulr').innerHTML = lookup(); };
    app.oncontextmenu = null; app.onmouseout = null; app.onmousemove = null; app.onmouseover = null; app.ontouchstart = null; app.ontouchend = null; app.ontouchmove = null;
    app.onchange = e => { if (e.target.id === 'mua' || e.target.id === 'mub') setPick(+$('#mua').value, +$('#mub').value); };
    app.onclick = e => {
      if (e.target.id === 'back') return menu();
      const td = e.target.closest('#muall td.muc[data-i]');
      if (td) { $$('#muall .on').forEach(x => x.classList.remove('on')); td.classList.add('on'); setPick(+td.dataset.i, +td.dataset.j); }
    };
  }
  // Every set of n different Foundations decks.
  function tablesOf(n) {
    const all = Object.keys(MTG_DECKS), out = [];
    const walk = (from, pick) => { if (pick.length === n) { out.push(pick); return; } for (let i = from; i < all.length; i++) walk(i + 1, [...pick, all[i]]); };
    walk(0, []); return out;
  }
  let simRun = 0, simTimer = null, simRunning = false;
  function syncBatchUi() {
    const stop = $('#simStop'), go = $('#simGo'), all = $('#simAll');
    if (stop) stop.style.display = simRunning ? '' : 'none';
    if (go && !go.dataset.notready) go.disabled = simRunning;
    if (all) all.disabled = simRunning;
  }
  function stopBatch() {
    simRun++; clearTimeout(simTimer); simTimer = null;
    if (!simRunning) return;
    simRunning = false; syncBatchUi();
  }
  // Three- and four-player batches. Results per deck: wins, average placing and games, across every table run.
  function runMulti(tables) {
    if (simRunning) return;
    const runId = ++simRun; simRunning = true; syncBatchUi();
    const n = Math.max(10, Math.min(2000, +$('#simN').value || 100)); S.simN = n;
    const by = {}; let seed = (Date.now() & 0xffffff) + 1, ti = 0, k = 0, games = 0, turns = 0, draws = 0, errors = 0;
    const next = () => {
      if (runId !== simRun) return;
      const t0 = performance.now();
      while (performance.now() - t0 < 40) {
        if (runId !== simRun) return;
        if (ti >= tables.length) { simRunning = false; simTimer = null; draw(); syncBatchUi(); return; }
        if (k >= n) { ti++; k = 0; continue; }
        const tbl = tables[ti], rot = k % tbl.length, order = tbl.slice(rot).concat(tbl.slice(0, rot));
        try {
          const g = new Game({ seed: seed++, v: RULES_V, seats: order.map(deck => ({ deck, kind: 'ai' })), maxTurns: 120 });
          const it = g.main(); let r = it.next(); while (!r.done) r = it.next(AI.decide(g, r.value));
          games++; turns += g.turnNo; if (!g.over || g.over.winner === null) draws++;
          for (const p of g.players) {
            const e = by[p.deck] = by[p.deck] || { games: 0, wins: 0, place: 0 };
            e.games++; if (g.over && g.over.winner === p.id) e.wins++; e.place += p.place || 1;
          }
        } catch (err) { errors++; console.error(err); }
        k++;
      }
      draw(); if (runId === simRun) simTimer = setTimeout(next, 0);
    };
    const draw = () => {
      const rows = Object.entries(by).sort((a, b) => b[1].wins / b[1].games - a[1].wins / a[1].games);
      const size = tables[0].length, fair = Math.round(100 / size);
      S.simHtmlM = `<table><thead><tr><th>Deck</th><th>Games</th><th>Wins</th><th>Average placing</th></tr></thead><tbody>${rows.map(([d, e]) => `<tr><td>${esc(deckNameOf(d))}</td><td>${e.games}</td><td>${pct(e.wins, e.games)}</td><td>${(e.place / e.games).toFixed(2)}</td></tr>`).join('')}</tbody></table><p class="fineprint">${games} games at ${size} players, ${tables.length} table${tables.length === 1 ? '' : 's'}. An even share of wins is about ${fair}%. Average game: ${(turns / Math.max(1, games)).toFixed(1)} turns, counting every player's turns.${draws ? ` ${draws} games hit the turn limit.` : ''}${errors ? ` ${errors} games stopped on an error.` : ''} These results measure the computer player's skill with each deck as well as the deck itself.</p>`;
      if ($('#simOut') && multiOn()) $('#simOut').innerHTML = S.simHtmlM;
    };
    $('#simOut').textContent = 'Running…'; next();
  }
  // A pair [a, null] plays deck a against a random other deck from the list, alternating who goes first.
  function runBatch(pairs) {
    if (simRunning) return;
    const runId = ++simRun; simRunning = true; syncBatchUi();
    const n = Math.max(10, Math.min(2000, +$('#simN').value || 100)); S.simN = n;
    const avatar = pairs[0][0].includes('+'), field = pairs.map(p => p[0]);
    const arena = !!(window.MTG_ARENA && MTG_ARENA[pairs[0][0]]);
    const htmlKey = avatar ? 'simHtmlA' : arena ? 'simHtmlR' : 'simHtml';
    const out = $('#simOut'); const rows = []; let seed = (Date.now() & 0xffffff) + 1;
    let pi = 0, k = 0, cur = null, errors = 0;
    const next = () => {
      if (runId !== simRun) return;
      const t0 = performance.now();
      while (performance.now() - t0 < 40) {
        if (runId !== simRun) return;
        if (!cur) { if (pi >= pairs.length) return done(); cur = { a: pairs[pi][0], b: pairs[pi][1], wa: 0, wb: 0, dr: 0, turns: 0, games: 0, lifeW: 0, cmdW: 0, otherW: 0 }; rows.push(cur); k = 0; }
        if (k >= n) { pi++; cur = null; continue; }
        try {
          let b = cur.b, swap = false;
          if (b === null) { const others = field.filter(x => x !== cur.a); b = others[Math.floor(Math.random() * others.length)]; swap = k % 2 === 1; }
          const ds = swap ? [b, cur.a] : [cur.a, b];
          const g = new Game({ seed: seed++, v: RULES_V, seats: [{ deck: ds[0], kind: 'ai' }, { deck: ds[1], kind: 'ai' }], maxTurns: 60 });
          const it = g.main(); let r = it.next(); while (!r.done) r = it.next(AI.decide(g, r.value));
          cur.games++; cur.turns += g.turnNo;
          const o = g.over || { winner: null }, won = o.winner === null ? null : swap ? 1 - o.winner : o.winner;
          if (won === null) cur.dr++; else if (won === 0) cur.wa++; else cur.wb++;
          if (o.reason && o.reason.includes('commander')) cur.cmdW++;
        } catch (e) { errors++; console.error(e); }
        k++;
      }
      draw(); if (runId === simRun) simTimer = setTimeout(next, 0);
    };
    const draw = () => {
      const done2 = rows.reduce((a, r) => a + r.games, 0);
      const ranked = rows[0] && rows[0].b === null, cmd = !avatar && !arena;
      let body;
      if (ranked) {
        const rate = r => (r.wa + r.dr / 2) / Math.max(1, r.games);
        const packs = !avatar ? [] : packIds().map(id => { const mine = rows.filter(r => r.games && r.a.split('+').includes(id)); return { id, rate: mine.length ? mine.reduce((a, r) => a + rate(r), 0) / mine.length : 0, n: mine.length }; }).filter(p => p.n).sort((x, y) => y.rate - x.rate);
        body = `<table><thead><tr><th>${avatar ? 'Two-pack deck' : 'Deck'}</th><th>Wins</th><th>Losses</th><th>Draws</th><th>Avg turns</th></tr></thead><tbody>${[...rows].filter(r => r.games).sort((x, y) => rate(y) - rate(x)).map(r => `<tr><td>${esc(deckNameOf(r.a))}</td><td>${pct(r.wa, r.games)}</td><td>${pct(r.wb, r.games)}</td><td>${pct(r.dr, r.games)}</td><td>${(r.turns / Math.max(1, r.games)).toFixed(1)}</td></tr>`).join('')}</tbody></table>
        ${avatar ? `<h3 style="margin-top:14px">Packs</h3><table><thead><tr><th>Pack</th><th>Average win rate with any partner</th></tr></thead><tbody>${packs.map(p => `<tr><td>${esc(MTG_PACKS[p.id].title || p.id)}</td><td>${Math.round(p.rate * 100)}%</td></tr>`).join('')}</tbody></table>` : ''}`;
      } else {
        body = `<table><thead><tr><th>Pairing</th><th>A wins</th><th>B wins</th><th>Draws</th><th>Avg turns</th>${cmd ? '<th>By commander damage</th>' : ''}</tr></thead><tbody>${rows.map(r => `<tr><td>${esc(deckNameOf(r.a))} (A) vs ${esc(deckNameOf(r.b))} (B)</td><td>${pct(r.wa, r.games)}</td><td>${pct(r.wb, r.games)}</td><td>${pct(r.dr, r.games)}</td><td>${(r.turns / Math.max(1, r.games)).toFixed(1)}</td>${cmd ? `<td>${pct(r.cmdW, r.games)}</td>` : ''}</tr>`).join('')}</tbody></table>`;
      }
      S[htmlKey] = `${body}<p class="fineprint">${done2} games played. ${ranked ? 'Draws count as half a win in the ranking. ' : ''}These results measure the computer player's skill with each deck as well as the deck itself. Turns count both players' turns.${errors ? ` ${errors} games stopped on an error.` : ''}</p>`;
      if ($('#simOut') && (S.set === 'avatar') === avatar && arenaSet() === arena) $('#simOut').innerHTML = S[htmlKey];
    };
    const done = () => { simRunning = false; simTimer = null; draw(); syncBatchUi(); };
    out.textContent = 'Running…'; next();
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '–');

  // ---------- Game driver ----------
  // Three- and four-player Commander: Foundations decks, played on screen, watched or simulated.
  const multiOn = () => S.set !== 'avatar' && S.players > 2 && ['digital', 'watch', 'batch'].includes(S.mode);
  const seatCount = () => (multiOn() ? S.players : 2);
  // Foundations and Arena pick whole decks; each set keeps its own picks.
  const arenaSet = () => S.set === 'arena';
  const curDecks = () => (arenaSet() ? S.arena : S.decks);
  const deckIds = () => Object.keys(arenaSet() ? MTG_ARENA : MTG_DECKS);
  const saveDecks = () => store.set(arenaSet() ? 'ft-arena' : 'ft-decks', curDecks());
  // Every seat has a deck; a new seat starts on a deck nobody has yet.
  function fillDecks() {
    const all = deckIds(), list = curDecks();
    for (let i = 0; i < list.length; i++) if (!all.includes(list[i])) list[i] = all.find(id => !list.includes(id)) || all[0];
    while (list.length < 4) list.push(all.find(id => !list.includes(id)) || all[0]);
  }
  function randomComputerDecks() {
    const all = deckIds(), list = curDecks();
    for (let k = 1; k < seatCount(); k++) { const free = all.filter(id => !list.slice(0, k).includes(id)); list[k] = free[Math.floor(Math.random() * free.length)]; }
    saveDecks();
  }
  const seatDecks = () => (S.set === 'avatar' ? S.jump.map(p => p.join('+')) : curDecks().slice(0, seatCount()));
  // The same deck at two seats gets a II, then a III.
  const seatName = (ids, i) => { const k = ids.slice(0, i).filter(x => x === ids[i]).length; return deckNameOf(ids[i]) + (k ? ' ' + ['II', 'III', 'IV'][k - 1] : ''); };
  function makeCfg(seed) {
    const ids = seatDecks(), watch = S.mode === 'watch';
    const names = watch ? ids.map((d, i) => seatName(ids, i)) : ids.length > 2 ? ['You', ...ids.slice(1).map((d, i) => seatName(ids, i + 1))] : ['You', 'Computer'];
    return { seed, ui: true, v: RULES_V, mode: S.mode, seats: ids.map((deck, i) => (i === 0
      ? { deck, kind: watch ? 'ai' : 'human', physical: S.mode === 'physical', name: names[0] }
      : { deck, kind: 'ai', name: names[i] })) };
  }
  const G = { g: null, it: null, dec: null, answers: [], speed: 1, paused: false, fc: null, passMode: null, passTurn: 0, ctl: { ...MTG_POLICY.defaults(), ...(store.get('ft-control') || {}) }, logOpen: false, picks: [], pending: null, seenFx: 0, seenNotice: 0, notices: [], timer: null, undo: [], actionStart: null, holdOnce: false, replay: false, spot: null, presenting: false, thinking: null, thinkThen: null, handOffIds: null, veil: null, stepOnce: false, lifeShown: [40, 40], lifeFlash: {}, lifeTimer: {}, cmdSeen: {}, cmdUntil: {}, aim: null, hoverSi: null };
  MTG_SOUND.configure(store.get('ft-sound'));
  const sfx = name => MTG_SOUND.play(name);
  const saveSound = s => store.set('ft-sound', MTG_SOUND.configure(s));
  const soundLabel = () => `Sound: ${MTG_SOUND.state.muted ? 'off' : 'on'}`;
  function toggleMute() {
    saveSound({ muted: !MTG_SOUND.state.muted });
    if (S.screen === 'game') render(); else if ($('#snd')) $('#snd').textContent = soundLabel();
  }
  const PACE = { slow: 0.6, normal: 1, fast: 1.9 };
  G.ctl.pace = PACE[G.ctl.pace] ? G.ctl.pace : 'normal';
  // How fast the table plays things back. Watch mode has its own speed button.
  const pace = () => G.speed * (isWatch() ? 1 : PACE[G.ctl.pace]);
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function startGame() {
    const seed = (Math.random() * 2 ** 31) >>> 0;
    if (G.fc === 'temp') G.fc = null;
    bootLoaded(makeCfg(seed), []);
  }
  function bootLoaded(cfg, answers, manual = []) {
    stopBatch();
    const need = bundlesFor(cfg);
    if (!need.length) return boot(cfg, answers, manual);
    S.screen = 'loading'; app.onclick = null;
    app.innerHTML = '<div class="loadingcards">Shuffling your packs…</div>';
    Promise.all(need.map(loadBundle)).then(() => boot(cfg, answers, manual)).catch(() => { app.innerHTML = '<div class="loadingcards">Could not load the card images. Check your connection and reload.</div>'; });
  }
  function resume(save) {
    S.mode = save.cfg.mode;
    const ds = save.cfg.seats.map(s => s.deck);
    if (ds[0].includes('+')) { S.set = 'avatar'; S.jump = ds.map(d => d.split('+')); } else if (window.MTG_ARENA && MTG_ARENA[ds[0]]) { S.set = 'arena'; S.arena = ds.concat(S.arena.slice(ds.length)); if (ds.length > 2) S.players = ds.length; } else { S.set = 'foundations'; S.decks = ds.concat(S.decks.slice(ds.length)); if (ds.length > 2) S.players = ds.length; }
    bootLoaded(save.cfg, save.answers, save.manual || []);
  }
  // Only the human game that owns ft-save may clear it (watch, batch and lab never write it).
  function ownsSave(cfg = G.cfg) {
    if (!cfg || cfg.mode === 'watch' || cfg.lab) return false;
    const s = store.get('ft-save');
    return !!(s && s.cfg && s.cfg.seed === cfg.seed && s.cfg.mode === cfg.mode);
  }
  const clearSave = (cfg = G.cfg) => { if (ownsSave(cfg)) store.del('ft-save'); };
  function boot(cfg, answers, manual = []) {
    stopShow();
    if (cfg.mode !== 'watch' || cfg.lab) G.speed = 1;
    Object.assign(G, { feed: [], recorded: false, meOut: false, outSeen: false, pin: null, atkTo: new Map(), dec: null, picks: [], pending: null, notices: [], seenNotice: 0, paused: !!cfg.lab, passMode: null, actionStart: null, holdOnce: false, hasBlockerShift: false });
    // A save that no longer replays would fail on every Resume, so it is dropped with a message.
    try { MTG_UNDO.load(G, cfg, answers, manual); } catch (e) { console.error(e); const owned = ownsSave(cfg); if (owned) store.del('ft-save'); return engineFailed(owned ? 'This saved game could not be loaded, so it was removed.' : 'This game could not be loaded.'); }
    G.me = 0; S.screen = 'game';
    syncLife(); Object.assign(G, { cmdSeen: G.g.players.map(p => Object.values(p.cmdDmg).reduce((a, n) => a + n, 0)), cmdUntil: {}, aim: null, hoverSi: null });
    app.onclick = null;
    buildTable();
    G.seenNotice = G.g.notices.length;
    syncManualPay();
    pump();
  }
  function save() {
    if (G.cfg.mode === 'watch' || G.cfg.lab) return;
    if (G.g.over || (G.g.multi && G.g.players[G.me].out)) { clearSave(); return; }
    store.set('ft-save', { cfg: G.cfg, answers: G.answers, manual: G.manual, label: `${deckNameOf(G.cfg.seats[0].deck)} vs ${G.cfg.seats.slice(1).map(x => deckNameOf(x.deck)).join(', ')}, turn ${G.g.turnNo}` });
  }
  function saveOnLeave() {
    if (S.screen === 'game' && G.g && G.cfg && !G.replay && G.cfg.mode !== 'watch' && !G.cfg.lab && !G.g.over && !G.meOut && !(G.g.multi && G.g.players[G.me] && G.g.players[G.me].out)) save();
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveOnLeave(); });
  addEventListener('pagehide', saveOnLeave);
  const feed = a => {
    try { MTG_UNDO.feed(G, a, human(G.r.value.player)); }
    catch (e) { console.error(e); G.r = { done: true }; G.dec = null; engineFailed('The rules engine hit an error and this game cannot continue.'); throw e; }
  };
  function engineFailed(msg) {
    clearTimeout(G.timer); closeModal(); S.screen = 'error'; app.onclick = null;
    app.innerHTML = `<div class="loadingcards" role="alert">${esc(msg)}<br><button class="btn main" id="errmenu" style="margin-top:14px">Back to the menu</button></div>`;
    $('#errmenu').onclick = menu;
  }
  const human = p => G.g.players[p].kind === 'human';
  function pump() {
    if (G.presenting) return;
    clearTimeout(G.timer);
    let budget = 400;
    while (!G.r.done && budget-- > 0) {
      const d = G.r.value;
      if (G.passMode === 'turn' && G.g.turnNo !== G.passTurn) G.passMode = null;
      if (human(d.player)) {
        if (d.kind === 'priority' && !G.holdOnce && autoPass(d)) { feed(-1); if (consumeFx()) return; continue; }
        G.holdOnce = false;
        if (d.kind === 'priority' || d.kind === 'blocks') G.passMode = null;
        G.dec = d; onDecision(d); render(); save(); return;
      }
      if (G.paused && !G.stepOnce) { G.dec = null; render(); return; }
      const a = aiDecide(G.g, d);
      const wasPass = d.kind === 'priority' && a === -1;
      if (G.passMode === 'opp' && ((d.kind === 'priority' && a !== -1) || (d.kind === 'attackers' && a.length))) G.passMode = null;
      const action = cpuAction(d, a);
      // The decision is already made. The pause only shows it, so nothing here can change the game.
      if (action) { think(d.player, () => { if (!commitCpu(a, action)) pump(); }); return; }
      if (commitCpu(a, action)) return;
      if (wasPass && isWatch() && !G.paused && (d.step === 'main1' || d.step === 'damage')) { render(); G.timer = setTimeout(pump, 200 / pace()); return; }
    }
    if (G.r.done) { G.dec = null; clearSave(); render(); return; }
    render(); G.timer = setTimeout(pump, 0);
  }
  // What the computer is about to do that deserves a thinking pause. Passes and follow-up choices don't.
  function cpuAction(d, a) {
    if (d.kind === 'priority' && a !== -1) { const x = d.actions[a]; return x.type === 'float' ? null : { ...x, pid: d.player }; }
    if (d.kind === 'attackers' && a.length) return { type: 'attack' };
    if (d.kind === 'blocks' && a.length) return { type: 'block' };
    return null;
  }
  // One whole computer action: the answer, then any choices that belong to it, then its presentation.
  function commitCpu(a, action) {
    feed(a);
    while (!G.r.done && !human(G.r.value.player) && ['choose', 'number', 'pay'].includes(G.r.value.kind)) feed(aiDecide(G.g, G.r.value));
    return consumeFx(action);
  }
  function think(pid, then) {
    G.presenting = true; G.thinking = pid; G.thinkThen = then; G.dec = null; render();
    G.timer = setTimeout(() => { G.presenting = false; G.thinking = null; G.thinkThen = null; then(); }, MTG_ANIM.thinkMs(Math.random) / pace());
  }
  // Moves engine effects to the screen. Returns true when a presentation started, and that presentation calls pump when it ends.
  const aiDecide = (g, d) => (g.cfg.lab ? MTG_LAB.decide(g, d) : AI.decide(g, d));
  function consumeFx(action) {
    const evs = G.g.events; G.g.events = [];
    if (G.cfg.lab) labFeed(evs);
    const beats = MTG_ANIM.plan(evs, { isCpu: p => !human(p), active: G.g.active, action });
    for (const e of evs) if (e.type === 'cast' && (e.pid !== G.me || isWatch())) G.feed = [e.id, ...G.feed.filter(x => x !== e.id)].slice(0, 5);
    for (const e of evs) if (e.type === 'eliminated' && !G.replay) koBanner(e.pid, e.place);
    leaveGhosts(evs);
    for (const e of evs) if (e.type === 'dmg') { const el = document.querySelector(`.field .card[data-group*=",${e.id},"]`); if (el) e.rect = el.getBoundingClientRect(); }
    const flights = evs.filter(e => (e.type === 'cast' && human(e.pid)) || (e.type === 'move' && e.from === 'hand' && (e.to === 'gy' || e.to === 'exile'))).map(e => { const el = document.querySelector(`.hand .card[data-id="${e.id}"], .cmdz .card[data-id="${e.id}"], .topplay .card[data-id="${e.id}"]`); return el && { e, from: el.getBoundingClientRect() }; }).filter(Boolean);
    if (!beats.length) { render(); collectNotices(); eventSounds(evs, true); playFlights(flights); return false; }
    eventSounds(evs, false);
    G.stepOnce = false;
    G.presenting = true; G.dec = null;
    for (const b of beats) if (b.t === 'flip') b.from = sourceRect(b.id, b.pid);
    const top = $('#stackview .stackitem:last-child');
    G.stackFrom = top ? ($('img', top) || top).getBoundingClientRect() : null;
    G.veil = MTG_ANIM.veilFor(beats);
    render();
    collectNotices();
    playFlights(flights);
    MTG_ANIM.run(beats, showBeat, (ms, fn) => { G.timer = setTimeout(fn, ms / pace()); }, endShow);
    return true;
  }
  function endShow() {
    hideSpot(); clearGhosts(true);
    G.presenting = false; G.veil = null;
    tickLife();
    pump();
  }
  // Finishes the current presentation immediately so a human click or hotkey is never swallowed.
  function finishShow() {
    if (!G.presenting) return;
    clearTimeout(G.timer);
    if (G.thinking !== null && G.thinkThen) {
      const fn = G.thinkThen;
      G.thinkThen = null; G.thinking = null; G.presenting = false;
      fn();
      return;
    }
    endShow();
  }
  function stopShow() {
    clearTimeout(G.timer); hideSpot(); clearGhosts(); hideTip();
    document.querySelectorAll('.vanish').forEach(x => x.remove());
    Object.assign(G, { presenting: false, thinking: null, thinkThen: null, handOffIds: null, veil: null, stepOnce: false, aim: null, hoverSi: null });
  }
  function showBeat(b) {
    const v = G.veil; clearGhosts(true);
    const ms = b.ms / pace();
    switch (b.t) {
      case 'flip': showSpot(b.id, b.from, ms); sfx(G.g.isT(G.g.obj(b.id), 'Land') ? 'land' : 'cast'); break;
      case 'announce': showSpot(b.id, null, ms, b.label); sfx('cast'); v.arrows = b.targets; renderLines(); break;
      case 'hold': v.arrows = b.targets; renderLines(); break;
      case 'taps': b.ids.forEach(id => v.tap.delete(id)); sfx('tap'); render(); break;
      case 'stack': {
        const spot = $('#spot'), from = spot ? ($('.flipper img', spot) || spot).getBoundingClientRect() : null;
        hideSpot();
        v.arrows = null; v.stackHide = Math.max(0, v.stackHide - 1); render();
        const item = $('#stackview .stackitem:last-child');
        const src = item && item.dataset.src ? G.g.obj(+item.dataset.src) : null;
        if (from && item && src && ms > 0) flyGhost(src, from, ($('img', item) || item).getBoundingClientRect(), ms, { hideEl: item, beat: true });
        break;
      }
      case 'land': case 'resolve': if (b.t === 'resolve') sfx('resolve'); resolveBeat(b, ms); break;
      case 'attack': v.attack.delete(b.id); v.tap.delete(b.id); sfx('attack'); render(); break;
      case 'fx': popFx(b.e); break;
      default: hideSpot();
    }
  }
  function popFx(e) {
    if (e.type === 'dmg') { floatOn(`[data-id="${e.id}"]`, `-${e.n}`, 'var(--bad)', e.rect); sfx('damage'); }
    if (e.type === 'life') { floatOn(`[data-orb="${e.pid}"]`, (e.n > 0 ? '+' : '') + e.n, e.n > 0 ? 'var(--ok)' : 'var(--bad)'); sfx(e.n > 0 ? 'gain' : 'damage'); tickLife(e.pid); }
  }
  // Sounds for what has no beat of its own. all also covers what beats would have played.
  function eventSounds(evs, all) {
    for (const e of evs) {
      if (e.type === 'draw') sfx('draw');
      if (e.type === 'die') sfx('death');
      if (e.type === 'cast' && human(e.pid)) sfx('cast');
      if (!all) continue;
      if (e.type === 'tap') sfx('tap');
      if (e.type === 'enter' && G.g.isT(G.g.obj(e.id), 'Land')) sfx('land');
      if (e.type === 'resolve' || e.type === 'fizzle') sfx('resolve');
    }
  }
  // Permanents leaving the battlefield fly toward their graveyard, exile, command or library tile.
  function leaveGhosts(evs) {
    if (reducedMotion()) return;
    const ms = Math.round(260 / Math.max(0.6, Math.min(2, pace())));
    for (const e of evs) {
      if (e.type !== 'leave' || e.to === 'hand') continue;
      const el = document.querySelector(`.field .card[data-group*=",${e.id},"]`); if (!el) continue;
      const box = el.getBoundingClientRect(); if (box.width <= 0 || box.height <= 0) continue;
      const o = G.g.obj(e.id), to = o && zoneRect({ owner: o.owner, zone: e.to });
      if (o && to) { flyGhost(o, box, to, ms, { fade: !!o.token }); continue; }
      const w = el.offsetWidth, h = el.offsetHeight, c = el.cloneNode(true);
      c.removeAttribute('data-id'); c.removeAttribute('data-group'); c.classList.remove('playable', 'pickable', 'picked');
      c.classList.add('vanish', 'fadeout');
      Object.assign(c.style, { left: box.left + box.width / 2 - w / 2 + 'px', top: box.top + box.height / 2 - h / 2 + 'px', width: w + 'px', height: h + 'px' });
      c.style.setProperty('--cw', w + 'px');
      document.body.appendChild(c);
      setTimeout(() => c.remove(), 400);
    }
  }
  // My own casts and discards travel from the hand to the stack or the graveyard.
  function playFlights(list) {
    const ms = flipMs();
    for (const { e, from } of list) {
      const o = G.g.obj(e.id); if (!o) continue;
      const item = e.type === 'cast' ? ($(`#stackview .stackitem[data-src="${e.id}"]`) || $('#stackview .stackitem:last-child')) : null;
      const to = item ? ($('img', item) || item).getBoundingClientRect() : zoneRect(o);
      if (!to) continue;
      flyGhost(o, from, to, ms, { hideEl: item });
    }
  }
  function syncLife() { for (const id of Object.keys(G.lifeTimer)) clearInterval(G.lifeTimer[id]); Object.assign(G, { lifeTimer: {}, lifeFlash: {}, lifeShown: G.g.players.map(p => p.life) }); }
  // Life totals count to their new value instead of jumping.
  function tickLife(only) {
    for (const pid of only === undefined ? G.g.players.map(p => p.id) : [only]) {
      if (G.lifeTimer[pid] || G.lifeShown[pid] === G.g.players[pid].life) continue;
      const flash = G.g.players[pid].life < G.lifeShown[pid] ? 'hit' : 'heal';
      const paint = () => { for (const a of document.querySelectorAll(`[data-orb="${pid}"]`)) { $('.orb', a).textContent = G.lifeShown[pid]; a.classList.remove('hit', 'heal'); if (G.lifeFlash[pid]) a.classList.add(G.lifeFlash[pid]); const h = a.closest('.hud'); if (h) h._html = null; } };
      G.lifeFlash[pid] = flash; paint();
      const steps = Math.max(1, Math.min(14, Math.abs(G.g.players[pid].life - G.lifeShown[pid])));
      G.lifeTimer[pid] = setInterval(() => {
        const to = G.g.players[pid].life, gap = to - G.lifeShown[pid];
        if (!gap) { clearInterval(G.lifeTimer[pid]); delete G.lifeTimer[pid]; G.lifeFlash[pid] = ''; paint(); return; }
        G.lifeShown[pid] += Math.sign(gap) * Math.max(1, Math.ceil(Math.abs(gap) / steps));
        if (Math.sign(to - G.lifeShown[pid]) === -Math.sign(gap)) G.lifeShown[pid] = to;
        paint();
      }, 520 / steps);
    }
  }
  // A spell or land leaves the spot/stack for its final slot, revealing the real card on the exact frame it lands.
  function resolveBeat(b, ms) {
    const o = G.g.obj(b.id), spot = $('#spot');
    const from = spot ? ($('.flipper img', spot) || spot).getBoundingClientRect() : G.stackFrom;
    hideSpot();
    G.stackFrom = null;
    G.veil.hide.delete(b.id);
    G.handOffIds = new Set([b.id]);
    render();
    G.handOffIds = null;
    const el = o && o.zone === 'bf' ? document.querySelector(`.field .card[data-group*=",${o.id},"]`) : null;
    const to = el ? el.getBoundingClientRect() : zoneRect(o);
    if (!o || !from || !to) return;
    // Keep existing multi-card stacks visible while the new card lands on them; hide a solo card until hand-off.
    const hideEl = el && el.dataset.group === `,${o.id},` ? el : null;
    flyGhost(o, from, to, ms, { hideEl, beat: true });
  }
  function sourceRect(id, pid) {
    const hud = G.g.multi ? '#hudP' + pid : pid === G.me ? '#hudM' : '#hudT';
    for (const sel of [`.board .card[data-id="${id}"]`, `${hud} .oppcards`, `${hud} .avatar`]) {
      const el = document.querySelector(sel), r = el && el.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) return r;
    }
    return null;
  }
  function zoneRect(o) {
    if (!o) return null;
    const hud = G.g.multi ? '#hudP' + o.owner : o.owner === G.me ? '#hudM' : '#hudT';
    const el = o.zone === 'bf' ? document.querySelector(`.field .card[data-group*=",${o.id},"]`)
      : o.zone === 'command' ? document.querySelector(`${hud} .cmdz`)
      : o.zone === 'lib' ? document.querySelector(`${hud} .ztile.lib`)
      : document.querySelector(`.ztile[data-pid="${o.owner}"][data-zone="${o.zone === 'exile' ? 'exile' : 'gy'}"]`);
    const r = el && el.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? r : null;
  }
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  const flipMs = () => Math.round(240 / Math.max(0.6, Math.min(2, pace())));
  function clearGhosts(beatOnly) {
    for (const x of document.querySelectorAll(beatOnly ? '.flyer[data-beat]' : '.flyer')) {
      if (x._reveal) { x._reveal(); x._reveal = null; }
      x.remove();
    }
  }
  function motion(el, frames, ms, easing = EASE) { return (!reducedMotion() && ms > 0 && el && el.animate) ? el.animate(frames, { duration: ms, easing, fill: 'forwards' }) : null; }
  // The offset and scale that put el's box over target.
  function fromTo(box, target) { return `translate(${target.left + target.width / 2 - box.left - box.width / 2}px, ${target.top + target.height / 2 - box.top - box.height / 2}px) scale(${box.width > 0 ? target.width / box.width : 1})`; }
  function flyGhost(o, from, to, ms, opts = {}) {
    const reveal = () => { if (opts.hideEl) opts.hideEl.style.visibility = ''; };
    if (!o || !from || !to || from.width <= 0 || to.width <= 0 || reducedMotion() || ms <= 0) { reveal(); return null; }
    const g = document.createElement('img'); g.className = 'flyer'; g.src = imgOf(o); g.alt = '';
    if (opts.beat) g.dataset.beat = '1';
    const h = from.width * (680 / 488), top = from.top + (from.height - h) / 2;
    Object.assign(g.style, { left: from.left + 'px', top: top + 'px', width: from.width + 'px' });
    if (opts.hideEl) opts.hideEl.style.visibility = 'hidden';
    g._reveal = reveal;
    document.body.appendChild(g);
    const gBox = { left: from.left, top, width: from.width, height: h };
    const anim = motion(g, [{ transform: 'none', opacity: 1 }, { transform: fromTo(gBox, to), opacity: opts.fade ? 0 : 1 }], ms, EASE);
    const finish = () => { if (g._reveal) { g._reveal(); g._reveal = null; } g.remove(); };
    if (anim) { anim.onfinish = finish; anim.oncancel = finish; } else finish();
    return g;
  }
  function collectNotices() {
    const all = G.g.notices;
    for (; G.seenNotice < all.length; G.seenNotice++) { const n = all[G.seenNotice]; if (n.pid === G.me) { G.notices.push(n.msg); if (G.notices.length > 12) G.notices.shift(); } }
    renderNotices();
  }
  // The card leaves wherever it was, flips face up and grows at the centre of the table.
  function showSpot(id, from, ms, label) {
    hideSpot();
    const o = G.g.obj(id); if (!o) return;
    const who = G.g.players[o.controller !== undefined && o.controller !== null ? o.controller : o.owner].name;
    const verb = label ? esc(label.includes(o.name) ? label : `${o.name}: ${label}`) : `${esc(who)} ${G.g.isT(o, 'Land') ? 'plays' : 'casts'} ${esc(o.name)}`;
    const el = document.createElement('div'); el.className = 'spot'; el.id = 'spot'; el.dataset.id = id;
    el.innerHTML = `<div class="flipper"><img src="${imgOf(o)}" alt="${esc(o.name)}"><div class="bk"></div></div><p>${verb}</p>`;
    document.body.appendChild(el);
    if (!from || reducedMotion()) { motion(el, [{ opacity: 0 }, { opacity: 1 }], Math.min(ms, 200)); return; }
    motion(el, [{ transform: fromTo(el.getBoundingClientRect(), from) }, { transform: 'none' }], ms);
    motion($('.flipper', el), [{ transform: 'rotateY(180deg)' }, { transform: 'none' }], ms);
  }
  function hideSpot() { const s = $('#spot'); if (s) s.remove(); }
  function floatOn(sel, text, color, rect) {
    const el = $(sel); if (!el && !rect) return;
    const box = rect || el.getBoundingClientRect(), host = $('.board').getBoundingClientRect();
    const f = document.createElement('div'); f.className = 'float'; f.textContent = text; f.style.color = color;
    f.style.left = (box.left - host.left + box.width / 2 - 10) + 'px'; f.style.top = (box.top - host.top + box.height / 3) + 'px';
    $('.board').appendChild(f); setTimeout(() => f.remove(), 1000);
    if (el && el.classList.contains('card')) { el.classList.add('dmg-flash'); setTimeout(() => el.classList.remove('dmg-flash'), 450); }
  }
  const autoPass = d => MTG_POLICY.autoPass(G.g, d, { fullControl: !!G.fc, undoable: G.undo.length > 0, stops: G.ctl.stops, cautious: G.ctl.cautious, passMode: G.passMode });
  // Full Control turns off automatic payment. It goes in the manual list so replays ask the same prompts.
  function syncManualPay() {
    const p = G.g.players[G.me], on = !!G.fc;
    if (isWatch() || G.g.over || !!p.manualPay === on) return;
    const x = { pid: G.me, key: 'manualPay', n: on ? 1 : 0, at: G.answers.length };
    G.manual.push(x); applyManual(x);
  }
  function setFullControl(mode) {
    if (isWatch()) return;
    G.fc = mode; syncManualPay(); render();
    if (!G.fc && G.dec && G.dec.kind === 'priority' && autoPass(G.dec)) answer(-1);
  }
  function passWith(mode) {
    const d = G.dec; if (!d || d.kind !== 'priority') return;
    G.passMode = mode; G.passTurn = G.g.turnNo; answer(-1);
  }
  function tapAllLands() {
    const isLand = id => G.g.isT(G.g.obj(id), 'Land');
    for (let guard = 0; guard < 60 && G.dec; guard++) {
      const d = G.dec;
      if (d.kind === 'pay') { const id = d.sources.find(isLand); if (!id) return; answer(id); continue; }
      if (d.kind !== 'priority') return;
      const i = d.actions.findIndex(a => a.type === 'float' && isLand(a.id));
      if (i < 0) return;
      answer(i);
    }
  }
  function answer(a) {
    const was = G.dec;
    closePop(); clearRaised(); G.dec = null; G.picks = []; G.pending = null;
    if (G.fc === 'temp' && was && was.kind === 'priority' && a === -1) { G.fc = null; syncManualPay(); }
    feed(a);
    if (!consumeFx()) pump();
  }
  function onDecision(d) {
    G.picks = []; G.pending = null; G.attackSet = new Set(); G.atkTo = new Map(); G.blocks = [];
    if (d.kind === 'attackers') seedAttackers(d);
    if (d.kind === 'choose' || d.kind === 'number') {
      const inline = d.kind === 'choose' && !d.confirm && !d.cards && d.options.every(o => o.player !== undefined || (o.obj && G.g.obj(o.obj).zone === 'bf')) && d.options.some(o => o.obj || o.player !== undefined);
      if (!inline) openChoiceModal(d);
    }
    if (d.kind === 'mulligan') openMulligan(d);
  }
  // Everything since the last commit can be replayed away, one answer at a time.
  const canCancel = () => G.actionStart !== null && G.undo.length > G.actionStart;
  const cancelToPriority = () => rewind(G.undo.length - G.actionStart);
  function rewind(n) {
    if (n <= 0 || !G.undo.length) return;
    clearTimeout(G.timer); closePop(); closeModal(); hideZoom();
    MTG_UNDO.undo(G, n);
    syncLife();
    Object.assign(G, { dec: null, picks: [], pending: null, holdOnce: true, seenNotice: G.g.notices.length });
    syncManualPay();
    pump();
  }
  // Selections not yet confirmed are the most recent thing to take back.
  function undoSelection() {
    const d = G.dec;
    if (d.kind === 'attackers') { const extra = [...G.attackSet].filter(canDeselectAttacker); if (!extra.length) return false; const id = extra[extra.length - 1]; G.attackSet.delete(id); G.atkTo.delete(id); return true; }
    if (d.kind === 'blocks') { if (G.pending) { G.pending = null; return true; } if (!G.blocks.length) return false; G.blocks.pop(); return true; }
    if (d.kind === 'choose' && G.picks.length) { G.picks.pop(); if ($('#mbg')) openChoiceModal(d); return true; }
    return false;
  }
  const canUndo = () => { const d = G.dec; if (!d || isWatch()) return false; return G.undo.length > 0 || (d.kind === 'attackers' && [...G.attackSet].some(canDeselectAttacker)) || (d.kind === 'blocks' && (G.pending || G.blocks.length > 0)) || (d.kind === 'choose' && G.picks.length > 0); };
  function undoStep() {
    if (!G.dec || isWatch()) return;
    if (undoSelection()) return render();
    rewind(1);
  }

  // ---------- Card simulator ----------
  // A simulator game is a watched game whose "You" seat only ever plays the chosen card. It is never saved or counted in stats.
  function labStart(card, run = false) {
    const id = S.set === 'avatar' ? S.jump[0].join('+') : curDecks()[0];
    if (!G.lab || G.lab.deck !== id) G.lab = { deck: id, q: '', tab: 'how' };
    const names = MTG_LAB.deckCards(deckOf(id));
    const first = names.find(n => !getDefSafe(n).types.includes('Land')) || names[0];
    Object.assign(G.lab, { card: card || G.lab.card || first, narr: [], logSeen: 0, ran: run });
    if (!run) G.lab.tab = 'how';
    G.lab.narr.push({ kind: 'intro', text: run ? 'Watching the card in action.' : 'Press "See it in action" to play this card on the table. Your side only plays this card. The opponent attacks and blocks but casts nothing.' });
    bootLoaded(MTG_LAB.cfg(id, G.lab.card, 7), []);
    if (run) setTimeout(() => { if (G.cfg && G.cfg.lab && G.paused) labGo(); }, 60);
  }
  function labGo() {
    G.lab.ran = true; G.lab.tab = 'action';
    if (!G.lab.narr.some(l => l.kind === 'turn')) G.lab.narr.push({ kind: 'turn', text: 'Turn 1: your turn.' });
    renderLabPanel(); G.paused = false; render(); pump();
  }
  const getDefSafe = n => { try { return MTG.getDef(n); } catch { return { types: [] }; } };
  const symHtml = s => esc(s).replace(/\{([^}]+)\}/g, (_, k) => k === 'T' ? '<span class="mana mC" title="Tap">⟳</span>' : `<span class="mana m${/^[WUBRG]$/.test(k) ? k : 'C'}">${esc(k)}</span>`);
  function labExplainHtml(name) {
    const ex = MTG_EXPLAIN.card(name);
    return `<div class="labtitle"><img src="${imgOf(name)}" alt="${esc(name)}"><div><b>${esc(name)}</b><span>${esc(ex.typeLine || '')}</span>${ex.costText ? `<span>Cost ${symHtml(ex.costText)}</span>` : ''}</div></div>` +
      ex.sections.map(s => `<h4>${esc(s.title)}</h4>${s.items.map(it => `<p>${it.label ? `<b>${symHtml(it.label)}.</b> ` : ''}${symHtml(it.text)}${it.how ? `<br><i>${symHtml(it.how)}</i>` : ''}${it.tip ? `<br><small>${symHtml(it.tip)}</small>` : ''}</p>`).join('')}`).join('');
  }
  function renderLabPanel() {
    const el = $('#labp'); if (!el || !G.lab) return;
    const names = MTG_LAB.deckCards(deckOf(G.lab.deck)).sort((a, b) => { const x = getDefSafe(a), y = getDefSafe(b); return (x.types.includes('Land') - y.types.includes('Land')) || (x.cmc - y.cmc) || a.localeCompare(b); });
    const tab = G.lab.tab, card = G.lab.card;
    const btn = G.lab.ran ? (G.g.over ? 'Watch it again' : 'Restart the demo') : 'See it in action';
    el.innerHTML = `<div class="labhead"><div><b>Card simulator</b><span>${esc(deckNameOf(G.lab.deck))}: ${names.length} different cards</span></div><button class="ghost sm" data-act="quit">Back</button></div>
      <input class="labq" id="labq" placeholder="Search this deck" aria-label="Search this deck" value="${esc(G.lab.q)}">
      <div class="labcards" id="labcards">${names.map(n => `<button class="labcard ${n === card ? 'on' : ''}" data-act="labpick" data-name="${esc(n)}" title="${esc(n)}" aria-label="${esc(n)}" aria-pressed="${n === card}"><img src="${imgOf(n)}" alt="" loading="lazy"></button>`).join('')}</div>
      <div class="labbody" id="labbody">
        <div class="labbtns"><button class="btn main" data-act="labrun">${btn}</button></div>
        <div class="tabs"><button class="${tab === 'how' ? 'on' : ''}" data-act="labtab" data-tab="how" aria-pressed="${tab === 'how'}">How it works</button><button class="${tab === 'action' ? 'on' : ''}" data-act="labtab" data-tab="action" aria-pressed="${tab === 'action'}">In action</button></div>
        ${tab === 'how' ? `<div class="labex">${labExplainHtml(card)}</div>` : `<div class="labnarr" id="labnarr"></div>`}
      </div>`;
    const q = $('#labq', el);
    const filter = () => { const v = q.value.toLowerCase(); G.lab.q = q.value; $$('.labcard', el).forEach(b => { b.style.display = !v || b.dataset.name.toLowerCase().includes(v) ? '' : 'none'; }); };
    q.oninput = filter; filter();
    const on = $('.labcard.on', el); if (on) on.scrollIntoView({ block: 'nearest' });
    renderLabNarr();
  }
  function renderLabNarr() {
    const box = $('#labnarr'); if (!box) return;
    box.innerHTML = G.lab.narr.map(l => `<div class="ln ln-${l.kind}">${symHtml(l.text)}</div>`).join('');
    const body = $('#labbody'); if (body) body.scrollTop = body.scrollHeight;
  }
  // The play-by-play: plain explanations of the card's moments, with the game log underneath in grey.
  function labFeed(evs) {
    const g = G.g, lab = G.lab; if (!lab) return;
    const said = MTG_LAB.narrate(g, evs);
    const youVerb = m => m.replace(/^You (search)es/, 'You $1').replace(/^You (\w+?)s\b/, 'You $1');
    const logs = g.logs.slice(lab.logSeen).filter(l => l.kind !== 'turn' && !/^Card simulator/.test(l.msg)).map(l => ({ kind: 'log', text: youVerb(l.msg) }));
    lab.logSeen = g.logs.length;
    const turn = said.filter(x => x.kind === 'turn'), rest = said.filter(x => x.kind !== 'turn');
    lab.narr.push(...turn, ...rest, ...logs);
    if (said.some(x => x.kind === 'end')) { lab.ran = true; setTimeout(renderLabPanel, 0); }
    renderLabNarr();
  }

  // ---------- Layout ----------
  function buildTable() {
    const p = G.g.players; G.cardEls = new Map();
    const col = i => `var(--${colorOf(p[i].deck)})`;
    document.documentElement.style.setProperty('--me', col(0)); document.documentElement.style.setProperty('--them', col(1));
    const multi = G.g.multi, n = p.length;
    const mid = '<div class="midwrap"><div id="notices"></div><div class="mid" id="mid"></div></div>';
    // Three or four players: every field is on screen. I sit bottom-left (or along the bottom with three)
    // and turns go clockwise: top-left, top-right, then bottom-right.
    const pane = (pid, pos) => {
      const top = pos === 'tl' || pos === 'tr', k = 'P' + pid;
      const back = `<div class="backrow"><div class="row" id="lands${k}"></div><div class="row" id="others${k}"></div></div>`, crs = `<div class="row" id="cr${k}"></div>`;
      const field = `<div class="field ${top ? 'theirs' : 'mine'}" id="field${k}">${top ? back + crs : crs + back}</div>`, hud = `<div class="hud phud" id="hud${k}"></div>`;
      return `<section class="pane pos-${pos}" id="pane${pid}" ${pid !== G.me ? `data-focus="${pid}"` : ''} style="--seat:var(--${colorOf(p[pid].deck)})">${top ? hud + field : field + hud}<div class="ptag" id="ptag${pid}"></div></section>`;
    };
    const after = k => (G.me + k) % n;
    const seats = multi ? `${pane(after(1), 'tl')}${pane(after(2), 'tr')}${mid}${pane(G.me, n === 4 ? 'bl' : 'bot')}${n === 4 ? pane(after(3), 'br') : ''}`
      : `<div class="hud" id="hudT"></div>
        <div class="field theirs" id="fieldT"><div class="backrow"><div class="row" id="landsT"></div><div class="row" id="othersT"></div></div><div class="row" id="crT"></div></div>
        ${mid}
        <div class="field mine" id="fieldM"><div class="row" id="crM"></div><div class="backrow"><div class="row" id="landsM"></div><div class="row" id="othersM"></div></div></div>
        <div class="hud" id="hudM"></div>`;
    app.innerHTML = `<div class="table ${G.logOpen ? '' : 'nolog'} ${G.cfg.lab ? 'lab' : ''}" id="tbl">
      <div class="board ${multi ? 'multi n' + n : ''}" id="board">
        ${seats}
        <div class="hand-spacer"></div>
        <div class="handzone" id="handbar"></div>
        <div class="control"><div id="ladder"></div><div class="actions" id="actions"></div></div>
        <div class="feed" id="feed"></div>
        <svg class="lines" id="lines"></svg>
        <div class="stackview" id="stackview"></div>
      </div>
      <aside class="log" id="logp"><header><b>Game log</b><button class="ghost sm" data-act="toggleLog">Close</button></header><div class="loglist" id="loglist"></div><div class="logfoot" id="logfoot"></div></aside>
      ${G.cfg.lab ? '<aside class="labp" id="labp"></aside>' : ''}
    </div>`;
    if (G.cfg.lab) renderLabPanel();
    app.onclick = onTableClick;
    app.oncontextmenu = e => { const c = e.target.closest('.card[data-id]') || e.target.closest('[data-src]'); if (c) { e.preventDefault(); showZoom(+(c.dataset.id || c.dataset.src), null, true); } };
    app.onmouseover = e => {
      const it = e.target.closest('[data-si]');
      if (it) { G.hoverSi = +it.dataset.si; renderLines(); if (it.dataset.src) showZoom(+it.dataset.src, it); return; }
      const c = e.target.closest('.card[data-id]'); if (!c) return;
      if (c.dataset.why) showTip(c);
      if (!c.closest('.hand') && !matchMedia('(hover: none)').matches) showZoom(+c.dataset.id, c);
    };
    app.onmouseout = e => {
      if (e.target.closest('[data-si]')) { G.hoverSi = null; renderLines(); hideZoom(); }
      if (e.target.closest('.card[data-id]')) { hideZoom(); hideTip(); }
    };
    // While I choose a target, an arrow runs from the source to my cursor.
    app.onmousemove = e => { if (S.screen !== 'game' || !aiming()) { if (G.aim) { G.aim = null; if (S.screen === 'game') renderLines(); } return; } G.aim = [e.clientX, e.clientY]; renderLines(); };
    let press;
    app.ontouchstart = e => { const c = e.target.closest('.card[data-id], .stackitem[data-src]'); if (c) press = setTimeout(() => { showZoom(+(c.dataset.id || c.dataset.src), null, true); press = 'done'; }, 420); };
    app.ontouchend = e => { if (press === 'done') e.preventDefault(); clearTimeout(press); press = null; };
    app.ontouchmove = () => { clearTimeout(press); };
  }
  const clearRaised = () => { document.querySelectorAll('.hand .raised').forEach(x => x.classList.remove('raised')); };
  function onTableClick(e) {
    if (!e.target.closest('.hand')) clearRaised();
    const b = e.target.closest('[data-act]');
    if (b) return uiAction(b.dataset.act, b.dataset, b);
    const pop = e.target.closest('.menu-pop'); if (pop) return;
    closePop();
    const orb = e.target.closest('[data-orb]');
    if (orb) {
      if (G.presenting && !isWatch()) { finishShow(); return; }
      if (orbClick(+orb.dataset.orb)) return;
    }
    const c = e.target.closest('.card[data-id]');
    if (c) {
      if (e.detail > 0) c.blur();
      const id = +c.dataset.id;
      if (G.presenting && !isWatch()) { finishShow(); return; }
      return cardClick(id, c);
    }
    const st = e.target.closest('.stackitem[data-src]');
    if (st) {
      if (G.presenting && !isWatch()) { finishShow(); return; }
      return showZoom(+st.dataset.src, null, true);
    }
    const f = e.target.closest('[data-focus]'); if (f && !G.g.players[+f.dataset.focus].out) { G.pin = { pid: +f.dataset.focus, turn: G.g.turnNo }; return render(); }
  }
  const ACT_SKIP = new Set(['pass', 'endturn', 'payAuto', 'confirmPicks', 'attackAll', 'attackNone', 'attackGo', 'blockGo', 'blockClear', 'pickphys', 'cancel', 'undo', 'topcast']);
  function uiAction(act, data, el) {
    // A button pressed during the computer's show only skips the show; the decision that follows must be seen before it can be answered.
    if (G.presenting && !isWatch() && ACT_SKIP.has(act)) { finishShow(); return; }
    const d = G.dec;
    switch (act) {
      case 'gamemenu': openGameMenu(el); break;
      case 'cmdtip': showTip(el, true, data.tip); break;
      case 'topcast': cardClick(+data.id, el || document.body); break;
      case 'pass': if (d && d.kind === 'priority') answer(-1); break;
      case 'endturn': passWith('turn'); break;
      case 'passCancel': G.passMode = null; render(); break;
      case 'stop': G.ctl.stops[data.who][data.phase] = !G.ctl.stops[data.who][data.phase]; store.set('ft-control', G.ctl); render(); break;
      case 'fc': setFullControl(G.fc ? null : 'perm'); break;
      case 'physCaution': G.ctl.cautious = !G.ctl.cautious; store.set('ft-control', G.ctl); render(); if (d && d.kind === 'priority' && autoPass(d)) answer(-1); break;
      case 'payAuto': if (d && d.kind === 'pay') answer('auto'); break;
      case 'hotkeys': modal(`<h2>Hotkeys</h2><div class="adj"><div>Space</div><div>Pass priority</div><div>Enter</div><div>Pass until the computer acts</div><div>Shift+Enter</div><div>Pass the turn (stops still apply)</div><div>Ctrl</div><div>Full Control until you next pass</div><div>Ctrl+Shift</div><div>Full Control until toggled</div><div>Q, Q</div><div>Tap all your lands</div><div>Z</div><div>Undo</div><div>M</div><div>Sound on or off</div><div>Esc</div><div>Stop passing</div></div><div class="row-btns"><button class="btn main" data-close>Close</button></div>`); break;
      case 'confirmPicks': submitPicks(); break;
      case 'attackAll': { const to = focusPid(); for (const id of d.options) if (!G.attackSet.has(id)) { G.attackSet.add(id); G.atkTo.set(id, to); } render(); break; }
      case 'attackNone': seedAttackers(d); render(); break;
      case 'attackGo': { const list = attackList(); if (d.check(list)) answer(list); break; }
      case 'watchRest': G.outSeen = true; render(); break;
      case 'blockGo': if (d.check(G.blocks)) answer(G.blocks.slice()); break;
      case 'blockClear': G.blocks = []; G.pending = null; render(); break;
      case 'pickphys': openPhysPicker(d); break;
      case 'zone': openZone(+data.pid, data.zone); break;
      case 'adjust': openAdjust(); break;
      case 'toggleLog': G.logOpen = !G.logOpen; $('#tbl').classList.toggle('nolog', !G.logOpen); if (G.logOpen) renderLog(); break;
      case 'pause': G.paused = !G.paused; render(); if (!G.paused) pump(); break;
      case 'speed': G.speed = G.speed >= 4 ? 0.5 : G.speed * 2; render(); break;
      case 'step': G.paused = true; if (G.presenting) finishShow(); else { G.stepOnce = true; pump(); } break;
      case 'mute': toggleMute(); break;
      case 'pace': G.ctl.pace = { slow: 'normal', normal: 'fast', fast: 'slow' }[G.ctl.pace]; store.set('ft-control', G.ctl); break;
      case 'concede': {
        if (G.g.multi && G.dec && !['priority', 'attackers', 'blocks', 'mulligan'].includes(G.dec.kind)) { modal(`<h2>Finish this choice first</h2><p style="margin:0;color:var(--ink-2)">You can concede once the current choice is made.</p><div class="row-btns"><button class="btn main" data-close>OK</button></div>`); break; }
        const m = modal(`<h2>Concede this game?</h2><p style="margin:0;color:var(--ink-2)">It counts as a loss in your stats.</p><div class="row-btns"><button class="btn" id="no">Keep playing</button><button class="btn main" id="yes">Concede</button></div>`);
        $('#no', m).onclick = closeModal;
        $('#yes', m).onclick = () => {
          closeModal(); stopShow();
          const g = G.g;
          // Four players: I leave and the others play on, so my open decision gets a harmless answer.
          if (g.multi) {
            const d = G.dec; g.say('You conceded.', 'over'); G.meOut = true; clearSave();
            g.eliminate(G.me, 'you conceded', g.live().length);
            if (g.live().length === 1) { g.over = { winner: g.live()[0].id, reason: 'you conceded', turn: g.turnNo }; G.dec = null; render(); return; }
            if (d) answer(d.kind === 'priority' ? -1 : d.kind === 'mulligan' ? true : []); else pump();
            return;
          }
          g.over = { winner: 1 - G.me, reason: 'you conceded', turn: g.turnNo }; g.say('You conceded the game.', 'over');
          G.dec = null; clearSave(); render();
        };
        break;
      }
      case 'viewStats': stopShow(); hideZoom(); closeModal(); statsScreen(); break;
      case 'quit': stopShow(); hideZoom(); closeModal(); menu(); break;
      case 'labpick': labStart(data.name); break;
      case 'labtab': G.lab.tab = data.tab; renderLabPanel(); break;
      case 'labrun': if (G.lab.ran || G.g.over) { labStart(G.lab.card, true); break; } labGo(); break;
      case 'again': startGame(); break;
      case 'cancel': cancelToPriority(); break;
      case 'undo': undoStep(); break;
      case 'dismissAll': G.notices = []; renderNotices(); break;
      case 'bug': openBug(); break;
    }
  }
  function orbClick(pid) {
    const d = G.dec; if (!d || d.kind !== 'choose') return false;
    const i = d.options.findIndex(o => o.player === pid); if (i < 0) return false;
    togglePick(i, d, $(`[data-orb="${pid}"]`)); return true;
  }
  function togglePick(i, d, el) {
    const at = G.picks.indexOf(i);
    if (at >= 0) G.picks.splice(at, 1);
    else {
      if (d.max === 1) {
        if (d.check && !d.check([i])) { showTip(el, true, "That choice doesn't meet the requirement."); return; }
        G.picks = [i]; return submitPicks();
      }
      if (G.picks.length < d.max) G.picks.push(i);
    }
    render();
  }
  function submitPicks() {
    const d = G.dec; if (!d) return;
    if (d.check && !d.check(G.picks)) return;
    if (G.picks.length < d.min) return;
    closeModal(); answer(G.picks.slice());
  }
  function cardClick(id, el) {
    const d = G.dec, g = G.g;
    // On touch screens the first tap lifts a hand card so it can be read; the second tap plays it.
    if (el.closest('.hand') && matchMedia('(hover: none)').matches && !el.classList.contains('raised')) {
      document.querySelectorAll('.hand .raised').forEach(x => x.classList.remove('raised'));
      el.classList.add('raised'); return;
    }
    const self = g.obj(id);
    if (self.zone === 'command' && !(d && d.kind === 'priority' && d.actions.some(a => a.id === id)) && !(d && d.kind === 'choose' && d.options.some(o => o.obj === id))) return openZone(self.owner, 'command');
    if (el.dataset.why) return showTip(el, true);
    if (!d) return tapZoom(id);
    if (d.kind === 'choose') { const i = d.options.findIndex(o => o.obj === id); if (i >= 0) return togglePick(i, d, el); return tapZoom(id); }
    if (d.kind === 'pay') { if (d.sources.includes(id)) answer(id); return; }
    if (d.kind === 'attackers') {
      if (!d.options.includes(id)) return;
      const o = g.obj(id);
      const members = sameGroup(o, x => d.options.includes(x.id));
      // Four players: a click aims the creature at the opponent on top; a second click takes it back.
      if (g.multi) {
        const to = focusPid();
        if (G.attackSet.has(id)) { if ((G.atkTo.get(id) ?? to) !== to) G.atkTo.set(id, to); else if (canDeselectAttacker(id)) { G.attackSet.delete(id); G.atkTo.delete(id); } }
        else { const pick = (members.find(x => !G.attackSet.has(x.id)) || o).id; G.attackSet.add(pick); G.atkTo.set(pick, to); }
        return render();
      }
      if (G.attackSet.has(id)) { if (canDeselectAttacker(id)) G.attackSet.delete(id); }
      else { const free = members.find(x => !G.attackSet.has(x.id)); G.attackSet.add((free || o).id); }
      return render();
    }
    if (d.kind === 'blocks') {
      if (d.blockers.includes(id)) {
        const idx = G.blocks.findIndex(x => x[0] === id);
        if (idx >= 0) G.blocks.splice(idx, 1); else G.pending = G.pending === id ? null : id;
        return render();
      }
      if (d.attackers.includes(id) && G.pending) {
        if (d.legal[G.pending].includes(id)) { G.blocks.push([G.pending, id]); G.pending = null; render(); }
        return;
      }
      return;
    }
    if (d.kind === 'priority') {
      const list = d.actions.map((a, i) => [a, i]).filter(([a]) => a.id === id || sameKeyAction(a, id));
      if (!list.length) return tapZoom(id);
      if (list.length === 1) return doAct(list[0]);
      openPop(list, el);
    }
  }
  const sameKeyAction = () => false;
  function sameGroup(o, f) { const g = G.g; const key = groupKey(o); return g.bf.filter(x => x.controller === o.controller && groupKey(x) === key && (!f || f(x))); }
  function doAct([a, i]) {
    G.actionStart = G.undo.length;
    if (a.type === 'float') { answer(i); return; }
    closeModal(); answer(i);
  }
  function openPop(list, el) {
    closePop();
    const box = el.getBoundingClientRect();
    const m = document.createElement('div'); m.className = 'menu-pop'; m.id = 'pop';
    m.innerHTML = list.map(([a], k) => `<button data-k="${k}">${esc(a.label)}</button>`).join('');
    document.body.appendChild(m);
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.max(6, Math.min(innerWidth - w - 6, box.left)) + 'px';
    m.style.top = Math.max(6, box.top - h - 6 < 6 ? box.bottom + 6 : box.top - h - 6) + 'px';
    m.onclick = e => { const b = e.target.closest('[data-k]'); if (b) { const it = list[+b.dataset.k]; closePop(); doAct(it); } };
  }
  function closePop() { const p = $('#pop'); if (p) p.remove(); }

  // ---------- Rendering ----------
  function groupKey(o) {
    const g = G.g, v = g.v(o);
    const lone = o.attachedTo || o.damage > 0 || Object.keys(o.counters).some(k => o.counters[k] > 0) || g.attacking(o) || g.blocking(o) || g.bf.some(x => x.attachedTo === o.id);
    if (lone || (G.veil && G.veil.hide.has(o.id))) return 'id' + o.id;
    if (!(v.types.has('Land') || o.token)) return 'id' + o.id;
    const picked = (G.attackSet && G.attackSet.has(o.id)) || (G.dec && G.dec.kind === 'choose' && G.picks.some(i => G.dec.options[i].obj === o.id)) || (G.blocks && G.blocks.some(b => b[0] === o.id)) || G.pending === o.id;
    return [o.name, shownTapped(o), v.p, v.t, o.sick && !v.types.has('Land'), picked ? o.id : 0].join('|');
  }
  function render() {
    if (S.screen !== 'game') return;
    const g = G.g, p = g.players, me = G.me, them = 1 - me;
    if (g.over && !G.recorded && !G.replay && G.cfg.mode !== 'watch') recordGame();
    const before = captureRects();
    if (g.multi) { for (const x of p) { renderHud(x.id, 'hudP' + x.id); renderField(x.id, 'P' + x.id); } renderPanes(); }
    else { renderHud(them, 'hudT'); renderHud(me, 'hudM'); renderField(them, 'T'); renderField(me, 'M'); }
    renderMid(); renderHand(); renderStack(); renderLog(); renderFeed(); fitFields(); cancelFlips(); positionBlockers(); renderLines(); renderOver(); renderOut();
    playFlip(before);
    collectNotices();
    if (!G.veil) tickLife();
    if (tipFor && !tipFor.isConnected) hideTip();
    // A card that leaves while hovered never gets its mouse-out.
    const z = $('#zoom'); if (z && z.dataset.for && !document.querySelector(`[data-id="${z.dataset.for}"], [data-src="${z.dataset.for}"]`)) hideZoom();
  }
  // My chosen attackers as the engine takes them: bare ids with two players, [id, opponent] pairs with more.
  const attackList = () => { const to = G.g.multi ? focusPid() : null; return G.g.multi ? [...G.attackSet].map(id => [id, G.atkTo.get(id) ?? to]) : [...G.attackSet]; };
  function seedAttackers(d) {
    G.attackSet = new Set(d.must); G.atkTo = new Map();
    const to = d.defenders.find(x => d.taxBy[x] === 0);
    if (G.g.multi && to !== undefined) for (const id of d.must) G.atkTo.set(id, to);
  }
  // An unaffordable selection must remain editable, including its forced attackers.
  const canDeselectAttacker = id => !G.dec.must.includes(id) || !G.dec.check(attackList());
  // ---------- Bug reports ----------
  const BUG_API = 'https://foundations-api.estefanogomez23.workers.dev';
  const BUILD = '2026-12-05';
  function bugContext() {
    if (!G.g) return `Build ${BUILD} · No active game`;
    const g = G.g, p = g.players;
    const seats = p.map((x, i) => `${i === G.me && !isWatch() ? 'You' : x.name} (${x.deckName}, ${x.life} life${x.out ? ', out' : ''})`).join('; ');
    const log = g.logs.slice(-12).map(l => '  ' + l.msg).join('\n');
    return `Build ${BUILD} · ${G.cfg.mode}${G.cfg.lab ? ' (card simulator)' : ''} · ${p.length} players · turn ${g.turnNo}, ${phaseName(g.phase)} · ${p[g.active].name} active\nSeats: ${seats}\nGame ${G.cfg.seed}, ${G.answers.length} decisions${G.dec ? ` · waiting on: ${G.dec.kind}${G.dec.prompt ? ' "' + G.dec.prompt.slice(0, 120) + '"' : ''}` : ''}\nLast log lines:\n${log}`;
  }
  let captureLibrary, openingBug, bugOpener;
  function loadHtml2Canvas() {
    if (window.html2canvas) return Promise.resolve(window.html2canvas);
    if (!captureLibrary) captureLibrary = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'js/vendor/html2canvas.min.js';
      script.onload = () => resolve(window.html2canvas);
      script.onerror = () => { script.remove(); captureLibrary = null; reject(new Error('Screenshot library unavailable')); };
      document.head.append(script);
    });
    return captureLibrary;
  }
  function resizedShot(source, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  async function captureBugShot() {
    try {
      const capture = await loadHtml2Canvas();
      const shot = await capture(document.body, {
        scale: 1, useCORS: true, logging: false, backgroundColor: '#12141c',
        ignoreElements: el => el && el.id === 'bugbg',
        onclone(doc) {
          // html2canvas 1.4 cannot parse the computed color() values from color-mix().
          const style = doc.createElement('style');
          style.textContent = `.board { background: linear-gradient(#232733, #171a23 50%, #232733) }
            .deck span.deckcol { color: var(--deck) } .pack { border-color: var(--deck) }
            .avatar .face, .pane.act, .pane.aim { box-shadow: none }
            .pane { background: #20242f } .pane.act { border-color: var(--seat) }
            .bugbtn { border-color: var(--attack) } [style*="color-mix"] { background: var(--panel) !important }`;
          doc.head.append(style);
        }
      });
      return shot.width <= 1600 ? shot : resizedShot(shot, 1600, shot.height * 1600 / shot.width);
    } catch { return null; }
  }
  function drawBugMark(ctx, mark) {
    const { x, y, w, h } = mark;
    if (mark.type === 'box') {
      ctx.strokeStyle = '#ff4d4d';
      ctx.lineWidth = Math.max(3, Math.round(ctx.canvas.width / 260));
      ctx.strokeRect(x, y, w, h);
      return;
    }
    const block = Math.max(8, Math.round(ctx.canvas.width / 80));
    const tile = document.createElement('canvas');
    tile.width = Math.max(1, Math.round(w / block));
    tile.height = Math.max(1, Math.round(h / block));
    tile.getContext('2d').drawImage(ctx.canvas, x, y, w, h, 0, 0, tile.width, tile.height);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tile, x, y, w, h);
    ctx.restore();
  }
  function encodeBugShot(canvas) {
    let image = canvas;
    for (;;) {
      for (const quality of [0.75, 0.6, 0.45]) {
        const shot = image.toDataURL('image/jpeg', quality);
        if (!shot.startsWith('data:image/jpeg;base64,')) throw new Error('Remove the screenshot or try Retake.');
        if (shot.length - 'data:image/jpeg;base64,'.length <= 2000000) return { shot, image };
      }
      image = resizedShot(image, image.width * 0.75, image.height * 0.75);
    }
  }
  const bugSnapshot = () => window.BugCap?.snapshot() || { console: [], requests: [], clicks: [] };
  function bugSummary(snap) {
    const count = (n, name) => n + ' ' + name + (n === 1 ? '' : 's');
    return `Also sent: this page's address, the game state, ${count(snap.console.length, 'console error')}, ${count(snap.requests.length, 'failed request')} and ${count(snap.clicks.length, 'recent click')}.`;
  }
  async function openBug() {
    if (openingBug || $('#bugbg')) return;
    const bg = document.createElement('div');
    openingBug = bg;
    bugOpener = document.activeElement;
    let source = await captureBugShot();
    if (openingBug !== bg) return;
    openingBug = null;
    bg.id = 'bugbg';
    bg.innerHTML = `<section class="bugbox" role="dialog" aria-modal="true" aria-labelledby="bugh">
      <header class="bughead"><h2 id="bugh">Report a bug</h2><button id="bugClose" aria-label="Close">×</button></header>
      <label>What went wrong? What did you expect?
        <textarea id="bugText" maxlength="2000" rows="5" placeholder="Example: I clicked Attack and nothing happened."></textarea></label>
      <div class="bugcard">
        <div class="bugframe"><canvas aria-label="Screenshot for annotation"></canvas><p id="bugEmpty"></p></div>
        <div class="bugtools"><div class="buggroup"><button id="bugBox" aria-pressed="true">Box</button><button id="bugBlur" aria-pressed="false">Blur</button><button id="bugUndo">Undo</button></div>
        <div class="buggroup"><button id="bugRetake">Retake</button><button id="bugRemove">Remove</button></div></div>
        <p>Drag on the screenshot. Box points at the problem; Blur hides private data.</p>
      </div>
      <p id="bugMeta"></p>
      <p id="bugMsg" role="status"></p>
      <div class="bugactions"><button id="bugCopy" hidden>Copy report</button><button id="bugNo">Cancel</button><button id="bugGo">Send</button></div>
      <textarea id="bugManual" aria-label="Full report to copy" readonly hidden></textarea></section>`;
    document.body.append(bg);
    const find = selector => $(selector, bg);
    const canvas = find('canvas'), ctx = canvas.getContext('2d'), marks = [];
    const undo = find('#bugUndo'), box = find('#bugBox'), blur = find('#bugBlur');
    const empty = find('#bugEmpty'), remove = find('#bugRemove'), retake = find('#bugRetake');
    const input = find('#bugText'), go = find('#bugGo'), copy = find('#bugCopy'), msg = find('#bugMsg');
    const unavailable = 'Screenshot unavailable — you can still send the report or try Retake.';
    let tool = 'box', drag = null, locked = false, failedReport;
    function redraw(preview) {
      undo.disabled = locked || !marks.length;
      if (!source) return;
      ctx.drawImage(source, 0, 0);
      for (const mark of marks) drawBugMark(ctx, mark);
      if (preview) drawBugMark(ctx, preview);
    }
    function resetShot(note) {
      marks.length = 0;
      drag = null;
      canvas.hidden = !source;
      empty.hidden = !!source;
      empty.textContent = note;
      box.disabled = blur.disabled = remove.disabled = !source;
      if (source) { canvas.width = source.width; canvas.height = source.height; }
      redraw();
    }
    function choose(type) {
      tool = type;
      box.setAttribute('aria-pressed', String(type === 'box'));
      blur.setAttribute('aria-pressed', String(type === 'blur'));
    }
    function point(e) {
      const r = canvas.getBoundingClientRect();
      const coord = (pos, start, size, pixels) => Math.round(Math.max(0, Math.min(1, (pos - start) / size)) * pixels);
      return { x: coord(e.clientX, r.left, r.width, canvas.width), y: coord(e.clientY, r.top, r.height, canvas.height) };
    }
    function rectangle(e) {
      const { x, y } = point(e), w = Math.abs(x - drag.x), h = Math.abs(y - drag.y);
      if (!w || !h || (w < 4 && h < 4)) return null;
      return { type: tool, x: Math.min(x, drag.x), y: Math.min(y, drag.y), w, h };
    }
    canvas.onpointerdown = e => {
      if (drag || locked || e.button !== 0) return;
      drag = { ...point(e), id: e.pointerId };
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = e => { if (drag?.id === e.pointerId) redraw(rectangle(e)); };
    canvas.onpointerup = e => {
      if (drag?.id !== e.pointerId) return;
      const mark = rectangle(e);
      if (mark) marks.push(mark);
      drag = null;
      redraw();
    };
    canvas.onlostpointercapture = canvas.onpointercancel = e => {
      if (drag?.id === e.pointerId) { drag = null; redraw(); }
    };
    box.onclick = () => choose('box');
    blur.onclick = () => choose('blur');
    undo.onclick = () => { marks.pop(); redraw(); };
    remove.onclick = () => { source = null; resetShot('Screenshot removed.'); };
    retake.onclick = async () => {
      bg.style.visibility = 'hidden';
      try {
        await new Promise(requestAnimationFrame);
        source = await captureBugShot();
        resetShot(unavailable);
      } finally { bg.style.visibility = ''; retake.focus(); }
    };
    resetShot(unavailable);
    find('#bugMeta').textContent = bugSummary(bugSnapshot());
    find('#bugClose').onclick = find('#bugNo').onclick = closeBug;
    bg.onclick = e => { if (e.target === bg) closeBug(); };
    bg.onkeydown = e => {
      if (e.key !== 'Tab') return;
      const controls = [...bg.querySelectorAll('button:enabled, textarea:enabled')].filter(el => !el.hidden);
      const first = controls[0], last = controls[controls.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    copy.onclick = async () => {
      const report = [input.value.trim(), failedReport.context, JSON.stringify(failedReport.console), JSON.stringify(failedReport.requests)].join('\n\n');
      try { await navigator.clipboard.writeText(report); msg.textContent = 'Report copied.'; }
      catch {
        const manual = find('#bugManual');
        manual.hidden = false; manual.value = report; manual.focus(); manual.select();
        msg.textContent = 'Press Ctrl+C or long-press and choose Copy.';
      }
    };
    function lock(value) {
      locked = value;
      input.readOnly = value;
      go.disabled = retake.disabled = value;
      box.disabled = blur.disabled = remove.disabled = value || !source;
      undo.disabled = value || !marks.length;
    }
    go.onclick = async () => {
      const text = input.value.trim();
      if (text.length < 3) { msg.textContent = 'Write at least three characters about the bug.'; input.focus(); return; }
      lock(true);
      drag = null;
      copy.hidden = find('#bugManual').hidden = true;
      msg.className = '';
      msg.textContent = 'Sending…';
      const snap = bugSnapshot();
      const body = { text, page: location.href.slice(0, 500), ua: navigator.userAgent.slice(0, 400), build: BUILD.slice(0, 40),
        context: bugContext().slice(0, 6000), console: snap.console.slice(-30), requests: snap.requests.slice(-20),
        clicks: snap.clicks.slice(-20), boxes: [], shot: null };
      find('#bugMeta').textContent = bugSummary(snap);
      try {
        if (source) {
          redraw();
          const { shot, image } = encodeBugShot(canvas);
          body.shot = shot;
          const sx = image.width / source.width, sy = image.height / source.height;
          body.boxes = marks.filter(m => m.type === 'box').slice(0, 20).map(m => ({
            x: Math.round(m.x * sx), y: Math.round(m.y * sy), w: Math.round(m.w * sx), h: Math.round(m.h * sy)
          }));
        }
        const res = await fetch(BUG_API + '/bugs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        msg.className = 'sent';
        msg.textContent = 'Bug report sent! Thanks — you can close this panel whenever you’re ready.';
        go.textContent = 'Sent';
        const no = find('#bugNo');
        no.textContent = 'Close';
        no.focus();
      } catch (error) {
        failedReport = body;
        lock(false);
        copy.hidden = false;
        msg.className = 'error';
        msg.textContent = 'Could not send. ' + (error instanceof TypeError || !navigator.onLine ? 'Check your connection and retry.' : error.message);
      }
    };
    input.focus();
  }
  function closeBug() {
    openingBug = null;
    $('#bugbg')?.remove();
    bugOpener?.focus();
    bugOpener = null;
  }
  // ---------- Four players ----------
  // The opponent my attackers go to: the one I clicked this turn, else the next one in turn order.
  function focusPid() {
    const g = G.g, ok = q => q !== G.me && !g.players[q].out, d = G.dec;
    if (d && d.kind === 'blocks' && human(d.player)) return g.active;
    if (G.pin && G.pin.turn === g.turnNo && ok(G.pin.pid)) return G.pin.pid;
    if (ok(g.active)) return g.active;
    if (G.pin && ok(G.pin.pid)) return G.pin.pid;
    const next = g.opps(G.me).find(ok);
    return next ?? g.players.find(x => x.id !== G.me).id;
  }
  // Each pane shows whose turn it is, who my attackers are aimed at, who has targets, and who is out.
  function renderPanes() {
    const g = G.g, d = G.dec, aiming = d && d.kind === 'attackers' && human(d.player), aim = aiming ? focusPid() : null;
    for (const p of g.players) {
      const q = p.id, el = $('#pane' + q); if (!el) continue;
      const hot = q !== G.me && d && d.kind === 'choose' && human(d.player) && d.options.some(o => o.player === q || (o.obj && g.obj(o.obj).zone === 'bf' && g.obj(o.obj).controller === q));
      el.classList.toggle('act', g.active === q && !p.out); el.classList.toggle('aim', aim === q); el.classList.toggle('out', !!p.out); el.classList.toggle('hot', !!hot);
      const atk = aiming ? [...G.attackSet].filter(id => (G.atkTo.get(id) ?? aim) === q).length : g.combat ? g.combat.attackers.filter(e => e.defender === q).length : 0;
      const tags = [p.out ? `Out · ${ordinal(p.place)}` : '', atk ? `⚔ ${atk}${q === G.me ? ' at you' : ''}` : ''].filter(Boolean);
      setHtml($('#ptag' + q), tags.map(t => `<span class="pill">${esc(t)}</span>`).join(''));
    }
  }
  function koBanner(pid, place) {
    const g = G.g, el = document.createElement('div'); el.className = 'koban';
    el.textContent = `${pid === G.me && !isWatch() ? 'You are' : g.players[pid].name + ' is'} out · ${ordinal(place)} place`;
    $('#board').appendChild(el);
    sfx(pid === G.me && !isWatch() ? 'defeat' : 'death');
    setTimeout(() => el.remove(), 2600);
    if (pid === G.me && !isWatch()) { G.meOut = true; clearSave(); if (!G.recorded) recordGame(); }
  }
  // Out before the end: say where I finished, then I can watch the others play it out.
  function renderOut() {
    const g = G.g, old = $('#outov');
    if (!G.meOut || G.outSeen || g.over) { if (old) old.remove(); return; }
    if (old) return;
    const me = g.players[G.me];
    const el = document.createElement('div'); el.className = 'over'; el.id = 'outov';
    el.innerHTML = `<div class="overcol"><h2 class="banner loss">You are out</h2><p>${esc(me.out.reason[0].toUpperCase() + me.out.reason.slice(1))} on turn ${me.out.turn}. You finished ${ordinal(me.place)} of ${g.players.length}.</p>
      <div class="overbtns"><button class="btn main" data-act="watchRest">Watch the rest</button><button class="btn" data-act="again">Play again</button><button class="btn" data-act="quit">Change decks</button></div></div>`;
    $('#board').appendChild(el);
  }
  // Battlefield cards shrink just enough for each side to fit in its own space, so nothing needs browser zoom.
  function fitFields() {
    for (const f of document.querySelectorAll('.board .field')) {
      const rows = [...f.querySelectorAll('.row')];
      const sig = `${f.clientWidth}x${f.clientHeight}|${rows.map(r => r.childElementCount).join(',')}`;
      if (f._fitSig === sig) continue;
      f._fitSig = sig;
      f.style.removeProperty('--cw');
      const first = f.querySelector('.card'); if (!first) continue;
      // Measured from layout boxes: tilted, lifted or gliding cards must not count as overflow.
      const cs = getComputedStyle(f);
      const room = f.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const gap = parseFloat(cs.rowGap) || 8;
      const used = () => { const kids = [...f.children].filter(k => k.offsetHeight > 0); return kids.reduce((n, k) => n + k.offsetHeight, 0) + Math.max(0, kids.length - 1) * gap; };
      if (used() <= room) continue;
      let lo = 30, hi = first.offsetWidth, best = 30;
      for (let i = 0; i < 6 && hi - lo > 2; i++) {
        const mid = (lo + hi) >> 1;
        f.style.setProperty('--cw', mid + 'px');
        if (used() <= room) { best = mid; lo = mid; } else hi = mid;
      }
      f.style.setProperty('--cw', best + 'px');
    }
  }
  function renderHud(pid, slot) {
    const g = G.g, p = g.players[pid], d = G.dec;
    const orbPick = d && d.kind === 'choose' && d.options.some(o => o.player === pid);
    const orbPicked = orbPick && G.picks.some(i => d.options[i].player === pid);
    const cmdEntries = Object.entries(p.cmdDmg).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const cmdDmg = cmdEntries.length ? cmdEntries[0][1] : 0;
    const cmdSum = cmdEntries.reduce((a, [, n]) => a + n, 0);
    const cmdTip = cmdEntries.map(([id, n]) => { const o = g.obj(+id); return `${o ? o.name : 'Commander'}: ${n}/21`; }).join('\n');
    const pool = Object.entries(p.pool).filter(([, n]) => n > 0).map(([c, n]) => `<span class="pill"><span class="mana m${c}">${c}</span>${n}</span>`).join('');
    const gyAct = d && d.kind === 'priority' && d.player === pid && d.actions.some(a => a.from === 'gy');
    const topAct = d && d.kind === 'priority' && d.player === pid && d.actions.find(a => a.fromTop);
    const topLib = topAct ? g.obj(topAct.id) : null;
    const topGy = p.gy[p.gy.length - 1], topEx = p.exile[p.exile.length - 1];
    const tile = (zone, name, top, n, hot) => `<button class="ztile ${hot ? 'hot' : ''}" data-act="zone" data-pid="${pid}" data-zone="${zone}" aria-label="${name}, ${n} cards" title="${name}">${top ? `<img src="${imgOf(top)}" alt="">` : `<small>${name}</small>`}<b>${n}</b></button>`;
    const handN = g.handSize(pid);
    const left = `${(g.multi ? pid !== G.me : pid === G.me) ? '' : '<button class="btn menubtn" data-act="gamemenu">Menu</button>'}<div class="who"><b>${esc(p.name)}${p.out ? ` · out, ${ordinal(p.place)}` : ''}${g.active === pid ? ' · their turn'.replace('their', pid === G.me && (!isWatch() || G.cfg.lab) ? 'your' : 'their') : ''}</b><span>${esc(p.deckName)}</span></div>${g.monarch === pid ? '<span class="pill crown">Monarch</span>' : ''}${cmdDmg ? `<button type="button" class="pill cmdpill ${cmdHot(pid, cmdSum) ? 'hot' : ''} ${cmdDmg >= 15 ? 'near' : ''}" data-act="cmdtip" data-tip="${esc(cmdTip)}" title="${esc(cmdTip)}">Commander ${cmdDmg}/21</button>` : ''}${pid === G.me && !isWatch() ? `<span class="pill" title="Untapped mana you can use">Mana ${g.availableMana(pid)}</span>` : ''}${pool}`;
    const backs = isWatch() && pid !== G.me
      ? `<div class="oppcards">${p.hand.slice(0, 10).map(c => `<div class="card" data-id="${c.id}" data-group=",${c.id}," style="width:30px;margin-left:-12px"><img src="${imgOf(c)}" alt="${esc(c.name)}"></div>`).join('')}</div>`
      : pid !== G.me ? `<div class="oppcards">${Array.from({ length: Math.min(handN, 10) }, () => '<div class="card back"></div>').join('')}</div>` : '';
    const libTile = topLib
      ? `<button class="ztile lib hot" data-act="topcast" data-id="${topLib.id}" title="Cast ${esc(topLib.name)} from top of library" aria-label="Cast ${esc(topLib.name)} from top of library"><img src="${imgOf(topLib)}" alt=""><b>${g.libSize(pid)}</b></button>`
      : `<div class="ztile lib" title="Library"><b>${g.libSize(pid)}</b></div>`;
    const right = `<span class="pill handpill ${pid === G.me ? 'mine' : ''}" title="Cards in hand">Hand ${handN}</span>${backs}${libTile}${tile('gy', 'Graveyard', topGy, p.gy.length, gyAct)}${tile('exile', 'Exile', topEx, p.exile.length, d && d.kind === 'priority' && d.player === pid && d.actions.some(a => a.fromExile))}${p.commanderId ? `<div class="cmdz">${p.command.length ? p.command.map(c => cardHtml(c, 'cmd')).join('') : tile('command', 'Command', null, 0, false)}</div>` : ''}`;
    const el = $('#' + slot);
    setHtml(el, `<div class="hudside">${left}</div>
      <div class="avatar ${orbPick ? 'pick' : ''} ${orbPicked ? 'picked' : ''} ${G.thinking === pid ? 'thinking' : ''} ${G.lifeFlash[pid] || ''}" data-orb="${pid}" style="--seat:var(--${colorOf(p.deck)})"><img class="face" src="${imgOf(deckOf(p.deck).commander || deckOf(p.deck).face)}" alt=""><div class="orb" title="${p.life} life">${G.lifeShown[pid]}</div></div>
      <div class="hudside end">${right}</div>`);
    markCards(el);
  }
  // The commander damage counter flashes for a moment each time it goes up.
  function cmdHot(pid, n) {
    if (G.cmdSeen[pid] !== n) { if (n > (G.cmdSeen[pid] || 0)) G.cmdUntil[pid] = Date.now() + 900; G.cmdSeen[pid] = n; }
    return Date.now() < (G.cmdUntil[pid] || 0);
  }
  function renderFeed() {
    const el = $('#feed'); if (!el || G.g.multi || innerWidth <= 900) return;
    const g = G.g;
    setHtml(el, G.feed.length ? `<span>${isWatch() ? 'Last played' : 'Computer played'}</span>${G.feed.map(id => { const o = g.obj(id); return o ? `<div class="card" data-id="${o.id}" data-group=",${o.id},"><img src="${imgOf(o)}" alt="${esc(o.name)}"></div>` : ''; }).join('')}` : '');
  }
  function openGameMenu(anchor) {
    closePop();
    const me = G.g.players[G.me];
    const items = [['toggleLog', G.logOpen ? 'Hide game log' : 'Show game log']];
    if (!isWatch()) items.push(['fc', G.fc ? 'Turn off Full Control' : 'Turn on Full Control'], ['pace', `Computer speed: ${G.ctl.pace[0].toUpperCase() + G.ctl.pace.slice(1)}`], ['hotkeys', 'Hotkeys']);
    if (me.physical) items.push(['physCaution', G.ctl.cautious ? 'Stop when I have open mana: on' : 'Stop when I have open mana: off']);
    if (me.physical) items.push(['adjust', 'Fix numbers']);
    if (!isWatch() && !G.g.over && !G.meOut) items.push(['concede', 'Concede']);
    items.push(['mute', soundLabel()]);
    items.push(['bug', 'Report a bug']);
    items.push(['quit', 'Quit to menu']);
    const m = document.createElement('div'); m.className = 'menu-pop'; m.id = 'pop';
    m.innerHTML = items.map(([a, t]) => `<button data-act="${a}">${esc(t)}</button>`).join('') + `<label class="volrow">Volume <input id="vol" type="range" min="0" max="100" value="${Math.round(MTG_SOUND.state.volume * 100)}" aria-label="Volume"></label>`;
    document.body.appendChild(m);
    $('#vol', m).oninput = e => saveSound({ volume: e.target.value / 100 });
    $('#vol', m).onchange = () => sfx('resolve');
    const btn = anchor || $('[data-act="gamemenu"]');
    if (btn) {
      const box = btn.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
      const top = box.bottom + 6 + h <= innerHeight - 6 ? box.bottom + 6 : Math.max(6, box.top - h - 6);
      m.style.left = Math.max(6, Math.min(innerWidth - w - 6, box.left)) + 'px';
      m.style.top = top + 'px';
    } else { m.style.left = '10px'; m.style.top = '48px'; }
    m.onclick = e => { const b = e.target.closest('[data-act]'); if (b) { closePop(); uiAction(b.dataset.act, b.dataset, b); } };
  }
  const isWatch = () => G.cfg.mode === 'watch';
  // Leaves unchanged cards in place, so art never flickers and a hovered hand card stays raised.
  function setHtml(el, html) { if (el._html !== html) { el._html = html; el.innerHTML = html; } }
  function renderField(pid, s) {
    const g = G.g;
    const objs = g.bf.filter(o => o.controller === pid);
    const seen = new Set();
    const groups = [];
    const byKey = new Map();
    for (const o of objs) { const k = groupKey(o); if (!byKey.has(k)) { byKey.set(k, []); groups.push(byKey.get(k)); } byKey.get(k).push(o); }
    const isAttach = o => o.attachedTo && g.attached(o);
    const lands = [], crs = [], others = [];
    for (const gr of groups) {
      const o = gr[0];
      if (isAttach(o)) { others.push(gr); continue; }
      const v = g.v(o);
      if (v.types.has('Creature')) crs.push(gr); else if (v.types.has('Land')) lands.push(gr); else others.push(gr);
    }
    lands.sort((a, b) => a[0].name.localeCompare(b[0].name) || shownTapped(a[0]) - shownTapped(b[0]));
    const html = list => list.map(gr => cardHtml(gr[0], 'bf', gr)).join('');
    const c = $('#cr' + s), l = $('#lands' + s), n = $('#others' + s);
    setHtml(c, html(crs)); setHtml(l, html(lands)); setHtml(n, html(others));
    markCards(c); markCards(l); markCards(n);
    void seen;
  }
  function chipsFor(o) {
    const g = G.g; if (o.zone !== 'bf') return '';
    const v = g.v(o); let out = '';
    if (v.types.has('Creature')) {
      const baseP = +(o.def.p) || 0, baseT = +(o.def.t) || 0;
      const cls = v.p > baseP || v.t > baseT ? 'up' : v.p < baseP || v.t < baseT ? 'down' : '';
      out += `<span class="chip ${cls}">${v.p}/${v.t}</span>`;
      if (g.multi) {
        const d = G.dec, aiming = d && d.kind === 'attackers' && human(d.player) && G.attackSet.has(o.id);
        const e = g.attackEntry(o), to = aiming ? (G.atkTo.get(o.id) ?? focusPid()) : e ? e.defender : undefined;
        if (to !== undefined && to !== null) out += `<span class="chip atk">→ ${esc(to === G.me && !isWatch() ? 'You' : g.players[to].name)}</span>`;
      }
    }
    if (o.damage > 0) out += `<span class="chip dmgc">${o.damage} dmg</span>`;
    for (const [k, n] of Object.entries(o.counters)) if (n > 0 && k !== '+1/+1') out += `<span class="chip ctr">${n} ${esc(k)}</span>`;
    if ((o.counters['+1/+1'] || 0) > 0) out += `<span class="chip ctr">+${o.counters['+1/+1']}</span>`;
    return out;
  }
  function kwFor(o) {
    const g = G.g; if (o.zone !== 'bf') return '';
    const v = g.v(o); const printed = new Set(o.def.kw);
    const short = { 'Flying': 'FLY', 'First strike': 'FS', 'Double strike': 'DS', 'Deathtouch': 'DT', 'Lifelink': 'LL', 'Trample': 'TR', 'Vigilance': 'VIG', 'Haste': 'HST', 'Menace': 'MEN', 'Hexproof': 'HEX', 'Indestructible': 'IND', 'Unblockable': 'UNB' };
    const out = []; for (const k of v.kw) if (!printed.has(k) && short[k]) out.push(`<u>${short[k]}</u>`);
    return out.length ? `<div class="kwline">${out.slice(0, 3).join('')}</div>` : '';
  }
  function frameOf(o) {
    const c = G.g.v(o).colors;
    if (c.length === 1) return `var(--${c[0]})`;
    if (c.length > 1) return 'var(--go)';
    const m = o.def.mana && o.def.mana[0] && o.def.mana[0].make;
    return typeof m === 'string' && /^[WUBRG]$/.test(m) ? `var(--${m})` : 'var(--C)';
  }
  const shownTapped = o => o.tapped && !(G.veil && G.veil.tap.has(o.id));
  function cardHtml(o, extra = '', group) {
    const g = G.g, n = group ? group.length : 1, bf = extra === 'bf', tapped = shownTapped(o);
    const fresh = bf && o.controller !== G.me && !g.isT(o, 'Land') && o.enteredTurn >= g.turnNo - 1;
    const cls = [extra, bf && tapped ? 'tapped' : '', G.veil && G.veil.hide.has(o.id) ? 'veiled' : '', o.zone === 'bf' && g.isCreature(o) && o.sick && !g.has(o, 'Haste') ? 'sick' : '', n > 1 ? 'group' : '', fresh ? 'fresh' : ''].filter(Boolean).join(' ');
    const face = bf
      ? `<div class="art"><img src="${imgOf(o)}" alt="" decoding="sync" draggable="false"></div><div class="nm">${esc(o.name.replace(/ \d+\/\d+$/, ''))}</div>${tapped ? '<span class="tapmark" aria-hidden="true">⟳</span>' : ''}`
      : `<img src="${imgOf(o)}" alt="${esc(o.name)}" decoding="sync" draggable="false">`;
    return `<div class="card ${cls}" ${bf ? `style="--frame:${frameOf(o)}"` : ''} data-id="${o.id}" data-group=",${group ? group.map(x => x.id).join(',') : o.id}," role="button" tabindex="0" aria-label="${esc(o.name)}${tapped ? ', tapped' : ''}">
      ${face}${kwFor(o)}${n > 1 ? `<span class="stackn">×${n}</span>` : ''}<div class="chips">${chipsFor(o)}</div></div>`;
  }
  // Why I can't use this card right now, or nothing when I can, or when it isn't mine to use.
  function whyFor(o, ids) {
    const g = G.g, d = G.dec;
    if (isWatch() || g.over) return null;
    if (o.zone === 'hand' || (o.zone === 'command' && o.owner === G.me)) {
      if (o.owner !== G.me) return null;
      if (!d) return 'Wait for the computer to finish.';
      if (d.kind !== 'priority' || d.player !== G.me) return null;
      return d.actions.some(a => ids.includes(a.id)) ? null : MTG_POLICY.whyNot(g, G.me, o);
    }
    if (o.zone !== 'bf' || o.controller !== G.me || !d) return null;
    if (d.kind === 'attackers' && !d.options.some(x => ids.includes(x))) return MTG_POLICY.whyNotAttack(g, o);
    if (d.kind === 'blocks' && !d.blockers.some(x => ids.includes(x))) return MTG_POLICY.whyNotBlock(g, o);
    return null;
  }
  let tipTimer = null, tipFor = null;
  // Shown once a hand card has finished rising. A tap keeps it up for a moment.
  function showTip(el, brief, text) {
    hideTip();
    const msg = text || (el && el.dataset.why);
    if (!el || !msg) return;
    tipFor = el;
    const place = settled => {
      const t = $('#tip') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'tip', className: 'tip' }));
      t.textContent = msg;
      const r = el.getBoundingClientRect();
      t.style.left = Math.max(6, Math.min(innerWidth - t.offsetWidth - 6, r.left + r.width / 2 - t.offsetWidth / 2)) + 'px';
      t.style.top = Math.max(6, r.top - t.offsetHeight - 6) + 'px';
      if (!settled) tipTimer = setTimeout(() => place(true), 200);
      else if (brief) tipTimer = setTimeout(hideTip, 1800);
    };
    tipTimer = setTimeout(place, el.closest && el.closest('.hand') ? 180 : 0, !(el.closest && el.closest('.hand')));
  }
  function hideTip() { clearTimeout(tipTimer); tipFor = null; const t = $('#tip'); if (t) t.remove(); }
  // Adds decision-driven highlights after HTML is placed.
  function markCards(root) {
    const d = G.dec, g = G.g;
    for (const el of root.querySelectorAll('.card[data-id]')) {
      const ids = el.dataset.group.split(',').filter(Boolean).map(Number); const id = ids[0];
      const o = g.obj(ids[0]);
      el.classList.remove('playable', 'pickable', 'picked', 'attacking', 'blocking', 'illegal');
      el.dataset.id = ids[0];
      const why = whyFor(o, ids);
      if (why) { el.dataset.why = why; el.classList.add('illegal'); el.setAttribute('aria-disabled', 'true'); } else { delete el.dataset.why; el.removeAttribute('aria-disabled'); }
      if (g.combat && o.zone === 'bf') { if (g.attacking(o) && !(G.veil && G.veil.attack.has(o.id))) el.classList.add('attacking'); else if (g.blocking(o)) el.classList.add('blocking'); }
      if (!d) continue;
      if (d.kind === 'priority' && d.actions.some(a => ids.includes(a.id) && a.type !== 'float')) el.classList.add('playable');
      if (d.kind === 'choose') {
        const i = d.options.findIndex(q => q.obj && ids.includes(q.obj));
        if (i >= 0) { el.classList.add('pickable'); if (G.picks.some(k => ids.includes(d.options[k].obj))) el.classList.add('picked'); el.dataset.id = d.options[d.options.findIndex(q => q.obj && ids.includes(q.obj) && !G.picks.some(k => d.options[k].obj === q.obj))]?.obj || id; }
      }
      if (d.kind === 'pay') { const src = d.sources.find(x => ids.includes(x)); if (src) { el.classList.add('pickable'); el.dataset.id = src; } }
      if (d.kind === 'attackers' && d.options.some(x => ids.includes(x))) { if (ids.some(x => G.attackSet.has(x))) el.classList.add('attacking'); else el.classList.add('pickable'); }
      if (d.kind === 'blocks') {
        if (d.blockers.some(x => ids.includes(x))) { if (G.pending && ids.includes(G.pending)) el.classList.add('picked'); else if (G.blocks.some(b => ids.includes(b[0]))) el.classList.add('blocking'); else el.classList.add('pickable'); }
        if (d.attackers.includes(id)) el.classList.add(G.pending && d.legal[G.pending].includes(id) ? 'pickable' : 'attacking');
      }
    }
  }
  function renderMid() {
    const g = G.g, d = G.dec; const el = $('#mid');
    let prompt = '', btns = '';
    const mine = d && human(d.player);
    if (g.over) prompt = G.cfg.lab ? 'Demonstration over.' : g.over.winner === null ? 'The game is a draw.' : `${g.players[g.over.winner].name} won.`;
    else if (!d) prompt = isWatch() ? (G.paused ? 'Paused.' : `Turn ${g.turnNo}: ${g.players[g.active].name}.`) : (G.thinking !== null ? `${g.players[G.thinking].name} is thinking…` : `${g.players[g.active].name} is playing…`);
    else if (d.kind === 'priority') {
      const top = g.stack[g.stack.length - 1];
      if (top && top.controller !== d.player) { prompt = `${top.label} is on the stack. Respond or let it resolve.`; btns = `<button class="btn main" data-act="pass">Resolve</button>`; }
      else if (top) { prompt = `Your ${top.label} is on the stack.`; btns = `<button class="btn main" data-act="pass">Resolve</button>`; }
      else if (g.active === d.player) {
        prompt = g.phase === 'main1' ? 'Your main phase. Play a card or go to combat.' : g.phase === 'main2' ? 'Second main phase.' : `Your ${phaseName(g.phase)}.`;
        const label = g.phase === 'main2' ? 'End Turn' : 'Next';
        btns = `<button class="btn main" data-act="pass">${label}</button>${g.phase === 'main1' ? '<button class="btn" data-act="endturn">End Turn</button>' : ''}`;
      } else {
        prompt = g.phase === 'attackers' ? 'They attacked. Any instants before blocks?' : g.phase === 'end' ? 'Their end step. Last chance for instants.' : `Their ${phaseName(g.phase)}.`;
        btns = `<button class="btn main" data-act="pass">Next</button>`;
      }
    } else if (d.kind === 'attackers') {
      const taxed = g.multi ? g.opps(G.me).filter(q => (d.taxBy || {})[q] > 0) : [];
      const tax = g.multi ? taxed.map(q => ` Attacking ${g.players[q].name} costs {${d.taxBy[q]}} per creature.`).join('') : d.tax ? ` Attacking costs {${d.tax}} per creature.` : '';
      prompt = `Choose attackers (${G.attackSet.size} selected).${tax}`;
      if (g.multi) {
        const to = focusPid(), by = g.opps(G.me).map(q => [q, [...G.attackSet].filter(id => (G.atkTo.get(id) ?? to) === q).length]).filter(x => x[1]);
        prompt = `Click creatures to attack ${g.players[to].name}. Click another opponent's field to aim there.${by.length ? ' Now: ' + by.map(([q, n]) => `${n} at ${g.players[q].name}`).join(', ') + '.' : ''}${tax}`;
      }
      const canPay = d.check(attackList());
      btns = `<button class="btn main" data-act="attackGo" ${canPay ? '' : 'disabled'}>${G.attackSet.size ? `Attack (${G.attackSet.size})` : 'No Attacks'}</button>${G.attackSet.size < d.options.length ? '<button class="btn" data-act="attackAll">All Attack</button>' : '<button class="btn" data-act="attackNone">Clear</button>'}`;
    } else if (d.kind === 'blocks') {
      const blocksOk = d.check(G.blocks);
      prompt = G.pending ? `Now click the attacker for ${g.obj(G.pending).name} to block.` : blocksOk ? `Click one of your creatures, then an attacker (${G.blocks.length} blocks).` : 'Those blocks are not legal yet, for example menace needs two blockers.';
      btns = `<button class="btn main" data-act="blockGo" ${blocksOk ? '' : 'disabled'}>${G.blocks.length ? 'Confirm Blocks' : 'No Blocks'}</button>${G.blocks.length ? '<button class="btn" data-act="blockClear">Clear</button>' : ''}`;
    } else if (d.kind === 'choose') {
      prompt = d.prompt + (d.max > 1 ? ` (${G.picks.length} of ${d.max === d.min ? d.max : 'up to ' + d.max})` : '');
      if (d.max !== 1 || d.min === 0) btns = `<button class="btn main" data-act="confirmPicks" ${G.picks.length < d.min || (d.check && !d.check(G.picks)) ? 'disabled' : ''}>${d.min === 0 && !G.picks.length ? 'Done' : 'Submit'}</button>`;
      if (canCancel()) btns += `<button class="btn" data-act="cancel">Cancel</button>`;
    } else if (d.kind === 'pay') {
      prompt = d.prompt;
      btns = `<button class="btn main" data-act="payAuto">Auto-pay</button>${canCancel() ? '<button class="btn" data-act="cancel">Cancel</button>' : ''}`;
    } else if (d.kind === 'number' || d.kind === 'mulligan') prompt = d.prompt || 'Keep this hand?';
    if (isWatch() && !g.over) btns = `<button class="btn" data-act="pause">${G.paused ? 'Resume' : 'Pause'}</button><button class="btn" data-act="step">Step</button><button class="btn" data-act="speed">Speed ${G.speed}×</button>`;
    if (canUndo()) btns += '<button class="btn undobtn" data-act="undo" aria-label="Undo (Z)" title="Undo (Z)">↶</button>';
    setHtml(el, `<div class="prompt ${mine ? 'me' : ''}">${esc(prompt)}</div>`);
    setHtml($('#actions'), btns);
    renderLadder();
  }
  // Current phase lit. The pips above and below each phase set stops for the computer's turn and mine.
  function renderLadder() {
    const g = G.g, watch = isWatch();
    const lit = { untap: 'upkeep', endcombat: 'damage', cleanup: 'end' }[g.phase] || g.phase;
    const pip = (who, k, l) => (watch ? '' : `<button class="pip ${G.ctl.stops[who][k] ? 'set' : ''}" data-act="stop" data-who="${who}" data-phase="${k}" aria-pressed="${!!G.ctl.stops[who][k]}" aria-label="Stop on ${who === 'mine' ? 'my' : "the computer's"} ${l}" title="Stop on ${who === 'mine' ? 'my' : "the computer's"} ${l}"></button>`);
    const row = PHASE_LABEL.map(([k, l]) => `<div class="lad ${k === lit ? 'on' : ''} ${k === lit && g.active !== G.me ? 'them' : ''}">${pip('theirs', k, l)}<span title="${l}"><i class="ph-short" style="font-style:normal">${PHASE_SHORT[k]}</i><i class="ph-long" style="font-style:normal">${PHASE_PHONE[k]}</i></span>${pip('mine', k, l)}</div>`).join('');
    const fc = watch ? '' : `<button class="fcbtn ${G.fc ? 'on' : ''}" data-act="fc" aria-pressed="${!!G.fc}" title="Full Control. Ctrl: until you next pass. Ctrl+Shift: until toggled.">${G.fc === 'perm' ? 'Full Control: on' : G.fc === 'temp' ? 'Full Control: until pass' : 'Full Control'}</button>`;
    const passing = G.passMode ? `<button class="passing" data-act="passCancel" title="Stop passing (Esc)">${G.passMode === 'turn' ? 'Passing the turn' : 'Passing until they act'} ✕</button>` : '';
    setHtml($('#ladder'), `<div class="ctlrow">${passing}<button class="fcbtn bugbtn" data-act="bug" title="Tell us about a bug">Report bug</button><button class="fcbtn soundbtn ${MTG_SOUND.state.muted ? 'off' : ''}" data-act="mute" aria-pressed="${MTG_SOUND.state.muted}" title="Turn sound on or off (M)">${soundLabel()}</button>${fc}</div><div class="ladder">${row}</div>`);
    $('#tbl').classList.toggle('fullcontrol', !!G.fc);
  }
  function handWidth() { return innerWidth <= 900 ? Math.max(64, Math.min(92, innerHeight * 0.125)) : Math.max(92, Math.min(210, innerHeight * 0.18)); }
  function fanHtml(list, room) {
    const w = handWidth(), n = list.length;
    const overlap = n > 1 ? Math.max(w * 0.12, (w * n - room) / (n - 1)) : 0;
    const spread = Math.min(3, 18 / Math.max(n, 1));
    return `<div class="hand" style="--overlap:${overlap}px">${list.map((c, i) => {
      const t = i - (n - 1) / 2;
      return `<div class="hslot" data-hid="${c.id}">${cardHtml(c).replace('data-id=', `style="--fr:${(t * spread).toFixed(2)}deg;--fy:${(t * t * spread * 0.9).toFixed(1)}px" data-id=`)}</div>`;
    }).join('')}</div>`;
  }
  function renderHand() {
    const g = G.g, d = G.dec, me = g.players[G.me]; const el = $('#handbar');
    if (me.physical) {
      const playable = d && d.kind === 'priority' ? d.actions.filter(a => a.from === 'hand').length : 0;
      setHtml(el, `<div class="phys"><div><div class="cnt">${me.physHand}</div><small>in your real hand</small></div><div><div class="cnt">${me.physLib}</div><small>in your real library</small></div><button class="playbtn" data-act="pickphys" ${playable ? '' : 'disabled'}>Play a card from my hand${playable ? ` (${playable} legal)` : ''}</button></div>`);
      return;
    }
    const pad = innerWidth <= 900 ? 12 : 490, gap = innerWidth <= 900 ? 8 : 14;
    const topAct = d && d.kind === 'priority' && d.player === G.me && d.actions.find(a => a.fromTop);
    const topCard = topAct ? g.obj(topAct.id) : null;
    const topHtml = topCard ? `<div class="topplay"><span class="toplbl">Top of library</span>${cardHtml(topCard)}</div>` : '';
    const bw = $('#board').clientWidth;
    const room = Math.max(140, bw - pad - (topCard ? handWidth() + gap : 0));
    const html = fanHtml(me.hand, room) + topHtml;
    const changed = el._html !== html || el._bw !== bw;
    setHtml(el, html);
    markCards(el);
    if (changed) { el._bw = bw; nudgeHand(); }
  }
  // A raised card slides sideways when it would otherwise run off the edge of the table.
  function nudgeHand() {
    const hand = $('.hand'), board = $('#board');
    if (!hand || !board) return;
    const zoom = parseFloat(getComputedStyle(hand).getPropertyValue('--handzoom')) || 2.4, b = board.getBoundingClientRect(), gap = 6;
    const slots = [...hand.querySelectorAll('.hslot')];
    if (!slots.length) return;
    const parentLeft = slots[0].offsetParent ? slots[0].offsetParent.getBoundingClientRect().left : null;
    const writes = [];
    for (const s of slots) {
      const c = s.firstElementChild; if (!c) continue;
      const mid = (parentLeft !== null ? parentLeft + s.offsetLeft : s.getBoundingClientRect().left) + s.offsetWidth / 2, half = s.offsetWidth * zoom / 2;
      writes.push([c, (Math.max(0, b.left + gap + half - mid) - Math.max(0, mid + half - (b.right - gap))) + 'px']);
    }
    for (const [c, v] of writes) if (c.style.getPropertyValue('--nudge') !== v) c.style.setProperty('--nudge', v);
  }
  let resizeRaf = 0;
  addEventListener('resize', () => { if (!resizeRaf) resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; if (S.screen === 'game') render(); }); });
  function renderStack() {
    const g = G.g;
    setHtml($('#stackview'), g.stack.slice(0, g.stack.length - (G.veil ? G.veil.stackHide : 0)).map(it => {
      const pic = it.src ? imgOf(it.src) : '';
      const tgt = (it.c && it.c._picked && it.c._picked.length) ? `→ ${it.c._picked.map(o => o.name).join(', ')}` : '';
      return `<div class="stackitem" data-si="${g.stack.indexOf(it)}" ${it.src ? `data-src="${it.src.id}" role="button" tabindex="0"` : ''}>${pic ? `<img src="${pic}" alt="">` : '<div></div>'}<div>${esc(it.label)}<small>${esc(g.players[it.controller].name)} ${esc(tgt)}</small></div></div>`;
    }).join(''));
  }
  let logCount = -1;
  function renderLog() {
    if (!G.logOpen) return;
    const g = G.g; const list = $('#loglist'); if (!list) return;
    if (logCount === g.logs.length && list.childElementCount && list._seed === G.cfg.seed) return;
    logCount = g.logs.length; list._seed = G.cfg.seed;
    const youVerb = m => m.replace(/^You (search)es/, 'You $1').replace(/^You (\w+?)s/, 'You $1');
    list.innerHTML = g.logs.slice(-250).map(l => `<div class="l-${l.kind || ''}">${esc(youVerb(l.msg))}</div>`).join('');
    list.scrollTop = list.scrollHeight;
    setHtml($('#logfoot'), `<span class="pill">Seed ${esc(G.cfg.seed)}</span>`);
  }
  const aiming = () => { const d = G.dec; return !!(d && d.kind === 'choose' && d.target && d.ctx && !$('#mbg')); };
  function renderLines() {
    const svg = $('#lines'), board = $('#board'); if (!svg || !board || !G.g) return;
    const g = G.g;
    const pairs = [];
    if (g.over) { if (svg.firstChild) svg.innerHTML = ''; return; }
    if (g.combat) for (const a of g.combat.attackers) for (const b of a.blockers) pairs.push([b, a.id, 'var(--block)']);
    if (G.blocks) for (const [b, a] of G.blocks) pairs.push([b, a, 'var(--block)']);
    const hidden = G.veil ? G.veil.stackHide : 0;
    const hovered = G.hoverSi !== null && !G.veil ? g.stack[G.hoverSi] : null;
    const stackTop = hovered || g.stack[g.stack.length - 1 - hidden];
    const fromEl = G.veil && G.veil.arrows ? $('#spot') : hovered ? $(`[data-si="${G.hoverSi}"]`) : $('#stackview .stackitem:last-child');
    const targets = G.veil && G.veil.arrows ? G.veil.arrows : stackTop ? g.targetIds(stackTop.c) : [];
    for (const t of targets) pairs.push([fromEl, t, 'var(--target)']);
    if (aiming()) {
      const d = G.dec, src = d.ctx.src && document.querySelector(`.board .card[data-id="${d.ctx.src.id}"]`);
      for (const t of g.targetIds(d.ctx)) pairs.push([src, t, 'var(--target)']);
      for (const i of G.picks) pairs.push([src, d.options[i], 'var(--target)']);
      if (G.aim) { const hit = document.elementFromPoint(G.aim[0], G.aim[1]); const over = hit && hit.closest('.card.pickable, .avatar.pick'); pairs.push([src, over || { at: G.aim }, 'var(--target)']); }
    }
    if (!pairs.length) { if (svg.firstChild) svg.innerHTML = ''; return; }
    const host = board.getBoundingClientRect();
    const elOf = x => (x.at ? { getBoundingClientRect: () => ({ left: x.at[0], top: x.at[1], width: 0, height: 0 }) } : x instanceof Element ? x : x.player !== undefined ? document.querySelector(`[data-orb="${x.player}"]`) : document.querySelector(`.field .card[data-group*=",${x.obj !== undefined ? x.obj : x},"]`));
    svg.innerHTML = `<defs><marker id="arrowT" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 10 5 0 10z" fill="var(--target)"/></marker></defs>` + pairs.map(([a, b, col]) => {
      const ea = a && elOf(a), eb = elOf(b);
      if (!ea || !eb) return '';
      const ra = ea.getBoundingClientRect(), rb = eb.getBoundingClientRect();
      const head = col === 'var(--target)' ? ' marker-end="url(#arrowT)"' : '';
      return `<line x1="${ra.left - host.left + ra.width / 2}" y1="${ra.top - host.top + ra.height / 2}" x2="${rb.left - host.left + rb.width / 2}" y2="${rb.top - host.top + rb.height / 2}" stroke="${col}" stroke-width="3" stroke-linecap="round" opacity=".85"${head}/>`;
    }).join('');
  }
  function renderNotices() {
    const el = $('#notices'); if (!el) return;
    if (!G.notices.length) { setHtml(el, ''); return; }
    const merged = new Map();
    for (const n of G.notices) merged.set(n, (merged.get(n) || 0) + 1);
    const text = [...merged].map(([m, k]) => (k > 1 ? `${m} (×${k})` : m)).join(' ');
    setHtml(el, `<div class="notice"><span><b>At your table:</b> ${esc(text)}</span><button class="btn" data-act="dismissAll">Done</button></div>`);
  }
  // First the banner, then the summary rises under it.
  function renderOver() {
    const g = G.g, old = $('#over');
    if (G.cfg.lab || !g.over || G.presenting) { if (old) old.remove(); return; }
    if (old) return;
    const w = g.over.winner, watch = isWatch(), me = g.players[G.me], them = g.players[1 - G.me];
    const title = w === null ? 'Draw' : watch ? `${g.players[w].name} wins` : w === G.me ? 'Victory' : g.multi ? `${g.players[w].name} wins` : 'Defeat';
    const tone = w === null ? '' : watch || w === G.me ? 'win' : 'loss';
    sfx(tone === 'loss' || w === null ? 'defeat' : 'victory');
    const rows = [['Life', 'life'], ['Spells cast', 'spells'], ['Cards drawn', 'drawn'], ['Damage dealt', 'damage'], ['Life gained', 'lifeGained']];
    const val = (p, k) => (k === 'life' ? p.life : +p.stats[k] || 0);
    const games = watch ? [] : Stats.list.filter(r => r.deck === me.deck && r.oppDeck === them.deck);
    const wins = games.filter(r => r.result === 'win').length, losses = games.filter(r => r.result === 'loss').length;
    const el = document.createElement('div'); el.className = 'over'; el.id = 'over';
    const cols = g.multi ? [...g.players].sort((a, b) => (a.place || 9) - (b.place || 9)) : [me, them];
    const where = g.multi && !watch && w !== G.me && (w !== null || me.out) && me.place ? ` You finished ${ordinal(me.place)} of ${g.players.length}.` : '';
    el.innerHTML = `<div class="overcol"><h2 class="banner ${tone} ${title.length > 12 ? 'long' : ''}">${esc(title)}</h2><p>${esc(g.over.reason[0].toUpperCase() + g.over.reason.slice(1))}, turn ${g.over.turn}.${where}</p>
      <div class="summary"><table><thead><tr><th></th>${cols.map(p => `<th>${esc(p.name)}${g.multi && p.place ? `<small>${ordinal(p.place)}</small>` : ''}</th>`).join('')}</tr></thead><tbody>${rows.map(([t, k]) => `<tr><td>${t}</td>${cols.map(p => `<td>${val(p, k)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      ${watch ? '' : g.multi ? '<p class="record">Saved to your stats with your placing.</p>' : `<p class="record">${esc(me.deckName)} vs ${esc(them.deckName)}: ${wins} ${wins === 1 ? 'win' : 'wins'}, ${losses} ${losses === 1 ? 'loss' : 'losses'}. Saved to your stats.</p>`}
      <div class="overbtns"><button class="btn main" data-act="again">Play again</button>${watch ? '' : '<button class="btn" data-act="viewStats">View stats</button>'}<button class="btn" data-act="quit">Change decks</button></div></div></div>`;
    $('#board').appendChild(el);
  }
  // Shifts blocking creatures partway toward the attacker they block without resetting unchanged offsets.
  function positionBlockers() {
    const g = G.g, pairs = [];
    if (g.combat) for (const a of g.combat.attackers) for (const b of a.blockers) pairs.push([b, a.id]);
    if (G.blocks) for (const [b, a] of G.blocks) pairs.push([b, a]);
    if (!pairs.length && !G.hasBlockerShift) return;
    const want = new Map();
    for (const [bid, aid] of pairs) {
      const be = document.querySelector(`.field .card[data-group*=",${bid},"]`), ae = document.querySelector(`.field .card[data-group*=",${aid},"]`);
      if (!be || !ae) continue;
      const br = be.getBoundingClientRect(), ar = ae.getBoundingClientRect();
      if (br.width <= 0 || ar.width <= 0) continue;
      const cx = parseFloat(be.style.getPropertyValue('--bx')) || 0, cy = parseFloat(be.style.getPropertyValue('--by')) || 0;
      const dx = ar.left + ar.width / 2 - (br.left - cx + br.width / 2), dy = ar.top + ar.height / 2 - (br.top - cy + br.height / 2);
      want.set(be, [Math.max(-28, Math.min(28, dx * 0.22)).toFixed(1) + 'px', Math.max(-18, Math.min(18, dy * 0.16)).toFixed(1) + 'px']);
    }
    G.hasBlockerShift = want.size > 0;
    for (const c of document.querySelectorAll('.field .card.bf')) {
      const v = want.get(c);
      if (v) {
        if (c.style.getPropertyValue('--bx') !== v[0]) c.style.setProperty('--bx', v[0]);
        if (c.style.getPropertyValue('--by') !== v[1]) c.style.setProperty('--by', v[1]);
      } else {
        if (c.style.getPropertyValue('--bx')) c.style.removeProperty('--bx');
        if (c.style.getPropertyValue('--by')) c.style.removeProperty('--by');
      }
    }
  }
  function cancelFlips() {
    for (const el of document.querySelectorAll('.field .card[data-id], .hand .hslot, .hand .card[data-id]')) {
      if (el._flip) { el._flip.cancel(); el._flip = null; }
    }
  }
  function runFlip(el, frames, ms) {
    if (el._flip) { el._flip.cancel(); el._flip = null; }
    if (!el.animate || ms <= 0) return;
    const a = el.animate(frames, { duration: ms, easing: EASE });
    el._flip = a;
    const clear = () => { if (el._flip === a) el._flip = null; };
    a.onfinish = clear; a.oncancel = clear;
  }
  // FLIP: cards glide from where they were (hand, command zone, stack, spot or another battlefield slot) to where they are.
  function captureRects() {
    const m = new Map(); if (reducedMotion()) return m;
    for (const el of document.querySelectorAll('.field .card[data-id], .hand .card[data-id], .cmdz .card[data-id]')) {
      if (el.classList.contains('veiled')) continue;
      const inHand = !!el.closest('.hand'), slot = inHand ? el.closest('.hslot') : null;
      const r = el.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) continue;
      const ids = (el.dataset.group || ',' + el.dataset.id + ',').split(',').filter(Boolean);
      const seen = { r, sr: slot ? slot.getBoundingClientRect() : r, zone: inHand ? 'hand' : el.closest('.cmdz') ? 'cmd' : 'bf', tapped: el.classList.contains('tapped'), n: ids.length };
      for (const id of ids) m.set(id, seen);
    }
    for (const it of document.querySelectorAll('#stackview .stackitem[data-src]')) {
      const id = it.dataset.src, r = ($('img', it) || it).getBoundingClientRect();
      if (id && r.width > 0 && r.height > 0 && !m.has(id)) m.set(id, { r, sr: r, zone: 'stack', tapped: false, n: 1 });
    }
    const spot = $('#spot');
    if (spot && spot.dataset.id) {
      const r = ($('.flipper img', spot) || spot).getBoundingClientRect();
      if (r.width > 0 && r.height > 0) m.set(spot.dataset.id, { r, sr: r, zone: 'spot', tapped: false, n: 1 });
    }
    return m;
  }
  function playFlip(before) {
    if (!before.size || reducedMotion()) return;
    const ms = flipMs(), lib = $('#hudM .ztile.lib') || $('#hudP' + G.me + ' .ztile.lib');
    const libRect = lib ? lib.getBoundingClientRect() : null;
    // Batch all layout reads before any animation or ghost DOM writes to avoid layout thrash.
    const items = [];
    for (const el of document.querySelectorAll('.field .card[data-id], .hand .card[data-id]')) {
      if (el.classList.contains('veiled')) continue;
      const id = el.dataset.id, ids = (el.dataset.group || ',' + id + ',').split(',').filter(Boolean);
      if (G.handOffIds && ids.some(x => G.handOffIds.has(+x))) continue;
      const inHand = !!el.closest('.hand'), target = inHand ? (el.closest('.hslot') || el) : el;
      const now = target.getBoundingClientRect();
      if (now.width <= 0 || now.height <= 0) continue;
      items.push({ el, id, ids, inHand, target, old: before.get(id), now, tapped: el.classList.contains('tapped') });
    }
    let mergeGhosts = 0;
    for (const { el, id, ids, inHand, target, old, now, tapped } of items) {
      if (!old) {
        if (inHand && libRect && libRect.width > 0) {
          runFlip(target, [{ translate: `${libRect.left + libRect.width / 2 - now.left - now.width / 2}px ${libRect.top + libRect.height / 2 - now.top - now.height / 2}px`, scale: libRect.width / now.width, opacity: 0.4 }, { translate: '0 0', scale: 1, opacity: 1 }], ms);
        } else runFlip(el, [{ scale: 0.78, opacity: 0 }, { scale: 1, opacity: 1 }], ms);
        continue;
      }
      if (inHand && old.zone === 'hand') {
        const dx = old.sr.left + old.sr.width / 2 - now.left - now.width / 2, dy = old.sr.top + old.sr.height / 2 - now.top - now.height / 2;
        if (Math.abs(dx) >= 1.5 || Math.abs(dy) >= 1.5) runFlip(target, [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], ms);
        continue;
      }
      if (!inHand && old.zone !== 'bf') {
        const o = G.g.obj(+id);
        if (o) { flyGhost(o, old.r, now, ms, { hideEl: el }); continue; }
      }
      const dx = old.r.left + old.r.width / 2 - now.left - now.width / 2, dy = old.r.top + old.r.height / 2 - now.top - now.height / 2;
      const turned = !inHand && old.tapped !== tapped, resized = Math.abs(old.r.width - now.width) > 2;
      if (Math.abs(dx) >= 1.5 || Math.abs(dy) >= 1.5 || turned || resized) {
        const from = { translate: `${dx}px ${dy}px` }, to = { translate: '0 0' };
        if (turned) { from.rotate = tapped ? '-7deg' : '7deg'; to.rotate = '0deg'; }
        if (resized) { from.scale = old.r.width / now.width; to.scale = 1; }
        runFlip(target, [from, to], ms);
      }
      // Fly cards that just joined an existing battlefield group (e.g. playing a second Forest or merging untapped lands).
      if (!inHand && ids.length > 1) {
        let grew = false;
        for (const mid of ids) {
          if (mid === id) continue;
          const prev = before.get(mid), mo = G.g.obj(+mid);
          if (prev && prev.zone !== 'bf' && mo) flyGhost(mo, prev.r, now, ms);
          else if (prev && prev.zone === 'bf' && mo && mergeGhosts < 6 && Math.hypot(prev.r.left - now.left, prev.r.top - now.top) > 12) { mergeGhosts++; flyGhost(mo, prev.r, now, ms); }
          else if (!prev && old.n < ids.length) grew = true;
        }
        if (grew) runFlip(el, [{ scale: 1.07 }, { scale: 1 }], Math.min(ms, 180));
      }
    }
  }

  // ---------- Zoom ----------
  function showZoom(id, anchor, touch) {
    hideZoom();
    const g = G.g; const o = g.obj(id); if (!o) return;
    const z = document.createElement('div'); z.id = 'zoom'; z.className = 'zoom' + (touch ? ' touch' : '');
    if (!touch) z.dataset.for = id;
    const v = g.v(o); const state = [];
    if (o.zone === 'bf') {
      if (v.types.has('Creature')) state.push(`<b>${v.p}/${v.t}</b>${o.damage ? `, ${o.damage} damage` : ''}`);
      const kws = [...v.kw].filter(k => !['MustAttack', 'CantBlock', 'BlockPow3', 'Unblockable', 'Unused', 'SpiritOnly', 'CantAttack'].includes(k));
      if (kws.length) state.push(esc(kws.join(', ')));
      if (v.kw.has('Unblockable')) state.push("Can't be blocked this turn");
      if (o.chosen) state.push(`Chosen: ${esc(o.chosen)}`);
      const ct = Object.entries(o.counters).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${esc(k)}`); if (ct.length) state.push('Counters: ' + ct.join(', '));
      const eq = g.attached(o); if (eq) state.push(`Attached to ${esc(eq.name)}`);
      if (o.sick && v.types.has('Creature') && !v.kw.has('Haste')) state.push('Summoning sick');
    }
    if (o.commander && o.zone === 'command') { const tax = 2 * g.players[o.owner].cmdCasts; if (tax) state.push(`Commander tax: {${tax}} more`); }
    z.innerHTML = `<img src="${imgOf(o)}" alt="${esc(o.name)}">${state.length ? `<div class="state">${state.join('<br>')}</div>` : ''}`;
    document.body.appendChild(z);
    if (touch) { z.onclick = hideZoom; return; }
    // The full card always sits at the right of the screen.
    z.style.left = Math.max(6, innerWidth - z.offsetWidth - 12) + 'px';
    z.style.top = Math.max(6, (innerHeight - z.offsetHeight) / 2) + 'px';
    if (!reducedMotion()) z.animate([{ transform: 'translateX(14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 140, easing: 'cubic-bezier(.2,.9,.3,1)' });
  }
  function tapZoom(id) { if (matchMedia('(hover: none)').matches) showZoom(id, null, true); }
  function hideZoom() { const z = $('#zoom'); if (z) z.remove(); }

  // ---------- Modals ----------
  function modal(html) {
    closeModal();
    const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.id = 'mbg';
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    // Close buttons are wired here, not with inline onclick, so the page works under a script-src 'self' CSP.
    bg.querySelectorAll('[data-close]').forEach(b => { b.onclick = closeModal; });
    // Modals live on document.body, outside #app, so card zoom listeners are bound here too.
    const cardOf = t => t.closest('.card[data-id], .card[data-z]');
    const idOf = c => +(c.dataset.id || c.dataset.z);
    bg.oncontextmenu = e => { if (S.screen !== 'game' || !G.g) return; const c = cardOf(e.target); if (c) { e.preventDefault(); showZoom(idOf(c), null, true); } };
    bg.onmouseover = e => { if (S.screen !== 'game' || !G.g || matchMedia('(hover: none)').matches) return; const c = cardOf(e.target); if (c) showZoom(idOf(c), c); };
    bg.onmouseout = e => { if (cardOf(e.target)) hideZoom(); };
    let press;
    bg.ontouchstart = e => { if (S.screen !== 'game' || !G.g) return; const c = cardOf(e.target); if (c) press = setTimeout(() => { showZoom(idOf(c), null, true); press = 'done'; }, 420); };
    bg.ontouchend = e => { if (press === 'done') e.preventDefault(); clearTimeout(press); press = null; };
    bg.ontouchmove = () => { clearTimeout(press); };
    document.body.appendChild(bg); return bg;
  }
  function closeModal() { hideZoom(); const m = $('#mbg'); if (m) m.remove(); }
  // Before turn 1 (mulligans, opening questions) a wrong mode or deck can be undone: drop this game and go back to setup.
  const canBack = () => !isWatch() && G.g && G.g.turnNo === 0 && !G.g.over;
  const backBtn = () => (canBack() ? '<button class="btn back" id="backsetup">← Back to setup</button>' : '');
  function bindBack(m) { const b = $('#backsetup', m); if (b) b.onclick = () => { clearSave(); uiAction('quit', {}); }; }
  function openChoiceModal(d) {
    const g = G.g;
    if (d.kind === 'number') {
      const m = modal(`<h2>${esc(d.prompt)}</h2><div class="opts" style="gap:12px"><input id="numv" type="range" min="${d.min}" max="${d.max}" value="${d.max}" style="width:100%"><div style="font:700 32px var(--num);text-align:center" id="numt">${d.max}</div></div><div class="row-btns">${canCancel() ? '<button class="btn" id="cn">Cancel</button>' : ''}<button class="btn main" id="ok">Confirm</button></div>`);
      m.dataset.choice = 1;
      const inp = $('#numv', m); inp.oninput = () => { $('#numt', m).textContent = inp.value; };
      $('#ok', m).onclick = () => { closeModal(); answer(+inp.value); };
      if ($('#cn', m)) $('#cn', m).onclick = cancelToPriority;
      return;
    }
    const cardOpts = d.options.every(o => o.obj);
    const preview = d.card && g.obj(d.card.id || d.card);
    if (!cardOpts) {
      const m = modal(`<h2>${esc(d.prompt)}</h2><div class="opts">${preview ? `<img src="${imgOf(preview)}" alt="" style="width:170px;border-radius:9px;justify-self:center">` : ''}${d.options.map((o, i) => `<button data-i="${i}">${esc(o.label)}</button>`).join('')}</div><div class="row-btns">${backBtn()}${canCancel() ? '<button class="btn" id="cn">Cancel</button>' : ''}</div>`);
      m.dataset.choice = 1; bindBack(m);
      // One pick answers at once. Choose-two spells (Austere Command, escalate) toggle, then confirm.
      if (d.max > 1) {
        G.picks = [];
        $('.row-btns', m).insertAdjacentHTML('beforeend', '<button class="btn main" id="ok">Confirm</button>');
        const sync = () => {
          m.querySelectorAll('[data-i]').forEach(b => { const on = G.picks.includes(+b.dataset.i); b.classList.toggle('picked', on); b.setAttribute('aria-pressed', on); });
          $('#ok', m).disabled = G.picks.length < d.min || !!(d.check && !d.check(G.picks));
          $('#ok', m).textContent = G.picks.length ? `Confirm (${G.picks.length})` : (d.min === 0 ? 'None' : 'Confirm');
        };
        m.onclick = e => {
          const b = e.target.closest('[data-i]'); if (!b) return; const i = +b.dataset.i, at = G.picks.indexOf(i);
          if (at >= 0) G.picks.splice(at, 1); else if (G.picks.length < d.max) G.picks.push(i);
          sync();
        };
        $('#ok', m).onclick = submitPicks;
        sync();
      } else m.onclick = e => { const b = e.target.closest('[data-i]'); if (b) { const i = +b.dataset.i; if (d.check && !d.check([i])) { showTip(b, true, "That choice doesn't meet the requirement."); return; } closeModal(); answer([i]); } };
      if ($('#cn', m)) $('#cn', m).onclick = cancelToPriority;
      return;
    }
    const physPick = g.players[d.player].physical && d.options.length > 8;
    const m = modal(`<h2>${esc(d.prompt)}</h2>${physPick ? '<div class="searchbar"><input id="q" placeholder="Search your deck by name" aria-label="Search"></div>' : ''}
      <div class="grid" id="gridc"></div>
      <div class="row-btns"><span id="cnt" style="margin-right:auto;color:var(--ink-2)"></span>${canCancel() ? '<button class="btn" id="cn">Cancel</button>' : ''}<button class="btn main" id="ok">${d.min === 0 ? 'None / Done' : 'Confirm'}</button></div>`);
    m.dataset.choice = 1;
    const list = d.show && !d.target ? d.options : d.options;
    const drawGrid = (q, focusI) => {
      $('#gridc', m).innerHTML = list.map((o, i) => [o, i]).filter(([o]) => !q || o.label.toLowerCase().includes(q)).map(([o, i]) => { const c = g.obj(o.obj), on = G.picks.includes(i); return `<button type="button" class="card ${on ? 'picked' : 'pickable'}" data-i="${i}" data-id="${c.id}" aria-pressed="${on}" aria-label="${esc(c.name)}"><img src="${imgOf(c)}" alt="${esc(c.name)}" loading="lazy" draggable="false">${c.zone === 'bf' ? `<div class="chips">${chipsFor(c)}</div>` : ''}</button>`; }).join('');
      $('#cnt', m).textContent = d.max > 1 ? `${G.picks.length} selected, ${d.min === d.max ? 'need ' + d.max : 'up to ' + d.max}` : '';
      $('#ok', m).disabled = G.picks.length < d.min || !!(d.check && !d.check(G.picks));
      $('#ok', m).textContent = G.picks.length ? 'Confirm' : (d.min === 0 ? 'None' : 'Confirm');
      if (focusI !== undefined) { const btn = $(`#gridc [data-i="${focusI}"]`, m); if (btn) btn.focus(); }
    };
    drawGrid('');
    $('#gridc', m).onclick = e => {
      const b = e.target.closest('[data-i]'); if (!b) return; const i = +b.dataset.i;
      const at = G.picks.indexOf(i);
      if (at >= 0) G.picks.splice(at, 1);
      else if (d.max === 1) {
        if (d.check && !d.check([i])) { showTip(b, true, "That choice doesn't meet the requirement."); return; }
        G.picks = [i]; closeModal(); return answer([i]);
      }
      else if (G.picks.length < d.max) G.picks.push(i);
      drawGrid(($('#q', m)?.value || '').toLowerCase(), e.detail === 0 ? i : undefined);
    };
    if ($('#q', m)) { $('#q', m).oninput = e => drawGrid(e.target.value.toLowerCase()); }
    $('#ok', m).onclick = submitPicks;
    if ($('#cn', m)) $('#cn', m).onclick = cancelToPriority;
  }
  function openMulligan(d) {
    const g = G.g;
    const v4 = g.cfg.v >= 4, bottom = Math.max(0, d.mulls - 1);
    const head = v4
      ? (d.mulls ? `Mulligan ${d.mulls}${bottom ? `: you will bottom ${bottom} card${bottom > 1 ? 's' : ''} after keeping` : ' (free)'}` : 'Your opening hand')
      : `${d.mulls ? `Mulligan ${d.mulls}` : 'Your opening hand'}${d.mulls > 1 ? `: you will bottom ${d.mulls} after keeping` : ''}`;
    const mullBtn = v4 && bottom + 1 >= d.hand.length ? 'Mulligan to 0' : 'Mulligan';
    const m = modal(`<h2>${head}</h2><div class="grid opening">${d.hand.map(id => { const c = g.obj(id); return `<div class="card" data-z="${id}" data-id="${id}"><img src="${imgOf(c)}" alt="${esc(c.name)}" draggable="false"></div>`; }).join('')}</div><div class="row-btns"><span style="margin-right:auto;color:var(--ink-2)">${g.active === d.player ? 'You go first.' : g.multi ? `${esc(g.players[g.active].name)} goes first.` : 'The computer goes first.'} ${d.mulls ? '' : 'Your first mulligan is free.'}</span><button class="btn" id="mull">${mullBtn}</button><button class="btn main" id="keep">Keep</button></div>`);
    m.dataset.choice = 1;
    $('.grid', m).onclick = e => { const c = e.target.closest('.card[data-id]'); if (c) tapZoom(+c.dataset.id); };
    $('.row-btns', m).insertAdjacentHTML('afterbegin', backBtn()); bindBack(m);
    $('#keep', m).onclick = () => { closeModal(); answer(true); };
    $('#mull', m).onclick = () => { closeModal(); answer(false); };
  }
  function openZone(pid, zone) {
    const g = G.g, p = g.players[pid]; const d = G.dec;
    const cards = p[zone].slice().reverse();
    const m = modal(`<h2>${esc(p.name)}: ${{ gy: 'graveyard', exile: 'exile', command: 'command zone' }[zone]} (${cards.length})</h2><div class="grid">${cards.map(c => { const has = d && d.kind === 'priority' && d.actions.some(a => a.id === c.id); return `<button type="button" class="card ${has ? 'playable' : ''}" data-z="${c.id}" data-id="${c.id}" aria-label="${esc(c.name)}"><img src="${imgOf(c)}" alt="${esc(c.name)}" loading="lazy" draggable="false"></button>`; }).join('') || '<span style="color:var(--ink-2)">Empty.</span>'}</div><div class="row-btns"><button class="btn" id="cl">Close</button></div>`);
    $('#cl', m).onclick = closeModal;
    $('.grid', m).onclick = e => {
      const b = e.target.closest('[data-z]'); if (!b) return; const id = +b.dataset.z;
      if (d && d.kind === 'priority') { const list = d.actions.map((a, i) => [a, i]).filter(([a]) => a.id === id); if (list.length === 1) { closeModal(); return doAct(list[0]); } if (list.length) return openPop(list, b); }
      showZoom(id, null, true);
    };
  }
  // Physical seat: every unseen card is a possible play, so offer the legal ones, searchable.
  function openPhysPicker(d) {
    const g = G.g;
    const acts = d.actions.map((a, i) => [a, i]).filter(([a]) => a.from === 'hand');
    const tabs = ['All', 'Lands', 'Creatures', 'Spells', 'Instant speed'];
    let tab = 'All', q = '';
    const m = modal(`<h2>Which card are you playing?</h2><div class="picker-body"><div class="searchbar"><input id="q" placeholder="Search by name" aria-label="Search by card name"><div class="tabs" id="tb"></div></div><div class="grid" id="gridp"></div></div><div class="row-btns"><span style="margin-right:auto;color:var(--ink-2);font-size:13px">Only cards you can legally play right now are shown. Long-press or right-click to read a card.</span><button class="btn" id="cl">Close</button></div>`);
    const badgeOf = a => (a.type === 'cycle' ? (a.land ? `${a.land}cycle` : 'Cycle') : a.altKey ? 'Alt cost' : '');
    const actRank = a => (a.altKey ? 1 : a.type === 'cycle' ? 2 : 0);
    const paint = () => {
      $('#tb', m).innerHTML = tabs.map(t => `<button class="${t === tab ? 'on' : ''}" data-t="${t}">${t}</button>`).join('');
      const seen = new Set();
      const list = acts.filter(([a]) => {
        const c = g.obj(a.id), dd = c.def, key = `${c.name}|${a.type}|${a.altKey ? 'alt' : ''}|${a.land || ''}`;
        if (seen.has(key)) return false; seen.add(key);
        if (q && !c.name.toLowerCase().includes(q)) return false;
        if (tab === 'Lands') return dd.types.includes('Land');
        if (tab === 'Creatures') return dd.types.includes('Creature');
        if (tab === 'Spells') return !dd.types.includes('Creature') && !dd.types.includes('Land');
        if (tab === 'Instant speed') return dd.types.includes('Instant') || dd.kw.includes('Flash') || a.type === 'cycle';
        return true;
      }).sort(([a], [b]) => g.obj(a.id).def.cmc - g.obj(b.id).def.cmc || (g.obj(a.id).name < g.obj(b.id).name ? -1 : g.obj(a.id).name > g.obj(b.id).name ? 1 : actRank(a) - actRank(b)));
      $('#gridp', m).innerHTML = list.map(([a, i]) => { const c = g.obj(a.id), badge = badgeOf(a); return `<button type="button" class="card playable" data-a="${i}" data-id="${c.id}" data-group=",${c.id}," title="${esc(a.label)}" aria-label="${esc(a.label)}"><img src="${imgOf(c)}" alt="${esc(a.label)}" loading="lazy" draggable="false">${badge ? `<span class="actbadge">${esc(badge)}</span>` : ''}</button>`; }).join('') || '<span style="color:var(--ink-2)">No matching legal plays.</span>';
    };
    paint();
    $('#q', m).oninput = e => { q = e.target.value.toLowerCase(); paint(); };
    $('#tb', m).onclick = e => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; paint(); } };
    $('#gridp', m).onclick = e => { const b = e.target.closest('[data-a]'); if (!b) return; const i = +b.dataset.a; closeModal(); doAct([d.actions[i], i]); };
    $('#cl', m).onclick = closeModal;
    if (!matchMedia('(pointer: coarse)').matches) $('#q', m).focus();
  }
  // Manual corrections for the physical table. Stored so a resumed game replays them too.
  const applyManual = x => MTG_UNDO.applyManual(G.g, x);
  function openAdjust() {
    const g = G.g;
    const row = (label, pid, key, val) => `<div>${label}</div><div class="ctl"><button class="btn" data-m="${pid}|${key}|-1" aria-label="${label} minus one">−</button><b>${val}</b><button class="btn" data-m="${pid}|${key}|1" aria-label="${label} plus one">+</button></div>`;
    const paint = () => {
      const me = g.players[G.me], th = g.players[1 - G.me];
      return `<h2>Fix numbers</h2><div class="adj">${row('Your life', G.me, 'life', me.life)}${row('Computer life', 1 - G.me, 'life', th.life)}${row('Cards in your real hand', G.me, 'hand', me.physHand)}${row('Cards in your real library', G.me, 'lib', me.physLib)}${row('Lands played this turn', G.me, 'lands', me.landsPlayed)}</div><div class="row-btns"><button class="btn main" id="cl">Done</button></div>`;
    };
    const m = modal(paint());
    const bind = () => {
      $('#cl', m).onclick = () => { closeModal(); render(); save(); if (G.dec) onDecisionRefresh(); };
      m.querySelector('.adj').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; const [pid, key, n] = b.dataset.m.split('|'); const x = { pid: +pid, key, n: +n, at: G.answers.length }; G.manual.push(x); applyManual(x); G.undo.length = 0; $('.modal', m).innerHTML = paint(); bind(); };
    };
    bind();
  }
  function onDecisionRefresh() { if (G.dec && G.dec.kind === 'priority') { MTG_UNDO.refresh(G.g, G.dec); render(); } }

  // Ctrl and Ctrl+Shift count only when pressed alone, so Ctrl+C and friends still work.
  let chord = { ctrl: false, shift: false, other: false }, lastQ = 0;
  const resetChord = () => { chord = { ctrl: false, shift: false, other: false }; };
  addEventListener('blur', resetChord);
  addEventListener('keydown', e => {
    if (e.key === 'Control' || e.key === 'Shift') {
      if (!chord.ctrl && !chord.shift) resetChord();
      if (e.key === 'Control') chord.ctrl = true; else chord.shift = true;
      return;
    }
    chord.other = true;
    if (e.repeat) return;
    if (e.key === 'Escape') {
      if ($('#bugbg') || openingBug) { closeBug(); return; }
      if ($('#zoom.touch')) { hideZoom(); return; }
      if ($('#pop')) { closePop(); return; }
      const m = $('#mbg');
      if (m) { if (!m.dataset.choice) closeModal(); return; }
      if (S.screen === 'game' && G.g && !G.g.over && G.passMode) { G.passMode = null; render(); }
      return;
    }
    if ($('#bugbg')) return;
    if (S.screen !== 'game' || !G.g || G.g.over) return;
    const el = document.activeElement, tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.key === 'z' || e.key === 'Z') && !e.ctrlKey && !e.metaKey && !e.altKey) { const m = $('#mbg'); if (!m || m.dataset.choice) { if (G.presenting && !isWatch()) { finishShow(); return; } undoStep(); } return; }
    if ($('#mbg')) return;
    if ((e.key === 'Enter' || e.key === ' ') && el.classList && el.classList.contains('card')) {
      e.preventDefault();
      if (G.presenting && !isWatch()) { finishShow(); return; }
      return cardClick(+el.dataset.id, el);
    }
    if ((e.key === 'Enter' || e.key === ' ') && el.classList && el.classList.contains('stackitem') && el.dataset.src) {
      e.preventDefault();
      return showZoom(+el.dataset.src, null, true);
    }
    if ((e.key === 'Enter' || e.key === ' ') && tag === 'BUTTON') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') { if (G.presenting && !isWatch()) { e.preventDefault(); finishShow(); return; } if (G.dec && G.dec.kind === 'priority') { e.preventDefault(); answer(-1); } return; }
    if (e.key === 'Enter') { e.preventDefault(); if (G.presenting && !isWatch()) { finishShow(); return; } return passWith(e.shiftKey ? 'turn' : 'opp'); }
    if (e.key === 'm' || e.key === 'M') { toggleMute(); return; }
    if (e.key === 'q' || e.key === 'Q') { const now = Date.now(); if (now - lastQ < 450) { lastQ = 0; if (G.presenting && !isWatch()) { finishShow(); return; } tapAllLands(); } else lastQ = now; }
  });
  addEventListener('keyup', e => {
    if (e.key !== 'Control' && e.key !== 'Shift') return;
    if (e.ctrlKey || e.shiftKey) return;
    const c = chord; resetChord();
    if (c.other || !c.ctrl || S.screen !== 'game' || $('#mbg') || $('#bugbg') || !G.g || G.g.over) return;
    if (c.shift) setFullControl(G.fc === 'perm' ? null : 'perm');
    else setFullControl(G.fc ? null : 'temp');
  });
  intro();
  Stats.init();
  globalThis.__FT = { S, G, Stats };
})();
