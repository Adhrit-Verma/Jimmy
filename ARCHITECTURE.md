# Architecture

Stages 1 and 2. Stages 3–5 are sketched at the end as boundaries to design toward,
not as things that exist. Spec: `AMBIENT_LAYER.md`.

---

## The shape of it

```
 SOURCES                        PIPELINE                          OUTPUT

 active window (Win32) ────┐
 screen frame (2s, DXGI) ──┤──► REDACT ──► CONTEXT BUS ──► [stage 3: TRIGGER GATE]
 mic audio (WASAPI) ───────┤      │            │
 (loopback, off by default)┘      │            ▼
                                  │        SQLite + FTS5
                                  │        blurred thumbnails
                                  ▼
                          exclusions + face blur
                          (before any write)
```

Stage 1 stops at the store. Stage 2 puts Jimmy on top of it:

```
                you ──► python -m jimmy chat / ask
                                  │
                                  ▼
        ┌──────────────────── Jimmy.ask ─────────────────────┐
        │  memory.recall  ◄── data/jimmy.db (facts, turns)   │
        │  plugins ──► AmbientPlugin ◄── data/ambient.db     │  read-only
        │                 time phrase → bounded FTS           │
        │                 no topic → activity + speech        │
        │  render_context (≤ 6000 chars, inside <context>)    │
        │  llm.chat ──► NVIDIA API (the ONE client) ──► text  │
        └─────────────────────────────────────────────────────┘
```

There is still no gate, no card engine and no overlay, deliberately: the gate is
the product and deserves to be built against real captured data.

## Jimmy core (Stage 2)

| Module | Responsibility | Notable choice |
|---|---|---|
| `jimmy/pool.py` | which model answers (D88) | asks each provider what it has, times each model, rests failures, local last; no HTTP of its own; `data/models.json` holds names and numbers |
| `jimmy/llm.py` | the only LLM client | one reused httpx client (warm connection); streams; strips `<think>`; 3 attempts, never retries mid-stream. D54: three providers (NVIDIA, OpenAI, Gemini), a model goes to its own provider by id (`for_model`); on Gemini's free tier the default client carries an NVIDIA `backup` that answers in the same call when Gemini can't, until its quota is back |
| `jimmy/tts.py` | ElevenLabs, the optional voice (D85) | the user's key; returns PCM that SAPI plays, so there is one audio path; any failure falls back to Windows' voice |
| `jimmy/memory.py` | remembered facts + chat turns | its own SQLite file so capture retention can never prune memory; `fts_query` quotes every term |
| `jimmy/core.py` | `Jimmy.ask`, prompt, plugin seam | a plugin is just `name` + `context()` + `tools`; no discovery, since there is one |
| `ambient/plugin.py` | captures → snippets | turns "yesterday", "on Tuesday", "last 20 min" into a time window; never creates the capture DB |

**Direction of dependency:** the ambient layer depends on the core (the plugin
imports `jimmy`), never the reverse at load time. `Jimmy.default()` is the one
place that imports the plugin.

**Every database and screenshot goes through `jimmy/vault.py`** (D82): SQLCipher with a random key
that DPAPI wraps (`captures.key`), and DPAPI on each screenshot. Nothing else calls
`sqlite3.connect` or reads a thumbnail's bytes; a test checks it.

**Two processes, one database file each, no server.** `ambient run` writes
`ambient.db`; `jimmy chat` reads it concurrently. SQLite WAL mode allows exactly
that. The spec's FastAPI bridge existed to join a Node Jimmy to a Python sidecar;
with both in Python it had no job, so it moved to Stage 4 (D16).

---

## Why the screen becomes text immediately

The hard constraint is 6 GB of VRAM. Transcription and OCR fit locally; a
vision-language model does not fit alongside them. So the screen is converted to
*text* as early as possible and only text travels onward:

1. **UI Automation first.** Exact strings, not OCR guesses. This is the Windows
   advantage over the macOS reference product.
2. **OCR second**, and only for canvas-rendered apps and video, where UIA has
   nothing to say.

The consequence for later stages: whatever Jimmy reasons about is text, and the
token budget is therefore controllable at the source.

### Chromium is the load-bearing detail

