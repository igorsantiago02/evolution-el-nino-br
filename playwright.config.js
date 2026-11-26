// Testes ponta a ponta (Playwright). Por padrão verificam o site publicado;
// BASE_URL=http://localhost:5173 npm run test:e2e testa um servidor local.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.BASE_URL || 'https://evolution-el-nino-br.onrender.com',
    // no computador usa o Chrome instalado; no GitHub Actions usa o Chromium do Playwright
    channel: process.env.CI ? undefined : 'chrome',
    locale: 'pt-BR',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'computador', use: { ...devices['Desktop Chrome'], channel: process.env.CI ? undefined : 'chrome' } },
    { name: 'celular', use: { ...devices['Pixel 7'], channel: process.env.CI ? undefined : 'chrome' } },
  ],
});
