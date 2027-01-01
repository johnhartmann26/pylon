const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../js/engine.js");
const P = require("../js/players-data.js");

const db = E.createDB(P);
const db15 = E.createDB(require("../js/players-data-15.js")); // the edition behind Nos. 8-15
const spec = (cat, id) => E.CATALOG[cat](db).find((s) => s.id === id);
const prompt = (cat, id) => E.buildPrompt(db, spec(cat, id));
const steelers = prompt("team", "team-PIT");
const ravens = prompt("team", "team-BAL");
const letterZ = prompt("letter", "letter-z");

test("data covers every era", () => {
  for (const name of ["Jim Brown", "Johnny Unitas", "Joe Montana", "Tom Brady", "Brandon Bolden", "Jaxson Dart"]) {
    assert.ok(db.byKey.has(E.nameKey(name)), `${name} missing`);
  }
  assert.ok(P.name.length > 30000);
});

test("franchise history follows the team, not the city", () => {
  const id = (name) => db.byKey.get(E.nameKey(name))[0];
  assert.deepEqual(db.teamsOf(id("Johnny Unitas")), ["IND", "LAC"]);
  assert.deepEqual(db.teamsOf(id("Warren Moon")).sort(), ["KC", "MIN", "SEA", "TEN"]);
  assert.ok(db.hasTeam(id("Ray Lewis"), "BAL"));
});

test("a fitting player is a hit with a pre-set score", () => {
  const r = E.judge(db, steelers, "Terry Bradshaw");
  assert.equal(r.kind, "hit");
  assert.ok(r.score.tier <= 2, `Bradshaw scored tier ${r.score.tier}`);
  const again = E.judge(db, steelers, "terry bradshaw");
  assert.deepEqual(again.score, r.score);
});

test("misses say whether the player is real", () => {
  const nofit = E.judge(db, ravens, "Terry Bradshaw");
  assert.equal(nofit.kind, "nofit");
  assert.equal(P.name[nofit.ids[0]], "Terry Bradshaw");

  const unknown = E.judge(db, ravens, "Zxqv Plorbington");
  assert.equal(unknown.kind, "unknown");

  const bare = E.judge(db, ravens, "Bradshaw"); // asks first, whether or not he fits
  assert.equal(bare.kind, "ask");
  assert.equal(P.name[bare.ids[0]], "Terry Bradshaw");
  assert.equal(E.judge(db, ravens, "  ").kind, "empty");
});

test("typos are forgiven, made-up names are not", () => {
  const lions = prompt("team", "team-DET");
  const cases = [
    [steelers, "Terry Bradshw", "Terry Bradshaw"],
    [steelers, "Tery Bradshw", "Terry Bradshaw"],
    [steelers, "Antonio Brwon", "Antonio Brown"],
    [prompt("team", "team-KC"), "Patrik Mahomes", "Patrick Mahomes"],
    [prompt("team", "team-CAR"), "Christian McCaffery", "Christian McCaffrey"],
    [prompt("team", "team-CIN"), "Jamar Chase", "Ja'Marr Chase"],
    [prompt("team", "team-DAL"), "Ezekial Elliot", "Ezekiel Elliott"],
    [prompt("team", "team-SF"), "Kyle Juszcyk", "Kyle Juszczyk"],
    [lions, "Amon Ra St Brown", "Amon-Ra St. Brown"],
  ];
  for (const [p, typed, real] of cases) {
    const r = E.judge(db, p, typed);
    assert.ok(r.kind === "hit" || r.kind === "ask", `${typed}: ${r.kind}`);
    assert.equal(P.name[r.kind === "hit" ? r.score.id : r.ids[0]], real, typed);
  }
  // A made-up surname doesn't drift onto a real player.
  const antonio = E.buildPrompt(db, E.CATALOG.people(db).find((s) => s.id === "named-antonio"));
  // Nor does a different first name with the right surname (a beta tester's "Robert Rodriguez").
  const anyone = prompt("team", "team-PIT");
  for (const id of db.byKey.get(E.nameKey("Ruben Rodriguez")) || []) {
    const r = E.judge(db, { ...anyone, valid: new Set([id]) }, "Robert Rodriguez");
    assert.ok(r.kind !== "hit" || E.nameKey(r.readAs || "Robert Rodriguez") === E.nameKey("Robert Rodriguez"), "Robert -> Ruben");
  }
  for (const typed of ["Antonio Bowl", "Antonio Zzz", "Antonio Smoth Jones"]) {
    assert.notEqual(E.judge(db, antonio, typed).kind, "hit", typed);
  }
});

