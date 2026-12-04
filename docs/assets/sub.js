// The small pages (lend link, 404): only the light and dark switch. The head script applied the saved choice.
const root = document.documentElement;
const btn = document.querySelector('[data-theme-toggle]');
const sync = () => btn?.setAttribute('aria-pressed', String(root.getAttribute('data-theme') === 'dark'));
btn?.addEventListener('click', () => {
  const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  root.setAttribute('data-theme', next);
  root.style.colorScheme = `only ${next}`;
  for (const m of document.querySelectorAll('meta[name=color-scheme]')) m.content = `only ${next}`;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', next === 'dark' ? '#0b110f' : '#f6eedb');
  try { localStorage.setItem('hivedesk.site.theme', next); } catch { /* private mode */ }
  sync();
});
sync();
