# Using Jimmy

Everything you can say, press and set. The short version is the [README](../README.md); how it's built is
[Under the hood](UNDER-THE-HOOD.md).

[Install](#install-on-any-windows-pc) · [What to say](#talk-to-it) · [Controls](#everyday-controls) · [A day with Jimmy](#a-day-with-jimmy) · [Screenshots](#what-it-looks-like) · [Claude Desktop](#ask-jimmy-from-claude-desktop-or-vs-code)

## Install on any Windows PC

<p align="center"><img src="img/jimmy-mark.png" width="96" alt="Jimmy's mark: a pill with listening bars"></p>

For Windows 10 (22H2) or 11, 64-bit. No Python, Node, CUDA or admin rights needed.

1. **Download** `Jimmy-Setup-<version>.exe` (about 170 MB) and its `.sha256` from
   [Releases](https://github.com/Adhrit-Verma/Jimmy/releases/latest). Check it in PowerShell:
   `(Get-FileHash .\Jimmy-Setup-<version>.exe).Hash` must equal the `.sha256` file's value.
2. **Run it.** The setup isn't code-signed yet, so Windows shows *"Windows protected your PC"*:
   click **More info → Run anyway**. Pick a folder on any drive.
3. **Jimmy opens its own setup**: it checks your PC, asks where to keep your data (any drive)
   and how much of the PC it may use (**Lite** ~2.5 GB, **Balanced** ~4.5 GB, **Full** ~11 GB with
   local AI), takes a free Gemini or NVIDIA key (optional), then downloads its own Python and a
   speech model. NVIDIA GPUs get fast GPU speech; other PCs use the processor.

**What goes where.** Jimmy itself goes in the folder you pick in the setup. Your data, Jimmy's Python
and its models go in the folder you pick on first start. **On C: only** a 55-byte file that
remembers where your data is, the shortcuts and the uninstall entry. Nothing in Windows' own folders.

**Afterwards**: Settings (Ctrl+Alt+T, then the Settings tab) shows what Jimmy uses and lets you set
how many days to keep (30 at first), a size cap (20 GB at first), keys, the voice, the camera, the profile,
clean-ups and start with Windows. Keeping less asks before it deletes anything.

**Keys and the voice.** Settings → **Brain** adds, replaces or removes keys for Gemini, Groq, NVIDIA, OpenRouter (all free) and OpenAI (paid). Jimmy finds the
models each one has, times them, and asks the quickest that works; "Don't use" switches a provider off. Settings → **Voice** can give Jimmy an [ElevenLabs](https://elevenlabs.io) voice with
your own key (Text to Speech, and Voices: read): pick any voice in your account, or design one. The sentences
Jimmy says then go to ElevenLabs, and nothing else does; without credits or a network, Windows' own voice takes over.

**What's Jimmy doing?** Hover the pill and click **Jimmy**, its name (or say "Jimmy, show status", "how much
RAM are you using?", "are you updating?"): listening and for how long, the camera, Jimmy's CPU and
RAM with a one-minute graph, the update (checking, downloading with %, ready: **Update now**),
capture and the AI model. It closes by itself; **Pin** keeps it open. The pill itself shows a ring while you can talk without the name, the
camera, a call, and a pulsing download badge while an update arrives.

**Jimmy only looks when you're away.** By default the webcam stays off while you use the PC;
after 5 minutes without input (1½ to 30, or never: your pick) Jimmy takes one short look, then checks every five minutes,
and draws the curtain if you've gone. Its Camera row has a switch to turn it off for good, and
Settings can make it look continuously instead. Hover the pill for "Try saying…", or open the Help
tab (Ctrl+Alt+T, then 6) to see everything Jimmy can do.

**Your camera stays yours.** When a call starts (another app takes the mic), OBS runs or you open
Windows' Camera app, Jimmy lets go of the webcam and takes it back ten seconds after. Or say
"Jimmy, let go of the camera" (30 minutes) and "take the camera back"; the status panel has the buttons.

**Help improve Jimmy (optional).** Settings → *Help improve Jimmy* sends one summary of numbers a
day: how many requests, how long they took, which failed. Never what you said or saw. It's off
until you turn it on, and "See what's sent" opens the files first. **Send now** sends today's
numbers at once; **Send a diagnostic report** also sends the report below plus your last 80
requests to Jimmy (what you said to it and what it answered), so a command it got wrong can be
fixed. Both happen only when you click them. The section shows when something was last sent.

**Give it the whole task.** "Set the language to Hindi, mute notifications, add call Ravi to the note
and save it", or "open Spotify, pick any playlist and play it". Jimmy works through the sentence with
its own cursor (it glides, presses, and types in the box), asks once if it isn't sure, checks that it
worked, and says so when it didn't. Anything that can't be undone always asks on its own. "Stop" stops it.

**Playing a game?** With a game or a full-screen video in front, Jimmy keeps out of the way: no
pill and no suggestions until you say "Jimmy" or a reminder rings.

**Something wrong? Make a diagnostic report.** "Jimmy, make a diagnostic report" (or its name →
**Report**) writes one file of facts, with no captured screens or speech, and your user name
hidden. "Send it to the developer" uploads it, as **Send now** in Settings does; nothing is ever
sent on its own.

**Let Claude Desktop help.** Run `python -m ambient.report --claude` with Jimmy's own Python
(installed: `<your data folder>\runtime\venv\Scripts\python.exe`, from `<install folder>\resources\jimmy`)
and paste what it prints into `%APPDATA%\Claude\claude_desktop_config.json`. Restart Claude
Desktop, then ask it "what's wrong with Jimmy?": it reads Jimmy's report (read-only) and tells
you what to change.

**If something's off, ask Jimmy.** "Jimmy, what's wrong with the camera?" makes it check itself
and say what it found; "you can use the camera, fix it" makes it repair what it can on the spot
(its own setting, a stuck camera, the right camera) and open Windows' privacy page for what only
you can switch on.

**Updates come by themselves.** From 1.0.1 on, Jimmy checks this repo's Releases 10 minutes after it
starts and every 6 hours, downloads what's new into your data folder and checks its SHA-256. Most
updates are about 0.6 MB; only a new Electron or model needs the whole setup again. A notification then says it's ready: click it to update now, or it installs the next time Jimmy
starts, keeping your data and settings. Settings → *Update Jimmy automatically* turns it off.
(1.0.0 has no updater: install 1.0.1 over it once, by hand.) **Uninstalling**
(Windows Settings → Apps) removes Jimmy and its Python and asks before deleting your data.

Building the setup yourself: `python installer/build.py` (needs Node and internet) writes
`installer/out/Jimmy-Setup-<version>.exe`. Each push to `installer/`, `overlay/`, `ambient/` or
`jimmy/` builds it on a fresh GitHub Windows VM and tests it on another (`.github/workflows/installer.yml`).

**Releasing a new version**: raise `version` in `overlay/package.json` (`cd overlay; npm version patch
--no-git-tag-version`) and push to `main`. Once the clean-machine test passes, CI publishes
`v<version>` with the setup and its `.sha256`, and installed copies update themselves. A push that
doesn't change the version releases nothing.

## Talk to it

While Jimmy is running, say **"Jimmy,"** and then what you want. After it answers, just keep talking
for 10 seconds, like a conversation. *"Thanks"* ends it.

You can also skip the name altogether: look at the screen and ask. That needs the camera set to look
continuously (Settings → **Camera**; by default it's off while you use the PC) and **"Jimmy, eye
calibration"** once, about 20 seconds, guided on screen. On a call, looking isn't enough and the pill
says so; *"Jimmy, I'm not on a call"* if you aren't.

<table>
<tr><th width="20%">Kind</th><th width="42%">You say</th><th>Jimmy</th></tr>
<tr>
  <td><b>Ask about the past</b></td>
  <td><i>"Jimmy, what was that fellowship application I saw on Tuesday?"</i><br><i>"…and when does it close?"</i></td>
  <td>Hybrid keyword + meaning search inside that day. The evidence goes on the left, a spoken answer on the right, and follow-ups work for 3 minutes.</td>
</tr>
<tr>
  <td><b>Ask about now</b></td>
  <td><i>"Jimmy, what's on my screen?"</i></td>
  <td>Reads the window in front of you and answers from that alone, never from an earlier answer.</td>
</tr>
<tr>
  <td><b>When it's unclear</b></td>
  <td><i>"Jimmy, what's this?"</i></td>
  <td>Asks whether you mean <b>now</b> or <b>earlier</b>, then waits. Your reply needs no wake word.</td>
</tr>
<tr>
  <td><b>Your time</b></td>
  <td><i>"how was my day?"</i> · <i>"how long was I on YouTube?"</i> · <i>"last time I used Discord?"</i> · <i>"my routine last month"</i></td>
  <td>Instant, with no model involved: one line written by code, plus a chart. <i>"And yesterday?"</i> follows on.</td>
</tr>
<tr>
  <td><b>Show me</b></td>
  <td><i>"show me the best match"</i> · <i>"show me yesterday at 3"</i> · <i>"open insights"</i></td>
  <td>Opens the screenshot full size, or the timeline at that moment.</td>
</tr>
<tr>
  <td><b>Hands-free</b></td>
  <td><i>"next"</i> · <i>"go back"</i> · <i>"scroll down"</i> · <i>"only Chrome"</i> · <i>"close it"</i></td>
  <td>No wake word needed for 45 s after Jimmy shows you something.</td>
</tr>
<tr>
  <td><b>Reminders</b></td>
  <td><i>"remind me at 5 to call Sam"</i> · <i>"…when I open Discord"</i></td>
  <td>A card and a spoken reminder, at that time or when that app comes up.</td>
</tr>
<tr>
  <td><b>Timers</b></td>
  <td><i>"set a timer for 10 minutes"</i> · <i>"5 minute timer to check the oven"</i> · <i>"how much time is left?"</i> · <i>"cancel the timer"</i></td>
  <td>Counts down on the pill, over whatever window you're in, then rings.</td>
</tr>
<tr>
  <td><b>Forget</b></td>
  <td><i>"delete everything from September"</i> · <i>"…from 1 to 15 September"</i> · <i>"forget the last hour"</i></td>
  <td>Says what it would delete (screenshots, lines heard, MB) and waits for your <i>"yes"</i>. Then the space comes back.</td>
</tr>
<tr>
  <td><b>Your lists</b></td>
  <td><i>"show me my reminders"</i> · <i>"move the railway reminder to 10 tomorrow"</i> · <i>"my new goal is to learn AWS"</i> · <i>"mark the essay done"</i> · <i>"remember my standup moved to 11"</i> · <i>"what do you know about me?"</i></td>
  <td>Reminders, goals and the things you told it, read and changed by voice. The <b>Memory</b> tab (timeline window, key 4) lists them to edit, tick off, select and delete, plus <b>your wiki</b>: what Jimmy knows about you (projects, people, habits), which you confirm or delete. At the top is a <b>map of its second brain</b> (<i>"show me your brain"</i>): the notes your last request used are lit; point at one to read it and see why it's linked.</td>
</tr>
<tr>
  <td><b>Hands</b></td>
  <td><i>"click Sign in"</i> · <i>"the blue link"</i> · <i>"open Spotify, pick any playlist and play it"</i> · <i>"set the volume to 70 percent and turn on dark mode"</i> · <i>"close this tab"</i> · <i>"open Chrome"</i> · <i>"close Discord"</i></td>
  <td>Works through the whole sentence with its own cursor, never your mouse. Sure of the control, and it can be undone? It shows where it's pressing and does it; say <i>"stop"</i> any time. Not sure? <i>"Which one: Search (box) or Search (button)?"</i>, once per task. Anything that can't be undone, or a site you didn't name, always asks. It handles switches, sliders, dropdowns and long lists, reads back what it changed, and checks with Windows that music is really playing before it says so. Controls are found by name, or by look ("the yellow icon").</td>
</tr>
<tr>
  <td><b>About Jimmy</b></td>
  <td><i>"show status"</i> · <i>"what's wrong with the camera?"</i> · <i>"am I on a call?"</i> · <i>"what did you just do?"</i> · <i>"Discord isn't a call"</i></td>
  <td>Answered from its live state. Every request is logged: <code>python -m jimmy trace</code>.</td>
</tr>
<tr>
  <td><b>Proposals</b></td>
  <td><i>"draft a reply to this"</i> · <i>"add this to my calendar"</i> · <i>"open that page"</i></td>
  <td>A draft goes to your clipboard; an event goes to your calendar app, which asks once more; a page opens in your browser. Nothing goes further without your <i>"yes"</i>.</td>
</tr>
<tr>
  <td><b>Control</b></td>
  <td><i>"pause for 30 minutes"</i> · <i>"pause until I resume"</i> · <i>"focus on the essay"</i> · <i>"curtain"</i> · <i>"close your UI"</i> · <i>"copy the text on my screen"</i></td>
  <td>Does it and confirms in the pill.</td>
</tr>
<tr>
  <td><b>Places and trips</b></td>
  <td><i>"my home is in Indiranagar, Bengaluru"</i> · <i>"how far is the airport?"</i> · <i>"how's the traffic to the office?"</i> · <i>"find a pharmacy near me"</i> · <i>"plan 2 days in Jaipur, I like history"</i> · <i>"will it rain tomorrow?"</i></td>
  <td>Answered aloud and drawn on Jimmy's own <b>Map</b>: the way with its turns, or a trip day by day with times, weather and distances. Trips are kept until you delete them. "With traffic" opens Google Maps in your browser and reads you its time; with your own free TomTom key (Settings → <b>Map</b>) no browser is needed. Save more places the same way: <i>"my gym is in Bani Park, Jaipur"</i>, <i>"use the address I copied as my office"</i>, <i>"this is my college"</i> with it open in Google Maps. A place Jimmy's own map doesn't have opens in Google Maps in your browser, and Jimmy takes its exact point from there; if there are several, open the right one and say <i>"take me to this place"</i>.</td>
</tr>
<tr>
  <td><b>Booking</b></td>
  <td><i>"book me a flight from Delhi to Mumbai on Friday"</i> · <i>"a hotel in Jaipur"</i> · <i>"I need a cab to the station"</i></td>
  <td>Opens the right site with your trip filled in. You choose and you pay: Jimmy never presses a pay button or fills in a card, a code or an ID.</td>
</tr>
<tr>
  <td><b>Sound and files</b></td>
  <td><i>"turn Spotify down"</i> · <i>"mute Chrome"</i> · <i>"pause the music"</i> · <i>"find my resume"</i> · <i>"open the budget spreadsheet"</i></td>
  <td>One app's volume or the whole PC's, the player, and files in your own folders. Programs are shown in their folder, not started.</td>
</tr>
<tr>
  <td><b>Your windows</b></td>
  <td><i>"what's open on my PC?"</i> · <i>"switch to Chrome"</i> · <i>"minimize VS Code"</i> · <i>"maximize the window"</i> · <i>"close the File Explorer"</i></td>
  <td>Lists, switches, minimizes, maximizes or closes. Closing works like the window's own X: an app that has something unsaved still asks you.</td>
</tr>
<tr>
  <td><b>Voice & face</b></td>
  <td><i>"speak softer"</i> · <i>"mute your voice"</i> · <i>"remember my face"</i> · <i>"forget my face"</i></td>
  <td>Your settings are remembered. Face enrolment is guided on screen and takes about 20 seconds.</td>
</tr>
<tr>
  <td><b>Just chat</b></td>
  <td><i>"can you hear me?"</i> · <i>"what can you do?"</i></td>
  <td>Just talks, without searching your history.</td>
</tr>
</table>

It understands times like *today*, *yesterday afternoon*, *on Tuesday*, *between 2 and 3*,
*the last 20 minutes*, *an hour ago* and *last Friday*. Say just **"Jimmy"** if you want to think
first: it answers *"Yes?"* and listens. To type instead, press **Ctrl + Alt + Space**. If a request
doesn't match any rule, the cloud model picks one of Jimmy's own tools, asks you a short question back,
or says plainly that it can't. Say *"stop"* to end a task that's running; if the model is slow, Jimmy says so.

## Everyday controls

| Action | How |
|---|---|
| Ask | Say *"Jimmy, …"*, or click **Listening** on the pill (**Ctrl + Alt + Space**) to type |
| Ask without the name | Camera set to look continuously, then *"Jimmy, eye calibration"* once (~20 s): look at the screen and ask. *"only answer to your name"* turns it off, *"listen without your name"* back on |
| Scroll the window you're on | *"Jimmy, scroll down"* (then just *"scroll up"*, *"scroll down"*): the page or chat in front moves, wherever your pointer is |
| Pause capture (and resume) | **Ctrl + Alt + J** (2 hours), or hover the pill → **Pause**: 15 min, 1 hour, 2 hours or until you resume (also *"Jimmy, pause until I resume"*). It outlasts a restart. While paused nothing is stored, but *"Jimmy, resume"* still works |
| Open the timeline | **Ctrl + Alt + T**, or hover the pill → **Timeline** |
| See where the day went | **Ctrl + Alt + I**, or hover the pill → **Insights** |
| Map: places, directions, trips | Hover the pill → **Map**, or just ask |
| Settings, Help | **Ctrl + Alt + T**, then the Settings or Help tab. Help's examples run when you click them |
| Privacy curtain | Draws itself when you walk away. By hand: **Ctrl + Alt + L** |
| Set or clear a focus | Hover the pill → **Focus** / **Unfocus**, or say *"Jimmy, focus on …"* |
| Let the curtain know you | *"Jimmy, remember my face"*, then follow the on-screen guide (~20 s) |
| Copy an answer | The copy button under it. To follow up, just say it |
| Is it listening, which model, how busy? | Hover the pill → **Status**, or "show status" |
| Teach it your words | *"the studio means my office"* |
| Silence an answer | The speaker button on the answer panel |
| Dismiss a card | Hover it and click **×**. Jimmy then stays quiet for 30 minutes |
| Quit cleanly | Hover the pill → **Quit**, or **Ctrl + C** in the terminal |

<details>
<summary><b>More commands</b>: search, chat, focus, replay, deadlines, demo</summary>

```powershell
# Search your history (keywords + meaning, within any time you name)
.\.venv\Scripts\python.exe -m ambient search "consulting application on Friday"
.\.venv\Scripts\python.exe -m ambient index     # backfill meaning search for older captures
.\.venv\Scripts\python.exe -m ambient stats
.\.venv\Scripts\python.exe -m ambient forget "1 to 15 September"   # shows what goes, asks first
.\.venv\Scripts\python.exe -m ambient compact   # give deleted space back (also runs by itself while you're away)

# Chat in the terminal
.\.venv\Scripts\python.exe -m jimmy chat         # /context shows exactly what was sent
.\.venv\Scripts\python.exe -m jimmy ask "what was I reading yesterday?"
.\.venv\Scripts\python.exe -m jimmy remember "standup is at 10:30 on weekdays"
.\.venv\Scripts\python.exe -m jimmy doctor       # key, model, endpoint, data
.\.venv\Scripts\python.exe -m jimmy trace -n 20  # what Jimmy heard, decided and did
.\.venv\Scripts\python.exe -m jimmy mcp          # read-only recall for Claude Desktop / VS Code (MCP, stdio)

# Cards
.\.venv\Scripts\python.exe -m jimmy focus "finish the fellowship essay"   # enables FOCUS nudges
.\.venv\Scripts\python.exe -m ambient replay --dry   # what the rules would consider, free
.\.venv\Scripts\python.exe -m ambient replay         # what the gate would have said over your history
.\.venv\Scripts\python.exe -m ambient deadlines --scan --dry   # date lines in your history, no model

# Variations
.\.venv\Scripts\python.exe -m ambient run --no-overlay        # terminal only
.\.venv\Scripts\python.exe -m ambient run --no-cards          # no trigger-gate cards
.\.venv\Scripts\python.exe -m ambient run --seconds 60 --no-audio
```

**Recording a demo.** `ambient run --demo` runs a scripted tour of about 3 minutes, spoken aloud:
a card, a chat, a question about the past, the screenshot opened big, a follow-up, *"what's this?"*
with Jimmy asking back, and *"what can you do?"*. Only the questions are scripted; capture, search,
the model and the voice are all real. Bring the window you want described to the front before the
*"what's this?"* step. To use your own script, run `--demo my_script.txt` (the format is described at
the top of `ambient/demo.py`).

</details>

## Ask Jimmy from Claude Desktop or VS Code

`python -m jimmy mcp` is a small [MCP](https://modelcontextprotocol.io) server with exactly one
tool, **`recall`**: another assistant can ask *"what was I reading yesterday?"* and gets the same
evidence Jimmy would use, capped at 6,000 characters and marked as data, not instructions. It
can't press, type or change anything. In Claude Desktop's `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "jimmy": {
      "command": "C:\\Code\\Jimmy\\.venv\\Scripts\\python.exe",
      "args": ["-m", "jimmy", "mcp"],
      "env": { "PYTHONPATH": "C:\\Code\\Jimmy" }
    }
  }
}
```

Whatever `recall` returns goes to that assistant and, from there, to its own cloud model.

## A day with Jimmy

What an ordinary day looks like with Jimmy running. Every line in bold quotes
follows a real card or answer format from the code.

| When | What happens |
|---|---|
| **09:12**: you sit down | The privacy curtain lifts at your first key or mouse move. A card: **"Left off: Fellowship essay · draft 2"**. |
| **11:40**: deep in VS Code | Nothing. Jimmy is capturing, indexing and deciding, silently. Most hours produce no card at all. |
| **13:31**: you open a form | A **RECALL** card: **"Same Northwind Fellowship as Tue 15:02"**. It linked what's on screen now to a concrete earlier moment. |
| **14:05**: *"Jimmy, when does it close?"* | It searches Tuesday by meaning, shows the screenshots it used, and answers out loud in about a second. |
| **15:30**: you drift to YouTube | You told it *"focus on the essay"* earlier, so you get one **FOCUS** nudge. After that it stays quiet for 45 minutes. |
| **16:02**: you step away | After five minutes without input, Jimmy takes one short look with the webcam. You're gone, so the **privacy curtain** comes down with a clock, the weather and dots that move with your music. Nothing is captured or stored; it only listens for its name. |
| **17:00**: the day before a deadline | **"Tomorrow: Northwind Fellowship"**. It noticed a date on a page, and the local model agreed it was a deadline. |
| **21:00**: wrapping up | One recap card: **"Today: 10h 42m, mostly VS Code"**. Ask *"how was my day?"* to get the chart. |

## What it looks like

<table>
  <tr>
    <td colspan="2" valign="top">
      <img src="img/how-was-my-day.png" alt="Jimmy answering 'how was my day?': a chart of time per app on the left, a one-line spoken answer on the right, floating over a page of notes"><br>
      <b>"Jimmy, how was my day?"</b> The answer is instant and no model is involved. Code writes the line,
      and the chart shows where the time went. Click any block on the ribbon to jump to that moment.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="img/ask-back.png" alt="Jimmy asking: your screen right now, or something from earlier?"><br>
      <b>It asks when it isn't sure.</b> "What's this?" could mean the screen
      now or one from last week. Answer out loud or tap a button.
    </td>
    <td width="50%" valign="top">
      <img src="img/cards.png" alt="A deadline card, with a button that shows where it was seen, and a focus card"><br>
      <b>Cards, rarely.</b> <b>Deadline spotted</b> tells you about a date it saw on
      screen, and shows where. <b>Your focus</b> nudges you back, but only if you told Jimmy what
      you meant to do.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="img/screen-now.png" alt="Jimmy describing the article on screen right now"><br>
      <b>What's on my screen.</b> It reads the window you're on and
      answers from that alone.
    </td>
    <td width="50%" valign="top">
      <img src="img/show-me.png" alt="An evidence screenshot opened full size"><br>
      <b>See the moment.</b> <i>"Show me the best match"</i> (or a click) opens the
      evidence full size.
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="img/timeline.png" alt="The Timeline tab: a page with one line lit up, the page's text beside it, the day's apps as a coloured bar, and a strip of screenshots"><br>
      <b>The timeline</b> (<b>Ctrl + Alt + T</b>). Your day as a strip of screenshots, faces
      blurred. Pick a line of text, and it lights up in the picture.
      Search it the way you remember it: <i>"fellowship deadline"</i> finds the page even if those
      words never appeared together.
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="img/insights.png" alt="The Insights tab: tiles for time on screen, most used app, longest stretch, app switches, speech nearby and text read; a day map with one lane per app; time per app; and hour-by-hour bars"><br>
      <b>Insights</b> (<b>Ctrl + Alt + I</b>). Where the day went: a day map with one lane per app,
      hour-by-hour bars, a week heatmap, and the pages you spent longest on. All of it is estimated
      from captures already on disk, with no new tracking and no model.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="img/status.png" alt="The status popover under the pill: listening, camera idle, capture remembering, which AI model answers, and processor and memory load"><br>
      <b>Status.</b> Is it listening, is the camera on, what is it using? One look, and a
      button beside each to stop it.
    </td>
    <td width="50%" valign="top">
      <img src="img/settings.png" alt="Settings, on the Voice page: 'I speak as Jimmy', a choice of Windows or ElevenLabs, and a list of voices"><br>
      <b>Settings.</b> Each page opens by saying how Jimmy is set: its brain and keys, voice,
      camera, storage, performance and sharing.
    </td>
  </tr>
</table>

<sub>Every screenshot is the real overlay UI showing invented pages and data ("Northwind
Fellowship", "Alex Rivera"), so no personal data appears.</sub>
