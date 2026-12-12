// hivedesk site: marks the download card of the visitor's system, keeps the language choice and closes
// the language menu on Escape or an outside click. No strings of its own, so nothing to translate.
const ua = navigator.userAgent || '';
const os = /Android/i.test(ua) ? 'android' : /Windows/i.test(ua) ? 'win' : /Mac OS X|Macintosh/i.test(ua) && !/iPhone|iPad/i.test(ua) ? 'mac' : /Linux|X11/i.test(ua) ? 'linux' : '';
const card = os && document.querySelector(`.os[data-os="${os}"]`);
if (card) {
  card.classList.add('is-you');
  card.parentElement.prepend(card);
}

const lang = document.querySelector('.lang');
if (lang) {
  const here = document.documentElement.lang;
  for (const a of lang.querySelectorAll('a[hreflang]')) {
    if (a.hreflang === here) a.setAttribute('aria-current', 'page');
    a.addEventListener('click', () => { try { localStorage.setItem('hivedesk.site.lang', a.hreflang); } catch {} });
  }
  document.addEventListener('click', (e) => { if (lang.open && !lang.contains(e.target)) lang.open = false; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && lang.open) { lang.open = false; lang.querySelector('summary').focus(); } });
}
