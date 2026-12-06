# Foundations Table: current state

Checked 2026-11-10 against the code in this folder.
Local folder matches the live artifact (version 47, published 2026-12-04, audit fixes).
Link: https://claude.ai/artifact/KgGbtThn6JWzMa5GvxzXuh

## What works

These features are present in the code. Headless checks are listed below; browser behaviour was not checked today.

**Modes**

- Foundations Commander: choose from five 100-card decks, with 40 life, commander tax and 21 commander damage.
- Arena: choose from fifteen 60-card starter decks and play at 20 life.
- Avatar Beginner Box: combine any two of ten 20-card packs into a 40-card deck and play at 20 life.
- Watch a match with pause, step and speed controls.
- Play a virtual deck against the computer.
- Play a physical deck against a virtual opponent, report plays, follow table instructions and correct life, hand, library and land counts.
- Play Foundations or Arena with two, three or four players in virtual, watch or batch mode; choose opponents for attacks and targets, and keep watching after elimination.
- Run batches and compare decks or tables; Avatar also has pack rankings and a stored Pack matchups screen.
- Foundations has a stored Deck matchups screen (button on the deck menu, plus a win-rate panel under each seat in two-player mode): 1,000 two-player AI-vs-AI games per pairing, 10,000 in all. Regenerate with `node tools/matrix.mjs foundations 1000 tasks/fnd-matrix.json` then `node tools/foundations-matchups.mjs tasks/fnd-matrix.json data/foundations-matchups.js` (about 2 minutes).
- Card simulator: search a deck, pick a card and watch a short demonstration with a written play-by-play.

**Rules and controls**

- Stack, priority, triggers, combat, mulligans, monarch, ward, sagas, equipment, kicker, flashback and cycling have engine support.
- Avatar cards use airbending, waterbending, earthbending and firebending.
- New games ask humans to order different simultaneous triggers; older saves keep their previous order.
- New games let humans split blocked attackers' damage and choose waterbending payment objects; older saves keep automatic choices.
- Human games save and resume by replaying recorded answers and manual corrections; saved-game fixtures are tested.
- Undo takes back uncommitted answers or current selections, using the arrow or Z; your own spell waits for Resolve.
- Phase stops can be set for your turn and opponents' turns.
- Full Control holds priority and lets you tap payment sources individually or finish with auto-pay.
- Auto-pass skips routine priority; physical mode can stop when you have a real hand and open mana.
- Keyboard controls include Space to pass, Enter to pass until opponents act, Shift+Enter to pass the turn, Escape to stop passing, Ctrl for temporary Full Control, Ctrl+Shift to toggle it, Q twice to tap lands and M to mute.
- "Attacks each combat if able" (Graaz, Darksteel Juggernaut) never forces paying an attack tax such as Propaganda (CR 508.1d): forced attackers are only required against an untaxed opponent, and an unaffordable selection can always be edited.
- Concede ends your participation and records the result; multiplayer can continue without you.

**Interface**

