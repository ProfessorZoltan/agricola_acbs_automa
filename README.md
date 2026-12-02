# ACBS EDPS Solo Companion

A browser companion for solo play of *Agricola: All Creatures Big and Small* with EDP's solo rules (EDPS). It runs the Automa opponent. The player's own farm stays on the physical table.

This app requires a copy of the physical game. It does not include the game's art, card text or rulebook. Building summaries are short paraphrases for reference during play.

## What the app does

- Tracks the round, action-space refills and the goods on each space.
- Tracks which spaces are occupied by the player and by the Automa.
- Tracks the border count of each row, including the Expand border added to row 2 at each refill.
- Rolls the D12 and resolves the Automa's choice: primary and secondary rows, random tie resolution, rerolls, and the best-of-two comparison.
- Shows each Automa decision step by step, with the points each option would give.
- Tracks the Automa's supply, animals, farm expansions, buildings, troughs and borders.
- Runs breeding and building effects, then scores the Automa at game end.
- Supports undo (button or Ctrl+Z) and saves the game in the browser between visits.
- Provides a Corrections mode to adjust any count by hand.

## How to run it

Open `index.html` in a browser. No build step or server is needed. The app also works on GitHub Pages.

## How to play a turn

1. On your turn, tap the action space you took on the physical board. A dialog asks for details where the space needs them, such as which building you built.
2. On the Automa's turn, press **Roll D12** (or the R key). The app shows the roll, the rows it checked and the space it took. Carry out the change on the physical board if you are keeping one in sync.
3. Between rounds, press the buttons for breeding and the next round.

## Difficulty settings

| Mode | Special buildings in play | Source |
|---|---|---|
| Basic | 0 | EDPS setup |
| Advanced | 4, drawn at random | EDPS setup |
| Expert | 8, drawn at random | EDPS setup |

You can also pick the buildings by hand. The setup screen lets you change the Automa's points per expansion, trough and border, and add points for unused resources and borders.

## Corrections to the earlier helper

The earlier version of `index.html` was a dice helper. Checking it against the EDPS text found these differences. The new app fixes them.

| Issue in the earlier helper | Behavior in this app | Source |
|---|---|---|
| Next Round did not add a border to row 2 for the Expand space, and taking Expand did not reset row 2. | Each refill adds one border to Expand. Row 2's count includes it. Taking Expand clears it. | EDPS "Setup" and "Course of play" |
| Tied rows were resolved by choosing the higher-scoring row. | Tied rows are resolved at random. | EDPS "Automa actions" |
| With a tie for the top row, rolls of 11 and 12 used the next-lower row. | Rolls of 11 and 12 use the other tied row as the secondary row. | EDPS "Automa actions" |
| The helper did not track occupied spaces or compare the two spaces of a pair. | The app tracks occupancy, rerolls when both spaces are unavailable, and otherwise takes the option worth more points now. | EDPS "Automa actions" |

## Simplifications

- The player's farm is not modeled. The app records the player's worker placements, the goods the player takes from spaces and the buildings the player builds. Use the +/- buttons in the shared supply for anything else.
- The Automa places its buildings on its farm in reading order. The positions do not affect its score.
- Cattle Market converts all of the Automa's reed, following the building text literally.

## Tests

```bash
node --test tests/engine.test.js
```

The tests check the bonus table, the row counts after setup and refill, random tie resolution, the Expand comparison, 300 random games, and 60 games with every special building in play.

## Engine API for a future bot

`js/engine.js` has no DOM code. It loads in the browser as `window.ACBS` and in Node with `require('./js/engine.js')`. All game state is one plain JSON object, so a bot can clone it, simulate moves and compare results.

| Function | Purpose |
|---|---|
| `newGame(settings, rng)` | Creates a game. `settings` holds `mode`, `buildings`, `startPlayer`, `playerColor`, `autoPlay` and `scoring`. |
| `playerCanTake(s, id)` | Reports whether the player can take action space `id`. |
| `playerTakeSpace(s, id, details)` | Records the player's placement and its details. |
| `automaTurn(s, rng)` | Runs one Automa turn and returns the full decision record. |
| `playerExtraSkip(s)`, `playerPreBreeding(s, kind)` | Handle the extra-action phase and the pre-breeding buildings. |
| `resolveBreeding(s, rng)`, `nextRound(s)` | Advance the game between rounds. |
| `automaScore(s)`, `result(s, playerScore)` | Score the Automa and decide the winner. |
| `mulberry32(seed)` | Seeded random generator for repeatable simulations. |

## Credits

The solo rules are EDP's solo rules for *Agricola: All Creatures Big and Small*, published on BoardGameGeek (thread 2474914). *Agricola: All Creatures Big and Small* is a game by Uwe Rosenberg.
