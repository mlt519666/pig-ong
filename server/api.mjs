import { identityHmac } from './identity-providers.mjs';

const ONLINE_SESSION = 'ong_session';
const HTTPS_SESSION = '__Host-ong-session';
const MATCH_WAIT = 4000;
const PRACTICE_WAIT = 1400;
const MATCH_LIVE = 5000;
const ROOM_LIFE = 90 * 60 * 1000;
const SESSION_LIFE = 7 * 24 * 60 * 60 * 1000;
const WIN_FEED = 2;
const encoder = new TextEncoder();
const hex = (bytes) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const matchId = /^[a-f0-9]{24}$/;
export const ECS_LIVE_PREFIX = 'ec5b1204';

export async function ecsLiveSignature(key, action, id, at, token, body) {
  return identityHmac(key, JSON.stringify(['ecs-live', action, id, at, token, await digest(body)]));
}

export async function signLiveRoomTicket(secret, id, accountId, expires, sessionToken = '') {
  return identityHmac(secret, JSON.stringify(['live-room', id, accountId, expires, sessionToken]));
}

export async function verifyLiveRoomTicket(secret, id, ticket, sessionToken = '', now = Date.now()) {
  if (!secret || typeof ticket !== 'string') return null;
  const match = /^([a-f0-9]{24})[.](\d{13})[.]([a-f0-9]{64})$/.exec(ticket);
  if (!match || Number(match[2]) <= now) return null;
  return equalHash(match[3], await signLiveRoomTicket(secret, id, match[1], match[2], sessionToken)) ? match[1] : null;
}

function response(value, status = 200, headers = {}) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...headers } });
}

function inputText(value) {
  return typeof value === 'string' ? value.trim().normalize('NFKC') : '';
}

function normalizePhone(value) {
  const phone = inputText(value).replace(/[ -]/g, '');
  const local = phone.startsWith('+86') ? phone.slice(3) : phone;
  return /^1[3-9]\d{9}$/.test(local) ? '+86' + local : '';
}

function profile(row, chinaDay) {
  const stamina = row.stamina_level ?? 1;
  const mass = row.mass_level ?? 1;
  return {
    id: row.id, name: row.display_name, shape: JSON.parse(row.shape),
    feed: row.feed, rings: row.rings, tutorialSeen: !!row.tutorial_seen,
    giftsReceived: row.gifts_received ?? 0,
    level: Math.max(row.pig_level ?? 1, stamina, mass),
    stamina, mass, energy: 100,
    balance: row.balance ?? 100,
    wearCents: row.wear_cents ?? 0,
    ...(chinaDay === undefined ? {} : { dailyClaimed: (row.daily_claim_day ?? 0) >= chinaDay })
  };
}

function safeShape(input, E) {
  const num = (value, lo, hi) => Number.isFinite(value) ? E.clamp(value, lo, hi) : 1;
  const shape = {
    length: num(input?.length, .8, 1.45), width: num(input?.width, .8, 1.38),
    curl: num(input?.curl, .5, 2.3),
    color: typeof input?.color === 'string' && /^#[0-9a-f]{6}$/i.test(input.color) ? input.color : E.DEFAULT_SHAPE.color
  };
  if (Array.isArray(input?.clay) && input.clay.length === E.SCULPT_POINTS) {
    shape.clay = input.clay.map(value => Number.isFinite(value) ? E.clamp(value, -10, 17) : 0);
  }
  if (E.validOutline(input?.outline)) shape.outline = input.outline;
  if (Object.hasOwn(E.OUTFITS, input?.outfit)) shape.outfit = input.outfit;
  if (input?.crown === true) shape.crown = 'gold';
  else if (Object.hasOwn(E.CROWNS, input?.crown)) shape.crown = input.crown;
  return shape;
}

async function passwordHash(password, salt, iterations, pepper) {
  const material = pepper
    ? await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', encoder.encode(pepper),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), encoder.encode(password))
    : encoder.encode(password);
  const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256',
    salt: encoder.encode(salt), iterations }, key, 256));
}

