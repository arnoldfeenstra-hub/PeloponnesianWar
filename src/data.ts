// Data model, indices and graph algorithms. All content comes from the
// database snapshot (Wikipedia / Wikimedia Commons); nothing is authored here.

export type NodeType = "person" | "event" | "polity" | "work";
export type Side = "athens" | "sparta" | "persia" | null;
export type EdgeType = "commanded" | "fought" | "wrote" | "allegiance" | "mentions";

export interface RawNode {
  id: string; type: NodeType; title: string; label?: string; desc?: string; bio?: string;
  story?: string; story_section?: string; dyk?: string; side?: Side; side_src?: string;
  dates?: string; date_src?: string; // Wikipedia's wording, and the sentence a work's date comes from
  birth?: number | null; death?: number | null; birth_approx?: boolean; death_approx?: boolean;
  active_start?: number | null; active_end?: number | null;
  start?: number | null; end?: number | null; approx?: boolean; result?: string; location?: string;
  url: string; revid: number;
  img?: { url: string; thumb?: string; page: string; license: string; artist?: string; w?: number; h?: number } | null;
  art?: { url: string; model: string } | null;
}
export interface RawEdge {
  source: string; target: string; type: EdgeType; side?: string; flags?: string[];
  weight?: number; evidence?: string | null;
}
export interface War { title: string; desc: string; lead: string; start: number; end: number; url: string; revid: number; phases?: Phase[] }
export interface Phase { name: string; start: number; end: number; src?: string }
export interface Graph { war: War; nodes: RawNode[]; edges: RawEdge[]; map: MapData }

// ---- the map: positions, forces and quoted movements (pipeline/places.py)
export type LonLat = [number, number];
/** A strength as one figure. lo/hi differ for a range; `parts` are the infobox numbers it adds up. */
export interface Force { unit: "ships" | "men"; lo: number; hi: number; mark: "" | "~" | "+"; parts: number[] | null }
export interface InfoLine { t: string; h?: boolean }
export interface MapSide { names: string[]; side: Side; strength: InfoLine[]; losses: InfoLine[]; count?: Force | null }
export interface MapEvent { id: string; kind: "land" | "sea" | "siege" | "event"; at: LonLat; placed?: string; won?: number; sides?: MapSide[] }
export interface Place { id: string; name: string; at: LonLat; node?: string; title: string; url: string; revid: number }
export interface Route {
  id: string; event?: string; node?: string; after?: string; year: number; side?: Side; by: "land" | "sea"; who: string;
  path: LonLat[]; stops: { i: number; name: string; place?: string; implied?: boolean }[]; quotes: { node: string; text: string }[];
}
export interface MapData { places: Place[]; events: MapEvent[]; routes: Route[] }

export interface GNode extends RawNode {
  deg: number; r: number; links: GLink[]; nbrs: Set<GNode>;
  appear: number; // first documented year (negative = BC); when the replay shows the node
  x: number; y: number; vx?: number; vy?: number; fx?: number | null; fy?: number | null;
  index?: number;
}
export interface GLink {
  source: GNode; target: GNode; rels: RawEdge[]; types: Set<EdgeType>; strength: number;
  index?: number;
}

export const TYPE_LABEL: Record<NodeType, string> = {
  person: "Figure", event: "Event", polity: "State or people", work: "Work",
};
export const SIDE_LABEL: Record<string, string> = {
  athens: "Athens & allies", sparta: "Sparta & allies", persia: "Persia",
};

export function fmtYear(y: number | null | undefined, approx = false): string {
  if (y == null) return "?";
  return `${approx ? "c. " : ""}${Math.abs(y)}${y < 0 ? " BC" : " AD"}`;
}

/** City-states go by the name the battle infoboxes use (Corcyra), not the article title (Corfu). */
export const nameOf = (n: RawNode) => n.label ?? n.title;

/** The exact article revision a text was taken from. */
export const revisionUrl = (n: RawNode) => `${n.url}?oldid=${n.revid}`;

/** Dates as Wikipedia words them ("before c. 432 – 407 BC", "November 411 BC"). */
export const dateLine = (n: RawNode) => n.dates ?? shortDate(n);

