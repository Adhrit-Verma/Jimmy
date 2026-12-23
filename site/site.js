// Jimmy's site. Everything here is an enhancement: without it, or with reduced motion, each section
// shows its final state. Demos run only while on screen, and stop cycling once you touch them.
(function () {
  window.__site = true;
  document.documentElement.classList.add('js');
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return [].slice.call((el || document).querySelectorAll(s)); };
  var motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hover = window.matchMedia('(hover: hover)').matches;
  var raf = window.requestAnimationFrame.bind(window);
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
  var IO = 'IntersectionObserver' in window;

  function watch(el, fn, opts) {
    if (!el) return;
    if (!IO) { fn(true); return; }
    new IntersectionObserver(function (es) { fn(es[es.length - 1].isIntersecting); }, opts || { threshold: 0.3 }).observe(el);
  }
  function once(el, fn, opts) { var done = false; watch(el, function (v) { if (v && !done) { done = true; fn(); } }, opts); }

  // A timed scene: runs while visible; leaving, or a new run, cancels the old one.
  function scene() {
    var token = 0;
    return {
      stop: function () { token++; },
      start: function (run) {
        var mine = ++token;
        run(function (ms) {
          return new Promise(function (ok, no) { setTimeout(function () { mine === token ? ok() : no('stop'); }, ms); });
        }).catch(function (e) { if (e !== 'stop') throw e; });
      }
    };
  }

  /* ---------- the dot field: still until something happens, then a ripple ---------- */
  var field = (function () {
    var cv = $('#dots');
    if (!cv || !cv.getContext) return { ripple: function () {} };
    var c = cv.getContext('2d'), base = document.createElement('canvas'), GAP = 36;
    var W = 0, H = 0, dpr = 1, waves = [], running = false;
    var TONES = { idle: '52,211,153', violet: '167,139,250', sky: '56,189,248', emerald: '52,211,153', rose: '251,113,133', amber: '251,191,36' };
    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5); W = window.innerWidth; H = window.innerHeight;
      cv.width = base.width = Math.round(W * dpr); cv.height = base.height = Math.round(H * dpr);
      var b = base.getContext('2d'); b.setTransform(dpr, 0, 0, dpr, 0, 0); b.fillStyle = 'rgba(255,255,255,.075)';
      b.beginPath();
      for (var y = GAP / 2; y < H; y += GAP) for (var x = (W % GAP) / 2; x < W; x += GAP) { b.moveTo(x + 1.1, y); b.arc(x, y, 1.1, 0, 7); }
      b.fill();
      draw(performance.now());
    }
    function draw(now) {
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); c.drawImage(base, 0, 0);
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (var i = waves.length - 1; i >= 0; i--) {
        var w = waves[i], t = (now - w.t0) / w.dur;
        if (t >= 1) { waves.splice(i, 1); continue; }
        var front = (1 - Math.pow(1 - t, 2.2)) * w.reach, band = w.band, fade = (1 - t) * w.k;
        var x0 = (W % GAP) / 2, lo = front - band * 2, hi = front + band * 2;
        for (var y = GAP / 2; y < H; y += GAP) {
          if (Math.abs(y - w.y) > hi) continue;
          for (var x = x0; x < W; x += GAP) {
            var dx = x - w.x, dy = y - w.y, d = Math.sqrt(dx * dx + dy * dy);
            if (d < lo || d > hi) continue;
            var e = Math.exp(-Math.pow((d - front) / band, 2)) * fade;
            if (e < 0.04) continue;
            var push = e * 9 / (d || 1);
            c.fillStyle = 'rgba(' + w.rgb + ',' + Math.min(1, e).toFixed(2) + ')';
            c.beginPath(); c.arc(x + dx * push, y + dy * push, 1.2 + e * 2.4, 0, 7); c.fill();
          }
        }
      }
    }
    function loop(now) { draw(now); if (waves.length) raf(loop); else running = false; }
    var t;
    window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(size, 150); });
    size();
    return {
      ripple: function (x, y, tone, k) {
        if (!motion || document.hidden) return;
        if (waves.length > 3) waves.shift();
        waves.push({ x: x, y: y, rgb: TONES[tone] || TONES.sky, t0: performance.now(), dur: 1300, reach: Math.max(W, H) * 0.75, band: 70, k: k || 0.8 });
        if (!running) { running = true; raf(loop); }
      }
    };
  })();

  /* ---------- the pill says what the page is showing ---------- */
  var pillStatus = $('#pill-status'), current = null;
  function tone(section) {
    current = section;
    document.body.dataset.tone = section.dataset.tone || 'idle';
    if (pillStatus) pillStatus.textContent = section.dataset.status || 'On';
  }
  $$('section[data-tone]').forEach(function (s) {
    watch(s, function (v) {
      if (!v || current === s) return;
      var first = current === null;
      tone(s);
      if (!first) field.ripple(window.innerWidth / 2, 34, s.dataset.tone, 0.55);
    }, { rootMargin: '-45% 0px -54% 0px' });
  });
  function rippleAt(el, t, k) {
    var r = el.getBoundingClientRect();
    field.ripple(r.left + r.width / 2, r.top + r.height / 2, t || document.body.dataset.tone, k);
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button,.btn');
    if (b && !b.disabled) field.ripple(e.clientX || window.innerWidth / 2, e.clientY || window.innerHeight / 2, document.body.dataset.tone, 0.7);
  });

  /* ---------- arrivals ---------- */
  $$('[data-words-in]').forEach(function (h) {
    if (!motion) return;
    var n = 0;
    [].slice.call(h.childNodes).forEach(function (node) {
      if (node.nodeType === 3) {
        var frag = document.createDocumentFragment();
        node.textContent.split(/(\s+)/).forEach(function (part) {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); return; }
          var s = document.createElement('span'); s.className = 'w'; s.style.setProperty('--i', n++); s.textContent = part; frag.appendChild(s);
        });
        node.replaceWith(frag);
      } else if (node.nodeType === 1) { node.classList.add('w'); node.style.setProperty('--i', n++); }
    });
    setTimeout(function () { rippleAt(h, 'sky', 1); }, 350);
  });
  $$('[data-reveal]').forEach(function (el) {
    once(el, function () { el.classList.add('in'); }, { rootMargin: '0px 0px -12% 0px', threshold: 0 });
  });
  $$('[data-count]').forEach(function (n) {
    if (!motion) return;
    var to = parseFloat(n.dataset.count), dec = (n.dataset.count.split('.')[1] || '').length;
    once(n, function () {
      var t0 = performance.now();
      (function step(t) {
        var p = clamp((t - t0) / 1100, 0, 1), e = 1 - Math.pow(1 - p, 4);
        n.textContent = (to * e).toFixed(dec);
        if (p < 1) raf(step);
      })(t0);
    }, { threshold: 0.6 });
  });

  /* ---------- the first screen: a week as Jimmy's bars; a question lights the moment it came from ---------- */
  var week = $('#week');
  if (week) {
    var wc = $('#weekbars'), g = wc.getContext('2d'), found = $('#found'), wq = $('#week-q'), telling = scene();
    var DAYS = ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Today'];
    var RGB = { sky: [56, 189, 248], violet: [167, 139, 250], amber: [251, 191, 36], emerald: [52, 211, 153] };
    var ASKED = [
      { q: 'what was that fellowship I saw on Tuesday?', at: 0.79, c: 'sky', when: 'Tue 15:02 · Chrome', what: 'Northwind Fellowship, how to apply', note: 'It closes on Friday.' },
      { q: 'what did Sam say about the train?', at: 0.31, c: 'amber', when: 'Sat 18:20 · heard near your mic', what: '“The 7:40, platform three.”', note: 'Said out loud, never written down.' },
      { q: 'where did I read about OAuth?', at: 0.62, c: 'violet', when: 'Mon 11:14 · VS Code', what: 'auth-notes.md, open for 12 minutes', note: 'You had it beside the login page.' }
    ];
    var LOOK = ['Weekly plan, a spreadsheet', 'Trains to Pune, a search', 'Resume, page 2', 'A long thread about fonts', 'Portfolio site, the header', '“Call me at five”', 'Pull request, three comments', 'A recipe for dal'];
    var APPS = ['Chrome', 'VS Code', 'Discord', 'heard near your mic', 'Word', 'Chrome', 'VS Code'];
    var ww = 0, wh = 0, n = 0, bars = [], hot = -1, hotRgb = RGB.sky, front = -1, heat = [], wrun = false, over = false, asked = 0, mid = 0;
    var noise = function (i) { var v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
    var measure = function () {
      var d = Math.min(window.devicePixelRatio || 1, 2);
      ww = week.clientWidth; wh = week.clientHeight;
      wc.width = Math.round(ww * d); wc.height = Math.round(wh * d); g.setTransform(d, 0, 0, d, 0, 0);
      var pitch = ww < 640 ? 7 : 10;
      n = Math.floor(ww / pitch); bars = []; heat = [];
      for (var i = 0; i < n; i++) {
        var day = (i / n * 7) % 1, awake = Math.pow(Math.max(0, Math.sin(Math.PI * (day * 1.12 - 0.06))), 0.7);
        bars.push(0.035 + awake * (0.1 + 0.42 * noise(i) * (0.45 + 0.55 * noise(Math.floor(i / 5) + 90)))); heat.push(0);
      }
      mid = wh * (ww < 640 ? 0.44 : 0.5);
    };
    var paintWeek = function () {
      g.clearRect(0, 0, ww, wh);
      var pitch = ww / n, bw = Math.max(2.5, pitch * 0.34), full = wh * 0.62;
      for (var i = 0; i < n; i++) {
        var k = heat[i], r = i === hot ? 1 : k, h = Math.max(bw, bars[i] * full * (1 + k * 0.35));
        if (i === hot) h = Math.max(h, full * 0.62 * Math.max(k, 0.2));
        var c = [0, 1, 2].map(function (j) { return Math.round([120, 132, 152][j] + (hotRgb[j] - [120, 132, 152][j]) * r); });
        g.fillStyle = 'rgba(' + c + ',' + (0.3 + 0.7 * r).toFixed(2) + ')';
        if (i === hot) { g.shadowColor = 'rgb(' + hotRgb + ')'; g.shadowBlur = 26 * k; }
        g.beginPath(); g.roundRect(i * pitch + (pitch - bw) / 2, mid - h / 2, i === hot ? bw * 1.5 : bw, h, bw); g.fill();
        g.shadowBlur = 0;
      }
      g.fillStyle = '#7f8898'; g.font = '500 12px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif'; g.textAlign = 'center';
      if (ww >= 640) for (var d = 0; d < 7; d++) g.fillText(DAYS[d], (d + 0.5) / 7 * ww, mid + full * 0.36);
    };
    // heat falls towards its target; the loop ends when nothing moves
    var lastTick = 0;
    var tick = function (now) {
      var dt = Math.min(50, now - lastTick), busy = false; lastTick = now;
      for (var i = 0; i < n; i++) {
        var want = i === hot ? 1 : front >= 0 ? Math.exp(-Math.pow((i - front) / 5, 2)) : 0;
        if (over && hot >= 0 && i !== hot) want = Math.max(want, 0.5 * Math.exp(-Math.pow((i - hot) / 3, 2)));
        var e = 1 - Math.exp(-dt / (want > heat[i] ? 70 : 260));
        heat[i] += (want - heat[i]) * e;
        if (Math.abs(want - heat[i]) > 0.01) busy = true; else heat[i] = want;
      }
      paintWeek();
      if (busy || front >= 0) raf(tick); else wrun = false;
    };
    var wake = function () { if (!wrun) { wrun = true; lastTick = performance.now(); raf(tick); } };
    var place = function (i, m) {
      hot = i; hotRgb = RGB[m.c]; found.style.setProperty('--c', 'rgb(' + hotRgb + ')');
      $('#found-when').textContent = m.when; $('#found-what').textContent = m.what; $('#found-note').textContent = m.note || '';
      var w = found.offsetWidth, x = clamp((i + 0.5) * ww / n - w / 2, 16, ww - w - 16);
      found.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(Math.max(4, mid - wh * 0.62 * 0.31 - found.offsetHeight - 12)) + 'px)';
      found.classList.add('on');
    };
    var tell = function (i, wait) {
      var m = ASKED[i], to = Math.round(m.at * n);
      found.classList.remove('on'); hot = -1; front = -1; hotRgb = RGB[m.c]; wq.textContent = ''; wq.classList.add('caret'); wake();
      var chain = Promise.resolve();
      for (var k = 1; k <= m.q.length; k++) (function (k) { chain = chain.then(function () { wq.textContent = m.q.slice(0, k); return wait(24); }); })(k);
      return chain.then(function () { return wait(260); }).then(function () {
        wq.classList.remove('caret');
        // the light runs back from now until it finds the moment
        return new Promise(function (ok) {
          var t0 = performance.now(), ms = 500 + (n - to) / n * 900;
          (function run(t) {
            var p = clamp((t - t0) / ms, 0, 1), e = 1 - Math.pow(1 - p, 2.6);
            front = n - (n - to) * e; wake();
            if (p < 1 && !over) raf(run); else { front = -1; ok(); }
          })(t0);
        });
      }).then(function () { return wait(0); }).then(function () { place(to, m); wake(); });
    };
    var still = function (i) { var m = ASKED[i]; wq.textContent = m.q; wq.classList.remove('caret'); front = -1; place(Math.round(m.at * n), m); heat[hot] = 1; paintWeek(); };
    measure(); heat = bars.map(function () { return 0; });
    if (motion) { paintWeek(); telling.start(function (wait) { return wait(1100).then(function () { return tell(0, wait); }); }); } else still(0);
    $('#week-ask').addEventListener('click', function () {
      asked = (asked + 1) % ASKED.length; over = false;
      if (motion) telling.start(function (wait) { return tell(asked, wait); }); else still(asked);
    });
    if (hover) {
      wc.addEventListener('pointermove', function (e) {
        var i = clamp(Math.floor(e.offsetX / ww * n), 0, n - 1);
        if (!over) { over = true; telling.stop(); front = -1; wq.textContent = 'what was I doing then?'; wq.classList.remove('caret'); }
        if (i === hot) return;
        var hour = i / n * 7, d = Math.floor(hour), mins = Math.round((7 + (hour - d) * 16) * 60), near = ASKED.filter(function (m) { return Math.abs(Math.round(m.at * n) - i) < 2; })[0], k = Math.floor(noise(i) * LOOK.length);
        place(i, near || { c: 'sky', when: DAYS[d] + ' ' + Math.floor(mins / 60) + ':' + ('0' + mins % 60).slice(-2) + (LOOK[k][0] === '“' ? ' · heard near your mic' : ' · ' + ['Chrome', 'VS Code', 'Word', 'Mail'][k % 4]), what: LOOK[k] });
        wake();
      });
      wc.addEventListener('pointerleave', function () { if (over) { over = false; wq.textContent = ASKED[asked].q; place(Math.round(ASKED[asked].at * n), ASKED[asked]); wake(); } });
    }
    var wt;
    window.addEventListener('resize', function () { clearTimeout(wt); wt = setTimeout(function () {
      if (week.clientWidth === ww && week.clientHeight === wh) return;
      telling.stop(); measure(); still(asked);
    }, 160); });
  }

  /* ---------- the page remembers you, in this tab only: seconds per section, like Jimmy's day ribbon ---------- */
  var thread = $('#thread'), ribbon = $('#ribbon');
  if (thread && ribbon) {
    var log = [], held = false, touchedAt = performance.now(), say = $('#visit-say'), keys = $('#keys'), offNote = $('#off-note');
    var all = $$('main section[data-name]'), hue = function (s) { return 'var(--' + ({ idle: 'eme', violet: 'vio', sky: 'sky', emerald: 'eme', rose: 'rose', amber: 'amb' }[s.dataset.tone] || 'sky') + ')'; };
    ['scroll', 'pointermove', 'keydown', 'pointerdown'].forEach(function (e) { window.addEventListener(e, function () { touchedAt = performance.now(); }, { passive: true }); });
    var each = function () { var sum = {}; log.forEach(function (e) { sum[e.id] = (sum[e.id] || 0) + e.s; }); return sum; };
    var nameOf = function (id) { return document.getElementById(id).dataset.name; };
    var len = function (s) { return s < 60 ? s + (s === 1 ? ' second' : ' seconds') : Math.floor(s / 60) + ' min ' + (s % 60 ? s % 60 + ' s' : ''); };
    var drawVisit = function () {
      thread.textContent = ''; ribbon.textContent = ''; ribbon.classList.remove('pick');
      log.forEach(function (e) {
        var i = document.createElement('i'), a = document.createElement('a');
        i.style.flexGrow = a.style.flexGrow = e.s; i.style.setProperty('--c', e.c); a.style.setProperty('--c', e.c);
        a.href = '#' + e.id; a.dataset.id = e.id; a.title = nameOf(e.id) + ', ' + len(e.s); a.setAttribute('aria-label', 'Back to ' + a.title);
        thread.appendChild(i); ribbon.appendChild(a);
      });
    };
    setInterval(function () {
      // an unattended page counts for at most a minute, as Jimmy caps a gap in your day
      if (held || document.hidden || !current || !current.id || performance.now() - touchedAt > 60000) return;
      var e = log[log.length - 1];
      if (e && e.id === current.id) { e.s++; thread.lastChild.style.flexGrow = e.s; ribbon.lastChild.style.flexGrow = e.s; ribbon.lastChild.title = nameOf(e.id) + ', ' + len(e.s); ribbon.lastChild.setAttribute('aria-label', 'Back to ' + ribbon.lastChild.title); }
      else { log.push({ id: current.id, s: 1, c: hue(current) }); var hits = ribbon.classList.contains('pick'); if (!hits || current.id !== 'visit') drawVisit(); }
    }, 1000);
    var hold = function () {
      held = !held; keys.setAttribute('aria-pressed', held); thread.classList.toggle('paused', held);
      offNote.textContent = held ? 'Paused. This page remembers nothing until you press them again.' : 'Resumed. It remembers from here on, not what you did while it was off.';
    };
    keys.addEventListener('click', hold);
    document.addEventListener('keydown', function (e) { if (e.ctrlKey && e.altKey && e.code === 'KeyJ') { e.preventDefault(); hold(); } });
    var pick = function (ids) { ribbon.classList.toggle('pick', !!ids.length); $$('a', ribbon).forEach(function (a) { a.classList.toggle('hit', ids.indexOf(a.dataset.id) >= 0); }); };
    $$('[data-visit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var sum = each(), ids = Object.keys(sum).filter(function (k) { return k !== 'visit'; }), total = Object.keys(sum).reduce(function (t, k) { return t + sum[k]; }, 0);
        var q = b.dataset.visit;
        if (q === 'forget') { log = []; drawVisit(); say.textContent = 'Forgotten. Not hidden, not archived: gone.'; return; }
        if (!ids.length) { drawVisit(); say.textContent = held ? 'Nothing: you paused it.' : 'Nothing yet. Scroll up and look around, then ask again.'; return; }
        if (q === 'longest') {
          var top = ids.sort(function (x, y) { return sum[y] - sum[x]; })[0];
          pick([top]); say.textContent = '“' + nameOf(top) + '”, for ' + len(sum[top]).trim() + '.';
        } else if (q === 'skipped') {
          var here = all.indexOf($('#visit')), missed = all.filter(function (s, i) { return s.id && i < here && (sum[s.id] || 0) < 3; }).map(function (s) { return s.dataset.name; });
          pick([]); say.textContent = !missed.length ? 'Nothing. You gave every part at least three seconds.'
            : 'You went straight past ' + missed.slice(0, 3).map(function (m) { return '“' + m + '”'; }).join(', ') + (missed.length > 3 ? ' and ' + (missed.length - 3) + ' more.' : '.');
        } else { pick([]); say.textContent = len(total).trim() + ', across ' + Object.keys(sum).length + ' parts of the page. Time you spent elsewhere isn\'t counted.'; }
      });
    });
  }

  /* ---------- one dot of 143 is Jimmy ---------- */
  var cpu = $('#cpu');
  if (cpu) for (var ci = 0; ci < 143; ci++) { var dotEl = document.createElement('i'); if (ci === 84) dotEl.className = 'me'; cpu.appendChild(dotEl); }

  /* ---------- clips and the film ---------- */
  $$('video[data-loop]').forEach(function (v) {
    v.muted = true; v.loop = true; v.playsInline = true;
    if (!motion) return;
    watch(v, function (on) {
      if (on) { if (!v.src) v.src = v.dataset.src; var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      else v.pause();
    });
  });
  var film = $('#film');
  function playFilm(e) {
    var v = $('video', film);
    if (!film.classList.contains('playing')) {
      film.classList.add('playing');
      var f = document.createElement('video');
      f.src = '/video/film.mp4'; f.poster = '/video/film.jpg'; f.controls = true; f.playsInline = true; f.autoplay = true;
      f.setAttribute('aria-label', 'The Jimmy film, 1 minute 6 seconds, with music');
      v.pause(); v.replaceWith(f); $('.film-play', film).remove(); f.focus();
      v = f;
    } else v.play();
    if (e && !film.contains(e.currentTarget)) film.scrollIntoView({ behavior: motion ? 'smooth' : 'auto', block: 'center' });
  }
  if (film) $$('[data-play-film]').forEach(function (b) { b.addEventListener('click', playFilm); });

  /* ---------- the three questions: pinned, one per stretch of scroll, then the dock ---------- */
  var shows = $('#shows');
  if (shows) {
    var wide = window.matchMedia('(min-width: 861px) and (min-height: 620px)');
    var STEPS = [['emerald', 'On?'], ['sky', 'Listening?'], ['violet', 'Watching?'], ['sky', 'Showing you']];
    var step = -1, queued = false;
    var update = function () {
      queued = false;
      if (!shows.classList.contains('pinned')) return;
      var r = shows.getBoundingClientRect(), p = clamp(-r.top / (r.height - window.innerHeight), 0, 1);
      var s = p < 0.17 ? 0 : p < 0.36 ? 1 : p < 0.55 ? 2 : 3;
      if (s === step) return;
      var moved = step !== -1;
      step = s;
      shows.dataset.step = s; shows.dataset.tone = STEPS[s][0]; shows.dataset.status = STEPS[s][1];
      if (current === shows) { tone(shows); if (moved) field.ripple(window.innerWidth / 2, window.innerHeight * 0.55, STEPS[s][0], 1); }
    };
    var pin = function () {
      shows.classList.toggle('pinned', motion && wide.matches);
      step = -1;
      if (shows.classList.contains('pinned')) update();
      else { shows.removeAttribute('data-step'); shows.dataset.tone = 'idle'; shows.dataset.status = 'On'; }
    };
    window.addEventListener('scroll', function () { if (!queued) { queued = true; raf(update); } }, { passive: true });
    window.addEventListener('resize', update);
    wide.addEventListener('change', pin);
    pin();
  }

  /* ---------- the working status dock: the app's five rows ---------- */
  var dock = $('#dock');
  if (dock) {
    var f = function (id, k) { return $('#' + id + ' [data-f="' + k + '"]'); };
    var hint = $('#dock-hint'), listen = 31, paused = 0, camOn = true, pct = 62, screens = 214, ticks = 0, curtained = false;
    var pts = [30, 26, 32, 18, 27, 10, 28, 22, 30];
    var clock = function (s) { return Math.floor(s / 3600) + ':' + ('0' + Math.floor(s % 3600 / 60)).slice(-2) + ':' + ('0' + s % 60).slice(-2); };
    var paint = function () {
      dock.classList.toggle('warn', !!paused);
      $('#dock-state').textContent = paused ? 'Paused' : 'All good';
      $('#t-listen').classList.toggle('off', !!paused); $('#t-cam').classList.toggle('off', !camOn);
      f('t-listen', 'title').textContent = paused ? 'Name only · ' + clock(paused) : 'Just talk · ' + listen + 's';
      $('#t-listen .mini').textContent = paused ? 'Resume' : 'Pause';
      f('t-cam', 'title').textContent = camOn ? "Idle · you're here" : 'Off';
      f('t-upd', 'title').textContent = pct < 100 ? 'Downloading v2.3.1' : 'Jimmy v2.3.1 is ready';
      f('t-upd', 'sub').textContent = pct + '%';
      f('t-upd', 'bar').style.transform = 'scaleX(' + pct / 100 + ')';
      f('t-cap', 'title').textContent = curtained ? 'Curtain down' : paused ? 'Paused' : 'Remembering';
      $('#screens').textContent = screens;
    };
    var second = function () {
      ticks++;
      if (paused) paused--; else { listen = listen > 1 ? listen - 1 : 31; if (!curtained && ticks % 3 === 0) screens++; }
      pct = Math.min(100, pct + 2);
      pts.push(8 + Math.round(Math.random() * 26)); pts.shift();
      $('#spark').setAttribute('points', pts.map(function (y, i) { return i * 20 + ',' + y; }).join(' '));
      paint();
    };
    var timer = 0;
    watch(dock, function (v) {
      if (v && !timer && motion) timer = setInterval(function () { if (!document.hidden) second(); }, 1000);
      else if (!v && timer) { clearInterval(timer); timer = 0; }
    }, { threshold: 0.1 });
    dock.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      var a = b.dataset.act;
      if (a === 'pause') {
        paused = paused ? 0 : 7200; listen = 31;
        hint.textContent = paused ? 'Paused. The mic only listens for "Jimmy", and nothing is stored.' : 'Resumed.';
      } else if (a === 'cam') {
        camOn = !camOn; b.setAttribute('aria-checked', camOn);
        hint.textContent = camOn ? "Camera on: it looks only when you're away." : 'Camera off. It stays off until you switch it back.';
      } else {
        var cur = $('#dock-curtain');
        curtained = true; cur.classList.add('down'); hint.textContent = 'Curtain down. Nothing is captured under it.';
        setTimeout(function () { curtained = false; cur.classList.remove('down'); paint(); }, 2200);
      }
      paint();
    });
    paint();
  }

  /* ---------- ask ---------- */
  var demo = $('#askdemo');
  if (demo) {
    var buttons = $$('[data-ask]'), replies = $$('.reply', demo), text = $('#ask-text'), asking = scene(), touched = false, at = 0;
    var answer = function (i, wait) {
      at = i;
      buttons.forEach(function (b, j) { b.setAttribute('aria-pressed', i === j); });
      var q = buttons[i].textContent;
      if (!wait || !motion) { text.textContent = q; text.classList.remove('caret'); replies.forEach(function (r, j) { r.classList.toggle('on', i === j); }); return Promise.resolve(); }
      replies.forEach(function (r) { r.classList.remove('on'); });
      text.classList.add('caret');
      var chain = Promise.resolve();
      for (var k = 1; k <= q.length; k++) (function (k) { chain = chain.then(function () { text.textContent = q.slice(0, k); return wait(26); }); })(k);
      return chain.then(function () { return wait(380); }).then(function () { text.classList.remove('caret'); replies[i].classList.add('on'); });
    };
    buttons.forEach(function (b, i) {
      b.addEventListener('click', function () { touched = true; asking.start(function (wait) { return answer(i, wait); }); });
    });
    if (motion) watch(demo, function (v) {
      if (!v) { asking.stop(); if (!replies.some(function (r) { return r.classList.contains('on'); })) answer(at); return; }
      if (touched) return;
      asking.start(function (wait) {
        var next = function (i) { return wait(4200).then(function () { return answer(i % 4, wait); }).then(function () { return next(i + 1); }); };
        return next(at + 1);
      });
    }, { threshold: 0.35 });
  }

  /* ---------- act: one sentence, done with Jimmy's cursor ---------- */
  var desk = $('#desk2');
  if (desk) {
    var win = $('#setwin'), okay = $('#okay'), cur = $('#vcur'), note = $('#desk-note'), typed = $('#vtype em'), acting = scene();
    var spot = null, move = 0;
    var part = function (n) { return $('[data-c="' + n + '"]', desk); };
    var put = function (p, lean) { spot = p; cur.style.transform = 'translate(' + p[0] + 'px,' + p[1] + 'px) rotate(' + (lean || 0) + 'deg)'; };
    var inOut = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
    // The app's own move: from where it is, on a slight curve, ease in and out, longer ways a little slower.
    var glide = function (n, label, wait) {
      var el = part(n), a = desk.getBoundingClientRect(), b = el.getBoundingClientRect();
      var from = spot || [a.width / 2, 24], to = [b.left - a.left + Math.min(b.width / 2, 46), b.top - a.top + b.height / 2];
      var dx = to[0] - from[0], dy = to[1] - from[1], d = Math.hypot(dx, dy) || 1, bow = Math.min(60, d * 0.16) * (dx >= 0 ? -1 : 1);
      var mid = [(from[0] + to[0]) / 2 - dy / d * bow, (from[1] + to[1]) / 2 + dx / d * bow];
      var ms = Math.min(760, 320 + 16 * Math.sqrt(Math.abs(dx) + Math.abs(dy))), t0 = performance.now(), mine = ++move;
      cur.classList.remove('press', 'typing'); cur.classList.add('on'); cur.classList.toggle('left', to[0] + 170 > a.width); $('#vlabel').textContent = 'Jimmy · ' + label;
      $$('.aim', desk).forEach(function (x) { x.classList.remove('aim'); });
      (function step(now) {
        if (mine !== move) return;
        var r = clamp((now - t0) / ms, 0, 1), t = inOut(r), u = 1 - t;
        put([u * u * from[0] + 2 * u * t * mid[0] + t * t * to[0], u * u * from[1] + 2 * u * t * mid[1] + t * t * to[1]],
          Math.sin(Math.PI * t) * clamp(dx / 22, -12, 12));
        if (r > 0.6) el.classList.add('aim');
        if (r < 1) raf(step);
      })(t0);
      return wait(ms + 90);
    };
    var press = function () { cur.classList.remove('press'); void cur.offsetWidth; cur.classList.add('press'); };
    var type = function (text, wait) {
      var i = 0; typed.textContent = ''; $('#sname').textContent = ''; cur.classList.add('typing');
      return (function next() {
        if (i >= text.length) return wait(420);
        var ch = document.createElement('span'); ch.textContent = text[i++]; typed.appendChild(ch); $('#sname').textContent = text.slice(0, i);
        return wait(125).then(next);
      })();
    };
    var finish = function () {
      win.classList.add('dark', 'loud'); $('#sname').textContent = 'Asha'; $('#slang').textContent = 'Hindi';
      note.textContent = 'Done: name Asha, dark mode on, volume 70, language Hindi.';
    };
    var reset = function () {
      move++; spot = null; win.classList.remove('dark', 'loud'); okay.classList.remove('on'); cur.classList.remove('on', 'press', 'typing');
      $('#sname').textContent = 'Guest'; $('#slang').textContent = 'English'; note.textContent = '';
      $$('.aim', desk).forEach(function (x) { x.classList.remove('aim'); });
    };
    var play = function (wait) {
      reset();
      return wait(900).then(function () { return glide('name', 'Display name', wait); })
        .then(function () { okay.classList.add('on'); return wait(1900); })
        .then(function () { note.textContent = 'You: "yes."'; return wait(700); })
        .then(function () { okay.classList.remove('on'); press(); return wait(220); })
        .then(function () { return type('Asha', wait); })
        .then(function () { return glide('dark', 'Dark mode', wait); })
        .then(function () { press(); win.classList.add('dark'); return wait(480); })
        .then(function () { return glide('vol', 'Volume', wait); })
        .then(function () { press(); win.classList.add('loud'); return wait(560); })
        .then(function () { return glide('lang', 'Language', wait); })
        .then(function () { press(); $('#slang').textContent = 'Hindi'; return wait(480); })
        .then(function () { finish(); return wait(900); })
        .then(function () { cur.classList.remove('on'); $$('.aim', desk).forEach(function (x) { x.classList.remove('aim'); }); return wait(4200); })
        .then(function () { return play(wait); });
    };
    if (motion) {
      watch(desk, function (v) { if (v) acting.start(play); else acting.stop(); }, { threshold: 0.45 });
      $('#desk-again').addEventListener('click', function () { acting.start(play); });
    } else { finish(); $('#desk-again').hidden = true; }
  }

  /* ---------- the camera: only when you walk away ---------- */
  var cam = $('#cam');
  if (cam) {
    var walk = $('#walk'), state = $('#cam-state'), count = $('.lens-count', cam), looking = scene(), away = false;
    var rest = function () {
      cam.classList.remove('open'); count.style.transition = 'none'; count.style.strokeDashoffset = 578;
      state.textContent = "Off. You're working."; walk.textContent = 'Walk away'; walk.disabled = false; away = false;
    };
    var leave = function (wait) {
      walk.disabled = true; state.textContent = 'No keyboard or mouse…';
      count.style.transition = motion ? 'stroke-dashoffset 2s linear' : 'none'; count.style.strokeDashoffset = 0;
      return wait(motion ? 2100 : 0).then(function () {
        cam.classList.add('open'); state.textContent = 'One look…';
        return wait(motion ? 1800 : 0);
      }).then(function () {
        cam.classList.remove('open'); state.textContent = 'Nobody there. Curtain down.';
        walk.textContent = 'Come back'; walk.disabled = false; away = true;
      });
    };
    walk.addEventListener('click', function () {
      if (away) { rest(); state.textContent = 'Back. Curtain lifted.'; setTimeout(function () { if (!away && !walk.disabled) state.textContent = "Off. You're working."; }, 1800); }
      else looking.start(leave);
    });
    once(cam, function () { if (motion) looking.start(function (wait) { return wait(900).then(function () { return leave(wait); }); }); }, { threshold: 0.7 });
  }

  /* ---------- help improve Jimmy: off until you say so ---------- */
  var share = $('#share');
  if (share) {
    var SAMPLE = '{\n  "day": "2026-12-23", "version": "2.3.1",\n  "install": "random 16 hex", "profile": "balanced",\n  "camera_mode": "idle", "requests": 16,\n  "routes": {"recall": {"n": 9, "p50_ms": 900}},\n  "models": {"gemini-3.5-flash-lite": {"steps": 13}},\n  "crashes": 0\n}';
    share.addEventListener('click', function () {
      var on = share.getAttribute('aria-checked') !== 'true';
      share.setAttribute('aria-checked', on);
      $('#share-state').textContent = on ? 'On. Numbers only, once a day.' : 'Off, until you say so.';
      $('#payload').textContent = on ? SAMPLE : 'Nothing is sent.';
    });
  }

  /* ---------- it fixes itself ---------- */
  var fixer = $('#fixer');
  if (fixer) {
    var items = $$('.checklist li', fixer), list = $('.checklist', fixer), fixbtn = $('#fixbtn'), fixed = $('#fixed'), bad = $('.checklist li.bad', fixer), checking = scene(), done = false;
    var fix = function () {
      done = true; bad.classList.add('fixed', 'done'); $('use', bad).setAttribute('href', '#i-check');
      fixed.textContent = 'Fixed itself.'; fixbtn.disabled = true; fixer.classList.add('go');
    };
    var check = function (wait) {
      done = false; fixer.classList.remove('go'); bad.classList.remove('fixed'); $('use', bad).setAttribute('href', '#i-warn');
      fixed.textContent = ''; fixbtn.disabled = true; list.classList.add('running');
      items.forEach(function (li) { li.classList.remove('done'); });
      var chain = wait(500);
      items.forEach(function (li) { chain = chain.then(function () { li.classList.add('done'); return wait(520); }); });
      return chain.then(function () { fixbtn.disabled = false; return wait(2600); }).then(function () { if (!done) fix(); });
    };
    fixbtn.addEventListener('click', function () { if (!done) fix(); });
    if (motion) watch(fixer, function (v) {
      if (v && !done) checking.start(check);
      else if (!v) { checking.stop(); list.classList.remove('running'); fixbtn.disabled = done; fixer.classList.remove('go'); }
      else fixer.classList.add('go');
    }, { threshold: 0.45 });
  }

  /* ---------- the day map's marker only moves while you can see it ---------- */
  var day = $('#daycard');
  if (day) watch(day, function (v) { day.classList.toggle('go', v); }, { threshold: 0.2 });

  /* ---------- surfaces light up under the pointer (React Bits' spotlight) ---------- */
  var surfaces = $$('.jcard,.fixer,.dock,.prose .panel,.stat,.answers>div');
  surfaces.forEach(function (el) { el.classList.add('spot'); });
  if (hover) {
    var lit = null, last = null, pending = false;
    document.addEventListener('pointermove', function (e) {
      last = e;
      if (pending) return;
      pending = true;
      raf(function () {
        pending = false;
        var el = last.target.closest && last.target.closest('.spot');
        if (lit && lit !== el) lit.classList.remove('lit');
        lit = el;
        if (!el) return;
        var r = el.getBoundingClientRect();
        el.style.setProperty('--mx', (last.clientX - r.left) + 'px'); el.style.setProperty('--my', (last.clientY - r.top) + 'px');
        el.classList.add('lit');
      });
    }, { passive: true });
  }

  /* ---------- magnet button ---------- */
  var magnet = $('[data-magnet]');
  if (magnet && hover && motion) {
    var zone = magnet.parentElement;
    zone.addEventListener('pointermove', function (e) {
      var r = magnet.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      magnet.style.transform = Math.hypot(dx, dy) < r.width * 0.8 ? 'translate(' + clamp(dx * 0.2, -8, 8) + 'px,' + clamp(dy * 0.3, -6, 6) + 'px)' : '';
    });
    zone.addEventListener('pointerleave', function () { magnet.style.transform = ''; });
  }

  /* ---------- docs pages: copy, tabs, a table of contents that follows ---------- */
  $$('.code').forEach(function (block) {
    if (!navigator.clipboard) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'copy'; b.textContent = 'Copy';
    b.addEventListener('click', function () {
      navigator.clipboard.writeText(block.querySelector('pre').innerText).then(function () {
        b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1500);
      });
    });
    block.appendChild(b);
  });
  $$('[data-tabs]').forEach(function (list) {
    var tabs = $$('[role=tab]', list);
    var pick = function (t, focus) {
      tabs.forEach(function (b) {
        var on = b === t; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
        document.getElementById(b.getAttribute('aria-controls')).hidden = !on;
      });
      if (focus) t.focus();
    };
    tabs.forEach(function (b, i) {
      b.addEventListener('click', function () { pick(b); });
      b.addEventListener('keydown', function (e) {
        var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length], true); }
      });
    });
  });
  var toc = $('.toc');
  if (toc) {
    var bar = document.createElement('div'); bar.className = 'readbar'; bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
    var links = $$('a[href^="#"]', toc), secs = links.map(function (a) { return document.getElementById(a.getAttribute('href').slice(1)); });
    var tocq = false;
    var onScroll = function () {
      tocq = false;
      var h = document.documentElement, max = h.scrollHeight - h.clientHeight, cur = 0;
      bar.style.transform = 'scaleX(' + (max > 0 ? h.scrollTop / max : 0) + ')';
      secs.forEach(function (s, i) { if (s && s.getBoundingClientRect().top < window.innerHeight * 0.3) cur = i; });
      links.forEach(function (a, i) { a.classList.toggle('active', i === cur); });
    };
    window.addEventListener('scroll', function () { if (!tocq) { tocq = true; raf(onScroll); } }, { passive: true });
    onScroll();
  }
})();
