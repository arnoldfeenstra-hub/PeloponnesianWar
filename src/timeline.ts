import { scaleLinear, type ScaleLinear } from "d3-scale";
import { esc } from "./card";
import { nameOf, type GNode, type Model } from "./data";
import { calm } from "./graph";

const NS = "http://www.w3.org/2000/svg";
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

export interface TimelineCallbacks {
  onHover(n: GNode | null, x: number, y: number): void;
  onClick(n: GNode | null): void;
}

/** One mark. y0/y1 are the years it covers; a figure's are only those Wikipedia documents. */
type Item = { n: GNode; y0: number; y1: number; g: SVGGElement };

const FADE = 26; // px a bar trails off where no birth or death date is given

const SIDES: [string, string][] = [["athens", "Athens & allies"], ["sparta", "Sparta & allies"], ["persia", "Persia"], ["other", "Others"]];

export class TimelineView {
  root: HTMLDivElement;
  head: SVGSVGElement;
  body: SVGSVGElement;
  scroller: HTMLDivElement;
  x!: ScaleLinear<number, number>;
  year: number;
  selected: GNode | null = null;
  items = new Map<GNode, Item>();
  warOnly = false;
  playing = 0;
  width = 0;
  cursorHead!: SVGGElement;
  cursorBody!: SVGLineElement;
  readout: HTMLDivElement;
  private links!: SVGGElement;
  private built = false;
  private peopleTop = 0;

