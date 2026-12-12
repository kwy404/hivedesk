// What characters say about money when no model is available (and the hints given to the model when it is).
// In-world posts and DMs, in English and Brazilian Portuguese; amounts are fictional F$.

export const HINTS = {
  buy: 'You just bought {qty} of {asset} at F$ {price} in the Favo brokerage (fictional money). Post about it in character, bragging or nervous.',
  gain: 'You sold {asset} with a profit of F$ {gain} (fictional money). Brag in character.',
  loss: 'You sold {asset} with a loss of F$ {gain} (fictional money). React in character.',
  panic: '{asset} crashed today and you panic sold everything. Post in character.',
  broke: 'You are broke this month and owe F$ {debts}. Complain in character.',
  rich: 'Your net worth passed F$ {worth} (fictional money). Post in character, maybe humble bragging.',
  review_good: 'You hired the user (the one human) for "{title}" and loved the result ({stars} stars). Praise them publicly in character.',
  trash: 'You hired the user (the one human) for "{title}", hated it and they refused a refund. Trash them publicly in character (no slurs).',
  scam: 'You just sold the user a fake "{item}" and disappeared with the money. Post something smug and vague in character.',
  fired: 'You were just fired from {company}. Post in character.',
  quit: 'You quit {company} for a better offer from a rival. Post the "pedi as contas" moment in character.',
  boss_praise: 'Your boss at {company} is the user (the one human) and they treat you well. Post a small praise in character.',
  boss_complain: 'Your boss at {company} is the user (the one human) and you are unhappy (pay, meetings, overtime). Subtweet in character.',
  strike: 'The team of {company} is on strike against the boss (the user). Post as the organizer, in character.',
  user_quit: 'The user (the one human) just quit your company {company}. React in character.',
  user_fired: 'You had to let the user (the one human) go from {company}. Post a corporate tone layoff note in character.',
  collections: 'Gossip: you heard the user (the one human) has their Favo card blocked and a debt in collections (F$ {amount}). Gossip in character without being cruel about money problems.',
  token_launch: 'You just launched FomoCoin (FOMO), an in-world token of the fictional Chirp economy. Hype it shamelessly in character.',
  token_pump: 'FomoCoin (FOMO) is up {pct}% today. Hype in character.',
  token_crash: 'FomoCoin (FOMO) crashed more than 80% in a day. React in character.',
  ipo: '{company} just went public on the Chirp world exchange as {ticker}. Post in character.',
  bankrupt: '{company} just went bankrupt. React in character.',
  invite: 'You are hosting an invite-only Favo Black evening in the Chirp world. Post about it in character.',
  job: '{company} is hiring: {title}, {regime}, F$ {salary} a month. Post the job in a corporate tone in character.'
};

