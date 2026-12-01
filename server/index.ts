// 中継サーバ：ルームコードで2人をつなぎ、ゲームを進める。
// 同じポートで、ビルド済みの画面（dist/）も配信する（ブラウザでの確認用）。

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { Game } from './game.ts';
import { MAX_PLAYERS, SNAPSHOT_HZ, TICK_HZ } from '../shared/constants.ts';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';

const PORT = Number(process.env.PORT ?? 8787);
const STATIC_DIR = join(process.cwd(), 'dist');
const ROOM_IDLE_MS = 10 * 60 * 1000;

interface Seat { ws: WebSocket | null; token: string; name: string }

class Room {
  seats: (Seat | null)[] = new Array(MAX_PLAYERS).fill(null);
  game: Game;
  lastActive = Date.now();
  private timers: NodeJS.Timeout[] = [];

  constructor(public code: string) {
    this.game = new Game((fx) => this.broadcast(fx));
    let last = performance.now();
    this.timers.push(setInterval(() => {
      const now = performance.now();
      this.game.tick(Math.min(0.1, (now - last) / 1000));
      last = now;
    }, 1000 / TICK_HZ));
    this.timers.push(setInterval(() => this.broadcast(this.game.snapshot()), 1000 / SNAPSHOT_HZ));
  }

  broadcast(msg: ServerMsg) {
    const data = JSON.stringify(msg);
    for (const s of this.seats) if (s?.ws?.readyState === WebSocket.OPEN) s.ws.send(data);
  }

  anyConnected() {
    return this.seats.some((s) => s?.ws);
  }

  dispose() {
    this.timers.forEach(clearInterval);
  }
}

const rooms = new Map<string, Room>();

function newCode(): string {
  for (;;) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
}

// ---------- 静的ファイル ----------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end(`ok rooms=${rooms.size}`);
    return;
  }
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path.endsWith('/')) path += 'index.html';
  const file = join(STATIC_DIR, path);
  try {
    if (!file.startsWith(STATIC_DIR) || !(await stat(file)).isFile()) throw new Error();
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
});

// ---------- WebSocket ----------

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  let room: Room | null = null;
  let slot = -1;
  let alive = true;
  ws.on('pong', () => (alive = true));
  const hb = setInterval(() => {
    if (!alive) { ws.terminate(); return; }
    alive = false;
    ws.ping();
  }, 10_000);

  const send = (m: ServerMsg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));

  const seat = (r: Room, s: number, name: string) => {
    const token = randomBytes(12).toString('hex');
    r.seats[s] = { ws, token, name };
    r.game.addPlayer(s, name);
    room = r; slot = s;
    send({ t: 'joined', code: r.code, slot: s, token });
  };

  ws.on('message', (raw) => {
    let msg: ClientMsg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (room) room.lastActive = Date.now();

    switch (msg.t) {
      case 'create': {
        if (room) return;
        const r = new Room(newCode());
        rooms.set(r.code, r);
        seat(r, 0, cleanName(msg.name));
        console.log(`room ${r.code} created (${rooms.size} rooms)`);
        return;
      }
      case 'join': {
        if (room) return;
        const r = rooms.get(String(msg.code).trim());
        if (!r) return send({ t: 'error', message: 'その部屋は見つかりません' });
        const free = r.seats.findIndex((s) => !s);
        if (free < 0) return send({ t: 'error', message: '部屋が満員です' });
        if (r.game.phase !== 'lobby' && r.game.phase !== 'result') {
          return send({ t: 'error', message: 'ゲーム中のため入れません' });
        }
        seat(r, free, cleanName(msg.name));
        return;
      }
      case 'rejoin': {
        const r = rooms.get(String(msg.code));
        const s = r?.seats.findIndex((x) => x?.token === msg.token) ?? -1;
        if (!r || s < 0) return send({ t: 'error', message: 'rejoin-failed' });
        const st = r.seats[s]!;
        if (st.ws && st.ws !== ws) st.ws.close();
        st.ws = ws;
        room = r; slot = s;
        r.game.setConnected(s, true);
        send({ t: 'joined', code: r.code, slot: s, token: st.token });
        const p = r.game.players[s];
        if (p) send({ t: 'teleport', x: p.x, y: p.y });
        return;
      }
      case 'hb':
        return;
    }

    if (!room) return;
    const g = room.game;
    switch (msg.t) {
      case 'leave':
        room.seats[slot] = null;
        g.removePlayer(slot);
        room = null; slot = -1;
        return;
      case 'pos': g.setPos(slot, Number(msg.x), Number(msg.y)); return;
      case 'hand': g.hand(slot); return;
      case 'tool': g.setTool(slot, !!msg.down); return;
      case 'start':
        if (slot === g.snapshot().hostSlot) {
          g.start();
          g.players.forEach((p) => p && room!.seats[p.slot]?.ws?.send(JSON.stringify({ t: 'teleport', x: p.x, y: p.y })));
        }
        return;
      case 'toLobby': g.toLobby(); return;
      case 'ping': {
        const p = g.players[slot];
        if (p) room.broadcast({ t: 'fx', kind: 'ping', x: p.x, y: p.y, slot });
        return;
      }
      case 'stamp': room.broadcast({ t: 'fx', kind: 'stamp', slot, value: Number(msg.id) }); return;
    }
  });

  ws.on('close', () => {
    clearInterval(hb);
    if (room && slot >= 0 && room.seats[slot]?.ws === ws) {
      room.seats[slot]!.ws = null;
      room.game.setConnected(slot, false);
    }
  });
});

function cleanName(n: unknown): string {
  return String(n ?? '').trim().slice(0, 10) || 'ゲスト';
}

// 放置された部屋の掃除
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) {
    if (!r.anyConnected() && now - r.lastActive > ROOM_IDLE_MS) {
      r.dispose();
      rooms.delete(code);
      console.log(`room ${code} removed`);
    }
  }
}, 60_000);

server.listen(PORT, () => console.log(`server listening on :${PORT}`));
