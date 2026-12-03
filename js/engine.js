/*
 * Engine for EDP's solo rules for Agricola: All Creatures Big and Small.
 *
 * The engine owns all game state as a plain JSON object, so the UI can
 * save it and undo it, and the bot (js/bot.js) can copy it to simulate moves.
 *
 * The engine tracks the shared game board, the shared supply (expansions,
 * stall tiles, troughs, special buildings) and the opponent. The opponent is
 * either the Automa from EDP's solo rules (s.automa) or the strategic bot, whose farm (s.bot)
 * follows the full player rules. The player's farm (s.pf) is recorded only
 * when settings.recordFarm is on.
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
    const pf = s.pf; s.pf = null;
    const c = JSON.parse(JSON.stringify(s));
    s.log = log; s.lastAutoma = last; s.pf = pf;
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

  // ------------------------------------------------------------------
  // Sides. The farm rules (pastures, tasks, breeding, scoring) run for the
  // side in SIDE: 'player' uses s.pf, 'automa' uses s.bot (the strategic
  // bot's farm, present only when settings.opponent is 'bot'). The UI and
  // the player API run with the default side; the bot wraps its calls in
  // asSide('automa', fn). Messages written for the bot side go to
  // sideNotes instead of the log, because the bot writes its own summary.
  // ------------------------------------------------------------------
  let SIDE = 'player';
  let sideNotes = [];
  const farmOf = (s, who) => (who === 'automa' ? s.bot : s.pf);
  const F = (s) => farmOf(s, SIDE);
  function asSide(who, fn) {
    const prev = SIDE; SIDE = who;
    try { return fn(); } finally { SIDE = prev; }
  }
  function plog(s, text) {
    if (SIDE === 'player') log(s, 'player', text); else sideNotes.push(text);
  }
  function takeSideNotes() { const n = sideNotes; sideNotes = []; return n; }
  const currentSide = () => SIDE;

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
  function freeSpots(s, place, opts) { return spotsOn(s.automa, place, opts); }
  function spotsOn(a, place, opts) {
    const W = width(a); const out = [];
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

  function buildingPoints(s, b, r, c, farm) {
    const a = farm || s.automa;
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
        recordFarm: !!settings.recordFarm,
        opponent: settings.opponent === 'bot' ? 'bot' : 'edps',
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
      pf: settings.recordFarm ? newPlayerFarm() : null,
      bot: settings.opponent === 'bot' ? newPlayerFarm() : null,
      lastBot: null,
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
    log(s, 'game', `New game (${m.label}) against ${s.bot ? 'the strategic bot' : "the Automa (EDP's solo rules)"}. ${start === 'player' ? 'You are' : `The ${opponentName(s)} is`} start player.`);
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
      if (owns(s, 'automa', 'farmWell') && s.bot) {
        if (s.supply.troughs > 0) asSide('automa', () => pushTask(s, troughsTask('Farm Well: place 1 free feeding trough', 1, null, 1)));
      } else if (owns(s, 'automa', 'farmWell')) {
        const ctx = mkCtx(null, false);
        if (placeTroughs(s, 1)) note(ctx, 'Farm Well: places 1 free feeding trough.');
        flush(s, ctx, 'automa');
      }
      if (owns(s, 'player', 'farmWell') && s.pf) {
        if (s.supply.troughs > 0) pushTask(s, troughsTask('Farm Well: place 1 free feeding trough', 1, null, 1));
        else log(s, 'player', 'Farm Well: no feeding troughs left in the supply.');
      } else if (owns(s, 'player', 'farmWell')) {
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
        if (s.pf) pfGainBorders(s, 1, null);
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
    if (s.bot) throw new Error('The strategic bot plays this game; use the bot module.');
    if (pfBusy(s)) throw new Error('Finish the step on your farm first.');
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
    if (owns(s, 'automa', 'timberShop')) {
      (s.bot || s.automa).res.wood += 3; log(s, 'automa', 'Timber Shop: gains 3 wood.');
    }
    if (owns(s, 'player', 'timberShop')) {
      if (s.pf) { s.pf.res.wood += 3; log(s, 'player', 'Timber Shop: you gain 3 wood.'); } else log(s, 'player', 'Timber Shop: take 3 wood from the general supply.');
    }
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
    const playerTurn = (s.phase === 'work' && s.turn.current === SIDE) || (s.phase === 'extra' && s.extraQueue[0] === SIDE);
    if (!playerTurn || pfBusy(s) || (F(s) && F(s).tasks.length)) return false;
    if (id === 'special1' || id === 'special2') return !s.spaces[id].occupant;
    return !isOccupied(s, id);
  }

  function playerTakeSpace(s, id, details) {
    details = details || {};
    if (!playerCanTake(s, id)) throw new Error('You cannot take that space now');
    const extra = s.phase === 'extra';
    const slot = id === 'special' ? freeSpecialSlot(s) : id;
    const sp = s.spaces[slot];
    if (F(s) && details.building) {
      const chk = pfBuildable(s, details.building);
      if (!chk.ok) throw new Error(`${bname(details.building)}: ${chk.reason}`);
    }
    sp.occupant = SIDE; sp.extra = extra;
    if (F(s)) { pfTakeSpace(s, slot, sp, details, extra); return; }
    const g = sp.goods;
    const msgs = [];
    switch (slot) {
      case 'sp': msgs.push(`take ${plural(g.wood || 0, 'wood')} and the start player marker (from next round).`); s.startToken = SIDE; sp.goods = {}; break;
      case 'wood3': case 'stone1': case 'stone2': msgs.push(`take ${goodsText(g)}.`); sp.goods = {}; break;
      case 'bres':
        msgs.push('take 1 wood, 1 stone and 1 reed.');
        if (owns(s, SIDE, 'homeDepot') && (s.spaces.wood3.goods.wood || 0) > 0) {
          s.spaces.wood3.goods.wood--; msgs.push('Home Depot: also take 1 wood from the 3 Wood space.');
        }
        break;
      case 'expand': {
        msgs.push(`take ${plural(g.border || 0, 'border')}.`); sp.goods = {};
        if (details.expansion !== false && s.supply.expansions > 0 && !owns(s, SIDE, 'cornerHouse')) {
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
    plog(s, `${extra ? "Steward's Office: " : ''}You take ${SPACE_BY_ID[slot].name}. ${msgs.map(cap).join(' ')}`);
    timberShopCheck(s);
    if (extra) advanceExtra(s);
    else { s.turn.placed[SIDE]++; nextTurn(s); }
  }

  function pfTakeSpace(s, slot, sp, details, extra) {
    const pf = F(s); const g = sp.goods; const msgs = [];
    const takeGoods = () => {
      RES.forEach((k) => { if (g[k]) pf.res[k] += g[k]; });
      ANIMALS.forEach((k) => { if (g[k]) pf.animals[k] += g[k]; });
      sp.goods = {};
    };
    switch (slot) {
      case 'sp':
        msgs.push(`take ${plural(g.wood || 0, 'wood')} and the start player marker (from next round).`);
        s.startToken = SIDE; takeGoods(); break;
      case 'wood3': case 'stone1': case 'stone2': msgs.push(`take ${goodsText(g)}.`); takeGoods(); break;
      case 'bres':
        pf.res.wood++; pf.res.stone++; pf.res.reed++;
        msgs.push('take 1 wood, 1 stone and 1 reed.');
        if (owns(s, SIDE, 'homeDepot') && (s.spaces.wood3.goods.wood || 0) > 0) {
          s.spaces.wood3.goods.wood--; pf.res.wood++; msgs.push('Home Depot: also take 1 wood from the 3 Wood space.');
        }
        break;
      case 'expand': {
        const n = g.border || 0; sp.goods = {};
        msgs.push(`take ${plural(n, 'border')}.`);
        if (s.supply.expansions > 0 && !owns(s, SIDE, 'cornerHouse')) pushTask(s, { kind: 'expansion', label: 'Expand: add 1 farm expansion' });
        else msgs.push(owns(s, SIDE, 'cornerHouse') ? 'Corner House: no farm expansion.' : 'No farm expansions are left.');
        pfGainBorders(s, n, null);
        break;
      }
      case 'stall':
        msgs.push('build a stall.');
        pushTask(s, { kind: 'stall', cost: { stone: 3, reed: 1 }, label: 'Stall: build 1 stall' });
        if (owns(s, SIDE, 'workshop')) pushTask(s, bordersTask('Workshop: place up to 2 borders for free', 2, null, 2));
        break;
      case 'troughs':
        msgs.push('place feeding troughs.');
        pushTask(s, troughsTask('Feeding Troughs: place feeding troughs', 1, pfTroughCost(s), null));
        break;
      case 'fences': msgs.push('place borders.'); pushTask(s, bordersTask('Fences: place borders', 0, { wood: 1 }, null)); break;
      case 'walls': msgs.push('place borders.'); pushTask(s, bordersTask('Walls: place borders', 2, { stone: 2 }, null)); break;
      case 'stables':
        msgs.push('upgrade stalls to stables.');
        pushTask(s, { kind: 'stables', pay: pf.res.wood >= pfStableWood(s) || pf.res.stone < 5 ? 'wood' : 'stone', label: 'Stables: upgrade stalls to stables' });
        break;
      case 'special1': case 'special2':
        if (details.building) pfClaim(s, details.building, details, msgs);
        else msgs.push('build a special building (not recorded).');
        break;
      default: msgs.push(`take ${goodsText(g)}.`); takeGoods();
    }
    plog(s, `${extra ? "Steward's Office: " : ''}You take ${SPACE_BY_ID[slot].name}. ${msgs.map(cap).join(' ')}`);
    timberShopCheck(s);
    settleAnimals(s);
    pf.after = extra ? 'extra' : 'turn';
    afterTasks(s);
  }

  function claimForPlayer(s, id, details, msgs) {
    const st = s.buildings[id];
    if (!st || !st.inPlay || st.owner) throw new Error('That special building is not available');
    st.owner = SIDE;
    msgs.push(`build ${bname(id)}.`);
    switch (id) {
      case 'openStable': {
        const rep = details.replaced || 'stall';
        if (rep === 'stall') { s.supply.stallTiles++; msgs.push('The replaced stall tile returns to the supply.'); } else if (s.buildings[rep]) { s.buildings[rep].owner = null; msgs.push(`${bname(rep)} returns to the supply.`); }
        break;
      }
      case 'materialsOutlet': s.supply.stallTiles++; msgs.push('The replaced stable returns to the supply as a stall.'); break;
      case 'countryHouse':
        if (s.supply.expansions > 0 && !owns(s, SIDE, 'cornerHouse')) { s.supply.expansions--; msgs.push('Add 1 farm expansion.'); }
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
    if (!(s.phase === 'extra' && s.extraQueue[0] === SIDE)) throw new Error('No extra action pending');
    plog(s, "You skip your Steward's Office action.");
    advanceExtra(s);
  }

  // Player's before-breeding effects that use the shared supply.
  function playerPreBreeding(s, what) {
    if (F(s)) {
      if (s.phase !== 'breeding') throw new Error('Use this before the breeding phase is resolved.');
      if (pfBusy(s)) throw new Error('Finish the current step on your farm first.');
      const done = F(s).preDone || (F(s).preDone = {});
      if (done[what] === s.round) throw new Error('You already used that building this round.');
      if (what === 'stall' && owns(s, SIDE, 'homeWorkshop')) pushTask(s, { kind: 'stall', cost: { stone: 3, reed: 1 }, label: 'Home Workshop: you may build 1 stall' });
      else if (what === 'trough' && owns(s, SIDE, 'joinery')) pushTask(s, troughsTask(`Joinery: you may build 1 feeding trough for ${pfSawmill(s) ? 1 : 2} wood`, 0, { wood: pfSawmill(s) ? 1 : 2 }, 1));
      else if (what === 'trade' && owns(s, SIDE, 'tradingStation')) pushTask(s, { kind: 'trade', label: 'Trading Station: trade 2 building resources for 1 animal' });
      else throw new Error('You do not own that building.');
      done[what] = s.round;
      return;
    }
    if (what === 'stall' && s.supply.stallTiles > 0) { s.supply.stallTiles--; plog(s, 'Home Workshop: you build 1 stall.'); }
    if (what === 'trough' && s.supply.troughs > 0) { s.supply.troughs--; plog(s, 'Joinery: you build 1 feeding trough.'); }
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
    if (pfBusy(s)) throw new Error('Finish the step on your farm first.');
    if (s.bot && farmOf(s, 'automa').tasks.length) throw new Error('The bot has an open farm step.');
    if (s.bot) {
      s.lastBreeding = { round: s.round, before: Object.assign({}, s.bot.animals), born: [], extraBorn: null, msgs: [] };
      asSide('automa', () => pfBreedStart(s));
      if (s.pf) pfBreedStart(s);
      if (s.round >= ROUNDS) s.phase = 'gameover'; else s.phase = 'roundEnd';
      return;
    }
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
    if (F(s)) {
      pfBreedStart(s);
    }
    if (s.round >= ROUNDS) {
      s.phase = 'gameover';
      log(s, 'game', `Game over. The Automa scores ${fmt(automaScore(s).total)} points.`);
    } else s.phase = 'roundEnd';
  }

  function nextRound(s) {
    if (s.phase !== 'roundEnd') throw new Error('The round is not over');
    if (pfBusy(s)) throw new Error('Finish the step on your farm first.');
    s.round++;
    startRound(s);
  }

  function fmt(n) { return Number.isInteger(n) ? String(n) : n.toFixed(1); }

  const opponentName = (s) => (s.bot ? 'bot' : 'Automa');
  // The opponent's score: the Automa's score under EDP's solo rules, or the bot's farm score.
  function opponentScore(s) {
    return s.bot ? asSide('automa', () => pfScore(s)).total : automaScore(s).total;
  }

  function result(s, playerScore) {
    const automa = opponentScore(s); const name = `The ${opponentName(s)}`;
    if (playerScore == null || Number.isNaN(playerScore)) return null;
    if (playerScore > automa) return { winner: 'player', text: `You win, ${fmt(playerScore)} to ${fmt(automa)}.` };
    if (playerScore < automa) return { winner: 'automa', text: `${name} wins, ${fmt(automa)} to ${fmt(playerScore)}.` };
    const winner = s.startPlayerRound1 === 'player' ? 'automa' : 'player';
    return { winner, text: `Tie at ${fmt(automa)}. ${winner === 'player' ? 'You win' : `${name} wins`} because ${winner === 'player' ? 'you were' : 'it was'} not start player in round 1.` };
  }

  // ------------------------------------------------------------------
  // Player farm record (optional, settings.recordFarm)
  //
  // The farm is 3 rows high (row 0 borders the forest, row 2 the road).
  // grid[r][c] = { b, t } as for the Automa.
  // h[r][c]: border on the horizontal edge above row r (r = 0..3).
  // v[r][c]: border on the vertical edge left of column c (c = 0..W).
  // cols[c]: 'base' or 'exp' (farm expansion column).
  // tasks: placement steps the player must finish before play continues.
  // ------------------------------------------------------------------
  // Animal capacity of each building: a number = that many of one type;
  // an object = only those types. Buildings not listed hold no animals.
  const HOLD = {
    cottage: 1, halfTimbered: 2, shelter: 1, openStable: 5, animalTrader: 2, barn: 1, breedingStation: 2,
    byreDwelling: 4, cattleFarm: { cow: 3 }, cattleMarket: 2, conservatory: { sheep: 1 }, cornerHouse: 3,
    cottageExtension: 3, countryHouse: 3, cowStall: { cow: 3 }, dairyFarm: { cow: 2 }, estate: { horse: 2 },
    farmShop: { sheep: 1 }, feedingStation: 1, fenceBuilder: 1, homeDepot: { horse: 1 }, inn: { pig: 2 },
    largeExtension: 2, logHouse: 4, manor: 2, materialsOutlet: { horse: 1 }, office: { horse: 2 }, pen: 4,
    pigStall: { pig: 3 }, ranch: { horse: 2 }, reedHut: 3, servantsHut: 1, smallExtension: 2, stewardsOffice: 1,
    stud: { horse: 2 }, tradingStation: { cow: 1 }, wildBoarPen: { pig: 2 }, woodshop: 2, workshop: 1,
  };
  const COTTAGE_IDS = ['cottage', 'halfTimbered', 'byreDwelling', 'logHouse'];

  function newPlayerFarm() {
    return {
      res: { wood: 0, stone: 0, reed: 0 },
      borders: 9,
      animals: { sheep: 0, pig: 0, cow: 0, horse: 0 },
      grid: newGrid(),
      h: [0, 1, 2, 3].map(() => [false, false]),
      v: [0, 1, 2].map(() => [false, false, false]),
      cols: ['base', 'base'],
      expansions: 0,
      flags: { barnPending: false, cluster: false },
      stoneCarver: 0,
      tasks: [],
      after: null,
    };
  }

  const pfBusy = (s) => !!(s.pf && s.pf.tasks.length);
  const pfBordersBuilt = (pf) => pf.h.flat().filter(Boolean).length + pf.v.flat().filter(Boolean).length;
  const pfHasB = (pf, r, c) => r >= 0 && r < 3 && c >= 0 && c < width(pf) && !!pf.grid[r][c].b;
  function edgeClosed(pf, kind, r, c) {
    if (kind === 'h') return pf.h[r][c] || pfHasB(pf, r - 1, c) || pfHasB(pf, r, c);
    return pf.v[r][c] || pfHasB(pf, r, c - 1) || pfHasB(pf, r, c);
  }
  const pfSawmill = (s) => owns(s, SIDE, 'sawmill');
  const pfTroughCost = (s) => ({ wood: pfSawmill(s) ? 2 : 3 });
  const pfStableWood = (s) => (pfSawmill(s) ? 4 : 5);
  function refund(a, c) {
    if (!c) return;
    a.res.wood += c.wood || 0; a.res.stone += c.stone || 0; a.res.reed += c.reed || 0;
  }

  // Pastures, holding units and used spaces.
  function analyzeFarm(s, pf) {
    pf = pf || F(s);
    const who = pf === s.bot ? 'automa' : pf === s.pf ? 'player' : SIDE;
    const W = width(pf);
    const pastureOf = [0, 1, 2].map(() => Array(W).fill(-1));
    const seen = [0, 1, 2].map(() => Array(W).fill(false));
    const pastures = [];
    for (let r0 = 0; r0 < 3; r0++) {
      for (let c0 = 0; c0 < W; c0++) {
        if (seen[r0][c0] || pf.grid[r0][c0].b) continue;
        const cells = []; let enclosed = true; const stack = [[r0, c0]]; seen[r0][c0] = true;
        while (stack.length) {
          const [r, c] = stack.pop(); cells.push([r, c]);
          const steps = [
            ['h', r, c, r - 1, c], ['h', r + 1, c, r + 1, c],
            ['v', r, c, r, c - 1], ['v', r, c + 1, r, c + 1],
          ];
          steps.forEach(([k, er, ec, nr, nc]) => {
            if (edgeClosed(pf, k, er, ec)) return;
            if (nr < 0 || nr > 2 || nc < 0 || nc >= W) { enclosed = false; return; }
            if (!seen[nr][nc]) { seen[nr][nc] = true; stack.push([nr, nc]); }
          });
        }
        if (enclosed) {
          cells.forEach(([r, c]) => { pastureOf[r][c] = pastures.length; });
          pastures.push({ cells });
        }
      }
    }
    const units = []; const unitOf = [0, 1, 2].map(() => Array(W).fill(-1));
    const feedingStation = owns(s, who, 'feedingStation');
    pastures.forEach((p) => {
      p.troughs = p.cells.filter(([r, c]) => pf.grid[r][c].t).length;
      p.cap = 2 * p.cells.length * Math.pow(2, p.troughs) + (feedingStation && !p.troughs ? 1 : 0);
      p.cells.forEach(([r, c]) => { unitOf[r][c] = units.length; });
      units.push({ kind: 'pasture', mode: 'one', caps: [p.cap, p.cap, p.cap, p.cap], cells: p.cells, label: `Pasture (${plural(p.cells.length, 'space')})` });
    });
    const isUnused = (r, c) => !pf.grid[r][c].b && !pf.grid[r][c].t && pastureOf[r][c] < 0;
    const adjTo = (r, c, id) => neighbors(pf, r, c).some((n) => n.cell.b && n.cell.b.id === id);
    const hayrick = owns(s, who, 'hayrick');
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < W; c++) {
        const cell = pf.grid[r][c]; const m = cell.t ? 2 : 1;
        let u = null;
        if (cell.b) {
          const b = cell.b;
          if (b.kind === 'stall') u = { mode: 'one', caps: [3, 3, 3, 3].map((x) => x * m), label: 'Stall' };
          else if (b.kind === 'stable') {
            u = hayrick ? { mode: 'hayrick', big: 5 * m, small: 3 * m, caps: [5, 5, 5, 5].map((x) => x * m), label: 'Stable (Hayrick)' }
              : { mode: 'one', caps: [5, 5, 5, 5].map((x) => x * m), label: 'Stable' };
          } else if (b.id === 'rearingStation') u = { mode: 'each', caps: [m, m, m, m], rearing: true, label: bname(b.id) };
          else {
            const spec = HOLD[b.id];
            const caps = typeof spec === 'number' ? [spec, spec, spec, spec] : ANIMALS.map((t) => (spec && spec[t]) || 0);
            u = { mode: 'one', caps: caps.map((x) => x * m), label: b.id === 'cottage' ? 'Cottage' : bname(b.id), noScore: b.id === 'pen' };
          }
        } else if (pastureOf[r][c] < 0 && cell.t) {
          u = { mode: 'one', caps: [1, 1, 1, 1], label: 'Feeding trough (unenclosed)' };
        } else if (isUnused(r, c)) {
          const caps = [0, 0, 0, 0];
          if (owns(s, who, 'dogHouse') && r >= 1) caps[0] = 1;
          if (owns(s, who, 'wildBoarPen') && r === 0) caps[1] = 1;
          if (owns(s, who, 'dairyFarm') && adjTo(r, c, 'dairyFarm')) caps[2] = 2;
          if (owns(s, who, 'stud') && adjTo(r, c, 'stud')) caps[3] = 2;
          if (caps.some((x) => x > 0)) u = { mode: 'one', caps, label: 'Unused space (building effect)' };
        }
        if (u) { u.kind = u.kind || (cell.b ? 'building' : 'space'); u.cells = [[r, c]]; unitOf[r][c] = units.length; units.push(u); }
      }
    }
    const used = [0, 1, 2].map((r) => pf.grid[r].map((cell, c) => !isUnused(r, c)));
    let expansionsUsed = 0;
    pf.cols.forEach((k, c) => { if (k === 'exp' && [0, 1, 2].every((r) => used[r][c])) expansionsUsed++; });
    const unusedCount = used.flat().filter((x) => !x).length;
    return { W, pastureOf, pastures, units, unitOf, used, unusedCount, expansionsUsed };
  }

  // Largest number of animals (need = [sheep, pig, cow, horse]) the units can hold.
  function maxHoused(units, need) {
    const us = units.filter((u) => u.caps.some((x) => x > 0));
    const memo = new Map();
    const f = (i, d) => {
      const left = d[0] + d[1] + d[2] + d[3];
      if (i === us.length || !left) return 0;
      const key = i + ':' + d.join(',');
      if (memo.has(key)) return memo.get(key);
      const u = us[i]; let best = -1;
      const tryD = (nd, placed) => { const v = placed + f(i + 1, nd); if (v > best) best = v; };
      if (u.mode === 'each') {
        const nd = d.map((x, t) => x - Math.min(x, u.caps[t]));
        tryD(nd, left - sum(nd));
      } else {
        for (let t = 0; t < 4 && best < left; t++) {
          if (!d[t] || !u.caps[t]) continue;
          const k = Math.min(d[t], u.caps[t]); const nd = d.slice(); nd[t] -= k; tryD(nd, k);
        }
        if (u.mode === 'hayrick') {
          for (let a = 0; a < 4 && best < left; a++) {
            for (let b = a + 1; b < 4 && best < left; b++) {
              if (!d[a] || !d[b]) continue;
              const nd = d.slice(); const ka = Math.min(d[a], u.small); const kb = Math.min(d[b], u.small);
              nd[a] -= ka; nd[b] -= kb; tryD(nd, ka + kb);
            }
          }
        }
        if (best < 0) best = f(i + 1, d);
      }
      memo.set(key, best);
      return best;
    };
    return f(0, need.slice());
  }

  // Do the animals fit? Also works out which animals must go in the Pen
  // (they do not score), choosing the fewest points lost.
  function pfFit(s, counts, opts) {
    const pf = F(s); counts = counts || pf.animals; opts = opts || {};
    const an = opts.an || analyzeFarm(s);
    let units = an.units;
    if (opts.breeding) units = units.filter((u) => !u.rearing);
    const need = ANIMALS.map((t) => counts[t]);
    const total = sum(need);
    const housed = maxHoused(units, need);
    const pen = units.find((u) => u.noScore);
    let penned = null;
    if (pen && housed === total) {
      const scoring = units.filter((u) => !u.noScore);
      if (maxHoused(scoring, need) < total) {
        let bestLoss = Infinity;
        ANIMALS.forEach((t, i) => {
          for (let k = 1; k <= Math.min(need[i], pen.caps[i]); k++) {
            const nd = need.slice(); nd[i] -= k;
            if (maxHoused(scoring, nd) === total - k) {
              const loss = counts[t] + animalBonus(t, counts[t]) - (counts[t] - k) - animalBonus(t, counts[t] - k);
              if (loss < bestLoss) { bestLoss = loss; penned = { type: t, n: k }; }
              break;
            }
          }
        });
      }
    }
    return { total, housed, fits: housed === total, over: total - housed, penned };
  }

  function pfScore(s) {
    const pf = F(s);
    const an = analyzeFarm(s);
    const penCell = cellsOf(pf).find((x) => x.cell.b && x.cell.b.id === 'pen');
    const inPen = (penCell && penCell.cell.a) || {};
    const un = unplacedOf(pf);
    const penType = ANIMALS.find((t) => inPen[t] > 0);
    const total = sum(ANIMALS.map((t) => pf.animals[t]));
    const over = sum(un.map((x) => Math.max(0, x)));
    const fit = {
      total, housed: total - over, fits: over === 0, over,
      unplaced: ANIMALS.reduce((o, t, i) => Object.assign(o, { [t]: Math.max(0, un[i]) }), {}),
      penned: penType ? { type: penType, n: inPen[penType] } : null,
    };
    const perType = {}; let animals = 0; let bonus = 0;
    ANIMALS.forEach((t) => {
      const count = pf.animals[t];
      const scored = count - (inPen[t] || 0);
      const bn = animalBonus(t, scored);
      perType[t] = { count, scored, bonus: bn };
      animals += scored; bonus += bn;
    });
    let buildings = 0; const buildingList = [];
    cellsOf(pf).forEach(({ r, c, cell }) => {
      if (!cell.b) return;
      const p = buildingPoints(s, cell.b, r, c, pf);
      buildings += p; buildingList.push({ r, c, b: cell.b, points: p });
    });
    const expansions = 4 * an.expansionsUsed;
    return {
      perType, animals, bonus, buildings, buildingList, expansions, expansionsUsed: an.expansionsUsed,
      expansionsTotal: pf.expansions, total: animals + bonus + buildings + expansions, fit, an,
    };
  }

  // ---- Animal layout -------------------------------------------------
  // Each farm space stores the animals standing on it: cell.a = { sheep: 2 }.
  // A pasture's animals are spread over its spaces. pf.animals holds the
  // totals the player owns; animals not on any space are "unplaced".
  function unitOptions(u, d) {
    const out = [];
    if (u.mode === 'each') {
      const take = [0, 1, 2, 3].map((t) => Math.min(d[t], u.caps[t]));
      if (sum(take)) out.push(take);
      return out;
    }
    for (let t = 0; t < 4; t++) {
      if (!d[t] || !u.caps[t]) continue;
      const take = [0, 0, 0, 0]; take[t] = Math.min(d[t], u.caps[t]); out.push(take);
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
  }

  // Best assignment of animals to holdings: most animals housed, then the
  // fewest in holdings whose animals do not score (the Pen).
  function solveAssign(units, need) {
    const memo = new Map();
    const val = (u, take) => { const n = sum(take); return n * 1000 + (u.noScore ? 0 : n); };
    const f = (i, d) => {
      if (i === units.length || !(d[0] + d[1] + d[2] + d[3])) return 0;
      const key = i + ':' + d.join(',');
      if (memo.has(key)) return memo.get(key);
      let best = f(i + 1, d);
      for (const take of unitOptions(units[i], d)) {
        const v = val(units[i], take) + f(i + 1, d.map((x, t) => x - take[t]));
        if (v > best) best = v;
      }
      memo.set(key, best);
      return best;
    };
    const total = f(0, need.slice());
    const assign = []; let d = need.slice();
    for (let i = 0; i < units.length; i++) {
      const target = f(i, d); let chosen = [0, 0, 0, 0];
      if (f(i + 1, d) !== target) {
        for (const take of unitOptions(units[i], d)) {
          if (val(units[i], take) + f(i + 1, d.map((x, t) => x - take[t])) === target) { chosen = take; break; }
        }
      }
      assign.push(chosen); d = d.map((x, t) => x - chosen[t]);
    }
    return { housed: Math.floor(total / 1000), assign };
  }

  const cellA = (cell) => { if (!cell.a) cell.a = {}; return cell.a; };
  function unitContent(pf, u) {
    const c = [0, 0, 0, 0];
    u.cells.forEach(([r, cc]) => { const a = pf.grid[r][cc].a || {}; ANIMALS.forEach((t, i) => { c[i] += a[t] || 0; }); });
    return c;
  }
  function placedTotals(pf) {
    const c = [0, 0, 0, 0];
    pf.grid.flat().forEach((cell) => { const a = cell.a || {}; ANIMALS.forEach((t, i) => { c[i] += a[t] || 0; }); });
    return c;
  }
  function unplacedOf(pf) { const p = placedTotals(pf); return ANIMALS.map((t, i) => pf.animals[t] - p[i]); }
  const unplacedCount = (pf) => sum(unplacedOf(pf).map((x) => Math.max(0, x)));

  function removeFromUnit(pf, u, i, n) {
    const t = ANIMALS[i];
    while (n > 0) {
      const cells = u.cells.map(([r, c]) => pf.grid[r][c]).filter((cell) => cell.a && cell.a[t] > 0)
        .sort((x, y) => y.a[t] - x.a[t]);
      if (!cells.length) return;
      cells[0].a[t]--; if (!cells[0].a[t]) delete cells[0].a[t];
      n--;
    }
  }
  function fillUnit(pf, u, take) {
    ANIMALS.forEach((t, i) => {
      for (let n = take[i]; n > 0; n--) {
        const cells = u.cells.map(([r, c]) => pf.grid[r][c]);
        const total = (cell) => sum(ANIMALS.map((x) => (cell.a && cell.a[x]) || 0));
        const cell = cells.reduce((m, x) => (total(x) < total(m) ? x : m), cells[0]);
        const a = cellA(cell); a[t] = (a[t] || 0) + 1;
      }
    });
  }

  // The largest valid part of a holding's content (one type, capacity...).
  function unitValidTake(u, cont) {
    const present = [0, 1, 2, 3].filter((i) => cont[i] > 0).sort((a, b) => cont[b] - cont[a]);
    if (u.mode === 'each') return cont.map((x, i) => Math.min(x, u.caps[i]));
    const out = [0, 0, 0, 0];
    const allowed = present.filter((i) => u.caps[i] > 0);
    if (!allowed.length) return out;
    if (u.mode === 'hayrick' && allowed.length >= 2) {
      const [a, b] = allowed;
      const two = Math.min(cont[a], u.small) + Math.min(cont[b], u.small);
      if (two > Math.min(cont[a], u.big)) { out[a] = Math.min(cont[a], u.small); out[b] = Math.min(cont[b], u.small); return out; }
    }
    const t = allowed[0];
    out[t] = Math.min(cont[t], u.mode === 'hayrick' ? u.big : u.caps[t]);
    return out;
  }

  function capRuleText(u) {
    if (u.mode === 'each') return `up to ${u.caps[0]} of each type`;
    if (u.mode === 'hayrick') return `up to ${u.big} of one type, or ${u.small} each of two types`;
    const types = ANIMALS.filter((t, i) => u.caps[i] > 0);
    if (types.length === 4) return `up to ${u.caps[0]} animals of one type`;
    return types.map((t) => `up to ${u.caps[ANIMALS.indexOf(t)]} ${t}`).join(' or ');
  }

  // Room left in a holding for type i, given what it holds now.
  function spareFor(u, cont, i) {
    if (!u.caps[i]) return 0;
    const others = [0, 1, 2, 3].filter((j) => j !== i && cont[j] > 0);
    if (u.mode === 'each') return u.caps[i] - cont[i];
    if (u.mode === 'hayrick') {
      if (!others.length) return u.big - cont[i];
      if (others.length === 1 && cont[others[0]] <= u.small) return Math.max(0, u.small - cont[i]);
      return 0;
    }
    return others.length ? 0 : u.caps[i] - cont[i];
  }

  function greedyPlace(pf, units, un) {
    const order = [0, 1, 2, 3].filter((i) => un[i] > 0).sort((a, b) => un[b] - un[a]);
    order.forEach((i) => {
      for (let guard = 0; un[i] > 0 && guard < 50; guard++) {
        const cands = units.map((u) => ({ u, cont: unitContent(pf, u) })).map((x) => Object.assign(x, { spare: spareFor(x.u, x.cont, i) }))
          .filter((x) => x.spare > 0);
        if (!cands.length) return;
        const rank = (x) => (x.u.noScore ? 2 : 0) + (x.cont[i] > 0 ? 0 : 1);
        cands.sort((a, b) => rank(a) - rank(b)
          || ((a.spare >= un[i]) === (b.spare >= un[i]) ? (a.spare >= un[i] ? a.spare - b.spare : b.spare - a.spare) : (a.spare >= un[i] ? -1 : 1)));
        const x = cands[0]; const k = Math.min(x.spare, un[i]);
        const take = [0, 0, 0, 0]; take[i] = k;
        fillUnit(pf, x.u, take); un[i] -= k;
      }
    });
  }

  // Make the layout valid, then put unplaced animals on the farm. Animals are
  // rearranged only when that houses every animal. opts.lock: cells to keep.
  function settleAnimals(s, opts) {
    const pf = F(s); if (!pf) return;
    opts = opts || {};
    const an = analyzeFarm(s);
    for (let r = 0; r < 3; r++) for (let c = 0; c < an.W; c++) if (an.unitOf[r][c] < 0 && pf.grid[r][c].a) pf.grid[r][c].a = {};
    an.units.forEach((u) => {
      const cont = unitContent(pf, u); const ok = unitValidTake(u, cont);
      cont.forEach((x, i) => { if (x > ok[i]) removeFromUnit(pf, u, i, x - ok[i]); });
    });
    unplacedOf(pf).forEach((x, i) => {
      let n = -x;
      if (n <= 0) return;
      const holders = an.units.filter((u) => unitContent(pf, u)[i] > 0)
        .sort((a, b) => (b.noScore ? 1 : 0) - (a.noScore ? 1 : 0) || unitContent(pf, a)[i] - unitContent(pf, b)[i]);
      for (const u of holders) { if (n <= 0) break; const k = Math.min(n, unitContent(pf, u)[i]); removeFromUnit(pf, u, i, k); n -= k; }
    });
    const locked = (u) => !!opts.lock && u.cells.some(([r, c]) => opts.lock.some(([lr, lc]) => lr === r && lc === c));
    const free = an.units.filter((u) => !locked(u));
    let un = unplacedOf(pf);
    if (sum(un.map((x) => Math.max(0, x))) > 0) greedyPlace(pf, free, un.map((x) => Math.max(0, x)));
    un = unplacedOf(pf);
    if (sum(un.map((x) => Math.max(0, x))) > 0) {
      const lockedCont = [0, 0, 0, 0];
      an.units.filter(locked).forEach((u) => unitContent(pf, u).forEach((x, i) => { lockedCont[i] += x; }));
      const need = ANIMALS.map((t, i) => Math.max(0, pf.animals[t] - lockedCont[i]));
      const ordered = free.slice().sort((a, b) => (a.noScore ? 1 : 0) - (b.noScore ? 1 : 0));
      const sol = solveAssign(ordered, need);
      if (sol.housed === sum(need)) {
        ordered.forEach((u) => u.cells.forEach(([r, c]) => { pf.grid[r][c].a = {}; }));
        ordered.forEach((u, k) => fillUnit(pf, u, sol.assign[k]));
        if (!opts.quiet) plog(s, 'Your animals are rearranged to make room.');
      }
    }
  }

  // Rearrange every animal for the best fit.
  function pfAutoArrange(s) {
    const pf = F(s); const an = analyzeFarm(s);
    const ordered = an.units.slice().sort((a, b) => (a.noScore ? 1 : 0) - (b.noScore ? 1 : 0));
    const sol = solveAssign(ordered, ANIMALS.map((t) => pf.animals[t]));
    pf.grid.flat().forEach((cell) => { cell.a = {}; });
    ordered.forEach((u, k) => fillUnit(pf, u, sol.assign[k]));
    plog(s, 'You rearrange your animals.');
    checkCapacity(s);
  }

  // The holding that contains space (r, c), with its current animals.
  function holdingAt(s, r, c) {
    const an = analyzeFarm(s); const ui = an.unitOf[r][c];
    if (ui < 0) return null;
    const u = an.units[ui];
    const cont = unitContent(F(s), u);
    return { unit: u, content: cont, rule: capRuleText(u), contentText: animalsText(cont) };
  }

  function animalsText(arr) {
    const parts = ANIMALS.map((t, i) => (arr[i] ? plural(arr[i], t) : null)).filter(Boolean);
    return parts.length ? parts.join(', ') : 'no animals';
  }

  // The player sets the animals in one holding. Animals of that type are
  // taken from elsewhere on the farm if needed; animals moved out are placed
  // in free room elsewhere.
  function pfSetHolding(s, r, c, want) {
    const pf = F(s); const h = holdingAt(s, r, c);
    if (!h) throw new Error('This space cannot hold animals.');
    const u = h.unit;
    const w = ANIMALS.map((t) => Math.max(0, Math.floor(+(want[t] || 0))));
    const ok = unitValidTake(u, w);
    if (ok.some((x, i) => x !== w[i])) throw new Error(`This ${u.kind === 'pasture' ? 'pasture' : 'holding'} can take ${capRuleText(u)}.`);
    ANIMALS.forEach((t, i) => { if (w[i] > pf.animals[t]) throw new Error(`You have only ${plural(pf.animals[t], t)}.`); });
    u.cells.forEach(([rr, cc]) => { pf.grid[rr][cc].a = {}; });
    const an = analyzeFarm(s); const self = an.unitOf[r][c];
    const un = unplacedOf(pf);
    ANIMALS.forEach((t, i) => {
      let n = w[i] - un[i];
      if (n <= 0) return;
      const holders = an.units.filter((x, k) => k !== self && unitContent(pf, x)[i] > 0)
        .sort((a, b) => unitContent(pf, a)[i] - unitContent(pf, b)[i]);
      for (const x of holders) { if (n <= 0) break; const k = Math.min(n, unitContent(pf, x)[i]); removeFromUnit(pf, x, i, k); n -= k; }
    });
    fillUnit(pf, u, w);
    settleAnimals(s, { lock: u.cells });
    plog(s, `You move animals: ${u.label} now holds ${animalsText(w)}.`);
    checkCapacity(s);
  }

  // ---- Tasks -------------------------------------------------------
  function pushTask(s, t, front) {
    const task = Object.assign({ placed: [], paid: 0 }, t);
    if (front && F(s).tasks.length) F(s).tasks.splice(1, 0, task); else F(s).tasks.push(task);
  }
  const bordersTask = (label, free, cost, max) => ({ kind: 'borders', label, free, cost, max });
  const troughsTask = (label, free, cost, max) => ({ kind: 'troughs', label, free, cost, max });

  // Run after the task queue changes. Checks capacity, then lets play continue.
  function afterTasks(s) {
    const pf = F(s);
    for (let guard = 0; guard < 10; guard++) {
      if (pf.tasks.length) return;
      settleAnimals(s);
      if (unplacedCount(pf) > 0) { pushTask(s, { kind: 'release', label: 'Return animals' }); return; }
      const after = pf.after; pf.after = null;
      if (after === 'turn') { s.turn.placed[SIDE]++; nextTurn(s); return; }
      if (after === 'extra') { advanceExtra(s); return; }
      if (after === 'breed2') { pf.after = 'carver'; pfBreedOnce(s, 'Breeding Station (extra breeding)'); continue; }
      if (after === 'carver') {
        if (owns(s, SIDE, 'stoneCarver') && pf.res.stone > 0) pushTask(s, { kind: 'carver', label: 'Stone Carver' });
        continue;
      }
      return;
    }
  }
  function finishTask(s) { F(s).tasks.shift(); afterTasks(s); }
  function checkCapacity(s) { if (F(s) && !F(s).tasks.length) afterTasks(s); }

  function pfGain(s, t, n, why) {
    F(s).animals[t] += n;
    plog(s, `${why ? why + ': ' : ''}you gain ${n} ${t}.`);
  }

  function pfGainBorders(s, n, why) {
    if (!n) return;
    F(s).borders += n;
    if (owns(s, SIDE, 'woodshop')) pushTask(s, bordersTask(`Woodshop: you may build the ${plural(n, 'new border')} for free`, n, null, n));
    if (why) plog(s, `${why}: you gain ${plural(n, 'border')}.`);
  }

  function taskSpots(s, t) {
    const pf = F(s); const out = [];
    if (t.kind === 'building') {
      const b = BLD.byId[t.id];
      let opts;
      if (t.adjToId) {
        const at = cellsOf(pf).find((x) => x.cell.b && x.cell.b.id === t.adjToId);
        if (at) opts = { adjTo: [at.r, at.c] };
      }
      return spotsOn(pf, b.place, opts);
    }
    if (t.kind === 'stall') {
      if (t.firm) return cellsOf(pf).filter((x) => x.cell.t && !x.cell.b).map(({ r, c }) => ({ r, c }));
      return spotsOn(pf, 'empty');
    }
    if (t.kind === 'stables') return cellsOf(pf).filter((x) => x.cell.b && x.cell.b.kind === 'stall').map(({ r, c }) => ({ r, c }));
    if (t.kind === 'troughs') return cellsOf(pf).filter((x) => !x.cell.t).map(({ r, c }) => ({ r, c }));
    if (t.kind === 'move') {
      const movable = (b) => !!b && (b.kind === 'stall' || b.kind === 'stable' || b.id === 'cowStall' || b.id === 'pigStall');
      if (!t.from) return cellsOf(pf).filter((x) => (t.what === 'stall' ? movable(x.cell.b) : x.cell.t)).map(({ r, c }) => ({ r, c }));
      return cellsOf(pf).filter((x) => (t.what === 'stall' ? !x.cell.b : !x.cell.t)).map(({ r, c }) => ({ r, c }));
    }
    return out;
  }

  function placeBuildingTile(s, r, c, id) {
    const pf = F(s); const cell = pf.grid[r][c]; const old = cell.b;
    if (old) {
      if (old.kind === 'stall' || old.kind === 'stable') s.supply.stallTiles++;
      else if (old.id !== 'cottage' && s.buildings[old.id]) s.buildings[old.id].owner = null;
    }
    cell.b = { kind: 'special', id };
    return old;
  }

  function insertColumn(pf, side) {
    if (side === 'left') {
      pf.grid.forEach((row) => row.unshift({ b: null, t: false }));
      pf.h.forEach((row) => row.unshift(false));
      pf.v.forEach((row) => row.unshift(false));
      pf.cols.unshift('exp');
    } else {
      pf.grid.forEach((row) => row.push({ b: null, t: false }));
      pf.h.forEach((row) => row.push(false));
      pf.v.forEach((row) => row.push(false));
      pf.cols.push('exp');
    }
    pf.expansions++;
  }

  // Player taps an edge while a border task is active.
  function pfEdge(s, kind, r, c) {
    pfEdgeInner(s, kind, r, c);
    settleAnimals(s);
  }
  function pfEdgeInner(s, kind, r, c) {
    const pf = F(s); const t = pf.tasks[0];
    if (!t || t.kind !== 'borders') throw new Error('Tap edges only while placing borders.');
    const arr = kind === 'h' ? pf.h : pf.v;
    const idx = t.placed.findIndex((p) => p.kind === kind && p.r === r && p.c === c);
    if (idx >= 0) {
      t.placed.splice(idx, 1); arr[r][c] = false; pf.borders++;
      const needPaid = Math.max(0, t.placed.length - t.free);
      if (t.paid > needPaid) { refund(pf, t.cost); t.paid--; }
      return;
    }
    if (arr[r][c]) throw new Error('There is already a border on that edge.');
    if (edgeClosed(pf, kind, r, c)) throw new Error('A building wall already closes that edge.');
    if (pf.borders <= 0) throw new Error('You have no borders left in your supply.');
    if (t.max != null && t.placed.length >= t.max) throw new Error(`You can place at most ${plural(t.max, 'border')} here.`);
    const mustPay = t.placed.length >= t.free;
    if (mustPay) {
      if (!t.cost) throw new Error('No more free borders.');
      if (!canPay(pf, t.cost)) throw new Error(`You cannot pay ${costText(t.cost)} for another border.`);
      payCost(pf, t.cost); t.paid++;
    }
    arr[r][c] = true; pf.borders--;
    t.placed.push({ kind, r, c });
  }

  // Player taps a farm space while a task is active.
  function pfCell(s, r, c) {
    pfCellInner(s, r, c);
    settleAnimals(s);
  }
  function pfCellInner(s, r, c) {
    const pf = F(s); const t = pf.tasks[0];
    if (!t) throw new Error('No farm task is active. Turn on "Edit farm" to change the farm directly.');
    const cell = pf.grid[r][c];
    const here = (p) => p.r === r && p.c === c;
    const valid = () => taskSpots(s, t).some(here);
    switch (t.kind) {
      case 'troughs': {
        const idx = t.placed.findIndex(here);
        if (idx >= 0) {
          t.placed.splice(idx, 1); cell.t = false; s.supply.troughs++;
          const needPaid = Math.max(0, t.placed.length - t.free);
          if (t.paid > needPaid) { refund(pf, t.cost); t.paid--; }
          return;
        }
        if (cell.t) throw new Error('That space already has a feeding trough.');
        if (s.supply.troughs <= 0) throw new Error('No feeding troughs are left in the supply.');
        if (t.max != null && t.placed.length >= t.max) throw new Error(`You can place at most ${plural(t.max, 'feeding trough')} here.`);
        if (t.placed.length >= t.free) {
          if (!t.cost) throw new Error('No more free feeding troughs.');
          if (!canPay(pf, t.cost)) throw new Error(`You cannot pay ${costText(t.cost)} for another feeding trough.`);
          payCost(pf, t.cost); t.paid++;
        }
        cell.t = true; s.supply.troughs--; t.placed.push({ r, c });
        return;
      }
      case 'stall': {
        if (t.placed.length && here(t.placed[0])) {
          const p = t.placed.pop();
          cell.b = null; s.supply.stallTiles++; refund(pf, t.cost);
          if (p.barn) pf.flags.barnPending = true;
          if (p.trough) { cell.t = true; s.supply.troughs--; }
          return;
        }
        if (t.placed.length) throw new Error('You already built the stall. Tap it again to take it back.');
        if (!valid()) throw new Error(t.firm ? 'Choose a feeding trough that is not on a building.' : 'You cannot build a stall on that space.');
        if (s.supply.stallTiles <= 0) throw new Error('No stall tiles are left in the supply.');
        if (!canPay(pf, t.cost)) throw new Error(`You cannot pay ${costText(t.cost)}.`);
        payCost(pf, t.cost); s.supply.stallTiles--;
        const p = { r, c, barn: false, trough: false };
        if (t.firm) { cell.t = false; s.supply.troughs++; p.trough = true; }
        cell.b = { kind: 'stall' };
        if (pf.flags.barnPending) { pf.flags.barnPending = false; cell.b.kind = 'stable'; p.barn = true; }
        t.placed.push(p);
        return;
      }
      case 'stables': {
        const idx = t.placed.findIndex(here);
        if (idx >= 0) {
          const p = t.placed.splice(idx, 1)[0];
          cell.b = { kind: 'stall' }; refund(pf, p.pay);
          return;
        }
        if (!valid()) throw new Error('Tap one of your regular stalls to upgrade it.');
        const pay = t.pay === 'stone' ? { stone: 5 } : { wood: pfStableWood(s) };
        if (!canPay(pf, pay)) throw new Error(`You cannot pay ${costText(pay)}. Switch the payment or press Done.`);
        payCost(pf, pay); cell.b = { kind: 'stable' }; t.placed.push({ r, c, pay });
        return;
      }
      case 'building': {
        if (!valid()) throw new Error(`${bname(t.id)} cannot go on that space.`);
        const old = placeBuildingTile(s, r, c, t.id);
        if (old && old.kind === 'stall') plog(s, `${bname(t.id)} replaces a stall; the tile returns to the supply.`);
        else if (old && old.kind === 'stable') plog(s, `${bname(t.id)} replaces a stable; the tile returns to the supply as a stall.`);
        else if (old && old.id !== 'cottage') plog(s, `${bname(t.id)} replaces ${bname(old.id)}, which returns to the supply.`);
        if (t.id === 'organicFarm') organicFarm(s);
        finishTask(s);
        return;
      }
      case 'move': {
        if (t.from && t.from.r === r && t.from.c === c) { t.from = null; return; }
        if (!valid()) throw new Error(t.from ? 'Choose an empty destination.' : `Choose a ${t.what === 'stall' ? 'stall or stable' : 'feeding trough'} to move.`);
        if (!t.from) { t.from = { r, c }; return; }
        const src = pf.grid[t.from.r][t.from.c];
        if (t.what === 'stall') { cell.b = src.b; src.b = null; cell.a = src.a || {}; src.a = {}; } else { cell.t = true; src.t = false; }
        plog(s, `Carpenter: you move a ${t.what === 'stall' ? 'stall' : 'feeding trough'} from row ${t.from.r + 1}, column ${t.from.c + 1} to row ${r + 1}, column ${c + 1}.`);
        finishTask(s);
        return;
      }
      default:
        throw new Error('This task does not use the farm spaces.');
    }
  }

  // Player chooses an option for the active task.
  function pfPick(s, value) {
    const pf = F(s); const t = pf.tasks[0];
    if (!t) throw new Error('No farm task is active.');
    switch (t.kind) {
      case 'expansion': {
        if (value !== 'left' && value !== 'right') throw new Error('Choose left or right.');
        if (s.supply.expansions <= 0) throw new Error('No farm expansions are left.');
        s.supply.expansions--; insertColumn(pf, value);
        plog(s, `You add a farm expansion on the ${value} (${pf.expansions} total).`);
        if (owns(s, SIDE, 'cattleFarm') && ['sheep', 'pig', 'horse'].some((x) => pf.animals[x] > 0)) {
          pushTask(s, { kind: 'cattleFarm', label: 'Cattle Farm: you may trade 1 sheep, pig or horse for 1 cow' }, true);
        }
        finishTask(s);
        return;
      }
      case 'gain':
        if (!t.options.includes(value)) throw new Error('Choose one of the listed animals.');
        pfGain(s, value, 1, t.why); finishTask(s); return;
      case 'gainRes':
        if (!RES.includes(value)) throw new Error('Choose wood, stone or reed.');
        pf.res[value]++; plog(s, `${t.why}: you gain 1 ${value}.`); finishTask(s); return;
      case 'cattleFarm':
        if (!['sheep', 'pig', 'horse'].includes(value) || pf.animals[value] < 1) throw new Error('Choose an animal you have.');
        pf.animals[value]--; pf.animals.cow++;
        plog(s, `Cattle Farm: you trade 1 ${value} for 1 cow.`); finishTask(s); return;
      case 'newborn': {
        const sub = String(value).split(',').filter(Boolean);
        if (!t.options.some((o) => o.join(',') === sub.join(','))) throw new Error('Choose one of the listed combinations.');
        pf.tasks.shift();
        applyNewborns(s, sub, t.cand, t.why);
        afterTasks(s);
        return;
      }
      case 'carver':
        if (pf.res.stone < 1) throw new Error('You have no stone.');
        pf.res.stone--; pf.stoneCarver++;
        plog(s, `Stone Carver: you place 1 stone on it (${pf.stoneCarver} total).`); finishTask(s); return;
      case 'trade': {
        const [x, y, animal] = String(value).split(':');
        if (!RES.includes(x) || !RES.includes(y) || x === y || !ANIMALS.includes(animal)) throw new Error('Choose two different resources and an animal.');
        if (pf.res[x] < 1 || pf.res[y] < 1) throw new Error('You do not have those resources.');
        pf.res[x]--; pf.res[y]--; pf.animals[animal]++;
        plog(s, `Trading Station: you pay 1 ${x} and 1 ${y} for 1 ${animal}.`); finishTask(s); return;
      }
      case 'stables':
        if (value !== 'wood' && value !== 'stone') throw new Error('Pay with wood or stone.');
        t.pay = value; return;
      default:
        throw new Error('This task has no options to choose.');
    }
  }

  function pfDone(s) {
    const pf = F(s); const t = pf.tasks[0];
    if (!t) return;
    const info = taskInfo(s, t);
    if (!info.canDone) throw new Error(info.blocker || 'Finish this step first.');
    const n = t.placed.length;
    switch (t.kind) {
      case 'borders': if (n) plog(s, `${t.label.split(':')[0]}: you build ${plural(n, 'border')}${t.paid ? ` (paid ${costText(scaleCost(t.cost, t.paid))})` : ''}.`); break;
      case 'troughs': if (n) plog(s, `${t.label.split(':')[0]}: you place ${plural(n, 'feeding trough')}${t.paid ? ` (paid ${costText(scaleCost(t.cost, t.paid))})` : ''}.`); break;
      case 'stall': if (n) plog(s, `${t.label.split(':')[0]}: you build a ${t.placed[0].barn ? 'stall, upgraded to a stable by the Barn' : 'stall'} (${costText(t.cost)}).`); break;
      case 'stables': if (n) plog(s, `You upgrade ${plural(n, 'stall')} to ${n === 1 ? 'a stable' : 'stables'}.`); break;
      default: break;
    }
    finishTask(s);
  }

  function scaleCost(c, k) {
    const out = {}; Object.keys(c || {}).forEach((x) => { out[x] = c[x] * k; }); return out;
  }

  // Text and state of a task, for the UI (and a future bot).
  function taskInfo(s, t) {
    const pf = F(s); t = t || pf.tasks[0];
    if (!t) return null;
    const n = t.placed.length;
    const info = { kind: t.kind, title: t.label, text: '', canDone: true, blocker: '', options: [], doneLabel: 'Done' };
    switch (t.kind) {
      case 'borders': {
        const parts = [];
        if (t.free) parts.push(`${t.free} free`);
        if (t.cost) parts.push(`${t.free ? 'then ' : ''}${costText(t.cost)} each`);
        info.text = `Tap the edges of your farm where you placed borders (${parts.join(', ')}${t.max != null ? `; at most ${t.max}` : ''}). Tap a new border again to remove it. Placed: ${n}. Borders left in your supply: ${pf.borders}.`;
        break;
      }
      case 'troughs': {
        const parts = [];
        if (t.free) parts.push(t.free === 1 ? 'the first is free' : `the first ${t.free} are free`);
        if (t.cost) parts.push(`${t.free ? 'then ' : ''}${costText(t.cost)} each`);
        info.text = `Tap the farm spaces where you placed feeding troughs (${parts.join(', ')}${t.max != null ? `; at most ${t.max}` : ''}). Placed: ${n}. Troughs left in the supply: ${s.supply.troughs}.`;
        break;
      }
      case 'stall':
        info.text = t.firm
          ? `Tap a feeding trough that is not on a building. It returns to the supply and a stall takes its place (${costText(t.cost)}).`
          : `Tap the empty farm space where you built the stall (${costText(t.cost)}).${pf.flags.barnPending ? ' Barn: this stall becomes a stable for free.' : ''}${pf.flags.cluster ? ' Cottage Extension: it must touch another building.' : ''}`;
        break;
      case 'stables':
        info.text = `Tap each stall you upgraded. Each costs ${pfStableWood(s)} wood or 5 stone. Paying with: ${t.pay === 'stone' ? 'stone' : 'wood'}. Upgraded: ${n}.`;
        info.options = [{ value: 'wood', label: `Pay ${pfStableWood(s)} wood`, active: t.pay !== 'stone' }, { value: 'stone', label: 'Pay 5 stone', active: t.pay === 'stone' }];
        break;
      case 'building': {
        const spots = taskSpots(s, t);
        info.text = `Tap the farm space where you placed ${bname(t.id)}.`;
        if (spots.length) { info.canDone = false; info.blocker = `Place ${bname(t.id)} on your farm first.`; } else info.text += ' There is no valid space for it, so you can skip this step.';
        info.doneLabel = 'Skip';
        break;
      }
      case 'expansion':
        info.text = 'Which side of your farm did you add the expansion to?';
        info.options = [{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }];
        info.canDone = false; info.blocker = 'Choose a side for the expansion.';
        break;
      case 'gain':
        info.text = 'Choose the animal you gain.';
        info.options = t.options.map((x) => ({ value: x, label: cap(x) }));
        info.doneLabel = 'Skip';
        break;
      case 'gainRes':
        info.text = 'Choose the building resource you gain.';
        info.options = RES.map((x) => ({ value: x, label: cap(x) }));
        info.doneLabel = 'Skip';
        break;
      case 'cattleFarm':
        info.text = 'Choose an animal to trade for 1 cow, or skip.';
        info.options = ['sheep', 'pig', 'horse'].filter((x) => pf.animals[x] > 0).map((x) => ({ value: x, label: `1 ${x} → 1 cow` }));
        info.doneLabel = 'Skip';
        break;
      case 'carver':
        info.text = 'You may place 1 stone from your supply on the Stone Carver (2 points each).';
        info.options = [{ value: 'yes', label: 'Place 1 stone' }];
        info.doneLabel = 'Skip';
        break;
      case 'trade': {
        info.text = 'You may pay 2 different building resources for 1 animal.';
        const pairs = [['wood', 'stone'], ['wood', 'reed'], ['stone', 'reed']].filter(([x, y]) => pf.res[x] > 0 && pf.res[y] > 0);
        pairs.forEach(([x, y]) => ANIMALS.forEach((a) => info.options.push({ value: `${x}:${y}:${a}`, label: `1 ${x} + 1 ${y} → 1 ${a}` })));
        info.doneLabel = 'Skip';
        break;
      }
      case 'release': {
        const un = unplacedOf(pf); const n = unplacedCount(pf);
        info.text = !n ? 'All your animals are on your farm now.'
          : `There is no room for ${animalsText(un.map((x) => Math.max(0, x)))}. Return animals to the general supply with the − buttons. You can also tap a pasture or building to change which animals it holds.`;
        info.canDone = !n; info.blocker = 'Some animals have no room yet.';
        break;
      }
      case 'move':
        info.text = t.from
          ? `Now tap the space you moved it to. Tap the selected space again to choose a different ${t.what === 'stall' ? 'stall' : 'trough'}.`
          : `Tap the ${t.what === 'stall' ? 'stall or stable' : 'feeding trough'} you moved.`;
        info.doneLabel = 'Cancel';
        break;
      case 'newborn':
        info.text = 'Your farm does not have room for every newborn. Choose which to keep.';
        info.options = t.options.map((o) => ({ value: o.join(','), label: `Keep ${o.length ? '1 ' + o.join(' and 1 ') : 'none'}` }));
        info.canDone = false; info.blocker = 'Choose the newborns to keep.';
        break;
      case 'adjust':
        info.text = t.text || 'Use the + and − buttons to record the change.';
        break;
      default: break;
    }
    return info;
  }

  // ---- Buildings for the player ------------------------------------
  function pfPayOptions(s, id) {
    const b = BLD.byId[id];
    return [b.cost].concat(b.alt || []).map((c) => {
      const x = Object.assign({}, c);
      if (x.wood > 0 && pfSawmill(s)) x.wood -= 1;
      return x;
    }).filter((c) => canPay(F(s), c));
  }

  // Can the player build this special building now? Returns { ok, reason, pays }.
  function pfBuildable(s, id, opts) {
    const st = s.buildings[id];
    if (!st || !st.inPlay || st.owner) return { ok: false, reason: 'Not available.', pays: [] };
    const pays = pfPayOptions(s, id);
    if (!pays.length) return { ok: false, reason: `You cannot pay ${costText(BLD.byId[id].cost)}.`, pays };
    const pf = F(s);
    if (id === 'duckPond' && analyzeFarm(s).unusedCount < 6) return { ok: false, reason: 'Needs 6 or more unused farm spaces.', pays };
    if (id === 'fodderBeet' && !ANIMALS.every((t) => pf.animals[t] >= 2)) return { ok: false, reason: 'Needs 2 or more of every animal type.', pays };
    if (id === 'cottageExtension' && !(s.round === 1 && s.turn.placed[SIDE] === 1)) return { ok: false, reason: 'Only with your 2nd action in round 1.', pays };
    if (!(opts && opts.adjacentLater) && !spotsOn(pf, BLD.byId[id].place).length) return { ok: false, reason: 'No valid farm space for it.', pays };
    return { ok: true, reason: '', pays };
  }

  function pfClaim(s, id, details, msgs) {
    const pf = F(s);
    const chk = pfBuildable(s, id, { adjacentLater: !!details.adjToId });
    if (!chk.ok) throw new Error(`${bname(id)}: ${chk.reason}`);
    const pay = details.pay && chk.pays.find((c) => costText(c) === costText(details.pay)) ? details.pay : chk.pays[0];
    payCost(pf, pay);
    s.buildings[id].owner = SIDE;
    msgs.push(`build ${bname(id)} (${costText(pay)}).`);
    pushTask(s, { kind: 'building', id, adjToId: details.adjToId || null, label: `Place ${bname(id)}` });
    pfOnBuild(s, id, msgs);
    if (id === 'conservatory' && details.second) pfClaim(s, details.second, { adjToId: 'conservatory', pay: details.secondPay }, msgs);
  }

  function pfOnBuild(s, id, msgs) {
    const pf = F(s); const name = bname(id);
    const gain = (t, n) => { pf.animals[t] += n || 1; msgs.push(`${name}: gain ${n || 1} ${t}.`); };
    switch (id) {
      case 'shelter': pushTask(s, { kind: 'gain', options: ANIMALS.slice(), why: name, label: `${name}: gain 1 animal` }); break;
      case 'openStable': pushTask(s, { kind: 'gain', options: ['cow', 'horse'], why: name, label: `${name}: gain 1 cow or 1 horse` }); break;
      case 'flooringExpert': pushTask(s, { kind: 'gain', options: ['pig', 'cow'], why: name, label: `${name}: gain 1 pig or 1 cow` }); break;
      case 'farmShop':
        pushTask(s, { kind: 'gainRes', why: name, label: `${name}: gain 1 building resource` });
        pushTask(s, { kind: 'gain', options: ANIMALS.slice(), why: name, label: `${name}: gain 1 animal` });
        break;
      case 'barn': pf.flags.barnPending = true; break;
      case 'cottageExtension': pf.flags.cluster = true; break;
      case 'countryHouse':
        gain('cow');
        if (s.supply.expansions > 0 && !owns(s, SIDE, 'cornerHouse')) pushTask(s, { kind: 'expansion', label: `${name}: add 1 farm expansion` });
        break;
      case 'cowStall': gain('cow'); break;
      case 'pigStall': gain('pig'); break;
      case 'estate': gain('horse'); break;
      case 'inn': gain('horse'); break;
      case 'fodderBeet': ANIMALS.forEach((t) => { pf.animals[t]++; }); msgs.push(`${name}: gain 1 sheep, 1 pig, 1 cow and 1 horse.`); break;
      case 'hayRack': ['sheep', 'cow', 'horse'].forEach((t) => { pf.animals[t]++; }); msgs.push(`${name}: gain 1 sheep, 1 cow and 1 horse.`); break;
      case 'duckPond': pf.res.reed++; msgs.push(`${name}: gain 1 reed.`); break;
      case 'materialsOutlet': pf.res.wood += 4; pf.res.stone += 3; msgs.push(`${name}: gain 4 wood and 3 stone.`); break;
      case 'reedHut': pf.res.reed += 3; msgs.push(`${name}: get the 3 reed back.`); break;
      case 'feedStorehouse': pushTask(s, troughsTask(`${name}: place 1 free feeding trough`, 1, null, 1)); break;
      case 'fenceBuilder': pushTask(s, bordersTask(`${name}: place borders for 1 wood each`, 0, { wood: 1 }, null)); break;
      case 'servantsHut':
        pushTask(s, bordersTask(`${name}: place 2 borders for free`, 2, null, 2));
        pushTask(s, troughsTask(`${name}: you may pay ${pfSawmill(s) ? 1 : 2} wood for 1 feeding trough`, 0, { wood: pfSawmill(s) ? 1 : 2 }, 1));
        break;
      default: break;
    }
  }

  function organicFarm(s) {
    const pf = F(s); settleAnimals(s, { quiet: true });
    const an = analyzeFarm(s); const gained = [];
    an.pastures.forEach((p) => {
      const u = an.units[an.unitOf[p.cells[0][0]][p.cells[0][1]]];
      const cont = unitContent(pf, u);
      if (sum(cont) !== 1) return;
      const i = cont.findIndex((x) => x === 1); const t = ANIMALS[i];
      const take = [0, 0, 0, 0]; take[i] = 1;
      fillUnit(pf, u, take); pf.animals[t]++; gained.push(t);
    });
    plog(s, `Organic Farm: ${gained.length ? `you gain 1 ${gained.join(', 1 ')} (pastures with exactly 1 animal)` : 'no pasture holds exactly 1 animal'}.`);
  }

  // ---- Player abilities usable at any time ---------------------------
  function pfAbility(s, what, arg) {
    const pf = F(s);
    if (!pf) throw new Error('Your farm is not being recorded.');
    switch (what) {
      case 'cattleMarket':
        if (!owns(s, SIDE, 'cattleMarket')) throw new Error('You do not own the Cattle Market.');
        if (pf.res.reed < 1) throw new Error('You have no reed.');
        pf.res.reed--;
        plog(s, 'Cattle Market: you pay 1 reed for 1 animal.');
        pushTask(s, { kind: 'gain', options: ANIMALS.slice(), why: 'Cattle Market', label: 'Cattle Market: gain 1 animal' });
        return;
      case 'animalTrader': {
        if (!owns(s, SIDE, 'animalTrader')) throw new Error('You do not own the Animal Trader.');
        if (!(s.phase === 'work' || s.phase === 'extra')) throw new Error('The Animal Trader works only in the work phase.');
        const [x, y, z] = arg || [];
        if (!ANIMALS.includes(x) || !ANIMALS.includes(y) || !ANIMALS.includes(z) || new Set([x, y, z]).size !== 3) throw new Error('Choose two different animals to give and a third type to get.');
        if (pf.animals[x] < 1 || pf.animals[y] < 1) throw new Error('You do not have those animals.');
        pf.animals[x]--; pf.animals[y]--; pf.animals[z]++;
        plog(s, `Animal Trader: you trade 1 ${x} and 1 ${y} for 1 ${z}.`);
        settleAnimals(s);
        checkCapacity(s);
        return;
      }
      case 'buildingFirm':
        if (!owns(s, SIDE, 'buildingFirm')) throw new Error('You do not own the Building Firm.');
        if (pf.res.stone < 2) throw new Error('You need 2 stone.');
        if (s.supply.stallTiles <= 0) throw new Error('No stall tiles are left in the supply.');
        if (!cellsOf(pf).some((c) => c.cell.t && !c.cell.b)) throw new Error('You have no feeding trough outside a building.');
        pushTask(s, { kind: 'stall', firm: true, cost: { stone: 2 }, label: 'Building Firm: replace a feeding trough with a stall' });
        return;
      case 'carpenterStall': case 'carpenterTrough': {
        if (!owns(s, SIDE, 'carpenter')) throw new Error('You do not own the Carpenter.');
        const item = what === 'carpenterStall' ? 'stall' : 'trough';
        pushTask(s, { kind: 'move', what: item, from: null, label: `Carpenter: move a ${item === 'stall' ? 'stall or stable' : 'feeding trough'}` });
        return;
      }
      case 'assemblyHall':
        if (!owns(s, SIDE, 'assemblyHall')) throw new Error('You do not own the Assembly Hall.');
        if (pf.borders < 2) throw new Error('You need 2 unused borders: 1 to give and 1 to build.');
        pf.borders--;
        if (SIDE === 'automa') { if (s.pf) s.pf.borders++; else s.bordersGivenToPlayer++; } else (s.bot || s.automa).borders++;
        plog(s, `Assembly Hall: you give the ${SIDE === 'automa' ? 'player' : opponentName(s)} 1 border, then build 1 border for free.`);
        pushTask(s, bordersTask('Assembly Hall: build 1 border for free', 1, null, 1));
        return;
      default: throw new Error('Unknown ability.');
    }
  }

  // Newborn combinations that fit, keeping only the largest ones
  // (no other fitting combination contains them).
  function newbornOptions(s) {
    const pf = F(s); const min = owns(s, SIDE, 'fertilityCenter') ? 1 : 2;
    const cand = ANIMALS.filter((t) => pf.animals[t] >= min);
    const an = analyzeFarm(s);
    const base = pfFit(s, pf.animals, { an, breeding: true }).housed;
    const fits = [];
    for (let mask = 0; mask < (1 << cand.length); mask++) {
      const sub = cand.filter((t, i) => mask & (1 << i));
      const counts = Object.assign({}, pf.animals); sub.forEach((t) => { counts[t]++; });
      if (pfFit(s, counts, { an, breeding: true }).housed - base >= sub.length) fits.push(sub);
    }
    const maximal = fits.filter((a) => !fits.some((b) => b.length > a.length && a.every((t) => b.includes(t))));
    return { cand, options: maximal };
  }

  function pfBreedOnce(s, label) {
    const { cand, options } = newbornOptions(s);
    if (options.length <= 1) { applyNewborns(s, options[0] || [], cand, label); return; }
    pushTask(s, { kind: 'newborn', label: `${label}: choose the newborns to keep`, options, cand, why: label });
  }

  function applyNewborns(s, sub, cand, label) {
    const pf = F(s);
    sub.forEach((t) => { pf.animals[t]++; });
    const lost = cand.filter((t) => !sub.includes(t));
    plog(s, `${label}: ${sub.length ? `you gain 1 ${sub.join(', 1 ')}` : 'no newborns'}${lost.length ? ` (no room for a newborn ${lost.join(' or ')})` : ''}.`);
    const key = SIDE === 'player' ? 'playerBorn' : 'born';
    if (s.lastBreeding && s.lastBreeding.round === s.round) (s.lastBreeding[key] = s.lastBreeding[key] || []).push(...sub);
    if (owns(s, SIDE, 'ranch')) {
      sub.filter((t) => t === 'horse').forEach(() => pushTask(s, bordersTask('Ranch: place 1 border for free for the newborn horse', 1, null, 1)));
    }
    settleAnimals(s, { quiet: true });
  }

  function pfBreedStart(s) {
    if (SIDE === 'player') s.lastBreeding.playerBorn = [];
    F(s).after = s.round === ROUNDS && owns(s, SIDE, 'breedingStation') ? 'breed2' : 'carver';
    pfBreedOnce(s, 'Your breeding');
    afterTasks(s);
  }

  // ---- Edit mode: direct corrections to the recorded farm ------------
  function pfEditEdge(s, kind, r, c) {
    const pf = F(s); const arr = kind === 'h' ? pf.h : pf.v;
    if (arr[r][c]) { arr[r][c] = false; pf.borders++; } else { arr[r][c] = true; pf.borders = Math.max(0, pf.borders - 1); }
    settleAnimals(s);
  }

  function pfEditCell(s, r, c, change) {
    pfEditCellInner(s, r, c, change);
    settleAnimals(s);
  }
  function pfEditCellInner(s, r, c, change) {
    const pf = F(s); const cell = pf.grid[r][c];
    if ('trough' in change && change.trough !== cell.t) {
      cell.t = !!change.trough;
      s.supply.troughs = Math.max(0, s.supply.troughs + (cell.t ? -1 : 1));
    }
    if ('building' in change) {
      const want = change.building || null; const old = cell.b;
      const oldKey = old ? (old.kind === 'special' ? old.id : old.kind) : null;
      if (want === oldKey) return;
      if (old) {
        if (old.kind === 'stall' || old.kind === 'stable') s.supply.stallTiles++;
        else if (old.id !== 'cottage' && s.buildings[old.id]) s.buildings[old.id].owner = null;
      }
      cell.b = null;
      if (!want) return;
      if (want === 'stall' || want === 'stable') { cell.b = { kind: want }; s.supply.stallTiles = Math.max(0, s.supply.stallTiles - 1); return; }
      if (want === 'cottage') { cell.b = { kind: 'special', id: 'cottage' }; return; }
      const st = s.buildings[want];
      if (!st || st.owner === 'automa') throw new Error('That building is not available to you.');
      cellsOf(pf).forEach((x) => { if (x.cell.b && x.cell.b.id === want) x.cell.b = null; });
      st.owner = SIDE;
      cell.b = { kind: 'special', id: want };
    }
  }

  function pfEditExpansion(s, side, add) {
    const pf = F(s);
    if (add) {
      if (s.supply.expansions > 0) s.supply.expansions--;
      insertColumn(pf, side);
      return;
    }
    const W = width(pf); const c = side === 'left' ? 0 : W - 1;
    if (pf.cols[c] !== 'exp') throw new Error(`There is no farm expansion on the ${side}.`);
    if ([0, 1, 2].some((r) => pf.grid[r][c].b || pf.grid[r][c].t)) throw new Error('Remove the buildings and troughs on that expansion first.');
    let back = 0;
    for (let r = 0; r < 4; r++) if (pf.h[r][c]) back++;
    const outer = side === 'left' ? 0 : W;
    for (let r = 0; r < 3; r++) if (pf.v[r][outer]) back++;
    pf.grid.forEach((row) => row.splice(c, 1));
    pf.h.forEach((row) => row.splice(c, 1));
    pf.v.forEach((row) => row.splice(outer, 1));
    pf.cols.splice(c, 1);
    pf.expansions--; pf.borders += back; s.supply.expansions++;
    settleAnimals(s);
  }

  function pfAnimal(s, t, delta) {
    const pf = F(s);
    const v = Math.max(0, pf.animals[t] + delta);
    if (v === pf.animals[t]) return;
    const d = v - pf.animals[t]; pf.animals[t] = v;
    plog(s, d < 0 ? `You return ${plural(-d, t)} to the general supply.` : `Correction: you add ${plural(d, t)}.`);
    settleAnimals(s);
  }

  // Start recording the farm in a game that began without it.
  function startFarmRecord(s) {
    if (s.pf) return;
    s.pf = newPlayerFarm();
    BLD.list.forEach((b) => { if (s.buildings[b.id].owner === 'player') pushTask(s, { kind: 'building', id: b.id, label: `Place ${b.name}` }); });
    log(s, 'player', 'You start recording your farm. Use Edit farm to enter its current state.');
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
    if (s.pf) {
      const pf = s.pf;
      if (owned && st.owner !== 'player') {
        st.owner = 'player';
        if (spotsOn(pf, BLD.byId[id].place).length) pushTask(s, { kind: 'building', id, label: `Place ${bname(id)}` });
      } else if (!owned) {
        cellsOf(pf).forEach((x) => { if (x.cell.b && x.cell.b.id === id) x.cell.b = COTTAGE_IDS.includes(id) ? { kind: 'special', id: 'cottage' } : null; });
        pf.tasks = pf.tasks.filter((t) => !(t.kind === 'building' && t.id === id));
        st.owner = null;
        afterTasks(s);
      }
      log(s, 'game', `Manual correction: ${bname(id)} ${owned ? 'marked as yours' : 'returned to the supply'}.`);
      return;
    }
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
    // Player farm record
    HOLD, newPlayerFarm, analyzeFarm, maxHoused, pfFit, pfScore, taskInfo, taskSpots, edgeClosed, pfBordersBuilt,
    pfEdge, pfCell, pfPick, pfDone, pfBuildable, pfPayOptions, pfAbility, newbornOptions,
    pfEditEdge, pfEditCell, pfEditExpansion, pfAnimal, startFarmRecord, pfBusy,
    settleAnimals, solveAssign, unitValidTake, holdingAt, pfSetHolding, pfAutoArrange, unplacedOf, animalsText,
    // Sides and the strategic bot's farm
    asSide, farmOf, currentSide, takeSideNotes, opponentScore, opponentName, BONUS_STEPS,
  };
});
