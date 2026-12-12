// What characters write about Pix, requests, scams and debts when no model is available (the model gets the
// same line as a hint and says it in its own words). In-world DMs and posts in English and Brazilian
// Portuguese; amounts are fictional F$. No scam scripts for the user: these are the characters' own lines.

const DM = {
  en: {
    req_pay: 'Done, sent you F$ {amount}.',
    req_haggle: 'F$ {amount} for that? I can do F$ {offer}. Deal?',
    req_late: 'Cannot right now. I will pay you on {date}, promise.',
    req_half: 'Sent half now (F$ {paid}). The rest later, ok?',
    req_refuse: 'I am not paying that. Sorry.',
    req_ghost: '',
    req_paid_late: 'Took a while but here it is: F$ {amount}.',
    req_forgot: 'Oh no, I totally forgot. Next week, for real.',
    favor_pay: 'Ok, sent F$ {amount}. Pay me back when you can.',
    favor_refuse: 'I am broke too, cannot help this time.',
    scam_pay: 'Ok... sent it. I hope this is all right.',
    scam_questions: 'Wait, what is this about? Explain it better before I send anything.',
    scam_friends: 'Let me ask {friend} first, ok?',
    scam_check: 'I looked at your Favo history and other people talking about you. No.',
    scam_refuse: 'This looks like a scam. Not sending anything.',
    scam_report: 'I reported this to Favo. Do not message me again.',
    friend_warn: '{victim} asked me about a Pix you wanted. That smells like a scam, just saying.',
    uncovered: 'You lied to me. I want my F$ {amount} back.',
    in_loan_back: 'Paying back the F$ {amount}, thanks for the help!',
    in_bar_split: 'My part of the bar: F$ {amount}.',
    in_service: 'Payment for the job, F$ {amount}. Thanks!',
    in_gift: 'A little something for you. Love you.',
    in_tip: 'A tip, you deserve it.',
    in_prize: 'You won the raffle on my channel! F$ {amount} for you.',
    in_refund: 'Refunding that F$ {amount} from before.',
    in_mistaken: 'Oops, I sent you F$ {amount} by mistake. Can you send it back?',
    ask_beg: 'Things are tight here... can you send me F$ {amount}?',
    ask_trouble: 'I am in trouble, I need F$ {amount} today. Please.',
    ask_fair: 'Your part of {what}: F$ {amount}. Pix copy and paste code below.',
    ask_fake_mistake: 'I sent you F$ {amount} by mistake, look at the receipt. Send it back to this key?',
    ask_impostor: 'Hi, it is me, {friend}. New number. I need F$ {amount} urgently, I pay you tomorrow.',
    ask_thanks: 'Thank you so much, really.',
    ask_declined: 'Ok, I understand.',
    ask_reported_wrong: 'You REPORTED me? I am your friend. Wow.',
    react_ok: 'Got it, thanks!',
    react_fake: 'That is an edited receipt. Nothing landed here.',
    react_tomorrow: 'It did not land yet, it is scheduled for {date}.',
    react_notme: 'That Pix is not even to me.',
    react_key: 'Saved your key.',
    react_statement: 'Ok, I see it.',
    sched_sent: 'Scheduled it, it lands on {date}. Receipt here.',
    sched_landed: 'Landed? Told you.',
    landlord_polite: 'Hi! Just a reminder that the rent is late (F$ {amount}). Can you sort it out?',
    landlord_firm: 'The rent is {days} days late. With the fee it is F$ {amount}. I need it this week.',
    landlord_angry: 'This is unacceptable. {days} days late. Pay the F$ {amount} or I start the eviction.',
    landlord_notice: 'Formal notice: pay F$ {amount} within 30 days or you leave the apartment.',
    utility_notice: 'Notice from the power and water company: F$ {amount} overdue. Service will be cut.',
    collector: 'Cobra Certa Recovery here. Your debt of F$ {amount} is with us now. Call us.',
    collector_offer: 'Special offer: settle your F$ {amount} for F$ {offer} today only.',
    employee_unpaid: 'Boss, my salary did not land. How am I supposed to pay my rent?',
    labor_suit: 'Since you did not pay me, my lawyer filed a labor suit. See you in court.',
    bank_late: 'Favo here: your installment is {days} days late. Talk to us to negotiate.'
  },
  pt: {
    req_pay: 'Pronto, te mandei os F$ {amount}.',
    req_haggle: 'F$ {amount} por isso? Faco F$ {offer}. Fechado?',
    req_late: 'Agora nao da. Te pago dia {date}, prometo.',
    req_half: 'Mandei metade agora (F$ {paid}). O resto depois, pode ser?',
    req_refuse: 'Isso eu nao vou pagar nao. Foi mal.',
    req_ghost: '',
    req_paid_late: 'Demorou mas ta ai: F$ {amount}.',
    req_forgot: 'Putz, esqueci total. Semana que vem, serio.',
    favor_pay: 'Ta, mandei F$ {amount}. Me devolve quando der.',
    favor_refuse: 'To liso tambem, dessa vez nao da.',
    scam_pay: 'Ta... mandei. Espero que esteja tudo certo.',
    scam_questions: 'Pera ai, que historia e essa? Me explica melhor antes de eu mandar qualquer coisa.',
    scam_friends: 'Deixa eu perguntar pra {friend} antes, ok?',
    scam_check: 'Dei uma olhada no seu historico no Favo e no que andam falando de voce. Nao.',
    scam_refuse: 'Isso ta com cara de golpe. Nao vou mandar nada.',
    scam_report: 'Denunciei isso no Favo. Nao me manda mais mensagem.',
    friend_warn: '{victim} me perguntou de um Pix que voce pediu. Ta com cheiro de golpe, so dizendo.',
    uncovered: 'Voce mentiu pra mim. Quero meus F$ {amount} de volta.',
    in_loan_back: 'Te devolvendo os F$ {amount}, valeu pela forca!',
    in_bar_split: 'Minha parte do bar: F$ {amount}.',
    in_service: 'Pagamento do servico, F$ {amount}. Valeu!',
    in_gift: 'Um presentinho pra voce. Te amo.',
    in_tip: 'Gorjeta, voce merece.',
    in_prize: 'Voce ganhou o sorteio do meu canal! F$ {amount} pra voce.',
    in_refund: 'Estornando aqueles F$ {amount} de antes.',
    in_mistaken: 'Ops, te mandei F$ {amount} sem querer. Pode devolver?',
    ask_beg: 'Ta apertado aqui... consegue me mandar F$ {amount}?',
    ask_trouble: 'To enrolado, preciso de F$ {amount} hoje. Por favor.',
    ask_fair: 'Sua parte de {what}: F$ {amount}. Segue o Pix copia e cola.',
    ask_fake_mistake: 'Te mandei F$ {amount} por engano, olha o comprovante. Devolve pra essa chave?',
    ask_impostor: 'Oi, sou eu, {friend}. Troquei de numero. Preciso de F$ {amount} urgente, te pago amanha.',
    ask_thanks: 'Muito obrigado, de verdade.',
    ask_declined: 'Ta bom, entendo.',
    ask_reported_wrong: 'Voce me DENUNCIOU? Eu sou seu amigo. Nossa.',
    react_ok: 'Recebi, valeu!',
    react_fake: 'Isso ai e montagem. Nao caiu nada aqui.',
    react_tomorrow: 'Ainda nao caiu, ta agendado pra {date}.',
    react_notme: 'Esse Pix nem e pra mim.',
    react_key: 'Salvei sua chave.',
    react_statement: 'Ok, to vendo.',
    sched_sent: 'Agendei, cai dia {date}. Comprovante ai.',
    sched_landed: 'Caiu? Falei.',
    landlord_polite: 'Oi! So lembrando que o aluguel ta atrasado (F$ {amount}). Consegue resolver?',
    landlord_firm: 'O aluguel ta {days} dias atrasado. Com a multa da F$ {amount}. Preciso essa semana.',
    landlord_angry: 'Assim nao da. {days} dias de atraso. Paga os F$ {amount} ou eu entro com o despejo.',
    landlord_notice: 'Notificacao formal: pague F$ {amount} em 30 dias ou desocupe o imovel.',
    utility_notice: 'Aviso da companhia de luz e agua: F$ {amount} em atraso. O servico sera cortado.',
    collector: 'Aqui e a Cobra Certa Recuperadora. Sua divida de F$ {amount} agora e com a gente. Liga pra nos.',
    collector_offer: 'Oferta especial: quite seus F$ {amount} por F$ {offer} so hoje.',
    employee_unpaid: 'Chefe, meu salario nao caiu. Como eu pago meu aluguel?',
    labor_suit: 'Como voce nao me pagou, meu advogado entrou com uma acao trabalhista. Nos vemos no tribunal.',
    bank_late: 'Aqui e o Favo: sua parcela esta {days} dias atrasada. Fale com a gente para negociar.'
  }
};

