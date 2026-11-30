# Parayu · പറയൂ

**A Malayalam voice-first credit ledger (ബാക്കി പുസ്തകം) and stock assistant for kirana shops in Kerala.**

The shopkeeper speaks one sentence, like *“രമേഷിന് രണ്ട് കിലോ അരി, ഒരു കുപ്പി വെളിച്ചെണ്ണ, ബാക്കി എഴുതിക്കോ”*. Parayu reads it back in Malayalam with the total, and saves it only after the owner says **“ശരി”**. The owner never types and never has to look at the screen.

---

## Run it (one command)

```bash
git clone <this-repo-url> parayu
cd parayu
docker compose up --build
```

Open **http://localhost:3000**. The main screen loads with demo data. No API key and no `.env` file are needed.

> Voice input needs a secure page. `http://localhost` counts as secure in Chrome. On a phone, open the app through HTTPS (a deployed link or a tunnel).

Without Docker, you need Node 18 or later. There are no npm packages to install:

```bash
node server.js          # http://localhost:3000
npm test                # 8 conversation tests, no dependencies
```

## Environment variables

All are **optional**. The app starts and every core flow works without them.

| Variable | Default | What it does |
|---|---|---|
| `GROQ_API_KEY` | *(empty)* | Turns on two upgrades: (1) an LLM that rewrites sentences the rule parser didn't understand, and (2) Groq Whisper speech-to-text. When it's empty, the header shows **“AI: key not set”** and the built-in parser is used. |
| `GROQ_LLM_MODEL` | `llama-3.3-70b-versatile` | Groq chat model used for understanding |
| `GROQ_STT_MODEL` | `whisper-large-v3` | Groq speech-to-text model |
| `PORT` | `3000` | HTTP port |

To enable the upgrades, run `cp .env.example .env`, put your key in `.env`, then run `docker compose up --build`. The key stays on the server and never reaches the browser.

## Try it without a microphone

Tap **ഡെമോ** (bottom right). Each button sends a sentence through the same pipeline the voice uses. Run them top to bottom:

| # | Flow | Sentence |
|---|---|---|
| 1 | Credit sale | രമേഷിന് രണ്ട് കിലോ അരി, ഒരു കുപ്പി വെളിച്ചെണ്ണ, ബാക്കി എഴുതിക്കോ → *“ഏത് രമേഷ്?”* |
| 1b | Pick customer | രമേഷ് നായർ → read-back with total |
| 3 | Correct | അല്ല, മൂന്ന് കിലോ → changes only that quantity, reads back again |
| 2 | Confirm | ശരി → saved, stock deducted, new balance spoken |
| 4 | Payment | സുമ ഇരുനൂറ് രൂപ തന്നു → confirm → remaining balance |
| 5 | Dues | ഈ ആഴ്ച ആര് പൈസ തന്നിട്ടില്ല? → top 3 spoken, full list shown |
| 6 | Balance | ജോസഫിന് എത്ര ബാക്കിയുണ്ട്? |
| 7 | Stock | അരി എത്ര ബാക്കിയുണ്ട്? · എന്തൊക്കെയാണ് തീരാറായത്? |
| 8 | Reminder | ജോസഫിന് റിമൈൻഡർ അയക്ക് → draft shown → അയക്ക് → opens WhatsApp. It never sends on its own. |
| – | Undo | ഒഴിവാക്ക് |
| – | Manglish | abdulinu randu packet paal baaki |
| – | Ambiguous item | സുമയ്ക്ക് ഒരു കിലോ ഉള്ളി → *“ചെറിയ ഉള്ളിയോ സവാളയോ?”* |
| – | New customer | സുരേഷിന് ഒരു സോപ്പ് → *“പുതിയ ആളാണോ?”* |
| – | Big amount | Ramesh Kumar 6000 rupees paid → needs a spoken “അതെ”; tapping won't do |

You can also type any sentence in the box.

## How it works

```
mic ──► speech-to-text ──► rule-based parser ──► conversation engine ──► screen + Malayalam voice
        (browser ml-IN,      (Malayalam, English,    (clarify → confirm      (speechSynthesis ml-IN,
         or Groq Whisper)     Manglish; no AI)        → save; undo)           large-text fallback)
                                   │ not understood?
                                   └──► /api/understand (Groq LLM, optional) ──► canonical command ──► same parser
```

* **`public/js/parser.js`** normalises digits and number words in three scripts (രണ്ട് / two / randu / 2, ഇരുനൂറ്റി അമ്പത് = 250), units (കിലോ, kg, ഗ്രാം, കുപ്പി, പാക്കറ്റ്, ലിറ്റർ) and old-style chillu encodings. It strips Malayalam case endings (രമേഷിന് → രമേഷ്) and fuzzy-matches names and items with edit distance plus a phonetic key. It pairs each quantity with its item whether the quantity comes before or after it, and detects the intent.
* **`public/js/engine.js`** is a state machine: `idle → clarifying → confirming → saved`. It asks one short question at a time (which Ramesh, new customer, shallot or onion, quantity, price, amount). **Nothing is written to the ledger until the owner confirms.** Amounts above ₹5,000 need a spoken “അതെ”. A balance is computed from the ledger, never stored.
* **`public/js/app.js`** handles voice in and out, the confirmation card, tabs, tap entry, the demo panel, and the offline, microphone-denied and no-Malayalam-voice states.
* **`server.js`** is a zero-dependency Node HTTP server. It serves the app and the two optional Groq endpoints, with a per-IP rate limit.
* Data lives in the browser (`localStorage`), seeded with 5 customers (including two Rameshes) and 8 items.

## When things go wrong

| Situation | What Parayu does |
|---|---|
| Noise, empty or low-confidence transcript (< 0.6) | Says “ശരിയായി കേട്ടില്ല, ഒന്നുകൂടി പറയാമോ?”. After 2 failures it opens tap entry. |
| Sentence not understood | Tries the Groq LLM if a key is set, otherwise asks again |
| Two customers with the same name | “ഏത് രമേഷ്? രമേഷ് നായരോ രമേഷ് കുമാറോ?” (spoken or tapped answer) |
| Unknown name | “പുതിയ ആളാണോ? സുരേഷ് എന്ന പേരിൽ ചേർക്കട്ടെ?” |
| Bare “ഉള്ളി” | Asks shallot (ചെറിയ ഉള്ളി) or onion (സവാള) |
| Microphone blocked | Malayalam message plus tap entry |
| No Malayalam voice on the phone | Shows the reply as large text |
| Offline | Voice pauses; tabs, tap entry and saved data keep working (app shell cached by a service worker) |
| Wrong entry saved | “ഒഴിവാക്ക്” undoes the last entry and restores stock |

## Project layout

```
server.js               HTTP server + optional Groq endpoints
public/index.html       single-screen app
public/styles.css       mobile-first styles (360px and up)
public/js/parser.js     rule-based Malayalam/English/Manglish parser
public/js/engine.js     conversation state machine + ledger
public/js/app.js        voice, UI, fallbacks
public/sw.js            offline app shell
test/engine.test.js     end-to-end conversation tests (node --test)
Dockerfile, docker-compose.yml, .env.example
```

## Known limits

* Browser speech recognition for `ml-IN` needs internet, and its accuracy varies by phone and accent.
* Data stays on one device. Sync and backup are planned for the full version.
* WhatsApp reminders open a pre-filled chat. The owner presses Send.
