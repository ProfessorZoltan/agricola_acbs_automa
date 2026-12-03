/*
 * Strategic bot for Agricola: All Creatures Big and Small.
 *
 * The bot plays by the full player rules on its own farm (s.bot): it pays
 * for what it builds, places borders, troughs and buildings on real farm
 * spaces, must house its animals, and scores like a player. The rules come
 * from engine.js; this file only makes decisions.
 *
 * Method: for every action space (and every special building and payment
 * option) the bot simulates the whole action on a copy of the game,
 * including where it would place each border, trough and building, and
 * scores the resulting position with evaluate(). It takes the action with
 * the highest value. evaluate() is the current score plus estimates of
 * future value: animals expected from the remaining breeding phases (only
 * as far as the farm has room), spare room, building resources, unused
 * borders and partly used farm expansions. The estimates shrink to zero as
 * the game ends, so the last decisions use the exact score.
 *
 * The same functions can play the player's side (who = 'player'), which the
 * tests use for self-play.
 */
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const E = isNode ? require('./engine.js') : root.ACBS;
  const api = factory(E);
  if (isNode) module.exports = api; else root.ACBS_BOT = api;
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  const { ANIMALS, RES, ROUNDS, WORKERS } = E;
  const BLD = E.BUILDINGS;
  const EPS = 1e-6;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const width = (f) => f.grid[0].length;

  // Weights of the evaluation. Values are points per item while many
  // actions remain; they fall to 0 as the game ends.
  const W8 = Object.assign({
    wood: 0.2, stone: 0.4, reed: 0.5, // building resources (first resCap of each; half value beyond)
    border: 0.2, // unused border, or a placed border that encloses nothing yet
    spare: 0.8, // empty animal room beyond the expected animals (up to spareCap)
    growth: 0.35, // expected newborns with no room yet (share of their points)
    expansion: 4, // farm expansion points
    startToken: 0.3,
    spareCap: 8, // most empty room that counts
    resCap: 8, // resources of one kind at full value
    horizon: 6, // future values are full while at least this many actions remain
    lookahead: 5, // the best first actions also tried with a second action this round
  }, typeof process !== 'undefined' && process.env && process.env.BOT_W ? JSON.parse(process.env.BOT_W) : {});

  // ------------------------------------------------------------------
  // Copies of the game for simulation
  // ------------------------------------------------------------------
  function clone(s) {
    const keep = { log: s.log, lastAutoma: s.lastAutoma, lastBot: s.lastBot };
    s.log = []; s.lastAutoma = null; s.lastBot = null;
    const c = JSON.parse(JSON.stringify(s));
    Object.assign(s, keep);
    return c;
  }
  // Run fn on a copy as side `who`. Returns the copy, or null if a rule refused it.
  function trial(s, who, fn) {
    const c = clone(s);
    try { E.asSide(who, () => fn(c)); } catch (e) { return null; }
    return c;
  }
  const farm = (s, who) => E.farmOf(s, who);
  const side = (who, fn) => E.asSide(who, fn);

  // ------------------------------------------------------------------
  // Evaluation
  // ------------------------------------------------------------------
  // Actions and breeding phases this side still has after the current moment.
  function timeLeft(s, who) {
    if (s.phase === 'gameover') return { actions: 0, breeds: 0 };
    const per = WORKERS + (E.owns(s, who, 'stewardsOffice') ? 1 : 0);
    const later = per * (ROUNDS - s.round);
    let actions = later;
    if (s.phase === 'work') actions += (WORKERS - s.turn.placed[who]) + (per - WORKERS);
    else if (s.phase === 'extra') actions += s.extraQueue.includes(who) ? 1 : 0;
    let breeds = s.phase === 'roundEnd' ? ROUNDS - s.round : ROUNDS - s.round + 1;
    if (breeds > 0 && E.owns(s, who, 'breedingStation')) breeds++;
    return { actions, breeds };
  }

  const animalPoints = (t, n) => n + E.animalBonus(t, n);

  // Best animal points the holdings can give for up to `want` animals of
  // each type. pointsFn(type, n) gives the points of n animals.
  function bestHousing(units, want, pointsFn) {
    const pts = pointsFn || animalPoints;
    const us = units.slice().sort((a, b) => Math.max(...b.caps) - Math.max(...a.caps));
    const memo = new Map();
    const leaf = (d) => sum(ANIMALS.map((t, i) => pts(t, want[i] - d[i])));
    const options = (u, d) => {
      const out = [];
      if (u.mode === 'each') {
        const take = d.map((x, i) => Math.min(x, u.caps[i]));
        if (sum(take)) out.push(take);
        return out;
      }
      for (let i = 0; i < 4; i++) {
        if (!d[i] || !u.caps[i]) continue;
        const take = [0, 0, 0, 0]; take[i] = Math.min(d[i], u.mode === 'hayrick' ? u.big : u.caps[i]); out.push(take);
      }
      if (u.mode === 'hayrick') {
        for (let a = 0; a < 4; a++) {
          for (let b = a + 1; b < 4; b++) {
            if (!d[a] || !d[b]) continue;
            const take = [0, 0, 0, 0]; take[a] = Math.min(d[a], u.small); take[b] = Math.min(d[b], u.small); out.push(take);
          }
        }
      }
      return out;
    };
    const f = (i, d) => {
      if (i === us.length || !(d[0] + d[1] + d[2] + d[3])) return { v: leaf(d), housed: sum(want) - sum(d) };
      const key = i + ':' + d.join(',');
      if (memo.has(key)) return memo.get(key);
      let best = null;
      for (const take of options(us[i], d)) {
        const r = f(i + 1, d.map((x, k) => x - take[k]));
        if (!best || r.v > best.v || (r.v === best.v && r.housed > best.housed)) best = r;
      }
      if (!best) best = f(i + 1, d);
      memo.set(key, best);
      return best;
    };
    return f(0, want.slice());
  }

  // Value of the position for side `who`, in points. With the game over it
  // equals the exact score (apart from animals in the Pen).
  function evaluate(s, who) {
    return side(who, () => {
      const f = farm(s, who);
      const sc = E.pfScore(s);
      const an = sc.an;
      const tl = timeLeft(s, who);
      const frac = Math.min(1, tl.actions / W8.horizon);
      const min = E.owns(s, who, 'fertilityCenter') ? 1 : 2;
      const want = ANIMALS.map((t) => f.animals[t] + (f.animals[t] >= min ? tl.breeds : 0));
      const units = an.units.filter((u) => !u.noScore && u.caps.some((x) => x > 0));
      const h = bestHousing(units, want);
      const uncapped = sum(ANIMALS.map((t, i) => animalPoints(t, want[i])));
      let v = sc.buildings + sc.expansions + h.v;
      v += W8.growth * frac * Math.max(0, uncapped - h.v);
      const room = sum(units.map((u) => (u.mode === 'each' ? sum(u.caps) : Math.max(...u.caps))));
      v += W8.spare * frac * Math.min(W8.spareCap, Math.max(0, room - h.housed));
      RES.forEach((k) => { const n = f.res[k]; v += W8[k] * frac * (Math.min(n, W8.resCap) + 0.5 * Math.max(0, n - W8.resCap)); });
      v += W8.border * frac * (f.borders + 0.8 * loneBorders(f, an));
      f.cols.forEach((kind, c) => {
        if (kind !== 'exp') return;
        const used = [0, 1, 2].filter((r) => an.used[r][c]).length;
        if (used < 3) v += W8.expansion * frac * (0.25 + 0.5 * used / 3);
      });
      if (s.startToken === who && s.round < ROUNDS) v += W8.startToken;
      return v;
    });
  }

  // Placed borders that do not touch any pasture yet.
  function loneBorders(f, an) {
    const inP = (r, c) => r >= 0 && r < 3 && c >= 0 && c < an.W && an.pastureOf[r][c] >= 0;
    let n = 0;
    f.h.forEach((row, r) => row.forEach((on, c) => { if (on && !inP(r - 1, c) && !inP(r, c)) n++; }));
    f.v.forEach((row, r) => row.forEach((on, c) => { if (on && !inP(r, c - 1) && !inP(r, c)) n++; }));
    return n;
  }

  // ------------------------------------------------------------------
  // Farm steps (tasks)
  // ------------------------------------------------------------------
  // Pick the best of several ways to continue. Each option is a function
  // applied to a copy; returns { fn, v } or null.
  function bestOf(s, who, fns) {
    let best = null;
    fns.forEach((fn) => {
      const c = trial(s, who, fn);
      if (!c) return;
      const v = evaluate(c, who);
      if (!best || v > best.v + EPS) best = { fn, v };
    });
    return best;
  }
  const apply = (s, who, fn) => side(who, () => fn(s));

  // Border sets that close every open edge around a rectangle of spaces.
  function rectEdgeSets(f, budget) {
    const W = width(f); const seen = new Set(); const out = [];
    const open = (k, r, c) => !E.edgeClosed(f, k, r, c);
    for (let r1 = 0; r1 < 3; r1++) {
      for (let r2 = r1; r2 < 3; r2++) {
        for (let c1 = 0; c1 < W; c1++) {
          for (let c2 = c1; c2 < W; c2++) {
            let free = false;
            for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (!f.grid[r][c].b) free = true;
            if (!free) continue;
            const edges = [];
            for (let c = c1; c <= c2; c++) {
              if (open('h', r1, c)) edges.push(['h', r1, c]);
              if (open('h', r2 + 1, c)) edges.push(['h', r2 + 1, c]);
            }
            for (let r = r1; r <= r2; r++) {
              if (open('v', r, c1)) edges.push(['v', r, c1]);
              if (open('v', r, c2 + 1)) edges.push(['v', r, c2 + 1]);
            }
            if (!edges.length || edges.length > budget) continue;
            const key = edges.map((e) => e.join(',')).sort().join(';');
            if (seen.has(key)) continue;
            seen.add(key); out.push(edges);
          }
        }
      }
    }
    return out;
  }

  function borderBudget(s, f, t) {
    const placed = t.placed.length;
    const maxLeft = t.max != null ? t.max - placed : Infinity;
    const freeLeft = Math.max(0, t.free - placed);
    let paid = 0;
    if (t.cost) {
      paid = Infinity;
      Object.keys(t.cost).forEach((k) => { if (t.cost[k] > 0) paid = Math.min(paid, Math.floor((f.res[k] || 0) / t.cost[k])); });
    }
    return Math.max(0, Math.min(f.borders, maxLeft, freeLeft + paid));
  }

  function planBorders(s, who) {
    const f = farm(s, who); const t = f.tasks[0];
    for (let iter = 0; iter < 12; iter++) {
      const budget = borderBudget(s, f, t);
      if (budget <= 0) break;
      const base = evaluate(s, who);
      const sets = rectEdgeSets(f, budget);
      const best = bestOf(s, who, sets.map((edges) => (c) => edges.forEach(([k, r, cc]) => E.pfEdge(c, k, r, cc))));
      if (!best || best.v <= base + EPS) break;
      apply(s, who, best.fn);
    }
    // Free borders that close nothing yet go toward the best future pasture.
    const freeLeft = Math.min(Math.max(0, t.free - t.placed.length), f.borders, t.max != null ? t.max - t.placed.length : Infinity);
    if (freeLeft > 0) {
      const base = evaluate(s, who);
      let best = null;
      rectEdgeSets(f, f.borders).forEach((edges) => {
        if (edges.length <= freeLeft) return;
        const c = trial(s, who, (cs) => edges.forEach(([k, r, cc]) => E.pfEditEdge(cs, k, r, cc)));
        if (!c) return;
        const gain = (evaluate(c, who) - base) / edges.length;
        if (gain > 0 && (!best || gain > best.gain + EPS)) best = { gain, edges };
      });
      if (best) apply(s, who, (cs) => best.edges.slice(0, freeLeft).forEach(([k, r, cc]) => E.pfEdge(cs, k, r, cc)));
    }
  }

  // Repeatedly place one more item (trough, stable...) while it adds value.
  function placeWhileBetter(s, who, makeFns) {
    for (let iter = 0; iter < 25; iter++) {
      const base = evaluate(s, who);
      const best = bestOf(s, who, makeFns());
      if (!best || best.v <= base + EPS) return;
      apply(s, who, best.fn);
    }
  }

  const spotsOf = (s, who) => side(who, () => E.taskSpots(s, farm(s, who).tasks[0]));
  const done = (c) => E.pfDone(c);

  // Complete the first open farm step of side `who`.
  function step(s, who) {
    const f = farm(s, who); const t = f.tasks[0];
    const info = side(who, () => E.taskInfo(s, t));
    switch (t.kind) {
      case 'borders':
        planBorders(s, who);
        break;
      case 'troughs':
        placeWhileBetter(s, who, () => spotsOf(s, who).map(({ r, c }) => (cs) => E.pfCell(cs, r, c)));
        break;
      case 'stall': {
        if (t.placed.length) break;
        const best = bestOf(s, who, [null].concat(spotsOf(s, who)).map((p) => (p ? (cs) => { E.pfCell(cs, p.r, p.c); } : () => {})));
        if (best) apply(s, who, best.fn);
        break;
      }
      case 'stables':
        placeWhileBetter(s, who, () => {
          const out = [];
          spotsOf(s, who).forEach(({ r, c }) => ['wood', 'stone'].forEach((pay) => out.push((cs) => { E.pfPick(cs, pay); E.pfCell(cs, r, c); })));
          return out;
        });
        break;
      case 'building': {
        const best = bestOf(s, who, spotsOf(s, who).map(({ r, c }) => (cs) => E.pfCell(cs, r, c)));
        if (best) { apply(s, who, best.fn); return; }
        break;
      }
      case 'release': {
        apply(s, who, (cs) => {
          E.unplacedOf(farm(cs, who)).forEach((n, i) => { if (n > 0) E.pfAnimal(cs, ANIMALS[i], -n); });
        });
        break;
      }
      case 'expansion': case 'gain': case 'gainRes': case 'cattleFarm': case 'carver': case 'trade': case 'newborn': {
        const fns = info.options.map((o) => (cs) => E.pfPick(cs, o.value));
        if (info.canDone) fns.push(done);
        const best = bestOf(s, who, fns);
        if (best) { apply(s, who, best.fn); return; }
        break;
      }
      default: break;
    }
    if (farm(s, who).tasks[0] === t) {
      try { apply(s, who, done); } catch (e) { f.tasks.shift(); }
    }
  }

  function resolveTasks(s, who) {
    const f = farm(s, who);
    if (!f) return;
    for (let guard = 0; guard < 300 && f.tasks.length; guard++) step(s, who);
  }

  // Building abilities usable at any time: Cattle Market, Animal Trader,
  // Building Firm. Each is used while it raises the value.
  function useAbilities(s, who) {
    const f = farm(s, who);
    for (let iter = 0; iter < 20; iter++) {
      const fns = [];
      if (E.owns(s, who, 'cattleMarket') && f.res.reed > 0) fns.push((c) => { E.pfAbility(c, 'cattleMarket'); });
      if (E.owns(s, who, 'buildingFirm')) fns.push((c) => { E.pfAbility(c, 'buildingFirm'); });
      if (E.owns(s, who, 'animalTrader') && (s.phase === 'work' || s.phase === 'extra')) {
        for (let i = 0; i < 4; i++) {
          for (let j = i + 1; j < 4; j++) {
            if (f.animals[ANIMALS[i]] < 1 || f.animals[ANIMALS[j]] < 1) continue;
            for (let k = 0; k < 4; k++) if (k !== i && k !== j) fns.push((c) => E.pfAbility(c, 'animalTrader', [ANIMALS[i], ANIMALS[j], ANIMALS[k]]));
          }
        }
      }
      if (!fns.length) return;
      const base = evaluate(s, who);
      const full = fns.map((fn) => (c) => { fn(c); resolveTasks(c, who); });
      const best = bestOf(s, who, full);
      if (!best || best.v <= base + EPS) return;
      apply(s, who, best.fn);
    }
  }

  // ------------------------------------------------------------------
  // Choosing an action
  // ------------------------------------------------------------------
  function actionCandidates(s, who) {
    const out = []; let special = false;
    E.SPACES.forEach((sp) => {
      if (!side(who, () => E.playerCanTake(s, sp.id))) return;
      if (sp.id === 'special1' || sp.id === 'special2') {
        if (special) return;
        special = true;
        BLD.list.forEach((b) => {
          const chk = side(who, () => E.pfBuildable(s, b.id));
          if (!chk.ok) return;
          chk.pays.forEach((pay) => {
            out.push({ id: sp.id, details: { building: b.id, pay } });
            if (b.id === 'conservatory') {
              BLD.list.forEach((b2) => {
                if (b2.id === b.id || !s.buildings[b2.id].inPlay || s.buildings[b2.id].owner) return;
                out.push({ id: sp.id, details: { building: b.id, pay, second: b2.id } });
              });
            }
          });
        });
        return;
      }
      out.push({ id: sp.id, details: {} });
    });
    return out;
  }

  function runAction(c, who, cand) {
    side(who, () => E.playerTakeSpace(c, cand.id, cand.details));
    resolveTasks(c, who);
    useAbilities(c, who);
    resolveTasks(c, who);
  }

  function actionLabel(cand) {
    const sp = E.SPACE_BY_ID[cand.id];
    if (cand.details.building) {
      return `${sp.name}: ${E.bname(cand.details.building)}${cand.details.second ? ' + ' + E.bname(cand.details.second) : ''} (${E.costText(cand.details.pay)})`;
    }
    return sp.name;
  }

  // Copy of a farm's visible state, to describe what changed.
  function snapshot(f) {
    return JSON.parse(JSON.stringify({ res: f.res, animals: f.animals, borders: f.borders, grid: f.grid.map((row) => row.map((x) => ({ b: x.b, t: x.t }))), h: f.h, v: f.v, cols: f.cols, stoneCarver: f.stoneCarver }));
  }

  const bkey = (b) => (b ? (b.kind === 'special' ? b.id : b.kind) : null);
  function bLabel(b) {
    if (!b) return '';
    if (b.kind === 'stall') return 'a stall';
    if (b.kind === 'stable') return 'a stable';
    return E.bname(b.id);
  }

  // What changed on the farm: new borders, troughs and buildings (in the
  // coordinates of the new farm), and text lines for the log.
  function describeChange(before, f) {
    const W0 = before.cols.length; const W1 = f.cols.length;
    let off = 0;
    for (let k = 0; k <= W1 - W0; k++) {
      let ok = true;
      for (let r = 0; r < 3 && ok; r++) {
        for (let c = 0; c < W0 && ok; c++) {
          const o = before.grid[r][c]; const n = f.grid[r][c + k];
          if ((o.t && !n.t) || (o.b && !n.b)) ok = false;
        }
      }
      for (let r = 0; r < 4 && ok; r++) for (let c = 0; c < W0 && ok; c++) if (before.h[r][c] && !f.h[r][c + k]) ok = false;
      if (ok) { off = k; break; }
    }
    const edges = []; const cells = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < W1; c++) if (f.h[r][c] && !(c - off >= 0 && c - off < W0 && before.h[r][c - off])) edges.push(['h', r, c]);
    for (let r = 0; r < 3; r++) for (let c = 0; c <= W1; c++) if (f.v[r][c] && !(c - off >= 0 && c - off <= W0 && before.v[r][c - off])) edges.push(['v', r, c]);
    const lines = []; const built = []; let troughs = 0;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < W1; c++) {
        const old = c - off >= 0 && c - off < W0 ? before.grid[r][c - off] : { b: null, t: false };
        const now = f.grid[r][c];
        const changed = bkey(old.b) !== bkey(now.b) || old.t !== now.t;
        if (changed) cells.push([r, c]);
        if (now.t && !old.t) troughs++;
        if (now.b && bkey(old.b) !== bkey(now.b)) {
          const where = `row ${r + 1}, column ${c + 1}`;
          built.push(old.b && old.b.kind === 'stall' && now.b.kind === 'stable' ? `upgrades the stall at ${where} to a stable` : `builds ${bLabel(now.b)} at ${where}${old.b && old.b.id !== 'cottage' ? ` (replacing ${bLabel(old.b)})` : ''}`);
        }
      }
    }
    if (W1 > W0) lines.push(`adds ${W1 - W0 === 1 ? 'a farm expansion' : `${W1 - W0} farm expansions`}${off ? ' on the left' : ' on the right'}`);
    if (edges.length) lines.push(`builds ${edges.length} border${edges.length === 1 ? '' : 's'}`);
    if (troughs) lines.push(`places ${troughs} feeding trough${troughs === 1 ? '' : 's'}`);
    lines.push(...built);
    const delta = (a, b, keys) => keys.map((k) => [k, (b[k] || 0) - (a[k] || 0)]).filter(([, d]) => d);
    const gains = delta(before.res, f.res, RES).concat(delta(before.animals, f.animals, ANIMALS));
    const up = gains.filter(([, d]) => d > 0).map(([k, d]) => `${d} ${k}`);
    const down = gains.filter(([, d]) => d < 0).map(([k, d]) => `${-d} ${k}`);
    if (up.length) lines.push(`gains ${up.join(', ')}`);
    if (down.length) lines.push(`uses or returns ${down.join(', ')}`);
    if (f.stoneCarver > before.stoneCarver) lines.push(`places ${f.stoneCarver - before.stoneCarver} stone on the Stone Carver`);
    return { edges, cells, lines };
  }

  const pushLog = (s, who, text) => s.log.push({ round: s.round, who, text });
  const sentence = (lines) => (lines.length ? lines.join('; ') + '.' : 'No change to its farm.');

  // Value of each possible action now. The best few are also tried with
  // a second action of the same side in this round (as if the opponent did
  // not move in between), so the bot sees pairs such as wood, then fences.
  function scoreActions(s, who, depth) {
    const scored = [];
    actionCandidates(s, who).forEach((cand) => {
      const c = clone(s);
      try { runAction(c, who, cand); } catch (e) { return; }
      scored.push({ cand, c, v: evaluate(c, who), v1: 0 });
    });
    scored.forEach((x) => { x.v1 = x.v; });
    if (!depth && W8.lookahead > 0) {
      scored.slice().sort((a, b) => b.v - a.v).slice(0, W8.lookahead).forEach((x) => {
        const c = x.c;
        if (c.phase !== 'work' || c.turn.placed[who] >= WORKERS) return;
        c.turn.current = who;
        const next = scoreActions(c, who, 1);
        if (next.length) x.v = Math.max(...next.map((y) => y.v));
      });
    }
    scored.forEach((x) => { delete x.c; });
    return scored;
  }

  // One turn (or Steward's Office extra action) for side `who`.
  function takeTurn(s, rng, who) {
    rng = rng || Math.random; who = who || 'automa';
    const extra = s.phase === 'extra';
    const mine = extra ? s.extraQueue[0] === who : (s.phase === 'work' && s.turn.current === who);
    if (!mine) throw new Error('It is not the bot\'s turn.');
    E.takeSideNotes();
    const f = farm(s, who);
    const before = snapshot(f);
    const scored = scoreActions(s, who);
    if (extra) {
      const c = trial(s, who, (cs) => E.playerExtraSkip(cs));
      if (c) scored.push({ cand: null, v: evaluate(c, who) });
    }
    scored.sort((a, b) => b.v - a.v);
    const top = scored.filter((x) => x.v >= scored[0].v - EPS);
    const pick = top.length ? top[Math.floor(rng() * top.length)] : null;
    const ordered = pick ? [pick].concat(scored.filter((x) => x !== pick)) : scored;
    const ranking = ordered.slice(0, 5).map((x) => ({ label: x.cand ? actionLabel(x.cand) : 'Skip the extra action', value: x.v }));
    // Log lines for the bot get the label "Bot" from the UI; self-play lines for the player side name the bot.
    const name = who === 'automa' ? '' : 'Your bot ';
    let slot = null; let lines = []; let change = { edges: [], cells: [] };
    if (!pick || !pick.cand) {
      side(who, () => E.playerExtraSkip(s));
      pushLog(s, who, cap(`${name}skips its Steward's Office action.`));
    } else {
      slot = pick.cand.id === 'special1' && s.spaces.special1.occupant ? 'special2' : pick.cand.id;
      runAction(s, who, pick.cand);
      change = describeChange(before, f);
      lines = change.lines;
      pushLog(s, who, cap(`${name}${extra ? "Steward's Office: " : ''}takes ${actionLabel(pick.cand)}. ${cap(sentence(lines))}`));
    }
    E.takeSideNotes();
    const rec = {
      round: s.round, extra, who, slot, label: pick && pick.cand ? actionLabel(pick.cand) : 'Skip', lines, ranking,
      edges: change.edges, cells: change.cells, score: side(who, () => E.pfScore(s)).total,
    };
    if (who === 'automa') s.lastBot = rec;
    return rec;
  }
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

  // Before-breeding buildings (Home Workshop, Joinery, Trading Station).
  function preBreeding(s, who) {
    ['stall', 'trough', 'trade'].forEach((what) => {
      const own = { stall: 'homeWorkshop', trough: 'joinery', trade: 'tradingStation' }[what];
      if (!E.owns(s, who, own)) return;
      const base = evaluate(s, who);
      const c = trial(s, who, (cs) => { E.playerPreBreeding(cs, what); resolveTasks(cs, who); });
      if (c && evaluate(c, who) > base + EPS) { side(who, () => E.playerPreBreeding(s, what)); resolveTasks(s, who); }
    });
  }

  // Breeding phase with the bot as opponent. sides: which farms the bot
  // module decides for ('automa' always; add 'player' for self-play).
  function breed(s, rng, sides) {
    sides = sides || ['automa'];
    const snap = {};
    sides.forEach((who) => {
      E.takeSideNotes();
      snap[who] = snapshot(farm(s, who));
      useAbilities(s, who);
      preBreeding(s, who);
      resolveTasks(s, who);
    });
    E.resolveBreeding(s, rng);
    sides.forEach((who) => {
      resolveTasks(s, who);
      const ch = describeChange(snap[who], farm(s, who));
      pushLog(s, who, `${who === 'automa' ? 'Breeding phase' : 'Your bot, breeding phase'}: ${sentence(ch.lines)}`);
    });
    E.takeSideNotes();
    if (s.phase === 'gameover') pushLog(s, 'game', `Game over. The bot scores ${E.fmt(E.opponentScore(s))} points.`);
  }

  // Finish any open farm steps of the bot (for example Farm Well at the
  // start of a round).
  function resolvePending(s, who) {
    who = who || 'automa';
    const f = farm(s, who);
    if (!f || !f.tasks.length) return false;
    const before = snapshot(f);
    resolveTasks(s, who);
    E.takeSideNotes();
    const ch = describeChange(before, f);
    if (ch.lines.length) pushLog(s, who, `${who === 'automa' ? '' : 'Your bot: '}${cap(sentence(ch.lines))}`);
    return true;
  }

  return { evaluate, takeTurn, breed, resolveTasks, resolvePending, useAbilities, timeLeft, bestHousing, describeChange, snapshot, W8 };
});
