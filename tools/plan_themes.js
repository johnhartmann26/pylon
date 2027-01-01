// Plans the themed puzzles: picks seven prompts for each player and orders them so they hone in.
//   node tools/plan_themes.js            prints theme lines for js/themes.js and how fast each gives its player away
// Edit CAST below first. The day a player lands on follows from his level and the order he is listed in.
//
// "Left" after k clues is how many well-known players (fame 300+) still fit every clue so far. The plan aims
// for TARGET, counts being too revealing twice as bad as being too vague, and keeps any prompt from
// returning within GAP days.
const E = require("../js/engine.js");
const P = require("../js/players-data.js");

const GAP = 9;
const KNOWN = 300;
const TARGET = [300, 110, 45, 18, 7, 2.5, 1];
const FIRST_DAY = 19;
const LEVEL_BY_WEEKDAY = [4, 1, 2, 3, 4, 5, 6]; // Sunday first, as in themes.js

// Hand-picked, by how hard he is to name for someone who came to football recently. Mostly current players
// or ones who retired within a few years; the few older ones are famous off the field too.
const CAST = {
  opening: ["Travis Kelce", "George Kittle"], // Nos. 19 and 20, before levels start
  1: "Patrick Mahomes, Josh Allen, Aaron Rodgers, Jalen Hurts, Lamar Jackson, Saquon Barkley, Joe Burrow, Christian McCaffrey, Rob Gronkowski, Dak Prescott, Jason Kelce, Justin Jefferson, Russell Wilson, Derrick Henry, Peyton Manning, Tyreek Hill, Brock Purdy, Eli Manning, Odell Beckham Jr., J.J. Watt, Drew Brees",
  2: "Ja'Marr Chase, Baker Mayfield, Matthew Stafford, Myles Garrett, Caleb Williams, Tony Romo, T.J. Watt, Jared Goff, Travis Hunter, CeeDee Lamb, Kirk Cousins, Michael Strahan, Justin Herbert, Micah Parsons, Cam Newton, Jayden Daniels, Nick Bosa, Tim Tebow, Trevor Lawrence, Aaron Donald, Ben Roethlisberger",
  3: "Davante Adams, Drake Maye, Stefon Diggs, Julian Edelman, C.J. Stroud, A.J. Brown, Von Miller, Tua Tagovailoa, Puka Nacua, Deion Sanders, Jonathan Taylor, Kyler Murray, Mike Evans, Ezekiel Elliott, Amon-Ra St. Brown, Jordan Love, DeAndre Hopkins, Marshawn Lynch, Cooper Kupp, Justin Fields, DK Metcalf",
  4: "Sam Darnold, Bijan Robinson, Alvin Kamara, Bo Nix, Joe Flacco, Jahmyr Gibbs, Jalen Ramsey, Larry Fitzgerald, Shedeur Sanders, Josh Jacobs, Deebo Samuel Sr., Khalil Mack, Daniel Jones, Brock Bowers, Richard Sherman, Jaxon Smith-Njigba, Jameis Winston, Aidan Hutchinson, Philip Rivers, DeVonta Smith, Geno Smith, Maxx Crosby, Julio Jones, Tee Higgins, Mac Jones, Chris Jones, Adrian Peterson, Jaylen Waddle, Jimmy Garoppolo, Sauce Gardner, Mark Andrews, Matt Ryan, Keenan Allen, Cam Skattebo, Joey Bosa, Garrett Wilson, Derek Carr, Luke Kuechly, Malik Nabers, Andrew Luck, Bryce Young",
  5: "Kenneth Walker III, Zach Ertz, George Pickens, Nick Foles, Fred Warner, Najee Harris, Terry McLaurin, Carson Wentz, Trey McBride, James Cook, Todd Gurley, Derwin James, Nico Collins, Marcus Mariota, JuJu Smith-Schuster, Aaron Jones, Ndamukong Suh, Ryan Fitzpatrick, Brandon Aiyuk, Trevon Diggs",
  6: "Tyrann Mathieu, Andy Dalton, Bobby Wagner, Amari Cooper, Cameron Jordan, Mark Ingram, Gardner Minshew, Minkah Fitzpatrick, Chris Godwin Jr., Tyrod Taylor, Calais Campbell, Greg Olsen, Danielle Hunter, Courtland Sutton, Patrick Peterson, LeSean McCoy, Austin Ekeler, Budda Baker, Jadeveon Clowney, Adam Thielen",
};

