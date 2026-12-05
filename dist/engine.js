// The simulation uses arena units and seconds, independent of canvas pixels.
(() => {
  const R = 264;
  const STEP = 1 / 120;
  const SLIDE_DRAG = 4.5;
  const STUN_SECONDS = 1;
  const SPIN_SECONDS = 2.5;
  const SPIN_COOLDOWN = 6.8;
  const SCULPT_POINTS = 32;
  const PIG_SCALE = 1.3;
  const CONTACT_GAP = .25;
  const TAU = 2 * Math.PI;
  const DEFAULT_SHAPE = { length: 1, width: 1, curl: 1, color: '#f6a1ae' };
  const OUTFITS = Object.freeze({
    ribbon: { name: '草莓围巾', color: '#ed587f', accent: '#fff0f2' },
    sailor: { name: '蓝浪水手', color: '#397cc5', accent: '#f8f6e7' },
    garden: { name: '花园背带', color: '#4c9b78', accent: '#ffe281' },
    star: { name: '星夜披风', color: '#7955b7', accent: '#ffd96a' },
    astronaut: { name: '月球宇航服', color: '#eaf3ff', accent: '#64b5d6' },
    dragon: { name: '薄荷小龙', color: '#4cb99e', accent: '#ffdc80' },
    racer: { name: '柑橘赛车服', color: '#ef7c34', accent: '#fff3bf' },
    explorer: { name: '森林探险装', color: '#547052', accent: '#d5a057' }
  });
  const CROWNS = Object.freeze({
    gold: { name: '经典金冠', color: '#ffc842', gem: '#f35b88', points: 6 },
    crystal: { name: '冰晶王冠', color: '#8ce4ff', gem: '#c9a3fa', points: 5 },
    blossom: { name: '桃花花冠', color: '#db80ab', gem: '#ffda70', points: 7 },
    obsidian: { name: '黑曜星冠', color: '#403052', gem: '#ffc05a', points: 4 }
  });
  const MODES = Object.freeze({
    duel: { label: '1v1', slots: 2, teams: 2 },
    solo: { label: '个人混战', slots: 10, teams: 0 },
    '2v2': { label: '2v2', slots: 4, teams: 2 },
    '4v4': { label: '4v4', slots: 8, teams: 2 },
    '2v2v2': { label: '2v2v2', slots: 6, teams: 3 },
    '3v3v3': { label: '3v3v3', slots: 9, teams: 3 }
  });
  const COLORS = ['#e06797', '#3e9bd0', '#54a77a', '#dc9231', '#8e70d3', '#b3a53a',
    '#d47547', '#5597a1', '#ba71c7', '#6f8348'];
  const COATS = ['#f5a6c3', '#9acefa', '#a0daad', '#ffcf7b', '#c4b2f5', '#e0d985',
    '#ffad8b', '#95dedd', '#e6b1df', '#bdce94'];
  const MARKS = ['✦', 'ϟ', '◆', '●', '✿', '◈', '✚', '▲', '✧', '■'];
  const usesCustomCoat = (mode, kind) => kind === 'friends' || mode === 'duel' || mode === 'solo';
  function applyMatchCoats(game, kind) {
    if (!usesCustomCoat(game.modeKey, kind)) return;
    game.keepCoat = true;
    for (const pig of game.fighters) if (!pig.bot) pig.coat = pig.shape.color;
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const stats = (profile) => ({
    stamina: 18 + profile.stamina * 2,
    mass: 10 + profile.mass
  });
  const weight = (profile) => Math.max(0, stats(profile).mass * (.7 + profile.balance / 333.33) -
    (profile.wearCents || 0) / 100);
  const WEIGHT_FLOOR = 5.5;
  const cupWear = (current) => Math.min(current * .005, Math.max(0, current - WEIGHT_FLOOR));

  const polar = (radius, a) => ({ x: radius * Math.cos(a), y: radius * Math.sin(a) });
  const regular = (count, radius, offset = 0) =>
    Array.from({ length: count }, (_, i) => polar(radius, offset + i * TAU / count));
  const arenas = [
    { name: '圆台', points: regular(96, R) },
    { name: '方台', points: regular(4, 274, Math.PI / 4) },
    { name: '六角台', points: regular(6, 272) },
    { name: '波浪台', points: regular(96, 1).map(({ x, y }) => {
      const a = Math.atan2(y, x);
      return polar(245 + 14 * Math.sin(3 * a + .55) + 10 * Math.sin(5 * a - .8), a);
    }) }
  ];

  function nextArena(previous, random = Math.random) {
    const options = arenas.filter(arena => arena.name !== previous?.name);
    return options[Math.floor(random() * options.length)];
  }

  function outside(arena, x, y, scale = 1) {
    let inside = false;
    const points = arena.points;
    x /= scale * (arena.size || 1) * (arena.widthScale || 1);
    y /= scale * (arena.size || 1);
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      if (Math.abs((x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x)) < 1e-6 &&
          x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) &&
          y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y)) return false;
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) {
        inside = !inside;
      }
    }
    return !inside;
  }

  const rearOffset = (shape) => -22 - (shape.length - 1) * 16;
  const contourSamples = Array.from({ length: SCULPT_POINTS }, (_, i) => i * TAU / SCULPT_POINTS);
  function validOutline(points) {
    if (!Array.isArray(points) || points.length < 16 || points.length > 64 ||
      points.some(p => !Array.isArray(p) || p.length !== 2 ||
        !p.every(value => Number.isFinite(value) && Math.abs(value) <= 60))) return false;
    const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < .45) return false;
      area += a[0] * b[1] - a[1] * b[0];
      for (let j = i + 2; j < points.length; j++) {
        if (i === 0 && j === points.length - 1) continue;
        const c = points[j], d = points[(j + 1) % points.length];
        if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
          Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
        if (side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0) return false;
      }
    }
    return area > 300;
  }
  function rearContour(shape) {
    if (shape.outline) return shape.outline.map(([x, y]) => ({
      x: x * shape.width, y: y * shape.width, a: Math.atan2(y, x)
    }));
    const r = 25 * shape.width;
    return contourSamples.map((a, i) => {
      const radius = r / Math.hypot(Math.cos(a) / .83, Math.sin(a) / .92);
      const pull = shape.clay?.[i];
      return { ...polar(radius + (Number.isFinite(pull) ? clamp(pull, -10, 17) : 0), a), a };
    });
  }

  function rearRadius(shape) {
    const base = 25 * shape.width;
    if (!shape.outline && !shape.clay?.some(Boolean)) return base;
    // Cover the whole deformed outline, including the small impact animation.
    return Math.max(base, ...rearContour(shape).map(p => Math.hypot(p.x, p.y) * 1.08 + 1.4));
  }

  function cheekNotch(a) {
    return Math.max(0, -Math.cos(a)) * Math.max(0, 1 - Math.abs(Math.sin(a)) * 4.8) * 5.5;
  }

  function tailPosition(shape, tip, t) {
    const turn = t * TAU * (.75 + shape.curl * .52), radius = 8 - t * 4.5;
    return { x: tip.x * .93 - 4 - t * 15, y: tip.y * .93 + Math.sin(turn) * radius,
      height: 11 + t * 10 + (1 - Math.cos(turn)) * radius };
  }

  function convexHull(points) {
    points.sort((a, b) => a.x - b.x || a.y - b.y);
    const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    function chain(ordered) {
      const result = [];
      for (const point of ordered) {
        while (result.length > 1 && side(result.at(-2), result.at(-1), point) <= 1e-6) result.pop();
        result.push(point);
      }
      return result.slice(0, -1);
    }
    return [...chain(points), ...chain(points.reverse())];
  }

  function ellipse(x, y, rx, ry, count = 16) {
    const margin = 1 / Math.cos(Math.PI / count);
    return Array.from({ length: count }, (_, i) => {
      const a = (i + .5) * TAU / count;
      return { x: x + rx * margin * Math.cos(a), y: y + ry * margin * Math.sin(a) };
    });
  }

  const body = convexHull([...ellipse(0, 0, 30, 24), ...ellipse(17, -14, 6, 6), ...ellipse(17, 14, 6, 6),
    ...ellipse(-19, -14, 6, 6), ...ellipse(-19, 14, 6, 6)]);
  const clothedBody = convexHull([...body, ...ellipse(4, 0, 20, 24.7), ...ellipse(10, 22.3, 6, 3),
    ...ellipse(10, -22.3, 6, 3)]);
  const starBody = convexHull([...clothedBody, ...ellipse(-19, 0, 17, 16)]);
  const astronautBody = convexHull([...clothedBody, ...ellipse(-5, -21, 12, 6), ...ellipse(-5, 21, 12, 6)]);
  const head = convexHull([...ellipse(25, 0, 21, 19), ...ellipse(42, 0, 9, 12)]);
  function hullAxes(points) {
    return points.map((point, index) => {
      const next = points[(index + 1) % points.length];
      const dx = next.x - point.x, dy = next.y - point.y, length = Math.hypot(dx, dy);
      const x = -dy / length, y = dx / length;
      let min = Infinity, max = -Infinity;
      for (const vertex of points) {
        const value = vertex.x * x + vertex.y * y;
        min = Math.min(min, value); max = Math.max(max, value);
      }
      return { x, y, min, max };
    });
  }
  const footprints = new WeakMap();
  function footprint(shape) {
    let bound = footprints.get(shape);
    if (bound) return bound;
    const outline = rearContour(shape), rear = rearOffset(shape);
    const tip = shape.outline ? outline.reduce((left, point) => point.x < left.x ? point : left) : outline[outline.length / 2];
    const rump = convexHull([{ x: rear, y: 0 }, ...outline.map(({ x, y, a }) => ({ x: x + rear + cheekNotch(a), y }))]);
    const tail = convexHull(Array.from({ length: 33 }, (_, i) => {
      const { x, y } = tailPosition(shape, tip, i / 32);
      return ellipse(x + rear + 10, y, 2.5, 2.5, 6);
    }).flat());
    const parts = [
      ['head', head], ['body', shape.outfit === 'astronaut' ? astronautBody : shape.outfit === 'star' ? starBody : shape.outfit ? clothedBody : body],
      ['rear', rump], ['tail', tail]
    ].map(([type, polygon]) => {
      const points = polygon.map(({ x, y }) => ({ x: x * PIG_SCALE, y: y * PIG_SCALE }));
      return { type, points, axes: hullAxes(points) };
    });
    bound = { parts, reach: Math.max(...parts.flatMap(({ points }) => points.map(p => Math.hypot(p.x, p.y)))) };
    const solid = parts.filter(part => part.type !== 'tail');
    const vertices = solid.flatMap(part => part.points);
    const left = Math.min(...vertices.map(p => p.x)), right = Math.max(...vertices.map(p => p.x));
    const top = Math.min(...vertices.map(p => p.y)), bottom = Math.max(...vertices.map(p => p.y));
    bound.support = [];
    for (let row = 0; row < 12; row++) for (let col = 0; col < 16; col++) {
      const point = { x: left + (col + .5) * (right - left) / 16,
        y: top + (row + .5) * (bottom - top) / 12 };
      if (solid.some(part => !outside({ points: part.points }, point.x, point.y))) bound.support.push(point);
    }
    footprints.set(shape, bound);
    return bound;
  }

  function bodyOutside(arena, pig) {
    const bound = footprint(pig.shape);
    const sx = (arena.size || 1) * (arena.widthScale || 1), sy = arena.size || 1;
    let edgeDistance = Infinity;
    for (let i = 0; i < arena.points.length; i++) {
      const a = arena.points[i], b = arena.points[(i + 1) % arena.points.length];
      const ax = a.x * sx, ay = a.y * sy, dx = (b.x - a.x) * sx, dy = (b.y - a.y) * sy;
      const t = clamp(((pig.x - ax) * dx + (pig.y - ay) * dy) / Math.max(1e-9, dx * dx + dy * dy), 0, 1);
      edgeDistance = Math.min(edgeDistance, Math.hypot(pig.x - ax - t * dx, pig.y - ay - t * dy));
    }
    if (edgeDistance > bound.reach) return outside(arena, pig.x, pig.y);
    const cos = Math.cos(pig.a), sin = Math.sin(pig.a);
    let beyond = 0;
    for (const point of bound.support) {
      if (outside(arena, pig.x + point.x * cos - point.y * sin, pig.y + point.x * sin + point.y * cos)) beyond++;
    }
    return beyond >= bound.support.length * .5;
  }

  const collisionPoses = new WeakMap();
  function collisionParts(pig, bound) {
    const saved = collisionPoses.get(pig);
    if (saved?.angle === pig.a && saved.bound === bound) return saved.parts;
    const cos = Math.cos(pig.a), sin = Math.sin(pig.a);
    const parts = bound.parts.map(({ type, points, axes }) => {
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      points = points.map(({ x, y }) => {
        const px = x * cos - y * sin, py = x * sin + y * cos;
        left = Math.min(left, px); right = Math.max(right, px);
        top = Math.min(top, py); bottom = Math.max(bottom, py);
        return { x: px, y: py };
      });
      // Rotating a hull preserves its own projection lengths; only the axis direction changes.
      axes = axes.map(({ x, y, min, max }) => ({ x: x * cos - y * sin, y: x * sin + y * cos, min, max }));
      return { type, points, axes, left, right, top, bottom };
    });
    collisionPoses.set(pig, { angle: pig.a, bound, parts });
    return parts;
  }

  function polygonContact(a, b, dx, dy, margin) {
    if (a.right + margin < b.left + dx || a.left - margin > b.right + dx ||
      a.bottom + margin < b.top + dy || a.top - margin > b.bottom + dy) return null;
    let depth = Infinity, nx = 0, ny = 0;
    for (const part of [a, b]) {
      const own = part === a ? 1 : -1;
      const other = part === a ? b.points : a.points;
      for (const axis of part.axes) {
        const shift = (dx * axis.x + dy * axis.y) * own;
        let min = Infinity, max = -Infinity;
        for (const point of other) {
          const value = point.x * axis.x + point.y * axis.y;
          min = Math.min(min, value); max = Math.max(max, value);
        }
        const forward = axis.max - min - shift, backward = max + shift - axis.min;
        const overlap = Math.min(forward, backward) + margin;
        if (overlap <= .015) return null;
        if (overlap < depth) {
          depth = overlap;
          const sign = forward <= backward ? own : -own;
          nx = axis.x * sign; ny = axis.y * sign;
        }
      }
    }
    return { depth, nx, ny };
  }

  function pig(x, a, shape, stamina, mass) {
    return { x, y: 0, vx: 0, vy: 0, a, shape, rearRadius: rearRadius(shape), stamina, maxStamina: stamina,
      mass, stun: 0, fart: true, hit: 0, wobble: 0, boost: 0, boostWait: 0, trail: [],
      idle: 0, exhausted: false, turn: 0, gait: 0, impact: 0, out: false, ko: 0 };
  }

  const botNames = ['花开富贵', '多多益善', '每天666', '好事发生', '喜气洋洋', '今天真棒', '乐在其中',
    '元气满满', '好运来敲门', '一路顺风', '勇往直前', '笑口常开', '福气满满', '满载而归',
    '甜甜好运', '阳光正好', '金榜题名', '大吉大利', '和和美美', '万事顺遂', '开心加倍',
    '向阳的小猪', '快乐小团子', '平安喜乐', '逢考必过', '好运加餐', '明天更好', '天天好心情'];
  function drawBotName(pool, random) {
    return pool.splice(Math.floor(random() * pool.length), 1)[0];
  }

  const botRumps = [
    a => 6 * Math.cos(3 * a),
    a => 8 * Math.max(0, -Math.cos(a)) - 4 * Math.abs(Math.sin(a)),
    a => 7 * Math.cos(2 * a) - 2 * Math.cos(a),
    a => 5 * Math.sin(3 * a) + 3 * Math.sin(a)
  ];
  function botShape(base, random) {
    if (random() >= .45) return base;
    const contour = botRumps[Math.floor(random() * botRumps.length)];
    return { ...base, clay: contourSamples.map(angle => Math.round(contour(angle) * 10) / 10) };
  }

  function create(profile, bracket = 0, arena = arenas[0], random = Math.random) {
    const { stamina } = stats(profile);
    const game = {
      time: 0, duration: null, result: null, effects: [], arena,
      player: pig(-87, Math.PI, { ...profile.shape },
        stamina, Math.max(1, weight(profile))),
      bot: pig(87, 0, botShape({ length: 1.04, width: 1.03, curl: 1.5, color: '#f4cd79' }, random),
        21 + bracket, 10 + bracket * .65),
      bracket
    };
    game.bot.y = bracket * -37;
    Object.assign(game.player, { id: 'player', team: 0 });
    const availableNames = botNames.filter(name => name !== profile.name);
    Object.assign(game.bot, { id: 'bot', team: 1, bot: true, name: drawBotName(availableNames, random) });
    game.fighters = [game.player, game.bot];
    keepApart(game.fighters);
    return game;
  }

  function createMatch(roster, modeKey, arena, random = Math.random, preserveAppearance = false) {
    const mode = MODES[modeKey];
    if (!mode || !roster.length || roster.length > mode.slots) throw new Error('Invalid roster');
    const count = modeKey === 'solo' ? Math.max(roster.length, 4 + Math.floor(random() * 7)) : mode.slots;
    const teams = mode.teams || count;
    const widthScale = arena.widthScale ?? 2.1;
    const seats = Array(count).fill(null);
    roster.forEach((member, i) => {
      const team = mode.teams ? member.team ?? i % teams : i;
      const free = seats.findIndex((seat, index) => !seat && index % teams === team);
      if (free < 0) throw new Error('Team is full');
      seats[free] = member;
    });
    const spawnRadius = count === 2 ? 87 : count <= 6 ? 154 : 197;
    const availableNames = botNames.filter(name => !roster.some(member => member.name === name));
    const fighters = Array.from({ length: count }, (_, index) => {
      const member = seats[index];
      const team = index % teams;
      const seat = team * (count / teams) + Math.floor(index / teams);
      const heading = Math.PI + seat * TAU / count;
      const spawn = polar(spawnRadius, heading);
      if (count > 2) spawn.x *= Math.sqrt(widthScale);
      const profile = member?.profile;
      const duel = modeKey === 'duel';
      const value = profile ? stats(profile) : { stamina: 21, mass: duel ? 10 : 11 };
      const shape = profile?.shape || botShape(duel ? { length: 1.04, width: 1.03, curl: 1.5, color: '#f4cd79' }
        : { ...DEFAULT_SHAPE, length: .95 + index % 4 * .045, width: .93 + index % 3 * .07, curl: .72 + index % 5 * .19 }, random);
      const fighter = pig(spawn.x, heading, shape, value.stamina, profile ? Math.max(1, weight(profile)) : value.mass);
      return Object.assign(fighter, spawn, { id: member?.id ?? 'bot-' + index,
        name: member?.name ?? drawBotName(availableNames, random), bot: !member,
        team, color: COLORS[team], coat: duel && !member ? shape.color : COATS[team], mark: MARKS[team] });
    });
    keepApart(fighters, 12);
    const game = {
      fighters, time: 0, duration: null, result: null, effects: [], modeKey,
      arena: { ...arena, widthScale, size: count === 2 ? 1.15 : count <= 6 ? 1.43 : 1.64 }
    };
    applyMatchCoats(game, preserveAppearance ? 'friends' : undefined);
    return game;
  }

  function parts(p) {
    const at = (offset, r, type) => ({
      x: p.x + Math.cos(p.a) * offset, y: p.y + Math.sin(p.a) * offset, r, type
    });
    return [
      at(24, 23, 'head'),
      at(1, 29, 'body'),
      at(rearOffset(p.shape), p.rearRadius ?? rearRadius(p.shape), 'rear')
    ];
  }

  const eligibleForFrenzy = (game, pig) => game.fighters.filter(other => other.team !== pig.team).length >= 3;
  function teamLabel(game, pig) {
    if (game.matchKind !== 'friends' || game.modeKey === 'duel' || !MODES[game.modeKey]?.teams) return '';
    const self = game.fighters.find(other => other.id === game.self);
    if (!self) return '';
    if (pig.id === self.id) return '你';
    if (pig.team !== self.team) return '';
    const index = game.fighters.filter(other => other.team === self.team && other.id !== self.id)
      .findIndex(other => other.id === pig.id);
    return (['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'][index] || String(index + 1)) + ' 队友';
  }
  const frenzyActive = (game, pig) => !pig.out && (pig.frenzyUntil || 0) > game.time;

  function rumpSpring(pig, time) {
    const kick = (pig.rearFlex?.at ?? -Infinity) > (pig.rearKick?.at ?? -Infinity) ? pig.rearFlex : pig.rearKick;
    if (!kick) return null;
    const age = time - kick.at;
    if (age < 0 || age >= .86) return null;
    const decay = Math.exp(-3.5 * age) * (1 - age / .86);
    const wave = -Math.cos(age * 31) * decay * (kick.strength ?? 1);
    const squeeze = Math.max(0, -wave), rebound = Math.max(0, wave);
    // The plan-view contour only contracts. The spring overshoot is vertical.
    return { wave, rebound, scale: 1 - squeeze * .29 - rebound * .065, side: kick.side, along: kick.along };
  }

  function drive(p, x, y, magnitude, dt) {
    const speed = Math.min(1, magnitude) * (p.boost ? 258 : 184);
    const ease = 1 - Math.exp(-8 * dt);
    p.vx += (x / magnitude * speed - p.vx) * ease;
    p.vy += (y / magnitude * speed - p.vy) * ease;
  }

  function turnRate(p, input, x, y, magnitude, dt) {
    if (p.stun) return 0;
    if (p.boost) return 19;
    if (input.spin) return 10;
    return magnitude > .04 ? clamp(angle(Math.atan2(y, x) + Math.PI - p.a) / dt, -23, 23) : 0;
  }

  function glide(p, dt) {
    const friction = Math.exp(-SLIDE_DRAG * dt);
    p.vx *= friction;
    p.vy *= friction;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.gait = (p.gait || 0) + Math.hypot(p.vx, p.vy) * dt / 15;
  }

  function predictMotion(p, input, elapsed) {
    const x = input.x || 0, y = input.y || 0, magnitude = Math.hypot(x, y);
    while (elapsed > 1e-7) {
      const dt = Math.min(STEP, elapsed);
      p.boost = Math.max(0, p.boost - dt);
      p.a += turnRate(p, input, x, y, magnitude, dt) * dt;
      if (!p.stun && magnitude > .04 && p.stamina > 0 && !p.exhausted) drive(p, x, y, magnitude, dt);
      glide(p, dt);
      elapsed -= dt;
    }
  }

  function steer(p, input, dt, staminaCost) {
    p.hit = Math.max(0, p.hit - dt);
    p.wobble *= Math.exp(-7 * dt);
    p.impact = (p.impact || 0) * Math.exp(-6 * dt);
    p.boost = Math.max(0, p.boost - dt);
    p.boostWait = Math.max(0, p.boostWait - dt);
    const x = input.x || 0, y = input.y || 0, magnitude = Math.hypot(x, y);
    p.turn = turnRate(p, input, x, y, magnitude, dt);
    const moving = !p.stun && !p.exhausted && p.stamina > 0 && magnitude > .04;
    if (!p.stun) {
      p.a += p.turn * dt;
      if (moving) {
        drive(p, x, y, magnitude, dt);
        p.stamina = Math.max(0, p.stamina - staminaCost);
        p.wobble = Math.max(p.wobble, .24);
      }
      if (input.spin) p.wobble = .75;
    }
    if (p.stamina <= 1e-9 && !p.exhausted) {
      p.exhausted = true;
      // Exhaustion stops active movement. Later external hits can still displace the pig.
      p.vx = p.vy = 0;
    }
    if (!moving && !p.stun && (magnitude <= .04 || p.exhausted)) {
      p.idle += dt;
      if (p.idle >= .7) {
        p.stamina = Math.min(p.maxStamina, p.stamina + dt * 1.3);
        if (p.stamina >= Math.min(2.2, p.maxStamina)) p.exhausted = false;
      }
    } else p.idle = 0;
    glide(p, dt);
    if (p.boost || (input.spin && !p.stun && !p.exhausted)) {
      p.trail.push({ x: p.x, y: p.y });
      if (p.trail.length > 13) p.trail.shift();
    } else if (p.trail.length) p.trail.shift();
  }

  function fart(p, opponents, effects) {
    if (!p.fart || p.stun) return;
    p.fart = false;
    const rear = parts(p)[2];
    const a = p.a + Math.PI;
    const effect = { kind: 'fart', x: rear.x, y: rear.y, a, life: .68, max: .68 };
    effects.push(effect);
    for (const q of opponents) {
      const hits = parts(q).some((part) => {
        const d = distance(rear, part);
        return d <= 145 + part.r &&
          Math.abs(angle(Math.atan2(part.y - rear.y, part.x - rear.x) - a)) <= .75;
      });
      if (hits) q.stun = STUN_SECONDS;
    }
  }

  function resolve(p, q, game, localId) {
    const pBound = footprint(p.shape), qBound = footprint(q.shape);
    const reach = pBound.reach + qBound.reach + CONTACT_GAP + 1;
    if (Math.abs(p.x - q.x) > reach || Math.abs(p.y - q.y) > reach) return false;
    const pParts = collisionParts(p, pBound), qParts = collisionParts(q, qBound);
    const impulse = (attacker, defender, { nx, ny, closing, point }) => {
      const effort = attacker.exhausted ? .6 : 1;
      const push = (125 + closing * .94) * 10 / defender.mass * (attacker.boost ? 1.34 : effort);
      defender.vx += nx * push;
      defender.vy += ny * push;
      defender.lastHit = { id: attacker.id, time: game.time };
      attacker.hit = .24;
      attacker.wobble = defender.wobble = 1;
      attacker.impact = Math.max(attacker.impact, .55);
      defender.impact = 1;
      const cos = Math.cos(defender.a), sin = Math.sin(defender.a);
      const strength = clamp(.86 + closing / 360, .92, 1.18);
      defender.rearKick = { at: game.time, side: ny * cos - nx * sin, along: nx * cos + ny * sin, strength };
      const headingX = Math.cos(attacker.a), headingY = Math.sin(attacker.a);
      attacker.rearFlex = { at: game.time, side: nx * headingY - ny * headingX,
        along: -nx * headingX - ny * headingY, strength: strength * .76 };
      game.effects.push({ kind: 'hit', x: attacker.x + point.x, y: attacker.y + point.y,
        life: .49, max: .49 });
    };
    // Pick rear strikes before the constraint solver removes inward velocity at body contacts.
    if (game && p.team !== q.team && (!p.hit && !p.stun || !q.hit && !q.stun)) {
      let pStrike, qStrike;
      const strike = (attacker, part, nx, ny, best) => {
        if (part.type !== 'rear' || attacker.hit || attacker.stun) return best;
        const cos = Math.cos(attacker.a), sin = Math.sin(attacker.a);
        if (cos * nx + sin * ny >= -.27) return best;
        const point = part.points.reduce((far, point) => point.x * nx + point.y * ny > far.x * nx + far.y * ny ? point : far);
        const spin = attacker.turn * rearOffset(attacker.shape) * (cos * ny - sin * nx);
        const closing = attacker.vx * nx + attacker.vy * ny + spin + (attacker.boost ? 70 : 0);
        if (closing >= 24 && (!best || closing > best.closing)) return { nx, ny, closing, point };
        return best;
      };
      for (const [i, j] of rearPairs) {
        const a = pParts[i], b = qParts[j];
        const contact = polygonContact(a, b, q.x - p.x, q.y - p.y, CONTACT_GAP);
        if (!contact) continue;
        const { nx, ny } = contact;
        pStrike = strike(p, a, nx, ny, pStrike);
        qStrike = strike(q, b, -nx, -ny, qStrike);
      }
      if (pStrike) impulse(p, q, pStrike);
      if (qStrike) impulse(q, p, qStrike);
    }
    const pStartX = p.x, pStartY = p.y, qStartX = q.x, qStartY = q.y;
    const pShare = p.id === localId ? 1 : q.id === localId ? 0 : q.mass / (p.mass + q.mass);
    let moved = false;
    for (let iteration = 0; iteration < 5; iteration++) {
      let separated = false;
      for (const [i, j] of pairs) {
        const a = pParts[i], b = qParts[j];
        const contact = polygonContact(a, b, q.x - p.x, q.y - p.y, CONTACT_GAP);
        if (!contact) continue;
        separated = moved = true;
        const { nx, ny, depth } = contact;
        p.x -= nx * depth * pShare;
        p.y -= ny * depth * pShare;
        q.x += nx * depth * (1 - pShare);
        q.y += ny * depth * (1 - pShare);
        const closing = (p.vx - q.vx) * nx + (p.vy - q.vy) * ny;
        if (game && closing > 0) {
          if (closing > 36) {
            const squash = Math.min(.32, closing / 360);
            p.impact = Math.max(p.impact, squash);
            q.impact = Math.max(q.impact, squash);
          }
          p.vx -= nx * closing * pShare;
          p.vy -= ny * closing * pShare;
          q.vx += nx * closing * (1 - pShare);
          q.vy += ny * closing * (1 - pShare);
        }
      }
      if (!separated) break;
    }
    if (game && Math.hypot(p.x - pStartX, p.y - pStartY) + Math.hypot(q.x - qStartX, q.y - qStartY) > 4) {
      p.contactAt = q.contactAt = game.time;
    }
    return moved;
  }

  const pairs = [0, 1, 2].flatMap(i => [0, 1, 2].map(j => [i, j]));
  const rearPairs = pairs.filter(([i, j]) => i === 2 || j === 2);

  // The spring tails tuck into the rump at contact instead of keeping the solid models apart.
  function tailsToTuck(fighters) {
    const tucked = new Set();
    for (let i = 0; i < fighters.length; i++) for (let j = i + 1; j < fighters.length; j++) {
      const p = fighters[i], q = fighters[j];
      if (p.out || q.out) continue;
      const a = footprint(p.shape), b = footprint(q.shape), dx = q.x - p.x, dy = q.y - p.y;
      if (Math.abs(dx) > a.reach + b.reach || Math.abs(dy) > a.reach + b.reach) continue;
      const pParts = collisionParts(p, a), qParts = collisionParts(q, b);
      if (qParts.some(part => polygonContact(pParts[3], part, dx, dy, 1))) tucked.add(p.id);
      if (pParts.some(part => polygonContact(part, qParts[3], dx, dy, 1))) tucked.add(q.id);
    }
    return tucked;
  }

  function keepApart(fighters, passes = 6, game, localId) {
    for (let pass = 0; pass < passes; pass++) {
      let moved = false;
      for (let i = 0; i < fighters.length; i++) {
        for (let j = i + 1; j < fighters.length; j++) {
          if (resolve(fighters[i], fighters[j], game, localId)) moved = true;
        }
      }
      if (!moved || fighters.length < 3) break;
    }
  }

  function botInput(game, q, p, index) {
    const d = distance(p, q);
    const bracket = game.bracket || 0;
    const rhythm = Math.sin(game.time * (2.5 + bracket * .23) + index * .63);
    const tangent = Math.cos(game.time * 3.6 + index) * (rhythm < -.1 ? 82 : 18 + bracket * 22);
    const botAngle = Math.atan2(p.y - q.y, p.x - q.x);
    const botSpeed = rhythm > -.52 || outside(game.arena, q.x, q.y, .81) ? .70 + bracket * .08 : -.5;
    const rest = !q.exhausted && q.stamina < 2.5 && rhythm < .42;
    const rearAngle = angle(botAngle - q.a - Math.PI);
    const useFart = q.fart && d < 133 && Math.abs(rearAngle) < .85 && game.time >= 1.6 + index * .16;
    const useSpin = !q.boostWait && d < 147 && !outside(game.arena, q.x, q.y, .89) &&
      game.time >= .75 + index * .34 && (!q.fart || !useFart);
    const aim = botAngle + Math.atan2(tangent, Math.max(d, 30));
    return { x: rest ? 0 : Math.cos(aim) * botSpeed, y: rest ? 0 : Math.sin(aim) * botSpeed,
      boost: !rest && useSpin, fart: useFart };
  }

  function updateMatch(game, inputs, dt) {
    if (game.result) return;
    game.time += dt;
    const active = game.fighters.filter(pig => !pig.out);
    const controls = active.map((p, i) => {
      const foes = active.filter(q => p.team !== q.team);
      const target = p.bot && foes.reduce((near, q) => !near || distance(p, q) < distance(p, near) ? q : near, null);
      return { p, foes, input: target ? botInput(game, p, target, i) : inputs[p.id] || {} };
    });
    for (const { p, foes, input } of controls) {
      if (input.boost && !p.stun && p.stamina > 0 && !p.exhausted && !p.boostWait) {
        p.boost = SPIN_SECONDS;
        p.boostWait = SPIN_SECONDS + SPIN_COOLDOWN;
      }
      if (input.fart && !p.exhausted && p.stamina > 0) fart(p, foes, game.effects);
    }
    for (const { p, input } of controls) {
      const protectedTime = clamp((p.frenzyUntil || 0) - (game.time - dt), 0, dt);
      steer(p, input, dt, dt - protectedTime);
    }
    keepApart(active, 12, game);
    for (const p of active) {
      p.stun = p.stun > dt + 1e-9 ? p.stun - dt : 0;
      if (!bodyOutside(game.arena, p)) continue;
      p.out = true;
      p.outAt = game.time;
      if (p.lastHit && game.time - p.lastHit.time < 3) {
        const attacker = game.fighters.find(q => q.id === p.lastHit.id);
        if (attacker) {
          attacker.ko++;
          if (eligibleForFrenzy(game, attacker) && !attacker.out && !frenzyActive(game, attacker)) {
            attacker.frenzyHits = (attacker.frenzyHits || []).filter(time => game.time - time <= 10);
            attacker.frenzyHits.push(game.time);
            if (attacker.frenzyHits.length >= 3) {
              attacker.frenzyUntil = game.time + 3;
              attacker.frenzyHits = [];
            }
          }
        }
      }
    }
    for (const e of game.effects) e.life -= dt;
    game.effects = game.effects.filter(e => e.life > 0);
    const survivingTeams = new Set(active.filter(p => !p.out).map(p => p.team));
    if (survivingTeams.size <= 1) {
      const finalists = active.length ? active : game.fighters;
      // If all finalists fall in the same step, the closest one to the arena center wins.
      const distanceFromCenter = p => Math.hypot(p.x / (game.arena.widthScale || 1), p.y);
      const last = finalists.reduce((best, pig) => {
        const difference = distanceFromCenter(pig) - distanceFromCenter(best);
        return difference < 0 || (difference === 0 && pig.ko > best.ko) ? pig : best;
      });
      const team = survivingTeams.values().next().value ?? last.team;
      game.result = { team, winner: team === 0 ? 'player' : 'bot', reason: 'ring' };
    }
  }

  function update(game, input, dt) {
    updateMatch(game, { player: input }, dt);
  }

  globalThis.OngEngine = { R, STEP, STUN_SECONDS, SPIN_SECONDS, SPIN_COOLDOWN, SCULPT_POINTS, DEFAULT_SHAPE, OUTFITS, CROWNS, MODES, COLORS, COATS, MARKS, WEIGHT_FLOOR,
    clamp, angle, distance, stats, weight, cupWear, parts, create, createMatch, predictMotion, update, updateMatch, nextArena, outside, bodyOutside,
    rearContour, rearOffset, validOutline, eligibleForFrenzy, frenzyActive, PIG_SCALE, cheekNotch, tailPosition, footprint, keepApart, tailsToTuck, applyMatchCoats, rumpSpring, teamLabel };
})();
