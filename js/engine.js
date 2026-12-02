/*
 * EDPS solo rules engine for Agricola: All Creatures Big and Small.
 *
 * The engine owns all game state as a plain JSON object, so the UI can
 * save it, undo it, and a future bot can drive the player side through the
 * same functions (playerTakeSpace, playerExtraSkip, resolveBreeding, ...).
 *
 * The player's own farm is not modelled: the player plays it on the
 * physical board. The engine tracks the shared game board, the shared
 * supply (expansions, stall tiles, troughs, special buildings) and the
 * Automa's entire farm.
 */
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const BLD = isNode ? require('./buildings.js') : root.ACBS_BUILDINGS;
  const api = factory(BLD);
  if (isNode) module.exports = api; else root.ACBS = api;
})(typeof self !== 'undefined' ? self : this, function (BLD) {
  'use strict';

  // ------------------------------------------------------------------
  // Constants
  // ------------------------------------------------------------------
  const ANIMALS = ['sheep', 'pig', 'cow', 'horse'];
  const RES = ['wood', 'stone', 'reed'];
  const ROUNDS = 8;
  const WORKERS = 3;
  const EPS = 1e-9;

  // Action spaces, laid out as on the game board (4 rows x 4 columns;
  // the Special Building cell holds two spaces).
  const SPACES = [
    { id: 'sp', row: 0, col: 0, name: 'Start Player + Wood', refill: '+1 wood', desc: 'Take all wood here and the start player marker.' },
    { id: 'wood3', row: 0, col: 1, name: '3 Wood', refill: '+3 wood', desc: 'Take all wood here.' },
    { id: 'stone1', row: 0, col: 2, name: '1 Stone', refill: '+1 stone', desc: 'Take all stone here.' },
    { id: 'stone2', row: 0, col: 3, name: '2 Stone', refill: '+2 stone', desc: 'Take all stone here.' },
    { id: 'fences', row: 1, col: 0, name: 'Fences', refill: '', desc: 'Place any number of borders for 1 wood each.' },
    { id: 'walls', row: 1, col: 1, name: 'Walls', refill: '', desc: 'Place borders: the first 2 are free, then 2 stone each.' },
    { id: 'bres', row: 1, col: 2, name: 'Building Resources', refill: '', desc: 'Take 1 wood, 1 stone and 1 reed.' },
    { id: 'expand', row: 1, col: 3, name: 'Expand', refill: '+1 border', desc: 'Take the borders here and add 1 farm expansion.' },
    { id: 'stall', row: 2, col: 0, name: 'Stall', refill: '', desc: 'Pay 3 stone and 1 reed to build 1 stall.' },
    { id: 'troughs', row: 2, col: 1, name: 'Feeding Troughs', refill: '', desc: 'Place feeding troughs: the first is free, then 3 wood each.' },
    { id: 'reedSheep', row: 2, col: 2, name: 'Reed (Sheep)', refill: '1 reed, else +1 sheep', desc: 'Take the reed and all sheep here.' },
    { id: 'pigSheep', row: 2, col: 3, name: 'Pig (Sheep)', refill: '1 pig, else +1 sheep', desc: 'Take all animals here.' },
    { id: 'stables', row: 3, col: 0, name: 'Stables', refill: '', desc: 'Upgrade stalls to stables for 5 wood or 5 stone each.' },
    { id: 'special1', row: 3, col: 1, name: 'Special Building', refill: '', desc: 'Build 1 special building.' },
    { id: 'special2', row: 3, col: 1, name: 'Special Building', refill: '', desc: 'Build 1 special building.' },
    { id: 'cowPig', row: 3, col: 2, name: 'Cow (Pigs)', refill: '1 cow, else +1 pig', desc: 'Take all animals here.' },
    { id: 'horseSheep', row: 3, col: 3, name: 'Horse (Sheep)', refill: '1 horse, else +1 sheep', desc: 'Take all animals here.' },
  ];
  const SPACE_BY_ID = {};
  SPACES.forEach((sp) => { SPACE_BY_ID[sp.id] = sp; });

  // D12 values 1-8 map to these pairs; values 9-12 select a pair by row.
  const PAIRS = [
    ['sp', 'wood3'], ['stone1', 'stone2'],
    ['fences', 'walls'], ['bres', 'expand'],
    ['stall', 'troughs'], ['reedSheep', 'pigSheep'],
    ['stables', 'special'], ['cowPig', 'horseSheep'],
  ];
  const PAIR_NAMES = [
    'Wood', 'Stone', 'Build borders (wood or stone)', 'Building resources / Expand',
    'Stall / Feeding troughs', 'Reed (sheep) / Pigs (sheep)', 'Stables / Special building',
    'Cows (pigs) / Horses (sheep)',
  ];
  const ACTION_IDS = PAIRS.flat();
  const ANIMAL_SPACES = {
    reedSheep: ['reed', 'sheep'], pigSheep: ['pig', 'sheep'],
    cowPig: ['cow', 'pig'], horseSheep: ['horse', 'sheep'],
  };
  const TOP_FOUR = ['sp', 'wood3', 'stone1', 'stone2'];
  const MODES = {
    basic: { label: 'Basic (first game)', expansions: 4, stallTiles: 4, extraBuildings: 0 },
    advanced: { label: 'Advanced (+4 random special buildings)', expansions: 5, stallTiles: 5, extraBuildings: 4 },
    expert: { label: 'Experienced (+8 random special buildings)', expansions: 5, stallTiles: 5, extraBuildings: 8 },
  };
  const DEFAULT_SCORING = { expansion: 4, trough: 1, border: 0.5, unusedResource: 0, unusedBorder: 0 };

  // ------------------------------------------------------------------
  // Small utilities
  // ------------------------------------------------------------------
  const sum = (arr) => arr.reduce((x, y) => x + y, 0);
  const other = (who) => (who === 'player' ? 'automa' : 'player');
  const pickRandom = (rng, arr) => arr[Math.floor(rng() * arr.length)];
  const d12 = (rng) => 1 + Math.floor(rng() * 12);
  const bname = (id) => (BLD.byId[id] ? BLD.byId[id].name : id);
  const MASS = ['wood', 'stone', 'reed', 'sheep'];
  const plural = (n, word) => `${n} ${word}${n === 1 || MASS.includes(word) ? '' : 's'}`;
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

  function goodsText(g) {
    const parts = [];
    ['wood', 'stone', 'reed', 'border', 'sheep', 'pig', 'cow', 'horse'].forEach((k) => {
      if (g[k]) parts.push(plural(g[k], k));
    });
    return parts.join(', ') || 'nothing';
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function mkCtx(rng, sim) { return { rng, sim: !!sim, msgs: [] }; }
  function note(ctx, msg) { ctx.msgs.push(msg); }

  function simClone(s) {
    const log = s.log; const last = s.lastAutoma;
    s.log = []; s.lastAutoma = null;
    const c = JSON.parse(JSON.stringify(s));
    s.log = log; s.lastAutoma = last;
    return c;
  }

  function log(s, who, text) {
    s.log.push({ round: s.round, who, text });
  }
  function flush(s, ctx, who) {
    ctx.msgs.forEach((m) => log(s, who, m));
    ctx.msgs = [];
  }

  // Choose the best option. Ties are broken by tieFn (higher is better),
  // then at random (or the first option during simulations).
  function pickBest(ctx, options, valueFn, tieFn) {
    let best = -Infinity; let tied = [];
    const values = options.map(valueFn);
    values.forEach((v, i) => {
      if (v > best + EPS) { best = v; tied = [options[i]]; } else if (Math.abs(v - best) <= EPS) tied.push(options[i]);
    });
    if (tieFn && tied.length > 1) {
      let bt = -Infinity; let t2 = [];
      tied.forEach((o) => {
        const v = tieFn(o);
        if (v > bt + EPS) { bt = v; t2 = [o]; } else if (Math.abs(v - bt) <= EPS) t2.push(o);
      });
      tied = t2;
    }
    const option = ctx.sim || !ctx.rng ? tied[0] : pickRandom(ctx.rng, tied);
    return { option, value: best, tied: tied.length, values };
  }

  // ------------------------------------------------------------------
  // Ownership and the Automa farm grid
  // ------------------------------------------------------------------
  const owns = (s, who, id) => !!(s.buildings[id] && s.buildings[id].owner === who);

  function newGrid() {
    const g = [];
    for (let r = 0; r < 3; r++) g.push([{ b: null, t: false }, { b: null, t: false }]);
    g[2][0].b = { kind: 'special', id: 'cottage' };
    return g;
  }
  const width = (a) => a.grid[0].length;
  function cellsOf(a) {
    const out = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < width(a); c++) out.push({ r, c, cell: a.grid[r][c] });
    return out;
  }
  function neighbors(a, r, c) {
    const out = [];
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dr, dc]) => {
      const rr = r + dr; const cc = c + dc;
      if (rr >= 0 && rr < 3 && cc >= 0 && cc < width(a)) out.push({ r: rr, c: cc, cell: a.grid[rr][cc] });
    });
    return out;
  }
  const isStallTile = (b) => !!b && (b.kind === 'stall' || b.id === 'cowStall' || b.id === 'pigStall');
  const edgeCapacity = (a) => 7 * width(a) + 3;
  const edgeFree = (a) => Math.max(0, edgeCapacity(a) - a.bordersBuilt);
  const troughCount = (a) => cellsOf(a).filter((x) => x.cell.t).length;
  const freeTroughCells = (a) => cellsOf(a).filter((x) => !x.cell.t);
  const unusedCells = (a) => cellsOf(a).filter((x) => !x.cell.b && !x.cell.t).length;
  const specialCount = (a) => cellsOf(a).filter((x) => x.cell.b && x.cell.b.kind === 'special').length;
  const rowBuildings = (a, r) => a.grid[r].filter((cell) => cell.b).length;

  const EMPTY_PLACES = ['empty', 'bottom', 'corner', 'nextToCottage'];

  // Candidate positions for a building, in reading order (top-left to
  // bottom-right across the board and any expansions to its right).
  function freeSpots(s, place, opts) {
    const a = s.automa; const W = width(a); const out = [];
    const adjTo = opts && opts.adjTo;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < W; c++) {
        const cell = a.grid[r][c]; const b = cell.b;
        let ok = false;
        switch (place) {
          case 'empty': ok = !b; break;
          case 'bottom': ok = !b && r === 2; break;
          case 'corner': ok = !b && (r === 0 || r === 2) && (c === 0 || c === W - 1); break;
          case 'nextToCottage': ok = !b && neighbors(a, r, c).some((n) => n.cell.b && n.cell.b.id === 'cottage'); break;
          case 'cottage': ok = !!b && b.id === 'cottage'; break;
          case 'stall': ok = isStallTile(b); break;
          case 'regularStable': ok = !!b && b.kind === 'stable'; break;
          default: ok = false;
        }
        if (!ok) continue;
        if (EMPTY_PLACES.includes(place) && a.flags.cluster && !neighbors(a, r, c).some((n) => n.cell.b)) continue;
        if (adjTo && Math.abs(adjTo[0] - r) + Math.abs(adjTo[1] - c) !== 1) continue;
        out.push({ r, c });
      }
    }
    return out;
  }

  // ------------------------------------------------------------------
  // Scoring
  // ------------------------------------------------------------------
  // Bonus thresholds from the rulebook table: [1 pt from, 2 pts from, 3 pts from].
  const BONUS_STEPS = { sheep: [8, 11, 13], pig: [7, 9, 11], cow: [6, 8, 10], horse: [5, 7, 9] };
  function animalBonus(type, n) {
    const t = BONUS_STEPS[type];
    if (n <= 3) return -3;
    if (n < t[0]) return 0;
    if (n < t[1]) return 1;
    if (n < t[2]) return 2;
    return 3 + (n - t[2]);
  }

  function buildingPoints(s, b, r, c) {
    const a = s.automa;
    if (b.kind === 'stall') return 1;
    if (b.kind === 'stable') return 4;
    const adj = () => neighbors(a, r, c).filter((n) => n.cell.b).length;
    switch (b.id) {
      case 'cottage': return 0;
      case 'halfTimbered': return 5;
      case 'storage': return 0.5 * (a.res.wood + a.res.stone + a.res.reed);
      case 'openStable': return 2;
      case 'animalTrader': return 3;
      case 'assemblyHall': return 2;
      case 'buildingFirm': return 2;
      case 'byreDwelling': return 3;
      case 'carpenter': return 1;
      case 'cattleFarm': return 1;
      case 'cattleMarket': return 2;
      case 'conservatory': return 1;
      case 'cornerHouse': return 4;
      case 'cottageExtension': return 4;
      case 'countryHouse': return 1;
      case 'cowStall': return a.animals.cow >= 11 ? 4 : 0;
      case 'dairyFarm': return 3;
      case 'duckPond': return 1;
      case 'estate': return specialCount(a) >= 5 ? 3 : 0;
      case 'feedStorehouse': return troughCount(a) >= 5 ? 3 : 0;
      case 'hayrick': return 1;
      case 'homeDepot': return 1;
      case 'homeWorkshop': return 1;
      case 'inn': return 4;
      case 'largeExtension': return 2 * adj();
      case 'logHouse': return a.res.wood >= 4 ? 4 : 0;
      case 'manor': return 7 - 2 * rowBuildings(a, 2);
      case 'materialsOutlet': return 7;
      case 'office': return 6 - 2 * rowBuildings(a, 0);
      case 'organicFarm': return 4;
      case 'pigStall': return a.animals.pig >= 13 ? 4 : 0;
      case 'ranch': return 2;
      case 'rearingStation': return 1;
      case 'sawmill': return 4;
      case 'smallExtension': return 2 * adj();
      case 'stewardsOffice': return -3;
      case 'stoneCarver': return 2 * a.stoneCarver;
      case 'stud': return 3;
      case 'timberShop': return 1;
      case 'tradingStation': return 1;
      case 'woodshop': return 1;
      case 'workshop': return 2;
      default: return 0;
    }
  }

  function automaScore(s) {
    const a = s.automa; const sc = s.settings.scoring;
    const perType = {};
    let animals = 0; let bonus = 0;
    ANIMALS.forEach((t) => {
      const n = a.animals[t]; const bn = animalBonus(t, n);
      perType[t] = { count: n, bonus: bn };
      animals += n; bonus += bn;
    });
    let buildings = 0; const buildingList = [];
    cellsOf(a).forEach(({ r, c, cell }) => {
      if (!cell.b) return;
      const p = buildingPoints(s, cell.b, r, c);
      buildings += p;
      buildingList.push({ r, c, b: cell.b, points: p });
    });
    const expansions = a.expansions * sc.expansion;
    const troughs = troughCount(a) * sc.trough;
    const borders = a.bordersBuilt * sc.border;
    const unused = (a.res.wood + a.res.stone + a.res.reed) * sc.unusedResource + a.borders * sc.unusedBorder;
    const total = animals + bonus + buildings + expansions + troughs + borders + unused;
    return { perType, animals, bonus, buildings, buildingList, expansions, troughs, borders, unused, total };
  }

  // Score change of a mutation on a copy (no follow-up effects).
  function quickDelta(s, mutate) {
    const base = automaScore(s).total;
    const c = simClone(s);
    mutate(c, mkCtx(null, true));
    return automaScore(c).total - base;
  }
  // Score change of a mutation on a copy, including automatic effects.
  function fullDelta(s, mutate) {
    const base = automaScore(s).total;
    const c = simClone(s);
    const ctx = mkCtx(null, true);
    mutate(c, ctx);
    settle(c, ctx);
    return automaScore(c).total - base;
  }

  // ------------------------------------------------------------------
  // Game setup and round structure
  // ------------------------------------------------------------------
  function drawBuildings(mode, rng) {
    const n = (MODES[mode] || MODES.basic).extraBuildings;
    const pool = BLD.list.filter((b) => !b.basic).map((b) => b.id);
    const out = [];
    while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    return out;
  }

  function newGame(settings, rng) {
    rng = rng || Math.random;
    const mode = MODES[settings.mode] ? settings.mode : 'basic';
    const m = MODES[mode];
    let start = settings.startPlayer;
    if (start !== 'player' && start !== 'automa') start = rng() < 0.5 ? 'player' : 'automa';
    const extra = Array.isArray(settings.buildings) ? settings.buildings.slice() : drawBuildings(mode, rng);

    const s = {
      version: 1,
      settings: {
        mode,
        playerColor: settings.playerColor || 'blue',
        autoPlay: !!settings.autoPlay,
        scoring: Object.assign({}, DEFAULT_SCORING, settings.scoring || {}),
      },
      round: 1,
      phase: 'work',
      startToken: start,
      startPlayerRound1: start,
      roundStarter: start,
      turn: { current: start, placed: { player: 0, automa: 0 }, automaTurns: 0 },
      borderSupply: [4, 0, 2, 2],
      spaces: {},
      supply: { expansions: m.expansions, stallTiles: m.stallTiles, troughs: 10 },
      buildings: {},
      automa: {
        res: { wood: 0, stone: 0, reed: 0 },
        borders: 9,
        bordersBuilt: 0,
        animals: { sheep: 0, pig: 0, cow: 0, horse: 0 },
        expansions: 0,
        grid: newGrid(),
        flags: { barnPending: false, cluster: false },
        stoneCarver: 0,
      },
      bordersGivenToPlayer: 0,
      timberShopDone: false,
      extraQueue: [],
      lastAutoma: null,
      lastBreeding: null,
      playerScore: null,
      log: [],
    };
    SPACES.forEach((sp) => { s.spaces[sp.id] = { occupant: null, goods: {} }; });
    BLD.list.forEach((b) => { s.buildings[b.id] = { inPlay: b.basic || extra.includes(b.id), owner: null }; });
    log(s, 'game', `New game (${m.label}). ${start === 'player' ? 'You are' : 'The Automa is'} start player.`);
    const inPlay = BLD.list.filter((b) => !b.basic && s.buildings[b.id].inPlay).map((b) => b.name);
    if (inPlay.length) log(s, 'game', `Special buildings in play: ${inPlay.join(', ')}.`);
    startRound(s);
    return s;
  }

  function refill(s) {
    const g = (id) => s.spaces[id].goods;
    const add = (id, k, n) => { g(id)[k] = (g(id)[k] || 0) + n; };
    add('sp', 'wood', 1); add('wood3', 'wood', 3); add('stone1', 'stone', 1); add('stone2', 'stone', 2);
    const r = s.borderSupply.findIndex((n) => n > 0);
    if (r >= 0) { s.borderSupply[r]--; add('expand', 'border', 1); }
    Object.keys(ANIMAL_SPACES).forEach((id) => {
      const [first, second] = ANIMAL_SPACES[id];
      const empty = !Object.values(g(id)).some((n) => n > 0);
      if (empty) { s.spaces[id].goods = {}; add(id, first, 1); } else add(id, second, 1);
    });
  }

  function startRound(s) {
    s.roundStarter = s.startToken;
    SPACES.forEach((sp) => { s.spaces[sp.id].occupant = null; s.spaces[sp.id].extra = false; });
    refill(s);
    s.timberShopDone = false;
    s.phase = 'work';
    s.turn = { current: s.roundStarter, placed: { player: 0, automa: 0 }, automaTurns: 0 };
    log(s, 'game', `Round ${s.round} begins. Action spaces refilled; 1 border added to Expand.`);
    if (s.round >= 6) {
      if (owns(s, 'automa', 'farmWell')) {
        const ctx = mkCtx(null, false);
        if (placeTroughs(s, 1)) note(ctx, 'Farm Well: places 1 free feeding trough.');
        flush(s, ctx, 'automa');
      }
      if (owns(s, 'player', 'farmWell')) {
        if (s.supply.troughs > 0) {
          s.supply.troughs--;
          log(s, 'player', 'Farm Well: place 1 free feeding trough on your farm (taken from the supply).');
        } else log(s, 'player', 'Farm Well: no feeding troughs left in the supply.');
      }
    }
  }

  function rowCounts(s) {
    return s.borderSupply.map((n, i) => n + (i === 1 ? (s.spaces.expand.goods.border || 0) : 0));
  }

  function freeSpecialSlot(s) {
    if (!s.spaces.special1.occupant) return 'special1';
    if (!s.spaces.special2.occupant) return 'special2';
    return null;
  }
  function isOccupied(s, id) {
    if (id === 'special') return !freeSpecialSlot(s);
    return !!s.spaces[id].occupant;
  }

  // ------------------------------------------------------------------
  // Automa: resources, borders, troughs, stalls
  // ------------------------------------------------------------------
  const maxFences = (a) => Math.max(0, Math.min(a.res.wood, a.borders, edgeFree(a)));
  const maxWalls = (a) => Math.max(0, Math.min(a.borders, edgeFree(a), 2 + Math.floor(a.res.stone / 2)));
  const troughWood = (s) => (owns(s, 'automa', 'sawmill') ? 2 : 3);

  function buildBordersFree(s, ctx, n, why) {
    const a = s.automa;
    n = Math.max(0, Math.min(n, a.borders, edgeFree(a)));
    if (!n) return 0;
    a.borders -= n; a.bordersBuilt += n;
    note(ctx, `${why ? why + ': ' : ''}builds ${plural(n, 'border')} for free.`);
    return n;
  }

  function gainBorders(s, ctx, n) {
    if (!n) return;
    s.automa.borders += n;
    note(ctx, `gains ${plural(n, 'border')}.`);
    if (owns(s, 'automa', 'woodshop')) buildBordersFree(s, ctx, n, 'Woodshop');
  }

  function placeTroughs(s, k) {
    const a = s.automa;
    const cells = freeTroughCells(a).slice(0, Math.min(k, s.supply.troughs));
    cells.forEach((x) => { x.cell.t = true; });
    s.supply.troughs -= cells.length;
    return cells.length;
  }

  function gainAnimal(s, ctx, choices, why) {
    const { option } = pickBest(ctx, choices, (t) => quickDelta(s, (c) => { c.automa.animals[t]++; }));
    s.automa.animals[option]++;
    note(ctx, `${why ? why + ': ' : ''}gains 1 ${option}.`);
    return option;
  }

  function gainResource(s, ctx, why) {
    const { option } = pickBest(ctx, RES, (k) => quickDelta(s, (c) => { c.automa.res[k]++; }));
    s.automa.res[option]++;
    note(ctx, `${why ? why + ': ' : ''}gains 1 ${option}.`);
  }

  function addExpansion(s, ctx) {
    const a = s.automa;
    if (owns(s, 'automa', 'cornerHouse')) { note(ctx, 'Corner House: may not add farm expansions.'); return false; }
    if (s.supply.expansions <= 0) { note(ctx, 'no farm expansions left.'); return false; }
    s.supply.expansions--;
    a.expansions++;
    a.grid.forEach((row) => row.push({ b: null, t: false }));
    note(ctx, `adds a farm expansion (${a.expansions} total).`);
    if (owns(s, 'automa', 'cattleFarm')) {
      const opts = ['sheep', 'pig', 'horse'].filter((t) => a.animals[t] > 0);
      if (opts.length) {
        const { option, value } = pickBest(ctx, opts, (t) => quickDelta(s, (c) => { c.automa.animals[t]--; c.automa.animals.cow++; }));
        if (value > EPS) {
          a.animals[option]--; a.animals.cow++;
          note(ctx, `Cattle Farm: trades 1 ${option} for 1 cow.`);
        }
      }
    }
    return true;
  }

  function canBuildStall(s) {
    const a = s.automa;
    return a.res.stone >= 3 && a.res.reed >= 1 && s.supply.stallTiles > 0 && freeSpots(s, 'empty').length > 0;
  }

  function buildStall(s, ctx, why) {
    const a = s.automa;
    const spot = freeSpots(s, 'empty')[0];
    a.res.stone -= 3; a.res.reed -= 1; s.supply.stallTiles--;
    const cell = a.grid[spot.r][spot.c];
    cell.b = { kind: 'stall' };
    note(ctx, `${why ? why + ': ' : ''}builds a stall (3 stone, 1 reed).`);
    if (a.flags.barnPending) {
      a.flags.barnPending = false;
      cell.b.kind = 'stable';
      note(ctx, 'Barn: the new stall is upgraded to a stable for free.');
    }
    if (owns(s, 'automa', 'workshop')) buildBordersFree(s, ctx, 2, 'Workshop');
  }

  function troughsAction(s, ctx) {
    const a = s.automa; const cost = troughWood(s);
    const max = Math.min(s.supply.troughs, freeTroughCells(a).length, 1 + Math.floor(a.res.wood / cost));
    const opts = []; for (let k = 1; k <= max; k++) opts.push(k);
    const { option: k } = pickBest(ctx, opts,
      (n) => quickDelta(s, (c) => { placeTroughs(c, n); c.automa.res.wood -= (n - 1) * cost; }),
      (n) => n);
    placeTroughs(s, k);
    a.res.wood -= (k - 1) * cost;
    note(ctx, `places ${plural(k, 'feeding trough')}${k > 1 ? ` (${(k - 1) * cost} wood)` : ' (free)'}.`);
  }

  function stableCostWood(s) { return owns(s, 'automa', 'sawmill') ? 4 : 5; }
  function upgradeTargets(s) {
    const spots = freeSpots(s, 'stall');
    const regular = spots.filter((p) => s.automa.grid[p.r][p.c].b.kind === 'stall');
    const special = spots.filter((p) => s.automa.grid[p.r][p.c].b.kind !== 'stall');
    return regular.concat(special);
  }
  function canUpgrade(s) {
    const a = s.automa;
    if (a.res.wood < stableCostWood(s) && a.res.stone < 5) return false;
    return upgradeTargets(s).some((p) => a.grid[p.r][p.c].b.kind === 'stall' || s.supply.stallTiles > 0);
  }
  function applyUpgrade(s, r, c, pay) {
    const a = s.automa; const cell = a.grid[r][c];
    if (pay === 'wood') a.res.wood -= stableCostWood(s); else a.res.stone -= 5;
    if (cell.b.kind === 'stall') { cell.b.kind = 'stable'; return; }
    s.buildings[cell.b.id].owner = null;
    s.supply.stallTiles--;
    cell.b = { kind: 'stable' };
  }
  function upgradeStables(s, ctx) {
    const a = s.automa; let done = 0;
    const tryUpgrade = (p, force) => {
      const b = a.grid[p.r][p.c].b;
      if (!b || !isStallTile(b)) return;
      if (b.kind !== 'stall' && s.supply.stallTiles <= 0) return;
      const opts = force ? [] : [null];
      if (a.res.wood >= stableCostWood(s)) opts.push('wood');
      if (a.res.stone >= 5) opts.push('stone');
      if (!opts.some((o) => o)) return;
      const { option } = pickBest(ctx, opts,
        (pay) => (pay ? quickDelta(s, (cc) => applyUpgrade(cc, p.r, p.c, pay)) : 0),
        (pay) => (pay ? a.res[pay] : -1));
      if (!option) return;
      const label = b.kind === 'stall' ? 'stall' : bname(b.id);
      applyUpgrade(s, p.r, p.c, option);
      done++;
      note(ctx, `upgrades a ${label} to a stable (${option === 'wood' ? stableCostWood(s) + ' wood' : '5 stone'}).`);
    };
    upgradeTargets(s).forEach((p) => tryUpgrade(p, false));
    if (!done) {
      for (const p of upgradeTargets(s)) { tryUpgrade(p, true); if (done) break; }
    }
  }

  // ------------------------------------------------------------------
  // Automa: special buildings
  // ------------------------------------------------------------------
  function effectiveCost(s, base) {
    const c = Object.assign({}, base);
    if (c.wood > 0 && owns(s, 'automa', 'sawmill')) c.wood -= 1;
    return c;
  }
  function canPay(a, c) {
    return (a.res.wood >= (c.wood || 0)) && (a.res.stone >= (c.stone || 0)) && (a.res.reed >= (c.reed || 0))
      && (a.animals.pig >= (c.pig || 0)) && (a.animals.cow >= (c.cow || 0));
  }
  function payCost(a, c) {
    a.res.wood -= c.wood || 0; a.res.stone -= c.stone || 0; a.res.reed -= c.reed || 0;
    a.animals.pig -= c.pig || 0; a.animals.cow -= c.cow || 0;
  }
  function costText(c) {
    const parts = [];
    ['wood', 'stone', 'reed', 'pig', 'cow'].forEach((k) => { if (c[k]) parts.push(`${c[k]} ${k}`); });
    return parts.join(', ') || 'free';
  }

  function prereqOK(s, id) {
    const a = s.automa;
    switch (id) {
      case 'duckPond': return unusedCells(a) >= 6;
      case 'fodderBeet': return ANIMALS.every((t) => a.animals[t] >= 2);
      case 'cottageExtension': return s.round === 1 && s.phase === 'work' && s.turn.automaTurns === 1;
      default: return true;
    }
  }

  function specialOptions(s, opts) {
    const a = s.automa; const out = [];
    BLD.list.forEach((b) => {
      const st = s.buildings[b.id];
      if (!st.inPlay || st.owner) return;
      if (!prereqOK(s, b.id)) return;
      const pays = [b.cost].concat(b.alt || []).map((c) => effectiveCost(s, c)).filter((c) => canPay(a, c));
      if (!pays.length) return;
      let spots = freeSpots(s, b.place, opts);
      if (!spots.length) return;
      if (EMPTY_PLACES.includes(b.place)) spots = [spots[0]];
      pays.forEach((pay) => spots.forEach((p) => out.push({ id: b.id, pay, r: p.r, c: p.c })));
    });
    return out;
  }

  function applySpecial(s, ctx, opt) {
    const a = s.automa; const cell = a.grid[opt.r][opt.c]; const old = cell.b;
    payCost(a, opt.pay);
    if (old) {
      if (old.kind === 'stall' || old.kind === 'stable') s.supply.stallTiles++;
      else if (old.id !== 'cottage' && s.buildings[old.id]) s.buildings[old.id].owner = null;
    }
    cell.b = { kind: 'special', id: opt.id };
    s.buildings[opt.id].owner = 'automa';
    const where = old ? ` (replacing the ${old.kind === 'special' ? bname(old.id) : old.kind})` : '';
    note(ctx, `builds ${bname(opt.id)} for ${costText(opt.pay)}${where}.`);
    onBuild(s, ctx, opt);
  }

  function onBuild(s, ctx, opt) {
    const a = s.automa; const id = opt.id; const name = bname(id);
    switch (id) {
      case 'shelter': gainAnimal(s, ctx, ANIMALS, name); break;
      case 'openStable': gainAnimal(s, ctx, ['cow', 'horse'], name); break;
      case 'barn': a.flags.barnPending = true; break;
      case 'cottageExtension': a.flags.cluster = true; break;
      case 'countryHouse': a.animals.cow++; note(ctx, `${name}: gains 1 cow.`); addExpansion(s, ctx); break;
      case 'cowStall':
      case 'pigStall': {
        const t = id === 'cowStall' ? 'cow' : 'pig';
        a.animals[t]++; note(ctx, `${name}: gains 1 ${t}.`);
        if (a.flags.barnPending) {
          a.flags.barnPending = false;
          const gain = s.supply.stallTiles > 0 ? quickDelta(s, (c) => { c.automa.grid[opt.r][opt.c].b = { kind: 'stable' }; }) : 0;
          if (gain > EPS) {
            s.buildings[id].owner = null; s.supply.stallTiles--;
            a.grid[opt.r][opt.c].b = { kind: 'stable' };
            note(ctx, `Barn: upgrades the ${name} to a stable for free (the ${name} returns to the supply).`);
          } else note(ctx, 'Barn: free upgrade declined (no points gained).');
        }
        break;
      }
      case 'duckPond': a.res.reed++; note(ctx, `${name}: gains 1 reed.`); break;
      case 'estate': a.animals.horse++; note(ctx, `${name}: gains 1 horse.`); break;
      case 'farmShop': gainResource(s, ctx, name); gainAnimal(s, ctx, ANIMALS, name); break;
      case 'feedStorehouse':
        if (placeTroughs(s, 1)) note(ctx, `${name}: places 1 free feeding trough.`);
        break;
      case 'fenceBuilder': {
        const max = maxFences(a); const opts = []; for (let k = 0; k <= max; k++) opts.push(k);
        const { option: k } = pickBest(ctx, opts, (n) => quickDelta(s, (c) => { c.automa.res.wood -= n; c.automa.borders -= n; c.automa.bordersBuilt += n; }), (n) => n);
        if (k) { a.res.wood -= k; a.borders -= k; a.bordersBuilt += k; note(ctx, `${name}: builds ${plural(k, 'border')} for ${k} wood.`); }
        break;
      }
      case 'flooringExpert': gainAnimal(s, ctx, ['pig', 'cow'], name); break;
      case 'fodderBeet': ANIMALS.forEach((t) => { a.animals[t]++; }); note(ctx, `${name}: gains 1 sheep, 1 pig, 1 cow and 1 horse.`); break;
      case 'hayRack': a.animals.sheep++; a.animals.cow++; a.animals.horse++; note(ctx, `${name}: gains 1 sheep, 1 cow and 1 horse.`); break;
      case 'inn': a.animals.horse++; note(ctx, `${name}: gains 1 horse.`); break;
      case 'materialsOutlet': a.res.wood += 4; a.res.stone += 3; note(ctx, `${name}: gains 4 wood and 3 stone.`); break;
      case 'reedHut': a.res.reed += 3; note(ctx, `${name}: gets the 3 reed back.`); break;
      case 'servantsHut': {
        buildBordersFree(s, ctx, 2, name);
        const cost = owns(s, 'automa', 'sawmill') ? 1 : 2;
        if (a.res.wood >= cost && s.supply.troughs > 0 && freeTroughCells(a).length) {
          const gain = quickDelta(s, (c) => { placeTroughs(c, 1); c.automa.res.wood -= cost; });
          if (gain > EPS) { placeTroughs(s, 1); a.res.wood -= cost; note(ctx, `${name}: pays ${cost} wood for 1 feeding trough.`); }
        }
        break;
      }
      case 'conservatory': {
        const opts = specialOptions(s, { adjTo: [opt.r, opt.c] });
        if (!opts.length) break;
        const { option, value } = pickBest(ctx, opts, (o) => fullDelta(s, (c, cx) => applySpecial(c, cx, o)));
        if (value > EPS) { note(ctx, `${name}: also builds an adjacent special building.`); applySpecial(s, ctx, option); }
        break;
      }
      default: break;
    }
  }

  function buildSpecial(s, ctx, opts) {
    const options = specialOptions(s, opts || {});
    if (!options.length) return null;
    const { option } = pickBest(ctx, options, (o) => fullDelta(s, (c, cx) => applySpecial(c, cx, o)));
    applySpecial(s, ctx, option);
    return option;
  }

  // ------------------------------------------------------------------
  // Automa: automatic building effects ("always activated")
  // ------------------------------------------------------------------
  function animalTraderLoop(s, ctx) {
    if (!owns(s, 'automa', 'animalTrader')) return;
    if (s.phase !== 'work' && s.phase !== 'extra') return;
    const a = s.automa;
    for (let guard = 0; guard < 30; guard++) {
      const opts = [];
      for (let i = 0; i < 4; i++) {
        for (let j = i + 1; j < 4; j++) {
          if (a.animals[ANIMALS[i]] < 1 || a.animals[ANIMALS[j]] < 1) continue;
          for (let k = 0; k < 4; k++) if (k !== i && k !== j) opts.push([ANIMALS[i], ANIMALS[j], ANIMALS[k]]);
        }
      }
      if (!opts.length) return;
      const { option, value } = pickBest(ctx, opts, (o) => quickDelta(s, (c) => {
        c.automa.animals[o[0]]--; c.automa.animals[o[1]]--; c.automa.animals[o[2]]++;
      }));
      if (value <= EPS) return;
      a.animals[option[0]]--; a.animals[option[1]]--; a.animals[option[2]]++;
      note(ctx, `Animal Trader: trades 1 ${option[0]} and 1 ${option[1]} for 1 ${option[2]}.`);
    }
  }

  function settle(s, ctx) {
    const a = s.automa;
    if (owns(s, 'automa', 'cattleMarket')) {
      while (a.res.reed > 0) { a.res.reed--; gainAnimal(s, ctx, ANIMALS, 'Cattle Market (1 reed)'); }
    }
    animalTraderLoop(s, ctx);
    if (owns(s, 'automa', 'assemblyHall')) {
      while (a.borders >= 2 && edgeFree(a) > 0) {
        a.borders--; s.bordersGivenToPlayer++;
        note(ctx, 'Assembly Hall: gives YOU 1 border (add it to your supply).');
        buildBordersFree(s, ctx, 1, 'Assembly Hall');
      }
    }
  }

  // ------------------------------------------------------------------
  // Automa: action execution and decision making
  // ------------------------------------------------------------------
  function canTake(s, id) {
    if (isOccupied(s, id)) return false;
    const a = s.automa;
    switch (id) {
      case 'fences': return maxFences(a) > 0;
      case 'walls': return maxWalls(a) > 0;
      case 'bres': return true;
      case 'expand': return (s.spaces.expand.goods.border || 0) > 0 || (s.supply.expansions > 0 && !owns(s, 'automa', 'cornerHouse'));
      case 'stall': return canBuildStall(s);
      case 'troughs': return s.supply.troughs > 0 && freeTroughCells(a).length > 0;
      case 'stables': return canUpgrade(s);
      case 'special': return specialOptions(s, {}).length > 0;
      default: return Object.values(s.spaces[id].goods).some((n) => n > 0);
    }
  }

  function doAutomaAction(s, id, ctx) {
    const a = s.automa;
    const g = id === 'special' ? null : s.spaces[id].goods;
    switch (id) {
      case 'sp':
      case 'wood3': {
        const n = g.wood || 0; a.res.wood += n; g.wood = 0;
        note(ctx, `takes ${plural(n, 'wood')}.`);
        if (id === 'sp') { s.startToken = 'automa'; note(ctx, 'takes the start player marker (from next round).'); }
        if (owns(s, 'automa', 'logHouse')) { /* scoring reads wood directly */ }
        break;
      }
      case 'stone1':
      case 'stone2': {
        const n = g.stone || 0; a.res.stone += n; g.stone = 0;
        note(ctx, `takes ${plural(n, 'stone')}.`);
        break;
      }
      case 'fences': {
        const n = maxFences(a);
        a.res.wood -= n; a.borders -= n; a.bordersBuilt += n;
        note(ctx, `builds ${plural(n, 'border')} for ${n} wood.`);
        break;
      }
      case 'walls': {
        const n = maxWalls(a); const cost = Math.max(0, n - 2) * 2;
        a.res.stone -= cost; a.borders -= n; a.bordersBuilt += n;
        note(ctx, `builds ${plural(n, 'border')}${cost ? ` for ${cost} stone` : ' for free'}.`);
        break;
      }
      case 'bres': {
        RES.forEach((k) => { a.res[k]++; });
        note(ctx, 'takes 1 wood, 1 stone and 1 reed.');
        if (owns(s, 'automa', 'homeDepot') && (s.spaces.wood3.goods.wood || 0) > 0) {
          s.spaces.wood3.goods.wood--; a.res.wood++;
          note(ctx, 'Home Depot: takes 1 wood from the 3 Wood space.');
        }
        break;
      }
      case 'expand': {
        const n = g.border || 0; g.border = 0;
        gainBorders(s, ctx, n);
        addExpansion(s, ctx);
        break;
      }
      case 'stall': buildStall(s, ctx); break;
      case 'troughs': troughsAction(s, ctx); break;
      case 'stables': upgradeStables(s, ctx); break;
      case 'special': buildSpecial(s, ctx, {}); break;
      default: {
        const taken = Object.assign({}, g);
        Object.keys(taken).forEach((k) => {
          if (k === 'reed') a.res.reed += taken[k];
          else if (ANIMALS.includes(k)) a.animals[k] += taken[k];
        });
        s.spaces[id].goods = {};
        note(ctx, `takes ${goodsText(taken)}.`);
      }
    }
    settle(s, ctx);
  }

  function spaceItems(s, id) {
    const a = s.automa; const g = id === 'special' ? {} : s.spaces[id].goods;
    switch (id) {
      case 'sp': case 'wood3': return g.wood || 0;
      case 'stone1': case 'stone2': return g.stone || 0;
      case 'fences': return maxFences(a);
      case 'walls': return maxWalls(a);
      case 'bres': return 3;
      case 'expand': return g.border || 0;
      default: return 0;
    }
  }

  function evaluateSpace(s, id) {
    const c = simClone(s); const ctx = mkCtx(null, true);
    const before = automaScore(s).total;
    doAutomaAction(c, id, ctx);
    return {
      id,
      delta: automaScore(c).total - before,
      items: spaceItems(s, id),
      preview: ctx.msgs.join(' '),
    };
  }

  function choosePair(s, pairIdx, avail, ctx) {
    const evals = avail.map((id) => evaluateSpace(s, id));
    if (evals.length === 1) return { id: evals[0].id, evals, reason: 'only available action in the pair' };
    let r;
    switch (pairIdx) {
      case 0:
        r = pickBest(ctx, evals, (e) => e.items, (e) => (e.id === 'sp' ? 1 : 0));
        return { id: r.option.id, evals, reason: r.tied > 1 ? 'tied on wood, takes the start player space' : 'more wood' };
      case 1:
        r = pickBest(ctx, evals, (e) => e.items);
        return { id: r.option.id, evals, reason: r.tied > 1 ? 'tied on stone, chosen at random' : 'more stone' };
      case 2:
        r = pickBest(ctx, evals, (e) => e.items);
        return { id: r.option.id, evals, reason: r.tied > 1 ? 'tied on borders built, chosen at random' : 'builds more borders' };
      case 3:
        r = pickBest(ctx, evals, (e) => e.delta, (e) => e.items);
        return { id: r.option.id, evals, reason: r.tied > 1 ? 'tied on points and items, chosen at random' : 'more points (then more items)' };
      default:
        r = pickBest(ctx, evals, (e) => e.delta);
        return { id: r.option.id, evals, reason: r.tied > 1 ? 'tied on points, chosen at random' : 'more points' };
    }
  }

  function resolveRow(s, which, rng) {
    const counts = rowCounts(s);
    const rows = [0, 1, 2, 3];
    const max = Math.max(...counts);
    const top = rows.filter((r) => counts[r] === max);
    if (top.length >= 2) {
      const row = pickRandom(rng, top);
      return { row, counts, which, tied: top, text: `Rows ${top.map((r) => r + 1).join(' and ')} tie for most borders (${max}); row ${row + 1} chosen at random as ${which}.` };
    }
    if (which === 'primary') return { row: top[0], counts, which, tied: [], text: `Row ${top[0] + 1} has the most borders (${max}) and is primary.` };
    const rest = rows.filter((r) => r !== top[0]);
    const second = Math.max(...rest.map((r) => counts[r]));
    const cands = rest.filter((r) => counts[r] === second);
    const row = pickRandom(rng, cands);
    const text = cands.length > 1
      ? `Rows ${cands.map((r) => r + 1).join(' and ')} tie for second most borders (${second}); row ${row + 1} chosen at random as secondary.`
      : `Row ${row + 1} has the second most borders (${second}) and is secondary.`;
    return { row, counts, which, tied: cands.length > 1 ? cands : [], text };
  }

  function automaTurn(s, rng, opts) {
    rng = rng || Math.random;
    const extra = !!(opts && opts.extra);
    if (!extra && !(s.phase === 'work' && s.turn.current === 'automa')) throw new Error('Not the Automa\'s turn');
    if (extra && !(s.phase === 'extra' && s.extraQueue[0] === 'automa')) throw new Error('No Automa extra action pending');
    const ctx = mkCtx(rng, false);
    const rec = { round: s.round, extra, rolls: [], chosen: null, slot: null, evals: [], reason: '', pass: false, result: [] };

    if (!ACTION_IDS.some((id) => canTake(s, id))) {
      rec.pass = true;
      log(s, 'automa', 'No action space is useful to the Automa; it passes.');
    } else {
      for (let guard = 0; guard < 1000; guard++) {
        const roll = d12(rng);
        const step = { roll };
        let pairIdx;
        if (roll <= 8) pairIdx = roll - 1;
        else {
          const which = roll <= 10 ? 'primary' : 'secondary';
          step.rowInfo = resolveRow(s, which, rng);
          pairIdx = step.rowInfo.row * 2 + (roll % 2 === 1 ? 0 : 1);
          step.side = roll % 2 === 1 ? 'left' : 'right';
        }
        step.pairIdx = pairIdx;
        step.pair = PAIRS[pairIdx];
        step.status = step.pair.map((id) => {
          const occ = isOccupied(s, id);
          return { id, occupied: occ, useful: !occ && canTake(s, id) };
        });
        rec.rolls.push(step);
        const avail = step.status.filter((x) => x.useful).map((x) => x.id);
        if (!avail.length) { step.reroll = true; continue; }
        const choice = choosePair(s, pairIdx, avail, ctx);
        rec.chosen = choice.id; rec.evals = choice.evals; rec.reason = choice.reason;
        break;
      }
      const slot = rec.chosen === 'special' ? freeSpecialSlot(s) : rec.chosen;
      rec.slot = slot;
      s.spaces[slot].occupant = 'automa';
      s.spaces[slot].extra = extra;
      const rollText = rec.rolls.map((r) => r.roll).join(' → ');
      log(s, 'automa', `${extra ? "Steward's Office extra action. " : ''}Rolled ${rollText}; takes ${SPACE_BY_ID[slot].name}.`);
      doAutomaAction(s, rec.chosen, ctx);
      rec.result = ctx.msgs.slice();
      flush(s, ctx, 'automa');
      timberShopCheck(s);
    }
    s.lastAutoma = rec;
    if (extra) advanceExtra(s);
    else { s.turn.placed.automa++; s.turn.automaTurns++; nextTurn(s); }
    return rec;
  }

  function timberShopCheck(s) {
    if (s.timberShopDone) return;
    if (!TOP_FOUR.every((id) => s.spaces[id].occupant)) return;
    s.timberShopDone = true;
    if (owns(s, 'automa', 'timberShop')) { s.automa.res.wood += 3; log(s, 'automa', 'Timber Shop: gains 3 wood.'); }
    if (owns(s, 'player', 'timberShop')) log(s, 'player', 'Timber Shop: take 3 wood from the general supply.');
  }

  // ------------------------------------------------------------------
  // Turn order
  // ------------------------------------------------------------------
  function nextTurn(s) {
    const t = s.turn; const cur = t.current; const oth = other(cur);
    if (t.placed[oth] < WORKERS) t.current = oth;
    else if (t.placed[cur] < WORKERS) t.current = cur;
    else endWorkPhase(s);
  }

  function endWorkPhase(s) {
    const order = [s.roundStarter, other(s.roundStarter)];
    s.extraQueue = order.filter((who) => owns(s, who, 'stewardsOffice'));
    s.turn.current = null;
    if (s.extraQueue.length) { s.phase = 'extra'; log(s, 'game', "All workers placed. Steward's Office extra actions."); } else enterBreeding(s);
  }

  function advanceExtra(s) {
    s.extraQueue.shift();
    if (!s.extraQueue.length) enterBreeding(s);
  }

  function enterBreeding(s) {
    s.phase = 'breeding';
    log(s, 'game', 'Work phase over. Workers return home. Breeding phase next.');
  }

  // ------------------------------------------------------------------
  // Player actions (the player's farm itself stays on the table)
  // ------------------------------------------------------------------
  function playerCanTake(s, id) {
    const playerTurn = (s.phase === 'work' && s.turn.current === 'player') || (s.phase === 'extra' && s.extraQueue[0] === 'player');
    if (!playerTurn) return false;
    if (id === 'special1' || id === 'special2') return !s.spaces[id].occupant;
    return !isOccupied(s, id);
  }

  function playerTakeSpace(s, id, details) {
    details = details || {};
    if (!playerCanTake(s, id)) throw new Error('You cannot take that space now');
    const extra = s.phase === 'extra';
    const slot = id === 'special' ? freeSpecialSlot(s) : id;
    const sp = s.spaces[slot];
    sp.occupant = 'player'; sp.extra = extra;
    const g = sp.goods;
    const msgs = [];
    switch (slot) {
      case 'sp': msgs.push(`take ${plural(g.wood || 0, 'wood')} and the start player marker (from next round).`); s.startToken = 'player'; sp.goods = {}; break;
      case 'wood3': case 'stone1': case 'stone2': msgs.push(`take ${goodsText(g)}.`); sp.goods = {}; break;
      case 'bres':
        msgs.push('take 1 wood, 1 stone and 1 reed.');
        if (owns(s, 'player', 'homeDepot') && (s.spaces.wood3.goods.wood || 0) > 0) {
          s.spaces.wood3.goods.wood--; msgs.push('Home Depot: also take 1 wood from the 3 Wood space.');
        }
        break;
      case 'expand': {
        msgs.push(`take ${plural(g.border || 0, 'border')}.`); sp.goods = {};
        if (details.expansion !== false && s.supply.expansions > 0 && !owns(s, 'player', 'cornerHouse')) {
          s.supply.expansions--; msgs.push('add 1 farm expansion.');
        }
        break;
      }
      case 'stall':
        if (s.supply.stallTiles > 0) { s.supply.stallTiles--; msgs.push('build 1 stall.'); } else msgs.push('(no stall tiles left in the supply).');
        break;
      case 'troughs': {
        const n = Math.max(1, Math.min(details.troughs || 1, s.supply.troughs));
        s.supply.troughs -= Math.min(n, s.supply.troughs);
        msgs.push(`place ${plural(n, 'feeding trough')}.`);
        break;
      }
      case 'special1': case 'special2':
        if (details.building) claimForPlayer(s, details.building, details, msgs);
        else msgs.push('build a special building.');
        break;
      case 'fences': case 'walls': msgs.push('place borders.'); break;
      case 'stables': msgs.push('upgrade stalls to stables.'); break;
      default:
        msgs.push(`take ${goodsText(g)}.`); sp.goods = {};
    }
    log(s, 'player', `${extra ? "Steward's Office: " : ''}You take ${SPACE_BY_ID[slot].name}. ${msgs.map(cap).join(' ')}`);
    timberShopCheck(s);
    if (extra) advanceExtra(s);
    else { s.turn.placed.player++; nextTurn(s); }
  }

  function claimForPlayer(s, id, details, msgs) {
    const st = s.buildings[id];
    if (!st || !st.inPlay || st.owner) throw new Error('That special building is not available');
    st.owner = 'player';
    msgs.push(`build ${bname(id)}.`);
    switch (id) {
      case 'openStable': {
        const rep = details.replaced || 'stall';
        if (rep === 'stall') { s.supply.stallTiles++; msgs.push('The replaced stall tile returns to the supply.'); } else if (s.buildings[rep]) { s.buildings[rep].owner = null; msgs.push(`${bname(rep)} returns to the supply.`); }
        break;
      }
      case 'materialsOutlet': s.supply.stallTiles++; msgs.push('The replaced stable returns to the supply as a stall.'); break;
      case 'countryHouse':
        if (s.supply.expansions > 0 && !owns(s, 'player', 'cornerHouse')) { s.supply.expansions--; msgs.push('Add 1 farm expansion.'); }
        break;
      case 'feedStorehouse':
        if (s.supply.troughs > 0) { s.supply.troughs--; msgs.push('Place 1 free feeding trough.'); }
        break;
      case 'servantsHut':
        if (details.trough && s.supply.troughs > 0) { s.supply.troughs--; msgs.push('Place 1 feeding trough (2 wood).'); }
        break;
      case 'conservatory':
        if (details.second) claimForPlayer(s, details.second, details.secondDetails || {}, msgs);
        break;
      default: break;
    }
  }

  function playerExtraSkip(s) {
    if (!(s.phase === 'extra' && s.extraQueue[0] === 'player')) throw new Error('No extra action pending');
    log(s, 'player', "You skip your Steward's Office action.");
    advanceExtra(s);
  }

  // Player's before-breeding effects that use the shared supply.
  function playerPreBreeding(s, what) {
    if (what === 'stall' && s.supply.stallTiles > 0) { s.supply.stallTiles--; log(s, 'player', 'Home Workshop: you build 1 stall.'); }
    if (what === 'trough' && s.supply.troughs > 0) { s.supply.troughs--; log(s, 'player', 'Joinery: you build 1 feeding trough.'); }
  }

  // ------------------------------------------------------------------
  // Breeding, end of round, end of game
  // ------------------------------------------------------------------
  function automaPreBreeding(s, ctx) {
    const a = s.automa;
    if (owns(s, 'automa', 'homeWorkshop') && canBuildStall(s)) buildStall(s, ctx, 'Home Workshop');
    if (owns(s, 'automa', 'joinery')) {
      const cost = owns(s, 'automa', 'sawmill') ? 1 : 2;
      if (a.res.wood >= cost && s.supply.troughs > 0 && freeTroughCells(a).length) {
        placeTroughs(s, 1); a.res.wood -= cost;
        note(ctx, `Joinery: builds 1 feeding trough for ${cost} wood.`);
      }
    }
    if (owns(s, 'automa', 'tradingStation')) {
      const pairs = [['wood', 'stone'], ['wood', 'reed'], ['stone', 'reed']].filter(([x, y]) => a.res[x] > 0 && a.res[y] > 0);
      const opts = [];
      pairs.forEach((p) => ANIMALS.forEach((t) => opts.push({ p, t })));
      if (opts.length) {
        const { option } = pickBest(ctx, opts,
          (o) => quickDelta(s, (c) => { c.automa.res[o.p[0]]--; c.automa.res[o.p[1]]--; c.automa.animals[o.t]++; }),
          (o) => a.res[o.p[0]] + a.res[o.p[1]]);
        a.res[option.p[0]]--; a.res[option.p[1]]--; a.animals[option.t]++;
        note(ctx, `Trading Station: pays 1 ${option.p[0]} and 1 ${option.p[1]} for 1 ${option.t}.`);
      }
    }
  }

  function automaBreed(s, ctx) {
    const a = s.automa; const min = owns(s, 'automa', 'fertilityCenter') ? 1 : 2;
    const born = [];
    ANIMALS.forEach((t) => { if (a.animals[t] >= min) { a.animals[t]++; born.push(t); } });
    note(ctx, born.length ? `breeding: gains 1 ${born.join(', 1 ')}.` : 'breeding: no newborns.');
    if (born.includes('horse') && owns(s, 'automa', 'ranch')) buildBordersFree(s, ctx, 1, 'Ranch');
    return born;
  }

  function resolveBreeding(s, rng) {
    if (s.phase !== 'breeding') throw new Error('Not in the breeding phase');
    const ctx = mkCtx(rng || Math.random, false);
    const before = Object.assign({}, s.automa.animals);
    automaPreBreeding(s, ctx);
    const born = automaBreed(s, ctx);
    if (owns(s, 'automa', 'stoneCarver') && s.automa.res.stone > 0) {
      s.automa.res.stone--; s.automa.stoneCarver++;
      note(ctx, `Stone Carver: places 1 stone on it (${s.automa.stoneCarver} total).`);
    }
    let extraBorn = null;
    if (s.round === ROUNDS && owns(s, 'automa', 'breedingStation')) {
      note(ctx, 'Breeding Station: an extra breeding phase.');
      automaPreBreeding(s, ctx);
      extraBorn = automaBreed(s, ctx);
    }
    s.lastBreeding = { round: s.round, before, born, extraBorn, msgs: ctx.msgs.slice() };
    flush(s, ctx, 'automa');
    if (s.round >= ROUNDS) {
      s.phase = 'gameover';
      log(s, 'game', `Game over. The Automa scores ${fmt(automaScore(s).total)} points.`);
    } else s.phase = 'roundEnd';
  }

  function nextRound(s) {
    if (s.phase !== 'roundEnd') throw new Error('The round is not over');
    s.round++;
    startRound(s);
  }

  function fmt(n) { return Number.isInteger(n) ? String(n) : n.toFixed(1); }

  function result(s, playerScore) {
    const automa = automaScore(s).total;
    if (playerScore == null || Number.isNaN(playerScore)) return null;
    if (playerScore > automa) return { winner: 'player', text: `You win, ${fmt(playerScore)} to ${fmt(automa)}.` };
    if (playerScore < automa) return { winner: 'automa', text: `The Automa wins, ${fmt(automa)} to ${fmt(playerScore)}.` };
    const winner = s.startPlayerRound1 === 'player' ? 'automa' : 'player';
    return { winner, text: `Tie at ${fmt(automa)}. ${winner === 'player' ? 'You win' : 'The Automa wins'} because ${winner === 'player' ? 'you were' : 'it was'} not start player in round 1.` };
  }

  // ------------------------------------------------------------------
  // Manual corrections (for anything the app cannot see on the table)
  // ------------------------------------------------------------------
  function adjust(s, path, delta) {
    const parts = path.split('.');
    let obj = s;
    for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
    const k = parts[parts.length - 1];
    const v = Math.max(0, (obj[k] || 0) + delta);
    obj[k] = v;
    log(s, 'game', `Manual correction: ${path} ${delta > 0 ? '+' : ''}${delta} (now ${v}).`);
  }

  function setPlayerBuilding(s, id, owned) {
    const st = s.buildings[id];
    if (!st || st.owner === 'automa') return;
    st.owner = owned ? 'player' : null;
    log(s, 'game', `Manual correction: ${bname(id)} ${owned ? 'marked as yours' : 'returned to the supply'}.`);
  }

  return {
    ANIMALS, RES, ROUNDS, WORKERS, SPACES, SPACE_BY_ID, PAIRS, PAIR_NAMES, MODES, DEFAULT_SCORING, BUILDINGS: BLD,
    mulberry32, newGame, drawBuildings, rowCounts, automaScore, animalBonus, buildingPoints,
    canTake, isOccupied, freeSpecialSlot, specialOptions, evaluateSpace,
    automaTurn, playerCanTake, playerTakeSpace, playerExtraSkip, playerPreBreeding,
    resolveBreeding, nextRound, result, adjust, setPlayerBuilding, owns, edgeCapacity, troughCount,
    goodsText, fmt, costText, bname,
  };
});
