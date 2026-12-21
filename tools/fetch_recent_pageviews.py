#!/usr/bin/env python3
"""Fetch 60-day English Wikipedia pageviews for young players (.cache/wikidata_young.csv).

Rookies are missing from the main fetch (they have no Pro Football Reference link in Wikidata yet),
and they are exactly who fans know right now. This uses the Wikimedia per-article REST endpoint,
one title per request at a pace the rate limiter accepts, and merges results into .cache/pageviews.json.

Usage: python3 tools/fetch_recent_pageviews.py
"""
import csv
import datetime
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, ".cache", "wikidata_young.csv")
OUT = os.path.join(ROOT, ".cache", "pageviews.json")
UA = "DeepBallTriviaBuild/0.1 (static data build; serial, low volume)"
API = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/{}/daily/{}/{}"


pace = 0.5  # seconds between requests; grows whenever the API says we are too fast


def views(title, start, end):
    global pace
    url = API.format(urllib.parse.quote(title.replace(" ", "_"), safe=""), start, end)
    wait = 5
    for _ in range(8):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            d = json.load(urllib.request.urlopen(req, timeout=30))
            return sum(i["views"] for i in d.get("items", []))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return 0
            if e.code == 429:
                wait = max(wait, int(e.headers.get("Retry-After") or 0) + 1)
                pace = min(pace * 1.3, 10)
            print("HTTP", e.code, "sleep", wait, "pace", round(pace, 2), flush=True)
        except Exception as e:  # network hiccup
            print("error", e, flush=True)
        time.sleep(wait)
        wait = min(wait * 2, 120)
    return None


def main():
    end = datetime.date.today() - datetime.timedelta(days=1)
    start = end - datetime.timedelta(days=59)
    fmt = lambda d: d.strftime("%Y%m%d")
    with open(SRC, newline="") as fh:
        titles = sorted({r["title"] for r in csv.DictReader(fh)})
    res = json.load(open(OUT)) if os.path.exists(OUT) else {}
    todo = [t for t in titles if not res.get(t)]
    print(len(todo), "titles to fetch", flush=True)
    failed = 0
    for i, t in enumerate(todo):
        v = views(t, fmt(start), fmt(end))
        if v is None:
            failed += 1
        elif v:
            res[t] = v
        if i % 25 == 24:
            json.dump(res, open(OUT + ".tmp", "w"))
            os.replace(OUT + ".tmp", OUT)
            print(i + 1, "done", flush=True)
        time.sleep(pace)
    json.dump(res, open(OUT + ".tmp", "w"))
    os.replace(OUT + ".tmp", OUT)
    print("finished,", failed, "failed", flush=True)


if __name__ == "__main__":
    main()
