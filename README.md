# Evolution El Niño no BR

[![Testes](https://github.com/igorsantiago02/evolution-el-nino-br/actions/workflows/testes.yml/badge.svg)](https://github.com/igorsantiago02/evolution-el-nino-br/actions/workflows/testes.yml) · **[Ver o site](https://evolution-el-nino-br.onrender.com)**

Painel web que acompanha **dia a dia** a evolução do El Niño e mostra **quais estados do Brasil já sentem seus efeitos**.

- 🌍 **Globo 3D** com a anomalia diária da temperatura do mar, linha do tempo (18 meses ou 90 dias), animação e **comparação lado a lado** com os El Niño de 2023–24 e 2015–16.
- 📈 **Gráficos interativos**: Niño 3.4 diário, as 4 regiões Niño semanais e o ONI desde 1950.
- ⚖️ **Comparativo** entre eventos alinhados pelo ano de início (1982–83, 1997–98, 2015–16, 2023–24 e o atual), com um placar de picos.
- 🇧🇷 **Mapa dos estados**: índice de influência, chuva e temperatura x normal (30/60/90 dias). Clique em um estado para dar zoom e ver os gráficos dele.
- 🛰️ **Satélite ao vivo**: GOES-East a cada 10 min (cor natural e infravermelho), VIIRS diário e chuva IMERG, com player de animação.

## Como rodar

Requisito: Node.js 20 ou mais recente (sem dependências para instalar).

```bash
npm start
```

Abra http://localhost:5173. Na primeira execução o servidor baixa cerca de 140 mapas de temperatura do mar e os dados dos 27 estados (~2 min); o site vai se completando sozinho.

Para só coletar os dados e sair (útil em cron/CI): `npm run update`.

## Testes

Testes ponta a ponta com **Playwright**, em tela de computador e de celular. Rodam no GitHub Actions a cada envio e **todo dia às 9 h** (horário de Brasília), funcionando como monitoramento do site publicado: se algo quebrar ou uma fonte parar de atualizar, o teste falha e o GitHub avisa.

```bash
npm install
npm run test:e2e                                      # testa o site publicado
BASE_URL=http://localhost:5173 npm run test:e2e       # testa um servidor local
```

- **Site:** a página carrega sem erros de JavaScript nem falhas na API, os 6 indicadores saem do "carregando", o mapa desenha os 27 estados, os avisos do INMET ligam e desligam com a legenda por dia, o Pix abre pelo botão e pelo link `?apoie` e nada ultrapassa a largura da tela do celular.
- **Dados:** toda coleta teve sucesso recente, a semanal da NOAA tem no máximo 14 dias, a série está em ordem e sem datas repetidas, os valores estão numa faixa física plausível e a temperatura do mar na costa está atualizada.

Os testes não entram no contador de pessoas online e não enviam opiniões.

## Fontes de dados (todas públicas e gratuitas, sem chave de API)

| Dado | Fonte | Atualização na fonte | Coleta automática |
|---|---|---|---|
| ONI (desde 1950) | NOAA CPC `oni.ascii.txt` | mensal | a cada 6 h |
| Niño 1+2 / 3 / 3.4 / 4 semanais | NOAA CPC `wksst9120.for` (OISST v2.1) | semanal (segunda) | a cada 6 h |
| Status oficial (Advisory/Watch) | NOAA CPC ENSO Diagnostic Discussion | mensal | a cada 6 h |
| Anomalia diária de TSM global | NOAA Coral Reef Watch 5 km (ERDDAP CoastWatch), base 1991–2020 | diária (~6 dias de atraso) | a cada 3 h |
| Últimos dias (preliminar) | NOAA Coral Reef Watch, produto rápido, convertido para a base 1991–2020 | diária (~2 dias de atraso) | a cada 3 h |
| Temperatura por estado | SAMeT/CPTEC-INPE (0,05°, estações), normal 2000–2023; NASA POWER de reserva | diária (~1 dia de atraso) | a cada 12 h |
| Chuva por estado | NASA POWER (MERRA-2), normais 1991–2020 | diária (~3 dias de atraso) | a cada 12 h |
| Malha dos estados | IBGE API de malhas v3 | — | a cada 30 dias |
| Imagens de satélite | NASA GIBS (GOES-East ABI, VIIRS NOAA-20, IMERG) | 10 min / diária | a cada 15 min |
| Avisos meteorológicos | INMET `apiprevmet3.inmet.gov.br/avisos/ativos` | quando emitidos | a cada 30 min |
| Radares meteorológicos (CAPPI 3 km) | INPE/BIG, catálogo STAC `br-weather-radar-cappi-1` (Cemaden, DECEA, Censipam, INEA, Defesa Civil SC e outros), CC-BY 4.0 | a cada 5–10 min (~30 min de atraso) | a cada 10 min |
| Mapa base | Esri World Dark Gray | — | carregado pelo navegador |

## Arquitetura

```
server/
  index.js          servidor HTTP (API JSON + arquivos estáticos, gzip)
  scheduler.js      coletas periódicas e estado de cada uma (/api/status)
  sources/          um módulo por fonte (cpc, crw, brazil, gibs, inmet)
data/               cache em disco (JSON); frames/ guarda os mapas diários de TSM
public/             site (HTML/CSS/JS puro + ECharts, Leaflet e globe.gl via CDN)
```

Endpoints: `/api/status`, `/api/oni`, `/api/weekly`, `/api/nino-daily`, `/api/enso-status`, `/api/sst/frames`, `/api/sst/frame/AAAA-MM-DD`, `/api/brazil/geo`, `/api/brazil/climate`, `/api/gibs`, `/api/inmet/avisos`.

Os mapas diários de TSM são guardados com resolução de 1° em Int8 (décimos de °C), ~86 KB cada. São mantidos os últimos 90 dias e todo dia 15 de cada mês, sem prazo.

## Índice de influência por estado

Para cada estado comparamos a chuva (normal 1991–2020) e a temperatura (normal 2000–2023 do SAMeT) do período (30/60/90 dias) com a normal e com o que o El Niño costuma provocar ali (perfis em `server/sources/brazil.js`, baseados na literatura do CPTEC/INPE). O índice vai de 0 a 100 e é um **indicador de leitura rápida, não uma atribuição científica formal**. A metodologia completa está no próprio site, na seção "Fontes".

## Colocar no ar

O projeto já vem pronto para hospedagem:

- `render.yaml`: blueprint do Render (serviço web + disco persistente de 1 GB em `/var/data`).
- `Dockerfile`: para Railway, Fly.io ou qualquer VPS.
- `DATA_DIR`: variável que aponta o cache para um disco persistente. Sem ela, usa `./data`.
- `/healthz`: rota de verificação de saúde para a plataforma.

O serviço precisa ficar **sempre ligado**: é ele que faz as coletas. Planos gratuitos que "dormem" após um tempo sem visitas não servem.

### Render, passo a passo

1. Suba este repositório para o GitHub.
2. No Render, entre em **New → Blueprint**, escolha o repositório e confirme (plano Starter + disco de 1 GB).
3. Espere o primeiro deploy. A primeira coleta leva cerca de 2 minutos.
4. Em **Settings → Custom Domains**, adicione `seudominio.com.br` e `www.seudominio.com.br`.
5. No Registro.br, em **DNS → Editar zona**, crie:
   - um registro `A` para o domínio raiz, com o IP que o Render mostrar;
   - um registro `CNAME` para `www`, apontando para `evolution-el-nino-br.onrender.com`.
6. O Render emite o certificado HTTPS sozinho quando o DNS propagar (de minutos a algumas horas).

### Próximos passos de SaaS

- Colocar o Cloudflare na frente como CDN; as respostas da API já mandam `Cache-Control`.
- Contas de usuário e alertas por e-mail/WhatsApp quando um estado mudar de categoria.

## Bibliotecas de terceiros

- `server/vendor/h5wasm/` — [h5wasm](https://github.com/usnistgov/h5wasm) 0.10.3 (NIST, licença em `LICENSE.txt`), leitor de HDF5/netCDF-4 em WebAssembly, usado para ler os arquivos diários do SAMeT. Fica guardado no projeto para o servidor não precisar instalar nada.