test("nicknames fold to the same player", () => {
  const a = E.judge(db, ravens, "Ray Lewis");
  const b = E.judge(db, ravens, "Raymond Lewis");
  assert.equal(a.kind, "hit");
  assert.equal(b.kind, "hit");
  assert.equal(a.score.id, b.score.id);
});

test("a shared name scores as its best-known holder who fits", () => {
  const key = E.nameKey("Mike Williams");
  const holders = db.byKey.get(key);
  assert.ok(holders.length > 1);
  const r = E.judge(db, letterZ, "Mike Williams");
  assert.equal(r.kind, "nofit"); // no Z
  const team = prompt("team", "team-LAC");
  const hit = E.judge(db, team, "Mike Williams");
  assert.equal(hit.kind, "hit");
  assert.equal(hit.sharedName, true);
  const fitting = holders.filter((id) => db.hasTeam(id, "LAC"));
  assert.equal(hit.score.id, Math.min(...fitting));
});

test("more predicted guesses never means more yards", () => {
  for (const p of [steelers, letterZ, prompt("quirk", "animals")]) {
    const byWeight = [...p.answers].sort((x, y) => y.weight - x.weight);
    for (let i = 1; i < byWeight.length; i++) {
      const [hi, lo] = [byWeight[i - 1], byWeight[i]];
      assert.ok(lo.tier >= hi.tier || lo.fame > hi.fame, `${p.id}: ${P.name[lo.id]} outranks ${P.name[hi.id]}`);
    }
    assert.ok(p.counts[5] > 0 && p.answers.some((a) => a.tier <= 2), `${p.id} lacks a spread`);
  }
});

test("well-known names are never deep cuts, unknown names always are", () => {
  for (const p of [steelers, ravens, letterZ]) {
    for (const a of p.answers) {
      if (a.fame >= 200) assert.ok(a.tier <= 4, `${p.id}: ${P.name[a.id]} (fame ${a.fame}) is a deep ball`);
      if (a.fame < 100) assert.equal(a.tier, 5, `${p.id}: ${P.name[a.id]} (fame ${a.fame}) is not a deep ball`);
    }
  }
  assert.ok(E.judge(db, letterZ, "Zach Ertz").score.tier <= 3);
});

test("your examples: Richardson and Ferguson are not deep cuts", () => {
  const pair = prompt("teamMix", "pair-CLE-IND");
  assert.ok(E.judge(db, pair, "Trent Richardson").score.tier <= 2);
  const terry = prompt("people", "named-terrence");
  assert.ok(E.judge(db, terry, "Terrance Ferguson").score.tier <= 4);
  assert.equal(E.judge(db, prompt("team", "team-DEN"), "Von Miller").score.tier <= 3, true);
});

test("every catalog prompt has a usable pool", () => {
  for (const cat of ["letter", "team", "quirk", "era"]) {
    for (const s of E.CATALOG[cat](db)) {
      const p = E.buildPrompt(db, s);
      assert.ok(p.size >= 30 && p.counts[5] >= 5, `${s.id}: pool ${p.size}, deep ${p.counts[5]}`);
    }
  }
});

test("daily puzzles are deterministic, full and varied", () => {
  const a = E.puzzleFor(db, 12).map((p) => p.id);
  const b = E.puzzleFor(db, 12).map((p) => p.id);
  assert.deepEqual(a, b);
  for (let n = 1; n <= 60; n++) {
    const ids = E.puzzleFor(db, n).map((p) => p.id);
    assert.equal(ids.length, E.PLAYS_PER_DAY, `day ${n}`);
    assert.equal(new Set(ids).size, ids.length, `day ${n} repeats a prompt`);
  }
  // Rotating categories don't repeat on consecutive days.
  const quirks = (n) => E.puzzleFor(db, n).filter((p) => !/^(team|letter|teampos|pair|named|college|decade)/.test(p.id)).map((p) => p.id);
  for (let n = 1; n < 30; n++) for (const q of quirks(n)) assert.ok(!quirks(n + 1).includes(q), `${q} on days ${n} and ${n + 1}`);
});

