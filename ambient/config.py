"""Tunables for the ambient layer.

Every value here is a calibration knob. The defaults are reasoned starting points,
not measured truths -- real hardware drifts and real footage disagrees with papers.
Tune against recordings, then record what you learned in DECISIONS-AND-WHY.md.
"""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
from jimmy import install as _install  # noqa: E402  (D60: one data folder for both halves)
DATA_DIR = Path(os.environ.get("JIMMY_AMBIENT_DATA") or _install.DATA)
MODELS_DIR = Path(os.environ.get("JIMMY_AMBIENT_MODELS") or ROOT / "models")
DB_PATH = DATA_DIR / "ambient.db"
THUMB_DIR = DATA_DIR / "thumbs"
EXCLUSIONS_FILE = DATA_DIR / "exclusions.txt"  # optional user additions, one pattern per line

# --- screen ---------------------------------------------------------------
FRAME_INTERVAL_S = 2.0
# Change gate (D18). A 64-bit dhash was blind to text: scrolling a chat by one
# message read as "unchanged" in 7 of 8 real screens. Now: grey 160x90, count
# pixels that moved by more than GATE_PIXEL_DELTA. Measured on real screens:
# one-message scroll 2-15 % of pixels, cursor blink 0.01 %.
GATE_GRID = (160, 90)
GATE_PIXEL_DELTA = 12        # grey levels; below this is compression shimmer
# >= this % of pixels changed -> capture. 0.5 left a synthetic thin-text dark
# chat scroll at 0.6 %, too close to call; 0.25 is 25x a cursor blink (0.01 %)
# and >10x a taskbar clock tick (~0.02 %).
GATE_CHANGED_PCT = 0.25
THUMB_WIDTH = 1280           # D27: large enough to read when opened big (was 640; ~2-3x storage)
THUMB_JPEG_QUALITY = 65
# D38: Huffman-optimised, progressive JPEG: measured -9.5 % on 80 real thumbnails,
# decoded pixels identical, +6 ms to encode. Free disk, no quality change.
THUMB_JPEG_OPTIMIZE = True
# D38: OpenCV's default pool (16 threads) spent 3x the CPU on these tiny networks:
# YuNet 640 px 65 ms CPU on 16 threads vs 20 ms on 1, at 8.5 vs 21.5 ms wall, both
# far inside a 2 s tick or a 250 ms webcam frame. One thread, same outputs.
CV_THREADS = 1
# Faces are found at this width before blurring. It was 640 while thumbnails are
# 1280 (D27), so a face too small to find at 640 could be legible in the thumbnail.
# D38 spends some of the CPU saved above on finding them at full thumbnail size.
FACE_DETECT_WIDTH = 1280

# --- text extraction ------------------------------------------------------
# Measured on a live Electron window: 317 nodes / 4.8k chars / ~230 ms. Chromium
# maps the DOM deep, so depth 12 cut the page off entirely. A 0.6 s budget is
# under a third of the 2 s interval, which leaves the loop plenty of slack.
UIA_MAX_NODES = 1200         # hard ceiling on the foreground-window tree walk
UIA_MAX_DEPTH = 30
UIA_BUDGET_S = 0.60          # abandon the walk past this, whatever we have is what we get
UIA_MIN_CHARS = 40           # below this, the window is probably canvas-rendered -> try OCR
OCR_ENABLED = True           # silently inert if the Tesseract binary is absent
# D51 (A7): "auto" tries Windows' built-in OCR (Windows.Media.Ocr via `pip install winocr`),
# then Tesseract; "windows" / "tesseract" pick one. OCR_LANG is a Windows OCR language tag
# (installed OCR languages: Get-WindowsCapability -Online -Name "Language.OCR*").
OCR_ENGINE = "auto"
OCR_LANG = "en"

