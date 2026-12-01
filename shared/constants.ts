import type { FaultType } from './map.ts';

export const TICK_HZ = 20;
export const SNAPSHOT_HZ = 15;
export const INPUT_HZ = 20;

export const STAGE_SECONDS = 180;
export const COUNTDOWN_SECONDS = 3;
export const PLAYER_SPEED = 5.0; // タイル/秒
export const REACH = 1.45; // 操作できる距離（タイル）
export const MAX_PLAYERS = 2;

export const FAULT_INFO: Record<FaultType, { name: string; duration: number; reward: number; icon: string }> = {
  wire: { name: '配線ショート', duration: 55, reward: 20, icon: '⚡' },
  crack: { name: '船体の亀裂', duration: 65, reward: 40, icon: '💥' },
  power: { name: '電力低下', duration: 65, reward: 40, icon: '🔋' },
  engine: { name: 'エンジン停止', duration: 90, reward: 100, icon: '⚙️' },
};

export const WORK_TIME = {
  wire: 2.0, // 配線を持って長押し
  crack: 1.5, // 補強パネルを持って長押し
  weld: 3.0, // 溶接台で金属板 → 補強パネル
  debris: 3.0, // 瓦礫の撤去
  engineSync: 1.0, // 2人同時にレバー
  charge: 5.0, // 充電（待つだけ）
  overcharge: 12.0, // 充電完了からこの秒数で過充電
};

export const DOWN_PENALTY = 30;
export const DOWN_HULL_DAMAGE = 20;
export const STREAK_BONUS = 50;
export const STREAK_EVERY = 5;
export const SPEED_BONUS_RATIO = 0.5; // 残り耐久がこの割合以上で ×1.5
export const MAX_ACTIVE_FAULTS = 3; // 後半は +1
export const METEOR_TIMES = [75, 140]; // 経過秒
export const METEOR_WARNING = 3;
export const DEBRIS_SECONDS = 30;
/** 故障の出現間隔（秒）：序盤 → 終盤 */
export const SPAWN_INTERVAL = [17, 12] as const;
export const FIRST_ENGINE_AT = 60;
export const ENGINE_INTERVAL = 70;
export const STAR_THRESHOLDS = [200, 400, 600];

export type ItemKind = 'wire' | 'metal' | 'panel' | 'cell_empty' | 'cell_full' | 'cell_dead';

export const ITEM_NAMES: Record<ItemKind, string> = {
  wire: '配線',
  metal: '金属板',
  panel: '補強パネル',
  cell_empty: '空のセル',
  cell_full: 'エネルギーセル',
  cell_dead: '壊れたセル',
};
