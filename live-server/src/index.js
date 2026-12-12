// Ruben Games live play: one "room" per game where everyone who's playing can see everyone else.
//
// This is a small Cloudflare Worker that holds a Durable Object (the room). Players never talk to it directly:
// the arcade's own server (_worker.js on Cloudflare Pages) checks who they are, then hands their connection
// to the room with their player name and avatar attached. The room only passes positions between players.
// Nothing is stored: when everyone leaves, the room simply goes to sleep.
import { DurableObject } from 'cloudflare:workers';

const MAX_PLAYERS = 24;        // more than this and newcomers play on their own
const MAX_MSG = 1200;          // a position update is about 200 characters
const MAX_RATE = 30;           // updates per second, per player (the game sends 10)

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rate = new Map();
    // "ping" is answered without waking the room up (keeps connections alive cheaply)
    try { this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); } catch (e) {}
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket.', { status: 426 });
    const key = request.headers.get('X-RG-Key') || '';
    if (!/^p[A-Za-z0-9]{8,40}$/.test(key)) return new Response('Who are you?', { status: 400 });
    let name = '', av = null;
    try { name = decodeURIComponent(request.headers.get('X-RG-Name') || '').slice(0, 40); } catch (e) {}
    try { av = JSON.parse(request.headers.get('X-RG-Avatar') || 'null'); } catch (e) {}

    // the same player in a second tab: the older connection gives way
    for (const old of this.ctx.getWebSockets(key)) { try { old.close(4000, 'Playing in another window.'); } catch (e) {} }

    const pair = new WebSocketPair(), client = pair[0], server = pair[1];
    this.ctx.acceptWebSocket(server, [key]);
    const others = this.players().filter(p => p.key !== key);
    if (others.length >= MAX_PLAYERS) {
      server.send(JSON.stringify({ t: 'full' }));
      server.close(4001, 'The park is full.');
      return new Response(null, { status: 101, webSocket: client });
    }
    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
    server.serializeAttachment({ id, key, n: name, av, m: 'x' });
    server.send(JSON.stringify({ t: 'hello', you: id, players: others.map(p => ({ id: p.id, n: p.n, av: p.av, m: p.m || 'x' })) }));
    this.send(JSON.stringify({ t: 'join', id, n: name, av, m: 'x' }), id);
    return new Response(null, { status: 101, webSocket: client });
  }

  players() {
    const out = [];
    for (const ws of this.ctx.getWebSockets()) {
      let a = null;
      try { a = ws.deserializeAttachment(); } catch (e) {}
      if (a && a.id && !a.left) out.push(a);
    }
    return out;
  }
  send(msg, exceptId) {
    for (const ws of this.ctx.getWebSockets()) {
      let a = null;
      try { a = ws.deserializeAttachment(); } catch (e) {}
      if (!a || a.left || a.id === exceptId) continue;
      try { ws.send(msg); } catch (e) {}
    }
  }

  async webSocketMessage(ws, msg) {
    if (typeof msg !== 'string' || msg.length > MAX_MSG) return;
    const a = ws.deserializeAttachment();
    if (!a || !a.id) return;
    // a simple speed limit per player
    const now = Date.now(), r = this.rate.get(a.id) || { t: now, n: 0 };
    if (now - r.t > 1000) { r.t = now; r.n = 0; }
    if (++r.n > MAX_RATE) { this.rate.set(a.id, r); return; }
    this.rate.set(a.id, r);
    const kind = msg.charAt(0);
    if (kind === 's') {                       // where I am and how I'm posed: numbers only
      const body = msg.slice(1);
      if (!/^[-0-9.,e]*$/.test(body)) return;
      this.send('s' + a.id + '|' + body, a.id);
    } else if (kind === 'h') {                // I've stopped riding (back at the menu)
      this.send('h' + a.id, a.id);
    } else if (kind === 'm') {                // which session I'm in: c = compete, f = fun, x = at the menu
      const m = msg.charAt(1);
      if (!'cfx'.includes(m) || msg.length !== 2) return;
      a.m = m; ws.serializeAttachment(a);
      this.send(JSON.stringify({ t: 'mode', id: a.id, m }), a.id);
    }
  }
  async webSocketClose(ws, code) { this.gone(ws); try { ws.close(code === 1005 ? 1000 : code, 'Bye'); } catch (e) {} }
  async webSocketError(ws) { this.gone(ws); }
  gone(ws) {
    let a = null;
    try { a = ws.deserializeAttachment(); } catch (e) {}
    if (!a || !a.id || a.left) return;
    a.left = true;
    try { ws.serializeAttachment(a); } catch (e) {}
    this.rate.delete(a.id);
    this.send(JSON.stringify({ t: 'leave', id: a.id }), a.id);
  }
}

// The worker itself answers nothing: the arcade reaches the room through its Durable Object binding.
export default {
  async fetch() { return new Response('Not found', { status: 404 }); }
};
