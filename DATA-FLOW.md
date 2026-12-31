# Data flow

What moves, in what order, and what is thrown away. The ordering is the privacy
design: several steps exist purely so that something is destroyed before the next
step can write it.

---

## The screen tick — every 2 s

```
 0. paused? locked? curtain?    D32/D34: STOP before anything is read ────┐
    (D46: paused keeps the mic on for the name only; _on_audio stores nothing)
 1. active_window()              Win32: hwnd, exe, title, class.  Cheap, no COM.
    a shell popup (tray overflow, taskbar, Start/Search)? ─► STOP ("shell", D45) ┤
 2. Exclusions.check(app,title) ─── excluded? ─► STOP. Nothing captured. ─┤
    + focus in a password box (D32) counts as excluded                   │
 3. ScreenSource.grab()          DXGI pull. None => desktop unchanged. ───┤
 4. _window_for(app)             live capture window for this app;        │
                                 expires idle/aged windows + their faces  │
 5. signature vs window.last_sig  grey 160x90; < 0.25 % of pixels moved  │
                                 by > 12 levels? ─► STOP (unchanged) ─────┤
                                 ...unless app/title differs from the     │
                                 last row: one frame row, last thumb, no  │
                                 text, no gate (D31, "switched") ────────┤
 6. window_text(hwnd)            wake_accessibility once, then a bounded  │
                                 BFS: <=1200 nodes, depth 30, 0.6 s;      │
                                 button and menu-item names skipped       │
 7. Exclusions.check(url) ─────── excluded? ─► STOP, discard step 6 ──────┤
 8. FaceStage.process()          detect, embed, BLUR -> `blurred`         │
 9. save_thumb(blurred)          the ONLY frame that touches disk         │
10. add_frame                    always: the frame row is the timeline    │
                                 (+ url: address bar, query cut, D32)     │
    add_text(new_lines(...))     only lines this window hasn't stored yet │
11. ocr(blurred) if text < 40ch  inert today: no tesseract binary         │
                                                                          ▼
                                                              counters, console
```

Three things to notice:

- **Step 2 precedes step 3.** An excluded surface is never even captured into
  memory, let alone written.
- **Step 7 exists because of step 6.** A browser's address bar is only readable
  once the UIA tree has been walked, so the URL check must come *after* the text
  is gathered and must discard it.
- **Step 8 precedes step 9.** `bus.tick` passes only `blurred` to `save_thumb`.
  The clean frame is a local variable that dies with the tick.
- **Step 5 is where "worth capturing" is decided, and it has to see text.** The
  first gate, a 64-bit dhash, missed a one-message chat scroll 7 times in 8 (D18).
- **Step 10 stores what's new, not what's visible.** A text block is the lines
  that appeared since the window's earlier captures. To reconstruct "the whole
  screen at 11:00", read that window's blocks up to 11:00, not just the 11:00 one.

`FaceStage.process` returns a copy and leaves the source frame untouched, so the
unblurred frame stays available in memory for consumers that legitimately need it
(shoulder-surf warning) while never being persistable.

---

## Insights (D31)

Read-only, from `frames` (and counts from `text_blocks`, `audio_segments`,
`cards`). Each frame lasts until the next one, at most `ACTIVE_GAP_S`; Jimmy's
own windows are skipped. Pieces → per app, per hour, contiguous runs, top
titles, switches, longest run; the week heatmap is the same over 7 days.
Served as `GET /insights?day=`; a usage question uses the same pieces for its
time window and matches its term against app names and window titles.

---

## Jimmy on its own (D32) and the curtain (D34)

- `Proactive.tick` runs on the bus loop: due reminders (time, or the active
  app/title matching), then once a minute the recap, deadline warnings and a
  focus offer; every 5 min a background scan of new text for deadlines (local
  model, yes/no). `on_capture` after a frame: a ≥ 45 min gap → RESUME.
- Cards it writes go through `bus._show_card`: muted kinds are dropped, the
  rest stored in `cards` (with `app`) and published like gate cards.
- Presence runs on its own thread: webcam frame → 640 px → YuNet (score ≥ 0.5)
  → the track (D39): a face near it refreshes it; none → its head-and-shoulders
  patch is template-matched on a 160×120 copy → identity per track (with a
  remembered face) → state. The frame is deleted in the same iteration. State
  changes go to `bus._on_presence`, which decides the curtain and publishes it.
  While you're away it looks once a second (a 40×30 difference) and runs the
  detector every 5 s or on movement.
