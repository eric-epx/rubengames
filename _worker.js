/**
 * Ruben Games — the server (runs on Cloudflare Pages, data in Cloudflare D1).
 *
 * Every page on the site is a plain file. The pages talk to this code by POSTing
 * { fn: 'lbInit', args: [...] } to /api, and get back { ok: true, result } or { ok: false, error }.
 * Errors that start with "AUTH:" tell the page to show the sign-in screen again.
 *
 * Needs ONE setting in Cloudflare: a D1 database binding named DB (see the setup guide).
 * There are no passwords or keys in this file. The session secret is made automatically and
 * kept in the database; the admin password is kept there too, salted and scrambled.
 *
 * THIS FILE IS BUILT from cf/worker_src.js by build_site.js (it fills in the game list).
 */

// The games (from the arcade list) and their leaderboard cheat guards
const GAMES = [
  {
    "id": "balloon",
    "title": "Blowin' in the Wind",
    "emoji": "🎃",
    "color": "#ff7a00"
  },
  {
    "id": "snowman",
    "title": "Feisty Frosty",
    "emoji": "⛄",
    "color": "#6cb4ef"
  },
  {
    "id": "chocoholic",
    "title": "Confessions of a Chocoholic",
    "emoji": "🍫",
    "color": "#ef5f86"
  },
  {
    "id": "forest",
    "title": "Forest Quest",
    "emoji": "🌲",
    "color": "#e8b64a"
  },
  {
    "id": "duck",
    "title": "Duck Dinner",
    "emoji": "🦆",
    "color": "#e0874a"
  },
  {
    "id": "door",
    "title": "Door Dasher",
    "emoji": "🍕",
    "color": "#d23a2a"
  },
  {
    "id": "snow",
    "title": "Chimney",
    "emoji": "🏂",
    "color": "#2f7fd8"
  },
  {
    "id": "dino",
    "title": "Jurassic Paint",
    "emoji": "🦖",
    "color": "#4d8a22"
  },
  {
    "id": "south",
    "title": "Southbank",
    "emoji": "🛹",
    "color": "#3a8f1c"
  },
  {
    "id": "wick",
    "title": "The Wick",
    "emoji": "🏍️",
    "color": "#d9822b"
  },
  {
    "id": "fable",
    "title": "Fable",
    "emoji": "⛰️",
    "color": "#5a8f29"
  },
  {
    "id": "sherman",
    "title": "Sherman",
    "emoji": "🎖️",
    "color": "#5b6a3a"
  },
  {
    "id": "opex",
    "title": "Opex",
    "emoji": "🎯",
    "color": "#c0392b"
  }
];
const LB_GAMES = {
  // Opex: no leaderboard (it's a team game, not a points game). Its matches are still counted as plays; any scores
  // saved before are kept but no longer shown, and no new ones are taken.
  "opex": {
    "noScores": true,
    "maxPerSecond": 6,
    "maxScore": 1500,
    "minSeconds": 15
  },
  // The Wick: the score is the race time in hundredths (penalties added, style bonuses taken off, at most 60 s of them).
  // A race takes well over a minute and a half of riding, whatever the final time says.
  "wick": {
    "lowerIsBetter": true,
    "minScore": 6000,
    "maxScore": 60000,
    "minSeconds": 90,
    "bonusMax": 60
  },
  // Fable: points for rings, landings, wall airs, spins and flips, like Chimney
  "fable": {
    "maxPerSecond": 200,
    "maxScore": 25000
  },
  // Sherman: the score is enemy tanks destroyed in a campaign (530 in all 100 missions; a co-op player could take more
  // than their share of the 20 missions' 122). Tanks go one at a time, a few seconds apiece at the very least.
  "sherman": {
    "maxPerSecond": 1,
    "maxScore": 700,
    "minSeconds": 8
  },
  "south": {
    "maxPerSecond": 50,
    "maxScore": 6000
  },
  "dino": {
    "levels": 12,
    "minSeconds": 90
  },
  "snow": {
    "maxPerSecond": 200,
    "maxScore": 25000
  },
  "duck": {
    "maxPerSecond": 0.6,
    "maxScore": 300
  },
  "door": {
    "maxPerSecond": 3.5,
    "maxScore": 450
  },
  "forest": {
    "maxPerSecond": 6,
    "maxScore": 2500
  },
  "chocoholic": {
    "maxPerSecond": 6,
    "maxScore": 800
  },
  "snowman": {
    "maxPerSecond": 2.5,
    "maxScore": 400
  },
  "balloon": {
    "lowerIsBetter": true,
    "minScore": 150,
    "maxScore": 60000
  }
};

const LB_LEVELS = ['easy', 'medium', 'hard'];
const LB_MIN_SECONDS = 2;
const LB_NAME_MAX = 24;
const AUTH_USER_MAX = 20;
const AUTH_TOKEN_DAYS = 30;
const AP_TOKEN_HOURS = 12;
const AP_MAX_FAILS = 6;            // wrong admin passwords before a 15-minute lockout
const TZ = 'America/Denver';

