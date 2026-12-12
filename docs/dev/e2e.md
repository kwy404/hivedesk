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
