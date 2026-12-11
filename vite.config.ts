import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  worker: {
    format: 'es',
  },
  build: {
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/')) {
            return 'vendor-pixi';
          }
          if (id.includes('/src/ui/StatsPanel.ts') || id.includes('/src/ui/ShipPanel.ts')) {
            return 'ui-panels';
          }
          if (id.includes('/src/net/') || id.includes('/src/ui/MultiplayerOverlay.ts')) {
            return 'multiplayer';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
