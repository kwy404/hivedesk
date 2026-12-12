"""Builds the terms of use and privacy pages of the site in the 10 languages.

  python docs/_legal/build.py    writes docs/terms/index.html, docs/privacy/index.html and
                                 docs/<lang>/terms/index.html, docs/<lang>/privacy/index.html

The texts live in docs/_legal/<lang>.json and are the same plain language texts the app shows under
Settings, Terms of use and privacy (i18n/parts/legal.<lang>.json in the app). The full English texts are
TERMS.md and PRIVACY.md at the root of the project. Standard library only.
"""
import html
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.dirname(HERE)
BASE = 'https://kwy404.github.io/hivedesk/'
REPO = 'https://github.com/kwy404/hivedesk/blob/main/'
LANGS = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-Hans', 'ru']
NATIVE = {'en': 'English', 'pt-BR': 'Português', 'es': 'Español', 'fr': 'Français', 'de': 'Deutsch', 'it': 'Italiano',
          'ja': '日本語', 'ko': '한국어', 'zh-Hans': '简体中文', 'ru': 'Русский'}
VERSION = '2026-12-12'
CUR = ' aria-current="page"'
TERMS = ['local', 'yours', 'copyright', 'blocks', 'forbidden', 'voice', 'mistakes', 'chirp', 'favo', 'markets', 'routines', 'evolve', 'captcha', 'others', 'warranty', 'changes']
PRIVACY = ['local', 'downloads', 'updates', 'web', 'markets', 'location', 'routines', 'chirp', 'evolve', 'devices', 'addons', 'delete', 'contact']

CSS = """
:root { --bg: #fafafa; --surface: #fff; --text: #16181d; --muted: #5d636f; --line: #e4e6ea; --accent: #3b5bdb;
  --font: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
@media (prefers-color-scheme: dark) { :root { --bg: #0f1115; --surface: #161920; --text: #e9ebef; --muted: #9aa1ad; --line: #262a33; --accent: #7b93ff; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.65 var(--font); overflow-wrap: anywhere; }
a { color: var(--accent); }
.wrap { max-width: 760px; margin: 0 auto; padding: 0 20px; }
header { border-bottom: 1px solid var(--line); }
header .wrap { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: space-between; min-height: 56px; }
.brand { font-weight: 600; color: var(--text); text-decoration: none; }
nav.tabs { display: flex; gap: 12px; }
nav.tabs a[aria-current="page"] { color: var(--text); font-weight: 600; text-decoration: none; }
main { padding: 32px 0 48px; }
h1 { font-size: clamp(26px, 4vw, 36px); line-height: 1.15; margin: 0 0 12px; }
h2 { font-size: 18px; margin: 28px 0 4px; }
.lead { font-size: 18px; color: var(--muted); }
.meta { color: var(--muted); font-size: 14px; }
footer { border-top: 1px solid var(--line); padding: 20px 0 40px; font-size: 14px; color: var(--muted); }
footer ul { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 6px 14px; }
"""


def esc(s):
    return html.escape(str(s), quote=True)


def url_of(lang, kind):
    return f"{BASE}{'' if lang == 'en' else lang + '/'}{kind}/"


def lang_item(l, lang, kind, up):
    href = f"{up}{'' if l == 'en' else l + '/'}{kind}/"
    cur = CUR if l == lang else ''
    return f'<li><a href="{href}" hreflang="{l}" lang="{l}"{cur}>{esc(NATIVE[l])}</a></li>'


def page(lang, kind, s):
    ids = PRIVACY if kind == 'privacy' else TERMS
    p = 'legal.p' if kind == 'privacy' else 'legal.t'
    title = s['legal.tab.privacy' if kind == 'privacy' else 'legal.tab.terms']
    other = 'terms' if kind == 'privacy' else 'privacy'
    up = '../' if lang == 'en' else '../../'
    lead = s['legal.privacy.lead' if kind == 'privacy' else 'legal.terms.lead']
    alts = '\n'.join(f'<link rel="alternate" hreflang="{l}" href="{url_of(l, kind)}">' for l in LANGS)
    secs = '\n'.join(f'<section><h2>{esc(s[f"{p}.{i}.h"])}</h2><p>{esc(s[f"{p}.{i}.p"])}</p></section>' for i in ids)
    langs = '\n'.join(lang_item(l, lang, kind, up) for l in LANGS)
    full = 'PRIVACY.md' if kind == 'privacy' else 'TERMS.md'
    home = up if lang == 'en' else f'{up}{lang}/'
    return f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)} | hivedesk</title>
<meta name="description" content="{esc(lead)}">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="{up}favicon.svg" type="image/svg+xml">
<link rel="canonical" href="{url_of(lang, kind)}">
{alts}
<link rel="alternate" hreflang="x-default" href="{url_of('en', kind)}">
<style>{CSS}</style>
</head>
<body>
<header><div class="wrap">
<a class="brand" href="{home}" translate="no">hivedesk</a>
<nav class="tabs" aria-label="{esc(s['legal.title'])}">
<a href="./" aria-current="page">{esc(title)}</a>
<a href="../{other}/">{esc(s['legal.tab.' + other])}</a>
</nav>
</div></header>
<main class="wrap">
<h1>{esc(title)}</h1>
<p class="lead">{esc(lead)}</p>
{secs}
<p class="meta">{esc(s['legal.version'].replace('{date}', VERSION))} &middot; <a href="{REPO}{full}" rel="noopener">{esc(s['legal.fullPrivacy' if kind == 'privacy' else 'legal.fullTerms'])}</a></p>
</main>
<footer><div class="wrap">
<p><a href="{home}">{esc(s['home'])}</a></p>
<ul>
{langs}
</ul>
</div></footer>
</body>
</html>
"""


def main():
    for lang in LANGS:
        with open(os.path.join(HERE, f'{lang}.json'), encoding='utf-8') as f:
            s = json.load(f)
        for kind in ('terms', 'privacy'):
            out = os.path.join(DOCS, *([] if lang == 'en' else [lang]), kind, 'index.html')
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out, 'w', encoding='utf-8', newline='\n') as f:
                f.write(page(lang, kind, s))
    print(f'legal pages: {len(LANGS) * 2} written')


if __name__ == '__main__':
    main()