- The board groups matching permanents, fits battlefield cards to the window and enlarges hand cards on hover or keyboard focus.
- Right-click zoom shows a card and its current state; graveyard, exile and command-zone browsers show their cards.
- Card explanations describe costs and abilities in the simulator; unavailable plays and combat actions have reason tooltips.
- Computer actions show a thinking indicator, card movement, land taps, target arrows and staggered attacks, with slow, normal and fast pacing.
- Life changes, damage, deaths, commander damage and game-end summaries have visual feedback.
- Card movement (2026-12-04): cards fly from hand, the centre spot or the stack to their battlefield slot and the real card appears as the flight lands; spells fly to the graveyard on resolution; permanents that leave fly to their graveyard, exile, command or library tile; blockers lean toward their attacker; the hand closes gaps smoothly and a hovered card no longer flickers. A click, Next, Space or Enter during the computer's presentation skips the rest of it and never answers the decision that follows. Checked in the browser on desktop width; phone width and reduced motion were checked only in the code.
- Synthesized sound follows table actions; mute and volume settings are saved.
- Setup lists Physical deck vs computer last, and new visitors start on Virtual deck. Until turn 1 (mulligans and opening questions) a "Back to setup" button drops the game and returns to setup, for a wrong mode or deck.
- Screen fixes (2026-12-04): watching a match no longer deletes your saved game; top-of-library casting (Thundermane Dragon, Vizier of the Menagerie) shows the top card as playable; illegal Crew/Waterbend picks keep Submit disabled; a click during the computer's presentation only skips it; Escape closes menus and non-decision dialogs; cards zoom inside dialogs; multiplayer shows the highest commander damage with a list; multiplayer draws count as draws in stats and offline deletions stay deleted; batches and the card simulator use the current rules and a batch can be stopped; friendly step names; keyboard can pick cards in dialogs; the physical hand picker labels Cycle and alternate costs.
- Phone pass (2026-12-04): a "Continue your game" card sits at the top of the start and setup screens (a player thought phone games were not saved because Resume was below the fold), and the game also saves when the tab is hidden or closed. On phones the hand is a full-width readable strip with the controls above it, Report bug and Sound live in the Menu, touch targets are at least 40px, dialogs and overlays use dvh and safe areas, and the board re-measures less. Checked in the browser at 390x844: resume, a full game, no horizontal overflow, no errors.
- Rules v5 (2026-12-04, new games, batches and the card simulator; v4 saves replay unchanged): modal spells resolve modes in printed order with their own targets (Azula Always Lies, Collective Resistance); Equipment on your only creature is no longer offered; Hideaway keeps the card if you decline; Waterbending Lesson lets you waterbend; only Thundermane Dragon gives haste to top-of-library casts; Auras put onto the battlefield without being cast attach to a chosen object; Duplicant and Mild-Mannered Librarian reset on zone change; stun counters stop untap effects; must-attack creatures still attack an untaxed opponent under Propaganda in multiplayer; Scry and Surveil 2+ show all cards at once and let you order the top; "choose a creature type" lists every type in the game; Consumed by Greed only asks for a graveyard target with the gift; physical seats get prompts for Spinner of Souls, Curator of Destinies and commanders going to hand or library; Cards drawn starts after mulligans. Soulblade Djinn and Breaching Dragonstorm were reported but match their printed text.
- Computer play (2026-12-04): the computer now casts Roku's Mastery with the right X, uses pump and protection tricks after blocks when they win a fight or push lethal, picks Goblin Surprise and Bushwhack modes sensibly, activates waterbending abilities, Path to Redemption and Purple Pentapus, takes every free positive mode (Azula Always Lies), and treats forced attackers taxed by Propaganda as optional. Over 60 Arena + 60 Avatar AI games these went from about 0 uses to a few each; Foundations results were unchanged.
- Stats show game history, filters, deck results and multiplayer placing; individual records can be deleted or all records reset.
- Report bug (2026-12-05): opens a right-hand sidebar that captures a screenshot of the table (`js/vendor/html2canvas.min.js`, loaded lazily) with Box and Blur annotation tools, Undo, Retake and Remove, collects recent console errors/warnings, failed requests and recent clicks in the background (`js/bugcap.js`), and submits the report with game context to the `foundations-api` Cloudflare Worker (`api/`), falling back to Copy report on failure. Reports are reviewed on the password-protected `/admin/` page (`admin/`), with status filters, full-size screenshot viewer and Copy for Claude Markdown export.

## Test results (run today)

Commands ran on 2026-11-10. The sim numbers were reproduced exactly by a second, independent run the same day.

`node tools/test.mjs` exited 0:

