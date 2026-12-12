# Citation styles, offline knowledge packs and the second brain

## Citation styles (src/cite, Study > References)

- Styles and locales come from the Citation Style Language project:
  styles https://github.com/citation-style-language/styles, locales https://github.com/citation-style-language/locales.
  They are licensed under Creative Commons Attribution-ShareAlike 3.0 Unported
  (https://creativecommons.org/licenses/by-sa/3.0/). The files are kept unchanged, with their own `<info>` block
  naming authors and contributors. The credit is shown under the style picker in the app and returned by the
  `study.cite.*` commands (`attribution`). See also src/cite/ATTRIBUTION.txt.
- Bundled (work offline): APA 7, MLA 9, Chicago (author-date and notes), Harvard (Cite Them Right), IEEE,
  Vancouver (NLM), ISO 690 (author-date and numeric), ABNT. Any other style (universities, journals) is searched in
  the style index (https://www.zotero.org/styles-files/styles.json, the listing of the same repository), fetched
  from raw.githubusercontent.com when chosen and cached in `<home>/cite/styles`.
- The citation processor is original HiveDesk code. citeproc-js was not used: it is dual licensed CPAL 1.0 /
  AGPL 3.0, which does not fit an MIT application distributed as binaries.

## Offline knowledge packs (src/knowledge, panel "Offline knowledge")

- Files come from the Kiwix library (https://library.kiwix.org, OPDS catalog) as ZIM files, downloaded from
  download.kiwix.org and its mirrors, checked against the SHA-256 in each file's metalink.
- Content licenses travel with every article (pack panel, reader and chat citations): Wikipedia, Wiktionary,
  Wikibooks, Wikiquote, Wikivoyage, Wikisource and Wikiversity text is CC BY-SA 4.0 by their contributors;
  Project Gutenberg books are public domain in the USA; Stack Exchange content is CC BY-SA. The ZIM metadata
  (Creator, Publisher, Source, License) is shown with the pack.
- The ZIM reader (zim.js), the zstd decoder (zstd.js, from RFC 8878) and the xz/LZMA2 decoder (xz.js, from the
  .xz format specification and the public domain LZMA SDK description) are original HiveDesk code (MIT).

## Second brain (src/learn/timeline.js, src/learn/second-brain.js, panel "Second brain")

- Off by default. When on, it keeps a timeline in `<home>/learn/timeline.json` of flashcards, reviews, quizzes and
  paper projects (src/study), documents added to the personal knowledge base and offline articles opened, and only
  the chats the person chose with "Remember this chat". Export to Markdown or JSON, erase one entry or everything.
