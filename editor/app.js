/* RL Post-Training Canvas — editor (forked from the AI Builder Canvas editor).
 * Vanilla JS + SVG. No build step. Talks to the host page (../index.html) via
 * postMessage; the host runs the assistant (suggest, missing, validate, explain,
 * guide, demo, export). Works standalone too.
 */
(() => {
  "use strict";
  const DATA = "../data";
  // mode=layout: the Infrastructure view. The parts come from the pipeline, so here you can
  // only arrange them: move parts and boxes, reroute lines, change colours and labels.
  const LAYOUT = new URLSearchParams(location.search).get("mode") === "layout";
  const ICONS = "../icons";
  const NODE_W = 172, NODE_H = 54, PORT_R = 4;
  const CATEGORY_COLORS = {
    "Data & Tokenization": "#38bdf8", "Transformer Architecture": "#a78bfa",
    "Alternative Architectures": "#f472b6", "Training": "#34d399",
    "Training Optimization": "#22d3ee", "Quantization": "#fbbf24",
    "Inference Optimization": "#fb923c", "Serving & Runtime": "#60a5fa",
    "Hardware & Compute": "#f87171", "Memory Management": "#c084fc",
    "Networking & Interconnect": "#2dd4bf", "Context Management": "#facc15",
    "Evaluation & Observability": "#4ade80", "Orchestration & Agents": "#e879f9",
    "Multimodal & Vision": "#fb7185", "Safety & Alignment": "#dc2626",
    "AWS SageMaker & Bedrock": "#FF9900", "Composites": "#FF9900",
  };
  const FLOW_STYLE = {
    data:     { pattern: "solid",  color: "#94a3b8", shape: "orthogonal" },
    control:  { pattern: "dashed", color: "#fbbf24", shape: "orthogonal" },
    cached:   { pattern: "dotted", color: "#38bdf8", shape: "orthogonal" },
    residual: { pattern: "solid",  color: "#34d399", shape: "orthogonal" },
    feedback: { pattern: "dashed", color: "#c084fc", shape: "orthogonal" },
  };
  const FONT_MIN = 8, FONT_MAX = 28, LABEL_MAX = 100;

  // ---- state ----
  let catalog = { components: {}, allow: {}, flow: {}, composites: {}, containers: {}, examples: {}, groups: [] };
  let design = { design_id: "local", name: "Untitled", nodes: [], edges: [], viewport: { x: 40, y: 60, zoom: 1 } };
  let selectedNodes = new Set();  // node ids (supports marquee multi-select)
  let selectedEdge = null;        // edge id
  let selectedGroup = null;       // group id ("×N Layers" box)
  let selectedCallout = null;     // callout id (side detail note)
  let groupLassoMode = false;     // when on, the next empty-canvas drag boxes nodes to group
  let groupLassoTargetId = null;  // if set, the lasso ADDS to this existing group instead of creating one
  let readonly = false;
  // A concept shown from the chat: its parts glow, everything else fades, and arrows flow
  // along the path in order. { label, nodes: Set, slots: Set("n5.rollout"), pairs: [[a, b]] }
  let highlight = null;
  let runResults = {};  // node_id -> {status, primary:{key,value,trend}, series:{key:[[step,v]]}, alerts:[]} from the host
  let seq = 1;
  // "Diagram look": light/paper theme with plain white boxes (Raschka-style).
  // Per-browser view preference, persisted in localStorage.
  let diagramLook = false;
  const LOOK_KEY = LAYOUT ? "abc_diagram_look_layout" : "abc_diagram_look";
  try { const v = localStorage.getItem(LOOK_KEY); diagramLook = LAYOUT ? v !== "0" : v === "1"; } catch (e) {}

  const $ = (id) => document.getElementById(id);
  const svg = $("scene"), vp = $("viewport");
  // The selected line's handles sit above the parts, so a port circle never covers a round end.
  const nodesLayer = $("nodes-layer"), edgesLayer = $("edges-layer"), wireLayer = $("wire-layer"), handlesLayer = $("edge-handles-layer"), chipsLayer = $("group-chips-layer");
  const groupsLayer = $("groups-layer"), calloutsLayer = $("callouts-layer");

  // ---- bridge ----
  function post(msg) { try { window.parent && window.parent.postMessage(msg, "*"); } catch (e) {} }
  let changeTimer = null;
  // ---- undo / redo: a snapshot of the design after every change ----
  const HISTORY_MAX = 100;
  let history = [], future = [];
  function snapshot() {
    return JSON.stringify({ nodes: design.nodes, edges: design.edges, groups: design.groups || [], callouts: design.callouts || [] },
      (k, v) => (k.startsWith("__") ? undefined : v));
  }
  function resetHistory() { history = [snapshot()]; future = []; updateUndoButtons(); }
  function recordHistory() {
    const s = snapshot();
    if (history[history.length - 1] === s) return;
    history.push(s); if (history.length > HISTORY_MAX) history.shift();
    future = []; updateUndoButtons();
  }
  function restore(s) {
    const d = JSON.parse(s);
    design.nodes = d.nodes; design.edges = d.edges; design.groups = d.groups; design.callouts = d.callouts;
    selectedNodes = new Set(); selectedEdge = null; selectedGroup = null; selectedCallout = null;
    renderProps(); render();
    post({ type: "graph_changed", design_id: design.design_id, graph: serialize() });
    updateUndoButtons();
  }
  function undo() { if (readonly || history.length < 2) return; future.push(history.pop()); restore(history[history.length - 1]); toast("Undone.", "ok"); }
  function redo() { if (readonly || !future.length) return; const s = future.pop(); history.push(s); restore(s); toast("Redone.", "ok"); }
  function updateUndoButtons() {
    const u = document.querySelector('#toolbar .tb[data-act="undo"]'), r = document.querySelector('#toolbar .tb[data-act="redo"]');
    if (u) u.disabled = history.length < 2; if (r) r.disabled = !future.length;
  }
  function emitChange() {
    if (readonly) return;
    recordHistory();
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => post({ type: "graph_changed", design_id: design.design_id, graph: serialize() }), 500);
  }
  function serialize() {
    return { design_id: design.design_id, name: design.name, nodes: design.nodes, edges: design.edges, viewport: design.viewport, groups: design.groups || [], callouts: design.callouts || [] };
  }
  window.addEventListener("message", (e) => {
    const m = e.data || {};
    if (m.command) { try { post({ type: "cmd_received", command: m.command }); } catch (err) {} }
    if (m.command === "load") loadDocument(m.payload || {});
    else if (m.command === "set_name") { design.name = m.payload || design.name; }
    else if (m.command === "set_readonly") setReadonly(!!m.payload);
    else if (m.command === "toggle_panel") togglePanel(m.payload.panel, m.payload.visible);
    else if (m.command === "suggestions") renderSuggestions(m.payload);
    else if (m.command === "missing") renderMissing(m.payload);
    else if (m.command === "validation") renderValidation(m.payload);
    else if (m.command === "guide") renderGuide(m.payload);
    else if (m.command === "explain") renderExplain(m.payload);
    else if (m.command === "run_results") { runResults = m.payload || {}; render(); renderProps(); }
    else if (m.command === "add_part") {
      const n = createNode(m.payload, nextFreeColumnX(), 80);
      if (n) { placeNear(n); render(); emitChange(); focusNode(n.id); setTimeout(() => showLinkOptions(n.id), 0); }
    }
    else if (m.command === "add_lines") {
      // Lines a newer version of a ready-made design has, added to an older saved copy (parts stay where they are).
      (m.payload || []).forEach(l => { if (nodeById(l.from) && nodeById(l.to)) connectExplicit(l.from, l.to, l.to_port); });
      render(); emitChange();
    }
    else if (m.command === "set_slot") {
      // Apply a best-practice change inside a trainer box: swap the slot and/or set its settings.
      const p = m.payload || {}, n = nodeById(p.node);
      if (n && n.container && n.container.rl) {
        if (p.type_id && p.type_id !== n.container.slots[p.ref]) replaceSlot(n, p.ref, p.type_id);
        if (p.params) n.container.params[p.ref] = { ...(n.container.params[p.ref] || {}), ...p.params };
        render(); renderProps(); emitChange();
        post({ type: "graph", graph: serialize(), reason: "infra" });
      }
    }
    else if (m.command === "chat_actions") {
      // Run actions the person clicked in the chat. refs map names the tutor chose to node ids.
      const res = [], refs = m.payload.refs || {};
      const id = (x) => (x && nodeById(x)) ? x : refs[x];
      (m.payload.actions || []).forEach(a => {
        try {
          if (a.type === "add") {
            const n = createNode(a.part, nextFreeColumnX(), 80, a.params ? { params: { ...a.params } } : {});
            if (!n) { res.push({ ok: false, msg: `Unknown part ${a.part}` }); return; }
            if (a.ref) refs[a.ref] = n.id; placeNear(n); res.push({ ok: true, msg: `Added ${nodeName(n.id)} (${n.id})` });
          } else if (a.type === "connect") {
            const s = nodeById(id(a.from)), t = nodeById(id(a.to));
            if (!s || !t) { res.push({ ok: false, msg: "A part to connect is not on the canvas" }); return; }
            const before = design.edges.length;
            if (a.to_port) connectExplicit(s.id, t.id, a.to_port); else connectByType(s.id, t.id);
            if (design.edges.length > before) { placeNear(t); res.push({ ok: true, msg: `Connected ${nodeName(s.id)} → ${nodeName(t.id)}` }); }
            else res.push({ ok: false, msg: `${nodeName(s.id)} cannot connect to ${nodeName(t.id)}${a.to_port ? "'s " + a.to_port : ""} (or it already is)` });
          } else if (a.type === "set") {
            const n = nodeById(id(a.node)), ct = n && comp(n.type_id), p = ct && (ct.params || []).find(x => x.key === a.param);
            if (!p) { res.push({ ok: false, msg: `No setting ${a.param}` }); return; }
            n.params = n.params || {}; n.params[a.param] = a.value; res.push({ ok: true, msg: `${nodeName(n.id)}: ${p.label} = ${a.value}` });
          } else if (a.type === "slot") {
            const n = nodeById(id(a.node));
            if (!n || !n.container || !n.container.rl) { res.push({ ok: false, msg: "Not a part with a box" }); return; }
            if (a.type_id && !replaceSlot(n, a.ref, a.type_id)) { res.push({ ok: false, msg: "That cannot go in this slot" }); return; }
            if (a.params) n.container.params[a.ref] = { ...(n.container.params[a.ref] || {}), ...a.params };
            openBox(n, true); res.push({ ok: true, msg: `${nodeName(n.id)}: ${a.ref} slot updated` });
          } else if (a.type === "select") {
            const n = nodeById(id(a.node)); if (!n) { res.push({ ok: false, msg: "Not on the canvas" }); return; }
            if (a.open && n.container) openBox(n, true);
            focusNode(n.id); res.push({ ok: true, msg: `Selected ${nodeName(n.id)}: its settings are in the Properties panel` });
          } else if (a.type === "delete") {
            const n = nodeById(id(a.node)); if (!n) { res.push({ ok: false, msg: "Not on the canvas" }); return; }
            selectedNodes = new Set([n.id]); const nm = nodeName(n.id); deleteSelection(); res.push({ ok: true, msg: `Deleted ${nm}` });
          } else if (a.type === "disconnect") {
            const s = nodeById(id(a.from)), t = nodeById(id(a.to));
            const before = design.edges.length;
            if (s && t) design.edges = design.edges.filter(e => !(e.source.node === s.id && e.target.node === t.id && (!a.to_port || e.target.port === a.to_port)));
            res.push(design.edges.length < before ? { ok: true, msg: `Removed the line ${nodeName(s.id)} → ${nodeName(t.id)}` } : { ok: false, msg: "That line is not on the canvas" });
          } else if (a.type === "layout") { autoLayout(); res.push({ ok: true, msg: "Tidied the layout" }); }
        } catch (err) { res.push({ ok: false, msg: String(err) }); }
      });
      render(); renderProps(); emitChange();
      post({ type: "chat_result", results: res, refs, graph: serialize() });
    }
    else if (m.command === "locate") { const ct = comp(m.payload); if (ct) locatePaletteItem(ct.id, ct.display_name); }
    else if (m.command === "request_validate_ui") { const b = document.querySelector('#toolbar .tb[data-act="validate"]'); if (b) b.click(); }
    else if (m.command === "close_guide") { clearTimeout(guideTimer); guide = null; const gp = $("guide-panel"); if (gp) gp.hidden = true; }
    else if (m.command === "drop_pattern") { const r = svg.getBoundingClientRect(); const w = screenToWorld(r.left + (design.nodes.length ? 80 : 340), r.top + 70); dropComposite(m.payload, Math.max(w.x, nextFreeColumnX()), w.y); render(); emitChange(); setTimeout(fitView, 50); }
    else if (m.command === "focus") focusNode(m.payload);
    else if (m.command === "highlight") showHighlight(m.payload);
    else if (m.command === "clear_highlight") { highlight = null; render(); updateHighlightLabel(); }
    else if (m.command === "clear") loadDocument({ design_id: "local", name: "Untitled", nodes: [], edges: [] });
    else if (m.command === "request_graph") post({ type: "graph", graph: serialize(), reason: m.payload || "", selected: [...selectedNodes] });
  });

  // ---- boot ----
  async function boot() {
    try {
      const opts = { cache: "no-store" };  // always load the latest taxonomy/rules
      const [c, comp, comps, cont, examples, groups] = await Promise.all([
        fetch(`${DATA}/${LAYOUT ? "infra_components.json" : "components.json"}`, opts).then(r => r.json()),
        fetch(`${DATA}/compatibility.json`, opts).then(r => r.json()),
        fetch(`${DATA}/composites.json`, opts).then(r => r.json()),
        fetch(`${DATA}/containers.json`, opts).then(r => r.json()),
        fetch(`${DATA}/data_examples.json`, opts).then(r => r.json()).catch(() => ({})),
        fetch(`${DATA}/palette_groups.json`, opts).then(r => r.json()).catch(() => ([])),
      ]);
      catalog.groups = groups || [];
      catalog.groups.forEach(g => { CATEGORY_COLORS[g.name] = g.color; });
      c.forEach(ct => { catalog.components[ct.id] = ct; });
      catalog.allow = comp.allow || {}; catalog.flow = comp.flow || {};
      catalog.composites = comps || {}; catalog.containers = cont || {};
      catalog.examples = examples || {};
      // Seed datasets: public datasets this canvas can show, explain and suggest (seed-data/catalog.json).
      catalog.seeds = LAYOUT ? [] : await fetch("../seed-data/catalog.json", opts).then(r => r.ok ? r.json() : null).then(j => (j && j.datasets) || []).catch(() => []);
      if (LAYOUT) { catalog.composites = {}; catalog.containers = {}; catalog.groups = []; catalog.allow = { infra: ["infra"] }; catalog.flow = { "infra->infra": "data" }; }
      buildPalette();
      wireToolbar();
      wirePanels();
      wireCanvas();
      applyDiagramLook();
      applyViewport();
      resetHistory();
      if (LAYOUT) setupLayoutMode();
      post({ type: "ready" });
    } catch (err) {
      toast("Failed to load component library: " + err, "error");
    }
  }

  // ---- palette (Task 8) ----
  // Palette: RL groups first (patterns, then the RL building blocks), then the
  // general AI building blocks from the original canvas, collapsed by default.
  const collapsedCats = new Set();
  let collapsedInit = false;
  function buildPalette(filter = "") {
    const list = $("palette-list");
    list.innerHTML = "";
    const byCat = {};
    Object.values(catalog.components).forEach(ct => { if (!ct.internal) (byCat[ct.category] ||= []).push(ct); });
    const patterns = [], recipes = [], generalComps = [];
    Object.entries(catalog.composites).forEach(([id, sp]) => {
      const recipe = sp.kind === "recipe";
      const item = { id, display_name: sp.display_name, category: sp.scenario ? (recipe ? "Recipes · complete solutions" : "Patterns · one-drop pipelines") : "Composites", __composite: true, recipe, scenario: sp.scenario, size: (sp.nodes || []).length };
      if (sp.concept) return;  // concept builds are reached from the Ask box, not the palette
      (sp.scenario ? (recipe ? recipes : patterns) : generalComps).push(item);
    });
    if (recipes.length) byCat["Recipes · complete solutions"] = recipes;
    if (patterns.length) byCat["Patterns · one-drop pipelines"] = patterns;
    if (generalComps.length) byCat["Composites"] = generalComps;
    const groups = catalog.groups.length ? catalog.groups.map(g => g.name) : Object.keys(byCat);
    Object.keys(byCat).forEach(c => { if (!groups.includes(c)) groups.push(c); });
    const isRL = (name) => { const g = catalog.groups.find(x => x.name === name); return g ? !!g.rl : false; };
    if (!collapsedInit) { groups.forEach(g => { if (!isRL(g)) collapsedCats.add(g); }); collapsedInit = true; }
    const f = filter.trim().toLowerCase();
    let any = false, dividerDone = false;
    groups.forEach(cat => {
      const all = byCat[cat] || [];
      const items = all.filter(ct => !f || ct.display_name.toLowerCase().includes(f) || cat.toLowerCase().includes(f)
        || (ct.description || "").toLowerCase().includes(f));
      if (!items.length) return;
      any = true;
      if (!isRL(cat) && !dividerDone) {
        const d = document.createElement("div"); d.className = "pal-divider"; d.textContent = "General AI building blocks";
        list.appendChild(d); dividerDone = true;
      }
      const wrap = document.createElement("div");
      wrap.className = "cat" + (isRL(cat) ? " rl" : " general") + (!f && collapsedCats.has(cat) ? " collapsed" : "");
      const head = document.createElement("div");
      head.className = "cat-head";
      const g = catalog.groups.find(x => x.name === cat);
      head.innerHTML = `<span class="chev">▾</span><span class="cat-swatch" style="background:${CATEGORY_COLORS[cat] || "#94a3b8"}"></span><span>${cat}</span><span class="cat-count">${items.length}</span>`;
      if (g && g.blurb) head.title = g.blurb;
      head.onclick = () => { wrap.classList.toggle("collapsed"); if (wrap.classList.contains("collapsed")) collapsedCats.add(cat); else collapsedCats.delete(cat); };
      wrap.appendChild(head);
      const box = document.createElement("div");
      box.className = "cat-items";
      if (!cat.startsWith("Patterns") && !cat.startsWith("Recipes")) items.sort((a, b) => a.display_name.localeCompare(b.display_name));
      items.forEach(ct => box.appendChild(paletteItem(ct, cat)));
      wrap.appendChild(box);
      list.appendChild(wrap);
    });
    if (!any) { const p = document.createElement("div"); p.className = "no-match"; p.textContent = "No components match your search."; list.appendChild(p); }
  }
  function paletteItem(ct, cat) {
    const el = document.createElement("div");
    el.className = "pal-item";
    el.draggable = !readonly;
    const color = CATEGORY_COLORS[cat] || "#94a3b8";
    const initials = ct.display_name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase();
    // Real SVG icon for real components; lettermark for composites (no icon file).
    const iconHtml = ct.__composite
      ? `<span class="pal-icon" style="background:${color}">${initials}</span>`
      : `<img class="pal-icon" style="background:transparent" src="${ICONS}/${ct.id}.svg" alt="" `
        + `onerror="this.outerHTML='<span class=&quot;pal-icon&quot; style=&quot;background:${color}&quot;>${initials}</span>'">`;
    const learnBtn = ct.__composite ? "" : `<button class="pal-learn" title="Learn what this does">Learn</button>`;
    const sizeBadge = ct.__composite && ct.size ? `<span class="pal-size">${ct.size}</span>` : "";
    el.innerHTML = `${iconHtml}<span class="pal-name">${ct.display_name}</span>${sizeBadge}${learnBtn}`;
    el.title = ct.__composite ? (ct.recipe ? `Drops the whole solution (${ct.size} components): the patterns it combines, with real settings. The Scenarios gallery shows which designs it implements and its public solution.` : ct.scenario ? `Drops a complete wired pipeline (${ct.size} components). Use the Scenarios gallery to build it step by step or watch a demo.` : "Composite (drops as multiple)") : (ct.description || "");
    if (ct.__composite && ct.scenario) el.classList.add("pattern");
    const lb = el.querySelector(".pal-learn");
    if (lb) {
      lb.draggable = false;
      lb.addEventListener("mousedown", (e) => e.stopPropagation());
      lb.addEventListener("dragstart", (e) => { e.preventDefault(); e.stopPropagation(); });
      lb.addEventListener("click", (e) => {
        e.stopPropagation(); e.preventDefault();
        toast(`Opening the lesson on ${ct.display_name}.`, "ok");
        post({ type: "request_teach", type_id: ct.id });
      });
    }
    el.dataset.type = ct.id;
    el.dataset.composite = ct.__composite ? "1" : "";
    el.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/plain", JSON.stringify({ type: ct.id, composite: !!ct.__composite }));
    });
    return el;
  }
  $("palette-search").addEventListener("input", (e) => buildPalette(e.target.value));

  // ---- geometry ----
  function comp(id) { return catalog.components[id]; }
  // ---- hover note on a line: what travels over it, in plain words
  const CARRIES = { prompts: "prompts or tasks", demos: "demonstration examples", pref_pairs: "preference pairs (a better and a worse answer)",
    labels: "labels", model: "a model's weights", ref_model: "a frozen reference model", critic: "a critic model", reward_fn: "scores",
    rollouts: "generated answers", env: "an environment the agent acts in", agent: "the agent loop", sandbox: "isolated sandboxes",
    trajectories: "saved trajectories (every turn of each try)", metric: "measurements", compute: "GPUs", framework: "the training framework",
    addon: "an add-on", control: "settings or rules", constraint: "a limit to respect", regularizer: "an extra term in the loss" };
  const FLOW_SAYS = { data: "Data line: the data itself moves along it.", feedback: "Feedback line: a score or signal goes back to the part that learns from it.",
    control: "Control line: it plugs in settings, compute or a framework; no training data moves along it." };
  function edgeSays(e) {
    const s = nodeById(e.source.node), t = nodeById(e.target.node); if (!s || !t) return null;
    const port = (n, name) => ((comp(n.type_id) || {}).ports || []).find(p => p.name === name) || {};
    const op = port(s, e.source.port), ip = port(t, e.target.port);
    const what = (p) => p.label || CARRIES[p.port_type] || String(p.port_type || "").replace(/_/g, " ");
    const plugs = new Set(["framework", "compute", "control", "addon", "regularizer", "constraint"]);
    let flow = FLOW_SAYS[e.flow_type] || "";
    if (e.target.port === "in_addons") flow = plugs.has(op.port_type) ? FLOW_SAYS.control : "Plugged into the trainer's add-ons input; the trainer uses what it carries.";
    else if (e.flow_type === "control" && !plugs.has(op.port_type)) flow = "";
    // An input that several lines share: say which input this line joins and which lines it joins,
    // since the input's own label describes all of them, not this line.
    const others = design.edges.filter(o => o.id !== e.id && o.target.node === t.id && o.target.port === e.target.port).map(o => nodeName(o.source.node));
    const inName = String(e.target.port || "").replace(/^in_/, "").replace(/_/g, " ");
    const arrives = e.target.port === "in_addons" ? "" : others.length
      ? `${nodeName(t.id)}'s "${inName}" input, together with the lines from ${others.length > 1 ? others.slice(0, -1).join(", ") + " and " + others[others.length - 1] : others[0]}`
      : what(ip);
    return { title: `${nodeName(s.id)} → ${nodeName(t.id)}`, sends: what(op), arrives, shared: others.length > 0, flow };
  }
  let lineTip = null, lineTipTimer = null;
  function showLineTip(e, ev) {
    const say = edgeSays(e); if (!say) return;
    if (!lineTip) { lineTip = document.createElement("div"); lineTip.className = "line-tip"; document.body.appendChild(lineTip); }
    lineTip.innerHTML = `<b>${escapeHtml(say.title)}</b><div>Carries: ${escapeHtml(say.sends)}</div>`
      + (say.arrives && say.arrives !== say.sends ? `<div>${say.shared ? "Goes into" : "Arrives as"}: ${escapeHtml(say.arrives)}</div>` : "")
      + (say.flow ? `<div class="lt-dim">${escapeHtml(say.flow)}</div>` : "");
    lineTip.style.left = Math.min(window.innerWidth - 300, ev.clientX + 14) + "px"; lineTip.style.top = (ev.clientY + 14) + "px"; lineTip.hidden = false;
    if (lineTipEdge && lineTipEdge !== e.id) flowLine(lineTipEdge, false);
    lineTipEdge = e.id; flowLine(e.id, true);
  }
  // The hovered line flows while its note is shown (and its numbered stubs, for a tagged line).
  let lineTipEdge = null;
  function flowLine(id, on) { svg.querySelectorAll(`path.edge[data-edge="${id}"]`).forEach(p => p.classList.toggle("hover-flow", on)); }
  function hideLineTip() { clearTimeout(lineTipTimer); if (lineTip) lineTip.hidden = true; if (lineTipEdge) { flowLine(lineTipEdge, false); lineTipEdge = null; } }
  function wireLineTip(el, e) {
    el.addEventListener("mouseenter", (ev) => { clearTimeout(lineTipTimer); lineTipTimer = setTimeout(() => showLineTip(e, ev), 250); });
    el.addEventListener("mousemove", (ev) => { if (lineTip && !lineTip.hidden) { lineTip.style.left = Math.min(window.innerWidth - 300, ev.clientX + 14) + "px"; lineTip.style.top = (ev.clientY + 14) + "px"; } });
    el.addEventListener("mouseleave", hideLineTip);
  }
  function nodeById(id) { return design.nodes.find(n => n.id === id); }
  function portList(ct, dir) { return (ct.ports || []).filter(p => p.direction === dir); }
  // Local offset (relative to a node's top-left) of a port anchor on a given side.
  // Inputs live on left/top; outputs on right/bottom. Anchors are spread along
  // the edge by index so multiple ports don't overlap.
  // A part grows taller when many lines meet its left or right side, so each line gets its own
  // spot (END_GAP apart) instead of bunching into the standard 54 px. Worked out in each render.
  const cardHeights = new Map(), END_GAP = 16;
  function cardH(n) { return (n && cardHeights.get(n.id)) || NODE_H; }
  function portOffset(count, idx, side, h) {
    h = h || NODE_H;
    const alongV = (h * (idx + 1)) / (count + 1);
    const alongH = (NODE_W * (idx + 1)) / (count + 1);
    if (side === "left") return { x: 0, y: alongV };
    if (side === "right") return { x: NODE_W, y: alongV };
    if (side === "top") return { x: alongH, y: 0 };
    return { x: alongH, y: h }; // bottom
  }
  // `along` (0 to 1) is where on that side the user dropped the line's end; without it the port's own spot is used.
  function portPos(node, portName, side, along) {
    const ct = comp(node.type_id); if (!ct) return { x: node.x, y: node.y };
    const p = (ct.ports || []).find(pp => pp.name === portName); if (!p) return { x: node.x, y: node.y };
    const list = portList(ct, p.direction);
    const idx = list.findIndex(pp => pp.name === portName);
    const s = side || (p.direction === "in" ? "left" : "right");
    const h = cardH(node), off = portOffset(list.length, idx, s, h);
    if (typeof along === "number") { if (s === "left" || s === "right") off.y = h * along; else off.x = NODE_W * along; }
    return { x: node.x + off.x, y: node.y + off.y, dir: p.direction, side: s };
  }
  function screenToWorld(sx, sy) {
    const r = svg.getBoundingClientRect();
    return { x: (sx - r.left - design.viewport.x) / design.viewport.zoom, y: (sy - r.top - design.viewport.y) / design.viewport.zoom };
  }

  // ---- rendering ----
  function applyViewport() {
    const v = design.viewport;
    vp.setAttribute("transform", `translate(${v.x},${v.y}) scale(${v.zoom})`);
    $("zoom-label").textContent = Math.round(v.zoom * 100) + "%";
  }
  function render() {
    const before = JSON.stringify([...cardHeights]);
    handlesLayer.innerHTML = ""; chipsLayer.innerHTML = ""; renderGroups(); renderEdges(); renderNodes(); renderCallouts(); renderLegend(); renderHighlightArrows();
    const tagBtn = document.querySelector('#toolbar [data-act="tag-all"]');
    if (tagBtn) { const de = design.edges.filter(e => !e.hidden); tagBtn.textContent = de.length && de.every(e => e.tagged) ? "Untag all lines" : "Tag all lines"; }
    // A part changed height in this pass: draw once more so the box around it and the lines fit it.
    if (JSON.stringify([...cardHeights]) !== before && !render.again) { render.again = true; try { render(); } finally { render.again = false; } }
  }

  // ---- "×N Layers" grouping boxes (Raschka-style) ----
  // A group draws a pale rounded box around its member nodes; the box auto-fits
  // the members' bounding box each render, so it follows when nodes move.
  const GROUP_PAD = 40;      // breathing room between the box and its contents
  const GROUP_PAD_TOP = 54;  // extra top room so the "×N Layers" title sits above content
  // Bounding rect of a group's box (members' extent + padding), or null if empty.
  // Also wraps the break points of edges internal to the group, so re-routing a
  // line outside the box makes the box grow to contain it.
  // A box fits around its parts, around any box nested inside it, plus the extra size
  // the user dragged it to (gr.grow: pixels added on each side, never below the fit).
  function groupBounds(gr, depth = 0) {
    const ids = new Set(gr.node_ids || []);
    const members = [...ids].map(nodeById).filter(Boolean);
    if (!members.length) return null;
    const xs = [], ys = [];
    if (depth < 6) (design.groups || []).forEach(g2 => {
      // A box drawn after this one with the same or fewer parts, all of them inside this one, is nested in it.
      const all = design.groups || [], later = all.indexOf(g2) > all.indexOf(gr);
      if (g2 === gr || !(g2.node_ids || []).length || g2.node_ids.length > ids.size || (g2.node_ids.length === ids.size && !later) || !g2.node_ids.every(id => ids.has(id))) return;
      const b2 = groupBounds(g2, depth + 1); if (!b2) return;
      xs.push(b2.minX - 4, b2.maxX + 4); ys.push(b2.minY - 16, b2.maxY + 4);
    });
    members.forEach(n => { xs.push(n.x, n.x + NODE_W); ys.push(n.y, n.y + cardH(n) + boxHeight(n)); });
    design.edges.forEach(e => {
      if (ids.has(e.source.node) && ids.has(e.target.node)) {
        edgeWaypoints(e).forEach(w => { xs.push(w.x); ys.push(w.y); });
      }
    });
    const pad = gr.pad != null ? gr.pad : GROUP_PAD, top = gr.pad != null ? gr.pad + 14 : GROUP_PAD_TOP;
    const g = gr.grow || {};
    return {
      minX: Math.min(...xs) - pad - (g.left || 0),
      minY: Math.min(...ys) - top - (g.top || 0),
      maxX: Math.max(...xs) + pad + (g.right || 0),
      maxY: Math.max(...ys) + pad + (g.bottom || 0),
    };
  }
  // The topmost group box containing a world point, if any.
  function groupAt(x, y) {
    const groups = design.groups || [];
    for (let i = groups.length - 1; i >= 0; i--) {
      const b = groupBounds(groups[i]);
      if (b && x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) return groups[i];
    }
    return null;
  }
  // If (x,y) falls inside a group box, add nodeId to that group. Returns true if added.
  function addNodeToGroupAt(nodeId, x, y) {
    const gr = groupAt(x, y);
    if (gr && !(gr.node_ids || []).includes(nodeId)) {
      (gr.node_ids ||= []).push(nodeId);
      render();
      toast(`Added to "${gr.label || "×N Layers"}".`, "ok");
      return true;
    }
    return false;
  }
  // True when a #rgb / #rrggbb colour is dark (relative luminance below 0.45).
  function isDark(hex) {
    const m = String(hex || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    let h = m ? m.slice(1, 4).map(v => Number(v).toString(16).padStart(2, "0")).join("") : String(hex || "").replace("#", "");
    if (h.length === 3) h = h.split("").map(c => c + c).join("");
    if (!/^[0-9a-f]{6}/i.test(h)) return false;
    const [r, g, b] = [0, 2, 4].map(i => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
  }
  // Where a box's title chip goes. gr.label_at = {edge: top|bottom|left|right, t: 0..1 along that edge}.
  const LABEL_PRESETS = { "top left": ["top", 0], "top middle": ["top", 0.5], "top right": ["top", 1], "bottom left": ["bottom", 0], "bottom middle": ["bottom", 0.5], "bottom right": ["bottom", 1] };
  function labelAt(gr) {
    if (gr.label_at) return gr.label_at;
    const p = LABEL_PRESETS[gr.label_pos || "top left"] || LABEL_PRESETS["top left"]; return { edge: p[0], t: p[1] };
  }
  function chipXY(gr, b, chipW) {
    const { edge, t } = labelAt(gr), W = b.maxX - b.minX, H = b.maxY - b.minY;
    if (edge === "left" || edge === "right") return [(edge === "left" ? b.minX : b.maxX) - chipW / 2, b.minY + 10 + t * Math.max(0, H - 42)];
    return [b.minX + 10 + t * Math.max(0, W - 20 - chipW), (edge === "bottom" ? b.maxY : b.minY) - 11];
  }
  // Drag a title chip: it slides to the nearest edge under the pointer. A click without a drag selects the box.
  function startLabelDrag(groupId, ev0) {
    const gr = (design.groups || []).find(g => g.id === groupId); if (!gr) return;
    selectGroup(groupId); if (readonly) return;
    ev0.stopPropagation(); ev0.preventDefault();
    const s0 = { x: ev0.clientX, y: ev0.clientY }; let moved = false;
    const mv = (ev) => {
      if (!moved && Math.abs(ev.clientX - s0.x) + Math.abs(ev.clientY - s0.y) < 4) return;
      moved = true;
      const b = groupBounds(gr); if (!b) return;
      const w = screenToWorld(ev.clientX, ev.clientY);
      const d = { top: Math.abs(w.y - b.minY), bottom: Math.abs(w.y - b.maxY), left: Math.abs(w.x - b.minX), right: Math.abs(w.x - b.maxX) };
      const edge = Object.keys(d).reduce((a, k) => (d[k] < d[a] ? k : a), "top");
      const chipW = Math.min(420, 14 + (gr.label || "×N Layers").length * 6.6);
      const t = (edge === "top" || edge === "bottom")
        ? (w.x - chipW / 2 - b.minX - 10) / Math.max(1, b.maxX - b.minX - 20 - chipW)
        : (w.y - 11 - b.minY - 10) / Math.max(1, b.maxY - b.minY - 42);
      gr.label_at = { edge, t: Math.round(Math.min(1, Math.max(0, t)) * 100) / 100 }; delete gr.label_pos;
      render();
    };
    const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); if (moved) { renderProps(); emitChange(); } };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
  }
  function renderGroups() {
    groupsLayer.innerHTML = "";
    (design.groups || []).forEach(gr => {
      const b = groupBounds(gr); if (!b) return;
      const { minX, minY, maxX, maxY } = b;
      const g = document.createElementNS(svg.namespaceURI, "g");
      const box = rect(minX, minY, maxX - minX, maxY - minY, "group-box" + (selectedGroup === gr.id ? " selected" : ""));
      box.setAttribute("rx", 14);
      if (gr.color) { box.style.stroke = gr.color; box.style.fill = gr.color + "0d"; }
      g.appendChild(box);
      // Title chip (top-left) — the clickable handle for selecting the group.
      const label = gr.label || "×N Layers";
      const chipW = Math.min(420, 14 + label.length * 6.6);
      // The title sits where the user dragged it: on any of the four edges, anywhere along it.
      const [cx0, cy0] = chipXY(gr, b, chipW);
      // The dashed border itself is the handle that moves the whole box.
      const frame = rect(minX, minY, maxX - minX, maxY - minY, "group-frame-hit");
      frame.setAttribute("rx", 14); frame.dataset.group = gr.id; frame.dataset.role = "group-move";
      const ft = document.createElementNS(svg.namespaceURI, "title"); ft.textContent = "Drag the border to move the box with everything inside it"; frame.appendChild(ft);
      g.appendChild(frame);
      const chip = rect(cx0, cy0, chipW, 22, "group-chip");
      if (gr.color) chip.style.fill = gr.color;
      chip.setAttribute("rx", 7); chip.dataset.group = gr.id;
      const ct = document.createElementNS(svg.namespaceURI, "title"); ct.textContent = "Click to select this box. Drag the title to another spot on the border; drag the border to move the whole box."; chip.appendChild(ct);
      const t = text(cx0 + chipW / 2, cy0 + 15, label, "group-chip-txt", "middle");
      t.dataset.group = gr.id;
      // A coloured chip gets white or near-black text, whichever reads better on that colour.
      if (gr.color) t.style.fill = isDark(gr.color) ? "#ffffff" : "#0f172a";
      // Titles sit above the lines and parts, so a line running past never hides or blocks one.
      const cg = document.createElementNS(svg.namespaceURI, "g"); cg.appendChild(chip); cg.appendChild(t);
      chipsLayer.appendChild(cg);
      groupsLayer.appendChild(g);
      // A selected box gets square handles on its corners and edges: drag one to resize the box.
      if (selectedGroup === gr.id && !readonly) {
        const hx = { left: minX, centre: (minX + maxX) / 2, right: maxX }, hy = { top: minY, centre: (minY + maxY) / 2, bottom: maxY };
        [["left", "top"], ["right", "top"], ["left", "bottom"], ["right", "bottom"], ["centre", "top"], ["centre", "bottom"], ["left", "centre"], ["right", "centre"]].forEach(([sx, sy]) => {
          const h = rect(hx[sx] - 5, hy[sy] - 5, 10, 10, "group-resize");
          h.dataset.role = "group-resize"; h.dataset.group = gr.id; h.dataset.hx = sx; h.dataset.hy = sy;
          h.style.cursor = sx === "centre" ? "ns-resize" : sy === "centre" ? "ew-resize" : ((sx === "left") === (sy === "top") ? "nwse-resize" : "nesw-resize");
          const tt = document.createElementNS(svg.namespaceURI, "title"); tt.textContent = "Drag to resize the box"; h.appendChild(tt);
          handlesLayer.appendChild(h);
        });
      }
    });
  }
  // Drag a box's handle: grow or shrink that side. A box never gets smaller than its parts.
  function startGroupResize(groupId, hxs, hys, ev0) {
    const gr = (design.groups || []).find(g => g.id === groupId); if (!gr || readonly) return;
    ev0.stopPropagation(); ev0.preventDefault();
    const w0 = screenToWorld(ev0.clientX, ev0.clientY), g0 = { left: 0, top: 0, right: 0, bottom: 0, ...(gr.grow || {}) };
    const mv = (ev) => {
      const w = screenToWorld(ev.clientX, ev.clientY), dx = w.x - w0.x, dy = w.y - w0.y, g = { ...g0 };
      if (hxs === "left") g.left = Math.max(0, Math.round(g0.left - dx)); if (hxs === "right") g.right = Math.max(0, Math.round(g0.right + dx));
      if (hys === "top") g.top = Math.max(0, Math.round(g0.top - dy)); if (hys === "bottom") g.bottom = Math.max(0, Math.round(g0.bottom + dy));
      gr.grow = g; render();
    };
    const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); emitChange(); };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
  }

  // ---- side detail callouts (dashed leader line → detail box) ----
  function renderCallouts() {
    calloutsLayer.innerHTML = "";
    (design.callouts || []).forEach(c => {
      const node = nodeById(c.node_id); if (!node) return;
      const anchor = { x: node.x + NODE_W, y: node.y + cardH(node) / 2 };
      const boxX = node.x + NODE_W + (c.dx != null ? c.dx : 60);
      const boxY = node.y + (c.dy != null ? c.dy : -10);
      const lines = wrapText(c.text || "Detail…", 26);
      const boxW = 196, lineH = 15, boxH = lines.length * lineH + 14;
      const sel = selectedCallout === c.id;
      const g = document.createElementNS(svg.namespaceURI, "g");
      g.dataset.callout = c.id;
      // dashed leader line from the node to the box
      const lead = document.createElementNS(svg.namespaceURI, "path");
      lead.setAttribute("d", `M${anchor.x},${anchor.y} L${boxX},${boxY + boxH / 2}`);
      lead.setAttribute("class", "callout-lead");
      g.appendChild(lead);
      const box = rect(boxX, boxY, boxW, boxH, "callout-box" + (sel ? " selected" : ""));
      box.setAttribute("rx", 8); box.dataset.callout = c.id;
      g.appendChild(box);
      lines.forEach((ln, i) => {
        const tx = text(boxX + 10, boxY + 16 + i * lineH, ln, "callout-txt");
        tx.dataset.callout = c.id;
        g.appendChild(tx);
      });
      calloutsLayer.appendChild(g);
    });
  }
  function wrapText(s, n) {
    const words = String(s).split(/\s+/); const lines = []; let cur = "";
    words.forEach(w => {
      if ((cur + " " + w).trim().length > n) { if (cur) lines.push(cur); cur = w; }
      else cur = (cur + " " + w).trim();
    });
    if (cur) lines.push(cur);
    return lines.length ? lines.slice(0, 8) : ["Detail…"];
  }

  // "Group ×N": if you already multi-selected, group now. Otherwise enter a
  // guided lasso — the next drag on empty canvas boxes the components to group
  // (no Shift, no palette drag — this is the foolproof path).
  function makeGroup() {
    if (readonly) return;
    if (selectedNodes.size >= 2) { createGroupFromSelection(); return; }
    groupLassoTargetId = null;
    groupLassoMode = true;
    if (svg) svg.classList.add("lasso");
    toast("Group mode ON — now drag a box around the components you want to group.", "ok");
  }
  // Re-enter lasso to ADD more components to an existing group box.
  function addToGroup(groupId) {
    if (readonly) return;
    groupLassoTargetId = groupId;
    groupLassoMode = true;
    if (svg) svg.classList.add("lasso");
    toast("Now drag a box around the components to ADD to this group.", "ok");
  }
  function createGroupFromSelection() {
    if (selectedNodes.size < 1) { toast("No components selected.", "warn"); return; }
    const gr = { id: "g" + (seq++), label: "×N Layers", node_ids: [...selectedNodes] };
    (design.groups ||= []).push(gr);
    selectGroup(gr.id); render(); emitChange();
    toast(`Grouped ${gr.node_ids.length} components into a ×N Layers box. Rename it in Properties.`, "ok");
  }
  function finishGroupLasso() {
    groupLassoMode = false;
    if (svg) svg.classList.remove("lasso");
    const target = groupLassoTargetId; groupLassoTargetId = null;
    if (selectedNodes.size < 1) { toast("No components were inside the box — nothing changed.", "warn"); return; }
    if (target) {
      const gr = (design.groups || []).find(g => g.id === target);
      if (gr) {
        const set = new Set(gr.node_ids || []);
        selectedNodes.forEach(id => set.add(id));
        gr.node_ids = [...set];
        selectGroup(gr.id); render(); emitChange();
        toast(`Added to the box — now ${gr.node_ids.length} components.`, "ok");
        return;
      }
    }
    createGroupFromSelection();
  }
  function cancelGroupLasso() {
    if (!groupLassoMode) return;
    groupLassoMode = false; groupLassoTargetId = null;
    if (svg) svg.classList.remove("lasso");
    toast("Group mode cancelled.", "warn");
  }

  function addCallout(nodeId) {
    if (readonly) return;
    const c = { id: "c" + (seq++), node_id: nodeId, text: "Detail: describe this sublayer…", dx: 60, dy: -10 };
    (design.callouts ||= []).push(c);
    selectCallout(c.id); render(); emitChange();
  }

  function startCalloutDrag(id, e) {
    const c = (design.callouts || []).find(x => x.id === id); if (!c) return;
    selectCallout(id);
    if (readonly) { e.stopPropagation(); return; }
    const node = nodeById(c.node_id);
    const start = screenToWorld(e.clientX, e.clientY);
    const bx0 = (c.dx != null ? c.dx : 60), by0 = (c.dy != null ? c.dy : -10);
    let moved = false;
    function mv(ev) {
      moved = true;
      const w = screenToWorld(ev.clientX, ev.clientY);
      c.dx = Math.round(bx0 + (w.x - start.x));
      c.dy = Math.round(by0 + (w.y - start.y));
      render();
    }
    function up() { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); if (moved) emitChange(); }
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    e.stopPropagation();
  }

  function renderNodes() {
    nodesLayer.innerHTML = "";
    design.nodes.forEach(node => {
      const ct = comp(node.type_id); if (!ct) return;
      const g = document.createElementNS(svg.namespaceURI, "g");
      const missing = missingRequired(node);
      g.setAttribute("class", "node" + (selectedNodes.has(node.id) ? " selected" : "") + (node.__issue ? " issue-" + node.__issue : "")
        + (node.__link === "yes" ? " can-link" : "") + (node.__link === "no" ? " no-link" : "") + (missing.length ? " needs-input" : "")
        + (highlight ? (highlight.nodes.has(node.id) ? " hl" : " dimmed") : ""));
      g.setAttribute("transform", `translate(${node.x},${node.y})`);
      const mult = (node.multiplicity && node.multiplicity > 1) ? node.multiplicity : 1;
      const H = cardH(node);
      if (mult > 1) {
        for (let k = 2; k >= 1; k--) {
          const s = rect(k * 4, k * 4, NODE_W, H, "stack");
          g.appendChild(s);
        }
      }
      const bodyRect = rect(0, 0, NODE_W, H, "body");
      if (node.color) { bodyRect.style.stroke = node.color; bodyRect.style.strokeWidth = "2"; }
      g.appendChild(bodyRect);
      // icon: colored rounded rect fallback + the real SVG icon on top (Req 18.2/18.4)
      const color = CATEGORY_COLORS[ct.category] || "#94a3b8";
      if (ct.id === "residual_connection") {
        // Residuals are 2-input ADDERS — draw them as a circled ⊕ (Raschka
        // gallery style) so they read as "add the skip back in", not a passthrough.
        const cx0 = 19, cy0 = H / 2;
        const ring = document.createElementNS(svg.namespaceURI, "circle");
        ring.setAttribute("cx", cx0); ring.setAttribute("cy", cy0); ring.setAttribute("r", 11);
        ring.setAttribute("class", "adder-glyph"); ring.setAttribute("fill", color);
        g.appendChild(ring);
        g.appendChild(text(cx0, cy0 + 6, "+", "adder-plus", "middle"));
      } else if (diagramLook && !LAYOUT) {
        // Paper style: plain white box with a small colored dot (no icon chip).
        const dot = document.createElementNS(svg.namespaceURI, "circle");
        dot.setAttribute("cx", 16); dot.setAttribute("cy", H / 2); dot.setAttribute("r", 5);
        dot.setAttribute("class", "ndot"); dot.setAttribute("fill", color);
        g.appendChild(dot);
      } else {
        const ic = rect(8, H / 2 - 11, 22, 22, "nicon"); ic.setAttribute("rx", 5); ic.setAttribute("fill", LAYOUT ? "#ffffff" : (node.color || color));
        g.appendChild(ic);
        const img = document.createElementNS(svg.namespaceURI, "image");
        img.setAttribute("x", 8); img.setAttribute("y", H / 2 - 11);
        img.setAttribute("width", 22); img.setAttribute("height", 22);
        img.setAttribute("href", `${ICONS}/${ct.id}.svg`);
        img.setAttributeNS("http://www.w3.org/1999/xlink", "href", `${ICONS}/${ct.id}.svg`);
        g.appendChild(img);
      }
      // label (honor per-node font size from the properties panel)
      const lbl = node.label || ct.display_name;
      const lblX = (diagramLook && !LAYOUT && ct.id !== "residual_connection") ? 28 : 38;
      const lblEl = text(lblX, node.kind_label ? H / 2 - 2 : H / 2 + 4, fit(lbl, 18), "label");
      if (node.text_style && node.text_style.size) lblEl.style.fontSize = node.text_style.size + "px";
      g.appendChild(lblEl);
      // A small caption naming what the part is, e.g. "Secret" or "ConfigMap" in the Infrastructure view.
      if (node.kind_label) g.appendChild(text(lblX, H / 2 + 12, node.kind_label, "kind-label"));
      { const tt = document.createElementNS(svg.namespaceURI, "title");
        tt.textContent = [lbl + (node.kind_label ? ` (${node.kind_label})` : ""), ...(node.info || []).slice(0, 1)].join(": "); g.appendChild(tt); }
      // Hover a pod for a moment to see what it uses (its ServiceAccount, ConfigMaps, Secrets), or hover one of
      // those objects to see every pod that uses it. Nothing is saved; moving away hides the lines.
      if (LAYOUT && !highlight && design.edges.some(e => e.source.node === node.id || e.target.node === node.id)) {
        g.addEventListener("mouseenter", () => { clearTimeout(assocTimer); assocTimer = setTimeout(() => showAssoc(node), 700); });
        g.addEventListener("mouseleave", () => { clearTimeout(assocTimer); hideAssoc(); });
      }
      if (mult > 1) {
        const b = document.createElementNS(svg.namespaceURI, "circle");
        b.setAttribute("cx", NODE_W - 2); b.setAttribute("cy", 2); b.setAttribute("r", 12); b.setAttribute("class", "mult-badge");
        g.appendChild(b);
        g.appendChild(text(NODE_W - 2, 6, "×" + mult, "mult-badge-txt", "middle"));
      }
      // container expand/collapse toggle + interior preview (Req 15)
      const isContainer = ct.is_container && node.container;
      if (isContainer) {
        const expanded = !!node.container.expanded;
        const tg = document.createElementNS(svg.namespaceURI, "g");
        tg.setAttribute("class", "expand-toggle");
        tg.dataset.role = "expand"; tg.dataset.node = node.id;
        const tb = rect(NODE_W - 48, H / 2 - 10, 20, 20, "toggle-box"); tb.setAttribute("rx", 5);
        tg.appendChild(tb);
        tg.appendChild(text(NODE_W - 38, H / 2 + 4, expanded ? "▾" : "▸", "toggle-tri", "middle"));
        const tt = document.createElementNS(svg.namespaceURI, "title");
        tt.textContent = expanded ? "Collapse" : "Show what's inside"; tg.appendChild(tt);
        g.appendChild(tg);
        if (node.container.rl) {
          const n = boxRows(node).filter(r => r.active).length;
          const bt = text(NODE_W - 26, H - 7, `${n} inside`, "box-count", "middle");
          bt.dataset.role = "expand"; bt.dataset.node = node.id; g.appendChild(bt);
        }
      }
      // ports
      // Ports on all four sides: inputs on left + top, outputs on right + bottom.
      ["in", "out"].forEach(dir => {
        const list = portList(ct, dir);
        const sides = dir === "in" ? ["left", "top"] : ["right", "bottom"];
        list.forEach((p, i) => {
          sides.forEach(side => {
            const off = portOffset(list.length, i, side, H);
            const c = document.createElementNS(svg.namespaceURI, "circle");
            const span = (side === "left" || side === "right") ? H / (list.length + 1) : NODE_W / (list.length + 1);
            c.setAttribute("cx", off.x); c.setAttribute("cy", off.y); c.setAttribute("r", Math.max(2.5, Math.min(PORT_R, span / 2.6)));
            const isMissing = dir === "in" && missing.some(m => m.name === p.name);
            c.setAttribute("class", "port " + dir + " side-" + side + (isMissing ? " missing" : ""));
            c.dataset.node = node.id; c.dataset.port = p.name; c.dataset.ptype = p.port_type; c.dataset.dir = dir; c.dataset.side = side;
            const t = document.createElementNS(svg.namespaceURI, "title");
            t.textContent = `${(p.label || p.name.replace(/^(in|out)_/, ""))} (${p.port_type})${dir === "in" ? " — input" + (portRequired(node, p) ? ", required" : ", optional") : " — output"}`; c.appendChild(t);
            g.appendChild(c);
          });
        });
      });
      // interior list when expanded
      if (isContainer && node.container.rl && node.container.expanded) drawBox(g, node);
      else if (isContainer && node.container.expanded) {
        const children = interiorChildren(node);
        const rowH = 24, top = H + 8;
        const panelH = children.length * rowH + 16;
        const panel = rect(6, top, NODE_W - 12, panelH, "interior"); panel.setAttribute("rx", 8);
        g.appendChild(panel);
        g.appendChild(text(16, top + 16, "Inside:", "interior-title"));
        children.forEach((ch, i) => {
          const y = top + 28 + i * rowH;
          const cimg = document.createElementNS(svg.namespaceURI, "image");
          cimg.setAttribute("x", 16); cimg.setAttribute("y", y - 12); cimg.setAttribute("width", 16); cimg.setAttribute("height", 16);
          cimg.setAttribute("href", `${ICONS}/${ch.type_id}.svg`);
          cimg.setAttributeNS("http://www.w3.org/1999/xlink", "href", `${ICONS}/${ch.type_id}.svg`);
          g.appendChild(cimg);
          g.appendChild(text(40, y, fit(ch.name, 22), "interior-item"));
        });
      }
      const rr = runResults[node.id];
      if (rr) drawResultPill(g, rr, H);
      if (missing.length) {
        const b = document.createElementNS(svg.namespaceURI, "circle");
        b.setAttribute("cx", 2); b.setAttribute("cy", 2); b.setAttribute("r", 9); b.setAttribute("class", "need-badge");
        g.appendChild(b);
        const bt = text(2, 6, String(missing.length), "need-badge-txt", "middle");
        const tt = document.createElementNS(svg.namespaceURI, "title");
        tt.textContent = "Needs: " + missing.map(p => p.label || p.name.replace(/^in_/, "") + " (" + p.port_type + ")").join(", ");
        bt.appendChild(tt); g.appendChild(bt);
      }
      g.dataset.nid = node.id;
      nodesLayer.appendChild(g);
    });
  }
  // ---- trainer boxes: the models one training job holds ----
  const ROLE_TXT = { trainable: "trainable", frozen: "🔒 frozen", synced: "⟳ synced", noweights: "code, no model", state: "data", service: "service" };
  const ROLE_WHY = { trainable: "Its weights are learned during training.", frozen: "Used as it is; its weights are not changed here.",
    noweights: "A fixed operation. It has no weights to learn.", state: "Stores data or a cache, not weights.", service: "Calls a model, a tool or a managed service." };
  function condTrue(node, c) {
    if (!c) return true;
    const v = Number((node.params || {})[c.param]);
    return c.op === ">" ? v > c.value : c.op === ">=" ? v >= c.value : c.op === "==" ? v === c.value : true;
  }
  function boxRows(node) {
    const spec = catalog.containers[node.type_id]; if (!spec || !spec.rl || !node.container) return [];
    return spec.children.map(ch => {
      const port = Object.keys(spec.port_slots || {}).find(p => spec.port_slots[p] === ch.ref);
      const ext = port && design.edges.find(e => e.target.node === node.id && e.target.port === port);
      const tid = node.container.slots[ch.ref] || ch.type_id;
      const active = condTrue(node, ch.active_when) && !ext;
      let why = tid === ch.type_id && ch.why ? ch.why : `${(comp(tid) || {}).description || ""} ${ROLE_WHY[ch.role] || ""}`.trim();
      if (!condTrue(node, ch.active_when)) why = `Not loaded: ${ch.active_when.param} is ${node.params[ch.active_when.param]}. Set ${ch.active_when.param} above ${ch.active_when.value} to use it.`;
      if (ext) why = `Replaced by ${nodeName(ext.source.node)}, wired into the ${port.replace(/^in_/, "")} input from outside.`;
      return { ...ch, tid, active, ext, why, name: (comp(tid) || {}).display_name || tid, params: node.container.params[ch.ref] || {} };
    });
  }
  const BOX_ROW = 34;
  function boxTop(node) { return cardH(node) + (runResults[node.id] ? 38 : 8); }
  function boxHeight(node) { return node.container && node.container.rl && node.container.expanded ? boxTop(node) - cardH(node) + 22 + boxRows(node).length * BOX_ROW : 0; }
  function drawBox(g, node) {
    const NS = svg.namespaceURI, rows = boxRows(node), top = boxTop(node), spec = catalog.containers[node.type_id];
    const panel = rect(0, top, NODE_W, 18 + rows.length * BOX_ROW, "box-panel"); panel.setAttribute("rx", 8); g.appendChild(panel);
    g.appendChild(text(10, top + 13, spec.title || "Inside:", "box-title"));
    const idx = {}; rows.forEach((r, i) => { idx[r.ref] = i; });
    const yOf = {};
    rows.forEach((r, i) => {
      const y = top + 18 + i * BOX_ROW; yOf[r.ref] = y + BOX_ROW / 2;
      const row = document.createElementNS(NS, "g");
      row.setAttribute("class", "box-row" + (r.active ? "" : " off") + (focusSlot && focusSlot.node === node.id && focusSlot.ref === r.ref ? " on" : "")
        + (highlight && highlight.slots.has(node.id + "." + r.ref) ? " hl-row" : ""));
      row.dataset.slot = r.ref; row.dataset.node = node.id;
      const bg = rect(22, y + 2, NODE_W - 28, BOX_ROW - 4, "box-row-bg"); bg.setAttribute("rx", 6); row.appendChild(bg);
      const img = document.createElementNS(NS, "image");
      img.setAttribute("x", 27); img.setAttribute("y", y + 6); img.setAttribute("width", 14); img.setAttribute("height", 14);
      img.setAttribute("href", `${ICONS}/${r.tid}.svg`); row.appendChild(img);
      // Line 1: the part's name. Line 2: its role, then how it connects.
      row.appendChild(text(45, y + 15, fit(r.name, 22), "box-name"));
      const roleTxt = r.active ? (ROLE_TXT[r.role] || r.role) : (r.ext ? "replaced" : "not loaded");
      const line2 = document.createElementNS(NS, "text");
      line2.setAttribute("x", 45); line2.setAttribute("y", y + 27);
      const t1 = document.createElementNS(NS, "tspan"); t1.setAttribute("class", "box-role " + (r.active ? r.role : "off")); t1.textContent = roleTxt; line2.appendChild(t1);
      const rel = (spec.relations || []).find(x => x.to === r.ref && x.kind !== "skip");
      const relTxt = rel ? (idx[rel.from] === i - 1 ? "" : `from ${(rows[idx[rel.from]] || {}).name || rel.from}: `) + rel.label : (r.ref === "policy" ? "from the model input" : "");
      if (relTxt) { const t2 = document.createElementNS(NS, "tspan"); t2.setAttribute("class", "box-rel"); t2.textContent = " · " + fit(relTxt, Math.max(8, 30 - roleTxt.length)); line2.appendChild(t2); }
      row.appendChild(line2);
      const tt = document.createElementNS(NS, "title");
      tt.textContent = `${r.name}: ${r.why}${(r.allowed || []).length > 1 ? " Click to swap it, or drop a part from the palette here." : " Click to see its settings."}`;
      row.appendChild(tt);
      g.appendChild(row);
    });
    // relation lines on the left rail, from the policy row to each related row
    // Neighbouring rows get a short arrow; anything that jumps rows gets its own lane on the left rail.
    let lane = 0;
    (spec.relations || []).forEach(rel => {
      const y1 = yOf[rel.from], y2 = yOf[rel.to]; if (y1 == null || y2 == null) return;
      const p = document.createElementNS(NS, "path");
      if (idx[rel.to] === idx[rel.from] + 1 && rel.kind === "flow") p.setAttribute("d", `M16,${y1 + 6} V${y2 - 6}`);
      else { const x = Math.max(3, 13 - (lane++ % 4) * 3); p.setAttribute("d", `M22,${y1} H${x} V${y2} H22`); }
      p.setAttribute("class", "box-link " + rel.kind); p.setAttribute("marker-end", "url(#arrow)"); g.appendChild(p);
    });
  }
  let focusSlot = null;
  function replaceSlot(node, ref, typeId) {
    const spec = catalog.containers[node.type_id], ch = spec.children.find(c => c.ref === ref);
    if (!ch) return false;
    if (!ch.allowed.includes(typeId)) {
      toast(`${(comp(typeId) || {}).display_name || typeId} cannot go in this slot. It takes: ${ch.allowed.map(t => (comp(t) || {}).display_name || t).join(", ")}.`, "error");
      return false;
    }
    node.container.slots[ref] = typeId;
    node.container.params[ref] = slotDefaults(typeId, typeId === ch.type_id ? ch.params : {});
    toast(`${nodeName(node.id)} now uses ${(comp(typeId) || {}).display_name} in its ${ref} slot.`, "ok");
    render(); renderProps(); emitChange();
    return true;
  }
  // Small strip under a trainer: run status, latest primary metric, sparkline.
  function sparkPath(pts, w, h) {
    if (!pts || pts.length < 2) return "";
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const sx = (x) => (x1 === x0 ? 0 : (x - x0) / (x1 - x0) * w), sy = (y) => (y1 === y0 ? h / 2 : h - (y - y0) / (y1 - y0) * h);
    return pts.map((p, i) => (i ? "L" : "M") + sx(p[0]).toFixed(1) + "," + sy(p[1]).toFixed(1)).join(" ");
  }
  function fmtNum(v) { if (v == null || !Number.isFinite(v)) return "–"; const a = Math.abs(v); return a !== 0 && (a < 1e-3 || a >= 1e5) ? v.toExponential(2) : (a < 10 ? v.toFixed(3) : v.toFixed(1)); }
  function drawResultPill(g, rr, H) {
    const y = (H || NODE_H) + 12, h = 18;
    const cls = "result-pill " + (rr.alerts && rr.alerts.length ? "alert" : (rr.status || ""));
    const bg = rect(0, y, NODE_W, h, cls); bg.setAttribute("rx", 6); g.appendChild(bg);
    const dot = document.createElementNS(svg.namespaceURI, "circle");
    dot.setAttribute("cx", 9); dot.setAttribute("cy", y + h / 2); dot.setAttribute("r", 3.5); dot.setAttribute("class", "result-dot " + (rr.status || ""));
    g.appendChild(dot);
    const p = rr.primary || {};
    const arrow = p.trend > 0 ? "↑" : (p.trend < 0 ? "↓" : "");
    const label = p.key ? `${p.key.replace(/^rewards\//, "")} ${fmtNum(p.value)}${arrow}` : (rr.status || "");
    const t = text(17, y + 13, fit(label + (rr.step != null ? ` · step ${rr.step}` : ""), 24), "result-txt");
    const tt = document.createElementNS(svg.namespaceURI, "title");
    tt.textContent = `Run ${rr.status || ""}.${rr.alerts && rr.alerts.length ? " " + rr.alerts.join(" ") : ""} Click the part for all metrics.`;
    t.appendChild(tt); g.appendChild(t);
    const series = (rr.series || {})[p.key];
    const d = sparkPath(series, 44, h - 6);
    if (d) {
      const path = document.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", d); path.setAttribute("class", "result-spark");
      path.setAttribute("transform", `translate(${NODE_W - 50},${y + 3})`); g.appendChild(path);
    }
  }
  function renderResults(body, rr) {
    body.appendChild(sectionLabel("Training results"));
    const box = document.createElement("div"); box.className = "results";
    const when = rr.source ? `<div class="muted">${escapeHtml(rr.source)}</div>` : "";
    let h = `<div class="res-status ${escapeHtml(rr.status || "")}">${escapeHtml(rr.status || "")}${rr.step != null ? ` · step ${rr.step}` : ""}</div>${when}`;
    (rr.alerts || []).forEach(a => { h += `<div class="res-alert">⚠ ${escapeHtml(a)}</div>`; });
    const keys = rr.keys || Object.keys(rr.series || {});
    keys.slice(0, 8).forEach(k => {
      const s = rr.series[k] || []; if (!s.length) return;
      const last = s[s.length - 1][1], first = s[0][1];
      const d = sparkPath(s, 150, 30);
      h += `<div class="res-row"><div class="res-k" title="${escapeHtml(k)}">${escapeHtml(k)}</div><div class="res-v">${fmtNum(last)} <span class="muted">from ${fmtNum(first)}</span></div>`
        + (d ? `<svg class="res-chart" width="150" height="30"><path d="${d}"/></svg>` : "") + "</div>";
    });
    box.innerHTML = h; body.appendChild(box);
  }
  // Required input ports with no incoming connection. A port may be required
  // only when a hyperparameter says so, e.g. GRPO needs a reference model only
  // when beta > 0.
  function portRequired(node, p) {
    const r = p.required;
    if (!r) return false;
    if (r === true) return true;
    const v = Number((node.params || {})[r.param]);
    if (r.op === ">") return v > r.value;
    if (r.op === ">=") return v >= r.value;
    if (r.op === "==") return v === r.value;
    return false;
  }
  function missingRequired(node) {
    const ct = comp(node.type_id); if (!ct) return [];
    const spec = catalog.containers[node.type_id];
    const fromBox = (p) => !!(spec && spec.rl && node.container && (spec.port_slots || {})[p.name]);
    return portList(ct, "in").filter(p => portRequired(node, p) && !fromBox(p)
      && !design.edges.some(e => e.target.node === node.id && e.target.port === p.name));
  }

  // Resolve a container's interior children to {type_id, name}, honoring any
  // slot type overrides stored on the node.
  function interiorChildren(node) {
    const slots = (node.container && node.container.slots) || {};
    return ((node.container && node.container.children) || []).map(ch => {
      const tid = slots[ch.ref] || ch.type_id;
      const c = comp(tid);
      return { type_id: tid, name: c ? c.display_name : tid };
    });
  }
  // One arrow-head marker per line colour, made the first time that colour is used.
  function arrowFor(color) {
    const id = "arrow-" + String(color).replace(/[^a-z0-9]/gi, "_");
    if (!document.getElementById(id)) {
      const m = document.createElementNS(svg.namespaceURI, "marker");
      [["id", id], ["viewBox", "0 0 10 10"], ["refX", "9"], ["refY", "5"], ["markerWidth", "8"], ["markerHeight", "8"], ["markerUnits", "userSpaceOnUse"], ["orient", "auto-start-reverse"]].forEach(([k, v]) => m.setAttribute(k, v));
      const pth = document.createElementNS(svg.namespaceURI, "path"); pth.setAttribute("d", "M0,0 L10,5 L0,10 z"); pth.style.fill = color;
      m.appendChild(pth); svg.querySelector("defs").appendChild(m);
    }
    return id;
  }
  // Lines routed automatically that run on the same track are spread apart, 7 px per line.
  // Only the middle legs move; the ends stay on their parts.
  function spreadSharedTracks(routes) {
    const lines = [];
    Object.entries(routes).forEach(([id, r]) => {
      if (!r.auto) return;
      const pts = (r.d.match(/-?\d+(\.\d+)?/g) || []).map(Number).reduce((acc, v, i, arr) => (i % 2 ? acc : [...acc, { x: v, y: arr[i + 1] }]), []);
      const clean = pts.filter((q, i) => { if (!i || i === pts.length - 1) return true; const p = pts[i - 1], n = pts[i + 1]; return !((p.x === q.x && q.x === n.x) || (p.y === q.y && q.y === n.y)); });
      lines.push({ id, pts: clean });
    });
    ["x", "y"].forEach(ax => {
      const segs = [];  // legs that run along the other axis at a fixed `ax` value
      const o = ax === "x" ? "y" : "x";
      lines.forEach(l => { for (let i = 1; i < l.pts.length - 2; i++) { const p = l.pts[i], q = l.pts[i + 1];
        if (p[ax] === q[ax]) segs.push({ l, i, at: p[ax], lo: Math.min(p[o], q[o]), hi: Math.max(p[o], q[o]) }); } });
      segs.sort((u, v) => u.at - v.at || u.lo - v.lo);
      const used = new Set();
      segs.forEach((sg, k) => {
        if (used.has(k)) return;
        const cluster = [sg]; used.add(k); let hi = sg.hi;
        for (let j = k + 1; j < segs.length && Math.abs(segs[j].at - sg.at) < 2; j++) {
          if (!used.has(j) && segs[j].lo < hi - 4 && !cluster.some(c => c.l === segs[j].l)) { cluster.push(segs[j]); used.add(j); hi = Math.max(hi, segs[j].hi); }
        }
        if (cluster.length < 2) return;
        cluster.forEach((c, j) => { const off = (j - (cluster.length - 1) / 2) * 7; c.l.pts[c.i][ax] += off; c.l.pts[c.i + 1][ax] += off; });
      });
    });
    lines.forEach(l => { routes[l.id].d = "M" + l.pts.map(p => `${Math.round(p.x)},${Math.round(p.y)}`).join(" L"); });
  }
  const placedLabels = [];  // line badges already placed in this render, so two never overlap
  function renderEdges() {
    edgesLayer.innerHTML = ""; placedLabels.length = 0;
    routePath.boxes = design.nodes.map(n => ({ x: n.x, y: n.y, w: NODE_W, h: nodeH(n) }));
    let lane = 0;
    // Pass 1: pick each line's sides, then give lines that meet the same side of a part
    // their own spot on it (ordered by where their other end is, so they do not cross), then route.
    const routes = {};
    // A line marked "not drawn" (it would reach every pod) appears only while it is lit up.
    const shown = design.edges.filter(e => !e.hidden || (highlight && highlight.edgeIds && highlight.edgeIds.has(e.id)));
    shown.forEach(e => { const s = nodeById(e.source.node), t = nodeById(e.target.node); if (s && t) autoSides(e, s, t); });
    const spot = new Map(), bySide = {};
    shown.forEach(e => {
      const s = nodeById(e.source.node), t = nodeById(e.target.node); if (!s || !t) return;
      [["source", s, t], ["target", t, s]].forEach(([end, n, other]) => {
        if (e[end].along !== undefined) return;
        const side = e[end].side || (end === "source" ? "right" : "left");
        const ct = comp(n.type_id) || {}, p = (ct.ports || []).find(pp => pp.name === e[end].port);
        const order = p ? portList(ct, p.direction).indexOf(p) : 0;
        const k = n.id + "|" + side; (bySide[k] = bySide[k] || []).push({ e, end, side, o: other, n, order });
      });
    });
    // Taller parts where a left or right side carries more lines than fit END_GAP apart.
    const need = new Map();
    Object.values(bySide).forEach(list => {
      if (list[0].side !== "left" && list[0].side !== "right") return;
      const h = Math.max(NODE_H, (list.length + 1) * END_GAP);
      need.set(list[0].n.id, Math.max(need.get(list[0].n.id) || NODE_H, h));
    });
    cardHeights.clear(); need.forEach((h, id) => { if (h > NODE_H) cardHeights.set(id, h); });
    routePath.boxes = design.nodes.map(n => ({ x: n.x, y: n.y, w: NODE_W, h: nodeH(n) }));
    Object.values(bySide).forEach(list => {
      if (list.length < 2) return;
      const vert = list[0].side === "left" || list[0].side === "right";
      // Every line on this side gets its own evenly spaced spot: in the order of the ports they use,
      // then by where their other end is, so they do not cross.
      list.sort((u, v) => u.order - v.order || (vert ? u.o.y - v.o.y : u.o.x - v.o.x));
      list.forEach((it, i) => { const m = spot.get(it.e) || {}; m[it.end] = (i + 1) / (list.length + 1); spot.set(it.e, m); });
    });
    const alongOf = (e, end) => (e[end].along !== undefined ? e[end].along : (spot.get(e) || {})[end]);
    shown.forEach(e => {
      const s = nodeById(e.source.node), t = nodeById(e.target.node);
      if (!s || !t) return;
      routePath.tBox = { x: t.x, y: t.y, w: NODE_W, h: nodeH(t) };
      routePath.sBox = { x: s.x, y: s.y, w: NODE_W, h: nodeH(s) };
      const a = portPos(s, e.source.port, e.source.side, alongOf(e, "source")), b = portPos(t, e.target.port, e.target.side, alongOf(e, "target"));
      const style = e.style || FLOW_STYLE[e.flow_type || "data"];
      const backward = isBackwardEdge(e);
      const wps = edgeWaypoints(e);
      const looping = !wps.length && a.side === "right" && b.side === "left" && b.x < a.x - 20 && Math.abs(b.y - a.y) < NODE_H * 1.2;
      // Straight-cornered lines, loops back included, go through the router, which keeps them out from under the parts.
      const auto = !wps.length && style.shape !== "curved";
      const d = wps.length ? routePath(a, b, style.shape, wps)
        : auto ? routePath(a, b, "orthogonal", null, a.side)
        : (looping || backward) ? sideBow(a, b, lane++) : routePath(a, b, style.shape, null, a.side);
      routes[e.id] = { a, b, d, auto, style, wps };
    });
    // Pass 2: lines that share a track side by side get pulled a few pixels apart, so each one stays visible.
    spreadSharedTracks(routes);
    shown.forEach(e => {
      const r = routes[e.id]; if (!r) return;
      const { a, b, d, style, wps } = r;
      const sel = selectedEdge === e.id;
      const backward = isBackwardEdge(e);
      const path = document.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", d);
      let flow = "";
      if (highlight) {
        // Named lines light up exactly. Otherwise a step lights the line that runs that way; the line
        // running the other way between the same two parts lights only when no line runs that way.
        const runs = (x, y) => design.edges.some(o => o.source.node === x && o.target.node === y);
        const fw = highlight.edgeIds ? highlight.edgeIds.has(e.id) : highlight.pairs.some(([x, y]) => x === e.source.node && y === e.target.node);
        const bw = !highlight.edgeIds && !fw && highlight.pairs.some(([x, y]) => y === e.source.node && x === e.target.node && !runs(x, y));
        flow = fw ? " flowing" : bw ? " flowing rev" : " dimmed";
        if (fw || bw) e.__flowed = true;
      }
      path.setAttribute("class", "edge" + (sel ? " selected" : "") + (backward ? " backward" : "") + flow);
      // Apply styling as INLINE style props (not presentation attributes) so they
      // win over the .edge stylesheet rule. Selected edges show the accent color.
      path.style.stroke = sel ? "var(--accent)" : (flow.includes("flowing") ? "#f59e0b" : (style.color || "#94a3b8"));
      path.style.markerEnd = `url(#${arrowFor(path.style.stroke)})`;  // the arrow head takes the line's colour
      path.style.strokeWidth = String(style.weight || 2);
      if (flow.includes("flowing")) { path.style.strokeDasharray = "10 7"; path.style.strokeWidth = "3"; }
      else if (style.pattern === "dashed") path.style.strokeDasharray = "7 5";
      else if (style.pattern === "dotted") path.style.strokeDasharray = "2 4";
      else if (style.pattern === "solid") path.style.strokeDasharray = "none";
      path.dataset.edge = e.id;
      // A tagged line is drawn as two short stubs that end in the same numbered circle.
      // A tagged line that is lit up (from the list of connections or the chat) is drawn in full, flowing.
      if (e.tagged && !flow.includes("flowing")) { drawTagLine(e, a, b, d, path, sel); return; }
      // Wide, invisible hit path so the thin line is easy to click / double-click.
      const hit = document.createElementNS(svg.namespaceURI, "path");
      hit.setAttribute("d", d);
      hit.setAttribute("class", "edge-hit");
      hit.dataset.edge = e.id;
      wireLineTip(hit, e);
      edgesLayer.appendChild(hit);
      edgesLayer.appendChild(path);
      // The label is a badge in the line's colour sitting ON the line, at the first free spot
      // along it (middle first), so it is clear which line it belongs to.
      if (e.label) {
        const L = path.getTotalLength(), bw = 10 + String(e.label).length * 6.5, bh = 16;
        const free = (q) => !placedLabels.some(r => Math.abs(r.x - q.x) < (r.w + bw) / 2 + 3 && Math.abs(r.y - q.y) < bh + 2)
          && !routePath.boxes.some(r => q.x + bw / 2 > r.x && q.x - bw / 2 < r.x + r.w && q.y + bh / 2 > r.y && q.y - bh / 2 < r.y + r.h);
        let at = null;
        for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.12, 0.88]) { const q = path.getPointAtLength(L * f); if (free(q)) { at = q; break; } }
        if (!at) at = path.getPointAtLength(L / 2);
        placedLabels.push({ x: at.x, y: at.y, w: bw });
        const col = path.style.stroke;
        const lg = document.createElementNS(svg.namespaceURI, "g"); lg.setAttribute("class", "edge-badge"); lg.dataset.edge = e.id;
        const pill = rect(at.x - bw / 2, at.y - bh / 2, bw, bh, "edge-badge-bg"); pill.setAttribute("rx", 8); pill.style.fill = col; pill.dataset.edge = e.id;
        const lt = text(at.x, at.y + 3.5, e.label, "edge-badge-txt", "middle"); lt.dataset.edge = e.id;
        lt.style.fill = isDark(col) ? "#ffffff" : "#0f172a";
        if (e.title) { const tt = document.createElementNS(svg.namespaceURI, "title"); tt.textContent = e.label + ": " + e.title; lg.appendChild(tt); }
        lg.appendChild(pill); lg.appendChild(lt); chipsLayer.appendChild(lg);
      }
      // Draggable bend handle at EACH break point on the selected edge.
      if (sel && !readonly) {
        const pts = [a, ...wps, b];
        // Ghost "add" dots at each segment midpoint — DRAG one to create a new
        // bend there. (Reliable; replaces the fragile double-click-to-add.)
        for (let i = 0; i < pts.length - 1; i++) {
          const mx = Math.round((pts[i].x + pts[i + 1].x) / 2), my = Math.round((pts[i].y + pts[i + 1].y) / 2);
          const gc = document.createElementNS(svg.namespaceURI, "circle");
          gc.setAttribute("cx", mx); gc.setAttribute("cy", my); gc.setAttribute("r", 5);
          gc.setAttribute("class", "edge-handle add");
          gc.dataset.role = "edge-add"; gc.dataset.edge = e.id; gc.dataset.seg = i;
          const gt = document.createElementNS(svg.namespaceURI, "title");
          gt.textContent = "Drag to add a bend point here"; gc.appendChild(gt);
          handlesLayer.appendChild(gc);
        }
        // Round ends: drag one to another side of its part.
        [["source", a], ["target", b]].forEach(([end, p]) => {
          const hc = document.createElementNS(svg.namespaceURI, "circle");
          hc.setAttribute("cx", p.x); hc.setAttribute("cy", p.y); hc.setAttribute("r", 7);
          hc.setAttribute("class", "edge-end"); hc.dataset.role = "edge-end"; hc.dataset.edge = e.id; hc.dataset.end = end;
          const tt = document.createElementNS(svg.namespaceURI, "title");
          tt.textContent = "Drag to another side of this part"; hc.appendChild(tt);
          handlesLayer.appendChild(hc);
        });
        // Solid dots for existing bends — drag to move, double-click to remove.
        wps.forEach((wp, idx) => {
          const hc = document.createElementNS(svg.namespaceURI, "circle");
          hc.setAttribute("cx", wp.x); hc.setAttribute("cy", wp.y); hc.setAttribute("r", 6);
          hc.setAttribute("class", "edge-handle");
          hc.dataset.role = "edge-handle"; hc.dataset.edge = e.id; hc.dataset.wpindex = idx;
          const tt = document.createElementNS(svg.namespaceURI, "title");
          tt.textContent = "Drag to move · double-click to remove"; hc.appendChild(tt);
          handlesLayer.appendChild(hc);
        });
      }
    });
  }
  // Open one numbered connection: the same orange box, lit parts and flowing line wherever it is opened from.
  function openConnection(e) {
    hideAssoc();
    showHighlight({ label: e.title || "", edges: [e.id], chains: [[e.source.node, e.target.node]] });
    post({ type: "connection_opened", id: e.id });
  }
  // ---- hover preview ----
  let assocTimer = null;
  function hideAssoc() {
    nodesLayer.querySelectorAll(".assoc-me, .assoc-on, .assoc-dim").forEach(g => g.classList.remove("assoc-me", "assoc-on", "assoc-dim"));
    edgesLayer.querySelectorAll(".assoc-dim-line").forEach(p => p.classList.remove("assoc-dim-line"));
  }
  // Hovering a part is a quick preview: it and every part it is connected to (drawn or not drawn lines)
  // light up the same way an opened connection does, and everything else fades. Clicking opens the explanation.
  function showAssoc(node) {
    hideAssoc();
    if (highlight) return;
    const near = new Set([node.id]);
    design.edges.forEach(e => { if (e.source.node === node.id) near.add(e.target.node); if (e.target.node === node.id) near.add(e.source.node); });
    nodesLayer.querySelectorAll(".node").forEach(g => g.classList.add(near.has(g.dataset.nid) ? (g.dataset.nid === node.id ? "assoc-me" : "assoc-on") : "assoc-dim"));
    edgesLayer.querySelectorAll("path.edge").forEach(pth => { const e = design.edges.find(x => x.id === pth.dataset.edge); if (!e || !(e.source.node === node.id || e.target.node === node.id)) pth.classList.add("assoc-dim-line"); });
  }
  // ---- tagged lines: a line cut into two numbered stubs, to clear busy areas ----
  // The number is the line's own number when it has one (the Infrastructure view numbers every
  // line), otherwise its place among the tagged lines. Hovering a circle for one second draws
  // the whole line; moving away hides it again.
  const TAG_STUB = 22, TAG_R = 9;
  function tagNumber(e) {
    if (/^\d+$/.test(String(e.label || ""))) return String(e.label);
    return String(design.edges.filter(x => x.tagged).indexOf(e) + 1);
  }
  function drawTagLine(e, a, b, d, path, sel) {
    const NS = svg.namespaceURI, col = path.style.stroke, num = tagNumber(e);
    const out = { right: [1, 0], left: [-1, 0], top: [0, -1], bottom: [0, 1] };
    const [sx, sy] = out[a.side] || [1, 0], [tx, ty] = out[b.side] || [-1, 0];
    const stub = (x1, y1, x2, y2, arrow) => {
      const l = document.createElementNS(NS, "path");
      l.setAttribute("d", `M${x1},${y1} L${x2},${y2}`); l.dataset.edge = e.id; l.setAttribute("class", "edge tag-stub" + (sel ? " selected" : ""));
      l.style.stroke = col; l.style.strokeWidth = path.style.strokeWidth || "2"; l.style.strokeDasharray = path.style.strokeDasharray || "none";
      l.style.markerEnd = arrow ? path.style.markerEnd : "none"; l.dataset.edge = e.id; edgesLayer.appendChild(l);
      const hit = document.createElementNS(NS, "path"); hit.setAttribute("d", l.getAttribute("d")); hit.setAttribute("class", "edge-hit"); hit.dataset.edge = e.id; wireLineTip(hit, e); edgesLayer.appendChild(hit);
    };
    const c1 = { x: a.x + sx * (TAG_STUB + TAG_R), y: a.y + sy * (TAG_STUB + TAG_R) };
    const c2 = { x: b.x + tx * (TAG_STUB + TAG_R), y: b.y + ty * (TAG_STUB + TAG_R) };
    stub(a.x, a.y, a.x + sx * TAG_STUB, a.y + sy * TAG_STUB, false);
    stub(c2.x - tx * TAG_R, c2.y - ty * TAG_R, b.x, b.y, true);
    let timer = null, shown = null;
    const hide = () => { clearTimeout(timer); timer = null; if (shown) { shown.remove(); shown = null; } };
    // The hidden part of the line runs from the start circle to the end circle, so the shown line
    // joins the two numbers. It draws itself in from the start, then keeps flowing towards the end.
    const mid = routePath({ x: c1.x, y: c1.y, side: a.side }, { x: c2.x, y: c2.y, side: b.side }, "orthogonal", null, a.side);
    const reveal = () => {
      hide();
      shown = document.createElementNS(NS, "path"); shown.setAttribute("d", mid); shown.setAttribute("class", "tag-reveal");
      shown.style.stroke = col; shown.style.strokeWidth = String(Number(path.style.strokeWidth || 2) + 0.5);
      edgesLayer.appendChild(shown);
      const L = shown.getTotalLength();
      shown.animate([{ strokeDasharray: `${L} ${L}`, strokeDashoffset: L }, { strokeDasharray: `${L} ${L}`, strokeDashoffset: 0 }], { duration: 700, easing: "ease-out" })
        .onfinish = () => { if (shown) shown.classList.add("flowing-tag"); };
    };
    [c1, c2].forEach(c => {
      const g = document.createElementNS(NS, "g"); g.setAttribute("class", "tag-dot" + (sel ? " selected" : "")); g.dataset.edge = e.id;
      const ci = document.createElementNS(NS, "circle"); ci.setAttribute("cx", c.x); ci.setAttribute("cy", c.y); ci.setAttribute("r", TAG_R); ci.dataset.edge = e.id;
      const t = text(c.x, c.y + 3.5, num, "tag-num", "middle"); t.dataset.edge = e.id;
      const tt = document.createElementNS(NS, "title");
      tt.textContent = `Line ${num}: ${nodeName(e.source.node)} → ${nodeName(e.target.node)}${e.title ? ". " + e.title : ""}. Hover to see the whole line; select it to show it in full.`;
      g.appendChild(tt); g.appendChild(ci); g.appendChild(t);
      g.addEventListener("mouseenter", () => { clearTimeout(timer); timer = setTimeout(reveal, 1000); });
      g.addEventListener("mouseleave", hide);
      chipsLayer.appendChild(g);
    });
  }
  // Normalized break points for an edge: an ordered list of {x,y} the line
  // passes through (source → …points… → target). Migrates the legacy single
  // `waypoint` field to the `waypoints` array.
  // Pick the pair of sides that gives the shortest line that passes under no part,
  // unless the user chose a side or bent the line. The pair in use is kept until
  // another is clearly better, so a line does not flip sides while a part is dragged.
  const autoPick = new WeakMap();  // the side pair each line uses now, kept out of the saved design
  const SIDE_PAIRS = [["right", "left"], ["left", "right"], ["bottom", "top"], ["top", "bottom"]];
  function autoSides(e, s, t) {
    if (e.user_routed) return;
    const open = (n) => n.container && n.container.expanded;  // an open box hangs under the part
    const sBox = { x: s.x, y: s.y, w: NODE_W, h: nodeH(s) }, tBox = { x: t.x, y: t.y, w: NODE_W, h: nodeH(t) };
    const cost = ([so, ti]) => {
      if (e.source.side_user) so = e.source.side; if (e.target.side_user) ti = e.target.side;
      if ((so === "bottom" && open(s)) || (ti === "bottom" && open(t))) return Infinity;
      const a = portPos(s, e.source.port, so, e.source.along), b = portPos(t, e.target.port, ti, e.target.along);
      return orthoRoute(a, b, so, ti, sBox, tBox).score;
    };
    let best = null, bc = Infinity;
    SIDE_PAIRS.forEach(pair => { const c = cost(pair); if (c < bc) { bc = c; best = pair; } });
    // An add-on sitting under the part it plugs into rises straight up into it.
    if (e.target.port === "in_addons" && s.y >= t.y + nodeH(t) && cost(["top", "bottom"]) < Infinity) { best = ["top", "bottom"]; bc = cost(best); }
    // ...and one sitting above it drops straight down into its top.
    else if (e.target.port === "in_addons" && s.y + nodeH(s) <= t.y && cost(["bottom", "top"]) < Infinity) { best = ["bottom", "top"]; bc = cost(best); }
    if (!best) best = ["right", "left"];
    const cur = autoPick.get(e);
    if (cur && cost(cur) <= bc + 150) best = cur;
    autoPick.set(e, best);
    if (!e.source.side_user) e.source.side = best[0];
    if (!e.target.side_user) e.target.side = best[1];
  }
  function edgeWaypoints(e) {
    if (Array.isArray(e.waypoints)) return e.waypoints;
    if (e.waypoint) return [e.waypoint];
    return [];
  }
  // Ensure the edge stores its break points as a `waypoints` array (mutating).
  function ensureWaypoints(e) {
    e.user_routed = true;  // the user bent this line by hand: layout must not undo it
    if (!Array.isArray(e.waypoints)) e.waypoints = e.waypoint ? [e.waypoint] : [];
    if ("waypoint" in e) delete e.waypoint;
    return e.waypoints;
  }
  // Right-angle path that leaves a through its side and enters b through its side,
  // with a short straight stub at each end so arrows always point into the part.
  // It tries routes with one, two and three corners and keeps the one that passes
  // under no part (its own two parts count most), then the shortest with fewest corners.
  function orthoPath(a, b, sa, sb, sBox, tBox) { return orthoRoute(a, b, sa, sb, sBox, tBox).d; }
  function orthoRoute(a, b, sa, sb, sBox, tBox) {
    const D = { right: [1, 0], left: [-1, 0], top: [0, -1], bottom: [0, 1] };
    const [ax, ay] = D[sa] || D.right, [bx, by] = D[sb] || D.left, S = 18, G = 18;
    const p1 = { x: a.x + ax * S, y: a.y + ay * S }, p2 = { x: b.x + bx * S, y: b.y + by * S };
    const own = [sBox, tBox].filter(Boolean);
    const others = (routePath.boxes || []).filter(r => !own.some(o => o.x === r.x && o.y === r.y));
    const hitsBox = (u, v, r) => {
      const x1 = Math.min(u.x, v.x), x2 = Math.max(u.x, v.x), y1 = Math.min(u.y, v.y), y2 = Math.max(u.y, v.y);
      return x2 > r.x + 1 && x1 < r.x + r.w - 1 && y2 > r.y + 1 && y1 < r.y + r.h - 1;
    };
    const score = (mid) => {
      const pts = [p1, ...mid, p2];
      let own_ = 0, oth = 0, len = 0, bends = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const u = pts[i], v = pts[i + 1];
        len += Math.abs(u.x - v.x) + Math.abs(u.y - v.y);
        own.forEach(r => { if (hitsBox(u, v, r)) own_++; });
        others.forEach(r => { if (hitsBox(u, v, r)) oth++; });
      }
      // Turning straight back over a stub hides the line on itself.
      const f = pts.find(q => q.x !== p1.x || q.y !== p1.y);
      const back1 = f && ((f.x - p1.x) * ax + (f.y - p1.y) * ay) < 0 && ((f.x - p1.x) * ay === 0 && (f.y - p1.y) * ax === 0);
      const l = [...pts].reverse().find(q => q.x !== p2.x || q.y !== p2.y);
      const back2 = l && ((l.x - p2.x) * bx + (l.y - p2.y) * by) < 0 && ((l.x - p2.x) * by === 0 && (l.y - p2.y) * bx === 0);
      for (let i = 1; i < pts.length - 1; i++) {
        const u = pts[i - 1], q = pts[i], v = pts[i + 1];
        if ((u.x === q.x) !== (q.x === v.x) || (u.y === q.y) !== (q.y === v.y)) bends++;
      }
      return own_ * 1000 + (back1 ? 800 : 0) + (back2 ? 800 : 0) + oth * 300 + len + bends * 30;
    };
    const chans = (boxes) => {
      const X = new Set([p1.x, p2.x, (p1.x + p2.x) / 2]), Y = new Set([p1.y, p2.y, (p1.y + p2.y) / 2]);
      boxes.forEach(r => { X.add(r.x - G); X.add(r.x + r.w + G); Y.add(r.y - G); Y.add(r.y + r.h + G); });
      return [[...X], [...Y]];
    };
    const search = (X, Y) => {
      const cands = [[{ x: p2.x, y: p1.y }], [{ x: p1.x, y: p2.y }]];
      X.forEach(x => cands.push([{ x, y: p1.y }, { x, y: p2.y }]));
      Y.forEach(y => cands.push([{ x: p1.x, y }, { x: p2.x, y }]));
      X.forEach(x => Y.forEach(y => { cands.push([{ x: p1.x, y }, { x, y }, { x, y: p2.y }]); cands.push([{ x, y: p1.y }, { x, y }, { x: p2.x, y }]); }));
      let best = null, bs = Infinity;
      cands.forEach(c => { const sc = score(c); if (sc < bs) { bs = sc; best = c; } });
      return [best, bs];
    };
    let [best, bs] = search(...chans(own));
    if (bs >= 300) {
      // Still under some other part: add the lanes beside the parts in the way and try again.
      const inWay = others.filter(r => [p1, ...best, p2].some((u, i, arr) => i && hitsBox(arr[i - 1], u, r)));
      const [b2, s2] = search(...chans([...own, ...inWay]));
      if (s2 < bs) { best = b2; bs = s2; }
    }
    const pts = [a, p1, ...best, p2, b].filter((q, i, arr) => !i || q.x !== arr[i - 1].x || q.y !== arr[i - 1].y);
    return { d: "M" + pts.map(p => `${Math.round(p.x)},${Math.round(p.y)}`).join(" L"), score: bs };
  }
  function routePath(a, b, shape, waypoints, srcSide) {
    const wps = Array.isArray(waypoints) ? waypoints : (waypoints ? [waypoints] : []);
    if (wps.length) {
      // Manual bend: route through every break point in order. "curved" rounds
      // the corners (straight segments, softened turns); "orthogonal" keeps them sharp.
      const points = [a, ...wps, b];
      return shape === "curved" ? roundedPolyline(points, 16)
        : `M${points[0].x},${points[0].y} ` + points.slice(1).map(w => `L${w.x},${w.y}`).join(" ");
    }
    if (shape === "curved") {
      const dx = Math.abs(b.x - a.x) + 40;
      return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
    }
    return orthoPath(a, b, srcSide, b.side, routePath.sBox, routePath.tBox);
  }
  // A polyline through `points` with each interior corner rounded by radius r
  // (clamped to half the shorter adjacent segment). Straight runs stay straight.
  function roundedPolyline(points, r) {
    if (points.length < 3) {
      return `M${points[0].x},${points[0].y} ` + points.slice(1).map(p => `L${p.x},${p.y}`).join(" ");
    }
    let d = `M${points[0].x},${points[0].y}`;
    for (let i = 1; i < points.length - 1; i++) {
      const p0 = points[i - 1], p1 = points[i], p2 = points[i + 1];
      const v1x = p1.x - p0.x, v1y = p1.y - p0.y, len1 = Math.hypot(v1x, v1y) || 1;
      const v2x = p2.x - p1.x, v2y = p2.y - p1.y, len2 = Math.hypot(v2x, v2y) || 1;
      const rr = Math.min(r, len1 / 2, len2 / 2);
      const ex = p1.x - (v1x / len1) * rr, ey = p1.y - (v1y / len1) * rr; // enter point
      const xx = p1.x + (v2x / len2) * rr, xy = p1.y + (v2y / len2) * rr; // exit point
      d += ` L${Math.round(ex)},${Math.round(ey)} Q${p1.x},${p1.y} ${Math.round(xx)},${Math.round(xy)}`;
    }
    const last = points[points.length - 1];
    d += ` L${last.x},${last.y}`;
    return d;
  }
  function midpoint(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  // Residual/backprop/skip edges bow out to the side as a clear bypass loop —
  // never a straight back-to-back line. `lane` staggers parallel skips.
  // A loop back to an earlier part: out to the right, down under both parts, back left, in from the left.
  function loopPath(a, b, s, t, lane) {
    const low = Math.max(s.y + nodeH(s), t.y + nodeH(t)) + 26 + (lane || 0) * 14;
    const r = 0, x1 = a.x + 22, x2 = b.x - 22;
    return `M${a.x},${a.y} H${x1 - r} Q${x1},${a.y} ${x1},${a.y + r} V${low - r} Q${x1},${low} ${x1 - r},${low} H${x2 + r} Q${x2},${low} ${x2},${low - r} V${b.y + r} Q${x2},${b.y} ${x2 + r},${b.y} H${b.x}`;
  }
  // Right-angle bypass on the right-hand side, for skip and backprop lines.
  function sideLoop(a, b, lane) {
    const x = Math.max(a.x, b.x) + 40 + (lane || 0) * 14, r = 0;
    const dy = b.y >= a.y ? 1 : -1;
    return `M${a.x},${a.y} H${x - r} Q${x},${a.y} ${x},${a.y + dy * r} V${b.y - dy * r} Q${x},${b.y} ${x - r},${b.y} H${b.x}`;
  }
  function sideBow(a, b, lane) {
    const bow = 90 + Math.abs(b.y - a.y) * 0.30 + (lane || 0) * 26;
    const cx = Math.max(a.x, b.x) + NODE_W * 0.4 + bow;
    return `M${a.x},${a.y} C${cx},${a.y} ${cx},${b.y} ${b.x},${b.y}`;
  }
  function rect(x, y, w, h, cls) { const r = document.createElementNS(svg.namespaceURI, "rect"); r.setAttribute("x", x); r.setAttribute("y", y); r.setAttribute("width", w); r.setAttribute("height", h); r.setAttribute("rx", 10); r.setAttribute("class", cls); return r; }
  function text(x, y, s, cls, anchor) { const t = document.createElementNS(svg.namespaceURI, "text"); t.setAttribute("x", x); t.setAttribute("y", y); t.setAttribute("class", cls); if (anchor) t.setAttribute("text-anchor", anchor); t.textContent = s; return t; }
  function fit(s, n) { return s.length > n ? s.slice(0, n - 1) + "…" : s; }

  function renderLegend() {
    const used = new Set(design.edges.map(e => e.flow_type || "data"));
    const el = $("legend");
    if (!used.size) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = "<div style='font-weight:600;margin-bottom:4px'>Connection legend</div>";
    used.forEach(ft => {
      const st = FLOW_STYLE[ft] || FLOW_STYLE.data;
      const dash = st.pattern === "dashed" ? "stroke-dasharray='7 5'" : st.pattern === "dotted" ? "stroke-dasharray='2 4'" : "";
      const row = document.createElement("div"); row.className = "row";
      row.innerHTML = `<svg><line x1='0' y1='4' x2='30' y2='4' stroke='${st.color}' stroke-width='2' ${dash}/></svg><span>${ft}</span>`;
      el.appendChild(row);
    });
  }

  // ---- drop-create (Task 9.1) ----
  function wireCanvas() {
    svg.addEventListener("dragover", (e) => { e.preventDefault(); });
    svg.addEventListener("drop", (e) => {
      e.preventDefault(); if (readonly || LAYOUT) return;
      let data; try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
      const w = screenToWorld(e.clientX, e.clientY);
      const r = svg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return; // Req 1.3
      const rowEl = e.target.closest && e.target.closest("[data-slot]");
      if (rowEl && !data.composite) {
        const n = nodeById(rowEl.dataset.node);
        if (n) { replaceSlot(n, rowEl.dataset.slot, data.type); return; }
      }
      if (data.composite) dropComposite(data.type, w.x, w.y);
      else {
        const n = createNode(data.type, w.x, w.y);
        // Drop inside a group box → the box auto-adopts the new component.
        if (n) { addNodeToGroupAt(n.id, w.x, w.y); setTimeout(() => showLinkOptions(n.id), 0); }
      }
      render(); emitChange();
    });
    // pan + selection background
    svg.addEventListener("mousedown", onSceneMouseDown);
    svg.addEventListener("wheel", onWheel, { passive: false });
    // Double-click empty space inside a box to select the whole box.
    svg.addEventListener("dblclick", (e) => {
      if (e.target.closest(".node") || e.target.closest("[data-edge]") || e.target.closest(".port")) return;
      const w = screenToWorld(e.clientX, e.clientY); const g = groupAt(w.x, w.y);
      if (g) { selectGroup(g.id); toast(`Selected the box “${g.label || "box"}”. Press Delete to remove it with everything inside.`, "ok"); }
    });
    // delegated interactions
    nodesLayer.addEventListener("mousedown", onNodeLayerDown);
    chipsLayer.addEventListener("mousedown", (e) => {
      const b = e.target.closest(".edge-badge, .tag-dot"); if (b) { e.stopPropagation(); selectEdge(b.dataset.edge); }
    });
    [groupsLayer, chipsLayer].forEach(layer => layer.addEventListener("mousedown", (e) => {
      const gEl = e.target.closest("[data-group]");
      if (gEl && gEl.classList.contains("group-chip")) { startLabelDrag(gEl.dataset.group, e); return; }
      if (gEl) { selectGroup(gEl.dataset.group); e.stopPropagation(); startGroupDrag(gEl.dataset.group, e); }
    }));
    calloutsLayer.addEventListener("mousedown", (e) => {
      const cEl = e.target.closest("[data-callout]");
      if (cEl) { startCalloutDrag(cEl.dataset.callout, e); }
    });
    [edgesLayer, handlesLayer].forEach(layer => layer.addEventListener("mousedown", (e) => {
      const role = e.target.dataset && e.target.dataset.role;
      if (role === "group-resize") { startGroupResize(e.target.dataset.group, e.target.dataset.hx, e.target.dataset.hy, e); return; }
      if (role === "edge-handle") { startEdgeHandleDrag(e.target.dataset.edge, Number(e.target.dataset.wpindex), e); return; }
      if (role === "edge-end") { startEdgeEndDrag(e.target.dataset.edge, e.target.dataset.end, e); return; }
      if (role === "edge-add") { startEdgeHandleDragInsert(e.target.dataset.edge, Number(e.target.dataset.seg), e); return; }
      const id = e.target.dataset && e.target.dataset.edge; if (id) selectEdge(id);
    }));
    [edgesLayer, handlesLayer].forEach(layer => layer.addEventListener("dblclick", (e) => {
      if (readonly) return;
      if (e.target.dataset && e.target.dataset.role === "edge-handle") {
        // Double-click a break point to remove it.
        removeBreakpoint(e.target.dataset.edge, Number(e.target.dataset.wpindex)); e.stopPropagation(); return;
      }
      const id = e.target.dataset && e.target.dataset.edge;
      if (id) { const w = screenToWorld(e.clientX, e.clientY); addBreakpoint(id, w); e.stopPropagation(); }
    }));
    window.addEventListener("keydown", (e) => {
      if (readonly) return;
      if ((e.key === "Delete" || e.key === "Backspace") && (selectedNodes.size || selectedEdge || selectedGroup || selectedCallout) && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
        e.preventDefault(); deleteSelection();
      }
      if (e.key === "Escape" && groupLassoMode) { e.preventDefault(); cancelGroupLasso(); }
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
      if (!typing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if (!typing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
    });
  }
  function createNode(typeId, x, y, extra = {}) {
    const ct = comp(typeId); if (!ct) return null;
    const node = { id: "n" + (seq++), type_id: typeId, x: Math.round(x), y: Math.round(y), label: ct.display_name, multiplicity: 1, text_style: null, ...extra };
    if (ct.params && ct.params.length) {
      node.params = {};
      ct.params.forEach(p => { node.params[p.key] = p.default; });
      if (extra.params) Object.assign(node.params, extra.params);
    }
    if (ct.is_container && catalog.containers[typeId]) node.container = expandContainer(typeId);
    if (node.container && node.container.rl && extra.slots) {
      Object.entries(extra.slots).forEach(([ref, s]) => {
        node.container.slots[ref] = s.type_id;
        node.container.params[ref] = slotDefaults(s.type_id, { ...((catalog.containers[typeId].children.find(c => c.ref === ref) || {}).params || {}), ...(s.params || {}) });
      });
    }
    delete node.slots;
    design.nodes.push(node);
    return node;
  }
  // ---- drop qualification: which existing components can the new one wire to? ----
  function linkCandidates(nodeId) {
    const n = nodeById(nodeId), ct = n && comp(n.type_id); if (!ct) return [];
    const out = [];
    // The add-ons port takes any number of lines, so it never counts as used.
    const inUse = new Set(design.edges.filter(e => e.target.port !== "in_addons").map(e => e.target.node + "|" + e.target.port));
    design.nodes.forEach(o => {
      if (o.id === nodeId) return;
      const oc = comp(o.type_id); if (!oc) return;
      // o -> n
      for (const op of portList(oc, "out")) for (const ip of portList(ct, "in")) {
        if ((catalog.allow[op.port_type] || []).includes(ip.port_type)) {
          out.push({ dir: "in", other: o.id, src: { node: o.id, port: op.name, ptype: op.port_type }, tgt: { node: nodeId, port: ip.name, ptype: ip.port_type },
                     free: !inUse.has(nodeId + "|" + ip.name), exact: op.port_type === ip.port_type, required: !!ip.required });
        }
      }
      // n -> o
      for (const op of portList(ct, "out")) for (const ip of portList(oc, "in")) {
        if ((catalog.allow[op.port_type] || []).includes(ip.port_type)) {
          out.push({ dir: "out", other: o.id, src: { node: nodeId, port: op.name, ptype: op.port_type }, tgt: { node: o.id, port: ip.name, ptype: ip.port_type },
                     free: !inUse.has(o.id + "|" + ip.name), exact: op.port_type === ip.port_type, required: !!ip.required });
        }
      }
    });
    // one best option per (other node, direction)
    const best = {};
    out.forEach(c => {
      const k = c.other + c.dir, sc = c.free * 4 + c.exact * 2 + c.required;
      if (!best[k] || sc > best[k].sc) best[k] = { ...c, sc };
    });
    return Object.values(best).sort((a, b) => b.sc - a.sc);
  }
  function showLinkOptions(nodeId) {
    if (readonly) return;
    const cands = linkCandidates(nodeId);
    const name = nodeName(nodeId);
    const linkable = new Set(cands.map(c => c.other));
    design.nodes.forEach(n => { n.__link = n.id === nodeId ? "" : (linkable.has(n.id) ? "yes" : (design.nodes.length > 1 ? "no" : "")); });
    render();
    clearTimeout(showLinkOptions._t);
    showLinkOptions._t = setTimeout(() => { design.nodes.forEach(n => delete n.__link); render(); }, 6000);
    if (design.nodes.length <= 1) return;
    const others = design.nodes.length - 1;
    if (!cands.length) { toast(`${name} cannot connect to any of the ${others} components on the canvas yet.`, "warn"); return; }
    const p = suggestPanel(); p.hidden = false;
    p.innerHTML = `<div class="sp-head"><span>Connect ${escapeHtml(name)}?</span><button class="icon-btn" id="sp-close" title="Dismiss">×</button></div>`
      + `<div class="sp-hint">Green outline: can connect. Grey: cannot (${others - linkable.size} of ${others}). Click ＋ to wire it.</div>`;
    cands.slice(0, 6).forEach(c => {
      const row = document.createElement("div"); row.className = "sp-item";
      const label = c.dir === "in" ? `${nodeName(c.other)} → ${name}` : `${name} → ${nodeName(c.other)}`;
      row.innerHTML = `<div class="sp-text"><div class="sp-name">${escapeHtml(label)}</div><div class="sp-reason">${c.src.ptype} into ${c.tgt.port.replace(/^in_/, "")}${c.free ? "" : " (that input already has a connection)"}</div></div><button class="sp-add" title="Connect">＋</button>`;
      row.querySelector(".sp-add").onclick = (e) => { e.stopPropagation(); connectPorts(c.src, c.tgt); row.remove(); if (!p.querySelector(".sp-item")) p.hidden = true; };
      p.appendChild(row);
    });
    $("sp-close").onclick = () => { p.hidden = true; };
  }
  function dropComposite(cid, x, y) {
    if (LAYOUT) return;
    const spec = catalog.composites[cid]; if (!spec) { toast("Unknown composite", "error"); return; }
    // all-or-nothing (Req 5.4)
    const refMap = {};
    const created = [];
    for (const n of spec.nodes) {
      const node = createNode(n.type_id, x + (n.dx || 0), y + (n.dy || 0), { ...(n.params ? { params: { ...n.params } } : {}), ...(n.slots ? { slots: n.slots } : {}) });
      if (!node) { created.forEach(c => { design.nodes = design.nodes.filter(z => z.id !== c.id); }); toast("Composite could not be added", "error"); return; }
      refMap[n.ref] = node.id; created.push(node);
      rememberSaved(node, spec.display_name, cid);
    }
    (spec.edges || []).forEach(e => {
      addEdge(refMap[e.from], e.from_port, refMap[e.to], e.to_port, true);
    });
    if (created.length > 1) layoutNodes(created.map(c => c.id), x, y);
    if (spec.scenario) {
      // Frame a pattern in its own labelled box so it reads as one solution.
      design.groups = design.groups || [];
      design.groups.push({ id: "g" + (seq++), label: spec.display_name.split(/[:,]/)[0].slice(0, 28), node_ids: created.map(c => c.id) });
      toast(`Added the "${spec.display_name}" pipeline: ${created.length} components, already wired.`, "ok");
      post({ type: "pattern_dropped", pattern: cid, scenario: spec.scenario });
    }
  }
  // The values a recipe or pattern was saved with: Properties shows them as the default, and marks the
  // saved option "(default)". Any other value a person picks is what the generated scripts use.
  function rememberSaved(node, from, pattern) {
    const defs = {}; ((comp(node.type_id) || {}).params || []).forEach(p => { defs[p.key] = p.default; });
    const slots = {};
    if (node.container && node.container.rl) Object.entries(node.container.slots || {}).forEach(([ref, tid]) => {
      slots[ref] = { type_id: tid, params: { ...slotDefaults(tid), ...((node.container.params || {})[ref] || {}) } }; });
    node.saved = { from, pattern: pattern || null, params: { ...defs, ...(node.params || {}) }, slots };
  }
  function savedValue(node, key, p) { const s = node && node.saved; return s && s.params && key in s.params ? s.params[key] : p.default; }
  function savedSlotValue(node, ref, tid, p) { const s = node && node.saved && node.saved.slots && node.saved.slots[ref];
    return s && s.type_id === tid && p.key in s.params ? s.params[p.key] : p.default; }
  function slotDefaults(typeId, extra) {
    const p = {}; ((comp(typeId) || {}).params || []).forEach(x => { p[x.key] = x.default; });
    return { ...p, ...(extra || {}) };
  }
  function expandContainer(typeId) {
    const spec = catalog.containers[typeId];
    if (spec.rl) {
      const slots = {}, params = {};
      spec.children.forEach(ch => { slots[ch.ref] = ch.type_id; params[ch.ref] = slotDefaults(ch.type_id, ch.params); });
      return { rl: true, expanded: false, slots, params };
    }
    return { expanded: false, children: (spec.children || []).map(c => ({ ...c })), edges: (spec.edges || []).map(e => ({ ...e })), slots: slotsFromSpec(spec) };
  }
  function slotsFromSpec(spec) { const s = {}; (spec.slots || []).forEach(sl => { s[sl.name] = defaultSlotType(spec, sl.name); }); return s; }
  function defaultSlotType(spec, ref) { const c = (spec.children || []).find(x => x.ref === ref); return c ? c.type_id : null; }

  // ---- node move + connect (Task 9.2/9.3, 10) ----
  let drag = null;
  function onNodeLayerDown(e) {
    if (document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) document.activeElement.blur();
    const toggle = e.target.closest('[data-role="expand"]');
    if (toggle) {
      const node = nodeById(toggle.dataset.node);
      if (node && node.container) { openBox(node, !node.container.expanded); render(); emitChange(); }
      e.stopPropagation();
      return;
    }
    const port = e.target.closest(".port");
    const nodeG = e.target.closest(".node");
    const rowEl = e.target.closest("[data-slot]");
    focusSlot = rowEl ? { node: rowEl.dataset.node, ref: rowEl.dataset.slot } : null;
    if (port && !readonly) { startWire(port, e); return; } // wire can start from an input OR output port
    if (nodeG) {
      const id = nodeIdFromG(nodeG);
      selectNode(id, e.shiftKey);
      if (readonly) return;
      const w = screenToWorld(e.clientX, e.clientY);
      // Move the whole selection together if this node is part of a multi-selection.
      const movingIds = selectedNodes.has(id) && selectedNodes.size > 1 ? [...selectedNodes] : [id];
      const origins = {};
      movingIds.forEach(mid => { const n = nodeById(mid); if (n) origins[mid] = { x: n.x, y: n.y }; });
      drag = { anchor: id, ax: w.x, ay: w.y, origins, moved: false };
      window.addEventListener("mousemove", onNodeMove);
      window.addEventListener("mouseup", onNodeUp);
      e.stopPropagation();
    }
  }
  function nodeIdFromG(g) {
    const c = g.querySelector(".port"); return c ? c.dataset.node : null;
  }
  function onNodeMove(e) {
    if (!drag) return;
    const w = screenToWorld(e.clientX, e.clientY);
    const ddx = w.x - drag.ax, ddy = w.y - drag.ay;
    Object.keys(drag.origins).forEach(id => {
      const n = nodeById(id); if (!n) return;
      n.x = Math.round(drag.origins[id].x + ddx);
      n.y = Math.round(drag.origins[id].y + ddy);
    });
    drag.moved = true;
    render(); // edges follow (Req 2.7 / 17.2)
  }
  function onNodeUp() {
    window.removeEventListener("mousemove", onNodeMove);
    window.removeEventListener("mouseup", onNodeUp);
    if (drag && drag.moved) {
      // Drag a component into a group box → it joins that group.
      const n = nodeById(drag.anchor);
      if (n) addNodeToGroupAt(drag.anchor, n.x + NODE_W / 2, n.y + NODE_H / 2);
      emitChange();
    }
    drag = null;
  }

  let wire = null;
  function startWire(port, e) {
    if (LAYOUT) return;
    const node = nodeById(port.dataset.node);
    const from = portPos(node, port.dataset.port, port.dataset.side);
    wire = { node: port.dataset.node, port: port.dataset.port, ptype: port.dataset.ptype, dir: port.dataset.dir, side: port.dataset.side, from };
    highlightTargets(port.dataset.ptype, true, port.dataset.node, port.dataset.dir);
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("class", "wire"); path.id = "live-wire"; wireLayer.appendChild(path);
    window.addEventListener("mousemove", onWireMove);
    window.addEventListener("mouseup", onWireUp);
    e.stopPropagation();
  }
  function onWireMove(e) {
    if (!wire) return;
    const w = screenToWorld(e.clientX, e.clientY);
    const p = $("live-wire");
    routePath.sBox = routePath.tBox = null; routePath.boxes = [];  // a line still being drawn has no parts to avoid
    if (p) p.setAttribute("d", routePath(wire.from, { x: w.x, y: w.y }, "orthogonal", null, wire.side));
  }
  function onWireUp(e) {
    window.removeEventListener("mousemove", onWireMove);
    window.removeEventListener("mouseup", onWireUp);
    highlightTargets(null, false);
    const p = $("live-wire"); if (p) p.remove();
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (wire && target && target.classList.contains("port")) {
      const tInfo = { node: target.dataset.node, port: target.dataset.port, ptype: target.dataset.ptype, side: target.dataset.side };
      const wInfo = { node: wire.node, port: wire.port, ptype: wire.ptype, side: wire.side };
      if (wire.dir === "out" && target.dataset.dir === "in") connectPorts(wInfo, tInfo);
      else if (wire.dir === "in" && target.dataset.dir === "out") connectPorts(tInfo, wInfo);
      else toast("Connect an output port to an input port.", "warn");
    }
    wire = null;
    render();
  }
  // Highlight the ports you CAN drop on (green) vs can't (red). Starting from an
  // output highlights inputs; starting from an input highlights outputs.
  function highlightTargets(srcPtype, on, srcNodeId, srcDir) {
    document.querySelectorAll(".port").forEach(el => el.classList.remove("valid-target", "invalid-target"));
    if (!on) return;
    const sel = srcDir === "in" ? ".port.out" : ".port.in";
    document.querySelectorAll(sel).forEach(el => {
      const sameNode = el.dataset.node === srcNodeId;
      // The output type must be allowed to feed the input type.
      const ok = !sameNode && (srcDir === "in"
        ? (catalog.allow[el.dataset.ptype] || []).includes(srcPtype)   // el is the output
        : (catalog.allow[srcPtype] || []).includes(el.dataset.ptype)); // el is the input
      el.classList.add(ok ? "valid-target" : "invalid-target"); // Req 14.4
    });
  }

  function nodeName(id) {
    const n = nodeById(id), c = n && comp(n.type_id);
    return (n && n.label) || (c && c.display_name) || id;
  }
  // Which output port-types are allowed to feed a given input type (teaches what WOULD be valid).
  function acceptedInputTypes(inType) {
    const outs = [];
    for (const o in catalog.allow) if ((catalog.allow[o] || []).includes(inType)) outs.push(o);
    return outs;
  }

  // Create an edge from an OUTPUT port (src) to an INPUT port (tgt). `src`/`tgt`
  // are {node, port, ptype}. Works regardless of which end the drag started from.
  function connectPorts(src, tgt) {
    const sName = nodeName(src.node), tName = nodeName(tgt.node);
    if (src.node === tgt.node) { toast(`You can't connect ${sName} to itself.`, "warn"); return; } // Req 2.2
    if (!(catalog.allow[src.ptype] || []).includes(tgt.ptype)) { // Req 14.3 — hard block + explain why
      const accepts = acceptedInputTypes(tgt.ptype);
      const hint = accepts.length ? ` ${tName}'s "${tgt.ptype}" input accepts: ${accepts.join(", ")}.` : "";
      toast(`Not valid: ${sName} outputs "${src.ptype}", which ${tName}'s "${tgt.ptype}" input can't accept.${hint}`, "error");
      return;
    }
    const dup = design.edges.some(e => e.source.node === src.node && e.source.port === src.port && e.target.node === tgt.node && e.target.port === tgt.port);
    if (dup) { toast("That connection already exists.", "warn"); return; } // Req 2.4
    design.nodes.forEach(n => delete n.__issue); // stale validation highlights no longer apply
    addEdge(src.node, src.port, tgt.node, tgt.port, false, src.side, tgt.side);
    const ft = flowType(src.ptype, tgt.ptype);
    toast(`Connected ${sName} → ${tName} (${ft} flow).`, "ok");
    emitChange();
  }
  function addEdge(sn, sp, tn, tp, silent, sside, tside) {
    if (!sn || !tn) return;
    const s = nodeById(sn), t = nodeById(tn);
    const sptype = comp(s.type_id).ports.find(p => p.name === sp)?.port_type;
    const tptype = comp(t.type_id).ports.find(p => p.name === tp)?.port_type;
    // A connection into a residual's skip port is a residual/skip flow (drawn bowed).
    let ft = (tp === "in_skip") ? "residual" : flowType(sptype, tptype);
    // A returning connection FROM an evaluation component back INTO the model /
    // generation side is a feedback loop (e.g. LLM-as-Judge → generation). It is
    // NOT feedback when it reports to another eval/observability node (e.g.
    // Metric → Monitoring) — that's a normal forward edge, so don't bow it.
    const MODEL_CATS = new Set([
      "Transformer Architecture", "Alternative Architectures", "Training",
      "AWS SageMaker & Bedrock", "Serving & Runtime", "Data & Tokenization",
      "Multimodal & Vision", "Orchestration & Agents",
    ]);
    if (ft === "data" && comp(s.type_id)?.category === "Evaluation & Observability"
        && MODEL_CATS.has(comp(t.type_id)?.category) && t.x < s.x) ft = "feedback";
    design.edges.push({
      id: "e" + (seq++),
      source: { node: sn, port: sp, side: sside || "right" },
      target: { node: tn, port: tp, side: tside || "left" },
      flow_type: ft, label: "", style: { ...FLOW_STYLE[ft], weight: 2 }
    });
    if (!silent) render();
  }
  function flowType(o, i) { return catalog.flow[`${o}->${i}`] || "data"; }

  function deleteSelection() {
    if (LAYOUT) { toast("In the Infrastructure view parts come from the pipeline. Change them in the Pipeline view.", "warn"); return; }
    if (selectedGroup) {
      // Deleting a box removes everything inside it: its parts and every line touching them.
      return deleteGroup(selectedGroup, true);
    } else if (selectedCallout) {
      design.callouts = (design.callouts || []).filter(c => c.id !== selectedCallout);
    } else if (selectedEdge) {
      design.edges = design.edges.filter(e => e.id !== selectedEdge); // Req 2.5
    } else if (selectedNodes.size) {
      design.nodes = design.nodes.filter(n => !selectedNodes.has(n.id));
      design.edges = design.edges.filter(e => !selectedNodes.has(e.source.node) && !selectedNodes.has(e.target.node)); // Req 1.5
      // Drop deleted nodes from group membership + their callouts.
      (design.groups || []).forEach(g => { g.node_ids = (g.node_ids || []).filter(id => !selectedNodes.has(id)); });
      design.callouts = (design.callouts || []).filter(c => !selectedNodes.has(c.node_id));
    }
    design.nodes.forEach(n => delete n.__issue); // stale validation highlights no longer apply
    clearSelection(); render(); emitChange();
  }

  // ---- pan / marquee-select on empty canvas ----
  function onSceneMouseDown(e) {
    // Leave any text box (such as the palette search) so Delete and Undo reach the canvas.
    if (document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) document.activeElement.blur();
    if (e.target.closest(".node") || e.target.closest(".port") || e.target.closest(".edge") || e.target.closest(".edge-hit") || e.target.closest(".edge-handle")) return;
    // Group mode: the next drag boxes the components to group (no modifier needed).
    if (groupLassoMode) { startMarquee(e, finishGroupLasso); return; }
    // Plain drag pans the whole diagram; Shift+drag draws a marquee selection box.
    if (e.shiftKey) { startMarquee(e); return; }
    startPan(e);
  }
  function startPan(e) {
    const start = { x: e.clientX, y: e.clientY, vx: design.viewport.x, vy: design.viewport.y };
    let moved = false;
    svg.classList.add("panning");
    function mv(ev) { if (Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) > 3) moved = true; design.viewport.x = start.vx + (ev.clientX - start.x); design.viewport.y = start.vy + (ev.clientY - start.y); applyViewport(); }
    // a click on empty canvas (no drag) lets go of whatever was selected
    function up() { svg.classList.remove("panning"); window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); if (moved) emitChange(); else { clearSelection(); if (highlight) { highlight = null; render(); updateHighlightLabel(); } } }
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
  }
  function startMarquee(e, onDone) {
    const startW = screenToWorld(e.clientX, e.clientY);
    let moved = false;
    const box = document.createElementNS(svg.namespaceURI, "rect");
    box.setAttribute("class", "marquee");
    wireLayer.appendChild(box);
    function mv(ev) {
      moved = true;
      const w = screenToWorld(ev.clientX, ev.clientY);
      const x = Math.min(startW.x, w.x), y = Math.min(startW.y, w.y);
      const ww = Math.abs(w.x - startW.x), hh = Math.abs(w.y - startW.y);
      box.setAttribute("x", x); box.setAttribute("y", y); box.setAttribute("width", ww); box.setAttribute("height", hh);
      const r = { x1: x, y1: y, x2: x + ww, y2: y + hh };
      selectedNodes = new Set(design.nodes.filter(n =>
        n.x < r.x2 && n.x + NODE_W > r.x1 && n.y < r.y2 && n.y + NODE_H > r.y1
      ).map(n => n.id));
      selectedEdge = null;
      render(); wireLayer.appendChild(box);
    }
    function up() {
      window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up);
      box.remove();
      if (!moved) { clearSelection(); }
      renderProps(); render();
      if (onDone) onDone();
    }
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
  }

  // ---- drag a connection's break point to reshape the line yourself ----
  function nearestSide(n, w) {
    const h = cardH(n), cands = { left: [n.x, n.y + h / 2], right: [n.x + NODE_W, n.y + h / 2], top: [n.x + NODE_W / 2, n.y], bottom: [n.x + NODE_W / 2, n.y + h] };
    let best = "right", bd = Infinity;
    Object.entries(cands).forEach(([k, [x, y]]) => { const d = Math.hypot(w.x - x, w.y - y); if (d < bd) { bd = d; best = k; } });
    return best;
  }
  function startEdgeEndDrag(edgeId, end, ev0) {
    const e = design.edges.find(x => x.id === edgeId); if (!e || readonly) return;
    const n = nodeById(e[end].node); if (!n) return;
    ev0.stopPropagation(); ev0.preventDefault();
    // The end follows the pointer: it takes the nearest side, and the spot along that side (snapped to 1/20).
    const mv = (ev) => {
      const w = screenToWorld(ev.clientX, ev.clientY), side = nearestSide(n, w);
      const raw = (side === "left" || side === "right") ? (w.y - n.y) / cardH(n) : (w.x - n.x) / NODE_W;
      const along = Math.round(Math.min(0.92, Math.max(0.08, raw)) * 20) / 20;
      if (side !== e[end].side || along !== e[end].along) { e[end].side = side; e[end].along = along; e[end].side_user = true; delete e.waypoints; render(); }
    };
    const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); renderProps(); emitChange(); };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
  }
  function startEdgeHandleDrag(edgeId, idx, e) {
    const edge = design.edges.find(x => x.id === edgeId); if (!edge || readonly) return;
    selectEdge(edgeId);
    const wps = ensureWaypoints(edge);
    // Starter dot (idx < 0): create the first break point at the pointer, then drag it.
    if (idx < 0 || idx >= wps.length) {
      const w0 = screenToWorld(e.clientX, e.clientY);
      wps.push({ x: Math.round(w0.x), y: Math.round(w0.y) });
      idx = wps.length - 1;
    }
    function mv(ev) { const w = screenToWorld(ev.clientX, ev.clientY); wps[idx] = { x: Math.round(w.x), y: Math.round(w.y) }; render(); }
    function up() { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); emitChange(); }
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    e.stopPropagation();
  }
  // Drag a ghost "add" dot: insert a new break point into segment `seg` and drag it.
  function startEdgeHandleDragInsert(edgeId, seg, e) {
    const edge = design.edges.find(x => x.id === edgeId); if (!edge || readonly) return;
    selectEdge(edgeId);
    const wps = ensureWaypoints(edge);
    const w0 = screenToWorld(e.clientX, e.clientY);
    const idx = Math.max(0, Math.min(seg, wps.length));
    wps.splice(idx, 0, { x: Math.round(w0.x), y: Math.round(w0.y) });
    render();
    function mv(ev) { const w = screenToWorld(ev.clientX, ev.clientY); wps[idx] = { x: Math.round(w.x), y: Math.round(w.y) }; render(); }
    function up() { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); emitChange(); }
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    e.stopPropagation();
  }

  // Distance from point p to segment v-w (for choosing which segment to split).
  function distToSeg(p, v, w) {
    const l2 = (v.x - w.x) ** 2 + (v.y - w.y) ** 2;
    if (l2 === 0) return Math.hypot(p.x - v.x, p.y - v.y);
    let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (v.x + t * (w.x - v.x)), p.y - (v.y + t * (w.y - v.y)));
  }

  // Add a break point anywhere on the line, inserted into the nearest segment.
  function addBreakpoint(edgeId, world) {
    const edge = design.edges.find(x => x.id === edgeId); if (!edge || readonly) return;
    const s = nodeById(edge.source.node), t = nodeById(edge.target.node); if (!s || !t) return;
    const a = portPos(s, edge.source.port, edge.source.side, edge.source.along), b = portPos(t, edge.target.port, edge.target.side, edge.target.along);
    const wps = ensureWaypoints(edge);
    const pts = [a, ...wps, b];
    let best = 0, bestD = Infinity;
    for (let j = 0; j < pts.length - 1; j++) {
      const dd = distToSeg(world, pts[j], pts[j + 1]);
      if (dd < bestD) { bestD = dd; best = j; }
    }
    wps.splice(best, 0, { x: Math.round(world.x), y: Math.round(world.y) });
    selectEdge(edgeId); render(); emitChange();
  }

  function removeBreakpoint(edgeId, idx) {
    const edge = design.edges.find(x => x.id === edgeId); if (!edge || readonly) return;
    const wps = ensureWaypoints(edge);
    if (idx >= 0 && idx < wps.length) { wps.splice(idx, 1); render(); emitChange(); }
  }
  // Two-finger scroll (or a mouse wheel) moves the canvas. Pinch, or Ctrl/⌘ + scroll,
  // zooms, in proportion to how far you pinch, so one gesture cannot jump to 400%.
  function onWheel(e) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) * 0.004);
      zoomAt(e.clientX, e.clientY, factor);
      return;
    }
    design.viewport.x -= e.deltaX; design.viewport.y -= e.deltaY;
    applyViewport();
  }
  function zoomAt(sx, sy, factor) {
    const v = design.viewport;
    const nz = Math.min(2, Math.max(0.25, v.zoom * factor));
    const r = svg.getBoundingClientRect();
    const wx = (sx - r.left - v.x) / v.zoom, wy = (sy - r.top - v.y) / v.zoom;
    v.x = (sx - r.left) - wx * nz; v.y = (sy - r.top) - wy * nz; v.zoom = nz;
    applyViewport(); emitChange();
  }

  // ---- selection + properties (Task 14) ----
  function selectNode(id, additive) {
    selectedEdge = null; selectedGroup = null; selectedCallout = null;
    if (additive) { selectedNodes.has(id) ? selectedNodes.delete(id) : selectedNodes.add(id); }
    else if (!selectedNodes.has(id)) { selectedNodes = new Set([id]); } // keep group if already selected (enables group drag)
    renderProps(); render();
    post({ type: "selection", kind: "node", id });
  }
  function selectEdge(id) {
    selectedEdge = id; selectedNodes = new Set(); selectedGroup = null; selectedCallout = null; renderProps(); render(); post({ type: "selection", kind: "edge", id });
    // In the Infrastructure view, clicking a line, its number or its circle opens its explanation, as the list does.
    const e = LAYOUT && design.edges.find(x => x.id === id); if (e && !(highlight && highlight.edgeIds && highlight.edgeIds.has(id))) openConnection(e);
  }
  function selectGroup(id) { selectedGroup = id; selectedNodes = new Set(); selectedEdge = null; selectedCallout = null; renderProps(); render(); post({ type: "selection", kind: "group", id }); }
  function selectCallout(id) { selectedCallout = id; selectedNodes = new Set(); selectedEdge = null; selectedGroup = null; renderProps(); render(); post({ type: "selection", kind: "callout", id }); }
  function clearSelection() { selectedNodes = new Set(); selectedEdge = null; selectedGroup = null; selectedCallout = null; renderProps(); render(); post({ type: "selection", kind: "none", id: null }); }

  function renderProps() {
    const body = $("props-body");
    if (selectedGroup) return renderGroupProps(body, (design.groups || []).find(g => g.id === selectedGroup));
    if (selectedCallout) return renderCalloutProps(body, (design.callouts || []).find(c => c.id === selectedCallout));
    if (selectedEdge) return renderEdgeProps(body, design.edges.find(e => e.id === selectedEdge));
    if (selectedNodes.size === 1) return renderNodeProps(body, nodeById([...selectedNodes][0]));
    if (selectedNodes.size > 1) {
      body.innerHTML = `<p class="muted">${selectedNodes.size} components selected.</p>`;
      const gbtn = document.createElement("button");
      gbtn.className = "tb"; gbtn.style = "display:block;width:100%;margin-bottom:8px";
      gbtn.textContent = `Group into ×N box (${selectedNodes.size})`;
      gbtn.onclick = () => makeGroup();
      body.appendChild(gbtn);
      const btn = document.createElement("button");
      btn.className = "tb"; btn.style = "display:block;width:100%";
      btn.textContent = `Delete ${selectedNodes.size} components`;
      btn.onclick = () => deleteSelection();
      body.appendChild(btn);
      return;
    }
    body.innerHTML = '<p class="muted">Select a component or connection. Drag empty space to move the whole diagram. To group: click <b>Group ×N</b> in the toolbar, then drag a box around the components.</p>'; // Req 20.5
  }
  function deleteGroup(groupId, withContents) {
    const gr = (design.groups || []).find(g => g.id === groupId); if (!gr) return;
    const ids = new Set(gr.node_ids || []);
    design.groups = design.groups.filter(g => g.id !== groupId);
    if (withContents) {
      const nEdges = design.edges.filter(e => ids.has(e.source.node) || ids.has(e.target.node)).length;
      design.nodes = design.nodes.filter(n => !ids.has(n.id));
      design.edges = design.edges.filter(e => !ids.has(e.source.node) && !ids.has(e.target.node));
      (design.groups || []).forEach(g => { g.node_ids = (g.node_ids || []).filter(id => !ids.has(id)); });
      design.callouts = (design.callouts || []).filter(c => !ids.has(c.node_id));
      toast(`Deleted “${gr.label || "box"}”: ${ids.size} parts and ${nEdges} lines. Undo brings it back.`, "ok");
    } else toast(`Removed the box “${gr.label || "box"}”. Its ${ids.size} parts stay.`, "ok");
    design.nodes.forEach(n => delete n.__issue);
    clearSelection(); render(); emitChange();
  }
  // Dragging a box's title tab moves the box with everything inside it.
  function startGroupDrag(groupId, e) {
    const gr = (design.groups || []).find(g => g.id === groupId); if (!gr || readonly) return;
    const w0 = screenToWorld(e.clientX, e.clientY);
    const origins = {}; (gr.node_ids || []).forEach(id => { const n = nodeById(id); if (n) origins[id] = { x: n.x, y: n.y }; });
    const ids = new Set(Object.keys(origins));
    const wps = design.edges.filter(ed => ids.has(ed.source.node) && ids.has(ed.target.node) && ed.waypoints).map(ed => ({ ed, orig: ed.waypoints.map(p => ({ ...p })) }));
    let moved = false;
    const mv = (ev) => {
      const w = screenToWorld(ev.clientX, ev.clientY), dx = w.x - w0.x, dy = w.y - w0.y;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      moved = true;
      Object.entries(origins).forEach(([id, o]) => { const n = nodeById(id); if (n) { n.x = Math.round(o.x + dx); n.y = Math.round(o.y + dy); } });
      wps.forEach(({ ed, orig }) => { ed.waypoints = orig.map(p => ({ x: p.x + dx, y: p.y + dy })); });
      render();
    };
    const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); if (moved) emitChange(); };
    window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
  }
  // The lines under a part or box in Properties. A line that names another part on the canvas
  // (ServiceAccount rl-trainer, ConfigMap rl-canvas-settings, Amazon S3 ...) is a link: click it and
  // that part lights up, with an arrow from the part you are looking at.
  // What a lit part does for the part you started from, one plain sentence (from the part's "relation" text).
  // The story the yellow box tells when a link lights parts up: a plain title, then one step per
  // part in the order things happen, each naming the part you selected.
  const REL_TOPIC = { access: "How {pod} gets permission to use AWS", image: "Where the program in {pod} comes from", settings: "Where {pod} gets its settings",
    work: "How {pod} gets its work", data: "Where {pod} reads and writes files", outside: "What {pod} calls outside the cluster",
    machine: "How {pod} gets a machine to run on", limits: "The limits on {pod}" };
  function relationNotes(ids, fromId) {
    const from = nodeById(fromId), pod = from ? from.label : "this part";
    const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    const parts = ids.map(nodeById).filter(Boolean);
    const told = parts.filter(n => n.rel).sort((a, b) => a.rel.order - b.rel.order);
    const steps = told.map(n => cap(n.rel.say.replace(/\{pod\}/g, pod).replace(/\{self\}/g, n.label)));
    parts.filter(n => !n.rel).forEach(n => { const why = (n.info || []).find(x => x && !/^(Pod spec|placement)/.test(x)); if (why) steps.push(`${n.label}: ${why}`); });
    const topics = [...new Set(told.map(n => n.rel.topic))];
    const title = topics.length === 1 ? REL_TOPIC[topics[0]].replace("{pod}", pod) : `How ${pod} uses ${parts.map(n => n.label).join(", ").replace(/, ([^,]*)$/, " and $1")}`;
    // Light the real path: the access parts one after another (pod, service account, Pod Identity agent,
    // IAM role, then what the role allows); every other part straight from the selected part.
    const lineOf = (a, b) => design.edges.find(e => (e.source.node === a && e.target.node === b) || (e.source.node === b && e.target.node === a));
    const access = told.filter(n => n.rel.topic === "access").map(n => n.id);
    const chains = [], lineNos = {};
    if (access.length) {
      const path = fromId ? [fromId, ...access] : access; chains.push(path);
      path.forEach((id, i) => { const e = i < path.length - 1 && lineOf(id, path[i + 1]); if (e && /^\d+$/.test(e.label || "")) lineNos[id] = [e.label]; });   // each step owns the line it starts
      if (access.includes("iam")) design.edges.filter(e => e.source.node === "iam" && !path.includes(e.target.node)).forEach(e => {
        chains.push(["iam", e.target.node]); if (/^\d+$/.test(e.label || "")) (lineNos.iam = lineNos.iam || []).push(e.label); });
    }
    parts.filter(n => !access.includes(n.id)).forEach(n => chains.push(fromId ? [fromId, n.id] : [n.id]));
    const numbered = (n, t) => { const ls = lineNos[n.id]; return ls && ls.length ? `${t} ${ls.length > 1 ? "Lines" : "Line"} ${ls.join(ls.length > 2 ? ", " : " and ").replace(/, (\d+)$/, " and $1")} on the canvas.` : t; };
    told.forEach((n, i) => { steps[i] = numbered(n, steps[i]); });
    return { title, steps, chains };
  }
  function infoLines(lines, fromId) {
    const inf = document.createElement("div"); inf.className = "node-info";
    const strip = (x) => String(x || "").replace(/^(Amazon|AWS) /, "").replace(/ (agent|queue)$/, "");
    const short = (x) => String(x || "").replace(/ \([^)]*\)$/, "").replace(/:.*$/, "");   // "grader (verifier)" also matches "grader"
    const names = design.nodes.filter(n => n.id !== fromId).flatMap(n => [...new Set([n.label, strip(n.label), short(n.label), strip(short(n.label))])].filter(a => a && a.length >= 2).map(a => ({ a, id: n.id })))
      .sort((x, y) => y.a.length - x.a.length);
    const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    lines.forEach(l => {
      const d = document.createElement("div"); d.className = l.startsWith("  ") ? "muted" : "";
      const hits = [], used = [];
      names.forEach(({ a, id }) => { const m = new RegExp(`(^|[^\\w-])(${esc(a)})(?![\\w-])`).exec(l);
        if (m && !hits.some(h => h.id === id) && !used.some(u => m.index + m[1].length < u[1] && m.index + m[1].length + a.length > u[0])) { hits.push({ id, a }); used.push([m.index + m[1].length, m.index + m[1].length + a.length]); } });
      d.textContent = l;
      if (hits.length) {
        d.className += " info-link"; d.title = "Click to show " + hits.map(h => h.a).join(", ") + " on the canvas";
        const conn = fromId && design.edges.find(e => hits.some(h => (e.source.node === fromId && e.target.node === h.id) || (e.target.node === fromId && e.source.node === h.id)));
        d.onclick = () => conn ? openConnection(conn)
          : showHighlight({ label: l.trim(), story: relationNotes(hits.map(h => h.id), fromId) }, hits.map(h => fromId ? [fromId, h.id] : [h.id]));
        if (conn) d.title = `Click to open line ${conn.label}: ${conn.title || ""}`;
      }
      inf.appendChild(d);
    });
    return inf;
  }
  function renderGroupProps(body, gr) {
    if (!gr) { body.innerHTML = ""; return; }
    body.innerHTML = "";
    if (!readonly && !LAYOUT) {
      const n = (gr.node_ids || []).length;
      const all = document.createElement("button"); all.className = "tb danger"; all.style = "display:block;width:100%;margin-bottom:6px";
      all.textContent = `Delete box and its ${n} parts (Delete key)`; all.onclick = () => deleteGroup(gr.id, true);
      body.appendChild(all);
      const only = document.createElement("button"); only.className = "tb"; only.style = "display:block;width:100%;margin-bottom:10px";
      only.textContent = "Remove the box only, keep the parts"; only.onclick = () => deleteGroup(gr.id, false);
      body.appendChild(only);
    }
    body.appendChild(sectionLabel("Group box"));
    body.appendChild(fieldText("Label", gr.label || "×N Layers", (v, errEl) => {
      if (v.length > LABEL_MAX) { errEl.textContent = "Too long"; return false; }
      gr.label = v; render(); emitChange(); return true;
    }));
    body.appendChild(fieldColor("Colour", gr.color || "#64748b", v => { gr.color = v; render(); emitChange(); }));
    body.appendChild(fieldSelect("Title position", ["where I dragged it", ...Object.keys(LABEL_PRESETS)], gr.label_at ? "where I dragged it" : (gr.label_pos || "top left"),
      v => { if (v === "where I dragged it") return; gr.label_pos = v; delete gr.label_at; render(); emitChange(); }));
    if (gr.grow && Object.values(gr.grow).some(Boolean)) {
      const fit = document.createElement("button"); fit.className = "tb"; fit.style = "display:block;width:100%;margin:4px 0 8px";
      fit.textContent = "Fit the box to its parts again"; fit.onclick = () => { delete gr.grow; render(); renderProps(); emitChange(); };
      body.appendChild(fit);
    }
    if (gr.info && gr.info.length) body.appendChild(infoLines(gr.info, (gr.node_ids || [])[0]));
    renderCode(body, gr.code, null, (gr.node_ids || [])[0]);
    const info = document.createElement("p"); info.className = "muted"; info.style = "font-size:11px;margin-top:6px";
    info.textContent = `${(gr.node_ids || []).length} component(s) wrapped. The box auto-fits as you move them.`;
    body.appendChild(info);
    const add = document.createElement("button");
    add.className = "tb"; add.style = "display:block;width:100%;margin-bottom:8px";
    add.textContent = "+ Add components to this box";
    add.onclick = () => addToGroup(gr.id);
    body.appendChild(add);
    const tip = document.createElement("p"); tip.className = "muted"; tip.style = "font-size:11px";
    tip.textContent = "Drag the title to another spot on the box's border. Drag the dashed border to move the box with everything inside it. Drag the square handles to resize it.";
    body.appendChild(tip);
  }
  function renderCalloutProps(body, c) {
    if (!c) { body.innerHTML = ""; return; }
    body.innerHTML = "";
    body.appendChild(sectionLabel("Callout"));
    const wrap = document.createElement("div"); wrap.className = "field";
    const lab = document.createElement("label"); lab.textContent = "Text"; wrap.appendChild(lab);
    const ta = document.createElement("textarea");
    ta.value = c.text || ""; ta.rows = 4; ta.maxLength = 400;
    ta.className = "callout-input";
    ta.oninput = () => { c.text = ta.value; render(); emitChange(); };
    wrap.appendChild(ta); body.appendChild(wrap);
    const hint = document.createElement("p"); hint.className = "muted"; hint.style = "font-size:11px;margin-top:6px";
    hint.textContent = "Tip: drag the callout box on the canvas to reposition it.";
    body.appendChild(hint);
    const del = document.createElement("button");
    del.className = "tb"; del.textContent = "Delete callout";
    del.onclick = () => deleteSelection();
    body.appendChild(del);
  }
  function deleteButton(body, label) {
    if (readonly || LAYOUT) return;
    const b = document.createElement("button"); b.className = "tb danger"; b.style = "width:100%;margin-bottom:10px";
    b.textContent = label + "  (Delete key)"; b.onclick = () => deleteSelection(); body.appendChild(b);
  }
  function renderNodeProps(body, node) {
    if (!node) { body.innerHTML = ""; return; }
    const ct = comp(node.type_id); body.innerHTML = "";
    deleteButton(body, "Delete this part");
    const owner = (design.groups || []).find(g => (g.node_ids || []).includes(node.id));
    if (owner && !readonly) {
      const sb = document.createElement("button"); sb.className = "tb"; sb.style = "width:100%;margin-bottom:10px";
      sb.textContent = `Select its box “${owner.label || "box"}”`; sb.onclick = () => selectGroup(owner.id);
      body.appendChild(sb);
    }
    body.appendChild(fieldText("Label", node.label, (v, errEl) => {
      if (v.length < 1 || v.length > LABEL_MAX) { errEl.textContent = `Label must be 1–${LABEL_MAX} characters.`; return false; } // Req 1.8
      node.label = v; render(); emitChange(); return true;
    }));
    body.appendChild(fieldColor("Colour", node.color || "#64748b", v => { node.color = v; render(); emitChange(); }));
    if (node.info && node.info.length) body.appendChild(infoLines(node.info, node.id));
    renderCode(body, node.code, node.code_title, node.id);
    if (LAYOUT) return;
    body.appendChild(fieldNumber("Multiplicity (×N)", node.multiplicity || 1, (v, errEl) => {
      if (!Number.isInteger(v) || v < 1) { errEl.textContent = "Must be a positive integer."; return false; } // Req 16.4
      node.multiplicity = v; render(); emitChange(); return true;
    }));
    if (node.container && node.container.rl) renderBoxProps(body, node);
    if (runResults[node.id]) renderResults(body, runResults[node.id]);
    if (ct.params && ct.params.length) renderParams(body, node, ct);
    renderSeeds(body, node);
    const need = missingRequired(node);
    if (need.length) {
      const w = document.createElement("div"); w.className = "need-box";
      w.innerHTML = "<b>Still needs:</b> " + need.map(p => escapeHtml(p.label || p.name.replace(/^in_/, "")) + ` <span class="muted">(${p.port_type})</span>`).join(", ")
        + `<div class="muted">Click <b>What's missing</b> for components that can fill these.</div>`;
      body.appendChild(w);
    }
    // text style
    body.appendChild(sectionLabel("Text style"));
    const ts = node.text_style || { size: 12 };
    body.appendChild(fieldNumber("Font size", ts.size || 12, (v, errEl) => {
      if (!Number.isInteger(v) || v < FONT_MIN || v > FONT_MAX) { errEl.textContent = `Size ${FONT_MIN}–${FONT_MAX}.`; return false; } // Req 19.6
      node.text_style = { ...(node.text_style || {}), size: v }; render(); emitChange(); return true;
    }));
    // container: sketch of how the interior parts wire together, then editable slots
    if (ct.is_container && node.container && !node.container.rl) { renderInteriorSketch(body, ct, node); renderSlots(body, node, ct); }
    // add a side detail callout attached to this component
    const cbtn = document.createElement("button");
    cbtn.className = "tb"; cbtn.style = "margin-top:8px"; cbtn.textContent = "+ Add callout";
    cbtn.onclick = () => addCallout(node.id);
    body.appendChild(cbtn);
    // data transformation example — how data changes through this component
    renderDataExample(body, node.type_id, node);
    // learning description (Req 20.4 / 4)
    body.appendChild(sectionLabel("About"));
    const d = document.createElement("div"); d.className = "desc"; d.textContent = ct.description || "No description available."; body.appendChild(d);
    {
      const lb = document.createElement("button"); lb.className = "tb primary"; lb.style = "margin:8px 0;width:100%";
      lb.textContent = "Open the full lesson (formula, pieces, where it sits)";
      lb.onclick = () => post({ type: "request_teach", type_id: ct.id });
      body.appendChild(lb);
    }
    if (ct.teach) renderLesson(body, ct.teach);
    if (ct.related && ct.related.length) {
      const rel = document.createElement("div"); rel.className = "related";
      rel.innerHTML = "<span class='muted'>Related: </span>";
      ct.related.forEach(rid => { const a = document.createElement("a"); a.textContent = comp(rid) ? comp(rid).display_name : rid; rel.appendChild(a); });
      body.appendChild(rel);
    }
  }
  // Hyperparameters: each field shows its hint and where the default comes from.
  // A value outside the hard min/max is refused; outside the usual range it is
  // kept but flagged, because researchers try odd values on purpose.
  function renderBoxProps(body, node) {
    const rows = boxRows(node);
    const bspec = catalog.containers[node.type_id] || {};
    body.appendChild(sectionLabel(comp(node.type_id).method ? "Inside this trainer (one GPU job)" : "Inside this part"));
    if (!node.container.expanded) {
      const b = document.createElement("button"); b.className = "tb"; b.style = "width:100%;margin-bottom:6px";
      b.textContent = "▸ Show the box on the canvas"; b.onclick = () => { openBox(node, true); render(); emitChange(); renderProps(); };
      body.appendChild(b);
    }
    const live = node.type_id === "trajectory_reward" && window.RLScore ? (window.RLScore.breakdown(design.nodes, comp) || {}).stages : null;
    rows.forEach(r => {
      const card = document.createElement("div");
      card.className = "slot-card" + (r.active ? "" : " off") + (focusSlot && focusSlot.node === node.id && focusSlot.ref === r.ref ? " on" : "");
      card.innerHTML = `<div class="slot-head"><img src="${ICONS}/${r.tid}.svg" alt=""><b>${escapeHtml(r.name)}</b><span class="slot-role ${r.active ? r.role : "off"}">${r.active ? ROLE_TXT[r.role] : (r.ext ? "replaced" : "not loaded")}</span></div><div class="slot-why">${escapeHtml(r.why)}</div>${live && live[r.ref] && r.ref !== "steps" ? `<div class="slot-live">${escapeHtml(live[r.ref])}</div>` : ""}`;
      // The per-turn terms: the ones in use, and an Add button for each one this design is missing.
      if (live && r.ref === "steps") {
        const b = window.RLScore.breakdown(design.nodes, comp), TYPE = { steps: "step_reward", shaping: "reward_shaping", rules: "agent_constitution" };
        const row = document.createElement("div"); row.className = "slot-live terms";
        b.terms.filter(t => t.key !== "outcome").forEach(t => {
          if (t.present) { const sp = document.createElement("span"); sp.className = "term on"; sp.textContent = t.name.replace(/ \(.*\)$/, ""); row.appendChild(sp); return; }
          const add = document.createElement("button"); add.className = "term add"; add.textContent = `+ ${t.name.replace(/ \(.*\)$/, "")}`;
          add.title = `Add ${(comp(TYPE[t.key]) || {}).display_name || t.part} and connect it to this part`;
          if (readonly) add.disabled = true;
          add.onclick = (ev) => {
            ev.stopPropagation();
            const n = createNode(TYPE[t.key], node.x - NODE_W - 60, node.y + cardH(node) + 40); if (!n) return;
            const ok = connectExplicit(n.id, node.id, "in_rewards");
            placeNear(n); render(); emitChange(); renderProps();
            toast(ok ? `Added ${nodeName(n.id)} and connected it to ${nodeName(node.id)}.` : `Added ${nodeName(n.id)}; connect it to ${nodeName(node.id)}.`, ok ? "ok" : "warn");
          };
          row.appendChild(add);
        });
        card.appendChild(row);
      }
      if ((r.allowed || []).length > 1 && !r.ext && !readonly) {
        const sel = document.createElement("select");
        r.allowed.forEach(t => { const o = document.createElement("option"); o.value = t; o.textContent = (comp(t) || {}).display_name || t; sel.appendChild(o); });
        sel.value = r.tid; sel.onchange = () => { focusSlot = { node: node.id, ref: r.ref }; replaceSlot(node, r.ref, sel.value); };
        const lab = document.createElement("label"); lab.className = "slot-swap"; lab.textContent = "Use instead: "; lab.appendChild(sel); card.appendChild(lab);
      }
      const sct = comp(r.tid);
      ((sct && sct.params) || []).filter(p => !r.show || r.show.includes(p.key)).forEach(p => {
        const f = document.createElement("label"); f.className = "slot-param"; f.textContent = p.label + " ";
        let inp;
        const sdv = savedSlotValue(node, r.ref, r.tid, p);
        if (p.type === "select") { inp = document.createElement("select"); p.options.forEach(o => { const op = document.createElement("option"); op.value = o; op.textContent = o + (o === sdv ? " (default)" : ""); inp.appendChild(op); }); }
        else if (p.type === "bool") { inp = document.createElement("input"); inp.type = "checkbox"; }
        else { inp = document.createElement("input"); inp.type = p.type === "text" ? "text" : "number"; inp.step = "any"; }
        const cur = r.params[p.key] ?? p.default;
        if (p.type === "bool") inp.checked = !!cur; else inp.value = cur;
        inp.onchange = () => {
          let v = p.type === "bool" ? inp.checked : (p.type === "select" || p.type === "text" ? inp.value : Number(inp.value));
          if ((p.type === "number" || p.type === "int") && (!Number.isFinite(v) || (p.min != null && v < p.min) || (p.max != null && v > p.max))) { inp.value = cur; toast(`Allowed range is ${p.min}–${p.max}.`, "warn"); return; }
          node.container.params[r.ref] = { ...(node.container.params[r.ref] || {}), [p.key]: v }; emitChange();
        };
        f.appendChild(inp);
        if (p.type !== "select") { const d = document.createElement("span"); d.className = "muted"; d.style = "font-size:10px;margin-left:4px"; d.textContent = `default ${sdv}`; f.appendChild(d); }
        if (p.src === "trl" || p.src === "verl") { const s = document.createElement("span"); s.className = "src trl"; s.textContent = p.src === "trl" ? "TRL" : "veRL"; f.appendChild(s); }
        card.appendChild(f);
      });
      card.onclick = (ev) => { if (ev.target.closest("select,input")) return; focusSlot = { node: node.id, ref: r.ref }; render(); renderProps(); };
      body.appendChild(card);
    });
    const tip = document.createElement("p"); tip.className = "muted"; tip.style = "font-size:11px";
    tip.textContent = "Swap a slot with “Use instead”, or drop a part from the palette onto its row in the open box. Wiring a part into the trainer's matching input from outside also replaces the slot.";
    body.appendChild(tip);
  }
  function renderParams(body, node, ct) {
    body.appendChild(sectionLabel("Hyperparameters"));
    node.params = node.params || {};
    ct.params.forEach(p => {
      if (!(p.key in node.params)) node.params[p.key] = p.default;
      const f = wrapField(p.label);
      f.classList.add("param");
      let input;
      if (p.type === "select") {
        input = document.createElement("select");
        const dv = savedValue(node, p.key, p);
        p.options.forEach(o => { const op = document.createElement("option"); op.value = o; op.textContent = o + (o === dv ? " (default)" : ""); input.appendChild(op); });
        input.value = node.params[p.key];
      } else if (p.type === "bool") {
        input = document.createElement("input"); input.type = "checkbox"; input.checked = !!node.params[p.key];
      } else {
        input = document.createElement("input"); input.type = (p.type === "text") ? "text" : "number";
        if (p.type === "int") input.step = "1"; else if (p.step) input.step = String(p.step); else if (p.type === "number") input.step = "any";
        const v0 = node.params[p.key];
        input.value = (typeof v0 === "number" && v0 !== 0 && Math.abs(v0) < 1e-3) ? v0.toExponential() : v0;
      }
      const meta = document.createElement("div"); meta.className = "param-meta";
      const src = p.src === "trl" ? '<span class="src trl" title="Default checked against the TRL documentation">TRL default</span>'
        : p.src === "verl" ? '<span class="src trl" title="Default from the veRL DAPO recipe">veRL default</span>'
        : p.src === "spin" ? '<span class="src trl" title="Default from the official SPIN code (configs/config.yaml)">SPIN paper</span>'
        : p.src === "modpo" ? '<span class="src trl" title="Default from the official MODPO code">MODPO paper</span>'
        : '<span class="src typ" title="A common starting point, not a library default">typical</span>';
      const fmt = (x) => (typeof x === "number" && x !== 0 && Math.abs(x) < 1e-3) ? x.toExponential() : String(x);
      const range = p.rec ? ` usual ${fmt(p.rec[0])}–${fmt(p.rec[1])}` : "";
      const dv = savedValue(node, p.key, p), fromRecipe = node.saved && JSON.stringify(dv) !== JSON.stringify(p.default);
      meta.innerHTML = fromRecipe
        ? `<span class="src rec" title="The value ${escapeHtml(node.saved.from)} was saved with; the ${p.src === "trl" ? "TRL" : "usual"} default is ${escapeHtml(fmt(p.default))}">recipe</span><span class="muted">default ${escapeHtml(fmt(dv))}${range}</span>`
        : `${src}<span class="muted">default ${escapeHtml(fmt(p.default))}${range}</span>`;
      const hint = document.createElement("div"); hint.className = "param-hint"; hint.textContent = p.hint || "";
      // What the chosen option does, with its formula, updated as the choice changes.
      const expl = document.createElement("div"); expl.className = "param-explain";
      const showExpl = (v) => { const t = p.explain && (p.explain[String(v)] || p.explain["*"]); expl.textContent = t || ""; expl.hidden = !t; };
      showExpl(node.params[p.key]);
      const warn = document.createElement("div"); warn.className = "param-warn";
      const check = (v) => {
        warn.textContent = "";
        if (p.rec && (p.type === "number" || p.type === "int") && (v < p.rec[0] || v > p.rec[1])) warn.textContent = `Outside the usual range (${p.rec[0]}–${p.rec[1]}). Validate will flag it.`;
      };
      check(Number(node.params[p.key]));
      input.addEventListener("change", () => {
        let v;
        if (p.type === "bool") v = input.checked;
        else if (p.type === "select" || p.type === "text") v = input.value;
        else {
          v = Number(input.value);
          if (!Number.isFinite(v) || (p.type === "int" && !Number.isInteger(v))) { warn.textContent = p.type === "int" ? "Must be a whole number." : "Must be a number."; input.value = node.params[p.key]; return; }
          if ((p.min != null && v < p.min) || (p.max != null && v > p.max)) { warn.textContent = `Allowed range is ${p.min}–${p.max}.`; input.value = node.params[p.key]; return; }
        }
        node.params[p.key] = v; check(Number(v)); showExpl(v); render(); emitChange();
        if (node.type_id === "trajectory_reward") renderProps();   // the box rows show the live values
        post({ type: "param_changed", node_id: node.id, key: p.key, value: v });
      });
      f.appendChild(input); f.appendChild(meta); if (p.hint) f.appendChild(hint); f.appendChild(expl); f.appendChild(warn);
      body.appendChild(f);
    });
  }
  function renderLesson(body, t) {
    const box = document.createElement("div"); box.className = "lesson";
    let h = "";
    if (t.what) h += `<div class="ls-row"><span class="ls-k">How it works</span>${escapeHtml(t.what)}</div>`;
    if (t.when) h += `<div class="ls-row"><span class="ls-k">Use it when</span>${escapeHtml(t.when)}</div>`;
    if (t.math) h += `<div class="ls-row"><span class="ls-k">The math</span><code class="ls-math">${escapeHtml(t.math)}</code></div>`;
    if (t.pitfalls && t.pitfalls.length) h += `<div class="ls-row"><span class="ls-k">Watch out</span><ul>${t.pitfalls.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>`;
    if (t.papers && t.papers.length) h += `<div class="ls-row"><span class="ls-k">Read</span>${t.papers.map(escapeHtml).join("; ")}</div>`;
    box.innerHTML = h; body.appendChild(box);
  }
  function renderSlots(body, node, ct) {
    body.appendChild(sectionLabel("Interior slots"));
    const spec = catalog.containers[ct.id];
    (spec.slots || []).forEach(sl => {
      const row = document.createElement("div"); row.className = "slot-row";
      const span = document.createElement("span"); span.textContent = sl.name;
      const sel = document.createElement("select");
      sl.allowed_types.forEach(t => { const o = document.createElement("option"); o.value = t; o.textContent = comp(t) ? comp(t).display_name : t; sel.appendChild(o); });
      sel.value = node.container.slots[sl.name] || sl.allowed_types[0];
      sel.onchange = () => {
        if (!sl.allowed_types.includes(sel.value)) { toast("Type not permitted for this slot.", "error"); return; } // Req 15.6
        node.container.slots[sl.name] = sel.value; emitChange();
      };
      row.appendChild(span); row.appendChild(sel); body.appendChild(row);
    });
  }
  // Deterministic mini "sketch" of a container's interior: draws the interior
  // components as boxes and their wiring (from the catalog's children + edges)
  // as arrows, so clicking a composite like MoE shows how its parts connect.
  function renderInteriorSketch(body, ct, node) {
    const spec = catalog.containers[ct.id];
    if (!spec || !(spec.children || []).length) return;
    const slots = (node.container && node.container.slots) || {};
    const kids = spec.children.map(ch => {
      const tid = slots[ch.ref] || ch.type_id;
      const c = comp(tid);
      return { ref: ch.ref, dx: ch.dx || 0, dy: ch.dy || 0,
        name: c ? c.display_name : tid,
        color: c ? (CATEGORY_COLORS[c.category] || "#94a3b8") : "#94a3b8" };
    });
    body.appendChild(sectionLabel("Inside — how it connects"));
    const NS = "http://www.w3.org/2000/svg";
    const W = 260, BW = 78, BH = 26, PAD = 12;
    const dxs = kids.map(k => k.dx), dys = kids.map(k => k.dy);
    const minDx = Math.min(...dxs), maxDx = Math.max(...dxs);
    const spanX = (maxDx - minDx) || 1;
    const levels = [...new Set(dys)].sort((a, b) => a - b);
    const rowH = 54, availW = W - BW - PAD * 2;
    const H = PAD * 2 + Math.max(1, levels.length) * rowH - (rowH - BH);
    kids.forEach(k => {
      k.px = spanX > 0 ? PAD + (k.dx - minDx) / spanX * availW : (W - BW) / 2;
      k.py = PAD + levels.indexOf(k.dy) * rowH;
      k.cx = k.px + BW / 2; k.cy = k.py + BH / 2;
    });
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("class", "mini-sketch");
    s.setAttribute("viewBox", `0 0 ${W} ${H}`); s.setAttribute("width", "100%");
    const defs = document.createElementNS(NS, "defs");
    defs.innerHTML = `<marker id="msk-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="#94a3b8"/></marker>`;
    s.appendChild(defs);
    const byRef = {}; kids.forEach(k => byRef[k.ref] = k);
    // edges first (behind boxes)
    (spec.edges || []).forEach(e => {
      const a = byRef[e.from], b = byRef[e.to]; if (!a || !b) return;
      const dxv = b.cx - a.cx, dyv = b.cy - a.cy, len = Math.hypot(dxv, dyv) || 1;
      const ux = dxv / len, uy = dyv / len, off = 16;
      const x1 = a.cx + ux * off, y1 = a.cy + uy * off, x2 = b.cx - ux * off, y2 = b.cy - uy * off;
      if (e.to_port === "in_skip") {
        // Residual/skip: bow to the side so it reads as a bypass, not a straight line.
        const bx = Math.max(a.cx, b.cx) + Math.max(28, BW * 0.5);
        const p = document.createElementNS(NS, "path");
        p.setAttribute("d", `M${x1},${y1} C${bx},${y1} ${bx},${y2} ${x2},${y2}`);
        p.setAttribute("class", "msk-edge msk-skip"); p.setAttribute("marker-end", "url(#msk-arrow)");
        s.appendChild(p);
      } else {
        const ln = document.createElementNS(NS, "line");
        ln.setAttribute("x1", x1); ln.setAttribute("y1", y1); ln.setAttribute("x2", x2); ln.setAttribute("y2", y2);
        ln.setAttribute("class", "msk-edge"); ln.setAttribute("marker-end", "url(#msk-arrow)");
        s.appendChild(ln);
      }
    });
    // boxes on top
    kids.forEach(k => {
      const r = document.createElementNS(NS, "rect");
      r.setAttribute("x", k.px); r.setAttribute("y", k.py); r.setAttribute("width", BW); r.setAttribute("height", BH);
      r.setAttribute("rx", 6); r.setAttribute("class", "msk-box");
      s.appendChild(r);
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", k.px + 9); dot.setAttribute("cy", k.cy); dot.setAttribute("r", 3.5); dot.setAttribute("fill", k.color);
      s.appendChild(dot);
      const t = document.createElementNS(NS, "text");
      t.setAttribute("x", k.px + 17); t.setAttribute("y", k.cy + 3); t.setAttribute("class", "msk-txt");
      t.textContent = fit(k.name, 12);
      s.appendChild(t);
    });
    const wrap = document.createElement("div"); wrap.className = "mini-sketch-wrap";
    wrap.appendChild(s); body.appendChild(wrap);
  }
  function renderEdgeProps(body, e) {
    if (!e) { body.innerHTML = ""; return; }
    body.innerHTML = ""; e.style = e.style || { ...FLOW_STYLE[e.flow_type || "data"], weight: 2 };
    // What the line means, in words: its two ends, its description and where it is made.
    if (e.title || e.note || e.why || e.used) {
      const box = document.createElement("div"); box.className = "node-info";
      box.innerHTML = `<div><b>${escapeHtml(nodeName(e.source.node))} → ${escapeHtml(nodeName(e.target.node))}</b></div>`
        + (e.title ? `<div>${escapeHtml(e.title)}</div>` : "") + (e.why ? `<div style="margin-top:4px"><b>Why:</b> ${escapeHtml(e.why)}</div>` : "") + (e.used ? `<div style="margin-top:4px"><b>When it is used:</b> ${escapeHtml(e.used)}</div>` : "") + (e.note ? `<div class="muted" style="margin-top:4px">${escapeHtml(e.note)}</div>` : "");
      body.appendChild(box);
    }
    {
      const tb = document.createElement("button"); tb.className = "tb" + (e.tagged ? "" : " primary"); tb.style = "width:100%;margin-bottom:6px";
      tb.textContent = e.tagged ? "Show as a full line again" : "Tag line (cut it into two numbered ends)";
      tb.title = "A tagged line shows only a short stub at each end with the same numbered circle. Hover a circle for a second to see the whole line.";
      tb.onclick = () => { if (e.tagged) delete e.tagged; else e.tagged = true; render(); renderProps(); emitChange(); };
      body.appendChild(tb);
    }
    deleteButton(body, "Delete this connection");
    // Flow type — "feedback"/"residual" render as bowed loops (send + receive).
    body.appendChild(fieldSelect("Flow type", ["data", "control", "cached", "residual", "feedback"], e.flow_type || "data", v => {
      e.flow_type = v;
      const w = (e.style && e.style.weight) || 2;
      e.style = { ...FLOW_STYLE[v], weight: w }; // adopt the flow's pattern/shape/color
      render(); emitChange();
    }));
    body.appendChild(fieldSelect("Line pattern", ["solid", "dashed", "dotted"], e.style.pattern, v => { e.style.pattern = v; e.user_styled = true; render(); emitChange(); }));
    body.appendChild(fieldSelect("Path shape", ["orthogonal", "curved"], e.style.shape, v => { e.style.shape = v; e.user_styled = true; render(); emitChange(); }));
    // Re-anchor either end to a different side (outputs: right/bottom, inputs: left/top).
    const SIDES = ["automatic", "right", "left", "top", "bottom"];
    body.appendChild(fieldSelect("Start side (leaves the part from)", SIDES, e.source.side_user ? e.source.side : "automatic", v => {
      if (v === "automatic") { delete e.source.side_user; delete e.source.along; } else { e.source.side = v; e.source.side_user = true; }
      render(); emitChange(); }));
    body.appendChild(fieldSelect("End side (enters the part from)", SIDES, e.target.side_user ? e.target.side : "automatic", v => {
      if (v === "automatic") { delete e.target.side_user; delete e.target.along; } else { e.target.side = v; e.target.side_user = true; }
      render(); emitChange(); }));
    const sideTip = document.createElement("p"); sideTip.className = "muted"; sideTip.style = "font-size:11px";
    sideTip.textContent = "Or drag the round end of the selected line to another side of its part.";
    body.appendChild(sideTip);
    body.appendChild(fieldNumber("Weight", e.style.weight || 2, (v, errEl) => { if (!(v >= 1 && v <= 8)) { errEl.textContent = "1–8"; return false; } e.style.weight = v; render(); emitChange(); return true; }));
    body.appendChild(fieldColor("Color", e.style.color || "#94a3b8", v => { e.style.color = v; render(); emitChange(); }));
    body.appendChild(fieldText("Label", e.label || "", (v, errEl) => { if (v.length > LABEL_MAX) { errEl.textContent = "Too long"; return false; } e.label = v; render(); emitChange(); return true; }));
    const wps = edgeWaypoints(e);
    if (wps.length) {
      const reset = document.createElement("button");
      reset.className = "tb"; reset.textContent = `Reset routing (${wps.length} break point${wps.length > 1 ? "s" : ""})`;
      reset.onclick = () => { e.waypoints = []; delete e.waypoint; render(); emitChange(); };
      body.appendChild(reset);
    }
    const hint = document.createElement("p"); hint.className = "muted";
    hint.style = "font-size:11px;margin-top:8px";
    hint.textContent = "Tip: double-click the line to add a break point anywhere; drag a dot to move it; double-click a dot to remove it.";
    body.appendChild(hint);
  }
  // ---- how an agent run's one score is made, from the parts on the canvas and their settings ----
  function renderScoreBreakdown(body) {
    const b = window.RLScore && window.RLScore.breakdown(design.nodes, comp); if (!b) return;
    if (!$("score-box")) body.appendChild(sectionLabel("How the run's score is made"));
    const old = $("score-box"); if (old) old.remove();
    const box = document.createElement("div"); box.className = "score-box"; box.id = "score-box";
    box.innerHTML = `<div class="score-final">${escapeHtml(b.final)}</div>`
      + b.terms.map(t => `<div class="score-term${t.present ? "" : " off"}"><div class="score-head"><b>${escapeHtml(t.name)}</b><span class="score-w">weight ${escapeHtml(String(t.weight))}</span></div>`
        + `<div class="muted">from ${escapeHtml(t.part)}${t.present ? "" : " (not on the canvas)"}</div><div>${escapeHtml(t.what)}</div>`
        + (t.note ? `<div class="score-note">${escapeHtml(t.note)}</div>` : "") + `</div>`).join("")
      + b.notes.map(n => `<div class="score-after">${escapeHtml(n)}</div>`).join("")
      + `<div class="muted" style="font-size:11px;margin-top:6px">This is what the kit's trainer computes for every try. Change a setting here or on the parts that feed this one, and this updates.</div>`;
    body.appendChild(box);
  }
  // ---- seed datasets: real public datasets that fit this part, ranked by what is on the canvas ----
  // A dataset scores 1 for fitting this part, plus 3 for each part on the canvas it was picked for
  // (GRPO trainer, answer checker, safety evaluation...). Test sets are never offered on a part
  // that trains, so they cannot leak into training.
  const TRAINING_DATA = new Set(["prompt_dataset", "sft_dataset", "preference_dataset", "binary_feedback_dataset"]);
  const ROLE_TEXT = { train: "training", heldout: "test set · never train", redteam: "red-teaming", gym: "gym" };
  function seedValueKey(node) {
    const ct = comp(node.type_id) || {};
    return ["dataset", "source", "name"].find(k => (ct.params || []).some(p => p.key === k));
  }
  function seedValue(sd, key) { return sd.value || (key === "name" && sd.kind === "gym" ? sd.id : (sd.hf || sd.repo || sd.id)); }
  const cur = (node) => { const k = seedValueKey(node); return k ? String((node.params || {})[k] || "") : ""; };   // the part's dataset value; a matching seed goes first
  function rankSeeds(node) {
    const present = new Map(); design.nodes.forEach(n => { if (n.id !== node.id) present.set(n.type_id, n); });
    return (catalog.seeds || []).filter(sd => (sd.icons || []).includes(node.type_id) && !(sd.role === "heldout" && TRAINING_DATA.has(node.type_id)))
      .map((sd, i) => {
        const fits = (sd.boost || []).filter(t => present.has(t));
        return { sd, i, fits, score: 1 + 3 * fits.length + (sd.sample ? 0.5 : 0) };
      }).sort((a, b) => ((b.sd.value && b.sd.value === cur(node)) - (a.sd.value && a.sd.value === cur(node))) || b.score - a.score || a.i - b.i);
  }
  function renderSeeds(body, node) {
    const ranked = rankSeeds(node);
    const key = seedValueKey(node), cur = key ? String((node.params || {})[key] || "") : "";
    // The part's own file, from your Project Code: shown first, read from your project folder, never copied here.
    const own = /\.(jsonl|json|csv|parquet)$/i.test(cur) && !/^s3:/.test(cur) && !ranked.some(x => x.sd.value === cur) ? cur : "";
    if (!ranked.length && !own) return;
    body.appendChild(sectionLabel("Seed datasets for this part"));
    const hint = document.createElement("p"); hint.className = "muted"; hint.style = "font-size:11px;margin:0 0 6px";
    hint.textContent = "Real public datasets, best fit first for what is on your canvas. Rows shows a sample kept in this repo; Use it puts the dataset in this part; Ask opens the tutor on it.";
    body.appendChild(hint);
    const list = document.createElement("div"); list.className = "seed-list";
    let showAll = false;
    const draw = () => {
      list.innerHTML = "";
      if (own) {
        const row = document.createElement("div"); row.className = "seed-row in-use";
        row.innerHTML = `<div class="seed-top"><b>${escapeHtml(own)}</b><span class="seed-tag use">in use</span></div>
          <div class="seed-meta"><span class="seed-tag own">your data</span> from your Project Code</div>
          <div class="seed-what">This part reads this file from your project folder. Its rows are read from your computer and never copied into the canvas repository.</div>`;
        const acts = document.createElement("div"); acts.className = "seed-acts";
        [["Rows", "Look at the file's rows (needs the project folder set in Deploy, step 2)", () => post({ type: "own_view", path: own, part: node.type_id })],
         ["Ask", "Ask the tutor to explain this file with its rows", () => post({ type: "own_ask", path: own, part: node.type_id })]]
          .forEach(([l, t, f]) => { const b = document.createElement("button"); b.className = "tb"; b.textContent = l; b.title = t; b.onclick = f; acts.appendChild(b); });
        row.appendChild(acts); list.appendChild(row);
      }
      (showAll ? ranked : ranked.slice(0, 5)).forEach(({ sd, fits }) => {
        const inUse = key && cur && (cur === seedValue(sd, key) || cur === sd.hf);
        const row = document.createElement("div"); row.className = "seed-row" + (inUse ? " in-use" : "");
        const why = fits.length ? `Fits the ${fits.slice(0, 2).map(t => comp(t) ? comp(t).display_name : t).join(" and ")} on your canvas.` : "";
        const size = sd.rows_total ? `${Number(sd.rows_total).toLocaleString()} rows` : sd.kind === "gym" ? "runs in containers" : "";
        row.innerHTML = `<div class="seed-top"><b>${escapeHtml(sd.title)}</b>${inUse ? '<span class="seed-tag use">in use</span>' : ""}</div>
          <div class="seed-meta"><span class="seed-tag ${escapeHtml(sd.role)}">${escapeHtml(ROLE_TEXT[sd.role] || sd.role)}</span> ${escapeHtml(sd.license || "")}${size ? " · " + escapeHtml(size) : ""}</div>
          <div class="seed-what">${escapeHtml(sd.what || "")}${why ? ` <span class="seed-why">${escapeHtml(why)}</span>` : ""}</div>`;
        const acts = document.createElement("div"); acts.className = "seed-acts";
        const btn = (label, title, fn) => { const b = document.createElement("button"); b.className = "tb"; b.textContent = label; b.title = title; b.onclick = fn; acts.appendChild(b); };
        if (sd.sample) btn("Show samples", "Read 3 examples, one card each", () => post({ type: "seed_cards", id: sd.id }));
        btn(sd.sample ? `Rows (${sd.sample_rows})` : "About", sd.sample ? "Look at the sample rows and what each column means" : (sd.no_copy_reason || "What this dataset is"), () => post({ type: "seed_view", id: sd.id }));
        if (key && !readonly && !inUse) btn("Use it", `Set ${((comp(node.type_id).params || []).find(p => p.key === key) || {}).label || key} to ${seedValue(sd, key)}`, () => {
          node.params = node.params || {}; node.params[key] = seedValue(sd, key);
          render(); renderProps(); emitChange(); toast(`${nodeName(node.id)} now uses ${sd.title}.`, "ok");
        });
        btn("Ask", "Ask the tutor to explain this dataset with its rows", () => post({ type: "seed_ask", id: sd.id, part: node.type_id }));
        row.appendChild(acts); list.appendChild(row);
      });
      if (ranked.length > 5) {
        const more = document.createElement("button"); more.className = "tb"; more.style = "width:100%";
        more.textContent = showAll ? "Show fewer" : `Show all ${ranked.length}`; more.onclick = () => { showAll = !showAll; draw(); };
        list.appendChild(more);
      }
    };
    draw(); body.appendChild(list);
  }
  // "Data example": show how data changes as it passes through this component.
  // A data part's example is two real rows of the dataset it uses, or of its best-fitting seed dataset.
  const sampleCache = {};
  function renderRowSamples(body, node) {
    const ranked = rankSeeds(node).filter(x => x.sd.sample); if (!ranked.length) return false;
    const key = seedValueKey(node), cur = key ? String((node.params || {})[key] || "") : "";
    const pick = (ranked.find(x => cur && (x.sd.hf === cur || x.sd.id === cur)) || ranked[0]).sd;
    body.appendChild(sectionLabel("Data example"));
    const box = document.createElement("div"); box.className = "data-ex";
    box.innerHTML = `<div class="dx-note">Two rows of ${escapeHtml(pick.title)}${pick.hf === cur ? ", the dataset this part uses" : ", the best fit for this part"}:</div><div class="muted">loading…</div>`;
    body.appendChild(box);
    let show = (rows) => {
      const clip = (v) => { const t = typeof v === "string" ? v : JSON.stringify(v); return t.length > 220 ? t.slice(0, 218) + "…" : t; };
      box.innerHTML = `<div class="dx-note">Two rows of ${escapeHtml(pick.title)}${pick.hf === cur ? ", the dataset this part uses" : ", the best fit for this part"}:</div>`
        + rows.slice(0, 2).map((r, i) => `<div class="dx-sample"><div class="dx-k">row ${i + 1}</div>${Object.entries(r).slice(0, 4).map(([k, v]) => `<div><span class="dx-k">${escapeHtml(k)}</span> <span class="dx-v">${escapeHtml(clip(v))}</span></div>`).join("")}</div>`).join("");
    };
    const more = document.createElement("button"); more.className = "tb"; more.style = "margin-top:6px"; more.textContent = "Show sample data";
    more.title = "Read 3 examples in a window, one card each"; more.onclick = () => post({ type: "seed_cards", id: pick.id });
    const show0 = show; show = (rows) => { show0(rows); box.appendChild(more); };
    if (sampleCache[pick.id]) show(sampleCache[pick.id]);
    else fetch("../seed-data/" + pick.sample).then(r => r.text()).then(t => { sampleCache[pick.id] = t.split("\n").filter(Boolean).slice(0, 2).map(l => JSON.parse(l)); show(sampleCache[pick.id]); }).catch(() => box.remove());
    return true;
  }
  function renderDataExample(body, typeId, node) {
    const ct = comp(typeId); if (!ct) return;
    if (node && renderRowSamples(body, node)) return;
    const ex = (catalog.examples || {})[typeId];
    body.appendChild(sectionLabel("Data example"));
    const box = document.createElement("div"); box.className = "data-ex";
    if (ex) {
      box.innerHTML =
        `<div class="dx-row"><span class="dx-k">in</span><span class="dx-v">${escapeHtml(ex.in)}</span></div>`
        + `<div class="dx-arrow">↓</div>`
        + `<div class="dx-row"><span class="dx-k">out</span><span class="dx-v">${escapeHtml(ex.out)}</span></div>`
        + (ex.note ? `<div class="dx-note">${escapeHtml(ex.note)}</div>` : "");
    } else {
      // schematic fallback derived from the component's ports
      const inT = (ct.ports || []).filter(p => p.direction === "in").map(p => p.port_type);
      const outT = (ct.ports || []).filter(p => p.direction === "out").map(p => p.port_type);
      box.innerHTML =
        `<div class="dx-row"><span class="dx-k">in</span><span class="dx-v">${inT.join(", ") || "—"}</span></div>`
        + `<div class="dx-arrow">↓</div>`
        + `<div class="dx-row"><span class="dx-k">out</span><span class="dx-v">${outT.join(", ") || "—"}</span></div>`
        + `<div class="dx-note">Transforms ${inT.join(", ") || "input"} into ${outT.join(", ") || "output"}.</div>`;
    }
    body.appendChild(box);
  }
  function escapeHtml(s) { return String(s == null ? "" : s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }

  function sectionLabel(t) { const d = document.createElement("div"); d.style = "color:var(--accent);font-weight:600;margin:12px 0 6px;font-size:11px"; d.textContent = t; return d; }
  function fieldText(label, val, onChange) { return genField(label, "text", val, onChange); }
  function fieldNumber(label, val, onChange) { return genField(label, "number", val, onChange, true); }
  function fieldColor(label, val, onChange) { const f = wrapField(label); const i = document.createElement("input"); i.type = "color"; i.value = val; i.oninput = () => onChange(i.value); f.appendChild(i); return f; }
  function fieldSelect(label, opts, val, onChange) { const f = wrapField(label); const s = document.createElement("select"); opts.forEach(o => { const op = document.createElement("option"); op.value = o; op.textContent = o; s.appendChild(op); }); s.value = val; s.onchange = () => onChange(s.value); f.appendChild(s); return f; }
  function wrapField(label) { const f = document.createElement("div"); f.className = "field"; const l = document.createElement("label"); l.textContent = label; f.appendChild(l); return f; }
  function genField(label, type, val, onChange, isNum) {
    const f = wrapField(label); const i = document.createElement("input"); i.type = type; i.value = val;
    const err = document.createElement("div"); err.className = "err";
    i.addEventListener("change", () => { err.textContent = ""; const v = isNum ? Number(i.value) : i.value; const ok = onChange(v, err); if (!ok) i.value = val; else val = i.value; });
    f.appendChild(i); f.appendChild(err); return f;
  }

  // ---- toolbar + panels (Task 15/20) ----
  function wireToolbar() {
    document.querySelectorAll("#toolbar .tb").forEach(b => {
      b.addEventListener("click", () => {
        const act = b.dataset.act;
        if (act === "guide") requestGuide();
        else if (act === "suggest") post({ type: "request_suggest", design_id: design.design_id, graph: serialize() });
        else if (act === "missing") post({ type: "request_missing", design_id: design.design_id, graph: serialize() });
        else if (act === "validate") post({ type: "request_validate", design_id: design.design_id, graph: serialize() });
        else if (act === "explain") { toast("Reviewing your design…", "ok"); post({ type: "request_explain", design_id: design.design_id, graph: serialize() }); }
        else if (act === "autolayout") { if (LAYOUT) post({ type: "auto_layout" }); else autoLayout(); }
        else if (act === "tag-all") {
          const drawnEdges = design.edges.filter(e => !e.hidden);
          const all = drawnEdges.length && drawnEdges.every(e => e.tagged);
          drawnEdges.forEach(e => { if (all) delete e.tagged; else e.tagged = true; });
          render(); renderProps(); emitChange();
          toast(all ? "Every line is drawn in full again." : `Tagged ${drawnEdges.length} lines. Hover a number for a second to see its line; select a line to draw it in full.`, "ok");
        }
        else if (act === "undo") undo();
        else if (act === "redo") redo();
        else if (act === "group") makeGroup();
        else if (act === "diagram-look") toggleDiagramLook();
        else if (act === "zoom-in") zoomAt(centerX(), centerY(), 1.1);
        else if (act === "zoom-out") zoomAt(centerX(), centerY(), 1 / 1.1);
        else if (act === "fit") fitView();
      });
    });
    const obj = $("objective");
    if (obj) obj.addEventListener("keydown", (e) => { if (e.key === "Enter") requestGuide(); });
  }

  function toggleDiagramLook() {
    diagramLook = !diagramLook;
    try { localStorage.setItem(LOOK_KEY, diagramLook ? "1" : "0"); } catch (e) {}
    applyDiagramLook();
    render();
    toast(diagramLook ? "Diagram look on (light, paper-style)." : "Diagram look off (dark).", "ok");
  }
  // Reflect the current diagram-look flag on the scene + toolbar button.
  function applyDiagramLook() {
    if (svg) svg.classList.toggle("diagram-look", diagramLook);
    const btn = document.querySelector('#toolbar .tb[data-act="diagram-look"]');
    if (btn) btn.classList.toggle("active", diagramLook);
  }

  function requestGuide() {
    const obj = $("objective");
    const text = (obj && obj.value || "").trim();
    if (!text) { toast("Type a learning objective first.", "warn"); return; }
    post({ type: "request_guide", objective: text });
  }
  function centerX() { const r = svg.getBoundingClientRect(); return r.left + r.width / 2; }
  function centerY() { const r = svg.getBoundingClientRect(); return r.top + r.height / 2; }
  function wirePanels() {
    $("hide-palette").onclick = () => togglePanel("palette", false);
    $("show-palette").onclick = () => togglePanel("palette", true);
    $("hide-props").onclick = () => togglePanel("properties", false);
    $("show-props").onclick = () => togglePanel("properties", true);
  }
  function togglePanel(panel, visible) {
    if (panel === "palette") { $("app").classList.toggle("hide-left", !visible); $("show-palette").hidden = visible; }
    if (panel === "properties") { $("app").classList.toggle("hide-right", !visible); $("show-props").hidden = visible; }
  }

  // ---- backward-edge awareness ----
  function edgePortType(e, side) {
    const n = nodeById(e[side].node); const c = n && comp(n.type_id);
    const p = c && (c.ports || []).find(pp => pp.name === e[side].port);
    return p ? p.port_type : null;
  }
  // Residual/skip and backprop (gradient/loss) edges flow "backward" in a diagram.
  function isBackwardEdge(e) {
    // A reward signal flows forward into the trainer that uses it; only a line
    // that really returns to an earlier part counts as backward.
    if (edgePortType(e, "source") === "reward_fn") return false;
    if ((e.flow_type) === "residual" || (e.flow_type) === "feedback") return true;
    const back = new Set(["gradients", "loss"]);
    return back.has(edgePortType(e, "source")) || back.has(edgePortType(e, "target"));
  }

  // ---- auto layout: left-to-right flow with forks, merges, loops and add-on satellites ----
  const COL_GAP = 90, ROW_GAP = 34;
  // Add-ons (framework, project code, GPUs) sit in a row under the part they plug into, with room
  // between them and above them so their lines rise straight into it instead of bunching up.
  const SAT_GAP_X = 70, SAT_GAP_Y = 120;
  function nodeH(n) { return cardH(n) + (runResults[n.id] ? 38 : 0) + boxHeight(n); }
  // Opening a box makes it taller, so parts underneath it in the same column move down until they
  // clear it (each one pushing the next). Closing it moves back the parts it pushed, unless the
  // person has moved them since.
  function openBox(node, open) {
    if (!node || !node.container) return;
    const was = !!node.container.expanded;
    node.container.expanded = open;
    if (open && !was) {
      const pushed = [];
      const below = design.nodes.filter(n => n !== node && n.x < node.x + NODE_W && n.x + NODE_W > node.x && n.y >= node.y)
        .sort((a, b) => a.y - b.y);
      let floor = node.y + nodeH(node) + ROW_GAP;
      below.forEach(n => {
        if (n.y >= floor) return;
        const dy = floor - n.y; n.y += dy; pushed.push({ id: n.id, dy, y: n.y });
        floor = n.y + nodeH(n) + ROW_GAP;
      });
      node.container._pushed = pushed;
    } else if (!open && was) {
      (node.container._pushed || []).forEach(p => { const n = nodeById(p.id); if (n && n.y === p.y) n.y -= p.dy; });
      delete node.container._pushed;
    }
  }
  function isAddonEdge(e) { return e.target.port === "in_addons"; }
  // Lay out the given nodes; returns the height used. (ox, oy) is the top-left corner.
  function layoutNodes(ids, ox, oy) {
    const idSet = new Set(ids);
    const before = {}; ids.forEach(id => { const n = nodeById(id); before[id] = n.x + "," + n.y; });
    const moved = new Set();
    const edges = design.edges.filter(e => idSet.has(e.source.node) && idSet.has(e.target.node));
    // Add-ons (framework, GPUs, sweeps, regularisers) hang under the part they plug into.
    const satOf = {};
    edges.filter(isAddonEdge).forEach(e => {
      const src = e.source.node;
      const others = edges.some(x => x.source.node === src && !isAddonEdge(x)) || edges.some(x => x.target.node === src && !isAddonEdge(x) && x.source.node !== src);
      if (!others && !satOf[src]) satOf[src] = e.target.node;
    });
    const main = ids.filter(id => !satOf[id]);
    // Break cycles: an edge back to an ancestor is a loop, drawn under the flow.
    const out = {}; main.forEach(id => { out[id] = []; });
    edges.forEach(e => { if (!isAddonEdge(e) && !isBackwardEdge(e) && out[e.source.node] && out[e.target.node] && e.source.node !== e.target.node) out[e.source.node].push(e); });
    const state = {}, back = new Set();
    const dfs = (u) => { state[u] = 1; out[u].forEach(e => { const v = e.target.node; if (state[v] === 1) back.add(e.id); else if (!state[v]) dfs(v); }); state[u] = 2; };
    [...main].sort((x, y) => nodeById(x).x - nodeById(y).x).forEach(id => { if (!state[id]) dfs(id); });
    const fwd = edges.filter(e => !isAddonEdge(e) && !isBackwardEdge(e) && !back.has(e.id) && out[e.source.node] && out[e.target.node] && e.source.node !== e.target.node);
    // Rank by longest path; then pull each pure source next to its first consumer, so forks stay short.
    const rank = {}; main.forEach(id => { rank[id] = 0; });
    for (let k = 0; k < main.length; k++) fwd.forEach(e => { rank[e.target.node] = Math.max(rank[e.target.node], rank[e.source.node] + 1); });
    const preds = (id) => fwd.filter(e => e.target.node === id).map(e => e.source.node);
    const succs = (id) => fwd.filter(e => e.source.node === id).map(e => e.target.node);
    for (let k = 0; k < 3; k++) main.forEach(id => { const ss = succs(id); if (!preds(id).length && ss.length) rank[id] = Math.max(0, Math.min(...ss.map(t => rank[t])) - 1); });
    const maxR = Math.max(0, ...main.map(id => rank[id]));
    const layers = []; for (let r = 0; r <= maxR; r++) layers.push(main.filter(id => rank[id] === r).sort((x, y) => nodeById(x).y - nodeById(y).y));
    // Order within each column by the average position of its neighbours (fewer crossings).
    const pos = {}; const setPos = () => layers.forEach(L => L.forEach((id, i) => { pos[id] = i; }));
    setPos();
    const bary = (id, nb) => { const v = nb(id).filter(x => pos[x] != null); return v.length ? v.reduce((a, x) => a + pos[x], 0) / v.length : pos[id]; };
    for (let it = 0; it < 6; it++) {
      for (let r = 1; r <= maxR; r++) { layers[r].sort((x, y) => bary(x, preds) - bary(y, preds)); setPos(); }
      for (let r = maxR - 1; r >= 0; r--) { layers[r].sort((x, y) => bary(x, succs) - bary(y, succs)); setPos(); }
    }
    // Heights include the open box and the add-ons hanging underneath.
    const satH = (id) => { const sats = Object.keys(satOf).filter(s => satOf[s] === id); return sats.length ? SAT_GAP_Y + NODE_H : 0; };
    const blockH = (id) => nodeH(nodeById(id)) + satH(id);
    // Vertical position: centre each node on the parts it connects to, then push apart so nothing overlaps.
    const y = {};
    const place = (L, nb) => {
      const want = L.map(id => { const v = nb(id).filter(x => y[x] != null); return { id, w: v.length ? v.reduce((a, x) => a + y[x], 0) / v.length : null }; });
      let cursor = 0;
      want.forEach((o, i) => { if (o.w == null) o.w = (i ? want[i - 1].w + blockH(want[i - 1].id) + ROW_GAP : 0); });
      want.forEach(o => { const top = Math.max(o.w, cursor); y[o.id] = top; cursor = top + blockH(o.id) + ROW_GAP; });
    };
    layers.forEach((L, r) => place(L, r ? preds : () => []));
    for (let it = 0; it < 2; it++) {
      for (let r = maxR - 1; r >= 0; r--) { layers[r].forEach(id => { delete y[id]; }); place(layers[r], (id) => [...succs(id), ...preds(id)]); }
      for (let r = 1; r <= maxR; r++) { layers[r].forEach(id => { delete y[id]; }); place(layers[r], (id) => [...preds(id), ...succs(id)]); }
    }
    const minY = Math.min(0, ...Object.values(y));
    // A column is as wide as its widest row of add-ons.
    const satCount = (id) => Object.keys(satOf).filter(s => satOf[s] === id).length;
    const colX = []; let cx = ox;
    for (let r = 0; r <= maxR; r++) {
      const wide = Math.max(1, ...layers[r].map(satCount));
      const extra = (wide - 1) * (NODE_W + SAT_GAP_X);
      colX[r] = cx + extra / 2; cx += NODE_W + COL_GAP + extra;
    }
    main.forEach(id => { const n = nodeById(id); n.x = Math.round(colX[rank[id]]); n.y = Math.round(oy + y[id] - minY); });
    // Satellites in a short row under their target.
    const satIndex = {};
    Object.keys(satOf).forEach(s => {
      const t = nodeById(satOf[s]), n = nodeById(s); const k = satIndex[satOf[s]] = (satIndex[satOf[s]] || 0) + 1;
      const total = Object.keys(satOf).filter(x => satOf[x] === satOf[s]).length;
      n.x = Math.round(t.x + (k - 1 - (total - 1) / 2) * (NODE_W + SAT_GAP_X)); n.y = Math.round(t.y + nodeH(t) + SAT_GAP_Y);
    });
    // An add-on that plugs into two parts, one above the other (GPUs shared by the trainer and the
    // runner), sits in the gap between them, so its lines run up to one and down to the other.
    const shared = {};
    Object.keys(satOf).forEach(s => {
      const ts = [...new Set(edges.filter(e => isAddonEdge(e) && e.source.node === s).map(e => e.target.node))];
      if (ts.length < 2) return;
      const nodes = ts.map(nodeById).sort((u, v) => u.y - v.y), up = nodes[0], low = nodes[nodes.length - 1];
      const gapTop = up.y + nodeH(up), gapBottom = low.y;
      if (gapBottom - gapTop < NODE_H + 2 * 40) return;   // no room between them: keep it under the first one
      const key = ts.sort().join(",");
      (shared[key] = shared[key] || { ids: [], x: nodes.reduce((a, n) => a + n.x, 0) / nodes.length, y: (gapTop + gapBottom - NODE_H) / 2 }).ids.push(s);
    });
    Object.values(shared).forEach(g => g.ids.forEach((s, k) => {
      const n = nodeById(s);
      n.x = Math.round(g.x + (k - (g.ids.length - 1) / 2) * (NODE_W + SAT_GAP_X)); n.y = Math.round(g.y);
    }));
    ids.forEach(id => { const n = nodeById(id); if (before[id] !== n.x + "," + n.y) moved.add(id); });
    // Sides that face the flow. Loops and add-ons get their own routing at draw time.
    edges.forEach(e => {
      // Sides are picked automatically at draw time; user-chosen sides are kept.
      if (!e.user_routed || moved.has(e.source.node) || moved.has(e.target.node)) { delete e.waypoints; delete e.waypoint; delete e.user_routed; }
    });
    const bottom = Math.max(...ids.map(id => { const n = nodeById(id); return n.y + nodeH(n); }));
    return bottom - oy;
  }
  function components(ids) {
    const adj = {}; ids.forEach(id => { adj[id] = new Set(); });
    design.edges.forEach(e => { if (adj[e.source.node] && adj[e.target.node]) { adj[e.source.node].add(e.target.node); adj[e.target.node].add(e.source.node); } });
    const seen = new Set(), comps = [];
    ids.forEach(id => { if (seen.has(id)) return; const c = [], st = [id]; seen.add(id); while (st.length) { const u = st.pop(); c.push(u); adj[u].forEach(v => { if (!seen.has(v)) { seen.add(v); st.push(v); } }); } comps.push(c); });
    return comps;
  }
  // Each separate pipeline is laid out on its own and the pipelines are stacked top to bottom.
  function autoLayout() {
    if (readonly || !design.nodes.length) return;
    const comps = components(design.nodes.map(n => n.id))
      .sort((a, b) => Math.min(...a.map(id => nodeById(id).y)) - Math.min(...b.map(id => nodeById(id).y)));
    let top = 40; const singles = [];
    comps.forEach(c => {
      if (c.length === 1) { singles.push(c[0]); return; }
      top += layoutNodes(c, 40, top) + 90;
    });
    singles.forEach((id, i) => { const n = nodeById(id); n.x = 40 + (i % 6) * (NODE_W + 40); n.y = top + Math.floor(i / 6) * (NODE_H + 40); });
    render(); fitView(); emitChange();
  }
  function fitView() {
    if (!design.nodes.length) { design.viewport = { x: 40, y: 60, zoom: 1 }; applyViewport(); return; }
    const xs = design.nodes.map(n => n.x), ys = design.nodes.map(n => n.y);
    let minX = Math.min(...xs), maxX = Math.max(...xs) + NODE_W, minY = Math.min(...ys), maxY = Math.max(...ys) + NODE_H;
    (design.groups || []).forEach(gr => { const b = groupBounds(gr); if (b) { minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY - 14); maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY); } });
    const r = svg.getBoundingClientRect();
    // Fit zooms OUT to show everything, but never magnifies past natural size
    // (otherwise a single small node fills the whole screen).
    const zoom = Math.min(1, Math.max(0.25, Math.min((r.width - 80) / (maxX - minX), (r.height - 80) / (maxY - minY))));
    design.viewport = { x: 40 - minX * zoom, y: 40 - minY * zoom, zoom };
    applyViewport();
  }

  // ---- assistant result rendering ----
  function suggestPanel() {
    let p = $("suggest-panel");
    if (!p) {
      p = document.createElement("div");
      p.id = "suggest-panel";
      p.className = "suggest-panel";
      $("canvas-wrap").appendChild(p);
    }
    return p;
  }

  function renderSuggestions(res) {
    if (!res) return;
    if (res.error) return toast(res.message || "Suggestions unavailable.", "error");
    if (!res.suggestions || !res.suggestions.length) return toast(res.message || "No suggestions.", "warn");
    const p = suggestPanel();
    p.hidden = false;
    p.innerHTML = '<div class="sp-head"><span>Suggested next</span>'
      + '<button class="icon-btn" id="sp-close" title="Dismiss">×</button></div>'
      + '<div class="sp-hint">Click to find it in the palette, or ＋ to drop it on the canvas.</div>';
    res.suggestions.forEach(s => {
      const row = document.createElement("div");
      row.className = "sp-item";
      const ct = catalog.components[s.type_id] || {};
      const color = CATEGORY_COLORS[ct.category] || "#94a3b8";
      row.innerHTML =
        `<img class="sp-icon" src="${ICONS}/${s.type_id}.svg" alt="" `
        + `onerror="this.style.background='${color}';this.removeAttribute('src')">`
        + `<div class="sp-text"><div class="sp-name">${s.display_name}</div>`
        + `<div class="sp-reason">${s.reason || ""}</div></div>`
        + `<button class="sp-add" title="Add to canvas">＋</button>`;
      row.querySelector(".sp-text").onclick = () => locatePaletteItem(s.type_id, s.display_name);
      row.querySelector(".sp-icon").onclick = () => locatePaletteItem(s.type_id, s.display_name);
      row.querySelector(".sp-add").onclick = (e) => { e.stopPropagation(); addSuggestedInstance(s.type_id); };
      p.appendChild(row);
    });
    $("sp-close").onclick = () => { p.hidden = true; };
  }

  // Locate a suggested component in the palette: reveal palette, search for it,
  // scroll to it, and flash-highlight it so the learner can grab and drag it.
  function locatePaletteItem(typeId, displayName) {
    togglePanel("palette", true);
    const search = $("palette-search");
    search.value = displayName;
    buildPalette(displayName);
    requestAnimationFrame(() => {
      const el = document.querySelector(`.pal-item[data-type="${typeId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("flash");
        setTimeout(() => el.classList.remove("flash"), 1600);
      }
    });
  }

  // Accept a suggestion (Req 8.3): add the part and wire it in. With a hint it fills that exact
  // input; otherwise it takes a source for each of its own required inputs and plugs its output
  // into the best free input on the canvas. Then it is placed next to what it connects to.
  function addSuggestedInstance(typeId, hint) {
    if (readonly) return;
    const r = svg.getBoundingClientRect();
    const w = screenToWorld(r.left + r.width / 2, r.top + r.height / 2);
    const n = createNode(typeId, w.x - NODE_W / 2, w.y - NODE_H / 2);
    if (!n) return;
    const linked = new Set();
    if (hint && hint.node && connectExplicit(n.id, hint.node, hint.port)) linked.add(hint.node);
    if (!linked.size) {
      const cands = linkCandidates(n.id).filter(c => c.free);
      const ct = comp(typeId);
      // A source for each required input of the new part.
      portList(ct, "in").filter(p => p.required === true).forEach(p => {
        const c = cands.find(x => x.dir === "in" && x.tgt.port === p.name);
        if (c) { addEdge(c.src.node, c.src.port, n.id, c.tgt.port, true); linked.add(c.other); }
      });
      // Its output into the best free input elsewhere: a required one first.
      const out = cands.filter(x => x.dir === "out").sort((a, b) => (b.required - a.required) || (b.sc - a.sc))[0];
      if (out) { addEdge(n.id, out.src.port, out.tgt.node, out.tgt.port, true); linked.add(out.other); }
    }
    placeNear(n);
    render(); emitChange();
    const nm = (catalog.components[typeId] || {}).display_name || typeId;
    toast(linked.size ? `Added ${nm} and connected it to ${[...linked].map(id => nodeName(id)).join(" and ")}.` : `Added ${nm}. Nothing on the canvas takes it yet, so connect it yourself.`, "ok");
  }
  function renderMissing(res) {
    if (!res) return;
    if (res.error) return toast(res.message, "error");
    if (!res.items || !res.items.length) return toast(res.message || "No gaps identified.", "ok");
    const p = suggestPanel();
    p.hidden = false;
    p.innerHTML = '<div class="sp-head"><span>Missing / expected</span>'
      + '<button class="icon-btn" id="sp-close" title="Dismiss">×</button></div>'
      + '<div class="sp-hint">Click to find it in the palette, or ＋ to add it.</div>';
    res.items.forEach(it => {
      const row = document.createElement("div");
      row.className = "sp-item";
      const ct = it.is_category ? null : catalog.components[it.ref];
      const name = ct ? ct.display_name : it.ref;
      const color = ct ? (CATEGORY_COLORS[ct.category] || "#94a3b8") : (CATEGORY_COLORS[it.ref] || "#94a3b8");
      const iconHtml = ct
        ? `<img class="sp-icon" src="${ICONS}/${it.ref}.svg" alt="" onerror="this.style.background='${color}';this.removeAttribute('src')">`
        : `<span class="sp-icon" style="background:${color}"></span>`;
      row.innerHTML = iconHtml
        + `<div class="sp-text"><div class="sp-name">${name}</div><div class="sp-reason">${it.explanation || ""}</div></div>`
        + (it.existing && nodeById(it.existing) ? `<button class="sp-add" title="Connect the one already on the canvas">⇄</button>` : ct ? `<button class="sp-add" title="Add to canvas and connect it">＋</button>` : "");
      const go = () => ct ? locatePaletteItem(it.ref, name) : locatePaletteSearch(name);
      row.querySelector(".sp-text").onclick = go;
      row.querySelector(".sp-icon").onclick = go;
      const addBtn = row.querySelector(".sp-add");
      if (addBtn) addBtn.onclick = (e) => {
        e.stopPropagation();
        if (it.existing && nodeById(it.existing)) {
          if (connectExplicit(it.existing, it.connect.node, it.connect.port)) { render(); emitChange(); toast(`Connected ${nodeName(it.existing)} to ${nodeName(it.connect.node)}.`, "ok"); }
          else toast("Those two parts have no matching ports.", "warn");
        } else addSuggestedInstance(it.ref, it.connect);
        row.remove();
      };
      p.appendChild(row);
    });
    $("sp-close").onclick = () => { p.hidden = true; };
  }

  // Reveal the palette and filter it by a free-text term (used for category gaps).
  function locatePaletteSearch(term) {
    togglePanel("palette", true);
    const search = $("palette-search");
    if (search) { search.value = term; buildPalette(term); }
  }
  function renderValidation(res) {
    if (!res) return;
    design.nodes.forEach(n => delete n.__issue);
    (res.issues || []).forEach(iss => { if (iss.node_id) { const n = nodeById(iss.node_id); if (n) n.__issue = (iss.rule_id === 'disconnected_component') ? 'error' : iss.severity; } });
    render();
    const issues = res.issues || [];
    if (!issues.length) {
      const p = $("suggest-panel"); if (p) p.hidden = true;
      toast(res.message || "Design is valid — no issues.", "ok");
      return;
    }
    const nErr = issues.filter(i => i.severity === "error").length;
    const nWarn = issues.length - nErr;
    const p = suggestPanel();
    p.hidden = false;
    const summary = [nErr ? `${nErr} error${nErr !== 1 ? "s" : ""}` : "", nWarn ? `${nWarn} warning${nWarn !== 1 ? "s" : ""}` : ""].filter(Boolean).join(", ");
    p.innerHTML = '<div class="sp-head"><span>Validation</span>'
      + '<button class="icon-btn" id="sp-close" title="Dismiss">×</button></div>'
      + `<div class="sp-hint">${summary}. Click an item to jump to it on the canvas.</div>`;
    issues.forEach(iss => {
      const row = document.createElement("div");
      row.className = "sp-item vitem";
      const sev = iss.severity === "error" ? "error" : "warning";
      const nm = iss.node_id ? nodeName(iss.node_id) : "";
      row.innerHTML = `<span class="sev-dot ${sev}"></span>`
        + `<div class="sp-text"><div class="sp-name">${sev === "error" ? "Error" : "Warning"}${nm ? ": " + escapeHtml(nm) : ""}</div>`
        + `<div class="sp-reason">${escapeHtml(iss.message || "")}</div></div>`
        + (iss.node_id ? `<button class="sp-add sp-glow" title="Light it up with the parts it connects to">✨</button><button class="sp-add" title="Show on canvas">⤢</button>` : "");
      if (iss.node_id) {
        const go = () => focusNode(iss.node_id);
        row.querySelector(".sp-text").onclick = go;
        const b = row.querySelector(".sp-add:not(.sp-glow)"); if (b) b.onclick = (e) => { e.stopPropagation(); go(); };
        const gl = row.querySelector(".sp-glow"); if (gl) gl.onclick = (e) => { e.stopPropagation(); showHighlight({ label: nm, chains: [[iss.node_id]], neighbors: true }); };
      }
      p.appendChild(row);
    });
    $("sp-close").onclick = () => { p.hidden = true; };
    toast(res.valid ? "Valid, with warnings — see the Validation panel." : "Issues found — see the Validation panel.", res.valid ? "ok" : "error");
  }
  // Select a node and center the viewport on it (used to jump to a flagged issue).
  function focusNode(id) {
    const n = nodeById(id); if (!n) return;
    selectNode(id, false);
    const r = svg.getBoundingClientRect();
    const z = design.viewport.zoom;
    design.viewport.x = r.width / 2 - (n.x + NODE_W / 2) * z;
    design.viewport.y = r.height / 2 - (n.y + NODE_H / 2) * z;
    applyViewport(); render();
  }

  // ---- guided learning (Req 21) ----
  let guide = null; // { path, index, refs: {ref->nodeId}, col }

  function guidePanel() {
    let p = $("guide-panel");
    if (!p) { p = document.createElement("div"); p.id = "guide-panel"; p.className = "guide-panel"; $("canvas-wrap").appendChild(p); }
    return p;
  }

  function renderGuide(payload) {
    if (!payload) return;
    if (payload.generating) {
      const p = guidePanel(); p.hidden = false;
      p.innerHTML = '<div class="gp-head"><span>Guided learning</span></div>'
        + `<div class="gp-why">${payload.message || "Generating a path…"}</div>`
        + '<div class="gp-gen">⏳ Thinking through the steps…</div>';
      return;
    }
    if (payload.error) {
      const objs = (payload.objectives || []).map(o => o.title).join(" • ");
      toast((payload.message || "No guided path found.") + (objs ? " Try: " + objs : ""), "warn");
      return;
    }
    clearTimeout(guideTimer);
    guide = { path: payload, index: 0, refs: {}, col: guideStartX(), autoplay: !!payload.autoplay, paused: false, speed: payload.speed || 1,
              pattern: payload.id && catalog.composites["pattern_" + payload.id] ? "pattern_" + payload.id : null, title: payload.title };
    drawGuide();
  }

  // Put a new part one column right of the parts that feed it (or under the
  // lowest part in the first column if nothing feeds it), in the first free spot.
  function placeNear(n) {
    if (!n) return;
    const srcs = design.edges.filter(e => e.target.node === n.id && e.target.port !== "in_addons").map(e => nodeById(e.source.node)).filter(Boolean);
    const others = design.nodes.filter(o => o.id !== n.id);
    let x, y;
    if (srcs.length) { x = Math.max(...srcs.map(s => s.x)) + NODE_W + COL_GAP; y = Math.round(srcs.reduce((a, s) => a + s.y, 0) / srcs.length); }
    else if (others.length) { x = Math.min(...others.map(o => o.x)); y = Math.max(...others.filter(o => Math.abs(o.x - x) < NODE_W).map(o => o.y + nodeH(o))) + ROW_GAP; }
    else { x = 80; y = 80; }
    const hits = (yy) => others.some(o => Math.abs(o.x - x) < NODE_W + 10 && yy < o.y + nodeH(o) + 12 && yy + nodeH(n) + 12 > o.y);
    let guard = 0; while (hits(y) && guard++ < 60) y += NODE_H + ROW_GAP / 2;
    n.x = Math.round(x); n.y = Math.round(y);

  }
  function nextFreeColumnX() {
    if (!design.nodes.length) return 80;
    return Math.max(...design.nodes.map(n => n.x)) + NODE_W + 80;
  }

  // Start guided assembly to the RIGHT of the guide panel so new nodes never
  // land underneath it (accounts for the current pan/zoom).
  function guideStartX() {
    const panelRightScreen = 12 + 300 + 24; // panel left + width + margin
    const worldClear = (panelRightScreen - design.viewport.x) / design.viewport.zoom;
    return Math.max(nextFreeColumnX(), Math.round(worldClear));
  }

  let guideTimer = null;
  function drawGuide() {
    clearTimeout(guideTimer);
    const p = guidePanel(); p.hidden = false;
    const path = guide.path, i = guide.index, step = path.steps[i], n = path.steps.length;
    const done = i >= n;
    let body = `<div class="gp-head"><span>${guide.autoplay ? "▶ Demo: " : ""}${path.title}</span>`
      + `<button class="icon-btn" id="gp-close" title="Close">×</button></div>`;
    if (done) {
      body += `<div class="gp-done">✓ Complete — you built: ${path.title}.</div>`
        + `<div class="gp-actions"><button class="tb" id="gp-restart">Restart</button></div>`;
      post({ type: "guide_done", path_id: path.id, demo: !!guide.autoplay });
      // Arrange the finished design by topology (fan-out/fan-in visible), then frame it.
      setTimeout(fitView, 60);
    } else {
      const kind = step.action;
      const badge = kind === "note" ? "Read" : (kind === "multiplicity" ? "Set ×N" : (kind === "connect" ? "Connect" : "Add"));
      body += `<div class="gp-prog">Step ${i + 1} of ${n}</div>`
        + `<div class="gp-step"><span class="gp-badge ${kind}">${badge}</span>${step.instruction}</div>`
        + `<div class="gp-why">${step.explanation || ""}</div>`
        + `<div class="gp-actions">`
        + (guide.autoplay ? `<button class="tb primary" id="gp-pause">${guide.paused ? "Resume" : "Pause"}</button>` : "")
        + (guide.autoplay ? "" : (kind === "note" ? "" : `<button class="tb primary" id="gp-apply">Do this step</button>`))
        + (kind === "add" && step.type_id ? `<button class="tb" id="gp-find">Find in palette</button>` : "")
        + `<button class="tb" id="gp-next">${kind === "note" ? "Next" : "Skip"}</button>`
        + `</div>`;
    }
    p.innerHTML = body;
    makeDraggable(p, p.querySelector(".gp-head"));
    $("gp-close").onclick = () => { clearTimeout(guideTimer); p.hidden = true; guide = null; };
    if (done) { $("gp-restart").onclick = () => { guide.index = 0; guide.refs = {}; guide.col = guideStartX(); drawGuide(); }; return; }
    const applyBtn = $("gp-apply"); if (applyBtn) applyBtn.onclick = () => { applyGuideStep(step); advanceGuide(); };
    const pauseBtn = $("gp-pause"); if (pauseBtn) pauseBtn.onclick = () => { guide.paused = !guide.paused; drawGuide(); };
    if (guide.autoplay && !guide.paused) {
      // Reading time grows with the narration length.
      const words = ((step.instruction || "") + " " + (step.explanation || "")).split(/\s+/).length;
      const ms = Math.max(1600, Math.min(7000, words * 240)) / (guide.speed || 1);
      guideTimer = setTimeout(() => { if (!guide || guide.paused) return; applyGuideStep(step); advanceGuide(); }, ms);
      return;
    }
    const findBtn = $("gp-find"); if (findBtn) findBtn.onclick = () => { const ct = catalog.components[step.type_id]; locatePaletteItem(step.type_id, ct ? ct.display_name : step.type_id); };
    $("gp-next").onclick = () => { clearTimeout(guideTimer); if (step.action === "note") applyGuideStep(step); advanceGuide(); };
    // For an add-step, proactively locate it in the palette too.
    if (step.action === "add" && step.type_id) {
      const ct = catalog.components[step.type_id];
      if (ct) locatePaletteItem(step.type_id, ct.display_name);
    }
  }

  function advanceGuide() { if (!guide) return; guide.index++; drawGuide(); }

  function applyGuideStep(step) {
    if (readonly || !guide) return;
    if (step.action === "add") {
      const idx = Object.keys(guide.refs).length;
      const node = createNode(step.type_id, guide.col, 60 + idx * (NODE_H + 46), { ...(step.params ? { params: { ...step.params } } : {}), ...(step.slots ? { slots: step.slots } : {}) });
      if (!node) { toast("Could not add component.", "error"); return; }
      rememberSaved(node, guide.title || "the recipe", guide.pattern || null);
      if (step.ref) guide.refs[step.ref] = node.id;
      (step.connect_from || []).forEach(item => {
        const ref = typeof item === "string" ? item : item.ref;
        const toPort = (item && typeof item === "object") ? item.to_port : null;
        const fromPort = (item && typeof item === "object") ? item.from_port : null;
        const srcId = guide.refs[ref];
        if (!srcId) return;
        if (toPort && fromPort) addEdge(srcId, fromPort, node.id, toPort, true);
        else if (toPort) connectExplicit(srcId, node.id, toPort);
        else connectByType(srcId, node.id);
      });
    } else if (step.action === "connect") {
      const s = guide.refs[step.from], t = guide.refs[step.to];
      if (s && t && step.from_port && step.to_port) addEdge(s, step.from_port, t, step.to_port, true);
      else if (s && t) connectByType(s, t);
    } else if (step.action === "multiplicity") {
      const id = guide.refs[step.ref]; const node = id && nodeById(id);
      if (node) node.multiplicity = step.multiplicity || 1;
    }
    // Place only the new part, next to what feeds it, so the user's own
    // arrangement and hand-bent lines survive every step.
    if (step.action === "add" && guide.refs[step.ref]) placeNear(nodeById(guide.refs[step.ref]));
    render(); emitChange();
  }

  // Connect a node into a SPECIFIC target port (e.g. a residual's in_skip).
  function connectExplicit(srcId, tgtId, toPort) {
    const s = nodeById(srcId), t = nodeById(tgtId); if (!s || !t) return false;
    const tc = comp(t.type_id); const tp = (tc.ports || []).find(p => p.name === toPort); if (!tp) return false;
    const sc = comp(s.type_id);
    for (const op of (sc.ports || []).filter(p => p.direction === "out")) {
      if ((catalog.allow[op.port_type] || []).includes(tp.port_type)) {
        const dup = design.edges.some(e => e.source.node === srcId && e.source.port === op.name && e.target.node === tgtId && e.target.port === toPort);
        if (!dup) addEdge(srcId, op.name, tgtId, toPort, true);
        return true;
      }
    }
    return false;
  }

  // Connect two nodes on the first compatible (out -> in) port pair.
  function connectByType(srcId, tgtId) {
    const s = nodeById(srcId), t = nodeById(tgtId);
    if (!s || !t) return false;
    const sc = comp(s.type_id), tc = comp(t.type_id);
    for (const op of (sc.ports || []).filter(p => p.direction === "out")) {
      for (const ip of (tc.ports || []).filter(p => p.direction === "in")) {
        if ((catalog.allow[op.port_type] || []).includes(ip.port_type)) {
          const dup = design.edges.some(e => e.source.node === srcId && e.source.port === op.name && e.target.node === tgtId && e.target.port === ip.name);
          if (!dup) addEdge(srcId, op.name, tgtId, ip.name, true);
          return true;
        }
      }
    }
    return false;
  }

  // ---- explain my design (LLM review) ----
  function explainPanel() {
    let p = $("explain-panel");
    if (!p) { p = document.createElement("div"); p.id = "explain-panel"; p.className = "explain-panel"; $("canvas-wrap").appendChild(p); }
    return p;
  }
  function renderExplain(res) {
    if (!res) { toast("Couldn't review the design (LLM unavailable).", "error"); return; }
    if (res.error) { toast(res.message || "Couldn't review the design.", "error"); return; }
    const p = explainPanel(); p.hidden = false;
    const esc = (s) => String(s || "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    let html = '<div class="ex-head"><span>Design review</span><button class="icon-btn" id="ex-close" title="Close">×</button></div>';
    if (res.summary) html += `<div class="ex-summary">${esc(res.summary)}</div>`;
    if (res.strengths && res.strengths.length) {
      html += '<div class="ex-sec">✓ Strengths</div><ul class="ex-list good">'
        + res.strengths.map(s => `<li>${esc(s)}</li>`).join("") + "</ul>";
    }
    if (res.issues && res.issues.length) {
      html += '<div class="ex-sec">Issues &amp; tips</div>';
      res.issues.forEach(it => {
        html += `<div class="ex-issue ${esc(it.severity)}">`
          + `<div class="ex-issue-title"><span class="ex-dot"></span>${esc(it.title)}</div>`
          + `<div class="ex-issue-detail">${esc(it.detail)}</div>`
          + (it.fix ? `<div class="ex-issue-fix">→ ${esc(it.fix)}</div>` : "")
          + "</div>";
      });
    }
    if (res.next_steps && res.next_steps.length) {
      html += '<div class="ex-sec">Next steps</div><ul class="ex-list">'
        + res.next_steps.map(s => `<li>${esc(s)}</li>`).join("") + "</ul>";
    }
    p.innerHTML = html;
    makeDraggable(p, p.querySelector(".ex-head"));
    $("ex-close").onclick = () => { p.hidden = true; };
  }

  // ---- load / readonly ----
  // The files that create this part, from the deployment kit (Infrastructure view).
  // A line of a script or manifest that names a part on the canvas (a container, the queue, the
  // bucket, a ConfigMap, KEDA ...) gets a mark: click the line and that part lights up.
  function linkCodeLines(pre, text, fromId) {
    const targets = design.nodes.filter(n => n.id !== fromId && (n.aliases || []).length)
      .map(n => ({ id: n.id, name: n.label, res: n.aliases.map(a => { try { return new RegExp(a); } catch (e) { return null; } }).filter(Boolean) }));
    if (!targets.length) return;
    const src = String(text).split("\n"), html = pre.innerHTML.split("\n");
    while (src.length > html.length && src[src.length - 1] === "") src.pop();   // a final newline has no line of its own
    if (src.length !== html.length) return;
    pre.innerHTML = html.map((h, i) => {
      const hit = targets.filter(t => t.res.some(r => r.test(src[i])));
      return hit.length ? `<span class="code-link" data-to="${hit.map(t => t.id).join(" ")}" title="Click to show ${escapeHtml(hit.map(t => t.name).join(", "))} on the canvas">${h}</span>` : h;
    }).join("\n");
    pre.querySelectorAll(".code-link").forEach(el => el.onclick = () => {
      const ids = el.dataset.to.split(" "), line = el.textContent.replace(/^\d+/, "").trim();
      // first say what THIS line does, then what the lit parts do for the selected one
      const note = (design.line_notes || []).find(([re]) => { try { return new RegExp(re).test(line); } catch (e) { return false; } });
      const story = relationNotes(ids, fromId);
      if (note) { story.steps.unshift(/^#/.test(line) ? "This is a comment in the file. It says: " + line.replace(/^#+\s*/, "") : note[1]); story.title = "What this line does"; }
      showHighlight({ label: line.slice(0, 80), story }, ids.map(id => fromId ? [fromId, id] : [id]));
    });
  }
  function renderCode(body, code, title, fromId) {
    if (title) { const t = document.createElement("p"); t.className = "muted"; t.style = "font-size:12px;margin:8px 0"; t.textContent = title; body.appendChild(t); }
    if (!code || !code.length) return;
    body.appendChild(sectionLabel(title ? (code.length > 1 ? "Where the kit sets it up" : "Where the kit sets it up") : (code.length > 1 ? "Created by these files" : "Created by this file")));
    code.forEach(c => {
      const head = document.createElement("div"); head.className = "code-head";
      head.innerHTML = `<b>${escapeHtml(c.file)}</b>${c.part ? ` <span class="muted">(${escapeHtml(c.part)})</span>` : ""}`;
      const open = document.createElement("button"); open.className = "tb"; open.textContent = "Open in Deploy"; open.onclick = () => post({ type: "open_file", file: c.file });
      const copy = document.createElement("button"); copy.className = "tb"; copy.textContent = "Copy";
      copy.onclick = () => navigator.clipboard.writeText(c.text).then(() => toast("Copied.", "ok"));
      head.appendChild(open); head.appendChild(copy);
      if (c.explain) { const ex = document.createElement("p"); ex.className = "code-explain"; ex.textContent = c.explain; body.appendChild(head); body.appendChild(ex); }
      const pre = document.createElement("pre"); pre.className = "code hl";
      pre.innerHTML = window.RLHighlight ? window.RLHighlight.html(c.text, c.file) : escapeHtml(c.text);
      linkCodeLines(pre, c.text, fromId);
      if (!c.explain) body.appendChild(head);
      body.appendChild(pre);
    });
  }
  // ---- concept highlight from the chat ----
  function slotPoint(node, ref) {
    const rows = boxRows(node), i = rows.findIndex(r => r.ref === ref);
    if (i < 0 || !node.container || !node.container.expanded) return { x: node.x + NODE_W / 2, y: node.y + NODE_H / 2 };
    return { x: node.x + NODE_W / 2 + 6, y: node.y + boxTop(node) + 18 + i * BOX_ROW + BOX_ROW / 2 };
  }
  function pointOf(key) {
    const [id, ref] = String(key).split("."); const n = nodeById(id); if (!n) return null;
    return ref ? slotPoint(n, ref) : { x: n.x + NODE_W / 2, y: n.y + NODE_H / 2 };
  }
  function showHighlight(p, starChains) {
    const chains = (p && p.story && p.story.chains && p.story.chains.length ? p.story.chains : p && p.chains) || starChains || [];
    const nodes = new Set(), slots = new Set(), pairs = [], links = [];
    // Specific lines by id (the numbered list in the Infrastructure view): those lines and their two ends only.
    const edgeIds = (p && p.edges || []).length ? new Set(p.edges) : null;
    if (edgeIds) design.edges.forEach(e => { if (edgeIds.has(e.id)) { nodes.add(e.source.node); nodes.add(e.target.node); } });
    chains.forEach(ch => ch.forEach((k, i) => {
      const [id, ref] = String(k).split(".");
      const n = nodeById(id); if (!n) return;
      nodes.add(id);
      if (ref) { slots.add(id + "." + ref); if (n.container && n.container.rl) openBox(n, true); }
      if (i) { const prev = String(ch[i - 1]); pairs.push([prev.split(".")[0], id]); links.push([prev, String(k)]); }
    }));
    // by part type (Ask answers, lessons), with their direct neighbours, or along every line between them
    (p.types || []).forEach(t => design.nodes.filter(n => n.type_id === t).forEach(n => nodes.add(n.id)));
    if (p.neighbors) [...nodes].forEach(id => design.edges.forEach(e => {
      if (e.source.node === id) { nodes.add(e.target.node); pairs.push([id, e.target.node]); }
      if (e.target.node === id) { nodes.add(e.source.node); pairs.push([e.source.node, id]); }
    }));
    if (p.connect) design.edges.forEach(e => { if (nodes.has(e.source.node) && nodes.has(e.target.node)) pairs.push([e.source.node, e.target.node]); });
    if (!nodes.size) { toast("Those parts are not on the canvas any more.", "warn"); return; }
    highlight = { label: p.label || "", notes: p.notes || [], story: p.story || null, nodes, slots, pairs: pairs.filter(([a, b]) => a !== b), links, edgeIds };
    render(); updateHighlightLabel();
    // bring the highlighted parts into view without zooming in past 100%
    const ns = [...nodes].map(nodeById), r = svg.getBoundingClientRect();
    const minX = Math.min(...ns.map(n => n.x)) - 60, maxX = Math.max(...ns.map(n => n.x + NODE_W)) + 60;
    const minY = Math.min(...ns.map(n => n.y)) - 60, maxY = Math.max(...ns.map(n => n.y + nodeH(n))) + 60;
    const zoom = Math.min(1, Math.max(0.3, Math.min(r.width / (maxX - minX), r.height / (maxY - minY))));
    design.viewport = { x: (r.width - (maxX - minX) * zoom) / 2 - minX * zoom, y: (r.height - (maxY - minY) * zoom) / 2 - minY * zoom, zoom };
    applyViewport();
    requestAnimationFrame(placeHighlightLabel);
  }
  // Keep the explanation box off the parts it explains: try the top, then the bottom, centre then
  // left then right, and take the first place that covers none of the lit parts (or the one covering least).
  function placeHighlightLabel() {
    const el = $("hl-label"), wrap = $("canvas-wrap"); if (!el || el.hidden || !wrap) return;
    if (hlSpot) return;   // the person moved the box: it stays where they put it
    const W = wrap.getBoundingClientRect(), lit = [...svg.querySelectorAll(".node.hl")].map(n => n.getBoundingClientRect());
    const w = el.offsetWidth, h = el.offsetHeight, m = 12;
    const xs = [(W.width - w) / 2, W.width - w - m, m], ys = [52, W.height - h - m, (W.height - h) / 2];
    const spots = ys.flatMap(y => xs.map(x => [x, y]));
    const cover = ([x, y]) => lit.reduce((a, r) => { const ox = Math.min(W.left + x + w, r.right) - Math.max(W.left + x, r.left), oy = Math.min(W.top + y + h, r.bottom) - Math.max(W.top + y, r.top);
      return a + (ox > 0 && oy > 0 ? ox * oy : 0); }, 0);
    const best = spots.map(p => [p, cover(p)]).sort((a, b) => a[1] - b[1])[0][0];
    Object.assign(el.style, { left: Math.max(m, best[0]) + "px", top: Math.max(m, best[1]) + "px", transform: "none" });
  }
  // Arrows for steps that have no line on the canvas (inside a box, or between parts that are not wired).
  function renderHighlightArrows() {
    let layer = $("hl-layer");
    if (!layer) { layer = document.createElementNS(svg.namespaceURI, "g"); layer.id = "hl-layer"; vp.appendChild(layer); }
    layer.innerHTML = "";
    if (!highlight) return;
    highlight.links.forEach(([ka, kb]) => {
      const a0 = ka.split(".")[0], b0 = kb.split(".")[0];
      // a step between two wired parts already flows along their line; draw only the missing steps
      const wired = a0 !== b0 && design.edges.some(e => (e.source.node === a0 && e.target.node === b0) || (e.source.node === b0 && e.target.node === a0));
      if (wired) return;
      const a = pointOf(ka), b = pointOf(kb); if (!a || !b) return;
      const path = document.createElementNS(svg.namespaceURI, "path");
      const same = a0 === b0;   // two rows inside one box: a small bow on the right side
      const d = same ? `M${a.x + 60},${a.y} C${a.x + 100},${a.y} ${b.x + 100},${b.y} ${b.x + 60},${b.y}`
        : `M${a.x},${a.y} C${(a.x + b.x) / 2},${a.y} ${(a.x + b.x) / 2},${b.y} ${b.x},${b.y}`;
      path.setAttribute("d", d); path.setAttribute("class", "hl-arrow"); path.setAttribute("marker-end", "url(#hl-head)");
      layer.appendChild(path);
    });
  }
  // Names in the box's text get their own look, so they stand out from the sentence: Kubernetes and
  // AWS names (rl-trainer, rl-canvas-pods-...), file paths (deploy/setup.sh) and quoted commands.
  function hlMark(t) {
    const lines = (x) => x.replace(/\b(lines?|from line) ((?:\d+(?:, | and )?)+)/g, (m0, w, list) => `${w} ` + list.replace(/\d+/g, n => `<a href="#" class="hl-line" data-line="${n}" title="Light up line ${n}">${n}</a>`));
    const names = (x) => lines(x).replace(/(^|[\s(“"])((?:rl-|webarena-|agentbench-)[a-z0-9-]*[a-z0-9]|(?:k8s|deploy|agentic|gyms|seed-data)\/[\w./-]*\w|[\w-]+\.(?:yaml|sh|py|json))(?=[\s).,;:”"]|$)/g, (m0, pre, name) => /\/.+\.(yaml|sh|py|json)$/.test(name) && /^(k8s|deploy|agentic|gyms)\//.test(name) ? `${pre}<a href="#" class="hl-file" data-file="${name}" title="Open ${name} in Deploy"><code class="hl-name">${name}</code></a>` : `${pre}<code class="hl-name">${name}</code>`);
    // A quoted command is shown whole as one command; the names around it are marked.
    return escapeHtml(t).split(/("(?:aws|kubectl|docker) [^"]+")/).map((part, k) => k % 2 ? `<code class="hl-cmd">${part.slice(1, -1)}</code>` : names(part)).join("");
  }

  let hlSpot = null, hlWhere = null;   // where the person dragged the orange box to, kept while the page is open
  function updateHighlightLabel() {
    let el = $("hl-label");
    if (!el) {
      el = document.createElement("div"); el.id = "hl-label"; el.className = "hl-label"; $("canvas-wrap").appendChild(el);
      // Drag the box anywhere over the canvas (not by its Stop button). The spot is kept for the next one.
      el.addEventListener("mousedown", (ev) => {
        if (ev.target.closest("button, a")) return;
        ev.preventDefault(); ev.stopPropagation();
        const wrap = $("canvas-wrap").getBoundingClientRect(), r = el.getBoundingClientRect();
        const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
        el.classList.add("moved"); el.style.cursor = "grabbing";
        const mv = (e2) => {
          const x = Math.min(Math.max(0, e2.clientX - wrap.left - dx), wrap.width - r.width), y = Math.min(Math.max(0, e2.clientY - wrap.top - dy), wrap.height - 30);
          hlSpot = { x, y }; el.style.left = x + "px"; el.style.top = y + "px";
        };
        const up = () => { el.style.cursor = ""; window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
        window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
      });
    }
    el.title = "Drag to move this box out of the way";
    if (hlSpot) { el.classList.add("moved"); el.style.left = hlSpot.x + "px"; el.style.top = hlSpot.y + "px"; }
    el.hidden = !highlight;
    if (highlight) {
      let notes = (highlight.notes || []).filter(Boolean); const st = highlight.story;
      // One line lit up: name its two ends, then say why it exists (the design reason) and where it is made.
      let head = ""; hlWhere = null;
      if (!notes.length && highlight.edgeIds && highlight.edgeIds.size === 1) {
        const ed = design.edges.find(x => highlight.edgeIds.has(x.id));
        if (ed) {
          notes = [ed.why ? "Why: " + ed.why : "", ed.used ? "When it is used: " + ed.used : "", ed.note || ""].filter(Boolean);
          hlWhere = ed.where || null;
          head = `<div class="hl-head">${/^\d+$/.test(String(ed.label || "")) ? `Line ${escapeHtml(ed.label)} · ` : ""}${escapeHtml(nodeName(ed.source.node))} → ${escapeHtml(nodeName(ed.target.node))}</div>`;
        }
      }
      el.innerHTML = st && st.steps.length
        ? `<div><b>${escapeHtml(st.title)}</b><ol class="hl-notes">${st.steps.map(n => `<li>${escapeHtml(n)}</li>`).join("")}</ol><div class="hl-src">The orange lines on the canvas show this path. You clicked: “${escapeHtml(highlight.label)}”</div></div> <button class="tb" id="hl-stop">Stop</button>`
        : `<div>${head}<b>${hlMark(highlight.label || "Lit up on the canvas")}</b>${notes.length || hlWhere ? `<ul class="hl-notes">${notes.map(n => `<li>${hlMark(n)}</li>`).join("")}${hlWhere ? `<li>Where to find it: <a href="#" class="hl-where">open ${escapeHtml(hlWhere.say)}</a></li>` : ""}</ul>` : ""}</div> <button class="tb" id="hl-stop">Stop</button>`;
      // Links in the box: a line number lights that line; a file or "Where to find it" opens it in Deploy.
      el.querySelectorAll("[data-line]").forEach(x => x.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation();
        const ln = design.edges.find(e2 => String(e2.label) === x.dataset.line);
        if (ln) openConnection(ln); });
      el.querySelectorAll("[data-file]").forEach(x => x.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); post({ type: "open_file", file: x.dataset.file }); });
      const wh = el.querySelector(".hl-where"); if (wh) wh.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); post({ type: "open_file", file: hlWhere.file, find: hlWhere.find }); };
      $("hl-stop").onclick = () => { highlight = null; render(); updateHighlightLabel(); };
    }
  }
  function setupLayoutMode() {
    document.body.classList.add("layout-mode");
    togglePanel("palette", false); $("show-palette").hidden = true;
    const keep = new Set(["undo", "redo", "autolayout", "diagram-look", "tag-all", "zoom-out", "zoom-in", "fit"]);
    document.querySelectorAll("#toolbar .tb[data-act]").forEach(b => { if (!keep.has(b.dataset.act)) b.hidden = true; });
    const obj = $("objective"); if (obj) obj.hidden = true;
    const tb = $("toolbar");
    const reset = document.createElement("button"); reset.className = "tb"; reset.textContent = "Reset layout";
    reset.title = "Put every part and line back where the canvas placed them";
    reset.onclick = () => post({ type: "reset_layout" });
    const note = document.createElement("span"); note.className = "muted"; note.style = "margin-left:8px;font-size:12px";
    note.textContent = "Move parts and boxes, drag lines to reroute them, click anything to change its colour. Parts come from the pipeline.";
    tb.insertBefore(reset, tb.firstChild); tb.appendChild(note);
  }
  function loadDocument(payload) {
    const doc = payload.document || payload;
    design = { design_id: doc.design_id || "local", name: doc.name || "Untitled", nodes: doc.nodes || [], edges: doc.edges || [], viewport: doc.viewport || { x: 40, y: 60, zoom: 1 }, groups: doc.groups || [], callouts: doc.callouts || [], ...(doc.line_notes ? { line_notes: doc.line_notes } : {}) };
    design.edges.forEach(e => { if (e.style && e.style.shape === "curved" && !e.user_styled) e.style.shape = "orthogonal"; });
    // Designs saved before every box used the new format: rebuild their insides, keeping chosen slots.
    design.nodes.forEach(n => {
      const spec = catalog.containers[n.type_id];
      if (spec && spec.rl && n.container && !n.container.rl) {
        const old = n.container.slots || {}, fresh = expandContainer(n.type_id);
        Object.entries(old).forEach(([ref, t]) => { if (t && fresh.slots[ref] !== undefined) { fresh.slots[ref] = t; fresh.params[ref] = slotDefaults(t); } });
        fresh.expanded = !!n.container.expanded; n.container = fresh;
      }
    });
    // ensure seq beyond existing ids
    const nums = [...design.nodes.map(n => n.id), ...design.edges.map(e => e.id)].map(s => parseInt(String(s).replace(/\D/g, ""), 10)).filter(Number.isFinite);
    seq = (nums.length ? Math.max(...nums) : 0) + 1;
    ["suggest-panel", "explain-panel"].forEach(id => { const el = $(id); if (el) el.hidden = true; });
    clearSelection(); applyViewport(); render(); resetHistory();
    try { post({ type: "loaded", design_id: design.design_id, node_count: design.nodes.length }); } catch (err) {}
  }
  function setReadonly(on) {
    readonly = on; $("readonly-badge").hidden = !on;
    document.querySelectorAll(".pal-item").forEach(el => el.draggable = !on);
  }

  // Make a floating panel draggable by a handle element (e.g. its header).
  function makeDraggable(panel, handle) {
    if (!handle || handle.dataset.draggable) return;
    handle.dataset.draggable = "1";
    handle.style.cursor = "move";
    handle.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return; // don't drag when clicking a header button
      const rect = panel.getBoundingClientRect();
      const wrap = $("canvas-wrap").getBoundingClientRect();
      const offX = e.clientX - rect.left, offY = e.clientY - rect.top;
      function mv(ev) {
        panel.style.right = "auto";
        panel.style.left = Math.max(0, ev.clientX - wrap.left - offX) + "px";
        panel.style.top = Math.max(0, ev.clientY - wrap.top - offY) + "px";
      }
      function up() { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); }
      window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
      e.preventDefault();
    });
  }

  function toast(msg, kind) {
    const t = $("toast"); t.textContent = msg; t.className = "toast " + (kind || ""); t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 3500);
  }

  boot();
})();
