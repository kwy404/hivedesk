# hivedesk privacy policy

Version 2026-12-12

hivedesk keeps your data on your own devices. There is no account, no advertising, no tracking and no usage statistics. This page says exactly what goes over the internet, when, and how to delete everything. The app shows the same text under Settings, Terms of use and privacy.

## What stays on your device

Chats, files, documents, notes, memories (what the assistant learned about you), voice recordings, screenshots, models and settings are stored in the hivedesk folder:

- on a computer: `.hivedesk` in your user folder (or the folder set in the `HIVEDESK_HOME` environment variable);
- on Android: the app's private storage.

The authors run no server for the app and receive none of this.

## What goes over the internet, and when

### Downloads you ask for

Models, runtimes and tools are downloaded only when you ask for them or agree to a suggestion, from their public sources (such as Hugging Face, GitHub and the npm registry). Every file is checked against its SHA-256 hash before use. Those servers see your internet address and what you download, as with any download.

### Update check

The desktop app and the Android app ask GitHub (`api.github.com`) for the list of hivedesk releases, to tell you when a new version exists. This is a normal web request; nothing about you is added to it. Updates are downloaded from GitHub only when you agree, and checked with SHA-256.

### Web search and reading pages

When web search is on, your search words go to DuckDuckGo, or to the SearXNG server you chose in Settings. Pages the assistant reads are fetched from their own websites. Those services see the words and your internet address.

### Live information

When a question needs current facts, the app asks free public services that need no account:

| What | Service | What is sent |
| --- | --- | --- |
| Weather, sunrise and sunset | Open-Meteo (`api.open-meteo.com`, `geocoding-api.open-meteo.com`) | a city name or coordinates rounded to 2 decimals (about 1 km) |
| Air quality | Open-Meteo (`air-quality-api.open-meteo.com`) | coordinates rounded to 2 decimals |
| Exchange rates | Frankfurter (`api.frankfurter.app`, European Central Bank rates) | the two currency codes |
| Crypto prices | CoinGecko (`api.coingecko.com`) | the coin names |
| Public holidays | Nager.Date (`date.nager.at`) | a country code |
| Earthquakes | USGS (`earthquake.usgs.gov`) | nothing but the request for the public feed |
| News headlines | Google News RSS (`news.google.com`) | the topic words and a language |
| Approximate city | GeoJS (`get.geojs.io`) | nothing but the request; the service sees your internet address |

Results are kept for a short time on your device so the same question does not ask again. You can turn live information off in Settings, Live info and location. Without internet the app says it could not check and does not make the numbers up. The local date, time and time zone come from your device and never need the internet.

### Markets

The Markets screen, market cards in the chat, price alerts in routines and the live prices in the Favo simulation ask these free public services, which need no account or key:

| What | Service | What is sent |
| --- | --- | --- |
| Stocks, funds, indexes, currencies and charts | Yahoo Finance (`query1.finance.yahoo.com`) | the ticker symbol and the chart range |
| Brazilian stock quotes when Yahoo has none | brapi (`brapi.dev`) | the ticker symbol |
| Crypto prices, market cap and history | CoinGecko (`api.coingecko.com`) | the coin names |
| Reference exchange rates | Frankfurter (`api.frankfurter.app`, European Central Bank rates) | the currency codes |
| Official dollar (PTAX), Selic, CDI and IPCA | Banco Central do Brasil (`olinda.bcb.gov.br`, `api.bcb.gov.br`, `www.bcb.gov.br`) and IBGE (`apisidra.ibge.gov.br`) | the currency or the series asked for |
| Tesouro Direto prices and rates | Tesouro Transparente (`www.tesourotransparente.gov.br`) | nothing but the request for the public file |

Your watchlist, alerts and portfolio stay on your device; only the symbols being looked up are sent. Answers are cached on your device and requests are spaced out. Offline, the last values are shown with a note.

### Location

Location is off until you turn it on in Settings, Live info and location:

- **Automatic:** with your permission, the app reads your position from the system. The exact position stays on your device; lookups use coordinates rounded to about 1 km. Without permission, an approximate city comes from your internet address (GeoJS).
- **A city you type:** only the city name is used.
- **Off:** no location is used; the app asks which city when a question needs one.

When location is automatic on a computer, the position comes from the system's own location service (Windows location, GeoClue on Linux, CoreLocationCLI on macOS when installed); those services may use the network under the system's own privacy rules. When the position moves to a new city or country, the app looks up the place name with OpenStreetMap Nominatim (`nominatim.openstreetmap.org`) and the time zone with Open-Meteo, sending coordinates rounded to about 1 km, and shows a travel notice.

On Android, routines that react to arriving at or leaving a place read the phone's location only while such a routine exists and the app is open; the place and the position stay on the phone and your paired computer.

You can forget a stored position at any time with the Forget position button.

### Routines

Routines run on your device. A routine reads the network only for the sources you put in it: a web page or feed address you typed (fetched from that site), prices and rates (the Markets services above), weather (Open-Meteo) or an MCP connector you added. Notices go to this computer and to your paired phone, end to end encrypted. Routines, their history and their outputs stay in the hivedesk folder.

### Chirp and Favo

The Chirp world, its characters, posts, messages, groups, pictures, your profile and everything in the Favo simulation are made by the models on your device and stored in the hivedesk folder. Nothing is posted anywhere outside the app: Chirp is not connected to any real social network. When live information is on, some characters comment on real headlines from Google News (see Live information); only the language is sent. The Adult mode setting, your 18+ confirmation and the PIN (stored only as a salted hash) stay on your device. On a paired phone, Chirp is shown through the encrypted link to your computer, only when you allowed it.

### Self improvement

Self improvement is off by default. When you turn it on, its practice tasks, verified answers, scores, prompt versions, adapters and repair proposals are made and stored only on your computer, in the hivedesk folder. Nothing it learns is sent anywhere, and you can roll back any version with one click.

### Your phone, friends and groups

Pairing a phone, group chats, lending computing power to friends and remote screens connect your devices directly with WebRTC and end-to-end encryption. To find each other, devices use public meeting servers: MQTT brokers (`broker.emqx.io`, `broker-cn.emqx.io`, `broker.hivemq.com`, `test.mosquitto.org`) and STUN servers (Cloudflare and Google). These carry only encrypted data they cannot read, plus the internet addresses needed to connect.

### Add-ons you install

MCP servers, browser extensions and online AI providers that you add yourself can send data to their own services, under their own privacy policies. What they do with data is up to their makers.

## What is never sent

Your chats, files, voice, screen, memories and settings are not sent to the authors or to any analytics service. The app has no telemetry.

## How to delete your data

- **What the assistant learned about you:** Settings, What I learned about you, Erase everything.
- **One chat or file:** delete it in the app.
- **Self improvement:** turn it off in Self improvement, then delete the `evolve` folder inside the hivedesk folder.
- **Everything on a computer:** close the app and delete the `.hivedesk` folder in your user folder (or your `HIVEDESK_HOME` folder). Uninstalling the app does not delete this folder by itself.
- **Everything on Android:** Android Settings, Apps, hivedesk, Storage, Clear storage, or uninstall the app.

Data you sent to a website, search engine or add-on is held by that service; ask them to delete it.

## Children

The app has no account and collects nothing, but it is not designed for young children without an adult. Chirp's Adult mode is for adults only: it is off by default and asks for an 18+ confirmation before it turns on.

## Questions and changes

Questions about privacy can be asked in the project on GitHub: https://github.com/kwy404/hivedesk. If this policy changes, the new version gets a new date and the app asks you to accept it again.
