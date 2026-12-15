(function () {
  'use strict';
  var C = window.ChordEar;
  var $ = function (id) { return document.getElementById(id); };
  var AC = window.AudioContext || window.webkitAudioContext;
  var HOP = 0.125, WIN = 16384, MAX_FRAMES = 4800;
  var S = { mode: 'idle', frames: [], sr: 44100, inst: 'guitar', sel: null, vi: {}, res: null, segs: [], usage: [], sample: false, token: 0, gridSig: '' };
  var live = { ctx: null, stream: null, an: null, analyzer: null, buf: null, timer: 0 };
  var playCtx = null, playSrc = null;

  /* ---------- helpers ---------- */
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function fmt(t) { t = Math.max(0, Math.round(t)); return Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2); }
  function setStatus(kind, text) { $('status').setAttribute('data-s', kind); $('statusText').textContent = text; }
  function notice(msg) { var n = $('notice'); if (msg) { n.textContent = msg; n.hidden = false; } else n.hidden = true; }
  function keyOf() { return S.res && S.res.key && S.res.keys[0].p >= 0.12 ? S.res.key : null; }
  function name(state) { return C.chordName(state, keyOf()); }
  function split(state) { var n = name(state), m = /^[A-G][#b]?/.exec(n)[0]; return [m, n.slice(m.length)]; }
  function noteList(state) { var f = C.usesFlats(keyOf()); return C.STATE_PCS[state].map(function (p) { return C.noteName(p, f); }).join(' '); }

  /* ---------- analysis ---------- */
  function refresh() {
    S.res = C.analyzeFrames(S.frames, HOP, { final: S.mode !== 'live' });
    S.segs = C.mergeSegments(S.res.segments);
    S.usage = C.chordUsage(S.segs);
    render();
  }
  function shownState() {
    if (S.sel != null) return S.sel;
    if (S.mode === 'live') {
      var p = S.res && S.res.path; if (!p || !p.length) return null;
      var v = p[p.length - 1]; return v === C.NOCHORD ? null : v;
    }
    return S.usage.length ? S.usage[0].state : null;
  }
  function heroLabel() {
    if (S.sel != null) return 'Selected chord';
    if (S.mode === 'live') return 'Hearing now';
    if (S.sample) return 'Sample progression';
    return S.usage.length ? 'Most played chord' : 'Waiting for sound';
  }
  function avgChroma(state) {
    var out = new Float64Array(12), n = 0, r = S.res; if (!r || !r.sm) return out;
    function add(i) { var v = r.sm[i]; if (!v) return; n++; for (var k = 0; k < 12; k++) out[k] += v[k]; }
    if (S.mode === 'live' && S.sel == null) { for (var i = Math.max(0, r.T - 3); i < r.T; i++) add(i); }
    else if (state != null) { r.segments.forEach(function (s) { if (s.state === state) for (var i = s.i0; i <= s.i1; i++) add(i); }); }
    else { for (var j = 0; j < r.T; j++) add(j); }
    return out;
  }

  /* ---------- render ---------- */
  function renderHero() {
    var st = shownState(), big = $('bigChord');
    $('heroLabel').textContent = heroLabel();
    big.textContent = '';
    var tones = {}, vals = new Float64Array(12);
    if (st == null) {
      big.className = 'big idle'; big.textContent = '–';
      $('bigMeta').textContent = S.mode === 'live' ? 'Listening. Play something with clear notes.' : 'Press Listen, or load a file.';
      if (S.mode === 'live') vals = liveChroma();
    } else {
      big.className = 'big';
      var p = split(st); big.appendChild(el('span', 'r', p[0])); if (p[1]) big.appendChild(el('span', 's', p[1]));
      var rn = C.roman(st, keyOf());
      var meta = $('bigMeta'); meta.textContent = '';
      meta.appendChild(el('b', null, noteList(st)));
      if (rn) meta.appendChild(document.createTextNode('  \u00b7  ' + rn + ' in ' + C.keyName(keyOf())));
      C.STATE_PCS[st].forEach(function (pc) { tones[pc] = 1; });
      vals = S.mode === 'live' && S.sel == null ? liveChroma() : avgChroma(st);
    }
    paintBars(vals, tones);
  }
  var barsBuilt = false;
  function paintBars(vals, tones) {
    var box = $('chroma'), f = C.usesFlats(keyOf()), i, mx = 0;
    if (!barsBuilt) {
      for (i = 0; i < 12; i++) { var d = el('div'); d.appendChild(el('span')); d.appendChild(el('em', null, '')); d.lastChild.style.fontStyle = 'normal'; box.appendChild(d); }
      barsBuilt = true;
    }
    for (i = 0; i < 12; i++) if (vals[i] > mx) mx = vals[i];
    for (i = 0; i < 12; i++) {
      var d2 = box.children[i];
      d2.firstChild.style.height = Math.max(4, mx > 0 ? Math.round(100 * vals[i] / mx * 0.72) : 4) + '%';
      d2.lastChild.textContent = C.noteName(i, f);
      d2.className = tones[i] ? 'on' : '';
    }
  }
  function liveChroma() {
    var out = new Float64Array(12), n = 0, fr = S.frames, tun = S.res ? S.res.tuning || 0 : 0;
    for (var i = Math.max(0, fr.length - 2); i < fr.length; i++) {
      if (fr[i].rms < 0.003 || fr[i].peaks.length < 6) continue;
      var c = C.frameChroma(fr[i].peaks, tun); for (var k = 0; k < 12; k++) out[k] += c[k]; n++;
    }
    return out;
  }
  function renderKey() {
    var r = S.res, box = $('keyCands'), facts = $('facts');
    box.textContent = ''; facts.textContent = '';
    if (!r || !r.key) { $('keyName').textContent = '–'; box.appendChild(el('div', 'muted', 'The key appears after a few seconds of music.')); return; }
    $('keyName').textContent = C.keyName(r.key);
    r.keys.slice(0, 3).forEach(function (k, i) {
      var row = el('div', 'cand' + (i === 0 ? ' top' : ''));
      var f = C.usesFlats(k);
      row.appendChild(el('span', null, C.keyName(k)));
      row.appendChild(el('span', null, Math.round(k.p * 100) + '%'));
      var bar = el('div', 'bar'), b = el('b'); b.style.width = Math.max(2, Math.round(k.p * 100)) + '%'; bar.appendChild(b); row.appendChild(bar);
      box.appendChild(row);
    });
    var p0 = r.keys[0].p;
    facts.appendChild(el('span', null, p0 >= 0.6 ? 'Clear match.' : p0 >= 0.35 ? 'Likely, with a close runner-up.' : 'Unsure. Relative major and minor keys share the same notes.'));
    if (Math.abs(r.tuningCents) >= 8) facts.appendChild(el('span', null, 'Tuned about ' + Math.abs(r.tuningCents) + ' cents ' + (r.tuningCents > 0 ? 'sharp' : 'flat') + ' of A440.'));
  }
  function renderStrip() {
    var strip = $('strip'), segs = S.segs, key = keyOf();
    strip.textContent = '';
    if (!segs.length) { strip.appendChild(el('div', 'empty', 'No chords yet.')); $('loopLine').textContent = ''; return; }
    segs.forEach(function (s, i) {
      var b = el('button', 'chip' + (S.mode === 'live' && i === segs.length - 1 && S.sel == null ? ' now' : ''));
      b.type = 'button'; b.setAttribute('aria-pressed', S.sel === s.state ? 'true' : 'false');
      b.appendChild(el('b', null, name(s.state)));
      var rn = C.roman(s.state, key);
      b.appendChild(el('small', null, fmt(s.t0) + (rn ? '  ' + rn : '')));
      b.addEventListener('click', function () { S.sel = S.sel === s.state ? null : s.state; renderHero(); renderStrip(); renderGrid(true); });
      strip.appendChild(b);
    });
    if (S.mode === 'live') strip.scrollTop = strip.scrollHeight;
    var lp = C.findLoop(segs);
    $('loopLine').textContent = lp ? 'Repeats about ' + lp.repeats + ' times: ' + lp.states.map(name).join(' – ') : segs.length + ' chord changes';
  }

  /* ---------- diagrams ---------- */
  function diagram(inst, v, root) {
    var I = C.INSTR[inst], n = I.tuning.length, x0 = 26, W = 72, top = 40, fh = 22, rows = 5;
    function X(i) { return x0 + i * W / (n - 1); }
    var base = v.maxF <= 5 ? 1 : v.minF, s = '<svg class="dia" viewBox="0 0 124 184" role="img" aria-label="' + inst + ' fingering ' + C.shortShape(v) + '">', i, r;
    for (r = 0; r <= rows; r++) s += '<line class="' + (r === 0 && base === 1 ? 'nut' : 'fret') + '" x1="' + x0 + '" x2="' + (x0 + W) + '" y1="' + (top + r * fh) + '" y2="' + (top + r * fh) + '"/>';
    for (i = 0; i < n; i++) s += '<line class="str" x1="' + X(i) + '" x2="' + X(i) + '" y1="' + top + '" y2="' + (top + rows * fh) + '"/>';
    if (base > 1) s += '<text class="base" x="2" y="' + (top + fh / 2 + 3) + '">' + base + 'fr</text>';
    if (v.barre) {
      var by = top + (v.barre.fret - base + 0.5) * fh;
      s += '<rect class="barre" x="' + (X(v.barre.from) - 8) + '" y="' + (by - 8) + '" width="' + (X(v.barre.to) - X(v.barre.from) + 16) + '" height="16" rx="8"/>';
    }
    for (i = 0; i < n; i++) {
      var f = v.frets[i], isRoot = f >= 0 && (I.tuning[i] + f) % 12 === root, cx = X(i);
      if (f < 0) s += '<path class="mute" d="M' + (cx - 4) + ' ' + (top - 18) + 'l8 8m0 -8l-8 8"/>';
      else if (f === 0) s += '<circle class="open' + (isRoot ? ' root' : '') + '" cx="' + cx + '" cy="' + (top - 14) + '" r="4.5"/>';
      else {
        var cy = top + (f - base + 0.5) * fh;
        s += '<circle class="dot' + (isRoot ? ' root' : '') + '" cx="' + cx + '" cy="' + cy + '" r="7.5"/><text class="num" x="' + cx + '" y="' + (cy + 3.2) + '">' + (v.fingers[i] || '') + '</text>';
      }
      s += '<text class="lbl" x="' + cx + '" y="' + (top + rows * fh + 16) + '">' + I.names[i] + '</text>';
    }
    return s + '</svg>';
  }
  function gridStates() {
    var list = S.usage.filter(function (u) { return u.share >= 0.03 && (u.count >= 2 || u.share >= 0.08); }).slice(0, 10).map(function (u) { return u.state; });
    if (!list.length) list = S.usage.slice(0, 6).map(function (u) { return u.state; });
    if (S.sel != null && list.indexOf(S.sel) < 0) list.unshift(S.sel);
    return list;
  }
  function buildCard(state) {
    var inst = S.inst, q = Math.floor(state / 12), root = state % 12, list = C.voicings(inst, root, q), key = keyOf();
    var vk = inst + ':' + state, idx = Math.min(S.vi[vk] || 0, Math.max(0, list.length - 1)), v = list[idx];
    var card = el('article', 'card'); card.dataset.state = state;
    var h = el('h3'), nb = el('button', null, name(state)); nb.type = 'button'; nb.title = 'Select this chord';
    nb.addEventListener('click', function () { S.sel = S.sel === state ? null : state; renderHero(); renderStrip(); renderGrid(true); });
    h.appendChild(nb); var rn = C.roman(state, key); if (rn) h.appendChild(el('small', null, rn));
    card.appendChild(h);
    if (!v) { card.appendChild(el('p', 'shape', 'No easy ' + inst + ' fingering found for this chord.')); return card; }
    var wrap = el('div'); wrap.innerHTML = diagram(inst, v, root); card.appendChild(wrap.firstChild);
    var nav = el('div', 'nav'), prev = el('button', null, '‹'), nxt = el('button', null, '›');
    prev.type = nxt.type = 'button'; prev.setAttribute('aria-label', 'Previous fingering'); nxt.setAttribute('aria-label', 'Next fingering');
    prev.disabled = idx === 0; nxt.disabled = idx >= list.length - 1;
    function go(d) { S.vi[vk] = idx + d; var nc = buildCard(state); card.replaceWith(nc); markCards(); }
    prev.addEventListener('click', function () { go(-1); }); nxt.addEventListener('click', function () { go(1); });
    nav.appendChild(prev); nav.appendChild(el('span', null, (idx + 1) + ' / ' + list.length)); nav.appendChild(nxt);
    card.appendChild(nav);
    card.appendChild(el('pre', 'tab', C.ascii(inst, v)));
    var u = S.usage.filter(function (x) { return x.state === state; })[0];
    var info = C.shortShape(v) + '  ·  ' + (v.barre ? 'barre at fret ' + v.barre.fret : v.nFingers + (v.nFingers === 1 ? ' finger' : ' fingers'));
    card.appendChild(el('p', 'shape', info));
    if (u) card.appendChild(el('p', 'shape', u.count + (u.count === 1 ? ' time' : ' times') + ', ' + Math.round(u.share * 100) + '% of the song'));
    return card;
  }
  function markCards() {
    var hear = null;
    if (S.mode === 'live' && S.res && S.res.path && S.res.path.length) { var v = S.res.path[S.res.path.length - 1]; if (v !== C.NOCHORD) hear = v; }
    Array.prototype.forEach.call($('grid').children, function (c) {
      var st = +c.dataset.state;
      c.classList.toggle('sel', S.sel === st);
      c.classList.toggle('hear', hear === st && S.sel == null);
    });
  }
  function renderGrid(force) {
    var list = gridStates(), sig = [S.inst, C.usesFlats(keyOf()) ? 'f' : 's', list.join(',')].join('|'), grid = $('grid');
    $('instHint').textContent = S.inst === 'guitar'
      ? 'Standard tuning, low to high: E A D G B e. Fret numbers read left to right from the lowest string.'
      : 'Standard GCEA tuning with the high G string on the left. Fret numbers read left to right.';
    if (!force && sig === S.gridSig) { markCards(); return; }
    S.gridSig = sig; grid.textContent = '';
    if (!list.length) { grid.appendChild(el('div', 'empty', 'Fingerings appear here once chords are heard.')); return; }
    list.forEach(function (st) { grid.appendChild(buildCard(st)); });
    markCards();
  }
  function render() { renderHero(); renderKey(); renderStrip(); renderGrid(false); }

  /* ---------- sources ---------- */
  function stopLive() {
    clearInterval(live.timer); live.timer = 0;
    if (live.stream) live.stream.getTracks().forEach(function (t) { t.stop(); });
    if (live.ctx) { try { live.ctx.close(); } catch (e) {} }
    live.stream = live.ctx = live.an = null;
    $('level').style.width = '0';
  }
  function stopPlayback() { if (playSrc) { try { playSrc.stop(); } catch (e) {} playSrc = null; } }
  function stopAll() { S.token++; stopLive(); stopPlayback(); $('listenBtn').setAttribute('aria-pressed', 'false'); $('listenBtn').textContent = 'Listen with microphone'; }
  function reset(mode) { S.mode = mode; S.frames = []; S.sel = null; S.vi = {}; S.res = null; S.segs = []; S.usage = []; S.sample = false; S.gridSig = ''; notice(''); }

  async function startLive() {
    stopAll(); reset('live');
    var ctx;
    try { ctx = new AC(); } catch (e) { return fail('This browser has no Web Audio support. Try Chrome, Edge, Safari or Firefox.'); }
    var md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) { try { ctx.close(); } catch (e) {} return fail('This page cannot use the microphone here. Use Analyze an audio file or Play sample, or open the standalone copy in your browser to listen live.'); }
    var stream;
    try { stream = await md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (e) {
      try { ctx.close(); } catch (x) {}
      var denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      return fail(denied ? 'The microphone is blocked in this view. Allow it in your browser, or open the standalone copy of this page. Analyzing an audio file works everywhere.' : 'No microphone was found. Connect one, or analyze an audio file instead.');
    }
    try { await ctx.resume(); } catch (e) {}
    live.ctx = ctx; live.stream = stream; S.sr = ctx.sampleRate;
    var src = ctx.createMediaStreamSource(stream);
    live.an = ctx.createAnalyser(); live.an.fftSize = WIN; live.an.smoothingTimeConstant = 0;
    src.connect(live.an);
    live.analyzer = C.makeAnalyzer(S.sr, WIN); live.buf = new Float32Array(WIN);
    $('listenBtn').setAttribute('aria-pressed', 'true'); $('listenBtn').textContent = 'Stop listening';
    setStatus('live', 'Listening'); S.mode = 'live';
    render();
    live.timer = setInterval(tick, HOP * 1000);
  }
  function tick() {
    if (!live.an) return;
    live.an.getFloatTimeDomainData(live.buf);
    var f = live.analyzer(live.buf, 0); S.frames.push(f);
    $('level').style.width = Math.min(100, Math.max(0, Math.round(100 * (20 * Math.log10(f.rms + 1e-6) + 60) / 50))) + '%';
    if (S.frames.length % 8 === 0) refresh(); else { renderHero(); }
    if (S.frames.length >= MAX_FRAMES) { stopAll(); finish('Stopped after 10 minutes'); }
  }
  function fail(msg) { S.mode = 'idle'; setStatus('idle', 'Idle'); notice(msg); render(); }
  function finish(text) { S.mode = S.sample ? 'file' : 'file'; refresh(); setStatus('done', text); }
  function stopAndFinish() { stopAll(); if (S.frames.length) { setStatus('done', 'Stopped. ' + S.usage.length + ' chords heard'); S.mode = 'file'; refresh(); } else { setStatus('idle', 'Idle'); S.mode = 'idle'; render(); } }

  function yieldUI() { return new Promise(function (r) { setTimeout(r, 0); }); }
  async function analyzeSamples(x, sr, label, opts) {
    var tk = ++S.token; S.sr = sr;
    var an = C.makeAnalyzer(sr, WIN), step = Math.round(sr * HOP), total = Math.min(Math.floor((x.length - WIN) / step) + 1, MAX_FRAMES), frames = [];
    if (total < 1) { fail('That recording is too short to analyze.'); return; }
    setStatus('busy', 'Analyzing 0%');
    for (var i = 0; i < total; i++) {
      frames.push(an(x, i * step));
      if (i % 40 === 39) { setStatus('busy', 'Analyzing ' + Math.round(100 * i / total) + '%'); await yieldUI(); if (tk !== S.token) return; }
    }
    S.frames = frames; S.mode = 'file'; S.sample = !!(opts && opts.sample);
    refresh();
    var note = x.length / sr > MAX_FRAMES * HOP + 1 ? ' (first 10 minutes)' : '';
    setStatus('done', label + note + ': ' + S.usage.length + ' chords, ' + (S.res.key ? C.keyName(S.res.key) : 'no clear key'));
  }
  async function loadFile(file) {
    stopAll(); reset('file'); render(); setStatus('busy', 'Decoding ' + file.name);
    var tk = S.token;
    try {
      var data = await file.arrayBuffer();
      var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      var octx = new OAC(1, 1, 44100);
      var audio = await new Promise(function (res, rej) { var p = octx.decodeAudioData(data, res, rej); if (p && p.then) p.then(res, rej); });
      if (tk !== S.token) return;
      var len = audio.length, mono = new Float32Array(len), ch, k;
      for (ch = 0; ch < audio.numberOfChannels; ch++) { var d = audio.getChannelData(ch); for (k = 0; k < len; k++) mono[k] += d[k] / audio.numberOfChannels; }
      await analyzeSamples(mono, audio.sampleRate, file.name);
    } catch (e) { fail('That file could not be decoded as audio. Try an MP3, WAV, M4A or OGG file.'); }
  }

  /* ---------- built-in sample: a synthesized plucked-string progression ---------- */
  function synth(prog, secEach, sr) {
    var n = Math.floor(sr * secEach * prog.length), x = new Float32Array(n);
    prog.forEach(function (ch, ci) {
      var base = 36 + ch[0], notes = [base], i0 = Math.floor(ci * secEach * sr), i1 = Math.floor((ci + 1) * secEach * sr);
      ch[1].slice(1).forEach(function (iv, k) { notes.push(base + 12 + iv + (k > 1 ? 12 : 0)); });
      notes.push(base + 24);
      notes.forEach(function (m, ni) {
        var f = 440 * Math.pow(2, (m - 69) / 12), off = Math.floor(ni * 0.02 * sr);
        for (var h = 1; h <= 4; h++) {
          var a = 0.2 / h, w = 2 * Math.PI * f * h / sr;
          for (var i = i0 + off; i < i1; i++) { var t = (i - i0) / sr; x[i] += a * Math.exp(-t * 0.9) * Math.sin(w * (i - i0)); }
        }
      });
    });
    return x;
  }
  function sampleAudio(sr) {
    var M = [0, 4, 7], m = [0, 3, 7], D7 = [0, 4, 7, 10];
    return synth([[9, m], [5, M], [0, M], [7, M], [9, m], [2, m], [4, D7], [9, m]], 2, sr);
  }
  async function loadSample(play) {
    stopAll(); reset('file'); S.sample = true;
    var sr = 44100, x = sampleAudio(sr);
    if (play && AC) {
      try {
        playCtx = playCtx || new AC(); await playCtx.resume();
        var b = playCtx.createBuffer(1, x.length, sr); b.copyToChannel(x, 0);
        var g = playCtx.createGain(); g.gain.value = 0.6; g.connect(playCtx.destination);
        playSrc = playCtx.createBufferSource(); playSrc.buffer = b; playSrc.connect(g); playSrc.start();
      } catch (e) {}
    }
    await analyzeSamples(x, sr, 'Sample', { sample: true });
  }

  /* ---------- tabs text ---------- */
  function tabsText() {
    var out = [];
    Array.prototype.forEach.call($('grid').children, function (c) {
      var pre = c.querySelector('.tab'), h = c.querySelector('h3 button'), sh = c.querySelector('.shape');
      if (pre && h) out.push(h.textContent + '  (' + C.INSTR[S.inst].label + ', ' + sh.textContent.split('  ')[0] + ')\n' + pre.textContent);
    });
    return out.join('\n\n');
  }

  /* ---------- wiring ---------- */
  $('listenBtn').addEventListener('click', function () { if (live.timer) stopAndFinish(); else startLive(); });
  $('fileIn').addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; if (f) loadFile(f); e.target.value = ''; });
  $('sampleBtn').addEventListener('click', function () { loadSample(true); });
  $('clearBtn').addEventListener('click', function () { stopAll(); reset('idle'); setStatus('idle', 'Idle'); render(); });
  function setInst(k) {
    S.inst = k; $('instGuitar').setAttribute('aria-pressed', k === 'guitar'); $('instUke').setAttribute('aria-pressed', k === 'ukulele'); renderGrid(true);
  }
  $('instGuitar').addEventListener('click', function () { setInst('guitar'); });
  $('instUke').addEventListener('click', function () { setInst('ukulele'); });
  $('copyBtn').addEventListener('click', function () {
    var b = $('copyBtn'), txt = tabsText();
    function done(t) { b.textContent = t; setTimeout(function () { b.textContent = 'Copy tabs'; }, 1600); }
    try { navigator.clipboard.writeText(txt).then(function () { done('Copied'); }, function () { done('Copy blocked'); }); } catch (e) { done('Copy blocked'); }
  });
  ['dragover', 'drop'].forEach(function (ev) {
    document.addEventListener(ev, function (e) {
      e.preventDefault();
      if (ev === 'drop' && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
    });
  });
  window.addEventListener('pagehide', stopAll);

  setInst('guitar');
  render();
  setTimeout(function () { loadSample(false); }, 40);
})();
