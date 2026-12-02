(() => {
  const $ = id => document.getElementById(id);
  const modes = OngEngine.MODES;
  const teamNames = ['粉队', '蓝队', '绿队'];
  const dialog = $('online-dialog');
  const forms = Object.fromEntries(['auth', 'friend', 'room', 'invite'].map(name => [name, $(name + '-form')]));
  let me = null, hall = null, roomId = null, match = null, refreshPending = false;
  let authMode = 'login';
  const detached = new Map();

  function status(text) {
    $('online-status').textContent = text;
  }

  async function request(path, body) {
    if (location.protocol === 'file:') {
      $('online-top-link').hidden = false;
      throw new Error('已打开本机文件，请从在线试玩页进入联机。');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), ['login', 'register'].includes(path) ? 15000 : 7500);
    try {
      const res = await fetch('/api/' + path, {
        ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body) }),
        credentials: 'same-origin', cache: 'no-store', signal: controller.signal
      });
      if (!(res.headers.get('content-type') || '').includes('application/json')) {
        $('online-top-link').hidden = false;
        throw new Error('暂时连不上联机服务，请重试或打开独立试玩页。');
      }
      const data = await res.json();
      if (!res.ok) throw Object.assign(new Error(data.error || '联机请求失败。'), { status: res.status });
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

  function option(value, name) {
    return new Option(name, value);
  }
  for (const [id, mode] of Object.entries(modes)) forms.room.elements.mode.add(option(id, mode.label));

  function showLogin(mode = 'login') {
    authMode = mode;
    $('online-lobby').hidden = true;
    forms.auth.hidden = false;
    const registering = mode === 'register';
    const password = forms.auth.elements.password;
    password.autocomplete = registering ? 'new-password' : 'current-password';
    password.minLength = registering ? 10 : 1;
    $('auth-submit').textContent = registering ? '注册并登录' : '登录';
    $('auth-toggle').textContent = registering ? '已有账号，去登录' : '注册新账号';
    $('auth-hint').textContent = registering ? '用户名 2–20 个字符，密码至少 10 个字符。' : '用已注册的用户名和密码登录。';
    status(registering ? '注册一个联机账号' : '登录联机账号');
  }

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
      status(error.message);
    } finally {
      button.disabled = false;
    }
  }

  function buildRoom(room) {
    const mode = modes[room.mode];
    const squads = mode.teams && room.mode !== 'duel';
    const isHost = room.host === me.id;
    $('room-details').hidden = false;
    $('room-members').textContent = modes[room.mode].label + ' · ' + room.members.length + '/' + mode.slots + ' 真人 · ' +
      room.members.map(p => p.name + (squads ? '（' + teamNames[p.team] + '）' : '')).join('、');
    const friends = hall.friends.filter(f => f.accepted && !room.members.some(p => p.id === f.id));
    forms.invite.hidden = !isHost || !friends.length || room.members.length >= mode.slots;
    const list = forms.invite.elements.friend;
    const currentFriend = list.value;
    const available = friends.map(f => option(f.id, f.name));
    if ([...list.options].map(o => o.value).join(',') !== available.map(o => o.value).join(',')) {
      list.replaceChildren(...available);
      if (friends.some(f => f.id === currentFriend)) list.value = currentFriend;
    }
    const team = forms.invite.elements.team;
    team.hidden = !squads;
    const desired = squads ? teamNames.slice(0, mode.teams) : [];
    if (team.options.length !== desired.length) team.replaceChildren(...desired.map((name, i) => option(i, name)));
    $('room-start').hidden = !isHost;
    $('room-start').disabled = room.members.length < 2;
    if (!isHost) $('room-members').textContent += ' · 等待房主开赛';
  }

  async function enter(id) {
    roomId = id;
    const room = await request('rooms/' + id);
    if (room.status === 'active' || room.status === 'done') {
      beginMatch(id);
      return;
    }
    buildRoom(room);
  }

  function paintLobby() {
    forms.auth.hidden = true;
    $('online-lobby').hidden = false;
    $('online-me').textContent = me.name + ' · 联机饲料 ' + me.feed + ' 袋 · Ong 出 ' + me.rings + ' 只';
    rows('online-friends', hall.friends.map(friend => {
      if (friend.accepted) return row(friend.name);
      if (!friend.incoming) return row(friend.name + ' · 等待同意');
      return row(friend.name, async () => {
        await request('friends/accept', { id: friend.id });
        status('已添加好友。');
        await refresh();
      }, '接受');
    }), '暂无好友');
    rows('online-invites', hall.invites.map(invite => row(invite.name + ' · ' + modes[invite.mode].label, async () => {
      await request('rooms/' + invite.id + '/join', {});
      status('已接受邀请。');
      await enter(invite.id);
      await refresh();
    }, '加入')), '暂无邀请');
    rows('online-rooms', hall.rooms.map(room => row(
      room.name + ' · ' + modes[room.mode].label + (room.status === 'active' ? ' · 进行中' : ''),
      () => enter(room.id), '进入')), '暂无在线房间');
  }

  async function refresh() {
    if (!me || refreshPending || !dialog.open || match) return;
    refreshPending = true;
    try {
      hall = await request('lobby');
      if (!dialog.open || match) return;
      me = hall.me;
      paintLobby();
      if (roomId) await enter(roomId);
    } catch (error) {
      if (error.status === 401) {
        me = null;
        roomId = null;
        showLogin();
      } else status(error.message);
    } finally {
      refreshPending = false;
    }
  }

  function beginMatch(id) {
    if (match) return;
    const previous = detached.get(id);
    match = previous || { id, account: me, failures: 0, edges: {}, first: true };
    detached.delete(id);
    dialog.close();
    OngGame.onlineConnecting();
    if (!previous) pollMatch(match);
  }

  async function pollMatch(active) {
    if (active !== match && detached.get(active.id) !== active) return;
    const input = active.first || active !== match ? {} : OngGame.readInput();
    input.fart ||= active.edges.fart;
    input.boost ||= active.edges.boost;
    try {
      const data = await request('rooms/' + active.id + '/input', input);
      active.failures = 0;
      active.edges = {};
      active.first = false;
      if (active === match) OngGame.onlineUpdate(data.game, active.account, data.reward);
      if (data.game.result) {
        if (active === match) { match = null; roomId = null; }
        detached.delete(active.id);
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
    setTimeout(() => pollMatch(active), active === match ? 115 : 230);
  }
  window.addEventListener('ong-leave-spectate', () => {
    if (!match) return;
    match.edges = {};
    detached.set(match.id, match);
    match = null;
    roomId = null;
  });

  $('online-button').onclick = () => actionWith($('online-button'), async () => {
    OngAudio.unlock();
    OngGame.endOnline();
    $('online-top-link').hidden = true;
    me = null;
    forms.auth.hidden = $('online-lobby').hidden = true;
    status('正在连接联机服务…');
    dialog.showModal();
    const { me: account } = await request('me');
    me = account;
    if (me) {
      status('和好友打一局。空位由陪练猪补齐。');
      await refresh();
    } else showLogin();
  });
  forms.auth.onsubmit = e => {
    e.preventDefault();
    const mode = authMode;
    actionWith($('auth-submit'), async () => {
      const fields = Object.fromEntries(new FormData(forms.auth));
      $('auth-toggle').disabled = true;
      status(mode === 'register' ? '正在注册…' : '正在登录…');
      try {
        await request(mode, fields);
        forms.auth.elements.password.value = '';
        ({ me } = await request('me'));
        if (!me) {
          $('online-top-link').hidden = false;
          if (mode === 'register') showLogin();
          throw new Error('账号操作成功，但浏览器拦住了登录状态。请在独立试玩页重新登录。');
        }
        forms.auth.reset();
        roomId = null;
        status(mode === 'register' ? '已注册并领取你的联机猪猪。' : '已登录。');
        await refresh();
      } finally {
        $('auth-toggle').disabled = false;
      }
    });
  };
  $('auth-toggle').onclick = () => showLogin(authMode === 'login' ? 'register' : 'login');
  $('online-logout').onclick = () => actionWith($('online-logout'), async () => {
    await request('logout', {});
    me = hall = roomId = null;
    detached.clear();
    $('room-details').hidden = true;
    showLogin();
  });
  forms.friend.onsubmit = e => {
    e.preventDefault();
    actionWith(e.submitter, async () => {
      await request('friends', { username: forms.friend.elements.username.value });
      forms.friend.reset();
      status('好友申请已发送。');
      await refresh();
    });
  };
  forms.room.onsubmit = e => {
    e.preventDefault();
    actionWith(e.submitter, async () => {
      const { id } = await request('rooms', { mode: forms.room.elements.mode.value });
      status('房间已创建。选择一位好友发送邀请。');
      await enter(id);
      await refresh();
    });
  };
  forms.invite.onsubmit = e => {
    e.preventDefault();
    actionWith(e.submitter, async () => {
      await request('rooms/' + roomId + '/invite', { friend: forms.invite.elements.friend.value,
        team: Number(forms.invite.elements.team.value) });
      status('邀请已发送。');
    });
  };
  $('room-start').onclick = () => actionWith($('room-start'), async () => {
    const id = roomId;
    await request('rooms/' + id + '/start', {});
    beginMatch(id);
  });
  window.addEventListener('ong-shape-saved', e => {
    if (me) request('shape', { shape: e.detail }).catch(error => OngGame.notify(error.message));
  });
  setInterval(refresh, 1400);
})();