# --- face stage (ephemeral; see AMBIENT_LAYER.md Stage 1b) ----------------
FACE_SCORE_THRESHOLD = 0.7
FACE_NMS_THRESHOLD = 0.3
FACE_TOP_K = 50
FACE_COSINE_THRESHOLD = 0.363  # OpenCV's own SFace reference value -- tune against real footage
FACE_BLUR_MARGIN = 0.25        # expand the box before blurring; detectors clip ears and chins
# Absolute pixel grid the face is crushed to before blurring. Swept against
# re-detection: a size-relative grid left ~11px of structure and YuNet still
# found the face in the saved artifact. At 4 the features are gone but a warm
# blob remains, which is what the recall timeline actually needs.
FACE_BLUR_GRID = 4

# --- capture window boundary (AMBIENT_LAYER.md open question 2) ----------
# One window per app, kept alive while you keep coming back to it. Closing on
# every app switch was the first attempt and it was wrong: alt-tabbing minted a
# new window per frame, so the face dict was discarded before it could tell two
# people apart. A window now dies from neglect or old age, not from a glance
# elsewhere. This is still the tunable that most changes behaviour.
WINDOW_IDLE_S = 120          # unfocused this long -> the window closes, faces forgotten
WINDOW_MAX_S = 15 * 60       # hard ceiling even if the app never loses focus

# --- audio ----------------------------------------------------------------
SAMPLE_RATE = 16000          # what both WebRTC VAD and Whisper want
CAPTURE_MIC = True
# None = the Windows default input. Otherwise a case-insensitive part of the
# device name, e.g. "Microphone Array" for the laptop mic when no headset is on.
MIC_DEVICE: str | None = None
SILENCE_WARN_S = 600         # say so once if the mic hears nothing speech-loud for this long
CAPTURE_LOOPBACK = False     # default off: recording the far end of a call is a consent problem
VAD_AGGRESSIVENESS = 2       # 0..3, higher = more aggressively calls things non-speech
VAD_FRAME_MS = 30            # WebRTC VAD accepts 10, 20 or 30 only
VAD_SILENCE_MS = 700         # trailing silence that closes a segment
SEG_MIN_MS = 400             # shorter than this is a cough, not a sentence
SEG_MIN_VOICED_MS = 160      # D86: ...and this much of it must be speech ("Yes." is ~250 ms)
SEG_SOFT_MS = 14000          # D86: past this, the next breath (SEG_BREATH_MS) ends the segment
SEG_BREATH_MS = 250
SEG_MAX_MS = 28000           # force a cut so one monologue cannot grow unbounded (Whisper's window is 30 s)
# Multilingual (D19): the human speaks English and Hindi/Hinglish near the laptop,
# and the English-only distil-small.en garbled it. Measured: ~1 GB VRAM, 4 s of
# English in 0.6 s, English output identical. Hindi comes out in Devanagari.
WHISPER_MODEL = "large-v3-turbo"
WHISPER_LANGUAGE: str | None = None   # None = detect per segment; "en" to force English
# D36: the human speaks English and Hindi, nothing else. Detection still runs, but
# only these can win: a segment detected as anything else (it guessed Urdu, Korean,
# Danish on 2026-10-02) is decoded again as whichever of these scored higher.
# Urdu's score counts toward Hindi: spoken, they're one language.
WHISPER_LANGUAGES: tuple[str, ...] = ("en", "hi")
WHISPER_DEVICE = "cuda"
WHISPER_COMPUTE = "int8"
WHISPER_BEAM = 5             # D86: was 1 (greedy)
WHISPER_FALLBACK_MODEL = "small"   # multilingual too
# D45: tell Whisper the names of the open apps (an initial prompt, refreshed each minute):
# 2026-10-05 heard Chrome as "room"/"Roam"/"Rome" and Claude as "cloud code"/"Plot".
# A transcript made only of the prompt's own words is dropped (a prompt can be echoed
# from noise). NOT yet measured on recordings: compare misheard names before and after,
# and set this False if silence starts coming back as app names.
WHISPER_PROMPT = True

