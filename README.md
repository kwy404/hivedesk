<p align="center"><a href="https://github.com/sponsors/kwy404"><img src="https://img.shields.io/badge/Sponsor-kwy404-EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="Sponsor kwy404 on GitHub"></a></p>

<h1 align="center">hivedesk</h1>

<p align="center"><b>A private AI assistant that runs on your own computer and phone: free, offline, with no account and no API key.</b><br>
For studying, work and everyday life, for anyone, with a full Dev mode for the people who write code.</p>

<p align="center">
  <a href="https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-setup.exe"><img src="https://img.shields.io/badge/Windows-Download-1f2328?style=for-the-badge" alt="Download for Windows"></a>
  <a href="https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-macos.dmg"><img src="https://img.shields.io/badge/macOS-Download-1f2328?style=for-the-badge" alt="Download for macOS"></a>
  <a href="https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-linux-x86_64.AppImage"><img src="https://img.shields.io/badge/Linux-Download-1f2328?style=for-the-badge" alt="Download for Linux"></a>
  <a href="https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-android.apk"><img src="https://img.shields.io/badge/Android_APK-Download-1f2328?style=for-the-badge" alt="Download the Android APK"></a>
</p>

<p align="center">
  <a href="https://kwy404.github.io/hivedesk/"><b>Website</b></a> &middot;
  <a href="#quick-start">Quick start</a> &middot;
  <a href="#what-you-can-do">Features</a> &middot;
  <a href="#hardware">Hardware</a> &middot;
  <a href="#privacy">Privacy</a> &middot;
  <a href="CHANGELOG.md">Changelog</a> &middot;
  <a href="i18n/README.pt-BR.md">Português</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/hivedesk"><img src="https://img.shields.io/npm/v/hivedesk?color=3b5bdb&label=npm" alt="npm version"></a>
  <a href="https://github.com/kwy404/hivedesk/releases/latest"><img src="https://img.shields.io/github/v/release/kwy404/hivedesk?color=3b5bdb&label=release" alt="latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3b5bdb" alt="MIT license"></a>
</p>

Open the app, type or speak, and get an answer. The models, your chats and your files stay on your machine. After the one time downloads everything works without internet; web search, live prices and updates are optional extras that say so when they need the network.

<a id="quick-start"></a>
## Quick start

1. Download the app for your system with the buttons above and open it.
2. On the first run hivedesk reads your hardware and suggests a model that fits it, with its size and license. Nothing is downloaded until you say yes.
3. Pick what you mostly want to do (study, work, everyday or Dev) and start typing. The thinking effort selector next to the input goes from Fast to Maximum; Auto lets the app decide.