const db = E.createDB(P);
const specs = E.themeSpecs(db);
const known = P.fame.map((f, i) => (f >= KNOWN ? i : -1)).filter((i) => i >= 0);

const queue = Object.fromEntries(Object.entries(CAST).map(([k, v]) => [k, typeof v === "string" ? v.split(", ") : [...v]]));
const days = [];
for (let n = FIRST_DAY; ; n++) {
  const level = n < E.WEEKLY_LEVELS ? undefined : LEVEL_BY_WEEKDAY[E.dateForPuzzle(n).getUTCDay()];
  const player = queue[level || "opening"].shift();
  if (!player) break;
  days.push({ n, level, player });
}
const spare = Object.values(queue).flat();
if (spare.length) console.error("No day left for:", spare.join(", "));

// Families that would repeat themselves within one puzzle.
const family = (id) => (id.startsWith("letter") ? "letter" : /^(first|last|initials|named|short|long|length|suffix|mc|presidents|colors|occupations|animals)\b/.test(id) ? "name" : /^(decade|side|rookie|debut|active)-/.test(id) ? "era" : id.startsWith("combine") ? "combine"
  : /^(seasons|longevity|franchises|onefranchise|journeyman)/.test(id) ? "career" : id.split("-")[0]);
const MOST = { name: 2, era: 2, teampos: 2 }; // one each of the rest

const prompts = new Map();
const prompt = (id) => {
  if (!prompts.has(id)) {
    const p = E.buildPrompt(db, specs.get(id));
    prompts.set(id, { id, p, ok: p.size >= 30 && p.counts[5] >= 20, fits: new Set(known.filter((i) => p.valid.has(i))) });
  }
  return prompts.get(id);
};

// Last names the surname rule files differently from how people read them.
const ODD_SURNAME = /[- ](St\.|Smith)|St\. |-(Njigba|Schuster)/;
function optionsFor(player) {
  const ids = db.byKey.get(E.nameKey(player));
  if (!ids) throw new Error(`No player called ${player}`);
  const a = Math.min(...ids);
  const out = [];
  for (const s of specs.values()) {
    if (!s.test(db, a) || s.decade < 1990 || s.id === "specialists" || s.id === "one-season" || s.id === "hyphen") continue;
    if (ODD_SURNAME.test(player) && /^(last|initials)/.test(s.id)) continue;
    const o = prompt(s.id);
    if (o.ok) out.push(o);
  }
  return { a, out };
}

const lg = Math.log2;
const cost = (left, k) => { const d = lg(Math.max(left, 1)) - lg(TARGET[k]); return (d < 0 ? 2 : 1) * d * d * (k < 3 ? 1.5 : 1); };

// "Has a J in his name" says nothing next to "first name starts with J".
const sameLetter = (a, b) => { const m = a.match(/^letter-(.)$/); return Boolean(m) && new RegExp(`^(first|last|initials)-${m[1]}$`, "i").test(b); };

const teamsIn = (id) => (/^(team|teampos|pair)-/.test(id) ? id.split("-").slice(1).filter((t) => P.franchises.includes(t)) : []);
const byPosition = (id) => /^(teampos|decade)-/.test(id) || /^combine-slow-/.test(id);
// Variety: no team in more than two prompts, no more than three about his position.
function crowded(seq, id) {
  const teams = teamsIn(id);
  return teams.some((t) => seq.filter((o) => teamsIn(o.id).includes(t)).length >= 2) || (byPosition(id) && seq.filter((o) => byPosition(o.id)).length >= 3);
}
const LETTER_COST = 14; // letter prompts are good openers, but not every day
const NO_HOME_COST = 15; // the team he is known for should come up

