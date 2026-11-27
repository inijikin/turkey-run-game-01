// Turkey Run: Thanksgiving Escape — a 2D canvas runner, written from scratch.
// No libraries, no network requests, all art drawn with Canvas 2D shapes.
// Controls: Up/Down or W/S to move, Space to dash/jump, P/Esc pause, R restart.
// Goal: reach 1000 m (the forest gate) before the farmer catches you. 3 lives.
// ?shot=start|play|end&seed=N stages a deterministic scene for screenshots and
// sets window.__shotReady = true after painting it twice.

'use strict';

(function () {
  var W = 1280, H = 720;
  var GROUND_Y = 600;            // top of the farm ground
  var WIN_DISTANCE = 1000;       // metres to the forest gate
  var TURKEY_X = 230;
  var START_LIVES = 3;

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var statusEl = document.getElementById('status');

  var params = new URLSearchParams(window.location.search);
  var shotName = params.get('shot');
  var seedParam = parseInt(params.get('seed') || '', 10);
  var seed = Number.isInteger(seedParam) ? (seedParam >>> 0) : (Math.floor(Math.random() * 4294967296) >>> 0);

  // ---- Seeded PRNG (mulberry32). All shot-mode randomness goes through this. ----
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rng = mulberry32(seed);
  function rand(a, b) { return a + rng() * (b - a); }
  function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
  function pick(arr) { return arr[Math.floor(rng() * arr.length)]; }

  // ---- Tiny WebAudio blips (created lazily on first user gesture; silent if blocked). ----
  var audioCtx = null;
  function beep(freq, dur, type, vol) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || 'square'; o.frequency.value = freq;
      g.gain.setValueAtTime(vol || 0.05, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* sound is optional */ }
  }

  // ---- World state ----
  function freshState() {
    return {
      screen: 'title',        // title | play | paused | over
      outcome: null,          // 'escaped' | 'caught' | null
      score: 0,
      distance: 0,            // metres
      lives: START_LIVES,
      speed: 260,             // px/s world scroll
      turkeyY: 420,           // centre y of the turkey
      turkeyVy: 0,
      dashT: 0,               // dash timer (s)
      dashCd: 0,              // dash cooldown (s)
      invulnT: 0,             // post-hit invulnerability (s)
      farmerX: -70,           // farmer centre x (chases from the left edge)
      farmerBob: 0,
      obstacles: [],          // {kind:'oven'|'knife', x, y, w, h, passed}
      corns: [],              // {x, y, taken}
      spawnT: 0.9,
      cornT: 0.5,
      time: 0,
      shake: 0,
      gateShown: false,
      best: 0,
      flashMsg: '',
      flashT: 0,
    };
  }
  var S = freshState();
  try { S.best = parseInt(window.localStorage.getItem('turkey-run-best') || '0', 10) || 0; } catch (e) { S.best = 0; }

  function saveBest() {
    try { window.localStorage.setItem('turkey-run-best', String(S.best)); } catch (e) {}
  }
  function announce(msg) { statusEl.textContent = msg; }

  // ---- Input ----
  var keys = {};
  var queuedDash = false;
  var queuedConfirm = false;

  window.addEventListener('keydown', function (e) {
    if (e.repeat) return;
    keys[e.code] = true;
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown') e.preventDefault();
    if (e.code === 'Space') { queuedDash = true; queuedConfirm = true; }
    if (e.code === 'Enter') queuedConfirm = true;
    if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
    if (e.code === 'KeyR') restart();
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  canvas.addEventListener('pointerdown', function () {
    queuedConfirm = true;
    if (S.screen === 'play') queuedDash = true;
  });

  function togglePause() {
    if (S.screen === 'play') { S.screen = 'paused'; announce('Paused. Press P to resume.'); }
    else if (S.screen === 'paused') { S.screen = 'play'; announce('Playing.'); }
  }
  function restart() {
    var keepBest = S.best;
    S = freshState();
    S.best = keepBest;
    S.screen = 'play';
    announce('Playing. 3 lives. Reach 1000 metres to escape!');
    beep(440, 0.12, 'triangle', 0.06);
  }
  function startGame() { restart(); }

  function endGame(outcome) {
    S.screen = 'over';
    S.outcome = outcome;
    if (S.score > S.best) { S.best = S.score; saveBest(); }
    if (outcome === 'escaped') {
      announce('Escaped! You reached the forest gate. Score ' + S.score + '. Best ' + S.best + '.');
      beep(660, 0.2, 'triangle', 0.07); setTimeout(function () { beep(880, 0.3, 'triangle', 0.07); }, 180);
    } else {
      announce('Caught! The farmer got the turkey. Score ' + S.score + '. Best ' + S.best + '.');
      beep(160, 0.4, 'sawtooth', 0.06);
    }
  }

  // ---- Spawning (seeded in shot mode; live mode uses the same rng) ----
  function spawnObstacle() {
    var kind = rng() < 0.55 ? 'oven' : 'knife';
    if (kind === 'oven') {
      S.obstacles.push({ kind: 'oven', x: W + 80, y: GROUND_Y - 92, w: 84, h: 92, passed: false });
    } else {
      var y = randInt(190, 520);
      S.obstacles.push({ kind: 'knife', x: W + 80, y: y, w: 96, h: 26, passed: false, bob: rand(0, 6.28) });
    }
  }
  function spawnCorn() {
    var n = randInt(2, 4);
    var y = randInt(220, 540);
    for (var i = 0; i < n; i++) {
      S.corns.push({ x: W + 90 + i * 56, y: y + (i % 2 ? -18 : 14), taken: false });
    }
  }

  // ---- Update ----
  function step(dt) {
    S.time += dt;
    if (S.screen === 'title') { S.farmerBob += dt; return; }
    if (S.screen !== 'play') return;

    // Speed ramps with distance: 260 -> ~520 px/s by 1000 m.
    var targetSpeed = 260 + Math.min(260, S.distance * 0.26);
    if (S.dashT > 0) targetSpeed *= 1.7;
    S.speed += (targetSpeed - S.speed) * Math.min(1, dt * 2);
    S.distance += (S.speed * dt) / 9; // ~9 px per metre

    // Turkey vertical movement.
    var up = keys['ArrowUp'] || keys['KeyW'];
    var down = keys['ArrowDown'] || keys['KeyS'];
    var accel = 2600;
    if (up) S.turkeyVy -= accel * dt;
    if (down) S.turkeyVy += accel * dt;
    if (!up && !down) S.turkeyVy *= Math.max(0, 1 - dt * 6);
    S.turkeyVy = Math.max(-620, Math.min(620, S.turkeyVy));
    S.turkeyY += S.turkeyVy * dt;
    S.turkeyY = Math.max(150, Math.min(GROUND_Y - 18, S.turkeyY));

    // Dash: burst + farmer pushed back + brief invulnerability.
    S.dashCd = Math.max(0, S.dashCd - dt);
    if (queuedDash && S.dashCd <= 0) {
      S.dashT = 0.45; S.dashCd = 1.1; S.invulnT = Math.max(S.invulnT, 0.35);
      S.farmerX = Math.max(-90, S.farmerX - 95);
      S.flashMsg = 'DASH!'; S.flashT = 0.6;
      beep(520, 0.1, 'square', 0.05);
    }
    queuedDash = false;
    S.dashT = Math.max(0, S.dashT - dt);
    S.invulnT = Math.max(0, S.invulnT - dt);
    S.flashT = Math.max(0, S.flashT - dt);
    S.shake = Math.max(0, S.shake - dt * 2);

    // Farmer: creeps forward slowly; surges after a hit, falls back on dash/corn.
    var creep = 9 + S.distance * 0.012; // px/s, grows as the run goes on
    if (S.dashT > 0) creep = -160;
    S.farmerX += creep * dt;
    S.farmerBob += dt * (S.dashT > 0 ? 18 : 9);

    // Spawning.
    S.spawnT -= dt;
    if (S.spawnT <= 0) { spawnObstacle(); S.spawnT = rand(0.85, 1.5) * (520 / S.speed); }
    S.cornT -= dt;
    if (S.cornT <= 0) { spawnCorn(); S.cornT = rand(2.2, 3.8); }

    // Move + collide obstacles.
    for (var i = S.obstacles.length - 1; i >= 0; i--) {
      var o = S.obstacles[i];
      o.x -= S.speed * dt;
      if (o.kind === 'knife') o.bob += dt * 4;
      if (!o.passed && o.x + o.w < TURKEY_X - 30) { o.passed = true; S.score += 5; }
      if (o.x < -160) { S.obstacles.splice(i, 1); continue; }
      if (S.invulnT <= 0 && S.dashT <= 0) {
        var oy = o.kind === 'knife' ? o.y + Math.sin(o.bob) * 14 : o.y;
        if (rectsOverlap(TURKEY_X - 34, S.turkeyY - 30, 68, 60, o.x, oy, o.w, o.h)) {
          hitObstacle(o);
        }
      }
    }
    // Move + collect corn.
    for (var j = S.corns.length - 1; j >= 0; j--) {
      var c = S.corns[j];
      c.x -= S.speed * dt;
      if (c.x < -60) { S.corns.splice(j, 1); continue; }
      if (!c.taken && Math.abs(c.x - TURKEY_X) < 52 && Math.abs(c.y - S.turkeyY) < 48) {
        c.taken = true;
        S.score += 10;
        S.farmerX = Math.max(-90, S.farmerX - 22);
        S.flashMsg = '+10 CORN'; S.flashT = 0.5;
        beep(780, 0.08, 'triangle', 0.06);
        S.corns.splice(j, 1);
      }
    }

    // Caught?
    if (S.farmerX + 42 >= TURKEY_X - 34) { endGame('caught'); return; }
    // Escaped?
    if (S.distance >= WIN_DISTANCE) { endGame('escaped'); return; }
  }

  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function hitObstacle(o) {
    S.lives -= 1;
    S.invulnT = 1.4;
    S.farmerX += 70; // the stumble lets the farmer close in
    S.shake = 0.5;
    S.flashMsg = o.kind === 'oven' ? 'OUCH! HOT OVEN!' : 'OUCH! CARVING KNIFE!';
    S.flashT = 0.9;
    beep(140, 0.25, 'sawtooth', 0.07);
    announce('Hit! ' + S.lives + (S.lives === 1 ? ' life' : ' lives') + ' left.');
    if (S.lives <= 0) endGame('caught');
  }

  function handleConfirm() {
    if (!queuedConfirm) return;
    queuedConfirm = false;
    if (S.screen === 'title' || S.screen === 'over') startGame();
  }

  // ---- Drawing helpers ----
  function ellipse(x, y, rx, ry, color) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  }
  function circle(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  function rect(x, y, w, h, color) {
    ctx.fillStyle = color; ctx.fillRect(x, y, w, h);
  }
  function poly(points, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (var i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath(); ctx.fill();
  }

  // ---- Background: Thanksgiving sunset farm ----
  function drawBackground() {
    var g = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
    g.addColorStop(0, '#7a2d5e');
    g.addColorStop(0.45, '#c65a3c');
    g.addColorStop(0.8, '#f7a94b');
    g.addColorStop(1, '#f9c86b');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, GROUND_Y + 2);
    // Sun.
    circle(1010, 150, 62, '#ffe9a3');
    circle(1010, 150, 48, '#ffdf6b');
    // Clouds.
    ctx.fillStyle = 'rgba(255, 235, 200, 0.85)';
    [[180, 110, 1], [520, 80, 0.8], [830, 200, 0.7]].forEach(function (c) {
      ellipse(c[0], c[1], 70 * c[2], 20 * c[2], 'rgba(255,235,200,0.85)');
      ellipse(c[0] + 40, c[1] + 6, 50 * c[2], 16 * c[2], 'rgba(255,235,200,0.85)');
    });
    // Distant hills + trees.
    ctx.fillStyle = '#8a5a2e';
    ctx.beginPath(); ctx.moveTo(0, GROUND_Y);
    ctx.quadraticCurveTo(320, 480, 640, GROUND_Y);
    ctx.quadraticCurveTo(960, 500, 1280, GROUND_Y);
    ctx.closePath(); ctx.fill();
    drawTree(90, GROUND_Y - 8, 1.0);
    drawTree(1180, GROUND_Y - 6, 1.15);
    drawTree(640, GROUND_Y - 2, 0.85);
    // Barn silhouette far right.
    rect(1090, GROUND_Y - 96, 130, 96, '#7c2d24');
    poly([[1090, GROUND_Y - 96], [1155, GROUND_Y - 138], [1220, GROUND_Y - 96]], '#5e2019');
    rect(1138, GROUND_Y - 52, 34, 52, '#e8d9b0');
    // Ground.
    var gg = ctx.createLinearGradient(0, GROUND_Y, 0, H);
    gg.addColorStop(0, '#b5773a'); gg.addColorStop(1, '#7a4a1e');
    ctx.fillStyle = gg; ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
    // Dirt rows scrolling hint.
    ctx.strokeStyle = 'rgba(90,50,15,0.5)'; ctx.lineWidth = 3;
    for (var i = 0; i < 5; i++) {
      var y = GROUND_Y + 22 + i * 20;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    // Fence along the ground line.
    ctx.fillStyle = '#6e4423';
    for (var x = 20; x < W; x += 90) ctx.fillRect(x, GROUND_Y - 34, 8, 34);
    ctx.fillRect(0, GROUND_Y - 30, W, 6);
    ctx.fillRect(0, GROUND_Y - 16, W, 6);
    // Pumpkins on the ground.
    drawPumpkin(560, GROUND_Y + 66, 26);
    drawPumpkin(880, GROUND_Y + 78, 20);
    drawPumpkin(150, GROUND_Y + 82, 18);
    // Forest gate (visible near the finish).
    if (S.distance > WIN_DISTANCE - 160 || S.screen === 'over' && S.outcome === 'escaped') {
      drawGate(W - 180);
    }
  }
  function drawTree(x, y, s) {
    ctx.fillStyle = '#5d3a1a'; ctx.fillRect(x - 6 * s, y - 46 * s, 12 * s, 46 * s);
    circle(x, y - 66 * s, 34 * s, '#4a6b2f');
    circle(x - 22 * s, y - 48 * s, 22 * s, '#557a35');
    circle(x + 22 * s, y - 48 * s, 22 * s, '#3f5f28');
  }
  function drawPumpkin(x, y, r) {
    ellipse(x, y, r, r * 0.8, '#e8722a');
    ellipse(x - r * 0.4, y, r * 0.55, r * 0.8, '#ef8a3c');
    ellipse(x + r * 0.4, y, r * 0.55, r * 0.8, '#ef8a3c');
    ctx.fillStyle = '#3f7a2a'; ctx.fillRect(x - 3, y - r * 0.95, 6, 10);
  }
  function drawGate(x) {
    ctx.fillStyle = '#3d5a26';
    ctx.fillRect(x, GROUND_Y - 210, 16, 210);
    ctx.fillRect(x + 130, GROUND_Y - 210, 16, 210);
    ctx.fillStyle = '#2e4a1c';
    poly([[x - 14, GROUND_Y - 210], [x + 73, GROUND_Y - 258], [x + 160, GROUND_Y - 210]], '#2e4a1c');
    ctx.fillStyle = '#f9e8b0';
    ctx.font = 'bold 22px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('FOREST', x + 73, GROUND_Y - 222);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('FREEDOM', x + 73, GROUND_Y - 200);
  }

  // ---- Characters & objects (all canvas-drawn, no emoji as main art) ----
  function drawTurkey(x, y, scale, running) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    var bob = running ? Math.sin(S.time * 14) * 3 : Math.sin(S.time * 3) * 1.5;
    ctx.translate(0, bob);
    if (S.invulnT > 0 && S.screen === 'play' && Math.floor(S.time * 12) % 2 === 0) ctx.globalAlpha = 0.35;
    // Tail feathers (fan).
    var featherColors = ['#c65a1e', '#e07b2a', '#8a4a1a', '#d94f2a', '#b85c1e'];
    for (var i = 0; i < 5; i++) {
      var a = (-0.9 + i * 0.45);
      ctx.save();
      ctx.translate(-26, -6); ctx.rotate(a);
      ellipse(0, -26, 9, 26, featherColors[i]);
      ctx.restore();
    }
    // Body.
    ellipse(0, 0, 34, 28, '#7a4a22');
    ellipse(0, 4, 28, 22, '#8d5a2b');
    // Wing.
    ctx.save(); ctx.translate(-4, 2); ctx.rotate(running ? Math.sin(S.time * 14) * 0.5 : 0.15);
    ellipse(0, 0, 18, 10, '#5e3a1a'); ctx.restore();
    // Legs (running).
    ctx.strokeStyle = '#e8a13c'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    var lp = running ? Math.sin(S.time * 14) * 10 : 0;
    ctx.beginPath(); ctx.moveTo(-8, 24); ctx.lineTo(-8 + lp, 40); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(8, 24); ctx.lineTo(8 - lp, 40); ctx.stroke();
    // Neck + head.
    ctx.fillStyle = '#7a4a22'; ctx.fillRect(20, -38, 12, 26);
    circle(28, -42, 14, '#8d5a2b');
    // Wattle + beak.
    ellipse(34, -32, 5, 9, '#d43d2a');
    poly([[40, -46], [56, -41], [40, -37]], '#f2a541');
    // Eye.
    circle(32, -46, 3.4, '#1a1a1a');
    circle(33, -47, 1.2, '#ffffff');
    ctx.restore();
  }

  function drawFarmer(x, y, scale) {
    ctx.save();
    ctx.translate(x, y + Math.sin(S.farmerBob) * 3);
    ctx.scale(scale, scale);
    var run = Math.sin(S.farmerBob) * 8;
    // Legs.
    ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-6, 30); ctx.lineTo(-6 + run, 62); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(8, 30); ctx.lineTo(8 - run, 62); ctx.stroke();
    // Overalls.
    rect(-20, -12, 42, 46, '#3a6ea5');
    rect(-20, -12, 42, 12, '#2c5683');
    // Shirt.
    rect(-22, -34, 46, 24, '#c0392b');
    // Arms reaching forward.
    ctx.strokeStyle = '#e8b88a'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(18, -28); ctx.lineTo(44, -14 + run * 0.4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(18, -20); ctx.lineTo(42, 2 - run * 0.4); ctx.stroke();
    // Head.
    circle(4, -48, 16, '#e8b88a');
    // Straw hat.
    ellipse(4, -58, 26, 8, '#e8c96a');
    ellipse(4, -62, 14, 8, '#d9b64a');
    // Moustache + eyes (angry).
    ctx.fillStyle = '#5e3a1a'; ctx.fillRect(-6, -42, 20, 5);
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(-4, -52, 5, 4); ctx.fillRect(10, -52, 5, 4);
    // Pitchfork in hand (carried low).
    ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(46, -10); ctx.lineTo(58, -64); ctx.stroke();
    ctx.strokeStyle = '#c9c9c9'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(58, -64); ctx.lineTo(52, -78); ctx.moveTo(58, -64); ctx.lineTo(58, -80); ctx.moveTo(58, -64); ctx.lineTo(64, -78); ctx.stroke();
    ctx.restore();
  }

  function drawOven(o) {
    ctx.save();
    ctx.translate(o.x, o.y);
    // Body.
    rect(0, 0, o.w, o.h, '#4a4a52');
    rect(4, 4, o.w - 8, o.h - 8, '#6a6a72');
    // Door + window with fire inside.
    rect(12, 18, o.w - 24, 40, '#22222a');
    var flick = Math.sin(S.time * 9 + o.x * 0.05) * 4;
    poly([[20, 54], [28 + flick, 26], [36, 54]], '#ff8c1a');
    poly([[34, 54], [42 - flick, 32], [50, 54]], '#ffd23c');
    poly([[48, 54], [56 + flick, 38], [64, 54]], '#ff5a1a');
    // Handle + knobs.
    rect(10, 8, o.w - 20, 6, '#c9c9c9');
    circle(20, 70, 5, '#d43d2a'); circle(42, 70, 5, '#f2a541'); circle(64, 70, 5, '#d43d2a');
    // Chimney smoke.
    ctx.fillStyle = 'rgba(220,220,220,0.6)';
    var sy = -14 - ((S.time * 30 + o.x) % 40);
    circle(60, sy, 8, 'rgba(220,220,220,0.55)');
    circle(66, sy - 14, 6, 'rgba(220,220,220,0.4)');
    ctx.restore();
  }

  function drawKnife(o) {
    var y = o.y + Math.sin(o.bob || 0) * 14;
    ctx.save();
    ctx.translate(o.x, y);
    ctx.rotate(-0.12);
    // Blade.
    ctx.fillStyle = '#d7dde3';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(64, -6); ctx.lineTo(72, 2); ctx.lineTo(64, 10); ctx.lineTo(0, 14); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#aeb6bf';
    ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(60, -2); ctx.lineTo(60, 6); ctx.lineTo(0, 10); ctx.closePath(); ctx.fill();
    // Handle.
    rect(-30, -2, 32, 18, '#5e2019');
    circle(-24, 7, 3, '#e8d9b0'); circle(-12, 7, 3, '#e8d9b0');
    // Motion streaks.
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-52, 2); ctx.lineTo(-38, 2); ctx.moveTo(-58, 10); ctx.lineTo(-44, 10); ctx.stroke();
    ctx.restore();
  }

  function drawCorn(c) {
    ctx.save();
    ctx.translate(c.x, c.y + Math.sin(S.time * 4 + c.x * 0.02) * 4);
    // Husk.
    poly([[-14, 18], [-22, 30], [-6, 26]], '#3f7a2a');
    poly([[14, 18], [22, 30], [6, 26]], '#3f7a2a');
    // Cob.
    ctx.fillStyle = '#f2c531';
    ctx.beginPath(); ctx.ellipse(0, 0, 13, 22, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#d9a91e';
    for (var r = -2; r <= 2; r++) for (var col = -1; col <= 1; col++) {
      circle(col * 7, r * 8, 2.4, '#e8b62a');
    }
    ctx.restore();
  }

  // ---- HUD & screens ----
  function drawHUD() {
    // Top bar.
    ctx.fillStyle = 'rgba(30, 12, 4, 0.55)';
    ctx.fillRect(0, 0, W, 56);
    ctx.fillStyle = '#ffe9a3';
    ctx.font = 'bold 26px sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('SCORE ' + S.score, 20, 37);
    ctx.fillText('DIST ' + Math.floor(S.distance) + ' m / 1000 m', 260, 37);
    // Lives as drawn hearts.
    for (var i = 0; i < START_LIVES; i++) {
      drawHeart(640 + i * 42, 28, i < S.lives ? '#e63946' : 'rgba(255,255,255,0.25)');
    }
    ctx.textAlign = 'right';
    ctx.fillText('BEST ' + S.best, W - 20, 37);
    // Progress bar to the forest gate.
    ctx.fillStyle = 'rgba(30,12,4,0.55)';
    ctx.fillRect(20, 66, 300, 12);
    ctx.fillStyle = '#7bc96f';
    ctx.fillRect(20, 66, 300 * Math.min(1, S.distance / WIN_DISTANCE), 12);
    ctx.strokeStyle = '#ffe9a3'; ctx.lineWidth = 2;
    ctx.strokeRect(20, 66, 300, 12);
    ctx.fillStyle = '#ffe9a3'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('TO FOREST GATE', 330, 78);
    // Dash cooldown indicator.
    if (S.dashCd > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('DASH recharging…', 20, 108);
    } else {
      ctx.fillStyle = '#8ef08a';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('SPACE = DASH ready', 20, 108);
    }
    // Farmer proximity warning.
    var gap = TURKEY_X - 34 - (S.farmerX + 42);
    if (gap < 130 && S.screen === 'play') {
      ctx.fillStyle = gap < 60 ? '#ff4d4d' : '#ffb84d';
      ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(gap < 60 ? 'RUN! HE IS RIGHT BEHIND YOU!' : 'THE FARMER IS CLOSING IN!', W / 2, 120);
    }
    if (S.flashT > 0) {
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center';
      ctx.globalAlpha = Math.min(1, S.flashT * 2);
      ctx.fillText(S.flashMsg, W / 2, 190);
      ctx.globalAlpha = 1;
    }
  }
  function drawHeart(x, y, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y + 10);
    ctx.bezierCurveTo(x - 16, y - 4, x - 8, y - 14, x, y - 6);
    ctx.bezierCurveTo(x + 8, y - 14, x + 16, y - 4, x, y + 10);
    ctx.fill();
  }

  function panel(x, y, w, h) {
    ctx.fillStyle = 'rgba(28, 12, 4, 0.82)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#f2a541'; ctx.lineWidth = 4;
    ctx.strokeRect(x, y, w, h);
  }
  function centerText(text, y, size, color, bold) {
    ctx.fillStyle = color;
    ctx.font = (bold === false ? '' : 'bold ') + size + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(text, W / 2, y);
  }

  function drawTitle() {
    drawBackground();
    // Big turkey on the ground + farmer lurking at the left.
    drawTurkey(430, 500, 1.2, false);
    drawFarmer(120, GROUND_Y - 66, 1.1);
    panel(300, 92, 680, 300);
    centerText('TURKEY RUN', 168, 64, '#f2a541');
    centerText('Thanksgiving Escape', 210, 30, '#ffe9a3');
    centerText('The farmer is coming for dinner. Run 1000 m', 262, 22, '#ffffff', false);
    centerText('to the forest gate — and do not get caught!', 292, 22, '#ffffff', false);
    centerText('UP / DOWN or W / S — move      SPACE — dash', 336, 20, '#ffd23c', false);
    centerText('Dodge ovens & carving knives. Grab corn!', 364, 20, '#ffd23c', false);
    ctx.fillStyle = Math.floor(S.time * 2) % 2 === 0 ? '#ffffff' : '#f2a541';
    ctx.font = 'bold 28px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('PRESS SPACE OR CLICK TO START', W / 2, 430);
    centerText('P / Esc — pause      R — restart', 500, 18, '#e8d9b0', false);
  }

  function drawPaused() {
    drawWorld();
    ctx.fillStyle = 'rgba(20, 8, 2, 0.6)'; ctx.fillRect(0, 0, W, H);
    panel(390, 260, 500, 180);
    centerText('PAUSED', 330, 48, '#f2a541');
    centerText('Press P / Esc or Space to resume', 385, 22, '#ffffff', false);
  }

  function drawOver() {
    drawWorld();
    ctx.fillStyle = 'rgba(20, 8, 2, 0.65)'; ctx.fillRect(0, 0, W, H);
    panel(330, 150, 620, 380);
    if (S.outcome === 'escaped') {
      centerText('ESCAPED!', 230, 64, '#7bc96f');
      centerText('You reached the forest gate!', 285, 26, '#ffffff', false);
      drawTurkey(W / 2, 380, 1.4, false);
      centerText('The turkey lives to see another Thanksgiving.', 452, 20, '#ffe9a3', false);
    } else {
      centerText('CAUGHT!', 230, 64, '#e63946');
      centerText('The farmer got the turkey…', 285, 26, '#ffffff', false);
      drawFarmer(W / 2 - 60, 400, 1.3);
      drawTurkey(W / 2 + 90, 420, 1.0, false);
      centerText('Dinner is served. Better luck next run!', 452, 20, '#ffe9a3', false);
    }
    centerText('SCORE  ' + S.score + '      DISTANCE  ' + Math.floor(S.distance) + ' m', 495, 24, '#ffffff');
    centerText('BEST  ' + S.best, 522, 20, '#ffd23c', false);
    ctx.fillStyle = Math.floor(S.time * 2) % 2 === 0 ? '#ffffff' : '#f2a541';
    ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('PRESS R / SPACE OR CLICK TO RUN AGAIN', W / 2, 568);
  }

  function drawWorld() {
    drawBackground();
    S.corns.forEach(drawCorn);
    S.obstacles.forEach(function (o) { if (o.kind === 'oven') drawOven(o); else drawKnife(o); });
    // Farmer behind the turkey, chasing from the left.
    drawFarmer(S.farmerX, GROUND_Y - 66, 1.05);
    drawTurkey(TURKEY_X, S.turkeyY, 1.0, S.screen === 'play');
    drawHUD();
  }

  function draw() {
    ctx.save();
    if (S.shake > 0) ctx.translate(rand(-4, 4) * S.shake * 2, rand(-3, 3) * S.shake * 2);
    if (S.screen === 'title') drawTitle();
    else if (S.screen === 'paused') drawPaused();
    else if (S.screen === 'over') drawOver();
    else drawWorld();
    ctx.restore();
  }

  // ---- Deterministic shot staging ----
  function stageShot(name) {
    // Re-seed so every shot with the same seed looks the same.
    rng = mulberry32(seed);
    S = freshState();
    if (name === 'start') {
      S.screen = 'title';
      S.time = 1.2;
    } else if (name === 'play') {
      S.screen = 'play';
      S.score = 120;
      S.distance = 342;
      S.lives = 3;
      S.time = 2.5;
      S.farmerX = 60;
      S.turkeyY = 380;
      S.obstacles = [
        { kind: 'oven', x: 700, y: GROUND_Y - 92, w: 84, h: 92, passed: false },
        { kind: 'knife', x: 980, y: 300, w: 96, h: 26, passed: false, bob: 1.2 },
        { kind: 'knife', x: 1150, y: 470, w: 96, h: 26, passed: false, bob: 2.6 },
      ];
      S.corns = [{ x: 520, y: 330, taken: false }, { x: 576, y: 344, taken: false }, { x: 830, y: 500, taken: false }];
    } else if (name === 'end') {
      S.screen = 'over';
      S.outcome = 'escaped';
      S.score = 480;
      S.distance = 1000;
      S.lives = 2;
      S.time = 1.0;
      S.farmerX = 40;
      S.turkeyY = 420;
    } else if (name === 'chase') {
      S.screen = 'play';
      S.score = 260;
      S.distance = 610;
      S.lives = 1;
      S.time = 3.1;
      S.farmerX = 130; // farmer right behind the turkey
      S.turkeyY = 430;
      S.obstacles = [{ kind: 'oven', x: 900, y: GROUND_Y - 92, w: 84, h: 92, passed: false }];
      S.corns = [{ x: 620, y: 300, taken: false }];
    } else {
      S.screen = 'title';
    }
  }

  // Debug / playtest hook: read-only snapshot of the live state.
  window.__turkeyGame = {
    get state() { return { screen: S.screen, outcome: S.outcome, score: S.score, distance: Math.floor(S.distance), lives: S.lives, farmerX: Math.round(S.farmerX), turkeyY: Math.round(S.turkeyY), obstacles: S.obstacles.length, corns: S.corns.length }; },
    start: startGame, restart: restart,
    setState: function (patch) { Object.assign(S, patch); },
  };

  if (shotName) {
    stageShot(shotName);
    var painted = 0;
    (function paint() {
      draw();
      painted += 1;
      if (painted < 2) requestAnimationFrame(paint);
      else window.__shotReady = true;
    })();
    return;
  }

  // ---- Main loop: fixed 1/60 s steps. ----
  var last = performance.now();
  var acc = 0;
  var STEP = 1 / 60;
  function frame(now) {
    requestAnimationFrame(frame);
    acc += Math.min((now - last) / 1000, 0.25);
    last = now;
    handleConfirm();
    if (S.screen === 'title' || S.screen === 'play') {
      while (acc >= STEP && (S.screen === 'title' || S.screen === 'play')) {
        step(STEP);
        acc -= STEP;
      }
    } else {
      acc = 0;
    }
    draw();
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && S.screen === 'play') { S.screen = 'paused'; announce('Paused.'); }
  });
  announce('Turkey Run: Thanksgiving Escape. Press Space or click to start.');
  requestAnimationFrame(frame);
})();
