// Explains a card in plain words: what it costs, what kind of card it is, and what each line of its text does in a match. No DOM.
(function (root) {
  'use strict';
  const COLOR = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };
  const LAND_OF = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
  const GLOSSARY = {
    'flying': 'It can only be blocked by creatures with flying or reach.',
    'vigilance': "Attacking doesn't tap it, so it can still block on your opponent's turn.",
    'menace': "It can't be blocked except by two or more creatures.",
    'lifelink': 'Damage it deals also makes you gain that much life.',
    'deathtouch': 'Any amount of damage it deals to a creature destroys that creature.',
    'trample': 'If it would deal more damage than needed to kill its blockers, the rest goes to the defending player.',
    'first strike': 'It deals combat damage before creatures without first strike, so it can kill a blocker before being hit back.',
    'double strike': 'It deals combat damage twice: once in the first-strike step and again in the normal step.',
    'haste': 'It can attack and use tap abilities the turn it enters.',
    'reach': 'It can block creatures with flying.',
    'defender': "It can't attack. It's there to block.",
    'hexproof': "Your opponent's spells and abilities can't target it.",
    'indestructible': "Damage and \"destroy\" effects don't kill it. It can still be exiled or sacrificed.",
    'flash': 'You can cast it any time you could cast an instant, even during combat or on your opponent\'s turn.',
    'ward': 'When an opponent targets it, their spell or ability is countered unless they pay the ward cost.',
    'prowess': 'Each time you cast a noncreature spell, it gets +1/+1 until end of turn.',
    'mentor': 'When it attacks, put a +1/+1 counter on another attacking creature with less power.',
    'firebending': 'Whenever it attacks, you add that much red mana. The mana lasts until the end of combat, so you can spend it on instants and abilities while attacking.',
    'earthbend': 'Choose a land you control. It becomes a 0/0 creature with haste that is still a land, and it gets that many +1/+1 counters. If it dies or is exiled, it returns to the battlefield tapped.',
    'airbend': "Exile the permanent. Its owner may later cast it from exile for {2} instead of its normal cost. A token that is airbent is gone for good.",
    'waterbend': 'You can tap your untapped artifacts and creatures to help pay this cost, each one paying for {1}.',
    'exhaust': 'You can only ever use this ability once while the card is on the battlefield.',
    'kicker': 'You may pay this extra cost as you cast it to get a stronger effect.',
    'flashback': 'After it has gone to your graveyard, you may cast it again from there by paying the flashback cost. Then it is exiled.',
    'cycling': 'Pay the cost and discard it from your hand to draw a card.',
    'landcycling': 'Pay the cost and discard it from your hand to search your library for a land of that type.',
    'equip': 'Pay the equip cost to attach it to a creature you control. Only when you could cast a sorcery.',
    'crew': 'Tap creatures with that much total power to turn this Vehicle into an artifact creature until end of turn.',
    'affinity': 'It costs {1} less for each of those permanents you control.',
    'improvise': 'Your artifacts can tap to help pay its generic cost.',
    'changeling': 'It has every creature type.',
    'myriad': 'When it attacks, it makes token copies attacking your opponent too. In a two-player game there is no one else to attack, so this does nothing.',
    'dethrone': 'When it attacks the player with the most life, it gets a +1/+1 counter.',
    'raid': 'This works only if you attacked with a creature earlier this turn.',
    'landfall': 'This triggers each time a land enters the battlefield under your control.',
    'scry': 'Look at that many cards on top of your library. Put any of them on the bottom and the rest back in any order.',
    'surveil': 'Look at that many cards on top of your library. Put any of them into your graveyard and the rest back in any order.',
    'mill': 'Put that many cards from the top of the library into the graveyard.',
    'investigate': 'Create a Clue token. Pay {2} and sacrifice it to draw a card.',
    'clue': 'A Clue token: pay {2} and sacrifice it to draw a card.',
    'food': 'A Food token: pay {2}, tap and sacrifice it to gain 3 life.',
    'treasure': 'A Treasure token: tap and sacrifice it for one mana of any color.',
    'experience': 'Experience counters belong to you, not to a card. They stay for the whole game.',
    'stun': 'A stunned permanent stays tapped the next time it would untap, then the stun counter is removed.',
    'lesson': 'Lesson is a type of instant or sorcery. Some cards get better when there are Lessons in your graveyard.',
    'legendary': 'You can only control one card with this name at a time. If a second one enters, you keep one and the other goes to the graveyard.',
    'monarch': "The monarch draws an extra card at the end of each of their turns. Deal combat damage to the monarch to take the title.",
    'proliferate': 'Choose any number of permanents and players with counters, and give each one another counter of a kind it already has.',
    'escalate': 'Pay the escalate cost for each extra mode you choose beyond the first.',
    'living weapon': 'When it enters, create a 0/0 Germ creature token and attach this to it.',
    'read ahead': 'As this Saga enters, choose which chapter to start on.',
    'gift': 'You may promise your opponent a gift as you cast it. If you do, they get the gift and you get an extra effect.',
    'hideaway': 'When it enters, look at that many cards from the top, exile one face down, and put the rest on the bottom. Later you may play the exiled card for free.',
  };
  const KW_RX = /^(flying|vigilance|menace|lifelink|deathtouch|trample|first strike|double strike|haste|reach|defender|hexproof|indestructible|flash|prowess|mentor|changeling|myriad|dethrone|improvise|living weapon|read ahead|ward(?: \{[^}]+\}|—.+)?|firebending (?:\d+|x)|kicker \{.+\}|flashback \{.+\}|equip \{.+\}|crew \d+|cycling \{.+\}|(?:plains|island|swamp|mountain|forest)cycling \{.+\}|affinity for \w+|escalate \{.+\}|hideaway \d+|gift a card)$/i;

  // "{1}{W}{W}" → "3 mana: 2 white and 1 of any type".
  function manaSentence(text) {
    const syms = [...String(text || '').matchAll(/\{([^}]+)\}/g)].map(m => m[1]);
    if (!syms.length) return 'nothing';
    let generic = 0, x = 0; const col = {}, hyb = [];
    for (const s of syms) {
      if (/^\d+$/.test(s)) generic += +s;
      else if (s === 'X') x++;
      else if (s.includes('/')) hyb.push(s.split('/').map(k => COLOR[k] || k).join(' or '));
      else if (COLOR[s]) col[s] = (col[s] || 0) + 1;
    }
    const total = generic + hyb.length + Object.values(col).reduce((a, b) => a + b, 0);
    const parts = Object.entries(col).map(([k, n]) => `${n} ${COLOR[k]}`);
    for (const h of hyb) parts.push(`1 that can be ${h}`);
    if (generic) parts.push(parts.length ? `${generic} of any type` : `${generic} of any type`);
    const head = total ? `${total} mana` : 'no mana';
    const body = parts.length > 1 || (parts.length === 1 && !generic) ? `: ${parts.slice(0, -1).join(', ')}${parts.length > 1 ? ' and ' : ''}${parts[parts.length - 1]}` : '';
    return x ? `${head}${body}, plus X more, where you choose X as you cast it` : head + body;
  }
  const stripReminder = s => s.replace(/\s*\([^)]*\)/g, '').trim();
  const reminderOf = s => { const m = s.match(/\(([^)]*)\)/); return m ? m[1] : ''; };
  const keyOf = part => {
    const p = part.toLowerCase();
    if (/cycling/.test(p) && !p.startsWith('cycling')) return 'landcycling';
    return p.replace(/ (\d+|x|\{.+\}|—.+)$/, '').replace(/^affinity.*/, 'affinity').replace(/^gift.*/, 'gift').replace(/^hideaway.*/, 'hideaway');
  };
  function costPartText(part) {
    const p = part.trim();
    if (p === '{T}') return 'tap it (a creature can\'t do this the turn it enters unless it has haste)';
    if (p === '{Q}') return 'untap it';
    if (/^(\{[^}]+\})+$/.test(p)) return `pay ${manaSentence(p)}`;
    if (/^Exhaust/i.test(p)) return 'use it only once (exhaust)';
    if (/^Waterbend/i.test(p)) return `waterbend: pay ${manaSentence(p.replace(/^Waterbend /i, ''))}, tapping artifacts and creatures to help if you like`;
    return p[0].toLowerCase() + p.slice(1);
  }
  function abilityLine(line, name) {
    const short = name.split(',')[0];
    const me = s => s.split(name).join('this card').split(short).join('this card');
    const raw = stripReminder(line), tip = reminderOf(line);
    if (/^Choose (one|two|three|one or both|one or more)/.test(raw)) return { kind: 'modes', title: 'You choose', text: me(raw) };
    if (/^• /.test(raw)) return { kind: 'mode', title: 'Option', text: me(raw.slice(2)) };
    if (/^(I|II|III|IV|V)(, (I|II|III|IV))* — /.test(raw)) { const [ch, rest] = raw.split(' — '); return { kind: 'chapter', title: `Chapter ${ch}`, text: me(rest), tip: 'Each of your turns this Saga gets a lore counter, and the matching chapter happens. After the last chapter it is sacrificed.' }; }
    if (/^As an additional cost/.test(raw)) return { kind: 'extra', title: 'Extra cost', text: me(raw) };
    const parts = raw.split(/,\s+/);
    if (parts.every(p => KW_RX.test(p))) return { kind: 'keywords', parts, tips: parts.map(p => GLOSSARY[keyOf(p)] || ''), tip };
    let m;
    if ((m = raw.match(/^(Exhaust — )?(.+?): (.+)$/)) && /\{|^(Sacrifice|Discard|Pay|Tap|Remove|Exile|Waterbend)/.test(m[2]) && !/^(When|Whenever|At)\b/.test(raw)) {
      const cost = m[2].split(/,\s+/).map(costPartText);
      if (m[1]) cost.unshift('use it only once (exhaust)');
      return { kind: 'activated', title: 'Activated ability', cost: m[2], text: me(m[3]), how: `To use it: ${cost.join(', then ')}.`, tip: m[1] ? GLOSSARY.exhaust : '' };
    }
    if ((m = raw.match(/^((?:Raid|Landfall) — )?(When|Whenever|At) (.+?), (.+)$/))) {
      return { kind: 'triggered', title: m[1] ? `${m[1].replace(' — ', '')} trigger` : 'Triggered ability', when: me(`${m[2]} ${m[3]}`), text: me(m[4]), tip: m[1] ? GLOSSARY[m[1].replace(' — ', '').toLowerCase()] : '' };
    }
    return { kind: 'static', title: 'Always on', text: me(raw), tip };
  }
  // Effects that grow with the board, worth pointing out.
  function scalers(text) {
    const out = [];
    for (const m of text.matchAll(/(?:where X is|equal to|for each) ([^.,()]+)/gi)) out.push(m[1].trim());
    return [...new Set(out)];
  }
  function card(name) {
    const d = root.MTG.getDef(name), o = root.MTG_ORACLE[name] || {};
    const text = d.text || o.text || '';
    const types = d.types || [], subs = d.subs || [];
    const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
    const sections = [];
    const isLand = types.includes('Land'), isCreature = types.includes('Creature');
    // Cost
    if (isLand) {
      const makes = new Set();
      for (const s of subs) if (LAND_OF[s]) makes.add(COLOR[LAND_OF[s]]);
      for (const m of text.matchAll(/Add ([^.]+)\./g)) makes.add(m[1].replace(/\{([WUBRGC])\}/g, (_, k) => COLOR[k] + ' ').replace(/\s+/g, ' ').trim());
      sections.push({ title: 'Cost', items: [{ text: 'Lands cost nothing to play. You can play one land each turn, during your main phase, when nothing is waiting to resolve.' }, { text: makes.size ? `Tap it for mana: ${[...makes].join('; ')}.` : 'It does not make mana by itself.' }] });
    } else {
      const items = [{ text: `To cast it you need ${manaSentence(d.costText)}.`, sub: d.costText }];
      if (d.kicker) items.push({ text: `Kicker: you may also pay ${manaSentence(root.MTG.costStr(d.kicker))} for the stronger version.` });
      sections.push({ title: 'Cost', items });
    }
    // Type and timing
    const tItems = [];
    if (d.supers && d.supers.includes('Legendary')) tItems.push({ label: 'Legendary', text: GLOSSARY.legendary });
    if (isCreature) tItems.push({ label: 'Creature', text: "It stays on the battlefield and can attack or block. It can't attack or use tap abilities the turn it enters (summoning sickness) unless it has haste." });
    if (types.includes('Instant')) tItems.push({ label: 'Instant', text: "Cast it any time you have priority, even in combat or on your opponent's turn. It does its effect once, then goes to your graveyard." });
    if (types.includes('Sorcery')) tItems.push({ label: 'Sorcery', text: 'Cast it only in your own main phase, when nothing else is waiting to resolve. It does its effect once, then goes to your graveyard.' });
    if (types.includes('Artifact') && !isCreature) tItems.push({ label: 'Artifact', text: 'It stays on the battlefield and keeps working until it is removed.' });
    if (types.includes('Enchantment') && !subs.includes('Aura') && !subs.includes('Saga')) tItems.push({ label: 'Enchantment', text: 'It stays on the battlefield and keeps working until it is removed.' });
    if (subs.includes('Aura')) tItems.push({ label: 'Aura', text: 'You cast it on a creature. It stays attached and changes that creature. If the creature leaves, the Aura goes to the graveyard.' });
    if (subs.includes('Equipment')) tItems.push({ label: 'Equipment', text: GLOSSARY.equip + ' It stays with you if the creature dies.' });
    if (subs.includes('Vehicle')) tItems.push({ label: 'Vehicle', text: "It isn't a creature until you crew it. " + GLOSSARY.crew });
    if (subs.includes('Saga')) tItems.push({ label: 'Saga', text: 'It enters with a lore counter and does chapter I. Each of your turns it gets another counter and does the next chapter. After the last one it is sacrificed.' });
    if (subs.includes('Lesson')) tItems.push({ label: 'Lesson', text: GLOSSARY.lesson });
    if (subs.includes('Shrine')) tItems.push({ label: 'Shrine', text: 'Shrines reward you for having more Shrines. Each one counts the others.' });
    if (isLand && !d.supers.includes('Basic')) tItems.push({ label: 'Land', text: 'A nonbasic land: it may do more than make mana, read its text below.' });
    if (tItems.length) sections.push({ title: d.typeLine || 'Type', items: tItems });
    if (isCreature) sections.push({ title: 'Power and toughness', items: [{ text: `${d.p}/${d.t}: it deals ${d.p === '*' ? 'a variable amount of' : d.p} damage in combat and is destroyed once it has taken ${d.t === '*' ? 'its toughness in' : d.t} damage in a single turn. Damage wears off at the end of each turn.` }] });
    // Text, line by line
    const abil = [], kw = [];
    for (const line of lines) {
      if (isLand && /^\{T\}: Add/.test(stripReminder(line))) continue;
      const a = abilityLine(line, name);
      if (a.kind === 'keywords') a.parts.forEach((p, i) => kw.push({ label: p, text: a.tips[i] || reminderOf(line) || '' }));
      else abil.push(a);
    }
    for (const k of ['firebending', 'earthbend', 'airbend', 'waterbend', 'scry', 'surveil', 'mill', 'investigate', 'clue', 'food', 'treasure', 'experience', 'stun', 'monarch', 'proliferate']) {
      if (new RegExp(`\\b${k}`, 'i').test(text) && !kw.some(x => x.label.toLowerCase().startsWith(k))) kw.push({ label: k[0].toUpperCase() + k.slice(1), text: GLOSSARY[k] });
    }
    if (kw.length) sections.push({ title: 'Keywords', items: kw });
    if (abil.length) sections.push({ title: types.includes('Instant') || types.includes('Sorcery') ? 'What it does' : 'Abilities', items: abil.map(a => ({ label: a.title, text: a.kind === 'triggered' ? `${a.when[0].toUpperCase() + a.when.slice(1)}: ${a.text}` : a.text, how: a.how, tip: a.tip })) });
    // How it plays
    const tips = [];
    if (!isLand) {
      const pips = [...(d.costText || '').matchAll(/\{([WUBRG])\}/g)].map(m => COLOR[m[1]]);
      tips.push(`If you play a land every turn, you can cast it on turn ${Math.max(1, Math.ceil(d.cmc || 0))} at the earliest${pips.length ? `, as long as ${pips.length > 1 ? 'those lands include the colors it needs' : `one of them makes ${pips[0]} mana`}` : ''}.`);
    }
    for (const a of abil) {
      if (a.kind === 'triggered') tips.push(`${a.when[0].toUpperCase() + a.when.slice(1)}, its ability goes on the stack, and your opponent can respond before it happens.`);
      if (a.kind === 'activated') tips.push(`${a.how} Your opponent can respond to it too.`);
    }
    const kws = kw.map(x => x.label.toLowerCase());
    if (isCreature && kws.some(k => k.startsWith('menace'))) tips.push('When it attacks, your opponent needs two creatures to block it, which often means it gets through.');
    if (isCreature && kws.some(k => k.startsWith('flying'))) tips.push("Most ground creatures can't block it, so it is good at dealing damage over the top.");
    if (isCreature && kws.some(k => k.startsWith('deathtouch'))) tips.push('Opponents rarely want to block it or attack into it, because any hit from it is fatal.');
    if (isCreature && kws.some(k => k.startsWith('firebending'))) tips.push('Attack with it to get red mana mid-combat, then spend that mana on instants or abilities before combat ends.');
    for (const s of scalers(stripReminder(text))) tips.push(`Its effect grows with ${s}.`);
    if (/target/i.test(stripReminder(text))) tips.push('Targets are chosen when you cast or activate it. If a target is gone or no longer legal when it resolves, that part does nothing.');
    sections.push({ title: 'In a real match', items: tips.map(t => ({ text: t })) });
    return { name, typeLine: d.typeLine, costText: d.costText, isLand, isCreature, sections };
  }
  root.MTG_EXPLAIN = { card, manaSentence, abilityLine, GLOSSARY };
})(globalThis);