test("no decade prompt before the 1990s from puzzle No. 15 on", () => {
  for (let n = 15; n <= 400; n++) {
    const puzzle = E.puzzleFor(db, n);
    assert.equal(puzzle.length, E.PLAYS_PER_DAY, `day ${n}`);
    for (const p of puzzle) assert.ok(!(p.decade < 1990), `day ${n}: ${p.q}`);
  }
  assert.ok(E.puzzleFor(db, 14).some((p) => p.id === "decade-1970-W"), "No. 14 stays as it was played");
});

test("calendar", () => {
  assert.equal(E.puzzleNumber(new Date("2026-12-15T17:00:00Z")), 1);
  assert.equal(E.puzzleNumber(new Date("2026-12-17T04:30:00Z")), 2);
  assert.equal(E.puzzleNumber(new Date("2026-12-17T05:30:00Z")), 3);
});

test("share text", () => {
  const plays = [{ yards: 80 }, { yards: 5 }, { yards: 0 }, { yards: 50 }, { yards: 15 }, { yards: 30 }, { yards: 80 }];
  assert.equal(E.shareText(3, plays, "https://x.test/?n=3"), "Deep Ball No. 3\n260 yds · 2 TD\n🏈⬜⬛🟩🟨🟧🏈\nhttps://x.test/?n=3");
});

test("legends link to Wikipedia even when names are spelled differently", () => {
  const fame = (name) => P.fame[Math.min(...db.byKey.get(E.nameKey(name)))];
  for (const name of ["Jim Thorpe", "Y.A. Tittle", "Too Tall Jones", "Night Train Lane", "Brett Favre"]) {
    assert.ok(fame(name) > 0, `${name} has no fame score`);
  }
});

test("nicknames resolve, including one-word ones", () => {
  const who = (input) => {
    const ids = db.byKey.get(E.nameKey(input));
    return ids ? P.name[Math.min(...ids)] : null;
  };
  assert.equal(who("Sweetness"), "Walter Payton");
  assert.equal(who("Megatron"), "Calvin Johnson");
  assert.equal(who("Mean Joe Greene"), "Joe Greene");
  assert.equal(who("Beast Mode"), "Marshawn Lynch");
  assert.equal(E.judge(db, steelers, "Mean Joe Greene").kind, "hit");
  assert.equal(E.judge(db, steelers, "Greene").kind, "ask");
});

test("the how-to-play example lands one name in each tier", () => {
  const ex = E.INTRO_EXAMPLE;
  const p = E.buildPrompt(db, E.CATALOG.team(db).find((s) => s.id === `team-${ex.team}`));
  ex.names.forEach((name, i) => {
    const r = E.judge(db, p, name);
    assert.equal(r.kind, "hit", name);
    assert.equal(r.score.tier, i + 1, `${name} is ${r.score.tierName}`);
  });
});

// First-name prompts, from the daily catalog and the themes.
const firstNamePrompts = () => {
  const all = [...E.CATALOG.people(db), ...E.THEMES.flatMap((_, i) => E.puzzleFor(db, E.themeDay(i)))];
  return [...new Map(all.filter((s) => s.id.startsWith("named-")).map((s) => [s.id, s])).values()];
};

test("a first name alone never answers a first-name prompt", () => {
  for (const s of firstNamePrompts()) {
    const m = s.q.match(/named (\w+)/);
    if (!m) continue;
    const p = E.buildPrompt(db, s);
    assert.notEqual(E.judge(db, p, m[1]).kind, "hit", m[1]);
  }
});