const POST = {
  en: {
    victim: ['Be careful with @{me}. Told me a story, I sent F$ {amount}, it was all a lie.', 'Got scammed by someone I trusted. @{me}, you know what you did.'],
    callout: ['Someone just asked me for a Pix with a sad story. Classic scam. Not today, @{me}.', 'Public service: @{me} is asking people for Pix with made up stories. Check before sending.'],
    warn: ['Friends, do not send Pix to @{me} without checking first.', 'Heard @{me} is running a Pix story around. Stay sharp.'],
    debt: ['Heard someone here has their name in the Red Registry now. Not naming names.', 'The collector called the whole building looking for a certain human.'],
    evicted: ['A moving truck just left our building. Rent is no joke.', 'Someone got evicted today. Rough.'],
    bankrupt: ['Word is @{me} filed for personal bankruptcy. Fresh start, I guess.', 'Starting from zero is still starting. Good luck, @{me}.'],
    labor: ['Sued my old boss @{me} for unpaid salary. Workers have rights.', 'No salary, no peace. See you in labor court, @{me}.'],
    cut: ['Saw someone carrying candles into the building. The power company does not forgive.']
  },
  pt: {
    victim: ['Cuidado com @{me}. Me contou uma historia, mandei F$ {amount}, era tudo mentira.', 'Levei golpe de quem eu confiava. @{me}, voce sabe o que fez.'],
    callout: ['Alguem acabou de me pedir Pix com historia triste. Golpe classico. Hoje nao, @{me}.', 'Utilidade publica: @{me} ta pedindo Pix com historia inventada. Confiram antes de mandar.'],
    warn: ['Galera, nao mandem Pix pro @{me} sem conferir antes.', 'Ouvi dizer que @{me} ta rodando uma historia de Pix por ai. Fiquem espertos.'],
    debt: ['Dizem que tem gente aqui com o nome no Registro Vermelho. Nao vou citar nomes.', 'O cobrador ligou pro predio inteiro procurando um certo humano.'],
    evicted: ['Um caminhao de mudanca acabou de sair do predio. Aluguel nao e brincadeira.', 'Alguem foi despejado hoje. Pesado.'],
    bankrupt: ['Dizem que @{me} pediu insolvencia. Recomeco, ne.', 'Comecar do zero ainda e comecar. Boa sorte, @{me}.'],
    labor: ['Processei meu antigo chefe @{me} por salario atrasado. Trabalhador tem direito.', 'Sem salario, sem paz. Nos vemos na justica do trabalho, @{me}.'],
    cut: ['Vi alguem entrando no predio com vela. A companhia de luz nao perdoa.']
  }
};

const langOf = (lang) => (String(lang || '').toLowerCase().startsWith('pt') ? 'pt' : 'en');
const fill = (s, p) => String(s || '').replace(/\{(\w+)\}/g, (_, k) => (p[k] != null ? String(p[k]) : ''));

/** A character's DM line for a Pix or debt moment ('' when the character says nothing). */
export function pixDm(kind, params = {}, lang = 'en') {
  return fill(DM[langOf(lang)][kind] ?? DM.en[kind] ?? '', params);
}
/** A character's feed post for a Pix or debt moment. */
export function pixPost(kind, params = {}, lang = 'en', rnd = Math.random) {
  const list = POST[langOf(lang)][kind] || POST.en[kind] || [];
  return list.length ? fill(list[Math.floor(rnd() * list.length) % list.length], params) : '';
}
export const DM_KINDS = Object.keys(DM.en);
export const POST_KINDS = Object.keys(POST.en);
