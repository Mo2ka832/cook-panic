// ゲームのシミュレーション本体（サーバ権威）。
// プレイヤーの位置だけは各端末が決めて送ってくる（自分の操作をずれなく動かすため）。
// 故障・部品・設備・タイマー・スコアはすべてここで管理する。

import {
  COUNTDOWN_SECONDS, DEBRIS_SECONDS, ENGINE_INTERVAL, FIRST_ENGINE_AT, SPAWN_INTERVAL, DOWN_HULL_DAMAGE, DOWN_PENALTY, FAULT_INFO, ItemKind,
  MAX_ACTIVE_FAULTS, MAX_PLAYERS, METEOR_TIMES, METEOR_WARNING, REACH, SPEED_BONUS_RATIO,
  STAGE_SECONDS, STAR_THRESHOLDS, STREAK_BONUS, STREAK_EVERY, WORK_TIME,
} from '../shared/constants.ts';
import { CORRIDORS, FaultType, SPOTS, STATIONS, StationDef } from '../shared/map.ts';
import {
  FxMsg, Phase, PlayerStats, SPAWN_POINTS, Snapshot,
} from '../shared/protocol.ts';

interface Player {
  slot: number;
  name: string;
  connected: boolean;
  x: number;
  y: number;
  held: number;
  tool: boolean;
  work: number;
  lever: number; // 握っているレバーの station id
}

interface Item { id: number; k: ItemKind; x: number; y: number; holder: number; station: number }
interface StationState { item: number; p: number; over: number }
interface Fault {
  id: number; type: FaultType; spot: number; left: number; max: number; p: number;
  needPanel: boolean; needCell: boolean; levers: number[];
}

const MAX_ITEMS = 30;
const ENGINE = STATIONS.find((s) => s.kind === 'engine')!;
const center = (s: { tx: number; ty: number }) => [s.tx + 0.5, s.ty + 0.5] as const;
const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

export class Game {
  phase: Phase = 'lobby';
  players: (Player | null)[] = new Array(MAX_PLAYERS).fill(null);
  private items = new Map<number, Item>();
  private stations: StationState[] = STATIONS.map(() => ({ item: -1, p: 0, over: 0 }));
  private faults = new Map<number, Fault>();
  private debris = new Map<number, { left: number; p: number }>();
  private warning: { zone: number; left: number } | null = null;
  private meteorIdx = 0;
  private nextId = 1;
  private elapsed = 0;
  private timeLeft = STAGE_SECONDS;
  private countdown = 0;
  private resumePhase: Phase = 'play';
  private score = 0;
  private hull = 100;
  private streak = 0;
  private downs = 0;
  private fixed = 0;
  private stats: PlayerStats[] = [];
  private nextSpawn = 0;
  private nextEngine = 0;
  private stars = 0;

  constructor(
    private emit: (fx: FxMsg) => void,
    private rng: () => number = Math.random,
  ) {}

  // ---------- プレイヤー管理 ----------

  addPlayer(slot: number, name: string) {
    const [x, y] = SPAWN_POINTS[slot];
    this.players[slot] = { slot, name, connected: true, x, y, held: -1, tool: false, work: -1, lever: -1 };
  }

  removePlayer(slot: number) {
    const p = this.players[slot];
    if (!p) return;
    this.dropHeld(p);
    this.players[slot] = null;
    this.checkPause();
  }

  setConnected(slot: number, connected: boolean) {
    const p = this.players[slot];
    if (!p) return;
    p.connected = connected;
    p.tool = false;
    this.checkPause();
  }

  private connectedCount() {
    return this.players.filter((p) => p?.connected).length;
  }

  private checkPause() {
    const allPresent = this.players.every((p) => !p || p.connected);
    if ((this.phase === 'play' || this.phase === 'countdown') && !allPresent) {
      this.phase = 'paused';
    } else if (this.phase === 'paused' && allPresent && this.connectedCount() > 0) {
      // 戻ってきたら3秒数えてから再開
      this.phase = 'countdown';
      this.countdown = COUNTDOWN_SECONDS;
    }
  }

  // ---------- 進行 ----------