# Whisper invents text when handed non-speech: measured here, silence decoded as
# "you" and white noise as "Thanks." VAD lets some of that through, so the
# decoder output is filtered too. Loosen only with recordings to justify it.
MIN_SEGMENT_RMS = 120.0      # int16 RMS; below this the segment is never decoded
MIC_OFFER_S = 25             # D87: a new microphone is offered its setup this long after it's opened
QUIET_SEGMENT_RMS = 20.0     # D87: between this and MIN_SEGMENT_RMS a line counts only if it's for Jimmy
NAME_MIN = 0.05              # D87: how sure Whisper must be of "Jimmy" with no hint. Synthetic voices: names 0.05-0.95,
NAME_HINTED_MIN = 0.5        # lookalikes ("chimney", "Timmy") under 0.04, one at 0.07. And with the hint in front.
NO_SPEECH_MAX = 0.6          # drop a decoded segment above this no-speech probability
AVG_LOGPROB_MIN = -1.0       # drop a decoded segment the model is this unsure of

# --- trigger gate, Tier 1 (Stage 3, D19) -----------------------------------
# Local rules only: no LLM. Every value here is a first guess, tuned by
# `ambient replay` against the <= 10 cards/hour GO gate, not by intuition.
MOMENT_MIN_S = 60            # a moment shorter than this ends without a RECALL look
MOMENT_MIN_CHARS = 200       # ...or with less new text + speech than this
# The earlier moment must be a different sitting (D22). At 30 min, most false
# RECALLs were "the same chat you had open minutes ago", which the blind judges
# rejected as nothing to recall.
RECALL_MIN_AGE_S = 2 * 3600
RECALL_TERMS = 6             # distinctive words taken from a moment
RECALL_MAX_TERM_SHARE = 0.03  # a word in > 3 % of all text blocks is not distinctive
RECALL_MIN_SHARED = 2        # distinctive words an earlier hit must share
# A line seen in this many capture windows is screen furniture (sidebar, friend
# list, own name, buttons), not content, and is ignored for RECALL (D22). The
# blind judges rejected all 21 RECALL candidates; every false card rested on it.
PERSISTENT_LINE_WINDOWS = 3
FOCUS_DRIFT_S = 10 * 60      # off-intent this long -> a FOCUS candidate
# General tools serve any intent, so being in them never counts as drift (D22):
# the judges rejected FOCUS cards fired while the user was in Claude.
FOCUS_NEUTRAL_APPS = {"claude.exe", "code.exe", "windowsterminal.exe", "powershell.exe",
                      "cmd.exe", "explorer.exe", "searchhost.exe"}
FOCUS_REPEAT_S = 45 * 60     # after a FOCUS card, no more FOCUS for this long: one nudge, not nagging
MAX_CARDS_PER_HOUR = 4       # hard cap, rolling hour (the spec's gate is <= 10)
MIN_CARD_GAP_S = 10 * 60     # never two cards closer than this
MAX_CANDIDATES_PER_HOUR = 20  # cap on Tier 2 (cloud) calls, rolling hour
DISMISS_COOLDOWN_S = 30 * 60  # after a dismissal (wired by the Stage 4 overlay)

# --- recall timeline, Stage 5 (D24) -----------------------------------------
INDEX_EVERY_S = 60           # embed new captures for meaning search this often while running

# --- insights: where the day went (D31) -------------------------------------
# Frames are written only when something changes, so time is estimated: each
# frame counts until the next, up to this cap. A longer gap is away / idle.
ACTIVE_GAP_S = 300

