#!/usr/bin/env python3
"""Build js/players-data.js from public sources.

Sources (cached in .cache/, which is gitignored):
  - nflverse season rosters 1920-2025  (who played where, position, college, birth date)
  - nflverse combine.csv               (combine and pro day numbers, draft classes 2000 on)
  - nflverse players.csv               (IDs and draft info for 1970+)
  - Wikidata                           (Pro Football Reference ID -> English Wikipedia article)
  - Wikipedia pageviews                (fetched separately by tools/fetch_pageviews.py)

Fame = how likely a fan is to come up with a player. It blends recent English Wikipedia
pageviews with the number of Wikipedia language editions covering the player, so a
1960s legend still outranks a current backup. Players with no article have fame 0.

Usage: python3 tools/build_data.py
"""
import bisect
import csv
import glob
import html
import json
import math
import os
import re
import sys
import unicodedata
import urllib.parse
import urllib.request
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, ".cache")
OUT = os.path.join(ROOT, "js", "players-data.js")
UA = "DeepBallTriviaBuild/0.1 (static data build)"
FIRST_SEASON, LAST_SEASON = 1920, 2026


def download(url, path):
    if os.path.exists(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    print("download", url, file=sys.stderr)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r, open(path + ".tmp", "wb") as f:
        f.write(r.read())
    os.replace(path + ".tmp", path)


def fetch_sources():
    rel = "https://github.com/nflverse/nflverse-data/releases/download"
    for y in range(FIRST_SEASON, LAST_SEASON + 1):
        download(f"{rel}/rosters/roster_{y}.csv", os.path.join(CACHE, "rosters", f"roster_{y}.csv"))
    download(f"{rel}/players/players.csv", os.path.join(CACHE, "players.csv"))
    download(f"{rel}/draft_picks/draft_picks.csv", os.path.join(CACHE, "draft_picks.csv"))
    download(f"{rel}/combine/combine.csv", os.path.join(CACHE, "combine.csv"))
    for y in range(LAST_SEASON - 3, LAST_SEASON + 1):
        download(f"{rel}/stats_player/stats_player_reg_{y}.csv", os.path.join(CACHE, "stats", f"stats_player_reg_{y}.csv"))
    wd = os.path.join(CACHE, "wikidata.csv")
    if not os.path.exists(wd):
        q = ("SELECT ?item ?pfr ?title ?dob ?sl WHERE { ?item wdt:P3561 ?pfr . "
             "?art schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title . "
             "OPTIONAL { ?item wdt:P569 ?dob } ?item wikibase:sitelinks ?sl }")
        data = urllib.parse.urlencode({"query": q}).encode()
        req = urllib.request.Request("https://query.wikidata.org/sparql", data=data,
                                     headers={"User-Agent": UA, "Accept": "text/csv"})
        with urllib.request.urlopen(req, timeout=300) as r, open(wd, "wb") as f:
            f.write(r.read())
    # Rookies get Wikipedia articles long before Wikidata links them to Pro Football Reference, so
    # also pull young American football players without a PFR id; they match by name + birth date.
    young = os.path.join(CACHE, "wikidata_young.csv")
    if not os.path.exists(young):
        q = ("SELECT ?item ?pfr ?title ?dob ?sl WHERE { ?item wdt:P106 wd:Q19204627 ; wdt:P569 ?dob . "
             "FILTER(?dob >= \"1999-01-01\"^^xsd:dateTime) FILTER NOT EXISTS { ?item wdt:P3561 [] } "
             "BIND(\"\" AS ?pfr) "
             "?art schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title . "
             "?item wikibase:sitelinks ?sl }")
        data = urllib.parse.urlencode({"query": q}).encode()
        req = urllib.request.Request("https://query.wikidata.org/sparql", data=data,
                                     headers={"User-Agent": UA, "Accept": "text/csv"})
        with urllib.request.urlopen(req, timeout=300) as r, open(young, "wb") as f:
            f.write(r.read())


# ---------------------------------------------------------------- franchises

# Current franchise for a (roster code, season). Defunct teams map to None.
def franchise(code, s):
    simple = {
        "ATL": "ATL", "CAR": "CAR", "DEN": "DEN", "GB": "GB", "JAX": "JAX", "NO": "NO", "NYJ": "NYJ",
        "NYT": "NYJ", "PHI": "PHI", "PIT": "PIT", "SEA": "SEA", "SF": "SF", "TB": "TB",
        "PHO": "ARI", "ARI": "ARI", "ARZ": "ARI", "CHC": "ARI", "RAM": "LAR", "SL": "LAR",
        "SD": "LAC", "LAC": "LAC", "TEX": "KC", "OAK": "LV", "RAI": "LV", "LV": "LV", "IND": "IND",
        "BLT": "BAL", "HST": "HOU", "TEN": "TEN", "CLV": "CLE", "NE": "NE", "DEC": "CHI",
        "CHS": "CHI", "CHB": "CHI", "CHI": "CHI", "POR": "DET", "NYG": "NYG", "NY": "NYG",
    }
    if code in simple:
        return simple[code]
    rules = {
        "STL": [(1960, 1987, "ARI"), (1995, 2001, "LAR")],
        "LA": [(1995, 2100, "LAR")],
        "CLE": [(1937, 1945, "LAR"), (1946, 2100, "CLE")],
        "KC": [(1963, 2100, "KC")],
        "BAL": [(1953, 1983, "IND"), (1996, 2100, "BAL")],
        "HOU": [(1960, 1996, "TEN"), (2002, 2100, "HOU")],
        "BOS": [(1932, 1936, "WAS"), (1960, 2100, "NE")],
        "WAS": [(1937, 2100, "WAS")],
        "DET": [(1934, 2100, "DET")],
        "MIN": [(1961, 2100, "MIN")],
        "CIN": [(1968, 2100, "CIN")],
        "MIA": [(1966, 2100, "MIA")],
        "BUF": [(1960, 2100, "BUF")],
        "DAL": [(1960, 2100, "DAL")],
    }
    for lo, hi, f in rules.get(code, []):
        if lo <= s <= hi:
            return f
    return None


FRANCHISES = ["ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE", "DAL", "DEN", "DET", "GB", "HOU", "IND",
              "JAX", "KC", "LV", "LAC", "LAR", "MIA", "MIN", "NE", "NO", "NYG", "NYJ", "PHI", "PIT", "SF", "SEA",
              "TB", "TEN", "WAS"]

POS = {
    "QB": "Q", "RB": "R", "FB": "R", "WR": "W", "TE": "T",
    "OL": "O", "T": "O", "G": "O", "C": "O",
    "DL": "D", "DE": "D", "DT": "D", "NT": "D",
    "LB": "L", "OLB": "L", "MLB": "L", "ILB": "L",
    "DB": "B", "CB": "B", "SS": "B", "FS": "B", "S": "B",
    "K": "K", "P": "P", "LS": "S",
}


def norm(s):
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn").lower()
    s = re.sub(r"['’`.]", "", s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    s = re.sub(r" (jr|sr|ii|iii|iv)$", "", s)
    return s


def college_names():
    """Spelling found in the sources -> the name the game uses (tools/colleges.csv)."""
    with open(os.path.join(ROOT, "tools", "colleges.csv"), newline="") as fh:
        return {r["found"]: r["name"] for r in csv.DictReader(line for line in fh if not line.startswith("#"))}


NOT_A_COLLEGE = {"", "NA", "No College", "Unknown"}


def schools(raw, names):
    """'Oklahoma; Texas A&amp;M' -> ['Oklahoma', 'Texas A&M']. Transfers count for every school."""
    out = []
    for c in html.unescape(raw or "").split(";"):
        c = names.get(c.strip(), c.strip())
        if c not in NOT_A_COLLEGE and c not in out:
            out.append(c)
    return out


class DSU:
    def __init__(self):
        self.p = {}

    def find(self, x):
        self.p.setdefault(x, x)
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[rb] = ra


# Combine position -> the game positions he may have ended up at, as evidence that a name match is him.
COMBINE_POS = {
    "QB": "QW", "RB": "RW", "FB": "RTL", "WR": "WBTR", "TE": "TOWR", "OT": "OD", "OG": "OD", "C": "O", "G": "O", "OL": "O",
    "DE": "DL", "DT": "DO", "DL": "DL", "EDGE": "DL", "OLB": "LDB", "ILB": "L", "LB": "LDB",
    "CB": "BW", "CB/WR": "BW", "S": "BL", "SAF": "BL", "DB": "BL", "K": "KP", "P": "KP", "LS": "SOTL",
}


def combine_results(players):
    """Player key -> [40 time, bench reps, vertical, broad jump, weight], 0 where he has no number.

    nflverse combine results, draft classes 2000 on. Some numbers come from pro days: all of 2021,
    when there was no combine, and a few others. A row belongs to a player who entered the league
    around that year and shares its Pro Football Reference id, or its name plus school or position.
    """
    school = lambda c: norm(re.sub(r"\bSt\.", "State", re.sub(r"\bCol\.", "College", c)))
    by_pfr, by_name, by_last = defaultdict(set), defaultdict(set), defaultdict(set)
    for k, p in players.items():
        if "display" not in p or not p["seasons"]:
            continue
        for i in p["pfr"]:
            by_pfr[i].add(k)
        for n in p["names"]:
            by_name[norm(n).replace(" ", "")].add(k)
            by_last[norm(n).split(" ")[-1]].add(k)
    found, unmatched = defaultdict(list), []
    with open(os.path.join(CACHE, "combine.csv"), newline="") as fh:
        for r in csv.DictReader(fh):
            nums = [float(r[c] or 0) for c in ("forty", "bench", "vertical", "broad_jump")]
            if not any(nums):
                continue
            y, name = int(r["season"]), norm(r["player_name"])
            entered = lambda k: y - 1 <= min(players[k]["seasons"]) <= y + 4
            surname = lambda k: any(norm(n).split(" ")[-1] == name.split(" ")[-1] for n in players[k]["names"])
            same_school = lambda k: school(r["school"]) in {school(c) for c in players[k]["college"]}
            same_pos = lambda k: bool(players[k]["pos"]) and players[k]["pos"].most_common(1)[0][0] in COMBINE_POS[r["pos"]]
            named = [k for k in by_name.get(name.replace(" ", ""), ()) if entered(k)]
            short = lambda k: any(norm(n)[:3] == name[:3] for n in players[k]["names"])  # Brad, Bradley
            tries = [
                [k for k in by_pfr.get(r["pfr_id"], ()) if entered(k) and (surname(k) or same_school(k) and same_pos(k))],
                [k for k in named if same_school(k) and same_pos(k)],
                [k for k in named if same_school(k)],
                [k for k in named if same_pos(k)],
                [k for k in by_last.get(name.split(" ")[-1], ()) if entered(k) and short(k) and same_school(k) and same_pos(k)],
            ]
            rank, ks = next(((-i, ks) for i, ks in enumerate(tries) if len(ks) == 1), (0, []))
            if len(ks) == 1:
                found[ks[0]].append((rank, nums + [float(r["wt"] or 0)]))
            elif r["draft_ovr"]:
                unmatched.append((int(r["draft_ovr"]), y, r["player_name"], r["pos"], r["school"]))
    out = {}
    for k, rows in found.items():
        best = [n for rank, n in rows if rank == max(rows)[0]]
        if len(best) == 1:
            out[k] = [int(v) if v == int(v) else v for v in best[0]]
    print(len(out), "players with combine numbers;", len(unmatched), "drafted players unmatched", file=sys.stderr)
    for u in sorted(unmatched)[:int(os.environ.get("SHOW_UNMATCHED", 0))]:
        print("  unmatched", *u, file=sys.stderr)
    return out


def recent_producers():
    """Squashed names of players with a starter-level regular season in the last four seasons."""
    names = set()
    for y in range(LAST_SEASON - 3, LAST_SEASON + 1):
        path = os.path.join(CACHE, "stats", f"stats_player_reg_{y}.csv")
        if not os.path.exists(path):
            continue
        with open(path, newline="") as fh:
            for r in csv.DictReader(fh):
                f = lambda k: float(r.get(k) or 0)
                if (f("passing_yards") >= 1500 or f("fantasy_points_ppr") >= 120 or f("def_sacks") >= 7
                        or f("def_interceptions") >= 4 or f("def_tackles_solo") + f("def_tackle_assists") >= 110):
                    names.add(norm(r["player_display_name"]).replace(" ", ""))
    return names


def apply_familiarity(out):
    """Blend hand ratings (tools/familiarity.csv, 1-5) with the data signal.

    A rated player scores rating + up to 0.45 by his data fame among players with the same rating,
    so ratings set the band and data orders within it. Unrated players top out just under 2,
    scaled by data fame. A rating applies to the best-known player with that name.
    """
    ratings = {}
    with open(os.path.join(ROOT, "tools", "familiarity.csv"), newline="") as fh:
        for r in csv.DictReader(line for line in fh if not line.startswith("#")):
            ratings[norm(r["name"]).replace(" ", "")] = int(r["rating"])
    # Anyone with a real season lately is known to his team's fans at least: rate him 2 unless
    # rated by hand, so a 1,000-yard back can't be a deep ball before anyone gets to rating him.
    producers = recent_producers()
    for k in producers:
        ratings.setdefault(k, 2)
    print(len(producers), "recent producers (rated 2 unless rated by hand)", file=sys.stderr)
    best = {}
    for i, x in enumerate(out):
        k = norm(x["n"]).replace(" ", "")
        if k in ratings and (k not in best or x["f"] > out[best[k]]["f"]):
            best[k] = i
    rated = {i: ratings[k] for k, i in best.items()}
    by_band = defaultdict(list)
    for i, r in rated.items():
        by_band[r].append(out[i]["f"])
    for band in by_band.values():
        band.sort()
    top_unrated = max((x["f"] for i, x in enumerate(out) if i not in rated), default=1) or 1
    for i, x in enumerate(out):
        x["data"] = x["f"]
        if i in rated:
            band = by_band[rated[i]]
            pct = (bisect.bisect_left(band, x["f"]) / max(1, len(band) - 1)) if len(band) > 1 else 0.5
            x["f"] = round(rated[i] + 0.45 * pct, 3)
        else:
            x["f"] = round(1.9 * x["f"] / top_unrated, 3)
    print(len(rated), "players rated by hand", file=sys.stderr)


def main():
    fetch_sources()

    rows = []
    for f in sorted(glob.glob(os.path.join(CACHE, "rosters", "roster_*.csv"))):
        with open(f, newline="") as fh:
            rows.extend(csv.DictReader(fh))
    print(len(rows), "roster rows", file=sys.stderr)

    # Identity: link rows that share a GSIS id, a PFR id, or name + birth date.
    dsu = DSU()
    row_key = []
    for i, r in enumerate(rows):
        name = norm(r["full_name"])
        keys = []
        if r["gsis_id"]:
            keys.append("g:" + r["gsis_id"])
        if r["pfr_id"]:
            keys.append("p:" + r["pfr_id"])
        if r["birth_date"] and name:
            keys.append(f"n:{name}|{r['birth_date']}")
        if not keys:
            keys.append(f"x:{name}|{r['college']}")
        for k in keys[1:]:
            dsu.union(keys[0], k)
        row_key.append(keys[0])

    aliases = college_names()
    players = defaultdict(lambda: {"names": Counter(), "last_name_season": 0, "pos": Counter(), "teams": set(),
                                   "seasons": set(), "team_seasons": set(), "college": Counter(), "gsis": set(), "pfr": set(), "dob": set()})
    for r, k in zip(rows, row_key):
        p = players[dsu.find(k)]
        s = int(r["season"])
        if not r["full_name"]:
            continue
        if s >= p["last_name_season"]:
            p["last_name_season"] = s
            p["display"] = r["full_name"].strip()
        p["names"][r["full_name"].strip()] += 1
        if r["position"] in POS:
            p["pos"][POS[r["position"]]] += 1
        fr = franchise(r["team"], s)
        if fr:
            p["teams"].add(fr)
            p["team_seasons"].add((fr, s))
        p["seasons"].add(s)
        p["college"].update(schools(r["college"], aliases))
        if r["gsis_id"]:
            p["gsis"].add(r["gsis_id"])
        if r["pfr_id"]:
            p["pfr"].add(r["pfr_id"])
        if r["birth_date"]:
            p["dob"].add(r["birth_date"])

    # Fill PFR ids and draft info from players.csv.
    by_gsis = {}
    with open(os.path.join(CACHE, "players.csv"), newline="") as fh:
        for r in csv.DictReader(fh):
            by_gsis[r["gsis_id"]] = r
    for p in players.values():
        for g in p["gsis"]:
            r = by_gsis.get(g)
            if r:
                if r["pfr_id"]:
                    p["pfr"].add(r["pfr_id"])
                if r["birth_date"]:
                    p["dob"].add(r["birth_date"])
                if r["draft_round"]:
                    p["draft_round"] = int(float(r["draft_round"]))
                p["college"].update(schools(r["college_name"], aliases))

    # Wikipedia match, strictest first: PFR id; squashed name + birth date; birth date + surname
    # inside the article title (Ed "Too Tall" Jones); a name that is unique on both sides.
    sq = lambda s: norm(s).replace(" ", "")
    title_name = lambda t: re.sub(r'"[^"]*"\s*', "", re.sub(r"\s*\(.*\)$", "", t))
    wd_by_pfr, wd_by_name_dob, wd_by_dob, wd_by_name = {}, defaultdict(set), defaultdict(set), defaultdict(set)
    wd_rec = {}
    wd_rows = []
    for fname in ("wikidata.csv", "wikidata_young.csv"):
        path = os.path.join(CACHE, fname)
        if os.path.exists(path):
            with open(path, newline="") as fh:
                wd_rows.extend(csv.DictReader(fh))
    for r in wd_rows:
            qid = r["item"].rsplit("/", 1)[-1]
            if qid in wd_rec:
                continue
            rec = (r["title"], int(r["sl"] or 0), qid)
            wd_rec[qid] = rec
            if r["pfr"]:
                wd_by_pfr[r["pfr"].split("/")[-1]] = rec
            wd_by_name[sq(title_name(r["title"]))].add(qid)
            if re.match(r"\d{4}-\d\d-\d\d", r["dob"] or ""):
                dob = r["dob"][:10]
                wd_by_name_dob[(sq(title_name(r["title"])), dob)].add(qid)
                wd_by_dob[dob].add(qid)
    wd_alias = defaultdict(set)
    alias_path = os.path.join(CACHE, "wikidata_aliases.csv")
    if os.path.exists(alias_path):
        with open(alias_path, newline="") as fh:
            for r in csv.DictReader(fh):
                wd_alias[r["item"].rsplit("/", 1)[-1]].add(r["alias"].strip())
    # Hand-kept nicknames Wikidata lacks (tools/nicknames.csv), keyed by squashed player name.
    curated = defaultdict(set)
    with open(os.path.join(ROOT, "tools", "nicknames.csv"), newline="") as fh:
        for r in csv.DictReader(fh):
            curated[norm(r["name"]).replace(" ", "")].add(r["nickname"].strip())
    roster_name_count = Counter(sq(p["display"]) for p in players.values() if "display" in p)

    def match(p):
        for pfr in p["pfr"]:
            if pfr in wd_by_pfr:
                return wd_by_pfr[pfr]
        name = sq(p["display"])
        last = norm(p["display"]).split(" ")[-1]
        for dob in p["dob"]:
            c = wd_by_name_dob.get((name, dob))
            if c and len(c) == 1:
                return wd_rec[next(iter(c))]
        for dob in p["dob"]:
            c = [q for q in wd_by_dob.get(dob, ()) if last in norm(wd_rec[q][0]).split(" ")]
            if len(c) == 1:
                return wd_rec[c[0]]
        c = wd_by_name.get(name)
        if c and len(c) == 1 and roster_name_count[name] == 1:
            return wd_rec[next(iter(c))]
        return None

    def clean_alias(a):
        a = re.sub(r'"([^"]*)"', r"\1", a).strip()
        if not a or len(a) < 3 or len(a) > 40 or re.search(r"\d", a) or len(a.split()) > 4:
            return None
        return a

    pv_path = os.path.join(CACHE, "pageviews.json")
    pageviews = json.load(open(pv_path)) if os.path.exists(pv_path) else {}
    print(len(pageviews), "pageview entries", file=sys.stderr)

    # Titles not fetched yet get the median pageviews of fetched titles with the same sitelink count.
    sl_of = {}
    for rec in wd_by_pfr.values():
        sl_of[rec[0]] = rec[1]
    buckets = defaultdict(list)
    for title, views in pageviews.items():
        if title in sl_of:
            buckets[min(sl_of[title], 30)].append(views)
    median = {k: sorted(v)[len(v) // 2] for k, v in buckets.items() if len(v) >= 5}

    def views_for(title, sl):
        if title in pageviews:
            return pageviews[title]
        k = min(sl, 30)
        while k > 0 and k not in median:
            k -= 1
        return median.get(k, 0)

    # Football resume for players drafted since 1980 (nflverse draft picks, from Pro Football Reference).
    resume = {}
    with open(os.path.join(CACHE, "draft_picks.csv"), newline="") as fh:
        for r in csv.DictReader(fh):
            val = (0.8 * (r["hof"] == "TRUE") + 0.12 * min(int(r["probowls"] or 0), 8)
                   + 0.15 * min(int(r["allpro"] or 0), 5) + 0.004 * min(int(r["car_av"] or r["w_av"] or 0), 150))
            for key in (r["gsis_id"], r["pfr_player_id"]):
                if key:
                    resume[key] = max(resume.get(key, 0), val)

    combine = combine_results(players)
    out = []
    matched = 0
    for k, p in players.items():
        if "display" not in p or not p["seasons"]:
            continue
        rec = match(p)
        title, sl, qid = rec if rec else (None, 0, None)
        alts = set(n for n in p["names"] if n != p["display"])
        names_sq = {sq(n) for n in p["names"]}
        for n in names_sq:
            alts.update(curated.get(n, ()))
        if rec:
            for a in [title_name(title)] + sorted(wd_alias.get(qid, ())):
                a = clean_alias(a)
                if a and sq(a) != sq(p["display"]):
                    alts.add(a)
        if rec:
            matched += 1
        pv = views_for(title, sl) if title else 0
        # log-blend: 60-day views plus language editions (each edition ~ a durable mark of fame)
        seasons = sorted(p["seasons"])
        fame = 0.0
        if title:
            fame = math.log10(pv + 1) + 0.9 * math.log10(sl + 1) + 0.1
            # Fame earned outside football (actors, sprinters, wrestlers) shouldn't make a short
            # retired career an obvious NFL answer. Current players are exempt: rookies are who fans know now.
            if seasons[-1] < LAST_SEASON - 1:
                fame *= {1: 0.6, 2: 0.75, 3: 0.88}.get(len(seasons), 1.0)
        fame += max([resume.get(k, 0) for k in list(p["gsis"]) + list(p["pfr"])] or [0])
        out.append({
            "n": p["display"],
            "alt": sorted(alts),
            "f": round(fame, 3),
            "pos": p["pos"].most_common(1)[0][0] if p["pos"] else "",
            "t": sorted(p["teams"]),
            # Most seasons; a tie goes to the team he joined first.
            "pt": Counter(fr for fr, _ in sorted(p["team_seasons"], key=lambda x: (x[1], x[0]))).most_common(1)[0][0] if p["team_seasons"] else "",
            "y0": seasons[0], "y1": seasons[-1], "ns": len(seasons),
            "c": [c for c, _ in p["college"].most_common()],
            "dr": p.get("draft_round", 0),
            "cb": combine.get(k),
        })
    print(len(out), "players,", matched, "matched to Wikipedia", file=sys.stderr)
    apply_familiarity(out)

    out.sort(key=lambda x: (-x["f"], -x["ns"], x["n"]))  # ties: longer careers are easier to recall
    colleges = [c for c, _ in Counter(c for x in out for c in x["c"]).most_common()]
    cidx = {c: i for i, c in enumerate(colleges)}
    fidx = {f: i for i, f in enumerate(FRANCHISES)}

    def team_mask(ts):
        m = 0
        for t in ts:
            m |= 1 << fidx[t]
        return m

    data = {
        "franchises": FRANCHISES,
        "colleges": colleges,
        "name": [x["n"] for x in out],
        "alt": {i: x["alt"] for i, x in enumerate(out) if x["alt"]},
        "fame": [int(round(x["f"] * 100)) for x in out],
        "pos": "".join(x["pos"] or "-" for x in out),
        "teams": [team_mask(x["t"]) for x in out],
        "primary": [fidx[x["pt"]] if x["pt"] else -1 for x in out],
        "y0": [x["y0"] for x in out],
        "y1": [x["y1"] for x in out],
        "ns": [x["ns"] for x in out],
        # -1 for none known, an index for one school, a list of them for more.
        "college": [-1 if not x["c"] else cidx[x["c"][0]] if len(x["c"]) == 1 else [cidx[c] for c in x["c"]] for x in out],
        # [40 time, bench reps, vertical, broad jump, weight] going into the draft; 0 = no number.
        "combine": {i: x["cb"] for i, x in enumerate(out) if x["cb"]},
    }
    js = ("// Generated by tools/build_data.py. Do not edit by hand.\n"
          "// Sources: nflverse rosters 1920-2026, Wikidata, Wikipedia pageviews.\n"
          "(function (root) {\n  const PLAYERS = " + json.dumps(data, separators=(",", ":")) + ";\n"
          "  if (typeof module === \"object\" && module.exports) module.exports = PLAYERS;\n"
          "  else root.DeepBall = Object.assign(root.DeepBall || {}, { PLAYERS });\n})(this);\n")
    with open(OUT, "w") as fh:
        fh.write(js)
    print("wrote", OUT, f"{len(js) / 1e6:.2f} MB", file=sys.stderr)


if __name__ == "__main__":
    main()
