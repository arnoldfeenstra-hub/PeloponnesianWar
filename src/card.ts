// The HTML of the side card, the hover card and the six-degrees hops. Everything shown
// is Wikipedia's text or a label for it; every quote links the revision it came from.
import {
  dateLine, nameOf, revisionUrl, shortDate, SIDE_LABEL, TYPE_LABEL,
  type EdgeType, type GLink, type GNode, type Model, type NodeType, type RawEdge,
} from "./data";

export const GLYPH: Record<NodeType, string> = { person: "●", event: "◆", polity: "◎", work: "■" };

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export const glyph = (n: GNode) => `<span class="g t-${n.type} s-${n.side ?? "none"}" aria-hidden="true">${GLYPH[n.type]}</span>`;

const kicker = (n: GNode) => `${glyph(n)} ${TYPE_LABEL[n.type]}${n.side ? ` · ${esc(SIDE_LABEL[n.side])}` : ""}`;

const link = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`;

export function initial(n: GNode): string {
  return nameOf(n).replace(/\(.*\)/, "").replace(/^(?:The|(?:Battle|Siege|Peace|Congress|Plague) of) /, "").trim().charAt(0);
}

export const glyphHero = (n: GNode, cls = "hero glyph") =>
  `<div class="${cls} s-${n.side ?? "none"}" aria-hidden="true"><span>${esc(initial(n))}</span></div>`;

const RANK: EdgeType[] = ["commanded", "wrote", "fought", "mentions", "allegiance"];
const best = (l: GLink) => [...l.rels].sort((a, b) => RANK.indexOf(a.type) - RANK.indexOf(b.type))[0];
const flagsOf = (l: GLink) => [...new Set(l.rels.flatMap((r) => r.flags ?? []))].join(", ");

/** The sentence in which one article links the other, linked to the revision that says it. */
function quote(l: GLink, model: Model): string {
  const e = l.rels.find((r) => r.type === "mentions" && r.evidence);
  if (!e) return "";
  const src = model.byId.get(e.source)!;
  return `<blockquote>${esc(e.evidence!)} ${link(revisionUrl(src), `<span class="q-src">${esc(src.title)} ↗</span>`)}</blockquote>`;
}

// ------------------------------------------------------------------ hover card
export function hoverHtml(n: GNode, hint: string): string {
  const img = n.img?.url ?? n.art?.url;
  return `
    ${img ? `<img class="hc-img" src="${esc(img)}" alt="">` : glyphHero(n, "hc-img hc-glyph")}
    <div class="hc-body">
      <div class="kicker">${kicker(n)}</div>
      <div class="hc-title">${esc(nameOf(n))}</div>
      ${dateLine(n) ? `<div class="hc-date">${esc(dateLine(n))}</div>` : ""}
      ${n.desc ? `<div class="hc-desc">${esc(n.desc)}</div>` : ""}
      <div class="hc-hint">${n.nbrs.size} connection${n.nbrs.size === 1 ? "" : "s"} · ${hint}</div>
    </div>`;
}

// ------------------------------------------------------------------ side card
const GROUPS: { key: string; type: EdgeType; out: boolean | null }[] = [
  { key: "Commanders", type: "commanded", out: false },
  { key: "Combatants", type: "fought", out: false },
  { key: "Commanded at", type: "commanded", out: true },
  { key: "Fought at", type: "fought", out: true },
  { key: "Wrote", type: "wrote", out: true },
  { key: "Written by", type: "wrote", out: false },
  { key: "Allegiance", type: "allegiance", out: true },
  { key: "Linked in Wikipedia’s prose", type: "mentions", out: null },
  { key: "Figures of this side", type: "allegiance", out: false },
];
const SHOWN = 6; // the rest of a long list folds away

function connections(n: GNode, model: Model): string {
  const rows = n.links.map((l) => ({ l, o: l.source === n ? l.target : l.source, e: best(l) }));
  return GROUPS.map(({ key, type, out }) => {
    const list = rows.filter(({ e }) => e.type === type && (out === null || (e.source === n.id) === out))
      .sort((a, b) => b.l.strength - a.l.strength || b.o.deg - a.o.deg);
    if (!list.length) return "";
    const item = ({ o, l, e }: (typeof list)[number]) => {
      const flags = flagsOf(l), when = shortDate(o);
      return `<li><button class="conn" data-id="${esc(o.id)}">${glyph(o)}<span class="cn">${esc(nameOf(o))}</span>${when ? `<span class="cd">${esc(when)}</span>` : ""}${flags ? `<span class="flag">${esc(flags)}</span>` : ""}</button>${e.type === "mentions" ? quote(l, model) : ""}</li>`;
    };
    const rest = list.length > SHOWN + 2 ? list.splice(SHOWN) : [];
    return `<div class="cgroup"><h3>${key} <span>${list.length + rest.length}</span></h3><ul>${list.map(item).join("")}</ul>${rest.length
      ? `<details><summary>Show ${rest.length} more</summary><ul>${rest.map(item).join("")}</ul></details>` : ""}</div>`;
  }).join("");
}

/** A figure's (or city's) dated battles and works, in order: the career at a glance. */
function chronology(n: GNode, model: Model): string {
  const items = n.type === "person" || n.type === "polity" ? model.career(n) : [];
  if (items.length < 2) return "";
  return `<section class="chrono"><h3 class="kicker">${n.type === "person" ? "Career" : "At war"}, from Wikipedia infoboxes</h3><ol>${items.map(({ node: o, link: l }) => {
    const verb = l.types.has("wrote") ? "wrote" : l.types.has("commanded") ? "commanded" : "fought";
    const flags = flagsOf(l);
    return `<li><button class="conn chrono-i" data-id="${esc(o.id)}"><span class="cy">${o.approx ? "c. " : ""}${-o.start!}</span>${glyph(o)}<span class="cn">${esc(nameOf(o))}</span><span class="cv">${verb}${flags ? ` · ${esc(flags)}` : ""}</span></button></li>`;
  }).join("")}</ol></section>`;
}

export function panelHtml(n: GNode, model: Model, opts: { view: string; timeline: boolean; map: boolean }): string {
  const { img, art } = n;
  const hero = img
    ? `<figure class="hero"><img src="${esc(img.url)}" alt="${esc(nameOf(n))}"><figcaption>${esc((img.artist ?? "Unknown author").replace(/<[^>]+>/g, "").trim())} · ${link(img.page, `${esc(img.license)}, Wikimedia Commons`)}</figcaption></figure>`
    : art
    ? `<figure class="hero art"><img src="${esc(art.url)}" alt="Illustration for ${esc(nameOf(n))}"><figcaption><span class="ai">AI illustration</span> ${esc(art.model)} · decorative, not a historical source</figcaption></figure>`
    : glyphHero(n);
  const fact = (dt: string, dd: string | undefined, note?: string | null) =>
    dd ? `<div><dt>${dt}</dt><dd>${esc(dd)}${note ? `<span class="prov">${esc(note)}</span>` : ""}</dd></div>` : "";
  const when = dateLine(n);
  const only = n.type === "person" ? /^(died|born) (.*)$/.exec(when) : null; // one end of a life is known
  const life = /^(ruled|reigned|fl\.|lived)/.test(when) ? "Active" : "Lived";
  const facts = [
    n.type === "work"
      ? fact("Date", when || "Not stated", n.date_src ? `“${n.date_src}”` : null)
      : only ? fact(only[1] === "died" ? "Died" : "Born", only[2])
      : fact(n.type === "person" ? life : "Date", when),
    fact("Result", n.result), fact("Where", n.location), fact("During", model.phaseOf(n)),
    n.side ? fact("Side", SIDE_LABEL[n.side], n.side_src) : "",
  ].join("");
  const bio = n.bio ? `<p class="p-bio">${esc(n.bio)}</p>` : "";
  const story = n.story ? `<section class="story"><h3 class="kicker">From “${esc(n.story_section ?? "")}”</h3><p>${esc(n.story)}</p></section>` : "";
  return `
    <button class="close" aria-label="Close card">×</button>
    ${hero}
    <div class="p-body">
      <div class="kicker">${kicker(n)}</div>
      <h2>${esc(nameOf(n))}</h2>
      ${n.desc ? `<p class="p-desc">${esc(n.desc)}</p>` : ""}
      ${n.label && n.label !== n.title ? `<p class="aka">On Wikipedia under “${esc(n.title)}”</p>` : ""}
      ${facts ? `<dl class="facts">${facts}</dl>` : ""}
      ${n.type === "polity" ? story + bio : bio /* articles on cities open with the modern town */}
      ${n.dyk ? `<aside class="dyk"><div class="kicker">Did you know…</div><p>${esc(n.dyk.replace(/^\.\.\.\s*/, "… "))}</p><div class="src">Wikipedia’s “Did you know” feature</div></aside>` : ""}
      ${n.type === "polity" ? "" : story}
      ${chronology(n, model)}
      <div class="actions">
        ${n.type === "person" ? `<button data-act="path">Find a path from here</button>` : ""}
        ${opts.view === "timeline" || opts.view === "map" ? `<button data-act="graph">Show in graph</button>` : ""}
        ${opts.map && opts.view !== "map" ? `<button data-act="map">Show on map</button>` : ""}
        ${opts.timeline && opts.view !== "timeline" ? `<button data-act="timeline">Show on timeline</button>` : ""}
      </div>
      <section class="conns" aria-label="Connections">${connections(n, model)}</section>
      <p class="p-src">Text from the Wikipedia article ${link(revisionUrl(n), `“${esc(n.title)}” (revision ${n.revid})`)}, ${link("https://creativecommons.org/licenses/by-sa/4.0/", "CC BY-SA 4.0")}, shortened. ${link(n.url, "Current article ↗")}</p>
    </div>`;
}

// ------------------------------------------------------------------ six degrees
export function hopSentence(l: GLink, model: Model): string {
  const e: RawEdge = best(l);
  const src = nameOf(model.byId.get(e.source)!), tgt = nameOf(model.byId.get(e.target)!);
  const flags = flagsOf(l);
  switch (e.type) {
    case "commanded": return `${src} commanded at the ${tgt}${flags ? ` (${flags})` : ""}`;
    case "fought": return `${src} fought at the ${tgt}`;
    case "wrote": return `${src} wrote ${tgt}`;
    case "allegiance": return `${src} was on the side of ${tgt}`;
    case "mentions": return `Wikipedia’s article on ${src} links to ${tgt}`;
  }
}

export function hopHtml(l: GLink, model: Model): string {
  const e = best(l);
  return `<div class="rel"><span class="rel-t">${esc(hopSentence(l, model))}</span>${quote(l, model) || (e.evidence ? `<div class="rel-src">${esc(e.evidence)}</div>` : "")}</div>`;
}
