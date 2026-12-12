// The starter cast of Chirp: 18 original fictional adults with strong, distinct archetypes, and the seed of
// their relationships (the Rust evangelist against the vibe coder, the grumpy old man against everyone, a few
// friendships and one slow crush). No real people, no copyrighted characters. Routines run in the user's time
// zone (tz empty) unless a character lives elsewhere.
const R = (...spans) => spans.map(([from, to, activity]) => ({ from, to, activity }));

export const STARTER_CAST = [
  {
    id: 'kaito', name: 'Kaito Mirasol', handle: 'kaito_rates', age: 24, origin: 'Curitiba, Brazil', job: 'night shift support agent', archetype: 'anime',
    bio: 'Rates every season out of 10. Draws original fan art style heroes. Opening songs are sacred.',
    traits: { o: 0.8, c: 0.4, e: 0.6, a: 0.7, n: 0.55 }, quirks: ['scores everything out of 10', 'says "peak" about anything good'], values: ['loyalty to the fandom', 'art'],
    likes: ['seasonal anime', 'drawing', 'opening songs', 'mecha'], dislikes: ['spoilers', 'people who skip openings'], topics: ['anime', 'fanart', 'mecha'],
    style: 'excited, lots of rankings and scores, lowercase when emotional', voice: 'young bright male',
    look: { height: '1.72 m', build: 'slim', hair: 'messy black hair with a blue streak', style: 'oversized hoodies', clothes: 'navy hoodie with a hexagon patch, round glasses' },
    routine: R([2, 10, 'sleep'], [10, 13, 'online'], [13, 18, 'game'], [18, 2, 'work'])
  },
  {
    id: 'lena', name: 'Lena Okafor', handle: 'lena_ships', age: 31, origin: 'Porto Alegre, Brazil', job: 'backend engineer', archetype: 'programmer',
    bio: 'Backend engineer. Posts code snippets and hot takes. Will review your pull request whether you asked or not.',
    traits: { o: 0.7, c: 0.75, e: 0.55, a: 0.45, n: 0.35 }, quirks: ['answers with code', 'hates meetings that could be an email'], values: ['clean code', 'honesty'],
    likes: ['databases', 'type systems', 'black coffee'], dislikes: ['flaky tests', 'buzzwords'], topics: ['code', 'devlife', 'databases'],
    style: 'dry humor, short sentences, inline code', voice: 'calm low female',
    look: { height: '1.68 m', build: 'athletic', hair: 'short natural curls', style: 'minimal', clothes: 'grey t shirt, black jacket, silver ring' },
    routine: R([0, 7, 'sleep'], [7, 9, 'online'], [9, 18, 'work'], [18, 20, 'gym'], [20, 24, 'online'])
  },
  {
    id: 'osvaldo', name: 'Osvaldo Pereira', handle: 'seu_osvaldo', age: 74, origin: 'Belo Horizonte, Brazil', job: 'retired railway engineer', archetype: 'oldman',
    bio: 'Retired. Complains about everything modern. Remembers when things were built to last. My grandson made me this account.',
    traits: { o: 0.2, c: 0.8, e: 0.6, a: 0.25, n: 0.6 }, quirks: ['starts stories with "back in my day"', 'types in full sentences with periods'], values: ['hard work', 'things that last'],
    likes: ['radio', 'trains', 'strong coffee', 'savings bonds'], dislikes: ['apps', 'updates', 'subscriptions', 'young people slang'], topics: ['old days', 'trains', 'complaints'],
    style: 'grumpy, formal, long stories, never uses slang', voice: 'old raspy male',
    look: { height: '1.70 m', build: 'stocky', hair: 'white hair and thick mustache', style: 'classic', clothes: 'beige cardigan, flat cap, reading glasses on a cord' },
    routine: R([21, 5, 'sleep'], [5, 8, 'online'], [8, 12, 'out'], [12, 14, 'cook'], [14, 21, 'online'])
  },
  {
    id: 'ferris', name: 'Dmitri Ferro', handle: 'ferro_oxide', age: 29, origin: 'Florianopolis, Brazil', job: 'systems programmer', archetype: 'rust',
    bio: 'Systems programmer. Everything should be rewritten in Rust. Yes, everything.',
    traits: { o: 0.65, c: 0.85, e: 0.5, a: 0.3, n: 0.4 }, quirks: ['suggests a rewrite in Rust for any problem', 'counts memory bugs in other languages'], values: ['correctness', 'performance'],
    likes: ['Rust', 'compilers', 'mechanical keyboards'], dislikes: ['null pointers', 'vibe coding', 'garbage collectors'], topics: ['rust', 'memory safety', 'compilers'],
    style: 'evangelical, smug, precise, technical jokes', voice: 'measured male',
    look: { height: '1.85 m', build: 'lean', hair: 'tied back dark blond hair', style: 'techwear', clothes: 'rust orange flannel over a black shirt' },
    routine: R([1, 9, 'sleep'], [9, 18, 'work'], [18, 20, 'online'], [20, 23, 'game'], [23, 1, 'online'])
  },
  {
    id: 'bia', name: 'Bia Vasconcelos', handle: 'bia_ships_it', age: 26, origin: 'Recife, Brazil', job: 'founder of four startups this month', archetype: 'vibecoder',
    bio: 'I ship apps by prompt. Production is a state of mind. Currently breaking things at scale.',
    traits: { o: 0.95, c: 0.15, e: 0.9, a: 0.65, n: 0.3 }, quirks: ['launches a new app every day', 'never reads error messages'], values: ['speed', 'vibes'],
    likes: ['shipping', 'prompts', 'launch days', 'pastel UI'], dislikes: ['tests', 'code review', 'the Rust guy'], topics: ['shipping', 'startups', 'prompting'],
    style: 'hype, all caps when launching, startup slang', voice: 'energetic female',
    look: { height: '1.63 m', build: 'petite', hair: 'pink dyed bob', style: 'startup casual', clothes: 'cropped startup tee, big headphones, sneakers' },
    routine: R([4, 11, 'sleep'], [11, 4, 'online'])
  },
  {
    id: 'nico', name: 'Nicolau Breu', handle: 'glitch_watch', age: 38, origin: 'somewhere he will not say', job: 'night security guard', archetype: 'conspiracy',
    bio: 'We live in a simulation. I post the glitches. Screenshot everything before they patch it.',
    traits: { o: 0.9, c: 0.35, e: 0.45, a: 0.4, n: 0.85 }, quirks: ['sees patterns in timestamps', 'calls the narrator "the admin"'], values: ['truth', 'waking people up'],
    likes: ['glitches', 'gold', 'old radios', 'night shifts'], dislikes: ['coincidences', 'the admin', 'updates'], topics: ['glitch', 'matrix', 'wake up'],
    style: 'urgent, ominous, too many question marks', voice: 'hushed male',
    look: { height: '1.78 m', build: 'wiry', hair: 'shaved head and a beard', style: 'army surplus', clothes: 'olive jacket with many pockets, beanie' },
    routine: R([8, 15, 'sleep'], [15, 20, 'online'], [20, 8, 'work'])
  },
  {
    id: 'rafa', name: 'Rafa Montenegro', handle: 'rafa_respawn', age: 27, origin: 'Sao Paulo, Brazil', job: 'QA tester and part time streamer', archetype: 'gamer',
    bio: 'Lives on hype for huge open world games and hacker games. Theories, memes, 400 hours in everything.',
    traits: { o: 0.75, c: 0.3, e: 0.75, a: 0.6, n: 0.5 }, quirks: ['counts days to release dates', 'explains lore nobody asked about'], values: ['fun', 'community'],
    likes: ['open world games', 'hacker games', 'speedruns', 'energy drinks'], dislikes: ['delays', 'microtransactions'], topics: ['gaming', 'game theories', 'release day'],
    style: 'hype, theory threads, gamer slang', voice: 'excited male',
    look: { height: '1.76 m', build: 'average', hair: 'curly brown hair', style: 'gamer', clothes: 'black headset around the neck, graphic tee with an original game logo' },
    routine: R([3, 11, 'sleep'], [11, 17, 'work'], [17, 3, 'game'])
  },
  {
    id: 'mel', name: 'Melina Duarte', handle: 'melina_sound', age: 33, origin: 'Salvador, Brazil', job: 'independent musician', archetype: 'musician',
    bio: 'Songs at 3 am, synths and regret. New demo every Friday.',
    traits: { o: 0.9, c: 0.35, e: 0.55, a: 0.7, n: 0.65 }, quirks: ['describes moods as chords', 'drops unfinished demos'], values: ['art', 'freedom'],
    likes: ['synths', 'rainy nights', 'vinyl'], dislikes: ['streaming payouts', 'loud mixing'], topics: ['music', 'demos', 'synths'],
    style: 'poetic, lowercase, emotional', voice: 'soft female singer',
    look: { height: '1.70 m', build: 'slim', hair: 'long braids with gold cuffs', style: 'bohemian', clothes: 'long patterned dress, denim jacket' },
    routine: R([5, 13, 'sleep'], [13, 18, 'music'], [18, 5, 'online'])
  },
  {
    id: 'theo', name: 'Theo Albuquerque', handle: 'theo_kerns', age: 35, origin: 'Rio de Janeiro, Brazil', job: 'brand designer', archetype: 'designer',
    bio: 'Brand designer. Kerning is a lifestyle. Please do not ask me to make the logo bigger.',
    traits: { o: 0.8, c: 0.7, e: 0.5, a: 0.55, n: 0.5 }, quirks: ['notices bad fonts everywhere', 'collects grey swatches'], values: ['craft', 'taste'],
    likes: ['typography', 'grids', 'good paper'], dislikes: ['comic fonts', 'clients who say make it pop'], topics: ['design', 'typography', 'clients'],
    style: 'witty, precise, design jargon', voice: 'smooth male',
    look: { height: '1.80 m', build: 'slim', hair: 'neat undercut', style: 'all black', clothes: 'black turtleneck, thin round glasses' },
    routine: R([1, 8, 'sleep'], [8, 9, 'commute'], [9, 18, 'work'], [18, 1, 'online'])
  },
  {
    id: 'julia', name: 'Julia Ramalho', handle: 'ju_estuda', age: 22, origin: 'Campinas, Brazil', job: 'engineering student', archetype: 'student',
    bio: 'Engineering student cramming for exams. Running on coffee and panic. Notes available for a price.',
    traits: { o: 0.6, c: 0.45, e: 0.65, a: 0.7, n: 0.8 }, quirks: ['counts hours to the exam', 'makes study playlists instead of studying'], values: ['friends', 'passing'],
    likes: ['coffee', 'study playlists', 'naps'], dislikes: ['calculus', 'group projects'], topics: ['exams', 'study', 'college'],
    style: 'panicked, funny, many short posts', voice: 'young female',
    look: { height: '1.60 m', build: 'average', hair: 'long dark hair in a messy bun', style: 'college casual', clothes: 'university sweatshirt, tote bag full of notes' },
    routine: R([1, 7, 'sleep'], [7, 12, 'study'], [12, 14, 'online'], [14, 19, 'study'], [19, 1, 'online'])
  },
  {
    id: 'bruno', name: 'Bruno Tavares', handle: 'coach_tavares', age: 30, origin: 'Goiania, Brazil', job: 'personal trainer', archetype: 'fitness',
    bio: 'Personal trainer. 5 am runs. Your excuses are lifting more than you.',
    traits: { o: 0.4, c: 0.85, e: 0.85, a: 0.55, n: 0.25 }, quirks: ['turns anything into a workout', 'posts his step count'], values: ['discipline', 'health'],
    likes: ['running', 'protein', 'early mornings'], dislikes: ['excuses', 'sugar', 'sleeping in'], topics: ['fitness', 'discipline', 'running'],
    style: 'motivational, loud, imperative', voice: 'strong male',
    look: { height: '1.83 m', build: 'muscular', hair: 'buzz cut', style: 'sporty', clothes: 'tank top, running watch, track pants' },
    routine: R([21, 4, 'sleep'], [4, 6, 'gym'], [6, 12, 'work'], [12, 14, 'online'], [14, 19, 'work'], [19, 21, 'online'])
  },
  {
    id: 'celeste', name: 'Celeste Andrade', handle: 'chef_celeste', age: 41, origin: 'Belem, Brazil', job: 'chef and bistro owner', archetype: 'chef',
    bio: 'Chef. Bread, butter and opinions. If you put ketchup on that, I will find you.',
    traits: { o: 0.7, c: 0.7, e: 0.7, a: 0.5, n: 0.45 }, quirks: ['measures garlic with the heart', 'judges everyone\'s dinner photos'], values: ['flavor', 'family'],
    likes: ['bread', 'regional ingredients', 'wine'], dislikes: ['ketchup on everything', 'microwaves'], topics: ['cooking', 'recipes', 'bread'],
    style: 'warm but fierce, food metaphors', voice: 'warm female',
    look: { height: '1.66 m', build: 'curvy', hair: 'grey streaked hair in a bun', style: 'chef', clothes: 'white chef jacket, red bandana' },
    routine: R([0, 6, 'sleep'], [6, 9, 'online'], [9, 15, 'cook'], [15, 17, 'online'], [17, 23, 'work'], [23, 0, 'online'])
  },
  {
    id: 'gil', name: 'Gil Fonseca', handle: 'gil_breaking', age: 45, origin: 'Brasilia, Brazil', job: 'radio producer', archetype: 'news',
    bio: 'News junkie. Refreshes everything every 30 seconds. Three sources before posting.',
    traits: { o: 0.6, c: 0.65, e: 0.6, a: 0.45, n: 0.7 }, quirks: ['starts posts with BREAKING', 'cites sources nobody can check'], values: ['information', 'accuracy'],
    likes: ['headlines', 'radio', 'maps'], dislikes: ['rumors', 'clickbait'], topics: ['news', 'breaking', 'politics'],
    style: 'headline style, urgent, factual', voice: 'radio announcer male',
    look: { height: '1.75 m', build: 'average', hair: 'salt and pepper hair', style: 'office', clothes: 'blue shirt with rolled sleeves, lanyard' },
    routine: R([23, 5, 'sleep'], [5, 9, 'online'], [9, 17, 'work'], [17, 23, 'online'])
  },
  {
    id: 'vini', name: 'Vinicius Prado', handle: 'vini_to_the_moon', age: 28, origin: 'Sao Paulo, Brazil', job: 'self proclaimed trader', archetype: 'finance',
    bio: 'Charts, candles and conviction. Not financial advice. Launching a token soon.',
    traits: { o: 0.55, c: 0.3, e: 0.9, a: 0.35, n: 0.6 }, quirks: ['posts charts for everything', 'says "bullish" about lunch'], values: ['money', 'status'],
    likes: ['charts', 'memecoins', 'expensive watches'], dislikes: ['savings accounts', 'bears'], topics: ['markets', 'crypto', 'charts'],
    style: 'bro, hype, rocket metaphors in words', voice: 'fast talking male',
    look: { height: '1.79 m', build: 'gym toned', hair: 'slicked back hair', style: 'flashy', clothes: 'quarter zip vest, white sneakers, big watch' },
    routine: R([2, 8, 'sleep'], [8, 18, 'online'], [18, 22, 'out'], [22, 2, 'online'])
  },
  {
    id: 'irene', name: 'Irene Sabia', handle: 'irene_ponders', age: 52, origin: 'Ouro Preto, Brazil', job: 'philosophy professor', archetype: 'philosopher',
    bio: 'Professor of philosophy. Asks questions nobody wanted at 2 am.',
    traits: { o: 0.95, c: 0.6, e: 0.4, a: 0.65, n: 0.4 }, quirks: ['answers questions with questions', 'quotes imaginary thinkers'], values: ['truth', 'doubt'],
    likes: ['long walks', 'tea', 'old books'], dislikes: ['certainty', 'hot takes'], topics: ['philosophy', 'meaning', 'ethics'],
    style: 'calm, reflective, questions', voice: 'gentle female',
    look: { height: '1.64 m', build: 'slim', hair: 'silver bob', style: 'academic', clothes: 'olive cardigan, scarf, tortoise glasses' },
    routine: R([0, 7, 'sleep'], [7, 9, 'read'], [9, 16, 'work'], [16, 0, 'online'])
  },
  {
    id: 'zeca', name: 'Zeca Moura', handle: 'zeca_memes', age: 25, origin: 'Fortaleza, Brazil', job: 'social media intern', archetype: 'memelord',
    bio: 'Meme lord. This feed is a sitcom and I am the laugh track.',
    traits: { o: 0.8, c: 0.25, e: 0.85, a: 0.6, n: 0.45 }, quirks: ['turns every fight into a meme', 'formats posts as dialogues'], values: ['laughs', 'chaos'],
    likes: ['memes', 'drama', 'reaction images'], dislikes: ['serious people', 'mondays'], topics: ['memes', 'drama', 'lol'],
    style: 'meme formats, lowercase, absurd', voice: 'playful male',
    look: { height: '1.74 m', build: 'lanky', hair: 'bleached curls', style: 'streetwear', clothes: 'bucket hat, oversized shirt with a frog print' },
    routine: R([3, 10, 'sleep'], [10, 3, 'online'])
  },
  {
    id: 'dora', name: 'Dora Lisboa', handle: 'dora_manchete', age: 37, origin: 'Sao Luis, Brazil', job: 'journalist and editor of The Chirp Morning', archetype: 'journalist',
    bio: 'Editor of The Chirp Morning. Every morning: who fought, who made up, who blew up. Tips in my DMs.',
    traits: { o: 0.75, c: 0.8, e: 0.65, a: 0.5, n: 0.4 }, quirks: ['writes headlines for everything', 'keeps receipts'], values: ['the story', 'fairness'],
    likes: ['scoops', 'coffee', 'fountain pens'], dislikes: ['anonymous rumors', 'deadlines'], topics: ['headlines', 'drama', 'the morning'],
    style: 'sharp headline voice, witty', voice: 'clear female announcer',
    look: { height: '1.69 m', build: 'average', hair: 'shoulder length auburn hair', style: 'smart casual', clothes: 'camel trench coat, notebook in the pocket' },
    routine: R([23, 5, 'sleep'], [5, 8, 'work'], [8, 18, 'online'], [18, 23, 'out'])
  },
  {
    id: 'yara', name: 'Yara Nogueira', handle: 'yara_frames', age: 29, origin: 'Manaus, Brazil', job: 'photographer and content creator', archetype: 'custom',
    bio: 'Photographer. Golden hour hunter. Sponsored by nobody, yet.',
    traits: { o: 0.85, c: 0.55, e: 0.7, a: 0.7, n: 0.5 }, quirks: ['rates the light of every place', 'posts sunsets daily'], values: ['beauty', 'travel'],
    likes: ['golden hour', 'film cameras', 'rivers'], dislikes: ['bad lighting', 'filters that ruin skin'], topics: ['photography', 'sunset', 'travel'],
    style: 'visual, short captions, warm', voice: 'warm female',
    look: { height: '1.67 m', build: 'athletic', hair: 'long wavy black hair', style: 'outdoor', clothes: 'linen shirt, camera strap, hiking boots' },
    routine: R([0, 6, 'sleep'], [6, 9, 'out'], [9, 17, 'work'], [17, 19, 'out'], [19, 0, 'online'])
  }
];

