(() => {
  const $ = (id) => document.getElementById(id);
  const { DEFAULT_SHAPE, clamp } = OngEngine;
  const KEY = 'pig-ong-v1';
  const guest = '__guest__';
  const names = ['金薯猪', '滚滚队长', '螺旋大福'];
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
  let drag = null, sculptDrag = null, spinPointer = false;
  let wantFart = false, wantBoost = false, draft = null, sculptView = null;
  let sculptHistory = [];
  let toastTimer, previousArena = null;
  let last = 0, accumulator = 0, nextPulse = 0;
  let lastHud = '';
  const stage = $('arena');
  const sculpt = $('sculpt');

  function say(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2600);
  }

  function renderProfile() {
    $('profile-button').textContent = profile.id === guest ? '领取猪猪' : profile.name;
    $('player-name').textContent = profile.name;
    $('energy-stat').textContent = profile.energy + '%';
    $('mass-stat').textContent = (OngEngine.stats(profile).mass * (.7 + profile.balance / 333.33)).toFixed(1);
    $('energy-level').textContent = '上限 Lv. ' + profile.stamina;
    $('mass-level').textContent = '基础 Lv. ' + profile.mass;
    $('feed-stat').textContent = profile.feed;
    $('pig-level').textContent = 'LV. ' + Math.max(profile.stamina, profile.mass);
    OngView.portrait($('portrait'), profile.shape);
    const ranking = [...data.profiles].sort((a, b) => b.rings - a.rings || b.crowns - a.crowns || a.name.localeCompare(b.name));
    $('ranks').replaceChildren();
    ranking.forEach((p, i) => {
      if (i >= 5 && p !== profile) return;
      const li = document.createElement('li');
      if (p === profile) li.className = 'is-player';
      const name = document.createElement('span');
      const n = document.createElement('span');
      n.className = 'rank-n';
      n.textContent = String(i + 1).padStart(2, '0');
      name.append(n, p.name + (p === profile ? ' · 你' : ''));
      const score = document.createElement('b');
      score.textContent = p.rings;
      li.append(name, score);
      $('ranks').append(li);
    });
  }

  function resetInput() {
    pressed.clear();
    drag = null;
    spinPointer = false;
    wantFart = wantBoost = false;
  }

  function begin(nextMode, nextRound = 0) {
    mode = nextMode;
    round = nextRound;
    phase = 'active';
    accumulator = 0;
    lastHud = '';
    nextPulse = .65;
    resetInput();
    previousArena = OngEngine.nextArena(previousArena);
    game = OngEngine.create(profile, mode === 'cup' ? round : 0, previousArena);
    $('arena-name').textContent = game.arena.name;
    OngAudio.unlock();
    OngAudio.play('start');
    $('round-state').textContent = mode === 'cup' ? 'Ong 大赛 · ' + (round + 1) + '/3' : '人机 · 练习赛';
    $('bot-name').textContent = names[round];
    $('overlay').hidden = true;
    for (const id of ['profile-button', 'customize', 'feed']) $(id).disabled = true;
    $('spin').disabled = false;
    $('fart').disabled = false;
    stage.focus({ preventScroll: true });
  }

  function overlay(tag, title, desc, label, action, secondary = true) {
    $('status-tag').textContent = tag;
    $('status-title').textContent = title;
    $('status-text').textContent = desc;
    $('start').textContent = label;
    $('start').onclick = action;
    $('cup').hidden = !secondary;
    $('overlay').hidden = false;
  }

  function finish() {
    phase = 'result';
    resetInput();
    OngAudio.play(game.result.winner);
    const won = game.result.winner === 'player';
    const draw = game.result.winner === 'draw';
    const next = won && mode === 'cup' && round < 2;
    const champion = won && mode === 'cup' && round === 2;
    profile.energy = Math.max(35, profile.energy - 10);
    profile.balance = Math.max(40, profile.balance - 8);
    if (won) profile.rings++;
    if (champion) {
      profile.crowns++;
      profile.feed += 5;
    }
    save();
    renderProfile();
    const title = champion ? '屁股冠军！' : won ? '把对手 ONG 出去啦！' : draw ? '这局打成了平手！' : '被 ONG 飞啦！';
    const desc = champion ? '冠军奖励 +5 袋饲料。' : next ? '出圈数 +1，准备挑战下一只猪。'
      : draw ? (game.result.reason === 'time' ? '时间到，双方都在圈内。' : '两只猪同时出圈。')
      : won ? '你的出圈数 +1。' : '再试一次，绕到对手侧面用屁股顶。';
    overlay(champion ? 'CHAMPION' : 'ROUND OVER', title, desc,
      next ? '下一轮' : '再开一局',
      next ? () => begin('cup', round + 1) : () => begin('practice'), !next);
    $('start').focus({ preventScroll: true });
    for (const id of ['profile-button', 'customize', 'feed']) $(id).disabled = next;
    $('spin').disabled = $('fart').disabled = true;
  }

  const readInput = () => {
    const down = (...keys) => keys.some(key => pressed.has(key));
    const x = Number(down('KeyD', 'ArrowRight')) - Number(down('KeyA', 'ArrowLeft'));
    const y = Number(down('KeyS', 'ArrowDown')) - Number(down('KeyW', 'ArrowUp'));
    const input = { x: (drag?.x || 0) + x, y: (drag?.y || 0) + y,
      spin: spinPointer || down('Space'), fart: wantFart, boost: wantBoost };
    wantFart = wantBoost = false;
    return input;
  };

  function tick(now) {
    const delta = last ? Math.min(.06, (now - last) / 1000) : 0;
    last = now;
    if (phase === 'active') {
      accumulator += delta;
      while (accumulator >= 1 / 120 && phase === 'active') {
        OngEngine.update(game, readInput(), 1 / 120);
        accumulator -= 1 / 120;
        for (const effect of game.effects) {
          if (effect.life >= effect.max - 1 / 120 - 1e-7) OngAudio.play(effect.kind);
        }
        if (game.result) finish();
      }
      if (phase === 'active' && game.time >= nextPulse) {
        const hurry = game.time >= 30;
        OngAudio.play(hurry ? 'hurry' : 'pulse');
        nextPulse = game.time + (hurry ? .32 : .63);
      }
      const p = game.player, q = game.bot;
      const t = Math.max(0, Math.ceil(40 - game.time));
      const pBar = Math.round(100 * p.stamina / (p.maxStamina || 1));
      const qBar = Math.round(100 * q.stamina / q.maxStamina);
      const label = p.stun ? '眩晕中' : p.fart ? 'F / 每局 1 次' : '本局已用';
      const hud = [t, pBar, qBar, label].join('|');
      if (hud !== lastHud) {
        lastHud = hud;
        $('timer').textContent = '00:' + String(t).padStart(2, '0');
        $('player-bar').style.width = pBar + '%';
        $('bot-bar').style.width = qBar + '%';
        $('fart-label').textContent = label;
        $('fart').disabled = phase !== 'active' || !p.fart || !!p.stun;
      }
    }
    OngView.arena(stage, game, now / 1000, phase === 'idle');
    requestAnimationFrame(tick);
  }

  const moves = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'Space', 'KeyF']);
  window.addEventListener('keydown', (e) => {
    if (phase !== 'active' || !moves.has(e.code)) return;
    if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    pressed.add(e.code);
    if (e.repeat) return;
    if (e.code === 'Space') wantBoost = true;
    if (e.code === 'KeyF') wantFart = true;
  });
  window.addEventListener('keyup', (e) => pressed.delete(e.code));
  window.addEventListener('blur', resetInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetInput(); });

  stage.tabIndex = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (phase !== 'active' || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    stage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0, turn: 0, a: null };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.ox, dy = e.clientY - drag.oy;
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
      drag.ox = e.clientX - drag.x * 45;
      drag.oy = e.clientY - drag.y * 45;
    }
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(event, e => { if (drag?.id === e.pointerId) drag = null; });
    $('spin').addEventListener(event, () => { spinPointer = false; });
  }
  $('spin').addEventListener('pointerdown', (e) => {
    if (phase !== 'active') return;
    e.preventDefault();
    $('spin').setPointerCapture(e.pointerId);
    spinPointer = true;
    wantBoost = true;
  });
  $('spin').addEventListener('click', (e) => {
    if (phase === 'active' && e.detail === 0) wantBoost = true;
  });
  $('fart').onclick = () => { wantFart = true; stage.focus({ preventScroll: true }); };
  $('start').onclick = () => begin('practice');
  $('cup').onclick = () => begin('cup');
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
  $('profile-button').onclick = () => {
    $('nickname').value = profile.id === guest ? '' : profile.name;
    $('profile-dialog').showModal();
  };
  $('profile-form').onsubmit = (e) => {
    e.preventDefault();
    const name = $('nickname').value.trim().normalize('NFC');
    if (!name) return say('请填一个昵称。');
    const id = name.toLocaleLowerCase();
    if (id === guest) return say('请用另一个昵称。');
    profile = data.profiles.find(p => p.id === id);
    if (!profile) {
      profile = { id, ...newPig(name) };
      data.profiles.push(profile);
    }
    data.active = profile.id;
    save();
    renderProfile();
    showIdle();
    $('profile-dialog').close();
    say('已进入 ' + profile.name + ' 的本机存档。');
  };
  function showIdle() {
    phase = 'idle';
    game = OngEngine.create(profile);
    $('arena-name').textContent = game.arena.name;
    $('round-state').textContent = '人机 · 练习赛';
    $('bot-name').textContent = names[0];
    $('timer').textContent = '00:40';
    $('player-bar').style.width = $('bot-bar').style.width = '100%';
    $('fart-label').textContent = 'F / 每局 1 次';
    overlay('READY TO ONG?', '屁股准备好了吗？', '屁股朝前，把对手顶出圈！', '开打！', () => begin('practice'));
  }

  const fields = ['length', 'width', 'curl', 'color'];
  const copyShape = (shape) => ({ ...shape, ...(shape.clay ? { clay: [...shape.clay] } : {}) });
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
    const r = sculpt.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * sculpt.width;
    const y = (e.clientY - r.top) / r.height * sculpt.height;
    if (x < 0 || y < 0 || x > sculpt.width || y > sculpt.height) return null;
    return { x: (x - sculptView.x) / sculptView.scale - OngEngine.rearOffset(draft),
      y: (y - sculptView.y) / sculptView.scale };
  }
  const frontAnchor = (a) => clamp((.82 - Math.cos(a)) / .74, 0, 1);

  sculpt.onpointerdown = (e) => {
    if (sculptDrag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const p = sculptPoint(e);
    if (!p) return;
    const samples = OngEngine.rearContour(draft);
    const closest = samples.reduce((a, b) => OngEngine.distance(p, a) < OngEngine.distance(p, b) ? a : b);
    if (OngEngine.distance(p, closest) > 10 || frontAnchor(closest.a) < .15) return;
    sculpt.setPointerCapture(e.pointerId);
    const before = copyShape(draft);
    const values = draft.clay ?? Array(OngEngine.SCULPT_POINTS).fill(0);
    const brush = samples.map(({ a }) => {
      const delta = OngEngine.angle(a - closest.a);
      return { cos: Math.cos(a), sin: Math.sin(a),
        weight: Math.exp(-.5 * (delta / .42) ** 2) * frontAnchor(a) };
    });
    sculptDrag = { id: e.pointerId, ...p, before, values, brush, changed: false };
    sculpt.classList.add('is-dragging');
  };
  sculpt.onpointermove = (e) => {
    if (sculptDrag?.id !== e.pointerId) return;
    const p = sculptPoint(e);
    if (!p) return;
    const dx = p.x - sculptDrag.x, dy = p.y - sculptDrag.y;
    draft.clay = sculptDrag.brush.map(({ cos, sin, weight }, i) =>
      Math.round(clamp(sculptDrag.values[i] + (dx * cos + dy * sin) * weight, -10, 17) * 100) / 100);
    sculptDrag.changed = draft.clay.some((value, i) => value !== sculptDrag.values[i]);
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
    const previous = sculptHistory.pop();
    if (previous.clay) draft.clay = previous.clay;
    else delete draft.clay;
    renderDraft();
  };
  $('shape-reset').onclick = () => {
    draft = { ...DEFAULT_SHAPE };
    sculptHistory = [];
    renderDraft();
  };
  $('shape-save').onclick = () => {
    profile.shape = copyShape(draft);
    save();
    renderProfile();
    if (phase === 'idle') game = OngEngine.create(profile);
    $('shape-dialog').close();
    say('造型已保存，下次上场会用这只猪。');
  };

  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric',
    month: '2-digit', day: '2-digit' }).format(new Date());
  function renderFeed() {
    $('feed-note').textContent = '库存 ' + profile.feed + ' 袋。喂食恢复 30 点体力与重量状态。升级提高相应上限。';
    $('daily').disabled = profile.daily === today();
    $('daily').textContent = $('daily').disabled ? '今日饲料已领' : '领取每日饲料 · 2 袋';
    $('restore').disabled = profile.feed < 1 || (profile.energy === 100 && profile.balance === 100);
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
    profile.energy = Math.min(100, profile.energy + 30);
    profile.balance = Math.min(100, profile.balance + 30);
  });
  for (const [id, stat] of [['upgrade-stamina', 'stamina'], ['upgrade-mass', 'mass']]) {
    $(id).onclick = () => changeFeed(() => { profile.feed -= 3; profile[stat]++; });
  }
  renderProfile();
  requestAnimationFrame(tick);
})();