- D39, your face only: per frame `(epoch ms, eye contact, lips moving, facing)`,
  yes/no/unknown, in a two-minute deque in RAM. `Asker.hear` checks a spoken
  line's `ts_start..ts_end` against it. Never written anywhere.

On disk, only after "remember my face" (D37): `data/owner_face.bin`, the owner's SFace
vectors encrypted with DPAPI; deleted by "forget my face".

New in the schema: `frames.url`, `cards.app` (both added to older databases on
open), `deadlines(id, seen_ts, due_ts, text, key UNIQUE, ref, state)` in the
capture DB, and `reminders(id, created, text, due_ts, app, state)` and (D35)
`settings(key, value)` (voice volume, mute) in Jimmy's memory DB.

---

## The audio path

```
WASAPI stream (48 kHz stereo int16)
        │
        ▼  (D87: the voice setup's `tap` takes the sound here while it runs)
        ▼  Resampler (D86): average channels, low-pass at 7.4 kHz, 16 kHz; its state runs across blocks; then the profile's lift (D87)
16 kHz mono int16
        │
        ▼  VadChunker: Silero v6 on 32 ms frames (WebRTC if it won't load), 10-frame pre-roll,
        │  700 ms silence closes; after 14 s a 250 ms breath does (D86); under 160 ms of voice: nothing
Segment(ts_start, ts_end, source, pcm)
        │
        ▼  queue(maxsize=64; full: the oldest goes, D86) ─► transcribe thread
        │
        ▼  D50: paused + PAUSE_WAKEWORD: the wake-word model hears the name? else the
        │  segment is dropped here, never decoded, never stored (D46 stores nothing anyway)
        ▼  Transcriber.transcribe   (D45, D86: initial_prompt = what's said to Jimmy + sayable open apps)
             RMS < 20?                     -> ""   (never decoded)
             under the floor (120, or the microphone's profile, D87)? -> kept only for Jimmy: the name, or an answer
             up to 6 s and no name in it?  -> name_score: does it *sound* like "Jimmy"?   (D87)
             no_speech_prob > 0.6 and avg_logprob < -0.5? -> drop segment   (D86)
             avg_logprob < -1.0?           -> drop segment
             text in HALLUCINATIONS?       -> ""
             only the prompt's words (>=3)? -> decoded again without it; kept if it says much the same (D86)
        │
        ▼  Joiner (D45): a line ending on "and / the / close / can you…" waits for the
        │  next one (speech within 1.2 s) and they become one line; else it goes alone
        │  (D52: with TURN_DETECTOR, a flagged line that sounds whole goes at once)
        ▼  non-empty only
Asker.hear(ts_end, source, text, ts_start)           (D25, D39; D45: windows by ts_start)
   "…Jimmy…" (up to 3 words before it)  ─┐
   follow-up window after a spoken answer ├─► for Jimmy: source = 'command'
   eye contact + lips + a request          ┘
        │
        ▼
audio_segments row (+ audio_fts index)
```

**Why the filtering exists.** Whisper invents text when handed non-speech. On
this machine, silence decoded as `"you"` and white noise as `"Thanks."` Unfiltered,
that would quietly fill the corpus with utterances nobody said — and then feed the
Stage 3 trigger gate phantom evidence. An empty string is the correct and common
answer.

**Why there is a pre-roll.** Without it every segment opens mid-syllable and the
first word of each utterance is clipped, which measurably hurts transcription.

**On a sensitive surface only the name is heard (D13, D98).** While the focused surface is excluded and no other
app holds the microphone, `_on_audio` stores nothing and passes the line to `hear(name_only=True)`, as when
paused; a line begun before the last private tick counts as private too. (Until D98 the microphone was switched
off.) If another app holds the mic, a call is on and recording continues. A URL-excluded page stays excluded
while its window and title are unchanged, and its address is read again every 10 s: another address, or for an app
that isn't a browser none three times, lifts it. The lock screen still switches the microphone off.

**A line is decoded at its first breath (D98).** `VadChunker.on_peek` queues the line so far (`Segment.peek`) after
`SEG_BREATH_MS` of quiet; if the finished line has no more voice in it, `_drain` uses that result. A short order to
Jimmy that no rule knows goes through `Transcriber._as_order`: candidates by consonants (`lookalikes`), then
Whisper's own likelihood for each against the sound (`fits`).

**Loopback is off by default.** Recording the far end of a call is a consent
problem, not a feature flag. Mic-only is cheaper to design in now than to retrofit.

---

## Schema