// Beam search over ordered prompts.
function plan({ a, out }, banned) {
  const home = P.franchises[P.primary[a]];
  const avail = out.filter((o) => !banned.has(o.id));
  let beam = [{ seq: [], left: known, c: 0, used: {} }];
  for (let k = 0; k < 7; k++) {
    const next = new Map();
    for (const b of beam) for (const o of avail) {
      if (b.seq.includes(o)) continue;
      const f = family(o.id);
      if (b.seq.some((x) => sameLetter(x.id, o.id) || sameLetter(o.id, x.id)) || crowded(b.seq, o.id)) continue;
      if ((b.used[f] || 0) >= (MOST[f] || 1)) continue;
      const left = b.left.filter((i) => o.fits.has(i));
      // A clue that rules nobody out is a wasted clue, until only he is left.
      const idle = b.left.length > 1 && left.length > b.left.length * 0.85 ? 3 : 0;
      const c = b.c + cost(left.length, k) + idle + (f === "letter" ? LETTER_COST : 0)
        + (k === 6 && ![...b.seq, o].some((x) => teamsIn(x.id).includes(home)) ? NO_HOME_COST : 0);
      const key = [...b.seq, o].map((x) => x.id).sort().join();
      if (!next.has(key) || next.get(key).c > c) next.set(key, { seq: [...b.seq, o], left, c, used: { ...b.used, [f]: (b.used[f] || 0) + 1 } });
    }
    beam = [...next.values()].sort((x, y) => x.c - y.c).slice(0, k < 6 ? 250 : Infinity);
  }
  return beam.find((b) => {
    const [first, ...rest] = b.seq;
    return [...first.p.valid].filter((i) => rest.every((o) => o.p.valid.has(i))).join() === String(a);
  });
}

for (const d of days) d.options = optionsFor(d.player);
const before = [16, 17, 18].map((n) => ({ n, ids: E.puzzleFor(db, n).map((p) => p.id) })); // already played
const bannedOn = (i) => new Set([
  ...before.filter((b) => days[i].n - b.n <= GAP).flatMap((b) => b.ids),
  ...days.filter((d, j) => j !== i && Math.abs(j - i) <= GAP && d.plan).flatMap((d) => d.plan.seq.map((o) => o.id)),
]);
const costOf = (d) => (d.plan ? d.plan.c : 1000);
function replan(i) {
  const p = plan(days[i].options, bannedOn(i));
  if (p && p.c < costOf(days[i])) days[i].plan = p;
}
// The players with the fewest prompts to choose from go first.
const byScarcity = days.map((_, i) => i).sort((x, y) => days[x].options.out.length - days[y].options.out.length);
for (let pass = 0; pass < 3; pass++) byScarcity.forEach(replan);

// Then the days that came out worst trade places with another player of the same level, if that helps both.
const swap = (i, j) => { for (const k of ["player", "options", "plan"]) [days[i][k], days[j][k]] = [days[j][k], days[i][k]]; };
const worst = days.map((_, i) => i).sort((x, y) => costOf(days[y]) - costOf(days[x])).slice(0, 25);
for (const i of worst) {
  for (let j = 0; j < days.length; j++) {
    if (j === i || days[j].level !== days[i].level || costOf(days[i]) < 25) continue;
    const was = [days[i].plan, days[j].plan];
    const total = costOf(days[i]) + costOf(days[j]);
    swap(i, j);
    days[i].plan = days[j].plan = undefined;
    replan(i); replan(j); replan(i);
    if (costOf(days[i]) + costOf(days[j]) < total - 1) continue;
    swap(i, j);
    [days[i].plan, days[j].plan] = was;
  }
}
byScarcity.forEach(replan);

const sums = Array(7).fill(0);
for (const { n, level, player, plan: p, options } of days) {
  if (!p) { console.log(`// NO PLAN for No. ${n}, ${player} (${options.out.length} prompts fit)`); continue; }
  let left = known;
  const lefts = p.seq.map((o, k) => { left = left.filter((i) => o.fits.has(i)); sums[k] += lg(left.length); return left.length; });
  console.log(`    ["${player}", "${p.seq.map((o) => o.id).join(" ")}"${level ? `, ${level}` : ""}],`);
  console.error(`${n} L${level || "-"} ${player} (${options.out.length}): ${lefts.join(" ")}  cost ${p.c.toFixed(1)}`);
}
console.error("Typical:", sums.map((s) => (2 ** (s / days.length)).toFixed(1)).join(" "));
