# Foundations Table: Phase 1 audit

Date: 2026-11-01. No game code was changed for this audit.
The only new project file is `tools/duel.mjs`, a benchmark for comparing two computer players. The game doesn't load it.

**Baseline:** 64/64 scenario checks, 200 + 200 random games with 0 errors, 100 computer games with 0 errors, 15.9 turns on average.

## Findings that change the plan

1. **Saves depend on the exact order of prompts.** A save is `{cfg, answers, manual}`, replayed blindly, and priority answers are positions in the `legalActions` list (`js/ui.js:193`). The computer's answers are logged too, so AI changes can't break old saves. Any new prompt, reordered action or extra random call can. No test covers this today.
2. **Engine snapshots aren't practical.** The whole game is one running JS generator, and a generator's position can't be copied. Snapshots would mean rewriting the engine. Replay already restores the exact state, including the random number generator; cancel uses it today.
3. **The computer rarely has mana for instants.** It taps out in its main phase. That explains most of Section E.
4. **"Never cast" was mostly my small sample.** Over 400 games, only Tamiyo's Safekeeping was truly never cast from the normal decision path. See Section E.

## A. Engine to UI contract

| | |
|---|---|
| **Exists** | One prompt at a time, yielded by the generator: `priority`, `choose`, `number`, `attackers`, `blocks`, `mulligan`. Events are only collected when `cfg.ui` is set, so the engine stays headless. Events: attack, cast, counter, die, dmg, draw, enter, leave, life. |
| **Missing** | Events for tap/untap, added to stack, resolved, phase change, trigger, shuffle, land played. A trigger-order prompt: order is fixed, active player first (`js/engine.js:852`). A pay-costs prompt: payment is automatic. |
| **Legality in the UI** | `canBlock` at `js/ui.js:443`, the attack-tax check at `js/ui.js:657`, and the `validPower` check at `js/ui.js:415`. |
| **Smallest change** | No refactor. Add the missing `fx` calls, which don't affect replay. Move those three checks into data on the prompt. Add new prompts only when `cfg.v >= 2`, so old saves keep the old sequence. |

## B. Big button, phases, priority

| | |
|---|---|
| **Exists** | Context labels for most button states (`renderMid`), a read-only phase strip, `autoPass` (`js/ui.js:283`), a "stop at every step" menu option, "Skip to end", Space to pass, floating mana by tapping a land. |
| **Missing** | Phase stops, Enter, Shift+Enter, Ctrl, Ctrl+Shift, Z, Q,Q, Full Control and its indicator, a physical-mode auto-pass policy. |
| **Bugs against the spec** | `autoPass` always passes when my own spell is on top of the stack, and always passes my upkeep, draw and combat priority. On the opponent's turn it passes their upkeep, draw and main phases even when I hold a legal instant. In physical mode that breaks your acceptance check today. |
| **Smallest change** | Replace `autoPass` with a pure policy function that `tools/test.mjs` can test. Put the button and ladder in the existing `#mid` and `#actions` areas. Store stops and Full Control as UI settings outside the save. |

## C. Undo

| | |
|---|---|
| **Exists** | `cancelToPriority` replays to the last action, only while choosing (`js/ui.js:318`). |
| **Missing** | A multi-step buffer, commit detection, Z and the arrow, no-rebuild replay (`boot` currently rebuilds the whole table). |
| **Smallest change** | Undo truncates the answer log to a checkpoint and replays. Commander tax, kicker, flashback and physical counts all restore with no special handling. Manual corrections past the checkpoint get dropped. Add a `commitSeq` counter in the engine, bumped by draw, shuffle, `rand`, reveal and any computer action. Put the logic in a DOM-free module, `js/session.js`, so the tests can drive it. Checkpoints are never saved. |
| **Consequence** | Undoing a cast needs the spell to stay on the stack until I press Resolve. That adds one click per spell, because auto-passing would commit it. |

## D. CPU pacing

| | |
|---|---|
| **Exists** | `pump` handles one computer decision at a time, with a centre card (`showSpot`), a pause scaled by speed, FLIP movement for cards, combat lines, and watch controls. Batch runs use a separate loop (`runBatch`), not the UI's `pump`, so they already skip the pacing. |
| **Missing** | Thinking pause and avatar indicator, card-leaves-hand step, visible land tapping, CPU targeting arrows, attacker stagger, the slow/normal/fast setting. |
| **Main constraint** | The engine applies state before the UI shows it, and `render` reads live state. One decision can change several things at once. |
| **Smallest change** | `js/anim.js`: a queue that plays one decision's events, using before-and-after positions to animate. No separate view model. If one resolving spell moves several cards, they animate as one step. Separate CPU actions never do. Pause timing uses `Math.random` in the UI, never the game's RNG. |

