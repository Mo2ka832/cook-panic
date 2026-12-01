// ゲームロジックの通しテスト（npm test）
import assert from 'node:assert/strict';
import { Game } from '../server/game.ts';
import { MAP_H, MAP_W, SPOTS, STATIONS, isWall, moveWithCollision } from '../shared/map.ts';
import { METEOR_TIMES, WORK_TIME } from '../shared/constants.ts';
import type { FxMsg } from '../shared/protocol.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const near = (tx: number, ty: number): [number, number] => {
  // タイルに隣接する床の中心
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const x = tx + dx, y = ty + dy;
    if (!isWall(x, y) && !STATIONS.some((s) => s.tx === x && s.ty === y)) return [x + 0.5, y + 0.5];
  }
  throw new Error(`no floor near ${tx},${ty}`);
};
const st = (kind: string, i = 0) => STATIONS.filter((s) => s.kind === kind)[i];

function newGame(players = 1) {
  const fx: FxMsg[] = [];
  let seed = 1;
  const g = new Game((m) => fx.push(m), () => ((seed = (seed * 16807) % 2147483647) / 2147483647));
  for (let i = 0; i < players; i++) g.addPlayer(i, `P${i}`);
  g.start();
  for (let i = 0; i < 70; i++) g.tick(0.05); // カウントダウン終了
  assert.equal(g.phase, 'play');
  return { g, fx };
}
const run = (g: Game, sec: number) => { for (let i = 0; i < sec * 20; i++) g.tick(0.05); };

test('故障の場所は床に面した壁で、設備は床の上にある', () => {
  for (const s of SPOTS) {
    assert.ok(isWall(s.tx, s.ty), `spot ${s.id} is not wall`);
    near(s.tx, s.ty);
  }
  for (const s of STATIONS) {
    assert.ok(!isWall(s.tx, s.ty), `station ${s.id} on wall`);
    near(s.tx, s.ty);
  }
  assert.ok(MAP_W > 0 && MAP_H > 0);
});

test('壁は通り抜けられない', () => {
  const [x, y] = moveWithCollision(5.5, 5.5, -10, 0, []);
  assert.ok(x >= 1.35 && y === 5.5, `x=${x}`);
});

test('配線ショートを配線で直すとスコアが入る', () => {
  const { g } = newGame();
  const before = g.snapshot().faults.length;
  g.debugForceFault('wire');
  const f = g.debugFaults().find((f) => f.type === 'wire')!;
  g.setPos(0, ...near(st('shelf_wire').tx, st('shelf_wire').ty));
  g.hand(0);
  assert.equal(g.snapshot().items[0]?.k, 'wire');
  const spot = SPOTS[f.spot];
  g.setPos(0, ...near(spot.tx, spot.ty));
  g.setTool(0, true);
  run(g, 2.2);
  g.setTool(0, false);
  const s = g.snapshot();
  assert.ok(!s.faults.some((x) => x.id === f.id), 'fault fixed');
  assert.ok(s.score >= 20, `score ${s.score}`);
  assert.equal(s.items.length, 0);
  void before;
});

test('金属板を溶接して亀裂を直せる', () => {
  const { g } = newGame();
  g.debugForceFault('crack');
  const f = g.debugFaults().find((f) => f.type === 'crack')!;
  g.setPos(0, ...near(st('shelf_metal').tx, st('shelf_metal').ty));
  g.hand(0);
  const w = st('welder');
  g.setPos(0, ...near(w.tx, w.ty));
  g.hand(0); // 置く
  assert.equal(g.snapshot().stations[w.id].item > 0, true);
  g.setTool(0, true);
  run(g, 3.2);
  g.setTool(0, false);
  g.hand(0); // 取る
  const held = g.snapshot().items.find((i) => i.h === 0);
  assert.equal(held?.k, 'panel');
  const spot = SPOTS[f.spot];
  g.setPos(0, ...near(spot.tx, spot.ty));
  g.setTool(0, true);
  run(g, 1.7);
  assert.ok(!g.debugFaults().some((x) => x.id === f.id));
});

