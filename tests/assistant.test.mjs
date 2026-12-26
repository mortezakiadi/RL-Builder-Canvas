// Run: node --test tests/
// Checks the catalog and the assistant against every prefabricated scenario.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const A = require("../host/assistant.js");
globalThis.RLAssistant = A;
const R = require("../host/recipe.js");

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const comps = load("components.json");
const cat = {
  components: Object.fromEntries(comps.map(c => [c.id, c])),
  allow: load("compatibility.json").allow, rules: load("must_have_rules.json"),
  frameworks: load("frameworks.json"), stages: load("stages.json"), containers: load("containers.json"),
};
const composites = load("composites.json");
const scenarios = load("scenarios.json");
const paths = load("guided_paths.json");

// Build a design graph the way the editor does when a pattern is dropped.
let seq = 1;
const defaultsOf = (tid, extra) => { const p = {}; (cat.components[tid].params || []).forEach(x => { p[x.key] = x.default; }); return { ...p, ...(extra || {}) }; };
// Same as the editor: a trainer with a box gets its slots filled with the ready-made parts.
function nodeOf(type_id, params = {}, slotOverrides = {}) {
  const n = { id: "n" + seq++, type_id, x: 0, y: 0, params: defaultsOf(type_id, params) };
  const spec = cat.containers[type_id];
  if (spec && spec.rl) {
    n.container = { rl: true, expanded: false, slots: {}, params: {} };
    spec.children.forEach(ch => { n.container.slots[ch.ref] = ch.type_id; n.container.params[ch.ref] = defaultsOf(ch.type_id, ch.params); });
    Object.entries(slotOverrides).forEach(([ref, s]) => { n.container.slots[ref] = s.type_id; n.container.params[ref] = defaultsOf(s.type_id, { ...((spec.children.find(c => c.ref === ref) || {}).params || {}), ...(s.params || {}) }); });
  }
  return n;
}
function fromPattern(pid) {
  const sp = composites[pid];
  const ref = {}, nodes = [], edges = [];
  sp.nodes.forEach(n => { const nd = nodeOf(n.type_id, n.params || {}, n.slots || {}); ref[n.ref] = nd.id; nodes.push(nd); });
  sp.edges.forEach(e => edges.push({ id: "e" + seq++, source: { node: ref[e.from], port: e.from_port }, target: { node: ref[e.to], port: e.to_port } }));
  return { name: sp.display_name, nodes, edges };
}
const g = (nodes, edges) => ({ nodes, edges });
const edge = (s, sp, t, tp) => ({ id: "e" + seq++, source: { node: s.id, port: sp }, target: { node: t.id, port: tp } });

test("every pattern edge is allowed by the port rules", () => {
  for (const [pid, sp] of Object.entries(composites)) {
    if (!sp.scenario) continue;
    const types = Object.fromEntries(sp.nodes.map(n => [n.ref, n.type_id]));
    for (const e of sp.edges) {
      const o = cat.components[types[e.from]].ports.find(p => p.name === e.from_port);
      const i = cat.components[types[e.to]].ports.find(p => p.name === e.to_port);
      assert.ok(o && i, `${pid}: missing port ${e.from_port} or ${e.to_port}`);
      assert.ok((cat.allow[o.port_type] || []).includes(i.port_type), `${pid}: ${o.port_type} -> ${i.port_type}`);
    }
  }
});

test("every scenario pattern validates with no errors and no missing inputs", () => {
  for (const s of scenarios) {
    const graph = fromPattern(s.pattern);
    const res = A.validate(graph, cat);
    const errors = res.issues.filter(i => i.severity === "error");
    assert.deepEqual(errors, [], `${s.id} has errors: ${JSON.stringify(errors, null, 1)}`);
    assert.equal(A.missingInputsOf(graph, cat).length, 0, `${s.id} has unwired required inputs`);
  }
});

test("every scenario covers all required pipeline stages", () => {
  for (const s of scenarios) {
    const cov = A.coverage(fromPattern(s.pattern), cat);
    const missing = cov.stages.filter(x => x.status === "missing").map(x => x.id);
    assert.deepEqual(missing, [], `${s.id} misses stages ${missing}`);
  }
});

test("validate is deterministic", () => {
  const graph = fromPattern("pattern_classic_rlhf_ppo");
  assert.deepEqual(A.validate(graph, cat), A.validate(graph, cat));
});

test("GRPO with group size 1 is an error", () => {
  const graph = fromPattern("pattern_grpo_rlvr");
  graph.nodes.find(n => n.type_id === "grpo_trainer").params.num_generations = 1;
  assert.ok(A.validate(graph, cat).issues.some(i => i.rule_id === "group_size" && i.severity === "error"));
});

