// Tests for the optional player farm record. Run with: node --test tests/farm.test.js
const test = require('node:test');
const assert = require('node:assert');
const E = require('../js/engine.js');

function game(extra) {
  const s = E.newGame(Object.assign({ mode: 'basic', startPlayer: 'player', recordFarm: true }, extra || {}), E.mulberry32(1));
  return s;
}
const unitAt = (s, r, c) => {
  const an = E.analyzeFarm(s);
  return an.units[an.unitOf[r][c]];
};

test('a pasture closed by 5 borders and the Cottage wall holds 4 animals', () => {
  const s = game(); const pf = s.pf;
  // Cells (1,0) and (1,1); the Cottage is at (2,0).
  pf.h[1][0] = pf.h[1][1] = true; pf.v[1][0] = pf.v[1][2] = true; pf.h[2][1] = true;
  const u = unitAt(s, 1, 0);
  assert.strictEqual(u.kind, 'pasture');
  assert.strictEqual(u.caps[0], 4);
  assert.deepStrictEqual(E.analyzeFarm(s).pastures[0].cells.length, 2);
  pf.h[2][1] = false;
  assert.strictEqual(E.analyzeFarm(s).pastures.length, 0, 'an open edge means no pasture');
});

test('feeding troughs double capacity', () => {
  const s = game(); const pf = s.pf;
  pf.h[1][0] = pf.h[1][1] = true; pf.v[1][0] = pf.v[1][2] = true; pf.h[2][1] = true;
  pf.grid[1][0].t = true; pf.grid[1][1].t = true;
  assert.strictEqual(unitAt(s, 1, 0).caps[0], 16);
  pf.grid[2][0].t = true;
  assert.strictEqual(unitAt(s, 2, 0).caps[0], 2, 'Cottage with a trough holds 2');
  pf.grid[0][1].t = true;
  assert.strictEqual(unitAt(s, 0, 1).caps[0], 1, 'an unenclosed trough holds 1');
  pf.grid[0][0].b = { kind: 'stall' }; pf.grid[0][0].t = true;
  assert.strictEqual(unitAt(s, 0, 0).caps[0], 6, 'a stall with a trough holds 6');
});

test('a stall splits a pasture and its walls act as borders', () => {
  const s = game(); const pf = s.pf;
  // Enclose the top row: cells (0,0) and (0,1).
  pf.h[0][0] = pf.h[0][1] = true; pf.v[0][0] = pf.v[0][2] = true; pf.h[1][0] = pf.h[1][1] = true;
  assert.strictEqual(unitAt(s, 0, 0).caps[0], 4);
  pf.grid[0][1].b = { kind: 'stall' };
  assert.strictEqual(unitAt(s, 0, 0).caps[0], 2);
  assert.strictEqual(unitAt(s, 0, 1).caps[0], 3);
});

test('capacity check respects one type per holding', () => {
  const units = [{ mode: 'one', caps: [3, 3, 3, 3] }, { mode: 'one', caps: [4, 4, 4, 4] }];
  assert.strictEqual(E.maxHoused(units, [3, 4, 0, 0]), 7);
  assert.strictEqual(E.maxHoused(units, [5, 3, 0, 0]), 7);
  assert.strictEqual(E.maxHoused(units, [1, 1, 1, 0]), 2);
  const each = [{ mode: 'each', caps: [1, 1, 1, 1] }];
  assert.strictEqual(E.maxHoused(each, [2, 1, 1, 1]), 4);
  const hay = [{ mode: 'hayrick', caps: [5, 5, 5, 5], big: 5, small: 3 }];
  assert.strictEqual(E.maxHoused(hay, [3, 3, 0, 0]), 6);
  assert.strictEqual(E.maxHoused(hay, [5, 0, 0, 0]), 5);
});

test('adding an expansion on the left keeps borders on their edges', () => {
  const s = game(); const pf = s.pf;
  pf.v[1][0] = true; pf.h[0][0] = true;
  E.pfEditExpansion(s, 'left', true);
  assert.deepStrictEqual(pf.cols, ['exp', 'base', 'base']);
  assert.strictEqual(pf.v[1][1], true);
  assert.strictEqual(pf.v[1][0], false);
  assert.strictEqual(pf.h[0][1], true);
  assert.strictEqual(pf.grid[2][1].b.id, 'cottage');
});

