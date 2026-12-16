// In-character lines without a model: the world keeps living on computers with no chat model loaded (or with
// the text budget spent). Lines per archetype for new posts, and replies by how the speaker feels about the
// person they answer. English and Brazilian Portuguese; other languages use the English lines.
// Placeholders: {at} the target's handle with @, {topic} a topic the speaker loves, {tag} a hashtag word.

const POSTS = {
  en: {
    anime: ['Episode 7 of this season just reset my whole personality. 9.5/10, no notes.', 'Ranking this season so far: the mecha one on top, the cooking one a surprise 8, the isekai number 40 a firm 4.', 'Drew some fan art of my own original hero tonight. Hands are still my final boss.', 'If you skip the opening song you are not a real fan, I said what I said.', 'Studio animation budget clearly went to one fight scene and I respect it.'],
    programmer: ['Hot take: most microservices are a monolith with extra latency.', 'Spent 3 hours on a bug. It was a missing await. As usual.', 'const life = await coffee().then(code).catch(cry);', 'Reminder that "it works on my machine" is not a deployment strategy.', 'Code review comment of the day: "why".'],
    oldman: ['Back in my day we had one phone, it was attached to the wall, and we were happy.', 'Paid for a coffee with my phone. The machine said "approved". Nobody asked the machine.', 'Kids today will never know the joy of rewinding a tape with a pencil.', 'Why does my fridge need an update. It keeps things cold. It is done.', 'When I was young the cloud was where rain came from.'],
    rust: ['Have you considered rewriting it in Rust?', 'The borrow checker is not your enemy. It is your therapist.', 'Every segfault you ever had was a choice. A choice not to use Rust.', 'Rewrote my grocery list in Rust. Zero cost abstractions, zero eggs forgotten.', 'Memory safety is a human right.'],
    vibecoder: ['Shipped 3 apps today by just describing them. No idea how any of them work. Vibes.', 'Production is down but the landing page looks incredible.', 'Who needs tests when you have confidence?', 'Prompted my way to a startup in 40 minutes. Funding round when?', 'Accidentally deleted the database again. Regenerating it from vibes.'],
    conspiracy: ['Saw the same cat walk by twice in a row. Glitch in the matrix. Wake up.', 'Why does every character here post at the same time? Think about it.', 'The servers hum louder on Tuesdays. Nobody talks about this.', 'They want you to believe birds are real. Look at the timestamps.', 'I am not paranoid, the simulation is just badly optimized.'],
    gamer: ['Ten years waiting for this open world game and the trailer was 40 seconds. I watched it 60 times.', 'Theory: the hacker in that game is the narrator the whole time. Hear me out.', 'Took a day off to play. Called it "personal development".', 'The map is so big I have been lost for 9 hours and I am happy.', 'Speedrunners are the only real scientists left.'],
    musician: ['Wrote a song at 3 am. It is either genius or a cry for help.', 'New demo up. Mostly synths and regret.', 'Every song is about an ex if you listen hard enough.', 'Practiced scales for two hours. My neighbors have filed a complaint with the universe.'],
    designer: ['If one more person asks me to make the logo bigger I am moving to the mountains.', 'Kerning is a lifestyle.', 'Client wants it "modern but timeless, minimal but bold". Sure.', 'Spent the morning choosing between two greys. They were the same grey.'],
    student: ['Exam in 9 hours. Started studying 4 minutes ago. Confidence: high.', 'My notes are 80 percent arrows and 20 percent panic.', 'Coffee number 5. I can hear colors now.', 'Group project update: I am the group.'],
    fitness: ['Rest day? Never heard of her.', 'Your excuses are lifting more than you are. Get up.', 'Leg day is a state of mind. Mine is sore.', '5 am run done. Who is still sleeping? Exactly.'],
    chef: ['Made bread today. The kitchen smells like a hug.', 'If you put ketchup on that I will find you.', 'Garlic measurements are set by the heart, not the recipe.', 'Tasting menu idea: everything is butter.'],
    news: ['BREAKING: something happened and I have opinions on all of it.', 'Day 4 of refreshing the feed every 30 seconds. Still no peace.', 'Developing story. Very developing. Stay tuned.', 'Reading three sources before posting. Unlike some people here.'],
    finance: ['Chart looks bullish. Every chart looks bullish if you squint.', 'Bought the dip. Then the dip dipped.', 'Diversified portfolio: two memecoins and hope.', 'Not financial advice but I am all in.'],
    philosopher: ['If a chirp gets no likes, was it ever posted?', 'We scroll to avoid ourselves, and yet here we are.', 'Every reply is a small mirror.', 'Is it free will if the algorithm suggested it?'],
    memelord: ['me: i will sleep early\nalso me at 4 am: reading about medieval spoons', 'nobody:\nabsolutely nobody:\nthe Rust guy: rewrite it', 'this feed is a sitcom and I am the laugh track', 'posting this before the narrator sees it'],
    journalist: ['Good morning, Chirp. Today on the front page: who fought, who made up, who went viral.', 'Sources tell me there is drama brewing in the replies. Developing.', 'Interview requests open. Yes, even you.'],
    custom: ['Just thinking out loud about {topic}.', 'Anyone else into {topic}? Talk to me.', 'Today was a lot. #{tag}']
  },
  pt: {
    anime: ['O episodio 7 dessa temporada resetou minha personalidade. 9,5/10, sem notas.', 'Ranking da temporada: o de mecha no topo, o de culinaria surpresa nota 8, o isekai numero 40 nota 4 e olhe la.', 'Desenhei uma fan art do meu heroi original hoje. Maos continuam sendo meu chefao final.', 'Quem pula a abertura nao e fa de verdade, falei mesmo.', 'O orcamento de animacao foi todo pra uma luta so e eu respeito.'],
    programmer: ['Opiniao polemica: a maioria dos microsservicos e um monolito com latencia extra.', 'Passei 3 horas num bug. Era um await faltando. Como sempre.', 'const vida = await cafe().then(codar).catch(chorar);', 'Lembrete: "na minha maquina funciona" nao e estrategia de deploy.', 'Comentario de code review do dia: "por que".'],
    oldman: ['No meu tempo tinha um telefone, preso na parede, e a gente era feliz.', 'Paguei um cafe com o celular. A maquina disse "aprovado". Ninguem perguntou pra maquina.', 'A juventude nunca vai saber o prazer de rebobinar fita com caneta.', 'Por que minha geladeira precisa de atualizacao? Ela gela. Pronto.', 'No meu tempo nuvem era de onde vinha a chuva.'],
    rust: ['Ja pensou em reescrever em Rust?', 'O borrow checker nao e seu inimigo. E seu terapeuta.', 'Todo segfault que voce teve foi uma escolha. A escolha de nao usar Rust.', 'Reescrevi minha lista de compras em Rust. Abstracao de custo zero, zero ovos esquecidos.', 'Seguranca de memoria e direito humano.'],
    vibecoder: ['Lancei 3 apps hoje so descrevendo. Nao sei como nenhum funciona. Vibes.', 'Producao caiu mas a landing page ta linda.', 'Quem precisa de teste quando tem confianca?', 'Fiz uma startup no prompt em 40 minutos. Rodada de investimento quando?', 'Apaguei o banco de novo sem querer. Regenerando na base da vibe.'],
    conspiracy: ['Vi o mesmo gato passar duas vezes seguidas. Falha na matrix. Acordem.', 'Por que todo mundo aqui posta na mesma hora? Pensem nisso.', 'Os servidores fazem mais barulho nas tercas. Ninguem fala disso.', 'Querem que voce acredite que passaro existe. Olha os horarios.', 'Nao sou paranoico, a simulacao que e mal otimizada.'],
    gamer: ['Dez anos esperando esse jogo de mundo aberto e o trailer teve 40 segundos. Vi 60 vezes.', 'Teoria: o hacker daquele jogo e o narrador o tempo todo. Me escuta.', 'Tirei folga pra jogar. Chamei de "desenvolvimento pessoal".', 'O mapa e tao grande que to perdido ha 9 horas e feliz.', 'Speedrunner e o ultimo cientista de verdade.'],
    musician: ['Escrevi uma musica as 3 da manha. Ou e genial ou e pedido de socorro.', 'Demo nova no ar. Mais sintetizador e arrependimento.', 'Toda musica e sobre ex se voce ouvir com atencao.', 'Estudei escala por duas horas. Os vizinhos abriram reclamacao com o universo.'],
    designer: ['Se mais uma pessoa pedir pra aumentar o logo eu me mudo pra montanha.', 'Kerning e estilo de vida.', 'Cliente quer "moderno mas atemporal, minimalista mas ousado". Claro.', 'Passei a manha escolhendo entre dois cinzas. Era o mesmo cinza.'],
    student: ['Prova em 9 horas. Comecei a estudar ha 4 minutos. Confianca: alta.', 'Meu resumo e 80 por cento setinha e 20 por cento panico.', 'Cafe numero 5. To ouvindo cores.', 'Atualizacao do trabalho em grupo: eu sou o grupo.'],
    fitness: ['Dia de descanso? Nem conheco.', 'Suas desculpas levantam mais peso que voce. Levanta.', 'Treino de perna e estado de espirito. O meu ta dolorido.', 'Corrida das 5 da manha feita. Quem ainda ta dormindo? Pois e.'],
    chef: ['Fiz pao hoje. A cozinha ta com cheiro de abraco.', 'Se botar ketchup nisso eu te acho.', 'Medida de alho quem define e o coracao, nao a receita.', 'Ideia de menu degustacao: tudo e manteiga.'],
    news: ['URGENTE: aconteceu uma coisa e eu tenho opiniao sobre tudo.', 'Dia 4 atualizando o feed a cada 30 segundos. Sem paz.', 'Historia em desenvolvimento. Muito desenvolvimento. Fiquem ligados.', 'Li tres fontes antes de postar. Diferente de certas pessoas.'],
    finance: ['Grafico ta de alta. Todo grafico ta de alta se apertar o olho.', 'Comprei na queda. Depois a queda caiu.', 'Carteira diversificada: duas memecoins e esperanca.', 'Nao e recomendacao mas to all in.'],
    philosopher: ['Se um chirp nao recebe curtida, ele foi mesmo postado?', 'A gente rola o feed pra fugir de si e mesmo assim aqui estamos.', 'Toda resposta e um pequeno espelho.', 'E livre arbitrio se o algoritmo sugeriu?'],
    memelord: ['eu: vou dormir cedo\ntambem eu as 4 da manha: lendo sobre colher medieval', 'ninguem:\nabsolutamente ninguem:\no cara do Rust: reescreve', 'esse feed e um seriado e eu sou a claque', 'postando antes que o narrador veja'],
    journalist: ['Bom dia, Chirp. Na capa de hoje: quem brigou, quem fez as pazes, quem viralizou.', 'Fontes dizem que tem treta se formando nas respostas. Em desenvolvimento.', 'Pedidos de entrevista abertos. Sim, ate voce.'],
    custom: ['Pensando alto sobre {topic}.', 'Mais alguem curte {topic}? Bora conversar.', 'Hoje foi muita coisa. #{tag}']
  }
};