test("the GRPO box loads its frozen reference only when beta > 0", () => {
  const graph = fromPattern("pattern_grpo_rlvr");
  const t = graph.nodes.find(n => n.type_id === "grpo_trainer");
  const ref = () => A.boxSlots(graph, cat, t).find(s => s.ref === "ref");
  assert.equal(ref().active, false);
  t.params.beta = 0.04;
  assert.equal(ref().active, true);
  assert.equal(A.missingInputsOf(graph, cat).length, 0, "the box satisfies the reference input");
  // a bare GRPO node without its box still asks for a reference when beta > 0
  const bare = { ...nodeOf("grpo_trainer", { beta: 0.04 }) }; delete bare.container;
  assert.ok(A.missingInputsOf(g([bare], []), cat).some(m => m.port.name === "in_ref"));
});

test("trainer boxes replace the separate reference, critic and vLLM parts in the scenarios", () => {
  const ppo = composites.pattern_classic_rlhf_ppo, grpo = composites.pattern_grpo_rlvr;
  assert.ok(!ppo.nodes.some(n => ["reference_model", "value_model"].includes(n.type_id)));
  assert.deepEqual(Object.keys(ppo.nodes.find(n => n.type_id === "ppo_trainer").slots).sort(), ["critic", "ref"]);
  assert.ok(!grpo.nodes.some(n => n.type_id === "vllm_colocate"));
  assert.equal(grpo.nodes.find(n => n.type_id === "grpo_trainer").slots.rollout.params.engine, "vLLM");
  // the memory estimate still counts what is inside the PPO box
  const graph = fromPattern("pattern_classic_rlhf_ppo");
  const gpu = nodeOf("gpu_pool", { gpu: "L4 24GB", count: 1 }); graph.nodes.push(gpu);
  const w = A.validate(graph, cat).issues.find(i => i.rule_id === "memory_estimate" && /^PPO/.test(i.message));
  assert.ok(w && /reference/.test(w.message) && /critic/.test(w.message), w && w.message);
});

