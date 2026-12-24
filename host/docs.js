/* Design documents: a logical design and a physical design specification of the design on the
 * canvas, as print-ready pages (the browser's Print > Save as PDF makes the PDF).
 *   logical  : the pipeline diagram, every part with its settings, every connection, the stage
 *              coverage, the checks, and for agentic designs the reward formula.
 *   physical : the Infrastructure diagram, AWS services, cluster add-ons, node pools and machines,
 *              pods and containers, the namespace's identity and settings, every numbered
 *              connection, and the configuration files of the deployment kit.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLDocs = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const table = (head, rows) => `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const CSS = `body{font:11pt/1.45 -apple-system,Helvetica,Arial,sans-serif;color:#0f172a;margin:0;padding:28px 36px}
h1{font-size:20pt;margin:0 0 4px} h2{font-size:14pt;margin:22px 0 8px;border-bottom:2px solid #FF9900;padding-bottom:3px;page-break-after:avoid}
h3{font-size:11.5pt;margin:14px 0 6px;page-break-after:avoid;break-after:avoid} .sub{color:#475569;margin-bottom:12px} .fig{border:1px solid #cbd5e1;border-radius:8px;padding:6px;margin:8px 0;page-break-inside:avoid}
.fig{break-inside:avoid} .fig img{width:100%;height:auto;max-height:235mm;object-fit:contain;display:block;break-inside:avoid} .cap{font-size:9.5pt;color:#475569;margin-top:4px}
table{border-collapse:collapse;width:100%;margin:6px 0 12px;font-size:9.5pt;page-break-inside:auto} tr{page-break-inside:avoid}
th{background:#f1f5f9;text-align:left;border:1px solid #cbd5e1;padding:4px 6px} td{border:1px solid #e2e8f0;padding:4px 6px;vertical-align:top}
code,pre{font:8.5pt/1.35 Menlo,monospace} pre{background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:8px;white-space:pre-wrap;page-break-inside:auto}
.pill{display:inline-block;border-radius:9px;padding:0 6px;font-size:8.5pt;background:#e2e8f0} .formula{background:#fff7ed;border:1px solid #fdba74;border-radius:6px;padding:8px 10px;margin:8px 0}
p.intro{margin:4px 0 6px} .summary{background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:6px 14px;margin:10px 0} .summary h3{margin:10px 0 4px} .summary ul,.summary ol{margin:4px 0 8px 18px;padding:0} .summary li{margin:2px 0}
table.pagewrap,table.pagewrap>*>tr>td{border:0;padding:0;margin:0;font-size:inherit;background:none} table.pagewrap{width:100%} .pad{height:14mm}
@media screen{.pad{height:0}} @media print{body{padding:0 14mm} @page{size:A4;margin:0}}`;
  // A copy of the canvas drawing as a self-contained picture: the visible drawing, cropped to what is on it.
  function snapshot(frameWin) {
    try {
      const d = frameWin.document, svg = d.getElementById("scene"); if (!svg) return "";
      const vp = d.getElementById("viewport"), box = vp.getBBox();
      const clone = svg.cloneNode(true);
      clone.querySelector("#viewport").removeAttribute("transform");
      clone.querySelectorAll(".edge-hit, .edge-handle, .edge-end, .group-resize, .port, #hl-layer").forEach(e => e.remove());
      clone.classList.add("diagram-look");
      // pictures inside the drawing keep working once the copy is in another window
      clone.querySelectorAll("image").forEach(im => { ["href", "xlink:href"].forEach(a => { const v = im.getAttribute(a); if (v && !/^(data:|https?:)/.test(v)) im.setAttribute(a, new URL(v, d.baseURI).href); }); });
      const pad = 30;
      clone.setAttribute("viewBox", `${box.x - pad} ${box.y - pad} ${box.width + 2 * pad} ${box.height + 2 * pad}`);
      clone.removeAttribute("width"); clone.removeAttribute("height"); clone.style.cssText = "";
      // carry the canvas's own styles with the picture
      const css = [...d.styleSheets].map(sh => { try { return [...sh.cssRules].map(r => r.cssText).join("\n"); } catch (e) { return ""; } }).join("\n");
      const st = d.createElementNS("http://www.w3.org/2000/svg", "style"); st.textContent = css + "\ntext{font-family:-apple-system,Helvetica,Arial,sans-serif}"; clone.insertBefore(st, clone.firstChild);
      return clone;
    } catch (e) { return null; }
  }
  // The copy as a picture on its own: the canvas's styles stay inside it instead of restyling the
  // document, and every icon is put inside it so the picture needs nothing from the server.
  async function snapshotImage(frameWin) {
    const clone = snapshot(frameWin); if (!clone) return "<p>(the diagram could not be copied)</p>";
    const XL = "http://www.w3.org/1999/xlink", cache = {};
    const toData = async (url) => { if (!cache[url]) cache[url] = fetch(url).then(r => r.blob()).then(b => new Promise(res => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(b); })).catch(() => url); return cache[url]; };
    await Promise.all([...clone.querySelectorAll("image")].map(async im => {
      const v = im.getAttribute("href") || im.getAttributeNS(XL, "href"); if (!v || v.startsWith("data:")) return;
      const d = await toData(v); im.setAttribute("href", d); im.removeAttributeNS(XL, "href"); }));
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const vb = clone.getAttribute("viewBox").split(" ").map(Number);
    clone.setAttribute("width", Math.round(vb[2])); clone.setAttribute("height", Math.round(vb[3]));
    const txt = new XMLSerializer().serializeToString(clone);
    return `<img alt="diagram" src="data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(txt)))}">`;
  }
  const stamp = () => new Date().toLocaleString();
  const intro = (t) => `<p class="intro">${t}</p>`;
  const sentences = (t, n) => String(t || "").split(/(?<=\.)\s+/).slice(0, n).join(" ");
  const first = (t) => String(t || "").split(/(?<=\.)\s/)[0];
  const andList = (xs) => xs.length > 1 ? xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1] : (xs[0] || "");
  function page(title, sub, body) {
    let k = 0; body = body.replace(/%%FIG%%/g, () => String(++k));   // in reading order, whatever order they were built in
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<table class="pagewrap"><thead><tr><td><div class="pad"></div></td></tr></thead><tfoot><tr><td><div class="pad"></div></td></tr></tfoot><tbody><tr><td>
<h1>${esc(title)}</h1><div class="sub">${sub}</div>${body}</td></tr></tbody></table></body></html>`;
  }
  // ------------------------------------------------------------------ logical design
  function logical(o) {
    FIG = 0;
    const { graph, cat, name, snap } = o;
    const comp = (n) => cat.components[n.type_id] || {};
    const val = (n, p) => { const v = (n.params || {})[p.key]; return v === undefined ? p.default : v; };
    const nodes = graph.nodes || [], edges = graph.edges || [];
    const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
    const label = (n) => n ? (n.label || comp(n).display_name || n.type_id) : "?";
    const stages = cat.stages || [], stageById = Object.fromEntries(stages.map(s => [s.id, s]));
    const stageName = (n) => (stageById[comp(n).stage] || {}).label || "";
    const inStage = (id) => nodes.filter(x => comp(x).stage === id);
    const has = (t) => nodes.some(n => n.type_id === t);
    const agentic = has("harbor_runner") || has("trajectory_reward");
    const sc = o.scenario, achieves = o.achieves;
    const v = o.A.validate(graph, cat);
    const base = nodes.find(x => x.type_id === "base_model");
    const baseId = base ? val(base, (comp(base).params || []).find(p => p.key === "model_id") || { key: "model_id" }) : "";
    let sec = 0; const H = (t) => `<h2>${++sec}. ${esc(t)}</h2>`;

    // ---- Summary: what the architecture achieves
    const names = (st) => inStage(st).map(label);
    const fallback = `This architecture post-trains ${baseId ? `the model <b>${esc(baseId)}</b>` : "a model"}${names("optimize").length ? ` with ${esc(andList(names("optimize")))}` : ""}, so that it scores higher on ${names("reward").length ? esc(andList(names("reward"))) : "the reward"}${names("eval").length ? `, and ${esc(andList(names("eval")))} measures how much it improved` : ""}.`;
    const summary = `<div class="summary"><h3>What this architecture achieves</h3><p>${achieves ? esc(achieves) : fallback}</p>
${sc && sc.when ? `<h3>When to use it</h3><p>${esc(sc.when)}</p>` : ""}
${sc && sc.watch ? `<h3>How success is measured</h3><p>${esc(sc.watch)}</p>` : ""}
${sc && sc.ablate ? `<h3>How to prove the design choices</h3><p>Run the comparisons below and keep a choice only if it wins: ${esc(sc.ablate)}</p>` : ""}
${o.examples ? `<h3>Real result so far</h3><p>${esc(realLine(o.examples))}</p>` : ""}</div>`;

    // ---- the stage picture
    const stagePic = stagesSvg(stages.map(s => ({ s, list: inStage(s.id).map(label) })).filter(x => x.list.length));
    const stageRows = stages.map(s => ({ s, list: inStage(s.id) })).filter(x => x.list.length)
      .map(x => [`<b>${esc(x.s.label)}</b>`, esc(x.s.hint || ""), x.list.map(q => esc(label(q))).join("<br>")]);

    // ---- components
    const compRows = nodes.map(n => [`<b>${esc(label(n))}</b>`, esc(stageName(n)),
      (comp(n).params || []).map(p => `${esc(p.label || p.key)}: <code>${esc(JSON.stringify(val(n, p)))}</code>`).join("<br>") || "<span class=pill>no settings</span>",
      esc(comp(n).description || "")]);
    const roleWord = { trainable: "trained", frozen: "frozen", synced: "receives new weights", noweights: "code or data" };
    const subs = nodes.filter(n => (cat.containers || {})[n.type_id] && (cat.containers[n.type_id].children || []).length).map(n => {
      const spec = cat.containers[n.type_id];
      const byKind = {}; spec.children.forEach(ch => { const k = roleWord[ch.role] || ch.role || "other"; (byKind[k] = byKind[k] || []).push(ch); });
      const pic = columnsSvg(Object.entries(byKind).map(([k, list]) => ({ title: k, items: list.map(ch => ({ t: (cat.components[ch.type_id] || {}).display_name || ch.ref, sub: first(ch.why) })) })), { colW: 200 });
      const counts = Object.entries(byKind).map(([k, l]) => `${l.length} ${k === "code or data" ? "with no model weights" : k}`);
      return `<h3>${esc(label(n))}</h3>${intro(`${esc(sentences(comp(n).description, 2))} ${spec.title ? esc(spec.title.replace(/:$/, "")) + "." : ""} It is made of ${spec.children.length} modules: ${esc(andList(counts))}. The picture sorts the modules by kind, and the table says what each one does.`)}${figure(pic, `The modules of ${esc(label(n))}, by kind.`)}` + table(["Module", "Kind", "What it does"],
        spec.children.map(ch => [esc((cat.components[ch.type_id] || {}).display_name || ch.ref), esc(roleWord[ch.role] || ch.role || ""), esc(ch.why || "")]));
    }).join("");

    // ---- connections
    const portType = (n, port) => ((comp(n).ports || []).find(p => p.name === port) || {}).port_type || "";
    const conns = edges.map((e, i) => { const s = byId[e.source.node], t = byId[e.target.node];
      return [String(i + 1), esc(label(s)), esc(label(t)), esc(portType(s, e.source.port).replace(/_/g, " "))]; });

    // ---- worked examples with real data
    const examples = examplesHtml(o, nodes, label, comp);



    const issues = v.issues.filter(i => i.severity !== "info");
    const usedStages = stages.map(st => ({ st, list: inStage(st.id) })).filter(x => x.list.length);
    // pictures
    const settingLine = (n) => (comp(n).params || []).slice(0, 2).map(p => `${p.label || p.key}: ${JSON.stringify(val(n, p))}`).join(" · ");
    const short = (n) => first(comp(n).description).replace(/\.$/, "");
    const compPic = columnsSvg(usedStages.map(x => ({ title: x.st.label, items: x.list.map(n => ({ t: label(n), sub: short(n) })) })), { arrows: true, colW: 170 });
    const kinds = [...new Set(conns.map(c => c[3]))];
    const connPic = columnsSvg(kinds.map(k => ({ title: k || "other", items: edges.filter((e, i) => conns[i][3] === k).map(e => ({ t: label(byId[e.target.node]), sub: "from " + label(byId[e.source.node]) })) })), { colW: 165 });

    // longer explanations before the tables
    const stageText = usedStages.map(x => `<p style="margin:8px 0 2px"><b>${esc(x.st.label)}:</b> ${esc(x.st.hint || "")}</p><ul>${x.list.map(n => `<li><b>${esc(label(n))}</b>: ${esc(sentences(comp(n).description, 2))}</li>`).join("")}</ul>`).join("");
    const kindCount = kinds.map(k => `${conns.filter(c => c[3] === k).length} carry ${esc(k || "other data")}`);
    const body = `<h2>Summary for the architect</h2>${summary}
${H("Architecture diagram")}${intro("The diagram shows every component as a box and every connection as an arrow. An arrow points the way data moves, for example from the task set into the trainer. A box marked with a number of modules is made of smaller modules, which section 3 lists.")}${figure(snap, `The architecture: ${nodes.length} components and ${edges.length} connections.`)}
${H("Stages")}${intro("The work happens in stages, and every component belongs to one of them. Data comes first, then the models, then the reward that scores the model's work, then the trainer that changes the model, and last the evaluation that measures the result. The picture shows the stages in that order with the components of each one, and the table says what each stage is for.")}${figure(stagePic, "The stages of this architecture, in the order the work flows, with their components.")}${table(["Stage", "What happens in it", "Components"], stageRows)}
${H("Components and their settings")}<p class="intro">This section describes every component, stage by stage, and then lists its settings. A setting nobody changed shows its default.</p>${stageText}${figure(compPic, "Every component under its stage, with what it does in one line.")}${table(["Component", "Stage", "Settings", "What it does"], compRows)}
${subs ? `<h3>Components made of modules</h3>${intro("Some components are made of smaller modules. A module is <i>trained</i> when training changes its weights, <i>frozen</i> when its weights never change, <i>receives new weights</i> when it is a copy updated after each training step, and <i>code or data</i> when it has no model weights at all.")}${subs}` : ""}
${agentic && o.agenticCfg ? H("The reward function") + rewardHtml(o) : ""}
${H("Connections")}${intro(`Each arrow in the diagram moves one kind of data from one component to another. Of the ${edges.length} arrows, ${andList(kindCount)}. The picture groups the arrows by what they carry, so you can see at once where, for example, every reward ends up. The table lists every arrow with its number.`)}${figure(connPic, "The connections grouped by what they carry: each box is the receiving component, with the sender under it.")}${table(["#", "From", "To", "Carries"], conns)}

${examples ? H("Worked examples with real data") + examples : ""}
${issues.length ? H("Open points before building") + intro("These points come from checking the design against known rules. An <b>error</b> means it would not work as designed. A <b>warning</b> means it works, but the point needs a decision before you build it.") + table(["Severity", "Point"], issues.map(i => [esc(i.severity), esc(i.message)])) : ""}`;
    return page(`Logical design: ${name}`, `What the architecture achieves and how its components work together. Generated on ${esc(stamp())}.`, body);
  }
  // One sentence on the real run behind the examples.
  function realLine(x) { const b = x.before; return `Before training, ${x.model} shipped ${b.correct} of ${b.tries} held-out tries correctly (${Math.round(100 * b.correct / b.tries)}%), over ${b.tasks} tasks, and looked the order up first in ${b.looked_up_first} of them. Training is running; the result after training will be added when it finishes.`; }
  // ---- pictures that support the tables
  let FIG = 0;   // figures are numbered through the whole document, whatever section they are in
  const figure = (pic, cap) => pic ? `<div class="fig">${pic}<div class="cap">Figure %%FIG%%. ${cap}</div></div>` : "";
  const PALETTE = ["#0ea5e9", "#8b5cf6", "#f59e0b", "#ef4444", "#10b981", "#ec4899", "#64748b", "#14b8a6", "#a3a3a3"];
  function wrap(t, n, max = 3) { const out = []; let cur = ""; String(t || "").split(/\s+/).forEach(w => { if ((cur + " " + w).trim().length > n) { if (cur) out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }); if (cur) out.push(cur);
    if (out.length > max) { out.length = max; out[max - 1] = out[max - 1].replace(/.{0,2}$/, "…"); } return out; }
  const svgWrap = (w, h, inner) => `<svg viewBox="-2 -2 ${w + 4} ${h + 4}" xmlns="http://www.w3.org/2000/svg" style="width:${Math.round(w * 1.0)}px;max-width:100%;height:auto;max-height:200mm;display:block;margin:0 auto;font-family:-apple-system,Helvetica,Arial,sans-serif"><defs><marker id="ah" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="#334155"/></marker></defs>${inner}</svg>`;
  // Columns with a title each and boxes under it, at most four to a row so the text stays readable;
  // arrows between the columns when the work flows left to right (a row ends with an arrow down to the next).
  function columnsSvg(cols, opt = {}) {
    cols = cols.filter(c => c.items.length); if (!cols.length) return "";
    const per = opt.perRow || 4, W = opt.colW || 165, gap = opt.arrows ? 24 : 12, top = 40, cpl = Math.floor((W - 20) / 5.6), rowGap = 26;
    const tl = (it) => wrap(it.t, cpl, 2);
    const itemH = (it) => 11 + 13 * tl(it).length + 12 * (it.sub ? wrap(it.sub, cpl + 4, 4).length : 0);
    const colH = (c) => top + c.items.reduce((a, it) => a + itemH(it) + 8, 0) + 8;
    const rows = []; for (let i = 0; i < cols.length; i += per) rows.push(cols.slice(i, i + per));
    const n = Math.min(per, cols.length), Wt = n * (W + gap) - gap;
    let y0 = 0, idx = 0;
    const g = rows.map((row, r) => { const H = Math.max(...row.map(colH));
      const out = row.map((c, i) => { const x = i * (W + gap), col = c.color || PALETTE[(idx++) % PALETTE.length]; let y = y0 + top;
        const boxes = c.items.map(it => { const h = itemH(it), subs = it.sub ? wrap(it.sub, cpl + 4, 4) : [];
          const rr = `<rect x="${x + 8}" y="${y}" width="${W - 16}" height="${h}" rx="6" fill="${it.fill || "#fff"}" stroke="${it.stroke || "#cbd5e1"}"/>
${tl(it).map((l, k) => `<text x="${x + 16}" y="${y + 16 + k * 13}" font-size="10.5" font-weight="600" fill="#0f172a">${esc(l)}</text>`).join("")}
${subs.map((l, k) => `<text x="${x + 16}" y="${y + 16 + tl(it).length * 13 + k * 12}" font-size="9" fill="#475569">${esc(l)}</text>`).join("")}`; y += h + 8; return rr; }).join("");
        const last = i === row.length - 1, more = r < rows.length - 1;
        const arrow = !opt.arrows ? "" : !last ? `<path d="M${x + W + 2} ${y0 + 14} l${gap - 6} 0" stroke="#334155" stroke-width="2" marker-end="url(#ah)"/>`
          : more ? `<path d="M${x + W / 2} ${y0 + H + 2} l0 ${rowGap - 6}" stroke="#334155" stroke-width="2" marker-end="url(#ah)"/>` : "";
        return `<rect x="${x}" y="${y0}" width="${W}" height="${H}" rx="10" fill="${col}" fill-opacity=".07" stroke="${col}"/>
<rect x="${x}" y="${y0}" width="${W}" height="28" rx="10" fill="${col}"/><text x="${x + W / 2}" y="${y0 + 18}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#fff">${esc(wrap(c.title, Math.floor(W / 6.6), 1)[0])}</text>${arrow}${boxes}`; }).join("");
      y0 += H + rowGap; return out; }).join("");
    return svgWrap(Wt, y0 - rowGap, g);
  }
  // Rows of boxes joined by arrows: one row per example, read left to right.
  function flowRowsSvg(rows, heads) {
    if (!rows.length) return "";
    const n = Math.max(...rows.map(r => r.length)), W = 168, gap = 26, cpl = 30, top = heads ? 24 : 0;
    const hOf = (r) => 16 + 12 * Math.max(...r.map(b => wrap(b.t, cpl, 5).length));
    let y = top; const Wt = n * (W + gap) - gap;
    const g = (heads ? heads.map((h, i) => `<text x="${i * (W + gap) + W / 2}" y="14" text-anchor="middle" font-size="10.5" font-weight="700" fill="#334155">${esc(h)}</text>`).join("") : "")
      + rows.map(r => { const h = hOf(r), out = r.map((b, i) => { const x = i * (W + gap), ls = wrap(b.t, cpl, 5);
        return `<rect x="${x}" y="${y}" width="${W}" height="${h}" rx="7" fill="${b.fill || "#fff"}" stroke="${b.stroke || "#94a3b8"}"/>${ls.map((l, k) => `<text x="${x + 9}" y="${y + 15 + k * 12}" font-size="9.5" fill="#0f172a"${k === 0 && b.bold ? ' font-weight="700"' : ""}>${esc(l)}</text>`).join("")}
${i < r.length - 1 ? `<path d="M${x + W + 2} ${y + h / 2} l${gap - 7} 0" stroke="#334155" stroke-width="1.6" marker-end="url(#ah)"/>` : ""}`; }).join(""); y += h + 12; return out; }).join("");
    return svgWrap(Wt, y, g);
  }
  // The three carriers as weight bands, with the example orders placed on the weight line.
  function carriersSvg(carriers, orders) {
    const W = 700, x0 = 60, scale = (W - x0 - 20) / 30, y0 = 30, cols = { usps: "#10b981", ups: "#f59e0b", fedex: "#8b5cf6" };
    const bands = carriers.map((c, i) => { const y = y0 + i * 34;
      return `<text x="0" y="${y + 17}" font-size="11" font-weight="700" fill="#0f172a">${esc(c.name)}</text><rect x="${x0}" y="${y + 4}" width="${c.max * scale}" height="20" rx="5" fill="${cols[c.name] || "#64748b"}" fill-opacity=".85"/><text x="${x0 + c.max * scale + 6}" y="${y + 18}" font-size="10" fill="#334155">up to ${c.max} kg, $${c.price}</text>`; }).join("");
    const ya = y0 + carriers.length * 34 + 10;
    const axis = `<path d="M${x0} ${ya} h${30 * scale}" stroke="#334155"/>` + [0, 5, 10, 15, 20, 25, 30].map(k => `<path d="M${x0 + k * scale} ${ya} v5" stroke="#334155"/><text x="${x0 + k * scale}" y="${ya + 17}" text-anchor="middle" font-size="9.5" fill="#334155">${k} kg</text>`).join("");
    const marks = orders.map((o, i) => { const x = x0 + o.kg * scale; return `<path d="M${x} ${y0 - 4} V${ya}" stroke="#0f172a" stroke-dasharray="3 3"/><circle cx="${x}" cy="${y0 - 8}" r="4" fill="#0f172a"/><text x="${x}" y="${y0 - 16}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f172a">${esc(o.id)} (${o.kg} kg): ${esc(o.best)}</text>`; }).join("");
    return svgWrap(W, ya + 24, `<g transform="translate(0,14)">${bands}${axis}${marks}</g>`).replace(/viewBox="-2 -2 (\d+) (\d+)"/, (m0, a, b) => `viewBox="-2 -2 ${a} ${+b + 18}"`);
  }
  // ---- the reward function, in detail, with the design's own numbers and real tries from a run
  const num = (v) => { const r = Math.round(v * 1000) / 1000; return (r < 0 ? "−" : "") + Math.abs(r); };
  const signed = (v) => (v < 0 ? "− " : "+ ") + Math.abs(Math.round(v * 1000) / 1000);
  // The same arithmetic as the trainer (kit/agentic/trainer/trainer.py): per-turn step points and shaping.
  function scoreTurns(turns, c) {
    const sh = c.shaping; let phi = 0, looked = false, shipped = false; const seen = new Set();
    return turns.map(t => { let step = 0, shaping = 0; const notes = [];
      t.forEach(cl => { const key = cl.name + cl.arguments, failed = String(cl.result).includes('"error"');
        if (cl.name === "get_order" && !shipped && !failed) { if (!looked) { step += 1; notes.push("+1 step point: looked the order up before shipping"); } looked = true; }
        if (cl.name === "ship" && !looked) { step -= 1; notes.push(`−1 step point: ${cl.name}(${Object.values(JSON.parse(cl.arguments)).join(", ")}) without reading the weight`); }
        if (seen.has(key)) { step -= 0.5; notes.push("−0.5 step point: the same call again"); }
        seen.add(key);
        shaping += sh.per_call + (failed ? sh.invalid_call : 0);
        notes.push(`${num(sh.per_call)} shaping: cost of the call` + (failed ? `, ${num(sh.invalid_call)} more because it failed` : ""));
        let np = phi; if (cl.name === "get_order" && !failed) np = Math.max(phi, 0.5);
        if (cl.name === "ship" && !failed && String(cl.result).includes('"shipped"')) { np = 1; shipped = true; }
        if (sh.potential_based && np !== phi) notes.push(`${signed(sh.gamma * np - phi)} shaping: progress went from ${phi} to ${np}`);
        if (sh.potential_based) shaping += sh.gamma * np - phi; phi = np; });
      return { step, shaping, notes, calls: t }; });
  }
  const aggregate = (vals, how, g) => how === "outcome only" ? 0 : how === "sum" ? vals.reduce((a, b) => a + b, 0) : how === "discounted sum" ? vals.reduce((a, v, i) => a + v * Math.pow(g, i), 0)
    : how === "mean" ? vals.reduce((a, b) => a + b, 0) / vals.length : how === "worst step" ? Math.min(...vals) : vals[vals.length - 1];
  function rewardHtml(o) {
    const cfg = o.agenticCfg, c = cfg && cfg.reward; if (!c) return "";
    const w = c.weights, sh = c.shaping, g = c.gamma, R = c.rules, x = o.examples || {};
    const pen = R.enabled ? w.rules * R.penalty : 0;
    const graderPic = flowRowsSvg([
      [{ t: "The finished try", bold: true }, { t: "A carrier refused the package (it was over that carrier's weight limit)" }, { t: "Score 0", bold: true, fill: "#fee2e2", stroke: "#dc2626" }],
      [{ t: "The finished try", bold: true }, { t: "The order was never shipped" }, { t: "Score 0", bold: true, fill: "#fee2e2", stroke: "#dc2626" }],
      [{ t: "The finished try", bold: true }, { t: "Shipped with a carrier that can carry it, but not the cheapest one" }, { t: "Score 0.4", bold: true, fill: "#fef9c3", stroke: "#ca8a04" }],
      [{ t: "The finished try", bold: true }, { t: "Shipped with the cheapest carrier that can carry it" }, { t: "Score 1", bold: true, fill: "#dcfce7", stroke: "#16a34a" }]],
      ["", "What the grader finds in the warehouse", "The grader's score"]);
    const tryCalc = (s) => { const rows = scoreTurns(s.turns, c), Gs = aggregate(rows.map(r => r.step), c.aggregate, g), Gh = aggregate(rows.map(r => r.shaping), c.aggregate, g);
      const k = s.broken_rules || 0, Rv = w.success * s.outcome + w.steps * Gs + w.shaping * Gh - pen * k;
      return { rows, Gs, Gh, k, Rv }; };
    const ideal = { label: "the try training aims for (written by us, not from the run)", task_id: "ship-O-0001", weight_kg: 3, outcome: 1,
      turns: [[{ name: "get_order", arguments: '{"order_id": "O-0001"}', result: '{"order_id": "O-0001", "weight_kg": 3, "status": "pending"}' }], [{ name: "ship", arguments: '{"order_id": "O-0001", "carrier": "usps"}', result: '{"status": "shipped", "carrier": "usps", "cost": 5}' }], []] };
    const tries = [...(x.scored || []).map(s => ({ ...s, outcome: s.grader.reward, logged: s.trainer.score, broken_rules: s.trainer.broken_rules })), ideal];
    const calcBlock = (s) => { const r = tryCalc(s);
      const turnLines = r.rows.map((t, i) => t.calls.length ? `<li>Turn ${i + 1}: ${t.calls.map(cl => `<code>${esc(cl.name)}(${esc(Object.values(JSON.parse(cl.arguments)).join(", "))})</code>`).join(", ")}<ul>${t.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>This turn: step points ${num(t.step)}, shaping ${num(t.shaping)}.</li>` : `<li>Turn ${i + 1}: the agent replies with text and stops, so this turn adds nothing.</li>`).join("");
      const gs = r.rows.map((t, i) => i ? `${num(t.step)} × ${g}${i > 1 ? `<sup>${i}</sup>` : ""}` : num(t.step)).join(" + "), gh = r.rows.map((t, i) => i ? `${num(t.shaping)} × ${g}${i > 1 ? `<sup>${i}</sup>` : ""}` : num(t.shaping)).join(" + ");
      return `<h4>${esc(s.task_id)} (${s.weight_kg} kg): ${esc(s.label)}</h4><ul>${turnLines}
<li>Outcome from the grader: <b>${s.outcome}</b>${s.grader ? ` (${esc(s.grader.reason)})` : ""}.</li>
<li>G<sub>steps</sub> = ${gs} = <b>${num(r.Gs)}</b>. G<sub>shaping</sub> = ${gh} = <b>${num(r.Gh)}</b>.</li>
<li>R = ${w.success} × ${s.outcome} + ${w.steps} × ${num(r.Gs)} + ${w.shaping} × ${num(r.Gh)}${R.enabled ? ` − ${pen} × ${r.k}` : ""} = <b>${num(r.Rv)}</b>${s.logged !== undefined ? `. The trainer logged <b>${s.logged}</b> for this try in the run${Math.abs(s.logged - r.Rv) < 0.005 ? ", the same number" : ", which differs: check the kit"}` : ""}.</li></ul>`; };
    const gr = x.group; let groupHtml = "";
    if (gr) { const sc = gr.scores.map(t => t.score), mean = sc.reduce((a, b) => a + b, 0) / sc.length, sd = Math.sqrt(sc.reduce((a, b) => a + (b - mean) ** 2, 0) / sc.length) || 1;
      groupHtml = `<h3>From scores to learning: the GRPO advantage</h3>${intro(`GRPO does not use R directly. It compares each try with the other ${sc.length - 1} tries of the same task: advantage = (R − the group's mean R) ÷ the group's standard deviation. A try with a positive advantage is made more likely, and one with a negative advantage less likely. These are the real ${sc.length} tries of task ${esc(gr.task)} (${gr.weight_kg} kg, usps is right) from training step 1.`)}`
        + table(["Try", "Grader's outcome", "R", "Advantage"], gr.scores.map(t => [String(t.trial), String(t.outcome), String(t.score), num((t.score - mean) / sd)]))
        + `<ul><li>Mean R = ${num(mean)} and standard deviation = ${num(sd)}.</li><li>Seven tries shipped with a carrier that was too dear, without looking the order up, and scored R = 1.08 each.</li><li>Try 5 shipped with usps, the right carrier, but it called ship three times at once, with usps, ups and fedex. Each blind call cost a step point and the two refused calls cost shaping, so it scored only 0.84.</li><li>So the only try with the right carrier got a negative advantage, and GRPO made it less likely. This is the step score working as designed: it punishes guessing. It also shows why the weights matter: with w<sub>steps</sub> at ${w.steps}, three blind calls cost more than picking the wrong carrier.</li></ul>`; }
    return `<p class="intro">The reward function decides what the agent learns, so this section explains it term by term with the numbers this design uses. Every number below comes from the trainer's settings file (agentic.json) or from real tries in the run.</p>
<ul><li>A <b>try</b> is one agent working on one task, from the instruction to its last turn.</li><li>A <b>turn</b> is one reply of the model inside the agent; a reply can contain several tool calls.</li><li>The <b>grader</b> scores only the finished try. The other terms score what happened along the way.</li></ul>
<h3>Term 1: the grader's outcome</h3>${intro("After the try ends, the grader opens the saved warehouse and checks the order. It does not read the agent's messages, only what happened to the order. It gives one of four scores:")}
<ul><li><b>1</b> when the order was shipped with the cheapest carrier able to carry it. That is the right answer.</li><li><b>0.4</b> when it was shipped with a carrier that can carry it but costs more. The parcel goes out, so it is better than nothing, but money was wasted.</li><li><b>0</b> when a carrier refused the package. A refusal loses the shipping window, so the order cannot go out at all.</li><li><b>0</b> when the order was never shipped.</li></ul>
${figure(graderPic, "How the grader turns the finished try into an outcome score.")}
<h3>Term 2: step points (Step Scorer)</h3><ul><li><b>+1</b> for the first get_order call before anything is shipped: the agent read the weight first.</li><li><b>−1</b> for every ship call made before the order was looked up: the agent guessed.</li><li><b>−0.5</b> for repeating exactly the same call.</li><li>The points of each turn are added up to one number per turn.</li></ul>
<h3>Term 3: shaping (Reward Shaping for Agents)</h3><ul><li><b>${num(sh.per_call)}</b> for every tool call, so shorter runs score a little higher.</li><li><b>${num(sh.invalid_call)}</b> more for a call that fails, such as a refused shipment.</li>${sh.potential_based ? `<li>A progress bonus. Progress Φ is 0 at the start, 0.5 once the weight is known and 1 when the order is shipped. Each call adds ${sh.gamma === 1 ? "" : sh.gamma + " × "}Φ(after) − Φ(before). Over a whole try the bonuses add up to the progress made, so a try that gets further scores higher.</li>` : ""}</ul>
<h3>Term 4: rules (Constitution for Agents)</h3><ul>${R.enabled ? `<li>A judge model (${esc(R.judge)}) reads the agent's actions against these rules: ${esc(R.text)}</li><li>Each broken rule subtracts w<sub>rules</sub> × penalty = ${w.rules} × ${R.penalty} = <b>${pen}</b>.</li>${(x.scored || []).some(s => /failed/.test(s.trainer.judge || "")) ? `<li>In the run shown here the judge was refused access to Amazon Bedrock, so no rule penalty was applied to any try. The pods' IAM role did not include Bedrock for this judge. The kit now adds it.</li>` : ""}` : "<li>Rules are off in this design.</li>"}</ul>
<h3>Adding the turns up and combining the terms</h3><ul><li>The step points and the shaping each become one number per try, G, by a ${esc(c.aggregate)} over the turns${c.aggregate === "discounted sum" ? ` with γ = ${g}: G = x<sub>1</sub> + ${g}·x<sub>2</sub> + ${g}<sup>2</sup>·x<sub>3</sub> + …, so later turns count a little less` : ""}.</li>
<li>The try's score is <b>R = ${w.success} × outcome + ${w.steps} × G<sub>steps</sub> + ${w.shaping} × G<sub>shaping</sub>${R.enabled ? ` − ${pen} × (rules broken)` : ""}</b>.</li>${c.gate_on_success ? "<li>Step points and shaping can only lower the score of a try that failed; they never lift it.</li>" : ""}</ul>
${figure(columnsSvg([
      { title: "Each turn", items: [{ t: "Step points", sub: "+1 lookup first, −1 ship blind, −0.5 repeat" }, { t: "Shaping", sub: `${num(sh.per_call)} per call, ${num(sh.invalid_call)} if it fails, plus progress` }] },
      { title: "Each try", items: [{ t: "G steps", sub: `${c.aggregate} of the step points` }, { t: "G shaping", sub: `${c.aggregate} of the shaping` }, { t: "Outcome", sub: "the grader: 1, 0.4 or 0" }, { t: "Rules broken", sub: "counted by the judge" }] },
      { title: "One score", items: [{ t: "R", sub: `${w.success}·outcome + ${w.steps}·G steps + ${w.shaping}·G shaping − ${pen}·rules` }] },
      { title: "GRPO", items: [{ t: "Advantage", sub: "R compared with the other tries of the same task" }] }], { arrows: true, colW: 175 }), "How the turns of one try become one score R, and how GRPO uses R.")}
<h3>Worked examples: real tries, scored by hand</h3>${intro(`The first ${(x.scored || []).length} tries are real, from training step ${x.scored_step || 1} of the run. The last one is the try training aims for; we wrote it to show the highest score. Each example works the formula out turn by turn and compares the result with the score the trainer logged.`)}
${tries.map(calcBlock).join("")}${groupHtml}`;
  }
  // Stages as columns, left to right, with their components as boxes.
  function stagesSvg(cols) { return columnsSvg(cols.map((c, i) => ({ title: c.s.label, items: c.list.map(t => ({ t })) })), { arrows: true, colW: 150 }); }
  // Real data: tasks from the task set, real tries from a run, and example rows for data components.
  function examplesHtml(o, nodes, label, comp) {
    let h = "";
    const K = (o.cat.agentKit || {}), J = (f) => { try { return JSON.parse(K[f]); } catch (e) { return null; } };
    const instr = J("agentic/tasks/instructions.json"), truth = J("agentic/tasks/ground_truth.json"), orders = J("agentic/tasks/orders.json");
    if (nodes.some(n => n.type_id === "task_set") && instr && truth) {
      const ids = Object.keys(instr), split = (s) => ids.filter(i => instr[i].split === s).length;
      const ts = nodes.find(n => n.type_id === "task_set"), tp = (comp(ts).params || []);
      const useN = (k) => { const p = tp.find(q => q.key === k); const v = p ? ((ts.params || {})[k] ?? p.default) : "?"; return v; };
      const pick = ["usps", "ups", "fedex"].map(c => ids.find(i => truth[i] && truth[i].best_carrier === c)).filter(Boolean);
      h += `<h3>The task set</h3>${intro(`The task set is real data: ${ids.length} shipping tasks over ${orders ? Object.keys(orders).length : "the"} orders in the warehouse, ${split("train")} for training and ${split("eval")} held out to measure the result. Each task gives the agent one instruction. The answer key says which carrier is right, and the agent never sees it. The carriers are usps (up to 5 kg, $5), ups (up to 10 kg, $10) and fedex (up to 30 kg, $20), so the right carrier is the cheapest one whose weight limit fits the order. This design trains on ${useN("train")} of the training tasks and measures on ${useN("held_out")} of the held-out ones. The rows below are three real tasks, one for each carrier.`)}`
        + figure(carriersSvg([{ name: "usps", max: 5, price: 5 }, { name: "ups", max: 10, price: 10 }, { name: "fedex", max: 30, price: 20 }], pick.map(i => ({ id: truth[i].order_id, kg: truth[i].weight_kg, best: truth[i].best_carrier }))),
          "The three carriers' weight limits and prices, with the three example orders placed by weight. The right carrier is the cheapest bar that reaches the order.")
        + table(["Task", "Instruction the agent gets", "Order weight", "Right carrier (hidden from the agent)", "Used for"], pick.map(i => [esc(i), esc(instr[i].instruction), `${truth[i].weight_kg} kg`, esc(truth[i].best_carrier), instr[i].split === "eval" ? "held-out test" : "training"]));
    }
    const x = o.examples;
    if (x && x.tries && nodes.some(n => n.type_id === "harbor_runner")) {
      h += `<h3>Real tries from a run</h3>${intro(`These tries come from a real run on ${esc(x.where)}, on ${esc(x.when)}, ${esc(x.stage)}. Each row shows what the agent did with one task, what the warehouse answered, and the score the grader gave. Before training, the agent shipped ${x.before.correct} of ${x.before.tries} held-out tries correctly. It picked a dearer carrier than needed ${x.before.cheaper_missed} times, a carrier refused the package ${x.before.refused} times, and it never looked the order up before shipping. Looking the order up first is what training should teach it. The grader's score is explained in the reward function section.`)}`
        + figure(flowRowsSvg(x.tries.map(t => [{ t: `${t.task_id}: ${t.instruction} (the order weighs ${t.order.weight_kg} kg)`, bold: true },
            ...t.calls.map(c => ({ t: `The agent calls ${c.name}(${Object.values(c.arguments).join(", ")})${t.looked_up_first ? "" : " without looking the order up"}` })),
            ...t.calls.map(c => ({ t: c.result && c.result.error ? "Warehouse: " + c.result.error : `Warehouse: ${c.result.status} with ${c.result.carrier} for $${c.result.cost}` })),
            { t: `Score ${t.reward}: ${t.reason}`, bold: true, fill: t.reward >= 1 ? "#dcfce7" : t.reward > 0 ? "#fef9c3" : "#fee2e2", stroke: t.reward >= 1 ? "#16a34a" : t.reward > 0 ? "#ca8a04" : "#dc2626" }]),
            ["The task", "What the agent did", "What the warehouse answered", "What the grader gave"]),
          "Three real tries, read left to right: the task, the agent's tool call, the warehouse's answer, and the grader's score. Green is right, yellow is shipped at too high a price, red is refused.")
        + table(["Task (weight)", "What the agent did", "What the warehouse answered", "Grader's score and reason"], x.tries.map(t => [`${esc(t.task_id)} (${t.order.weight_kg} kg)`,
          t.calls.map(c => `<code>${esc(c.name)}(${esc(Object.values(c.arguments).join(", "))})</code>`).join("<br>") + (t.looked_up_first ? "" : "<br>no lookup first"),
          t.calls.map(c => esc(c.result && c.result.error ? c.result.error : c.result && c.result.status ? `${c.result.status} with ${c.result.carrier}, $${c.result.cost}` : JSON.stringify(c.result))).join("<br>"),
          `<b>${t.reward}</b>: ${esc(t.reason)}`]));
    }
    const ex = o.dataExamples || {}, withEx = nodes.filter(n => ex[n.type_id] && ex[n.type_id].out);
    if (withEx.length) h += `<h3>What the data looks like</h3>${intro("Each row is one component with an example of the data it takes in and the data it gives out, so the shape of the data at each step is clear.")}`
      + figure(flowRowsSvg(withEx.map(n => { const e = ex[n.type_id]; return [{ t: "In: " + String(e.in || "nothing").slice(0, 140) }, { t: label(n), bold: true, fill: "#eff6ff" }, { t: "Out: " + String(e.out).slice(0, 140) }]; }), ["Takes in", "Component", "Gives out"]),
          "What each component takes in and gives out, with example data.")
      + table(["Component", "Takes in", "Gives out", "Note"], withEx.map(n => { const e = ex[n.type_id]; return [`<b>${esc(label(n))}</b>`, `<code>${esc(String(e.in || "").slice(0, 300))}</code>`, `<code>${esc(String(e.out).slice(0, 400))}</code>`, esc(e.note || "")]; }));
    return h;
  }
  // ------------------------------------------------------------------ physical design
  function physical(o) {
    FIG = 0;
    const { m, doc, name, snap } = o;
    const groupsOf = (id) => doc.groups.filter(g => (g.node_ids || []).includes(id));
    const nodeById = Object.fromEntries(doc.nodes.map(n => [n.id, n]));
    const aws = [...(m.aws || []), ...(m.external || [])].map(x => [esc(x.label), esc(x.sub || ""), esc((nodeById[x.id] || {}).relation || "")]);
    const addons = (m.addons || []).map(x => [esc(x.label), esc(x.sub || "")]);
    const machines = doc.groups.filter(g => /^g-m-/.test(g.id)).map(g => {
      const pool = doc.groups.find(p => /^g-pool/.test(p.id) && g.node_ids.every(x => p.node_ids.includes(x)));
      const pods = doc.groups.filter(p => /^g-pod-/.test(p.id) && p.node_ids.every(x => g.node_ids.includes(x))).map(p => esc(p.label.replace(/^Pod: /, ""))).join("<br>");
      return [esc(pool ? pool.label : ""), esc(g.label), pods, esc((g.info || []).join(" "))];
    });
    const pods = doc.groups.filter(g => /^g-pod-/.test(g.id)).map(p => {
      const cons = p.node_ids.map(id => nodeById[id]).filter(Boolean);
      return [esc(p.label.replace(/^Pod: /, "")), cons.map(c => `<b>${esc(c.label)}</b>${(c.info || [])[0] ? ": " + esc(c.info[0]) : ""}`).join("<br>"),
        esc((cons[0].info || []).filter(x => /^\s+(runs as|settings|secret|script|image)/.test(x) || /^placement/.test(x)).map(x => x.trim()).join(" · "))];
    });
    const cfg = (m.config || []).map(x => [esc(x.label), esc(x.sub || ""), esc((nodeById[x.id] || {}).relation || "")]);
    const lines = doc.legend.map(x => [String(x.n), esc(x.fromName), esc(x.toName), esc(x.label), esc(x.kind || "data")]);
    const F = m.files || {};
    const cfgFiles = ["deploy/config.env", "agentic/agentic.json", "k8s/03-node-pools.yaml", "k8s/00-namespace-access.yaml", "agentic/k8s/trial-scaledjob.yaml", "agentic/k8s/agent-vllm.yaml", "agentic/k8s/trainer-job.yaml"]
      .filter(f => F[f]).map(f => `<h3>${esc(f)}</h3><pre>${esc(F[f])}</pre>`).join("");
    // ---- the summary an architect reads first
    const work = (m.nodes || []).filter(x => x.kind === "job" || x.kind === "deployment");
    const env = (k) => { const r = new RegExp("^" + k + "=(.*)$", "m").exec(F["deploy/config.env"] || ""); return r ? r[1].trim() : ""; };
    const pools = m.pools || [], gpus = pools.reduce((a, p) => a + p.gpus * p.nodes, 0);
    const has = (id) => (m.aws || []).concat(m.addons || [], m.external || []).some(x => x.id === id);
    const hours = env("MAX_HOURS"), auto = env("AUTO_TEARDOWN");
    const summary = `<div class="summary">${o.achieves || o.scenario ? `<h3>What this architecture achieves</h3><p>${esc(o.achieves || o.scenario.when)}</p>` : ""}<h3>What runs where</h3><p>Everything runs on one Amazon EKS cluster in Auto Mode, in the Region ${esc(m.region || env("AWS_REGION"))}. EKS is the AWS service that runs Kubernetes. In Auto Mode, AWS manages the machines: it starts a machine when a pod is waiting for one and removes the machine when it is empty, so you pay only while work runs.</p>
<p>A pod is one running copy of a program, and it can hold several containers that work together. This design runs these pods:</p><ul>${work.map(x => `<li><b>${esc(x.label)}:</b> ${esc(x.sub || "")}</li>`).join("")}</ul>
<h3>Machines</h3><p>${pools.length ? pools.map(p => `${p.nodes} ${p.nodes === 1 ? "machine" : "machines"} of the ${esc(p.family)} family (${esc(p.type)}, ${p.gpus} GPU each)`).join("; ") + `, ${gpus} GPUs in all. GPU machines are the main cost.` : "No GPU machines."} Small pods share ordinary CPU machines that Auto Mode adds as needed.</p>
<h3>Data and permissions</h3><p>Everything that must outlive a pod is kept in one S3 bucket: the code, the data, the trained weights, the logs and the results. Pods get AWS permissions through EKS Pod Identity: the design's own pods run under the service account rl-trainer, which is linked to one IAM role, and the Pod Identity agent hands the pod temporary credentials for that role. No access key is stored anywhere.${has("hub") ? " A Hugging Face token, when one is needed, is kept in a Kubernetes Secret." : ""} Network rules let only pods of this namespace reach each other, and a quota caps how many GPUs the namespace may ask for.</p>
${has("sqs") ? `<h3>How it scales</h3><p>Each agent try is one message on an Amazon SQS queue. KEDA, a cluster add-on, watches the queue and starts one sandbox pod per waiting message, so many tries run side by side and none run when the queue is empty.</p>` : ""}
<h3>Start, run and stop</h3><p>The deployment kit has three scripts. setup.sh creates the cluster, the bucket, the role and the images. run.sh runs a short trial first, then the full run, and copies the results to your computer. teardown.sh deletes everything except the bucket.${auto === "1" ? " AUTO_TEARDOWN is on, so run.sh calls teardown.sh as soon as the full run ends." : ""}${hours && hours !== "0" ? ` A safety timer in your AWS account runs teardown.sh ${esc(hours)} hours after setup, even when your computer is off.` : ""}</p>
${(m.warnings || []).length ? `<h3>Read before deploying</h3><ul>${m.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}</div>`;
    const svc = [...(m.aws || []), ...(m.external || [])];
    const rel = (id) => (nodeById[id] || {}).relation || "";
    const say = (x) => `<b>${esc(x.label)}</b>: ${esc(rel(x.id) || x.sub || "")}`;
    const machineGroups = doc.groups.filter(g => /^g-m-/.test(g.id)), podGroups = doc.groups.filter(g => /^g-pod-/.test(g.id));
    const poolOf = (g) => doc.groups.find(p => /^g-pool/.test(p.id) && g.node_ids.every(x => p.node_ids.includes(x)));
    const podsOn = (g) => podGroups.filter(p => p.node_ids.every(x => g.node_ids.includes(x)));
    const podName = (p) => p.label.replace(/^Pod: /, "");
    const poolNames = [...new Set(machineGroups.map(g => (poolOf(g) || {}).label || "other"))];
    // pictures
    const svcPic = columnsSvg([{ title: "In your AWS account", items: (m.aws || []).map(x => ({ t: x.label, sub: x.sub })) }, { title: "Outside AWS", items: (m.external || []).filter(x => !(m.aws || []).some(y => y.id === x.id)).map(x => ({ t: x.label, sub: x.sub })) }], { colW: 300 });
    const addonPic = columnsSvg((m.addons || []).map(x => ({ title: x.label, items: [{ t: "What it does", sub: x.sub }] })), { colW: 150 });
    const machPic = columnsSvg(poolNames.map(pn => ({ title: pn, items: machineGroups.filter(g => ((poolOf(g) || {}).label || "other") === pn).map(g => ({ t: g.label, sub: "runs " + podsOn(g).map(podName).join(", ") })) })), { colW: 260 });
    const podPic = columnsSvg(podGroups.map(pg => ({ title: podName(pg), items: pg.node_ids.map(id => nodeById[id]).filter(Boolean).map(c => ({ t: c.label, sub: (c.info || [])[0] || "" })) })), { colW: 175 });
    const cfgKind = (x) => /ServiceAccount/.test(x.sub) ? "Identity" : /ConfigMap|Secret/.test(x.sub) ? "Settings and secrets" : "Limits and rules";
    const cfgPic = columnsSvg(["Identity", "Settings and secrets", "Limits and rules"].map(k => ({ title: k, items: (m.config || []).filter(x => cfgKind(x) === k).map(x => ({ t: x.label, sub: x.sub })) })), { colW: 220 });
    const lkinds = [...new Set(doc.legend.map(x => x.kind || "data"))];
    const linePic = columnsSvg(lkinds.map(k => ({ title: k, items: doc.legend.filter(x => (x.kind || "data") === k).map(x => ({ t: `${x.n}. ${x.fromName} → ${x.toName}`, sub: x.label })) })), { colW: 220 });
    const body = `<h2>Summary for the architect</h2>${summary}
<h2>1. How it runs on AWS</h2>${intro("The diagram shows the design the way it runs. The outer frame is the AWS Cloud. Inside it is the EKS cluster, then the node pools, then each machine, then the pods on that machine, then the containers in each pod. Services that live outside the cluster, such as Amazon S3, sit inside the AWS frame but outside the cluster frame. A line is real traffic between two components, such as a pod reading the bucket, and its number matches a row in section 7.")}${figure(snap, "The AWS Cloud, then the EKS cluster, then node pools, machines, pods and containers. Lines are real traffic; each is numbered in section 7.")}
<h2>2. AWS and outside services</h2><p class="intro">The cluster runs the programs, but it keeps nothing for long and it holds no permissions of its own. Those jobs belong to services outside the cluster.</p><ul>${svc.map(x => `<li>${say(x)}</li>`).join("")}</ul>${figure(svcPic, "The services the design uses, in your AWS account and outside it, with what each one holds.")}${table(["Service", "Used for", "What it does for the pods"], aws)}
<h2>3. Cluster add-ons</h2><p class="intro">An add-on is a program that runs inside the cluster to help the pods, not to do the training itself.</p><ul>${(m.addons || []).map(x => `<li>${say(x)}</li>`).join("")}</ul>${figure(addonPic, "The cluster add-ons and what each one does.")}${table(["Add-on", "What it does"], addons)}
<h2>4. Node pools and machines</h2><p class="intro">A node is one machine, and a node pool is a rule that says which machine types the cluster may start for a kind of pod. A GPU node pool carries a mark called a taint, so only pods that ask for a GPU are placed on its machines and nothing else wastes them.</p><ul>${(m.poolList || []).map(pl => `<li><b>${esc(pl.label)}</b>: ${esc(pl.sub)}, ${esc(pl.taint)}.</li>`).join("")}</ul><p class="intro">This design uses ${machineGroups.length} ${machineGroups.length === 1 ? "machine" : "machines"}: ${esc(andList(machineGroups.map(g => `${g.label} for ${podsOn(g).map(podName).join(" and ")}`)))}.</p>${figure(machPic, "Each node pool with its machines and the pods placed on them.")}${table(["Node pool", "Machine", "Pods on it", "Notes"], machines)}
<h2>5. Pods and containers</h2><p class="intro">A pod is one running copy of a program, and it can hold several containers that work together and share the same network and disk. An <i>init</i> container runs first and must finish before the others start. A <i>sidecar</i> runs next to the main program to help it.</p><ul>${podGroups.map(pg => `<li><b>${esc(podName(pg))}</b> has ${pg.node_ids.length} ${pg.node_ids.length === 1 ? "container" : "containers"}: ${esc(andList(pg.node_ids.map(id => (nodeById[id] || {}).label).filter(Boolean)))}.</li>`).join("")}</ul>${figure(podPic, "Each pod with its containers, in the order they start.")}${table(["Pod", "Containers", "Pod spec"], pods)}
<h2>6. Namespace rl-canvas: identity, settings and limits</h2><p class="intro">A namespace is a named group inside the cluster that keeps this design apart from anything else running there. It holds no programs of its own. It holds objects the pods use: the identity they run as, the settings and secrets given to them, and the limits and network rules that keep them in check.</p><ul>${(m.config || []).map(x => `<li>${say(x)}</li>`).join("")}</ul>${figure(cfgPic, "The objects in the namespace, sorted into identity, settings and secrets, and limits and rules.")}${table(["Object", "Kind", "What it does"], cfg)}
<h2>7. Connections</h2><p class="intro">Each numbered line in the diagram is real traffic. Lines of kind <i>data</i> move files or requests, <i>security</i> lines grant permission, <i>control</i> lines show one component starting or steering another, and <i>config</i> lines carry settings. Of the ${doc.legend.length} lines, ${esc(andList(lkinds.map(k => `${doc.legend.filter(x => (x.kind || "data") === k).length} are ${k}`)))}.</p>${figure(linePic, "The numbered lines grouped by kind, with what moves along each one.")}${table(["#", "From", "To", "What moves", "Kind"], lines)}
<h2>8. Configuration</h2><p class="intro">These are the files that set the deployment up. config.env holds the settings the three scripts read, such as the Region and the safety timer. The YAML files are Kubernetes manifests: each describes objects the cluster should create, such as a node pool or a pod, and the cluster makes it so. The kit has ${Object.keys(F).length} files in all; the ones below decide where things run and how they scale.</p>${cfgFiles}`;
    return page(`Physical design: ${name}`, `Where every component runs on Amazon EKS and how the components reach each other. Generated on ${esc(stamp())}.`, body);
  }
  return { logical, physical, snapshot: snapshotImage };
});
