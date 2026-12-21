/* 499K — falling snow over the storefront (winter season). Light version:
 * - starts only after the page has fully loaded (+1.5s), so it never delays the store
 * - every flake is pre-drawn once to a tiny sprite; each frame is just drawImage
 *   (no shadows/text rendering per frame), at most 30 frames a second, 1x pixel ratio
 * - fewer flakes (16 on phones, 28 on desktop), and it pauses while the tab is hidden
 *   or the page is being scrolled.
 * Off with ?nosnow in the URL, for reduced-motion users, and after SNOW_UNTIL. */
(function () {
  'use strict';
  if (window.__k499Snow) return;
  window.__k499Snow = true;

  var SNOW_UNTIL = '__SNOW_UNTIL__'; // YYYY-MM-DD, filled in by the server
  if (/[?&#]nosnow\b/.test(location.href)) return;
  if (SNOW_UNTIL.charAt(0) !== '_' && new Date().toISOString().slice(0, 10) > SNOW_UNTIL) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var FRAME_MS = 1000 / 30;
  var cv, ctx, W = 0, H = 0, flakes = [], sprites = [], last = 0, acc = 0, hidden = false, scrollUntil = 0;

  function sprite(kind, size, rgb) {
    var pad = 4, s = Math.ceil(size * 2 + pad * 2);
    var c = document.createElement('canvas');
    c.width = c.height = s;
    var x = c.getContext('2d');
    if (kind === 'dot') {
      x.beginPath(); x.arc(s / 2, s / 2, size, 0, 6.2832);
      x.fillStyle = 'rgb(' + rgb + ')'; x.fill();
    } else {
      x.font = size * 2 + 'px sans-serif';
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.shadowColor = 'rgba(255,255,255,.9)'; x.shadowBlur = 3;
      x.fillStyle = 'rgb(' + rgb + ')';
      x.fillText(kind, s / 2, s / 2);
    }
    return c;
  }

  function buildSprites() {
    var cols = ['168,190,214', '150,176,206', '190,206,224'];
    [1.6, 2.2, 3].forEach(function (r, i) { sprites.push(sprite('dot', r, cols[i % 3])); });
    ['\u2744', '\u273B', '\u2745'].forEach(function (g, i) {
      sprites.push(sprite(g, 8, cols[i % 3]));
      sprites.push(sprite(g, 12, cols[(i + 1) % 3]));
    });
  }

  function make(top) {
    var glyph = Math.random() < 0.3;
    var sp = glyph ? sprites[3 + ((Math.random() * 6) | 0)] : sprites[(Math.random() * 3) | 0];
    return {
      sp: sp, half: sp.width / 2,
      x: Math.random() * W,
      y: top ? -sp.width - Math.random() * 40 : Math.random() * H,
      vy: 18 + Math.random() * 30, vx: -6 + Math.random() * 12,
      sway: 8 + Math.random() * 18, phase: Math.random() * 6.28, freq: 0.4 + Math.random() * 0.7,
      a: 0.5 + Math.random() * 0.4,
    };
  }

  function size() {
    W = window.innerWidth; H = window.innerHeight;
    cv.width = W; cv.height = H;
    var n = W < 600 ? 16 : 28;
    while (flakes.length < n) flakes.push(make(false));
    flakes.length = n;
  }

  function frame(t) {
    if (hidden) return;
    requestAnimationFrame(frame);
    if (!last) { last = t; return; }
    var dt = t - last; last = t;
    if (t < scrollUntil) return;          // let scrolling have the whole frame
    acc += dt;
    if (acc < FRAME_MS) return;
    var s = Math.min(acc, 100) / 1000; acc = 0;
    ctx.clearRect(0, 0, W, H);
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.phase += f.freq * s;
      f.y += f.vy * s;
      f.x += (f.vx + Math.cos(f.phase) * f.sway) * s;
      if (f.y > H + 20 || f.x < -30 || f.x > W + 30) { flakes[i] = make(true); continue; }
      ctx.globalAlpha = f.a;
      ctx.drawImage(f.sp, (f.x - f.half) | 0, (f.y - f.half) | 0);
    }
    ctx.globalAlpha = 1;
  }

  function start() {
    cv = document.createElement('canvas');
    cv.id = 'k499-snow';
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147482000';
    document.body.appendChild(cv);
    ctx = cv.getContext('2d');
    buildSprites();
    size();
    var rt;
    window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(size, 200); });
    window.addEventListener('scroll', function () { scrollUntil = performance.now() + 150; }, { passive: true });
    document.addEventListener('visibilitychange', function () {
      hidden = document.hidden;
      if (!hidden) { last = 0; requestAnimationFrame(frame); }
    });
    requestAnimationFrame(frame);
  }

  function later() {
    var go = function () { setTimeout(start, 1500); };
    if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  }
  later();
})();
