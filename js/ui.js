/* UI for the EDPS solo companion. All rules live in engine.js. */
(function () {
  'use strict';
  const E = window.ACBS;
  const BLD = E.BUILDINGS;
  const SAVE_KEY = 'acbs-edps-companion-v1';
  const GOODS = ['wood', 'stone', 'reed', 'border', 'sheep', 'pig', 'cow', 'horse'];

  let S = null;
  let undoStack = [];
  let rolling = false;
  let autoTimer = null;

  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, cls) => `<svg class="icon ${cls || ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const fmt = E.fmt;
  const whoName = (w) => (w === 'player' ? 'You' : 'Automa');

  // ------------------------------------------------------------------
  // Persistence and undo
  // ------------------------------------------------------------------
  function save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ state: S, undo: undoStack.slice(-40) })); } catch (e) { /* storage full or blocked */ }
  }
  function load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      return d && d.state && d.state.version === 1 ? d : null;
    } catch (e) { return null; }
  }
  function commit(fn) {
    const snap = JSON.stringify(S);
    try { fn(); } catch (err) { S = JSON.parse(snap); alert(err.message); return; }
    undoStack.push(snap);
    if (undoStack.length > 60) undoStack.shift();
    save();
    render();
    scheduleAuto();
  }
  function undo() {
    if (!undoStack.length || rolling) return;
    clearTimeout(autoTimer);
    S = JSON.parse(undoStack.pop());
    save();
    render();
  }

  // ------------------------------------------------------------------
  // Setup screen
  // ------------------------------------------------------------------
  const greens = BLD.list.filter((b) => !b.basic);

  function showSetup() {
    clearTimeout(autoTimer);
    $('setupScreen').classList.remove('hidden');
    $('gameScreen').classList.add('hidden');
    $('btnUndo').disabled = true;
    $('roundTrack').innerHTML = '';
    $('btnResume').classList.toggle('hidden', !load());
    const list = $('pickList');
    if (!list.childElementCount) {
      list.innerHTML = greens.map((b) => `<label data-name="${esc(b.name.toLowerCase())}"><input type="checkbox" value="${b.id}"> ${esc(b.name)}</label>`).join('');
      list.addEventListener('change', updatePickCount);
    }
    updateSetupVisibility();
  }

  function modeValue() { return document.querySelector('input[name=mode]:checked').value; }
  function drawValue() { return document.querySelector('input[name=draw]:checked').value; }
  function updateSetupVisibility() {
    const need = E.MODES[modeValue()].extraBuildings;
    $('drawFieldset').classList.toggle('hidden', need === 0);
    $('manualPick').classList.toggle('hidden', drawValue() !== 'manual');
    $('pickNeed').textContent = need;
    updatePickCount();
  }
  function pickedIds() { return [...$('pickList').querySelectorAll('input:checked')].map((i) => i.value); }
  function updatePickCount() { $('pickCount').textContent = pickedIds().length; }

  function startGame() {
    const mode = modeValue();
    const need = E.MODES[mode].extraBuildings;
    let buildings;
    if (need > 0 && drawValue() === 'manual') {
      buildings = pickedIds();
      if (buildings.length !== need) { alert(`Select exactly ${need} special buildings (you selected ${buildings.length}).`); return; }
    } else if (need === 0) buildings = [];
    const num = (id, d) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : d; };
    S = E.newGame({
      mode,
      buildings,
      startPlayer: $('optStart').value,
      playerColor: $('optColor').value,
      autoPlay: $('optAuto').checked,
      scoring: {
        expansion: num('scExp', 4), trough: num('scTrough', 1), border: num('scBorder', 0.5),
        unusedResource: num('scRes', 0), unusedBorder: num('scUBorder', 0),
      },
    }, Math.random);
    undoStack = [];
    save();
    showGame();
  }

  function resumeGame() {
    const d = load();
    if (!d) return;
    S = d.state; undoStack = d.undo || [];
    showGame();
  }

  function showGame() {
    $('setupScreen').classList.add('hidden');
    $('gameScreen').classList.remove('hidden');
    render();
    scheduleAuto();
  }

  // ------------------------------------------------------------------
  // Rendering
  // ------------------------------------------------------------------
  function render() {
    if (!S) return;
    document.body.classList.toggle('player-red', S.settings.playerColor === 'red');
    $('btnUndo').disabled = !undoStack.length || rolling;
    renderRoundTrack();
    renderPrompt();
    renderBoard();
    renderDecision();
    renderAutoma();
    renderShared();
    renderLog();
  }

  function renderRoundTrack() {
    let h = '';
    for (let r = 1; r <= E.ROUNDS; r++) {
      const cls = r < S.round || (r === S.round && S.phase === 'gameover') ? 'done' : (r === S.round ? 'current' : '');
      h += `<div class="round-pip ${cls}" title="Round ${r}">${r}</div>`;
    }
    $('roundTrack').innerHTML = h;
  }

  function actor() {
    if (S.phase === 'work') return S.turn.current;
    if (S.phase === 'extra') return S.extraQueue[0];
    return null;
  }

  function renderPrompt() {
    const p = $('prompt');
    const who = actor();
    p.className = `card prompt ${who ? 'turn-' + who : ''}`;
    let main = ''; let actions = '';
    const workers = `<div class="workers-left">
        <span>${icon('worker', 'w-player')} You: ${E.WORKERS - S.turn.placed.player} left</span>
        <span>${icon('worker', 'w-automa')} Automa: ${E.WORKERS - S.turn.placed.automa} left</span>
        <span>${icon('start')} Start player: ${whoName(S.roundStarter)}${S.startToken !== S.roundStarter ? ` (next round: ${whoName(S.startToken)})` : ''}</span>
      </div>`;
    const autoToggle = `<label class="check small"><input type="checkbox" id="chkAuto" ${S.settings.autoPlay ? 'checked' : ''}> Auto-play Automa</label>`;
    if (S.phase === 'work' && who === 'player') {
      main = `<h3>Round ${S.round}: your turn</h3><p>Place a worker on your board, then tap the same action space here.</p>${workers}`;
      actions = autoToggle;
    } else if ((S.phase === 'work' || S.phase === 'extra') && who === 'automa') {
      main = `<h3>Round ${S.round}: Automa's ${S.phase === 'extra' ? "Steward's Office action" : 'turn'}</h3><p>${S.settings.autoPlay ? 'The Automa is rolling…' : 'Roll the D12 for the Automa (or press R).'}</p>${workers}`;
      actions = `${autoToggle}<button id="btnRoll" class="btn btn-automa btn-big" ${rolling ? 'disabled' : ''}>${icon('d12')} Roll D12</button>`;
    } else if (S.phase === 'extra' && who === 'player') {
      main = `<h3>Steward's Office</h3><p>Use one unoccupied action space without a worker: tap it here, or skip.</p>`;
      actions = '<button id="btnSkipExtra" class="btn">Skip</button>';
    } else if (S.phase === 'breeding') {
      const extras = [];
      if (E.owns(S, 'player', 'homeWorkshop')) extras.push('<button class="btn btn-small" data-pre="stall">Home Workshop: I built a stall</button>');
      if (E.owns(S, 'player', 'joinery')) extras.push('<button class="btn btn-small" data-pre="trough">Joinery: I built a trough</button>');
      main = `<h3>Round ${S.round}: home and breeding phase</h3>
        <p>Workers return home. Breed your own animals: each type with 2 or more animals gets 1 newborn, and you must have room for it.</p>
        ${extras.length ? `<p class="small">Your before-breeding buildings: ${extras.join(' ')}</p>` : ''}`;
      actions = '<button id="btnBreed" class="btn btn-primary btn-big">Resolve Automa breeding</button>';
    } else if (S.phase === 'roundEnd') {
      const b = S.lastBreeding;
      main = `<h3>End of round ${S.round}</h3><p>${b ? esc(b.msgs.map((m) => 'Automa ' + m).join(' ')) : ''}</p>`;
      actions = `<button id="btnNextRound" class="btn btn-primary btn-big">Start round ${S.round + 1}</button>`;
    } else if (S.phase === 'gameover') {
      const res = S.playerScore != null ? E.result(S, S.playerScore) : null;
      main = `<h3>Game over</h3><p>The Automa scores <strong>${fmt(E.automaScore(S).total)}</strong> points.${res ? ' ' + esc(res.text) : ' Enter your score to see who won.'}</p>`;
      actions = '<button id="btnFinal" class="btn btn-primary btn-big">Final scoring</button>';
    }
    p.innerHTML = `<div>${main}</div><div class="prompt-actions">${actions}</div>`;
    p.querySelectorAll('.w-player').forEach((el) => { el.style.fill = 'var(--player)'; });
    p.querySelectorAll('.w-automa').forEach((el) => { el.style.fill = 'var(--automa)'; });

    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    on('btnRoll', doAutomaTurn);
    on('btnSkipExtra', () => commit(() => E.playerExtraSkip(S)));
    on('btnBreed', () => commit(() => E.resolveBreeding(S, Math.random)));
    on('btnNextRound', () => commit(() => E.nextRound(S)));
    on('btnFinal', showFinal);
    const chk = $('chkAuto');
    if (chk) chk.addEventListener('change', () => { S.settings.autoPlay = chk.checked; save(); render(); scheduleAuto(); });
    p.querySelectorAll('[data-pre]').forEach((b) => b.addEventListener('click', () => commit(() => E.playerPreBreeding(S, b.dataset.pre))));
  }

  function dieValue(id) {
    const key = id === 'special1' || id === 'special2' ? 'special' : id;
    return E.PAIRS.findIndex((p) => p.includes(key)) + 1;
  }

  function goodsHtml(g) {
    return GOODS.filter((k) => g[k]).map((k) => `<span class="good">${icon(k)}${g[k]}</span>`).join('');
  }

  function spaceHtml(sp) {
    const st = S.spaces[sp.id];
    const clickable = !rolling && E.playerCanTake(S, sp.id);
    const last = S.lastAutoma && S.lastAutoma.slot === sp.id && S.lastAutoma.round === S.round && st.occupant === 'automa';
    const cls = ['space', clickable ? 'clickable' : '', st.occupant ? 'occupied' : '', last ? 'last-automa' : ''].join(' ');
    const worker = st.occupant ? `<svg class="worker ${st.occupant}" aria-label="${whoName(st.occupant)}"><use href="#i-worker"/></svg>` : '';
    const isSpecial = sp.id === 'special1' || sp.id === 'special2';
    const title = `${sp.name}: ${sp.desc}${sp.refill ? ' Refill: ' + sp.refill + '.' : ''}`;
    return `<button class="${cls}" data-space="${sp.id}" ${clickable ? '' : 'tabindex="-1"'} title="${esc(title)}">
      <span class="die-badge">${dieValue(sp.id)}</span>
      <span class="space-name">${esc(sp.name)}</span>
      ${isSpecial ? '' : `<span class="space-goods">${goodsHtml(st.goods)}</span>`}
      ${!isSpecial && sp.refill ? `<span class="space-refill">${esc(sp.refill)} per round</span>` : ''}
      ${!isSpecial && !sp.refill ? `<span class="space-refill">${esc(sp.desc)}</span>` : ''}
      ${st.extra ? '<span class="extra-tag">Steward</span>' : ''}
      ${worker}
    </button>`;
  }

  function rowTags(counts) {
    const rows = [0, 1, 2, 3];
    const max = Math.max(...counts);
    const top = rows.filter((r) => counts[r] === max);
    const tags = ['', '', '', ''];
    if (top.length >= 2) top.forEach((r) => { tags[r] = '<span class="tag primary">tied: P or S</span>'; });
    else {
      tags[top[0]] = '<span class="tag primary">Primary</span>';
      const rest = rows.filter((r) => r !== top[0]);
      const sec = Math.max(...rest.map((r) => counts[r]));
      const cands = rest.filter((r) => counts[r] === sec);
      cands.forEach((r) => { tags[r] = `<span class="tag secondary">${cands.length > 1 ? 'tied: S' : 'Secondary'}</span>`; });
    }
    return tags;
  }

  function renderBoard() {
    const counts = E.rowCounts(S);
    const tags = rowTags(counts);
    let h = '';
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        if (r === 3 && c === 1) {
          h += `<div class="special-cell">${spaceHtml(E.SPACE_BY_ID.special1)}${spaceHtml(E.SPACE_BY_ID.special2)}</div>`;
          continue;
        }
        h += spaceHtml(E.SPACES.find((x) => x.row === r && x.col === c));
      }
      const exp = r === 1 && S.spaces.expand.goods.border ? `${S.borderSupply[r]} + ${S.spaces.expand.goods.border} on Expand` : `${S.borderSupply[r]} in supply`;
      h += `<div class="row-borders" title="Borders counted for row ${r + 1}">
        <span class="small">Row ${r + 1}</span>
        <span class="count">${counts[r]}</span>
        <span class="planks">${icon('border').repeat(Math.min(counts[r], 8))}</span>
        ${tags[r]}
        <span class="detail">${exp}</span>
      </div>`;
    }
    const board = $('board');
    board.innerHTML = h;
    board.querySelectorAll('.space.clickable').forEach((el) => el.addEventListener('click', () => onSpaceClick(el.dataset.space)));
  }

  function spaceName(id) {
    if (id === 'special') return 'Special Building';
    return E.SPACE_BY_ID[id].name;
  }

  function renderDecision() {
    const el = $('decision');
    if (rolling) {
      el.innerHTML = `<div class="die-row"><div class="die rolling">${icon('d12')}<span id="rollingFace">?</span></div><span class="muted">Rolling…</span></div>`;
      return;
    }
    const rec = S.lastAutoma;
    if (!rec) {
      el.innerHTML = `<p class="muted">The Automa has not acted yet. On its turn it rolls a D12:</p>
        <table class="eval-table"><tr><th>Roll</th><th>Action pair</th></tr>
        ${E.PAIR_NAMES.map((n, i) => `<tr><td>${i + 1}</td><td>${esc(n)}</td></tr>`).join('')}
        <tr><td>9 / 10</td><td>Left / right pair of the primary row (most borders)</td></tr>
        <tr><td>11 / 12</td><td>Left / right pair of the secondary row</td></tr></table>`;
      return;
    }
    if (rec.pass) { el.innerHTML = '<p>No action space was useful to the Automa, so it passed.</p>'; return; }
    const dice = rec.rolls.map((r, i) => `<div class="die ${r.reroll ? 'rerolled' : ''}">${icon('d12')}<span>${r.roll}</span></div>${i < rec.rolls.length - 1 ? '<span class="die-arrow">→</span>' : ''}`).join('');
    const steps = rec.rolls.map((r) => {
      const pair = r.pair.map(spaceName).join(' / ');
      let t = `<strong>${r.roll}</strong>: `;
      if (r.rowInfo) t += `${esc(r.rowInfo.text)} Takes the ${r.side} pair of row ${r.rowInfo.row + 1}: ${esc(pair)}.`;
      else t += `${esc(pair)}.`;
      const st = r.status.map((x) => `${esc(spaceName(x.id))} ${x.occupied ? 'is occupied' : (x.useful ? 'is available' : 'would have no effect')}`).join('; ');
      t += ` <span class="muted">${st}.</span>`;
      if (r.reroll) t += ' <em>Neither can be taken: reroll.</em>';
      return `<li>${t}</li>`;
    }).join('');
    const evals = rec.evals.length > 1 ? `<table class="eval-table"><thead><tr><th>Option</th><th>Points now</th><th>What it would do</th></tr></thead><tbody>
      ${rec.evals.map((e) => `<tr class="${e.id === rec.chosen ? 'chosen' : ''}"><td>${esc(spaceName(e.id))}</td><td>${e.delta > 0 ? '+' : ''}${fmt(e.delta)}</td><td>${esc(e.preview)}</td></tr>`).join('')}
      </tbody></table><p class="small">Decision: ${esc(rec.reason)}.</p>` : '';
    el.innerHTML = `<div class="die-row">${dice}</div>
      <p class="small muted">Round ${rec.round}${rec.extra ? " · Steward's Office extra action" : ''}</p>
      <ol class="roll-steps">${steps}</ol>${evals}
      <div class="result"><strong>Automa takes ${esc(E.SPACE_BY_ID[rec.slot].name)}</strong><ul>${rec.result.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>`;
  }

  function adjButtons(path) {
    if (!$('toggleEdit').checked) return '';
    return `<span class="adj"><button data-adj="${path}" data-d="-1" title="Remove 1">−</button><button data-adj="${path}" data-d="1" title="Add 1">+</button></span>`;
  }

  function tileHtml(b, pts) {
    if (!b) return '';
    if (b.kind === 'stall') return `<div class="tile stall">${icon('stall')}Stall<span class="pts">${fmt(pts)}</span></div>`;
    if (b.kind === 'stable') return `<div class="tile stable">${icon('stable')}Stable<span class="pts">${fmt(pts)}</span></div>`;
    const name = b.id === 'cottage' ? 'Cottage' : E.bname(b.id);
    return `<div class="tile special" title="${esc(name)}">${icon('building')}${esc(name)}<span class="pts">${fmt(pts)}</span></div>`;
  }

  function renderAutoma() {
    const a = S.automa;
    const sc = E.automaScore(S);
    const pts = {};
    sc.buildingList.forEach((x) => { pts[`${x.r},${x.c}`] = x.points; });
    const W = a.grid[0].length;
    let farm = '';
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < W; c++) {
        const cell = a.grid[r][c];
        farm += `<div class="farm-cell ${c >= 2 ? 'exp' : ''}">${tileHtml(cell.b, pts[`${r},${c}`])}${cell.t ? icon('trough', 'trough') : ''}</div>`;
      }
    }
    const stat = (k, val, path, sub) => `<span class="stat" title="${k}">${icon(k)}${val}${sub ? `<span class="sub">${sub}</span>` : ''}${adjButtons(path)}</span>`;
    const scs = S.settings.scoring;
    const rows = [
      ['Animals', sc.animals],
      ['Animal bonus', sc.bonus],
      ['Buildings', sc.buildings],
      [`Expansions (${a.expansions} × ${fmt(scs.expansion)})`, sc.expansions],
      [`Feeding troughs (${E.troughCount(a)} × ${fmt(scs.trough)})`, sc.troughs],
      [`Built borders (${a.bordersBuilt} × ${fmt(scs.border)})`, sc.borders],
    ];
    if (scs.unusedResource || scs.unusedBorder) rows.push(['Unused resources and borders', sc.unused]);
    $('automa').innerHTML = `
      <div class="automa-top">
        <div class="stat-group"><h3>Supply</h3><div class="stats">
          ${stat('wood', a.res.wood, 'automa.res.wood')}
          ${stat('stone', a.res.stone, 'automa.res.stone')}
          ${stat('reed', a.res.reed, 'automa.res.reed')}
          ${stat('border', a.borders, 'automa.borders', 'unbuilt')}
          ${S.startToken === 'automa' ? `<span class="stat" title="Start player marker">${icon('start')}</span>` : ''}
          ${E.owns(S, 'automa', 'stoneCarver') ? `<span class="stat">Stone Carver: ${a.stoneCarver}${adjButtons('automa.stoneCarver')}</span>` : ''}
        </div></div>
        <div class="stat-group"><h3>Animals <span class="muted small">(bonus)</span></h3><div class="stats">
          ${E.ANIMALS.map((t) => stat(t, a.animals[t], 'automa.animals.' + t, `(${sc.perType[t].bonus > 0 ? '+' : ''}${sc.perType[t].bonus})`)).join('')}
        </div></div>
      </div>
      <div class="farm-wrap"><div class="farm" style="grid-template-columns: repeat(${W}, 78px)">${farm}</div></div>
      <p class="farm-legend">Borders built: ${a.bordersBuilt}${adjButtons('automa.bordersBuilt')} of ${E.edgeCapacity(a)} edges. The Automa keeps any number of animals next to its board. Its expansions always count as fully used.${a.flags.barnPending ? ' Barn: next stall becomes a stable.' : ''}${a.flags.cluster ? ' Cottage Extension: new buildings must touch existing ones.' : ''}</p>
      <table class="score-table">
        ${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${fmt(v)}</td></tr>`).join('')}
        <tr class="total"><td>Automa score now</td><td>${fmt(sc.total)}</td></tr>
      </table>`;
    $('automa').querySelectorAll('[data-adj]').forEach((b) => b.addEventListener('click', () => commit(() => E.adjust(S, b.dataset.adj, +b.dataset.d))));
  }

  function buildingCard(b, opts) {
    const st = S.buildings[b.id];
    const owner = st.owner;
    const cls = ['bld', b.basic ? 'basic' : '', owner ? 'taken-' + owner : '', opts && opts.pickable ? 'pickable' : ''].join(' ');
    const chip = owner ? `<span class="chip ${owner}">${owner === 'player' ? 'Yours' : 'Automa'}</span>` : '<span class="chip">Available</span>';
    const cost = b.alt ? `${E.costText(b.cost)} or ${b.alt.map(E.costText).join(' or ')}` : E.costText(b.cost);
    let btn = '';
    if (opts && opts.manage) {
      if (!owner) btn = `<button class="btn btn-small" data-own="${b.id}" data-v="1">Mark as yours</button>`;
      else if (owner === 'player') btn = `<button class="btn btn-small" data-own="${b.id}" data-v="0">Return</button>`;
    }
    return `<div class="${cls}" data-bld="${b.id}">
      <div class="bld-head"><span class="bld-name">${esc(b.name)}</span><span class="bld-pts">${esc(b.pts)} pts</span></div>
      <div class="bld-cost">Cost: ${esc(cost)}</div>
      <div class="bld-sum">${esc(b.summary)}</div>
      <div class="bld-foot">${chip}${btn}</div>
    </div>`;
  }

  function renderShared() {
    const sup = S.supply;
    const item = (ic, label, key) => `<span class="supply-item">${icon(ic)} ${label}: ${sup[key]}<span class="adj"><button data-sup="${key}" data-d="-1">−</button><button data-sup="${key}" data-d="1">+</button></span></span>`;
    const inPlay = BLD.list.filter((b) => S.buildings[b.id].inPlay);
    $('shared').innerHTML = `
      <div class="supply-row">
        ${item('expansion', 'Farm expansions', 'expansions')}
        ${item('stall', 'Stall tiles', 'stallTiles')}
        ${item('trough', 'Feeding troughs', 'troughs')}
        ${S.bordersGivenToPlayer ? `<span class="supply-item">${icon('border')} Borders the Automa gave you: ${S.bordersGivenToPlayer}</span>` : ''}
      </div>
      <div class="bld-list">${inPlay.map((b) => buildingCard(b, { manage: true })).join('')}</div>`;
    $('shared').querySelectorAll('[data-sup]').forEach((b) => b.addEventListener('click', () => commit(() => E.adjust(S, 'supply.' + b.dataset.sup, +b.dataset.d))));
    $('shared').querySelectorAll('[data-own]').forEach((b) => b.addEventListener('click', () => commit(() => E.setPlayerBuilding(S, b.dataset.own, b.dataset.v === '1'))));
  }

  function renderLog() {
    const el = $('log');
    let h = ''; let round = 0;
    S.log.forEach((l) => {
      if (l.round !== round) { round = l.round; h += `<div class="round-head">Round ${round}</div>`; }
      const who = l.who === 'automa' ? '<span class="who">Automa</span>' : '';
      h += `<div class="entry entry-${l.who}">${who}${esc(l.text)}</div>`;
    });
    el.innerHTML = h;
    el.scrollTop = el.scrollHeight;
  }

  // ------------------------------------------------------------------
  // Automa turns
  // ------------------------------------------------------------------
  function automaToAct() {
    return S && ((S.phase === 'work' && S.turn.current === 'automa') || (S.phase === 'extra' && S.extraQueue[0] === 'automa'));
  }

  function scheduleAuto() {
    clearTimeout(autoTimer);
    if (S && S.settings.autoPlay && automaToAct() && !rolling) autoTimer = setTimeout(doAutomaTurn, 900);
  }

  function doAutomaTurn() {
    if (rolling || !automaToAct()) return;
    clearTimeout(autoTimer);
    rolling = true;
    render();
    let n = 0;
    const spin = setInterval(() => {
      const f = $('rollingFace');
      if (f) f.textContent = 1 + Math.floor(Math.random() * 12);
      if (++n > 7) {
        clearInterval(spin);
        rolling = false;
        commit(() => E.automaTurn(S, Math.random, { extra: S.phase === 'extra' }));
      }
    }, 80);
  }

  // ------------------------------------------------------------------
  // Player actions and dialogs
  // ------------------------------------------------------------------
  const dlg = $('dlg');
  function openDialog(html, bind) {
    $('dlgBody').innerHTML = html;
    if (bind) bind($('dlgBody'));
    if (!dlg.open) dlg.showModal();
  }
  function closeDialog() { if (dlg.open) dlg.close(); }

  function take(id, details) { closeDialog(); commit(() => E.playerTakeSpace(S, id, details || {})); }

  function onSpaceClick(id) {
    if (!E.playerCanTake(S, id)) return;
    if (id === 'troughs') return troughDialog();
    if (id === 'special1' || id === 'special2') return buildingDialog(id);
    if (id === 'stall' && S.supply.stallTiles <= 0) {
      if (!confirm('No stall tiles are left in the supply. Take the Stall space anyway?')) return;
    }
    take(id);
  }

  function troughDialog() {
    const max = S.supply.troughs;
    if (max <= 0) {
      if (confirm('No feeding troughs are left in the supply. Take the space anyway?')) take('troughs', { troughs: 0 });
      return;
    }
    let opts = '';
    for (let k = 1; k <= max; k++) opts += `<option value="${k}">${k}</option>`;
    openDialog(`<h2>Feeding troughs</h2>
      <p>How many troughs did you place? The first is free; each additional one costs 3 wood.</p>
      <label class="field">Troughs placed <select id="dlgTroughs" class="input">${opts}</select></label>
      <div class="dlg-actions"><button class="btn" data-x="cancel">Cancel</button><button class="btn btn-primary" data-x="ok">Take space</button></div>`,
    (root) => {
      root.querySelector('[data-x=cancel]').addEventListener('click', closeDialog);
      root.querySelector('[data-x=ok]').addEventListener('click', () => take('troughs', { troughs: +$('dlgTroughs').value }));
    });
  }

  function availableBuildings() {
    return BLD.list.filter((b) => S.buildings[b.id].inPlay && !S.buildings[b.id].owner);
  }

  function buildingDialog(spaceId) {
    const avail = availableBuildings();
    let chosen = null; let second = null;
    const draw = () => {
      const extra = [];
      if (chosen === 'openStable') {
        const ownStalls = ['cowStall', 'pigStall'].filter((x) => E.owns(S, 'player', x));
        extra.push(`<label class="field">Which stall does the Open Stable replace?
          <select id="dlgReplaced" class="input"><option value="stall">A regular stall (tile returns to the supply)</option>
          ${ownStalls.map((x) => `<option value="${x}">${esc(E.bname(x))}</option>`).join('')}</select></label>`);
      }
      if (chosen === 'servantsHut') extra.push('<label class="check"><input type="checkbox" id="dlgHutTrough"> I also paid 2 wood for a feeding trough</label>');
      if (chosen === 'conservatory') {
        const rest = avail.filter((b) => b.id !== 'conservatory');
        extra.push(`<label class="field">Second building from the Conservatory (optional)
          <select id="dlgSecond" class="input"><option value="">None</option>${rest.map((b) => `<option value="${b.id}" ${second === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>`);
      }
      openDialog(`<h2>Which special building did you build?</h2>
        <p class="small muted">Tap a building. This marks it as yours so the Automa cannot build it.</p>
        <div class="bld-list">${avail.map((b) => buildingCard(b, { pickable: true }).replace('class="bld ', `class="bld ${chosen === b.id ? 'selected ' : ''}`)).join('') || '<p>No special buildings are available.</p>'}</div>
        ${extra.join('')}
        <div class="dlg-actions">
          <button class="btn" data-x="cancel">Cancel</button>
          <button class="btn" data-x="none" title="Take the space without recording a building">Take space without recording</button>
          <button class="btn btn-primary" data-x="ok" ${chosen ? '' : 'disabled'}>Build ${chosen ? esc(E.bname(chosen)) : ''}</button>
        </div>`,
      (root) => {
        root.querySelectorAll('.bld.pickable').forEach((el) => el.addEventListener('click', () => { chosen = el.dataset.bld; draw(); }));
        root.querySelector('[data-x=cancel]').addEventListener('click', closeDialog);
        root.querySelector('[data-x=none]').addEventListener('click', () => take(spaceId, {}));
        const sec = root.querySelector('#dlgSecond');
        if (sec) sec.addEventListener('change', () => { second = sec.value || null; });
        root.querySelector('[data-x=ok]').addEventListener('click', () => {
          if (!chosen) return;
          const d = { building: chosen };
          const rep = root.querySelector('#dlgReplaced'); if (rep) d.replaced = rep.value;
          const ht = root.querySelector('#dlgHutTrough'); if (ht) d.trough = ht.checked;
          if (sec && sec.value) d.second = sec.value;
          take(spaceId, d);
        });
      });
    };
    draw();
  }

  function showFinal() {
    const sc = E.automaScore(S);
    const draw = () => {
      const res = S.playerScore != null ? E.result(S, S.playerScore) : null;
      openDialog(`<h2>Final scoring</h2>
        <div class="gameover-score">
          <div>
            <h3>Automa</h3>
            <table class="score-table">
              ${E.ANIMALS.map((t) => `<tr><td>${icon(t)} ${t} (${sc.perType[t].count})</td><td>${sc.perType[t].count}</td></tr>`).join('')}
              <tr><td>Animal bonus</td><td>${fmt(sc.bonus)}</td></tr>
              <tr><td>Buildings</td><td>${fmt(sc.buildings)}</td></tr>
              <tr><td>Expansions</td><td>${fmt(sc.expansions)}</td></tr>
              <tr><td>Feeding troughs</td><td>${fmt(sc.troughs)}</td></tr>
              <tr><td>Built borders</td><td>${fmt(sc.borders)}</td></tr>
              ${sc.unused ? `<tr><td>Unused resources and borders</td><td>${fmt(sc.unused)}</td></tr>` : ''}
              <tr class="total"><td>Total</td><td>${fmt(sc.total)}</td></tr>
            </table>
          </div>
          <div>
            <h3>You</h3>
            <p class="small">Score your farm with the score pad: animals, animal bonus, fully used expansions (4 each) and buildings.</p>
            <label class="field">Your final score <input id="dlgScore" type="number" step="0.5" class="input" value="${S.playerScore != null ? S.playerScore : ''}"></label>
            <button class="btn btn-primary" data-x="calc">Compare</button>
          </div>
        </div>
        ${res ? `<div class="result-banner">${esc(res.text)}</div>` : ''}
        <div class="dlg-actions"><button class="btn" data-x="close">Close</button><button class="btn" data-x="new">New game</button></div>`,
      (root) => {
        root.querySelector('[data-x=calc]').addEventListener('click', () => {
          const v = parseFloat($('dlgScore').value);
          if (!Number.isFinite(v)) return;
          S.playerScore = v; save(); render(); draw();
        });
        root.querySelector('[data-x=close]').addEventListener('click', closeDialog);
        root.querySelector('[data-x=new]').addEventListener('click', () => { closeDialog(); showSetup(); });
      });
    };
    draw();
  }

  function showRules() {
    openDialog(`<div class="rules">
      <h2>How to play with this companion</h2>
      <p>This app runs EDP's solo rules for <em>Agricola: All Creatures Big and Small</em> (from the BoardGameGeek thread "EDP's solo rules"). You need your physical copy: you play your own farm on the table, and the app plays the Automa.</p>
      <h3>Each round</h3>
      <ol>
        <li><strong>Refill:</strong> the app refills every action space and moves the top border from the supply to Expand.</li>
        <li><strong>Work:</strong> take turns placing workers, starting with the start player. On your turn, place your worker on your physical board, then tap the same space here. The app clears the goods you took and blocks the space. On the Automa's turn, press <em>Roll D12</em>.</li>
        <li><strong>Breeding:</strong> breed your own animals. Then press <em>Resolve Automa breeding</em>.</li>
      </ol>
      <h3>How the Automa chooses</h3>
      <table>
        <tr><th>Roll</th><th>Action pair</th></tr>
        ${E.PAIR_NAMES.map((n, i) => `<tr><td>${i + 1}</td><td>${esc(n)}</td></tr>`).join('')}
        <tr><td>9 / 10</td><td>Left / right pair of the primary row</td></tr>
        <tr><td>11 / 12</td><td>Left / right pair of the secondary row</td></tr>
      </table>
      <p>Primary and secondary rows are the rows with the most and second-most borders. Borders count if they are next to the row in the supply or on an action space in the row (Expand is in row 2). Ties are settled at random among the tied rows.</p>
      <p>If both spaces of the pair are occupied or would have no effect, the Automa rerolls. If only one is usable, it takes that one. If both are usable, it takes the one that scores more points right now. Wood, stone and borders use the special tie rules from EDPS: most wood (tie: start player space), most stone, most borders built. Building resources / Expand compares points, then the number of items.</p>
      <h3>The Automa's farm</h3>
      <ul>
        <li>The Automa keeps any number of animals next to its board and breeds like a player.</li>
        <li>It builds as many borders as it can pay for and place. It builds as many troughs as score points. It places buildings and troughs in reading order (top-left to bottom-right, including expansions to the right).</li>
        <li>Special building effects trigger for the Automa as the EDPS building notes describe. One example: the Cattle Market always turns reed into animals.</li>
        <li>Scoring: animals, animal bonus and buildings as normal, plus 4 per expansion, 1 per trough and ½ per built border. You can change these values at setup.</li>
      </ul>
      <h3>Shared supply</h3>
      <p>Stall tiles, feeding troughs, farm expansions and special buildings are shared. The app updates them when you tap Stall, Feeding Troughs, Expand or Special Building. If something else changes them (for example your Farm Well or Building Firm), correct the count with + / −. Use <em>Undo</em> (Ctrl+Z) for mistakes.</p>
      <p>Winner: the higher score. In a tie, the player who was not start player in round 1 wins.</p>
      <div class="dlg-actions"><button class="btn btn-primary" data-x="close">Close</button></div>
    </div>`, (root) => root.querySelector('[data-x=close]').addEventListener('click', closeDialog));
  }

  // ------------------------------------------------------------------
  // Wiring
  // ------------------------------------------------------------------
  document.querySelectorAll('input[name=mode], input[name=draw]').forEach((el) => el.addEventListener('change', updateSetupVisibility));
  $('pickFilter').addEventListener('input', () => {
    const q = $('pickFilter').value.trim().toLowerCase();
    $('pickList').querySelectorAll('label').forEach((l) => { l.classList.toggle('hidden', !!q && !l.dataset.name.includes(q)); });
  });
  $('btnStart').addEventListener('click', startGame);
  $('btnResume').addEventListener('click', resumeGame);
  $('btnUndo').addEventListener('click', undo);
  $('btnRules').addEventListener('click', showRules);
  $('btnNew').addEventListener('click', () => {
    if (S && S.phase !== 'gameover' && !confirm('Start a new game? The current game stays saved until you start the new one.')) return;
    showSetup();
  });
  $('toggleEdit').addEventListener('change', renderAutoma);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(); });
  document.addEventListener('keydown', (e) => {
    if (dlg.open || !S || $('gameScreen').classList.contains('hidden')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && automaToAct()) doAutomaTurn();
  });

  const saved = load();
  if (saved) { S = saved.state; undoStack = saved.undo || []; showGame(); } else showSetup();
}());
