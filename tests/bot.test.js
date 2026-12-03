// Tests for the strategic bot. Run with: node --test tests/bot.test.js
const test = require('node:test');
const assert = require('node:assert');
const E = require('../js/engine.js');
const B = require('../js/bot.js');

// The farm of side `who` is valid: every animal stands on a space that can
// hold it, and no holding has more or other animals than its rule allows.
function assertFarm(s, who) {
  E.asSide(who, () => {
    const f = E.farmOf(s, who); const an = E.analyzeFarm(s);
    const placed = { sheep: 0, pig: 0, cow: 0, horse: 0 };
    f.grid.forEach((row, r) => row.forEach((cell, c) => {
      E.ANIMALS.forEach((t) => { placed[t] += (cell.a && cell.a[t]) || 0; });
      if (cell.a && Object.values(cell.a).some((n) => n > 0)) assert.ok(an.unitOf[r][c] >= 0, `${who}: animals on a space that cannot hold them`);
    }));
    E.ANIMALS.forEach((t) => assert.strictEqual(placed[t], f.animals[t], `${who}: every ${t} has a place`));
    an.units.forEach((u) => {
      const h = E.holdingAt(s, u.cells[0][0], u.cells[0][1]);
      assert.deepStrictEqual(E.unitValidTake(u, h.content), h.content, `${who}: valid content in ${u.label}`);
    });
    E.RES.forEach((k) => assert.ok(f.res[k] >= 0, `${who}: ${k} is not negative`));
    assert.ok(f.borders >= 0, `${who}: borders are not negative`);
    assert.strictEqual(f.tasks.length, 0, `${who}: no open farm step`);
  });
}

// Special buildings on a farm belong to that side, and each owned building is on its farm.
function assertBuildings(s) {
  ['player', 'automa'].forEach((who) => {
    const f = E.farmOf(s, who);
    if (!f) return;
    const onFarm = f.grid.flat().filter((c) => c.b && c.b.kind === 'special' && c.b.id !== 'cottage').map((c) => c.b.id);
    onFarm.forEach((id) => assert.strictEqual(s.buildings[id].owner, who, `${id} on the ${who} farm belongs to it`));
    E.BUILDINGS.list.forEach((b) => {
      if (s.buildings[b.id].owner === who) assert.ok(onFarm.includes(b.id), `${b.name} owned by ${who} is on its farm`);
    });
  });
  ['expansions', 'stallTiles', 'troughs'].forEach((k) => assert.ok(s.supply[k] >= 0, `supply of ${k} is not negative`));
}

// Plays a whole game. The bot is the opponent; with selfPlay the bot also
// plays the player's side.
function playGame(seed, opts) {
  opts = opts || {};
  const rng = E.mulberry32(seed);
  const s = E.newGame({ mode: opts.mode || 'advanced', startPlayer: 'random', recordFarm: true, opponent: opts.opponent || 'bot', buildings: opts.buildings }, rng);
  for (let guard = 0; guard < 400 && s.phase !== 'gameover'; guard++) {
    if (s.phase === 'work' || s.phase === 'extra') {
      const who = s.phase === 'work' ? s.turn.current : s.extraQueue[0];
      if (who === 'automa' && !s.bot) E.automaTurn(s, rng, { extra: s.phase === 'extra' });
      else B.takeTurn(s, rng, who);
    } else if (s.phase === 'breeding') {
      if (s.bot) B.breed(s, rng, ['automa', 'player']);
      else { B.useAbilities(s, 'player'); E.resolveBreeding(s, rng); B.resolveTasks(s, 'player'); }
    } else if (s.phase === 'roundEnd') {
      E.nextRound(s);
      B.resolvePending(s, 'player');
      if (s.bot) B.resolvePending(s, 'automa');
    }
    if (opts.check && !(s.pf && s.pf.tasks.length)) {
      if (s.bot) assertFarm(s, 'automa');
      assertFarm(s, 'player');
      assertBuildings(s);
    }
  }
  return s;
}

