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
  },
  {
    "id": "props",
    "title": "Props",
    "emoji": "🎨",
    "color": "#c2359e"
  },
  {
    "id": "lazaro",
    "title": "Lazaro",
    "emoji": "🏰",
    "color": "#b8862b"
  },
  {
    "id": "space",
    "title": "Space Race",
    "emoji": "🚀",
    "color": "#7b3fe4"
  },
  {
    "id": "dodge",
    "title": "Five D's",
    "emoji": "🔴",
    "color": "#d8342c"
  }
];
const LB_GAMES = {
  // Five D's: no leaderboard (games are counted as plays)
  "dodge": {
    "noScores": true,
    "maxPerSecond": 1,
    "maxScore": 1,
    "minSeconds": 10
  },
  // Space Race: no leaderboard (races are counted as plays)
  "space": {
    "noScores": true,
    "maxPerSecond": 1,
    "maxScore": 1,
    "minSeconds": 10
  },
  // Props: no leaderboard (rounds are counted as plays)
  "props": {
    "noScores": true,
    "maxPerSecond": 1,
    "maxScore": 1,
    "minSeconds": 10
  },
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
const PIN_MAX_FAILS = 5;            // wrong PINs (or wrong security answers) before a lockout
const PIN_LOCK_MIN = 30;            // ... of 30 minutes
// security questions for getting back in after forgetting a PIN (the player picks 3 at setup; the page has the same list)
const SECURITY_QUESTIONS = [
  'What is the name of your favorite pet?', 'What is your favorite color?', 'What is the name of your first grade teacher?',
  'What is your favorite food?', 'What is your favorite animal?', 'What is your middle name?', 'What is your best friend\'s first name?',
  'What is your favorite sport?', 'What is your favorite ice cream flavor?', 'What is your favorite book or movie?',
  'What town were you born in?', 'What is your favorite holiday?'
];
const MSG_MAX = 300;                // characters in a chat message
const MSG_PER_MIN = 20;             // messages a player may send in a minute
const GROUP_MAX = 12;               // people in a group chat
const ONLINE_MS = 50000;            // seen this recently = online
const SITE_VERSION = '2026-12-31c';
const INVITE_MIN = 15;
const LOBBY_MAX = 200;               // a lobby chat line: this many letters at most
const LOBBY_PER_MIN = 20;            // lobby chat lines a player can send a minute
function cleanRoom(room) { const r = String(room || ''); if (!/^(props|opex|sherman|wick|lazaro|space|dodge)-\d{5}$/.test(r) && r !== 'south') throw oops('That game room isn\'t there.'); return r; }
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🎉', '🔥', '👏', '😀', '🙌', '💯', '🤔'];   // the emoji people can tag a message with
const NOTE_MAX = 24;                 // a reply to an invitation: this many letters at most
const PROBLEM_MAX = 1000, PROBLEMS_PER_HOUR = 6;              // an unanswered invitation expires after this long anyway   // bump with each update: open pages see it and offer to reload
const NOTIF_SOUNDS = ['chime', 'bell', 'pop', 'arcade', 'ding', 'silent'];
const NOTIF_DEFAULT = { msg: 'pop', req: 'chime', inv: 'arcade' };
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
const LIVE_ROOM_PATTERNS = [/^wick-\d{5}$/, /^opex-\d{5}$/, /^sherman-\d{5}$/, /^props-\d{5}$/, /^lazaro-\d{5}$/, /^space-\d{5}$/, /^dodge-\d{5}$/, /^inbox-p[A-Za-z0-9]{8,40}$/];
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
  // an inbox is a player's own doorbell: the server rings it when there's news for them; only they can listen
  if (/^inbox-/.test(room) && room !== 'inbox-' + key) return new Response('Not yours.', { status: 403 });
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

  /** Create a new player, with their PIN and security questions. */
  async authSignUp(c, username, pin, qa, agreed) {
    if (agreed !== true) throw oops('Please read the Rules and tick "I agree to the Rules" to make your account. (If you don\'t see the Rules, reload this page.)');
    const u = cleanUser(username), id = 'u:' + u.toLowerCase();
    pin = checkPin(pin); qa = checkQa(qa);
    const taken = await c.first('SELECT COUNT(*) AS n FROM players WHERE id = ? OR lower(username) = lower(?) OR lower(display_name) = lower(?)', id, u, u);
    if (taken && taken.n > 0) throw oops('There\'s already a player called "' + u + '". Pick them from the list, or add a letter or number to make a new name.');
    const now = Date.now();
    try {
      await c.run('INSERT INTO players (id, username, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, u, u, now, now);
    } catch (e) {
      throw oops('There\'s already a player called "' + u + '". Pick them from the list.');
    }
    await c.savePin(id, pin, qa);
    await c.run('INSERT OR REPLACE INTO rules_ok (player_id, at) VALUES (?, ?)', id, now);
    return { token: await c.makeToken(id, u), name: u, user: u, avatar: null };
  },

  /** Before asking for a PIN: does this player have one yet? */
  async authPinState(c, who) {
    const p = await c.playerByUser(who), row = await c.pinRow(p.id), now = Date.now();
    return { user: p.username, name: p.display_name, hasPin: !!(row && row.pin), lockMin: row && row.pin_lock > now ? Math.ceil((row.pin_lock - now) / 60000) : 0, ver: SITE_VERSION };
  },

  /** Sign in: your name and your 5-digit PIN. Five wrong PINs lock the player out for 30 minutes. */
  async authSignIn(c, who, pin) {
    const p = await c.playerByUser(who), row = await c.pinRow(p.id), now = Date.now();
    if (!row || !row.pin) return { needsSetup: true, user: p.username, name: p.display_name };
    // Only a real try counts against the lockout: a page from before PINs (it signs in by name alone) or a PIN
    // that isn't 5 numbers gets told what to do, and costs nothing.
    if (pin === undefined || pin === null || pin === '') throw oops('This page is out of date. Please reload it (press F5, or the ⟳ button), then sign in with your PIN.');
    pin = String(pin).trim();
    if (!/^\d{5}$/.test(pin)) throw oops('Your PIN is 5 numbers.');
    await pinTry(c, p, row, pin, '');
    const r = await c.signedIn(p);
    if (row.temp) { r.mustChange = true; r.hasSq = !!row.sq; }   // the admin gave them a temporary PIN: they pick their own now
    return r;
  },

  /**
   * Set (or change) a PIN. With a sign-in for this player (an old one from before PINs counts: that's the
   * browser they've been playing on), always allowed. Without one, only for a player who has no PIN yet:
   * the page only offers that on a device this player has already played on.
   * qa: [[question index, answer] x3]; may be left out when changing a PIN if they already have questions.
   */
  async authSetPin(c, token, who, pin, qa, current) {
    pin = checkPin(pin); if (qa) qa = checkQa(qa);
    let p;
    if (token) {
      const s = await c.session(token, true);
      p = await c.first('SELECT id, username, display_name FROM players WHERE id = ?', s.id);
      if (!p) throw authErr();
      const row = await c.pinRow(p.id);
      if (s.v !== 2 && row && row.pin) throw authErr('Please sign in with your PIN.');   // an old sign-in can't replace a PIN
      // changing a PIN you have: type the one you have now first (so nobody can change it on a computer you left
      // signed in). Not after signing in with a temporary PIN from the administrator: they pick their own straight away.
      if (row && row.pin && !row.temp) {
        const cur = String(current == null ? '' : current).trim();
        if (!/^\d{5}$/.test(cur)) throw oops('Type your current PIN first.');
        await pinTry(c, p, row, cur, 'current ');
        if (cur === pin) throw oops('That\'s the PIN you have now. Pick a different one.');
      }
    } else {
      p = await c.playerByUser(who);
      const row = await c.pinRow(p.id);
      if (row && row.pin) throw oops('This player already has a PIN. Sign in with it, or tap "Forgot PIN?".');
    }
    await c.savePin(p.id, pin, qa, true);
    return c.signedIn(p);
  },

  /** Forgot your PIN: the three questions you picked. */
  async authRecoverStart(c, who) {
    const p = await c.playerByUser(who), row = await c.pinRow(p.id);
    if (!row || !row.sq) throw oops('This player has no security questions. Ask Eric to reset your PIN.');
    if (row.sq_lock > Date.now()) throw oops(lockText(row.sq_lock - Date.now()));
    return { user: p.username, name: p.display_name, questions: JSON.parse(row.sq).map(q => SECURITY_QUESTIONS[q[0]] || '?') };
  },

  /** Answer all three correctly and pick a new PIN. Five wrong tries lock it for 30 minutes. */
  async authRecover(c, who, answers, newPin) {
    const p = await c.playerByUser(who), row = await c.pinRow(p.id), now = Date.now();
    if (!row || !row.sq) throw oops('This player has no security questions. Ask Eric to reset your PIN.');
    if (row.sq_lock > now) throw oops(lockText(row.sq_lock - now));
    newPin = checkPin(newPin);
    const qs = JSON.parse(row.sq);
    answers = Array.isArray(answers) ? answers : [];
    let right = 0;
    for (let i = 0; i < qs.length; i++) {
      const pr = String(qs[i][1]).split('$');
      if (safeEq(await pwHash(pr[0], normAnswer(answers[i])), pr[1])) right++;
    }
    if (right < qs.length) {
      const fails = (row.sq_fails || 0) + 1;
      if (fails >= PIN_MAX_FAILS) {
        await c.run('UPDATE pins SET sq_fails = 0, sq_lock = ? WHERE player_id = ?', now + PIN_LOCK_MIN * 60000, p.id);
        throw oops('Too many wrong answers. ' + lockText(PIN_LOCK_MIN * 60000));
      }
      await c.run('UPDATE pins SET sq_fails = ? WHERE player_id = ?', fails, p.id);
      throw oops('Not all of those answers are right. ' + (PIN_MAX_FAILS - fails) + ' more ' + (PIN_MAX_FAILS - fails === 1 ? 'try' : 'tries') + '.');
    }
    await c.savePin(p.id, newPin, null, true);
    return c.signedIn(p);
  },

  /** No passwords any more; kept so an old page can't break anything. */
  async authChangePassword() { throw oops('Players use a 5-digit PIN now.'); },

  async authMe(c, token) {
    const s = await c.session(token, true), row = await c.pinRow(s.id);
    const r = { name: await c.playerName(s.id), user: s.user, avatar: await c.avatar(s.id), hasPin: !!(row && row.pin) };
    if (s.v !== 2) r.needsPin = true;               // signed in before PINs: set one up (or, if they have one, sign in with it)
    else if (row && row.temp) { r.mustChange = true; r.hasSq = !!row.sq; }
    return r;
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

  // ---------------------------------------------------------------- friends, chats and game invites
  // A friend request has to be accepted before two players can message each other or send each other invites.

  /** Everything the messages panel needs: friends, requests, chats with their last message and unread counts. */
  async msgState(c, token, page) {
    const s = await c.session(token), me = s.id, now = Date.now();
    page = /^[a-z]{2,12}$/.test(String(page || '')) ? String(page) : 'index';
    await c.run('INSERT INTO presence (player_id, seen, page) VALUES (?, ?, ?) ON CONFLICT (player_id) DO UPDATE SET seen = excluded.seen, page = excluded.page', me, now, page);
    const fr = await c.all('SELECT f.a, f.b, f.status, f.from_id, p.username, p.display_name, pr.seen, pr.page, pv.since AS priv FROM friends f JOIN players p ON p.id = (CASE WHEN f.a = ? THEN f.b ELSE f.a END) ' +
      'LEFT JOIN presence pr ON pr.player_id = p.id LEFT JOIN privacy pv ON pv.player_id = p.id WHERE f.a = ? OR f.b = ?', me, me, me);
    const friends = fr.map(r => {
      const o = { u: r.username, n: r.display_name, st: r.status === 'friends' ? 'friend' : (r.from_id === me ? 'out' : 'in') };
      if (o.st === 'friend' && r.seen && now - r.seen < ONLINE_MS && !r.priv) { o.on = 1; o.pg = r.page || 'index'; }     // online right now (and where), unless they're in Privacy Mode
      return o;
    });
    const pf = await c.first('SELECT data FROM prefs WHERE player_id = ?', me);
    const ch = await c.all(
      'SELECT c.id, c.kind, c.name, c.updated_at, m.last_read, ' +
      "(SELECT COUNT(*) FROM messages x WHERE x.chat_id = c.id AND x.id > m.last_read AND x.player_id <> ? AND x.kind NOT IN ('invite', 'reply')) AS unread, " +
      "(SELECT MAX(id) FROM messages x WHERE x.chat_id = c.id AND x.kind NOT IN ('invite', 'reply')) AS last " +
      'FROM chat_members m JOIN chats c ON c.id = m.chat_id WHERE m.player_id = ? ORDER BY c.updated_at DESC LIMIT 60', me, me);
    const ids = ch.map(r => r.id), lastIds = ch.map(r => r.last).filter(Boolean);
    const mem = ids.length ? await c.all('SELECT m.chat_id, p.username, p.display_name FROM chat_members m JOIN players p ON p.id = m.player_id WHERE m.chat_id IN (' + ids.map(() => '?').join(',') + ')', ...ids) : [];
    const lasts = lastIds.length ? await c.all('SELECT x.id, x.chat_id, x.kind, x.body, x.data, x.created_at, x.player_id, p.username, p.display_name FROM messages x LEFT JOIN players p ON p.id = x.player_id WHERE x.id IN (' + lastIds.map(() => '?').join(',') + ')', ...lastIds) : [];
    const byChat = {}; lasts.forEach(m => { byChat[m.chat_id] = m; });
    const chats = ch.map(r => ({
      id: r.id, kind: r.kind, name: r.name || '', unread: r.unread || 0, at: r.updated_at,
      members: mem.filter(m => m.chat_id === r.id).map(m => ({ u: m.username, n: m.display_name })),
      last: byChat[r.id] ? msgOut(byChat[r.id], me) : null
    })).filter(r => r.last || r.kind === 'group');          // (game invitations live in Game Invites, not the chats)
    // invites sent to me in the last 15 minutes that I haven't read yet (the page pops them up)
    const fresh = await c.all('SELECT x.id, x.chat_id, x.kind, x.body, x.data, x.created_at, x.player_id, p.username, p.display_name FROM invites iv JOIN messages x ON x.id = iv.id ' +
      'LEFT JOIN players p ON p.id = x.player_id WHERE iv.to_id = ? AND iv.status = ? AND iv.created_at > ? ORDER BY x.id DESC LIMIT 5', me, 'pending', Date.now() - INVITE_MIN * 60000);
    // answers to my invites in the last 15 minutes (so a lobby can show who said no)
    const rep = await c.all('SELECT x.id, x.chat_id, x.kind, x.body, x.data, x.created_at, x.player_id, p.username, p.display_name FROM messages x JOIN chat_members m ON m.chat_id = x.chat_id AND m.player_id = ? ' +
      'LEFT JOIN players p ON p.id = x.player_id WHERE x.kind = ? AND x.player_id <> ? AND x.created_at > ? ORDER BY x.id DESC LIMIT 20', me, 'reply', me, Date.now() - 15 * 60000);
    // short notes back on my invitations ("5 min!"), for the lobby and the little bubble: they come from Game Invites, not the chat
    const notes = await c.all('SELECT n.id, n.note, n.at, i.game, i.code, p.username, p.display_name FROM invite_notes n JOIN invites i ON i.id = n.id LEFT JOIN players p ON p.id = i.to_id ' +
      'WHERE i.from_id = ? AND n.at > ? ORDER BY n.at DESC LIMIT 20', me, Date.now() - 15 * 60000);
    const noteReplies = notes.map(r => ({ id: 'n' + r.id + '-' + r.at, kind: 'reply', body: r.note, data: { g: r.game, code: r.code || '', note: r.note, ref: r.id }, at: r.at, u: r.username || '', n: r.display_name || 'Player', mine: false }));
    return { ver: SITE_VERSION, inbox: 'inbox-' + await c.playerKey(me), friends, chats, invites: fresh.map(m => msgOut(m, me)), replies: rep.map(m => msgOut(m, me)).concat(noteReplies.filter(n => !rep.some(r => { const d = (msgOut(r, me).data || {}); return d.ref === n.data.ref && d.note; }))), unread: chats.reduce((t, x) => t + x.unread, 0), requests: friends.filter(f => f.st === 'in').length,
             priv: !!(await c.first('SELECT since FROM privacy WHERE player_id = ?', me)),
             prefs: pf ? JSON.parse(pf.data) : null, radio: (await c.setting('radio_off')) !== '1',
             probReplies: ((await c.first('SELECT COUNT(*) AS n FROM problems WHERE from_id = ? AND seen = 0', me)) || { n: 0 }).n };
  },

  /** Invite one friend to the game you're in (with its room code, for the games played together). */
  async gameInvite(c, token, who, game, code) {
    const s = await c.session(token), p = await c.playerByUser(who);
    if (!(await c.areFriends(s.id, p.id))) throw oops(p.display_name + ' has to accept your friend request first.');
    if (await c.first('SELECT since FROM privacy WHERE player_id = ?', p.id)) throw oops(p.display_name + ' isn\'t taking game invitations right now.');
    const g = GAMES.find(x => x.id === game);
    if (!g) throw oops('Unknown game.');
    code = code == null || code === '' ? '' : String(code);
    if (code && !/^\d{5}$/.test(code)) throw oops('Room codes have 5 digits.');
    const r = await API.chatOpen(c, token, [p.username], '');          // invites go in your chat with that friend
    await c.canSend(s.id, r.id, { kind: 'dm' });
    const now = Date.now();
    // an earlier invitation to the same room that's still open is replaced by this one
    await c.run('UPDATE invites SET status = ?, answered_at = ? WHERE from_id = ? AND to_id = ? AND game = ? AND code = ? AND status = ?', 'expired', now, s.id, p.id, g.id, code, 'pending');
    const pm = await c.postMessage(r.id, s.id, 'invite', '', JSON.stringify({ g: g.id, code }));
    if (pm.id) await c.run('INSERT OR REPLACE INTO invites (id, from_id, to_id, game, code, created_at, status, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', pm.id, s.id, p.id, g.id, code, now, 'pending');
    return { ok: true, name: p.display_name };
  },

  /** Answer an invite: yes (on my way) or no thanks. The friend who invited you sees it in their lobby. */
  async inviteReply(c, token, msgId, yes, note) {
    const s = await c.session(token);
    // an optional short note that goes with the answer ("5 min!"): checked before anything is saved, so a note
    // that isn't allowed can be fixed and the answer sent again
    note = String(note == null ? '' : note).replace(/\s+/g, ' ').trim();
    if (note.length > NOTE_MAX) throw oops('Keep the note to ' + NOTE_MAX + ' letters or less.');
    if (note) note = cleanMessage(note);
    const m = await c.first('SELECT x.id, x.chat_id, x.player_id, x.data FROM messages x JOIN chat_members cm ON cm.chat_id = x.chat_id AND cm.player_id = ? WHERE x.id = ? AND x.kind = ?', s.id, Math.floor(Number(msgId) || 0), 'invite');
    if (!m || m.player_id === s.id) throw oops('That invitation isn\'t there any more.');
    let d = {}; try { d = JSON.parse(m.data) || {}; } catch (e) {}
    const inv = await c.first('SELECT * FROM invites WHERE id = ?', m.id), now = Date.now();
    if (inv && (inv.status === 'expired' || (inv.status === 'pending' && now - inv.created_at > INVITE_MIN * 60000))) {
      if (inv.status === 'pending') await c.run('UPDATE invites SET status = ?, answered_at = ? WHERE id = ?', 'expired', inv.created_at + INVITE_MIN * 60000, inv.id);
      throw oops('That invitation has expired: the game has started or ended. Ask your friend to invite you again.');
    }
    const done = await c.first('SELECT id FROM messages WHERE chat_id = ? AND player_id = ? AND kind = ? AND data LIKE ?', m.chat_id, s.id, 'reply', '%"ref":' + m.id + '}%');
    if (done) return { ok: true };
    if (inv) await c.run('UPDATE invites SET status = ?, answered_at = ? WHERE id = ?', yes ? 'accepted' : 'declined', now, inv.id);
    if (note) await c.run('INSERT OR REPLACE INTO invite_notes (id, note, at) VALUES (?, ?, ?)', m.id, note, now);
    const rd = { g: d.g || '', code: d.code || '', ok: !!yes }; if (note) rd.note = note; rd.ref = m.id;     // (ref last: the "already answered" check above looks for it at the end)
    await c.postMessage(m.chat_id, s.id, 'reply', '', JSON.stringify(rd));       // (not shown in the chat: it's how the organizer's lobby hears the answer)
    await c.run('UPDATE chat_members SET last_read = MAX(last_read, ?) WHERE chat_id = ? AND player_id = ?', m.id, m.chat_id, s.id);
    return { ok: true };
  },

  /** A short note back on an invitation instead of yes or no ("5 min!"): 16 letters at most, kept polite. */
  async inviteNote(c, token, msgId, text) {
    const s = await c.session(token);
    const m = await c.first('SELECT x.id, x.chat_id, x.player_id, x.data FROM messages x JOIN chat_members cm ON cm.chat_id = x.chat_id AND cm.player_id = ? WHERE x.id = ? AND x.kind = ?', s.id, Math.floor(Number(msgId) || 0), 'invite');
    if (!m || m.player_id === s.id) throw oops('That invitation isn\'t there any more.');
    let note = String(text || '').replace(/\s+/g, ' ').trim();
    if (!note) throw oops('Type a short message first.');
    if (note.length > NOTE_MAX) throw oops('Keep it to ' + NOTE_MAX + ' letters or less.');
    note = cleanMessage(note);
    let d = {}; try { d = JSON.parse(m.data) || {}; } catch (e) {}
    const now = Date.now();
    await c.run('INSERT OR REPLACE INTO invite_notes (id, note, at) VALUES (?, ?, ?)', m.id, note, now);
    await c.nudge([m.player_id]);          // (not a chat message: it shows in the organizer's lobby and in Game Invites)
    return { ok: true, note: note };
  },

  /** Lobby chat in a game room ("props-12345"): kept polite like every other message, kept for a day. */
  async lobbySay(c, token, room, text) {
    const s = await c.session(token), now = Date.now();
    room = cleanRoom(room);
    let body = String(text || '').replace(/\s+/g, ' ').trim();
    if (!body) throw oops('Type a message.');
    if (body.length > LOBBY_MAX) throw oops('Keep it to ' + LOBBY_MAX + ' letters or less.');
    body = cleanMessage(body);
    const recent = await c.first('SELECT COUNT(*) AS n FROM lobby_chat WHERE from_id = ? AND at > ?', s.id, now - 60000);
    if (recent && recent.n >= LOBBY_PER_MIN) throw oops('Slow down a little: wait a few seconds and try again.');
    const pl = await c.first('SELECT display_name FROM players WHERE id = ?', s.id);
    const name = (pl && pl.display_name) || s.user || 'Player';
    await c.run('INSERT INTO lobby_chat (room, from_id, name, body, at) VALUES (?, ?, ?, ?, ?)', room, s.id, name, body, now);
    if (Math.random() < 0.05) await c.run('DELETE FROM lobby_chat WHERE at < ?', now - 86400000);
    const r = await c.first('SELECT id FROM lobby_chat WHERE from_id = ? AND room = ? ORDER BY id DESC LIMIT 1', s.id, room);
    return { ok: true, id: r ? r.id : 0 };
  },
  /** The room's chat after message `after` (0 = the last few), from the last 3 hours. */
  async lobbyRead(c, token, room, after) {
    const s = await c.session(token);
    room = cleanRoom(room);
    after = Math.max(0, Math.floor(Number(after) || 0));
    const rows = await c.all('SELECT id, from_id, name, body, at FROM lobby_chat WHERE room = ? AND id > ? AND at > ? ORDER BY id DESC LIMIT 40', room, after, Date.now() - 3 * 3600000);
    return rows.reverse().map(function (r) { return { id: r.id, n: r.name, body: r.body, at: r.at, mine: r.from_id === s.id }; });
  },

  /** Report a Problem: with a game (kind 'game', about = the game) or with a player (kind 'player', about = who). */
  async problemReport(c, token, kind, about, body) {
    const s = await c.session(token), now = Date.now();
    kind = kind === 'player' ? 'player' : 'game';
    body = String(body || '').replace(/\r/g, '').trim();
    if (body.length < 5) throw oops('Please say what happened (a sentence or two).');
    if (body.length > PROBLEM_MAX) throw oops('Please keep it under ' + PROBLEM_MAX + ' letters.');
    const recent = await c.first('SELECT COUNT(*) AS n FROM problems WHERE from_id = ? AND created_at > ?', s.id, now - 3600000);
    if (recent && recent.n >= PROBLEMS_PER_HOUR) throw oops('Thanks! You\'ve sent a lot of reports this hour. Please wait a little before sending another.');
    let aboutId = '', aboutName = '';
    if (kind === 'player') {
      const p = await c.playerByUser(about);
      if (p.id === s.id) throw oops('Pick the player the problem was with.');
      aboutId = p.id; aboutName = p.display_name;
    } else {
      const g = GAMES.find(x => x.id === about);
      aboutId = g ? g.id : 'site'; aboutName = g ? g.title : 'The website';
    }
    await c.run('INSERT INTO problems (from_id, kind, about, about_name, body, created_at, status, seen) VALUES (?, ?, ?, ?, ?, ?, ?, 1)', s.id, kind, aboutId, aboutName, body, now, 'open');
    return { ok: true };
  },
  /** My reports, and what the admin said (reading them marks the answers seen). */
  async problemMine(c, token) {
    const s = await c.session(token);
    const rows = await c.all('SELECT * FROM problems WHERE from_id = ? ORDER BY created_at DESC LIMIT 30', s.id);
    await c.run('UPDATE problems SET seen = 1 WHERE from_id = ? AND seen = 0', s.id);
    return rows.map(r => ({ id: r.id, kind: r.kind, about: r.about_name || '', body: r.body, at: r.created_at, status: r.status, reply: r.reply || '', repliedAt: r.replied_at || null, fresh: !r.seen }));
  },

  /** The organizer started the game or left the lobby: invitations to that room nobody answered have expired. */
  async inviteClose(c, token, game, code) {
    const s = await c.session(token);
    await c.run('UPDATE invites SET status = ?, answered_at = ? WHERE from_id = ? AND game = ? AND code = ? AND status = ?', 'expired', Date.now(), s.id, String(game || ''), String(code || ''), 'pending');
    return { ok: true };
  },

  /** Every game invitation you've sent or received (newest first): when, and what became of it. */
  async inviteHistory(c, token) {
    const s = await c.session(token), now = Date.now();
    await c.run('UPDATE invites SET status = ?, answered_at = created_at + ? WHERE (from_id = ? OR to_id = ?) AND status = ? AND created_at < ?', 'expired', INVITE_MIN * 60000, s.id, s.id, 'pending', now - INVITE_MIN * 60000);
    const rows = await c.all('SELECT i.*, pf.display_name AS from_n, pt.display_name AS to_n, n.note AS note FROM invites i LEFT JOIN players pf ON pf.id = i.from_id LEFT JOIN players pt ON pt.id = i.to_id LEFT JOIN invite_notes n ON n.id = i.id ' +
      'WHERE i.from_id = ? OR i.to_id = ? ORDER BY i.created_at DESC LIMIT 80', s.id, s.id);
    return rows.map(r => ({ id: r.id, mine: r.from_id === s.id, from: r.from_n || 'Player', to: r.to_n || 'Player', g: r.game, code: r.code || '', at: r.created_at, st: r.status, done: r.answered_at || null, note: r.note || '' }));
  },

  /** Privacy Mode on or off: while on, friends don't see you online (or which game you're in) and can't invite you. */
  async privacySet(c, token, on) {
    const s = await c.session(token);
    if (on) await c.run('INSERT OR IGNORE INTO privacy (player_id, since) VALUES (?, ?)', s.id, Date.now());
    else await c.run('DELETE FROM privacy WHERE player_id = ?', s.id);
    return { priv: !!on };
  },

  /** Notification sounds: for messages, friend requests and game invites, a chime (by name) or 'silent'. */
  async prefsSet(c, token, prefs) {
    const s = await c.session(token), out = {};
    for (const k of ['msg', 'req', 'inv']) { const v = String(prefs && prefs[k] || ''); out[k] = NOTIF_SOUNDS.includes(v) ? v : NOTIF_DEFAULT[k]; }
    if (prefs && prefs.off) out.off = 1;          // (every notification sound off, keeping the sounds picked for later)
    await c.run('INSERT INTO prefs (player_id, data) VALUES (?, ?) ON CONFLICT (player_id) DO UPDATE SET data = excluded.data', s.id, JSON.stringify(out));
    return out;
  },

  async friendRequest(c, token, who) {
    const s = await c.session(token), p = await c.playerByUser(who);
    if (p.id === s.id) throw oops('That\'s you!');
    const r = await c.friendRow(s.id, p.id);
    if (r && r.status === 'friends') throw oops('You\'re already friends with ' + p.display_name + '.');
    if (r && r.from_id === p.id) return API.friendRespond(c, token, p.username, true);    // they asked you already: that's a yes
    if (r) throw oops('You\'ve already asked ' + p.display_name + '. Waiting for them to say yes.');
    const n = await c.first('SELECT COUNT(*) AS n FROM friends WHERE from_id = ? AND status = ? AND created_at > ?', s.id, 'pending', Date.now() - 3600000);
    if (n && n.n >= 30) throw oops('That\'s a lot of friend requests. Try again later.');
    const a = s.id < p.id ? s.id : p.id, b = s.id < p.id ? p.id : s.id;
    await c.run('INSERT INTO friends (a, b, status, from_id, created_at) VALUES (?, ?, ?, ?, ?)', a, b, 'pending', s.id, Date.now());
    await c.nudge(p.id);
    return { ok: true, name: p.display_name };
  },

  async friendRespond(c, token, who, yes) {
    const s = await c.session(token), p = await c.playerByUser(who), r = await c.friendRow(s.id, p.id);
    if (!r || r.status !== 'pending' || r.from_id !== p.id) throw oops('There\'s no friend request from ' + p.display_name + '.');
    if (yes) await c.run('UPDATE friends SET status = ? WHERE a = ? AND b = ?', 'friends', r.a, r.b);
    else await c.run('DELETE FROM friends WHERE a = ? AND b = ?', r.a, r.b);
    await c.nudge(p.id);
    return { ok: true };
  },

  /** Friend Suggestions: friends of your friends you aren't connected to yet, the ones who know the most of your friends first.
   *  Only names and how many friends you share (never emails); players in Privacy Mode are left out. */
  async friendSuggest(c, token) {
    const s = await c.session(token), me = s.id;
    const mine = await c.all("SELECT CASE WHEN a = ? THEN b ELSE a END AS id FROM friends WHERE (a = ? OR b = ?) AND status = 'friends'", me, me, me);
    if (!mine.length) return [];
    const known = new Set((await c.all('SELECT CASE WHEN a = ? THEN b ELSE a END AS id FROM friends WHERE a = ? OR b = ?', me, me, me)).map(r => r.id)); known.add(me);
    const ids = mine.slice(0, 200).map(r => r.id), q = ids.map(() => '?').join(',');
    const rows = await c.all("SELECT a, b FROM friends WHERE status = 'friends' AND (a IN (" + q + ') OR b IN (' + q + '))', ...ids, ...ids);
    const mutual = new Map(), mineSet = new Set(ids);
    for (const r of rows) for (const [x, y] of [[r.a, r.b], [r.b, r.a]]) {
      if (!mineSet.has(x) || known.has(y)) continue;          // (x is my friend; y is someone they know that I don't)
      if (!mutual.has(y)) mutual.set(y, new Set()); mutual.get(y).add(x);
    }
    const top = [...mutual.entries()].sort((p, q2) => q2[1].size - p[1].size).slice(0, 40);
    if (!top.length) return [];
    const need = [...new Set(top.flatMap(([y, xs]) => [y, ...xs]))], q3 = need.map(() => '?').join(',');
    const ps = await c.all('SELECT p.id, p.username, p.display_name, pv.since AS priv FROM players p LEFT JOIN privacy pv ON pv.player_id = p.id WHERE p.id IN (' + q3 + ')', ...need);
    const by = new Map(ps.map(p => [p.id, p]));
    return top.filter(([y]) => by.has(y) && !by.get(y).priv).slice(0, 12).map(([y, xs]) => ({
      u: by.get(y).username, n: by.get(y).display_name, m: xs.size,
      via: [...xs].map(x => by.get(x)).filter(Boolean).map(p => p.display_name).sort().slice(0, 3)
    })).sort((p, q2) => q2.m - p.m || String(p.n).localeCompare(String(q2.n)));
  },
  /** Unfriend, or take back a request. */
  async friendRemove(c, token, who) {
    const s = await c.session(token), p = await c.playerByUser(who), r = await c.friendRow(s.id, p.id);
    if (r) await c.run('DELETE FROM friends WHERE a = ? AND b = ?', r.a, r.b);
    return { ok: true };
  },

  /** Open a chat: with one friend (the same chat every time), or a new group of friends with a name. */
  async chatOpen(c, token, users, name) {
    const s = await c.session(token), me = s.id;
    users = (Array.isArray(users) ? users : []).slice(0, GROUP_MAX);
    const ps = [];
    for (const u of users) { const p = await c.playerByUser(u); if (p.id !== me && !ps.some(x => x.id === p.id)) ps.push(p); }
    if (!ps.length) throw oops('Pick at least one friend.');
    for (const p of ps) if (!(await c.areFriends(me, p.id))) throw oops(p.display_name + ' has to accept your friend request first.');
    const now = Date.now();
    if (ps.length === 1 && !name) {
      const ids = [me, ps[0].id].sort(), id = 'dm:' + ids.join('|');
      await c.db.batch([
        c.stmt('INSERT OR IGNORE INTO chats (id, kind, name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, 'dm', '', me, now, now),
        c.stmt('INSERT OR IGNORE INTO chat_members (chat_id, player_id, last_read, joined_at) VALUES (?, ?, 0, ?)', id, me, now),
        c.stmt('INSERT OR IGNORE INTO chat_members (chat_id, player_id, last_read, joined_at) VALUES (?, ?, 0, ?)', id, ps[0].id, now)
      ]);
      return { id };
    }
    const nm = cleanChatName(name || ps.map(p => p.display_name).slice(0, 3).join(', '));
    const id = 'g:' + crypto.randomUUID();
    await c.db.batch([
      c.stmt('INSERT INTO chats (id, kind, name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, 'group', nm, me, now, now),
      ...[me].concat(ps.map(p => p.id)).map(pid => c.stmt('INSERT OR IGNORE INTO chat_members (chat_id, player_id, last_read, joined_at) VALUES (?, ?, 0, ?)', id, pid, now))
    ]);
    return { id };
  },

  /** Add a friend to a group you're in. */
  async chatAdd(c, token, chatId, who, history) {
    const s = await c.session(token), m = await c.member(chatId, s.id), p = await c.playerByUser(who);
    if (m.kind !== 'group') throw oops('Start a group to chat with more friends.');
    if (!(await c.areFriends(s.id, p.id))) throw oops(p.display_name + ' has to accept your friend request first.');
    const there = await c.first('SELECT 1 AS x FROM chat_members WHERE chat_id = ? AND player_id = ?', chatId, p.id);
    if (there) throw oops(p.display_name + ' is already in this group.');
    const n = await c.first('SELECT COUNT(*) AS n FROM chat_members WHERE chat_id = ?', chatId);
    if (n && n.n >= GROUP_MAX) throw oops('Groups can have up to ' + GROUP_MAX + ' people.');
    const top = await c.first('SELECT MAX(id) AS id FROM messages WHERE chat_id = ?', chatId), topId = top && top.id || 0;
    await c.db.batch([
      c.stmt('INSERT INTO chat_members (chat_id, player_id, last_read, joined_at) VALUES (?, ?, ?, ?)', chatId, p.id, topId, Date.now()),
      c.stmt('DELETE FROM chat_since WHERE chat_id = ? AND player_id = ?', chatId, p.id),
      ...(history ? [] : [c.stmt('INSERT INTO chat_since (chat_id, player_id, from_id) VALUES (?, ?, ?)', chatId, p.id, topId)])
    ]);
    const me = await c.playerName(s.id);
    await c.postMessage(chatId, s.id, 'sys', me + ' added ' + p.display_name + (history ? '' : ' (they see messages from now on)'), null);
    return { ok: true };
  },

  /** The person who started a group can give it a nickname ("the gang") so it's easy to find in the list. */
  async chatRename(c, token, chatId, name) {
    const s = await c.session(token), m = await c.member(chatId, s.id);
    if (m.kind !== 'group') throw oops('Only group chats have nicknames.');
    if (m.created_by !== s.id) throw oops('Only the person who started this group can change its nickname.');
    const nm = cleanChatName(name);
    await c.run('UPDATE chats SET name = ? WHERE id = ?', nm, chatId);
    return { name: nm };
  },

  async chatLeave(c, token, chatId) {
    const s = await c.session(token), m = await c.member(chatId, s.id);
    if (m.kind !== 'group') throw oops('You can only leave group chats.');
    await c.run('DELETE FROM chat_members WHERE chat_id = ? AND player_id = ?', chatId, s.id);
    const n = await c.first('SELECT COUNT(*) AS n FROM chat_members WHERE chat_id = ?', chatId);
    if (!n || !n.n) await c.db.batch([c.stmt('DELETE FROM messages WHERE chat_id = ?', chatId), c.stmt('DELETE FROM chats WHERE id = ?', chatId)]);
    return { ok: true };
  },

  /** A chat's messages (the newest 60, or those after `after`); marks them read. */
  async chatMessages(c, token, chatId, after, editsSince) {
    const s = await c.session(token), m = await c.member(chatId, s.id);
    after = Math.max(0, Math.floor(Number(after) || 0));
    const since = await c.first('SELECT from_id FROM chat_since WHERE chat_id = ? AND player_id = ?', chatId, s.id);
    if (since && after < since.from_id) after = since.from_id;                 // (added later, without the earlier messages)
    const firstLoad = !Number(arguments[3]);
    const rows = !firstLoad
      ? await c.all("SELECT x.*, p.username, p.display_name, e.at AS edited_at FROM messages x LEFT JOIN players p ON p.id = x.player_id LEFT JOIN message_edits e ON e.id = x.id WHERE x.chat_id = ? AND x.id > ? AND x.kind NOT IN ('invite', 'reply') ORDER BY x.id LIMIT 100", chatId, after)
      : (await c.all("SELECT x.*, p.username, p.display_name, e.at AS edited_at FROM messages x LEFT JOIN players p ON p.id = x.player_id LEFT JOIN message_edits e ON e.id = x.id WHERE x.chat_id = ? AND x.id > ? AND x.kind NOT IN ('invite', 'reply') ORDER BY x.id DESC LIMIT 60", chatId, after)).reverse();
    // messages changed since the page last looked (someone edited one): their new words
    const es = Math.max(0, Math.floor(Number(editsSince) || 0)), now = Date.now();
    const edits = es ? await c.all('SELECT e.id, e.at, x.body FROM message_edits e JOIN messages x ON x.id = e.id WHERE e.chat_id = ? AND e.at > ? AND x.id > ?', chatId, es - 2000, since ? since.from_id : 0) : [];
    // emoji tags: for the messages sent now, and for any older ones whose tags changed since the last look
    let rIds = rows.map(r => r.id);
    if (es) rIds = rIds.concat((await c.all('SELECT msg_id FROM react_log WHERE chat_id = ? AND at > ?', chatId, es - 2000)).map(r => r.msg_id));
    const reacts = await reactionsFor(c, [...new Set(rIds)], s.id);
    const top = rows.length ? rows[rows.length - 1].id : 0;
    if (top > (m.last_read || 0)) await c.run('UPDATE chat_members SET last_read = ? WHERE chat_id = ? AND player_id = ?', top, chatId, s.id);
    const members = await c.all('SELECT p.username, p.display_name FROM chat_members m JOIN players p ON p.id = m.player_id WHERE m.chat_id = ?', chatId);
    return { kind: m.kind, name: m.name || '', owner: m.created_by === s.id, members: members.map(r => ({ u: r.username, n: r.display_name })), messages: rows.map(r => msgOut(r, s.id)), edits: edits.map(r => ({ id: r.id, body: r.body, at: r.at })), reacts, now };
  },

  /** Send a message (emoji welcome; kept friendly: the same filter as player names, and no links, emails or phone numbers). */
  async chatSend(c, token, chatId, text) {
    const s = await c.session(token), m = await c.member(chatId, s.id);
    await c.canSend(s.id, chatId, m);
    const body = cleanMessage(text);
    return c.postMessage(chatId, s.id, 'text', body, null);
  },

  /** Change the words of one of your own messages (kept polite like any other). Everyone sees it marked "edited". */
  async chatEdit(c, token, msgId, text) {
    const s = await c.session(token);
    const x = await c.first('SELECT id, chat_id, player_id, kind FROM messages WHERE id = ?', Math.floor(Number(msgId) || 0));
    if (!x || x.player_id !== s.id || x.kind !== 'text') throw oops('You can only edit your own messages.');
    const m = await c.member(x.chat_id, s.id);
    await c.canSend(s.id, x.chat_id, m);
    const body = cleanMessage(text), now = Date.now();
    await c.db.batch([
      c.stmt('UPDATE messages SET body = ? WHERE id = ?', body, x.id),
      c.stmt('INSERT OR REPLACE INTO message_edits (id, chat_id, at) VALUES (?, ?, ?)', x.id, x.chat_id, now)
    ]);
    const others = await c.all('SELECT player_id FROM chat_members WHERE chat_id = ? AND player_id <> ?', x.chat_id, s.id);
    await c.nudge(others.map(o => o.player_id));
    return { ok: true, id: x.id, body, at: now };
  },

  /** Tag a message with an emoji (or take your tag off: on = false). Anyone in the chat can, on any message. */
  async chatReact(c, token, msgId, emoji, on) {
    const s = await c.session(token);
    if (REACTIONS.indexOf(String(emoji)) < 0) throw oops('Pick one of the emoji.');
    const x = await c.first('SELECT id, chat_id, kind FROM messages WHERE id = ?', Math.floor(Number(msgId) || 0));
    if (!x || x.kind !== 'text') throw oops('That message isn\'t there any more.');
    await c.member(x.chat_id, s.id);
    const since = await c.first('SELECT from_id FROM chat_since WHERE chat_id = ? AND player_id = ?', x.chat_id, s.id);
    if (since && x.id <= since.from_id) throw oops('That message isn\'t there any more.');
    const now = Date.now();
    if (on !== false) {
      const mine = await c.first('SELECT COUNT(*) AS n FROM reactions WHERE msg_id = ? AND player_id = ?', x.id, s.id);
      if (mine && mine.n >= 6) throw oops('That\'s plenty of emoji on one message!');
    }
    await c.db.batch([
      on === false ? c.stmt('DELETE FROM reactions WHERE msg_id = ? AND player_id = ? AND emoji = ?', x.id, s.id, String(emoji))
        : c.stmt('INSERT OR IGNORE INTO reactions (msg_id, player_id, emoji, at) VALUES (?, ?, ?, ?)', x.id, s.id, String(emoji), now),
      c.stmt('INSERT OR REPLACE INTO react_log (msg_id, chat_id, at) VALUES (?, ?, ?)', x.id, x.chat_id, now)
    ]);
    const others = await c.all('SELECT player_id FROM chat_members WHERE chat_id = ? AND player_id <> ?', x.chat_id, s.id);
    await c.nudge(others.map(o => o.player_id));
    return { ok: true, id: x.id, reacts: (await reactionsFor(c, [x.id], s.id))[x.id] || [] };
  },

  /** Invite the chat to a game (with the 5-digit room code for the games played together). */
  async chatInvite(c, token, chatId, game, code) {
    const s = await c.session(token), m = await c.member(chatId, s.id);
    await c.canSend(s.id, chatId, m);
    const g = GAMES.find(x => x.id === game);
    if (!g) throw oops('Unknown game.');
    code = code == null || code === '' ? '' : String(code);
    if (code && !/^\d{5}$/.test(code)) throw oops('Room codes have 5 digits.');
    return c.postMessage(chatId, s.id, 'invite', '', JSON.stringify({ g: g.id, code }));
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
      const pr = await c.pinRow(r.id);
      out.push({ key: await c.playerKey(r.id), name: r.display_name || r.username || 'Player', user: r.username || '', old: false,
                 made: r.created_at ? denverDay(r.created_at) : '', scores: r.scores || 0,
                 pin: !pr || !pr.pin ? 'none' : pr.temp ? 'temp' : 'set', locked: !!(pr && (pr.pin_lock > Date.now() || pr.sq_lock > Date.now())) });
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

  /** End a lockout (the player keeps their PIN). */
  async apUnlock(c, token, key) {
    await c.adminCheck(token);
    const p = await c.findPlayer(key);
    await c.run('UPDATE pins SET pin_fails = 0, pin_lock = 0, sq_fails = 0, sq_lock = 0 WHERE player_id = ?', p.id);
    return { ok: true };
  },

  /** Give a player a temporary PIN (shown to the admin once); it also clears any lockout. They pick their own PIN after signing in. */
  /** Admin: every problem report (newest first), with who sent it. */
  async apProblems(c, token) {
    await c.adminCheck(token);
    const rows = await c.all('SELECT pr.*, p.display_name AS from_n, p.username AS from_u FROM problems pr LEFT JOIN players p ON p.id = pr.from_id ORDER BY (pr.status = ?) DESC, pr.created_at DESC LIMIT 500', 'open');
    return { problems: rows.map(r => ({ id: r.id, kind: r.kind, about: r.about_name || '', from: r.from_n || 'Player', fromUser: r.from_u || '', body: r.body, at: r.created_at, status: r.status, reply: r.reply || '', repliedAt: r.replied_at || null })),
             radio: (await c.setting('radio_off')) !== '1' };
  },
  /** Admin: answer a report (the player sees it in Report a Problem, with a note to let them know); resolve it, or keep it open. */
  async apProblemReply(c, token, id, text, resolve) {
    await c.adminCheck(token);
    const r = await c.first('SELECT id FROM problems WHERE id = ?', Math.floor(Number(id) || 0));
    if (!r) throw oops('That report isn\'t there any more.');
    text = String(text || '').trim().slice(0, PROBLEM_MAX);
    await c.run('UPDATE problems SET reply = ?, replied_at = ?, status = ?, seen = ? WHERE id = ?', text || null, text ? Date.now() : null, resolve ? 'resolved' : 'open', text ? 0 : 1, r.id);
    return { ok: true };
  },
  async apProblemDelete(c, token, id) { await c.adminCheck(token); await c.run('DELETE FROM problems WHERE id = ?', Math.floor(Number(id) || 0)); return { ok: true }; },
  /** Admin: the team radio, on or off for the whole site. */
  async apSetRadio(c, token, on) { await c.adminCheck(token); await c.setSetting('radio_off', on ? '0' : '1'); return { radio: !!on }; },

  async apResetPin(c, token, key) {
    await c.adminCheck(token);
    const p = await c.findPlayer(key), tmp = String(10000 + Math.floor(Math.random() * 90000)), salt = crypto.randomUUID();
    await c.run('INSERT INTO pins (player_id, pin, temp, sq, pin_fails, pin_lock, sq_fails, sq_lock, set_at) VALUES (?, ?, 1, NULL, 0, 0, 0, 0, ?) ' +
      'ON CONFLICT (player_id) DO UPDATE SET pin = excluded.pin, temp = 1, pin_fails = 0, pin_lock = 0, sq_fails = 0, sq_lock = 0, set_at = excluded.set_at',
      p.id, salt + '$' + await pwHash(salt, tmp), Date.now());
    return { pin: tmp };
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

  /** One player's saved scores, game by game: how many, and their best. */
  async apScoresOf(c, token, key) {
    await c.adminCheck(token);
    const p = await c.findPlayer(key);
    const rows = await c.all('SELECT game, COUNT(*) AS n, MAX(score) AS best FROM scores WHERE player_id = ? GROUP BY game', p.id);
    return rows.map(r => { const g = GAMES.find(x => x.id === r.game); return { game: r.game, name: g ? g.title : r.game, emoji: g ? g.emoji : '', n: r.n, best: r.best }; })
      .sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);
  },
  /** Clear one player's scores on some games (all levels): off the leaderboards for good. Their plays still count. */
  async apPurgeScores(c, token, key, games) {
    await c.adminCheck(token);
    const p = await c.findPlayer(key);
    const ids = [...new Set((Array.isArray(games) ? games : [games]).map(String))];
    if (!ids.length) throw oops('Pick at least one game.');
    ids.forEach(g => { if (!GAMES.some(x => x.id === g)) throw oops('Unknown game.'); });
    let removed = 0;
    for (const g of ids) {
      const n = await c.first('SELECT COUNT(*) AS n FROM scores WHERE player_id = ? AND game = ?', p.id, g);
      removed += n ? n.n : 0;
      await c.db.batch([
        c.stmt('DELETE FROM scores WHERE player_id = ? AND game = ?', p.id, g),
        c.stmt('DELETE FROM bests WHERE player_id = ? AND game = ?', p.id, g)
      ]);
    }
    return { ok: true, removed };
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
    st.push(c.stmt('DELETE FROM pins WHERE player_id = ?', p.id));
    st.push(c.stmt('DELETE FROM presence WHERE player_id = ?', p.id));
    st.push(c.stmt('DELETE FROM invites WHERE from_id = ? OR to_id = ?', p.id, p.id));
    st.push(c.stmt('DELETE FROM chat_since WHERE player_id = ?', p.id));
    st.push(c.stmt('DELETE FROM rules_ok WHERE player_id = ?', p.id));
    st.push(c.stmt('DELETE FROM problems WHERE from_id = ?', p.id));
    st.push(c.stmt('DELETE FROM lobby_chat WHERE from_id = ?', p.id));
    st.push(c.stmt('DELETE FROM prefs WHERE player_id = ?', p.id));
    st.push(c.stmt('DELETE FROM privacy WHERE player_id = ?', p.id));
    st.push(c.stmt('DELETE FROM friends WHERE a = ? OR b = ?', p.id, p.id));
    st.push(c.stmt('DELETE FROM chat_members WHERE player_id = ?', p.id));
    st.push(c.stmt('DELETE FROM message_edits WHERE id IN (SELECT id FROM messages WHERE player_id = ?)', p.id));
    st.push(c.stmt('DELETE FROM reactions WHERE player_id = ? OR msg_id IN (SELECT id FROM messages WHERE player_id = ?)', p.id, p.id));
    st.push(c.stmt('DELETE FROM messages WHERE player_id = ?', p.id));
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
      c.stmt('DELETE FROM pins'), c.stmt('DELETE FROM presence'), c.stmt('DELETE FROM invites'), c.stmt('DELETE FROM chat_since'), c.stmt('DELETE FROM rules_ok'), c.stmt('DELETE FROM problems'), c.stmt('DELETE FROM invite_notes'), c.stmt('DELETE FROM lobby_chat'), c.stmt('DELETE FROM message_edits'), c.stmt('DELETE FROM lz_games'), c.stmt('DELETE FROM reactions'), c.stmt('DELETE FROM react_log'), c.stmt('DELETE FROM prefs'), c.stmt('DELETE FROM privacy'), c.stmt('DELETE FROM friends'), c.stmt('DELETE FROM chat_members'), c.stmt('DELETE FROM messages'), c.stmt('DELETE FROM chats'),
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

// ============================================================================ LAZARO ENGINE (start)
// Lazaro, a board game for 3 to 6 players. The server keeps the whole game and enforces every rule; each player
// only ever gets their own hand (plus what a Spy or Thief lets them see). Pages ask for the game now and then and
// whenever someone pings the game's live room; slow decisions (a defender's booster, a turn) time out by themselves.
const LZ_SOLDIERS = 10;
const LZ_HAND = 3, LZ_HAND_BARN = 6;
const LZ_TURN_S = 180, LZ_DEFEND_S = 25, LZ_PICK_S = 30;   // seconds for a turn, to answer an attack, to pick a prize / discards
const LZ_CARDS = {
  assassin: { n: 6, t: 'atk', v: 2 }, knight: { n: 3, t: 'atk', v: 3 }, lava_bomb: { n: 2, t: 'atk', v: 4 },
  smokescreen: { n: 4, t: 'def', v: 1 }, guard: { n: 3, t: 'def', v: 2 }, dragon_skins: { n: 2, t: 'def', v: 3 }, bunker: { n: 2, t: 'def', v: 99 },
  single_gold: { n: 18, t: 'gold', v: 1 }, double_gold: { n: 6, t: 'gold', v: 2 }, triple_gold: { n: 3, t: 'gold', v: 3 },
  spy: { n: 4, t: 'spec' }, thief: { n: 3, t: 'spec' }, alchemist: { n: 4, t: 'spec', v: 1 }, witch_doctor: { n: 2, t: 'spec', v: 2 },
  double_time: { n: 3, t: 'spec' }, dungeon: { n: 3, t: 'spec' }
};
const LZ_TILES = {
  crossbow: { n: 3, t: 'atk', cost: 10, v: 5 }, lightning_sword: { n: 4, t: 'atk', cost: 8, v: 4 }, trebuchet: { n: 3, t: 'atk', cost: 7, v: 0 },
  fire_axe: { n: 3, t: 'atk', cost: 6, v: 3 }, helmet: { n: 3, t: 'def', cost: 3, v: 1 }, chainmail_armor: { n: 4, t: 'def', cost: 6, v: 2 },
  plasma_shield: { n: 3, t: 'def', cost: 9, v: 3 }, castle: { n: 3, t: 'castle', cost: 7 }, barn: { n: 2, t: 'spec', cost: 8 },
  gold_mine: { n: 3, t: 'spec', cost: 5 }, servant: { n: 3, t: 'spec', cost: 9 }, lazaro_stone: { n: 2, t: 'spec', cost: 15 }
};
const LZ_CARD_NAME = { assassin: 'Assassin', knight: 'Knight', lava_bomb: 'Lava Bomb', smokescreen: 'Smokescreen', guard: 'Guard', dragon_skins: 'Dragon Skin', bunker: 'Bunker',
  single_gold: 'Single Gold', double_gold: 'Double Gold', triple_gold: 'Triple Gold', spy: 'Spy', thief: 'Thief', alchemist: 'Alchemist', witch_doctor: 'Witch Doctor', double_time: 'Double Time', dungeon: 'Dungeon' };
const LZ_TILE_NAME = { crossbow: 'Crossbow', lightning_sword: 'Lightning Sword', trebuchet: 'Trebuchet', fire_axe: 'Fire Axe', helmet: 'Helmet', chainmail_armor: 'Chainmail Armor',
  plasma_shield: 'Plasma Shield', castle: 'Castle', barn: 'Barn', gold_mine: 'Gold Mine', servant: 'Servant', lazaro_stone: 'Lazaro Stone' };
const LZ_CASTLE_BREAK = 7;

function lzShuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function lzErr(m) { return oops(m); }

// ---- a new game: shuffle, deal, fill the store, and start the first turn ----
function lzNewGame(players) {
  const deck = [], pool = [];
  for (const k in LZ_CARDS) for (let i = 0; i < LZ_CARDS[k].n; i++) deck.push(k);
  for (const k in LZ_TILES) for (let i = 0; i < LZ_TILES[k].n; i++) pool.push(k);
  lzShuffle(deck); lzShuffle(pool);
  const S = { P: [], deck, disc: [], pool, store: [], uid: 1, turn: 0, turnNo: 0, phase: 'play', acts: 1, used: 0, pend: null, steal: null, spy: null,
    deadline: 0, log: [], logN: 0, winner: -1, misses: {} };
  players.forEach((p, i) => S.P.push({ id: p.id, name: p.name, bot: !!p.bot, lv: p.bot ? Math.max(1, Math.min(5, p.lv | 0 || 3)) : 0, sold: LZ_SOLDIERS, gold: 3, hand: [], tiles: [], out: false, dungeon: 0 }));
  S.P.forEach(p => { for (let i = 0; i < 3; i++) lzDraw(S, p); });
  for (let i = 0; i < 2 * S.P.length && S.pool.length; i++) S.store.push({ k: S.pool.pop(), u: S.uid++ });
  lzLog(S, 'start', -1, -1, 'The game begins! Everyone has ' + LZ_SOLDIERS + ' soldiers, 3 gold and 3 fortune cards.');
  S.turn = Math.floor(Math.random() * S.P.length) - 1; if (S.turn < 0) S.turn = S.P.length - 1;
  lzNextTurn(S);
  return S;
}
function lzDraw(S, p) {
  if (!S.deck.length && S.disc.length) { S.deck = lzShuffle(S.disc); S.disc = []; }
  if (S.deck.length) p.hand.push(S.deck.pop());
}
function lzLog(S, snd, by, to, text, extra) {
  const e = Object.assign({ n: ++S.logN, s: snd, by, to, x: text, at: Date.now() }, extra || {});
  S.log.push(e); if (S.log.length > 80) S.log = S.log.slice(-80);
}
function lzAlive(S) { return S.P.map((p, i) => i).filter(i => !S.P[i].out); }
function lzHas(p, k) { return p.tiles.some(t => t.k === k); }
function lzCount(p, k) { return p.tiles.filter(t => t.k === k).length; }
function lzLimit(p) { return lzHas(p, 'barn') ? LZ_HAND_BARN : LZ_HAND; }
function lzBestDef(p) { let b = null; p.tiles.forEach(t => { const T = LZ_TILES[t.k]; if (T.t === 'def' && (!b || T.v > LZ_TILES[b.k].v)) b = t; }); return b; }

// ---- turns ----
function lzNextTurn(S) {
  S.pend = null; S.steal = null; S.used = 0; S.acts = 1;
  if (lzAlive(S).length <= 1) return lzEnd(S);
  for (let guard = 0; guard < 40; guard++) {
    S.turn = (S.turn + 1) % S.P.length;
    const p = S.P[S.turn];
    if (p.out) continue;
    if (p.dungeon > 0) { p.dungeon--; lzLog(S, 'skip', S.turn, -1, p.name + ' is in the Dungeon and misses this turn.'); continue; }
    break;
  }
  const p = S.P[S.turn];
  S.turnNo++; S.phase = 'play'; S.deadline = Date.now() + LZ_TURN_S * 1000;
  // the start of a turn: gold, a fortune card, and (with a Lazaro Stone) a soldier back
  const g = lzHas(p, 'gold_mine') ? 2 : 1, c = lzHas(p, 'servant') ? 2 : 1;
  p.gold += g; for (let i = 0; i < c; i++) lzDraw(S, p);
  let back = 0; for (let i = 0; i < lzCount(p, 'lazaro_stone'); i++) if (p.sold < LZ_SOLDIERS) { p.sold++; back++; }
  lzLog(S, 'turn', S.turn, -1, p.name + '\'s turn: +' + g + ' gold, +' + c + (c === 1 ? ' card' : ' cards') + (back ? ', and the Lazaro Stone brings back ' + back + (back === 1 ? ' soldier' : ' soldiers') : '') + '.');
}
function lzEnd(S) {
  const a = lzAlive(S);
  S.phase = 'over'; S.pend = null; S.steal = null; S.deadline = 0; S.winner = a.length ? a[0] : -1;
  if (S.winner >= 0) lzLog(S, 'win', S.winner, -1, '👑 ' + S.P[S.winner].name + ' wins Lazaro!');
}
// after an action: another one (Double Time) or the end of the turn
function lzAfterAction(S) {
  if (S.phase === 'over') return;
  if (S.used < S.acts) { S.phase = 'play'; return; }
  lzEndTurn(S);
}
function lzEndTurn(S) {
  const p = S.P[S.turn];
  S.steal = null;
  if (!p.out && p.hand.length > lzLimit(p)) { S.phase = 'discard'; S.deadline = Date.now() + LZ_PICK_S * 1000; return; }
  lzNextTurn(S);
}
// someone is out (beaten or left): their hand goes, castles aimed at them stand empty
function lzKnockOut(S, i) {
  const p = S.P[i]; p.out = true; p.sold = 0; p.dungeon = 0;
  S.disc.push(...p.hand); p.hand = [];
  S.P.forEach(q => q.tiles.forEach(t => { if (t.k === 'castle' && t.vs === i) t.vs = -1; }));
}

// ---- an attack, once the defender has answered (or not) ----
function lzResolve(S, boostIdx) {
  const A = S.pend, att = S.P[A.by], def = S.P[A.to];
  let save = 0, bt = lzBestDef(def), boost = null;
  if (bt) save += LZ_TILES[bt.k].v;
  if (bt && boostIdx != null && boostIdx >= 0) {
    const k = def.hand[boostIdx];
    if (!k || LZ_CARDS[k].t !== 'def') throw lzErr('That isn\'t a defense card.');
    boost = k; def.hand.splice(boostIdx, 1); S.disc.push(k);
    save += LZ_CARDS[k].v;
  }
  const all = boost === 'bunker', dmg = all ? 0 : Math.max(0, A.atk - save);
  def.sold = Math.max(0, def.sold - dmg);
  const how = (bt ? ' ' + def.name + '\'s ' + LZ_TILE_NAME[bt.k] + ' saves ' + LZ_TILES[bt.k].v : '') + (boost ? (bt ? ' and' : '') + ' a ' + LZ_CARD_NAME[boost] + (all ? ' blocks everything' : ' saves ' + LZ_CARDS[boost].v) : '');
  lzLog(S, boost ? 'block' : dmg ? 'hit' : 'block', A.by, A.to, att.name + '\'s attack: ' + A.atk + (A.atk === 1 ? ' life.' : ' lives.') + (how ? how + '.' : '') + ' ' + def.name + ' loses ' + dmg + (dmg === 1 ? ' soldier' : ' soldiers') + (def.sold ? ' (' + def.sold + ' left).' : '.'),
    { dmg, boost: boost || '' });
  S.pend = null;
  if (!def.sold) {
    lzLog(S, 'dead', A.by, A.to, '💀 ' + def.name + ' has no soldiers left and is out of the game!');
    const tiles = def.tiles.slice();
    lzKnockOut(S, A.to);
    if (lzAlive(S).length <= 1) { def.tiles = []; S.pool.push(...tiles.map(t => t.k)); lzShuffle(S.pool); return lzEnd(S); }
    if (tiles.length) { S.phase = 'prize'; S.pend = { type: 'prize', by: A.by, from: A.to }; S.deadline = Date.now() + LZ_PICK_S * 1000; return; }
  }
  S.phase = 'play';
  lzAfterAction(S);
}
function lzTakePrize(S, uid) {
  const A = S.pend, att = S.P[A.by], vic = S.P[A.from];
  let t = vic.tiles.find(x => x.u === uid);
  if (!t) t = vic.tiles[Math.floor(Math.random() * vic.tiles.length)];
  vic.tiles = vic.tiles.filter(x => x !== t);
  if (t.k === 'castle') t.vs = -1;
  att.tiles.push(t);
  S.pool.push(...vic.tiles.map(x => x.k)); lzShuffle(S.pool); vic.tiles = [];
  lzLog(S, 'prize', A.by, A.from, att.name + ' takes ' + vic.name + '\'s ' + LZ_TILE_NAME[t.k] + ' as a victory prize.');
  S.pend = null; S.phase = 'play';
  lzAfterAction(S);
}

// ---- time running out (checked whenever anyone looks at the game) ----
function lzTick(S) {
  let changed = lzBotStep(S);
  for (let guard = 0; guard < 30 && S.phase !== 'over' && S.deadline && Date.now() > S.deadline; guard++) {
    changed = true;
    const p = S.P[S.turn];
    if (S.phase === 'defend') { lzLog(S, 'note', S.pend.to, -1, S.P[S.pend.to].name + ' didn\'t answer in time.'); lzResolve(S, -1); continue; }
    if (S.phase === 'prize') { lzTakePrize(S, -1); continue; }
    if (S.phase === 'discard') { while (p.hand.length > lzLimit(p)) S.disc.push(p.hand.pop()); lzLog(S, 'note', S.turn, -1, 'Time\'s up: ' + p.name + '\'s extra cards are thrown away.'); lzNextTurn(S); continue; }
    // a whole turn went by: the turn ends (twice in a row and they've left the table)
    S.misses[p.id] = (S.misses[p.id] || 0) + 1;
    if (S.misses[p.id] >= 2) { lzLog(S, 'note', S.turn, -1, p.name + ' has been away for two turns and leaves the game.'); lzLeave(S, S.turn); continue; }
    lzLog(S, 'note', S.turn, -1, 'Time\'s up for ' + p.name + '.');
    S.steal = null;
    while (p.hand.length > lzLimit(p)) S.disc.push(p.hand.pop());
    lzNextTurn(S);
  }
  return changed;
}
// =====================================================================
// Bots: computer players run by the server. Whenever anyone looks at the table (every few seconds), a bot whose
// move it is takes one step of its turn (so people can follow along); every bot move goes through the same rules.
// =====================================================================
const LZ_BOT_NAMES = ['Bot1', 'Bot2', 'Bot3', 'Bot4', 'Bot5', 'Bot6'];          // (computer players are always Bot1, Bot2, …)
const LZ_BOT_WAIT = 1600;                 // a moment between a bot's steps
function lzBotValue(k) {                  // how much a bot wants to keep a card (low ones go first when it has too many)
  const C = LZ_CARDS[k];
  return C.t === 'gold' ? 1 : k === 'bunker' ? 9 : k === 'lava_bomb' ? 8 : k === 'double_time' ? 7 : k === 'witch_doctor' ? 6 : C.t === 'atk' ? 3 + C.v : C.t === 'def' ? 3 + C.v : k === 'thief' ? 5 : k === 'dungeon' ? 5 : k === 'alchemist' ? 4 : 2;
}
function lzBotWho(S) {                    // which bot has to do something now (or -1)
  if (S.phase === 'over') return -1;
  if (S.phase === 'defend') return S.P[S.pend.to].bot ? S.pend.to : -1;
  if (S.phase === 'prize') return S.P[S.pend.by].bot ? S.pend.by : -1;
  return S.P[S.turn] && S.P[S.turn].bot && !S.P[S.turn].out ? S.turn : -1;
}
function lzBotStep(S) {
  const b = lzBotWho(S); if (b < 0) { if (S.botAt) { S.botAt = 0; return true; } return false; }
  const now = Date.now();
  if (!S.botAt) { S.botAt = now + LZ_BOT_WAIT; return true; }
  if (now < S.botAt) return false;
  S.botAt = now + LZ_BOT_WAIT;
  const try1 = (m) => { try { lzMove(S, b, m); return true; } catch (e) { return false; } };
  const p = S.P[b], foes = () => lzAlive(S).filter(i => i !== b), slip = () => Math.random() < lzBotSlip(p);
  if (S.phase === 'defend' && slip()) {     // (a rookie mistake: any defense card, or none)
    const defs = p.hand.map((k, i) => LZ_CARDS[k].t === 'def' ? i : -1).filter(i => i >= 0);
    if (!try1({ a: 'defend', i: defs.length && Math.random() < 0.5 ? defs[Math.floor(Math.random() * defs.length)] : -1 })) try1({ a: 'defend', i: -1 });
    return true;
  }
  if (S.phase === 'defend') {               // the best defense card it has (a Bunker when the hit would hurt)
    const bt = lzBestDef(p), save = bt ? LZ_TILES[bt.k].v : 0, hurt = Math.max(0, S.pend.atk - save);
    let pick = -1, best = 0;
    p.hand.forEach((k, i) => { const C = LZ_CARDS[k]; if (C.t !== 'def') return; const v = k === 'bunker' ? (hurt >= 3 || hurt >= p.sold ? 50 : -1) : Math.min(C.v, hurt); if (v > best) { best = v; pick = i; } });
    if (!try1({ a: 'defend', i: pick })) try1({ a: 'defend', i: -1 });
    return true;
  }
  if (S.phase === 'prize') {                // the most valuable tile
    const vic = S.P[S.pend.from]; let t = vic.tiles.slice().sort((x, y) => (LZ_TILES[y.k].cost || 0) - (LZ_TILES[x.k].cost || 0))[0];
    if (slip() && vic.tiles.length) t = vic.tiles[Math.floor(Math.random() * vic.tiles.length)];
    try1({ a: 'prize', u: t ? t.u : -1 }); return true;
  }
  if (S.phase === 'discard') {              // throw away the cards it values least
    const keep = lzLimit(p), rnd = slip(), order = p.hand.map((k, i) => ({ i, v: rnd ? Math.random() : lzBotValue(k) })).sort((x, y) => x.v - y.v);
    const drop = order.slice(0, Math.max(0, p.hand.length - keep)).map(x => x.i);
    if (!try1({ a: 'discard', i: drop })) { while (p.hand.length > keep) S.disc.push(p.hand.pop()); lzNextTurn(S); }
    return true;
  }
  if (S.phase !== 'play') return false;
  // ---- its turn: first the cards (gold, soldiers back, a thief, the dungeon, double time), then its action, then done ----
  if (S.steal && S.steal.by === b) {
    const q = S.P[S.steal.to], j = q.hand.map((k, i) => ({ i, v: lzBotValue(k) })).sort((x, y) => y.v - x.v)[0];
    if (!(j && try1({ a: 'steal', j: j.i }))) S.steal = null; return true;
  }
  if ((!S.botPrep || S.botPrep !== S.turnNo) && slip()) S.botPrep = S.turnNo;      // (forgets to play its cards this turn)
  if (!S.botPrep || S.botPrep !== S.turnNo) {
    S.botPrep = S.turnNo; let did = false;
    for (let i = p.hand.length - 1; i >= 0; i--) if (LZ_CARDS[p.hand[i]].t === 'gold') did = try1({ a: 'cash', i }) || did;
    for (let i = p.hand.length - 1; i >= 0; i--) { const k = p.hand[i]; if ((k === 'alchemist' && p.sold <= LZ_SOLDIERS - 1) || (k === 'witch_doctor' && p.sold <= LZ_SOLDIERS - 2)) did = try1({ a: 'revive', i }) || did; }
    const strongest = foes().sort((x, y) => (S.P[y].sold + S.P[y].tiles.length * 2) - (S.P[x].sold + S.P[x].tiles.length * 2))[0];
    let di = p.hand.indexOf('dungeon'); if (di >= 0 && strongest != null && !S.P[strongest].dungeon) did = try1({ a: 'dungeon', i: di, to: strongest }) || did;
    let ti = p.hand.indexOf('thief'), rich = foes().sort((x, y) => S.P[y].hand.length - S.P[x].hand.length)[0];
    if (ti >= 0 && rich != null && S.P[rich].hand.length >= 2) { did = try1({ a: 'thief', i: ti, to: rich }) || did; if (S.steal) return true; }
    let dt = p.hand.indexOf('double_time'); if (dt >= 0 && S.acts < 2 && (p.gold >= 6 || p.tiles.some(t => LZ_TILES[t.k].t === 'atk'))) did = try1({ a: 'double', i: dt }) || did;
    p.tiles.forEach(t => { if (t.k === 'castle' && (t.vs == null || t.vs < 0 || S.P[t.vs].out) && strongest != null) try1({ a: 'place', u: t.u, to: strongest }); });
    if (did) return true;
  }
  if (S.used < S.acts && lzBotAct(S, b, try1)) return true;
  try1({ a: 'end' }); S.botPrep = 0; return true;
}
// its action: attack when the damage is worth it, otherwise buy the most useful tile it can afford
function lzBotSlip(p) { return [0.6, 0.33, 0.12, 0.04, 0][Math.max(1, Math.min(5, p.lv || 3)) - 1]; }     // how often a bot makes a mistake, by its skill
function lzBotAct(S, b, try1) {
  const p = S.P[b], atks = p.tiles.filter(t => LZ_TILES[t.k].t === 'atk'), sloppy = Math.random() < lzBotSlip(p);
  if (sloppy && Math.random() < 0.35) return false;           // (a rookie mistake: no action at all this turn)
  let best = null;
  atks.forEach(t => {
    const base = t.k === 'trebuchet' ? 3.5 : LZ_TILES[t.k].v;
    lzAlive(S).forEach(i => {
      if (i === b) return;
      const q = S.P[i], castle = q.tiles.some(x => x.k === 'castle' && x.vs === b);
      let bi = -1, bv = 0; p.hand.forEach((k, j) => { const C = LZ_CARDS[k]; if (C.t === 'atk' && C.v > bv && (!castle || k === 'lava_bomb' || base + C.v >= LZ_CASTLE_BREAK)) { bv = C.v; bi = j; } });
      if (castle && !(bi >= 0 && (p.hand[bi] === 'lava_bomb' || base + bv >= LZ_CASTLE_BREAK))) return;
      const save = lzBestDef(q) ? LZ_TILES[lzBestDef(q).k].v : 0, dmg = castle ? 1.5 : Math.max(0, base + bv - save), kill = !castle && dmg >= q.sold;
      const score = dmg + (kill ? 6 : 0) + (10 - q.sold) * 0.15;
      const sc = sloppy ? Math.random() * 10 : score;            // (sloppy: any attack that does something, not the best one)
      if (dmg >= 1 && (!best || sc > best.score)) best = { score: sc, u: t.u, to: i, b: bi };
    });
  });
  if (best && try1({ a: 'attack', u: best.u, to: best.to, b: best.b })) return true;
  // buying: what helps most right now
  const hasAtk = Math.max(0, ...atks.map(t => LZ_TILES[t.k].v || 3)), bd = lzBestDef(p), hasDef = bd ? LZ_TILES[bd.k].v : 0;
  const threat = lzAlive(S).filter(i => i !== b).sort((x, y) => Math.max(0, ...S.P[y].tiles.map(t => LZ_TILES[t.k].t === 'atk' ? (LZ_TILES[t.k].v || 3) : 0)) - Math.max(0, ...S.P[x].tiles.map(t => LZ_TILES[t.k].t === 'atk' ? (LZ_TILES[t.k].v || 3) : 0)))[0];
  let pick = null;
  S.store.forEach(t => {
    const T = LZ_TILES[t.k]; if (T.cost > p.gold) return;
    let v = 0;
    if (T.t === 'atk') v = (T.v || 3) > hasAtk ? 6 + (T.v || 3) * 1.5 - (hasAtk ? 3 : 0) : 0;
    else if (T.t === 'def') v = T.v > hasDef ? 5 + T.v * 1.5 - (hasDef ? 2 : 0) : 0;
    else if (t.k === 'gold_mine') v = lzHas(p, 'gold_mine') ? 1 : S.turnNo < S.P.length * 6 ? 7 : 3;
    else if (t.k === 'servant') v = lzHas(p, 'servant') ? 1 : 4.5;
    else if (t.k === 'barn') v = lzHas(p, 'barn') ? 0 : 2;
    else if (t.k === 'lazaro_stone') v = p.sold <= 8 ? 7 : 4;
    else if (t.k === 'castle') v = threat != null && !p.tiles.some(x => x.k === 'castle' && x.vs === threat) ? 4.5 : 0;
    if (v > 0 && sloppy) v = Math.random() * 10;               // (sloppy: any useful tile it can afford)
    if (v > 0 && (!pick || v > pick.v)) pick = { v, u: t.u, to: t.k === 'castle' ? threat : undefined };
  });
  if (pick && try1({ a: 'buy', u: pick.u, to: pick.to })) return true;
  return false;
}
function lzLeave(S, i) {
  const p = S.P[i]; if (p.out) return;
  S.pool.push(...p.tiles.map(t => t.k)); lzShuffle(S.pool); p.tiles = [];
  lzKnockOut(S, i);
  lzLog(S, 'note', i, -1, p.name + ' has left the game.');
  if (lzAlive(S).length <= 1) return lzEnd(S);
  if (S.turn === i) { lzNextTurn(S); return; }
  // the one they were fighting (or the one beaten) left: the attacker's turn carries on
  if (S.pend && (S.pend.to === i || S.pend.from === i)) { S.pend = null; S.phase = 'play'; S.deadline = Date.now() + LZ_TURN_S * 1000; lzAfterAction(S); }
  if (S.steal && S.steal.to === i) S.steal = null;
}

// ---- a player's move. Throws (with a plain-English reason) if the rules don't allow it ----
function lzMove(S, me, a) {
  if (S.phase === 'over') throw lzErr('The game is over.');
  const p = S.P[me]; if (!p || p.out) throw lzErr('You\'re out of this game.');
  const mine = S.turn === me, card = (i) => { const k = p.hand[i | 0]; if (!k) throw lzErr('That card isn\'t in your hand.'); return k; };
  const useCard = (i) => { const k = p.hand.splice(i | 0, 1)[0]; S.disc.push(k); return k; };
  const other = (t) => { if (t == null || t === '' || isNaN(+t)) throw lzErr('Pick a player first.'); t = t | 0; const q = S.P[t]; if (!q || t === me) throw lzErr('Pick another player.'); if (q.out) throw lzErr(q.name + ' is already out.'); return q; };
  const myTurn = (ph) => { if (!mine) throw lzErr('Wait for your turn.'); if (S.phase !== (ph || 'play')) throw lzErr(S.phase === 'defend' ? 'Wait for ' + S.P[S.pend.to].name + ' to defend.' : S.phase === 'prize' ? 'Pick your victory prize first.' : S.phase === 'discard' ? 'Throw away cards until you have ' + lzLimit(p) + '.' : 'Not right now.'); };
  if (mine) delete S.misses[p.id];
  switch (a.a) {
    case 'cash': {                      // gold cards can be cashed in any time
      const k = card(a.i); if (LZ_CARDS[k].t !== 'gold') throw lzErr('Only gold cards can be cashed in.');
      useCard(a.i); p.gold += LZ_CARDS[k].v;
      lzLog(S, 'coins', me, -1, p.name + ' cashes in ' + LZ_CARD_NAME[k] + ' (+' + LZ_CARDS[k].v + ' gold).'); return;
    }
    case 'spy': {
      myTurn(); const k = card(a.i); if (k !== 'spy') throw lzErr('That isn\'t a Spy card.');
      useCard(a.i); S.spy = { by: me, turnNo: S.turnNo };
      lzLog(S, 'spy', me, -1, p.name + ' sends a Spy to look at everyone\'s cards…'); return;
    }
    case 'thief': {
      myTurn(); if (S.steal) throw lzErr('Pick a card to take first.');
      const k = card(a.i); if (k !== 'thief') throw lzErr('That isn\'t a Thief card.');
      const q = other(a.to); useCard(a.i);
      if (!q.hand.length) { lzLog(S, 'thief', me, a.to | 0, p.name + ' sends a Thief to ' + q.name + '… who has no cards to steal!'); return; }
      S.steal = { by: me, to: a.to | 0 };
      lzLog(S, 'thief', me, a.to | 0, p.name + ' sends a Thief after ' + q.name + '\'s cards…'); return;
    }
    case 'steal': {
      if (!mine || !S.steal) throw lzErr('There\'s nothing to steal right now.');
      const q = S.P[S.steal.to], j = a.j | 0; if (!q.hand[j]) throw lzErr('Pick one of their cards.');
      const k = q.hand.splice(j, 1)[0]; p.hand.push(k);
      lzLog(S, 'stole', me, S.steal.to, p.name + ' steals a card from ' + q.name + '!', { k: '' });
      S.steal = null; return;
    }
    case 'revive': {
      myTurn(); const k = card(a.i); if (k !== 'alchemist' && k !== 'witch_doctor') throw lzErr('That card doesn\'t bring soldiers back.');
      const dead = LZ_SOLDIERS - p.sold; if (!dead) throw lzErr('None of your soldiers are dead, so there\'s no one to bring back.');
      useCard(a.i); const n = Math.min(dead, LZ_CARDS[k].v); p.sold += n;
      lzLog(S, 'revive', me, -1, p.name + '\'s ' + LZ_CARD_NAME[k] + ' brings ' + n + (n === 1 ? ' soldier' : ' soldiers') + ' back to life (' + p.sold + ' now).'); return;
    }
    case 'double': {
      myTurn(); const k = card(a.i); if (k !== 'double_time') throw lzErr('That isn\'t a Double Time card.');
      if (S.acts >= 2) throw lzErr('You already have two actions this turn.');
      useCard(a.i); S.acts = 2;
      lzLog(S, 'double', me, -1, p.name + ' plays Double Time: two actions this turn!'); return;
    }
    case 'dungeon': {
      myTurn(); const k = card(a.i); if (k !== 'dungeon') throw lzErr('That isn\'t a Dungeon card.');
      const q = other(a.to); if (q.dungeon) throw lzErr(q.name + ' is already headed for the Dungeon.');
      useCard(a.i); q.dungeon = 1;
      lzLog(S, 'dungeon', me, a.to | 0, p.name + ' throws ' + q.name + ' in the Dungeon! ' + q.name + ' will miss their next turn.'); return;
    }
    case 'discard': {
      if (!mine || (S.phase !== 'discard' && S.phase !== 'play')) throw lzErr('You can only throw cards away on your turn.');
      const idx = [...new Set([].concat(a.i).map(x => x | 0))].sort((x, y) => y - x);
      idx.forEach(i => { if (!p.hand[i]) throw lzErr('That card isn\'t in your hand.'); });
      idx.forEach(i => useCard(i));
      lzLog(S, 'card', me, -1, p.name + ' throws away ' + idx.length + (idx.length === 1 ? ' card.' : ' cards.'));
      if (S.phase === 'discard' && p.hand.length <= lzLimit(p)) lzNextTurn(S);
      return;
    }
    case 'place': {                     // aim a castle (one that isn't aimed at anyone) at a player
      myTurn(); const t = p.tiles.find(x => x.u === (a.u | 0) && x.k === 'castle'); if (!t) throw lzErr('That isn\'t one of your castles.');
      if (t.vs >= 0 && !S.P[t.vs].out) throw lzErr('That castle already guards against ' + S.P[t.vs].name + '.');
      const q = other(a.to); if (p.tiles.some(x => x.k === 'castle' && x.vs === (a.to | 0))) throw lzErr('You already have a castle against ' + q.name + '.');
      t.vs = a.to | 0; lzLog(S, 'castle', me, t.vs, p.name + '\'s Castle now blocks every attack from ' + q.name + '.'); return;
    }
    case 'buy': {
      myTurn(); if (S.steal) throw lzErr('Pick a card to take first.');
      if (S.used >= S.acts) throw lzErr('You\'ve used your action this turn.');
      const s = S.store.findIndex(x => x.u === (a.u | 0)); if (s < 0) throw lzErr('That tile isn\'t in the store any more.');
      const t = S.store[s], T = LZ_TILES[t.k];
      if (p.gold < T.cost) throw lzErr('The ' + LZ_TILE_NAME[t.k] + ' costs ' + T.cost + ' gold and you have ' + p.gold + '.');
      if (t.k === 'castle') {
        const q = other(a.to); if (p.tiles.some(x => x.k === 'castle' && x.vs === (a.to | 0))) throw lzErr('You already have a castle against ' + q.name + '.');
        t.vs = a.to | 0;
      }
      p.gold -= T.cost; S.store.splice(s, 1); p.tiles.push(t);
      if (S.pool.length) S.store.splice(s, 0, { k: S.pool.pop(), u: S.uid++ });
      lzLog(S, 'buy', me, t.k === 'castle' ? t.vs : -1, p.name + ' buys the ' + LZ_TILE_NAME[t.k] + ' for ' + T.cost + ' gold.' + (t.k === 'castle' ? ' It blocks every attack from ' + S.P[t.vs].name + '.' : ''), { k: t.k });
      S.used++; lzAfterAction(S); return;
    }
    case 'attack': {
      myTurn(); if (S.steal) throw lzErr('Pick a card to take first.');
      if (S.used >= S.acts) throw lzErr('You\'ve used your action this turn.');
      const q = other(a.to), to = a.to | 0;
      const t = p.tiles.find(x => x.u === (a.u | 0)); if (!t || LZ_TILES[t.k].t !== 'atk') throw lzErr('Pick one of your attack tiles.');
      let bk = '';
      if (a.b != null && a.b >= 0) { bk = card(a.b); if (LZ_CARDS[bk].t !== 'atk') throw lzErr('Only an attack booster (Assassin, Knight or Lava Bomb) can go with an attack.'); }
      const roll = t.k === 'trebuchet' ? 1 + Math.floor(Math.random() * 6) : 0;
      const atk = (t.k === 'trebuchet' ? roll : LZ_TILES[t.k].v) + (bk ? LZ_CARDS[bk].v : 0);
      if (bk) useCard(a.b);
      S.used++;
      const castle = q.tiles.find(x => x.k === 'castle' && x.vs === me);
      const what = LZ_TILE_NAME[t.k] + (roll ? ' (rolled a ' + roll + ')' : '') + (bk ? ' + ' + LZ_CARD_NAME[bk] : '');
      if (castle) {                       // their castle stands in the way: only 7 lives (or a Lava Bomb) knocks it down
        if (atk >= LZ_CASTLE_BREAK || bk === 'lava_bomb') {
          q.tiles = q.tiles.filter(x => x !== castle); S.pool.push('castle'); lzShuffle(S.pool);
          lzLog(S, 'castlefall', me, to, p.name + ' attacks with the ' + what + ' (' + atk + ') and knocks down ' + q.name + '\'s Castle! No soldiers are lost.', { k: t.k, roll, boost: bk, atk });
        } else lzLog(S, 'castlehold', me, to, p.name + ' attacks ' + q.name + ' with the ' + what + ' (' + atk + '), but ' + q.name + '\'s Castle holds. It takes ' + LZ_CASTLE_BREAK + ' lives or a Lava Bomb.', { k: t.k, roll, boost: bk, atk });
        lzAfterAction(S); return;
      }
      lzLog(S, 'attack', me, to, p.name + ' attacks ' + q.name + ' with the ' + what + ': ' + atk + (atk === 1 ? ' life!' : ' lives!'), { k: t.k, roll, boost: bk, atk });
      S.pend = { type: 'attack', by: me, to, k: t.k, roll, boost: bk, atk };
      // the defender gets a moment to add a defense booster, if they could play one
      if (lzBestDef(q) && q.hand.some(k => LZ_CARDS[k].t === 'def')) { S.phase = 'defend'; S.deadline = Date.now() + LZ_DEFEND_S * 1000; return; }
      lzResolve(S, -1); return;
    }
    case 'defend': {
      if (S.phase !== 'defend' || S.pend.to !== me) throw lzErr('You aren\'t being attacked right now.');
      if (a.i != null && a.i >= 0) { const k = card(a.i); if (LZ_CARDS[k].t !== 'def') throw lzErr('Only a defense booster can be played now.'); }
      S.deadline = Date.now() + LZ_TURN_S * 1000;   // (the attacker's turn carries on after this)
      lzResolve(S, a.i == null ? -1 : a.i | 0); return;
    }
    case 'prize': {
      if (S.phase !== 'prize' || S.pend.by !== me) throw lzErr('There\'s no prize to pick.');
      S.deadline = Date.now() + LZ_TURN_S * 1000;
      lzTakePrize(S, a.u | 0); return;
    }
    case 'end': {
      myTurn(); if (S.steal) throw lzErr('Pick a card to take first.');
      lzLog(S, 'end', me, -1, p.name + ' ends their turn.');
      lzEndTurn(S); return;
    }
    default: throw lzErr('Unknown move.');
  }
}

// ---- what one player is allowed to see ----
function lzViewOf(S, me) {
  const p = S.P[me], spying = S.spy && S.spy.by === me && S.spy.turnNo === S.turnNo && S.turn === me;
  return {
    players: S.P.map((q, i) => ({ name: q.name, sold: q.sold, gold: q.gold, cards: q.hand.length, tiles: q.tiles.map(t => ({ k: t.k, u: t.u, vs: t.k === 'castle' ? (t.vs == null ? -1 : t.vs) : undefined })),
      out: q.out, dungeon: q.dungeon, limit: lzLimit(q), hand: i === me || spying || (S.steal && S.steal.by === me && S.steal.to === i) ? q.hand.slice() : null })),
    me, store: S.store, deck: S.deck.length, disc: S.disc.length, pool: S.pool.length, turn: S.turn, turnNo: S.turnNo, phase: S.phase, acts: S.acts, used: S.used,
    pend: S.pend, steal: S.steal, spying: !!spying, deadline: S.deadline, now: Date.now(), winner: S.winner, log: S.log.slice(-40)
  };
}

const LZ_API = {
  /** Open a new Lazaro table; you're the organizer. */
  async lzHost(c, token) {
    const s = await c.session(token), me = await c.first('SELECT display_name FROM players WHERE id = ?', s.id);
    const now = Date.now();
    await c.run('DELETE FROM lz_games WHERE updated_at < ?', now - 2 * 86400000);
    for (let i = 0; i < 20; i++) {
      const code = String(10000 + Math.floor(Math.random() * 90000));
      const r = await c.run('INSERT OR IGNORE INTO lz_games (code, host_id, status, players, state, ver, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
        code, s.id, 'lobby', JSON.stringify([{ id: s.id, name: me ? me.display_name : 'Player' }]), '', now);
      if (r.meta && r.meta.changes === 1) return lzView(c, s, code);
    }
    throw lzErr('Couldn\'t open a table. Please try again.');
  },
  /** Come into a table's lobby (from an invitation), or back into a game you're in. */
  async lzJoin(c, token, code) {
    const s = await c.session(token), me = await c.first('SELECT display_name FROM players WHERE id = ?', s.id);
    return lzWrite(c, String(code), (g) => {
      const pl = JSON.parse(g.players);
      if (pl.some(x => x.id === s.id)) return;
      if (g.status !== 'lobby') throw lzErr(g.status === 'play' ? 'That game has already started.' : 'That game is over.');
      const bi = pl.map(x => !!x.bot).lastIndexOf(true);
      if (bi >= 0) pl.splice(bi, 1);                     // (a friend takes a bot's seat: the number of players stays the same)
      else if (pl.length >= 6) throw lzErr('That table is full (6 players).');
      const first = pl.findIndex(x => x.bot), who = { id: s.id, name: me ? me.display_name : 'Player' };
      pl.splice(first < 0 ? pl.length : first, 0, who); g.players = JSON.stringify(pl);
    }, s);
  },
  async lzView(c, token, code) { const s = await c.session(token); return lzWrite(c, String(code), null, s); },
  /** The organizer picks the number of players (3 to 6) and the bots' skill (1 to 5): every seat no person takes is a bot. */
  async lzSetup(c, token, code, n, lv) {
    const s = await c.session(token);
    return lzWrite(c, String(code), (g) => {
      if (g.host_id !== s.id) throw lzErr('Only the organizer can change the players.');
      if (g.status !== 'lobby') throw lzErr('The game has already started.');
      const pl = JSON.parse(g.players), people = pl.filter(x => !x.bot), bots = pl.filter(x => x.bot);
      const level = Math.max(1, Math.min(5, (lv | 0) || 3)), want = Math.max(3, Math.min(6, n | 0), people.length) - people.length;
      while (bots.length > want) bots.pop();
      const used = new Set(pl.map(x => x.name));
      while (bots.length < want) { const nm = LZ_BOT_NAMES.find(x => !used.has(x)) || 'Bot'; used.add(nm); bots.push({ id: 'bot:' + crypto.randomUUID().slice(0, 8), name: nm, bot: true }); }
      bots.forEach(b => { b.lv = level; });
      g.players = JSON.stringify(people.concat(bots));
    }, s);
  },
  /** The organizer adds a bot player to the lobby (or takes one away: `slot` is its place in the lobby). */
  async lzBot(c, token, code, add, slot) {
    const s = await c.session(token);
    return lzWrite(c, String(code), (g) => {
      if (g.host_id !== s.id) throw lzErr('Only the organizer can add or remove bots.');
      if (g.status !== 'lobby') throw lzErr('The game has already started.');
      const pl = JSON.parse(g.players);
      if (add) {
        if (pl.length >= 6) throw lzErr('The table is full (6 players).');
        const used = new Set(pl.map(x => x.name)), name = LZ_BOT_NAMES.find(n => !used.has(n)) || 'Bot';
        pl.push({ id: 'bot:' + crypto.randomUUID().slice(0, 8), name: name, bot: true });
      } else {
        const i = slot | 0; if (!pl[i] || !pl[i].bot) throw lzErr('That isn\'t a bot.');
        pl.splice(i, 1);
      }
      g.players = JSON.stringify(pl);
    }, s);
  },
  async lzStart(c, token, code) {
    const s = await c.session(token); let seated = [];
    const view = await lzWrite(c, String(code), (g) => {
      if (g.host_id !== s.id) throw lzErr('Only the organizer can start the game.');
      if (g.status !== 'lobby') throw lzErr('The game has already started.');
      const pl = JSON.parse(g.players); if (pl.length < 3) throw lzErr('Lazaro needs at least 3 players (add bots or invite friends).');
      g.status = 'play'; g.state = JSON.stringify(lzNewGame(lzShuffle(pl.slice()))); seated = pl;
    }, s);
    // the stats: every player at the table has played a game of Lazaro (a 6-player game is 6 plays)
    const now = Date.now();
    if (seated.length) await c.db.batch(seated.map(p => c.stmt('INSERT INTO plays (play_id, player_id, game, difficulty, played_at, day, done) VALUES (?, ?, ?, ?, ?, ?, 1)',
      crypto.randomUUID(), p.id, 'lazaro', 'group', now, denverDay(now))).filter((x, i) => !seated[i].bot));
    return view;
  },
  async lzAct(c, token, code, move) {
    const s = await c.session(token);
    return lzWrite(c, String(code), (g) => {
      if (g.status !== 'play') throw lzErr('The game isn\'t on.');
      const S = JSON.parse(g.state), me = S.P.findIndex(p => p.id === s.id);
      if (me < 0) throw lzErr('You aren\'t in this game.');
      lzMove(S, me, move || {});
      if (S.phase === 'over') g.status = 'over';
      g.state = JSON.stringify(S);
    }, s);
  },
  /** After a game: the organizer opens the same table again, with the same players, for another game. */
  async lzAgain(c, token, code) {
    const s = await c.session(token);
    return lzWrite(c, String(code), (g) => {
      if (g.host_id !== s.id) throw lzErr('Only the organizer can start another game.');
      if (g.status !== 'over') throw lzErr('This game isn\'t over yet.');
      const S = JSON.parse(g.state), left = new Set(S.P.filter(p => p.out && S.log.some(e => e.s === 'note' && / left the game|leaves the game/.test(e.x) && e.by === S.P.indexOf(p))).map(p => p.id));
      g.players = JSON.stringify(JSON.parse(g.players).filter(x => !left.has(x.id)));
      g.status = 'lobby'; g.state = '';
    }, s);
  },
  async lzLeave(c, token, code) {
    const s = await c.session(token);
    return lzWrite(c, String(code), (g) => {
      const pl = JSON.parse(g.players);
      if (g.status === 'lobby') {
        if (g.host_id === s.id) g.status = 'gone';         // the organizer leaving closes the table
        g.players = JSON.stringify(pl.filter(x => x.id !== s.id)); return;
      }
      if (g.status === 'play') {
        const S = JSON.parse(g.state), me = S.P.findIndex(p => p.id === s.id);
        if (me >= 0) lzLeave(S, me);
        if (S.phase === 'over') g.status = 'over';
        g.state = JSON.stringify(S);
      }
    }, s);
  }
};
// read the table, change it (safely: if someone else changed it at the same moment, try again), and answer with my view
async function lzWrite(c, code, change, s) {
  for (let tries = 0; tries < 6; tries++) {
    const g = await c.first('SELECT * FROM lz_games WHERE code = ?', code);
    if (!g || g.status === 'gone') throw lzErr('That game table is closed.');
    const ver = g.ver;
    let S = g.status === 'lobby' ? null : JSON.parse(g.state || 'null');
    let dirty = false;
    if (S && g.status === 'play' && lzTick(S)) { g.state = JSON.stringify(S); if (S.phase === 'over') g.status = 'over'; dirty = true; }
    if (change) { change(g); dirty = true; }
    if (dirty) {
      const r = await c.run('UPDATE lz_games SET status = ?, players = ?, state = ?, ver = ver + 1, updated_at = ? WHERE code = ? AND ver = ?', g.status, g.players, g.state, Date.now(), code, ver);
      if (!(r.meta && r.meta.changes === 1)) continue;        // someone else got there first: read it again
      g.ver = ver + 1;
    }
    return lzView(c, s, code, g);
  }
  throw lzErr('The table is busy. Please try again.');
}
async function lzView(c, s, code, g) {
  if (!g) g = await c.first('SELECT * FROM lz_games WHERE code = ?', code);
  const pl = JSON.parse(g.players);
  const out = { code, status: g.status, ver: g.ver, host: g.host_id === s.id, hostName: (pl.find(x => x.id === g.host_id) || {}).name || '', lobby: pl.map(x => ({ name: x.name, me: x.id === s.id, host: x.id === g.host_id, bot: !!x.bot, lv: x.bot ? x.lv || 3 : 0 })) };
  if (g.status !== 'lobby' && g.state) {
    const S = JSON.parse(g.state), me = S.P.findIndex(p => p.id === s.id);
    out.game = me >= 0 ? lzViewOf(S, me) : null;
    if (me < 0) out.watching = true;
  }
  return out;
}
Object.assign(API, LZ_API);
// ============================================================================ LAZARO ENGINE (end)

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
    // one-time: Lazaro games played before plays were counted (from the tables still on file: one round per table)
    const claim = await this.run('INSERT OR IGNORE INTO settings (k, v) VALUES (?, ?)', 'lz_plays_backfill_1', String(Date.now()));   // (claimed first: only one server copy ever does it)
    if (claim.meta && claim.meta.changes === 1) {
      const tabs = await this.all("SELECT players, updated_at FROM lz_games WHERE status IN ('play', 'over') AND state <> ''");
      const st = [];
      for (const t of tabs) { let pl = []; try { pl = JSON.parse(t.players) || []; } catch (e) {}
        for (const p of pl) st.push(this.stmt('INSERT INTO plays (play_id, player_id, game, difficulty, played_at, day, done) VALUES (?, ?, ?, ?, ?, ?, 1)', crypto.randomUUID(), p.id, 'lazaro', 'group', t.updated_at, denverDay(t.updated_at))); }
      if (st.length) await this.db.batch(st);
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
    const payload = b64url(enc(JSON.stringify({ p: id, u: user, t: Date.now(), v: 2 })));
    return payload + '.' + await this.sign(payload);
  }
  // A sign-in from before PINs (no v) only works for checking who you are and setting up your PIN: everything
  // else needs a sign-in made with a PIN.
  async session(token, allowOld) {
    const parts = String(token || '').split('.');
    if (parts.length !== 2 || !parts[0] || !safeEq(await this.sign(parts[0]), parts[1])) throw authErr();
    let data;
    try { data = JSON.parse(new TextDecoder().decode(unb64url(parts[0]))); } catch (e) { throw authErr(); }
    if (!data || !data.p || !(Date.now() - data.t < AUTH_TOKEN_DAYS * 86400000)) throw authErr();
    if (!allowOld && data.v !== 2) throw authErr('Please sign in with your PIN.');
    return { id: String(data.p), user: String(data.u || ''), v: data.v || 1 };
  }
  async pinRow(id) { return this.first('SELECT * FROM pins WHERE player_id = ?', id); }
  async playerByUser(u) {
    u = String(u == null ? '' : u).replace(/\s+/g, ' ').trim();
    if (!u) throw oops('Type your name.');
    let p = await this.first('SELECT id, username, display_name FROM players WHERE lower(username) = lower(?) LIMIT 1', u);
    if (!p) p = await this.first('SELECT id, username, display_name FROM players WHERE lower(display_name) = lower(?) AND username IS NOT NULL LIMIT 1', u);
    if (!p) throw oops('There\'s no player called "' + u + '".');
    return p;
  }
  async savePin(id, pin, qa, keepQuestions) {
    const salt = crypto.randomUUID(), row = await this.pinRow(id), now = Date.now();
    let sq = row && row.sq;
    if (qa) sq = JSON.stringify(await Promise.all(qa.map(async q => { const s2 = crypto.randomUUID(); return [q[0], s2 + '$' + await pwHash(s2, q[1])]; })));
    else if (!keepQuestions || !sq) throw oops('Pick 3 security questions and answer them.');
    await this.run('INSERT INTO pins (player_id, pin, temp, sq, pin_fails, pin_lock, sq_fails, sq_lock, set_at) VALUES (?, ?, 0, ?, 0, 0, 0, 0, ?) ' +
      'ON CONFLICT (player_id) DO UPDATE SET pin = excluded.pin, temp = 0, sq = excluded.sq, pin_fails = 0, pin_lock = 0, sq_fails = 0, sq_lock = 0, set_at = excluded.set_at',
      id, salt + '$' + await pwHash(salt, pin), sq, now);
  }
  async signedIn(p) {
    return { token: await this.makeToken(p.id, p.username), name: p.display_name, user: p.username, avatar: await this.avatar(p.id) };
  }
  // ---- friends and chats ----
  async friendRow(x, y) { const a = x < y ? x : y, b = x < y ? y : x; return this.first('SELECT * FROM friends WHERE a = ? AND b = ?', a, b); }
  async areFriends(x, y) { const r = await this.friendRow(x, y); return !!(r && r.status === 'friends'); }
  // Ring a player's doorbell (their inbox room on the live server): their open pages check for news right away,
  // instead of at their next regular look. Best effort: if it doesn't work, the regular look still finds it.
  async nudge(ids) {
    if (!this.env.LIVE) return;
    for (const id of [].concat(ids)) {
      try {
        const room = 'inbox-' + await this.playerKey(id);
        const headers = new Headers({ Upgrade: 'websocket', 'X-RG-Key': 'pServerDoorbell', 'X-RG-Name': 'server', 'X-RG-Avatar': 'null' });
        const res = await this.env.LIVE.get(this.env.LIVE.idFromName(room)).fetch(new Request('https://live.internal/' + room, { headers }));
        const ws = res.webSocket;
        if (ws) { ws.accept(); ws.send('s1'); ws.close(1000, 'done'); }
      } catch (e) {}
    }
  }
  async canSend(me, chatId, m) {
    if (m.kind === 'dm') {
      const other = await this.first('SELECT player_id FROM chat_members WHERE chat_id = ? AND player_id <> ?', chatId, me);
      if (!other || !(await this.areFriends(me, other.player_id))) throw oops('You can only message friends.');
    }
    const n = await this.first('SELECT COUNT(*) AS n FROM messages WHERE player_id = ? AND created_at > ?', me, Date.now() - 60000);
    if (n && n.n >= MSG_PER_MIN) throw oops('Whoa, slow down a little! Try again in a minute.');
  }
  async postMessage(chatId, me, kind, body, data) {
    const now = Date.now();
    await this.db.batch([
      this.stmt('INSERT INTO messages (chat_id, player_id, kind, body, data, created_at) VALUES (?, ?, ?, ?, ?, ?)', chatId, me, kind, body, data, now),
      kind === 'invite' || kind === 'reply' ? this.stmt('SELECT 1') : this.stmt('UPDATE chats SET updated_at = ? WHERE id = ?', now, chatId)
    ]);
    const row = await this.first('SELECT MAX(id) AS id FROM messages WHERE chat_id = ? AND player_id = ?', chatId, me);
    const others = await this.all('SELECT player_id FROM chat_members WHERE chat_id = ? AND player_id <> ?', chatId, me);
    await this.nudge(others.map(o => o.player_id));
    return { ok: true, id: row ? row.id : 0 };
  }
  async member(chatId, id) {
    const m = await this.first('SELECT m.last_read, c.kind, c.name, c.created_by FROM chat_members m JOIN chats c ON c.id = m.chat_id WHERE m.chat_id = ? AND m.player_id = ?', String(chatId || ''), id);
    if (!m) throw oops('That chat isn\'t there any more.');
    return m;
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
  'CREATE TABLE IF NOT EXISTS avatars (player_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER)',
  // a player's 5-digit PIN (salt$hash), whether it's a temporary one from the admin, their 3 security questions
  // (JSON [[question index, salt$hash of the answer], ...]) and the lockout counters
  'CREATE TABLE IF NOT EXISTS pins (player_id TEXT PRIMARY KEY, pin TEXT, temp INTEGER DEFAULT 0, sq TEXT, pin_fails INTEGER DEFAULT 0, pin_lock INTEGER DEFAULT 0, sq_fails INTEGER DEFAULT 0, sq_lock INTEGER DEFAULT 0, set_at INTEGER)',
  // friends: one row per pair (a < b); status 'pending' (from asked) or 'friends'
  'CREATE TABLE IF NOT EXISTS friends (a TEXT NOT NULL, b TEXT NOT NULL, status TEXT NOT NULL, from_id TEXT NOT NULL, created_at INTEGER, PRIMARY KEY (a, b))',
  'CREATE INDEX IF NOT EXISTS friends_b ON friends (b)',
  // chats: 'dm' between two friends, or 'group'; members remember the last message they've read
  'CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT, created_by TEXT, created_at INTEGER, updated_at INTEGER)',
  'CREATE TABLE IF NOT EXISTS chat_members (chat_id TEXT NOT NULL, player_id TEXT NOT NULL, last_read INTEGER DEFAULT 0, joined_at INTEGER, PRIMARY KEY (chat_id, player_id))',
  'CREATE INDEX IF NOT EXISTS chat_members_p ON chat_members (player_id)',
  'CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, player_id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT, data TEXT, created_at INTEGER)',
  'CREATE INDEX IF NOT EXISTS messages_chat ON messages (chat_id, id)',
  'CREATE INDEX IF NOT EXISTS messages_p ON messages (player_id, created_at)',
  // who's online (the page asks the server for news every 20 seconds while it's open) and on which page; notification sounds
  'CREATE TABLE IF NOT EXISTS presence (player_id TEXT PRIMARY KEY, seen INTEGER, page TEXT)',
  'CREATE TABLE IF NOT EXISTS prefs (player_id TEXT PRIMARY KEY, data TEXT)',
  'CREATE TABLE IF NOT EXISTS privacy (player_id TEXT PRIMARY KEY, since INTEGER)',     // Privacy Mode: friends don't see you online and can't invite you
  // someone added to a group who only sees messages from when they joined
  'CREATE TABLE IF NOT EXISTS chat_since (chat_id TEXT NOT NULL, player_id TEXT NOT NULL, from_id INTEGER NOT NULL, PRIMARY KEY (chat_id, player_id))',
  // game invitations and what became of them: pending, accepted, declined, expired (the game started or the organizer left)
  'CREATE TABLE IF NOT EXISTS invites (id INTEGER PRIMARY KEY, from_id TEXT NOT NULL, to_id TEXT NOT NULL, game TEXT NOT NULL, code TEXT, created_at INTEGER, status TEXT NOT NULL, answered_at INTEGER)',
  'CREATE INDEX IF NOT EXISTS invites_from ON invites (from_id, created_at)',
  'CREATE INDEX IF NOT EXISTS invites_to ON invites (to_id, created_at)',
  // who agreed to the Rules when they made their account (and when)
  'CREATE TABLE IF NOT EXISTS rules_ok (player_id TEXT PRIMARY KEY, at INTEGER)',
  // Report a Problem: about a game, or about a player; the admin answers each one
  'CREATE TABLE IF NOT EXISTS problems (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL, kind TEXT NOT NULL, about TEXT, about_name TEXT, body TEXT, created_at INTEGER, status TEXT NOT NULL, reply TEXT, replied_at INTEGER, seen INTEGER DEFAULT 1)',
  'CREATE INDEX IF NOT EXISTS problems_from ON problems (from_id, created_at)',
  // a short note sent back on an invitation ("5 min!")
  'CREATE TABLE IF NOT EXISTS invite_notes (id INTEGER PRIMARY KEY, note TEXT, at INTEGER)',
  'CREATE TABLE IF NOT EXISTS lz_games (code TEXT PRIMARY KEY, host_id TEXT, status TEXT, players TEXT, state TEXT, ver INTEGER, updated_at INTEGER)',
  'CREATE TABLE IF NOT EXISTS reactions (msg_id INTEGER NOT NULL, player_id TEXT NOT NULL, emoji TEXT NOT NULL, at INTEGER, PRIMARY KEY (msg_id, player_id, emoji))',
  'CREATE TABLE IF NOT EXISTS react_log (msg_id INTEGER PRIMARY KEY, chat_id TEXT, at INTEGER)',
  'CREATE INDEX IF NOT EXISTS react_log_chat ON react_log (chat_id, at)',
  'CREATE TABLE IF NOT EXISTS message_edits (id INTEGER PRIMARY KEY, chat_id TEXT, at INTEGER)',
  'CREATE INDEX IF NOT EXISTS message_edits_chat ON message_edits (chat_id, at)',
  'CREATE TABLE IF NOT EXISTS lobby_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT, from_id TEXT, name TEXT, body TEXT, at INTEGER)',
  'CREATE INDEX IF NOT EXISTS lobby_chat_room ON lobby_chat (room, id)'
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
function checkPin(pin) {
  pin = String(pin == null ? '' : pin).trim();
  if (!/^\d{5}$/.test(pin)) throw oops('Your PIN is 5 numbers.');
  return pin;
}
function normAnswer(a) { return deaccent(String(a == null ? '' : a)).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function checkQa(qa) {
  if (!Array.isArray(qa) || qa.length !== 3) throw oops('Pick 3 security questions and answer them.');
  const seen = new Set();
  return qa.map(q => {
    const i = Math.floor(Number(q && q[0]));
    if (!(i >= 0 && i < SECURITY_QUESTIONS.length) || seen.has(i)) throw oops('Pick 3 different security questions.');
    seen.add(i);
    const a = normAnswer(q[1]);
    if (!a) throw oops('Answer all 3 security questions.');
    if (a.length > 40) throw oops('Keep your answers short.');
    return [i, a];
  });
}
function lockText(ms) { const m = Math.max(1, Math.ceil(ms / 60000)); return 'Locked for now: try again in ' + m + (m === 1 ? ' minute.' : ' minutes.'); }
// Message text: checked word by word (a whole sentence squashed together would trip on innocent words: "it's hit"),
// plus letters spelled out one at a time ("f u c k") and swear words hidden inside a longer word.
function isRudeText(text) {
  const raw = deaccent(String(text || ''));
  const words = raw.split(/\s+/).filter(Boolean);
  for (const w of words) if (isRude(w)) return true;
  // runs of single letters/symbols: "f u c k", "s.h.i.t"
  const singles = raw.toLowerCase().match(/(?:\b[a-z0-9@$!*][\s._\-*]+){2,}[a-z0-9@$!*]\b/g) || [];
  for (const r of singles) if (isRude(r.replace(/[^a-z0-9@$!*]/g, ''))) return true;
  return false;
}
// Emoji tags on some messages: { msgId: [{ e, n, mine, who: [names] }] }, the emoji in the palette's order
async function reactionsFor(c, ids, me) {
  const out = {}; if (!ids.length) return out;
  ids.forEach(id => { out[id] = []; });
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const rows = await c.all('SELECT r.msg_id, r.emoji, r.player_id, p.display_name FROM reactions r LEFT JOIN players p ON p.id = r.player_id WHERE r.msg_id IN (' + part.map(() => '?').join(',') + ') ORDER BY r.at', ...part);
    rows.forEach(r => {
      const L = out[r.msg_id]; let e = L.find(x => x.e === r.emoji);
      if (!e) { e = { e: r.emoji, n: 0, mine: false, who: [] }; L.push(e); }
      e.n++; if (r.player_id === me) e.mine = true; if (e.who.length < 12) e.who.push(r.display_name || 'Player');
    });
  }
  Object.keys(out).forEach(id => out[id].sort((a, b) => REACTIONS.indexOf(a.e) - REACTIONS.indexOf(b.e)));
  return out;
}
// One PIN try against the saved one, with the lockout (5 wrong in a row: locked for 30 minutes). Throws if wrong.
async function pinTry(c, p, row, pin, what) {
  const now = Date.now();
  if (row.pin_lock > now) throw oops(lockText(row.pin_lock - now));
  const parts = String(row.pin).split('$');
  if (!safeEq(await pwHash(parts[0], pin), parts[1])) {
    const fails = (row.pin_fails || 0) + 1;
    if (fails >= PIN_MAX_FAILS) {
      await c.run('UPDATE pins SET pin_fails = 0, pin_lock = ? WHERE player_id = ?', now + PIN_LOCK_MIN * 60000, p.id);
      throw oops('Too many wrong PINs. ' + lockText(PIN_LOCK_MIN * 60000));
    }
    await c.run('UPDATE pins SET pin_fails = ? WHERE player_id = ?', fails, p.id);
    const left = PIN_MAX_FAILS - fails;
    throw oops('That ' + what + 'PIN isn\'t right. ' + left + (left === 1 ? ' try' : ' tries') + ' left.');
  }
  await c.run('UPDATE pins SET pin_fails = 0, pin_lock = 0 WHERE player_id = ?', p.id);
}
function cleanMessage(text) {
  let t = String(text == null ? '' : text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) throw oops('Type a message.');
  if (t.length > MSG_MAX) throw oops('Messages can be up to ' + MSG_MAX + ' characters.');
  if (isRudeText(t)) throw oops('Let\'s keep it friendly. Try saying that another way.');
  if (/(https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|co|me|tv|ly|app|xyz)\b)/i.test(t)) throw oops('Links can\'t be sent in Ruben Games messages.');
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(t)) throw oops('Email addresses can\'t be sent in Ruben Games messages.');
  if (/(\d[\s().-]*){7,}/.test(t)) throw oops('Phone numbers can\'t be sent in Ruben Games messages.');
  return t;
}
function cleanChatName(name) {
  const t = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, 30);
  if (!t) throw oops('Give the group a name.');
  if (isRudeText(t)) throw oops('Let\'s keep it friendly. Pick another group name.');
  return t;
}
function msgOut(r, me) {
  let d = null; try { d = r.data ? JSON.parse(r.data) : null; } catch (e) {}
  return { id: r.id, chat: r.chat_id, kind: r.kind, body: r.body || '', data: d, at: r.created_at, u: r.username || '', n: r.display_name || 'Player', mine: r.player_id === me, ed: r.edited_at ? 1 : 0 };
}
function cleanName(raw) {
  const v = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  if (v.length < 2) return { ok: false, error: 'Names need at least 2 characters.' };
  if (v.length > LB_NAME_MAX) return { ok: false, error: 'Names can be at most ' + LB_NAME_MAX + ' characters.' };
  if (/@/.test(v)) return { ok: false, error: 'Please don\'t use an email address as your name.' };
  if (!/^[A-Za-z0-9À-ÖØ-öø-ÿ .'_\-]+$/.test(v)) return { ok: false, error: 'Use letters, numbers, spaces and . \' - _ only.' };
  if (!/[A-Za-z0-9À-ÖØ-öø-ÿ]/.test(v)) return { ok: false, error: 'Names need at least one letter or number.' };
  if (isRude(v)) return { ok: false, error: 'Ruben Games is a family-friendly arcade, so that name isn\'t allowed. Please pick a different one.' };
  if (/^bot[\s._\-]*\d*$/i.test(v)) return { ok: false, error: 'Names like Bot1 are kept for the arcade\'s computer players. Please pick a different one.' };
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