// No first-name prompt can be browsed: a first name plus one or two letters never turns up a fit.
// Slow, so it is cut into independent quarters that can run side by side.
function browseCheck(part) {
  for (const s of firstNamePrompts().filter((_, i) => i % 4 === part)) {
    const n = s.q.match(/named (\w+)/)[1];
    const p = E.buildPrompt(db, s);
    for (const c of "abcdefghijklmnopqrstuvwxyz") {
      for (const q of [`${n} ${c}`, `${n} ${c}a`, `${n} ${c}o`]) {
        if (db.byKey.has(E.nameKey(q))) continue; // a real name or nickname ("Jimmy G"), typed in full
        const r = E.judge(db, p, q);
        assert.ok(r.kind !== "hit" && !(r.ids || []).some((id) => p.valid.has(id)), `${q}: ${r.kind}`);
      }
    }
  }
}
test("first names cannot be browsed, part 1", () => browseCheck(0));
test("first names cannot be browsed, part 2", () => browseCheck(1));
test("first names cannot be browsed, part 3", () => browseCheck(2));
test("first names cannot be browsed, part 4", () => browseCheck(3));

test("a last name on its own offers the known players, never answers to fish for", () => {
  const offered = (q, p = prompt("letter", "letter-w")) => { const r = E.judge(db, p, q); return r.kind === "ask" ? r.ids : []; };
  const names = (q, p) => offered(q, p).map((id) => P.name[id]);
  assert.deepEqual(names("sapp"), ["Warren Sapp"]);
  assert.deepEqual(names("sap"), [], "the surname has to be complete");
  assert.deepEqual(names("polamolu"), ["Troy Polamalu"], "long surnames get one letter of slack");
  assert.deepEqual(names("manning"), ["Peyton Manning", "Eli Manning", "Archie Manning"]);
  assert.equal(names("rice")[0], "Jerry Rice");
  assert.equal(names("st. brown")[0], "Amon-Ra St. Brown");
  for (const common of ["smith", "brown", "johnson", "williams"]) assert.deepEqual(names(common), [], common);

  // Nobody offered from a bare surname can be a deep ball, whatever the prompt.
  const w = prompt("letter", "letter-w");
  for (const k of [...db.byLast.keys()].filter((_, i) => i % 40 === 0)) {
    for (const id of offered(k, w)) assert.ok(P.fame[id] >= 200, `${k}: ${P.name[id]}`);
  }

  // Prompts about the last name itself get no surname help.
  for (const id of ["animals", "colors", "occupations", "presidents", "mc", "short"]) {
    const p = prompt("quirk", id);
    for (const w of ["swift", "crane", "gold", "butler", "hoover", "mccaffrey", "suh"]) {
      assert.deepEqual(offered(w, p), [], `${id}: ${w}`);
    }
  }

  // On "named X" prompts, typing X never offers someone who fits.
  for (const s of E.CATALOG.people(db).filter((x) => x.id.startsWith("named-"))) {
    const word = s.q.match(/named (\w+)/)[1];
    const p = E.buildPrompt(db, s);
    assert.ok(!offered(word, p).some((id) => p.valid.has(id)), word);
  }
});

test("a bare surname is never scored as an obscure player", () => {
  const w = prompt("letter", "letter-w");
  const notScored = (p, q) => {
    const r = E.judge(db, p, q);
    assert.ok(r.kind === "oneword" || r.kind === "ask", `${q}: ${r.kind}`);
    for (const id of r.ids || []) assert.ok(P.fame[id] >= 200, `${q} offers ${P.name[id]}`);
  };
  for (const q of ["ward", "walker", "warren", "goldberg", "louallen"]) notScored(w, q);
  notScored(prompt("letter", "letter-k"), "king");
  notScored(prompt("letter", "letter-b"), "bradford");
  assert.equal(E.judge(db, prompt("team", "team-DET"), "megatron").kind, "hit");
});

