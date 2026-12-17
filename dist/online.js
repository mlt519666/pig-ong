(() => {
  const cfg = globalThis.ONG_CONFIG || {};
  const apiBase = typeof cfg.apiBase === 'string' && cfg.apiBase ? cfg.apiBase.replace(/\/+$/, '') : '';
  const bearerAuth = cfg.authMode === 'bearer';
  const authClient = typeof cfg.authClient === 'string' ? cfg.authClient : '';
  const allowFileProtocol = cfg.allowFileProtocol === true || !!apiBase;
  let bearerToken = '';
  const $ = id => document.getElementById(id);
  const modes = OngEngine.MODES;
  const teamNames = ['第一队', '第二队', '第三队'];
  const dialog = $('online-dialog');
  const forms = Object.fromEntries(['auth', 'friend', 'room', 'invite'].map(name => [name, $(name + '-form')]));
  let me = null, hall = null, roomId = null, match = null, refreshPending = false;
  let safeRoomRetries = false, cloudEconomy = false, roomAdmin = false;
  let roomVersion = '', roomPolling = false;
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
  const binding = $('signup-binding');
  let phoneAuth = false, phoneMode = 'login';
  const legacyName = 'pig-ong-remembered-name';
  const rememberedLogin = 'pig-ong-remembered-login';
  const rememberLogin = $('remember-login');
  const standalone = $('online-top-link');
  if (location.protocol !== 'file:') standalone.href = new URL('/', location.href).href;
  const privacyConsentRow = $('privacy-consent-row');
  if (privacyConsentRow && typeof cfg.privacyPolicyUrl === 'string' && cfg.privacyPolicyUrl) {
    const link = $('privacy-policy-link');
    if (link) link.href = cfg.privacyPolicyUrl;
    const checkbox = privacyConsentRow.querySelector('input[type="checkbox"]');
    if (checkbox) checkbox.required = true;
    privacyConsentRow.hidden = false;
  }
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

  async function request(path, body) {
    if (location.protocol === 'file:' && !allowFileProtocol) {
      $('online-top-link').hidden = false;
      throw new Error('已打开本机文件，请从在线试玩页进入联机。');
    }
    if (body && authClient && /^(?:auth\/)?(?:login|register)$/.test(path)) body = { ...body, client: authClient };
    if (path === 'rooms' && body) body = { ...body, clientRequestId: body.clientRequestId ||
      Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('') };
    const canRetry = body === undefined || path === 'login' || path === 'shape' || path === 'rooms' && safeRoomRetries ||
      /^rooms\/[a-f0-9]{24}\/(join|input|rematch)$/.test(path) ||
      safeRoomRetries && /^rooms\/[a-f0-9]{24}\/start$/.test(path);
    const endpoint = apiBase ? apiBase + '/' + path : '/api/' + path;
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), /\/input$/.test(path) ? 4500 : 15000);
      try {
        const headers = {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(bearerAuth && bearerToken ? { Authorization: 'Bearer ' + bearerToken } : {})
        };
        const res = await fetch(endpoint, {
          ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
          ...(Object.keys(headers).length ? { headers } : {}),
          credentials: bearerAuth ? 'omit' : 'same-origin', cache: 'no-store', signal: controller.signal
        });
        if (!(res.headers.get('content-type') || '').includes('application/json')) {
          $('online-top-link').hidden = false;
          throw Object.assign(new Error('联机服务正在恢复连接，请稍后重试。'), { retryable: res.status >= 500 });
        }
        const data = await res.json();
        if (bearerAuth) {
          if (res.ok && data.token) bearerToken = data.token;
          if ((res.ok && path === 'logout') || res.status === 401) bearerToken = '';
        }
        if (path === 'me' && res.ok) {
          safeRoomRetries = data.auth?.roomRetries === true;
          cloudEconomy = data.auth?.cloudEconomy === true;
          roomAdmin = data.auth?.roomAdmin === true;
        }
        if (!res.ok) throw Object.assign(new Error(data.error || '联机请求失败。'), { status: res.status, retryable: res.status >= 500 });
        return data;
      } catch (error) {
        const networkError = error.name === 'AbortError' || error instanceof TypeError;
        if (canRetry && attempt < 1 && (networkError || error.retryable)) {
          clearTimeout(timeout);
          await new Promise(resolve => setTimeout(resolve, 250));
          continue;
        }
        if (networkError) throw new Error('联机服务响应超时，请稍后重试。');
        throw error;
      } finally {
        clearTimeout(timeout);
      }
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
    me = hall = roomId = null;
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
    OngGame.useAccount(me, cloudEconomy);
    if (!cloudEconomy) {
      OngGame.applyGiftFeed(me.giftsReceived);
      syncLevel();
    }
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
    void refresh();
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
        OngGame.useAccount(me, cloudEconomy);
        if (!cloudEconomy) {
          OngGame.applyGiftFeed(me.giftsReceived);
          syncLevel();
        }
        void refresh();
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
      const selfBox = $('rank-self');
      if (selfBox && result.self) {
        selfBox.hidden = false;
        selfBox.textContent = result.self.rank
          ? '你的当前排名：第 ' + result.self.rank + ' 名 · 累计出圈 ' + result.self.rings + ' 只'
          : '你当前暂未上榜 · 累计出圈 0 只';
      }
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
          if (roomAdmin && isHost && waiting && !pig.bot) {
            const actions = document.createElement('div');
            actions.className = 'room-member-actions';
            if (squads) {
              const swap = document.createElement('button');
              swap.type = 'button';
              swap.className = 'icon-button';
              swap.textContent = '换队';
              swap.onclick = () => actionWith(swap, async () => {
                const nextTeam = (pig.team + 1) % mode.teams;
                const updated = await request('rooms/' + room.id + '/team', { accountId: pig.id, team: nextTeam, summary: true });
                acceptRoom(updated);
              });
              actions.append(swap);
            }
            if (!pigIsHost) {
              const kick = document.createElement('button');
              kick.type = 'button';
              kick.className = 'icon-button';
              kick.textContent = '移出';
              kick.onclick = () => actionWith(kick, async () => {
                const updated = await request('rooms/' + room.id + '/kick', { accountId: pig.id, summary: true });
                acceptRoom(updated);
                status('已将 ' + pig.name + ' 移出房间。');
              });
              actions.append(kick);
            }
            if (actions.childElementCount) card.append(actions);
          }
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
    if ($('leave-room')) $('leave-room').hidden = !roomAdmin || room.status !== 'waiting';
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
    if (id !== roomId && !summary?.lineup) $('room-details').hidden = true;
    roomId = id;
    roomVersion = '';
    acceptRoom(summary?.lineup ? summary : await request('rooms/' + id));
  }

  async function watchRoom() {
    if (!dialog.open || !roomId || roomPolling || match) return;
    roomPolling = true;
    try {
      const room = await request('rooms/' + roomId + (roomVersion ? '?version=' + roomVersion : ''));
      acceptRoom(room);
    } catch (error) {
      if (error.status === 401) requireLogin('登录已过期，请重新登录。');
      else status(error.message);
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
  if ($('leave-room')) $('leave-room').onclick = () => actionWith($('leave-room'), async () => {
    if (!roomId) return;
    const leavingId = roomId;
    await request('rooms/' + leavingId + '/leave', {});
    roomId = null;
    roomVersion = '';
    shownRoom = null;
    roomPaint = '';
    $('room-details').hidden = true;
    status('已离开房间。');
    await refresh();
  });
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

  async function refresh() {
    if (!me || !inside || match || document.hidden) return;
    if (dialog.open && roomId) void watchRoom();
    if (refreshPending) return;
    const lobbyOpen = dialog.open || friendsDialog.open;
    if ((!lobbyOpen || roomId && dialog.open) && performance.now() < nextNoticeCheck) return;
    nextNoticeCheck = performance.now() + 7500;
    refreshPending = true;
    const account = me.id;
    try {
      const data = await request('lobby');
      if (me?.id !== account || match) return;
      announceLobby(data);
      hall = data;
      me = data.me;
      OngGame.syncAccount(me, cloudEconomy);
      if (!cloudEconomy) OngGame.applyGiftFeed(me.giftsReceived);
      if (friendsDialog.open) paintFriends();
      if (!dialog.open || match) return;
      paintLobby();
      if (shownRoom?.id === roomId) buildRoom(shownRoom);
    } catch (error) {
      if (error.status === 401) {
        requireLogin('登录已过期，请重新登录。');
      } else status(error.message);
    } finally {
      refreshPending = false;
    }
  }

  function beginMatch(id, launch) {
    if (match) return;
    const previous = detached.get(id);
    match = previous || { id, account: me, failures: 0, edges: {}, first: true, launch };
    detached.delete(id);
    if (dialog.open) dialog.close();
    OngGame.onlineConnecting();
    if (!previous) pollMatch(match);
  }

  function playing(active) {
    return active === match || detached.get(active.id) === active;
  }

  async function awaitFriendRound(id) {
    if (!inside || match || roomId !== id) return;
    try {
      const room = await request('rooms/' + id);
      if (match || roomId !== id) return;
      if (room.status === 'rematch') {
        roomId = room.nextId;
        roomVersion = '';
        id = room.nextId;
      } else if (room.status === 'active') {
        beginMatch(id, room.launch);
        return;
      }
    } catch { /* Retry while this room remains selected. */ }
    setTimeout(() => awaitFriendRound(id), 800);
  }

  function applySnapshot(active, data, latency) {
    if (!playing(active)) return true;
    active.failures = 0;
    active.edges = {};
    active.first = false;
    active.kind = data.kind;
    if (data.ticket) active.ticket = data.ticket;
    if (data.streamGrant) active.streamGrant = data.streamGrant;
    if (data.game.arena) active.arena = data.game.arena;
    else data.game.arena = active.arena;
    active.shapes ||= new Map();
    for (const fighter of data.game.fighters) {
      if (!active.shapes.has(fighter.id) && fighter.shape) active.shapes.set(fighter.id, fighter.shape);
      fighter.shape = active.shapes.get(fighter.id);
    }
    if (active === match) {
      if (!active.resultShown) OngGame.onlineUpdate(data.game, active.account, data.reward, data.kind, latency, active.id, data.settlementPending === true);
      else if (data.game.result && !data.settlementPending) OngGame.onlineSettled(active.id, data.reward);
    }
    if (!data.game.result) return false;
    active.resultShown = true;
    if (data.settlementPending) return false;
    if (me) request('me').then(res => {
      if (res.me && me?.id === res.me.id) {
        me = res.me;
        OngGame.syncAccount(me, cloudEconomy);
        if (!cloudEconomy) OngGame.applyGiftFeed(me.giftsReceived);
      }
    }).catch(() => {});
    if (active === match) { match = null; if (data.kind !== 'friends') roomId = null; }
    if (data.kind === 'friends' && roomId === active.id) {
      if (shownRoom?.id === active.id) shownRoom = { ...shownRoom, status: 'done' };
      setTimeout(() => awaitFriendRound(active.id), 800);
    }
    detached.delete(active.id);
    if (active.rematchRequested && roomId === active.id) queueMicrotask(() => window.dispatchEvent(new Event('ong-friend-rematch')));
    return true;
  }

  function startStream(active) {
    active.triedStream = true;
    active.retryStreamAt = Infinity;
    const retry = () => {
      active.streamFailures = Math.min(4, (active.streamFailures || 0) + 1);
      active.retryStreamAt = performance.now() + 1200 * 2 ** (active.streamFailures - 1);
      active.ticket = null;
      pollMatch(active);
    };
    const url = apiBase
      ? new URL(apiBase + '/rooms/' + active.id + '/stream')
      : new URL('/api/rooms/' + active.id + '/stream', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('ticket', active.ticket);
    if (active.streamGrant) url.searchParams.set('grant', active.streamGrant);
    url.searchParams.set('format', 'motion');
    url.searchParams.set('result', 'async');
    let socket;
    try { socket = new WebSocket(url); }
    catch { retry(); return; }
    const timeout = setTimeout(() => socket.close(), 6500);
    let interval, lastMove = 0, lastPacket = performance.now(), openedAt = 0, previousInput;
    function send() {
      if (!playing(active) || performance.now() - lastPacket > 5000) { socket.close(); return; }
      const now = performance.now();
      if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 8192 || now - lastMove < 24) return;
      const input = active === match ? OngGame.readInput() : { x: 0, y: 0 };
      const sameDirection = previousInput && Math.abs(previousInput.x - input.x) < .025 &&
        Math.abs(previousInput.y - input.y) < .025 &&
        (Math.hypot(previousInput.x, previousInput.y) > .04) === (Math.hypot(input.x, input.y) > .04);
      if (sameDirection && !input.fart && !input.boost && now - lastMove < 112) return;
      lastMove = now;
      previousInput = input;
      socket.send(JSON.stringify({ ...input, sentAt: now }));
    }
    active.sendMovement = send;
    socket.onopen = () => {
      clearTimeout(timeout);
      lastPacket = openedAt = performance.now();
      send();
      interval = setInterval(send, 44);
    };
    socket.onmessage = event => {
      lastPacket = performance.now();
      if (openedAt && lastPacket - openedAt > 650) active.streamFailures = 0;
      const data = JSON.parse(event.data);
      const latency = Number.isFinite(data.echo) ? Math.max(0, performance.now() - data.echo - 30) : 80;
      if (applySnapshot(active, data, latency)) socket.close();
    };
    socket.onclose = () => {
      clearTimeout(timeout);
      clearInterval(interval);
      active.sendMovement = null;
      if (playing(active)) retry();
    };
  }

  async function pollMatch(active) {
    if (!playing(active)) return;
    const sentAt = performance.now();
    const input = active.first || active !== match ? {} : OngGame.readInput();
    input.compact = !!active.shapes;
    input.asyncResult = true;
    input.ticket = active.ticket;
    if (active.launch) input.launch = active.launch;
    input.fart ||= active.edges.fart;
    input.boost ||= active.edges.boost;
    try {
      const data = await request('rooms/' + active.id + '/input', input);
      active.launch = null;
      if (applySnapshot(active, data, performance.now() - sentAt)) return;
      if (active.ticket && (!active.triedStream || performance.now() >= active.retryStreamAt) && typeof WebSocket === 'function') {
        startStream(active);
        return;
      }
    } catch (error) {
      active.edges = { fart: input.fart, boost: input.boost };
      if ([401, 403, 404].includes(error.status) || ++active.failures >= 8) {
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
    const cadence = active === match ? 70 : 250;
    setTimeout(() => pollMatch(active), active.failures ? 200 : Math.max(12, cadence - (performance.now() - sentAt)));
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
    refresh();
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
    me = hall = roomId = null;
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
    refresh();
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
          ticket.timer = setTimeout(poll, kind === 'practice' ? 550 : 1050);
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
    actionWith(e.submitter || e.currentTarget.querySelector('button[type=submit],button:not([type])'), async () => {
      await request('friends', { username: forms.friend.elements.username.value });
      forms.friend.reset();
      $('friends-status').textContent = '好友申请已发送。';
      await refresh();
    });
  };
  forms.room.onsubmit = e => {
    e.preventDefault();
    actionWith(e.submitter || e.currentTarget.querySelector('button[type=submit],button:not([type])'), async () => {
      const room = await request('rooms', { mode: forms.room.elements.mode.value, summary: true });
      status('房间已创建。选择一位好友发送邀请。');
      await enter(room.id, room);
    });
  };
  forms.invite.onsubmit = e => {
    e.preventDefault();
    actionWith(e.submitter || e.currentTarget.querySelector('button[type=submit],button:not([type])'), async () => {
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
      roomId = id;
      roomVersion = '';
      shownRoom = { ...shownRoom, id, status: 'waiting' };
    }
    const { launch } = await request('rooms/' + id + '/start', {});
    beginMatch(id, launch);
  });
  window.addEventListener('ong-friend-rematch', () => {
    if (match?.resultShown && match.kind === 'friends') {
      match.rematchRequested = true;
      OngGame.notify('已准备下一局，保存完成后会自动继续。');
      return;
    }
    showRooms();
    if (shownRoom?.id === roomId && shownRoom.status === 'done' && shownRoom.host === me.id) {
      $('room-start').click();
      return;
    }
    if (roomId) actionWith($('start'), async () => {
      await enter(roomId);
      if (shownRoom?.status === 'done' && shownRoom.host === me.id) $('room-start').click();
    });
  });
  function syncLevel() {
    if (cloudEconomy) return;
    const level = OngGame.localLevel();
    if (!me || level <= (me.level || 1)) return;
    const id = me.id;
    request('profile/level', { level }).then(result => {
      if (me?.id === id) me.level = result.level;
    }).catch(() => {});
  }
  globalThis.OngOnline = {
    isLoggedIn: () => Boolean(me),
    hasCloudEconomy: () => cloudEconomy,
    syncLevel,
    promptLogin: (message, afterLogin) => openLoginDialog(message, afterLogin, 'login'),
    async feedAction(action, payload = {}) {
      const result = await request('feed/' + action, payload);
      if (result.me && me?.id === result.me.id) {
        me = result.me;
        OngGame.syncAccount(me, cloudEconomy);
      }
      return result.me;
    },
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
  setInterval(refresh, 1400);
})();
