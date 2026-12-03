const ONLINE_SESSION = 'ong_session';
const HTTPS_SESSION = '__Host-ong-session';
const ROOM_LIFE = 90 * 60 * 1000;
const SESSION_LIFE = 7 * 24 * 60 * 60 * 1000;
const WIN_FEED = 2;
const encoder = new TextEncoder();
const hex = (bytes) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const matchId = /^[a-f0-9]{24}$/;

function response(value, status = 200, headers = {}) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...headers } });
}

function inputText(value) {
  return typeof value === 'string' ? value.trim().normalize('NFKC') : '';
}

function recoveryFields(body, password) {
  const question = inputText(body.question), answer = inputText(body.answer);
  if (question.length < 4 || question.length > 100 || !answer || answer.length > 128 ||
    !password || password.length > 128 || answer === inputText(password) || question.includes(answer))
    fail(400, '请填写 4–100 字的问题，以及与密码不同且至少 1 个字符的私密答案。');
  return { question, answer };
}

function profile(row) {
  return { id: row.id, name: row.display_name, shape: JSON.parse(row.shape), feed: row.feed, rings: row.rings,
    stamina: 1, mass: 1, energy: 100, balance: 100 };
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

function publicMatch(game) {
  return { fighters: game.fighters.map(({ lastHit, frenzyHits, ...pig }) => pig), arena: game.arena, time: game.time,
    duration: game.duration, result: game.result, effects: game.effects, modeKey: game.modeKey };
}

export function createApi(engine, options = {}) {
  const E = engine;
  const defaultIterations = options.iterations ?? 600_000;
  return async function api(request, db, pepper = '', legacyPeppers = {}, sitesAuth = null, ecsProofKey = '') {
    const url = new URL(request.url);
    const route = url.pathname.slice(5).split('/');
    const method = request.method;
    const now = Date.now();
    const statement = (sql, ...args) => db.prepare(sql).bind(...args);
    const one = (sql, ...args) => statement(sql, ...args).first();
    const all = async (sql, ...args) => (await statement(sql, ...args).all()).results;
    const run = (sql, ...args) => statement(sql, ...args).run();
    function credentialPepper(origin) {
      if (!origin) return pepper;
      if (Object.hasOwn(legacyPeppers, origin) && typeof legacyPeppers[origin] === 'string') return legacyPeppers[origin];
      fail(503, '旧站账号服务暂不可用，请稍后再试。');
    }
    function importedOrigin(value) {
      return value === 'ecs' || value === 'sites' ? value : '';
    }
    function findAccount(handle, origin) {
      return origin ? one(`SELECT a.* FROM accounts a JOIN account_imports i ON a.id=i.account_id
        WHERE i.legacy_handle=? AND i.origin=?`, handle, origin) : one('SELECT * FROM accounts WHERE handle=?', handle);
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
    async function verifySites(accountId, path, fields) {
      const legacy = await one("SELECT legacy_id,legacy_handle FROM account_imports WHERE account_id=? AND origin='sites'", accountId);
      if (!legacy?.legacy_id || !sitesAuth) fail(503, 'Sites 旧账号暂时无法校验。');
      const result = await sitesAuth(path, { ...fields, username: legacy.legacy_handle });
      return path === 'login' ? result?.me?.id === legacy.legacy_id : result?.ok === true;
    }
    const cookies = (request.headers.get('cookie') || '').split(';').map(part => part.trim());
    const findCookie = name => cookies.find(part => part.startsWith(name + '='))?.slice(name.length + 1);
    const legacyCookie = findCookie(ONLINE_SESSION);
    const cookie = findCookie(HTTPS_SESSION) || legacyCookie;
    async function limit(bucket, max, windowMs) {
      const slot = Math.floor(now / windowMs);
      const current = await one(`INSERT INTO auth_limits(bucket,slot,attempts) VALUES (?,?,1)
        ON CONFLICT(bucket) DO UPDATE SET slot=excluded.slot,
        attempts=CASE WHEN auth_limits.slot=excluded.slot THEN auth_limits.attempts+1 ELSE 1 END
        RETURNING attempts`, bucket, slot);
      if (current.attempts > max) fail(429, '操作太频繁，请稍后再试。');
    }
    async function user() {
      if (!/^[a-f0-9]{64}$/.test(cookie || '')) return null;
      return one(`SELECT a.* FROM sessions s JOIN accounts a ON a.id=s.account_id
        WHERE s.token_hash=? AND s.expires_at>?`, await digest(cookie), now);
    }
    async function recovery(route, body) {
      const name = inputText(body.username).toLowerCase();
      const origin = importedOrigin(body.origin);
      const ip = request.headers.get('cf-connecting-ip') || 'local';
      await limit('recovery-ip:' + await digest(ip), 18, 15 * 60_000);
      await limit('recovery-name:' + await digest(name), 5, 15 * 60_000);
      const account = await findAccount(name, origin);
      const me = account && await one(`SELECT a.id,a.password_hash,r.question,r.salt,r.answer_hash,r.iterations,r.answer_origin
        FROM accounts a JOIN account_recovery r ON r.account_id=a.id WHERE a.id=?`, account.id);
      if (route === 'question') return response({ question: me?.question || '请输入你设定的找回答案。' });
      const answer = inputText(body.answer);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!answer || answer.length > 128 || password.length < 6 || password.length > 128)
        fail(400, '请填写有效的找回答案和新密码。');
      const verified = me?.answer_origin === 'sites' ? await verifySites(me.id, 'recovery/reset', { answer, password })
        : me?.answer_origin === 'ecs' && ecsProofKey
          ? await verifyEcsProof('recovery/reset', [name, answer, password])
          : equalHash(await passwordHash(answer, me?.salt || '00000000000000000000000000000000',
          me?.iterations || defaultIterations, credentialPepper(me?.answer_origin)), me?.answer_hash || '');
      if (!me || !verified) fail(401, '校验未通过，或账号未设置找回。');
      const salt = randomHex(16);
      const hash = await passwordHash(password, salt, defaultIterations, pepper);
      const [changed] = await db.batch([
        statement(`UPDATE accounts SET salt=?,password_hash=?,iterations=?,password_origin='' WHERE id=? AND password_hash=?
          AND EXISTS(SELECT 1 FROM account_recovery WHERE account_id=? AND answer_hash=?)`,
        salt, hash, defaultIterations, me.id, me.password_hash, me.id, me.answer_hash),
        statement('DELETE FROM sessions WHERE account_id=? AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND password_hash=?)',
          me.id, me.id, hash)
      ]);
      if (!changed.meta.changes) fail(409, '账号设置已变化，请重试。');
      await run('DELETE FROM auth_limits WHERE bucket=?',
        'login-account-ip:' + await digest(JSON.stringify([name, ip])));
      return response({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) });
    }
    async function login(body, register) {
      const name = inputText(body.username);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!/^[\p{L}\p{N}_-]{2,20}$/u.test(name)) fail(400, '用户名需要 2–20 个字母、汉字、数字、下划线或短横线。');
      if (register && password.length < 6) fail(400, '注册密码至少需要 6 个字符。');
      if (!password || password.length > 128) fail(400, '请输入有效的密码。');
      const handle = name.toLowerCase();
      const origin = register ? '' : importedOrigin(body.origin);
      const ip = request.headers.get('cf-connecting-ip') || 'local';
      await limit((register ? 'register-ip:' : 'login-ip:') + await digest(ip),
        register ? 20 : 60, 15 * 60_000);
      const loginBucket = 'login-account-ip:' + await digest(JSON.stringify([handle, ip]));
      let account = await findAccount(handle, origin);
      if (register) {
        if (account) fail(409, '这个用户名已被使用。');
        const { question, answer } = recoveryFields(body, password);
        const id = randomHex(12), salt = randomHex(16);
        const answerSalt = randomHex(16);
        const [hash, answerHash] = await Promise.all([
          passwordHash(password, salt, defaultIterations, pepper),
          passwordHash(answer, answerSalt, defaultIterations, pepper)
        ]);
        const [created] = await db.batch([
          statement(`INSERT INTO accounts(id,handle,display_name,salt,password_hash,iterations,shape)
            VALUES (?,?,?,?,?,?,?) ON CONFLICT(handle) DO NOTHING`,
          id, handle, name, salt, hash, defaultIterations, JSON.stringify(E.DEFAULT_SHAPE)),
          statement(`INSERT INTO account_recovery(account_id,question,salt,answer_hash,iterations)
            SELECT id,?,?,?,? FROM accounts WHERE id=?`, question, answerSalt, answerHash, defaultIterations, id)
        ]);
        if (!created.meta.changes) fail(409, '这个用户名已被使用。');
        account = await one('SELECT * FROM accounts WHERE id=?', id);
      } else {
        await limit(loginBucket, 10, 15 * 60_000);
        const verified = account?.password_origin === 'sites' ? await verifySites(account.id, 'login', { password })
          : account?.password_origin === 'ecs' && ecsProofKey
            ? await verifyEcsProof('login', [handle, password])
            : equalHash(await passwordHash(password, account?.salt || '00000000000000000000000000000000',
            account?.iterations || defaultIterations, credentialPepper(account?.password_origin)), account?.password_hash || '');
        if (!account || !verified)
          fail(401, '用户名或密码不正确。请确认使用注册时的试玩地址，或点「忘记密码」。');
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
      const token = randomHex(32);
      const session = await run(`INSERT INTO sessions SELECT ?,id,? FROM accounts WHERE id=? AND password_hash=?`,
        await digest(token), now + SESSION_LIFE, account.id, account.password_hash);
      if (!session.meta.changes) fail(409, '账号设置已变化，请重新登录。');
      if (!register) await run('DELETE FROM auth_limits WHERE bucket=?', loginBucket);
      return response({ me: profile(account) }, register ? 201 : 200,
        { 'Set-Cookie': sessionCookie(request, token, SESSION_LIFE / 1000) });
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
      return { me: profile(me), friends, invites, rooms };
    }
    async function members(room) {
      return all(`SELECT a.*,m.team FROM room_members m JOIN accounts a ON a.id=m.account_id
        WHERE m.room_id=? ORDER BY m.joined_at, a.id`, room.id);
    }
    function roomSummary(room, accounts) {
      return { id: room.id, mode: room.mode, status: room.status, host: room.host,
        members: accounts.map(a => ({ id: a.id, name: a.display_name, team: a.team })) };
    }
    async function battle(room, me, input) {
      const control = sanitizeInput(input);
      for (let attempt = 0; attempt < 7; attempt++) {
        const state = JSON.parse(room.state);
        if (room.status === 'done') return response({
          game: publicMatch(state.game), reward: state.rewards[me.id] || 0
        });
        const previous = state.inputs[me.id];
        const clock = Math.max(now, state.clock);
        const elapsed = Math.min(.28, (clock - state.clock) / 1000);
        // The command received now applies to the next interval. Edges survive zero-step requests.
        const inputs = Object.fromEntries(Object.entries(state.inputs)
          .filter(([, saved]) => clock - saved.at < 480)
          .map(([id, saved]) => [id, saved.control]));
        state.acc = Math.min(.32, state.acc + elapsed);
        let advanced = false;
        while (state.acc >= 1 / 60 && !state.game.result) {
          E.updateMatch(state.game, inputs, 1 / 60);
          state.acc -= 1 / 60;
          if (!advanced) {
            for (const saved of Object.values(state.inputs)) {
              saved.control.fart = saved.control.boost = false;
            }
          }
          advanced = true;
        }
        control.fart ||= !advanced && previous?.control.fart === true;
        control.boost ||= !advanced && previous?.control.boost === true;
        state.inputs[me.id] = { at: clock, control };
        state.clock = clock;
        const game = state.game;
        if (!game.result && clock - state.started > (game.duration + 8) * 1000) {
          game.result = { team: null, winner: 'draw', reason: 'time' };
        }
        if (game.result) {
          const humans = game.fighters.filter(p => !p.bot);
          state.rewards = Object.fromEntries(humans.filter(p => p.team === game.result.team)
            .map(p => [p.id, WIN_FEED]));
          const settlement = humans.map(p => statement(`INSERT OR IGNORE INTO payouts(room_id,account_id,feed,rings)
            SELECT id,?,?,? FROM rooms WHERE id=? AND revision=? AND status='active'`,
          p.id, state.rewards[p.id] || 0, p.ko, room.id, room.revision));
          const results = await db.batch([...settlement, statement(`UPDATE rooms SET state=?,status='done',revision=revision+1
            WHERE id=? AND revision=? AND status='active'`, JSON.stringify(state), room.id, room.revision)]);
          if (results.at(-1).meta.changes) return response({ game: publicMatch(game), reward: state.rewards[me.id] || 0 });
        } else {
          const saved = await run(`UPDATE rooms SET state=?,revision=revision+1
            WHERE id=? AND revision=? AND status='active'`, JSON.stringify(state), room.id, room.revision);
          if (saved.meta.changes) return response({ game: publicMatch(game) });
        }
        room = await one('SELECT * FROM rooms WHERE id=?', room.id);
      }
      fail(409, '对局状态正在同步，请重试。');
    }
    async function roomsHandler(me, body) {
      if (route.length === 1 && method === 'POST') {
        if (!Object.hasOwn(E.MODES, body.mode)) fail(400, '请选择有效的对局模式。');
        await limit('rooms:' + me.id, 12, 15 * 60_000);
        const id = randomHex(12);
        await db.batch([
          statement('INSERT INTO rooms(id,host,mode,created_at) VALUES (?,?,?,?)', id, me.id, body.mode, now),
          statement('INSERT INTO room_members(room_id,account_id,joined_at) VALUES (?,?,?)', id, me.id, now)
        ]);
        return response({ id }, 201);
      }
      const [, id, action] = route;
      if (!matchId.test(id || '')) fail(404, '房间不存在。');
      const room = await one('SELECT * FROM rooms WHERE id=? AND created_at>?', id, now - ROOM_LIFE);
      if (!room) fail(404, '房间不存在或已过期。');
      const membership = await one('SELECT 1 FROM room_members WHERE room_id=? AND account_id=?', id, me.id);
      const host = room.host === me.id;
      const mode = E.MODES[room.mode];
      const max = mode.slots, teamSize = mode.teams ? max / mode.teams : max;
      if (action === 'join' && method === 'POST') {
        if (membership) return response({ id });
        const joined = await run(`INSERT OR IGNORE INTO room_members
          SELECT r.id,i.account_id,?,i.team FROM room_invites i JOIN rooms r ON r.id=i.room_id
          WHERE i.room_id=? AND i.account_id=? AND r.status='waiting'
          AND (SELECT count(*) FROM room_members m WHERE m.room_id=r.id)<?
          AND (SELECT count(*) FROM room_members m WHERE m.room_id=r.id AND m.team=i.team)<?`,
        now, id, me.id, max, teamSize);
        if (!joined.meta.changes) fail(409, '邀请已失效，房间已满或比赛已开始。');
        return response({ id });
      }
      if (!membership) fail(403, '你尚未加入这个房间。');
      if (route.length === 2 && method === 'GET') return response(roomSummary(room, await members(room)));
      if (action === 'input' && method === 'POST') {
        if (room.status === 'waiting') fail(409, '比赛还未开始。');
        return battle(room, me, body);
      }
      if (room.status !== 'waiting' || !host) fail(403, '只有房主能在等候阶段操作。');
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
        const roster = accounts.sort((a, b) => Number(b.id === room.host) - Number(a.id === room.host))
          .map(a => ({ id: a.id, name: a.display_name, profile: profile(a), team: a.team }));
        const game = E.createMatch(roster, room.mode, E.nextArena());
        const state = { game, clock: now, started: now, acc: 0, inputs: {}, rewards: {} };
        const saved = await run(`UPDATE rooms SET status='active',state=?,revision=revision+1 WHERE id=?
          AND status='waiting' AND (SELECT count(*) FROM room_members WHERE room_id=?)=?`,
        JSON.stringify(state), id, id, accounts.length);
        if (!saved.meta.changes) fail(409, '房间有新成员或已经开局，请刷新房间。');
        return response({ id });
      }
      fail(404, '没有这个房间操作。');
    }
    try {
      if (!db || (options.requirePepper && !pepper)) {
        return response({ available: false, error: '联机服务尚未配置。' }, 503);
      }
      const origin = request.headers.get('origin');
      if (method === 'POST' && origin && origin !== url.origin) fail(403, '请求来源无效。');
      const body = method === 'POST' ? await readJson(request) : {};
      if (method === 'POST' && route.length === 1 && ['register', 'login'].includes(route[0])) {
        return await login(body, route[0] === 'register');
      }
      if (method === 'POST' && route.length === 2 && route[0] === 'recovery' && ['question', 'reset'].includes(route[1]))
        return await recovery(route[1], body);
      const me = await user();
      if (route[0] === 'me' && method === 'GET') return response({ available: true, me: me ? profile(me) : null,
        legacyOrigins: [...Object.keys(legacyPeppers).filter(origin => typeof legacyPeppers[origin] === 'string'),
          ...(sitesAuth ? ['sites'] : [])] });
      if (method === 'POST' && route[0] === 'logout') {
        const tokens = [...new Set([cookie, legacyCookie])].filter(token => /^[a-f0-9]{64}$/.test(token || ''));
        if (tokens.length) await db.batch(await Promise.all(tokens.map(async token =>
          statement('DELETE FROM sessions WHERE token_hash=?', await digest(token)))));
        return response({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) });
      }
      if (!me) fail(401, '请先登录。');
      if (route.length === 2 && route[0] === 'recovery' && route[1] === 'setup' && method === 'POST') {
        const password = typeof body.password === 'string' ? body.password : '';
        const { question, answer } = recoveryFields(body, password);
        await limit('recovery-setup:' + me.id, 5, 15 * 60_000);
        if (!equalHash(await passwordHash(password, me.salt, me.iterations, credentialPepper(me.password_origin)), me.password_hash))
          fail(401, '当前密码不正确。');
        const salt = randomHex(16);
        const hash = await passwordHash(answer, salt, defaultIterations, pepper);
        const saved = await run(`INSERT INTO account_recovery(account_id,question,salt,answer_hash,iterations)
          SELECT id,?,?,?,? FROM accounts WHERE id=? AND password_hash=?
          ON CONFLICT(account_id) DO UPDATE SET question=excluded.question,salt=excluded.salt,
            answer_hash=excluded.answer_hash,iterations=excluded.iterations,answer_origin=''`,
        question, salt, hash, defaultIterations, me.id, me.password_hash);
        if (!saved.meta.changes) fail(409, '账号设置已变化，请重试。');
        return response({ ok: true });
      }
      if (route.length === 1 && route[0] === 'leaderboard' && method === 'GET') {
        const page = url.searchParams.get('page') ?? '1';
        if (!/^[1-9]\d{0,8}$/.test(page)) fail(400, '页码无效。');
        const pageSize = 20;
        const offset = (Number(page) - 1) * pageSize;
        const entries = await all(`SELECT id, display_name, rings FROM accounts
          ORDER BY rings DESC, handle ASC LIMIT ? OFFSET ?`, pageSize + 1, offset);
        return response({ page: Number(page), hasNext: entries.length > pageSize,
          players: entries.slice(0, pageSize).map((entry, index) => ({
            rank: offset + index + 1, name: entry.display_name, rings: entry.rings, self: entry.id === me.id
          })) });
      }
      if (route[0] === 'lobby' && method === 'GET') return response(await lobby(me));
      if (route[0] === 'rooms') return await roomsHandler(me, body);
      if (route[0] === 'shape' && method === 'POST') {
        const shape = safeShape(body.shape, E);
        await run('UPDATE accounts SET shape=? WHERE id=?', JSON.stringify(shape), me.id);
        return response({ shape });
      }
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

async function readJson(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.startsWith('application/json')) fail(415, '请发送 JSON。');
  const reader = request.body?.getReader();
  if (!reader) return {};
  const decoder = new TextDecoder();
  let text = '', length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 8192) {
      await reader.cancel();
      fail(413, '请求太大。');
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const data = JSON.parse(text + decoder.decode());
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Handled as invalid JSON below. */ }
  fail(400, '数据格式错误。');
}
