import type { ClientMsg, ServerMsg } from '../../shared/protocol.ts';

export type NetStatus = 'connecting' | 'open' | 'closed';

/** 切れても自動でつなぎ直す WebSocket */
export class Net {
  private ws: WebSocket | null = null;
  private retry = 0;
  private hbTimer = 0;
  private stopped = true;
  status: NetStatus = 'closed';
  onMessage: (m: ServerMsg) => void = () => {};
  onOpen: () => void = () => {};
  onStatus: (s: NetStatus, attempt: number) => void = () => {};

  constructor(private url: string) {}

  setUrl(url: string) {
    if (url === this.url) return;
    this.url = url;
    if (!this.stopped) { this.ws?.close(); }
  }

  start() {
    this.stopped = false;
    if (!this.ws) this.connect();
  }

  private connect() {
    this.setStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setStatus('open');
      this.onOpen();
      clearInterval(this.hbTimer);
      this.hbTimer = window.setInterval(() => this.send({ t: 'hb' }), 5000);
    };
    ws.onmessage = (e) => {
      try { this.onMessage(JSON.parse(e.data)); } catch (err) { console.error(err); }
    };
    ws.onclose = () => {
      clearInterval(this.hbTimer);
      if (this.ws === ws) this.ws = null;
      this.scheduleReconnect();
    };
    ws.onerror = () => ws.close();
  }

  private scheduleReconnect() {
    this.setStatus('closed');
    if (this.stopped) return;
    this.retry++;
    const delay = Math.min(4000, 500 * this.retry);
    setTimeout(() => { if (!this.ws && !this.stopped) this.connect(); }, delay);
  }

  private setStatus(s: NetStatus) {
    this.status = s;
    this.onStatus(s, this.retry);
  }

  /** アプリが前面に戻ったときなど、すぐにつなぎ直したい場合 */
  kick() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (!this.ws) { this.retry = 0; this.connect(); }
  }

  send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
}

export function toWsUrl(httpUrl: string): string {
  const u = new URL(httpUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = u.pathname.replace(/\/$/, '') + '/ws';
  return u.toString();
}
