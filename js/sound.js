// Sound effects, synthesized so there is nothing to download. Silent until the first tap or key.
(function (root) {
  const KEY = "deepball:v2:muted";
  let muted = false;
  try { muted = localStorage.getItem(KEY) === "1"; } catch {}
  let ac = null, out = null;

  function wake() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ac) {
      ac = new AC();
      out = ac.createGain();
      out.gain.value = 0.5;
      out.connect(ac.destination);
    }
    if (ac.state !== "running") ac.resume().catch(() => {});
  }
  for (const e of ["pointerdown", "keydown"]) addEventListener(e, () => { if (!muted) wake(); }, { passive: true });

  function tone(freq, ms, { type = "square", vol = 0.12, to = freq, at = 0 } = {}) {
    const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(to, t + ms / 1000);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + ms / 1000);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + ms / 1000 + 0.02);
  }
  let hiss = null;
  function noise(ms, { from = 800, to = from, vol = 0.2, attack = 0.01, at = 0 } = {}) {
    if (!hiss) {
      hiss = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const d = hiss.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = ac.currentTime + at, src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = hiss;
    src.loop = true;
    f.type = "bandpass";
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + ms / 1000);
    g.gain.setValueAtTime(0.0008, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t + ms / 1000);
    src.connect(f).connect(g).connect(out);
    src.start(t);
    src.stop(t + ms / 1000 + 0.02);
  }

  const STEPS = [0, 262, 330, 392, 523, 784];
  const EFFECTS = {
    prompt: () => tone(196, 90, { to: 262 }),
    tick: () => tone(880, 45, { vol: 0.07 }),
    reject: () => { tone(150, 130, { type: "sawtooth", to: 95 }); tone(120, 150, { type: "sawtooth", to: 70, at: 0.1 }); },
    ask: () => { tone(440, 70); tone(587, 90, { at: 0.08 }); },
    solve: () => [392, 523, 659, 784].forEach((f, i) => tone(f, i === 3 ? 320 : 110, { at: i * 0.1 })),
    throw: () => noise(420, { from: 500, to: 2600, vol: 0.28, attack: 0.12 }),
    line: (tier) => tone(STEPS[tier], 130, { vol: 0.13 }),
    land: (tier) => {
      noise(110, { from: 260, to: 90, vol: 0.6 });
      for (let i = 0; i < Math.max(1, tier - 1); i++) tone(STEPS[tier] * [1, 1.25, 1.5, 2][i], 170, { at: 0.07 + i * 0.075 });
      if (tier >= 4) noise(tier === 5 ? 2400 : 1100, { from: 900, to: 1300, vol: tier === 5 ? 0.42 : 0.2, attack: 0.25 });
    },
    none: () => { tone(220, 260, { type: "triangle", vol: 0.25, to: 165 }); tone(165, 480, { type: "triangle", vol: 0.25, to: 82, at: 0.24 }); },
  };

  root.DeepBall.Sound = {
    play(name, arg) {
      if (!muted && ac && ac.state === "running") EFFECTS[name](arg);
    },
    get muted() { return muted; },
    toggle() {
      muted = !muted;
      try { localStorage.setItem(KEY, muted ? "1" : "0"); } catch {}
      if (!muted) wake();
      return muted;
    },
  };
})(window);