// ============================================================================ request handling

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/live') return liveConnect(request, env, url);
    if (url.pathname.startsWith('/live-server/')) return new Response('Not found', { status: 404 });   // the room server's source, not a page
    if (url.pathname === '/api' || url.pathname === '/api/') {
      if (request.method !== 'POST') return json({ ok: false, error: 'Use POST.' }, 405);
      let body;
      try { body = JSON.parse(await request.text()); } catch (e) { return json({ ok: false, error: 'Bad request.' }, 400); }
      const fn = body && body.fn, args = Array.isArray(body && body.args) ? body.args : [];
      const handler = Object.prototype.hasOwnProperty.call(API, fn) ? API[fn] : null;
      if (!handler) return json({ ok: false, error: 'Unknown request: ' + fn }, 404);
      if (!env.DB) return json({ ok: false, error: 'The database isn\'t connected yet (add a D1 binding named DB in Cloudflare).' }, 500);
      try {
        const c = new Ctx(env, request);
        await c.schema();
        const result = await handler(c, ...args);
        return json({ ok: true, result: result === undefined ? null : result });
      } catch (e) {
        const msg = e && e.userFacing ? e.message : (e && /^AUTH:/.test(e.message) ? e.message : null);
        if (!msg) console.error(fn, e && e.stack || e);
        return json({ ok: false, error: msg || 'Something went wrong on the server. Please try again.' }, 200);
      }
    }
    // the game once called Fabel is now Fable
    if (/^\/fabel(\.html)?$/.test(url.pathname)) return Response.redirect(url.origin + '/fable', 301);
    // old Apps Script style links: /?game=door → /door, /?page=admin → /admin
    if (url.pathname === '/' && (url.searchParams.get('game') || url.searchParams.get('page'))) {
      const to = (url.searchParams.get('game') || url.searchParams.get('page') || '').replace(/[^a-z0-9_-]/gi, '');
      if (to) return Response.redirect(url.origin + '/' + to, 302);
    }
    // every other address is a normal file (pages, images…). Pages are always re-checked with the server,
    // so a new version of a game shows up straight away instead of an old copy from the browser's cache.
    const res = await env.ASSETS.fetch(request);
    const type = res.headers.get('Content-Type') || '';
    if (!type.includes('text/html') && !/\.js$/.test(url.pathname)) return res;
    const out = new Response(res.body, res);
    out.headers.set('Cache-Control', 'no-cache');
    return out;
  }
};

