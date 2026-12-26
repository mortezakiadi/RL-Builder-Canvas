/* RL Post-Training Canvas — tutor chat.
 * Builds the catalog text the model gets once per conversation, a snapshot of the
 * canvas for every message, and turns the model's reply into chips, formulas and
 * action buttons. The model never changes the canvas itself: the person clicks.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLChat = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // The catalog the tutor may use: RL parts in full, general parts by name, plus scenarios and concepts.
  function catalogText(cat, scenarios, concepts) {
    const lines = [];
    const fmtPort = (p) => `${p.name}:${p.port_type}${p.direction === "in" && p.required ? (p.required === true ? "*" : `*(when ${p.required.param}${p.required.op}${p.required.value})`) : ""}`;
    lines.push("Port types connect only where allowed: " + Object.entries(cat.allow).map(([o, ins]) => `${o}->${ins.join("|")}`).join("; "));
    lines.push("Inputs marked * are required. in_addons takes frameworks, GPUs, sweeps and regularisers.");
    const byGroup = {};
    Object.values(cat.components).filter(c => !c.internal).forEach(c => { (byGroup[c.category] ||= []).push(c); });
    Object.entries(byGroup).forEach(([g, list]) => {
      const rl = list.some(c => !c.general);
      lines.push(`\n### ${g}`);
      list.forEach(c => {
        if (rl) {
          const ins = (c.ports || []).filter(p => p.direction === "in").map(fmtPort).join(", ");
          const outs = (c.ports || []).filter(p => p.direction === "out").map(fmtPort).join(", ");
          const params = (c.params || []).map(p => `${p.key} "${p.label || p.key}"=${JSON.stringify(p.default)}${p.src === "trl" ? "(TRL)" : ""}`).join(", ");
          lines.push(`- ${c.id} "${c.display_name}": ${c.description} | in: ${ins || "-"} | out: ${outs || "-"}${params ? ` | params: ${params}` : ""}`);
        } else lines.push(`- ${c.id} "${c.display_name}"`);
      });
    });
    const boxes = Object.entries(cat.containers || {}).filter(([, v]) => v.rl && Object.keys(v.port_slots || {}).length);
    lines.push("\n### Trainer boxes (what one training job holds; open with ▸)");
    boxes.forEach(([id, v]) => lines.push(`- ${id}: ` + v.children.map(ch => `${ch.ref}=${ch.type_id}(${ch.role}${ch.allowed.length > 1 ? `; may swap to ${ch.allowed.filter(a => a !== ch.type_id).join("|")}` : ""}${ch.active_when ? `; only when ${ch.active_when.param}${ch.active_when.op}${ch.active_when.value}` : ""})`).join(", ")));
    // The pieces that live only inside boxes, with every setting the Properties panel shows for them.
    const inner = Object.values(cat.components).filter(c => c.internal && (c.params || []).length);
    if (inner.length) {
      lines.push("\n### Pieces inside boxes and their settings (shown in Properties when the part is selected)");
      inner.forEach(c => lines.push(`- ${c.id} "${c.display_name}": ${c.description} | settings: ` + c.params.map(p => `"${p.label || p.key}" (key ${p.key}, default ${JSON.stringify(p.default)}${p.options ? `, options ${p.options.map(o => JSON.stringify(o)).join("/")}` : ""}${p.hint ? `; ${p.hint}` : ""}${p.explain ? `; meaning: ${Object.entries(p.explain).map(([k, v]) => `${k}: ${v}`).join(" ")}` : ""})`).join("; ")));
    }
    lines.push("\n### Scenarios (build: {scenario: id})");
    scenarios.forEach(s => lines.push(`- ${s.id}: ${s.title}. ${s.when}`));
    lines.push("\n### Concepts with a prepared answer and build (build: {concept: id})");
    concepts.forEach(c => lines.push(`- ${c.id}: ${c.title}${c.path ? "" : (c.scenario ? ` (uses scenario ${c.scenario})` : "")}`));
    return lines.join("\n");
  }

  // What is on the canvas now, compact enough to send with every message.
  function snapshot(graph, cat, A) {
    const nodes = graph.nodes || [], edges = graph.edges || [];
    if (!nodes.length) return "Canvas: empty.";
    const name = (n) => n.label || (cat.components[n.type_id] || {}).display_name || n.type_id;
    const out = ["Canvas parts:"];
    nodes.forEach(n => {
      const ct = cat.components[n.type_id] || {};
      const changed = Object.entries(n.params || {}).filter(([k, val]) => { const p = (ct.params || []).find(x => x.key === k); return p && p.default !== val; });
      let line = `- ${n.id} ${n.type_id} "${name(n)}"`;
      if (changed.length) line += ` params changed: ${changed.map(([k, val]) => `${k}=${JSON.stringify(val)}`).join(", ")}`;
      if (n.container && n.container.rl && A) {
        const sl = A.boxSlots(graph, cat, n);
        // The labels the person sees in the open box, with the slot name for links and actions.
        const title = ((cat.containers || {})[n.type_id] || {}).title || "box";
        const setOf = (s) => { const ps = (cat.components[s.type_id] || {}).params || []; return ps.length ? `, settings: ${ps.map(p => `"${p.label || p.key}"=${JSON.stringify((s.params || {})[p.key] !== undefined ? s.params[p.key] : p.default)}`).join(", ")}` : ""; };
        if (sl.length) line += ` box ${n.container.expanded ? "open" : "closed"}, titled "${title}", shows: ${sl.map(s => `"${(cat.components[s.type_id] || {}).display_name || s.type_id}" (slot ${s.ref}${s.active ? "" : ", off"}${setOf(s)})`).join(", ")}`;
      }
      out.push(line);
    });
    const sel = (graph.selected || []).map(id => nodes.find(n => n.id === id)).filter(Boolean);
    if (sel.length) out.push(`The Properties panel on the right now shows: ${sel.map(n => `${n.id} "${name(n)}"`).join(", ")}, with its settings and, for a part with a box, every piece in the box with its settings as listed above.`);
    out.push("Connections:");
    edges.forEach(e => {
      const s = nodes.find(n => n.id === e.source.node), t = nodes.find(n => n.id === e.target.node);
      if (s && t) out.push(`- ${s.id}.${e.source.port} -> ${t.id}.${e.target.port}`);
    });
    if (A) {
      const val = A.validate(graph, cat), cov = A.coverage(graph, cat);
      out.push(`Coverage ${cov.score}% (${cov.family}); stages missing: ${cov.stages.filter(x => x.status === "missing").map(x => x.label).join(", ") || "none"}.`);
      if (val.issues.length) out.push("Validate says: " + val.issues.slice(0, 8).map(i => `[${i.severity}${i.node_id ? " " + i.node_id : ""}] ${i.message}`).join(" "));
    }
    return out.join("\n");
  }

  // Pull the actions block out of a reply.
  function parseReply(text) {
    let actions = [], body = String(text || "");
    const m = body.match(/```actions\s*([\s\S]*?)```/);
    if (m) {
      body = body.replace(m[0], "").trim();
      try { const a = JSON.parse(m[1]); if (Array.isArray(a)) actions = a.slice(0, 6); } catch (e) { actions = []; }
    }
    return { body, actions };
  }

  // Lower-case display name -> part id, plus the name without its bracket ("gym" for
  // "Gym (environment)") when no other part shares it.
  let _names = null;
  function partNames(cat) {
    if (_names && _names.cat === cat) return _names.map;
    const full = {}, base = {};
    Object.values(cat.components || {}).forEach(c => {
      const f = String(c.display_name || "").toLowerCase(), b = f.replace(/\s*\(.*\)\s*$/, "");
      if (f) full[f] = c.id;
      if (b && b !== f) (base[b] = base[b] || new Set()).add(c.id);
    });
    const map = { ...full };
    Object.entries(base).forEach(([b, ids]) => { if (!(b in full) && ids.size === 1) map[b] = [...ids][0]; });
    _names = { cat, map }; return map;
  }
  // Markdown-lite + chips + KaTeX. Text is escaped before any markup is added.
  // Plain-text mentions ("the Sandbox Pool starts...") of parts that are on the canvas become chips
  // too, the first time each one appears, so an answer never names a part without a way to find it.
  // Pieces inside boxes ("Rollout Engine" in the GRPO Trainer's box) become chips the same way,
  // written as [[slot:n5.rollout]]; a part on the canvas wins when both share a name.
  function chipPlainNames(s, cat, onCanvas, slots) {
    const names = [], taken = new Set();
    Object.values(cat.components || {}).forEach(c => {
      if (!onCanvas.has(c.id) || c.internal) return;
      const full = String(c.display_name || ""), base = full.replace(/\s*\(.*\)\s*$/, "");
      [full, base].forEach(n => { if (n.length >= 3) { names.push([n, c.id]); taken.add(n.toLowerCase()); } });
    });
    (slots || []).forEach(sl => {
      const full = sl.label, base = full.replace(/\s*\(.*\)\s*$/, "");
      [full, base].forEach(n => { if (n.length >= 3 && !taken.has(n.toLowerCase())) { names.push([n, `slot:${sl.node}.${sl.ref}`]); taken.add(n.toLowerCase()); } });
    });
    if (!names.length) return s;
    names.sort((a, b) => b[0].length - a[0].length);
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp("(?<![\\w\\[])(" + names.map(n => esc(n[0])).join("|") + ")(?![\\w\\]])", "g");
    const idOf = Object.fromEntries(names.map(n => [n[0], n[1]]));
    const done = new Set(s.match(/\[\[([a-z0-9_:.]+)\]\]/g) || []);
    // Leave code spans and code blocks alone.
    return s.split(/(```[\s\S]*?```|`[^`]*`)/).map((part, i) => i % 2 ? part : part.replace(re, (m0) => {
      const tag = `[[${idOf[m0]}]]`; if (done.has(tag)) return m0; done.add(tag); return tag;
    })).join("");
  }
  function renderBody(text, cat, katex, icons, opts) {
    const onCanvas = (opts && opts.onCanvas) || null;
    // Node ids (n7) mean nothing to the reader: drop them if the model slips.
    // {{show:Label|n4>n5.rollout>n5.policy, n2>n5}} becomes a link that lights up those parts on the canvas.
    const shows = [];
    text = String(text || "").replace(/\{\{show:([^|}]+)\|([^}]+)\}\}/g, (m0, label, path) => {
      const chains = path.split(",").map(c => c.split(">").map(x => x.trim()).filter(x => /^n\d+(\.[a-z_]+)?$/.test(x))).filter(c => c.length);
      shows.push({ label: label.trim(), chains }); return `\u0000S${shows.length - 1}\u0000`;
    });
    text = String(text || "").replace(/\s*\((?:node\s+)?n\d+\)/g, "").replace(/\b(?:node\s+)?n\d+'s\b/g, "its").replace(/\b(?:node|part)\s+n\d+\b/g, "it");
    const math = [];
    let s = String(text || "").replace(/\$\$([\s\S]+?)\$\$/g, (m0, t) => { math.push([t, true]); return `\u0000M${math.length - 1}\u0000`; })
      .replace(/\$([^$\n]+?)\$/g, (m0, t) => { math.push([t, false]); return `\u0000M${math.length - 1}\u0000`; });
    // A part named in bold ("**Sandbox Pool**", "**Gym**") becomes its chip too, so every part the
    // reply names can be clicked and found, even when the model forgot to write [[part_id]].
    const names = partNames(cat), slotNames = {};
    ((opts && opts.slots) || []).forEach(sl => { [sl.label, sl.label.replace(/\s*\(.*\)\s*$/, "")].forEach(n => { slotNames[n.toLowerCase()] = `slot:${sl.node}.${sl.ref}`; }); });
    s = s.replace(/\*\*"?([^*\n"]{2,60})"?\*\*/g, (m0, t) => { const k = t.trim().toLowerCase(); const id = (onCanvas && onCanvas.has(names[k]) ? names[k] : null) || slotNames[k] || names[k]; return id ? `[[${id}]]` : m0; });
    s = s.replace(/"([^"\n]{3,60})"/g, (m0, t) => { const id = slotNames[t.trim().toLowerCase()]; return id ? `[[${id}]]` : m0; });
    if (onCanvas) s = chipPlainNames(s, cat, onCanvas, opts && opts.slots);
    const tokens = [...new Set((s.match(/\[\[([a-z0-9_:.]+)\]\]/g) || []).map(t => t.slice(2, -2)))];
    const named = tokens.filter(id => cat.components[id]), namedSlots = tokens.filter(t => t.startsWith("slot:")).map(t => t.slice(5));
    const slotBy = Object.fromEntries(((opts && opts.slots) || []).map(sl => [`${sl.node}.${sl.ref}`, sl]));
    s = esc(s);
    s = s.replace(/```([\s\S]*?)```/g, (m0, c) => `<pre class="ch-code">${c.replace(/^\w*\n/, "")}</pre>`)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/\[\[slot:([a-z0-9_]+\.[a-z0-9_]+)\]\]/g, (m0, key) => {
        const sl = slotBy[key]; if (!sl) return m0;
        return `<span class="ch-chip ch-slot" data-slot="${key}" data-part="${sl.type_id}" title="Inside ${esc(sl.box)}: click to open the box and light it up"><img src="${icons}/${sl.icon || sl.type_id}.svg" alt="">${esc(sl.label)}<i class="ch-chip-l" title="Open its lesson">📘</i></span>`;
      })
      .replace(/\[\[([a-z0-9_]+)\]\]/g, (m0, id) => {
        const ct = cat.components[id];
        if (!ct) return `<code>${id}</code>`;
        return `<span class="ch-chip" draggable="true" data-part="${id}" title="Click to find it on the canvas, or drag it onto the canvas"><img src="${icons}/${id}.svg" alt="">${esc(ct.display_name)}<i class="ch-chip-l" title="Open its lesson">📘</i></span>`;
      });
    const lines = s.split("\n"); let html = "", list = null;
    lines.forEach(l => {
      const b = l.match(/^\s*(?:[-*]|(\d+)\.)\s+(.*)$/);
      if (b) { const tag = b[1] ? "ol" : "ul"; if (list !== tag) { if (list) html += `</${list}>`; html += `<${tag}>`; list = tag; } html += `<li>${b[2]}</li>`; return; }
      if (list) { html += `</${list}>`; list = null; }
      const h = l.match(/^#{1,4}\s+(.*)$/);
      if (h) html += `<div class="ch-h">${h[1]}</div>`; else if (l.trim()) html += `<p>${l}</p>`;
    });
    if (list) html += `</${list}>`;
    // Every answer that names parts on the canvas ends with one link that lights them all up,
    // unless the tutor already wrote its own show link.
    const lit = onCanvas ? named.filter(id => onCanvas.has(id)) : [], litSlots = namedSlots.filter(k => slotBy[k]);
    const total = lit.length + litSlots.length;
    if (total && !shows.length) {
      const one = total === 1 ? (lit.length ? cat.components[lit[0]].display_name : slotBy[litSlots[0]].label) : `The ${total} parts this answer names`;
      const sh = { label: one, types: lit, chains: litSlots.map(k => [k]), connect: true };
      html += `<p class="ch-showall"><a href="#" class="ch-show" data-show="${esc(JSON.stringify(sh))}" title="Light them up on the canvas">✨ Show ${total === 1 ? "it" : `these ${total} parts`} on the canvas</a></p>`;
    }
    html = html.replace(/\u0000S(\d+)\u0000/g, (m0, i) => { const sh = shows[Number(i)];
      return `<a href="#" class="ch-show" data-show="${esc(JSON.stringify(sh))}" title="Show it on the canvas">✨ ${esc(sh.label)}</a>`; });
    return html.replace(/\u0000M(\d+)\u0000/g, (m0, i) => {
      const [t, display] = math[Number(i)];
      try { return katex.renderToString(t, { displayMode: display, throwOnError: false, strict: false }); } catch (e) { return esc(t); }
    });
  }
  return { catalogText, snapshot, parseReply, renderBody };
});
