/* RL Post-Training Canvas — host page.
 * Owns everything around the editor iframe: the assistant replies, the
 * coverage strip, scenarios and demos, the method picker, save/open and export.
 */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const frame = $("editor");
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const AUTOSAVE = "rlc_autosave_v1", STORE = "rlc_designs_v1";
  let cat = null, scenarios = [], paths = [], wizard = null, lessons = {}, groups = [], concepts = [];
  let graph = { nodes: [], edges: [] };
  let editorReady = false, pending = [];
  let demoScenario = null;

  // Designs saved with the old shipping-warehouse pattern: the kit now runs the incident-investigation gym,
  // so settings that still hold the old pattern's defaults are moved to the new ones (and the change is said).
  const OLD_SHIPPING = {
    task_set: { example: /Ship order|carrier/ }, gym_environment: { name: /shipping-warehouse/, tools: /get_order/, world: /orders\.json|carriers/, grader: /carrier/ },
    step_reward: { checks: /looked up the order/ }, reward_shaping: { progress: /weight is known|when shipped/ }, agent_constitution: { rules: /ship before reading|carrier below/ },
    sandbox_pool: { isolation: /^gVisor/ }, agent_harness: { max_turns: (v) => v === 8 }, agent_eval: { tries: (v) => v === 4 }, base_model: { model_id: /^Qwen\/Qwen2\.5-1\.5B-Instruct$/ } };
  const NEW_DEFAULTS = {"task_set": {"example": "Alert: api-gateway error rate above 5% for 10 minutes. Find the service at fault and the cause."}, "gym_environment": {"name": "incident-investigation", "tools": "list_services, get_metrics, search_logs, recent_deploys, get_config, submit_diagnosis", "world": "an online shop of 13 services; per incident: 60 minutes of metrics and logs, 24 hours of deploys, every config, one planted fault", "grader": "1.0 right service and cause, 0.4 right service but wrong cause, 0 wrong service or no answer"}, "step_reward": {"checks": "looked at the faulty service's own evidence; never names a service it did not look at; no repeated identical call"}, "reward_shaping": {"progress": "0 at start, 0.5 once the faulty service has been looked at, 1 once it is named"}, "agent_constitution": {"rules": "1. Do not name a service as the cause without looking at its own logs, metrics or config. 2. Do not blame a service only because it was deployed recently; show evidence that it is failing. 3. Use only service names that exist."}, "sandbox_pool": {"isolation": "Nitro Sandbox (microVM per pod)"}, "agent_harness": {"max_turns": 10}, "agent_eval": {"tries": 2}, "base_model": {"model_id": "Qwen/Qwen2.5-7B-Instruct"}};
  const NEW_LABELS = {"task_set": {"example": "Example task"}, "gym_environment": {"name": "Gym name", "tools": "Tools (MCP)", "world": "World data", "grader": "Grader"}, "step_reward": {"checks": "What is checked"}, "reward_shaping": {"progress": "Progress measure \u03a6(state)"}, "agent_constitution": {"rules": "Rules"}, "sandbox_pool": {"isolation": "Isolation"}, "agent_harness": {"max_turns": "Turn limit"}, "agent_eval": {"tries": "Tries per task"}, "base_model": {"model_id": "Model id"}};
  const NEW_NAMES = {"task_set": "Agent Tasks", "gym_environment": "Gym (environment)", "step_reward": "Step Scorer (process reward)", "reward_shaping": "Reward Shaping for Agents", "agent_constitution": "Constitution for Agents (CAI)", "sandbox_pool": "Sandbox Pool", "agent_harness": "Agent Harness (the loop)", "agent_eval": "Agent Evaluation (held-out tasks)", "base_model": "Base / Starting Model"};
  // Agent designs saved before the runner's trajectories line and the tasks-into-gym line existed get
  // those lines when opened, and a banner says so. The kit's trainer always read every try's saved
  // trajectory; the lines only make the drawing show it.
  const NEW_LINES = [["harbor_runner", "step_reward", "in_trajectories"], ["harbor_runner", "trajectory_reward", "in_trajectories"], ["task_set", "gym_environment", "in_tasks"]];
  function addNewLines(g) {
    const nodes = (g && g.nodes) || [], edges = (g && g.edges) || [];
    const one = (t) => { const xs = nodes.filter(n => n.type_id === t); return xs.length === 1 ? xs[0] : null; };
    const add = NEW_LINES.map(([a, b, port]) => [one(a), one(b), port]).filter(([s, t, port]) => s && t && !edges.some(e => e.target.node === t.id && e.target.port === port))
      .map(([s, t, port]) => ({ from: s.id, to: t.id, to_port: port, says: `${(cat.components[s.type_id] || {}).display_name} → ${(cat.components[t.type_id] || {}).display_name}` }));
    if (!add.length) return;
    setTimeout(() => send("add_lines", add), 700);
    setTimeout(() => banner(`This design was saved before these lines were part of the agent recipes, so they were added: ${esc(add.map(x => x.says).join("; "))}. They show that the runner's saved trajectories are what the step scorer and the trajectory reward read. Training worked the same way before.`, 20000), 800);
  }
  function upgradeDesign(g) {
    // Older agent designs used to get the trajectory lines added here without asking; the recipe check
    // (checkDrift) now offers them with every other difference, so nothing changes unasked.
    if (!g || !(g.nodes || []).some(n => n.type_id === "gym_environment" && /shipping-warehouse/.test((n.params || {}).name || ""))) return g;
    const changed = [];
    g.nodes.forEach(n => { const old = OLD_SHIPPING[n.type_id]; if (!old) return;
      Object.entries(old).forEach(([k, test]) => { const v = (n.params || {})[k]; if (v === undefined) return;
        if (typeof test === "function" ? test(v) : test.test(String(v))) { n.params[k] = NEW_DEFAULTS[n.type_id][k]; if (n.type_id === "base_model") n.params.size_b = 7.6;
          changed.push(`${NEW_NAMES[n.type_id]}: ${NEW_LABELS[n.type_id][k]}`); } }); });
    if (changed.length) setTimeout(() => send("request_graph", "upgrade"), 900);   // the editor's reply saves the upgraded design
    if (changed.length) setTimeout(() => banner(`This design used the old shipping-warehouse pattern. It now uses the incident-investigation gym, the same as the ready-made pipeline. Changed: ${esc(changed.join("; "))}.`, 20000), 600);
    return g;
  }
  // Every open: compare the design with the current version of the recipe it came from. Shown once per
  // set of differences; nothing changes until the person picks which to apply.
  let composites = null;
  fetch("data/composites.json", { cache: "no-store" }).then(r => r.json()).then(j => { composites = j; }).catch(() => {});
  const DRIFT_SEEN = "rlc_drift_seen_v1";
  function checkDrift(g, force) {
    if (!g || !(g.nodes || []).length) return;
    if (!composites || !cat) return setTimeout(() => checkDrift(g, force), 400);
    const d = window.RLDrift && RLDrift.compare(g, cat, composites);
    if (!d || !d.total) { if (force) banner("This design matches the current version of the recipe it came from.", 4000); return; }
    let seen = {}; try { seen = JSON.parse(localStorage.getItem(DRIFT_SEEN) || "{}"); } catch (e) {}
    const key = (g.name || "design") + "|" + d.signature;
    if (seen[key] && !force) return;
    seen[key] = 1; try { localStorage.setItem(DRIFT_SEEN, JSON.stringify(seen)); } catch (e) {}
    setTimeout(() => {
      banner(`This design differs from the current version of <b>${esc(d.title)}</b> in ${d.total} ${d.total === 1 ? "place" : "places"}. <a href="#" id="drift-open">Review the differences</a>`, 20000);
      const a = $("drift-open"); if (a) a.onclick = (ev) => { ev.preventDefault(); showDrift(d); };
    }, 900);
  }
  function showDrift(d) {
    const row = (key, text, on) => `<label class="drift-row"><input type="checkbox" data-pick="${key}" ${on ? "checked" : ""}> ${text}</label>`;
    const val = (x) => esc(typeof x === "string" ? x : JSON.stringify(x));
    const sec = (title, items) => items.length ? `<h4>${title}</h4>${items.join("")}` : "";
    modal(`Differences from the current ${esc(d.title)}`, `<div class="detail">
      <p class="lead">The recipe has changed since this design was made, or this design was made before a change to it. Pick the differences to apply; nothing else changes. Settings you changed yourself are listed at the end and are never offered.</p>
      ${sec("Parts the recipe has and this design lacks", d.missingParts.map((p, i) => row(`part:${i}`, `Add <b>${esc(p.label)}</b>`, true)))}
      ${sec("Lines the recipe has and this design lacks", d.missingLines.map((l, i) => row(`line:${i}`, `Add the line <b>${esc(l.label)}</b>${l.withPart ? " (comes with the new part)" : ""}`, true)))}
      ${sec("Lines this design has and the recipe no longer draws", d.extraLines.map((l, i) => row(`extra:${i}`, `Remove the line <b>${esc(l.label)}</b>`, true)))}
      ${sec("Settings the recipe changed", d.updates.map((u, i) => row(`set:${i}`, `<b>${esc(u.part)}</b>, ${esc(u.setting)}: ${val(u.now)} → <b>${val(u.recipe)}</b>`, true)))}
      ${d.yours.length ? `<h4>Settings you changed (kept as they are)</h4><ul>${d.yours.map(u => `<li><b>${esc(u.part)}</b>, ${esc(u.setting)}: yours ${val(u.now)}, the recipe has ${val(u.recipe)}</li>`).join("")}</ul>` : ""}
      </div><div class="sc-actions"><button class="primary" id="drift-apply">Apply the ticked differences</button><button id="drift-later">Not now</button></div>`, true);
    $("drift-later").onclick = closeModal;
    $("drift-apply").onclick = () => {
      const picked = new Set([...$("modal-body").querySelectorAll("[data-pick]")].filter(c => c.checked).map(c => c.dataset.pick));
      const acts = RLDrift.actions(d, picked);
      closeModal();
      if (acts.length) { send("chat_actions", { actions: acts, refs: {} }); banner(`Applied ${picked.size} ${picked.size === 1 ? "difference" : "differences"}. Undo takes them back.`, 6000); }
    };
  }
  function send(command, payload) {
    if (command === "load") { payload = upgradeDesign(payload); checkDrift(payload); }
    const msg = { command, payload };
    if (!editorReady) { pending.push(msg); return; }
    frame.contentWindow.postMessage(msg, "*");
  }

  async function loadData() {
    const get = (f) => fetch(`data/${f}`, { cache: "no-store" }).then(r => r.json());
    const [components, compat, rules, frameworks, stages, sc, gp, wz, ls, pg, cont] = await Promise.all([
      get("components.json"), get("compatibility.json"), get("must_have_rules.json"), get("frameworks.json"),
      get("stages.json"), get("scenarios.json"), get("guided_paths.json"), get("wizard.json"), get("lessons.json"), get("palette_groups.json"), get("containers.json")]);
    concepts = await get("concepts.json");
    lessons = ls; groups = pg;
    cat = { components: Object.fromEntries(components.map(c => [c.id, c])), allow: compat.allow, rules, frameworks, stages, containers: cont };
    scenarios = sc; paths = gp; wizard = wz;
    // The agentic RL kit files the deployment kit copies for designs with a Runner (Harbor).
    try { cat.agentKit = await get("agentic_kit.json"); } catch (e) { cat.agentKit = null; }
    // Seed datasets and the gyms the deployment kit can run (seed-data/catalog.json).
    try { const sd = await fetch("seed-data/catalog.json", { cache: "no-store" }).then(r => r.json()); cat.seeds = sd.datasets || []; cat.seedGyms = sd.gyms || {}; }
    catch (e) { cat.seeds = []; cat.seedGyms = {}; }
  }
  // ------------------------------------------------------------ seed datasets
  const seedById = (id) => (cat.seeds || []).find(d => d.id === id);
  const ROLE_SAY = { train: "training data", heldout: "a test set: never train on it", redteam: "red-teaming data", gym: "a gym" };
  const seedRows = {};   // sample rows already read, by dataset id
  async function seedSample(sd) {
    if (!sd.sample) return [];
    if (!seedRows[sd.id]) seedRows[sd.id] = await fetch("seed-data/" + sd.sample).then(r => r.text()).then(t => t.split("\n").filter(l => l.trim()).map(l => JSON.parse(l)));
    return seedRows[sd.id];
  }
  // The dataset's card as plain text, for the tutor.
  function seedCardText(sd) {
    return [`Dataset "${sd.title}" (${sd.hf || sd.repo || sd.id}${sd.config ? `, config ${sd.config}` : ""}${sd.split ? `, split ${sd.split}` : ""}).`,
      `Role: ${ROLE_SAY[sd.role] || sd.role}. License: ${sd.license}.${sd.rows_total ? ` Rows in this split: ${sd.rows_total}.` : ""}`,
      `What it is: ${sd.what}`, `Why use it: ${sd.why}`,
      sd.columns ? "Columns: " + Object.entries(sd.columns).map(([k, v]) => `${k} = ${v}`).join("; ") + "." : "",
      sd.caution ? `Caution: ${sd.caution}` : "", sd.no_copy_reason ? `No rows are kept in the repo: ${sd.no_copy_reason}` : "",
      `It fits these canvas parts: ${(sd.icons || []).join(", ")}; picked for: ${(sd.boost || []).join(", ")}.`].filter(Boolean).join("\n");
  }
  // Your own data file (from your Project Code): read from your project folder through serve.py.
  function ownFolder() {
    const name = graph.name || $("design-name").value || "Untitled";
    const ps = projectSettings(name); if (ps && ps.project_dir) return ps.project_dir;
    try { const mm = RLInfra.build(graph, cat, settingsFor(name)); return mm.needs.project ? mm.needs.project.folder : ""; } catch (e) { return ""; }
  }
  async function askOwn(path, partId) {
    let rows = [], total = 0, note = "";
    try { const d = await api("/api/data/preview", { method: "POST", body: JSON.stringify({ folder: ownFolder(), path, offset: 0, limit: 3 }) }); rows = d.rows || []; total = d.total || 0; }
    catch (e) { note = ` (its rows could not be read: ${e.message})`; }
    const part = partId && cat.components[partId] ? cat.components[partId].display_name : "the pipeline";
    const ref = `The file ${path} is the user's own data, from their Project Code, used by ${part}${note}.` + (rows.length ? ` It has ${total} rows. The first rows:\n${rows.map(r => clipRow(r, 1500)).join("\n")}` : "");
    openChat(true); sendChat(`Teach me my data file ${path}: what a row looks like, how ${part} reads it, and what to check before training on it.`, ref);
  }
  const clipRow = (r, n) => { const t = JSON.stringify(r); return t.length > n ? t.slice(0, n) + "…" : t; };
  async function askSeed(sd, partId, row) {
    const rows = row ? [row] : (await seedSample(sd)).slice(0, 3);
    const part = partId && cat.components[partId] ? cat.components[partId].display_name : "";
    const q = row ? `Explain this row of ${sd.title}: what each field means and how ${part || "the pipeline"} would use it.`
      : `Teach me the dataset ${sd.title}${part ? ` for the ${part} part` : ""}: what a row looks like, how the training reads it, and what to watch out for.`;
    const ref = seedCardText(sd) + (rows.length ? `\nSample rows from the repo copy:\n${rows.map(r => clipRow(r, 1500)).join("\n")}` : "");
    openChat(true); sendChat(q, ref);
  }

  // ------------------------------------------------------------ editor bridge
  window.addEventListener("message", (e) => {
    if (e.source !== frame.contentWindow) return;
    const m = e.data || {};
    switch (m.type) {
      case "ready": {
        editorReady = true;
        let restored = null;
        try { restored = JSON.parse(localStorage.getItem(AUTOSAVE) || "null"); } catch (err) {}
        if (restored && restored.nodes && restored.nodes.length) { send("load", restored); $("design-name").value = restored.name || "Untitled pipeline"; graph = restored; }
        pending.forEach(p => frame.contentWindow.postMessage(p, "*")); pending = [];
        updateCoverage();
        send("run_results", results);
        if (!restored || !(restored.nodes || []).length) {
          // nothing in this browser at this address: fall back to the last autosave on disk
          diskInfo().then(async d => {
            let g = null; if (d) { try { g = (await api("/api/autosave")).graph; } catch (err) {} }
            if (g && (g.nodes || []).length) { send("load", g); graph = g; $("design-name").value = g.name || "Untitled pipeline"; updateCoverage(); banner("Restored your last design from the file on your computer.", 4000); }
            else setTimeout(showWelcome, 300);
          });
        }
        copyBrowserDesignsToDisk();
        break;
      }
      case "graph_changed": case "graph":
        graph = m.graph || graph; graph.name = $("design-name").value;
        try { localStorage.setItem(AUTOSAVE, JSON.stringify(graph)); } catch (err) {}
        autosaveToDisk();
        updateCoverage();
        if (infraOn) drawInfraView();
        if (m.type === "graph" && m.reason === "export") openExport();
        if (m.type === "graph" && m.reason === "infra") showInfra();
        if (m.type === "graph" && m.reason === "deploy") openDeploy();
        if (m.type === "graph" && m.reason === "chat") { graph.selected = m.selected || []; const w = chatWaiters; chatWaiters = []; w.forEach(f => f(graph)); }
        break;
      case "loaded": updateCoverage(); break;
      case "chat_result":
        chatRefs = m.refs || chatRefs; graph = m.graph || graph; updateCoverage();
        (m.results || []).forEach(r => chatLog.push({ role: "note", text: r.msg, ok: r.ok }));
        saveChat(); drawChat(); break;
      case "request_suggest": graph = m.graph; send("suggestions", RLAssistant.suggestNext(graph, cat)); break;
      case "request_missing": graph = m.graph; send("missing", RLAssistant.analyzeMissing(graph, cat)); break;
      case "request_validate": graph = m.graph; send("validation", RLAssistant.validate(graph, cat)); break;
      case "request_explain": graph = m.graph; send("explain", RLAssistant.explain(graph, cat)); break;
      case "request_guide": {
        const p = RLAssistant.resolveGoal(m.objective, paths);
        if (p) send("guide", p);
        else { send("guide", { error: true, message: "No scenario matches that goal yet.", objectives: scenarios.slice(0, 5).map(s => ({ title: s.title })) }); openWizard(); }
        break;
      }
      case "request_teach": showLesson(m.type_id); break;
      case "seed_cards": { const sd = seedById(m.id); if (sd) openSampleCards(sd); break; }
      case "seed_view": { const sd = seedById(m.id); if (sd) openDataViewer({ part: sd.title, path: sd.hf || sd.repo || sd.id, seed: sd }, ""); break; }
      case "seed_ask": { const sd = seedById(m.id); if (sd) askSeed(sd, m.part); break; }
      case "own_view": openDataViewer({ part: "Your data: " + m.path, path: m.path }, ownFolder()); break;
      case "own_ask": askOwn(m.path, m.part); break;
      case "guide_done":
        if (m.demo && demoScenario) {
          // Redraw the finished pipeline in its clean, boxed pattern layout.
          const s = demoScenario; demoScenario = null;
          setTimeout(() => { send("close_guide"); send("clear"); graph = { nodes: [], edges: [] }; results = {}; saveResults(); send("drop_pattern", s.pattern); }, 900);
          setTimeout(() => showDemoWrapUp(s), 2000);
        }
        break;
      case "pattern_dropped": { const s = scenarios.find(x => x.id === m.scenario); if (s) banner(`<b>${esc(s.title)}</b>: ${esc(s.when)} <a href="#" data-sc="${s.id}">What to watch</a>`); break; }
      default: break;
    }
  });

  // ------------------------------------------------------------ coverage strip
  function updateCoverage() {
    if (!cat) return;
    const cov = RLAssistant.coverage(graph, cat);
    $("cov-num").textContent = cov.nodeCount ? cov.score + "%" : "–";
    const famLabel = { online: "online RL", offline_pref: "offline preferences", sft: "supervised", inference: "inference-time", none: cov.nodeCount ? "no trainer yet" : "empty canvas" }[cov.family];
    $("cov-family").textContent = famLabel + (cov.missingInputs ? ` · ${cov.missingInputs} unwired input${cov.missingInputs > 1 ? "s" : ""}` : "");
    $("cov-stages").innerHTML = cov.stages.map(s => `<span class="stage ${s.status.replace("/", "")}" title="${esc(s.hint)} (${s.status})">${s.status === "done" ? "✓ " : ""}${esc(s.label)}</span>`).join("");
    const n = $("cov-num"); n.className = cov.score >= 90 ? "good" : cov.score >= 60 ? "ok" : "low";
  }

  // ------------------------------------------------------------ modal helpers
  // A few rows of a dataset, one card each, every field on its own line and wrapped, so nothing
  // needs scrolling sideways. Column meanings from the dataset's card sit under each field name.
  async function openSampleCards(sd, n = 3) {
    let rows = []; try { rows = (await seedSample(sd)).slice(0, n); } catch (e) {}
    const cols = sd.columns || {};
    const val = (v) => Array.isArray(v) && v.length && v.every(x => x && typeof x === "object" && "role" in x && "content" in x)
      ? v.map(x => `<div class="sc-msg"><b>${esc(x.role)}:</b> ${esc(String(x.content))}</div>`).join("")
      : Array.isArray(v) ? esc(v.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(", "))
      : typeof v === "object" && v ? `<pre class="sc-pre">${esc(JSON.stringify(v, null, 2))}</pre>` : esc(String(v));
    const card = (r, i) => `<div class="sample-card"><div class="sample-n">Example ${i + 1}</div>${Object.entries(r).map(([k, v]) =>
      `<div class="sample-f${/hidden/.test(cols[k] || "") ? " hidden-f" : ""}"><div class="sample-k">${esc(k)}</div>${cols[k] ? `<div class="sample-d">${esc(cols[k])}</div>` : ""}<div class="sample-v">${val(v)}</div></div>`).join("")}</div>`;
    modal(`Sample data: ${sd.title}`, `<div class="detail"><p>${esc(sd.what || "")}</p>${sd.why ? `<p>${esc(sd.why)}</p>` : ""}${sd.caution ? `<p class="warnline">${esc(sd.caution)}</p>` : ""}
      ${rows.length ? rows.map(card).join("") : `<p class="dim">${esc(sd.no_copy_reason || "No sample rows are kept for this dataset.")}</p>`}
      ${sd.sample ? `<p class="dim">${rows.length} of the ${sd.sample_rows} sample rows kept in this repository. <a href="#" id="sc-all">See all sample rows in a table</a></p>` : ""}</div>`, true);
    const all = $("sc-all"); if (all) all.onclick = (e) => { e.preventDefault(); closeModal(); openDataViewer({ part: sd.title, path: sd.hf || sd.repo || sd.id, seed: sd }, ""); };
  }
  function modal(title, html, wide) {
    $("modal-title").textContent = title; $("modal-body").innerHTML = html; $("modal").hidden = false;
    $("modal").classList.toggle("wide", !!wide);
  }
  function closeModal() { $("modal").hidden = true; }
  $("modal-close").onclick = closeModal;
  $("modal").addEventListener("mousedown", (e) => { if (e.target === $("modal")) closeModal(); });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
  function banner(html, ms = 9000) {
    const b = $("banner"); b.innerHTML = html + '<button class="x" title="Dismiss">×</button>'; b.hidden = false;
    b.querySelector(".x").onclick = () => { b.hidden = true; };
    b.querySelectorAll("[data-sc]").forEach(a => a.onclick = (ev) => { ev.preventDefault(); showScenarioDetail(a.dataset.sc); });
    clearTimeout(banner._t); banner._t = setTimeout(() => { b.hidden = true; }, ms);
  }

  // ------------------------------------------------------------ scenarios
  const cost = (n) => `compute ${"●".repeat(n)}<span class="dim">${"●".repeat(5 - n)}</span>`;
  // Which public designs a pattern or recipe implements, the patterns a recipe combines, and its public solution.
  function provenance(s) {
    const d = (s.designs || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">Design ${esc(x.num)}: ${esc(x.title)}</a>`).join(", ");
    const uses = (s.uses || []).map(id => (scenarios.find(x => x.id === id) || {}).title).filter(Boolean);
    return (d ? `<div class="sc-prov">Implements ${d}</div>` : "")
      + (uses.length ? `<div class="sc-prov">Combines the patterns: ${uses.map(esc).join("; ")}</div>` : "")
      + (s.solution ? `<div class="sc-prov">Public solution: <a href="${esc(s.solution.url)}" target="_blank" rel="noopener">${esc(s.solution.title)}</a>${s.evidence ? ` · ${esc(s.evidence)}` : ""}</div>` : "");
  }
  function scenarioCard(s) {
    return `<div class="sc-card" data-id="${s.id}">
      <div class="sc-title">${esc(s.title)}</div>
      <div class="sc-tags"><span>${esc(s.signal)}</span><span>${esc(s.policy)}</span><span title="relative compute cost">${cost(s.cost)}</span><span>${s.size} parts</span></div>
      <div class="sc-when">${esc(s.when)}</div>${provenance(s)}
      <div class="sc-actions">
        <button class="primary" data-act="demo">▶ Watch demo</button>
        <button data-act="guide">Build step by step</button>
        <button data-act="drop">${s.kind === "recipe" ? "Drop the whole solution" : "Drop whole pipeline"}</button>
        <button class="ghost" data-act="detail">Details</button>
      </div></div>`;
  }
  function wireScenarioButtons(root) {
    root.querySelectorAll(".sc-card button").forEach(b => b.onclick = () => {
      const id = b.closest(".sc-card").dataset.id;
      runScenario(id, b.dataset.act);
    });
  }
  function runScenario(id, act) {
    const s = scenarios.find(x => x.id === id); if (!s) return;
    const path = paths.find(p => p.id === id);
    if (act === "detail") return showScenarioDetail(id);
    closeModal();
    if (act === "drop") { send("drop_pattern", s.pattern); return; }
    const start = () => {
      if (act === "demo") { demoScenario = s; graph = { nodes: [], edges: [] }; results = {}; saveResults(); send("clear"); setTimeout(() => send("guide", { ...path, autoplay: true, speed: Number(new URLSearchParams(location.search).get("demoSpeed")) || 1 }), 120); banner(`▶ Demo: <b>${esc(s.title)}</b>. ${esc(s.when)}`, 12000); }
      else send("guide", path);
    };
    if (act === "demo" && graph.nodes && graph.nodes.length) {
      if (!confirm("The demo starts from an empty canvas. Your current design is kept in the autosave only until the demo changes it. Save it first?")) start();
      else { saveDesign(); start(); }
    } else start();
  }
  function showScenarios() {
    const groups = [["Online RL", s => s.policy === "online"], ["Offline and semi-online", s => s.policy === "offline" || s.policy === "semi-online"], ["No training", s => s.policy === "none"]];
    let html = '<p class="lead">A <b>recipe</b> is a complete solution for one use case: it combines patterns, fixes the real settings and links to a public solution that shows it working. A <b>pattern</b> solves one technical problem and keeps working when the data or domain changes. Watch either build itself with narration, build it one step at a time, or drop it in one move and edit it.</p>';
    const recipes = scenarios.filter(s => s.kind === "recipe");
    if (recipes.length) html += `<h3>Recipes: complete solutions</h3><div class="sc-grid">${recipes.map(scenarioCard).join("")}</div>`;
    groups.forEach(([label, f]) => {
      const list = scenarios.filter(s => s.kind !== "recipe" && f(s)); if (!list.length) return;
      html += `<h3>Patterns: ${label.toLowerCase()}</h3><div class="sc-grid">${list.map(scenarioCard).join("")}</div>`;
    });
    modal("Scenarios & demos", html, true);
    wireScenarioButtons($("modal-body"));
  }
  // A recipe's experiment log: each round's plan (hypothesis, change, control, metric, win bar), then
  // the measured result, what it means and the decision (data/experiments.json).
  let experiments = {};
  fetch("data/experiments.json", { cache: "no-store" }).then(r => r.ok ? r.json() : {}).then(j => { experiments = j || {}; }).catch(() => {});
  function experimentLogHtml(id) {
    const e = experiments[id]; if (!e || !(e.rounds || []).length) return "";
    const pct = (x) => (x == null ? "" : `${Math.round(x * 1000) / 10}%`);
    return `<h3 style="margin-top:14px">Experiment log</h3><p class="dim">${esc(e.question)} ${esc(e.metric_note || "")}</p>` + e.rounds.map(r => `
      <div class="exp-round ${esc(r.status)}"><div class="exp-head"><b>Round ${r.n}: ${esc(r.title)}</b><span class="exp-status">${{ done: "done", running: "running now", planned: "planned" }[r.status] || esc(r.status)}</span></div>
      <p><b>Hypothesis:</b> ${esc(r.hypothesis)}</p><p><b>Changed:</b> ${esc(r.change)}</p><p><b>Control:</b> ${esc(r.control)}</p>
      <p><b>Measured:</b> ${esc(r.metric)} <b>Counts as a win if:</b> ${esc(r.win_if)}</p>
      ${(r.runs || []).length ? `<table class="exp-table"><tr><th>Run</th><th>Final score</th><th>95% range</th><th>Correct answers</th>${r.runs.some(x => x.extra) ? "<th>Also</th>" : ""}</tr>${r.runs.map(x => `<tr><td>${esc(x.label)}</td><td>${x.final == null ? "" : x.final.toFixed(3)}</td><td>${x.ci ? `${x.ci[0].toFixed(3)} to ${x.ci[1].toFixed(3)}` : ""}</td><td>${pct(x.correct)}</td>${r.runs.some(y => y.extra) ? `<td>${esc(x.extra || "")}</td>` : ""}</tr>`).join("")}</table>` : ""}
      ${r.result ? `<p><b>Result:</b> ${esc(r.result)}</p>` : ""}${r.interpretation ? `<p><b>What it means:</b> ${esc(r.interpretation)}</p>` : ""}${r.decision ? `<p><b>Decision:</b> ${esc(r.decision)}</p>` : ""}
      <p class="dim">Evidence: ${esc(r.evidence || "")}</p></div>`).join("");
  }
  function showScenarioDetail(id) {
    const s = scenarios.find(x => x.id === id), path = paths.find(p => p.id === id); if (!s) return;
    const steps = path.steps.filter(x => x.action === "add").map(x => `<li><b>${esc(cat.components[x.type_id].display_name)}</b>: ${esc(x.explanation || x.instruction)}</li>`).join("");
    modal(s.title, `<div class="detail">
      ${s.business ? `<h4>Why this exists: the business problem</h4><p>${esc(s.business)}</p>` : ""}
      ${(s.good || []).length ? `<h4>What good means here</h4><ul>${s.good.map(g => `<li>${esc(g)}</li>`).join("")}</ul>` : ""}
      <p><b>Use it when:</b> ${esc(s.when)}</p>${provenance(s)}
      <p><b>Watch these curves:</b> ${esc(s.watch)}</p>
      <p><b>Ablations to run:</b> ${esc(s.ablate)}</p>
      <p><b>Parts, in build order:</b></p><ol>${steps}</ol>${experiments[id] ? `<p><button id="sc-exp">Open the Experiments view (${experiments[id].rounds.length} ${experiments[id].rounds.length === 1 ? "round" : "rounds"})</button></p>` : ""}${experimentLogHtml(id)}</div>
      <div class="sc-actions">${["demo", "guide", "drop"].map(a => `<button data-act="${a}" class="${a === "demo" ? "primary" : ""}">${{ demo: "▶ Watch demo", guide: "Build step by step", drop: "Drop whole pipeline" }[a]}</button>`).join("")}</div>`, true);
    $("modal-body").querySelectorAll(".sc-actions button").forEach(b => b.onclick = () => runScenario(id, b.dataset.act));
    { const b = $("sc-exp"); if (b) b.onclick = () => showExperiments(id); }
  }
  // The Experiments view: every round of a recipe's experiment log side by side (host/experiments_view.js).
  function showExperiments(id) {
    const s = scenarios.find(x => x.id === id) || { title: id }, e = experiments[id];
    modal(`Experiments: ${s.title}`, RLExperiments.html(e, s.title) + `<div class="sc-actions"><button class="primary" id="xp-note">Decision note (print or save as PDF)</button><button id="xp-back">Back to the recipe</button></div>`, true);
    $("xp-back").onclick = () => showScenarioDetail(id);
    $("xp-note").onclick = () => { const w = window.open("", "_blank"); if (!w) return alert("Allow pop-ups for this page to open the note."); w.document.write(RLExperiments.note(e, s.title)); w.document.close(); setTimeout(() => w.print(), 400); };
  }
  window.RLShowExperiments = showExperiments;
  function showDemoWrapUp(s) {
    const val = RLAssistant.validate(graph, cat);
    const warn = val.issues.filter(i => i.severity === "warning");
    modal("Demo finished: " + s.title, `<div class="detail">
      <p>The canvas now holds the full pipeline. Click any part to see its hyperparameters, where each default comes from, and a short lesson.</p>
      <p><b>Watch these curves when you run it:</b> ${esc(s.watch)}</p>
      <p><b>Ablations to run:</b> ${esc(s.ablate)}</p>
      ${warn.length ? `<p><b>Validate found ${warn.length} warning${warn.length > 1 ? "s" : ""} to look at:</b></p><ul>${warn.map(w => `<li>${esc(w.message)}</li>`).join("")}</ul>` : "<p>Validate finds no errors or warnings.</p>"}
      </div><div class="sc-actions"><button class="primary" id="wrap-export">Export the code</button><button id="wrap-close">Keep editing</button></div>`);
    $("wrap-export").onclick = () => { closeModal(); openExport(); };
    $("wrap-close").onclick = closeModal;
  }

  // ------------------------------------------------------------ method picker
  function openWizard() {
    const answers = {};
    const render = () => {
      let html = '<p class="lead">Answer four questions. The canvas picks the scenario that fits your data and budget, and says why.</p>';
      wizard.questions.forEach(q => {
        html += `<div class="wz-q"><div class="wz-text">${esc(q.text)}</div><div class="wz-opts">` + q.options.map(o =>
          `<button class="wz-opt ${answers[q.id] === o.id ? "on" : ""}" data-q="${q.id}" data-o="${o.id}">${esc(o.label)}</button>`).join("") + "</div></div>";
      });
      const done = wizard.questions.every(q => answers[q.id]);
      if (done) {
        const r = RLAssistant.recommend(answers);
        const s = scenarios.find(x => x.id === r.scenario);
        html += `<div class="wz-result"><div class="wz-pick">Recommended: <b>${esc(s.title)}</b></div><p>${esc(r.why)}</p>${scenarioCard(s)}`
          + (r.alternatives.length ? `<p class="dim">Also worth comparing: ${r.alternatives.map(a => esc((scenarios.find(x => x.id === a) || {}).title || a)).join("; ")}.</p>` : "") + "</div>";
      }
      modal("Which post-training method?", html, true);
      $("modal-body").querySelectorAll(".wz-opt").forEach(b => b.onclick = () => { answers[b.dataset.q] = b.dataset.o; render(); });
      wireScenarioButtons($("modal-body"));
    };
    render();
  }

  // ------------------------------------------------------------ lessons
  // Light up parts on the Pipeline canvas from anywhere: chat links, Ask answers, lessons.
  function highlightOnCanvas(sh) { closeModal(); if (infraOn) setView("pipeline"); send("highlight", sh); }
  function showLesson(typeId) {
    const ct = cat.components[typeId]; if (!ct) return;
    const t = ct.teach || {}, L = lessons[typeId] || { parts: {}, order: [] };
    const parts = L.parts || {};
    const gcolor = (g) => (groups.find(x => x.name === g) || {}).color || "#94a3b8";
    const nameOf = (id) => (cat.components[id] || {}).display_name || id;
    const portWord = (p) => esc(String(p || "").split(", ").map(x => x.replace(/^in_/, "").replace("addons", "add-ons").replace(/_/g, " ")).join(", "));
    let formulaHtml = "";
    if ((L.tex || []).length && window.katex) {
      try { formulaHtml = RLLesson.renderFormula(katex, L).join(""); } catch (e) { formulaHtml = `<pre>${esc(L.tex.join("\n"))}</pre>`; }
    }
    const chips = (L.order || []).filter(id => parts[id]).map(id => `<button class="piece-chip" data-piece="${id}" style="border-color:${parts[id].color}">
        <span class="pc-sym">${window.katex ? RLLesson.pieceTex(katex, parts[id]) : esc(parts[id].tex)}</span><span class="pc-name">${esc(parts[id].name)}</span></button>`).join("");
    const w = L.where || { after: [], before: [], scenarios: [] };
    const flowChip = (id, sub) => `<span class="flow-chip" style="border-color:${gcolor((cat.components[id] || {}).category)}" title="${esc((cat.components[id] || {}).description || "")}">${esc(nameOf(id))}${sub ? `<small>${sub}</small>` : ""}</span>`;
    // One chip per neighbouring part, even when it connects through several ports.
    const merge = (list) => { const m = new Map(); (list || []).forEach(x => { const o = m.get(x.id); if (o) { if (x.port && !o.ports.includes(x.port)) o.ports.push(x.port); o.n += x.n; } else m.set(x.id, { id: x.id, ports: x.port ? [x.port] : [], n: x.n, port: x.port }); }); return [...m.values()].map(o => ({ ...o, port: o.ports.join(", ") })); };
    const after = merge(w.after).slice(0, 4), before = merge(w.before).slice(0, 4);
    const isAddon = (w.before || []).length && (w.before || []).every(b => b.port === "in_addons");
    let whereText = `<p>It lives in the <b style="color:${gcolor(ct.category)}">${esc(ct.category)}</b> palette.`;
    if (after.length) whereText += ` It usually comes after ${after.map(a => `<b>${esc(nameOf(a.id))}</b>${a.port ? ` (into its ${portWord(a.port)} input)` : ""}`).join(", ")}.`;
    if (before.length) whereText += isAddon ? ` It plugs into the add-ons port of ${before.map(b => `<b>${esc(nameOf(b.id))}</b>`).join(", ")}.`
      : ` Its output usually goes into ${before.map(b => `<b>${esc(nameOf(b.id))}</b>${b.port ? ` (as its ${portWord(b.port)} input)` : ""}`).join(", ")}.`;
    whereText += "</p>";
    if (L.role) whereText += `<p>${esc(L.role)}</p>`;
    const flow = `<div class="flow"><div class="flow-col">${after.map(a => flowChip(a.id, a.port ? "→ " + portWord(a.port) : "")).join("") || '<span class="dim">no inputs</span>'}</div>
        <div class="flow-arrow">→</div><div class="flow-col"><span class="flow-chip me" style="border-color:${gcolor(ct.category)};background:${gcolor(ct.category)}22">${esc(ct.display_name)}</span></div>
        <div class="flow-arrow">→</div><div class="flow-col">${before.map(b => flowChip(b.id, portWord(b.port))).join("") || '<span class="dim">ends here</span>'}</div></div>`;
    const usedIn = (w.scenarios || []).map(id => scenarios.find(s => s.id === id)).filter(Boolean);
    const ports = (ct.ports || []).map(p => `<li>${p.direction === "in" ? "Input" : "Output"}: <b>${esc(p.label || p.name.replace(/^(in|out)_/, ""))}</b> (${esc(p.port_type)})${p.direction === "in" ? (p.required ? (p.required === true ? ", required" : `, required when ${esc(p.required.param)} ${esc(p.required.op)} ${esc(p.required.value)}`) : ", optional") : ""}</li>`).join("");
    const params = (ct.params || []).map(p => `<li><b>${esc(p.label)}</b>: default ${esc(p.default)}${p.rec ? `, usual ${p.rec[0]} to ${p.rec[1]}` : ""} <span class="dim">(${p.src === "trl" ? "TRL default" : p.src === "spin" ? "SPIN paper default" : p.src === "modpo" ? "MODPO paper default" : "typical starting point"})</span>${p.hint ? ". " + esc(p.hint) : ""}</li>`).join("");
    const sec = (n, title, color) => `<div class="ls-sec"><span class="ls-num" style="background:${color}">${n}</span>${title}</div>`;
    let n = 0;
    const html = `<div class="lesson-x">
      <p class="ls-desc">${esc(ct.description)}</p>
      ${formulaHtml ? `${sec(++n, "The formula", "#FF9900")}<div class="ls-formula">${formulaHtml}</div><div class="ls-hint">Click any coloured piece of the formula, a coloured word, or a chip below.</div>` : ""}
      ${L.plain || t.what ? `${sec(++n, "In plain English", "#38bdf8")}<p class="ls-plain">${L.plain ? RLLesson.renderWords(L.plain, parts) : esc(t.what)}</p>` : ""}
      ${chips ? `${sec(++n, "Each piece, one at a time", "#a78bfa")}<div class="piece-chips">${chips}</div><div class="piece-box" id="piece-box"></div>` : ""}
      ${L.example ? `${sec(++n, "Worked example", "#34d399")}<p>${RLLesson.renderWords(L.example, parts)}</p>` : ""}
      ${L.note ? `<p class="dim">${esc(L.note)}</p>` : ""}
      ${(L.box || []).length ? `${sec(++n, "What's inside the box", "#22d3ee")}<p>${L.box_title ? "This part is made of the parts below. Click ▸ on it on the canvas to open it, and swap a part where a choice is offered." : "One training job of this trainer holds these models in GPU memory at the same time. Click ▸ on the trainer to open its box."}</p>
        <div class="box-list">${L.box.map(b => `<div class="box-item"><img src="icons/${b.type_id}.svg" alt=""><div><b>${esc(nameOf(b.type_id))}</b> <span class="role ${b.role}">${{ trainable: "trainable", frozen: "🔒 frozen", synced: "⟳ synced", noweights: "no weights", state: "data", service: "service" }[b.role] || ""}</span>
          ${b.relation ? `<span class="dim"> · ${esc(b.relation)}</span>` : ""}<div class="dim">${esc(b.why)}${b.active_when ? ` Loaded only when ${esc(b.active_when.param)} ${esc(b.active_when.op)} ${esc(b.active_when.value)}.` : ""}</div>
          ${b.allowed.length > 1 ? `<div class="dim">Can be swapped for: ${b.allowed.filter(a => a !== b.type_id).map(a => esc(nameOf(a))).join(", ")}.</div>` : ""}</div></div>`).join("")}</div>` : ""}
      ${(L.inside_of || []).length ? `${sec(++n, "Also lives inside other parts", "#22d3ee")}<p>It is one of the parts inside: ${L.inside_of.map(id => `<b>${esc(nameOf(id))}</b>`).join(", ")}. Open that part's box (▸) on the canvas to see or swap it.</p>` : ""}
      ${sec(++n, "Where it sits in a pipeline", "#f472b6")}${graph.nodes.some(x => x.type_id === typeId) ? `<p><a href="#" class="ch-show" id="ls-glow">✨ Show it on my canvas, with what it connects to</a></p>` : ""}${flow}${whereText}
      ${t.when ? `<p><b>Use it when:</b> ${esc(t.when)}</p>` : ""}
      ${(L.paths || []).length ? `<p><b>Used in guided paths:</b> ${L.paths.map(esc).join(", ")}. Type one of these in “Goal” and press Guide me.</p>` : ""}
      ${usedIn.length ? `<p><b>Used in scenarios:</b> ${usedIn.map(s => `<a href="#" data-sc="${s.id}">${esc(s.title)}</a>`).join(", ")}</p>` : ""}
      ${(t.pitfalls || []).length ? `${sec(++n, "Watch out", "#f87171")}<ul>${t.pitfalls.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${params ? `<details><summary>Hyperparameters</summary><ul>${params}</ul></details>` : ""}
      ${ports ? `<details><summary>Connections</summary><ul>${ports}</ul></details>` : ""}
      ${(t.papers || []).length ? `<p class="dim"><b>Read:</b> ${t.papers.map(esc).join("; ")}</p>` : ""}
      </div>`;
    modal(ct.display_name, html, true);
    { const g = $("ls-glow"); if (g) g.onclick = (e) => { e.preventDefault(); highlightOnCanvas({ label: ct.display_name, types: [typeId], neighbors: true }); }; }
    const body = $("modal-body");
    const focus = (pid) => {
      const p = parts[pid]; if (!p) return;
      body.querySelectorAll(".fp, .fw, .piece-chip").forEach(el => el.classList.remove("on"));
      body.querySelectorAll(`.fp-${pid}, .piece-chip[data-piece="${pid}"]`).forEach(el => el.classList.add("on"));
      const f = body.querySelector(".ls-formula"); if (f) f.classList.add("focus");
      const box = $("piece-box");
      if (box) box.innerHTML = `<div class="pb-sym" style="border-color:${p.color}">${window.katex ? RLLesson.pieceTex(katex, p) : esc(p.tex)}</div>
        <div class="pb-text"><div class="pb-name" style="color:${p.color}">${esc(p.name)}</div>
        ${p.say ? `<div class="pb-say">🔊 Say it: <b>${esc(p.say)}</b></div>` : ""}
        <div class="pb-what">${esc(p.what || "")}</div></div>`;
    };
    body.querySelectorAll(".fp, .fw, .piece-chip").forEach(el => el.addEventListener("click", (e) => {
      const pid = el.dataset.piece || [...el.classList].find(c => c.startsWith("fp-")).slice(3);
      e.stopPropagation(); focus(pid);
    }));
    if ((L.order || []).length) focus(L.order[0]);
    body.querySelectorAll("[data-sc]").forEach(a => a.onclick = (e) => { e.preventDefault(); showScenarioDetail(a.dataset.sc); });
  }

  // ------------------------------------------------------------ save / open / export
  // Designs are saved twice: as files on this computer through serve.py (~/.rl-canvas/designs,
  // outside the repository) and in this browser as a backup. The browser keeps a separate store
  // per address (127.0.0.1:8765 and localhost:8766 are different), so the files are what make a
  // design open from anywhere.
  function designs() { try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch (e) { return {}; } }
  let disk = null;   // null = not checked yet, false = no serve.py, {folder} = files available
  async function diskInfo() {
    if (disk !== null) return disk;
    try { const r = await api("/api/designs"); disk = { folder: r.folder, list: r.designs }; } catch (e) { disk = false; }
    return disk;
  }
  async function diskSave(entry) {
    const d = await diskInfo(); if (!d) return false;
    try { await api("/api/design", { method: "POST", body: JSON.stringify(entry) }); return true; } catch (e) { return false; }
  }
  // Copy designs that exist only in this browser to files, once per browser address.
  async function copyBrowserDesignsToDisk() {
    const d = await diskInfo(); if (!d) return;
    const onDisk = new Set((d.list || []).map(x => x.name));
    const only = Object.values(designs()).filter(x => x && x.name && !onDisk.has(x.name));
    for (const x of only) await diskSave(x);
    if (only.length) { disk = null; banner(`Copied ${only.length} design${only.length > 1 ? "s" : ""} from this browser to files on your computer.`, 6000); }
  }
  let autosaveTimer = null;
  function autosaveToDisk() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(async () => { if (await diskInfo()) api("/api/autosave", { method: "POST", body: JSON.stringify({ graph, saved_at: new Date().toISOString() }) }).catch(() => {}); }, 1500);
  }
  async function saveDesign() {
    const name = ($("design-name").value || "Untitled pipeline").trim();
    const entry = { name, graph: { ...graph, name }, results, infra_layout: infraLayouts()[name] || null, project_settings: projectSettings(name), saved_at: new Date().toISOString() };
    const all = designs(); all[name] = entry;
    try { localStorage.setItem(STORE, JSON.stringify(all)); } catch (e) {}
    const ok = await diskSave(entry); disk = null;
    banner(ok ? `Saved “${esc(name)}” as a file on your computer (${esc((await diskInfo() || {}).folder || "")}) and in this browser.`
      : `Saved “${esc(name)}” in this browser only. To save it as a file that opens from any address, start the canvas with python3 serve.py.`, 6000);
  }
  async function openDesigns() {
    disk = null;
    const d = await diskInfo();
    const local = designs();
    const items = [];
    (d ? d.list : []).forEach(x => items.push({ name: x.name, parts: x.parts, saved_at: x.saved_at, where: "file" }));
    Object.values(local).forEach(x => { if (!items.some(i => i.name === x.name)) items.push({ name: x.name, parts: (x.graph.nodes || []).length, saved_at: x.saved_at, where: "browser" }); });
    items.sort((a, b) => String(b.saved_at || "").localeCompare(String(a.saved_at || "")));
    const rows = items.map((x, k) => `<div class="row"><span><b>${esc(x.name)}</b> <span class="dim">${x.parts} parts · ${x.saved_at ? new Date(x.saved_at).toLocaleString() : ""} · ${x.where === "file" ? "file on your computer" : "this browser only"}</span></span>
      <span><button data-open="${k}">Open</button>${x.where === "browser" && d ? `<button class="ghost" data-copy="${k}">Save as file</button>` : ""}<button class="ghost" data-del="${k}">Delete</button></span></div>`).join("");
    const where = d ? `<p class="dim">Files are in ${esc(d.folder)}. That folder is outside the project, so nothing here is ever pushed to GitHub.</p>`
      : `<p class="warnline">Only designs saved in this browser, at this address, are listed. Start the canvas with python3 serve.py to save designs as files that open from any address and survive a cleared browser.</p>`;
    modal("Open a design", `${where}${rows || '<p class="dim">No saved designs yet.</p>'}<div class="sc-actions"><button id="imp">Import a design file…</button></div>`);
    const load = (entry) => { send("load", entry.graph); graph = entry.graph; results = entry.results || {}; saveResults(); $("design-name").value = entry.name;
      if (entry.infra_layout) saveInfraLayout(entry.name, entry.infra_layout);
      if (entry.project_settings) saveProjectSettings(entry.name, entry.project_settings);
      updateCoverage(); closeModal(); if (infraOn) drawInfraView(); };
    $("modal-body").querySelectorAll("[data-open]").forEach(b => b.onclick = async () => {
      const x = items[Number(b.dataset.open)];
      if (x.where === "file") { try { load(await api("/api/design?name=" + encodeURIComponent(x.name))); } catch (e) { alert("Could not open: " + e.message); } }
      else load(local[x.name]);
    });
    $("modal-body").querySelectorAll("[data-copy]").forEach(b => b.onclick = async () => { const x = items[Number(b.dataset.copy)]; await diskSave(local[x.name]); openDesigns(); });
    $("modal-body").querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      const x = items[Number(b.dataset.del)];
      if (!confirm(`Delete “${x.name}”${x.where === "file" ? " (its file and its browser copy)" : " from this browser"}?`)) return;
      const a = designs(); delete a[x.name]; localStorage.setItem(STORE, JSON.stringify(a));
      if (d) await api("/api/design/delete", { method: "POST", body: JSON.stringify({ name: x.name }) }).catch(() => {});
      openDesigns();
    });
    $("imp").onclick = () => $("file-import").click();
  }
  $("file-import").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const g = d.graph || d;
      if (!Array.isArray(g.nodes) || !Array.isArray(g.edges)) throw new Error("not a design file");
      const unknown = g.nodes.filter(n => !cat.components[n.type_id]).map(n => n.type_id);
      if (unknown.length) throw new Error("unknown components: " + [...new Set(unknown)].join(", "));
      send("load", g); graph = g; results = d.results || {}; saveResults(); $("design-name").value = g.name || f.name.replace(/\.json$/, ""); updateCoverage(); closeModal();
    } catch (err) { alert("Could not import: " + err.message); }
    e.target.value = "";
  };
  function download(name, text, type) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function openExport() {
    graph.name = $("design-name").value;
    const recipe = RLRecipe.build(graph, cat);
    const script = RLRecipe.trlScript(recipe);
    const val = RLAssistant.validate(graph, cat);
    const errs = val.issues.filter(i => i.severity === "error");
    const files = { "train_trl.py": script, "training-plan.json": JSON.stringify(recipe, null, 2), "design.json": JSON.stringify({ ...graph, results }, null, 2) };
    let tab = "train_trl.py";
    const render = () => {
      modal("Export code", `${errs.length ? `<p class="warnline">Validate still reports ${errs.length} error${errs.length > 1 ? "s" : ""}. The export below is incomplete until they are fixed.</p>` : ""}
        ${recipe.stages.length ? "" : '<p class="warnline">No trainer on the canvas, so the script has no training stage.</p>'}
        <div class="tabs">${Object.keys(files).map(f => `<button class="${f === tab ? "on" : ""}" data-tab="${f}">${f}</button>`).join("")}</div>
        <pre class="code hl">${RLHighlight.html(files[tab], tab)}</pre>
        <div class="sc-actions"><button class="primary" id="dl">Download ${tab}</button><button id="cp">Copy</button></div>
        <p class="dim">The script follows the TRL documentation (v1.20.0). Review dataset column names and any TODO before running.</p>`, true);
      $("modal-body").querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
      $("dl").onclick = () => download(tab, files[tab], tab.endsWith(".py") ? "text/x-python" : "application/json");
      $("cp").onclick = () => navigator.clipboard.writeText(files[tab]).then(() => banner("Copied.", 1500));
    };
    render();
  }


  // ------------------------------------------------------------ run + results
  const RESULTS_KEY = "rlc_results_v1";
  let results = {};               // node_id -> what the editor draws
  let runPoll = null, watchedRun = null;
  try { results = JSON.parse(localStorage.getItem(RESULTS_KEY) || "{}"); } catch (e) { results = {}; }
  const SKIP = new Set(["step", "stage", "node_id", "event", "time", "epoch", "total_flos", "train_runtime", "train_samples_per_second", "train_steps_per_second", "num_tokens", "step_time"]);
  const PRIMARY = { grpo: "reward", rloo: "reward", ppo: "reward", reinforce_pp: "reward", online_dpo: "reward", dpo: "rewards/margins", ipo: "rewards/margins", spin: "rewards/margins", modpo: "rewards/margins", soup: "loss",
    simpo: "rewards/margins", orpo: "rewards/margins", kto: "rewards/margins", sft: "loss", reward: "accuracy" };
  const ORDER = ["reward", "reward_std", "frac_reward_zero_std", "kl", "completions/mean_length", "entropy", "rewards/margins", "rewards/accuracies",
    "rewards/chosen", "rewards/rejected", "loss", "train_loss", "mean_token_accuracy", "accuracy", "grad_norm", "learning_rate"];

  function api(path, opts) {
    return fetch(path, { cache: "no-store", ...(opts || {}), headers: { "Content-Type": "application/json" } })
      .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.statusText); return j; });
  }
  function saveResults() { try { localStorage.setItem(RESULTS_KEY, JSON.stringify(results)); } catch (e) {} send("run_results", results); }

  // Turn metric rows into one summary per trainer node.
  function summarise(rows, runStatus, source) {
    const byNode = {};
    rows.forEach(r => { if (r.node_id) (byNode[r.node_id] ||= []).push(r); });
    const out = {};
    Object.entries(byNode).forEach(([nid, rs]) => {
      const node = (graph.nodes || []).find(n => n.id === nid);
      const method = node && cat.components[node.type_id] ? cat.components[node.type_id].method : null;
      const series = {};
      let step = null, started = false, ended = false;
      rs.forEach(r => {
        if (r.event === "start") started = true;
        if (r.event === "end") ended = true;
        if (r.step != null) step = Math.max(step || 0, r.step);
        Object.entries(r).forEach(([k, v]) => { if (!SKIP.has(k) && typeof v === "number" && Number.isFinite(v)) (series[k] ||= []).push([r.step || 0, v]); });
      });
      const keys = Object.keys(series).sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
      let pk = PRIMARY[method];
      if (!pk || !series[pk]) pk = keys.find(k => k !== "learning_rate" && k !== "grad_norm") || keys[0];
      const ps = series[pk] || [];
      const trend = ps.length > 1 ? Math.sign(ps[ps.length - 1][1] - ps[0][1]) : 0;
      const status = ended ? "finished" : (runStatus === "running" ? "running" : (runStatus === "imported" ? "imported" : (started ? (runStatus || "failed") : runStatus)));
      out[nid] = { status, step, keys, series, primary: { key: pk, value: ps.length ? ps[ps.length - 1][1] : null, trend }, alerts: alertsFor(series), source };
    });
    return out;
  }
  function alertsFor(s) {
    const a = [], last = (k) => (s[k] && s[k].length ? s[k][s[k].length - 1][1] : null), first = (k) => (s[k] && s[k].length ? s[k][0][1] : null);
    const z = last("frac_reward_zero_std");
    if (z != null && z > 0.5) a.push(`${Math.round(z * 100)}% of groups had the same reward for every answer, so they taught nothing. Filter prompts by difficulty or raise the temperature.`);
    const l0 = first("completions/mean_length"), l1 = last("completions/mean_length");
    if (l0 && l1 && l1 > 2 * l0) a.push(`Answers grew from ${Math.round(l0)} to ${Math.round(l1)} tokens on average. Check for length hacking.`);
    const kl = last("kl"); if (kl != null && kl > 10) a.push(`KL to the reference reached ${kl.toFixed(1)}. The policy is drifting far from where it started.`);
    Object.keys(s).forEach(k => { if (s[k].some(p => !Number.isFinite(p[1]))) a.push(`${k} became NaN or infinite.`); });
    const ch = s["rewards/chosen"]; const rj = s["rewards/rejected"];
    if (ch && ch.length > 2 && rj && ch[ch.length - 1][1] < ch[0][1] && rj[rj.length - 1][1] < rj[0][1]) a.push("Both chosen and rejected rewards are falling. The margin grows, but the model is getting less likely to write the good answer.");
    return a;
  }

  async function openRun() {
    graph.name = $("design-name").value;
    const recipe = RLRecipe.build(graph, cat);
    const val = RLAssistant.validate(graph, cat);
    const errs = val.issues.filter(i => i.severity === "error");
    let st = null;
    try { st = await api("api/status"); } catch (e) { st = null; }
    let html = "";
    if (!st) {
      html = `<div class="detail"><p>Running needs the local runner. Stop the plain web server and start the app with the runner instead, pointing it at a Python that has TRL installed. The README's "Run a training job" section has the exact command.</p>
        <p>You can still bring results from a run made elsewhere: import a <b>trainer_state.json</b> (written into every Hugging Face checkpoint folder) or the <b>metrics.jsonl</b> file the exported script writes.</p></div>
        <div class="sc-actions"><button class="primary" id="run-import">Import results…</button></div>`;
      modal("Run", html);
      $("run-import").onclick = () => $("file-results").click();
      return;
    }
    const pk = st.packages || {};
    const need = ["torch", "transformers", "trl", "datasets"];
    const missingPk = need.filter(k => !pk[k]);
    const pkHtml = Object.entries(pk).map(([k, v]) => `<span class="pk ${v ? "ok" : "no"}">${esc(k)} ${v ? esc(v) : "missing"}</span>`).join(" ");
    const usesMathVerify = /accuracy_reward/.test(RLRecipe.trlScript(recipe));
    let runs = [];
    try { runs = (await api("api/runs")).runs || []; } catch (e) {}
    const blockers = [];
    if (!recipe.stages.length) blockers.push("There is no trainer on the canvas.");
    if (errs.length) blockers.push(`Validate reports ${errs.length} error${errs.length > 1 ? "s" : ""}. Fix them first.`);
    if (missingPk.length) blockers.push(`The runner's Python is missing ${missingPk.join(", ")}.`);
    if (usesMathVerify && !pk.math_verify) blockers.push("The math answer reward needs the math-verify package in the runner's Python.");
    if ((st.active || []).length) blockers.push("Another run is still active. Stop it first.");
    html = `<div class="detail">
      <p>Runs the exported TRL script as a process on <b>this machine</b> with <span class="dim">${esc(st.python)}</span>.</p>
      <p>${pkHtml}</p>
      <p><label><input type="checkbox" id="opt-trial" checked> <b>Trial run</b>: a few steps on a small model to check the pipeline works end to end before you spend GPU time.</label></p>
      <div class="opt-grid" id="trial-opts">
        <label>Steps per stage <input id="opt-steps" type="number" min="1" value="5"></label>
        <label>Training rows <input id="opt-rows" type="number" min="1" value="32"></label>
        <label>Model for the trial <input id="opt-model" type="text" value="Qwen/Qwen2.5-0.5B-Instruct"></label>
      </div>
      <p class="dim" id="full-warn" hidden>A full run uses the models, data and settings on the canvas. On a laptop this can take hours or run out of memory.</p>
      <p><b>Stages:</b> ${recipe.stages.map((s, i) => `${i + 1}. ${esc(s.name)}`).join(", ") || "none"}</p>
      ${blockers.length ? `<p class="warnline">${blockers.map(esc).join("<br>")}</p>` : ""}
      </div>
      <div class="sc-actions"><button class="primary" id="run-start" ${blockers.length ? "disabled" : ""}>Start</button><button id="run-import">Import results…</button></div>
      ${runs.length ? `<h3>Recent runs</h3>${runs.slice(0, 6).map(r => `<div class="row"><span><b>${esc(r.name)}</b> <span class="dim">${esc(r.status)} · ${new Date(r.started_at * 1000).toLocaleString()}</span></span><span><button data-run="${esc(r.id)}">Show</button></span></div>`).join("")}` : ""}`;
    modal("Run", html, true);
    $("opt-trial").onchange = () => { $("trial-opts").hidden = !$("opt-trial").checked; $("full-warn").hidden = $("opt-trial").checked; };
    $("run-import").onclick = () => $("file-results").click();
    $("modal-body").querySelectorAll("[data-run]").forEach(b => b.onclick = () => watchRun(b.dataset.run));
    $("run-start").onclick = async () => {
      const trial = $("opt-trial").checked;
      if (!trial && !confirm("Start a FULL run on this machine with the canvas settings?")) return;
      try {
        const meta = await api("api/run", { method: "POST", body: JSON.stringify({
          name: graph.name, script: RLRecipe.trlScript(recipe), stages: recipe.stages.map((s, i) => ({ stage: i + 1, node_id: s.node_id, name: s.name })),
          options: { trial, max_steps: Number($("opt-steps").value), train_rows: Number($("opt-rows").value), model: $("opt-model").value } }) });
        recipe.stages.forEach(s => { results[s.node_id] = { status: "running", step: 0, keys: [], series: {}, primary: {}, alerts: [], source: "Run " + meta.id }; });
        saveResults();
        watchRun(meta.id);
      } catch (e) { alert("Could not start: " + e.message); }
    };
  }
  function watchRun(id) {
    watchedRun = id;
    clearInterval(runPoll);
    const tick = async () => {
      let r;
      try { r = await api("api/runs/" + id); } catch (e) { return; }
      const fresh = summarise(r.metrics || [], r.status, `Run ${r.id} (${r.options && r.options.RLC_SMOKE ? "trial" : "full"})`);
      (r.stages || []).forEach(s => { if (!fresh[s.node_id] && (graph.nodes || []).some(n => n.id === s.node_id)) fresh[s.node_id] = { status: r.status === "running" ? "waiting" : r.status, keys: [], series: {}, primary: {}, alerts: [], source: `Run ${r.id}` }; });
      Object.assign(results, fresh); saveResults();
      if (!$("modal").hidden && $("modal-title").textContent.startsWith("Run")) {
        modal(`Run ${r.status}: ${r.name}`, `<div class="detail"><p><b>Status:</b> ${esc(r.status)}${r.returncode != null ? ` (exit code ${r.returncode})` : ""}. Results are drawn under each trainer on the canvas while it runs.</p></div>
          <pre class="code log">${esc(r.log || "(no output yet)")}</pre>
          <div class="sc-actions">${r.status === "running" ? '<button id="run-stop">Stop</button>' : ""}<button id="run-close">Close</button></div>`, true);
        const lg = document.querySelector("pre.log"); if (lg) lg.scrollTop = lg.scrollHeight;
        const sb = $("run-stop"); if (sb) sb.onclick = () => api(`api/runs/${id}/stop`, { method: "POST", body: "{}" }).catch(e => alert(e.message));
        $("run-close").onclick = closeModal;
      }
      if (r.status !== "running") { clearInterval(runPoll); runPoll = null; banner(`Run ${esc(r.status)}: ${esc(r.name)}. Click a trainer to see its metrics.`, 6000); }
    };
    modal("Run starting…", '<p class="dim">Waiting for the first output…</p>', true);
    tick(); runPoll = setInterval(tick, 2000);
  }
  // Import: our metrics.jsonl, or a Hugging Face trainer_state.json.
  $("file-results").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    let rows = [];
    try {
      const txt = await f.text();
      if (f.name.endsWith(".jsonl")) rows = txt.split("\n").filter(Boolean).map(l => JSON.parse(l));
      else { const j = JSON.parse(txt); rows = (j.log_history || (Array.isArray(j) ? j : [])).map(r => ({ ...r })); }
    } catch (err) { alert("Could not read that file: " + err.message); return; }
    if (!rows.length) { alert("No metrics found in that file."); return; }
    const trainers = (graph.nodes || []).filter(n => cat.components[n.type_id] && cat.components[n.type_id].method);
    const known = rows.some(r => trainers.some(t => t.id === r.node_id));
    const apply = (nodeId) => {
      if (nodeId) rows.forEach(r => { r.node_id = nodeId; });
      rows.push({ node_id: nodeId || rows[0].node_id, event: "end", step: Math.max(...rows.map(r => r.step || 0)) });
      Object.assign(results, summarise(rows.filter(r => !nodeId ? trainers.some(t => t.id === r.node_id) : true), "imported", `Imported from ${f.name}`));
      saveResults(); closeModal(); banner(`Imported ${rows.length - 1} log rows from ${esc(f.name)}.`, 4000);
    };
    if (known) return apply(null);
    if (!trainers.length) { alert("Add the trainer these results belong to first."); return; }
    modal("Which trainer are these results from?", `<p>${esc(f.name)} has ${rows.length} log rows and does not say which part it belongs to.</p>
      ${trainers.map(t => `<div class="row"><span>${esc(t.label || cat.components[t.type_id].display_name)}</span><button data-t="${t.id}">Attach here</button></div>`).join("")}`);
    $("modal-body").querySelectorAll("[data-t]").forEach(b => b.onclick = () => apply(b.dataset.t));
  };


  // ------------------------------------------------------------ infrastructure view (EKS)
  const KIND_TXT = { job: "Kubernetes Job", indexedjob: "Indexed Job", rayjob: "KubeRay RayJob", deployment: "Deployment", storage: "S3", external: "outside the cluster" };
  function infraSvg(m) {
    const W = 1040, BW = 250, ext = m.nodes.filter(n => n.group === "external" || n.group === "aws");
    const fams = [...new Set(m.nodes.filter(n => n.group === "gpu").map(n => n.family || (m.pools[0] || {}).family || "g6e"))];
    const cpu = m.nodes.filter(n => n.group === "cpu");
    const pos = {}; let svg = "";
    const box = (n, x, y) => {
      const lines = (n.inside || []);
      const h = 46 + (lines.length ? 10 + lines.length * 15 : 0);
      pos[n.id] = { x, y, w: BW, h };
      const col = { job: "#34d399", indexedjob: "#34d399", rayjob: "#f472b6", deployment: "#38bdf8", storage: "#FF9900", external: "#94a3b8" }[n.kind] || "#94a3b8";
      svg += `<g><rect x="${x}" y="${y}" width="${BW}" height="${h}" rx="9" fill="#141c2e" stroke="${col}" stroke-width="1.5"/>
        <text x="${x + 12}" y="${y + 19}" class="ib-t">${esc(n.label)}</text><text x="${x + 12}" y="${y + 35}" class="ib-s">${esc(n.sub || "")}</text>
        ${lines.map((l, i) => `<text x="${x + 20}" y="${y + 56 + i * 15}" class="ib-i">• ${esc(l)}</text>`).join("")}</g>`;
      return h;
    };
    // left: outside the cluster
    let y = 50;
    svg += `<text x="20" y="32" class="ib-h">Outside the cluster</text>`;
    ext.forEach(n => { y += box(n, 20, y) + 18; });
    // cluster frame
    const cx = 330; let cy = 50;
    const frameTop = 20;
    fams.forEach(f => {
      const ws = m.nodes.filter(n => n.group === "gpu" && (n.family || fams[0]) === f);
      const top = cy; cy += 28;
      ws.forEach(n => { cy += box(n, cx + 20, cy) + 16; });
      svg = `<rect x="${cx}" y="${top}" width="${BW + 40}" height="${cy - top}" rx="12" fill="rgba(52,211,153,.05)" stroke="#34d399" stroke-dasharray="5 4"/>
        <text x="${cx + 14}" y="${top + 18}" class="ib-h">GPU node pool “gpu-${esc(f)}” (EKS Auto Mode)</text>` + svg;
      cy += 22;
    });
    if (cpu.length) {
      const top = cy; cy += 28;
      cpu.forEach(n => { cy += box(n, cx + 20, cy) + 16; });
      svg = `<rect x="${cx}" y="${top}" width="${BW + 40}" height="${cy - top}" rx="12" fill="rgba(56,189,248,.05)" stroke="#38bdf8" stroke-dasharray="5 4"/>
        <text x="${cx + 14}" y="${top + 18}" class="ib-h">CPU node pool “cpu”</text>` + svg;
      cy += 10;
    }
    svg = `<rect x="${cx - 14}" y="${frameTop}" width="${BW + 68}" height="${Math.max(cy, y) - frameTop + 4}" rx="16" fill="none" stroke="#FF9900" stroke-width="1.5"/>
      <text x="${cx}" y="${frameTop - 6}" class="ib-h" fill="#FF9900">Amazon EKS cluster · namespace rl-canvas</text>` + svg;
    // right: the relationships, as a numbered list column (keeps the drawing readable)
    const H = Math.max(cy, y) + 30;
    // lines: from the side facing the target, right angles
    let lines = "", k = 0;
    const seen = new Set();
    m.links.forEach(l => {
      const a = pos[l.from], b = pos[l.to]; if (!a || !b) return;
      const key = l.from + ">" + l.to + l.kind; if (seen.has(key)) return; seen.add(key); k++;
      const color = { data: "#94a3b8", sync: "#22d3ee", metric: "#4ade80" }[l.kind] || "#94a3b8";
      const dash = l.kind === "sync" ? "6 4" : (l.kind === "metric" ? "2 3" : "");
      let d;
      if (Math.abs(a.x - b.x) < 5) { // same column: go round on the right
        const x = a.x + a.w + 14 + (k % 5) * 6, y1 = a.y + a.h / 2, y2 = b.y + b.h / 2;
        d = `M${a.x + a.w},${y1} H${x} V${y2} H${b.x + b.w}`;
      } else {
        const L = a.x < b.x, x1 = L ? a.x + a.w : a.x, x2 = L ? b.x : b.x + b.w, y1 = a.y + 18 + (k % 3) * 8, y2 = b.y + 18 + (k % 3) * 8;
        const mx = (x1 + x2) / 2 + (k % 4) * 6 - 9;
        d = `M${x1},${y1} H${mx} V${y2} H${x2}`;
      }
      lines += `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.4" ${dash ? `stroke-dasharray="${dash}"` : ""} marker-end="url(#ia)"><title>${esc(l.label)}</title></path>`;
    });
    const legend = m.links.filter((l, i, arr) => arr.findIndex(x => x.from === l.from && x.to === l.to && x.kind === l.kind) === i)
      .map(l => `<div><span class="ib-k ${l.kind}"></span>${esc((m.nodes.find(n => n.id === l.from) || {}).label)} → ${esc((m.nodes.find(n => n.id === l.to) || {}).label)}: ${esc(l.label)}</div>`).join("");
    return `<div class="infra-wrap"><svg class="infra-svg" viewBox="0 0 ${Math.max(W - 360, cx + BW + 110)} ${H}" width="${Math.max(W - 360, cx + BW + 110)}" height="${H}">
      <defs><marker id="ia" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#94a3b8"/></marker></defs>
      ${lines}${svg}</svg><div class="infra-legend"><b>What flows where</b>${legend}</div></div>`;
  }
  // Review rows: actions first; the "Fine as is" rows fold into one line that opens on click.
  function reviewHtml(m) {
    const rows = (a, i) => `<div class="adv-row ${a.level}"><span class="adv-badge">${{ change: "Recommended", consider: "Consider", ok: "Fine as is" }[a.level]}</span><div class="adv-t"><b>${esc(a.title)}</b><div>${esc(a.why)}</div></div>
      ${a.action ? `<button class="primary" data-adv="${i}">${esc(a.label)}</button>` : ""}</div>`;
    const adv = (m.advice || []).map((a, i) => ({ a, i }));
    const act = adv.filter(x => x.a.level !== "ok"), ok = adv.filter(x => x.a.level === "ok");
    if (!adv.length) return "";
    return `<div class="adv"><div class="adv-h">Best-practice review: how to split each stage across pods</div>
      ${act.map(x => rows(x.a, x.i)).join("") || '<div class="dim">Nothing to change.</div>'}
      ${ok.length ? `<details class="adv-ok"><summary>${ok.length} ${ok.length > 1 ? "checks" : "check"} found nothing to change</summary>${ok.map(x => rows(x.a, x.i)).join("")}</details>` : ""}</div>`;
  }
  function wireReview(root, m) {
    root.querySelectorAll("[data-adv]").forEach(b => b.onclick = () => { const x = m.advice[Number(b.dataset.adv)]; if (x && x.action) { b.disabled = true; b.textContent = "Applying…"; send("set_slot", x.action); } });
  }
  function downloadKit(m) {
    const recipe = RLRecipe.build(graph, cat);
    const all = { ...m.files, "train_trl.py": RLRecipe.trlScript(recipe), "training-plan.json": JSON.stringify(recipe, null, 2) };
    const a = document.createElement("a"); a.href = URL.createObjectURL(makeZip(all)); a.download = (graph.name || "pipeline").replace(/[^\w.-]+/g, "-") + "-eks.zip"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  // ------------------------------------------------------------ Deploy: account, project, files
  // Account settings are yours (saved once, through serve.py, in ~/.rl-canvas); project settings
  // belong to one design (saved with it). Both only fill in deploy/config.env; tokens never leave
  // this computer's private settings file.
  const PROJECT_KEY = "rlc_project_settings_v1";
  let account = null, accountCheck = null;
  function projectSettingsAll() { try { return JSON.parse(localStorage.getItem(PROJECT_KEY) || "{}"); } catch (e) { return {}; } }
  function projectSettings(name) { return projectSettingsAll()[name] || {}; }
  function saveProjectSettings(name, ps) { const all = projectSettingsAll(); all[name] = ps; try { localStorage.setItem(PROJECT_KEY, JSON.stringify(all)); } catch (e) {} }
  function localAccount() { try { return JSON.parse(localStorage.getItem("rlc_account_v1") || "{}"); } catch (e) { return {}; } }
  async function loadAccount() {
    try { account = await api("/api/account"); account.server = true; }
    catch (e) { account = { ...localAccount(), profiles: [], secrets: {}, server: false }; }
    return account;
  }
  function settingsFor(name) {
    const a = account || localAccount();
    return { account: { profile: a.profile, region: a.region }, project: projectSettings(name) };
  }
  const slugName = (x) => String(x || "pipeline").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 36) || "pipeline";
  function suggestions(name, m) {
    const a = account || {}, acct = accountCheck && accountCheck.account, region = a.region || "us-west-2";
    // a short cluster name from the design name's first meaningful words, such as "rl-post-training-grpo"
    const words = slugName(name).split("-").filter(w => w && !["with", "the", "a", "an", "of", "and", "for", "to", "in", "on", "rl"].includes(w));
    let cluster = "rl"; for (const w of words) { if ((cluster + "-" + w).length > 28) break; cluster += "-" + w; }
    return { cluster, bucket: acct ? `rl-canvas-${acct}-${region}` : "", project_dir: m.needs.project ? m.needs.project.folder : "", trial_steps: 3, trial_rows: 16, k8s_version: "1.36", auto_teardown: true, max_hours: 8 };
  }
  // ------------------------------------------------------------ Deploy, step 4: test the deployment in layers
  // Layer 1 (the files) always runs. The others are offered only when this computer and account can run
  // them, and the person picks which. The report says which layers passed and which were skipped, so a
  // pass on kind or a CPU is never read as a pass on EKS.
  let testState = { feas: null, picked: new Set(), job: null, loading: false, teardown: true };
  function testPanelHtml(t) {
    if (!t.feas) return `<p class="lead">Checks what this computer and your AWS account can test…</p>`;
    if (t.feas.error) return `<p class="warnline">${esc(t.feas.error)}</p>`;
    const res = (t.job && t.job.results) || {};
    const badge = (id) => { const r = res[id]; if (r) return r.ok ? '<span class="tl ok">passed</span>' : '<span class="tl bad">found problems</span>';
      if (t.job && t.job.status === "done") return (id === "1" || t.job.chosen.includes(id)) ? '<span class="tl skip">not reached</span>' : '<span class="tl skip">skipped</span>';
      if (t.job && (id === "1" || t.job.chosen.includes(id))) return '<span class="tl run">waiting</span>'; return ""; };
    const row = (L) => `<div class="tlayer ${L.feasible ? "" : "off"}"><div class="tl-head">
        ${L.always ? '<input type="checkbox" checked disabled>' : `<input type="checkbox" data-layer="${L.id}" ${t.picked.has(L.id) ? "checked" : ""} ${L.feasible && !(t.job && t.job.status === "running") ? "" : "disabled"}>`}
        <b>Layer ${esc(L.id)}: ${esc(L.name)}</b> ${L.always ? '<span class="dim">always runs</span>' : ""} ${badge(L.id)}</div>
      <div class="tl-row"><span class="dim">Proves:</span> ${esc(L.proves)}</div>
      <div class="tl-row"><span class="dim">Cannot prove:</span> ${esc(L.cannot)}</div>
      <div class="tl-row dim">Cost: ${esc(L.cost)} · Time: ${esc(L.time)}</div>
      ${L.feasible ? "" : `<div class="tl-row warnline">Not available here. Missing: ${L.missing.map(esc).join("; ")}</div>`}
      ${res[L.id] && (res[L.id].problems || []).length ? `<ul class="tl-probs">${res[L.id].problems.slice(0, 20).map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${res[L.id] && (res[L.id].notes || []).length ? `<div class="tl-row dim">${res[L.id].notes.map(esc).join(" ")}</div>` : ""}
      ${res[L.id] && res[L.id].checked != null ? `<div class="tl-row dim">${res[L.id].checked} files checked.</div>` : ""}
      ${res[L.id] && res[L.id].accepted != null ? `<div class="tl-row dim">${res[L.id].accepted} files accepted by the API server.</div>` : ""}</div>`;
    const running = t.job && t.job.status === "running";
    return `<p class="lead">Test the deployment before a training run. Each layer proves some things and not others; a pass on kind or on this computer's CPU is not a pass on EKS. Layer 1 always runs; pick any others. Layers that cannot run here say what is missing.</p>
      ${t.feas.layers.map(row).join("")}
      ${t.picked.has("4") ? `<label class="dim"><input type="checkbox" id="tl-teardown" ${t.teardown ? "checked" : ""}> Delete the cluster after the trial</label>` : ""}
      <div class="sc-actions"><button class="primary" id="tl-run" ${running ? "disabled" : ""}>${running ? "Testing…" : "Run the test"}</button><button id="tl-recheck" ${running ? "disabled" : ""}>Check again what can run</button>${t.feas.layers.some(l => l.id === "2" && l.feasible) ? '<button id="tl-kindoff">Delete the kind cluster</button>' : ""}</div>
      ${t.job ? `<details ${running ? "open" : ""}><summary>Log</summary><pre class="code">${esc((t.job.log || []).join("\n"))}</pre></details>` : ""}
      ${t.job && t.job.error ? `<p class="warnline">${esc(t.job.error)}</p>` : ""}
      ${t.job && t.job.status === "done" ? `<p><b>Report:</b> ${["1", "2", "2b", "3", "4"].map(id => `layer ${id} ${res[id] ? (res[id].ok ? "passed" : "found problems") : (id === "1" || t.job.chosen.includes(id) ? "not reached" : "skipped")}`).join(", ")}.</p>` : ""}`;
  }
  function wireTestPanel(B, m, name, render) {
    const t = testState;
    const ps = { ...suggestions(name, m), ...projectSettings(name) };
    const ctx = { profile: (account || {}).profile, region: (account || {}).region, cluster: ps.cluster, agentic: !!m.files["agentic/agentic.json"] };
    const load = async () => { t.loading = true; try { t.feas = await api("/api/test/feasibility", { method: "POST", body: JSON.stringify(ctx) }); } catch (e) { t.feas = { error: e.message }; } t.loading = false; render(); };
    if (!t.feas && !t.loading) load();
    B.querySelectorAll("[data-layer]").forEach(c => c.onchange = () => { c.checked ? t.picked.add(c.dataset.layer) : t.picked.delete(c.dataset.layer); render(); });
    const td = $("tl-teardown"); if (td) td.onchange = () => { t.teardown = td.checked; };
    const re = $("tl-recheck"); if (re) re.onclick = () => { t.feas = null; render(); };
    const ko = $("tl-kindoff"); if (ko) ko.onclick = async () => { ko.disabled = true; const r = await api("/api/test/kind-cleanup", { method: "POST", body: "{}" }).catch(e => ({ ok: false })); banner(r.ok ? "The kind cluster is deleted." : "Could not delete the kind cluster.", 3000); };
    const run = $("tl-run"); if (run) run.onclick = async () => {
      if (t.picked.has("4") && !confirm("Layer 4 creates the cluster and a GPU machine in your AWS account and runs one training step. It costs money while it runs. Go ahead?")) return;
      const recipe = RLRecipe.build(graph, cat);
      const files = { ...m.files, "train_trl.py": RLRecipe.trlScript(recipe), "training-plan.json": JSON.stringify(recipe, null, 2) };
      const order = ["2", "2b", "3", "4"].filter(x => t.picked.has(x));
      let r; try { r = await api("/api/test/start", { method: "POST", body: JSON.stringify({ ...ctx, files, layers: order, teardown: t.teardown, needs: m.needs }) }); } catch (e) { banner("Could not start the test: " + e.message, 5000); return; }
      t.job = { id: r.id, status: "running", log: [], results: {}, chosen: order }; render();
      const poll = async () => { try { t.job = await api("/api/test/status?id=" + r.id); } catch (e) {} if ($("tl-run")) render(); if (t.job.status === "running") setTimeout(poll, 2500); };
      setTimeout(poll, 1500);
    };
  }
  async function openDeploy(firstTab, find) {
    graph.name = $("design-name").value;
    const name = graph.name || "Untitled";
    if (!account) await loadAccount();
    let section = firstTab && firstTab.includes("/") ? "files" : (firstTab || ((account.profile && projectSettings(name).cluster) ? "files" : "account"));
    let fileTab = firstTab && firstTab.includes("/") ? firstTab : null;
    let projectCheck = null;
    const render = () => {
      let m;
      try { m = RLInfra.build(graph, cat, settingsFor(name)); } catch (e) { alert("Could not build the deployment files: " + e.message); return; }
      const names = Object.keys(m.files), order = ["k8s/README.md", ...names.filter(n => n !== "k8s/README.md")];
      if (!fileTab || !m.files[fileTab]) fileTab = order[0];
      const sug = suggestions(name, m), ps = { ...sug, ...projectSettings(name) };
      const sec = (id, label) => `<button class="${section === id ? "on" : ""}" data-sec="${id}">${label}</button>`;
      let body = "";
      if (section === "account") {
        const a = account, profs = a.profiles || [];
        const checks = (accountCheck && accountCheck.profile === a.profile && accountCheck.region === a.region) ? accountCheck.checks : null;
        body = `<p class="lead">Your AWS account and tokens. Saved once for you${a.server ? ` in ${esc(a.folder)} (outside every project, never pushed)` : " in this browser (start the canvas with python3 serve.py to read your AWS profiles and check them)"}, and used by every design.</p>
          <div class="form-grid">
            <label>AWS profile</label><div>${profs.length ? `<select id="acc-profile">${profs.map(p => `<option value="${esc(p.name)}" ${p.name === a.profile ? "selected" : ""}>${esc(p.name)}${p.region ? " · " + esc(p.region) : ""} · ${esc(p.kind)}</option>`).join("")}</select>`
              : `<input id="acc-profile" value="${esc(a.profile || "default")}">`}<div class="dim">From your ~/.aws/config and ~/.aws/credentials. Only the names are read.</div></div>
            <label>Region</label><div><input id="acc-region" value="${esc(a.region || (profs.find(p => p.name === a.profile) || {}).region || "us-west-2")}"><div class="dim">Where the cluster, bucket and judges run.</div></div>
            <label>Hugging Face token</label><div><input id="acc-hf" type="password" placeholder="${a.secrets && a.secrets.HF_TOKEN ? "set: " + esc(a.secrets.HF_TOKEN) : "not set (only gated models need one)"}" autocomplete="off"><div class="dim">Stored only in a private file on this computer; never shown again, never in a download.</div></div>
          </div>
          <div class="sc-actions"><button class="primary" id="acc-save">Save and check</button></div>
          ${checks ? `<div class="checks">${checks.map(c => `<div class="chk ${c.ok ? "ok" : "bad"}">${c.ok ? "✓" : "!"} ${esc(c.text)}</div>`).join("")}</div>` : (a.server ? `<p class="dim">Press Save and check: the canvas signs in with the profile (read-only) and checks the GPU quota, the judge models and the base model.</p>` : "")}`;
      } else if (section === "project") {
        const exists = accountCheck && (accountCheck.clusters || []).includes(ps.cluster);
        const bExists = accountCheck && (accountCheck.buckets || []).includes(ps.bucket);
        body = `<p class="lead">Settings for “${esc(name)}”, saved with this design. Suggestions come from the design and your account; change anything.</p>
          <div class="form-grid">
            <label>Cluster name</label><div><input id="pj-cluster" value="${esc(ps.cluster)}"><div class="dim">${exists ? "A cluster with this name already exists in your account: setup.sh will reuse it." : "A new EKS Auto Mode cluster with this name."}</div></div>
            <label>S3 bucket</label><div><input id="pj-bucket" value="${esc(ps.bucket)}" placeholder="rl-canvas-<account>-<region>"><div class="dim">${!ps.bucket ? "Empty: setup.sh names it after your account and Region." : (bExists ? "This bucket exists: results are added to it." : "setup.sh creates it, private and encrypted.")}</div></div>
            <label>Project folder</label><div><input id="pj-dir" value="${esc(ps.project_dir)}" placeholder="${m.needs.project ? "" : "no Project Code part on the canvas"}"><div class="dim">Packed and uploaded to S3 for every job.</div></div>
            <label>Trial run</label><div><input id="pj-steps" type="number" min="1" value="${esc(ps.trial_steps)}" style="width:80px"> steps, <input id="pj-rows" type="number" min="1" value="${esc(ps.trial_rows)}" style="width:80px"> rows<div class="dim">How small the first, wiring-check run is.</div></div>
            <label>Kubernetes</label><div><input id="pj-k8s" value="${esc(ps.k8s_version)}" style="width:80px"></div>
            <label>Shut down</label><div><label><input type="checkbox" id="pj-auto" ${ps.auto_teardown === false ? "" : "checked"}> Delete everything when the full run ends</label><div class="dim">run.sh copies the results to your computer, then runs teardown.sh. The S3 bucket with your results is kept. Needs this computer awake until the run ends.</div>
              <div style="margin-top:6px">Safety timer: delete the cluster after <input id="pj-hours" type="number" min="0" step="0.5" value="${esc(ps.max_hours == null ? 8 : ps.max_hours)}" style="width:70px"> hours</div><div class="dim">A scheduled job in your AWS account runs teardown.sh at that time, even when this computer is off or a run is stuck. Counted from the end of setup.sh. 0 turns it off.</div></div>
          </div>
          <div class="sc-actions"><button class="primary" id="pj-save">Save</button><button id="pj-check">Check the project folder</button></div>
          ${projectCheck ? `<div class="checks">${!projectCheck.exists ? `<div class="chk bad">! ${esc(projectCheck.folder)} does not exist.</div>` :
            `<div class="chk ok">✓ ${esc(projectCheck.folder)}${projectCheck.git ? `: git commit ${esc(projectCheck.git.head)}${projectCheck.git.uncommitted ? `, ${projectCheck.git.uncommitted} uncommitted change(s): only committed files are uploaded` : ", nothing uncommitted"}` : " (not a git repository: the whole folder is packed)"}</div>
             <div class="chk">${projectCheck.data_files.length} data file(s): ${projectCheck.data_files.slice(0, 12).map(f => esc(f.path)).join(", ")}${projectCheck.data_files.length > 12 ? "…" : ""}</div>`}</div>` : ""}
          <h3>Training data in this design</h3>
          ${m.needs.datasets.length ? m.needs.datasets.map((d, k) => `<div class="row"><span><b>${esc(d.part)}</b> <span class="dim">${esc(d.path)}</span></span><button data-preview="${k}">View the data</button></div>`).join("") : '<p class="dim">No dataset part on the canvas.</p>'}`;
      } else if (section === "test") {
        body = testPanelHtml(testState);
      } else {
        body = `<p class="lead">Everything needed to run this pipeline on an EKS Auto Mode cluster, filled in from your account and project settings. Download all, then run setup, a trial, the full run and teardown (README.md says how).</p>
          ${m.warnings.length ? `<p class="warnline">${m.warnings.map(esc).join("<br>")}</p>` : ""}
          ${reviewHtml(m)}
          <div class="tabs wrap">${order.map(t => `<button class="${t === fileTab ? "on" : ""}" data-tab="${esc(t)}">${esc(t.replace(/^k8s\//, ""))}</button>`).join("")}</div>
          <pre class="code hl">${RLHighlight.html(m.files[fileTab], fileTab)}</pre>
          <div class="sc-actions"><button class="primary" id="inf-zip">Download all (zip)</button><button id="inf-one">Download ${esc(fileTab.replace(/^k8s\//, ""))}</button><button id="inf-copy">Copy</button>
            <button id="inf-view">See the architecture</button></div>`;
      }
      modal("Deploy on Amazon EKS", `<div class="tabs dep-secs">${sec("account", "1 · Account setup")}${sec("project", "2 · Project settings")}${sec("files", "3 · Files and download")}${sec("test", "4 · Test before you pay")}</div>${body}`, true);
      const B = $("modal-body");
      B.querySelectorAll("[data-sec]").forEach(b => b.onclick = () => { section = b.dataset.sec; render(); });
      if (section === "account") {
        const prof = $("acc-profile");
        if (prof.tagName === "SELECT") prof.onchange = () => { const p = account.profiles.find(x => x.name === prof.value); if (p && p.region) $("acc-region").value = p.region; };
        $("acc-save").onclick = async () => {
          const body = { profile: prof.value.trim(), region: $("acc-region").value.trim() };
          const hf = $("acc-hf").value.trim(); if (hf) body.secrets = { HF_TOKEN: hf };
          $("acc-save").disabled = true; $("acc-save").textContent = "Checking…";
          if (account.server) {
            try { account = { ...(await api("/api/account", { method: "POST", body: JSON.stringify(body) })), server: true }; } catch (e) { alert(e.message); }
            try { accountCheck = await api("/api/account/check", { method: "POST", body: JSON.stringify({ ...body, need_vcpu: m.needs.vcpu, judges: m.needs.bedrock ? m.needs.judges : [], base_models: m.needs.baseModels }) }); }
            catch (e) { accountCheck = { profile: body.profile, region: body.region, checks: [{ ok: false, text: e.message }] }; }
          } else { localStorage.setItem("rlc_account_v1", JSON.stringify(body)); Object.assign(account, body); }
          render();
        };
      } else if (section === "project") {
        const read = () => ({ cluster: $("pj-cluster").value.trim(), bucket: $("pj-bucket").value.trim(), project_dir: $("pj-dir").value.trim(),
          trial_steps: Number($("pj-steps").value) || 3, trial_rows: Number($("pj-rows").value) || 16, k8s_version: $("pj-k8s").value.trim() || "1.36",
          auto_teardown: $("pj-auto").checked, max_hours: $("pj-hours").value === "" ? 8 : Number($("pj-hours").value) });
        $("pj-save").onclick = () => { saveProjectSettings(name, read()); banner("Project settings saved with this design.", 2500); render(); };
        $("pj-check").onclick = async () => { saveProjectSettings(name, read()); try { projectCheck = await api("/api/project/check", { method: "POST", body: JSON.stringify({ folder: read().project_dir }) }); } catch (e) { projectCheck = { exists: false, folder: e.message }; } render(); };
        B.querySelectorAll("[data-preview]").forEach(b => b.onclick = () => openDataViewer(m.needs.datasets[Number(b.dataset.preview)], read().project_dir));
      } else if (section === "test") {
        wireTestPanel(B, m, name, render);
      } else {
        B.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { fileTab = b.dataset.tab; find = null; render(); });
        // Opened from a link on the canvas: scroll to the line it points to and mark it.
        if (find && m.files[fileTab]) {
          const pre = B.querySelector("pre.code.hl"), at = m.files[fileTab].split("\n").findIndex(l => l.includes(find));
          if (pre && at >= 0) {
            const lh = parseFloat(getComputedStyle(pre).lineHeight) || 18, top = parseFloat(getComputedStyle(pre).paddingTop) || 0;
            const band = document.createElement("div"); band.className = "code-mark"; band.style.top = (top + at * lh) + "px"; band.style.height = lh + "px";
            pre.style.position = "relative"; pre.appendChild(band);
            pre.scrollTop = Math.max(0, top + at * lh - pre.clientHeight / 3);
          }
        }
        wireReview(B, m);
        $("inf-zip").onclick = () => downloadKit(m);
        $("inf-one").onclick = () => download(fileTab.split("/").pop(), m.files[fileTab], "text/plain");
        $("inf-copy").onclick = () => navigator.clipboard.writeText(m.files[fileTab]).then(() => banner("Copied.", 1500));
        $("inf-view").onclick = () => { closeModal(); setView("infra"); };
      }
    };
    render();
  }
  // ------------------------------------------------------------ data viewer (a large window over everything)
  async function openDataViewer(ds, folder) {
    let page = 0, q = "", hidden = new Set(), data = null, picked = null;
    const PER = 25;
    let el = $("data-viewer");
    if (!el) { el = document.createElement("div"); el.id = "data-viewer"; el.className = "dv"; document.body.appendChild(el); }
    el.hidden = false;
    const close = () => { el.hidden = true; };
    const cell = (v) => { const t = typeof v === "string" ? v : JSON.stringify(v); return esc(t.length > 140 ? t.slice(0, 138) + "…" : t); };
    const isChat = (v) => Array.isArray(v) && v.length && v.every(x => x && typeof x === "object" && "role" in x && "content" in x);
    const full = (v) => isChat(v) ? `<div class="dv-chat">${v.map(x => `<div class="dv-msg ${esc(x.role)}"><div class="dv-role">${esc(x.role)}</div><div class="dv-text">${esc(String(x.content))}</div></div>`).join("")}</div>`
      : Array.isArray(v) ? `<ol class="dv-list">${v.map(x => `<li>${esc(typeof x === "string" ? x : JSON.stringify(x, null, 1))}</li>`).join("")}</ol>`
      : typeof v === "object" && v ? `<pre class="dv-pre">${esc(JSON.stringify(v, null, 2))}</pre>` : `<div class="dv-text">${esc(String(v))}</div>`;
    const sd = ds.seed;
    const load = async () => {
      el.innerHTML = `<div class="dv-card"><div class="dv-head"><b>${esc(ds.part)}</b> <span class="dim">${esc(ds.path)}</span><button class="x" id="dv-x">×</button></div><p class="dim" style="padding:16px">Loading…</p></div>`;
      $("dv-x").onclick = close;
      if (sd) {   // a seed dataset: its sample file in this repo, read in the browser
        try {
          const all = await seedSample(sd), hit = q ? all.filter(r => JSON.stringify(r).toLowerCase().includes(q.toLowerCase())) : all;
          data = { source: "seed", path: ds.path, total: all.length, matched: hit.length, offset: page * PER, rows: hit.slice(page * PER, page * PER + PER) };
        } catch (e) { data = { error: e.message }; }
        return draw();
      }
      try { data = await api("/api/data/preview", { method: "POST", body: JSON.stringify({ folder, path: ds.path, offset: page * PER, limit: PER, q }) }); }
      catch (e) { data = { error: e.message }; }
      draw();
    };
    // The dataset's card: what it is, its license and role, what each column means, how to get it all.
    const cardHtml = () => !sd ? '<p class="dim">Click a row to read it in full. Chat messages are shown as a conversation.</p>' : `
      <div class="dv-seed"><span class="dv-role ${esc(sd.role)}">${esc(ROLE_SAY[sd.role] || sd.role)}</span> <span class="dim">${esc(sd.license)}${sd.rows_total ? " · " + Number(sd.rows_total).toLocaleString() + " rows in the full split" : ""}</span>
      <p>${esc(sd.what)}</p><p>${esc(sd.why)}</p>
      ${sd.caution ? `<p class="warnline">${esc(sd.caution)}</p>` : ""}
      ${sd.columns ? `<div class="dv-key">Columns</div><ul>${Object.entries(sd.columns).map(([k, v]) => `<li><b>${esc(k)}</b>: ${esc(v)}</li>`).join("")}</ul>` : ""}
      ${sd.sample ? `<p class="dim">This window shows ${sd.sample_rows} rows copied on ${esc(sd.sample_taken)} from four places in the split${sd.trimmed_at ? `; text longer than ${sd.trimmed_at} characters is cut` : ""}. Click a row to read it in full.</p>` : `<p class="dim">${esc(sd.no_copy_reason || "")}</p>`}
      <p class="dim">${sd.kind === "gym" ? `Source: ${esc(sd.repo)}. Set the Gym part's name to ${esc(sd.id)} and Deploy builds its containers.` : `Full dataset: ${sd.hf ? `huggingface.co/datasets/${esc(sd.hf)}` : esc(sd.repo || "")}, revision ${esc(String(sd.revision || "").slice(0, 10))}. In the repo folder: python3 seed-data/download.py ${esc(sd.id)}`}</p>
      <button class="primary" id="dv-ask">Ask the tutor about this dataset</button></div>`;
    const draw = () => {
      if (data.error) { el.querySelector(".dv-card").innerHTML += `<p class="warnline" style="margin:16px">${esc(data.error)}</p>`; return; }
      const cols = [...new Set(data.rows.flatMap(r => Object.keys(r)))];
      const shown = cols.filter(c => !hidden.has(c));
      const total = q ? data.matched : data.total;
      el.innerHTML = `<div class="dv-card">
        <div class="dv-head"><b>${esc(ds.part)}</b> <span class="dim">${esc(data.source === "hub" ? "Hugging Face Hub: " + ds.path : data.source === "seed" ? "Sample kept in this repo, from " + ds.path : data.path)} · ${total} rows${q ? " match" : ""}</span>
          <input id="dv-q" placeholder="Search the rows" value="${esc(q)}"><button class="x" id="dv-x" title="Close">×</button></div>
        <div class="dv-cols">Columns: ${cols.map(c => `<label><input type="checkbox" data-col="${esc(c)}" ${hidden.has(c) ? "" : "checked"}> ${esc(c)}</label>`).join("")}</div>
        <div class="dv-body"><div class="dv-table"><table><thead><tr><th>#</th>${shown.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead>
          <tbody>${data.rows.map((r, k) => `<tr data-row="${k}" class="${picked === k ? "on" : ""}"><td>${data.offset + k + 1}</td>${shown.map(c => `<td><div class="clip">${r[c] === undefined ? "" : cell(r[c])}</div></td>`).join("")}</tr>`).join("")}</tbody></table></div>
          <div class="dv-detail">${picked == null ? cardHtml()
            : (sd ? '<button id="dv-ask-row">Ask the tutor about this row</button> <button id="dv-card">Back to the dataset</button>' : "") + Object.entries(data.rows[picked]).map(([k, v]) => `<div class="dv-field"><div class="dv-key">${esc(k)}${sd && sd.columns && sd.columns[k] ? ` <span class="dim">· ${esc(sd.columns[k])}</span>` : ""}</div>${full(v)}</div>`).join("")}</div></div>
        <div class="dv-foot"><button id="dv-prev" ${page ? "" : "disabled"}>‹ Previous</button><span>Rows ${data.offset + 1}–${data.offset + data.rows.length} of ${total}</span><button id="dv-next" ${data.offset + data.rows.length < total ? "" : "disabled"}>Next ›</button></div></div>`;
      $("dv-x").onclick = close;
      if ($("dv-ask")) $("dv-ask").onclick = () => { close(); askSeed(sd); };
      if ($("dv-ask-row")) $("dv-ask-row").onclick = () => { close(); askSeed(sd, null, data.rows[picked]); };
      if ($("dv-card")) $("dv-card").onclick = () => { picked = null; draw(); };
      $("dv-q").onkeydown = (e) => { if (e.key === "Enter") { q = e.target.value.trim(); page = 0; picked = null; load(); } };
      el.querySelectorAll("[data-col]").forEach(c => c.onchange = () => { c.checked ? hidden.delete(c.dataset.col) : hidden.add(c.dataset.col); draw(); });
      el.querySelectorAll("[data-row]").forEach(r => r.onclick = () => { picked = Number(r.dataset.row); draw(); });
      $("dv-prev").onclick = () => { page--; picked = null; load(); };
      $("dv-next").onclick = () => { page++; picked = null; load(); };
    };
    el.onmousedown = (e) => { if (e.target === el) close(); };
    load();
  }
  // The Infrastructure view: the architecture of this pipeline drawn full size in the canvas area.
  let infraOn = false;
  // The Infrastructure side panel: fold it away with the arrow, or drag its edge to resize it. Both are remembered.
  (function sidePanel() {
    const view = $("infra-view"), side = $("iv-side"), grip = $("iv-grip"), tog = $("iv-toggle"); if (!view || !side || !grip || !tog) return;
    const KEY = "rlc_iv_side";
    let st = {}; try { st = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) {}
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };
    const apply = () => {
      view.classList.toggle("iv-folded", !!st.folded);
      tog.textContent = st.folded ? "‹" : "›"; tog.title = st.folded ? "Show the panel" : "Hide the panel";
      if (st.width) { side.style.width = st.width + "px"; side.style.flex = `0 0 ${st.width}px`; }
    };
    tog.onclick = (e) => { e.stopPropagation(); st.folded = !st.folded; save(); apply(); };
    grip.addEventListener("mousedown", (e) => {
      if (e.target === tog || st.folded) return;
      e.preventDefault();
      const x0 = e.clientX, w0 = side.getBoundingClientRect().width;
      const frame = $("infra-editor"); if (frame) frame.style.pointerEvents = "none";   // keep the drag when the pointer passes over the canvas
      const mv = (ev) => { st.width = Math.round(Math.min(Math.max(220, w0 + (x0 - ev.clientX)), window.innerWidth * 0.6)); apply(); };
      const up = () => { if (frame) frame.style.pointerEvents = ""; window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); save(); };
      window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
    });
    apply();
  })();
  function setView(v) {
    if (v === "infra" && !infraOn) { send("request_graph", "infra"); return; }   // the graph reply calls showInfra()
    infraOn = v === "infra";
    $("editor").hidden = infraOn; $("infra-view").hidden = !infraOn;
    document.querySelectorAll("#view-switch [data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === (infraOn ? "infra" : "pipeline")));
    if (infraOn) drawInfraView();
  }
  function showInfra() { infraOn = true; $("editor").hidden = true; $("infra-view").hidden = false;
    document.querySelectorAll("#view-switch [data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === "infra")); drawInfraView(); }
  // The Infrastructure view is a second canvas (the editor in layout mode): the parts come from
  // the pipeline, and what you arrange there is kept per design (browser and design file).
  const INFRA_LAYOUT = "rlc_infra_layout_v1";
  const infraFrame = $("infra-editor");
  let infraReady = false, infraDoc = null, infraKey = "";
  function infraLayouts() { try { return JSON.parse(localStorage.getItem(INFRA_LAYOUT) || "{}"); } catch (e) { return {}; } }
  function saveInfraLayout(name, lay) { const all = infraLayouts(); if (lay) all[name] = lay; else delete all[name]; try { localStorage.setItem(INFRA_LAYOUT, JSON.stringify(all)); } catch (e) {} }
  function infraSend(command, payload) { if (infraReady) infraFrame.contentWindow.postMessage({ command, payload }, "*"); }
  window.addEventListener("message", (e) => {
    if (e.source !== infraFrame.contentWindow) return;
    const m = e.data || {};
    if (m.type === "ready") { infraReady = true; if (infraDoc) infraSend("load", infraDoc); }
    if (m.type === "graph_changed" && m.graph && infraKey) saveInfraLayout(infraKey, RLInfraDiagram.layoutOf(m.graph));
    if (m.type === "reset_layout" && infraKey) { saveInfraLayout(infraKey, null); drawInfraView(); }
    // Auto-layout: place the parts again for the shortest lines, keep the colours and labels you set.
    if (m.type === "auto_layout" && infraKey) {
      const lay = infraLayouts()[infraKey] || { nodes: {}, edges: {}, groups: {} };
      Object.values(lay.nodes || {}).forEach(n => { delete n.x; delete n.y; });
      Object.values(lay.edges || {}).forEach(e => { delete e.waypoints; delete e.waypoint; delete e.user_routed;
        ["source", "target"].forEach(k => { if (e[k]) { delete e[k].side; delete e[k].side_user; delete e[k].along; } }); });
      saveInfraLayout(infraKey, lay); drawInfraView();
    }
    if (m.type === "open_file" && m.file) openDeploy(m.file, m.find);
    if (m.type === "connection_opened") { $("iv-side").querySelectorAll(".iv-row").forEach(r => r.classList.toggle("on", r.dataset.edge === m.id)); const on = $("iv-side").querySelector(".iv-row.on"); if (on) on.scrollIntoView({ block: "nearest" }); }
  });
  function drawInfraView() {
    graph.name = $("design-name").value;
    infraKey = graph.name || "Untitled pipeline";
    let m;
    try { m = RLInfra.build(graph, cat, settingsFor(infraKey)); } catch (e) { $("iv-side").innerHTML = `<p class="warnline">Could not draw the infrastructure: ${esc(e.message)}</p>`; return; }
    infraDoc = RLInfraDiagram.toCanvas(m, infraLayouts()[infraKey]);
    if (!infraFrame.src) infraFrame.src = "editor/index.html?mode=layout&v=146";
    else infraSend("load", infraDoc);
    $("iv-side").innerHTML = `<h3>Infrastructure on Amazon EKS</h3>
        <p class="dim">How “${esc(graph.name || "this pipeline")}” runs on an EKS Auto Mode cluster. The parts and lines come from the pipeline: change them in the Pipeline view. Here you arrange them: move parts and boxes, drag lines to reroute them, click anything to change its colour or label. Click a part to see what runs inside it.</p>
        ${m.warnings.length ? `<p class="warnline">${m.warnings.map(esc).join("<br>")}</p>` : ""}
        ${reviewHtml(m)}
        <div class="sc-actions"><button class="primary" id="iv-deploy">Deploy: scripts and download</button></div>
        <h4 style="margin:14px 0 4px">Numbered connections</h4>
        <div class="iv-legend">${infraDoc.legend.map(x => `<div class="iv-row" data-edge="${esc(x.id)}" data-from="${esc(x.from)}" data-to="${esc(x.to)}" data-label="${esc(x.label)}" title="Click to light up this connection"><span class="id-k" style="border-color:${x.color};border-top-style:${x.pattern === "solid" ? "solid" : x.pattern}"></span><b>${x.n}</b> ${esc(x.fromName)} → ${esc(x.toName)}: ${esc(x.label)}${x.hidden ? ' <span class="iv-hidden" title="Not drawn on the diagram: it reaches every pod. Click to light it up.">not drawn</span>' : ""}</div>`).join("")}</div>`;
    wireReview($("iv-side"), m);
    $("iv-deploy").onclick = () => openDeploy();
    $("iv-side").querySelectorAll(".iv-row").forEach(r => r.onclick = () => {
      $("iv-side").querySelectorAll(".iv-row.on").forEach(x => x.classList.remove("on")); r.classList.add("on");
      infraSend("highlight", { label: r.dataset.label, edges: [r.dataset.edge], chains: [[r.dataset.from, r.dataset.to]] });
    });
  }

  // Minimal zip writer (stored, no compression) so "Download all" needs no library.
  function makeZip(files) {
    const enc = new TextEncoder(), crcT = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
    const crc = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const parts = [], central = []; let off = 0;
    const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    Object.entries(files).forEach(([name, text]) => {
      const nb = enc.encode(name), db = enc.encode(text), c = crc(db);
      const local = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(db.length), ...u32(db.length), ...u16(nb.length), ...u16(0)]);
      parts.push(local, nb, db);
      central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(db.length), ...u32(db.length), ...u16(nb.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nb);
      off += local.length + nb.length + db.length;
    });
    const cs = central.reduce((a, b) => a + b.length, 0);
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(Object.keys(files).length), ...u16(Object.keys(files).length), ...u32(cs), ...u32(off), ...u16(0)]);
    return new Blob([...parts, ...central, end], { type: "application/zip" });
  }


  // ------------------------------------------------------------ ask a question
  function showAnswer(question) {
    const res = RLAssistant.ask(question, concepts, cat);
    const c = res.concepts[0];
    const iconRow = (id, why) => { const ct = cat.components[id]; if (!ct) return "";
      return `<div class="ask-icon"><img src="icons/${id}.svg" alt=""><div class="ai-t"><b>${esc(ct.display_name)}</b><div class="dim">${esc(why || ct.description)}</div>
        <div class="dim">In the <span style="color:${(groups.find(g => g.name === ct.category) || {}).color || "#94a3b8"}">${esc(ct.category)}</span> palette.</div></div>
        <div class="ai-b"><button data-learn="${id}">Learn</button><button data-find="${id}">Find in palette</button><button class="primary" data-add="${id}">＋ Add</button></div></div>`; };
    if (!c) {
      const icons = res.icons.length ? res.icons : [];
      const goal = RLAssistant.resolveGoal(question, paths);
      modal("Ask: " + question, `<div class="lesson-x">
        <p>There is no prepared explanation for this question yet.${icons.length ? " These icons match words in it:" : ""}</p>
        ${icons.map(id => iconRow(id)).join("")}
        ${goal ? `<p>The closest guided build is <b>${esc(goal.title)}</b>. <a href="#" id="ask-goal">Build it step by step</a>.</p>` : ""}
        <p class="dim">Questions it can answer now: ${concepts.map(x => `<a href="#" data-q="${esc(x.title)}">${esc(x.title)}</a>`).join(" · ")}</p></div>`, true);
      wireAnswer(null);
      const ag = $("ask-goal"); if (ag) ag.onclick = (e) => { e.preventDefault(); closeModal(); send("guide", goal); };
      return;
    }
    const parts = c.parts || {};
    let formula = "";
    if ((c.tex || []).length && window.katex) { try { formula = RLLesson.renderFormula(katex, c).join(""); } catch (e) { formula = ""; } }
    const chips = (c.order || []).filter(id => parts[id]).map(id => `<button class="piece-chip" data-piece="${id}" style="border-color:${parts[id].color}"><span class="pc-sym">${RLLesson.pieceTex(katex, parts[id])}</span><span class="pc-name">${esc(parts[id].name)}</span></button>`).join("");
    const scen = c.scenario && scenarios.find(s => s.id === c.scenario);
    const canBuild = c.path || scen;
    const sec = (n, t, col) => `<div class="ls-sec"><span class="ls-num" style="background:${col}">${n}</span>${t}</div>`;
    let n = 0;
    modal(c.title, `<div class="lesson-x">
      ${sec(++n, "The short answer", "#38bdf8")}<p class="ls-plain">${RLLesson.renderWords(c.answer, parts)}</p>
      ${formula ? `${sec(++n, "The formula", "#FF9900")}<div class="ls-formula">${formula}</div><div class="piece-chips">${chips}</div><div class="piece-box" id="piece-box"></div>` : ""}
      ${c.example ? `${sec(++n, "Worked example", "#34d399")}<p>${RLLesson.renderWords(c.example, parts)}</p>` : ""}
      ${sec(++n, "Icons to drop for this", "#a78bfa")}<div class="ask-icons">${c.icons.map(i => iconRow(i.type_id, i.why)).join("")}</div>
      ${c.icons.some(i => graph.nodes.some(x => x.type_id === i.type_id)) ? `<p><a href="#" class="ch-show" id="ask-glow">✨ Show it on my canvas</a> <span class="dim">lights up the parts of “${esc(c.title)}” that your canvas already has</span></p>` : ""}
      ${sec(++n, "Learn it on the canvas", "#f472b6")}<ol>${(c.try || []).map(t => `<li>${esc(t)}</li>`).join("")}</ol>
      ${canBuild ? `<div class="sc-actions"><button class="primary" id="ask-guide">Build it with me, step by step</button><button id="ask-demo">▶ Watch it build itself</button><button id="ask-drop">Drop it all at once</button></div>` : ""}
      ${(c.related || []).length ? `<p><b>Next to learn:</b> ${c.related.map(r => { const x = concepts.find(k => k.id === r); return x ? `<a href="#" data-q="${esc(x.title)}">${esc(x.title)}</a>` : ""; }).join(" · ")}</p>` : ""}
      ${c.source ? `<p class="dim"><b>Source:</b> ${esc(c.source)}</p>` : ""}
      </div>`, true);
    wireAnswer(c);
    const run = (act) => {
      closeModal();
      if (scen) return runScenario(scen.id, act);
      const startOn = (fn) => { if (graph.nodes.length && !confirm("Build this next to what is already on the canvas? (Cancel clears the canvas first.)")) { send("clear"); graph = { nodes: [], edges: [] }; } setTimeout(fn, 120); };
      if (act === "drop") return startOn(() => send("drop_pattern", c.path.pattern));
      if (act === "demo") return startOn(() => send("guide", { ...c.path, autoplay: true }));
      startOn(() => send("guide", c.path));
    };
    if (canBuild) { $("ask-guide").onclick = () => run("guide"); $("ask-demo").onclick = () => run("demo"); $("ask-drop").onclick = () => run("drop"); }
    { const g = $("ask-glow"); if (g) g.onclick = (e) => { e.preventDefault(); highlightOnCanvas({ label: c.title, types: c.icons.map(i => i.type_id), connect: true }); }; }
  }
  function wireAnswer(c) {
    const body = $("modal-body");
    body.querySelectorAll("[data-learn]").forEach(b => b.onclick = () => showLesson(b.dataset.learn));
    body.querySelectorAll("[data-find]").forEach(b => b.onclick = () => { closeModal(); send("locate", b.dataset.find); });
    body.querySelectorAll("[data-add]").forEach(b => b.onclick = () => { send("add_part", b.dataset.add); b.textContent = "✓ Added"; b.disabled = true; });
    body.querySelectorAll("[data-q]").forEach(a => a.onclick = (e) => { e.preventDefault(); $("ask-input").value = a.dataset.q; showAnswer(a.dataset.q); });
    if (!c) return;
    const parts = c.parts || {};
    const focus = (pid) => {
      const p = parts[pid]; if (!p) return;
      body.querySelectorAll(".fp, .fw, .piece-chip").forEach(el => el.classList.remove("on"));
      body.querySelectorAll(`.fp-${pid}, .piece-chip[data-piece="${pid}"]`).forEach(el => el.classList.add("on"));
      const f = body.querySelector(".ls-formula"); if (f) f.classList.add("focus");
      const box = $("piece-box");
      if (box) box.innerHTML = `<div class="pb-sym" style="border-color:${p.color}">${RLLesson.pieceTex(katex, p)}</div><div class="pb-text"><div class="pb-name" style="color:${p.color}">${esc(p.name)}</div>
        ${p.say ? `<div class="pb-say">🔊 Say it: <b>${esc(p.say)}</b></div>` : ""}<div class="pb-what">${esc(p.what || "")}</div></div>`;
    };
    body.querySelectorAll(".fp, .fw, .piece-chip").forEach(el => el.addEventListener("click", (e) => {
      const pid = el.dataset.piece || [...el.classList].find(x => x.startsWith("fp-")).slice(3); e.stopPropagation(); focus(pid);
    }));
  }
  $("ask-form").onsubmit = async (e) => {
    e.preventDefault(); const q = $("ask-input").value.trim(); if (!q) return;
    let st = null; try { st = await api("api/status"); } catch (err) {}
    if (st && st.chat && st.chat.available) { $("ask-input").value = ""; openChat(true); sendChat(q); }
    else showAnswer(q);  // no chat server: show the prepared answer instead
  };


  // ------------------------------------------------------------ tutor chat
  const CHAT_KEY = "rlc_chat_v1";
  let chatLog = [], chatRefs = {}, chatBusy = false, chatWaiters = [];
  try { const c = JSON.parse(localStorage.getItem(CHAT_KEY) || "null"); if (c) { chatLog = c.log || []; chatRefs = c.refs || {}; } } catch (e) {}
  const saveChat = () => { try { localStorage.setItem(CHAT_KEY, JSON.stringify({ log: chatLog.slice(-80), refs: chatRefs })); } catch (e) {} };
  function chatHtml(msg, i) {
    if (msg.role === "user") return `<div class="ch-msg user"><div class="ch-b">${esc(msg.shown || msg.text)}</div></div>`
      + ((msg.links || []).length ? `<div class="ch-links">${msg.links.map(l => `<a href="#" data-concept="${esc(l.id)}">📘 Prepared lesson: ${esc(l.title)}</a>`).join("")}</div>` : "");
    if (msg.role === "note") return `<div class="ch-note">${msg.ok === false ? "⚠ " : "✓ "}${esc(msg.text)}</div>`;
    if (msg.role === "error") return `<div class="ch-note err">${esc(msg.text)}</div>`;
    const { body, actions } = RLChat.parseReply(msg.text);
    const files = (msg.reads || []).filter(x => !x.startsWith("search ")), readLine = (msg.reads || []).length ? `<div class="ch-reads" title="${esc(files.join(", ") || "searched the files")}">📂 Checked against your design's generated files${files.length ? ` (${files.length} read)` : ""}</div>` : "";
    return `<div class="ch-msg bot"><div class="ch-b">${readLine}${RLChat.renderBody(body, cat, window.katex, "icons", { onCanvas: new Set(graph.nodes.map(n => n.type_id)), slots: chatSlots() })}</div>
      ${actions.length ? `<div class="ch-acts">${actions.map((a, k) => `<button class="${a.type === "ask" ? "ch-ask" : (k === 0 ? "primary" : "")}" data-msg="${i}" data-act="${k}" ${msg.done && msg.done.includes(k) ? "disabled" : ""}>${a.type === "ask" ? "💬 " : ""}${msg.done && msg.done.includes(k) ? "✓ " : ""}${esc(a.label || a.text || a.type)}</button>`).join("")}
        ${actions.filter(a => ["add", "connect", "set", "slot"].includes(a.type)).length > 1 ? `<button class="ghost" data-msg="${i}" data-act="all">Do all</button>` : ""}</div>` : ""}</div>`;
  }
  // Every piece inside a box on the canvas, by the label the box shows, so chat can link to it.
  function chatSlots() {
    const out = [];
    (graph.nodes || []).forEach(n => {
      if (!n.container || !n.container.rl) return;
      let sl = []; try { sl = RLAssistant.boxSlots(graph, cat, n); } catch (e) { return; }
      const box = (cat.components[n.type_id] || {}).display_name || n.type_id;
      sl.forEach(x => { const ct = cat.components[x.type_id]; if (ct) out.push({ node: n.id, ref: x.ref, type_id: x.type_id, label: ct.display_name, box: `the ${box} box` }); });
    });
    return out;
  }
  function drawChat() {
    const log = $("ch-log");
    log.innerHTML = chatLog.length ? chatLog.map(chatHtml).join("") + (chatBusy ? '<div class="ch-msg bot"><div class="ch-b dim">Thinking…</div></div>' : "")
      : `<div class="ch-empty"><p>Talk with the tutor while you build. It sees your canvas, explains ideas step by step, and suggests changes as buttons. Nothing changes until you click.</p>
         <p>Try:</p>${["Teach me GRPO by building it with me", "What is the advantage function? Show me on the canvas", "How did chain-of-thought emerge in DeepSeek-R1?", "Review my design: what is wrong with it?"].map(q => `<button class="ch-try">${esc(q)}</button>`).join("")}</div>`;
    log.scrollTop = log.scrollHeight;
    log.querySelectorAll(".ch-try").forEach(b => b.onclick = () => { $("ch-input").value = b.textContent; $("ch-form").requestSubmit(); });
    log.querySelectorAll(".ch-chip").forEach(c => {
      c.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", JSON.stringify({ type: c.dataset.part, composite: false })));
      // On the canvas: light it up with the lines to its neighbours. Not on it: open its lesson.
      c.onclick = (e) => {
        const id = c.dataset.part;
        if (c.dataset.slot && !e.target.classList.contains("ch-chip-l")) {
          if (infraOn) setView("pipeline");
          log.querySelectorAll(".ch-show.on, .ch-chip.on").forEach(x => x.classList.remove("on")); c.classList.add("on");
          return send("highlight", { label: c.textContent.replace("📘", "").trim(), chains: [[c.dataset.slot]] });
        }
        if (e.target.classList.contains("ch-chip-l") || !graph.nodes.some(n => n.type_id === id)) return showLesson(id);
        if (infraOn) setView("pipeline");
        log.querySelectorAll(".ch-show.on, .ch-chip.on").forEach(x => x.classList.remove("on")); c.classList.add("on");
        send("highlight", { label: (cat.components[id] || {}).display_name || "", types: [id], neighbors: true });
      };
    });
    log.querySelectorAll("[data-act]").forEach(b => b.onclick = () => runChatActions(Number(b.dataset.msg), b.dataset.act));
    log.querySelectorAll("[data-concept]").forEach(a => a.onclick = (e) => { e.preventDefault(); const c = concepts.find(x => x.id === a.dataset.concept); if (c) showAnswer(c.title); });
    log.querySelectorAll(".ch-show").forEach(a => a.onclick = (e) => {
      e.preventDefault();
      let sh; try { sh = JSON.parse(a.dataset.show); } catch (err) { return; }
      if (infraOn) setView("pipeline");
      log.querySelectorAll(".ch-show.on").forEach(x => x.classList.remove("on")); a.classList.add("on");
      send("highlight", sh);
    });
  }
  function freshGraph() { return new Promise(res => { chatWaiters.push(res); send("request_graph", "chat"); setTimeout(() => res(graph), 800); }); }
  async function runChatActions(i, which) {
    const msg = chatLog[i]; if (!msg) return;
    const { actions } = RLChat.parseReply(msg.text);
    const idx = which === "all" ? actions.map((_, k) => k).filter(k => !(msg.done || []).includes(k) && ["add", "connect", "set", "slot"].includes(actions[k].type)) : [Number(which)];
    const todo = idx.map(k => actions[k]).filter(Boolean);
    msg.done = [...(msg.done || []), ...idx];
    const canvasActs = todo.filter(a => ["add", "connect", "set", "slot", "select", "delete", "layout"].includes(a.type));
    for (const a of todo) {
      if (a.type === "lesson" && cat.components[a.part]) showLesson(a.part);
      if (a.type === "validate") send("request_validate_ui");
      if (a.type === "build") {
        const c = a.concept && concepts.find(x => x.id === a.concept), sc = a.scenario && scenarios.find(x => x.id === a.scenario);
        const mode = a.mode || "guide";
        if (sc) runScenario(sc.id, mode);
        else if (c && c.path) send(mode === "drop" ? "drop_pattern" : "guide", mode === "drop" ? c.path.pattern : { ...c.path, autoplay: mode === "demo" });
        else if (c && c.scenario) runScenario(c.scenario, mode);
      }
    }
    if (canvasActs.length) send("chat_actions", { actions: canvasActs, refs: chatRefs });
    saveChat(); drawChat();
    const follow = todo.find(a => a.type === "ask" && a.text);
    if (follow) sendChat(follow.text);
  }
  async function sendChat(text, extraRef) {
    if (chatBusy) return;
    let st;
    try { st = await api("api/status"); } catch (e) { st = null; }
    if (!st || !st.chat || !st.chat.available) {
      chatLog.push({ role: "error", text: !st ? "The chat needs the app's own server. In Terminal, in the rl-post-training-canvas folder, run: python3 serve.py --aws-profile YOUR_PROFILE, then reload this page from the address it prints." : "The chat needs boto3 in the Python that runs serve.py (pip install boto3)." });
      drawChat(); return;
    }
    $("ch-model").textContent = st.chat.model.replace(/^us\.anthropic\./, "");
    const g = await freshGraph();
    const found = RLAssistant.ask(text, concepts, cat).concepts.slice(0, 2);
    const ref = [extraRef, ...found.map(c => `Prepared lesson "${c.title}" (concept ${c.id}): ${c.answer}${c.example ? " Example: " + c.example : ""}`)].filter(Boolean).join("\n");
    chatLog.push({ role: "user", shown: text, links: found.map(c => ({ id: c.id, title: c.title })),
      text: `${text}\n\n[${RLChat.snapshot(g, cat, RLAssistant)}]${ref ? `\n[Reference you may draw on, explain it in your own words and chat:\n${ref}]` : ""}` });
    chatBusy = true; drawChat();
    try {
      const msgs = chatLog.filter(m => m.role === "user" || m.role === "assistant").map(m => ({ role: m.role, text: m.text }));
      const r = await api("api/chat", { method: "POST", body: JSON.stringify({ catalog: chatCatalog(), messages: msgs, files: chatFiles() }) });
      const seen = [...new Set((r.reads || []).flatMap(x => x.tool === "read_file" ? [x.input.path] : x.tool === "search_files" ? [`search "${x.input.text}"`] : []))];
      chatLog.push({ role: "assistant", text: r.text || "(no answer)", reads: seen });
    } catch (e) { chatLog.push({ role: "error", text: e.message }); }
    chatBusy = false; saveChat(); drawChat();
  }
  // Every file the Deploy and Export code buttons would produce for the canvas as it is now, so the
  // tutor reads them (through its file tools) instead of guessing. Token values are blanked first.
  function chatFiles() {
    const files = {};
    try {
      const name = $("design-name").value || graph.name || "Untitled";
      const m = RLInfra.build(graph, cat, settingsFor(name)), recipe = RLRecipe.build(graph, cat);
      Object.assign(files, m.files, { "train_trl.py": RLRecipe.trlScript(recipe), "training-plan.json": JSON.stringify(recipe, null, 2) });
    } catch (e) { files["(could not build)"] = "The deploy files could not be built for this canvas: " + e.message; }
    Object.keys(files).forEach(k => { files[k] = String(files[k]).replace(/^(\s*[A-Z0-9_]*(?:TOKEN|SECRET|API_KEY|PASSWORD)[A-Z0-9_]*\s*[=:]\s*)(?!"?REPLACE_ME|"?\$|$)\S.*$/gim, "$1(hidden)"); });
    return files;
  }
  let _catText = null;
  const chatCatalog = () => (_catText ||= RLChat.catalogText(cat, scenarios, concepts)
    + "\n\n### Seed datasets (real public datasets; suggest them by title when a data part needs one; a test set is never trained on)\n"
    + (cat.seeds || []).map(d => `- ${d.title} (${d.hf || d.repo}; ${d.role}; ${d.license}): fits ${(d.icons || []).join("|")}. ${d.why}`).join("\n"));
  function openChat(on) {
    const c = $("chat"); c.hidden = on === false ? true : (on === true ? false : !c.hidden);
    document.body.classList.toggle("chat-open", !c.hidden);
    if (!c.hidden) { drawChat(); $("ch-input").focus(); }
  }
  $("btn-chat").onclick = () => openChat();
  $("ch-close").onclick = () => openChat(false);
  $("ch-new").onclick = () => { if (chatLog.length && !confirm("Start a new conversation? This one is cleared.")) return; chatLog = []; chatRefs = {}; saveChat(); drawChat(); };
  $("ch-form").onsubmit = (e) => { e.preventDefault(); const t = $("ch-input").value.trim(); if (!t) return; $("ch-input").value = ""; sendChat(t); };
  $("ch-input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("ch-form").requestSubmit(); } });

  // ------------------------------------------------------------ welcome / help
  // A link such as ?scenario=rl_at_scale (from the designs page) opens that recipe or pattern instead of the welcome.
  const LINKED = new URLSearchParams(location.search).get("scenario");
  (function openLinked(tries) {
    if (!LINKED) return;
    if (scenarios.length && editorReady) { if (scenarios.some(x => x.id === LINKED)) showScenarioDetail(LINKED); return; }
    if (tries < 100) setTimeout(() => openLinked(tries + 1), 150);
  })(0);
  function showWelcome() {
    if (LINKED) return;
    modal("Welcome to the RL Post-Training Canvas", `<div class="detail">
      <p>Build an SFT, RLHF, DPO, GRPO or KTO pipeline by dragging parts from the palettes on the left and wiring them together. A part only connects to parts that can feed it: drag from a port and the valid targets light up green.</p>
      <p>The strip above the canvas shows which pipeline stages you have. Red dashed parts are missing a required input; the red number says how many. <b>What's missing</b>, <b>Validate</b> and <b>Explain my design</b> in the canvas toolbar check the wiring and the hyperparameters.</p>
      <p>Not sure where to start?</p></div>
      <div class="sc-actions"><button class="primary" id="w-demo">▶ Watch the GRPO demo</button><button id="w-sc">Browse all scenarios</button><button id="w-wz">Which method fits my data?</button><button class="ghost" id="w-x">Start from an empty canvas</button></div>`);
    $("w-demo").onclick = () => runScenario("grpo_rlvr", "demo");
    $("w-sc").onclick = showScenarios; $("w-wz").onclick = openWizard; $("w-x").onclick = closeModal;
  }
  function showHelp() {
    modal("How to use the canvas", `<div class="detail"><ul>
      <li><b>Palettes:</b> RL parts are grouped by role (data, models, reward signals, rollouts, trainers, regularisers, evaluation, frameworks, deploy). The general AI building blocks from the original canvas are below them, collapsed.</li>
      <li><b>Patterns:</b> the first palette. Dragging one drops a complete, wired pipeline in a labelled box.</li>
      <li><b>Connecting:</b> drag from a port to a port. Hover a port to see what it carries. An invalid connection is refused with the reason.</li>
      <li><b>After dropping a part</b>, parts it can connect to turn green and a panel offers one-click connections.</li>
      <li><b>Hyperparameters:</b> select a part. Each field says whether its default is the TRL default or a typical starting point, and warns outside the usual range.</li>
      <li><b>Learn:</b> the Learn button on a palette item opens its lesson: how it works, the math, pitfalls, papers.</li>
      <li><b>Saving:</b> the design autosaves in this browser. Save names it; Open lists saved designs and imports files.</li>
      <li><b>Ask:</b> type a question in the box at the top, such as “what is the advantage function?” or “how did chain-of-thought emerge in DeepSeek-R1?”. The answer explains it, shows the formula with clickable pieces, lists the icons to drop, and can build the example on the canvas with you step by step.</li>
      <li><b>Pipeline | Infrastructure</b> (next to the design name): Infrastructure draws how this pipeline runs on Amazon EKS Auto Mode, full size in the canvas area: one GPU job per training stage, the S3 bucket, the node pools, vLLM servers, evaluation and serving. Zoom, move boxes, reroute lines, change colours and export it as SVG or PNG.</li>
      <li><b>Deploy:</b> the scripts and manifests that create the cluster, run the pipeline and delete everything again, coloured like an editor, with Download all (zip).</li>
      <li><b>Save / Open:</b> designs are saved as files on your computer (in .rl-canvas/designs in your home folder) when the canvas runs through python3 serve.py, so they open from any address and survive restarts; the browser keeps a copy too.</li>
      <li><b>Export code:</b> a TRL starting script, a framework-neutral training plan (training-plan.json), and the design file.</li>
      <li><b>Delete:</b> click a part or a line to select it, then press Delete or Backspace, or use the red Delete button at the top of the Properties panel. Shift + drag selects several parts. To delete a whole pipeline box, click its title tab (or "Select its box" on any part inside) and press Delete: the box goes with all its parts and lines. Undo brings it back.</li>
      <li><b>Move and zoom:</b> drag empty space or scroll to move around; pinch, or hold Ctrl/⌘ and scroll, to zoom; Fit shows everything.</li>
      <li><b>Undo / Redo:</b> the toolbar buttons, or ⌘Z and ⇧⌘Z (Ctrl+Z and Ctrl+Y).</li>
      <li><b>Run:</b> when the app was started with the included runner, starts the exported script on this machine. A trial run checks the pipeline in a few steps on a small model. Results appear under each trainer; click it for every metric. Run also imports results from a run made elsewhere.</li></ul></div>`);
  }

  // ------------------------------------------------------------ top bar
  $("btn-scenarios").onclick = showScenarios;
  $("btn-wizard").onclick = openWizard;
  $("btn-new").onclick = () => { if (graph.nodes.length && !confirm("Start a new, empty design? Unsaved changes stay only in the autosave until you edit the new one.")) return; send("clear"); $("design-name").value = "Untitled pipeline"; graph = { nodes: [], edges: [] }; results = {}; saveResults(); updateCoverage(); };
  $("btn-open").onclick = openDesigns;
  // Design documents: a logical design (the pipeline) and a physical design (how it runs on EKS),
  // written as print-ready pages in a new window; Print > Save as PDF makes the PDF.
  const pause = (ms) => new Promise(r => setTimeout(r, ms));
  async function waitUntil(ok, ms) { const t0 = Date.now(); while (!ok() && Date.now() - t0 < ms) await pause(100); return ok(); }
  const infraAllowed = () => !$("view-switch").hidden;
  async function designDocHtml(kind) {
    const g = await freshGraph(); graph = g; graph.name = $("design-name").value || "Untitled pipeline";
    const name = graph.name, was = infraOn, appName = document.title;
    // the ready-made design this one came from, when its parts are (nearly) the same: its purpose heads the documents
    let scenario = null;
    try { const comps = await (await fetch("data/composites.json")).json(), mine = new Set((graph.nodes || []).map(x => x.type_id));
      const fit = (sc) => { const c = comps[sc.pattern]; if (!c) return 0; const t = new Set(c.nodes.map(x => x.type_id)); const both = [...t].filter(x => mine.has(x)).length; return both / new Set([...t, ...mine]).size; };
      const best = scenarios.map(sc => [sc, fit(sc)]).sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] >= 0.8) scenario = best[0]; } catch (e) {}
    const getJson = (f) => fetch("data/" + f).then(r => r.ok ? r.json() : null).catch(() => null);
    const [achAll, dataExamples, examples, whyAll] = await Promise.all([getJson("achieves.json"), getJson("data_examples.json"), getJson("agentic_examples.json"), getJson("why_rl.json")]);
    // The datasets this design really uses, with three sample rows each, for the documents' summaries.
    // A part uses a dataset when its dataset, source or name setting equals the dataset's value.
    const dataUsed = [];
    for (const n of graph.nodes || []) {
      const ct = cat.components[n.type_id] || {}, key = ["dataset", "source", "name"].find(k => (ct.params || []).some(p => p.key === k));
      if (!key) continue;
      const pdef = ct.params.find(p => p.key === key), cur = String((n.params || {})[key] ?? pdef.default ?? "");
      const sd = (cat.seeds || []).find(x => (x.icons || []).includes(n.type_id) && [x.value, x.hf, x.id].includes(cur));
      if (!sd || dataUsed.some(x => x.sd.id === sd.id)) continue;
      let rows = []; try { rows = (await seedSample(sd)).slice(0, 3); } catch (e) {}
      dataUsed.push({ part: n.label || ct.display_name, sd, rows });
    }
    let agenticCfg = null; try { const mm = RLInfra.build(graph, cat, settingsFor(name)); agenticCfg = mm.files["agentic/agentic.json"] ? JSON.parse(mm.files["agentic/agentic.json"]) : null; } catch (e) {}
    const extra = { agenticCfg, scenario, experiment: scenario ? experiments[scenario.id] : null, achieves: scenario && achAll ? achAll[scenario.id] : "", whyRl: scenario && whyAll ? whyAll[scenario.id] : null, dataExamples, dataUsed, lessons, path: scenario ? paths.find(x => x.id === scenario.id) || null : null, examples: (graph.nodes || []).some(x => x.type_id === "harbor_runner") ? examples : null };
    let html;
    if (kind === "physical") {
      if (!infraOn) showInfra(); else drawInfraView();
      await waitUntil(() => infraReady, 10000); await pause(1500);
      const m = RLInfra.build(graph, cat, settingsFor(name));
      const doc = RLInfraDiagram.toCanvas(m, infraLayouts()[name]);
      html = RLDocs.physical({ m, doc, name, app: appName, ...extra, snap: await RLDocs.snapshot(infraFrame.contentWindow) });
    } else {
      if (infraOn) setView("pipeline");
      await pause(600);
      html = RLDocs.logical({ graph, cat, A: RLAssistant, name, app: appName, ...extra, snap: await RLDocs.snapshot(frame.contentWindow) });
    }
    if (was !== infraOn) { if (was) showInfra(); else setView("pipeline"); }
    return html;
  }
  window.RLDesignDocHtml = designDocHtml;
  async function openDesignDoc(kind) {
    closeModal();
    const w = window.open("", "_blank");
    if (!w) { alert("The browser blocked the new window. Allow pop-ups for this page and try again."); return; }
    w.document.write("<p style='font:14px -apple-system,sans-serif;padding:30px'>Writing the design document…</p>");
    let html;
    try { html = await designDocHtml(kind); } catch (e) { w.document.body.innerHTML = `<p style="padding:30px">Could not write the document: ${esc(e.message)}</p>`; return; }
    w.document.open(); w.document.write(html.replace("</body>", `<script>setTimeout(function(){print()},500)<\/script></body>`)); w.document.close();
  }
  $("btn-docs").onclick = () => modal("Design documents (PDF)", `<p>Each document opens in a new window with its diagram, tables and settings, and the print dialog opens. Choose <b>Save as PDF</b> there.</p>
    <div class="sc-actions"><button class="primary" id="doc-logical">Logical design</button>${infraAllowed() ? ` <button class="primary" id="doc-physical">Physical design</button>` : ""}</div>
    <p class="dim"><b>Logical design:</b> the pipeline, every part with its settings, every connection, coverage and checks.${infraAllowed() ? "<br><b>Physical design:</b> how it runs on Amazon EKS: AWS services, node pools, machines, pods and containers, every numbered connection, and the kit's configuration files." : ""}</p>`);
  document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest("#doc-logical, #doc-physical"); if (t) openDesignDoc(t.id === "doc-logical" ? "logical" : "physical"); });
  $("btn-save").onclick = saveDesign;
  $("btn-export").onclick = () => { send("request_graph", "export"); };
  $("btn-run").onclick = openRun;
  $("btn-infra").onclick = () => { send("request_graph", "deploy"); };
  document.querySelectorAll("#view-switch [data-view]").forEach(b => b.onclick = () => setView(b.dataset.view));
  $("btn-help").onclick = showHelp;
  $("btn-fix").onclick = () => send("missing", RLAssistant.analyzeMissing(graph, cat));
  // Renaming a design carries its Infrastructure arrangement and project settings over to the new name,
  // so naming an "Untitled pipeline" and pressing Save keeps everything you arranged.
  $("design-name").onchange = () => {
    const prev = graph.name || "Untitled pipeline", next = ($("design-name").value || "Untitled pipeline").trim();
    if (prev !== next) {
      const lay = infraLayouts()[prev]; if (lay && !infraLayouts()[next]) saveInfraLayout(next, lay);
      const ps = projectSettingsAll()[prev]; if (ps && !projectSettingsAll()[next]) saveProjectSettings(next, ps);
    }
    graph.name = next; infraKey = next; try { localStorage.setItem(AUTOSAVE, JSON.stringify(graph)); } catch (e) {}
  };

  loadData().then(() => { updateCoverage(); if (editorReady) updateCoverage(); }).catch(err => { document.body.insertAdjacentHTML("afterbegin", `<div class="fatal">Could not load the catalog: ${esc(err)}. Serve this folder over HTTP (see README).</div>`); });
})();