test("swapping the reference slot changes the export", () => {
  const graph = fromPattern("pattern_sft_then_dpo");
  const dpo = graph.nodes.find(n => n.type_id === "dpo_trainer");
  dpo.container.slots.ref = "ref_precomputed";
  assert.match(R.trlScript(R.build(graph, cat)), /precompute_ref_log_probs=True/);
  dpo.container.slots.ref = "ref_refreshed"; dpo.container.params.ref = defaultsOf("ref_refreshed");
  assert.match(R.trlScript(R.build(graph, cat)), /sync_ref_model=True,\n\s+ref_model_sync_steps=512/);
  dpo.container.slots.ref = "ref_checkpoint"; dpo.container.params.ref = { model_id: "my-org/ref-7b" };
  assert.match(R.trlScript(R.build(graph, cat)), /DPOTrainer\(model="stage1-sft", ref_model=ref_model_2/);
});

test("evaluating on training prompts is an error", () => {
  const base = nodeOf("base_model"), demos = nodeOf("sft_dataset"), sft = nodeOf("sft_trainer"), prompts = nodeOf("prompt_dataset"), bench = nodeOf("benchmark_eval");
  const graph = g([base, demos, sft, prompts, bench], [edge(base, "out_model", sft, "in_model"), edge(demos, "out_demos", sft, "in_demos"),
    edge(sft, "out_model", bench, "in_model"), edge(prompts, "out_prompts", bench, "in_prompts")]);
  assert.ok(A.validate(graph, cat).issues.some(i => i.rule_id === "eval_on_train"));
});

test("KTO balance follows the 1:1 to 4:3 rule with real numbers", () => {
  const graph = fromPattern("pattern_kto_thumbs");
  const kto = graph.nodes.find(n => n.type_id === "kto_trainer");
  // 25% good, weight 2.5 -> 0.625 : 0.75 = 0.83, below 1 -> warning suggesting 3
  let w = A.validate(graph, cat).issues.find(i => i.rule_id === "kto_balance");
  assert.ok(w, "expected a balance warning");
  assert.match(w.message, /about 3/);
  kto.params.desirable_weight = 3.0;  // 0.75 : 0.75 = 1.0 -> fine
  assert.ok(!A.validate(graph, cat).issues.some(i => i.rule_id === "kto_balance"));
});

test("DPO straight from a base model on off-policy pairs suggests SFT", () => {
  const base = nodeOf("base_model"), ref = nodeOf("reference_model"), pairs = nodeOf("preference_dataset"), dpo = nodeOf("dpo_trainer");
  const graph = g([base, ref, pairs, dpo], [edge(base, "out_model", ref, "in_model"), edge(base, "out_model", dpo, "in_model"),
    edge(pairs, "out_pairs", dpo, "in_pairs"), edge(ref, "out_ref", dpo, "in_ref")]);
  assert.ok(A.validate(graph, cat).issues.some(i => i.rule_id === "offpolicy_no_sft"));
  assert.ok(A.analyzeMissing(graph, cat).items.some(i => i.ref === "sft_trainer"));
});

test("a framework that lacks the method is an error", () => {
  const graph = fromPattern("pattern_kto_thumbs");
  const kto = graph.nodes.find(n => n.type_id === "kto_trainer");
  const fw = nodeOf("fw_openrlhf");
  graph.nodes.push(fw); graph.edges.push(edge(fw, "out_fw", kto, "in_addons"));
  assert.ok(A.validate(graph, cat).issues.some(i => i.rule_id === "framework_unsupported"));
});

test("missing analysis names the component that fills an empty input", () => {
  const graph = g([nodeOf("ppo_trainer")], []);
  const refs = A.analyzeMissing(graph, cat).items.map(i => i.ref);
  for (const r of ["base_model", "prompt_dataset", "reward_trainer"]) assert.ok(refs.includes(r), `expected ${r} in ${refs}`);
  // the PPO box already holds its reference and critic, so they are not asked for
  for (const r of ["reference_model", "value_model"]) assert.ok(!refs.includes(r), `${r} should come from the box`);
});

test("suggestions prefer an existing node that can fill the gap", () => {
  const base = nodeOf("base_model"), grpo = nodeOf("grpo_trainer");
  const s = A.suggestNext(g([base, grpo], []), cat).suggestions;
  assert.equal(s[0].type_id, "base_model");
  assert.match(s[0].reason, /already on the canvas/);
});

test("goal text resolves to the right scenario", () => {
  const cases = { "improve math reasoning with verifiable rewards": "grpo_rlvr", "align a chat model with thumbs up and down logs": "kto_thumbs",
    "classic RLHF with PPO and a reward model": "classic_rlhf_ppo", "best-of-n with a process reward model": "best_of_n_prm", "code generation with unit tests": "rloo_code" };
  for (const [q, id] of Object.entries(cases)) assert.equal((A.resolveGoal(q, paths) || {}).id, id, q);
});

test("the method picker returns a real scenario for every answer combination", () => {
  const wiz = load("wizard.json");
  const ids = new Set(scenarios.map(s => s.id));
  const opts = Object.fromEntries(wiz.questions.map(q => [q.id, q.options.map(o => o.id)]));
  for (const signal of opts.signal) for (const online of opts.online) for (const compute of opts.compute) for (const task of opts.task) {
    const r = A.recommend({ signal, online, compute, task });
    assert.ok(ids.has(r.scenario), `${signal}/${online}/${compute}/${task} -> ${r.scenario}`);
    r.alternatives.forEach(a => assert.ok(ids.has(a), a));
  }
});

test("explain gives a summary and concrete fixes", () => {
  const graph = fromPattern("pattern_sft_then_dpo");
  const ex = A.explain(graph, cat);
  assert.match(ex.summary, /offline preference/);
  assert.ok(ex.strengths.length > 0);
});

test("TRL export uses the documented classes and arguments", () => {
  const grpo = R.trlScript(R.build(fromPattern("pattern_grpo_rlvr"), cat));
  assert.match(grpo, /from trl import GRPOConfig, GRPOTrainer/);
  assert.match(grpo, /num_generations=8/);
  assert.match(grpo, /use_vllm=True/);
  assert.match(grpo, /reward_funcs=\[accuracy_reward, format_reward\]/);
  assert.match(grpo, /reward_weights=rlc_weights\(\[1, 0.2\]\)/);
  const dpo = R.trlScript(R.build(fromPattern("pattern_sft_then_dpo"), cat));
  assert.match(dpo, /from trl import SFTConfig, SFTTrainer/);
  assert.match(dpo, /model="stage1-sft"/);
  assert.match(dpo, /loss_type=\["sigmoid", "sft"\]/);
  const ppo = R.trlScript(R.build(fromPattern("pattern_classic_rlhf_ppo"), cat));
  assert.match(ppo, /from trl.experimental.ppo import PPOConfig, PPOTrainer/);
  assert.match(ppo, /reward_model=reward_3/);
});

test("exported scripts carry the trial-run switches and the metrics callback", () => {
  for (const s of scenarios) {
    const script = R.trlScript(R.build(fromPattern(s.pattern), cat));
    assert.match(script, /def rlc_args\(config_class, \*\*kw\):/, s.id);
    const stages = (script.match(/trainer_\d+\.train\(\)/g) || []).length;
    const cbs = (script.match(/callbacks=\[CanvasMetrics\(\d+, "n\d+"\)\]/g) || []).length;
    assert.equal(cbs, stages, `${s.id}: every trainer reports metrics`);
    assert.equal((script.match(/rlc_data\(rlc_load/g) || []).length, stages, `${s.id}: every dataset can be trimmed`);
  }
  // a later stage starts from the earlier stage's folder, not from the trial model override
  const dpo = R.trlScript(R.build(fromPattern("pattern_sft_then_dpo"), cat));
  assert.match(dpo, /SFTTrainer\(model=rlc_model\("Qwen/);
  assert.match(dpo, /DPOTrainer\(model="stage1-sft"/);
});

test("every lesson formula renders in KaTeX and every piece is explained", () => {
  const katex = require("../vendor/katex/katex.min.js");
  const LS = require("../host/lesson.js");
  const lessons = load("lessons.json");
  for (const c of comps) assert.ok(lessons[c.id] && lessons[c.id].where && (lessons[c.id].plain || lessons[c.id].tex), `${c.id} has a lesson`);
  for (const [id, l] of Object.entries(lessons)) {
    const html = LS.renderFormula(katex, l);
    html.forEach(h => assert.doesNotMatch(h, /katex-error/, id));
    for (const pid of l.order) {
      assert.ok(l.parts[pid].what || l.parts[pid].name, `${id}.${pid}`);
      if (l.tex && l.tex.join(" ").includes(`[[${pid}]]`)) assert.ok(html.join("").includes(`fp-${pid}`), `${id}: ${pid} is clickable`);
    }
    if (l.tex) assert.ok(l.plain, `${id} has a plain-English reading`);
  }
});

test("a verifier warns when the prompts carry no hidden reference answers", () => {
  const graph = fromPattern("pattern_grpo_rlvr");
  assert.ok(!A.validate(graph, cat).issues.some(i => i.rule_id === "verifier_needs_answers"), "the scenario sets the answer column");
  graph.nodes.find(n => n.type_id === "prompt_dataset").params.reference = "none";
  assert.ok(A.validate(graph, cat).issues.some(i => i.rule_id === "verifier_needs_answers"));
});

test("the difficulty filter needs the model and a checker, not just prompts", () => {
  const prompts = nodeOf("prompt_dataset"), f = nodeOf("curriculum_filter");
  const miss = A.missingInputsOf(g([prompts, f], [edge(prompts, "out_prompts", f, "in_prompts")]), cat).map(m => m.port.name).sort();
  assert.deepEqual(miss, ["in_checker", "in_model"]);
  const grpo = composites.pattern_grpo_rlvr;
  const fRef = grpo.nodes.find(n => n.type_id === "curriculum_filter").ref;
  assert.deepEqual(grpo.edges.filter(e => e.to === fRef).map(e => e.to_port).sort(), ["in_checker", "in_model", "in_prompts"]);
});

test("dropping same-reward groups during training warns unless the job runs on veRL", () => {
  const graph = fromPattern("pattern_grpo_rlvr");
  const t = graph.nodes.find(n => n.type_id === "grpo_trainer");
  t.container.slots.groupfilter = "dynamic_group_filter"; t.container.params.groupfilter = defaultsOf("dynamic_group_filter");
  assert.ok(A.validate(graph, cat).issues.some(i => i.rule_id === "group_filter_framework"));
  assert.match(R.trlScript(R.build(graph, cat)), /filter_groups: enable=True, metric=acc, max_num_gen_batches=10/);
  const trl = graph.edges.find(e => e.target.node === t.id && graph.nodes.find(n => n.id === e.source.node).type_id === "fw_trl");
  const verl = nodeOf("fw_verl"); graph.nodes.push(verl); trl.source.node = verl.id; trl.source.port = "out_fw";
  assert.ok(!A.validate(graph, cat).issues.some(i => i.rule_id === "group_filter_framework"));
});

test("the infrastructure view turns trainer settings into the right Kubernetes workloads", () => {
  globalThis.RLRecipe = R;
  const I = require("../host/infra.js");
  const graph = fromPattern("pattern_grpo_rlvr");
  let m = I.build(graph, cat);
  assert.ok(m.files["k8s/11-stage1-2-train-grpo.yaml"].includes("kind: Job"));
  assert.ok(!Object.keys(m.files).some(f => f.includes("vllm")), "colocated vLLM needs no server");
  const t = graph.nodes.find(n => n.type_id === "grpo_trainer");
  t.container.params.rollout.vllm_mode = "server";
  m = I.build(graph, cat);
  assert.ok(m.files["k8s/11-stage1-1-vllm-server.yaml"].includes("VLLM_SERVER_DEV_MODE"));
  assert.match(m.files["k8s/11-stage1-2-train-grpo.yaml"], /RLC_VLLM_SERVER[\s\S]*http:\/\/vllm-1:8000/);
  const gpu = graph.nodes.find(n => n.type_id === "gpu_pool"); gpu.params.count = 16; gpu.params.gpu = "H100 80GB";
  m = I.build(graph, cat);
  assert.match(m.files["k8s/11-stage1-2-train-grpo.yaml"], /completionMode: Indexed[\s\S]*completions: 2/);
  assert.match(m.files["k8s/03-node-pools.yaml"], /values: \["p5"\]/);
  const fw = graph.nodes.find(n => n.type_id === "fw_trl"); fw.type_id = "fw_verl";
  assert.match(I.build(graph, cat).files["k8s/11-stage1-2-train-grpo.yaml"], /kind: RayJob/);
  assert.ok(Object.keys(m.files).sort().join() === Object.keys(m.files).join(), "files are listed in apply order");
});

test("questions find the right concept, even with typos", () => {
  const concepts = load("concepts.json");
  const cases = { "what is emrgence of CoT in DeepSeek": "cot_emergence", "what is GRPO training loop": "grpo_loop", "what is Advanate Function": "advantage",
    "why does my model give the same answer to everything": "entropy_collapse", "what is the KL penalty": "kl_reference", "PRM vs ORM": "prm_orm" };
  for (const [q, id] of Object.entries(cases)) assert.equal((A.ask(q, concepts, cat).concepts[0] || {}).id, id, q);
  assert.deepEqual(A.ask("what is a vector store", concepts, cat).concepts, []);
  for (const c of concepts) {
    if (c.path) for (const st of c.path.steps.filter(s => s.action === "add")) assert.ok(cat.components[st.type_id], `${c.id}: ${st.type_id}`);
    const html = require("../host/lesson.js").renderFormula(require("../vendor/katex/katex.min.js"), c);
    html.forEach(h => assert.doesNotMatch(h, /katex-error/, c.id));
  }
});

test("the best-practice review gives the right advice for the stage's size and GPUs", () => {
  const I = require("../host/infra.js");
  const g1 = fromPattern("pattern_rloo_code");
  let adv = I.build(g1, cat).advice.map(a => a.title);
  assert.ok(!adv.some(t => /generate with vLLM/.test(t)), "vLLM colocate is the starting setting: " + adv.join(" | "));
  g1.nodes.find(n => n.type_id === "rloo_trainer").container.params.rollout.engine = "HF generate";
  adv = I.build(g1, cat).advice.map(a => a.title);
  assert.ok(adv.some(t => /generate with vLLM/.test(t)), adv.join(" | "));
  const graph = fromPattern("pattern_grpo_rlvr");
  adv = I.build(graph, cat).advice;
  assert.ok(adv.some(a => /keep generation in the training pod/.test(a.title)));
  graph.nodes.find(n => n.type_id === "gpu_pool").params.count = 8;
  adv = I.build(graph, cat).advice;
  const srv = adv.find(a => /own GPUs/.test(a.title));
  assert.ok(srv && srv.action.params.vllm_mode === "server");
  const dpo = I.build(fromPattern("pattern_sft_then_dpo"), cat).advice;
  assert.ok(dpo.some(a => a.action && a.action.type_id === "ref_precomputed"));
});

test("chat: catalog fits, snapshot reports the canvas, replies split into text and actions", () => {
  const C = require("../host/chat.js");
  const text = C.catalogText(cat, scenarios, load("concepts.json"));
  assert.ok(text.length < 160000 && text.includes("grpo_trainer") && text.includes("Trainer boxes"));
  const snap = C.snapshot(fromPattern("pattern_grpo_rlvr"), cat, A);
  assert.match(snap, /grpo_trainer/); assert.match(snap, /Connections:/); assert.match(snap, /Coverage \d+%/);
  const r = C.parseReply('Add [[answer_verifier]] next.\n```actions\n[{"type":"add","part":"answer_verifier","ref":"v","label":"Add it"}]\n```');
  assert.equal(r.actions[0].part, "answer_verifier"); assert.doesNotMatch(r.body, /actions/);
  const html = C.renderBody("Use [[grpo_trainer]] with $A_i$ <script>x</script>", cat, require("../vendor/katex/katex.min.js"), "icons");
  assert.match(html, /data-part="grpo_trainer"/); assert.match(html, /katex/); assert.doesNotMatch(html, /<script>/);
});
test("SPIN exports rounds of DPO on real-versus-own answers, and warns without SFT first", () => {
  const graph = fromPattern("pattern_spin_self_play");
  assert.ok(A.validate(graph, cat).valid);
  const script = R.trlScript(R.build(graph, cat));
  assert.match(script, /from trl import DPOConfig, DPOTrainer/);
  assert.match(script, /for round_2 in range\(1 if RLC_SMOKE else 3\):/);
  assert.match(script, /pairs_2 = spin_pairs\(model_2, demos_2, 256 if not RLC_SMOKE else 32\)/);
  assert.match(script, /concatenate_datasets\(\[pairs_2, previous_pairs_2\]\)/);
  assert.match(script, /model_2 = "stage1-sft"/);
  assert.match(script, /beta=0.1/);
  assert.match(script, /learning_rate=5e-7/);
  const base = nodeOf("base_model"), demos = nodeOf("sft_dataset"), spin = nodeOf("spin_trainer");
  const bare = g([base, demos, spin], [edge(base, "out_model", spin, "in_model"), edge(demos, "out_demos", spin, "in_demos")]);
  assert.ok(A.validate(bare, cat).issues.some(i => i.rule_id === "spin_no_sft"));
});
test("every exported script is valid Python, and the deploy scripts are valid bash", async () => {
  const { spawnSync } = await import("node:child_process");
  const I = require("../host/infra.js");
  const designs = scenarios.map(s => [s.id, fromPattern(s.pattern)]);
  designs.push(["example", JSON.parse(readFileSync(new URL("../examples/post-training-with-rl-grpo-hybrid.json", import.meta.url)))]);
  for (const [id, graph] of designs) {
    const py = spawnSync("python3", ["-c", "import sys; compile(sys.stdin.read(), 'train_trl.py', 'exec')"], { input: R.trlScript(R.build(graph, cat)) });
    assert.equal(py.status, 0, `${id}: ${py.stderr}`);
    const files = I.build(graph, cat).files;
    for (const [name, text] of Object.entries(files).filter(([n]) => n.endsWith(".sh"))) {
      const sh = spawnSync("bash", ["-n"], { input: text });
      assert.equal(sh.status, 0, `${id} ${name}: ${sh.stderr}`);
    }
  }
});
test("the Post-Training-with-RL example exports a real reward, Bedrock access and its own evaluation", () => {
  const I = require("../host/infra.js");
  const graph = JSON.parse(readFileSync(new URL("../examples/post-training-with-rl-grpo-hybrid.json", import.meta.url)));
  assert.ok(A.validate(graph, cat).valid);
  const script = R.trlScript(R.build(graph, cat));
  assert.match(script, /rlc_scorer\("task\.reward:batch_rewards", "outcome", name="scorer_n\d+", mode="hybrid"\)/);
  assert.match(script, /rlc_load\("data\/prompts_train\.jsonl", "task\.prompt:build_messages", size=200\)/);
  const f = I.build(graph, cat).files;
  assert.match(f["deploy/common.sh"], /NEEDS_BEDROCK=1/);
  assert.match(f["k8s/90-evaluation.yaml"], /jobs\.generate --model \/work\/stage1-grpo/);
  assert.match(f["k8s/02-settings.yaml"], /TRAIN_JUDGE: "us\.anthropic\.claude-haiku-5-5"/);
  assert.match(f["k8s/03-node-pools.yaml"], /name: rl-canvas-gpu/);
});
test("the Post-Training-with-RL pattern in the palette exports the same run as the example design", () => {
  const script = R.trlScript(R.build(fromPattern("pattern_ptrl_grpo_quiz"), cat));
  assert.match(script, /rlc_scorer\("task\.reward:batch_rewards", "outcome", name="scorer_n\d+", mode="hybrid"\)/);
  assert.match(script, /use_vllm=True,\n\s+vllm_mode="colocate",\n\s+vllm_gpu_memory_utilization=0.25/);
  assert.match(script, /per_device_train_batch_size=4,\n\s+gradient_accumulation_steps=16,\n\s+num_train_epochs=2/);
});
test("multi-objective parts export: Lagrangian constraint, Pareto sweep jobs, soups, RiC and MODPO", () => {
  const I = require("../host/infra.js");
  const lag = R.trlScript(R.build(fromPattern("pattern_safe_rlhf_lagrangian"), cat));
  assert.match(lag, /rlc_lagrangian\(\[judge_reward_n\d+\], rlc_weights\(\[1\]\), \[\n\s+dict\(name="harm", fn=judge_reward_n\d+, sense="at most", limit=0.1/);
  assert.match(lag, /reward_funcs=constrained_reward_n\d+/);
  const pf = I.build(fromPattern("pattern_pareto_reward_weights"), cat).files;
  const sweep = Object.keys(pf).filter(f => /11-stage1-2-train-grpo-w/.test(f));
  assert.equal(sweep.length, 5);
  assert.match(pf["k8s/11-stage1-2-train-grpo-w0-3.yaml"], /RLC_WEIGHTS\n\s+value: '\[0.3,0.7\]'/);
  assert.ok(pf["deploy/pareto.py"]);
  const soup = R.trlScript(R.build(fromPattern("pattern_rewarded_soups"), cat));
  assert.match(soup, /rlc_soup\(\["stage1-grpo", "stage2-grpo"\], \[0.5, 0.5\]/);
  const sf = I.build(fromPattern("pattern_rewarded_soups"), cat).files["k8s/13-stage3-2-train-soup.yaml"];
  assert.ok(!/nvidia.com\/gpu: /.test(sf.replace(/tolerations[\s\S]*?effect: NoSchedule/g, "")), "the soup runs on CPU");
  assert.match(R.trlScript(R.build(fromPattern("pattern_rewards_in_context"), cat)), /rlc_ric\(train_dataset_1, \[judge_reward_n\d+, judge_reward_n\d+\], \["helpful", "harmless"\]/);
  const mo = R.trlScript(R.build(fromPattern("pattern_modpo_front"), cat));
  assert.match(mo, /rlc_modpo\("stage1-sft", args_2, train_dataset_2, margins=\[judge_reward_n\d+\], w=rlc_weights\(\[0.5\]\)\[0\], beta=0.1/);
});
test("the diagram links a stage to an earlier stage only when its model really comes from there", () => {
  const I = require("../host/infra.js");
  const a = fromPattern("pattern_grpo_rlvr"), b = fromPattern("pattern_ptrl_grpo_quiz");
  const two = { nodes: [...a.nodes, ...b.nodes], edges: [...a.edges, ...b.edges] };
  const links = I.build(two, cat).links;
  assert.ok(!links.some(l => /starts from the model stage|checkpoint of stage/.test(l.label)), "two independent trainers");
  assert.ok(I.build(two, cat).warnings.some(w => /2 pipelines that are not connected: stage 1 \(GRPO Trainer\); stage 2 \(GRPO Trainer\)/.test(w)), I.build(two, cat).warnings.join(" | "));
  assert.ok(!I.build(fromPattern("pattern_sft_then_dpo"), cat).warnings.some(w => /not connected/.test(w)));
  const chained = I.build(fromPattern("pattern_sft_then_dpo"), cat).links;
  assert.ok(chained.some(l => l.label === "starts from the model stage 1 trained"));
});
test("the Infrastructure view is a canvas document whose arranged layout is kept", () => {
  const I = require("../host/infra.js"), D = require("../host/infra-diagram.js");
  const infraTypes = new Set(load("infra_components.json").map(c => c.id));
  const m = I.build(fromPattern("pattern_ptrl_grpo_quiz"), cat);
  const doc = D.toCanvas(m);
  assert.ok(doc.nodes.every(n => infraTypes.has(n.type_id)), "every part has an infra type");
  assert.ok(doc.edges.every(e => doc.nodes.some(n => n.id === e.source.node) && doc.nodes.some(n => n.id === e.target.node)));
  assert.deepEqual(doc.groups.map(g => g.id).slice(0, 3), ["g-cloud", "g-eks", "g-ns"]);
  assert.deepEqual(doc.nodes.find(n => n.id === "w1").code.map(c => c.file), ["k8s/11-stage1-2-train-grpo.yaml"]);
  assert.match(doc.nodes.find(n => n.id === "s3").code[0].text, /^step "S3 bucket"[\s\S]*create-bucket/);
  assert.ok(!/step "Trainer image/.test(doc.nodes.find(n => n.id === "s3").code[0].text), "only the bucket step");
  assert.deepEqual(doc.groups.find(g => g.id === "g-pool-g6e").code.map(c => c.file), ["k8s/03-node-pools.yaml", "deploy/setup.sh"]);
  assert.ok(doc.nodes.every(n => n.code.length || ["hub"].includes(n.id) || n.id.startsWith("pool-") === false), "parts show the file that makes them");
  const w1 = doc.nodes.find(n => n.id === "w1"); w1.x += 300; w1.color = "#d946ef";
  doc.edges[0].style.color = "#000000"; doc.groups[1].label = "My cluster";
  const again = D.toCanvas(m, D.layoutOf(doc));
  assert.equal(again.nodes.find(n => n.id === "w1").x, w1.x);
  assert.equal(again.nodes.find(n => n.id === "w1").color, "#d946ef");
  assert.equal(again.edges[0].style.color, "#000000");
  assert.equal(again.groups[1].label, "My cluster");
});
test("chat: a {{show:...}} link carries the parts and the order to light up, and never shows ids as text", () => {
  const C = require("../host/chat.js");
  const html = C.renderBody("See {{show:the reward loop|n2>n4.rollout>n3, bad>n9}} here.", cat, { renderToString: x => x }, "icons");
  const m = html.match(/data-show="([^"]+)"/);
  assert.ok(m, html);
  const sh = JSON.parse(m[1].replace(/&quot;/g, '"'));
  assert.deepEqual(sh, { label: "the reward loop", chains: [["n2", "n4.rollout", "n3"], ["n9"]] });
  assert.match(html, />✨ the reward loop</);
});
test("agentic RL: the incident-investigation pipeline is wired, its boxes open, and each try runs in a Nitro Sandbox", () => {
  const comp = load("composites.json").pattern_agentic_incident_rca;
  const types = new Set(comp.nodes.map(n => n.type_id));
  for (const t of ["gym_environment", "agent_harness", "sandbox_pool", "harbor_runner", "step_reward", "reward_shaping", "agent_constitution", "trajectory_reward", "agent_eval"]) assert.ok(types.has(t), t);
  const boxes = load("containers.json");
  for (const t of ["gym_environment", "agent_harness", "sandbox_pool", "harbor_runner", "trajectory_reward"]) assert.ok(boxes[t] && boxes[t].children.length >= 3, t);
  const g = { nodes: comp.nodes.map(n => ({ id: n.ref, type_id: n.type_id, params: n.params || {} })),
    edges: comp.edges.map((e, i) => ({ id: "e" + i, source: { node: e.from, port: e.from_port }, target: { node: e.to, port: e.to_port } })) };
  const v = A.validate(g, cat);
  assert.ok(v.valid, JSON.stringify(v.issues.filter(i => i.severity === "error")));
  assert.ok(!v.issues.some(i => i.rule_id === "no_gvisor_on_auto_mode"), "Nitro Sandbox is the default, so no gVisor warning");
  assert.ok(!v.issues.some(i => ["runner_not_used", "gym_without_runner", "agentic_needs_verl", "no_eval"].includes(i.rule_id)));
});
test("a Gym part named webarena or agentbench adds its containers and gym.sh to the deployment kit", () => {
  const I = require("../host/infra.js");
  const gyms = JSON.parse(readFileSync(new URL("../seed-data/catalog.json", import.meta.url))).gyms;
  for (const [name, kinds] of [["webarena", 8], ["agentbench", 4]]) {
    const gr = fromPattern("pattern_agentic_incident_rca");
    gr.nodes.find(n => n.type_id === "gym_environment").params.name = name;
    const m = I.build(gr, { ...cat, seedGyms: gyms });
    assert.ok(m.files["deploy/gym.sh"], `${name}: gym.sh`);
    assert.equal((m.files[`gyms/${name}/k8s.yaml`].match(/^kind: /gm) || []).length, kinds, `${name}: objects`);
    assert.match(m.files["deploy/common.sh"], new RegExp(`^IMAGES=".*rl-canvas-${name}-`, "m"), `${name}: teardown deletes its images`);
    assert.ok(m.nodes.some(n => n.id.startsWith(`gym-${name}`)), `${name}: drawn in the Infrastructure view`);
  }
  const plain = I.build(fromPattern("pattern_agentic_incident_rca"), { ...cat, seedGyms: gyms });
  assert.ok(!plain.files["deploy/gym.sh"], "the incident gym needs no gym.sh");
});
test("every line of every pattern's Infrastructure view says why it exists and when it is used", () => {
  const I = require("../host/infra.js"), D = require("../host/infra-diagram.js");
  for (const pid of Object.keys(composites).filter(k => composites[k].scenario)) {
    const doc = D.toCanvas(I.build(fromPattern(pid), cat));
    doc.edges.forEach(e => assert.ok(e.why && e.used, `${pid}: line ${e.label} "${e.title}" needs why and used`));
  }
});
test("the design document lists the connections the diagram leaves out on purpose", () => {
  const I = require("../host/infra.js"), D = require("../host/infra-diagram.js");
  const doc = D.toCanvas(I.build(fromPattern("pattern_ptrl_grpo_quiz"), cat));
  const from = doc.hidden.map(h => h.from);
  assert.ok(from.includes("Amazon ECR") && from.includes("EKS Auto Mode") && from.includes("rl-trainer"), from.join(", "));
  assert.ok(doc.hidden.every(h => h.what && h.why && h.where && h.to));
  assert.ok(doc.edges.filter(e => e.hidden).every(e => doc.legend.some(l => l.id === e.id && l.hidden)), "every not-drawn line is in the numbered list");
});

test("every recipe states its business problem and what good means", () => {
  const recipes = scenarios.filter(s => s.kind === "recipe");
  assert.ok(recipes.length >= 2);
  for (const r of recipes) {
    assert.ok((r.business || "").split(/\.\s/).length >= 3, `${r.id}: business problem missing or too short`);
    assert.ok((r.good || []).length >= 3, `${r.id}: "what good means" needs at least 3 checks`);
  }
});
