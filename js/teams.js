// Team table: code -> [full name, aliases]. Aliases are matched after normalization
// (lowercase, no punctuation, no spaces), so "St. Louis Rams" and "stlouisrams" are the same key.
(function (root) {
  const TEAMS = {
    ARI: ["Arizona Cardinals", ["cardinals", "arizona", "ari", "cards", "st louis cardinals", "phoenix cardinals", "chicago cardinals"]],
    ATL: ["Atlanta Falcons", ["falcons", "atlanta", "atl"]],
    BAL: ["Baltimore Ravens", ["ravens", "baltimore", "bal"]],
    BUF: ["Buffalo Bills", ["bills", "buffalo", "buf"]],
    CAR: ["Carolina Panthers", ["panthers", "carolina", "car"]],
    CHI: ["Chicago Bears", ["bears", "chicago", "chi"]],
    CIN: ["Cincinnati Bengals", ["bengals", "cincinnati", "cincy", "cin"]],
    CLE: ["Cleveland Browns", ["browns", "cleveland", "cle"]],
    DAL: ["Dallas Cowboys", ["cowboys", "dallas", "dal"]],
    DEN: ["Denver Broncos", ["broncos", "denver", "den"]],
    DET: ["Detroit Lions", ["lions", "detroit", "det"]],
    GB: ["Green Bay Packers", ["packers", "green bay", "gb", "pack"]],
    HOU: ["Houston Texans", ["texans", "houston", "hou"]],
    IND: ["Indianapolis Colts", ["colts", "indianapolis", "indy", "ind", "baltimore colts"]],
    JAX: ["Jacksonville Jaguars", ["jaguars", "jags", "jacksonville", "jax"]],
    KC: ["Kansas City Chiefs", ["chiefs", "kansas city", "kc", "dallas texans"]],
    LV: ["Las Vegas Raiders", ["raiders", "las vegas", "vegas", "lv", "oakland raiders", "oakland", "los angeles raiders", "la raiders"]],
    LAC: ["Los Angeles Chargers", ["chargers", "lac", "san diego chargers", "san diego", "la chargers", "bolts"]],
    LAR: ["Los Angeles Rams", ["rams", "lar", "st louis rams", "la rams"]],
    MIA: ["Miami Dolphins", ["dolphins", "miami", "mia", "fins"]],
    MIN: ["Minnesota Vikings", ["vikings", "minnesota", "min", "vikes"]],
    NE: ["New England Patriots", ["patriots", "pats", "new england", "ne"]],
    NO: ["New Orleans Saints", ["saints", "new orleans", "nola"]],
    NYG: ["New York Giants", ["giants", "nyg", "ny giants"]],
    NYJ: ["New York Jets", ["jets", "nyj", "ny jets"]],
    PHI: ["Philadelphia Eagles", ["eagles", "philadelphia", "philly", "phi"]],
    PIT: ["Pittsburgh Steelers", ["steelers", "pittsburgh", "pit"]],
    SF: ["San Francisco 49ers", ["49ers", "niners", "forty niners", "san francisco", "sf"]],
    SEA: ["Seattle Seahawks", ["seahawks", "seattle", "sea", "hawks"]],
    TB: ["Tampa Bay Buccaneers", ["buccaneers", "bucs", "tampa bay", "tampa", "tb"]],
    TEN: ["Tennessee Titans", ["titans", "tennessee", "ten", "houston oilers", "oilers", "tennessee oilers"]],
    WAS: ["Washington Commanders", ["commanders", "washington", "was", "wsh", "redskins", "washington redskins", "washington football team", "football team"]],
  };

  if (typeof module === "object" && module.exports) module.exports = TEAMS;
  else root.DeepBall = Object.assign(root.DeepBall || {}, { TEAMS });
})(this);
