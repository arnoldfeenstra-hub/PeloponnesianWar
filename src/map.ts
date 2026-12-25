// The war on a map. Positions, forces, losses and results are Wikipedia's (pipeline/places.py);
// an arrow is drawn only where a quoted sentence says who went where.
import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type ZoomTransform } from "d3-zoom";
import { easeCubicInOut } from "d3-ease";
import { esc } from "./card";
import {
  dateLine, fmtYear, nameOf, revisionUrl, SIDE_LABEL,
  type Force, type GNode, type MapEvent, type MapSide, type Model, type Place, type Route, type Side,
} from "./data";
import { box, course, lonOf, project, unpack, type Box, type XY } from "./geo";
import { calm } from "./graph";

export interface MapCallbacks {
  onHover(n: GNode | null, x: number, y: number): void;
  /** A marker or a city was chosen. */
  onPick(n: GNode): void;
  /** The map moved on to another moment (null: the whole war). */
  onStop(id: string | null): void;
  onCard(n: GNode): void;
}

/** One moment of the war: an event with the movements that led to it, or a movement on its own. */
export interface Stop { id: string; year: number; end: number; node: GNode; ev: MapEvent | null; routes: Route[] }

type Reg = "all" | "greece" | "hellespont" | "sicily";

const NS = "http://www.w3.org/2000/svg";
const RELIEF = box(7, 33.6, 31, 42.6); // as cut by pipeline/basemap.py
const PAN = box(7.2, 33.8, 30.8, 42.4);
const EDGE = 0.22; // the ground is painted this much wider than the stage on every side
const REGIONS: Record<Reg, Box> = {
  all: box(14.4, 35.2, 28.6, 41.5), greece: box(20.2, 36.2, 24.6, 39.4),
  hellespont: box(25.6, 39.8, 28.2, 40.9), sicily: box(12.2, 36.5, 16.4, 38.5),
};

/** Names for orientation only. size 2 = seas and lands, 1 = smaller; shown from zoom `k`. */
const LABELS: { t: string; at: XY; sea?: boolean; size: number; k: number }[] = [
  { t: "Ionian Sea", at: [18.6, 38.1], sea: true, size: 2, k: 0 }, { t: "Aegean Sea", at: [25.1, 38.75], sea: true, size: 2, k: 0 },
  { t: "Sea of Crete", at: [24.6, 35.95], sea: true, size: 1, k: 0.7 }, { t: "Propontis", at: [28.15, 40.72], sea: true, size: 1, k: 0.7 },
  { t: "Hellespont", at: [26.2, 40.28], sea: true, size: 1, k: 3.4 }, { t: "Sicily", at: [14.2, 37.55], size: 2, k: 0 },
  { t: "Thessaly", at: [22.05, 39.5], size: 1, k: 0 }, { t: "Macedon", at: [22.1, 40.75], size: 1, k: 0 }, { t: "Thrace", at: [25.6, 41.35], size: 1, k: 0 },
  { t: "Epirus", at: [20.65, 39.75], size: 1, k: 0.8 }, { t: "Aetolia", at: [21.75, 38.72], size: 1, k: 1.3 }, { t: "Acarnania", at: [21.12, 38.72], size: 1, k: 1.6 },
  { t: "Boeotia", at: [23.05, 38.44], size: 1, k: 1.5 }, { t: "Attica", at: [23.85, 38.02], size: 1, k: 2 }, { t: "Euboea", at: [23.95, 38.62], size: 1, k: 1.1 },
  { t: "Peloponnese", at: [22.15, 37.35], size: 1, k: 0.6 }, { t: "Laconia", at: [22.62, 36.98], size: 1, k: 1.8 }, { t: "Chalcidice", at: [23.5, 40.42], size: 1, k: 1.3 },
  { t: "Lesbos", at: [26.22, 39.22], size: 1, k: 1.5 }, { t: "Crete", at: [24.9, 35.22], size: 1, k: 0 }, { t: "Ionia", at: [27.6, 38.2], size: 1, k: 0.7 },
  { t: "Lydia", at: [28.4, 38.6], size: 1, k: 0.7 }, { t: "Caria", at: [28.2, 37.4], size: 1, k: 0.7 }, { t: "Phrygia", at: [29.6, 39.4], size: 1, k: 0.5 },
];

const PER = { ships: 10, men: 500 }; // one block on a strength card
const BIG = new Set(["classical-athens", "sparta", "syracuse-sicily", "ancient-corinth", "thebes-greece", "argos-peloponnese"]);
const KIND: Record<MapEvent["kind"], string> = { land: "On land", sea: "At sea", siege: "Siege", event: "Event" };
const ICON: Record<MapEvent["kind"], string> = {
  land: "M-4.4,-4.4 L4.4,4.4 M4.4,-4.4 L-4.4,4.4 M-5.2,2.2 L-2.2,5.2 M5.2,2.2 L2.2,5.2",
  sea: "M-5.4,1.4 H5.6 Q4.2,4.6 1.6,4.6 H-2.6 Q-4.8,4.6 -5.4,1.4Z M0,1.4 V-5.4 M0,-5 Q4.6,-3.6 3.8,-0.6 H0",
  siege: "M-4.6,4.6 V-3.4 H-2.6 V-1.6 H-1 V-3.4 H1 V-1.6 H2.6 V-3.4 H4.6 V4.6Z",
  event: "M0,-4 L4,0 L0,4 L-4,0Z",
};

const icon = (d: string) => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;
const BUTTON = { play: icon("M6,3.5 L16.5,10 L6,16.5Z"), pause: icon("M5,4 h3.4 v12 h-3.4Z M11.6,4 h3.4 v12 h-3.4Z"), back: icon("M4,5 h2 v10 h-2Z M16,5 v10 L7,10Z"), next: icon("M14,5 h2 v10 h-2Z M4,5 v10 L13,10Z") };

const tone = (s: Side | undefined) => s ?? "none";
const num = (n: number) => n.toLocaleString("en");
export function countText(c: Force | null | undefined): string {
  if (!c) return "Unknown";
  return `${c.mark === "~" ? "c. " : ""}${c.lo === c.hi ? num(c.lo) : `${num(c.lo)}–${num(c.hi)}`}${c.mark === "+" ? "+" : ""}`;
}
/** Athens on the left where it took part, as in the graph; otherwise as the infobox lists them. */
const inOrder = (e: MapEvent): MapSide[] => (e.sides?.[1]?.side === "athens" ? [e.sides[1], e.sides[0]] : e.sides ?? []);
const victor = (e: MapEvent | null | undefined): MapSide | null => (e?.won ? e.sides![e.won - 1] : null);
const clip = (s: string, n: number) => {
  if (s.length <= n) return s;
  const cut = s.slice(0, n), end = cut.lastIndexOf(". ");
  return end > n * 0.5 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" ")) + " …";
};

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number | null | undefined> = {}, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

export class MapView {
  stops: Stop[] = [];
  at = -1; // index into stops; -1 is the whole war
  private root: HTMLDivElement;
  private stage: HTMLDivElement;
  private canvas = document.createElement("canvas");
  private over = document.createElementNS(NS, "svg");
  private info: HTMLDivElement;
  private strip: SVGSVGElement;
  private base = document.createElement("canvas"); // the ground, drawn once per zoom step
  private baseAt: ZoomTransform | null = null;
  private baseDpr = 1;
  private land: Path2D | null = null;
  private rivers: Path2D | null = null;
  private relief: HTMLImageElement | null = null;
  private t: ZoomTransform = zoomIdentity;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private names = new Map<string, HTMLCanvasElement>();
  private frame = 0;
  private flying = false;
  private sharp = 0; // picture elements per pixel while moving; steps down where frames come slowly
  private slow = 0;
  private lastFrame = 0;
  private loaded = false;
  private people: GNode | null = null; // whose battles are picked out
  private place: Place | null = null;
  private marks = new Map<Stop, { g: SVGGElement; card: SVGGElement | null; w: number; h: number; name: SVGTextElement; nw: number }>();
  private lines = new Map<Route, { g: SVGGElement; pts: XY[]; born: number }>();
  private layers = { forces: true, moves: true, cities: true, relief: true };
  private timer = 0;
  private speed = 1;
  private pal: Record<string, string> = {};
  private zoomer = zoom<HTMLDivElement, unknown>();
  private measure = document.createElement("canvas").getContext("2d")!;
  private cityHits: { p: Place; x: number; y: number }[] = [];