  constructor(private host: HTMLElement, private model: Model, private cb: TimelineCallbacks) {
    this.year = model.war.start;
    this.root = document.createElement("div");
    this.root.className = "timeline";
    this.root.innerHTML = `
      <div class="tl-toolbar">
        <button class="tl-play chip" aria-label="Play through the years"><span class="i">▶</span> Play</button>
        <div class="tl-year"></div>
        <div class="tl-readout"></div>
        <div class="tl-range seg" role="group" aria-label="Time range">
          <button data-r="era" class="on" aria-pressed="true">Whole era</button><button data-r="war" aria-pressed="false">War years</button>
        </div>
      </div>
      <div class="tl-headwrap"></div>
      <div class="tl-scroll"></div>`;
    host.appendChild(this.root);
    this.head = el("svg", { class: "tl-head" }) as SVGSVGElement;
    this.root.querySelector(".tl-headwrap")!.appendChild(this.head);
    this.scroller = this.root.querySelector(".tl-scroll") as HTMLDivElement;
    this.body = el("svg", { class: "tl-body" }) as SVGSVGElement;
    this.scroller.appendChild(this.body);
    this.readout = this.root.querySelector(".tl-readout") as HTMLDivElement;

    this.root.querySelector(".tl-play")!.addEventListener("click", () => this.togglePlay());
    this.root.querySelectorAll<HTMLButtonElement>(".tl-range button").forEach((b) =>
      b.addEventListener("click", () => {
        this.root.querySelectorAll(".tl-range button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
        this.warOnly = b.dataset.r === "war";
        this.build();
      }));

    const scrub = (ev: PointerEvent) => {
      const r = this.head.getBoundingClientRect();
      this.setYear(Math.round(this.x.invert(ev.clientX - r.left)));
    };
    this.head.addEventListener("pointerdown", (ev) => {
      this.head.setPointerCapture(ev.pointerId);
      this.stop();
      scrub(ev);
      const move = (e: PointerEvent) => scrub(e);
      const up = () => { for (const t of ["pointerup", "pointercancel"]) this.head.removeEventListener(t, up); this.head.removeEventListener("pointermove", move); };
      this.head.addEventListener("pointermove", move);
      for (const t of ["pointerup", "pointercancel"]) this.head.addEventListener(t, up);
    });
    for (const [k, v] of Object.entries({ role: "slider", tabindex: "0", "aria-label": "Year" })) this.head.setAttribute(k, v);
    this.root.tabIndex = -1;
    this.root.addEventListener("keydown", (ev) => {
      if ((ev.target as Element).closest("button")) return;
      const [d0, d1] = this.x.domain();
      const to = { ArrowLeft: this.year - 1, ArrowRight: this.year + 1, PageUp: this.year - 10, PageDown: this.year + 10, Home: d0, End: d1 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      this.stop();
      this.setYear(to);
    });
    new ResizeObserver(() => { if (this.root.offsetParent && this.scroller.clientWidth !== this.width) this.build(); }).observe(this.scroller);
  }

  show() { if (!this.built || this.width !== this.scroller.clientWidth) this.build(); this.root.focus({ preventScroll: true }); }

  build() {
    const W = this.scroller.clientWidth;
    if (!W) return;
    this.width = W;
    this.built = true;
    const m = this.model;
    const domain: [number, number] = this.warOnly ? [m.war.start - 2, m.war.end + 1] : [-465, -385];
    const L = 24, R = 24;
    this.x = scaleLinear().domain(domain).range([L, W - R]);
    const x = this.x;
    const clampX = (y: number) => Math.max(L - 6, Math.min(W - R + 6, x(y)));
    this.items.clear();

    // ---------------- sticky head: axis + campaign phases
    const head = this.head;
    head.innerHTML = "";
    const yAxis = 24, yPhase = 32, H = 58;
    head.setAttribute("width", String(W));
    head.setAttribute("height", String(H));
    head.setAttribute("viewBox", `0 0 ${W} ${H}`);
    el("rect", { x: x(m.war.start), y: yPhase, width: x(m.war.end) - x(m.war.start), height: H - yPhase, class: "tl-warband" }, head);
    const phases = m.war.phases ?? [];
    phases.forEach((p, i) => {
      // a phase that runs into the year the next one opens stops there
      const next = phases[i + 1];
      const x0 = x(p.start), x1 = x(next ? Math.min(p.end, next.start) : p.end);
      const g = el("g", { class: "tl-phase" }, head);
      el("rect", { x: x0, y: yPhase, width: Math.max(2, x1 - x0 - 2), height: 18, rx: 2 }, g);
      const w = x1 - x0;
      const t = el("text", { x: x0 + 6, y: yPhase + 12.5 }, g);
      t.textContent = w > p.name.length * 6.2 + 8 ? p.name : w > 34 ? p.name.slice(0, Math.floor((w - 12) / 6.2)) + "…" : "";
      const tip = el("title", {}, g); tip.textContent = `${p.name}, ${-p.start}–${-p.end} BC. ${p.src ?? ""}`;
    });
    const step = this.warOnly ? 1 : 5;
    for (let y = Math.ceil(domain[0] / step) * step; y <= domain[1]; y += step) {
      const major = this.warOnly ? y % 5 === 0 : y % 10 === 0;
      el("line", { x1: x(y), x2: x(y), y1: yAxis - (major ? 7 : 4), y2: yAxis, class: "tl-tick" }, head);
      if ((major || (this.warOnly && W > 900)) && x(y) < W - 38) { // the last stretch belongs to "BC"
        const t = el("text", { x: x(y), y: yAxis - 11, class: major ? "tl-ticklabel major" : "tl-ticklabel" }, head);
        t.textContent = `${-y}`;
      }
    }
    el("line", { x1: L, x2: W - R, y1: yAxis, y2: yAxis, class: "tl-axis" }, head);
    const bc = el("text", { x: W - 10, y: yAxis - 11, class: "tl-ticklabel era", "text-anchor": "end" }, head); bc.textContent = "BC";
    this.cursorHead = el("g", { class: "tl-cursor" }, head) as SVGGElement;
    el("line", { x1: 0, x2: 0, y1: yAxis - 2, y2: H, class: "tl-cursor-line" }, this.cursorHead);
    el("rect", { x: -26, y: 0, width: 52, height: 18, rx: 9, class: "tl-cursor-chip" }, this.cursorHead);
    el("text", { x: 0, y: 12.5, class: "tl-cursor-text", "text-anchor": "middle" }, this.cursorHead);

    // ---------------- body lanes: events and works (labels for the best-connected)
    const body = this.body;
    body.innerHTML = "";
    this.links = el("g", { class: "tl-links" }, body) as SVGGElement;
    const measure = document.createElement("canvas").getContext("2d")!;
    const RH = 17;
    type Placed = { n: GNode; row: number; x0: number; x1: number; label: boolean; left: boolean };
    const packLane = (list: GNode[], labelFn: (n: GNode) => string, font: string, maxRows: number): Placed[] => {
      measure.font = font;
      const rows: [number, number][][] = Array.from({ length: maxRows }, () => []);
      const free = (r: number, a: number, b: number) => rows[r].every(([p, q]) => b < p - 3 || a > q + 3);
      const out: Placed[] = [];
      for (const n of [...list].sort((p, q) => q.deg - p.deg)) {
        const x0 = clampX(n.start!), x1 = Math.max(x0, clampX(n.end ?? n.start!));
        const lw = measure.measureText(labelFn(n)).width + 16;
        const left = x1 + lw > W; // no room before the edge: the name goes in front
        const a = left ? x0 - lw : x0 - 7, b = left ? x1 + 7 : x1 + lw;
        let row = rows.findIndex((_, r) => free(r, a, b));
        let label = true;
        if (row < 0) { label = false; row = rows.findIndex((_, r) => free(r, x0 - 7, x1 + 7)); }
        if (row < 0) { rows.push([]); row = rows.length - 1; }
        rows[row].push(label ? [a, b] : [x0 - 7, x1 + 7]);
        out.push({ n, row, x0, x1, label, left });
      }
      return out;
    };
    const evLabel = (n: GNode) => n.title.replace(/^Battle of /, "").replace(/ \(\d+.*\)$/, "").replace(/ of \d+ BC$/, "");
    const wLabel = (n: GNode) => n.title.replace(/ \(.*\)$/, "");
    const inRange = (n: GNode) => n.start != null && (n.end ?? n.start) >= domain[0] && n.start <= domain[1];
    const events = m.nodes.filter((n) => n.type === "event" && inRange(n));
    const works = m.nodes.filter((n) => n.type === "work" && inRange(n));
    const evP = packLane(events, evLabel, "500 11px Inter, system-ui, sans-serif", this.warOnly ? 6 : 5);
    const wP = packLane(works, wLabel, "italic 500 12.5px 'EB Garamond', Georgia, serif", 3);
    const evRows = Math.max(1, ...evP.map((p) => p.row + 1));
    const wRows = Math.max(1, ...wP.map((p) => p.row + 1));
    const yEvents = 30, yWorks = yEvents + evRows * RH + 30;
    const lane = (y: number, s: string) => { const t = el("text", { x: L, y, class: "tl-lane" }, body); t.textContent = s; };
    const tag = (g: SVGGElement, p: Placed, s: string) => {
      el("text", { x: p.left ? p.x0 - 9 : p.x1 + 9, y: 4, "text-anchor": p.left ? "end" : null }, g).textContent = s;
    };
    lane(yEvents - 10, "EVENTS");
    lane(yWorks - 10, "WORKS");
    for (const p of evP) {
      const g = el("g", { class: `tl-item tl-event${p.n.approx ? " approx" : ""}`, transform: `translate(0,${yEvents + p.row * RH + 6})` }, body) as SVGGElement;
      if (p.x1 - p.x0 > 3) el("rect", { x: p.x0, y: -1.5, width: p.x1 - p.x0, height: 3, class: "tl-span" }, g);
      el("path", { d: `M${p.x0},-5.5 L${p.x0 + 5.5},0 L${p.x0},5.5 L${p.x0 - 5.5},0Z`, class: "tl-diamond" }, g);
      if (p.label) tag(g, p, evLabel(p.n));
      this.items.set(p.n, { n: p.n, y0: p.n.start!, y1: p.n.end ?? p.n.start!, g });
      this.bindItem(g, p.n);
    }
    for (const p of wP) {
      const g = el("g", { class: `tl-item tl-work${p.n.approx ? " approx" : ""}`, transform: `translate(0,${yWorks + p.row * RH + 6})` }, body) as SVGGElement;
      el("rect", { x: p.x0 - 4, y: -4, width: 8, height: 8, class: "tl-square" }, g);
      if (p.x1 - p.x0 > 3) el("rect", { x: p.x0, y: -1, width: p.x1 - p.x0, height: 2, class: "tl-span" }, g);
      if (p.label) tag(g, p, wLabel(p.n));
      this.items.set(p.n, { n: p.n, y0: p.n.start!, y1: p.n.end ?? p.n.start!, g });
      this.bindItem(g, p.n);
    }
    el("line", { x1: L, x2: W - R, y1: yWorks + wRows * RH + 14, y2: yWorks + wRows * RH + 14, class: "tl-sep" }, body);
    this.peopleTop = yWorks + wRows * RH + 14;

    // ---------------- body: people as bars over their documented years, grouped by side
    const key = el("text", { x: L, y: this.peopleTop + 18, class: "tl-key" }, body);
    key.textContent = W > 640
      ? "Each bar covers the years Wikipedia documents; it trails off where no birth or death date is given. Dots: battles commanded. Hollow marks: approximate dates."
      : "Bars trail off where no birth or death date is given. Hollow: approximate.";
    measure.font = "500 13px 'EB Garamond', Georgia, serif";
    let y = this.peopleTop + 34;
    const BR = 20;
    for (const [side, label] of SIDES) {
      const people = m.nodes.filter((n) => n.type === "person" && (side === "other" ? !n.side : n.side === side));
      if (!people.length) continue;
      const withSpan = people.map((n) => ({ n, ys: m.documentedYears(n) })).filter(({ ys }) => ys.length)
        .map(({ n, ys }) => ({ n, y0: Math.min(...ys), y1: Math.max(...ys) }))
        .filter(({ y0, y1 }) => y1 >= domain[0] && y0 <= domain[1])
        .sort((a, b) => a.y0 - b.y0 || b.n.deg - a.n.deg);
      const t = el("text", { x: L, y: y + 10, class: "tl-group" }, body);
      t.textContent = `${label.toUpperCase()} · ${withSpan.length}`;
      el("rect", { x: L - 14, y: y + 3, width: 8, height: 8, rx: 4, class: `sw-${side}` }, body);
      y += 22;
      const rows: [number, number][][] = [];
      const [d0, d1] = this.x.domain();
      for (const { n, y0, y1 } of withSpan) {
        const openL = n.birth == null || y0 < d0, openR = n.death == null || y1 > d1;
        const x0 = Math.max(L - 6, clampX(y0) - (openL ? FADE : 0)), x1 = Math.min(W - R + 6, clampX(y1) + (openR ? FADE : 0));
        const name = n.title.replace(/ \((?:[^)]*)\)$/, "");
        const w = measure.measureText(name).width + 12;
        const labelRight = x1 + w < W - R;
        const a = labelRight ? x0 : Math.min(x0, Math.max(0, x0 - w)), bEnd = labelRight ? x1 + w : x1;
        let row = rows.findIndex((r) => r.every(([p, q]) => bEnd < p - 6 || a > q + 6));
        if (row < 0) { row = rows.length; rows.push([]); }
        rows[row].push([a, bEnd]);
        const g = el("g", { class: `tl-item tl-person side-${side}`, transform: `translate(0,${y + row * BR + 8})` }, body) as SVGGElement;
        const gid = `fade-${n.id}`;
        if (openL || openR) {
          const f = Math.min(0.5, FADE / Math.max(1, x1 - x0));
          const lg = el("linearGradient", { id: gid, x1: 0, x2: 1, y1: 0, y2: 0 }, g);
          for (const [at, on] of [[0, !openL], [f, true], [1 - f, true], [1, !openR]] as const)
            el("stop", { offset: at.toFixed(3), "stop-opacity": on ? 1 : 0, class: "stop" }, lg);
        }
        el("rect", { x: x0, y: -3, width: Math.max(4, x1 - x0), height: 6, rx: 3, class: "tl-bar", fill: openL || openR ? `url(#${gid})` : null }, g);
        for (const { node: e } of m.career(n))
          if (e.type === "event" && e.start! >= d0 && e.start! <= d1) el("circle", { cx: x(e.start!), cy: 0, r: 2.6, class: "tl-dot" }, g);
        const at = labelRight ? x1 + 6 : Math.max(4, x0 - w + 6);
        if (!labelRight && at + w > x0) el("rect", { x: at - 4, y: -8, width: w - 2, height: 16, class: "tl-plate" }, g); // the name has to sit on its own bar
        const tx = el("text", { x: at, y: 4.5 }, g); tx.textContent = name;
        this.items.set(n, { n, y0, y1, g });
        this.bindItem(g, n);
      }
      y += rows.length * BR + 22;
    }
    body.setAttribute("width", String(W));
    body.setAttribute("height", String(y + 20));
    this.cursorBody = el("line", { x1: 0, x2: 0, y1: 0, y2: y + 20, class: "tl-cursor-line" }, body) as SVGLineElement;
    this.head.setAttribute("aria-valuemin", String(domain[0]));
    this.head.setAttribute("aria-valuemax", String(domain[1]));
    this.setYear(this.year);
    this.select(this.selected);
  }

  /** Has this node a place here? City-states do, through their battles. */
  shows(n: GNode) {
    return n.type === "polity" ? this.model.career(n).length > 0
      : n.type === "person" ? this.model.documentedYears(n).length > 0 : n.start != null;
  }

  bindItem(g: SVGGElement, n: GNode) {
    g.addEventListener("pointerenter", (ev) => this.cb.onHover(n, ev.clientX, ev.clientY));
    g.addEventListener("pointermove", (ev) => this.cb.onHover(n, ev.clientX, ev.clientY));
    g.addEventListener("pointerleave", () => this.cb.onHover(null, 0, 0));
    g.addEventListener("click", (ev) => { ev.stopPropagation(); this.cb.onClick(n); });
  }

  setYear(y: number) {
    if (!this.x) { this.year = y; return; }
    const [d0, d1] = this.x.domain();
    y = Math.max(d0, Math.min(d1, y));
    this.year = y;
    const px = this.x(y);
    this.cursorHead.setAttribute("transform", `translate(${px},0)`);
    this.cursorHead.querySelector("text")!.textContent = `${-y} BC`;
    this.cursorBody.setAttribute("x1", String(px));
    this.cursorBody.setAttribute("x2", String(px));
    this.root.querySelector(".tl-year")!.textContent = `${-y} BC`;
    this.head.setAttribute("aria-valuenow", String(y));
    this.head.setAttribute("aria-valuetext", `${-y} BC`);
    let alive = 0, dated = 0;
    const now: GNode[] = [];
    for (const [n, it] of this.items) {
      const on = it.y0 <= y && it.y1 >= y;
      it.g.classList.toggle("future", it.y0 > y);
      it.g.classList.toggle("past", it.y1 < y && n.type === "person");
      if (n.type !== "person") { if (on) now.push(n); }
      else if (n.birth != null && n.death != null) { dated++; if (on) alive++; } // only lives with both dates can be counted
    }
    now.sort((a, b) => (a.type === b.type ? b.deg - a.deg : a.type === "event" ? -1 : 1));
    const warNote = y < this.model.war.start ? `${this.model.war.start - y} years before the war`
      : y > this.model.war.end ? `${y - this.model.war.end} years after the war`
      : `Year ${y - this.model.war.start + 1} of the war`;
    this.readout.innerHTML = `<div class="ro-note">${warNote} · ${alive} of the ${dated} figures with known birth and death dates were alive</div>` +
      (now.length ? `<ul>${now.slice(0, 4).map((n) => `<li><button data-id="${n.id}"><span class="ro-k ro-${n.type}"></span>${esc(nameOf(n))}</button></li>`).join("")}${now.length > 4 ? `<li class="more">+${now.length - 4} more</li>` : ""}</ul>` : `<ul><li class="more">No dated event this year</li></ul>`);
    this.readout.querySelectorAll<HTMLElement>("[data-id]").forEach((b) => b.addEventListener("click", () => this.cb.onClick(this.model.byId.get(b.dataset.id!)!)));
  }

  select(n: GNode | null) {
    this.selected = n;
    if (!this.built) return;
    this.root.classList.toggle("has-selection", !!n);
    for (const [m, it] of this.items) {
      it.g.classList.toggle("sel", m === n);
      it.g.classList.toggle("rel", !!n && n.nbrs.has(m));
    }
    this.links.innerHTML = "";
    if (!n) return;
    const it = this.items.get(n);
    if (!it) return;
    const top = it.g.getBoundingClientRect().top;
    const sr = this.scroller.getBoundingClientRect();
    if (top < sr.top + 20 || top > sr.bottom - 40)
      this.scroller.scrollBy({ top: top - sr.top - sr.height / 3, behavior: calm.matches ? "auto" : "smooth" });
    if (n.type !== "person") return;
    // career lines: from the figure's bar up to each battle they commanded in and work they wrote
    const yOf = (g: SVGGElement) => Number(g.getAttribute("transform")!.match(/,([\d.]+)\)/)![1]);
    const [d0, d1] = this.x.domain();
    for (const { node: e } of this.model.career(n)) {
      const to = this.items.get(e);
      if (to && e.start! >= d0 && e.start! <= d1)
        el("line", { x1: this.x(e.start!), x2: this.x(e.start!), y1: yOf(to.g) + 6, y2: yOf(it.g), class: "tl-link" }, this.links);
    }
  }

  togglePlay() {
    if (this.playing) return this.stop();
    const [d0, d1] = this.x.domain();
    if (this.year >= d1) this.setYear(d0);
    const btn = this.root.querySelector(".tl-play")!;
    btn.innerHTML = `<span class="i">❚❚</span> Pause`;
    this.playing = window.setInterval(() => {
      if (this.year >= this.x.domain()[1]) return this.stop();
      this.setYear(this.year + 1);
    }, this.warOnly ? 700 : 420);
  }

  stop() {
    if (!this.playing) return;
    clearInterval(this.playing);
    this.playing = 0;
    this.root.querySelector(".tl-play")!.innerHTML = `<span class="i">▶</span> Play`;
  }
}