# --- Jimmy on its own (D32) --------------------------------------------------
# Each of these only touches Jimmy: it notices and shows a card. Anything that
# would act on the world (set a focus, open a page, add an event) waits for a yes.
RESUME_GAP_S = 45 * 60       # back after this long without a capture -> "Left off: …"
SUGGEST_FOCUS_WINDOW_S = 20 * 60   # one window this much of the last N min, no focus set ->
SUGGEST_FOCUS_SHARE = 0.6          # ...offer it as the focus
SUGGEST_FOCUS_EVERY_S = 2 * 3600   # at most one offer this often
RECAP_HOUR = 21              # the day's recap card shows at/after this local hour (once a day)
RECAP_MIN_ACTIVE_S = 30 * 60  # ...if at least this much was on screen
DEADLINE_SCAN_S = 300        # look for deadlines in new text this often
DEADLINE_MAX_DAYS = 45       # a date further out than this is not a deadline worth a card
DEADLINE_CHECKS_PER_HOUR = 20  # local-model yes/no calls, at most
DEADLINE_EVE_HOUR = 17       # the day before: warn at/after this hour; on the day: after 7
MUTE_AFTER_DISMISSALS = 3    # this many dismissals of a card kind in one app (14 days),
MUTE_WINDOW_DAYS = 14        # ...and none used -> that kind stays quiet in that app
NAV_WINDOW_S = 45            # after Jimmy shows you something, "next", "scroll down",
                             # "close" work without saying "Jimmy" for this long (D33)
OFFER_WAIT_S = 30            # "add it?" -> a bare "yes" counts for this long
TIMER_SHOW_S = 3600          # D39: timers and reminders due within this long count down on the pill
COMPACT_AFTER_AWAY_S = 600   # D39: away this long -> tidy the database (VACUUM + index merge)...
COMPACT_EVERY_H = 24         # ...at most this often
WIKI_EVERY_H = 24            # D42: the model-written wiki pages, recompiled while away, this often

# --- privacy curtain: presence from your own webcam (D34, D39) ---------------
# D39: your face is found once, then the place you sit is followed. Where you look
# never matters; only leaving the picture brings the curtain.
PRESENCE = True              # False: no webcam at all
PRESENCE_CAMERA = 0          # OpenCV camera index (D65: settings' camera_index wins)
PRESENCE_START_DELAY_S = 15  # D65: the camera starts after the voice models, not beside them
# D70: Jimmy gives the camera away before another app has to fail to open it (many webcams
# can't be shared, and Windows only records an app that *got* the camera). The signs that
# something else wants it: another app on the mic (a call: Discord, Meet, Teams, Zoom), one of
# these programs running, or one of these window titles in front. Back CAMERA_RETAKE_S after.
CAMERA_YIELD_RUNNING = {"obs64.exe", "obs32.exe", "streamlabs obs.exe", "streamlabs desktop.exe"}
CAMERA_YIELD_TITLES = {"camera"}          # Windows' Camera app (its exe is a shared frame host)
CAMERA_RETAKE_S = 10
CAMERA_RELEASE_MIN = 30                   # "Jimmy, let go of the camera": for this long
# D71: the camera only while you're away from the keys (the owner's sole webcam stays free):
# no input for PRESENCE_IDLE_AFTER_S -> one look of up to PRESENCE_CHECK_S, then it's let go.
# Seen: the next look after PRESENCE_RECHECK_S. Not seen: the curtain, until your next input.
# "always": D39's continuous look (eye contact and "did you speak" need it).
CAMERA_MODE = "idle"
PRESENCE_IDLE_AFTER_S = 300  # D89: was 90; the user picks it (Settings, Camera: curtain_after_s)
PRESENCE_CHECK_S = 6
PRESENCE_RECHECK_S = 300
PRESENCE_FPS = 4
PRESENCE_CAMERA_FPS = 5      # D38: ask the camera for 5 fps, not its 30: we read 4, it decoded 30
PRESENCE_MIN_FACE = 0.06     # ignore faces narrower than this share of the frame (far away)
AWAY_S = 1.5                 # D39: out of the picture this long -> away -> curtain (was 6 s,
                             # when a turned head looked like "no face"; now it's followed)
AWAY_CHECK_S = 5             # D39: curtained because you left: look for you this often...
AWAY_MOTION = 6.0            # ...or at once when the picture moves this much (mean grey change, 40x30)
PRESENCE_KEEP_SCORE = 0.5    # D39: detector score that keeps a followed face (a turned head scores
                             # low); a new face still needs FACE_SCORE_THRESHOLD and to face the screen
