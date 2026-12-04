import { defineConfig, devices } from '@playwright/test';

/**
 * Pruebas E2E de interfaz. Supabase se simula en el navegador (page.route) para validar
 * la experiencia de usuario sin credenciales reales. El flujo contra una base real se
 * cubre con las pruebas de base de datos (npm run test:db).
 */
const PORT = 4179;
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'off' },
  projects: [
    { name: 'celular', use: { ...devices['Pixel 7'] } },
    { name: 'escritorio', use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } } },
  ],
  webServer: {
    command: `npx vite build --mode e2e && npx vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      VITE_SUPABASE_URL: 'http://supabase.e2e.invalid',
      VITE_SUPABASE_ANON_KEY: 'e2e-anon-key-no-real',
      VITE_PUBLIC_APP_URL: `http://127.0.0.1:${PORT}`,
    },
  },
});
