// The simulation uses arena units and seconds, independent of canvas pixels.
(() => {
  const R = 264;
  const STUN_SECONDS = 1;
  const SCULPT_POINTS = 32;
  const TAU = 2 * Math.PI;
  const DEFAULT_SHAPE = { length: 1, width: 1, curl: 1, color: '#f6a1ae' };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const stats = (profile) => ({
    stamina: 18 + profile.stamina * 2,
    mass: 10 + profile.mass
  });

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
    const options = arenas.filter(arena => arena !== previous);
    return options[Math.floor(random() * options.length)];
  }

  function outside(arena, x, y, scale = 1) {
    let inside = false;
    const points = arena.points;
    x /= scale;
    y /= scale;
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
  function rearContour(shape) {
    const r = 25 * shape.width;
    return contourSamples.map((a, i) => {
      const radius = r / Math.hypot(Math.cos(a) / .83, Math.sin(a) / .92);
      const pull = shape.clay?.[i];
      return { ...polar(radius + (Number.isFinite(pull) ? clamp(pull, -10, 17) : 0), a), a };
    });
  }

  function rearRadius(shape) {
    const base = 25 * shape.width;
    if (!shape.clay?.some(Boolean)) return base;
    // Cover the whole deformed outline, including the small impact animation.
    return Math.max(base, ...rearContour(shape).map(p => Math.hypot(p.x, p.y) * 1.08 + 1.4));
  }

  function pig(x, a, shape, stamina, mass) {
    return { x, y: 0, vx: 0, vy: 0, a, shape, rearRadius: rearRadius(shape), stamina, maxStamina: stamina,
      mass, stun: 0, fart: true, hit: 0, wobble: 0, boost: 0, boostWait: 0, trail: [] };
  }

  function create(profile, bracket = 0, arena = arenas[0]) {
    const { stamina, mass } = stats(profile);
    const game = {
      time: 0, result: null, effects: [], arena,
      player: pig(-87, Math.PI, { ...profile.shape },
        stamina * profile.energy / 100, mass * (.7 + profile.balance / 333.33)),
      bot: pig(87, 0, { length: 1.04, width: 1.03, curl: 1.5, color: '#f4cd79' },
        21 + bracket, 10 + bracket * .65),
      bracket
    };
    game.bot.y = bracket * -37;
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

  function steer(p, input, dt) {
    p.hit = Math.max(0, p.hit - dt);
    p.wobble *= Math.exp(-7 * dt);
    p.boost = Math.max(0, p.boost - dt);
    p.boostWait = Math.max(0, p.boostWait - dt);
    const x = input.x || 0, y = input.y || 0, magnitude = Math.hypot(x, y);
    if (!p.stun && p.stamina > 0) {
      if (magnitude > .04) {
        const face = Math.atan2(y, x) + Math.PI;
        if (!input.spin) p.a += clamp(angle(face - p.a), -23 * dt, 23 * dt);
        const speed = Math.min(1, magnitude) * (p.boost ? 1.45 : 1);
        p.vx += x / magnitude * 940 * speed * dt;
        p.vy += y / magnitude * 940 * speed * dt;
        p.stamina = Math.max(0, p.stamina - dt);
        p.wobble = Math.max(p.wobble, .24);
      }
      if (input.spin) {
        p.a += 10 * dt;
        p.stamina = Math.max(0, p.stamina - dt * .45);
        p.wobble = .75;
      }
    }
    const friction = Math.exp(-5 * dt);
    p.vx *= friction;
    p.vy *= friction;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.boost || (input.spin && !p.stun && p.stamina > 0)) {
      p.trail.push({ x: p.x, y: p.y });
      if (p.trail.length > 13) p.trail.shift();
    } else if (p.trail.length) p.trail.shift();
  }

  function fart(p, q, effects) {
    if (!p.fart || p.stun) return;
    p.fart = false;
    const rear = parts(p)[2];
    const a = p.a + Math.PI;
    const effect = { kind: 'fart', x: rear.x, y: rear.y, a, life: .68, max: .68 };
    effects.push(effect);
    const hits = parts(q).some((part) => {
      const d = distance(rear, part);
      return d <= 145 + part.r &&
        Math.abs(angle(Math.atan2(part.y - rear.y, part.x - rear.x) - a)) <= .75;
    });
    if (hits) q.stun = STUN_SECONDS;
  }

  function resolve(p, q, effects) {
    const gap = 5;
    const pParts = parts(p), qParts = parts(q);
    const impulse = (attacker, defender, nx, ny, closing, from) => {
      if (attacker.hit || attacker.stun || attacker.stamina <= 0 || closing < 24) return;
      const push = (125 + closing * .94) * 10 / defender.mass * (attacker.boost ? 1.34 : 1);
      defender.vx += nx * push;
      defender.vy += ny * push;
      attacker.hit = .24;
      attacker.wobble = defender.wobble = 1;
      effects.push({ kind: 'hit', x: from.x + nx * from.r, y: from.y + ny * from.r,
        life: .49, max: .49 });
    };
    for (const a of pParts) for (const b of qParts) {
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      if (d > a.r + b.r + gap + 1) continue;
      const nx = d > .001 ? dx / d : 1, ny = d > .001 ? dy / d : 0;
      const pClosing = p.vx * nx + p.vy * ny;
      const qClosing = -q.vx * nx - q.vy * ny;
      if (a.type === 'rear' && Math.cos(p.a) * nx + Math.sin(p.a) * ny < -.27) {
        impulse(p, q, nx, ny, pClosing + (p.boost ? 70 : 0), a);
      }
      if (b.type === 'rear' && Math.cos(q.a) * nx + Math.sin(q.a) * ny > .27) {
        impulse(q, p, -nx, -ny, qClosing + (q.boost ? 70 : 0), b);
      }
    }
    for (let iteration = 0; iteration < 7; iteration++) {
      for (const [i, j] of pairs) {
        const a = parts(p)[i], b = parts(q)[j];
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        const overlap = a.r + b.r + gap - d;
        if (overlap <= 0) continue;
        const nx = d > .001 ? dx / d : 1, ny = d > .001 ? dy / d : 0;
        const pShare = q.mass / (p.mass + q.mass);
        p.x -= nx * overlap * pShare;
        p.y -= ny * overlap * pShare;
        q.x += nx * overlap * (1 - pShare);
        q.y += ny * overlap * (1 - pShare);
        const closing = (p.vx - q.vx) * nx + (p.vy - q.vy) * ny;
        if (closing > 0) {
          p.vx -= nx * closing * pShare;
          p.vy -= ny * closing * pShare;
          q.vx += nx * closing * (1 - pShare);
          q.vy += ny * closing * (1 - pShare);
        }
      }
    }
  }

  const pairs = [0, 1, 2].flatMap(i => [0, 1, 2].map(j => [i, j]));

  function update(game, input, dt) {
    if (game.result) return;
    game.time += dt;
    const p = game.player, q = game.bot;
    const d = distance(p, q);
    const rhythm = Math.sin(game.time * (2.5 + game.bracket * .23));
    const tangent = Math.cos(game.time * 3.6) * (rhythm < -.1 ? 82 : 18 + game.bracket * 22);
    const botAngle = Math.atan2(p.y - q.y, p.x - q.x);
    const botSpeed = rhythm > -.52 || outside(game.arena, q.x, q.y, .81) ? .70 + game.bracket * .08 : -.5;
    const aim = botAngle + Math.atan2(tangent, Math.max(d, 30));
    if (input.boost && !p.stun && p.stamina > 0 && !p.boostWait) {
      p.boost = .65;
      p.boostWait = 1.2;
    }
    if (input.fart) fart(p, q, game.effects);
    if (game.time > 5 - game.bracket * 1.5 && d < 126 && rhythm > .7) fart(q, p, game.effects);
    steer(p, input, dt);
    steer(q, { x: Math.cos(aim) * botSpeed, y: Math.sin(aim) * botSpeed }, dt);
    resolve(p, q, game.effects);
    for (const pig of [p, q]) pig.stun = pig.stun > dt + 1e-9 ? pig.stun - dt : 0;
    for (const e of game.effects) e.life -= dt;
    game.effects = game.effects.filter(e => e.life > 0);
    const pEdge = outside(game.arena, p.x, p.y), qEdge = outside(game.arena, q.x, q.y);
    if (pEdge || qEdge) {
      game.result = { winner: pEdge && qEdge ? 'draw' : qEdge ? 'player' : 'bot', reason: 'ring' };
    } else if (game.time >= 40) {
      game.result = { winner: 'draw', reason: 'time' };
    }
  }

  globalThis.OngEngine = { R, STUN_SECONDS, SCULPT_POINTS, DEFAULT_SHAPE, clamp, angle,
    distance, stats, parts, create, update, nextArena, outside, rearContour, rearOffset };
})();