test("one letter off plays; further off asks who was meant", () => {
  const w = prompt("letter", "letter-w");
  const asked = (q, p = w) => { const r = E.judge(db, p, q); return r.kind === "ask" ? r.ids.map((id) => P.name[id]) : r.kind; };
  assert.equal(E.judge(db, prompt("team", "team-CLE"), "Baker Mayfeld").kind, "hit");
  for (const [q, real] of [["Emit Smith", "Emmitt Smith"], ["Ezekial Elliot", "Ezekiel Elliott"], ["farve", "Brett Favre"],
    ["Ndamakong Soo", "Ndamukong Suh"], ["TJ Houshmanzada", "T.J. Houshmandzadeh"], ["Marcus Sapp", "Warren Sapp"],
    ["capernick", "Colin Kaepernick"], ["Brian Urlaker", "Brian Urlacher"]]) {
    assert.equal(asked(q)[0], real, q);
  }
  for (const junk of ["Robert Rodriguez", "John Zzyzx", "asdf ghjk", "Joe Biden", "Tua", "antonio", "smith"]) {
    assert.ok(typeof asked(junk) === "string", `${junk}: ${asked(junk)}`);
  }
  // The question about the surname itself is not answered by asking.
  assert.equal(asked("John Swift", prompt("quirk", "animals")), "unknown");
  // "Did you mean" can't be used to browse a first name: common surnames rarely turn up someone who fits.
  const ant = E.buildPrompt(db, E.CATALOG.people(db).find((s) => s.id === "named-antonio"));
  const common = [...db.byLast].filter(([, v]) => v.length > 25).map(([k]) => k);
  const leaks = common.filter((l) => { const r = E.judge(db, ant, `Antonio ${l}`); return r.kind === "ask" && r.ids.some((id) => ant.valid.has(id)); });
  assert.ok(leaks.length <= common.length * 0.05, leaks.join(", "));
  // Every offered name can be played as written.
  for (const q of ["farve", "Emit Smith", "TJ Houshmanzada", "Marcus Sapp"]) {
    for (const id of E.judge(db, w, q).ids) assert.ok(["hit", "nofit"].includes(E.judge(db, w, P.name[id]).kind), P.name[id]);
  }
});

test("a little-known sound-alike asks about the famous one", () => {
  const raiders = prompt("team", "team-LV");
  const hit = E.judge(db, raiders, "Derek Car");
  assert.equal(hit.kind, "hit");
  assert.equal(P.name[hit.score.id], "Derek Carr");
  for (const typed of ["Derrick Car", "Derrick Carr", "Derick Carr", "Derreck Carr"]) {
    for (const p of [raiders, ravens]) { // whether or not he fits: the question is no hint
      const r = E.judge(db, p, typed);
      assert.equal(r.kind, "ask", `${typed}, ${p.id}`);
      assert.ok(r.ids.some((id) => P.name[id] === "Derek Carr"), typed);
    }
  }
  // The 1991 Ram himself still counts where he fits.
  const rams = E.judge(db, prompt("team", "team-LAR"), "Derrick Carr");
  assert.equal(rams.kind, "hit");
  assert.equal(P.name[rams.score.id], "Derrick Carr");
  // On the bonus play it asks instead of spending the one guess.
  const bonus = E.bonusPrompt(db, E.puzzleFor(db, 18));
  assert.equal(E.judge(db, bonus, "Derrick Carr").kind, "ask");
  assert.equal(E.judge(db, bonus, "Derek Carr").kind, "nofit");
});

test("a rare last name plays when it is clear who is meant, but never for a deep ball", () => {
  const both = prompt("teamMix", "pair-LAC-MIA");
  const r = E.judge(db, both, "ingold");
  assert.equal(r.kind, "hit");
  assert.equal(P.name[r.score.id], "Alec Ingold");
  assert.deepEqual(r.score, E.judge(db, both, "Alec Ingold").score);
  assert.notEqual(E.judge(db, steelers, "ingold").kind, "hit", "he never played there");
  assert.equal(P.name[E.judge(db, prompt("letter", "letter-v"), "favre").score.id], "Brett Favre");

});

// Every surname in the game against five prompts. Slow, so it is cut into independent eighths.
const SURNAME_PARTS = 8;
function surnameCheck(part) {
  const surnames = [...db.byLast.keys()].filter((_, i) => i % SURNAME_PARTS === part);
  for (const p of [prompt("teamMix", "pair-LAC-MIA"), letterZ, steelers, prompt("letter", "letter-u"), prompt("quirk", "initials")]) {
    for (const k of surnames) {
      if (db.byKey.has(k) || !db.byLast.get(k).some((id) => p.valid.has(id))) continue;
      if (db.byLast.get(k).length > 5) continue;
      const hit = E.judge(db, p, k);
      if (hit.kind === "hit") assert.ok(hit.score.tier < 5, `${p.id}: ${k} is a deep ball`);
    }
  }
}
for (let part = 0; part < SURNAME_PARTS; part++) test(`no last name alone scores a deep ball, part ${part + 1}`, () => surnameCheck(part));

