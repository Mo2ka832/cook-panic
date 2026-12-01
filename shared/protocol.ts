import type { ItemKind } from './constants.ts';
import type { FaultType } from './map.ts';

export type Phase = 'lobby' | 'countdown' | 'play' | 'paused' | 'result';

export interface PlayerSnap {
  slot: number;
  name: string;
  connected: boolean;
  x: number;
  y: number;
  held: number; // item id or -1
  tool: boolean;
  work: number; // 0..1 現在の作業の進捗（表示用）、作業していなければ -1
}

export interface ItemSnap { id: number; k: ItemKind; x: number; y: number; h: number; s: number }

export interface StationSnap { id: number; item: number; p: number; over: number }

export interface FaultSnap {
  id: number;
  type: FaultType;
  spot: number; // engine の場合は -1
  left: number; // 残り秒
  max: number;
  p: number; // 作業進捗 0..1
  needPanel?: boolean;
  needCell?: boolean;
  levers?: number[]; // レバーを握っている slot
}

export interface DebrisSnap { zone: number; left: number; p: number }

export interface PlayerStats { fixes: number; carries: number; works: number }

export interface Snapshot {
  t: 'state';
  phase: Phase;
  timeLeft: number;
  countdown: number;
  score: number;
  hull: number;
  streak: number;
  downs: number;
  fixed: number;
  players: PlayerSnap[];
  items: ItemSnap[];
  stations: StationSnap[];
  faults: FaultSnap[];
  debris: DebrisSnap[];
  warning: { zone: number; left: number } | null;
  stats: PlayerStats[];
  stars: number;
  hostSlot: number;
}

export type FxKind = 'fixed' | 'down' | 'streak' | 'meteor' | 'ping' | 'stamp' | 'overcharge' | 'newFault';

export interface FxMsg { t: 'fx'; kind: FxKind; x?: number; y?: number; slot?: number; text?: string; value?: number }

export type ClientMsg =
  | { t: 'create'; name: string }
  | { t: 'join'; code: string; name: string }
  | { t: 'rejoin'; code: string; token: string }
  | { t: 'leave' }
  | { t: 'pos'; x: number; y: number }
  | { t: 'hand' }
  | { t: 'tool'; down: boolean }
  | { t: 'ping' }
  | { t: 'stamp'; id: number }
  | { t: 'start' }
  | { t: 'toLobby' }
  | { t: 'hb' };

export type ServerMsg =
  | { t: 'joined'; code: string; slot: number; token: string }
  | { t: 'error'; message: string }
  | { t: 'teleport'; x: number; y: number }
  | Snapshot
  | FxMsg;

export const STAMPS = ['来て！', '任せた！', '無理！', 'ナイス！'];

export const SPAWN_POINTS: [number, number][] = [
  [5.5, 12.5],
  [17.5, 12.5],
];
