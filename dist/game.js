(() => {
  const $ = (id) => document.getElementById(id);
  const { DEFAULT_SHAPE, clamp } = OngEngine;
  const KEY = 'pig-ong-v1';
  const guest = '__guest__';
  const newPig = (name) => ({
    name, stamina: 1, mass: 1, energy: 100, balance: 100,
    feed: 2, daily: '', rings: 0, crowns: 0, shape: { ...DEFAULT_SHAPE }
  });
  function read() {
    try {
      const data = JSON.parse(localStorage.getItem(KEY));
      if (data && Array.isArray(data.profiles) && data.profiles.length) return data;
    } catch { /* A fresh profile can run without storage. */ }
    return { active: guest, profiles: [{ id: guest, ...newPig('糯米猪') }] };
  }
  const data = read();
  let onlineAccount = null;
  let hasEnteredLobby = false;
  function ensureGuestProfile() {
    let found = data.profiles.find(p => p.id === guest);
    if (!found) {
      found = { id: guest, ...newPig('糯米猪') };
      data.profiles.unshift(found);
    }
    return found;
  }
  let profile = data.active === guest ? ensureGuestProfile() : (data.profiles.find(p => p.id === data.active) || ensureGuestProfile());
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch { say('浏览器存储不可用，本次修改保留到关闭页面。'); }
  };
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const setHidden = (id, value) => { const el = $(id); if (el) el.hidden = value; };
  function findButtonTextNode(el) {
    if (!el) return null;
    const explicit = el.querySelector('[data-label], .btn-label, .rail-label, .card-label, .card-title, .dock-label, .snack-title, .snack-name, .feed-card-title, b, strong');
    if (explicit) return explicit;
    const spans = [...el.querySelectorAll('span')].filter(s =>
      !s.hasAttribute('aria-hidden') && !s.classList.contains('plus-badge') && !s.classList.contains('cost-tag') && !s.querySelector('svg') && s.textContent.trim().length > 1);
    if (spans.length) return spans.at(-1);
    return el.querySelector('svg') ? null : el;
  }
  function getButtonLabel(el, fallback = '') {
    const node = findButtonTextNode(el);
    return node?.textContent?.trim() || fallback;
  }
  function setButtonLabel(el, text) {
    if (!el) return;
    const node = findButtonTextNode(el);
    if (node) node.textContent = text;
  }
  let mode = 'practice', round = 0, phase = 'idle';
  function selectedMode() {
    const select = $('practice-mode');
    if (select && !Object.hasOwn(OngEngine.MODES, select.value)) select.value = 'duel';
    return select && Object.hasOwn(OngEngine.MODES, select.value) ? select.value : 'duel';
  }
  function modeLobbyLabel(modeKey) {
    const label = OngEngine.MODES[modeKey]?.label || '1v1';
    return modeKey === 'duel' ? '1v1 练习擂台' : label + ' 练习';
  }
  function syncUiState() {
    let next = 'splash';
    if (hasEnteredLobby) {
      if (phase === 'active' || phase === 'paused') next = 'playing';
      else if (phase === 'result') next = 'result';
      else next = 'lobby';
    }
    if (document.body && document.body.dataset.uiState !== next) {
      document.body.dataset.uiState = next;
    }
    document.body?.classList.toggle('is-cup-paused', phase === 'paused');
    $('overlay')?.classList.toggle('is-cup-paused', phase === 'paused');
  }
  let game = OngEngine.create(profile), pressed = new Set();
  let drag = null, swipeTail = null, sculptDrag = null;
  let wantFart = false, wantBoost = false, draft = null, sculptView = null;
  let sculptHistory = [];
  let toastTimer, previousArena = null;
  let last = 0, accumulator = 0, nextPulse = 0;
  let lastHud = '';
  let nextHud = 0, nextRender = 0, lastRenderPhase;
  const snapshots = [];
  let endPose = null;
  let endBlendMs = 0;
  let endVisualTime = 0, pendingFinishAudio = '';
  let lastPacketAt = 0, packetJitter = 0, visualClock = 0, visualAt = 0;
  const freeGlideLead = .075;
  let graphics;
  function prepareGraphics() {
    graphics ||= import('./arena3d.js').catch(() => null);
    return graphics;
  }
  let prediction = null, correctionX = 0, correctionY = 0, correctionA = 0;
  let cupActive = false, resultAt = 0, nextCheer = 0;
  const heardEffects = new Map();
  const onlineEffects = new Map();
  const stage = $('arena');
  const stagePanel = $('stage');
  const forcedLandscape = () => document.documentElement.classList.contains('game-landscape');
  const pointerPoint = event => forcedLandscape() ? { x: event.clientY, y: -event.clientX } :
    { x: event.clientX, y: event.clientY };
  function controlRect(element) {
    const rect = element.getBoundingClientRect();
    return forcedLandscape() ? { left: rect.top, top: -rect.right, width: rect.height, height: rect.width } : rect;
  }
  const stick = $('move-stick');
  const knob = stick.firstElementChild;
  const transparency = $('stick-opacity');
  const controlSize = $('stick-size'), controlTarget = $('control-target');
  const defaultStick = { x: .12, y: .68, transparency: 35, size: 100 };
  let stickLayout = { ...defaultStick }, fartLayout, stickPointer = null;
  let stickX = 0, stickY = 0;
  const sculpt = $('sculpt');
  const defaultSkillPositions = {
    spin: { edge: 'right', along: .71 },
    fart: { edge: 'bottom', along: .85 }
  };
  const skillPositions = {
    spin: { ...defaultSkillPositions.spin },
    fart: { ...defaultSkillPositions.fart }
  };
  let editingSkills = false, skillPointer = null;
  try {
    const stored = JSON.parse(localStorage.getItem('pig-ong-skills'));
    for (const id of ['spin', 'fart']) {
      const saved = stored?.[id];
      if (['left', 'right', 'top', 'bottom'].includes(saved?.edge) && Number.isFinite(saved.along)) {
        skillPositions[id] = { edge: saved.edge, along: clamp(saved.along, 0, 1) };
      }
    }
  } catch { /* Default positions remain available. */ }
  function skillPoint({ edge, along }) {
    return { x: edge === 'left' ? 0 : edge === 'right' ? 1 : along,
      y: edge === 'top' ? 0 : edge === 'bottom' ? 1 : along };
  }
  const defaultFart = { ...skillPoint(defaultSkillPositions.fart), transparency: 0, size: 100 };
  fartLayout = { ...defaultFart, ...skillPoint(skillPositions.fart) };
  for (const [id, layout] of [['stick', stickLayout], ['fart', fartLayout]]) {
    try {
      const saved = JSON.parse(localStorage.getItem('pig-ong-' + id));
      for (const [key, min, max] of [['x', 0, 1], ['y', 0, 1], ['transparency', 0, 100], ['size', 65, 150]]) {
        if (Number.isFinite(saved?.[key])) layout[key] = clamp(saved[key], min, max);
      }
    } catch { /* Default layout remains available. */ }
  }
  const defaultSpin = { ...skillPoint(defaultSkillPositions.spin), size: 100, transparency: 0 };
  let spinLayout = { ...skillPoint(skillPositions.spin), size: 100, transparency: 0 }, useStick = true;
  try {
    const saved = JSON.parse(localStorage.getItem('pig-ong-spin'));
    for (const [key, min, max] of [['x', 0, 1], ['y', 0, 1], ['size', 65, 150], ['transparency', 0, 100]]) {
      if (Number.isFinite(saved?.[key])) spinLayout[key] = clamp(saved[key], min, max);
    }
    useStick = localStorage.getItem('pig-ong-use-stick') !== '0';
  } catch { /* Defaults are usable without storage. */ }
  function activeLayout() {
    return { stick: stickLayout, spin: spinLayout, fart: fartLayout }[controlTarget.value];
  }
  const stickDialog = $('stick-dialog');
  $('stick-choice').onclick = () => stickDialog.showModal();
  for (const [id, enabled] of [['stick-on', true], ['stick-off', false]]) {
    $(id).onclick = () => {
      useStick = enabled;
      releaseStick();
      try { localStorage.setItem('pig-ong-use-stick', enabled ? '1' : '0'); } catch { /* Optional. */ }
      paintStick();
    };
  }
  function paintStick() {
    stick.hidden = !useStick;
    for (const [element, layout, prefix] of [[stick, stickLayout, 'stick'], [$('fart'), fartLayout, 'skill'], [$('spin'), spinLayout, 'skill']]) {
      element.style.setProperty('--' + prefix + '-x', layout.x * 100 + '%');
      element.style.setProperty('--' + prefix + '-y', layout.y * 100 + '%');
      element.style.setProperty('--stick-transparency', layout.transparency / 100);
      element.style.setProperty('--control-size', layout.size / 100);
    }
    const layout = activeLayout();
    transparency.value = layout.transparency;
    controlSize.value = layout.size;
    $('stick-opacity-value').value = layout.transparency + '%';
    $('stick-size-value').value = layout.size + '%';
  }
  function saveStick() {
    try {
      localStorage.setItem('pig-ong-stick', JSON.stringify(stickLayout));
      localStorage.setItem('pig-ong-fart', JSON.stringify(fartLayout));
      localStorage.setItem('pig-ong-spin', JSON.stringify(spinLayout));
    } catch { /* Keep active layout. */ }
  }
  function setStick(x, y, radius = 0) {
    stickX = x;
    stickY = y;
    knob.style.setProperty('--knob-x', x * radius + 'px');
    knob.style.setProperty('--knob-y', y * radius + 'px');
  }
  function releaseStick() {
    if (!stickPointer) return;
    const { id } = stickPointer;
    stickPointer = null;
    setStick(0, 0);
    if (stick.hasPointerCapture(id)) stick.releasePointerCapture(id);
    window.OngOnline?.sendMovement();
  }
  function moveStick(event) {
    const { x, y } = pointerPoint(event);
    const dx = x - stickPointer.x, dy = y - stickPointer.y;
    if (editingSkills) {
      const rect = controlRect(stagePanel);
      if (!rect.width || !rect.height) return;
      stickLayout.x = clamp((dx - rect.left) / rect.width, 0, 1);
      stickLayout.y = clamp((dy - rect.top) / rect.height, 0, 1);
      paintStick();
      return;
    }
    const distance = Math.hypot(dx, dy);
    const radius = stickPointer.radius;
    const amount = clamp((distance / radius - .12) / .88, 0, 1) / Math.max(1, distance);
    setStick(dx * amount, dy * amount, radius);
    window.OngOnline?.sendMovement();
  }
  stick.addEventListener('pointerdown', event => {
    if (stickPointer || (!editingSkills && (phase !== 'active' || game.player.out)) ||
      (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    if (editingSkills) { controlTarget.value = 'stick'; paintStick(); }
    const rect = controlRect(stick);
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const point = pointerPoint(event);
    stickPointer = { id: event.pointerId, x: editingSkills ? point.x - x : x,
      y: editingSkills ? point.y - y : y, radius: rect.width * .28 };
    stick.setPointerCapture(event.pointerId);
    if (!editingSkills) moveStick(event);
  });
  stick.addEventListener('pointermove', event => {
    if (stickPointer?.id === event.pointerId) moveStick(event);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stick.addEventListener(event, e => {
      if (stickPointer?.id !== e.pointerId) return;
      if (editingSkills) saveStick();
      releaseStick();
    });
  }
  transparency.oninput = () => {
    activeLayout().transparency = transparency.valueAsNumber;
    paintStick();
  };
  controlSize.oninput = () => {
    activeLayout().size = controlSize.valueAsNumber;
    paintStick();
  };
  controlTarget.onchange = paintStick;
  controlSize.onchange = saveStick;
  transparency.onchange = saveStick;
  const resetSkillControl = () => {
    if (controlTarget.value === 'fart') {
      fartLayout = { ...defaultFart };
      skillPositions.fart = { ...defaultSkillPositions.fart };
    } else if (controlTarget.value === 'spin') {
      spinLayout = { ...defaultSpin };
      skillPositions.spin = { ...defaultSkillPositions.spin };
    } else {
      stickLayout = { ...defaultStick };
    }
    try { localStorage.setItem('pig-ong-skills', JSON.stringify(skillPositions)); } catch { /* Optional. */ }
    paintStick();
    saveStick();
  };
  if ($('stick-reset')) $('stick-reset').onclick = resetSkillControl;
  if ($('skill-reset') && $('skill-reset') !== $('stick-reset')) $('skill-reset').onclick = resetSkillControl;
  paintStick();

  function fitArena(arena) {
    return { ...arena, widthScale: stage.clientHeight ? clamp(stage.clientWidth / stage.clientHeight, 1, 4) : 1 };
  }
  game.arena = fitArena(game.arena);

  const initialSkillLabel = getButtonLabel($('skill-layout'), '操控布局');
  const initialStartLabel = getButtonLabel($('start'), '🎉 派对开撞！');
  const initialCupLabel = getButtonLabel($('cup'), '🏆 Ong 大赛');
  const initialBackLobbyLabel = getButtonLabel($('result-back-lobby'), '返回云朵大厅');

  function setSkillEditing(value) {
    if (editingSkills === value) return;
    if (!value) saveStick();
    resetInput();
    editingSkills = value;
    skillPointer = null;
    stagePanel.classList.toggle('is-editing', value);
    document.body?.classList.toggle('is-editing-skills', value);
    setHidden('stick-settings', !value);
    setHidden('skill-editor', !value);
    setButtonLabel($('skill-layout'), value ? '完成调整' : initialSkillLabel);
    $('skill-layout')?.setAttribute('aria-pressed', String(value));
    $('spin').disabled = $('fart').disabled = !value && phase !== 'active';
    lastHud = '';
    syncUiState();
  }
  $('skill-layout').onclick = () => {
    setSkillEditing(!editingSkills);
    if (editingSkills) say('拖动控件可调整位置。');
  };
  for (const id of ['spin', 'fart']) {
    const skill = $(id);
    skill.addEventListener('pointerdown', event => {
      if (!editingSkills || skillPointer || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      skill.setPointerCapture(event.pointerId);
      const rect = controlRect(skill);
      const { x, y } = pointerPoint(event);
      skillPointer = { id, pointer: event.pointerId,
        x: x - rect.left - rect.width / 2, y: y - rect.top - rect.height / 2 };
      controlTarget.value = id;
      paintStick();
    }, true);
    skill.addEventListener('pointermove', event => {
      if (skillPointer?.id !== id || skillPointer.pointer !== event.pointerId) return;
      const rect = controlRect(stage);
      if (!rect.width || !rect.height) return;
      const { x, y } = pointerPoint(event);
      const layout = id === 'spin' ? spinLayout : fartLayout;
      layout.x = clamp((x - rect.left - skillPointer.x) / rect.width, 0, 1);
      layout.y = clamp((y - rect.top - skillPointer.y) / rect.height, 0, 1);
      paintStick();
    });
    const stop = event => {
      if (skillPointer?.id !== id || skillPointer.pointer !== event.pointerId) return;
      skillPointer = null;
      saveStick();
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) skill.addEventListener(event, stop);
  }
  const touch = window.matchMedia('(any-pointer: coarse)');
  const viewport = window.visualViewport;
  const isTouchPortrait = () => (touch.matches || navigator.maxTouchPoints > 0) &&
    document.documentElement.clientWidth <= 1180 && window.innerHeight > window.innerWidth;
  const fullscreen = $('fullscreen-button');
  const fullElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  let optedOut = false, priorPortrait = null, orientationFrame = 0, orientationTimer = 0;
  function forceLandscape(value) {
    if (forcedLandscape() === value) return;
    document.documentElement.classList.toggle('game-landscape', value);
    resetInput();
    if (phase === 'idle') game.arena = fitArena(game.arena);
    nextRender = 0;
  }
  function paintOrientation() {
    orientationFrame = 0;
    const portrait = isTouchPortrait();
    if (portrait !== priorPortrait) {
      priorPortrait = portrait;
      if (!portrait) { optedOut = false; forceLandscape(false); }
      resetInput();
    }
    if (phase === 'idle') {
      game.arena = fitArena(game.arena);
      nextRender = 0;
    }
    setHidden('rotate-screen', !portrait || optedOut || forcedLandscape() || phase === 'active' || !hasEnteredLobby);
    const active = Boolean(fullElement()) || forcedLandscape();
    const fsLabel = forcedLandscape() ? '退出横屏' : active ? '退出全屏' : '全屏';
    setButtonLabel(fullscreen, fsLabel);
    fullscreen.setAttribute('aria-label', fsLabel);
    fullscreen.title = fsLabel;
    fullscreen.setAttribute('aria-pressed', String(active));
  }
  function refreshOrientation() {
    if (!orientationFrame) orientationFrame = requestAnimationFrame(paintOrientation);
    clearTimeout(orientationTimer);
    orientationTimer = setTimeout(paintOrientation, 180);
  }
  async function enterLandscape() {
    const root = document.documentElement;
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!fullElement() && request) {
      try { await request.call(root); } catch { /* Orientation lock may still be supported. */ }
    }
    if (isTouchPortrait()) {
      try { await window.screen.orientation?.lock?.('landscape'); } catch { /* Physical rotation remains available. */ }
    }
    if (isTouchPortrait()) forceLandscape(true);
    refreshOrientation();
  }
  fullscreen.onclick = async () => {
    try {
      if (forcedLandscape() || fullElement()) {
        optedOut = true;
        forceLandscape(false);
        if (fullElement()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        refreshOrientation();
      } else await enterLandscape();
    } catch {
      say(isTouchPortrait() ? '请关闭方向锁后横放设备。' : '浏览器当前无法切换全屏。');
    }
  };
  function paintFullscreen() {
    refreshOrientation();
  }
  document.addEventListener('fullscreenchange', paintFullscreen);
  document.addEventListener('webkitfullscreenchange', paintFullscreen);
  window.addEventListener('resize', refreshOrientation);
  window.addEventListener('orientationchange', refreshOrientation);
  window.screen.orientation?.addEventListener?.('change', refreshOrientation);
  viewport?.addEventListener('resize', refreshOrientation);
  touch.addEventListener?.('change', refreshOrientation);
  $('keep-portrait').onclick = () => { optedOut = true; paintOrientation(); };
  $('landscape-fullscreen').onclick = enterLandscape;
  paintOrientation();


  let bannerTimer = 0, readyPopTimer = 0, prevBoostWait = 0, matchKOs = 0;
  const feedTimers = new Set();
  const fighterStates = new Map();

  function formatClock(seconds) {
    const t = Math.max(0, Math.floor(seconds || 0));
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  }

  function clearCombatCallouts() {
    clearTimeout(bannerTimer);
    bannerTimer = 0;
    const banner = $('ko-banner');
    if (banner) {
      banner.hidden = true;
      banner.classList.remove('tone-ko', 'tone-fart', 'tone-start', 'is-popping');
    }
    for (const timer of feedTimers) clearTimeout(timer);
    feedTimers.clear();
    $('ko-feed')?.replaceChildren();
    fighterStates.clear();
    matchKOs = 0;
  }

  function showBanner(title, sub = '', tone = 'ko', icon = '💥', ms = 1800) {
    const banner = $('ko-banner');
    if (!banner) return;
    clearTimeout(bannerTimer);
    banner.classList.remove('tone-ko', 'tone-fart', 'tone-start', 'is-popping');
    banner.classList.add('tone-' + tone);
    setText('ko-banner-icon', icon);
    setText('ko-banner-title', title);
    setText('ko-banner-sub', sub);
    setHidden('ko-banner-sub', !sub);
    banner.hidden = false;
    void banner.offsetWidth;
    banner.classList.add('is-popping');
    bannerTimer = setTimeout(() => {
      banner.hidden = true;
      banner.classList.remove('is-popping');
    }, ms);
  }

  function pushFeed(text, tone = 'ko') {
    const feed = $('ko-feed');
    if (!feed) return;
    while (feed.children.length >= 3) {
      feed.firstElementChild?.remove();
    }
    const item = document.createElement('li');
    item.className = 'ko-feed-item tone-' + tone;
    item.textContent = text;
    feed.append(item);
    const fadeTimer = setTimeout(() => {
      item.classList.add('is-fading');
      const removeTimer = setTimeout(() => {
        item.remove();
        feedTimers.delete(removeTimer);
      }, 320);
      feedTimers.add(removeTimer);
      feedTimers.delete(fadeTimer);
    }, 4200);
    feedTimers.add(fadeTimer);
  }

  function seedFighterStates(currentGame) {
    fighterStates.clear();
    matchKOs = 0;
    if (!currentGame?.fighters) return;
    for (const f of currentGame.fighters) {
      fighterStates.set(f.id, { out: Boolean(f.out), stun: f.stun || 0, ko: f.ko || 0 });
    }
  }

  function detectCombatHighlights(currentGame) {
    if (!currentGame?.fighters) return;
    const selfTeam = currentGame.player?.team;
    const selfId = currentGame.self || currentGame.player?.id;
    for (const f of currentGame.fighters) {
      const prev = fighterStates.get(f.id);
      const isOut = Boolean(f.out);
      const stunVal = f.stun || 0;
      if (prev) {
        if (!prev.out && isOut) {
          const isEnemy = f.team !== selfTeam;
          if (isEnemy) matchKOs++;
          OngAudio.play('banner');
          try { navigator.vibrate?.(30); } catch { /* Optional haptics. */ }
          const title = f.id === selfId
            ? '哎呀出圈啦！'
            : (isEnemy && matchKOs >= 2 ? '🔥 连环顶飞 ×' + matchKOs + '！' : '💥 一屁入魂！');
          showBanner(title, f.name + ' 飞出云朵擂台！', 'ko', f.id === selfId ? '💫' : '💥', 1800);
          pushFeed('🍑 ' + f.name + ' 被 Ong 出圈！', 'ko');
        } else if (prev.stun <= 0 && stunVal > 0 && f.team !== selfTeam) {
          OngAudio.play('banner');
          try { navigator.vibrate?.(20); } catch { /* Optional haptics. */ }
          showBanner('💨 臭屁神命中！', f.name + ' 被熏晕 1 秒！', 'fart', '💨', 1500);
          pushFeed('💨 ' + f.name + ' 惨遭臭屁眩晕！', 'fart');
        }
      }
      fighterStates.set(f.id, { out: isOut, stun: stunVal, ko: f.ko || 0 });
    }
  }

  function setResultStats(won, koLabel, rewardLabel) {
    const overlayEl = $('overlay');
    if (overlayEl) {
      overlayEl.classList.toggle('is-win', Boolean(won));
      overlayEl.classList.toggle('is-lose', !won);
    }
    setText('result-stat-time', formatClock(game?.time || 0));
    setText('result-stat-ko', koLabel);
    setText('result-stat-reward', rewardLabel);
  }

  function say(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2600);
  }

  function syncModeCards(chosen = selectedMode()) {
    const grid = $('mode-card-grid');
    if (!grid) return;
    for (const card of grid.querySelectorAll('[data-mode-value]')) {
      const active = card.dataset.modeValue === chosen;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', String(active));
    }
  }

  function renderModePill() {
    const chosen = selectedMode();
    syncModeCards(chosen);
    setText('lobby-mode-label', modeLobbyLabel(chosen));
    if (phase === 'idle') {
      const label = OngEngine.MODES[chosen]?.label || '练习赛';
      if ($('round-state')) setText('round-state', label);
      else setText('round', label);
    }
  }

  function renderProfile() {
    const level = Math.max(profile.stamina, profile.mass);
    const currentWeight = OngEngine.weight(profile);
    setText('player-name', profile.name);
    setText('energy-stat', OngEngine.stats(profile).stamina + ' 点');
    setText('mass-stat', currentWeight.toFixed(2));
    setText('energy-level', '上限 Lv. ' + profile.stamina);
    setText('mass-level', '基础 Lv. ' + profile.mass);
    setText('feed-stat', String(profile.feed));
    setText('pig-level', 'LV. ' + level);
    setText('lobby-player-name', profile.name);
    setText('lobby-auth-badge', onlineAccount ? '在线账号' : '游客 · 点此登录');
    setText('lobby-stats-pill', 'Lv.' + level + ' · ' + currentWeight.toFixed(1) + 'kg');
    setText('lobby-feed-count', String(profile.feed));
    setHidden('logout-button', !onlineAccount);
    const nameInput = $('pig-name-input') || document.querySelector('#pig-dialog input[data-pig-name], #pig-dialog input[name="pig-name"]');
    if (nameInput) {
      if (document.activeElement !== nameInput) nameInput.value = profile.name;
      nameInput.readOnly = Boolean(onlineAccount);
    }
    renderModePill();
    if ($('portrait')) OngView.portrait($('portrait'), profile.shape);
  }

  function resetInput() {
    pressed.clear();
    const pointer = drag?.id;
    drag = swipeTail = null;
    if (pointer !== undefined && stage.hasPointerCapture(pointer)) stage.releasePointerCapture(pointer);
    wantFart = wantBoost = false;
    const hadStick = !!stickPointer;
    releaseStick();
    if (!hadStick) window.OngOnline?.sendMovement();
  }

  function setAvailability(playing) {
    stagePanel.classList.toggle('is-playing', playing && phase === 'active');
    for (const id of ['change-mode', 'customize', 'feed', 'online-button', 'lobby-feed-btn', 'my-pig', 'friends-button', 'ranking', 'lobby-account-pill']) {
      const el = $(id);
      if (el) el.disabled = playing;
    }
    $('spin').disabled = $('fart').disabled = !playing && !editingSkills;
  }

  let onlineCup = false;
  function renderCupControls() {
    setHidden('cup-controls', !cupActive && !onlineCup);
    setHidden('cup-pause', onlineCup && game.fighters.filter(pig => !pig.bot).length > 1);
    setText('cup-pause', phase === 'paused' || onlineCup && game.paused ? '继续' : '暂停');
    setHidden('weight-warning', (mode !== 'cup' && !onlineCup) || OngEngine.weight(profile) > OngEngine.WEIGHT_FLOOR + 1e-8);
  }

  function chargeCupWear() {
    const wear = OngEngine.cupWear(OngEngine.weight(profile));
    if (wear > 0) {
      profile.wearCents = (profile.wearCents || 0) + wear * 100;
      save();
    }
  }

  const seenMatchRules = new Set();

  function confirmMatchRules(id, startMatch) {
    if (seenMatchRules.has(id)) return startMatch();
    const rules = $(id);
    rules.returnValue = '';
    rules.addEventListener('close', () => {
      if (rules.returnValue === 'start') startMatch();
    }, { once: true });
    rules.showModal();
    seenMatchRules.add(id);
  }

  function queueCup() {
    if (OngEngine.weight(profile) < .005) return say('重量已经耗尽，在「我的猪猪」喂食后再参加大赛。');
    OngAudio.unlock();
    const chosen = selectedMode();
    if (!window.OngOnline?.isLoggedIn?.()) {
      if (!seenMatchRules.has('guest-cup')) {
        seenMatchRules.add('guest-cup');
        say('游客本地大赛已开启，登录账号可计入全服排行榜 ✨');
      }
      startCup();
      return;
    }
    confirmMatchRules('scoring-dialog', () => window.OngOnline.findMatch(chosen, 'cup', startCup));
  }

  function queuePractice() {
    OngAudio.unlock();
    const chosen = selectedMode();
    if (!window.OngOnline?.isLoggedIn?.()) {
      beginPractice();
      return;
    }
    if (!seenMatchRules.has('practice-notice')) {
      seenMatchRules.add('practice-notice');
      say('练习赛不计入排行榜，冲榜可参加 Ong 大赛 ✨');
    }
    window.OngOnline.findMatch(chosen, 'practice', beginPractice);
  }

  function startCup() {
    chargeCupWear();
    cupActive = true;
    begin('cup', profile.cupRounds || 0);
  }

  function toggleCupPause() {
    if (!cupActive) return;
    resetInput();
    if (phase === 'paused') {
      phase = 'active';
      setHidden('overlay', true);
      syncUiState();
      setAvailability(true);
      stage.focus({ preventScroll: true });
    } else {
      phase = 'paused';
      stagePanel.classList.remove('is-playing');
      OngAudio.stopCheer();
      save();
      $('spin').disabled = $('fart').disabled = true;
      $('overlay')?.classList.remove('is-win', 'is-lose');
      overlay('PAUSED', 'Ong 大赛已暂停', '第 ' + (round + 1) + ' 局 · 当前体力和重量已保留。',
        '继续大赛', toggleCupPause, false);
      syncUiState();
      ($('result-back-lobby') || $('cup-pause') || $('start'))?.focus({ preventScroll: true });
    }
    renderCupControls();
  }

  function exitCup() {
    if (!cupActive) return;
    profile.cupStreak = 0;
    save();
    showIdle();
    say('已退出 Ong 大赛。');
  }

  function attachMatch(match, self) {
    match.self = self;
    match.player = match.fighters.find(pig => pig.id === self);
    match.bot = match.fighters.find(pig => pig.team !== match.player.team && !pig.out) ||
      match.fighters.find(pig => pig.team !== match.player.team);
    return match;
  }

  function showFighterColors() {
    if ($('player-dot')) $('player-dot').style.backgroundColor = game.player.color || '';
    if ($('bot-dot')) $('bot-dot').style.backgroundColor = game.bot?.color || '';
  }

  function beginPractice() {
    begin(selectedMode() === 'duel' ? 'practice' : 'field');
  }

  function begin(nextMode, nextRound = 0) {
    hasEnteredLobby = true;
    setSkillEditing(false);
    mode = nextMode;
    round = nextRound;
    phase = 'active';
    syncUiState();
    paintOrientation();
    accumulator = 0;
    lastHud = '';
    nextPulse = .65;
    nextCheer = 3.2;
    OngAudio.stopCheer();
    resetInput();
    clearCombatCallouts();
    prevBoostWait = 0;
    clearTimeout(readyPopTimer);
    $('spin')?.classList.remove('is-spinning', 'is-cooling', 'is-ready-pop');
    previousArena = OngEngine.nextArena(previousArena);
    const chosen = selectedMode();
    const largeMatch = mode === 'field' || (mode === 'cup' && chosen !== 'duel');
    game = attachMatch(OngEngine.createMatch([{ id: 'player', name: profile.name, profile }],
      chosen, previousArena), 'player');
    if (mode === 'cup') game.duration = null;
    seedFighterStates(game);
    $('timer')?.setAttribute('aria-label', '已用时间');
    $('timer')?.classList.remove('is-hurry');
    setText('player-name', profile.name);
    setText('arena-name', game.arena.name);
    OngAudio.unlock();
    OngAudio.play('start');
    showBanner('派对开撞！', '用屁股把对手 Ong 出圈！', 'start', '🎉', 1300);
    const roundText = mode === 'cup'
      ? 'Ong 大赛 · ' + OngEngine.MODES[chosen].label + ' · 第 ' + (round + 1) + ' 局' :
      mode === 'field' ? OngEngine.MODES[game.modeKey].label : '练习赛';
    if ($('round-state')) setText('round-state', roundText);
    else setText('round', roundText);
    setText('bot-name', largeMatch ? '对方在场' : game.bot.name);
    showFighterColors();
    $('overlay')?.classList.remove('is-win', 'is-lose');
    setHidden('overlay', true);
    setHidden('leave-spectate', true);
    setAvailability(true);
    renderCupControls();
    stage.focus({ preventScroll: true });
  }

  function overlay(tag, title, desc, label, action, secondary = true) {
    setText('status-tag', tag);
    setText('overlay-tag', tag);
    setText('status-title', title);
    setText('overlay-title', title);
    setText('status-text', desc);
    setText('overlay-text', desc);
    setButtonLabel($('start'), label);
    if ($('start')) $('start').onclick = action;
    setButtonLabel($('cup'), initialCupLabel);
    if ($('cup')) {
      $('cup').onclick = queueCup;
      $('cup').hidden = !secondary;
    }
    const backBtn = $('result-back-lobby');
    if (backBtn) {
      setButtonLabel(backBtn, initialBackLobbyLabel);
      backBtn.hidden = false;
    }
    setHidden('overlay', false);
  }

  function matchResultText(won) {
    if (won) {
      const seconds = Math.floor(game.time);
      return '获胜用时 ' + (seconds >= 60 ? Math.floor(seconds / 60) + ' 分 ' : '') + seconds % 60 + ' 秒。';
    }
    const rings = game.fighters.filter(pig => pig.team === game.player.team).reduce((total, pig) => total + pig.ko, 0);
    return '你方 Ong 出 ' + rings + ' 只猪。';
  }

  function finish() {
    phase = 'result';
    resultAt = performance.now();
    resetInput();
    OngAudio.stopCheer();
    OngAudio.play(game.result.winner);
    const won = game.result.winner === 'player';
    const cup = mode === 'cup';
    if (cup) {
      profile.cupRounds = round + 1;
      profile.cupStreak = won ? (profile.cupStreak || 0) + 1 : 0;
      cupActive = false;
    }
    const champion = cup && won && profile.cupStreak % 3 === 0;
    if (mode === 'field' || (cup && game.modeKey)) {
      profile.rings += game.player.ko;
      if (won && !cup) profile.feed += 2;
    } else if (won) profile.rings++;
    if (champion) {
      profile.crowns++;
      profile.feed += 5;
    }
    save();
    renderProfile();
    const teams = game.modeKey && OngEngine.MODES[game.modeKey].teams;
    const title = champion ? '三连胜！' : won ? (teams ? '你的队伍赢了！' : '把对手 ONG 出去啦！')
      : teams ? '对方队伍获胜' : '被 ONG 飞啦！';
    const desc = matchResultText(won) + (champion ? ' 连胜奖励 +5 袋饲料。' : won && mode === 'field' ? ' 奖励 +2 袋饲料。' : '');
    const teamKOs = game.fighters.filter(pig => pig.team === game.player.team).reduce((total, pig) => total + (pig.ko || 0), 0);
    const koCount = Math.max(game.player.ko || 0, teamKOs, won && (!game.modeKey || game.modeKey === 'duel') ? 1 : 0);
    const koSummary = cup && won && (profile.cupStreak || 0) > 1
      ? '顶飞 ' + koCount + ' 只 · ' + profile.cupStreak + '连胜'
      : '顶飞 ' + koCount + ' 只';
    const rewardSummary = champion
      ? '+5 袋饲料 · 👑金冠'
      : cup
        ? (won ? '第 ' + (round + 1) + ' 轮晋级' : '止步第 ' + (round + 1) + ' 轮')
        : (won && mode === 'field' ? '+2 袋饲料' : won ? '练习热身 · 获胜' : '练习热身 · 再战');
    setResultStats(won, koSummary, rewardSummary);
    overlay(champion ? 'CHAMPION' : 'ROUND OVER', title, desc,
      cup ? '🎉 再挑战一局' : '🎉 再开一局', cup ? queueCup : queuePractice);
    syncUiState();
    $('start')?.focus({ preventScroll: true });
    setAvailability(false);
    setHidden('leave-spectate', true);
    renderCupControls();
    if (won) OngAudio.cheer('victory');
  }

  function heldInput() {
    const down = (...keys) => keys.some(key => pressed.has(key));
    const x = Number(down('KeyD', 'ArrowRight')) - Number(down('KeyA', 'ArrowLeft'));
    const y = Number(down('KeyS', 'ArrowDown')) - Number(down('KeyW', 'ArrowUp'));
    const swipe = drag || (swipeTail?.until > performance.now() ? swipeTail : null);
    return { x: clamp((stickPointer ? stickX : swipe?.x || 0) + x, -1, 1),
      y: clamp((stickPointer ? stickY : swipe?.y || 0) + y, -1, 1) };
  }

  function readInput() {
    const input = { ...heldInput(), fart: wantFart, boost: wantBoost };
    wantFart = wantBoost = false;
    return input;
  }

  function correctPrediction(pig, joining, latency) {
    const target = { ...pig }, input = heldInput();
    const contact = game.time - Math.max(pig.rearKick?.at ?? -1, pig.contactAt ?? -1) < .13;
    OngEngine.predictMotion(target, input, contact ? 0 : Math.min(.13, .024 + latency / 2000));
    if (joining || !prediction) {
      prediction = target;
      correctionX = correctionY = correctionA = 0;
      return;
    }
    correctionX = target.x - prediction.x;
    correctionY = target.y - prediction.y;
    correctionA = OngEngine.angle(target.a - prediction.a);
    if (pig.rearKick?.at !== prediction.rearKick?.at || (!!pig.stun && !prediction.stun)) {
      prediction.vx = pig.vx;
      prediction.vy = pig.vy;
    }
    prediction.rearKick = pig.rearKick;
    prediction.stamina = pig.stamina;
    prediction.exhausted = pig.exhausted;
    prediction.stun = pig.stun;
    prediction.boost = pig.boost;

  }

  function onlineUpdate(snapshot, account, reward = 0, kind = 'friends', latency = 100, roomId = '') {
    const joining = mode !== 'online' || phase !== 'active';
    const now = performance.now();
    if (!joining && snapshot.time < game.time) return;
    if (snapshot.result && !joining) {
      const displayed = displayMatch(now);
      endPose = new Map(displayed.fighters.map(pig => [pig.id, pig]));
      endVisualTime = Math.min(snapshot.time, displayed.visualTime ?? game.time);
      const travel = Math.max(0, ...snapshot.fighters.map(pig => {
        const from = endPose.get(pig.id);
        return from ? Math.hypot(pig.x - from.x, pig.y - from.y) : 0;
      }));
      endBlendMs = clamp(Math.max(snapshot.time - visualClock, travel / 440) * 1000, 140, 600);
    }
    if (joining) {
      endPose = null;
      endBlendMs = 0;
      pendingFinishAudio = '';
      snapshots.length = 0;
      onlineEffects.clear();
      visualClock = snapshot.time;
      packetJitter = 0;
      visualAt = now;
    }
    for (const effect of [...snapshot.effects, ...(snapshot.cues || [])]) {
      const at = effect.at ?? Math.round((snapshot.time - effect.max + effect.life) / OngEngine.STEP) * OngEngine.STEP;
      const key = [effect.kind, at, effect.x, effect.y].join(':');
      if (!onlineEffects.has(key)) onlineEffects.set(key, { ...effect, at });
    }
    for (const [key, effect] of onlineEffects) {
      if (effect.at + effect.max + 4 < snapshot.time) onlineEffects.delete(key);
    }
    const previous = snapshots.at(-1);
    if (!previous || snapshot.time > previous.time) {
      if (previous) {
        const transit = now - lastPacketAt - (snapshot.time - previous.time) * 1000;
        packetJitter = clamp(packetJitter * .82 + Math.abs(transit) * .18, 0, 190);
      }
      snapshots.push({ time: snapshot.time, fighters: new Map(snapshot.fighters.map(pig => [pig.id, pig])) });
      // About three seconds at the live update rate. Keep the visible history when a relay releases a burst.
      if (snapshots.length > 76) snapshots.shift();
      lastPacketAt = now;
    }
    OngEngine.applyMatchCoats(snapshot, kind);
    const wasPaused = game.paused;
    game = attachMatch(snapshot, account.id);
    if (game.paused && !wasPaused) resetInput();
    correctPrediction(game.player, joining, latency);
    if (joining) {
      hasEnteredLobby = true;
      setSkillEditing(false);
      clearCombatCallouts();
      prevBoostWait = 0;
      clearTimeout(readyPopTimer);
      $('spin')?.classList.remove('is-spinning', 'is-cooling', 'is-ready-pop');
      mode = 'online';
      if (kind === 'cup' && profile.lastCupRoom !== roomId) {
        profile.lastCupRoom = roomId;
        chargeCupWear();
        save();
      }
      phase = 'active';
      syncUiState();
      paintOrientation();
      lastHud = '';
      nextPulse = game.time + .5;
      nextCheer = game.time + 3.2;
      OngAudio.stopCheer();
      $('timer')?.setAttribute('aria-label', '已用时间');
      $('timer')?.classList.remove('is-hurry');
      heardEffects.clear();
      resetInput();
      seedFighterStates(game);
      setText('arena-name', game.arena.name);
      const prefix = { friends: '好友', practice: '在线匹配', cup: 'Ong 大赛' };
      const roundText = (prefix[kind] || prefix.friends) + ' · ' + OngEngine.MODES[game.modeKey].label;
      if ($('round-state')) setText('round-state', roundText);
      else setText('round', roundText);
      setText('player-name', account.name);
      setText('bot-name', '对方在场');
      showFighterColors();
      $('overlay')?.classList.remove('is-win', 'is-lose');
      setHidden('overlay', true);
      OngAudio.play('start');
      showBanner('派对开撞！', '用屁股把对手 Ong 出圈！', 'start', '🎉', 1300);
      setAvailability(true);
      stage.focus({ preventScroll: true });
    } else {
      detectCombatHighlights(game);
    }
    if (kind === 'cup' && (joining || wasPaused !== game.paused || game.result)) {
      onlineCup = !game.result;
      renderCupControls();
    }
    if (!game.result) return;
    phase = 'result';
    resultAt = performance.now();
    resetInput();
    OngAudio.stopCheer();
    const won = game.result.team === game.player.team;
    let onlineCupChampion = false;
    if (kind === 'cup' && profile.lastSettledCupRoom !== roomId) {
      profile.lastSettledCupRoom = roomId;
      profile.cupRounds = (profile.cupRounds || 0) + 1;
      profile.cupStreak = won && !game.player.withdrew ? (profile.cupStreak || 0) + 1 : 0;
      if (profile.cupStreak && profile.cupStreak % 3 === 0) {
        onlineCupChampion = true;
        profile.crowns = (profile.crowns || 0) + 1;
        profile.feed += 5;
      }
      save();
      renderProfile();
    }
    pendingFinishAudio = won ? 'player' : 'bot';
    setAvailability(false);
    setHidden('leave-spectate', true);
    const onlineTeamKOs = game.fighters.filter(pig => pig.team === game.player.team).reduce((sum, pig) => sum + (pig.ko || 0), 0);
    const onlineKoCount = Math.max(game.player.ko || 0, onlineTeamKOs, won && game.modeKey === 'duel' ? 1 : 0);
    const onlineKoLabel = kind === 'cup' && won && (profile.cupStreak || 0) > 1
      ? '顶飞 ' + onlineKoCount + ' 只 · ' + profile.cupStreak + '连胜'
      : '顶飞 ' + onlineKoCount + ' 只';
    const onlineRewardLabel = onlineCupChampion
      ? '+5 袋饲料 · 👑金冠'
      : (won && reward ? '+' + reward + ' 袋饲料' : kind === 'cup' ? '大赛出圈 +' + (game.player.ko || 0) : won ? '派对获胜 ✨' : '再接再厉 💪');
    setResultStats(won, onlineKoLabel, onlineRewardLabel);
    overlay('ROUND OVER', won ? '你方获胜！' : '对方获胜',
      matchResultText(won) + (kind === 'cup' ? ' 大赛出圈 +' + game.player.ko + '，已保存。' : '') +
        (won && reward ? ' 奖励 +' + reward + ' 袋饲料。' : ''),
      kind === 'friends' ? '🎉 再来一把' : '🎉 再匹配一局',
      kind === 'friends' ? () => window.dispatchEvent(new Event('ong-friend-rematch')) : kind === 'cup' ? queueCup : queuePractice, kind !== 'friends');
    syncUiState();
  }

  function effectsAt(time) {
    const active = [];
    for (const effect of onlineEffects.values()) {
      const life = effect.max + effect.at - time;
      if (life > 0 && life <= effect.max + 1e-7) active.push({ ...effect, life });
    }
    return active;
  }

  function displayMatch(now) {
    if (mode !== 'online') return game;
    if (game.result) {
      const progress = endPose ? clamp((now - resultAt) / endBlendMs, 0, 1) : 1;
      const visualTime = progress < 1 ? endVisualTime + (game.time - endVisualTime) * progress : game.time;
      const effectTime = visualTime + (progress === 1 ? Math.max(0, now - resultAt - endBlendMs) / 1000 : 0);
      const effects = effectsAt(effectTime);
      if (progress >= 1) return { ...game, visualTime, effectTime, effects };
      const fighters = game.fighters.map(pig => {
        const from = endPose.get(pig.id) || pig;
        return { ...pig, x: from.x + (pig.x - from.x) * progress,
          y: from.y + (pig.y - from.y) * progress, a: from.a + OngEngine.angle(pig.a - from.a) * progress,
          out: from.out && pig.out };
      });
      OngEngine.keepApart(fighters);
      return { ...game, visualTime, effectTime, fighters, effects };
    }
    const newest = snapshots.at(-1);
    if (!newest) return game;
    const elapsed = Math.min(.06, Math.max(0, (now - visualAt) / 1000));
    visualAt = now;
    const sincePacket = Math.max(0, (now - lastPacketAt) / 1000);
    const delay = clamp(.075 + packetJitter * .00125, .075, .24);
    const target = newest.time + Math.min(sincePacket, delay + freeGlideLead) - delay;
    const correction = clamp((target - visualClock) * 4, -.45, 1.05);
    // Recover gradually after a slow render or late packet instead of skipping across a collision.
    const advance = Math.min(.045, elapsed * (1 + correction));
    visualClock = Math.min(newest.time + freeGlideLead, visualClock + advance);
    while (snapshots.length > 2 && snapshots[1].time <= visualClock) snapshots.shift();
    const before = snapshots[0], after = snapshots[1] || before;
    const duration = after.time - before.time;
    const blend = duration ? clamp((visualClock - before.time) / duration, 0, 1) : 0;
    const extra = clamp(visualClock - after.time, 0, freeGlideLead);
    const fighters = game.fighters.map(p => {
      if (p.id === game.self && prediction && !p.out) {
        return { ...p, x: prediction.x, y: prediction.y, a: prediction.a,
          vx: prediction.vx, vy: prediction.vy, gait: prediction.gait };
      }
      const from = before.fighters.get(p.id) || p, to = after.fighters.get(p.id) || p;
      const collision = to.rearKick?.at !== from.rearKick?.at || to.contactAt !== from.contactAt;
      const lastContact = Math.max(to.contactAt ?? -1, to.rearKick?.at ?? -1);
      const pushAhead = collision || after.time - lastContact < .14 || to.out || to.stun ? 0 : extra;
      const arc = from.boost || to.boost ? to.a - from.a : OngEngine.angle(to.a - from.a);
      const pose = blend < 1 ? from : to;
      return { ...pose, x: from.x + (to.x - from.x) * blend + to.vx * pushAhead,
        y: from.y + (to.y - from.y) * blend + to.vy * pushAhead,
        a: from.a + arc * blend + to.turn * pushAhead,
        impact: from.impact + (to.impact - from.impact) * blend,
        gait: from.gait + (to.gait - from.gait) * blend };
    });
    // Keep remote poses on their recorded paths. Correct the locally predicted pig at contact.
    OngEngine.keepApart(fighters.filter(p => !p.out), 10, undefined, game.self);
    const self = fighters.find(p => p.id === game.self);
    if (prediction && self && !self.out && !game.paused) {
      const dx = self.x - prediction.x, dy = self.y - prediction.y;
      const distance = Math.hypot(dx, dy);
      if (distance > .015) {
        const nx = dx / distance, ny = dy / distance;
        const inwardSpeed = Math.min(0, prediction.vx * nx + prediction.vy * ny);
        const inwardCorrection = Math.min(0, correctionX * nx + correctionY * ny);
        prediction.x = self.x; prediction.y = self.y;
        prediction.vx -= inwardSpeed * nx; prediction.vy -= inwardSpeed * ny;
        correctionX -= inwardCorrection * nx; correctionY -= inwardCorrection * ny;
      }
    }
    const effects = effectsAt(visualClock);
    return { ...game, visualTime: visualClock, fighters, effects };
  }

  function tick(now) {
    const delta = last ? Math.min(.06, (now - last) / 1000) : 0;
    last = now;
    if (phase === 'active' && mode === 'online' && prediction && !game.player.out && !game.paused) {
      OngEngine.predictMotion(prediction, heldInput(), delta);
      const ease = 1 - Math.exp(-9 * delta);
      const shiftX = clamp(correctionX * ease, -175 * delta, 175 * delta);
      const shiftY = clamp(correctionY * ease, -175 * delta, 175 * delta);
      const turn = clamp(correctionA * ease, -5 * delta, 5 * delta);
      prediction.x += shiftX;
      prediction.y += shiftY;
      prediction.a += turn;
      correctionX -= shiftX;
      correctionY -= shiftY;
      correctionA -= turn;
    }
    if (phase === 'active') {
      accumulator += mode === 'online' ? 0 : delta;
      while (accumulator >= OngEngine.STEP && phase === 'active' && mode !== 'online') {
        OngEngine.update(game, readInput(), OngEngine.STEP);
        accumulator -= OngEngine.STEP;
        for (const effect of game.effects) {
          if (effect.life < effect.max - OngEngine.STEP - 1e-7) continue;
          OngAudio.play(effect.kind);
        }
        detectCombatHighlights(game);
        if (game.result) finish();
      }
      if (phase === 'active' && game.time >= nextPulse) {
        const hurry = game.duration !== null && game.duration - game.time <= 10;
        OngAudio.play(hurry ? 'hurry' : 'pulse');
        nextPulse = game.time + (hurry ? .32 : .63);
      }
      if (phase === 'active' && game.time >= nextCheer) {
        OngAudio.cheer('fight');
        nextCheer = game.time + 9;
      }
    }
    if (phase !== 'active') {
      prevBoostWait = 0;
      $('spin').classList.remove('is-spinning', 'is-cooling', 'is-ready-pop');
      $('spin').style.removeProperty('--active-sweep');
      $('spin').querySelector('.spin-clock').hidden = $('spin-time').hidden = true;
      $('timer')?.classList.remove('is-hurry');
    }
    if (phase === 'active' && (now >= nextHud || !lastHud)) {
      nextHud = now + 50;
      const p = game.player, q = game.bot;
      stagePanel.classList.toggle('is-playing', !p.out);
      if (p.out && !editingSkills) releaseStick();
      const t = Math.floor(game.time);
      const pBar = Math.round(100 * p.stamina / (p.maxStamina || 1));
      const qBar = Math.round(100 * q.stamina / q.maxStamina);
      const label = p.stun ? '眩晕' : !p.fart ? '已用' : p.exhausted ? '恢复中' : 'F';
      const opponents = game.fighters.filter(other => other.team !== p.team && !other.out).length;
      const isSpinning = !editingSkills && p.boost > .001;
      const cooldown = !isSpinning && p.boostWait > .001 ? p.boostWait : 0;
      const spin = $('spin');
      const clock = spin.querySelector('.spin-clock');
      if (isSpinning) {
        const activeDeg = Math.round(clamp(p.boost / OngEngine.SPIN_SECONDS, 0, 1) * 360) + 'deg';
        spin.style.setProperty('--active-sweep', activeDeg);
      } else {
        spin.style.removeProperty('--active-sweep');
      }
      spin.classList.toggle('is-spinning', isSpinning);
      clock.hidden = cooldown <= .001 || editingSkills;
      const count = $('spin-time');
      count.hidden = clock.hidden;
      if (!clock.hidden) {
        count.textContent = cooldown >= 1 ? String(Math.ceil(cooldown)) : cooldown.toFixed(1);
        const sweepDeg = clamp(1 - cooldown / OngEngine.SPIN_COOLDOWN, 0, 1) * 360 + 'deg';
        clock.style.setProperty('--cooldown-sweep', sweepDeg);
        spin.style.setProperty('--cooldown-sweep', sweepDeg);
      } else {
        spin.style.removeProperty('--cooldown-sweep');
      }
      spin.classList.toggle('is-cooling', !clock.hidden);
      if (!editingSkills && !p.out && prevBoostWait > .001 && p.boostWait <= .001) {
        clearTimeout(readyPopTimer);
        spin.classList.remove('is-ready-pop');
        void spin.offsetWidth;
        spin.classList.add('is-ready-pop');
        readyPopTimer = setTimeout(() => spin.classList.remove('is-ready-pop'), 450);
      }
      prevBoostWait = p.boostWait || 0;
      spin.disabled = !editingSkills && (p.out || p.boostWait > .001 || !!p.stun || p.exhausted);
      const fartBtn = $('fart');
      if (fartBtn) {
        fartBtn.classList.toggle('is-used', !editingSkills && !p.fart);
        fartBtn.classList.toggle('is-stunned', !editingSkills && Boolean(p.stun));
      }
      $('timer')?.classList.toggle('is-hurry', game.duration !== null && game.duration - game.time <= 10);
      const hud = [t, pBar, qBar, label, opponents, p.out].join('|');
      if (hud !== lastHud) {
        lastHud = hud;
        $('timer').textContent = String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
        $('player-bar').style.width = pBar + '%';
        $('bot-bar').style.width = qBar + '%';
        $('fart-label').textContent = label;
        $('fart').disabled = !editingSkills && (phase !== 'active' || p.out || !p.fart || !!p.stun || p.exhausted);
        if (game.modeKey) $('bot-name').textContent = '对方在场 ' + opponents;
        $('leave-spectate').hidden = phase !== 'active' || !p.out || game.modeKey !== 'solo';
      }
    }
    const player = game.player;
    const showKills = phase !== 'idle' && player.ko > 0 && OngEngine.eligibleForFrenzy(game, player);
    const frenzy = (phase === 'active' || phase === 'paused') && OngEngine.frenzyActive(game, player);
    if ($('combat-status').hidden === showKills) $('combat-status').hidden = !showKills;
    const killCount = 'KILL ×' + player.ko;
    if (showKills && $('kill-count').textContent !== killCount) {
      $('kill-count').textContent = killCount;
      $('kill-count').dataset.depth = killCount;
      $('kill-count').animate?.([{ scale: '1.22', opacity: .65 }, { scale: '1', opacity: 1 }], {
        duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350
      });
    }
    if ($('frenzy-text').hidden === frenzy) {
      $('frenzy-text').hidden = !frenzy;
      $('player-bar').parentElement.classList.toggle('is-frenzy', frenzy);
    }
    const poking = phase === 'idle' && (now - (game.lobbyPokeAt || -9999)) < 750;
    if (!document.hidden && !$('arena-screen')?.hidden && !$('tutorial-dialog')?.open &&
      (phase === 'active' || poking || phase !== lastRenderPhase || now >= nextRender)) {
      const blendMs = mode === 'online' && endPose ? endBlendMs : 0;
      const resultAge = phase === 'result' ? Math.max(0, (now - resultAt - blendMs) / 1000) : 0;
      nextRender = now + (phase === 'idle' && !poking ? 24 : phase === 'paused' || resultAge > .55 ? 100 : 0);
      lastRenderPhase = phase;
      const frame = displayMatch(now);
      if (mode === 'online') {
        const effectTime = frame.effectTime ?? frame.visualTime ?? frame.time;
        for (const effect of frame.effects) {
          const stamp = Math.round((effectTime - effect.max + effect.life) / OngEngine.STEP);
          const key = [effect.kind, stamp, effect.x, effect.y].join(':');
          if (heardEffects.has(key)) continue;
          heardEffects.set(key, effectTime);
          OngAudio.play(effect.kind);
        }
        for (const [key, time] of heardEffects) if (effectTime - time > 1) heardEffects.delete(key);
        if (pendingFinishAudio && now - resultAt >= endBlendMs) {
          OngAudio.play(pendingFinishAudio);
          if (pendingFinishAudio === 'player') OngAudio.cheer('victory');
          pendingFinishAudio = '';
        }
      }
      const time = phase === 'paused' ? game.time : now / 1000;
      if (!globalThis.OngArena3D?.(stage, frame, time, phase === 'idle', resultAge, phase === 'active')) {
        OngView.arena(stage, frame, time, phase === 'idle', resultAge);
      }
    }
    requestAnimationFrame(tick);
  }

  const hasModalDialog = () => Boolean(document.querySelector('dialog[open]:not(#matchmaking-dialog)'));
  const moves = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'Space', 'KeyF']);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && editingSkills && !hasModalDialog()) {
      e.preventDefault();
      setSkillEditing(false);
      return;
    }
    if (phase !== 'active' || game.player.out || editingSkills || !moves.has(e.code) ||
      hasModalDialog()) return;
    if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    pressed.add(e.code);
    if (e.repeat) return;
    if (e.code === 'Space') wantBoost = true;
    if (e.code === 'KeyF') wantFart = true;
    window.OngOnline?.sendMovement();
  });
  window.addEventListener('keyup', (e) => {
    if (pressed.delete(e.code)) window.OngOnline?.sendMovement();
  });
  window.addEventListener('blur', resetInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetInput(); });

  const isUiChromeTarget = (target) => target instanceof Element &&
    target !== stage && target !== stagePanel &&
    Boolean(target.closest('button, a, input, select, textarea, label, dialog, #matchmaking-dialog, #move-stick, #friend-notice, #overlay, #launch-dock, #stick-settings, #skill-editor, .match-options, .hud, .arena-actions, #lobby-profile-card, #game-top, #lobby-left-rail, #lobby-right-rail, #splash-screen'));

  function pokeLobbyPig() {
    if (document.body?.dataset.uiState !== 'lobby' || phase !== 'idle' || editingSkills || hasModalDialog()) return;
    game.lobbyPokeAt = performance.now();
    nextRender = 0;
    OngAudio.unlock();
    OngAudio.play('hit');
  }

  stagePanel.addEventListener('pointerdown', (e) => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || isUiChromeTarget(e.target)) return;
    if (document.body?.dataset.uiState === 'lobby' && phase === 'idle' && !editingSkills && !hasModalDialog()) {
      const rect = controlRect(stagePanel);
      if (!rect.width || !rect.height) return;
      const { x, y } = pointerPoint(e);
      const nx = (x - rect.left) / rect.width;
      const ny = (y - rect.top) / rect.height;
      if (Math.abs(nx - .5) <= .28 && Math.abs(ny - .5) <= .34) {
        pokeLobbyPig();
      }
    }
  });
  $('lobby-stage-hint')?.addEventListener('click', pokeLobbyPig);

  stage.tabIndex = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (phase !== 'active' || game.player.out || editingSkills || drag || (e.pointerType === 'mouse' && e.button !== 0) || isUiChromeTarget(e.target)) return;
    e.preventDefault();
    swipeTail = null;
    stage.setPointerCapture(e.pointerId);
    const { x, y } = pointerPoint(e);
    drag = { id: e.pointerId, ox: x, oy: y, x: 0, y: 0, turn: 0, a: null };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const { x, y } = pointerPoint(e);
    const dx = x - drag.ox, dy = y - drag.oy;
    const distance = Math.hypot(dx, dy);
    if (distance < 3) {
      drag.x = drag.y = 0;
      return;
    }
    const max = 27;
    drag.x = dx / Math.max(max, distance);
    drag.y = dy / Math.max(max, distance);
    const a = Math.atan2(dy, dx);
    if (drag.a !== null && distance > 9) drag.turn += OngEngine.angle(a - drag.a);
    drag.a = a;
    if (Math.abs(drag.turn) > Math.PI * 1.6) {
      wantBoost = true;
      drag.turn = 0;
    }
    if (distance > 45) {
      drag.ox = x - drag.x * 45;
      drag.oy = y - drag.y * 45;
    }
    window.OngOnline?.sendMovement();
  });
  function finishSwipe(event) {
    if (drag?.id !== event.pointerId) return;
    swipeTail = event.type === 'pointerup' && Math.hypot(drag.x, drag.y) > .04
      ? { x: drag.x, y: drag.y, until: performance.now() + 85 } : null;
    drag = null;
    window.OngOnline?.sendMovement();
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(event, finishSwipe);
  $('spin').onclick = () => {
    if (phase !== 'active' || editingSkills) return;
    wantBoost = true;
    window.OngOnline?.sendMovement();
    stage.focus({ preventScroll: true });
  };
  $('fart').onclick = () => {
    if (editingSkills || phase !== 'active') return;
    wantFart = true;
    window.OngOnline?.sendMovement();
    stage.focus({ preventScroll: true });
  };
  $('start').onclick = queuePractice;
  $('cup').onclick = queueCup;
  $('cup-pause').onclick = () => {
    if (!onlineCup) return toggleCupPause();
    window.OngOnline.pauseCup(!game.paused).catch(error => say(error.message));
  };
  const handleCupExit = () => {
    if (!onlineCup) return exitCup();
    window.OngOnline.leaveCup().catch(error => say(error.message));
  };
  if ($('cup-exit')) $('cup-exit').onclick = handleCupExit;
  if ($('cup-end') && $('cup-end') !== $('cup-exit')) $('cup-end').onclick = handleCupExit;
  $('leave-spectate').onclick = () => {
    if (phase !== 'active' || !game.player.out || game.modeKey !== 'solo') return;
    if (mode === 'online') {
      window.dispatchEvent(new Event('ong-leave-spectate'));
    } else {
      profile.rings += game.player.ko;
      if (mode === 'cup') {
        profile.cupRounds = round + 1;
        profile.cupStreak = 0;
      }
      save();
    }
    showIdle();
    say('已退出观战。');
  };
  $('spin').disabled = $('fart').disabled = true;

  function renderSound() {
    const soundBtn = $('sound');
    if (!soundBtn) return;
    const soundText = '音效 ' + (OngAudio.enabled ? '开' : '关');
    setButtonLabel(soundBtn, soundText);
    soundBtn.setAttribute('aria-label', soundText);
    soundBtn.title = soundText;
    soundBtn.setAttribute('aria-pressed', String(OngAudio.enabled));
    soundBtn.dataset.muted = String(!OngAudio.enabled);
  }
  $('sound').onclick = () => {
    OngAudio.setEnabled(!OngAudio.enabled);
    renderSound();
  };
  renderSound();

  document.querySelectorAll('[data-close]').forEach(button => {
    button.onclick = () => button.closest('dialog')?.close();
  });
  const studioDialogMap = {
    pig: 'pig-dialog',
    wardrobe: 'wardrobe-dialog',
    shape: 'shape-dialog',
    feed: 'feed-dialog'
  };

  function syncStudioTabBar(activeKey) {
    for (const [key, dlgId] of Object.entries(studioDialogMap)) {
      const dlg = $(dlgId);
      if (!dlg) continue;
      const expected = key === activeKey ? activeKey : key;
      for (const tabBtn of dlg.querySelectorAll('[data-studio-tab]')) {
        const isCurrent = tabBtn.dataset.studioTab === expected;
        tabBtn.classList.toggle('is-active', isCurrent);
        tabBtn.setAttribute('aria-selected', String(isCurrent));
        tabBtn.setAttribute('aria-pressed', String(isCurrent));
      }
    }
  }

  function showStudioModal(targetKey, prepareBeforeShow, renderAfterShow) {
    const targetId = studioDialogMap[targetKey];
    const targetDlg = $(targetId);
    if (!targetDlg) return;
    if (cupActive && phase !== 'paused') toggleCupPause();
    if (prepareBeforeShow) prepareBeforeShow();
    syncStudioTabBar(targetKey);
    if (!targetDlg.open) targetDlg.showModal();
    if (renderAfterShow) renderAfterShow();
    for (const [key, dlgId] of Object.entries(studioDialogMap)) {
      if (key === targetKey) continue;
      const other = $(dlgId);
      if (other?.open) other.close();
    }
  }

  function openPigStudio() {
    showStudioModal('pig', renderProfile);
  }

  $('my-pig').onclick = () => openPigStudio();
  function openRankingDialog() {
    if (cupActive && phase !== 'paused') toggleCupPause();
    $('rank-dialog').showModal();
    window.dispatchEvent(new Event('ong-rank-open'));
  }
  $('ranking').onclick = () => {
    if (window.OngOnline && !window.OngOnline.isLoggedIn()) {
      window.OngOnline.promptLogin('登录后即可与好友组队联机和冲榜 ✨', openRankingDialog);
      return;
    }
    openRankingDialog();
  };
  $('lobby-feed-btn')?.addEventListener('click', () => {
    $('feed')?.click();
  });
  function applyGiftFeed(count) {
    const before = profile.giftsCredited || 0;
    if (!Number.isInteger(count) || count <= before) return;
    profile.feed += count - before;
    profile.giftsCredited = count;
    save();
    renderProfile();
    if ($('feed-dialog').open) renderFeed();
  }

  function useAccount(account) {
    if (!account) {
      onlineAccount = null;
      profile = ensureGuestProfile();
      data.active = guest;
      save();
      if (phase === 'idle') {
        game = OngEngine.create(profile);
        game.arena = fitArena(game.arena);
        nextRender = 0;
      }
      renderProfile();
      return;
    }
    onlineAccount = account;
    const id = 'account:' + account.id;
    profile = data.profiles.find(p => p.id === id);
    if (!profile) {
      profile = { id, ...newPig(account.name), shape: copyShape(account.shape) };
      data.profiles.push(profile);
    }
    profile.name = account.name;
    profile.shape = copyShape(account.shape);
    data.active = profile.id;
    save();
    if (phase === 'idle') {
      game = OngEngine.create(profile);
      game.arena = fitArena(game.arena);
      nextRender = 0;
    }
    renderProfile();
  }
  function showIdle() {
    clearCombatCallouts();
    clearTimeout(readyPopTimer);
    prevBoostWait = 0;
    onlineCup = false;
    pendingFinishAudio = '';
    OngAudio.stopCheer();
    cupActive = false;
    phase = 'idle';
    mode = 'practice';
    game = OngEngine.create(profile);
    game.arena = fitArena(game.arena);
    renderProfile();
    setText('arena-name', game.arena.name);
    const chosen = selectedMode();
    const selected = OngEngine.MODES[chosen];
    if ($('round-state')) setText('round-state', selected?.label || '练习赛');
    else setText('round', selected?.label || '练习赛');
    setText('bot-name', game.bot.name);
    showFighterColors();
    setText('timer', '00:00');
    $('timer')?.setAttribute('aria-label', '已用时间');
    $('timer')?.classList.remove('is-hurry');
    if ($('player-bar')) $('player-bar').style.width = '100%';
    if ($('bot-bar')) $('bot-bar').style.width = '100%';
    setText('fart-label', 'F');
    $('fart')?.classList.remove('is-used', 'is-stunned');
    $('spin')?.classList.remove('is-spinning', 'is-cooling', 'is-ready-pop');
    setHidden('leave-spectate', true);
    $('overlay')?.classList.remove('is-win', 'is-lose');
    setHidden('overlay', true);
    setButtonLabel($('start'), initialStartLabel);
    if ($('start')) $('start').onclick = queuePractice;
    setButtonLabel($('cup'), initialCupLabel);
    if ($('cup')) {
      $('cup').onclick = queueCup;
      $('cup').hidden = false;
    }
    if ($('result-back-lobby')) {
      setButtonLabel($('result-back-lobby'), initialBackLobbyLabel);
    }
    setAvailability(false);
    renderCupControls();
    syncUiState();
    nextRender = 0;
  }

  function enterLobby(playChime = false) {
    hasEnteredLobby = true;
    const arenaScreen = $('arena-screen');
    const gameTop = $('game-top');
    if (arenaScreen) {
      arenaScreen.hidden = false;
      arenaScreen.inert = false;
    }
    if (gameTop) {
      gameTop.hidden = false;
      gameTop.inert = false;
    }
    if (phase === 'idle') {
      setHidden('overlay', true);
      game.arena = fitArena(game.arena);
    }
    renderProfile();
    paintOrientation();
    syncUiState();
    nextRender = 0;
    if (playChime) {
      OngAudio.unlock();
      OngAudio.play('start');
    }
  }

  $('splash-play')?.addEventListener('click', () => {
    enterLobby(true);
  });
  $('result-back-lobby')?.addEventListener('click', () => {
    if (cupActive) {
      exitCup();
      return;
    }
    if (onlineCup) {
      window.OngOnline?.leaveCup?.().catch(error => say(error.message));
      showIdle();
      return;
    }
    showIdle();
  });
  $('practice-mode')?.addEventListener('change', renderModePill);
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const card = target.closest('#mode-card-grid [data-mode-value]');
    if (card) {
      const nextMode = card.dataset.modeValue;
      const select = $('practice-mode');
      if (select && Object.hasOwn(OngEngine.MODES, nextMode)) {
        select.value = nextMode;
        renderModePill();
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    const launchBtn = target.closest('#mode-dialog [data-mode-launch]');
    if (launchBtn) {
      const kind = launchBtn.dataset.modeLaunch;
      $('mode-dialog')?.close();
      if (kind === 'cup') queueCup();
      else if (kind === 'practice') queuePractice();
      return;
    }
    const studioTab = target.closest('[data-studio-tab]');
    if (studioTab) {
      const tabKey = studioTab.dataset.studioTab;
      const targetDlg = $(studioDialogMap[tabKey]);
      if (!targetDlg || targetDlg.open) return;
      if (tabKey === 'pig') openPigStudio();
      else if (tabKey === 'wardrobe') openWardrobeStudio();
      else if (tabKey === 'shape') openShapeStudio();
      else if (tabKey === 'feed') openFeedStudio();
      return;
    }
    const crownCard = target.closest('#crown-card-grid [data-crown-value]');
    if (crownCard && !crownCard.disabled && crownPicker) {
      const raw = crownCard.dataset.crownValue || '';
      const normalized = raw === 'none' ? '' : raw;
      const matchedOpt = [...crownPicker.options].find(opt => (opt.value === 'none' ? '' : opt.value) === normalized);
      crownPicker.value = matchedOpt ? matchedOpt.value : normalized;
      syncCrownCards();
      previewWardrobe();
      crownPicker.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const swatchBtn = target.closest('#color-swatch-grid [data-pig-color]');
    if (swatchBtn) {
      const hexColor = swatchBtn.dataset.pigColor || '';
      const colorInput = $('color');
      if (colorInput && /^#[0-9a-f]{6}$/i.test(hexColor)) {
        colorInput.value = hexColor;
        if (draft) draft.color = hexColor;
        syncColorSwatches();
        colorInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (!target.matches('#pig-name-input, #pig-dialog input[data-pig-name], #pig-dialog input[name="pig-name"]')) return;
    if (onlineAccount) return;
    const cleaned = target.value.trim().slice(0, 20);
    if (!cleaned) {
      target.value = profile.name;
      return;
    }
    profile.name = cleaned;
    save();
    renderProfile();
    if (phase === 'idle') {
      game = OngEngine.create(profile);
      game.arena = fitArena(game.arena);
      nextRender = 0;
    }
  });

  const fields = ['length', 'width', 'curl', 'color'];
  const copyShape = (shape) => ({ ...shape, ...(shape.clay ? { clay: [...shape.clay] } : {}),
    ...(shape.outline ? { outline: shape.outline.map(point => [...point]) } : {}) });
  function syncShapeReadouts() {
    const source = draft || profile.shape;
    setText('length-val', Number($('length')?.value || source.length || 1).toFixed(2) + '×');
    setText('width-val', Number($('width')?.value || source.width || 1).toFixed(2) + '×');
    setText('curl-val', Number($('curl')?.value || source.curl || 1).toFixed(2) + '×');
  }
  function syncColorSwatches() {
    const current = String(draft?.color || $('color')?.value || DEFAULT_SHAPE.color).toLowerCase();
    const grid = $('color-swatch-grid');
    if (!grid) return;
    for (const swatch of grid.querySelectorAll('[data-pig-color]')) {
      const active = (swatch.dataset.pigColor || '').toLowerCase() === current;
      swatch.classList.toggle('is-selected', active);
      swatch.setAttribute('aria-pressed', String(active));
    }
  }
  function paintSculpt() {
    sculptView = OngView.portrait(sculpt, draft, true);
  }
  function renderDraft() {
    fields.forEach(field => { if ($(field)) $(field).value = draft[field]; });
    if ($('shape-undo')) $('shape-undo').disabled = sculptHistory.length === 0;
    syncShapeReadouts();
    syncColorSwatches();
    paintSculpt();
  }
  function openShapeStudio() {
    draft = copyShape(profile.shape);
    setText('sculpt-message', '');
    sculptHistory = [];
    showStudioModal('shape', null, renderDraft);
  }
  $('customize').onclick = () => openShapeStudio();
  fields.forEach(field => {
    if (!$(field)) return;
    $(field).oninput = () => {
      if (!draft) draft = copyShape(profile.shape);
      draft[field] = field === 'color' ? $(field).value : Number($(field).value);
      syncShapeReadouts();
      if (field === 'color') syncColorSwatches();
      paintSculpt();
    };
  });
  function sculptPoint(e) {
    const r = controlRect(sculpt);
    const point = pointerPoint(e);
    const x = (point.x - r.left) / r.width * sculpt.width;
    const y = (point.y - r.top) / r.height * sculpt.height;
    if (x < 0 || y < 0 || x > sculpt.width || y > sculpt.height) return null;
    return { x: (x - sculptView.x) / sculptView.scale - OngEngine.rearOffset(draft),
      y: (y - sculptView.y) / sculptView.scale };
  }
  const frontAnchor = (x) => clamp((19 - x) / 16, 0, 1);

  sculpt.onpointerdown = (e) => {
    if (sculptDrag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const p = sculptPoint(e);
    if (!p) return;
    const samples = OngEngine.rearContour(draft);
    const closest = samples.reduce((a, b) => OngEngine.distance(p, a) < OngEngine.distance(p, b) ? a : b);
    if (OngEngine.distance(p, closest) > 16 || frontAnchor(closest.x / draft.width) < .15) return;
    sculpt.setPointerCapture(e.pointerId);
    const before = copyShape(draft);
    const center = samples.indexOf(closest);
    const brush = samples.map(({ x, y }, i) => {
      const distance = Math.min(Math.abs(i - center), samples.length - Math.abs(i - center));
      return { x: x / draft.width, y: y / draft.width,
        weight: Math.exp(-.5 * (distance / 2.4) ** 2) * frontAnchor(x / draft.width) };
    });
    sculptDrag = { id: e.pointerId, ...p, before, brush, changed: false };
    sculpt.classList.add('is-dragging');
  };
  sculpt.onpointermove = (e) => {
    if (sculptDrag?.id !== e.pointerId) return;
    const p = sculptPoint(e);
    if (!p) return;
    const dx = (p.x - sculptDrag.x) * 1.46 / draft.width, dy = (p.y - sculptDrag.y) * 1.46 / draft.width;
    const points = sculptDrag.brush.map(({ x, y, weight }) => [
      Math.round(clamp(x + dx * weight, -60, 60) * 100) / 100,
      Math.round(clamp(y + dy * weight, -60, 60) * 100) / 100
    ]);
    if (!OngEngine.validOutline(points)) return;
    draft.outline = points;
    sculptDrag.changed = true;
    paintSculpt();
  };
  function endSculpt() {
    if (!sculptDrag) return;
    if (sculptDrag.changed) sculptHistory.push(sculptDrag.before);
    sculptDrag = null;
    sculpt.classList.remove('is-dragging');
    $('shape-undo').disabled = sculptHistory.length === 0;
  }
  for (const e of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    sculpt.addEventListener(e, event => { if (sculptDrag?.id === event.pointerId) endSculpt(); });
  }
  $('shape-dialog').addEventListener('close', endSculpt);
  $('shape-undo').onclick = () => {
    if (!sculptHistory.length) return;
    draft = sculptHistory.pop();
    renderDraft();
  };
  $('shape-spiral').onclick = () => {
    sculptHistory.push(copyShape(draft));
    draft.outline = [
      [20, 0], [19, 6], [17, 11], [13, 16], [8, 20], [2, 22], [-5, 22], [-11, 20],
      [-19, 17], [-28, 18], [-38, 16], [-47, 11], [-54, 3], [-57, -7], [-54, -18],
      [-46, -26], [-36, -29], [-25, -28], [-17, -22], [-15, -14], [-19, -7], [-26, -5],
      [-33, -8], [-36, -14], [-32, -18], [-28, -18], [-25, -15], [-26, -11], [-22, -13],
      [-22, -19], [-29, -24], [-39, -24], [-47, -18], [-50, -10], [-46, -2], [-38, 4],
      [-29, 7], [-22, 5], [-17, -10], [-11, -18], [-4, -22], [4, -22], [11, -17], [17, -11], [20, -5]
    ];
    renderDraft();
  };
  $('shape-reset').onclick = () => {
    draft = { ...DEFAULT_SHAPE, outfit: draft.outfit, crown: draft.crown };
    sculptHistory = [];
    renderDraft();
  };
  async function saveAppearance(appearance) {
    const shape = await window.OngOnline.saveShape(appearance);
    profile.shape = copyShape(shape);
    save();
    renderProfile();
    if (phase === 'idle') {
      game = OngEngine.create(profile);
      game.arena = fitArena(game.arena);
    }
  }

  $('shape-save').onclick = async () => {
    const button = $('shape-save');
    button.disabled = true;
    try {
      await saveAppearance(draft);
      $('shape-dialog').close();
      say('造型已保存，下次上场会用这只猪。');
    } catch (error) {
      $('sculpt-message').textContent = error.message;
    } finally { button.disabled = false; }
  };

  const wardrobe = $('wardrobe-dialog');
  const wardrobeForm = $('wardrobe-form');
  const wardrobeNote = $('wardrobe-status');
  const outfitOptions = $('wardrobe-outfits') || $('outfit-options');
  const outfitIcons = {
    '': '🐷',
    none: '🐷',
    ribbon: '🍓',
    sailor: '⚓',
    garden: '🌻',
    star: '🌟',
    astronaut: '🚀',
    dragon: '🐉',
    racer: '🏎️',
    explorer: '🧭'
  };
  if (outfitOptions) {
    const preservedLegend = outfitOptions.querySelector(':scope > legend');
    outfitOptions.replaceChildren(...(preservedLegend ? [preservedLegend] : []));
    for (const [key, outfit] of [['', { name: '原装裸猪', color: DEFAULT_SHAPE.color, accent: '#ffe3ec' }], ...Object.entries(OngEngine.OUTFITS)]) {
      const option = document.createElement('label');
      option.className = 'outfit-option outfit-card';
      const mainColor = outfit.color || DEFAULT_SHAPE.color;
      const accentColor = outfit.accent || '#ffe3ec';
      option.style.setProperty('--outfit-color', mainColor);
      option.style.setProperty('--swatch-main', mainColor);
      option.style.setProperty('--swatch-accent', accentColor);
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'outfit';
      input.value = key;
      const swatch = document.createElement('span');
      swatch.className = 'outfit-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      swatch.style.setProperty('--swatch-main', mainColor);
      swatch.style.setProperty('--swatch-accent', accentColor);
      const icon = document.createElement('span');
      icon.className = 'outfit-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = outfitIcons[key] || '🎀';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'outfit-name';
      nameSpan.textContent = outfit.name;
      const check = document.createElement('span');
      check.className = 'outfit-check';
      check.setAttribute('aria-hidden', 'true');
      check.textContent = '✓';
      option.append(input, swatch, icon, nameSpan, check);
      outfitOptions.append(option);
    }
  }
  const crownPicker = $('wear-crown');
  const turnPreview = $('wardrobe-turn');
  for (const [key, crown] of Object.entries(OngEngine.CROWNS)) {
    if (![...crownPicker.options].some(opt => opt.value === key)) {
      crownPicker.add(new Option(crown.name, key));
    }
  }
  function syncOutfitCards() {
    if (!outfitOptions || !wardrobeForm?.elements?.outfit) return;
    const current = wardrobeForm.elements.outfit.value === 'none' ? '' : (wardrobeForm.elements.outfit.value || '');
    for (const label of outfitOptions.querySelectorAll('.outfit-card')) {
      const radio = label.querySelector('input[type="radio"]');
      const radioVal = radio?.value === 'none' ? '' : (radio?.value || '');
      const active = Boolean(radio?.checked) || radioVal === current;
      label.classList.toggle('is-selected', active);
    }
  }
  function syncCrownCards() {
    if (!crownPicker) return;
    const current = crownPicker.value === 'none' ? '' : (crownPicker.value || '');
    const grid = $('crown-card-grid');
    if (!grid) return;
    for (const card of grid.querySelectorAll('[data-crown-value]')) {
      const raw = card.dataset.crownValue || '';
      const normalized = raw === 'none' ? '' : raw;
      const opt = [...crownPicker.options].find(o => (o.value === 'none' ? '' : o.value) === normalized);
      const locked = Boolean(opt?.disabled);
      card.disabled = locked;
      card.classList.toggle('is-locked', locked);
      const active = normalized === current;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', String(active));
    }
  }
  function wardrobeShape() {
    const rawOutfit = wardrobeForm?.elements?.outfit?.value || '';
    const rawCrown = crownPicker?.value || '';
    return {
      ...profile.shape,
      outfit: rawOutfit === 'none' ? '' : rawOutfit,
      crown: rawCrown === 'none' ? '' : rawCrown
    };
  }
  function previewWardrobe() {
    const canvas = $('wardrobe-preview');
    const shape = wardrobeShape();
    syncOutfitCards();
    syncCrownCards();
    const is3D = window.OngWardrobe3D?.($('wardrobe-stage'), shape, Number(turnPreview.value));
    if (canvas) canvas.hidden = !!is3D;
    if ($('wardrobe-turn-label')) $('wardrobe-turn-label').hidden = !is3D;
    if (!is3D && canvas) OngView.portrait(canvas, shape);
  }
  function renderWardrobe() {
    const desiredOutfit = profile.shape.outfit || '';
    if (wardrobeForm?.elements?.outfit) {
      wardrobeForm.elements.outfit.value = desiredOutfit;
      if (wardrobeForm.elements.outfit.value !== desiredOutfit && desiredOutfit === '') {
        const noneRadio = wardrobeForm.querySelector('input[name="outfit"][value="none"], input[name="outfit"][value=""]');
        if (noneRadio) noneRadio.checked = true;
      }
    }
    const desiredCrown = profile.shape.crown === true ? 'gold' : (profile.shape.crown || '');
    if (crownPicker) {
      const crownOpt = [...crownPicker.options].find(o => (o.value === 'none' ? '' : o.value) === desiredCrown);
      crownPicker.value = crownOpt ? crownOpt.value : desiredCrown;
    }
    if (wardrobeNote) wardrobeNote.textContent = '';
    syncOutfitCards();
    syncCrownCards();
    previewWardrobe();
  }
  function openWardrobeStudio() {
    prepareGraphics().then(() => { if (wardrobe?.open) previewWardrobe(); });
    showStudioModal('wardrobe', null, renderWardrobe);
  }
  $('wardrobe').onclick = () => openWardrobeStudio();
  wardrobeForm.onchange = () => {
    syncOutfitCards();
    syncCrownCards();
    previewWardrobe();
  };
  crownPicker?.addEventListener('change', () => {
    syncCrownCards();
    previewWardrobe();
  });
  turnPreview.oninput = previewWardrobe;

  const wardrobeOrbitSurface = $('wardrobe-stage') || $('wardrobe-preview');
  let wardrobeOrbit = null;
  if (wardrobeOrbitSurface && turnPreview) {
    const startOrbit = (e) => {
      if (wardrobeOrbit || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target instanceof Element && e.target.closest('button, input, select, a, label')) return;
      e.preventDefault();
      const point = pointerPoint(e);
      wardrobeOrbit = { id: e.pointerId, startX: point.x, startAngle: Number(turnPreview.value) || 20 };
      try { wardrobeOrbitSurface.setPointerCapture?.(e.pointerId); } catch { /* Synthetic events may omit active pointer id. */ }
      wardrobeOrbitSurface.classList.add('is-dragging');
      $('wardrobe-preview')?.classList.add('is-dragging');
    };
    const moveOrbit = (e) => {
      if (!wardrobeOrbit || (e.pointerId !== undefined && wardrobeOrbit.id !== undefined && wardrobeOrbit.id !== e.pointerId)) return;
      const point = pointerPoint(e);
      const dx = point.x - wardrobeOrbit.startX;
      const min = Number.isFinite(Number(turnPreview.min)) ? Number(turnPreview.min) : -180;
      const max = Number.isFinite(Number(turnPreview.max)) ? Number(turnPreview.max) : 180;
      const span = (max - min) || 360;
      let nextAngle = wardrobeOrbit.startAngle + dx * .85;
      nextAngle = ((((nextAngle - min) % span) + span) % span) + min;
      turnPreview.value = String(Math.round(nextAngle));
      previewWardrobe();
    };
    const stopOrbit = (e) => {
      if (!wardrobeOrbit || (e.pointerId !== undefined && wardrobeOrbit.id !== undefined && wardrobeOrbit.id !== e.pointerId)) return;
      wardrobeOrbit = null;
      wardrobeOrbitSurface.classList.remove('is-dragging');
      $('wardrobe-preview')?.classList.remove('is-dragging');
    };
    wardrobeOrbitSurface.addEventListener('pointerdown', startOrbit);
    if ($('wardrobe-preview') && $('wardrobe-preview') !== wardrobeOrbitSurface) {
      $('wardrobe-preview').addEventListener('pointerdown', startOrbit);
    }
    window.addEventListener('pointermove', moveOrbit);
    for (const ev of ['pointerup', 'pointercancel']) {
      window.addEventListener(ev, stopOrbit);
    }
    wardrobeOrbitSurface.addEventListener('lostpointercapture', stopOrbit);
  }

  wardrobeForm.onsubmit = async event => {
    event.preventDefault();
    const button = $('wardrobe-save');
    button.disabled = true;
    try {
      await saveAppearance(wardrobeShape());
      wardrobe.close();
      say('衣装已保存。');
    } catch (error) { wardrobeNote.textContent = error.message; }
    finally { button.disabled = false; }
  };

  const initialDailyLabel = getButtonLabel($('daily'), '领取每日饲料 · 2 袋');
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric',
    month: '2-digit', day: '2-digit' }).format(new Date());
  function renderFeed() {
    setText('feed-note', '库存 ' + profile.feed + ' 袋。喂食恢复重量与大赛磨损。每局开场自动补满体力。');
    setText('feed-bag-count', profile.feed + ' 袋');
    setText('feed-stamina-lv', 'Lv.' + profile.stamina);
    setText('feed-mass-lv', 'Lv.' + profile.mass);
    const claimedToday = profile.daily === today();
    if ($('daily')) {
      $('daily').disabled = claimedToday;
      $('daily').classList.toggle('is-claimed', claimedToday);
      setButtonLabel($('daily'), claimedToday ? '今日饲料已领' : initialDailyLabel);
    }
    if ($('restore')) $('restore').disabled = profile.feed < 1 || (profile.balance === 100 && !profile.wearCents);
    if ($('upgrade-stamina')) $('upgrade-stamina').disabled = profile.feed < 3 || profile.stamina >= 8;
    if ($('upgrade-mass')) $('upgrade-mass').disabled = profile.feed < 3 || profile.mass >= 8;
  }
  function openFeedStudio() {
    showStudioModal('feed', renderFeed);
  }
  $('feed').onclick = () => openFeedStudio();
  function changeFeed(change) {
    change();
    save();
    renderProfile();
    renderFeed();
  }
  $('daily').onclick = () => {
    if (profile.daily === today()) return;
    changeFeed(() => { profile.daily = today(); profile.feed += 2; });
  };
  $('restore').onclick = () => changeFeed(() => {
    profile.feed--;
    profile.balance = Math.min(100, profile.balance + 30);
    profile.wearCents = Math.max(0, (profile.wearCents || 0) - OngEngine.stats(profile).mass * 30);
  });
  for (const [id, stat] of [['upgrade-stamina', 'stamina'], ['upgrade-mass', 'mass']]) {
    $(id).onclick = () => {
      changeFeed(() => { profile.feed -= 3; profile[stat]++; });
      window.OngOnline.syncLevel();
    };
  }
  useAccount(null);
  if ($('arena-screen')) $('arena-screen').hidden = false;
  showIdle();
  syncUiState();
  prepareGraphics();
  globalThis.OngGame = {
    localLevel: () => Math.max(profile.stamina, profile.mass),
    onlineUpdate,
    prepareGraphics,
    applyGiftFeed,
    canTutorial: () => phase !== "active",
    readInput,
    useAccount,
    enterLobby,
    syncModeCards: () => renderModePill(),
    isInLobby: () => hasEnteredLobby && document.body?.dataset.uiState === 'lobby',
    hasEnteredLobby: () => hasEnteredLobby,
    resetMatchRules: () => seenMatchRules.clear(),
    onlineConnecting: () => setAvailability(true),
    localShape: () => copyShape(profile.shape),
    endOnline: showIdle,
    notify: say
  };
  requestAnimationFrame(tick);
})();