/** Dates as plain years, for lists. */
export function shortDate(n: RawNode): string {
  if (n.type === "person") {
    if (n.birth != null && n.death != null)
      return `${n.birth_approx ? "c. " : ""}${Math.abs(n.birth)}–${n.death_approx ? "c. " : ""}${Math.abs(n.death)} BC`;
    if (n.death != null) return `died ${fmtYear(n.death, n.death_approx)}`;
    if (n.birth != null) return `born ${fmtYear(n.birth, n.birth_approx)}`;
    return "";
  }
  if (n.start != null) {
    if (n.end != null && n.end !== n.start)
      return `${n.approx ? "c. " : ""}${Math.abs(n.start)}–${Math.abs(n.end)} BC`;
    return fmtYear(n.start, n.approx);
  }
  return "";
}

export type Source = "database" | "snapshot";

/** Neon through /api/graph; the snapshot of the same data if that fails or is slow to answer. */
export async function fetchGraph(patience = 4000): Promise<{ graph: Graph; source: Source }> {
  const get = async (url: string, source: Source) => {
    const r = await fetch(url); // "/api/graph" matches the <link rel="preload"> in index.html
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    const graph: Graph = await r.json();
    if (!graph?.nodes?.length) throw new Error(`${url}: empty`);
    return { graph, source };
  };
  const live = get("/api/graph", "database");
  const slow = new Promise<never>((_, no) => setTimeout(() => no(new Error("slow")), patience));
  try {
    return await Promise.race([live, slow]);
  } catch {
    return Promise.any([get("/graph.json", "snapshot"), live]);
  }
}

export interface PathOptions {
  viaPolities?: boolean; // may a city-state be a link in the chain?
  strongOnly?: boolean;  // battles and authorship only, no prose links
}

export class Model {
  nodes: GNode[] = [];
  links: GLink[] = [];
  byId = new Map<string, GNode>();
  war: War;
  map: MapData;

  constructor(g: Graph) {
    this.war = g.war;
    this.map = g.map ?? { places: [], events: [], routes: [] };
    for (const n of g.nodes) {
      const gn = n as GNode;
      gn.deg = 0; gn.links = []; gn.nbrs = new Set(); gn.x = 0; gn.y = 0; gn.appear = -Infinity;
      this.nodes.push(gn);
      this.byId.set(n.id, gn);
    }
    const pair = new Map<string, GLink>();
    for (const e of g.edges) {
      const a = this.byId.get(e.source), b = this.byId.get(e.target);
      if (!a || !b || a === b) continue;
      const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      let l = pair.get(key);
      if (!l) {
        l = { source: a, target: b, rels: [], types: new Set(), strength: 0 };
        pair.set(key, l);
        this.links.push(l);
        a.links.push(l); b.links.push(l);
        a.nbrs.add(b); b.nbrs.add(a);
      }
      l.rels.push(e);
      l.types.add(e.type);
    }
    for (const l of this.links) {
      const t = l.types;
      l.strength = t.has("commanded") || t.has("wrote") ? 1
        : t.has("fought") ? 0.5
        : t.has("mentions") ? Math.min(1, 0.25 + 0.15 * l.rels.reduce((s, e) => s + (e.weight ?? 1), 0))
        : 0.08;
    }
    for (const n of this.nodes) {
      n.deg = n.links.filter((l) => !(l.types.size === 1 && l.types.has("allegiance"))).length;
      n.r = n.type === "polity" ? 7 + Math.sqrt(n.deg) * 1.6
        : n.type === "event" ? 4.5 + Math.sqrt(n.deg) * 1.25
        : n.type === "work" ? 3.8 + Math.sqrt(n.deg) * 0.8
        : 3.6 + Math.sqrt(n.deg) * 1.15;
    }
    // The replay shows a node from its first documented year, never from a guessed birth.
    // Undated works (Thucydides' History) come in with the war; city-states are always there.
    for (const n of this.nodes) {
      if (n.type === "polity") n.appear = -Infinity;
      else if (n.type === "person") n.appear = Math.min(...this.documentedYears(n), Infinity);
      else n.appear = n.start ?? this.war.start;
      if (n.appear === Infinity) n.appear = this.war.start;
    }
  }