// ---------------------------------------------------------------- live play (Southbank)
// A signed-in player's game opens a WebSocket here. We check who they are, then pass the connection to the
// game's room (a Durable Object in the separate "rubengames-live" worker, bound to this site as LIVE)
// with their player name and avatar attached, so nobody can pretend to be someone else.
const LIVE_ROOMS = ['south'];
// group races in The Wick: one room per 5-digit code the organizer was given
const LIVE_ROOM_PATTERNS = [/^wick-\d{5}$/, /^opex-\d{5}$/, /^sherman-\d{5}$/];
async function liveConnect(request, env, url) {
  if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected a WebSocket.', { status: 426 });
  if (!env.LIVE) return new Response('Live play isn\'t set up yet.', { status: 503 });
  if (!env.DB) return new Response('No database.', { status: 503 });
  const origin = request.headers.get('Origin');
  if (origin && new URL(origin).host !== url.host) return new Response('Wrong site.', { status: 403 });
  const room = url.searchParams.get('room') || '';
  if (!LIVE_ROOMS.includes(room) && !LIVE_ROOM_PATTERNS.some(re => re.test(room))) return new Response('Unknown room.', { status: 404 });
  let key, name, av;
  try {
    const c = new Ctx(env, request);
    await c.schema();
    const s = await c.session(url.searchParams.get('t'));
    name = await c.playerName(s.id);
    av = await c.avatar(s.id);
    key = await c.playerKey(s.id);
  } catch (e) {
    return new Response('Please sign in again.', { status: 401 });
  }
  const headers = new Headers();
  headers.set('Upgrade', 'websocket');
  for (const h of ['Sec-WebSocket-Key', 'Sec-WebSocket-Version', 'Sec-WebSocket-Extensions']) {
    const v = request.headers.get(h); if (v) headers.set(h, v);
  }
  headers.set('X-RG-Key', key);
  headers.set('X-RG-Name', encodeURIComponent(name));
  headers.set('X-RG-Avatar', JSON.stringify(av || null));
  const stub = env.LIVE.get(env.LIVE.idFromName(room));
  return stub.fetch(new Request('https://live.internal/' + room, { headers }));
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
/** An error whose message is meant for the player. */
function oops(message) { const e = new Error(message); e.userFacing = true; return e; }
function authErr(message) { const e = new Error('AUTH: ' + (message || 'Please sign in again.')); e.userFacing = true; return e; }

// ============================================================================ the API (names match the old Apps Script functions)

const API = {
  // ---------------------------------------------------------------- players
  /** The "Who's playing?" list: every player's user name and leaderboard name, nothing else. */
  async authList(c) {
    const rows = await c.all('SELECT username, display_name FROM players WHERE username IS NOT NULL ORDER BY lower(display_name) LIMIT 3000');
    return rows.filter(r => !isRude(r.display_name) && !isRude(r.username))       // existing rude names stay off the public list
               .map(r => ({ u: r.username, n: r.display_name || r.username }));
  },

  /** Create a new player (no password). */
  async authSignUp(c, username) {
    const u = cleanUser(username), id = 'u:' + u.toLowerCase();
    const taken = await c.first('SELECT COUNT(*) AS n FROM players WHERE id = ? OR lower(username) = lower(?) OR lower(display_name) = lower(?)', id, u, u);
    if (taken && taken.n > 0) throw oops('There\'s already a player called "' + u + '". Pick them from the list, or add a letter or number to make a new name.');
    const now = Date.now();
    try {
      await c.run('INSERT INTO players (id, username, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, u, u, now, now);
    } catch (e) {
      throw oops('There\'s already a player called "' + u + '". Pick them from the list.');
    }
    return { token: await c.makeToken(id, u), name: u, user: u, avatar: null };
  },

  /** Sign in by picking your name. */
  async authSignIn(c, who) {
    const u = String(who == null ? '' : who).replace(/\s+/g, ' ').trim();
    if (!u) throw oops('Type your name.');
    let p = await c.first('SELECT id, username, display_name FROM players WHERE lower(username) = lower(?) LIMIT 1', u);
    if (!p) p = await c.first('SELECT id, username, display_name FROM players WHERE lower(display_name) = lower(?) AND username IS NOT NULL LIMIT 1', u);
    if (!p) throw oops('There\'s no player called "' + u + '" yet. Tap "New player" to join.');
    return { token: await c.makeToken(p.id, p.username), name: p.display_name, user: p.username, avatar: await c.avatar(p.id) };
  },

  /** No passwords any more; kept so an old page can't break anything. */
  async authChangePassword() { throw oops('Players don\'t have passwords any more.'); },

  async authMe(c, token) {
    const s = await c.session(token);
    return { name: await c.playerName(s.id), user: s.user, avatar: await c.avatar(s.id) };
  },

  /** Save the player's avatar (the look of their skater / snowboarder in Southbank and Chimney). */
  async avSet(c, token, avatar) {
    const s = await c.session(token);
    await c.playerName(s.id);
    const av = cleanAvatar(avatar);
    await c.run('INSERT INTO avatars (player_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (player_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
                s.id, JSON.stringify(av), Date.now());
    return { avatar: av };
  },

  // ---------------------------------------------------------------- leaderboards
  async lbInit(c, token, game, level) {
    checkGame(game); level = checkLevel(level, game);
    const s = await c.session(token);
    const name = await c.playerName(s.id);
    return { name, board: await c.board(game, level, s.id, '') };
  },

  async lbBoard(c, token, game, level) {
    checkGame(game);
    let id = '';
    try { id = (await c.session(token)).id; } catch (e) {}
    return c.board(game, checkLevel(level, game), id, '');
  },

  async lbSetName(c, token, newName) {
    const s = await c.session(token);
    const nm = cleanName(newName);
    if (!nm.ok) throw oops(nm.error);
    await c.playerName(s.id);
    if (await c.nameTaken(nm.value, s.id)) throw oops('Sorry, "' + nm.value + '" is already taken. Try another name.');
    await c.run('UPDATE players SET display_name = ?, updated_at = ? WHERE id = ?', nm.value, Date.now(), s.id);
    return { name: nm.value };
  },

  /** A game starts: count the play, and hand back a one-time ticket for saving its score. */
  async lbStartRun(c, token, game, level) {
    const cfg = checkGame(game);
    if (cfg.noScores) throw oops('This game has no leaderboard.');
    const s = await c.session(token);
    if (cfg.levels) {
      // a level can only be played for the leaderboard once the one before it has been completed
      const n = runLevelNum(level, cfg);
      if (!n) throw oops('Unknown level: ' + level);
      const b = await c.first('SELECT score FROM bests WHERE game = ? AND difficulty = ? AND player_id = ?', game, 'levels', s.id);
      if (n > (b ? b.score : 0) + 1) throw oops('Finish level ' + (n - 1) + ' first to unlock level ' + n + '.');
    } else level = checkLevel(level);
    const runId = crypto.randomUUID(), now = Date.now();
    await c.run('INSERT INTO plays (play_id, player_id, game, difficulty, played_at, day, done) VALUES (?, ?, ?, ?, ?, ?, 0)',
                runId, s.id, game, level, now, denverDay(now));
    return runId;
  },

  /** A free-play session (no timer, no score, e.g. a Southbank Fun Session): counted as a game played, and as complete
      the moment it starts, however long the player stays. No ticket: it can't save a score. (At most one a minute.) */
  async lbFunPlay(c, token, game) {
    checkGame(game);
    const s = await c.session(token), now = Date.now();
    const recent = await c.first('SELECT play_id FROM plays WHERE player_id = ? AND game = ? AND difficulty = ? AND played_at > ?', s.id, game, 'fun', now - 60000);
    if (recent) return true;
    await c.run('INSERT INTO plays (play_id, player_id, game, difficulty, played_at, day, done) VALUES (?, ?, ?, ?, ?, ?, 1)',
                crypto.randomUUID(), s.id, game, 'fun', now, denverDay(now));
    return true;
  },

  /** A game was quit early (Esc): forget its ticket, so it isn't counted as a play and can't save a score. */
  async lbCancelRun(c, token, game, runId) {
    checkGame(game);
    const s = await c.session(token);
    await c.run('DELETE FROM plays WHERE play_id = ? AND player_id = ? AND game = ? AND done = 0', String(runId || ''), s.id, game);
    return true;
  },

  /** A game ends: check the score is possible, save it, and return the updated Top 10. */
  async lbSubmitScore(c, token, game, runId, score, outcome) {
    const cfg = checkGame(game);
    if (cfg.noScores) throw oops('This game has no leaderboard.');
    const s = await c.session(token);
    const bad = oops('This game could not be verified, so the score was not saved.');
    if (!runId) throw bad;
    const run = await c.first('SELECT player_id, game, difficulty, played_at, done FROM plays WHERE play_id = ?', String(runId));
    if (!run || run.done || run.player_id !== s.id || run.game !== game) throw bad;
    if (Date.now() - run.played_at > 3600000) throw bad;   // tickets last an hour
    const used = await c.run('UPDATE plays SET done = 1 WHERE play_id = ? AND done = 0', String(runId));
    if (!used.meta || used.meta.changes !== 1) throw bad;  // each ticket works once
    const seconds = (Date.now() - run.played_at) / 1000;
    score = Math.round(Number(score));
    const ok = cfg.levels
      // completing a level saves that level's number, and only after a believable time on the trail
      ? score === runLevelNum(run.difficulty, cfg) && score > 0 && seconds >= cfg.minSeconds
      : cfg.lowerIsBetter && cfg.bonusMax
      // races with time bonuses: a real ride's length, and a time no further under it than the bonuses allow
      // (pausing only makes the ride look longer); penalties can add a little over twice the time they cost
      ? score >= cfg.minScore && score <= cfg.maxScore && seconds >= cfg.minSeconds && score / 100 <= seconds * 3.5 + 2
      : cfg.lowerIsBetter
      ? score >= cfg.minScore && score <= cfg.maxScore && score / 100 <= seconds + 2
      : score >= 0 && score <= cfg.maxScore && seconds >= LB_MIN_SECONDS && score <= Math.ceil(seconds * cfg.maxPerSecond) + 3;
    if (!ok || !isFinite(score)) throw oops('That score looks impossible, so it was not saved.');
    outcome = String(outcome || '').replace(/[^a-z_]/gi, '').slice(0, 20);
    await c.playerName(s.id);
    const scoreId = crypto.randomUUID(), now = Date.now(), level = cfg.levels ? 'levels' : run.difficulty;
    const better = cfg.lowerIsBetter ? '<' : '>';
    await c.db.batch([
      c.stmt('INSERT INTO scores (score_id, game, difficulty, player_id, score, outcome, duration_s, played_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
             scoreId, game, level, s.id, score, outcome, Math.round(seconds * 10) / 10, now),
      // each player's best score per board, kept up to date so leaderboards stay fast
      c.stmt('INSERT INTO bests (game, difficulty, player_id, score, score_id, played_at) VALUES (?, ?, ?, ?, ?, ?) ' +
             'ON CONFLICT (game, difficulty, player_id) DO UPDATE SET score = excluded.score, score_id = excluded.score_id, played_at = excluded.played_at ' +
             'WHERE excluded.score ' + better + ' bests.score', game, level, s.id, score, scoreId, now)
    ]);
    return { board: await c.board(game, level, s.id, scoreId) };
  },

  // ---------------------------------------------------------------- admin page
  /** Is there an admin password yet? (A brand-new database first needs the import from Apps Script.) */
  async apStatus(c) {
    const pw = await c.setting('admin_pw');
    return { ready: !!pw };
  },

  /** Is this admin token still good? (Lets the admin play-test any level of a game.) */
  async apPing(c, token) {
    await c.adminCheck(token);
    return true;
  },

  async apLogin(c, password) {
    const stored = await c.setting('admin_pw');
    if (!stored) throw oops('This arcade hasn\'t been set up yet. Use "First-time setup" below.');
    await c.checkAdminPassword(stored, password);
    return { token: await c.makeAdminToken() };
  },

  async apData(c, token) {
    await c.adminCheck(token);
    const players = await c.all(
      'SELECT p.id, p.username, p.display_name, p.created_at, ' +
      '(SELECT COUNT(*) FROM scores s WHERE s.player_id = p.id) AS scores FROM players p ORDER BY lower(p.display_name)');
    const idx = new Map(), out = [];
    for (const r of players) {
      if (idx.has(r.id)) continue;
      idx.set(r.id, out.length);
      out.push({ key: await c.playerKey(r.id), name: r.display_name || r.username || 'Player', user: r.username || '', old: false,
                 made: r.created_at ? denverDay(r.created_at) : '', scores: r.scores || 0 });
    }
    // one row per player per game per day; the page adds them up any way it likes
    const rows = await c.all('SELECT player_id, game, day, COUNT(*) AS n FROM plays GROUP BY player_id, game, day ORDER BY day LIMIT 100000');
    const plays = [];
    for (const r of rows) {
      let i = idx.get(r.player_id);
      if (i === undefined) {
        i = out.length; idx.set(r.player_id, i);
        out.push({ key: await c.playerKey(r.player_id), name: '(deleted player)', user: '', old: false, made: '', scores: 0, gone: true });
      }
      plays.push([i, r.game, r.day, r.n]);
    }
    const games = GAMES.map(g => ({ id: g.id, title: g.title, emoji: g.emoji || '🎮', color: g.color || '#f0a64a' }));
    return { players: out, plays, games, today: denverDay(Date.now()) };
  },

  async apRename(c, token, key, newName) {
    await c.adminCheck(token);
    const p = await c.findPlayer(key);
    const nm = cleanName(newName);
    if (!nm.ok) throw oops(nm.error);
    if (await c.nameTaken(nm.value, p.id)) throw oops('"' + nm.value + '" is already taken.');
    await c.run('UPDATE players SET display_name = ?, updated_at = ? WHERE id = ?', nm.value, Date.now(), p.id);
    return { ok: true };
  },

  /** Delete a player. With moveToKey their scores + plays go to that player; without, they're erased too. */
  async apDelete(c, token, key, moveToKey) {
    await c.adminCheck(token);
    const p = await c.findPlayer(key), to = moveToKey ? await c.findPlayer(moveToKey) : null;
    if (to && to.id === p.id) throw oops('Pick a different player to move the scores to.');
    const st = [];
    if (to) {
      st.push(c.stmt('UPDATE scores SET player_id = ? WHERE player_id = ?', to.id, p.id));
      st.push(c.stmt('UPDATE plays SET player_id = ? WHERE player_id = ?', to.id, p.id));
      st.push(c.stmt('DELETE FROM bests WHERE player_id IN (?, ?)', p.id, to.id));
      st.push(...bestsRebuild(c, to.id));
    } else {
      st.push(c.stmt('DELETE FROM scores WHERE player_id = ?', p.id));
      st.push(c.stmt('DELETE FROM plays WHERE player_id = ?', p.id));
      st.push(c.stmt('DELETE FROM bests WHERE player_id = ?', p.id));
    }
    st.push(c.stmt('DELETE FROM avatars WHERE player_id = ?', p.id));
    st.push(c.stmt('DELETE FROM players WHERE id = ?', p.id));
    await c.db.batch(st);
    return { ok: true };
  },

  /** Erase every player, score and play (type ERASE). Signs everyone out, the admin too. Keeps the admin password. */
  async apEraseAll(c, token, confirm) {
    await c.adminCheck(token);
    if (confirm !== 'ERASE') throw oops('Type ERASE to confirm.');
    await c.db.batch([
      c.stmt('DELETE FROM scores'), c.stmt('DELETE FROM bests'), c.stmt('DELETE FROM plays'), c.stmt('DELETE FROM players'), c.stmt('DELETE FROM avatars'),
      c.stmt('DELETE FROM settings WHERE k = ?', 'auth_secret')
    ]);
    return { ok: true };
  },

  async apChangePassword(c, token, current, next) {
    await c.adminCheck(token);
    next = String(next || '');
    if (next.length < 8) throw oops('The new password needs at least 8 characters.');
    await c.checkAdminPassword(await c.setting('admin_pw'), current);
    await c.saveAdminPassword(next);
    return { ok: true };
  },

  /**
   * First-time setup: bring in the file exported from Apps Script, in chunks (the page sends a few
   * hundred rows per call). Allowed without signing in ONLY while no admin password exists; the
   * password typed on the page must match the admin password inside the export file.
   * After setup, an admin can import again (e.g. scores played on the old site in the meantime);
   * rows already here are skipped.
   */
  async apImport(c, token, part) {
    part = part || {};
    const stored = await c.setting('admin_pw');
    if (stored) await c.adminCheck(token);
    else {
      if (!part.adminHash || !/^[^$]+\$[A-Za-z0-9+/=]+$/.test(part.adminHash)) throw oops('This file has no admin password in it. Export it again with the newest ExportForCloudflare.gs.');
      await c.checkAdminPassword(part.adminHash, part.password);
    }
    const st = [];
    for (const p of (part.players || []).slice(0, 500)) {
      if (!p || !/^u:/.test(p.id) || !p.username) continue;
      st.push(c.stmt('INSERT OR IGNORE INTO players (id, username, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
                     p.id, String(p.username).slice(0, 40), String(p.name || p.username).slice(0, 40), Number(p.made) || Date.now(), Date.now()));
    }
    for (const s of (part.scores || []).slice(0, 500)) {
      if (!s || !LB_GAMES[s.game]) continue;
      st.push(c.stmt('INSERT OR IGNORE INTO scores (score_id, game, difficulty, player_id, score, outcome, duration_s, played_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                     String(s.sid), s.game, LB_LEVELS.includes(s.level) ? s.level : 'easy', String(s.pid), Math.round(Number(s.score) || 0),
                     String(s.outcome || '').slice(0, 20), Number(s.secs) || null, Number(s.at) || Date.now()));
    }
    for (const p of (part.plays || []).slice(0, 500)) {
      if (!p) continue;
      const at = Number(p.at) || Date.now();
      st.push(c.stmt('INSERT OR IGNORE INTO plays (play_id, player_id, game, difficulty, played_at, day, done) VALUES (?, ?, ?, ?, ?, ?, 1)',
                     String(p.id), String(p.pid), String(p.game).slice(0, 30), LB_LEVELS.includes(p.level) ? p.level : 'easy', at, denverDay(at)));
    }
    for (let i = 0; i < st.length; i += 100) await c.db.batch(st.slice(i, i + 100));
    if (part.last) {
      // all rows are in: rebuild every best score, then (first time only) save the admin password
      await c.db.batch([c.stmt('DELETE FROM bests'), ...bestsRebuild(c, null)]);
      if (!stored) await c.setSetting('admin_pw', part.adminHash);
      const n = await c.first('SELECT (SELECT COUNT(*) FROM players) AS players, (SELECT COUNT(*) FROM scores) AS scores, (SELECT COUNT(*) FROM plays) AS plays');
      return { done: true, counts: n, token: stored ? null : await c.makeAdminToken() };
    }
    return { done: false };
  }
};

/** Fill the bests table from scores (for one player, or everyone). Earliest of tied scores wins. */
function bestsRebuild(c, playerId) {
  const where = playerId ? ' AND player_id = ?' : '';
  return [true, false].map(lower => {
    const games = Object.keys(LB_GAMES).filter(g => !!LB_GAMES[g].lowerIsBetter === lower);
    if (!games.length) return null;
    const inList = games.map(() => '?').join(',');
    const sql = 'INSERT OR REPLACE INTO bests (game, difficulty, player_id, score, score_id, played_at) ' +
      'SELECT game, difficulty, player_id, score, score_id, played_at FROM (' +
      ' SELECT *, ROW_NUMBER() OVER (PARTITION BY game, difficulty, player_id ORDER BY score ' + (lower ? 'ASC' : 'DESC') + ', played_at ASC) AS rn' +
      ' FROM scores WHERE game IN (' + inList + ')' + where + ') WHERE rn = 1';
    return c.stmt(sql, ...games, ...(playerId ? [playerId] : []));
  }).filter(Boolean);
}

// ============================================================================ per-request helpers

class Ctx {
  constructor(env, request) { this.env = env; this.db = env.DB; this.request = request; }
  stmt(sql, ...args) { return this.db.prepare(sql).bind(...args.map(a => a === undefined ? null : a)); }
  async all(sql, ...args) { return (await this.stmt(sql, ...args).all()).results || []; }
  async first(sql, ...args) { return this.stmt(sql, ...args).first(); }
  async run(sql, ...args) { return this.stmt(sql, ...args).run(); }

  /** Makes the tables the first time (cheap afterwards: remembered for the life of this server copy). */
  async schema() {
    if (SCHEMA_DONE) return;
    await this.db.batch(SCHEMA.map(s => this.db.prepare(s)));
    // one-time leaderboard resets (each runs once, then is remembered in settings)
    // one-time renames (the game Fabel became Fable: its scores, bests and plays move with it)
    for (const r of ONE_TIME_RENAMES) {
      const done = await this.first('SELECT v FROM settings WHERE k = ?', r.key);
      if (done) continue;
      await this.db.batch([
        this.stmt('UPDATE OR IGNORE scores SET game = ? WHERE game = ?', r.to, r.from),
        this.stmt('UPDATE OR IGNORE bests SET game = ? WHERE game = ?', r.to, r.from),
        this.stmt('UPDATE OR IGNORE plays SET game = ? WHERE game = ?', r.to, r.from),
        this.stmt('INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)', r.key, String(Date.now()))
      ]);
    }
    for (const r of ONE_TIME_RESETS) {
      const done = await this.first('SELECT v FROM settings WHERE k = ?', r.key);
      if (done) continue;
      await this.db.batch([
        this.stmt('DELETE FROM scores WHERE game = ?', r.game),
        this.stmt('DELETE FROM bests WHERE game = ?', r.game),
        this.stmt('INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)', r.key, String(Date.now()))
      ]);
    }
    SCHEMA_DONE = true;
  }

  async setting(k) { const r = await this.first('SELECT v FROM settings WHERE k = ?', k); return r ? r.v : null; }
  async setSetting(k, v) { await this.run('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, v); }

  /** The secret that signs sessions: made once, kept in the database. */
  async secret() {
    if (this._secret) return this._secret;
    let s = await this.setting('auth_secret');
    if (!s) {
      await this.run('INSERT OR IGNORE INTO settings (k, v) VALUES (?, ?)', 'auth_secret', crypto.randomUUID() + crypto.randomUUID());
      s = await this.setting('auth_secret');
    }
    return (this._secret = s);
  }
  async sign(payload) {
    const key = await crypto.subtle.importKey('raw', enc(await this.secret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc(payload))));
  }
  async makeToken(id, user) {
    const payload = b64url(enc(JSON.stringify({ p: id, u: user, t: Date.now() })));
    return payload + '.' + await this.sign(payload);
  }
  async session(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 2 || !parts[0] || !safeEq(await this.sign(parts[0]), parts[1])) throw authErr();
    let data;
    try { data = JSON.parse(new TextDecoder().decode(unb64url(parts[0]))); } catch (e) { throw authErr(); }
    if (!data || !data.p || !(Date.now() - data.t < AUTH_TOKEN_DAYS * 86400000)) throw authErr();
    return { id: String(data.p), user: String(data.u || '') };
  }
  async playerName(id) {
    const r = await this.first('SELECT display_name FROM players WHERE id = ?', id);
    if (!r) throw authErr('That player no longer exists. Please sign in again.');
    return r.display_name;
  }
  /** The player's saved avatar, or null if they haven't made one yet. */
  async avatar(id) {
    const r = await this.first('SELECT data FROM avatars WHERE player_id = ?', id);
    if (!r) return null;
    try { return cleanAvatar(JSON.parse(r.data)); } catch (e) { return null; }
  }
  async nameTaken(name, id) {
    const r = await this.first('SELECT COUNT(*) AS n FROM players WHERE id != ? AND (lower(display_name) = lower(?) OR lower(COALESCE(username, \'\')) = lower(?))', id, name, name);
    return r && r.n > 0;
  }

  async board(game, level, id, scoreId) {
    if (LB_GAMES[game].noScores) return { level, lowerIsBetter: false, rows: [], best: null, rank: null, total: 0 };
    const lower = !!LB_GAMES[game].lowerIsBetter, ord = lower ? 'ASC' : 'DESC', beats = lower ? '<' : '>';
    const [top, me] = await this.db.batch([
      this.stmt('SELECT COALESCE(p.display_name, \'Player\') AS name, b.score, b.played_at, b.player_id = ? AS mine, b.score_id = ? AS latest ' +
                'FROM bests b LEFT JOIN players p ON p.id = b.player_id WHERE b.game = ? AND b.difficulty = ? ' +
                'ORDER BY b.score ' + ord + ', b.played_at ASC LIMIT 10', id || '', scoreId || '', game, level),
      this.stmt('SELECT (SELECT score FROM bests WHERE game = ? AND difficulty = ? AND player_id = ?) AS best, ' +
                '(SELECT COUNT(*) FROM bests WHERE game = ? AND difficulty = ?) AS total', game, level, id || '', game, level)
    ]);
    const m = (me.results || [])[0] || {};
    const board = { level, lowerIsBetter: lower, rows: [], best: null, rank: null, total: m.total || 0 };
    if (m.best !== null && m.best !== undefined) {
      const rk = await this.first('SELECT COUNT(*) AS n FROM bests WHERE game = ? AND difficulty = ? AND score ' + beats + ' ?', game, level, m.best);
      board.best = m.best; board.rank = (rk ? rk.n : 0) + 1;
    }
    for (const r of top.results || []) {
      board.rows.push({ name: !r.mine && isRude(r.name) ? 'Player' : r.name, score: r.score, day: niceDay(r.played_at), mine: !!r.mine, latest: !!r.latest });
    }
    return board;
  }

  // ---- admin
  async checkAdminPassword(stored, password) {
    const f = JSON.parse((await this.setting('apfail')) || '{"n":0,"t":0}');
    if (f.n >= AP_MAX_FAILS && Date.now() - f.t < 15 * 60000) throw oops('Too many wrong tries. Wait 15 minutes.');
    const parts = String(stored || '').split('$');
    if (!parts[1] || !safeEq(await pwHash(parts[0], String(password == null ? '' : password)), parts[1])) {
      const n = Date.now() - f.t < 15 * 60000 ? f.n + 1 : 1;
      await this.setSetting('apfail', JSON.stringify({ n, t: Date.now() }));
      throw oops('That isn\'t the admin password.');
    }
    if (f.n) await this.setSetting('apfail', '{"n":0,"t":0}');
  }
  async saveAdminPassword(pw) {
    const salt = crypto.randomUUID();
    await this.setSetting('admin_pw', salt + '$' + await pwHash(salt, pw));
  }
  async makeAdminToken() {
    const payload = b64url(enc(JSON.stringify({ adm: 1, t: Date.now() })));
    return payload + '.' + await this.sign('admin|' + payload);
  }
  async adminCheck(token) {
    const bad = authErr('Please sign in to the admin page again.');
    const parts = String(token || '').split('.');
    if (parts.length !== 2 || !safeEq(await this.sign('admin|' + parts[0]), parts[1])) throw bad;
    let d;
    try { d = JSON.parse(new TextDecoder().decode(unb64url(parts[0]))); } catch (e) { throw bad; }
    if (!d || d.adm !== 1 || !(Date.now() - d.t < AP_TOKEN_HOURS * 3600000)) throw bad;
  }
  /** Players are named to the admin page by an unguessable key, never by their id. */
  async playerKey(id) { return 'p' + (await this.sign('pk|' + id)).replace(/[^A-Za-z0-9]/g, '').slice(0, 22); }
  async findPlayer(key) {
    const rows = await this.all('SELECT id, display_name FROM players');
    for (const r of rows) if (await this.playerKey(r.id) === key) return r;
    throw oops('That player isn\'t there any more. Reload the admin page.');
  }
}

let SCHEMA_DONE = false;
// Southbank's points were rescaled to a tenth of the first version's, so its early test scores are cleared once.
const ONE_TIME_RENAMES = [{ key: 'rename:fabel:fable', from: 'fabel', to: 'fable' }];
const ONE_TIME_RESETS = [{ key: 'reset:south:points-v2', game: 'south' }];
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL, created_at INTEGER, updated_at INTEGER)',
  'CREATE TABLE IF NOT EXISTS scores (score_id TEXT PRIMARY KEY, game TEXT NOT NULL, difficulty TEXT NOT NULL, player_id TEXT NOT NULL, score INTEGER NOT NULL, outcome TEXT, duration_s REAL, played_at INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS scores_player ON scores (player_id)',
  'CREATE TABLE IF NOT EXISTS bests (game TEXT NOT NULL, difficulty TEXT NOT NULL, player_id TEXT NOT NULL, score INTEGER NOT NULL, score_id TEXT, played_at INTEGER, PRIMARY KEY (game, difficulty, player_id))',
  'CREATE INDEX IF NOT EXISTS bests_rank ON bests (game, difficulty, score)',
  'CREATE TABLE IF NOT EXISTS plays (play_id TEXT PRIMARY KEY, player_id TEXT NOT NULL, game TEXT NOT NULL, difficulty TEXT, played_at INTEGER NOT NULL, day TEXT NOT NULL, done INTEGER DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS plays_player ON plays (player_id)',
  'CREATE INDEX IF NOT EXISTS plays_day ON plays (day)',
  'CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS avatars (player_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER)'
];

