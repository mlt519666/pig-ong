(() => {
  const $ = id => document.getElementById(id);
  const E = OngEngine;
  const dialog = $('tutorial-dialog'), canvas = $('tutorial-arena'), stick = $('tutorial-joystick');
  const topics = [
    { title: '认识擂台', path: '擂台 → 开打！ / Ong 大赛', scene: 'duel', demo: '看猪猪顶出圈',
      text: '屁股朝对手顶，把对手 Ong 出圈。计时从 00:00 开始，最后留在场上的一方获胜。' },
    { title: '用手指移动', path: '擂台 → 划屏', scene: 'swipe', demo: '演示划屏',
      text: '在演示擂台上按住划动，猪猪会朝手指划动的方向移动。松手后短暂滑行。电脑也可用 WASD 或方向键。' },
    { title: '用摇杆移动', path: '擂台 → 移动摇杆', scene: 'stick', demo: '演示摇杆',
      text: '按住左下角的演示摇杆，拖向要移动的方向。摇杆关闭后，仍可以直接划屏。' },
    { title: '调整操控', path: '对战栏 → 调整操控', scene: 'settings', demo: '演示调整',
      text: '面板在按钮下方。选择移动摇杆、螺旋冲或臭屁键后，可在擂台拖动控件，调整大小和透明度，也可关闭摇杆。' },
    { title: '螺旋冲', path: '擂台 → 螺旋冲 / 空格', scene: 'spin', demo: '试用螺旋冲',
      text: '点一下高速旋转 2.5 秒。转完冷却 6.8 秒，灰雾扫满一圈后本局可再用。演示会运行完整的冷却时间。' },
    { title: '臭屁', path: '擂台 → 臭屁 / F', scene: 'fart', demo: '试放臭屁',
      text: '把屁股对准近处对手。臭屁每局一次，命中后对手眩晕 1 秒。' },
    { title: '体力、重量和大赛', path: '擂台 → Ong 大赛 / 我的猪猪', scene: 'cup', feature: 'my-pig', demo: '看体力恢复',
      text: '停下方向输入可恢复体力；体力耗尽仍能原地转身。大赛每轮消耗当前重量的 0.5%，最低扣到 5.5 kg。' },
    { title: '出圈、狂热和结算', path: '擂台 → 对战栏与结算', scene: 'result', demo: '看胜负演示',
      text: '对手足够多时会显示连击。10 秒内连续击出至少 3 只可进入 3 秒狂热。获胜显示用时，失败显示己方击出数。' },
    { title: '切换规模', path: '对战栏 → 更换规模', scene: 'mode', feature: 'change-mode', demo: '切换示例规模',
      text: '可选 1v1、个人混战、2v2、4v4、2v2v2 和 3v3v3。公开匹配优先找同规模玩家，再由陪练补位。' },
    { title: '捏猪猪', path: '我的猪猪 → 捏猪猪', scene: 'sculpt', feature: 'customize', demo: '演示拉捏',
      text: '拖动屁股轮廓改变形状，也可以从螺旋形开始。确认满意后点「保存造型」。' },
    { title: '换装与皇冠', path: '我的猪猪 → 换装', scene: 'look', feature: 'wardrobe', demo: '试换一套',
      text: '选择衣装和皇冠，用旋转滑块查看各角度。保存后，好友对战会用各自原来的造型、肤色和衣装。' },
    { title: '喂食与升级', path: '我的猪猪 → 喂食 / 升级', scene: 'food', feature: 'feed', demo: '演示喂食',
      text: '领每日饲料、喂食恢复重量，或花 3 袋升级体力和重量。等级显示在「我的猪猪」标题旁。' },
    { title: '好友互动', path: '顶栏 → 好友列表', scene: 'friend', feature: 'friends-button', demo: '演示赠礼',
      text: '按用户名加好友，互加后可看对方造型和战绩、发邀请，或每天免费送 1 袋饲料给一位好友。' },
    { title: '联机 ONG', path: '顶栏 → 联机 ONG', scene: 'room', feature: 'online-button', demo: '演示入队',
      text: '选择规模建房、输入房间号加入或接受好友邀请。房间会显示猪猪的形象、姓名和等级，等房主开打。' },
    { title: '查看分赛制排行榜', path: '顶栏 → 排行榜', scene: 'rank', feature: 'ranking', demo: '演示切换榜单',
      text: '用顶部筛选按钮切换总榜或任一规模。各榜按联机对局击出对手的次数排名。' },
    { title: '音效、全屏和账号', path: '顶栏 → 音效 / 全屏；我的猪猪 → 退出登录', scene: 'finish', demo: '演示视角',
      text: '点音效可开关声音，点全屏可放大擂台。手机建议横放。可在「我的猪猪」退出登录，从「教程说明 → 教程指引」重看。' }
  ];
  const shapes = Object.keys(E.OUTFITS), crowns = Object.keys(E.CROWNS);
  const modes = Object.keys(E.MODES);
  const baseProfile = { name: '你的猪猪', shape: E.DEFAULT_SHAPE, balance: 100, mass: 1, stamina: 1 };
  let chapter = 0, draft, player, opponent, highlight = 0, started = 0, last = 0, frame = 0;
  let visual = 'duel', arenaMode = 0, look = -1, gesture = null, pending = {};
  let activeDemo = false, lastNote = '';
  const keyInput = new Set();

  function note(text) {
    if (lastNote === text) return;
    lastNote = text;
    $('tutorial-stage-note').textContent = text;
  }

  function createDemo() {
    const rect = canvas.getBoundingClientRect();
    const arena = { ...E.nextArena(), widthScale: E.clamp(rect.width / Math.max(1, rect.height), 1, 3.3) };
    const profile = { ...baseProfile, shape: { ...E.DEFAULT_SHAPE } };
    if (visual === 'mode' || visual === 'room' || visual === 'result') {
      const mode = visual === 'result' ? 'solo' : modes[arenaMode];
      draft = E.createMatch([{ id: 'player', name: profile.name, profile }], mode, arena, () => visual === 'result' ? .01 : .48);
      draft.player = draft.fighters[0];
      draft.bot = draft.fighters.find(pig => pig.team !== 0);
    } else {
      draft = E.create(profile, 0, { ...arena, size: .84 });
    }
    player = draft.player;
    opponent = draft.bot;
    draft.keepCoat = true;
    draft.self = player.id;
    for (const pig of draft.fighters) pig.bot = false;
    if (visual === 'fart' || visual === 'duel') {
      player.x = -44;
      player.a = Math.PI;
      opponent.x = 48;
      opponent.y = 0;
    }
    if (visual === 'result') {
      draft.fighters.filter(pig => pig !== player).forEach((pig, index) => { pig.x = 135; pig.y = (index - 1) * 96; });
    }
    if (visual === 'look') {
      const index = look < 0 ? 0 : look;
      player.shape = { ...player.shape, outfit: shapes[index % shapes.length], crown: crowns[index % crowns.length] };
    }
    if (visual === 'cup') {
      player.stamina = 1;
      player.exhausted = true;
    }
    if (['sculpt', 'look', 'food', 'finish', 'rank'].includes(visual)) {
      player.x = -15;
      opponent.out = true;
      opponent.outAt = -20;
    }
    started = performance.now();
    highlight = -1;
    pending = {};
    gesture = null;
    activeDemo = false;
    keyInput.clear();
    note('');
  }

  function playDemo() {
    if (visual === 'mode' || visual === 'room') arenaMode = (arenaMode + 1) % modes.length;
    if (visual === 'look') look++;
    createDemo();
    activeDemo = true;
    if (visual === 'spin') pending.boost = true;
    if (visual === 'fart') pending.fart = true;
  }

  function renderStep() {
    const topic = topics[chapter];
    visual = topic.scene;
    $('tutorial-title').textContent = topic.title;
    $('tutorial-count').textContent = chapter + 1 + ' / ' + topics.length;
    $('tutorial-path').textContent = topic.path;
    $('tutorial-text').textContent = topic.text;
    $('tutorial-demo').textContent = topic.demo;
    $('tutorial-open-feature').hidden = !topic.feature;
    $('tutorial-prev').disabled = chapter === 0;
    $('tutorial-next').textContent = chapter === topics.length - 1 ? '完成教程' : '下一步';
    stick.hidden = !['stick', 'settings'].includes(visual);
    $('tutorial-skill').hidden = visual !== 'spin';
    stick.style.transform = '';
    stick.style.opacity = '';
    playDemo();
  }

  function paint(now) {
    frame = 0;
    if (!dialog.open) return;
    const dt = last ? E.clamp((now - last) / 1000, .001, .032) : 1 / 60;
    last = now;
    const seconds = (now - started) / 1000;
    const input = pending;
    pending = {};
    if (gesture) {
      input.x = gesture.x;
      input.y = gesture.y;
    } else if (keyInput.size) {
      input.x = Number(keyInput.has('ArrowRight') || keyInput.has('KeyD')) - Number(keyInput.has('ArrowLeft') || keyInput.has('KeyA'));
      input.y = Number(keyInput.has('ArrowDown') || keyInput.has('KeyS')) - Number(keyInput.has('ArrowUp') || keyInput.has('KeyW'));
    } else if (activeDemo && ['swipe','stick','settings'].includes(visual) && seconds < 1.8) {
      input.x = Math.sin(seconds * 3) * .7;
      input.y = Math.cos(seconds * 3) * .55;
      if (visual !== 'swipe') stick.style.transform = 'translate(' + input.x * 24 + 'px,' + input.y * 10 + 'px)';
    }
    if (visual === 'settings') {
      stick.style.opacity = String(.60 + Math.sin(seconds * 2) * .35);
      stick.style.scale = String(1 + Math.sin(seconds * 2) * .23);
    } else stick.style.scale = '';
    if (activeDemo && visual === 'duel' && seconds < 2.8) input.x = .92;
    if (visual === 'result' && !draft.result) {
      const foe = draft.fighters.find(pig => pig !== player && !pig.out);
      if (foe && seconds > (player.ko + 1) * .65) {
        foe.lastHit = { id: player.id, time: draft.time };
        foe.x = 1500;
      }
    }
    if (visual === 'sculpt') {
      const size = Math.floor(Math.min(1.6,seconds) * 5);
      if (highlight !== size) {
        highlight = size;
        player.shape = { ...player.shape, length: 1 + size / 20,
          clay: Array.from({ length: E.SCULPT_POINTS }, (_, i) => size * Math.max(0, -Math.cos(i * 2 * Math.PI / E.SCULPT_POINTS)) * 1.7) };
      }
    }
    if (['sculpt', 'look', 'food', 'finish'].includes(visual)) player.a += dt * .9;
    if (visual === 'friend' && activeDemo && seconds < 2.2) input.x = seconds < .85 ? .55 : -.3;
    if (visual === 'rank') {
      const next = Math.floor(seconds / 1.15) % 3;
      if (next !== highlight) {
        highlight = next;
        note(['总榜', '1v1', '2v2'][next] + ' · 按击出数排序');
      }
      player.a += dt * .9;
    }
    if (visual === 'room' || visual === 'mode') note(E.MODES[modes[arenaMode]].label + (visual === 'room' ? ' · 阵容预览' : ' · 当前规模'));
    if (visual === 'food') {
      draft.time += dt;
      note(seconds < .8 ? '饲料 +1 袋' : '升级可提高体力或重量');
    } else if (visual === 'cup') {
      E.updateMatch(draft, {}, dt);
      note('休息恢复 · 体力 ' + player.stamina.toFixed(1));
    } else if (['sculpt','look','rank','mode','room','finish'].includes(visual)) draft.time += dt;
    else {
      E.updateMatch(draft, { [player.id]: input }, dt);
      if (visual === 'spin') {
        const sweep = player.boost <= .01 && player.boostWait > .01 ? 1 - player.boostWait / E.SPIN_COOLDOWN : 0;
        $('tutorial-skill').style.setProperty('--cooldown-sweep', E.clamp(sweep, 0, 1) * 360 + 'deg');
        note(player.boost > .01 ? '旋转中 · ' + player.boost.toFixed(1) + ' 秒'
          : player.boostWait > .01 ? '冷却中 · ' + player.boostWait.toFixed(1) + ' 秒' : '螺旋冲可用');
      }
      if (visual === 'fart') note(opponent.stun > 0 ? '对手眩晕 · ' + opponent.stun.toFixed(1) + ' 秒'
        : player.fart ? '臭屁可用' : '本局次数已用完');
      if (visual === 'friend' && seconds > .65) note('好友收到 1 袋饲料');
      if (visual === 'result' && player.ko > 0)
        note(player.ko + ' 连击' + (player.ko >= 3 ? ' · 狂热' : '') + (draft.result ? ' · 获胜' : ''));
      if (draft.result && visual === 'duel') note('获胜用时 ' + Math.floor(draft.time) + ' 秒');
    }
    if (!window.OngArena3D?.(canvas, draft, seconds, false, 0, true)) OngView.arena(canvas, draft, seconds, false);
    frame = requestAnimationFrame(paint);
  }

  for (const element of [canvas, stick]) {
    element.addEventListener('pointerdown', event => {
      if (!['swipe','stick','settings'].includes(visual) || gesture) return;
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      gesture = { id: event.pointerId, ox: event.clientX, oy: event.clientY, x: 0, y: 0 };
      activeDemo = false;
    });
    element.addEventListener('pointermove', event => {
      if (gesture?.id !== event.pointerId) return;
      const x = event.clientX - gesture.ox, y = event.clientY - gesture.oy;
      const norm = Math.max(27, Math.hypot(x, y));
      gesture.x = x / norm;
      gesture.y = y / norm;
      if (element === stick) stick.style.transform = 'translate(' + gesture.x * 22 + 'px,' + gesture.y * 22 + 'px)';
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(event, e => {
      if (gesture?.id === e.pointerId) { gesture = null; stick.style.transform = ''; }
    });
  }
  dialog.addEventListener('keydown', event => {
    if (event.target instanceof HTMLButtonElement && event.code === 'Space') return;
    if (visual === 'spin' && event.code === 'Space') { pending.boost = !event.repeat; event.preventDefault(); }
    else if (visual === 'fart' && event.code === 'KeyF') { pending.fart = !event.repeat; event.preventDefault(); }
    else if (['swipe','stick','settings'].includes(visual) && /^(Arrow|Key[WASD]$)/.test(event.code)) {
      keyInput.add(event.code);
      activeDemo = false;
      event.preventDefault();
    }
  });
  window.addEventListener('keyup', e => keyInput.delete(e.code));
  dialog.addEventListener('close', () => { cancelAnimationFrame(frame); frame = 0; last = 0; });
  $('tutorial-close').onclick = () => dialog.close();
  $('tutorial-prev').onclick = () => { if (chapter) { chapter--; renderStep(); } };
  $('tutorial-next').onclick = () => { if (++chapter === topics.length) dialog.close(); else renderStep(); };
  $('tutorial-demo').onclick = () => {
    if (visual === 'spin' && (player.boost || player.boostWait)) return;
    playDemo();
  };
  $('tutorial-open-feature').onclick = () => {
    const feature = topics[chapter].feature;
    dialog.close();
    if (['customize','wardrobe','feed'].includes(feature)) $('my-pig').click();
    $(feature)?.click();
    const resume = () => setTimeout(() => {
      if (document.querySelector('dialog[open]')) return;
      document.removeEventListener('close', resume, true);
      dialog.showModal();
      renderStep();
      if (!frame) frame = requestAnimationFrame(paint);
    }, 0);
    document.addEventListener('close', resume, true);
  };
  globalThis.OngTutorial = { open() {
    chapter = 0;
    OngGame.prepareGraphics();
    dialog.showModal();
    renderStep();
    if (!frame) frame = requestAnimationFrame(paint);
  } };
})();