FOLLOW_MIN = 0.5             # D39: template match that says you're still there when your face isn't seen
BLIND_MAX_S = 120            # D39: no face at all this long -> the template is no longer trusted
                             # (it could be matching the empty chair): looking up lifts it again
WATCHED_S = 1.0              # a second face this long -> someone's looking
RETURN_S = 0.6               # one face facing the screen this long -> curtain lifts
CURTAIN_WHEN_AWAY = True     # D89: False = "Never": no idle look either
CURTAIN_CHECK_FIRST = False  # D89: True: your input lifts it only after a look (up to PRESENCE_CHECK_S)
# Someone else looking: "full" curtain only on a sensitive surface (banking,
# password field), as the spec's shoulder-surf warning says; otherwise Jimmy
# hides its own panels and warns in the pill.
CURTAIN_WHEN_WATCHED = "sensitive"   # "always" | "sensitive" | "never"
# --- your face, remembered (D37): only on "remember my face", DPAPI-encrypted ----
OWNER_MATCH = 0.42           # cosine to your template; OpenCV's same-person line is 0.363, a bit stricter here
STRANGER_S = 2.0             # someone who isn't you, at the screen, this long -> curtain
# D39: who a face is gets judged when it appears, then re-checked now and then; the
# D37 version judged every half second, and one dim frame dropped the curtain on you.
ID_EVERY_S = 0.25            # a new face: look this often until it's you...
ID_TRIES = 6                 # ...or this many looks (~1.5 s) without a match -> not you
REVERIFY_S = 15              # you, followed: re-check this often
OWNER_KEEP = 0.30            # two re-checks below this (OpenCV's same-person line is 0.363) -> not you
CURTAIN_WHEN_STRANGER = True
ENROL_FPS = 8                # frames a second while capturing (preview + checks)
ENROL_TIMEOUT_S = 90
ENROL_MIN_LIGHT = 70         # face-region mean grey: darker than this -> "turn on a light"
ENROL_MAX_LIGHT = 210        # brighter -> "too much light on your face"
ENROL_MIN_SHARP = 30         # Laplacian variance of the face crop: below -> "hold still" (motion blur)
ENROL_MIN_AGREE = 0.5        # the straight-on samples must be this alike, or the capture is redone
DARK_FRAME = 12              # mean grey below this = covered lens / dark room -> presence off

# --- talking to Jimmy without its name (D39) ----------------------------------
# Your face only. Eye contact: head pose and irises inside the zone where you usually
# look, learnt as you work. Lips moving: the mouth patch changes between frames.
GAZE_LEARN_N = 120           # frames of you facing the screen (~30 s) before the zone is used
GAZE_ZONE = 2.5              # inside this many spreads of your usual yaw, tilt and iris position
GAZE_MIN_SPREAD = (0.05, 0.05, 0.02, 0.02)   # floors for those spreads, so the zone isn't a pinhole
GAZE_MIN_EYES = 24           # eye distance (px, 640-wide frame) below which irises aren't read
MOUTH_MOVING = 0.22          # mean change of the normalised mouth patch that counts as moving
MOUTH_SHARE = 0.3            # share of frames moving while a line was said -> you said it
EYE_CONTACT_ASKS = True      # looking at the screen + your lips moving + a request -> no name needed
FOLLOWUP_S = 10              # after Jimmy answers you aloud, your next line needs no name for this long
OTHERS_QUIET_S = 30          # someone else spoke near the mic this recently (a call, a video, a
                             # person): eye contact alone isn't enough; say the name

# --- seeing the screen (D41) ---------------------------------------------------
# A question about the screen sends its latest picture (the stored thumbnail: faces
# blurred, never an excluded window) with its text to a vision model in the cloud
# (jimmy/config.py VISION_MODELS). False: text only, as before D41.
VISION_SCREEN = True

