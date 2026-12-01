import './style.css';
import { INPUT_HZ, PLAYER_SPEED, STAR_THRESHOLDS } from '../../shared/constants.ts';
import { moveWithCollision } from '../../shared/map.ts';
import type { FxMsg, Phase, ServerMsg, Snapshot } from '../../shared/protocol.ts';
import { SPAWN_POINTS, STAMPS } from '../../shared/protocol.ts';
import { setupControls } from './controls.ts';
import { Net, toWsUrl } from './net.ts';
import { isNative, setupNative, vibrate } from './native.ts';
import { Floater, PLAYER_COLORS, render } from './render.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- 保存データ ----------
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string | null) {
    try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 無視 */ }
  },
};

const DEFAULT_SERVER = 'https://ponkotsu-server.onrender.com';

function serverHttpUrl(): string {
  const saved = store.get('serverUrl');
  if (saved) return saved;
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env;
  if (!isNative && location.protocol.startsWith('http')) {
    // 開発時（vite）はサーバが別ポート
    return location.port === '5173' ? `${location.protocol}//${location.hostname}:8787` : location.origin;
  }
  return DEFAULT_SERVER;
}

// ---------- 状態 ----------
let me = -1;
let session: { code: string; token: string } | null = JSON.parse(store.get('session') ?? 'null');
let snap: Snapshot | null = null;
let snapAt = 0;
let lastPhase: Phase | null = null;
let wantCreate = false;
let wantJoin = '';
const local = { x: 0, y: 0 };
let lastSent = { x: NaN, y: NaN, t: 0 };
const history: { t: number; pos: Map<number, { x: number; y: number }> }[] = [];
const floaters: Floater[] = [];
const now = () => performance.now() / 1000;

const net = new Net(toWsUrl(serverHttpUrl()));

// ---------- 画面切り替え ----------
type Screen = 'title' | 'lobby' | 'result' | 'game';
let screen: Screen = 'title';
function show(s: Screen) {
  screen = s;
  for (const id of ['title', 'lobby', 'result']) $(`screen-${id}`).classList.toggle('hidden', id !== s);
  controls.setEnabled(s === 'game');
  if (s !== 'game') controls.move.x = controls.move.y = 0;
}

const controls = setupControls({
  onHand: () => net.send({ t: 'hand' }),
  onTool: (down) => net.send({ t: 'tool', down }),
  onPing: () => net.send({ t: 'ping' }),
  onStamp: (id) => net.send({ t: 'stamp', id }),
});

// ---------- タイトル ----------
const nameIn = $<HTMLInputElement>('in-name');
nameIn.value = store.get('name') ?? '';
const serverIn = $<HTMLInputElement>('in-server');
serverIn.value = serverHttpUrl();
const titleMsg = $('title-msg');

function myName() {
  const n = nameIn.value.trim();
  store.set('name', n);
  return n || 'ゲスト';
}

$('btn-create').addEventListener('click', () => {
  wantCreate = true;
  titleMsg.textContent = '';
  if (net.status === 'open') { net.send({ t: 'create', name: myName() }); wantCreate = false; }
  else titleMsg.textContent = 'サーバーに接続中…（初回は1分ほどかかることがあります）';
});

$('btn-join').addEventListener('click', () => {
  const code = $<HTMLInputElement>('in-code').value.trim();
  if (!/^\d{4}$/.test(code)) { titleMsg.textContent = '4桁のコードを入力してください'; return; }
  titleMsg.textContent = '';
  if (net.status === 'open') net.send({ t: 'join', code, name: myName() });
  else { wantJoin = code; titleMsg.textContent = 'サーバーに接続中…（初回は1分ほどかかることがあります）'; }
});

$('btn-save-server').addEventListener('click', () => {
  const v = serverIn.value.trim().replace(/\/$/, '');
  try {
    new URL(v);
    store.set('serverUrl', v || null);
    net.setUrl(toWsUrl(v));
    titleMsg.textContent = '保存しました';
  } catch {
    titleMsg.textContent = 'URLの形式が正しくありません';
  }
});

// ---------- ロビー・結果 ----------
function leave() {
  net.send({ t: 'leave' });
  session = null;
  store.set('session', null);
  snap = null;
  me = -1;
  lastPhase = null;
  show('title');
}
$('btn-leave').addEventListener('click', leave);
$('btn-result-leave').addEventListener('click', leave);
$('btn-start').addEventListener('click', () => net.send({ t: 'start' }));
$('btn-again').addEventListener('click', () => net.send({ t: 'start' }));

