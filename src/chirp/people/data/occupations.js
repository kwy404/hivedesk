// Occupations for procedural people (CBO / ISCO-08 inspired). Salaries are monthly BRL for a mid level person in Sao Paulo;
// the engine scales them by city and seniority. Fictional world, no real employers.
export const SECTORS = {
  health: {
    pt: 'Saúde', en: 'Health',
    schedule: 'plantao',
    complaints: ['Mais um plantão dobrado e ninguém percebe.', 'Faltou material no setor de novo.', 'O piso salarial continua sendo uma piada.', 'Paciente me xingou porque a fila não andou.', 'Almocei em pé em cinco minutos.', 'Terceiro Natal seguido dentro do hospital.', 'Tem gente achando que diagnóstico se faz pela internet.'],
    slang: ['plantão', 'evolução', 'prescrição', 'leito', 'intercorrência', 'passagem de plantão', 'sinais vitais', 'alta', 'triagem', 'código azul'],
    tools: ['estetoscópio', 'oxímetro', 'esfigmomanômetro', 'prontuário eletrônico', 'jaleco', 'luvas de procedimento', 'termômetro'],
    posts: {
      pt: ['Saindo de um plantão de {hours} horas. Só quero minha cama.', 'Hoje foi {slang} atrás de {slang}. Quem é da saúde entende.', 'Vida de {job} em {city}: {complaint}', 'Alguém viu meu {tool}? Juro que estava no bolso.', 'Lembrete do seu {job}: bebam água e não se automediquem.', 'Plantão tranquilo é lenda urbana.', 'Orgulho de ser {job}, mesmo morrendo de sono.', 'Café frio, {tool} no pescoço e mais {hours} horas pela frente.'],
      en: ["Just got off a {hours} hour shift. Bed, please.", "Life as a {job} in {city} is not for the weak.", "Has anyone seen my {tool}? It was in my pocket a second ago.", "Friendly reminder from your {job}: drink water, skip the self-medication.", "A quiet shift is an urban legend.", "Proud to be a {job}, even when I can barely keep my eyes open.", "Cold coffee and {hours} more hours to go.", "Today was all {slang}, all day. Health folks know."]
    },
    circle: ['health', 'science', 'social', 'education']
  },
  education: {
    pt: 'Educação', en: 'Education',
    schedule: 'school',
    complaints: ['Corrigi prova até meia-noite de novo.', 'Comprei material da turma com meu próprio dinheiro.', 'Sala com quarenta alunos e um ventilador quebrado.', 'Planejamento não cabe na carga horária.', 'Reunião de pais que podia ser um recado.', 'O reajuste prometido nunca chegou.'],
    slang: ['diário de classe', 'conselho de classe', 'HTPC', 'plano de aula', 'recuperação paralela', 'BNCC', 'hora-atividade', 'reforço', 'bimestre', 'chamada'],
    tools: ['quadro branco', 'pincel atômico', 'projetor', 'apagador', 'caderno de chamada', 'apostila', 'notebook velho'],
    posts: {
      pt: ['Pilha de provas pra corrigir e o fim de semana acabando.', 'Um aluno me agradeceu hoje e valeu o ano inteiro.', 'Vida de {job} em {city}: {complaint}', 'Alguém mais tem {slang} amanhã cedo?', 'O {tool} da sala morreu no meio da aula. Clássico.', 'Educação muda tudo, mas paga pouco.', '{hours} horas em sala hoje. Minha voz pediu demissão.', 'Fim de {slang}, começo de outra maratona.'],
      en: ["Stack of tests to grade and the weekend is almost over.", "A student thanked me today and it made my whole year.", "Being a {job} in {city} means doing three jobs at once.", "The {tool} died in the middle of class. Classic.", "Education changes everything, but it pays very little.", "{hours} hours in class today. My voice has quit.", "Any other teachers drowning in paperwork tonight?", "Summer break cannot come soon enough."]
    },
    circle: ['education', 'science', 'social', 'public', 'arts']
  },
  tech: {
    pt: 'Tecnologia', en: 'Technology',
    schedule: 'flex',
    complaints: ['Deu bug em produção na sexta às seis da tarde.', 'Reunião de alinhamento sobre a próxima reunião.', 'O prazo foi definido antes de alguém ler o requisito.', 'Funcionava na minha máquina, eu juro.', 'Mais um framework novo pra aprender.', 'Pediram um app inteiro pra ontem.'],
    slang: ['deploy', 'sprint', 'daily', 'pull request', 'débito técnico', 'hotfix', 'legado', 'backlog', 'refatorar', 'subir pra produção'],
    tools: ['notebook', 'terminal', 'editor de código', 'fone com cancelamento de ruído', 'segundo monitor', 'quadro kanban', 'teclado mecânico'],
    posts: {
      pt: ['Fiz {slang} na sexta. Eu nunca aprendo.', 'Vida de {job} em {city}: {complaint}', 'Café, {tool} e {hours} horas de foco. Bora.', 'Ninguém lê a documentação, inclusive eu.', 'Hoje a {slang} durou mais que a sprint.', 'Resolvi um bug de três dias trocando uma vírgula.', 'Home office bom é aquele que a internet não cai.', 'Meu {tool} merece um aumento mais que eu.'],
      en: ["Deployed on a Friday. I never learn.", "Coffee, {tool} and {hours} hours of focus. Let's go.", "Nobody reads the docs, including me.", "Fixed a three day bug by changing a single comma.", "Being a {job} in {city} means half meetings, half code.", "It works on my machine, I swear.", "Remote work is great until the internet drops.", "Today's {slang} lasted longer than the sprint."]
    },
    circle: ['tech', 'finance', 'arts', 'telecom', 'science']
  },
  finance: {
    pt: 'Finanças', en: 'Finance',
    schedule: 'office',
    complaints: ['Fechamento do mês e ninguém mandou as notas.', 'Meta batida e já aumentaram a meta.', 'Cliente quer rendimento alto sem risco nenhum.', 'Planilha travou com o trabalho do dia inteiro.', 'Prazo da Receita chegando e a papelada sumiu.', 'Gravata no calor de quarenta graus.'],
    slang: ['fechamento', 'balancete', 'conciliação', 'spread', 'CDI', 'carteira', 'compliance', 'DRE', 'imposto de renda', 'fluxo de caixa'],
    tools: ['planilha', 'calculadora financeira', 'sistema contábil', 'terminal de cotações', 'segundo monitor', 'agenda de clientes'],
    posts: {
      pt: ['Semana de {slang}. Me vejo sexta.', 'Vida de {job} em {city}: {complaint}', 'Juros compostos são lindos, menos no cartão de crédito.', 'Minha {tool} tem mais abas que meu navegador.', '{hours} horas olhando número. Vejo tabela até de olho fechado.', 'Dica de {job}: reserva de emergência antes de tudo.', 'Mercado nervoso, café dobrado.', 'Ninguém entende o que eu faço, mas todo mundo me pede conselho.'],
      en: ["Closing week. See you on Friday.", "Compound interest is beautiful, except on credit cards.", "My {tool} has more tabs than my browser.", "{hours} hours staring at numbers. I see tables when I close my eyes.", "Tip from a {job}: emergency fund before anything else.", "Nervous market, double coffee.", "Nobody knows what I do, but everyone asks me for advice.", "Being a {job} in {city} is mostly spreadsheets and patience."]
    },
    circle: ['finance', 'law', 'tech', 'realestate', 'admin']
  },
  law: {
    pt: 'Direito', en: 'Law',
    schedule: 'office',
    complaints: ['Prazo fatal amanhã e o sistema do tribunal fora do ar.', 'Audiência marcada e remarcada pela quarta vez.', 'Cliente acha que processo sai em uma semana.', 'Honorário atrasado de novo.', 'Petição de quarenta páginas que ninguém vai ler inteira.', 'Terno no verão é castigo.'],
    slang: ['prazo fatal', 'petição', 'liminar', 'audiência', 'despacho', 'recurso', 'trânsito em julgado', 'jurisprudência', 'data venia', 'autos'],
    tools: ['código comentado', 'processo eletrônico', 'certificado digital', 'pasta de autos', 'carimbo', 'vade mecum'],
    posts: {
      pt: ['Protocolei a {slang} às 23h58. Adrenalina pura.', 'Vida de {job} em {city}: {complaint}', 'Data venia, preciso de férias.', 'Meu {tool} pesa mais que minha mochila da faculdade.', '{hours} horas de audiência. Saí rouco(a).', 'Não, eu não posso olhar seu caso de graça no churrasco.', 'Saiu a {slang}! Hoje tem comemoração.', 'O sistema caiu e o prazo não espera.'],
      en: ["Filed the motion at 11:58 pm. Pure adrenaline.", "With all due respect, I need a vacation.", "My {tool} weighs more than my old college backpack.", "{hours} hours in court. Lost my voice.", "No, I cannot review your case for free at the barbecue.", "The court system is down and the deadline does not care.", "Being a {job} in {city} means reading forever.", "We won. Celebration tonight."]
    },
    circle: ['law', 'finance', 'public', 'realestate']
  },
  public: {
    pt: 'Serviço Público', en: 'Public Service',
    schedule: 'office',
    complaints: ['O sistema novo é pior que o antigo.', 'Todo mundo acha que servidor não trabalha.', 'Processo parado esperando assinatura de alguém de férias.', 'Faltou verba pro básico de novo.', 'Fila enorme e só dois guichês abertos.', 'Mudou o governo, mudaram as prioridades, de novo.'],
    slang: ['protocolo', 'memorando', 'ofício', 'diário oficial', 'processo administrativo', 'licitação', 'portaria', 'despacho', 'estágio probatório', 'ponto facultativo'],
    tools: ['sistema de protocolo', 'carimbo', 'formulário', 'computador antigo', 'senha do guichê', 'pasta de processos'],
    posts: {
      pt: ['Mais um {slang} pra conta. Serviço público é isso.', 'Vida de {job} em {city}: {complaint}', 'Saiu no {slang}. Agora vai!', 'O {tool} travou com fila até a porta.', 'Atendi gente por {hours} horas seguidas hoje.', 'Servidor também paga boleto, viu?', 'Quando alguém agradece o atendimento, o dia muda.', 'Amanhã é {slang}? Alguém confirma?'],
      en: ["Another form for the pile. That is public service.", "The {tool} froze with a line out the door.", "Served the public for {hours} hours straight today.", "Civil servants pay bills too, you know.", "When someone thanks you at the counter, the day gets better.", "Being a {job} in {city} means hearing every complaint first.", "It finally got published in the official gazette.", "New government, new priorities, same lack of budget."]
    },
    circle: ['public', 'law', 'education', 'security', 'social']
  },
  security: {
    pt: 'Segurança', en: 'Security',
    schedule: 'shift',
    complaints: ['Escala 12x36 que vira 12x12 no fim do mês.', 'Colete pesado no calor de quarenta graus.', 'Ninguém lembra da gente até precisar.', 'Viatura quebrada de novo.', 'Perdi o aniversário do meu filho por causa da escala.', 'Salário não acompanha o risco.'],
    slang: ['escala', 'ronda', 'ocorrência', 'QAP', 'viatura', 'rendição', 'guarnição', 'serviço extra', 'boletim', 'positivo e operante'],
    tools: ['rádio comunicador', 'lanterna', 'colete', 'apito', 'livro de ocorrências', 'coturno', 'crachá'],
    posts: {
      pt: ['Fim de {slang}. Bora pra casa abraçar a família.', 'Vida de {job} em {city}: {complaint}', 'Noite tranquila na {slang}. Graças a Deus.', '{hours} horas de serviço e o {tool} já pede bateria.', 'Positivo e operante, mesmo cansado(a).', 'Respeito é bom e todo mundo gosta.', 'Plantão de feriado de novo. Paciência.', 'Quem protege também precisa de descanso.'],
      en: ["End of shift. Heading home to hug the family.", "Quiet night on patrol. Thank goodness.", "{hours} hours on duty and the {tool} is already dying.", "Holiday shift again. Patience.", "Those who protect also need rest.", "Being a {job} in {city} means always watching your back.", "Nobody remembers us until they need us.", "Long night. Coffee is my partner."]
    },
    circle: ['security', 'military', 'public', 'sports']
  },
  military: {
    pt: 'Forças Armadas', en: 'Armed Forces',
    schedule: 'field',
    complaints: ['Transferido de novo, terceira cidade em cinco anos.', 'Acordar às cinco virou religião.', 'Formatura no sol do meio-dia.', 'Família longe e escala apertada.', 'Coturno novo é tortura.', 'Faxina no quartel conta como missão.'],
    slang: ['formatura', 'rancho', 'pernoite', 'licenciamento', 'manobra', 'TFM', 'serviço de dia', 'alvorada', 'missão dada é missão cumprida', 'transferência'],
    tools: ['farda', 'coturno', 'cantil', 'mochila de campanha', 'bússola', 'rádio de campanha'],
    posts: {
      pt: ['Missão dada é missão cumprida.', 'Vida de {job} em {city}: {complaint}', 'Alvorada às cinco e {slang} às seis. Rotina.', 'Semana de {slang} no mato. Volto com saudade do chuveiro.', '{hours} horas de serviço de dia. Bora descansar.', 'Servir ao país dá orgulho, mas a saudade aperta.', 'Meu {tool} já tem mais histórias que eu.', 'Licenciamento chegou. Partiu casa.'],
      en: ["Mission given is mission accomplished.", "Reveille at five, drills at six. Routine.", "A week of field exercises. I will miss the shower.", "{hours} hours on duty. Time to rest.", "Serving the country makes me proud, but I miss home.", "Being a {job} in {city} means packing for the next transfer.", "My {tool} has more stories than I do.", "Leave approved. Heading home."]
    },
    circle: ['military', 'security', 'sports', 'public']
  },
  construction: {
    pt: 'Construção Civil', en: 'Construction',
    schedule: 'early',
    complaints: ['Material chegou errado e o prazo não mudou.', 'Sol de rachar na laje.', 'Cliente mudou o projeto com a parede pronta.', 'Pagamento da empreitada atrasou de novo.', 'Coluna reclamando depois de carregar cimento o dia todo.', 'Choveu e perdi a diária.'],
    slang: ['laje', 'massa', 'prumo', 'empreitada', 'reboco', 'baldrame', 'chapisco', 'diária', 'nível', 'meia-colher'],
    tools: ['colher de pedreiro', 'prumo', 'nível', 'betoneira', 'carrinho de mão', 'trena', 'furadeira', 'martelo'],
    posts: {
      pt: ['Bati {slang} hoje. Cansado(a), mas feliz.', 'Vida de {job} em {city}: {complaint}', 'Acordei às quatro pra pegar dois ônibus até a obra.', 'Meu {tool} é minha ferramenta de trabalho e de orgulho.', '{hours} horas no sol. Água gelada é luxo.', 'Obra entregue! Bora pra próxima.', 'Quem faz a cidade de pé somos nós.', 'Sexta é dia de churrasco no canteiro.'],
      en: ["Poured the slab today. Tired but happy.", "Woke up at four to catch two buses to the site.", "{hours} hours in the sun. Cold water is luxury.", "Job delivered. On to the next one.", "We are the ones who keep this city standing.", "Being a {job} in {city} means your back always hurts.", "Rain again, no work, no pay.", "Friday barbecue at the site."]
    },
    circle: ['construction', 'engineering', 'industry', 'auto', 'logistics']
  },
  industry: {
    pt: 'Indústria', en: 'Manufacturing',
    schedule: 'shift',
    complaints: ['Turno da noite bagunçou meu sono.', 'Barulho da máquina ecoa na cabeça até em casa.', 'Meta de produção subiu de novo.', 'O fretado atrasou e levei falta.', 'Hora extra obrigatória no sábado.', 'EPI apertado o dia inteiro.'],
    slang: ['turno', 'linha', 'setup', 'refugo', 'parada de máquina', 'peão de fábrica', 'banco de horas', 'EPI', 'meta', 'chão de fábrica'],
    tools: ['protetor auricular', 'óculos de proteção', 'paquímetro', 'chave de boca', 'esmerilhadeira', 'empilhadeira', 'luva de raspa'],
    posts: {
      pt: ['Saindo do terceiro turno. Bom dia pra quem é de bom dia.', 'Vida de {job} em {city}: {complaint}', 'Linha parada duas horas e a meta continua igual.', 'Sem {tool} não entro na linha. Segurança primeiro.', '{hours} horas de chão de fábrica hoje.', 'Peão de fábrica com orgulho.', 'Banco de horas cheio e férias que não chegam.', 'Sexta-feira, fretado lotado e cansaço feliz.'],
      en: ["Leaving the night shift. Good morning to the morning people.", "Line stopped for two hours and the target stays the same.", "No {tool}, no work. Safety first.", "{hours} hours on the factory floor today.", "Factory worker and proud of it.", "Being a {job} in {city} means the noise follows you home.", "Mandatory Saturday overtime again.", "Friday, packed shuttle bus, happy tiredness."]
    },
    circle: ['industry', 'construction', 'logistics', 'auto', 'energy']
  },
  agro: {
    pt: 'Agropecuária e Pesca', en: 'Farming and Fishing',
    schedule: 'early',
    complaints: ['Seca levou metade da safra.', 'Preço do adubo subiu de novo.', 'Choveu na hora errada.', 'Atravessador paga quase nada pela produção.', 'Estrada de terra virou lama e o caminhão não passa.', 'Maré ruim, rede vazia.'],
    slang: ['safra', 'roça', 'plantio', 'colheita', 'pasto', 'arroba', 'maré', 'lavoura', 'entressafra', 'tropa'],
    tools: ['enxada', 'trator', 'facão', 'rede de pesca', 'botina', 'chapéu de palha', 'pulverizador', 'balaio'],
    posts: {
      pt: ['De pé às quatro, {slang} não espera.', 'Vida de {job} em {city}: {complaint}', 'Choveu! A terra agradece e eu também.', 'Meu {tool} é mais velho que eu e ainda trabalha.', '{hours} horas no sol, mas a colheita tá bonita.', 'Sem o campo a cidade não almoça.', 'Café coado no fogão a lenha antes da lida.', 'Ano bom de {slang}. Graças a Deus.'],
      en: ["Up at four, the harvest does not wait.", "It rained! The land is grateful and so am I.", "My {tool} is older than me and still works.", "{hours} hours in the sun, but the crop looks great.", "Without the countryside, the city has no lunch.", "Fresh coffee on the wood stove before work.", "Being a {job} near {city} means watching the sky all day.", "Good season this year. Thank goodness."]
    },
    circle: ['agro', 'food', 'logistics', 'religion']
  },
  food: {
    pt: 'Alimentação', en: 'Food Service',
    schedule: 'shift',
    complaints: ['Cozinha a cinquenta graus no verão.', 'Cliente devolveu o prato depois de comer metade.', 'Folga só na segunda-feira.', 'Gorjeta sumiu na divisão.', 'Queimei o braço no forno de novo.', 'Fim de semana e feriado sempre trabalhando.'],
    slang: ['mise en place', 'comanda', 'praça', 'salão', 'rush', 'taxa de serviço', 'pedido na chapa', 'virada de mesa', 'fechar a casa', 'saiu!'],
    tools: ['faca do chef', 'frigideira', 'chapa', 'comandeira', 'avental', 'forno', 'bandeja'],
    posts: {
      pt: ['Sobrevivi a mais um {slang} de sábado.', 'Vida de {job} em {city}: {complaint}', 'Minha {tool} é meu xodó, ninguém encosta.', '{hours} horas em pé e o pé pedindo socorro.', 'Saiu! Cozinha cheia, coração também.', 'Cliente elogiou o prato e eu quase chorei.', 'Família almoça domingo e eu sirvo a família dos outros.', 'Fechei a casa às duas. Boa noite, ou bom dia.'],
      en: ["Survived another Saturday rush.", "My {tool} is my baby, nobody touches it.", "{hours} hours standing and my feet are begging.", "Full kitchen, full heart.", "A customer praised the dish and I almost cried.", "Being a {job} in {city} means weekends belong to others.", "Closed at two. Good night, or good morning.", "Burned my arm on the oven again. Occupational hazard."]
    },
    circle: ['food', 'tourism', 'retail', 'delivery', 'arts']
  },
  retail: {
    pt: 'Comércio', en: 'Retail',
    schedule: 'retail',
    complaints: ['Shopping aberto até as dez e eu também.', 'Cliente bagunçou a arara inteira e não levou nada.', 'Meta de vendas subiu e o movimento caiu.', 'Black Friday é sinônimo de dor nas costas.', 'Trabalho todo domingo e feriado.', 'Fila no caixa e só eu atendendo.'],
    slang: ['meta', 'comissão', 'vitrine', 'fechamento de caixa', 'estoque', 'promoção', 'freguês', 'troca', 'balcão', 'liquidação'],
    tools: ['maquininha de cartão', 'leitor de código de barras', 'etiquetadora', 'caixa registradora', 'calculadora', 'crachá'],
    posts: {
      pt: ['Bati a {slang} do mês! Hoje tem pizza.', 'Vida de {job} em {city}: {complaint}', 'A {tool} travou com fila de dez pessoas.', '{hours} horas em pé sorrindo. Profissional.', 'Freguês fiel é o melhor presente.', 'Semana de {slang}, Deus me ajude.', 'Domingo de trabalho, segunda de folga. A vida é assim.', 'Vendi tudo da vitrine antes do almoço.'],
      en: ["Hit my monthly target! Pizza tonight.", "The {tool} froze with ten people in line.", "{hours} hours standing and smiling. Professional.", "Loyal customers are the best gift.", "Sale week. Wish me luck.", "Working Sunday, off on Monday. Such is life.", "Being a {job} in {city} means knowing every type of customer.", "Sold the whole window display before lunch."]
    },
    circle: ['retail', 'food', 'beauty', 'fashion', 'delivery']
  },
  logistics: {
    pt: 'Transporte e Logística', en: 'Transport and Logistics',
    schedule: 'shift',
    complaints: ['Trânsito parado por três horas na marginal.', 'Diesel subiu e o frete não.', 'Dormi na boleia de novo.', 'Carga atrasou no porto e a culpa caiu em mim.', 'Ônibus lotado e passageiro reclamando de mim.', 'Estrada esburacada acabando com o pneu.'],
    slang: ['frete', 'carga', 'boleia', 'rota', 'doca', 'romaneio', 'baú', 'conferência', 'roteirização', 'bate e volta'],
    tools: ['caminhão', 'GPS', 'paleteira', 'rádio PX', 'tacógrafo', 'coletor de dados', 'cinta de amarração'],
    posts: {
      pt: ['Mais um {slang} entregue. Estrada é minha casa.', 'Vida de {job} em {city}: {complaint}', '{hours} horas de volante hoje. Café de posto salva.', 'Meu {tool} já sabe o caminho sozinho.', 'Saudade da família apertando na estrada.', 'Doca cheia, conferência atrasada, paciência.', 'Pôr do sol na rodovia não tem preço.', 'Sem a gente o país para.'],
      en: ["Another load delivered. The road is my home.", "{hours} hours behind the wheel today. Gas station coffee saves lives.", "My {tool} knows the route by itself now.", "Missing the family out on the road.", "Sunset on the highway is priceless.", "Without us the country stops.", "Being a {job} in {city} means traffic is your coworker.", "Diesel went up again and freight rates did not."]
    },
    circle: ['logistics', 'delivery', 'industry', 'auto', 'agro']
  },
  delivery: {
    pt: 'Entregas e Aplicativos', en: 'Delivery and Gig Work',
    schedule: 'gig',
    complaints: ['A taxa da corrida caiu de novo.', 'Choveu e não tem como parar.', 'Cliente mandou subir no décimo andar sem elevador.', 'Aplicativo me bloqueou sem explicação.', 'Gasolina subiu e o ganho não.', 'Rodei doze horas pra tirar o mínimo.'],
    slang: ['corrida', 'tarifa dinâmica', 'rota', 'bag', 'nota cinco', 'bloqueio', 'pico', 'cancelamento', 'ponto de coleta', 'rodar'],
    tools: ['moto', 'bag térmica', 'celular com suporte', 'capa de chuva', 'carregador portátil', 'capacete', 'bicicleta'],
    posts: {
      pt: ['Rodei {hours} horas hoje. A perna não sente mais nada.', 'Vida de {job} em {city}: {complaint}', 'Chuva forte e eu na rua. Boa noite pra quem tá em casa.', 'Ganhei gorjeta hoje! Ainda existe gente boa.', 'Meu {tool} é meu escritório.', 'Horário de {slang}, bora faturar.', 'Respeita o motoboy, a gente também tem família.', 'Mais uma noite de {slang}. Amanhã tem mais.'],
      en: ["Rode {hours} hours today. I cannot feel my legs.", "Heavy rain and I am still out there. Good night to everyone at home.", "Got a tip today! Good people still exist.", "My {tool} is my office.", "Peak hour, time to earn.", "Respect delivery riders, we have families too.", "Being a {job} in {city} means you know every shortcut.", "The app cut the rates again. Same work, less money."]
    },
    circle: ['delivery', 'logistics', 'food', 'retail', 'auto']
  },
  beauty: {
    pt: 'Beleza e Bem-Estar', en: 'Beauty and Wellness',
    schedule: 'retail',
    complaints: ['Cliente desmarcou em cima da hora pela terceira vez.', 'Dor nas costas de passar o dia curvado(a).', 'Querem preço de promoção com resultado de salão de luxo.', 'Agenda cheia no sábado e vazia na terça.', 'Mandaram foto de famosa e querem igualzinho.', 'Taxa da cadeira subiu de novo.'],
    slang: ['agenda', 'escova', 'progressiva', 'degradê', 'cutilar', 'esmaltação', 'luzes', 'fade', 'retoque', 'cliente fixa'],
    tools: ['tesoura', 'secador', 'máquina de corte', 'alicate de cutícula', 'pincel de maquiagem', 'chapinha', 'espelho de mão'],
    posts: {
      pt: ['Agenda lotada no sábado! Obrigado(a), clientes.', 'Vida de {job} em {city}: {complaint}', 'Antes e depois de hoje ficou um sonho.', 'Minha {tool} nova chegou e eu tô apaixonado(a).', '{hours} horas de atendimento sem parar.', 'Autoestima é o que eu entrego.', 'Horário vago amanhã, chama no privado.', 'Hoje foi dia de {slang} atrás de {slang}.'],
      en: ["Fully booked Saturday! Thank you, clients.", "Today's before and after turned out amazing.", "My new {tool} arrived and I am in love.", "{hours} hours of appointments without a break.", "Self-esteem is what I deliver.", "Open slot tomorrow, send me a message.", "Being a {job} in {city} means everyone wants Saturday.", "Last minute cancellation again. Sigh."]
    },
    circle: ['beauty', 'fashion', 'retail', 'arts', 'sports']
  },
  arts: {
    pt: 'Artes e Comunicação', en: 'Arts and Media',
    schedule: 'flex',
    complaints: ['Pediram pra trabalhar em troca de divulgação.', 'O cachê ainda não caiu.', 'O algoritmo esqueceu que eu existo.', 'Cliente pediu só mais uma alteraçãozinha pela décima vez.', 'Edital fechou e meu projeto ficou de fora.', 'Prazo de pauta apertado e fonte que não responde.'],
    slang: ['cachê', 'pauta', 'job', 'edital', 'briefing', 'engajamento', 'ensaio', 'deadline', 'alcance', 'fechamento'],
    tools: ['câmera', 'microfone', 'mesa de som', 'mesa digitalizadora', 'caderno de esboços', 'tripé', 'ring light', 'violão'],
    posts: {
      pt: ['Projeto novo saindo do forno. Aguardem!', 'Vida de {job} em {city}: {complaint}', 'Arte paga boleto? Às vezes.', '{hours} horas de edição e ainda falta o final.', 'Meu {tool} merece um nome próprio.', 'Ensaio hoje, estreia sexta. Frio na barriga.', 'Valorize o artista local.', 'Semana de {slang}, ninguém fala comigo.'],
      en: ["New project coming soon. Stay tuned!", "Does art pay the bills? Sometimes.", "{hours} hours of editing and the ending is still missing.", "My {tool} deserves its own name.", "Rehearsal today, opening night on Friday. Butterflies.", "Support local artists.", "Being a {job} in {city} means hustling every single day.", "They offered exposure instead of payment. No thanks."]
    },
    circle: ['arts', 'tech', 'fashion', 'beauty', 'education', 'food']
  },
  sports: {
    pt: 'Esporte', en: 'Sports',
    schedule: 'early',
    complaints: ['Lesão no joelho logo antes do campeonato.', 'Patrocínio sumiu do nada.', 'Treino às cinco da manhã com chuva.', 'Aluno some e volta reclamando que não emagreceu.', 'Arbitragem é sempre culpada de tudo.', 'Viagem de ônibus de doze horas pra jogar.'],
    slang: ['treino', 'série', 'aquecimento', 'pré-temporada', 'shape', 'jogo', 'chuteira', 'tatame', 'recorde pessoal', 'resenha'],
    tools: ['cronômetro', 'apito', 'halter', 'cone', 'bola', 'tênis de corrida', 'colchonete', 'kettlebell'],
    posts: {
      pt: ['Treino pago às cinco da manhã. Disciplina é tudo.', 'Vida de {job} em {city}: {complaint}', 'Bati meu {slang} hoje!', '{hours} horas de treino e ainda tem resenha.', 'Meu {tool} é minha terapia.', 'Esporte salva vidas, a minha inclusive.', 'Dia de jogo, foco total.', 'Descanso também é treino.'],
      en: ["Training done at five in the morning. Discipline is everything.", "New personal record today!", "{hours} hours of training and still time for the team chat.", "My {tool} is my therapy.", "Sports saves lives, mine included.", "Game day, full focus.", "Rest is part of training too.", "Being a {job} in {city} means sunrise is your office."]
    },
    circle: ['sports', 'health', 'beauty', 'security', 'military']
  },
  tourism: {
    pt: 'Turismo e Hotelaria', en: 'Tourism and Hospitality',
    schedule: 'shift',
    complaints: ['Alta temporada e nenhum dia de folga.', 'Hóspede quer check-in às seis da manhã.', 'Gringo reclamou do café e eu que levei a culpa.', 'Baixa temporada e gorjeta zero.', 'Trabalho no paraíso e nunca vou à praia.', 'Grupo de excursão atrasou duas horas.'],
    slang: ['check-in', 'check-out', 'alta temporada', 'ocupação', 'diária', 'pacote', 'traslado', 'overbooking', 'room service', 'receptivo'],
    tools: ['sistema de reservas', 'rádio', 'crachá', 'carrinho de bagagem', 'bandeirinha de guia', 'mapa turístico'],
    posts: {
      pt: ['Hotel lotado, coração cansado, mas sorriso no rosto.', 'Vida de {job} em {city}: {complaint}', 'Mostrei {city} pra um grupo hoje e me apaixonei de novo pela cidade.', '{hours} horas de recepção. Já falo três idiomas mal.', 'Alta temporada chegou. Até março, pessoal.', 'Hóspede deixou bilhete de agradecimento. Ganhei o dia.', 'O {tool} caiu bem no {slang}. Clássico.', 'Pôr do sol aqui compensa tudo.'],
      en: ["Fully booked hotel, tired heart, but still smiling.", "Showed {city} to a group today and fell in love with it again.", "{hours} hours at the front desk. I now speak three languages badly.", "High season is here. See you in March, everyone.", "A guest left a thank you note. Made my day.", "Being a {job} in {city} means you never get to be the tourist.", "The {tool} went down right at check-in time. Classic.", "The sunset here makes it all worth it."]
    },
    circle: ['tourism', 'food', 'arts', 'logistics', 'retail']
  },
  cleaning: {
    pt: 'Limpeza e Serviços Domésticos', en: 'Cleaning and Domestic Work',
    schedule: 'early',
    complaints: ['Duas conduções pra chegar e o patrão reclama do horário.', 'Ninguém vê o trabalho até ele não ser feito.', 'Produto forte me deu alergia de novo.', 'Diária cancelada em cima da hora.', 'Joelho reclamando de tanto agachar.', 'Lixo jogado no chão logo depois que eu varri.'],
    slang: ['diária', 'faxina pesada', 'patroa', 'rota da coleta', 'serviço', 'folga', 'carteira assinada', 'mensalista', 'coleta seletiva', 'pano de chão'],
    tools: ['vassoura', 'rodo', 'balde', 'luva de borracha', 'aspirador', 'carrinho de limpeza', 'pano de microfibra'],
    posts: {
      pt: ['Três {slang} essa semana. Cansada, mas com as contas em dia.', 'Vida de {job} em {city}: {complaint}', 'Casa brilhando e eu orgulhosa.', '{hours} horas de serviço e ainda tem a minha casa pra cuidar.', 'Trabalho honesto, de cabeça erguida.', 'Meu {tool} novo é outra vida.', 'Respeito vale mais que gorjeta.', 'Folga amanhã. Vou dormir até as sete!'],
      en: ["Three jobs this week. Tired, but bills are paid.", "House sparkling and I am proud.", "{hours} hours of work and my own house is still waiting.", "Honest work, head held high.", "My new {tool} changed my life.", "Respect is worth more than a tip.", "Being a {job} in {city} means two buses before sunrise.", "Day off tomorrow. Sleeping until seven!"]
    },
    circle: ['cleaning', 'religion', 'retail', 'food', 'delivery']
  },
  science: {
    pt: 'Ciência e Pesquisa', en: 'Science and Research',
    schedule: 'flex',
    complaints: ['A bolsa não é reajustada há anos.', 'Artigo rejeitado pelo terceiro revisor.', 'Equipamento quebrado e verba congelada.', 'Experimento de seis meses que deu errado.', 'Ninguém entende o que eu pesquiso.', 'Edital de fomento cancelado sem aviso.'],
    slang: ['artigo', 'revisor dois', 'bolsa', 'fomento', 'amostra', 'hipótese', 'qualis', 'banca', 'congresso', 'dados preliminares'],
    tools: ['microscópio', 'pipeta', 'caderno de laboratório', 'centrífuga', 'software estatístico', 'jaleco', 'computador do laboratório'],
    posts: {
      pt: ['Artigo aceito! Seis meses de espera valeram.', 'Vida de {job} em {city}: {complaint}', '{hours} horas no laboratório e o resultado não veio.', 'Ciência é dez por cento eureka e noventa por cento planilha.', 'O {tool} decidiu não colaborar hoje.', 'Defendi! Agora sou oficialmente cansado(a).', 'Fomento à pesquisa é investimento, não gasto.', 'Mais um congresso, mais um café ruim.'],
      en: ["Paper accepted! Six months of waiting paid off.", "{hours} hours in the lab and still no result.", "Science is ten percent eureka and ninety percent spreadsheets.", "The {tool} decided not to cooperate today.", "Defended my thesis! Now I am officially exhausted.", "Research funding is an investment, not an expense.", "Being a {job} in {city} means explaining your work at every family lunch.", "Another conference, another bad coffee."]
    },
    circle: ['science', 'education', 'health', 'tech', 'engineering']
  },
  engineering: {
    pt: 'Engenharia e Arquitetura', en: 'Engineering and Architecture',
    schedule: 'office',
    complaints: ['O cliente aprovou o projeto e mudou tudo depois.', 'Visita de obra no sol do meio-dia.', 'Prefeitura não aprova a planta nunca.', 'Orçamento estourado e a culpa é do engenheiro.', 'Responsabilidade técnica pesa mais que o salário.', 'Planta impressa errada na véspera.'],
    slang: ['ART', 'memorial descritivo', 'cronograma', 'medição', 'planta baixa', 'cálculo estrutural', 'as built', 'vistoria', 'orçamento', 'projeto executivo'],
    tools: ['software de desenho técnico', 'trena a laser', 'estação total', 'capacete', 'prancheta', 'calculadora científica', 'escalímetro'],
    posts: {
      pt: ['Projeto aprovado! Agora é obra.', 'Vida de {job} em {city}: {complaint}', '{hours} horas revisando {slang}.', 'Meu {tool} é meu melhor amigo nessa vida.', 'Ver a obra pronta é a melhor parte.', 'Não, eu não faço reforma de graça pro primo.', 'Visita técnica com chuva. Bota e paciência.', 'Cálculo fechou de primeira. Milagre.'],
      en: ["Project approved! Now we build.", "{hours} hours reviewing technical drawings.", "My {tool} is my best friend.", "Seeing the building finished is the best part.", "No, I will not redesign my cousin's kitchen for free.", "Site visit in the rain. Boots and patience.", "Being a {job} in {city} means half desk, half dust.", "The calculation checked out on the first try. A miracle."]
    },
    circle: ['engineering', 'construction', 'tech', 'energy', 'realestate']
  },
  religion: {
    pt: 'Religião', en: 'Religion',
    schedule: 'flex',
    complaints: ['Mais trabalho que gente pra ajudar.', 'O telhado do templo precisa de reforma e não tem verba.', 'Atendo gente até tarde da noite.', 'Muita gente sofrendo e pouco tempo pra todos.', 'Folga mesmo, quase nunca.', 'Preconceito ainda existe e cansa.'],
    slang: ['culto', 'missa', 'gira', 'célula', 'retiro', 'comunhão', 'oferta', 'bênção', 'irmandade', 'oração'],
    tools: ['livro sagrado', 'microfone', 'instrumento musical', 'vela', 'guia de orações', 'cadeiras de plástico'],
    posts: {
      pt: ['Que a paz esteja com todos nesta semana.', 'Vida de {job} em {city}: {complaint}', 'Casa cheia hoje. Gratidão.', '{hours} horas de atendimento espiritual. Coração cheio.', 'Fé que move, amor que acolhe.', 'Campanha de doação de alimentos aberta. Contamos com vocês.', 'Respeito a todas as crenças.', 'Domingo é dia de encontro.'],
      en: ["May peace be with everyone this week.", "Full house today. Grateful.", "{hours} hours listening to people today. Full heart.", "Faith that moves, love that welcomes.", "Food donation drive is open. We count on you.", "Respect for every belief.", "Being a {job} in {city} means you never really clock out.", "Sunday is a day of gathering."]
    },
    circle: ['religion', 'social', 'cleaning', 'agro', 'arts']
  },
  energy: {
    pt: 'Energia e Mineração', en: 'Energy and Mining',
    schedule: 'shift',
    complaints: ['Quinze dias embarcado longe da família.', 'Chamado de emergência na tempestade.', 'Poeira de minério até no pensamento.', 'Escala pesada e risco alto.', 'Todo mundo culpa o eletricista quando falta luz.', 'Alojamento lotado e comida repetida.'],
    slang: ['embarque', 'desembarque', 'turno de doze', 'subestação', 'poço', 'linha viva', 'religação', 'minério', 'cava', 'parada de manutenção'],
    tools: ['detector de tensão', 'cinto de segurança', 'capacete com lanterna', 'multímetro', 'luva isolante', 'macacão antichama', 'escada de fibra'],
    posts: {
      pt: ['Embarcado de novo. Até daqui a catorze dias.', 'Vida de {job} em {city}: {complaint}', 'Religamos o bairro inteiro debaixo de chuva.', '{hours} horas de turno e o {tool} sempre do lado.', 'Segurança em primeiro lugar, sempre.', 'Desembarquei! Churrasco com a família.', 'Quem traz a luz pra sua casa somos nós.', 'Parada de manutenção. Semana longa.'],
      en: ["Back offshore. See you in fourteen days.", "We restored power to the whole neighborhood in the rain.", "{hours} hour shift and the {tool} is always by my side.", "Safety first, always.", "Back on land! Barbecue with the family.", "We are the ones bringing light to your home.", "Being a {job} near {city} means long rotations.", "Maintenance shutdown. Long week ahead."]
    },
    circle: ['energy', 'engineering', 'industry', 'construction']
  },
  auto: {
    pt: 'Automotivo e Reparos', en: 'Auto Repair',
    schedule: 'office',
    complaints: ['Cliente acha que o barulho vai sumir sozinho.', 'Peça encomendada demorou duas semanas.', 'Graxa que não sai da mão nem com sabão.', 'Pediram orçamento e foram fazer em outro lugar.', 'Carro velho cheio de gambiarra do dono anterior.', 'Calor dentro da oficina insuportável.'],
    slang: ['retífica', 'cabeçote', 'embreagem', 'injeção', 'alinhamento', 'funilaria', 'scanner', 'troca de óleo', 'gambiarra', 'revisão'],
    tools: ['chave de roda', 'macaco hidráulico', 'scanner automotivo', 'jogo de soquetes', 'elevador automotivo', 'compressor', 'lixadeira'],
    posts: {
      pt: ['Achei o barulho que três oficinas não acharam.', 'Vida de {job} em {city}: {complaint}', '{hours} horas debaixo de carro hoje.', 'Meu {tool} merece aposentadoria, mas ainda trabalha.', 'Revisão em dia salva vida, gente.', 'Carro saiu daqui zerado. Orgulho.', 'Mão suja, consciência limpa.', 'Fila de {slang} até sexta.'],
      en: ["Found the noise that three other shops could not.", "{hours} hours under cars today.", "My {tool} deserves retirement, but it keeps working.", "Keep up with maintenance, it saves lives.", "That car left here like new. Proud.", "Dirty hands, clean conscience.", "Being a {job} in {city} means everyone is your client.", "Booked solid until Friday."]
    },
    circle: ['auto', 'logistics', 'delivery', 'industry', 'construction']
  },
  fashion: {
    pt: 'Moda e Têxtil', en: 'Fashion and Textile',
    schedule: 'early',
    complaints: ['Peça paga por unidade a centavos.', 'Coleção atrasou e o desfile não espera.', 'Máquina de costura emperrou no meio do lote.', 'Costas doendo de tanto ficar curvada.', 'Cliente quer roupa sob medida com preço de loja popular.', 'Tecido chegou com defeito.'],
    slang: ['coleção', 'molde', 'lote', 'facção', 'prova de roupa', 'caimento', 'aviamentos', 'overloque', 'peça piloto', 'tendência'],
    tools: ['máquina de costura', 'tesoura de alfaiate', 'fita métrica', 'giz de alfaiate', 'manequim', 'overloque', 'ferro de passar'],
    posts: {
      pt: ['Coleção nova pronta! Noites em claro valeram.', 'Vida de {job} em {city}: {complaint}', '{hours} horas na máquina e o lote saiu.', 'Minha {tool} é herança da minha avó.', 'Roupa bem feita dura uma vida.', 'Prova de roupa hoje. Ficou perfeito.', 'Moda também é trabalho, e muito.', 'Semana de {slang}, café e linha.'],
      en: ["New collection ready! The sleepless nights were worth it.", "{hours} hours at the machine and the batch is done.", "My {tool} was my grandmother's.", "Well made clothes last a lifetime.", "Fitting today. It came out perfect.", "Fashion is work too, a lot of it.", "Being a {job} in {city} means thread everywhere, even in the bed.", "Fabric arrived damaged. Back to square one."]
    },
    circle: ['fashion', 'beauty', 'arts', 'retail', 'industry']
  },
  telecom: {
    pt: 'Telecomunicações', en: 'Telecommunications',
    schedule: 'field',
    complaints: ['Cliente sem internet acha que a culpa é pessoal.', 'Subi em poste na chuva de novo.', 'Meta de atendimento impossível.', 'Roteiro com quinze visitas num dia.', 'Fio cortado por obra da prefeitura.', 'Script de atendimento que ninguém aguenta.'],
    slang: ['OS', 'fibra', 'sinal', 'poste', 'ONU', 'reparo', 'TMA', 'script', 'chamado', 'instalação'],
    tools: ['fusionadora', 'escada', 'alicate de crimpar', 'medidor de potência', 'headset', 'cinto de escalada', 'testador de cabo'],
    posts: {
      pt: ['Doze {slang} fechadas hoje. Recorde.', 'Vida de {job} em {city}: {complaint}', '{hours} horas de atendimento e a garganta seca.', 'Meu {tool} e eu contra o mundo.', 'Já desligou e ligou o roteador? Sério, funciona.', 'Fibra instalada, família feliz assistindo série.', 'Poste alto, coração firme.', 'Bairro inteiro sem sinal. Lá vou eu.'],
      en: ["Closed twelve work orders today. Record.", "{hours} hours on the phone and my throat is dry.", "Me and my {tool} against the world.", "Did you try turning the router off and on? Seriously, it works.", "Fiber installed, happy family binge watching.", "Tall pole, steady heart.", "Being a {job} in {city} means everyone needs you right now.", "Whole neighborhood offline. Here I go."]
    },
    circle: ['telecom', 'tech', 'energy', 'delivery', 'admin']
  },
  realestate: {
    pt: 'Imobiliário', en: 'Real Estate',
    schedule: 'retail',
    complaints: ['Mostrei o apartamento seis vezes e ninguém fechou.', 'Comissão dividida em quatro.', 'Proprietário quer preço de mansão por um quitinete.', 'Condômino reclamando do barulho às onze da noite.', 'Financiamento negado na última hora.', 'Final de semana todo em plantão de vendas.'],
    slang: ['comissão', 'plantão de vendas', 'captação', 'escritura', 'financiamento', 'permuta', 'condomínio', 'IPTU', 'visita', 'lançamento'],
    tools: ['chaveiro de imóveis', 'pasta de contratos', 'celular', 'trena a laser', 'placa de vende-se', 'carro'],
    posts: {
      pt: ['Chave entregue! Mais uma família realizando o sonho.', 'Vida de {job} em {city}: {complaint}', '{hours} horas de {slang} no sábado.', 'Imóvel novo na carteira, chama que eu mostro.', 'Escritura assinada. Comemora!', 'Assembleia de condomínio é esporte radical.', 'O mercado em {city} tá aquecido.', 'Visita às oito da noite. Corretor não tem horário.'],
      en: ["Keys delivered! Another family's dream come true.", "{hours} hours at the sales stand on a Saturday.", "New listing, message me for a showing.", "Deed signed. Celebrate!", "Condo meetings are an extreme sport.", "The market in {city} is heating up.", "Showing at eight pm. Agents have no schedule.", "Being a {job} in {city} means everyone asks you for prices."]
    },
    circle: ['realestate', 'finance', 'law', 'engineering', 'construction']
  },
  admin: {
    pt: 'Administração e Escritório', en: 'Business and Office',
    schedule: 'office',
    complaints: ['Mais um e-mail com cópia pra empresa inteira.', 'Reunião que podia ser uma mensagem.', 'A impressora travou no dia do relatório.', 'Chefe pediu urgente às cinco e cinquenta.', 'Ônibus lotado pra bater ponto às oito.', 'Ar-condicionado no polo norte do escritório.'],
    slang: ['reunião de alinhamento', 'planilha', 'bater ponto', 'feedback', 'relatório', 'KPI', 'demanda', 'follow-up', 'urgente', 'escopo'],
    tools: ['planilha', 'impressora', 'agenda', 'crachá', 'grampeador', 'notebook', 'headset'],
    posts: {
      pt: ['Sextou! Caixa de entrada zerada.', 'Vida de {job} em {city}: {complaint}', '{hours} horas de {slang} e nada decidido.', 'A {tool} do escritório tem vontade própria.', 'Segunda-feira de novo, como assim?', 'Café da firma é ruim, mas é de graça.', 'Hoje entreguei tudo antes do prazo. Anotem.', 'Feedback positivo do chefe. Print pra posteridade.'],
      en: ["Friday! Inbox zero.", "{hours} hours of meetings and nothing decided.", "The office {tool} has a mind of its own.", "Monday again? How?", "Office coffee is terrible, but free.", "Delivered everything before the deadline today. Write that down.", "Being a {job} in {city} means two hours of commute for eight of work.", "Good feedback from the boss. Screenshot for posterity."]
    },
    circle: ['admin', 'finance', 'tech', 'law', 'retail']
  },
  social: {
    pt: 'Assistência Social e Comunidade', en: 'Social and Community Work',
    schedule: 'office',
    complaints: ['Demanda enorme e equipe pequena.', 'Projeto bonito sem verba pra continuar.', 'Burocracia atrasando quem mais precisa.', 'Levo os casos pra casa na cabeça.', 'Edital renovado só por seis meses.', 'Ninguém vê o trabalho de base.'],
    slang: ['território', 'acolhimento', 'visita domiciliar', 'rede de proteção', 'cadastro único', 'escuta', 'vulnerabilidade', 'encaminhamento', 'mutirão', 'base'],
    tools: ['prancheta', 'ficha de cadastro', 'celular de plantão', 'cesta básica', 'mapa do território', 'agenda'],
    posts: {
      pt: ['Mutirão no bairro hoje. Comunidade unida é outra coisa.', 'Vida de {job} em {city}: {complaint}', '{hours} horas de {slang} e o coração apertado.', 'Pequenas vitórias também contam.', 'Arrecadação de agasalhos aberta. Bora ajudar.', 'Ninguém solta a mão de ninguém.', 'Escutar também é cuidar.', 'Hoje uma família saiu da fila de espera. Valeu o mês.'],
      en: ["Neighborhood task force today. A united community is something else.", "{hours} hours of home visits and a heavy heart.", "Small victories count too.", "Winter clothing drive is open. Let's help.", "Nobody gets left behind.", "Listening is also a form of care.", "A family got off the waiting list today. Worth the whole month.", "Being a {job} in {city} means you see what others ignore."]
    },
    circle: ['social', 'religion', 'health', 'education', 'public']
  },
  retired: {
    pt: 'Aposentadoria', en: 'Retirement',
    schedule: 'flex',
    complaints: ['A aposentadoria não acompanha o preço do remédio.', 'Fila do banco pra fazer prova de vida.', 'Neto só liga quando quer alguma coisa.', 'Joelho prevê chuva melhor que a previsão do tempo.', 'Passei a vida trabalhando e agora o dinheiro não dá.', 'Tudo agora é pelo celular.'],
    slang: ['prova de vida', 'benefício', 'pensão', 'feira de quinta', 'baile da terceira idade', 'dominó na praça', 'consulta', 'netos', 'caminhada', 'novela'],
    tools: ['óculos de leitura', 'rádio de pilha', 'tabuleiro de dominó', 'carrinho de feira', 'remédio da semana', 'celular de tela grande'],
    posts: {
      pt: ['Bom dia, grupo! Café passado e caminhada feita.', 'Vida de {job} em {city}: {complaint}', 'Ganhei no {slang} de novo. Ninguém me segura.', 'Hoje tem {slang}. Já separei a roupa.', 'Netos vêm no domingo. Bolo no forno.', 'Trabalhei quarenta anos pra descansar e vivo ocupado(a).', 'Alguém sabe mexer nesse {tool}?', 'Saúde é o que importa. O resto a gente ajeita.'],
      en: ["Good morning, everyone! Coffee made and walk done.", "Won at dominoes again. Nobody can stop me.", "Grandkids are coming on Sunday. Cake in the oven.", "Worked forty years to rest and I am busier than ever.", "Does anyone know how to work this {tool}?", "Health is what matters. The rest we figure out.", "Being retired in {city} means the bank line is my social life.", "Prices at the market are scary these days."]
    },
    circle: ['retired', 'religion', 'agro', 'health', 'cleaning']
  }
};
// One row per occupation: 'id|título pt|title en|sector|isco major group 1..9 or 0 for armed forces|salary|edu'
// edu: 0 none, 1 fundamental, 2 médio, 3 técnico, 4 superior, 5 pós
export const OCCUPATIONS = `
medico_clinico|Médico(a) Clínico(a) Geral|General Practitioner|health|2|18000|5
medico_cirurgiao|Cirurgião(ã) Geral|Surgeon|health|2|28000|5
medico_pediatra|Pediatra|Pediatrician|health|2|20000|5
medico_cardiologista|Cardiologista|Cardiologist|health|2|26000|5
medico_psiquiatra|Psiquiatra|Psychiatrist|health|2|24000|5
medico_anestesista|Anestesiologista|Anesthesiologist|health|2|30000|5
medico_ginecologista|Ginecologista e Obstetra|Obstetrician Gynecologist|health|2|24000|5
medico_ortopedista|Ortopedista|Orthopedist|health|2|26000|5
medico_dermatologista|Dermatologista|Dermatologist|health|2|25000|5
medico_emergencista|Médico(a) Emergencista|Emergency Physician|health|2|22000|5
medico_familia|Médico(a) de Família|Family Physician|health|2|19000|5
medico_residente|Médico(a) Residente|Medical Resident|health|2|7500|4
nurse|Enfermeiro(a)|Nurse|health|2|6200|4
enfermeiro_uti|Enfermeiro(a) de UTI|ICU Nurse|health|2|7500|5
enfermeiro_obstetra|Enfermeiro(a) Obstetra|Nurse Midwife|health|2|7200|5
tecnico_enfermagem|Técnico(a) de Enfermagem|Nursing Technician|health|3|3300|3
auxiliar_enfermagem|Auxiliar de Enfermagem|Nursing Assistant|health|3|2600|3
dentista|Cirurgião(ã)-Dentista|Dentist|health|2|8500|4
ortodontista|Ortodontista|Orthodontist|health|2|14000|5
auxiliar_saude_bucal|Auxiliar de Saúde Bucal|Dental Assistant|health|3|2200|3
protetico|Técnico(a) em Prótese Dentária|Dental Technician|health|3|3200|3
farmaceutico|Farmacêutico(a)|Pharmacist|health|2|6500|4
balconista_farmacia|Balconista de Farmácia|Pharmacy Clerk|health|5|2100|2
fisioterapeuta|Fisioterapeuta|Physical Therapist|health|2|4800|4
fonoaudiologo|Fonoaudiólogo(a)|Speech Therapist|health|2|4800|4
nutricionista|Nutricionista|Nutritionist|health|2|4500|4
psicologo|Psicólogo(a)|Psychologist|health|2|5000|4
terapeuta_ocupacional|Terapeuta Ocupacional|Occupational Therapist|health|2|4500|4
biomedico|Biomédico(a)|Biomedical Scientist|health|2|5200|4
tecnico_radiologia|Técnico(a) em Radiologia|Radiology Technician|health|3|3800|3
tecnico_laboratorio_clinico|Técnico(a) de Laboratório Clínico|Clinical Lab Technician|health|3|2900|3
socorrista|Socorrista de Ambulância|Paramedic|health|3|3400|3
condutor_ambulancia|Condutor(a) de Ambulância|Ambulance Driver|health|8|2900|2
agente_comunitario_saude|Agente Comunitário(a) de Saúde|Community Health Agent|health|3|2400|2
veterinario|Médico(a)-Veterinário(a)|Veterinarian|health|2|6500|4
auxiliar_veterinario|Auxiliar Veterinário(a)|Veterinary Assistant|health|5|2000|2
optometrista|Optometrista|Optometrist|health|3|3800|3
instrumentador_cirurgico|Instrumentador(a) Cirúrgico(a)|Surgical Technologist|health|3|3200|3
recepcionista_clinica|Recepcionista de Clínica|Clinic Receptionist|health|4|2000|2
doula|Doula|Doula|health|5|2800|2
cuidador_idosos|Cuidador(a) de Idosos|Elderly Caregiver|health|5|2200|2
maqueiro|Maqueiro(a)|Hospital Porter|health|9|1900|2
professor_infantil|Professor(a) de Educação Infantil|Preschool Teacher|education|2|3800|4
professor_fundamental|Professor(a) do Ensino Fundamental|Elementary School Teacher|education|2|4200|4
professor_medio|Professor(a) do Ensino Médio|High School Teacher|education|2|4800|4
professor_universitario|Professor(a) Universitário(a)|University Professor|education|2|14000|5
professor_substituto|Professor(a) Substituto(a)|Substitute Teacher|education|2|3000|4
professor_cursinho|Professor(a) de Cursinho|Exam Prep Teacher|education|2|5500|4
professor_idiomas|Professor(a) de Idiomas|Language Teacher|education|2|3500|4
professor_particular|Professor(a) Particular|Private Tutor|education|2|2800|4
tutor_ead|Tutor(a) de Ensino a Distância|Online Course Tutor|education|2|2500|4
professor_educacao_fisica|Professor(a) de Educação Física|Physical Education Teacher|education|2|4300|4
professor_musica|Professor(a) de Música|Music Teacher|education|2|3200|4
professor_tecnico|Professor(a) de Curso Técnico|Vocational Instructor|education|2|5000|4
coordenador_pedagogico|Coordenador(a) Pedagógico(a)|Pedagogical Coordinator|education|1|6500|5
diretor_escola|Diretor(a) de Escola|School Principal|education|1|8500|5
auxiliar_classe|Auxiliar de Classe|Teaching Assistant|education|5|1900|2
inspetor_alunos|Inspetor(a) de Alunos|School Monitor|education|5|2000|2
merendeiro|Merendeiro(a)|School Cook|education|5|1900|1
psicopedagogo|Psicopedagogo(a)|Educational Psychologist|education|2|4500|5
interprete_libras|Intérprete de Libras|Sign Language Interpreter|education|2|3800|4
bibliotecario|Bibliotecário(a)|Librarian|education|2|4500|4
secretario_escolar|Secretário(a) Escolar|School Secretary|education|4|2600|2
monitor_transporte_escolar|Monitor(a) de Transporte Escolar|School Bus Monitor|education|5|1800|2
motorista_escolar|Motorista de Transporte Escolar|School Van Driver|education|8|3200|2
software_dev|Desenvolvedor(a) de Software|Software Developer|tech|2|9000|4
dev_junior|Desenvolvedor(a) Júnior|Junior Developer|tech|2|4500|4
dev_senior|Desenvolvedor(a) Sênior|Senior Developer|tech|2|16000|4
dev_frontend|Desenvolvedor(a) Front-end|Front-end Developer|tech|2|8500|4
dev_mobile|Desenvolvedor(a) Mobile|Mobile Developer|tech|2|9500|4
dev_freelancer|Desenvolvedor(a) Web Autônomo(a)|Freelance Web Developer|tech|2|5500|4
devops|Engenheiro(a) DevOps|DevOps Engineer|tech|2|13000|4
cientista_dados|Cientista de Dados|Data Scientist|tech|2|12000|5
engenheiro_ml|Engenheiro(a) de Aprendizado de Máquina|Machine Learning Engineer|tech|2|15000|5
analista_dados|Analista de Dados|Data Analyst|tech|2|7500|4
analista_qa|Analista de Testes|QA Analyst|tech|2|6500|4
ux_designer|Designer de Experiência do Usuário|UX Designer|tech|2|8000|4
product_manager|Gerente de Produto|Product Manager|tech|1|15000|4
scrum_master|Agilista|Scrum Master|tech|2|11000|4
suporte_ti|Técnico(a) de Suporte de TI|IT Support Technician|tech|3|3200|3
analista_infra|Analista de Infraestrutura|Infrastructure Analyst|tech|2|7000|4
seguranca_informacao|Analista de Segurança da Informação|Information Security Analyst|tech|2|14000|4
dba|Administrador(a) de Banco de Dados|Database Administrator|tech|2|11000|4
tech_lead|Líder Técnico(a)|Tech Lead|tech|2|20000|4
cto|Diretor(a) de Tecnologia|Chief Technology Officer|tech|1|35000|5
tecnico_informatica|Técnico(a) em Manutenção de Computadores|Computer Repair Technician|tech|7|2600|3
game_dev|Desenvolvedor(a) de Jogos|Game Developer|tech|2|7000|4
analista_sistemas|Analista de Sistemas|Systems Analyst|tech|2|8000|4
fundador_startup|Fundador(a) de Startup|Startup Founder|tech|1|12000|4
bancario|Bancário(a)|Bank Teller|finance|4|4200|4
gerente_agencia|Gerente de Agência Bancária|Bank Branch Manager|finance|1|12000|4
gerente_contas|Gerente de Contas|Account Manager|finance|3|8000|4
analista_financeiro|Analista Financeiro(a)|Financial Analyst|finance|2|7000|4
contador|Contador(a)|Accountant|finance|2|6500|4
auxiliar_contabil|Auxiliar Contábil|Bookkeeping Clerk|finance|4|2600|3
auditor|Auditor(a)|Auditor|finance|2|9500|4
economista|Economista|Economist|finance|2|10000|5
analista_investimentos|Analista de Investimentos|Investment Analyst|finance|2|13000|4
assessor_investimentos|Assessor(a) de Investimentos|Investment Advisor|finance|3|9000|4
trader|Operador(a) de Mesa|Trader|finance|3|15000|4
atuario|Atuário(a)|Actuary|finance|2|12000|4
analista_credito|Analista de Crédito|Credit Analyst|finance|3|5500|4
corretor_seguros|Corretor(a) de Seguros|Insurance Broker|finance|3|5500|2
operador_cobranca|Operador(a) de Cobrança|Collections Agent|finance|4|1900|2
tesoureiro|Tesoureiro(a)|Treasurer|finance|2|6000|4
controller|Controller|Financial Controller|finance|1|16000|5
cfo|Diretor(a) Financeiro(a)|Chief Financial Officer|finance|1|40000|5
correspondente_bancario|Correspondente Bancário(a)|Banking Agent|finance|4|2200|2
planejador_financeiro|Planejador(a) Financeiro(a)|Financial Planner|finance|2|8500|4
analista_fiscal|Analista Fiscal|Tax Analyst|finance|2|6000|4
perito_contabil|Perito(a) Contábil|Forensic Accountant|finance|2|9000|5
consultor_consignado|Consultor(a) de Crédito Consignado|Payroll Loan Consultant|finance|3|3000|2
advogado|Advogado(a)|Lawyer|law|2|7500|4
advogado_trabalhista|Advogado(a) Trabalhista|Labor Lawyer|law|2|7000|4
advogado_criminalista|Advogado(a) Criminalista|Criminal Defense Lawyer|law|2|9000|4
advogado_tributarista|Advogado(a) Tributarista|Tax Lawyer|law|2|14000|5
advogado_familia|Advogado(a) de Família|Family Lawyer|law|2|6500|4
advogado_socio|Sócio(a) de Escritório de Advocacia|Law Firm Partner|law|1|30000|5
advogado_correspondente|Advogado(a) Correspondente|Freelance Court Lawyer|law|2|4000|4
assistente_juridico|Assistente Jurídico(a)|Paralegal|law|3|3000|4
juiz|Juiz(a) de Direito|Judge|law|2|35000|5
desembargador|Desembargador(a)|Appellate Judge|law|2|41000|5
promotor|Promotor(a) de Justiça|Public Prosecutor|law|2|34000|5
defensor_publico|Defensor(a) Público(a)|Public Defender|law|2|28000|5
procurador|Procurador(a)|State Attorney|law|2|30000|5
tabeliao|Tabelião(ã)|Notary|law|2|45000|5
escrevente_cartorio|Escrevente de Cartório|Notary Clerk|law|4|3500|2
oficial_justica|Oficial de Justiça|Court Bailiff|law|3|12000|4
analista_judiciario|Analista Judiciário(a)|Court Analyst|law|2|14000|4
tecnico_judiciario|Técnico(a) Judiciário(a)|Court Clerk|law|4|9000|2
mediador|Mediador(a) de Conflitos|Mediator|law|2|5000|4
despachante|Despachante Documentalista|Document Expediter|law|4|3500|2
servidor_municipal|Assistente Administrativo(a) Municipal|Municipal Clerk|public|4|3200|2
analista_federal|Analista do Serviço Público Federal|Federal Civil Analyst|public|2|13000|4
auditor_fiscal|Auditor(a)-Fiscal da Receita|Tax Auditor|public|2|25000|4
fiscal_municipal|Fiscal de Posturas|Municipal Inspector|public|3|6000|4
fiscal_sanitario|Fiscal da Vigilância Sanitária|Health Inspector|public|3|7000|4
agente_transito|Agente de Trânsito|Traffic Agent|public|5|4000|2
carteiro|Carteiro(a)|Mail Carrier|public|4|2900|2
diplomata|Diplomata|Diplomat|public|2|22000|5
oficial_chancelaria|Oficial de Chancelaria|Chancery Officer|public|2|9000|4
vereador|Vereador(a)|City Councilor|public|1|18000|2
prefeito|Prefeito(a)|Mayor|public|1|25000|4
deputado_estadual|Deputado(a) Estadual|State Legislator|public|1|33000|4
assessor_parlamentar|Assessor(a) Parlamentar|Legislative Aide|public|2|9000|4
recenseador|Recenseador(a)|Census Taker|public|4|1800|2
tecnico_seguro_social|Técnico(a) do Seguro Social|Social Security Technician|public|4|8000|2
agente_endemias|Agente de Combate às Endemias|Disease Control Agent|public|3|2400|2
atendente_servico_publico|Atendente de Central de Serviços Públicos|Public Service Desk Clerk|public|4|2400|2
gestor_publico|Gestor(a) de Políticas Públicas|Public Policy Manager|public|1|15000|5
conselheiro_tutelar|Conselheiro(a) Tutelar|Child Protection Councilor|public|3|4500|2
sepultador|Sepultador(a)|Gravedigger|public|9|2400|1
estatistico_publico|Analista de Instituto de Estatística|Government Statistician|public|2|12000|4
policial_militar|Soldado(a) da Polícia Militar|Military Police Officer|security|5|5200|2
sargento_pm|Sargento da Polícia Militar|Police Sergeant|security|5|7500|2
delegado|Delegado(a) de Polícia|Police Chief Inspector|security|1|22000|4
investigador_policia|Investigador(a) de Polícia|Police Investigator|security|3|9500|4
escrivao_policia|Escrivão(ã) de Polícia|Police Clerk|security|3|9500|4
policial_federal|Agente de Polícia Federal|Federal Police Agent|security|3|14500|4
policial_rodoviario|Policial Rodoviário(a) Federal|Highway Patrol Officer|security|5|12000|4
perito_criminal|Perito(a) Criminal|Forensic Expert|security|2|15000|4
bombeiro|Bombeiro(a) Militar|Firefighter|security|5|5800|2
bombeiro_civil|Bombeiro(a) Civil|Fire Brigade Member|security|5|2600|3
guarda_municipal|Guarda Civil Municipal|Municipal Guard|security|5|3800|2
policial_penal|Policial Penal|Corrections Officer|security|5|5500|2
agente_socioeducativo|Agente Socioeducativo(a)|Juvenile Detention Officer|security|5|4000|2
vigilante|Vigilante|Security Guard|security|5|2500|2
porteiro|Porteiro(a)|Doorman|security|9|2100|2
seguranca_eventos|Segurança de Eventos|Event Security|security|5|1900|2
vigia_noturno|Vigia Noturno(a)|Night Watchman|security|9|2000|1
operador_monitoramento|Operador(a) de Videomonitoramento|CCTV Operator|security|4|2300|2
seguranca_pessoal|Segurança Pessoal|Bodyguard|security|5|5000|2
soldado_exercito|Soldado do Exército|Army Private|military|0|2100|2
cabo_exercito|Cabo do Exército|Army Corporal|military|0|2800|2
sargento_exercito|Sargento do Exército|Army Sergeant|military|0|5500|2
subtenente|Subtenente|Warrant Officer|military|0|8500|2
tenente|Tenente|Lieutenant|military|0|9000|4
capitao|Capitão(ã)|Captain|military|0|11500|4
major|Major|Major|military|0|14000|5
coronel|Coronel|Colonel|military|0|18000|5
general|General|General|military|0|30000|5
marinheiro|Marinheiro(a)|Navy Seaman|military|0|3000|2
fuzileiro_naval|Fuzileiro(a) Naval|Marine|military|0|3200|2
oficial_marinha|Capitão(ã)-Tenente da Marinha|Navy Lieutenant|military|0|11500|4
sargento_aeronautica|Sargento da Aeronáutica|Air Force Sergeant|military|0|5500|3
piloto_militar|Piloto(a) da Força Aérea|Air Force Pilot|military|0|14000|4
medico_militar|Médico(a) Militar|Military Physician|military|0|16000|5
taifeiro|Taifeiro(a)|Military Steward|military|0|2900|2
pedreiro|Pedreiro(a)|Bricklayer|construction|7|3200|1
servente_obra|Servente de Obras|Construction Laborer|construction|9|2000|1
mestre_obras|Mestre de Obras|Construction Foreman|construction|3|5500|2
eletricista|Eletricista Predial|Electrician|construction|7|3500|3
encanador|Encanador(a)|Plumber|construction|7|3300|2
pintor_obra|Pintor(a) de Obras|House Painter|construction|7|2800|1
carpinteiro|Carpinteiro(a)|Carpenter|construction|7|3000|1
armador_ferragem|Armador(a) de Ferragens|Rebar Worker|construction|7|2800|1
azulejista|Azulejista|Tile Setter|construction|7|3000|1
gesseiro|Gesseiro(a)|Plasterer|construction|7|3200|1
serralheiro|Serralheiro(a)|Metalworker|construction|7|3200|2
vidraceiro|Vidraceiro(a)|Glazier|construction|7|2800|2
operador_retroescavadeira|Operador(a) de Retroescavadeira|Backhoe Operator|construction|8|4000|2
operador_guindaste|Operador(a) de Guindaste|Crane Operator|construction|8|6500|3
marmorista|Marmorista|Stonemason|construction|7|2900|1
impermeabilizador|Impermeabilizador(a)|Waterproofer|construction|7|2700|1
telhadista|Telhadista|Roofer|construction|7|2800|1
apontador_obra|Apontador(a) de Obra|Site Timekeeper|construction|4|2600|2
almoxarife_obra|Almoxarife de Obra|Site Storekeeper|construction|4|2600|2
faz_tudo|Faz-Tudo (pequenos reparos)|Handyman|construction|7|3000|1
calceteiro|Calceteiro(a)|Paver|construction|7|2400|1
montador_andaime|Montador(a) de Andaimes|Scaffolder|construction|7|2700|1
instalador_drywall|Instalador(a) de Drywall|Drywall Installer|construction|7|3000|1
instalador_ar_condicionado|Instalador(a) de Ar-Condicionado|HVAC Installer|construction|7|3500|3
poceiro|Poceiro(a)|Well Digger|construction|9|2500|0
operador_producao|Operador(a) de Produção|Production Operator|industry|8|2400|2
metalurgico|Metalúrgico(a)|Metalworker|industry|7|3200|2
soldador|Soldador(a)|Welder|industry|7|3500|3
torneiro_mecanico|Torneiro(a) Mecânico(a)|Machinist|industry|7|4200|3
ferramenteiro|Ferramenteiro(a)|Toolmaker|industry|7|5000|3
montador_linha|Montador(a) de Linha|Assembly Line Worker|industry|8|2600|2
operador_empilhadeira|Operador(a) de Empilhadeira|Forklift Operator|industry|8|2800|2
auxiliar_producao|Auxiliar de Produção|Production Helper|industry|9|1900|1
supervisor_producao|Supervisor(a) de Produção|Production Supervisor|industry|3|6500|3
tecnico_seguranca_trabalho|Técnico(a) de Segurança do Trabalho|Occupational Safety Technician|industry|3|4200|3
inspetor_qualidade|Inspetor(a) de Qualidade|Quality Inspector|industry|3|3500|3
mecanico_industrial|Mecânico(a) de Manutenção Industrial|Industrial Maintenance Mechanic|industry|7|4500|3
eletricista_industrial|Eletricista Industrial|Industrial Electrician|industry|7|4800|3
operador_cnc|Operador(a) de Máquina CNC|CNC Operator|industry|8|3800|3
quimico_industrial|Químico(a) Industrial|Industrial Chemist|industry|2|7500|4
caldeireiro|Caldeireiro(a)|Boilermaker|industry|7|4000|3
operador_caldeira|Operador(a) de Caldeira|Boiler Operator|industry|8|3500|3
pintor_industrial|Pintor(a) Industrial|Industrial Painter|industry|7|2900|2
gerente_fabrica|Gerente de Fábrica|Plant Manager|industry|1|22000|4
embalador|Embalador(a)|Packer|industry|9|1800|1
tecnico_plasticos|Técnico(a) em Plásticos|Plastics Technician|industry|3|3200|3
operador_grafica|Operador(a) de Impressão Gráfica|Print Press Operator|industry|7|3000|2
marceneiro|Marceneiro(a)|Cabinetmaker|industry|7|3500|1
operador_abatedouro|Operador(a) de Frigorífico|Meatpacking Worker|industry|8|2300|1
tecnico_alimentos|Técnico(a) em Alimentos|Food Technologist|industry|3|3600|3
vidreiro|Vidreiro(a) Industrial|Glassworker|industry|7|2900|2
produtor_rural|Produtor(a) Rural|Farmer|agro|6|5500|2
agricultor_familiar|Agricultor(a) Familiar|Smallholder Farmer|agro|6|2200|1
trabalhador_rural|Trabalhador(a) Rural|Farmhand|agro|9|1900|1
trabalhador_rural_temporario|Trabalhador(a) Rural Temporário(a)|Seasonal Farm Worker|agro|9|1700|0
vaqueiro|Vaqueiro(a)|Cowhand|agro|6|2200|1
tratorista|Tratorista|Tractor Driver|agro|8|3200|2
operador_colheitadeira|Operador(a) de Colheitadeira|Combine Operator|agro|8|5000|2
agronomo|Engenheiro(a) Agrônomo(a)|Agronomist|agro|2|11000|4
tecnico_agricola|Técnico(a) Agrícola|Agricultural Technician|agro|3|4200|3
zootecnista|Zootecnista|Animal Scientist|agro|2|7500|4
pescador_artesanal|Pescador(a) Artesanal|Artisanal Fisher|agro|6|1900|1
pescador_industrial|Pescador(a) Embarcado(a)|Commercial Fisher|agro|6|3000|1
marisqueiro|Marisqueiro(a)|Shellfish Gatherer|agro|6|1600|0
piscicultor|Piscicultor(a)|Fish Farmer|agro|6|3500|2
apicultor|Apicultor(a)|Beekeeper|agro|6|2800|1
cafeicultor|Cafeicultor(a)|Coffee Grower|agro|6|6000|2
horticultor|Horticultor(a)|Vegetable Grower|agro|6|2600|1
seringueiro|Seringueiro(a)|Rubber Tapper|agro|6|1700|0
extrativista|Extrativista de Castanha e Açaí|Forest Products Gatherer|agro|6|1700|0
ordenhador|Ordenhador(a)|Milker|agro|6|2000|1
inseminador|Inseminador(a) Pecuário(a)|Livestock Inseminator|agro|3|3500|3
avicultor|Avicultor(a)|Poultry Farmer|agro|6|3800|2
pecuarista|Pecuarista|Cattle Rancher|agro|1|18000|4
caseiro_sitio|Caseiro(a) de Sítio|Farm Caretaker|agro|9|1900|1
piloto_drone_agricola|Piloto(a) de Drone Agrícola|Agricultural Drone Pilot|agro|3|4500|3
viveirista|Viveirista|Plant Nursery Grower|agro|6|2400|1
cortador_cana|Cortador(a) de Cana|Sugarcane Cutter|agro|9|1900|0
cozinheiro|Cozinheiro(a)|Cook|food|5|2700|1
chef|Chef de Cozinha|Head Chef|food|3|9000|4
sous_chef|Subchefe de Cozinha|Sous Chef|food|3|5500|3
auxiliar_cozinha|Auxiliar de Cozinha|Kitchen Assistant|food|9|1900|1
garcom|Garçom / Garçonete|Waiter|food|5|2200|2
barista|Barista|Barista|food|5|2000|2
bartender|Bartender|Bartender|food|5|2600|2
pizzaiolo|Pizzaiolo(a)|Pizza Maker|food|5|2900|1
confeiteiro|Confeiteiro(a)|Pastry Cook|food|7|2800|2
padeiro|Padeiro(a)|Baker|food|7|2500|1
churrasqueiro|Churrasqueiro(a)|Grill Cook|food|5|2800|1
sushiman|Sushiman / Sushiwoman|Sushi Chef|food|5|3500|1
chapeiro|Chapeiro(a)|Griddle Cook|food|5|2000|1
atendente_lanchonete|Atendente de Lanchonete|Fast Food Attendant|food|5|1700|2
maitre|Maître|Head Waiter|food|5|4500|2
sommelier|Sommelier|Sommelier|food|5|6000|3
dono_restaurante|Dono(a) de Restaurante|Restaurant Owner|food|1|9000|2
dono_boteco|Dono(a) de Boteco|Bar Owner|food|1|5000|1
marmiteiro|Cozinheiro(a) de Marmitas|Home Meal Cook|food|5|2500|1
salgadeiro|Salgadeiro(a)|Savory Snack Maker|food|7|2200|1
boleiro|Boleiro(a) Caseiro(a)|Home Cake Maker|food|7|3000|1
dono_food_truck|Dono(a) de Food Truck|Food Truck Owner|food|1|5000|2
lavador_pratos|Lavador(a) de Pratos|Dishwasher|food|9|1700|1
quituteira|Baiana de Acarajé|Acaraje Street Cook|food|5|2400|1
pipoqueiro|Pipoqueiro(a)|Popcorn Vendor|food|5|1800|1
vendedor_loja|Vendedor(a) de Loja|Store Salesperson|retail|5|2200|2
operador_caixa|Operador(a) de Caixa|Cashier|retail|5|1800|2
repositor|Repositor(a) de Mercadorias|Stock Clerk|retail|9|1750|2
gerente_loja|Gerente de Loja|Store Manager|retail|1|5500|2
representante_comercial|Representante Comercial|Sales Representative|retail|3|6500|2
promotor_vendas|Promotor(a) de Vendas|Sales Promoter|retail|5|2000|2
acougueiro|Açougueiro(a)|Butcher|retail|7|2600|1
feirante|Feirante|Street Market Vendor|retail|5|2800|1
camelo|Camelô|Street Stall Vendor|retail|5|2000|1
ambulante|Vendedor(a) Ambulante|Street Vendor|retail|9|1800|1
dono_mercadinho|Dono(a) de Mercadinho|Corner Store Owner|retail|1|6000|2
empacotador|Empacotador(a)|Bagger|retail|9|1600|2
atendente_padaria|Atendente de Padaria|Bakery Clerk|retail|5|1750|2
vendedor_carros|Vendedor(a) de Veículos|Car Salesperson|retail|5|5500|2
vendedor_eletro|Vendedor(a) de Eletrodomésticos|Appliance Salesperson|retail|5|2800|2
revendedor_cosmeticos|Revendedor(a) de Cosméticos por Catálogo|Catalog Cosmetics Reseller|retail|5|1600|2
lojista_online|Lojista Online|Online Shop Owner|retail|5|4500|2
comprador|Comprador(a)|Purchasing Agent|retail|3|6500|4
visual_merchandiser|Visual Merchandiser|Visual Merchandiser|retail|3|3800|4
florista|Florista|Florist|retail|5|2200|1
livreiro|Livreiro(a)|Bookseller|retail|5|2400|2
joalheiro|Joalheiro(a)|Jeweler|retail|7|4000|2
sacoleiro|Sacoleiro(a)|Suitcase Trader|retail|5|2000|1
vendedor_praia|Vendedor(a) de Praia|Beach Vendor|retail|9|1900|1
fiscal_loja|Fiscal de Prevenção de Perdas|Loss Prevention Officer|retail|5|2100|2
dono_loja_bairro|Dono(a) de Loja de Bairro|Neighborhood Shop Owner|retail|1|5000|2
caminhoneiro|Motorista de Caminhão|Truck Driver|logistics|8|5500|2
caminhoneiro_autonomo|Caminhoneiro(a) Autônomo(a)|Owner Operator Trucker|logistics|8|7000|1
motorista_onibus|Motorista de Ônibus|Bus Driver|logistics|8|4200|2
cobrador_onibus|Cobrador(a) de Ônibus|Bus Conductor|logistics|5|2300|2
motorista_van|Motorista de Van|Van Driver|logistics|8|3200|2
motorista_particular|Motorista Particular|Private Driver|logistics|8|3500|2
taxista|Taxista|Taxi Driver|logistics|8|3800|2
conferente|Conferente de Carga|Cargo Checker|logistics|4|2400|2
auxiliar_logistica|Auxiliar de Logística|Logistics Assistant|logistics|4|2000|2
estoquista|Estoquista|Warehouse Clerk|logistics|4|2000|2
almoxarife|Almoxarife|Storekeeper|logistics|4|2600|2
analista_logistica|Analista de Logística|Logistics Analyst|logistics|2|5000|4
coordenador_logistica|Coordenador(a) de Logística|Logistics Coordinator|logistics|1|9000|4
maquinista|Maquinista de Trem|Train Engineer|logistics|8|7500|3
operador_metro|Operador(a) de Trem Metropolitano|Subway Operator|logistics|8|7000|3
piloto_aviao|Piloto(a) de Avião Comercial|Airline Pilot|logistics|3|22000|4
comissario_bordo|Comissário(a) de Bordo|Flight Attendant|logistics|5|5500|2
controlador_trafego_aereo|Controlador(a) de Tráfego Aéreo|Air Traffic Controller|logistics|3|15000|4
estivador|Estivador(a)|Dockworker|logistics|9|4500|1
operador_portuario|Operador(a) Portuário(a)|Port Equipment Operator|logistics|8|5000|2
agente_aeroporto|Agente de Aeroporto|Airport Agent|logistics|4|2600|2
marinheiro_mercante|Marinheiro(a) Mercante|Merchant Seaman|logistics|8|7000|3
ajudante_carga|Ajudante de Carga|Loader|logistics|9|1800|1
barqueiro|Barqueiro(a)|Boatman|logistics|8|2200|1
despachante_aduaneiro|Despachante Aduaneiro(a)|Customs Broker|logistics|3|8000|4
motoboy|Motoboy Entregador(a)|Motorcycle Courier|delivery|8|2800|2
entregador_bike|Entregador(a) de Bicicleta|Bike Courier|delivery|9|1900|1
motorista_app|Motorista de Aplicativo|Rideshare Driver|delivery|8|3800|2
mototaxista|Mototaxista|Motorcycle Taxi Driver|delivery|8|2600|1
motofretista|Motofretista|Motorcycle Freight Courier|delivery|8|3200|2
freteiro|Freteiro(a)|Moving Van Driver|delivery|8|3500|1
montador_moveis|Montador(a) de Móveis|Furniture Assembler|delivery|7|2800|1
separador_pedidos|Separador(a) de Pedidos por Aplicativo|App Grocery Shopper|delivery|9|1900|2
entregador_gas|Entregador(a) de Gás|Gas Cylinder Delivery|delivery|9|2200|1
entregador_agua|Entregador(a) de Galão de Água|Water Jug Delivery|delivery|9|2000|1
guardador_carros|Guardador(a) de Carros|Informal Parking Attendant|delivery|9|1500|0
chapa|Chapa (carga e descarga)|Freelance Unloader|delivery|9|1800|0
entregador_carro|Entregador(a) de Carro por Aplicativo|App Delivery Driver|delivery|8|3000|2
microtarefas|Trabalhador(a) de Microtarefas Online|Online Microtask Worker|delivery|4|1500|2
passeador_caes|Passeador(a) de Cães|Dog Walker|delivery|5|2200|2
cabeleireiro|Cabeleireiro(a)|Hairdresser|beauty|5|3200|2
barbeiro|Barbeiro(a)|Barber|beauty|5|3000|2
manicure|Manicure Autônoma|Freelance Manicurist|beauty|5|2200|2
manicure_salao|Manicure de Salão|Salon Manicurist|beauty|5|2000|2
esteticista|Esteticista|Esthetician|beauty|5|3200|3
maquiador|Maquiador(a)|Makeup Artist|beauty|5|3200|2
depilador|Depilador(a)|Waxing Specialist|beauty|5|2200|2
designer_sobrancelhas|Designer de Sobrancelhas|Brow Designer|beauty|5|2800|2
trancista|Trancista|Braider|beauty|5|2600|1
lash_designer|Extensionista de Cílios|Lash Technician|beauty|5|2800|2
massoterapeuta|Massoterapeuta|Massage Therapist|beauty|3|3000|3
podologo|Podólogo(a)|Podiatry Technician|beauty|3|3200|3
dono_salao|Dono(a) de Salão de Beleza|Salon Owner|beauty|1|6500|2
tatuador|Tatuador(a)|Tattoo Artist|beauty|7|4500|2
colorista|Colorista Capilar|Hair Colorist|beauty|5|3800|2
terapeuta_capilar|Terapeuta Capilar|Trichology Therapist|beauty|3|3500|3
ator|Ator / Atriz|Actor|arts|2|3500|4
musico|Músico(a)|Musician|arts|2|3200|2
cantor_bar|Cantor(a) de Barzinho|Bar Singer|arts|2|2600|2
dj|DJ|DJ|arts|2|3500|2
produtor_musical|Produtor(a) Musical|Music Producer|arts|2|5000|2
escritor|Escritor(a)|Writer|arts|2|3000|4
jornalista|Jornalista|Journalist|arts|2|6500|4
reporter_tv|Repórter de TV|TV Reporter|arts|2|8000|4
editor_video|Editor(a) de Vídeo|Video Editor|arts|3|5000|3
fotografo|Fotógrafo(a)|Photographer|arts|3|4000|3
designer_grafico|Designer Gráfico(a)|Graphic Designer|arts|2|4500|4
ilustrador|Ilustrador(a)|Illustrator|arts|2|3800|4
animador|Animador(a) 2D e 3D|Animator|arts|2|5500|4
roteirista|Roteirista|Screenwriter|arts|2|6000|4
diretor_cinema|Diretor(a) de Cinema|Film Director|arts|2|12000|4
cinegrafista|Cinegrafista|Camera Operator|arts|3|4500|3
influenciador|Influenciador(a) Digital de Nicho|Small Influencer|arts|3|2500|2
streamer|Streamer|Streamer|arts|3|2200|2
criador_videos|Criador(a) de Vídeos Online|Online Video Creator|arts|3|2800|2
podcaster|Podcaster|Podcaster|arts|3|2000|4
artista_plastico|Artista Plástico(a)|Visual Artist|arts|2|2800|4
artesao|Artesão / Artesã|Artisan|arts|7|1900|1
palhaco|Palhaço(a)|Clown|arts|3|2200|1
artista_circo|Artista de Circo|Circus Performer|arts|3|2500|1
artista_semaforo|Artista de Semáforo|Traffic Light Performer|arts|9|1400|1
bailarino|Bailarino(a)|Dancer|arts|2|3200|3
professor_danca|Professor(a) de Dança|Dance Instructor|arts|3|2800|2
locutor_radio|Locutor(a) de Rádio|Radio Host|arts|3|4000|2
apresentador_tv|Apresentador(a) de TV|TV Host|arts|2|15000|4
social_media|Social Media|Social Media Manager|arts|3|3800|4
revisor_textos|Revisor(a) de Textos|Proofreader|arts|2|3500|4
tradutor|Tradutor(a)|Translator|arts|2|5000|4
publicitario|Publicitário(a)|Advertising Professional|arts|2|7000|4
redator|Redator(a)|Copywriter|arts|2|5500|4
ritmista|Ritmista de Escola de Samba|Samba School Percussionist|arts|3|1800|1
repentista|Repentista|Improvised Verse Singer|arts|3|1800|1
cordelista|Cordelista|Cordel Poet|arts|2|1700|2
tecnico_som|Técnico(a) de Som|Sound Technician|arts|3|3500|3
iluminador|Iluminador(a) Cênico(a)|Lighting Technician|arts|3|3500|3
produtor_eventos|Produtor(a) de Eventos|Event Producer|arts|3|5000|4
cenografo|Cenógrafo(a)|Set Designer|arts|2|4500|4
curador|Curador(a) de Arte|Art Curator|arts|2|7000|5
quadrinista|Quadrinista|Comic Artist|arts|2|2800|2
grafiteiro|Grafiteiro(a)|Mural Artist|arts|2|2500|1
assessor_imprensa|Assessor(a) de Imprensa|Press Officer|arts|2|6000|4
dublador|Dublador(a)|Voice Actor|arts|2|4500|2
mestre_cerimonias|Mestre de Cerimônias|Master of Ceremonies|arts|3|3500|2
jogador_futebol_elite|Jogador(a) de Futebol da Série Principal|Top Division Footballer|sports|3|45000|2
jogador_futebol_acesso|Jogador(a) de Futebol de Divisão de Acesso|Lower Division Footballer|sports|3|4000|2
atleta_profissional|Atleta Profissional|Professional Athlete|sports|3|9000|2
atleta_amador|Atleta com Bolsa Esportiva|Sponsored Amateur Athlete|sports|3|2500|2
personal_trainer|Personal Trainer|Personal Trainer|sports|3|4500|4
instrutor_academia|Instrutor(a) de Academia|Gym Instructor|sports|3|2600|4
tecnico_futebol|Técnico(a) de Futebol|Football Coach|sports|3|9000|4
preparador_fisico|Preparador(a) Físico(a)|Strength Coach|sports|3|7000|4
arbitro|Árbitro(a)|Referee|sports|3|4000|2
professor_natacao|Professor(a) de Natação|Swimming Instructor|sports|3|3000|4
instrutor_lutas|Instrutor(a) de Artes Marciais|Martial Arts Instructor|sports|3|3000|2
surfista|Surfista Profissional|Pro Surfer|sports|3|3500|2
instrutor_surf|Instrutor(a) de Surfe|Surf Instructor|sports|3|2800|2
guarda_vidas|Guarda-Vidas|Lifeguard|sports|5|3000|2
fisioterapeuta_esportivo|Fisioterapeuta Esportivo(a)|Sports Physiotherapist|sports|2|7000|5
roupeiro|Roupeiro(a) de Clube|Kit Manager|sports|9|2200|1
olheiro|Olheiro(a) de Talentos|Talent Scout|sports|3|4500|2
skatista|Skatista Profissional|Pro Skateboarder|sports|3|2500|2
atleta_esports|Atleta de Esportes Eletrônicos|Esports Player|sports|3|4000|2
instrutor_yoga|Instrutor(a) de Yoga|Yoga Instructor|sports|3|3500|3
instrutor_pilates|Instrutor(a) de Pilates|Pilates Instructor|sports|3|3800|4
mestre_capoeira|Mestre de Capoeira|Capoeira Master|sports|3|2500|1
joquei|Jóquei|Jockey|sports|3|4000|1
treinador_corrida|Treinador(a) de Corrida|Running Coach|sports|3|3800|4
recepcionista_hotel|Recepcionista de Hotel|Hotel Receptionist|tourism|4|2200|2
camareiro|Camareiro(a)|Housekeeper|tourism|9|1900|1
gerente_hotel|Gerente de Hotel|Hotel Manager|tourism|1|9000|4
guia_turismo|Guia de Turismo|Tour Guide|tourism|5|3200|3
agente_viagens|Agente de Viagens|Travel Agent|tourism|4|3000|2
dono_pousada|Dono(a) de Pousada|Inn Owner|tourism|1|6500|2
mensageiro|Mensageiro(a) de Hotel|Bellhop|tourism|9|1800|2
concierge|Concierge|Concierge|tourism|4|3500|2
recreador|Recreador(a)|Recreation Leader|tourism|5|2200|2
animador_resort|Animador(a) de Resort|Resort Entertainer|tourism|5|2400|2
condutor_ecoturismo|Condutor(a) de Ecoturismo|Eco Tour Leader|tourism|5|2800|2
bugueiro|Bugueiro(a)|Dune Buggy Driver|tourism|8|2600|1
jangadeiro|Jangadeiro(a)|Raft Boatman|tourism|6|2000|0
anfitriao_temporada|Anfitrião(ã) de Hospedagem por Temporada|Short Stay Host|tourism|5|4000|2
cerimonialista|Cerimonialista|Wedding Planner|tourism|3|4500|2
governanta_hotel|Governanta de Hotel|Executive Housekeeper|tourism|5|3800|2
gari|Gari|Street Sweeper|cleaning|9|2200|1
coletor_lixo|Coletor(a) de Lixo|Garbage Collector|cleaning|9|2300|1
diarista|Diarista|Day Cleaner|cleaning|9|2600|1
trabalhador_domestico|Trabalhador(a) Doméstico(a)|Domestic Worker|cleaning|9|1900|1
auxiliar_limpeza|Auxiliar de Limpeza|Janitor|cleaning|9|1800|1
zelador|Zelador(a)|Building Caretaker|cleaning|5|2400|2
jardineiro|Jardineiro(a)|Gardener|cleaning|6|2300|1
catador|Catador(a) de Recicláveis|Waste Picker|cleaning|9|1300|0
lavadeira|Lavadeiro(a)|Laundry Worker|cleaning|9|1600|0
passadeira|Passadeiro(a)|Ironing Worker|cleaning|9|1700|0
baba|Babá|Nanny|cleaning|5|2300|1
limpador_fachadas|Limpador(a) de Fachadas|Facade Cleaner|cleaning|9|3000|1
dedetizador|Dedetizador(a)|Pest Control Technician|cleaning|7|2500|2
desentupidor|Desentupidor(a)|Drain Cleaner|cleaning|7|2800|1
piscineiro|Piscineiro(a)|Pool Cleaner|cleaning|9|2600|1
encarregado_limpeza|Encarregado(a) de Limpeza|Cleaning Supervisor|cleaning|5|2800|2
cozinheiro_domestico|Cozinheiro(a) Doméstico(a)|Household Cook|cleaning|5|2400|1
cooperado_reciclagem|Cooperado(a) de Reciclagem|Recycling Cooperative Member|cleaning|9|1700|1
pesquisador|Pesquisador(a)|Researcher|science|2|9500|5
pos_doc|Pesquisador(a) de Pós-Doutorado|Postdoctoral Researcher|science|2|9000|5
bolsista_doutorado|Pesquisador(a) Bolsista de Doutorado|PhD Research Fellow|science|2|3100|5
biologo|Biólogo(a)|Biologist|science|2|5500|4
quimico|Químico(a)|Chemist|science|2|6500|4
fisico|Físico(a)|Physicist|science|2|9000|5
matematico|Matemático(a)|Mathematician|science|2|8500|5
estatistico|Estatístico(a)|Statistician|science|2|8000|4
geologo|Geólogo(a)|Geologist|science|2|11000|4
oceanografo|Oceanógrafo(a)|Oceanographer|science|2|6500|4
astronomo|Astrônomo(a)|Astronomer|science|2|10000|5
historiador|Historiador(a)|Historian|science|2|4500|4
arqueologo|Arqueólogo(a)|Archaeologist|science|2|5000|5
antropologo|Antropólogo(a)|Anthropologist|science|2|5500|5
sociologo|Sociólogo(a)|Sociologist|science|2|5000|4
meteorologista|Meteorologista|Meteorologist|science|2|8000|4
tecnico_laboratorio|Técnico(a) de Laboratório de Pesquisa|Research Lab Technician|science|3|3200|3
bioinformata|Bioinformata|Bioinformatician|science|2|10000|5
museologo|Museólogo(a)|Museologist|science|2|4500|4
geografo|Geógrafo(a)|Geographer|science|2|5000|4
cientista_alimentos|Cientista de Alimentos|Food Scientist|science|2|7000|4
filosofo|Filósofo(a) Pesquisador(a)|Philosophy Researcher|science|2|4800|5
engenheiro_civil|Engenheiro(a) Civil|Civil Engineer|engineering|2|9000|4
engenheiro_eletricista|Engenheiro(a) Eletricista|Electrical Engineer|engineering|2|10000|4
engenheiro_mecanico|Engenheiro(a) Mecânico(a)|Mechanical Engineer|engineering|2|10000|4
engenheiro_producao|Engenheiro(a) de Produção|Industrial Engineer|engineering|2|9500|4
engenheiro_quimico|Engenheiro(a) Químico(a)|Chemical Engineer|engineering|2|11000|4
engenheiro_ambiental|Engenheiro(a) Ambiental|Environmental Engineer|engineering|2|8000|4
engenheiro_naval|Engenheiro(a) Naval|Naval Engineer|engineering|2|12000|4
engenheiro_aeronautico|Engenheiro(a) Aeronáutico(a)|Aeronautical Engineer|engineering|2|14000|4
engenheiro_seguranca|Engenheiro(a) de Segurança do Trabalho|Safety Engineer|engineering|2|10000|5
engenheiro_biomedico|Engenheiro(a) Biomédico(a)|Biomedical Engineer|engineering|2|9000|4
engenheiro_agrimensor|Engenheiro(a) Agrimensor(a)|Surveying Engineer|engineering|2|7500|4
engenheiro_telecom|Engenheiro(a) de Telecomunicações|Telecom Engineer|engineering|2|11000|4
arquiteto|Arquiteto(a)|Architect|engineering|2|7500|4
urbanista|Urbanista|Urban Planner|engineering|2|8000|5
paisagista|Paisagista|Landscape Architect|engineering|2|5000|4
designer_interiores|Designer de Interiores|Interior Designer|engineering|2|5500|4
topografo|Topógrafo(a)|Surveyor|engineering|3|4000|3
desenhista_projetista|Desenhista Projetista|Drafter|engineering|3|3800|3
tecnico_edificacoes|Técnico(a) em Edificações|Building Technician|engineering|3|3500|3
tecnico_eletrotecnica|Técnico(a) em Eletrotécnica|Electrotechnical Technician|engineering|3|3800|3
orcamentista|Orçamentista de Obras|Construction Estimator|engineering|3|5000|3
pastor|Pastor(a) Evangélico(a)|Evangelical Pastor|religion|2|4500|2
padre|Padre|Catholic Priest|religion|2|3500|5
religioso_consagrado|Religioso(a) Consagrado(a)|Consecrated Religious|religion|2|1600|4
lideranca_matriz_africana|Liderança Religiosa de Matriz Africana|Afro-Brazilian Religious Leader|religion|2|2200|1
rabino|Rabino(a)|Rabbi|religion|2|9000|5
lider_islamico|Líder Religioso(a) Islâmico(a)|Islamic Religious Leader|religion|2|4000|4
dirigente_espirita|Dirigente de Centro Espírita|Spiritist Center Leader|religion|2|1800|2
missionario|Missionário(a)|Missionary|religion|2|2500|2
diacono|Diácono / Diaconisa|Deacon|religion|3|1800|2
sacristao|Sacristão / Sacristã|Sexton|religion|9|1800|1
ministro_louvor|Ministro(a) de Louvor|Worship Leader|religion|3|2400|2
catequista|Catequista|Catechist|religion|3|1600|2
capelao|Capelão / Capelã Hospitalar|Hospital Chaplain|religion|2|4500|4
monge_budista|Monge / Monja Budista|Buddhist Monk|religion|2|1600|4
lider_indigena|Liderança Espiritual Indígena|Indigenous Spiritual Leader|religion|2|1700|0
eletricista_rede|Eletricista de Rede de Distribuição|Power Line Electrician|energy|7|4800|3
leiturista|Leiturista|Meter Reader|energy|9|2300|2
operador_usina|Operador(a) de Usina|Power Plant Operator|energy|3|7500|3
operador_subestacao|Operador(a) de Subestação|Substation Operator|energy|3|6000|3
engenheiro_petroleo|Engenheiro(a) de Petróleo|Petroleum Engineer|energy|2|20000|4
tecnico_offshore|Técnico(a) de Operação Offshore|Offshore Operations Technician|energy|3|12000|3
mineiro|Mineiro(a) de Subsolo|Underground Miner|energy|8|4500|1
operador_caminhao_mina|Operador(a) de Caminhão Fora de Estrada|Mine Haul Truck Operator|energy|8|6500|2
engenheiro_minas|Engenheiro(a) de Minas|Mining Engineer|energy|2|14000|4
instalador_solar|Instalador(a) de Placas Solares|Solar Panel Installer|energy|7|3500|3
tecnico_eolica|Técnico(a) de Parque Eólico|Wind Turbine Technician|energy|3|5500|3
geofisico|Geofísico(a)|Geophysicist|energy|2|15000|5
operador_eta|Operador(a) de Estação de Tratamento de Água|Water Treatment Operator|energy|3|4000|3
soldador_dutos|Soldador(a) de Dutos|Pipeline Welder|energy|7|7000|3
mergulhador_profissional|Mergulhador(a) Profissional|Commercial Diver|energy|7|9000|3
mecanico|Mecânico(a) de Automóveis|Car Mechanic|auto|7|3500|3
eletricista_automotivo|Eletricista Automotivo(a)|Auto Electrician|auto|7|3500|3
funileiro|Funileiro(a)|Panel Beater|auto|7|3200|1
pintor_automotivo|Pintor(a) Automotivo(a)|Car Painter|auto|7|3200|1
borracheiro|Borracheiro(a)|Tire Repairer|auto|7|2200|1
frentista|Frentista|Gas Station Attendant|auto|5|2100|2
lavador_carros|Lavador(a) de Carros|Car Washer|auto|9|1800|1
martelinho_ouro|Reparador(a) de Amassados|Paintless Dent Repairer|auto|7|4000|1
retificador_motores|Retificador(a) de Motores|Engine Rebuilder|auto|7|3800|3
mecanico_motos|Mecânico(a) de Motos|Motorcycle Mechanic|auto|7|2900|2
mecanico_diesel|Mecânico(a) de Motores a Diesel|Diesel Mechanic|auto|7|4500|3
vistoriador_veicular|Vistoriador(a) Veicular|Vehicle Inspector|auto|3|3000|2
vendedor_autopecas|Vendedor(a) de Autopeças|Auto Parts Salesperson|auto|5|2500|2
dono_oficina|Dono(a) de Oficina Mecânica|Repair Shop Owner|auto|1|7000|2
instrutor_autoescola|Instrutor(a) de Autoescola|Driving Instructor|auto|3|2800|2
alinhador|Alinhador(a) e Balanceador(a)|Wheel Alignment Technician|auto|7|2400|2
chaveiro|Chaveiro(a)|Locksmith|auto|7|2500|1
aplicador_pelicula|Aplicador(a) de Película|Window Tint Installer|auto|7|2300|1
bicicleteiro|Mecânico(a) de Bicicletas|Bicycle Mechanic|auto|7|2200|1
costureiro|Costureiro(a)|Seamstress|fashion|7|2200|1
costureiro_faccao|Costureiro(a) de Facção|Piecework Garment Sewer|fashion|8|1700|1
costureiro_reparos|Costureiro(a) de Ajustes|Alterations Tailor|fashion|7|2000|1
estilista|Estilista|Fashion Designer|fashion|2|6500|4
modelista|Modelista|Pattern Maker|fashion|7|5000|3
cortador_tecido|Cortador(a) de Tecidos|Fabric Cutter|fashion|7|2300|1
modelo|Modelo|Fashion Model|fashion|5|4000|2
alfaiate|Alfaiate|Tailor|fashion|7|3500|1
sapateiro|Sapateiro(a)|Shoemaker|fashion|7|2200|1
bordadeira|Bordadeiro(a)|Embroiderer|fashion|7|1800|1
rendeira|Rendeira|Lace Maker|fashion|7|1600|0
produtor_moda|Produtor(a) de Moda|Fashion Producer|fashion|3|4500|4
figurinista|Figurinista|Costume Designer|fashion|2|4500|4
consultor_imagem|Consultor(a) de Imagem|Image Consultant|fashion|3|5000|4
tecelao|Tecelão / Tecelã|Weaver|fashion|7|2200|1
revisor_tecido|Revisor(a) de Tecidos|Textile Inspector|fashion|7|1900|1
estampador|Estampador(a)|Textile Printer|fashion|7|2300|1
dono_brecho|Dono(a) de Brechó|Thrift Shop Owner|fashion|5|2800|2
instalador_internet|Instalador(a) de Internet|Internet Installer|telecom|7|2800|3
tecnico_telecom|Técnico(a) de Telecomunicações|Telecom Technician|telecom|3|3800|3
operador_telemarketing|Operador(a) de Telemarketing|Call Center Agent|telecom|4|1700|2
supervisor_call_center|Supervisor(a) de Central de Atendimento|Call Center Supervisor|telecom|3|3500|2
tecnico_celular|Técnico(a) de Celular|Phone Repair Technician|telecom|7|2600|2
analista_redes|Analista de Redes|Network Analyst|telecom|2|7000|4
cabista|Cabista|Cable Technician|telecom|7|2600|2
instalador_antenas|Instalador(a) de Antenas|Antenna Installer|telecom|7|2700|2
vendedor_planos|Vendedor(a) de Planos de Telefonia|Phone Plan Salesperson|telecom|5|2100|2
dono_provedor|Dono(a) de Provedor de Internet Local|Local ISP Owner|telecom|1|9000|3
tecnico_torres|Técnico(a) em Torres de Telecomunicação|Tower Technician|telecom|3|4000|3
radioamador_tecnico|Técnico(a) de Radiocomunicação|Radio Communications Technician|telecom|3|3600|3
corretor_imoveis|Corretor(a) de Imóveis|Real Estate Agent|realestate|3|6000|3
sindico_profissional|Síndico(a) Profissional|Professional Condo Manager|realestate|1|6500|2
administrador_condominio|Administrador(a) de Condomínios|Property Manager|realestate|1|5000|4
avaliador_imoveis|Avaliador(a) de Imóveis|Property Appraiser|realestate|3|7000|4
gerente_imobiliaria|Gerente de Imobiliária|Real Estate Office Manager|realestate|1|9000|4
captador_imoveis|Captador(a) de Imóveis|Listing Scout|realestate|5|3000|2
auxiliar_imobiliaria|Auxiliar Administrativo(a) de Imobiliária|Real Estate Office Assistant|realestate|4|2200|2
incorporador|Incorporador(a) Imobiliário(a)|Property Developer|realestate|1|30000|4
proprietario_aluguel|Proprietário(a) de Imóveis para Aluguel|Rental Property Owner|realestate|1|7000|2
vistoriador_imoveis|Vistoriador(a) de Imóveis|Property Inspector|realestate|3|2800|2
auxiliar_administrativo|Auxiliar Administrativo(a)|Administrative Assistant|admin|4|2300|2
assistente_administrativo|Assistente Administrativo(a)|Office Assistant|admin|4|2800|2
recepcionista|Recepcionista|Receptionist|admin|4|2000|2
secretario_executivo|Secretário(a) Executivo(a)|Executive Secretary|admin|4|4500|4
analista_rh|Analista de Recursos Humanos|HR Analyst|admin|2|5000|4
gerente_rh|Gerente de Recursos Humanos|HR Manager|admin|1|12000|4
recrutador|Recrutador(a)|Recruiter|admin|2|4500|4
analista_marketing|Analista de Marketing|Marketing Analyst|admin|2|6000|4
gerente_projetos|Gerente de Projetos|Project Manager|admin|1|13000|4
continuo|Contínuo(a)|Office Runner|admin|9|1600|2
analista_compras|Analista de Compras|Procurement Analyst|admin|2|5000|4
assistente_virtual|Assistente Virtual Autônomo(a)|Freelance Virtual Assistant|admin|4|2500|2
mei|Microempreendedor(a) Individual|Sole Proprietor|admin|5|3000|2
consultor_negocios|Consultor(a) Empresarial|Business Consultant|admin|2|10000|4
ceo|Diretor(a) Executivo(a)|Chief Executive Officer|admin|1|45000|5
gerente_comercial|Gerente Comercial|Sales Manager|admin|1|14000|4
pre_vendas|Representante de Pré-Vendas|Sales Development Rep|admin|3|3200|4
analista_sucesso_cliente|Analista de Sucesso do Cliente|Customer Success Analyst|admin|3|4500|4
digitador|Digitador(a)|Data Entry Clerk|admin|4|1700|2
arquivista|Arquivista|Archivist|admin|2|3200|4
administrador|Administrador(a)|Business Administrator|admin|2|7000|4
jovem_aprendiz|Jovem Aprendiz|Youth Apprentice|admin|4|900|2
gerente_operacoes|Gerente de Operações|Operations Manager|admin|1|15000|4
assistente_social|Assistente Social|Social Worker|social|2|5000|4
educador_social|Educador(a) Social|Social Educator|social|3|2600|2
coordenador_ong|Coordenador(a) de ONG|NGO Coordinator|social|1|5500|4
educador_abrigo|Educador(a) de Abrigo|Shelter Caregiver|social|5|2400|2
terapeuta_integrativo|Terapeuta Integrativo(a)|Integrative Therapist|social|3|3000|2
mentor_carreira|Mentor(a) de Carreira|Career Mentor|social|2|4500|4
dirigente_sindical|Dirigente Sindical|Union Leader|social|1|5000|2
lideranca_comunitaria|Liderança Comunitária|Community Leader|social|3|1800|1
agente_cultural|Agente Cultural|Cultural Agent|social|3|2200|2
agente_acolhimento_rua|Agente de Saúde e Acolhimento de Rua|Street Outreach Worker|social|3|2500|2
aposentado|Aposentado(a)|Retiree|retired|9|2600|2
aposentado_servidor|Aposentado(a) do Serviço Público|Retired Civil Servant|retired|4|9000|4
aposentado_rural|Aposentado(a) Rural|Retired Farmworker|retired|6|1600|0
pensionista|Pensionista|Survivor Pensioner|retired|9|1800|1
aposentado_militar|Militar da Reserva|Retired Military|retired|0|9500|2
`.trim().split('\n');
// Optional per occupation extras: id -> { slang?, complaints?, tools?, posts?, schedule? }
export const EXTRA = {
  nurse: { slang: ['SAE', 'curativo', 'acesso venoso', 'balanço hídrico'], complaints: ['Trinta pacientes pra uma enfermeira só.'], posts: { pt: ['Puncionei de primeira um acesso difícil. Pequenas glórias de {job}.'], en: ["Got a tough IV on the first try. Small victories of a {job}."] } },
  medico_clinico: { slang: ['anamnese', 'conduta', 'CID', 'receituário'], complaints: ['Consulta de dez minutos porque a agenda está lotada.'], tools: ['receituário', 'otoscópio'] },
  medico_residente: { schedule: 'plantao', complaints: ['Residência de oitenta horas semanais e bolsa congelada.', 'O staff sumiu e eu fiquei com o andar inteiro.'], slang: ['R1', 'staff', 'preceptor', 'visita'] },
  tecnico_enfermagem: { complaints: ['Dois empregos pra fechar o mês.', 'Escala 12x36 nos dois hospitais.'], slang: ['banho no leito', 'mudança de decúbito', 'medicação'] },
  socorrista: { schedule: 'plantao', slang: ['QTH', 'APH', 'prancha', 'colar cervical', 'vítima'], tools: ['prancha rígida', 'colar cervical', 'desfibrilador'], posts: { pt: ['Ocorrência atrás de ocorrência. Sirene no ouvido até dormindo.'], en: ["Call after call. I hear the siren even in my sleep."] } },
  dentista: { slang: ['canal', 'restauração', 'profilaxia', 'cárie'], tools: ['motor de alta rotação', 'sugador', 'espelho clínico'], complaints: ['Paciente com medo de dentista que me morde.'] },
  farmaceutico: { slang: ['dispensação', 'genérico', 'receita retida', 'farmacovigilância'], complaints: ['Cliente quer remédio controlado sem receita.'] },
  psicologo: { slang: ['setting', 'acolhimento', 'demanda', 'transferência'], complaints: ['Paciente desmarcou e eu não recebo pela sessão.'], posts: { pt: ['Lembrete de {job}: terapia não é luxo, é cuidado.'], en: ["Reminder from a {job}: therapy is not luxury, it is care."] } },
  veterinario: { slang: ['castração', 'vermífugo', 'tutor', 'plantão vet'], tools: ['focinheira', 'tosquiadeira'], posts: { pt: ['Hoje atendi um gato que me odeia pessoalmente. Amo minha profissão.'], en: ["Treated a cat today that hates me personally. Love my job."] } },
  agente_comunitario_saude: { schedule: 'field', slang: ['microárea', 'visita domiciliar', 'cadastro', 'UBS'], complaints: ['Sol na cabeça batendo de porta em porta.'] },
  cuidador_idosos: { schedule: 'plantao', complaints: ['A família some e eu viro a família.'], slang: ['fralda geriátrica', 'medicação do horário', 'banho assistido'] },
  professor_fundamental: { slang: ['tabuada', 'alfabetização', 'roda de leitura'], posts: { pt: ['Um aluno leu a primeira frase sozinho hoje. Chorei no banheiro.'], en: ["A student read their first sentence alone today. I cried in the bathroom."] } },
  professor_universitario: { schedule: 'flex', slang: ['orientando', 'lattes', 'TCC', 'banca', 'ementa'], complaints: ['Orientando sumiu e reapareceu na véspera da defesa.', 'Mais tempo preenchendo relatório que pesquisando.'] },
  professor_particular: { schedule: 'gig', complaints: ['Aluno cancelou em cima da hora e eu já estava no ônibus.'], posts: { pt: ['Aluno passou na prova! Missão de {job} cumprida.'], en: ["My student passed the exam! Tutor mission accomplished."] } },
  merendeiro: { schedule: 'early', slang: ['cardápio', 'merenda', 'repetição'], tools: ['panelão', 'concha', 'touca'] },
  interprete_libras: { slang: ['sinal', 'datilologia', 'surdo', 'acessibilidade'], posts: { pt: ['Acessibilidade não é favor, é direito.'], en: ["Accessibility is not a favor, it is a right."] } },
  software_dev: { slang: ['merge', 'commit', 'code review', 'stack'], complaints: ['O code review virou debate filosófico.'] },
  dev_junior: { complaints: ['Vaga júnior pedindo cinco anos de experiência.', 'Tenho medo de quebrar produção com um commit.'], posts: { pt: ['Primeiro pull request aprovado! Síndrome do impostor diminuiu um pouco.'], en: ["First pull request approved! Impostor syndrome slightly lower today."] } },
  suporte_ti: { slang: ['chamado', 'reiniciar', 'acesso remoto', 'senha expirada'], complaints: ['Já tentou desligar e ligar de novo? Ninguém tenta.'], schedule: 'office' },
  cientista_dados: { slang: ['modelo', 'dataset', 'overfitting', 'feature', 'pipeline'], tools: ['caderno interativo', 'cluster'] },
  ux_designer: { slang: ['protótipo', 'jornada', 'persona', 'teste de usabilidade', 'wireframe'], complaints: ['Mandaram aumentar a logo de novo.'] },
  fundador_startup: { complaints: ['Investidor quer crescimento de foguete com orçamento de bicicleta.', 'Sou CEO, RH e faxineiro(a) ao mesmo tempo.'], slang: ['rodada', 'pitch', 'tração', 'runway', 'pivotar'] },
  contador: { slang: ['SPED', 'DCTF', 'regime tributário', 'pró-labore'], complaints: ['Cliente manda a nota fiscal no último dia.'], posts: { pt: ['Abril chegou. Nos vemos em junho, família.'], en: ["Tax season is here. See you in June, family."] } },
  bancario: { slang: ['caixa', 'boca do caixa', 'meta de produto', 'abertura de conta'], complaints: ['Meta de vender seguro pra quem veio pagar boleto.'] },
  operador_cobranca: { schedule: 'office', complaints: ['Levo xingamento o dia inteiro por dívida que não é minha.'], slang: ['acordo', 'boleto', 'renegociação', 'discador'], tools: ['headset', 'discador automático'] },
  advogado: { slang: ['OAB', 'honorários de sucumbência', 'contestação', 'réplica'], posts: { pt: ['Ganhamos em primeira instância! Agora é esperar o recurso.'], en: ["We won at first instance! Now we wait for the appeal."] } },
  juiz: { slang: ['sentença', 'pauta', 'conclusos', 'gabinete'], complaints: ['Acervo de dez mil processos e uma equipe pequena.'], posts: { pt: ['Semana de pauta cheia. Que a justiça seja célere, ou ao menos possível.'], en: ["Packed docket this week. May justice be swift, or at least possible."] } },
  defensor_publico: { complaints: ['Atendo centenas de pessoas que não podem pagar e o orçamento é mínimo.'], slang: ['assistido', 'hipossuficiente', 'atendimento inicial'] },
  carteiro: { schedule: 'early', slang: ['distrito', 'objeto', 'aviso de chegada', 'giro'], tools: ['bolsa de carteiro', 'boné', 'protetor solar'], complaints: ['Cachorro bravo no mesmo portão há três anos.'] },
  agente_transito: { schedule: 'shift', complaints: ['Todo mundo acha que eu ganho comissão por multa.'], slang: ['autuação', 'bloqueio', 'blitz', 'fluxo'] },
  policial_militar: { slang: ['patrulhamento', 'abordagem', 'batalhão', 'COPOM'], posts: { pt: ['Fim de turno, farda no armário e filho no colo.'], en: ["Shift over, uniform in the locker, kid in my arms."] } },
  bombeiro: { schedule: 'plantao', slang: ['ocorrência', 'prontidão', 'salvamento', 'auto bomba'], tools: ['mangueira', 'roupa de aproximação', 'cilindro de ar'], posts: { pt: ['Gatinho resgatado da árvore. Missão importante também.'], en: ["Rescued a kitten from a tree. Important missions come in all sizes."] } },
  porteiro: { schedule: 'night', complaints: ['Morador esquece a chave e a culpa é minha.', 'Encomenda chegando a noite inteira.'], slang: ['interfone', 'encomenda', 'livro de visitas', 'garagem'], tools: ['interfone', 'monitor de câmeras', 'chaveiro geral'] },
  vigia_noturno: { schedule: 'night', complaints: ['Dormir de dia com a vizinhança em obra.'], posts: { pt: ['Três da manhã, rua deserta e o rádio de companhia.'], en: ["Three in the morning, empty street, radio for company."] } },
  soldado_exercito: { complaints: ['Serviço de guarda no frio de madrugada.'], slang: ['guarda', 'sentinela', 'xerife', 'baixa'] },
  pedreiro: { slang: ['traço', 'cimento e areia', 'levantar parede', 'assentar tijolo'], posts: { pt: ['Parede no prumo e no nível. Trabalho de {job} de verdade.'], en: ["Wall plumb and level. Real bricklayer work."] } },
  eletricista: { slang: ['disjuntor', 'fase e neutro', 'quadro de luz', 'curto'], tools: ['alicate amperímetro', 'chave de teste', 'fita isolante'], complaints: ['Gambiarra do eletricista anterior quase pegou fogo.'] },
  faz_tudo: { schedule: 'gig', complaints: ['Pediram pra trocar uma lâmpada e virou reforma do banheiro.'], tools: ['caixa de ferramentas', 'furadeira', 'escada'] },
  soldador: { slang: ['cordão', 'eletrodo', 'MIG', 'TIG', 'respingo'], tools: ['máscara de solda', 'eletrodo', 'avental de raspa'] },
  operador_producao: { schedule: 'night', complaints: ['Terceiro turno faz a gente viver ao contrário.'] },
  marceneiro: { schedule: 'early', slang: ['MDF', 'fita de borda', 'sob medida', 'esquadro'], tools: ['serra circular', 'tupia', 'esquadro'] },
  produtor_rural: { slang: ['financiamento da safra', 'insumo', 'talhão', 'saca'], complaints: ['Juros do custeio comendo o lucro.'] },
  pescador_artesanal: { schedule: 'early', slang: ['maré cheia', 'defeso', 'jangada', 'tarrafa', 'pesqueiro'], tools: ['tarrafa', 'canoa', 'anzol', 'samburá'], complaints: ['Período de defeso apertando o orçamento.'], posts: { pt: ['Saí antes do sol e voltei com a canoa cheia. Dia abençoado.'], en: ["Left before sunrise and came back with a full canoe. Blessed day."] } },
  vaqueiro: { slang: ['aboio', 'gibão', 'apartação', 'garrote'], tools: ['gibão de couro', 'laço', 'sela'] },
  trabalhador_rural_temporario: { complaints: ['Trabalho só na colheita e o resto do ano é incerto.', 'Caminhão de turma às quatro da manhã.'] },
  chef: { slang: ['brigada', 'emplatamento', 'ficha técnica', 'degustação'], complaints: ['Crítico de internet que pediu bem passado e reclamou de ressecado.'] },
  garcom: { slang: ['dez por cento', 'mesa doze', 'conta separada', 'saideira'], complaints: ['Mesa de vinte pessoas pedindo conta separada.'], tools: ['bandeja', 'comandeira', 'abridor'] },
  bartender: { schedule: 'night', slang: ['drinque da casa', 'shaker', 'dose', 'saideira'], tools: ['coqueteleira', 'dosador', 'socador'] },
  padeiro: { schedule: 'early', slang: ['fermentação', 'fornada', 'pão francês', 'massa madre'], posts: { pt: ['Quatro da manhã e o bairro inteiro cheirando a pão. Esse sou eu.'], en: ["Four am and the whole neighborhood smells like bread. That is me."] } },
  marmiteiro: { schedule: 'early', complaints: ['Gás subiu e não posso aumentar o preço da marmita.'], posts: { pt: ['Marmitas de hoje: feijoada! Encomendas até as dez.'], en: ["Today's lunch boxes: feijoada! Orders until ten."] } },
  operador_caixa: { complaints: ['Fila gigante e cliente perguntando o preço de cada item.', 'Banheiro só quando o fiscal libera.'], slang: ['sangria', 'estorno', 'troco', 'código do hortifruti'] },
  camelo: { schedule: 'retail', complaints: ['Fiscalização levou minha mercadoria.', 'Chuva acaba com a venda do dia.'], slang: ['banca', 'freguesia', 'ponto', 'na mão'], tools: ['banca desmontável', 'lona', 'pochete', 'maquininha'] },
  ambulante: { schedule: 'gig', complaints: ['Sol o dia inteiro e venda fraca.'], slang: ['isopor', 'trânsito parado', 'ponto bom'], tools: ['isopor', 'carrinho', 'guarda-sol'], posts: { pt: ['Água gelada, refrigerante e pipoca! Trânsito parado é dia de venda.'], en: ["Cold water and snacks! Traffic jams are good business days."] } },
  feirante: { schedule: 'early', slang: ['xepa', 'banca', 'freguesa', 'é dez real'], posts: { pt: ['Montei a banca às quatro. Xepa a partir do meio-dia!'], en: ["Set up the stall at four. Discounts after noon!"] } },
  caminhoneiro: { schedule: 'field', slang: ['trecho', 'carreta', 'posto de parada', 'balança'], complaints: ['Fiquei três dias esperando descarregar.'] },
  motorista_onibus: { schedule: 'early', complaints: ['Passageiro descontando o atraso em mim.'], slang: ['linha', 'ponto final', 'garagem', 'catraca'] },
  piloto_aviao: { schedule: 'shift', slang: ['checklist', 'pernoite', 'escala de voo', 'turbulência'], complaints: ['Fuso horário bagunçado de novo.'] },
  comissario_bordo: { slang: ['portas em automático', 'serviço de bordo', 'pernoite', 'cross-check'], posts: { pt: ['Três cidades num dia só. Nem sei onde acordei.'], en: ["Three cities in one day. Not sure where I woke up."] } },
  motoboy: { slang: ['corredor', 'baú', 'coleta', 'entrega expressa'], complaints: ['Motorista não dá seta e quase me derruba todo dia.'] },
  motorista_app: { slang: ['passageiro nota cinco', 'aceite', 'corrida longa', 'aeroporto'], complaints: ['Passageiro bateu a porta como se fosse geladeira.', 'Corrida de vinte minutos pagou quase nada.'], tools: ['carro alugado', 'suporte de celular', 'balinha pros passageiros'], posts: { pt: ['{hours} horas rodando por {city}. Conheço cada buraco.'], en: ["{hours} hours driving around {city}. I know every pothole."] } },
  entregador_bike: { complaints: ['Subida de dois quilômetros com a bag cheia.'], tools: ['bicicleta', 'bag térmica', 'câmara reserva'] },
  manicure: { schedule: 'gig', slang: ['francesinha', 'blindagem', 'alongamento', 'atendimento a domicílio'], complaints: ['Cliente pediu desconto depois de duas horas de alongamento.'], tools: ['alicate de cutícula', 'lixa', 'esmaltes', 'estufa'] },
  barbeiro: { slang: ['navalhado', 'pezinho', 'barba terapia', 'degradê'], posts: { pt: ['Degradê perfeito hoje. Cliente saiu se achando, e com razão.'], en: ["Perfect fade today. Client left feeling great, and rightly so."] } },
  trancista: { slang: ['box braids', 'nagô', 'fulani', 'jumbo'], complaints: ['Oito horas de trança e as mãos pedindo arrego.'], posts: { pt: ['Trança é ancestralidade e arte. Agenda aberta.'], en: ["Braids are ancestry and art. Booking open."] } },
  tatuador: { schedule: 'flex', slang: ['flash', 'sessão', 'traço fino', 'cobertura'], tools: ['máquina rotativa', 'biqueira', 'papel hectográfico'] },
  musico: { schedule: 'night', slang: ['gig', 'passagem de som', 'repertório', 'palco'], complaints: ['Tocar quatro horas e receber em cerveja não paga aluguel.'] },
  cantor_bar: { schedule: 'night', complaints: ['Pedem a mesma música toda noite.'], posts: { pt: ['Hoje tem voz e violão em {city}. Bora?'], en: ["Live acoustic set tonight in {city}. Coming?"] } },
  jornalista: { slang: ['lide', 'furo', 'pauta', 'off', 'fechamento'], complaints: ['Redação encolhendo e a cobertura aumentando.'] },
  influenciador: { schedule: 'gig', slang: ['publi', 'engajamento', 'stories', 'collab', 'permuta'], complaints: ['Querem divulgação em troca de um produto de cinco reais.', 'Alcance caiu pela metade do nada.'], tools: ['ring light', 'celular', 'tripé'], posts: { pt: ['Sou pequeno(a), mas meu público é de ouro. Obrigado(a) a vocês!'], en: ["My audience is small but golden. Thank you all!"] } },
  streamer: { schedule: 'night', slang: ['live', 'chat', 'inscritos', 'raid', 'clipe'], complaints: ['Live de seis horas com doze pessoas assistindo.'], tools: ['microfone', 'webcam', 'placa de captura'], posts: { pt: ['Live hoje às vinte e uma! Vem pro chat.'], en: ["Live tonight at nine! Join the chat."] } },
  artesao: { schedule: 'flex', slang: ['feirinha', 'encomenda', 'peça única', 'feito à mão'], tools: ['agulha de crochê', 'barbante', 'cola quente'] },
  artista_semaforo: { schedule: 'gig', complaints: ['Sinal fecha rápido demais pro número inteiro.'], tools: ['clavas', 'monociclo', 'nariz de palhaço'] },
  personal_trainer: { schedule: 'early', slang: ['periodização', 'carga', 'aluno', 'avaliação física'], complaints: ['Aluno some em dezembro e volta em março reclamando.'] },
  jogador_futebol_acesso: { schedule: 'field', complaints: ['Salário atrasado há três meses no clube.', 'Contrato só até o fim do estadual.'], slang: ['peneira', 'concentração', 'estadual', 'empresário'] },
  guia_turismo: { slang: ['roteiro', 'receptivo', 'city tour', 'ponto de encontro'], posts: { pt: ['Mostrar {city} pra quem chega é o melhor trabalho do mundo.'], en: ["Showing {city} to newcomers is the best job in the world."] } },
  camareiro: { complaints: ['Vinte quartos por turno e hóspede pedindo toalha extra.'], tools: ['carrinho de camareira', 'enxoval', 'borrifador'] },
  gari: { schedule: 'early', slang: ['varrição', 'setor', 'roçada', 'mutirão de limpeza'], tools: ['vassoura de gari', 'carrinho', 'pá', 'colete refletivo'], posts: { pt: ['Rua limpa antes de {city} acordar. Um bom dia pra quem respeita o gari.'], en: ["Streets clean before {city} wakes up. Good morning to everyone who respects sweepers."] } },
  diarista: { schedule: 'early', complaints: ['Querem faxina pesada no preço da leve.', 'Cancelou a diária na hora e eu perdi o dia.'], slang: ['faxina pesada', 'diária', 'pós-obra'] },
  catador: { schedule: 'early', complaints: ['Preço do papelão caiu pela metade.', 'Passam por mim como se eu fosse invisível.'], slang: ['papelão', 'latinha', 'ferro-velho', 'cooperativa'], tools: ['carroça', 'saco de ráfia', 'luva'] },
  baba: { complaints: ['Cuido dos filhos dos outros e quase não vejo os meus.'], slang: ['soneca', 'mamadeira', 'birra', 'saída da escola'] },
  pesquisador: { slang: ['projeto de pesquisa', 'relatório final', 'coorientador', 'periódico'] },
  bolsista_doutorado: { complaints: ['Bolsa que não paga o aluguel em {city}.', 'Qualificação semana que vem e os dados ainda rodando.'], posts: { pt: ['Quarto ano de doutorado e ainda me perguntam quando vou trabalhar.'], en: ["Fourth year of my PhD and people still ask when I will get a real job."] } },
  engenheiro_civil: { slang: ['fck', 'concretagem', 'diário de obra', 'medição'], tools: ['capacete', 'trena a laser', 'prancheta'] },
  arquiteto: { complaints: ['Cliente viu uma foto na internet e quer igual com metade do orçamento.'], slang: ['renderização', 'estudo preliminar', 'layout', 'luminotécnico'] },
  pastor: { schedule: 'flex', slang: ['culto', 'dízimo', 'célula', 'louvor', 'aconselhamento'], posts: { pt: ['Culto de domingo às dezenove. Todos são bem-vindos.'], en: ["Sunday service at seven pm. Everyone is welcome."] } },
  padre: { slang: ['homilia', 'paróquia', 'catequese', 'novena', 'bênção'], posts: { pt: ['Missa às oito e às dezenove. A paróquia é de todos.'], en: ["Mass at eight and at seven pm. The parish belongs to everyone."] } },
  lideranca_matriz_africana: { slang: ['terreiro', 'axé', 'gira', 'festa de santo', 'ancestralidade'], complaints: ['Intolerância religiosa ainda bate na nossa porta.'], posts: { pt: ['Axé para todos. Respeito à ancestralidade sempre.'], en: ["Blessings to all. Respect for our ancestry, always."] } },
  tecnico_offshore: { schedule: 'plantao', slang: ['embarque', 'helideck', 'plataforma', 'catorze por catorze'], complaints: ['Perdi o aniversário da minha filha embarcado.'] },
  mineiro: { schedule: 'shift', complaints: ['Poeira no pulmão e calor no subsolo.'], tools: ['capacete com lanterna', 'autorresgatador', 'perfuratriz'] },
  mecanico: { slang: ['correia dentada', 'pastilha de freio', 'junta do cabeçote', 'barulhinho'] },
  borracheiro: { schedule: 'shift', complaints: ['Pneu furado às onze da noite e o cliente quer desconto.'], tools: ['espátula', 'compressor', 'macaco', 'kit de remendo'] },
  frentista: { schedule: 'shift', slang: ['completa', 'calibragem', 'aditivada', 'turno da noite'], complaints: ['Respirando cheiro de combustível o dia inteiro.'] },
  costureiro_faccao: { complaints: ['Ganho por peça e o valor não sobe há anos.', 'Prazo da confecção cada vez mais curto.'], slang: ['peça', 'lote', 'facção', 'reta'] },
  operador_telemarketing: { schedule: 'shift', slang: ['TMA', 'pausa', 'script', 'retenção', 'monitoria'], complaints: ['Cinco minutos de pausa e a fila do banheiro maior que isso.', 'Cliente desligou na minha cara pela vigésima vez hoje.'] },
  instalador_internet: { complaints: ['Cliente mora no último andar sem elevador e sem ponto de rede.'], tools: ['escada', 'fusionadora', 'alicate de crimpar'] },
  corretor_imoveis: { slang: ['captação', 'visita agendada', 'proposta', 'sinal'], posts: { pt: ['Apartamento novo na carteira em {city}. Visitas a partir de amanhã!'], en: ["New apartment listing in {city}. Showings start tomorrow!"] } },
  sindico_profissional: { complaints: ['Assembleia de três horas por causa da cor do portão.'], slang: ['assembleia', 'rateio', 'fundo de reserva', 'convenção'] },
  recepcionista: { complaints: ['Telefone, porta e e-mail ao mesmo tempo.'], tools: ['telefone', 'livro de visitas', 'crachá de visitante'] },
  mei: { schedule: 'flex', complaints: ['Sou dono(a) do negócio e também o RH, o financeiro e o motoboy.'], slang: ['DAS', 'CNPJ', 'nota fiscal', 'faturamento'] },
  jovem_aprendiz: { complaints: ['Trabalho de manhã, escola à tarde e cansaço à noite.'], posts: { pt: ['Primeiro salário! Metade pra minha mãe, metade pro tênis.'], en: ["First paycheck! Half for my mom, half for sneakers."] } },
  assistente_social: { slang: ['estudo social', 'parecer', 'CRAS', 'benefício eventual'], complaints: ['Fila de atendimento até a porta e só duas técnicas.'] },
  aposentado: { complaints: ['O aumento do benefício foi menor que o aumento da farmácia.'], posts: { pt: ['Quarenta anos de carteira assinada e hoje só cuido das plantas. Merecido.'], en: ["Forty years of formal work and today I only tend my plants. Well earned."] } },
  aposentado_rural: { schedule: 'early', complaints: ['A roça ainda me chama, mesmo aposentado(a).'], posts: { pt: ['Aposentado(a), mas a horta ainda é minha.'], en: ["Retired, but the vegetable garden is still mine."] } }
};
