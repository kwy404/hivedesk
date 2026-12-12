// The starter page a web task falls back to when the model could not write its file in its turns (a very small
// model on a slow computer): a real, styled, responsive page with the person's own words (the name and the parts
// they asked for), never lorem ipsum, in their language. The crew says plainly that the template was used. The
// three files fit together, and the stylesheet styles plain elements too, so it also dresses a page the model
// did manage to write.

const WORDS = {
  en: { home: 'Home', about: 'About', parts: 'What you will find', contact: 'Contact', contactText: 'Write to us or come and visit.', send: 'Send', name: 'Name', message: 'Message', made: 'Made with HiveDesk', fallback: 'My site' },
  pt: { home: 'Início', about: 'Sobre', parts: 'O que você encontra aqui', contact: 'Contato', contactText: 'Fale com a gente ou venha nos visitar.', send: 'Enviar', name: 'Nome', message: 'Mensagem', made: 'Feito com HiveDesk', fallback: 'Meu site' },
  es: { home: 'Inicio', about: 'Acerca de', parts: 'Lo que encontrarás', contact: 'Contacto', contactText: 'Escríbenos o ven a visitarnos.', send: 'Enviar', name: 'Nombre', message: 'Mensaje', made: 'Hecho con HiveDesk', fallback: 'Mi sitio' },
  fr: { home: 'Accueil', about: 'À propos', parts: 'Ce que vous trouverez', contact: 'Contact', contactText: 'Écrivez-nous ou venez nous voir.', send: 'Envoyer', name: 'Nom', message: 'Message', made: 'Fait avec HiveDesk', fallback: 'Mon site' },
  de: { home: 'Start', about: 'Über uns', parts: 'Was Sie hier finden', contact: 'Kontakt', contactText: 'Schreiben Sie uns oder besuchen Sie uns.', send: 'Senden', name: 'Name', message: 'Nachricht', made: 'Erstellt mit HiveDesk', fallback: 'Meine Seite' },
  it: { home: 'Home', about: 'Chi siamo', parts: 'Cosa trovi qui', contact: 'Contatti', contactText: 'Scrivici o vieni a trovarci.', send: 'Invia', name: 'Nome', message: 'Messaggio', made: 'Fatto con HiveDesk', fallback: 'Il mio sito' },
  ja: { home: 'ホーム', about: '概要', parts: 'ご案内', contact: 'お問い合わせ', contactText: 'お気軽にご連絡ください。', send: '送信', name: 'お名前', message: 'メッセージ', made: 'HiveDesk で作成', fallback: 'マイサイト' },
  ko: { home: '홈', about: '소개', parts: '이곳에서 만나는 것', contact: '연락처', contactText: '편하게 연락하거나 방문해 주세요.', send: '보내기', name: '이름', message: '메시지', made: 'HiveDesk로 제작', fallback: '내 사이트' },
  zh: { home: '首页', about: '关于', parts: '这里有什么', contact: '联系', contactText: '欢迎来信或到访。', send: '发送', name: '姓名', message: '留言', made: '使用 HiveDesk 制作', fallback: '我的网站' },
  ru: { home: 'Главная', about: 'О нас', parts: 'Что здесь есть', contact: 'Контакты', contactText: 'Напишите нам или приходите в гости.', send: 'Отправить', name: 'Имя', message: 'Сообщение', made: 'Сделано в HiveDesk', fallback: 'Мой сайт' }
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const words = (lang) => WORDS[String(lang || 'en').toLowerCase().slice(0, 2)] || WORDS.en;
const FILE_WORD = /\b[\w-]+\.(html?|css|js|json|md)\b/gi;

/** The name the person gave (a bakery called Bella, a padaria Crumb), or null. */
export function siteName(request) {
  const t = String(request || '').replace(FILE_WORD, ' ');
  const after = /\b(?:called|named|chamad[ao]s?|llamad[ao]|appel[ée]e?|namens|chiamat[ao]|для|para (?:a|o|as|os)|for(?: the)?)\s+(?:(?:a|an|the|uma?|la|el|le|il|die|der|das)\s+)?(?:[\p{Ll}]+\s+){0,2}?([\p{Lu}][\p{L}'’-]*(?:\s+(?:d[aeo]s?|de|of|&|e|and)?\s*[\p{Lu}][\p{L}'’-]*){0,3})/u.exec(t);
  if (after) return after[1].trim();
  const caps = [...t.matchAll(/(?:^|[^.!?:]\s)([\p{Lu}][\p{L}'’-]{2,}(?:\s+[\p{Lu}][\p{L}'’-]+){0,2})/gu)].map((m) => m[1]);
  return caps[0] || null;
}

