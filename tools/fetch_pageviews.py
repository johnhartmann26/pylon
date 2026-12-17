#!/usr/bin/env python3
"""Fetch 60-day English Wikipedia pageviews for every player article in .cache/wikidata.csv.

Wikipedia throttles hard, so this runs serially, backs off on HTTP 429, saves progress to
.cache/pageviews.json every few batches, and resumes where it stopped. Titles are fetched most
famous first (by Wikidata sitelinks), so a partial run still covers the names that matter most;
build_data.py estimates the rest.

Usage: python3 tools/fetch_pageviews.py
"""
import csv
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, ".cache", "wikidata.csv")
OUT = os.path.join(ROOT, ".cache", "pageviews.json")
UA = "DeepBallTriviaBuild/0.1 (static data build; serial, low volume)"


def main():
    sl = {}
    with open(SRC, newline="") as fh:
        for r in csv.DictReader(fh):
            sl[r["title"]] = max(sl.get(r["title"], 0), int(r["sl"] or 0))
    res = json.load(open(OUT)) if os.path.exists(OUT) else {}
    todo = sorted((t for t in sl if t not in res), key=lambda t: (-sl[t], t))
    batches = [todo[i:i + 50] for i in range(0, len(todo), 50)]
    print(len(todo), "titles to fetch in", len(batches), "batches", flush=True)
    for bi, b in enumerate(batches):
        q = urllib.parse.urlencode({"action": "query", "prop": "pageviews", "titles": "|".join(b),
                                    "pvipdays": "60", "format": "json", "formatversion": "2"})
        wait = 5
        while True:
            try:
                req = urllib.request.Request("https://en.wikipedia.org/w/api.php?" + q, headers={"User-Agent": UA})
                d = json.load(urllib.request.urlopen(req, timeout=60))
                break
            except urllib.error.HTTPError as e:
                ra = e.headers.get("Retry-After")
                w = int(ra) if ra and ra.isdigit() else wait
                print("HTTP", e.code, "sleep", w, flush=True)
                time.sleep(w)
                wait = min(wait * 2, 300)
            except Exception as e:  # network hiccup
                print("error", e, flush=True)
                time.sleep(wait)
                wait = min(wait * 2, 300)
        norm = {n["to"]: n["from"] for n in d.get("query", {}).get("normalized", [])}
        for p in d["query"]["pages"]:
            pv = p.get("pageviews") or {}
            res[norm.get(p["title"], p["title"])] = sum(v or 0 for v in pv.values())
        if bi % 5 == 0:
            json.dump(res, open(OUT, "w"))
            print("batch", bi + 1, "of", len(batches), flush=True)
        time.sleep(1.5)
    json.dump(res, open(OUT, "w"))
    print("done", len(res), flush=True)


if __name__ == "__main__":
    main()
