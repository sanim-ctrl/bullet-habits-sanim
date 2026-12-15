import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    {
      name: 'mock-virtual-pwa-register',
      resolveId(id) {
        if (id === 'virtual:pwa-register') return '\0virtual:pwa-register';
      },
      load(id) {
        if (id === '\0virtual:pwa-register') {
          return 'export function registerSW() { return () => Promise.resolve(); }';
        }
      },
    },
  ],
  test: {
    environment: 'happy-dom',
    setupFiles: ['./tests/setup.js'],
  },
});
