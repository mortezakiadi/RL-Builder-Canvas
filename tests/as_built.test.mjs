// Run: node tests/as_built.test.mjs
// Drawing against the code that really runs (the "as-built" check). The agent recipes are drawn by
// hand in tools/, and the deploy kit in kit/agentic is written by hand, so they can drift apart.
// This test fails when they do:
//   1. every data flow the kit's code really performs has a line on the drawing of every agent recipe
//      that has both parts, and the code still contains the line of evidence for that flow;
//   2. every line on those drawings (other than add-ons such as a framework or GPUs) is a flow the
//      code performs, so the drawing never shows data that does not move;
//   3. every setting the kit's code reads from its environment is either set by the deploy files from
//      a part's setting, or is wiring (an address, a path) listed below with the reason;
//   4. every setting on those parts, and on the pieces inside their boxes, either reaches the deploy
//      (the agent config reads it) or has a Validate rule that refuses a value the kit cannot run yet,
//      or is listed below as deployment plumbing with the reason. So the saved recipe's value is what
//      runs, and any other value a person picks is either run or refused with a reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const composites = JSON.parse(read("data/composites.json"));
// What the code does, with one line of evidence each (a file and a string that must be in it).
const FLOWS = [
  { from: "task_set", to: "gym_environment", carries: "the incident specs the gym builds its world from", file: "kit/agentic/gym/server.py", has: "incidents.json" },
  { from: "gym_environment", to: "agent_harness", carries: "the gym's tools over MCP", file: "kit/agentic/agent/agent.py", has: "streamablehttp_client(GYM_URL)" },
  { from: "agent_harness", to: "harbor_runner", carries: "the agent container in each trial pod", file: "kit/agentic/k8s/trial-scaledjob.yaml", has: "- name: agent" },
  { from: "sandbox_pool", to: "harbor_runner", carries: "one pod per try, started from the queue", file: "kit/agentic/k8s/trial-scaledjob.yaml", has: "kind: ScaledJob" },
  { from: "harbor_runner", to: "step_reward", carries: "each try's saved trajectory, read turn by turn", file: "kit/agentic/trainer/trainer.py", has: "def per_turn_rows(traj" },
  { from: "harbor_runner", to: "trajectory_reward", carries: "each try's saved trajectory", file: "kit/agentic/trainer/trainer.py", has: "agent/trajectory.json" },
  { from: "harbor_runner", to: "grpo_trainer", carries: "the finished, graded tries", file: "kit/agentic/trainer/trainer.py", has: "wait_results(" },
  { from: "gym_environment", to: "trajectory_reward", carries: "the grader's outcome", file: "kit/agentic/trainer/trainer.py", has: 'outcome = float(result["reward"])' },
  { from: "step_reward", to: "trajectory_reward", carries: "the step points", file: "kit/agentic/trainer/trainer.py", has: "G_steps = aggregate(" },
  { from: "reward_shaping", to: "trajectory_reward", carries: "the shaping terms", file: "kit/agentic/trainer/trainer.py", has: "G_shaping = aggregate(" },
  { from: "agent_constitution", to: "trajectory_reward", carries: "the broken-rule count", file: "kit/agentic/trainer/trainer.py", has: "def broken_rules(" },
  { from: "trajectory_reward", to: "grpo_trainer", carries: "one score per run", file: "kit/agentic/trainer/trainer.py", has: "def run_score(" },
  { from: "task_set", to: "grpo_trainer", carries: "the training tasks", file: "kit/agentic/trainer/trainer.py", has: 'v["split"] == "train"' },
  { from: "base_model", to: "lora_adapter", carries: "the starting model's frozen weights", file: "kit/agentic/trainer/trainer.py", has: "AutoModelForCausalLM.from_pretrained(MODEL" },
  { from: "lora_adapter", to: "grpo_trainer", carries: "the model with its trainable LoRA matrices", file: "kit/agentic/trainer/trainer.py", has: "model = get_peft_model(base, LoraConfig(" },
  { from: "grpo_trainer", to: "agent_eval", carries: "the trained adapter", file: "kit/agentic/trainer/trainer.py", has: "model.save_pretrained(" },
  { from: "task_set", to: "agent_eval", carries: "the held-out tasks", file: "kit/agentic/trainer/trainer.py", has: 'v["split"] == "eval"' },
];
// Lines that plug something in instead of carrying data: the framework, GPUs and the like.
const ADDON_PORTS = new Set(["in_addons"]);
// Settings the code reads that are wiring, not design choices: where things are, not what they do.
const WIRING = {
  LOGS_DIR: "the folder inside the pod where each container writes its log",
  TRUTH_FILE: "where the grader's answer key sits inside the grader container",
  INCIDENTS: "where the incident specs sit inside the gym container",
  SYNC_URL: "the address of the vLLM weight-sync sidecar inside the cluster",
  LLM_BASE_URL: "the address of the agent's vLLM server inside the cluster",
  GYM_URL: "the gym's address inside the same pod",
  HOSTNAME: "set by Kubernetes for every pod",
  QUEUE_URL: "the SQS queue setup.sh creates",
  BUCKET: "the S3 bucket setup.sh creates",
  RLC_MAX_STEPS: "set by run.sh for the short trial run before the full run",
  GYM_PORT: "the gym's port inside the pod (8000); the laptop test (layer 3) picks a free one",
  INSTRUCTIONS: "where the task instructions sit inside the runner image",
  ADAPTERS_DIR: "the volume the sync sidecar shares with vLLM",
  VLLM_URL: "vLLM's address inside the same pod",
  SYNC_PORT: "the sync sidecar's port (8001)",
  CFG_DIR: "where the trainer's ConfigMap is mounted (/cfg)",
};
const AGENT_RECIPES = Object.entries(composites).filter(([, c]) => c.nodes.some(n => n.type_id === "harbor_runner"));
test("there are agent recipes to check", () => assert.ok(AGENT_RECIPES.length >= 3, `found ${AGENT_RECIPES.length}`));
test("every flow the kit performs still has its evidence in the code", () => {
  const stale = FLOWS.filter(f => !read(f.file).includes(f.has));
  assert.deepEqual(stale.map(f => `${f.from} -> ${f.to}: "${f.has}" is no longer in ${f.file}`), []);
});
test("every flow the kit performs is a line on every agent recipe that has both parts", () => {
  const missing = [];
  for (const [id, c] of AGENT_RECIPES) {
    const type = Object.fromEntries(c.nodes.map(n => [n.ref, n.type_id]));
    for (const f of FLOWS) {
      if (!c.nodes.some(n => n.type_id === f.from) || !c.nodes.some(n => n.type_id === f.to)) continue;
      if (!c.edges.some(e => type[e.from] === f.from && type[e.to] === f.to)) missing.push(`${id}: no line ${f.from} -> ${f.to} (${f.carries})`);
    }
  }
  assert.deepEqual(missing, []);
});
test("every data line on the agent recipes is a flow the kit performs", () => {
  const extra = [];
  for (const [id, c] of AGENT_RECIPES) {
    const type = Object.fromEntries(c.nodes.map(n => [n.ref, n.type_id]));
    for (const e of c.edges) {
      if (ADDON_PORTS.has(e.to_port) && type[e.from] !== "harbor_runner") continue;
      if (!FLOWS.some(f => f.from === type[e.from] && f.to === type[e.to])) extra.push(`${id}: line ${type[e.from]} -> ${type[e.to]} moves nothing in the kit`);
    }
  }
  assert.deepEqual(extra, []);
});
test("every setting the kit reads is set from the design or is listed wiring", () => {
  const files = [];
  const walk = (dir) => readdirSync(new URL(dir, root)).forEach(n => { const p = `${dir}/${n}`; if (statSync(new URL(p, root)).isDirectory()) { if (n !== "__pycache__") walk(p); } else if (n.endsWith(".py")) files.push(p); });
  walk("kit/agentic");
  const reads = new Map();
  for (const f of files) for (const m of read(f).matchAll(/os\.environ(?:\.get)?[\[(]"([A-Z0-9_]+)"/g)) reads.set(m[1], f);
  const deploy = read("host/infra.js") + readdirSync(new URL("kit/agentic/k8s", root)).map(n => read(`kit/agentic/k8s/${n}`)).join("\n");
  // Set from the design: the deploy files substitute the value from a part's setting when run.sh renders them.
  const fromDesign = (v) => new RegExp(`s\\|[\\\\"]*${v}[\\\\"]*\\|`).test(deploy);
  const unset = [...reads].filter(([v]) => !WIRING[v] && !fromDesign(v)).map(([v, f]) => `${v}, read by ${f}, is not set from any part's setting`);
  assert.deepEqual(unset, []);
});

// Settings about where and how the cluster runs, not about how the model learns.
const PLUMBING = {
  "base_model.size_b": "used to size the GPUs; the model id decides what is loaded",
  "task_set.source": "where the tasks are kept; the kit always ships the gym's own task folder",
  "task_set.example": "an example shown to people; the tasks themselves are the dataset",
  "gym_environment.name": "picks the gym; another name adds that gym's containers or a warning",
  "sandbox_pool.scaler": "KEDA on queue length is how the kit starts pods",
  "sandbox_pool.network": "the kit's network policy allows only the model server",
  "harbor_runner.store": "where finished tries are written; the bucket setup.sh makes",
  "harbor_runner.policy_server": "the agents call the kit's vLLM server",
  "agent_eval.metrics": "a list of what the evaluation reports",
  "fw_verl.version": "the framework the guide names; the kit has its own trainer",
  "rollout_engine.engine": "the agent kit serves the model with vLLM",
  "reference_model.share_weights_lora": "the kit's reference is always the base without the adapter",
  "trajectory_reward.weights": "read by the reward config (weights text)",
};
test("every setting on the agent recipes reaches the deploy, is refused when it cannot run, or is plumbing", () => {
  const comps = Object.fromEntries(JSON.parse(read("data/components.json")).map(c => [c.id, c]));
  const containers = JSON.parse(read("data/containers.json"));
  const infra = read("host/infra.js"), checks = read("host/assistant.js");
  const reached = (k) => new RegExp(`[PS]\\([^)]*"${k}"\\)`).test(infra);
  const refused = (k) => new RegExp(`"${k}"`).test(checks.slice(checks.indexOf("agentic RL: an agent that acts"), checks.indexOf("const tr = trainers(v);")));
  const orphans = new Set();
  for (const [, c] of AGENT_RECIPES) for (const n of c.nodes) {
    // A box shows only some of a piece's settings ("show"); the rest are the trainer's own.
    const types = [[n.type_id, null], ...(((containers[n.type_id] || {}).children) || []).map(ch => [ch.type_id, ch.show || null])];
    for (const [tp, show] of types) for (const p of ((comps[tp] || {}).params || []).filter(p => !show || show.includes(p.key))) {
      const id = `${tp}.${p.key}`;
      if (!PLUMBING[id] && !reached(p.key) && !refused(p.key)) orphans.add(`${id} ("${p.label}") is shown but neither reaches the deploy nor is checked`);
    }
  }
  assert.deepEqual([...orphans].sort(), []);
});

// The quiz recipe runs on TRL: a setting reaches the script when it has a TRL name (passed to GRPOConfig),
// when host/recipe.js reads it, or when Validate refuses what TRL cannot run.
const TRL_PLUMBING = {
  "base_model.size_b": "used to size the GPUs; the model id decides what is loaded",
  "prompt_dataset.format": "describes the prompt column; TRL reads both forms, and a prompt builder always makes chat messages",
  "prompt_dataset.reference": "describes which extra columns the scorer uses; TRL passes every column to it",
  "reference_model.share_weights_lora": "only applies with a LoRA adapter, which this recipe does not use",
  "project_code.folder": "packed by setup.sh", "project_code.python_path": "set as PYTHONPATH by the job",
  "gpu_pool.gpu": "picks the machines", "gpu_pool.count": "picks the machines",
  "rollout_engine.engine": "vLLM turns on use_vllm; Validate refuses SGLang for TRL",
};
test("every setting the quiz recipe shows reaches the TRL script or is refused", () => {
  const comps = Object.fromEntries(JSON.parse(read("data/components.json")).map(c => [c.id, c]));
  const containers = JSON.parse(read("data/containers.json"));
  const code = read("host/recipe.js") + read("host/infra.js"), checks = read("host/assistant.js");
  const used = (k) => new RegExp(`(?:P\\([^)]*"${k}"\\)|params\\.${k}\\b|params \\|\\| \\{\\}\\)\\.${k}\\b|\\bp\\.${k}\\b)`).test(code) || new RegExp(`"${k}"`).test(checks);
  const orphans = [];
  for (const n of composites.pattern_ptrl_grpo_quiz.nodes) {
    const types = [[n.type_id, null], ...(((containers[n.type_id] || {}).children) || []).map(ch => [ch.type_id, ch.show || null])];
    for (const [tp, show] of types) for (const p of ((comps[tp] || {}).params || []).filter(p => !show || show.includes(p.key))) {
      const id = `${tp}.${p.key}`;
      if (!p.trl && !TRL_PLUMBING[id] && !used(p.key)) orphans.push(`${id} ("${p.label}")`);
    }
  }
  assert.deepEqual([...new Set(orphans)].sort(), []);
});
