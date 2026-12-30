<p align="center">
  <img src="docs/img/readme-hero.svg" width="100%" alt="Jimmy. Your PC forgets, Jimmy remembers. A week drawn as thin bars: someone asks “Jimmy, what was that fellowship on Tuesday?”, one bar lights up, and the page it came from appears with the answer.">
</p>

<p align="center">
  <a href="https://github.com/Adhrit-Verma/Jimmy/releases/latest/download/Jimmy-Setup.exe"><img src="docs/img/readme-download.svg" height="46" alt="Download for Windows"></a>&nbsp;
  <a href="https://jimmy-r80u.onrender.com/video/film.mp4"><img src="docs/img/readme-film.svg" height="46" alt="Watch the film, 66 seconds"></a>&nbsp;
  <a href="https://jimmy-r80u.onrender.com"><img src="docs/img/readme-site.svg" height="46" alt="Website"></a>
</p>

<p align="center">
  Jimmy sits at the top of your screen and remembers what you saw and heard.<br>
  Ask out loud, and it answers. Give it a small job, and it does it. The rest of the time, it's quiet.
</p>

<p align="center"><sub>Free and open source · Windows 10 and 11 · English and Hindi · no account, no Copilot+ PC needed<br>
Its captures stay on your PC, encrypted. <a href="https://jimmy-r80u.onrender.com/security/">What leaves, sentence by sentence</a> ·
It isn't code-signed: <a href="docs/GUIDE.md#install-on-any-windows-pc">check the file first</a> · <a href="https://jimmy-r80u.onrender.com/changelog/">What's new</a></sub></p>

<br>

## Ask it like you'd ask a friend who was there

> “Jimmy, what was that fellowship application I saw on Tuesday?”<br>
> “And when does it close?”

You don't need the right keyword. It searches by meaning, inside the time you named, and every answer
sits beside the moments it came from.

<img src="docs/img/hero-answer.png" alt="Jimmy's answer on the right of the screen, and on the left the two moments from Tuesday it's based on">

## Tell it the whole job

<img src="docs/img/readme-task.svg" width="100%" alt="Asked to turn on dark mode, set the language to German and save, Jimmy's own cursor presses each control in a Settings window and ticks off each step">

Jimmy has its own cursor, so yours stays where it is. It checks that each step worked and tells you when
one didn't. Anything that can't be undone, like sending or deleting, waits for your “yes”. Say “stop” and
it stops. It never pays for anything.

## Ask it to plan the weekend

<img src="docs/img/map.png" alt="Jimmy's own map: two days in Jaipur, with four timed stops for Thursday on the left and the route drawn between them">

“Jimmy, plan 2 days in Jaipur.” It picks the sights, puts near ones on the same day, and draws the way on its
own map with times and the forecast. “How far is the airport?” and “find a pharmacy near me” work too. For a
flight, a hotel or a cab it opens the booking page, and stops there: choosing and paying are yours.

## Mostly, it says nothing

<img src="docs/img/readme-quiet.svg" width="100%" alt="One evening from 18:00 to midnight: hundreds of faint bars, and six bright ones where Jimmy showed a card, such as “Tomorrow: Northwind Fellowship”">

Remembering everything is the easy part. The hard part is knowing when to speak. Jimmy aims for six good
interruptions an evening: never more than four cards an hour, never two within ten minutes, and half an
hour of silence after you dismiss one.

## What's yours stays yours

| On your PC | What that means |
|---|---|
| **Encrypted** | Its captures, screenshots included. On a stolen drive or in a copied folder, they can't be read. Its short notes on you stay plain text, so you can edit them. |
| **Blurred** | Faces, before a picture is ever saved. |
| **Never captured** | Password managers, banking sites, private windows, and anything you add to the list. |
| **Never kept** | Sound. Only the words. |
| **Off while you work** | The webcam. When you've been away for a while it takes one short look, then draws a curtain over your screen. |

