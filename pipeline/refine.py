"""Last stage of the build: turn parsed fields into what the cards may claim.

build.py calls apply() on a fresh graph. Run on its own, this file re-applies the
same rules to data/graph.raw.json from the exact revisions it cites (pinned.py),
so a parsing fix never changes which text is quoted:

    python3 pipeline/refine.py

It drops nodes that are not what their type says, reads every date (dates.py for
lives, infoboxes for battles, evidence.json for dates stated only in prose), names
city-states as the battle infoboxes do, and tidies extraction debris.
"""
import collections
import json
import os
import re

import build
import dates
import prose

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "..", "data", "graph.raw.json")
EVIDENCE = json.load(open(os.path.join(HERE, "evidence.json")))

# Pages in the war's categories, or linked from them, that are not people.
NOT_A_PERSON = re.compile(r"\b(ship|vessel|trireme|domination|hegemony|personal name)\b", re.I)
RESPELLING = re.compile(r"[A-Z]{2,}-|-[\u2060]?[A-Z]{2,}|\u0259|\b[A-Z]{5,}\b")


def squash(s):
    return re.sub(r"[\s\u2009\u202f\xa0]+", " ", s or "").strip()


def tidy(s):
    """Whitespace and punctuation left behind where templates were removed."""
    if not s:
        return s
    s = re.sub(r"[ \t]{2,}", " ", s)
    s = re.sub(r"\(\s+", "(", s)
    s = re.sub(r"\s+\)", ")", s)
    s = re.sub(r"\(\s*[;,]\s*", "(", s)
    s = re.sub(r" ?\(\)", "", s)
    s = re.sub(r"([a-z]):(?=[A-Z][a-z]+ [a-z])", r"\1: ", s)
    s = re.sub(r" +([,.;:])", r"\1", s).strip()
    s = re.sub(r"(?<=[a-z])\((?=(?:modern|present)-day)", " (", s)  # a line break stood here
    s = re.sub(r"\)(?=[a-z]{2})", ") ", s)
    return s


def excerpt(s):
    """A story is one paragraph out of a section: mark a start that leans on the one before,
    and drop a last sentence that only introduces a quotation."""
    if not s:
        return s
    if s.endswith(":"):
        s = " ".join(build.sentences(s)[:-1])
    opening = " ".join(s.split()[:9])
    return "\u2026 " + s if re.search(r"\b[Tt]h(is|ese)\b", opening) and not s.startswith("\u2026") else s


def drop_pronunciation(bio):
    """'Plato ( PLAY-toh; Ancient Greek: …)' -> 'Plato (Ancient Greek: …)'."""
    def fix(m):
        if not re.search(r"\[|pronunciation|pronounced|\bUS\b", m.group(1)) and not RESPELLING.search(m.group(1)):
            return m.group(0)
        parts = []
        for p in m.group(1).split(";"):
            p = re.sub(r"\[[^\]]*\]", "", p)
            p = re.sub(r",?\s*(?:(?:Modern |Ancient )?(?:Greek|English|British|American)\s+)?(?:pronunciation|pronounced):?\s*(?:,\s*stressed[^,;]*,[^,;]*)?", "", p)
            p = re.sub(r"^\s*(?:also )?US:?\s*$", "", p).strip(" ,")
            if p and not (RESPELLING.search(p) and not re.search(r"\d{3}|Greek|Persian|Latin", p)):
                parts.append(p)
        return f"({'; '.join(parts)})" if parts else ""
    head, tail = bio[:420], bio[420:]
    return tidy(re.sub(r"\(((?:[^()]|\([^()]*\))*)\)", fix, head) + tail)


def ib_text(ib, *keys):
    raw = next((ib[k] for k in keys if ib.get(k, "").strip()), "")
    text = build.plain(re.sub(r"<br\s*/?>", " ", raw))
    return ("c. " if "circa" in raw.lower() and "c." not in text else "") + text


def bullets(raw):
    """An infobox list as one line: 'Coup successful; Alcibiades returns; …'."""
    parts = [build.plain(p) for p in re.split(r"\n\s*\*+|<br\s*/?>", raw or "")]
    return tidy("; ".join(p.strip(" ;") for p in parts if p.strip(" ;")))