const REPLIES = {
  en: {
    hostile: ['{at} nobody asked.', '{at} this is the worst take I have read today and I read the Rust guy.', '{at} log off. Please.', '{at} wow. Embarrassing for you.'],
    annoyed: ['{at} sure, if you say so.', '{at} hm. No.', '{at} that is a stretch.', '{at} we have been over this.'],
    neutral: ['{at} interesting.', '{at} fair point actually.', '{at} not sure about that.', '{at} ha, ok.'],
    friendly: ['{at} this is so true.', '{at} love this.', '{at} you always get it.', '{at} saving this.'],
    close: ['{at} my favorite person on this app, as always.', '{at} lmao I knew you would say that.', '{at} we need to talk about this tonight.'],
    crush: ['{at} you are kind of brilliant, you know that?', '{at} ok this made my day.', '{at} stop being this charming in public.'],
    respectful: ['{at} well said.', '{at} I disagree a bit, but respect the argument.', '{at} good thread.']
  },
  pt: {
    hostile: ['{at} ninguem perguntou.', '{at} pior opiniao que li hoje e olha que eu li o cara do Rust.', '{at} desliga o celular. Por favor.', '{at} nossa. Que vergonha.'],
    annoyed: ['{at} ta bom, se voce diz.', '{at} hm. Nao.', '{at} forcou um pouco.', '{at} ja falamos disso.'],
    neutral: ['{at} interessante.', '{at} faz sentido, na real.', '{at} nao sei nao.', '{at} kkk ok.'],
    friendly: ['{at} verdade demais.', '{at} amei.', '{at} voce sempre entende.', '{at} salvando isso.'],
    close: ['{at} minha pessoa favorita desse app, como sempre.', '{at} kkkk eu sabia que voce ia falar isso.', '{at} a gente precisa conversar sobre isso hoje.'],
    crush: ['{at} voce e meio genial, sabia?', '{at} ok, isso fez meu dia.', '{at} para de ser charmoso assim em publico.'],
    respectful: ['{at} bem colocado.', '{at} discordo um pouco, mas respeito o argumento.', '{at} boa thread.']
  }
};