test('a fully used expansion scores 4 points', () => {
  const s = game(); const pf = s.pf;
  E.pfEditExpansion(s, 'right', true);
  assert.strictEqual(E.pfScore(s).expansions, 0);
  [0, 1, 2].forEach((r) => { pf.grid[r][2].t = true; });
  const sc = E.pfScore(s);
  assert.strictEqual(sc.expansionsUsed, 1);
  assert.strictEqual(sc.expansions, 4);
});

test('Walls task: first 2 borders free, then 2 stone each, with refunds', () => {
  const s = game();
  s.pf.res.stone = 3;
  E.playerTakeSpace(s, 'walls', {});
  assert.strictEqual(s.pf.tasks[0].kind, 'borders');
  E.pfEdge(s, 'h', 0, 0); E.pfEdge(s, 'h', 0, 1);
  assert.strictEqual(s.pf.res.stone, 3);
  E.pfEdge(s, 'v', 0, 0);
  assert.strictEqual(s.pf.res.stone, 1);
  assert.throws(() => E.pfEdge(s, 'v', 0, 2), /cannot pay/);
  E.pfEdge(s, 'h', 0, 0); // remove one: the paid border becomes free
  assert.strictEqual(s.pf.res.stone, 3);
  assert.strictEqual(s.turn.current, 'player', 'turn waits for the task');
  assert.strictEqual(E.playerCanTake(s, 'wood3'), false);
  E.pfDone(s);
  assert.strictEqual(s.turn.current, 'automa');
  assert.strictEqual(s.pf.borders, 7);
});

test('taking animals beyond capacity requires returning some', () => {
  const s = game();
  s.spaces.reedSheep.goods = { reed: 1, sheep: 3 };
  E.playerTakeSpace(s, 'reedSheep', {});
  assert.strictEqual(s.pf.animals.sheep, 3);
  assert.strictEqual(s.pf.tasks[0].kind, 'release');
  assert.throws(() => E.pfDone(s));
  E.pfAnimal(s, 'sheep', -2);
  E.pfDone(s);
  assert.strictEqual(s.turn.current, 'automa');
});

test('special building: pay, place, and on-build gain', () => {
  const s = game({ mode: 'advanced', buildings: ['cowStall', 'stud', 'dogHouse', 'manor'] });
  s.pf.res.wood = 4; s.pf.res.reed = 1;
  E.playerTakeSpace(s, 'special1', { building: 'cowStall' });
  assert.strictEqual(s.pf.res.wood, 0);
  assert.strictEqual(s.pf.animals.cow, 1);
  assert.strictEqual(s.pf.tasks[0].kind, 'building');
  assert.throws(() => E.pfCell(s, 2, 0), /cannot go/);
  E.pfCell(s, 0, 0);
  assert.strictEqual(s.pf.grid[0][0].b.id, 'cowStall');
  assert.strictEqual(s.turn.current, 'automa');
  assert.strictEqual(E.pfBuildable(s, 'stud').ok, false);
});

test('breeding adds newborns only when there is room', () => {
  const s = game(); const pf = s.pf;
  pf.animals.sheep = 1;
  pf.grid[0][0].b = { kind: 'stall' };
  pf.animals.pig = 2;
  // Room: Cottage 1 (sheep) + stall 3 (pigs).
  s.phase = 'breeding';
  E.resolveBreeding(s, E.mulberry32(3));
  assert.strictEqual(pf.animals.pig, 3);
  pf.animals.pig = 3; s.phase = 'breeding';
  E.resolveBreeding(s, E.mulberry32(3));
  assert.strictEqual(pf.animals.pig, 3, 'no room for a 4th pig');
});

test('Pen animals do not score', () => {
  const s = game({ mode: 'advanced', buildings: ['pen', 'stud', 'dogHouse', 'manor'] });
  const pf = s.pf;
  s.buildings.pen.owner = 'player';
  pf.grid[0][0].b = { kind: 'special', id: 'pen' };
  pf.animals.sheep = 5;
  const sc = E.pfScore(s);
  assert.ok(sc.fit.fits);
  assert.deepStrictEqual(sc.fit.penned, { type: 'sheep', n: 4 });
  assert.strictEqual(sc.perType.sheep.scored, 1);
});