def event_when(ib):
    """The infobox date as written, e.g. 'November 411 BC'."""
    raw = ib.get("date", "")
    m = re.search(r"\{\{\s*start date\s*\|(\d{3})\|(\d{1,2})\|(\d{1,2})", raw, re.I)
    if m:
        months = "January February March April May June July August September October November December".split()
        return f"{int(m.group(3))} {months[int(m.group(2)) - 1]} {m.group(1)} BC"
    ib = {**ib, "date": re.sub(r"\{\{\s*nbsp\s*\}\}", " ", raw)}
    t = re.sub(r"\bBCE\b", "BC", squash(ib_text(ib, "date").replace("''", "")))
    return re.sub(r"(\d) ?[\u2013-] ?(\d)", "\\1\u2013\\2", t) if re.search(r"\d{3}", t) else ""


def polity_story(text):
    """The paragraph that best covers the classical city, not its modern namesake."""
    rank = [r"peloponnesian war", r"classical", r"5th century|fifth century", r"antiquity|ancient|greek", r"histor"]
    best = None
    for sec, para, _s, _l in prose.paragraphs(text):
        if sec == "Lead" or len(para) < 160 or re.search(r"medieval|modern|ottoman|byzant|etymolog|name|geograph|climate|subdivision|administrat|transport|population|economy", sec, re.I):
            continue
        era = len(re.findall(r"Peloponnesian War|Athen|Spart|Thucydides|\b4[0-9]{2} BC", para))
        if not era:
            continue
        r = next((i for i, p in enumerate(rank) if re.search(p, sec, re.I)), len(rank))
        key = (-min(era, 4) + r, r)
        if best is None or key < best[0]:
            best = (key, sec, para)
    return (best[1], build.trim(best[2], 900)) if best else None


def quoted(entry, text, where):
    q = squash(entry["quote"])
    if q not in squash(text):
        raise SystemExit(f"evidence.json: sentence for {where} is not in the cited revision")
    for k in ("start", "end"):
        y = entry.get(k)
        if isinstance(y, int) and str(-y) not in q:
            raise SystemExit(f"evidence.json: {where} claims {-y} BC but its sentence does not")
    return q


