// O site como o visitante vê: página carrega sem erros, indicadores preenchidos, mapa, avisos e apoio.
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // não contar os testes como visitantes no contador "pessoas agora"
  await page.route('**/api/presenca**', (route) => route.fulfill({ json: { agora: 0 } }));
  // o popup do Pix abre sozinho ao rolar a página e cobriria os botões do mapa; aqui ele conta como "já mostrado"
  // (os testes do Pix abrem pelo botão e pelo link ?apoie, que funcionam mesmo assim)
  await page.addInitScript(() => {
    try { localStorage.setItem('pixShownAt', String(Date.now())); } catch { /* sem armazenamento */ }
  });
});

test('página inicial carrega sem erros de JavaScript nem falhas na API', async ({ page }) => {
  const errosJs = [];
  const falhasApi = [];
  page.on('pageerror', (e) => errosJs.push(e.message));
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 400) falhasApi.push(`${r.status()} ${r.url()}`);
  });

  await page.goto('/');
  await expect(page).toHaveTitle(/El Niño/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('El Niño');
  // os 6 indicadores saem do estado "carregando" e mostram valores em °C
  await expect(page.locator('#kpis .kpi.skeleton')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('#kpis .kpi')).toHaveCount(6);
  await expect(page.locator('#kpis')).toContainText('°C');
  // o mapa dos estados é o último bloco a buscar dados; quando ele aparece, as chamadas principais já terminaram
  await expect(page.locator('#brMap path.leaflet-interactive').first()).toBeAttached();

  expect(errosJs, 'erros de JavaScript na página').toEqual([]);
  expect(falhasApi, 'chamadas à API que falharam').toEqual([]);
});

test('mapa dos estados desenha o Brasil e liga os avisos do INMET', async ({ page }) => {
  await page.goto('/#brasil');
  const mapa = page.locator('#brMap');
  await mapa.scrollIntoViewIfNeeded();
  await expect(mapa.locator('path.leaflet-interactive').first()).toBeVisible();
  expect(await mapa.locator('path.leaflet-interactive').count()).toBeGreaterThanOrEqual(27);

  const avisos = page.locator('#brAlerts');
  await expect(avisos).toBeVisible();
  test.skip(await avisos.isDisabled(), 'sem avisos do INMET em vigor agora');

  await avisos.click();
  await expect(avisos).toHaveAttribute('aria-pressed', 'true');
  // a legenda passa a mostrar um botão por dia de aviso, com um deles marcado
  await expect(page.locator('#brLegend .days button').first()).toBeVisible();
  await expect(page.locator('#brLegend .days button.on')).toHaveCount(1);

  await avisos.click();
  await expect(avisos).toHaveAttribute('aria-pressed', 'false');
});

test('radar liga, mostra as imagens dos radares e desliga os avisos', async ({ page }) => {
  await page.goto('/#brasil');
  const radar = page.locator('#brRadar');
  await expect(radar).toBeVisible({ timeout: 30_000 });
  test.skip(await radar.isDisabled(), 'nenhum radar com varredura recente agora');

  await radar.click();
  await expect(radar).toHaveAttribute('aria-pressed', 'true');
  const imagens = page.locator('#brMap img.leaflet-image-layer');
  await expect(imagens.first()).toBeVisible();
  // nenhuma imagem quebrada (o INPE falha ao acaso; o servidor guarda as imagens para isso não chegar ao site)
  await expect.poll(() => imagens.evaluateAll((els) => els.filter((i) => !i.complete || !i.naturalWidth).length), { timeout: 15_000 }).toBe(0);
  await expect(page.locator('#brLegend')).toContainText('Radar');
  await expect(page.locator('#brLegend')).toContainText(/varredura mais recente às \d{2}:\d{2}/);

  // radar e avisos não ficam ligados ao mesmo tempo
  const avisos = page.locator('#brAlerts');
  if (await avisos.isEnabled()) {
    await avisos.click();
    await expect(radar).toHaveAttribute('aria-pressed', 'false');
    await expect(imagens).toHaveCount(0);
  }
});

test('botão Apoie abre o Pix e fecha com Esc', async ({ page }) => {
  await page.goto('/');
  await page.locator('.apoie-btn').click();
  const janela = page.getByRole('dialog', { name: 'Ajude a manter o site no ar' });
  await expect(janela).toBeVisible();
  await expect(janela.locator('.pix-qr svg')).toBeVisible();
  await expect(janela).toContainText(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);

  await page.keyboard.press('Escape');
  await expect(janela).toBeHidden();
});

test('link com ?apoie abre o Pix direto (usado no Instagram)', async ({ page }) => {
  await page.goto('/?apoie');
  await expect(page.getByRole('dialog', { name: 'Ajude a manter o site no ar' })).toBeVisible();
});

test('nenhuma parte da página ultrapassa a largura da tela', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#kpis .kpi.skeleton')).toHaveCount(0, { timeout: 30_000 });
  const { largura, tela } = await page.evaluate(() => ({
    largura: document.documentElement.scrollWidth,
    tela: window.innerWidth,
  }));
  expect(largura).toBeLessThanOrEqual(tela);
});