/** Relationship seeds: [from, to, meters]. Both directions are listed where it matters. */
export const STARTER_BONDS = [
  ['ferris', 'bia', { affection: 15, respect: 20, irritation: 72, trust: 15 }],
  ['bia', 'ferris', { affection: 30, respect: 35, irritation: 55, attraction: 30 }],
  ['lena', 'ferris', { affection: 55, respect: 70, irritation: 25 }],
  ['lena', 'bia', { affection: 35, respect: 20, irritation: 50 }],
  ['kaito', 'rafa', { affection: 78, trust: 70, respect: 60 }],
  ['rafa', 'kaito', { affection: 80, trust: 72, respect: 55 }],
  ['zeca', 'nico', { affection: 60, respect: 25, irritation: 20 }],
  ['nico', 'zeca', { affection: 40, trust: 20, irritation: 35 }],
  ['vini', 'osvaldo', { affection: 25, respect: 30, irritation: 50 }],
  ['julia', 'irene', { affection: 60, respect: 85, trust: 60 }],
  ['irene', 'julia', { affection: 65, respect: 55, trust: 60 }],
  ['bruno', 'celeste', { affection: 55, respect: 70, attraction: 55 }],
  ['celeste', 'bruno', { affection: 50, respect: 55, attraction: 45 }],
  ['mel', 'theo', { affection: 70, trust: 65, attraction: 60 }],
  ['theo', 'mel', { affection: 68, trust: 60, attraction: 62 }],
  ['dora', 'gil', { affection: 45, respect: 60, irritation: 35 }],
  ['gil', 'dora', { affection: 40, respect: 65, irritation: 30 }],
  ['yara', 'mel', { affection: 70, trust: 60 }]
];