  constructor(private host: HTMLElement, private model: Model, private cb: MapCallbacks) {
    this.stops = this.makeStops();
    host.innerHTML = `
      <div class="mv">
        <div class="mv-stage">
          <div class="mv-info" aria-live="polite"></div>
          <div class="mv-tools">
            <div class="mv-zoom"><button data-z="1.6" aria-label="Zoom in">+</button><button data-z="0.625" aria-label="Zoom out">−</button></div>
            <div class="seg mv-regions" role="group" aria-label="Part of the map">
              <button data-r="all">All</button><button data-r="greece">Greece</button><button data-r="hellespont">Hellespont</button><button data-r="sicily">Sicily</button>
            </div>
          </div>
          <details class="mv-key">
            <summary>Key &amp; layers</summary>
            <div class="mv-keybody">
              <div class="mk-sides"><span><i class="sw s-athens"></i>Athens &amp; allies</span><span><i class="sw s-sparta"></i>Sparta &amp; allies</span><span><i class="sw s-none"></i>Neither, or not given</span></div>
              <div class="mk-icons">${(["land", "sea", "siege", "event"] as const).map((k) => `<span><svg viewBox="-10 -10 20 20" class="mk ${k}"><circle r="8.6"/><path d="${ICON[k]}"/></svg>${KIND[k]}</span>`).join("")}</div>
              <p>A marker takes the colour of the winner. On a strength card one square stands for ${PER.men} men, one hull for ${PER.ships} ships; the laurel marks the winner.</p>
              <p>Arrows join the places a quoted sentence names. Between them the course is schematic.</p>
              <div class="mk-layers" role="group" aria-label="Layers">
                <label><input type="checkbox" data-l="forces" checked> Strengths</label><label><input type="checkbox" data-l="moves" checked> Movements</label>
                <label><input type="checkbox" data-l="cities" checked> Cities</label><label><input type="checkbox" data-l="relief" checked> Relief</label>
              </div>
              <p class="mk-src">Coastline and relief: Natural Earth, public domain. They show today’s coast.</p>
            </div>
          </details>
        </div>
        <div class="mv-player">
          <div class="mv-buttons">
            <button class="mv-step" data-d="-1" aria-label="Previous event">${BUTTON.back}</button>
            <button class="mv-play" aria-label="Play the war on the map">${BUTTON.play}</button>
            <button class="mv-step" data-d="1" aria-label="Next event">${BUTTON.next}</button>
            <button class="mv-speed chip" aria-label="Speed">1×</button>
          </div>
          <div class="mv-strip"></div>
        </div>
      </div>`;
    const $ = <T extends Element>(s: string) => host.querySelector(s) as T;
    this.root = $(".mv"); this.stage = $(".mv-stage"); this.info = $(".mv-info");
    this.canvas.className = "mv-canvas"; this.canvas.setAttribute("aria-hidden", "true");
    this.over.setAttribute("class", "mv-over");
    this.over.setAttribute("role", "group");
    this.over.setAttribute("aria-label", "Events on the map");
    this.stage.prepend(this.canvas, this.over);
    svg("g", { class: "mv-lines" }, this.over); svg("g", { class: "mv-marks" }, this.over); svg("g", { class: "mv-cards" }, this.over);
    this.strip = svg("svg", { class: "mv-hist", role: "slider", tabindex: 0, "aria-label": "Moment in the war" }, $(".mv-strip"));

    host.querySelectorAll<HTMLButtonElement>("[data-z]").forEach((b) => b.addEventListener("click", () => this.zoomBy(Number(b.dataset.z))));
    host.querySelectorAll<HTMLButtonElement>("[data-r]").forEach((b) => b.addEventListener("click", () => { this.pause(); this.fly(REGIONS[b.dataset.r as Reg]); }));
    host.querySelectorAll<HTMLButtonElement>("[data-d]").forEach((b) => b.addEventListener("click", () => { this.pause(); this.step(Number(b.dataset.d)); }));
    $(".mv-play").addEventListener("click", () => (this.timer ? this.pause() : this.play()));
    $(".mv-speed").addEventListener("click", (ev) => {
      this.speed = { 1: 2, 2: 0.5, 0.5: 1 }[this.speed]!;
      const b = ev.currentTarget as HTMLElement;
      b.textContent = this.speed === 0.5 ? "½×" : `${this.speed}×`;
      if (this.timer) this.play();
    });
    host.querySelectorAll<HTMLInputElement>("[data-l]").forEach((c) => c.addEventListener("change", () => {
      this.layers[c.dataset.l as keyof MapView["layers"]] = c.checked;
      this.baseAt = null;
      this.draw();
    }));
    this.bindStage();
    this.bindStrip();
    new ResizeObserver(() => { if (host.offsetParent) this.resize(); }).observe(this.stage);
  }

  // ---------------------------------------------------------------- moments
  private makeStops(): Stop[] {
    const { map, byId } = this.model;
    const out: Stop[] = map.events.map((ev) => {
      const node = byId.get(ev.id)!;
      return { id: ev.id, year: node.start!, end: node.end ?? node.start!, node, ev, routes: map.routes.filter((r) => r.event === ev.id) };
    });
    for (const r of map.routes.filter((x) => !x.event)) {
      const s: Stop = { id: r.id, year: r.year, end: r.year, node: byId.get(r.node!)!, ev: null, routes: [r] };
      const after = out.findIndex((x) => x.id === r.after);
      const i = after >= 0 ? after + 1 : out.findIndex((x) => x.year >= r.year);
      out.splice(i < 0 ? out.length : i, 0, s);
    }
    return out;
  }

  get stop(): Stop | null { return this.stops[this.at] ?? null; }

  /** Can this node be found on the map? An event or a city by its place, a figure by the battles they led. */
  shows(n: GNode) {
    const { map } = this.model;
    return map.events.some((e) => e.id === n.id) || map.places.some((p) => p.node === n.id) || this.battlesOf(n).length > 0;
  }

  private battlesOf(n: GNode): Stop[] {
    return this.stops.filter((s) => (s.ev && n.links.some((l) => (l.source === s.node || l.target === s.node) && (l.types.has("commanded") || l.types.has("fought")))) || (!s.ev && s.node === n));
  }

  /** From a link: a moment by its id, a city or a figure by theirs, or nothing for the whole war. */
  open(id?: string): GNode | null {
    this.people = null; this.place = null;
    const i = this.stops.findIndex((s) => s.id === id);
    if (i >= 0 || !id) { this.show(i); return null; }
    const n = this.model.byId.get(id);
    if (!n) { this.show(-1); return null; }
    this.at = -1;
    this.place = this.model.map.places.find((p) => p.node === n.id) ?? null;
    if (!this.place && this.battlesOf(n).length) this.people = n;
    this.refresh();
    if (this.place) { const [x, y] = project(this.place.at); this.fly([x - 130, y - 100, x + 130, y + 100]); }
    else if (this.people) this.fly(this.bounds(this.battlesOf(n)));
    else this.fly(REGIONS.all);
    return n;
  }

  show(i: number) {
    this.at = Math.max(-1, Math.min(this.stops.length - 1, i));
    this.people = null; this.place = null;
    this.refresh();
    this.fly(this.stop ? this.bounds([this.stop]) : REGIONS.all);
  }

  step(d: number) {
    const n = this.stops.length;
    this.show(this.at < 0 ? (d > 0 ? 0 : n - 1) : this.at + d >= n || this.at + d < 0 ? -1 : this.at + d);
    this.cb.onStop(this.stop?.id ?? null);
  }

  play() {
    clearInterval(this.timer);
    const b = this.host.querySelector(".mv-play")!;
    b.innerHTML = BUTTON.pause; b.setAttribute("aria-label", "Pause");
    this.info.setAttribute("aria-live", "off"); // a panel every five seconds is too much to read out
    if (!this.timer) this.step(1);
    this.timer = window.setInterval(() => { if (this.at === this.stops.length - 1) this.pause(); else this.step(1); }, 5200 / this.speed);
  }