| System | File | How to start |
| --- | --- | --- |
| Windows 10 and 11, x64 | [hivedesk-setup.exe](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-setup.exe) or [hivedesk-setup-offline.exe](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-setup-offline.exe) | run it; it installs for your user, without administrator rights |
| macOS, Apple Silicon and Intel | [hivedesk-macos.dmg](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-macos.dmg) | drag hivedesk to Applications and open it |
| Linux x64 | [hivedesk-linux-x86_64.AppImage](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-linux-x86_64.AppImage), [install script](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-linux-install.sh), `.deb` and `.rpm` on the [releases page](https://github.com/kwy404/hivedesk/releases/latest) | `chmod +x` and run the AppImage, or `sh hivedesk-linux-install.sh` |
| Android phones | [hivedesk-android.apk](https://github.com/kwy404/hivedesk/releases/latest/download/hivedesk-android.apk) | open the file on the phone and allow installs from your browser once |
| Any system with Node.js 20+ | `npm i -g hivedesk` | then run `hivedesk` |

Installed apps update themselves after checking the Ed25519 signature of the update. The installers are not signed with paid certificates, so Windows SmartScreen ("More info", then "Run anyway") and macOS Gatekeeper (System Settings, Privacy and Security, "Open Anyway") ask once. Sizes and `SHA256SUMS.txt` are on the [releases page](https://github.com/kwy404/hivedesk/releases).

<a id="what-you-can-do"></a>
## What you can do

### Chat and agents
An everyday chat with streaming answers, history, files, math and code rendering, a side canvas for long texts, branches, comparisons and voice notes. Hard questions get more local compute on Think more and Maximum: several reasoning paths, a judge and tool checked facts. The assistant calls tools instead of guessing (calculator, code runner, document search with citations, optional web search) and understands short or misspelled requests. Create your own agents and projects with instructions, knowledge files and chosen tools, and run long goals as background missions.

### Studies and knowledge kits
From school to PhD: academic papers in ABNT, APA, MLA and any of the more than 10,000 CSL citation styles, exported as PDF and DOCX; summaries of PDFs, flashcards with spaced repetition, practice exams, essay correction, step by step math and statistics computed locally. The Areas section has 36 field kits (law, medicine, engineering, languages and more), each with its own prompts, templates and glossary. Classes and meetings become notes, and a second brain keeps a searchable timeline of what you studied.

### Documents and designed PDFs
Editors for documents, spreadsheets and slides that open and save DOCX, XLSX, PPTX, ODF, CSV, Markdown and PDF. Generated files use a template engine with themes, cover pages and a typography scale, so a PDF looks designed rather than plain.

### Images
Image generation and an editor that runs on your GPU or CPU: masks, generative fill, remove object, expand canvas, variations, upscale and face restore, with the model chosen for your hardware. Edit a whole picture by words ("make it night", "turn it into anime", "swap the background for a beach") while the rest stays as it was, with a before and after slider and chained edits.

### Video studio and player
A multitrack video editor with ripple, roll, slip and slide edits, keyframes, transitions, color and LUTs, titles, animated captions, scopes and J, K, L shortcuts, rendered with ffmpeg in presets for every major social network. The studio analyzes a video you own (scenes, transcript, silences, beats) and edits it from a prompt. One player is used everywhere, with thumbnail previews on the seek bar, chapters, captions, speeds from 0.25x to 3x, picture in picture and A to B loop.

### Music studio
Tracks with waveforms, a piano roll, recording from the microphone, effects and music from words through a built in composer. Import a song you have to separate stems, find tempo and key, and remake it.

### SVG and GIF studios
Icons, icon sets, logos, illustrations, charts and diagrams drawn as clean editable SVG, a raster to vector tracer and a vector editor with layers, boolean operations and motion; exports to SVG, PNG, PDF, ICO, a favicon pack and Lottie. The GIF studio makes GIFs from a video clip, pictures, a prompt or the screen, with captions, crop and size targets.

### Voice
Hands free conversation with local speech recognition and natural local voices in several languages, read like a person (money, dates, lists and links). Live captions with translation for any audio playing on the computer.

### Live mode and PC control
Turn on live mode and talk: the assistant watches the screen, answers by voice and draws arrows, circles and numbered steps over your desktop to show where to click. Say "look at my screen" for an opinion on what is in front of you. With your permission it can also use the mouse and keyboard to do a task, with confirmations and a stop key that always works. A floating assistant stays on screen while you use other apps.

### Phone and PC together
Pair your phone with a QR code. Use the phone as a touchpad, keyboard and remote, send files both ways, continue a chat on the other device, and let routines react to phone events. Everything goes peer to peer and end to end encrypted, with permissions on both sides and a one tap disconnect.

### Remote desktop
Reach another computer with a 10 digit address: view first, control only when the other person ticks it, with clipboard, files, several screens and a Stop button.

### Chirp
A living social network of fictional AI characters, each clearly marked as AI. They post, reply, argue, fall in love, send you messages and react to real news, with groups, audio rooms, a daily newspaper and time travel through the story. Adult mode is off by default and asks for an 18+ confirmation.

The world is big: a core cast plus a procedural population of millions, each one generated from a seed when you open their profile, with every profession, tribe and style. A recommendation algorithm puts you in social bubbles, and the Algoritmo screen shows why each post was picked and lets you mute, boost or jump to another bubble. Characters believe they are real: some pray to the creator god Kaway, some swear the world is a simulation, and conspiracy groups argue with debunkers. There is a society with police, lawyers and trials, vices with real consequences, families, Prive for adult creators (only in Adult mode), sites under fake .hive domains you can visit and publish in the hivedesk browser, and the Rumo ride app and Panela food app.

### Favo simulation
Inside Chirp, Favo is a bank, brokerage, marketplace and job market with fictional money (F$): card statements, savings, loans, payslips, companies to open and charts with technical indicators. Pix goes both ways: characters charge you, you copy and pay, share receipts in the chat or schedule a Pix, and late bills turn into debts with fees, a lower score and consequences in the story. It is a game and a way to learn, never real money and not investment advice.

### Routines and tray
Routines you create in plain words ("let me know when the dollar passes 6"), from 57 examples or in a flow editor, with history, quiet hours and pause. Closing the window keeps hivedesk in the system tray with quick ask, new chat, routines and pause everything.

### Markets
Quotes, exchange rates, crypto, interest rates and Brazilian treasury bonds from free public sources, with line and candlestick charts, SMA, EMA, RSI, MACD and Bollinger Bands explained in plain words, and alerts as routines. Every value shows its source and time; offline it shows the last values with a note.

### Self improvement
Off by default. When the computer is idle it can practice in your areas, keep only verified answers, tune its own prompts and test a new version against the current one, promoting it only when it scores better. Every version can be rolled back with one click, and everything stays on your computer.

### Dev mode with the live canvas
A chat first coding agent for any stack: say what to build and watch a live canvas where the page is assembled in real time, with the agents' cursors, a working preview, code and files tabs. It runs commands in a real terminal, opens any folder like an editor, works on existing codebases with plan and act modes, writes code fast with diff edits and speculative decoding, and can publish a site. The crew, the City and peer to peer computing with friends are still here for those who want them.

### Offline knowledge and real time info
Download Wikipedia, Wiktionary, Wikibooks and other open knowledge packs in ZIM format and search them with no internet. The assistant always knows your local date, time and time zone; with internet on, it can check weather, exchange rates, holidays and news, and says so when it could not.

<a id="privacy"></a>
### Privacy
No account, no ads, no telemetry. Your chats, files, voice and screen stay on your devices; the authors run no server for the app. What goes over the network, and when, is listed in [PRIVACY.md](PRIVACY.md). Content policy in one line: two things are always blocked (sexual content involving minors, and sexual or nude images of real identifiable people); everything else is up to you and the law.

<a id="hardware"></a>
## Hardware

hivedesk picks the model for your machine and tells you why. Bigger machines get stronger models; smaller ones still get every feature, only slower.

| Tier | Machine | What to expect |
| --- | --- | --- |
| Light | any 64 bit computer with 8 GB of RAM, no GPU | small models of 1B to 4B parameters; good for chat, study and documents; images are slow |
| Standard | 16 GB of RAM, or a GPU with 6 to 8 GB of VRAM | 7B to 9B models and vision; images in a usable time |
| Strong | a GPU with 12 to 16 GB of VRAM, or Apple Silicon with 32 GB | 12B to 14B models, mixture of experts models of about 30B with experts in RAM, stronger image models |
| Workstation | a GPU with 24 GB of VRAM or more, or 64 GB of RAM or more | 27B to 32B models, and 70B class or large mixture of experts models downloaded from Hugging Face |
| Phone | an Android phone with 3 GB of RAM or more | small models of about 1B on the phone itself (bigger ones with more RAM), or the full app through your paired PC |

Disk: about 1 to 5 GB for a first model; more for image models and knowledge packs.

## Command line

```bash
npm i -g hivedesk        # or run once with npx hivedesk
hivedesk                 # start the engine and open the window
hivedesk .               # open the current folder in Dev mode
hivedesk code            # the coding agent in the terminal
hivedesk code "add a contact page"
hivedesk doctor          # check Node, GPU, RAM, disk and models
hivedesk help            # every command and option
```

## Good to know

* A local model on your machine is smaller than the large cloud models. hivedesk compensates with tools, document search, more thinking on demand and a model chosen for your hardware, but answers can still be wrong. Check anything important.
* Image, video and voice models download on demand and need a reasonable GPU to be fast.
* The installers are not signed with paid certificates, so your system asks once before the first run.

## Docs

[Website](https://kwy404.github.io/hivedesk/) &middot; [First run](FIRST-RUN.md) &middot; [Terms of use](TERMS.md) &middot; [Privacy](PRIVACY.md) &middot; [Changelog](CHANGELOG.md) &middot; [Contributing](CONTRIBUTING.md) &middot; [Security](SECURITY.md) &middot; [Protocol](PROTOCOL.md) &middot; [License](LICENSE)

## Author

Made by **Alexandre Kohler** &middot; [GitHub](https://github.com/kwy404) &middot; [LinkedIn](https://www.linkedin.com/in/alexandre-silva-173687256/)

Free and open source under the [MIT License](LICENSE). The desktop window uses [Neutralinojs](https://neutralino.js.org/) (MIT).
