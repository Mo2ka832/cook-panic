import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ponkotsu.repair',
  appName: 'ポンコツ号を直せ！',
  webDir: 'dist',
  android: {
    // 開発中に http のサーバーへつなげるように
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
};

export default config;
