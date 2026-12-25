"""Read lifespans the way Wikipedia writes them.

A figure's dates come from the parenthesis after their name in the opening
sentence, then the infobox, then the short description. The wording is kept
("c. 497/496 – winter 406/405 BC") for display, and one year per end is taken
from it for plotting. Reigns, terms of office and "fl." dates are documented
activity, not a birth or a death, and are kept apart; a parenthesis that dates
something else (the war, another person) is ignored.

    python3 pipeline/dates.py      # self-test
"""
import re

VERB = re.compile(r"\b(?:was|is|were|served|commanded|mentions|had|may refer)\b")
YEAR = r"\d{3}(?:/\d{1,3})?s?"
QUAL = r"(?:(?:probably|possibly|perhaps|likely|before|after|around|about|early|mid|late|winter|spring|summer|autumn|or|c\.|ca\.|circa)[\s-]*)*"
CENT = r"(?:\d(?:st|nd|rd|th)(?:[\s-]century)?)"
ERA = r"(?:\s*BCE?)?"
END = rf"{QUAL}(?:{YEAR}|{CENT}(?:\s*or\s*{QUAL}{CENT})?){ERA}"
RANGE = re.compile(rf"^(?:born\s+)?(?P<b>{END})\s*-\s*(?:died\s+)?(?P<d>{END})$", re.I)
DIED = re.compile(rf"^(?:died|d\.)\s*(?P<d>{END})$", re.I)
BORN = re.compile(rf"^(?:born|b\.)\s*(?P<b>{END})$", re.I)
ACTIVE = re.compile(rf"^(?P<how>ruled|reigned|r\.|fl\.?|floruit|flourished|active|lived)\s*(?P<a>{END})(?:\s*-\s*(?P<z>{END}))?$", re.I)
EMPTY = dict(birth=None, death=None, birth_approx=False, death_approx=False,
             active_start=None, active_end=None, life=None, birth_text=None, death_text=None)


def norm(s):
    s = (s or "").replace("\u2013", "-").replace("\u2014", "-").replace("\u2212", "-").replace("\xa0", " ")
    s = re.sub(r"\bB\.C\.(?:E\.)?", "BC", s)
    return re.sub(r"\s+", " ", s).strip(" ,;")


def year(s):
    """(plotting year, approximate?) for one end of a span; the first of 'X/Y'."""
    m = re.search(r"(\d{3})(/\d{1,3})?(s)?", s or "")
    if not m:
        return None, False
    vague = bool(m.group(2) or m.group(3) or re.search(
        r"c\.|ca\.|circa|before|after|around|about|probably|possibly|perhaps|likely|early|mid|late", s, re.I))
    return -int(m.group(1)), vague


def pretty(s):
    s = re.sub(r"\bBCE\b", "BC", s)
    s = re.sub(r"\s*-\s*(?=\S)", " – ", s) if RANGE.match(s) or ACTIVE.match(s) else s
    s = re.sub(r"\b(mid|early|late) – (?=\d)", r"\1-", s)
    s = re.sub(r"(\d) BC – ", r"\1 – ", s)
    s = re.sub(r"^fl\.? ", "fl. ", s)
    return re.sub(r"\bd\. ?(?=\d)", "died ", re.sub(r"\bc\.(?=\d)", "c. ", s))


def segment(seg):
    """Dates from one ';'- or ','-separated piece of a parenthesis, or None."""
    s = norm(seg)
    if not re.search(r"BCE?\b", s, re.I):
        return None
    for rx in (DIED, BORN, RANGE, ACTIVE):
        m = rx.match(s)
        if not m:
            continue
        out, g = dict(EMPTY, life=pretty(s)), m.groupdict()
        if rx is ACTIVE:
            out["active_start"], _ = year(g["a"])
            out["active_end"] = year(g["z"])[0] if g["z"] else out["active_start"]
            return out
        out["birth"], out["birth_approx"] = year(g.get("b"))
        out["death"], out["death_approx"] = year(g.get("d"))
        b, d = out["birth"], out["death"]
        if b is not None and d is not None and not 0 < d - b <= 110:
            return None  # not a human lifespan
        return out
    return None


def parens(text):
    return re.findall(r"\(([^()]*(?:\([^()]*\)[^()]*)*)\)", text)


def from_lead(lead):
    """The dates in the parenthesis between the name and the main verb."""
    lead = lead or ""
    # the verb must sit outside parentheses ("(born c. 460; was …)" never ends the subject)
    flat = re.sub(r"\([^()]*(?:\([^()]*\)[^()]*)*\)", lambda m: "\x00" * len(m.group(0)), lead)
    v = VERB.search(flat)
    best = None
    for p in parens(lead[: v.start()] if v else lead[:300]):
        for seg in [p] + re.split(r"[;]", p) + re.split(r"[;,]", p):
            got = segment(seg)
            if got and (best is None or score(got) > score(best)):
                best = got
    return best


def score(d):
    return 4 * (d["birth"] is not None) + 4 * (d["death"] is not None) + (d["active_start"] is not None) + bool(d["life"])


def from_infobox(birth, death):
    """birth_date / death_date fields, already rendered to plain text."""
    b, d = (norm(re.sub(r"\(.*?\)", "", x or "")) for x in (birth, death))
    b = b if re.search(rf"\b{YEAR}\b", b) else ""
    d = d if re.search(rf"\b{YEAR}\b", d) else ""
    if not (b or d):
        return None
    out = dict(EMPTY)
    for k, t in (("birth", b), ("death", d)):
        out[k], out[k + "_approx"] = year(t)
        m = re.search(rf"{QUAL}{YEAR}", t, re.I)
        out[k + "_text"] = m.group(0).strip() if m else None
    if out["birth"] is not None and out["death"] is not None and not 0 < out["death"] - out["birth"] <= 110:
        return None
    return out