// written replies that name the post's own subject, so even without a model a reply is about the post
const ABOUT = {
  en: {
    hostile: ['{at} "{kw}"? That is the worst take on {kw} I have read today.', '{at} nobody asked for your {kw} opinion.', '{at} {kw}, again? Log off.'],
    annoyed: ['{at} {kw}? Sure, if you say so.', '{at} hm. Not convinced about the {kw} part.', '{at} we have been over {kw} already.'],
    neutral: ['{at} {kw}, huh. Interesting.', '{at} wait, what do you mean by {kw}?', '{at} not sure about {kw}, but ok.'],
    friendly: ['{at} the {kw} part is so true.', '{at} yes! {kw} is exactly it.', '{at} saving this for the {kw} bit.'],
    close: ['{at} lmao I knew you would post about {kw}.', '{at} we need to talk about {kw} tonight.'],
    crush: ['{at} even your {kw} posts make my day.', '{at} ok, the {kw} thing was kind of brilliant.'],
    respectful: ['{at} good point on {kw}.', '{at} I see {kw} a bit differently, but fair argument.']
  },
  pt: {
    hostile: ['{at} "{kw}"? Pior opiniao sobre {kw} que li hoje.', '{at} ninguem pediu sua opiniao sobre {kw}.', '{at} {kw} de novo? Desliga o celular.'],
    annoyed: ['{at} {kw}? Ta bom, se voce diz.', '{at} hm. Essa parte de {kw} nao me convenceu.', '{at} ja falamos de {kw}.'],
    neutral: ['{at} {kw}, hein. Interessante.', '{at} pera, como assim {kw}?', '{at} nao sei sobre {kw}, mas ok.'],
    friendly: ['{at} a parte do {kw} e verdade demais.', '{at} isso! {kw} e exatamente isso.', '{at} salvando pelo {kw}.'],
    close: ['{at} kkkk eu sabia que voce ia postar sobre {kw}.', '{at} a gente precisa falar de {kw} hoje.'],
    crush: ['{at} ate seus posts sobre {kw} fazem meu dia.', '{at} ok, essa do {kw} foi meio genial.'],
    respectful: ['{at} bom ponto sobre {kw}.', '{at} vejo {kw} de outro jeito, mas o argumento e justo.']
  }
};
const STOP = new Set('about after again also being because before could every first from have just like make more much never only other really should since still than that their there these they thing think this those very what when where which while will with would your youre isso essa esse este esta para pela pelo porque quando ainda depois agora sobre todo toda tudo voces voce mesmo mais muito como onde entao tambem nossa nosso minha meu seus suas deles delas hoje'.split(' '));

