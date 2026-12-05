import { defineConfig } from '@playwright/test';

// The demo (server + ingest in one process) must listen on 8787: tenants.json allowedOrigins and sitemaps use it.
const PORT = 8787;
const E2E_DATA_DIR = './data/e2e-pg'; // throwaway; never ./data/pg

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  webServer: {
    command: `rm -rf ${E2E_DATA_DIR} && npx tsx scripts/e2e-server.ts`,
    // Ready only once the demo has ingested both sites (the server listens earlier).
    wait: { stdout: /Demo ready/ },
    timeout: 180_000,
    reuseExistingServer: false,
    env: { ...(process.env as Record<string, string>), E2E_HOOKS: '1', DATA_DIR: E2E_DATA_DIR, PORT: String(PORT) },
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
