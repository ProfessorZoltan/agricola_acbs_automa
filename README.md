# ACBS EDPS Solo Companion

A browser companion for solo play of *Agricola: All Creatures Big and Small* with EDP's solo rules (EDPS). It runs the Automa opponent. It can also record the player's own farm and calculate the player's score.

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
- Optionally records your farm (see below).

## Recording your farm

The setup option **Record my farm in the app** is on by default. You can also turn recording on during a game with **Start recording my farm**. When it is on:

- Taking an action space adds its goods and animals to your supply.
- For borders, feeding troughs, stalls, stables, farm expansions and special buildings, the app asks you to tap where you placed them on the farm shown in the app. It takes the cost from your supply. Play continues when you press **Done**.
- The special building dialog shows only the buildings you can pay for and place, with the reason for each one you cannot build.
- The farm shows which animals are on each space. The app places new animals in free room. It rearranges your animals only when that is the only way to fit them all.
- Tap a pasture or building to set which animals it holds. Animals you add come from elsewhere on your farm. Animals you take out go to free room elsewhere. **Arrange animals automatically** places every animal for the best fit.
- If some animals have no room, the app asks you to return animals before play continues.
- At breeding, the app adds each newborn your farm has room for. If there is room for only some, you choose which to keep.
- Building effects that gain animals, resources, borders, troughs or expansions create the matching step. Organic Farm adds 1 animal to each pasture that holds exactly 1 animal. Buildings with an effect you can use at any time (Cattle Market, Animal Trader, Building Firm, Assembly Hall, Carpenter) show a button on the farm panel.
- Your score updates live and is used for the final result. You can enter a different score from your score pad instead.
- **Edit farm** changes anything directly, at no cost, so the app matches the table.

Capacity rules used by the app:

| Holding | Capacity | Source |
|---|---|---|
| Pasture (a fully enclosed area; building walls count as borders) | 2 animals of one type per space | Rulebook p. 4 |
| Cottage | 1 animal | Rulebook p. 5 |
| Stall / stable | 3 / 5 animals of one type | Rulebook p. 4 |
| Special buildings | As printed on the tile | Rulebook p. 4, pp. 9–12 |
| Feeding trough in a pasture or building | Doubles the capacity; troughs in the same pasture multiply | Rulebook p. 5 |
| Feeding trough on an unenclosed space | 1 animal | Rulebook p. 5 |
| Fully used farm expansion (every space has a tile or trough, or is in a pasture) | 4 points | Rulebook p. 8 |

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

- Without farm recording, the app records only your worker placements, the goods you take from spaces and the buildings you build. Use the +/- buttons in the shared supply for anything else.
- The Rearing Station must be empty before each breeding phase. The app leaves it out when it checks room for newborns, then places animals in it again after breeding.
- The Automa places its buildings on its farm in reading order. The positions do not affect its score.
- Cattle Market converts all of the Automa's reed, following the building text literally.

## Tests

```bash
node --test tests/engine.test.js tests/farm.test.js
```

The engine tests check the bonus table, the row counts after setup and refill, random tie resolution, the Expand comparison, 300 random games, and 60 games with every special building in play.

The farm tests check pastures, building walls, trough doubling, the capacity solver, expansions added on either side, the Walls cost and refunds, returning animals that do not fit, building placement, breeding with limited room, the choice of newborns, the Pen, moving animals between holdings, Organic Farm, Carpenter moves, the Breeding Station with the Ranch, and 100 random games with the farm recorded. In the random games the test player also moves animals between holdings, and the test checks after every step that each animal is on a space that can hold it.

## Engine API for a future bot

`js/engine.js` has no DOM code. It loads in the browser as `window.ACBS` and in Node with `require('./js/engine.js')`. All game state is one plain JSON object, so a bot can clone it, simulate moves and compare results.

| Function | Purpose |
|---|---|
| `newGame(settings, rng)` | Creates a game. `settings` holds `mode`, `buildings`, `startPlayer`, `playerColor`, `autoPlay`, `recordFarm` and `scoring`. |
| `playerCanTake(s, id)` | Reports whether the player can take action space `id`. |
| `playerTakeSpace(s, id, details)` | Records the player's placement and its details. |
| `automaTurn(s, rng)` | Runs one Automa turn and returns the full decision record. |
| `playerExtraSkip(s)`, `playerPreBreeding(s, kind)` | Handle the extra-action phase and the pre-breeding buildings. |
| `resolveBreeding(s, rng)`, `nextRound(s)` | Advance the game between rounds. |
| `automaScore(s)`, `result(s, playerScore)` | Score the Automa and decide the winner. |
| `pfScore(s)`, `pfFit(s)`, `analyzeFarm(s)` | Score the recorded farm, check whether the animals fit, and list pastures and holdings. |
| `taskInfo(s)`, `taskSpots(s, task)` | Describe the open farm step and its valid spaces. Play waits while `s.pf.tasks` is not empty. |
| `pfEdge`, `pfCell`, `pfPick`, `pfDone` | Complete farm steps: place a border, tap a space, choose an option, finish the step. |
| `pfBuildable(s, id)`, `pfAbility(s, name, arg)` | Check whether the player can build a special building, and use any-time building abilities. |
| `holdingAt(s, r, c)`, `pfSetHolding(s, r, c, animals)`, `pfAutoArrange(s)` | Read and set the animals in one pasture or building, or rearrange all animals. Each space stores its animals in `cell.a`. |
| `mulberry32(seed)` | Seeded random generator for repeatable simulations. |

## Credits

The solo rules are EDP's solo rules for *Agricola: All Creatures Big and Small*, published on BoardGameGeek (thread 2474914). *Agricola: All Creatures Big and Small* is a game by Uwe Rosenberg.