test('充電→差し込みで電力低下が直り、放置すると過充電で壊れる', () => {
  const { g, fx } = newGame();
  g.debugForceFault('power');
  const f = g.debugFaults().find((f) => f.type === 'power')!;
  const c = st('charger');
  g.setPos(0, ...near(st('shelf_cell').tx, st('shelf_cell').ty));
  g.hand(0);
  g.setPos(0, ...near(c.tx, c.ty));
  g.hand(0);
  run(g, 5.2);
  g.hand(0);
  assert.equal(g.snapshot().items.find((i) => i.h === 0)?.k, 'cell_full');
  const spot = SPOTS[f.spot];
  g.setPos(0, ...near(spot.tx, spot.ty));
  g.hand(0);
  assert.ok(!g.debugFaults().some((x) => x.id === f.id));

  // 過充電
  g.setPos(0, ...near(st('shelf_cell').tx, st('shelf_cell').ty));
  g.hand(0);
  g.setPos(0, ...near(c.tx, c.ty));
  g.hand(0);
  run(g, WORK_TIME.charge + WORK_TIME.overcharge + 0.4);
  assert.ok(fx.some((m) => m.kind === 'overcharge'));
});

test('エンジン停止は部品2つと2人同時のレバーで直る', () => {
  const { g } = newGame(2);
  g.debugForceFault('engine');
  const f = g.debugFaults().find((f) => f.type === 'engine')!;
  // 部品を直接渡す（棚→加工を省略するためにテスト用に用意）
  const e = st('engine');
  const w = st('welder'), c = st('charger');
  g.setPos(0, ...near(st('shelf_metal').tx, st('shelf_metal').ty)); g.hand(0);
  g.setPos(0, ...near(w.tx, w.ty)); g.hand(0); g.setTool(0, true); run(g, 3.2); g.setTool(0, false); g.hand(0);
  g.setPos(1, ...near(st('shelf_cell').tx, st('shelf_cell').ty)); g.hand(1);
  g.setPos(1, ...near(c.tx, c.ty)); g.hand(1); run(g, 5.2); g.hand(1);
  g.setPos(0, ...near(e.tx, e.ty)); g.hand(0);
  g.setPos(1, ...near(e.tx, e.ty)); g.hand(1);
  assert.equal(f.needPanel, false);
  assert.equal(f.needCell, false);
  // 1人だけでは直らない
  g.setPos(0, ...near(st('lever', 0).tx, st('lever', 0).ty));
  g.setTool(0, true);
  run(g, 1.5);
  assert.ok(g.debugFaults().some((x) => x.id === f.id), '1人では直らない');
  g.setPos(1, ...near(st('lever', 1).tx, st('lever', 1).ty));
  g.setTool(1, true);
  run(g, 1.2);
  assert.ok(!g.debugFaults().some((x) => x.id === f.id), '2人なら直る');
  const s = g.snapshot();
  assert.equal(s.stats[0].fixes, 1);
  assert.equal(s.stats[1].fixes, 1);
});

test('放置するとダウンして船体が減り、隕石で瓦礫が出る', () => {
  const { g, fx } = newGame(2);
  run(g, METEOR_TIMES[0] + 1);
  const s = g.snapshot();
  assert.ok(s.downs > 0, 'downs');
  assert.ok(s.hull < 100);
  assert.ok(fx.some((m) => m.kind === 'meteor'));
  assert.ok(s.debris.length === 1, 'debris');
});

test('切断で一時停止し、戻るとカウントダウンから再開する', () => {
  const { g } = newGame(2);
  g.setConnected(1, false);
  assert.equal(g.phase, 'paused');
  const tl = g.snapshot().timeLeft;
  run(g, 5);
  assert.equal(g.snapshot().timeLeft, tl);
  g.setConnected(1, true);
  assert.equal(g.phase, 'countdown');
  run(g, 3.1);
  assert.equal(g.phase, 'play');
});

test('時間切れで結果画面になる', () => {
  const { g } = newGame(1);
  run(g, 181);
  assert.equal(g.phase, 'result');
});

console.log(`\n${passed} tests passed`);