# --- ask by voice, answers come to you (D25) --------------------------------
ASK_EVIDENCE = 6             # moments shown beside a spoken answer
LISTEN_WINDOW_S = 8          # after "Jimmy" alone, the next thing said (within this) is the question
VOICE_ANSWERS = True         # read spoken questions' answers aloud (Windows' built-in voice)
VOICE_MAX_CHARS = 220        # read at most this much: the first sentences that fit (D31: was 320)
VOICE_RATE = 1               # SAPI speaking rate, -10..10
VOICE_VOLUME = 55            # 0..100; D35: 100 was too loud. "Jimmy, speak softer/louder" changes it
CONVO_S = 180                # questions this close together are one conversation (D27)
CLARIFY_WAIT_S = 20          # after Jimmy asks "now, or earlier?", wait this long for the reply (D28)
# D45: a listening window is checked against when you *started* speaking, not when
# Whisper finished: a long request begun 4 s after "Jimmy" ended outside the 8 s and
# was stored as ambient speech (2026-10-05). This much grace past the window's end.
WINDOW_GRACE_S = 1.0
# D46 (the human, 2026-10-05): a pause stores nothing, but Jimmy still hears its name,
# so "Jimmy, resume" works by voice. While paused only lines with the name (or the reply
# right after a bare "Jimmy") reach the Asker; nothing is written to audio_segments, the
# gate never sees speech, and no line is taken without the name. False: the mic is off.
LISTEN_WHILE_PAUSED = True
YES_EVERY_S = 30             # D45: a bare "Jimmy?" gets a spoken "Yes?" at most this often
CALL_HINT_EVERY_S = 60       # D45: "on a call: say Jimmy first" on the pill at most this often
# D45: a segment ending on a dangling word ("maximize the window and", "can you close")
# waits for the next one if you go on within this gap (VAD's own 0.7 s silence and the
# pre-roll aren't counted: about 2 s of real pause), and they're heard as one line.
JOIN_GAP_MS = 1200

# --- the footprint (D47): do the same work with less of the PC -----------------------
# Background threads (indexer, compaction, wiki, deadline scan) run in Windows'
# efficiency mode (EcoQoS) at below-normal priority. The voice path never does.
ECO_BACKGROUND = True
# On battery, or with the CPU above CPU_BUSY_PCT for CPU_BUSY_S: skip indexing, wiki
# builds and compaction, and look through the webcam half as often. Capture and voice go on.
LOAD_AWARE = True
CPU_BUSY_PCT = 85
CPU_BUSY_S = 30
# No keyboard or mouse for IDLE_TICK_AFTER_S and the screen not changing: tick every
# IDLE_FRAME_INTERVAL_S instead of FRAME_INTERVAL_S. Any change returns to 2 s at once.
IDLE_TICK_AFTER_S = 60
IDLE_FRAME_INTERVAL_S = 6.0
# Same window and title as the last tick: grab first, and if the desktop presented
# nothing new (DXGI timed out), stop there, before the password-focus check (a UI
# Automation call). A password box can't take focus without the screen changing.
SKIP_UNCHANGED_CHECKS = True
# act.controls reads every control's properties in one UI Automation call (a cache
# request) instead of ~10 cross-process reads each. Falls back to the old walk on error.
UIA_CACHE = True

# --- the agent (D48) ------------------------------------------------------------------
# A1: each step sees the core tools plus the Jimmy features its words point at (picked in
# code), and `more_tools` for the rest: ~1,300-1,700 tokens of tools instead of ~3,100.
AGENT_TOOL_RETRIEVAL = True
# A4: after every action, code checks the effect (the box holds the text; the page or
# title changed) and tells the model ✓ or ✗.
VERIFY_ACTIONS = True
# A3 (D49): a plan can carry its first concrete actions; after the yes they run with no
# model call between them while each control still matches and each check passes.
SPECULATIVE_ACTIONS = True