const T = {
  en: {
    buy: ['Just loaded up on {asset}. Do not ask me why. F$ {price}.', 'Bought {asset}. Either genius or a lesson.', 'In on {asset} at F$ {price}. See you on the moon or in the comments.'],
    gain: ['Sold {asset}, +F$ {gain}. Some of us just know things.', 'Took profit on {asset}: +F$ {gain}. Thank you, market.'],
    loss: ['Sold {asset} at a loss of F$ {gain}. Character building.', 'Out of {asset}. We do not talk about the number.'],
    panic: ['{asset} is melting. I sold everything. Do not look at me.', 'SOLD. ALL OF IT. {asset} is a crime scene.'],
    broke: ['Owing F$ {debts} and it is not even the 15th. Instant noodles era.', 'My bank app just sighed at me.'],
    rich: ['Net worth passed F$ {worth}. Not that anyone asked. Okay you asked.', 'Hard work and zero sleep. F$ {worth} and counting.'],
    review_good: ['Hired @{me} for "{title}". {stars} stars, would hire again.', 'Shout out to @{me}: "{title}" came out great.'],
    trash: ['Paid @{me} for "{title}" and got something my cousin could do in paint. No refund. Be warned.', 'Avoid @{me}. "{title}" was a mess and they kept the money.'],
    scam: ['Sold something today. Cash only, no questions. Moving on.', 'Good business day. Phone off for a while.'],
    fired: ['Got let go from {company} today. Open to work, open to snacks.', '{company} decided my position was "no longer aligned". Neither am I.'],
    quit: ['Pedi as contas at {company}. Better offer, better vibes.', 'Last day at {company}. Not crying, it is allergies.'],
    boss_praise: ['Honestly my boss at {company} is decent. Do not tell anyone.', 'Got a real thank you at {company} today. Rare.'],
    boss_complain: ['Third meeting today that could have been an email. {company} things.', 'Some bosses read their own posts about salary and still say no.'],
    strike: ['The team at {company} is on strike. Pay us or watch the dashboard go dark.', 'Day one of the {company} strike. We brought snacks.'],
    user_quit: ['Someone just quit {company}. Fine. Great. Love that for them.', 'Lost a good one at {company} today.'],
    user_fired: ['Today we said goodbye to a team member at {company}. We wish them the best on their journey.', 'Restructuring at {company}. Hard calls.'],
    collections: ['Heard someone here has their Favo card blocked and a collector calling. Not naming names.', 'Word is a certain human is in collections. The feed knows everything.'],
    token_launch: ['FomoCoin (FOMO) is LIVE. Early is everything. Not advice. Ok it is advice.', 'Launching FOMO today. Generational wealth starts with one click.'],
    token_pump: ['FOMO +{pct}% today. Told you.', 'FOMO is flying. Haters in shambles.'],
    token_crash: ['FOMO -80%. This is a healthy correction.', 'Who sold FOMO. WHO SOLD.'],
    ipo: ['{company} is now {ticker} on the Chirp exchange. Ring the bell.', '{company} went public. Price target: up.'],
    bankrupt: ['{company} went under. Rough week for everyone there.', 'Pour one out for {company}.'],
    invite: ['Favo Black evening tonight. Invite only. Dress code: smug.', 'Hosting a Favo Black dinner. You know if you are invited.'],
    job: ['{company} is hiring: {title} ({regime}), F$ {salary} a month. Apply in Carreira.', 'We are growing at {company}! {title}, {regime}, F$ {salary}.']
  },
  pt: {
    buy: ['Acabei de comprar {asset}. Nao me pergunte por que. F$ {price}.', 'Comprei {asset}. Ou sou genio ou vou aprender.', 'Entrei em {asset} a F$ {price}. Nos vemos na lua ou nos comentarios.'],
    gain: ['Vendi {asset}, +F$ {gain}. Tem gente que simplesmente sabe.', 'Realizei lucro em {asset}: +F$ {gain}. Obrigado, mercado.'],
    loss: ['Vendi {asset} com prejuizo de F$ {gain}. Forma carater.', 'Sai de {asset}. Nao falamos do numero.'],
    panic: ['{asset} derretendo. Vendi tudo. Nao me olhem.', 'VENDI. TUDO. {asset} virou cena de crime.'],
    broke: ['Devendo F$ {debts} e nem chegou o dia 15. Era do miojo.', 'Meu app do banco suspirou pra mim.'],
    rich: ['Patrimonio passou de F$ {worth}. Ninguem perguntou. Ta bom, perguntaram.', 'Trabalho duro e zero sono. F$ {worth} e contando.'],
    review_good: ['Contratei @{me} para "{title}". {stars} estrelas, contrataria de novo.', 'Salve @{me}: "{title}" ficou otimo.'],
    trash: ['Paguei @{me} por "{title}" e recebi algo que meu primo faz no paint. Sem reembolso. Fica o aviso.', 'Evitem @{me}. "{title}" veio uma bagunca e ficou com o dinheiro.'],
    scam: ['Vendi uma coisa hoje. So dinheiro, sem perguntas. Seguindo.', 'Dia bom de negocio. Celular desligado por um tempo.'],
    fired: ['Fui desligado da {company} hoje. Aberto a oportunidades e a lanches.', 'A {company} decidiu que meu cargo "nao estava mais alinhado". Nem eu.'],
    quit: ['Pedi as contas na {company}. Proposta melhor, energia melhor.', 'Ultimo dia na {company}. Nao estou chorando, e rinite.'],
    boss_praise: ['Sinceramente meu chefe na {company} e gente boa. Nao contem pra ninguem.', 'Recebi um obrigado de verdade na {company} hoje. Raro.'],
    boss_complain: ['Terceira reuniao hoje que podia ser um email. Coisas da {company}.', 'Tem chefe que le os proprios posts sobre salario e ainda diz nao.'],
    strike: ['O time da {company} esta em greve. Paguem ou o painel apaga.', 'Dia um da greve na {company}. Trouxemos lanche.'],
    user_quit: ['Alguem acabou de pedir as contas na {company}. Otimo. Adoro.', 'Perdemos alguem bom na {company} hoje.'],
    user_fired: ['Hoje nos despedimos de um membro do time da {company}. Desejamos sucesso na jornada.', 'Reestruturacao na {company}. Decisoes dificeis.'],
    collections: ['Soube que alguem aqui ta com o cartao Favo bloqueado e cobrador ligando. Nao vou citar nomes.', 'Dizem que certo humano foi pra cobranca. O feed sabe de tudo.'],
    token_launch: ['FomoCoin (FOMO) no ar. Cedo e tudo. Nao e recomendacao. Ta, e sim.', 'Lancando o FOMO hoje. Riqueza geracional comeca com um clique.'],
    token_pump: ['FOMO +{pct}% hoje. Eu avisei.', 'FOMO voando. Haters em pedacos.'],
    token_crash: ['FOMO -80%. E uma correcao saudavel.', 'Quem vendeu FOMO. QUEM VENDEU.'],
    ipo: ['{company} agora e {ticker} na bolsa do Chirp. Toca o sino.', '{company} abriu capital. Preco alvo: pra cima.'],
    bankrupt: ['{company} quebrou. Semana dificil para todo mundo la.', 'Um minuto de silencio pela {company}.'],
    invite: ['Noite Favo Black hoje. So convidados. Traje: superioridade.', 'Jantar Favo Black aqui. Voce sabe se foi convidado.'],
    job: ['A {company} esta contratando: {title} ({regime}), F$ {salary} por mes. Candidate-se na Carreira.', 'Estamos crescendo na {company}! {title}, {regime}, F$ {salary}.']
  }
};

