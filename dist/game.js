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
  let profile = data.profiles.find(p => p.id === data.active) || data.profiles[0];
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch { say('浏览器存储不可用，本次修改保留到关闭页面。'); }
  };
  let mode = 'practice', round = 0, phase = 'idle';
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
  const falling = new Map();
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
  const skillPositions = { spin: { edge: 'left', along: .86 }, fart: { edge: 'right', along: .86 } };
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
  const defaultFart = { x: 1, y: .86, transparency: 0, size: 100 };
  fartLayout = { ...defaultFart, ...skillPoint(skillPositions.fart) };
  for (const [id, layout] of [['stick', stickLayout], ['fart', fartLayout]]) {
    try {
      const saved = JSON.parse(localStorage.getItem('pig-ong-' + id));
      for (const [key, min, max] of [['x', 0, 1], ['y', 0, 1], ['transparency', 0, 100], ['size', 65, 150]]) {
        if (Number.isFinite(saved?.[key])) layout[key] = clamp(saved[key], min, max);
      }
    } catch { /* Default layout remains available. */ }
  }
  const defaultSpin = { ...skillPoint(skillPositions.spin), size: 100, transparency: 0 };
  let spinLayout = { ...defaultSpin }, useStick = true;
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
  $('stick-reset').onclick = () => {
    if (controlTarget.value === 'fart') fartLayout = { ...defaultFart };
    else if (controlTarget.value === 'spin') spinLayout = { ...defaultSpin };
    else stickLayout = { ...defaultStick };
    paintStick();
    saveStick();
  };
  paintStick();

  function fitArena(arena) {
    return { ...arena, widthScale: stage.clientHeight ? clamp(stage.clientWidth / stage.clientHeight, 1, 4) : 1 };
  }
  game.arena = fitArena(game.arena);

  function setSkillEditing(value) {
    if (editingSkills === value) return;
    if (!value) saveStick();
    resetInput();
    editingSkills = value;
    skillPointer = null;
    stagePanel.classList.toggle('is-editing', value);
    $('stick-settings').hidden = !value;
    $('skill-layout').textContent = value ? '完成调整' : '调整操控';
    $('skill-layout').setAttribute('aria-pressed', String(value));
    $('spin').disabled = $('fart').disabled = !value && phase !== 'active';
    lastHud = '';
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
  const textEntry = element => element instanceof HTMLElement && element.matches(
    'textarea, [contenteditable="true"], input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=hidden])');
  const isTouchPortrait = () => (touch.matches || navigator.maxTouchPoints > 0) &&
    document.documentElement.clientWidth <= 1180 && (screen.orientation?.type
      ? screen.orientation.type.startsWith('portrait') : window.innerHeight > window.innerWidth);
  const fullscreen = $('fullscreen-button');
  const fullElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  let optedOut = false, priorPortrait = null, orientationFrame = 0, orientationTimer = 0;
  function forceLandscape(value) {
    if (forcedLandscape() === value) return;
    document.documentElement.classList.toggle('game-landscape', value);
    paintEntryViewport();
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
      if (phase === 'idle') game.arena = fitArena(game.arena);
    }
    $('rotate-screen').hidden = !portrait || optedOut || forcedLandscape() || phase === 'active';
    const active = Boolean(fullElement()) || forcedLandscape();
    fullscreen.textContent = forcedLandscape() ? '退出横屏' : active ? '退出全屏' : '全屏';
    fullscreen.setAttribute('aria-pressed', String(active));
    paintEntryViewport();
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

  // CSS rotation cannot rotate an operating-system keyboard. Keep its editor on
  // the same axis, then restore the game-facing dialog when editing finishes.
  function paintEntryViewport() {
    const root = document.documentElement;
    root.style.setProperty('--entry-height', `${viewport?.height || innerHeight}px`);
    root.style.setProperty('--entry-top', `${viewport?.offsetTop || 0}px`);
    const editor = textEntry(document.activeElement) ? document.activeElement : null;
    for (const dialog of document.querySelectorAll('dialog')) {
      const aligned = forcedLandscape() && editor && dialog.contains(editor);
      dialog.classList.toggle('keyboard-aligned', Boolean(aligned));
      dialog.classList.toggle('editing', Boolean(editor && dialog.contains(editor)));
      let hint = dialog.querySelector('.keyboard-direction-hint');
      if (aligned && !hint) {
        hint = document.createElement('p');
        hint.className = 'keyboard-direction-hint';
        hint.textContent = '输入时与系统键盘对齐，完成后恢复游戏横屏。横放手机并关闭方向锁，可使用系统横屏键盘。';
        dialog.append(hint);
      }
      if (hint) hint.hidden = !aligned;
    }
  }
  document.addEventListener('focusin', paintEntryViewport);
  document.addEventListener('focusout', () => requestAnimationFrame(paintEntryViewport));
  viewport?.addEventListener('resize', () => {
    paintEntryViewport();
    const editor = document.activeElement;
    if (textEntry(editor)) editor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  // Render choices inside the page's top layer, rather than an unrotatable OS
  // picker. Keep the real select as the sole value and event source.
  const choiceDialog = document.createElement('dialog');
  choiceDialog.id = 'landscape-choices';
  const choiceHead = document.createElement('div'); choiceHead.className = 'panel-head';
  const choiceTitle = document.createElement('h2'); choiceTitle.id = 'landscape-choices-title';
  const choiceClose = document.createElement('button'); choiceClose.type = 'button';
  choiceClose.className = 'icon-button'; choiceClose.textContent = '×'; choiceClose.setAttribute('aria-label', '取消选择');
  choiceHead.append(choiceTitle, choiceClose);
  const choiceList = document.createElement('div'); choiceList.className = 'landscape-choice-list';
  choiceDialog.setAttribute('aria-labelledby', choiceTitle.id);
  choiceDialog.append(choiceHead, choiceList); document.body.append(choiceDialog);
  choiceClose.onclick = () => choiceDialog.close();
  function openChoices(select) {
    if (select.disabled || select.hidden || !select.options.length) return;
    document.activeElement?.blur();
    choiceTitle.textContent = select.getAttribute('aria-label') || [...(select.labels?.[0]?.childNodes || [])]
      .filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim() || '请选择';
    choiceList.replaceChildren();
    for (const option of select.options) {
      if (option.hidden || option.parentElement.hidden) continue;
      const button = document.createElement('button'); button.type = 'button';
      button.textContent = option.textContent;
      button.className = option.selected ? 'primary' : 'secondary';
      button.setAttribute('aria-pressed', String(option.selected));
      button.disabled = option.disabled || option.parentElement.disabled;
      button.onclick = () => {
        const changed = select.selectedIndex !== option.index;
        select.selectedIndex = option.index;
        choiceDialog.close();
        if (changed) {
          select.dispatchEvent(new Event('input', { bubbles: true }));
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        select.focus({ preventScroll: true });
      };
      choiceList.append(button);
    }
    choiceDialog.showModal();
    choiceList.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  function openColors(input) {
    if (input.disabled) return;
    document.activeElement?.blur();
    choiceTitle.textContent = '猪猪颜色'; choiceList.replaceChildren();
    const preview = document.createElement('div'); preview.className = 'landscape-color-preview';
    const value = input.value;
    const channels = [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16));
    const paint = () => {
      preview.style.backgroundColor = `rgb(${channels.join(',')})`;
      preview.textContent = '#' + channels.map(channel => channel.toString(16).padStart(2, '0')).join('');
    };
    choiceList.append(preview);
    ['红', '绿', '蓝'].forEach((name, index) => {
      const label = document.createElement('label'); label.className = 'landscape-color-channel';
      const text = document.createElement('span'); text.textContent = name;
      const range = document.createElement('input'); range.type = 'range'; range.min = '0'; range.max = '255';
      range.value = String(channels[index]); range.setAttribute('aria-label', name + '色分量');
      range.oninput = () => { channels[index] = Number(range.value); paint(); };
      label.append(text, range); choiceList.append(label);
    });
    const confirm = document.createElement('button'); confirm.type = 'button';
    confirm.className = 'primary'; confirm.textContent = '使用这个颜色';
    confirm.onclick = () => {
      const next = preview.textContent, changed = input.value !== next;
      input.value = next; choiceDialog.close();
      if (changed) for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
      input.focus({ preventScroll: true });
    };
    choiceList.append(confirm); paint(); choiceDialog.showModal();
  }
  for (const event of ['pointerdown', 'click', 'keydown']) document.addEventListener(event, e => {
    const select = e.target.closest?.('select, input[type=color]');
    if (!forcedLandscape() || !select || (event === 'keydown' && ![' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key))) return;
    e.preventDefault();
    if (event !== 'pointerdown' && !choiceDialog.open) {
      if (select.type === 'color') openColors(select); else openChoices(select);
    }
  }, true);
  paintOrientation();


  function say(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2600);
  }

  function renderProfile() {
    $('player-name').textContent = profile.name;
    $('energy-stat').textContent = OngEngine.stats(profile).stamina + ' 点';
    $('mass-stat').textContent = OngEngine.weight(profile).toFixed(2);
    $('energy-level').textContent = '上限 Lv. ' + profile.stamina;
    $('mass-level').textContent = '基础 Lv. ' + profile.mass;
    $('feed-stat').textContent = profile.feed;
    $('pig-level').textContent = 'LV. ' + Math.max(profile.stamina, profile.mass);
    OngView.portrait($('portrait'), profile.shape);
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
    for (const id of ['change-mode', 'customize', 'feed', 'online-button']) $(id).disabled = playing;
    $('spin').disabled = $('fart').disabled = !playing && !editingSkills;
  }

  let onlineCup = false;
  function renderCupControls() {
    $('cup-controls').hidden = !cupActive && !onlineCup;
    $('cup-pause').hidden = onlineCup && game.fighters.filter(pig => !pig.bot).length > 1;
    $('cup-pause').textContent = phase === 'paused' || onlineCup && game.paused ? '继续' : '暂停';
    $('weight-warning').hidden = (mode !== 'cup' && !onlineCup) || OngEngine.weight(profile) > OngEngine.WEIGHT_FLOOR + 1e-8;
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
    confirmMatchRules('scoring-dialog', () => window.OngOnline.findMatch($('practice-mode').value, 'cup'));
  }

  function queuePractice() {
    OngAudio.unlock();
    confirmMatchRules('practice-notice', () => window.OngOnline.findMatch($('practice-mode').value, 'practice', beginPractice));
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
      $('overlay').hidden = true;
      setAvailability(true);
      stage.focus({ preventScroll: true });
    } else {
      phase = 'paused';
      stagePanel.classList.remove('is-playing');
      OngAudio.stopCheer();
      save();
      $('spin').disabled = $('fart').disabled = true;
      overlay('PAUSED', 'Ong 大赛已暂停', '第 ' + (round + 1) + ' 局 · 当前体力和重量已保留。',
        '继续大赛', toggleCupPause, false);
      $('start').focus({ preventScroll: true });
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
    $('player-dot').style.backgroundColor = game.player.color || '';
    $('bot-dot').style.backgroundColor = game.bot?.color || '';
  }

  function beginPractice() {
    begin($('practice-mode').value === 'duel' ? 'practice' : 'field');
  }

  function begin(nextMode, nextRound = 0) {
    falling.clear();
    setSkillEditing(false);
    mode = nextMode;
    round = nextRound;
    phase = 'active';
    paintOrientation();
    accumulator = 0;
    lastHud = '';
    nextPulse = .65;
    nextCheer = 3.2;
    OngAudio.stopCheer();
    resetInput();
    previousArena = OngEngine.nextArena(previousArena);
    const chosen = $('practice-mode').value;
    const largeMatch = mode === 'field' || (mode === 'cup' && chosen !== 'duel');
    game = attachMatch(OngEngine.createMatch([{ id: 'player', name: profile.name, profile }],
      chosen, previousArena), 'player');
    if (mode === 'cup') game.duration = null;
    $('timer').setAttribute('aria-label', '已用时间');
    $('player-name').textContent = profile.name;
    $('arena-name').textContent = game.arena.name;
    OngAudio.unlock();
    OngAudio.play('start');
    $('round-state').textContent = mode === 'cup'
      ? 'Ong 大赛 · ' + OngEngine.MODES[chosen].label + ' · 第 ' + (round + 1) + ' 局' :
      mode === 'field' ? OngEngine.MODES[game.modeKey].label : '练习赛';
    $('bot-name').textContent = largeMatch ? '对方在场' : game.bot.name;
    showFighterColors();
    $('overlay').hidden = true;
    $('leave-spectate').hidden = true;
    setAvailability(true);
    renderCupControls();
    stage.focus({ preventScroll: true });
  }

  function overlay(tag, title, desc, label, action, secondary = true) {
    $('status-tag').textContent = tag;
    $('status-title').textContent = title;
    $('status-text').textContent = desc;
    $('start').textContent = label;
    $('start').onclick = action;
    $('cup').textContent = 'Ong 大赛';
    $('cup').onclick = queueCup;
    $('cup').hidden = !secondary;
    $('overlay').hidden = false;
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
    overlay(champion ? 'CHAMPION' : 'ROUND OVER', title, desc,
      cup ? '再挑战一局' : '再开一局', cup ? queueCup : queuePractice);
    if (cup) {
      $('cup').textContent = '回到练习';
      $('cup').onclick = showIdle;
    }
    $('start').focus({ preventScroll: true });
    setAvailability(false);
    $('leave-spectate').hidden = true;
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

  function onlineUpdate(snapshot, account, reward = 0, kind = 'friends', latency = 100, roomId = '', settlementPending = false) {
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
      falling.clear();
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
    game.matchKind = kind;
    game.onlineRoomId = roomId;
    if (game.paused && !wasPaused) resetInput();
    correctPrediction(game.player, joining, latency);
    if (joining) {
      setSkillEditing(false);
      mode = 'online';
      if (kind === 'cup' && profile.lastCupRoom !== roomId) {
        profile.lastCupRoom = roomId;
        chargeCupWear();
        save();
      }
      phase = 'active';
      paintOrientation();
      lastHud = '';
      nextPulse = game.time + .5;
      nextCheer = game.time + 3.2;
      OngAudio.stopCheer();
      $('timer').setAttribute('aria-label', '已用时间');
      heardEffects.clear();
      resetInput();
      $('arena-name').textContent = game.arena.name;
      const prefix = { friends: '好友', practice: '在线匹配', cup: 'Ong 大赛' };
      $('round-state').textContent = (prefix[kind] || prefix.friends) + ' · ' + OngEngine.MODES[game.modeKey].label;
      $('player-name').textContent = account.name;
      $('bot-name').textContent = '对方在场';
      showFighterColors();
      $('overlay').hidden = true;
      OngAudio.play('start');
      setAvailability(true);
      stage.focus({ preventScroll: true });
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
    if (kind === 'cup' && profile.lastSettledCupRoom !== roomId) {
      profile.lastSettledCupRoom = roomId;
      profile.cupRounds = (profile.cupRounds || 0) + 1;
      profile.cupStreak = won && !game.player.withdrew ? (profile.cupStreak || 0) + 1 : 0;
      if (profile.cupStreak && profile.cupStreak % 3 === 0) {
        profile.crowns = (profile.crowns || 0) + 1;
        profile.feed += 5;
      }
      save();
    }
    pendingFinishAudio = won ? 'player' : 'bot';
    setAvailability(false);
    $('leave-spectate').hidden = true;
    overlay('ROUND OVER', won ? '你方获胜！' : '对方获胜',
      matchResultText(won) + (kind === 'cup' ? ' 大赛出圈 +' + game.player.ko + '，已保存。' : '') +
        (kind === 'friends' ? ' 联机出圈 +' + game.player.ko + (settlementPending ? '，保存中。' : '，已保存。') : '') +
        (won && reward && !settlementPending ? ' 奖励 +' + reward + ' 袋饲料。' : '') +
        (settlementPending ? ' 成绩正在后台保存，可先准备下一局。' : ''),
      kind === 'friends' ? '再来一把' : '再匹配一局',
      kind === 'friends' ? () => window.dispatchEvent(new Event('ong-friend-rematch')) : kind === 'cup' ? queueCup : queuePractice, kind !== 'friends');
    if (kind === 'cup') {
      $('cup').textContent = '回到练习';
      $('cup').onclick = showIdle;
    }
  }

  function onlineSettled(roomId, reward) {
    if (mode !== 'online' || phase !== 'result' || game.onlineRoomId !== roomId) return;
    const won = game.result.team === game.player.team;
    $('status-text').textContent = matchResultText(won) + ' 联机出圈 +' + game.player.ko + '，已保存。' +
      (won && reward ? ' 奖励 +' + reward + ' 袋饲料。' : '');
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
      $('spin').classList.remove('is-cooling');
      $('spin').querySelector('.spin-clock').hidden = $('spin-time').hidden = true;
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
      const cooldown = p.boost <= .001 ? p.boostWait : 0;
      const spin = $('spin');
      const clock = spin.querySelector('.spin-clock');
      clock.hidden = cooldown <= .001 || editingSkills;
      const count = $('spin-time');
      count.hidden = clock.hidden;
      if (!clock.hidden) {
        count.textContent = cooldown.toFixed(1);
        clock.style.setProperty('--cooldown-sweep', clamp(1 - cooldown / OngEngine.SPIN_COOLDOWN, 0, 1) * 360 + 'deg');
      }
      spin.classList.toggle('is-cooling', !clock.hidden);
      spin.disabled = !editingSkills && (p.out || p.boostWait > .001 || !!p.stun || p.exhausted);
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
    const lobbyCover = phase !== 'active' && ($('online-dialog').open || $('friends-dialog').open);
    if (!lobbyCover && !document.hidden && !$('arena-screen').hidden && !$('tutorial-dialog').open &&
      (phase === 'active' || phase !== lastRenderPhase || now >= nextRender)) {
      const blendMs = mode === 'online' && endPose ? endBlendMs : 0;
      const resultAge = phase === 'result' ? Math.max(0, (now - resultAt - blendMs) / 1000) : 0;
      nextRender = now + (phase === 'idle' ? 32 : phase === 'paused' || resultAge > 1.1 ? 100 : 0);
      lastRenderPhase = phase;
      const frame = displayMatch(now);
      for (const pig of frame.fighters) {
        if (!pig.out || pig.withdrew) { falling.delete(pig.id); continue; }
        const stamp = pig.outAt;
        let flight = falling.get(pig.id);
        if (!flight || flight.stamp !== stamp) {
          flight = { stamp, at: now - Math.max(0, (frame.visualTime ?? frame.time) - stamp) * 1000 };
          falling.set(pig.id, flight);
        }
        pig.fallAge = Math.max(0, (now - flight.at) / 1000);
      }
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

  const moves = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'Space', 'KeyF']);
  window.addEventListener('keydown', (e) => {
    if (phase !== 'active' || game.player.out || editingSkills || !moves.has(e.code) ||
      document.querySelector('dialog[open]')) return;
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

  stage.tabIndex = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (phase !== 'active' || game.player.out || editingSkills || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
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
  $('cup-exit').onclick = () => {
    if (!onlineCup) return exitCup();
    window.OngOnline.leaveCup().catch(error => say(error.message));
  };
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
    $('sound').textContent = '音效 ' + (OngAudio.enabled ? '开' : '关');
    $('sound').setAttribute('aria-pressed', String(OngAudio.enabled));
  }
  $('sound').onclick = () => {
    OngAudio.setEnabled(!OngAudio.enabled);
    renderSound();
  };
  renderSound();

  document.querySelectorAll('[data-close]').forEach(button => {
    button.onclick = () => button.closest('dialog').close();
  });
  $('my-pig').onclick = () => {
    if (cupActive && phase !== 'paused') toggleCupPause();
    renderProfile();
    $('pig-dialog').showModal();
  };
  $('ranking').onclick = () => {
    if (cupActive && phase !== 'paused') toggleCupPause();
    $('rank-dialog').showModal();
    window.dispatchEvent(new Event('ong-rank-open'));
  };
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
  }
  function showIdle() {
    onlineCup = false;
    pendingFinishAudio = '';
    OngAudio.stopCheer();
    cupActive = false;
    phase = 'idle';
    mode = 'practice';
    game = OngEngine.create(profile);
    game.arena = fitArena(game.arena);
    renderProfile();
    $('arena-name').textContent = game.arena.name;
    const selected = OngEngine.MODES[$('practice-mode').value];
    $('round-state').textContent = selected?.label || '练习赛';
    $('bot-name').textContent = game.bot.name;
    showFighterColors();
    $('timer').textContent = '00:00';
    $('timer').setAttribute('aria-label', '已用时间');
    $('player-bar').style.width = $('bot-bar').style.width = '100%';
    $('fart-label').textContent = 'F';
    $('leave-spectate').hidden = true;
    setAvailability(false);
    renderCupControls();
    overlay('READY TO ONG?', '屁股准备好了吗？', '拖动猪猪屁股，朝对手顶过去！', '练习ong!', queuePractice);
  }

  const fields = ['length', 'width', 'curl', 'color'];
  const copyShape = (shape) => ({ ...shape, ...(shape.clay ? { clay: [...shape.clay] } : {}),
    ...(shape.outline ? { outline: shape.outline.map(point => [...point]) } : {}) });
  function paintSculpt() {
    sculptView = OngView.portrait(sculpt, draft, true);
  }
  function renderDraft() {
    fields.forEach(field => { $(field).value = draft[field]; });
    $('shape-undo').disabled = sculptHistory.length === 0;
    paintSculpt();
  }
  $('customize').onclick = () => {
    draft = copyShape(profile.shape);
    $('sculpt-message').textContent = '';
    sculptHistory = [];
    renderDraft();
    $('shape-dialog').showModal();
  };
  fields.forEach(field => {
    $(field).oninput = () => {
      draft[field] = field === 'color' ? $(field).value : Number($(field).value);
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
  const outfitOptions = $('outfit-options');
  for (const [key, outfit] of [['', { name: '原装', color: DEFAULT_SHAPE.color }], ...Object.entries(OngEngine.OUTFITS)]) {
    const option = document.createElement('label');
    option.className = 'outfit-option';
    option.style.setProperty('--outfit-color', outfit.color);
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'outfit';
    input.value = key;
    option.append(input, document.createTextNode(outfit.name));
    outfitOptions.append(option);
  }
  const crownPicker = $('wear-crown');
  const turnPreview = $('wardrobe-turn');
  for (const [key, crown] of Object.entries(OngEngine.CROWNS)) crownPicker.add(new Option(crown.name, key));
  function wardrobeShape() {
    return { ...profile.shape, outfit: wardrobeForm.elements.outfit.value, crown: crownPicker.value };
  }
  function previewWardrobe() {
    const canvas = $('wardrobe-preview');
    const shape = wardrobeShape();
    const is3D = window.OngWardrobe3D?.($('wardrobe-stage'), shape, Number(turnPreview.value));
    canvas.hidden = !!is3D;
    $('wardrobe-turn-label').hidden = !is3D;
    if (!is3D) OngView.portrait(canvas, shape);
  }
  $('wardrobe').onclick = () => {
    prepareGraphics().then(() => { if (wardrobe.open) previewWardrobe(); });
    $('pig-dialog').close();
    wardrobeForm.elements.outfit.value = profile.shape.outfit || '';
    crownPicker.value = profile.shape.crown === true ? 'gold' : profile.shape.crown || '';
    wardrobeNote.textContent = '';
    previewWardrobe();
    wardrobe.showModal();
  };
  wardrobeForm.onchange = previewWardrobe;
  turnPreview.oninput = previewWardrobe;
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

  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric',
    month: '2-digit', day: '2-digit' }).format(new Date());
  function renderFeed() {
    $('feed-note').textContent = '库存 ' + profile.feed + ' 袋。喂食恢复重量与大赛磨损。每局开场自动补满体力。';
    $('daily').disabled = profile.daily === today();
    $('daily').textContent = $('daily').disabled ? '今日饲料已领' : '领取每日饲料 · 2 袋';
    $('restore').disabled = profile.feed < 1 || (profile.balance === 100 && !profile.wearCents);
    $('upgrade-stamina').disabled = profile.feed < 3 || profile.stamina >= 8;
    $('upgrade-mass').disabled = profile.feed < 3 || profile.mass >= 8;
  }
  $('feed').onclick = () => {
    renderFeed();
    $('feed-dialog').showModal();
  };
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
  renderProfile();
  globalThis.OngGame = {
    localLevel: () => Math.max(profile.stamina, profile.mass),
    onlineUpdate,
    onlineSettled,
    prepareGraphics,
    applyGiftFeed,
    canTutorial: () => phase !== "active",
    readInput,
    useAccount,
    resetMatchRules: () => seenMatchRules.clear(),
    onlineConnecting: () => setAvailability(true),
    localShape: () => copyShape(profile.shape),
    endOnline: showIdle,
    notify: say
  };
  requestAnimationFrame(tick);
})();
