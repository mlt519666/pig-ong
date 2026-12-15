(() => {
  const $ = id => document.getElementById(id);
  const modes = OngEngine.MODES;
  const teamNames = ['粉队', '蓝队', '绿队'];
  const dialog = $('online-dialog');
  const forms = Object.fromEntries(['auth', 'friend', 'room', 'invite'].map(name => [name, $(name + '-form')]));
  let me = null, hall = null, roomId = null, match = null, refreshPending = false;
  let roomVersion = '', roomPolling = false;
  let lobbyEtag = '', lobbyFailures = 0, roomFailures = 0, nextRoomCheck = 0;
  let friendRoundToken = 0, friendRoundTimer = null, friendRoundFailures = 0, friendRoundPaused = false;
  let refreshTimer = null;
  const withJitter = ms => Math.max(50, Math.round(ms * (.75 + .5 * Math.random())));
  const backoffDelay = (base, failures, cap = 8000) =>
    withJitter(Math.min(cap, base * 2 ** Math.min(6, Math.max(0, failures))));
  function stopFriendRoundWatch() {
    friendRoundToken++;
    clearTimeout(friendRoundTimer);
    friendRoundTimer = null;
    friendRoundFailures = 0;
    friendRoundPaused = false;
  }
  let authMode = 'login', inside = false, rankPage = 1, rankLoad = 0, rankMode = 'all';
  let pendingAfterLogin = null;
  let nextNoticeCheck = 0, noticeAccount = '';
  const seenNotices = new Set();
  const notice = $('friend-notice');
  let activeFriendsTab = 'list';
  $('friend-notice-close').onclick = () => { notice.hidden = true; };
  $('friend-notice-open').onclick = () => {
    notice.hidden = true;
    openFriendsWithTab('invites');
  };
  const detached = new Map();
  const guide = $('guide-dialog'), modeDialog = $('mode-dialog'), arena = $('arena-screen'), top = $('game-top');
  const friendsDialog = $('friends-dialog'), queueDialog = $('matchmaking-dialog');
  const queueNote = $('matchmaking-status'), cancelQueue = $('matchmaking-cancel');
  let finding = null;
  const rankDialog = $('rank-dialog');
  const phoneForm = $('phone-form'), signupPhone = $('signup-phone');
  const binding = $('signup-binding'), unboundWarning = $('unbound-warning');
  let phoneAuth = false, phoneMode = 'login';
  const legacyName = 'pig-ong-remembered-name';
  const rememberedLogin = 'pig-ong-remembered-login';
  const rememberLogin = $('remember-login');
  const standalone = $('online-top-link');
  if (location.protocol !== 'file:') standalone.href = new URL('/', location.href).href;
  try {
    const savedLogin = localStorage.getItem(rememberedLogin);
    const savedName = savedLogin || localStorage.getItem(legacyName);
    rememberLogin.checked = !!savedLogin;
    if (savedName) forms.auth.elements.username.value = savedName;
  } catch { /* Remembering the name is optional. */ }

  function showPassword(visible) {
    forms.auth.elements.password.type = visible ? 'text' : 'password';
    const label = visible ? '隐藏密码' : '显示密码';
    $('peek-password').setAttribute('aria-label', label);
    $('peek-password').setAttribute('aria-pressed', String(visible));
  }
  $('peek-password').onclick = () => showPassword(forms.auth.elements.password.type === 'password');
  function revealCode(form, visible) {
    form.elements.code.type = visible ? 'text' : 'password';
    const button = form.querySelector('button[aria-controls$="-code"]');
    button.setAttribute('aria-label', visible ? '隐藏验证码' : '显示验证码');
    button.setAttribute('aria-pressed', String(visible));
  }
  for (const [form, purpose] of [[forms.auth, 'register'], [phoneForm, null]]) {
    form.querySelector('button[aria-controls$="-code"]').onclick = () => revealCode(form, form.elements.code.type === 'password');
    const send = form.querySelector('.sms-send');
    send.onclick = () => actionWith(send, async () => {
      if (!form.elements.phone.reportValidity()) return;
      await request('auth/sms', { phone: form.elements.phone.value, purpose: purpose || phoneMode });
      status('如果该手机号可用于此操作，验证码将发送。请在 5 分钟内填写。');
    });
  }
  binding.onchange = () => {
    signupPhone.hidden = signupPhone.disabled = !binding.checked;
    if (!binding.checked) {
      forms.auth.elements.code.value = '';
      revealCode(forms.auth, false);
    }
  };
  rememberLogin.onchange = () => {
    if (!rememberLogin.checked) {
      try {
        localStorage.removeItem(rememberedLogin);
        localStorage.removeItem(legacyName);
      } catch { /* Optional. */ }
    }
  };

  function status(text) {
    $('online-status').textContent = text;
  }

  async function request(path, body, options = null) {
    if (location.protocol === 'file:') {
      $('online-top-link').hidden = false;
      throw new Error('已打开本机文件，请从在线试玩页进入联机。');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), (['login', 'register'].includes(path) || path.startsWith('auth/')) ? 15000 : 7500);
    try {
      const headers = {};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (options?.etag) headers['If-None-Match'] = options.etag;
      const res = await fetch('/api/' + path, {
        ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
        ...(Object.keys(headers).length ? { headers } : {}),
        credentials: 'same-origin', cache: 'no-store', signal: controller.signal
      });
      if (res.status === 304) {
        return { notModified: true, _etag: res.headers.get('etag') || options?.etag || '' };
      }
      if (!(res.headers.get('content-type') || '').includes('application/json')) {
        $('online-top-link').hidden = false;
        throw new Error('暂时连不上联机服务，请重试或打开独立试玩页。');
      }
      const data = await res.json();
      if (!res.ok) throw Object.assign(new Error(data.error || '联机请求失败。'), { status: res.status });
      const etag = res.headers.get('etag');
      if (etag && data && typeof data === 'object') data._etag = etag;
      return data;
    } catch (error) {
      if (error.name === 'AbortError' || error instanceof TypeError) {
        throw new Error('联机请求超时或网络已断开，请重试。');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function setBtnText(el, text) {
    if (!el) return;
    const label = el.querySelector('.btn-label');
    if (label) label.textContent = text;
    else el.textContent = text;
  }
  function option(value, name) {
    return new Option(name, value);
  }
  for (const [id, mode] of Object.entries(modes)) forms.room.elements.mode.add(option(id, mode.label));

  function syncRoomModeChips() {
    const select = forms.room?.elements?.mode;
    if (!select) return;
    if (!Object.hasOwn(modes, select.value)) select.value = 'duel';
    const current = select.value;
    const container = $('room-mode-chips');
    if (!container) return;
    for (const chip of container.querySelectorAll('[data-room-mode]')) {
      const active = chip.dataset.roomMode === current;
      chip.classList.toggle('is-selected', active);
      chip.setAttribute('aria-pressed', String(active));
    }
  }
  syncRoomModeChips();
  forms.room?.elements?.mode?.addEventListener('change', syncRoomModeChips);
  forms.room?.addEventListener('reset', () => setTimeout(syncRoomModeChips, 0));
  $('practice-mode')?.addEventListener('change', () => {
    const chosen = $('practice-mode').value;
    if (forms.room?.elements?.mode && Object.hasOwn(modes, chosen) && !roomId) {
      forms.room.elements.mode.value = chosen;
      syncRoomModeChips();
    }
  });

  function setFriendsTab(tab = 'list') {
    activeFriendsTab = tab === 'invites' ? 'invites' : 'list';
    if (!friendsDialog) return;
    for (const btn of friendsDialog.querySelectorAll('[data-friends-tab]')) {
      const active = btn.dataset.friendsTab === activeFriendsTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.setAttribute('aria-selected', String(active));
    }
    for (const pane of friendsDialog.querySelectorAll('[data-friends-pane]')) {
      pane.hidden = pane.dataset.friendsPane !== activeFriendsTab;
    }
  }
  setFriendsTab('list');

  function syncFriendsBadge(data = hall) {
    const incomingRequests = data?.friends ? data.friends.filter(friend => friend.incoming && !friend.accepted).length : 0;
    const roomInvites = data?.invites ? data.invites.length : 0;
    const count = incomingRequests + roomInvites;
    const badge = $('friends-invite-badge');
    if (badge) {
      badge.hidden = count <= 0;
      badge.textContent = String(count);
    }
    const button = $('friends-button');
    if (button) {
      button.classList.toggle('has-badge', count > 0);
      if (count > 0) button.dataset.badge = String(count);
      else delete button.dataset.badge;
    }
  }
  syncFriendsBadge(null);

  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const roomChip = target.closest('#room-mode-chips [data-room-mode]');
    if (roomChip && forms.room?.elements?.mode) {
      const nextMode = roomChip.dataset.roomMode;
      if (Object.hasOwn(modes, nextMode)) {
        forms.room.elements.mode.value = nextMode;
        syncRoomModeChips();
        forms.room.elements.mode.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    const friendsTab = target.closest('#friends-dialog [data-friends-tab]');
    if (friendsTab) {
      setFriendsTab(friendsTab.dataset.friendsTab);
    }
  });

  let queueClockInterval = null;
  function stopQueueClock() {
    if (queueClockInterval) {
      clearInterval(queueClockInterval);
      queueClockInterval = null;
    }
  }
  function startQueueClock(startedAt) {
    stopQueueClock();
    const render = () => {
      const timerEl = $('matchmaking-timer');
      if (!timerEl) return;
      const elapsed = Math.max(0, Math.floor((performance.now() - startedAt) / 1000));
      timerEl.textContent = String(Math.floor(elapsed / 60)).padStart(2, '0') + ':' + String(elapsed % 60).padStart(2, '0');
    };
    render();
    queueClockInterval = setInterval(() => {
      if (!finding || !queueDialog?.open) {
        stopQueueClock();
        return;
      }
      render();
    }, 1000);
  }

  function showLogin(mode = 'login') {
    authMode = mode;
    $('online-lobby').hidden = true;
    forms.auth.hidden = false;
    phoneForm.hidden = true;
    showPassword(false);
    const registering = mode === 'register';
    $('auth-identifier').textContent = !registering && phoneAuth ? '用户名或手机号' : '用户名';
    $('signup-binding-option').hidden = !registering || !phoneAuth;
    binding.checked = false;
    binding.onchange();
    $('sms-login').hidden = $('forgot-password').hidden = registering || !phoneAuth;
    const password = forms.auth.elements.password;
    password.autocomplete = registering ? 'new-password' : 'current-password';
    password.minLength = registering ? 6 : 1;
    $('auth-submit').textContent = registering ? '注册并登录' : '登录';
    $('auth-toggle').textContent = registering ? '返回登录' : '注册';
    $('auth-hint').textContent = registering
      ? '用户名 2–20 个字符，密码至少 6 个字符。'
      : phoneAuth ? '请输入用户名或已绑定的手机号和密码。' : '请输入用户名和密码。短信功能暂未开放。';
    status(registering ? '注册一个联机账号' : '登录联机账号');
  }

  function chooseMode(clear = false) {
    const select = $('practice-mode');
    if (select && (clear || !Object.hasOwn(modes, select.value))) select.value = 'duel';
    OngGame.syncModeCards?.();
    if (select && forms.room?.elements?.mode && !roomId) {
      forms.room.elements.mode.value = select.value;
      syncRoomModeChips();
    }
    modeDialog.showModal();
  }

  function openLoginDialog(message = '', afterLogin = null, mode = 'login') {
    pendingAfterLogin = afterLogin;
    if ($('online-close')) $('online-close').hidden = false;
    $('online-title').textContent = '登录猪猪俱乐部';
    $('online-top-link').hidden = true;
    $('room-details').hidden = true;
    showLogin(mode);
    if (message) status(message);
    if (!dialog.open) dialog.showModal();
  }

  function requireLogin(message) {
    stopQueueClock();
    stopFriendRoundWatch();
    me = hall = roomId = null;
    lobbyEtag = '';
    lobbyFailures = roomFailures = 0;
    nextRoomCheck = 0;
    inside = false;
    finding = match = null;
    detached.clear();
    syncFriendsBadge(null);
    if (friendsDialog.open) friendsDialog.close();
    if (queueDialog.open) queueDialog.close();
    OngGame.endOnline();
    OngGame.useAccount(null);
    notice.hidden = true;
    openLoginDialog(message || '登录已过期，请重新登录。');
  }

  function enterAccount() {
    inside = true;
    OngGame.resetMatchRules();
    OngGame.useAccount(me);
    OngGame.applyGiftFeed(me.giftsReceived);
    syncLevel();
    const nextAction = pendingAfterLogin;
    pendingAfterLogin = null;
    if (!OngGame.hasEnteredLobby?.()) {
      OngGame.enterLobby?.(true);
    }
    if (nextAction) {
      if (nextAction !== openOnlineRooms && dialog.open) dialog.close();
      nextAction();
    } else {
      if (dialog.open) dialog.close();
      OngGame.notify('欢迎回来，' + me.name + '！');
    }
    lobbyEtag = '';
    lobbyFailures = 0;
    void refresh(true);
  }

  $('guide-button').onclick = () => {
    if ($('guide-tour')) $('guide-tour').hidden = false;
    guide.showModal();
  };
  $('guide-tour').onclick = () => {
    guide.close();
    if (OngGame.canTutorial()) OngTutorial.open();
    else OngGame.notify('请在对局结束后查看教程。');
  };

  const tutorialPrompt = $('tutorial-prompt');
  function maybeOfferTutorial() {
    if (!me || me.tutorialSeen) return;
    try { if (localStorage.getItem('ong-tutorial:' + me.id)) return; } catch { /* Optional. */ }
    tutorialPrompt.showModal();
  }
  function decideTutorial(watch) {
    tutorialPrompt.close();
    if (me) {
      me.tutorialSeen = true;
      try { localStorage.setItem('ong-tutorial:' + me.id, '1'); } catch { /* Optional. */ }
      request('tutorial', {}).catch(() => {});
    }
    if (watch) OngTutorial.open();
  }
  tutorialPrompt.addEventListener('cancel', event => { event.preventDefault(); decideTutorial(false); });
  $('tutorial-start').onclick = () => decideTutorial(true);
  $('tutorial-skip').onclick = () => decideTutorial(false);
  function showPhone(mode) {
    phoneMode = mode;
    const reset = mode === 'reset';
    phoneForm.reset();
    revealCode(phoneForm, false);
    $('phone-new-password').hidden = !reset;
    phoneForm.elements.password.disabled = !reset;
    phoneForm.elements.password.required = reset;
    if (/^(?:[+]86)?1[3-9][0-9]{9}$/.test(forms.auth.elements.username.value))
      phoneForm.elements.phone.value = forms.auth.elements.username.value;
    forms.auth.elements.password.value = '';
    forms.auth.hidden = $('online-lobby').hidden = $('sms-login').hidden = true;
    phoneForm.hidden = false;
    const labels = { login: '手机号验证码登录', reset: '通过绑定的手机号找回密码', bind: '绑定手机号' };
    $('phone-submit').textContent = reset ? '重设密码' : mode === 'bind' ? '确认绑定' : '登录';
    status(labels[mode]);
    phoneForm.elements.phone.focus();
  }
  $('forgot-password').onclick = () => showPhone('reset');
  $('sms-login').onclick = () => showPhone('login');
  $('phone-bind').onclick = () => showPhone('bind');
  $('phone-back').onclick = () => {
    if (phoneMode === 'bind') {
      phoneForm.hidden = true;
      paintLobby();
      status('');
    } else showLogin();
  };
  phoneForm.onsubmit = e => {
    e.preventDefault();
    const mode = phoneMode;
    actionWith($('phone-submit'), async () => {
      $('phone-back').disabled = true;
      try {
        const fields = Object.fromEntries(new FormData(phoneForm));
        const result = await request('auth/' + mode, fields);
        phoneForm.reset();
        revealCode(phoneForm, false);
        if (mode === 'reset') {
          showLogin();
          status('密码已重设，请用新密码登录。');
        } else if (mode === 'bind') {
          me = (await request('me')).me;
          phoneForm.hidden = true;
          paintLobby();
          status('手机号已绑定。');
        } else {
          me = (await request('me')).me;
          if (me?.id !== result.me.id) throw new Error('浏览器没有保存登录会话，请从独立试玩页登录。');
          enterAccount();
        }
      } finally {
        $('phone-back').disabled = false;
      }
    });
  };
  if ($('online-close')) {
    $('online-close').hidden = false;
    $('online-close').addEventListener('click', () => { if (dialog.open) dialog.close(); });
  }
  dialog.addEventListener('close', () => {
    if (!me) pendingAfterLogin = null;
  });

  function syncAuthPhoneControls() {
    if (forms.auth.hidden) return;
    if (authMode === 'login') {
      $('forgot-password').hidden = $('sms-login').hidden = !phoneAuth;
      $('auth-identifier').textContent = phoneAuth ? '用户名或手机号' : '用户名';
      $('auth-hint').textContent = phoneAuth ? '请输入用户名或绑定的手机号。' : '请输入用户名和密码。短信功能暂未开放。';
    } else {
      $('signup-binding-option').hidden = !phoneAuth;
    }
  }

  async function hydrateInitialSession() {
    try {
      const session = await request('me');
      if (!session) {
        if (!me) OngGame.useAccount(null);
        return;
      }
      phoneAuth = session.auth?.phone === true;
      syncAuthPhoneControls();
      if (session.me && !me) {
        me = session.me;
        inside = true;
        OngGame.useAccount(me);
        OngGame.applyGiftFeed(me.giftsReceived);
        syncLevel();
        if (OngGame.hasEnteredLobby?.() || dialog.open || friendsDialog.open) void refresh(true);
      } else if (!me) {
        OngGame.useAccount(null);
      }
    } catch {
      if (!me) OngGame.useAccount(null);
    }
  }

  $('guide-continue').onclick = () => {
    guide.close();
  };
  $('mode-form').onsubmit = event => {
    event.preventDefault();
    const chosen = $('practice-mode').value;
    if (!Object.hasOwn(modes, chosen)) return;
    forms.room.elements.mode.value = chosen;
    syncRoomModeChips();
    OngGame.syncModeCards?.();
    OngGame.prepareGraphics();
    if (arena) arena.hidden = arena.inert = false;
    if (top) top.inert = false;
    modeDialog.close();
    OngGame.endOnline();
    $('start')?.focus({ preventScroll: true });
  };
  $('change-mode').onclick = () => chooseMode();
  $('splash-login')?.addEventListener('click', () => {
    if (me) {
      OngGame.enterLobby?.(true);
      return;
    }
    openLoginDialog('登录后可云端同步猪猪造型、好友与全服排行 ✨');
  });
  $('lobby-account-pill')?.addEventListener('click', () => {
    if (!me) {
      openLoginDialog('登录联机账号，随时保存猪猪衣柜与大赛战绩 ✨');
    } else {
      $('my-pig')?.click();
    }
  });
  void hydrateInitialSession();

  const rankFilters = $('rank-filters');
  for (const [mode, label] of [['all', '总榜'], ...Object.entries(modes).map(([key, value]) => [key, value.label])]) {
    const button = document.createElement('button');
    button.className = 'icon-button';
    button.type = 'button';
    button.textContent = label;
    button.dataset.mode = mode;
    button.setAttribute('aria-pressed', String(mode === rankMode));
    button.onclick = () => {
      rankMode = mode;
      rankPage = 1;
      for (const item of rankFilters.children) item.setAttribute('aria-pressed', String(item === button));
      $('ranks').replaceChildren();
      loadRanks(1);
    };
    rankFilters.append(button);
  }

  async function loadRanks(page) {
    const current = ++rankLoad;
    const prev = $('rank-prev'), next = $('rank-next');
    const note = $('rank-status');
    const ranks = $('ranks');
    prev.disabled = next.disabled = true;
    note.textContent = '正在读取排行榜…';
    try {
      const result = await request('leaderboard?page=' + page + '&mode=' + encodeURIComponent(rankMode));
      if (current !== rankLoad || !rankDialog.open) return;
      rankPage = result.page;
      $('rank-page').textContent = '第 ' + rankPage + ' 页';
      ranks.replaceChildren(...result.players.map(player => {
        const item = document.createElement('li');
        if (player.self) item.className = 'is-player';
        const name = document.createElement('span');
        const position = document.createElement('span');
        position.className = 'rank-n';
        position.textContent = String(player.rank).padStart(2, '0');
        name.append(position, player.name + (player.self ? ' · 你' : ''));
        const score = document.createElement('b');
        score.textContent = player.rings;
        item.append(name, score);
        return item;
      }));
      note.textContent = result.players.length ? '' : '这一页暂时没有玩家。';
      prev.disabled = rankPage <= 1;
      next.disabled = !result.hasNext;
    } catch (error) {
      if (current !== rankLoad || !rankDialog.open) return;
      if (error.status === 401) {
        rankDialog.close();
        requireLogin('登录已过期，请重新登录。');
        return;
      }
      note.textContent = error.message;
      prev.disabled = rankPage <= 1;
      next.disabled = page !== rankPage + 1;
    }
  }
  window.addEventListener('ong-rank-open', () => {
    $('ranks').replaceChildren();
    $('rank-page').textContent = '';
    rankPage = 1;
    loadRanks(1);
  });
  $('rank-prev').onclick = () => loadRanks(rankPage - 1);
  $('rank-next').onclick = () => loadRanks(rankPage + 1);

  function row(text, action, label) {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = text;
    item.append(name);
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'icon-button';
      button.textContent = label;
      button.onclick = () => actionWith(button, action);
      item.append(button);
    }
    return item;
  }

  function rows(id, data, empty) {
    $(id).replaceChildren(...(data.length ? data : [row(empty)]));
  }

  async function actionWith(button, action) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      if (friendsDialog.open) $('friends-status').textContent = error.message;
      else status(error.message);
    } finally {
      button.disabled = button.dataset.used === 'yes';
    }
  }

  let roomPaint = '', inviteFromFriends = '', shownRoom;
  let rosterFrame = 0;
  const lobbyKeys = new Map();
  function paintRows(id, items, build, empty) {
    const key = JSON.stringify(items);
    if (lobbyKeys.get(id) === key) return;
    lobbyKeys.set(id, key);
    rows(id, items.map(build), empty);
  }
  function buildRoom(room) {
    shownRoom = room;
    const mode = modes[room.mode];
    const squads = mode.teams && room.mode !== 'duel';
    const isHost = room.host === me.id;
    const waiting = room.status === 'waiting';
    $('room-details').hidden = false;
    $('room-members').textContent = mode.label + ' · ' + room.members.length + '/' + mode.slots + ' 已加入';
    $('copy-room').dataset.room = room.id;
    const key = JSON.stringify([room.status, room.host, me?.id, room.members, room.lineup]);
    if (roomPaint !== key) {
      roomPaint = key;
      cancelAnimationFrame(rosterFrame);
      const previews = [];
      const seats = [...room.lineup];
      if (waiting && seats.length < mode.slots) {
        const targetSlots = room.mode === 'solo' ? Math.min(mode.slots, Math.max(seats.length, 4)) : mode.slots;
        while (seats.length < targetSlots) {
          seats.push({ id: 'open-' + seats.length, name: '', team: seats.length % Math.max(1, mode.teams), bot: true, emptyOnly: true, level: 1 });
        }
      }
      const makeSeatCard = (pig, index, teamIdx) => {
        const isEmpty = waiting && Boolean(pig.bot);
        const pigIsHost = !pig.bot && pig.id === room.host;
        const pigIsSelf = !pig.bot && pig.id === me.id;
        const card = document.createElement('li');
        card.className = 'room-seat team-' + teamIdx +
          (pigIsHost ? ' is-host' : '') +
          (pigIsSelf ? ' is-self' : '') +
          (isEmpty ? ' is-empty' : '') +
          (!waiting && pig.bot ? ' is-bot' : '');
        const label = document.createElement('strong'), detail = document.createElement('small');
        if (isEmpty) {
          const placeholder = document.createElement('div');
          placeholder.className = 'seat-empty-slot';
          placeholder.setAttribute('aria-hidden', 'true');
          placeholder.textContent = '＋';
          label.textContent = '空位待加入';
          detail.textContent = pig.emptyOnly || !pig.name ? '可邀好友入座' : '陪练「' + pig.name + '」补位';
          card.append(placeholder, label, detail);
        } else {
          const canvas = document.createElement('canvas');
          canvas.width = 140;
          canvas.height = 90;
          canvas.setAttribute('aria-label', pig.name + ' 的猪猪');
          previews.push([canvas, { ...pig.shape, color: pig.coat || pig.shape.color }]);
          const level = pigIsSelf ? Math.max(OngGame.localLevel(), pig.level) : pig.level;
          label.textContent = pig.name + (pigIsSelf ? ' · 你' : '');
          detail.textContent = 'Lv. ' + level +
            (pig.bot ? ' · 陪练猪' : pigIsHost ? ' · 房主' : ' · 已就位');
          card.append(canvas, label, detail);
        }
        return card;
      };
      if (mode.teams) {
        const teamCount = mode.teams;
        const perTeam = Math.max(1, Math.floor(mode.slots / teamCount));
        const groups = Array.from({ length: teamCount }, (_, t) => {
          const teamPigs = seats.filter(p => (p.team % teamCount) === t)
            .sort((a, b) => Number(Boolean(a.bot)) - Number(Boolean(b.bot)));
          while (waiting && teamPigs.length < perTeam) {
            teamPigs.push({ id: 'open-' + t + '-' + teamPigs.length, name: '', team: t, bot: true, emptyOnly: true, level: 1 });
          }
          const groupItem = document.createElement('li');
          groupItem.className = 'team-group team-' + (t % 3);
          const banner = document.createElement('div');
          banner.className = 'team-banner';
          const bannerTitle = document.createElement('span');
          bannerTitle.textContent = (room.mode === 'duel' ? (t === 0 ? '🍓 粉方擂主' : '💧 蓝方挑战') : (['🍓 ', '💧 ', '🌿 '][t % 3] + teamNames[t % 3]));
          const bannerCount = document.createElement('span');
          const humansInTeam = teamPigs.filter(p => !p.bot).length;
          bannerCount.textContent = humansInTeam + '/' + perTeam;
          banner.append(bannerTitle, bannerCount);
          const seatList = document.createElement('ul');
          seatList.className = 'team-seats';
          seatList.append(...teamPigs.map((pig, idx) => makeSeatCard(pig, idx, t % 3)));
          groupItem.append(banner, seatList);
          return groupItem;
        });
        $('room-roster').replaceChildren(...groups);
      } else {
        seats.sort((a, b) => Number(Boolean(a.bot)) - Number(Boolean(b.bot)));
        $('room-roster').replaceChildren(...seats.map((pig, index) => makeSeatCard(pig, index, index % 3)));
      }
      const paintPreview = () => {
        if (!dialog.open || roomId !== room.id) { roomPaint = ''; return; }
        const next = previews.shift();
        if (next) OngView.portrait(...next);
        if (previews.length) rosterFrame = requestAnimationFrame(paintPreview);
      };
      if (previews.length) rosterFrame = requestAnimationFrame(paintPreview);
    }
    const friends = (hall?.friends || []).filter(f => f.accepted && !room.members.some(p => p.id === f.id));
    forms.invite.hidden = !isHost || !friends.length || room.members.length >= mode.slots;
    const list = forms.invite.elements.friend;
    const currentFriend = inviteFromFriends || list.value;
    const available = friends.map(f => option(f.id, f.name));
    if ([...list.options].map(o => o.value).join(',') !== available.map(o => o.value).join(',')) {
      list.replaceChildren(...available);
    }
    if (friends.some(f => f.id === currentFriend)) list.value = currentFriend;
    const team = forms.invite.elements.team;
    team.hidden = !squads;
    const desired = squads ? teamNames.slice(0, mode.teams) : [];
    if (team.options.length !== desired.length) team.replaceChildren(...desired.map((name, i) => option(i, name)));
    $('room-start').hidden = !isHost;
    setBtnText($('room-start'), room.status === 'done' ? '再来一把' : '房主开赛');
    $('room-start').disabled = room.members.length < 2;
    if (!isHost) $('room-members').textContent += ' · 等待房主开赛';
  }

  function acceptRoom(room) {
    if (room.id !== roomId || !dialog.open) return;
    if (room.status === 'rematch') { void enter(room.nextId); return; }
    if (room.status === 'done') { buildRoom(room); return; }
    if (room.status === 'active' || room.status === 'done') {
      beginMatch(room.id, room.launch);
      return;
    }
    if (room.lineup) {
      roomVersion = room.version || '';
      buildRoom(room);
    }
  }

  async function enter(id, summary) {
    stopFriendRoundWatch();
    if (id !== roomId && !summary?.lineup) $('room-details').hidden = true;
    roomId = id;
    roomVersion = '';
    roomFailures = 0;
    nextRoomCheck = 0;
    acceptRoom(summary?.lineup ? summary : await request('rooms/' + id));
  }

  async function watchRoom() {
    if (!dialog.open || !roomId || roomPolling || match || document.hidden || performance.now() < nextRoomCheck) return;
    roomPolling = true;
    try {
      const room = await request('rooms/' + roomId + (roomVersion ? '?version=' + roomVersion : ''));
      roomFailures = 0;
      nextRoomCheck = 0;
      acceptRoom(room);
    } catch (error) {
      if (error.status === 401) requireLogin('登录已过期，请重新登录。');
      else {
        roomFailures = Math.min(6, roomFailures + 1);
        nextRoomCheck = performance.now() + backoffDelay(1400, roomFailures, 8000);
        status(error.message);
      }
    } finally {
      roomPolling = false;
    }
  }

  function paintLobby() {
    forms.auth.hidden = phoneForm.hidden = $('sms-login').hidden = true;
    $('online-lobby').hidden = false;
    $('phone-bind').hidden = !phoneAuth || me.phoneBound;
    $('online-me').textContent = me.name + ' · 联机饲料 ' + me.feed + ' 袋 · Ong 出 ' + me.rings + ' 只';
    syncRoomModeChips();
    paintInvites('room-join-invites');
    paintRows('online-rooms', hall.rooms, room => row(
      room.name + ' · ' + modes[room.mode].label + (room.status === 'active' ? ' · 进行中' : ''),
      () => enter(room.id), '进入'), '暂无在线房间');
  }

  async function joinRoom(id) {
    const room = await request('rooms/' + id + '/join', { summary: true });
    if (friendsDialog.open) friendsDialog.close();
    showRooms();
    await enter(id, room);
  }
  function paintInvites(id) {
    paintRows(id, hall.invites, invite => row(invite.name + ' · ' + modes[invite.mode].label,
      () => joinRoom(invite.id), '加入'), '暂无邀请');
  }
  function paintFriends() {
    syncFriendsBadge(hall);
    rows('online-friends', hall.friends.filter(friend => !friend.accepted).map(friend => {
      if (!friend.incoming) return row(friend.name + ' · 等待同意');
      return row(friend.name, async () => {
        await request('friends/accept', { id: friend.id });
        await Promise.all([refresh(), loadFriends(true)]);
      }, '接受');
    }), '暂无好友申请');
    paintInvites('online-invites');
  }
  $('join-room-form').onsubmit = event => {
    event.preventDefault();
    const code = $('room-code').value.trim().toLowerCase();
    actionWith(event.submitter, () => joinRoom(code));
  };
  $('copy-room').onclick = async () => {
    const code = $('copy-room').dataset.room;
    $('room-code').value = code;
    try {
      await navigator.clipboard.writeText(code);
      status('房间号已复制。');
    } catch {
      $('room-code').select();
      status('已选中房间号，可手动复制。');
    }
  };

  function announceLobby(data) {
    syncFriendsBadge(data);
    if (noticeAccount !== data.me.id) {
      noticeAccount = data.me.id;
      seenNotices.clear();
      notice.hidden = true;
    }
    const incoming = [
      ...data.friends.filter(friend => friend.incoming && !friend.accepted)
        .map(friend => ['friend:' + friend.id, friend.name + ' 发来好友申请']),
      ...data.invites.map(invite => ['room:' + invite.id, invite.name + ' 邀请你一起上擂台'])
    ];
    const current = new Set(incoming.map(([id]) => id));
    const fresh = incoming.filter(([id]) => !seenNotices.has(id));
    for (const id of seenNotices) if (!current.has(id)) seenNotices.delete(id);
    for (const [id] of fresh) seenNotices.add(id);
    if (!fresh.length) return;
    $('friend-notice-text').textContent = fresh.length === 1 ? fresh[0][1] : '你有 ' + fresh.length + ' 条新好友申请或对局邀请';
    notice.hidden = dialog.open || friendsDialog.open;
  }

  async function refresh(manual = false) {
    if (!me || !inside || match || finding || document.hidden) return;
    const lobbyOpen = dialog.open || friendsDialog.open;
    if (!manual && !lobbyOpen && !OngGame.hasEnteredLobby?.()) return;
    if (dialog.open && roomId) void watchRoom();
    if (refreshPending) return;
    if (!manual && ((!lobbyOpen || roomId && dialog.open) || lobbyFailures > 0) && performance.now() < nextNoticeCheck) return;
    nextNoticeCheck = performance.now() + withJitter(7500);
    refreshPending = true;
    const account = me.id;
    try {
      const data = await request('lobby', undefined, { etag: lobbyEtag });
      if (me?.id !== account || match || finding) return;
      lobbyFailures = 0;
      if (data.notModified) {
        if (data._etag) lobbyEtag = data._etag;
        return;
      }
      if (data._etag) lobbyEtag = data._etag;
      announceLobby(data);
      hall = data;
      OngGame.applyGiftFeed(data.me.giftsReceived);
      if (friendsDialog.open) paintFriends();
      if (!dialog.open || match) return;
      me = hall.me;
      paintLobby();
      if (shownRoom?.id === roomId) buildRoom(shownRoom);
    } catch (error) {
      if (error.status === 401) {
        requireLogin('登录已过期，请重新登录。');
      } else {
        lobbyFailures = Math.min(6, lobbyFailures + 1);
        nextNoticeCheck = performance.now() + backoffDelay(2000, lobbyFailures, 8000);
        status(error.message);
      }
    } finally {
      refreshPending = false;
    }
  }

  function beginMatch(id, launch) {
    if (match) return;
    stopFriendRoundWatch();
    const previous = detached.get(id);
    const launchTicket = typeof launch === 'object' && launch ? launch.ticket : null;
    const streamUrl = typeof launch === 'object' && launch ? launch.streamUrl : null;
    match = previous || {
      id, account: me, failures: 0, edges: {}, edgeSeq: { fart: 0, boost: 0 },
      first: true, launch, ticket: launchTicket || null, streamUrl: streamUrl || null,
      inputSeq: 0, lastServerTick: 0, lastEcho: 0, lastLatency: 60, hasLatency: false,
      fighterMeta: new Map()
    };
    detached.delete(id);
    if (dialog.open) dialog.close();
    OngGame.onlineConnecting();
    if (!previous) {
      if ((match.ticket || match.streamUrl) && typeof WebSocket === 'function') startStream(match);
      else pollMatch(match);
    }
  }

  function playing(active) {
    return active === match || detached.get(active.id) === active;
  }

  function startFriendRoundWatch(id) {
    stopFriendRoundWatch();
    const token = friendRoundToken;
    friendRoundTimer = setTimeout(() => void awaitFriendRound(id, token), withJitter(1600));
  }

  async function awaitFriendRound(id, token) {
    if (token !== friendRoundToken || !inside || match || roomId !== id) return;
    if (document.hidden) {
      friendRoundPaused = true;
      friendRoundTimer = null;
      return;
    }
    friendRoundPaused = false;
    if (dialog.open) {
      // watchRoom() already polls this room while the dialog is open.
      friendRoundTimer = setTimeout(() => void awaitFriendRound(id, token), withJitter(2000));
      return;
    }
    try {
      const room = await request('rooms/' + id + (roomVersion ? '?version=' + roomVersion : ''));
      if (token !== friendRoundToken || match || roomId !== id) return;
      friendRoundFailures = 0;
      if (room.version) roomVersion = room.version;
      if (room.status === 'rematch') {
        roomId = room.nextId;
        roomVersion = '';
        id = room.nextId;
      } else if (room.status === 'active') {
        stopFriendRoundWatch();
        beginMatch(id, room.launch);
        return;
      }
      friendRoundTimer = setTimeout(() => void awaitFriendRound(id, token), withJitter(1600));
    } catch (error) {
      if (token !== friendRoundToken || match || roomId !== id) return;
      if (error.status === 401) { requireLogin('登录已过期，请重新登录。'); return; }
      friendRoundFailures = Math.min(6, friendRoundFailures + 1);
      friendRoundTimer = setTimeout(() => void awaitFriendRound(id, token), backoffDelay(1600, friendRoundFailures, 8000));
    }
  }

  function applySnapshot(active, data, fallbackLatency) {
    if (!playing(active)) return true;
    if (Number.isFinite(data.serverTick) && data.serverTick > 0) {
      if (active.lastServerTick && data.serverTick < active.lastServerTick) return false;
      active.lastServerTick = data.serverTick;
    }
    active.failures = 0;
    active.first = false;
    active.launch = null;
    active.kind = data.kind || active.kind;
    if (data.ticket) active.ticket = data.ticket;
    if (data.streamUrl) active.streamUrl = data.streamUrl;
    const ackSeq = Number.isFinite(data.ackSeq) ? data.ackSeq : 0;
    if (ackSeq > 0) {
      if (active.edges?.fart && ackSeq >= (active.edgeSeq?.fart || 0)) active.edges.fart = false;
      if (active.edges?.boost && ackSeq >= (active.edgeSeq?.boost || 0)) active.edges.boost = false;
    } else if (Number.isFinite(fallbackLatency)) {
      active.edges = {};
    }
    const rawPong = Number.isFinite(data.pongAt) && data.pongAt > 0
      ? data.pongAt
      : (Number.isFinite(data.echo) && data.echo > 0 && data.echo !== active.lastEcho ? data.echo : 0);
    if (rawPong > 0) {
      active.lastEcho = rawPong;
      const measured = Math.max(0, Math.min(1200, performance.now() - rawPong));
      active.lastLatency = active.hasLatency ? active.lastLatency * .75 + measured * .25 : measured;
      active.hasLatency = true;
    } else if (!active.hasLatency && Number.isFinite(fallbackLatency)) {
      active.lastLatency = Math.max(0, Math.min(1200, fallbackLatency));
    }
    const latency = active.lastLatency ?? 60;
    if (data.game.arena) active.arena = data.game.arena;
    else if (active.arena) data.game.arena = active.arena;
    if (data.game.modeKey) active.modeKey = data.game.modeKey;
    else if (active.modeKey) data.game.modeKey = active.modeKey;
    if (data.game.duration !== undefined) active.duration = data.game.duration;
    else if (active.duration !== undefined) data.game.duration = active.duration;
    if (data.game.keepCoat !== undefined) active.keepCoat = data.game.keepCoat;
    else if (active.keepCoat !== undefined) data.game.keepCoat = active.keepCoat;
    active.fighterMeta ||= new Map();
    active.shapes ||= new Map();
    for (const fighter of data.game.fighters) {
      let meta = active.fighterMeta.get(fighter.id);
      if (!meta) {
        meta = {};
        active.fighterMeta.set(fighter.id, meta);
      }
      for (const field of ['name', 'shape', 'team', 'color', 'coat', 'mark', 'bot', 'maxStamina', 'mass', 'rearRadius']) {
        if (fighter[field] !== undefined) meta[field] = fighter[field];
        else if (meta[field] !== undefined) fighter[field] = meta[field];
      }
      if (fighter.shape) active.shapes.set(fighter.id, fighter.shape);
      else if (active.shapes.has(fighter.id)) fighter.shape = active.shapes.get(fighter.id);
    }
    if (active === match) OngGame.onlineUpdate(data.game, active.account, data.reward, active.kind, latency, active.id, ackSeq);
    if (!data.game.result) return false;
    if (active === match) { match = null; if (active.kind !== 'friends') roomId = null; }
    if (active.kind === 'friends' && roomId === active.id) startFriendRoundWatch(active.id);
    detached.delete(active.id);
    return true;
  }

  function startStream(active) {
    active.triedStream = true;
    active.retryStreamAt = Infinity;
    const retry = () => {
      active.streamFailures = Math.min(4, (active.streamFailures || 0) + 1);
      active.retryStreamAt = performance.now() + withJitter(Math.min(9600, 1200 * 2 ** (active.streamFailures - 1)));
      active.ticket = null;
      active.streamUrl = null;
      pollMatch(active);
    };
    const url = new URL(active.streamUrl || ('/api/rooms/' + active.id + '/stream'), location.href);
    url.protocol = url.protocol === 'https:' || (url.protocol !== 'ws:' && url.protocol !== 'wss:' && location.protocol === 'https:') ? 'wss:' : 'ws:';
    if (active.ticket && !url.searchParams.has('ticket')) url.searchParams.set('ticket', active.ticket);
    url.searchParams.set('format', 'motion');
    let socket;
    try { socket = new WebSocket(url); }
    catch { retry(); return; }
    const timeout = setTimeout(() => socket.close(), 3500);
    let interval, lastMove = 0, lastPacket = performance.now(), openedAt = 0, previousInput = null, carriedSent = false;
    function send(force = false) {
      if (!playing(active) || performance.now() - lastPacket > 5000) { socket.close(); return; }
      const now = performance.now();
      if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 8192) return;
      const peek = active === match ? OngGame.peekInput() : { x: 0, y: 0, spin: false, fart: false, boost: false };
      const carriedFart = !carriedSent && Boolean(active.edges?.fart);
      const carriedBoost = !carriedSent && Boolean(active.edges?.boost);
      const hasEdge = Boolean(peek.fart || peek.boost || carriedFart || carriedBoost);
      const prevMag = previousInput ? Math.hypot(previousInput.x, previousInput.y) : 0;
      const currMag = Math.hypot(peek.x, peek.y);
      const keyRelease = prevMag > .04 && currMag <= .04;
      const keyPress = prevMag <= .04 && currMag > .04;
      const dirDelta = previousInput ? Math.hypot(peek.x - previousInput.x, peek.y - previousInput.y) : 99;
      const urgent = force || hasEdge || keyRelease || keyPress || dirDelta > .35;
      if (!urgent) {
        const sameDirection = previousInput && Math.abs(previousInput.x - peek.x) < .025 &&
          Math.abs(previousInput.y - peek.y) < .025 && (prevMag > .04) === (currMag > .04);
        if (sameDirection && now - lastMove < 90) return;
        if (now - lastMove < 33) return;
      }
      const seq = ++active.inputSeq;
      const input = active === match ? OngGame.consumeInput(seq, now) : { x: 0, y: 0, spin: false, fart: false, boost: false };
      const freshFart = Boolean(input.fart);
      const freshBoost = Boolean(input.boost);
      if (carriedFart) input.fart = true;
      if (carriedBoost) input.boost = true;
      carriedSent = true;
      active.edgeSeq ||= { fart: 0, boost: 0 };
      if (freshFart || carriedFart) { active.edges.fart = true; active.edgeSeq.fart = seq; }
      if (freshBoost || carriedBoost) { active.edges.boost = true; active.edgeSeq.boost = seq; }
      lastMove = now;
      previousInput = { x: input.x, y: input.y };
      socket.send(JSON.stringify({ ...input, seq, sentAt: now }));
    }
    active.sendMovement = () => send(false);
    socket.onopen = () => {
      clearTimeout(timeout);
      lastPacket = openedAt = performance.now();
      send(true);
      interval = setInterval(() => send(false), 33);
    };
    socket.onmessage = event => {
      lastPacket = performance.now();
      if (openedAt && lastPacket - openedAt > 650) active.streamFailures = 0;
      const data = JSON.parse(event.data);
      if (applySnapshot(active, data, null)) socket.close();
    };
    socket.onclose = () => {
      clearTimeout(timeout);
      clearInterval(interval);
      active.sendMovement = null;
      if (playing(active)) retry();
    };
  }

  async function pollMatch(active) {
    if (!playing(active) || active.pollInFlight) return;
    clearTimeout(active.pollTimer);
    active.pollTimer = null;
    active.pollInFlight = true;
    const sentAt = performance.now();
    const isBootstrap = active.first || active !== match;
    const seq = isBootstrap ? 0 : ++active.inputSeq;
    const input = isBootstrap ? {} : OngGame.consumeInput(seq, sentAt);
    input.compact = !!active.shapes?.size;
    input.ticket = active.ticket;
    if (seq > 0) input.seq = seq;
    input.sentAt = sentAt;
    if (active.launch) input.launch = active.launch;
    const freshFart = Boolean(input.fart);
    const freshBoost = Boolean(input.boost);
    const carriedFart = Boolean(active.edges?.fart);
    const carriedBoost = Boolean(active.edges?.boost);
    if (carriedFart) input.fart = true;
    if (carriedBoost) input.boost = true;
    active.edgeSeq ||= { fart: 0, boost: 0 };
    if ((freshFart || carriedFart) && seq > 0) { active.edges.fart = true; active.edgeSeq.fart = seq; }
    if ((freshBoost || carriedBoost) && seq > 0) { active.edges.boost = true; active.edgeSeq.boost = seq; }
    try {
      const data = await request('rooms/' + active.id + '/input', input);
      active.launch = null;
      if (applySnapshot(active, data, performance.now() - sentAt)) {
        active.pollInFlight = false;
        active.sendMovement = null;
        return;
      }
      if ((active.ticket || active.streamUrl) && (!active.triedStream || performance.now() >= active.retryStreamAt) && typeof WebSocket === 'function') {
        active.pollInFlight = false;
        active.sendMovement = null;
        startStream(active);
        return;
      }
    } catch (error) {
      active.edges = { fart: Boolean(input.fart), boost: Boolean(input.boost) };
      if ([401, 403, 404].includes(error.status) || ++active.failures >= 8) {
        active.pollInFlight = false;
        active.sendMovement = null;
        if (active === match) {
          match = null;
          roomId = [401, 403, 404].includes(error.status) ? null : active.id;
          OngGame.endOnline();
          OngGame.notify('联机已断开，可返回大厅尝试重连。');
        }
        detached.delete(active.id);
        return;
      }
    }
    active.pollInFlight = false;
    active.sendMovement = () => {
      if (!playing(active) || active.pollInFlight) return;
      const peek = active === match ? OngGame.peekInput() : null;
      if (peek && (peek.fart || peek.boost)) {
        clearTimeout(active.pollTimer);
        active.pollTimer = null;
        void pollMatch(active);
      }
    };
    const cadence = active === match ? 110 : 350;
    const wait = active.failures
      ? backoffDelay(250, active.failures - 1, 8000)
      : Math.max(16, withJitter(cadence) - (performance.now() - sentAt));
    active.pollTimer = setTimeout(() => void pollMatch(active), wait);
  }
  window.addEventListener('ong-leave-spectate', () => {
    if (!match) return;
    const left = match;
    left.edges = {};
    if (left.kind === 'friends') detached.set(left.id, left);
    else request('rooms/' + left.id + '/leave', {})
      .catch(error => OngGame.notify(error.message));
    match = null;
    roomId = null;
  });

  function showRooms() {
    $('online-title').textContent = '联机 ONG';
    if ($('online-close')) $('online-close').hidden = false;
    forms.auth.hidden = phoneForm.hidden = $('sms-login').hidden = true;
    $('online-lobby').hidden = false;
    syncRoomModeChips();
    if (!dialog.open) dialog.showModal();
    if (hall) paintLobby();
  }
  function openOnlineRooms() {
    if (finding) cancelQueue.click();
    OngAudio.unlock();
    OngGame.endOnline();
    showRooms();
    status(hall ? '' : '正在读取房间…');
    refresh(true);
  }
  $('online-button').onclick = () => {
    if (!me) {
      openLoginDialog('登录后即可与好友组队联机和冲榜 ✨', openOnlineRooms);
      return;
    }
    openOnlineRooms();
  };
  forms.auth.onsubmit = e => {
    e.preventDefault();
    const mode = authMode;
    actionWith($('auth-submit'), async () => {
      const fields = Object.fromEntries(new FormData(forms.auth));
      if (mode === 'register' && !fields.phone) {
        unboundWarning.returnValue = '';
        const accepted = new Promise(resolve => unboundWarning.addEventListener('close',
          () => resolve(unboundWarning.returnValue === 'proceed'), { once: true }));
        unboundWarning.showModal();
        if (!await accepted) return;
        fields.acceptUnbound = true;
      }
      $('auth-toggle').disabled = true;
      $('forgot-password').disabled = true;
      status(mode === 'register' ? '正在注册…' : '正在登录…');
      try {
        const { me: account } = await request(mode, fields);
        me = account;
        if (rememberLogin.checked) {
          try {
            localStorage.setItem(rememberedLogin, fields.username.trim());
            localStorage.removeItem(legacyName);
          } catch { /* Optional. */ }
        }
        forms.auth.elements.password.value = '';
        forms.auth.elements.code.value = '';
        forms.auth.elements.phone.value = '';
        if (!rememberLogin.checked) forms.auth.elements.username.value = '';
        showPassword(false);
        roomId = null;
        enterAccount();
        if (rememberLogin.checked && typeof window.PasswordCredential === 'function' && navigator.credentials?.store) {
          try {
            await navigator.credentials.store(new PasswordCredential({ id: fields.username.trim(), password: fields.password }));
          } catch { /* The browser can decline password saving. */ }
        }
      } finally {
        $('auth-toggle').disabled = false;
        $('forgot-password').disabled = false;
      }
    });
  };
  $('auth-toggle').onclick = () => showLogin(authMode === 'login' ? 'register' : 'login');
  async function logout() {
    const active = match;
    match = null;
    if (active) {
      try { await request('rooms/' + active.id + '/leave', {}); }
      catch (error) {
        if (![401, 403, 404].includes(error.status)) {
          match = active;
          pollMatch(active);
          throw error;
        }
      }
    }
    try {
      await request('logout', {});
    } catch (error) {
      if (error.status !== 401) throw error;
    }
    stopQueueClock();
    stopFriendRoundWatch();
    me = hall = roomId = null;
    lobbyEtag = '';
    lobbyFailures = roomFailures = 0;
    nextRoomCheck = 0;
    inside = false;
    finding = match = null;
    pendingAfterLogin = null;
    detached.clear();
    syncFriendsBadge(null);
    notice.hidden = true;
    if (friendsDialog.open) friendsDialog.close();
    if (queueDialog.open) queueDialog.close();
    if ($('pig-dialog')?.open) $('pig-dialog').close();
    if (dialog.open) dialog.close();
    OngGame.endOnline();
    OngGame.useAccount(null);
    if (!OngGame.hasEnteredLobby?.()) OngGame.enterLobby?.(false);
    OngGame.notify('已切换为游客模式');
  }

  for (const id of ['logout-button']) {
    $(id).onclick = () => actionWith($(id), async () => {
      try { await logout(); }
      catch (error) { if (dialog.open) throw error; OngGame.notify(error.message); }
    });
  }

  const friendMore = $('friends-more');
  let friendCursor = '', friendLoad = 0;
  function setGiftAvailability(available) {
    for (const button of $('friends-cards').querySelectorAll('[data-gift]')) {
      button.disabled = !available;
      button.textContent = available ? '送 1 袋饲料' : '今日已赠送';
      button.dataset.used = available ? '' : 'yes';
    }
  }
  async function loadFriends(reset = false) {
    const status = $('friends-status'), cards = $('friends-cards');
    if (reset === true) {
      friendCursor = '';
      friendMore.hidden = true;
      cards.replaceChildren();
    }
    const version = ++friendLoad;
    friendMore.disabled = true;
    status.textContent = '正在读取好友资料…';
    try {
      const data = await request('friends/profiles?after=' + encodeURIComponent(friendCursor));
      if (!friendsDialog.open || version !== friendLoad) return;
      friendCursor = data.next;
      cards.append(...data.friends.map(friend => {
        const item = document.createElement('li');
        item.className = 'friend-card';
        const preview = document.createElement('canvas');
        preview.width = 190;
        preview.height = 120;
        preview.setAttribute('aria-label', friend.name + ' 保存的猪猪造型');
        const info = document.createElement('div'), name = document.createElement('strong');
        const record = document.createElement('p');
        name.textContent = friend.name;
        info.append(name);
        if (friend.username !== friend.name) {
          const handle = document.createElement('p');
          handle.textContent = '@' + friend.username;
          info.append(handle);
        }
        record.textContent = '联机 ' + friend.games + ' 场 · 获胜 ' + friend.wins + ' 场 · 出圈 ' + friend.rings + ' 只';
        const invite = document.createElement('button');
        invite.type = 'button';
        invite.className = 'icon-button';
        invite.textContent = '邀请对战';
        invite.onclick = async () => {
          inviteFromFriends = friend.id;
          friendsDialog.close();
          showRooms();
          status('创建房间或进入你主持的房间，再发送邀请。');
          if (roomId) await enter(roomId).catch(error => status(error.message));
          await refresh();
        };
        const actions = document.createElement('div');
        actions.className = 'friend-card-actions';
        const gift = document.createElement('button');
        gift.type = 'button';
        gift.className = 'icon-button';
        gift.dataset.gift = '';
        gift.textContent = '送 1 袋饲料';
        gift.onclick = () => actionWith(gift, async () => {
          try {
            await request('friends/gift', { id: friend.id });
            setGiftAvailability(false);
            status.textContent = '已送给 ' + friend.name + ' 1 袋饲料。';
          } catch (error) {
            if (error.status === 409) setGiftAvailability(false);
            throw error;
          }
        });
        actions.append(invite, gift);
        info.append(record, actions);
        item.append(preview, info);
        OngView.portrait(preview, friend.shape);
        return item;
      }));
      setGiftAvailability(data.giftAvailable);
      const count = cards.childElementCount;
      friendMore.hidden = !friendCursor;
      status.textContent = count ? (friendCursor ? '已显示 ' : '共 ') + count + ' 位好友'
        : '还没有好友，可以在「好友联机」里添加。';
    } catch (error) {
      if (version !== friendLoad) return;
      if (error.status === 401) requireLogin('登录已过期，请重新登录。');
      else status.textContent = error.message;
    } finally { if (version === friendLoad) friendMore.disabled = false; }
  }
  function openFriendsWithTab(tab = 'list') {
    if (!me) {
      openLoginDialog('登录后即可与好友组队联机和冲榜 ✨', () => openFriendsWithTab(tab));
      return;
    }
    $('friends-cards').replaceChildren();
    friendMore.hidden = true;
    friendCursor = '';
    setFriendsTab(tab);
    syncFriendsBadge(hall);
    friendsDialog.showModal();
    if (hall) paintFriends();
    refresh(true);
    loadFriends();
  }
  function openFriendsDialog() {
    openFriendsWithTab('list');
  }
  $('friends-button').onclick = () => {
    openFriendsWithTab('list');
  };
  friendsDialog.addEventListener('close', () => { friendLoad++; });
  friendMore.onclick = () => loadFriends();

  function closeQueue(ticket) {
    if (finding !== ticket) return false;
    finding = null;
    stopQueueClock();
    if (queueDialog.open) queueDialog.close();
    return true;
  }

  async function findMatch(mode, kind, fallback) {
    if (finding || match) return;
    if (!me) {
      if (fallback) fallback();
      else openLoginDialog('登录后即可与好友组队联机和冲榜 ✨');
      return;
    }
    const ticket = { sending: false, timer: null, stopping: false, startedAt: performance.now() };
    finding = ticket;
    cancelQueue.disabled = false;
    queueNote.textContent = modes[mode].label + ' · 正在寻找对手…';
    startQueueClock(ticket.startedAt);
    if (!queueDialog.open) queueDialog.show();
    OngAudio.unlock();
    async function poll() {
      if (finding !== ticket || ticket.stopping) return;
      if (document.hidden) {
        ticket.pausedHidden = true;
        return;
      }
      ticket.pausedHidden = false;
      ticket.sending = true;
      try {
        const result = await request('matchmaking', { mode, kind, poll: ticket.started });
        ticket.started = true;
        if (finding !== ticket) return;
        if (result.id) {
          closeQueue(ticket);
          beginMatch(result.id, result.launch);
        } else if (result.fallback && !ticket.stopping) {
          closeQueue(ticket);
          if (fallback) fallback();
          else OngGame.notify("大赛需要连接服务器，请重新匹配。");
        } else if (!ticket.stopping) {
          queueNote.textContent = modes[mode].label + ' · 已找到 ' + (result.found || 1) + ' / ' + modes[mode].slots + ' 位玩家';
          ticket.timer = setTimeout(poll, withJitter(kind === 'practice' ? 550 : 1050));
        }
      } catch (error) {
        if (!closeQueue(ticket)) return;
        if (error.status === 401) requireLogin('登录已过期，请重新登录。');
        else OngGame.notify(error.message);
      } finally { ticket.sending = false; }
    }
    ticket.poll = poll;
    await poll();
  }

  cancelQueue.onclick = async () => {
    const ticket = finding;
    if (!ticket || ticket.stopping) return;
    ticket.stopping = cancelQueue.disabled = true;
    clearTimeout(ticket.timer);
    queueNote.textContent = '正在取消匹配…';
    while (ticket.sending && finding === ticket) await new Promise(resolve => setTimeout(resolve, 50));
    if (finding !== ticket) return;
    try {
      const result = await request('matchmaking/cancel', {});
      if (closeQueue(ticket) && result.id) beginMatch(result.id, result.launch);
    } catch (error) {
      if (error.status === 401) return requireLogin('登录已过期，请重新登录。');
      ticket.stopping = cancelQueue.disabled = false;
      queueNote.textContent = error.message;
      ticket.timer = setTimeout(ticket.poll, 1200);
    }
  };
  queueDialog.addEventListener('close', () => {
    stopQueueClock();
  });
  queueDialog.addEventListener('cancel', event => {
    event.preventDefault();
    cancelQueue.click();
  });
  window.addEventListener('keydown', event => {
    if (event.code === 'Escape' && finding && queueDialog?.open &&
        !document.querySelector('dialog[open]:not(#matchmaking-dialog)')) {
      event.preventDefault();
      cancelQueue.click();
    }
  });

  forms.friend.onsubmit = e => {
    e.preventDefault();
    actionWith(e.submitter, async () => {
      await request('friends', { username: forms.friend.elements.username.value });
      forms.friend.reset();
      $('friends-status').textContent = '好友申请已发送。';
      await refresh();
    });
  };
  forms.room.onsubmit = e => {
    e.preventDefault();
    actionWith(e.submitter, async () => {
      const room = await request('rooms', { mode: forms.room.elements.mode.value, summary: true });
      status('房间已创建。选择一位好友发送邀请。');
      await enter(room.id, room);
    });
  };
  forms.invite.onsubmit = e => {
    e.preventDefault();
    actionWith(e.submitter, async () => {
      await request('rooms/' + roomId + '/invite', { friend: forms.invite.elements.friend.value,
        team: Number(forms.invite.elements.team.value) });
      inviteFromFriends = '';
      status('邀请已发送。');
    });
  };
  $('room-start').onclick = () => actionWith($('room-start'), async () => {
    let id = roomId;
    if (shownRoom?.status === 'done') {
      const next = await request('rooms/' + id + '/rematch', {});
      id = next.id;
      await enter(id);
    }
    const { launch } = await request('rooms/' + id + '/start', {});
    beginMatch(id, launch);
  });
  window.addEventListener('ong-friend-rematch', () => {
    showRooms();
    if (roomId) actionWith($('start'), async () => {
      await enter(roomId);
      if (shownRoom?.status === 'done' && shownRoom.host === me.id) $('room-start').click();
    });
  });
  function syncLevel() {
    const level = OngGame.localLevel();
    if (!me || level <= (me.level || 1)) return;
    const id = me.id;
    request('profile/level', { level }).then(result => {
      if (me?.id === id) me.level = result.level;
    }).catch(error => OngGame.notify(error.message));
  }
  globalThis.OngOnline = {
    isLoggedIn: () => Boolean(me),
    promptLogin: (message, afterLogin) => openLoginDialog(message, afterLogin, 'login'),
    syncLevel,
    async pauseCup(paused) {
      if (!match || match.kind !== 'cup') return;
      await request('rooms/' + match.id + '/pause', { paused });
    },
    async leaveCup() {
      if (!match || match.kind !== 'cup') return;
      await request('rooms/' + match.id + '/leave', {});
    },
    findMatch,
    sendMovement: () => match?.sendMovement?.(),
    async saveShape(shape) {
      if (!me) return shape;
      const result = await request('shape', { shape });
      if (me) me.shape = result.shape;
      return result.shape;
    }
  };
  window.addEventListener('ong-lobby-enter', () => {
    if (me && inside && !match && !finding) void refresh(true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (finding && !finding.stopping && !finding.sending && finding.pausedHidden) {
      clearTimeout(finding.timer);
      void finding.poll();
    }
    if (friendRoundPaused && !match && roomId) {
      friendRoundPaused = false;
      const token = friendRoundToken;
      void awaitFriendRound(roomId, token);
    }
    if (me && inside && !match && !finding) void refresh(false);
  });
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    const base = lobbyFailures ? Math.min(8000, 1400 * 2 ** Math.min(6, lobbyFailures)) : 1400;
    refreshTimer = setTimeout(() => {
      void refresh(false).finally(() => scheduleRefresh());
    }, withJitter(base));
  }
  scheduleRefresh();
})();
