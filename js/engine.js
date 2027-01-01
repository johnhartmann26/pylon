// Pure game logic: player lookup, prompt generation, pre-scoring, calendar, share text.
// No DOM access, so it runs in Node for tests.
(function (root) {
  const isNode = typeof module === "object" && module.exports;
  const TEAMS = isNode ? require("./teams.js") : root.DeepBall.TEAMS;
  const THEMES = isNode ? require("./themes.js") : root.DeepBall.THEMES;

  const PLAYS_PER_DAY = 7;
  const PLAY_SECONDS = 25;
  const LAUNCH = "2026-12-15"; // puzzle No. 1, Eastern date
  const TIMEZONE = "America/New_York";

  const TIERS = [
    null,
    { tier: 1, name: "Checkdown", yards: 5, emoji: "⬜" },
    { tier: 2, name: "Short gain", yards: 15, emoji: "🟨" },
    { tier: 3, name: "Chunk play", yards: 30, emoji: "🟧" },
    { tier: 4, name: "Explosive", yards: 50, emoji: "🟩" },
    { tier: 5, name: "Deep ball", yards: 80, emoji: "🏈" },
  ];
  const TD_YARDS = 80;
  const BONUS_YARDS = 50; // themed puzzles: naming the player who fit every prompt
  // From No. 19 on the one guess can come early, between any two plays. What it pays after play 1, 2, ... 7:
  const EARLY_CALL_FROM = 19;
  const CALL_YARDS = [200, 150, 100, 75, BONUS_YARDS, BONUS_YARDS, BONUS_YARDS];
  const earlyCall = (n) => n >= EARLY_CALL_FROM;
  const callYards = (n, after) => (earlyCall(n) ? CALL_YARDS[after - 1] : BONUS_YARDS);

  // Scoring model. Each player has a familiarity score (fame / 100, about 0-5.5): hand ratings 1-5
  // set the band, data (Wikipedia readership, résumé) orders within it. For a prompt, a player's
  // predicted share of all guesses is exp(K * familiarity) over the pool total, and the tier comes
  // from that share, like "x% of players said this", computed before anyone plays.
  const SHARE_K = 1.6;
  const SHARE_CUTS = [0.06, 0.02, 0.006, 0.001]; // at or above: tiers 1-4; below: deep ball
  const HOME_TEAM_BOOST = 4; // on a team prompt, players whose main franchise it was get named more
  // Familiarity bounds on the share-based tier. However big the pool, names fans know are never
  // deep cuts; however small, names almost nobody knows always are.
  const FAME_CAPS = [
    [500, 2], // household names: at most a short gain
    [400, 3],
    [200, 4], // anyone rated 2+ (known to team fans): at most explosive
  ];
  const FAME_FLOORS = [
    [100, 5], // below 1.0: always a deep ball
    [150, 4], // below 1.5: at least explosive
  ];

  // The how-to-play example: one prompt, one real answer per tier, 1 to 5. A test keeps them honest.
  const INTRO_EXAMPLE = {
    team: "CHI",
    names: ["Walter Payton", "Mike Ditka", "Jim McMahon", "Rex Grossman", "Bob Avellini"],
  };

  const POSITIONS = {
    Q: "QB", R: "RB", W: "WR", T: "TE", O: "OL", D: "DL", L: "LB", B: "DB", K: "K", P: "P", S: "LS",
  };

  // ---------------------------------------------------------------- text

  function normalize(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/['’`.]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/ (jr|sr|ii|iii|iv)$/, "");
  }

  const NICKNAMES = [
    ["michael", "mike", "mikey"], ["christopher", "chris"], ["matthew", "matt"], ["daniel", "dan", "danny"],
    ["thomas", "tom", "tommy"], ["joseph", "joe", "joey"], ["robert", "rob", "bob", "bobby", "robbie"],
    ["william", "will", "bill", "billy", "willie", "willy"], ["james", "jim", "jimmy", "jamie"],
    ["richard", "rick", "ricky", "rich", "richie", "dick"], ["anthony", "tony"], ["edward", "ed", "eddie", "ted", "teddy"],
    ["steven", "stephen", "steve", "stevie"], ["david", "dave", "davey"], ["andrew", "andy", "drew"],
    ["benjamin", "ben"], ["samuel", "sam", "sammy"], ["nicholas", "nick"], ["john", "johnny", "jack"],
    ["jonathan", "jon"], ["kenneth", "ken", "kenny"], ["ronald", "ron", "ronnie"], ["donald", "don", "donnie"],
    ["gerald", "jerry", "gerry"], ["lawrence", "larry"], ["charles", "charlie", "chuck"], ["gregory", "greg"],
    ["jeffrey", "jeff"], ["timothy", "tim", "timmy"], ["patrick", "pat"], ["frederick", "fred", "freddie"],
    ["alexander", "alex"], ["zachary", "zach", "zack", "zac"], ["joshua", "josh"], ["jacob", "jake"],
    ["nathaniel", "nathan", "nate"], ["raymond", "ray"], ["eugene", "gene"], ["douglas", "doug"],
    ["phillip", "philip", "phil"], ["terrence", "terrance", "terry"], ["walter", "walt"], ["vincent", "vince"],
    ["frank", "francis", "frankie"], ["louis", "lou", "louie"], ["peter", "pete"], ["randall", "randy"],
    ["bradley", "brad"], ["cameron", "cam"], ["mitchell", "mitch"], ["stanley", "stan"], ["dennis", "denny"],
    ["kristopher", "kris"], ["leonard", "lenny"], ["victor", "vic"], ["calvin", "cal"], ["ceedee", "cd"],
  ];
  const CANON_FIRST = new Map();
  for (const group of NICKNAMES) for (const n of group) CANON_FIRST.set(n, group[0]);

  function tokens(s) {
    const n = normalize(s);
    return n ? n.split(" ") : [];
  }
  // Lookup key: nickname-folded first name + the rest, no spaces. "Mike Williams" == "Michael Williams".
  function nameKey(s) {
    const t = tokens(s);
    if (t.length > 1 && CANON_FIRST.has(t[0])) t[0] = CANON_FIRST.get(t[0]);
    return t.join("");
  }

  // Optimal string alignment distance with an early exit once every cell exceeds `max`.
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev2 = null;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let rowMin = i;
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev2 = prev;
      prev = cur;
    }
    return prev[b.length];
  }
  // Typo allowance by length: whole name, then the surname on its own.
  const fuzzBudget = (len) => (len >= 14 ? 3 : len >= 9 ? 2 : len >= 5 ? 1 : 0);
  const surnameBudget = (len) => (len >= 8 ? 2 : len >= 4 ? 1 : 0);
  const firstBudget = (len) => (len >= 8 ? 2 : len >= 4 ? 1 : 0);

  // ---------------------------------------------------------------- player database

  const PARTICLES = new Set(["st", "van", "von", "der", "de", "del", "la", "le", "da", "di", "du"]);

  function createDB(P) {
    const count = P.name.length;
    const byKey = new Map();
    const keyLast = new Map(); // lookup key -> surname as written in that name or alias
    const keyFirst = new Map(); // lookup key -> first name as written
    const add = (k, id, last, firstWord) => {
      if (!k) return;
      if (last && !keyLast.has(k)) keyLast.set(k, last);
      if (last && firstWord && !keyFirst.has(k)) keyFirst.set(k, firstWord);
      let list = byKey.get(k);
      if (!list) byKey.set(k, (list = []));
      if (!list.includes(id)) list.push(id);
    };
    const norm = new Array(count), last = new Array(count), first = new Array(count), key = new Array(count);
    for (let id = 0; id < count; id++) {
      const t = tokens(P.name[id]);
      // A one-word alias that is just the first name ("Lamar" for Lamar Jackson) is no nickname;
      // keeping it would let "Lamar" answer "Name a player named Lamar".
      const alts = (P.alt[id] || []).filter((a) => { const at = tokens(a); return at.length > 1 || at[0] !== t[0]; });
      norm[id] = t.join(" ");
      last[id] = t.length > 1 ? t[t.length - 1] : "";
      first[id] = t.length ? CANON_FIRST.get(t[0]) || t[0] : "";
      key[id] = nameKey(P.name[id]);
      add(key[id], id, last[id], t[0]);
      add(t.join(""), id, last[id], t[0]); // unfolded spelling too, so a typo of "Terry" still lands near "Terry"
      for (const alt of alts) {
        const at = tokens(alt);
        const al = at.length > 1 ? at[at.length - 1] : "";
        add(nameKey(alt), id, al, at[0]);
        add(at.join(""), id, al, at[0]);
      }
    }
    const firstCount = new Map(); // first name as written -> how many players have it
    for (let id = 0; id < count; id++) {
      const f = norm[id].split(" ")[0];
      firstCount.set(f, (firstCount.get(f) || 0) + 1);
    }
    // Surname -> players, most famous first. "St. Brown" and "Van Noy" are filed under both words.
    const byLast = new Map();
    for (let id = 0; id < count; id++) {
      const t = tokens(P.name[id]);
      if (t.length < 2) continue;
      const keys = [last[id]];
      if (t.length > 2 && PARTICLES.has(t[t.length - 2])) keys.push(t.slice(-2).join(""));
      for (const k of keys) {
        if (!byLast.has(k)) byLast.set(k, []);
        byLast.get(k).push(id);
      }
    }
    // Keys bucketed by length make the typo search cheap.
    const byLen = new Map();
    for (const k of byKey.keys()) {
      if (!byLen.has(k.length)) byLen.set(k.length, []);
      byLen.get(k.length).push(k);
    }
    const nick = (code) => TEAMS[code][0].split(" ").pop();
    const db = {
      P,
      count,
      byKey,
      keyLast,
      keyFirst,
      byLen,
      byLast,
      firstCount,
      norm, last, first, key,
      // Data is sorted by fame, so id doubles as global fame rank.
      fameRank: (id) => id,
      teamsOf: (id) => P.franchises.filter((_, b) => (P.teams[id] >> b) & 1),
      hasTeam: (id, code) => (P.teams[id] >> P.franchises.indexOf(code)) & 1,
      position: (id) => POSITIONS[P.pos[id]] || "",
      // One index, or a list of them for a player who went to more than one school.
      colleges: (id) => [P.college[id]].flat().filter((c) => c >= 0).map((c) => P.colleges[c]),
      wentTo: (id, c) => (Array.isArray(P.college[id]) ? P.college[id].includes(c) : P.college[id] === c),
      years: (id) => (P.y0[id] === P.y1[id] ? `${P.y0[id]}` : `${P.y0[id]}–${P.y1[id]}`),
      // `prompt` adds the number it asks about, on the prompts that have one.
      card(id, prompt) {
        const teams = db.teamsOf(id).map(nick);
        const shown = teams.length > 4 ? `${teams.slice(0, 4).join(", ")} +${teams.length - 4}` : teams.join(", ");
        return [db.position(id), shown, db.years(id), prompt && prompt.fact && prompt.fact(db, id)].filter(Boolean).join(" · ");
      },
      teamNick: nick,
    };
    return db;
  }

  // ---------------------------------------------------------------- prompt families

  const PRESIDENTS = ["washington", "adams", "jefferson", "madison", "monroe", "jackson", "harrison", "tyler", "polk",
    "taylor", "fillmore", "pierce", "buchanan", "lincoln", "johnson", "grant", "hayes", "garfield", "arthur",
    "cleveland", "mckinley", "roosevelt", "taft", "wilson", "harding", "coolidge", "hoover", "truman",
    "eisenhower", "kennedy", "nixon", "ford", "carter", "reagan", "bush", "clinton", "obama", "trump", "biden"];
  const COLORS = ["black", "blue", "brown", "gold", "gray", "grey", "green", "orange", "pink", "purple", "red",
    "rose", "silver", "tan", "white", "violet", "scarlett", "amber"];
  const FRANCHISE_NOTES = {
    ARI: "Chicago, St. Louis and Phoenix Cardinals count.", LAR: "Cleveland and St. Louis Rams count.",
    LAC: "San Diego Chargers count.", LV: "Oakland and Los Angeles Raiders count.", KC: "Dallas Texans (1960–62) count.",
    IND: "Baltimore Colts count.", TEN: "Houston Oilers count.", NE: "Boston Patriots count.", NYJ: "New York Titans count.",
    WAS: "Boston and Washington Redskins count.", DET: "Portsmouth Spartans count.", CHI: "Decatur and Chicago Staleys count.",
    BAL: "Baltimore Colts do not count; they are the Indianapolis franchise.",
  };
  const OCCUPATIONS = ["archer", "baker", "barber", "bishop", "butler", "carpenter", "carter", "chandler", "cook",
    "cooper", "farmer", "fisher", "fletcher", "fowler", "gardner", "glover", "hunter", "marshall", "mason", "miller",
    "painter", "parker", "porter", "sawyer", "shepherd", "singer", "smith", "taylor", "thatcher", "turner", "walker",
    "weaver", "wright", "brewer", "judge", "knight", "dean", "page", "steward", "stewart", "tanner", "potter", "sexton"];
  const ANIMALS = ["fox", "wolf", "wolfe", "bird", "crow", "lamb", "bull", "hawk", "hawkins", "swan", "drake", "buck",
    "bass", "pike", "crane", "finch", "hare", "fish", "lyon", "lyons", "bear", "moose", "partridge", "peacock", "sparrow",
    "wren", "raven", "colt", "steer", "badger", "beaver", "mule", "roach", "salmon", "trout", "herring", "gosling",
    "duck", "doe", "stagg", "hogg", "hogan", "lion", "tiger", "bobcat", "coyote", "eagle", "falcon", "robin", "jay",
    "mink", "otter", "seal", "worm", "wolff", "fawn", "hart", "boar", "bunting", "starling", "nightingale", "swift"];
  const LETTERS = ["Z", "X", "Q", "J", "V", "K", "W", "Y", "B", "F", "P", "G", "U"];
  const INITIALS = ["A", "B", "C", "D", "J", "K", "M", "R", "S", "T", "L", "G"];
  const FIRST_NAMES = ["Josh", "Kevin", "Tony", "Eric", "Brian", "Derrick", "Marcus", "Terry", "Larry", "Ray", "Sam",
    "Ben", "Dan", "Steve", "Chris", "Mike", "Tom", "Joe", "Jerry", "Charles", "Bob", "Jim", "Dave", "Andre", "Darnell",
    "Travis", "Kyle", "Ryan", "Jason", "Corey", "Antonio", "DeAndre", "Terrell", "Reggie", "Willie", "Fred", "Lamar",
    "Marcus", "Jamal", "Tyrone", "Curtis", "Byron", "Earl", "Leon", "Troy", "Shawn", "Brandon", "Justin", "Jeff"];
  const POS_PROMPTS = [
    ["Q", "quarterback"], ["R", "running back"], ["W", "wide receiver"], ["T", "tight end"], ["L", "linebacker"],
    ["D", "defensive lineman"], ["B", "defensive back"],
  ];
  const DECADES = [1960, 1970, 1980, 1990, 2000, 2010];
  // From puzzle No. 15 the daily draw skips decades before the 1990s. They stay in the catalog so
  // earlier puzzles replay as they were.
  const OLDEST_DECADE = 1990;
  const OLDEST_DECADE_FROM = 15;
  const popcount = (m) => { let c = 0; while (m) { c += m & 1; m >>>= 1; } return c; };
  const lastIn = (list) => (db, id) => list.includes(db.last[id]);

  // Prompt families shared by the daily catalog and the themes.
  const article = (word) => (/^[aeiou]/i.test(word) ? "an" : "a");
  const teamPosSpec = (db, t, [p, label]) => ({ id: `teampos-${t}-${p}`, q: `Name ${article(label)} ${label} who played for the ${db.teamNick(t)}.`, note: FRANCHISE_NOTES[t] || "", teams: [t], homeTeam: t, test: (db, id) => db.P.pos[id] === p && db.hasTeam(id, t) });
  const namedSpec = (f) => {
    const canon = CANON_FIRST.get(f.toLowerCase()) || f.toLowerCase();
    const group = NICKNAMES.find((g) => g[0] === canon);
    const note = group ? `Any form counts: ${group.map((g) => g[0].toUpperCase() + g.slice(1)).join(", ")}.` : "";
    return { id: `named-${canon}`, named: canon, q: `Name an NFL player named ${f}.`, note, test: (db, id) => db.first[id] === canon };
  };
  const collegeSpec = (c, i) => ({
    id: `college-${normalize(c).replace(/ /g, "-")}`, q: `Name an NFL player who went to ${c}.`, note: "College data covers most players since the 1970s.", test: (db, id) => db.wentTo(id, i),
  });
  const decadeSpec = (d, [p, label]) => ({
    id: `decade-${d}-${p}`, decade: d, q: `Name ${article(label)} ${label} who played in the ${d}s.`, test: (db, id) => db.P.pos[id] === p && db.P.y0[id] <= d + 9 && db.P.y1[id] >= d,
  });

  // Combine prompts, from puzzle No. 17 on. P.combine holds [40 time, bench reps, vertical, broad jump,
  // weight] per player, 0 where he has no number; older data editions have none. `fact` is the number a
  // prompt is about, shown on a miss and on the answer boards.
  const DRILLS = [
    { shown: (v) => `ran a ${v.toFixed(2)}`, none: "no 40 time on record" },
    { shown: (v) => `${v} bench reps`, none: "no bench press on record" },
    { shown: (v) => `${v}-inch vertical`, none: "no vertical on record" },
    { shown: (v) => `${Math.floor(v / 12)}'${v % 12}" broad jump`, none: "no broad jump on record" },
  ];
  const [FORTY, BENCH, VERTICAL, BROAD] = [0, 1, 2, 3];
  const WEIGHT = 4;
  const measured = (db, id) => (db.P.combine && db.P.combine[id]) || [0, 0, 0, 0, 0];
  const combineSpec = (id, q, drill, fits, { pos, minWeight = 0 } = {}) => ({
    id: `combine-${id}`, q, note: "At the combine or a pro day, 2000 on.",
    test: (db, i) => {
      const m = measured(db, i);
      return m[drill] > 0 && fits(m[drill]) && (!pos || db.P.pos[i] === pos) && m[WEIGHT] >= minWeight;
    },
    fact: (db, i) => {
      const m = measured(db, i);
      const number = m[drill] ? DRILLS[drill].shown(m[drill]) : DRILLS[drill].none;
      return minWeight && m[WEIGHT] ? `${m[WEIGHT]} lb, ${number}` : number;
    },
  });

  // Prompt catalogs. Each spec is { id, q, note?, test(db, id) }. Adding, removing or reordering
  // entries reshuffles every daily puzzle, past ones included.
  const CATALOG = {
    letter: () => LETTERS.map((L) => {
      const l = L.toLowerCase();
      return { id: `letter-${l}`, q: `Name an NFL player with the letter ${L} in his name.`, test: (db, id) => db.norm[id].includes(l) };
    }),
    team: (db) => db.P.franchises.map((t) => ({
      id: `team-${t}`, q: `Name anyone who played for the ${db.teamNick(t)}.`, note: FRANCHISE_NOTES[t] || "", homeTeam: t, test: (db, id) => db.hasTeam(id, t),
    })),
    teamMix: (db) => {
      const out = [];
      for (const t of db.P.franchises) {
        for (const pos of POS_PROMPTS.slice(0, 5)) out.push(teamPosSpec(db, t, pos));
      }
      const fr = db.P.franchises;
      for (let i = 0; i < fr.length; i++) for (let j = i + 1; j < fr.length; j++) {
        const a = fr[i], b = fr[j];
        out.push({ id: `pair-${a}-${b}`, q: `Name a player who played for both the ${db.teamNick(a)} and the ${db.teamNick(b)}.`, teams: [a, b], test: (db, id) => db.hasTeam(id, a) && db.hasTeam(id, b) });
      }
      return out;
    },
    people: (db) => [
      ...[...new Set(FIRST_NAMES)].map(namedSpec),
      ...db.P.colleges.slice(0, 40).map(collegeSpec),
    ],
    era: () => DECADES.flatMap((d) => POS_PROMPTS.map((pos) => decadeSpec(d, pos))),
    quirk: () => [
      { id: "presidents", aboutLast: true, q: "Name an NFL player who shares a last name with a U.S. president.", test: (db, id) => PRESIDENTS.includes(db.last[id]) || db.norm[id].endsWith(" van buren") },
      { id: "colors", aboutLast: true, q: "Name an NFL player whose last name is a color.", note: "Black, Blue, Brown, Gold, Gray, Green, Orange, Red, Silver, White and the like.", test: lastIn(COLORS) },
      { id: "occupations", aboutLast: true, q: "Name an NFL player whose last name is a job.", note: "Baker, Butler, Carpenter, Cooper, Fisher, Hunter, Mason, Miller, Smith, Taylor, Walker and the like.", test: lastIn(OCCUPATIONS) },
      { id: "animals", aboutLast: true, q: "Name an NFL player whose last name is an animal.", note: "Fox, Lamb, Hawk, Bird, Crow, Bass, Buck, Bull and the like.", test: lastIn(ANIMALS) },
      { id: "initials", q: "Name an NFL player whose first and last names start with the same letter.", note: "Like Brandon Bolden.", test: (db, id) => db.last[id] !== "" && db.norm[id][0] === db.last[id][0] },
      ...INITIALS.map((L) => ({ id: `initials-${L}`, q: `Name an NFL player with the initials ${L}.${L}.`, test: (db, id) => db.last[id] !== "" && db.norm[id][0] === L.toLowerCase() && db.last[id][0] === L.toLowerCase() })),
      { id: "mc", aboutLast: true, q: "Name an NFL player whose last name starts with Mc.", test: (db, id) => db.last[id].startsWith("mc") },
      { id: "short", aboutLast: true, q: "Name an NFL player whose last name has three letters or fewer.", test: (db, id) => db.last[id].length > 0 && db.last[id].length <= 3 },
      { id: "long", q: "Name an NFL player whose last name has 11 or more letters.", test: (db, id) => db.last[id].length >= 11 },
      { id: "hyphen", q: "Name an NFL player with a hyphen in his name.", test: (db, id) => db.P.name[id].includes("-") },
      { id: "suffix", q: "Name an NFL player who goes by Jr., II, III or IV.", test: (db, id) => /,?\s(jr\.?|ii|iii|iv)$/i.test(db.P.name[id]) },
      { id: "journeyman", q: "Name a player who played for 6 or more NFL franchises.", test: (db, id) => popcount(db.P.teams[id]) >= 6 },
      { id: "longevity", q: "Name a player who appeared on NFL rosters in 15 or more seasons.", test: (db, id) => db.P.ns[id] >= 15 },
      { id: "specialists", q: "Name an NFL kicker or punter.", test: (db, id) => db.P.pos[id] === "K" || db.P.pos[id] === "P" },
      { id: "one-season", q: "Name a player whose whole NFL career was one season.", test: (db, id) => db.P.ns[id] === 1 },
    ],
    combine: () => [
      combineSpec("fast", "Name a player who ran the 40 in under 4.4 seconds.", FORTY, (v) => v < 4.4),
      combineSpec("strong", "Name a player who did 30 or more reps on the bench press.", BENCH, (v) => v >= 30),
      combineSpec("slow-qb", "Name a QB who ran the 40 in 4.9 seconds or slower.", FORTY, (v) => v >= 4.9, { pos: "Q" }),
      combineSpec("vertical", "Name a player with a vertical jump of 40 inches or more.", VERTICAL, (v) => v >= 40),
      combineSpec("fast-300", "Name a 300-pounder who ran the 40 in under 5 seconds.", FORTY, (v) => v < 5, { minWeight: 300 }),
      combineSpec("slow-rb", "Name an RB who ran the 40 in 4.6 seconds or slower.", FORTY, (v) => v >= 4.6, { pos: "R" }),
      combineSpec("broad", "Name a player with a broad jump of 10'10\" or more.", BROAD, (v) => v >= 130),
      combineSpec("weak", "Name a player who did 12 or fewer reps on the bench press.", BENCH, (v) => v <= 12),
      combineSpec("slow-wr", "Name a WR who ran the 40 in 4.6 seconds or slower.", FORTY, (v) => v >= 4.6, { pos: "W" }),
      combineSpec("slow", "Name a player who ran the 40 in 5.3 seconds or slower.", FORTY, (v) => v >= 5.3),
    ],
  };
  // Daily lineup. Rotating categories walk a fixed shuffle of their catalog, so a prompt
  // returns only after the whole catalog has been used. Drawn categories pick at random.
  const LINEUP = [
    { cat: "letter", rotate: 1 },
    { cat: "team", rotate: 1 },
    { cat: "quirk", rotate: 2 },
    { cat: "teamMix" },
    { cat: "people" },
    { cat: "era" },
  ];
  const MIN_POOL = 30;

  // From No. 17 on, every third day a combine prompt, in catalog order, stands in for one of the two
  // quirks (first one, then the other, so no quirk is always the one left out).
  const FIRST_COMBINE = 17;
  const COMBINE_EVERY = 3;
  function combineFor(db, n) {
    const turn = (n - FIRST_COMBINE) / COMBINE_EVERY;
    if (turn < 0 || !Number.isInteger(turn)) return null;
    const list = CATALOG.combine(db);
    return { spec: list[turn % list.length], slot: turn % 2 };
  }

  // ---------------------------------------------------------------- seeded random

  function rng(seed) {
    let a = seed >>> 0;
    const next = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const r = {
      next,
      int: (n) => Math.floor(next() * n),
      pick: (arr) => arr[r.int(arr.length)],
      sample(arr, k = arr.length) {
        const copy = arr.slice();
        for (let i = copy.length - 1; i > 0; i--) {
          const j = r.int(i + 1);
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy.slice(0, k);
      },
    };
    return r;
  }

  // ---------------------------------------------------------------- pools and scoring

  function tierFor(share, fame) {
    if (fame === 0) return 5; // no Wikipedia article and no rating: a true deep cut
    let tier = 5;
    for (let i = 0; i < SHARE_CUTS.length; i++) {
      if (share >= SHARE_CUTS[i]) {
        tier = i + 1;
        break;
      }
    }
    for (const [below, floor] of FAME_FLOORS) if (fame < below) return Math.max(tier, floor);
    for (const [min, cap] of FAME_CAPS) if (fame >= min) return Math.min(tier, cap);
    return tier;
  }

  // A prompt's answers are names, not player records: when several players share a name,
  // the name scores as its most famous holder who fits.
  function buildPrompt(db, spec) {
    const valid = new Set();
    const answers = [];
    const byKey = new Map();
    for (let id = 0; id < db.count; id++) {
      if (!spec.test(db, id)) continue;
      valid.add(id);
      if (!byKey.has(db.key[id])) {
        byKey.set(db.key[id], answers.length);
        answers.push({ id, rank: answers.length + 1 }); // ids ascend = fame descends
      }
    }
    let total = 0;
    for (const a of answers) {
      a.fame = db.P.fame[a.id];
      a.weight = Math.exp((SHARE_K * a.fame) / 100);
      if (spec.homeTeam && db.P.primary[a.id] === db.P.franchises.indexOf(spec.homeTeam)) a.weight *= HOME_TEAM_BOOST;
      total += a.weight;
    }
    for (const a of answers) {
      a.share = a.weight / total;
      a.tier = tierFor(a.share, a.fame);
    }
    const counts = [0, 0, 0, 0, 0, 0];
    for (const a of answers) counts[a.tier]++;
    return { ...spec, valid, answers, byKey, counts, size: answers.length };
  }

  const catalogCache = new WeakMap();
  function catalog(db, cat) {
    if (!catalogCache.has(db)) catalogCache.set(db, {});
    const c = catalogCache.get(db);
    if (!c[cat]) c[cat] = rng(0x51ed270b ^ cat.length * 7919).sample(CATALOG[cat](db), Infinity);
    return c[cat];
  }
  // ---------------------------------------------------------------- themes

  // One famous player (the anchor) fits all seven prompts. The first theme ran on No. 16. No. 17 was an
  // ordinary puzzle, and from No. 18 on every day takes the next theme, starting over after the last.
  const FIRST_THEME = 16;
  const DAILY_THEMES = 18;
  const WEEKLY_LEVELS = 21; // from this Monday on, players get harder to name from Monday to Saturday
  const themeDay = (i) => (i === 0 ? FIRST_THEME : DAILY_THEMES + i - 1); // puzzle number of the i-th theme
  function themeFor(n) {
    if (n === FIRST_THEME) return THEMES[0];
    return n >= DAILY_THEMES ? THEMES[(n - DAILY_THEMES + 1) % THEMES.length] : null;
  }

  // Everything a theme can ask: the daily catalog plus families only themes use, by prompt id.
  const themeSpecCache = new WeakMap();
  // First names only themes ask for.
  const THEME_NAMES = [
    "Aaron", "Adrian", "Alex", "Andrew", "Barry", "Bo", "Brett", "Bruce", "Calvin", "Cam", "Chad", "Christian",
    "Devin", "Doug", "Ed", "Frank", "George", "Greg", "Jalen", "Jared", "Jay", "Jerome", "John", "Jonathan",
    "Kenneth", "Luke", "Mark", "Matt", "Nick", "Patrick", "Philip", "Randy", "Richard", "Rod", "Tim", "Todd",
    "Ty", "Warren", "Zach",
  ];
  const DIVISIONS = {
    "AFC East": ["BUF", "MIA", "NE", "NYJ"], "AFC North": ["BAL", "CIN", "CLE", "PIT"],
    "AFC South": ["HOU", "IND", "JAX", "TEN"], "AFC West": ["DEN", "KC", "LV", "LAC"],
    "NFC East": ["DAL", "NYG", "PHI", "WAS"], "NFC North": ["CHI", "DET", "GB", "MIN"],
    "NFC South": ["ATL", "CAR", "NO", "TB"], "NFC West": ["ARI", "LAR", "SF", "SEA"],
  };
  const SIDES = [["skill", "running back, receiver or tight end", "RWT"], ["defense", "defensive player", "DLB"]];
  const OLINE = ["O", "offensive lineman"];
  function themeSpecs(db) {
    if (!themeSpecCache.has(db)) {
      const specs = [
        ...Object.values(CATALOG).flatMap((list) => list(db)),
        ...THEME_NAMES.map(namedSpec),
        ...db.P.colleges.map(collegeSpec),
        ...POS_PROMPTS.map((pos) => decadeSpec(2020, pos)),
        ...db.P.franchises.flatMap((t) => POS_PROMPTS.slice(5).map((pos) => teamPosSpec(db, t, pos))),
        ...Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (L) => ({ id: `last-${L.toLowerCase()}`, q: `Name an NFL player whose last name starts with ${L}.`, test: (db, id) => db.last[id][0] === L.toLowerCase() })),
        // Broad ones, to open a drive without giving the player away.
        ...Array.from("CDEHILMNRST", (L) => ({ id: `letter-${L.toLowerCase()}`, q: `Name an NFL player with the letter ${L} in his name.`, test: (db, id) => db.norm[id].includes(L.toLowerCase()) })),
        ...Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (L) => ({ id: `first-${L.toLowerCase()}`, q: `Name an NFL player whose first name starts with ${L}.`, test: (db, id) => db.norm[id][0] === L.toLowerCase() })),
        ...Object.entries(DIVISIONS).map(([name, teams]) => ({ id: `division-${name.replace(" ", "-")}`, q: `Name anyone who played for an ${name} team.`, note: `${teams.map(db.teamNick).join(", ")}.`, test: (db, id) => teams.some((t) => db.hasTeam(id, t)) })),
        ...[2010, 2020].flatMap((d) => SIDES.map(([side, label, pos]) => ({ id: `side-${d}-${side}`, decade: d, q: `Name a ${label} who played in the ${d}s.`, test: (db, id) => pos.includes(db.P.pos[id]) && db.P.y0[id] <= d + 9 && db.P.y1[id] >= d }))),
        ...Array.from({ length: 27 }, (_, i) => 2000 + i).map((y) => ({ id: `rookie-${y}`, q: `Name a player whose first NFL season was ${y}.`, note: "His first year on a roster.", test: (db, id) => db.P.y0[id] === y })),
        ...[2000, 2010, 2020].map((d) => ({ id: `debut-${d}`, decade: d, q: `Name a player who came into the NFL in the ${d}s.`, test: (db, id) => db.P.y0[id] >= d && db.P.y0[id] <= d + 9 })),
        ...[4, 5, 6, 7, 8, 9].map((k) => ({ id: `length-${k}`, aboutLast: true, q: `Name an NFL player whose last name has exactly ${k} letters.`, note: "Spaces and hyphens don't count, and neither does Jr.", test: (db, id) => db.norm[id].split(" ").slice(1).join("").length === k })),
        { id: "active-2026", q: "Name a player who was on a roster in 2026.", test: (db, id) => db.P.y1[id] >= 2026 },
        { id: "franchises-2", q: "Name a player who played for exactly two NFL franchises.", test: (db, id) => popcount(db.P.teams[id]) === 2 },
        { id: "seasons-10", q: "Name a player who lasted 10 or more NFL seasons.", test: (db, id) => db.P.ns[id] >= 10 },
        { id: "franchises-4", q: "Name a player who played for 4 or more NFL franchises.", test: (db, id) => popcount(db.P.teams[id]) >= 4 },
        ...[2000, 2010, 2020].map((d) => decadeSpec(d, OLINE)),
        ...db.P.franchises.map((t) => teamPosSpec(db, t, OLINE)),
        { id: "onefranchise", q: "Name a player who spent his whole NFL career with one franchise.", note: "Active players count.", test: (db, id) => popcount(db.P.teams[id]) === 1 },
      ];
      const byId = new Map();
      for (const s of specs) if (!byId.has(s.id)) byId.set(s.id, s);
      themeSpecCache.set(db, byId);
    }
    return themeSpecCache.get(db);
  }

  // Up to No. 18 the anchor was a checkdown on every prompt and could be played on all seven. From No. 19
  // the guess can come early, so he scores like anyone else and counts once: nothing sets him apart.
  function themedPuzzle(db, theme, n) {
    const anchor = Math.min(...db.byKey.get(nameKey(theme.player)));
    return theme.prompts.map((pid) => {
      const prompt = buildPrompt(db, themeSpecs(db).get(pid));
      const a = prompt.answers[prompt.byKey.get(db.key[anchor])];
      if (!earlyCall(n)) {
        prompt.counts[a.tier]--;
        a.tier = 1;
        prompt.counts[1]++;
      }
      return { ...prompt, anchor, anchorRepeats: !earlyCall(n) };
    });
  }

  // The bonus play: name the anchor. A guess is read against every player there is and only then
  // compared with him, so "Did you mean?" and bare last names never hint at who he is.
  const everyoneCache = new WeakMap();
  function bonusPrompt(db, puzzle) {
    if (!everyoneCache.has(db)) everyoneCache.set(db, buildPrompt(db, { id: "bonus", test: () => true }));
    return { ...everyoneCache.get(db), q: "Who fits all seven prompts?", wanted: puzzle[0].anchor };
  }

  const usable = (p) => p.size >= MIN_POOL && p.counts[5] >= 5;

  function puzzleFor(db, n) {
    const theme = themeFor(n);
    if (theme) return themedPuzzle(db, theme, n);
    const r = rng(0x9e3779b1 ^ Math.imul(n, 2654435761));
    const out = [];
    const teamsUsed = new Set();
    const take = (spec) => {
      const prompt = buildPrompt(db, spec);
      if (!usable(prompt)) return false;
      out.push(prompt);
      for (const t of spec.teams || [spec.id.startsWith("team-") ? spec.id.slice(5) : null]) if (t) teamsUsed.add(t);
      return true;
    };
    for (const { cat, rotate } of LINEUP) {
      const list = catalog(db, cat);
      if (rotate) {
        const combine = cat === "quirk" ? combineFor(db, n) : null;
        let picked = 0;
        for (let k = 0; picked < rotate && k < list.length; k++) {
          if (combine && combine.slot === k && take(combine.spec)) picked++;
          else if (take(list[(((n * rotate + k) % list.length) + list.length) % list.length])) picked++;
        }
      } else {
        for (let attempt = 0; attempt < 20; attempt++) {
          const spec = r.pick(list);
          if ((spec.teams || []).some((t) => teamsUsed.has(t))) continue;
          if (n >= OLDEST_DECADE_FROM && spec.decade < OLDEST_DECADE) continue;
          if (take(spec)) break;
        }
      }
    }
    return r.sample(out, out.length);
  }

  // Score of a valid player on a prompt.
  function scoreOf(db, prompt, id) {
    const a = prompt.answers[prompt.byKey.get(db.key[id])];
    const t = TIERS[a.tier];
    return { id: a.id, tier: t.tier, tierName: t.name, yards: t.yards, rank: a.rank, of: prompt.size };
  }

  // Judge a guess. Returns one of:
  //   { kind: "empty" } | { kind: "oneword", holders }   holders: players with that last name
  //   { kind: "hit", score, readAs? }        readAs set when a typo was corrected
  //   { kind: "ask", ids }                   not sure who is meant: "Did you mean ...?"
  //   { kind: "nofit", ids }                 real player(s), none fit this prompt
  //   { kind: "unknown" }                    no player by that name, even allowing for typos
  //   { kind: "used", id }                   themed puzzles: already played on an earlier prompt
  // Each part of a corrected name has to be a plausible typo of the real part, not just the whole:
  // "Robert Rodriguez" is not Ruben Rodriguez, "Tony Ross" is not Anthony Moss.
  function partsMatch(db, t, cand) {
    const realLast = db.keyLast.get(cand);
    const realFirst = db.keyFirst.get(cand);
    const lastTyped = t[t.length - 1];
    if (realLast) {
      if (lastTyped[0] !== realLast[0]) return false; // people rarely miss a surname's first letter
      const b = surnameBudget(realLast.length);
      if (distance(lastTyped, realLast, b) > b) return false;
    }
    if (realFirst) {
      const f = t[0];
      const same = f === realFirst || (CANON_FIRST.get(f) || f) === (CANON_FIRST.get(realFirst) || realFirst);
      const b = firstBudget(realFirst.length);
      if (!same && distance(f, realFirst, b) > b) return false;
    }
    return true;
  }

  // One word counts as a player only when it is his nickname. A word that is also a surname belongs
  // to the best-known holder of that surname, so "Ward" is not the 1920s player listed as "? Ward",
  // "Walker" is not Rick Walker by way of an alias, and "Bradford" is not Brad Ford.
  function nicknameIds(db, k) {
    const ids = db.byKey.get(k);
    if (!ids) return null;
    if (!db.byLast.has(k)) return ids;
    const best = Math.min(...ids);
    return !db.keyLast.has(k) && db.last[best] !== k && best < db.byLast.get(k)[0] ? ids : null;
  }

  // Themed prompts overlap, so one obscure teammate could answer several. There, everyone but the
  // anchor counts once; `used` lists the players already taken today.
  function judge(db, prompt, input, used = []) {
    const r = judgeName(db, prompt, input);
    const meant = soundAlikes(db, prompt, r);
    if (meant.length) return { kind: "ask", ids: meant };
    if (prompt.wanted !== undefined && r.kind === "hit" && r.score.id !== prompt.wanted) return { kind: "nofit", ids: [r.score.id], readAs: r.readAs };
    if (r.kind !== "hit" || prompt.anchor === undefined) return r;
    return !(prompt.anchorRepeats && r.score.id === prompt.anchor) && used.includes(r.score.id) ? { kind: "used", id: r.score.id } : r;
  }

  function judgeName(db, prompt, input) {
    const nameParts = (t, cand) => partsMatch(db, t, cand);
    const t = tokens(input);
    if (!t.length) return { kind: "empty" };
    const k = nameKey(input);
    const named = clearSurname(db, prompt, t);
    if (named !== null) return { kind: "hit", score: scoreOf(db, prompt, named), sharedName: false };
    // Otherwise one word only works as an exact nickname ("Sweetness", "Megatron").
    if (t.length === 1 && !nicknameIds(db, k)) {
      const ids = nearMisses(db, prompt, t);
      return ids.length ? { kind: "ask", ids } : { kind: "oneword", holders: (db.byLast.get(k) || []).length };
    }

    const resolve = (ids, readAs) => {
      const valid = ids.filter((id) => prompt.valid.has(id));
      if (!valid.length) return { kind: "nofit", ids, readAs };
      // Several players share the name: count the most famous one that fits.
      return { kind: "hit", score: scoreOf(db, prompt, Math.min(...valid)), readAs, sharedName: ids.length > 1 };
    };

    if (db.byKey.has(k)) return resolve(db.byKey.get(k));

    // Typo search over every known name. Generous on the whole name, stricter on the surname so a
    // made-up surname can't drift onto a real player ("Antonio Bowl" is not Antonio Brown).
    const budget = fuzzBudget(k.length);
    const lastTyped = t[t.length - 1];
    const found = [];
    for (let len = k.length - budget; len <= k.length + budget; len++) {
      for (const cand of db.byLen.get(len) || []) {
        const d = distance(k, cand, budget);
        if (d > budget) continue;
        const ids = db.byKey.get(cand);
        const best = Math.min(...ids);
        // Players listed without a first name ("? Rice") only count when typed exactly.
        if (!db.keyLast.has(cand) || !nameParts(t, cand)) continue;
        found.push({ cand, d, best, fits: ids.some((id) => prompt.valid.has(id)) });
      }
    }
    if (!found.length) {
      const ids = nearMisses(db, prompt, t);
      return ids.length ? { kind: "ask", ids } : { kind: "unknown" };
    }
    // Closest spelling wins; on a tie, give the guesser the player who fits, then the best known.
    found.sort((a, b) => a.d - b.d || b.fits - a.fits || a.best - b.best);
    // One letter off is played as typed. Anything further is a question, not a decision.
    if (found[0].d > 1) {
      const closest = found.reduce((a, b) => (b.d < a.d || (b.d === a.d && b.best < a.best) ? b : a)).best;
      const others = nearMisses(db, prompt, t).filter((id) => db.key[id] !== db.key[closest]);
      return { kind: "ask", ids: [closest, ...others].slice(0, 3) };
    }
    const ids = db.byKey.get(found[0].cand);
    return resolve(ids, db.P.name[Math.min(...ids)]);
  }

  // "Did you mean?" for guesses too far off to correct silently. Compares first and last name
  // separately, by spelling and by sound ("Soo" / "Suh"). Only players rated 2 or higher are offered,
  // so a made-up name can't fish out a deep ball.
  const sound = (w) => w
    .replace(/ph/g, "f").replace(/ck|q/g, "k").replace(/c(?=[eiy])/g, "s").replace(/c(?!h)/g, "k")
    .replace(/[zx]/g, "s").replace(/w/g, "u").replace(/(.)h/g, "$1").replace(/[aeiouy]+/g, "a").replace(/(.)\1+/g, "$1");
  const alike = (a, b) => 1 - distance(a, b, 99) / Math.max(a.length, b.length);
  function likeness(a, b) {
    if (a === b) return 1;
    const spelled = alike(a, b);
    return Math.max(spelled, (spelled + alike(sound(a), sound(b))) / 2);
  }
  // "Derrick Carr" is a real player, a 1991 Ram, but nearly everyone typing it means Derek Carr. When
  // a guess lands on a little-known player who would be a miss, ask about the well-known ones with the
  // same last name and a first name that sounds the same. Asked whether or not they fit, so the
  // question is never a hint.
  function soundAlikes(db, prompt, r) {
    const miss = r.kind === "nofit" ? Math.min(...r.ids) : r.kind === "hit" && prompt.wanted !== undefined ? r.score.id : null;
    if (miss === null || miss === prompt.wanted || db.P.fame[miss] >= SURNAME_MIN_FAME) return [];
    const first = (id) => db.norm[id].split(" ")[0];
    const f = first(miss);
    return (db.byLast.get(db.last[miss]) || []).filter((id) => {
      const g = first(id);
      return db.P.fame[id] >= SURNAME_MIN_FAME && db.key[id] !== db.key[miss] && Math.min(f.length, g.length) >= 4
        && sound(f) === sound(g) && likeness(f, g) >= 0.75;
    }).slice(0, 3);
  }
  const namesCache = new WeakMap();
  function knownNames(db) {
    if (!namesCache.has(db)) {
      const out = [];
      for (let id = 0; id < db.count; id++) {
        if (db.P.fame[id] < SURNAME_MIN_FAME) continue;
        for (const n of [db.P.name[id], ...(db.P.alt[id] || [])]) {
          const t = tokens(n);
          if (t.length > 1) out.push({ id, first: t[0], last: t.slice(1).join("") });
          if (t.length > 2 && !PARTICLES.has(t[t.length - 2])) out.push({ id, first: t[0], last: t[t.length - 1] });
        }
      }
      namesCache.set(db, out);
    }
    return namesCache.get(db);
  }
  function nearMisses(db, prompt, t, limit = 3) {
    const bareSurname = t.length === 1;
    if (bareSurname && prompt.aboutLast) return [];
    // "terry" on "Name a player named Terry" repeats the question; it is not a guess at a surname.
    if (bareSurname && prompt.named === (CANON_FIRST.get(t[0]) || t[0])) return [];
    const exact = surnameMatches(db, prompt, t, limit);
    if (exact.length) return exact;
    const first = bareSurname ? "" : t[0];
    const last = bareSurname ? t[0] : t.slice(1).join("");
    if (last.length < 3) return [];
    const canon = (f) => CANON_FIRST.get(f) || f;
    const holders = (l) => (db.byLast.get(l) || []).length;
    if (bareSurname && holders(last) > SURNAME_MAX_SHARED) return []; // "smith" is not a typo of anything
    const common = (n) => Math.max(holders(n.last), holders(db.last[n.id])) > SURNAME_MAX_SHARED;
    const best = new Map();
    for (const n of knownNames(db)) {
      if (n.last[0] !== last[0] && sound(n.last)[0] !== sound(last)[0]) continue;
      const l = likeness(last, n.last);
      if (l < 0.6) continue;
      let score;
      if (bareSurname) {
        if (last.length < 5 || l < 0.8 || common(n)) continue;
        score = l;
      } else {
        const f = canon(first) === canon(n.first) ? 1 : likeness(first, n.first);
        // Right surname, wrong first name: fine to ask, unless the surname is the whole question
        // or too common to mean anyone in particular.
        const rareLast = l === 1 && !prompt.aboutLast && db.P.fame[n.id] >= WRONG_FIRST_MIN_FAME && !common(n);
        const longFirst = first.length >= 6 && f >= 0.85; // "Ndamakong Soo"
        if (!(rareLast || (longFirst && l >= 0.65) || (f >= 0.6 && l >= 0.7))) continue;
        score = l + f;
      }
      if (score > (best.get(n.id) || 0)) best.set(n.id, score);
    }
    const ranked = [...best].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    // Drop stragglers: with a clear front-runner, don't pad the list.
    return ranked.filter(([, sc]) => sc >= ranked[0][1] - 0.25).slice(0, limit).map(([id]) => id);
  }

  // A rare last name says who is meant: "ingold" for a Charger and Dolphin is Alec Ingold. It plays
  // as typed when few players ever had it and one clearly fits. Anyone it would score as a deep ball
  // still takes the full name, so typing surnames at random can't turn up a touchdown.
  const RARE_SURNAME = 5;
  function clearSurname(db, prompt, t) {
    if (prompt.aboutLast) return null;
    if (t.length > 2 || (t.length === 2 && !PARTICLES.has(t[0]))) return null;
    const k = t.join("");
    const ids = db.byLast.get(k);
    if (!ids || ids.length > RARE_SURNAME) return null;
    if ((db.firstCount.get(k) || 0) > ids.length) return null; // more likely half of a full name
    const fits = ids.filter((id) => prompt.valid.has(id));
    if (!fits.length) return null;
    const known = (id) => db.P.fame[id] >= SURNAME_MIN_FAME;
    if (known(ids[0]) && ids[0] !== fits[0]) return null; // they mean the famous one, who doesn't fit
    if (fits.length > 1 && known(fits[1])) return null; // two well-known players fit: ask which
    return scoreOf(db, prompt, fits[0]).tier < 5 ? fits[0] : null;
  }

  // A last name on its own ("sapp") offers the players people mean by it. Three limits keep it from
  // feeding answers: the surname can't be a common one ("smith" offers nobody), only players rated
  // 2 or higher are offered (so never a deep ball; that takes the full name), and it is off for
  // prompts about the last name itself, where typing "swift" would hand over an animal.
  const SURNAME_MAX_SHARED = 50;
  const SURNAME_MATCH = 0.85;
  const SURNAME_MIN_FAME = 200;
  const WRONG_FIRST_MIN_FAME = 300; // "Marcus Sapp" asks about Warren; "Robert Rodriguez" asks about nobody
  function surnameMatches(db, prompt, t, limit) {
    if (prompt && prompt.aboutLast) return [];
    if (t.length > 2 || (t.length === 2 && !PARTICLES.has(t[0]))) return [];
    const k = t.join("");
    let hit = db.byLast.has(k) ? k : null;
    if (!hit) {
      // Same slack as full names: one wrong letter once a surname has seven.
      let best = Infinity;
      for (const [cand, ids] of db.byLast) {
        const allowed = Math.floor(cand.length * (1 - SURNAME_MATCH) + 1e-9);
        if (!allowed || cand[0] !== k[0] || Math.abs(cand.length - k.length) > allowed) continue;
        if (distance(k, cand, allowed) <= allowed && ids[0] < best) { best = ids[0]; hit = cand; }
      }
    }
    if (!hit) return [];
    const ids = db.byLast.get(hit);
    if (ids.length > SURNAME_MAX_SHARED) return [];
    return ids.filter((id) => db.P.fame[id] >= SURNAME_MIN_FAME).slice(0, limit);
  }

  // Examples for the post-play board: the most famous names in each tier.
  function boardOf(db, prompt, perTier = 5) {
    const tiers = [];
    for (let t = 5; t >= 1; t--) {
      const ids = prompt.answers.filter((a) => a.tier === t).map((a) => a.id);
      tiers.push({ ...TIERS[t], total: ids.length, examples: ids.slice(0, perTier) });
    }
    return tiers;
  }

  // ---------------------------------------------------------------- calendar

  function easternDate(now = new Date()) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  }
  function puzzleNumber(now = new Date()) {
    return Math.round((Date.parse(easternDate(now)) - Date.parse(LAUNCH)) / 864e5) + 1;
  }
  function dateForPuzzle(n) {
    return new Date(Date.parse(LAUNCH) + (n - 1) * 864e5 + 12 * 3600e3);
  }
  function secondsToMidnightEastern(now = new Date()) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: TIMEZONE, hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(now);
    const get = (t) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return Math.max(0, 86400 - (get("hour") * 3600 + get("minute") * 60 + get("second")));
  }

  // ---------------------------------------------------------------- results

  // `bonus` is the bonus play of a themed puzzle, once made; `bonusMax` is the most it could have paid.
  function summarize(plays, bonus, bonusMax = BONUS_YARDS) {
    return {
      total: plays.reduce((s, p) => s + (p.yards || 0), 0) + (bonus ? bonus.yards : 0),
      touchdowns: plays.filter((p) => p.yards >= TD_YARDS).length,
      max: PLAYS_PER_DAY * TD_YARDS + (bonus ? bonusMax : 0),
    };
  }
  function playEmoji(play) {
    if (!play.yards) return "⬛";
    return TIERS.find((t) => t && t.yards === play.yards)?.emoji || "⬜";
  }
  function shareText(n, plays, url, bonus) {
    const s = summarize(plays, bonus);
    const row = plays.map(playEmoji).join("") + (bonus ? ` ${bonus.yards ? "⭐" : "⬛"}${bonus.yards && bonus.after < PLAYS_PER_DAY ? ` after play ${bonus.after}` : ""}` : "");
    const lines = [`Deep Ball No. ${n}`, `${s.total} yds · ${s.touchdowns} TD`, row];
    if (url) lines.push(url);
    return lines.join("\n");
  }

  const api = {
    PLAYS_PER_DAY, PLAY_SECONDS, LAUNCH, TIERS, TD_YARDS, CATALOG, THEMES, BONUS_YARDS, WEEKLY_LEVELS, earlyCall, callYards, INTRO_EXAMPLE,
    normalize, nameKey, distance, createDB, buildPrompt, themeSpecs, puzzleFor, themeFor, themeDay, bonusPrompt, judge, scoreOf, boardOf, rng,
    easternDate, puzzleNumber, dateForPuzzle, secondsToMidnightEastern, summarize, playEmoji, shareText,
  };
  if (isNode) module.exports = api;
  else root.DeepBall = Object.assign(root.DeepBall || {}, api);
})(this);
