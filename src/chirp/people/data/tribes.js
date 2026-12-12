// Tribes: subcultures and hobbies of procedural people. Each has slang, looks, gear, post templates, groups,
// rivalries and inside jokes. Fictional, adults only, no real brands, people or places of business.
export const TRIBES = [
  {
    id: "bmx", pt: "BMX", en: "BMX riders", family: "wheels",
    weight: 3, ageMin: 18, ageMax: 40,
    topics: ["bmx", "manobra", "pista", "bike", "street"],
    slang: ["mandar um bar spin", "rolê de bike", "pegar a pista", "chão de cimento", "rampa monstra", "voltar limpo", "tomar um capote", "pedal pesado", "molejo"],
    looks: ["oversized tee and cargo shorts", "fingerless gloves and scuffed sneakers", "low profile helmet with stickers", "knee pads over baggy jeans", "bandana around the neck"],
    gear: ["quadro aro 20", "pedaleira", "capacete aberto", "joelheira", "chave de raio", "pneu liso de pista"],
    posts: {
      pt: ["Hoje foi dia de {slang} na pista de {city}", "Quebrei a {gear} de novo, alguém tem uma sobrando?", "Sessão de domingo com o {group}, quem cola?", "Caí três vezes mas voltei limpo no final #{tag}", "O pessoal do {rival} acha que pista é deles, sério", "{joke}", "Chuva em {city} = bike na sala olhando vídeo antigo", "Primeiro {slang} da vida, tremendo até agora", "Pista nova em {city}, chão perfeito #{tag}", "Quem nunca tomou um capote na rampa grande não viveu"],
      en: ["Session at the {city} park today, pure {slang}", "Broke my {gear} again, classic", "Rolling with {group} this weekend", "Fell three times, landed it on the fourth #{tag}", "Rain day, watching old clips", "New ramp in {city}, smooth concrete"]
    },
    comments: { pt: ["Monstro demais", "Voltou limpo, respeito", "Isso é {slang} raiz", "Cadê o vídeo completo?", "Joelho tá bem?", "Pista de {city} tá diferente", "Bora sessão sábado", "Essa foi braba"], en: ["Clean landing", "Pure {slang}", "Need the full clip", "Knees okay?", "Big send"] },
    groups: ["Pedal Torto Crew", "Aro 20 da Quebrada", "Turma da Pista Velha"],
    rivals: ["skate", "ciclismo"],
    jokes: ["a pedaleira que só quebra em dia de evento", "o capacete com mais adesivo do que proteção", "o cara que só manda manobra quando ninguém filma", "a rampa que todo mundo jura que encolheu"]
  },
  {
    id: "motoclube", pt: "Motoclube", en: "Motorcycle club riders", family: "wheels",
    weight: 3, ageMin: 30, ageMax: 70,
    topics: ["motoclube", "estrada", "moto", "irmandade", "encontro"],
    slang: ["irmão de estrada", "rodar junto", "custom", "colete", "encontro de motos", "rolê de domingo", "asfalto liso", "parceiro de garupa", "chapa"],
    looks: ["black leather vest with patches", "gray beard and bandana", "worn leather boots", "aviator sunglasses", "denim jacket over black tee"],
    gear: ["colete de couro", "luva de couro", "capacete aberto", "alforje", "jaqueta com proteção", "capa de chuva"],
    posts: {
      pt: ["Saída do {group} domingo às sete, café na estrada", "Encontro de motos em {city} foi lindo demais", "Quem roda junto é família #{tag}", "Trocou o {gear}, agora sim a viagem rende", "{joke}", "Quinhentos quilômetros e o sorriso não sai do rosto", "Estrada vazia, céu aberto, {slang}", "Respeito na estrada vale mais que cilindrada", "Café de posto com os irmãos, tradição", "Moto lavada, colete limpo, pronto pro encontro"],
      en: ["Ride out with {group} on Sunday", "Bike meet in {city} was beautiful", "Five hundred kilometers and still smiling", "Brotherhood on the road #{tag}", "Fresh {gear}, ready to ride", "Roadside coffee with the crew"]
    },
    comments: { pt: ["Boa estrada, irmão", "Rodamos juntos", "Que máquina", "Volta em segurança", "Isso é {slang}", "Faltou eu nessa", "Respeito total", "Café tava bom?"], en: ["Ride safe brother", "What a machine", "Count me in next time", "Respect", "Beautiful road"] },
    groups: ["Lobos do Asfalto MC", "Irmandade da Serra", "Cavaleiros do Cerrado"],
    rivals: ["tuning", "motoboy"],
    jokes: ["o irmão que sempre chega atrasado no ponto de encontro", "a moto que vaza óleo desde 2009", "o colete que pesa mais de patch do que de couro", "a parada pra café que vira almoço"]
  },
  {
    id: "motoboy", pt: "Motoboys", en: "Delivery bikers", family: "work",
    weight: 6, ageMin: 18, ageMax: 55,
    topics: ["motoboy", "entrega", "corre", "transito", "bau"],
    slang: ["corre", "taxa", "pegar chuva", "corredor", "baú cheio", "rodar o dia todo", "chamado", "fila do restaurante", "fechar o dia"],
    looks: ["reflective vest over hoodie", "full face helmet on the arm", "rain jacket and gloves", "worn sneakers with ankle guards", "phone holder strapped to the wrist"],
    gear: ["baú térmico", "capa de chuva", "suporte de celular", "carregador portátil", "luva de inverno", "antena corta-pipa"],
    posts: {
      pt: ["Doze horas de {slang} hoje em {city}", "Chuva forte e a taxa não sobe, como pode", "Quem pede no décimo andar sem elevador merece um abraço e um aviso", "{joke}", "Respeita o motoboy no corredor, a gente também quer voltar pra casa", "Trocou o {gear} e a vida melhorou #{tag}", "Fila de restaurante às oito da noite é teste de paciência", "Bora rodar, o aluguel não paga sozinho", "Galera do {group} parou pra ajudar um parceiro com pneu furado", "Nada como a última entrega do dia"],
      en: ["Twelve hours on the bike in {city}", "Rain and no bonus, classic", "Respect the riders, we want to get home too", "Last delivery of the night", "New {gear}, life is better", "The crew stopped to help a buddy with a flat"]
    },
    comments: { pt: ["Força, parceiro", "Volta inteiro", "Chuva tá brava hoje", "Taxa tá muito baixa", "Valeu pela entrega", "Isso é {slang}", "Tamo junto", "Cuidado no corredor"], en: ["Stay safe out there", "Respect", "Rain is brutal today", "Thanks for the delivery", "Keep going"] },
    groups: ["Corre Certo Motofrete", "Parceiros do Baú", "Motoboys Unidos da Zona Sul"],
    rivals: ["motoclube", "ciclismo"],
    jokes: ["o cliente que manda descer porque o portão é longe", "o GPS que jura que a rua existe", "a capa de chuva que só molha por dentro", "o restaurante que diz que sai em cinco minutos"]
  },
  {
    id: "skate", pt: "Skate", en: "Skaters", family: "wheels",
    weight: 5, ageMin: 18, ageMax: 45,
    topics: ["skate", "street", "pico", "manobra", "role"],
    slang: ["pico", "mandar um flip", "voltar base", "sessão", "rolê", "dropar", "lixa nova", "tomar um tombo", "parar o carrinho"],
    looks: ["baggy jeans and flat sneakers", "beanie and oversized flannel", "tote bag and worn cap", "graphic tee with ripped sleeves", "chain wallet and skate shoes"],
    gear: ["shape", "lixa", "truck", "rolamento", "roda dura", "parafuso de base"],
    posts: {
      pt: ["Pico novo em {city}, chão liso, segredo de estado", "Sessão com o {group} até o segurança chegar", "Lixa nova, alma nova #{tag}", "{joke}", "Três horas tentando o mesmo flip e valeu cada minuto", "Quem desce a ladeira grande de {city} merece respeito", "Shape quebrou, o luto é real", "Rolê de fim de tarde, céu laranja, {slang}", "O pessoal do {rival} entrou na pista e ficou aquele clima", "Skate não é crime, é cultura"],
      en: ["New spot in {city}, keeping it secret", "Session with {group} until security showed up", "Fresh grip tape #{tag}", "Three hours on one flip, worth it", "Board snapped, rest in peace", "Sunset roll, pure {slang}"]
    },
    comments: { pt: ["Voltou base", "Pico bom demais", "Manda o endereço no privado", "Que estilo", "Isso é {slang}", "Shape novo?", "Bora sessão", "Tombo épico"], en: ["Clean", "Send the spot", "Style for days", "Sick", "Session soon?"] },
    groups: ["Pico Livre Crew", "Lixa Grossa Skate Clube", "Os Quatro Rodas"],
    rivals: ["bmx", "surf"],
    jokes: ["o segurança que já sabe o nome de todo mundo", "o shape que dura uma semana", "o amigo que só filma e nunca anda", "o flip que acontece só quando ninguém tá olhando"]
  },
  {
    id: "surf", pt: "Surfe", en: "Surfers", family: "outdoors",
    weight: 4, ageMin: 18, ageMax: 60,
    topics: ["surf", "onda", "mar", "praia", "swell"],
    slang: ["mar flat", "swell", "dropar a onda", "vaca", "crowd", "pico", "terral", "série boa", "outside"],
    looks: ["sun-bleached messy hair", "board shorts and rash guard", "shell necklace and tan lines", "flip flops and faded tank top", "wetsuit pulled to the waist"],
    gear: ["prancha", "parafina", "quilha", "leash", "roupa de borracha", "capa de prancha"],
    posts: {
      pt: ["Acordei às cinco e o mar tava {slang}, vale a pena", "Swell entrando em {city} amanhã, avisa o {group}", "Tomei uma vaca histórica hoje", "{joke}", "Parafina nova, prancha encerada, coração tranquilo #{tag}", "Crowd absurdo no pico, respeita a preferência", "Mar flat a semana toda, sofrendo em terra", "A onda de hoje vai pra lista das melhores", "Leash arrebentou e fui nadando buscar, cardio garantido", "Lua, maré e vento alinhados, sumindo"],
      en: ["Up at five and the sea delivered", "Swell coming to {city} tomorrow", "Took the wipeout of the year", "Flat all week, suffering", "Fresh wax #{tag}", "Crowded lineup, respect the priority"]
    },
    comments: { pt: ["Que série", "Mar tava bom mesmo", "Vaca épica", "Bora amanhã cedo", "Isso é {slang}", "Inveja boa", "Respeita o crowd", "Qual pico?"], en: ["Epic wave", "Was it glassy?", "Tomorrow at dawn?", "Jealous", "Nice drop"] },
    groups: ["Galera do Outside", "Clube da Parafina", "Pico das Pedras Surf"],
    rivals: ["skate", "pesca"],
    jokes: ["o local que diz que ontem estava melhor", "a previsão que nunca acerta", "a prancha que mora no carro", "o amigo que remou uma hora e pegou uma onda"]
  },
  {
    id: "ciclismo", pt: "Ciclismo", en: "Cyclists", family: "sport",
    weight: 5, ageMin: 20, ageMax: 65,
    topics: ["ciclismo", "pedal", "bike", "estrada", "trilha"],
    slang: ["pedal", "pelotão", "pegar vácuo", "subida de respeito", "quebrar no km 80", "giro alto", "cicloviagem", "cadência", "café no meio do pedal"],
    looks: ["tight cycling jersey and bib shorts", "aero helmet and sport sunglasses", "clip shoes and tall socks", "tan lines on the thighs", "windbreaker vest"],
    gear: ["bike speed", "sapatilha de clip", "garrafinha", "ciclocomputador", "câmara reserva", "bomba de ar"],
    posts: {
      pt: ["Cem quilômetros com o {group} antes do almoço", "Subida da serra de {city} me humilhou hoje", "Pegar vácuo é amizade, puxar o pelotão é amor #{tag}", "{joke}", "Pneu furou no meio do nada e a câmara reserva salvou", "Pedal de domingo com café no meio, a parte favorita", "Motorista, um metro e meio é lei e é gentileza", "Quebrei no km 80 mas cheguei", "Nova {gear}, agora não tem desculpa", "Ciclovia nova em {city}, finalmente"],
      en: ["Hundred kilometers before lunch", "The climb in {city} humbled me", "Coffee stop is the best part of the ride", "Flat tire in the middle of nowhere", "Give us a meter and a half, please", "New {gear}, no excuses now #{tag}"]
    },
    comments: { pt: ["Que pedal", "Média boa", "Essa subida é cruel", "Cadê o café?", "Bora no próximo", "Isso é {slang}", "Pernas de aço", "Segurança sempre"], en: ["Strong ride", "That climb is brutal", "Coffee stop?", "Legs of steel", "Ride safe"] },
    groups: ["Pelotão do Café", "Giro Alto Ciclismo", "Pedal das Seis"],
    rivals: ["corrida", "motoboy"],
    jokes: ["a média que sempre cai quando o aplicativo trava", "o colega que diz que é pedal leve", "a bermuda de lycra que ninguém quer ver na padaria", "a subida que só existe na volta"]
  },
  {
    id: "corrida", pt: "Corrida", en: "Runners", family: "sport",
    weight: 6, ageMin: 18, ageMax: 70,
    topics: ["corrida", "pace", "maratona", "treino", "longao"],
    slang: ["pace", "longão", "tiro", "intervalado", "bater o RP", "parede do km 30", "assessoria", "rodagem leve", "regenerativo"],
    looks: ["running shorts and breathable tank", "visor and sport sunglasses", "race bib pinned on the shirt", "compression socks", "smartwatch and hydration belt"],
    gear: ["tênis de corrida", "relógio com GPS", "cinto de hidratação", "gel de carboidrato", "meia de compressão", "viseira"],
    posts: {
      pt: ["Longão de 21 km com a {group}, pernas em outro planeta", "Bati o RP nos 10 km, chorei no pórtico", "Treino de tiro às cinco da manhã em {city} #{tag}", "{joke}", "A parede do km 30 é real e ela bate forte", "Medalha nova na parede", "Correr na chuva é lavar a alma", "Pace leve hoje, regenerativo é treino também", "O pessoal do {rival} passou buzinando no parque, respeito mútuo", "Inscrição feita, agora é treinar"],
      en: ["Twenty one kilometers with the crew", "New personal best on the 10k", "Interval session at 5 am #{tag}", "The wall at km 30 is real", "Running in the rain hits different", "Another medal for the wall"]
    },
    comments: { pt: ["Que pace", "Parabéns pelo RP", "Bora correr junto", "Isso é {slang}", "Descansa essa perna", "Medalha linda", "Orgulho", "Qual prova é a próxima?"], en: ["Great pace", "Congrats on the PB", "Rest those legs", "Beautiful medal", "Next race?"] },
    groups: ["Assessoria Passo Firme", "Corredores do Parque", "Clube do Longão"],
    rivals: ["ciclismo", "crossfit", "academia"],
    jokes: ["a foto oficial da prova sempre no pior momento", "o relógio que perde o sinal no túnel", "o amigo que posta o pace mas não o percurso", "o gel que tem gosto de vela"]
  },
  {
    id: "academia", pt: "Academia", en: "Gym regulars", family: "sport",
    weight: 9, ageMin: 18, ageMax: 65,
    topics: ["academia", "treino", "hipertrofia", "foco", "shape"],
    slang: ["treino de perna", "bora pro treino", "shape", "cardio em jejum", "puxar ferro", "série até a falha", "pump", "monstro", "dieta limpa"],
    looks: ["fitted tank top and joggers", "gym gloves and shaker bottle", "headphones around the neck", "sports bra and leggings", "lifting belt and training shoes"],
    gear: ["coqueteleira", "luva de treino", "cinto de agachamento", "munhequeira", "garrafa de dois litros", "fone de ouvido"],
    posts: {
      pt: ["Dia de {slang}, ninguém me segura", "Quem faz perna na segunda tem o meu respeito #{tag}", "{joke}", "Treino feito, marmita comida, sono em dia", "Academia de {city} lotada às sete da noite", "Um ano de treino e a constância é o que mais me orgulha", "Pulei o cardio, me julguem", "Carga nova no supino", "Quem viu o {gear} perdido no vestiário?", "O pessoal do {rival} acha que é mais forte, vem conferir"],
      en: ["Leg day, nobody stops me", "Workout done, meal prep done #{tag}", "Gym is packed at 7 pm", "One year of consistency", "Skipped cardio, judge me", "New weight on the bench"]
    },
    comments: { pt: ["Monstro", "Bora treinar", "Shape tá vindo", "Perna é sagrado", "Isso é {slang}", "Constância é tudo", "Foco total", "Qual a divisão?"], en: ["Beast mode", "Consistency wins", "Leg day respect", "Keep going", "What split?"] },
    groups: ["Turma das Seis", "Ferro e Foco", "Monstros do Bairro"],
    rivals: ["crossfit", "corrida"],
    jokes: ["o aparelho ocupado por quem está no celular", "o cara que só treina braço", "o espelho que é o melhor amigo", "a marmita de frango com batata doce todo santo dia"]
  },
  {
    id: "crossfit", pt: "Crossfit", en: "Functional fitness crowd", family: "sport",
    weight: 3, ageMin: 20, ageMax: 55,
    topics: ["funcional", "wod", "box", "treino", "comunidade"],
    slang: ["WOD", "box", "tempo cap", "burpee", "PR", "AMRAP", "scale", "chão de suor", "coach"],
    looks: ["tight training shorts and tall socks", "wrist wraps and chalky hands", "minimalist training shoes", "tank top with box logo", "knee sleeves"],
    gear: ["corda de pular", "munhequeira", "joelheira", "magnésio", "caixa de salto", "kettlebell"],
    posts: {
      pt: ["O {slang} de hoje me deixou no chão", "PR no levantamento e o box inteiro gritou #{tag}", "{joke}", "Cem burpees, ninguém merece, todo mundo fez", "Comunidade do {group} é diferente", "O coach disse que era leve e mentiu", "Mão rasgada, coração feliz", "Gente do {rival} vem fazer um WOD com a gente", "Competição interna sábado em {city}", "Sem desculpa, só scale"],
      en: ["Today's workout destroyed me", "New PR and the whole box cheered #{tag}", "Hundred burpees, everyone finished", "Coach said it was light, it was not", "Torn hands, happy heart", "Community is everything"]
    },
    comments: { pt: ["Que PR", "Box tá on", "Burpee é sofrimento", "Isso é {slang}", "Bora WOD", "Coach mentiroso", "Orgulho", "Tempo bom"], en: ["Huge PR", "Burpees are pain", "Let's go", "Great time", "Proud of you"] },
    groups: ["Box Raiz", "Chão de Suor Funcional", "Família WOD"],
    rivals: ["academia", "corrida"],
    jokes: ["quem faz crossfit sempre avisa que faz crossfit", "o aquecimento que já é o treino", "o coach que conta errado de propósito", "o burpee como forma de castigo coletivo"]
  },
  {
    id: "artes_marciais", pt: "Artes marciais", en: "Martial artists (jiu-jitsu, muay thai)", family: "fight",
    weight: 4, ageMin: 18, ageMax: 55,
    topics: ["jiujitsu", "muaythai", "tatame", "luta", "faixa"],
    slang: ["oss", "rolar", "tatame", "raspagem", "finalizar", "bater", "faixa", "treino puxado", "sparring"],
    looks: ["white gi with worn belt", "rash guard and fight shorts", "cauliflower ear and short hair", "hand wraps and tank top", "sweat towel over shoulder"],
    gear: ["kimono", "faixa", "luva de muay thai", "bandagem", "caneleira", "protetor bucal"],
    posts: {
      pt: ["Treino puxado hoje, rolei com todo mundo, {slang}", "Faixa nova, responsabilidade nova #{tag}", "{joke}", "Respeito no tatame, sempre", "Sparring de muay thai com o {group}, canela doendo", "Bati três vezes e aprendi três coisas", "Campeonato regional em {city}, bora", "Kimono lavado, faixa amarrada, oss", "Quem nunca levou raspagem de faixa branca?", "O tatame ensina humildade"],
      en: ["Hard training today, rolled with everyone", "New belt, new responsibility #{tag}", "Respect on the mats", "Sparring session, shins hurting", "Tapped three times, learned three things", "Tournament in {city}, let's go"]
    },
    comments: { pt: ["Oss", "Parabéns pela faixa", "Treino bom", "Tatame ensina", "Isso é {slang}", "Bora rolar", "Respeito", "Canela de aço"], en: ["Oss", "Congrats on the belt", "Respect", "Good roll", "Keep training"] },
    groups: ["Equipe Tatame Firme", "Muay Thai da Vila", "Academia Raspagem"],
    rivals: ["capoeira", "crossfit"],
    jokes: ["a faixa branca que raspa o professor", "o kimono que encolhe na primeira lavagem", "o aquecimento que dura mais que a aula", "o amigo que finaliza todo mundo no churrasco"]
  },
  {
    id: "futebol", pt: "Futebol de várzea e torcida", en: "Amateur ball and fans", family: "sport",
    weight: 10, ageMin: 18, ageMax: 75,
    topics: ["futebol", "varzea", "pelada", "golaco", "torcida"],
    slang: ["pelada", "golaço", "resenha", "zagueiro raiz", "bola na rede", "chapéu", "caneta", "o time da casa", "juiz ladrão"],
    looks: ["team jersey and shorts", "shin guards and long socks", "cleats hanging over shoulder", "scarf in team colors", "bucket hat and sunglasses"],
    gear: ["chuteira", "caneleira", "bola", "colete de treino", "camisa do time", "cachecol"],
    posts: {
      pt: ["Pelada de quinta com o {group}, golaço de cabeça", "O time da casa joga domingo, quem vai? #{tag}", "{joke}", "Resenha pós-jogo é melhor que o jogo", "Várzea de {city} é patrimônio", "Dei uma caneta no zagueiro e fui expulso da amizade", "Juiz ladrão de novo, mas a gente ganhou", "Chuteira nova, gol garantido", "O {rival} pode ter seus jogos, mas o futebol é de todo mundo", "Final do campeonato do bairro sábado"],
      en: ["Thursday pickup game, scored a header", "Home team plays Sunday #{tag}", "Post-game hangout beats the game", "Nutmegged the defender", "Ref was terrible but we won", "Neighborhood final on Saturday"]
    },
    comments: { pt: ["Golaço", "Resenha boa", "Juiz ladrão", "Isso é {slang}", "Bora na próxima", "Que caneta", "Tô dentro", "Várzea é vida"], en: ["What a goal", "Ref was blind", "Count me in", "Great match", "Classic"] },
    groups: ["Unidos da Várzea FC", "Pelada de Quinta", "Torcida Organizada do Bairro"],
    rivals: ["esports", "academia"],
    jokes: ["o goleiro que só aceita jogar na linha", "o amigo que some na hora de pagar o campo", "o pênalti duvidoso de 2015 que ainda gera briga", "o zagueiro que chuta tudo pro mato"]
  },
  {
    id: "esports", pt: "Esports", en: "Esports players", family: "nerd",
    weight: 5, ageMin: 18, ageMax: 35,
    topics: ["esports", "ranked", "campeonato", "gameplay", "clutch"],
    slang: ["clutch", "ranked", "subir de elo", "tiltar", "carregar o time", "gg", "ping alto", "smurf", "jogada de highlight"],
    looks: ["team jersey with sponsor-free patches", "gaming headset around the neck", "hoodie and dyed hair", "fingerless compression sleeve", "LED lit room in the background"],
    gear: ["headset", "mouse leve", "teclado mecânico", "mousepad gigante", "cadeira gamer", "monitor de alta taxa"],
    posts: {
      pt: ["Fiz um {slang} de um contra quatro, ninguém acredita", "Subi de elo depois de três semanas de sofrimento #{tag}", "{joke}", "Campeonato amador em {city} sábado com o {group}", "Ping alto hoje, nem adianta jogar", "Tiltei e fui tomar água, maturidade", "Treino de cinco horas, mão doendo", "O povo do {rival} diz que não é esporte, vem jogar então", "Setup novo, {gear} chegou", "gg wp, time adversário jogou bem"],
      en: ["Clutched a one versus four", "Ranked up after three weeks #{tag}", "Amateur tournament in {city} on Saturday", "High ping, not even trying today", "Tilted, went to drink water, growth", "gg wp, they played well"]
    },
    comments: { pt: ["Que clutch", "gg", "Carregou demais", "Ping maldito", "Isso é {slang}", "Bora duo", "Smurf detectado", "Highlight do ano"], en: ["Insane clutch", "gg", "Carried hard", "Duo later?", "Highlight of the year"] },
    groups: ["Clã Ping Zero", "Time Clutch BR", "Os Cinco do Lan"],
    rivals: ["gamers_casuais", "futebol"],
    jokes: ["a internet que cai sempre no round decisivo", "o duo que culpa o suporte", "o amigo que é sempre o próximo profissional", "o teclado que leva a culpa da derrota"]
  },
  {
    id: "anime_cosplay", pt: "Anime e cosplay", en: "Anime and cosplay fans", family: "nerd",
    weight: 5, ageMin: 18, ageMax: 40,
    topics: ["anime", "cosplay", "manga", "evento", "otaku"],
    slang: ["otaku", "waifu", "arco", "temporada nova", "fanservice", "cosplayer", "evento de anime", "filler", "spoiler"],
    looks: ["colorful wig and costume armor", "oversized anime print hoodie", "cat ear headband", "school uniform style cosplay outfit", "tote bag full of pins"],
    gear: ["peruca", "lente colorida", "espuma EVA", "pistola de cola quente", "mangá", "chaveiro de personagem"],
    posts: {
      pt: ["Cosplay quase pronto pro evento de {city}, falta só a {gear}", "Esse arco é o melhor da história, não aceito debate #{tag}", "{joke}", "Encontro do {group} foi lindo, muito cosplay caprichado", "Temporada nova saiu e eu não durmo mais", "Sem spoiler, por favor, ainda tô no episódio 40", "Fiz armadura inteira de EVA, três semanas de cola quente", "Filler também tem seu valor", "O pessoal do {rival} acha que anime é desenho, coitados", "Coleção de mangá ganhou mais uma prateleira"],
      en: ["Cosplay almost ready for the con in {city}", "Best arc ever, no debate #{tag}", "No spoilers please", "Built full armor from foam", "New season dropped, I don't sleep anymore", "Manga shelf is growing again"]
    },
    comments: { pt: ["Cosplay perfeito", "Que arco", "Sem spoiler", "Isso é {slang}", "Me ensina a fazer", "Peruca linda", "Vai no evento?", "Fiel demais"], en: ["Perfect cosplay", "No spoilers", "Teach me", "So accurate", "See you at the con"] },
    groups: ["Clube do Mangá", "Cosplay da Garoa", "Otakus Unidos"],
    rivals: ["kpop", "rpg_mesa"],
    jokes: ["a peruca que custa mais que o aluguel", "o amigo que só vê anime dublado e não admite", "o filler que ninguém pula de verdade", "a cola quente que queima sempre o mesmo dedo"]
  },
  {
    id: "kpop", pt: "K-pop", en: "K-pop fans", family: "music",
    weight: 5, ageMin: 18, ageMax: 35,
    topics: ["kpop", "comeback", "fandom", "bias", "coreografia"],
    slang: ["comeback", "bias", "stan", "fancam", "lightstick", "photocard", "streaming coletivo", "visual", "era nova"],
    looks: ["pastel hair and oversized blazer", "photocard holder on a lanyard", "crop top and wide pants", "bucket hat and chunky sneakers", "glitter makeup"],
    gear: ["lightstick", "photocard", "álbum", "binder de cards", "faixa do grupo", "fone bluetooth"],
    posts: {
      pt: ["Comeback na sexta e eu já tô chorando", "Meu {slang} mudou o cabelo e eu preciso de um minuto #{tag}", "{joke}", "Trocando photocard no encontro do {group} em {city}", "Streaming coletivo hoje às oito, bora fandom", "Aprendi a coreografia inteira em dois dias", "Era nova, visual novo, vida nova", "O povo do {rival} implica com a gente mas dança escondido", "Álbum chegou e veio o card que eu queria", "Ensaio do cover sábado"],
      en: ["Comeback on Friday and I'm already crying", "My bias changed hair color, I need a minute #{tag}", "Card trading at the meetup", "Learned the whole choreo in two days", "New era, new look", "Got the card I wanted"]
    },
    comments: { pt: ["Socorro", "Bias perfeito", "Bora streaming", "Isso é {slang}", "Me dá esse card", "Coreografia impecável", "Chorei", "Era nova é tudo"], en: ["Help", "Perfect visuals", "Stream it", "Trade me that card", "Crying"] },
    groups: ["Fandom Estrela do Sul", "Cover Dance Lua Cheia", "Clube do Photocard"],
    rivals: ["anime_cosplay", "sertanejo"],
    jokes: ["o card repetido pela quinta vez", "o lightstick que só acende na hora errada", "a coreografia aprendida e esquecida no mesmo dia", "o bias que muda toda semana"]
  },
  {
    id: "metal", pt: "Metal", en: "Metalheads", family: "music",
    weight: 3, ageMin: 18, ageMax: 65,
    topics: ["metal", "headbanging", "show", "riff", "underground"],
    slang: ["bater cabeça", "roda punk", "riff pesado", "underground", "true", "camiseta de banda", "som pesado", "chifrinho", "blast beat"],
    looks: ["black band tee and long hair", "leather jacket with studs", "denim battle vest with patches", "combat boots", "silver rings and wristbands"],
    gear: ["guitarra", "pedal de distorção", "camiseta preta", "protetor auricular", "vinil", "baqueta"],
    posts: {
      pt: ["Show da banda do bairro em {city}, bati cabeça até o pescoço reclamar", "Riff novo saindo do ensaio do {group} #{tag}", "{joke}", "Metal não é barulho, é sentimento", "Vinil novo na coleção, som pesado de respeito", "Protetor auricular salva, use", "Galera do {rival} veio no show e curtiu, vitória", "Ensaio na garagem até meia noite", "Underground vive em {city}", "Camiseta preta é uniforme, não estilo"],
      en: ["Local band show in {city}, headbanged all night", "New riff from rehearsal #{tag}", "Metal is feeling, not noise", "New vinyl in the collection", "Wear ear protection", "Underground is alive"]
    },
    comments: { pt: ["Pesado demais", "Chifrinho pra cima", "Isso é {slang}", "Que riff", "Underground vive", "Bora no show", "True", "Som de respeito"], en: ["Heavy", "Horns up", "What a riff", "See you at the show", "Brutal"] },
    groups: ["Ferro Fundido", "Coletivo Underground do Sul", "Bangers da Garagem"],
    rivals: ["funk", "sertanejo", "emo"],
    jokes: ["o metaleiro que é o mais educado da festa", "a camiseta preta desbotada que ainda é a favorita", "a discussão sobre o que é true", "o pescoço doendo dois dias depois do show"]
  },
  {
    id: "funk", pt: "Funk", en: "Funk fans", family: "music",
    weight: 8, ageMin: 18, ageMax: 40,
    topics: ["funk", "baile", "batidao", "favela", "passinho"],
    slang: ["baile", "batidão", "passinho", "tá tranquilo, tá favorável", "envolvente", "mandar o passinho", "chave", "chavoso", "tamborzão"],
    looks: ["oversized jersey and gold chain", "bleached buzzcut with design", "bermuda and slides with socks", "sunglasses with colored lens", "crop top and wide pants"],
    gear: ["caixa de som", "corrente dourada", "boné aba reta", "óculos espelhado", "chinelo slide", "fone bluetooth"],
    posts: {
      pt: ["Baile de sexta em {city} foi pesado, batidão até amanhecer", "Ensaio de passinho com o {group} #{tag}", "{joke}", "Funk é cultura da quebrada e ninguém tira", "Caixa de som nova na laje", "Tá tranquilo, tá favorável", "O pessoal do {rival} critica mas sabe a letra toda", "MC novo do bairro tá vindo forte", "Batida nova saindo do estúdio de quarto", "Chavoso de domingo"],
      en: ["Friday party in {city}, beat until sunrise", "Dance practice #{tag}", "Funk is culture from the hood", "New speaker on the rooftop", "Everything is chill", "New local MC coming strong"]
    },
    comments: { pt: ["Pesadão", "Chave", "Isso é {slang}", "Bora pro baile", "Passinho brabo", "Tá favorável", "Batida monstra", "Envolvente"], en: ["Heavy beat", "Let's go", "Fire", "Sick moves", "Vibe"] },
    groups: ["Equipe Batidão", "Passinho da Laje", "Baile do Morro Alto"],
    rivals: ["metal", "sertanejo"],
    jokes: ["a caixa de som que acorda o bairro inteiro", "o amigo que jura que não sabe dançar e domina o passinho", "o grave que derruba quadro da parede", "o boné que nunca sai da cabeça"]
  },
  {
    id: "trap", pt: "Trap", en: "Trap fans", family: "music",
    weight: 5, ageMin: 18, ageMax: 35,
    topics: ["trap", "beat", "flow", "drip", "lancamento"],
    slang: ["drip", "flow", "beat", "feat", "lançamento", "808", "autotune", "tá no corre", "estilo"],
    looks: ["puffer jacket and designer-style chain", "dreads with beads", "cargo pants and chunky boots", "tinted rimless glasses", "grills and rings"],
    gear: ["microfone condensador", "placa de som", "fone de estúdio", "corrente", "beat na pasta", "notebook de produção"],
    posts: {
      pt: ["Beat novo saindo hoje, {slang} pesado", "Lançamento sexta com o {group} #{tag}", "{joke}", "Gravei em casa com {gear} e ficou absurdo", "Flow mudou, a vida também", "Show pequeno em {city}, casa cheia", "O pessoal do {rival} diz que trap é tudo igual, escuta direito", "808 que bate no peito", "Do quarto pro mundo", "Drip de segunda-feira"],
      en: ["New beat dropping today", "Release on Friday #{tag}", "Recorded at home, sounds crazy", "Flow changed, life changed", "Small show in {city}, packed", "From the bedroom to the world"]
    },
    comments: { pt: ["Drip absurdo", "Que flow", "Isso é {slang}", "Solta logo", "808 pesado", "Feat quando?", "Brabo", "Tá no corre"], en: ["Crazy drip", "Drop it", "That flow", "Feat when?", "Hard"] },
    groups: ["Coletivo 808", "Drip da Zona Norte", "Estúdio do Quarto"],
    rivals: ["pagode", "hiphop_grafite"],
    jokes: ["o autotune que salva qualquer ensaio", "o beat que todo mundo diz que é exclusivo", "o lançamento adiado pela quarta vez", "o drip comprado em doze vezes"]
  },
  {
    id: "pagode", pt: "Pagode", en: "Pagode fans", family: "music",
    weight: 7, ageMin: 18, ageMax: 65,
    topics: ["pagode", "roda", "samba", "churrasco", "domingo"],
    slang: ["roda de pagode", "cavaco", "tantã", "sofrência boa", "resenha", "domingo de pagode", "banjo", "som de raiz", "partido alto"],
    looks: ["linen shirt open at the collar", "white sneakers and bucket hat", "gold chain and wristwatch", "floral button up shirt", "neat fade haircut"],
    gear: ["cavaquinho", "pandeiro", "tantã", "banjo", "rebolo", "cooler"],
    posts: {
      pt: ["Roda de pagode no quintal, churrasco e família", "Domingo em {city} pede pagode #{tag}", "{joke}", "Aprendi a tocar {gear} e agora ninguém me para", "Pagode do {group} sábado, chega cedo", "Letra de amor que fala direto com o coração", "O pessoal do {rival} chega na roda e fica até o fim", "Cavaco afinado, voz rouca, feliz", "Partido alto é escola", "Sofrência boa não machuca"],
      en: ["Backyard pagode and barbecue", "Sunday in {city} calls for pagode #{tag}", "Learned to play {gear}", "Love songs straight to the heart", "Tuned strings, hoarse voice, happy", "Saturday jam with the crew"]
    },
    comments: { pt: ["Que roda", "Isso é {slang}", "Me chama", "Domingo perfeito", "Cavaco lindo", "Saudade", "Bora", "Som de raiz"], en: ["Beautiful jam", "Invite me", "Perfect Sunday", "So good", "Count me in"] },
    groups: ["Pagode do Quintal", "Roda dos Amigos", "Grupo Coração Batucando"],
    rivals: ["sertanejo", "trap"],
    jokes: ["o tio que pede a mesma música três vezes", "o pandeiro que some no fim da roda", "a roda que começa às duas e acaba amanhã", "o cavaco desafinado que ninguém tem coragem de avisar"]
  },
  {
    id: "sertanejo", pt: "Sertanejo", en: "Sertanejo fans", family: "music",
    weight: 9, ageMin: 18, ageMax: 70,
    topics: ["sertanejo", "modao", "viola", "rodeio", "sofrencia"],
    slang: ["modão", "sofrência", "viola caipira", "bão demais", "trem bão", "chapéu na cabeça", "rodeio", "moda de viola", "uai"],
    looks: ["plaid shirt and cowboy hat", "big belt buckle and jeans", "leather boots", "fitted denim jacket", "braided leather bracelet"],
    gear: ["viola caipira", "chapéu", "bota", "fivela grande", "caminhonete velha", "cooler"],
    posts: {
      pt: ["Modão no volume máximo e saudade no peito", "Rodeio em {city} esse fim de semana #{tag}", "{joke}", "Viola afinada, roda de amigos, trem bão", "Sofrência de segunda feira", "O pessoal do {rival} implica mas canta junto no karaokê", "Show da dupla do interior foi bão demais", "Moda de viola é raiz, respeita", "Chapéu novo pro rodeio", "Churrasco com o {group} e sertanejo raiz"],
      en: ["Classic country songs loud and heart full", "Rodeo in {city} this weekend #{tag}", "Tuned guitar, good friends", "Monday heartbreak songs", "Local duo show was great", "New hat for the rodeo"]
    },
    comments: { pt: ["Bão demais", "Modão é vida", "Isso é {slang}", "Uai, que lindo", "Sofri junto", "Bora pro rodeio", "Raiz", "Trem bão"], en: ["So good", "Heartbreak classic", "Rodeo time", "Pure roots", "Love it"] },
    groups: ["Comitiva Estrada Velha", "Violeiros do Cerrado", "Turma do Modão"],
    rivals: ["funk", "metal", "pagode"],
    jokes: ["a moda que todo mundo canta errado", "o amigo que chora em toda música", "a caminhonete que só liga no tranco", "o chapéu que vai pra tudo, até casamento"]
  },
  {
    id: "rave", pt: "Música eletrônica", en: "Rave and electronic music crowd", family: "music",
    weight: 4, ageMin: 18, ageMax: 45,
    topics: ["eletronica", "rave", "techno", "pista", "set"],
    slang: ["pista", "set", "drop", "line-up", "after", "vibe", "BPM", "nascer do sol na pista", "groove"],
    looks: ["mesh top and cargo pants", "holographic sunglasses", "festival wristbands", "glitter on the cheeks", "black outfit with silver details"],
    gear: ["fone de DJ", "controladora", "protetor auricular", "pochete", "garrafa de água", "leque"],
    posts: {
      pt: ["Set de cinco horas e o drop final foi absurdo", "Line-up saiu e já tô contando os dias #{tag}", "{joke}", "Festa do {group} em {city}, vibe perfeita", "Hidrate-se, use protetor auricular, cuide dos amigos", "Nascer do sol na pista é religião", "Estou aprendendo a mixar na {gear}", "Techno às sete da manhã cura", "O pessoal do {rival} acha que é tudo igual, mas vem pra pista", "Groove certo, gente boa, noite perfeita"],
      en: ["Five hour set and the final drop was unreal", "Lineup is out #{tag}", "Hydrate and look after your friends", "Sunrise on the dancefloor", "Learning to mix", "Right groove, good people"]
    },
    comments: { pt: ["Que drop", "Vibe absurda", "Isso é {slang}", "Bora pra pista", "Set perfeito", "Line-up brabo", "Hidrata", "Groove"], en: ["What a drop", "Great vibes", "See you on the floor", "Perfect set", "Hydrate"] },
    groups: ["Coletivo Pulso", "Pista Aberta", "Groove do Galpão"],
    rivals: ["sertanejo", "metal"],
    jokes: ["o amigo que só chega no after", "o leque que salva a noite inteira", "a pochete que guarda tudo e nada", "o DJ que diz que vai tocar só uma hora"]
  },
  {
    id: "emo", pt: "Emo", en: "Emo kids, now adults", family: "music",
    weight: 3, ageMin: 22, ageMax: 40,
    topics: ["emo", "nostalgia", "franja", "rock", "sentimento"],
    slang: ["franja de lado", "sentimento", "música triste", "nostalgia", "fotolog", "lápis no olho", "rock de garagem", "emo raiz", "show de reunião"],
    looks: ["side swept black fringe", "skinny jeans and studded belt", "striped arm warmers", "heavy eyeliner", "band hoodie and checkered sneakers"],
    gear: ["lápis de olho", "cinto de rebite", "all star surrado", "CD antigo", "chapinha", "guitarra velha"],
    posts: {
      pt: ["Ouvindo as músicas de 2007 e sentindo tudo de novo", "Show de reunião da banda do bairro em {city} #{tag}", "{joke}", "Franja não volta, mas o sentimento sim", "Achei meu {gear} no armário e chorei", "Encontro do {group} com playlist de nostalgia", "O {rival} pode ter a mesma cor de roupa mas não é a mesma coisa", "Emo raiz paga boleto mas não esquece", "Cantei a música inteira gritando no carro", "Ser emo aos trinta é terapia barata"],
      en: ["Listening to 2007 songs and feeling everything", "Reunion show in {city} #{tag}", "The fringe is gone, the feelings stay", "Found my old {gear}", "Screamed the whole song in the car", "Emo at thirty is cheap therapy"]
    },
    comments: { pt: ["Nostalgia pura", "Chorei", "Isso é {slang}", "Franja eterna", "Me leva", "Emo raiz", "Sentimento demais", "Que época"], en: ["Pure nostalgia", "Crying", "Take me back", "Still emo", "Feelings"] },
    groups: ["Franja Eterna", "Clube dos Sentimentos", "Turma do Fotolog"],
    rivals: ["goth", "metal"],
    jokes: ["a chapinha queimando a testa", "o fotolog que ninguém pode achar", "a mãe dizendo que era fase", "o cinto de rebite que trava o detector"]
  },
  {
    id: "goth", pt: "Góticos", en: "Goths", family: "style",
    weight: 2, ageMin: 18, ageMax: 60,
    topics: ["gotico", "darkwave", "pretoebranco", "noite", "poesia"],
    slang: ["darkwave", "noite gótica", "preto básico", "romantismo sombrio", "pós-punk", "veludo", "cemitério histórico", "lua cheia", "alma antiga"],
    looks: ["long black velvet coat", "pale makeup and dark lipstick", "lace gloves and silver cross jewelry", "platform boots", "corset over black blouse"],
    gear: ["sobretudo preto", "batom escuro", "bota de plataforma", "anel de prata", "livro de poesia", "guarda-chuva preto"],
    posts: {
      pt: ["Noite gótica em {city} sábado, preto obrigatório", "Visitei um cemitério histórico, arquitetura linda #{tag}", "{joke}", "Darkwave e chuva, combinação perfeita", "Sobretudo novo e o calor de quarenta graus", "Poesia sombria e chá quente", "O {rival} diz que somos iguais, discordamos educadamente", "Encontro do {group} com leitura de poemas", "Lua cheia hoje, ninguém me chama", "Preto não é luto, é estilo"],
      en: ["Goth night in {city} on Saturday", "Visited a historic cemetery #{tag}", "Darkwave and rain", "Black velvet in forty degrees", "Dark poetry and hot tea", "Full moon tonight"]
    },
    comments: { pt: ["Elegância sombria", "Que look", "Isso é {slang}", "Preto perfeito", "Lindo demais", "Bora na noite", "Poético", "Lua cheia"], en: ["Dark elegance", "Love the look", "Gorgeous", "So poetic", "See you there"] },
    groups: ["Corvos da Noite", "Coletivo Veludo Negro", "Sarau Sombrio"],
    rivals: ["emo", "influencers_nicho"],
    jokes: ["o sobretudo no verão brasileiro", "o protetor solar fator cem", "a pessoa gótica mais doce do mundo", "o guarda-chuva preto que é também acessório"]
  },
  {
    id: "punk", pt: "Punk", en: "Punks", family: "music",
    weight: 2, ageMin: 18, ageMax: 60,
    topics: ["punk", "diy", "hardcore", "fanzine", "show"],
    slang: ["faça você mesmo", "hardcore", "fanzine", "roda", "três acordes", "coletivo", "show de porão", "contra o sistema", "autogestão"],
    looks: ["mohawk and leather jacket", "safety pins and patches", "ripped black jeans", "combat boots with red laces", "handmade band shirt"],
    gear: ["jaqueta com patch", "alfinete", "fanzine", "baixo surrado", "xerox", "coturno"],
    posts: {
      pt: ["Show de porão em {city}, três bandas e muito suor", "Fanzine nova saindo do {group} #{tag}", "{joke}", "Faça você mesmo, sempre", "Três acordes e uma verdade", "Patch novo costurado na mão", "O {rival} pode ser pesado, mas punk é atitude", "Feira de zines domingo", "Coletivo organizando oficina gratuita de serigrafia", "Hardcore é comunidade"],
      en: ["Basement show in {city}", "New zine from the collective #{tag}", "Do it yourself, always", "Three chords and the truth", "Sewed a new patch by hand", "Hardcore is community"]
    },
    comments: { pt: ["Faça você mesmo", "Isso é {slang}", "Roda neles", "Zine linda", "Bora no show", "Atitude", "Coletivo forte", "Três acordes bastam"], en: ["DIY forever", "See you at the show", "Great zine", "Community", "Loud"] },
    groups: ["Coletivo Porão", "Zine Rasgada", "Alfinete e Atitude"],
    rivals: ["metal", "influencers_nicho"],
    jokes: ["a jaqueta que nunca foi lavada por princípio", "a xerox mais cara que o show", "o punk que mora com a mãe e lava a louça", "o moicano que leva uma hora pra montar"]
  },
  {
    id: "hiphop_grafite", pt: "Hip-hop e grafite", en: "Hip-hop and graffiti artists", family: "art",
    weight: 4, ageMin: 18, ageMax: 55,
    topics: ["hiphop", "grafite", "rap", "batalha", "muralismo"],
    slang: ["batalha de rima", "freestyle", "spray", "muro autorizado", "rima", "quebrada", "cypher", "salve", "breaking"],
    looks: ["oversized hoodie and bucket hat", "paint stained jeans", "respirator mask hanging on the neck", "fresh white sneakers", "tracksuit and gold hoops"],
    gear: ["lata de spray", "bico de spray", "caderno de rima", "máscara de proteção", "caixa de som", "papelão de breaking"],
    posts: {
      pt: ["Mural novo autorizado na escola de {city}, ficou lindo", "Batalha de rima na praça sábado, salve {group} #{tag}", "{joke}", "Freestyle até a voz acabar", "Hip-hop salvou muita gente da quebrada", "Comprei bico novo e o traço mudou", "Cypher de domingo com breaking e rima", "O pessoal do {rival} tem flow mas a gente tem história", "Oficina gratuita de grafite pra adultos no centro cultural", "Rima escrita no caderno às três da manhã"],
      en: ["New authorized mural in {city}", "Rap battle at the square #{tag}", "Freestyle until the voice is gone", "Hip-hop saved a lot of people", "Sunday cypher with breaking", "Free graffiti workshop for adults"]
    },
    comments: { pt: ["Salve", "Que traço", "Rima pesada", "Isso é {slang}", "Mural lindo", "Respeito", "Cultura viva", "Bora na batalha"], en: ["Respect", "Clean lines", "Heavy bars", "Beautiful mural", "Culture"] },
    groups: ["Coletivo Muro Vivo", "Batalha da Praça", "Cypher do Viaduto"],
    rivals: ["trap", "punk"],
    jokes: ["a lata que acaba no último detalhe", "o MC que esquece a rima e inventa melhor", "o mural que todo vizinho quer na própria parede", "o b-boy que treina na cozinha"]
  },
  {
    id: "tuning", pt: "Tuning e carros", en: "Car tuning crowd", family: "wheels",
    weight: 4, ageMin: 18, ageMax: 50,
    topics: ["tuning", "carro", "rebaixado", "encontro", "som"],
    slang: ["rebaixado", "suspensão a ar", "roda de aro grande", "encontro de carros", "som automotivo", "turbinado", "estalo", "camber", "carro de projeto"],
    looks: ["fitted cap and racing jacket", "grease on the hands", "car club tee", "sunglasses on the head", "keys with keychain clipped to the belt"],
    gear: ["roda aro 17", "chave de impacto", "macaco hidráulico", "cera automotiva", "módulo de som", "kit de polimento"],
    posts: {
      pt: ["Carro de projeto finalmente no chão", "Encontro de carros em {city} domingo, só respeito #{tag}", "{joke}", "Polimento de seis horas, brilho de espelho", "Roda nova chegou, {slang}", "Carro bonito parado é melhor que carro feio andando", "Galera do {group} lotou o estacionamento", "O {rival} diz que carro rebaixado não passa em lombada, é verdade", "Som automotivo no volume certo, respeitando vizinho", "Projeto de três anos e ainda não acabou"],
      en: ["Project car finally slammed", "Car meet in {city} on Sunday #{tag}", "Six hours of polishing", "New wheels arrived", "Three year project still not done", "The crew filled the parking lot"]
    },
    comments: { pt: ["Que projeto", "No chão", "Isso é {slang}", "Brilho absurdo", "Roda linda", "Bora no encontro", "Carro de respeito", "Quanto de camber?"], en: ["Clean build", "Slammed", "Great shine", "See you at the meet", "Nice wheels"] },
    groups: ["Rebaixados do Litoral", "Clube do Projeto", "Encontro Garagem Aberta"],
    rivals: ["motoclube", "caminhoneiros"],
    jokes: ["a lombada como inimiga mortal", "o projeto que nunca acaba", "o porta-malas que é só caixa de som", "o carro mais caro que a casa"]
  },
  {
    id: "caminhoneiros", pt: "Caminhoneiros", en: "Truckers", family: "work",
    weight: 4, ageMin: 25, ageMax: 70,
    topics: ["caminhao", "estrada", "frete", "carreta", "rodovia"],
    slang: ["trecho", "carreta", "frete bom", "posto de parada", "rodar a noite", "trecheiro", "boleia", "cabine", "chão de rodovia"],
    looks: ["plaid shirt and cap", "sunburned left arm", "work jeans and boots", "reflective vest", "thermos in hand"],
    gear: ["garrafa térmica", "rádio amador", "lona", "cinta de amarração", "chave de roda", "lanterna"],
    posts: {
      pt: ["Três mil quilômetros nessa semana, saudade de casa", "Pôr do sol na rodovia perto de {city} #{tag}", "{joke}", "Café de posto às quatro da manhã, companheiro fiel", "Frete bom é raro, quando aparece agradece", "Parceiros do {group} ajudaram na troca de pneu", "Dirija com cuidado, a carreta não freia como carro", "Cabine arrumada é casa sobre rodas", "Chegando em casa depois de vinte dias", "Estrada esburacada perto de {city}, cuidado"],
      en: ["Three thousand kilometers this week", "Sunset on the highway #{tag}", "Gas station coffee at 4 am", "Trucks don't brake like cars", "Home after twenty days", "Potholes near {city}, careful"]
    },
    comments: { pt: ["Boa viagem", "Deus te guie", "Volta em paz", "Isso é {slang}", "Saudade da estrada", "Trecho pesado", "Respeito ao caminhoneiro", "Que vista"], en: ["Safe travels", "Respect", "Beautiful view", "Come home safe", "Long haul"] },
    groups: ["Irmãos do Trecho", "Rádio Faixa Livre", "Comboio do Sul"],
    rivals: ["tuning", "motoclube"],
    jokes: ["o posto que tem o melhor pastel do país", "o GPS que manda carreta por estrada de terra", "o rádio que só pega no alto da serra", "o colega que conhece todo frentista pelo nome"]
  },
  {
    id: "pesca", pt: "Pesca esportiva", en: "Anglers", family: "outdoors",
    weight: 5, ageMin: 20, ageMax: 75,
    topics: ["pesca", "rio", "tucunare", "pescaria", "solta"],
    slang: ["pesque e solte", "fisgada", "linha arrebentou", "isca artificial", "barranco", "rancho de pesca", "peixe de respeito", "história de pescador", "tralha"],
    looks: ["wide brim hat and fishing vest", "long sleeve UV shirt", "polarized sunglasses", "rubber boots", "neck gaiter"],
    gear: ["vara de carretilha", "molinete", "caixa de iscas", "puçá", "linha multifilamento", "colete salva-vidas"],
    posts: {
      pt: ["Tucunaré de respeito, pesque e solte sempre", "Rancho de pesca perto de {city} com o {group} #{tag}", "{joke}", "Linha arrebentou bem na hora da fisgada", "Saí às quatro, voltei com história e sem peixe", "Pescaria é terapia com barro", "Caixa de iscas organizada é felicidade", "O {rival} pode ter as ondas, a gente tem o silêncio", "Rio cheio, peixe escondido", "Soltei e ele foi embora feliz"],
      en: ["Big peacock bass, catch and release", "Fishing camp near {city} #{tag}", "Line snapped right at the strike", "Fishing is muddy therapy", "Organized tackle box is joy", "Released it, it swam away happy"]
    },
    comments: { pt: ["Que peixe", "Pesque e solte", "Isso é {slang}", "História de pescador?", "Bora no rancho", "Peixe de respeito", "Inveja", "Qual isca?"], en: ["Nice fish", "Catch and release", "Fish story?", "What lure?", "Beautiful"] },
    groups: ["Amigos do Barranco", "Clube Linha Esticada", "Pescadores do Rio Manso"],
    rivals: ["surf", "jardinagem"],
    jokes: ["o peixe que cresce a cada vez que a história é contada", "o amigo que só leva cerveja e reclama", "a isca cara que vira enfeite de árvore", "o rio que estava melhor semana passada"]
  },
  {
    id: "garimpo_vintage", pt: "Garimpo vintage", en: "Vintage hunters", family: "style",
    weight: 3, ageMin: 20, ageMax: 60,
    topics: ["vintage", "garimpo", "brecho", "retro", "achado"],
    slang: ["garimpo", "achado", "peça única", "brechó", "anos 70", "feira de antiguidades", "pátina", "raridade", "reaproveitar"],
    looks: ["high waisted vintage jeans", "patterned silk scarf", "round retro sunglasses", "oversized blazer from the eighties", "leather loafers"],
    gear: ["sacola de pano", "lupa", "fita métrica", "escova de suede", "tecido para polir", "caderno de achados"],
    posts: {
      pt: ["Garimpo de sábado na feira de antiguidades de {city}", "Achei uma jaqueta dos anos 80 por quinze reais #{tag}", "{joke}", "Peça única, história única", "Moda circular é o futuro", "Restaurei uma cadeira com pátina linda", "O {rival} compra novo, a gente compra com história", "Bazar do {group} domingo", "Brechó novo no centro, garimpo prometido", "Vitrola antiga funcionando depois de trinta anos"],
      en: ["Saturday hunt at the antique fair", "Eighties jacket for almost nothing #{tag}", "One of a kind piece", "Circular fashion is the future", "Restored an old chair", "Old record player working again"]
    },
    comments: { pt: ["Que achado", "Peça única", "Isso é {slang}", "Onde foi?", "Inveja boa", "Raridade", "Lindo", "Me leva no próximo"], en: ["What a find", "One of a kind", "Where?", "Jealous", "Gorgeous"] },
    groups: ["Garimpeiras da Feira", "Clube do Brechó", "Retrô Coletivo"],
    rivals: ["influencers_nicho", "colecionadores"],
    jokes: ["o casaco de lã comprado no verão", "a peça que era da avó de alguém e agora tem nova avó", "o achado que não cabe no carro", "a feira que abre às seis e às sete já acabou"]
  },
  {
    id: "colecionadores", pt: "Colecionadores", en: "Collectors", family: "nerd",
    weight: 3, ageMin: 20, ageMax: 75,
    topics: ["colecao", "raridade", "figura", "moedas", "selos"],
    slang: ["peça rara", "lacrado", "edição limitada", "completar a coleção", "estante", "troca", "conservação", "repetida", "item de vitrine"],
    looks: ["cotton gloves and magnifying glass", "cardigan and reading glasses", "tote bag with collectibles", "neat button shirt", "lanyard with convention badge"],
    gear: ["estante de vidro", "álbum de selos", "luva de algodão", "lupa", "caixa acrílica", "catálogo"],
    posts: {
      pt: ["Completei a coleção depois de dez anos", "Peça rara chegou lacrada #{tag}", "{joke}", "Feira de troca em {city} domingo", "Estante nova, organização nova", "Encontro do {group} com muita troca boa", "O {rival} acha que é velharia, eu acho que é história", "Moeda antiga achada na gaveta do avô", "Conservação é tudo", "Faltam só três peças"],
      en: ["Finished the collection after ten years", "Rare piece arrived sealed #{tag}", "Trade fair in {city} on Sunday", "New shelf, new order", "Old coin from grandpa's drawer", "Only three pieces left"]
    },
    comments: { pt: ["Raridade", "Que estante", "Isso é {slang}", "Tem pra troca?", "Lacrado ainda", "Coleção linda", "Inveja", "Quanto tempo?"], en: ["So rare", "Great shelf", "Trade?", "Still sealed", "Beautiful"] },
    groups: ["Clube da Estante", "Filatelistas do Centro", "Troca Justa"],
    rivals: ["garimpo_vintage", "memeiros"],
    jokes: ["a peça repetida que ninguém quer trocar", "a família perguntando quando vai vender", "a estante que nunca é suficiente", "o lacre que jamais será aberto"]
  },
  {
    id: "fotografia", pt: "Fotografia", en: "Photographers", family: "art",
    weight: 4, ageMin: 18, ageMax: 70,
    topics: ["fotografia", "foto", "luz", "analogico", "retrato"],
    slang: ["luz dourada", "hora azul", "abertura", "filme analógico", "revelar", "enquadramento", "granulação", "rua", "clique"],
    looks: ["camera strap across the chest", "vest with many pockets", "beanie and dark clothes", "film canisters in pocket", "glasses pushed up on the head"],
    gear: ["câmera", "lente fixa", "tripé", "filme analógico", "cartão de memória", "rebatedor"],
    posts: {
      pt: ["Luz dourada no centro de {city}, saí correndo", "Revelei o filme e só três fotos prestaram #{tag}", "{joke}", "Saída fotográfica com o {group} sábado", "Fotografia de rua é paciência e respeito", "Lente fixa nova, enquadramento novo", "Hora azul é a hora mais linda", "O {rival} tira foto de comida, eu tiro de gente", "Exposição coletiva aberta no centro cultural", "Granulação também é poesia"],
      en: ["Golden light downtown", "Developed the roll, three good shots #{tag}", "Photo walk on Saturday", "Street photography is patience and respect", "Blue hour is the best hour", "Grain is poetry too"]
    },
    comments: { pt: ["Que luz", "Enquadramento perfeito", "Isso é {slang}", "Qual lente?", "Analógico?", "Lindo", "Exposição quando?", "Que clique"], en: ["Great light", "Perfect framing", "What lens?", "Film?", "Stunning"] },
    groups: ["Clube do Clique", "Coletivo Luz de Rua", "Laboratório Analógico"],
    rivals: ["influencers_nicho", "foodies"],
    jokes: ["o filme que ficou na câmera por dois anos", "a lente que custa mais que o carro", "o fotógrafo que nunca aparece nas fotos", "a frase meu celular tira foto melhor"]
  },
  {
    id: "jardinagem", pt: "Jardinagem", en: "Gardeners", family: "home",
    weight: 5, ageMin: 25, ageMax: 80,
    topics: ["jardim", "horta", "compostagem", "flores", "mudas"],
    slang: ["horta", "muda", "compostagem", "adubo", "rega", "poda", "terra boa", "minhocário", "dedo verde"],
    looks: ["straw hat and gardening gloves", "linen apron with dirt", "rubber garden boots", "cotton shirt with rolled sleeves", "flower behind the ear"],
    gear: ["regador", "tesoura de poda", "luva de jardinagem", "pá pequena", "composteira", "vaso de barro"],
    posts: {
      pt: ["Primeiro tomate da horta, emoção", "Compostagem funcionando, terra preta linda #{tag}", "{joke}", "Troca de mudas do {group} domingo", "Poda feita, roseira agradece", "Chuva em {city}, jardim feliz", "Minhocário é o pet mais trabalhador", "O {rival} tem planta de apartamento, eu tenho quintal", "Alface colhida agora vira salada", "Quem planta flor colhe sorriso"],
      en: ["First tomato from the garden", "Compost is working #{tag}", "Seedling swap on Sunday", "Pruned the roses", "Rain in {city}, happy garden", "Fresh lettuce for lunch"]
    },
    comments: { pt: ["Que horta", "Dedo verde", "Isso é {slang}", "Me dá uma muda", "Lindo demais", "Terra boa", "Inspiração", "Qual adubo?"], en: ["Green thumb", "Beautiful garden", "Share a cutting?", "So fresh", "Inspiring"] },
    groups: ["Horta Comunitária da Vila", "Troca de Mudas", "Clube da Compostagem"],
    rivals: ["plant_moms", "pesca"],
    jokes: ["a formiga como inimiga oficial", "o tomate que custou mais caro que no mercado", "o vizinho que pega uma folha de cada vez", "a planta que morre só de olhar"]
  },
  {
    id: "foodies", pt: "Foodies", en: "Foodies", family: "food",
    weight: 7, ageMin: 18, ageMax: 65,
    topics: ["comida", "gastronomia", "receita", "boteco", "sabor"],
    slang: ["comida de verdade", "boteco raiz", "harmonização", "ponto certo", "crocância", "umami", "prato do dia", "PF caprichado", "sabor de casa"],
    looks: ["linen shirt and round glasses", "tote bag with fresh produce", "casual chef apron", "notebook and pen", "colorful patterned scarf"],
    gear: ["faca de chef", "panela de ferro", "tábua de madeira", "termômetro culinário", "caderno de receitas", "frigideira"],
    posts: {
      pt: ["PF caprichado no centro de {city}, comida de verdade", "Testei uma receita de feijoada da avó #{tag}", "{joke}", "Ponto certo da carne é ciência", "Boteco raiz com o {group}", "Feira de domingo rende o cardápio da semana", "Pastel de feira é patrimônio nacional", "O {rival} tira foto do prato, eu como antes de esfriar", "Nova {gear} e a cozinha virou outra", "Crocância perfeita no torresmo"],
      en: ["Great plate lunch downtown", "Tried grandma's feijoada recipe #{tag}", "Perfect doneness is science", "Sunday market sets the weekly menu", "Market pastel is a national treasure", "Crispy pork belly perfection"]
    },
    comments: { pt: ["Que delícia", "Me chama", "Isso é {slang}", "Receita?", "Fome agora", "Ponto perfeito", "Onde fica?", "Comida de verdade"], en: ["Delicious", "Recipe please", "Now I'm hungry", "Where is this?", "Perfect"] },
    groups: ["Confraria do Garfo", "Clube do Boteco", "Panela Velha"],
    rivals: ["confeitaria", "fotografia"],
    jokes: ["a comida que esfria esperando a foto", "o tempero da avó que ninguém consegue copiar", "a porção pra dois que alimenta seis", "o boteco que só existe no fim de semana"]
  },
  {
    id: "confeitaria", pt: "Confeitaria", en: "Bakers", family: "food",
    weight: 4, ageMin: 18, ageMax: 75,
    topics: ["confeitaria", "bolo", "doce", "fermentacao", "pao"],
    slang: ["massa descansando", "fermentação natural", "ponto de fio", "chantininho", "levain", "glacê", "forno quente", "bolo caseiro", "encomenda"],
    looks: ["flour dusted apron", "hair tied in a scarf", "pastel striped shirt", "rolled sleeves and oven mitt", "round glasses dusted with flour"],
    gear: ["batedeira", "espátula", "bico de confeitar", "forma de bolo", "balança de cozinha", "fermento natural"],
    posts: {
      pt: ["Pão de fermentação natural saiu do forno lindo", "Bolo de aniversário com três andares #{tag}", "{joke}", "Brigadeiro no ponto certo é arte", "Encomendas abertas pro fim de semana em {city}", "Levain fez aniversário de um ano", "Oficina do {group} sábado", "O {rival} sabe cozinhar, mas sobremesa é ciência", "Bolo caseiro com café é cura", "Glacê não colaborou, mas o sabor salvou"],
      en: ["Sourdough came out beautiful", "Three tier birthday cake #{tag}", "Perfect fudge balls are art", "Orders open for the weekend", "My starter is one year old", "Homemade cake and coffee heal"]
    },
    comments: { pt: ["Que lindo", "Quero um pedaço", "Isso é {slang}", "Faz encomenda?", "Receita?", "Ponto perfeito", "Cheirinho daqui", "Arte"], en: ["Gorgeous", "I want a slice", "Recipe?", "Perfect crumb", "Art"] },
    groups: ["Ateliê do Forno", "Clube do Levain", "Doceiras da Vila"],
    rivals: ["foodies", "academia"],
    jokes: ["o levain que tem nome e é tratado como filho", "a balança que não aceita olhômetro", "o bolo que afunda bem na hora da foto", "a família que só aparece em dia de fornada"]
  },
  {
    id: "artesanato", pt: "Artesanato", en: "Crafters", family: "craft",
    weight: 5, ageMin: 20, ageMax: 80,
    topics: ["artesanato", "croche", "bordado", "feitoamao", "feira"],
    slang: ["feito à mão", "crochê", "ponto alto", "bordado livre", "macramê", "linha boa", "peça autoral", "amigurumi", "feirinha"],
    looks: ["handmade crochet vest", "embroidered denim jacket", "colorful knit cardigan", "beaded necklace", "tote bag full of yarn"],
    gear: ["agulha de crochê", "bastidor", "novelo", "tesoura de arremate", "linha de algodão", "caixa de miçangas"],
    posts: {
      pt: ["Blusa de crochê terminada depois de um mês", "Feirinha de artesanato em {city} sábado #{tag}", "{joke}", "Bordado livre é meditação", "Encontro do {group} com chá e linha", "Amigurumi novo saindo", "Peça autoral vendida, coração feliz", "O {rival} imprime em 3D, eu faço ponto por ponto", "Novelo novo, ideia nova", "Macramê pendurado na sala"],
      en: ["Crochet top finished after a month", "Craft fair in {city} on Saturday #{tag}", "Embroidery is meditation", "New amigurumi coming", "Sold a handmade piece", "Macrame on the wall"]
    },
    comments: { pt: ["Que capricho", "Feito à mão", "Isso é {slang}", "Me ensina", "Faz por encomenda?", "Lindo demais", "Que ponto", "Paciência de ouro"], en: ["So detailed", "Handmade love", "Teach me", "Gorgeous", "Patience of gold"] },
    groups: ["Linhas e Laços", "Clube do Crochê", "Feirinha das Artesãs"],
    rivals: ["makers", "garimpo_vintage"],
    jokes: ["o gato que acha que o novelo é dele", "a peça que vende por menos do que custou", "a pergunta você que fez é sempre um elogio", "o projeto começado e esquecido na gaveta"]
  },
  {
    id: "makers", pt: "Makers", en: "Makers and DIY builders", family: "craft",
    weight: 3, ageMin: 18, ageMax: 65,
    topics: ["maker", "impressao3d", "eletronica", "diy", "oficina"],
    slang: ["protótipo", "impressão 3D", "solda", "gambiarra elegante", "placa", "faça você mesmo", "filamento", "corte a laser", "oficina"],
    looks: ["safety glasses on the forehead", "work apron with tools", "flannel shirt and cargo pants", "solder burn on the finger", "headlamp"],
    gear: ["impressora 3D", "ferro de solda", "multímetro", "filamento", "furadeira", "paquímetro"],
    posts: {
      pt: ["Protótipo funcionou de primeira, desconfiado", "Imprimi uma peça pra consertar a geladeira #{tag}", "{joke}", "Encontro do {group} no espaço maker de {city}", "Gambiarra elegante é engenharia", "Solda limpa, coração tranquilo", "O {rival} faz crochê, eu imprimo, a gente se respeita", "Oficina organizada dura uma semana", "Novo {gear} chegou, projetos infinitos", "Consertar é melhor que jogar fora"],
      en: ["Prototype worked first try, suspicious", "Printed a part to fix the fridge #{tag}", "Maker space meetup in {city}", "Elegant hacks are engineering", "Clean solder joint", "Fixing beats throwing away"]
    },
    comments: { pt: ["Genial", "Gambiarra elegante", "Isso é {slang}", "Manda o arquivo", "Que oficina", "Funcionou?", "Engenharia pura", "Bora consertar"], en: ["Genius", "Share the file", "Nice build", "Did it work?", "Engineering"] },
    groups: ["Laboratório da Garagem", "Clube do Protótipo", "Espaço Maker Comunitário"],
    rivals: ["artesanato", "dev_rust"],
    jokes: ["a impressora que falha na última camada", "a gaveta de cabos que nunca são usados", "o projeto de fim de semana que dura seis meses", "a fita isolante resolvendo tudo"]
  },
  {
    id: "dev_js", pt: "Devs JavaScript", en: "JavaScript developers", family: "tech",
    weight: 5, ageMin: 18, ageMax: 50,
    topics: ["javascript", "frontend", "web", "dev", "codigo"],
    slang: ["framework novo", "subir pra produção", "deploy de sexta", "node_modules", "undefined", "bug de CSS", "refatorar", "pull request", "funciona na minha máquina"],
    looks: ["hoodie with sticker covered laptop", "round glasses and messy hair", "tech conference tee", "noise cancelling headphones", "sneakers and joggers"],
    gear: ["notebook cheio de adesivo", "teclado mecânico", "segundo monitor", "caneca de café", "fone com cancelamento de ruído", "pato de borracha"],
    posts: {
      pt: ["Saiu {slang} e eu já quero migrar tudo", "Deploy de sexta e o fim de semana foi embora #{tag}", "{joke}", "Centralizei uma div e mereço um feriado", "Meetup do {group} em {city} quinta", "undefined não é uma função, disse o console pela décima vez", "O pessoal do {rival} acha que JavaScript não é linguagem, magoou", "Refatorei o código de 2019, pedi desculpas ao eu do passado", "Pull request aprovado sem comentário, desconfiado", "Café e console.log, minha stack de debug"],
      en: ["New framework dropped, I want to migrate everything", "Friday deploy, weekend gone #{tag}", "Centered a div, I deserve a holiday", "undefined is not a function, again", "Refactored code from 2019, apologized to past me", "Coffee and console.log, my debug stack"]
    },
    comments: { pt: ["Funciona na minha máquina", "Deploy de sexta não", "Isso é {slang}", "Manda o PR", "Clássico", "Já tentou limpar o cache?", "Sofri junto", "Refatora tudo"], en: ["Works on my machine", "Never deploy on Friday", "Clear the cache", "Classic", "Ship it"] },
    groups: ["Comunidade Front da Garoa", "Meetup Script Livre", "Devs do Café"],
    rivals: ["dev_python", "dev_java", "dev_rust"],
    jokes: ["a pasta node_modules mais pesada que o universo", "um framework novo por semana", "o ponto e vírgula que divide famílias", "centralizar div como prova de senioridade"]
  },
  {
    id: "dev_python", pt: "Devs Python", en: "Python developers", family: "tech",
    weight: 4, ageMin: 18, ageMax: 60,
    topics: ["python", "dev", "automacao", "backend", "codigo"],
    slang: ["indentação", "script rápido", "ambiente virtual", "pythônico", "automatizar", "biblioteca", "import resolve", "zen do python", "notebook"],
    looks: ["casual polo and jeans", "glasses and cozy cardigan", "tote bag with snake pin", "conference lanyard", "relaxed hoodie"],
    gear: ["notebook", "terminal", "caneca térmica", "pato de borracha", "monitor vertical", "teclado silencioso"],
    posts: {
      pt: ["Automatizei uma planilha e ganhei duas horas por dia", "Erro de indentação às duas da manhã #{tag}", "{joke}", "Ambiente virtual quebrou, recomeçando do zero", "Encontro do {group} em {city} sábado", "Código pythônico é poesia", "O pessoal do {rival} acha Python lento, mas eu entreguei ontem", "Script rápido virou sistema da empresa", "Ensinei Python pra minha mãe, ela automatizou a receita de bolo", "Uma biblioteca resolve, sempre tem uma biblioteca"],
      en: ["Automated a spreadsheet, saved two hours a day", "Indentation error at 2 am #{tag}", "Pythonic code is poetry", "Quick script became the company system", "There's always a library for that", "Virtual env broke, starting over"]
    },
    comments: { pt: ["Pythônico", "Tem biblioteca pra isso", "Isso é {slang}", "Indentação maldita", "Automatiza tudo", "Script salvador", "Bonito demais", "Manda o repo"], en: ["So pythonic", "There's a library", "Automate it", "Clean code", "Share the repo"] },
    groups: ["Comunidade Cobra Mansa", "Python das Gerais", "Clube do Script"],
    rivals: ["dev_js", "dev_java"],
    jokes: ["o espaço versus tab como guerra santa", "o script temporário de cinco anos", "o ambiente virtual dentro do ambiente virtual", "tudo resolvido com um import"]
  },
  {
    id: "dev_java", pt: "Devs Java", en: "Java developers", family: "tech",
    weight: 4, ageMin: 22, ageMax: 65,
    topics: ["java", "backend", "enterprise", "dev", "sistemas"],
    slang: ["classe abstrata", "factory de factory", "sistema legado", "build demorado", "anotação", "exceção não tratada", "padrão de projeto", "microsserviço", "café forte"],
    looks: ["button down shirt and badge", "neat beard and glasses", "company fleece vest", "dress shoes with jeans", "coffee cup always in hand"],
    gear: ["notebook corporativo", "crachá", "caneca de café", "IDE pesada", "segundo monitor", "cadeira ergonômica"],
    posts: {
      pt: ["Sistema legado de 2004 ainda rodando, respeito", "Build demorou quinze minutos, fui tomar café #{tag}", "{joke}", "Criei uma factory de factory e agora tenho medo", "Meetup do {group} em {city}", "O pessoal do {rival} ri do Java mas o banco roda nele", "Exceção não tratada na sexta à tarde", "Padrão de projeto bem aplicado é lindo", "Microsserviço novo nasceu, cuidado", "Java paga os boletos com estabilidade"],
      en: ["Legacy system from 2004 still running", "Build took fifteen minutes, coffee time #{tag}", "Made a factory of factories, I'm scared", "Unhandled exception on Friday afternoon", "Design patterns done right are beautiful", "Java pays the bills"]
    },
    comments: { pt: ["Legado é vida", "Build eterno", "Isso é {slang}", "Factory de factory", "Estável", "Café forte", "Exceção clássica", "Respeita o Java"], en: ["Legacy forever", "Endless build", "Stable", "Classic exception", "Respect"] },
    groups: ["Grupo Café Forte", "Comunidade Enterprise BR", "Devs do Legado"],
    rivals: ["dev_js", "dev_python", "dev_rust"],
    jokes: ["o nome de classe com quarenta letras", "o build que dá tempo de almoçar", "o sistema que ninguém tem coragem de desligar", "a linguagem que nunca morre"]
  },
  {
    id: "dev_rust", pt: "Devs Rust", en: "Rust developers", family: "tech",
    weight: 2, ageMin: 20, ageMax: 50,
    topics: ["rust", "sistemas", "performance", "dev", "memoria"],
    slang: ["borrow checker", "lifetime", "seguro de memória", "reescrever em Rust", "compilou, funciona", "zero custo", "crate", "brigar com o compilador", "caranguejo"],
    looks: ["orange themed hoodie", "crab pin on the jacket", "thick framed glasses", "minimalist black tee", "mechanical watch"],
    gear: ["teclado split", "terminal escuro", "notebook leve", "caneca de caranguejo", "monitor ultrawide", "caderno de anotações"],
    posts: {
      pt: ["Briguei com o borrow checker por três horas e ele estava certo", "Reescrevi o script em Rust, ficou dez vezes mais rápido #{tag}", "{joke}", "Compilou, então funciona", "Encontro do {group} em {city}", "O pessoal do {rival} diz que Rust é difícil, é sim, e é lindo", "Lifetime explicado com desenho no quadro", "Zero custo de abstração, custo emocional alto", "Crate nova publicada", "Segurança de memória é amor próprio"],
      en: ["Fought the borrow checker for three hours, it was right", "Rewrote it in Rust, ten times faster #{tag}", "It compiled, so it works", "Zero cost abstraction, high emotional cost", "Published a new crate", "Memory safety is self care"]
    },
    comments: { pt: ["Reescreve em Rust", "Compilou?", "Isso é {slang}", "O compilador sabe", "Caranguejo forte", "Rápido demais", "Lifetime sofrido", "Bonito"], en: ["Rewrite it in Rust", "Did it compile?", "Compiler knows best", "Blazing fast", "Nice crate"] },
    groups: ["Comunidade do Caranguejo", "Clube do Compilador", "Rust Sul"],
    rivals: ["dev_js", "dev_java", "makers"],
    jokes: ["sugerir reescrever tudo em Rust em qualquer conversa", "o compilador mais exigente que a mãe", "a mensagem de erro que é quase uma aula", "o caranguejo como mascote emocional"]
  },
  {
    id: "dev_mobile", pt: "Devs mobile", en: "Mobile developers", family: "tech",
    weight: 3, ageMin: 20, ageMax: 50,
    topics: ["mobile", "app", "android", "ios", "dev"],
    slang: ["publicar na loja", "revisão da loja", "tela de splash", "modo escuro", "build de teste", "versão mínima", "crash no celular velho", "notificação", "UX"],
    looks: ["two phones in the hand", "smartwatch and casual jacket", "neat sneakers and chinos", "minimalist backpack", "tech meetup tee"],
    gear: ["celular de teste", "cabo USB", "carregador", "tablet", "notebook", "suporte de celular"],
    posts: {
      pt: ["App aprovado na loja depois de três revisões", "Crash só no celular da minha tia #{tag}", "{joke}", "Modo escuro pronto, cliente pediu claro", "Meetup do {group} em {city}", "Build de teste enviado, rezando", "O pessoal do {rival} faz site, eu faço o app que abre o site", "Notificação push que ninguém pediu, removida", "Testei em doze celulares diferentes", "Animação suave é respeito ao usuário"],
      en: ["App approved after three reviews", "Crash only on my aunt's phone #{tag}", "Dark mode done, client wants light", "Test build sent, praying", "Tested on twelve phones", "Smooth animations respect the user"]
    },
    comments: { pt: ["Aprovou!", "Crash clássico", "Isso é {slang}", "Testa no celular velho", "Modo escuro sempre", "App lindo", "Manda o link", "Revisão sofrida"], en: ["Approved!", "Classic crash", "Dark mode always", "Send the link", "Smooth"] },
    groups: ["Comunidade App Brasil", "Clube da Tela Pequena", "Mobile Devs do Nordeste"],
    rivals: ["dev_js", "dev_java"],
    jokes: ["o celular de teste com a tela trincada", "a revisão da loja que demora mais que o desenvolvimento", "o cliente que pede pra deixar o logo maior", "o bug que só existe na versão antiga"]
  },
  {
    id: "dev_data", pt: "Dados e ciência de dados", en: "Data people", family: "tech",
    weight: 3, ageMin: 22, ageMax: 55,
    topics: ["dados", "sql", "dashboard", "estatistica", "analytics"],
    slang: ["query", "dashboard", "dado sujo", "outlier", "correlação não é causalidade", "pipeline", "notebook", "limpar base", "modelo preditivo"],
    looks: ["smart casual blazer over tee", "glasses and laptop bag", "lanyard from a data conference", "cozy sweater", "notebook full of charts"],
    gear: ["notebook", "planilha", "segundo monitor", "caneca de café", "quadro branco", "caderno quadriculado"],
    posts: {
      pt: ["Passei o dia limpando base, 80% do trabalho é isso", "Correlação não é causalidade, repetindo pela décima vez #{tag}", "{joke}", "Dashboard novo ficou lindo e ninguém abre", "Encontro do {group} em {city}", "Query de três páginas rodou de primeira", "O pessoal do {rival} faz o sistema, eu explico o que ele faz", "Outlier era erro de digitação", "Gráfico de pizza não, por favor", "Pipeline quebrou de madrugada"],
      en: ["Spent the day cleaning data, that's 80 percent of the job", "Correlation is not causation #{tag}", "Beautiful dashboard, nobody opens it", "Three page query ran first try", "The outlier was a typo", "No pie charts please"]
    },
    comments: { pt: ["Dado sujo é vida", "Correlação não é causalidade", "Isso é {slang}", "Gráfico lindo", "Pizza não", "Query monstra", "Limpa a base", "Qual a amostra?"], en: ["Dirty data", "Not causation", "Nice chart", "No pie charts", "Sample size?"] },
    groups: ["Clube da Query", "Comunidade Dados Abertos", "Estatística de Bar"],
    rivals: ["dev_python", "finance_bros"],
    jokes: ["o gráfico de pizza com vinte fatias", "a planilha final_final_v3", "o chefe que quer o número que ele já decidiu", "o outlier que era o estagiário"]
  },
  {
    id: "hackers_etica", pt: "Hackers éticos", en: "White hat hackers", family: "tech",
    weight: 2, ageMin: 20, ageMax: 55,
    topics: ["seguranca", "ctf", "bugbounty", "privacidade", "infosec"],
    slang: ["CTF", "bug bounty", "divulgação responsável", "escopo autorizado", "chapéu branco", "relatório", "flag capturada", "segurança por design", "senha forte"],
    looks: ["black hoodie and conference badge", "laptop with privacy screen", "beanie and glasses", "tee with a padlock print", "stickers on a water bottle"],
    gear: ["notebook com filtro de privacidade", "chave de segurança física", "gerenciador de senhas", "caderno de anotações", "adesivo de webcam", "café"],
    posts: {
      pt: ["Nosso time ficou em terceiro no {slang} de {city}", "Relatório de bug bounty aceito, divulgação responsável sempre #{tag}", "{joke}", "Só teste com autorização e dentro do escopo, ética primeiro", "Palestra no encontro do {group} sobre privacidade", "Ative autenticação em dois fatores, por favor", "O {rival} pergunta se eu invado conta, não, eu ajudo a proteger", "Flag capturada às quatro da manhã", "Senha 123456 ainda é a mais usada, triste", "Segurança é cuidado com as pessoas"],
      en: ["Our team placed third at the CTF in {city}", "Bug report accepted, responsible disclosure always #{tag}", "Only test with permission and inside scope", "Turn on two factor authentication please", "Captured the flag at 4 am", "Security is caring for people"]
    },
    comments: { pt: ["Ética primeiro", "Parabéns pelo CTF", "Isso é {slang}", "Divulgação responsável", "Ativa o 2FA", "Que flag", "Respeito", "Escopo é lei"], en: ["Ethics first", "Congrats on the CTF", "Responsible disclosure", "Enable 2FA", "Nice flag"] },
    groups: ["Time Bandeira Branca", "Clube do CTF", "Coletivo Privacidade Já"],
    rivals: ["cripto", "dev_js"],
    jokes: ["a família pedindo pra hackear o wifi do vizinho, e a resposta sempre é não", "a senha do roteador ainda é a de fábrica", "o post-it com senha no monitor do escritório", "o adesivo na webcam como acessório de moda"]
  },
  {
    id: "cripto", pt: "Cripto", en: "Crypto degens (satire)", family: "money",
    weight: 3, ageMin: 20, ageMax: 50,
    topics: ["cripto", "blockchain", "hodl", "carteira", "volatilidade"],
    slang: ["segurar firme", "pra lua", "comprar no fundo", "carteira fria", "token novo", "mercado de lado", "foi liquidado", "não é conselho financeiro", "mão de diamante"],
    looks: ["laser eye profile style sunglasses", "tech hoodie and cap", "three phones on the table", "graphic tee with a rocket", "tired eyes from watching charts"],
    gear: ["carteira física", "três monitores", "gráfico aberto", "caderno de senhas guardado", "celular", "café frio"],
    posts: {
      pt: ["Comprei no topo de novo, tradição", "Mercado de lado e eu de lado na cama #{tag}", "{joke}", "Pra lua, ou pro chão, veremos", "Não é conselho financeiro, é desabafo", "O {rival} ri de mim, mas eu também rio", "Encontro do {group} em {city} pra chorar junto", "Token novo com mascote de cachorro, claro que não comprei, mentira", "Gráfico verde por dez minutos, felicidade breve", "Mão de diamante, coração de vidro"],
      en: ["Bought the top again, tradition", "Market is sideways and so am I #{tag}", "To the moon or the floor", "Not financial advice, just venting", "Green candle for ten minutes", "Diamond hands, glass heart"]
    },
    comments: { pt: ["Pra lua", "Não é conselho financeiro", "Isso é {slang}", "Comprou no topo?", "Segura firme", "Gráfico maldito", "Força", "Kkkk liquidado"], en: ["To the moon", "Not financial advice", "Bought the top?", "Hold on", "Rip"] },
    groups: ["Clube do Topo", "Mãos de Diamante BR", "Lua ou Chão"],
    rivals: ["finance_bros", "hackers_etica"],
    jokes: ["comprar no topo como esporte", "o primo que pergunta se ainda dá tempo", "a senha anotada num papel que sumiu", "o gráfico olhado às três da manhã"]
  },
  {
    id: "finance_bros", pt: "Finanças pessoais", en: "Finance bros", family: "money",
    weight: 4, ageMin: 20, ageMax: 55,
    topics: ["financas", "investimento", "planilha", "reserva", "dividendos"],
    slang: ["reserva de emergência", "juros compostos", "renda passiva", "planilha de gastos", "aporte do mês", "diversificar", "longo prazo", "liberdade financeira", "dividendo"],
    looks: ["slim fit shirt and fleece vest", "wristwatch and clean shave", "sneakers with chinos", "leather notebook", "wireless earbuds and a smug smile"],
    gear: ["planilha", "notebook", "livro de finanças", "caderno de metas", "calculadora", "café coado"],
    posts: {
      pt: ["Aporte do mês feito, consistência acima de tudo", "Juros compostos são a oitava maravilha #{tag}", "{joke}", "Reserva de emergência primeiro, sempre", "Encontro do {group} em {city} sobre organização de gastos", "O {rival} quer ficar rico amanhã, eu quero daqui a vinte anos", "Planilha atualizada, paz interior", "Cortei o delivery e sobrou dinheiro, incrível", "Longo prazo é chato e funciona", "Educação financeira devia ser matéria da escola"],
      en: ["Monthly contribution done, consistency first", "Compound interest is the eighth wonder #{tag}", "Emergency fund first", "Updated spreadsheet, inner peace", "Long term is boring and it works", "Cut delivery food, saved money"]
    },
    comments: { pt: ["Consistência", "Juros compostos", "Isso é {slang}", "Planilha linda", "Reserva primeiro", "Longo prazo", "Bom conselho", "Me passa a planilha"], en: ["Consistency", "Compound interest", "Share the spreadsheet", "Long term", "Smart"] },
    groups: ["Clube da Planilha", "Investidores do Café", "Grupo Longo Prazo"],
    rivals: ["cripto", "influencers_nicho"],
    jokes: ["o cafezinho como culpado da pobreza", "a planilha com mais abas que o navegador", "o amigo que fala de juros compostos no churrasco", "acordar às cinco como estratégia de investimento"]
  },
  {
    id: "enfermagem", pt: "Enfermagem", en: "Nurses", family: "work",
    weight: 6, ageMin: 20, ageMax: 65,
    topics: ["enfermagem", "plantao", "saude", "cuidado", "hospital"],
    slang: ["plantão de doze", "passagem de plantão", "acesso difícil", "café de plantão", "técnico de enfermagem", "escala", "folga", "cuidado humanizado", "dobra"],
    looks: ["colorful scrubs and comfy clogs", "stethoscope around the neck", "hair in a tight bun", "badge reel with cartoon", "compression socks"],
    gear: ["estetoscópio", "tesoura de enfermagem", "garrote", "caneta de quatro cores", "tênis confortável", "garrafa térmica"],
    posts: {
      pt: ["Plantão de doze horas e ainda sorri pra cada paciente", "Café de plantão salvou mais uma madrugada #{tag}", "{joke}", "Cuidar é profissão, valorize a enfermagem", "Escala do mês saiu e eu perdi o aniversário de novo", "Pegar acesso difícil de primeira é dom", "Encontro do {group} em {city} pra celebrar a categoria", "O {rival} leva a fama, a gente segura o plantão", "Folga dupla, dormindo até amanhã", "Gratidão aos colegas que nunca deixam ninguém sozinho"],
      en: ["Twelve hour shift and still smiling", "Shift coffee saved another night #{tag}", "Caring is a profession, value nurses", "Got the difficult IV first try", "Double day off, sleeping until tomorrow", "Grateful for my colleagues"]
    },
    comments: { pt: ["Orgulho", "Força nos plantões", "Isso é {slang}", "Enfermagem é tudo", "Descansa", "Valorizem a categoria", "Heroína sem capa", "Café forte"], en: ["Proud", "Rest well", "Nurses rock", "Strength", "Respect"] },
    groups: ["Enfermagem Unida", "Plantão Noturno", "Técnicas do Coração"],
    rivals: ["medicina", "professores"],
    jokes: ["a caneta de quatro cores que some no primeiro plantão", "o lanche frio comido às quatro da manhã", "o paciente que jura que não sente dor de agulha", "a frase plantão tranquilo que nunca se diz"]
  },
  {
    id: "medicina", pt: "Medicina", en: "Doctors and med students", family: "work",
    weight: 3, ageMin: 20, ageMax: 70,
    topics: ["medicina", "residencia", "plantao", "estudo", "saude"],
    slang: ["residência", "internato", "plantão", "prova de título", "caso clínico", "letra de médico", "sono atrasado", "jaleco", "rodada"],
    looks: ["white coat over scrubs", "stethoscope and tired eyes", "neat hair and glasses", "comfortable sneakers", "backpack full of textbooks"],
    gear: ["estetoscópio", "jaleco", "livro de clínica", "lanterna clínica", "caderno de resumos", "café"],
    posts: {
      pt: ["Trinta e seis horas acordado e o caso clínico foi lindo", "Passei na residência, chorei no corredor #{tag}", "{joke}", "Estudar medicina é maratona sem linha de chegada", "Grupo de estudos do {group} hoje", "A enfermagem salva meu plantão todo dia, obrigado", "Congresso em {city} semana que vem", "Jaleco novo, mesmo cansaço", "Minha letra está piorando, preocupante", "Sono acumulado desde o primeiro período"],
      en: ["Thirty six hours awake and a fascinating case", "Got into residency, cried in the hallway #{tag}", "Med school is a marathon with no finish line", "Nurses save my shifts every day", "Conference in {city} next week", "Sleep debt since first year"]
    },
    comments: { pt: ["Parabéns, doutor", "Descansa", "Isso é {slang}", "Orgulho", "Força na residência", "Letra de médico", "Que caso", "Café na veia"], en: ["Congrats doc", "Get some rest", "Proud", "Hang in there", "Great case"] },
    groups: ["Liga Acadêmica do Coração", "Residentes Unidos", "Grupo de Estudos Caso Clínico"],
    rivals: ["enfermagem", "concurseiros"],
    jokes: ["a letra que nem a farmácia entende", "a família pedindo consulta no almoço de domingo", "o café como grupo sanguíneo", "o jaleco que nunca fica branco"]
  },
  {
    id: "professores", pt: "Professores", en: "Teachers", family: "work",
    weight: 6, ageMin: 22, ageMax: 70,
    topics: ["educacao", "professor", "sala", "aula", "escola"],
    slang: ["corrigir prova", "diário de classe", "reunião pedagógica", "plano de aula", "giz", "conselho de classe", "hora atividade", "pilha de trabalhos", "aula vaga"],
    looks: ["cardigan and reading glasses", "tote bag full of papers", "chalk dust on the sleeve", "lanyard with school badge", "comfortable flats"],
    gear: ["pincel de quadro", "pilha de provas", "caneta vermelha", "notebook velho", "garrafa de café", "carimbo"],
    posts: {
      pt: ["Cento e vinte provas pra corrigir no fim de semana", "Reunião pedagógica que podia ser um e-mail #{tag}", "{joke}", "Um aluno adulto do noturno agradeceu a aula, ganhei o mês", "Plano de aula pronto, café frio", "Encontro do {group} em {city} sobre educação pública", "O {rival} tem plantão, eu tenho conselho de classe", "Professor também precisa de férias de verdade", "Educação transforma, sempre", "Caneta vermelha acabou, sinal dos tempos"],
      en: ["Hundred and twenty tests to grade this weekend", "Meeting that could have been an email #{tag}", "An adult night student thanked me, made my month", "Lesson plan done, coffee cold", "Education transforms", "Teachers need real vacations"]
    },
    comments: { pt: ["Valorize o professor", "Força, prof", "Isso é {slang}", "Podia ser um e-mail", "Respeito", "Educação é tudo", "Descansa", "Café forte"], en: ["Value teachers", "Respect", "Should be an email", "Education matters", "Rest up"] },
    groups: ["Sala dos Professores", "Coletivo Educação Viva", "Clube da Caneta Vermelha"],
    rivals: ["enfermagem", "concurseiros"],
    jokes: ["a reunião que podia ser um e-mail", "o pincel que acaba no meio da explicação", "o grupo de pais que nunca dorme", "o café da sala dos professores que é sempre fraco"]
  },
  {
    id: "agro", pt: "Agro", en: "Farmers", family: "work",
    weight: 6, ageMin: 20, ageMax: 80,
    topics: ["agro", "roca", "colheita", "fazenda", "plantio"],
    slang: ["safra", "colheita", "plantio", "chuva na hora certa", "gado", "porteira", "roça", "trem bão", "lida"],
    looks: ["wide brim hat and plaid shirt", "work boots with red dirt", "sun tanned face and mustache", "jeans and leather belt", "cap with farm co-op print"],
    gear: ["trator", "botina", "chapéu de palha", "facão", "caminhonete", "pluviômetro"],
    posts: {
      pt: ["Chuva caiu na hora certa, safra promete", "Colheita começou hoje perto de {city} #{tag}", "{joke}", "Lida começa às cinco, café com leite da vaca", "Feira do {group} sábado com produtor direto", "O {rival} acha que comida nasce no mercado", "Pôr do sol na porteira, vida boa", "Trator quebrou no meio do plantio, clássico", "Gado gordo, coração tranquilo", "Quem planta com cuidado colhe com fartura"],
      en: ["Rain came just in time", "Harvest started near {city} #{tag}", "Work starts at five", "Sunset at the gate, good life", "Tractor broke mid planting", "Plant with care, harvest with plenty"]
    },
    comments: { pt: ["Trem bão", "Safra boa", "Isso é {slang}", "Deus abençoe a colheita", "Que vista", "Chuva bendita", "Força no campo", "Agro é vida"], en: ["Great harvest", "Bless the rain", "Beautiful farm", "Hard work", "Respect"] },
    groups: ["Cooperativa Terra Boa", "Produtores do Vale", "Comitiva da Porteira"],
    rivals: ["foodies", "nomades_digitais"],
    jokes: ["a previsão do tempo que erra sempre na colheita", "o primo da cidade que quer andar a cavalo", "o trator mais velho que o dono", "o café que só presta se for passado no coador de pano"]
  },
  {
    id: "evangelicos", pt: "Evangélicos", en: "Evangelical Christians", family: "faith",
    weight: 9, ageMin: 18, ageMax: 85,
    topics: ["fe", "louvor", "culto", "gratidao", "igreja"],
    slang: ["paz do Senhor", "glória a Deus", "louvor", "culto", "irmão em Cristo", "célula", "testemunho", "amém", "ministério de louvor"],
    looks: ["neat dress shirt and slacks", "modest floral dress", "Bible with leather cover", "well groomed hair", "small cross necklace"],
    gear: ["Bíblia", "caderno de anotações", "violão", "teclado", "marca-página", "camiseta do retiro"],
    posts: {
      pt: ["Culto de domingo abençoado, coração cheio", "Ensaio do ministério de louvor hoje #{tag}", "{joke}", "Gratidão por mais um dia, glória a Deus", "Célula na casa da irmã em {city}", "Retiro do {group} foi tocante", "Testemunho de hoje me emocionou", "Paz do Senhor a todos, boa semana", "Ação social no bairro sábado, venha ajudar", "Louvor que acalma a alma"],
      en: ["Blessed Sunday service", "Worship team rehearsal today #{tag}", "Grateful for another day", "Small group at a sister's house", "Moving testimony today", "Community outreach on Saturday"]
    },
    comments: { pt: ["Amém", "Glória a Deus", "Paz do Senhor", "Deus abençoe", "Que lindo", "Louvor maravilhoso", "Gratidão", "Em oração por você"], en: ["Amen", "God bless", "Praying for you", "Beautiful", "Grateful"] },
    groups: ["Ministério Voz da Esperança", "Célula Família Unida", "Jovens Adultos em Cristo"],
    rivals: ["memeiros"],
    jokes: ["o culto que acaba e o cafezinho continua", "o irmão que sempre puxa o louvor num tom acima", "o violão que sempre desafina na hora do solo", "o retiro em que ninguém dorme"]
  },
  {
    id: "catolicos", pt: "Católicos", en: "Catholics", family: "faith",
    weight: 9, ageMin: 18, ageMax: 90,
    topics: ["fe", "missa", "terco", "paroquia", "devocao"],
    slang: ["missa de domingo", "terço", "paróquia", "festa junina da igreja", "novena", "bênção", "padroeiro", "pastoral", "graças a Deus"],
    looks: ["rosary around the wrist", "simple linen dress", "polo shirt and slacks", "small saint medal necklace", "parish event tee"],
    gear: ["terço", "missal", "vela", "imagem do padroeiro", "camiseta da pastoral", "livro de orações"],
    posts: {
      pt: ["Missa de domingo com a família, paz no coração", "Novena começa amanhã na paróquia #{tag}", "{joke}", "Festa do padroeiro em {city}, quentão e quadrilha", "Pastoral do {group} arrecadando alimentos", "Terço rezado com a avó, momento sagrado", "Graças a Deus por mais uma semana", "Bênção das famílias foi linda", "Coral ensaiando pro Natal", "Quermesse sábado, venham"],
      en: ["Sunday mass with family", "Novena starts tomorrow #{tag}", "Patron saint festival in {city}", "Food drive at the parish", "Prayed the rosary with grandma", "Parish fair on Saturday"]
    },
    comments: { pt: ["Amém", "Graças a Deus", "Que bênção", "Rezando por você", "Lindo", "Fé sempre", "Deus abençoe", "Saudade da quermesse"], en: ["Amen", "Blessings", "Praying for you", "Beautiful", "Thank God"] },
    groups: ["Pastoral da Acolhida", "Coral São Bento do Bairro", "Grupo de Oração Luz"],
    rivals: ["futebol"],
    jokes: ["a missa que coincide com o jogo", "a quermesse onde o bolo acaba primeiro", "a avó que reza pelo neto em voz alta", "o banco da frente que ninguém senta"]
  },
  {
    id: "umbanda_candomble", pt: "Umbanda e Candomblé", en: "Umbanda and Candomblé practitioners", family: "faith",
    weight: 3, ageMin: 18, ageMax: 85,
    topics: ["axe", "umbanda", "candomble", "terreiro", "ancestralidade"],
    slang: ["axé", "terreiro", "gira", "saravá", "ancestralidade", "guia", "salve", "casa de axé", "motumbá"],
    looks: ["white cotton clothes", "beaded guide necklaces", "head wrap in white fabric", "barefoot respectful attire", "lace blouse and long skirt"],
    gear: ["guia de contas", "roupa branca", "atabaque", "pano de cabeça", "vela branca", "flores"],
    posts: {
      pt: ["Gira linda ontem, coração em paz, axé", "Respeito à ancestralidade é respeito à nossa história #{tag}", "{joke}", "Festa na casa de axé em {city}, todos de branco", "Intolerância religiosa é crime, respeito sempre", "Atabaque tocando e a alma agradecendo", "Encontro do {group} sobre cultura afro-brasileira", "Salve a força de quem veio antes", "Flores para o mar no fim do ano", "Fé, cuidado e comunidade"],
      en: ["Beautiful ceremony, peace in the heart", "Respect for ancestry is respect for history #{tag}", "Celebration at the house, everyone in white", "Religious intolerance is a crime", "Drums playing, soul grateful", "Faith, care and community"]
    },
    comments: { pt: ["Axé", "Saravá", "Salve", "Respeito", "Que lindo", "Ancestralidade viva", "Paz e luz", "Gratidão"], en: ["Blessings", "Respect", "Beautiful", "Peace and light", "Grateful"] },
    groups: ["Casa de Axé Raízes", "Coletivo Ancestralidade Viva", "Terreiro Luz do Oriente"],
    rivals: ["capoeira"],
    jokes: ["a roupa branca que precisa sobreviver ao almoço", "a vizinha que sempre pergunta a cor da semana", "o atabaqueiro que não cansa nunca", "a comida da festa que acaba antes de todos chegarem"]
  },
  {
    id: "espiritas", pt: "Espíritas", en: "Spiritists", family: "faith",
    weight: 3, ageMin: 20, ageMax: 90,
    topics: ["espiritismo", "caridade", "evangelho", "estudo", "paz"],
    slang: ["centro espírita", "passe", "evangelho no lar", "caridade", "estudo doutrinário", "luz", "boa vibração", "fora da caridade não há salvação", "mensagem"],
    looks: ["light colored simple clothes", "calm smile and reading glasses", "cardigan and comfortable shoes", "book under the arm", "white blouse"],
    gear: ["livro de estudos", "caderno", "garrafa de água fluidificada", "sacola de doações", "agenda", "marcador de página"],
    posts: {
      pt: ["Evangelho no lar com a família, paz", "Estudo no centro hoje foi profundo #{tag}", "{joke}", "Campanha de caridade do {group} em {city}", "Fora da caridade não há salvação", "Muita luz pra quem está passando por momentos difíceis", "Palestra pública domingo, todos bem-vindos", "Doação de agasalhos começa amanhã", "Gratidão pela mensagem de hoje", "Paciência também é caridade"],
      en: ["Gospel study at home", "Deep study at the center #{tag}", "Charity drive in {city}", "Light to everyone going through hard times", "Public talk on Sunday", "Patience is charity too"]
    },
    comments: { pt: ["Muita luz", "Gratidão", "Paz", "Que mensagem", "Caridade sempre", "Vibrando por você", "Lindo", "Amém e luz"], en: ["Much light", "Grateful", "Peace", "Beautiful", "Sending good thoughts"] },
    groups: ["Centro Caminho da Luz", "Grupo de Estudos Fraternidade", "Campanha do Agasalho Amigo"],
    rivals: ["leitores"],
    jokes: ["a biblioteca do centro maior que a sala", "o lanche fraterno que vira jantar", "a palestra que todo mundo diz ter sido para si", "o caderno de estudos cheio de marca-texto"]
  },
  {
    id: "nomades_digitais", pt: "Nômades digitais", en: "Digital nomads", family: "travel",
    weight: 2, ageMin: 22, ageMax: 50,
    topics: ["nomade", "trabalhoremoto", "viagem", "coworking", "praia"],
    slang: ["trabalho remoto", "coworking", "home office na praia", "wifi bom", "fuso horário", "base temporária", "visto", "minimalismo", "pé na areia"],
    looks: ["linen shirt and sunglasses", "laptop backpack and sandals", "sun hat and tote bag", "tanned skin and beaded bracelet", "loose pants and tank top"],
    gear: ["notebook leve", "mochila de quarenta litros", "adaptador universal", "roteador portátil", "fone com cancelamento", "garrafa reutilizável"],
    posts: {
      pt: ["Escritório de hoje: rede na praia perto de {city}", "Wifi caiu na reunião mais importante do mês #{tag}", "{joke}", "Três meses vivendo com uma mochila", "Coworking novo, gente boa, café ruim", "Encontro do {group} na praia", "O {rival} acorda cedo pro campo, eu acordo cedo pro fuso", "Trabalho remoto é liberdade e disciplina", "Pôr do sol depois do expediente", "Base temporária em {city} pelos próximos dois meses"],
      en: ["Office today: a hammock by the beach", "Wifi died in the biggest meeting #{tag}", "Three months with one backpack", "New coworking, good people, bad coffee", "Remote work is freedom and discipline", "Sunset after work"]
    },
    comments: { pt: ["Inveja boa", "Wifi aguenta?", "Isso é {slang}", "Que escritório", "Leva eu", "Fuso cruel", "Liberdade", "Onde é?"], en: ["Jealous", "How is the wifi?", "Take me", "Dream office", "Where is this?"] },
    groups: ["Remotos do Litoral", "Coworking Pé na Areia", "Clube da Mochila"],
    rivals: ["agro", "concurseiros"],
    jokes: ["a reunião com o barulho do mar ao fundo", "o notebook cheio de areia", "o wifi que só pega na varanda", "a família achando que é férias eternas"]
  },
  {
    id: "pets", pt: "Tutores de pets", en: "Pet parents", family: "pets",
    weight: 10, ageMin: 18, ageMax: 85,
    topics: ["pets", "cachorro", "gato", "adocao", "viralata"],
    slang: ["vira-lata caramelo", "adote não compre", "filho de quatro patas", "pet friendly", "passeio", "petisco", "focinho", "ronronar", "pelo no sofá"],
    looks: ["dog hair on black jeans", "treat pouch on the belt", "tote bag with paw print", "cat themed sweater", "leash wrapped around the wrist"],
    gear: ["coleira", "guia", "pote de ração", "arranhador", "cama de pet", "saquinho de passeio"],
    posts: {
      pt: ["Meu {slang} roubou meu lugar no sofá", "Adote não compre, feira de adoção em {city} sábado #{tag}", "{joke}", "Gato derrubou tudo da mesa olhando nos meus olhos", "Passeio de domingo com o {group}", "Ração nova aprovada pelo chefe da casa", "O {rival} tem plantas, eu tenho pelo em tudo", "Vacina em dia, rabinho abanando", "Aniversário de adoção hoje, três anos de amor", "Cama de pet nova, ele dorme na caixa"],
      en: ["My dog stole my spot on the couch", "Adoption fair in {city} on Saturday #{tag}", "Cat knocked everything off the table looking at me", "Third adoption anniversary today", "New pet bed, he sleeps in the box", "Vaccines up to date"]
    },
    comments: { pt: ["Que fofura", "Manda beijo pro pet", "Isso é {slang}", "Adote sempre", "Caramelo é patrimônio", "Quero apertar", "Rei da casa", "Que focinho"], en: ["So cute", "Kiss the pet for me", "Adopt don't shop", "Boss of the house", "Adorable"] },
    groups: ["Caramelos do Bairro", "Protetores Independentes", "Clube dos Gateiros"],
    rivals: ["plant_moms"],
    jokes: ["a caixa de papelão mais amada que o brinquedo caro", "o pelo que aparece na roupa de festa", "o gato que manda na casa", "o cachorro que late pro próprio reflexo"]
  },
  {
    id: "plant_moms", pt: "Mães e pais de planta", en: "Plant parents", family: "home",
    weight: 5, ageMin: 20, ageMax: 60,
    topics: ["plantas", "urbanjungle", "folhagem", "suculenta", "apartamento"],
    slang: ["selva urbana", "folha nova", "muda", "rega certa", "luz indireta", "suculenta", "costela de adão", "planta de apartamento", "falar com a planta"],
    looks: ["linen overalls and watering can", "macrame plant hanger behind", "bucket hat and tote bag", "soft knit sweater", "small tattoo of a leaf"],
    gear: ["borrifador", "vaso autoirrigável", "substrato", "regador de bico fino", "tesoura de poda", "luz de crescimento"],
    posts: {
      pt: ["Folha nova na costela de adão, festa em casa", "Minha {slang} cresce mais que meu salário #{tag}", "{joke}", "Troca de mudas do {group} em {city}", "Matei uma suculenta, luto", "Converso com as plantas e elas respondem crescendo", "O {rival} tem quintal, eu tenho uma janela e fé", "Comprei mais um vaso, juro que é o último", "Luz indireta é tudo", "Apartamento pequeno, selva grande"],
      en: ["New leaf, party at home", "My plants grow faster than my salary #{tag}", "Killed a succulent, mourning", "I talk to my plants", "Bought one more pot, the last one I swear", "Small flat, big jungle"]
    },
    comments: { pt: ["Que folha", "Selva linda", "Isso é {slang}", "Me dá uma muda", "Luz indireta", "Planta feliz", "Mais um vaso?", "Fala com ela"], en: ["Beautiful leaf", "Jungle goals", "Share a cutting", "Happy plant", "One more pot?"] },
    groups: ["Selva de Apartamento", "Troca de Mudas da Vila", "Clube das Suculentas"],
    rivals: ["jardinagem", "pets"],
    jokes: ["a suculenta que morre de tanto cuidado", "o último vaso que nunca é o último", "o gato que come a planta mais cara", "o nome próprio para cada planta"]
  },
  {
    id: "influencers_nicho", pt: "Influenciadores de nicho", en: "Niche influencers", family: "media",
    weight: 4, ageMin: 18, ageMax: 45,
    topics: ["conteudo", "creator", "engajamento", "parceria", "rotina"],
    slang: ["engajamento", "publi", "algoritmo", "story", "collab", "nicho", "arrasta pra cima", "conteúdo autêntico", "bastidores"],
    looks: ["ring light reflection in the eyes", "pastel matching set", "perfect skincare glow", "trendy bucket hat", "phone on a tripod"],
    gear: ["ring light", "tripé", "microfone de lapela", "celular", "planner de conteúdo", "fundo infinito"],
    posts: {
      pt: ["O algoritmo me abandonou essa semana", "Bastidores da gravação de hoje #{tag}", "{joke}", "Collab com o {group} saindo", "Conteúdo autêntico dá trabalho, viu", "Evento de creators em {city}, muita troca", "O {rival} critica, mas pede dica de story", "Rotina matinal em vinte takes", "Postei e apaguei três vezes", "Obrigado pelos mil seguidores, cada um importa"],
      en: ["The algorithm left me this week", "Behind the scenes today #{tag}", "Authentic content is hard work", "Morning routine in twenty takes", "Posted and deleted three times", "Thank you for a thousand followers"]
    },
    comments: { pt: ["Arrasou", "Conteúdo bom", "Isso é {slang}", "Algoritmo injusto", "Amei os bastidores", "Collab quando?", "Autêntico", "Salvei"], en: ["Slay", "Great content", "Saved", "Love the BTS", "Collab?"] },
    groups: ["Coletivo Creators do Sul", "Nicho Forte", "Clube do Story"],
    rivals: ["garimpo_vintage", "finance_bros", "goth"],
    jokes: ["a rotina natural que levou quatro horas", "o café que esfria esperando a luz certa", "o algoritmo como entidade mística", "a publi disfarçada de dica"]
  },
  {
    id: "gamers_casuais", pt: "Gamers casuais", en: "Casual gamers", family: "nerd",
    weight: 7, ageMin: 18, ageMax: 65,
    topics: ["games", "jogo", "console", "celular", "relax"],
    slang: ["só mais uma partida", "fazenda virtual", "zerar", "jogo de celular", "modo fácil", "conquista", "save", "jogo aconchegante", "co-op"],
    looks: ["cozy oversized sweater", "blanket and controller", "cat ears headset", "pajama pants and slippers", "hair clip and glasses"],
    gear: ["controle", "console portátil", "celular", "cobertor", "caneca de chá", "carregador"],
    posts: {
      pt: ["Zerei o jogo depois de oito meses, sem pressa", "Só mais uma partida virou três da manhã #{tag}", "{joke}", "Jogo aconchegante e chá quente, sábado perfeito", "Co-op com o {group} hoje à noite", "Modo fácil é modo feliz", "O {rival} leva tudo a sério, eu só quero plantar nabos", "Perdi o save de quarenta horas, luto", "Conquista desbloqueada: dormir cedo", "Jogo de celular na fila do banco salva"],
      en: ["Finished the game after eight months", "One more round became 3 am #{tag}", "Cozy game and hot tea", "Easy mode is happy mode", "Lost a forty hour save", "Achievement unlocked: early sleep"]
    },
    comments: { pt: ["Só mais uma", "Jogo lindo", "Isso é {slang}", "Bora co-op", "Perdeu o save?", "Modo fácil sim", "Aconchegante", "Zerou!"], en: ["One more round", "Cozy vibes", "Co-op?", "Lost the save?", "Congrats"] },
    groups: ["Clube do Controle", "Jogatina de Sexta", "Fazendinha Virtual"],
    rivals: ["esports", "rpg_mesa"],
    jokes: ["o backlog maior que a vida", "o jogo comprado na promoção e nunca instalado", "o só mais uma partida", "o tutorial que ninguém lê"]
  },
  {
    id: "rpg_mesa", pt: "RPG de mesa", en: "Tabletop RPG players", family: "nerd",
    weight: 3, ageMin: 18, ageMax: 60,
    topics: ["rpg", "dados", "mestre", "campanha", "mesa"],
    slang: ["rolar iniciativa", "mestre", "crítico", "falha crítica", "campanha", "ficha", "one-shot", "sessão zero", "d20"],
    looks: ["dice pouch on the belt", "fantasy print tee", "round glasses and beard", "hooded cloak at a con", "notebook full of maps"],
    gear: ["dado de vinte lados", "escudo do mestre", "ficha de personagem", "miniatura", "mapa quadriculado", "lápis"],
    posts: {
      pt: ["Tirei 1 no dado na hora mais importante", "Sessão de cinco horas e a gente não saiu da taverna #{tag}", "{joke}", "Campanha nova com o {group} sexta", "Mestre chorou com a morte do personagem", "Encontro de RPG em {city} sábado", "O {rival} joga sozinho, a gente joga junto", "Pintei miniaturas a semana toda", "Sessão zero bem feita salva amizades", "Crítico no dragão, glória eterna"],
      en: ["Rolled a 1 at the worst moment", "Five hour session and we never left the tavern #{tag}", "New campaign on Friday", "The game master cried when the character died", "Painted minis all week", "Crit on the dragon, eternal glory"]
    },
    comments: { pt: ["Rola iniciativa", "Crítico!", "Isso é {slang}", "Falha crítica clássica", "Mestre cruel", "Taverna eterna", "Me chama", "Que ficha"], en: ["Roll initiative", "Nat 20", "Classic fail", "Cruel GM", "Invite me"] },
    groups: ["Guilda da Taverna", "Mesa Redonda RPG", "Clube do D20"],
    rivals: ["gamers_casuais", "anime_cosplay"],
    jokes: ["o bardo que tenta seduzir o dragão e é recusado", "o dado amaldiçoado que fica de castigo", "a taverna que dura três sessões", "o jogador que esqueceu a ficha de novo"]
  },
  {
    id: "leitores", pt: "Clube do livro", en: "Book club readers", family: "media",
    weight: 5, ageMin: 18, ageMax: 85,
    topics: ["livros", "leitura", "clubedolivro", "resenha", "literatura"],
    slang: ["pilha de leitura", "ressaca literária", "marca-página", "resenha", "clube do livro", "leitura conjunta", "sebo", "capítulo final", "estante"],
    looks: ["oversized cardigan and round glasses", "tote bag with book quote", "turtleneck and scarf", "book in hand on the bus", "messy bun with a pencil"],
    gear: ["livro", "marca-página", "leitor digital", "luminária de leitura", "caderno de citações", "sacola de pano"],
    posts: {
      pt: ["Terminei o livro às duas da manhã e estou em ressaca literária", "Encontro do {group} quinta, livro do mês escolhido #{tag}", "{joke}", "Sebo novo em {city}, saí com cinco livros", "Pilha de leitura cresce mais que eu leio", "O {rival} espera o filme, eu leio o livro antes", "Resenha sem spoiler saindo", "Final aberto me deixou sem dormir", "Marca-página novo, desculpa pra ler mais", "Ler no ônibus é viajar duas vezes"],
      en: ["Finished the book at 2 am, book hangover", "Book club on Thursday #{tag}", "New secondhand bookstore, left with five books", "My to-read pile grows faster than I read", "Spoiler-free review coming", "Reading on the bus is traveling twice"]
    },
    comments: { pt: ["Que livro", "Sem spoiler", "Isso é {slang}", "Já li, amei", "Adicionei na lista", "Ressaca literária", "Vou no clube", "Sebo bom?"], en: ["Great book", "No spoilers", "Added to my list", "Loved it", "Book hangover"] },
    groups: ["Clube da Última Página", "Leitoras do Sebo", "Círculo de Leitura da Praça"],
    rivals: ["cinefilos", "influencers_nicho"],
    jokes: ["comprar livro sem ter terminado o anterior", "o livro emprestado que nunca volta", "o cheiro de livro velho como perfume", "o filme que nunca é melhor que o livro"]
  },
  {
    id: "cinefilos", pt: "Cinéfilos", en: "Film buffs", family: "media",
    weight: 5, ageMin: 18, ageMax: 80,
    topics: ["cinema", "filme", "festival", "critica", "sessao"],
    slang: ["sessão de cinema", "plano-sequência", "fotografia do filme", "trilha sonora", "cinema nacional", "filme de arte", "pós-créditos", "diretor autoral", "mostra"],
    looks: ["black turtleneck and round glasses", "vintage film tee", "beret and long coat", "tote bag from a film festival", "popcorn in hand"],
    gear: ["ingresso guardado", "caderno de críticas", "projetor caseiro", "pôster de filme", "pipoca de panela", "fone bom"],
    posts: {
      pt: ["Plano-sequência de dez minutos e eu esqueci de respirar", "Mostra de cinema nacional em {city} #{tag}", "{joke}", "Sessão do {group} quinta com debate depois", "Fotografia desse filme merece prêmio", "O {rival} diz que o livro é melhor, às vezes é, às vezes não", "Fiquei pra cena pós-créditos e não tinha nada", "Maratona de clássicos no fim de semana", "Cinema de rua reabriu, que alegria", "Trilha sonora que não sai da cabeça"],
      en: ["Ten minute long take and I forgot to breathe", "National film showcase in {city} #{tag}", "The cinematography deserves an award", "Stayed for the post credits scene, nothing", "Classics marathon this weekend", "Street cinema reopened"]
    },
    comments: { pt: ["Obra-prima", "Que fotografia", "Isso é {slang}", "Sem spoiler", "Já vi três vezes", "Cinema nacional vive", "Bora na sessão", "Trilha linda"], en: ["Masterpiece", "Gorgeous cinematography", "No spoilers", "Watched it three times", "Let's go"] },
    groups: ["Cineclube da Esquina", "Sessão Maldita", "Clube do Plano-Sequência"],
    rivals: ["leitores", "influencers_nicho"],
    jokes: ["o amigo que mexe no celular no meio do filme", "a pipoca que acaba nos trailers", "a discussão sobre o final que dura mais que o filme", "a lista de filmes pra ver que nunca diminui"]
  },
  {
    id: "maes_pais", pt: "Mães e pais", en: "Parents", family: "home",
    weight: 9, ageMin: 22, ageMax: 60,
    topics: ["maternidade", "paternidade", "familia", "rotina", "cansaco"],
    slang: ["rede de apoio", "noite mal dormida", "rotina da casa", "lancheira", "café frio", "maternidade real", "pai presente", "grupo da escola", "cinco minutos de silêncio"],
    looks: ["messy bun and comfy hoodie", "diaper bag style backpack", "sneakers and leggings", "stain on the shirt shoulder", "tired smile and big coffee cup"],
    gear: ["mochila de passeio", "garrafa de café", "agenda da família", "lancheira", "carrinho dobrável", "lenço umedecido"],
    posts: {
      pt: ["Tomei café quente pela primeira vez no mês", "Rede de apoio é tudo, obrigado vó #{tag}", "{joke}", "Encontro do {group} no parque de {city}, adultos conversando, que luxo", "Maternidade real é cansativa e linda", "Pai presente não ajuda, divide", "Cinco minutos de silêncio no banheiro, férias", "Grupo da escola com trezentas mensagens", "Dia de reunião de pais, roupa limpa conseguida", "Rotina da casa organizada por duas horas"],
      en: ["Drank hot coffee for the first time this month", "Support network is everything #{tag}", "Parenting is tiring and beautiful", "Present dads share, they don't help", "Five minutes of silence, a vacation", "The school group chat has three hundred messages"]
    },
    comments: { pt: ["Força", "Te entendo", "Isso é {slang}", "Café frio sempre", "Rede de apoio salva", "Somos todos", "Respira", "Vai passar"], en: ["Hang in there", "I feel you", "Cold coffee club", "You got this", "Same"] },
    groups: ["Rede de Apoio da Vila", "Pais Presentes", "Mães do Parquinho"],
    rivals: ["nomades_digitais", "gamers_casuais"],
    jokes: ["o café que esfria sempre", "a mochila que pesa mais que a mala de viagem", "o grupo da escola às onze da noite", "o sapato que some segundos antes de sair"]
  },
  {
    id: "concurseiros", pt: "Concurseiros", en: "Civil service exam students", family: "work",
    weight: 6, ageMin: 18, ageMax: 55,
    topics: ["concurso", "estudo", "edital", "aprovacao", "foco"],
    slang: ["edital", "questões", "revisão espaçada", "ciclo de estudos", "aprovação", "banca", "nomeação", "lei seca", "simulado"],
    looks: ["highlighters behind the ear", "comfortable sweatpants and hoodie", "glasses and tired eyes", "backpack full of notebooks", "hair in a claw clip"],
    gear: ["marca-texto", "caderno de erros", "vade-mécum", "cronômetro", "fone abafador", "garrafa de café"],
    posts: {
      pt: ["Edital saiu, adeus vida social", "Mil questões resolvidas no mês #{tag}", "{joke}", "Simulado de domingo, nota subindo", "Grupo do {group} estudando junto até meia noite", "Lei seca lida pela quarta vez", "O {rival} viaja o mundo, eu viajo no edital", "Prova em {city} sábado, ônibus cedo", "Aprovação não é sorte, é constância", "Nomeação saiu, chorando de alegria"],
      en: ["The notice is out, goodbye social life", "A thousand practice questions this month #{tag}", "Sunday mock test, score rising", "Exam in {city} on Saturday", "Passing is consistency, not luck", "Got appointed, crying with joy"]
    },
    comments: { pt: ["Foco", "Sua vaga é sua", "Isso é {slang}", "Bora estudar", "Aprovação vem", "Que constância", "Simulado bom", "Parabéns pela nomeação"], en: ["Focus", "Your spot is waiting", "Keep going", "Consistency", "Congrats"] },
    groups: ["Rumo à Posse", "Grupo do Edital", "Concurseiros da Madrugada"],
    rivals: ["nomades_digitais", "medicina"],
    jokes: ["o edital que sai quando ninguém espera", "o marca-texto que pinta a página inteira", "a família perguntando se passou em cada almoço", "a banca que cobra a vírgula"]
  },
  {
    id: "forro", pt: "Forró", en: "Forró dancers", family: "music",
    weight: 5, ageMin: 18, ageMax: 75,
    topics: ["forro", "sanfona", "xote", "arrastape", "nordeste"],
    slang: ["arrasta-pé", "xote", "xaxado", "pé-de-serra", "sanfona", "dançar colado", "forró universitário", "zabumba", "triângulo"],
    looks: ["leather hat with star details", "plaid shirt and jeans", "flowy floral skirt", "leather sandals", "colorful head scarf"],
    gear: ["sanfona", "zabumba", "triângulo", "chapéu de couro", "sandália de couro", "leque"],
    posts: {
      pt: ["Forró pé-de-serra sábado em {city}, bora arrastar o pé", "Aprendi o giro novo no xote #{tag}", "{joke}", "Sanfona chorando e o salão lotado", "Aula do {group} quarta à noite", "O {rival} tem a roda, a gente tem o salão", "São João chegando, coração acelerado", "Dancei até a sandália pedir arrego", "Zabumba, triângulo e sanfona, trio sagrado", "Forró é abraço que dança"],
      en: ["Traditional forró on Saturday in {city}", "Learned a new spin #{tag}", "Accordion crying, dance floor packed", "June festivals are coming", "Danced until my sandals gave up", "Forró is a dancing hug"]
    },
    comments: { pt: ["Arrasta o pé", "Que xote", "Isso é {slang}", "Bora pro salão", "Sanfona linda", "São João vem", "Me ensina o giro", "Forró raiz"], en: ["Dance on", "Beautiful accordion", "Teach me", "Festival time", "Roots"] },
    groups: ["Forró do Salão Velho", "Arrasta-Pé Coletivo", "Trio Pé-de-Serra"],
    rivals: ["sertanejo", "samba"],
    jokes: ["a sandália que não sobrevive à festa", "o par que pisa no pé e pede desculpa cantando", "o sanfoneiro que nunca cansa", "o forró que começa às dez e termina com o sol"]
  },
  {
    id: "samba", pt: "Samba", en: "Samba lovers", family: "music",
    weight: 6, ageMin: 18, ageMax: 85,
    topics: ["samba", "carnaval", "escola", "batucada", "roda"],
    slang: ["roda de samba", "bateria", "enredo", "passista", "samba no pé", "ensaio técnico", "quadra", "tamborim", "comissão de frente"],
    looks: ["white linen outfit and panama style hat", "glitter and sequins", "flowy skirt in school colors", "striped shirt and slippers", "flower in the hair"],
    gear: ["tamborim", "surdo", "pandeiro", "fantasia", "chapéu de palha", "apito"],
    posts: {
      pt: ["Ensaio na quadra hoje, bateria arrepiou", "Samba-enredo novo não sai da cabeça #{tag}", "{joke}", "Roda de samba de domingo no {group}", "Carnaval de {city} vai ser histórico", "O {rival} dança colado, a gente samba no pé", "Fantasia pronta, coração na avenida", "Tamborim afinado, alma leve", "Samba é resistência e alegria", "A velha guarda ensinando a nova"],
      en: ["Rehearsal tonight, the drums gave me chills", "New parade song stuck in my head #{tag}", "Sunday samba circle", "Carnival in {city} will be historic", "Costume ready, heart on the avenue", "Samba is resistance and joy"]
    },
    comments: { pt: ["Samba no pé", "Arrepiou", "Isso é {slang}", "Bora pra quadra", "Que bateria", "Avenida é nossa", "Velha guarda é tudo", "Lindo"], en: ["Chills", "What drums", "See you at rehearsal", "Beautiful", "Joy"] },
    groups: ["Grêmio Recreativo Unidos da Ladeira", "Roda do Quintal da Tia", "Bateria Coração Acelerado"],
    rivals: ["forro", "pagode"],
    jokes: ["o samba-enredo que só se aprende na avenida", "a fantasia que pesa mais que o passista", "o tamborim que desaparece depois do carnaval", "a quadra que fecha às seis e ninguém vai embora"]
  },
  {
    id: "capoeira", pt: "Capoeira", en: "Capoeira players", family: "fight",
    weight: 3, ageMin: 18, ageMax: 70,
    topics: ["capoeira", "roda", "berimbau", "ginga", "cultura"],
    slang: ["ginga", "roda", "berimbau", "axé", "mestre", "batizado", "corda", "jogo de dentro", "ladainha"],
    looks: ["white capoeira pants with colored cord", "bare feet and tank top", "berimbau over shoulder", "group tee and short hair", "beaded bracelet"],
    gear: ["berimbau", "atabaque", "pandeiro", "abadá", "corda", "caxixi"],
    posts: {
      pt: ["Roda de sábado na praça de {city}, axé", "Batizado do {group} foi emocionante #{tag}", "{joke}", "Ginga é conversa sem palavras", "Aprendi uma ladainha nova com o mestre", "O {rival} tem tatame, a gente tem roda e música", "Corda nova, compromisso maior", "Berimbau tocando, roda formada", "Capoeira é luta, dança e história", "Respeito ao mestre sempre"],
      en: ["Saturday roda at the square", "Belt ceremony was moving #{tag}", "Ginga is conversation without words", "Learned a new song from the master", "Capoeira is fight, dance and history", "Respect the master"]
    },
    comments: { pt: ["Axé", "Que ginga", "Isso é {slang}", "Salve, mestre", "Roda linda", "Bora jogar", "Parabéns pela corda", "Berimbau chamou"], en: ["Axé", "Beautiful ginga", "Respect", "Great roda", "Congrats"] },
    groups: ["Grupo Ginga Mandinga", "Capoeira Raiz da Praça", "Associação Berimbau de Ouro"],
    rivals: ["artes_marciais", "samba"],
    jokes: ["o berimbau que desafina no batizado", "a meia lua que quase acerta o público", "o abadá que já foi branco", "o mestre de setenta anos mais ágil que todo mundo"]
  },
  {
    id: "astrologia", pt: "Astrologia", en: "Astrology fans", family: "faith",
    weight: 5, ageMin: 18, ageMax: 65,
    topics: ["astrologia", "signos", "mapaastral", "lua", "horoscopo"],
    slang: ["mapa astral", "ascendente", "Mercúrio retrógrado", "lua em", "signo solar", "inferno astral", "trânsito", "casa sete", "compatibilidade"],
    looks: ["crystal pendant necklace", "flowy skirt and rings", "moon print tee", "tarot cards in the bag", "star shaped earrings"],
    gear: ["mapa astral impresso", "cristal", "baralho de tarô", "incenso", "agenda lunar", "vela aromática"],
    posts: {
      pt: ["Mercúrio retrógrado e meu celular caiu, coincidência?", "Ascendente explica tudo #{tag}", "{joke}", "Lua cheia hoje, intensidade máxima", "Encontro do {group} em {city} pra ler mapas", "O {rival} ri, mas pergunta meu signo no primeiro encontro", "Inferno astral começando, me perdoem", "Fiz o mapa do meu gato", "Compatibilidade de signos aprovada", "Escorpião sendo escorpião"],
      en: ["Mercury retrograde and my phone fell, coincidence?", "The rising sign explains everything #{tag}", "Full moon, maximum intensity", "Did my cat's birth chart", "Birthday season chaos starting", "Scorpio being Scorpio"]
    },
    comments: { pt: ["Mercúrio de novo", "Qual seu ascendente?", "Isso é {slang}", "Muito signo", "Lua cheia explica", "Típico", "Faz meu mapa", "Faz sentido"], en: ["Mercury again", "What's your rising?", "So typical", "Explains a lot", "Read my chart"] },
    groups: ["Círculo da Lua", "Mapas e Cafés", "Clube do Ascendente"],
    rivals: ["dev_data", "finance_bros"],
    jokes: ["culpar Mercúrio por tudo", "o signo como currículo no primeiro encontro", "o mapa do pet", "o ascendente que justifica qualquer atitude"]
  },
  {
    id: "true_crime_fans", pt: "Fãs de true crime", en: "True crime fans", family: "media",
    weight: 4, ageMin: 20, ageMax: 70,
    topics: ["truecrime", "podcast", "misterio", "documentario", "investigacao"],
    slang: ["caso arquivado", "teoria", "episódio novo", "documentário", "investigação", "reviravolta", "podcast de mistério", "linha do tempo", "justiça pelas vítimas"],
    looks: ["oversized hoodie and headphones", "cozy blanket and tea", "notebook with timelines", "dark nail polish", "reading glasses and cardigan"],
    gear: ["fone de ouvido", "caderno de teorias", "cobertor", "caneca de chá", "post-it", "luminária"],
    posts: {
      pt: ["Episódio novo do podcast saiu, cancelei os planos", "Documentário com reviravolta no final #{tag}", "{joke}", "Respeito às vítimas e às famílias sempre", "Clube do {group} discutindo o caso da semana", "O {rival} ouve romance, eu ouço investigação", "Tranquei a porta duas vezes depois do episódio", "Linha do tempo montada na parede, calma, é só hobby", "Justiça demora mas tem que chegar", "Ouvindo podcast de mistério lavando louça"],
      en: ["New podcast episode, cancelled my plans", "Documentary with a twist #{tag}", "Respect for victims and families", "Locked the door twice after that episode", "Justice is slow but must come", "Mystery podcast while doing dishes"]
    },
    comments: { pt: ["Que reviravolta", "Respeito às vítimas", "Isso é {slang}", "Tranquei a porta", "Qual episódio?", "Teoria boa", "Arrepiei", "Justiça"], en: ["What a twist", "Respect the victims", "Which episode?", "Chills", "Justice"] },
    groups: ["Clube do Mistério", "Ouvintes da Meia-Noite", "Círculo da Linha do Tempo"],
    rivals: ["leitores", "astrologia"],
    jokes: ["trancar a porta duas vezes depois do episódio", "o histórico de busca que assusta a família", "a amiga que suspeita sempre do vizinho", "o podcast como trilha sonora de faxina"]
  },
  {
    id: "memeiros", pt: "Memeiros", en: "Meme lords", family: "media",
    weight: 8, ageMin: 18, ageMax: 50,
    topics: ["meme", "humor", "zoeira", "viral", "figurinha"],
    slang: ["zoeira", "figurinha", "meme raiz", "print", "viralizou", "chorando de rir", "kkkkkk", "aleatório", "ironia"],
    looks: ["ironic graphic tee", "messy hair and hoodie", "cheap sunglasses for the bit", "pajamas at 3 pm", "phone screen cracked"],
    gear: ["celular", "pasta de figurinhas", "editor de imagem", "carregador", "print guardado", "grupo da família"],
    posts: {
      pt: ["Fiz um meme e minha tia mandou de volta pra mim", "Pasta de figurinhas atualizada #{tag}", "{joke}", "Viralizou e nem era a minha melhor piada", "O {rival} posta textão, eu posto figurinha", "Print guardado pra hora certa", "Meme raiz não morre", "Encontro do {group} foi só gente rindo de nada", "Em {city} até o calor vira meme", "Chorei de rir e não sei explicar o porquê"],
      en: ["Made a meme and my aunt sent it back to me", "Sticker folder updated #{tag}", "Went viral and it wasn't even my best joke", "Saved the screenshot for the right moment", "Classic memes never die", "Crying laughing, can't explain why"]
    },
    comments: { pt: ["Kkkkkk", "Chorei", "Isso é {slang}", "Salvei", "Meme raiz", "Vou mandar no grupo", "Morri", "Aleatório demais"], en: ["Lmao", "Crying", "Saved", "Sending to the group", "Dead"] },
    groups: ["Fábrica de Figurinhas", "Zoeira Sem Fim", "Arquivo do Print"],
    rivals: ["influencers_nicho", "colecionadores"],
    jokes: ["o meme que volta pela tia três anos depois", "a figurinha pra toda situação", "o print guardado como arma", "a piada interna que ninguém de fora entende"]
  }
];