Chromium keeps its accessibility engine switched off until an assistive
technology asks for it, and while it is off the renderer exposes *nothing* —
measured here as 24 nodes cold versus 317 once woken. Since browsers and Electron
apps are most of a working day's screen, UIA would be near-useless without this.
`screen.wake_accessibility()` sends the standard `WM_GETOBJECT` / `OBJID_CLIENT`
signal once per window, with `SendMessageTimeoutW` + `SMTO_ABORTIFHUNG` so a
wedged app cannot stall the capture loop.

The cost is real and lands on the observed app: it now builds and maintains an
accessibility tree. That is the price of exact text, and it is the same price
every screen reader charges.

---

## Components

| Module | Responsibility | Notable choice |
|---|---|---|
| `config.py` | every tunable in one place | values carry their reasoning inline; the physical world needs knobs a minimal model can't see |
| `db.py` | SQLite + FTS5 | one connection behind one lock; external-content FTS so the index stores no second copy |
| `redact.py` | exclusions + face stage | the two jobs that answer "what must never reach disk", kept together |
| `screen.py` | frames, change gate, text, thumbnails | pull-based DXGI; Win32 for window identity, UIA only for content |
| `audio.py` | capture, VAD, transcription | loopback off by default; decoder output filtered for hallucinations; follows Windows' default microphone (D86) |
| `voice.py` | a profile per microphone and the guided setup (D87) | numbers only in `mics.json`; sound stays in RAM; may set Windows' microphone level, only during the setup |
| `models.py` + `models.json` | the speech models: tested revisions, updates, the swap (D86) | the list comes from this repository on GitHub; a new version must load before it replaces the old |
| `bus.py` | the one loop, capture-window lifecycle | screen on the calling thread, audio on its own |
| `desk.py` | errands with a direct way in Windows (D92) | WM_CLOSE, Core Audio, the media session, a bounded file search; nothing here looks at the screen; programs are shown in their folder, never started |
| `atlas.py` + `jimmy/maps.py` | the map (D92) | free OpenStreetMap services, only on request, a backup each, a failed one rests; sentences written in code; home and trips in one encrypted file; the overlay draws its own vector map, tiles fetched by the main process (the page has no network) |
| `jimmy/brain.py` | the second brain's recall (D96) | no new store: picks the few kept notes a request needs (memories, goals, places, wiki) by rare words and sound, plus one step along shared names; `learn` replaces a meaning, never piles up |
| `overlay/src/Brain.jsx` | the second brain, drawn (D97) | `brain.graph` gives notes and the words they share (the links `recall` walks); placed once per set of notes, plain SVG, no graph library |
| `jimmy/overture.py` | places by name and sound (D96) | reads one map tile of Overture's public file by HTTP range; stdlib only; the fetch is `maps.py`'s |
| `insights.py` | where the day went (D31) | estimated from frame times, gap-capped; no model, no new capture |
| `proactive.py` | cards Jimmy writes itself (D32) | resume, focus offer, reminders, deadlines, recap; acts only on Jimmy |
| `agent.py` | the agent (D42) | one loop with native tool calls: sees Jimmy's status, the user wiki's index, their lists and the window's numbered controls; acts, looks again; plan once + risky steps; code guards on ids, typed text and names |
| `policy.py` | what the agent may do (D49) | every proposed screen action → refuse / stop / ask / allow, in code, whichever model proposed it; the guards that were in `Agent._act` live here. D55 `sure`: an *allow* that is reversible and names one control clearly runs without a yes; otherwise "which one?" or a yes |
| `ui.py` | Intelligent UI (D56) | an answer may carry one card from a fixed registry; `validate` is the trust boundary (known template, capped, text only); code fills steps / choice / confirm / list, the model only table / checklist / chart through `reply`. The overlay side is `overlay/src/Templates.jsx`; its buttons speak through "ask" |
| `power.py` | the footprint (D47) | EcoQoS + below-normal priority for background threads; battery, CPU busy and user idle as cheap Win32 reads; no-ops off Windows |
| `act.py` | the virtual cursor's hands (D41) | UI Automation controls of the window in front, matched by name, driven by their own patterns after a yes; no mouse or key events; apps opened by Start-menu shortcut; D45: other top-level windows (list, switch, minimize/maximize/restore through `WindowPattern`), shell popups never count as a window |
| `logs.py` | the console, kept (D45) | `ambient run` tees stdout/stderr to `data/logs/jimmy.log` (rotating); quoted text, card lines and gate reasons are cut to their length, keys scrubbed |
| `presence.py` | webcam presence for the curtain (D34, D37, D39) | finds your face once, then follows where you sit (template match when the face is lost); identity per track; resting looks while you're away; for your face only, "looking at the screen" and "lips moving" as yes/no history |
| `__main__.py` | `run` / `search` / `stats` / `doctor` | `doctor` reports what actually works on this machine |