| Check | Result |
|---|---|
| Rules scenario checks | 373 passed, 0 failed (2026-12-04) |
| v4 rules checks (`tools/test-v4.mjs`) | 124 passed, 0 failed (2026-12-04) |
| Undo fuzz, digital / physical | 30 / 30 finished; 454 / 443 undos; 0 / 0 bad |
| Avatar fuzz, digital / physical | 150 / 150 finished; 0 / 0 errors |
| Simulator demos | 781 demos, 0 errors, 0 cards unused |
| Fuzz, four players | 100 finished, 0 errors, 253 eliminations, 73 with winner |
| Computer, four players | 40 games, 0 errors, 0 draws, 37.6 average turns |
| Fuzz, three players | 100 finished, 0 errors, 194 eliminations, 97 with winner |
| Computer, three players | 40 games, 0 errors, 0 draws, 25.1 average turns |
| Fuzz, digital | 200 finished, 0 errors, 290 distinct spells |
| Fuzz, physical | 200 finished, 0 errors, 290 distinct spells |
| Fuzz, Full Control payment, digital / physical | 50 / 50 finished, 0 / 0 errors, 276 / 262 distinct spells |
| Fuzz, old-save rules, digital / physical | 50 / 50 finished, 0 / 0 errors, 276 / 268 distinct spells |

`node tools/invariants.mjs 10 5` exited 0:

| Group | Result |
|---|---|
| random 2p | 10/10 clean |
| computer 2p | 5/5 clean |
| random 3p | 10/10 clean |
| computer 3p | 5/5 clean |
| random 4p | 10/10 clean |
| computer 4p | 5/5 clean |
| random arena 2p | 10/10 clean |
| computer arena 2p | 5/5 clean |
| random avatar 2p | 10/10 clean |
| Crashes | 0 |

`node tools/sim.mjs 10 1` exited 0. It ran ten games per Foundations pairing, starting at seed 1, in under ten minutes.

| Check | Result |
|---|---|
| Computer vs computer, all Foundations pairings | 100 games, 0 errors, 17.0 average turns |
| Decisions and time per game | 186 decisions, about 60 ms on average (varies by machine) |
| How games ended | 90 by life total, 10 by commander damage |
| Distinct spells cast | 288 |

`node tools/check.mjs` printed `check: OK`.

## Card coverage

Recounted from unique non-basic cards in each Foundations deck, including its commander, using the same oracle parser and script registry as `tools/sim.mjs`.

| Deck | Non-basic cards | Custom script | Text parser only | Text not handled | No rules text |
|---|---|---|---|---|---|
| Calling All Angels | 68 | 63 | 5 | 0 | 0 |
| Keen Engineering | 66 | 55 | 11 | 0 | 0 |
| Wretched Ranks | 67 | 63 | 4 | 0 | 0 |
| Reign of Dragons | 68 | 64 | 4 | 0 | 0 |
| Tramplesaurus Rex | 68 | 59 | 7 | 0 | 2 |

The sim audit printed `Cards with text but no script: 0`. It does not load Arena or Avatar data or scripts, so those decks are not covered by this audit or the sim win/loss table.

Zero unhandled text means each card has a script or its text parses. It does not prove that every ability behaves correctly. Scenario checks test selected interactions; fuzz and demo runs mainly detect crashes and failed checks.

## Computer strength

From today's `node tools/sim.mjs 10 1`, with 40 games per deck:

| Deck | Won | Lost | Drawn |
|---|---|---|---|
| Calling All Angels | 23 | 17 | 0 |
| Keen Engineering | 21 | 19 | 0 |
| Wretched Ranks | 11 | 29 | 0 |
| Reign of Dragons | 17 | 23 | 0 |
| Tramplesaurus Rex | 28 | 12 | 0 |

These numbers measure how well the computer pilots each deck, not how good the real deck is. This sim uses the default rules configuration, not the current UI's new-game configuration. Arena, Avatar and multiplayer strength were not measured in this run.

## Known limits

