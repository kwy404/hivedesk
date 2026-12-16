# Changelog

## 1.5.2 (2026-12-15)

Fixes for what people hit after installing 1.5.1.

### Everywhere
* Missing values no longer show as undefined, null, NaN or [object Object]: screens fall back to nothing or a placeholder, and a test renders every view with empty data in all ten languages.
* Button labels size to their text and never break inside a word, also in German and Russian.
* Chat errors are said in plain words, with the technical line folded under Details.
* A calm multicolor glow runs around the window or the phone screen while the assistant listens, thinks or speaks, and a ribbon orb leads voice mode and the empty chat; both rest when idle and stay still on weak hardware.

### Pictures
* Pictures are made even when the graphics build of the picture engine crashes: the small CPU build takes over by itself, and a picture asked for in the chat is shown in the answer.

### Chirp
* Characters always answer your posts, also when the model is slow or the world is paused.
* Chirp has five clear places plus one More sheet, and half arrived posts never show broken cards.

### Android
* The app opens faster and lighter: only the chat loads at start, the other areas load on first use.
* A smaller default model for phones with less memory, no blur or wide shadows on weak phones, and a message without a model says what to do (download the small one or connect the computer).
* Pictures go to the paired computer in any chat mode.

## 1.5.1 (2026-12-12)

Fixes for the Android app reported on real phones, and smaller fixes found by the end to end tests of 1.5.0.

### Android
* Model, voice and picture downloads failed on every phone: the native side read the file size as zero and refused the download before it began. Downloads now start, keep retrying while they make progress on slow networks, resume after a pause, restart a stale resume, and show the exact reason (host, HTTP status, server message) with Try again.
* Chat bubbles squeezed short messages to a word or a letter per line and put your messages on the left. Bubbles now size to the message body, your messages sit on the right and long text and links wrap inside the bubble.
* The model download status no longer squeezes into the header: it gets its own row. Sheets no longer stick out of the screen, filled buttons keep their color, and the Chirp, Favo, Routines and Markets screens fit from 320 px wide to tablets and with a larger system font.
* The phone answers weather, exchange rates and crypto prices and searches the web by itself, with sources, without a paired PC, and says plainly when there is no internet. Web requests and the update check go through the app's native network path and keep the exact reason when they fail.
* The emulator test in CI now downloads a real model through the app with the network on, checks a web request and a web search, and runs every main screen at 320, 360, 393 and 412 px, a tablet and a 130% font, with screenshots.

### Computer
* The dock, tooltips and other labels follow a language switch without a reload; model names, paths and code stay as written.
* Video titles and captions get their font on Linux again, and video chapters catch cuts between shots of the same brightness.
* A Chirp message sent while the character is still writing is answered, and characters never post their instructions.
* In screen reader mode the finished answer is read whole. In Windows high contrast the quick ask send arrow stays visible.

### Website
* A new landing page with every area of 1.5.0, a flat design, a thin line icon set, original illustrations and live demos of the chat, the Chirp feed, a Pix, a routine and the video timeline.

## 1.5.0 (2026-12-12)

hivedesk becomes an everyday assistant for everyone: a simple chat is the default, everything runs on your own computer and phone, works offline after its one time downloads, and needs no account or API key. The programming crew lives on in Dev mode. Apps installed before 1.5.0 carry the old update key and must download 1.5.0 once by hand; updates are automatic again after that (desktop/RELEASE.md).

### Broken in 1.5.0 beta 1, fixed
* The local model did not work on a clean machine. The whole path was traced and fixed: the first run model choice, runtime and model downloads with progress, file checks, a model already loaded that the router refused, the memory check on `--model`, and loading on macOS (signed runtime, a virtual GPU is treated as the CPU).
* Answers did not arrive or hung. Every path where a reply could stop (model load, an unfinished download, a swallowed error, a dropped connection, a stuck effort plan or tool loop) now either works or shows a clear message with Retry, with timeouts and a visible status.
* Chat messages broke: wrong line breaks, long words and links running off the screen, text lost or repeated while streaming, accents split between chunks. Messages now wrap, code and tables scroll inside their own box, and streamed text is joined in order.
* The version shown was stale in places; About, the title, the updater and Android now read one source.
* Translations were missing or showed raw keys. Text that never went through the translation files now does, a pseudo language pass in CI and a lint catch untranslated text, and all 10 languages were completed.
* Images and video were not created. The image runtime retries with less memory instead of failing, and video, live mode and PC control were fixed on Windows, macOS and Linux.
* Colors and layout were broken: unreadable contrast, invisible icons and overflowing text. Every color token passes a contrast check in light and dark, icons use one set drawn in the text color, and the main views fit common desktop sizes and scaling.
* Android: icons drew as black shapes, screens scrolled sideways, and the status bar, navigation bar, camera cutout and keyboard covered content. All fixed and checked at 320 to 480 px wide, in light and dark.
* The new look is calm and professional: a neutral palette with one accent, thin line icons, small radii and no cartoon mascots inside the app.
* Real end to end tests now run the packaged app with a small real model on Ubuntu, Windows and macOS in CI for every journey.