function updateLobby(s: Snapshot) {
  $('lobby-code').textContent = session?.code ?? '----';
  const ul = $('lobby-players');
  ul.innerHTML = '';
  for (const p of s.players) {
    const li = document.createElement('li');
    li.textContent = p.name + (p.slot === me ? '（自分）' : '') + (p.connected ? '' : '（切断中）');
    li.style.color = PLAYER_COLORS[p.slot];
    ul.appendChild(li);
  }
  const host = s.hostSlot === me;
  const start = $<HTMLButtonElement>('btn-start');
  start.disabled = !host;
  start.textContent = s.players.length < 2 ? '1人で練習' : '出発！';
  $('lobby-msg').textContent = host
    ? (s.players.length < 2 ? '相手を待っています…（1人で練習もできます）' : '準備OK！')
    : 'ホストの出発を待っています…';
}

function updateResult(s: Snapshot) {
  $('result-title').textContent = s.hull <= 0 ? '船が限界…緊急帰還！' : '目的地に到着！';
  $('result-stars').textContent = '★'.repeat(s.stars) + '☆'.repeat(3 - s.stars);
  $('result-score').textContent = `報酬 ${s.score}`;
  const rows = [
    `<tr><th></th>${s.players.map((p) => `<th style="color:${PLAYER_COLORS[p.slot]}">${escapeHtml(p.name)}</th>`).join('')}</tr>`,
    `<tr><td>修理</td>${s.players.map((p) => `<td>${s.stats[p.slot]?.fixes ?? 0}</td>`).join('')}</tr>`,
    `<tr><td>運んだ部品</td>${s.players.map((p) => `<td>${s.stats[p.slot]?.carries ?? 0}</td>`).join('')}</tr>`,
    `<tr><td>作業</td>${s.players.map((p) => `<td>${s.stats[p.slot]?.works ?? 0}</td>`).join('')}</tr>`,
    `<tr><td colspan="${s.players.length + 1}">修理 ${s.fixed} 件 ／ ダウン ${s.downs} 件 ／ 船体 ${s.hull}%</td></tr>`,
    `<tr><td colspan="${s.players.length + 1}" style="color:#9aa4c7">★の基準：${STAR_THRESHOLDS.join(' / ')}</td></tr>`,
  ];
  $('result-table').innerHTML = rows.join('');
  const host = s.hostSlot === me;
  const again = $<HTMLButtonElement>('btn-again');
  again.disabled = !host;
  again.textContent = host ? 'もう一度' : 'ホストを待っています';
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---------- 通信 ----------
const netStatus = $('net-status');
net.onStatus = (st, attempt) => {
  const inRoom = !!session;
  if (st === 'open' || (!inRoom && !wantCreate && !wantJoin)) {
    netStatus.classList.add('hidden');
    return;
  }
  netStatus.classList.remove('hidden');
  netStatus.textContent = attempt > 3
    ? 'サーバーに再接続中…（サーバーが起動中の場合、1分ほどかかります）'
    : '再接続中…';
};
net.onOpen = () => {
  netStatus.classList.add('hidden');
  if (session) net.send({ t: 'rejoin', code: session.code, token: session.token });
  else if (wantCreate) { wantCreate = false; titleMsg.textContent = ''; net.send({ t: 'create', name: myName() }); }
  else if (wantJoin) { const c = wantJoin; wantJoin = ''; titleMsg.textContent = ''; net.send({ t: 'join', code: c, name: myName() }); }
};
net.onMessage = (m: ServerMsg) => {
  switch (m.t) {
    case 'joined':
      me = m.slot;
      session = { code: m.code, token: m.token };
      store.set('session', JSON.stringify(session));
      [local.x, local.y] = SPAWN_POINTS[me];
      return;
    case 'error':
      if (m.message === 'rejoin-failed') {
        session = null;
        store.set('session', null);
        show('title');
        titleMsg.textContent = '前の部屋は終了していました';
      } else {
        titleMsg.textContent = m.message;
      }
      return;
    case 'teleport':
      local.x = m.x; local.y = m.y;
      return;
    case 'fx':
      onFx(m);
      return;
    case 'state':
      onState(m);
      return;
  }
};

function onState(s: Snapshot) {
  snap = s;
  snapAt = now();
  const pos = new Map<number, { x: number; y: number }>();
  for (const p of s.players) pos.set(p.slot, { x: p.x, y: p.y });
  history.push({ t: snapAt, pos });
  while (history.length > 30) history.shift();

  if (me < 0) return;
  const phase = s.phase;
  if (phase === 'lobby') { if (screen !== 'lobby') show('lobby'); updateLobby(s); }
  else if (phase === 'result') { if (lastPhase !== 'result') { show('result'); vibrate(80); } updateResult(s); }
  else if (screen !== 'game') show('game');
  if (phase === 'countdown' && lastPhase !== 'countdown' && lastPhase !== 'paused') floaters.length = 0;
  lastPhase = phase;
}

function onFx(m: FxMsg) {
  const t = now();
  switch (m.kind) {
    case 'fixed':
      floaters.push({ kind: 'text', x: m.x!, y: m.y!, text: `+${m.value}${m.text ? ' ' + m.text : ''}`, color: '#7ee081', t0: t, dur: 1.4 });
      vibrate(20);
      break;
    case 'down':
      floaters.push({ kind: 'text', x: m.x!, y: m.y!, text: `-${m.value}`, color: '#ff5a5a', t0: t, dur: 1.6 });
      floaters.push({ kind: 'banner', x: 0, y: 0, text: m.text ?? 'ダウン！', color: '#ff7b7b', t0: t, dur: 2.2 });
      vibrate(150);
      break;
    case 'streak':
      floaters.push({ kind: 'banner', x: 0, y: 0, text: `${m.text} +${m.value}`, color: '#ffd36e', t0: t, dur: 2 });
      break;
    case 'meteor':
      floaters.push({ kind: 'banner', x: 0, y: 0, text: `☄ ${m.text}`, color: '#ff9f43', t0: t, dur: 3 });
      vibrate(200);
      break;
    case 'overcharge':
      floaters.push({ kind: 'text', x: m.x!, y: m.y!, text: '過充電！セルが壊れた', color: '#ff5a5a', t0: t, dur: 2 });
      break;
    case 'ping':
      floaters.push({ kind: 'ping', x: m.x!, y: m.y!, text: '', color: PLAYER_COLORS[m.slot ?? 0], t0: t, dur: 2.2 });
      if (m.slot !== me) vibrate(40);
      break;
    case 'stamp':
      for (let i = floaters.length - 1; i >= 0; i--) if (floaters[i].kind === 'stamp' && floaters[i].slot === m.slot) floaters.splice(i, 1);
      floaters.push({ kind: 'stamp', x: 0, y: 0, slot: m.slot, text: STAMPS[m.value ?? 0] ?? '', color: '#fff', t0: t, dur: 2.5 });
      if (m.slot !== me) vibrate(40);
      break;
    case 'newFault':
      break;
  }
}

/** 相手の位置は 0.1 秒遅らせて補間し、カクつきを抑える */
function interpolated(slot: number, t: number) {
  const target = t - 0.1;
  for (let i = history.length - 1; i > 0; i--) {
    const a = history[i - 1], b = history[i];
    if (a.t <= target && target <= b.t) {
      const pa = a.pos.get(slot), pb = b.pos.get(slot);
      if (!pa || !pb) return pb ?? pa;
      const k = (target - a.t) / (b.t - a.t || 1);
      return { x: pa.x + (pb.x - pa.x) * k, y: pa.y + (pb.y - pa.y) * k };
    }
  }
  return history[history.length - 1]?.pos.get(slot);
}

// ---------- 描画ループ ----------
const canvas = $<HTMLCanvasElement>('game');
const ctx = canvas.getContext('2d', { alpha: false })!;
let dpr = 1;
function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

let prev = now();
function frame() {
  const t = now();
  const dt = Math.min(0.05, t - prev);
  prev = t;

  if (snap && me >= 0) {
    if (snap.phase === 'play') {
      const debris = snap.debris.map((d) => d.zone);
      const sp = PLAYER_SPEED * dt;
      [local.x, local.y] = moveWithCollision(local.x, local.y, controls.move.x * sp, controls.move.y * sp, debris);
    }
    const moved = local.x !== lastSent.x || local.y !== lastSent.y;
    if ((moved && t - lastSent.t >= 1 / INPUT_HZ) || t - lastSent.t > 0.5) {
      net.send({ t: 'pos', x: Math.round(local.x * 1000) / 1000, y: Math.round(local.y * 1000) / 1000 });
      lastSent = { x: local.x, y: local.y, t };
    }
  }

  for (let i = floaters.length - 1; i >= 0; i--) if (t - floaters[i].t0 > floaters[i].dur) floaters.splice(i, 1);

  if (snap && me >= 0 && screen !== 'title') {
    const pos = new Map<number, { x: number; y: number }>();
    for (const p of snap.players) {
      if (p.slot === me) pos.set(me, { ...local });
      else { const q = interpolated(p.slot, t); if (q) pos.set(p.slot, q); }
    }
    render(ctx, canvas.width, canvas.height, dpr, { snap, me, pos, age: t - snapAt, floaters, now: t });
  } else {
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  requestAnimationFrame(frame);
}

// ---------- 起動 ----------
show('title');
net.start();
requestAnimationFrame(frame);
setupNative({
  onBack: () => { /* 誤操作で終了しないよう、戻るボタンは無視する */ },
  onResume: () => net.kick(),
});
// ダブルタップやジェスチャーによる拡大を念のため止める
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());