# --- asking only when unsure (D55: the human's amendment of non-negotiable 1, 2026-10-31) ----
# "I don't want to say yes every time; ask me when you're not sure." "when_unsure": an action
# that is reversible (policy.REVERSIBLE) and whose control Jimmy is sure of (policy.sure) runs
# without a yes, shown first with AUTO_GRACE_S to say "stop"; a plan whose steps name nothing
# risky starts on its own and asks at the first step it isn't sure of. "always": every action
# waits for a yes, as in D42-D53.
AUTONOMY = "when_unsure"
AUTO_GRACE_S = 1.2           # the cursor on the control, "Pressing “Search”… say stop", then it's done
LOOK_UP_FACTS = False        # D79: "the newest one": a web search by itself before acting (D77). Off in the
#                              release: run often, it met Google's bot check. Without it the answer says
#                              "I couldn't confirm it's the newest." unless something read shows it.
DIRECT_ACTIONS = True        # D77: plain instructions are matched to the window in code, without a model
AUTO_MIN_FIT = 0.75          # sure only if the user's words hold at least this share of the control's name
AUTO_MARGIN = 0.25           # ...and no other control fits within this of it (else: "which one?")
STEP_SHOW_S = 0.6            # D57: the cursor holds on a control this long before each plan action

# --- voice and webcam, lighter (D50) ------------------------------------------------
# V1: which voice detector cuts the mic into segments. "webrtc" (D2's, 30 ms frames) or
# "silero" (D86: the default; a small ONNX model on 32 ms frames, the v6 file inside
# faster-whisper). If it won't load, Jimmy says so once and uses webrtc.
VAD_ENGINE = "silero"
SILERO_VAD_MODEL: Path | None = None  # None: the v6 file inside faster-whisper
SILERO_THRESHOLD = 0.5       # speech probability that counts a 32 ms frame as voiced
# V2: while paused (D46) only the name matters. With a wake-word model (openWakeWord,
# a custom "Jimmy" ONNX at WAKEWORD_MODEL), a paused segment reaches Whisper only if the
# model heard the name in it, so the GPU idles through a paused evening. Off: every
# paused segment is decoded, as in D46. Needs `pip install openwakeword` and the model.
PAUSE_WAKEWORD = False
WAKEWORD_MODEL = MODELS_DIR / "jimmy.onnx"
WAKEWORD_THRESHOLD = 0.5
# P5: you're at the screen and the picture hasn't moved: skip the face detector and keep
# the last look, at PRESENCE_STILL_FPS, looking properly at least every PRESENCE_STILL_MAX_S.
# Any motion (mean grey change >= PRESENCE_STILL_MOTION on 40x30) looks at once.
# NOT measured on the real camera: the threshold is a guess; eye contact needs real looks.
PRESENCE_STILL_SKIP = False
PRESENCE_STILL_MOTION = 1.5
PRESENCE_STILL_FPS = 1.5
PRESENCE_STILL_MAX_S = 2.0
# P6: the GPU budget (6 GB shared by Whisper, the cards model and bge-m3). After this many
# seconds away or paused, ask Ollama to unload its models (the next search reloads bge-m3,
# ~6 s). 0 = never. Whisper stays loaded: the name must still be heard.
# D53, measured: the two models hold ~3.2 GB of the 6; unloading takes 2 s; after it, bge-m3
# is back in 0.4 s and the cards model in 5.3 s (a cold disk after a reboot: 65 s).
GPU_RELEASE_AWAY_S = 600

# --- the agent, smarter over time (D51) -----------------------------------------------
# A5: after a screen task ends well, code writes a "recipe" (the app, the request, the
# control names used in order; never the typed text) to jimmy.db, and the next similar
# request in that app sees the best two as <how_it_went_before>. Deleted by "forget".
# NOT measured: run a repeated-task eval (steps on the second run) before switching on.
AGENT_RECIPES = False
# A7: a window with no readable controls (canvas, games, some Electron panes): the agent
# gets the OCR'd text of the latest blurred frame of it, as text it can't click.
OCR_FOR_AGENT = True

