// 船内マップ。座標の単位は「タイル」。タイル (tx,ty) の中心は (tx+0.5, ty+0.5)。

export const MAP_W = 23;
export const MAP_H = 17;

export interface Rect { x: number; y: number; w: number; h: number }

// 移動距離を短くするため、部屋を小さく・通路を短くしている
export const ROOMS: { name: string; rect: Rect }[] = [
  { name: 'ブリッジ', rect: { x: 1, y: 1, w: 9, h: 6 } },
  { name: '機関室', rect: { x: 13, y: 1, w: 9, h: 6 } },
  { name: '倉庫', rect: { x: 1, y: 10, w: 9, h: 6 } },
  { name: '工作室', rect: { x: 13, y: 10, w: 9, h: 6 } },
];

export const CORRIDORS: { name: string; rect: Rect; debris: Rect }[] = [
  { name: '上通路', rect: { x: 10, y: 3, w: 3, h: 2 }, debris: { x: 11, y: 3, w: 1, h: 2 } },
  { name: '下通路', rect: { x: 10, y: 12, w: 3, h: 2 }, debris: { x: 11, y: 12, w: 1, h: 2 } },
  { name: '左通路', rect: { x: 4, y: 7, w: 2, h: 3 }, debris: { x: 4, y: 8, w: 2, h: 1 } },
  { name: '右通路', rect: { x: 16, y: 7, w: 2, h: 3 }, debris: { x: 16, y: 8, w: 2, h: 1 } },
];

export type StationKind =
  | 'shelf_wire' | 'shelf_metal' | 'shelf_cell'
  | 'welder' | 'charger' | 'table' | 'engine' | 'lever';

export interface StationDef { id: number; kind: StationKind; tx: number; ty: number }

const stationList: Omit<StationDef, 'id'>[] = [
  // 倉庫
  { kind: 'shelf_metal', tx: 2, ty: 15 },
  { kind: 'shelf_wire', tx: 4, ty: 15 },
  { kind: 'shelf_cell', tx: 6, ty: 15 },
  { kind: 'table', tx: 9, ty: 15 },
  // 工作室
  { kind: 'charger', tx: 16, ty: 15 },
  { kind: 'welder', tx: 19, ty: 15 },
  { kind: 'table', tx: 13, ty: 15 },
  { kind: 'table', tx: 21, ty: 11 },
  // 機関室
  { kind: 'engine', tx: 21, ty: 3 },
  { kind: 'lever', tx: 15, ty: 1 },
  { kind: 'lever', tx: 15, ty: 6 },
  { kind: 'table', tx: 21, ty: 6 },
  // ブリッジ（故障が多いので配線棚を置く）
  { kind: 'shelf_wire', tx: 1, ty: 1 },
  { kind: 'table', tx: 1, ty: 6 },
];

export const STATIONS: StationDef[] = stationList.map((s, i) => ({ ...s, id: i }));

export type FaultType = 'wire' | 'crack' | 'power' | 'engine';

/** 故障が起きる場所（壁タイル）。engine は機関の station 上で起きる。 */
export interface SpotDef { id: number; type: Exclude<FaultType, 'engine'>; tx: number; ty: number }

const spotList: Omit<SpotDef, 'id'>[] = [
  // ブリッジ
  { type: 'wire', tx: 4, ty: 0 }, { type: 'crack', tx: 7, ty: 0 }, { type: 'power', tx: 0, ty: 3 },
  { type: 'wire', tx: 2, ty: 7 }, { type: 'power', tx: 8, ty: 7 },
  // 機関室
  { type: 'crack', tx: 18, ty: 0 }, { type: 'wire', tx: 22, ty: 5 }, { type: 'power', tx: 12, ty: 6 },
  { type: 'crack', tx: 20, ty: 7 },
  // 倉庫
  { type: 'crack', tx: 0, ty: 13 }, { type: 'wire', tx: 0, ty: 11 }, { type: 'power', tx: 10, ty: 10 },
  // 工作室
  { type: 'crack', tx: 22, ty: 13 }, { type: 'power', tx: 18, ty: 16 }, { type: 'wire', tx: 12, ty: 10 },
  // 通路
  { type: 'crack', tx: 11, ty: 2 }, { type: 'wire', tx: 11, ty: 14 }, { type: 'crack', tx: 3, ty: 8 },
];

export const SPOTS: SpotDef[] = spotList.map((s, i) => ({ ...s, id: i }));

/** 0 = 床, 1 = 壁 */
export const TILES: Uint8Array = (() => {
  const t = new Uint8Array(MAP_W * MAP_H).fill(1);
  const carve = (r: Rect) => {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) t[y * MAP_W + x] = 0;
  };
  ROOMS.forEach((r) => carve(r.rect));
  CORRIDORS.forEach((c) => carve(c.rect));
  return t;
})();

export function isWall(tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return true;
  return TILES[ty * MAP_W + tx] === 1;
}

const stationAt = new Map<number, StationDef>();
STATIONS.forEach((s) => stationAt.set(s.ty * MAP_W + s.tx, s));

export function stationAtTile(tx: number, ty: number): StationDef | undefined {
  return stationAt.get(ty * MAP_W + tx);
}

export function inRect(r: Rect, tx: number, ty: number): boolean {
  return tx >= r.x && ty >= r.y && tx < r.x + r.w && ty < r.y + r.h;
}

/** 壁・設備・瓦礫（activeDebris に含まれる通路番号）を固体とみなす */
export function isSolid(tx: number, ty: number, activeDebris: readonly number[]): boolean {
  if (isWall(tx, ty)) return true;
  if (stationAt.has(ty * MAP_W + tx)) return true;
  for (const z of activeDebris) if (inRect(CORRIDORS[z].debris, tx, ty)) return true;
  return false;
}

export function locationName(tx: number, ty: number): string {
  // 壁タイルの場合は隣接する床から判定する
  const cand = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dy] of cand) {
    const x = tx + dx, y = ty + dy;
    for (const r of ROOMS) if (inRect(r.rect, x, y)) return r.name;
    for (const c of CORRIDORS) if (inRect(c.rect, x, y)) return c.name;
  }
  return '船内';
}

export const PLAYER_RADIUS = 0.35;

function circleHitsSolid(x: number, y: number, debris: readonly number[]): boolean {
  const r = PLAYER_RADIUS;
  const x0 = Math.floor(x - r), x1 = Math.floor(x + r);
  const y0 = Math.floor(y - r), y1 = Math.floor(y + r);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (!isSolid(tx, ty, debris)) continue;
      const cx = Math.max(tx, Math.min(x, tx + 1));
      const cy = Math.max(ty, Math.min(y, ty + 1));
      if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
    }
  }
  return false;
}

/** 壁ずり移動。めり込んだ状態からは抜け出せるようにしている。 */
export function moveWithCollision(
  x: number, y: number, dx: number, dy: number, debris: readonly number[],
): [number, number] {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 0.1));
  const sx = dx / steps, sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const stuck = circleHitsSolid(x, y, debris);
    if (stuck || !circleHitsSolid(x + sx, y, debris)) x += sx;
    if (stuck || !circleHitsSolid(x, y + sy, debris)) y += sy;
  }
  return [x, y];
}
