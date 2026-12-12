// Ready routines by area (Estudante, Investidor, Dev, Criador, Casa). The title and the one line description
// of each are i18n keys (rt.tpl.<id>.t and rt.tpl.<id>.d, in i18n/parts/routines.*.json); `def` is the routine
// the editor opens with "Usar este". `needs` lists what the person fills first (url, place, folder, repo, server).
// `example` marks the cards shown on the empty Rotinas screen and the chat start, per profile.

const Q = (symbol) => ({ kind: 'quote', symbol });
const ask = (prompt, web = true) => ({ type: 'ask', prompt, notify: true, web });
const note = (text, title) => ({ type: 'notify', ...(title ? { title } : {}), text });
const daily = (at, days) => ({ type: 'time', at, ...(days ? { days } : {}) });
const WEEKDAYS = [1, 2, 3, 4, 5];

export const AREAS = Object.freeze(['student', 'investor', 'dev', 'creator', 'home']);

export const TEMPLATES = Object.freeze([
  // Estudante
  { id: 'grade-posted', area: 'student', example: true, needs: ['url'], def: { trigger: { type: 'page', url: '', everyMs: 3600e3, mode: 'change' }, conditions: { kind: 'changed' }, actions: [note('{{label}}: a pagina de notas mudou', 'Saiu nota?')] } },
  { id: 'study-reminder', area: 'student', def: { trigger: daily('19:00', WEEKDAYS), actions: [note('Hora de estudar 45 minutos. Pausa de 10 depois.', 'Estudo')] } },
  { id: 'exam-review', area: 'student', def: { trigger: daily('20:00', WEEKDAYS), actions: [ask('Me faca 5 perguntas rapidas de revisao sobre o que estudei hoje nas minhas anotacoes', false)] } },
  { id: 'class-summary', area: 'student', def: { trigger: daily('21:00', WEEKDAYS), actions: [ask('Resumo das minhas anotacoes de aula de hoje em topicos', false)] } },
  { id: 'deadline-week', area: 'student', def: { trigger: daily('08:00', [1]), actions: [ask('Liste os prazos e provas desta semana a partir das minhas anotacoes', false)] } },
  { id: 'new-pdf-summary', area: 'student', def: { trigger: { type: 'file', path: '~/Downloads', pattern: '*.pdf', on: 'add' }, actions: [note('Chegou {{label}}. Quer um resumo? Abra no chat.', 'PDF novo')] } },
  { id: 'water-break', area: 'student', def: { trigger: { type: 'interval', everyMs: 2 * 3600e3 }, conditions: { kind: 'time', from: '08:00', to: '22:00' }, actions: [note('Beba um copo de agua.', 'Agua')] } },
  { id: 'vocab-day', area: 'student', def: { trigger: daily('07:30'), actions: [ask('Me ensine 3 palavras novas em ingles com exemplo de uso', false)] } },
  { id: 'scholarship-page', area: 'student', needs: ['url'], def: { trigger: { type: 'page', url: '', everyMs: 6 * 3600e3, mode: 'change' }, conditions: { kind: 'changed' }, actions: [note('A pagina de bolsas e editais mudou: {{label}}', 'Editais')] } },
  { id: 'sleep-time', area: 'student', def: { trigger: daily('23:00'), actions: [note('Hora de desligar as telas e dormir.', 'Dormir')] } },
  // Investidor
  { id: 'btc-daily', area: 'investor', example: true, def: { trigger: { ...daily('10:00'), source: Q('BTC') }, actions: [{ type: 'quote', symbols: ['BTC'] }] } },
  { id: 'dollar-6', area: 'investor', example: true, def: { trigger: { type: 'value', source: Q('USDBRL'), everyMs: 5 * 60e3 }, conditions: { kind: 'crosses', dir: 'above', value: 6 }, actions: [note('Dolar passou de R$ 6: {{value}} ({{source}}, {{time}})', 'Dolar')] } },
  { id: 'rsi-btc-70', area: 'investor', def: { trigger: { type: 'value', source: { kind: 'indicator', symbol: 'BTC', name: 'rsi', range: '6m' }, everyMs: 30 * 60e3 }, conditions: { kind: 'crosses', dir: 'above', value: 70 }, actions: [note('RSI do BTC passou de 70 ({{value}}): subiu rapido, costuma ser chamado de sobrecomprado. Informacao, nao recomendacao.', 'RSI BTC')] } },
  { id: 'rsi-btc-30', area: 'investor', def: { trigger: { type: 'value', source: { kind: 'indicator', symbol: 'BTC', name: 'rsi', range: '6m' }, everyMs: 30 * 60e3 }, conditions: { kind: 'crosses', dir: 'below', value: 30 }, actions: [note('RSI do BTC abaixo de 30 ({{value}}): caiu rapido, costuma ser chamado de sobrevendido. Informacao, nao recomendacao.', 'RSI BTC')] } },
  { id: 'ibov-close', area: 'investor', def: { trigger: { ...daily('18:15', WEEKDAYS), source: Q('^BVSP') }, actions: [{ type: 'quote', symbols: ['^BVSP', 'USDBRL', 'PETR4.SA', 'VALE3.SA'] }] } },
  { id: 'watchlist-morning', area: 'investor', def: { trigger: daily('09:00', WEEKDAYS), actions: [{ type: 'quote', symbols: ['^BVSP', '^GSPC', 'USDBRL', 'BTC'] }] } },
  { id: 'drop-5', area: 'investor', def: { trigger: { type: 'value', source: Q('PETR4.SA'), everyMs: 10 * 60e3 }, conditions: { kind: 'movedPct', pct: 5, dir: 'down', since: 'notified' }, actions: [note('{{label}} caiu 5% desde o ultimo aviso: {{value}}', 'Queda')] } },
  { id: 'selic-change', area: 'investor', def: { trigger: { type: 'value', source: Q('SELIC'), everyMs: 6 * 3600e3 }, conditions: { kind: 'changed' }, actions: [note('A Selic mudou: {{value}}% ao ano ({{source}})', 'Selic')] } },
  { id: 'ipca-month', area: 'investor', def: { trigger: { type: 'value', source: Q('IPCA'), everyMs: 12 * 3600e3 }, conditions: { kind: 'changed' }, actions: [note('Novo IPCA em 12 meses: {{value}}% ({{source}})', 'IPCA')] } },
  { id: 'tesouro-ipca', area: 'investor', def: { trigger: { ...daily('10:30', WEEKDAYS), source: Q('TESOURO:IPCA+ 2035') }, actions: [{ type: 'quote', symbols: ['TESOURO:IPCA+ 2035', 'TESOURO:Selic 2029'] }] } },
  { id: 'eth-weekly', area: 'investor', def: { trigger: { ...daily('09:00', [1]), source: Q('ETH') }, actions: [{ type: 'quote', symbols: ['ETH', 'BTC', 'SOL'] }] } },
  { id: 'gold-oil', area: 'investor', def: { trigger: daily('17:00', WEEKDAYS), actions: [{ type: 'quote', symbols: ['GOLD', 'OIL'] }] } },
  { id: 'price-log', area: 'investor', def: { trigger: { ...daily('18:00', WEEKDAYS), source: Q('USDBRL') }, actions: [{ type: 'sheet', path: '~/Documents/dolar.xlsx', columns: ['Data', 'Hora', 'Item', 'Valor'] }] } },
  { id: 'market-brief', area: 'investor', def: { trigger: daily('08:30', WEEKDAYS), actions: [ask('Resumo curto das noticias de mercado e economia de hoje no Brasil e no mundo')] } },
  // Dev
  { id: 'ci-broken', area: 'dev', example: true, needs: ['repo'], def: { trigger: { type: 'page', url: '', everyMs: 15 * 60e3, mode: 'contains', text: 'failure' }, conditions: { kind: 'contains', text: '"conclusion":"failure"' }, actions: [note('O CI quebrou: {{label}}', 'CI')] } },
  { id: 'repo-release', area: 'dev', needs: ['repo'], def: { trigger: { type: 'feed', url: '', everyMs: 6 * 3600e3 }, actions: [note('Nova versao: {{label}}', 'Release')] } },
  { id: 'jobs-board', area: 'dev', needs: ['url'], def: { trigger: { type: 'page', url: '', everyMs: 6 * 3600e3, mode: 'change' }, conditions: { kind: 'changed' }, actions: [note('A pagina de vagas mudou: {{label}}', 'Vagas')] } },
  { id: 'standup', area: 'dev', def: { trigger: daily('09:45', WEEKDAYS), actions: [note('Daily em 15 minutos: o que fiz ontem, o que faco hoje, o que me trava.', 'Daily')] } },
  { id: 'site-up', area: 'dev', needs: ['url'], def: { trigger: { type: 'page', url: '', everyMs: 15 * 60e3, mode: 'change' }, conditions: { kind: 'changed' }, actions: [note('{{label}} mudou ou saiu do ar', 'Site')] } },
  { id: 'tech-news', area: 'dev', def: { trigger: daily('08:00', [1]), actions: [ask('Resumo das noticias de tecnologia e programacao da semana')] } },
  { id: 'deps-week', area: 'dev', needs: ['folder'], def: { trigger: daily('10:00', [5]), actions: [{ type: 'dev', folder: '', task: 'Liste as dependencias desatualizadas do projeto e o risco de atualizar cada uma, sem mudar arquivos' }] } },
  { id: 'build-done', area: 'dev', def: { trigger: { type: 'pc', event: 'download_done' }, actions: [note('Download terminado: {{label}}', 'Download')] } },
  { id: 'webhook-daily', area: 'dev', needs: ['url'], def: { trigger: daily('09:00', WEEKDAYS), actions: [{ type: 'webhook', url: 'https://example.com/hook', method: 'POST' }] } },
  { id: 'focus-block', area: 'dev', def: { trigger: daily('14:00', WEEKDAYS), actions: [note('Bloco de foco de 90 minutos: feche o chat e as notificacoes.', 'Foco')] } },
  // Criador de conteudo
  { id: 'post-ideas-sunday', area: 'creator', example: true, def: { trigger: daily('18:00', [0]), actions: [ask('10 ideias de posts para a semana no meu nicho, com gancho e formato', false)] } },
  { id: 'trends-morning', area: 'creator', def: { trigger: daily('09:00', WEEKDAYS), actions: [ask('Quais assuntos estao em alta hoje nas noticias que dariam um bom video curto?')] } },
  { id: 'caption-batch', area: 'creator', def: { trigger: daily('10:00', [1]), actions: [ask('Escreva 5 legendas curtas para os posts desta semana, com chamada para acao', false)] } },
  { id: 'cover-image', area: 'creator', def: { trigger: daily('11:00', [3]), actions: [{ type: 'image', prompt: 'Capa minimalista para o video da semana, tons neutros, espaco para titulo' }] } },
  { id: 'channel-feed', area: 'creator', needs: ['url'], def: { trigger: { type: 'feed', url: '', everyMs: 3 * 3600e3 }, actions: [note('Novo post no feed que voce acompanha: {{label}}', 'Feed')] } },
  { id: 'posting-time', area: 'creator', def: { trigger: daily('19:00', [2, 4, 6]), actions: [note('Hora de postar. Revise a legenda e publique.', 'Postar')] } },
  { id: 'weekly-music', area: 'creator', def: { trigger: daily('15:00', [5]), actions: [{ type: 'music', prompt: 'Trilha calma de fundo para video, 30 segundos', seconds: 30 }] } },
  { id: 'script-draft', area: 'creator', def: { trigger: daily('08:30', [1]), actions: [{ type: 'report', prompt: 'Roteiro de um video de 60 segundos sobre um assunto em alta no meu nicho', format: 'docx' }] } },
  { id: 'chirp-daily', area: 'creator', def: { trigger: daily('12:00'), actions: [ask('Escreva um post curto e leve sobre o meu dia', false), { type: 'chirp', text: '{{output}}' }] } },
  // Casa
  { id: 'morning-brief', area: 'home', example: true, def: { trigger: daily('07:00'), actions: [ask('Bom dia: tempo de hoje, cotacao do dolar e 3 noticias importantes, bem curto')] } },
  { id: 'rain-today', area: 'home', def: { trigger: { ...daily('07:00'), source: { kind: 'weather', field: 'rainChance', day: 'today' } }, conditions: { kind: 'cmp', op: '>=', value: 50 }, actions: [note('Chance de chuva hoje: {{value}}%. Leve guarda-chuva.', 'Chuva')] } },
  { id: 'hot-day', area: 'home', def: { trigger: { type: 'value', source: { kind: 'weather', field: 'temp' }, everyMs: 3600e3 }, conditions: { kind: 'crosses', dir: 'above', value: 32 }, actions: [note('Passou de 32 graus ({{value}}). Beba agua e feche as janelas do sol.', 'Calor')] } },
  { id: 'sunset-lights', area: 'home', def: { trigger: { type: 'sun', event: 'sunset', offsetMin: -15 }, actions: [note('O sol se poe em 15 minutos: acenda as luzes.', 'Por do sol')] } },
  { id: 'sunrise-plants', area: 'home', def: { trigger: { type: 'sun', event: 'sunrise', offsetMin: 30 }, actions: [note('Regue as plantas antes do calor.', 'Plantas')] } },
  { id: 'bills-day', area: 'home', def: { trigger: { type: 'cron', expr: '0 9 5 * *' }, actions: [note('Dia de pagar as contas do mes.', 'Contas')] } },
  { id: 'trash-day', area: 'home', def: { trigger: daily('20:00', [2, 4]), actions: [note('Coloque o lixo para fora.', 'Lixo')] } },
  { id: 'arrive-home', area: 'home', needs: ['place'], def: { trigger: { type: 'location', on: 'enter', place: { name: 'Casa', lat: null, lon: null, radiusM: 300 } }, actions: [note('Bem-vindo em casa.', 'Casa')] } },
  { id: 'battery-low', area: 'home', def: { trigger: { type: 'pc', event: 'battery_low', pct: 20 }, actions: [note('Bateria em {{pct}}%: ligue o carregador.', 'Bateria')] } },
  { id: 'phone-charging', area: 'home', def: { trigger: { type: 'phone', event: 'charging' }, actions: [note('O celular esta carregando.', 'Celular')] } },
  { id: 'holiday-week', area: 'home', def: { trigger: daily('09:00', [1]), actions: [ask('Tem feriado nesta semana ou na proxima?')] } },
  { id: 'medicine', area: 'home', def: { trigger: daily('08:00'), actions: [note('Hora do remedio.', 'Remedio')], options: { urgent: true } } },
  { id: 'news-evening', area: 'home', def: { trigger: daily('19:30'), actions: [ask('As 5 noticias mais importantes do dia em uma frase cada'), { type: 'speak', text: '{{output}}' }] } },
  { id: 'travel-tips', area: 'home', def: { trigger: { type: 'world', event: 'travel' }, actions: [ask('Dicas rapidas para quem acabou de chegar em {{label}}: transporte, gorjeta, tomadas e 3 frases uteis no idioma local')] } },
  { id: 'login-hello', area: 'home', def: { trigger: { type: 'pc', event: 'login' }, actions: [ask('Bom dia: o que tenho para hoje nas minhas anotacoes e o tempo agora', true)] } }
]);

/** The example cards for a profile ('student', 'investor', 'dev', 'creator', 'home'), up to n, the profile's first. */
export function examplesFor(profile, n = 4) {
  const mine = TEMPLATES.filter((t) => t.area === profile);
  const ex = TEMPLATES.filter((t) => t.example && t.area !== profile);
  return [...mine.filter((t) => t.example), ...mine.filter((t) => !t.example).slice(0, 1), ...ex].slice(0, n);
}

/** The profile behind the person's choice in onboarding or settings (free words or ids). */
export function profileArea(p) {
  const s = String(p || '').toLowerCase();
  if (/estud|student|aluno|escola|faculdade|study/.test(s)) return 'student';
  if (/invest|financ|trader|money/.test(s)) return 'investor';
  if (/dev|program|code|engineer/.test(s)) return 'dev';
  if (/criad|creator|content|youtube|social|influ/.test(s)) return 'creator';
  return 'home';
}
