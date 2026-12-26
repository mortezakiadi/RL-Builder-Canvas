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
  // ------------------------------------------------------------------ the data, for the summaries
  // What data the design uses, how it was made and split, what the agent may and may not see,
  // and three real rows, each as a small two-column table so long text wraps.
  function dataHtml(o) {
    const used = o.dataUsed || []; if (!used.length) return "";
    const val = (v) => Array.isArray(v) ? v.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(", ") : typeof v === "object" && v ? JSON.stringify(v) : String(v);
    return `<h3>The data</h3>` + used.map(({ part, sd, rows }) => {
      const cols = sd.columns || {};
      const ex = rows.map((r, i) => `<p style="margin:8px 0 2px"><b>Example ${i + 1}</b></p>` + table(["Field", "Value"], Object.entries(r).map(([k, v]) =>
        [`<b>${esc(k)}</b>${cols[k] ? `<br><span class="dim">${esc(cols[k])}</span>` : ""}`, esc(val(v).slice(0, 700))]))).join("");
      return `<p><b>${esc(sd.title)}</b>, used by ${esc(part)}. ${esc(sd.what || "")} ${esc(sd.why || "")}</p>${sd.caution ? `<p>${esc(sd.caution)}</p>` : ""}${ex}`;
    }).join("");
  }
  // ------------------------------------------------------------------ every part, one by one
  // What a port carries, in plain words, when the port has no label of its own.
  const CARRIES = { prompts: "prompts or tasks", demos: "demonstration examples", pref_pairs: "preference pairs (a better and a worse answer)",
    labels: "labels", model: "a model's weights", ref_model: "a frozen reference model", critic: "a critic model", reward_fn: "scores",
    rollouts: "generated answers", env: "an environment the agent acts in", agent: "the agent loop", sandbox: "isolated sandboxes",
    trajectories: "saved trajectories (every turn of each try)", metric: "measurements", compute: "GPUs", framework: "the training framework",
    addon: "add-ons", control: "settings or rules", constraint: "a limit to respect", regularizer: "an extra term in the loss" };
  // For each part: why it is here, its role, what it takes in and from whom, what it does, what it
  // gives out and who uses it; then the same for every piece inside its box, as it is in this design.
  function partsHtml(o, nodes, edges, comp, label, val, stageName) {
    const cat = o.cat, ex = o.dataExamples || {}, lessons = o.lessons || {};
    const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
    const steps = ((o.path || {}).steps || []).filter(st => st.type_id);
    const whyHere = (n) => { const st = steps.filter(x => x.type_id === n.type_id); return st.length === 1 ? st[0].explanation : ""; };
    const carries = (port) => port.label || CARRIES[port.port_type] || String(port.port_type || "").replace(/_/g, " ");
    const portOf = (n, name) => (comp(n).ports || []).find(p => p.name === name) || {};
    const names = (list) => andList(list.map(x => `<b>${esc(x)}</b>`));
    const plain = (t) => String(t || "").replace(/\{\{[A-Za-z0-9_]+:([^}]+)\}\}/g, "$1");
    const need = (n, p) => { const r = p.required; if (!r || r === true) return !!r;
      const q = (comp(n).params || []).find(x => x.key === r.param) || { key: r.param }; const x = Number(val(n, q));
      return r.op === ">" ? x > r.value : r.op === ">=" ? x >= r.value : x === r.value; };
    const spec = (n) => (cat.containers || {})[n.type_id] || {};
    const out = nodes.map(n => {
      const c = comp(n), lesson = lessons[n.type_id] || {};
      const ins = (c.ports || []).filter(p => p.direction === "in"), outs = (c.ports || []).filter(p => p.direction === "out");
      const inLines = ins.map(p => {
        const from = edges.filter(e => e.target.node === n.id && e.target.port === p.name).map(e => label(byId[e.source.node]));
        if (from.length) return `<li>${esc(carries(p))}, from ${names(from)}.</li>`;
        const inside = (spec(n).port_slots || {})[p.name];
        if (inside) { const ch = (spec(n).children || []).find(x => x.ref === inside) || {};
          const pn = (cat.components[ch.type_id] || {}).display_name || inside;
          return need(n, p) ? `<li>${esc(carries(p))}: made inside its own box by the <b>${esc(pn)}</b>.</li>`
            : `<li>${esc(carries(p))}: not needed here, so the <b>${esc(pn)}</b> in its box is switched off.</li>`; }
        return need(n, p) ? `<li>${esc(carries(p))}: <b>needed but not connected yet.</b></li>` : "";
      }).filter(Boolean);
      const outLines = outs.map(p => {
        const to = edges.filter(e => e.source.node === n.id && e.source.port === p.name).filter(e => byId[e.target.node])
          .map(e => { const t = byId[e.target.node], shared = edges.filter(o => o.target.node === t.id && o.target.port === e.target.port).length - 1;
            const into = shared > 0 ? `into its "${e.target.port.replace(/^in_/, "").replace(/_/g, " ")}" input, with ${shared} other ${shared > 1 ? "lines" : "line"}` : `as ${carries(portOf(t, e.target.port))}`;
            return `<b>${esc(label(t))}</b> (${esc(into)})`; });
        if (to.length) return `<li>${esc(carries(p))}, used by ${andList(to)}.</li>`;
        return p.port_type === "metric" ? `<li>${esc(carries(p))}: for you to read; no other part needs them.</li>` : `<li>${esc(carries(p))}: nothing on the canvas uses this yet.</li>`;
      });
      const why = whyHere(n) || lesson.role || "";
      const e = ex[n.type_id];
      const rows = [
        ["Why it is here", esc(why || first(c.description))],
        ["Its role", `${esc(stageName(n) ? stageName(n) + " stage. " : "")}${esc(sentences(c.description, 2))}`],
        ["What it takes in", inLines.length ? `<ul>${inLines.join("")}</ul>` : "Nothing: it is a starting point of the design."],
        ["What it does with it", esc(lesson.plain ? sentences(plain(lesson.plain), 2) : sentences(c.description, 3)) + (e && e.out ? `<br><span class="dim">Example: ${esc(e.in && e.in !== "—" ? e.in + " → " : "")}${esc(String(e.out).slice(0, 240))}</span>` : "")],
        ["What it gives out, and to whom", outLines.length ? `<ul>${outLines.join("")}</ul>` : "Nothing: it is an end point of the design (a result you read)."],
      ];
      return `<h3>${esc(label(n))}</h3>${table(["", ""], rows.map(([k, v]) => [`<b>${esc(k)}</b>`, v]))}${piecesHtml(o, n, byId, comp, label, val)}`;
    });
    return out.join("");
  }
  function piecesHtml(o, n, byId, comp, label, val) {
    const cat = o.cat, spec = (cat.containers || {})[n.type_id];
    if (!spec || !(spec.children || []).length) return "";
    let state = []; try { state = o.A.boxSlots(o.graph, cat, n); } catch (e) {}
    const st = Object.fromEntries(state.map(x => [x.ref, x]));
    const pname = (ref) => { const ch = spec.children.find(x => x.ref === ref) || {}; const t = (st[ref] || {}).type_id || ch.type_id; return (cat.components[t] || {}).display_name || ref; };
    const rel = spec.relations || [];
    const edges = o.graph.edges || [];
    const rows = spec.children.map(ch => {
      const s = st[ch.ref] || {}, t = s.type_id || ch.type_id, ct = cat.components[t] || {};
      let on = "In use.";
      if (s.external) {
        const port = Object.keys(spec.port_slots || {}).find(k => spec.port_slots[k] === ch.ref);
        const src = edges.filter(e => e.target.node === n.id && e.target.port === port).map(e => label(byId[e.source.node]));
        on = `Not used inside the box: ${andList(src) || "a connected part"} plays this role instead.`;
      } else if (s.active === false && ch.active_when) {
        const c = ch.active_when, p = (comp(n).params || []).find(x => x.key === c.param) || { key: c.param, label: c.param };
        const words = { ">": "is above", ">=": "is at least", "==": "is" }[c.op] || c.op;
        on = `Off in this design: it is used only when "${p.label || p.key}" ${words} ${c.value}, and here it is ${JSON.stringify(val(n, p))}.`;
      }
      if (t !== ch.type_id) on += ` You swapped in ${ct.display_name || t}.`;
      const changed = Object.entries(s.params || {}).map(([k, v]) => { const q = (ct.params || []).find(x => x.key === k); return q && JSON.stringify(q.default) !== JSON.stringify(v) ? `"${q.label || k}" ${JSON.stringify(v)}` : ""; }).filter(Boolean);
      if (changed.length) on += ` Settings you changed: ${changed.join(", ")}.`;
      const ins = rel.filter(r => r.to === ch.ref).map(r => `${esc(r.label)}, from <b>${esc(pname(r.from))}</b>`);
      const port = Object.keys(spec.port_slots || {}).find(k => spec.port_slots[k] === ch.ref);
      const outs = rel.filter(r => r.from === ch.ref).map(r => `${esc(r.label)}, to <b>${esc(pname(r.to))}</b>`);
      const role = { trainable: "Trained: training changes its weights.", frozen: "Frozen: its weights never change.", synced: "A copy that receives the new weights after each training step.", noweights: "Code or data, with no model weights." }[ch.role] || "";
      return [`<b>${esc(ct.display_name || ch.ref)}</b>`, `${esc(ch.why || ct.description || "")} ${esc(role)}<br><i>${esc(on)}</i>`,
        ins.length ? ins.join("; ") : (port && !s.external ? "the part's own input of the same name" : "it starts from the part's inputs and settings, not from another piece"),
        outs.length ? outs.join("; ") : "its result leaves the box as the part's output, described above"];
    });
    return `<p class="intro">${esc(label(n))} opens into a box${spec.title ? ` titled “${esc(spec.title.replace(/:$/, ""))}”` : ""}. These are the pieces inside it, as they are in this design.</p>`
      + table(["Piece", "What it is for, and whether it is used here", "What it takes, and from which piece", "What it gives, and to which piece"], rows);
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
    const business = sc && sc.business ? `<h3>Why this exists: the business problem</h3><p>${esc(sc.business)}</p>${(sc.good || []).length ? `<h3>What good means here</h3><ul>${sc.good.map(g => `<li>${esc(g)}</li>`).join("")}</ul>` : ""}` : "";
    const summary = `<div class="summary">${business}<h3>What this architecture achieves</h3><p>${achieves ? esc(achieves) : fallback}</p>
${sc && sc.when ? `<h3>When to use it</h3><p>${esc(sc.when)}</p>` : ""}
${o.whyRl ? `<h3>Why reinforcement learning, and not a prompt, a program or fine-tuning</h3><ul>${o.whyRl.map(t => `<li>${esc(t)}</li>`).join("")}</ul>${o.examples && o.examples.baselines ? `<p>The measured scores are in the section Worked examples with real data.</p>` : ""}` : ""}
${sc && sc.watch ? `<h3>How success is measured</h3><p>${esc(sc.watch)}</p>` : ""}
${sc && sc.ablate ? `<h3>How to prove the design choices</h3><p>Run the comparisons below and keep a choice only if it wins: ${esc(sc.ablate)}</p>` : ""}
${o.examples ? `<h3>Real result</h3><p>${esc(realLine(o.examples))}</p>` : ""}${dataHtml(o)}</div>`;

    // ---- the stage picture
    const stagePic = stagesSvg(stages.map(s => ({ s, list: inStage(s.id).map(label) })).filter(x => x.list.length));
    const stageRows = stages.map(s => ({ s, list: inStage(s.id) })).filter(x => x.list.length)
      .map(x => [`<b>${esc(x.s.label)}</b>`, esc(x.s.hint || ""), x.list.map(q => esc(label(q))).join("<br>")]);

    // ---- components
    const compRows = nodes.map(n => [`<b>${esc(label(n))}</b>`, esc(stageName(n)),
      (comp(n).params || []).map(p => `${esc(p.label || p.key)}: <code>${esc(JSON.stringify(val(n, p)))}</code>`).join("<br>") || "<span class=pill>no settings</span>",
      esc(comp(n).description || "")]);
    // What each chosen option does, for the settings that explain their options (for example how the
    // Trajectory Reward combines the turns), so the document says what the design really computes.
    const explainOf = (p, v) => p.explain && (p.explain[String(v)] || p.explain["*"]);
    const explRows = nodes.flatMap(n => (comp(n).params || []).filter(p => explainOf(p, val(n, p)))
      .map(p => [`<b>${esc(label(n))}</b>`, esc(p.label || p.key), `<code>${esc(JSON.stringify(val(n, p)))}</code>`, esc(explainOf(p, val(n, p)))]));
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
${o.experiment && (o.experiment.rounds || []).length ? `${H("Experiment log")}${intro(`${esc(o.experiment.question)} Each round below was planned before it ran: the hypothesis, the one thing changed, the control and the bar that counts as a win. Then it records the measured result, what it means and the decision. ${esc(o.experiment.metric_note || "")}`)}` + o.experiment.rounds.map(r => `<h3>Round ${r.n}: ${esc(r.title)} (${esc(r.status === "done" ? "done" : r.status === "running" ? "running" : "planned")})</h3>${table(["Part of the round", ""], [["Hypothesis", esc(r.hypothesis)], ["Changed", esc(r.change)], ["Control", esc(r.control)], ["Measured", esc(r.metric)], ["Counts as a win if", esc(r.win_if)], ...(r.result ? [["Result", esc(r.result)]] : []), ...(r.interpretation ? [["What it means", esc(r.interpretation)]] : []), ...(r.decision ? [["Decision", esc(r.decision)]] : []), ["Evidence", esc(r.evidence || "")]])}${(r.runs || []).length ? table(["Run", "Final score", "95% range", "Correct answers", "Also"], r.runs.map(x => [esc(x.label), x.final == null ? "" : x.final.toFixed(3), x.ci ? `${x.ci[0].toFixed(3)} to ${x.ci[1].toFixed(3)}` : "", x.correct == null ? "" : `${Math.round(x.correct * 1000) / 10}%`, esc(x.extra || "")])) : ""}`).join("") : ""}
${H("Stages")}${intro("The work happens in stages, and every component belongs to one of them. Data comes first, then the models, then the reward that scores the model's work, then the trainer that changes the model, and last the evaluation that measures the result. The picture shows the stages in that order with the components of each one, and the table says what each stage is for.")}${figure(stagePic, "The stages of this architecture, in the order the work flows, with their components.")}${table(["Stage", "What happens in it", "Components"], stageRows)}
${H("Components and their settings")}<p class="intro">This section describes every component, stage by stage, and then lists its settings. A setting nobody changed shows its default.</p>${stageText}${figure(compPic, "Every component under its stage, with what it does in one line.")}${table(["Component", "Stage", "Settings", "What it does"], compRows)}${(() => { const b = typeof RLScore !== "undefined" && RLScore.breakdown(nodes, (t) => cat.components[t]); if (!b) return "";
  return `<h3>How an agent run's score is made</h3><p class="intro">One run of the agent gets one score, and GRPO compares the tries of the same task by it. The score adds up these terms, each with its weight, from the parts on the canvas: <code>${esc(b.final)}</code></p>${table(["Term", "From", "Weight", "What it adds"], b.terms.map(t => [`<b>${esc(t.name)}</b>`, esc(t.part + (t.present ? "" : " (not in this design)")), esc(String(t.weight)), esc(t.what + (t.note ? " " + t.note : ""))]))}<ul>${b.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>`; })()}${explRows.length ? `<h3>What the chosen settings compute</h3><p class="intro">Some settings choose a formula, such as how the per-turn scores of a run are combined into one score. This table gives the formula and the meaning of each choice made in this design.</p>${table(["Component", "Setting", "Chosen", "What it computes"], explRows)}` : ""}
${H("Every part: why it is here, what it takes and what it gives")}${intro("This section goes through the parts one by one. For each it says why the design has it, the role it plays, what it takes in and from which part, what it does with it, and what it gives out and which part uses that. For a part that opens into a box, a second table does the same for every piece inside the box, as it is set up in this design, including pieces that are switched off.")}${partsHtml(o, nodes, edges, comp, label, val, stageName)}
${false && subs ? `<h3>Components made of modules</h3>${intro("Some components are made of smaller modules. A module is <i>trained</i> when training changes its weights, <i>frozen</i> when its weights never change, <i>receives new weights</i> when it is a copy updated after each training step, and <i>code or data</i> when it has no model weights at all.")}${subs}` : ""}
${agentic && o.agenticCfg ? H("The reward function") + rewardHtml(o) : ""}
${H("Connections")}${intro(`Each arrow in the diagram moves one kind of data from one component to another. Of the ${edges.length} arrows, ${andList(kindCount)}. The picture groups the arrows by what they carry, so you can see at once where, for example, every reward ends up. The table lists every arrow with its number.`)}${figure(connPic, "The connections grouped by what they carry: each box is the receiving component, with the sender under it.")}${table(["#", "From", "To", "Carries"], conns)}

${examples ? H("Worked examples with real data") + examples : ""}
${issues.length ? H("Open points before building") + intro("These points come from checking the design against known rules. An <b>error</b> means it would not work as designed. A <b>warning</b> means it works, but the point needs a decision before you build it.") + table(["Severity", "Point"], issues.map(i => [esc(i.severity), esc(i.message)])) : ""}`;
    return page(`Logical design: ${name}`, `What the architecture achieves and how its components work together. Generated on ${esc(stamp())}.`, body);
  }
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
  // One sentence on the real run behind the examples.
  function realLine(x) {
    const b = x.before || {}, a = x.after;
    return `Before training, ${x.model} named the right service and cause in ${Math.round(100 * (b.success_rate || 0))}% of ${b.tries} held-out tries (mean outcome ${num(b.mean_outcome || 0)}).`
      + (a ? ` After 16 GRPO steps it did so in ${Math.round(100 * a.success_rate)}% (mean outcome ${num(a.mean_outcome)}).` : " The result after training will be added when the run finishes.")
      + (a && b.right_service !== undefined ? ` It named the right service in ${Math.round(100 * b.right_service)}% of tries before and ${Math.round(100 * a.right_service)}% after, and blamed a service that only suffered from the fault in ${Math.round(100 * b.blamed_victim)}% before and ${Math.round(100 * a.blamed_victim)}% after. It looked at the faulty service before answering in ${Math.round(100 * b.evidence_first)}% before and ${Math.round(100 * a.evidence_first)}% after. The investigation improved clearly; naming the exact cause improved less, and a longer run would show whether it keeps rising.` : "");
  }
  // Horizontal bars, one per row: label, value 0..1, and the value written out.
  function barsSvg(rows, opt = {}) {
    if (!rows.length) return "";
    const W = 640, lw = opt.labelW || 250, bh = 20, gap = 8, max = opt.max || 1;
    const g = rows.map((r, i) => { const y = i * (bh + gap), w = Math.max(1, (W - lw - 70) * Math.min(1, r.v / max));
      return `<text x="${lw - 8}" y="${y + 14}" text-anchor="end" font-size="10.5" fill="#0f172a">${esc(r.t)}</text><rect x="${lw}" y="${y}" width="${w}" height="${bh}" rx="4" fill="${r.color || "#0ea5e9"}"/><text x="${lw + w + 6}" y="${y + 14}" font-size="10.5" font-weight="700" fill="#0f172a">${esc(r.label || num(r.v))}</text>`; }).join("");
    return svgWrap(W, rows.length * (bh + gap), g);
  }
  // ---- the reward function, in detail, with the design's own numbers and real tries from a run
  const num = (v) => { const r = Math.round(v * 1000) / 1000; return (r < 0 ? "−" : "") + Math.abs(r); };
  const signed = (v) => (v < 0 ? "− " : "+ ") + Math.abs(Math.round(v * 1000) / 1000);
  // The same arithmetic as the trainer (kit/agentic/trainer/trainer.py, per_turn_rows and run_score),
  // starting from the grader's per-turn record: step points, calls, failed calls, progress phi.
  function rowsFromTurnScores(ts, c) {
    const sh = c.shaping; let phi = 0;
    return ts.map(t => { const shaping = sh.per_call * t.calls + sh.invalid_call * t.invalid + (sh.potential_based ? sh.gamma * t.phi - phi : 0);
      const r = { step: t.step, shaping, calls: t.calls, invalid: t.invalid, phiFrom: phi, phiTo: t.phi }; phi = t.phi; return r; });
  }
  const aggregate = (vals, how, g) => how === "outcome only" ? 0 : how === "sum" ? vals.reduce((a, b) => a + b, 0) : how === "discounted sum" ? vals.reduce((a, v, i) => a + v * Math.pow(g, i), 0)
    : how === "mean" ? vals.reduce((a, b) => a + b, 0) / vals.length : how === "worst step" ? Math.min(...vals) : vals[vals.length - 1];
  const callText = (c) => `${c.name}(${Object.values(c.args || {}).join(", ")})`;
  function rewardHtml(o) {
    const cfg = o.agenticCfg, c = cfg && cfg.reward; if (!c) return "";
    const w = c.weights, sh = c.shaping, g = c.gamma, R = c.rules, x = o.examples || {};
    const pen = R.enabled ? w.rules * R.penalty : 0;
    const graderPic = flowRowsSvg([
      [{ t: "The diagnosis the agent submitted", bold: true }, { t: "The right service and the right cause" }, { t: "Score 1", bold: true, fill: "#dcfce7", stroke: "#16a34a" }],
      [{ t: "The diagnosis the agent submitted", bold: true }, { t: "The right service, but the wrong cause" }, { t: "Score 0.4", bold: true, fill: "#fef9c3", stroke: "#ca8a04" }],
      [{ t: "The diagnosis the agent submitted", bold: true }, { t: "A service that only suffered from the fault, or any other wrong service" }, { t: "Score 0", bold: true, fill: "#fee2e2", stroke: "#dc2626" }],
      [{ t: "No diagnosis", bold: true }, { t: "The agent stopped, ran out of turns or of its 14-call budget without submitting" }, { t: "Score 0", bold: true, fill: "#fee2e2", stroke: "#dc2626" }]],
      ["", "What the grader finds", "The grader's score"]);
    const calcBlock = (s) => {
      const rows = rowsFromTurnScores(s.turn_scores, c), Gs = aggregate(rows.map(r => r.step), c.aggregate, g), Gh = aggregate(rows.map(r => r.shaping), c.aggregate, g);
      const k = (s.trainer && s.trainer.broken_rules) || 0, Rv = w.success * s.reward + w.steps * Gs + w.shaping * Gh - pen * k;
      const turnLines = rows.map((t, i) => { const calls = (s.turns[i] || []).map(callText);
        const parts = [`${t.calls} ${t.calls === 1 ? "call" : "calls"} × ${num(sh.per_call)}`, ...(t.invalid ? [`${t.invalid} failed × ${num(sh.invalid_call)}`] : []), ...(t.phiTo !== t.phiFrom ? [`progress ${t.phiFrom} → ${t.phiTo}: ${signed(sh.gamma * t.phiTo - t.phiFrom)}`] : [])];
        return `<li>Turn ${i + 1}: ${calls.length ? calls.map(q => `<code>${esc(q)}</code>`).join(", ") : "a text reply"}. Step points ${num(t.step)}; shaping ${parts.join(", ")} = ${num(t.shaping)}.</li>`; }).join("");
      const gs = rows.map((t, i) => i ? `${num(t.step)}·${g}${i > 1 ? `<sup>${i}</sup>` : ""}` : num(t.step)).join(" + "), gh = rows.map((t, i) => i ? `${num(t.shaping)}·${g}${i > 1 ? `<sup>${i}</sup>` : ""}` : num(t.shaping)).join(" + ");
      return `<h4>${esc(s.task_id)}: ${esc(s.label)}</h4><ul><li>The alert: ${esc(s.alert)}. The fault, hidden from the agent: ${esc(s.truth)}.</li>${turnLines}
<li>Outcome from the grader: <b>${s.reward}</b> (${esc(s.reason)}).</li>
<li>G<sub>steps</sub> = ${gs} = <b>${num(Gs)}</b>. G<sub>shaping</sub> = ${gh} = <b>${num(Gh)}</b>.</li>
<li>R = ${w.success} × ${s.reward} + ${w.steps} × ${num(Gs)} + ${w.shaping} × ${num(Gh)}${R.enabled ? ` − ${pen} × ${k}` : ""} = <b>${num(Rv)}</b>${s.trainer ? `. The trainer logged <b>${s.trainer.score}</b> for this try${Math.abs(s.trainer.score - Rv) < 0.005 ? ", the same number" : ", which differs: check the kit"}` : ""}.</li></ul>`; };
    const gr = x.group; let groupHtml = "";
    if (gr) { const sc = gr.scores.map(t => t.score), mean = sc.reduce((a, b) => a + b, 0) / sc.length, sd = Math.sqrt(sc.reduce((a, b) => a + (b - mean) ** 2, 0) / sc.length) || 1;
      groupHtml = `<h3>From scores to learning: the GRPO advantage</h3>${intro(`GRPO does not use R directly. It compares each try with the other ${sc.length - 1} tries of the same incident: advantage = (R − the group's mean R) ÷ the group's standard deviation. A try with a positive advantage is made more likely, and one with a negative advantage less likely. These are the real ${sc.length} tries of incident ${esc(gr.task)} (${esc(gr.truth)}) from training step ${gr.step}.`)}`
        + figure(barsSvg(gr.scores.map(t => ({ t: `try ${t.trial}: outcome ${t.outcome}`, v: Math.max(0, (t.score - mean) / sd + 2), label: `R ${num(t.score)}, advantage ${num((t.score - mean) / sd)}`, color: t.score >= mean ? "#16a34a" : "#dc2626" })), { max: 4.5, labelW: 170 }),
          "Each try's R and its advantage; green tries are made more likely, red ones less likely.")
        + table(["Try", "Diagnosis", "Grader's outcome", "R", "Advantage"], gr.scores.map(t => [String(t.trial), esc(t.diagnosis || "none"), String(t.outcome), String(t.score), num((t.score - mean) / sd)]))
        + `<ul><li>Mean R = ${num(mean)} and standard deviation = ${num(sd)}.</li>${(gr.notes || []).map(t => `<li>${esc(t)}</li>`).join("")}</ul>`; }
    return `<p class="intro">The reward function decides what the agent learns, so this section explains it term by term with the numbers this design uses. Every number below comes from the trainer's settings file (agentic.json) or from real tries in the run.</p>
<ul><li>A <b>try</b> is one agent working on one incident, from the alert to its diagnosis.</li><li>A <b>turn</b> is one reply of the model inside the agent; a reply can contain several tool calls.</li><li>The <b>grader</b> knows the planted fault. It scores the diagnosis, and it also writes the step points and the progress for every turn, because only it knows which service is at fault.</li></ul>
<h3>Term 1: the grader's outcome</h3>${intro("After the try ends, the grader compares the submitted diagnosis with the answer key. It gives one of three scores:")}
<ul><li><b>1</b> for the right service and the right cause, for example orders-db with disk_full.</li><li><b>0.4</b> for the right service with the wrong cause, for example orders-db with slow_query. The agent found where to look but misread the evidence.</li><li><b>0</b> for any other service. Most wrong answers name a <i>victim</i>: a service that only suffers because it calls the faulty one, such as api-gateway returning 503s when orders-db is full. A try that never submits also scores 0.</li></ul>
${figure(graderPic, "How the grader turns the finished investigation into an outcome score.")}
<h3>Term 2: step points (Step Scorer)</h3><ul><li><b>+1</b> the first time the agent looks at the faulty service's own metrics, logs or config.</li><li><b>−1</b> for submitting a diagnosis that names a service the agent never looked at: a guess.</li><li><b>−0.5</b> for repeating exactly the same call.</li><li>The points of each turn are added up to one number per turn.</li></ul>
<h3>Term 3: shaping (Reward Shaping for Agents)</h3><ul><li><b>${num(sh.per_call)}</b> for every tool call, so a shorter investigation scores a little higher.</li><li><b>${num(sh.invalid_call)}</b> more for a call that fails, such as a service name that does not exist.</li>${sh.potential_based ? `<li>A progress bonus. Progress Φ is 0 at the start, 0.5 once the faulty service has been looked at, and 1 once it is named in the diagnosis. Each turn adds ${sh.gamma === 1 ? "" : sh.gamma + " × "}Φ(after) − Φ(before), so over a try the bonuses add up to the progress made.</li>` : ""}</ul>
<h3>Term 4: rules (Constitution for Agents)</h3><ul>${R.enabled ? `<li>A judge model (${esc(R.judge)}) reads the agent's actions against these rules: ${esc(R.text)}</li><li>Each broken rule subtracts w<sub>rules</sub> × penalty = ${w.rules} × ${R.penalty} = <b>${pen}</b>.</li>${(x.tries || []).some(s => s.trainer && /failed/.test(s.trainer.judge || "")) ? `<li>In the run shown here the judge call failed, so no rule penalty was applied.</li>` : ""}` : "<li>Rules are off in this design.</li>"}</ul>
<h3>Adding the turns up and combining the terms</h3><ul><li>The step points and the shaping each become one number per try, G, by a ${esc(c.aggregate)} over the turns${c.aggregate === "discounted sum" ? ` with γ = ${g}: G = x<sub>1</sub> + ${g}·x<sub>2</sub> + ${g}<sup>2</sup>·x<sub>3</sub> + …, so later turns count a little less` : ""}.</li>
<li>The try's score is <b>R = ${w.success} × outcome + ${w.steps} × G<sub>steps</sub> + ${w.shaping} × G<sub>shaping</sub>${R.enabled ? ` − ${pen} × (rules broken)` : ""}</b>.</li></ul>
${figure(columnsSvg([
      { title: "Each turn", items: [{ t: "Step points", sub: "+1 first look at the faulty service, −1 naming a service never looked at, −0.5 repeat" }, { t: "Shaping", sub: `${num(sh.per_call)} per call, ${num(sh.invalid_call)} if it fails, plus progress` }] },
      { title: "Each try", items: [{ t: "G steps", sub: `${c.aggregate} of the step points` }, { t: "G shaping", sub: `${c.aggregate} of the shaping` }, { t: "Outcome", sub: "the grader: 1, 0.4 or 0" }, { t: "Rules broken", sub: "counted by the judge" }] },
      { title: "One score", items: [{ t: "R", sub: `${w.success}·outcome + ${w.steps}·G steps + ${w.shaping}·G shaping − ${pen}·rules` }] },
      { title: "GRPO", items: [{ t: "Advantage", sub: "R compared with the other tries of the same incident" }] }], { arrows: true, colW: 175 }), "How the turns of one try become one score R, and how GRPO uses R.")}
${(x.tries || []).length ? `<h3>Worked examples: real tries, scored by hand</h3>${intro(`These tries are real, from the run. Each example works the formula out turn by turn from the grader's record and compares the result with the score the trainer logged.`)}${x.tries.map(calcBlock).join("")}` : ""}${groupHtml}`;
  }
  // Stages as columns, left to right, with their components as boxes.
  function stagesSvg(cols) { return columnsSvg(cols.map((c, i) => ({ title: c.s.label, items: c.list.map(t => ({ t })) })), { arrows: true, colW: 150 }); }
  // Real data: tasks from the task set, real tries from a run, and example rows for data components.
  function examplesHtml(o, nodes, label, comp) {
    let h = "";
    const K = (o.cat.agentKit || {}), J = (f) => { try { return JSON.parse(K[f]); } catch (e) { return null; } };
    const instr = J("agentic/tasks/instructions.json"), truth = J("agentic/tasks/ground_truth.json");
    if (nodes.some(n => n.type_id === "task_set") && instr && truth) {
      const ids = Object.keys(instr), split = (s) => ids.filter(i => instr[i].split === s).length;
      const ts = nodes.find(n => n.type_id === "task_set"), tp = (comp(ts).params || []);
      const useN = (k) => { const p = tp.find(q => q.key === k); return p ? ((ts.params || {})[k] ?? p.default) : "?"; };
      const causes = {}; ids.forEach(i => { causes[truth[i].cause] = (causes[truth[i].cause] || 0) + 1; });
      const pick = [...new Set(ids.map(i => truth[i].cause))].slice(0, 4).map(cs => ids.find(i => truth[i].cause === cs && instr[i].split === "eval") || ids.find(i => truth[i].cause === cs));
      const alertOf = (i) => (instr[i].instruction.match(/alert fired: "([^"]+)"/) || [])[1] || "";
      h += `<h3>The incident set</h3><p class="intro">The incidents are generated data, built to look like a real on-call shift. Every incident is one planted fault in a 13-service online shop, with what that fault would really leave behind:</p>
<ul><li><b>${ids.length} incidents</b>: ${split("train")} for training and ${split("eval")} held out. This design trains on ${useN("train")} of the training incidents and measures on ${useN("held_out")} of the held-out ones.</li>
<li><b>Nine kinds of fault</b>, from a bad config deploy to a full disk. Each leaves its own evidence: an x509 error for an expired certificate, a saw-tooth memory graph with OOMKilled restarts for a memory leak, a full connection pool for pool exhaustion.</li>
<li><b>Faults cascade.</b> The services that call the faulty one time out and log more errors than it does, and the alert usually fires on one of them, not on the culprit.</li>
<li><b>Every incident has decoys</b>: a harmless deploy near the start of the incident, a short blip in a healthy database or cache, and the everyday warnings every service writes.</li>
<li><b>Held-out incidents include six (fault, service) pairs that training never shows</b>, such as a memory leak in checkout, so the test measures whether the agent learned to investigate, not to remember.</li></ul>`
        + figure(barsSvg(Object.entries(causes).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ t: k.replace(/_/g, " "), v, label: String(v) })), { max: Math.max(...Object.values(causes)) }), "How many incidents of each kind of fault the set holds.")
        + intro("The rows below are real incidents from the set, one for each of four kinds of fault. The agent sees only the alert; the last two columns are the answer key, which only the grader has.")
        + table(["Incident", "The alert the agent gets", "Services that only suffer", "Faulty service (hidden)", "Cause (hidden)"], pick.map(i => [esc(i), esc(alertOf(i)), esc((truth[i].victims || []).join(", ")), esc(truth[i].service), esc(truth[i].cause)]));
    }
    const x = o.examples;
    if (x && x.baselines && x.baselines.length) {
      h += `<h3>Why this needs training: what other approaches score</h3><p class="intro">We ran the same ${x.baselines[0].n} held-out incidents through simple programs and through models without any training. The outcome is the grader's score averaged over the tries (1 is perfect).</p><ul>${x.baselines.map(b => `<li><b>${esc(b.name)}</b> (${esc(b.kind)}): mean outcome ${num(b.mean_outcome)}${b.note ? `. ${esc(b.note)}` : ""}</li>`).join("")}</ul>`
        + figure(barsSvg(x.baselines.map(b => ({ t: b.name, v: b.mean_outcome, label: num(b.mean_outcome), color: b.kind === "program" ? "#64748b" : b.kind === "trained" ? "#16a34a" : "#0ea5e9" })), { labelW: 360 }), "Mean outcome on the same held-out incidents. Grey: programs, blue: models without training, green: after training.");
    }
    if (x && x.steps && x.steps.length) {
      h += `<h3>The training run, step by step</h3><p class="intro">Each training step ran 4 incidents × 8 tries = 32 tries with the current weights, then took one GRPO update. The bars show each step's mean grader outcome on its own 4 incidents.</p><ul><li>The steps draw different incidents, some much harder than others, so the bars jump around; the held-out test before and after training is the fair comparison.</li><li>No step had all 8 tries of an incident score the same, so every group gave GRPO something to learn from.</li></ul>`
        + figure(barsSvg(x.steps.map(m => ({ t: `step ${m.step}`, v: m.mean_outcome, label: `${num(m.mean_outcome)} (looked at the faulty service first in ${Math.round(100 * m.evidence_first)}%)`, color: "#8b5cf6" })), { labelW: 80, max: 0.6 }), "Mean grader outcome of the 32 training tries in each step.");
    }
    if (x && x.tries && x.tries.length && nodes.some(n => n.type_id === "harbor_runner")) {
      h += `<h3>Real tries from a run</h3><p class="intro">These tries come from a real run on ${esc(x.where)}, on ${esc(x.when)}. Each row shows what the agent looked at, what it concluded and the score the grader gave. The scores are explained in the reward function section.</p>`
        + figure(flowRowsSvg(x.tries.map(t => [{ t: `${t.task_id}: ${t.alert}`, bold: true }, { t: "Looked at: " + t.looked.join(", ") }, { t: "Diagnosis: " + (t.diagnosis ? `${t.diagnosis.service}, ${t.diagnosis.cause}` : "none") },
            { t: `Score ${t.reward}: ${t.reason}`, bold: true, fill: t.reward >= 1 ? "#dcfce7" : t.reward > 0 ? "#fef9c3" : "#fee2e2", stroke: t.reward >= 1 ? "#16a34a" : t.reward > 0 ? "#ca8a04" : "#dc2626" }]),
            ["The alert", "What the agent looked at", "What it concluded", "What the grader gave"]),
          "Real tries, read left to right. Green is right, yellow is the right service with the wrong cause, red is a wrong service.")
        + table(["Incident", "Tool calls, in order", "Diagnosis", "Grader's score and reason"], x.tries.map(t => [esc(t.task_id), t.turns.flat().map(c => `<code>${esc(callText(c))}</code>`).join("<br>"), t.diagnosis ? esc(`${t.diagnosis.service}: ${t.diagnosis.cause}`) : "none", `<b>${t.reward}</b>: ${esc(t.reason)}`]));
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
    const work = (m.nodes || []).filter(x => ["job", "indexedjob", "rayjob", "deployment"].includes(x.kind));
    const env = (k) => { const r = new RegExp("^" + k + "=(.*)$", "m").exec(F["deploy/config.env"] || ""); return r ? r[1].trim() : ""; };
    const pools = m.pools || [], gpus = pools.reduce((a, p) => a + p.gpus * p.nodes, 0);
    const has = (id) => (m.aws || []).concat(m.addons || [], m.external || []).some(x => x.id === id);
    const hours = env("MAX_HOURS"), auto = env("AUTO_TEARDOWN");
    const sc = o.scenario, business = sc && sc.business ? `<h3>Why this exists: the business problem</h3><p>${esc(sc.business)}</p>${(sc.good || []).length ? `<h3>What good means here</h3><ul>${sc.good.map(g => `<li>${esc(g)}</li>`).join("")}</ul>` : ""}` : "";
    const summary = `<div class="summary">${business}${o.achieves || o.scenario ? `<h3>What this architecture achieves</h3><p>${esc(o.achieves || o.scenario.when)}</p>` : ""}<h3>What runs where</h3><p>Everything runs on one Amazon EKS cluster in Auto Mode, in the Region ${esc(m.region || env("AWS_REGION"))}. EKS is the AWS service that runs Kubernetes. In Auto Mode, AWS manages the machines: it starts a machine when a pod is waiting for one and removes the machine when it is empty, so you pay only while work runs.</p>
<p>A pod is one running copy of a program, and it can hold several containers that work together. This design runs these pods:</p><ul>${work.map(x => `<li><b>${esc(x.label)}.</b> ${esc(x.say || x.sub || "")}</li>`).join("")}</ul>
<h3>Machines</h3><p>${pools.length ? pools.map(p => `${p.nodes} ${p.nodes === 1 ? "machine" : "machines"} of the ${esc(p.family)} family (${esc(p.type)}), ${p.nodes === 1 ? "with" : "each with"} ${p.gpus} GPU${p.gpus > 1 ? "s" : ""}`).join("; ") + `: ${gpus} GPU${gpus > 1 ? "s" : ""} in all. GPU machines are the main cost.` : "No GPU machines."} Small pods share ordinary CPU machines that Auto Mode adds as needed.</p>
<h3>Data and permissions</h3><p>Everything that must outlive a pod is kept in one S3 bucket: the code, the data, the trained weights, the logs and the results. Pods get AWS permissions through EKS Pod Identity: the design's own pods run under the service account rl-trainer, which is linked to one IAM role, and the Pod Identity agent hands the pod temporary credentials for that role. No access key is stored anywhere.${has("hub") ? " A Hugging Face token, when one is needed, is kept in a Kubernetes Secret." : ""} Network rules let only pods of this namespace reach each other, and a quota caps how many GPUs the namespace may ask for.</p>
${has("sqs") ? `<h3>How it scales</h3><p>Each agent try is one message on an Amazon SQS queue. KEDA, a cluster add-on, watches the queue and starts one sandbox pod per waiting message, so many tries run side by side and none run when the queue is empty.</p>` : ""}
<h3>Start, run and stop</h3><p>The deployment kit has three scripts. setup.sh creates the cluster, the bucket, the role and the images. run.sh runs a short trial first, then the full run, and copies the results to your computer. teardown.sh deletes everything except the bucket.${auto === "1" ? " AUTO_TEARDOWN is on, so run.sh calls teardown.sh as soon as the full run ends." : ""}${hours && hours !== "0" ? ` A safety timer in your AWS account runs teardown.sh ${esc(hours)} hours after setup, even when your computer is off.` : ""}</p>
${dataHtml(o)}${(m.warnings || []).length ? `<h3>Read before deploying</h3><ul>${m.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}</div>`;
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
<h2>2. Connections</h2><p class="intro">Each numbered line in the diagram is real traffic. Lines of kind <i>data</i> move files or requests, <i>security</i> lines grant permission, <i>control</i> lines show one component starting or steering another, and <i>config</i> lines carry settings. Of the ${doc.legend.length} lines, ${esc(andList(lkinds.map(k => `${doc.legend.filter(x => (x.kind || "data") === k).length} are ${k}`)))}.</p>${figure(linePic, "The numbered lines grouped by kind, with what moves along each one.")}${table(["#", "From", "To", "What moves", "Kind"], lines)}${(doc.hidden || []).length ? `<h3>Connections the diagram leaves out on purpose</h3><p class="intro">Some connections reach every pod or every machine. Drawn as lines, they would put a fan of arrows into each pod and hide the lines above. The diagram leaves them out, and this table lists them: what each one does, which pods use it and why the design needs it. Each is still a numbered line: on the canvas it is in the list of connections marked "not drawn", and opening it lights it up.</p>${table(["From", "To", "What it does", "Why the design needs it", "Lines"], doc.hidden.map(h => [esc(h.from), esc(h.to), esc(h.what), esc(h.why), esc(h.lines.join(", "))]))}` : ""}
<h2>3. AWS and outside services</h2><p class="intro">The cluster runs the programs, but it keeps nothing for long and it holds no permissions of its own. Those jobs belong to services outside the cluster.</p><ul>${svc.map(x => `<li>${say(x)}</li>`).join("")}</ul>${figure(svcPic, "The services the design uses, in your AWS account and outside it, with what each one holds.")}${table(["Service", "Used for", "What it does for the pods"], aws)}
<h2>4. Cluster add-ons</h2><p class="intro">An add-on is a program that runs inside the cluster to help the pods, not to do the training itself.</p><ul>${(m.addons || []).map(x => `<li>${say(x)}</li>`).join("")}</ul>${figure(addonPic, "The cluster add-ons and what each one does.")}${table(["Add-on", "What it does"], addons)}
<h2>5. Node pools and machines</h2><p class="intro">A node is one machine, and a node pool is a rule that says which machine types the cluster may start for a kind of pod. A GPU node pool carries a mark called a taint, so only pods that ask for a GPU are placed on its machines and nothing else wastes them.</p><ul>${(m.poolList || []).map(pl => `<li><b>${esc(pl.label)}</b>: ${esc(pl.sub)}, ${esc(pl.taint)}.</li>`).join("")}</ul><p class="intro">This design uses ${machineGroups.length} ${machineGroups.length === 1 ? "machine" : "machines"}: ${esc(andList(machineGroups.map(g => `${g.label} for ${podsOn(g).map(podName).join(" and ")}`)))}.</p>${figure(machPic, "Each node pool with its machines and the pods placed on them.")}${table(["Node pool", "Machine", "Pods on it", "Notes"], machines)}
<h2>6. Pods and containers</h2><p class="intro">A pod is one running copy of a program, and it can hold several containers that work together and share the same network and disk. An <i>init</i> container runs first and must finish before the others start. A <i>sidecar</i> runs next to the main program to help it.</p><ul>${podGroups.map(pg => `<li><b>${esc(podName(pg))}</b> has ${pg.node_ids.length} ${pg.node_ids.length === 1 ? "container" : "containers"}: ${esc(andList(pg.node_ids.map(id => (nodeById[id] || {}).label).filter(Boolean)))}.</li>`).join("")}</ul>${figure(podPic, "Each pod with its containers, in the order they start.")}${table(["Pod", "Containers", "Pod spec"], pods)}
<h2>7. Namespace rl-canvas: identity, settings and limits</h2><p class="intro">A namespace is a named group inside the cluster that keeps this design apart from anything else running there. It holds no programs of its own. It holds objects the pods use: the identity they run as, the settings and secrets given to them, and the limits and network rules that keep them in check.</p><ul>${(m.config || []).map(x => `<li>${say(x)}</li>`).join("")}</ul>${figure(cfgPic, "The objects in the namespace, sorted into identity, settings and secrets, and limits and rules.")}${table(["Object", "Kind", "What it does"], cfg)}
<h2>8. Configuration</h2><p class="intro">These are the files that set the deployment up. config.env holds the settings the three scripts read, such as the Region and the safety timer. The YAML files are Kubernetes manifests: each describes objects the cluster should create, such as a node pool or a pod, and the cluster makes it so. The kit has ${Object.keys(F).length} files in all; the ones below decide where things run and how they scale.</p>${cfgFiles}`;
    return page(`Physical design: ${name}`, `Where every component runs on Amazon EKS and how the components reach each other. Generated on ${esc(stamp())}.`, body);
  }
  return { logical, physical, snapshot: snapshotImage };
});
