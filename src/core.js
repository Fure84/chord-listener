/* Chord Ear core: pure DSP, chord/key detection and fretboard voicing solver. No DOM. */
(function (root) {
  'use strict';

  var QUALS = [
    { id: 'maj',  iv: [0, 4, 7],     sfx: '',     prior: 1.00, fifth: 7 },
    { id: 'min',  iv: [0, 3, 7],     sfx: 'm',    prior: 1.00, fifth: 7 },
    { id: '7',    iv: [0, 4, 7, 10], sfx: '7',    prior: 0.93, fifth: 7, req: [0, 4, 10] },
    { id: 'm7',   iv: [0, 3, 7, 10], sfx: 'm7',   prior: 0.93, fifth: 7, req: [0, 3, 10] },
    { id: 'maj7', iv: [0, 4, 7, 11], sfx: 'maj7', prior: 0.92, fifth: 7, req: [0, 4, 11] },
    { id: 'sus4', iv: [0, 5, 7],     sfx: 'sus4', prior: 0.90, fifth: 7 },
    { id: 'sus2', iv: [0, 2, 7],     sfx: 'sus2', prior: 0.90, fifth: 7 },
    { id: 'dim',  iv: [0, 3, 6],     sfx: 'dim',  prior: 0.88, fifth: 6 },
    { id: '5',    iv: [0, 7],        sfx: '5',    prior: 0.90, fifth: 7 }
  ];
  var NQ = QUALS.length, NSTATE = NQ * 12 + 1, NOCHORD = NQ * 12;
  var SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  var FLAT_MAJOR = { 5: 1, 10: 1, 3: 1, 8: 1, 1: 1 };
  var FLAT_MINOR = { 2: 1, 7: 1, 0: 1, 5: 1, 10: 1, 3: 1 };
  var MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
  var MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10, 11];
  var KS_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  var KS_MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  /* ---------- spelling ---------- */
  function usesFlats(key) {
    if (!key) return false;
    return key.mode === 'major' ? !!FLAT_MAJOR[key.tonic] : !!FLAT_MINOR[key.tonic];
  }
  function noteName(pc, flats) { return (flats ? FLAT : SHARP)[((pc % 12) + 12) % 12]; }
  function chordName(state, key) {
    var q = Math.floor(state / 12), r = state % 12, f = usesFlats(key);
    return noteName(r, f) + QUALS[q].sfx;
  }
  function keyName(key) { return noteName(key.tonic, usesFlats(key)) + (key.mode === 'minor' ? ' minor' : ' major'); }
  var ROMAN = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'];
  function roman(state, key) {
    if (!key) return '';
    var q = Math.floor(state / 12), r = state % 12, id = QUALS[q].id;
    var d = ((r - key.tonic) % 12 + 12) % 12;
    var base = ROMAN[d];
    if (key.mode === 'minor') {
      base = ['I', 'bII', 'II', 'III', '#III', 'IV', '#IV', 'V', 'VI', '#VI', 'VII', '#VII'][d];
    }
    var minorQ = id === 'min' || id === 'm7' || id === 'dim';
    var out = minorQ ? base.toLowerCase() : base;
    if (id === 'dim') out += '°';
    else if (id === '7' || id === 'm7') out += '7';
    else if (id === 'maj7') out += 'maj7';
    else if (id === 'sus4') out += 'sus4';
    else if (id === 'sus2') out += 'sus2';
    else if (id === '5') out += '5';
    return out;
  }

  /* ---------- FFT ---------- */
  function makeFFT(N) {
    var bits = Math.round(Math.log2(N)), rev = new Uint32Array(N), cs = new Float64Array(N / 2), sn = new Float64Array(N / 2), i;
    for (i = 0; i < N; i++) { var x = i, r = 0; for (var b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
    for (i = 0; i < N / 2; i++) { cs[i] = Math.cos(2 * Math.PI * i / N); sn[i] = -Math.sin(2 * Math.PI * i / N); }
    return function (re, im) {
      var i, j, k, t;
      for (i = 0; i < N; i++) { j = rev[i]; if (j > i) { t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (var size = 2; size <= N; size <<= 1) {
        var half = size >> 1, step = N / size;
        for (i = 0; i < N; i += size) {
          for (j = i, k = 0; j < i + half; j++, k += step) {
            var k2 = j + half, wr = cs[k], wi = sn[k];
            var tr = re[k2] * wr - im[k2] * wi, ti = re[k2] * wi + im[k2] * wr;
            re[k2] = re[j] - tr; im[k2] = im[j] - ti; re[j] += tr; im[j] += ti;
          }
        }
      }
    };
  }

  /* ---------- frame analysis: audio window -> tonal peaks ---------- */
  function bandWeight(f) {
    if (f < 80) return 0.45;
    if (f < 1000) return 1;
    if (f < 2600) return 1 - 0.6 * (f - 1000) / 1600;
    return 0.4;
  }
  function makeAnalyzer(sr, N) {
    N = N || 16384;
    var fft = makeFFT(N), win = new Float64Array(N), re = new Float64Array(N), im = new Float64Array(N);
    for (var i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    var kmin = Math.max(3, Math.ceil(60 * N / sr)), kmax = Math.min(N / 2 - 3, Math.floor(2600 * N / sr));
    var W = Math.max(6, Math.round(40 * N / sr));
    var mag = new Float64Array(N / 2), pre = new Float64Array(N / 2 + 2);
    var absFloor = 0.0015 * N / 4;
    return function analyze(x, off) {
      var sum = 0, k;
      for (var i = 0; i < N; i++) { var v = x[off + i]; sum += v * v; re[i] = v * win[i]; im[i] = 0; }
      var rms = Math.sqrt(sum / N);
      fft(re, im);
      var top = Math.min(N / 2 - 1, kmax + W + 2);
      for (k = 0; k <= top; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      pre[0] = 0;
      for (k = 0; k <= top; k++) pre[k + 1] = pre[k] + mag[k];
      var maxMag = 0;
      for (k = kmin; k <= kmax; k++) if (mag[k] > maxMag) maxMag = mag[k];
      var peaks = [];
      if (maxMag > absFloor) {
        for (k = kmin; k <= kmax; k++) {
          var m = mag[k];
          if (m < absFloor || m < 0.02 * maxMag || m <= mag[k - 1] || m < mag[k + 1]) continue;
          var lo = Math.max(0, k - W), hi = Math.min(top, k + W);
          var mean = (pre[hi + 1] - pre[lo]) / (hi - lo + 1);
          if (m < 2.4 * mean) continue;
          var a = Math.log(mag[k - 1] + 1e-12), b = Math.log(m), c = Math.log(mag[k + 1] + 1e-12);
          var den = a - 2 * b + c, d = den < -1e-9 ? 0.5 * (a - c) / den : 0;
          if (d > 0.5) d = 0.5; if (d < -0.5) d = -0.5;
          var f = (k + d) * sr / N;
          peaks.push([69 + 12 * Math.log2(f / 440), Math.sqrt(m / maxMag) * bandWeight(f)]);
        }
        peaks.sort(function (p, q) { return q[1] - p[1]; });
        if (peaks.length > 48) peaks.length = 48;
      }
      var flat = new Float32Array(peaks.length * 2);
      for (var j = 0; j < peaks.length; j++) { flat[2 * j] = peaks[j][0]; flat[2 * j + 1] = peaks[j][1]; }
      return { rms: rms, peaks: flat };
    };
  }

  /* ---------- tuning, chroma ---------- */
  function estimateTuning(frames) {
    var sx = 0, sy = 0, tot = 0;
    for (var t = 0; t < frames.length; t++) {
      var p = frames[t].peaks;
      for (var i = 0; i < p.length; i += 2) {
        var a = 2 * Math.PI * (p[i] - Math.round(p[i])), w = p[i + 1] * p[i + 1];
        sx += w * Math.cos(a); sy += w * Math.sin(a); tot += w;
      }
    }
    if (tot <= 0 || Math.sqrt(sx * sx + sy * sy) < 0.2 * tot) return 0;
    return Math.atan2(sy, sx) / (2 * Math.PI);
  }
  function frameChroma(peaks, tun) {
    var c = new Float64Array(12);
    for (var i = 0; i < peaks.length; i += 2) {
      var m = peaks[i] - tun, r = Math.round(m), d = Math.abs(m - r);
      c[((r % 12) + 12) % 12] += peaks[i + 1] * Math.max(0.1, 1 - 1.6 * d);
    }
    var n = 0, k; for (k = 0; k < 12; k++) n += c[k] * c[k];
    n = Math.sqrt(n);
    if (n > 0) for (k = 0; k < 12; k++) c[k] /= n;
    return c;
  }

  /* ---------- templates ---------- */
  var TEMPL = (function () {
    var arr = [];
    for (var q = 0; q < NQ; q++) for (var r = 0; r < 12; r++) {
      var v = new Float64Array(12), n = 0, k;
      QUALS[q].iv.forEach(function (iv, idx) { v[(r + iv) % 12] = idx === 0 ? 1 : (iv === QUALS[q].fifth ? 0.85 : 0.95); });
      for (k = 0; k < 12; k++) n += v[k] * v[k];
      n = Math.sqrt(n); for (k = 0; k < 12; k++) v[k] /= n;
      arr.push(v);
    }
    return arr;
  })();
  var STATE_PCS = (function () {
    var arr = [];
    for (var q = 0; q < NQ; q++) for (var r = 0; r < 12; r++) arr.push(QUALS[q].iv.map(function (i) { return (r + i) % 12; }));
    return arr;
  })();

  /* ---------- Viterbi with a flat switching penalty ---------- */
  function viterbi(E, T, S, lambda) {
    var back = new Int16Array(T * S), prev = new Float64Array(S), cur = new Float64Array(S), s, t;
    for (s = 0; s < S; s++) prev[s] = E[s];
    for (t = 1; t < T; t++) {
      var bi = 0, bv = prev[0];
      for (s = 1; s < S; s++) if (prev[s] > bv) { bv = prev[s]; bi = s; }
      var sw = bv - lambda;
      for (s = 0; s < S; s++) {
        if (prev[s] >= sw) { cur[s] = prev[s] + E[t * S + s]; back[t * S + s] = s; }
        else { cur[s] = sw + E[t * S + s]; back[t * S + s] = bi; }
      }
      var tmp = prev; prev = cur; cur = tmp;
    }
    var best = 0; for (s = 1; s < S; s++) if (prev[s] > prev[best]) best = s;
    var path = new Int16Array(T);
    for (t = T - 1; t >= 0; t--) { path[t] = best; best = back[t * S + best]; }
    return path;
  }

  /* ---------- key ---------- */
  function pearson(a, b) {
    var ma = 0, mb = 0, i; for (i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; } ma /= 12; mb /= 12;
    var n = 0, da = 0, db = 0;
    for (i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) * (a[i] - ma); db += (b[i] - mb) * (b[i] - mb); }
    return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0;
  }
  function scaleSet(tonic, mode) {
    var set = {}; (mode === 'major' ? MAJOR_SCALE : MINOR_SCALE).forEach(function (i) { set[(tonic + i) % 12] = 1; });
    return set;
  }
  function diatonic(state, tonic, mode) {
    if (state === NOCHORD) return false;
    var set = scaleSet(tonic, mode), pcs = STATE_PCS[state];
    for (var i = 0; i < pcs.length; i++) if (!set[pcs[i]]) return false;
    return true;
  }
  function tonicChord(state, tonic, mode) {
    if (state === NOCHORD || state % 12 !== tonic) return false;
    var id = QUALS[Math.floor(state / 12)].id;
    if (id === '5' || id === 'sus2' || id === 'sus4') return true;
    return mode === 'major' ? (id === 'maj' || id === '7' || id === 'maj7') : (id === 'min' || id === 'm7');
  }
  function estimateKey(chromaSum, segs, opts) {
    var cands = [], total = 0, i, k;
    segs.forEach(function (s) { total += s.dur; });
    for (var mode = 0; mode < 2; mode++) {
      var prof = mode ? KS_MIN : KS_MAJ, md = mode ? 'minor' : 'major';
      for (var tonic = 0; tonic < 12; tonic++) {
        var rot = new Float64Array(12);
        for (k = 0; k < 12; k++) rot[k] = prof[((k - tonic) % 12 + 12) % 12];
        var sc = pearson(chromaSum, rot), fit = 0, ton = 0;
        if (total > 0) {
          segs.forEach(function (s) {
            if (diatonic(s.state, tonic, md)) fit += s.dur;
            if (tonicChord(s.state, tonic, md)) ton += s.dur;
          });
          sc += 0.8 * fit / total + 0.6 * ton / total;
          if (segs.length) {
            if (tonicChord(segs[0].state, tonic, md)) sc += 0.15;
            if (opts && opts.final && tonicChord(segs[segs.length - 1].state, tonic, md)) sc += 0.15;
          }
        }
        cands.push({ tonic: tonic, mode: md, score: sc });
      }
    }
    cands.sort(function (a, b) { return b.score - a.score; });
    var z = 0; cands.forEach(function (c) { c.p = Math.exp(5 * (c.score - cands[0].score)); z += c.p; });
    cands.forEach(function (c) { c.p /= z; });
    return cands;
  }

  /* ---------- whole-song analysis ---------- */
  function analyzeFrames(frames, hop, opts) {
    opts = opts || {};
    var T = frames.length, lambda = opts.lambda || 1.0, silentRms = opts.silentRms || 0.003;
    var res = { segments: [], key: null, keys: [], tuningCents: 0, active: 0, T: T, hop: hop, path: null, chroma: new Float64Array(12) };
    if (!T) return res;
    var tun = estimateTuning(frames); res.tuningCents = Math.round(tun * 100);
    var ch = new Array(T), silent = new Array(T), t, s, k;
    for (t = 0; t < T; t++) {
      silent[t] = frames[t].rms < silentRms || frames[t].peaks.length < 6;
      ch[t] = silent[t] ? null : frameChroma(frames[t].peaks, tun);
    }
    var sm = new Array(T), chromaSum = new Float64Array(12);
    for (t = 0; t < T; t++) {
      if (silent[t]) { sm[t] = null; continue; }
      var v = new Float64Array(12), n = 0;
      for (var d = -1; d <= 1; d++) { var u = t + d; if (u >= 0 && u < T && ch[u]) { n++; for (k = 0; k < 12; k++) v[k] += ch[u][k]; } }
      var nn = 0; for (k = 0; k < 12; k++) nn += v[k] * v[k]; nn = Math.sqrt(nn) || 1;
      for (k = 0; k < 12; k++) v[k] /= nn;
      sm[t] = v; res.active++;
      for (k = 0; k < 12; k++) chromaSum[k] += ch[t][k];
    }
    res.chroma = chromaSum; res.sm = sm; res.tuning = tun;
    if (!res.active) return res;
    var E = new Float32Array(T * NSTATE);
    for (t = 0; t < T; t++) {
      if (!sm[t]) { E[t * NSTATE + NOCHORD] = 1; continue; }
      for (s = 0; s < NOCHORD; s++) {
        var tp = TEMPL[s], dot = 0; for (k = 0; k < 12; k++) dot += sm[t][k] * tp[k];
        E[t * NSTATE + s] = dot * QUALS[Math.floor(s / 12)].prior;
      }
      E[t * NSTATE + NOCHORD] = 0.25;
    }
    function toSegs(path) {
      var out = [], i = 0;
      while (i < T) {
        var j = i; while (j + 1 < T && path[j + 1] === path[i]) j++;
        if (path[i] !== NOCHORD) out.push({ state: path[i], t0: i * hop, dur: (j - i + 1) * hop, i0: i, i1: j });
        i = j + 1;
      }
      return out;
    }
    var path = viterbi(E, T, NSTATE, lambda), segs = toSegs(path);
    var keys = estimateKey(chromaSum, segs, opts);
    if (opts.keyBonus !== false && keys[0].p > 0.2) {
      var kk = keys[0];
      for (t = 0; t < T; t++) if (sm[t]) for (s = 0; s < NOCHORD; s++) if (diatonic(s, kk.tonic, kk.mode)) E[t * NSTATE + s] += 0.04;
      path = viterbi(E, T, NSTATE, lambda); segs = toSegs(path);
      keys = estimateKey(chromaSum, segs, opts);
    }
    res.path = path; res.segments = segs; res.keys = keys; res.key = keys[0];
    return res;
  }

  /* ---------- summaries ---------- */
  function mergeSegments(segs) { // join neighbours that share a chord
    var out = [];
    segs.forEach(function (s) {
      var l = out[out.length - 1];
      if (l && l.state === s.state && Math.abs((l.t0 + l.dur) - s.t0) < 0.6) l.dur = s.t0 + s.dur - l.t0;
      else out.push({ state: s.state, t0: s.t0, dur: s.dur });
    });
    return out;
  }
  function chordUsage(segs) {
    var m = {}, total = 0;
    segs.forEach(function (s) { m[s.state] = m[s.state] || { state: s.state, dur: 0, count: 0, first: s.t0 }; m[s.state].dur += s.dur; m[s.state].count++; total += s.dur; });
    var arr = Object.keys(m).map(function (k) { m[k].share = total ? m[k].dur / total : 0; return m[k]; });
    arr.sort(function (a, b) { return b.dur - a.dur; });
    return arr;
  }
  function findLoop(segs) {
    var seq = segs.map(function (s) { return s.state; }), n = seq.length;
    if (n < 6) return null;
    for (var p = 2; p <= 8; p++) {
      if (n < 2 * p) break;
      var ok = 0; for (var i = p; i < n; i++) if (seq[i] === seq[i - p]) ok++;
      if (ok / (n - p) >= 0.72) {
        var cnt = {}; for (var j = 0; j < n; j++) { var key = j % p + ':' + seq[j]; cnt[key] = (cnt[key] || 0) + 1; }
        var loop = []; for (var q = 0; q < p; q++) {
          var best = -1, bc = 0; for (var s in cnt) { var pr = s.split(':'); if (+pr[0] === q && cnt[s] > bc) { bc = cnt[s]; best = +pr[1]; } }
          loop.push(best);
        }
        var uniq = {}; loop.forEach(function (x) { uniq[x] = 1; });
        if (Object.keys(uniq).length < 2) continue;
        return { states: loop, repeats: Math.round(n / p) };
      }
    }
    return null;
  }

  /* ---------- fretboard voicings ---------- */
  var INSTR = {
    guitar: { label: 'Guitar', tuning: [40, 45, 50, 55, 59, 64], names: ['E', 'A', 'D', 'G', 'B', 'e'], frets: 5 },
    ukulele: { label: 'Ukulele', tuning: [67, 60, 64, 69], names: ['G', 'C', 'E', 'A'], frets: 5 }
  };
  var vcache = {};
  function voicings(instKey, root, qi) {
    var ck = instKey + ':' + root + ':' + qi;
    if (vcache[ck]) return vcache[ck];
    var inst = INSTR[instKey], n = inst.tuning.length, guitar = instKey === 'guitar', Q = QUALS[qi];
    var pcs = {}; Q.iv.forEach(function (i) { pcs[(root + i) % 12] = 1; });
    var req = (Q.req || Q.iv).map(function (i) { return (root + i) % 12; });
    var fifthPc = (root + Q.fifth) % 12, fifthOptional = !!Q.req;
    var found = {}, cur = new Array(n), lo0;

    function evaluate() {
      var first = -1, last = -1, i;
      for (i = 0; i < n; i++) if (cur[i] >= 0) { if (first < 0) first = i; last = i; }
      if (first < 0) return;
      var sounded = 0; for (i = first; i <= last; i++) { if (cur[i] < 0) return; sounded++; }
      if (guitar ? (sounded < (Q.id === '5' ? 3 : 4) || (Q.id === '5' && sounded > 4)) : sounded < n) return;
      var cov = {}; for (i = first; i <= last; i++) cov[(inst.tuning[i] + cur[i]) % 12] = 1;
      for (i = 0; i < req.length; i++) if (!cov[req[i]]) return;
      if (!fifthOptional && !cov[fifthPc]) return;
      if (guitar && (inst.tuning[first] + cur[first]) % 12 !== root) return;
      var fretted = [], minF = 99, maxF = 0;
      for (i = first; i <= last; i++) if (cur[i] > 0) { fretted.push(i); if (cur[i] < minF) minF = cur[i]; if (cur[i] > maxF) maxF = cur[i]; }
      if (fretted.length && minF !== lo0) return;
      var barre = null, atMin = fretted.filter(function (s) { return cur[s] === minF; }), fingers = fretted.length;
      if (atMin.length >= 2) {
        var a = atMin[0], b = atMin[atMin.length - 1], clear = true, contig = true;
        for (i = a; i <= b; i++) { if (cur[i] <= 0) clear = false; if (cur[i] !== minF) contig = false; }
        if (clear && (contig || (a === first && b === last))) { barre = { fret: minF, from: a, to: b }; fingers = fretted.length - atMin.length + 1; }
      }
      if (fingers > 4) return;
      var mutes = n - sounded, opens = 0; for (i = first; i <= last; i++) if (cur[i] === 0) opens++;
      var cost = fingers + 1.2 * mutes + (barre ? 0.6 : 0) + (fretted.length ? 0.45 * minF + 0.25 * (maxF - minF) : 0) - 0.3 * opens + (fifthOptional && !cov[fifthPc] ? 0.5 : 0);
      var key = cur.join(',');
      if (found[key]) return;
      // finger numbers
      var fg = new Array(n).fill(0), num = barre ? 2 : 1, rest = fretted.filter(function (s) { return !(barre && cur[s] === minF && s >= barre.from && s <= barre.to); });
      rest.sort(function (x, y) { return cur[x] - cur[y] || x - y; });
      rest.forEach(function (s) { fg[s] = Math.min(4, num++); });
      if (barre) for (i = barre.from; i <= barre.to; i++) if (cur[i] === minF) fg[i] = 1;
      found[key] = { frets: cur.slice(), fingers: fg, barre: barre, cost: cost, minF: fretted.length ? minF : 0, maxF: maxF, nFingers: fingers };
    }
    function rec(s) {
      if (s === n) { evaluate(); return; }
      var open = inst.tuning[s];
      if (guitar) { cur[s] = -1; rec(s + 1); }
      if (pcs[open % 12]) { cur[s] = 0; rec(s + 1); }
      for (var f = lo0; f <= lo0 + 3; f++) if (pcs[(open + f) % 12]) { cur[s] = f; rec(s + 1); }
    }
    for (lo0 = 1; lo0 <= 12; lo0++) rec(0);
    var list = Object.keys(found).map(function (k) { return found[k]; });
    list.sort(function (a, b) { return a.cost - b.cost; });
    var out = [];
    for (var i = 0; i < list.length && out.length < 6; i++) {
      var ok = true;
      for (var j = 0; j < out.length; j++) {
        var diff = 0; for (var s = 0; s < n; s++) if (out[j].frets[s] !== list[i].frets[s]) diff++;
        if (diff < 2) { ok = false; break; }
      }
      if (ok) out.push(list[i]);
    }
    vcache[ck] = out;
    return out;
  }
  function ascii(instKey, v) {
    var inst = INSTR[instKey], lines = [];
    for (var s = inst.tuning.length - 1; s >= 0; s--) {
      var f = v.frets[s], t = f < 0 ? 'x' : String(f);
      lines.push(inst.names[s] + '|--' + (t.length < 2 ? t + '-' : t) + '--');
    }
    return lines.join('\n');
  }
  function shortShape(v) {
    var multi = v.frets.some(function (f) { return f > 9; });
    return v.frets.map(function (f) { return f < 0 ? 'x' : String(f); }).join(multi ? '-' : '');
  }

  var api = {
    QUALS: QUALS, NSTATE: NSTATE, NOCHORD: NOCHORD, INSTR: INSTR,
    makeAnalyzer: makeAnalyzer, analyzeFrames: analyzeFrames, mergeSegments: mergeSegments, chordUsage: chordUsage, findLoop: findLoop,
    chordName: chordName, keyName: keyName, roman: roman, noteName: noteName, usesFlats: usesFlats, STATE_PCS: STATE_PCS,
    voicings: voicings, frameChroma: frameChroma, estimateTuning: estimateTuning, ascii: ascii, shortShape: shortShape, diatonic: diatonic
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ChordEar = api;
})(typeof window !== 'undefined' ? window : this);
