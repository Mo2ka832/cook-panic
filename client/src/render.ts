import { FAULT_INFO, ItemKind, WORK_TIME } from '../../shared/constants.ts';
import {
  CORRIDORS, MAP_H, MAP_W, ROOMS, SPOTS, STATIONS, StationKind, isWall, locationName,
} from '../../shared/map.ts';
import type { FaultSnap, Snapshot } from '../../shared/protocol.ts';

export const PLAYER_COLORS = ['#ffb347', '#4fd1ff'];

export interface Floater { kind: 'text' | 'ping' | 'stamp' | 'banner'; x: number; y: number; text: string; color: string; t0: number; dur: number; slot?: number }

export interface View {
  snap: Snapshot;
  me: number;
  pos: Map<number, { x: number; y: number }>; // 表示用の各プレイヤー位置（自分は予測、相手は補間）
  age: number; // 最新スナップショットからの経過秒（タイマーを滑らかに減らす）
  floaters: Floater[];
  now: number; // 秒
}

const ENGINE = STATIONS.find((s) => s.kind === 'engine')!;

const STATION_STYLE: Record<StationKind, { color: string; label: string }> = {
  shelf_wire: { color: '#7b4f22', label: '配線棚' },
  shelf_metal: { color: '#5b6170', label: '金属棚' },
  shelf_cell: { color: '#3f5a3a', label: 'セル棚' },
  welder: { color: '#8c3b2a', label: '溶接台' },
  charger: { color: '#2f5f7a', label: '充電器' },
  table: { color: '#4a4f6a', label: '台' },
  engine: { color: '#5a3c6e', label: 'エンジン' },
  lever: { color: '#6e5a2a', label: 'レバー' },
};

let mapCache: { T: number; canvas: HTMLCanvasElement } | null = null;
let miniCache: HTMLCanvasElement | null = null;
const stars = Array.from({ length: 140 }, () => [Math.random(), Math.random(), Math.random()]);

