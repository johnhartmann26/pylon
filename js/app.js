(function () {
  const DB = window.DeepBall;
  const { PLAYS_PER_DAY, PLAY_SECONDS, TIERS, TD_YARDS, Field, Sound } = DB;
  const app = document.getElementById("app");
  const fmt = (x) => x.toLocaleString("en-US");

  // ---------------------------------------------------------------- puzzle selection

  const db = DB.createDB(DB.PLAYERS);
  const today = DB.puzzleNumber();
  const requested = Number(new URLSearchParams(location.search).get("n"));
  // Opened from disk or localhost, ?n= also reaches puzzles that aren't out yet, to try them.
  const newest = ["", "localhost", "127.0.0.1"].includes(location.hostname) ? Infinity : today;
  const n = Number.isInteger(requested) && requested >= 1 && requested <= newest ? requested : today;
  const prompts = DB.puzzleFor(db, n);
  const anchor = prompts[0].anchor; // themed puzzles: the player who fits every prompt
  const themed = anchor !== undefined;
  const BONUS = PLAYS_PER_DAY; // index of the bonus play in `prompts`, whenever it is made
  const canCall = themed && DB.earlyCall(n); // the bonus guess can come early, for more yards
  if (themed) prompts.push(DB.bonusPrompt(db, prompts));

  // A tab can outlive its day: phones bring back yesterday's page without reloading it. Coming back
  // to a page opened as "today" loads the new day, unless a play is on. Pages opened by number stay.
  const live = () => DB.puzzleNumber();
  const expired = () => n === today && !requested && live() !== today;
  function rollOver() {
    if (document.visibilityState !== "visible" || !expired()) return;
    if (["intro", "final"].includes(document.body.dataset.phase)) location.reload();
  }
  document.addEventListener("visibilitychange", rollOver);
  addEventListener("pageshow", (e) => { if (e.persisted) rollOver(); });
  const todayHTML = () => `<p class="today"><a class="btn" href="./">Play today’s puzzle</a></p>`;

  const dateLabel = (num, opts) => DB.dateForPuzzle(num).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
  document.getElementById("edition").textContent = `No. ${n} · ${dateLabel(n, { month: "short", day: "numeric" })}`;

  // ---------------------------------------------------------------- storage (best effort)

  const store = {
    get(k, fallback) {
      try {
        const v = localStorage.getItem(k);
        return v ? JSON.parse(v) : fallback;
      } catch {
        return fallback;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {}
    },
  };
  const dayKey = (num) => `deepball:v2:n:${num}`;
  const STREAK_KEY = "deepball:v2:streak";

  let save = store.get(dayKey(n), null) || { plays: [], cur: null };
  const persist = () => store.set(dayKey(n), save);

  function recordStreak() {
    if (n !== today) return;
    const s = store.get(STREAK_KEY, { last: 0, count: 0, best: 0 });
    if (s.last === n) return;
    s.count = s.last === n - 1 ? s.count + 1 : 1;
    s.last = n;
    s.best = Math.max(s.best, s.count);
    store.set(STREAK_KEY, s);
  }

  // Visitor counts (GoatCounter): start, finish and share, with older puzzles counted apart.
  // Best effort: nothing happens when the script is blocked or still loading.
  function count(name) {
    try {
      window.goatcounter.count({ path: n === today ? name : `archive-${name}`, title: name, event: true });
    } catch {}
  }

  // ---------------------------------------------------------------- helpers

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // Every play made, in order. The bonus play sits where it was made: `after` counts the plays before it.
  const bonusAt = () => save.bonus.after ?? PLAYS_PER_DAY;
  const made = () => (save.bonus ? [...save.plays.slice(0, bonusAt()), save.bonus, ...save.plays.slice(bonusAt())] : save.plays);
  const spot = (idx) => (idx === BONUS ? (save.bonus ? bonusAt() : save.plays.length) : idx + (save.bonus && bonusAt() <= idx ? 1 : 0));
  // What comes next: a prompt, the bonus play, or null when the drive is over.
  const nextPlay = () => (save.plays.length < PLAYS_PER_DAY ? save.plays.length : themed && !save.bonus ? BONUS : null);
  const callOpen = () => canCall && !save.bonus && save.plays.length > 0 && save.plays.length < PLAYS_PER_DAY;

  // ---------------------------------------------------------------- call your shot

  // The early guess, staged like solving the puzzle on a game show. It looks like nothing else in the
  // game, says what it is the first time it comes up, and asks once more before it starts: backing
  // out of the guess itself moves on to the next play, for less.
  const SEEN_KEY = "deepball:v2:call-seen";
  const callWorth = () => DB.callYards(n, save.plays.length);
  function offerHTML() {
    const first = !store.get(SEEN_KEY, false);
    store.set(SEEN_KEY, true);
    const steps = [1, 2, 3, 4, 5].map((k) => {
      const at = Math.min(save.plays.length, 5);
      return `<li class="${k < at ? "gone" : k === at ? "on" : ""}">${DB.callYards(n, k)}</li>`;
    });
    return `<p class="solve-k">Call your shot</p>
      ${first ? `<p class="solve-why">One famous player fits all ${PLAYS_PER_DAY} prompts. Guess early, win more.</p>` : ""}
      <ol class="ladder" aria-label="Pays ${callWorth()} yards now">${steps.join("")}</ol>
      <button class="btn solve-go" type="button" data-solve="ask">I know who it is</button>`;
  }
  function confirmHTML() {
    return `<p class="solve-k">Solve it for ${callWorth()} yards?</p>
      <p class="solve-why">You only get one guess.</p>
      <ul class="recap">${cluesHTML()}</ul>
      <div class="solve-row">
        <button class="btn solve-no" type="button" data-solve="no">Not yet</button>
        <button class="btn solve-go" type="button" data-solve="yes">Solve it</button>
      </div>`;
  }
  // Runs the offer inside `box`. `onAsk(true)` when the question opens, `onAsk(false)` when it closes.
  function offerCall(box, start, onAsk = () => {}) {
    let askedAt = 0;
    box.innerHTML = offerHTML();
    box.onclick = (e) => {
      const what = e.target.closest("[data-solve]")?.dataset.solve;
      if (!what || !callOpen()) return;
      if (what === "ask") {
        askedAt = Date.now();
        box.innerHTML = confirmHTML();
        Sound.play("ask");
        onAsk(true);
      } else if (Date.now() - askedAt < 350) return; // the second half of a double tap
      else if (what === "no") {
        box.innerHTML = offerHTML();
        onAsk(false);
      } else start();
    };
  }
  const totalYards = () => made().reduce((s, p) => s + p.yards, 0);
  const hms = (sec) =>
    [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60].map((v) => String(v).padStart(2, "0")).join(":");
  let timer = null;
  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  // Each play starts where the last one landed. A play with no gain leaves no pylon.
  // `k` is a place in made(), not a prompt number.
  const yardsBefore = (k) => made().slice(0, k).reduce((sum, p) => sum + p.yards, 0);
  const marksBefore = (k) => made().slice(0, k).map((p, i) => ({ yard: yardsBefore(i + 1), tier: p.tier })).filter((m) => m.tier);
  const phase = (name) => { document.body.dataset.phase = name; };

  // The stage fills whatever the on-screen keyboard leaves visible.
  const vv = window.visualViewport;
  const viewHeight = () => (vv ? vv.height : innerHeight);
  function fitStage() {
    const root = document.documentElement;
    root.style.setProperty("--vh", `${viewHeight()}px`);
    root.style.setProperty("--vt", `${vv ? vv.offsetTop : 0}px`);
    document.body.classList.toggle("short", viewHeight() < 500);
  }
  fitStage();
  let onFit = null;
  for (const t of [vv, window]) if (t) t.addEventListener("resize", () => { fitStage(); if (onFit) onFit(); });
  if (vv) vv.addEventListener("scroll", fitStage);

  const pipsHTML = (cur) =>
    Array.from({ length: prompts.length }, (_, i) => {
      const p = made()[i];
      return `<i class="${p ? `t${p.tier}` : i === cur ? "now" : ""}"></i>`;
    }).join("");

  // ---------------------------------------------------------------- intro

  const HERO_PX = 214; // where the player stands above the intro and final sheets

  function renderIntro() {
    stopTimer();
    onFit = null;
    phase("intro");
    const next = nextPlay();
    Field.set({ yard: totalYards(), marks: marksBefore(made().length), px: HERO_PX });
    const ex = DB.INTRO_EXAMPLE;
    const rows = ex.names
      .map((name, i) => {
        const t = TIERS[i + 1];
        return `<tr class="t${t.tier}"><th>${esc(name)}</th><td>${t.name}</td><td>${t.yards}</td></tr>`;
      })
      .join("");
    app.innerHTML = `
      <section class="sheet intro">
        <p class="dateline">${esc(dateLabel(n, { weekday: "long", month: "long", day: "numeric", year: "numeric" }))}</p>
        ${n === live() ? "" : todayHTML()}
        <h1 class="pitch">The less famous, the farther it goes.</h1>
        ${themed ? `<p class="theme"><b>${canCall ? "Call your shot" : "Themed puzzle"}</b>${callRules()}</p>` : ""}
        ${callOpen() ? `<div class="solve" id="call-now"></div>` : ""}
        <p class="lead">Say the prompt is “Played for the ${esc(db.teamNick(ex.team))}”:</p>
        <table class="tiers"><tbody>${rows}</tbody></table>
        <p class="fine">${PLAYS_PER_DAY} plays, ${PLAY_SECONDS} seconds each. Wrong guesses are free.</p>
        <button class="btn" id="go">${next === 0 ? "Kick off" : next === BONUS ? "Bonus play" : `Resume at play ${next + 1}`}</button>
        ${archiveHTML()}
      </section>`;
    document.getElementById("go").addEventListener("click", () => startPlay());
    const now = document.getElementById("call-now");
    if (now) offerCall(now, () => startPlay(BONUS));
  }
  // Says nothing about what he pays on a prompt: a player who knew that would spot him by his yards.
  const callRules = () => `One famous player fits all ${PLAYS_PER_DAY} prompts. ${
    canCall ? `Guess him early for up to ${DB.callYards(n, 1)} yards.` : `Name him at the end for ${DB.callYards(n, PLAYS_PER_DAY)} bonus yards.`}`;

  // ---------------------------------------------------------------- play

  const READ_MS = 3000; // time to read the prompt before the clock starts; typing starts it early
  function startPlay(idx = nextPlay()) {
    if (idx === 0 && expired()) return location.reload(); // the intro sat open past midnight
    if (!save.cur || save.cur.idx !== idx) {
      const starts = Date.now() + READ_MS;
      save.cur = { idx, starts, deadline: starts + PLAY_SECONDS * 1000, misses: [] };
      persist();
      if (idx === 0) count("start");
    }
    renderPlay();
  }

  // The clock stops while "Did you mean?" waits for an answer: up to 7 seconds a question, 14 a play.
  const PAUSE_MS = 7000;
  const PAUSE_BUDGET_MS = 14000;
  const BONUS_MS = 5000; // once a play, for a real last name that needs a first name
  let pause = null; // { from, ms }
  const pausedFor = () => (pause ? Math.min(Date.now() - pause.from, pause.ms) : 0);
  const startPause = () => {
    pause = { from: Date.now(), ms: Math.max(0, Math.min(PAUSE_MS, PAUSE_BUDGET_MS - (save.cur.paused || 0))) };
    return pause.ms;
  };
  const endPause = () => {
    if (!pause) return;
    const ms = pausedFor();
    pause = null;
    save.cur.deadline += ms;
    save.cur.paused = (save.cur.paused || 0) + ms;
    persist();
  };
  const reading = () => Date.now() < (save.cur.starts || 0);
  const secondsLeft = () => Math.max(0, Math.ceil((save.cur.deadline + pausedFor() - Math.max(Date.now(), save.cur.starts || 0)) / 1000));
  const startClock = () => {
    if (!reading()) return;
    save.cur.deadline -= save.cur.starts - Date.now();
    save.cur.starts = Date.now();
    persist();
  };

  // The stage is built once and kept for the whole game, so the input never loses focus and a
  // phone's keyboard stays up from kickoff to the last play.
  // Nothing around the input says "name": browsers and password managers read that as a contact form
  // and offer the player's own name. The data attributes opt out of 1Password, LastPass, Bitwarden
  // and Dashlane.
  let stage = null;
  function buildStage() {
    app.innerHTML = `
      <section class="stage">
        <div class="hud">
          <div class="pips" role="img" id="pips"></div>
          <p class="hud-yds"><b id="yds">0</b> yds</p>
          <button class="mute" id="mute" type="button"></button>
        </div>
        <div class="plate" id="plate"></div>
        <div class="call" id="call" role="status"></div>
        <div class="dock">
          <div class="feedback" id="fb" role="status"></div>
          <form id="guess" autocomplete="off">
            <span class="clock" id="clock" role="timer" aria-label="Seconds left"></span>
            <label class="sr" for="g">Your answer</label>
            <input id="g" type="text" autocomplete="off" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="Type a player">
            <button class="btn" id="snap" type="submit">Snap</button>
          </form>
          <button class="link" id="punt" type="button">Punt (0 yds)</button>
          <div class="solve" id="shot" role="group" aria-label="Call your shot"></div>
          <button class="btn" id="next" type="button"></button>
        </div>
      </section>`;
    const el = (id) => document.getElementById(id);
    stage = { root: app.firstElementChild, input: el("g"), fb: el("fb"), form: el("guess"), clock: el("clock"), call: el("call"), plate: el("plate"), yds: el("yds"), pips: el("pips"), next: el("next"), shot: el("shot"), snap: el("snap"), punt: el("punt") };
    // Handlers for the play in progress; renderPlay and showResult fill them in.
    stage.on = {};
    const mute = el("mute");
    const paint = () => { mute.textContent = Sound.muted ? "Sound off" : "Sound on"; mute.setAttribute("aria-pressed", String(!Sound.muted)); };
    paint();
    mute.addEventListener("click", () => { Sound.toggle(); paint(); stage.input.focus({ preventScroll: true }); });
    stage.form.addEventListener("submit", (e) => { e.preventDefault(); stage.on.submit?.(); });
    stage.input.addEventListener("input", (e) => stage.on.input?.(e));
    stage.input.addEventListener("keydown", (e) => stage.on.keydown?.(e));
    stage.fb.addEventListener("click", (e) => stage.on.pick?.(e));
    stage.punt.addEventListener("click", () => stage.on.punt?.());
    stage.next.addEventListener("click", () => stage.on.next?.());
    stage.root.addEventListener("click", (e) => { if (!e.target.closest("button")) stage.on.tap?.(); });
    // Keep the keyboard up when a button is pressed.
    stage.root.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  }
  // The player stands just above the dock while you type, and mid-screen while the ball is up.
  const playPx = () => {
    const top = stage.root.querySelector(".dock").getBoundingClientRect().top;
    return Math.max(stage.plate.getBoundingClientRect().bottom + 56, top - 26);
  };
  const flightPx = () => viewHeight() * (viewHeight() < 500 ? 0.68 : 0.6);

  // "Name an NFL player whose last name starts with B." -> "whose last name starts with B"
  const recap = (q) => q.replace(/^Name (an? |anyone )(NFL )?(player )?/, "").replace(/\.$/, "");
  const cluesHTML = () => prompts.slice(0, save.plays.length).map((q) => `<li>${esc(recap(q.q))}</li>`).join("");
  function renderPlay() {
    const { idx } = save.cur;
    const p = prompts[idx];
    pause = null;
    const secs = secondsLeft();
    if (!stage) buildStage();
    scrollTo(0, 0);
    phase("play");
    const { input, fb, form } = stage;
    const base = totalYards();
    stage.yds.textContent = base;
    stage.pips.innerHTML = pipsHTML(made().length);
    const bonusPlay = idx === BONUS;
    const early = bonusPlay && save.plays.length < PLAYS_PER_DAY; // he can still keep his guess for later
    const solving = bonusPlay && canCall;
    document.body.classList.toggle("solving", solving);
    stage.punt.textContent = early ? "Not yet" : "Punt (0 yds)";
    stage.snap.textContent = solving ? "Solve" : "Snap";
    input.placeholder = solving ? "Who is he?" : "Type a player";
    stage.pips.setAttribute("aria-label", bonusPlay ? "Bonus play" : `Play ${idx + 1} of ${PLAYS_PER_DAY}`);
    stage.call.innerHTML = "";
    fb.innerHTML = "";
    form.classList.remove("asking");
    input.value = "";
    stage.plate.innerHTML = `
      <p class="meta">${bonusPlay ? `${canCall ? "" : "Bonus play · "}${DB.callYards(n, save.plays.length)} yards · one guess` : `Play ${idx + 1} of ${PLAYS_PER_DAY} · ${fmt(p.size)} answers · ${fmt(p.counts[5])} deep balls`}</p>
      <h1 class="prompt">${esc(solving ? "Who fits them all?" : p.q)}</h1>
      ${p.note ? `<p class="note">${esc(p.note)}</p>` : ""}
      ${bonusPlay ? `<ul class="recap">${cluesHTML()}</ul>` : ""}`;
    stage.plate.classList.remove("in");
    void stage.plate.offsetWidth;
    stage.plate.classList.add("in");
    input.focus({ preventScroll: true });
    Field.set({ yard: base, marks: marksBefore(made().length), px: playPx(), lines: !bonusPlay, glide: true });
    onFit = () => Field.anchor(playPx());
    if (secs <= 0) return early ? keepGuess() : finish({ kind: "time" });
    Sound.play(solving ? "solve" : "prompt");

    const addMiss = (text, why) => {
      if (!save.cur.misses.some((x) => x.text.toLowerCase() === text.toLowerCase())) save.cur.misses.push({ text, why });
      persist();
    };
    const flag = (html) => {
      fb.innerHTML = `<div class="note-box">${html}</div>`;
      form.classList.remove("shake");
      void form.offsetWidth;
      form.classList.add("shake");
      Sound.play("reject");
      Field.anchor(playPx());
    };

    // "Did you mean?" takes the place of the input and stops the clock. The input keeps focus
    // underneath, so Enter says yes, a number picks from a list, and typing on starts a new guess.
    let asked = [];
    let askedAt = 0;
    const ask = (ids) => {
      asked = ids;
      askedAt = Date.now();
      const ms = startPause();
      tick();
      const many = ids.length > 1;
      form.classList.add("asking");
      Sound.play("ask");
      fb.innerHTML = `<div class="ask" role="group" aria-label="Did you mean?">
          <p class="ask-q">Did you mean</p>
          ${ids.map((id, i) => `<button type="button" class="ask-yes" data-id="${id}">${many ? "" : "Yes, "}${esc(db.P.name[id])}<kbd>${many ? i + 1 : "Enter"}</kbd></button>`).join("")}
          <button type="button" class="ask-no">${many ? "None of these" : "No, try again"}</button>
          ${ms ? `<div class="drain"><i style="animation-duration:${ms}ms"></i></div>` : ""}
        </div>`;
      input.select();
    };
    const unask = () => {
      if (!asked.length) return;
      asked = [];
      endPause();
      form.classList.remove("asking");
      fb.innerHTML = "";
    };
    const playAsked = (id) => {
      unask();
      submit(db.P.name[id]);
    };
    stage.on.pick = (e) => {
      const b = e.target.closest(".ask button");
      if (!b) return;
      if (b.dataset.id) return playAsked(Number(b.dataset.id));
      unask();
      input.value = "";
      input.focus({ preventScroll: true });
    };
    stage.on.keydown = (e) => {
      if (e.key !== "Escape" || !asked.length) return;
      unask();
      input.value = "";
    };
    stage.on.input = () => {
      startClock();
      const pick = asked.length > 1 && /^[1-9]$/.test(input.value) ? asked[input.value - 1] : undefined;
      if (pick !== undefined) return playAsked(pick);
      unask();
    };
    const judge = (text) => DB.judge(db, p, text, save.plays.map((x) => x.id));
    function submit(text) {
      const r = judge(text);
      if (r.kind === "empty") return;
      if (r.kind === "ask") return ask(r.ids);
      if (r.kind === "hit") return finish({ kind: "hit", score: r.score, readAs: r.readAs, shared: r.sharedName });
      const readAs = r.readAs ? `Read as ${esc(r.readAs)}. ` : "";
      if (r.kind === "oneword") {
        const bonus = r.holders > 0 && !save.cur.bonus;
        if (bonus) {
          save.cur.bonus = true;
          save.cur.deadline += BONUS_MS;
          persist();
          tick();
        }
        flag(`<p class="fb-line">${r.holders ? `${fmt(r.holders)} ${r.holders === 1 ? "player has" : "players have"} that last name. Type the first name too.` : "Type a first and last name."}${bonus ? ` <b class="bonus">+5 seconds</b>` : ""}</p>`);
      } else if (r.kind === "nofit" && bonusPlay) {
        return finish({ kind: "wrong", name: db.P.name[Math.min(...r.ids)] });
      } else if (r.kind === "nofit") {
        const shown = r.ids.slice(0, 2);
        flag(`<p class="fb-line"><span class="tag tag-real">Real player</span>${readAs}Doesn't fit this prompt.</p>
          ${shown.map((id) => `<p class="card"><b>${esc(db.P.name[id])}</b> ${esc(db.card(id, p))}</p>`).join("")}`);
        addMiss(r.readAs || text, "doesn't fit");
      } else if (r.kind === "used") {
        flag(`<p class="fb-line"><span class="tag tag-real">Already used</span>${esc(db.P.name[r.id])} counts once today.</p>`);
      } else {
        flag(`<p class="fb-line"><span class="tag tag-unknown">Not found</span>No NFL player by that name, even allowing for typos.</p>`);
        addMiss(text, "not found");
      }
      input.value = "";
    }

    stage.on.submit = () => {
      if (asked.length) {
        // A double-tapped Enter is not an answer, and a list needs a pick.
        if (asked.length === 1 && Date.now() - askedAt >= 300) playAsked(asked[0]);
        return;
      }
      submit(input.value.trim());
    };
    stage.on.punt = () => (early ? keepGuess() : finish({ kind: "punt" }));
    stage.on.next = stage.on.tap = null;
    let ticked = null;

    const tick = () => {
      const s = secondsLeft();
      stage.clock.textContent = s;
      stage.clock.classList.toggle("late", s <= 5);
      stage.clock.classList.toggle("held", reading() || (!!pause && pausedFor() < pause.ms));
      if (s <= 5 && s > 0 && s !== ticked && !pause) Sound.play("tick");
      ticked = s;
      if (s <= 0) timeUp();
    };
    // Time's up: a finished name still in the box counts.
    const timeUp = () => {
      const r = asked.length ? { kind: "time" } : judge(input.value);
      if (r.kind === "hit") return finish({ kind: "hit", score: r.score, readAs: r.readAs, shared: r.sharedName });
      if (early) return keepGuess();
      finish({ kind: "time" });
    };

    stopTimer();
    timer = setInterval(tick, 200);
    tick();
  }
  // Backed out of an early call, or let its clock run out: the guess is still there, for less.
  function keepGuess() {
    stopTimer();
    save.cur = null;
    persist();
    stage.input.focus({ preventScroll: true });
    startPlay();
  }
  function finish(result) {
    stopTimer();
    if (!save.cur) return;
    const idx = save.cur.idx;
    const s = result.score;
    if (idx === BONUS) {
      const after = save.plays.length;
      save.bonus = { out: result.kind, name: s ? db.P.name[s.id] : result.name || null, yards: s ? DB.callYards(n, after) : 0, tier: s ? 4 : 0, after };
    } else save.plays[idx] = {
      out: result.kind,
      name: s ? db.P.name[s.id] : null,
      id: s ? s.id : null,
      yards: s ? s.yards : 0,
      tier: s ? s.tier : 0,
      rank: s ? s.rank : null,
      of: s ? s.of : null,
      readAs: result.readAs || null,
      shared: !!result.shared,
      misses: save.cur.misses,
    };
    save.cur = null;
    pause = null;
    persist();
    if (idx === PLAYS_PER_DAY - 1) {
      recordStreak();
      count("finish");
    }
    showResult(idx);
  }

  // ---------------------------------------------------------------- result

  function boardHTML(p, play) {
    const mineTier = play && play.tier;
    return DB.boardOf(db, p, 6)
      .map((t) => {
        const mine = mineTier === t.tier ? play : null;
        const ex = t.examples.filter((id) => !mine || db.P.name[id] !== mine.name);
        const more = t.total - ex.length - (mine ? 1 : 0);
        return `<h3 class="tier-head"><span>${t.name}</span><span>${t.yards} yds · ${fmt(t.total)} ${t.total === 1 ? "name" : "names"}</span></h3>
          <ul class="tier-list">
            ${mine ? `<li class="mine"><span class="nm">${esc(mine.name)} <span class="you">You</span></span><span class="dt">No. ${fmt(mine.rank)} of ${fmt(mine.of)}</span></li>` : ""}
            ${ex.map((id) => `<li><span class="nm">${esc(db.P.name[id])}</span><span class="dt">${esc(db.card(id, p))}</span></li>`).join("")}
            ${more > 0 ? `<li class="more">and ${fmt(more)} more</li>` : ""}
          </ul>`;
      })
      .join("");
  }

  // The ball goes up, the call climbs a tier at each line it crosses, and it lands.
  function showResult(idx) {
    const play = made()[spot(idx)];
    const base = yardsBefore(spot(idx));
    const last = nextPlay() === null;
    const bonusPlay = idx === BONUS;
    const secret = bonusPlay && !play.yards && !last; // a wrong early call doesn't give him away
    const { call, input } = stage;
    const began = Date.now();
    let landedAt = 0;
    let asking = false; // "Solve it?" is up: Enter must not answer it or skip past it
    document.body.classList.remove("solving", "asking-shot");
    phase("flight");
    onFit = null;
    stage.fb.innerHTML = "";
    stage.form.classList.remove("asking", "shake");
    input.value = "";

    const callTier = (tier) => {
      if (!bonusPlay) call.innerHTML = `<p class="call-big t${tier}">${esc(TIERS[tier].name)}</p>`;
      Sound.play("line", tier);
    };
    const land = () => {
      landedAt = Date.now();
      phase("landed");
      stage.yds.textContent = base + play.yards;
      stage.pips.innerHTML = pipsHTML(-1);
      const big = play.out === "time" ? "Clock ran out" : play.out === "punt" ? "Punt" : bonusPlay ? (play.yards ? "Got him" : "Wrong guy") : TIERS[play.tier].name;
      const who = bonusPlay ? anchor : play.id;
      const notes = [];
      if (play.readAs) notes.push("Spelling corrected.");
      if (play.shared) notes.push("Several players share this name; it scores as the best known one who fits.");
      call.innerHTML = `
        <p class="call-big landed t${play.tier}">${esc(big)}</p>
        <div class="call-card">
          <p class="call-yds t${play.tier}">${play.yards ? `+${play.yards}` : "0"} yds${!bonusPlay && play.yards >= TD_YARDS ? " · Touchdown" : ""}</p>
          ${secret ? "" : play.name || bonusPlay ? `<p class="picked">${esc(db.P.name[who])}</p>
            <p class="dt">${esc(db.card(who, prompts[idx]))}</p>` : ""}
          ${bonusPlay ? (play.out === "wrong" ? `<p class="dt">You said ${esc(play.name)}.${secret ? " He’s revealed at the end." : ""}</p>` : "") : play.name ? `<p class="dt">No. ${fmt(play.rank)} of ${fmt(play.of)} by fame${notes.length ? `. ${esc(notes.join(" "))}` : ""}</p>` : ""}
        </div>`;
      stage.yds.classList.remove("slam");
      if (play.yards) {
        void stage.yds.offsetWidth;
        stage.yds.classList.add("slam");
        Sound.play("land", play.tier);
      } else Sound.play("none");
      if (play.yards >= TD_YARDS) Field.celebrate();
      stage.next.textContent = last ? "Final score" : nextPlay() === BONUS ? "Bonus play" : "Next play";
      stage.shot.hidden = !callOpen();
      if (callOpen()) offerCall(stage.shot, () => go(BONUS), (up) => {
        asking = up;
        document.body.classList.toggle("asking-shot", up);
      });
    };
    const go = (to) => {
      if (last) return replay();
      document.body.classList.remove("asking-shot");
      input.focus({ preventScroll: true });
      startPlay(to);
    };
    // Enter, a tap or the button: cut the flight short, then move on. The short waits absorb
    // a double-tapped Enter.
    stage.on = {
      next: () => { if (landedAt) go(); },
      submit: () => {
        if (asking) return;
        if (landedAt) { if (Date.now() - landedAt > 350) go(); } else if (Date.now() - began > 350) Field.skip();
      },
      tap: () => { if (!landedAt && Date.now() - began > 350) Field.skip(); },
      input: () => { input.value = ""; },
    };
    if (!play.yards) return Field.noGain({ px: flightPx(), down: play.out === "time", onLand: land });
    Sound.play("throw");
    Field.pass({ yards: play.yards, px: flightPx(), onYard: (y) => { stage.yds.textContent = base + y; }, onTier: callTier, onLand: land });
  }

  // ---------------------------------------------------------------- final

  function archiveHTML() {
    const items = [];
    for (let k = today; k >= Math.max(1, today - 13); k--) {
      const s = store.get(dayKey(k), null);
      const done = s && s.plays.length === PLAYS_PER_DAY && (s.bonus || !DB.themeFor(k));
      const status = done ? `${DB.summarize(s.plays, s.bonus).total} yds` : s && s.plays.length ? "In progress" : "Not played";
      items.push(`<li class="${k === n ? "here" : ""}"><a href="?n=${k}">No. ${k}</a><span>${esc(dateLabel(k, { weekday: "short", month: "short", day: "numeric" }))}</span><span>${status}</span></li>`);
    }
    return `<section class="archive"><h2>Archive</h2><ul>${items.join("")}</ul></section>`;
  }

  function themeHTML() {
    if (!themed) return "";
    const { out, name, yards } = save.bonus;
    const guess = yards ? `Bonus: +${yards} yards${bonusAt() < PLAYS_PER_DAY ? `, called after play ${bonusAt()}` : ""}.` : out === "wrong" ? `No bonus. You said ${name}.` : "No bonus.";
    return `<p class="theme"><b>${esc(db.P.name[anchor])} fit all ${PLAYS_PER_DAY}</b>${esc(db.card(anchor))}<br>${esc(guess)}</p>`;
  }

  // The whole drive again, then the score.
  function replay() {
    phase("replay");
    stage.input.blur();
    stage.call.innerHTML = "";
    stage.on = { tap: () => Field.skip() };
    Field.replay({ total: totalYards(), marks: marksBefore(prompts.length), px: flightPx(), onYard: (y) => { stage.yds.textContent = y; }, onDone: renderFinal });
  }

  function renderFinal() {
    stopTimer();
    onFit = null;
    stage = null;
    phase("final");
    scrollTo(0, 0);
    Field.set({ yard: totalYards(), marks: marksBefore(prompts.length), px: HERO_PX, numbers: false });
    const s = DB.summarize(save.plays, save.bonus, DB.callYards(n, 1));
    const streak = store.get(STREAK_KEY, null);
    // Today's result links to the front page, so a link opened tomorrow lands on tomorrow's puzzle.
    const url = `${location.origin}${location.pathname}${n === live() ? "" : `?n=${n}`}`;
    const share = DB.shareText(n, save.plays, url, save.bonus);
    const rows = save.plays
      .map((play, i) => {
        const label = play.name || (play.out === "punt" ? "Punt" : "Clock ran out");
        return `<details class="row t${play.tier}">
          <summary>
            <span class="pq"><span class="pq-q">${esc(prompts[i].q)}</span><span class="pq-a">${esc(label)}</span></span>
            <span class="pbar"><i style="width:${(play.yards / TD_YARDS) * 100}%"></i></span>
            <span class="py">${play.yards}</span>
          </summary>
          <div class="board">${boardHTML(prompts[i], play)}</div>
        </details>`;
      })
      .join("");

    app.innerHTML = `
      <p class="total"><span>${s.total}</span> yds</p>
      <section class="sheet final">
        <p class="dateline">No. ${n} · ${esc(dateLabel(n, { weekday: "long", month: "long", day: "numeric" }))}</p>
        <p class="totals-sub">${s.touchdowns} TD · ${s.max} yds possible${
          streak && n === today && streak.last === n ? ` · streak ${streak.count}, best ${streak.best}` : ""
        }</p>
        <div class="share">
          <pre id="share-text">${esc(share)}</pre>
          <button class="btn" id="share">Copy result</button>
        </div>
        <div id="next-up">${n === live() ? `<p class="countdown">Next puzzle in <span id="cd">${hms(DB.secondsToMidnightEastern())}</span></p>` : todayHTML()}</div>
        ${themeHTML()}
        <h2 class="label">Drive chart <span>Tap a play for its answers</span></h2>
        <div class="drive">${rows}</div>
        ${archiveHTML()}
      </section>`;

    const btn = document.getElementById("share");
    btn.addEventListener("click", async () => {
      count("share");
      try {
        await navigator.clipboard.writeText(share);
        btn.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(document.getElementById("share-text"));
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        btn.textContent = "Selected. Copy it.";
      }
      setTimeout(() => (btn.textContent = "Copy result"), 2000);
    });
    timer = setInterval(() => {
      const el = document.getElementById("cd");
      if (!el) return;
      if (n === live()) el.textContent = hms(DB.secondsToMidnightEastern());
      else document.getElementById("next-up").innerHTML = todayHTML(); // midnight passed on this screen
    }, 1000);
  }

  // ---------------------------------------------------------------- boot

  if (nextPlay() === null) renderFinal();
  else if (save.cur && (save.cur.idx === nextPlay() || (save.cur.idx === BONUS && callOpen()))) renderPlay(); // reload mid-play: same clock keeps running
  else renderIntro();
})();
