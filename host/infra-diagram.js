/* RL Post-Training Canvas — Kubernetes architecture diagram.
 * Draws the model from RLInfra.build as nested boundaries with official icons:
 * AWS Cloud > Region > EKS cluster > namespace > node pools > workloads.
 * Icons: AWS Architecture Icons (aws.amazon.com/architecture/icons) and the
 * Kubernetes icon set (github.com/kubernetes/community/tree/master/icons).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLInfraDiagram = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const ICON = "vendor/icons/";
  const KIND_ICON = { job: "k8s/job.svg", indexedjob: "k8s/job.svg", rayjob: "k8s/job.svg", deployment: "k8s/deploy.svg" };
  const KIND_NAME = { job: "Job", indexedjob: "Indexed Job", rayjob: "RayJob", deployment: "Deployment" };
  // One colour and dash per kind of connection. The colours are the defaults; the
  // diagram toolbar lets the reader change them, and they are kept in this browser.
  const KINDS = { data: "data and files", sync: "weight sync", metric: "metrics", security: "identity and secrets", config: "configuration", control: "node scaling" };
  const DASH = { data: "", sync: "7 4", metric: "2 3", security: "6 3", config: "3 3", control: "8 3 2 3" };
  const COLORS = {
    light: { data: "#2563eb", sync: "#0891b2", metric: "#16a34a", security: "#dc2626", config: "#9333ea", control: "#d97706" },
    dark: { data: "#93c5fd", sync: "#22d3ee", metric: "#4ade80", security: "#f87171", config: "#c084fc", control: "#fbbf24" },
  };
  // Everything the diagram looks like is inside the SVG, so an exported file looks the same.
  const THEME = {
    light: { bg: "#ffffff", h: "#334155", frame: "#0f172a", cloud: "#475569", region: "#2563eb", eks: "#ea580c", ns: "#326ce5", gpu: "#059669", cpu: "#0284c7",
      card: "#f8fafc", cardStroke: "#cbd5e1", work: "#ffffff", t: "#0f172a", s: "#475569", i: "#1e293b", m: "#64748b", tag: "#fef3c7", tagStroke: "#d97706", tagt: "#78350f",
      note: "#0369a1", head: "#0f172a", num: "#0f172a", badge: "#ffffff", mono: "#ffffff", eksFill: "rgba(234,88,12,.04)", nsFill: "rgba(50,108,229,.05)", gpuFill: "rgba(5,150,105,.05)", cpuFill: "rgba(2,132,199,.05)" },
    dark: { bg: "#0b1220", h: "#cbd5e1", frame: "#e2e8f0", cloud: "#cbd5e1", region: "#60a5fa", eks: "#FF9900", ns: "#326ce5", gpu: "#34d399", cpu: "#38bdf8",
      card: "#1e293b", cardStroke: "#475569", work: "#1e293b", t: "#f1f5f9", s: "#cbd5e1", i: "#e2e8f0", m: "#cbd5e1", tag: "rgba(251,191,36,.16)", tagStroke: "#b45309", tagt: "#fde68a",
      note: "#7dd3fc", head: "#f8fafc", num: "#f1f5f9", badge: "#0b1220", mono: "#ffffff", eksFill: "rgba(255,153,0,.05)", nsFill: "rgba(50,108,229,.08)", gpuFill: "rgba(52,211,153,.07)", cpuFill: "rgba(56,189,248,.07)" },
  };
  function styleBlock(T) {
    return `<style>
      text { font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; }
      .id-h { fill: ${T.h}; font-size: 11px; font-weight: 700; } .id-frame { fill: ${T.frame}; font-size: 12px; font-weight: 700; }
      .id-cloud { fill: none; stroke: ${T.cloud}; stroke-width: 1.2; } .id-region { fill: none; stroke: ${T.region}; stroke-dasharray: 6 4; }
      .id-eks { fill: ${T.eksFill}; stroke: ${T.eks}; stroke-width: 1.5; } .id-ns { fill: ${T.nsFill}; stroke: ${T.ns}; stroke-dasharray: 6 4; }
      .id-pool { stroke-dasharray: 5 4; } .id-pool.gpu { fill: ${T.gpuFill}; stroke: ${T.gpu}; } .id-pool.cpu { fill: ${T.cpuFill}; stroke: ${T.cpu}; }
      .id-card { fill: ${T.card}; stroke: ${T.cardStroke}; } .id-work { fill: ${T.work}; stroke: ${T.gpu}; stroke-width: 1.4; }
      .id-work.deployment { stroke: ${T.cpu}; } .id-work.rayjob { stroke: #db2777; }
      .id-iconbg { fill: #ffffff; }
      .id-t { fill: ${T.t}; font-size: 11.5px; font-weight: 700; } .id-s { fill: ${T.s}; font-size: 9.5px; } .id-i { fill: ${T.i}; font-size: 10px; }
      .id-m { fill: ${T.m}; font-size: 9.5px; font-style: italic; } .id-tag { fill: ${T.tag}; stroke: ${T.tagStroke}; } .id-tagt { fill: ${T.tagt}; font-size: 9px; }
      .id-mono { fill: ${T.mono}; font-size: 10px; font-weight: 800; } .id-num { fill: ${T.num}; font-size: 9px; font-weight: 700; }
      .id-note { fill: ${T.note}; font-size: 9.5px; } .id-head { fill: ${T.head}; font-size: 10px; font-weight: 700; }
      .id-link path { stroke-width: 1.7; } .id-link.hl path { stroke-width: 3.2; } .id-link.dim { opacity: .12; } .id-link.off { display: none; }
      .id-link { cursor: pointer; }
    </style>`;
  }

  function wrap(text, n) {
    const words = String(text).split(/\s+/), out = []; let cur = "";
    words.forEach(w => { if ((cur + " " + w).trim().length > n) { if (cur) out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); });
    if (cur) out.push(cur); return out;
  }

  function render(m, opts) {
    opts = opts || {};
    const theme = opts.theme === "dark" ? "dark" : "light", T = THEME[theme];
    const LINK_STYLE = Object.fromEntries(Object.keys(KINDS).map(k => [k, [(opts.colors || {})[k] || COLORS[theme][k], DASH[k]]]));
    const hidden = new Set(opts.hidden || []);
    // Your layout edits: moved boxes, moved line bends, flipped bends, box and line colours.
    const L = opts.layout || {};
    const mv = (id) => (L.moves || {})[id] || { dx: 0, dy: 0 };
    const boxStyle = (id) => { const c = (L.boxColors || {})[id]; return c ? ` style="stroke:${c};stroke-width:2;fill:${c}1a"` : ""; };
    const kids = {};             // frame id -> rectangles inside it, so a frame grows around moved boxes
    const addKid = (f, r) => { (kids[f] = kids[f] || []).push(r); };
    const grow = (f, x, y, w, h, pad) => { let x2 = x + w, y2 = y + h; (kids[f] || []).forEach(r => { x = Math.min(x, r.x - pad); y = Math.min(y, r.y - pad - 18); x2 = Math.max(x2, r.x + r.w + pad); y2 = Math.max(y2, r.y + r.h + pad); }); return { x, y, w: x2 - x, h: y2 - y }; };
    let svg = "", under = "";
    const box = {};               // id -> {x,y,w,h}
    const t = (x, y, s, cls, anchor) => `<text x="${x}" y="${y}" class="${cls}"${anchor ? ` text-anchor="${anchor}"` : ""}>${esc(s)}</text>`;
    const iconImg = (x, y, sz, file) => `<rect x="${x - 1}" y="${y - 1}" width="${sz + 2}" height="${sz + 2}" rx="4" class="id-iconbg"/><image x="${x}" y="${y}" width="${sz}" height="${sz}" href="${(opts.iconData || {})[file] || ICON + file}"/>`;
    const mono = (x, y, sz, txt, col) => `<rect x="${x}" y="${y}" width="${sz}" height="${sz}" rx="6" fill="${col}"/><text x="${x + sz / 2}" y="${y + sz / 2 + 4}" class="id-mono" text-anchor="middle">${esc(txt)}</text>`;
    // small card: icon + two text lines
    const card = (o, x0, y0, w, col, frameId) => {
      const lines = wrap(o.sub || "", Math.floor((w - 50) / 5.6)).slice(0, 2);
      const h = 34 + lines.length * 12;
      const x = x0 + mv(o.id).dx, y = y0 + mv(o.id).dy;
      box[o.id] = { x, y, w, h };
      if (frameId) addKid(frameId, box[o.id]);
      svg += `<g data-box="${esc(o.id)}"><title>${esc(o.label + (o.sub ? ": " + o.sub : ""))}</title><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" class="id-card"${boxStyle(o.id)}/>`
        + (o.icon ? iconImg(x + 8, y + 8, 28, o.icon) : mono(x + 8, y + 8, 28, o.mono || "?", col || "#475569"))
        + t(x + 44, y + 20, o.label, "id-t") + lines.map((l, i) => t(x + 44, y + 33 + i * 12, l, "id-s")).join("") + "</g>";
      return h;  // the flow layout advances by the box's height, wherever you moved it
    };
    const frame = (x, y, w, h, label, cls, iconFile) => {
      under += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" class="${cls}"/>`
        + (iconFile ? iconImg(x, y, 24, iconFile) : "") + t(x + (iconFile ? 30 : 10), y + 16, label, "id-frame");
    };

    // ---- left: outside AWS
    const LX = 20, LW = 190;
    let ly = 46;
    svg += t(LX, 30, "Outside AWS", "id-h");
    (m.external || []).forEach(o => { ly += card(o, LX, ly, LW, "#334155") + 12; });

    // ---- AWS cloud and region
    const AX = LX + LW + 30, AY = 16;
    let ay = AY + 54;
    const SX = AX + 18, SW = 200;
    (m.aws || []).forEach(o => { ay += card(o, SX, ay, SW, null, "region") + 14; });

    // ---- EKS cluster
    const CX = SX + SW + 30, CY = AY + 44;
    let cy = CY + 36;
    // add-ons row
    const AOW = 168;
    svg += t(CX + 14, cy + 4, "Cluster add-ons", "id-h");
    cy += 12;
    let ax = CX + 14, rowH = 0;
    const aoPerRow = Math.max(3, Math.floor((Math.max(1, m.poolList.length) * 318 + 10) / AOW));
    (m.addons || []).forEach((o, i) => {
      if (i && i % aoPerRow === 0) { cy += rowH + 10; ax = CX + 14; rowH = 0; }
      rowH = Math.max(rowH, card(o, ax, cy, AOW - 8, "#7c3aed", "eks")); ax += AOW;
    });
    cy += rowH + 22;
    // namespace
    const NX = CX + 14, NY = cy;
    let ny = NY + 30;
    const CFW = 156;
    let cx = NX + 14; rowH = 0;
    const perRow = Math.max(3, Math.min(7, (m.poolList.length * 300 + 40) / CFW | 0));
    (m.config || []).forEach((o, i) => {
      if (i && i % perRow === 0) { ny += rowH + 10; cx = NX + 14; rowH = 0; }
      rowH = Math.max(rowH, card(o, cx, ny, CFW - 8, null, "ns")); cx += CFW;
    });
    ny += rowH + 24;
    // node pools with their workloads
    const PW = 300;
    let px = NX + 14, poolBottom = ny;
    const workloadsOf = (p) => m.nodes.filter(n => p.gpu ? (n.group === "gpu" && (n.family || p.family) === p.family) : n.group === "cpu");
    const poolBoxes = [];
    m.poolList.forEach(p => {
      const top = ny;
      let wy = top + 52;
      workloadsOf(p).forEach(n => {
        let x = px + 14; const w = PW - 28;
        const subL = wrap(n.sub || "", 44), tags = (n.placement || []), mounts = n.mounts || [];
        const ins = (n.inside || []).flatMap(it => typeof it === "string" ? [{ l: "• " + it, c: "id-i" }]
          : [{ l: "• " + it.t, c: "id-i" }, ...(it.note ? [{ l: "   → " + it.note, c: "id-note" }] : [])]);
        if (n.heading && ins.length) ins.unshift({ l: n.heading, c: "id-head" });
        const mL = mounts.length ? wrap("mounts: " + mounts.join(" · "), 50) : [];
        const h = 40 + subL.length * 12 + (ins.length ? 6 + ins.length * 13 : 0) + (tags.length ? 8 + tags.length * 15 : 0) + (mL.length ? 6 + mL.length * 12 : 0);
        const ox = x, oy = wy;
        { const d = mv(n.id); x += d.dx; wy += d.dy; }
        box[n.id] = { x, y: wy, w, h };
        addKid("pool-" + p.family, box[n.id]);
        let g = `<g data-box="${esc(n.id)}"><title>${esc(n.label)}</title><rect x="${x}" y="${wy}" width="${w}" height="${h}" rx="9" class="id-work ${esc(n.kind)}"${boxStyle(n.id)}/>`
          + iconImg(x + 8, wy + 8, 26, KIND_ICON[n.kind] || "k8s/pod.svg") + iconImg(x + w - 30, wy + 8, 22, "k8s/pod.svg")
          + t(x + 40, wy + 20, n.label, "id-t") + subL.map((l, i) => t(x + 40, wy + 33 + i * 12, l, "id-s")).join("");
        let yy = wy + 36 + subL.length * 12;
        if (ins.length) { yy += 6; ins.forEach(l => { g += t(x + 14, yy + 4, l.l, l.c); yy += 13; }); }
        if (tags.length) { yy += 6; tags.forEach(l => { const tw = Math.min(w - 24, 10 + l.length * 5.4); g += `<rect x="${x + 12}" y="${yy - 6}" width="${tw}" height="13" rx="6" class="id-tag"/>` + t(x + 17, yy + 4, l, "id-tagt"); yy += 15; }); }
        if (mL.length) { yy += 6; mL.forEach(l => { g += t(x + 14, yy + 4, l, "id-m"); yy += 12; }); }
        svg += g + "</g>";
        x = ox; wy = oy + h + 12;
      });
      const h0 = Math.max(110, wy - top + 4);
      const g2 = grow("pool-" + p.family, px, top, PW, h0, 12);
      frame(g2.x, g2.y, g2.w, g2.h, p.label, p.gpu ? "id-pool gpu" : "id-pool cpu", "k8s/node.svg");
      under += t(g2.x + 30, g2.y + 30, p.sub, "id-s") + t(g2.x + 30, g2.y + 42, p.taint, "id-s");
      poolBoxes.push(g2);
      box["pool-" + p.family] = g2;
      addKid("ns", g2);
      poolBottom = Math.max(poolBottom, top + h0); px += PW + 18;
    });
    const nsW = Math.max(px - NX + 0, perRow * CFW + 28), nsH = poolBottom - NY + 16;
    const nsF = grow("ns", NX, NY, nsW, nsH, 14);
    frame(nsF.x, nsF.y, nsF.w, nsF.h, "Namespace rl-canvas", "id-ns", "k8s/ns.svg");
    addKid("eks", nsF);
    const cW = Math.max(nsW + 28, Math.min(m.addons.length, aoPerRow) * AOW + 28), cH = NY + nsH + 16 - CY;
    const eF = grow("eks", CX, CY, cW, cH, 14);
    frame(eF.x, eF.y, eF.w, eF.h, "Amazon EKS cluster", "id-eks", "aws/Arch_Amazon-Elastic-Kubernetes-Service_48.svg");
    addKid("region", eF);
    const rW = CX + cW + 16 - (AX + 8), rH = Math.max(cH + 40, ay - AY - 20);
    const rF = grow("region", AX + 8, AY + 28, rW, rH, 14);
    frame(rF.x, rF.y, rF.w, rF.h, "Region " + (m.region || "us-west-2"), "id-region", "aws/Region_32.svg");
    frame(rF.x - 8, rF.y - 28, rF.w + 16, rF.h + 38, "AWS Cloud", "id-cloud", "aws/AWS-Cloud-logo_32_Dark.svg");
    let W = Math.max(AX + rW + 40, rF.x + rF.w + 40), H = Math.max(AY + rH + 60, rF.y + rF.h + 40, ly + 20);
    Object.values(box).forEach(b => { if (b) { W = Math.max(W, b.x + b.w + 30); H = Math.max(H, b.y + b.h + 30); } });

    // ---- connections, numbered
    box.pools = poolBoxes.length ? { x: poolBoxes[0].x, y: poolBoxes[0].y, w: px - poolBoxes[0].x - 18, h: 50 } : null;
    box.workloads = box.pools;
    const all = [...(m.infraLinks || []), ...(m.links || [])];
    const seen = new Set(); const legend = []; let lines = "", k = 0;
    const center = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    all.forEach(l => {
      const a = box[l.from], b = box[l.to]; if (!a || !b) return;
      const key = l.from + ">" + l.to + ">" + l.label; if (seen.has(key)) return; seen.add(key); k++;
      const [col0, dash] = LINK_STYLE[l.kind] || LINK_STYLE.data;
      const col = (L.linkColors || {})[key] || col0;
      const bend = (L.bends || {})[key] || { dx: 0, dy: 0 }, flip = !!(L.flips || {})[key];
      const ca = center(a), cb = center(b);
      let d, mid;
      const sideBySide = a.x + a.w < b.x - 4 || b.x + b.w < a.x - 4;
      if (sideBySide !== flip) {                                // side by side: leave right/left side (or flipped by you)
        const toRight = ca.x < cb.x, x1 = toRight ? a.x + a.w : a.x, x2 = toRight ? b.x : b.x + b.w;
        const y1 = Math.min(a.y + a.h - 6, Math.max(a.y + 6, cb.y)), y2 = Math.min(b.y + b.h - 6, Math.max(b.y + 6, ca.y));
        const mx = (x1 + x2) / 2 + ((k % 9) - 4) * 6 + bend.dx;
        d = `M${x1},${y1} H${mx} V${y2} H${x2}`; mid = { x: mx, y: (y1 + y2) / 2 };
      } else {                                                  // one above the other: leave bottom/top
        const D = ca.y < cb.y, y1 = D ? a.y + a.h : a.y, y2 = D ? b.y : b.y + b.h;
        const x1 = Math.min(a.x + a.w - 10, Math.max(a.x + 10, cb.x)), x2 = Math.min(b.x + b.w - 10, Math.max(b.x + 10, ca.x));
        const my = (y1 + y2) / 2 + ((k % 9) - 4) * 5 + bend.dy;
        d = `M${x1},${y1} V${my} H${x2} V${y2}`; mid = { x: (x1 + x2) / 2, y: my };
      }
      const kind = LINK_STYLE[l.kind] ? l.kind : "data";
      lines += `<g class="id-link${hidden.has(kind) ? " off" : ""}" data-n="${k}" data-kind="${kind}" data-key="${esc(key)}"><title>${k}. ${esc(l.label)}</title><path d="${d}" fill="none" stroke="${col}" ${dash ? `stroke-dasharray="${dash}"` : ""} marker-end="url(#ida-${kind})"/>`
        + `<circle cx="${mid.x}" cy="${mid.y}" r="8" fill="${T.badge}" stroke="${col}" stroke-width="1.5" data-bend="1"/><text x="${mid.x}" y="${mid.y + 3.5}" class="id-num" text-anchor="middle">${k}</text></g>`;
      const nm = (id) => { const all2 = [...m.aws, ...m.external, ...m.addons, ...m.config, ...m.nodes, ...m.poolList]; const o = all2.find(x => x.id === id); return id === "pools" ? "the node pools" : id === "workloads" ? "the training and serving pods" : (o ? o.label : id); };
      legend.push(`<div class="id-row" data-n="${k}" data-kind="${kind}"><span class="id-k" style="border-color:${col};border-top-style:${dash ? "dashed" : "solid"}"></span><b>${k}</b> ${esc(nm(l.from))} → ${esc(nm(l.to))}: ${esc(l.label)}</div>`);
    });
    const keyHtml = Object.entries(KINDS).map(([k2, v]) => `<label class="id-key${hidden.has(k2) ? " off" : ""}" title="Click the name to show or hide these lines; click the colour to change it">`
      + `<input type="color" data-color="${k2}" value="${LINK_STYLE[k2][0]}"><span class="id-k" style="border-color:${LINK_STYLE[k2][0]};border-top-style:${LINK_STYLE[k2][1] ? "dashed" : "solid"}"></span><span data-toggle="${k2}">${v}</span></label>`).join("");
    const markers = Object.keys(KINDS).map(k2 => `<marker id="ida-${k2}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${LINK_STYLE[k2][0]}"/></marker>`).join("");
    const svgText = `<svg class="id-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${styleBlock(T)}
      <defs>${markers}</defs><rect x="0" y="0" width="${W}" height="${H}" fill="${T.bg}"/>
      ${under}${lines}${svg}</svg>`;
    if (opts.svgOnly) return svgText;
    return `<div class="id-bar">
        <button data-zoom="in" title="Zoom in">＋</button><button data-zoom="out" title="Zoom out">－</button><button data-zoom="fit" title="Fit the whole diagram">Fit</button><button data-zoom="100" title="Actual size">100%</button>
        <span class="id-sep"></span><button data-theme="${theme === "light" ? "dark" : "light"}">${theme === "light" ? "Dark background" : "Light background"}</button>
        <button data-colors="reset" title="Back to the default colours">Default colours</button>
        <span class="id-sep"></span><button data-edit="1" class="${opts.editing ? "on" : ""}">${opts.editing ? "Done editing" : "Edit layout"}</button>
        ${opts.editing ? `<button data-reset-layout="1" title="Put every box and line back where the canvas placed it">Reset layout</button>` : ""}
        <span class="id-sep"></span><button data-export="svg">Export SVG</button><button data-export="png">Export PNG</button>
        <span class="id-hint">${opts.editing ? "Drag a box to move it. Drag a line's number to move its bend. Click a box or a line to change its colour." : "Scroll to zoom, drag to move. Click a line, its number or a row below to highlight it."}</span></div>
      <div class="id-pick" hidden></div>
      <div class="id-wrap ${theme}${opts.editing ? " editing" : ""}" style="background:${T.bg}">${svgText}</div>
      <div class="id-keys">${keyHtml}</div>
      <div class="id-legend"><b>Numbered connections</b>${legend.join("")}</div>
      <p class="dim" style="font-size:11px">Icons: AWS Architecture Icons; Kubernetes icon set (Apache-2.0 / CC-BY-4.0).</p>`;
  }
  // ---------------------------------------------------------------- interaction
  // Zoom and pan change the SVG viewBox (so text stays sharp); highlight dims every other line.
  const PREF = "rlc-infra-diagram";
  function prefs() { try { return JSON.parse(localStorage.getItem(PREF) || "{}"); } catch (e) { return {}; } }
  function savePrefs(p) { try { localStorage.setItem(PREF, JSON.stringify(p)); } catch (e) { /* private mode */ } }
  function mount(el, m, designKey) {
    let p = prefs(), vb = null, picked = null, editing = false;
    const key = String(designKey || "default");
    const layout = () => { p.layouts = p.layouts || {}; return (p.layouts[key] = p.layouts[key] || {}); };
    const opts = (extra) => ({ theme: p.theme, colors: (p.colors || {})[p.theme || "light"], hidden: p.hidden, layout: (p.layouts || {})[key], ...extra });
    const draw = () => {
      el.innerHTML = render(m, opts({ editing }));
      const svg = el.querySelector(".id-svg"), wrap = el.querySelector(".id-wrap");
      const W = svg.viewBox.baseVal.width, H = svg.viewBox.baseVal.height;
      svg.removeAttribute("width"); svg.removeAttribute("height");
      svg.style.width = "100%"; svg.style.height = "100%";
      const fit = () => { vb = { x: 0, y: 0, w: W, h: H }; apply(); };
      const apply = () => svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
      const zoom = (f, cx, cy) => { const r = wrap.getBoundingClientRect(); const px = cx == null ? .5 : (cx - r.left) / r.width, py = cy == null ? .5 : (cy - r.top) / r.height;
        const nw = Math.min(W * 4, Math.max(W / 12, vb.w / f)), nh = nw * vb.h / vb.w; vb = { x: vb.x + (vb.w - nw) * px, y: vb.y + (vb.h - nh) * py, w: nw, h: nh }; apply(); };
      if (vb) apply(); else fit();
      wrap.addEventListener("wheel", (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); }, { passive: false });
      let drag = null;
      // dragging: the view (pan), or in edit mode a box or a line's bend
      const units = () => vb.w / wrap.getBoundingClientRect().width;
      wrap.addEventListener("mousedown", (e) => {
        const bendEl = editing && e.target.closest("[data-bend]"), boxEl = editing && !bendEl && e.target.closest("[data-box]");
        if (bendEl) { const g = bendEl.closest(".id-link"); drag = { kind: "bend", key: g.dataset.key, el: g, x: e.clientX, y: e.clientY }; e.preventDefault(); return; }
        if (boxEl) { drag = { kind: "box", id: boxEl.dataset.box, el: boxEl, x: e.clientX, y: e.clientY }; e.preventDefault(); return; }
        if (e.target.closest(".id-link")) return;
        drag = { kind: "pan", x: e.clientX, y: e.clientY, vb: { ...vb } }; wrap.classList.add("grab");
      });
      wrap.addEventListener("mousemove", (e) => {
        if (!drag) return;
        if (drag.kind === "pan") { const r = wrap.getBoundingClientRect(); vb.x = drag.vb.x - (e.clientX - drag.x) * vb.w / r.width; vb.y = drag.vb.y - (e.clientY - drag.y) * vb.h / r.height; apply(); return; }
        const dx = (e.clientX - drag.x) * units(), dy = (e.clientY - drag.y) * units();
        drag.moved = Math.abs(dx) + Math.abs(dy) > 2;
        drag.el.setAttribute("transform", `translate(${dx},${dy})`); drag.dx = dx; drag.dy = dy;
      });
      wrap.onmouseup = () => {
        const d = drag; drag = null; wrap.classList.remove("grab");
        if (!d || d.kind === "pan") return;
        if (!d.moved) { select(d.kind, d.kind === "box" ? d.id : d.key); return; }
        const L = layout(), bag = d.kind === "box" ? (L.moves = L.moves || {}) : (L.bends = L.bends || {}), id = d.kind === "box" ? d.id : d.key;
        const cur = bag[id] || { dx: 0, dy: 0 };
        bag[id] = { dx: Math.round(cur.dx + d.dx), dy: Math.round(cur.dy + d.dy) };
        savePrefs(p); draw();
      };
      // the colour panel for the box or line you clicked in edit mode
      const select = (kind, id) => {
        const box = el.querySelector(".id-pick"); const L = layout();
        if (kind === "box") {
          const cur = (L.boxColors || {})[id] || "#2563eb";
          box.innerHTML = `<b>Box</b> <label>colour <input type="color" value="${cur}" data-pick="box"></label> <button data-pick-reset="box">Default colour</button> <button data-pick-home="box">Back to its place</button> <button data-pick-close>Close</button>`;
        } else {
          const cur = (L.linkColors || {})[id] || (el.querySelector(`.id-link[data-key="${CSS.escape(id)}"] path`) || {}).getAttribute?.("stroke") || "#2563eb";
          box.innerHTML = `<b>Line</b> <label>colour <input type="color" value="${cur}" data-pick="line"></label> <button data-pick-flip>Turn the bend the other way</button> <button data-pick-reset="line">Default colour</button> <button data-pick-home="line">Straighten</button> <button data-pick-close>Close</button>`;
        }
        box.hidden = false;
        const bag = (name) => (L[name] = L[name] || {});
        box.querySelector("[data-pick]").onchange = (e) => { bag(kind === "box" ? "boxColors" : "linkColors")[id] = e.target.value; savePrefs(p); draw(); select(kind, id); };
        box.querySelector("[data-pick-reset]").onclick = () => { delete bag(kind === "box" ? "boxColors" : "linkColors")[id]; savePrefs(p); draw(); };
        box.querySelector("[data-pick-home]").onclick = () => { delete bag(kind === "box" ? "moves" : "bends")[id]; savePrefs(p); draw(); };
        const fl = box.querySelector("[data-pick-flip]"); if (fl) fl.onclick = () => { const f = bag("flips"); f[id] = !f[id]; savePrefs(p); draw(); select(kind, id); };
        box.querySelector("[data-pick-close]").onclick = () => { box.hidden = true; };
      };
      el.querySelector("[data-edit]").onclick = () => { editing = !editing; draw(); };
      const rl = el.querySelector("[data-reset-layout]"); if (rl) rl.onclick = () => { if (p.layouts) delete p.layouts[key]; savePrefs(p); draw(); };
      el.querySelectorAll("[data-zoom]").forEach(b => b.onclick = () => { const z = b.dataset.zoom; if (z === "in") zoom(1.3); else if (z === "out") zoom(1 / 1.3); else if (z === "fit") fit();
        else { const r = wrap.getBoundingClientRect(); vb = { x: 0, y: 0, w: r.width, h: r.height }; apply(); } });
      const highlight = (n) => { picked = picked === n ? null : n;
        el.querySelectorAll(".id-link").forEach(g => { g.classList.toggle("hl", g.dataset.n === picked); g.classList.toggle("dim", !!picked && g.dataset.n !== picked); });
        el.querySelectorAll(".id-row").forEach(r => r.classList.toggle("on", r.dataset.n === picked)); };
      el.querySelectorAll(".id-link").forEach(g => g.onclick = (e) => { e.stopPropagation(); if (!editing) highlight(g.dataset.n); });
      el.querySelectorAll(".id-row").forEach(r => r.onclick = () => highlight(r.dataset.n));
      if (picked) { const n = picked; picked = null; highlight(n); }
      el.querySelectorAll("[data-toggle]").forEach(s => s.onclick = (e) => { e.preventDefault(); const k = s.dataset.toggle; const h = new Set(p.hidden || []); h.has(k) ? h.delete(k) : h.add(k); p.hidden = [...h]; savePrefs(p); draw(); });
      el.querySelectorAll("[data-color]").forEach(inp => inp.onchange = () => { const th = p.theme || "light"; p.colors = p.colors || {}; p.colors[th] = { ...(p.colors[th] || {}), [inp.dataset.color]: inp.value }; savePrefs(p); draw(); });
      el.querySelector("[data-colors]").onclick = () => { if (p.colors) delete p.colors[p.theme || "light"]; savePrefs(p); draw(); };
      el.querySelector("[data-theme]").onclick = (e) => { p.theme = e.target.dataset.theme; savePrefs(p); draw(); };
      el.querySelectorAll("[data-export]").forEach(b => b.onclick = () => exportAs(b.dataset.export, m, opts(), b));
    };
    draw();
  }
  // Export: icons are embedded as data URLs so the file shows them anywhere.
  async function exportAs(kind, m, p, btn) {
    const old = btn.textContent; btn.textContent = "Preparing…"; btn.disabled = true;
    try {
      const files = new Set(); const probe = render(m, { ...p, svgOnly: true });
      probe.replace(/href="vendor\/icons\/([^"]+)"/g, (_, f) => { files.add(f); return _; });
      const iconData = {};
      await Promise.all([...files].map(async f => { const r = await fetch(ICON + f); const b = await r.blob();
        iconData[f] = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); }); }));
      const svgText = render(m, { ...p, iconData, svgOnly: true });
      const name = "rl-canvas-infrastructure";
      if (kind === "svg") return save(new Blob([svgText], { type: "image/svg+xml" }), name + ".svg");
      const img = new Image(); const url = URL.createObjectURL(new Blob([svgText], { type: "image/svg+xml" }));
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const scale = 2, c = document.createElement("canvas"); c.width = img.width * scale; c.height = img.height * scale;
      const ctx = c.getContext("2d"); ctx.scale(scale, scale); ctx.drawImage(img, 0, 0); URL.revokeObjectURL(url);
      await new Promise(res => c.toBlob(b => { save(b, name + ".png"); res(); }, "image/png"));
    } catch (e) { alert("Could not export the diagram: " + e.message); }
    finally { btn.textContent = old; btn.disabled = false; }
  }
  function save(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1500); }
  // ---------------------------------------------------------------- the same architecture as a canvas document
  // Every box becomes a canvas part of an infra_* type, every frame (AWS Cloud, EKS cluster,
  // namespace, node pool) a canvas box, every connection a canvas line. Ids are stable, so
  // the layout you arrange (positions, bends, colours, labels) is kept per design and put back.
  const TYPE_OF = { s3: "infra_s3", iam: "infra_iam", ecr: "infra_ecr", judge: "infra_bedrock", hub: "infra_hf", tracker: "infra_tracker",
    karpenter: "infra_automode", nvidia: "infra_nvidia", podid: "infra_podid", kuberay: "infra_kuberay", gvisor: "infra_gvisor", nitro: "infra_nitro", keda: "infra_keda", sqs: "infra_sqs",
    sa: "infra_sa", secret: "infra_secret", cm: "infra_script", pvc: "infra_settings", netpol: "infra_netpol", quota: "infra_quota" };
  const KIND_TYPE = { job: "infra_job", indexedjob: "infra_job", rayjob: "infra_rayjob", deployment: "infra_deployment", storage: "infra_s3", external: "infra_hf" };
  const PATTERN = { data: "solid", sync: "dashed", metric: "dotted", security: "dashed", config: "dotted", control: "dashed" };
  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  // Which part of the deployment kit creates each part: whole files, or one step of setup.sh.
  function codeFor(id, files) {
    const F = files || {};
    // Each piece of code comes with a plain-English explanation of what it does when it runs.
    const step = (marker, part, explain) => {
      const t = F["deploy/setup.sh"] || "", i = t.indexOf(`step "${marker}`); if (i < 0) return null;
      const j = t.indexOf('\nstep "', i + 5);
      return { file: "deploy/setup.sh", part, explain, text: t.slice(i, j < 0 ? undefined : j).trim() };
    };
    const whole = (name, part, explain) => F[name] ? { file: name, part, explain, text: F[name] } : null;
    // only the lines of a file that match, e.g. the Bedrock permission inside the IAM role step
    const lines = (name, re, part, explain) => { const t = F[name] || ""; const ls = t.split("\n").filter(l => re.test(l)); return ls.length ? { file: name, part, explain, text: ls.join("\n") } : null; };
    const matching = (re, part, explain) => Object.keys(F).filter(f => re.test(f)).sort().map(f => whole(f, part, explain));
    const NS_FILE = "This file is applied by run.sh. It creates the namespace rl-canvas, a separate area of the cluster for this pipeline. It creates the ServiceAccount rl-trainer, the identity every pod runs as; setup.sh links that identity to the IAM role, so the pods get exactly the AWS permissions of that role and no others. It also sets a ResourceQuota: a ceiling on how many GPUs pods in this namespace may ask for, so a mistake cannot start dozens of GPU machines.";
    const CLUSTER_FILE = "This is the cluster description eksctl reads. It names the cluster, its Region and Kubernetes version, and switches on EKS Auto Mode. In Auto Mode AWS runs the parts every cluster needs for you: it adds and removes machines as pods need them (Karpenter), installs the NVIDIA GPU driver and device plugin, and runs the agent that hands IAM roles to pods. The two built-in node pools carry the small system pods; GPU machines only appear when a GPU job asks for one.";
    const JOB_FILE = "This Kubernetes Job runs one training stage on one GPU machine, then stops. When run.sh applies it, Auto Mode starts a GPU machine of the right type if none is free. The pod then: downloads your Project Code bundle from S3 and unpacks it; downloads the model of an earlier stage if this stage starts from one; runs the exported training script for this stage only; copies the trained model to s3://<bucket>/runs/<stage>/model and the log, metrics and reward log to runs/<stage>/out, even when training failed. run.sh waits for it to finish before starting the next stage. The GPU machine is removed 5 minutes after the pod ends.";
    const map = {
      s3: [step("S3 bucket", "creates the bucket",
        "Checks whether the bucket already exists. If not, it creates it in your Region, blocks all public access, and tags it so you can find it. S3 encrypts it by default. Every job reads your code and data from this bucket and writes its results back to it.")],
      iam: [step("IAM role for the pods", "creates the role and links it to the pods",
        "Creates an IAM role that only the EKS Pod Identity service can take on. It gives that role permission to list the bucket and read and write files in it, and, when a part calls Bedrock, permission to call Bedrock models. Then it links the role to the rl-trainer ServiceAccount in the rl-canvas namespace, so every training pod gets these permissions automatically and no access keys are ever stored.")],
      judge: [lines("deploy/setup.sh", /BEDROCK/, "the Bedrock permission, inside the IAM role step",
        "These lines add one extra permission to the pods' IAM role: they may call Amazon Bedrock models (InvokeModel). It is only added because a part of this pipeline uses a judge."),
        lines("k8s/02-settings.yaml", /JUDGE|BEDROCK/i, "which judge models your code calls",
        "These settings become environment variables in every job. Your code reads them to know which Bedrock model judges answers during training, which stronger model scores the final evaluation, and when to stop the run because too many judge calls failed.")],
      hub: [],
      ecr: [step("Trainer image", "creates the repository and builds the image",
        "Creates the image repository rl-canvas-trainer in Amazon ECR, unless it exists. If the image is not there yet, it creates a small IAM role for AWS CodeBuild, uploads the Dockerfile to S3, and asks CodeBuild to build the image in the cloud and push it to the repository (about 15 minutes). Nothing large is built on your computer."),
        whole("k8s/Dockerfile", "what is in the image",
        "The recipe for the trainer image: it starts from vLLM's official image, which already has CUDA, PyTorch and vLLM, and adds TRL, datasets, accelerate and the AWS command-line tool. Every training and evaluation pod runs this image."),
        whole("deploy/buildspec.yml", "how CodeBuild builds it",
        "The instructions CodeBuild follows: sign in to ECR, build the image from the Dockerfile, and push it.")],
      karpenter: [whole("deploy/cluster.yaml", "Auto Mode is switched on here", CLUSTER_FILE),
        step("EKS Auto Mode cluster", "creates the cluster",
        "If the cluster does not exist, it fills your names into cluster.yaml and runs eksctl, which creates the cluster and its network in about 20 minutes. If it exists, it only connects kubectl to it.")],
      nvidia: [whole("deploy/cluster.yaml", "built into Auto Mode nodes; nothing to install", CLUSTER_FILE)],
      podid: [whole("deploy/cluster.yaml", "built into Auto Mode; nothing to install", CLUSTER_FILE)],
      sa: [whole("k8s/00-namespace-access.yaml", "", NS_FILE)], quota: [whole("k8s/00-namespace-access.yaml", "", NS_FILE)],
      secret: [whole("k8s/01-secrets.yaml", "the shape; not applied as is",
        "Shows what the Secret looks like: a place for tokens such as HF_TOKEN that the pods read as environment variables. run.sh does not apply this file, because an empty or placeholder token would make even public downloads fail."),
        step("Namespace", "creates the Secret only when a token is set",
        "Creates the namespace, and creates the Secret only when you have a Hugging Face token (saved in the canvas or from huggingface-cli login). The token goes straight from your computer into the cluster; it is never written into a file of the kit.")],
      pvc: [whole("k8s/02-settings.yaml", "run.sh fills in the YOUR_ values",
        "A ConfigMap: a list of settings that every job reads as environment variables. It holds the bucket name, the Region, which upload of your Project Code to unpack, where to put model downloads, and the settings your own parts asked for (for example which judge models to use). run.sh fills in the YOUR_ values from your account and project settings before applying it.")],
      netpol: [whole("k8s/04-network-policies.yaml", "",
        "Network rules: pods in the rl-canvas namespace may receive traffic only from other pods in the same namespace. When there is a code sandbox, it may receive requests but send nothing out, so model-written code cannot reach the internet.")],
      cm: [whole("k8s/05-training-script.yaml", "",
        "Puts the exported training script into the cluster as a ConfigMap and mounts it at /app/train_trl.py in every training pod. Each job runs only its own stage of the script.")],
      nitro: [whole("deploy/cluster.yaml", "built into Auto Mode; nothing to install", "Nothing to install: EKS Auto Mode includes the Nitro Sandbox runtime on clusters with Kubernetes 1.36 or later. A pod asks for it with runtimeClassName: isolated-sandbox, and Auto Mode starts a machine type that supports it.")],
      sandbox: [whole("k8s/06-code-sandbox.yaml", "", "A small server that runs model-written code against tests. Each pod runs in its own Nitro Sandbox, a small virtual machine, with no service account and no outgoing network.")],
      tracker: [whole("k8s/07-tracker.yaml", "", "Runs the experiment tracker as a server in the cluster, so you can watch training curves.")],
      eval: matching(/^k8s\/90-evaluation/, "", "This Job runs after the last training stage, on one GPU. It downloads your Project Code and the trained model from S3, runs your evaluation command (for example: write answers to the held-out prompts and score them with the final judge), and copies everything it wrote to s3://<bucket>/runs/evaluation/out."),
      serve: [whole("k8s/95-serving.yaml", "", "Runs the trained model behind an API: it downloads the model from S3 and starts the serving engine. A Service gives the pods one address inside the cluster.")],
      "g-cloud": [whole("deploy/config.env", "your account, Region and names",
        "The settings every script reads: your AWS profile and Region, the cluster and bucket names, your project folder and the size of the trial run. Deploy fills them in from your Account and Project settings."),
        whole("deploy/setup.sh", "creates everything outside Kubernetes",
        "Run once. In order: checks your account and GPU quota, creates the bucket, builds the trainer image with CodeBuild, creates the EKS Auto Mode cluster, creates the GPU NodeClass, creates the IAM role for the pods and links it to them, and creates the namespace. Every step skips what already exists, so it is safe to run again.")],
      "g-eks": [whole("deploy/cluster.yaml", "", CLUSTER_FILE),
        step("EKS Auto Mode cluster", "creates the cluster", "If the cluster does not exist, it fills your names into cluster.yaml and runs eksctl (about 20 minutes). If it exists, it only connects kubectl to it.")],
      "g-ns": [whole("k8s/00-namespace-access.yaml", "", NS_FILE)],
    };
    let out = map[id];
    if (!out && /^pool-|^g-pool-/.test(id)) out = [whole("k8s/03-node-pools.yaml", "",
        "A NodePool tells Auto Mode which machines it may start for GPU pods: here only this instance family, with exactly the number of GPUs one pod asks for, on-demand. Machines get a taint so only pods that ask for a GPU land on them, a limit on the total GPUs, and are removed 5 minutes after they are empty."),
      step("GPU NodeClass", "the NodeClass the pool uses",
        "Copies the cluster's default NodeClass (network, security groups, machine role) and gives the copy a 200 GiB disk, room for the large trainer image and model downloads. The NodePool uses this copy.")];
    let mm;
    if (!out && (mm = /^w(\d+)$/.exec(id))) out = matching(new RegExp(`^k8s\\/${10 + Number(mm[1])}-stage${mm[1]}-2-`), "", JOB_FILE);
    if (!out && (mm = /^vllm(\d+)$/.exec(id))) out = matching(new RegExp(`^k8s\\/${10 + Number(mm[1])}-stage${mm[1]}-1-`), "",
      "A separate vLLM server on its own GPUs: the trainer sends it prompts and gets answers back, and after each update sends it the new weights. run.sh starts it before the stage and removes it after.");
    return (out || []).filter(Boolean);
  }
  function toCanvas(m, layout, theme) {
    const colors = COLORS[theme === "dark" ? "dark" : "light"];
    const nodes = [], edges = [], groups = [];
    // AWS services and outside services the kit uses but does not create
    const MANAGED = { judge: "Not created by the kit: Amazon Bedrock is a managed AWS service that is already there. The kit only gives the pods permission to call it and tells your code which models to use:",
      hub: "Not created by the kit: the Hugging Face Hub is a public service. The jobs download the base model and public datasets from it.",
      // Parts EKS Auto Mode runs itself: no file of the kit creates them; deploy/cluster.yaml only turns Auto Mode on.
      nvidia: "Not created by any file: EKS Auto Mode installs the NVIDIA driver and device plugin on every GPU machine it starts. The only setting the kit writes is autoModeConfig enabled: true in deploy/cluster.yaml, below. A pod gets a GPU by asking for nvidia.com/gpu in its manifest:",
      karpenter: "Not created by any file: EKS Auto Mode runs its own managed Karpenter. The kit turns Auto Mode on in deploy/cluster.yaml, below, and describes the GPU machines it may start in k8s/03-node-pools.yaml:",
      podid: "Not created by any file: EKS Auto Mode runs the Pod Identity agent on every machine. The kit turns Auto Mode on in deploy/cluster.yaml, below, and links the ServiceAccount to the IAM role in deploy/setup.sh:",
      nitro: "Not created by any file: EKS Auto Mode provides the Nitro Sandbox runtime from Kubernetes 1.36. The kit turns Auto Mode on in deploy/cluster.yaml, below; a pod asks for it with runtimeClassName in its manifest:" };
    // The Kubernetes kind of each namespace object, printed under its name so the icon is never a guess.
    const KIND_OF = { sa: "ServiceAccount", secret: "Secret", cm: "ConfigMap", pvc: "ConfigMap", netpol: "NetworkPolicy", quota: "ResourceQuota" };
    const add = (id, type, label, x, y, info) => { nodes.push({ id, type_id: type, label, x, y, info: info || [], code: codeFor(id, m.files), ...(KIND_OF[id] ? { kind_label: KIND_OF[id] } : {}), ...(MANAGED[id] ? { code_title: MANAGED[id] } : {}) }); return id; };
    // outside AWS, AWS services
    (m.external || []).forEach((o, i) => add(o.id, TYPE_OF[o.id] || "infra_hf", o.label, 0, 140 + i * 96, [o.sub]));
    (m.aws || []).forEach((o, i) => add(o.id, TYPE_OF[o.id] || "infra_s3", o.label, 280, 140 + i * 96, [o.sub]));
    // the cluster, drawn the way it runs: pool -> machine -> pod -> containers
    const X0 = 600, Y0 = 150;
    const cpuPods = (m.nodes || []).filter(n => n.group === "cpu");
    const kedaPod = (m.addons || []).some(o => o.id === "keda");
    const addonList = (m.addons || []).filter(o => o.id !== "keda");   // KEDA is a pod on your CPU machines, drawn there
    const addonIds = addonList.map((o, i) => add(o.id, TYPE_OF[o.id] || "infra_automode", o.label, X0 + 30 + i * 210, Y0, [o.sub]));
    // The namespace is a name, not a place: its settings and identity sit in their own frame,
    // and each pod lists the ones it uses.
    const cfgIds = (m.config || []).map((o, i) => add(o.id, TYPE_OF[o.id] || "infra_script", o.label, X0 + 50 + (i % 3) * 210, Y0 + 150 + Math.floor(i / 3) * 96, [o.sub]));
    const cfgOf = Object.fromEntries((m.config || []).map(o => [o.id, o]));
    const podSpec = (n) => {
      const lines = [];
      if (cfgOf.sa) lines.push(`runs as ServiceAccount ${cfgOf.sa.label} → the IAM role (Pod Identity)`);
      if (cfgOf.pvc) lines.push(`settings: ConfigMap ${cfgOf.pvc.label}, as environment variables`);
      if (cfgOf.secret && n.group === "gpu") lines.push(`secret: ${cfgOf.secret.label} (HF_TOKEN)`);
      if (cfgOf.cm && /^w\d+$/.test(n.id) && !n.noScript) lines.push(`script: ConfigMap ${cfgOf.cm.label}, mounted at /app`);
      lines.push(n.id === "sandboxes" || /^agentvllm/.test(n.id) ? "images pulled from Amazon ECR (gym, agent, runner) and public registries" : "image pulled from Amazon ECR or a public registry");
      return lines;
    };
    let y = Y0 + 150 + Math.ceil((m.config || []).length / 3) * 96 + 90;
    const poolMembers = {}, machineGroups = [], podGroups = [], poolNodeIds = [];
    const POOL_W = 340, CH = 72;
    (m.poolList || []).forEach((p, j) => {
      const px = X0 + 40 + j * POOL_W;
      poolMembers[p.id] = [];
      const work = (m.nodes || []).filter(n => !["s3", "hub", "judge"].includes(n.id) && (p.gpu ? (n.group === "gpu" && (n.family || p.family) === p.family) : n.group === "cpu"));
      const pods = [...work.map(n => ({ n })), ...(!p.gpu && kedaPod ? [{ n: { id: "keda", label: "KEDA operator", kind: "deployment", group: "cpu", sub: "namespace keda · scales the agent sandboxes on queue length",
        containers: [{ name: "KEDA operator", sub: "reads the queue length with its own IAM role" }] } }] : [])];
      // GPU pods each get their own machine (the trainer and a vLLM server never share one); CPU pods share a pool of machines.
      const machines = p.gpu ? pods.map(x => [x]) : (pods.length ? [pods] : []);
      let cy = y + 40;
      machines.forEach((mpods, k) => {
        const mid = `g-m-${p.id}-${k}`, mMembers = [];
        mpods.forEach(({ n }) => {
          const cons = n.containers && n.containers.length ? n.containers : [{ name: n.label, sub: n.sub }];
          if (n.id === "keda") cons[0].code = [["agentic/k8s/trial-scaledjob.yaml", "what KEDA is told to do", "The ScaledJob tells KEDA: look at the SQS queue every 5 seconds and start one trial Job for each waiting message, at most the Sandbox Pool's limit at once. KEDA reads the queue length with its own IAM role (setup.sh makes it)."]];
          const ids = [];
          cons.forEach((c, ci) => {
            const cid = ci === 0 ? n.id : `${n.id}--c${ci}`;
            const info = ci === 0 ? [c.sub || n.sub, ...(n.heading ? [n.heading] : []), ...(n.inside || []).flatMap(it => typeof it === "string" ? ["• " + it] : ["• " + it.t, ...(it.note ? ["  → " + it.note] : [])]),
              "Pod spec:", ...podSpec(n).map(t => "  " + t), ...(n.placement || []).map(t => "placement: " + t), ...(n.mounts || []).map(t => "  " + t)] : [c.sub || ""];
            add(cid, ci === 0 ? (KIND_TYPE[n.kind] || "infra_job") : "infra_container", c.name, px + 34, cy + 36 + ci * CH, info);
            // The files that make this container, each with what it does in plain words.
            const own = (c.code || (ci === 0 ? n.code : null) || []).map(([f, part, explain]) => m.files[f] ? { file: f, part, explain, text: m.files[f] } : null).filter(Boolean);
            if (own.length) nodes[nodes.length - 1].code = own;
            else if (ci) nodes[nodes.length - 1].code = codeFor(n.id, m.files);
            ids.push(cid);
          });
          if (n.sandbox) podGroups.push({ id: `g-sbx-${n.id}`, label: "Nitro Sandbox: a small virtual machine for each pod", node_ids: ids, pad: 14, color: "#d97706",
            info: ["runtimeClassName: isolated-sandbox. EKS Auto Mode runs each of these pods in its own Nitro Sandbox, a Firecracker microVM with its own kernel.",
              "The AWS Nitro hypervisor keeps it apart from the machine and from the other tries, so code an agent runs cannot reach them.",
              "All containers of the pod share that one sandbox. It is sized from the pod's CPU and memory requests, at least one whole vCPU."] });
          podGroups.push({ id: `g-pod-${n.id}`, label: `Pod: ${n.label}`, node_ids: ids, pad: 8, color: "#326ce5",
            info: [n.sub || "", "Each box inside is one container of this pod. They share the pod's network and its disk."] });
          mMembers.push(...ids);
          cy += 36 + cons.length * CH + 14;
        });
        const gpuWord = p.gpu ? `GPU machine ${k + 1} · ${p.type || p.family}` : "CPU machines · Auto Mode adds as many as the pods need";
        machineGroups.push({ id: mid, label: gpuWord, node_ids: mMembers, pad: 12, color: p.gpu ? "#059669" : "#0284c7",
          info: [p.gpu ? `One EC2 ${p.family} instance. EKS Auto Mode starts it when this pod is waiting and removes it 5 minutes after it is empty.` : "EC2 CPU instances from the general-purpose pool, shared by these pods."] });
        poolMembers[p.id].push(...mMembers);
        cy += 46;
      });
      poolNodeIds.push(...poolMembers[p.id]);
    });
    const allWork = Object.values(poolMembers).flat();
    // frames, outermost first so they are drawn underneath
    const awsIds = (m.aws || []).map(o => o.id);
    groups.push({ id: "g-cloud", label: "AWS Cloud · Region " + (m.region || "us-west-2"), node_ids: [...awsIds, ...addonIds, ...cfgIds, ...allWork], pad: 40, color: "#475569" });
    groups.push({ id: "g-eks", label: "Amazon EKS cluster (Auto Mode)", node_ids: [...addonIds, ...cfgIds, ...allWork], pad: 26, color: "#ea580c" });
    groups.push({ id: "g-ns", label: "Namespace rl-canvas: identity, settings, limits", node_ids: cfgIds, pad: 14, color: "#326ce5" });
    (m.poolList || []).forEach(p => { if (poolMembers[p.id].length) groups.push({ id: "g-" + p.id, label: p.label, node_ids: poolMembers[p.id], pad: 16, color: p.gpu ? "#059669" : "#0284c7",
      info: [p.sub, p.taint, "EKS Auto Mode launches this pool's machines for waiting pods and removes empty ones."] }); });
    groups.push(...machineGroups, ...podGroups);
    const ginfo = { "g-cloud": ["Your AWS account and Region. Everything inside is created by deploy/setup.sh and deleted by deploy/teardown.sh."],
      "g-eks": ["An EKS Auto Mode cluster: AWS runs the nodes, Karpenter, the NVIDIA device plugin and the Pod Identity agent."],
      "g-ns": ["The Kubernetes namespace rl-canvas is a name that the pods, their settings and their permissions share. It is not a place: its pods run on the machines below, and each pod lists the settings it uses."] };
    groups.forEach(g => { if (ginfo[g.id]) g.info = ginfo[g.id]; g.code = g.code || codeFor(g.id, m.files); });
    // Lines that the nesting now shows (machines launched by Auto Mode, images, settings mounted into every pod,
    // the bucket reached by every pod) are listed inside each pod instead of drawn.
    const SHOWN_BY_NESTING = new Set(["karpenter>pools", "ecr>pools", "cm>workloads", "secret>workloads", "pvc>workloads", "s3>workloads"]);
    // connections
    const have = new Set(nodes.map(n => n.id)), seen = new Set(), legend = [];
    [...(m.infraLinks || []).filter(l => !SHOWN_BY_NESTING.has(l.from + ">" + l.to)), ...(m.links || [])].forEach(l => {
      const ends = (id) => id === "pools" || id === "workloads" ? poolNodeIds : (have.has(id) ? [id] : []);
      ends(l.from).forEach(a => ends(l.to).forEach(b => {
        if (a === b) return;
        const key = a + ">" + b + ">" + l.label; if (seen.has(key)) return; seen.add(key);
        const label = l.to === "workloads" ? l.label + " (pods in this pool)" : l.label;
        legend.push({ n: legend.length + 1, id: "e" + hash(key), from: a, to: b, label, kind: l.kind });
        edges.push({ id: "e" + hash(key), source: { node: a, port: "out_a" }, target: { node: b, port: "in_a" }, label: String(legend.length),
          title: label, ...(l.why ? { why: l.why } : {}), ...(l.note ? { note: l.note } : {}), ...(l.permission ? { permission: true } : {}), ...(l.used ? { used: l.used } : {}), ...(l.where ? { where: l.where } : {}), flow: "data", style: { pattern: PATTERN[l.kind] || "solid", color: colors[l.kind] || colors.data, shape: "orthogonal" }, user_styled: true });
      }));
    });
    // What each pod uses that no line shows: read from the pod's own manifest (its service account,
    // the ConfigMaps and Secrets it reads as environment variables or mounts as files). Hovering the pod,
    // or the object, draws these links for a moment.
    const cfgByName = Object.fromEntries((m.config || []).filter(o => o.id !== "netpol" && o.id !== "quota").map(o => [o.label, o.id]));
    nodes.forEach(n => {
      if (n.id === "keda") return;   // its file is the trial pods' ScaledJob; KEDA itself runs as keda-operator in namespace keda
      const text = (n.code || []).map(c => c.text || "").join("\n");
      if (!/kind:\s*(Job|Deployment|RayJob|ScaledJob|StatefulSet)/.test(text) && !/serviceAccountName/.test(text)) return;
      const uses = [], put = (name, how) => { const id = cfgByName[name]; if (id && !uses.some(u => u.to === id && u.how === how)) uses.push({ to: id, how }); };
      [...text.matchAll(/serviceAccountName:\s*([\w-]+)/g)].forEach(x => put(x[1], "runs as it"));
      [...text.matchAll(/configMapRef:\s*\{\s*name:\s*([\w-]+)/g)].forEach(x => put(x[1], "environment variables"));
      [...text.matchAll(/secretRef:\s*\{\s*name:\s*([\w-]+)/g)].forEach(x => put(x[1], "secret as environment variables"));
      [...text.matchAll(/secretKeyRef:\s*\{\s*name:\s*([\w-]+)/g)].forEach(x => put(x[1], "one key as a variable"));
      [...text.matchAll(/configMap:\s*(?:\{\s*)?\n?\s*name:\s*([\w-]+)/g)].forEach(x => put(x[1], "mounted as files"));
      if (uses.length) n.uses = uses;
    });
    // Connections the drawing leaves out: each reaches every pod, so it is a numbered line that is not
    // drawn. It is in the list, it lights up when opened, and the design document lists it.
    const lbl = Object.fromEntries(nodes.map(n => [n.id, n.label]));
    const podIds = (m.nodes || []).map(n => n.id).filter(id => allWork.includes(id) && nodes.some(n => n.id === id));
    const podFile = (id) => { const n = nodes.find(x => x.id === id); const f = n && (n.code || []).find(c => /\.yaml$/.test(c.file)); return f ? f.file : null; };
    const usedBy = (obj) => nodes.filter(n => (n.uses || []).some(u => u.to === obj)).map(n => n.id);
    const saAssoc = legend.find(x => x.from === "sa");
    const NOT_DRAWN = [
      { from: "sa", to: usedBy("sa"), kind: "security", title: "the pod runs as this ServiceAccount, which gives it the IAM role",
        why: `Kubernetes gives every pod an identity, its ServiceAccount. The Pod Identity association${saAssoc ? ` (line ${saAssoc.n})` : ""} links this name to the IAM role, so running as it is how the pod gets its AWS permissions.`,
        used: "When the pod starts, and each time it calls AWS.", find: "serviceAccountName" },
      { from: "cm", to: usedBy("cm"), kind: "config", title: `mounts the training script (ConfigMap ${lbl.cm || ""}) as files in /app`,
        why: "The script travels as a ConfigMap, so changing it needs no new image build.", used: "When the pod starts; the pod runs the script from /app.", find: lbl.cm },
      { from: "secret", to: usedBy("secret"), kind: "security", title: `gives the pod the Hugging Face token from the Secret ${lbl.secret || ""} as HF_TOKEN`,
        why: "The token is needed to download gated models. A Secret keeps it out of the images, the logs and the settings.", used: "When the pod starts; the script uses it when it downloads from the Hub.", find: lbl.secret },
      { from: "pvc", to: usedBy("pvc"), kind: "config", title: `gives the pod the bucket, the Region and your settings from the ConfigMap ${lbl.pvc || ""} as environment variables`,
        why: "One place holds the settings every job reads, so no job file has them written in.", used: "When the pod starts.", find: lbl.pvc },
      { from: "ecr", to: podIds, kind: "data", title: "the machine downloads this pod's container image",
        why: "The program in a pod is a container image. It is built into your own Amazon ECR, in the same Region, so machines pull it quickly and without Docker Hub's limits.", used: "When the pod starts on a machine that does not have the image yet.", find: "image:" },
      { from: "karpenter", to: podIds, kind: "control", title: "starts the machine this pod runs on when the pod is waiting",
        why: "Machines cost money only while a pod needs them: Auto Mode starts one for a waiting pod and removes it when it is empty.", used: "When the pod is created and no machine of its node pool has room.", find: "nodeSelector" },
    ];
    // GPU pods get their GPUs through the NVIDIA device plugin; sandboxed pods run in the Nitro Sandbox runtime.
    const gpuOf = (id) => { const n = nodes.find(x => x.id === id); const t = (n && (n.code || []).map(c => c.text || "").join("\n")) || ""; const g = /nvidia\.com\/gpu:\s*"?(\d+)/.exec(t); return g ? Number(g[1]) : 0; };
    const sandboxed = (id) => { const n = nodes.find(x => x.id === id); return /runtimeClassName:\s*(?!none)[\w-]+/.test(((n && n.code) || []).map(c => c.text || "").join("\n")); };
    NOT_DRAWN.push(
      { from: "nvidia", to: podIds.filter(id => gpuOf(id) > 0), kind: "control", title: "makes the machine's GPUs something this pod can ask for (nvidia.com/gpu)",
        why: "Kubernetes knows nothing about GPUs by itself. The device plugin on each GPU machine tells Kubernetes how many GPUs the machine has, so a pod that asks for nvidia.com/gpu is placed on a machine with a free one and gets that GPU.",
        used: "When the pod is placed on a machine, and while it runs.", find: "nvidia.com/gpu" },
      { from: "nitro", to: podIds.filter(sandboxed), kind: "security", title: "runs this pod inside its own Nitro Sandbox, a small virtual machine",
        why: "The pod runs code the model wrote. A virtual machine per pod keeps that code away from the machine and from the other pods.",
        used: "Every time the pod starts.", find: "runtimeClassName" });
    NOT_DRAWN.forEach(r => (r.to || []).forEach(pid => {
      if (!nodes.some(n => n.id === r.from) || !nodes.some(n => n.id === pid)) return;
      const key = r.from + ">" + pid + ">hidden", file = podFile(pid);
      legend.push({ n: legend.length + 1, id: "e" + hash(key), from: r.from, to: pid, label: r.title, kind: r.kind, hidden: true });
      edges.push({ id: "e" + hash(key), source: { node: r.from, port: "out_a" }, target: { node: pid, port: "in_a" }, label: String(legend.length), hidden: true,
        title: r.title, why: r.why, used: r.used, note: "Not drawn on the diagram: this connection reaches every pod, so a line for each would crowd the picture. It is listed here and in the design document.",
        ...(file && r.find ? { where: { file, find: r.find, say: `the line in ${file} that sets it up` } } : {}),
        flow: "data", style: { pattern: PATTERN[r.kind] || "solid", color: colors[r.kind] || colors.data, shape: "orthogonal" }, user_styled: true });
    }));
    // When each permission is used. A permission line (IAM role to a service) carries nothing: it says
    // what the role may do. It is used by the data lines that reach that service, so name them by number.
    const nameOf0 = Object.fromEntries(nodes.map(n => [n.id, n.label]));
    const nums = (xs) => xs.length > 1 ? xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1] : String(xs[0]);
    const grants = edges.filter(e => e.permission);
    grants.forEach(e => {
      const svc = e.target.node, uses = legend.filter(x => (x.from === svc || x.to === svc) && x.kind !== "security").map(x => x.n);
      const cred = legend.find(x => x.from === "podid" && x.to === "iam");
      e.note = e.note || "Nothing flows along this line. It is a permission written into the role's policy by deploy/setup.sh.";
      e.used = `${uses.length ? `On line${uses.length > 1 ? "s" : ""} ${nums(uses)}: each time a pod uses ${nameOf0[svc]} there, AWS checks the pod's credentials${cred ? ` (from line ${cred.n})` : ""} against this permission and refuses the call when it is missing.` : `AWS checks it each time a pod uses ${nameOf0[svc]}.`}`;
    });
    // Lines that copy between S3 and a pod point at the pod's manifest, where the scratch folder and the copy commands are.
    edges.forEach(e => {
      if (e.where || !/S3 is not mounted|copy its results from \/work/.test(e.note || "")) return;
      const into = e.source.node === "s3", pod = nodes.find(n => n.id === (into ? e.target.node : e.source.node));
      const f = pod && (pod.code || []).find(c => /\.yaml$/.test(c.file) && /\/work/.test(c.text || ""));
      if (f) e.where = { file: f.file, find: into ? "emptyDir" : 'aws s3 cp /work/out', say: `${into ? "the scratch folder /work and the copy commands" : "the commands that copy the results back"} (in ${f.file})` };
    });
    const grantNums = grants.map(e => Number(e.label));
    edges.filter(e => (e.source.node === "sa" && e.target.node === "podid") || (e.source.node === "podid" && e.target.node === "iam")).forEach(e => {
      const may = grants.map(g => `${g.title.replace(/^grants the pods /, "")} (line ${g.label})`);
      e.used = `The first time a program in a pod calls AWS, and again whenever the short-lived credentials expire. With those credentials a pod can do only what the role's permissions allow: ${may.length > 1 ? may.slice(0, -1).join(", ") + " and " + may[may.length - 1] : may[0]}.`;
    });
    // Put connected parts close together: inside each row or column of slots, swap two parts
    // whenever that makes the lines shorter, until no swap helps. Parts stay in their frames.
    const slotGroups = [(m.external || []).map(o => o.id), (m.aws || []).map(o => o.id), addonIds, cfgIds].filter(g => g.length > 1);
    const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
    const lineLength = () => edges.filter(e => !e.hidden).reduce((acc, e) => { const a = byId[e.source.node], b = byId[e.target.node];
      return acc + Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }, 0);
    for (let pass = 0, better = true; better && pass < 6; pass++) {
      better = false;
      slotGroups.forEach(g => {
        for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
          const a = byId[g[i]], b = byId[g[j]], before = lineLength();
          [a.x, b.x, a.y, b.y] = [b.x, a.x, b.y, a.y];
          if (lineLength() < before - 1) better = true; else [a.x, b.x, a.y, b.y] = [b.x, a.x, b.y, a.y];
        }
      });
    }
    // what you arranged before
    const L = layout || {};
    // How each part is named inside the scripts and manifests, so a code line can point at it.
    const ALIAS = {
      s3: ["\\bBUCKET\\b", "s3://", "YOUR_BUCKET"], sqs: ["QUEUE_URL", "QUEUE_NAME", "aws-sqs-queue", "\\bsqs\\b"], ecr: ["REGISTRY", "\\becr\\b", "IMAGES="],
      iam: ["POD_ROLE", "role-arn", "iam (create-role|put-role-policy)"], judge: ["[Bb]edrock", "JUDGE"], hub: ["HF_HOME", "[Hh]ugging ?[Ff]ace", "HF_TOKEN"],
      sa: ["rl-trainer\\b"], pvc: ["rl-canvas-settings"], secret: ["rl-canvas-tokens", "HF_TOKEN"], cm: ["rl-canvas-script"], quota: ["ResourceQuota", "rl-canvas-quota"],
      netpol: ["NetworkPolicy"], keda: ["\\b[Kk][Ee][Dd][Aa]\\b", "ScaledJob", "TriggerAuthentication"], karpenter: ["NodePool", "instance-family", "nodeSelector"],
      nvidia: ["nvidia\\.com/gpu"], podid: ["pod-identity", "podIdentity"], nitro: ["runtimeClassName", "isolated-sandbox"],
      sandboxes: ["name: fetch\\b", "fetch\\.py"], "sandboxes--c1": ["name: gym\\b", "rl-canvas-gym", "server\\.py", "orders\\.json"],
      "sandboxes--c2": ["name: agent\\b", "rl-canvas-agent", "agent\\.py", "MAX_TURNS"], "sandboxes--c3": ["name: verifier\\b", "verify\\.py", "collect\\.py", "ground_truth"],
    };
    nodes.forEach(n => {
      if (/^agentvllm\d+$/.test(n.id)) n.aliases = ["vllm-agent\\b(?!-sync)", "name: vllm\\b", "vllm-openai", "LLM_BASE_URL", "--enable-lora"];
      else if (/^agentvllm\d+--c1$/.test(n.id)) n.aliases = ["name: sync\\b", "vllm_sync", "vllm-agent-sync", "8001"];
      else if (/^w\d+$/.test(n.id)) n.aliases = ["agentic-grpo", "trainer\\.py", "stage" + n.id.slice(1) + "-"];
      else if (/^vllm\d+$/.test(n.id)) n.aliases = ["vllm-" + n.id.slice(4) + "\\b", "vllm serve"];
      else if (ALIAS[n.id]) n.aliases = ALIAS[n.id];
    });
    // What each part does for the pod you selected, told as steps in the order they happen.
    // {pod} is the selected part and {self} the part being described; "topic" names the story.
    const hasId = (id) => nodes.some(n => n.id === id);
    const allowed = ["read and write the S3 bucket"].concat(hasId("sqs") ? ["take and delete messages on the SQS queue"] : [], hasId("judge") ? ["call the judge model on Amazon Bedrock"] : []);
    const andList = (xs) => xs.length > 1 ? xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1] : xs[0];
    const RELATION = {
      sa: { topic: "access", order: 1, say: "{pod} runs under the Kubernetes service account “{self}”. A service account is the name the cluster knows a pod by, and setup.sh tied this name to one IAM role." },
      podid: { topic: "access", order: 2, say: "When {pod} calls AWS, the Pod Identity agent on the same machine checks that name and gives {pod} temporary credentials for that IAM role. No password or key is stored in the pod, and the credentials expire on their own." },
      iam: { topic: "access", order: 3, say: `The IAM role lists what those credentials may do: ${andList(allowed)}. AWS refuses anything else.` },
      ecr: { topic: "image", order: 4, say: "The program that runs inside {pod} is a container image stored in Amazon ECR. The machine downloads that image when the pod starts." },
      pvc: { topic: "settings", order: 5, say: "{pod} reads the bucket name, the Region and your canvas settings from the ConfigMap “{self}”. Kubernetes hands them to the program as environment variables." },
      secret: { topic: "settings", order: 6, say: "{pod} gets HF_TOKEN, the Hugging Face key for downloading models, from the Secret “{self}”. It arrives as an environment variable and is never written into the files you download." },
      cm: { topic: "settings", order: 7, say: "The training script is stored in the ConfigMap “{self}” and shows up inside {pod} as a file in the /app folder." },
      keda: { topic: "work", order: 8, say: "The KEDA add-on counts the messages waiting on the queue and starts one pod like {pod} for each message." },
      sqs: { topic: "work", order: 9, say: "The SQS queue holds one message for every try the trainer wants. {pod} takes exactly one message, so each pod does exactly one try." },
      s3: { topic: "data", order: 10, say: "{pod} reads its inputs from the S3 bucket and writes its results back there: the code, the trained adapters, the record of every try and the final scores." },
      judge: { topic: "outside", order: 11, say: "{pod} sends text to a judge model on Amazon Bedrock, and the judge sends back a score or the rules that were broken." },
      hub: { topic: "outside", order: 12, say: "{pod} downloads the base model from Hugging Face Hub when it starts." },
      nitro: { topic: "machine", order: 15, say: "{pod} runs inside its own Nitro Sandbox, a small virtual machine with its own kernel, so code the agent runs cannot reach the machine or the other tries." },
      karpenter: { topic: "machine", order: 13, say: "When {pod} is waiting for room, the Karpenter add-on starts a machine of the right type, and removes that machine 5 minutes after it is empty." },
      nvidia: { topic: "machine", order: 14, say: "The NVIDIA device plugin tells Kubernetes how many GPUs each machine has, so {pod} lands on a machine with a free GPU." },
      quota: { topic: "limits", order: 15, say: "The quota “{self}” caps how many GPUs and pods this namespace may ask for, so a mistake cannot start dozens of machines." },
      netpol: { topic: "limits", order: 16, say: "The network rules let only pods in this namespace connect to {pod}." },
    };
    const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    nodes.forEach(n => { const r = RELATION[n.id]; if (!r) return;
      n.rel = r;
      n.relation = cap(r.say.replace(/\{pod\}/g, "the pod").replace(/\{self\}/g, n.label)); });
    const keepXY = L.v === 2;   // positions saved before the nested drawing would pull parts out of their machines
    // A drawing saved before the nested one also had other names for the same ids: keep only its colours there.
    nodes.forEach(n => { const s = (L.nodes || {})[n.id]; if (s) [...(keepXY ? ["x", "y", "label"] : []), "color", "text_style"].forEach(k => { if (s[k] !== undefined) n[k] = s[k]; }); });
    edges.forEach((e, i) => { const s = (L.edges || {})[e.id]; if (!s) return;
      const { id, source, target, ...rest } = s;
      // The number on a line is its row in the list, which changes with the design: never take an old one.
      if (/^\d+$/.test(String(rest.label || ""))) delete rest.label;
      delete rest.title; delete rest.note; delete rest.why; delete rest.used; delete rest.permission; delete rest.where;
      if (!keepXY) { delete rest.waypoints; delete rest.waypoint; delete rest.user_routed; }
      Object.assign(e, rest);
      if (!keepXY) return;
      ["side", "side_user", "along"].forEach(k => { if (source && source[k] !== undefined) e.source[k] = source[k]; if (target && target[k] !== undefined) e.target[k] = target[k]; }); });
    groups.forEach(g => { const s = (L.groups || {})[g.id]; if (s) ["label", "color", "label_pos", "label_at", "grow"].forEach(k => { if (s[k] !== undefined) g[k] = s[k]; }); });
    const nameOf = Object.fromEntries(nodes.map(n => [n.id, n.label]));
    // What a single script or manifest line does, for the box that a clicked code line lights up.
    // First match wins; each pattern is tried against the trimmed line.
    const LINE_NOTES = [
      ["^#", "A comment: the file explains, in its own words, what the lines below it do."],
      ["^(echo|step) ", "Prints a progress message while the script runs; it changes nothing."],
      ["command -v ", "Checks that a tool the script needs is installed on this computer, and stops with a message if not."],
      ["^\\d+\\. ", "Part of the file's opening description of what the program does, step by step."],
      ["boto3\\.client", "Opens a connection to an AWS service (S3, SQS or Bedrock) with the pod's own temporary credentials."],
      ["^command: \\[", "The program this container runs when it starts."],
      ["^metadata: \\{name: keda-aws", "Names the TriggerAuthentication keda-aws, which the ScaledJob points to for its AWS login."],
      ["QUEUE_ARN=", "Builds the queue's full AWS name (ARN), which the IAM policies below need."],
      ["^allow\\(", "One permission of the teardown job's role: what it may delete when the safety timer fires."],
      ["Effect.*Allow", "One statement of an IAM policy: the actions allowed and on which resources."],
      ["--environment \"type=LINUX_CONTAINER", "The CodeBuild machine that builds the images: a large Linux build box, allowed to run Docker."],
      ["for _ in range", "Tries a few times, because a pod may start a moment before its message is visible on the queue."],
      ["^serviceAccountName:", "The pod runs under this service account. EKS Pod Identity links the account to an IAM role, so the pod gets that role's permissions without any stored key."],
      ["^name: rl-trainer\\b", "Names the service account the pods run as. setup.sh links this name to the pods' IAM role with an EKS Pod Identity association."],
      ["create-pod-identity-association", "Links a Kubernetes service account to an IAM role. From then on, any pod that runs under that account gets temporary credentials for the role from the Pod Identity agent."],
      ["list-pod-identity-associations", "Checks whether the link between the service account and the IAM role already exists, so a second run of setup.sh does not create it twice."],
      ["podIdentity:", "Tells KEDA to read the queue length with its own IAM role, through EKS Pod Identity, instead of a stored key."],
      ["authenticationRef", "Points the ScaledJob at the TriggerAuthentication named here, which says how KEDA logs in to AWS to read the queue length."],
      ["kind: TriggerAuthentication", "Starts the object that tells KEDA how to log in to AWS when it reads the queue."],
      ["kind: ScaledJob", "Starts the KEDA object that turns waiting queue messages into Jobs: one trial pod per message."],
      ["^- type: aws-sqs-queue", "The scaling trigger: KEDA watches an SQS queue and scales on its length."],
      ["queueURL:.*queueLength", "Which queue KEDA watches, and that it starts one pod per waiting message (queueLength 1)."],
      ["maxReplicaCount", "The most trial pods KEDA may run at the same time."],
      ["pollingInterval", "How often KEDA checks the queue length, in seconds."],
      ["apiVersion: keda\\.sh", "Marks the object as a KEDA object, so the KEDA operator acts on it."],
      ["helm upgrade --install keda", "Installs KEDA into the cluster from its Helm chart, in its own namespace."],
      ["rollout restart deploy/keda-operator", "Restarts KEDA so it picks up the Pod Identity link just created."],
      ["runtimeClassName: isolated-sandbox", "Runs the pod in its own Nitro Sandbox: a small virtual machine with its own kernel, built into EKS Auto Mode."],
      ["^runtimeClassName:", "Chooses the container runtime for the pod. isolated-sandbox gives each pod its own Nitro Sandbox virtual machine."],
      ["^image: .*rl-canvas-gym", "The gym's image: the MCP server, the world generator and the incident specs. The machine pulls it from Amazon ECR."],
      ["^image: .*rl-canvas-agent", "The agent harness image: the loop between the model and the gym's tools. Pulled from Amazon ECR."],
      ["^image: .*rl-canvas-runner", "The runner image: it takes the work off the queue, grades the try and saves it. It is the only image with the answer key."],
      ["^image:", "The container image this container starts from."],
      ["^FROM ", "The base image the container image is built on."],
      ["^- name: fetch", "The first init container: it takes one try off the queue and writes the task for the others."],
      ["^- name: gym", "The gym, run as a sidecar: it stays up and serves the tools while the agent works."],
      ["^- name: agent", "The agent harness: it runs the try against the model server and records every turn."],
      ["^- name: verifier", "The main container: it grades the finished try and saves it to S3."],
      ["^- name: sync", "The weight-sync sidecar next to vLLM: it loads each new LoRA adapter from S3."],
      ["restartPolicy: Always", "Makes this init container a sidecar: it keeps running next to the others instead of finishing first."],
      ["startupProbe", "Kubernetes waits until this check passes, here until the gym answers on its port, before starting the next container."],
      ["activeDeadlineSeconds", "The time limit of one try: Kubernetes stops the pod after this many seconds."],
      ["ttlSecondsAfterFinished", "Deletes the finished Job this many seconds later, so old tries do not pile up."],
      ["backoffLimit: 0", "Never retries a failed pod: a failed try stays failed, so the score stays honest."],
      ["nvidia\\.com/gpu", "The GPU request or the GPU taint. A pod that asks for nvidia.com/gpu lands only on a GPU machine, and only such pods may run there."],
      ["instance-size", "Limits the GPU pool to the smallest machine sizes, so Auto Mode does not start a much dearer machine with the same GPU."],
      ["instance-gpu-count", "Each machine in this pool has exactly this many GPUs."],
      ["instance-family", "Which family of EC2 machines this pool or pod may use."],
      ["kind: NodePool", "Starts a node pool: the rule for which machines Auto Mode may start for waiting pods."],
      ["^nodeSelector:", "Which machines this pod may run on: Auto Mode machines, and for GPU pods the GPU family."],
      ["kind: ResourceQuota|rl-canvas-quota", "The namespace's ceiling on GPUs and pods, so a mistake cannot start dozens of machines."],
      ["^resources:|^requests\\.|cpu: \"", "The CPU and memory the container asks for. Kubernetes places the pod on a machine with that much free, and a Nitro Sandbox is sized from it."],
      ["--max-model-len", "vLLM's settings: the longest conversation it accepts, tool calling, and loading LoRA adapters while it runs."],
      ["--enable-lora|LLM_BASE_URL|vllm-agent\\b", "Where the agents send their model calls: the vLLM server, which serves the base model and the current LoRA adapter."],
      ["vllm-agent-sync|8001|vllm_sync", "The weight-sync sidecar's address: the trainer calls it after each update so vLLM loads the new adapter."],
      ["QUEUE_URL", "The queue's address, given to the container as an environment variable."],
      ["sqs\\.(receive|delete|send)|send_message|receive_message|delete_message", "A call to the SQS queue: take one try, delete it once saved, or put new tries on it."],
      ["create-queue", "Creates the SQS queue that holds one message per try."],
      ["s3\\.|s3://|aws s3", "Reads from or writes to the S3 bucket: code, adapters, trials and results all live there."],
      ["name: BUCKET|BUCKET=|BUCKET:|\"BUCKET\"|\\[\"BUCKET\"\\]", "The S3 bucket's name, given to the program as a setting or environment variable."],
      ["create-bucket|put-bucket|put-public-access-block|head-bucket", "Creates the S3 bucket or sets it up (tags, no public access)."],
      ["ecr ", "Creates or checks the image repositories in Amazon ECR."],
      ["iam create-role|iam get-role", "Creates an IAM role, or checks that it exists."],
      ["put-role-policy", "Writes what an IAM role is allowed to do."],
      ["bedrock", "Calls a model on Amazon Bedrock, or allows the pods to: here the judge model that checks the rules."],
      ["HF_TOKEN|HF_HOME", "The Hugging Face token for model downloads, or where downloaded models are kept."],
      ["^name: rl-canvas-settings|rl-canvas-settings", "The settings ConfigMap: the bucket name, the Region and your settings, given to every container as environment variables."],
    ];
    // The connections the drawing leaves out on purpose, for the design document: one row per object,
    // built from the not-drawn lines above so the document and the canvas always agree.
    const podName = (id) => { const g = groups.find(x => /^g-pod-/.test(x.id) && (x.node_ids || []).includes(id)); return g ? g.label.replace(/^Pod: /, "") : nameOf[id]; };
    const hidden = [];
    edges.filter(e => e.hidden).forEach(e => {
      let row = hidden.find(h => h.src === e.source.node);
      if (!row) hidden.push(row = { src: e.source.node, from: nameOf[e.source.node], to: [], lines: [], what: e.title.replace(/^the machine /, "").replace(/this pod's/, "each pod's"), why: e.why, where: "Its numbered lines in the list of connections; open one to light it up." });
      row.to.push(podName(e.target.node)); row.lines.push(e.label);
    });
    hidden.forEach(h => { h.to = [...new Set(h.to)].join(", "); h.where = `Lines ${h.lines.join(", ")} in the list of connections (marked "not drawn"); open one to light it up.`; });
    return { design_id: "infra", name: "Infrastructure", nodes, edges, groups, callouts: [], line_notes: LINE_NOTES, hidden,
      legend: legend.map(x => ({ ...x, fromName: nameOf[x.from], toName: nameOf[x.to], color: colors[x.kind] || colors.data, pattern: PATTERN[x.kind] || "solid" })) };
  }
  // What to keep from the canvas after you arranged it.
  function layoutOf(doc) {
    const out = { v: 2, nodes: {}, edges: {}, groups: {} };
    (doc.nodes || []).forEach(n => { out.nodes[n.id] = { x: n.x, y: n.y, label: n.label, color: n.color, text_style: n.text_style }; });
    (doc.edges || []).forEach(e => { out.edges[e.id] = JSON.parse(JSON.stringify(e)); });
    (doc.groups || []).forEach(g => { out.groups[g.id] = { label: g.label, color: g.color, label_pos: g.label_pos, label_at: g.label_at, grow: g.grow }; });
    return out;
  }
  return { render, mount, toCanvas, layoutOf };
});