function getMap(T: number): HTMLCanvasElement {
  if (mapCache && mapCache.T === T) return mapCache.canvas;
  const c = document.createElement('canvas');
  c.width = Math.ceil(MAP_W * T);
  c.height = Math.ceil(MAP_H * T);
  const g = c.getContext('2d')!;
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      if (isWall(x, y)) {
        // 床に接している壁だけ描く（船の外は宇宙）
        const touches = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
          .some(([dx, dy]) => !isWall(x + dx, y + dy));
        if (!touches) continue;
        g.fillStyle = '#2b3150';
        g.fillRect(x * T, y * T, T + 0.5, T + 0.5);
        g.fillStyle = '#3a4268';
        g.fillRect(x * T, y * T, T + 0.5, T * 0.18);
      } else {
        const corridor = CORRIDORS.some((c) => x >= c.rect.x && x < c.rect.x + c.rect.w && y >= c.rect.y && y < c.rect.y + c.rect.h);
        g.fillStyle = corridor ? '#1d2440' : (x + y) % 2 ? '#262e4d' : '#232a47';
        g.fillRect(x * T, y * T, T + 0.5, T + 0.5);
      }
    }
  }
  g.fillStyle = '#ffffff22';
  g.font = `bold ${T * 0.9}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const r of ROOMS) g.fillText(r.name, (r.rect.x + r.rect.w / 2) * T, (r.rect.y + r.rect.h / 2) * T);
  mapCache = { T, canvas: c };
  return c;
}

const MINI = 4; // ミニマップの 1 タイルの px（CSS px）
function getMini(): HTMLCanvasElement {
  if (miniCache) return miniCache;
  const c = document.createElement('canvas');
  c.width = MAP_W * MINI;
  c.height = MAP_H * MINI;
  const g = c.getContext('2d')!;
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    if (!isWall(x, y)) { g.fillStyle = '#3a4570'; g.fillRect(x * MINI, y * MINI, MINI, MINI); }
  }
  miniCache = c;
  return c;
}

export function drawItem(g: CanvasRenderingContext2D, k: ItemKind, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.lineWidth = Math.max(1.5, s * 0.08);
  switch (k) {
    case 'wire':
      g.strokeStyle = '#ff9f43';
      g.lineWidth = s * 0.14;
      g.beginPath();
      for (let i = 0; i < 3; i++) g.arc(-s * 0.2 + i * s * 0.2, 0, s * 0.14, Math.PI, i % 2 ? 0 : Math.PI * 2, i % 2 === 1);
      g.stroke();
      g.fillStyle = '#ffd36e';
      g.fillRect(-s * 0.42, -s * 0.06, s * 0.1, s * 0.12);
      g.fillRect(s * 0.32, -s * 0.06, s * 0.1, s * 0.12);
      break;
    case 'metal':
      g.fillStyle = '#b8c0cc';
      g.strokeStyle = '#6c7584';
      g.fillRect(-s * 0.35, -s * 0.25, s * 0.7, s * 0.5);
      g.strokeRect(-s * 0.35, -s * 0.25, s * 0.7, s * 0.5);
      break;
    case 'panel':
      g.fillStyle = '#6fa8dc';
      g.strokeStyle = '#2b5c8a';
      g.fillRect(-s * 0.36, -s * 0.28, s * 0.72, s * 0.56);
      g.strokeRect(-s * 0.36, -s * 0.28, s * 0.72, s * 0.56);
      g.fillStyle = '#2b5c8a';
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        g.beginPath(); g.arc(dx * s * 0.25, dy * s * 0.17, s * 0.05, 0, Math.PI * 2); g.fill();
      }
      break;
    default: {
      const fill = k === 'cell_full' ? '#5dff8a' : k === 'cell_dead' ? '#ff5a5a' : '#59607a';
      g.fillStyle = '#d6dae6';
      g.fillRect(-s * 0.08, -s * 0.38, s * 0.16, s * 0.08);
      g.strokeStyle = '#d6dae6';
      g.strokeRect(-s * 0.2, -s * 0.3, s * 0.4, s * 0.6);
      g.fillStyle = fill;
      const lvl = k === 'cell_empty' ? 0.2 : 1;
      g.fillRect(-s * 0.15, s * 0.25 - s * 0.5 * lvl, s * 0.3, s * 0.5 * lvl);
      if (k === 'cell_dead') {
        g.fillStyle = '#fff';
        g.font = `bold ${s * 0.4}px system-ui`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('×', 0, 0);
      }
    }
  }
  g.restore();
}

function urgencyColor(ratio: number): string {
  if (ratio > 0.5) return '#7ee081';
  if (ratio > 0.25) return '#ffb347';
  return '#ff5a5a';
}

export function faultPos(f: FaultSnap): [number, number] {
  if (f.type === 'engine') return [ENGINE.tx + 0.5, ENGINE.ty + 0.5];
  const s = SPOTS[f.spot];
  return [s.tx + 0.5, s.ty + 0.5];
}

/** 手に持っている部品が役立つ場所 */
function usefulFor(k: ItemKind | undefined, f: FaultSnap): boolean {
  if (!k) return false;
  if (f.type === 'wire') return k === 'wire';
  if (f.type === 'crack') return k === 'panel';
  if (f.type === 'power') return k === 'cell_full';
  return (k === 'panel' && !!f.needPanel) || (k === 'cell_full' && !!f.needCell);
}

export function render(g: CanvasRenderingContext2D, W: number, H: number, dpr: number, v: View) {
  const s = v.snap;
  const T = Math.round(Math.min(H / 10.5, W / 17));
  const meP = v.pos.get(v.me) ?? { x: MAP_W / 2, y: MAP_H / 2 };
  // 常に自分を中心に映す（端の設備が操作ボタンの下に隠れないように）
  const camX = meP.x;
  const camY = meP.y + 0.6;
  const ox = W / 2 - camX * T, oy = H / 2 - camY * T;
  const sx = (x: number) => ox + x * T, sy = (y: number) => oy + y * T;
  const t = v.now;
  const live = s.phase === 'play';
  const ageDt = live ? v.age : 0;
  const myHeldId = s.players.find((p) => p.slot === v.me)?.held ?? -1;
  const myHeld = s.items.find((i) => i.id === myHeldId)?.k;

  // 背景
  g.fillStyle = '#05070f';
  g.fillRect(0, 0, W, H);
  for (const [x, y, b] of stars) {
    g.fillStyle = `rgba(255,255,255,${0.2 + b * 0.6})`;
    const px = ((x * W * 1.3 - camX * T * 0.15) % W + W) % W;
    const py = ((y * H * 1.3 - camY * T * 0.15) % H + H) % H;
    g.fillRect(px, py, 1.5 * dpr, 1.5 * dpr);
  }
  g.drawImage(getMap(T), Math.round(ox), Math.round(oy));

  g.textAlign = 'center';
  g.textBaseline = 'middle';

  // 隕石の予告
  if (s.warning) {
    const r = CORRIDORS[s.warning.zone].debris;
    g.fillStyle = `rgba(255,60,60,${0.25 + 0.25 * Math.sin(t * 16)})`;
    g.fillRect(sx(r.x - 0.5), sy(r.y - 0.5), (r.w + 1) * T, (r.h + 1) * T);
  }

  // 瓦礫
  for (const d of s.debris) {
    const r = CORRIDORS[d.zone].debris;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      g.fillStyle = '#6b4f3a';
      g.beginPath();
      g.arc(sx(x + 0.5), sy(y + 0.5), T * 0.46, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#8a6a4f';
      g.beginPath();
      g.arc(sx(x + 0.35), sy(y + 0.35), T * 0.2, 0, Math.PI * 2);
      g.fill();
    }
    const cx = sx(r.x + r.w / 2), cy = sy(r.y + r.h / 2);
    label(g, `瓦礫 ${Math.ceil(d.left - ageDt)}s`, cx, cy - T * 0.2, T * 0.32, '#fff');
    if (d.p > 0) bar(g, cx - T * 0.6, cy + T * 0.2, T * 1.2, T * 0.14, d.p, '#ffd36e');
  }

  // 設備
  const engineFault = s.faults.find((f) => f.type === 'engine');
  for (const st of STATIONS) {
    const x = sx(st.tx), y = sy(st.ty);
    const style = STATION_STYLE[st.kind];
    const state = s.stations[st.id];
    const item = s.items.find((i) => i.id === state?.item);
    let glow = false;
    if (myHeld === 'metal' && st.kind === 'welder' && !item) glow = true;
    if (myHeld === 'cell_empty' && st.kind === 'charger' && !item) glow = true;
    if (st.kind === 'lever' && engineFault && !engineFault.needCell && !engineFault.needPanel) glow = true;
    if (glow) {
      g.fillStyle = `rgba(255,255,140,${0.35 + 0.25 * Math.sin(t * 8)})`;
      g.fillRect(x - T * 0.12, y - T * 0.12, T * 1.24, T * 1.24);
    }
    g.fillStyle = style.color;
    roundRect(g, x + T * 0.04, y + T * 0.04, T * 0.92, T * 0.92, T * 0.14);
    g.fill();
    g.fillStyle = '#ffffff18';
    roundRect(g, x + T * 0.1, y + T * 0.1, T * 0.8, T * 0.35, T * 0.1);
    g.fill();

    if (st.kind.startsWith('shelf_')) {
      const k: ItemKind = st.kind === 'shelf_wire' ? 'wire' : st.kind === 'shelf_metal' ? 'metal' : 'cell_empty';
      drawItem(g, k, x + T / 2, y + T * 0.45, T * 0.7);
    } else if (st.kind === 'lever') {
      const pulled = engineFault?.levers?.length;
      g.strokeStyle = '#ddd';
      g.lineWidth = T * 0.1;
      g.beginPath();
      g.moveTo(x + T / 2, y + T * 0.75);
      g.lineTo(x + T / 2 + (pulled ? T * 0.25 : -T * 0.25), y + T * 0.25);
      g.stroke();
      g.fillStyle = '#ff5a5a';
      g.beginPath();
      g.arc(x + T / 2 + (pulled ? T * 0.25 : -T * 0.25), y + T * 0.25, T * 0.12, 0, Math.PI * 2);
      g.fill();
    } else if (st.kind === 'engine') {
      g.save();
      g.translate(x + T / 2, y + T / 2);
      g.rotate(engineFault ? 0 : t * 3);
      g.strokeStyle = engineFault ? '#ff7b7b' : '#c9a3ff';
      g.lineWidth = T * 0.08;
      for (let i = 0; i < 6; i++) {
        g.rotate(Math.PI / 3);
        g.beginPath(); g.moveTo(0, 0); g.lineTo(0, T * 0.32); g.stroke();
      }
      g.restore();
    }
    if (item) drawItem(g, item.k, x + T / 2, y + T * 0.45, T * 0.72);
    label(g, style.label, x + T / 2, y + T * 1.12, T * 0.24, '#cfd6f5');
    if (state && st.kind === 'welder' && item?.k === 'metal' && state.p > 0) {
      bar(g, x, y - T * 0.2, T, T * 0.14, state.p, '#ffd36e');
    }
    if (state && st.kind === 'charger' && item) {
      if (item.k === 'cell_empty') {
        const p = Math.min(1, state.p + (live ? ageDt / WORK_TIME.charge : 0));
        const rest = Math.max(0, Math.ceil(WORK_TIME.charge * (1 - p)));
        label(g, `充電中 ${rest}秒`, x + T / 2, y + T * 1.45, T * 0.26, '#5dff8a', true);
        bar(g, x - T * 0.2, y + T * 1.65, T * 1.4, T * 0.16, p, '#5dff8a');
      } else if (item.k === 'cell_full') {
        // 充電完了後は、過充電までの残り時間を減っていくバーと秒数で見せる
        const rest = Math.max(0, WORK_TIME.overcharge - (state.over + ageDt));
        const ratio = rest / WORK_TIME.overcharge;
        const col = ratio > 0.5 ? '#5dff8a' : ratio > 0.25 ? '#ffb347' : '#ff5a5a';
        const blink = ratio <= 0.25 && Math.sin(t * 14) > 0;
        label(g, `完了！取り出して あと${Math.ceil(rest)}秒`, x + T / 2, y + T * 1.45, T * 0.26, blink ? '#fff' : col, true);
        bar(g, x - T * 0.2, y + T * 1.65, T * 1.4, T * 0.16, ratio, col);
      } else if (item.k === 'cell_dead') {
        label(g, '壊れた…棚に捨てよう', x + T / 2, y + T * 1.45, T * 0.24, '#ff5a5a', true);
      }
    }
  }

  // 故障
  for (const f of s.faults) {
    const [fx, fy] = faultPos(f);
    const x = sx(fx), y = sy(fy);
    const left = Math.max(0, f.left - ageDt);
    const ratio = left / f.max;
    const col = urgencyColor(ratio);
    const useful = usefulFor(myHeld, f);
    const pulse = ratio < 0.25 ? 1 + 0.12 * Math.sin(t * 14) : 1;
    const r = T * 0.48 * pulse;
    if (useful) {
      g.fillStyle = `rgba(255,255,140,${0.3 + 0.25 * Math.sin(t * 8)})`;
      g.beginPath(); g.arc(x, y, r * 1.55, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = '#0b1020dd';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = col;
    g.lineWidth = T * 0.1;
    g.beginPath(); g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio); g.stroke();
    label(g, FAULT_INFO[f.type].icon, x, y + T * 0.02, T * 0.5, '#fff');
    if (f.p > 0 && f.type !== 'engine') bar(g, x - T * 0.5, y + r + T * 0.08, T, T * 0.13, f.p, '#7ee081');
    if (f.type !== 'engine') {
      // 必要な部品の吹き出し
      const bx = x + r + T * 0.3, byy = y - r * 0.6;
      g.fillStyle = '#ffffffdd';
      g.beginPath(); g.arc(bx, byy, T * 0.3, 0, Math.PI * 2); g.fill();
      drawItem(g, NEED[f.type], bx, byy, T * 0.42);
    }
    if (f.type === 'engine') {
      // 必要な部品の表示
      const by = y - r - T * 0.45;
      g.fillStyle = '#0b1020dd';
      roundRect(g, x - T * 0.85, by - T * 0.3, T * 1.7, T * 0.6, T * 0.15);
      g.fill();
      drawItem(g, 'panel', x - T * 0.42, by, T * 0.5);
      drawItem(g, 'cell_full', x + T * 0.42, by, T * 0.5);
      if (!f.needPanel) label(g, '✔', x - T * 0.42, by, T * 0.4, '#7ee081');
      if (!f.needCell) label(g, '✔', x + T * 0.42, by, T * 0.4, '#7ee081');
      if (!f.needPanel && !f.needCell) {
        label(g, '2人でレバー同時長押し！', x - T * 3.5, y + T * 1.2, T * 0.3, '#ffd36e');
        bar(g, x - T * 0.5, y + r + T * 0.08, T, T * 0.13, f.p, '#7ee081');
      }
    }
  }

  // 床の部品
  for (const it of s.items) {
    if (it.h >= 0 || it.s >= 0) continue;
    g.fillStyle = '#0006';
    g.beginPath(); g.ellipse(sx(it.x), sy(it.y) + T * 0.2, T * 0.25, T * 0.08, 0, 0, Math.PI * 2); g.fill();
    drawItem(g, it.k, sx(it.x), sy(it.y), T * 0.6);
  }

  // プレイヤー
  for (const p of s.players) {
    const pos = v.pos.get(p.slot);
    if (!pos) continue;
    const x = sx(pos.x), y = sy(pos.y);
    const col = PLAYER_COLORS[p.slot] ?? '#fff';
    g.globalAlpha = p.connected ? 1 : 0.35;
    g.fillStyle = '#0007';
    g.beginPath(); g.ellipse(x, y + T * 0.3, T * 0.32, T * 0.1, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = col;
    g.beginPath(); g.arc(x, y, T * 0.35, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#cfefff';
    roundRect(g, x - T * 0.22, y - T * 0.16, T * 0.44, T * 0.2, T * 0.08);
    g.fill();
    if (p.slot === v.me) {
      g.strokeStyle = '#fff';
      g.lineWidth = T * 0.05;
      g.beginPath(); g.arc(x, y, T * 0.4, 0, Math.PI * 2); g.stroke();
    }
    label(g, p.name, x, y - T * 0.62, T * 0.26, col);
    const held = s.items.find((i) => i.id === p.held);
    if (held) drawItem(g, held.k, x, y - T * 0.95, T * 0.6);
    if (p.work >= 0) {
      g.strokeStyle = '#ffd36e';
      g.lineWidth = T * 0.09;
      g.beginPath(); g.arc(x, y, T * 0.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.work); g.stroke();
    }
    if (!p.connected) label(g, '通信待ち…', x, y + T * 0.65, T * 0.24, '#fff');
    g.globalAlpha = 1;
  }

  // ワールド上の演出
  for (const f of v.floaters) {
    const k = (t - f.t0) / f.dur;
    if (k < 0 || k > 1) continue;
    if (f.kind === 'text') {
      g.globalAlpha = 1 - k;
      label(g, f.text, sx(f.x), sy(f.y) - T * (0.6 + k * 1.2), T * 0.42, f.color, true);
      g.globalAlpha = 1;
    } else if (f.kind === 'ping') {
      for (let i = 0; i < 2; i++) {
        const kk = (k * 2 + i * 0.5) % 1;
        g.strokeStyle = f.color;
        g.globalAlpha = 1 - kk;
        g.lineWidth = T * 0.1;
        g.beginPath(); g.arc(sx(f.x), sy(f.y), T * (0.4 + kk * 1.6), 0, Math.PI * 2); g.stroke();
      }
      g.globalAlpha = 1;
      label(g, '!', sx(f.x), sy(f.y) - T * 1.4, T * 0.7, f.color, true);
    } else if (f.kind === 'stamp' && f.slot !== undefined) {
      const pos = v.pos.get(f.slot);
      if (!pos) continue;
      const x = sx(pos.x), y = sy(pos.y) - T * 1.55;
      g.font = `bold ${T * 0.36}px system-ui, sans-serif`;
      const w = g.measureText(f.text).width + T * 0.5;
      g.fillStyle = '#fff';
      roundRect(g, x - w / 2, y - T * 0.32, w, T * 0.64, T * 0.2);
      g.fill();
      label(g, f.text, x, y, T * 0.36, '#111');
    }
  }

  // ---------- 画面に固定の表示 ----------
  const u = dpr; // CSS px → canvas px
  const pad = 10 * u;

  // 画面外の故障と相手を示す矢印
  const edgeTargets: { x: number; y: number; color: string; icon: string }[] = [];
  for (const f of s.faults) {
    const [fx, fy] = faultPos(f);
    const left = Math.max(0, f.left - ageDt);
    edgeTargets.push({ x: sx(fx), y: sy(fy), color: urgencyColor(left / f.max), icon: FAULT_INFO[f.type].icon });
  }
  for (const p of s.players) {
    if (p.slot === v.me) continue;
    const pos = v.pos.get(p.slot);
    if (pos) edgeTargets.push({ x: sx(pos.x), y: sy(pos.y), color: PLAYER_COLORS[p.slot], icon: '●' });
  }
  const top = 118 * u; // 左上の表示とミニマップを避ける
  for (const e of edgeTargets) {
    const m = 26 * u;
    if (e.x > m && e.x < W - m && e.y > top && e.y < H - m) continue;
    const ang = Math.atan2(e.y - H / 2, e.x - W / 2);
    const ex = Math.max(m, Math.min(W - m, e.x));
    const ey = Math.max(top, Math.min(H - m, e.y));
    g.save();
    g.translate(ex, ey);
    g.fillStyle = e.color;
    g.beginPath(); g.arc(0, 0, 15 * u, 0, Math.PI * 2); g.fill();
    g.rotate(ang);
    g.beginPath(); g.moveTo(22 * u, 0); g.lineTo(13 * u, -7 * u); g.lineTo(13 * u, 7 * u); g.fill();
    g.restore();
    label(g, e.icon, ex, ey + u, 15 * u, '#111');
  }

  // 左上：時間・スコア・船体
  const tl = Math.max(0, s.timeLeft - ageDt);
  g.fillStyle = '#0b1020cc';
  roundRect(g, pad, pad, 128 * u, 66 * u, 10 * u);
  g.fill();
  g.textAlign = 'left';
  label(g, `⏱ ${Math.floor(tl / 60)}:${String(Math.floor(tl % 60)).padStart(2, '0')}`, pad + 10 * u, pad + 15 * u, 17 * u, tl < 30 ? '#ff7b7b' : '#fff', false, 'left');
  label(g, `💰 ${s.score}`, pad + 10 * u, pad + 36 * u, 17 * u, '#ffd36e', false, 'left');
  label(g, '船体', pad + 10 * u, pad + 54 * u, 11 * u, '#9aa4c7', false, 'left');
  bar(g, pad + 40 * u, pad + 49 * u, 78 * u, 9 * u, s.hull / 100, s.hull > 40 ? '#7ee081' : '#ff5a5a');
  g.textAlign = 'center';

  // 右上：ミニマップ
  const mini = getMini();
  const mw = MAP_W * MINI * u, mh = MAP_H * MINI * u;
  const mx = W - mw - pad, my = pad;
  g.fillStyle = '#0b1020cc';
  g.fillRect(mx - 4 * u, my - 4 * u, mw + 8 * u, mh + 8 * u);
  g.drawImage(mini, mx, my, mw, mh);
  for (const d of s.debris) {
    const r = CORRIDORS[d.zone].debris;
    g.fillStyle = '#c08a5a';
    g.fillRect(mx + r.x * MINI * u, my + r.y * MINI * u, r.w * MINI * u, r.h * MINI * u);
  }
  for (const f of s.faults) {
    const [fx, fy] = faultPos(f);
    g.fillStyle = urgencyColor(Math.max(0, f.left - ageDt) / f.max);
    g.beginPath(); g.arc(mx + fx * MINI * u, my + fy * MINI * u, 3 * u, 0, Math.PI * 2); g.fill();
  }
  for (const p of s.players) {
    const pos = v.pos.get(p.slot);
    if (!pos) continue;
    g.fillStyle = PLAYER_COLORS[p.slot];
    g.beginPath(); g.arc(mx + pos.x * MINI * u, my + pos.y * MINI * u, 3.5 * u, 0, Math.PI * 2); g.fill();
  }

  // 上中央：故障リスト（残り時間が少ない順）
  const list = [...s.faults].sort((a, b) => a.left - b.left).slice(0, 5);
  const cw = 104 * u, ch = 44 * u, gap = 6 * u;
  const availL = pad + 138 * u, availR = mx - 10 * u;
  const n = Math.max(1, Math.min(list.length, Math.floor((availR - availL + gap) / (cw + gap))));
  let cx0 = (availL + availR) / 2 - (n * cw + (n - 1) * gap) / 2;
  for (const f of list.slice(0, n)) {
    const left = Math.max(0, f.left - ageDt);
    const ratio = left / f.max;
    const col = urgencyColor(ratio);
    g.fillStyle = ratio < 0.25 && Math.sin(t * 12) > 0 ? '#5a1d24ee' : '#0b1020dd';
    roundRect(g, cx0, pad, cw, ch, 8 * u);
    g.fill();
    label(g, FAULT_INFO[f.type].icon, cx0 + 15 * u, pad + 17 * u, 17 * u, '#fff');
    const [fx, fy] = faultPos(f);
    label(g, f.type === 'engine' ? '機関室' : locationName(Math.floor(fx), Math.floor(fy)), cx0 + 52 * u, pad + 17 * u, 12 * u, '#cfd6f5');
    const need = f.type === 'engine' ? (f.needPanel ? 'panel' : f.needCell ? 'cell_full' : null) : NEED[f.type];
    if (need) drawItem(g, need, cx0 + cw - 15 * u, pad + 16 * u, 20 * u);
    else label(g, 'レバー', cx0 + cw - 18 * u, pad + 17 * u, 10 * u, '#ffd36e');
    bar(g, cx0 + 6 * u, pad + 32 * u, cw - 12 * u, 6 * u, ratio, col);
    cx0 += cw + gap;
  }

  // 画面下中央：いま何をすればいいかのヒント
  if (live) {
    const hint = hintFor(myHeld, s.faults);
    if (hint) {
      g.font = `bold ${13 * u}px system-ui, sans-serif`;
      const w = g.measureText(hint).width + 24 * u;
      const hy = H - 22 * u;
      g.fillStyle = '#000b';
      roundRect(g, W / 2 - w / 2, hy - 13 * u, w, 26 * u, 13 * u);
      g.fill();
      label(g, hint, W / 2, hy, 13 * u, '#ffe9a8');
    }
  }

  // 中央のバナー
  let banner = '';
  const bannerColor = '#fff';
  if (s.phase === 'countdown') banner = String(Math.max(1, Math.ceil(s.countdown)));
  if (s.phase === 'paused') banner = '相手の再接続を待っています…';
  if (banner) {
    g.fillStyle = '#0009';
    g.fillRect(0, H / 2 - 40 * u, W, 80 * u);
    label(g, banner, W / 2, H / 2, (s.phase === 'countdown' ? 52 : 22) * u, bannerColor, true);
  }
  let by = 80 * u; // 自分のキャラに重ならないよう上部に出す
  for (const f of v.floaters) {
    if (f.kind !== 'banner') continue;
    const k = (t - f.t0) / f.dur;
    if (k < 0 || k > 1) continue;
    g.globalAlpha = k > 0.8 ? (1 - k) * 5 : 1;
    g.font = `bold ${16 * u}px system-ui, sans-serif`;
    const w = g.measureText(f.text).width + 26 * u;
    g.fillStyle = '#000c';
    roundRect(g, W / 2 - w / 2, by - 15 * u, w, 30 * u, 10 * u);
    g.fill();
    label(g, f.text, W / 2, by, 16 * u, f.color);
    g.globalAlpha = 1;
    by += 34 * u;
  }
}

const NEED: Record<'wire' | 'crack' | 'power', ItemKind> = { wire: 'wire', crack: 'panel', power: 'cell_full' };

function hintFor(held: ItemKind | undefined, faults: FaultSnap[]): string {
  const engine = faults.find((f) => f.type === 'engine');
  switch (held) {
    case 'wire': return '⚡の場所で［工具］を長押し';
    case 'metal': return '溶接台に置いて［工具］長押し → 補強パネル';
    case 'panel': return engine?.needPanel ? '💥の場所で［工具］長押し／⚙️エンジンに［手］で入れる' : '💥の場所で［工具］を長押し';
    case 'cell_empty': return '充電器に［手］で置く（5秒で充電）';
    case 'cell_full': return engine?.needCell ? '🔋の場所かエンジンに［手］で差し込む' : '🔋の場所で［手］で差し込む';
    case 'cell_dead': return '壊れたセル：棚に［手］で戻すと捨てられる';
  }
  if (engine && !engine.needPanel && !engine.needCell) return '⚙️ 2人で別々のレバーに立ち、同時に［工具］長押し！';
  if (faults.length) return '棚で部品を取ろう：⚡配線／💥金属板→溶接／🔋空セル→充電';
  return '';
}

function label(
  g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string,
  outline = false, align: CanvasTextAlign = 'center',
) {
  g.font = `bold ${size}px system-ui, "Noto Sans JP", sans-serif`;
  g.textAlign = align;
  if (outline) {
    g.strokeStyle = '#000';
    g.lineWidth = size * 0.18;
    g.strokeText(text, x, y);
  }
  g.fillStyle = color;
  g.fillText(text, x, y);
  g.textAlign = 'center';
}

function bar(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, p: number, color: string) {
  g.fillStyle = '#000a';
  roundRect(g, x, y, w, h, h / 2);
  g.fill();
  g.fillStyle = color;
  roundRect(g, x, y, Math.max(h, w * Math.max(0, Math.min(1, p))), h, h / 2);
  g.fill();
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}