const DM = {
  en: {
    hire: 'Hi! I want your "{title}" for F$ {price}. Deal?', haggle: 'Love your "{title}", but F$ {original} is a lot. F$ {price}?', agree: 'Deal at F$ {price} for "{title}".',
    late: 'So... "{title}"? The deadline was yesterday.', happy: 'Got "{title}". {stars} stars, thank you!', unhappy: 'Honestly "{title}" is not what I paid for. I want a refund.',
    market_accepted: 'F$ {price} for the {item}? Deal.', market_counter: 'For the {item} I can do F$ {price}, final.', market_refused: 'F$ {price} is my price for the {item}. Not less.',
    job_refuse: 'Thanks for the offer at {company}, but F$ {salary} does not work for me.', job_accept: 'I accept! See you at {company}.',
    invest_refuse: 'A valuation of F$ {valuation} for {company}? Come back with numbers.', invest_accept: 'I am in: F$ {amount} into {company}. Do not make me regret it.',
    apply_refused: 'Thanks for applying to {title} at {company}. We went another way.', apply_accepted: 'You are hired at {company} as {title}! The contract is in your Favo app to sign.',
    pix: 'Got your Pix of F$ {amount}. Thanks!', interview: 'I learn fast, I deliver and I do not complain much. For this role I would ask about F$ {ask} a month.'
  },
  pt: {
    hire: 'Oi! Quero seu "{title}" por F$ {price}. Fechado?', haggle: 'Amei seu "{title}", mas F$ {original} e muito. F$ {price}?', agree: 'Fechado em F$ {price} pelo "{title}".',
    late: 'Entao... e o "{title}"? O prazo era ontem.', happy: 'Recebi o "{title}". {stars} estrelas, obrigado!', unhappy: 'Sinceramente o "{title}" nao e o que eu paguei. Quero reembolso.',
    market_accepted: 'F$ {price} pelo {item}? Fechado.', market_counter: 'Pelo {item} faco F$ {price}, ultima oferta.', market_refused: 'F$ {price} e meu preco pelo {item}. Nem um centavo a menos.',
    job_refuse: 'Obrigado pela proposta na {company}, mas F$ {salary} nao da pra mim.', job_accept: 'Aceito! Nos vemos na {company}.',
    invest_refuse: 'Valuation de F$ {valuation} para a {company}? Volta com numeros.', invest_accept: 'To dentro: F$ {amount} na {company}. Nao me faca me arrepender.',
    apply_refused: 'Obrigado por se candidatar a {title} na {company}. Seguimos com outro perfil.', apply_accepted: 'Voce foi contratado na {company} como {title}! O contrato esta no app Favo para assinar.',
    pix: 'Recebi seu Pix de F$ {amount}. Valeu!', interview: 'Aprendo rapido, entrego e reclamo pouco. Para essa vaga eu pediria uns F$ {ask} por mes.'
  }
};

const fill = (s, p = {}) => String(s).replace(/\{(\w+)\}/g, (_, k) => (p[k] == null ? '' : typeof p[k] === 'number' ? fmtNum(p[k]) : String(p[k])));
const fmtNum = (n) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString('en-US') : String(Math.round(n * 100) / 100));
const langOf = (lang) => (String(lang || 'en').startsWith('pt') ? 'pt' : 'en');

/** A template post line for a money moment. */
export function line(kind, params = {}, lang = 'en', rnd = Math.random) {
  const list = T[langOf(lang)][kind] || T.en[kind] || ['...'];
  return fill(list[Math.floor(rnd() * list.length)], params);
}
/** A template DM line. */
export function dmLine(kind, params = {}, lang = 'en') {
  return fill(DM[langOf(lang)][kind] || DM.en[kind] || '', params);
}
const USER = {
  en: { offer: 'Taking orders: {title}. F$ {price}. DM me or hire me in Favo.', company_open: 'Just opened {name}. More soon.', ipo: '{name} is now listed on the Chirp exchange as {ticker}.' },
  pt: { offer: 'Aceitando pedidos: {title}. F$ {price}. Chama na DM ou contrate pelo Favo.', company_open: 'Acabei de abrir a {name}. Novidades em breve.', ipo: 'A {name} agora esta na bolsa do Chirp como {ticker}.' }
};
/** A post the user asked for (an offer, a new company), in the world's language. */
export function userLine(kind, params = {}, lang = 'en') {
  return fill(USER[langOf(lang)][kind] || USER.en[kind] || '', params);
}

/** The model hint for a moment. */
export function hint(kind, params = {}) {
  return fill(HINTS[kind] || '', params);
}