test("daily themes: one famous player fits every prompt, and only he does", () => {
  E.THEMES.forEach((theme, i) => {
    const n = E.themeDay(i);
    assert.equal(E.themeFor(n), theme);
    const puzzle = E.puzzleFor(db, n);
    const { anchor } = puzzle[0];
    assert.equal(P.name[anchor], theme.player);
    assert.equal(new Set(theme.prompts).size, E.PLAYS_PER_DAY, theme.player);
    assert.deepEqual(puzzle.map((p) => p.id), theme.prompts);
    for (const p of puzzle) {
      const r = E.judge(db, p, theme.player);
      assert.equal(r.kind, "hit", `${theme.player}: ${p.q}`);
      assert.equal(r.score.id, anchor);
      if (!E.earlyCall(n)) assert.equal(r.score.tier, 1, `${theme.player}: ${p.q}`);
      else assert.deepEqual(r.score, E.scoreOf(db, E.buildPrompt(db, E.themeSpecs(db).get(p.id)), anchor), "he scores like anyone else");
      assert.ok(p.size >= 30 && p.counts[5] >= 15, `${p.id}: ${p.size} answers, ${p.counts[5]} deep`);
      assert.equal(p.counts.reduce((a, b) => a + b), p.size);
      assert.ok(!(p.decade < 1990), p.q);
    }
    assert.deepEqual([...puzzle[0].valid].filter((id) => puzzle.every((p) => p.valid.has(id))), [anchor], theme.player);
  });
  assert.equal(new Set(E.THEMES.map((t) => t.player)).size, E.THEMES.length);
});

test("from No. 18 every day has a theme, and no prompt returns within nine days", () => {
  for (let n = 1; n <= 500; n++) assert.equal(Boolean(E.themeFor(n)), n === 16 || n >= 18, `No. ${n}`);
  assert.equal(E.easternDate(E.dateForPuzzle(18)), "2027-01-01");
  assert.equal(E.themeFor(18 + E.THEMES.length - 1), E.THEMES[0], "starts over after the last");
  const last = new Map();
  for (let n = 16; n <= E.themeDay(E.THEMES.length - 1); n++) {
    for (const { id } of E.puzzleFor(db, n)) {
      assert.ok(!last.has(id) || n - last.get(id) > 9, `${id} on days ${last.get(id)} and ${n}`);
      last.set(id, n);
    }
  }
});

test("from No. 19 the clues hone in on the player instead of giving him away", () => {
  const known = P.fame.map((f, id) => (f >= 300 ? id : -1)).filter((id) => id >= 0);
  const logs = Array(7).fill(0);
  let days = 0;
  E.THEMES.forEach((theme, i) => {
    const n = E.themeDay(i);
    if (!E.earlyCall(n)) return;
    days++;
    let left = known;
    E.puzzleFor(db, n).forEach((p, k) => {
      left = left.filter((id) => p.valid.has(id));
      logs[k] += Math.log2(left.length);
      if (k === 0) assert.ok(left.length >= 50, `No. ${n}, ${theme.player}: ${left.length} left after one clue`);
      if (k === 1) assert.ok(left.length >= 10, `No. ${n}, ${theme.player}: ${left.length} left after two clues`);
    });
  });
  const typical = logs.map((l) => 2 ** (l / days));
  assert.ok(typical[0] > 200 && typical[1] > 60 && typical[2] > 18 && typical[3] > 5, typical.map((x) => x.toFixed(1)).join(" "));
});

test("most players to guess are recent", () => {
  const upcoming = E.THEMES.filter((_, i) => E.earlyCall(E.themeDay(i)));
  const recent = upcoming.filter((t) => P.y1[db.byKey.get(E.nameKey(t.player))[0]] >= 2018);
  assert.ok(recent.length >= upcoming.length * 0.9, `${recent.length} of ${upcoming.length}`);
});