/** The parts the person listed ("uma lista de três pães e o horário" gives two), at most six. */
export function siteParts(request) {
  const t = String(request || '').replace(FILE_WORD, ' ');
  const tail = t.includes(':') ? t.slice(t.indexOf(':') + 1) : t.replace(/^.*?\b(?:with|com|con|avec|mit|con|с)\b/i, '');
  const filler = /^(?:com|with|con|avec|mit|e|and|y|o|a|os|as|the|um|uma|un|une)\s+/i;
  const strip = (x) => { let v = x.replace(/\s+/g, ' ').trim(); for (let i = 0; i < 3; i++) v = v.replace(filler, ''); return v.trim(); };
  return tail.split(/,|;|\.\s|\s(?:e|and|y|et|und|и)\s/).map(strip)
    .filter((s) => s.length >= 4 && s.length <= 80 && !/\b(site|page|página|pagina|cores|colors|style)\b/i.test(s)).slice(0, 6);
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The starter files: { 'index.html', 'style.css', 'script.js' }.
 * @param {{ request: string, lang?: string }} o
 */
export function webStarter({ request, lang }) {
  const w = words(lang);
  const name = siteName(request) || w.fallback;
  const parts = siteParts(request);
  const said = String(request || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  const html = `<!doctype html>
<html lang="${esc(lang || 'en')}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(name)}</title>
  <meta name="description" content="${esc(said)}">
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header class="site-header">
    <a class="brand" href="#inicio">${esc(name)}</a>
    <nav aria-label="${esc(w.home)}">
      <a href="#inicio">${esc(w.home)}</a>
      <a href="#partes">${esc(w.parts)}</a>
      <a href="#contato">${esc(w.contact)}</a>
    </nav>
  </header>
  <main>
    <section id="inicio" class="hero">
      <h1>${esc(name)}</h1>
      <p class="lead">${esc(said)}</p>
      <a class="button" href="#contato">${esc(w.contact)}</a>
    </section>
    <section id="partes" class="parts">
      <h2>${esc(w.parts)}</h2>
      <ul class="cards">
${(parts.length ? parts : [w.about]).map((p) => `        <li class="card"><h3>${esc(cap(p))}</h3></li>`).join('\n')}
      </ul>
    </section>
    <section id="contato" class="contact">
      <h2>${esc(w.contact)}</h2>
      <p>${esc(w.contactText)}</p>
      <form class="form" action="#" method="post">
        <label>${esc(w.name)} <input name="name" autocomplete="name" required></label>
        <label>${esc(w.message)} <textarea name="message" rows="3" required></textarea></label>
        <button type="submit">${esc(w.send)}</button>
      </form>
    </section>
  </main>
  <footer class="site-footer">
    <p>&copy; <span id="year"></span> ${esc(name)} · ${esc(w.made)}</p>
  </footer>
  <script src="script.js" defer></script>
</body>
</html>
`;
  const css = `:root {
  --bg: #fbfaf8;
  --ink: #1f2328;
  --muted: #5b616b;
  --accent: #b4532a;
  --accent-ink: #ffffff;
  --line: #e6e1da;
  --card: #ffffff;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); line-height: 1.6; }
a { color: var(--accent); }
h1, h2, h3 { line-height: 1.2; margin: 0 0 .5em; }
h1 { font-size: clamp(2rem, 5vw, 3.2rem); }
h2 { font-size: 1.6rem; }
header, .site-header { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; justify-content: space-between; padding: 1rem clamp(1rem, 4vw, 3rem); border-bottom: 1px solid var(--line); background: var(--card); }
.brand { font-weight: 700; font-size: 1.2rem; text-decoration: none; color: var(--ink); }
nav { display: flex; gap: 1rem; flex-wrap: wrap; }
nav a { text-decoration: none; color: var(--muted); }
nav a:hover, nav a.on { color: var(--accent); }
main { max-width: 1040px; margin: 0 auto; padding: 0 clamp(1rem, 4vw, 3rem); }
section { padding: 3rem 0; border-bottom: 1px solid var(--line); }
.hero { padding: 4rem 0; }
.lead { font-size: 1.15rem; color: var(--muted); max-width: 60ch; }
.button, button { display: inline-block; background: var(--accent); color: var(--accent-ink); border: 0; border-radius: 8px; padding: .75rem 1.25rem; font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; }
.button:hover, button:hover { filter: brightness(1.08); }
ul { padding-left: 1.2rem; }
.cards { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem; }
.card, .cards li { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 1.25rem; }
.form { display: grid; gap: .75rem; max-width: 480px; }
label { display: grid; gap: .25rem; font-weight: 600; }
input, textarea { font: inherit; padding: .6rem .75rem; border: 1px solid var(--line); border-radius: 8px; background: #fff; }
footer, .site-footer { text-align: center; color: var(--muted); padding: 2rem 1rem; }
@media (max-width: 600px) { .hero { padding: 2.5rem 0; } }
`;
  const js = `// Marks the menu link of the part on screen and writes the year in the footer.
document.getElementById('year').textContent = String(new Date().getFullYear());
const links = [...document.querySelectorAll('nav a')];
const mark = () => {
  let current = links[0];
  for (const a of links) {
    const target = document.querySelector(a.getAttribute('href'));
    if (target && target.getBoundingClientRect().top < window.innerHeight / 3) current = a;
  }
  for (const a of links) a.classList.toggle('on', a === current);
};
window.addEventListener('scroll', mark, { passive: true });
mark();
`;
  return { 'index.html': html, 'style.css': css, 'script.js': js };
}

/** Which starter files a task is about: the ones its title or detail names (the page brings all three), else every one. */
export function starterFilesFor(task) {
  const text = `${task?.title || ''} ${task?.detail || ''}`.toLowerCase();
  const all = ['index.html', 'style.css', 'script.js'];
  const named = all.filter((f) => text.includes(f));
  // The starter page links its stylesheet and script: writing the page brings them along.
  return !named.length || named.includes('index.html') ? all : named;
}