### Chat for everyone
* An everyday chat with history, files, streaming markdown, math and code, a side canvas, branches, comparisons, voice notes and exports. A thinking effort selector (Auto, Fast, Balanced, Think more, Maximum) spends more local compute on hard questions: several reasoning paths, a judge and tool checked facts.
* Tools instead of guesses: calculator, code runner, local document search with citations, optional web search, and the current date, time and time zone from your device. Short or misspelled requests are understood and expanded into a full brief. Answers are written in a plain human style.
* Your own agents and projects, background missions for long goals, an agent browser you can watch live, an MCP store, and learning from your feedback, all local.

### Study, documents and knowledge
* From school to PhD: ABNT, APA, MLA and any CSL citation style, papers exported as designed PDF and DOCX, flashcards with spaced repetition, practice exams, essay correction and statistics computed locally. 36 field kits under Areas.
* Editors for documents, spreadsheets and slides that read and write DOCX, XLSX, PPTX, ODF, CSV, Markdown and PDF, with a template engine for designed files.
* Offline knowledge packs (Wikipedia, Wiktionary, Wikibooks and more in ZIM format) searched without internet, meetings and classes to notes, and a second brain with export.

### Images, video, music, SVG and GIF
* Image generation and an editor with masks, generative fill, expand, upscale and face restore, with stronger open models on capable GPUs. Whole pictures change by plain words (make it night, snow, a beach background), with a before and after slider.
* A multitrack video editor with ripple, roll, slip and slide edits, keyframes, effects, scopes and social network presets, video analysis and editing by prompt, and one video player used everywhere.
* A music studio with tracks, a piano roll, recording, effects, music from words, stem separation and remakes of songs you own; simple 3D models from words or a picture.
* An SVG studio (from words, tracing, a vector editor, motion, exports to SVG, PNG, PDF, ICO, favicon packs and Lottie) and a GIF studio.

### Voice, live mode and devices
* Hands free voice conversation with local speech recognition and natural local voices, and live captions with translation for any audio on the computer.
* Live mode draws on your screen to show where to click, "look at my screen" gives an opinion on what you see, and PC control uses the mouse and keyboard with confirmations and a stop key. A floating assistant stays on screen.
* Phone and PC control each other (touchpad, keyboard, files, continuity) over an end to end encrypted pairing, remote desktop between devices, and group chat with the assistant peer to peer.
* The Android app was redesigned, runs small models on the phone, talks offline, and opens Chirp, routines, markets and look at this screen.

### Chirp and Favo
* Chirp: a living social network of fictional AI characters, each marked as AI, with a feed, profiles, messages, groups, love stories, careers, photos, audio rooms, a daily newspaper, world events and time travel. Adult mode is off by default and asks for an 18+ confirmation; the two hard content blocks always apply.
* Favo: a simulated bank, brokerage, marketplace, job market and companies with fictional money (F$). It is a game, not real money and not investment advice.
* Pix both ways with the characters: keys and QR codes, charges they pay, haggle or ignore, copy and pay codes, receipts shared in chats, scheduled receipt scams to spot, disputes, and late bills that escalate to collectors, a bad credit list and eviction, with installments and negotiation.
* A whole society: millions of procedural people with names, jobs, pay, tribes and families, a People search, a For You that forms bubbles and an Algoritmo screen that explains it, a dark side with reports and moderators, police and courts with lawyers and hearings, the Kaway faith and its holy book, simulation truthers and conspiracy groups, and vices with consequences and recovery.
* In-world apps: Prive creator pages (adult content only with Adult mode on), a .hive web that exists only inside the app where your own site gets visitors, and the Rumo ride and Panela delivery apps where you can also work or open a kitchen.

