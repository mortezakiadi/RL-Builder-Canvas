/* RL Post-Training Canvas — assistant.
 * Pure functions over a design graph and the catalog. No network, no LLM, so
 * the same design always gets the same answer. Used by the host page and by
 * the Node tests (tests/assistant.test.mjs).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLAssistant = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const ONLINE = new Set(["ppo", "grpo", "rloo", "reinforce_pp", "online_dpo"]);
  const OFFLINE_PREF = new Set(["dpo", "ipo", "simpo", "orpo", "kto", "spin", "modpo"]);
  const NEEDS_GROUP = new Set(["grpo", "rloo"]);
  const GPU_GB = { "L4 24GB": 24, "A10G 24GB": 24, "L40S 48GB": 48, "A100 80GB": 80, "H100 80GB": 80, "H200 141GB": 141 };

  // Which component to suggest first for an empty input of a given type,
  // optionally depending on the trainer method that needs it.
  const PREFERRED = {
    model: ["base_model"],
    prompts: ["prompt_dataset", "curriculum_filter"],
    demos: ["sft_dataset", "rejection_sampler"],
    pref_pairs: ["preference_dataset", "ai_labeler", "pair_builder"],
    labels: ["binary_feedback_dataset"],
    ref_model: ["reference_model"],
    critic: ["value_model"],
    rollouts: ["rollout_engine"],
    metric: ["experiment_tracker"],
    compute: ["gpu_pool"],
    control: ["constitution"],
    reward_fn: {
      grpo: ["answer_verifier", "format_reward", "reward_combiner"], rloo: ["unit_test_reward", "answer_verifier"],
      ppo: ["reward_trainer", "reward_model_pretrained"], reinforce_pp: ["answer_verifier", "reward_model_pretrained"],
      online_dpo: ["llm_judge_reward", "reward_model_pretrained"], _: ["answer_verifier", "llm_judge_reward", "reward_model_pretrained"],
    },
  };

  // ---------------------------------------------------------------- graph view
  function view(graph, cat) {
    const nodes = (graph && graph.nodes) || [];
    const edges = (graph && graph.edges) || [];
    const byId = {};
    nodes.forEach(n => { byId[n.id] = n; });
    const comp = (n) => n && cat.components[n.type_id];
    const inEdges = (id, port) => edges.filter(e => e.target.node === id && (!port || e.target.port === port));
    const outEdges = (id, port) => edges.filter(e => e.source.node === id && (!port || e.source.port === port));
    const present = new Set();
    nodes.forEach(n => {
      present.add(n.type_id);
      ((n.container || {}).children || []).forEach(c => present.add(c.type_id));
    });
    const v = { nodes, edges, byId, comp, inEdges, outEdges, present, cat };
    nodes.forEach(n => boxSlots(v, n).forEach(s => { if (s.active) present.add(s.type_id); }));
    return v;
  }
  function param(n, key, cat) {
    if (n.params && key in n.params) return n.params[key];
    const ct = cat.components[n.type_id];
    const p = ct && (ct.params || []).find(x => x.key === key);
    return p ? p.default : undefined;
  }
  function name(v, n) { const ct = v.comp(n); return (n && n.label) || (ct && ct.display_name) || (n && n.type_id) || "?"; }
  function portRequired(n, p, cat) {
    const r = p.required;
    if (!r) return false;
    if (r === true) return true;
    const val = Number(param(n, r.param, cat));
    if (r.op === ">") return val > r.value;
    if (r.op === ">=") return val >= r.value;
    if (r.op === "==") return val === r.value;
    return false;
  }
  // What a trainer box holds: [{ref, type_id, role, active, external, params}].
  // A slot is inactive when its setting is off (GRPO's reference at beta 0) or
  // when a part is wired into the matching input from outside.
  function boxSlots(v, n) {
    const spec = (v.cat.containers || {})[n.type_id];
    if (!spec || !spec.rl || !n.container || !n.container.rl) return [];
    return spec.children.map(ch => {
      const port = Object.keys(spec.port_slots || {}).find(p => spec.port_slots[p] === ch.ref);
      const external = !!(port && v.inEdges(n.id, port).length);
      const c = ch.active_when;
      const on = !c || (() => { const x = Number(param(n, c.param, v.cat)); return c.op === ">" ? x > c.value : c.op === ">=" ? x >= c.value : x === c.value; })();
      return { ref: ch.ref, type_id: (n.container.slots || {})[ch.ref] || ch.type_id, role: ch.role, active: on && !external, external,
               params: (n.container.params || {})[ch.ref] || {} };
    });
  }
  function missingInputs(v) {
    const out = [];
    v.nodes.forEach(n => {
      const ct = v.comp(n); if (!ct) return;
      const spec = (v.cat.containers || {})[n.type_id];
      const boxPorts = spec && spec.rl && n.container && n.container.rl ? spec.port_slots || {} : {};
      (ct.ports || []).filter(p => p.direction === "in").forEach(p => {
        if (portRequired(n, p, v.cat) && !boxPorts[p.name] && !v.inEdges(n.id, p.name).length) out.push({ node: n, port: p });
      });
    });
    return out;
  }
  // Walk upstream through any input port and return every ancestor node.
  function ancestors(v, id, seen = new Set()) {
    v.inEdges(id).forEach(e => {
      if (seen.has(e.source.node)) return;
      seen.add(e.source.node);
      ancestors(v, e.source.node, seen);
    });
    return seen;
  }
  function upstreamOf(v, id, port) {
    const e = v.inEdges(id, port)[0];
    return e ? v.byId[e.source.node] : null;
  }
  // Follow model edges back to the node that produced this model, skipping
  // adapters, so "same starting checkpoint" can be compared.
  function modelRoot(v, n) {
    let cur = n, guard = 0;
    while (cur && guard++ < 50) {
      const ct = v.comp(cur);
      if (!ct) return cur;
      if (["lora_adapter", "qlora_adapter", "model_merge", "model_registry_rl", "reference_model", "value_model"].includes(cur.type_id)) {
        const up = upstreamOf(v, cur.id, "in_model");
        if (!up) return cur;
        cur = up;
      } else return cur;
    }
    return cur;
  }
  function trainers(v) { return v.nodes.filter(n => { const ct = v.comp(n); return ct && ct.method; }); }
  function methods(v) { return trainers(v).map(n => v.comp(n).method); }
  function family(v) {
    const ms = methods(v);
    if (ms.some(m => ONLINE.has(m))) return "online";
    if (ms.some(m => OFFLINE_PREF.has(m))) return "offline_pref";
    if (ms.includes("sft") || ms.includes("reward")) return "sft";
    if (v.present.has("best_of_n") || v.present.has("rollout_engine")) return "inference";
    return "none";
  }
  // True when the trainer's model input passes through a LoRA/QLoRA adapter,
  // directly or via an earlier trainer stage. Only the model path counts.
  function hasLoraUpstream(v, trainer, depth = 0) {
    let cur = upstreamOf(v, trainer.id, "in_model"), guard = 0;
    while (cur && guard++ < 50 && depth < 20) {
      if (cur.type_id === "lora_adapter" || cur.type_id === "qlora_adapter") return true;
      if (v.comp(cur) && v.comp(cur).method) return hasLoraUpstream(v, cur, depth + 1);
      cur = upstreamOf(v, cur.id, "in_model");
    }
    return false;
  }

  // ---------------------------------------------------------------- coverage
  function coverage(graph, cat) {
    const v = view(graph, cat);
    const fam = family(v);
    const has = {};
    v.nodes.forEach(n => { const ct = v.comp(n); if (ct && ct.stage) has[ct.stage] = true; if (ct && ct.general) has.__general = true; });
    if (fam === "online") has.rollout = true;            // online trainers generate their own rollouts
    if (fam === "inference" && v.present.has("eval_prompt_set")) has.data = true;  // no training data needed, only prompts to answer
    if (fam === "offline_pref" && (v.present.has("preference_dataset") || v.present.has("binary_feedback_dataset")
      || v.present.has("ai_labeler") || v.present.has("pair_builder") || v.present.has("human_labeling"))) has.reward = true;
    // SPIN's signal is built in: the real answer is preferred over the model's own answer.
    if (v.present.has("spin_trainer")) { has.reward = true; has.rollout = true; }
    const req = {
      online: ["data", "base", "reward", "optimize", "rollout", "eval"],
      offline_pref: ["data", "base", "reward", "optimize", "eval"],
      sft: ["data", "base", "optimize", "eval"],
      inference: ["data", "base", "reward", "rollout", "eval"],
      none: ["data", "base", "optimize"],
    }[fam];
    const rec = ["ablation", "infra"];
    const stages = (cat.stages || []).map(s => {
      let status = has[s.id] ? "done" : (req.includes(s.id) ? "missing" : (rec.includes(s.id) ? "recommended" : "optional"));
      if (!has[s.id] && fam === "sft" && s.id === "reward") status = "n/a";
      if (!has[s.id] && (fam === "sft" || fam === "offline_pref") && s.id === "rollout") status = "n/a";
      return { id: s.id, label: s.label, hint: s.hint, status };
    });
    const need = stages.filter(s => s.status !== "optional" && s.status !== "n/a");
    const weight = (s) => (req.includes(s.id) ? 2 : 1);
    const total = need.reduce((a, s) => a + weight(s), 0);
    const got = need.filter(s => s.status === "done").reduce((a, s) => a + weight(s), 0);
    const missingInputsN = missingInputs(v).length;
    let score = total ? Math.round(100 * got / total) : 0;
    if (missingInputsN) score = Math.max(0, score - Math.min(30, missingInputsN * 6));
    return { family: fam, methods: methods(v), stages, score, missingInputs: missingInputsN, nodeCount: v.nodes.length };
  }

  // ---------------------------------------------------------------- suggest
  function candidatesFor(v, ptype, method) {
    let pref = PREFERRED[ptype];
    if (pref && !Array.isArray(pref)) pref = pref[method] || pref._;
    const seen = new Set(), out = [];
    (pref || []).forEach(id => { if (v.cat.components[id] && !seen.has(id)) { seen.add(id); out.push(id); } });
    // anything else whose output can feed this type
    Object.values(v.cat.components).forEach(ct => {
      if (ct.general || seen.has(ct.id)) return;
      if ((ct.ports || []).some(p => p.direction === "out" && (v.cat.allow[p.port_type] || []).includes(ptype))) { seen.add(ct.id); out.push(ct.id); }
    });
    return out;
  }
  function stageSuggestions(v, cov) {
    const out = [];
    const want = {
      data: ["prompt_dataset", "sft_dataset", "preference_dataset"], base: ["base_model"], reward: ["answer_verifier", "llm_judge_reward"],
      optimize: ["sft_trainer", "grpo_trainer", "dpo_trainer"], rollout: ["rollout_engine"], eval: ["eval_prompt_set", "benchmark_eval", "win_rate_eval"],
      ablation: ["ablation_sweep", "seed_replicates"], infra: ["fw_trl", "gpu_pool"], deploy: ["model_merge", "serve_policy"],
    };
    cov.stages.forEach(s => {
      if (s.status === "missing" || s.status === "recommended") {
        (want[s.id] || []).forEach(id => {
          if (v.present.has(id) || !v.cat.components[id]) return;
          out.push({ type_id: id, stage: s.id, required: s.status === "missing", reason: `${s.status === "missing" ? "Missing" : "Recommended"} stage: ${s.label}. ${s.hint}` });
        });
      }
    });
    return out;
  }
  function suggestNext(graph, cat, max = 5) {
    const v = view(graph, cat);
    const picks = [], seen = new Set();
    const push = (type_id, reason) => {
      if (seen.has(type_id) || !cat.components[type_id]) return;
      seen.add(type_id); picks.push({ type_id, display_name: cat.components[type_id].display_name, reason });
    };
    if (!v.nodes.length) {
      push("base_model", "Every pipeline starts from a model.");
      push("prompt_dataset", "Online RL (GRPO, PPO, RLOO) learns from prompts only.");
      push("sft_dataset", "SFT learns from example answers.");
      push("preference_dataset", "DPO and reward models learn from chosen/rejected pairs.");
      push("binary_feedback_dataset", "KTO learns from thumbs up/down.");
      return { suggestions: picks, message: "" };
    }
    // 1. fill required inputs that are still empty
    missingInputs(v).forEach(({ node, port }) => {
      const method = (v.comp(node) || {}).method;
      const cands = candidatesFor(v, port.port_type, method);
      const existing = v.nodes.find(n => n.id !== node.id && cands.includes(n.type_id));
      if (existing) {
        push(existing.type_id, `${name(v, existing)} is already on the canvas: connect it into ${name(v, node)}'s ${port.label || port.name.replace(/^in_/, "")} input.`);
      } else if (cands[0]) {
        push(cands[0], `${name(v, node)} needs a ${port.port_type.replace("_", " ")} input.`);
      }
    });
    // 2. pipeline stages that are missing or recommended
    const cov = coverage(graph, cat);
    stageSuggestions(v, cov).sort((a, b) => b.required - a.required).forEach(s => push(s.type_id, s.reason));
    // 3. components related to what is already there
    v.nodes.forEach(n => { const ct = v.comp(n); (ct && ct.related || []).forEach(r => { if (!v.present.has(r)) push(r, `Often used with ${ct.display_name}.`); }); });
    return picks.length ? { suggestions: picks.slice(0, max), message: "" } : { suggestions: [], message: "No suggestions: the design covers every stage." };
  }

  // ---------------------------------------------------------------- missing
  function analyzeMissing(graph, cat) {
    const v = view(graph, cat);
    if (!v.nodes.length) return { items: [], message: "Add at least one component, or drop a pattern, to see what is missing." };
    const items = [];
    missingInputs(v).forEach(({ node, port }) => {
      const method = (v.comp(node) || {}).method;
      const cands = candidatesFor(v, port.port_type, method);
      const existing = v.nodes.find(n => n.id !== node.id && cands.includes(n.type_id));
      if (existing) { items.push({ ref: existing.type_id, is_category: false, existing: existing.id, connect: { node: node.id, port: port.name }, explanation: `${name(v, node)} needs its ${port.label || port.name.replace(/^in_/, "")} input (${port.port_type}). ${name(v, existing)} is already on the canvas: connect it.` }); return; }
      const c = cands[0];
      if (c) items.push({ ref: c, is_category: false, connect: { node: node.id, port: port.name }, explanation: `${name(v, node)} cannot run without its ${port.label || port.name.replace(/^in_/, "")} input (${port.port_type}). Add ${cat.components[c].display_name} and connect it.` });
    });
    const cov = coverage(graph, cat);
    stageSuggestions(v, cov).filter(s => s.required).forEach(s => {
      if (!items.some(i => i.ref === s.type_id)) items.push({ ref: s.type_id, is_category: false, explanation: s.reason });
    });
    rlChecks(v).filter(i => i.add).forEach(i => {
      if (!items.some(x => x.ref === i.add)) items.push({ ref: i.add, is_category: false, explanation: i.message });
    });
    generalRules(v).forEach(i => items.push(i.item));
    const seen = new Set();
    const uniq = items.filter(i => { const k = i.ref + i.explanation; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 20);
    return uniq.length ? { items: uniq } : { items: [], message: "No gaps found. Run Validate to check hyperparameters and wiring." };
  }

  // Must-have rules inherited from the original canvas (general components).
  function generalRules(v) {
    const out = [];
    const cats = new Set([...v.present].map(t => (v.cat.components[t] || {}).category));
    const match = (b) => (b.any_type || []).some(t => v.present.has(t)) || (b.any_category || []).some(c => cats.has(c));
    (v.cat.rules || []).forEach(r => {
      if (!match(r.applies_when) || match(r.requires_present)) return;
      const first = (r.requires_present.any_type || [])[0];
      out.push({ issue: { rule_id: r.id, severity: r.severity, message: r.message, node_id: "" },
                 item: { ref: first || (r.requires_present.any_category || [])[0], is_category: !first, explanation: r.message } });
    });
    return out;
  }

  // ---------------------------------------------------------------- RL checks
  // Each finding: {rule_id, severity: error|warning, message, node_id, add?: type_id, fix?}
  function rlChecks(v) {
    const out = [];
    const cat = v.cat;
    const P = (n, k) => param(n, k, cat);
    // ---- agentic RL: an agent that acts in several steps with tools
    const runners = v.nodes.filter(n => n.type_id === "harbor_runner");
    if (runners.length || v.present.has("gym_environment")) {
      runners.forEach(r => { if (!v.edges.some(e => e.source.node === r.id && (v.comp(v.byId[e.target.node]) || {}).method))
        out.push({ rule_id: "runner_not_used", severity: "warning", node_id: r.id, message: `${name(v, r)} is not connected to a trainer, so its scored tries train nothing. Connect it to the trainer's add-ons port.` }); });
      if (!runners.length) out.push({ rule_id: "gym_without_runner", severity: "warning", node_id: "", add: "harbor_runner",
        message: "The gym needs a runner and a sandbox pool to hold each try. Add Runner (Harbor) and Sandbox Pool." });
      if (v.present.has("fw_trl") && !v.present.has("fw_verl")) out.push({ rule_id: "agentic_needs_verl", severity: "warning", node_id: "", add: "fw_verl",
        message: "Multi-turn tries with tool calls need veRL's Agent Loop. TRL's GRPO trains on single answers." });
      v.nodes.filter(n => n.type_id === "reward_shaping" && P(n, "potential_based") === false).forEach(n => out.push({ rule_id: "shaping_not_potential", severity: "warning", node_id: n.id,
        message: `${name(v, n)} is not potential-based, so its extra points can change which behaviour is best: the agent may learn to collect them instead of finishing the task.` }));
      v.nodes.filter(n => n.type_id === "sandbox_pool" && /gVisor|Firecracker/.test(P(n, "isolation") || "")).forEach(n => out.push({ rule_id: "no_gvisor_on_auto_mode", severity: "warning", node_id: n.id,
        message: "EKS Auto Mode nodes cannot run gVisor or your own Firecracker, so the deployment kit runs each try in a Nitro Sandbox instead: a small virtual machine per pod, built into Auto Mode from Kubernetes 1.36. Set Isolation to Nitro Sandbox to match." }));
      // The agent deploy kit reads each setting once. Where two parts hold the same number, they must agree,
      // and options the kit cannot run yet are named, so the design never shows what will not happen.
      const g = v.nodes.find(n => n.type_id === "grpo_trainer"), run = runners[0];
      const harness = v.nodes.find(n => n.type_id === "agent_harness"), steps = v.nodes.find(n => n.type_id === "step_reward");
      const traj = v.nodes.find(n => n.type_id === "trajectory_reward");
      const err = (id, rule, message) => out.push({ rule_id: rule, severity: "error", node_id: id, message });
      if (g && run) {
        const sl = Object.fromEntries(boxSlots(v, g).map(x => [x.ref, x]));
        const SP = (ref, k) => { const x = sl[ref]; if (!x) return undefined; if ((x.params || {})[k] !== undefined) return x.params[k];
          const d = ((v.cat.components[x.type_id] || {}).params || []).find(p => p.key === k); return d ? d.default : undefined; };
        const G = Number(P(run, "tries_per_task"));
        if (Number(P(g, "num_generations")) !== G)
          err(g.id, "agent_group_size_match", `${name(v, g)}'s "Group size G" is ${P(g, "num_generations")} but ${name(v, run)}'s "Tries per task" is ${G}. The tries of one task are the group, so set both to the same number.`);
        if (sl.rollout && SP("rollout", "vllm_mode") === "colocate")
          err(g.id, "agent_rollout_server", `The agents call a separate vLLM server on its own GPU, so the Rollout Engine's "vLLM mode" must be server.`);
        if (harness) {
          const mt = Number(P(harness, "max_tokens"));
          if (Number(P(g, "max_completion_length")) !== mt)
            err(g.id, "agent_reply_length_match", `${name(v, g)}'s "Max completion tokens" (${P(g, "max_completion_length")}) and ${name(v, harness)}'s "Most tokens per reply" (${mt}) are the same limit. Set both to the same number.`);
        }
        const per = Number(P(g, "per_device_train_batch_size")) * Number(P(g, "gradient_accumulation_steps"));
        if (G > 0 && per % G !== 0)
          err(g.id, "agent_batch_multiple", `${name(v, g)} trains on ${per} tries per update ("Answers per GPU per micro-batch" x "Gradient accumulation steps"), which is not a whole number of groups of ${G}. Use a multiple of ${G}.`);
        if (traj) {
          const then = P(traj, "normalize"), sr = P(g, "scale_rewards");
          const pair = { "z-score per group": "group", "GRPO group baseline": "none" }[then];
          if (pair ? sr !== pair : true)
            err(g.id, "agent_scaling_match", pair ? `${name(v, traj)}'s "Then" is "${then}", so ${name(v, g)}'s "Reward scaling" must be "${pair}".`
              : `${name(v, traj)}'s "Then" is "none" (no group baseline), which GRPO cannot use: it always compares a try with its group. Set "Then" to "z-score per group" or "GRPO group baseline".`);
        }
        if (!v.edges.some(e => e.target.node === g.id && e.target.port === "in_model" && (v.byId[e.source.node] || {}).type_id === "lora_adapter"))
          err(g.id, "agent_needs_lora", `The agent deploy kit trains a LoRA adapter and sends it to the vLLM server after each step. Put a LoRA Adapter between the model and ${name(v, g)}.`);
      }
      if (steps && traj) {
        const m = String(P(traj, "weights") || "").match(/steps\s+([-0-9.]+)/);
        if (m && Number(m[1]) !== Number(P(steps, "weight")))
          err(steps.id, "agent_step_weight_match", `${name(v, steps)}'s "Weight" is ${P(steps, "weight")} but ${name(v, traj)}'s "Objective weights" give steps ${m[1]}. They are the same weight; set both to the same number.`);
      }
      if (harness && P(harness, "format") !== "OpenAI tool calls")
        err(harness.id, "agent_format_not_built", `${name(v, harness)}: the deploy kit reads tool calls in the OpenAI format only. "${P(harness, "format")}" is not built yet.`);
      if (harness && P(harness, "context") === "summarise old turns")
        err(harness.id, "agent_summary_not_built", `${name(v, harness)}: "summarise old turns" is not built in the deploy kit yet. Use "keep all turns" or "drop oldest tool results".`);
      // These settings describe the built-in incident gym, whose grader, progress measure and world are code.
      // A different text here would not change what runs, so the deploy refuses it until that gym is editable.
      const gymNode = v.nodes.find(n => n.type_id === "gym_environment");
      const builtIn = !gymNode || P(gymNode, "name") === "incident-investigation";
      const DESCRIBES = [["gym_environment", "world"], ["gym_environment", "grader"], ["gym_environment", "tools"], ["step_reward", "checks"], ["reward_shaping", "progress"]];
      if (builtIn) DESCRIBES.forEach(([tp, key]) => v.nodes.filter(n => n.type_id === tp).forEach(n => {
        const d = ((v.cat.components[tp] || {}).params || []).find(p => p.key === key);
        if (d && P(n, key) !== d.default) err(n.id, "agent_builtin_gym_text", `${name(v, n)}: "${d.label}" describes the built-in incident gym, whose rules are code. Writing a different text here does not change them yet; set it back to "${d.default}".`);
      }));
      v.nodes.filter(n => n.type_id === "agent_constitution" && P(n, "scope") !== "every action and the whole run").forEach(n =>
        err(n.id, "agent_rule_scope_not_built", `${name(v, n)}: the deploy kit's judge reads every action of a try at once and counts the broken rules for the whole try. "${P(n, "scope")}" on its own is not built yet.`));
      if (steps && P(steps, "how") !== "rules in code")
        err(steps.id, "step_scorer_not_built", `${name(v, steps)}: "${P(steps, "how")}" is not built in the deploy kit yet. Today the gym's grader scores each turn by its rules in code.`);
    }
    // TRL trainers: the rollout engine in the box runs inside TRL, so only TRL's own options can apply.
    trainers(v).forEach(t => {
      const fwNode = v.edges.filter(e => e.target.node === t.id && e.target.port === "in_addons").map(e => v.byId[e.source.node]).find(n => n && /^fw_/.test(n.type_id));
      if (fwNode && fwNode.type_id !== "fw_trl") return;
      if (v.present.has("harbor_runner")) return;
      const r = boxSlots(v, t).find(x => x.ref === "rollout" && x.active); if (!r) return;
      const RP = (k) => { if ((r.params || {})[k] !== undefined) return r.params[k]; const d = ((v.cat.components[r.type_id] || {}).params || []).find(p => p.key === k); return d ? d.default : undefined; };
      const mode = RP("vllm_mode"), dt = RP("dtype");
      if (RP("engine") === "vLLM" && mode === "colocate" && dt && dt !== "auto")
        out.push({ rule_id: "trl_colocate_dtype", severity: "error", node_id: t.id, message: `${name(v, t)}: in colocate mode TRL's vLLM uses the model's own number format, so the Rollout Engine's "Generation dtype" must be auto. Use server mode to set it.` });
      if (RP("engine") === "SGLang")
        out.push({ rule_id: "trl_sglang_not_built", severity: "error", node_id: t.id, message: `${name(v, t)}: TRL generates with vLLM or with Hugging Face generate. SGLang in the Rollout Engine is not built for TRL designs.` });
    });
    const tr = trainers(v);
    tr.forEach(t => {
      const ct = v.comp(t), m = ct.method, nm = name(v, t);
      // group size
      if (NEEDS_GROUP.has(m) && Number(P(t, "num_generations")) < 2)
        out.push({ rule_id: "group_size", severity: "error", node_id: t.id, message: `${nm}: group size must be at least 2. With one answer per prompt there is nothing to compare, so every advantage is 0.` });
      // temperature
      if (NEEDS_GROUP.has(m) && Number(P(t, "temperature")) < 0.5)
        out.push({ rule_id: "low_temperature", severity: "warning", node_id: t.id, message: `${nm}: temperature ${P(t, "temperature")} makes the answers in a group nearly identical, so most groups have zero reward variance. Try 0.7 to 1.0.` });
      // PPO KL
      if (m === "ppo" && Number(P(t, "kl_coef")) === 0)
        out.push({ rule_id: "ppo_no_kl", severity: "warning", node_id: t.id, message: `${nm}: KL coefficient is 0. With a learned reward model this usually ends in reward hacking. Start at 0.05.` });
      // learning rate vs LoRA
      const lr = Number(P(t, "learning_rate"));
      if (Number.isFinite(lr)) {
        const lora = hasLoraUpstream(v, t);
        if (lora && lr < 1e-5 && m !== "reward")
          out.push({ rule_id: "lora_lr_low", severity: "warning", node_id: t.id, message: `${nm} trains a LoRA adapter at learning rate ${lr}. LoRA usually needs about 10x the full fine-tuning rate; try ${(lr * 10).toExponential(0)}.` });
        if (!lora && lr > 1e-4 && m !== "reward")
          out.push({ rule_id: "full_ft_lr_high", severity: "warning", node_id: t.id, message: `${nm}: learning rate ${lr} is high for full fine-tuning; it can destroy what the model already knows. Typical is 1e-6 to 2e-5.` });
      }
      // hyperparameter usual ranges
      (ct.params || []).forEach(p => {
        const val = Number(P(t, p.key));
        if (p.rec && (p.type === "number" || p.type === "int") && Number.isFinite(val) && (val < p.rec[0] || val > p.rec[1]) && p.key !== "learning_rate")
          out.push({ rule_id: "param_range", severity: "warning", node_id: t.id, message: `${nm}: ${p.label} = ${val} is outside the usual range ${p.rec[0]} to ${p.rec[1]}.` });
      });
      // reference must be the same checkpoint the policy starts from
      const refNode = upstreamOf(v, t.id, "in_ref");
      const polNode = upstreamOf(v, t.id, "in_model");
      if (refNode && polNode) {
        const r = modelRoot(v, refNode), pr = modelRoot(v, polNode);
        if (r && pr && r.id !== pr.id)
          out.push({ rule_id: "ref_mismatch", severity: "warning", node_id: refNode.id, message: `${name(v, refNode)} is frozen from ${name(v, r)}, but ${nm} starts from ${name(v, pr)}. The KL / DPO term should measure distance from the policy's own starting point.` });
      }
      // off-policy preference data without SFT first
      if ((m === "dpo" || m === "ipo" || m === "simpo") && polNode) {
        const root = modelRoot(v, polNode);
        const sftBefore = root && v.comp(root) && v.comp(root).method === "sft";
        const dataNode = upstreamOf(v, t.id, "in_pairs");
        const onPolicy = dataNode && (["ai_labeler", "pair_builder", "human_labeling"].includes(dataNode.type_id) || (dataNode.type_id === "preference_dataset" && P(dataNode, "written_by") === "the model being trained"));
        if (!sftBefore && !onPolicy && root && root.type_id === "base_model")
          out.push({ rule_id: "offpolicy_no_sft", severity: "warning", node_id: t.id, add: "sft_trainer", message: `${nm} learns from pairs that your model did not write. Results are usually much better after an SFT stage on the chosen answers.` });
      }
      // SPIN starts from a model fine-tuned on the same demonstrations (Chen et al. 2024)
      if (m === "spin" && polNode) {
        const root = modelRoot(v, polNode);
        const sftBefore = root && v.comp(root) && v.comp(root).method === "sft";
        if (!sftBefore && root && root.type_id === "base_model")
          out.push({ rule_id: "spin_no_sft", severity: "warning", node_id: t.id, add: "sft_trainer", message: `${nm} starts from ${name(v, root)} with no SFT stage. The SPIN paper starts from a model fine-tuned on the same demonstrations; otherwise the first round mostly repeats SFT.` });
      }
      // KTO weight balance (TRL docs: ratio between 1:1 and 4:3)
      if (m === "kto") {
        const d = upstreamOf(v, t.id, "in_labels");
        if (d && d.type_id === "binary_feedback_dataset") {
          const r = Number(P(d, "desirable_ratio")), dw = Number(P(t, "desirable_weight")), uw = Number(P(t, "undesirable_weight"));
          if (r > 0 && r < 1 && uw > 0) {
            const ratio = (dw * r) / (uw * (1 - r));
            if (ratio < 1 || ratio > 4 / 3) {
              const suggest = Math.round(((1 - r) / r) * uw * 100) / 100;
              out.push({ rule_id: "kto_balance", severity: "warning", node_id: t.id, message: `${nm}: (desirable_weight ${dw} x ${Math.round(r * 100)}% good) : (undesirable_weight ${uw} x ${Math.round((1 - r) * 100)}% bad) = ${ratio.toFixed(2)} : 1. The TRL docs ask for 1:1 to 4:3. Set desirable_weight to about ${suggest}.` });
            }
          }
        }
      }
      // a verifier needs the hidden reference column in the prompts
      if (ONLINE.has(m) || m === "reward") {
        const rw0 = upstreamOf(v, t.id, m === "online_dpo" ? "in_judge" : "in_reward");
        const rTypes = rw0 ? new Set([rw0.type_id, ...[...ancestors(v, rw0.id)].map(id => v.byId[id].type_id)]) : new Set();
        let pr = upstreamOf(v, t.id, "in_prompts"), guard = 0;
        while (pr && pr.type_id !== "prompt_dataset" && guard++ < 10) pr = upstreamOf(v, pr.id, "in_prompts");
        if (pr && pr.type_id === "prompt_dataset") {
          const ref = String(P(pr, "reference"));
          if (rTypes.has("answer_verifier") && !ref.startsWith("answer"))
            out.push({ rule_id: "verifier_needs_answers", severity: "warning", node_id: pr.id, message: `${name(v, pr)} has no hidden reference answers, but ${nm} is rewarded by an Answer Verifier, which needs them. Set its "Hidden reference answers" to the answer column.` });
          if (rTypes.has("unit_test_reward") && !ref.startsWith("tests"))
            out.push({ rule_id: "tests_need_tests", severity: "warning", node_id: pr.id, message: `${name(v, pr)} has no hidden tests, but ${nm} is rewarded by the Unit-Test Executor. Set its "Hidden reference answers" to the tests column.` });
        }
      }
      // reward signal shape
      if (ONLINE.has(m)) {
        const rewardAnc = [];
        const rw = upstreamOf(v, t.id, m === "online_dpo" ? "in_judge" : "in_reward");
        if (rw) { rewardAnc.push(rw); ancestors(v, rw.id).forEach(id => rewardAnc.push(v.byId[id])); }
        const types = new Set(rewardAnc.map(n => n.type_id));
        if (types.has("llm_judge_reward") && !types.has("length_penalty"))
          out.push({ rule_id: "judge_no_length", severity: "warning", node_id: t.id, add: "length_penalty", message: `${nm} is rewarded by an LLM judge with no length penalty. Judges tend to reward longer answers, so length usually grows.` });
        const verifiable = ["answer_verifier", "unit_test_reward"];
        if (rewardAnc.length && rewardAnc.every(n => verifiable.includes(n.type_id) || n.type_id === "reward_combiner") && types.has("answer_verifier") && !types.has("format_reward"))
          out.push({ rule_id: "verifier_no_format", severity: "warning", node_id: t.id, add: "format_reward", message: `${nm} gets only a correctness reward. Add a small format reward so answers land where the verifier looks, and check the answer distribution for collapse.` });
      }
      // what the box holds
      boxSlots(v, t).forEach(s => {
        if (s.ref === "groupfilter" && s.type_id === "dynamic_group_filter") {
          const fw = v.inEdges(t.id, "in_addons").map(e => v.byId[e.source.node]).find(n => n && (cat.frameworks || {})[n.type_id]);
          if (!fw || fw.type_id !== "fw_verl")
            out.push({ rule_id: "group_filter_framework", severity: "warning", node_id: t.id, message: `${nm} drops same-reward groups during training, but ${fw ? cat.frameworks[fw.type_id].name : "TRL (the default export)"} has no such option. veRL's DAPO recipe does (filter_groups). Use veRL, or rely on the Difficulty Filter before training.` });
        }
        if (s.ref === "rollout" && s.active && s.params.engine === "SGLang") {
          const fw = v.inEdges(t.id, "in_addons").map(e => v.byId[e.source.node]).find(n => n && (cat.frameworks || {})[n.type_id]);
          if (!fw || fw.type_id === "fw_trl")
            out.push({ rule_id: "rollout_engine_framework", severity: "warning", node_id: t.id, message: `${nm} generates with SGLang, but the TRL export generates with vLLM or plain generate. Pick vLLM, or run this stage on veRL.` });
        }
      });
      // framework support
      v.inEdges(t.id, "in_addons").forEach(e => {
        const f = v.byId[e.source.node];
        const fw = f && (cat.frameworks || {})[f.type_id];
        if (!fw) return;
        if (fw.methods.includes(m)) return;
        if ((fw.experimental || []).includes(m))
          out.push({ rule_id: "framework_experimental", severity: "warning", node_id: t.id, message: `${fw.name} runs ${ct.display_name} only from its experimental package; its API may change between versions.` });
        else out.push({ rule_id: "framework_unsupported", severity: "error", node_id: t.id, message: `${fw.name} does not list ${ct.display_name}. Use ${Object.values(cat.frameworks).filter(x => x.methods.includes(m) || (x.experimental || []).includes(m)).map(x => x.name).join(" or ") || "another framework"}.` });
      });
    });
    // evaluating on training prompts
    v.nodes.filter(n => ["benchmark_eval", "win_rate_eval", "safety_eval"].includes(n.type_id)).forEach(ev => {
      const src = upstreamOf(v, ev.id, "in_prompts");
      if (!src) return;
      const feedsTrainer = v.outEdges(src.id).some(e => { const tn = v.byId[e.target.node]; return tn && v.comp(tn) && (v.comp(tn).method || tn.type_id === "curriculum_filter" || tn.type_id === "rollout_engine"); });
      if (src.type_id === "prompt_dataset" || feedsTrainer)
        out.push({ rule_id: "eval_on_train", severity: "error", node_id: ev.id, add: "eval_prompt_set", message: `${name(v, ev)} measures on ${name(v, src)}, which is training data. Use Held-out Eval Prompts instead, or the score is memorisation.` });
    });
    // same judge for training and evaluation
    const trainJudges = v.nodes.filter(n => n.type_id === "llm_judge_reward").map(n => String(P(n, "judge")).trim().toLowerCase());
    v.nodes.filter(n => n.type_id === "win_rate_eval").forEach(n => {
      if (trainJudges.includes(String(P(n, "judge")).trim().toLowerCase()))
        out.push({ rule_id: "same_judge", severity: "warning", node_id: n.id, message: `${name(v, n)} uses the same judge that produced the training reward. The policy has learned to please that judge, so the win rate is inflated. Use a different judge.` });
    });
    // no evaluation at all for a training design
    if (tr.length && !v.nodes.some(n => ["benchmark_eval", "win_rate_eval", "human_eval", "safety_eval", "final_checker", "custom_eval", "agent_eval"].includes(n.type_id)))
      out.push({ rule_id: "no_eval", severity: "warning", node_id: "", add: "benchmark_eval", message: "Nothing measures the trained model on held-out prompts, so there is no evidence it improved." });
    // online RL without monitoring
    if (tr.some(t => ONLINE.has(v.comp(t).method)) && !v.present.has("reward_hacking_monitor") && !v.present.has("experiment_tracker"))
      out.push({ rule_id: "no_monitor", severity: "warning", node_id: "", add: "experiment_tracker", message: "Online RL with nothing tracking reward, KL and length. Reward hacking is only visible on those curves." });
    // ablation
    if (tr.length && !v.present.has("ablation_sweep") && !v.present.has("seed_replicates"))
      out.push({ rule_id: "no_ablation", severity: "warning", node_id: "", add: "seed_replicates", message: "One run with one seed cannot show that a change helped. Add seed replicates (3 or more) or an ablation sweep." });
    // memory estimate
    out.push(...memoryCheck(v));
    return out;
  }

  // Rough memory estimate (bytes per parameter): trained weights with Adam in
  // mixed precision about 16, frozen bf16 copy 2, LoRA-trained base 2 (QLoRA 0.6).
  // This is a planning estimate, not a measurement; activations and the KV
  // cache come on top.
  function memoryCheck(v) {
    const out = [];
    const gpus = v.nodes.filter(n => n.type_id === "gpu_pool");
    if (!gpus.length) return out;
    const totalGb = gpus.reduce((a, g) => a + (GPU_GB[param(g, "gpu", v.cat)] || 48) * Number(param(g, "count", v.cat) || 1), 0);
    const P = (n, k) => param(n, k, v.cat);
    trainers(v).forEach(t => {
      const m = v.comp(t).method;
      const pol = upstreamOf(v, t.id, "in_model");
      const root = pol && modelRoot(v, pol);
      let base = root;
      let guard = 0;
      while (base && v.comp(base) && v.comp(base).method && guard++ < 20) base = modelRoot(v, upstreamOf(v, base.id, "in_model"));
      if (!base || base.type_id !== "base_model") return;
      const b = Number(P(base, "size_b")) || 1;
      let chain = pol, lora = false, q = false;
      while (chain && guard++ < 60) { if (chain.type_id === "lora_adapter") lora = true; if (chain.type_id === "qlora_adapter") { lora = true; q = true; } chain = upstreamOf(v, chain.id, "in_model"); }
      let gb = b * (lora ? (q ? 0.6 : 2) : 16);
      const parts = [`policy ${gb.toFixed(0)} GB`];
      const ref = upstreamOf(v, t.id, "in_ref");
      const slots = Object.fromEntries(boxSlots(v, t).map(s => [s.ref, s]));
      const boxRef = slots.ref && slots.ref.active && slots.ref.type_id !== "ref_precomputed";
      const shareLora = lora && (ref ? P(ref, "share_weights_lora") : (slots.ref && slots.ref.type_id === "reference_model" && slots.ref.params.share_weights_lora !== false));
      if ((ref || boxRef) && !shareLora) { gb += b * 2; parts.push(`reference ${(b * 2).toFixed(0)} GB`); }
      if (upstreamOf(v, t.id, "in_critic") || (slots.critic && slots.critic.active)) { gb += b * 16; parts.push(`critic ${(b * 16).toFixed(0)} GB`); }
      if (slots.rollout && slots.rollout.active && slots.rollout.params.engine === "vLLM" && slots.rollout.params.vllm_mode !== "server") { gb += b * 2; parts.push(`vLLM copy ${(b * 2).toFixed(0)} GB`); }
      if (m === "ppo") { gb += b * 2; parts.push(`reward model ${(b * 2).toFixed(0)} GB`); }
      if (gb > totalGb * 0.85)
        out.push({ rule_id: "memory_estimate", severity: "warning", node_id: t.id, message: `${name(v, t)}: rough estimate ${gb.toFixed(0)} GB (${parts.join(", ")}) against ${totalGb} GB of GPU memory, before activations. Add LoRA/QLoRA, more GPUs, or ZeRO-3 with offload.` });
    });
    return out;
  }

  // ---------------------------------------------------------------- validate
  function validate(graph, cat) {
    const v = view(graph, cat);
    const issues = [];
    // edges still legal
    v.edges.forEach(e => {
      const s = v.byId[e.source.node], t = v.byId[e.target.node];
      const sc = v.comp(s), tc = v.comp(t); if (!sc || !tc) return;
      const sp = (sc.ports || []).find(p => p.name === e.source.port), tp = (tc.ports || []).find(p => p.name === e.target.port);
      if (sp && tp && !(cat.allow[sp.port_type] || []).includes(tp.port_type))
        issues.push({ rule_id: "connection_compatibility", severity: "error", node_id: t.id, message: `${name(v, s)} outputs ${sp.port_type}, which ${name(v, t)}'s ${tp.name.replace(/^in_/, "")} input cannot take.` });
    });
    // required inputs
    missingInputs(v).forEach(({ node, port }) => {
      const cond = port.required && port.required !== true ? ` (required because ${port.required.param} ${port.required.op} ${port.required.value})` : "";
      issues.push({ rule_id: "required_input", severity: "error", node_id: node.id, message: `${name(v, node)} has nothing connected to its ${port.label || port.name.replace(/^in_/, "")} input (${port.port_type})${cond}.` });
    });
    // connectivity
    if (v.nodes.length >= 2) {
      const adj = {}; v.nodes.forEach(n => { adj[n.id] = new Set(); });
      v.edges.forEach(e => { if (adj[e.source.node] && adj[e.target.node]) { adj[e.source.node].add(e.target.node); adj[e.target.node].add(e.source.node); } });
      const seen = new Set(); let groups = 0;
      v.nodes.forEach(n => { if (seen.has(n.id)) return; groups++; const st = [n.id]; seen.add(n.id); while (st.length) { const u = st.pop(); adj[u].forEach(w => { if (!seen.has(w)) { seen.add(w); st.push(w); } }); } });
      // Add-on pieces (frameworks, sweeps, GPUs) floating alone are a lighter problem.
      v.nodes.forEach(n => { if (!adj[n.id].size) issues.push({ rule_id: "disconnected_component", severity: "warning", node_id: n.id, message: `${name(v, n)} is not connected to anything.` }); });
      if (groups > 1) issues.push({ rule_id: "fragmented_design", severity: "warning", node_id: "", message: `The design has ${groups} separate pieces. Connect them so data flows end to end.` });
    }
    rlChecks(v).forEach(i => issues.push({ rule_id: i.rule_id, severity: i.severity, node_id: i.node_id, message: i.message }));
    generalRules(v).forEach(r => issues.push(r.issue));
    const order = { error: 0, warning: 1 };
    issues.sort((a, b) => (order[a.severity] - order[b.severity]) || a.rule_id.localeCompare(b.rule_id) || String(a.node_id).localeCompare(String(b.node_id)));
    const valid = !issues.some(i => i.severity === "error");
    return { valid, issues, message: issues.length ? `${issues.length} issue(s) found.` : "Design is valid." };
  }

  // ---------------------------------------------------------------- explain
  const METHOD_TEXT = {
    sft: "supervised fine-tuning", reward: "reward-model training", ppo: "PPO (online RL with a critic)", grpo: "GRPO (online RL, group-relative advantages)",
    rloo: "RLOO (online RL, leave-one-out baseline)", reinforce_pp: "REINFORCE++", dpo: "DPO (offline preferences)", ipo: "IPO", simpo: "SimPO (reference-free preferences)",
    orpo: "ORPO (single-stage SFT + preferences)", kto: "KTO (thumbs up/down)", online_dpo: "Online DPO (on-policy pairs judged live)",
    spin: "SPIN (self-play: real answers against the model's own)",
    modpo: "MODPO (multi-objective DPO with a margin from the other objectives)", soup: "a model soup (weight average of models trained for different goals)",
  };
  function stageOrder(v) {
    // trainers in data-flow order
    const tr = trainers(v);
    const depth = (n, seen = new Set()) => { if (seen.has(n.id)) return 0; seen.add(n.id); const ups = v.inEdges(n.id).map(e => v.byId[e.source.node]).filter(Boolean); return ups.length ? 1 + Math.max(...ups.map(u => depth(u, seen))) : 0; };
    return tr.map(t => ({ t, d: depth(t) })).sort((a, b) => a.d - b.d).map(x => x.t);
  }
  function explain(graph, cat) {
    const v = view(graph, cat);
    if (!v.nodes.length) return { summary: "The canvas is empty.", strengths: [], issues: [], next_steps: ["Open Scenarios and drop a pattern, or use Which method? to pick one."] };
    const cov = coverage(graph, cat);
    const order = stageOrder(v);
    const famText = { online: "an online RL pipeline", offline_pref: "an offline preference-tuning pipeline", sft: "a supervised fine-tuning pipeline", inference: "an inference-time selection setup (no training)", none: "a pipeline with no trainer yet" }[cov.family];
    let summary = `This is ${famText}`;
    if (order.length) summary += ` with ${order.length} training stage${order.length > 1 ? "s" : ""}: ` + order.map(t => METHOD_TEXT[v.comp(t).method] || v.comp(t).display_name).join(", then ") + ".";
    else summary += ".";
    summary += ` Pipeline coverage is ${cov.score}%.`;
    const strengths = [];
    if (v.present.has("eval_prompt_set")) strengths.push("Evaluation uses a held-out prompt set.");
    if (v.present.has("answer_verifier") || v.present.has("unit_test_reward")) strengths.push("The reward includes a check that code can verify, which is hard to game.");
    if (v.present.has("curriculum_filter")) strengths.push("Prompts are filtered by difficulty, so groups carry learning signal.");
    if (v.present.has("reward_hacking_monitor")) strengths.push("A monitor watches for reward hacking.");
    if (v.present.has("ablation_sweep") || v.present.has("seed_replicates")) strengths.push("Ablations or seeds are planned, so gains can be attributed.");
    if (order.length > 1 && v.comp(order[0]).method === "sft") strengths.push("SFT comes first, so later stages start from a policy that already follows the format.");
    if (v.present.has("lora_adapter") || v.present.has("qlora_adapter")) strengths.push("LoRA keeps memory low and lets you run more experiments.");
    if (v.present.has("final_checker")) strengths.push("Winners are scored by an independent checker, not by the scorer that picked them.");
    const val = validate(graph, cat);
    const issues = val.issues.slice(0, 6).map(i => ({
      severity: i.severity === "error" ? "error" : "warning",
      title: i.rule_id.replace(/_/g, " "),
      detail: i.message,
      fix: fixFor(i, v),
    }));
    const next = [];
    cov.stages.filter(s => s.status === "missing").forEach(s => next.push(`Add the ${s.label} stage: ${s.hint}`));
    cov.stages.filter(s => s.status === "recommended").forEach(s => next.push(`Consider ${s.label}: ${s.hint}`));
    if (!next.length) next.push("Export the code and run the smallest version first (a few hundred prompts) to check the curves before scaling.");
    return { summary, strengths, issues, next_steps: next.slice(0, 5) };
  }
  function fixFor(i, v) {
    const map = {
      required_input: "Click What's missing and add the suggested component, then connect it.",
      group_size: "Set the group size to 4 or more.", low_temperature: "Raise the rollout temperature to about 1.0.",
      ppo_no_kl: "Set the KL coefficient to 0.05, or add a KL Penalty to Reference.", lora_lr_low: "Raise the learning rate about 10x.",
      full_ft_lr_high: "Lower the learning rate, or add a LoRA Adapter before the trainer.", ref_mismatch: "Connect the Reference Model to the same model that feeds the trainer.",
      offpolicy_no_sft: "Add an SFT Trainer before this stage.", kto_balance: "Change desirable_weight as suggested.", judge_no_length: "Add a Length Penalty and combine it with the judge.",
      verifier_no_format: "Add a Format Reward and combine it with the verifier.", framework_unsupported: "Swap the framework node.",
      eval_on_train: "Add Held-out Eval Prompts and connect them to the evaluator instead.", same_judge: "Change the evaluation judge to a different model.",
      no_eval: "Add Held-out Eval Prompts and a Benchmark or Win-Rate evaluator.", no_monitor: "Add an Experiment Tracker and a Reward-Hacking Monitor.",
      no_ablation: "Add Seed Replicates (3) to the trainer's add-ons.", memory_estimate: "Add a LoRA or QLoRA adapter, or more GPUs.",
      disconnected_component: "Connect it, or delete it.", connection_compatibility: "Remove the connection; hover the ports to see what each accepts.",
      param_range: "Check the value; the properties panel shows the usual range.",
    };
    return map[i.rule_id] || "";
  }

  // ---------------------------------------------------------------- guide / recommend
  const STOP = new Set(["i", "want", "to", "learn", "the", "a", "an", "of", "how", "works", "work", "understand", "show", "me", "build", "explain", "about", "is", "in", "on", "for", "and", "with", "my", "model", "train", "training", "improve", "make", "using", "use"]);
  function tokens(text) { return new Set(String(text || "").toLowerCase().match(/[a-z0-9+\-]+/g)?.filter(t => !STOP.has(t)) || []); }
  function resolveGoal(text, paths) {
    const toks = tokens(text);
    if (!toks.size) return null;
    const low = String(text).toLowerCase();
    let best = null, bestScore = 0;
    (paths || []).forEach(p => {
      let score = 0;
      (p.keywords || []).forEach(k => { const kl = k.toLowerCase(); if (kl.includes(" ") ? low.includes(kl) : toks.has(kl)) score += kl.includes(" ") ? 4 : 3; });
      const title = (p.title || "").toLowerCase();
      toks.forEach(t => { if (title.includes(t)) score += 1; });
      if (p.scenario) score += 0.5;  // prefer RL scenarios over general paths on ties
      if (score > bestScore) { best = p; bestScore = score; }
    });
    return bestScore >= 3 ? best : null;
  }
  function recommend(a) {
    // a = {signal, online, compute, task}
    const one = a.compute === "one";
    const pick = (id, why, alts = []) => ({ scenario: id, why, alternatives: alts });
    switch (a.signal) {
      case "demos":
        return pick(a.task === "math" || a.task === "code" ? "rejection_sampling_ft" : "sft_baseline",
          a.task === "math" || a.task === "code" ? "You have examples and a checkable task: start with SFT, then let the model write more examples and keep only the correct ones." : "With example answers only, SFT is the right first stage. Collect preferences next.",
          ["sft_baseline", "rejection_sampling_ft", "spin_self_play"]);
      case "pairs":
        if (a.online === "yes" && !one && a.compute === "cluster") return pick("classic_rlhf_ppo", "Pairs plus a cluster and online sampling: train a reward model and run PPO.", ["sft_then_dpo", "iterative_dpo"]);
        if (one) return pick("orpo_single_stage", "Pairs on one GPU: ORPO does SFT and preference learning in one stage with no reference model.", ["sft_then_dpo"]);
        if (a.online === "yes") return pick("iterative_dpo", "Pairs and some online budget: iterative DPO regenerates pairs from the policy between rounds.", ["sft_then_dpo", "classic_rlhf_ppo"]);
        return pick("sft_then_dpo", "Pairs, offline: SFT then DPO is stable and cheap.", ["orpo_single_stage", "iterative_dpo"]);
      case "thumbs": return pick("kto_thumbs", "Single answers marked good or bad: KTO learns from that shape directly.", ["sft_then_dpo"]);
      case "checker":
        if (a.online === "no") return pick("rejection_sampling_ft", "A checker but no online budget: sample many answers, keep the correct ones, fine-tune.", ["best_of_n_prm"]);
        if (a.task === "code") return pick("rloo_code", "Code with tests: RLOO works with as few as 2 samples per problem.", ["grpo_rlvr"]);
        return pick("grpo_rlvr", "A checker and online sampling: GRPO with verifiable rewards needs no critic and no reward model.", ["rloo_code", "rejection_sampling_ft"]);
      case "judge":
        if (a.online === "no") return pick("iterative_dpo", "A judge or reward model offline: score sampled answers and train DPO on best-vs-worst pairs.", ["best_of_n_prm"]);
        return pick("online_dpo_judge", "A judge and online sampling: Online DPO builds fresh pairs every step.", ["iterative_dpo", "classic_rlhf_ppo"]);
      case "rules": return pick("rlaif_constitutional", "Written rules only: let an AI labeler apply them to your model's answers, then train DPO.", ["online_dpo_judge"]);
      default: return pick("sft_baseline", "Start simple.");
    }
  }

  // ---------------------------------------------------------------- ask
  // Match a free-text question to concepts, then to icons. Typos are forgiven a little.
  const ASK_STOP = new Set(["what", "is", "the", "a", "an", "of", "in", "how", "does", "do", "why", "explain", "me", "about", "and", "to", "for", "with", "are", "it", "on", "works", "work", "tell", "can", "you", "i", "my", "show", "learn", "mean", "means", "use"]);
  function askTokens(t) { return (String(t || "").toLowerCase().match(/[a-z0-9+\-]+/g) || []).filter(x => !ASK_STOP.has(x)); }
  function near(a, b) {  // edit distance <= 1 for words of 5+ letters, so "advanate" finds "advantage" only if close
    if (a === b) return true;
    if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 2) return false;
    const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n] <= 2;
  }
  function ask(question, concepts, cat) {
    const low = " " + String(question || "").toLowerCase().replace(/[^a-z0-9+\- ]+/g, " ") + " ";
    const toks = askTokens(question);
    const scored = (concepts || []).map(c => {
      let s = 0;
      (c.keywords || []).forEach(k => {
        const kl = k.toLowerCase();
        if (/[ -]/.test(kl)) { if (low.includes(" " + kl + " ") || low.includes(" " + kl)) s += 4; }
        else if (toks.includes(kl)) s += 3;
        else if (toks.some(t => near(t, kl))) s += 2;
      });
      askTokens(c.title).forEach(w => { if (toks.includes(w)) s += 1; });
      return { c, s };
    }).filter(x => x.s >= 3).sort((a, b) => b.s - a.s);
    const icons = Object.values(cat.components).filter(c => !c.internal).map(c => {
      const words = askTokens(c.display_name + " " + c.id.replace(/_/g, " "));
      const s = toks.reduce((a, t) => a + (words.includes(t) ? 2 : (words.some(w => near(t, w)) ? 1 : 0)), 0) + (c.general ? 0 : 0.5);
      return { id: c.id, s };
    }).filter(x => x.s >= 2).sort((a, b) => b.s - a.s).slice(0, 6).map(x => x.id);
    return { concepts: scored.slice(0, 3).map(x => x.c), icons };
  }

  return { ask, boxSlots: (g, c, n) => boxSlots(view(g, c), n), coverage, suggestNext, analyzeMissing, validate, explain, resolveGoal, recommend, missingInputsOf: (g, c) => missingInputs(view(g, c)), _view: view, _param: param };
});
