// Android アプリとして動いているときだけ使う機能
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { StatusBar } from '@capacitor/status-bar';
import { KeepAwake } from '@capacitor-community/keep-awake';

export const isNative = Capacitor.isNativePlatform();

export async function setupNative(handlers: { onBack: () => void; onResume: () => void }) {
  if (!isNative) {
    // ブラウザ：画面を消さない
    try { await (navigator as any).wakeLock?.request('screen'); } catch { /* 無視 */ }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        (navigator as any).wakeLock?.request('screen').catch(() => {});
        handlers.onResume();
      }
    });
    return;
  }
  try { await StatusBar.hide(); } catch { /* 無視 */ }
  try { await KeepAwake.keepAwake(); } catch { /* 無視 */ }
  App.addListener('backButton', handlers.onBack);
  App.addListener('resume', () => {
    StatusBar.hide().catch(() => {});
    handlers.onResume();
  });
}

export function vibrate(ms: number) {
  try { navigator.vibrate?.(ms); } catch { /* 無視 */ }
}
