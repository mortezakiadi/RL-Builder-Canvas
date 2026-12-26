/* A design against the current version of the recipe or pattern it came from.
 * Runs every time a design opens. It finds:
 *   parts the recipe has and the design lacks, and lines between matching parts the design lacks;
 *   settings where the recipe's value changed since the design was made and the design still holds
 *   the old value (an update), and settings the person changed on purpose (shown, never offered);
 *   settings of the pieces inside a trainer's box, the same way.
 * Nothing changes until the person picks which differences to apply.
 * Which recipe: the one each part remembers it came from (node.saved.pattern), else the recipe whose
 * parts match the design's best, if at least 80% of the part types are shared.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLDrift = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function pickRecipe(graph, composites) {
    const nodes = graph.nodes || [];
    const named = nodes.map(n => n.saved && n.saved.pattern).find(Boolean);
    if (named && composites[named]) return named;
    const mine = new Set(nodes.map(n => n.type_id));
    let best = null, bestFit = 0;
    for (const [id, c] of Object.entries(composites)) {
      if (!c.scenario) continue;
      const t = new Set(c.nodes.map(x => x.type_id));
      const fit = [...t].filter(x => mine.has(x)).length / new Set([...t, ...mine]).size;
      if (fit > bestFit) { bestFit = fit; best = id; }
    }
    return bestFit >= 0.8 ? best : null;
  }
  function compare(graph, cat, composites) {
    const pid = pickRecipe(graph, composites);
    if (!pid) return null;
    const recipe = composites[pid], nodes = graph.nodes || [], edges = graph.edges || [];
    const comp = (t) => (cat.components || {})[t] || {};
    const label = (t) => comp(t).display_name || t;
    const count = {}; recipe.nodes.forEach(n => { count[n.type_id] = (count[n.type_id] || 0) + 1; });
    // Recipe part -> design part, by type, when each side has exactly one of that type.
    const match = {};
    recipe.nodes.forEach(rn => {
      const mine = nodes.filter(n => n.type_id === rn.type_id);
      if (count[rn.type_id] === 1 && mine.length === 1) match[rn.ref] = mine[0];
    });
    const out = { pattern: pid, title: recipe.display_name, missingParts: [], missingLines: [], updates: [], yours: [] };
    recipe.nodes.forEach(rn => { if (!nodes.some(n => n.type_id === rn.type_id)) out.missingParts.push({ ref: rn.ref, type_id: rn.type_id, label: label(rn.type_id), params: rn.params || {} }); });
    recipe.edges.forEach(e => {
      const s = match[e.from], t = match[e.to];
      const sType = (recipe.nodes.find(n => n.ref === e.from) || {}).type_id, tType = (recipe.nodes.find(n => n.ref === e.to) || {}).type_id;
      const gone = (ref) => out.missingParts.some(p => p.ref === ref);
      if (s && t) {
        if (!edges.some(x => x.source.node === s.id && x.target.node === t.id && x.target.port === e.to_port))
          out.missingLines.push({ from: s.id, to: t.id, to_port: e.to_port, label: `${label(sType)} → ${label(tType)}` });
      } else if ((s || gone(e.from)) && (t || gone(e.to))) {
        // a line to or from a part the design lacks: it comes with that part
        out.missingLines.push({ from: s ? s.id : null, to: t ? t.id : null, fromRef: s ? null : e.from, toRef: t ? null : e.to, to_port: e.to_port, label: `${label(sType)} → ${label(tType)}`, withPart: true });
      }
    });
    // Lines between parts the recipe also has, which the recipe no longer draws (such as the model going
    // straight into the trainer after the recipe put a LoRA adapter between them).
    out.extraLines = [];
    const refOf = Object.fromEntries(Object.entries(match).map(([ref, n]) => [n.id, ref]));
    edges.forEach(e => {
      const a = refOf[e.source.node], b = refOf[e.target.node];
      if (!a || !b) return;
      if (!recipe.edges.some(r => r.from === a && r.to === b && r.to_port === e.target.port)) {
        const tn = nodes.find(n => n.id === e.target.node), sn = nodes.find(n => n.id === e.source.node);
        out.extraLines.push({ id: e.id, from: sn.id, to: tn.id, to_port: e.target.port, label: `${label(sn.type_id)} → ${label(tn.type_id)}` });
      }
    });
    const setting = (n, rn, key, p, where) => {
      const now = (n.params || {})[key] !== undefined ? n.params[key] : p.default;
      const recipeVal = (rn.params || {})[key] !== undefined ? rn.params[key] : p.default;
      if (same(now, recipeVal)) return;
      const saved = n.saved && n.saved.params && key in n.saved.params ? n.saved.params[key] : undefined;
      const item = { node: n.id, part: label(n.type_id), key, setting: p.label || key, now, recipe: recipeVal, where };
      if (saved !== undefined && !same(now, saved)) out.yours.push(item);       // the person changed it
      else out.updates.push(item);                                             // the recipe changed since
    };
    Object.entries(match).forEach(([ref, n]) => {
      const rn = recipe.nodes.find(x => x.ref === ref);
      (comp(n.type_id).params || []).forEach(p => setting(n, rn, p.key, p, null));
      // pieces inside the box
      const spec = (cat.containers || {})[n.type_id];
      if (!spec || !spec.rl || !n.container) return;
      spec.children.forEach(ch => {
        const rs = (rn.slots || {})[ch.ref] || {}, rType = rs.type_id || ch.type_id, myType = (n.container.slots || {})[ch.ref] || ch.type_id;
        if (rType !== myType) {
          const saved = n.saved && n.saved.slots && n.saved.slots[ch.ref];
          const item = { node: n.id, part: label(n.type_id), slot: ch.ref, setting: `the piece in "${ch.ref}"`, now: label(myType), recipe: label(rType), type_id: rType, where: "box" };
          (saved && saved.type_id === myType && saved.type_id !== rType ? out.updates : saved ? out.yours : out.updates).push(item);
          return;
        }
        const params = comp(rType).params || [];
        const mine = (n.container.params || {})[ch.ref] || {};
        params.filter(p => !ch.show || ch.show.includes(p.key)).forEach(p => {
          const now = mine[p.key] !== undefined ? mine[p.key] : p.default, recipeVal = (rs.params || {})[p.key] !== undefined ? rs.params[p.key] : p.default;
          if (same(now, recipeVal)) return;
          const sv = n.saved && n.saved.slots && n.saved.slots[ch.ref] && n.saved.slots[ch.ref].params ? n.saved.slots[ch.ref].params[p.key] : undefined;
          const item = { node: n.id, part: label(n.type_id), slot: ch.ref, key: p.key, setting: `${label(rType)}: ${p.label || p.key}`, now, recipe: recipeVal, where: "box" };
          (sv !== undefined && !same(now, sv) ? out.yours : out.updates).push(item);
        });
      });
    });
    out.total = out.missingParts.length + out.missingLines.length + out.extraLines.length + out.updates.length;
    out.signature = JSON.stringify([pid, out.missingParts.map(x => x.type_id), out.missingLines.map(x => x.label), out.extraLines.map(x => x.label), out.updates.map(x => [x.part, x.setting, x.recipe])]);
    return out;
  }
  // The chat actions that apply the differences the person picked (the editor already runs these).
  function actions(diff, picked) {
    const acts = [];
    diff.missingParts.forEach((p, i) => { if (picked.has(`part:${i}`)) acts.push({ type: "add", part: p.type_id, params: p.params, ref: "drift_" + p.ref }); });
    diff.missingLines.forEach((l, i) => {
      if (!picked.has(`line:${i}`)) return;
      acts.push({ type: "connect", from: l.from || "drift_" + l.fromRef, to: l.to || "drift_" + l.toRef, to_port: l.to_port });
    });
    diff.extraLines.forEach((l, i) => { if (picked.has(`extra:${i}`)) acts.push({ type: "disconnect", from: l.from, to: l.to, to_port: l.to_port }); });
    diff.updates.forEach((u, i) => {
      if (!picked.has(`set:${i}`)) return;
      if (u.slot && u.type_id && !u.key) acts.push({ type: "slot", node: u.node, ref: u.slot, type_id: u.type_id });
      else if (u.slot) acts.push({ type: "slot", node: u.node, ref: u.slot, params: { [u.key]: u.recipe } });
      else acts.push({ type: "set", node: u.node, param: u.key, value: u.recipe });
    });
    return [...acts.filter(a => a.type === "disconnect"), ...acts.filter(a => a.type !== "disconnect")];
  }
  return { compare, actions, pickRecipe };
});
