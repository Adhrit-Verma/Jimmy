// The site's one script. Jimmy (the pill and its card) is shared; each scene runs only where its markup is.
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms));
  const seen = (el, fn, at = .45) => { const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); fn(); } }, { threshold: at }); o.observe(el); };

  // ---- what happened here, in numbers: no cookie, no id, nothing saved in the browser (/privacy/#site) ----
  const t0 = performance.now(), clicks = {}, spent = {};
  const count = (name) => { clicks[name] = Math.min(99, (clicks[name] || 0) + 1); };
  document.addEventListener("click", (e) => { const n = e.target.closest?.("[data-m]")?.dataset.m; if (n) count(n); });
  let here = "", looked = 0, tick = performance.now(), deep = 0, sent = false;
  const beat = () => { const now = performance.now(); if (!document.hidden) { looked += now - tick; if (here) spent[here] = (spent[here] || 0) + now - tick; } tick = now; };
  const from = () => { try { const h = new URL(document.referrer).hostname; return h === location.hostname ? "self" : h.replace(/^www\./, ""); } catch { return "direct"; } };
  const report = () => {
    if (sent || navigator.globalPrivacyControl || navigator.doNotTrack === "1" || navigator.webdriver) return;
    beat(); sent = true;
    const nav = performance.getEntriesByType("navigation")[0], ua = navigator.userAgent;
    const body = JSON.stringify({ p: location.pathname, r: from(), c: new URLSearchParams(location.search).get("from") || "",
      d: innerWidth < 700 ? "phone" : innerWidth < 1100 ? "tablet" : "desktop",
      o: /Windows/.test(ua) ? "windows" : /Android/.test(ua) ? "android" : /iPhone|iPad/.test(ua) ? "ios" : /Mac/.test(ua) ? "mac" : "other",
      l: navigator.language.slice(0, 2).toLowerCase(), t: Math.round(looked / 1000), z: Math.round(deep * 100), ms: Math.round(nav?.domContentLoadedEventEnd || 0),
      s: Object.fromEntries(Object.entries(spent).map(([k, v]) => [k, Math.round(v / 1000)])), k: clicks });
    if (location.hostname === "jimmy-r80u.onrender.com") navigator.sendBeacon("https://jimmy-stats.kafy-lookout-962026.workers.dev/v1/site", body);
    else console.debug("metrics", body);
  };
  addEventListener("pagehide", report);
  document.addEventListener("visibilitychange", () => { if (document.hidden && innerWidth < 700) report(); });   // phones often never say "pagehide"

  // ---- Jimmy ----
  const pill = $(".pill"), talk = $(".talk span"), card = $(".card"), budget = $$(".budget i");
  let spoke = 0, turn = 0, hideAt;
  const say = async (text, type = true) => {
    const mine = ++turn; pill.classList.add("busy"); talk.lang = /[ऀ-ॿ]/.test(text) ? "hi" : "en";
    if (!type || still) { talk.textContent = text; return true; }
    for (let i = 1; i <= text.length; i++) { if (mine !== turn) return false; talk.textContent = text.slice(0, i); await wait(18); }
    return mine === turn;
  };
  const hush = () => { turn++; pill.classList.remove("busy"); };
  const drop = () => { clearTimeout(hideAt); card.classList.remove("on"); };
  // own = Jimmy spoke without being asked: that's what the four bars in the pill count.
  const show = ({ title, text, src, row, own, ms = 9000 }) => {
    card.innerHTML = '<button class="x" aria-label="Dismiss">×</button><b></b><p></p>';
    $("b", card).textContent = title; $("p", card).textContent = text || "";
    if (src) card.insertAdjacentHTML("beforeend", '<p class="src"></p>'), $(".src", card).textContent = src;
    if (row) { const d = document.createElement("div"); d.className = "row"; for (const [label, fn, cls] of row) { const b = document.createElement("button"); b.className = "btn " + (cls || "ghost"); b.textContent = label; b.onclick = fn; d.append(b); } card.append(d); }
    $(".x", card).onclick = () => { drop(); hush(); count("dismiss"); };
    if (own) { spoke++; budget.slice(0, spoke).forEach((b) => b.classList.add("used")); tell(); }
    card.classList.add("on"); clearTimeout(hideAt); if (ms) hideAt = setTimeout(() => { drop(); hush(); }, ms);
  };
  const total = $("#spoke"); const tell = () => { if (total) total.textContent = ["Jimmy hasn't interrupted you once on this page.", "Jimmy has interrupted you once on this page.", "Jimmy has interrupted you twice on this page."][spoke] || `Jimmy has interrupted you ${spoke} times on this page.`; };

  // ---- the film: tall for phones and tablets, wide for computers; /#film opens it ----
  const film = $(".film");
  if (film) {
    const link = $("#film"), video = $("video", film), src = matchMedia("(pointer: coarse)").matches ? "/video/film-tall" : "/video/film";
    const open = () => { if (film.open) return; if (!video.src) { video.poster = src + ".jpg"; video.src = src + ".mp4"; } film.showModal(); video.play().catch(() => {}); };   // without a click a browser may refuse sound: the play button is there
    link.href = src + ".mp4";
    link.addEventListener("click", (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); open(); });
    film.addEventListener("click", (e) => { if (e.target !== video) film.close(); });
    film.addEventListener("close", () => { video.pause(); if (location.hash === "#film") history.replaceState(null, "", location.pathname + location.search); });
    const asked = () => { if (location.hash === "#film") open(); }; addEventListener("hashchange", asked); asked();
  }

  // ---- the clock, the section you're in, how far you got ----
  const parts = $$("[data-name]"), clock = $(".clock b"), day = $(".clock small"); let queued = false;
  const where = () => {
    queued = false; beat();
    const line = innerHeight * .45, now = parts.findLast((p) => p.getBoundingClientRect().top <= line) || parts[0];
    deep = Math.max(deep, Math.min(1, (scrollY + innerHeight) / document.documentElement.scrollHeight));
    if (now && now.dataset.name !== here) {
      const first = !here; here = now.dataset.name; document.body.classList.toggle("dark", "dark" in now.dataset);
      if (!first) { drop(); hush(); }
      dispatchEvent(new Event("scene"));
    }
    if (clock) clock.parentElement.classList.toggle("on-dark", "dark" in (parts.findLast((p) => p.getBoundingClientRect().top <= innerHeight - 30)?.dataset || {}));
    if (clock && now?.dataset.at) {
      const next = parts[parts.indexOf(now) + 1], r = now.getBoundingClientRect(), k = Math.max(0, Math.min(1, now === parts[0] ? scrollY / Math.max(1, r.height - line) : (line - r.top) / r.height));
      const a = +now.dataset.at, b = next?.dataset.at ? +next.dataset.at : a + 6, m = Math.round(a + (Math.max(b, a) - a) * k) % 1440;
      clock.textContent = String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); day.textContent = now.dataset.day;
    }
  };
  addEventListener("scroll", () => { if (!queued) { queued = true; requestAnimationFrame(where); } }, { passive: true });
  addEventListener("resize", where); where(); tell();

  // You left the tab and came back: the card Jimmy really shows then.
  let left = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { beat(); left = performance.now(); return; }
    tick = performance.now(); const h = parts.find((p) => p.dataset.name === here)?.querySelector("h1,h2")?.textContent.trim();
    if (left && tick - left > 20000 && h && spoke < 4) show({ title: "Welcome back.", text: `You'd got as far as “${h.replace(/\s+/g, " ")}”`, own: true });
    left = 0;
  });

  // Words that can be forgotten: each becomes a bar, except in the line you asked for.
  $$("[data-words]").forEach((el) => {
    let i = 0; const walk = (n) => { for (const c of [...n.childNodes]) {
      if (c.nodeType === 3) { const f = document.createDocumentFragment(); c.textContent.split(/(\s+)/).forEach((t) => { if (!t.trim()) return f.append(t); const s = document.createElement("span"); s.className = "w"; s.textContent = t; s.style.setProperty("--i", i++ % 40); f.append(s); }); c.replaceWith(f); } else if (c.nodeType === 1) walk(c); } };
    walk(el);
  });

  // ---- 09:00  Where did I see that? ----
  const desk = $(".desk"); if (desk) {
    const wins = $$(".win", desk), asks = $$(".asks button"); let round = 0;
    const ask = async (b) => {
      const mine = ++round, win = $("#" + b.dataset.win); drop();
      asks.forEach((x) => x.setAttribute("aria-pressed", x === b)); wins.forEach((w) => { w.classList.add("off"); w.classList.remove("front"); }); win.classList.add("front");
      $$(".keep", desk).forEach((k) => k.classList.remove("keep"));
      if (!await say(b.dataset.q) || mine !== round) return;
      await wait(380); if (mine !== round) return;
      $("[data-line]", win).classList.add("keep"); await wait(420); if (mine !== round) return;
      show({ title: b.dataset.a, text: b.dataset.more, src: b.dataset.src, ms: 0 });
    };
    asks.forEach((b) => b.addEventListener("click", () => ask(b)));
    wins[0].classList.add("front");
    setTimeout(() => { if (!round && here === "ask") ask(asks[0]); }, still ? 0 : 1500);
  }

  // ---- 11:20  Try to interrupt yourself ----
  const verdict = $(".verdict"); $$(".tile").forEach((t) => t.addEventListener("click", async () => {
    if (t.classList.contains("fly")) return;
    const a = t.getBoundingClientRect(), p = pill.getBoundingClientRect();
    if (!still) t.style.transform = `translate(${p.left + p.width / 2 - a.left - a.width / 2}px,${p.top + 26 - a.top - a.height / 2}px) scale(.12)`;
    t.classList.add("fly"); await wait(560);
    if (t.dataset.card) { show({ title: t.dataset.card, text: t.dataset.text, own: true, ms: 12000 }); }
    verdict.textContent = t.dataset.why; await wait(700); t.classList.remove("fly"); t.style.transform = "";
  }));

  // ---- 16:30  It has its own hands ----
  const stage = $(".stage"); if (stage) {
    const cur = $(".cur", stage), said = $$(".say span"), again = $("#again"), lang = $("#f-lang"), mute = $("#f-mute"), note = $("#f-note"), send = $("#f-send"), foot = $("#f-foot"); let run = 0, half = false;
    const to = (el, x = .5) => { const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect(); cur.style.transform = `translate(${r.left - s.left + r.width * x}px,${r.top - s.top + r.height * .55}px)`; };
    const press = async () => { cur.classList.remove("press"); void cur.offsetWidth; cur.classList.add("press"); await wait(160); };
    const go = async () => {
      const me = ++run, on = () => me === run; drop(); half = true;
      lang.textContent = "English"; mute.classList.remove("on"); note.textContent = ""; send.classList.remove("hit"); foot.textContent = "Not sent"; said.forEach((s) => s.classList.remove("did"));
      const at = async (el, x, text) => { say(text, false); to(el, x); await wait(780); if (on()) await press(); return on(); };
      if (!await at(lang, .8, "Setting the language")) return; lang.textContent = "हिन्दी"; said[0].classList.add("did"); await wait(260);
      if (!on() || !await at(mute, .5, "Muting notifications")) return; mute.classList.add("on"); said[1].classList.add("did"); await wait(260);
      if (!on() || !await at(note, .2, "Writing the note")) return; for (const c of "Call Ravi") { note.textContent += c; await wait(45); if (!on()) return; } said[2].classList.add("did"); await wait(200);
      say("Waiting for your yes", false); to(send, .5); await wait(780); if (!on()) return;
      half = false;
      show({ title: "Email this to Ravi?", text: "The rest can be undone. An email can't, so this one is yours to say.", ms: 0, row: [
        ["Yes", async () => { count("yes"); drop(); await press(); send.classList.add("hit"); foot.textContent = "Sent to Ravi"; said[3].classList.add("did"); say("Done, all four", false); await wait(2200); if (on()) hush(); }, "light"],
        ["Stop", async () => { count("stop"); drop(); foot.textContent = "Stopped. Not sent."; say("Stopped", false); await wait(1800); if (on()) hush(); }]] });
    };
    again.addEventListener("click", go); seen(stage, go, .6);
    addEventListener("scene", () => { if (here !== "act") run++; else if (half) go(); });   // left half-way: from the top next time
    addEventListener("resize", () => { cur.style.transform = "translate(40px,20px)"; });
  }

  // ---- 18:15  Two days in Jaipur ----
  const scrub = $("#scrub"); if (scrub) {
    const go = $(".go"), len = go.getTotalLength(), pins = $$(".pin"), dot = $("#car"), out = $("#trip-at"), what = $("#trip-what");
    const legs = [0, 2237, 6796, 14796, 23184], all = legs[4]; go.style.strokeDasharray = len;
    // [from minute, to minute, metres at the start, at the end, what, pin]
    const plan = [[571, 575, 0, 2237, "On the way to City Palace", 0], [575, 665, 2237, 2237, "City Palace", 1], [665, 675, 2237, 6796, "4.6 km to Lake Palace", 0], [675, 765, 6796, 6796, "Lake Palace", 2], [765, 785, 6796, 6796, "Finding lunch", 2], [785, 828, 6796, 6796, "Lunch", 2], [828, 845, 6796, 14796, "8 km up to Jaigarh Fort", 0], [845, 935, 14796, 14796, "Jaigarh Fort", 3], [935, 955, 14796, 23184, "8.4 km to Amber Fort", 0], [955, 1046, 23184, 23184, "Amber Fort, and the last of the light", 4]];
    const draw = () => {
      const m = +scrub.value, s = plan.find((x) => m < x[1]) || plan.at(-1), k = Math.max(0, Math.min(1, (m - s[0]) / (s[1] - s[0]))), at = (s[2] + (s[3] - s[2]) * k) / all * len;
      go.style.strokeDashoffset = len - at; const p = go.getPointAtLength(at); dot.setAttribute("transform", `translate(${p.x} ${p.y})`);
      pins.forEach((x, i) => x.classList.toggle("on", legs[i + 1] / all * len <= at + 1));
      what.textContent = s[4]; out.textContent = String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
      scrub.setAttribute("aria-valuetext", out.textContent + ", " + s[4]);
    };
    let mine = false; scrub.addEventListener("input", () => { mine = true; draw(); }); scrub.addEventListener("change", () => count("trip"));
    if (still) scrub.value = 1046; draw();
    if (!still) seen($(".map"), () => { const a = performance.now(); const f = (t) => { if (mine) return; const k = Math.min(1, (t - a) / 6500); scrub.value = 571 + k * 475; draw(); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }, .5);
    $("#pay").addEventListener("click", () => { say("That one's yours", false); show({ title: "I stop here.", text: "I opened the page with your dates in it. Choosing and paying are yours: there's a rule in my code, and no setting for it." }); });
  }

  // ---- 21:00  Pull the plug ----
  const net = $(".plug .net"); net?.addEventListener("click", () => { const on = net.getAttribute("aria-checked") !== "true"; net.setAttribute("aria-checked", on); $("span", net).textContent = on ? "The internet is on" : "The internet is gone"; $(".plug").classList.toggle("unplugged", !on); $$(".needs span").forEach((s) => { s.textContent = on ? s.dataset.on : s.dataset.off; }); });

  // ---- tomorrow: the warning Windows shows ----
  $(".warn button")?.addEventListener("click", (e) => { const w = e.target.closest(".warn"); w.classList.add("more"); $(".run", w).focus(); });
  $(".warn .run")?.addEventListener("click", () => { say("That's all of it. Now say my name", false); setTimeout(hush, 2600); });
  if (/Android|iPhone|iPad|Macintosh/.test(navigator.userAgent)) $$("[data-notwin]").forEach((e) => { e.textContent = e.dataset.notwin; });

  // ---- docs: ask ----
  const q = $("#q"); if (q) {
    const found = $(".found"), all = $$("section[id] li, section[id] tbody tr, section[id] p, section[id] h3").map((el) => ({ el, t: (el.cells ? [...el.cells].map((c) => c.textContent).join(": ") : el.textContent).replace(/\s+/g, " ").trim(), s: el.closest("section") }));
    const skip = new Set("a an the is my i to it do does how can what of on in for and jimmy with me be not isn't doesn't".split(" ")), stem = (w) => w.replace(/(ing|es|s|e)$/, "");
    const hop = (el) => { el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); };
    const look = () => {
      const words = q.value.toLowerCase().match(/[\p{L}\p{M}\d]+/gu)?.filter((w) => !skip.has(w)).map(stem).filter(Boolean) || []; found.textContent = ""; if (!words.length) return;
      const hits = all.map((x) => { const t = x.t.toLowerCase(), h = $("h2", x.s).textContent.toLowerCase(), n = words.filter((w) => t.includes(w)).length; return { ...x, n: n * 10 + words.filter((w) => h.includes(w)).length * 4 - x.t.length / 400, any: n }; }).filter((x) => x.any).sort((a, b) => b.n - a.n).slice(0, 4);
      if (!hits.length) { found.innerHTML = "<a href='mailto:works.omen@gmail.com'><b>Nothing here about that.</b><span>Ask a person: works.omen@gmail.com</span></a>"; return; }
      hits.forEach((x) => { const a = document.createElement("a"); a.href = "#" + x.s.id; a.innerHTML = "<b></b><span></span>"; $("b", a).textContent = $("h2", x.s).textContent; $("span", a).textContent = x.t.length > 150 ? x.t.slice(0, 147) + "…" : x.t; a.onclick = (e) => { e.preventDefault(); count("docs-hit"); hop(x.el); }; found.append(a); });
    };
    q.addEventListener("input", look); q.addEventListener("change", () => count("docs-ask"));
    q.addEventListener("keydown", (e) => { if (e.key === "Enter") $("a", found)?.click(); });
    $$(".hint button").forEach((b) => b.addEventListener("click", () => { q.value = b.textContent; look(); count("docs-hint"); }));
  }

  // ---- security: follow one sentence ----
  const flow = $(".flow"); if (flow) {
    const key = $("#haskey"), picks = $$(".pick button[data-in]"), inn = $("#in"), outt = $("#out"); let cur = picks[0];
    const list = (el, s) => { el.textContent = ""; s.split("|").forEach((t) => { const li = document.createElement("li"); if (t.startsWith("!")) { li.className = "go"; t = t.slice(1); } li.textContent = t; el.append(li); }); };
    const draw = () => { const on = key.getAttribute("aria-checked") === "true"; picks.forEach((p) => p.setAttribute("aria-pressed", p === cur)); const o = !on && cur.dataset.nokey || cur.dataset.out; list(inn, cur.dataset.in); list(outt, o); flow.classList.remove("send"); void flow.offsetWidth; flow.classList.toggle("send", o.startsWith("!")); };
    picks.forEach((p) => p.addEventListener("click", () => { cur = p; draw(); }));
    key.addEventListener("click", () => { const on = key.getAttribute("aria-checked") !== "true"; key.setAttribute("aria-checked", on); $("span", key).textContent = on ? "With a model key" : "Without a model key"; draw(); }); draw();
  }

  // ---- benchmark: races in real time ----
  const race = $(".jim.races"); if (race) {
    const run = () => $$(".lane", race).forEach((l) => { const s = +l.dataset.s, bar = $("i", l), o = $("output", l), a = performance.now(); if (still) { o.textContent = s + " s"; return; }
      const max = +l.closest(".race").dataset.max, f = (t) => { const k = Math.min(s, (t - a) / 1000); bar.style.transform = `scaleX(${k / max})`; o.textContent = k.toFixed(1) + " s"; if (k < s) requestAnimationFrame(f); }; requestAnimationFrame(f); });
    seen(race, run); $("#rerace").addEventListener("click", run);
    const sq = $(".squares"); for (let i = 0; i < 130; i++) { const b = document.createElement("i"); if ([17, 44, 58, 83, 101, 122].includes(i)) b.className = "miss"; sq.append(b); }
  }

  // ---- changelog: the rail ----
  const rail = $(".rail"); if (rail) {
    const logs = $$(".log"), out = $(".railsay"), n = logs.map((l) => +l.dataset.n), top = Math.max(...n);
    [...logs].reverse().forEach((l) => { const a = document.createElement("a"), v = $("h2", l).textContent; a.href = "#" + l.id; a.style.height = 14 + 86 * l.dataset.n / top + "%"; a.setAttribute("aria-label", v);
      const tell = () => { $$("a", rail).forEach((x) => x.classList.toggle("on", x === a)); out.textContent = `${v} · ${$("p", l).textContent}`; }; a.addEventListener("pointerenter", tell); a.addEventListener("focus", tell); rail.append(a); });
    rail.lastElementChild.dispatchEvent(new Event("pointerenter"));
  }

  // ---- privacy: keep for ----
  const keep = $("#keep"); if (keep) {
    const days = $(".days"); for (let i = 0; i < 30; i++) { const b = document.createElement("i"); b.style.height = 34 + 66 * Math.abs(Math.sin(i * 2.3 + 1) * Math.cos(i * .7)) + "%"; b.style.setProperty("--d", 29 - i); days.append(b); }
    const draw = () => { const k = +keep.value; $$("i", days).forEach((b, i) => b.classList.toggle("gone", 30 - i > k)); $("#keep-say").textContent = k === 1 ? "Keep today only" : `Keep ${k} days`; };
    keep.addEventListener("input", draw); keep.addEventListener("change", () => count("keep")); draw();
  }
})();
