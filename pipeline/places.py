"""The map: where Wikipedia puts each event, who fought with what, and who moved where.

    python3 pipeline/places.py        reads data/graph.raw.json, writes data/map.raw.json

Positions come from the {{coord}} of the cited event article, or else from the article
on the place it names (campaigns.json says which; the card says so too). Forces and losses
are the infobox's own lines. campaigns.json only selects: this script stops if a number is
not in the infobox, a quoted sentence is not in the cited revision, or a stop on a route is
not named in its sentences.
"""
import json
import os
import re

import build
import pinned
import prose
import refine
import searoute
import wiki

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "map.raw.json")
C = json.load(open(os.path.join(HERE, "campaigns.json")))
BOX = "Template:Campaignbox Peloponnesian War"


PROBLEMS = []


def stop(msg):
    PROBLEMS.append(msg)


def coord(text):
    """[lon, lat] of an article's first {{coord}}."""
    for m in re.finditer(r"\{\{\s*coord\s*\|([^{}]*)\}\}", text, re.I):
        f = [x.strip() for x in m.group(1).split("|") if "=" not in x and ":" not in x]
        f = [x for x in f if re.fullmatch(r"-?\d+(\.\d+)?|[NSEW]", x)]
        hemi = [i for i, x in enumerate(f) if x in "NSEW"]
        if len(hemi) == 2:
            deg = lambda p: sum(float(v) / 60 ** i for i, v in enumerate(p))
            lat, lon = deg(f[:hemi[0]]), deg(f[hemi[0] + 1:hemi[1]])
            return [round(lon * (-1 if f[hemi[1]] == "W" else 1), 5), round(lat * (-1 if f[hemi[0]] == "S" else 1), 5)]
        if len(f) >= 2 and not hemi:
            return [round(float(f[1]), 5), round(float(f[0]), 5)]
    return None


def lines(raw):
    """An infobox list, line by line; headings (bold on Wikipedia) are marked."""
    raw = re.sub(r"\{\{\s*(plainlist|ubli?|unbulleted list|flatlist)\s*\|?", "\n", raw or "", flags=re.I)
    raw = re.sub(r"\{\{\s*(?:flag|sfn)[^{}]*\}\}", "", raw, flags=re.I)
    raw = re.sub(r"\|\s*(?=\[\[)", "\n", raw.replace("{{nbsp}}", " "))
    raw = re.sub(r"<ref[^>/]*/>|<ref.*?</ref>|<!--.*?-->", "", raw, flags=re.S)
    raw = re.sub(r"(?<!')'''(?!')(.+?)'''", r"\n@@\1\n", raw)
    out = []
    for part in re.split(r"\n\s*\*+|\n|<br\s*/?>|<hr\s*/?>|----+", raw):
        head = part.strip(" *").startswith("@@")
        t = refine.tidy(build.plain(part.replace("@@", ""))).strip(" ;,*:}|")
        if t and re.search(r"\w", t):
            out.append({"t": t, "h": True} if head else {"t": t})
    return out


def side_of(names, ids, polity):
    text = " ".join(names)
    if re.search(r"\bAthens\b|Delian League", text) and not re.search(r"\bSparta\b|Peloponnesian League", text):
        return "athens"
    if re.search(r"\bSparta\b|Peloponnesian League", text):
        return "sparta"
    known = [polity[i].get("side") for i in ids if polity.get(i, {}).get("side")]
    return max(set(known), key=known.count) if known else None


def winner(result, sides):
    """1 or 2 if the infobox result names that side's belligerents as victors, else 0."""
    m = re.match(r"(.*?)\bvictory", result or "", re.I | re.S)
    if not m:
        return 0
    hits = []
    for s in sides:
        stems = {w[:5] for n in s["names"] for w in re.findall(r"[A-Z][a-z]{4,}", n)} - {"Leagu", "Other", "Kingd"}
        hits.append(any(re.search(re.escape(x), m.group(1)) for x in stems))
    return 1 if hits == [True, False] else 2 if hits == [False, True] else 0


