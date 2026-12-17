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


def get(params):
    q = urllib.parse.urlencode(params)
    wait = 5
    while True:
        try:
            req = urllib.request.Request("https://en.wikipedia.org/w/api.php?" + q, headers={"User-Agent": UA})
            return json.load(urllib.request.urlopen(req, timeout=60))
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


def main():
    sl = {}
    with open(SRC, newline="") as fh:
        for r in csv.DictReader(fh):
            sl[r["title"]] = max(sl.get(r["title"], 0), int(r["sl"] or 0))
    res = json.load(open(OUT)) if os.path.exists(OUT) else {}
    # A stored 0 is indistinguishable from "never returned", so fetch those again.
    res = {t: v for t, v in res.items() if v}
    todo = sorted((t for t in sl if t not in res), key=lambda t: (-sl[t], t))
    batches = [todo[i:i + 50] for i in range(0, len(todo), 50)]
    print(len(todo), "titles to fetch in", len(batches), "batches", flush=True)
    for bi, b in enumerate(batches):
        params = {"action": "query", "prop": "pageviews", "titles": "|".join(b),
                  "pvipdays": "60", "format": "json", "formatversion": "2"}
        cont = {}
        while True:  # the API returns pageviews for part of the batch and a pvipcontinue token for the rest
            d = get(dict(params, **cont))
            norm = {n["to"]: n["from"] for n in d.get("query", {}).get("normalized", [])}
            for page in d["query"]["pages"]:
                if "pageviews" in page:
                    res[norm.get(page["title"], page["title"])] = sum(v or 0 for v in page["pageviews"].values())
            if "continue" not in d:
                break
            cont = d["continue"]
            time.sleep(1.0)
        for t in b:  # article exists but has no views in the window
            res.setdefault(t, 0)
        if bi % 5 == 0:
            json.dump(res, open(OUT, "w"))
            print("batch", bi + 1, "of", len(batches), flush=True)
        time.sleep(1.0)
    json.dump(res, open(OUT, "w"))
    print("done", len(res), flush=True)


if __name__ == "__main__":
    main()
