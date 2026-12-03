# ACBS Solo Companion for EDP's Solo Rules

A browser companion for solo play of *Agricola: All Creatures Big and Small*. You choose one of two opponents:

- **Automa ([EDP's solo rules](https://boardgamegeek.com/thread/2474914/solo-edps-solo-rules-for-agricola-all-creatures-bi))**: the Automa rolls a D12 to choose its actions and scores by EDP's solo rules. The rules are described in the BoardGameGeek forum thread linked here.
- **Strategic bot**: a computer player that uses the full player rules on its own farm and scores like a player.

The app can also record your own farm and calculate your score.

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
- The building market shows each cost as resource icons. Buildings you cannot pay for yet are dimmed and marked **Cannot afford yet**.
- The farm shows which animals are on each space. The app places new animals in free room. It rearranges your animals only when that is the only way to fit them all.
- Tap a pasture or building to set which animals it holds. Animals you add come from elsewhere on your farm. Animals you take out go to free room elsewhere. **Arrange animals automatically** places every animal for the best fit.
- If some animals have no room, the app asks you to return animals before play continues.
- At breeding, the app adds each newborn your farm has room for. If there is room for only some, you choose which to keep.
- Building effects that gain animals, resources, borders, troughs or expansions create the matching step. Organic Farm adds 1 animal to each pasture that holds exactly 1 animal. Buildings with an effect you can use at any time (Cattle Market, Animal Trader, Building Firm, Assembly Hall, Carpenter) show a button on the farm panel.
- When the game ends, a note asks you to review where your animals are placed before you press **Final scoring**. Animals in the Pen do not score.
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

## Playing against the strategic bot

Choose **Strategic bot** at setup. The bot uses the same rules as the player:

- It pays for borders, troughs, stalls, stables and special buildings, and places them on real spaces of its own farm.
- It must house its animals. Animals without room go back to the supply.
- It breeds only when it has room for the newborns, and it uses its building effects (for example Farm Well, Home Workshop, Joinery, Trading Station, Stone Carver and Breeding Station).
- It scores like a player: animals, animal bonus, buildings and 4 points per fully used expansion.

On the bot's turn, press **Bot's turn** (or R), or turn on auto-play. The log and the **Bot decision** panel say what it took and what it built, and the bot's farm highlights the new borders, troughs and buildings. Copy these to the physical board if you keep one in sync.

### How the bot decides

1. It lists every action space it can use. For the Special Building space it lists each building and payment option it can afford.
2. For each option it simulates the whole action on a copy of the game. It chooses where to place borders (by testing rectangles of farm spaces), troughs, stalls, stables and buildings, and which animal, resource or newborn to take.
3. It rates each result. The rating is its score after the action, plus estimates for future value:
   - animals that can still breed in the remaining breeding phases, as far as its farm has room for them;
   - free room for more animals;
   - building resources and unused borders;
   - farm expansions that are not fully used yet.

   These estimates shrink during the last two rounds and reach zero at the end of the game, so the final decisions use the exact score.
4. It also tries the 5 best options together with a second action in the same round. This lets it see pairs such as taking wood and then building fences.
5. It takes the option with the highest rating. It breaks ties at random.

Measured strength:

| Test | Bot average | Opponent average | Bot wins | Source |
|---|---|---|---|---|
| Bot plays the player's side against the Automa from EDP's solo rules, Advanced mode | 49.9 | 52.1 (Automa) | 38 of 96 | Self-play run with seeds 5000–5095 |

The weights of the rating were tuned with self-play games against the Automa from EDP's solo rules. They are in `W8` at the top of `js/bot.js`.

Limits of the bot:

- It does not use the Assembly Hall or the Carpenter.
- It does not plan around the player's next moves.
- It looks ahead only within the current round.

## How to run it

Open `index.html` in a browser. No build step or server is needed. The app also works on GitHub Pages.

## How to play a turn

1. On your turn, tap the action space you took on the physical board. A dialog asks for details where the space needs them, such as which building you built.
2. On the Automa's turn, press **Roll D12** (or the R key). The app shows the roll, the rows it checked and the space it took. Carry out the change on the physical board if you are keeping one in sync.
3. Between rounds, press the buttons for breeding and the next round.

## Difficulty settings

| Mode | Special buildings in play | Source |
|---|---|---|
| Basic | 0 | EDP's solo rules, setup |
| Advanced | 4, drawn at random | EDP's solo rules, setup |
| Expert | 8, drawn at random | EDP's solo rules, setup |

You can also pick the buildings by hand. The setup screen lets you change the Automa's points per expansion, trough and border, and add points for unused resources and borders.

## Corrections to the earlier helper

The earlier version of `index.html` was a dice helper. Checking it against the text of EDP's solo rules found these differences. The new app fixes them.

| Issue in the earlier helper | Behavior in this app | Source |
|---|---|---|
| Next Round did not add a border to row 2 for the Expand space, and taking Expand did not reset row 2. | Each refill adds one border to Expand. Row 2's count includes it. Taking Expand clears it. | EDP's solo rules, "Setup" and "Course of play" |
| Tied rows were resolved by choosing the higher-scoring row. | Tied rows are resolved at random. | EDP's solo rules, "Automa actions" |
| With a tie for the top row, rolls of 11 and 12 used the next-lower row. | Rolls of 11 and 12 use the other tied row as the secondary row. | EDP's solo rules, "Automa actions" |
| The helper did not track occupied spaces or compare the two spaces of a pair. | The app tracks occupancy, rerolls when both spaces are unavailable, and otherwise takes the option worth more points now. | EDP's solo rules, "Automa actions" |

## Simplifications

- Without farm recording, the app records only your worker placements, the goods you take from spaces and the buildings you build. Use the +/- buttons in the shared supply for anything else.
- The Rearing Station must be empty before each breeding phase. The app leaves it out when it checks room for newborns, then places animals in it again after breeding.
- The Automa places its buildings on its farm in reading order. The positions do not affect its score.
- Cattle Market converts all of the Automa's reed, following the building text literally.

## Tests

```bash
node --test tests/engine.test.js tests/farm.test.js tests/bot.test.js
```

The engine tests check the bonus table, the row counts after setup and refill, random tie resolution, the Expand comparison, 300 random games, and 60 games with every special building in play.

The farm tests check pastures, building walls, trough doubling, the capacity solver, expansions added on either side, the Walls cost and refunds, returning animals that do not fit, building placement, breeding with limited room, the choice of newborns, the Pen, moving animals between holdings, Organic Farm, Carpenter moves, the Breeding Station with the Ranch, and 100 random games with the farm recorded. In the random games the test player also moves animals between holdings, and the test checks after every step that each animal is on a space that can hold it.

The bot tests check a new game against the bot, a single bot turn, fencing a pasture, that the rating equals the exact score at game end, repeatable games from the same seed, and self-play games in all three modes (including one with every special building). After every step of the self-play games they check that both farms are valid and that building ownership matches the farms. A strength check requires an average of at least 40 points against the Automa from EDP's solo rules.

## Engine and bot API

`js/engine.js` has the rules and no DOM code. It loads in the browser as `window.ACBS` and in Node with `require('./js/engine.js')`. All game state is one plain JSON object, so a bot can clone it, simulate moves and compare results.

The farm rules run for one side at a time. The player's farm is `s.pf`. The bot's farm is `s.bot`, which exists when `settings.opponent` is `'bot'`. In both modes the opponent's id in the state is `'automa'`. The farm functions below act on the player's farm by default. To act on the bot's farm, call them inside `asSide('automa', fn)`.

`js/bot.js` has the bot's decisions. It loads as `window.ACBS_BOT` and with `require('./js/bot.js')`.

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
| `asSide(who, fn)`, `farmOf(s, who)`, `opponentScore(s)` | Run farm functions for the player (`'player'`) or the bot (`'automa'`), get a side's farm, and get the opponent's score in either mode. |
| `mulberry32(seed)` | Seeded random generator for repeatable simulations. |

| Bot function (`js/bot.js`) | Purpose |
|---|---|
| `takeTurn(s, rng, who)` | Plays one turn or Steward's Office action for side `who` (`'automa'` by default). Returns the decision record, which is also stored in `s.lastBot`. |
| `breed(s, rng, sides)` | Runs the bot's before-breeding buildings, the breeding phase and the bot's breeding choices. |
| `resolvePending(s, who)` | Completes open farm steps of the bot, such as Farm Well at the start of a round. |
| `evaluate(s, who)` | The bot's rating of a position, in points. |

## Credits

The solo rules are EDP's solo rules for *Agricola: All Creatures Big and Small*, published on BoardGameGeek: [EDP's solo rules](https://boardgamegeek.com/thread/2474914/solo-edps-solo-rules-for-agricola-all-creatures-bi). *Agricola: All Creatures Big and Small* is a game by Uwe Rosenberg.