// A random player that resolves every farm task.
function resolveTasks(s, rng) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  for (let guard = 0; s.pf.tasks.length && guard < 200; guard++) {
    const t = s.pf.tasks[0];
    const info = E.taskInfo(s);
    const tryDo = (fn) => { try { fn(); return true; } catch (e) { return false; } };
    if (t.kind === 'borders') {
      const edges = [];
      const W = s.pf.grid[0].length;
      for (let r = 0; r < 4; r++) for (let c = 0; c < W; c++) edges.push(['h', r, c]);
      for (let r = 0; r < 3; r++) for (let c = 0; c <= W; c++) edges.push(['v', r, c]);
      const n = Math.floor(rng() * 4);
      for (let i = 0; i < n; i++) { const e = pick(edges); if (!t.placed.some((p) => p.kind === e[0] && p.r === e[1] && p.c === e[2])) tryDo(() => E.pfEdge(s, ...e)); }
      E.pfDone(s);
    } else if (['troughs', 'stall', 'stables', 'building'].includes(t.kind)) {
      const spots = E.taskSpots(s, t);
      const n = t.kind === 'building' ? 1 : Math.floor(rng() * 3);
      for (let i = 0; i < n && spots.length; i++) { const p = pick(spots); if (!t.placed.some((x) => x.r === p.r && x.c === p.c)) tryDo(() => E.pfCell(s, p.r, p.c)); }
      if (s.pf.tasks[0] === t) E.pfDone(s);
    } else if (info.options.length && (t.kind !== 'stables')) {
      E.pfPick(s, pick(info.options).value);
    } else if (t.kind === 'release') {
      const have = E.ANIMALS.filter((x) => s.pf.animals[x] > 0);
      E.pfAnimal(s, pick(have), -1);
      if (E.pfFit(s).fits) E.pfDone(s);
    } else E.pfDone(s);
  }
  assert.strictEqual(s.pf.tasks.length, 0, 'tasks resolved');
}

function playRecorded(seed) {
  const rng = E.mulberry32(seed);
  const s = E.newGame({ mode: 'expert', startPlayer: 'random', recordFarm: true }, rng);
  let guard = 0;
  while (s.phase !== 'gameover' && guard++ < 800) {
    resolveTasks(s, rng);
    if (s.phase === 'work' || s.phase === 'extra') {
      const who = s.phase === 'work' ? s.turn.current : s.extraQueue[0];
      if (who === 'automa') E.automaTurn(s, rng, { extra: s.phase === 'extra' });
      else {
        const ids = E.SPACES.map((x) => x.id).filter((id) => E.playerCanTake(s, id));
        const id = ids[Math.floor(rng() * ids.length)];
        const details = {};
        if (id.startsWith('special')) {
          const ok = E.BUILDINGS.list.map((b) => b.id).filter((b) => E.pfBuildable(s, b).ok);
          if (ok.length) details.building = ok[Math.floor(rng() * ok.length)];
        }
        E.playerTakeSpace(s, id, details);
      }
    } else if (s.phase === 'breeding') {
      ['stall', 'trough', 'trade'].forEach((w) => { try { E.playerPreBreeding(s, w); resolveTasks(s, rng); } catch (e) { /* not owned */ } });
      E.resolveBreeding(s, rng);
    } else if (s.phase === 'roundEnd') E.nextRound(s);
    const pf = s.pf;
    for (const k of E.RES) assert.ok(pf.res[k] >= 0, `negative ${k}`);
    for (const k of E.ANIMALS) assert.ok(pf.animals[k] >= 0, `negative ${k}`);
    assert.ok(pf.borders >= 0, 'negative borders');
    assert.strictEqual(pf.borders + E.pfBordersBuilt(pf) >= 9, true);
    assert.ok(s.supply.troughs >= 0 && s.supply.stallTiles >= 0 && s.supply.expansions >= 0, 'negative supply');
    if (!pf.tasks.length) assert.ok(E.pfFit(s).fits, 'animals fit when no task is open');
  }
  resolveTasks(s, rng);
  assert.strictEqual(s.phase, 'gameover');
  return s;
}

test('100 random games with the farm recorded finish without errors', () => {
  const totals = [];
  for (let seed = 1; seed <= 100; seed++) totals.push(E.pfScore(playRecorded(seed)).total);
  assert.ok(totals.every((x) => Number.isFinite(x)));
});