// ============================================================================ avatars
// Every choice must be one of these (anything else falls back to the first option).
const AVATAR_OPTIONS = {
  hairColor: ['brunette', 'blonde', 'black', 'red', 'pink', 'purple'],
  hairLength: ['medium', 'buzzed', 'long', 'xlong'],
  hairStyle: ['straight', 'wavy', 'curly', 'ponytail', 'pigtails', 'bun', 'perm', 'poofy'],
  hat: ['none', 'capF', 'capB', 'beanie', 'cowboy', 'helmet'],
  skin: ['light', 'dark', 'medium', 'white'],
  shirt: ['green', 'red', 'blue', 'black', 'orange'],
  pants: ['blue', 'black', 'tan'],
  shoe: ['skate', 'sneakers', 'boots'],
  shoeColor: ['black', 'white', 'gray', 'brown', 'red', 'blue', 'purple', 'ngreen', 'npink', 'norange', 'nyellow', 'nblue']
};
function cleanAvatar(a) {
  const out = {};
  for (const k of Object.keys(AVATAR_OPTIONS)) {
    const v = a && typeof a === 'object' ? a[k] : null;
    out[k] = AVATAR_OPTIONS[k].includes(v) ? v : AVATAR_OPTIONS[k][0];
  }
  return out;
}