  start() {
    if (this.phase !== 'lobby' && this.phase !== 'result') return;
    this.items.clear();
    this.stations = STATIONS.map(() => ({ item: -1, p: 0, over: 0 }));
    this.faults.clear();
    this.debris.clear();
    this.warning = null;
    this.meteorIdx = 0;
    this.elapsed = 0;
    this.timeLeft = STAGE_SECONDS;
    this.score = 0;
    this.hull = 100;
    this.streak = 0;
    this.downs = 0;
    this.fixed = 0;
    this.stars = 0;
    this.stats = this.players.map(() => ({ fixes: 0, carries: 0, works: 0 }));
    this.nextSpawn = 1.5;
    this.nextEngine = FIRST_ENGINE_AT;
    this.players.forEach((p, i) => {
      if (!p) return;
      [p.x, p.y] = SPAWN_POINTS[i];
      p.held = -1;
      p.tool = false;
      p.work = -1;
    });
    this.phase = 'countdown';
    this.countdown = COUNTDOWN_SECONDS;
  }

  toLobby() {
    if (this.phase === 'result') this.phase = 'lobby';
  }

  tick(dt: number) {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) this.phase = 'play';
      return;
    }
    if (this.phase !== 'play') return;

    this.elapsed += dt;
    this.timeLeft = Math.max(0, this.timeLeft - dt);

    this.updateFaults(dt);
    this.updateChargers(dt);
    this.updateSpawns();
    this.updateMeteors(dt);
    this.updateWork(dt);

    if (this.hull <= 0 || this.timeLeft <= 0) this.finish();
  }

  private finish() {
    this.phase = 'result';
    this.stars = STAR_THRESHOLDS.filter((t) => this.score >= t).length;
    if (this.hull <= 0) this.stars = Math.min(this.stars, 1);
    this.players.forEach((p) => p && ((p.tool = false), (p.work = -1)));
  }

  private updateFaults(dt: number) {
    for (const f of [...this.faults.values()]) {
      f.left -= dt;
      if (f.left <= 0) this.downFault(f);
    }
  }

  private updateChargers(dt: number) {
    STATIONS.forEach((s, i) => {
      if (s.kind !== 'charger') return;
      const st = this.stations[i];
      const it = this.items.get(st.item);
      if (!it) return;
      if (it.k === 'cell_empty') {
        st.p += dt / WORK_TIME.charge;
        if (st.p >= 1) { it.k = 'cell_full'; st.p = 1; st.over = 0; }
      } else if (it.k === 'cell_full') {
        st.over += dt;
        if (st.over >= WORK_TIME.overcharge) {
          it.k = 'cell_dead';
          const [x, y] = center(s);
          this.emit({ t: 'fx', kind: 'overcharge', x, y });
        }
      }
    });
  }

  private updateSpawns() {
    if (this.elapsed >= this.nextSpawn) {
      const active = [...this.faults.values()].filter((f) => f.type !== 'engine').length;
      const cap = MAX_ACTIVE_FAULTS + (this.elapsed > STAGE_SECONDS / 2 ? 1 : 0);
      if (active < cap) {
        const r = this.rng();
        const type: FaultType = r < 0.38 ? 'wire' : r < 0.74 ? 'crack' : 'power';
        this.spawnFault(type);
      }
      const ramp = Math.min(1, this.elapsed / STAGE_SECONDS);
      const [a, b] = SPAWN_INTERVAL;
      this.nextSpawn = this.elapsed + a + (b - a) * ramp + (this.rng() * 4 - 2);
    }
    if (this.elapsed >= this.nextEngine) {
      const hasEngine = [...this.faults.values()].some((f) => f.type === 'engine');
      if (!hasEngine) this.spawnFault('engine');
      this.nextEngine = this.elapsed + ENGINE_INTERVAL;
    }
  }

  private spawnFault(type: FaultType): boolean {
    let spot = -1;
    if (type !== 'engine') {
      const used = new Set([...this.faults.values()].map((f) => f.spot));
      const free = SPOTS.filter((s) => s.type === type && !used.has(s.id));
      if (free.length === 0) return false;
      spot = free[Math.floor(this.rng() * free.length)].id;
    }
    const info = FAULT_INFO[type];
    const f: Fault = {
      id: this.nextId++, type, spot, left: info.duration, max: info.duration, p: 0,
      needPanel: type === 'engine', needCell: type === 'engine', levers: [],
    };
    this.faults.set(f.id, f);
    const [x, y] = this.faultPos(f);
    this.emit({ t: 'fx', kind: 'newFault', x, y, text: info.name });
    return true;
  }

  private updateMeteors(dt: number) {
    const t = METEOR_TIMES[this.meteorIdx];
    if (!this.warning && t !== undefined && this.elapsed >= t - METEOR_WARNING) {
      const zones = CORRIDORS.map((_, i) => i).filter((i) => !this.debris.has(i));
      const zone = zones[Math.floor(this.rng() * zones.length)];
      this.warning = { zone, left: METEOR_WARNING };
      this.meteorIdx++;
      this.emit({ t: 'fx', kind: 'meteor', text: `隕石接近！ ${CORRIDORS[zone].name}に注意`, value: zone });
    }
    if (this.warning) {
      this.warning.left -= dt;
      if (this.warning.left <= 0) {
        this.debris.set(this.warning.zone, { left: DEBRIS_SECONDS, p: 0 });
        this.warning = null;
        this.spawnFault('crack');
        this.spawnFault('crack');
      }
    }
    for (const [zone, d] of [...this.debris]) {
      d.left -= dt;
      if (d.left <= 0) this.debris.delete(zone);
    }
  }

  // ---------- 操作 ----------

  setPos(slot: number, x: number, y: number) {
    const p = this.players[slot];
    if (!p || !Number.isFinite(x) || !Number.isFinite(y)) return;
    p.x = x;
    p.y = y;
    const held = this.items.get(p.held);
    if (held) { held.x = x; held.y = y; }
  }

  setTool(slot: number, down: boolean) {
    const p = this.players[slot];
    if (p) p.tool = down && this.phase === 'play';
  }

  hand(slot: number) {
    const p = this.players[slot];
    if (!p || this.phase !== 'play') return;
    const actions: { d: number; run: () => void }[] = [];
    const held = this.items.get(p.held);

    if (held) {
      for (const f of this.faults.values()) {
        const [fx, fy] = this.faultPos(f);
        const d = dist(p.x, p.y, fx, fy);
        if (d > REACH) continue;
        // 故障への操作は台に置くより優先する
        const fd = d - 0.6;
        if (f.type === 'power' && held.k === 'cell_full') {
          actions.push({ d: fd, run: () => { this.consume(p); this.fixFault(f, [p.slot]); } });
        }
        if (f.type === 'engine' && held.k === 'panel' && f.needPanel) {
          actions.push({ d: fd, run: () => { this.consume(p); f.needPanel = false; } });
        }
        if (f.type === 'engine' && held.k === 'cell_full' && f.needCell) {
          actions.push({ d: fd, run: () => { this.consume(p); f.needCell = false; } });
        }
      }
      for (const s of STATIONS) {
        const [sx, sy] = center(s);
        const d = dist(p.x, p.y, sx, sy);
        if (d > REACH) continue;
        const st = this.stations[s.id];
        if (s.kind.startsWith('shelf_')) {
          actions.push({ d: d + 0.2, run: () => this.consume(p) }); // 棚に戻す＝捨てる
        } else if (st.item < 0 && this.accepts(s, held.k)) {
          actions.push({
            d,
            run: () => {
              p.held = -1;
              held.holder = -1;
              held.station = s.id;
              [held.x, held.y] = center(s);
              st.item = held.id;
              st.p = 0;
              st.over = 0;
            },
          });
        }
      }
      // どこにも置けなければ床に置く
      actions.push({ d: REACH + 1, run: () => this.dropHeld(p) });
    } else {
      for (const it of this.items.values()) {
        if (it.holder >= 0 || it.station >= 0) continue;
        const d = dist(p.x, p.y, it.x, it.y);
        if (d <= REACH) actions.push({ d: d - 0.1, run: () => this.pickUp(p, it) });
      }
      for (const s of STATIONS) {
        const [sx, sy] = center(s);
        const d = dist(p.x, p.y, sx, sy);
        if (d > REACH) continue;
        const st = this.stations[s.id];
        const it = this.items.get(st.item);
        if (it) {
          actions.push({
            d,
            run: () => {
              st.item = -1; st.p = 0; st.over = 0;
              it.station = -1;
              this.pickUp(p, it);
            },
          });
        } else if (s.kind.startsWith('shelf_') && this.items.size < MAX_ITEMS) {
          const kind: ItemKind = s.kind === 'shelf_wire' ? 'wire' : s.kind === 'shelf_metal' ? 'metal' : 'cell_empty';
          actions.push({
            d,
            run: () => {
              const it2: Item = { id: this.nextId++, k: kind, x: p.x, y: p.y, holder: -1, station: -1 };
              this.items.set(it2.id, it2);
              this.pickUp(p, it2);
            },
          });
        }
      }
    }

    actions.sort((a, b) => a.d - b.d);
    actions[0]?.run();
  }

  private accepts(s: StationDef, k: ItemKind): boolean {
    if (s.kind === 'table') return true;
    if (s.kind === 'welder') return k === 'metal';
    if (s.kind === 'charger') return k === 'cell_empty';
    return false;
  }

  private pickUp(p: Player, it: Item) {
    it.holder = p.slot;
    it.x = p.x;
    it.y = p.y;
    p.held = it.id;
    this.stats[p.slot] && this.stats[p.slot].carries++;
  }

  private consume(p: Player) {
    this.items.delete(p.held);
    p.held = -1;
  }

  private dropHeld(p: Player) {
    const it = this.items.get(p.held);
    if (it) { it.holder = -1; it.x = p.x; it.y = p.y; }
    p.held = -1;
  }

  // ---------- 長押し作業 ----------

  private updateWork(dt: number) {
    const leverSlots = new Map<number, number>(); // slot -> lever station id
    for (const p of this.players) {
      if (!p) continue;
      p.work = -1;
      p.lever = -1;
      if (!p.tool || !p.connected) continue;
      const held = this.items.get(p.held);

      // 1) 配線・亀裂の修理
      if (held && (held.k === 'wire' || held.k === 'panel')) {
        const type: FaultType = held.k === 'wire' ? 'wire' : 'crack';
        const f = this.nearestFault(p, type);
        if (f) {
          f.p += dt / (type === 'wire' ? WORK_TIME.wire : WORK_TIME.crack);
          p.work = Math.min(1, f.p);
          if (f.p >= 1) { this.consume(p); this.fixFault(f, [p.slot]); this.bumpWorks(p); }
          continue;
        }
      }
      if (!held) {
        // 2) 溶接
        const welder = this.nearestStation(p, (s) => s.kind === 'welder' && this.items.get(this.stations[s.id].item)?.k === 'metal');
        if (welder) {
          const st = this.stations[welder.id];
          st.p += dt / WORK_TIME.weld;
          p.work = Math.min(1, st.p);
          if (st.p >= 1) { this.items.get(st.item)!.k = 'panel'; st.p = 0; this.bumpWorks(p); }
          continue;
        }
        // 3) 瓦礫の撤去
        const zone = this.nearestDebris(p);
        if (zone >= 0) {
          const d = this.debris.get(zone)!;
          d.p += dt / WORK_TIME.debris;
          p.work = Math.min(1, d.p);
          if (d.p >= 1) { this.debris.delete(zone); this.bumpWorks(p); }
          continue;
        }
      }
      // 4) レバー（手に何を持っていてもよい）
      const lever = this.nearestStation(p, (s) => s.kind === 'lever');
      if (lever) { p.lever = lever.id; leverSlots.set(p.slot, lever.id); }
    }

    for (const f of this.faults.values()) {
      if (f.type !== 'engine') continue;
      f.levers = [];
      if (f.needPanel || f.needCell) continue;
      const distinct = new Set(leverSlots.values());
      f.levers = [...leverSlots.keys()];
      const required = Math.min(2, this.connectedCount());
      if (distinct.size >= required && f.levers.length >= required) {
        f.p += dt / WORK_TIME.engineSync;
      } else {
        f.p = Math.max(0, f.p - dt * 0.5);
      }
      for (const slot of f.levers) this.players[slot]!.work = Math.min(1, f.p);
      if (f.p >= 1) {
        const slots = [...f.levers];
        this.fixFault(f, slots);
        slots.forEach((s) => this.bumpWorks(this.players[s]!));
      }
    }
  }

  private bumpWorks(p: Player) {
    if (this.stats[p.slot]) this.stats[p.slot].works++;
  }

  private nearestFault(p: Player, type: FaultType): Fault | undefined {
    let best: Fault | undefined, bd = REACH;
    for (const f of this.faults.values()) {
      if (f.type !== type) continue;
      const [fx, fy] = this.faultPos(f);
      const d = dist(p.x, p.y, fx, fy);
      if (d <= bd) { bd = d; best = f; }
    }
    return best;
  }

  private nearestStation(p: Player, pred: (s: StationDef) => boolean): StationDef | undefined {
    let best: StationDef | undefined, bd = REACH;
    for (const s of STATIONS) {
      if (!pred(s)) continue;
      const [sx, sy] = center(s);
      const d = dist(p.x, p.y, sx, sy);
      if (d <= bd) { bd = d; best = s; }
    }
    return best;
  }

  private nearestDebris(p: Player): number {
    for (const zone of this.debris.keys()) {
      const r = CORRIDORS[zone].debris;
      const cx = Math.max(r.x, Math.min(p.x, r.x + r.w));
      const cy = Math.max(r.y, Math.min(p.y, r.y + r.h));
      if (dist(p.x, p.y, cx, cy) <= REACH - 0.4) return zone;
    }
    return -1;
  }

  // ---------- 故障の結果 ----------

  faultPos(f: { type: FaultType; spot: number }): readonly [number, number] {
    if (f.type === 'engine') return center(ENGINE);
    return center(SPOTS[f.spot]);
  }

  private fixFault(f: Fault, slots: number[]) {
    this.faults.delete(f.id);
    const info = FAULT_INFO[f.type];
    const bonus = f.left / f.max >= SPEED_BONUS_RATIO;
    const reward = Math.round(info.reward * (bonus ? 1.5 : 1));
    this.score += reward;
    this.fixed++;
    this.streak++;
    for (const s of slots) if (this.stats[s]) this.stats[s].fixes++;
    const [x, y] = this.faultPos(f);
    this.emit({ t: 'fx', kind: 'fixed', x, y, value: reward, text: bonus ? 'はやい！' : undefined });
    if (this.streak % STREAK_EVERY === 0) {
      this.score += STREAK_BONUS;
      this.emit({ t: 'fx', kind: 'streak', value: STREAK_BONUS, text: `${this.streak}連続修理！` });
    }
  }

  private downFault(f: Fault) {
    this.faults.delete(f.id);
    this.score = Math.max(0, this.score - DOWN_PENALTY);
    this.hull = Math.max(0, this.hull - DOWN_HULL_DAMAGE);
    this.streak = 0;
    this.downs++;
    const [x, y] = this.faultPos(f);
    this.emit({ t: 'fx', kind: 'down', x, y, value: DOWN_PENALTY, text: `${FAULT_INFO[f.type].name} ダウン！` });
  }

  // ---------- スナップショット ----------

  snapshot(): Snapshot {
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return {
      t: 'state',
      phase: this.phase,
      timeLeft: r2(this.timeLeft),
      countdown: r2(this.countdown),
      score: this.score,
      hull: this.hull,
      streak: this.streak,
      downs: this.downs,
      fixed: this.fixed,
      players: this.players.filter((p): p is Player => !!p).map((p) => ({
        slot: p.slot, name: p.name, connected: p.connected, x: r2(p.x), y: r2(p.y),
        held: p.held, tool: p.tool, work: r2(p.work),
      })),
      items: [...this.items.values()].map((i) => ({ id: i.id, k: i.k, x: r2(i.x), y: r2(i.y), h: i.holder, s: i.station })),
      stations: this.stations.map((s, id) => ({ id, item: s.item, p: r2(s.p), over: r2(s.over) })),
      faults: [...this.faults.values()].map((f) => ({
        id: f.id, type: f.type, spot: f.spot, left: r2(f.left), max: f.max, p: r2(f.p),
        ...(f.type === 'engine' ? { needPanel: f.needPanel, needCell: f.needCell, levers: f.levers } : {}),
      })),
      debris: [...this.debris].map(([zone, d]) => ({ zone, left: r2(d.left), p: r2(d.p) })),
      warning: this.warning ? { zone: this.warning.zone, left: r2(this.warning.left) } : null,
      stats: this.stats,
      stars: this.stars,
      hostSlot: this.players.findIndex((p) => !!p),
    };
  }

  /** テスト用 */
  debugForceFault(type: FaultType) { return this.spawnFault(type); }
  debugFaults() { return [...this.faults.values()]; }
}