### Routines, tray, markets and self improvement
* Routines in plain words, from 57 examples or a flow editor, with history, quiet hours and native notices. Closing the window keeps hivedesk in the tray with quick ask, new chat, routines and pause everything. Optional location for travel notices.
* Markets: quotes, exchange rates, crypto, interest rates and treasury bonds from free public sources, charts with SMA, EMA, RSI, MACD and Bollinger Bands explained in plain words, and alerts as routines. Every value shows its source and time.
* Self improvement, off by default and local only: practice on idle time, verified answers only, versions promoted by score and rolled back with one click.

### Dev mode
* Chat first: say what to build and a live canvas shows the page being assembled with the agents' cursors and a working preview. Any stack, a real terminal, open folders like an editor, plan and act modes, fast code writing (diff edits, speculative decoding, ghost text) and one click publishing.
* Bigger models on modest hardware (mixture of experts offload, quantized cache) and very large GGUF downloads from Hugging Face with pause and resume.

### Terms, privacy and project
* TERMS.md and PRIVACY.md, the same texts in the app (Settings, Terms of use and privacy) and a short acceptance step on first run, on desktop and Android.
* The update signing key was rotated (desktop/RELEASE.md). Installs from npm: `npm i -g hivedesk`.

## 1.1.0 (2026-12-04)

### Pairing without confirmation
* Lend your PC, Use a friend's PC, Invite a friend and Code together pair with the words alone: paste the six words or the link and you are connected. There are no check words to compare, no "They match" button and no Accept to wait for.
* The lender chooses what to lend (GPU, CPU, RAM, storage, each with its limit, and for how long) before making the words. Whoever uses them gets exactly that, at once, and shows up under Lending now with Revoke and Stop lending to everyone. The older Lend screen goes straight to the Lending now indicator with its Stop lending button.
* `hivedesk invite --lan` prints what the words grant (See the City plus `--caps`) and no longer asks anything in the terminal; `hivedesk join` no longer prints check words.
* Known peers still reconnect without words. The words still decide who gets in: 66 bits, one use, 10 minutes, and a failed handshake burns them. Sessions stay end to end encrypted. SECURITY.md explains what changed.
* Works with a friend on 1.0: each side still sends the frame an older app waits for.

### Website
* The Invite a friend demo starts with the permissions, then the words, the join and the welcome, with no check words. The copy in all 10 languages says the words are all it takes.

## 1.0.2 (2026-12-04)

