// Lines the characters use for DMs, groups, love, work and photos when no chat model is loaded (or the text budget
// is spent), so the social side lives on any computer. English and Brazilian Portuguese, like the core templates;
// {name} is the user's name. Picked by the family of the kind (dm.reply, group.family, love.date.yes ...).

const T = {
  en: {
    'dm.reply.hostile': ['wow. ok.', 'do not text me like that.', 'you have some nerve.', 'seriously? no.', 'blocked in my heart already.'],
    'dm.reply.annoyed': ['hm. if you say so.', 'not now.', 'ok...', 'we talked about this.'],
    'dm.reply.neutral': ['haha fair', 'true', 'and then what?', 'makes sense', 'tell me more'],
    'dm.reply.friendly': ['you always get it', 'love that', 'omg yes', 'ok you made my day'],
    'dm.reply.flirty': ['stop, you are making me smile at my phone', 'is this you flirting with me?', 'careful, I might like it'],
    'dm.gossip': ['ok I have gossip. are you sitting down?', 'you will not believe what I just saw on the feed', 'do not tell anyone I told you this'],
    'dm.advice': ['can I ask you something kind of personal?', 'I need advice and you are the only sane person here', 'what would you do in my place?'],
    'dm.flirt': ['thinking about you. weird, right?', 'you looked good in that last post', 'so... are you free this weekend?'],
    'dm.invite': ['party at my place on Friday, you in?', 'drinks after work today?', 'game night tonight, bring snacks'],
    'dm.complain': ['today was a disaster', 'my boss again. I cannot', 'everyone on this app is exhausting today'],
    'dm.recruiter': ['Hi! I came across your profile and think you would be a great fit for a role we have.', 'Hello! Are you open to new opportunities?'],
    'dm.photo': ['here you go', 'just for you', 'do not show anyone'],
    'photo.no': ['no, not today', 'I am not comfortable with that', 'let us take it slow'],
    'love.yes': ['yes. obviously yes.', 'I thought you would never ask', 'ok, yes'],
    'love.no': ['I like you, but no.', 'sorry, I do not see us that way', 'no. just no.'],
    'love.slow': ['I like where this is going, but not yet', 'let us take it slow, ok?', 'give me some time'],
    'love.taken': ['you know I am seeing someone', 'I am taken, sorry', 'bad timing, I am with someone'],
    'love.end': ['I think we should stop seeing each other', 'this is not working for me anymore', 'I am done. sorry.'],
    'love.caught': ['it is not what it looks like', 'can we talk? please', 'I messed up'],
    'love.post': ['so... it is official', 'happiest day of my life', 'a new chapter starts today'],
    'group.family': ['Good morning family! Have a blessed day', 'Who is coming to Sunday lunch?', 'Forwarded many times: drink water with lemon to cure everything', 'Has anyone seen my glasses?'],
    'group.work': ['ok', 'Quick sync tomorrow at 8?', 'Can someone send me the latest version of the deck?', 'Reminder: report due Monday'],
    'group.friends': ['we NEED to do something this weekend', 'who is in for Friday?', 'lol', 'this group is dead'],
    'group.college': ['who has the notes from class?', 'exam is TOMORROW??', 'group project meeting when?', 'I am going to fail'],
    'group.condo': ['who parked in my spot again?', 'the noise on the 5th floor needs to stop', 'elevator is broken again', 'package for 302 at the front desk'],
    'group.fans': ['the new trailer is insane', 'hot take: the second season was better', 'theory time', 'rating this week: 8 of 10'],
    'group.custom': ['hey everyone', 'what is up', 'lol', 'ok'],
    'group.leave': ['I am done with this group.', 'Bye. You know why.', 'Leaving before I say something I regret.'],
    'work': ['Monday again. Why.', 'This meeting could have been an email.', 'Overtime again. Love that for me.', 'Someone presented my work as theirs today.', 'Pedi as contas. Free at last.', 'HR sent another "we are a family" email.'],
    'career': ['Humbled and excited to announce a new chapter.', 'What a dropped coffee taught me about leadership.', 'We are hiring! Join an amazing team.', 'Grateful for the journey. Open to work.'],
    'career.mock': ['the corporate voice is strong in this one', 'who talks like this', 'peak corporate energy on a Tuesday', 'humbled and excited to scroll past this'],
    'photos': ['golden hour never misses', 'today', 'no filter needed (I used three)', 'mood'],
    'photos.sponsored': ['Obsessed with this one. #ad', 'My new daily favorite. #ad #partner'],
    'social.behindback': ['some people really think they are the main character', 'not naming names but the only human on here is exhausting', 'imagine texting someone like that'],
    'social.defend': ['leave them alone', 'they are right, actually', 'back off'],
    'social.disagree': ['hard disagree', 'nobody asked', 'this is not it', 'bold of you to post this'],
  },
  pt: {
    'dm.reply.hostile': ['nossa. ok.', 'nao fala assim comigo.', 'voce tem coragem, hein.', 'serio? nao.', 'ja te bloqueei no coracao.'],
    'dm.reply.annoyed': ['hm. se voce diz.', 'agora nao.', 'ok...', 'ja falamos disso.'],
    'dm.reply.neutral': ['kkk justo', 'verdade', 'e ai?', 'faz sentido', 'conta mais'],
    'dm.reply.friendly': ['voce sempre entende', 'amei', 'siiim', 'ok voce fez meu dia'],
    'dm.reply.flirty': ['para, to sorrindo pro celular', 'isso e voce me paquerando?', 'cuidado, eu posso gostar'],
    'dm.gossip': ['ok tenho fofoca. ta sentado?', 'voce nao vai acreditar no que eu vi no feed', 'nao conta pra ninguem que fui eu'],
    'dm.advice': ['posso te perguntar uma coisa meio pessoal?', 'preciso de um conselho e voce e a unica pessoa sa daqui', 'o que voce faria no meu lugar?'],
    'dm.flirt': ['pensando em voce. estranho ne?', 'voce tava bem naquele ultimo post', 'entao... ta livre no fim de semana?'],
    'dm.invite': ['festa aqui em casa sexta, bora?', 'happy hour hoje depois do trampo?', 'noite de jogos hoje, traz salgadinho'],
    'dm.complain': ['hoje foi um desastre', 'meu chefe de novo. nao aguento', 'todo mundo nesse app ta insuportavel hoje'],
    'dm.recruiter': ['Ola! Vi seu perfil e acho que voce combina com uma vaga nossa.', 'Oi! Voce esta aberto a novas oportunidades?'],
    'dm.photo': ['toma', 'so pra voce', 'nao mostra pra ninguem'],
    'photo.no': ['nao, hoje nao', 'nao me sinto confortavel com isso', 'vamos com calma'],
    'love.yes': ['sim. obvio que sim.', 'achei que voce nunca ia pedir', 'ta, sim'],
    'love.no': ['gosto de voce, mas nao.', 'desculpa, nao vejo a gente assim', 'nao. so nao.'],
    'love.slow': ['to gostando, mas ainda nao', 'vamos com calma, ta?', 'me da um tempo'],
    'love.taken': ['voce sabe que eu to saindo com alguem', 'to comprometido, desculpa', 'momento ruim, to com alguem'],
    'love.end': ['acho que a gente devia parar de se ver', 'nao ta funcionando mais pra mim', 'cansei. desculpa.'],
    'love.caught': ['nao e o que parece', 'podemos conversar? por favor', 'eu errei'],
    'love.post': ['entao... e oficial', 'dia mais feliz da minha vida', 'um novo capitulo comeca hoje'],
    'group.family': ['Bom dia familia! Um dia abencoado a todos', 'Quem vem pro almoco de domingo?', 'Repassando: agua com limao cura tudo', 'Alguem viu meus oculos?'],
    'group.work': ['ok', 'Alinhamento rapido amanha as 8?', 'Alguem me manda a ultima versao da apresentacao?', 'Lembrete: relatorio ate segunda'],
    'group.friends': ['a gente PRECISA fazer algo no fim de semana', 'quem topa sexta?', 'kkkkk', 'esse grupo morreu'],
    'group.college': ['quem tem a materia de hoje?', 'a prova e AMANHA??', 'reuniao do trabalho em grupo quando?', 'vou reprovar'],
    'group.condo': ['quem parou na minha vaga de novo?', 'o barulho do 5o andar precisa parar', 'elevador quebrado de novo', 'encomenda do 302 na portaria'],
    'group.fans': ['o trailer novo ta insano', 'opiniao polemica: a segunda temporada foi melhor', 'hora da teoria', 'nota da semana: 8 de 10'],
    'group.custom': ['oi gente', 'e ai', 'kkk', 'ok'],
    'group.leave': ['Cansei desse grupo.', 'Tchau. Voces sabem por que.', 'Saindo antes que eu fale o que nao devo.'],
    'work': ['Segunda de novo. Por que.', 'Essa reuniao podia ser um email.', 'Hora extra de novo. Amo.', 'Alguem apresentou meu trabalho como se fosse dele hoje.', 'Pedi as contas. Livre enfim.', 'O RH mandou mais um email de "somos uma familia".'],
    'career': ['Feliz e honrado em anunciar um novo capitulo.', 'O que um cafe derramado me ensinou sobre lideranca.', 'Estamos contratando! Venha fazer parte de um time incrivel.', 'Grato pela jornada. Aberto a oportunidades.'],
    'career.mock': ['a voz corporativa ta forte nesse', 'quem fala assim', 'energia de rede profissional numa terca', 'feliz e honrado em passar reto por isso'],
    'photos': ['golden hour nunca falha', 'hoje', 'sem filtro (usei tres)', 'mood'],
    'photos.sponsored': ['Viciada nesse. #publi', 'Meu novo favorito do dia a dia. #publi #parceria'],
    'social.behindback': ['tem gente que se acha protagonista mesmo', 'nao vou citar nomes mas o unico humano daqui cansa', 'imagina mandar mensagem desse jeito'],
    'social.defend': ['deixa a pessoa em paz', 'ela ta certa, na real', 'se acalma'],
    'social.disagree': ['discordo totalmente', 'ninguem perguntou', 'nao e isso', 'coragem de postar isso'],
  },
};

