// WAYT 대전 방 서버 (Cloudflare Workers + Durable Objects).
// 서버는 게임을 모른다: 두 사람의 WebSocket 메시지를 그대로 서로에게 넘겨 줄 뿐이다 (중계).
//   POST /api/rooms            → { code }  새 방 (초대 코드) 만들기
//   GET  /api/rooms/:code/ws   → WebSocket 입장. 먼저 들어온 사람이 slot 0 (P1), 다음이 slot 1 (P2)
// 서버가 보내는 메시지: welcome{slot, peer} / peer-join / peer-leave / error{reason}
// 정적 파일(게임 자체)은 따로 서빙한다 (개발: tools/serve.py). 클라이언트가 다른 출처라 CORS 를 연다.

import { DurableObject } from 'cloudflare:workers';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외
const CODE_LEN = 6;
const ROOM_TTL_MS = 30 * 60 * 1000; // 아무도 없는 방은 30분 뒤 정리
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...CORS } });
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LEN));
  let s = '';
  for (const b of bytes) s += CODE_CHARS[b % CODE_CHARS.length];
  return s;
}

// 방(Durable Object)은 처음 만들어질 때 위치가 정해진다. 방장이 있는 대륙 근처에 두어 지연을 줄인다
const LOCATION_HINTS = { AS: 'apac', OC: 'oc', EU: 'weur', NA: 'wnam', SA: 'sam', AF: 'afr' };

const normalizeCode =(c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      for (let i = 0; i < 5; i++) { // 코드가 겹치면 다시 뽑는다
        const code = randomCode();
        const hint = LOCATION_HINTS[request.cf && request.cf.continent];
        const room = env.ROOMS.get(env.ROOMS.idFromName(code), hint ? { locationHint: hint } : undefined);
        const res = await room.fetch('https://room/init', { method: 'POST' });
        if (res.ok) return json({ code });
      }
      return json({ error: 'busy' }, 503);
    }

    const m = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/ws$/);
    if (m) {
      if (request.headers.get('Upgrade') !== 'websocket') return json({ error: 'expected websocket' }, 426);
      const code = normalizeCode(m[1]);
      if (code.length !== CODE_LEN) return json({ error: 'bad code' }, 400);
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    }

    if (env.ASSETS && !url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request); // 정적 파일을 같이 배포할 때
    return json({ error: 'not found' }, 404);
  },
};

export class Room extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/init') {
      if (await this.ctx.storage.get('created')) return new Response('taken', { status: 409 });
      await this.ctx.storage.put('created', Date.now());
      await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
      return new Response('ok');
    }

    // WebSocket 입장. 실패 사유는 연결을 받은 뒤 error 메시지로 알려 준다 (브라우저는 HTTP 오류 내용을 못 읽음)
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const created = await this.ctx.storage.get('created');
    const taken = new Set(this.ctx.getWebSockets().map((ws) => ws.deserializeAttachment()?.slot));
    const slot = !taken.has(0) ? 0 : !taken.has(1) ? 1 : -1;

    if (!created || slot < 0) {
      server.accept();
      server.send(JSON.stringify({ t: 'error', reason: !created ? 'notFound' : 'full' }));
      server.close(4000, !created ? 'notFound' : 'full');
      return new Response(null, { status: 101, webSocket: client });
    }

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ slot });
    const peer = this.other(server);
    server.send(JSON.stringify({ t: 'welcome', slot, peer: !!peer }));
    if (peer) peer.send(JSON.stringify({ t: 'peer-join' }));
    return new Response(null, { status: 101, webSocket: client });
  }

  other(ws) {
    return this.ctx.getWebSockets().find((s) => s !== ws) || null;
  }

  async webSocketMessage(ws, message) {
    const peer = this.other(ws);
    if (peer) peer.send(message); // 그대로 중계
  }

  async webSocketClose(ws) {
    const peer = this.other(ws);
    if (peer) peer.send(JSON.stringify({ t: 'peer-leave' }));
    try { ws.close(1000, 'bye'); } catch (e) { /* 이미 닫힘 */ }
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
  }

  async webSocketError(ws) { await this.webSocketClose(ws); }

  async alarm() {
    if (this.ctx.getWebSockets().length) { await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS); return; }
    await this.ctx.storage.deleteAll(); // 빈 방 정리 → 코드 재사용 가능
  }
}
