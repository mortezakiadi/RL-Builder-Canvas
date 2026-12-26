// Run: node tests/drift.test.mjs
// Opening a design compares it with the current recipe it came from (host/drift.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const D = require("../host/drift.js");
const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const comps = load("components.json");
const cat = { components: Object.fromEntries(comps.map(c => [c.id, c])), containers: load("containers.json") };
const composites = load("composites.json");
let seq = 1;
const defaults = (t) => Object.fromEntries((cat.components[t].params || []).map(p => [p.key, p.default]));
function fromPattern(pid, saved = true) {
  const sp = composites[pid], ref = {};
  const nodes = sp.nodes.map(n => {
    const node = { id: "n" + seq++, type_id: n.type_id, params: { ...defaults(n.type_id), ...(n.params || {}) } };
    const s = cat.containers[n.type_id];
    if (s && s.rl) { node.container = { rl: true, slots: {}, params: {} }; s.children.forEach(ch => { const o = (n.slots || {})[ch.ref]; const t = (o && o.type_id) || ch.type_id; node.container.slots[ch.ref] = t; node.container.params[ch.ref] = { ...defaults(t), ...((o && o.params) || {}) }; }); }
    if (saved) node.saved = { pattern: pid, params: { ...node.params }, slots: Object.fromEntries(Object.entries((node.container || {}).slots || {}).map(([r, t]) => [r, { type_id: t, params: { ...node.container.params[r] } }])) };
    ref[n.ref] = node.id; return node;
  });
  return { nodes, edges: sp.edges.map(e => ({ id: "e" + seq++, source: { node: ref[e.from], port: e.from_port }, target: { node: ref[e.to], port: e.to_port } })) };
}
test("a design just dropped from any recipe or pattern has no differences", () => {
  for (const s of load("scenarios.json")) {
    const d = D.compare(fromPattern(s.pattern), cat, composites);
    assert.ok(d, `${s.id}: no recipe found`);
    assert.equal(d.total, 0, `${s.id}: ${JSON.stringify({ p: d.missingParts, l: d.missingLines, x: d.extraLines, u: d.updates })}`);
  }
});
test("an older incident design gets the LoRA part, its lines, a removed old line and the recipe's new value, but keeps the person's own change", () => {
  const g = fromPattern("pattern_agentic_incident_rca");
  const by = (t) => g.nodes.find(n => n.type_id === t);
  const lora = by("lora_adapter");
  g.nodes = g.nodes.filter(n => n !== lora); g.edges = g.edges.filter(e => e.source.node !== lora.id && e.target.node !== lora.id);
  g.edges.push({ id: "old", source: { node: by("base_model").id, port: "out_model" }, target: { node: by("grpo_trainer").id, port: "in_model" } });
  by("grpo_trainer").params.per_device_train_batch_size = 8; by("grpo_trainer").saved.params.per_device_train_batch_size = 8;
  by("agent_harness").params.max_turns = 20;
  const d = D.compare(g, cat, composites);
  assert.deepEqual(d.missingParts.map(p => p.type_id), ["lora_adapter"]);
  assert.equal(d.missingLines.length, 2);
  assert.deepEqual(d.extraLines.map(l => l.label), ["Base / Starting Model → GRPO Trainer"]);
  assert.deepEqual(d.updates.map(u => [u.key, u.recipe]), [["per_device_train_batch_size", 32]]);
  assert.deepEqual(d.yours.map(u => u.key), ["max_turns"]);
  const acts = D.actions(d, new Set(["part:0", "line:0", "line:1", "extra:0", "set:0"]));
  assert.equal(acts[0].type, "disconnect");
  assert.ok(acts.some(a => a.type === "add" && a.part === "lora_adapter"));
});
test("a design with no remembered recipe is matched by its parts", () => {
  const d = D.compare(fromPattern("pattern_grpo_rlvr", false), cat, composites);
  assert.equal(d.pattern, "pattern_grpo_rlvr");
});