// ============================================================================ small helpers

function checkGame(game) {
  const cfg = LB_GAMES[game];
  if (!cfg) throw oops('Unknown game: ' + game);
  return cfg;
}
function checkLevel(level, game) {
  // level-based games (Jurassic Paint) keep one board, "levels", where the score is the highest level completed
  if (game && LB_GAMES[game] && LB_GAMES[game].levels) {
    if (level !== 'levels') throw oops('Unknown board: ' + level);
    return level;
  }
  if (!LB_LEVELS.includes(level)) throw oops('Unknown difficulty: ' + level);
  return level;
}
/** For level-based games a run is started for one level, "L1"…"L12". Returns that number, or 0. */
function runLevelNum(level, cfg) {
  const m = /^L(\d{1,2})$/.exec(String(level || ''));
  const n = m ? +m[1] : 0;
  return n >= 1 && n <= cfg.levels ? n : 0;
}
function cleanName(raw) {
  const v = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  if (v.length < 2) return { ok: false, error: 'Names need at least 2 characters.' };
  if (v.length > LB_NAME_MAX) return { ok: false, error: 'Names can be at most ' + LB_NAME_MAX + ' characters.' };
  if (/@/.test(v)) return { ok: false, error: 'Please don\'t use an email address as your name.' };
  if (!/^[A-Za-z0-9À-ÖØ-öø-ÿ .'_\-]+$/.test(v)) return { ok: false, error: 'Use letters, numbers, spaces and . \' - _ only.' };
  if (!/[A-Za-z0-9À-ÖØ-öø-ÿ]/.test(v)) return { ok: false, error: 'Names need at least one letter or number.' };
  if (isRude(v)) return { ok: false, error: 'Ruben Games is a family-friendly arcade, so that name isn\'t allowed. Please pick a different one.' };
  return { ok: true, value: v };
}

// ---------------------------------------------------------------- family-friendly names
// Kept on the server only, so the list never reaches a player's browser.
// RUDE_ANYWHERE: blocked even inside a longer name ("xXbullshitXx"). Only words that are
//   almost never part of an innocent name live here (so "Ishita", "Hancock", "Dickens" and
//   "Swanky" stay fine).
// RUDE_WORDS: blocked as a whole word or name part ("Big Ass", "BigAss", "big_ass", "D1ck").
const RUDE_ANYWHERE = ['fuck', 'fukk', 'fvck', 'cunt', 'bitch', 'biatch', 'whore', 'slut', 'nigger', 'nigga', 'faggot',
  'motherf', 'asshol', 'arsehol', 'dickhead', 'bullshit', 'shithead', 'horseshit', 'shitty', 'jackass', 'dumbass',
  'fatass', 'asswipe', 'asshat', 'assclown', 'dildo', 'jizz', 'porn', 'pussy', 'penis', 'vagina', 'retard', 'rapist',
  'hitler', 'wanker', 'cocksuck', 'twat', 'bastard', 'bollock', 'piss', 'testicle', 'scrotum',
  'blowjob', 'handjob', 'orgasm', 'masturbat', 'ejaculat', 'kkk', 'cumshot', 'goddamn', 'buttplug', 'butthole', 'nipple'];
const RUDE_WORDS = new Set(['shit', 'shits', 'shat', 'fk', 'fck', 'fcuk', 'phuk', 'phuck', 'ass', 'asses', 'arse', 'dick',
  'dicks', 'cock', 'cocks', 'cum', 'sex', 'sexy', 'sexi', 'anal', 'anus', 'tit', 'tits', 'titty', 'titties', 'hell',
  'damn', 'dammit', 'crap', 'fag', 'fags', 'hoe', 'hoes', 'nude', 'nudes', 'naked', 'rape', 'raped', 'wank', 'horny',
  'boner', 'milf', 'dyke', 'homo', 'spic', 'chink', 'kike', 'coon', 'tranny', 'prick', 'bugger', 'wtf', 'stfu', 'nsfw',
  'xxx', 'kys', 'gtfo', 'lmfao', 'vibrator', 'semen', 'sperm', 'nutsack', 'fuk', 'fuks', 'nazi', 'nazis', 'boob', 'boobs',
  'boobies', 'booby', 'hooker', 'hookers', 'stripper', 'erection', 'thong', 'suicide']);
const LEET = { '0': 'o', '1': 'i', '2': 'z', '3': 'e', '4': 'a', '5': 's', '6': 'g', '7': 't', '8': 'b', '9': 'g' };
function deaccent(t) { return t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function leet(t) { return t.replace(/[0-9]/g, ch => LEET[ch]); }
function squeeze(t) { return t.replace(/(.)\1+/g, '$1'); }              // "shiiit" -> "shit"
function isRude(name) {
  const raw = deaccent(String(name || ''));
  // name parts: split on spaces/punctuation and on camelCase ("BigAss" -> "Big", "Ass")
  const parts = raw.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const forms = new Set();
  const addForms = t => { if (!t) return; forms.add(t); forms.add(squeeze(t)); };
  for (const p of parts) {
    addForms(p.replace(/[0-9]+/g, ''));          // "shit99" -> "shit"
    addForms(leet(p));                            // "d1ck"   -> "dick"
  }
  for (const f of forms) if (RUDE_WORDS.has(f)) return true;
  // the whole name squashed together catches "s h i t", "f.u.c.k" and anything hidden in a longer name
  const whole = raw.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const squashed = [whole, leet(whole), whole.replace(/[0-9]+/g, '')];
  squashed.push(...squashed.map(squeeze));
  for (const w of squashed) {
    if (RUDE_WORDS.has(w)) return true;
    for (const bad of RUDE_ANYWHERE) if (w.includes(bad)) return true;
  }
  return false;
}
function cleanUser(raw) {
  const v = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  if (v.length < 2) throw oops('User names need at least 2 characters.');
  if (v.length > AUTH_USER_MAX) throw oops('User names can be at most ' + AUTH_USER_MAX + ' characters.');
  const chk = cleanName(v);
  if (!chk.ok) throw oops(chk.error.replace(/^Names/, 'User names').replace('as your name', 'as your user name'));
  return chk.value;
}

/** Same scrambling the Apps Script version used, so the admin password carries over. */
async function pwHash(salt, password) {
  let h = salt + '|' + password;
  for (let i = 0; i < 150; i++) {
    h = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc(h + '|' + salt))));
  }
  return h;
}

const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const NICE_FMT = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' });
function denverDay(ms) { return DAY_FMT.format(new Date(ms)); }            // 'YYYY-MM-DD'
function niceDay(ms) { return ms ? NICE_FMT.format(new Date(ms)) : ''; }   // 'Nov 9, 2026'

function enc(s) { return new TextEncoder().encode(s); }
function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
function b64url(bytes) { return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); s += '==='.slice((s.length + 3) % 4);
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function safeEq(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