**What does leave, mainly:** if you add a key for an AI model, your question and the evidence shown with its answer
go to that model. So do a window's text and controls while Jimmy does a job there, and once a day
the lists and window titles behind its notes on you. Without a key, none of that is sent: it shows what it found instead. Places you
ask about go to free map services.
[The full list](docs/UNDER-THE-HOOD.md#privacy-by-construction).

## Things to say

| When you want to | Say |
|---|---|
| **Find** | “What was I reading yesterday afternoon?” · “Show me the best match” |
| **Look** | “What's on my screen?” · “What does this error mean?” |
| **Do** | “Open Spotify and play something” · “Switch to Chrome” · “Mute the volume” |
| **Go** | “How's the traffic to the airport?” · “Will it rain tomorrow?” · “Book a hotel in Jaipur” |
| **Remember** | “Remind me at 5 to call Sam” · “…when I open Discord” · “Set a timer for 10 minutes” |
| **Look back** | “How was my day?” · “How long was I on YouTube?” |
| **Forget** | “Forget the last hour” · “Delete everything from September” |
| **Hush** | “Pause for 30 minutes” · “Stop” · “Thanks” |

[Everything you can say](docs/GUIDE.md#talk-to-it)

## Get it

1. **[Download the setup](https://github.com/Adhrit-Verma/Jimmy/releases/latest/download/Jimmy-Setup.exe)**, about 170 MB. No admin rights needed.
2. **Run it.** It isn't code-signed yet, so Windows will say “Windows protected your PC”. Choose
   **More info**, then **Run anyway**. You can [check the file first](docs/GUIDE.md#install-on-any-windows-pc).
3. **Say “Jimmy”.** Its own setup asks where to keep your data and how much of your PC it may use, from
   2.5 GB. A free Gemini, Groq or NVIDIA key makes the answers spoken sentences, and you can add it later.

It updates itself from then on.

## The real thing

The pictures that move are drawn. These are the app, on invented pages.

<table>
  <tr>
    <td colspan="2"><img src="docs/img/insights.png" alt="The Insights tab: time on screen, most used app, longest stretch, a map of the day with one lane per app, hour-by-hour bars and a heatmap of the week"><br><b>Insights.</b> Where the day went, worked out on your PC. <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>I</kbd></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/img/how-was-my-day.png" alt="“How was my day?” answered with a chart of time per app and one spoken line"><br><b>“How was my day?”</b> Answered at once, with no AI model.</td>
    <td width="50%" valign="top"><img src="docs/img/status.png" alt="The Status panel: listening, camera, capture, AI model, and processor and memory use"><br><b>Status.</b> Is it listening? Is the camera on? One look, and a button to stop it.</td>
  </tr>
</table>

## For the curious

Jimmy was built on one laptop, and every decision that wasn't obvious is written down with its evidence.
Four that surprised us:

- **Browsers hide their text until a screen reader asks for it.** One window showed 24 pieces of
  interface. After the right signal, 317.
- **A blur that fools your eye can still show a face to a computer.** So a test runs the face detector on
  the saved picture, and it has to find nothing.
- **Speech recognition hears words in silence.** An empty room came out as “you”, and white noise as “Thanks.”
- **The test that said 8 out of 8 was wrong.** On a real window the same agent managed 3 of 10. It's now
  judged by what the app did, never by what Jimmy says it did: 10 of 11.

| Read | For |
|---|---|
| [Using Jimmy](docs/GUIDE.md) | Every command, shortcut and setting, updates, and connecting Claude Desktop |
| [Under the hood](docs/UNDER-THE-HOOD.md) | How it works, measurements, privacy in full, [running it from source](docs/UNDER-THE-HOOD.md#run-it-from-source) |
| [Decisions and why](DECISIONS-AND-WHY.md) | The 90+ decisions, and what each one was based on |
| [Architecture](ARCHITECTURE.md) · [Data flow](DATA-FLOW.md) | The parts, and what moves between them |
| [Scope](SCOPE.md) · [Timeline](TIMELINE.md) · [Build spec](AMBIENT_LAYER.md) | What's in, what's next, and what Jimmy will never do |

<br>

<p align="center">
  <img src="docs/img/jimmy-mark.png" width="72" alt="Jimmy's mark: a dark pill with five blue listening bars"><br>
  <sub><a href="LICENSE">MIT</a> · Questions: <a href="mailto:works.omen@gmail.com">works.omen@gmail.com</a></sub>
</p>