def from_desc(desc):
    for p in parens(desc or ""):
        got = segment(p if re.search(r"BCE?\b", p) else p + " BC")
        if got and (got["birth"] is not None or got["death"] is not None):
            return got
    return None


def _end_text(d, k):
    return d[k + "_text"] or f"{'c. ' if d[k + '_approx'] else ''}{-d[k]}"


def person_dates(ib_birth, ib_death, desc, lead):
    """Combine the three places Wikipedia gives a lifespan; the opening line wins."""
    out = dict(EMPTY)
    srcs = [from_lead(lead), from_infobox(ib_birth, ib_death), from_desc(desc)]
    for s in srcs:
        for k in ("birth", "death"):
            if s and out[k] is None and s[k] is not None:
                # never combine ends that cannot belong to one life
                b, d = (s["birth"], out["death"]) if k == "birth" else (out["birth"], s["death"])
                if b is not None and d is not None and not 0 < d - b <= 110:
                    continue
                out[k], out[k + "_approx"], out[k + "_text"] = s[k], s[k + "_approx"], s[k + "_text"]
    lead_d = srcs[0]
    if lead_d:
        out["active_start"], out["active_end"] = lead_d["active_start"], lead_d["active_end"]
        same = lead_d["birth"] == out["birth"] and lead_d["death"] == out["death"]
        if same or (out["birth"] is None and out["death"] is None):
            out["life"] = lead_d["life"]
    if not out["life"]:
        b, d = out["birth"], out["death"]
        if b is not None and d is not None:
            out["life"] = f"{_end_text(out, 'birth')} \u2013 {_end_text(out, 'death')} BC"
        elif d is not None:
            out["life"] = f"died {_end_text(out, 'death')} BC"
        elif b is not None:
            out["life"] = f"born {_end_text(out, 'birth')} BC"
    return {k: v for k, v in out.items() if not k.endswith("_text")}


CASES = [  # (opening line, birth, death, active, wording)
    ("Agesilaus II (Ancient Greek: \u1f08\u03b3; 445/4 \u2013 360/59 BC) was king of Sparta from c. 400", -445, -360, None, "445/4 \u2013 360/59 BC"),
    ("Cnemus (Greek: \u039a) was the Spartan fleet commander during the second and third years (430\u201329 BC)", None, None, None, None),
    ("Endius (Ancient Greek: \u1f1c; Endios) was a Spartan ephor (magistrate) during the Peloponnesian War (431\u2013404 BC).", None, None, None, None),
    ("Pharnabazus II (Old Iranian: F, Ancient Greek: \u03a6; ruled 413\u2013374 BC) was a Persian soldier", None, None, (-413, -374), "ruled 413 \u2013 374 BC"),
    ("Lysander (Ancient Greek: \u039b Lysandros; c. 454 BC \u2013 395 BC) was a Spartan admiral", -454, -395, None, "c. 454 \u2013 395 BC"),
    ("Pericles the Younger (440s \u2013 406 BCE) was an ancient Athenian strategos", -440, -406, None, "440s \u2013 406 BC"),
    ("Anytus (Ancient Greek: \u1f0c, romanized: \u00c1nytos; probably before 451 \u2013 after 388 BCE), son of Anthemion, was", -451, -388, None, "probably before 451 \u2013 after 388 BC"),
    ("Theramenes (Ancient Greek: \u0398; died 404/403 BC) was an Athenian", None, -404, None, "died 404/403 BC"),
    ("Sophocles (Ancient Greek: \u03a3, pronounced [so], Sophokl\u1ec5s; c. 497/496 \u2013 winter 406/405 BC) was", -497, -406, None, "c. 497/496 \u2013 winter 406/405 BC"),
    ("Hermocrates (Ancient Greek: \u1f19, romanized: Hermokr\u00e1t\u0113s, c. 5th century \u2013 407 BC) was", None, -407, None, "c. 5th century \u2013 407 BC"),
    ("Scironides (Ancient Greek: \u03a3; born mid-5th century BC \u2013 died after 411 BC) was", None, -411, None, "born mid-5th century BC \u2013 died after 411 BC"),
    ("Aracus (Ancient Greek: \u1f0c Arakos; fl. 409\u2013369 BC) was a Spartan", None, None, (-409, -369), "fl. 409 \u2013 369 BC"),
    ("Tiribazus, Tiribazos (Old Iranian: T; Ancient Greek: \u03a4) (c. 440 BC\u2013370 BC) was an Achaemenid", -440, -370, None, "c. 440 \u2013 370 BC"),
    ("Demosthenes (Greek: \u0394, died 413 BC), son of Alcisthenes, was an Athenian general", None, -413, None, "died 413 BC"),
    ("Sirras or Sirrhas (Ancient Greek: \u03a3; d. 390 BC) was the son-in-law of Arrhabaeus (fl. 423\u2013393 BC)", None, -390, None, "died 390 BC"),
]


def selftest():
    bad = 0
    for lead, b, d, act, life in CASES:
        got = person_dates("", "", "", lead)
        have = (got["birth"], got["death"], (got["active_start"], got["active_end"]) if got["active_start"] else None, got["life"])
        if have != (b, d, act, life):
            bad += 1
            print("FAIL", lead[:40], "\n   want", (b, d, act, life), "\n   got ", have)
    print(f"dates: {len(CASES) - bad}/{len(CASES)} cases pass")
    return bad == 0


if __name__ == "__main__":
    raise SystemExit(0 if selftest() else 1)