def apply(g, wikitext, names, war_text=None):
    """names: {polity id: Counter of what battle infoboxes call it, by side}"""
    nodes = {n["id"]: n for n in g["nodes"]}
    dropped = {n["id"]: "not a person" for n in nodes.values()
               if n["type"] == "person" and NOT_A_PERSON.search(n.get("desc") or "")}
    for i, n in nodes.items():
        if n["type"] == "work" and i not in EVIDENCE["works"]:
            dropped[i] = "no date stated on Wikipedia"

    for n in nodes.values():
        if n["id"] in dropped:
            continue
        ib = build.infobox(wikitext[n["id"]])
        for k in ("floruit", "approx", "birth", "death", "birth_approx", "death_approx", "start", "end",
                  "dates", "active_start", "active_end"):
            if n["type"] in ("person", "work"):
                n.pop(k, None)
        if n["type"] == "person":
            d = dates.person_dates(ib_text(ib, "birth_date", "born"), ib_text(ib, "death_date", "died"),
                                   n.get("desc"), n.get("bio"))
            n["dates"] = d.pop("life")
            n.update(d)
        elif n["type"] == "work":
            e = EVIDENCE["works"][n["id"]]
            n["date_src"] = quoted(e, n["desc"] if e.get("from") == "desc" else n["lead"], n["title"])
            if not e.get("undated"):
                n.update(start=e["start"], end=e.get("end", e["start"]), approx=bool(e.get("approx")), dates=e["dates"])
        elif n["type"] == "event":
            when = event_when(ib)
            if when:
                n["dates"] = when
                n["approx"] = bool(re.search(r"c\.|\bor\b", when))
            n["result"] = bullets(ib.get("result", ""))
            n["location"] = tidy(n.get("location"))
        elif n["type"] == "polity":
            seen = names.get(n["id"], {})
            flat = collections.Counter()
            for c in seen.values():
                if isinstance(c, collections.Counter):
                    flat.update({k: v for k, v in c.items() if not re.match(r"other\b|.*ians$", k, re.I) or k == n["title"]})
            if flat:
                n["label"] = max(flat, key=lambda k: (flat[k], k in n["title"], -len(k)))
            n["story_section"], n["story"] = polity_story(wikitext[n["id"]]) or (None, None)
        n["bio"] = drop_pronunciation(n.get("bio") or "")
        n["story"], n["lead"] = excerpt(tidy(n.get("story"))), tidy(n.get("lead"))

    # A state listed among both sides of one battle has no side of its own.
    split = collections.Counter()
    for e in g["edges"]:
        if e["type"] == "fought" and len(names.get(e["source"], {}).get(e["target"] + "#sides", ())) > 1:
            e["side"] = None
            split[e["source"]] += 1
    fights = collections.Counter(e["source"] for e in g["edges"] if e["type"] == "fought")
    for i, c in split.items():
        if c == fights[i]:
            nodes[i]["side"] = nodes[i]["side_src"] = None

    g["nodes"] = [n for n in g["nodes"] if n["id"] not in dropped]
    kept = {n["id"] for n in g["nodes"]}
    g["edges"] = [e for e in g["edges"] if e["source"] in kept and e["target"] in kept]
    for e in g["edges"]:
        e["evidence"] = tidy(e.get("evidence"))

    if war_text:
        full = " ".join(t for _sec, t, _s, _l in prose.paragraphs(war_text))
        out = []
        for p in EVIDENCE["phases"]:
            if "node" in p:
                ev = nodes[p["node"]]
                out.append(dict(name=p["name"], start=ev["start"], end=ev["end"], src=f"Infobox of \u201c{ev['title']}\u201d"))
            else:
                end = g["war"]["end"] if p["end"] == "war" else p["end"]
                quoted({**p, "end": None if p["end"] == "war" else p["end"]}, full, p["name"])
                out.append(dict(name=p["name"], start=p["start"], end=end, src=p["quote"]))
        g["war"]["phases"] = out
    return dropped


def combatant_names(events, wikitext, alias):
    """{polity id: {event id: Counter(display names), event id + '#sides': {sides}}}"""
    names = collections.defaultdict(dict)
    for ev in events:
        ib = build.infobox(wikitext[ev["id"]])
        for side in "123":
            for target, shown, _f in build.split_markers(ib.get("combatant" + side, "")):
                pid = alias.get(target)
                if pid:
                    names[pid].setdefault(ev["id"], collections.Counter())[shown] += 1
                    names[pid].setdefault(ev["id"] + "#sides", set()).add(side)
    return {p: {k: v for k, v in d.items()} for p, d in names.items()}


def main():
    import pinned
    import wiki
    g = json.load(open(RAW))
    W = pinned.wikitext_by_id(g["nodes"])
    alias = {}
    pol = {n["title"]: n["id"] for n in g["nodes"] if n["type"] == "polity"}
    cont = {}
    while True:
        d = wiki.api(action="query", titles="|".join(pol), prop="redirects", rdlimit="max", rdnamespace=0, **cont)
        for p in d["query"]["pages"]:
            alias[p["title"]] = pol.get(p["title"])
            for r in p.get("redirects", []):
                alias[r["title"]] = pol.get(p["title"])
        if "continue" not in d:
            break
        cont = dict(d["continue"])
    for k, v in build.POLITY_ALIAS.items():
        alias[k] = pol.get(v) or alias.get(k)
    d = wiki.api(action="query", revids=str(g["war"]["revid"]), prop="revisions", rvprop="ids|content", rvslots="main")
    war_text = d["query"]["pages"][0]["revisions"][0]["slots"]["main"]["content"]
    names = combatant_names([n for n in g["nodes"] if n["type"] == "event"], W, alias)
    dropped = apply(g, W, names, war_text)
    json.dump(g, open(RAW, "w"), indent=1, ensure_ascii=False)
    print("dropped", dropped)
    print("nodes", collections.Counter(n["type"] for n in g["nodes"]), "edges", len(g["edges"]))


if __name__ == "__main__":
    main()