# --- voice and storage, later (D52) ---------------------------------------------------
# V3: a folder with an end-of-turn model (model.onnx + tokenizer.json, e.g. LiveKit's open
# turn detector). Asked only about lines the dangling-word rule would hold: at or above
# TURN_COMPLETE the line goes at once. None = the rule alone (D45). Needs onnxruntime and
# tokenizers. D53, measured with LiveKit's v0.4.1-intl (English + Hindi; 396 MB, in
# models/turn-detector, git-ignored): ~35 ms a line on one thread. Its output is a chance
# per token and stays small: 15 real cut-off lines 0.0001-0.086 ("Jimmy open" highest),
# 10 whole ones 0.09-0.50. At 0.1: 8/10 whole lines go at once, 0/15 cut lines (0.85 let
# none go). Hindi lines never reach it: `dangles` knows English words only.
TURN_DETECTOR: Path | None = None    # MODELS_DIR / "turn-detector" to switch it on
TURN_COMPLETE = 0.1
# V4: "sapi" (Windows' voice, English) or "kokoro" (Kokoro-82M via kokoro-onnx, on the CPU
# only while speaking, Hindi voices too). Kokoro falls back to SAPI if it can't load.
# NOT judged by ear yet.
VOICE_ENGINE = "sapi"
KOKORO_MODEL = MODELS_DIR / "kokoro-v1.0.onnx"
KOKORO_VOICES = MODELS_DIR / "voices-v1.0.bin"
KOKORO_VOICE = "af_heart"
KOKORO_VOICE_HI = "hf_alpha"
KOKORO_SPEED = 1.1
# P7: store new meaning-search vectors as int8 with a per-vector scale (1,028 bytes
# instead of 4,096). Old float32 rows still read. Proof first: tests/equiv_db.py, top-k
# overlap >= 99 % on the frozen copy of the real DB (D38 measured 99.5 % for int8).
VECTOR_INT8 = False
# P8: a frame whose screen text didn't change (a video, a cursor, an animation) is kept
# as a THUMB_SMALL_WIDTH thumbnail instead of THUMB_WIDTH. A frame with new text, or with
# too little UI text to rely on (OCR reads the thumbnail), stays full size.
SMALL_THUMBS_UNCHANGED_TEXT = False
THUMB_SMALL_WIDTH = 480

# --- the user's own choices (D60) ---------------------------------------------------------
# An installed Jimmy keeps what the user picked in onboarding and Settings in
# <data>/settings.json (jimmy/install.py). Applied over the defaults above, last, so
# everything in this file stays the reference. A development checkout has no settings.json
# and nothing here changes it.
if _install.SETTINGS.exists():
    _S = _install.settings()
    PRESENCE = bool(_S["webcam"])
    PRESENCE_CAMERA = int(_S.get("camera_index") or 0)     # D65: the camera that opened
    if _S.get("camera_mode") in ("idle", "always"):
        CAMERA_MODE = _S["camera_mode"]                    # D71
    CURTAIN_WHEN_AWAY = float(_S["curtain_after_s"]) > 0         # D89
    PRESENCE_IDLE_AFTER_S = float(_S["curtain_after_s"]) or PRESENCE_IDLE_AFTER_S
    CURTAIN_CHECK_FIRST = bool(_S["curtain_check_first"])
    GPU_RELEASE_AWAY_S = float(_S["gpu_release_away_s"])
    VOICE_ENGINE = str(_S["voice"]) or VOICE_ENGINE
    MIC_DEVICE = str(_S.get("mic_device") or "") or MIC_DEVICE      # D86
    if _S["whisper_model"]:
        WHISPER_MODEL = str(_S["whisper_model"])
    if _S["whisper_device"]:
        WHISPER_DEVICE = str(_S["whisper_device"])
        if WHISPER_DEVICE == "cpu":
            WHISPER_FALLBACK_MODEL = "base"          # CPU-only PCs: the lighter multilingual model
    if not _S["local_ai"]:
        INDEX_EVERY_S = 0                            # no Ollama: keyword search only, no indexer
        GPU_RELEASE_AWAY_S = 0
    RETENTION_DAYS = int(_S["retention_days"])
    STORAGE_CAP_GB = float(_S["storage_cap_gb"])
else:
    RETENTION_DAYS = 0                               # 0 = keep everything (the developer's copy)
    STORAGE_CAP_GB = 0.0
