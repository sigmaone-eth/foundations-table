# Foundations Table: current state

Checked 2026-11-01 against the code in this folder. Live version: Version 7.
Link: https://claude.ai/artifact/KgGbtThn6JWzMa5GvxzXuh

## What works

**Modes**
- Watch any two of the five decks play each other (pause, step, speed), or run a batch of games
- Play digitally against the computer
- Play your physical Wretched Ranks against a virtual deck (the game tracks your real hand and library counts)

**Rules**
- 1v1 Commander: 40 life, 21 commander damage, commander tax
- Stack, priority, triggers, combat, mulligans, monarch, ward, sagas, equipment, kicker, flashback, cycling
- Games save and resume

**Interface**
- Arena-style board, hand cards rise and grow 1.9x on hover, battlefield cards shrink to fit the window
- Stats log with filter tabs, delete one match, or reset all

## Test results (run today)

| Check | Result |
|---|---|
| Rules scenario checks | 64 passed, 0 failed |
| Random-input games, digital | 200 finished, 0 errors |
| Random-input games, physical | 200 finished, 0 errors |
| Computer vs computer, all pairings | 100 games, 0 errors, 15.9 turns on average |
| How those 100 games ended | 90 by life total, 10 by commander damage |

## Card coverage

| Deck | Non-basic cards | Custom script | Text parser only | Text not handled |
|---|---|---|---|---|
| Calling All Angels | 68 | 63 | 5 | 0 |
| Keen Engineering | 66 | 55 | 11 | 0 |
| Wretched Ranks | 67 | 63 | 4 | 0 |
| Reign of Dragons | 68 | 64 | 4 | 0 |
| Tramplesaurus Rex | 68 | 59 | 7 | 0 (2 more have no rules text) |

"Text not handled: 0" means every card has code behind its text. It does not mean every card
was checked for correct behaviour. The scenario checks cover a few dozen cards directly. The rest
are only known not to crash.

## Computer strength

From the earlier 200-game run (80 games per deck):

| Deck | Won | Lost |
|---|---|---|
| Calling All Angels | 63 | 17 |
| Tramplesaurus Rex | 49 | 31 |
| Reign of Dragons | 35 | 45 |
| Keen Engineering | 33 | 47 |
| Wretched Ranks | 20 | 60 |

Today's 100 games show the same top and bottom: Angels 27-13, Wretched 11-29.
These numbers measure how well the computer pilots each deck, not how good the real deck is.

## Known limits

1. **Two players only.** Commander is usually played with four, and there is no multiplayer.
2. **The computer plays by simple scoring rules.** It doesn't plan ahead, and it is noticeably weak with Wretched Ranks.
3. **10 spells were never cast by the computer in today's 100 games:**
   Pull from Tomorrow, Aetherize, Launch Mishap, Syphon Flesh, Warstorm Surge, Mana Geyser,
   Unexpected Windfall, Rishkar's Expertise, Shamanic Revelation, Tamiyo's Safekeeping.
   Its code has a rule that never casts protection spells, and some of the others may just be
   rare or expensive. I did not diagnose each one.
4. **Rules layers are simplified** to types, then abilities, then power/toughness. Unusual interactions between continuous effects could come out wrong.
5. **No undo** for a move once it's confirmed, only cancel while you're still choosing.
6. **No sound.**

## Not verified

- The live page: my test browser isn't signed in to claude.ai, so all interface testing was on the local copy.
- The 1.9x hover with a real mouse: I applied the same style directly and measured it at 1366x650, and it stayed on screen.
- Phone layout past the start of a game.
- Stats saving to your account on the live page. I tested a database write, read and delete separately, not a full game being logged.

## Where things live

| File | What it controls |
|---|---|
| `index.html` | Layout, colours, sizes, hover zoom |
| `js/ui.js` | Menus, table, stats screen |
| `js/engine.js` | Rules |
| `js/cards.js` | Card behaviour |
| `js/ai.js` | Computer player |
| `data/decks.json` | Deck lists |
| `tools/test.mjs`, `tools/sim.mjs` | Tests and simulations |
