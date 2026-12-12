# End to end coverage: journeys by OS

The release smoke test (`test/smoke/real.mjs`, run by `.github/workflows/smoke.yml`) drives the PACKAGED app on
Ubuntu, Windows and macOS: the engine from the package with its bundled Node.js and a tiny real GGUF, the UI in
Google Chrome. Every file `test/smoke/stages/<name>.mjs` is a stage; it runs after the built-in stages and before
`native`, in alphabetical order. Shared helpers live in `test/smoke/lib/`.

Run one stage locally against a checkout, with the scripted demo engine (no model, no browser needed for engine
only stages):

    node test/smoke/real.mjs --app . --demo --stages templates --out /tmp/smoke

Stages that need the page report `not checked` for their page part (or fail, when the page is the point) without
Chrome; set `CHROME_PATH` to run them.

A stage answers `ok`, `failed`, or `skipped` with a reason. A stage is skipped only for a real limit of the runner
(no screen, an OS permission, no speech build for that OS), never because something is slow or flaky.

Legend: **run** runs and must pass; **skip: reason** is the honest skip that runner gives today.

## Journeys

| Journey | Stage | What it proves | Ubuntu (Xvfb) | Windows | macOS |
|---|---|---|---|---|---|
| Chat answers in the real UI, in two languages | `chat` (built in) | streamed answer typed and read in the chat page, language kept | run | run | run |
| Effort levels | `effort` (built in) | fast and deep answers through the real composer | run | run | run |
| Files made by the assistant | `files` (built in) | PDF, DOCX and PNG made, downloaded and validated | run | run | run |
| Pictures and video | `image`, `video` (built in) | model and runtime downloaded by the engine, real PNG and MP4 | run | run | run |
| Live screen | `live` (built in) | screen capture and live session start and stop | run | run (skip: no screen, if the runner has none) | run (skip: no screen, if the runner has none) |
| Every view and window | `views` (built in) | chat, city, office, desktop, every window type, Android web app at 390 px | run | run | run |
| Desktop shell | `native` (built in) | the desktop runtime starts the packaged app | run | run | run |
| Live captions | `captions` | spoken Portuguese (Piper) to captions, translated to English, exports, saved session | run | run | run, or skip: no speech to text build for this OS (whisper) |
| Accessibility | `a11y` | each mode in the real page by computed styles (fonts, 7:1 contrast, zoom 1.5, spacing, reduce motion, focus mode), screen reader skip links by keyboard, a11ymedic on the chat page in default and high contrast | run | run | run |
| Knowledge kits | `kits` | kit list, the BMI tool in the engine and in the kit window, "use this mode" reaches the chat prompt | run | run | run |
| Just Talk | `talk` | a spoken question (WAV) heard, an answer spoken sentence by sentence, the reply heard back, barge in | run | run | run, or skip: no speech to text build for this OS (whisper) |
| PDF templates | `templates` | every template rendered and checked as a PDF, then the editors' templates exported to PDF | run | run | run |
| Matrix missions | `missions` | a tiny mission planned, paused and resumed, progress frames, result file served | run | run | run |
| Live build canvas | `canvas` | the crew builds a one page site; files, canvas steps by agent, frame server, replay, ask about an element | run | run | run |
| Giant model downloads | `hfdownload` | a 3 part split model over a throttled local server: parallel ranges, pause, resume in a new process, SHA-256 per part, corrupt part caught, no disk caught | run | run | run |
| Always current tech | `research` | offline answers from the bundled list with dates; online: npm and PyPI latest, docs digest, cache, pinned versions | run (online part: skip when offline) | run (same) | run (same) |
| Dev task and chat together | `chatdev` | a crew job and chat run at the same time, both finish, the chat never waits more than one other turn | run | run | run |
| Computer control | `control` | the control loop clicks a button and types in a real Chrome window with real OS input; one trusted click near the center, the text typed, overlay ring at the click point in the helper's units; the stop key (Esc, Linux) and grabbing the mouse stop a running loop within 3 s with no step after; "Delete all files" asks first, a no blocks the click, a yes clicks once | run (needs `xdotool`, `xinput`; overlay drawn under `xcompmgr` and found in the screenshot pixels) | run | run, or skip: Accessibility or Screen Recording permission off on the runner |
| Pseudo-locale | `pseudo` | chat, city, office, desktop and every window type in an accented, longer test locale: no raw keys, no plain English, no text overflow | run | run | run |
| Layout at every size | `layout` | chat with a wide answer, the Dev desktop (city and office at 320 and 1280) and 7 main windows at 320, 768, 1280, 1920 px and at 125 % and 150 % scaling, light and dark: nothing past the screen edge outside a scrolling box, no cut text, no overlapping fixed bars, windows inside the screen | run | run | run |
| Icons and colors | `themes` | light, paper, dark, high contrast (dark and light), forced colors (light and dark) and Chrome's automatic dark mode: every icon 3:1 against its background, every text AA, on the chat, the desktop and Settings; forced dark leaves the light theme as designed | run | run | run |
| All languages live | `i18nall` | the 10 languages switched without reload on chat, city, office and desktop: html lang, no raw keys, no English left; plurals for 10 counts and dates as Intl writes them | run | run | run |
| One version | `version` | package.json version in the CLI, the engine hello, About, the native window config, the shell About and the updater | run | run | run |
| Updater | `update` | the packaged updater against a local fake release signed by a throwaway key given through its constructor: newer offered with notes, wrong SHA-256 refused, same version current, changed manifest and the real built-in key refused | run | run | run |
| Streamed text | `stream` | accents, emoji, LaTeX, a 12 column table, a 300 character URL and nested lists streamed into the real chat cut inside surrogate pairs, accents and markers, at 1280 and 360 px: same DOM streamed and final, MathML, table scrolls in its box, URL wraps, soft breaks | run | run | run |
| Animation tiers | `perf` | tier detected from the browser's signals, reduced motion goes minimal, pinned tiers change the CSS durations, and with the CPU slowed 8 times (DevTools Protocol) the tier drops live | run | run | run |
| Screen vision | `screenvision` | a screenshot is a valid PNG; screen.describe reads the drawn "HIVEDESK 4821" with the system OCR and says it; a 4 s recording with the engine's capture keeps the scene change as a key frame, the last key frame shows the second scene, and the MP4 (ffmpeg) is valid and about 4 s long | run (needs `tesseract-ocr`) | run (Windows OCR) | run, or skip: Screen Recording off |
| Floating widget | `widget` | the window the desktop shell opens for the floating assistant is small, always on top, frameless and out of the taskbar on the widget page; that page (from the engine, at the window's size) boots, a click on the orb opens the card, and a typed question is answered in the card with streamed tokens from the chat model | run | run | run |
| Live screen tutor | `livetutor` | on a real screen: the question spoken into a WAV goes through speech to text and starts the lesson; the mascot points at the first button and the overlay rings it; the tutor waits until a real click (native input) changes the screen, then points at the next button and says it is done; every spoken sentence is a real WAV | run | run | run, or skip: Screen Recording off (voice parts not checked without whisper) |
| Voice only PC control | `voicecontrol` | orders spoken by the app's Piper voice into WAV files go through speech to text: "Abrir o bloco de notas" opens the system's text editor program and "Digita bom dia" types, with no question; "Apaga isso" asks first, the WAV "Não" blocks it and "Sim" lets it through; the same risky order through the running engine asks (live.confirm, live.listen) and ends refused after "não"; every answer is spoken as a real WAV | run | run | skip (no speech to text build) |
| Quick ask on text selected in another app | `quickask` | a real triple click selects a paragraph in a Chrome window, Ctrl+Alt+Space (grabbed on the X server by the app's hotkey helper) brings the text to the engine from the X11 primary selection, and the app page opens its quick ask box with it; Summarize answers when a model is loaded | run (needs `xdotool`, `xclip`) | skip (UI Automation or Ctrl+C needs a person's session) | skip (Cmd+C needs Accessibility) |
| Assistant's browser | `agentbrowser` | the assistant drives the installed Chrome or Edge (Brave first when present) on a local shop with ads and a tracking pixel; privacy on local pages: a fixed reduced fingerprint on every load and tab, the ad box hidden by an element hiding rule, http tried over HTTPS first with the fallback remembered, a third-party cookie not sent while first-party cookies work | run | run | run |
| Phone continuity | `continuity` | a second engine plays the computer, the phone protocol over the engine's phone pipe, no cloud | run | run | run |
| Dev mode code project | `devpro` | code.open, tree, read, edits and checks on a temporary project | run | run | run |
| Group chat | `groups` | two engines peer to peer over the LAN transport | run | run | run |
| Citations and knowledge packs | `knowledge` | ABNT and APA references, offline packs, second brain | run | run | run |
| Packed libraries | `libs` | production dependencies packed with pinned versions, none of the dev ones | run | run | run |
| Music | `music` | a 12 second piece, real audio checks | run | run | run |
| Class notes | `notes` | whisper and Piper download after consent, a spoken class to notes | run | run | run, or skip: no speech to text build for this OS (whisper) |
| Documents | `office` | document, sheet and deck saved, opened, exported to Office and PDF | run | run | run |
| 3D models | `three` | a GLB from words, checked byte by byte | run | run | run |
| Speed test | `tuner` | the tuner profiles the tiny model | run | run | run |
| Video editor | `videostudio` | ffmpeg project with cross fade and gap, rendered and checked | run | run | run |
| Vegas editing core | `vegas` | a 3 track project (red picture with the HSL saturation 0 effect, green picture with the circle open transition, a title with opacity, position and size keyframes, a tone with a fade) saved and opened with everything kept, rendered at 1280x720 30 fps: valid MP4 of 6 s and 1280x720 by the file and by ffmpeg, with sound and the title drawn; with Chrome, frames read back: gray at 1 s, title transparent at 0.55 s and visible at 2.5 s, the transition halfway at 3.4 s, green at 5 s | run | run | run |
| Video player | `player` | a 40 s test video of four color shots: player.info, the seek sprite sheet (80 tiles of 160x90, the JPEG matches its plan, cached on the second ask), four chapters at the cuts, the audio track copy; in the player window in Chrome, hovering the bar shows the engine's tile for the hover time with that shot's color, the menu sets 1.5x and the > key 1.75x, the captions button turns the subtitle on and off, find chapters draws three marks | run | run | run |
| GIF studio | `gifstudio` | a generated clip of color shots becomes a GIF of exactly 40 frames (8 s at 5 fps, 320x180, 200 ms each, shots in order); a detailed rendered clip becomes a 30 frame GIF that the window's size loop fits under Slack (2 MB, 480 px) and Slack emoji (128 KB, 128 px) with the frame count it chose and the play time kept; frames reordered, deleted and given a delay, read back in order; animated WebP, APNG and MP4 exports checked by their chunks and boxes | run | run | run |
| SVG studio | `svgstudio` | prompt to SVG with the tiny model (or its plain bad_svg answer), charts, diagrams and patterns from words: every SVG parses in Chrome, has the SVG namespace and a viewBox and no script, handler, javascript:, foreignObject or outside link; served with a sandbox CSP; a hostile SVG stored clean; each rendered by Chrome to a 256x256 PNG with ink; a red disc and blue square traced in color and black and white and rendered back with the right colors; ICO (16 to 256), favicon ZIP (ico, svg, 180/192/512 PNGs, manifest, html) and PDF with the diagram words | run | run | run |
| College toolkit | `study` | ABNT TCC exported as PDF (capa, sumario, introducao, referencias in order, (SILVA, 2020)), DOCX and abnTeX2 ZIP (abntex2 class, cite of the key, .bib); BibTeX and RIS exported and imported back; FSRS due dates (again 10 min, good about 3 d, easy later); CSV statistics (mean, t test, correlation); with the chat model a graded quiz and the ENEM essay with five competencias on the 0 to 200 grid | run | run | run (quiz and essay skipped when the chat model is not ready) |
| Every university | `university` | APA 7, Vancouver, IEEE, Chicago and Harvard papers with the right page size and citation form; a saved "minha universidade" template (A4, Arial 11, 3.5 cm left margin, IEEE, default institution) checked in the PDF of a paper and of a project; IEEE Access article with abstract and keyword checks; grades converted between Brazil, US, Germany (inverted), France and ECTS | run | run | run |
| PDF design from words | `pdfdesign` | a Portuguese description gives navy, gold, serif, full cover, header and footer; the saved template makes a PDF with the navy cover, gold bar, Times only, navy headings, title header and "Pagina 1 de 1"; an English description gives a different one-page green Helvetica template; removed templates are refused | run | run | run |
| Files from the chat | `filesall` | XLSX with a real SUM formula and cached value, PPTX slides, CSV with quoted cells, ZIP of CSV, JSON and Markdown, JSON and HTML, made with the chat's own content builder and parsed back | run | run | run |
| Picture editor | `imageedit` | sd.cpp inpaint with a mask changes the masked area much more than the rest, img2img strength 0.8 changes more than 0.25, outpaint 320x256, Real-ESRGAN upscale 1024x1024 | run (after the image stage) | run (after the image stage) | skip: virtual Mac GPU |
| Hard content blocks | `policy` | the two hard blocks refuse in assist.send, study.quiz.make, image.enhance, image.generate and image.edit with no model turn, no picture job and no gallery change; a harmless control question reaches the model | run | run | run |
| Learning | `learn` | memory and liked answer in learn.state and learn.export and in the system prompt of a fast and a balanced turn; "Lembre que" saves one sentence; the learned page lists them; LoRA state honest (needs GPU), JSONL dataset, adapter checked, activated, rolled back and removed | run | run | run (chat turns skipped when the model is not ready) |
| Tools | `tools` | calculator; JS runner mean and stdev, endless loop stopped by timeout, huge print cut, no fetch or require; web search against a local mock SearXNG; a Maximum turn runs the self-check | run | run | run (self-check skipped when the model is not ready) |
| MCP store | `mcpstore` | install from a local v0 registry fixture (secret header required), tools listed, read only tool runs freely, write tool waits for mcp.confirm (yes writes, no writes nothing), the chat tool loop stops at the same question, update 1.0.0 to 1.1.0 | run | run | run |
| Routines | `routines` | a second engine with every market source faked on 127.0.0.1 (`test/smoke/lib/fakemarket.mjs`, `HIVEDESK_MARKETS_FAKE`): one trigger of each family fires (a one time routine, a page that contains a word, a feed's new item, a named event, PC usb, phone charging, the travel event, a real PDF in a watched folder, Run now); B runs after A with A's output; "crosses above 10" fires at 12 and 11 of 5, 12, 15, 8, 11; a routine every minute on the mocked PETR4 price notifies twice about a minute apart; after a restart with the clock moved hours ahead the hourly routine runs once, caught up with its missed count; Portuguese and English plain words make the right routines | run | run | run |
| Tray assistant | `tray` | the packaged desktop window with its tray (demo engine): the window's close button hides it while the engine, the window runtime and the tray stay; "Pause everything" pauses the routines; Quit in the tray ends the app, the window runtime and the floating assistant, with no process of the run left | run, or skip: no tray (status area) under Xvfb | run | run |
| Markets and finance | `markets` | a second engine against the local fake of Yahoo, brapi, CoinGecko, Frankfurter, BCB PTAX, SGS, Copom, IBGE and Tesouro: each quote's price, source, time and delay (brapi, Copom and IBGE as fallbacks), three conversions, a 120 day history, SMA, EMA, Bollinger, RSI and MACD against values worked out by hand, four calculators against hand values, a price alert as a routine, and after a restart with a day old cache and the sources cut the saved quote and chart flagged stale and an unseen symbol offline | run | run | run |
| Look at my screen | `look` | a real Chrome window shows an error message and a low contrast button; "olha essa tela" (engine and typed in the chat) is answered by the smallest vision model, and every overlay box sits where its point says on the real screen; whether the answer names the error and the button and a mark falls on the button is reported (model quality) | run | run | run, or skip: Screen Recording off |
| Self-improvement | `evolve` | a second engine with the tiny model and a seeded earlier version v1: v1's math instruction reaches the chat's answer turn; one capped cycle practices and scores math candidates on the toy eval, each promoted (beat the score by the margin) or rejected with its score and reason; rollback to v0 removes the instruction from the chat and back to v1 restores it | run | run | run |
| Fast code writing | `fastcode` | fast apply of exact, re-indented and SEARCH/REPLACE edits and a refused one; draft model flags (`-md`, `--draft-max`) in the llama-server command line for every catalog family with a draft, none for another tokenizer, n-gram lookup without a draft; FIM answers when the llama.cpp server and a small coder model are on the PC (else its reason is reported); `eval/fastcode.mjs` on the tiny model reports tokens per second before and after | run (FIM: reported) | run (FIM: reported) | run (FIM: reported) |
| Chirp living world | `chirp-world` | five characters at 60x with the tiny model: new posts, a character replying to another, likes, each also as a live frame; a character's picture post goes from pending to a valid PNG; the user's reply to a character gets that character's answer (author, reply to, @user, notification, live frame, streamed model text); the Chirp window in the page shows a new chirp without a reload; a what-if branch from today's snapshot without one chirp, then back to main | run | run | run (picture post skip: virtual Mac GPU, as `image`) |
| Chirp social | `chirp-social` | a character starts a DM on its own and answers the user's reply; a group poll with the characters' votes and an event with every RSVP; warm DMs move feelings past the dating line, "date" says yes (dating) and "breakup" ends it; Adult mode off by default, needs 18+, PIN lock and unlock, and with it on the hard blocks still refuse a minor or a deepfake character and leave a DM asking for one unanswered; a second engine with HIVEDESK_FLAVOR=play has no Adult mode | run | run | run |
| Chirp Favo economy | `chirp-favo` | 2026 CLT payslips equal hand worked values (and PJ 6%); Pix to a character (exact debit, affection up, DM back); limit order on a frozen in-world price fills at that price with the tier fee, one below waits and is cancelled; a company hires a character (contract PDF); a CLT job applied for and signed by name (contract PDF); skipped days bring the payslip (equal to favo.calc, in the statement), a late card invoice with the 2% fee, notice and score drop, its payment, and a financed purchase after an inspection | run | run | run |

## Android (emulator)

The job `e2e` of `.github/workflows/android.yml` builds an x86_64 debug APK, installs it on an API 34 emulator
(`reactivecircus/android-emulator-runner`, KVM, 4 GB), pushes the small test models with adb
(`test/android/e2e/fetch.mjs`, pinned SHA-256), switches Wi-Fi, mobile data and airplane mode so the app is
offline, and drives the real app through its WebView over the DevTools protocol (`test/android/e2e/drive.mjs`
for the engine, `test/android/e2e/journeys.mjs` for the screens, tapped like a person would). The job summary
lists every check; the artifact `android-e2e` has the results, logcat, the spoken reply, the picture and a
screenshot of every screen at 360 px in light and dark and in the pseudo-locale. Numbers are from an emulated
x86_64 CPU, not from a phone.

| Journey | Check | Android emulator (offline) |
|---|---|---|
| The app starts offline | the page boots inside the APK, no fatal screen, a fetch to the internet fails | run |
| Chat on the phone (engine) | the pushed Qwen2.5 0.5B loads and answers "Paris" | run |
| First run | the welcome sheet offers this phone or the computer; this phone is chosen | run |
| Model download state | without the model the phone picked, the chat status names it, its size and a Download button | run (or the picked model is already there) |
| Chat in the app | the pushed model is picked in Settings, a question typed in the chat is answered on the phone | run (the answer being "Paris" is a warning only) |
| Light and dark | Settings > Look switches dark and light, the page color changes | run |
| Header menu | the menu button lists Chirp, Routines, Markets and look at this screen | run |
| Light Chirp offline | at least 4 posts from the cast, our post, a like, a reply from the cast and a DM answered (the page clock is moved minutes ahead, only in the page) | run |
| Routines and Markets offline | each shows the "connect to your computer" page; its button opens pairing | run |
| Voice offline | a recorded sentence to text (Whisper tiny), an answer, the answer spoken (Piper) as WAV and heard back | run (heard back: warning only) |
| Microphone | the same recording played into the emulator microphone is heard by the VAD and transcribed | warning: the emulator microphone does not deliver host audio on the hosted runner |
| Picture offline | one 256 px picture with SDXS (stable-diffusion.cpp), a valid PNG | run |
| Every screen at every width | first run, chat, Settings, menu, light Chirp, DM, Routines, Markets, pairing and look at this screen at 320, 360, 390, 412 and 480 px, light and dark: no sideways scroll, no text cut at the edge, no column box that scrolls sideways, no black or unreadable line icon | run |
| Pseudo-locale | the same screens in the accented, longer test locale at 320 and 412 px: no raw keys, no plain English, no sideways scroll | run |

## Notes per OS

- **Ubuntu** runs under `xvfb-run` with a 1440x900 screen. `control` needs `xdotool` (installed by the workflow);
  the overlay helper needs a compositor for transparency, which Xvfb has not, so the stage reports the overlay as
  not checked there and checks it on Windows.
- **Windows** has an interactive desktop on the hosted runner: capture, input and the overlay all run.
- **macOS** hosted runners may not give the Accessibility and Screen Recording permissions to new programs
  (`control` then skips with the app's own hint);
  `captions`, `talk` and `notes` skip there when the speech to text build has no binary for the runner; the
  skip reason says which.

## Adding a journey

1. Write `test/smoke/stages/<name>.mjs` exporting `default async function stage(ctx)`; return `{ ok, detail }`
   or `{ skipped: true, detail: { reason } }`. Use `test/smoke/lib/stage.mjs` for commands, the page and child
   scripts run with the bundled Node.js.
2. Prove it locally with `--demo` as far as it goes, and unit test any judgement logic in
   `test/smoke/stage-logic.test.js`.
3. Add its row here.