/**
 * A templated line for a social kind, or null when there is none for it.
 * @param {string} kind e.g. 'dm.reply', 'group.family', 'love.date.yes', 'work.monday'
 * @param {{ lang?: string, feeling?: string, r?: () => number }} o
 */
export function socialLine(kind, { lang = 'en', feeling = 'neutral', r = Math.random } = {}) {
  const L = String(lang).toLowerCase().startsWith('pt') ? T.pt : T.en;
  const k = String(kind || '');
  const parts = k.split('.');
  const tries = [];
  if (k === 'dm.reply') tries.push(`dm.reply.${feeling}`, 'dm.reply.neutral');
  if (parts[0] === 'love' && parts.length >= 3) tries.push(`love.${parts[parts.length - 1]}`);
  if (parts[0] === 'love' && ['official', 'proposal', 'wedding', 'honeymoon', 'dating', 'reconcile'].includes(parts[1])) tries.push('love.post');
  if (parts[0] === 'career' && parts[1] === 'mock') tries.push('career.mock');
  tries.push(k, parts.slice(0, 2).join('.'), parts[0]);
  for (const key of tries) {
    const list = L[key];
    if (list?.length) return list[Math.floor(r() * list.length) % list.length];
  }
  return null;
}

/** How a character feels about the user, as one word for the reply templates. */
export function feelingWord(f) {
  if (f.irritation >= 70) return 'hostile';
  if (f.irritation >= 45) return 'annoyed';
  if (f.attraction >= 60) return 'flirty';
  if (f.affection >= 65) return 'friendly';
  return 'neutral';
}
