/* DAILYGAME v1. No backend, no network calls: static files + localStorage only.
   Scoring (log scale): err = |log10(guess / truth)| = orders of magnitude off.
   score = max(0, round(100 * (1 - err / 3))), so 3 or more orders off scores 0
   and a guess within about 12% (err < 0.05) scores 98 or better. */
(function () {
  'use strict';
  // Launch epoch: the local calendar date of question #1. Day number = days since this date + 1.
  var EPOCH = { y: 2026, m: 12, d: 21 }; // Dec 21, 2026 (month is 1-based here)
  var STORE = 'dailygame.v1';
  var DAY_MS = 86400000;

  function utcDay(y, m, d) { return Date.UTC(y, m - 1, d); }
  // Day number from the player's LOCAL date. Using UTC of the local Y/M/D keeps DST from shifting the count.
  function dayNumber(now) {
    return Math.floor((utcDay(now.getFullYear(), now.getMonth() + 1, now.getDate()) - utcDay(EPOCH.y, EPOCH.m, EPOCH.d)) / DAY_MS) + 1;
  }
  // Daily pick: (day number - 1) modulo dataset size. Same question for everyone on the same local date.
  function pickIndex(day, n) { return (((day - 1) % n) + n) % n; }
  function score(guess, truth) { var e = Math.abs(Math.log10(guess / truth)); return { err: e, score: Math.max(0, Math.round(100 * (1 - e / 3))) }; }

  var params = new URLSearchParams(location.search);
  var preview = parseInt(params.get('day'), 10); // ?day=N previews question N without touching saved stats
  var isPreview = isFinite(preview);
  var day = isPreview ? preview : dayNumber(new Date());
  var DATA = window.DG_DATA;
  var q = DATA[pickIndex(day, DATA.length)];

  function $(id) { return document.getElementById(id); }
  function load() { try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch (e) { return null; } }
  var state = load() || { played: 0, streak: 0, best: 0, lastDay: 0, dist: [0, 0, 0, 0, 0], results: {} };
  function save() { if (!isPreview) try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {} }

  function fmt(x) {
    if (x === 0) return '0';
    var a = Math.abs(x);
    if (a >= 1e6 || a < 0.001) { return x.toExponential(3).replace(/\.?0+e/, 'e').replace('e+', ' × 10^').replace('e-', ' × 10^-'); }
    return x.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  function parseGuess(s) {
    s = String(s).trim().replace(/,/g, '').replace(/\s+/g, '').replace(/[x×]10\^?/i, 'e');
    if (!/^[+]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return NaN;
    return parseFloat(s);
  }
  function bucket(sc) { return sc >= 90 ? 4 : sc >= 70 ? 3 : sc >= 50 ? 2 : sc >= 25 ? 1 : 0; }
  var BUCKET_LABEL = ['0-24', '25-49', '50-69', '70-89', '90-100'];
  var SQUARES = ['⬛', '🟥', '🟧', '🟨', '🟩'];

  function shareText(r) {
    var b = bucket(r.score), n = Math.round(r.score / 20), bar = '';
    for (var i = 0; i < 5; i++) bar += i < n ? SQUARES[b] : '⬜';
    return 'DAILYGAME #' + day + ' ' + r.score + '/100\n' + bar + '\n' + (r.err < 0.05 ? 'Spot on' : 'Off by ×' + Math.pow(10, r.err).toFixed(r.err < 1 ? 2 : 1));
  }

  function renderStats() {
    $('statpanel').hidden = false;
    $('s-played').textContent = state.played; $('s-streak').textContent = state.streak; $('s-best').textContent = state.best;
    var max = Math.max.apply(null, state.dist.concat([1])), h = '';
    for (var i = 4; i >= 0; i--) h += '<div><span style="width:3.6em">' + BUCKET_LABEL[i] + '</span><i style="width:' + Math.round(state.dist[i] / max * 100) + '%"></i>' + state.dist[i] + '</div>';
    $('dist').innerHTML = h;
  }

  // Ruler: places the true value and the guess on a log axis spanning both, padded by half a decade.
  function renderRuler(guess, truth) {
    var lo = Math.log10(Math.min(guess, truth)) - 0.5, hi = Math.log10(Math.max(guess, truth)) + 0.5;
    function pos(v) { return ((Math.log10(v) - lo) / (hi - lo) * 100) + '%'; }
    var r = $('ruler');
    r.insertAdjacentHTML('beforeend', '<div class="pin true" style="left:0">Truth</div><div class="pin you" style="left:0">You</div>');
    var pins = r.querySelectorAll('.pin');
    requestAnimationFrame(function () { requestAnimationFrame(function () { pins[0].style.left = pos(truth); pins[1].style.left = pos(guess); }); });
  }

  function showEnd(r) {
    $('form').hidden = true; $('err').hidden = true;
    var e = $('end'); e.hidden = false;
    $('score').textContent = r.score + ' / 100';
    $('offby').textContent = r.err < 0.05 ? 'Spot on.' : 'You were ' + Math.pow(10, r.err).toFixed(r.err < 1 ? 2 : 1) + '× ' + (r.guess > q.answer ? 'too high' : 'too low') + ' (' + r.err.toFixed(2) + ' orders of magnitude).';
    $('truth').innerHTML = '<b>Answer: ' + fmt(q.answer) + ' ' + q.unit + '</b>';
    $('blurb').textContent = q.blurb;
    $('src').innerHTML = 'Source: <a href="' + q.source + '" rel="noopener">' + q.source.replace(/^https?:\/\//, '') + '</a>';
    renderRuler(r.guess, q.answer);
    renderStats();
  }

  $('cat').textContent = q.category + ' · #' + day;
  $('prompt').textContent = q.prompt;
  $('unit').textContent = 'Answer in ' + q.unit + '. Plain numbers or 3e6 both work.';

  var done = !isPreview && state.results[day];
  if (done) { showEnd(done); }

  $('form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var g = parseGuess($('guess').value);
    if (!(g > 0) || !isFinite(g) || g > 1e100) { $('err').textContent = 'Enter a positive number, like 2500 or 3e6.'; return; }
    $('err').textContent = '';
    var s = score(g, q.answer), r = { guess: g, err: s.err, score: s.score };
    if (!isPreview) {
      state.results[day] = r; state.played++;
      state.streak = (state.lastDay === day - 1) ? state.streak + 1 : 1;
      state.best = Math.max(state.best, state.streak); state.lastDay = day;
      state.dist[bucket(r.score)]++;
      save();
    }
    showEnd(r);
  });

  $('share').addEventListener('click', function () {
    var r = isPreview ? null : state.results[day];
    if (!r) { r = score(parseGuess($('guess').value), q.answer); }
    var t = shareText(r);
    function ok() { $('toast').textContent = 'Copied. Paste it anywhere.'; }
    function fail() { $('toast').textContent = t.replace(/\n/g, ' · '); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, fail); else fail();
  });
  if (typeof window !== 'undefined') window.__dg = { dayNumber: dayNumber, pickIndex: pickIndex, score: score, parseGuess: parseGuess, shareText: shareText };
})();