def count(eid, unit, parts, mark, text):
    """The figure on the map: numbers from the infobox, added up where it lists a force by arm."""
    if parts is None:
        if not re.search("unknown", text, re.I):
            stop(f"{eid}: strength given as unknown, but the infobox says {text!r}")
        return None
    left = text
    for p in parts:
        for v in p:
            token = f"{v:,}"
            if not re.search(rf"(?<![\d,]){token}(?![\d,]*\d)", left):
                stop(f"{eid}: {token} is not in {text!r}")
            left = re.sub(rf"(?<![\d,]){token}(?![\d,]*\d)", " ", left, count=1)
    if mark == "~" and not re.search(r"about|~|c\.", text, re.I) or mark == "+" and not re.search(r"\+|unknown|at least", text, re.I):
        stop(f"{eid}: nothing in {text!r} supports the mark {mark!r}")
    lo, hi = sum(p[0] for p in parts), sum(p[-1] for p in parts)
    return {"unit": unit, "lo": lo, "hi": hi, "mark": mark, "parts": [p[0] for p in parts] if len(parts) > 1 else None}


def lookup(titles):
    """{title: ([lon, lat], revid, canonical title)} from the place articles."""
    out = {}
    for i in range(0, len(titles), 50):
        cont = {}
        while True:
            d = wiki.api(action="query", titles="|".join(titles[i:i + 50]), prop="coordinates|revisions", rvprop="ids",
                         colimit="max", redirects=1, **cont)
            back = {r["to"]: r["from"] for r in d["query"].get("redirects", [])}
            for p in d["query"]["pages"]:
                o = out.setdefault(back.get(p["title"], p["title"]), {"title": p["title"]})
                if p.get("coordinates"):
                    c = p["coordinates"][0]
                    o["at"] = [round(c["lon"], 5), round(c["lat"], 5)]
                if p.get("revisions"):
                    o["revid"] = p["revisions"][0]["revid"]
            if "continue" not in d:
                break
            cont = dict(d["continue"])
    return out