test('a new game against the bot gives the bot its own farm', () => {
  const s = E.newGame({ mode: 'basic', startPlayer: 'automa', opponent: 'bot' }, E.mulberry32(3));
  assert.ok(s.bot, 'bot farm exists');
  assert.strictEqual(s.settings.opponent, 'bot');
  assert.strictEqual(s.bot.borders, 9);
  assert.strictEqual(E.opponentScore(s), -12, 'no animals: 4 x -3');
  assert.throws(() => E.automaTurn(s, Math.random), /bot/);
});

test('the bot takes a legal action and the turn passes to the player', () => {
  const s = E.newGame({ mode: 'basic', startPlayer: 'automa', opponent: 'bot' }, E.mulberry32(4));
  const rec = B.takeTurn(s, E.mulberry32(5), 'automa');
  assert.ok(rec.slot, 'an action space was taken');
  assert.strictEqual(s.spaces[rec.slot].occupant, 'automa');
  assert.strictEqual(s.turn.current, 'player');
  assert.strictEqual(s.turn.placed.automa, 1);
  assert.ok(rec.ranking.length > 1, 'it compared several options');
  assert.strictEqual(s.lastBot, rec);
  assert.ok(s.log.some((l) => l.who === 'automa' && l.text.startsWith('Takes ')), 'logged');
  assert.strictEqual(rec.ranking[0].label, rec.label, 'the chosen option is listed first');
});

test('with wood and borders, the bot uses Fences to enclose a pasture', () => {
  const s = E.newGame({ mode: 'basic', startPlayer: 'automa', opponent: 'bot' }, E.mulberry32(6));
  s.round = 3;
  Object.assign(s.bot.res, { wood: 8, stone: 0, reed: 0 });
  s.bot.animals.sheep = 1;
  E.asSide('automa', () => { E.settleAnimals(s); E.playerTakeSpace(s, 'fences', {}); });
  B.resolveTasks(s, 'automa');
  const pastures = E.asSide('automa', () => E.analyzeFarm(s).pastures);
  const built = E.pfBordersBuilt(s.bot);
  assert.ok(pastures.length >= 1, 'a pasture was enclosed');
  assert.ok(built >= 3, 'borders were built');
  assert.strictEqual(s.bot.res.wood, 8 - built, '1 wood per border');
  assert.strictEqual(s.bot.borders, 9 - built);
  assert.strictEqual(s.turn.current, 'player', 'the turn passed on');
  assertFarm(s, 'automa');
});

test('evaluate equals the exact score when the game is over', () => {
  const s = playGame(11, { mode: 'basic' });
  assert.strictEqual(s.phase, 'gameover');
  const exact = E.asSide('automa', () => E.pfScore(s)).total;
  assert.strictEqual(E.opponentScore(s), exact);
  const fit = E.asSide('automa', () => E.pfScore(s)).fit;
  if (!fit.penned) assert.ok(Math.abs(B.evaluate(s, 'automa') - exact) < 1e-9, 'no estimates are left at the end');
  assert.ok(E.result(s, 0).text.length > 0);
});

test('the same seed gives the same game', () => {
  const a = playGame(21, { mode: 'basic' }); const b = playGame(21, { mode: 'basic' });
  assert.strictEqual(E.opponentScore(a), E.opponentScore(b));
  assert.deepStrictEqual(a.bot.grid, b.bot.grid);
});

test('6 self-play games keep both farms valid after every step', () => {
  for (let g = 0; g < 6; g++) {
    const s = playGame(100 + g, { mode: g % 3 === 0 ? 'basic' : g % 3 === 1 ? 'advanced' : 'expert', check: true });
    assert.strictEqual(s.phase, 'gameover', `game ${g} finished`);
  }
});

test('games with every special building in play finish with valid farms', () => {
  const all = E.BUILDINGS.list.filter((b) => !b.basic).map((b) => b.id);
  for (let g = 0; g < 3; g++) {
    const s = playGame(300 + g, { mode: 'expert', buildings: all, check: true });
    assert.strictEqual(s.phase, 'gameover');
  }
});

test("the bot scores well against the Automa from EDP's solo rules (strength check)", () => {
  const scores = [];
  for (let g = 0; g < 8; g++) {
    const s = playGame(500 + g, { opponent: 'edps' });
    scores.push(E.pfScore(s).total);
  }
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  assert.ok(avg >= 40, `average ${avg.toFixed(1)} should be 40 or more`);
});