---

## Threading

D38: OpenCV runs single-threaded (`CV_THREADS`, set in `ContextBus.__init__`):
its default pool of 16 threads cost 3x the CPU on these small networks.


```
main thread ──► bus.run() ──► tick() every 2s
                                 └─ Win32 + UIA + DXGI + cv2 + SQLite write

audio-mic    ──► WASAPI read ──► to_mono16k ──► VadChunker ──┐
                                                             ├─► queue(64)
audio-loopback (disabled by default) ────────────────────────┘        │
                                                                      ▼
transcribe   ──► Whisper ──► filter ──► Joiner (D45) ──► SQLite write (same lock)
               D50: paused + a wake-word model → only segments with the name reach Whisper
               D52: Joiner may ask a turn detector about a dangling line (CPU, opt-in)

wiki-build, compaction, indexer, deadline scan ──► power.background() (D47: EcoQoS),
               skipped while power.constrained() (battery, CPU busy)

ask (one thread per request) ──► Asker._answer ──► the lock (one answer at a time)
                                   └─ trace: per thread (D45), wait_ms apart from ms
agent-step (one per model call, D45) ──► chat_tools; the ask thread waits with a
                                   wall-clock limit, asks the fallback, honours "stop"

presence     ──► webcam 4 fps (resting: 1 look/s; D50 still: ~1.5/s; constrained: half) ──► observe ──► bus._on_presence
                   └─ yes/no history (RAM) ◄── Asker._unnamed asks "was it you, looking?"
```

D39: while the curtain is down because you left, the bus **rests**: no screen
capture, the mic paused (unless a call holds it), no indexing, no cards of its
own. Presence and reminders keep running; a tidy-up of the database (VACUUM)
runs once a day after 10 minutes away.

The screen loop stays on the **calling thread** because UI Automation is COM and
is happiest where it was initialised. Audio gets its own threads because WASAPI
reads block, and transcription gets one more so a slow decode can never delay a
frame.

The store is shared across all of them behind a single `RLock`. At a handful of
writes per second contention is not real; the lock is marked as the deliberate
ceiling it is.

---

## Capture windows

A *capture window* is a stretch of working in one app. It is the lifetime that
bounds face differentiation, and `AMBIENT_LAYER.md` flags its boundary as the one
open decision that changes behaviour.

**One window per app, kept alive while you keep coming back to it.** A window
closes when it goes untouched for `WINDOW_IDLE_S` (120 s) or ages past
`WINDOW_MAX_S` (15 min). When it closes, its face vectors are dropped with it.

The first implementation closed the window on every app switch, and it was wrong:
alt-tabbing minted a new window per frame, so the face dict was discarded before
it could ever tell two people apart. See `DECISIONS-AND-WHY.md` D6.

---

## Redaction is structural, not a setting

Two mechanisms, both ahead of any write:

**Exclusions** refuse whole surfaces — password managers, banking, private
windows. Checked twice per tick, because a browser's URL is only readable once
the UIA tree has been walked, and a banking URL must discard everything gathered
above it.

**The face stage** detects with YuNet, embeds with SFace, and keeps vectors in an
in-memory dict keyed by capture window. Both run on CPU in a couple of
milliseconds, so neither competes with Whisper for VRAM. The dict is never
serialised — `FaceStage` raises on `__getstate__`/`__reduce__` — never written,
never logged. Faces are destroyed *before* the frame is saved, so the stored
artifact has never contained one.

Blur strength was set by measurement, not by eye: the first version looked
convincing and the detector still found the face in the saved JPEG. See D7.

---

## Trigger gate (Stage 3)

```
 bus.tick ── captured frame (app, title, new lines) ──┐
 audio worker ── transcribed speech ──────────────────┤
                                                      ▼
                        ambient/gate.py  Gate (Tier 1, local rules, no LLM)
                          moment ends → RECALL lookup (past only, rare words)
                          question heard → RECALL lookup
                          stated intent + 10 min drift → FOCUS
                          hard limits: 4/h, 10-min gap, 20 candidates/h, no repeats
                                                      │ Candidate
                                          queue(32) → worker thread "gate-tier2"
                                                      ▼
                        jimmy/cards.py  CardEngine (Tier 2)
                          typed questions → the offline brain via Ollama (default; D100)
                            FOCUS: {"related"}   RECALL, per item: {"same", "thing"}
                          RECALL yes → cloud model re-asks the same question (D22)
                          code writes the line: "Same <thing> as <Tue 15:02>"
                            (thing must be in the evidence; time = its timestamp)
                                                      ▼
                        console "[card] …"  +  cards table
```

