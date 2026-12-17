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
    const rows = TIERS.filter(Boolean)
      .slice()
      .reverse()
      .map((t) => `<tr><th>${t.name}</th><td>${t.yards} yds${t.yards >= TD_YARDS ? " · touchdown" : ""}</td></tr>`)
      .join("");
    app.innerHTML = `
      <section class="intro">
        <p class="dateline">${esc(dateLabel(n, { weekday: "long", month: "long", day: "numeric", year: "numeric" }))}</p>
        <ol class="rules">
          <li>Seven prompts, ${PLAY_SECONDS} seconds each. Most have hundreds of right answers. Name one player who fits.</li>
          <li>Every player is scored before kickoff by how well known he is. The more obscure your answer, the farther the ball goes.</li>
          <li>Start typing and pick from the list, or type the full name. The list shows every player, not just the ones who fit.</li>
          <li>A miss tells you why: a real player who doesn't fit, or a name not in the records.</li>
          <li>After each play you see the famous answers in every tier and where yours ranked.</li>
        </ol>
        <table class="tiers"><caption>Yardage</caption><tbody>${rows}</tbody></table>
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

  const secondsLeft = () => Math.max(0, Math.ceil((save.cur.deadline - Date.now()) / 1000));

  function renderPlay() {
    const { idx } = save.cur;
    const p = prompts[idx];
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
          <input id="g" name="g" type="text" autocapitalize="words" spellcheck="false" enterkeyhint="go" placeholder="Type a name"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="ac">
          <button class="btn" type="submit">Snap</button>
          <ul class="ac" id="ac" role="listbox" aria-label="Players" hidden></ul>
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

    // Name search: matching players from the whole database, best known first. Tap one to snap it.
    const ac = document.getElementById("ac");
    let matches = [];
    let active = -1;
    const closeList = () => {
      matches = [];
      active = -1;
      ac.hidden = true;
      ac.innerHTML = "";
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    };
    const paintList = () => {
      ac.innerHTML = matches
        .map((id, i) => `<li role="option" id="ac-${i}" data-i="${i}" aria-selected="${i === active}">${esc(db.P.name[id])}</li>`)
        .join("");
      ac.hidden = !matches.length;
      input.setAttribute("aria-expanded", String(!!matches.length));
      if (active >= 0) input.setAttribute("aria-activedescendant", `ac-${active}`);
      else input.removeAttribute("aria-activedescendant");
    };
    input.addEventListener("input", () => {
      matches = DB.search(db, input.value);
      active = -1;
      paintList();
    });
    input.addEventListener("keydown", (e) => {
      if (!matches.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        active = ((active + 1 + step + matches.length + 1) % (matches.length + 1)) - 1; // -1 = back to the typed text
        paintList();
      } else if (e.key === "Escape") {
        closeList();
      }
    });
    input.addEventListener("blur", () => setTimeout(closeList, 150));
    ac.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the keyboard up on phones
    ac.addEventListener("click", (e) => {
      const li = e.target.closest("li");
      if (!li) return;
      const name = db.P.name[matches[Number(li.dataset.i)]];
      input.value = name;
      submit(name);
      input.focus();
    });

    function submit(text) {
      closeList();
      const r = DB.judge(db, p, text);
      if (r.kind === "empty") return;
      if (r.kind === "hit") return finish({ kind: "hit", score: r.score, readAs: r.readAs, shared: r.sharedName });
      const readAs = r.readAs ? `Read as ${esc(r.readAs)}. ` : "";
      if (r.kind === "oneword") {
        flag(`<p class="fb-line">Add a first name. A last name alone matches too many players.</p>`);
      } else if (r.kind === "nofit") {
        const shown = r.ids.slice(0, 2);
        flag(`<p class="fb-line"><span class="tag tag-real">Real player</span>${readAs}Doesn't fit this prompt.</p>
          ${shown.map((id) => `<p class="card"><b>${esc(db.P.name[id])}</b> ${esc(db.card(id))}</p>`).join("")}`);
        addMiss(r.readAs || text, "doesn't fit");
      } else {
        const sugg = r.suggestions.length
          ? `<p class="sugg">Did you mean ${r.suggestions.map((s) => `<button type="button" class="sugg-btn">${esc(s)}</button>`).join(" ")}</p>`
          : "";
        flag(`<p class="fb-line"><span class="tag tag-unknown">Not found</span>No NFL player by that name in the records. Check the spelling.</p>${sugg}`);
        addMiss(text, "not found");
        fb.querySelectorAll(".sugg-btn").forEach((b) =>
          b.addEventListener("click", () => {
            input.value = b.textContent;
            submit(b.textContent);
          })
        );
      }
      input.select();
    }

    document.getElementById("guess").addEventListener("submit", (e) => {
      e.preventDefault();
      submit(active >= 0 ? db.P.name[matches[active]] : input.value.trim());
    });
    document.getElementById("punt").addEventListener("click", () => finish({ kind: "punt" }));

    stopTimer();
    timer = setInterval(() => {
      const s = secondsLeft();
      const el = document.getElementById("clock");
      if (el) {
        el.textContent = clock(s);
        el.classList.toggle("late", s <= 10);
      }
      if (s <= 0) finish({ kind: "time" });
    }, 250);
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