Follows `AMBIENT_LAYER.md`. `evidence` is declared `TEXT` rather than the spec's
`JSON`, because SQLite gives an unrecognised type name NUMERIC affinity and would
coerce numeric-looking payloads; the content is still JSON.

```sql
capture_windows(id TEXT PK, opened_at INT, closed_at INT, kind TEXT)
frames(id INT PK, ts INT, window_id TEXT, app TEXT, title TEXT,
       thumb_path TEXT, face_count INT)
text_blocks(id INT PK, frame_id INT, source TEXT /* 'uia' | 'ocr' */, text TEXT)
audio_segments(id INT PK, ts_start INT, ts_end INT, window_id TEXT,
               source TEXT /* 'mic' | 'loopback' */, speaker_ord INT, text TEXT)
cards(id INT PK, ts INT, type TEXT, line TEXT, evidence TEXT, state TEXT)
```

**There is no `faces` table and no `people` table.** That absence is the design,
and `tests/test_stage1.py` asserts it.

`cards` holds every card shown (Stage 3); `state` becomes `dismissed` when × is
clicked in the overlay (Stage 4).

```sql
embeddings(id INT PK, ref INT /* > 0 text_blocks.id, < 0 -audio_segments.id */,
           ts INT, model TEXT, chunk TEXT /* <= 800 chars */, vec BLOB /* float32, unit length */)
           -- D52, VECTOR_INT8: new rows are a float32 scale + int8 (dim + 4 bytes); both kinds read
```

Stage 5 (D24): a background thread embeds new captures every 60 s with local
bge-m3; `ambient index` backfills. Pruning captures must prune their
embeddings too.

Timestamps are epoch **milliseconds** throughout.

### Full-text search

Two external-content FTS5 tables, `text_fts` over `text_blocks` and `audio_fts`
over `audio_segments`, each kept in step by insert/delete/update triggers.
External content means the index stores no second copy of the text.

`Store.search` unions both and orders by `bm25`, so one query spans what you saw
and what was said:

```
ambient search "trigger gate"
Mon 21 Sep 01:37  [screen/uia]  bus.py - Jimmy
    ...the [trigger] [gate] is a cost control as much as...
Mon 21 Sep 01:41  [audio/mic]   mic
    ...tune the [trigger] [gate] before stage four...
```

---

## What is stored, and what is not

