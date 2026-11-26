// Monitoramento dos dados: a coleta automática está rodando e os números estão atualizados.
import { test, expect } from '@playwright/test';

const HORA = 3600_000;
const DIA = 24 * HORA;

test.describe('dados', () => {
  // estes testes só usam a API; rodam uma vez (no projeto "computador")
  test.skip(({ isMobile }) => isMobile, 'testes de API não dependem da tela');

  test('servidor responde e rota inexistente devolve 404 em JSON', async ({ request }) => {
    expect((await (await request.get('/healthz')).json()).ok).toBe(true);
    const resp = await request.get('/api/rota-que-nao-existe');
    expect(resp.status()).toBe(404);
    expect(await resp.json()).toHaveProperty('error');
  });

  test('toda coleta teve sucesso recente', async ({ request }) => {
    const { now, jobs } = await (await request.get('/api/status')).json();
    const agora = Date.parse(now);
    const atrasadas = Object.entries(jobs)
      .filter(([, j]) => {
        // tolerância: 3 ciclos da coleta, e no mínimo 36 h (fontes oficiais às vezes atrasam)
        const limite = Math.max(3 * (j.every || 0), 36 * HORA);
        return !j.lastSuccess || agora - Date.parse(j.lastSuccess) > limite;
      })
      .map(([nome, j]) => `${nome} (último sucesso: ${j.lastSuccess ?? 'nunca'}; erro: ${j.error ?? '—'})`);
    expect(Object.keys(jobs).length).toBeGreaterThan(0);
    expect(atrasadas, 'coletas sem sucesso recente').toEqual([]);
  });

  test('semanal da NOAA tem no máximo 14 dias', async ({ request }) => {
    const semanal = await (await request.get('/api/weekly')).json();
    const ultima = semanal.at(-1);
    expect(Date.now() - Date.parse(ultima.d)).toBeLessThan(14 * DIA);
    // valores dentro de uma faixa física plausível para anomalia de temperatura do mar
    for (const campo of ['n12', 'n3', 'n34', 'n4']) expect(Math.abs(ultima[campo])).toBeLessThan(10);
  });

  test('série semanal está em ordem e sem datas repetidas', async ({ request }) => {
    const datas = (await (await request.get('/api/weekly')).json()).map((x) => x.d);
    expect(datas).toEqual([...datas].sort());
    expect(new Set(datas).size).toBe(datas.length);
  });

  test('temperatura do mar na costa tem no máximo 10 dias', async ({ request }) => {
    const mar = await (await request.get('/api/mar')).json();
    expect(Date.now() - Date.parse(mar.date)).toBeLessThan(10 * DIA);
  });
});