Tier 2 runs on its own thread so a cloud call (1–3 s, longer with thinking) never
delays a capture tick. `ambient replay` drives the *same* `Gate` from
`Store.events()` synchronously. Every lookup is bounded to before the moment in
question, so replay can't see the future and tuning in replay transfers to live.
The dependency direction holds: `ambient/gate.py` imports `jimmy.cards`, never
`jimmy.llm`, and the engine is built by `jimmy.cards.default_engine()`.

## Overlay (Stage 4)

```
 ambient run ──► OverlayAPI  127.0.0.1:<free port>, token per run (env only)
     │             GET /events (SSE: state, card)   POST pause|resume|toggle-pause|dismiss
     └─ spawns ──► Electron main (overlay/main.cjs): the only network client
                     transparent, click-through, focusable:false, no taskbar, on top
                     Ctrl+Alt+J → toggle-pause; quits ~15 s after capture stops
                       │ IPC (preload.cjs: 3 functions)
                       ▼
                   page (React + Tailwind + Motion): pill top-centre, ≤ 3 cards top-right
                     sandboxed, no Node, CSP connect-src 'none'
```

A card flows: `Gate` → `on_card` → `cards` table + `OverlayAPI.publish` → SSE →
Electron main → IPC → the page. Dismissal flows back: × → IPC → main → POST
`/dismiss` → `cards.state = 'dismissed'` + `Gate.dismissed()` (30-min cooldown).

## Recall timeline (Stage 5)

```
 capture ──► text_blocks / audio_segments
               │ every 60 s (indexer thread) / `ambient index`
               ▼
            chunks (≤ 800 chars) ──► jimmy.core.embed ──► Ollama bge-m3 ──► embeddings table
 query ──► time_window + hybrid():  FTS5 rank ─┐
                                    cosine rank ─┴► RRF ─► drop furniture, dedupe ─► results
                                    (no model? keywords only)
 used by: jimmy ask (AmbientPlugin), `ambient search`, the timeline window (/search)
```

The timeline window is a second Electron window (same bundle, `#timeline`),
focusable and frameless. It reads `/timeline`, `/frame`, `/thumb` and
`/search` through the main process like everything else; the page still has
no network access. D31 adds an Insights tab (`#insights`, `/insights`), small
strip thumbnails (`/thumb?w=`), and deep links: `open_view` events and
`openTimeline(view, {ts, day, q})` reach an open window as a `goto` event.

## Ask by voice (D25)

