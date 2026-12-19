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
      f.setAttribute('aria-label', 'The Jimmy film, 1 minute 1 second, with music');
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
    var STEPS = [['idle', 'On?'], ['sky', 'Listening?'], ['violet', 'Watching?'], ['sky', 'Showing you']];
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

  /* ---------- the working status dock ---------- */
  var dock = $('#dock');
  if (dock) {
    var f = function (id, k) { return $('#' + id + ' [data-f="' + k + '"]'); };
    var listen = 31, paused = 0, camOn = true, cd = 240, why = false, pct = 62, screens = 214, ticks = 0, curtained = false;
    var pts = [30, 26, 32, 18, 27, 10, 28, 22, 30], seen = false;
    var clock = function (s) {
      var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = ('0' + s % 60).slice(-2);
      return h ? h + ':' + ('0' + m).slice(-2) + ':' + x : m + ':' + x;
    };
    var head = function () {
      var el = $('#dock-state');
      el.classList.toggle('warn', !!paused);
      el.lastElementChild.textContent = paused ? 'Paused' : 'All working';
    };
    var paint = function () {
      $('#t-listen').classList.toggle('off', !!paused);
      f('t-listen', 'title').textContent = paused ? 'Paused · ' + clock(paused) : 'Just talk · ' + listen + 's';
      f('t-listen', 'sub').textContent = paused ? 'Nothing is stored. Say "Jimmy, resume".' : listen > 20 ? 'No need to say its name.' : '"next" and "scroll down" still work.';
      $('#t-listen .ring').style.setProperty('--p', paused ? 0 : listen / 31);
      $('#t-listen .mini').textContent = paused ? 'Resume' : 'Pause 2h';
      f('t-cam', 'title').textContent = camOn ? 'Off while you work' : 'Switched off';
      f('t-cam', 'sub').textContent = why ? 'It opens only after 90 s without keyboard or mouse, for up to 6 s, then lets go.'
        : camOn ? 'Looks again in ' + clock(cd) + ", only if you're away." : 'Nothing watches until you switch it back on.';
      $('#t-cam .mini').textContent = why ? 'OK' : 'Why?';
      f('t-upd', 'title').textContent = pct < 100 ? '0.5 MB patch · ' + pct + '%' : 'Ready to install';
      f('t-upd', 'sub').textContent = pct < 100 ? 'Downloading in the background.' : 'Update now, or at the next start.';
      f('t-upd', 'bar').style.transform = 'scaleX(' + pct / 100 + ')';
      f('t-cap', 'title').textContent = curtained ? 'Curtain down' : paused ? 'Paused' : 'Remembering';
      $('#screens').textContent = screens;
      head();
    };
    var second = function () {
      ticks++;
      if (paused) paused--; else { listen = listen > 1 ? listen - 1 : 31; if (!curtained && ticks % 3 === 0) screens++; }
      if (camOn) cd = cd > 1 ? cd - 1 : 300;
      pct = pct >= 100 ? (ticks % 6 === 0 ? 8 : 100) : Math.min(100, pct + 2);
      pts.push(8 + Math.round(Math.random() * 26)); pts.shift();
      $('#spark').setAttribute('points', pts.map(function (y, i) { return i * 20 + ',' + y; }).join(' '));
      $('#load-cpu').textContent = 2 + Math.floor(Math.random() * 4);
      paint();
    };
    var timer = 0;
    watch(dock, function (v) {
      seen = v;
      if (v && !timer && motion) timer = setInterval(function () { if (!document.hidden) second(); }, 1000);
      else if (!v && timer) { clearInterval(timer); timer = 0; }
    }, { threshold: 0.1 });
    dock.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      var a = b.dataset.act, hint = $('#dock-hint');
      if (a === 'pause') {
        paused = paused ? 0 : 7200; listen = 31;
        hint.textContent = paused ? 'Paused: the mic only listens for "Jimmy", and nothing is stored.' : 'Resumed.';
      } else if (a === 'cam') {
        camOn = !camOn; b.setAttribute('aria-checked', camOn); why = false;
        hint.textContent = camOn ? 'Camera back on: still only when you are away.' : 'Camera off. It stays off until you switch it back.';
      } else if (a === 'why') why = !why;
      else if (a === 'curtain') {
        var cur = $('#dock-curtain');
        curtained = true; cur.classList.add('down'); paint();
        setTimeout(function () { curtained = false; cur.classList.remove('down'); paint(); }, 2200);
      }
      paint();
    });
    paint();
  }

  /* ---------- ask ---------- */
  var demo = $('#askdemo');
  if (demo) {
    var buttons = $$('.asks button'), replies = $$('.reply', demo), text = $('#ask-text'), asking = scene(), touched = false, at = 0;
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
    var at = null, move = 0;
    var part = function (n) { return $('[data-c="' + n + '"]', desk); };
    var put = function (p, lean) { at = p; cur.style.transform = 'translate(' + p[0] + 'px,' + p[1] + 'px) rotate(' + (lean || 0) + 'deg)'; };
    var inOut = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
    // The app's own move: from where it is, on a slight curve, ease in and out, longer ways a little slower.
    var glide = function (n, label, wait) {
      var el = part(n), a = desk.getBoundingClientRect(), b = el.getBoundingClientRect();
      var from = at || [a.width / 2, 24], to = [b.left - a.left + Math.min(b.width / 2, 46), b.top - a.top + b.height / 2];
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
      move++; at = null; win.classList.remove('dark', 'loud'); okay.classList.remove('on'); cur.classList.remove('on', 'press', 'typing');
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
    var SAMPLE = '{\n  "day": "2026-12-17", "version": "1.0.12",\n  "install": "random 16 hex", "profile": "balanced",\n  "camera_mode": "idle", "requests": 16,\n  "routes": {"recall": {"n": 9, "p50_ms": 900}},\n  "models": {"gemini-3.5-flash-lite": {"steps": 13}},\n  "crashes": 0\n}';
    share.addEventListener('click', function () {
      var on = share.getAttribute('aria-checked') !== 'true';
      share.setAttribute('aria-checked', on);
      $('#share-state').innerHTML = on ? 'Sharing: on. <em>Numbers only, once a day.</em>' : 'Sharing: off. <em>Until you say so.</em>';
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
  var surfaces = $$('.tile,.visual,.jcard,.panel,.nums article,.steps li,details,.gamecard,.ledger,.stat,.answers>div');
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
