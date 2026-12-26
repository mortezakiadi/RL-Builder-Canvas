// Run: node tests/scripts.test.mjs
// The generated deploy files themselves, for every recipe and pattern:
//   1. every Kubernetes file and every JSON file the Deploy button writes can be read (no broken YAML or JSON);
//   2. every placeholder in the agent kit's Kubernetes files is filled in by run.sh, so nothing like
//      MAX_CALLS or AGENT_DTYPE reaches the cluster as text;
//   3. every Python file of the agent kit compiles;
//   4. a value a person picks that is not the recipe's saved value reaches the files the agents and the
//      trainer read, so the script really follows the design.
// (tests/assistant.test.mjs already checks that the exported training script is valid Python and the
// shell scripts are valid bash.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const A = require("../host/assistant.js");
globalThis.RLAssistant = A;
const I = require("../host/infra.js");
const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const load = (f) => JSON.parse(read(`data/${f}`));
const comps = load("components.json");
const cat = { components: Object.fromEntries(comps.map(c => [c.id, c])), allow: load("compatibility.json").allow, rules: load("must_have_rules.json"),
  frameworks: load("frameworks.json"), stages: load("stages.json"), containers: load("containers.json"), agentKit: load("agentic_kit.json") };
const composites = load("composites.json"), scenarios = load("scenarios.json");
let seq = 1;
const defaults = (tid) => Object.fromEntries((cat.components[tid].params || []).map(p => [p.key, p.default]));
function fromPattern(pid) {
  const sp = composites[pid], ref = {};
  const nodes = sp.nodes.map(n => {
    const node = { id: "n" + seq++, type_id: n.type_id, x: 0, y: 0, params: { ...defaults(n.type_id), ...(n.params || {}) } };
    const spec = cat.containers[n.type_id];
    if (spec && spec.rl) {
      node.container = { rl: true, expanded: false, slots: {}, params: {} };
      spec.children.forEach(ch => { const o = (n.slots || {})[ch.ref]; node.container.slots[ch.ref] = (o && o.type_id) || ch.type_id; node.container.params[ch.ref] = { ...((o && o.params) || {}) }; });
    }
    ref[n.ref] = node.id; return node;
  });
  const edges = sp.edges.map(e => ({ id: "e" + seq++, source: { node: ref[e.from], port: e.from_port }, target: { node: ref[e.to], port: e.to_port } }));
  return { name: sp.display_name, nodes, edges };
}
const py = (code, input) => spawnSync("/opt/anaconda3/bin/python3", ["-c", code], { input });
test("every Kubernetes and JSON file the Deploy button writes can be read", () => {
  const bad = [];
  for (const s of scenarios) {
    const files = I.build(fromPattern(s.pattern), cat).files;
    for (const [name, text] of Object.entries(files)) {
      if (name.endsWith(".json")) { try { JSON.parse(text); } catch (e) { bad.push(`${s.id} ${name}: ${e.message}`); } }
      if (/\.ya?ml$/.test(name)) {
        const r = py("import sys, yaml; list(yaml.safe_load_all(sys.stdin.read()))", text);
        if (r.status !== 0) bad.push(`${s.id} ${name}: ${String(r.stderr).trim().split("\n").pop()}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});
test("every placeholder in the agent kit's Kubernetes files is filled in by run.sh", () => {
  const files = I.build(fromPattern("pattern_agentic_incident_rca"), cat).files;
  const run = files["deploy/run.sh"] || "";
  const kit = Object.entries(files).filter(([n]) => n.startsWith("agentic/k8s/"));
  assert.ok(kit.length >= 3, "the agent kit's Kubernetes files are in the deploy kit");
  const unfilled = [];
  for (const [name, text] of kit) {
    const tokens = new Set(text.match(/\b(?:YOUR_[A-Z_]+|AGENT_[A-Z_]+|TRIAL_[A-Z_]+|GPU_FAMILY|RUNTIME_CLASS|MAX_PARALLEL)\b/g) || []);
    // values written as "NAME" (a quoted placeholder) for the settings the agents read
    for (const m of text.matchAll(/value: "([A-Z_]+)"/g)) tokens.add(m[1]);
    for (const t of tokens) if (!new RegExp(`s\\|[\\\\"]*${t}[\\\\"]*\\|`).test(run)) unfilled.push(`${name}: ${t} is never filled in by run.sh`);
  }
  assert.deepEqual(unfilled, []);
});
test("every Python file of the agent kit compiles", () => {
  const files = [];
  const walk = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).forEach(d => {
    if (d.isDirectory()) { if (d.name !== "__pycache__") walk(`${dir}/${d.name}`); } else if (d.name.endsWith(".py")) files.push(`${dir}/${d.name}`); });
  walk("kit/agentic");
  const bad = files.filter(f => py("import sys; compile(sys.stdin.read(), 'f', 'exec')", read(f)).status !== 0);
  assert.deepEqual(bad, []);
});
test("a value picked instead of the recipe's saved one reaches the agent config the kit reads", () => {
  const graph = fromPattern("pattern_agentic_incident_rca");
  const by = (t) => graph.nodes.find(n => n.type_id === t);
  const grpo = by("grpo_trainer"), lora = by("lora_adapter"), harness = by("agent_harness"), gym = by("gym_environment"), base = by("base_model");
  Object.assign(grpo.params, { learning_rate: 4e-5, epsilon: 0.3, num_iterations: 2, loss_type: "dr_grpo", max_grad_norm: 0.5, gradient_checkpointing: false });
  Object.assign(lora.params, { r: 32, alpha: 64, dropout: 0.1 });
  Object.assign(harness.params, { max_tokens: 768, mask_tool_tokens: false, context: "drop oldest tool results" });
  Object.assign(gym.params, { max_calls: 20 });
  Object.assign(base.params, { dtype: "float32" });
  Object.assign(grpo.container.params.rollout, { top_p: 0.9, gpu_memory_utilization: 0.7, max_model_len: 8192 });
  const c = JSON.parse(I.build(graph, cat).files["agentic/agentic.json"]);
  assert.equal(c.lr, 4e-5); assert.equal(c.epsilon, 0.3); assert.equal(c.num_iterations, 2); assert.equal(c.loss_type, "dr_grpo");
  assert.equal(c.max_grad_norm, 0.5); assert.equal(c.gradient_checkpointing, false);
  assert.deepEqual(c.lora, { r: 32, alpha: 64, dropout: 0.1, target_modules: "all-linear" });
  assert.equal(c.max_tokens, 768); assert.equal(c.mask_tool_tokens, false); assert.equal(c.context, "drop oldest tool results");
  assert.equal(c.max_calls, 20); assert.equal(c.dtype, "float32"); assert.equal(c.top_p, 0.9);
  assert.equal(c.vllm.gpu_memory_utilization, 0.7); assert.equal(c.vllm.max_model_len, 8192); assert.equal(c.vllm.max_lora_rank, 32);
});
test("the saved incident recipe's config reproduces the run that was measured", () => {
  const c = JSON.parse(I.build(fromPattern("pattern_agentic_incident_rca"), cat).files["agentic/agentic.json"]);
  assert.equal(c.group_size, 8); assert.equal(c.tasks_per_step, 4); assert.equal(c.optimizer_step_tries, 32);
  assert.deepEqual(c.lora, { r: 16, alpha: 32, dropout: 0, target_modules: "all-linear" });
  assert.equal(c.num_iterations, 1); assert.equal(c.loss_type, "dapo"); assert.equal(c.max_grad_norm, 1);
  assert.equal(c.vllm.dtype, "half"); assert.equal(c.vllm.gpu_memory_utilization, 0.85); assert.equal(c.vllm.max_model_len, 16384);
  assert.equal(c.max_tokens, 512); assert.equal(c.max_calls, 14);
});
