/* 499K — falling snow over the storefront (winter season).
 * One fixed canvas over the page, clicks pass through it. A mix of soft dots and
 * ❄ / ✻ flakes, drifting slowly. The store is white, so flakes are icy blue-grey
 * with a faint white halo to stay visible on both white and photo areas.
 * Off with ?nosnow in the URL, for reduced-motion users, and after SNOW_UNTIL. */
(function () {
  'use strict';
  if (window.__k499Snow) return;
  window.__k499Snow = true;

  var SNOW_UNTIL = '__SNOW_UNTIL__'; // YYYY-MM-DD, filled in by the server
  if (/[?&#]nosnow\b/.test(location.href)) return;
  if (SNOW_UNTIL.charAt(0) !== '_' && new Date().toISOString().slice(0, 10) > SNOW_UNTIL) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var GLYPHS = ['\u2744', '\u273B', '\u2745'];
  var COLORS = ['168,190,214', '150,176,206', '190,206,224'];
  var cv, ctx, W = 0, H = 0, dpr = 1, flakes = [], last = 0, running = true;

  function count() { return W < 600 ? 34 : W < 1100 ? 55 : 75; }

  function make(top) {
    var glyph = Math.random() < 0.3;
    return {
      x: Math.random() * W,
      y: top ? -20 - Math.random() * 40 : Math.random() * H,
      r: glyph ? 8 + Math.random() * 9 : 1.3 + Math.random() * 2.4,
      vy: 18 + Math.random() * 32,              // px per second
      vx: -8 + Math.random() * 16,
      sway: 10 + Math.random() * 22, phase: Math.random() * 6.28, freq: 0.4 + Math.random() * 0.8,
      spin: (Math.random() - 0.5) * 0.8, rot: Math.random() * 6.28,
      a: 0.45 + Math.random() * 0.45,
      c: COLORS[(Math.random() * COLORS.length) | 0],
      g: glyph ? GLYPHS[(Math.random() * GLYPHS.length) | 0] : null,
    };
  }

  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = count();
    while (flakes.length < n) flakes.push(make(false));
    flakes.length = n;
  }

  function draw(t) {
    if (!running) return;
    var dt = last ? Math.min((t - last) / 1000, 0.05) : 0.016;
    last = t;
    ctx.clearRect(0, 0, W, H);
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.phase += f.freq * dt;
      f.y += f.vy * dt;
      f.x += (f.vx + Math.cos(f.phase) * f.sway) * dt;
      f.rot += f.spin * dt;
      if (f.y > H + 20 || f.x < -30 || f.x > W + 30) { flakes[i] = make(true); continue; }
      ctx.globalAlpha = f.a;
      if (f.g) {
        ctx.save();
        ctx.translate(f.x, f.y); ctx.rotate(f.rot);
        ctx.font = f.r * 2 + 'px sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(255,255,255,.9)'; ctx.shadowBlur = 3;
        ctx.fillStyle = 'rgb(' + f.c + ')';
        ctx.fillText(f.g, 0, 0);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, 6.2832);
        ctx.fillStyle = 'rgb(' + f.c + ')';
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(draw);
  }

  function start() {
    if (!document.body) { setTimeout(start, 200); return; }
    cv = document.createElement('canvas');
    cv.id = 'k499-snow';
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147482000';
    document.body.appendChild(cv);
    ctx = cv.getContext('2d');
    size();
    window.addEventListener('resize', size);
    document.addEventListener('visibilitychange', function () {
      running = !document.hidden;
      if (running) { last = 0; requestAnimationFrame(draw); }
    });
    requestAnimationFrame(draw);
  }
  start();
})();
