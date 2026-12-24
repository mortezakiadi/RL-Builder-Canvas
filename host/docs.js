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
    const formula = agentic ? `<h2>4. The reward for one agent run</h2><p class="intro">An agent run has many turns: the model calls a tool, reads the answer, and decides again. Training needs one number per run. This section shows how the reward parts turn the turns of one run into that number, and how GRPO then compares the runs of the same task.</p>
<div class="formula"><b>Per turn t:</b> step points s<sub>t</sub> (Step Scorer) and shaping f<sub>t</sub> = per-call cost + invalid-call penalty + γ·Φ(after) − Φ(before) (Reward Shaping).<br>
<b>Per objective:</b> G = x<sub>1</sub> + γ·x<sub>2</sub> + γ²·x<sub>3</sub> + … (Trajectory Reward, “discounted sum”).<br>
<b>One score per run:</b> R = w<sub>success</sub>·outcome + w<sub>steps</sub>·G<sub>steps</sub> + w<sub>shaping</sub>·G<sub>shaping</sub> − w<sub>rules</sub>·penalty·(rules broken, from the judge).<br>
<b>GRPO:</b> advantage = (R − mean R of the tries of the same task) ÷ their standard deviation; only the tokens the model wrote are trained.</div>
<p>Example from the canvas defaults (order of 8 kg, ups is right): look up then ship with ups gives R = 1 + 0.3·1 + 0.936 = 2.24; ship blind with fedex gives R = 0.4 − 0.3 + 0.98 = 1.08, or 0.58 when the judge flags the broken rule.</p>` : "";
    const n = (graph.nodes || []).length;
    // ---- the summary an architect reads first
    const stageOf = (x) => comp(x).stage || "";
    const inStage = (st) => (graph.nodes || []).filter(x => stageOf(x) === st);
    const names = (st) => inStage(st).map(label);
    const base = (graph.nodes || []).find(x => x.type_id === "base_model");
    const baseId = base ? val(base, { key: "model_id", default: (comp(base).params || []).find(p => p.key === "model_id")?.default }) : "";
    const sc = o.scenario;
    const what = sc ? `<p><b>${esc(sc.title)}.</b> ${esc(sc.when)}</p>` :
      `<p>This pipeline post-trains ${baseId ? `the model <b>${esc(baseId)}</b>` : "a model"}${names("optimize").length ? ` with ${esc(andList(names("optimize")))}` : ""}.${names("reward").length ? ` The reward comes from ${esc(andList(names("reward")))}.` : ""}${names("eval").length ? ` ${esc(andList(names("eval")))} measures the result.` : ""}</p>`;
    const stageRows = (cat.stages || []).map(st => ({ st, parts: inStage(st.id) })).filter(x => x.parts.length)
      .map(x => `<li><b>${esc(x.st.label)}:</b> ${x.parts.map(q => `${esc(label(q))} (${esc(first(comp(q).description))})`).join("; ")}</li>`).join("");
    const trainer = inStage("optimize")[0];
    const keySet = trainer ? (comp(trainer).params || []).slice(0, 8).map(p => `${esc(p.label || p.key)} ${esc(JSON.stringify(val(trainer, p)))}`).join(", ") : "";
    const errs = v.issues.filter(i => i.severity === "error").length, warns = v.issues.filter(i => i.severity === "warning").length;
    const summary = `<div class="summary"><h3>What this design does</h3>${what}
<h3>How it works, stage by stage</h3><p>The design is built in stages. Each line below is one stage and the parts on the canvas that do it.</p><ol>${stageRows}</ol>
${keySet ? `<h3>Main training settings</h3><p>${esc(label(trainer))}: ${keySet}.</p>` : ""}
${sc && sc.signal ? `<h3>Where the score comes from</h3><p>${esc(sc.signal)}.</p>` : ""}
${sc && sc.watch ? `<h3>What to watch when it runs</h3><p>${esc(sc.watch)}</p>` : ""}
${sc && sc.ablate ? `<h3>How to check the design is right</h3><p>${esc(sc.ablate)}</p>` : ""}
<h3>State of the design</h3><p>${n} parts and ${(graph.edges || []).length} connections. Coverage is ${cov.score}%: that is how much of what this kind of design needs is on the canvas. Validate finds ${errs} ${errs === 1 ? "error" : "errors"} and ${warns} ${warns === 1 ? "warning" : "warnings"}.</p></div>`;
    const body = `<h2>Summary for the architect</h2>${intro("Read this page first. It says what the design is for and how the parts work together. The sections after it give every part, setting and connection in detail.")}${summary}
<h2>1. The pipeline</h2>${intro("The drawing below is the design as it looks on the canvas. Each box is one part, and each arrow is one connection. An arrow points the way the data moves, for example from the dataset into the trainer.")}<div class="fig">${snap || ""}<div class="cap">Figure 1. The pipeline as drawn on the canvas: ${n} parts, ${(graph.edges || []).length} connections.</div></div>
<h2>2. Parts and their settings</h2>${intro(`A part is one piece of the design, such as a dataset, a model or a trainer. The table has one row per part. <b>Palette group</b> is where the part sits in the palette on the left of the canvas. <b>Stage</b> is the step of the design it belongs to: ${esc(andList((cat.stages || []).map(x => x.label.toLowerCase())))}. <b>Settings</b> are the values on the part; a value nobody changed shows its default. <b>What it is</b> is the part's own description.`)}${table(["Part", "Palette group", "Stage", "Settings", "What it is"], parts)}
${boxes ? `<h3>What is inside the boxes</h3>${intro("Some parts are boxes with smaller pieces inside, for example a trainer that holds the model being trained and a frozen copy of it. Each table below lists the pieces of one box. <b>Role</b> says what kind of piece it is: <i>trainable</i> has weights that training changes, <i>frozen</i> has weights that never change, <i>synced</i> is a copy that receives the new weights after each update, and <i>noweights</i> is code or data with no model weights.")}${boxes}` : ""}
<h2>3. Connections</h2>${intro("A connection is one arrow on the canvas. Each row says which part sends something to which part. <b>Output</b> and <b>Input</b> are the names of the two ends of the arrow, and <b>Carries</b> is the kind of thing that moves along it, such as a dataset, a model or a reward.")}${table(["#", "From", "Output", "To", "Input", "Carries"], conns)}
${formula}
<h2>${agentic ? 5 : 4}. Coverage and checks</h2>
${intro("Coverage asks whether the design has every stage this kind of design needs. In the first table, <b>done</b> means a part for that stage is on the canvas, <b>missing</b> means the method needs that stage and none is there, <b>recommended</b> means it would help, and <b>optional</b> or <b>n/a</b> means the method can do without it.")}
${table(["Stage", "Status", "What it means"], cov.stages.map(s => [esc(s.label), esc(s.status), esc(s.hint)]))}
<p>Coverage score: <b>${cov.score}%</b>.</p>
${v.issues.length ? intro("The next table lists what Validate found. An <b>error</b> means the deployment would not work as drawn. A <b>warning</b> means it works but something is worth a look. <b>Info</b> is a note.") : ""}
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
    // ---- the summary an architect reads first
    const work = (m.nodes || []).filter(x => x.kind === "job" || x.kind === "deployment");
    const env = (k) => { const r = new RegExp("^" + k + "=(.*)$", "m").exec(F["deploy/config.env"] || ""); return r ? r[1].trim() : ""; };
    const pools = m.pools || [], gpus = pools.reduce((a, p) => a + p.gpus * p.nodes, 0);
    const has = (id) => (m.aws || []).concat(m.addons || [], m.external || []).some(x => x.id === id);
    const hours = env("MAX_HOURS"), auto = env("AUTO_TEARDOWN");
    const summary = `<div class="summary">${o.scenario ? `<h3>What this design does</h3><p><b>${esc(o.scenario.title)}.</b> ${esc(o.scenario.when)}</p>` : ""}<h3>What runs where</h3><p>Everything runs on one Amazon EKS cluster in Auto Mode, in the Region ${esc(m.region || env("AWS_REGION"))}. EKS is the AWS service that runs Kubernetes. In Auto Mode, AWS manages the machines: it starts a machine when a pod is waiting for one and removes the machine when it is empty, so you pay only while work runs.</p>
<p>A pod is one running copy of a program, and it can hold several containers that work together. This design runs these pods:</p><ul>${work.map(x => `<li><b>${esc(x.label)}:</b> ${esc(x.sub || "")}</li>`).join("")}</ul>
<h3>Machines</h3><p>${pools.length ? pools.map(p => `${p.nodes} ${p.nodes === 1 ? "machine" : "machines"} of the ${esc(p.family)} family (${esc(p.type)}, ${p.gpus} GPU each)`).join("; ") + `, ${gpus} GPUs in all. GPU machines are the main cost.` : "No GPU machines."} Small pods share ordinary CPU machines that Auto Mode adds as needed.</p>
<h3>Data and permissions</h3><p>Everything that must outlive a pod is kept in one S3 bucket: the code, the data, the trained weights, the logs and the results. Pods get AWS permissions through EKS Pod Identity: the design's own pods run under the service account rl-trainer, which is linked to one IAM role, and the Pod Identity agent hands the pod temporary credentials for that role. No access key is stored anywhere.${has("hub") ? " A Hugging Face token, when one is needed, is kept in a Kubernetes Secret." : ""} Network rules let only pods of this namespace reach each other, and a quota caps how many GPUs the namespace may ask for.</p>
${has("sqs") ? `<h3>How it scales</h3><p>Each agent try is one message on an Amazon SQS queue. KEDA, a cluster add-on, watches the queue and starts one sandbox pod per waiting message, so many tries run side by side and none run when the queue is empty.</p>` : ""}
<h3>Start, run and stop</h3><p>The deployment kit has three scripts. setup.sh creates the cluster, the bucket, the role and the images. run.sh runs a short trial first, then the full run, and copies the results to your computer. teardown.sh deletes everything except the bucket.${auto === "1" ? " AUTO_TEARDOWN is on, so run.sh calls teardown.sh as soon as the full run ends." : ""}${hours && hours !== "0" ? ` A safety timer in your AWS account runs teardown.sh ${esc(hours)} hours after setup, even when your computer is off.` : ""}</p>
${(m.warnings || []).length ? `<h3>Read before deploying</h3><ul>${m.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}</div>`;
    const body = `<h2>Summary for the architect</h2>${intro("Read this page first. It says where the design runs, what it costs to run, how it keeps data and permissions safe, and how it starts and stops. The sections after it give every service, machine, pod and setting in detail.")}${summary}