test("on a themed puzzle everyone but the theme player counts once, and from No. 19 he does too", () => {
  const [, byDecade, , , , atTB, atNE] = E.puzzleFor(db, 16);
  const brady = E.judge(db, atTB, "Tom Brady").score.id;
  const gronk = E.judge(db, atTB, "Rob Gronkowski").score.id;
  assert.equal(E.judge(db, atNE, "Tom Brady", [brady, brady]).kind, "hit");
  assert.equal(E.judge(db, byDecade, "Tom Brady", [brady]).kind, "hit");
  assert.equal(E.judge(db, atNE, "Rob Gronkowski", [brady]).kind, "hit");
  assert.deepEqual(E.judge(db, atNE, "Rob Gronkowski", [gronk]), { kind: "used", id: gronk });
  // From No. 19 he counts once too, so playing him twice doesn't show who he is.
  const kelce = E.puzzleFor(db, 19);
  const id = kelce[0].anchor;
  assert.equal(E.judge(db, kelce[1], "Travis Kelce").kind, "hit");
  assert.deepEqual(E.judge(db, kelce[1], "Travis Kelce", [id]), { kind: "used", id });
  // Ordinary puzzles are unchanged: a name can come up twice.
  assert.equal(E.judge(db, prompt("team", "team-NE"), "Rob Gronkowski", [gronk]).kind, "hit");
});

test("the bonus play takes the theme player and nobody else", () => {
  E.THEMES.forEach((theme, i) => {
    const bonus = E.bonusPrompt(db, E.puzzleFor(db, E.themeDay(i)));
    assert.equal(E.judge(db, bonus, theme.player).kind, "hit", theme.player);
    const other = theme.player === "Eli Manning" ? "Joe Montana" : "Eli Manning";
    assert.equal(E.judge(db, bonus, other).kind, "nofit");
  });
  const plays = Array.from({ length: 7 }, () => ({ yards: 5 }));
  assert.equal(E.summarize(plays, { yards: 50 }).total, 85);
  assert.equal(E.summarize(plays, { yards: 50 }).max, 610);
  assert.equal(E.summarize(plays).max, 560);
  assert.equal(E.shareText(20, plays, "", { yards: 50 }), "Deep Ball No. 20\n85 yds · 0 TD\n⬜⬜⬜⬜⬜⬜⬜ ⭐");
  assert.equal(E.shareText(20, plays, "", { yards: 0 }), "Deep Ball No. 20\n35 yds · 0 TD\n⬜⬜⬜⬜⬜⬜⬜ ⬛");
});

test("a wrong bonus guess reads the same as a right one until it is played", () => {
  // No. 19 is Travis Kelce. Before, "Kelce" won outright and any other last name was a free miss.
  const bonus = E.bonusPrompt(db, E.puzzleFor(db, 19));
  const other = E.bonusPrompt(db, E.puzzleFor(db, 20));
  for (const text of ["Kelce", "Kelcie", "Brady", "Gronkowski", "Polamalu", "Strahan", "Smith", "Zzyzx Qqq"]) {
    const [a, b] = [bonus, other].map((p) => E.judge(db, p, text));
    const played = (r) => (["hit", "nofit"].includes(r.kind) ? "played" : JSON.stringify(r));
    assert.equal(played(a), played(b), text);
  }
  assert.equal(E.judge(db, bonus, "Jason Kelce").kind, "nofit");
  assert.equal(E.judge(db, bonus, "Travis Kelcee").kind, "hit");
});

test("from No. 19 the bonus guess can come early, for more yards", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((k) => E.callYards(19, k)), [200, 150, 100, 75, 50, 50, 50]);
  assert.deepEqual([16, 18].map((n) => [E.earlyCall(n), E.callYards(n, 7)]), [[false, 50], [false, 50]]);
  const plays = Array.from({ length: 7 }, () => ({ yards: 5 }));
  assert.equal(E.shareText(20, plays, "", { yards: 150, after: 2 }), "Deep Ball No. 20\n185 yds · 0 TD\n⬜⬜⬜⬜⬜⬜⬜ ⭐ after play 2");
  assert.ok(E.shareText(20, plays, "", { yards: 50, after: 7 }).endsWith("⬜ ⭐"));
  assert.ok(E.shareText(20, plays, "", { yards: 0, after: 2 }).endsWith("⬜ ⬛"));
  assert.equal(E.summarize(plays, { yards: 150, after: 2 }, 200).max, 760);
});

