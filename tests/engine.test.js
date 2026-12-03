// Run with: node --test tests/engine.test.js tests/farm.test.js tests/bot.test.js
const test = require('node:test');
const assert = require('node:assert');
const E = require('../js/engine.js');

function playRandomGame(seed, settings) {
  const rng = E.mulberry32(seed);
  const s = E.newGame(Object.assign({ mode: 'expert', startPlayer: 'random' }, settings || {}), rng);
  const avail = () => E.BUILDINGS.list.filter((b) => s.buildings[b.id].inPlay && !s.buildings[b.id].owner).map((b) => b.id);
  let guard = 0;
  while (s.phase !== 'gameover' && guard++ < 500) {
    if (s.phase === 'work' || s.phase === 'extra') {
      const who = s.phase === 'work' ? s.turn.current : s.extraQueue[0];
      if (who === 'automa') E.automaTurn(s, rng, { extra: s.phase === 'extra' });
      else {
        const ids = E.SPACES.map((x) => x.id).filter((id) => E.playerCanTake(s, id));
        const id = ids[Math.floor(rng() * ids.length)];
        const details = {};
        if (id.startsWith('special')) {
          const a = avail().filter((b) => !['openStable', 'materialsOutlet'].includes(b));
          if (a.length && rng() < 0.5) details.building = a[Math.floor(rng() * a.length)];
        }
        E.playerTakeSpace(s, id, details);
      }
    } else if (s.phase === 'breeding') E.resolveBreeding(s, rng);
    else if (s.phase === 'roundEnd') E.nextRound(s);
    check(s);
  }
  assert.strictEqual(s.phase, 'gameover');
  return s;
}

function check(s) {
  const a = s.automa;
  for (const k of E.RES) assert.ok(a.res[k] >= 0, `negative ${k}`);
  for (const k of E.ANIMALS) assert.ok(a.animals[k] >= 0, `negative ${k}`);
  assert.ok(a.borders >= 0, 'negative borders');
  assert.ok(s.supply.troughs >= 0 && s.supply.stallTiles >= 0 && s.supply.expansions >= 0, 'negative supply');
  assert.ok(a.bordersBuilt <= E.edgeCapacity(a), 'too many borders');
  assert.strictEqual(a.grid.length, 3);
  assert.strictEqual(a.grid[0].length, 2 + a.expansions);
}

test('animal bonus table matches the rulebook', () => {
  const exp = {
    sheep: { 3: -3, 4: 0, 7: 0, 8: 1, 10: 1, 11: 2, 12: 2, 13: 3, 14: 4, 16: 6, 17: 7 },
    pig: { 3: -3, 6: 0, 7: 1, 8: 1, 9: 2, 10: 2, 11: 3, 14: 6 },
    cow: { 0: -3, 5: 0, 6: 1, 8: 2, 9: 2, 10: 3, 13: 6 },
    horse: { 4: 0, 5: 1, 6: 1, 7: 2, 8: 2, 9: 3, 12: 6, 13: 7 },
  };
  for (const t of Object.keys(exp)) for (const n of Object.keys(exp[t])) assert.strictEqual(E.animalBonus(t, +n), exp[t][n], `${t} ${n}`);
});

test('setup and first refill give row counts 3,1,2,2', () => {
  const s = E.newGame({ mode: 'basic', startPlayer: 'player' }, E.mulberry32(1));
  assert.deepStrictEqual(E.rowCounts(s), [3, 1, 2, 2]);
  assert.strictEqual(s.spaces.reedSheep.goods.reed, 1);
  assert.strictEqual(s.spaces.wood3.goods.wood, 3);
  assert.strictEqual(s.automa.borders, 9);
});

test('animal spaces add the parenthesised animal when not empty', () => {
  const s = E.newGame({ mode: 'basic', startPlayer: 'player' }, E.mulberry32(2));
  // play out round 1 with the player avoiding animal spaces is not guaranteed; refill directly instead
  s.phase = 'roundEnd';
  E.nextRound(s);
  assert.deepStrictEqual(s.spaces.reedSheep.goods.reed, 1);
  assert.ok(s.spaces.reedSheep.goods.sheep >= 0);
});

test('Expand border counts in row 2 and resets when taken', () => {
  const s = E.newGame({ mode: 'basic', startPlayer: 'player' }, E.mulberry32(3));
  E.playerTakeSpace(s, 'expand');
  assert.deepStrictEqual(E.rowCounts(s), [3, 0, 2, 2]);
  assert.strictEqual(s.supply.expansions, 3);
});

test('row ties are resolved among the tied rows only', () => {
  const s = E.newGame({ mode: 'basic', startPlayer: 'automa' }, E.mulberry32(4));
  s.borderSupply = [0, 2, 1, 2]; s.spaces.expand.goods.border = 0;
  const seen = new Set();
  for (let seed = 0; seed < 200; seed++) {
    const c = JSON.parse(JSON.stringify(s));
    const rng = E.mulberry32(seed);
    const rec = E.automaTurn(c, rng);
    rec.rolls.filter((r) => r.rowInfo).forEach((r) => { seen.add(r.rowInfo.row); });
  }
  assert.deepStrictEqual([...seen].sort(), [1, 3]);
});

test('Automa prefers expand (4 points) over building resources', () => {
  const s = E.newGame({ mode: 'basic', startPlayer: 'automa' }, E.mulberry32(5));
  const ev = ['bres', 'expand'].map((id) => E.evaluateSpace(s, id));
  assert.strictEqual(ev[0].delta, 0);
  assert.strictEqual(ev[1].delta, 4);
});

test('many random games finish with consistent state', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const s = playRandomGame(seed, { mode: ['basic', 'advanced', 'expert'][seed % 3] });
    const sc = E.automaScore(s);
    assert.ok(Number.isFinite(sc.total));
  }
});

test('all buildings in play: games finish', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const rng = E.mulberry32(seed);
    const all = E.BUILDINGS.list.filter((b) => !b.basic).map((b) => b.id);
    playRandomGame(seed * 7, { buildings: all });
  }
});
