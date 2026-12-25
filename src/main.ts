import "./style.css";
import { esc, glyph, glyphHero, hopHtml, hopSentence, hoverHtml, panelHtml } from "./card";
import { dateLine, fetchGraph, Model, nameOf, shortDate, TYPE_LABEL, type GNode, type NodeType, type Source } from "./data";
import { GraphView } from "./graph";
import { MapView } from "./map";
import { TimelineView } from "./timeline";

type View = "graph" | "map" | "timeline" | "path";

const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector(s) as T;
const SITE = document.title;

const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private window */ } },
};

/** One part of a link. A mangled one is taken as it stands, and then simply matches nothing. */
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

async function boot() {
  const { graph, source } = await fetchGraph();
  (window as any).__app = new App(new Model(graph), source); // the QA script drives it through this
}

class App {
  view: View = "graph";
  graph: GraphView;
  timeline: TimelineView;
  map: MapView;
  selected: GNode | null = null;
  pathFrom: GNode | null = null;
  pathTo: GNode | null = null;
  paths: GNode[][] = [];
  pathIdx = 0;
  private hoverEl = $("#hovercard");
  private panel = $("#panel");
  private slider = $<HTMLInputElement>("#year");
  private playTimer = 0;

  constructor(public model: Model, public source: Source) {
    const hash = location.hash;
    // a shared link to a figure or a route goes straight there
    if (store.get("intro") || /^#(graph|map|timeline|path)\/./.test(hash)) document.body.classList.add("intro-done");
    this.graph = new GraphView($("#graph-view"), model, {
      onHover: (n, x, y) => this.hover(n, x, y),
      onClick: (n) => this.pick(n),
      onDblClick: (n) => this.expand(n),
    });
    this.timeline = new TimelineView($("#timeline-view"), model, {
      onHover: (n, x, y) => this.hover(n, x, y),
      onClick: (n) => this.pick(n),
    });
    this.map = new MapView($("#map-view"), model, {
      onHover: (n, x, y) => this.hover(n, x, y),
      onPick: (n) => this.pick(n),
      onStop: (id) => {
        this.closePanel();
        history.replaceState(null, "", `#map${id ? "/" + id : ""}`);
        this.mapMoved();
      },
      onCard: (n) => this.openPanel(n),
    });
    this.fillStats();
    this.bindChrome();
    this.bindYear();
    this.bindSearch($("#search"), (n) => this.go(this.view === "path" ? "graph" : this.view, n));
    this.bindPath();
    window.addEventListener("hashchange", () => this.route());
    this.route();
    document.body.classList.add("ready");
    // Canvas text is drawn with the web fonts: measure and draw again once they arrive.
    document.fonts?.ready.then(() => { this.graph.fontsChanged(); if (this.view === "timeline") this.timeline.build(); this.map.readPalette(); });
  }

  // ------------------------------------------------------------- routing
  go(view: View, n?: GNode | null) {
    const h = view === "path"
      ? "#path" + (this.pathFrom || this.pathTo ? `/${this.pathFrom?.id ?? ""}` : "") + (this.pathTo ? `/${this.pathTo.id}` : "")
      : `#${view}${n ? "/" + n.id : ""}`;
    this.dismissIntro();
    if (location.hash === h) this.route(); else location.hash = h;
  }

  route() {
    const [v, a, b] = location.hash.replace(/^#/, "").split("/").map(decode);
    const view: View = v === "timeline" || v === "path" || v === "map" ? v : "graph";
    this.setView(view);
    const at = (id?: string) => (id ? this.model.byId.get(id) ?? null : null);
    if (view === "path") {
      this.closePanel();
      // "#path" alone returns to the pair you had; anything longer says exactly who is chosen
      if (a !== undefined) { this.pathFrom = at(a); this.pathTo = at(b); }
      this.syncPathInputs();
      this.runPath();
      return;
    }
    if (view === "map") {
      const n = this.map.open(a); // a figure or a city; an event or a movement is a moment on the map itself
      if (n) {
        this.selected = this.timeline.selected = n;
        this.openPanel(n);
        if (!this.map.shows(n)) this.toast(`Wikipedia gives no place for ${nameOf(n)}`);
      } else { this.closePanel(); this.mapMoved(); }
      return;
    }
    const n = at(a);
    if (n) this.select(n);
    else this.clear(false);
  }

  private mapMoved() {
    const s = this.map.stop;
    this.selected = this.timeline.selected = s?.node ?? null;
    document.title = s ? `${nameOf(s.node)} on the map · ${SITE}` : SITE;
    $("#status").textContent = s ? `${nameOf(s.node)}, ${dateLine(s.node) || shortDate(s.node)}` : "The whole war on the map";
  }

  private setView(v: View) {
    this.stopPlay();
    this.timeline.stop();
    if (v !== "map") this.map.pause();
    this.hover(null);
    if (v !== this.view) $("#toast").classList.remove("on");
    if (v !== "path" && this.view === "path") this.graph.setPath(null);
    this.view = v;
    document.body.dataset.view = v;
    document.querySelectorAll<HTMLButtonElement>(".views button").forEach((b) => {
      b.classList.toggle("on", b.dataset.v === v);
      if (b.dataset.v === v) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    $("#graph-view").hidden = v === "timeline" || v === "map";
    $("#timeline-view").hidden = v !== "timeline";
    $("#map-view").hidden = v !== "map";
    if (v === "timeline") this.timeline.show();
    else if (v === "map") this.map.display();
    else this.graph.resize();
  }

  // ------------------------------------------------------------- selection
  /** A click on a node, or on the empty ground (null). */
  private pick(n: GNode | null) {
    if (this.view !== "path") { if (n) this.go(this.view, n); else this.clear(); return; }
    // six degrees: read a card without losing the route
    if (n) this.openPanel(n); else this.closePanel();
  }

  private select(n: GNode) {
    this.selected = n;
    this.reveal([n]);
    this.openPanel(n);
    if (this.view === "timeline") this.timeline.select(n);
    else this.graph.select(n);
    this.timeline.selected = n;
  }

  private expand(n: GNode) {
    if (this.view === "path") return this.pick(n);
    if (!this.graph.focus) return this.go("graph", n);
    const before = this.graph.focus.size;
    this.openPanel(n);
    this.graph.select(n, { expand: true });
    this.selected = this.timeline.selected = n;
    history.replaceState(null, "", `#graph/${n.id}`);
    const added = this.graph.focus.size - before;
    this.toast(added ? `Added ${added} connection${added === 1 ? "" : "s"} of ${nameOf(n)}` : `All of ${nameOf(n)}’s connections are in view`);
  }

  clear(updateHash = true) {
    if (this.view === "map") { // the card closes; a figure's or city's map goes back to the whole war
      const held = !!this.map.stop;
      this.closePanel();
      if (!held && location.hash.includes("/")) this.go("map");
      return;
    }
    this.selected = null;
    this.closePanel();
    this.graph.select(null);
    this.timeline.select(null);
    if (updateHash && this.view !== "path" && location.hash.includes("/")) history.replaceState(null, "", `#${this.view}`);
  }

  /** Never show a card for something the year filter is hiding. */
  private reveal(nodes: GNode[]) {
    if (nodes.some((n) => !this.graph.isVisible(n))) this.setYear(null);
  }

  // ------------------------------------------------------------- hover card
  private hover(n: GNode | null, x = 0, y = 0) {
    const el = this.hoverEl;
    if (!n) { el.classList.remove("on"); el.dataset.id = ""; return; }
    if (el.dataset.id !== n.id) {
      el.dataset.id = n.id;
      el.innerHTML = hoverHtml(n, this.view === "graph" ? "click to focus, double-click to expand" : "click to read");
      const img = el.querySelector("img");
      img?.addEventListener("error", () => { img.outerHTML = glyphHero(n, "hc-img hc-glyph"); });
    }
    el.classList.add("on");
    const r = el.getBoundingClientRect();
    let px = x + 18, py = y + 18;
    if (px + r.width > innerWidth - 12) px = x - r.width - 18;
    if (py + r.height > innerHeight - 12) py = innerHeight - r.height - 12;
    el.style.transform = `translate(${Math.max(8, px)}px, ${Math.max(8, py)}px)`;
  }

  // ------------------------------------------------------------- side card
  private openPanel(n: GNode) {
    const p = this.panel, m = this.model;
    p.innerHTML = panelHtml(n, m, { view: this.view, timeline: this.timeline.shows(n), map: this.map.shows(n) });
    p.scrollTop = 0;
    p.inert = false;
    document.body.classList.add("panel-open");
    if (this.view === "map") this.map.settle();
    document.title = `${nameOf(n)} · ${SITE}`;
    $("#status").textContent = `${nameOf(n)}, ${TYPE_LABEL[n.type].toLowerCase()}${dateLine(n) ? `, ${dateLine(n)}` : ""}. ${n.nbrs.size} connections.`;
    this.hover(null);
    const hero = p.querySelector<HTMLImageElement>(".hero img");
    hero?.addEventListener("error", () => { hero.closest(".hero")!.outerHTML = glyphHero(n); });
    $(".close", p).addEventListener("click", () => (this.view === "path" ? this.closePanel() : this.clear()));
    p.querySelectorAll<HTMLButtonElement>(".conn").forEach((b) => {
      const o = m.byId.get(b.dataset.id!)!;
      const point = (on: boolean) => { if (this.view === "graph") this.graph.point(on ? o : null); };
      b.addEventListener("click", () => this.go(this.view === "path" ? "graph" : this.view, o));
      b.addEventListener("pointerenter", () => point(true));
      b.addEventListener("pointerleave", () => point(false));
      b.addEventListener("focus", () => point(true));
      b.addEventListener("blur", () => point(false));
    });
    p.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) => b.addEventListener("click", () => {
      if (b.dataset.act !== "path") return this.go(b.dataset.act as View, n);
      this.pathFrom = n; this.pathTo = null;
      this.go("path");
      requestAnimationFrame(() => $<HTMLInputElement>("#path-to").focus());
    }));
  }

  private closePanel() {
    if (this.panel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.panel.inert = true;
    const was = document.body.classList.contains("panel-open");
    document.body.classList.remove("panel-open");
    if (was && this.view === "map") this.map.settle();
    document.title = SITE;
    this.graph?.point(null);
  }

  // ------------------------------------------------------------- search
  private bindSearch(input: HTMLInputElement, pick: (n: GNode) => void, types?: NodeType[]) {
    const list = document.createElement("ul");
    list.className = "results";
    list.id = `${input.id}-results`;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Matches");
    input.parentElement!.appendChild(list);
    for (const [k, v] of Object.entries({ role: "combobox", "aria-autocomplete": "list", "aria-controls": list.id, "aria-expanded": "false" })) input.setAttribute(k, v);
    let items: GNode[] = [], active = 0;
    const close = () => { items = []; list.classList.remove("on"); input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
    const render = () => {
      if (!input.value.trim()) return close();
      list.innerHTML = items.map((n, i) => `<li role="option" id="${list.id}-${i}" aria-selected="${i === active}" class="${i === active ? "on" : ""}" data-i="${i}">${glyph(n)}<span class="rt">${esc(nameOf(n))}</span><span class="rd">${esc(shortDate(n) || TYPE_LABEL[n.type])}</span></li>`).join("")
        || `<li class="none" role="option" aria-disabled="true">Nothing here by that name</li>`;
      list.classList.add("on");
      input.setAttribute("aria-expanded", "true");
      if (items.length) input.setAttribute("aria-activedescendant", `${list.id}-${active}`);
      list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
    };
    const find = () => { items = this.model.search(input.value, types); active = 0; render(); };
    const choose = (n: GNode) => { close(); input.blur(); if (input.id === "search") input.value = ""; pick(n); };
    input.addEventListener("input", find);
    input.addEventListener("focus", () => { input.select(); if (input.id === "search") find(); });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        if (!items.length) return;
        active = (active + (ev.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        render(); ev.preventDefault();
      } else if (ev.key === "Enter" && items[active]) { choose(items[active]); ev.preventDefault(); }
      else if (ev.key === "Escape") { close(); input.blur(); }
    });
    list.addEventListener("mousedown", (ev) => ev.preventDefault()); // keep the focus; pick on click, so a list can be scrolled by touch
    list.addEventListener("click", (ev) => {
      const li = (ev.target as HTMLElement).closest<HTMLElement>("li[data-i]");
      if (li) choose(items[Number(li.dataset.i)]);
    });
    input.addEventListener("blur", () => setTimeout(close, 150));
  }

  // ------------------------------------------------------------- six degrees
  private bindPath() {
    for (const [id, end] of [["#path-from", "pathFrom"], ["#path-to", "pathTo"]] as const) {
      const input = $<HTMLInputElement>(id);
      this.bindSearch(input, (n) => { this[end] = n; this.go("path"); }, ["person"]);
      input.addEventListener("input", () => { if (!input.value && this[end]) { this[end] = null; this.go("path"); input.focus(); } });
      input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) input.value = this[end] ? nameOf(this[end]!) : ""; }, 200));
    }
    $("#path-swap").addEventListener("click", () => { [this.pathFrom, this.pathTo] = [this.pathTo, this.pathFrom]; this.go("path"); });
    $("#path-random").addEventListener("click", () => this.randomPath());
    $("#path-again").addEventListener("click", () => { this.pathIdx = (this.pathIdx + 1) % this.paths.length; this.showPath(); });
    for (const id of ["#path-polities", "#path-strong"]) $(id).addEventListener("change", () => this.runPath());
  }

  private get pathOptions() {
    return { viaPolities: $<HTMLInputElement>("#path-polities").checked, strongOnly: $<HTMLInputElement>("#path-strong").checked };
  }

  private syncPathInputs() {
    $<HTMLInputElement>("#path-from").value = this.pathFrom ? nameOf(this.pathFrom) : "";
    $<HTMLInputElement>("#path-to").value = this.pathTo ? nameOf(this.pathTo) : "";
  }

  /** Two figures as far apart as chance finds: three steps or more if the options allow it. */
  private randomPath() {
    const people = this.model.nodes.filter((n) => n.type === "person");
    const any = () => people[Math.floor(Math.random() * people.length)];
    let found: GNode[] | null = null;
    for (let i = 0; i < 120 && (found?.length ?? 0) < 4; i++) {
      const p = this.model.shortestPaths(any(), any(), this.pathOptions, 1)[0];
      if (p && p.length > (found?.length ?? 2)) found = p;
    }
    if (!found) return this.toast("No two figures picked at random are linked this way. Try other options.");
    this.pathFrom = found[0]; this.pathTo = found[found.length - 1];
    this.go("path");
  }

  private runPath() {
    const { pathFrom: a, pathTo: b } = this;
    this.paths = a && b ? this.model.shortestPaths(a, b, this.pathOptions) : [];
    this.pathIdx = 0;
    if (this.paths.length) return this.showPath();
    this.graph.setPath(null);
    $("#path-again").hidden = true;
    const { viaPolities, strongOnly } = this.pathOptions;
    $("#path-result").innerHTML = `<p class="hint">${
      !a || !b ? "Pick two figures. The shortest chain of documented links between them — commands, battles, works, and sentences in their Wikipedia articles — is traced across the web."
      : a === b ? `That is ${esc(nameOf(a))} twice. Pick two different figures.`
      : `No documented chain connects ${esc(nameOf(a))} and ${esc(nameOf(b))}${strongOnly ? " through battles and authorship alone" : ""}. ${strongOnly || !viaPolities ? "Try other options above." : ""}`}</p>`;
  }

  private showPath() {
    const p = this.paths[this.pathIdx], n = this.paths.length;
    this.reveal(p);
    this.closePanel();
    this.graph.setPath(p);
    const stop = (x: GNode) => `<div class="hop">${glyph(x)}<button class="conn" data-id="${esc(x.id)}">${esc(nameOf(x))}</button></div>`;
    $("#path-result").innerHTML = `
      <div class="deg"><span class="n">${p.length - 1}</span><span>degree${p.length === 2 ? "" : "s"} of separation</span></div>
      <ol class="chain">${p.map((x, i) => `<li style="--d:${i}">${stop(x)}${i < p.length - 1 ? hopHtml(this.model.linkBetween(x, p[i + 1])!, this.model) : ""}</li>`).join("")}</ol>
      ${n > 1 ? `<p class="alt">Route ${this.pathIdx + 1} of ${n === 200 ? "200+" : n} equally short, best documented first</p>` : ""}`;
    $("#path-again").hidden = n < 2;
    document.title = `${nameOf(p[0])} to ${nameOf(p[p.length - 1])} · ${SITE}`;
    $("#status").textContent = `${p.length - 1} degrees: ${p.map(nameOf).join(", ")}`;
    $("#path-result").querySelectorAll<HTMLButtonElement>(".conn").forEach((b) =>
      b.addEventListener("click", () => this.openPanel(this.model.byId.get(b.dataset.id!)!)));
  }

  // ------------------------------------------------------------- chrome
  private dismissIntro(remember = false) {
    document.body.classList.add("intro-done");
    if (remember) store.set("intro", "1");
  }

  private bindChrome() {
    document.querySelectorAll<HTMLButtonElement>(".views button").forEach((b) =>
      b.addEventListener("click", () => this.go(b.dataset.v as View, b.dataset.v === "path" ? null : this.selected)));
    $("#wander").addEventListener("click", () => this.wander());
    $("#zoom-in").addEventListener("click", () => this.graph.zoomBy(1.4));
    $("#zoom-out").addEventListener("click", () => this.graph.zoomBy(1 / 1.4));
    $("#zoom-fit").addEventListener("click", () => { if (this.view !== "path") this.clear(); this.graph.fitAll(); });
    const systemDark = matchMedia("(prefers-color-scheme: dark)");
    $("#theme").addEventListener("click", () => {
      const root = document.documentElement.dataset;
      root.theme = (root.theme ? root.theme === "dark" : systemDark.matches) ? "light" : "dark";
      store.set("theme", root.theme);
      this.graph.readPalette(); this.map.readPalette();
    });
    systemDark.addEventListener("change", () => { this.graph.readPalette(); this.map.readPalette(); });

    const about = $<HTMLDialogElement>("#about");
    $("#about-open").addEventListener("click", () => about.showModal());
    about.addEventListener("click", (ev) => { if (ev.target === about || (ev.target as HTMLElement).matches(".close")) about.close(); });
    $("#intro-go").addEventListener("click", () => this.dismissIntro(true));

    document.addEventListener("keydown", (ev) => {
      const t = ev.target as HTMLElement;
      if (about.open || t.matches("input, textarea, select") || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === "/") { ev.preventDefault(); $<HTMLInputElement>("#search").focus(); }
      else if (ev.key === "Escape") {
        if (!document.body.classList.contains("intro-done")) this.dismissIntro(true);
        else if (this.view === "path") this.closePanel();
        else if (this.view === "map" && this.map.stop && !document.body.classList.contains("panel-open")) this.go("map");
        else this.clear();
      } else if (this.view === "map" && (ev.key === "ArrowLeft" || ev.key === "ArrowRight") && !t.closest(".mv-strip")) {
        ev.preventDefault();
        this.map.pause();
        this.map.step(ev.key === "ArrowRight" ? 1 : -1);
      } else if (ev.key.toLowerCase() === "w" && this.view === "graph") this.wander();
    });
  }

  // ------------------------------------------------------------- the web as of a year
  private bindYear() {
    const s = this.slider, { start, end } = this.model.war;
    s.min = String(start - 12); s.max = String(end + 6); s.value = s.max;
    s.addEventListener("input", () => { this.stopPlay(); this.setYear(Number(s.value)); });
    $("#year-all").addEventListener("click", () => { this.stopPlay(); this.setYear(null); });
    $("#year-play").addEventListener("click", () => {
      if (this.playTimer) return this.stopPlay();
      const at = this.graph.year;
      this.setYear(at == null || at >= Number(s.max) ? Number(s.min) : at);
      if (this.selected) this.clear();
      const b = $("#year-play");
      b.textContent = "❚❚"; b.setAttribute("aria-label", "Pause");
      this.playTimer = window.setInterval(() => {
        const y = this.graph.year ?? Number(s.max);
        if (y >= Number(s.max)) this.stopPlay(); else this.setYear(y + 1);
      }, 650);
    });
  }

  setYear(y: number | null) {
    this.graph.setYear(y);
    this.slider.value = y == null ? this.slider.max : String(y);
    this.slider.setAttribute("aria-valuetext", y == null ? "All years" : `${-y} BC`);
    $("#year-label").textContent = y == null ? "All years" : `${-y} BC`;
    $("#year-all").classList.toggle("on", y == null);
  }

  private stopPlay() {
    if (!this.playTimer) return;
    clearInterval(this.playTimer);
    this.playTimer = 0;
    const b = $("#year-play");
    b.textContent = "▶"; b.setAttribute("aria-label", "Play the war year by year");
  }

  // ------------------------------------------------------------- wander
  private visited = new Set<GNode>();

  /** A random step along a documented link, favouring strong ties and places not yet seen. */
  private wander() {
    const from = this.selected;
    const draw = <T>(items: T[], weight: (t: T) => number) => {
      let r = Math.random() * items.reduce((s, t) => s + weight(t), 0);
      return items.find((t) => (r -= weight(t)) <= 0) ?? items[items.length - 1];
    };
    let next: GNode;
    if (!from) {
      this.visited.clear();
      next = draw(this.model.nodes.filter((n) => n.type !== "polity" && n.deg >= 6 && this.graph.isVisible(n)), () => 1);
    } else {
      const steps = from.links.map((l) => ({ l, n: l.source === from ? l.target : l.source }))
        .filter(({ l, n }) => n.type !== "polity" && l.strength > 0.1 && this.graph.isVisible(n));
      if (!steps.length) return this.toast(`No further links from ${nameOf(from)}. Clear the view to start again.`);
      const s = draw(steps, ({ l, n }) => (0.3 + l.strength) * (this.visited.has(n) ? 0.08 : 1) * (1 + Math.min(n.deg, 20) / 20));
      next = s.n;
      this.toast(hopSentence(s.l, this.model));
    }
    if (!next) return;
    if (from) this.visited.add(from);
    this.visited.add(next);
    this.go("graph", next);
  }

  // ------------------------------------------------------------- texts
  private fillStats() {
    const { nodes, links, war } = this.model;
    const count = (t: NodeType) => nodes.filter((n) => n.type === t).length;
    const models = [...new Set(nodes.flatMap((n) => (n.art && !n.img ? [n.art.model] : [])))];
    $("#art-credit").textContent = models.length ? ` Illustrations: AI-generated with ${models.join(" and ")}; decorative.` : "";
    const stats = `<b>${count("person")}</b> figures · <b>${count("event")}</b> events · <b>${count("polity")}</b> states &amp; peoples · <b>${count("work")}</b> works · <b>${links.length.toLocaleString("en")}</b> connections`;
    document.querySelectorAll(".stats").forEach((e) => (e.innerHTML = stats));
    $("#intro-lead").textContent = war.lead;
    const art = nodes.filter((n) => n.art && !n.img).length;
    $("#about-counts").innerHTML = `${stats}. ${links.filter((l) => l.types.has("mentions")).length.toLocaleString("en")} of the connections include a sentence in which one article links another. ${nodes.filter((n) => n.img).length} cards carry a public-domain image from Wikimedia Commons${art ? ` and ${art} an AI illustration` : ""}. ${this.source === "database" ? "Served from the Neon Postgres database." : "Served from the snapshot of the Neon Postgres database."}`;
  }

  private toastTimer = 0;
  private toast(msg: string) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove("on"), 1800 + msg.length * 25);
  }
}

boot().catch((err) => {
  console.error(err);
  document.body.classList.add("failed");
  $("#loading").innerHTML = `The data could not be loaded. <button class="chip" onclick="location.reload()">Try again</button>`;
});
