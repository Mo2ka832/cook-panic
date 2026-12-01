import { STAMPS } from '../../shared/protocol.ts';
import { vibrate } from './native.ts';

export interface Controls {
  move: { x: number; y: number };
  setEnabled(on: boolean): void;
}

export function setupControls(cb: {
  onHand: () => void;
  onTool: (down: boolean) => void;
  onPing: () => void;
  onStamp: (id: number) => void;
}): Controls {
  const $ = (id: string) => document.getElementById(id)!;
  const root = $('controls');
  const zone = $('stick-zone');
  const base = $('stick-base');
  const knob = $('stick-knob');
  const move = { x: 0, y: 0 };
  const keyMove = { x: 0, y: 0 };
  const touchMove = { x: 0, y: 0 };
  let stickId = -1;
  let cx = 0, cy = 0;
  const R = 50;

  const sync = () => {
    const x = touchMove.x || keyMove.x, y = touchMove.y || keyMove.y;
    const l = Math.hypot(x, y);
    move.x = l > 1 ? x / l : x;
    move.y = l > 1 ? y / l : y;
  };

  // ---- 仮想スティック（触れた場所が中心になる） ----
  zone.addEventListener('pointerdown', (e) => {
    if (stickId >= 0) return;
    stickId = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    const zr = zone.getBoundingClientRect();
    cx = e.clientX; cy = e.clientY;
    base.style.left = `${cx - zr.left - 60}px`;
    base.style.top = `${cy - zr.top - 60}px`;
    base.style.bottom = 'auto';
    updateStick(e.clientX, e.clientY);
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId === stickId) updateStick(e.clientX, e.clientY);
  });
  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    stickId = -1;
    touchMove.x = touchMove.y = 0;
    knob.style.transform = '';
    base.style.left = ''; base.style.top = ''; base.style.bottom = '';
    sync();
  };
  zone.addEventListener('pointerup', endStick);
  zone.addEventListener('pointercancel', endStick);

  function updateStick(x: number, y: number) {
    let dx = x - cx, dy = y - cy;
    const l = Math.hypot(dx, dy);
    if (l > R) { dx = (dx / l) * R; dy = (dy / l) * R; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const dead = 8;
    if (l < dead) { touchMove.x = touchMove.y = 0; }
    else { touchMove.x = dx / R; touchMove.y = dy / R; }
    sync();
  }

  // ---- ボタン ----
  const press = (el: HTMLElement, down: () => void, up?: () => void) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('pressed');
      vibrate(12);
      down();
    });
    const release = () => { if (el.classList.contains('pressed')) { el.classList.remove('pressed'); up?.(); } };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
  };
  press($('btn-hand'), cb.onHand);
  press($('btn-tool'), () => cb.onTool(true), () => cb.onTool(false));
  press($('btn-ping'), cb.onPing);

  const menu = $('stamp-menu');
  STAMPS.forEach((s, i) => {
    const b = document.createElement('button');
    b.textContent = s;
    b.addEventListener('click', () => { cb.onStamp(i); menu.classList.add('hidden'); });
    menu.appendChild(b);
  });
  $('btn-stamp').addEventListener('click', () => menu.classList.toggle('hidden'));

  // ---- キーボード（PCで確認する用） ----
  const keys = new Set<string>();
  const updKeys = () => {
    keyMove.x = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
    keyMove.y = (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - (keys.has('w') || keys.has('arrowup') ? 1 : 0);
    sync();
  };
  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (e.repeat) return;
    if (k === 'j' || k === ' ') cb.onHand();
    else if (k === 'k') cb.onTool(true);
    else if (k === 'p') cb.onPing();
    else { keys.add(k); updKeys(); }
  });
  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'k') cb.onTool(false);
    keys.delete(k); updKeys();
  });
  window.addEventListener('blur', () => { keys.clear(); updKeys(); cb.onTool(false); });

  return {
    move,
    setEnabled(on) {
      root.classList.toggle('hidden', !on);
      if (!on) { menu.classList.add('hidden'); touchMove.x = touchMove.y = 0; sync(); }
    },
  };
}