## E. CPU stack responses and the 10 spells

400 computer games. "Legal" counts prompts where the spell could be cast, so one wait across several steps counts several times.

| Spell | Games in hand | Legal | Cast | Why it's rare | Fix |
|---|---|---|---|---|---|
| Tamiyo's Safekeeping | 38 | 1680 | **0** | Scoring: `protect` always returns -1 | Response pass |
| Mana Geyser | 32 | 141 | **0** from normal decisions, 1 in logs | Scoring: marked `never`. The one logged cast didn't come through that path; I didn't trace it | Low value: it counts the opponent's tapped lands. Cast only when that gives a play it can't otherwise afford, or leave it |
| Pull from Tomorrow | 26 | 843 | 3 | Timing: only at my end step with 5+ mana left, and it taps out first | Reserve mana |
| Unexpected Windfall | 31 | 537 | 3 | Same timing | Reserve mana |
| Aetherize | 29 | 624 | 5 | Timing: needs 4 open and 12+ incoming | Reserve mana, tune threshold |
| Syphon Flesh | 26 | 108 | 4 | Scoring: a flat 4 loses to almost everything | Score by the opponent's board |
| Rishkar's Expertise | 27 | 61 | 5 | Scoring: `draw` scores 1.5 in main 1, and mana is gone by main 2 | Score by cards drawn |
| Shamanic Revelation | 30 | 82 | 7 | Same | Same |
| Launch Mishap | 40 | 76 | 10 | Mana: rarely has 3 open on a creature spell | Reserve mana |
| Warstorm Surge | 29 | 62 | 12 | Cost: 6 mana. It already casts when able | None needed |

I found no card bugs among these. Valorous Stance's protection mode is also unused, so the response pass should cover it.

**Win rates over those 400 games (each deck played 160):** Angels 76.9%, Rex 69.4%, Dragons 48.1%, Keen 33.8%, Wretched 21.9%.

**Other AI problems found in the same review:**
- It makes suicidal attacks when nearly dead: in one log it attacked at 2 life with its only blockers.
- It has no gang blocks.
- Its block maths ignores first strike and damage already marked on creatures.
- Gisa often sacrifices the wrong creature.
- 9 abilities are never used.

## F. Feel and feedback

| Item | Exists | Missing / smallest change |
|---|---|---|
| Motion | FLIP moves, hover at 1.9x | Enter and leave motion, via Phase 5's queue |
| Tapped cards | Rotate 14° and dim | 90° needs more room. `fitFields` must measure it, or cards shrink further |
| Drag tilt | Nothing to tilt: there's no dragging | Add drag-to-play, or drop this item |
| Right-click zoom | Done | None |
| Glow | `.playable` on legal cards | "Why not" tooltip: add `whyIllegal(pid, card)` in the engine so the UI still decides nothing |
| Arrows | Combat lines only | Target arrows while choosing and on stack hover |
| Damage, life | Floating numbers, flash | Dissolve on death, ticking life |
| Commander damage | Shows the first non-zero value only (`js/ui.js:516`) | Per-commander counter with a flash |
| Zone browsers | Graveyard and exile | Command zone, check scrolling |
| Sound | None | `js/sound.js` using Web Audio, volume and mute saved. Browsers need a click before audio can start |
| Game end | Overlay with stats button | Banner, then summary screen |

## Added first: save fixtures

Before Phase 2, capture digital and physical saved games from today's code as test fixtures. `tools/test.mjs` then replays each one and compares the final state. This is the only way to prove "old saves still load" after every phase. Today nothing checks it.

## Known limits

- Hotkeys only work while the game page has keyboard focus, which matters inside the artifact frame.
- My test browser isn't signed in to claude.ai, so hand checks on the live page are yours. I test on the local copy.
- Sound and animation feel can't be judged by automated tests.

## Decisions needed

1. **Undo:** log replay with commit tracking instead of engine snapshots. Same behaviour, no engine rewrite. *Recommended.*
2. **Resolve click:** your own spells wait for Resolve so they can be undone. *Recommended, since the undo spec requires it.*
3. **Full Control auto-tap:** add a pay-costs prompt, used only in Full Control and `v2` games. *Recommended.*
4. **Trigger ordering:** add a prompt for the human when two or more of their triggers go on the stack at once, `v2` games only. *Recommended.*
5. **Combat AI:** the spec's Section E covers responses only, but you also asked for a smarter computer. Add combat and mana planning to Phase 6, measured with `tools/duel.mjs` against today's computer. *Recommended, because responses alone are unlikely to move Wretched's win rate much.*
6. **Drag tilt:** there's no dragging today. Adding drag-to-play goes beyond the spec's wording. *Recommended: skip it for now.*
