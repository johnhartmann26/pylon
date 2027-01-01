// The field: one long strip of turf drawn on a low-resolution canvas and scaled up.
// Every play starts where the last one landed, so the whole game is a single drive.
// The farther downfield, the darker it gets and the emptier the stands.
(function (root) {
  const TIERS = root.DeepBall.TIERS;
  const PPY = 3; // canvas pixels per yard
  const TIER_COLORS = [null, "#dfe5dc", "#f4ec8a", "#ff8f45", "#58e283", "#ffb81c"];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  const canvas = document.getElementById("field");
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0, S = 3;

  // ---------------------------------------------------------------- pixels

  const DIGITS = {
    0: "111101101101111", 1: "010110010010111", 2: "111001111100111", 3: "111001111001111", 4: "101101111001001",
    5: "111100111001111", 6: "111100111101111", 7: "111001010010010", 8: "111101111101111", 9: "111101111001111",
    "+": "000010111010000",
  };
  function text(str, x, y, k, color) {
    ctx.fillStyle = color;
    for (const ch of String(str)) {
      const g = DIGITS[ch];
      for (let i = 0; i < 15; i++) if (g[i] === "1") ctx.fillRect(x + (i % 3) * k, y + Math.floor(i / 3) * k, k, k);
      x += 4 * k;
    }
  }
  const textWidth = (str, k) => String(str).length * 4 * k - k;

  const HEAD = ["....HHHH....", "...HHWWHH...", "...HHWWHH...", "...HHWWHH...", "....HHHH...."];
  const BODY = ["..JJJJJJJJ..", ".SJJJJJJJJS.", ".SJJWWWWJJS.", ".SJJWWWWJJS.", "..SJJJJJJS..", "....JJJJ...."];
  const BODY_UP = [".SJJJJJJJJS.", "..JJJJJJJJ..", "...JWWWWJ...", "...JWWWWJ...", "...JJJJJJ...", "....JJJJ...."];
  const HEAD_UP = [".S..HHHH..S.", ".S.HHWWHH.S.", ".S.HHWWHH.S.", ".S.HHWWHH.S.", ".S..HHHH..S."];
  const LEGS = ["....PPPP....", "...PP..PP...", "...PP..PP...", "...SS..SS...", "...BB..BB..."];
  const LEGS_L = ["....PPPP....", "...PP..PP...", "...PP..BB...", "...SS.......", "...BB......."];
  const LEGS_R = ["....PPPP....", "...PP..PP...", "...BB..PP...", ".......SS...", ".......BB..."];
  const POSES = {
    stand: [...HEAD, ...BODY, ...LEGS],
    runL: [...HEAD, ...BODY, ...LEGS_L],
    runR: [...HEAD, ...BODY, ...LEGS_R],
    up: [...HEAD_UP, ...BODY_UP, ...LEGS],
  };
  const KIT = { H: "#ffb81c", W: "#fff7e2", J: "#c8321f", S: "#b9794d", P: "#fff7e2", B: "#1b1512" };
  // Feet at (x, y). `down` lays him flat.
  function player(pose, x, y, down) {
    const rows = POSES[pose];
    ctx.fillStyle = "rgba(0,0,0,.28)";
    if (down) ctx.fillRect(x - 8, y - 2, 17, 4);
    else ctx.fillRect(x - 5, y - 1, 10, 3);
    for (let r = 0; r < rows.length; r++) for (let c = 0; c < 12; c++) {
      const color = KIT[rows[r][c]];
      if (!color) continue;
      ctx.fillStyle = color;
      if (down) ctx.fillRect(x - 8 + r, y - 11 + c, 1, 1);
      else ctx.fillRect(x - 6 + c, y - 16 + r, 1, 1);
    }
  }
  function oval(cx, cy, rx, ry, color) {
    ctx.fillStyle = color;
    for (let dy = -ry; dy <= ry; dy++) {
      const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / (ry + 0.5)) ** 2)));
      ctx.fillRect(cx - half, cy + dy, half * 2 + 1, 1);
    }
  }
  function football(x, y, lift) {
    const rx = Math.round(2 + lift * 3), ry = Math.round(3 + lift * 5);
    oval(x, y, rx + 1, ry + 1, "#2b1408");
    oval(x, y, rx, ry, "#9a5426");
    ctx.fillStyle = "#fff7e2";
    ctx.fillRect(x, y - Math.ceil(ry / 2), 1, ry);
    if (lift > 0.35) for (let k = -1; k <= 1; k++) ctx.fillRect(x - 1, y + k * 2, 3, 1);
  }

  // ---------------------------------------------------------------- light

  // [yards, turf, mown turf, paint, how full the stands are, how lit they are]
  const LIGHT = [
    [0, [62, 142, 60], [72, 156, 66], [247, 250, 236], 0.95, 1],
    [150, [116, 138, 48], [128, 150, 54], [255, 244, 214], 0.8, 0.95],
    [280, [70, 84, 86], [79, 95, 95], [244, 226, 220], 0.5, 0.7],
    [400, [22, 52, 58], [27, 61, 67], [198, 216, 226], 0.2, 0.5],
    [560, [9, 18, 32], [12, 24, 41], [150, 172, 204], 0, 0.35],
  ];
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  const lightCache = new Map();
  function light(yard) {
    const key = Math.round(yard / 5);
    if (lightCache.has(key)) return lightCache.get(key);
    const y = Math.min(560, Math.max(0, yard));
    let i = 0;
    while (i < LIGHT.length - 2 && y > LIGHT[i + 1][0]) i++;
    const a = LIGHT[i], b = LIGHT[i + 1], t = (y - a[0]) / (b[0] - a[0]);
    const out = {
      turf: rgb(mix(a[1], b[1], t)), mown: rgb(mix(a[2], b[2], t)), paint: rgb(mix(a[3], b[3], t)),
      stand: rgb(mix(mix(a[1], b[1], t), [12, 14, 20], 0.72)), crowd: a[4] + (b[4] - a[4]) * t, lit: a[5] + (b[5] - a[5]) * t,
    };
    lightCache.set(key, out);
    return out;
  }
  const hash = (x, y) => {
    let h = Math.imul(x + 101, 374761393) ^ Math.imul(y + 977, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const SHIRTS = [[230, 74, 50], [255, 184, 28], [240, 236, 224], [74, 140, 220], [60, 60, 74], [240, 236, 224]];

  // ---------------------------------------------------------------- scene

  const scene = {
    cam: 0, // yard that sits on the anchor
    anchor: 0.6, // screen height of the anchor, as a share of the window
    base: 0, // line of scrimmage
    numbers: true, // paint the running yardage
    lines: false, // show this play's tier lines
    passed: 0, // highest tier line the ball has crossed this play
    marks: [], // past plays: { yard, tier }
    passer: { pose: "stand", down: false, x: 0 },
    receiver: null, // { yard, x, pose }
    ball: null, // { yard, x, lift }
    bits: [], // confetti
    flash: 0,
    cheer: 0,
  };
  const sy = (yard) => Math.round(scene.anchor * H - (yard - scene.cam) * PPY);

  function draw(now) {
    const fw = Math.min(150, W - 22);
    const x0 = Math.floor((W - fw) / 2), x1 = x0 + fw, mid = Math.floor(W / 2);
    const top = scene.cam + (scene.anchor * H) / PPY, bottom = scene.cam - ((1 - scene.anchor) * H) / PPY;

    for (let b = Math.floor(bottom / 5) * 5; b <= top; b += 5) {
      const l = light(b);
      const yTop = sy(b + 5), h = 5 * PPY;
      ctx.fillStyle = l.stand;
      ctx.fillRect(0, yTop, W, h);
      ctx.fillStyle = b < 0 ? "#8e2a1c" : Math.floor(b / 10) % 2 ? l.mown : l.turf;
      ctx.fillRect(x0, yTop, fw, h);
    }
    // Stands: a head per seat while there is a crowd, then stars.
    for (let r = Math.floor((bottom * PPY) / 5); r <= (top * PPY) / 5; r++) {
      const l = light((r * 5) / PPY);
      const y = sy((r * 5) / PPY);
      for (let c = 1; ; c++) {
        const off = 4 + (c - 1) * 5 + (r % 2 ? 2 : 0);
        if (x0 - off - 3 < -3) break;
        for (const side of [0, 1]) {
          const x = side ? x1 + off : x0 - off - 3;
          const seat = hash(c * 2 + side, r);
          if (seat < l.crowd) {
            const shirt = SHIRTS[Math.floor(hash(r, c * 2 + side) * SHIRTS.length)];
            const hop = scene.cheer > 0 && !reduced.matches && Math.floor(now / 110 + seat * 9) % 2 ? 1 : 0;
            ctx.fillStyle = rgb(shirt.map((v) => Math.round(v * l.lit * 0.85)));
            ctx.fillRect(x, y - 2 - hop, 3, 2);
            ctx.fillStyle = rgb([186, 134, 98].map((v) => Math.round(v * l.lit)));
            ctx.fillRect(x + 1, y - 4 - hop, 1, 2);
          } else if (l.crowd < 0.2 && seat > 0.93) {
            ctx.fillStyle = "rgba(220,232,255,.7)";
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }
    }
    // Paint: sidelines, a line every 10 yards, hashes every yard, running yardage.
    for (let y = Math.max(0, Math.floor(bottom)); y <= top; y++) {
      const l = light(y), py = sy(y);
      ctx.fillStyle = l.paint;
      ctx.fillRect(x0, py - PPY + 1, 2, PPY);
      ctx.fillRect(x1 - 2, py - PPY + 1, 2, PPY);
      if (y % 10 === 0) {
        const hundred = y % 100 === 0;
        ctx.fillRect(x0, py - (hundred ? 1 : 0), fw, hundred ? 3 : 1);
        if (y > 0 && scene.numbers) {
          const k = hundred ? 3 : 2;
          const w = textWidth(y, k);
          text(y, x0 + 7, py - 5 * k - 3, k, l.paint);
          if (!scene.lines || y < scene.base) text(y, x1 - 7 - w, py - 5 * k - 3, k, l.paint);
        }
      } else {
        ctx.globalAlpha = 0.6;
        ctx.fillRect(mid - 20, py, 3, 1);
        ctx.fillRect(mid + 18, py, 3, 1);
        ctx.globalAlpha = 1;
      }
    }
    // Pylons where earlier plays ended.
    for (const m of scene.marks) {
      const py = sy(m.yard);
      ctx.fillStyle = "rgba(0,0,0,.35)";
      ctx.fillRect(x0 - 2, py, 5, 2);
      ctx.fillRect(x1 - 3, py, 5, 2);
      ctx.fillStyle = TIER_COLORS[m.tier] || "#66706a";
      ctx.fillRect(x0 - 2, py - 7, 4, 7);
      ctx.fillRect(x1 - 2, py - 7, 4, 7);
    }
    // This play's tier lines.
    if (scene.lines) {
      for (let t = 1; t <= 5; t++) {
        const py = sy(scene.base + TIERS[t].yards);
        if (py < -20 || py > H + 20) continue;
        const lit = scene.passed >= t;
        ctx.fillStyle = "rgba(0,0,0,.45)";
        ctx.fillRect(x0 + 2, py + 1, fw - 4, 1);
        ctx.fillStyle = TIER_COLORS[t];
        if (lit) ctx.fillRect(x0 + 2, py - 1, fw - 4, 2);
        else for (let x = x0 + 2; x < x1 - 4; x += 6) ctx.fillRect(x, py - 1, 4, 2);
        const label = `+${TIERS[t].yards}`, w = textWidth(label, 2);
        ctx.fillStyle = "rgba(6,10,8,.82)";
        ctx.fillRect(x1 - w - 9, py - 15, w + 6, 14);
        text(label, x1 - w - 6, py - 13, 2, TIER_COLORS[t]);
      }
    }

    const p = scene.passer;
    const bob = p.pose === "stand" && !p.down && !reduced.matches && Math.floor(now / 500) % 2 ? 1 : 0;
    const px = mid + Math.round(p.x);
    player(p.pose, px, sy(scene.base) - bob, p.down);
    if (!scene.ball && !p.down) football(px + 7, sy(scene.base) - 8 - bob, 0);
    if (p.down) football(px + 14, sy(scene.base) - 1, 0);
    if (scene.receiver) player(scene.receiver.pose, Math.round(mid + scene.receiver.x), sy(scene.receiver.yard), false);
    if (scene.ball) {
      const b = scene.ball, bx = Math.round(mid + b.x), by = sy(b.yard);
      if (b.lift > 0.02) oval(bx + Math.round(b.lift * 10), by, 2, 1, "rgba(0,0,0,.35)");
      football(bx, by - 8 - Math.round(b.lift * 20), b.lift);
    }
    for (const c of scene.bits) {
      ctx.fillStyle = c.color;
      ctx.fillRect(Math.round(c.x), Math.round(c.y), 2, c.spin % 2 < 1 ? 2 : 1);
    }
    if (scene.flash > 0) {
      ctx.fillStyle = `rgba(255,214,110,${scene.flash * 0.55})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // ---------------------------------------------------------------- motion

  let moves = []; // { from, ms, step(t 0-1), done }
  function move(ms, step, done) {
    if (reduced.matches) ms = 0;
    const m = { from: performance.now(), ms, step, done };
    moves.push(m);
    return m;
  }
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
  let last = 0;
  function frame(now) {
    const busy = moves.length || scene.bits.length || scene.flash > 0 || scene.cheer > 0;
    if (busy || now - last > 240) {
      const dt = Math.min(50, now - last);
      last = now;
      for (const m of moves.slice()) {
        const t = m.ms ? Math.min(1, Math.max(0, (now - m.from) / m.ms)) : 1;
        m.step(t);
        if (t >= 1 && moves.includes(m)) {
          moves = moves.filter((x) => x !== m);
          if (m.done) m.done();
        }
      }
      for (const c of scene.bits) {
        c.x += (c.vx * dt) / 1000;
        c.y += (c.vy * dt) / 1000;
        c.vy += dt * 0.12;
        c.spin += dt / 90;
      }
      scene.bits = scene.bits.filter((c) => c.y < H + 4);
      scene.flash = Math.max(0, scene.flash - dt / 420);
      scene.cheer = Math.max(0, scene.cheer - dt);
      draw(now);
    }
    requestAnimationFrame(frame);
  }
  const finishMoves = () => {
    for (let guard = 0; moves.length && guard < 20; guard++) {
      const now = moves;
      moves = [];
      for (const m of now) {
        m.step(1);
        if (m.done) m.done();
      }
    }
  };

  function resize() {
    S = innerWidth >= 900 ? 4 : 3;
    // Full window height, not the part above the keyboard: opening it must not rescale the field.
    W = Math.ceil(innerWidth / S);
    H = Math.ceil(Math.max(innerHeight, document.documentElement.clientHeight) / S);
    canvas.width = W;
    canvas.height = H;
    canvas.style.width = `${W * S}px`;
    canvas.style.height = `${H * S}px`;
    ctx.imageSmoothingEnabled = false;
    draw(performance.now());
  }

  const Field = {
    colors: TIER_COLORS,
    // Put the drive at `yard` with the line of scrimmage `px` down the window.
    set({ yard, marks, px, lines = false, numbers = true, glide = false }) {
      moves = [];
      const xFrom = glide && scene.receiver ? scene.receiver.x : 0; // whoever caught it throws next
      Object.assign(scene, { base: yard, marks, lines, numbers, passed: 0, receiver: null, ball: null, bits: [], flash: 0, cheer: 0 });
      scene.passer = { pose: "stand", down: false, x: xFrom };
      const to = (px / S) / H, camFrom = scene.cam, aFrom = scene.anchor;
      if (!glide) {
        scene.cam = yard;
        scene.anchor = to;
        return draw(performance.now());
      }
      move(420, (t) => {
        scene.cam = camFrom + (yard - camFrom) * ease(t);
        scene.anchor = aFrom + (to - aFrom) * ease(t);
        scene.passer.x = xFrom * (1 - ease(t));
      });
    },
    anchor(px) {
      const from = scene.anchor, to = (px / S) / H;
      if (Math.abs(from - to) > 0.002) move(200, (t) => { scene.anchor = from + (to - from) * ease(t); });
    },
    // Throw for `yards`. The first moments look the same whatever the answer is worth.
    pass({ yards, px, onYard, onTier, onLand }) {
      moves = [];
      const base = scene.base, aFrom = scene.anchor, aTo = (px / S) / H;
      const side = Math.round(base / 5) % 2 ? -1 : 1;
      const WIND = 0.28, SPEED = Math.max(34, yards / 3); // a 200-yard bonus shouldn't take six seconds
      const secs = WIND + 0.3 + yards / SPEED;
      Object.assign(scene, { lines: true, passed: 0 });
      scene.receiver = { yard: base, x: side * 22, pose: "runL" };
      let step = 0;
      move(secs * 1000, (t) => {
        const s = t * secs;
        scene.anchor = aFrom + (aTo - aFrom) * ease(Math.min(1, s / 0.6));
        scene.passer.pose = s > WIND ? "up" : "stand";
        const p = Math.max(0, (s - WIND) / (secs - WIND));
        const y = yards * p;
        const rise = Math.min(1, ((s - WIND) / 1.1)), fall = Math.min(1, (secs - s) / 0.55);
        scene.ball = s > WIND ? { yard: base + y, x: 7 + (side * 22 - 7) * ease(p), lift: Math.max(0, Math.min(rise, fall)) } : null;
        scene.receiver.yard = base + yards * Math.min(1, t * 1.04);
        step = Math.floor(s * 9);
        scene.receiver.pose = fall < 0.45 ? "up" : step % 2 ? "runL" : "runR";
        scene.cam = base + y;
        onYard(Math.round(y));
        while (scene.passed < 5 && y >= TIERS[scene.passed + 1].yards - 0.001) onTier(++scene.passed);
      }, () => {
        scene.ball = { yard: base + yards, x: side * 22 + 1, lift: 0 };
        scene.receiver.pose = "up";
        onLand();
      });
    },
    // Sacked or punted: no gain.
    noGain({ px, down, onLand }) {
      moves = [];
      const aFrom = scene.anchor, aTo = (px / S) / H;
      move(520, (t) => {
        scene.anchor = aFrom + (aTo - aFrom) * ease(t);
        if (t > 0.35) scene.passer.down = down;
      }, onLand);
    },
    celebrate() {
      scene.cheer = 2600;
      if (reduced.matches) return;
      scene.flash = 1;
      const colors = ["#ffb81c", "#fff7e2", "#e64a32", "#58e283"];
      for (let i = 0; i < 90; i++) {
        scene.bits.push({ x: W / 2 + (Math.random() - 0.5) * 30, y: scene.anchor * H - 14, vx: (Math.random() - 0.5) * 150, vy: -40 - Math.random() * 130, spin: Math.random() * 4, color: colors[i % 4] });
      }
    },
    // The whole drive again, start to finish.
    replay({ total, marks, px, onYard, onDone }) {
      moves = [];
      Object.assign(scene, { base: 0, marks, lines: false, receiver: null, ball: null, bits: [], cam: 0, anchor: (px / S) / H });
      scene.passer = { pose: "stand", down: false, x: 0 };
      move(900 + total * 3.4, (t) => {
        const y = total * ease(t);
        scene.base = scene.cam = y;
        scene.passer.pose = t >= 1 ? "stand" : Math.floor(t * (900 + total * 3.4) / 110) % 2 ? "runL" : "runR";
        onYard(Math.round(y));
      }, onDone);
    },
    skip: finishMoves,
  };

  addEventListener("resize", resize);
  resize();
  requestAnimationFrame(frame);
  root.DeepBall.Field = Field;
})(window);