### Website
* A new art direction: the City as a solarpunk arcology, painted like an old science fiction paperback cover, in a light (day) and a dark (night) theme with one switch in the header. It follows the system until you choose, and keeps your choice in browsers that force a dark mode. The design note is in docs/1.0/SITE-DESIGN.md.
* The eight site themes are replaced by that one light and dark switch; an old saved theme maps to the nearest one.
* No native form controls: the demo permissions, the model size and the pool slider are custom controls that work with the keyboard and screen readers, and the launch film has its own player.
* Icons come from glyphfox (scripts/site-icons.mjs rebuilds the sprite). Built with Monsoon, Voodoo.js and glyphfox, credited in the footer and the README.
* Every page fits from 320 to 1920 pixels wide with no sideways scroll, and a hyphenated word never splits across lines. Long labels fold the header into the menu.
* A new social image (og.png), and the JSON-LD describes the source code too.
* The playbook section says about 670 playbooks and lists all 18 categories, matching the library (it still said about 500).
* The lend page reads Code together links (#cw=) as well as Lend links, and says which screen to open. The lend page and the 404 page use the new look, show the right version and link to sections that exist.

### Fixes
* hivedesk doctor --p2p no longer prints a Node.js deprecation warning when a relay is given as an IP address (SNI is sent only for host names).
* A download whose part file turned into a folder ends in locked with a clear message on every system, and a part file that cannot be removed is reported instead of thrown.
* A server test awaited its rejected WebSocket assertion, so a failure can no longer slip past.
* README: the development section linked to a plan file that is not in the repository; it now points to docs/1.0/protocol/.

### Project
* CI uses the current majors of checkout, setup-node and the artifact actions (the old ones ran on the deprecated Node 20 runtime) and tests on Node 20, 22 and 24.

## 1.0.1 (2026-10-20)

* Downloading a model works in the desktop app again. The packages bring the npm of their bundled Node.js, so a PC without Node.js can install the local runtime; npm runs without a shell, so a user folder with spaces stays one path; a broken runtime folder is retried fresh; and a failed install says why.
* Downloads of models and voices recover from a crash (a finished part file is verified and kept), report a full disk, a locked file, 404, 403, 429 and server errors with their own message and the real host, share one file when the same model is asked twice, and honor a short Retry-After. Voice works in a user folder with accents, a missing or blocked speech program fails at once with a clear message, and a busy port picks another.
* The brief no longer blocks a job: "ok", "pode continuar", "sim" and the like in the chat approve it in 10 languages, the brief has buttons in the chat, the status says it waits for you, and a brief survives a restart. Questions like "where is my page?" are answered from the real job state, and a chat reply never claims work that did not start.
* Model text is rendered as safe markdown in the windows and chats, and stripped in bubbles and notifications.
* The Office view, the mini widget, the worker roles and the crew's chat lines are translated in 10 languages.
* On Windows, a maximized window keeps the taskbar visible, and a window saved off screen comes back. The loading screen shows a Retry button instead of spinning forever.
* The crew finishes more jobs on a local model: QA runs after a partly failed build so its fix rounds can repair it, a worker's history is trimmed to fit a 4096 token context, and a local model's plan gives each worker its own task so two workers never edit the same file at once.
* A phone that connects no longer shows a "null" line, and the computer name it sees falls back to the profile name and the system name.

## 1.0.0 (2026-10-18)

hivedesk becomes a peer to peer environment where AI agents, people and machines work together as one City. Your agents. Your machines. Your City.

### P2P and the City
* Every install has an Ed25519 identity. A friend joins with a six word invite, both screens show the same check words, and nothing is shared until you accept. Sessions are end to end encrypted, every grant is explicit, off by default, has an expiry and can be revoked at once, and every grant, refusal and revoke goes to a hash chained audit log.
* The City reads the real state: machines, agents, tasks, jobs and peers, with the Machines panel and the Activity stream. Demo data is labeled and never mixed with real data.

### Compute: GPU and CPU with friends
* Borrow a friend's GPU or CPU as remote inference jobs with a lease, limits, heartbeats, cancel and revoke. A whole crew job can think on a friend's machine; every write or run that comes from there waits for your approval.
* The scheduler picks local GPU, local CPU or a friend's machine and says why, with an honest speed estimate. A failed job offers Retry locally, Retry another peer, Use partial or Cancel.
* Pooled giant models (experimental, off by default): a model too big for one PC runs split across friends' GPUs and CPUs over the encrypted session, only when the granted memory really fits it.

### Models
* A catalog of 57 models with quantized variants, pinned by SHA-256, with the memory each one needs. hivedesk reads your GPU, RAM and disk, recommends one and asks before any download. Works on CPU only machines too.
* Automatic model rotation: the router picks an installed model for each role and task and keeps a few loaded within your memory budget.

### The crew
* Not only websites: mobile apps (installable PWA plus a Capacitor project), desktop apps, APIs, CLI tools, browser extensions, games and data scripts, with tested offline skeletons and specialists for mobile, desktop, backend, security, data and DevOps.
* When a request is unclear, Mel asks: at most four questions with two to five options, the recommended one first with its reason, Other, and Decide for me.
* Security mode audits a project read only: exposed secrets (masked), risky code and risky dependencies, with severity, file and line. Fixes run only after your approval.
* A library of 672 playbooks, picked per request, and an improved prompt at the end of every job.

### Remote desktop, phone and voice
* Remote desktop with a 10 digit address: copy, paste, connect. The person who is called decides what to allow (view, control, clipboard, files) and sees a red Stop button. All monitors, file send, and copy here, paste there. The key behind an address is pinned on first use. On macOS, view only for now.
* Phone remote: scan a QR code, check the six words, accept, and follow jobs, answer approvals, chat with the crew and see the screen from your phone.
* Voice mode: a hands free conversation with Mel, speech to text on your own PC, barge in, and every action read back before it runs.

### Workbench, installers and the rest
* A code workbench with editor groups, explorer, search, a real terminal (shareable with a friend), source control and GitHub.
* Installers for Windows (a small online setup and an offline one, per user, no admin), macOS (DMG) and Linux (AppImage, deb, rpm and an install script), with signed automatic updates and rollback.
* A local profile with a name and an avatar from a gallery, real stats and achievements. Only the name and avatar are shared with friends.
* A more serious 1.0 design, 10 languages everywhere, and a new site.

### Security
* A full review before release: local commands need the app's own origin, peer and phone approvals are strict, plans and chat from guests or peers never act as the owner, the .git folder is closed to the crew, node flags are allowlisted, the uninstaller removes only what it installed, and model downloads need a hash and a size cap.

## 0.2.1 (security) (2026-10-17)

A security update for Code together, Lend your PC, Hive City, `--demo` and extensions. Please update.

* Guest roles are checked by the engine itself, not only by the host's browser. Every guest command carries the guest's role; a missing role counts as a viewer. A viewer can read and chat; a collaborator can also post tasks and jobs, edit files under the host's approval and bring a building into the city. Hiring agents, changing an agent's tools, rooms, settings, models and providers stay with the host.
* A building in the city can use only a model its owner lends itself. The host's own models, cloud brains and other guests' models can no longer be tied to a guest's building.
* A guest's agents join with read and check tools only. Only the host can grant more tools, and an agent from an older version that still holds write tools comes back with the safe set.
* Work that does not come from the person at this PC always waits for the host's answer, even with approval mode off: writes and saves from a guest (new files included), and every write, run or package script of a task whose model turns ran on a friend's machine. The approval card says where the action comes from, `npm run` and `npm test` show the script they would run, turning approval mode off does not approve these, and a guest cannot answer them.
* Lend your PC: Cancel now stops the model on the lender. Each pairing is a lease with a maximum duration and number of turns (60 minutes and 200 turns by default) that expires on its own. Lent turns run only on the lender's local models: never on a model the lender itself borrowed, and never on the lender's cloud keys unless the lender allows it for that pairing. A model allowlist can be set per pairing (`lend.grant`). The older `brain.chat` entry goes through the same checks, and very deep or very large remote schemas are refused.
* `--demo` runs in a temporary folder with its own home, never in a real project: a non empty `--dir` is refused, `--demo-dir <folder>` picks a folder on purpose, and a folder that holds a real hivedesk log is always refused. A demo run in a folder no longer labels later real runs as Demo.
* Extensions: each extension runs in its own sandbox process, and the engine knows which extension is calling from the process it started, not from what the process says.

## 0.2.0 (2026-10-17)

Hive City: hivedesk becomes a small distributed system for AI agents on people's computers. The city is the new home view.

### Hive City, engine side (CITY-PROTOCOL.md)

* The city is the state of the system: buildings, rooms, agents, tasks, hops and GPU borrows are `city.*` events in the same append-only log, reduced by `src/city/state.js` (served at `/lib/city.js`) into `state.city` and `hello.state.city`.
* Persistent agents: every crew worker is an agent with a home room, a level and XP from finished work (work 10, review 4, test 3, plus 5 for a task done without a loop), stats, tools and a private memory (at most 40 entries of 300 characters, editable and pinnable). Agents are saved per machine in `~/.hivedesk/city/agents/`, so they keep their level and memory across projects; pinned entries, facts, preferences and decisions go into their prompts.
* Rooms with rules: Lobby, Design, Code, Review, Test, Ops and Library, each with its allowed tools (an agent's tools are cut to the room's while it works there), what it accepts, an optional approval gate and a host only flag (Ops). Extensions add rooms with `city.room.add`.
* The task bus: tasks are created by you (in a room or on an agent), by Mel (a Lobby task is planned into crew tasks; every planner task of a job appears on the board) or by the agents (a failed review or test sends work back). Idle agents bid by skill, level and machine load; claims, hops, verdicts, loops and approvals are events.
* The pipeline: Design writes a spec and criteria, Code runs a crew job with one task, Review reads the diff against the criteria (a model turn for city tasks; the checks of the changed files for planner tasks), Test runs the static checks (for planner tasks, the crew QA report). Failures loop back to the author with the issues, at most 3 times, then the task is blocked. You can approve or send back a task at any hop.
* Machines: your PC is a building with a stable id, its GPU, model and load. A Code together guest can bring their machine and agents (`city.machine.join`); a friend's agent thinks on its own machine's lent brain, and that brain serves only that friend's agents and accepted borrows.
* GPU borrowing: an agent asks another machine for a number of turns and minutes, the lender accepts (and may lower the limits) or refuses, every turn is counted, and either side can stop it. It rides the existing lend relay and the lender's guard; only prompts and answers travel.
* Ownership and safety: the owner of a machine, agent or task wins. Guest commands are signed by the host's browser (`roles.js`), limited to 40 per 10 seconds, and a guest's tasks run with approval mode on, without `run` and `delete_file`, and never in Ops. The full memory of an agent never goes into the log.
* Replication and persistence: late joiners get a snapshot plus the tail (`city.sync`); after a restart the same agents come back and unfinished tasks open again in their room.
* `--demo` plays a city scenario (a friend joins with six words, Dev borrows her GPU for three turns, a task goes Design, Code, Review, Test, done), every event labeled demo. `--no-city` turns the city off.
* The 0.1 APIs are unchanged; PROTOCOL.md gains `hello.city`, `state.city`, `Job.cityTaskId`, the `forbidden` error code and the `city.*` event and command families.

## 0.1.1 (2026-10-17)

* Node.js 20 or newer is required (Node 18 has reached end of life and lacks the global Web Crypto API that pairing uses). The doctor check, the launchers and the docs say so.
* The website shows the real Office mode and the desktop downloads for Windows, macOS and Linux.
* The README on npm matches the current requirements.

## 0.1.0 (2026-10-17)

First release.

### Start

* `npx hivedesk` asks a few questions in a terminal wizard (language, folder, brain, download, working mode, crew), each with a recommended default; later runs ask only "Use the same setup?". `--yes`, or no terminal, skips the questions. See FIRST-RUN.md.
* The model is chosen from the hardware (Qwen2.5-Coder 0.5B to 14B, Q4_K_M) and the reason is shown in one line. Free disk and free RAM are checked first; the runtime (node-llama-cpp) is installed into `~/.hivedesk` on first use; the download resumes and is checked against its SHA-256.
* Loading is GPU first: as many layers as fit next to the context, no memory map on the GPU (0.45 GB resident for the 3B instead of 2.4 GB), a refusal to load when free RAM is short, and the 1.5B on the CPU when the GPU cannot take the model.
* Other local runtimes and cloud providers with your own key work behind the same brain interface. Keys stay in `~/.hivedesk/keys.json`; the browser only sees "configured". A brain can be chosen per worker; tokens are counted per brain.
* hivedesk opens as a native desktop window (from `desktop/`), as an app style browser window, or in the browser; the desktop is installable as an app and shows a "start hivedesk" page when the server is not running.
* `--demo` runs a scripted job with no model; every event is labeled as a demo. `--doctor` checks Node, the GPU, RAM, disk and the models present.

### The crew

* Mel, Dev, Designer, QA and Writer, plus workers you hire with a role, a color and a list of tools.
* The prompt refiner: Mel turns the request into a brief (goal, files and features, constraints, acceptance criteria, open questions with defaults). Vague requests get up to 3 multiple choice questions. The job waits until you use the brief, edit it or keep your own words.
* The loop: brief, plan, task graph, workers taking turns on one model through a fair scheduler, tools, QA against the acceptance criteria with findings by severity, at most 3 fix rounds, done.
* Quality for small local models: one task per worker, read before edit, small search and replace patches, checks after every change, "done" checked against the checks, a short scratchpad of decisions, loops stopped by Mel.
* Every model call is assembled from tagged sections (role, objective, context, tools, rules, process, output) within a token budget per model family; the Prompts window shows the exact prompt, the answer and the budget of each turn.
* At the end, a report (what was built, files, checks, what is missing) and an improved prompt with 2 or 3 next prompts, copyable and savable as a playbook.
* Every tool call is a JSON action checked by a schema; the local model is grammar constrained.
* Workspace tools: list, read, write, edit, delete, run (allow list, timeout, output cap, Node permission flags when available), static checks and preview.
* Approval mode (on by default) for commands, deletes and changes to files that existed before the job. Task retry, reassign and cancel, and pausing a worker.

### Memory and history

* Local memory: project facts, decisions, preferences and session summaries, small and capped, in `.hivedesk/memory.json` and `~/.hivedesk/memory.json`, with search, pin, edit, delete, "forget this" and an off switch.
* One session file per job in `.hivedesk/sessions/`; any session can be reopened and continued.
* Playbooks: a job that ends well is saved and reused for similar requests.
* Replay: `events.jsonl` is the source of truth; any moment can be rebuilt.

### Other

* Lend your PC: a paired friend's model can take turns for your crew (see the README).
* The protocol for the UI and plug-ins is in PROTOCOL.md.