<h2>1. How it runs on AWS</h2>${intro("The drawing shows the design the way it runs. The outer frame is the AWS Cloud. Inside it is the EKS cluster, then the node pools, then each machine, then the pods on that machine, then the containers in each pod. A line is real traffic between two parts, such as a pod reading the bucket, and its number matches a row in section 7.")}<div class="fig">${snap || ""}<div class="cap">Figure 1. The Infrastructure view: AWS Cloud, then the EKS cluster, then node pools, machines, pods and containers. Lines are real traffic; each is numbered in section 7.</div></div>
<h2>2. AWS and outside services</h2>${intro("These are the services the design uses outside the cluster, in AWS or on the internet. <b>Used for</b> is what the design keeps or does there, and the last column says what that service does for the pods.")}${table(["Service", "Used for", "What it does for the pods"], aws)}
<h2>3. Cluster add-ons</h2>${intro("An add-on is a program that runs inside the cluster to help the pods, not to do the training itself. For example, one add-on starts machines and another hands out AWS credentials. Each row names one add-on and what it does.")}${table(["Add-on", "What it does"], addons)}
<h2>4. Node pools and machines</h2>${intro("A node is one machine. A node pool is a rule that says which machine types the cluster may start for a kind of pod, for example GPU machines of one family. Each row is one machine: the pool it comes from, the pods placed on it, and notes on why they are placed there.")}${table(["Node pool", "Machine", "Pods on it", "Notes"], machines)}
<h2>5. Pods and containers</h2>${intro("Each row is one pod. <b>Containers</b> lists the programs inside it and what each does; an <i>init</i> container runs first and must finish before the others start, and a <i>sidecar</i> runs next to the main program to help it. <b>Pod spec</b> lists the settings that decide how the pod runs: which identity it uses, which settings and secrets it receives, and which image it starts from.")}${table(["Pod", "Containers", "Pod spec"], pods)}
<h2>6. Namespace rl-canvas: identity, settings and limits</h2>${intro("A namespace is a named group inside the cluster that keeps this design apart from anything else running there. It holds no programs of its own. It holds the objects below: the identity the pods run as, the settings and secrets given to them, the network rules and the GPU limit. <b>Kind</b> is the Kubernetes type of each object.")}${table(["Object", "Kind", "What it does"], cfg)}
<h2>7. Connections</h2>${intro("Each row is one numbered line in the drawing. <b>From</b> and <b>To</b> are the two ends, and <b>What moves</b> is what passes along the line. <b>Kind</b> groups the lines: <i>data</i> is files or requests, <i>security</i> is permission, <i>control</i> is one part starting or steering another, and <i>config</i> is settings.")}${table(["#", "From", "To", "What moves", "Kind"], lines)}
<h2>8. Configuration</h2><p>These are the files that set the deployment up. config.env holds the settings the three scripts read, such as the Region and the safety timer. The YAML files are Kubernetes manifests: each describes objects the cluster should create, such as a node pool or a pod, and the cluster makes it so. Every file of the kit (${Object.keys(F).length} files) is in Deploy → Files.</p>${cfgFiles}`;
    return page(`Physical design: ${name}`, `Where every part runs on Amazon EKS and how the parts reach each other. Written by ${esc(o.app || "the canvas")} on ${esc(stamp())}.`, body);
  }
  return { logical, physical, snapshot: snapshotImage };
});
