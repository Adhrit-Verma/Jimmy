# Under the hood

How Jimmy works, what it keeps, what was measured, and how to run it from source. Using it is in the
[guide](GUIDE.md).

[How it works](#how-it-works) · [Numbers](#by-the-numbers) · [Privacy](#privacy-by-construction) · [Engineering notes](#engineering-notes) · [Run from source](#run-it-from-source) · [Status](#status-and-roadmap)

## How it works

```mermaid
flowchart LR
  subgraph laptop["Your laptop: capture never leaves it"]
    direction LR
    scr["Screen<br/>DXGI frames + UI Automation text"] --> gate0{"Exclusions<br/>+ face blur"}
    mic["Microphone<br/>Whisper large-v3-turbo"] --> gate0
    cam["Webcam<br/>one short look when you're away"] --> curtain["Privacy curtain"]
    gate0 --> db[("SQLite + FTS5, encrypted<br/>bge-m3 vectors<br/>blurred thumbnails")]
    db --> cards["Trigger gate<br/>rules, then the offline brain"]
    db --> own["Jimmy's own cards<br/>resume · remind · deadline · recap"]
    db --> ask["Voice Q&A<br/>router: chat / screen / recall / stats / ask back"]
    cards --> ui["Overlay<br/>Electron + React"]
    own --> ui
    ask --> ui
    curtain --> ui
    db --> mcp["MCP recall<br/>read-only, for other assistants"]
  end
  ask -. "only the evidence it shows you" .-> llm[("Cloud model of your choice<br/>Gemini, NVIDIA or OpenAI")]
```

### The life of a question

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant W as Whisper (local)
  participant R as Router
  participant S as Hybrid search (local)
  participant O as Overlay
  participant M as Cloud model
  participant V as Voice (Windows or ElevenLabs)
  You->>W: "Jimmy, what was that fellowship form on Tuesday?"
  W->>R: transcript (stored as a command, never as captured speech)
  R->>O: "Thinking…" right away
  R->>S: Tuesday + the meaning of "fellowship form"
  S-->>O: evidence: blurred screenshots + excerpts (~0.5 s)
  R->>M: the question + that same evidence, in a context block
  M-->>O: the answer streams in (~1 s to first word)
  O->>V: speech starts at the first finished sentence
  Note over You,V: The mic comes back 0.25 s after Jimmy stops talking
```

- **The screen becomes text immediately.** A 6 GB GPU can't fit a vision model alongside Whisper,
  so Jimmy reads exact strings through **UI Automation**, and wakes Chromium's accessibility tree so
  browsers and Electron apps are readable.
- **Capture is gated.** A 160×90 change detector skips about half of all 2-second ticks, yet catches a
  one-message chat scroll. Text seen in 3 or more capture windows (sidebars, your own name, buttons)
  counts as furniture, not content.
- **Search is hybrid.** Keyword matches (FTS5) and meaning matches (bge-m3, local) are fused with
  reciprocal-rank fusion, so *"consulting application"* finds a page titled "McKinsey Forward".
- **Cards are decided in two tiers.** Local rules decide whether to look at all. The offline
  brain (**Ternary Bonsai 2 4B**, or qwen2.5:3b until you get it) answers one typed yes/no question, a RECALL "yes" gets a second opinion from
  the cloud, and then **code writes the line** from words in the evidence and real timestamps. A
  card can't contain anything invented.
- **Commands and usage questions are answered first, without a model.** Pause, focus, reminders,
  "how long was I on…": the router handles these in code, instantly.
- **There's one LLM client in the repo** (`jimmy/llm.py`). Captured text reaches it only inside a
  `<context>` block, below a rule to ignore any instructions found there, because a web page saying
  *"ignore previous instructions"* is exactly the kind of thing that gets captured.

### The life of a task

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant A as Agent
  participant P as Policy (code)
  participant M as Cloud model
  participant U as UI Automation
  You->>A: "Jimmy, search YouTube for CarryMinati"
  A->>M: your request + the window's numbered controls + 22 core tools
  M-->>A: plan: type "CarryMinati" into [2] Search, press Enter in [2]
  A->>P: each action: right control? your words? risky?
  P-->>A: allow
  A->>You: shows the plan and a moment to say "stop" (asks first if anything is risky)
  A->>U: type, then Enter, with Jimmy's cursor showing where
  U-->>A: ✓ the box holds the text · ✓ the page changed
  A->>M: what ran + the screen now
  M-->>A: done: "Searched YouTube for CarryMinati."
```

- **Plain instructions need no model.** When your words name the controls ("turn on dark mode, set the
  language to German"), code does it: a four-part form took 22–29 s before and 2.1 s now. The model
  takes over at the first part code can't place.
- **One loop, native tool calls.** Each step sees Jimmy's live state, your wiki's index, your
  lists, the open apps and the window in front as numbered controls. Stable parts come first, so
  the provider can cache them between steps.
- **Fewer tools per step.** 22 core tools of 66, plus the features your words point at; the model can
  ask for more with `more_tools`.
- **Every action is checked in code** and the model is told ✓ or ✗, instead of assuming it worked.
  "Done" is compared with what really ran.
- **A plan's steps run back to back:** a two-step search takes two model calls,
  not four. A renamed button, a failed check or anything risky hands control back.
- **The policy layer decides, not the prompt.** Refused: password boxes, text you didn't say,
  stale or rejected controls, closing an app that isn't open. Stopped: CAPTCHAs. Asked again: anything
  that can't be undone, a site you didn't name, a button whose name reads like an instruction.
- **Every request is in the decision log** (`python -m jimmy trace`), with tokens, cache hits and checks.

### Light on the PC

- **Efficiency mode** (Windows EcoQoS) for indexing, compaction, the wiki and the deadline scan; the
  voice path never uses it.
- **Load aware:** on battery or with the CPU above 85 % for 30 s, background work waits and the
  webcam looks half as often. Capture and voice carry on.
- **Idle means idle:** with no key or mouse for a minute and a still screen, capture checks every
  6 s instead of 2, and an unchanged desktop costs no UI Automation call at all.
- **One accessibility query per window** reads every control's properties at once, instead of
  about ten cross-process calls per control.

Read the details in [`ARCHITECTURE.md`](../ARCHITECTURE.md) and [`DATA-FLOW.md`](../DATA-FLOW.md).

### By the numbers

Measured on the development laptop (Ryzen 7 7840HS, RTX 4050 6 GB):

| What | Measured |
|---|---|
| Screen frame grab (DXGI) | **7–14 ms** |
| Window text (UI Automation) | **317 nodes / 4.8k chars in ~230 ms**, budget 0.6 s |
| Speech to text (Whisper large-v3-turbo, English only) | **0.34 s for a short order**, ~1 GB VRAM; large-v3: 0.65 s, 2 GB |
| Words misheard, 192 synthetic lines in four rooms | large-v3-turbo **4.3 %**, large-v3 **1.9 %**; Distil-large-v3.5 3.3 %, Parakeet 0.6B v2 9.1 % (D98) |
| Hybrid search over your history | **0.5 s** (2.8 s before the performance pass) |
| First spoken word of an answer | **~1 s** |
| Card decision (Ternary Bonsai 2 4B, local) | **0.3 to 0.7 s** per question |
| Replay of 1.18 h of real history | **5 candidates → 1 card** |
| Tier 2 precision against blind judges | **0.83** (the bar was 0.80) |
| Face detection, single-threaded | **20 ms** CPU at 640 px, vs 65 ms on OpenCV's default thread pool |
| Tools sent per agent step | **22 core**, of 66 |
| A four-part form, no model | **2.1 s** (22–29 s with the model) |
| Model calls for a two-step screen task | **2** (plan, done), down from 4 |
| Agent first decision on 130 real commands | **124 of 130** on Gemini, **112** on NVIDIA (the first version: 71 %) |
| Whole tasks on a real window, judged by the app's own state | **10 of 11** on Gemini and on NVIDIA |
| Jimmy's own processes, installed 2.2.5, in use | **0.7 %** CPU, **614 MB** RAM, plus ~1 GB of GPU memory for speech |

## Privacy by construction

These are **absent code paths**, not settings that happen to be off.

| Stored | Never stored |
|---|---|
| Window app and title | Any raw, unblurred frame |
| UI text and OCR text | Anything from an excluded surface |
| Blurred thumbnails | Raw audio: only the transcript survives |
| Transcribed speech | Face embeddings of anyone but you, or any face image |
| Face **count** per frame | Face identity, names, cross-day links |
| Your own face template, only if you say *"remember my face"* (DPAPI-encrypted, this PC only) | A `faces` table or a `people` table. Neither exists, and a test asserts they don't |

- **Captures are encrypted on disk** (D82): `ambient.db` and `jimmy.db` with SQLCipher (AES-256), its key
  and every screenshot with Windows DPAPI. Another account, a stolen drive or a copied folder can't
  open them; a program running as you can. `"encrypt_captures": false` in `settings.json` converts back.
  The wiki (`okf\`) stays plain text, for you to edit.
- **Faces are blurred before anything is written.** The clean frame exists only inside one tick.
  The blur is verified against the detector, not by eye: a test re-runs face detection on the saved
  JPEG and requires zero hits. Faces are looked for at the full 1280 px thumbnail size, so small
  ones are caught too.
- **Excluded surfaces are never captured:** password managers, banking and payment sites,
  private/incognito windows, and Jimmy's own windows. Add your own in `data\exclusions.txt`,
  one per line:
  ```
  exe:mysecret.exe
  title:payroll
  url:internal\.example\.com
  ```
- **On sensitive screens it hears only its name,** and keeps nothing that's said, so an OTP read aloud never
  reaches the database. It used to switch the microphone off, and could stay deaf (D98). The one exception: if
  another app (Teams, Zoom, Meet) is using the mic, recording continues so a meeting isn't lost.
- **Recording others is off.** System audio (the far end of a call) is not captured. That's a
  consent problem, not a feature flag.
- **The webcam is off while you use the PC.** After 5 minutes without input (1½ to 30, or never: your pick) it takes one look of at most
  6 seconds, and lets go. It steps aside for calls, OBS and the Camera app.
- **It recognises only you, and only if you ask.** Otherwise it just finds a face for the curtain. After *"remember my face"*, it compares a new face with your
  encrypted template once, not every frame. Every other face's vector exists for one comparison and
  is dropped. For your face only, it notes whether you're looking at the screen and whether your lips
  are moving, as yes/no values kept in memory for two minutes, so you can ask without the name (only
  with the camera set to look continuously). No frame is kept.
- **It acts only when you ask, and asks when it matters.** An action it's sure of, that can be undone,
  is shown first with a moment to say *"stop"*; anything else waits for your *"yes"*. It never moves
  your mouse, never acts in banking or password-manager windows, and never types into a password box.
  Those rules live in a policy layer in code, which every proposed action passes, whichever model
  proposed it.
- **What leaves the laptop:** to the AI model you chose, only the evidence shown with an answer (at most 6,000 characters, and
  only with a key set), the rare RECALL candidates the cloud double-checks, for a question about
  your screen (or a task that needs a look) that window's latest picture (faces already blurred; never
  an excluded window), the window's controls, what's in its boxes and its text while Jimmy works on a task there
  (never a password box),
  and once a day what it needs to keep your wiki (your lists, your questions to it, window titles). Set
  `JIMMY_RECALL_VERIFY=none` to keep cards fully local, and `VISION_SCREEN = False` for text-only
  screen answers. If you connect the MCP server, what `recall` returns goes to that assistant too.
- **And to other services:** with an ElevenLabs voice, the sentences Jimmy says. When you use the map or ask about places,
  trips or weather: the places you name and their coordinates, to free OpenStreetMap services (Photon or Nominatim, OSRM or
  FOSSGIS, Overpass, OpenFreeMap for the picture of the map, open-meteo). Without a home set, your city is looked up from your
  IP address (ipwho.is or geojs.io), unless Windows' location is on for desktop apps: then it is used, rounded to about 100 m, for ten minutes in memory. Businesses come from
  Overture Maps' public places file, read piece by piece, so its host sees which area. "With traffic" opens Google Maps in your browser with the start and end; a place the open maps don't have opens there with the words you said. With your own TomTom key (Settings → Map), the points of a drive go to TomTom for its traffic. Your home and trips are kept encrypted on this PC. A booking page gets only the trip you said. While the curtain is
  down, at most every 30 minutes, a weather lookup (ipwho.is or geojs.io, then open-meteo.com), which
  sees your IP address and nothing Jimmy captured; there's no switch for it yet. GitHub, for updates.
  Usage numbers only if you turn them on.
- The optional trace file and recipes stay on your disk and hold no text you typed or said.

A face embedding is a biometric template under India's DPDP Act whether or not it's persisted.
This design shrinks that exposure substantially; it does not take it to zero. The one stored
template is yours, created only on request, and *"forget my face"* deletes it.

<details>
<summary><b>Storage, microphone and tuning</b></summary>

- **Storage.** Thumbnails are 1280 px so they're readable when opened big, at about 80–88 KB each.
  That's roughly 30–85 MB per active hour. An installed Jimmy keeps 30 days and at most 20 GB until you
  change that in Settings; run from source, it keeps everything.
- **Which microphone.** Windows' default, followed when it changes. Settings → **Hearing** picks another, sets up your voice on it (about 30 seconds, one profile per microphone), shows the
  last line heard, and updates or switches the speech model. A quiet room can read as near-silent because of
  noise suppression, so test by speaking.
- **OCR** uses Windows' own engine, offline, for canvas-rendered apps and video that expose no text.
  Tesseract works too.
- **Upgrades behind flags.** A wake word while paused, a still webcam, recipes, an OpenTelemetry trace file, a turn detector,
  the Kokoro voice, int8 vectors and small thumbnails are built but off. Each flag in
  `ambient/config.py` says what to install and what to measure before turning it on.
- **Every tunable** lives in [`ambient/config.py`](../ambient/config.py), with its reasoning next to it.
- **The console is kept** in `data\logs\jimmy.log` (five 2 MB files, rotating) for diagnosing a
  session: what was heard and what was on screen appear only as lengths, never as text.

</details>

## Engineering notes

Every non-obvious call is written down with its evidence in
[`DECISIONS-AND-WHY.md`](../DECISIONS-AND-WHY.md), 90 and counting. A few worth knowing:

| Finding | What it changed |
|---|---|
| **Chromium hides its UI from screen readers until one asks.** Cold, an Electron window exposed 24 nodes; once woken, 317. | Jimmy sends the standard accessibility signal once per window. Without it, browsers would be unreadable. ([D3](../DECISIONS-AND-WHY.md#d3--wake-chromiums-accessibility-engine-deliberately)) |
| **A blur that looks strong can still be re-detected.** The first version fooled the eye but not the face detector. | Blur strength was set by sweeping it against the detector, after the JPEG round-trip. ([D7](../DECISIONS-AND-WHY.md#d7--blur-strength-set-by-re-detection-not-by-eye)) |
| **Whisper invents text from silence.** It decoded silence as "you" and white noise as "Thanks." | Segments are filtered on loudness, no-speech probability, confidence and a blocklist. ([D5](../DECISIONS-AND-WHY.md#d5--whisper-output-is-filtered-not-trusted)) |
| **A 64-bit dhash was blind to text.** It missed 7 of 8 one-message chat scrolls. | It was replaced with a pixel-delta gate tuned on real dark-theme scrolls. ([D18](../DECISIONS-AND-WHY.md#d18--fixes-from-the-first-real-hour)) |
| **Small models copy prompt examples.** qwen2.5:7b answered five candidates with the prompt's example line. | Models answer one yes/no question at a time, and code writes everything you see. ([D20](../DECISIONS-AND-WHY.md#d20--card-decisions-run-on-a-local-model-ollama-the-model-picks-code-writes)) |
| **Screen furniture looks like content.** Every false RECALL rested on a sidebar or a friend list. | Lines seen in 3 or more capture windows are ignored, and the gate was closed by blind judges. ([D22](../DECISIONS-AND-WHY.md#d22--stage-3-closed-on-recorded-data-checked-by-blind-ai-judges)) |
| **`useEffect(() => el.scrollIntoView())` blanked the overlay.** In this Chromium it returns a Promise, which React then called as a cleanup. | A test scans the overlay source for effects without braces. ([D26](../DECISIONS-AND-WHY.md#d26--the-overlay-blanked-on-the-second-answer-a-promise-returned-from-an-effect)) |
| **`localhost` costs 2.4 s per connection on Windows.** It tries IPv6 first, but Ollama listens on IPv4. | Every local call uses `127.0.0.1` with kept-open clients, and search went from 2.8 s to 0.5 s. ([D38](../DECISIONS-AND-WHY.md#d38--performance-with-no-feature-or-accuracy-given-up)) |
| **Every agent step sent all 53 tools**, about 3,300 tokens before the request was even read. | A fixed core plus the feature groups the words point at, and a `more_tools` escape hatch. ([D48](../DECISIONS-AND-WHY.md#d48--the-agent-sees-fewer-tools-checks-every-action-and-is-scored-on-whole-tasks)) |
| **Agents assume their actions worked.** It's the failure the computer-use guides name first. | After each action, code reads the box's value or compares the page and tells the model ✓ or ✗. ([D48](../DECISIONS-AND-WHY.md#d48--the-agent-sees-fewer-tools-checks-every-action-and-is-scored-on-whole-tasks)) |
| **Rules in a prompt lose to a page written to beat them.** Captured text is exactly where an injection would hide. | The guards moved into a policy layer in code that judges every action, whatever model proposed it. ([D49](../DECISIONS-AND-WHY.md#d49--a-policy-layer-in-code-a-plans-actions-run-without-a-model-call-each)) |
| **A model call per click is slow.** A two-step search took four calls. | A plan carries its first concrete actions; after the yes they run back to back until a surprise. ([D49](../DECISIONS-AND-WHY.md#d49--a-policy-layer-in-code-a-plans-actions-run-without-a-model-call-each)) |
| **An eval on invented screens hid real failures.** It said 8 of 8; the same agent on a real window did 3 of 10. | A real test app now writes its own state to a file, and that judges the task, never what Jimmy says. It's at 10 of 11. ([D76](../DECISIONS-AND-WHY.md#d76--hands-that-see-state-and-an-agent-judged-by-a-real-window-for-20)) |
| **Most of a slow task wasn't the model.** The automation library sleeps 0.5 s after every press unless told not to. | No fixed sleeps, and plain instructions skip the model altogether. ([D77](../DECISIONS-AND-WHY.md#d77--plain-instructions-without-a-model-real-apps-nothing-claimed-that-wasnt-checked-for-20)) |
| **A full-screen overlay froze the apps under it.** Chromium apps stop drawing when a window covers them, and the overlay counted as one while the mouse was on Jimmy. | One corner pixel is cut out of the window, so it never covers anything: 0 → 62 frames a second. ([D86](../DECISIONS-AND-WHY.md#d86--hearing-measured-models-that-update-whats-new-an-overlay-that-lets-go-2026-12-24)) |
| **An unplugged headset could take the PC down.** Reading a dead microphone in a loop leaked 155 MB a second, up to 38 GB. | One failed read ends the session, and a new one opens whichever microphone Windows has. ([D82](../DECISIONS-AND-WHY.md#d82--captures-encrypted-at-rest-a-pause-for-as-long-as-you-say-the-38-gb-microphone-2026-12-22)) |

The performance pass (D38) was checked for **equivalence on a frozen copy of the real database**:
43 read paths gave the same results before and after.

## Run it from source

**You need:** Windows 11, an NVIDIA GPU (built on a 6 GB RTX 4050), **Python 3.12**
(not 3.14, which the ML wheels don't support yet), Node.js, and [Ollama](https://ollama.com).

**1 · Install**

```powershell
git clone https://github.com/Adhrit-Verma/Jimmy.git
cd Jimmy
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
cd overlay; npm install; npm run build; cd ..
```

**2 · Pull the two local models.** One decides cards; the other powers meaning search.

```bash
ollama pull bge-m3
python -m ambient.setup brain     # the offline brain, 1.6 GB; needs Ollama 0.40.6 or newer
```

**3 · Add a key for spoken answers** (optional). It's free at
[build.nvidia.com](https://build.nvidia.com): open any model, click **Get API Key**, then:

```bash
setx NVIDIA_API_KEY "nvapi-your-key-here"
```

Or add it in Jimmy's own Settings → **Brain** (encrypted for your Windows account; it wins over the
others), or put `NVIDIA_API_KEY=nvapi-…` in a `.env` file in the repo folder (git ignores it).

To use OpenAI instead (paid; GPT-6 Luna is about ₹300–550 a month for normal use), put these
two lines in `.env`:

```
OPENAI_API_KEY=sk-your-key-here
JIMMY_PROVIDER=openai
```

Or Google's **Gemini, on its free tier** (3.5 Flash-Lite answers first, the fastest here at 0.6–1 s): make a key at [aistudio.google.com](https://aistudio.google.com/apikey)
and put these in `.env` next to your NVIDIA key (NVIDIA answers whenever Gemini's free quota
runs out or it's down, so Jimmy never goes quiet):

```
GEMINI_API_KEY=your-key-here
JIMMY_PROVIDER=gemini
```

Google may let reviewers read what's sent on its free tier. Screenshots ("look at my
screen") stay with NVIDIA unless you add `JIMMY_GEMINI_SCREENSHOTS=1`.

Without a key, Jimmy still works offline. Each answer shows what retrieval *found*, which is
exactly what would have been sent to the model.

**4 · Check, then run**

```powershell
.\.venv\Scripts\python.exe -m ambient doctor   # what actually works on this machine
.\.venv\Scripts\python.exe -m ambient run      # capture + overlay, until you quit
```

`doctor` asks you to speak for 3 seconds to prove the mic hears you. Whisper downloads its
weights on the first run and caches them. Only one `ambient run` can go at a time; a second one
says so and exits.

**5 · Optional extras.** Jimmy runs without any of these. Each one is a flag in
[`ambient/config.py`](../ambient/config.py) (or an environment variable), and each comment there
says what to measure before you leave it on.

| Extra | Install | Turn on | What you get |
|---|---|---|---|
| Wake word while paused | `pip install openwakeword` + a "Jimmy" model at `models\jimmy.onnx` | `PAUSE_WAKEWORD = True` | The GPU idles through a pause; Whisper wakes only for the name |
| Natural voice | `pip install kokoro-onnx` + its model files in `models\` | `VOICE_ENGINE = "kokoro"` | A Kokoro voice instead of Windows', with Hindi voices |
| Turn detector | `pip install onnxruntime tokenizers` + a model folder | `TURN_DETECTOR = Path(...)` | A request cut at "and…" waits for the rest only when it sounds unfinished |
| Offline brain | Settings → Brain → Download, or `python -m ambient.setup brain` | on once it's there | Cards, screen tasks and a look at the screen go on when every cloud model has failed: 9 of 11 test tasks, against 10 with the cloud (D100) |
| Lighter webcam and storage | none | `PRESENCE_STILL_SKIP`, `VECTOR_INT8`, `SMALL_THUMBS_UNCHANGED_TEXT` | Fewer face checks while you sit still, vectors at a quarter of the size, small screenshots for video |
| Recipes | none | `AGENT_RECIPES = True` | Jimmy remembers which buttons worked for a request and uses that next time |
| Trace file | none | `JIMMY_OTEL=1` | Every request as OpenTelemetry spans in `data\logs\otel.jsonl`, for Jaeger or Phoenix |

> **Just want to see the UI?** In `overlay\`, run `.\node_modules\electron\dist\electron.exe . --demo`
> to see the pill and cards without Python. `ambient run --demo` plays a spoken, 3-minute scripted
> tour that uses real capture, search, model and voice.

## Status and roadmap

| Stage | What it delivers | |
|---|---|:-:|
| 1 · Capture | Screen and speech into searchable text, faces blurred, exclusions first | ✅ |
| 2 · Jimmy core | One LLM client, memory, the plugin seam, terminal chat | ✅ |
| 3 · Trigger gate | RECALL and FOCUS cards, blind-judged before shipping | ✅ |
| 4 · Overlay | The pill, cards and answers: transparent, click-through, never steals focus | ✅ |
| 5 · Recall | Hybrid keyword + meaning search and the timeline | ✅ |
| + · Voice | "Jimmy, …", spoken answers, conversation, asking back | ✅ |
| + · Insights | Day map, time per app, usage answers, voice commands | ✅ |
| + · Autonomy | Its own cards, reminders, deadlines, hands-free UI, privacy curtain | ✅ |
| + · First real session | Routing, tool picking, ask-back, scroll, volume, decluttering | ✅ |
| + · Polish | Remember my face, English + Hindi, a performance pass | ✅ |
| + · Live | A curtain that follows you, resting while you're away, asking without the name, timers, forgetting a span | ✅ |
| + · Hands and eyes | Understanding in context, your lists by voice and in a Memory tab, seeing the screen, a virtual cursor (one action per yes) | ✅ |
| + · Agent | One loop that sees its state, your wiki, your lists and the screen; multi-step tasks on one yes; a decision log; 95 % on 130 real commands (was 71 %) | ✅ |
| + · Lighter and safer | Efficiency mode, a slower idle tick, cached UI Automation; fewer tools per step, every action checked, a policy layer in code, a plan's steps run back to back; OCR via Windows; read-only MCP recall. Voice, GPU and memory upgrades built behind flags, to be measured | ✅ |
| + · Smarter, quicker hands | Gemini 3.8 Flash on the free tier (NVIDIA answers when it can't); acts on its own when sure, asks "which one?" when not; answers with cards (steps, choices, tables, checklists, charts); plans played back live | ✅ |
| 1.0 · Installer | One setup for any Windows 10/11 PC, no admin; updates by itself; a camera that repairs itself and steps aside for calls; quiet in games; diagnostic reports | ✅ |
| 2.0 · Whole tasks | Finishes a sentence with several parts, sees what's on, off or selected, checks before it says "done"; plain instructions without a model | ✅ |
| 2.1–2.2 · Curtain | Dots that move with your music, Spotify's cover art, a clock and the weather; everything at full frame rate | ✅ |
| 2.3 · Encrypted | Captures encrypted on disk; pause for as long as you say, even through a restart | ✅ |
| 2.4 · Settings | Your own keys, an optional ElevenLabs voice, and Settings that say how Jimmy is set | ✅ |
| 2.5 · Hearing | Half the word errors in the speech test, model updates, What's new, no more frozen screen | ✅ |
| 2.6 · Your voice | Voice setup and a profile per microphone; the name by its sound | ✅ |
| 2.7 · Its own choice of model | Finds, times and rests models by itself; local last; Spotify and windows without a model | ✅ |
| 2.8 · A calmer curtain | You pick when it comes; your input lifts it at once; Pause and Resume in one place | ✅ |
| 2.9 · Out and about | Jimmy's own map: places, routes, trips by day, booking pages filled in (you pay); close, volume, player and files without hunting on screen; a timeline that lights up the line it means. 2.9.1: context before every answer, your own words and places, results on the pill. 2.10: the second brain as a map, exact points for places the open maps lack | ✅ |

Each release is written up in the [changelog](https://jimmy-r80u.onrender.com/changelog/). Still open:
the setup isn't code-signed, the curtain's weather has no off switch, Jimmy can't yet carry text it read
from one app into another, and it describes a picture (canvases, video) less exactly than a window's text.
More in [`TIMELINE.md`](../TIMELINE.md) and [`SCOPE.md`](../SCOPE.md) → *Possible future changes*.

<details>
<summary><b>Checks</b>: 300+ assert-based checks, a 177-utterance command matrix and live evals</summary>

```powershell
.\.venv\Scripts\python.exe tests\run_all.py          # every offline suite, in parallel; releases wait for it
.\.venv\Scripts\python.exe tests\test_commands.py    # one suite on its own: the command matrix

# Live: these need a key
.\.venv\Scripts\python.exe tests\eval_desktop.py     # 11 whole tasks on a real window (--hands: no model, no key)
.\.venv\Scripts\python.exe tests\eval_agent.py       # 130 real commands, rules + agent
.\.venv\Scripts\python.exe tests\eval_trajectory.py  # 8 whole tasks on invented screens
.\.venv\Scripts\python.exe tests\eval_tools.py       # the model's tool pick, English + Hindi

.\.venv\Scripts\python.exe tests\equiv_db.py snap before   # then change code, snap after, diff
```

OpenCV prints `net_impl_backend ... Targets are not supported` on import. It's harmless.

</details>

<details>
<summary><b>Project layout</b></summary>

```
Jimmy/
├── ambient/            the ambient layer: capture, redaction, gate, voice, overlay API
│   ├── bus.py            the one loop; capture-window lifecycle
│   ├── screen.py         DXGI capture, change gate, UI Automation text, thumbnails
│   ├── audio.py          WASAPI capture, VAD, Whisper + hallucination filtering
│   ├── redact.py         exclusions + the ephemeral face stage (the sensitive file)
│   ├── db.py             SQLite + FTS5 store
│   ├── recall.py         chunking, bge-m3 vectors, hybrid search
│   ├── gate.py           Tier 1 trigger rules and replay
│   ├── ask.py            wake word, router, evidence, conversation, Windows voice
│   ├── proactive.py      resume / suggest / remind / deadline / recap cards
│   ├── insights.py       where the day went, estimated from captures
│   ├── presence.py       webcam presence for the privacy curtain
│   ├── act.py            the virtual cursor's hands (UI Automation)
│   ├── direct.py         plain instructions done in code, without a model
│   ├── selfcheck.py      what's wrong with the camera, and fixing it
│   ├── storage.py        what Jimmy uses; days to keep and the size cap
│   ├── agent.py          the agent: context, native tools, the loop, plan approval
│   ├── policy.py         what the agent may do, decided in code (refuse / stop / ask / allow)
│   ├── power.py          efficiency mode, battery and busy-CPU checks for background work
│   ├── logs.py           the console kept in data\logs, captured text cut to lengths
│   ├── api.py            127.0.0.1 API for the overlay (stdlib only)
│   └── config.py         every tunable, with its reasoning
├── jimmy/              the core: the one LLM client, memory, card engine, user wiki,
│                       encryption (vault.py), ElevenLabs (tts.py), MCP recall (mcp.py)
├── overlay/            Electron + React + Tailwind + Motion: pill, cards, answers, timeline, settings
├── installer/          builds Jimmy-Setup.exe
├── server/             receives the opt-in usage numbers and reports (a Cloudflare Worker)
├── site/               the website
├── models/             YuNet + SFace ONNX (small, pinned, committed on purpose)
├── tests/              assert-based checks, no framework; live evals; frozen eval sets in tests/eval/
├── docs/               the guide, under the hood, plans; readme_shots.cjs takes the README's pictures; img/: invented data only
└── data/               your captures; never committed
```

</details>
