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
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
