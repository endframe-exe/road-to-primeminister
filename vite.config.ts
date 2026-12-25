import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vitest/config';

const enableHttps =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.VITE_HTTPS === '1';

export default defineConfig({
  plugins: enableHttps ? [basicSsl()] : [],
  worker: {
    format: 'es',
  },
  build: {
    modulePreload: {
      resolveDependencies: (_filename, deps) => deps.filter((d) => !d.includes('vendor-vision')),
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/matter-js')) return 'vendor-physics';
          if (id.includes('node_modules/gsap')) return 'vendor-motion';
          if (id.includes('node_modules/@mediapipe/tasks-vision')) return 'vendor-vision';
          return undefined;
        },
      },
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