def main():
    g = json.load(open(refine.RAW))
    N = {n["id"]: n for n in g["nodes"]}
    W = pinned.wikitext_by_id(g["nodes"])
    prose_of = {}

    def says(nid, quote):
        if nid not in prose_of:
            prose_of[nid] = refine.squash(" ".join(t for _s, t, _x, _l in prose.paragraphs(W[nid])))
        q = refine.squash(quote)
        if q not in prose_of[nid]:
            stop(f"sentence is not in the cited revision of {nid}: {q[:70]}…")
        return q

    # ------------------------------------------------ places
    places = {}
    found = lookup([t for _n, t in C["places"].values()])
    for pid, (name, title) in C["places"].items():
        f = found.get(title, {})
        if "at" not in f:
            stop(f"Wikipedia gives no coordinates for {title}")
            continue
        places[pid] = dict(id=pid, name=name, at=f["at"], title=f["title"], url=build.wiki_url(f["title"]), revid=f["revid"])
    for n in g["nodes"]:
        at = coord(W[n["id"]]) if n["type"] == "polity" else None
        if at:
            places[n["id"]] = dict(id=n["id"], name=n.get("label") or n["title"], at=at, node=n["id"],
                                   title=n["title"], url=n["url"], revid=n["revid"])

    # ------------------------------------------------ events, in the order of the war's campaign list
    d = wiki.api(action="query", titles=BOX, prop="revisions", rvprop="ids|content", rvslots="main")
    box = d["query"]["pages"][0]["revisions"][0]["slots"]["main"]["content"]
    listed = [build.ucfirst(t.split("#")[0].replace("_", " ").strip()) for t in re.findall(r"\*\s*\[\[([^\]|]+)", box)]
    polity = {i: n for i, n in N.items() if n["type"] == "polity"}
    fought = {}
    for e in g["edges"]:
        if e["type"] == "fought":
            fought.setdefault((e["target"], e["side"]), []).append(e["source"])
    events = []
    for n in g["nodes"]:
        if n["type"] != "event":
            continue
        own = coord(W[n["id"]])
        ref = C["located"].get(n["id"])
        if own and ref:
            stop(f"{n['id']} has its own coordinates")
        if not own and not ref:
            print("no place on the map:", n["title"])
            continue
        ib = build.infobox(W[n["id"]])
        sides = []
        for k in "12":
            names = [x["t"] for x in lines(ib.get("combatant" + k))]
            if names:
                sides.append(dict(names=names, side=side_of(names, fought.get((n["id"], k), []), polity), strength=lines(ib.get("strength" + k)),
                                  losses=lines(ib.get("casualties" + k))))
        kind = ("sea" if "Naval battles" in W[n["id"]] else "siege" if n["title"].startswith("Siege") else "land") if sides or n["title"].startswith("Siege") else "event"
        ev = dict(id=n["id"], kind=kind, at=own or places[ref]["at"], order=listed.index(n["title"]) if n["title"] in listed else None)
        if ref:
            ev["placed"] = ref
        if len(sides) == 2:
            c = C["counts"].get(n["id"])
            if c:
                unit, a, b, *marks = c
                for s, parts, mark in zip(sides, (a, b), marks or ("", "")):
                    s["count"] = count(n["id"], unit, parts, mark, "; ".join(x["t"] for x in s["strength"]))
            elif any(s["strength"] for s in sides):
                stop(f"{n['id']} has strengths but no entry in counts")
            ev["sides"], ev["won"] = sides, winner(n.get("result"), sides)
        events.append(ev)
    events.sort(key=lambda e: (N[e["id"]]["start"], -1 if e["order"] is None else e["order"]))

    # ------------------------------------------------ movements
    routes = []
    for r in C["routes"]:
        text = " ".join(says(nid, q) for nid, q in r["quotes"])
        if r.get("event") not in {None, *(e["id"] for e in events)} or r.get("node") not in {None, *N}:
            stop(f"{r['id']} belongs to nothing on the map")
        if str(-r["year"]) not in text:
            ev = N.get(r.get("event"))
            if not ev or not ev["start"] <= r["year"] <= ev["end"]:
                stop(f"{r['id']}: neither its sentences nor its event say {-r['year']} BC")
        stops, path, marks, coast = [], [], [], {}
        for p in r["path"]:
            if isinstance(p, list):
                path.append(p)
                marks.append(False)
                continue
            if isinstance(p, str):
                pid, name, at, implied = p, places[p]["name"], places[p]["at"], False
            elif "region" in p:
                pid, name, at, implied = None, p["region"], p["at"], p.get("home", False)
            else:
                pid, name, at, implied = p["home"], places[p["home"]]["name"], places[p["home"]]["at"], True
            if not implied and not re.search(C["adjectives"].get(pid) or re.escape(name), text):
                stop(f"{r['id']}: {name} is not named in its sentences")
            stops.append({"i": len(path), "name": name, **({"place": pid} if pid else {}), **({"implied": True} if implied else {})})
            if isinstance(p, dict) and "coast" in p:
                coast[len(path)] = p["coast"]
            path.append(at)
            marks.append(True)
        if r["by"] == "sea" and not PROBLEMS:
            path, where = searoute.sail(list(zip(path, marks)), coast)
            for s, i in zip(stops, where):
                s["i"] = i
        routes.append(dict(id=r["id"], event=r.get("event"), node=r.get("node"), after=r.get("after"), year=r["year"], side=r["side"],
                           by=r["by"], who=r["who"], path=path, stops=stops,
                           quotes=[dict(node=nid, text=refine.squash(q)) for nid, q in r["quotes"]]))

    if PROBLEMS:
        raise SystemExit("campaigns.json:\n  " + "\n  ".join(PROBLEMS))
    used = {s.get("place") for r in routes for s in r["stops"]} | {e.get("placed") for e in events}
    places = [p for p in places.values() if p.get("node") or p["id"] in used]
    json.dump(dict(places=places, events=events, routes=routes), open(OUT, "w"), indent=1, ensure_ascii=False)
    print(f"{len(places)} places, {len(events)} events ({sum('sides' in e for e in events)} with forces), {len(routes)} movements")


if __name__ == "__main__":
    main()