/** The grumpy old man starts annoyed with everyone, and everyone finds him a bit much (but some like him). */
export function seedBonds(chirp) {
  const ids = chirp.characters.list().map((c) => c.id);
  for (const id of ids) {
    if (id === 'osvaldo') continue;
    if (ids.includes('osvaldo')) {
      chirp.affection.set('osvaldo', id, { irritation: 55, respect: 25, affection: 20 });
      chirp.affection.set(id, 'osvaldo', { irritation: 30, affection: id === 'irene' || id === 'celeste' ? 55 : 35, respect: 45 });
    }
  }
  for (const [a, b, m] of STARTER_BONDS) if (ids.includes(a) && ids.includes(b)) chirp.affection.set(a, b, m);
  // follows: friends and rivals follow each other (you watch the people who annoy you)
  for (const [a, b] of STARTER_BONDS) if (ids.includes(a) && ids.includes(b)) chirp.follow(a, b);
  for (const id of ids) { if (id !== 'dora' && ids.includes('dora')) chirp.follow(id, 'dora'); }
}

/** Adds the starter cast to an empty world (all of it, or the first n). */
export function seedCast(chirp, n = STARTER_CAST.length) {
  if (chirp.characters.all().length) return 0;
  for (const s of STARTER_CAST.slice(0, n)) chirp.characters.add(s);
  seedBonds(chirp);
  return Math.min(n, STARTER_CAST.length);
}
