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
  const first = (t) => String(t || "").split(/(?<=\.)\s/)[0];
  const andList = (xs) => xs.length > 1 ? xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1] : (xs[0] || "");
  function page(title, sub, body) {
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<table class="pagewrap"><thead><tr><td><div class="pad"></div></td></tr></thead><tfoot><tr><td><div class="pad"></div></td></tr></tfoot><tbody><tr><td>
<h1>${esc(title)}</h1><div class="sub">${sub}</div>${body}</td></tr></tbody></table></body></html>`;
  }
  // ------------------------------------------------------------------ logical design
  function logical(o) {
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
      return `<h3>${esc(label(n))}</h3>${intro(`${esc(label(n))} is made of the modules below. ${esc(spec.title ? spec.title.replace(/:$/, "") + "." : "")}`)}` + table(["Module", "Kind", "What it does"],
        spec.children.map(ch => [esc((cat.components[ch.type_id] || {}).display_name || ch.ref), esc(roleWord[ch.role] || ch.role || ""), esc(ch.why || "")]));
    }).join("");

    // ---- connections
    const portType = (n, port) => ((comp(n).ports || []).find(p => p.name === port) || {}).port_type || "";
    const conns = edges.map((e, i) => { const s = byId[e.source.node], t = byId[e.target.node];
      return [String(i + 1), esc(label(s)), esc(label(t)), esc(portType(s, e.source.port).replace(/_/g, " "))]; });

    // ---- worked examples with real data
    const examples = examplesHtml(o, nodes, label, comp);

    const formula = agentic ? `${H("How one agent run is scored")}${intro("An agent run has many turns. In each turn the model inside the agent calls a tool, reads the answer and decides again. Training needs one number per run, so the reward components below turn all the turns of one run into a single score. GRPO then compares the scores of the runs of the same task.")}
<div class="formula"><b>Per turn t:</b> step points s<sub>t</sub> from the Step Scorer, and shaping f<sub>t</sub> = per-call cost + invalid-call penalty + γ·Φ(after) − Φ(before) from Reward Shaping.<br>
<b>Per objective:</b> G = x<sub>1</sub> + γ·x<sub>2</sub> + γ²·x<sub>3</sub> + …, the discounted sum the Trajectory Reward uses.<br>
<b>One score per run:</b> R = w<sub>success</sub>·outcome + w<sub>steps</sub>·G<sub>steps</sub> + w<sub>shaping</sub>·G<sub>shaping</sub> − w<sub>rules</sub>·penalty·(rules broken, counted by the judge model).<br>
<b>GRPO:</b> advantage = (R − mean R of the runs of the same task) ÷ their standard deviation. Only the tokens the model wrote are trained.</div>` : "";

    const issues = v.issues.filter(i => i.severity !== "info");
    const body = `<h2>Summary for the architect</h2>${summary}
${H("Architecture diagram")}${intro("Each box is one component and each arrow is one connection. An arrow points the way data moves, for example from the task set into the trainer.")}<div class="fig">${snap || ""}<div class="cap">Figure ${sec}. ${nodes.length} components and ${edges.length} connections.</div></div>
${H("Stages")}${intro("The work happens in stages, and every component belongs to one of them. The picture shows the stages in the order the work flows, with the components of each stage under it. The table says what each stage is for.")}<div class="fig">${stagePic}<div class="cap">Figure ${sec}. The stages of this architecture and their components.</div></div>${table(["Stage", "What happens in it", "Components"], stageRows)}
${H("Components and their settings")}${intro("Each row is one component. <b>Stage</b> is the stage it belongs to. <b>Settings</b> are its configured values; a value nobody changed shows its default. <b>What it does</b> describes the component.")}${table(["Component", "Stage", "Settings", "What it does"], compRows)}
${subs ? `<h3>Components made of modules</h3>${intro("Some components are made of smaller modules. <b>Kind</b> says what each module is: <i>trained</i> has weights that training changes, <i>frozen</i> has weights that never change, <i>receives new weights</i> is a copy updated after each training step, and <i>code or data</i> has no model weights.")}${subs}` : ""}
${H("Connections")}${intro("Each row is one arrow in the diagram: the component that sends, the component that receives, and the kind of data that moves between them, such as a dataset, a model or a reward.")}${table(["#", "From", "To", "Carries"], conns)}
${formula}
${examples ? H("Worked examples with real data") + examples : ""}
${issues.length ? H("Open points before building") + intro("These points come from checking the design against known rules. An <b>error</b> means it would not work as designed. A <b>warning</b> means it works, but the point needs a decision.") + table(["Severity", "Point"], issues.map(i => [esc(i.severity), esc(i.message)])) : ""}`;
    return page(`Logical design: ${name}`, `What the architecture achieves and how its components work together. Generated on ${esc(stamp())}.`, body);
  }
  // One sentence on the real run behind the examples.
  function realLine(x) { const b = x.before; return `Before training, ${x.model} shipped ${b.correct} of ${b.tries} held-out tries correctly (${Math.round(100 * b.correct / b.tries)}%), over ${b.tasks} tasks, and looked the order up first in ${b.looked_up_first} of them. Training is running; the result after training will be added when it finishes.`; }
  // Stages as columns, left to right, with their components as boxes.
  function stagesSvg(cols) {
    if (!cols.length) return "";
    const W = 150, gap = 14, bh = 30, top = 44, colors = ["#0ea5e9", "#8b5cf6", "#f59e0b", "#ef4444", "#10b981", "#ec4899", "#64748b", "#14b8a6", "#a3a3a3"];
    const rows = Math.max(...cols.map(c => c.list.length)), H = top + rows * (bh + 8) + 16, Wt = cols.length * (W + gap) - gap;
    const fit = (t, n) => t.length > n ? t.slice(0, n - 1) + "…" : t;
    const g = cols.map((c, i) => { const x = i * (W + gap), col = colors[i % colors.length];
      return `<rect x="${x}" y="0" width="${W}" height="${H}" rx="10" fill="${col}" fill-opacity=".08" stroke="${col}"/>
<rect x="${x}" y="0" width="${W}" height="30" rx="10" fill="${col}"/><text x="${x + W / 2}" y="20" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">${esc(c.s.label)}</text>
${i < cols.length - 1 ? `<path d="M${x + W + 2} 15 l${gap - 5} 0" stroke="#334155" stroke-width="2" marker-end="url(#ah)"/>` : ""}
${c.list.map((t, k) => `<rect x="${x + 8}" y="${top + k * (bh + 8)}" width="${W - 16}" height="${bh}" rx="6" fill="#fff" stroke="#cbd5e1"/><text x="${x + W / 2}" y="${top + k * (bh + 8) + 19}" text-anchor="middle" font-size="10.5" fill="#0f172a">${esc(fit(t, 24))}</text>`).join("")}`; }).join("");
    return `<svg viewBox="-2 -2 ${Wt + 4} ${H + 4}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:-apple-system,Helvetica,Arial,sans-serif"><defs><marker id="ah" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="#334155"/></marker></defs>${g}</svg>`;
  }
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
        + table(["Task", "Instruction the agent gets", "Order weight", "Right carrier (hidden from the agent)", "Used for"], pick.map(i => [esc(i), esc(instr[i].instruction), `${truth[i].weight_kg} kg`, esc(truth[i].best_carrier), instr[i].split === "eval" ? "held-out test" : "training"]));
    }
    const x = o.examples;
    if (x && x.tries && nodes.some(n => n.type_id === "harbor_runner")) {
      h += `<h3>Real tries from a run</h3>${intro(`These tries come from a real run on ${esc(x.where)}, on ${esc(x.when)}, ${esc(x.stage)}. Each row shows what the agent did with one task, what the warehouse answered, and the score the grader gave. Before training, the agent shipped ${x.before.correct} of ${x.before.tries} held-out tries correctly. It picked a dearer carrier than needed ${x.before.cheaper_missed} times, a carrier refused the package ${x.before.refused} times, and it never looked the order up before shipping. Looking the order up first is what training should teach it.`)}`
        + table(["Task (weight)", "What the agent did", "What the warehouse answered", "Grader's score and reason"], x.tries.map(t => [`${esc(t.task_id)} (${t.order.weight_kg} kg)`,
          t.calls.map(c => `<code>${esc(c.name)}(${esc(Object.values(c.arguments).join(", "))})</code>`).join("<br>") + (t.looked_up_first ? "" : "<br>no lookup first"),
          t.calls.map(c => esc(c.result && c.result.error ? c.result.error : c.result && c.result.status ? `${c.result.status} with ${c.result.carrier}, $${c.result.cost}` : JSON.stringify(c.result))).join("<br>"),
          `<b>${t.reward}</b>: ${esc(t.reason)}`]));
    }
    const ex = o.dataExamples || {}, withEx = nodes.filter(n => ex[n.type_id] && ex[n.type_id].out);
    if (withEx.length) h += `<h3>What the data looks like</h3>${intro("Each row is one component with an example of the data it takes in and the data it gives out, so the shape of the data at each step is clear.")}`
      + table(["Component", "Takes in", "Gives out", "Note"], withEx.map(n => { const e = ex[n.type_id]; return [`<b>${esc(label(n))}</b>`, `<code>${esc(String(e.in || "").slice(0, 300))}</code>`, `<code>${esc(String(e.out).slice(0, 400))}</code>`, esc(e.note || "")]; }));
    return h;
  }
  // ------------------------------------------------------------------ physical design
  function physical(o) {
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
    const body = `<h2>Summary for the architect</h2>${summary}
<h2>1. How it runs on AWS</h2>${intro("The drawing shows the design the way it runs. The outer frame is the AWS Cloud. Inside it is the EKS cluster, then the node pools, then each machine, then the pods on that machine, then the containers in each pod. A line is real traffic between two components, such as a pod reading the bucket, and its number matches a row in section 7.")}<div class="fig">${snap || ""}<div class="cap">Figure 1. AWS Cloud, then the EKS cluster, then node pools, machines, pods and containers. Lines are real traffic; each is numbered in section 7.</div></div>
<h2>2. AWS and outside services</h2>${intro("These are the services the design uses outside the cluster, in AWS or on the internet. <b>Used for</b> is what the design keeps or does there, and the last column says what that service does for the pods.")}${table(["Service", "Used for", "What it does for the pods"], aws)}
<h2>3. Cluster add-ons</h2>${intro("An add-on is a program that runs inside the cluster to help the pods, not to do the training itself. For example, one add-on starts machines and another hands out AWS credentials. Each row names one add-on and what it does.")}${table(["Add-on", "What it does"], addons)}
<h2>4. Node pools and machines</h2>${intro("A node is one machine. A node pool is a rule that says which machine types the cluster may start for a kind of pod, for example GPU machines of one family. Each row is one machine: the pool it comes from, the pods placed on it, and notes on why they are placed there.")}${table(["Node pool", "Machine", "Pods on it", "Notes"], machines)}
<h2>5. Pods and containers</h2>${intro("Each row is one pod. <b>Containers</b> lists the programs inside it and what each does; an <i>init</i> container runs first and must finish before the others start, and a <i>sidecar</i> runs next to the main program to help it. <b>Pod spec</b> lists the settings that decide how the pod runs: which identity it uses, which settings and secrets it receives, and which image it starts from.")}${table(["Pod", "Containers", "Pod spec"], pods)}
<h2>6. Namespace rl-canvas: identity, settings and limits</h2>${intro("A namespace is a named group inside the cluster that keeps this design apart from anything else running there. It holds no programs of its own. It holds the objects below: the identity the pods run as, the settings and secrets given to them, the network rules and the GPU limit. <b>Kind</b> is the Kubernetes type of each object.")}${table(["Object", "Kind", "What it does"], cfg)}
<h2>7. Connections</h2>${intro("Each row is one numbered line in the drawing. <b>From</b> and <b>To</b> are the two ends, and <b>What moves</b> is what passes along the line. <b>Kind</b> groups the lines: <i>data</i> is files or requests, <i>security</i> is permission, <i>control</i> is one component starting or steering another, and <i>config</i> is settings.")}${table(["#", "From", "To", "What moves", "Kind"], lines)}
<h2>8. Configuration</h2><p>These are the files that set the deployment up. config.env holds the settings the three scripts read, such as the Region and the safety timer. The YAML files are Kubernetes manifests: each describes objects the cluster should create, such as a node pool or a pod, and the cluster makes it so. The kit has ${Object.keys(F).length} files in all; the ones below decide where things run and how they scale.</p>${cfgFiles}`;
    return page(`Physical design: ${name}`, `Where every component runs on Amazon EKS and how the components reach each other. Generated on ${esc(stamp())}.`, body);
  }
  return { logical, physical, snapshot: snapshotImage };
});