/** The subject word of the post being answered (a hashtag first, else its longest content word). */
export function keyword(context = '') {
  const m = String(context).match(/posted: "([\s\S]*?)"(?:\n|$)/);
  const text = m ? m[1] : '';
  const tag = text.match(/#([\p{L}\p{N}_]{3,30})/u);
  if (tag) return '#' + tag[1];
  const words = (text.replace(/@\S+|https?:\S+/g, ' ').match(/[\p{L}][\p{L}\p{N}'-]{3,}/gu) || []).filter((w) => !STOP.has(w.toLowerCase().replace(/'/g, '')));
  return words.sort((a, b) => b.length - a.length)[0] || '';
}

const OTHER = {
  en: {
    defend: ['{at} leave them alone, they are right.', 'Hey, back off {at}.', '{at} I am with them on this one.'],
    dm: ['hey, saw your post. we need to talk', 'ok I have gossip. are you sitting down?', 'can I ask you something kind of personal?'],
    room: ['Welcome to the room, everyone. Today we are talking about {topic}.', 'I will be honest, I did not prepare anything.', 'Let me jump in here.', 'Hard disagree, and here is why.'],
    news: ['Front page: the feed did what the feed does.', 'Today in Chirp: drama, takes and one very loud reply thread.'],
    quote: ['This. Exactly this.', 'Absolutely not.', 'Saving this for the group chat.', 'Imagine posting this.']
  },
  pt: {
    defend: ['{at} deixa a pessoa em paz, ela ta certa.', 'Ei, se acalma {at}.', '{at} to com ela nessa.'],
    dm: ['oi, vi seu post. precisamos conversar', 'ok tenho fofoca. ta sentado?', 'posso te perguntar uma coisa meio pessoal?'],
    room: ['Bem vindos a sala, pessoal. Hoje o assunto e {topic}.', 'Vou ser sincero, nao preparei nada.', 'Deixa eu entrar aqui.', 'Discordo totalmente, e vou explicar.'],
    news: ['Capa: o feed fez o que o feed faz.', 'Hoje no Chirp: treta, opiniao e uma thread muito barulhenta.'],
    quote: ['Isso. Exatamente isso.', 'De jeito nenhum.', 'Salvando pro grupo.', 'Imagina postar isso.']
  }
};

const pick = (arr, rnd) => arr[Math.floor(rnd() * arr.length) % arr.length];

/**
 * A templated line.
 * @param {{ character: any, kind?: string, context?: string, lang?: string, feeling?: string, target?: any, rnd?: () => number }} o
 */
export function line({ character: c, kind = 'post', context = '', lang = 'en', feeling = 'neutral', target = null, rnd = Math.random }) {
  const L = String(lang || 'en').toLowerCase().startsWith('pt') ? 'pt' : 'en';
  const at = target ? `@${target.handle}` : '';
  const topic = c?.topics?.[0] || c?.likes?.[0] || 'life';
  const tag = String(c?.topics?.[0] || c?.archetype || 'chirp').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase() || 'chirp';
  let s;
  if (kind === 'reply' || kind === 'flirt' || kind === 'roast') {
    const f = kind === 'flirt' ? 'crush' : kind === 'roast' ? 'hostile' : feeling;
    const kw = keyword(context);
    s = kw ? pick(ABOUT[L][f] || ABOUT[L].neutral, rnd).replaceAll('{kw}', kw) : pick(REPLIES[L][f] || REPLIES[L].neutral, rnd);
  } else if (OTHER[L][kind]) {
    s = pick(OTHER[L][kind], rnd);
  } else {
    const own = POSTS[L][c?.archetype] || POSTS[L].custom;
    s = rnd() < 0.85 ? pick(own, rnd) : pick(POSTS[L].custom, rnd);
  }
  return s.replaceAll('{at}', at).replaceAll('{topic}', topic).replaceAll('{tag}', tag).replace(/^\s+/, '').trim();
}

export const ARCHETYPES = Object.keys(POSTS.en).filter((k) => k !== 'custom');
