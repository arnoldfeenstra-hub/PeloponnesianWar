"""Fetch the exact Wikipedia revisions that data/graph.raw.json already cites.

build.py records a revision id for every node. Re-reading those revisions lets a
parsing fix be applied without changing which text the cards quote or link to.
Responses are cached in pipeline/.cache, 50 revisions per request.
"""
import json
import os

import wiki

RAW = os.path.join(os.path.dirname(__file__), "..", "data", "graph.raw.json")


def wikitext_by_id(nodes):
    """{node id: wikitext of the revision recorded for it}"""
    by_rev = {n["revid"]: n["id"] for n in nodes}
    revs = sorted(by_rev)
    out = {}
    for i in range(0, len(revs), 50):
        cont = {}
        while True:
            d = wiki.api(action="query", revids="|".join(map(str, revs[i:i + 50])), prop="revisions",
                         rvprop="ids|content", rvslots="main", **cont)
            for p in d["query"].get("pages", []):
                for r in p.get("revisions", []):
                    text = r.get("slots", {}).get("main", {}).get("content")
                    if text and r["revid"] in by_rev:
                        out[by_rev[r["revid"]]] = text
            if "continue" not in d:
                break
            cont = dict(d["continue"])
        print(f"revisions {min(i + 50, len(revs))}/{len(revs)}", flush=True)
    return out


if __name__ == "__main__":
    nodes = json.load(open(RAW))["nodes"]
    got = wikitext_by_id(nodes)
    print("fetched", len(got), "of", len(nodes), "missing", [n["id"] for n in nodes if n["id"] not in got])