// Generic crowd lines when no tribe fits, by reaction kind; {name} may appear.
export const CROWD_COMMENTS = {
  pt: {
    agree: ["Concordo demais", "Falou tudo, {name}", "Exatamente isso", "Assino embaixo", "Nada a acrescentar", "Pensei a mesma coisa", "É isso aí", "Verdade pura", "Disse tudo", "Sem tirar nem pôr", "Concordo com {name}", "Perfeito"],
    funny: ["Kkkkkk", "Chorei de rir", "{name}, você não presta", "Morri aqui", "Não acredito nisso kkk", "Essa foi boa", "Rindo sozinho no ônibus", "Socorro", "Me poupe kkkk", "Que fase", "{name} sempre com as melhores", "Gargalhei"],
    doubt: ["Será mesmo?", "Tem fonte disso, {name}?", "Hmm, não sei não", "Desconfiado", "Isso tá certo?", "Conta outra", "Duvido muito", "Preciso ver pra crer", "Calma lá", "Não é bem assim", "Tem certeza?", "Explica melhor"],
    hype: ["Que incrível", "Bora!", "Arrasou, {name}", "Brabo demais", "Que orgulho", "Isso aí!", "Sensacional", "Top demais", "Mandou bem", "Que momento", "Quero mais", "Lindo demais"],
    support: ["Força, {name}", "Tamo junto", "Vai dar tudo certo", "Conta comigo", "Torcendo por você", "Fica bem", "Estou aqui se precisar", "Um abraço apertado", "Você consegue", "Respira, vai passar", "Mandando energia boa", "Orgulho de você"]
  },
  en: {
    agree: ["Totally agree", "Said it all, {name}", "Exactly this", "Couldn't agree more", "Nothing to add", "Same thought here", "This is it", "So true", "Facts", "Spot on", "Agree with {name}", "Perfect take"],
    funny: ["Lmao", "Crying laughing", "{name}, you are something else", "I'm dead", "Can't believe this lol", "Good one", "Laughing alone on the bus", "Help", "Stop it lol", "What a phase", "{name} always delivers", "Cackling"],
    doubt: ["Really?", "Source, {name}?", "Hmm, not sure", "Suspicious", "Is that right?", "Tell me another one", "Doubt it", "Need to see it", "Hold on", "Not quite", "Are you sure?", "Explain more"],
    hype: ["Amazing", "Let's go!", "Nailed it, {name}", "So good", "So proud", "Yes!", "Incredible", "Top tier", "Well done", "What a moment", "Want more", "Beautiful"],
    support: ["Stay strong, {name}", "We got you", "It will be okay", "Count on me", "Rooting for you", "Take care", "Here if you need", "Big hug", "You can do it", "Breathe, it will pass", "Sending good vibes", "Proud of you"]
  }
};