  /** The phase of the war a dated event falls in, by the main article's dates. */
  phaseOf(n: GNode): string | undefined {
    if (n.type !== "event" || n.start == null) return undefined;
    const p = this.war.phases?.find((x) => n.start! >= x.start && (n.end ?? n.start!) <= x.end);
    return p && p.name !== n.title ? p.name : undefined;
  }

  /** Dated battles a figure commanded in and works they wrote (not mere mentions). */
  career(n: GNode): { node: GNode; link: GLink }[] {
    return n.links
      .filter((l) => l.types.has("commanded") || l.types.has("fought") || l.types.has("wrote"))
      .map((link) => ({ node: link.source === n ? link.target : link.source, link }))
      .filter(({ node }) => (node.type === "event" || node.type === "work") && node.start != null)
      .sort((a, b) => a.node.start! - b.node.start!);
  }

  /** Every year Wikipedia ties a figure to: birth, death, reign or floruit, career; failing
   *  those, the events their article is linked with. */
  documentedYears(n: GNode): number[] {
    const own = [n.birth, n.death, n.active_start, n.active_end,
      ...this.career(n).flatMap(({ node }) => (node.type === "event" ? [node.start, node.end] : [node.start]))]
      .filter((y): y is number => y != null);
    if (own.length) return own;
    return [...n.nbrs].filter((m) => m.type === "event" && m.start != null).map((m) => m.start!);
  }

  linkBetween(a: GNode, b: GNode): GLink | undefined {
    return a.links.find((l) => l.source === b || l.target === b);
  }

  /** All shortest paths between two nodes (up to `limit`), best-documented first. */
  shortestPaths(from: GNode, to: GNode, opts: PathOptions = {}, limit = 200): GNode[][] {
    if (from === to) return [];
    const ok = (n: GNode) => n === to || n === from || opts.viaPolities || n.type !== "polity";
    const linkOk = (l: GLink) => {
      if (opts.strongOnly && !(l.types.has("commanded") || l.types.has("fought") || l.types.has("wrote") || (opts.viaPolities && l.types.has("allegiance")))) return false;
      return !(l.types.size === 1 && l.types.has("allegiance")) || !!opts.viaPolities;
    };
    const dist = new Map<GNode, number>([[from, 0]]);
    const parents = new Map<GNode, GNode[]>();
    let frontier = [from];
    while (frontier.length && !dist.has(to)) {
      const next: GNode[] = [];
      for (const u of frontier) {
        for (const l of u.links) {
          if (!linkOk(l)) continue;
          const v = l.source === u ? l.target : l.source;
          if (!ok(v)) continue;
          const d = dist.get(u)! + 1;
          if (!dist.has(v)) { dist.set(v, d); parents.set(v, [u]); next.push(v); }
          else if (dist.get(v) === d) parents.get(v)!.push(u);
        }
      }
      frontier = next;
    }
    if (!dist.has(to)) return [];
    const out: GNode[][] = [];
    const walk = (n: GNode, acc: GNode[]) => {
      if (out.length >= limit) return;
      if (n === from) { out.push([from, ...acc]); return; }
      for (const p of parents.get(n) ?? []) walk(p, [n, ...acc]);
    };
    walk(to, []);
    const strength = (p: GNode[]) => p.slice(1).reduce((s, n, i) => s + this.linkBetween(p[i], n)!.strength, 0);
    return out.map((p) => [strength(p), p] as const).sort((a, b) => b[0] - a[0]).map(([, p]) => p);
  }

  search(q: string, types?: NodeType[], limit = 8): GNode[] {
    const s = norm(q);
    if (!s) return [];
    const scored: [number, GNode][] = [];
    for (const n of this.nodes) {
      if (types && !types.includes(n.type)) continue;
      let score = -1;
      for (const t of new Set([norm(nameOf(n)), norm(n.title)])) {
        score = Math.max(score, t === s ? 100 : t.startsWith(s) ? 80
          : t.split(/[\s(,-]+/).some((w) => w.startsWith(s)) ? 60 : t.includes(s) ? 40 : -1);
      }
      if (score < 0 && norm(n.desc ?? "").includes(s)) score = 15;
      if (score >= 0) scored.push([score + Math.min(n.deg, 30) / 3, n]);
    }
    return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map((x) => x[1]);
  }
}

export function norm(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