function equalHash(actual, expected) {
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

function sessionCookie(request, value, age) {
  const https = new URL(request.url).protocol === 'https:';
  const settings = https ? '; SameSite=None; Secure; Partitioned' : '; SameSite=Strict';
  return (https ? HTTPS_SESSION : ONLINE_SESSION) + '=' + value + '; Path=/; HttpOnly; Max-Age=' + age + settings;
}

function sanitizeInput(input) {
  const unit = (v) => Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
  return { x: unit(input?.x), y: unit(input?.y), spin: input?.spin === true,
    fart: input?.fart === true, boost: input?.boost === true };
}

function publicMatch(game, compact = false) {
  return { fighters: game.fighters.map(({ lastHit, frenzyHits, shape, ...pig }) =>
    compact ? pig : { ...pig, shape }), arena: game.arena, time: game.time,
    duration: game.duration, paused: !!game.paused, result: game.result, effects: game.effects, modeKey: game.modeKey };
}

async function saveMatchResult(db, room) {
  const { game } = room.state;
  const humans = game.fighters.filter(pig => !pig.bot);
  room.state.rewards = Object.fromEntries(humans.filter(pig => pig.team === game.result.team)
    .map(pig => [pig.id, WIN_FEED]));
  await db.batch([
    ...humans.map(pig => db.prepare("INSERT OR IGNORE INTO payouts(room_id,account_id,feed,rings) " +
      "SELECT id,?,?,? FROM rooms WHERE id=? AND status='active'")
      .bind(pig.id, room.state.rewards[pig.id] || 0, pig.ko, room.id)),
    db.prepare("UPDATE rooms SET state=?,status='done',revision=revision+1 WHERE id=? AND status='active'")
      .bind(JSON.stringify(room.state), room.id)
  ]);
}

function advanceBattle(E, state, accountId, control, now, leaving) {
  if (state.game.paused && !leaving) {
    state.clock = now;
    return;
  }
  if (leaving) state.game.paused = false;
  if (leaving) {
    const pig = state.game.fighters.find(fighter => fighter.id === accountId);
    if (pig) { pig.out = true; pig.withdrew = true; }
  }
  state.game.duration = null;
  const previous = accountId && state.inputs[accountId];
  const clock = Math.max(now, state.clock);
  const elapsed = Math.min(.6, (clock - state.clock) / 1000);
  // The command received now applies to the next interval. Edges survive zero-step requests.
  const inputs = Object.fromEntries(Object.entries(state.inputs)
    .filter(([, saved]) => clock - saved.at < 480)
    .map(([id, saved]) => [id, saved.control]));
  state.acc = Math.min(.62, state.acc + elapsed);
  let advanced = false;
  if (leaving && state.acc < E.STEP) state.acc = E.STEP;
  while (state.acc >= E.STEP && !state.game.result) {
    E.updateMatch(state.game, inputs, E.STEP);
    state.acc -= E.STEP;
    if (!advanced) {
      for (const saved of Object.values(state.inputs)) {
        saved.control.fart = saved.control.boost = false;
      }
    }
    advanced = true;
  }
  if (leaving && !state.game.result && state.game.fighters.every(pig => pig.bot || pig.withdrew)) {
    const survivor = state.game.fighters.find(pig => pig.bot && !pig.out);
    if (survivor) state.game.result = { team: survivor.team, winner: 'bot', reason: 'withdrawal' };
  }
  if (accountId) {
    control.fart ||= !advanced && previous?.control.fart === true;
    control.boost ||= !advanced && previous?.control.boost === true;
    state.inputs[accountId] = { at: clock, control };
  }
  state.clock = clock;
}

export class LiveRoom {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.context = ctx;
    this.db = env.DB;
    this.room = null;
    this.loading = null;
    this.settling = null;
    this.checkpointAt = 0;
    this.checkpointInterval = 2000;
    this.finishedAt = 0;
    this.sockets = new Map();
    this.recentCues = new Map();
    this.cueSequence = 0;
    this.ticking = false;
    this.timer = null;
  }

  stop(reason = '') {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const socket of [...this.sockets.keys()]) {
      try { socket.close(1000, reason); } catch {}
    }
    this.sockets.clear();
  }

  async load(id, accountId) {
    const room = await this.db.prepare("SELECT r.* FROM rooms r JOIN room_members m ON m.room_id=r.id " +
      "WHERE r.id=? AND m.account_id=? AND r.created_at>?").bind(id, accountId, Date.now() - ROOM_LIFE).first();
    if (!room || room.status === 'waiting') return room;
    const checkpoint = room.status === 'active' && await this.storage.get('game');
    this.room = { id, kind: room.kind, createdAt: room.created_at, done: room.status === 'done',
      state: checkpoint?.state ?? JSON.parse(room.state) };
    this.checkpointAt = checkpoint?.at ?? 0;
    globalThis.OngEngine.applyMatchCoats(this.room.state.game, room.kind);
    return this.room;
  }

  async settle(room) {
    await saveMatchResult(this.db, room);
    room.done = true;
    this.finishedAt = Date.now();
  }

  async sync(room, now) {
    if (room.state.game.result) {
      this.settling ||= this.settle(room).finally(() => { this.settling = null; });
      await this.settling;
    } else if (now - this.checkpointAt >= 2000) {
      const first = !this.checkpointAt;
      this.checkpointAt = now;
      await this.storage.put('game', { at: now, state: structuredClone(room.state) });
      if (first) await this.storage.setAlarm(room.createdAt + ROOM_LIFE);
    }
  }

  applyStreamInput(room, session, now) {
    const packet = session.pending;
    if (!packet) return;
    session.pending = null;
    session.last = now;
    session.burst = 0;
    session.echo = packet.echo;
    advanceBattle(globalThis.OngEngine, room.state, session.accountId, packet.control, now, false);
  }

  async broadcast(room) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (!room.done) {
        const now = Date.now();
        // A relay can deliver several inputs together. Use the latest direction and retain skill taps.
        for (const session of this.sockets.values()) this.applyStreamInput(room, session, now);
        if (!room.state.game.result) advanceBattle(globalThis.OngEngine, room.state, null, null, now, false);
        if (room.state.game.result) await this.sync(room, now);
      }
      const frame = publicMatch(room.state.game, true);
      if (!room.done && room.kind !== 'friends') frame.result = null;
      const step = globalThis.OngEngine.STEP;
      // Keep cues through a short gap so a skipped frame does not lose the impact or its sound.
      for (const effect of frame.effects) {
        const at = Math.round((frame.time - effect.max + effect.life) / step) * step;
        const key = [effect.kind, at, effect.x, effect.y].join(':');
        if (!this.recentCues.has(key)) {
          const { life, ...cue } = effect;
          this.recentCues.set(key, { cue: { ...cue, at }, sequence: ++this.cueSequence });
        }
      }
      for (const [key, { cue }] of this.recentCues) if (cue.at + 2.5 < frame.time) this.recentCues.delete(key);
      while (this.recentCues.size > 64) this.recentCues.delete(this.recentCues.keys().next().value);
      const fullFrames = new Map();
      const motionFrames = new Map();
      for (const [socket, session] of this.sockets) {
        if (socket.readyState !== 1 || socket.bufferedAmount > 32_768) continue;
        let payload;
        const earlyResult = room.kind === 'friends' && session.asyncResult;
        const visibleFrame = !room.done && !earlyResult ? { ...frame, result: null } : frame;
        if (session.motion) {
          const cursor = session.sentCueSequence || 0;
          const cacheKey = cursor + ':' + Number(earlyResult);
          if (!motionFrames.has(cacheKey)) {
            const cues = [...this.recentCues.values()].flatMap(({ cue, sequence }) => sequence > cursor ? [cue] : []);
            motionFrames.set(cacheKey, JSON.stringify({ ...visibleFrame, arena: undefined, cues: cues.length ? cues : undefined }));
          }
          payload = motionFrames.get(cacheKey);
        } else {
          if (!fullFrames.has(earlyResult)) fullFrames.set(earlyResult, JSON.stringify(visibleFrame));
          payload = fullFrames.get(earlyResult);
        }
        const meta = JSON.stringify({ kind: room.kind, reward: room.state.rewards[session.accountId] || 0, echo: session.echo,
          ...(earlyResult && frame.result ? { settlementPending: !room.done } : {}) });
        socket.send('{"game":' + payload + ',' + meta.slice(1));
        session.sentCueSequence = this.cueSequence;
        if (room.done && Date.now() - this.finishedAt > 2000) socket.close(1000, 'finished');
      }
      if (!room.done && !room.state.game.result && Date.now() - this.checkpointAt >= (this.checkpointInterval || 2000)) {
        const checkpoint = this.sync(room, Date.now()).catch(() => { this.checkpointAt = 0; });
        this.context.waitUntil?.(checkpoint);
      }
    } catch {
      for (const socket of this.sockets.keys()) socket.close(1011, 'sync failed');
    } finally {
      this.ticking = false;
    }
  }

  connect(room, accountId, motion = false) {
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.attach(server, room, accountId, motion);
    return new Response(null, { status: 101, webSocket: client });
  }

  attach(server, room, accountId, motion, asyncResult = false) {
    const session = { accountId, motion, asyncResult, last: 0, echo: null, pending: null, burst: 0 };
    this.sockets.set(server, session);
    if (!this.timer) this.timer = setInterval(() => this.broadcast(room), 40);
    server.addEventListener('message', event => {
      if (room.done || room.state.game.result || typeof event.data !== 'string' || event.data.length > 1024) return;
      const now = Date.now();
      const ready = now - session.last >= 24;
      if (!ready && session.burst >= 12) return;
      try {
        const input = JSON.parse(event.data);
        if (!input || typeof input !== 'object') return;
        const control = sanitizeInput(input);
        control.fart ||= session.pending?.control.fart === true;
        control.boost ||= session.pending?.control.boost === true;
        session.pending = { control, echo: Number.isFinite(input.sentAt) ? input.sentAt : null };
        if (ready) this.applyStreamInput(room, session, now);
        else session.burst++;
      } catch { /* Ignore malformed input packets. */ }
    });
    const disconnect = () => {
      this.sockets.delete(server);
      if (!this.sockets.size) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
    server.addEventListener('close', disconnect);
    server.addEventListener('error', disconnect);
  }

  update(room, accountId, body, action, now) {
    if (!room.done && !room.state.game.result)
      advanceBattle(globalThis.OngEngine, room.state, accountId, sanitizeInput(body), now, action === 'leave');
  }

  snapshot(room, accountId, compact, asyncResult = false) {
    const game = publicMatch(room.state.game, compact);
    if (!room.done && !(room.kind === 'friends' && asyncResult)) game.result = null;
    return { game, kind: room.kind, reward: room.state.rewards[accountId] || 0,
      ...(room.kind === 'friends' && asyncResult && game.result ? { settlementPending: !room.done } : {}) };
  }

  async pauseCup(room, paused, now) {
    if (room.done || room.kind !== 'cup' || room.state.game.fighters.filter(pig => !pig.bot).length !== 1)
      return response({ error: '仅限单人大赛暂停。' }, 409);
    room.state.game.paused = paused;
    room.state.clock = now;
    room.state.inputs = {};
    for (const session of this.sockets.values()) session.pending = null;
    this.checkpointAt = now;
    await this.storage.put('game', { at: now, state: structuredClone(room.state) });
    await this.storage.setAlarm(room.createdAt + ROOM_LIFE);
    return response({ ok: true, paused });
  }

  async fetch(request) {
    const id = new URL(request.url).pathname.slice(1);
    const upgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
    const { accountId, action, body } = upgrade
      ? { accountId: request.headers.get('X-Room-Account') } : await request.json();
    if (!this.room) {
      this.loading ||= this.load(id, accountId).finally(() => { this.loading = null; });
      const loaded = await this.loading;
      if (!this.room) return response({ error: loaded?.status === 'waiting' ? '比赛还未开始。' : '房间不存在或你尚未加入。' },
        loaded?.status === 'waiting' ? 409 : 404);
    }
    const room = this.room, now = Date.now();
    if (now - room.createdAt > ROOM_LIFE) return response({ error: '房间已过期。' }, 404);
    if (!room.state.game.fighters.some(pig => pig.id === accountId && !pig.bot))
      return response({ error: '你尚未加入这个房间。' }, 403);

    if (action === 'pause') return this.pauseCup(room, body.paused === true, now);
    if (upgrade) return room.done ? response({ error: '比赛已结束。' }, 409)
      : this.connect(room, accountId, request.headers.get('X-Room-Format') === 'motion');
    if (!room.done) {
      this.update(room, accountId, body, action, now);
      await this.sync(room, now);
    }
    if (action === 'leave') {
      await this.db.prepare('DELETE FROM matchmaking WHERE account_id=? AND room_id=?').bind(accountId, id).run();
      return response({ ok: true });
    }
    return response({ game: publicMatch(room.state.game, body.compact === true), kind: room.kind,
      reward: room.state.rewards[accountId] || 0 });
  }

  async alarm() {
    await this.storage.deleteAll();
  }
}

