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
    { title: '出圈、狂热和结算', path: '擂台 → 对战栏与结算', scene: 'result', demo: '重播高速三连击',
      text: '对手足够多时会显示连击。10 秒内连续击出至少 3 只可进入 3 秒狂热。获胜显示用时，失败显示己方击出数。' },
    { title: '切换规模', path: '对战栏 → 更换规模', scene: 'mode', feature: 'change-mode', demo: '切换示例规模',
      text: '可选 1v1、个人混战、2v2、4v4、2v2v2 和 3v3v3。公开匹配优先找同规模玩家，再由陪练补位。' },
    { title: '捏猪猪', path: '我的猪猪 → 捏猪猪', scene: 'sculpt', feature: 'customize', demo: '演示拉捏',
      text: '拖动屁股轮廓改变形状，也可以从螺旋形开始。确认满意后点「保存造型」。' },
    { title: '换装与皇冠', path: '我的猪猪 → 换装', scene: 'look', feature: 'wardrobe', demo: '试换一套',
      text: '选择衣装和皇冠，用旋转滑块查看各角度。保存后，好友对战会用各自原来的造型、肤色和衣装。' },
    { title: '喂食与升级', path: '我的猪猪 → 喂食 / 升级', scene: 'food', feature: 'feed', demo: '演示喂食',
      text: '领每日饲料、喂食恢复重量，或花 3 袋升级体力和重量。等级显示在「我的猪猪」标题旁。' },
    { title: '好友互动', path: '顶栏 → 好友列表', scene: 'friend', feature: 'friends-button', demo: '重播好友共舞',
      text: '按用户名加好友。对方通过后，你们可以查看彼此的造型和战绩、发邀请，或每天免费送 1 袋饲料。' },
    { title: '联机 ONG', path: '顶栏 → 联机 ONG', scene: 'room', feature: 'online-button', demo: '演示入队',
      text: '选择规模建房、输入房间号加入或接受好友邀请。房间会显示猪猪的形象、姓名和等级，等房主开打。' },
    { title: '查看分赛制排行榜', path: '顶栏 → 排行榜', scene: 'rank', feature: 'ranking', demo: '重播猪猪登场',
      text: '用顶部筛选按钮切换总榜或任一规模。只有从 Ong 大赛开局的成绩上榜。真人与陪练都计分，练习与联机 ONG 好友房不计入。' },
    { title: '音效、全屏和账号', path: '顶栏 → 音效 / 全屏；我的猪猪 → 退出登录', scene: 'finish', demo: '重播欢迎动画',
      text: '点音效可开关声音，点全屏可放大擂台。手机建议横放。可在「我的猪猪」退出登录，从「教程说明 → 教程指引」重看。' }
  ];
  const shapes = Object.keys(E.OUTFITS), crowns = Object.keys(E.CROWNS);
  const modes = Object.keys(E.MODES);
  const baseProfile = { name: '你的猪猪', shape: E.DEFAULT_SHAPE, balance: 100, mass: 1, stamina: 1 };
  let chapter = 0, draft, player, opponent, highlight = 0, started = 0, last = 0, frame = 0;
  let visual = 'duel', arenaMode = 0, look = -1, gesture = null, pending = {};
  let fightersOnStage = [], activeDemo = false, lastNote = '';
  const keyInput = new Set();

  function note(text) {
    if (lastNote === text) return;
    lastNote = text;
    $('tutorial-stage-note').textContent = text;
  }

  function edgeAt(y) {
    let inside = 0, outside = 1400;
    for (let i = 0; i < 14; i++) {
      const x = (inside + outside) / 2;
      if (E.outside(draft.arena, x, y)) outside = x;
      else inside = x;
    }
    return inside;
  }

  function animateCombo(seconds) {
    const shots = [0.42, 1.38, 2.34];
    draft.time = seconds;
    draft.effects = [];
    let hits = 0;
    for (const [index, foe] of fightersOnStage.entries()) {
      const time = seconds - shots[index] - .28;
      const progress = E.clamp(time / .42, 0, 1);
      foe.x = foe.demoEdge - 98 + 147 * progress;
      foe.demoLift = time > 0 && time < .65 ? Math.sin(E.clamp(time / .65, 0, 1) * Math.PI) * 84 : 0;
      foe.demoRoll = progress * 2.1;
      foe.out = progress === 1;
      foe.outAt = shots[index] + .70;
      foe.impact = time > 0 ? Math.max(0, 1 - time * 3) : 0;
      if (time >= 0) {
        hits++;
        if (time < .45) draft.effects.push({ kind: 'hit', x: foe.demoEdge - 92, y: foe.y, life: .45 - time, max: .45 });
      }
    }
    const lane = Math.max(0, shots.findLastIndex(time => seconds >= time));
    const time = seconds - shots[lane];
    const foe = fightersOnStage[lane];
    const drive = E.clamp(time / .28, 0, 1);
    const retreat = E.clamp((time - .32) / .52, 0, 1);
    const edge = foe.demoEdge;
    player.x = edge * .08 + (edge - 155 - edge * .08) * drive * (1 - retreat);
    const fromY = lane > 0 ? fightersOnStage[lane - 1].y : 0;
    const turn = E.clamp(time / .21, 0, 1);
    player.y = fromY + (foe.y - fromY) * turn * turn * (3 - 2 * turn);
    player.a = Math.PI + .36 * Math.sin(seconds * 18);
    player.boost = drive > 0 && drive < 1 ? .25 : 0;
    player.trail = player.boost ? Array.from({length:6}, (_, i) => ({ x: player.x - 12 - i * 11, y: player.y })) : [];
    player.frenzyUntil = hits === 3 ? shots[2] + .28 + 3 : 0;
    note(hits === 3 ? (seconds < player.frenzyUntil ? '3 连击 · 狂热发动' : '获胜 · 大赛记录示例')
      : hits ? hits + ' 连击' : '高速接近');
  }

  function animateRank(seconds) {
    for (const [index, pig] of fightersOnStage.entries()) {
      const elapsed = seconds - index;
      pig.demoHidden = elapsed < 0;
      pig.demoLift = Math.max(0, 65 * (1 - elapsed / .38));
    }
    note(Math.min(fightersOnStage.length, 1 + Math.floor(seconds)) + ' / ' + fightersOnStage.length +
      ' 位上榜 · 只计 Ong 大赛');
  }

  function createDemo() {
    const rect = canvas.getBoundingClientRect();
    const arena = { ...E.nextArena(), widthScale: E.clamp(rect.width / Math.max(1, rect.height), 1, 3.3) };
    const profile = { ...baseProfile, shape: { ...E.DEFAULT_SHAPE } };
    if (visual === 'mode' || visual === 'room' || visual === 'result' || visual === 'rank') {
      const mode = ['result','rank'].includes(visual) ? 'solo' : modes[arenaMode];
      draft = E.createMatch([{ id: 'player', name: profile.name, profile }], mode, arena, () => visual === 'result' ? .01 : visual === 'rank' ? .46 : .48);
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
      draft.keepCoat = false;
      fightersOnStage = draft.fighters.filter(pig => pig !== player);
      fightersOnStage.forEach((pig, index) => {
        pig.y = (index - 1) * 112;
        pig.demoEdge = edgeAt(pig.y);
        pig.a = Math.PI;
        pig.demoScale = 1.12;
      });
      player.demoScale = 1.19;
    }
    if (visual === 'rank') {
      const colors = ['#ef9bb9','#b596ee','#ffd072','#7ddbc7','#89baff','#eea580','#c5df88','#f7d7ed','#ffc99a'];
      const scores = [47, 43, 41, 36, 35, 31, 28, 25, 22, 19, 17, 15, 12, 10, 8, 6, 4, 2];
      draft.arena = { ...E.nextArena(null, () => .26), size: 1.64, widthScale: E.clamp(arena.widthScale, 1.8, 2.65) };
      const halfWidth = draft.arena.points[0].x * draft.arena.size * draft.arena.widthScale;
      const halfDepth = draft.arena.points[0].y * draft.arena.size;
      fightersOnStage = scores.map((score, index) => ({
        ...draft.fighters[index % draft.fighters.length], id: 'rank-' + index, demoScore: score
      }));
      draft.fighters = fightersOnStage;
      for (const [index, pig] of fightersOnStage.entries()) {
        const row = Math.floor(index / 6), col = index % 6;
        pig.x = halfWidth * ((col - 2.5) * .319 + (row === 1 ? .035 : 0));
        pig.y = halfDepth * (-.62 + row * .59);
        pig.a = -.55 + (index % 5) * .29;
        pig.demoScale = .72 + (index % 4) * .095;
        pig.coat = colors[(index + row * 2) % colors.length];
        pig.shape = { ...E.DEFAULT_SHAPE, color: pig.coat, length: .88 + index % 6 * .11,
          width: .88 + index % 5 * .105, curl: .62 + index % 7 * .24, outfit: shapes[index % shapes.length] };
      }
    }
    if (visual === 'friend') {
      player.x = -93;
      opponent.x = 93;
      player.y = opponent.y = 20;
      opponent.name = '新好友';
      player.demoScale = opponent.demoScale = 1.42;
    }
    if (visual === 'look') {
      const index = look < 0 ? 0 : look;
      player.shape = { ...player.shape, outfit: shapes[index % shapes.length], crown: crowns[index % crowns.length] };
    }
    if (visual === 'cup') {
      player.stamina = 1;
      player.exhausted = true;
    }
    if (['sculpt', 'look', 'food', 'finish'].includes(visual)) {
      player.x = -15;
      if (visual === 'sculpt') player.demoScale = 1.75;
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
    const welcome = $('tutorial-welcome');
    welcome.hidden = visual !== 'finish';
    const logo = welcome.querySelector('.brand');
    logo.getAnimations().forEach(animation => { animation.currentTime = 0; });
    stick.style.transform = '';
    stick.style.opacity = '';
    playDemo();
  }

  function paint(now) {
    frame = 0;
    if (!dialog.open) return;
    if (last && now - last < 25) { frame = requestAnimationFrame(paint); return; }
    const dt = last ? E.clamp((now - last) / 1000, .001, .062) : 1 / 60;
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
    if (visual === 'result') animateCombo(seconds);
    if (visual === 'sculpt') {
      const step = Math.floor(E.clamp((seconds - .18) / 1.7, 0, 1) * 12);
      if (highlight !== step) {
        highlight = step;
        const amount = step / 12;
        const outline = E.rearContour(E.DEFAULT_SHAPE).map(({ x, y, a }) => {
          const rear = Math.max(0, -Math.cos(a));
          return [x * (1 + amount * rear * 1.6), y * (1 + amount * rear * .42) + rear * rear * amount * 30];
        });
        player.shape = { ...E.DEFAULT_SHAPE, length: 1 + amount * .4, outline };
      }
      note(step < 12 ? '向外拉长 · 向上扭曲' : '扭曲后的立体轮廓');
    }
    if (['sculpt', 'look', 'food', 'finish'].includes(visual)) player.a += dt * .9;
    if (visual === 'friend') {
      const beat = Math.max(0, seconds - .45) * 7;
      player.demoLift = Math.abs(Math.sin(beat)) * 28;
      opponent.demoLift = Math.abs(Math.sin(beat + .5)) * 28;
      player.a = .35 + Math.sin(beat) * .65;
      opponent.a = -.35 + Math.sin(beat + Math.PI) * .65;
      player.demoRoll = Math.sin(beat) * .24;
      opponent.demoRoll = -player.demoRoll;
      note(seconds < .45 ? '好友申请已通过' : '♪ 新好友一起跳舞');
    }
    if (visual === 'rank') animateRank(seconds);
    if (visual === 'room' || visual === 'mode') note(E.MODES[modes[arenaMode]].label + (visual === 'room' ? ' · 阵容预览' : ' · 当前规模'));
    if (visual === 'food') {
      draft.time += dt;
      note(seconds < .8 ? '饲料 +1 袋' : '升级可提高体力或重量');
    } else if (visual === 'cup') {
      E.updateMatch(draft, {}, dt);
      note('休息恢复 · 体力 ' + player.stamina.toFixed(1));
    } else if (['sculpt','look','rank','mode','room','finish','friend','result'].includes(visual)) draft.time += dt;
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
    if (visual === 'finish') {
      $('tutorial-welcome').querySelector('.brand').getAnimations().forEach(animation => { animation.currentTime = 0; });
    } else playDemo();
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