```
 mic → Whisper segment "Jimmy, what was …?" ─► Asker.hear (bus._on_audio; not passed to the gate)
 pill Ask / Ctrl+Alt+Space ─► POST /ask ──────┘
   Asker (one at a time, own thread):
     gather_evidence: time_window + hybrid (or activity) → frames, excerpts, highlights
     publish answer_start → answer_evidence → answer_delta… → answer_end   (SSE → overlay)
     Jimmy.ask_stream(question, snippets = the same evidence)   # cloud LLM, one client
     spoken question? → Voice.say(first sentences)   # Windows SAPI, or ElevenLabs' audio through it (D85); mic paused meanwhile
 overlay: Answer.jsx, evidence left (best match focused) + answer right; cards hidden meanwhile
 unclear ("what's this?") → clarify: ask back, pending + 20 s listen, no wake word needed (D28)
   spoken reply / button (POST /clarify) → interpret → screen or recall, forced
 ambient run --demo → demo.run thread → the same Asker.hear, scripted (D28)
 D32/D33: route() order is command → nav → draft → event → stats → goto ("show me <time>") → …;
   nav phrases need no wake word for NAV_WINDOW_S after Jimmy shows something; offers
   (focus, calendar) wait for "yes"; Electron routes `ui` events to the surface last shown
 D35: an instruction the rules miss (starts with turn/close/put/copy/…) → TOOLS_Q to the
   cloud model → {tool, args} → the same Asker._do path; or ask_back / cannot
 D31: route() first checks command() (pause/resume/focus/open/hush → Asker._do → bus
   actions; a toast, no panel) and usage questions (stats → insights.answer: one line
   written in code + chart data; no model)
 D39: no name needed when Asker._unnamed says so: a follow-up (FOLLOWUP_S after Jimmy's
   voice stops) or eye contact + lips moving + a request-shaped line; never on a call,
   never when the camera saw your lips still (someone else). Timers are reminders
   ending in "timer" (counted down on the pill); "delete … from September" →
   date_range → an offer → yes → bus.forget (Store.forget + compact)
 D40: a call (audio.mic_holders, minus "I'm not on a call") blocks eye contact, not
   follow-ups, and the pill says so; lips veto only after "eye calibration"
   (Presence._calib_tick → presence.calibrate → settings); "scroll" → overlay →
   POST /scroll_window → screen.scroll_active → UI Automation ScrollPattern, else wheel
 D42: route() keeps the fast commands; ask.to_agent() sends chat, history questions and
   screen actions to agent.Agent: context → chat_tools → one tool → (read tools feed back,
   screen actions wait for a plan's yes, Jimmy's features and questions end the request)
   → Asker._agent_out runs it through _use_tool / the answer flow. Each request → a trace
   (jimmy.db). jimmy/wiki.py (OKF) keeps the user wiki; its index is in every step.
 D45: each step runs on an "agent-step" thread; past STEP_TIMEOUT_S the fallback model
   (LLM.tool_fallback) is asked too, past both the user hears "the model is slow", and
   "stop" (Asker._still_working → Agent.cancel) ends it between steps or mid-wait. Inside
   an approved plan Jimmy's features run via Asker._feature and the loop goes on; a lone
   action ends the task. Windows: list_windows / focus_window / window_state → bus.
   window_action → act (UIA). A shell popup in front → bus.agent_aw → the last app window.
   While the agent waits for an ask_user answer (60 s), lines go to it unless new_request().
 D47–D49: the context is ordered stable-first for the provider's prompt cache; each step
   sees CORE + the tool GROUPS its words name (select_tools; more_tools adds one); every
   proposal → policy.check; every action → _verify (✓/✗ to the model); an approved plan's
   `actions` run back to back (_speculate) until a surprise. D51: a window with no
   controls → its OCR text (bus.agent_text); a good task → a recipe (jimmy.db) shown to
   similar requests (opt-in); steps fall back cloud → cloud second → local (opt-in).
 D51: `python -m jimmy mcp` is a separate process: stdio JSON-RPC → Jimmy.gather (no
   model client) → render_context (6,000 chars). Read-only; no action reaches the bus.
 D41: route() places the clear phrases; everything else in chat/recall → the tool pick
   with <state> (reminders, goals, memories with ids + the last turn), while recall
   evidence is fetched in parallel; "answer" → on as before. Lists by voice →
   Asker._crud → jimmy.memory. Screen answers → Jimmy.ask_stream(image=thumbnail) →
   vision models in order, once each → text model. "click X" / "type Y into X" →
   bus.point → act.controls + act.best → overlay cursor + an offer → "yes" →
   bus.perform → act.perform (UIA pattern). VAD speech start → bus._on_speech_start →
   "hearing"; hear() → "heard" (taken / why not)
```

## Installed copy (D60–D61)

`Jimmy.exe` (Electron, `overlay/`) is the only thing installed. Its `launcher.cjs` owns the
first run: checks, the onboarding window, then `uv` (shipped beside it) installs Python
3.12 and the hash-locked packages into `<data>\runtime`. After that it starts
`pythonw -m ambient run` with `JIMMY_OVERLAY_EXE` pointing back at itself, so the Python
side starts the overlay as it does in a checkout. `jimmy/install.py` decides the data folder
(a marker file says "installed"; `%APPDATA%\Jimmy\location.json` says where) and points every
cache (Hugging Face, Ollama, uv) inside it; a dev checkout keeps `data/`.

## Boundaries for later stages

- **Stage 3 continues** with TIP (web search provider) and ACTION (an approval
  step, never straight from model output), once RECALL/FOCUS pass the GO gate.
- **Stage 4 follow-ups:** multi-monitor, a chat panel in the overlay, auto-start
  with Windows, an installer (D23).
- **Stage 5 (recall timeline)** is mostly free: FTS5 is already in place, the
  thumbnails are already blurred and already on a timeline.