test("players get harder from Monday to Saturday", () => {
  const byWeekday = [4, 1, 2, 3, 4, 5, 6]; // Sunday first
  E.THEMES.forEach((theme, i) => {
    const n = E.themeDay(i);
    if (n < E.WEEKLY_LEVELS) return assert.equal(theme.level, undefined);
    assert.equal(theme.level, byWeekday[E.dateForPuzzle(n).getUTCDay()], `No. ${n}, ${theme.player}`);
  });
  assert.equal(E.dateForPuzzle(E.WEEKLY_LEVELS).getUTCDay(), 1);
});

test("a school has one name, and transfers count for each of theirs", () => {
  const college = (id) => E.buildPrompt(db, E.CATALOG.people(db).find((s) => s.id === `college-${id}`));
  const fits = [["lsu", "Joe Burrow"], ["lsu", "Justin Jefferson"], ["lsu", "Ja'Marr Chase"], ["lsu", "Odell Beckham Jr."], ["miami", "Devin Hester"],
    ["ohio-state", "Joe Burrow"], ["alabama", "Jalen Hurts"], ["oklahoma", "Jalen Hurts"], ["florida", "Cam Newton"], ["wisconsin", "Russell Wilson"], ["texas-a-and-m", "Kyler Murray"]];
  for (const [school, name] of fits) assert.equal(E.judge(db, college(school), name).kind, "hit", `${name}: ${school}`);
  assert.equal(E.judge(db, college("michigan"), "Joe Burrow").kind, "nofit");
  assert.deepEqual(P.colleges.filter((c) => /;|&amp;|^(NA|Unknown|No College|)$/.test(c)), []);
  assert.equal(new Set(P.colleges).size, P.colleges.length);
});

test("a data update leaves the puzzles already played alone", () => {
  // No. 15, December 29, on the data it launched with.
  const puzzle = E.puzzleFor(db15, 15);
  assert.deepEqual(puzzle.map((p) => `${p.id}:${p.size}:${p.counts[5]}`), ["pair-MIN-NYG:120:87", "college-syracuse:140:87", "team-WAS:2267:1928", "letter-q:443:372", "presidents:1166:995", "decade-1990-D:722:582", "initials-K:68:50"]);
});

test("combine prompts judge by the number and show it", () => {
  const cases = [["fast", "DK Metcalf", "Tom Brady", "ran a 5.28"], ["strong", "Aaron Donald", "Christian McCaffrey", "10 bench reps"],
    ["slow-qb", "Tom Brady", "Mike Vick", "ran a 4.33"], ["vertical", "Saquon Barkley", "Tom Brady", "24.5-inch vertical"],
    ["slow-wr", "Cooper Kupp", "Randy Moss", "no 40 time on record"], ["broad", "Derrick Henry", "Tom Brady", "8'3\" broad jump"]];
  for (const [id, fits, misses, fact] of cases) {
    const p = prompt("combine", `combine-${id}`);
    assert.equal(E.judge(db, p, fits).kind, "hit", `${fits}: ${p.q}`);
    const r = E.judge(db, p, misses);
    assert.equal(r.kind, "nofit", `${misses}: ${p.q}`);
    assert.ok(db.card(r.ids[0], p).endsWith(` · ${fact}`), db.card(r.ids[0], p));
  }
  // Players who share a name keep their own numbers.
  const forty = (name, pos) => db.byKey.get(E.nameKey(name)).filter((id) => P.pos[id] === pos).map((id) => (P.combine[id] || [0])[0]);
  assert.ok(!forty("Lamar Jackson", "Q")[0], "the QB never ran; the Nebraska CB did");
  assert.ok(forty("Jared Allen", "D").includes(4.72));
});

test("no puzzle before No. 17 has a combine prompt", () => {
  const combine = (n) => E.puzzleFor(n <= 15 ? db15 : db, n).filter((p) => p.id.startsWith("combine-"));
  for (let n = 1; n <= 16; n++) assert.deepEqual(combine(n), []);
  assert.equal(combine(17).length, 1);
});