1. **Local play against computers.** There is no network play or several human seats in the menu. Physical mode and Avatar's menu use two players.
2. **The computer uses scoring rules.** It has responses, mana reservation and multiplayer scoring, but no general search of future turns. Wretched Ranks had the fewest wins in today's Commander sim.
3. **Three spells were never cast in today's 100-game sim:** Thirst for Knowledge, Mutilate and Tamiyo's Safekeeping. This is a sample, not proof that they cannot be cast. Protection responses now exist in the AI and have scenario tests; the old blanket claim that protection is never cast is no longer true.
4. **Rules layers are simplified** to types, then abilities, then power/toughness. Unusual continuous effects can interact incorrectly.
5. **Undo stops at a commit.** Passing priority, computer actions, confirmed attackers or blockers, mulligans, random or hidden information, and physical-table instructions can clear the undo buffer. It is not an unrestricted rewind.
6. **Auto-pass still skips some response windows.** Without stops or Full Control, digital mode can pass upkeep, draw, main phases and beginning of combat even with a legal instant. Physical caution also depends on open mana or a known response. Set phase stops or use Full Control when needed.
7. **Sound needs browser audio support and a click or key press.** Headless sound checks do not prove that it is audible.
8. **Saves depend on prompt order.** Existing fixtures pass, but arbitrary older saves are not all covered. Trigger ordering is gated at `cfg.v >= 2`; damage splitting and waterbending choices are gated at `cfg.v >= 3`; the 2026-12-04 audit fixes are gated at `cfg.v >= 4` (new games), and `tools/test-v4.mjs` checks both sides of each gate.
9. **Audit findings fixed under `cfg.v >= 4`** (2026-12-04, three-model audit; reports in `tasks/`, gitignored): the active player leaving mid-turn no longer skips the rest of the turn; death triggers use last-known abilities; intervening-if conditions are rechecked on resolution; London mulligan with simultaneous decisions (the free first mulligan is kept in Commander, Arena and Avatar by owner decision); block requirements and costs are validated as a whole; the monarch draw and steal use the stack; additional costs are planned before mana and committed after; Ilysian Caryatid's two mana are one color; Orb of Dragonkind pays {1} for two Dragon-only mana; Earth Rumble earthbends, then a reflexive fight trigger. Older saves (`v < 4`) keep the old behaviour.

## Not verified

- Browser interactions were not run today: menus, card art loading, click selections, tooltips, hotkeys, undo controls, phase stops, Full Control and the card simulator screen.
- The live interface was not exercised today. The local/live match above comes from comparing the published files with this folder, not from playing on the live page.
- Hover placement with a real mouse. The code now uses a default scale of 2.4 and a scale of 1.9 on screens up to 900 pixels wide; the earlier hover measurement does not verify this layout.
- Phone layout past the start of a game, including multiplayer tables.
- Sound audibility, animation timing and reduced-motion behaviour in a browser.
- A full game saving stats to an account on the live page, including deletion and reset. Local storage and account sync are present in code.
- Bug-report form submission and clipboard fallback.
- Accuracy of every card explanation, rules interaction and stored Avatar matchup result. The existing reports were not regenerated today.

## Where things live

| File or group | What it controls |
|---|---|
| `index.html` | Layout, colours, sizes, hover zoom and page script loading |
| `js/ui.js` | Set and mode menus, table controls, saves, stats, matchups, simulator screen and bug reports |
| `js/engine.js` | Rules, prompts, zones, combat, multiplayer and commit tracking |
| `js/cards.js` | Foundations card behaviour and tokens |
| `js/ai.js` | Computer decisions, spell scoring, responses, mana reservation and combat |
| `js/anim.js` | Event order and timing for displayed computer actions |
| `js/arena.js` | Arena card behaviour and tokens |
| `js/avatar.js` | Avatar card behaviour, tokens and deck lookup |
| `js/explain.js` | Card explanations, mana sentences and keyword glossary |
| `js/lab.js` | Card-demo setup, decisions and narration |
| `js/policy.js` | Auto-pass decisions and reasons a play, attack or block is unavailable |
| `js/sound.js` | Synthesized table sounds, mute and volume |
| `js/undo.js` | Replay loading, answer checkpoints, undo and manual corrections |
| `data/` | Foundations deck lists and oracle data; Arena decks and image bundles; Avatar packs, images and stored matchups; stored Foundations matchups (`foundations-matchups.js`) |
| `tools/` | Parse checks, scenarios, fuzz, invariants, simulations, AI comparisons, replay fixtures, matchup matrices and reports, data/image builders and fetchers, local serving and browser helpers |
| `reports/` | Stored Avatar matchup matrix JSON and standalone/page HTML reports |
