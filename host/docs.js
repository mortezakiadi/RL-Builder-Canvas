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
h3{font-size:11.5pt;margin:14px 0 6px} .sub{color:#475569;margin-bottom:12px} .fig{border:1px solid #cbd5e1;border-radius:8px;padding:6px;margin:8px 0;page-break-inside:avoid}
.fig svg{width:100%;height:auto;display:block} .cap{font-size:9.5pt;color:#475569;margin-top:4px}
table{border-collapse:collapse;width:100%;margin:6px 0 12px;font-size:9.5pt;page-break-inside:auto} tr{page-break-inside:avoid}
th{background:#f1f5f9;text-align:left;border:1px solid #cbd5e1;padding:4px 6px} td{border:1px solid #e2e8f0;padding:4px 6px;vertical-align:top}
code,pre{font:8.5pt/1.35 Menlo,monospace} pre{background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:8px;white-space:pre-wrap;page-break-inside:auto}
.pill{display:inline-block;border-radius:9px;padding:0 6px;font-size:8.5pt;background:#e2e8f0} .formula{background:#fff7ed;border:1px solid #fdba74;border-radius:6px;padding:8px 10px;margin:8px 0}
@media print{body{padding:0} @page{size:A4;margin:14mm}}`;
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
      const st = d.createElementNS("http://www.w3.org/2000/svg", "style"); st.textContent = css; clone.insertBefore(st, clone.firstChild);
      return new XMLSerializer().serializeToString(clone);
    } catch (e) { return `<p>(the diagram could not be copied: ${esc(e.message)})</p>`; }
  }
  const stamp = () => new Date().toLocaleString();
  function page(title, sub, body) {
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<h1>${esc(title)}</h1><div class="sub">${sub}</div>${body}</body></html>`;
  }
  // ------------------------------------------------------------------ logical design
  function logical(o) {
    const { graph, cat, A, name, snap } = o;
    const comp = (n) => cat.components[n.type_id] || {};
    const val = (n, p) => { const v = (n.params || {})[p.key]; return v === undefined ? p.default : v; };
    const byId = Object.fromEntries((graph.nodes || []).map(n => [n.id, n]));
    const label = (n) => n ? (n.label || comp(n).display_name || n.type_id) : "?";
    const parts = (graph.nodes || []).map(n => [esc(label(n)), esc(comp(n).category || ""), esc(comp(n).stage || ""),
      (comp(n).params || []).map(p => `${esc(p.label || p.key)}: <code>${esc(JSON.stringify(val(n, p)))}</code>`).join("<br>") || "<span class=pill>no settings</span>",
      esc(comp(n).description || "")]);
    const portType = (n, port) => ((comp(n).ports || []).find(p => p.name === port) || {}).port_type || "";
    const conns = (graph.edges || []).map((e, i) => { const s = byId[e.source.node], t = byId[e.target.node];
      return [String(i + 1), esc(label(s)), esc(e.source.port.replace(/^out_/, "")), esc(label(t)), esc(e.target.port.replace(/^in_/, "")), esc(portType(s, e.source.port))]; });
    const cov = A.coverage(graph, cat), v = A.validate(graph, cat);
    const boxes = (graph.nodes || []).filter(n => (cat.containers || {})[n.type_id] && (cat.containers[n.type_id].children || []).length).map(n => {
      const spec = cat.containers[n.type_id];
      return `<h3>${esc(label(n))}: ${esc(spec.title || "inside")}</h3>` + table(["Piece", "Role", "What it does"],
        spec.children.map(ch => [esc((cat.components[ch.type_id] || {}).display_name || ch.ref), esc(ch.role || ""), esc(ch.why || "")]));
    }).join("");
    const has = (t) => (graph.nodes || []).some(n => n.type_id === t);
    const agentic = has("harbor_runner") || has("trajectory_reward");
    const formula = agentic ? `<h2>4. The reward for one agent run</h2>
<div class="formula"><b>Per turn t:</b> step points s<sub>t</sub> (Step Scorer) and shaping f<sub>t</sub> = per-call cost + invalid-call penalty + γ·Φ(after) − Φ(before) (Reward Shaping).<br>
<b>Per objective:</b> G = x<sub>1</sub> + γ·x<sub>2</sub> + γ²·x<sub>3</sub> + … (Trajectory Reward, “discounted sum”).<br>
<b>One score per run:</b> R = w<sub>success</sub>·outcome + w<sub>steps</sub>·G<sub>steps</sub> + w<sub>shaping</sub>·G<sub>shaping</sub> − w<sub>rules</sub>·penalty·(rules broken, from the judge).<br>
<b>GRPO:</b> advantage = (R − mean R of the tries of the same task) ÷ their standard deviation; only the tokens the model wrote are trained.</div>
<p>Example from the canvas defaults (order of 8 kg, ups is right): look up then ship with ups gives R = 1 + 0.3·1 + 0.936 = 2.24; ship blind with fedex gives R = 0.4 − 0.3 + 0.98 = 1.08, or 0.58 when the judge flags the broken rule.</p>` : "";
    const n = (graph.nodes || []).length;
    const body = `<h2>1. The pipeline</h2><div class="fig">${snap || ""}<div class="cap">Figure 1. The pipeline as drawn on the canvas: ${n} parts, ${(graph.edges || []).length} connections.</div></div>
<h2>2. Parts and their settings</h2>${table(["Part", "Palette group", "Stage", "Settings", "What it is"], parts)}
${boxes ? `<h3>What is inside the boxes</h3>${boxes}` : ""}
<h2>3. Connections</h2>${table(["#", "From", "Output", "To", "Input", "Carries"], conns)}
${formula}
<h2>${agentic ? 5 : 4}. Coverage and checks</h2>
${table(["Stage", "Status", "What it means"], cov.stages.map(s => [esc(s.label), esc(s.status), esc(s.hint)]))}
<p>Coverage score: <b>${cov.score}%</b>.</p>
${v.issues.length ? table(["Severity", "Check", "Message"], v.issues.map(i => [esc(i.severity), esc(i.rule_id.replace(/_/g, " ")), esc(i.message)])) : "<p>Validate finds no errors or warnings.</p>"}`;
    return page(`Logical design: ${name}`, `What the pipeline does, part by part. Written by ${esc(o.app || "the canvas")} on ${esc(stamp())}.`, body);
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
    const body = `<h2>1. How it runs on AWS</h2><div class="fig">${snap || ""}<div class="cap">Figure 1. The Infrastructure view: AWS Cloud, then the EKS cluster, then node pools, machines, pods and containers. Lines are real traffic; each is numbered in section 7.</div></div>
<h2>2. AWS and outside services</h2>${table(["Service", "Used for", "What it does for the pods"], aws)}
<h2>3. Cluster add-ons</h2>${table(["Add-on", "What it does"], addons)}
<h2>4. Node pools and machines</h2>${table(["Node pool", "Machine", "Pods on it", "Notes"], machines)}
<h2>5. Pods and containers</h2>${table(["Pod", "Containers", "Pod spec"], pods)}
<h2>6. Namespace rl-canvas: identity, settings and limits</h2>${table(["Object", "Kind", "What it does"], cfg)}
<h2>7. Connections</h2>${table(["#", "From", "To", "What moves", "Kind"], lines)}
${(m.warnings || []).length ? `<h2>8. Notes from the canvas</h2><ul>${m.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
<h2>${(m.warnings || []).length ? 9 : 8}. Configuration</h2><p>The deployment kit's settings and the manifests that decide placement and scale. Every file of the kit (${Object.keys(F).length} files) is in Deploy → Files.</p>${cfgFiles}`;
    return page(`Physical design: ${name}`, `Where every part runs on Amazon EKS and how the parts reach each other. Written by ${esc(o.app || "the canvas")} on ${esc(stamp())}.`, body);
  }
  return { logical, physical, snapshot };
});