  pause() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = 0;
    const b = this.host.querySelector(".mv-play")!;
    b.innerHTML = BUTTON.play; b.setAttribute("aria-label", "Play the war on the map");
    this.info.setAttribute("aria-live", "polite");
  }

  /** The plane rectangle that holds these moments, with room for their cards. */
  private bounds(stops: Stop[]): Box {
    const pts = stops.flatMap((s) => [...(s.ev ? [project(s.ev.at)] : []), ...(this.layers.moves ? s.routes.flatMap((r) => r.path.map(project)) : [])]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const b: Box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const px = Math.max(24, (b[2] - b[0]) * 0.09, (190 - (b[2] - b[0])) / 2), py = Math.max(20, (b[3] - b[1]) * 0.09, (150 - (b[3] - b[1])) / 2);
    return [b[0] - px, b[1] - py, b[2] + px, b[3] + py];
  }

  // ---------------------------------------------------------------- stage
  async display() {
    this.readPalette();
    this.resize();
    if (this.loaded) return;
    this.loaded = true;
    const relief = new Image();
    relief.onload = () => { this.relief = relief; this.baseAt = null; this.draw(); };
    relief.src = "/map/relief.webp";
    try {
      const d: { q: number; land: number[][]; rivers: number[][] } = await (await fetch("/map/land.json")).json();
      const trace = (rings: number[][], close: boolean) => {
        const p = new Path2D();
        for (const r of rings) {
          unpack(r, d.q).map(project).forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
          if (close) p.closePath();
        }
        return p;
      };
      this.land = trace(d.land, true); this.rivers = trace(d.rivers, false);
      this.baseAt = null;
      this.draw();
    } catch (err) { this.loaded = false; console.error("base map", err); }
  }

  readPalette() {
    const s = getComputedStyle(document.documentElement);
    for (const k of ["bg", "ink", "ink-2", "muted", "sea", "land", "coast", "water", "athens", "sparta", "persia", "neutral", "surface"]) this.pal[k] = s.getPropertyValue(`--${k}`).trim();
    this.baseAt = null; this.names.clear();
    if (this.host.offsetParent) this.draw();
  }

  resize() {
    const r = this.stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const first = !this.W, same = r.width === this.W && r.height === this.H;
    this.W = r.width; this.H = r.height;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (dpr !== this.dpr) this.names.clear();
    this.dpr = this.sharp = dpr;
    this.over.setAttribute("viewBox", `0 0 ${this.W} ${this.H}`);
    this.zoomer.extent([[0, 0], [this.W, this.H]]).translateExtent([[PAN[0], PAN[1]], [PAN[2], PAN[3]]]);
    this.baseAt = null;
    this.buildStrip();
    if (first) this.refresh();
    if (!same || first) this.fly(this.home(), first ? 0 : 500);
    else this.draw();
  }

  /** What the camera should be looking at now. */
  private home(): Box {
    if (this.place) { const [x, y] = project(this.place.at); return [x - 130, y - 100, x + 130, y + 100]; }
    return this.stop ? this.bounds([this.stop]) : this.people ? this.bounds(this.battlesOf(this.people)) : REGIONS.all;
  }

  /** The part of the stage no panel covers. */
  private free(): Box {
    const st = this.stage.getBoundingClientRect(), i = this.info.getBoundingClientRect();
    if (innerWidth <= 760) {
      const sheet = document.querySelector<HTMLElement>("#panel")!; // offsetTop: where it comes to rest, also while it slides
      const card = document.body.classList.contains("panel-open") ? sheet.offsetParent!.getBoundingClientRect().top + sheet.offsetTop - st.top : Infinity;
      return [14, i.bottom - st.top + 8, this.W - 14, Math.min(this.H - 50, card - 8)];
    }
    return this.info.classList.contains("brief") ? [22, i.bottom - st.top + 8, this.W - 22, this.H - 26] : [i.right - st.left + 16, 62, this.W - 22, this.H - 26];
  }

  /** The part of the stage the map has to fill: on a phone, what panel and card leave of it. */
  private window(): [XY, XY] {
    if (innerWidth > 760) return [[0, 0], [this.W, this.H]];
    const [, y0, , y1] = this.free();
    return [[0, y0], [this.W, y1 < this.H - 50 ? y1 : this.H]];
  }

  fly(b: Box, ms = 1300) {
    if (!this.W) return;
    const [x0, y0, x1, y1] = this.free(), [[, top], [, bottom]] = this.window();
    this.zoomer.scaleExtent([Math.max(this.W / (PAN[2] - PAN[0]), (bottom - top) / (PAN[3] - PAN[1])), 9]);
    const k = Math.max(this.zoomer.scaleExtent()[0], Math.min(6.5, (x1 - x0) / (b[2] - b[0]), (y1 - y0) / (b[3] - b[1])));
    const half = (x1 - x0) / 2 / k, cx = Math.max((b[0] + b[2]) / 2, b[2] - half); // too wide for a phone: the Aegean before Italy
    const t = this.zoomer.constrain()(zoomIdentity.translate((x0 + x1) / 2, (y0 + y1) / 2).scale(k).translate(-cx, -(b[1] + b[3]) / 2),
      [[0, 0], [this.W, this.H]], this.zoomer.translateExtent());
    const s = select(this.stage);
    if (!ms || calm.matches || !this.host.offsetParent) s.interrupt().call(this.zoomer.transform, t);
    else s.transition().duration(ms).ease(easeCubicInOut).call(this.zoomer.transform, t);
  }

  /** On a phone the card slides over the map instead of beside it: look again at what matters now. */
  settle() { if (innerWidth <= 760 && this.host.offsetParent) this.fly(this.home(), 500); }

  zoomBy(f: number) { select(this.stage).transition().duration(calm.matches ? 0 : 260).call(this.zoomer.scaleBy, f); }

  private bindStage() {
    // On a phone the panel covers the top: the north of the map may be pulled out from under it.
    const keep = this.zoomer.constrain();
    this.zoomer.constrain((t, _, limits) => keep(t, this.window(), limits));
    this.zoomer
      .filter((ev: Event) => !(ev as MouseEvent).button && !(ev.target as Element).closest(".mv-info, .mv-tools, .mv-key"))
      .on("start", (ev) => { this.flying = true; if (ev.sourceEvent) { this.pause(); this.cb.onHover(null, 0, 0); } })
      .on("zoom", (ev) => { this.t = ev.transform; this.draw(); })
      .on("end", () => { this.flying = false; this.draw(); });
    select(this.stage).call(this.zoomer).on("dblclick.zoom", null);
    const city = (ev: MouseEvent) => {
      if ((ev.target as Element).closest(".mv-mark, .mv-card, .mv-info, .mv-tools, .mv-key")) return null;
      const r = this.stage.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      const near = this.cityHits.map((c) => ({ c, d: Math.hypot(c.x - x, c.y - y) })).filter((h) => h.d < 13).sort((a, b) => a.d - b.d)[0];
      return near?.c.p.node ? this.model.byId.get(near.c.p.node) ?? null : null;
    };
    this.stage.addEventListener("pointermove", (ev) => {
      if (ev.pointerType === "touch" || ev.buttons || (ev.target as Element).closest(".mv-mark, .mv-card")) return;
      const n = city(ev);
      this.stage.style.cursor = n ? "pointer" : "";
      this.cb.onHover(n, ev.clientX, ev.clientY);
    });
    this.stage.addEventListener("pointerleave", () => this.cb.onHover(null, 0, 0));
    this.stage.addEventListener("click", (ev) => { const n = city(ev); if (n) this.cb.onPick(n); });
  }

  // ---------------------------------------------------------------- what is on the map now
  /** past: already happened; now: this moment; same: the same year; off: still to come. */
  private phase(s: Stop): "now" | "same" | "past" | "off" | "all" {
    if (this.people) return this.battlesOf(this.people).includes(s) ? "now" : "past";
    const cur = this.stop;
    if (!cur) return "all";
    if (s === cur) return "now";
    if (s.year === cur.year) return "same";
    return s.year < cur.year ? "past" : "off";
  }

  private refresh() {
    if (!this.W) return;
    const marks = this.over.querySelector(".mv-marks")!, cards = this.over.querySelector(".mv-cards")!, lines = this.over.querySelector(".mv-lines")!;
    marks.innerHTML = cards.innerHTML = "";
    this.marks.clear();
    const many = !!this.people || !this.stop;
    const order = { off: 0, past: 1, all: 2, same: 3, now: 4 };
    for (const s of [...this.stops].sort((a, b) => order[this.phase(a)] - order[this.phase(b)] || a.node.deg - b.node.deg)) {
      const ph = this.phase(s);
      if (!s.ev || ph === "off") continue;
      const g = svg("g", { class: `mv-mark ${ph} k-${s.ev.kind} s-${tone(victor(s.ev)?.side)}`, role: "button", tabindex: ph === "past" && !many ? -1 : 0, "data-id": s.id, "aria-label": `${nameOf(s.node)}, ${dateLine(s.node)}` }, marks);
      svg("circle", { r: 16, class: "hit" }, g);
      const inner = svg("g", { class: "m", transform: ph === "now" && !many ? "scale(1.25)" : ph === "past" ? "scale(.62)" : ph === "same" ? "scale(.95)" : null }, g);
      svg("circle", { r: 9.5, class: "disc" }, inner);
      svg("path", { d: ICON[s.ev.kind], class: "ic" }, inner);
      const name = svg("text", { class: `mv-name ${ph}` }, marks);
      name.textContent = this.short(s.node);
      const go = () => { this.pause(); this.cb.onPick(s.node); };
      g.addEventListener("click", (ev) => { ev.stopPropagation(); go(); });
      g.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); go(); } });
      g.addEventListener("pointermove", (ev) => { if (ev.pointerType !== "touch" && !ev.buttons) this.cb.onHover(s.node, ev.clientX, ev.clientY); });
      g.addEventListener("pointerleave", () => this.cb.onHover(null, 0, 0));
      let card = null, w = 0, h = 0;
      if (!many && (ph === "now" || ph === "same") && s.ev.sides?.some((x) => x.count)) {
        const c = this.strengthCard(s, ph === "now");
        card = c.g; w = c.w; h = c.h;
        cards.appendChild(card);
        card.addEventListener("click", (ev) => { ev.stopPropagation(); go(); });
      }
      this.measure.font = `600 ${ph === "now" ? 13 : 11.5}px Inter, system-ui, sans-serif`;
      this.marks.set(s, { g, card, w, h, name, nw: this.measure.measureText(name.textContent).width });
    }
    // movements: the moment's own, drawn in afresh when it comes up
    const want = new Set(this.people ? this.battlesOf(this.people).flatMap((s) => s.routes.filter((r) => r.who.includes(nameOf(this.people!).split(" ")[0]))) : this.stop?.routes ?? []);
    for (const [r, l] of this.lines) if (!want.has(r)) { l.g.remove(); this.lines.delete(r); }
    let delay = 0;
    for (const r of want) {
      if (this.lines.has(r)) continue;
      const g = svg("g", { class: `mv-line by-${r.by} s-${tone(r.side)}` }, lines);
      svg("path", { class: "halo" }, g); svg("path", { class: "way" }, g); svg("path", { class: "head" }, g);
      svg("text", { class: "who" }, g).textContent = r.who;
      this.lines.set(r, { g, pts: course(r.path), born: calm.matches ? -1e9 : performance.now() + 500 + delay });
      delay += 700;
    }
    this.fillInfo();
    this.markStrip();
    this.draw();
  }

  private short(n: GNode) { return nameOf(n).replace(/^(?:Battle|Siege|Affair|Plague|Congress) of /, "").replace(/ \(.*\)$/, "").replace(/ of 411 BC$/, "").replace(/^./, (c) => c.toUpperCase()); }

  /** Numbers and blocks for both sides, Athens left. */
  private strengthCard(s: Stop, now: boolean) {
    const g = svg("g", { class: `mv-card${now ? " now" : ""}`, "data-id": s.id });
    const bg = svg("rect", { class: "bg", rx: 4 }, g);
    const sides = inOrder(s.ev!), won = victor(s.ev);
    const pad = 8, H = now ? 34 : 28, rows = now ? 5 : 4;
    this.measure.font = `600 ${now ? 13 : 11.5}px Inter, system-ui, sans-serif`;
    let x = pad;
    const block = (side: MapSide, mirror: boolean) => {
      const c = side.count, ship = (c ?? sides.find((q) => q.count)?.count)!.unit === "ships";
      const [bw, bh] = ship ? [10, now ? 4 : 3.6] : [now ? 4.6 : 4, now ? 4.6 : 4];
      const n = c ? Math.max(1, Math.round(c.hi / PER[c.unit])) : 0, sure = c ? Math.max(1, Math.round(c.lo / PER[c.unit])) : 0;
      const cols = Math.max(1, Math.ceil(n / rows)), w = cols * (bw + 1.4);
      const b = svg("g", { class: `blocks s-${tone(side.side)}` }, g);
      if (!c) {
        svg("rect", { x, y: H / 2 - 7, width: 14, height: 14, rx: 2, class: "unk" }, b);
        svg("text", { x: x + 7, y: H / 2 + 4, "text-anchor": "middle", class: "q" }, b).textContent = "?";
        return 14;
      }
      for (let i = 0; i < n; i++) { // full columns stand next to the middle
        const col = Math.floor(i / rows), inCol = Math.min(rows, n - col * rows);
        const bx = x + (mirror ? cols - 1 - col : col) * (bw + 1.4), by = H / 2 - (inCol * (bh + 1.4) - 1.4) / 2 + (i % rows) * (bh + 1.4);
        const d = ship ? `M${bx},${by + bh * 0.3} H${bx + bw} L${bx + bw - 2},${by + bh} H${bx + 2}Z` : `M${bx},${by} h${bw} v${bh} h${-bw}Z`;
        svg("path", { d, class: i >= sure ? "maybe" : null }, b);
      }
      return w;
    };
    const text = (t: string, side: MapSide) => {
      const w = this.measure.measureText(t).width;
      svg("text", { x, y: H / 2 + (now ? 4.6 : 4.2), class: `n${side === won ? " won" : ""}` }, g).textContent = t;
      return w;
    };
    const laurel = (side: MapSide) => {
      if (side !== won) return 0;
      const l = svg("g", { class: "laurel", transform: `translate(${x + 6},${H / 2})` }, g);
      svg("path", { d: "M0,5.5 C-5,4 -5.6,-1.5 -3.4,-5 M0,5.5 C5,4 5.6,-1.5 3.4,-5" }, l);
      for (const m of [-1, 1]) for (const [a, b] of [[4.6, -1.8], [5, 1.4], [3.4, 4]]) svg("circle", { cx: a * m, cy: b, r: 1.25 }, l);
      return 12;
    };
    const [a, b] = sides;
    let w = laurel(a); if (w) x += w + 5;
    x += text(countText(a.count), a) + 7;
    x += block(a, true) + 7;
    svg("line", { x1: x, x2: x, y1: 6, y2: H - 6, class: "mid" }, g);
    x += 7;
    x += block(b, false) + 7;
    x += text(countText(b.count), b);
    if (b === won) { x += 5; x += laurel(b); }
    x += pad;
    bg.setAttribute("width", String(x)); bg.setAttribute("height", String(H));
    return { g, w: x, h: H };
  }

  // ---------------------------------------------------------------- drawing
  draw() { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.paint(); }); }

  private ground(dpr: number) {
    const { base, t } = this;
    this.baseDpr = dpr;
    const bw = Math.round(this.W * (1 + 2 * EDGE) * dpr), bh = Math.round(this.H * (1 + 2 * EDGE) * dpr);
    if (base.width !== bw || base.height !== bh) { base.width = bw; base.height = bh; }
    const c = base.getContext("2d")!, k = t.k;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = this.pal.sea;
    c.fillRect(0, 0, bw, bh);
    if (this.land) {
      c.setTransform(dpr * k, 0, 0, dpr * k, dpr * (t.x + this.W * EDGE), dpr * (t.y + this.H * EDGE));
      c.lineJoin = "round";
      c.strokeStyle = this.pal.water; // engraved water lines along the coast
      for (const [w, a] of [[20, 0.1], [12, 0.13], [6, 0.18]]) { c.lineWidth = w / k; c.globalAlpha = a; c.stroke(this.land); }
      c.globalAlpha = 1;
      c.fillStyle = this.pal.land;
      c.fill(this.land, "evenodd");
      if (this.relief && this.layers.relief) {
        c.save();
        c.clip(this.land, "evenodd");
        c.globalAlpha = Math.max(0.26, 0.5 - Math.max(0, k - 2) * 0.06); // its pixels show from close by
        c.drawImage(this.relief, RELIEF[0], RELIEF[1], RELIEF[2] - RELIEF[0], RELIEF[3] - RELIEF[1]);
        c.restore();
      }
      c.strokeStyle = this.pal.water; c.lineWidth = 0.9 / k; c.globalAlpha = 0.75;
      c.stroke(this.rivers!);
      c.globalAlpha = 1;
      c.strokeStyle = this.pal.coast; c.lineWidth = 0.8 / k;
      c.stroke(this.land);
    }
    this.baseAt = t;
  }

  private paint() {
    if (!this.W || !this.host.offsetParent) return;
    const { t, W, H } = this;
    const now = performance.now(), took = now - this.lastFrame;
    this.lastFrame = now;
    if (!this.flying) this.slow = 0;
    else if (took > 21 && took < 250 && ++this.slow > 2) { this.sharp = Math.max(1, this.sharp - 0.5); this.slow = 0; }
    const dpr = this.flying ? this.sharp : this.dpr, cw = Math.round(W * dpr), ch = Math.round(H * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    // While the camera moves, shift and stretch the last ground rather than trace the coast
    // for every frame; paint a new one when that runs out, and a sharp one at rest.
    const lay = () => {
      const b = this.baseAt!, r = t.k / b.k;
      return { r, x: t.x - (b.x + W * EDGE) * r, y: t.y - (b.y + H * EDGE) * r, w: W * (1 + 2 * EDGE) * r, h: H * (1 + 2 * EDGE) * r };
    };
    let g = this.baseAt && lay();
    if (!g || g.x > 0 || g.y > 0 || g.x + g.w < W || g.y + g.h < H || (this.flying ? g.r > 1.7 || g.r < 0.6 : g.r !== 1 || this.baseDpr !== dpr)) { this.ground(dpr); g = lay(); }
    const c = this.canvas.getContext("2d")!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (g.r === 1) c.drawImage(this.base, Math.round(g.x * dpr) / dpr, Math.round(g.y * dpr) / dpr, g.w, g.h);
    else c.drawImage(this.base, g.x, g.y, g.w, g.h);
    const taken: Box[] = [];
    const st = this.stage.getBoundingClientRect();
    for (const s of [".mv-info", ".mv-tools", ".mv-key"]) {
      const r = this.stage.querySelector(s)!.getBoundingClientRect();
      taken.push([r.left - st.left - 4, r.top - st.top - 4, r.right - st.left + 4, r.bottom - st.top + 4]);
    }
    if (this.layers.moves) for (const { pts } of this.lines.values()) this.wayOf(pts).forEach(([x, y], i, all) => { if (i % 2 === 0 || i > all.length - 4) taken.push([x - 6, y - 6, x + 6, y + 6]); });
    this.placeMarks(taken);
    const moving = this.placeLines(taken);
    this.cities(c, taken);
    this.lettering(c, taken);
    this.border(c, W, H);
    if (moving) this.draw();
  }

  private at_(p: XY): XY { return this.t.apply(p) as XY; }

  private wayOf(pts: XY[]): XY[] {
    const q = pts.map((a) => this.at_(a)), ev = this.stop?.ev;
    if (!ev) return q;
    const m = this.at_(project(ev.at)); // an arrow at the current event ends outside its marker
    const inside = (a: XY) => Math.hypot(a[0] - m[0], a[1] - m[1]) < 17;
    let n = q.length;
    while (n > 2 && inside(q[n - 1])) n--;
    return n === q.length ? q : [...q.slice(0, n), ((a: XY, b: XY): XY => {
      let lo = 0, hi = 1;
      for (let i = 0; i < 12; i++) { const t = (lo + hi) / 2; if (inside([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])) hi = t; else lo = t; }
      return [a[0] + (b[0] - a[0]) * lo, a[1] + (b[1] - a[1]) * lo];
    })(q[n - 1], q[n])];
  }

  private placeMarks(taken: Box[]) {
    const hits = (b: Box) => taken.reduce((s, o) => s + Math.max(0, Math.min(b[2], o[2]) - Math.max(b[0], o[0])) * Math.max(0, Math.min(b[3], o[3]) - Math.max(b[1], o[1])), 0);
    const list = [...this.marks].reverse(); // the current moment first
    const at = new Map<Stop, XY>();
    const spread = new Map<string, number>();
    for (const [s, m] of list) {
      const p = this.at_(project(s.ev!.at));
      // events in one place (Athens, Mytilene) stand side by side
      const key = String(s.ev!.at), nth = spread.get(key) ?? 0;
      spread.set(key, nth + 1);
      if (nth) { p[0] += 15 * nth; p[1] -= 7 * nth; }
      else if (this.phase(s) !== "now" && this.model.map.places.some((q) => q.id === s.ev!.placed && q.node)) { p[0] += 9; p[1] -= 9; } // leave the city itself in sight
      at.set(s, p);
      const ph = this.phase(s), r = ph === "past" ? 7 : ph === "now" ? 13 : 10;
      m.g.setAttribute("transform", `translate(${p[0].toFixed(1)},${p[1].toFixed(1)})`);
      taken.push([p[0] - r, p[1] - r, p[0] + r, p[1] + r]);
    }
    for (const [s, m] of list) {
      const p = at.get(s)!, ph = this.phase(s), now = ph === "now" && !this.people;
      const inView = p[0] > 10 && p[1] > 10 && p[0] < this.W - 10 && p[1] < this.H - 10;
      // the name, with the strengths under it, as one block
      const showCard = !!m.card && this.layers.forces && inView;
      if (m.card) m.card.style.display = "none";
      m.name.style.display = "none";
      if (!inView || (ph === "past" && !this.people)) continue;
      const tries = showCard ? [true, false] : [false];
      for (const withCard of tries) {
        const w = Math.max(m.nw + 6, withCard ? m.w : 0), nh = now ? 17 : 15, h = nh + (withCard ? m.h : 0), gap = now ? 19 : 14;
        const spots: XY[] = [[p[0] + gap, p[1] - h / 2], [p[0] - gap - w, p[1] - h / 2], [p[0] - w / 2, p[1] - gap - h], [p[0] - w / 2, p[1] + gap],
          [p[0] + gap * 0.6, p[1] - gap - h], [p[0] - gap * 0.6 - w, p[1] - gap - h], [p[0] + gap * 0.6, p[1] + gap], [p[0] - gap * 0.6 - w, p[1] + gap],
          ...(withCard ? [[p[0] + 44, p[1] - h - 40], [p[0] - 44 - w, p[1] - h - 40], [p[0] + 44, p[1] + 40], [p[0] - 44 - w, p[1] + 40]] as XY[] : [])];
        let best: Box | null = null, cost = Infinity;
        for (const [x, y] of spots) {
          const bx: Box = [x, y, x + w, y + h];
          const off = Math.max(0, 14 - x) + Math.max(0, 14 - y) + Math.max(0, x + w - this.W + 14) + Math.max(0, y + h - this.H + 14);
          const v = hits(bx) + off * 60;
          if (v < cost - 1) { cost = v; best = bx; }
        }
        if (cost > 4 && !now) continue; // no room: a smaller claim, or none
        const [x, y] = best!;
        m.name.style.display = "";
        const left = x + w / 2 < p[0] - 2, mid = Math.abs(x + w / 2 - p[0]) < 3;
        m.name.setAttribute("text-anchor", mid ? "middle" : left ? "end" : "start");
        m.name.setAttribute("x", String(mid ? p[0] : left ? x + w - 3 : x + 3));
        m.name.setAttribute("y", String(y + nh - 4));
        if (withCard) {
          m.card!.style.display = "";
          m.card!.setAttribute("transform", `translate(${(mid ? x + (w - m.w) / 2 : left ? x + w - m.w : x).toFixed(1)},${(y + nh).toFixed(1)})`);
        }
        taken.push([x - 2, y - 1, x + w + 2, y + h + 2]);
        break;
      }
    }
  }

  private placeLines(taken: Box[]): boolean {
    let moving = false;
    const now = performance.now();
    const ways = this.layers.moves ? [...this.lines.values()].map((l) => this.wayOf(l.pts)) : [];
    for (const { g, pts, born } of this.lines.values()) {
      g.style.display = this.layers.moves ? "" : "none";
      if (!this.layers.moves) continue;
      const p = Math.max(0, Math.min(1, (now - born) / 1700));
      if (p < 1) moving = true;
      const q = this.wayOf(pts);
      const f = easeCubicInOut(p) * (q.length - 1), i = Math.floor(f);
      const part = q.slice(0, i + 1);
      if (i < q.length - 1) part.push([q[i][0] + (q[i + 1][0] - q[i][0]) * (f - i), q[i][1] + (q[i + 1][1] - q[i][1]) * (f - i)]);
      const tip = part[part.length - 1];
      let back = part[0];
      for (let j = part.length - 2; j >= 0; j--) if (Math.hypot(part[j][0] - tip[0], part[j][1] - tip[1]) > 9) { back = part[j]; break; }
      const len = Math.hypot(tip[0] - back[0], tip[1] - back[1]);
      const show = p > 0 && len > 1;
      g.style.visibility = show ? "" : "hidden";
      if (!show) continue;
      const u: XY = [(tip[0] - back[0]) / len, (tip[1] - back[1]) / len];
      const end: XY = [tip[0] - u[0] * 8, tip[1] - u[1] * 8]; // the shaft stops inside the head
      const shaft = part.filter((a) => (a[0] - end[0]) * u[0] + (a[1] - end[1]) * u[1] < 0 || Math.hypot(a[0] - tip[0], a[1] - tip[1]) > 14);
      const d = "M" + [...shaft, end].map((a) => `${a[0].toFixed(1)},${a[1].toFixed(1)}`).join("L");
      const [halo, way, head, who] = g.children as unknown as SVGElement[];
      halo.setAttribute("d", d); way.setAttribute("d", d);
      head.setAttribute("d", `M${tip[0]},${tip[1]}L${tip[0] - u[0] * 13 - u[1] * 6.5},${tip[1] - u[1] * 13 + u[0] * 6.5}L${tip[0] - u[0] * 13 + u[1] * 6.5},${tip[1] - u[1] * 13 - u[0] * 6.5}Z`);
      // the name of the force, beside its course where there is room
      this.measure.font = "600 11.5px Inter, system-ui, sans-serif";
      const w = this.measure.measureText(who.textContent!).width + 4;
      who.style.display = "none";
      if (p < 0.55) continue;
      for (const at of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9, 0]) {
        const [x, y] = q[Math.round(at * (q.length - 1))];
        const spot = ([[x + 9, y - 15], [x - 9 - w, y - 15], [x + 9, y + 2], [x - 9 - w, y + 2], [x - w / 2, y - 24], [x - w / 2, y + 10]] as XY[]).find(([a, b]) =>
          a > 14 && b > 14 && a + w < this.W - 14 && b + 14 < this.H - 14 && !taken.some((o) => o[2] - o[0] !== 12 && a < o[2] && a + w > o[0] && b < o[3] && b + 14 > o[1])
          && !ways.some((o) => o.some((c) => c[0] > a - 2 && c[0] < a + w + 2 && c[1] > b - 1 && c[1] < b + 15)));
        if (!spot) continue;
        who.style.display = "";
        who.setAttribute("x", String(spot[0] + 2)); who.setAttribute("y", String(spot[1] + 11));
        taken.push([spot[0], spot[1], spot[0] + w, spot[1] + 14]);
        break;
      }
    }
    return moving;
  }

  /** A name with a halo, from x on, centred on y. Kept as a picture: outlining letters for every frame is slow. */
  private write(c: CanvasRenderingContext2D, s: string, x: number, y: number, fill: string) {
    const key = `${c.font}|${fill}|${s}`, H = 22;
    let pic = this.names.get(key);
    if (!pic) {
      pic = document.createElement("canvas");
      pic.width = Math.ceil((c.measureText(s).width + 8) * this.dpr); pic.height = H * this.dpr;
      const p = pic.getContext("2d")!;
      p.scale(this.dpr, this.dpr);
      p.font = c.font; p.textBaseline = "middle"; p.lineJoin = "round";
      p.strokeStyle = this.pal.land; p.lineWidth = 3; p.globalAlpha = 0.85;
      p.strokeText(s, 4, H / 2);
      p.globalAlpha = 1; p.fillStyle = fill;
      p.fillText(s, 4, H / 2);
      this.names.set(key, pic);
    }
    const snap = (v: number) => Math.round(v * this.dpr) / this.dpr;
    c.drawImage(pic, snap(x - 4), snap(y - H / 2), pic.width / this.dpr, H);
  }

  private cities(c: CanvasRenderingContext2D, taken: Box[]) {
    this.cityHits = [];
    if (!this.layers.cities) return;
    const named = new Set((this.stop?.routes ?? []).flatMap((r) => r.stops.map((s) => s.place)));
    const rank = (p: Place) => (p === this.place ? 3 : named.has(p.id) ? 2 : BIG.has(p.id) ? 1 : 0);
    const k = this.t.k, ev = this.stop?.ev;
    const extra: Place[] = (this.stop?.routes ?? []).flatMap((r) => r.stops.filter((s) => !s.place && !(ev && Math.hypot(ev.at[0] - r.path[s.i][0], ev.at[1] - r.path[s.i][1]) < 0.3))
      .map((s) => ({ id: "", name: s.name, at: r.path[s.i], title: "", url: "", revid: 0 })));
    extra.forEach((p) => named.add(p.id));
    for (const p of [...extra, ...this.model.map.places].sort((a, b) => rank(b) - rank(a) || (b.node ? 1 : 0) - (a.node ? 1 : 0))) {
      const r = rank(p);
      if (!r && (p.node ? k < 0.75 : k < 2.2)) continue;
      const [x, y] = this.at_(project(p.at));
      if (x < 8 || y < 8 || x > this.W - 8 || y > this.H - 8) continue;
      const n = p.node ? this.model.byId.get(p.node) : null, big = BIG.has(p.id) || p === this.place;
      this.cityHits.push({ p, x, y });
      const rad = big ? 4.2 : 3;
      c.beginPath(); c.arc(x, y, rad, 0, 7);
      c.fillStyle = n?.side ? this.pal[n.side] : n ? this.pal.neutral : this.pal.land;
      c.fill();
      c.lineWidth = 1.3; c.strokeStyle = this.pal.ink; c.stroke();
      if (p === this.place) { c.beginPath(); c.arc(x, y, 10, 0, 7); c.lineWidth = 2; c.stroke(); }
      c.font = `${big || r > 1 ? 600 : 500} ${big ? 13 : 11.5}px Inter, system-ui, sans-serif`;
      const w = c.measureText(p.name).width, h = 13;
      const spot = ([[x + rad + 4, y - h / 2], [x - rad - 4 - w, y - h / 2], [x - w / 2, y - rad - h - 2], [x - w / 2, y + rad + 2]] as XY[])
        .find(([a, b]) => a > 12 && a + w < this.W - 12 && !taken.some((o) => a < o[2] && a + w > o[0] && b < o[3] && b + h > o[1]));
      taken.push([x - rad, y - rad, x + rad, y + rad]);
      if (!spot) continue;
      c.textAlign = "left"; c.textBaseline = "middle";
      this.write(c, p.name, spot[0], spot[1] + h / 2, this.pal[big || r > 1 ? "ink" : "ink-2"]);
      taken.push([spot[0], spot[1], spot[0] + w, spot[1] + h]);
    }
  }

  private lettering(c: CanvasRenderingContext2D, taken: Box[]) {
    const sp = c as CanvasRenderingContext2D & { letterSpacing: string };
    c.textAlign = "center"; c.textBaseline = "middle";
    for (const l of LABELS) {
      if (this.t.k < l.k) continue;
      const [x, y] = this.at_(project(l.at));
      const size = l.size === 2 ? 22 : l.sea ? 15 : 14, text = l.sea ? l.t : l.t.toUpperCase();
      c.font = l.sea ? `italic 500 ${size}px "EB Garamond", Georgia, serif` : `600 ${l.size === 2 ? 14 : 10.5}px Inter, system-ui, sans-serif`;
      sp.letterSpacing = l.sea ? `${size * 0.14}px` : "2.4px";
      const w = c.measureText(text).width / 2 + 2, h = size / 2;
      if (x - w < 14 || x + w > this.W - 14 || y < 20 || y > this.H - 20 || taken.some((o) => x - w < o[2] && x + w > o[0] && y - h < o[3] && y + h > o[1])) continue;
      if (!l.sea) { c.strokeStyle = this.pal.land; c.lineWidth = 3; c.lineJoin = "round"; c.globalAlpha = 0.7; c.strokeText(text, x, y); }
      c.globalAlpha = l.sea ? 0.95 : 0.85;
      c.fillStyle = l.sea ? this.pal.water : this.pal.muted;
      c.fillText(text, x, y);
      c.globalAlpha = 1;
      taken.push([x - w, y - h, x + w, y + h]);
    }
    sp.letterSpacing = "0px";
  }

  /** The graduated frame of an engraved map: one bar to a degree (or five). */
  private border(c: CanvasRenderingContext2D, W: number, H: number) {
    const step = this.t.k < 0.9 ? 2 : this.t.k < 3 ? 1 : 0.5;
    c.fillStyle = this.pal.surface; c.fillRect(0, 0, W, 5); c.fillRect(0, H - 5, W, 5); c.fillRect(0, 0, 5, H); c.fillRect(W - 5, 0, 5, H);
    c.fillStyle = this.pal.ink;
    const lonAt = (x: number) => lonOf(this.t.invertX(x));
    for (let i = Math.floor(lonAt(0) / step); i * step < lonAt(W); i++) {
      if (i % 2) continue;
      const a = Math.max(5, this.at_(project([i * step, 38]))[0]), b = Math.min(W - 5, this.at_(project([(i + 1) * step, 38]))[0]);
      if (b > a) { c.fillRect(a, 1.5, b - a, 2.5); c.fillRect(a, H - 4, b - a, 2.5); }
    }
    for (let i = Math.floor(33 / step); i * step < 43; i++) {
      if (i % 2) continue;
      const a = Math.max(5, this.at_(project([20, (i + 1) * step]))[1]), b = Math.min(H - 5, this.at_(project([20, i * step]))[1]);
      if (b > a) { c.fillRect(1.5, a, 2.5, b - a); c.fillRect(W - 4, a, 2.5, b - a); }
    }
    c.lineWidth = 1; c.strokeStyle = this.pal.ink;
    c.strokeRect(0.5, 0.5, W - 1, H - 1); c.strokeRect(5.5, 5.5, W - 11, H - 11);
  }

  // ---------------------------------------------------------------- the panel
  /** Results so far, or over the whole war: one block for each battle with a victor. */
  private tally(until: number) {
    const { start, end } = this.model.war;
    const won = { athens: 0, sparta: 0, none: 0 };
    for (const s of this.stops) {
      const v = victor(s.ev);
      if (v && s.year >= start && s.end <= end && s.end <= until) won[v.side === "athens" || v.side === "sparta" ? v.side : "none"]++;
    }
    return won;
  }

  private tallyHtml(until: number, whole: boolean) {
    const w = this.tally(until), n = w.athens + w.sparta + w.none;
    if (!n) return "";
    return `<div class="mi-tally"><div class="bar" role="img" aria-label="Victories: Athens and allies ${w.athens}, Sparta and allies ${w.sparta}, others ${w.none}">${(["athens", "none", "sparta"] as const).map((k) => (w[k] ? `<i class="s-${k}" style="flex:${w[k]}"></i>` : "")).join("")}</div>
      <p><em>Won by</em> <span><i class="sw s-athens"></i>Athens <b>${w.athens}</b></span> <span><i class="sw s-sparta"></i>Sparta <b>${w.sparta}</b></span>${w.none ? ` <span><i class="sw s-none"></i>others <b>${w.none}</b></span>` : ""}</p>
      <p class="mi-note">${whole ? `The ${n} battles and campaigns of 431–404 BC that have a victor in Wikipedia’s infobox` : `Battles and campaigns of the war decided by the end of ${-until} BC`}</p></div>`;
  }

  private forcesHtml(e: MapEvent) {
    const s = inOrder(e), won = victor(e);
    if (s.length < 2) return "";
    const max = Math.max(...s.map((x) => x.count?.hi ?? 0));
    const col = (x: MapSide) => {
      const names = x.names.filter((n) => !/^Supported|namely$/.test(n)).map((n) => n.replace(/ \((?:joined|only).*\)$/, "").replace(/,? with the material.*$/, ""));
      const rows = (l: MapSide["strength"]) => l.map((r) => `<li${r.h ? ' class="h"' : ""}>${esc(r.t)}</li>`).join("");
      return `<div class="fc s-${tone(x.side)}">
        <div class="fn">${esc(names.slice(0, 3).join(", "))}${names.length > 3 ? ` <span>and ${names.length - 3} more</span>` : ""}</div>
        ${max ? `<div class="fv">${countText(x.count)}${x.count ? ` <small>${x.count.unit}</small>` : ""}</div><div class="fb"><i style="width:${x.count ? Math.max(2, (100 * x.count.hi) / max) : 0}%"></i></div>` : ""}
        ${x === won ? `<div class="fw">Victor</div>` : ""}
        ${x.strength.length > 1 ? `<details><summary>${x.strength.length > 4 ? "Full list" : "In detail"}</summary><ul>${rows(x.strength)}</ul></details>` : ""}
        ${x.losses.length ? `<div class="fl"><span>Losses</span> ${esc(x.losses.map((l) => l.t).join("; ").replace(/; \(/g, " ("))}</div>` : ""}</div>`;
    };
    const sum = s.some((x) => x.count?.parts);
    return `<div class="mi-forces">${s.map(col).join("")}</div>${sum ? `<p class="mi-note">Totals add up the troops or ships the infobox lists.</p>` : ""}`;
  }

  private movesHtml(routes: Route[]) {
    if (!routes.length) return "";
    return `<div class="mi-moves"><div class="kicker">Movements</div>${routes.map((r) => {
      const names = r.stops.map((s) => esc(s.name) + (s.implied ? "*" : ""));
      return `<div class="mm s-${tone(r.side)}"><div class="mw"><b>${esc(r.who)}</b> <span>${names.join(" → ")}</span></div>${r.quotes.map((q) => {
        const n = this.model.byId.get(q.node)!;
        return `<blockquote>${esc(q.text)} <a href="${esc(revisionUrl(n))}" target="_blank" rel="noopener"><span class="q-src">${esc(n.title)} ↗</span></a></blockquote>`;
      }).join("")}</div>`;
    }).join("")}${routes.some((r) => r.stops.some((s) => s.implied)) ? `<p class="mi-note">* Starting point implied, not stated: the force’s home.</p>` : ""}</div>`;
  }

  private fillInfo() {
    const s = this.stop, { war } = this.model, el = this.info;
    const open = el.classList.contains("more");
    el.classList.toggle("brief", !s && !!(this.people || this.place));
    if (!s) {
      const n = this.people, pl = this.place;
      const met = n ? this.battlesOf(n).length : 0;
      el.innerHTML = n || pl ? `
        <h3>${esc(n ? nameOf(n) : pl!.name)}</h3>
        <p title="${n ? "Named in the battle’s infobox, or in a quoted movement" : `Wikipedia’s coordinates for “${esc(pl!.title)}”`}">${n ? `${met} ${met === 1 ? "moment" : "moments"} on the map` : "Placed by Wikipedia’s coordinates"}</p>
        <button class="chip" data-a="all">The whole war</button>` : `
        <div class="mi-top whole"><div class="kicker">The war on the map</div><h2>${-war.start}–${-war.end} BC</h2>${this.tallyHtml(war.end, true)}</div>
        <div class="mi-body"><p>${this.stops.filter((x) => x.ev).length} events stand where Wikipedia puts them, with both sides’ strengths and ${this.model.map.routes.length} documented movements. Press play, or choose a marker.</p></div>
        <div class="mi-foot"><button class="primary" data-a="play">Play the war</button></div>`;
    } else {
      const n = s.node, e = s.ev, phase = e ? this.model.phaseOf(n) : war.phases?.find((p) => p.start <= s.year && p.end >= s.year)?.name;
      const place = e?.placed ? this.model.map.places.find((p) => p.id === e.placed) : null;
      const next = this.stops[this.at + 1];
      const year = s.end !== s.year ? `${-s.year}–${-s.end} BC` : fmtYear(s.year, n.type === "event" && n.approx);
      const rel = s.year < war.start ? "Before the war" : s.year > war.end || (s.year === war.end && !e?.sides && s.end > war.end) ? "After the war" : phase ?? "";
      el.innerHTML = `
        <div class="mi-top"><h2>${year}</h2><div class="mi-phase">${esc(rel)}</div>${this.tallyHtml(s.year, false)}</div>
        <div class="mi-event">
          ${n.img ? `<img src="${esc(n.img.url)}" alt="">` : ""}
          <h3>${esc(nameOf(n))}</h3>
          <div class="mi-date">${esc(e ? [n.dates && n.dates !== year ? n.dates : "", /^battle/.test(n.id) ? KIND[e.kind] : "", n.result].filter(Boolean).join(" · ") : n.desc ?? "")}</div>
        </div>
        <div class="mi-body">
          ${e ? this.forcesHtml(e) : ""}
          ${e ? `<p>${esc(clip(n.bio ?? "", 330))}</p>` : ""}
          ${this.movesHtml(s.routes)}
          ${place ? `<p class="mi-note">The article gives no coordinates; placed at “<a href="${esc(place.url)}?oldid=${place.revid}" target="_blank" rel="noopener">${esc(place.title)}</a>”.</p>` : ""}
        </div>
        <div class="mi-foot"><button class="chip mi-more" aria-expanded="${open}">${open ? "Less" : "More"}</button><button class="chip" data-a="card">Open the card</button>${next ? `<button class="mi-next" data-a="next">Next: ${esc(next.ev ? this.short(next.node) : next.routes[0].who)} ›</button>` : ""}</div>`;
    }
    el.scrollTop = 0;
    el.querySelector(".mi-more")?.addEventListener("click", (ev) => {
      const on = el.classList.toggle("more"), b = ev.currentTarget as HTMLElement;
      b.textContent = on ? "Less" : "More"; b.setAttribute("aria-expanded", String(on));
      this.pause(); this.draw();
    });
    el.querySelectorAll<HTMLButtonElement>("[data-a]").forEach((b) => b.addEventListener("click", () => {
      if (b.dataset.a === "play") this.play();
      else if (b.dataset.a === "next") { this.pause(); this.step(1); }
      else if (b.dataset.a === "card") { this.pause(); this.cb.onCard(s!.node); }
      else { this.show(-1); this.cb.onStop(null); }
    }));
  }

  // ---------------------------------------------------------------- the strip of years
  private xs: (year: number) => number = () => 0;

  private get span(): [number, number] { return [Math.min(...this.stops.map((s) => s.year)), Math.max(...this.stops.map((s) => s.year))]; }

  private buildStrip() {
    const W = this.strip.parentElement!.clientWidth;
    if (!W) return;
    const { war } = this.model, [y0, y1] = this.span, n = y1 - y0 + 1, L = 4, cw = (W - L * 2) / n;
    this.xs = (y) => L + (y - y0) * cw;
    const s = this.strip, H = 84, base = 62;
    s.innerHTML = "";
    s.setAttribute("viewBox", `0 0 ${W} ${H}`); s.setAttribute("width", String(W)); s.setAttribute("height", String(H));
    (war.phases ?? []).forEach((p, i, all) => {
      const x0 = this.xs(p.start), x1 = this.xs(all[i + 1] ? Math.min(p.end, all[i + 1].start) : p.end + 1);
      svg("rect", { x: x0, y: 0, width: Math.max(1, x1 - x0 - 1.5), height: 15, class: "ph" }, s);
      const fit = Math.floor((x1 - x0 - 8) / 6);
      if (fit >= 4) svg("text", { x: x0 + 4, y: 11, class: "pt" }, s).textContent = p.name.length <= fit ? p.name : p.name.slice(0, fit - 1) + "…";
    });
    svg("rect", { x: this.xs(war.start), y: base, width: this.xs(war.end + 1) - this.xs(war.start), height: 3, class: "wb" }, s);
    svg("line", { x1: L, x2: W - L, y1: base + 0.5, y2: base + 0.5, class: "ax" }, s);
    for (let y = y0; y <= y1; y++) {
      const major = y % 5 === 0;
      svg("line", { x1: this.xs(y), x2: this.xs(y), y1: base, y2: base + (major ? 6 : 3), class: "ax" }, s);
      if (major) svg("text", { x: Math.max(13, Math.min(W - 13, this.xs(y) + cw / 2)), y: base + 17, class: "yr" }, s).textContent = `${-y}`;
    }
    const high = new Map<number, number>(), bw = Math.max(3, Math.min(16, cw - 2)), bh = 6.4;
    this.stops.forEach((p, i) => {
      const k = high.get(p.year) ?? 0;
      high.set(p.year, k + 1);
      const x = this.xs(p.year) + (cw - bw) / 2, y = base - 2 - (k + 1) * (bh + 1.4);
      const side = tone(p.ev ? victor(p.ev)?.side : p.routes[0].side);
      const c = `b s-${side}${p.ev?.kind === "event" || (p.ev && !p.ev.won) ? " open" : ""}${p.ev ? "" : " move"}`;
      const e = p.ev ? svg("rect", { x, y, width: bw, height: bh, rx: 1, class: c, "data-i": i }, s) : svg("path", { d: `M${x},${y} L${x + bw},${y + bh / 2} L${x},${y + bh}Z`, class: c, "data-i": i }, s);
      svg("title", {}, e).textContent = `${p.ev ? nameOf(p.node) : p.routes[0].who}, ${-p.year} BC`;
    });
    svg("path", { class: "hd", d: `M-5,16 h10 v5 l-5,6 l-5,-6Z M0,26 V${base}` }, s);
    this.strip.setAttribute("aria-valuemin", "0"); this.strip.setAttribute("aria-valuemax", String(this.stops.length));
    this.markStrip();
  }

  private markStrip() {
    const cur = this.stop, hd = this.strip.querySelector<SVGPathElement>(".hd");
    if (!hd) return;
    this.strip.querySelectorAll<SVGElement>(".b").forEach((b) => {
      const i = Number(b.dataset.i);
      b.classList.toggle("cur", i === this.at);
      b.classList.toggle("dim", !!cur && i > this.at || !!this.people && !this.battlesOf(this.people).includes(this.stops[i]));
    });
    hd.style.display = cur ? "" : "none";
    if (cur) hd.setAttribute("transform", `translate(${(this.xs(cur.year) + this.xs(cur.year + 1)) / 2},0)`);
    this.strip.setAttribute("aria-valuenow", String(this.at + 1));
    this.strip.setAttribute("aria-valuetext", cur ? `${nameOf(cur.node)}, ${-cur.year} BC` : "The whole war");
  }

  private bindStrip() {
    const at = (ev: PointerEvent) => {
      const r = this.strip.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      const hit = this.stops.map((s, i) => ({ i, d: Math.abs((this.xs(s.year) + this.xs(s.year + 1)) / 2 - x) }));
      const near = Math.min(...hit.map((h) => h.d)), col = hit.filter((h) => h.d < near + 0.5);
      const row = Math.floor((62 - 2 - y) / 7.8); // which block of that year
      return col[Math.max(0, Math.min(col.length - 1, y > 62 || row < 0 ? 0 : row))].i;
    };
    const to = (i: number) => { if (i !== this.at) { this.show(i); this.cb.onStop(this.stop?.id ?? null); } };
    this.strip.addEventListener("pointerdown", (ev) => {
      this.pause();
      this.strip.setPointerCapture(ev.pointerId);
      to(at(ev));
      const move = (e: PointerEvent) => to(at(e));
      const up = () => { this.strip.removeEventListener("pointermove", move); for (const t of ["pointerup", "pointercancel"]) this.strip.removeEventListener(t, up); };
      this.strip.addEventListener("pointermove", move);
      for (const t of ["pointerup", "pointercancel"]) this.strip.addEventListener(t, up);
    });
    this.strip.addEventListener("keydown", (ev) => {
      const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[ev.key];
      if (d) { ev.preventDefault(); this.pause(); this.step(d); }
      else if (ev.key === "Home" || ev.key === "End") { ev.preventDefault(); this.pause(); to(ev.key === "Home" ? 0 : this.stops.length - 1); }
    });
  }
}