export function createApi(engine, options = {}) {
  const E = engine;
  const defaultIterations = options.iterations ?? 600_000;
  return async function api(request, db, pepper = '', legacyPeppers = {}, ecsProofKey = '', identity = {}, liveRooms = null,
      ecsLiveKey = '', ecsLiveEnabled = true) {
    const url = new URL(request.url);
    const route = url.pathname.slice(5).split('/');
    const method = request.method;
    const now = Date.now();
    const chinaDay = Math.floor((now + 8 * 60 * 60_000) / 86_400_000);
    const phoneEnabled = Boolean(identity.sendSms && identity.otpKey);
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    const statement = (sql, ...args) => db.prepare(sql).bind(...args);
    const one = (sql, ...args) => statement(sql, ...args).first();
    const all = async (sql, ...args) => (await statement(sql, ...args).all()).results;
    const run = (sql, ...args) => statement(sql, ...args).run();
    function credentialPepper(origin) {
      if (!origin) return pepper;
      if (Object.hasOwn(legacyPeppers, origin) && typeof legacyPeppers[origin] === 'string') return legacyPeppers[origin];
      fail(503, '旧站账号服务暂不可用，请稍后再试。');
    }
    async function verifyEcsProof(kind, values) {
      const proof = request.headers.get('x-ong-ecs-proof') || '';
      const match = /^(\d{13})\.([a-f0-9]{64})$/.exec(proof);
      if (!ecsProofKey || !match || Math.abs(now - Number(match[1])) > 30_000) return false;
      const key = await crypto.subtle.importKey('raw', encoder.encode(ecsProofKey),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const signature = await crypto.subtle.sign('HMAC', key,
        encoder.encode(JSON.stringify([kind, ...values, Number(match[1])])));
      return equalHash(hex(signature), match[2]);
    }
    const cookies = (request.headers.get('cookie') || '').split(';').map(part => part.trim());
    const findCookie = name => cookies.find(part => part.startsWith(name + '='))?.slice(name.length + 1);
    const legacyCookie = findCookie(ONLINE_SESSION);
    const bearer = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization') || '')?.[1];
    const cookie = bearer || findCookie(HTTPS_SESSION) || legacyCookie;
    const newRoomId = () => ecsLiveKey && ecsLiveEnabled ? ECS_LIVE_PREFIX + randomHex(8) : randomHex(12);
    function rateLimit(bucket, windowMs) {
      const slot = Math.floor(now / windowMs);
      return statement("INSERT INTO auth_limits(bucket,slot,attempts) VALUES (?,?,1) " +
        "ON CONFLICT(bucket) DO UPDATE SET slot=excluded.slot, " +
        "attempts=CASE WHEN auth_limits.slot=excluded.slot THEN auth_limits.attempts+1 ELSE 1 END RETURNING attempts", bucket, slot);
    }
    function enforceLimit(attempt, max) {
      if (attempt.attempts > max) fail(429, '操作太频繁，请稍后再试。');
    }
    async function limit(bucket, max, windowMs) {
      enforceLimit(await rateLimit(bucket, windowMs).first(), max);
    }
    async function user() {
      if (!/^[a-f0-9]{64}$/.test(cookie || '')) return null;
      return one(`SELECT a.* FROM sessions s JOIN accounts a ON a.id=s.account_id
        WHERE s.token_hash=? AND s.expires_at>?`, await digest(cookie), now);
    }
    async function ecsLive() {
      const [, id, action] = route;
      if (!ecsLiveKey || method !== 'POST' || !matchId.test(id || '') || route.length !== 3) fail(404, '找不到服务。');
      const proof = /^(\d{13})\.([a-f0-9]{64})$/.exec(request.headers.get('x-ong-live-proof') || '');
      if (!proof || Math.abs(now - Number(proof[1])) > 30_000) fail(403, '对战服务校验失败。');
      const raw = await requestText(request, 128 * 1024);
      if (!equalHash(proof[2], await ecsLiveSignature(ecsLiveKey, action, id, proof[1], bearer || '', raw)))
        fail(403, '对战服务校验失败。');
      if (!id.startsWith(ECS_LIVE_PREFIX)) fail(421, '此房间使用原联机服务。');
      if (action === 'authorize') {
        if (!bearer) fail(401, '请先登录。');
        const room = await one(`SELECT r.*,s.account_id,s.expires_at FROM sessions s
          JOIN room_members m ON m.account_id=s.account_id JOIN rooms r ON r.id=m.room_id
          WHERE s.token_hash=? AND s.expires_at>? AND r.id=? AND r.created_at>?`,
        await digest(bearer), now, id, now - ROOM_LIFE);
        if (!room) fail(403, '登录已过期或你尚未加入这个房间。');
        if (room.status === 'waiting') fail(409, '比赛还未开始。');
        return response({ id, accountId: room.account_id, expiresAt: room.expires_at, kind: room.kind,
          createdAt: room.created_at, done: room.status === 'done', state: JSON.parse(room.state) });
      }
      if (action === 'leave') {
        const { accountId } = JSON.parse(raw);
        if (!matchId.test(accountId || '')) fail(400, '账号无效。');
        await run('DELETE FROM matchmaking WHERE account_id=? AND room_id=?', accountId, id);
        return response({ ok: true });
      }
      if (action === 'settle') {
        const state = JSON.parse(raw);
        const current = await one('SELECT status,state FROM rooms WHERE id=?', id);
        if (!current || current.status === 'waiting' || !state.game?.result) fail(409, '房间无法结算。');
        if (JSON.parse(current.state).started !== state.started) fail(409, '该回合已结束。');
        if (current.status === 'done') return response({ ok: true, rewards: JSON.parse(current.state).rewards });
        await saveMatchResult(db, { id, state });
        return response({ ok: true, rewards: state.rewards });
      }
      fail(404, '找不到服务。');
    }
    async function session(account, status, client, clearedBucket = '') {
      const token = randomHex(32);
      const store = statement("INSERT INTO sessions SELECT ?,id,? FROM accounts WHERE id=? AND password_hash=?",
        await digest(token), now + SESSION_LIFE, account.id, account.password_hash);
      const saved = clearedBucket
        ? (await db.batch([store, statement('DELETE FROM auth_limits WHERE bucket=?', clearedBucket)]))[0]
        : await store.run();
      if (!saved.meta.changes) fail(409, '账号设置已变化，请重新登录。');
      const me = { ...profile(account, chinaDay), phoneBound: !!account.phone };
      if (['wechat', 'h5'].includes(client) && url.protocol === 'https:') return response({ me, token }, status);
      return response({ me }, status, { 'Set-Cookie': sessionCookie(request, token, SESSION_LIFE / 1000) });
    }
    async function smsIssue(body, me) {
      if (!phoneEnabled) fail(503, '短信服务尚未配置。');
      const phone = normalizePhone(body.phone);
      const purpose = body.purpose;
      if (!phone || !['login', 'register', 'reset', 'bind'].includes(purpose)) fail(400, '请输入有效的手机号。');
      if (purpose === 'bind' && !me) fail(401, '请先登录。');
      const tag = await identityHmac(identity.otpKey, phone);
      await limit('sms-ip:' + await digest(ip), 12, 60 * 60_000);
      await limit('sms-day:' + tag, 7, 24 * 60 * 60_000);
      await limit('sms-minute:' + tag, 1, 60_000);
      const existing = await one('SELECT id FROM accounts WHERE phone=?', phone);
      if ((existing && ['register', 'bind'].includes(purpose)) || (!existing && ['login', 'reset'].includes(purpose)))
        return response({ ok: true });
      const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => Math.floor(byte * 10 / 256)).join('');
      const hash = await identityHmac(identity.otpKey, JSON.stringify([phone, purpose, purpose === 'bind' ? me.id : '', code]));
      await run(`INSERT INTO sms_challenges(phone,purpose,code_hash,expires_at,attempts) VALUES (?,?,?,?,0)
        ON CONFLICT(phone,purpose) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0`,
      phone, purpose, hash, now + 5 * 60_000);
      try { await identity.sendSms(phone, code); } catch {
        await run('DELETE FROM sms_challenges WHERE phone=? AND purpose=? AND code_hash=?', phone, purpose, hash);
        fail(502, '短信暂时发不出去，请稍后再试。');
      }
      return response({ ok: true });
    }
    async function consumeSms(value, purpose, code, accountId = '') {
      if (!phoneEnabled) fail(503, '短信服务尚未配置。');
      const phone = normalizePhone(value);
      if (!phone || typeof code !== 'string' || !/^\d{6}$/.test(code)) fail(400, '请填写手机号和六位验证码。');
      const hash = await identityHmac(identity.otpKey, JSON.stringify([phone, purpose, accountId, code]));
      const used = await run(`DELETE FROM sms_challenges WHERE phone=? AND purpose=? AND expires_at>?
        AND attempts<5 AND code_hash=?`, phone, purpose, now, hash);
      if (used.meta.changes) return phone;
      await run('UPDATE sms_challenges SET attempts=attempts+1 WHERE phone=? AND purpose=? AND expires_at>? AND attempts<5',
        phone, purpose, now);
      fail(401, '验证码无效或已过期。');
    }
    async function phoneFlow(action, body, me) {
      if (action === 'bind' && !me) fail(401, '请先登录。');
      const password = typeof body.password === 'string' ? body.password : '';
      if (action === 'reset' && (password.length < 6 || password.length > 128)) fail(400, '请设置有效的新密码。');
      const phone = await consumeSms(body.phone, action, body.code, action === 'bind' ? me.id : '');
      if (action === 'bind') {
        const bound = await run(`UPDATE accounts SET phone=? WHERE id=? AND phone IS NULL
          AND NOT EXISTS(SELECT 1 FROM accounts WHERE phone=?)`, phone, me.id, phone);
        if (!bound.meta.changes) fail(409, '手机号已绑定，请检查账号设置。');
        return response({ ok: true });
      }
      const account = await one('SELECT * FROM accounts WHERE phone=?', phone);
      if (!account) fail(401, '验证码无效或已过期。');
      if (action === 'login') return session(account, 200, body.client);
      const salt = randomHex(16);
      const hash = await passwordHash(password, salt, defaultIterations, pepper);
      const [changed] = await db.batch([
        statement("UPDATE accounts SET salt=?,password_hash=?,iterations=?,password_origin='' WHERE id=? AND phone=? AND password_hash=?",
          salt, hash, defaultIterations, account.id, phone, account.password_hash),
        statement('DELETE FROM sessions WHERE account_id=? AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND password_hash=?)',
          account.id, account.id, hash)
      ]);
      if (!changed.meta.changes) fail(409, '账号设置已变化，请重试。');
      return response({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) });
    }
    async function wechatLogin(body, me) {
      if (body.bind && !me) fail(401, '请先登录游戏账号。');
      if (!identity.exchangeWechat || url.protocol !== 'https:') fail(503, '微信登录尚未配置。');
      if (typeof body.code !== 'string' || !/^[\w-]{6,256}$/.test(body.code)) fail(400, '请重新获取微信登录授权。');
      await limit('wechat-ip:' + await digest(ip), 60, 15 * 60_000);
      let openId;
      try { openId = await identity.exchangeWechat(body.code); } catch { fail(502, '暂时连不上微信登录服务。'); }
      if (!openId) fail(401, '微信登录授权已过期，请重试。');
      const find = () => one(`SELECT a.* FROM accounts a JOIN wechat_identities w ON a.id=w.account_id
        WHERE w.app_id=? AND w.open_id=?`, identity.appId, openId);
      let account = await find();
      if (body.bind) {
        if (account?.id === me.id) return response({ ok: true });
        const linked = await run('INSERT INTO wechat_identities(app_id,open_id,account_id) VALUES (?,?,?) ON CONFLICT DO NOTHING',
          identity.appId, openId, me.id);
        if (!linked.meta.changes) fail(409, '微信或游戏账号已有绑定。');
        return response({ ok: true });
      }
      if (!account) {
        const id = randomHex(12), salt = randomHex(16);
        const hash = await passwordHash(randomHex(32), salt, defaultIterations, pepper);
        const name = '微信猪猪-' + id.slice(0, 10);
        try {
          await db.batch([
            statement(`INSERT INTO accounts(id,handle,display_name,salt,password_hash,iterations,shape) VALUES (?,?,?,?,?,?,?)`,
              id, name, name, salt, hash, defaultIterations, JSON.stringify(E.DEFAULT_SHAPE)),
            statement('INSERT INTO wechat_identities(app_id,open_id,account_id) VALUES (?,?,?)', identity.appId, openId, id)
          ]);
        } catch (error) { if (!await find()) throw error; }
        account = await find();
      }
      return session(account, 200, 'wechat');
    }
    async function login(body, register) {
      const name = inputText(body.username);
      const password = typeof body.password === 'string' ? body.password : '';
      const phoneLogin = !register && phoneEnabled ? normalizePhone(name) : '';
      if (!phoneLogin && !/^[\p{L}\p{N}_-]{2,20}$/u.test(name)) fail(400, '用户名需要 2–20 个字母、汉字、数字、下划线或短横线。');
      if (register && phoneEnabled && normalizePhone(name)) fail(400, '用户名请选择非手机号的名称。');
      if (register && password.length < 6) fail(400, '注册密码至少需要 6 个字符。');
      if (!password || password.length > 128) fail(400, '请输入有效的密码。');
      const handle = name.toLowerCase();
      const ip = request.headers.get('cf-connecting-ip') || 'local';
      const [ipKey, accountKey] = await Promise.all([digest(ip), digest(JSON.stringify([handle, ip]))]);
      const loginBucket = 'login-account-ip:' + accountKey;
      const accountLookup = phoneLogin
        ? statement("SELECT * FROM accounts WHERE phone=? UNION ALL SELECT * FROM accounts WHERE handle=? LIMIT 1", phoneLogin, handle)
        : statement("SELECT * FROM accounts WHERE handle=?", handle);
      const guardrails = [
        { statement: rateLimit((register ? 'register-ip:' : 'login-ip:') + ipKey, 15 * 60_000), max: register ? 20 : 60 }
      ];
      if (!register) guardrails.push({ statement: rateLimit(loginBucket, 15 * 60_000), max: 10 });
      const [found, ...limits] = options.batchLogin
        ? (await db.batch([accountLookup, ...guardrails.map(guard => guard.statement)])).map(result => result.results[0])
        : await Promise.all([accountLookup.first(), ...guardrails.map(guard => guard.statement.first())]);
      limits.forEach((attempt, index) => enforceLimit(attempt, guardrails[index].max));
      let account = found;
      if (register) {
        if (account) fail(409, '这个用户名已被使用。');
        const id = randomHex(12), salt = randomHex(16);
        const hasPhone = Boolean(inputText(body.phone));
        if (!hasPhone && body.acceptUnbound !== true) fail(400, '请确认未绑定手机号的账号无法找回密码。');
        const verified = hasPhone ? await consumeSms(body.phone, 'register', body.code) : null;
        const hash = await passwordHash(password, salt, defaultIterations, pepper);
        const created = await run('INSERT OR IGNORE INTO accounts(id,handle,display_name,salt,password_hash,iterations,shape,phone) VALUES (?,?,?,?,?,?,?,?)',
          id, handle, name, salt, hash, defaultIterations, JSON.stringify(E.DEFAULT_SHAPE), verified);
        if (!created.meta.changes) fail(409, '用户名或手机号已被使用。');
        account = await one('SELECT * FROM accounts WHERE id=?', id);
      } else {
        const verified = account?.password_origin === 'sites' ? false
          : account?.password_origin === 'ecs' && ecsProofKey
            ? await verifyEcsProof('login', [handle, password])
            : equalHash(await passwordHash(password, account?.salt || '00000000000000000000000000000000',
              account?.iterations || defaultIterations, credentialPepper(account?.password_origin)), account?.password_hash || '');
        if (!account || !verified)
          fail(401, '用户名、手机号或密码不正确。');
        if (account.password_origin) {
          const salt = randomHex(16);
          const hash = await passwordHash(password, salt, defaultIterations, pepper);
          await run(`UPDATE accounts SET salt=?,password_hash=?,iterations=?,password_origin=''
            WHERE id=? AND password_hash=? AND password_origin=?`,
            salt, hash, defaultIterations, account.id, account.password_hash, account.password_origin);
          account = await one('SELECT * FROM accounts WHERE id=?', account.id);
          if (!account || account.password_origin) fail(409, '账号设置已变化，请重新登录。');
          if (account.password_hash !== hash && !equalHash(
            await passwordHash(password, account.salt, account.iterations, pepper), account.password_hash))
            fail(409, '账号设置已变化，请重新登录。');
        }
      }
      return session(account, register ? 201 : 200, body.client, register ? '' : loginBucket);
    }
    async function lobby(me) {
      const [friends, invites, rooms] = await Promise.all([
        all(`SELECT a.id,a.display_name AS name,f.accepted,(f.recipient=?) AS incoming
          FROM friendships f JOIN accounts a ON a.id=CASE WHEN f.requester=? THEN f.recipient ELSE f.requester END
          WHERE f.requester=? OR f.recipient=? ORDER BY a.display_name LIMIT 100`, me.id, me.id, me.id, me.id),
        all(`SELECT r.id,r.mode,a.display_name AS name FROM room_invites i
          JOIN rooms r ON r.id=i.room_id JOIN accounts a ON a.id=r.host
          WHERE i.account_id=? AND r.status='waiting' AND r.created_at>?
          AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room_id=r.id AND m.account_id=i.account_id)
          ORDER BY r.created_at DESC LIMIT 30`,
        me.id, now - ROOM_LIFE),
        all(`SELECT r.id,r.host,r.mode,r.status,a.display_name AS name FROM room_members m
          JOIN rooms r ON r.id=m.room_id JOIN accounts a ON a.id=r.host
          WHERE m.account_id=? AND r.status<>'done' AND r.created_at>? ORDER BY r.created_at DESC LIMIT 12`,
        me.id, now - ROOM_LIFE)
      ]);
      return { me: { ...profile(me, chinaDay), phoneBound: !!me.phone }, friends, invites, rooms };
    }
    async function feedHandler(me, action, body) {
      if (action === 'claim') {
        const changed = await run('UPDATE accounts SET feed=feed+2,daily_claim_day=? WHERE id=? AND daily_claim_day<?',
          chinaDay, me.id, chinaDay);
        if (!changed.meta.changes) fail(409, '今天的免费饲料已经领过了。');
        await run('INSERT OR IGNORE INTO feed_ledger(id,account_id,delta,reason,created_at) VALUES (?,?,?,?,?)',
          'claim:' + me.id + ':' + chinaDay, me.id, 2, 'daily_claim', now);
        const updated = await one('SELECT * FROM accounts WHERE id=?', me.id);
        return response({ me: { ...profile(updated, chinaDay), phoneBound: !!updated.phone } });
      }
      if (action === 'restore') {
        const changed = await run(
          'UPDATE accounts SET feed=feed-1,balance=min(100,balance+30),wear_cents=max(0,wear_cents-(10+mass_level)*30) ' +
          'WHERE id=? AND feed>=1 AND (balance<100 OR wear_cents>0)', me.id);
        if (!changed.meta.changes) fail(409, '饲料不足或当前状态已满。');
        await run('INSERT INTO feed_ledger(id,account_id,delta,reason,created_at) VALUES (?,?,?,?,?)',
          randomHex(12), me.id, -1, 'restore', now);
        const updated = await one('SELECT * FROM accounts WHERE id=?', me.id);
        return response({ me: { ...profile(updated, chinaDay), phoneBound: !!updated.phone } });
      }
      if (action === 'upgrade') {
        const stat = body.stat;
        if (stat !== 'stamina' && stat !== 'mass') fail(400, '请选择要升级的属性。');
        const sql = stat === 'stamina'
          ? 'UPDATE accounts SET feed=feed-3,stamina_level=stamina_level+1,pig_level=max(pig_level,stamina_level+1,mass_level) WHERE id=? AND feed>=3 AND stamina_level<8'
          : 'UPDATE accounts SET feed=feed-3,mass_level=mass_level+1,pig_level=max(pig_level,stamina_level,mass_level+1) WHERE id=? AND feed>=3 AND mass_level<8';
        const changed = await run(sql, me.id);
        if (!changed.meta.changes) fail(409, '饲料不足或该属性已达最高等级。');
        await run('INSERT INTO feed_ledger(id,account_id,delta,reason,created_at) VALUES (?,?,?,?,?)',
          randomHex(12), me.id, -3, 'upgrade:' + stat, now);
        const updated = await one('SELECT * FROM accounts WHERE id=?', me.id);
        return response({ me: { ...profile(updated, chinaDay), phoneBound: !!updated.phone } });
      }
      fail(404, '没有这个饲料操作。');
    }
    async function giftFeed(me, recipient) {
      if (!matchId.test(recipient || '') || recipient === me.id) fail(400, '请选择好友。');
      const granted = await run("INSERT OR IGNORE INTO daily_feed_gifts(sender,recipient,china_day) " +
        "SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM friendships WHERE accepted=1 " +
        "AND ((requester=? AND recipient=?) OR (requester=? AND recipient=?)))",
      me.id, recipient, chinaDay, me.id, recipient, recipient, me.id);
      if (granted.meta.changes) return response({ ok: true });
      if (await one('SELECT 1 FROM daily_feed_gifts WHERE sender=? AND china_day=?', me.id, chinaDay))
        fail(409, '今天的免费饲料已经送过了。');
      fail(403, '只能赠送给已互加的好友。');
    }
    async function friendProfiles(me) {
      const after = url.searchParams.get('after') || '';
      if (after && !matchId.test(after)) fail(400, '好友分页位置无效。');
      const rows = await all("SELECT a.id,a.display_name AS name,a.handle AS username,a.shape,a.rings, " +
        "(SELECT count(*) FROM payouts p WHERE p.account_id=a.id) AS games, " +
        "(SELECT count(*) FROM payouts p WHERE p.account_id=a.id AND p.feed>0) AS wins " +
        "FROM friendships f JOIN accounts a ON a.id=CASE WHEN f.requester=? THEN f.recipient ELSE f.requester END " +
        "WHERE f.accepted=1 AND (f.requester=? OR f.recipient=?) AND a.id>? ORDER BY a.id LIMIT 25",
      me.id, me.id, me.id, after);
      const friends = rows.slice(0, 24).map(friend => ({ ...friend, shape: safeShape(JSON.parse(friend.shape), E) }));
      const gifted = await one('SELECT 1 FROM daily_feed_gifts WHERE sender=? AND china_day=?', me.id, chinaDay);
      return response({ friends, giftAvailable: !gifted, next: rows.length > 24 ? friends.at(-1).id : '' });
    }
    async function members(room) {
      return all(`SELECT a.*,m.team FROM room_members m JOIN accounts a ON a.id=m.account_id
        WHERE m.room_id=? ORDER BY m.joined_at, a.id`, room.id);
    }
    function roomGame(room, accounts, arena) {
      const roster = accounts.sort((a, b) => Number(b.id === room.host) - Number(a.id === room.host))
        .map(a => ({ id: a.id, name: a.display_name, profile: profile(a), team: a.team }));
      // Use the room ID to keep the waiting-room companions and starting lineup consistent.
      let seed = Number.parseInt(room.id.slice(0, 8), 16) || 1;
      const random = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return (seed >>> 0) / 4294967296;
      };
      return E.createMatch(roster, room.mode, arena, random, room.kind === 'friends');
    }
    function roomSummary(room, accounts) {
      const game = room.state ? JSON.parse(room.state).game : roomGame(room, accounts, E.nextArena());
      E.applyMatchCoats(game, room.kind);
      const levels = new Map(accounts.map(account => [account.id, account.pig_level]));
      return { id: room.id, mode: room.mode, status: room.status, host: room.host,
        members: accounts.map(a => ({ id: a.id, name: a.display_name, team: a.team })),
        lineup: game.fighters.map(p => ({ id: p.id, name: p.name, team: p.team, bot: p.bot,
          shape: p.shape, coat: p.coat, level: levels.get(p.id) ?? 1 })) };
    }
    async function liveLaunch(room, accountId) {
      if (!ecsLiveKey || !accountId || !room?.id.startsWith(ECS_LIVE_PREFIX) || room.status === 'waiting') return;
      const data = JSON.stringify({ id: room.id, accountId, kind: room.kind, createdAt: room.created_at,
        done: room.status === 'done', state: JSON.parse(room.state) });
      const at = String(now);
      return { at, data, proof: await ecsLiveSignature(ecsLiveKey, 'launch', room.id, at, cookie, data) };
    }
    async function assignedRoom(id, accountId) {
      if (!id?.startsWith(ECS_LIVE_PREFIX)) return { id };
      const room = await one('SELECT * FROM rooms WHERE id=?', id);
      return { id, launch: await liveLaunch(room, accountId) };
    }
    async function roomView(room, known = '', accountId) {
      const launch = await liveLaunch(room, accountId);
      if (room.status === 'active' && known) return { id: room.id, status: room.status, launch };
      const accounts = await members(room);
      const version = (await digest(JSON.stringify(accounts.map(a => [a.id, a.team, a.display_name, a.shape, a.pig_level])))).slice(0, 16);
      if (version === known && room.status === 'waiting') return { id: room.id, status: room.status, version };
      return { ...roomSummary(room, accounts), version, launch };
    }
    async function matchmaking(me, body) {
      if (route.length === 2 && route[1] === 'cancel') {
        const removed = await run('DELETE FROM matchmaking WHERE account_id=? AND room_id IS NULL', me.id);
        if (removed.meta.changes) return response({ cancelled: true });
        const assigned = await one(`SELECT m.room_id AS id FROM matchmaking m JOIN rooms r ON r.id=m.room_id
          WHERE m.account_id=? AND r.status='active' AND r.created_at>?`, me.id, now - ROOM_LIFE);
        return response(assigned ? await assignedRoom(assigned.id, me.id) : { cancelled: true });
      }
      const { mode, kind } = body;
      if (route.length !== 1 || !Object.hasOwn(E.MODES, mode) || !['practice', 'cup'].includes(kind))
        fail(400, '请选择有效的匹配玩法。');
      const assigned = await one(`SELECT m.room_id AS id FROM matchmaking m JOIN rooms r ON r.id=m.room_id
        WHERE m.account_id=? AND r.status='active' AND r.created_at>?`, me.id, now - ROOM_LIFE);
      if (assigned) return response(await assignedRoom(assigned.id, me.id));
      if (body.poll !== true) await limit('matchmaking:' + me.id, 30, 60_000);
      const ticket = await one(`INSERT INTO matchmaking(account_id,mode,kind,joined_at,last_seen)
        VALUES (?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET
        mode=excluded.mode,kind=excluded.kind,last_seen=excluded.last_seen,room_id=NULL,
        joined_at=CASE WHEN matchmaking.mode<>excluded.mode OR matchmaking.kind<>excluded.kind
          OR matchmaking.last_seen<? OR matchmaking.room_id IS NOT NULL THEN excluded.joined_at ELSE matchmaking.joined_at END
        WHERE matchmaking.room_id IS NULL OR NOT EXISTS(
          SELECT 1 FROM rooms r WHERE r.id=matchmaking.room_id AND r.status='active' AND r.created_at>?)
        RETURNING joined_at`, me.id, mode, kind, now, now, now - MATCH_LIVE, now - ROOM_LIFE);
      if (!ticket) {
        const updated = await one('SELECT room_id AS id FROM matchmaking WHERE account_id=?', me.id);
        return response(updated?.id ? await assignedRoom(updated.id, me.id) : { waiting: true });
      }
      const size = E.MODES[mode].slots;
      const waiting = await all(`SELECT q.account_id,q.joined_at,a.*
        FROM matchmaking q JOIN accounts a ON a.id=q.account_id
        WHERE q.mode=? AND q.kind=? AND q.room_id IS NULL AND q.last_seen>=?
        ORDER BY q.joined_at,q.account_id LIMIT ?`, mode, kind, now - MATCH_LIVE, size);
      const cupSolo = kind === 'cup' && waiting.length === 1;
      const wait = kind === 'practice' ? PRACTICE_WAIT : MATCH_WAIT;
      if ((waiting.length >= 2 || cupSolo) && (waiting.length === size || waiting[0].joined_at <= now - wait)) {
        const id = newRoomId();
        const roster = waiting.map((account, index) => ({
          id: account.id, name: account.display_name, profile: profile(account), team: index % (E.MODES[mode].teams || 1)
        }));
        const game = E.createMatch(roster, mode, E.nextArena());
        if (kind === 'cup') game.duration = null;
        const state = JSON.stringify({ game, clock: now, started: now, acc: 0, inputs: {}, rewards: {} });
        const ids = roster.map(player => player.id);
        const slots = ids.map(() => '?').join(',');
        const created = statement(`INSERT INTO rooms(id,host,mode,status,created_at,state,kind)
          SELECT ?,?,?,'active',?,?,? WHERE (SELECT count(*) FROM matchmaking
          WHERE room_id IS NULL AND mode=? AND kind=? AND last_seen>=? AND account_id IN (${slots}))=?`,
        id, ids[0], mode, now, state, kind, mode, kind, now - MATCH_LIVE, ...ids, ids.length);
        const cupWearUpdates = kind === 'cup' ? roster.map(player => {
          const wearDelta = Math.round(E.cupWear(E.weight(player.profile)) * 100);
          return wearDelta > 0
            ? statement('UPDATE accounts SET wear_cents=wear_cents+? WHERE id=? AND EXISTS(SELECT 1 FROM rooms WHERE id=?)',
              wearDelta, player.id, id)
            : null;
        }).filter(Boolean) : [];
        await db.batch([
          created,
          ...roster.map(player => statement(`INSERT INTO room_members(room_id,account_id,joined_at,team)
            SELECT id,?,?,? FROM rooms WHERE id=?`, player.id, now, player.team, id)),
          statement(`UPDATE matchmaking SET room_id=? WHERE account_id IN (${slots})
            AND EXISTS(SELECT 1 FROM rooms WHERE id=?)`, id, ...ids, id),
          ...cupWearUpdates
        ]);
        const status = await one('SELECT room_id AS id FROM matchmaking WHERE account_id=?', me.id);
        if (status?.id) return response(await assignedRoom(status.id, me.id));
      }
      if (kind === 'practice' && waiting.length === 1 && waiting[0].id === me.id && ticket.joined_at <= now - wait) {
        const removed = await run(`DELETE FROM matchmaking WHERE account_id=? AND room_id IS NULL
          AND mode=? AND kind=? AND joined_at=? AND NOT EXISTS(SELECT 1 FROM matchmaking q
            WHERE q.mode=? AND q.kind=? AND q.room_id IS NULL AND q.last_seen>=? AND q.account_id<>?)`,
        me.id, mode, kind, ticket.joined_at, mode, kind, now - MATCH_LIVE, me.id);
        if (removed.meta.changes) return response({ fallback: true });
      }
      return response({ waiting: true, found: waiting.length, size });
    }
    async function battle(room, me, input, leaving = false) {
      const control = sanitizeInput(input);
      for (let attempt = 0; attempt < 7; attempt++) {
        const state = JSON.parse(room.state);
        E.applyMatchCoats(state.game, room.kind);
        if (room.status === 'done') return response({
          game: publicMatch(state.game), kind: room.kind, reward: state.rewards[me.id] || 0
        });
        advanceBattle(E, state, me.id, control, now, leaving);
        const game = state.game;
        if (game.result) {
          const humans = game.fighters.filter(p => !p.bot);
          state.rewards = Object.fromEntries(humans.filter(p => p.team === game.result.team)
            .map(p => [p.id, WIN_FEED]));
          const settlement = humans.map(p => statement(`INSERT OR IGNORE INTO payouts(room_id,account_id,feed,rings)
            SELECT id,?,?,? FROM rooms WHERE id=? AND revision=? AND status='active'`,
          p.id, state.rewards[p.id] || 0, p.ko, room.id, room.revision));
          const results = await db.batch([...settlement, statement(`UPDATE rooms SET state=?,status='done',revision=revision+1
            WHERE id=? AND revision=? AND status='active'`, JSON.stringify(state), room.id, room.revision)]);
          if (results.at(-1).meta.changes) return response({ game: publicMatch(game), kind: room.kind, reward: state.rewards[me.id] || 0 });
        } else {
          const saved = await run(`UPDATE rooms SET state=?,revision=revision+1
            WHERE id=? AND revision=? AND status='active'`, JSON.stringify(state), room.id, room.revision);
          if (saved.meta.changes) return response({ game: publicMatch(game), kind: room.kind });
        }
        room = await one('SELECT * FROM rooms WHERE id=?', room.id);
      }
      fail(409, '对局状态正在同步，请重试。');
    }
    function liveRoom(id) {
      return liveRooms.getByName(id, { locationHint: 'apac' });
    }
    function forwardRoom(id, accountId, action, body) {
      return liveRoom(id).fetch('https://room.internal/' + id, {
        method: 'POST', body: JSON.stringify({ accountId, action, body })
      });
    }
    const ticketSecret = options.ticketSecret || pepper;
    function signRoomTicket(id, accountId, expires) {
      return signLiveRoomTicket(ticketSecret, id, accountId, expires, options.ticketSecret ? '' : (cookie || ''));
    }
    async function ticketAccount(id, ticket) {
      if (!ticketSecret) return null;
      if (!options.ticketSecret && !/^[a-f0-9]{64}$/.test(cookie || '')) return null;
      return verifyLiveRoomTicket(ticketSecret, id, ticket, options.ticketSecret ? '' : (cookie || ''), now);
    }

    async function roomsHandler(me, body) {
      if (route.length === 1 && method === 'POST') {
        if (!Object.hasOwn(E.MODES, body.mode)) fail(400, '请选择有效的对局模式。');
        if (body.clientRequestId && !matchId.test(body.clientRequestId)) fail(400, '建房请求无效。');
        const id = body.clientRequestId
          ? ecsLiveKey && ecsLiveEnabled ? ECS_LIVE_PREFIX + body.clientRequestId.slice(8) : body.clientRequestId
          : newRoomId();
        const existing = await one('SELECT * FROM rooms WHERE id=?', id);
        if (existing) {
          if (existing.host !== me.id || existing.mode !== body.mode) fail(409, '建房请求已变化。');
          return response(body.summary === true ? await roomView(existing, '', me.id) : { id }, 201);
        }
        await limit('rooms:' + me.id, 12, 15 * 60_000);
        await db.batch([
          statement('INSERT INTO rooms(id,host,mode,created_at) VALUES (?,?,?,?)', id, me.id, body.mode, now),
          statement('INSERT INTO room_members(room_id,account_id,joined_at) VALUES (?,?,?)', id, me.id, now)
        ]);
        return response(body.summary === true
          ? await roomView({ id, host: me.id, mode: body.mode, status: 'waiting', kind: 'friends' })
          : { id }, 201);
      }
      const [, id, action] = route;
      if (liveRooms && matchId.test(id || '') && method === 'POST' && ['input', 'pause'].includes(action)) {
        const result = await forwardRoom(id, me.id, action, body);
        if (!result.ok || action !== 'input' || !ticketSecret) return result;
        const expires = String(now + 20_000);
        const ticket = me.id + '.' + expires + '.' + await signRoomTicket(id, me.id, expires);
        return response({ ...await result.json(), ticket });
      }
      if (!matchId.test(id || '')) fail(404, '房间不存在。');
      const room = await one('SELECT * FROM rooms WHERE id=? AND created_at>?', id, now - ROOM_LIFE);
      if (!room) fail(404, '房间不存在或已过期。');
      const membership = await one('SELECT 1 FROM room_members WHERE room_id=? AND account_id=?', id, me.id);
      const host = room.host === me.id;
      const mode = E.MODES[room.mode];
      const max = mode.slots, teamSize = mode.teams ? max / mode.teams : max;
      if (action === 'leave' && method === 'POST' && room.status !== 'waiting' && liveRooms) {
        return await forwardRoom(id, me.id, action, body);
      }
      if (action === 'join' && method === 'POST') {
      if (membership) return response(body.summary === true ? await roomView(room, '', me.id) : { id });
        const joined = await run("WITH available(team) AS (SELECT 0 UNION ALL SELECT 1 UNION ALL SELECT 2), " +
          "seat AS (SELECT t.team,count(m.account_id) AS occupied FROM available t " +
          "LEFT JOIN room_members m ON m.room_id=? AND m.team=t.team WHERE t.team<? " +
          "AND t.team=COALESCE((SELECT team FROM room_invites WHERE room_id=? AND account_id=?),t.team) " +
          "GROUP BY t.team HAVING count(m.account_id)<? ORDER BY occupied,t.team LIMIT 1) " +
          "INSERT OR IGNORE INTO room_members(room_id,account_id,joined_at,team) " +
          "SELECT r.id,?,?,seat.team FROM rooms r CROSS JOIN seat WHERE r.id=? AND r.kind='friends' " +
          "AND r.status='waiting' AND (SELECT count(*) FROM room_members WHERE room_id=r.id)<?",
        id, Math.max(1, mode.teams), id, me.id, teamSize, me.id, now, id, max);
        if (!joined.meta.changes) fail(409, '房间已满、比赛已开始或指定队伍没有空位。');
        return response(body.summary === true ? await roomView(room) : { id });
      }
      if (!membership) fail(403, '你尚未加入这个房间。');
      if (action === 'start' && method === 'POST' && host && room.status === 'active')
        return response({ id, launch: await liveLaunch(room, me.id) });
      if (action === 'rematch' && method === 'POST') {
        if (host && room.kind === 'friends' && room.status === 'waiting') return response({ id });
        if (!host || room.kind !== 'friends' || room.status !== 'done') fail(403, '请由房主在结算后继续。');
        if (body.mode && body.mode !== room.mode) fail(409, '切换规模请重新创建房间并邀请好友。');
        const accounts = await members(room);
        const archiveId = randomHex(12);
        await db.batch([
          statement("INSERT INTO rooms(id,host,mode,status,created_at,revision,state,kind) SELECT ?,host,mode,status,created_at,revision,state,kind FROM rooms WHERE id=? AND status='done' AND revision=?", archiveId, id, room.revision),
          ...accounts.map((account, index) => statement('INSERT INTO room_members(room_id,account_id,joined_at,team) VALUES (?,?,?,?)',
            archiveId, account.id, account.joined_at || now + index, account.team)),
          statement('UPDATE payouts SET room_id=? WHERE room_id=?', archiveId, id),
          statement("UPDATE rooms SET status='waiting',state=NULL,created_at=?,revision=revision+1 WHERE id=? AND status='done' AND revision=?", now, id, room.revision)
        ]);
        return response({ id });
      }
      if (route.length === 2 && method === 'GET') return response(await roomView(room, url.searchParams.get('version') || '', me.id));
      if (action === 'pause' && method === 'POST') {
        if (room.kind !== 'cup' || room.status !== 'active') fail(409, '仅限单人大赛暂停。');
        const state = JSON.parse(room.state);
        if (state.game.fighters.filter(pig => !pig.bot).length !== 1) fail(409, '仅限单人大赛暂停。');
        state.game.paused = body.paused === true;
        state.clock = now;
        state.inputs = {};
        const saved = await run("UPDATE rooms SET state=?,revision=revision+1 WHERE id=? AND revision=? AND status='active'",
          JSON.stringify(state), id, room.revision);
        if (!saved.meta.changes) fail(409, '对局正在同步，请重试。');
        return response({ ok: true, paused: state.game.paused });
      }
      if ((action === 'leave' || action === 'exit') && method === 'POST') {
        if (action === 'leave' && room.status !== 'waiting') {
          await battle(room, me, {}, true);
          await run('DELETE FROM matchmaking WHERE account_id=? AND room_id=?', me.id, id);
          return response({ ok: true });
        }
        if (room.status !== 'waiting' || room.kind !== 'friends') fail(409, '当前房间无法离开。');
        const others = await all('SELECT account_id FROM room_members WHERE room_id=? AND account_id<>? ORDER BY joined_at, account_id', id, me.id);
        const ops = [
          statement('DELETE FROM room_members WHERE room_id=? AND account_id=?', id, me.id),
          statement('DELETE FROM room_invites WHERE room_id=? AND account_id=?', id, me.id)
        ];
        if (host) {
          if (others.length) {
            ops.push(statement("UPDATE rooms SET host=?,revision=revision+1 WHERE id=? AND status='waiting'", others[0].account_id, id));
          } else {
            ops.push(statement('DELETE FROM room_invites WHERE room_id=?', id));
            ops.push(statement("UPDATE rooms SET status='done',revision=revision+1 WHERE id=? AND status='waiting'", id));
          }
        } else {
          ops.push(statement("UPDATE rooms SET revision=revision+1 WHERE id=? AND status='waiting'", id));
        }
        await db.batch(ops);
        return response({ ok: true, dissolved: host && !others.length, newHost: host && others.length ? others[0].account_id : null });
      }
      if (action === 'input' && method === 'POST') {
        if (room.status === 'waiting') fail(409, '比赛还未开始。');
        return battle(room, me, body);
      }
      if (room.status !== 'waiting' || !host) fail(403, '只有房主能在等候阶段操作。');
      if (action === 'team' && method === 'POST') {
        if (!mode.teams || room.mode === 'duel') fail(400, '当前模式不支持调整队伍。');
        const targetId = matchId.test(body.accountId || '') ? body.accountId : me.id;
        const targetTeam = body.team;
        if (!Number.isInteger(targetTeam) || targetTeam < 0 || targetTeam >= mode.teams) fail(400, '请选择有效的队伍。');
        const targetMember = await one('SELECT team FROM room_members WHERE room_id=? AND account_id=?', id, targetId);
        if (!targetMember) fail(404, '该玩家不在房间内。');
        if (targetMember.team !== targetTeam) {
          const updated = await run(
            'UPDATE room_members SET team=? WHERE room_id=? AND account_id=? AND (SELECT count(*) FROM room_members WHERE room_id=? AND team=?)<?',
            targetTeam, id, targetId, id, targetTeam, teamSize);
          if (!updated.meta.changes) fail(409, '目标队伍已经满了。');
          await run("UPDATE rooms SET revision=revision+1 WHERE id=? AND status='waiting'", id);
        }
        return response(body.summary === true ? await roomView(room, '', me.id) : { ok: true, team: targetTeam });
      }
      if (action === 'kick' && method === 'POST') {
        if (!matchId.test(body.accountId || '') || body.accountId === me.id) fail(400, '请选择要移出的成员。');
        const removed = await run('DELETE FROM room_members WHERE room_id=? AND account_id=?', id, body.accountId);
        if (!removed.meta.changes) fail(404, '该玩家不在房间内。');
        await db.batch([
          statement('DELETE FROM room_invites WHERE room_id=? AND account_id=?', id, body.accountId),
          statement("UPDATE rooms SET revision=revision+1 WHERE id=? AND status='waiting'", id)
        ]);
        return response(body.summary === true ? await roomView(room, '', me.id) : { ok: true });
      }
      if (action === 'invite' && method === 'POST') {
        if (!matchId.test(body.friend || '')) fail(400, '请选择好友。');
        const friend = await one(`SELECT 1 FROM friendships WHERE accepted=1
          AND ((requester=? AND recipient=?) OR (requester=? AND recipient=?))`,
        me.id, body.friend, body.friend, me.id);
        if (!friend) fail(403, '只能邀请已接受好友申请的用户。');
        const team = room.mode === 'duel' ? 1 : room.mode === 'solo' ? 0 : body.team;
        if (!Number.isInteger(team) || team < 0 || team >= Math.max(1, mode.teams)) fail(400, '请选择队伍。');
        const count = await one('SELECT count(*) AS count FROM room_members WHERE room_id=? AND team=?', id, team);
        if (count.count >= teamSize) fail(409, '这支队伍已经满了。');
        await run(`INSERT INTO room_invites VALUES (?,?,?) ON CONFLICT(room_id,account_id)
          DO UPDATE SET team=excluded.team`, id, body.friend, team);
        return response({ ok: true });
      }
      if (action === 'start' && method === 'POST') {
        const accounts = await members(room);
        if (accounts.length < 2) fail(409, '至少需要两位真人，再由陪练猪补位。');
        const game = roomGame(room, accounts, E.nextArena());
        const state = { game, clock: now, started: now, acc: 0, inputs: {}, rewards: {} };
        const saved = await run(`UPDATE rooms SET status='active',state=?,revision=revision+1 WHERE id=?
          AND status='waiting' AND (SELECT count(*) FROM room_members WHERE room_id=?)=?`,
        JSON.stringify(state), id, id, accounts.length);
        if (!saved.meta.changes) fail(409, '房间有新成员或已经开局，请刷新房间。');
        return response({ id, launch: await liveLaunch({ ...room, status: 'active', state: JSON.stringify(state) }, me.id) });
      }
      fail(404, '没有这个房间操作。');
    }
    try {
      if (!db || (options.requirePepper && !pepper)) {
        return response({ available: false, error: '联机服务尚未配置。' }, 503);
      }
      const origin = request.headers.get('origin');
      if (method === 'POST' && origin && origin !== url.origin) fail(403, '请求来源无效。');
      if (route[0] === 'ecs-live') return await ecsLive();
      if (route.length === 3 && route[0] === 'rooms' && route[1].startsWith(ECS_LIVE_PREFIX) &&
          ['input', 'stream', 'leave', 'pause'].includes(route[2])) fail(421, '请从 8082 试玩入口进入这个房间。');
      if (liveRooms && method === 'GET' && route.length === 3 && route[0] === 'rooms' &&
          route[2] === 'stream' && matchId.test(route[1])) {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') fail(426, '需要 WebSocket 连接。');
        if (origin && origin !== url.origin) fail(403, '请求来源无效。');
        const accountId = await ticketAccount(route[1], url.searchParams.get('ticket'));
        if (!accountId) fail(401, '对战连接凭据已过期。');
        return await liveRoom(route[1]).fetch('https://room.internal/' + route[1], {
          headers: { Upgrade: 'websocket', 'X-Room-Account': accountId,
            'X-Room-Format': url.searchParams.get('format') === 'motion' ? 'motion' : 'full' }
        });
      }
      const body = method === 'POST' ? await readJson(request) : {};
      if (method === 'POST' && route.length === 1 && ['register', 'login'].includes(route[0])) {
        return await login(body, route[0] === 'register');
      }
      if (route[0] === 'recovery') fail(404, '校验问题功能已关闭。');
      if (liveRooms && method === 'POST' && route.length === 3 && route[0] === 'rooms' &&
          route[2] === 'input' && matchId.test(route[1])) {
        const accountId = await ticketAccount(route[1], body.ticket);
        if (accountId) return await forwardRoom(route[1], accountId, 'input', body);
      }
      const me = await user();
      if (route[0] === 'me' && method === 'GET') return response({ available: true,
        me: me ? { ...profile(me, chinaDay), phoneBound: !!me.phone } : null,
        auth: { phone: phoneEnabled, wechat: !!identity.exchangeWechat, roomRetries: true, cloudEconomy: true, roomAdmin: true } });
      if (method === 'POST' && route.length === 2 && route[0] === 'auth') {
        if (route[1] === 'sms') return await smsIssue(body, me);
        if (route[1] === 'wechat') return await wechatLogin(body, me);
        if (['login', 'bind', 'reset'].includes(route[1])) return await phoneFlow(route[1], body, me);
      }
      if (method === 'POST' && route[0] === 'logout') {
        const tokens = [...new Set([cookie, legacyCookie])].filter(token => /^[a-f0-9]{64}$/.test(token || ''));
        if (me) await run('DELETE FROM matchmaking WHERE account_id=? AND room_id IS NULL', me.id);
        if (tokens.length) await db.batch(await Promise.all(tokens.map(async token =>
          statement('DELETE FROM sessions WHERE token_hash=?', await digest(token)))));
        return response({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) });
      }
      if (!me) fail(401, '请先登录。');

      if (route.length === 1 && route[0] === 'leaderboard' && method === 'GET') {
        const page = url.searchParams.get('page') ?? '1';
        if (!/^[1-9]\d{0,8}$/.test(page)) fail(400, '页码无效。');
        const pageSize = 20;
        const offset = (Number(page) - 1) * pageSize;
        const mode = url.searchParams.get('mode') || 'all';
        if (mode !== 'all' && !Object.hasOwn(E.MODES, mode)) fail(400, '对战规模无效。');
        const modeClause = mode === 'all' ? '' : 'AND r.mode=? ';
        const modeParams = mode === 'all' ? [] : [mode];
        const [entries, mine] = await Promise.all([
          all("SELECT a.id,a.display_name,sum(p.rings) AS rings FROM rooms r " +
            "JOIN payouts p ON p.room_id=r.id JOIN accounts a ON a.id=p.account_id " +
            "WHERE r.kind IN ('cup','friends') AND r.status='done' " + modeClause +
            "GROUP BY a.id ORDER BY rings DESC,a.handle ASC LIMIT ? OFFSET ?",
            ...modeParams, pageSize + 1, offset),
          one("SELECT sum(p.rings) AS rings FROM rooms r JOIN payouts p ON p.room_id=r.id " +
            "WHERE r.kind IN ('cup','friends') AND r.status='done' " + modeClause +
            "AND p.account_id=?", ...modeParams, me.id)
        ]);
        let selfRank = { rank: null, name: me.display_name, rings: 0 };
        if (mine && mine.rings !== null) {
          const ahead = await one("SELECT count(*) AS count FROM (" +
            "SELECT a.id,a.handle,sum(p.rings) AS rings FROM rooms r " +
            "JOIN payouts p ON p.room_id=r.id JOIN accounts a ON a.id=p.account_id " +
            "WHERE r.kind IN ('cup','friends') AND r.status='done' " + modeClause +
            "GROUP BY a.id HAVING sum(p.rings)>? OR (sum(p.rings)=? AND a.handle<?))",
            ...modeParams, mine.rings, mine.rings, me.handle);
          selfRank = { rank: Number(ahead?.count || 0) + 1, name: me.display_name, rings: mine.rings };
        }
        return response({ page: Number(page), hasNext: entries.length > pageSize, self: selfRank,
          players: entries.slice(0, pageSize).map((entry, index) => ({
            rank: offset + index + 1, name: entry.display_name, rings: entry.rings, self: entry.id === me.id
          })) });
      }
      if (route[0] === 'lobby' && method === 'GET') return response(await lobby(me));
      if (route[0] === 'matchmaking' && method === 'POST') return await matchmaking(me, body);
      if (route[0] === 'rooms') return await roomsHandler(me, body);
      if (route[0] === 'feed' && route.length === 2 && method === 'POST')
        return await feedHandler(me, route[1], body);
      if (route[0] === 'profile' && route[1] === 'level' && method === 'POST') {
        if (!Number.isInteger(body.level) || body.level < 1 || body.level > 8) fail(400, '等级无效。');
        const authoritative = Math.max(me.pig_level ?? 1, me.stamina_level ?? 1, me.mass_level ?? 1);
        return response({ level: authoritative, serverManaged: true });
      }
      if (route.length === 1 && route[0] === 'tutorial' && method === 'POST') {
        await run('UPDATE accounts SET tutorial_seen=1 WHERE id=?', me.id);
        return response({ ok: true });
      }
      if (route.length === 2 && route[0] === 'friends' && route[1] === 'gift' && method === 'POST')
        return await giftFeed(me, body.id);
      if (route[0] === 'shape' && method === 'POST') {
        const shape = safeShape(body.shape, E);
        await run('UPDATE accounts SET shape=? WHERE id=?', JSON.stringify(shape), me.id);
        return response({ shape });
      }
      if (route[0] === 'friends' && route[1] === 'profiles' && route.length === 2 && method === 'GET')
        return await friendProfiles(me);
      if (route[0] === 'friends' && method === 'POST') {
        if (route[1] === 'accept') {
          if (!matchId.test(body.id || '')) fail(400, '请选择好友申请。');
          const changed = await run('UPDATE friendships SET accepted=1 WHERE requester=? AND recipient=?', body.id, me.id);
          if (!changed.meta.changes) fail(404, '没有这条好友申请。');
        } else {
          await limit('friends:' + me.id, 24, 15 * 60_000);
          const friend = await one('SELECT id FROM accounts WHERE handle=?', inputText(body.username).toLowerCase());
          if (!friend || friend.id === me.id) fail(404, '找不到这个用户名，或对方是你自己。');
          await run('INSERT OR IGNORE INTO friendships VALUES (?,?,0)', me.id, friend.id);
        }
        return response({ ok: true });
      }
      fail(404, '接口不存在。');
    } catch (error) {
      if (!error.status) console.error('Ong API request failed', error.name, error.message);
      return response({ error: error.status ? error.message : '联机服务暂时不可用。' }, error.status || 500);
    }
  };
}

async function requestText(request, maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '', length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      fail(413, '请求太大。');
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function readJson(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.startsWith('application/json')) fail(415, '请发送 JSON。');
  const text = await requestText(request, 8192);
  if (!text && !request.body) return {};
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Handled as invalid JSON below. */ }
  fail(400, '数据格式错误。');
}
