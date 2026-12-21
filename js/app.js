(function () {
  const DB = window.DeepBall;
  const { PLAYS_PER_DAY, PLAY_SECONDS, TIERS, TD_YARDS } = DB;
  const app = document.getElementById("app");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fmt = (x) => x.toLocaleString("en-US");

  // ---------------------------------------------------------------- puzzle selection

  const db = DB.createDB(DB.PLAYERS);
  const today = DB.puzzleNumber();
  const requested = Number(new URLSearchParams(location.search).get("n"));
  const n = Number.isInteger(requested) && requested >= 1 && requested <= today ? requested : today;
  const prompts = DB.puzzleFor(db, n);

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

  // ---------------------------------------------------------------- helpers

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const totalYards = () => save.plays.reduce((s, p) => s + p.yards, 0);
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  const hms = (sec) =>
    [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60].map((v) => String(v).padStart(2, "0")).join(":");
  let timer = null;
  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  // Field: 120 units wide, end zones at 0-10 and 110-120. Yard y sits at (10 + y) / 120.
  const fx = (yard) => `${((10 + yard) / 120) * 100}%`;
  function fieldHTML() {
    let lines = "";
    for (let y = 10; y <= 90; y += 10) {
      const label = y <= 50 ? y : 100 - y;
      lines += `<i class="yl" style="left:${fx(y)}"></i><b class="yn" style="left:${fx(y)}">${label}</b>`;
    }
    return `<div class="field" aria-hidden="true">
      <div class="ez ez-own"></div><div class="ez ez-opp"><span>TD</span></div>
      ${lines}
      <div class="gain" style="left:${fx(20)};width:0"></div>
      <i class="los" style="left:${fx(20)}"></i>
      <div class="ball" style="left:${fx(20)}"></div>
    </div>`;
  }
  function runBall(yards) {
    const gain = app.querySelector(".gain");
    const ball = app.querySelector(".ball");
    if (!gain || !ball) return;
    const go = () => {
      gain.style.width = `${(yards / 120) * 100}%`;
      ball.style.left = fx(Math.min(100, 20 + yards) - (yards >= TD_YARDS ? 4 : 0));
    };
    if (reducedMotion) go();
    else requestAnimationFrame(() => requestAnimationFrame(go));
  }

  function scoreboard(playIdx, secs) {
    return `<div class="scoreboard">
      <div><span class="sb-label">Play</span><span class="sb-val">${playIdx + 1}<small>/${PLAYS_PER_DAY}</small></span></div>
      <div><span class="sb-label">Yards</span><span class="sb-val">${totalYards()}</span></div>
      <div><span class="sb-label">Clock</span><span class="sb-val clock ${secs != null && secs <= 10 ? "late" : ""}" id="clock">${secs == null ? "--" : clock(secs)}</span></div>
    </div>`;
  }

  // ---------------------------------------------------------------- intro

  function renderIntro() {
    stopTimer();
    const next = save.plays.length;
    const ex = DB.INTRO_EXAMPLE;
    const rows = ex.names
      .map((name, i) => {
        const t = TIERS[i + 1];
        return `<tr><th>${esc(name)}</th><td>${t.name}</td><td>${t.yards}${t.yards >= TD_YARDS ? " TD" : ""}</td></tr>`;
      })
      .join("");
    app.innerHTML = `
      <section class="intro">
        <p class="dateline">${esc(dateLabel(n, { weekday: "long", month: "long", day: "numeric", year: "numeric" }))}</p>
        <h1 class="pitch">The less famous, the farther it goes.</h1>
        <p class="lead">Name a player who fits the prompt. Say it’s “Played for the ${esc(db.teamNick(ex.team))}”:</p>
        <table class="tiers"><tbody>${rows}</tbody></table>
        <p class="fine">${PLAYS_PER_DAY} plays, ${PLAY_SECONDS} seconds each. Wrong guesses are free, so keep firing.</p>
        <button class="btn" id="go">${next === 0 ? "Kick off" : `Resume at play ${next + 1}`}</button>
        ${archiveHTML()}
      </section>`;
    document.getElementById("go").addEventListener("click", startPlay);
  }

  // ---------------------------------------------------------------- play

  function startPlay() {
    const idx = save.plays.length;
    if (!save.cur || save.cur.idx !== idx) {
      save.cur = { idx, deadline: Date.now() + PLAY_SECONDS * 1000, misses: [] };
      persist();
    }
    renderPlay();
  }

  // The clock stops while "Did you mean?" waits for an answer: up to 7 seconds a question, 14 a play.
  const PAUSE_MS = 7000;
  const PAUSE_BUDGET_MS = 14000;
  const BONUS_MS = 5000; // once a play, for a last name too common to mean anyone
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
  const secondsLeft = () => Math.max(0, Math.ceil((save.cur.deadline + pausedFor() - Date.now()) / 1000));

  function renderPlay() {
    const { idx } = save.cur;
    const p = prompts[idx];
    pause = null;
    const secs = secondsLeft();
    if (secs <= 0) return finish({ kind: "time" });

    app.innerHTML = `
      ${scoreboard(idx, secs)}
      ${fieldHTML()}
      <section class="play">
        <h1 class="prompt">${esc(p.q)}</h1>
        ${p.note ? `<p class="note">${esc(p.note)}</p>` : ""}
        <p class="meta">${fmt(p.size)} answers · ${fmt(p.counts[5])} deep balls</p>
        <form id="guess" autocomplete="off">
          <label class="sr" for="g">Player name</label>
          <input id="g" name="g" type="text" autocapitalize="words" spellcheck="false" enterkeyhint="go" placeholder="First and last name">
          <button class="btn" type="submit">Snap</button>
          <ul class="ac" id="ac" aria-label="Matching players" hidden></ul>
        </form>
        <div class="feedback" id="fb" role="status"></div>
        <p class="misses" id="misses"></p>
        <button class="link" id="punt" type="button">Punt (0 yds)</button>
      </section>`;

    const input = document.getElementById("g");
    const fb = document.getElementById("fb");
    const showMisses = () => {
      const m = save.cur.misses;
      document.getElementById("misses").innerHTML = m.length
        ? `Misses: ${m.map((x) => `${esc(x.text)} <span>(${x.why})</span>`).join(", ")}`
        : "";
    };
    const addMiss = (text, why) => {
      if (!save.cur.misses.some((x) => x.text.toLowerCase() === text.toLowerCase())) save.cur.misses.push({ text, why });
      persist();
      showMisses();
    };
    const flag = (html) => {
      fb.innerHTML = html;
      fb.classList.remove("shake");
      void fb.offsetWidth;
      fb.classList.add("shake");
    };
    showMisses();
    input.focus();

    // Once the guess is ~85% of a real name, or a full last name that points to someone known,
    // show who it means. Tap to snap.
    const ac = document.getElementById("ac");
    const closeList = () => {
      ac.hidden = true;
      ac.innerHTML = "";
    };
    const showList = () => {
      const ids = DB.suggest(db, input.value, p);
      ac.innerHTML = ids.map((id) => `<li><button type="button">${esc(db.P.name[id])}</button></li>`).join("");
      ac.hidden = !ids.length;
      return ids;
    };
    // "Did you mean?" takes the place of the input and stops the clock. The input keeps focus
    // underneath, so Enter says yes, a number picks from a list, and typing on starts a new guess.
    const form = document.getElementById("guess");
    let asked = [];
    let askedAt = 0;
    const ask = (ids) => {
      asked = ids;
      askedAt = Date.now();
      const ms = startPause();
      tick();
      const many = ids.length > 1;
      form.classList.add("asking");
      fb.classList.remove("shake");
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
    fb.addEventListener("pointerdown", (e) => { if (e.target.closest(".ask")) e.preventDefault(); }); // keep the keyboard up
    fb.addEventListener("click", (e) => {
      const b = e.target.closest(".ask button");
      if (!b) return;
      if (b.dataset.id) return playAsked(Number(b.dataset.id));
      unask();
      input.value = "";
      input.focus();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !asked.length) return;
      unask();
      input.value = "";
    });
    input.addEventListener("input", () => {
      const pick = asked.length > 1 && /^[1-9]$/.test(input.value) ? asked[input.value - 1] : undefined;
      if (pick !== undefined) return playAsked(pick);
      unask();
      showList();
    });
    ac.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the keyboard up on phones
    ac.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      input.value = b.textContent;
      submit(b.textContent);
      input.focus();
    });

    function submit(text) {
      // "sapp" + Enter plays the one name already showing in the list.
      const listed = [...ac.querySelectorAll("button")];
      if (listed.length === 1 && !text.includes(" ")) text = listed[0].textContent;
      closeList();
      const r = DB.judge(db, p, text);
      if (r.kind === "empty") return;
      if (r.kind === "ask") return ask(r.ids);
      if (r.kind === "hit") return finish({ kind: "hit", score: r.score, readAs: r.readAs, shared: r.sharedName });
      const readAs = r.readAs ? `Read as ${esc(r.readAs)}. ` : "";
      if (r.kind === "oneword") {
        const bonus = r.holders > 1 && !save.cur.bonus;
        if (bonus) {
          save.cur.bonus = true;
          save.cur.deadline += BONUS_MS;
          persist();
          tick();
        }
        flag(`<p class="fb-line">${r.holders > 1 ? `${fmt(r.holders)} players have that last name. Type the first name too.` : "Type a first and last name."}${bonus ? ` <b class="bonus">+5 seconds</b>` : ""}</p>`);
      } else if (r.kind === "nofit") {
        const shown = r.ids.slice(0, 2);
        flag(`<p class="fb-line"><span class="tag tag-real">Real player</span>${readAs}Doesn't fit this prompt.</p>
          ${shown.map((id) => `<p class="card"><b>${esc(db.P.name[id])}</b> ${esc(db.card(id))}</p>`).join("")}`);
        addMiss(r.readAs || text, "doesn't fit");
      } else {
        flag(`<p class="fb-line"><span class="tag tag-unknown">Not found</span>No NFL player by that name, even allowing for typos.</p>`);
        addMiss(text, "not found");
      }
      input.value = "";
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (asked.length) {
        // A double-tapped Enter is not an answer, and a list needs a pick.
        if (asked.length === 1 && Date.now() - askedAt >= 300) playAsked(asked[0]);
        return;
      }
      submit(input.value.trim());
    });
    document.getElementById("punt").addEventListener("click", () => finish({ kind: "punt" }));

    const tick = () => {
      const s = secondsLeft();
      const el = document.getElementById("clock");
      if (el) {
        el.textContent = clock(s);
        el.classList.toggle("late", s <= 10);
        el.classList.toggle("held", !!pause && pausedFor() < pause.ms);
      }
      if (s <= 0) timeUp();
    };
    // Time's up: a finished name still in the box counts.
    const timeUp = () => {
      const listed = [...ac.querySelectorAll("button")];
      const text = listed.length === 1 ? listed[0].textContent : input.value;
      const r = asked.length ? { kind: "time" } : DB.judge(db, p, text);
      if (r.kind === "hit") return finish({ kind: "hit", score: r.score, readAs: r.readAs, shared: r.sharedName });
      finish({ kind: "time" });
    };

    stopTimer();
    timer = setInterval(tick, 250);
  }
  function finish(result) {
    stopTimer();
    if (!save.cur) return;
    const idx = save.cur.idx;
    const s = result.score;
    save.plays[idx] = {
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
    persist();
    if (save.plays.length === PLAYS_PER_DAY) recordStreak();
    renderResult(idx);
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
            ${ex.map((id) => `<li><span class="nm">${esc(db.P.name[id])}</span><span class="dt">${esc(db.card(id))}</span></li>`).join("")}
            ${more > 0 ? `<li class="more">and ${fmt(more)} more</li>` : ""}
          </ul>`;
      })
      .join("");
  }

  function verdict(play) {
    if (play.out === "time") return { big: "Clock ran out", sub: "0 yds" };
    if (play.out === "punt") return { big: "Punt", sub: "0 yds" };
    const t = TIERS[play.tier];
    return { big: t.name, sub: `+${play.yards} yds${play.yards >= TD_YARDS ? " · Touchdown" : ""}` };
  }

  function renderResult(idx) {
    const p = prompts[idx];
    const play = save.plays[idx];
    const v = verdict(play);
    const last = idx === PLAYS_PER_DAY - 1;
    const td = play.yards >= TD_YARDS;
    const pickNotes = [];
    if (play.readAs) pickNotes.push("Spelling corrected.");
    if (play.shared) pickNotes.push("Several players share this name; it scores as the best known one who fits.");
    app.innerHTML = `
      ${scoreboard(idx, null)}
      ${fieldHTML()}
      <section class="result">
        <p class="verdict ${td ? "td" : ""} ${play.yards === 0 ? "zero" : ""}"><span class="v-big">${esc(v.big)}</span><span class="v-sub">${esc(v.sub)}</span></p>
        ${play.name ? `<p class="picked">${esc(play.name)} <span>${esc(db.card(play.id))}</span></p>` : ""}
        ${play.name ? `<p class="rankline">No. ${fmt(play.rank)} of ${fmt(play.of)} by fame${pickNotes.length ? `. ${esc(pickNotes.join(" "))}` : ""}</p>` : ""}
        <h2 class="prompt small">${esc(p.q)}</h2>
        <div class="board">${boardHTML(p, play)}</div>
        <button class="btn sticky" id="next">${last ? "Final score" : `Next play (${idx + 2} of ${PLAYS_PER_DAY})`}</button>
      </section>`;
    runBall(play.yards);
    const next = document.getElementById("next");
    next.addEventListener("click", () => (last ? renderFinal() : startPlay()));
    next.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- final

  function archiveHTML() {
    const items = [];
    for (let k = today; k >= Math.max(1, today - 13); k--) {
      const s = store.get(dayKey(k), null);
      const done = s && s.plays.length === PLAYS_PER_DAY;
      const status = done ? `${DB.summarize(s.plays).total} yds` : s && s.plays.length ? "In progress" : "Not played";
      items.push(`<li class="${k === n ? "here" : ""}"><a href="?n=${k}">No. ${k}</a><span>${esc(dateLabel(k, { weekday: "short", month: "short", day: "numeric" }))}</span><span>${status}</span></li>`);
    }
    return `<section class="archive"><h2>Archive</h2><ul>${items.join("")}</ul></section>`;
  }

  function renderFinal() {
    stopTimer();
    const s = DB.summarize(save.plays);
    const streak = store.get(STREAK_KEY, null);
    const url = `${location.origin}${location.pathname}?n=${n}`;
    const share = DB.shareText(n, save.plays, url);
    const rows = save.plays
      .map((play, i) => {
        const label = play.name || (play.out === "punt" ? "Punt" : "Clock ran out");
        return `<tr class="${play.yards >= TD_YARDS ? "td" : ""}">
          <td class="pn">${i + 1}</td>
          <td class="pq"><span class="pq-q">${esc(prompts[i].q)}</span><span class="pq-a">${esc(label)}</span></td>
          <td class="pbar"><i style="width:${(play.yards / TD_YARDS) * 100}%"></i></td>
          <td class="py">${play.yards}</td></tr>`;
      })
      .join("");

    app.innerHTML = `
      <section class="final">
        <p class="dateline">No. ${n} · ${esc(dateLabel(n, { weekday: "long", month: "long", day: "numeric" }))}</p>
        <p class="total"><span>${s.total}</span> yds</p>
        <p class="totals-sub">${s.touchdowns} TD · ${s.max} possible${
          streak && n === today && streak.last === n ? ` · streak ${streak.count}, best ${streak.best}` : ""
        }</p>
        <table class="drive"><caption>Drive chart</caption><tbody>${rows}</tbody></table>
        <div class="share">
          <pre id="share-text">${esc(share)}</pre>
          <button class="btn" id="share">Copy result</button>
        </div>
        <p class="countdown">Next puzzle in <span id="cd">${hms(DB.secondsToMidnightEastern())}</span></p>
        <details class="review"><summary>Review all seven boards</summary>
          ${prompts.map((p, i) => `<h2 class="prompt small">${i + 1}. ${esc(p.q)}</h2><div class="board">${boardHTML(p, save.plays[i])}</div>`).join("")}
        </details>
        ${archiveHTML()}
      </section>`;

    const btn = document.getElementById("share");
    btn.addEventListener("click", async () => {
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
      if (el) el.textContent = hms(DB.secondsToMidnightEastern());
    }, 1000);
  }

  // ---------------------------------------------------------------- boot

  if (save.plays.length >= PLAYS_PER_DAY) renderFinal();
  else if (save.cur && save.cur.idx === save.plays.length) renderPlay(); // reload mid-play: same clock keeps running
  else renderIntro();
})();
