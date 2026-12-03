/* UI for the solo companion (EDP's solo rules). All rules live in engine.js. */
(function () {
  'use strict';
  const E = window.ACBS;
  const BOT = window.ACBS_BOT;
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
  const isBot = () => !!(S && S.bot);
  const oppName = () => (isBot() ? 'Bot' : 'Automa');
  const whoName = (w) => (w === 'player' ? 'You' : oppName());
  const botSide = (fn) => E.asSide('automa', fn);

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
  function opponentValue() { const el = document.querySelector('input[name=opponent]:checked'); return el ? el.value : 'edps'; }
  function updateSetupVisibility() {
    const need = E.MODES[modeValue()].extraBuildings;
    $('scoringFieldset').classList.toggle('hidden', opponentValue() === 'bot');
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
      recordFarm: $('optFarm').checked,
      opponent: opponentValue(),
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
    if (S.pf) E.settleAnimals(S, { quiet: true });
    showGame();
  }

  function showGame() {
    document.body.classList.toggle('vs-bot', isBot());
    $('decisionTitle').textContent = isBot() ? 'Bot decision' : 'Automa decision';
    $('automaTitle').textContent = isBot() ? 'Bot farm' : 'Automa farm';
    $('editLabel').classList.toggle('hidden', isBot());
    $('boardNote').textContent = isBot()
      ? 'The bot plays by the full player rules on its own farm.'
      : 'The number on each space is its D12 value. Borders to the right of each row decide rolls 9–12.';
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
    renderPlayerFarm();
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
        <span>${icon('worker', 'w-automa')} ${oppName()}: ${E.WORKERS - S.turn.placed.automa} left</span>
        <span>${icon('start')} Start player: ${whoName(S.roundStarter)}${S.startToken !== S.roundStarter ? ` (next round: ${whoName(S.startToken)})` : ''}</span>
      </div>`;
    const autoToggle = `<label class="check small"><input type="checkbox" id="chkAuto" ${S.settings.autoPlay ? 'checked' : ''}> Auto-play ${isBot() ? 'the bot' : 'Automa'}</label>`;
    if (E.pfBusy(S)) {
      const tp = taskPrompt();
      p.className = 'card prompt turn-player';
      p.innerHTML = `<div>${tp.main}</div><div class="prompt-actions">${tp.actions}</div>`;
      bindTaskPrompt(p);
      return;
    }
    if (S.phase === 'work' && who === 'player') {
      main = `<h3>Round ${S.round}: your turn</h3><p>Place a worker on your board, then tap the same action space here.${S.pf ? ' The app adds the goods to your supply and asks where you placed anything new.' : ''}</p>${workers}`;
      actions = autoToggle;
    } else if ((S.phase === 'work' || S.phase === 'extra') && who === 'automa' && isBot()) {
      main = `<h3>Round ${S.round}: bot's ${S.phase === 'extra' ? "Steward's Office action" : 'turn'}</h3><p>${rolling ? 'The bot is choosing its action…' : (S.settings.autoPlay ? 'The bot is about to play…' : "Press the button for the bot's turn (or press R).")}</p>${workers}`;
      actions = `${autoToggle}<button id="btnRoll" class="btn btn-automa btn-big" ${rolling ? 'disabled' : ''}>${icon('worker')} Bot's turn</button>`;
    } else if ((S.phase === 'work' || S.phase === 'extra') && who === 'automa') {
      main = `<h3>Round ${S.round}: Automa's ${S.phase === 'extra' ? "Steward's Office action" : 'turn'}</h3><p>${S.settings.autoPlay ? 'The Automa is rolling…' : 'Roll the D12 for the Automa (or press R).'}</p>${workers}`;
      actions = `${autoToggle}<button id="btnRoll" class="btn btn-automa btn-big" ${rolling ? 'disabled' : ''}>${icon('d12')} Roll D12</button>`;
    } else if (S.phase === 'extra' && who === 'player') {
      main = `<h3>Steward's Office</h3><p>Use one unoccupied action space without a worker: tap it here, or skip.</p>`;
      actions = '<button id="btnSkipExtra" class="btn">Skip</button>';
    } else if (S.phase === 'breeding') {
      const extras = [];
      const done = (S.pf && S.pf.preDone) || {};
      const preBtn = (what, label) => `<button class="btn btn-small" data-pre="${what}" ${done[what] === S.round ? 'disabled' : ''}>${label}</button>`;
      if (E.owns(S, 'player', 'homeWorkshop')) extras.push(preBtn('stall', S.pf ? 'Home Workshop: build a stall' : 'Home Workshop: I built a stall'));
      if (E.owns(S, 'player', 'joinery')) extras.push(preBtn('trough', S.pf ? 'Joinery: build a trough' : 'Joinery: I built a trough'));
      if (S.pf && E.owns(S, 'player', 'tradingStation')) extras.push(preBtn('trade', 'Trading Station: trade for an animal'));
      main = `<h3>Round ${S.round}: home and breeding phase</h3>
        <p>${S.pf ? `Workers return home. Press the button to breed your animals and the ${isBot() ? "bot's" : "Automa's"}. Each type with 2 or more animals gets 1 newborn if the farm has room for it.` : 'Workers return home. Breed your own animals: each type with 2 or more animals gets 1 newborn, and you must have room for it.'}</p>
        ${extras.length ? `<p class="small">Your before-breeding buildings: ${extras.join(' ')}</p>` : ''}`;
      actions = `<button id="btnBreed" class="btn btn-primary btn-big">${S.pf ? 'Resolve breeding' : `Resolve ${isBot() ? 'bot' : 'Automa'} breeding`}</button>`;
    } else if (S.phase === 'roundEnd') {
      const b = S.lastBreeding;
      const mine = b && b.playerBorn ? ` You: ${b.playerBorn.length ? 'gain 1 ' + b.playerBorn.join(', 1 ') : 'no newborns'}.` : '';
      const opp = b && isBot() ? `Bot: ${b.born && b.born.length ? 'gains 1 ' + b.born.join(', 1 ') : 'no newborns'}.` : (b ? b.msgs.map((m) => 'Automa ' + m).join(' ') : '');
      main = `<h3>End of round ${S.round}</h3><p>${b ? esc(opp + mine) : ''}</p>`;
      actions = `<button id="btnNextRound" class="btn btn-primary btn-big">Start round ${S.round + 1}</button>`;
    } else if (S.phase === 'gameover') {
      const res = finalPlayerScore() != null ? E.result(S, finalPlayerScore()) : null;
      main = `<h3>Game over</h3><p>The ${isBot() ? 'bot' : 'Automa'} scores <strong>${fmt(E.opponentScore(S))}</strong> points.${res ? ' ' + esc(res.text) : ' Enter your score to see who won.'}</p>`;
      main += S.pf
        ? `<p class="final-note"><strong>Before you press Final scoring:</strong> review how your animals are placed on your farm. Animals in the Pen do not score, and each pasture or building holds one type unless its tile says otherwise. Tap a pasture or building to move animals, or press <em>Arrange animals automatically</em>, to get the most points.</p>`
        : '<p class="final-note"><strong>Before you press Final scoring:</strong> review how your animals are placed on your farm board, so that as many animals as possible are housed and score.</p>';
      actions = '<button id="btnFinal" class="btn btn-primary btn-big">Final scoring</button>';
    }
    p.innerHTML = `<div>${main}</div><div class="prompt-actions">${actions}</div>`;
    p.querySelectorAll('.w-player').forEach((el) => { el.style.fill = 'var(--player)'; });
    p.querySelectorAll('.w-automa').forEach((el) => { el.style.fill = 'var(--automa)'; });

    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    on('btnRoll', doAutomaTurn);
    on('btnSkipExtra', () => commit(() => E.playerExtraSkip(S)));
    on('btnBreed', () => commit(() => (isBot() ? BOT.breed(S, Math.random) : E.resolveBreeding(S, Math.random))));
    on('btnNextRound', () => commit(() => { E.nextRound(S); if (isBot()) BOT.resolvePending(S); }));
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

  // Icons shown on each action space.
  const SPACE_ART = {
    sp: ['start', 'wood'], wood3: ['wood', 'wood', 'wood'], stone1: ['stone'], stone2: ['stone', 'stone'],
    fences: ['border', 'wood'], walls: ['border', 'stone'], bres: ['wood', 'stone', 'reed'], expand: ['expansion', 'border'],
    stall: ['stall'], troughs: ['trough'], reedSheep: ['reed', 'sheep'], pigSheep: ['pig', 'sheep'],
    stables: ['stable'], special1: ['building'], special2: ['building'], cowPig: ['cow', 'pig'], horseSheep: ['horse', 'sheep'],
  };

  function spaceHtml(sp) {
    const st = S.spaces[sp.id];
    const clickable = !rolling && E.playerCanTake(S, sp.id);
    const lastRec = isBot() ? S.lastBot : S.lastAutoma;
    const last = lastRec && lastRec.slot === sp.id && lastRec.round === S.round && st.occupant === 'automa';
    const cls = ['space', clickable ? 'clickable' : '', st.occupant ? 'occupied' : '', last ? 'last-automa' : ''].join(' ');
    const worker = st.occupant ? `<svg class="worker ${st.occupant}" aria-label="${whoName(st.occupant)}"><use href="#i-worker"/></svg>` : '';
    const isSpecial = sp.id === 'special1' || sp.id === 'special2';
    const title = `${sp.name}: ${sp.desc}${sp.refill ? ' Refill: ' + sp.refill + '.' : ''}`;
    return `<button class="${cls}" data-space="${sp.id}" ${clickable ? '' : 'tabindex="-1"'} title="${esc(title)}">
      ${isBot() ? '' : `<span class="die-badge">${dieValue(sp.id)}</span>`}
      <span class="space-name">${isSpecial ? icon('building', 'space-inline') : ''}${esc(sp.name)}</span>
      ${isSpecial ? '' : `<span class="space-art" aria-hidden="true">${SPACE_ART[sp.id].map((n) => icon(n)).join('')}</span>`}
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
      if (isBot()) continue;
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

  function renderBotDecision(el) {
    if (rolling) { el.innerHTML = '<p class="muted">The bot is comparing its options…</p>'; return; }
    const rec = S.lastBot;
    if (!rec) {
      el.innerHTML = `<p class="muted">The bot has not acted yet.</p>
        <p class="small">On its turn the bot tries every action space it can use, including each special building and payment it can afford. For each one it works out where it would place borders, troughs and buildings. It then scores the result: points now, plus the expected value of animals that can still breed, free room, resources and unused borders. It takes the action with the highest value.</p>`;
      return;
    }
    const rows = rec.ranking.map((x, i) => `<tr class="${i === 0 ? 'chosen' : ''}"><td>${esc(x.label)}</td><td>${fmt(Math.round(x.value * 10) / 10)}</td></tr>`).join('');
    el.innerHTML = `<p class="small muted">Round ${rec.round}${rec.extra ? " · Steward's Office extra action" : ''}</p>
      <div class="result"><strong>Bot takes ${esc(rec.label)}</strong><ul>${rec.lines.map((m) => `<li>${esc(m.charAt(0).toUpperCase() + m.slice(1))}.</li>`).join('') || '<li>No change to its farm.</li>'}</ul></div>
      <table class="eval-table"><thead><tr><th>Best options</th><th>Value</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="small muted">Value is the bot's rating of its position after the action, in points: its score, plus estimates for animals that can still breed, free room, resources and unused borders. Its score after this action is ${fmt(rec.score)}.</p>`;
  }

  function renderDecision() {
    const el = $('decision');
    if (isBot()) { renderBotDecision(el); return; }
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

  function renderBot() {
    const f = S.bot; const sc = botSide(() => E.pfScore(S));
    const stat = (k, val, sub) => `<span class="stat" title="${k}">${icon(k)}${val}${sub ? `<span class="sub">${sub}</span>` : ''}</span>`;
    const fit = sc.fit;
    $('automa').innerHTML = `
      <div class="automa-top">
        <div class="stat-group"><h3>Supply</h3><div class="stats">
          ${stat('wood', f.res.wood)}${stat('stone', f.res.stone)}${stat('reed', f.res.reed)}${stat('border', f.borders, 'unbuilt')}
          ${S.startToken === 'automa' ? `<span class="stat" title="Start player marker">${icon('start')}</span>` : ''}
          ${E.owns(S, 'automa', 'stoneCarver') ? `<span class="stat">Stone Carver: ${f.stoneCarver}</span>` : ''}
        </div></div>
        <div class="stat-group"><h3>Animals <span class="muted small">(bonus)</span></h3><div class="stats">
          ${E.ANIMALS.map((t) => stat(t, f.animals[t], `(${sc.perType[t].bonus > 0 ? '+' : ''}${sc.perType[t].bonus})`)).join('')}
        </div></div>
      </div>
      ${farmGridHtml(sc, 'automa')}
      <p class="farm-legend">The bot follows the same rules as you: it pays for everything, must house its animals and scores like a player. Highlighted edges and spaces show what it built in its last turn this round. Built borders: ${E.pfBordersBuilt(f)}.${f.flags.barnPending ? ' Barn: its next stall becomes a stable.' : ''}${f.flags.cluster ? ' Cottage Extension: its new buildings must touch an existing building.' : ''}${fit.penned ? ` ${fit.penned.n} ${fit.penned.type} are in the Pen and do not score.` : ''}</p>
      <table class="score-table">
        <tr><td>Animals</td><td>${fmt(sc.animals)}</td></tr>
        <tr><td>Animal bonus</td><td>${fmt(sc.bonus)}</td></tr>
        <tr><td>Buildings</td><td>${fmt(sc.buildings)}</td></tr>
        <tr><td>Expansions: ${sc.expansionsUsed} of ${sc.expansionsTotal} fully used, 4 points each</td><td>${fmt(sc.expansions)}</td></tr>
        <tr class="total"><td>Bot score now</td><td>${fmt(sc.total)}</td></tr>
      </table>`;
  }

  function renderAutoma() {
    if (isBot()) { renderBot(); return; }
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

  // A cost as icons: "3 [wood] 2 [stone]"; alternatives are joined with "or".
  function costHtml(c) {
    const keys = ['wood', 'stone', 'reed', 'pig', 'cow'].filter((k) => c[k]);
    if (!keys.length) return '<span class="cost-free">Free</span>';
    return keys.map((k) => `<span class="cost-item" title="${c[k]} ${k}">${c[k]}${icon(k)}</span>`).join('');
  }

  function buildingCard(b, opts) {
    const st = S.buildings[b.id];
    const owner = st.owner;
    // In the market, dim a building the player cannot pay for yet (only known when the farm is recorded).
    const unaffordable = !!(opts && opts.market && !owner && S.pf && !E.pfPayOptions(S, b.id).length);
    const cls = ['bld', b.basic ? 'basic' : '', owner ? 'taken-' + owner : '', opts && opts.pickable ? 'pickable' : '', unaffordable ? 'unaffordable' : ''].join(' ');
    const chip = owner ? `<span class="chip ${owner}">${owner === 'player' ? 'Yours' : oppName()}</span>`
      : `<span class="chip">${unaffordable ? 'Cannot afford yet' : 'Available'}</span>`;
    const costText = b.alt ? `${E.costText(b.cost)} or ${b.alt.map(E.costText).join(' or ')}` : E.costText(b.cost);
    const cost = [b.cost].concat(b.alt || []).map(costHtml).join('<span class="cost-or">or</span>');
    let btn = '';
    if (opts && opts.manage) {
      if (!owner) btn = `<button class="btn btn-small" data-own="${b.id}" data-v="1">Mark as yours</button>`;
      else if (owner === 'player') btn = `<button class="btn btn-small" data-own="${b.id}" data-v="0">Return</button>`;
    }
    return `<div class="${cls}" data-bld="${b.id}">
      <div class="bld-head"><span class="bld-name">${esc(b.name)}</span><span class="bld-pts">${esc(b.pts)} pts</span></div>
      <div class="bld-cost" title="Cost: ${esc(costText)}"><span class="cost-label">Cost</span>${cost}</div>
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
      <div class="bld-list">${inPlay.map((b) => buildingCard(b, { manage: true, market: true })).join('')}</div>`;
    $('shared').querySelectorAll('[data-sup]').forEach((b) => b.addEventListener('click', () => commit(() => E.adjust(S, 'supply.' + b.dataset.sup, +b.dataset.d))));
    $('shared').querySelectorAll('[data-own]').forEach((b) => b.addEventListener('click', () => commit(() => E.setPlayerBuilding(S, b.dataset.own, b.dataset.v === '1'))));
  }

  function renderLog() {
    const el = $('log');
    let h = ''; let round = 0;
    S.log.forEach((l) => {
      if (l.round !== round) { round = l.round; h += `<div class="round-head">Round ${round}</div>`; }
      const who = l.who === 'automa' ? `<span class="who">${oppName()}</span>` : '';
      h += `<div class="entry entry-${l.who}">${who}${esc(l.text)}</div>`;
    });
    el.innerHTML = h;
    el.scrollTop = el.scrollHeight;
  }

  // ------------------------------------------------------------------
  // Player farm record
  // ------------------------------------------------------------------
  const farmEditOn = () => !!(S.pf && $('toggleFarmEdit').checked);
  const PASTURE_TINTS = ['#8fbf55', '#9cc767', '#86b84c', '#a3cc70', '#7fb247', '#96c35e'];

  function capLabel(u) {
    if (!u) return '';
    if (u.mode === 'each') return `${u.caps[0]} of each`;
    if (u.mode === 'hayrick') return `${u.big}, or ${u.small}+${u.small}`;
    const types = E.ANIMALS.filter((t, i) => u.caps[i] > 0);
    if (!types.length) return '';
    if (types.length === 4) return `holds ${u.caps[0]}`;
    return types.map((t) => `${u.caps[E.ANIMALS.indexOf(t)]} ${t}`).join(' / ');
  }

  function pfTileHtml(b, pts, capTxt) {
    if (!b) return '';
    const name = b.kind === 'stall' ? 'Stall' : b.kind === 'stable' ? 'Stable' : (b.id === 'cottage' ? 'Cottage' : E.bname(b.id));
    const ic = b.kind === 'stall' ? 'stall' : b.kind === 'stable' ? 'stable' : 'building';
    const kind = b.kind === 'special' ? 'special' : b.kind;
    return `<div class="tile ${kind}" title="${esc(name)}">${icon(ic)}<span class="tname">${esc(name)}</span><span class="pts">${fmt(pts)} ${pts === 1 ? 'pt' : 'pts'}${capTxt ? ' · ' + esc(capTxt) : ''}</span></div>`;
  }

  function taskPrompt() {
    const info = E.taskInfo(S);
    const opts = info.options.map((o) => `<button class="btn btn-small ${o.active ? 'btn-primary' : ''}" data-pick="${esc(o.value)}">${esc(o.label)}</button>`).join(' ');
    const main = `<h3>Your farm: ${esc(info.title)}</h3><p>${esc(info.text)}</p>${opts ? `<div class="task-options">${opts}</div>` : ''}
      ${S.pf.tasks.length > 1 ? `<p class="small muted">Next: ${esc(S.pf.tasks.slice(1).map((t) => t.label).join(' · '))}</p>` : ''}`;
    const actions = `<button id="btnTaskDone" class="btn btn-primary btn-big" ${info.canDone ? '' : 'disabled'} title="${esc(info.canDone ? '' : info.blocker)}">${esc(info.doneLabel)}</button>`;
    return { main, actions };
  }

  function bindTaskPrompt(p) {
    p.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => commit(() => E.pfPick(S, b.dataset.pick))));
    const d = $('btnTaskDone');
    if (d) d.addEventListener('click', () => commit(() => E.pfDone(S)));
  }

  // The farm grid of the player (who = 'player') or of the bot (read-only;
  // the bot's last changes are highlighted).
  function farmGridHtml(sc, who) {
    const bot = who === 'automa';
    const pf = bot ? S.bot : S.pf; const an = sc.an; const W = pf.grid[0].length;
    const task = bot ? null : pf.tasks[0]; const edit = !bot && farmEditOn();
    const spots = task ? E.taskSpots(S, task) : [];
    const isSpot = (r, c) => spots.some((p) => p.r === r && p.c === c);
    const lb = bot && S.lastBot && S.lastBot.round === S.round ? S.lastBot : null;
    const placedHere = (r, c) => (lb ? lb.cells.some(([x, y]) => x === r && y === c)
      : task && (task.placed.some((p) => p.r === r && p.c === c && !p.kind) || (task.from && task.from.r === r && task.from.c === c)));
    const placedEdge = (k, r, c) => (lb ? lb.edges.some(([x, y, z]) => x === k && y === r && z === c)
      : task && task.kind === 'borders' && task.placed.some((p) => p.kind === k && p.r === r && p.c === c));
    const holding = (r, c) => (bot ? botSide(() => E.holdingAt(S, r, c)) : E.holdingAt(S, r, c));
    const cellTask = task && ['troughs', 'stall', 'stables', 'building', 'move'].includes(task.kind);
    const edgeTask = task && task.kind === 'borders';
    const pts = {}; sc.buildingList.forEach((x) => { pts[`${x.r},${x.c}`] = x.points; });
    let h = '';
    const edgeEl = (k, r, c, row, col) => {
      const on = (k === 'h' ? pf.h : pf.v)[r][c];
      const wall = !on && E.edgeClosed(pf, k, r, c);
      const fresh = placedEdge(k, r, c);
      const click = !bot && (edit || (edgeTask && (!wall || fresh)));
      const cls = ['edge', k === 'h' ? 'edge-h' : 'edge-v', on ? 'on' : '', wall ? 'wall' : '', fresh ? 'fresh' : '', click ? 'clickable' : ''].join(' ');
      return `<div class="${cls}" style="grid-row:${row};grid-column:${col}" ${click ? `data-edge="${k},${r},${c}" role="button" tabindex="0"` : ''} title="${on ? 'Border' : wall ? 'Building wall' : 'No border'}"></div>`;
    };
    for (let r = 0; r <= 3; r++) {
      for (let c = 0; c <= W; c++) h += `<div class="post" style="grid-row:${2 * r + 1};grid-column:${2 * c + 1}"></div>`;
      for (let c = 0; c < W; c++) h += edgeEl('h', r, c, 2 * r + 1, 2 * c + 2);
    }
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c <= W; c++) h += edgeEl('v', r, c, 2 * r + 2, 2 * c + 1);
      for (let c = 0; c < W; c++) {
        const cell = pf.grid[r][c];
        const pi = an.pastureOf[r][c];
        const ui = an.unitOf[r][c]; const u = ui >= 0 ? an.units[ui] : null;
        const first = u && u.cells[0][0] === r && u.cells[0][1] === c;
        const target = cellTask && isSpot(r, c);
        const fresh = placedHere(r, c);
        const click = !bot && (edit || (cellTask ? (target || fresh) : !!u));
        const cls = ['farm-cell', 'pcell', pf.cols[c] === 'exp' ? 'exp' : '', pi >= 0 ? 'pasture' : '', !an.used[r][c] ? 'unused' : '', target ? 'target' : '', fresh ? 'fresh' : '', click ? 'clickable' : ''].join(' ');
        const style = `grid-row:${2 * r + 2};grid-column:${2 * c + 2};${pi >= 0 ? `background:${PASTURE_TINTS[pi % PASTURE_TINTS.length]}` : ''}`;
        const held = u && first ? holding(r, c).content.reduce((x, y) => x + y, 0) : 0;
        const cap = first && u && !cell.b ? `<span class="cap-badge" title="${esc(u.label)}">${esc(u.kind === 'pasture' ? `Pasture ${held}/${u.caps[0]}` : capLabel(u))}</span>` : '';
        const a = cell.a || {};
        const herd = E.ANIMALS.filter((t) => a[t] > 0).map((t) => `<span class="herd" title="${a[t]} ${t}">${icon(t)}${a[t]}</span>`).join('');
        const tip = u ? `${u.label}: ${holding(r, c).contentText}` : 'Holds no animals';
        h += `<div class="${cls}" style="${style}" title="${esc(tip)}" ${click ? `data-cell="${r},${c}" role="button" tabindex="0"` : ''}>
          <div class="cell-main">${pfTileHtml(cell.b, pts[`${r},${c}`], u && cell.b ? capLabel(u) : '')}${cap}</div>
          <div class="cell-animals">${herd}</div>${cell.t ? icon('trough', 'trough') : ''}</div>`;
      }
    }
    return `<div class="pfarm-wrap"><div class="side-label">Forest side</div><div class="col-labels" style="grid-template-columns:repeat(${W}, 14px 74px) 14px">${pf.cols.map((k, i) => `<span style="grid-column:${2 * i + 2}" class="col-label">${k === 'exp' ? 'Expansion' : 'Farm board'}</span>`).join('')}</div>
      <div class="pfarm ${bot ? 'bot' : ''}" style="grid-template-columns:repeat(${W}, 14px 74px) 14px">${h}</div><div class="side-label">Road side</div></div>`;
  }

  function renderPlayerFarm() {
    const el = $('playerFarm');
    $('farmEditLabel').classList.toggle('hidden', !S.pf);
    if (!S.pf) {
      el.innerHTML = `<p class="muted">Your farm is not recorded in this game. Play it on the table and enter your score at the end, or start recording it now.</p>
        <button class="btn" id="btnStartFarm">Start recording my farm</button>`;
      $('btnStartFarm').addEventListener('click', () => { $('toggleFarmEdit').checked = true; commit(() => E.startFarmRecord(S)); });
      return;
    }
    const pf = S.pf; const sc = E.pfScore(S); const edit = farmEditOn();
    const task = pf.tasks[0];
    const animalAdj = edit || (task && (task.kind === 'release' || task.kind === 'adjust'));
    const adj = (path) => (edit ? `<span class="adj"><button data-padj="${path}" data-d="-1" title="Remove 1">−</button><button data-padj="${path}" data-d="1" title="Add 1">+</button></span>` : '');
    const aadj = (t) => (animalAdj ? `<span class="adj"><button data-anim="${t}" data-d="-1" title="Return 1">−</button><button data-anim="${t}" data-d="1" title="Add 1">+</button></span>` : '');
    const stat = (k, val, extra, sub) => `<span class="stat" title="${k}">${icon(k)}${val}${sub ? `<span class="sub">${sub}</span>` : ''}${extra}</span>`;
    const fit = sc.fit;
    const fitText = fit.fits
      ? `Your farm can hold all ${fit.total} of your animals.${fit.penned ? ` ${fit.penned.n} ${fit.penned.type} must stay in the Pen and do not score.` : ''}`
      : `No room on your farm for ${E.animalsText(E.ANIMALS.map((t) => fit.unplaced[t]))}. Return animals or build more room.`;
    const ab = [];
    const busy = pf.tasks.length > 0;
    const abBtn = (id, label) => `<button class="btn btn-small" data-ability="${id}" ${busy ? 'disabled' : ''}>${esc(label)}</button>`;
    if (E.owns(S, 'player', 'cattleMarket')) ab.push(abBtn('cattleMarket', 'Cattle Market: 1 reed → 1 animal'));
    if (E.owns(S, 'player', 'animalTrader')) ab.push(abBtn('animalTrader', 'Animal Trader: trade animals'));
    if (E.owns(S, 'player', 'buildingFirm')) ab.push(abBtn('buildingFirm', 'Building Firm: trough → stall (2 stone)'));
    if (E.owns(S, 'player', 'assemblyHall')) ab.push(abBtn('assemblyHall', 'Assembly Hall: give 1 border, build 1'));
    if (E.owns(S, 'player', 'carpenter')) {
      ab.push(abBtn('carpenterStall', 'Carpenter: move a stall'));
      ab.push(abBtn('carpenterTrough', 'Carpenter: move a trough'));
    }
    const expCtl = edit ? `<div class="exp-ctl small">Expansions:
        <button class="btn btn-small" data-exp="left,1">Add on left</button><button class="btn btn-small" data-exp="right,1">Add on right</button>
        <button class="btn btn-small" data-exp="left,0">Remove left</button><button class="btn btn-small" data-exp="right,0">Remove right</button></div>` : '';
    el.innerHTML = `
      <div class="automa-top">
        <div class="stat-group"><h3>Supply</h3><div class="stats">
          ${stat('wood', pf.res.wood, adj('pf.res.wood'))}
          ${stat('stone', pf.res.stone, adj('pf.res.stone'))}
          ${stat('reed', pf.res.reed, adj('pf.res.reed'))}
          ${stat('border', pf.borders, adj('pf.borders'), 'unbuilt')}
          ${S.startToken === 'player' ? `<span class="stat" title="Start player marker">${icon('start')}</span>` : ''}
          ${E.owns(S, 'player', 'stoneCarver') ? `<span class="stat">Stone Carver: ${pf.stoneCarver}${adj('pf.stoneCarver')}</span>` : ''}
        </div></div>
        <div class="stat-group"><h3>Animals <span class="muted small">(bonus)</span></h3><div class="stats">
          ${E.ANIMALS.map((t) => stat(t, pf.animals[t], aadj(t), `(${sc.perType[t].bonus > 0 ? '+' : ''}${sc.perType[t].bonus})`)).join('')}
        </div></div>
      </div>
      <p class="fit ${fit.fits ? 'ok' : 'over'}">${esc(fitText)}</p>
      <div class="abilities">${ab.join(' ')}<button class="btn btn-small" id="btnArrange" ${busy && !(task && task.kind === 'release') ? 'disabled' : ''} title="Let the app place all your animals for the best fit">Arrange animals automatically</button></div>
      ${farmGridHtml(sc, 'player')}
      ${expCtl}
      <p class="farm-legend">${edit ? 'Edit farm is on: tap an edge to add or remove a border, or tap a space to change its trough or building. Changes here cost nothing.' : 'Tap a pasture or building to change which animals are in it. Yellow edges are borders; brown edges are building walls. Lighter green areas are fully enclosed pastures.'}
        Built borders: ${E.pfBordersBuilt(pf)}.${pf.flags.barnPending ? ' Barn: your next stall becomes a stable.' : ''}${pf.flags.cluster ? ' Cottage Extension: new buildings must touch an existing building.' : ''}</p>
      <table class="score-table">
        <tr><td>Animals${fit.penned ? ` (${fit.penned.n} in the Pen do not score)` : ''}</td><td>${fmt(sc.animals)}</td></tr>
        <tr><td>Animal bonus</td><td>${fmt(sc.bonus)}</td></tr>
        <tr><td>Buildings</td><td>${fmt(sc.buildings)}</td></tr>
        <tr><td>Expansions: ${sc.expansionsUsed} of ${sc.expansionsTotal} fully used, 4 points each</td><td>${fmt(sc.expansions)}</td></tr>
        <tr class="total"><td>Your score now</td><td>${fmt(sc.total)}</td></tr>
      </table>`;
    el.querySelectorAll('[data-padj]').forEach((b) => b.addEventListener('click', () => commit(() => E.adjust(S, b.dataset.padj, +b.dataset.d))));
    el.querySelectorAll('[data-anim]').forEach((b) => b.addEventListener('click', () => commit(() => E.pfAnimal(S, b.dataset.anim, +b.dataset.d))));
    el.querySelectorAll('[data-exp]').forEach((b) => b.addEventListener('click', () => {
      const [side, add] = b.dataset.exp.split(',');
      commit(() => E.pfEditExpansion(S, side, add === '1'));
    }));
    const arr = $('btnArrange');
    if (arr) arr.addEventListener('click', () => commit(() => E.pfAutoArrange(S)));
    el.querySelectorAll('[data-ability]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.ability === 'animalTrader') return traderDialog();
      commit(() => E.pfAbility(S, b.dataset.ability));
    }));
    const act = (node, fn) => {
      node.addEventListener('click', fn);
      node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
    };
    el.querySelectorAll('[data-edge]').forEach((n) => act(n, () => {
      const [k, r, c] = n.dataset.edge.split(',');
      if (farmEditOn()) commit(() => E.pfEditEdge(S, k, +r, +c));
      else commit(() => E.pfEdge(S, k, +r, +c));
    }));
    el.querySelectorAll('[data-cell]').forEach((n) => act(n, () => {
      const [r, c] = n.dataset.cell.split(',').map(Number);
      const t = S.pf.tasks[0];
      if (farmEditOn()) editCellDialog(r, c);
      else if (t && ['troughs', 'stall', 'stables', 'building', 'move'].includes(t.kind)) commit(() => E.pfCell(S, r, c));
      else holdingDialog(r, c);
    }));
  }

  function holdingDialog(r, c) {
    const h = E.holdingAt(S, r, c);
    if (!h) return;
    const u = h.unit; const pf = S.pf;
    const allowed = E.ANIMALS.filter((t, i) => u.caps[i] > 0);
    const owned = E.ANIMALS.filter((t) => pf.animals[t] > 0).map((t) => `${pf.animals[t]} ${t}`).join(', ') || 'no animals';
    openDialog(`<h2>${esc(u.label)}</h2>
      <p>Holds ${esc(h.rule)}. It holds ${esc(h.contentText)} now.</p>
      <p class="small muted">You own ${esc(owned)}. Animals you add here come from elsewhere on your farm. Animals you take out go to free room elsewhere, or you return them.</p>
      <div class="score-opts">
        ${allowed.map((t) => `<label class="field"><span class="field-name">${icon(t)} ${t}</span><input type="number" class="input" min="0" max="${pf.animals[t]}" data-hold="${t}" value="${h.content[E.ANIMALS.indexOf(t)]}"></label>`).join('')}
      </div>
      <div class="dlg-actions"><button class="btn" data-x="cancel">Cancel</button><button class="btn btn-primary" data-x="ok">Save</button></div>`,
    (root) => {
      root.querySelector('[data-x=cancel]').addEventListener('click', closeDialog);
      root.querySelector('[data-x=ok]').addEventListener('click', () => {
        const want = {};
        root.querySelectorAll('[data-hold]').forEach((i) => { want[i.dataset.hold] = +i.value || 0; });
        closeDialog();
        commit(() => E.pfSetHolding(S, r, c, want));
      });
    });
  }

  function editCellDialog(r, c) {
    const cell = S.pf.grid[r][c];
    const cur = cell.b ? (cell.b.kind === 'special' ? cell.b.id : cell.b.kind) : '';
    const specials = BLD.list.filter((b) => S.buildings[b.id].inPlay && S.buildings[b.id].owner !== 'automa');
    const opt = (v, label) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(label)}</option>`;
    openDialog(`<h2>Edit farm space</h2>
      <p class="small muted">Row ${r + 1}, column ${c + 1}. Changes here do not cost resources. Stall tiles and troughs move between your farm and the shared supply.</p>
      <label class="check"><input type="checkbox" id="dlgTrough" ${cell.t ? 'checked' : ''}> Feeding trough on this space</label>
      <label class="field">Building
        <select id="dlgBuilding" class="input">
          ${opt('', 'None')}${opt('cottage', 'Cottage')}${opt('stall', 'Stall')}${opt('stable', 'Stable')}
          ${specials.map((b) => opt(b.id, b.name + (S.buildings[b.id].owner === 'player' ? ' (yours)' : ''))).join('')}
        </select></label>
      <div class="dlg-actions"><button class="btn" data-x="cancel">Cancel</button><button class="btn btn-primary" data-x="ok">Save</button></div>`,
    (root) => {
      root.querySelector('[data-x=cancel]').addEventListener('click', closeDialog);
      root.querySelector('[data-x=ok]').addEventListener('click', () => {
        const change = { trough: $('dlgTrough').checked, building: $('dlgBuilding').value || null };
        closeDialog();
        commit(() => E.pfEditCell(S, r, c, change));
      });
    });
  }

  function traderDialog() {
    const sel = (id, def) => `<select id="${id}" class="input">${E.ANIMALS.map((t) => `<option value="${t}" ${t === def ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    openDialog(`<h2>Animal Trader</h2>
      <p>Give 1 animal each of two different types and get 1 animal of a third type.</p>
      <div class="score-opts">
        <label class="field">Give ${sel('dlgT1', 'sheep')}</label>
        <label class="field">and ${sel('dlgT2', 'pig')}</label>
        <label class="field">Get ${sel('dlgT3', 'cow')}</label>
      </div>
      <div class="dlg-actions"><button class="btn" data-x="cancel">Cancel</button><button class="btn btn-primary" data-x="ok">Trade</button></div>`,
    (root) => {
      root.querySelector('[data-x=cancel]').addEventListener('click', closeDialog);
      root.querySelector('[data-x=ok]').addEventListener('click', () => {
        const v = ['dlgT1', 'dlgT2', 'dlgT3'].map((id) => $(id).value);
        closeDialog();
        commit(() => E.pfAbility(S, 'animalTrader', v));
      });
    });
  }

  // ------------------------------------------------------------------
  // Automa turns
  // ------------------------------------------------------------------
  function automaToAct() {
    return S && !E.pfBusy(S) && ((S.phase === 'work' && S.turn.current === 'automa') || (S.phase === 'extra' && S.extraQueue[0] === 'automa'));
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
    if (isBot()) {
      // Let the browser draw the "thinking" state before the bot computes.
      setTimeout(() => { rolling = false; commit(() => BOT.takeTurn(S, Math.random, 'automa')); }, 60);
      return;
    }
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
    if (S.pf) {
      const pf = S.pf; let why = '';
      if (id === 'stall' && (pf.res.stone < 3 || pf.res.reed < 1)) why = 'You do not have 3 stone and 1 reed for a stall.';
      else if (id === 'stall' && S.supply.stallTiles <= 0) why = 'No stall tiles are left in the supply.';
      else if (id === 'fences' && (pf.res.wood < 1 || pf.borders < 1)) why = 'You need 1 wood and 1 border for each fence.';
      else if (id === 'walls' && pf.borders < 1) why = 'You have no borders in your supply.';
      else if (id === 'stables' && !pf.grid.flat().some((c) => c.b && c.b.kind === 'stall')) why = 'You have no stall to upgrade.';
      else if (id === 'troughs' && S.supply.troughs <= 0) why = 'No feeding troughs are left in the supply.';
      if (why && !confirm(`${why} Take the space anyway?`)) return;
      if (id === 'troughs' || id === 'stall') return take(id);
    }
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

  function buildingDialogFarm(spaceId) {
    const avail = availableBuildings();
    let chosen = null; let payIdx = 0; let second = null;
    const draw = () => {
      const extra = [];
      const pays = chosen ? E.pfPayOptions(S, chosen) : [];
      if (pays.length > 1) {
        extra.push(`<div class="field">Pay with ${pays.map((c, i) => `<label class="radio"><input type="radio" name="dlgPay" value="${i}" ${i === payIdx ? 'checked' : ''}> ${esc(E.costText(c))}</label>`).join('')}</div>`);
      }
      if (chosen === 'conservatory') {
        const rest = avail.filter((b) => b.id !== 'conservatory' && E.pfBuildable(S, b.id, { adjacentLater: true }).ok);
        extra.push(`<label class="field">Second building next to the Conservatory (optional; you pay its cost too)
          <select id="dlgSecond" class="input"><option value="">None</option>${rest.map((b) => `<option value="${b.id}" ${second === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>`);
      }
      const cards = avail.map((b) => {
        const chk = E.pfBuildable(S, b.id);
        let html = buildingCard(b, { pickable: chk.ok });
        if (chosen === b.id) html = html.replace('class="bld ', 'class="bld selected ');
        if (!chk.ok) html = html.replace('class="bld ', 'class="bld unavailable ').replace('<div class="bld-foot">', `<div class="bld-why">${esc(chk.reason)}</div><div class="bld-foot">`);
        return html;
      }).join('');
      openDialog(`<h2>Which special building did you build?</h2>
        <p class="small muted">Tap a building. The app takes its cost from your supply. Then tap the farm space where you placed it.</p>
        <div class="bld-list">${cards || '<p>No special buildings are available.</p>'}</div>
        ${extra.join('')}
        <div class="dlg-actions">
          <button class="btn" data-x="cancel">Cancel</button>
          <button class="btn" data-x="none" title="Take the space without recording a building">Take space without recording</button>
          <button class="btn btn-primary" data-x="ok" ${chosen ? '' : 'disabled'}>Build ${chosen ? esc(E.bname(chosen)) : ''}</button>
        </div>`,
      (root) => {
        root.querySelectorAll('.bld.pickable').forEach((el) => el.addEventListener('click', () => { chosen = el.dataset.bld; payIdx = 0; draw(); }));
        root.querySelectorAll('input[name=dlgPay]').forEach((el) => el.addEventListener('change', () => { payIdx = +el.value; }));
        root.querySelector('[data-x=cancel]').addEventListener('click', closeDialog);
        root.querySelector('[data-x=none]').addEventListener('click', () => take(spaceId, {}));
        const sec = root.querySelector('#dlgSecond');
        if (sec) sec.addEventListener('change', () => { second = sec.value || null; });
        root.querySelector('[data-x=ok]').addEventListener('click', () => {
          if (!chosen) return;
          const d = { building: chosen, pay: E.pfPayOptions(S, chosen)[payIdx] };
          if (sec && sec.value) d.second = sec.value;
          take(spaceId, d);
        });
      });
    };
    draw();
  }

  function buildingDialog(spaceId) {
    if (S.pf) return buildingDialogFarm(spaceId);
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

  function finalPlayerScore() {
    if (S.playerScore != null) return S.playerScore;
    return S.pf ? E.pfScore(S).total : null;
  }

  function opponentScoreHtml() {
    if (isBot()) {
      const b = botSide(() => E.pfScore(S));
      return `<table class="score-table">
          ${E.ANIMALS.map((t) => `<tr><td>${icon(t)} ${t} (${b.perType[t].count}${b.perType[t].scored !== b.perType[t].count ? `, ${b.perType[t].scored} scored` : ''})</td><td>${b.perType[t].scored}</td></tr>`).join('')}
          <tr><td>Animal bonus</td><td>${fmt(b.bonus)}</td></tr>
          <tr><td>Buildings</td><td>${fmt(b.buildings)}</td></tr>
          <tr><td>Fully used expansions (${b.expansionsUsed})</td><td>${fmt(b.expansions)}</td></tr>
          <tr class="total"><td>Total</td><td>${fmt(b.total)}</td></tr>
        </table>`;
    }
    const sc = E.automaScore(S);
    return `<table class="score-table">
          ${E.ANIMALS.map((t) => `<tr><td>${icon(t)} ${t} (${sc.perType[t].count})</td><td>${sc.perType[t].count}</td></tr>`).join('')}
          <tr><td>Animal bonus</td><td>${fmt(sc.bonus)}</td></tr>
          <tr><td>Buildings</td><td>${fmt(sc.buildings)}</td></tr>
          <tr><td>Expansions</td><td>${fmt(sc.expansions)}</td></tr>
          <tr><td>Feeding troughs</td><td>${fmt(sc.troughs)}</td></tr>
          <tr><td>Built borders</td><td>${fmt(sc.borders)}</td></tr>
          ${sc.unused ? `<tr><td>Unused resources and borders</td><td>${fmt(sc.unused)}</td></tr>` : ''}
          <tr class="total"><td>Total</td><td>${fmt(sc.total)}</td></tr>
        </table>`;
  }

  function showFinal() {
    const draw = () => {
      const fs = finalPlayerScore();
      const res = fs != null ? E.result(S, fs) : null;
      let mine = `<p class="small">Score your farm with the score pad: animals, animal bonus, fully used expansions (4 each) and buildings.</p>
            <label class="field">Your final score <input id="dlgScore" type="number" step="0.5" class="input" value="${S.playerScore != null ? S.playerScore : ''}"></label>
            <button class="btn btn-primary" data-x="calc">Compare</button>`;
      if (S.pf) {
        const ps = E.pfScore(S);
        mine = `<table class="score-table">
              ${E.ANIMALS.map((t) => `<tr><td>${icon(t)} ${t} (${ps.perType[t].count}${ps.perType[t].scored !== ps.perType[t].count ? `, ${ps.perType[t].scored} scored` : ''})</td><td>${ps.perType[t].scored}</td></tr>`).join('')}
              <tr><td>Animal bonus</td><td>${fmt(ps.bonus)}</td></tr>
              <tr><td>Buildings</td><td>${fmt(ps.buildings)}</td></tr>
              <tr><td>Fully used expansions (${ps.expansionsUsed})</td><td>${fmt(ps.expansions)}</td></tr>
              <tr class="total"><td>Total from your recorded farm</td><td>${fmt(ps.total)}</td></tr>
            </table>
            ${ps.fit.fits ? '' : `<p class="small warn">Your recorded farm cannot hold all your animals. Check the farm before you compare scores.</p>`}
            <label class="field">Different score from your score pad (optional) <input id="dlgScore" type="number" step="0.5" class="input" value="${S.playerScore != null ? S.playerScore : ''}"></label>
            <div class="dlg-row"><button class="btn" data-x="calc">Use this score</button>${S.playerScore != null ? '<button class="btn" data-x="clear">Use the recorded farm</button>' : ''}</div>`;
      }
      openDialog(`<h2>Final scoring</h2>
        <div class="gameover-score">
          <div>
            <h3>${isBot() ? 'Bot' : 'Automa'}</h3>
            ${opponentScoreHtml()}
          </div>
          <div>
            <h3>You</h3>
            ${mine}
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
        const clr = root.querySelector('[data-x=clear]');
        if (clr) clr.addEventListener('click', () => { S.playerScore = null; save(); render(); draw(); });
        root.querySelector('[data-x=close]').addEventListener('click', closeDialog);
        root.querySelector('[data-x=new]').addEventListener('click', () => { closeDialog(); showSetup(); });
      });
    };
    draw();
  }

  function showRules() {
    openDialog(`<div class="rules">
      <h2>How to play with this companion</h2>
      <p>This app runs EDP's solo rules for <em>Agricola: All Creatures Big and Small</em> (from the BoardGameGeek thread <a href="https://boardgamegeek.com/thread/2474914/solo-edps-solo-rules-for-agricola-all-creatures-bi" target="_blank" rel="noopener">EDP's solo rules</a>). You need your physical copy: you play your own farm on the table, and the app plays the Automa.</p>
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
      <p>If both spaces of the pair are occupied or would have no effect, the Automa rerolls. If only one is usable, it takes that one. If both are usable, it takes the one that scores more points right now. Wood, stone and borders use the special tie rules from EDP's solo rules: most wood (tie: start player space), most stone, most borders built. Building resources / Expand compares points, then the number of items.</p>
      <h3>The Automa's farm</h3>
      <ul>
        <li>The Automa keeps any number of animals next to its board and breeds like a player.</li>
        <li>It builds as many borders as it can pay for and place. It builds as many troughs as score points. It places buildings and troughs in reading order (top-left to bottom-right, including expansions to the right).</li>
        <li>Special building effects trigger for the Automa as the building notes in EDP's solo rules describe. One example: the Cattle Market always turns reed into animals.</li>
        <li>Scoring: animals, animal bonus and buildings as normal, plus 4 per expansion, 1 per trough and ½ per built border. You can change these values at setup.</li>
      </ul>
      <h3>Recording your farm</h3>
      <p>If you turn on <em>Record my farm</em> at setup (or press <em>Start recording my farm</em>), the app keeps your supply, animals and farm. When you tap an action space, the app adds the goods to your supply. For borders, troughs, stalls, stables, expansions and buildings, it then asks you to tap where you placed them on the farm shown in the app, and it takes the cost from your supply. Play continues when you press <em>Done</em>.</p>
      <ul>
        <li>The app checks that your animals fit: 2 per pasture space, 1 in the Cottage, 3 per stall, 5 per stable, building capacities from the tiles, and ×2 for each feeding trough. An unenclosed trough holds 1 animal. If animals do not fit, it asks you to return some.</li>
        <li>The farm shows which animals are on each space. The app places new animals in free room, and rearranges them only when that is the only way to fit them. Tap a pasture or building to change its animals yourself.</li>
        <li>At breeding, the app adds each newborn your farm has room for. If there is room for only some, you choose which to keep.</li>
        <li>Your score updates live: animals, animal bonus, buildings and 4 points per fully used expansion.</li>
        <li><em>Edit farm</em> lets you change anything directly, at no cost, to match the table.</li>
      </ul>
      <h3>Playing against the strategic bot</h3>
      <p>Choose <em>Strategic bot</em> at setup to play against a computer player instead of the Automa. The bot uses the same rules as you. It pays for its borders, troughs, stalls and buildings, places them on real spaces of its own farm, must house its animals and returns those it has no room for. It scores like a player: animals, animal bonus, buildings and 4 points per fully used expansion.</p>
      <ul>
        <li>On the bot's turn, press <em>Bot's turn</em> (or R). The bot tries every action space it can use, including each special building and payment it can afford. For each option it works out where it would place everything, then rates the result.</li>
        <li>The rating is the bot's score after the action, plus estimates for animals that can still breed (only as far as its farm has room), free room, building resources, unused borders and partly used expansions. These estimates fall to zero as the game ends. The bot also checks the best options together with a second action in the same round.</li>
        <li>The <em>Bot decision</em> panel lists its best options with their ratings. The bot's farm highlights what it built in its last turn this round. Copy its moves to the physical board if you keep one in sync.</li>
        <li>The bot does not use the Assembly Hall or the Carpenter. It uses the Cattle Market, Animal Trader and Building Firm when they raise its rating.</li>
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
  document.querySelectorAll('input[name=mode], input[name=draw], input[name=opponent]').forEach((el) => el.addEventListener('change', updateSetupVisibility));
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
  $('toggleFarmEdit').addEventListener('change', () => { if (S) renderPlayerFarm(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(); });
  document.addEventListener('keydown', (e) => {
    if (dlg.open || !S || $('gameScreen').classList.contains('hidden')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && automaToAct()) doAutomaTurn();
  });

  const saved = load();
  if (saved) {
    S = saved.state; undoStack = saved.undo || [];
    if (S.pf) E.settleAnimals(S, { quiet: true });
    showGame();
  } else showSetup();
}());