| Stored | Not stored |
|---|---|
| Window app name and title | Any raw, unblurred frame |
| Exact UI text (UIA), OCR text | Face embeddings or any biometric template |
| Blurred thumbnails (~27 KB each; D52 opt-in: 480 px when the UI text didn't change) | Anything from an excluded surface |
| Transcribed speech, with source | Raw audio — only the transcript survives |
| Face **count** per frame | Face identity, names, or cross-window links |
| Capture window open/close times | Any link between a person today and tomorrow |

**Footprint:** the first real hour, under the old gate, was **2.0 MB/h** (~26 KB
per thumbnail, 96 % of ticks skipped), i.e. ~0.5 GB for 8 h/day for 30 days. The
finer D18 gate captures more, because it stops missing scrolls and new messages,
so that is a floor. Re-measure from the next run. The text DB is negligible
beside the images, and smaller still now that only new lines are stored.

**Forgetting a span (D39).** `Store.forget(since, until)`, only after a spoken or
typed yes (or `ambient forget`): embeddings by the ids they point at, then
`text_blocks` of frames in the span (so the FTS delete triggers run), `frames`,
`audio_segments`, `cards`, `deadlines` seen then, closed capture windows left
empty; the thumbnail files and empty day folders; Jimmy's `turns` (D51: and `recipes`) in the span.
Kept: remembered facts, reminders, settings. Then `compact()`: FTS `optimize`,
`VACUUM`, `wal_checkpoint(TRUNCATE)`. No schema change; Jimmy's `settings` gains
`eye_contact`, `last_compact` and (D40) `eye_calibration`: JSON of 4 medians and 4
spreads (head turn, head tilt, iris x/y), a zone scale, and a lip threshold. No
picture, no face vector. A forget bumps `Store.generation`, which resets the
day-list and furniture caches; the overlay gets `data_changed` and rebuilds the
timeline window.

---

## Asking Jimmy (Stage 2)

```
question ─► Jimmy.ask
  1. memory.recall(question)          fts_query → memories_fts, top 5
  2. AmbientPlugin.context(question)
       time_window(question)          day ("yesterday", "on Tuesday") and/or clock
                                      ("between 10:40 and 11:10", "at 3pm", "after 11")
       search_captures ─► Store.search(fts_query, since, until, 48-token snippets)
       if a time was named OR nothing matched:
         coverage(frame_times)        FIRST: "N captures; nothing captured 10:47–10:59 …"
         Store.activity(window)       app/title, first + last seen, how many captures
         Store.speech(window)         what was said
  3. render_context                   dedupe, ≤ 6000 chars, priority order:
                                      memory → coverage → keyword hits → activity → speech
  4. messages = system rules + <context>…</context>
              + last 6 chat turns + the question
  5. llm.chat_stream (chat)  ─► NVIDIA ─► <think> stripped ─► shown token by token
     llm.chat (Jimmy.ask)    ─► the same, returned whole
  6. both turns saved to jimmy.db
```

**Why a coverage line.** Captures are samples, not a recording. Without being told
where the holes are, the model filled a 15-minute uncaptured stretch with "an
active conversation" (D18). Coverage names every gap of 5+ minutes as unknown, and
it goes ahead of everything else so the context budget can't cut it off.

**Only step 5 leaves the laptop**, and only when a key is set. What it carries is
exactly `render_context`'s output, which `/context` in chat prints verbatim.
Without a key, step 5 is skipped and the answer is that same context, marked
offline.

**Why `fts_query` quotes every word.** Questions are free text, and FTS5 treats
`NOT`, `OR`, `NEAR(`, `*` and stray quotes as syntax. Unquoted, "C++ is NOT
working" is a query error, or a different query. Quoted and OR-joined, any
question is a valid search, and filler words ("what", "earlier", weekday names)
are dropped first. A question with no topic words skips keyword search and gets
the activity timeline instead.

### Jimmy's memory schema (`data/jimmy.db`)

```sql
memories(id INT PK, ts INT, source TEXT, text TEXT)   -- + memories_fts (external content)
                                                      -- D41: + an UPDATE trigger, so edits re-index
turns(id INT PK, ts INT, session TEXT, role TEXT /* 'user' | 'assistant' */, text TEXT)
goals(id INT PK, created INT, text TEXT, state TEXT /* active|done|deleted */, done_ts INT)  -- D41
traces(id INT PK, ts INT, heard TEXT, via TEXT, route TEXT, steps TEXT /* JSON */, said TEXT, ms INT,
       wait_ms INT)  -- D42; D45: wait_ms (behind another request) apart from ms (working), and
                     -- steps carry ms (model) + tool_ms; pause/resume rows name their source in via
                     -- D47: + prompt, cached, out (tokens); D48: + check (✓/✗); D49: + speculative
recipes(id INT PK, ts INT, app TEXT, request TEXT, steps TEXT /* "type into “Search” → Enter in “Search”" */,
        uses INT)    -- D51, only with AGENT_RECIPES: control names in order, never typed text;
                     -- ≤ 50 per app; deleted with the span by "forget"
```

D51: with `JIMMY_OTEL=1` each trace row is also appended to `data/logs/otel.jsonl` as
OTLP JSON spans: names, timings, token counts, check results. No heard or said text and
no tool arguments.

D42: each agent step sends the model `<status>` (Jimmy's live state), `<you>` (the
wiki's index), `<lists>`, `<screen>` (the window in front's control names, numbered,
with rough positions; nothing from excluded windows), the last three turns and the
request (D47: in the order `<you>`, `<lists>`, `<status>`, `<open>`, `<rejected>`, `<screen>`,
`<conversation>`, so the provider can cache the prefix; D48: with the core tools and the
groups the request names, not all 54; D51: a window with no controls adds its OCR text
from the latest blurred thumbnail, and with `AGENT_RECIPES` up to two recipes); read tools add their results (a look at the screen sends the latest blurred
thumbnail with numbers drawn on). The wiki's daily compile sends memories, goals, the
user's own questions to Jimmy (14 days) and the titles of their most-used windows.
`data/okf/` holds the wiki (Markdown, never committed).

D41: the tool pick sends the model the request, the last turn, and `<state>`: the
waiting reminders, active goals and memories (text + id, ≤ 12 each). A screen
question sends the window's latest thumbnail (blurred, never excluded) to a vision
model with its text. Both only with a key set.

**The voice (D85):** with ElevenLabs chosen, each sentence Jimmy is about to say goes to
`api.elevenlabs.io` and comes back as PCM, kept in RAM until it is said. Otherwise speech never leaves the PC.

**At rest (D82):** both databases (and their write-ahead logs) are SQLCipher files; thumbnails are
DPAPI blobs named `.jpg`. A plain database is converted on first open: copy, compare row counts,
check integrity, then replace; in use, no space or any mismatch leaves it plain until the next start.
Old thumbnails are encrypted in the background once (`thumbs/.encrypted` marks it done).
`vault.read` takes either kind.

A separate file from `ambient.db` on purpose: captures will be pruned by a
retention policy one day, and memory must not be.

---

## The trigger gate (Stage 3)

```
frame / speech ─► Gate (Tier 1)
  moment = one (app, title) stretch; ends when the window changes
    drop screen furniture: lines already seen in ≥ 3 capture windows (D22)
    ended, ≥ 60 s and ≥ 200 chars of what's left?
      words(moment) − stopwords − GENERIC
      keep rare ones: 0 < share ≤ 3 % of text blocks BEFORE the moment start
      Store.search(OR of up to 6, until = moment start − 2 h: a different sitting)
      hit in another window, sharing ≥ 2 stems, not used before?  ─► Candidate RECALL
  speech ends in "?" (4+ words) ─► same lookup ─► Candidate RECALL
  intent stated, nothing related for 10 min, no FOCUS card for 45 min ─► Candidate FOCUS
  limits: cooldown · ≤ 4 cards/h · ≥ 10 min gap · no repeat · ≤ 20 candidates/h
Candidate ─► CardEngine (Tier 2): <now> + <evidence> ─► model, thinking on
  reply ─► last JSON {"speak", "line", "why"} ─► line ≤ 7 words? ─► Card
Card ─► cards(ts, type, line, evidence JSON, state='shown') + console
```

Tier 2 runs on the local model (D20), so card decisions stay on the laptop. The
exception is a RECALL the local model says yes to: that one candidate's "now"
(≤ 1,500 chars) and the matched earlier item go to the cloud model for a second
opinion (D22). On the recorded data, that happened a few times in 1.18 h.

---

## Ephemerality, concretely

A face embedding is a biometric template under India's DPDP Act whether or not it
is persisted. The design shrinks exposure rather than pretending to eliminate it:

- Vectors live in `FaceStage._vectors`, keyed by capture window id.
- Comparison happens **within one window only**, cosine ≥ 0.363.
- When the window closes — idle 120 s, or 15 min old — the dict entry is dropped.
- `FaceStage` raises `TypeError` on `__getstate__` and `__reduce__`, so it cannot
  be pickled into a cache, a log, or a subprocess by accident.
- Nothing survives the process.

The same person tomorrow is a new stranger with no link to today. That is the
whole point, and it is why the counts are per-window ordinals ("face 1, face 2")
rather than identifiers.

## The map path (D92)

"Jimmy, plan two days in Jaipur" → `direct.whole` (code) or the agent's tool pick → `atlas.tool` → `jimmy/maps.py`
(place → sights → days → routes → weather, one request a second per service) → a sentence written in code, spoken; the view
goes to the Map tab (`GET /map`), the trip into `trips.bin`, encrypted like the captures. The Map tab's own search box calls the
same functions (`GET /map_do`). Tiles: page → `ipcMain "tile"` → tiles.openfreemap.org, kept in memory.

Out: place names, coordinates and tile numbers. In the captures database: nothing.

**D96.** Where you are: Windows' location (all its switches on; rounded, ten minutes in RAM) → home → the IP address's city. A name: the
user's own places → a link, coordinates or plus code → the services → Overture's file; every answer is scored against the words
and one below `GOOD` is only offered. **D97:** a place none of them has (or only its area) opens as a search in the user's browser; Google's
page address holds the pin (`!3d…!4d…`), read by UI Automation, kept for the session and used for the route. "The address I copied" / "this place": the clipboard or the Google Maps address in front, read
then and only then. Traffic: Google Maps opens in the user's browser; its words are read by UI Automation, matched in memory, dropped.

## What a request brings with it (D96)

`Agent.context`: wiki index, lists, status, windows, screen, then what this request points at: `<page>` (the browser's address),
`<clipboard>` (only when copying is mentioned), `<memory>` (`brain.recall`), `<conversation>` (the last five requests of 15 minutes with
what was done and what came back, RAM only), `<now>`. All of it goes to the model that answers, as data.

## Pointing at a line (D92)

Card or line → `GET /find?id=&text=` → the saved screenshot is decrypted, read by Windows' OCR in memory, matched to the
line → boxes as fractions of the picture. Nothing is stored.
