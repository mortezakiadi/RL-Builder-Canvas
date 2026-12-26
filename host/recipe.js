/* RL Post-Training Canvas — recipe export.
 * Turns a design into (1) a framework-neutral recipe JSON and (2) a runnable
 * TRL starting script, one block per training stage in data-flow order.
 * Class names, imports, argument names and defaults follow the TRL docs
 * (main, v1.20.0) as checked on 2026-12-21. The script is a starting point:
 * dataset columns and reward functions still need your data's field names.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLRecipe = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const CLASS = {
    sft: ["SFTConfig", "SFTTrainer"], reward: ["RewardConfig", "RewardTrainer"], grpo: ["GRPOConfig", "GRPOTrainer"], rloo: ["RLOOConfig", "RLOOTrainer"],
    dpo: ["DPOConfig", "DPOTrainer"], ipo: ["DPOConfig", "DPOTrainer"], spin: ["DPOConfig", "DPOTrainer"], kto: ["KTOConfig", "KTOTrainer"], ppo: ["PPOConfig", "PPOTrainer"],
    orpo: ["ORPOConfig", "ORPOTrainer"], online_dpo: ["OnlineDPOConfig", "OnlineDPOTrainer"], simpo: ["CPOConfig", "CPOTrainer"],
  };
  const DATA_PORT = { sft: "in_demos", reward: "in_pairs", grpo: "in_prompts", rloo: "in_prompts", dpo: "in_pairs", ipo: "in_pairs", kto: "in_labels",
    ppo: "in_prompts", orpo: "in_pairs", online_dpo: "in_prompts", simpo: "in_pairs", reinforce_pp: "in_prompts", spin: "in_demos", modpo: "in_pairs" };

  function build(graph, cat) {
    const A = (typeof RLAssistant !== "undefined") ? RLAssistant : require("./assistant.js");
    const v = A._view(graph, cat);
    const P = (n, k) => A._param(n, k, cat);
    const up = (id, port) => { const e = v.inEdges(id, port)[0]; return e ? v.byId[e.source.node] : null; };
    const trainers = v.nodes.filter(n => v.comp(n) && v.comp(n).method);
    // topological order of trainers
    const depth = (n, seen = new Set()) => { if (seen.has(n.id)) return 0; seen.add(n.id); const u = v.inEdges(n.id).map(e => v.byId[e.source.node]).filter(Boolean); return u.length ? 1 + Math.max(...u.map(x => depth(x, seen))) : 0; };
    trainers.sort((a, b) => depth(a) - depth(b));
    const outDir = {};
    trainers.forEach((t, i) => { outDir[t.id] = `stage${i + 1}-${v.comp(t).method}`; });

    function datasetOf(t, port) {
      let n = up(t.id, port), guard = 0;
      const chain = [];
      let ric = null;
      while (n && guard++ < 30) {
        chain.push(n);
        const ct = v.comp(n);
        if (n.type_id === "ric_data" && !ric) ric = { rewards: allRewards(n, "in_rewards"), names: String(P(n, "names") || "").split(",").map(x => x.trim()).filter(Boolean), decimals: Number(P(n, "decimals") ?? 2) };
        const ds = (ct.params || []).find(p => p.key === "dataset");
        if (ds) return { dataset: P(n, "dataset"), size: (ct.params || []).some(p => p.key === "size") ? Number(P(n, "size")) || null : null, prompt_builder: (ct.params || []).some(p => p.key === "prompt_builder") ? (P(n, "prompt_builder") || "") : "", via: chain.map(x => v.comp(x).display_name), ...(ric ? { ric } : {}) };
        const inPort = (ct.ports || []).find(p => p.direction === "in" && ["prompts", "demos", "pref_pairs", "labels", "rollouts"].includes(p.port_type));
        if (!inPort) return { dataset: null, generated: ct.display_name, via: chain.map(x => v.comp(x).display_name) };
        n = up(n.id, inPort.name);
      }
      return { dataset: null, via: chain.map(x => v.comp(x).display_name) };
    }
    function modelOf(t) {
      let n = up(t.id, "in_model"), guard = 0;
      let lora = null, qlora = null;
      while (n && guard++ < 30) {
        if (n.type_id === "lora_adapter") lora = lora || n;
        if (n.type_id === "qlora_adapter") qlora = qlora || n;
        if (n.type_id === "base_model" || n.type_id === "teacher_model") return { id: P(n, "model_id"), lora, qlora };
        if (outDir[n.id]) return { id: outDir[n.id], fromStage: true, lora, qlora };
        n = up(n.id, "in_model");
      }
      return { id: "MODEL_ID", lora, qlora };
    }
    function defaults(n) { const o = {}; (v.comp(n).params || []).forEach(p => { o[p.key] = p.default; }); return o; }
    function evalModel(n) { const m = up(n.id, "in_model"); return m && outDir[m.id] ? outDir[m.id] : (m ? P(m, "model_id") || null : null); }
    function rewardsOf(t, port, direct) {
      const r = direct || up(t.id, port); if (!r) return [];
      if (r.type_id === "reward_combiner" || r.type_id === "reward_normalizer") return v.inEdges(r.id).map(e => v.byId[e.source.node]).filter(Boolean).flatMap(x => ["reward_combiner", "reward_normalizer", "lagrangian_reward", "reward_trainer"].includes(x.type_id) ? rewardsOf(null, null, x) : [{ ...x, params: { ...defaults(x), ...(x.params || {}) } }]);
      if (r.type_id === "reward_trainer" && outDir[r.id]) return [{ type_id: "__stage_rm", dir: outDir[r.id] }];
      if (r.type_id === "lagrangian_reward") {
        const constraints = v.inEdges(r.id, "in_constraints").map(e => v.byId[e.source.node]).filter(Boolean)
          .map(c => ({ id: c.id, params: { ...defaults(c), ...(c.params || {}) }, cost: rewardsOf({ id: c.id }, "in_cost") }));
        return [{ type_id: "lagrangian_reward", id: r.id, params: { ...defaults(r), ...(r.params || {}) }, objective: rewardsOf({ id: r.id }, "in_objective"), constraints }];
      }
      return [{ ...r, params: { ...defaults(r), ...(r.params || {}) } }];
    }
    // every reward wired into a port that takes several (RiC objectives, MODPO margins), each flattened
    function allRewards(n, port) { return v.inEdges(n.id, port).map(e => v.byId[e.source.node]).filter(Boolean).flatMap(x => rewardsOf({ id: "__one" }, null, x)); }
    const stages = trainers.map(t => {
      const ct = v.comp(t), m = ct.method;
      const args = {};
      (ct.params || []).forEach(p => { if (p.trl || p.key === "learning_rate") args[p.trl || p.key] = P(t, p.key); });
      if (m === "ipo") args.loss_type = ["ipo"];
      if (m === "simpo") {
        // TRL's simpo_gamma is the absolute margin; the canvas stores the paper's gamma/beta ratio.
        const beta = Number(P(t, "beta"));
        Object.assign(args, { loss_type: "simpo", cpo_alpha: 0.0, beta, simpo_gamma: Math.round(beta * Number(P(t, "gamma_ratio")) * 1000) / 1000 });
      }
      if (m === "sft") {
        const tmpl = up(t.id, "in_demos");
        if (tmpl && tmpl.type_id === "chat_template") { args.assistant_only_loss = !!P(tmpl, "assistant_only_loss"); args.packing = !!P(tmpl, "packing"); }
      }
      // what the trainer box holds
      let refCheckpoint = null, groupFilter = null, vllmServer = null;
      (A.boxSlots ? A.boxSlots(graph, cat, t) : []).forEach(sl => {
        if (sl.ref === "ref" && sl.active) {
          if (sl.type_id === "ref_precomputed") args.precompute_ref_log_probs = true;
          if (sl.type_id === "ref_refreshed") { args.sync_ref_model = true; args.ref_model_sync_steps = sl.params.sync_steps ?? 512; args.ref_model_mixup_alpha = sl.params.mixup_alpha ?? 0.6; }
          if (sl.type_id === "ref_checkpoint") refCheckpoint = sl.params.model_id || "REFERENCE_MODEL_ID";
        }
        if (sl.ref === "groupfilter" && sl.type_id === "dynamic_group_filter") groupFilter = { enable: true, metric: sl.params.metric || "acc", max_num_gen_batches: sl.params.max_num_gen_batches ?? 10 };
        if (sl.ref === "rollout" && sl.active && sl.params.engine === "vLLM" && ["grpo", "rloo", "online_dpo"].includes(m)) {
          args.use_vllm = true; args.vllm_mode = sl.params.vllm_mode || "colocate";
          if (args.vllm_mode === "colocate") args.vllm_gpu_memory_utilization = sl.params.gpu_memory_utilization ?? 0.3;
          // The rollout engine's own settings: top-p and the context length are TRL options; samples per prompt,
          // temperature and new tokens are the trainer's own (Validate makes the two agree).
          if (sl.params.top_p != null && Number(sl.params.top_p) !== 1) args.top_p = Number(sl.params.top_p);
          if (args.vllm_mode === "colocate" && sl.params.max_model_len) args.vllm_max_model_length = Number(sl.params.max_model_len);
          vllmServer = { gpu_memory_utilization: Number(sl.params.gpu_memory_utilization ?? 0.9), max_model_len: sl.params.max_model_len ? Number(sl.params.max_model_len) : null, dtype: sl.params.dtype || "auto" };
        }
      });
      // add-ons: SFT anchor -> multi-loss DPO, vLLM mode
      v.inEdges(t.id, "in_addons").forEach(e => {
        const a = v.byId[e.source.node]; if (!a) return;
        if (a.type_id === "nll_anchor" && (m === "dpo")) { args.loss_type = [String(P(t, "loss_type")), "sft"]; args.loss_weights = [1.0, Number(P(a, "alpha"))]; }
        if (a.type_id === "vllm_colocate" && (m === "grpo" || m === "rloo" || m === "online_dpo")) { args.use_vllm = true; args.vllm_mode = P(a, "mode"); if (P(a, "mode") === "colocate") args.vllm_gpu_memory_utilization = P(a, "gpu_memory_utilization"); }
      });
      if (m === "dpo" && Array.isArray(args.loss_type) === false) args.loss_type = [String(args.loss_type)];
      // SPIN: rounds of DPO where chosen = the real answer and rejected = last round's own answer.
      const spin = m === "spin" ? { rounds: Number(P(t, "rounds")), gen_max_tokens: Number(P(t, "gen_max_tokens")), keep_previous: !!P(t, "keep_previous") } : null;
      if (spin) args.loss_type = [String(args.loss_type)];
      const fw = v.inEdges(t.id, "in_addons").map(e => v.byId[e.source.node]).find(n => n && (cat.frameworks || {})[n.type_id]);
      // Model soup: a weight average of the models wired in, in connection order
      const soup = m === "soup" ? {
        models: v.inEdges(t.id, "in_models").map(e => v.byId[e.source.node]).filter(Boolean).map(x => outDir[x.id] ? { id: outDir[x.id], fromStage: true } : { id: P(x, "model_id") || "MODEL_ID" }),
        mix: String(P(t, "mix") || "").split(",").map(Number).filter(x => Number.isFinite(x)), dtype: P(t, "dtype") || "bfloat16" } : null;
      // MODPO: DPO on the main objective's pairs, with a margin from the other objectives' rewards
      const modpo = m === "modpo" ? { margins: allRewards(t, "in_margins"), w: Number(P(t, "w")), beta: Number(P(t, "beta")), epochs: Number(P(t, "epochs")), max_length: Number(P(t, "max_length")),
        batch: Number(P(t, "per_device_train_batch_size")), accum: Number(P(t, "gradient_accumulation_steps")) } : null;
      // Pareto sweep: one run per weighting of the first objective
      const sw = v.inEdges(t.id, "in_addons").map(e => v.byId[e.source.node]).find(n => n && n.type_id === "pareto_sweep");
      const sweep = sw ? String(P(sw, "weights") || "").split(",").map(Number).filter(x => Number.isFinite(x) && x >= 0 && x <= 1) : null;
      return {
        node_id: t.id, method: m, name: ct.display_name, output_dir: outDir[t.id], framework: fw ? cat.frameworks[fw.type_id].name : "TRL",
        framework_version: fw ? String(P(fw, "version") || "") : "", vllm_server: vllmServer,
        model: modelOf(t), data: datasetOf(t, DATA_PORT[m]), args,
        rewards: ["grpo", "rloo", "reinforce_pp", "ppo"].includes(m) ? rewardsOf(t, "in_reward") : (m === "online_dpo" ? rewardsOf(t, "in_judge") : []),
        has_ref: !!up(t.id, "in_ref"), has_critic: !!up(t.id, "in_critic"), ref_checkpoint: refCheckpoint,
        ...(groupFilter ? { verl_filter_groups: groupFilter } : {}),
        ...(spin ? { spin } : {}), ...(soup ? { soup } : {}), ...(modpo ? { modpo } : {}), ...(sweep && sweep.length ? { sweep } : {}),
      };
    });
    const evals = v.nodes.filter(n => ["benchmark_eval", "win_rate_eval", "safety_eval", "human_eval", "final_checker", "custom_eval"].includes(n.type_id)).map(n => ({ name: v.comp(n).display_name, type_id: n.type_id, node_id: n.id, params: { ...defaults(n), ...(n.params || {}) }, model: evalModel(n) }));
    // Project Code: your own folder, packed into S3 and unpacked in every job
    const code = v.nodes.find(n => n.type_id === "project_code");
    const project = code ? { folder: P(code, "folder"), python_path: P(code, "python_path") || "." } : null;
    // Settings and permissions the jobs need, collected from the parts that ask for them
    const env = {};
    const parseEnv = (txt) => String(txt || "").trim().split(/\s+/).filter(Boolean).forEach(kv => { const i = kv.indexOf("="); if (i > 0) env[kv.slice(0, i)] = kv.slice(i + 1); });
    v.nodes.forEach(n => { if (["custom_scorer", "custom_eval"].includes(n.type_id)) parseEnv(P(n, "env")); });
    // the pods call Bedrock for any judge model, including the agentic rules judge and the agent evaluation's judge
    const bedrock = v.nodes.some(n => (["custom_scorer", "custom_eval"].includes(n.type_id) && P(n, "calls_bedrock")) || ["llm_judge_reward", "agent_constitution", "agent_eval"].includes(n.type_id));
    const ablations = v.nodes.filter(n => ["ablation_sweep", "seed_replicates"].includes(n.type_id)).map(n => ({ name: v.comp(n).display_name, params: n.params || {} }));
    return { name: graph.name || "Untitled", stages, evals, ablations, project, env, bedrock };
  }

  const slugPy = (id) => String(id).replace(/[^A-Za-z0-9_]/g, "_");
  const py = (x) => {
    if (typeof x === "boolean") return x ? "True" : "False";
    if (typeof x === "number") return (x !== 0 && Math.abs(x) < 1e-3) ? x.toExponential() : String(x);
    if (Array.isArray(x)) return "[" + x.map(py).join(", ") + "]";
    return JSON.stringify(String(x));
  };

  function rewardFunctions(stage) { return rewardDefs(stage.rewards || []); }
  // Python for a list of reward descriptors: definitions, the names to call, and their weights.
  function rewardDefs(list) {
    const defs = [], names = [], weights = [];
    const imports = new Set();
    list.forEach((r, i) => {
      const w = Number((r.params || {}).weight ?? 1.0);
      if (r.type_id === "answer_verifier") {
        const match = (r.params || {}).match || "math-equivalence";
        if (match === "math-equivalence") { imports.add("from trl.rewards import accuracy_reward  # needs: pip install trl[math_verify]"); names.push("accuracy_reward"); }
        else {
          defs.push(`def answer_reward(completions, answer, **kwargs):
    """1.0 when the text inside <answer>...</answer> equals the dataset's 'answer' column (rule: ${match})."""
    import re
    out = []
    for c, a in zip(completions, answer):
        text = c[0]["content"] if isinstance(c, list) else c
        m = re.search(r"<answer>(.*?)</answer>", text, re.S)
        out.append(1.0 if m and m.group(1).strip() == str(a).strip() else 0.0)
    return out`); names.push("answer_reward");
        }
        weights.push(w);
      } else if (r.type_id === "format_reward") {
        const pat = (r.params || {}).pattern || "^<think>.*?</think>\\s*<answer>.*?</answer>$";
        defs.push(`def format_reward(completions, **kwargs):
    """1.0 when the completion matches the required shape."""
    import re
    pattern = re.compile(${JSON.stringify(pat)}, re.S)
    texts = [c[0]["content"] if isinstance(c, list) else c for c in completions]
    return [1.0 if pattern.match(t.strip()) else 0.0 for t in texts]`); names.push("format_reward"); weights.push(w);
      } else if (r.type_id === "length_penalty") {
        const tgt = (r.params || {}).target_tokens ?? 512, coef = (r.params || {}).coef ?? 0.05;
        defs.push(`def length_penalty(completion_ids, **kwargs):
    """-${coef} per 100 tokens beyond ${tgt}."""
    return [-${coef} * max(0, len(ids) - ${tgt}) / 100 for ids in completion_ids]`); names.push("length_penalty"); weights.push(1.0);
      } else if (r.type_id === "unit_test_reward") {
        defs.push(`def unit_test_reward(completions, tests, **kwargs):
    """Share of tests passed. TODO: run each completion against its tests in an isolated sandbox
    (timeout ${(r.params || {}).timeout_s ?? 10}s). Never execute model-written code on the training host."""
    raise NotImplementedError("connect your sandbox runner here")`); names.push("unit_test_reward"); weights.push(1.0);
      } else if (r.type_id === "llm_judge_reward") {
        const p = r.params || {}, fn = `judge_reward_${slugPy(r.id)}`;
        defs.push(`${fn} = rlc_judge(${py(p.judge || "us.anthropic.claude-haiku-5-5")}, ${py(p.rubric || "")}, ${py(p.scale || "1-10")}, max_fail_share=${py(Number(p.max_fail_share ?? 0.1))}, name=${py(fn)})  # ${p.role === "final scoring" ? "final-scoring judge: use it for evaluation, not as the training reward" : "training judge"}`);
        names.push(fn); weights.push(w);
      } else if (r.type_id === "custom_scorer") {
        const p = r.params || {}, fn = `scorer_${slugPy(r.id)}`;
        defs.push(`${fn} = rlc_scorer(${py(p.function || "my_task.reward:score")}, ${py(p.result_key || "")}, name=${py(fn)}${(p.extra || "").trim() ? ", " + p.extra.trim() : ""})`);
        names.push(fn); weights.push(w);
      } else if (r.type_id === "reward_model_pretrained") { names.push(py((r.params || {}).model_id || "REWARD_MODEL_ID")); weights.push(1.0); }
      else if (r.type_id === "__stage_rm") { names.push(py(r.dir)); weights.push(1.0); }
      else if (r.type_id === "tool_environment") { defs.push("# Agent environment: pass environment_factory=... to GRPOTrainer; see the TRL GRPO docs."); }
      else if (r.type_id === "process_reward_model") { defs.push("# PRM: TRL 1.20 has no PRM trainer; wrap your PRM as a reward function that returns one score per completion."); }
      else if (r.type_id === "lagrangian_reward") {
        const obj = rewardDefs(r.objective || []);
        obj.imports.forEach(x => imports.add(x)); defs.push(...obj.defs);
        const cons = (r.constraints || []).map(c => {
          const cd = rewardDefs(c.cost || []); cd.imports.forEach(x => imports.add(x)); defs.push(...cd.defs);
          const p = c.params;
          if (cd.names.length !== 1) defs.push(`# The constraint "${p.name}" needs exactly one cost signal; it has ${cd.names.length}.`);
          return `dict(name=${py(p.name || "cost")}, fn=${cd.names[0] || "None"}, sense=${py(p.sense || "at most")}, limit=${py(Number(p.limit))}, lambda_init=${py(Number(p.lambda_init))}, lambda_lr=${py(Number(p.lambda_lr))}, lambda_max=${py(Number(p.lambda_max))})`;
        });
        const strs = obj.names.filter(n => /^"/.test(n));
        if (strs.length) defs.push(`# ${strs.join(", ")}: a reward model id cannot be called inside the Constrained Reward; use a scorer or judge part.`);
        const fn = `constrained_reward_${slugPy(r.id)}`;
        defs.push(`${fn} = rlc_lagrangian([${obj.names.filter(n => !/^"/.test(n)).join(", ")}], rlc_weights(${py(obj.weights.filter((w, k) => !/^"/.test(obj.names[k])))}), [\n    ${cons.join(",\n    ")}],\n    update=${py((r.params || {}).update !== "fixed (never update)")}, name=${py(fn)})`);
        names.push(fn); weights.push(1.0);
      }
    });
    return { defs, names, weights, imports: [...imports] };
  }


const HELPERS = `
# ---------------------------------------------------------------- canvas helpers
# Environment switches set by the canvas "Run" dialog (or by you):
#   RLC_SMOKE=1        trial run: tiny batches, short completions, no vLLM, no checkpoints
#   RLC_MAX_STEPS=N    stop each stage after N optimizer steps (0 = full run)
#   RLC_TRAIN_ROWS=N   use only the first N training rows
#   RLC_MODEL=id       replace every starting model (for a small trial model)
#   RLC_METRICS_FILE   where the metrics the canvas draws are appended (JSON lines)
#   RLC_STAGE=N        run only stage N (one Kubernetes Job per stage); unset runs every stage
#   RLC_VLLM_SERVER    URL of a separate vLLM server; switches generation to vllm_mode="server"
#   RLC_WEIGHTS, RLC_TAG  one Pareto Sweep point: objective weights (JSON list) and an output-folder suffix
import json, os, time
from transformers import TrainerCallback

RLC_SMOKE = os.environ.get("RLC_SMOKE") == "1"
RLC_MAX_STEPS = int(os.environ.get("RLC_MAX_STEPS", "0"))
RLC_TRAIN_ROWS = int(os.environ.get("RLC_TRAIN_ROWS", "0"))
RLC_MODEL = os.environ.get("RLC_MODEL", "")
RLC_METRICS = os.environ.get("RLC_METRICS_FILE", "metrics.jsonl")


RLC_STAGE = os.environ.get("RLC_STAGE", "")
RLC_VLLM_SERVER = os.environ.get("RLC_VLLM_SERVER", "")


def rlc_import(spec):
    """'package.module:function' -> the function, imported from your Project Code."""
    import importlib
    mod, _, name = spec.partition(":")
    return getattr(importlib.import_module(mod), name)


def rlc_load(path, prompt_builder="", size=None):
    """A Hugging Face dataset id, a file (.json, .jsonl, .parquet, .csv) or an s3:// file.
    With a prompt builder, each row also gets a 'prompt' made by your function. size keeps the
    first rows (the Prompt Dataset's "Number of prompts")."""
    from datasets import load_dataset
    if path.startswith("s3://"):
        import boto3
        bucket, key = path[5:].split("/", 1)
        local = os.path.join("/tmp/rlc-data", os.path.basename(key))
        os.makedirs(os.path.dirname(local), exist_ok=True)
        boto3.client("s3").download_file(bucket, key, local)
        path = local
    kind = {".json": "json", ".jsonl": "json", ".parquet": "parquet", ".csv": "csv"}.get(os.path.splitext(path)[1].lower())
    ds = load_dataset(kind, data_files=path, split="train") if kind else load_dataset(path, split="train")
    if size and size < len(ds):
        ds = ds.select(range(int(size)))
    if prompt_builder:
        build = rlc_import(prompt_builder)
        ds = ds.map(lambda row: {"prompt": build(row)})
    return ds


_SKIP_KW = {"trainer_state", "log_extra", "log_metric", "environments", "completion_ids", "prompts"}


def rlc_scorer(spec, result_key="", name="scorer", **extra):
    """Wraps your scorer, called as fn(texts, rows, **extra), as a TRL reward function.
    TRL passes every dataset column as a list; this rebuilds one row per answer."""
    import inspect
    fn = rlc_import(spec)
    takes_step = "step" in inspect.signature(fn).parameters

    def reward(completions, **kw):
        texts = [c[0]["content"] if isinstance(c, list) else c for c in completions]
        cols = [k for k, v in kw.items() if k not in _SKIP_KW and isinstance(v, list) and len(v) == len(texts)]
        rows = [{k: kw[k][i] for k in cols} for i in range(len(texts))]
        state = kw.get("trainer_state")
        more = dict(extra, **({"step": state.global_step} if takes_step and state is not None else {}))
        out = fn(texts, rows, **more)
        return [float(o[result_key]) if result_key else float(o) for o in out]
    reward.__name__ = name
    return reward


def rlc_judge(model_id, rubric, scale="1-10", max_fail_share=0.1, name="judge_reward", workers=16):
    """An LLM judge on Amazon Bedrock (Converse API). Scores are scaled to 0-1.
    The run stops when more than max_fail_share of the calls fail (counted after 64 calls),
    because a judge that fails quietly turns its reward into a constant."""
    import re
    import threading
    import boto3
    from concurrent.futures import ThreadPoolExecutor
    lo, hi = {"0-1": (0, 1), "1-5": (1, 5), "1-10": (1, 10)}[scale]
    client = boto3.client("bedrock-runtime")
    pool = ThreadPoolExecutor(workers)
    lock, calls = threading.Lock(), {"n": 0, "failed": 0}
    # Newer models reject temperature; some need thinking switched off to answer directly.
    variants = [{"thinking": {"type": "disabled"}}, {"thinking": {"type": "between_tools"}}, None]

    def ask(text):
        for extra in list(variants):
            try:
                kw = {"additionalModelRequestFields": extra} if extra else {}
                r = client.converse(modelId=model_id, messages=[{"role": "user", "content": [{"text": text}]}],
                                    inferenceConfig={"maxTokens": 64}, **kw)
                if variants[0] is not extra:
                    variants.remove(extra)
                    variants.insert(0, extra)
                return "".join(c.get("text", "") for c in r["output"]["message"]["content"])
            except client.exceptions.ValidationException:
                continue
        raise RuntimeError("the judge model accepted none of the request shapes")

    def one(prompt, answer):
        p = prompt[-1]["content"] if isinstance(prompt, list) else prompt
        q = (f"Score the ANSWER to the PROMPT from {lo} to {hi} for: {rubric}.\\n"
             f"Reply with the number only.\\n\\nPROMPT:\\n{p}\\n\\nANSWER:\\n{answer}")
        try:
            m = re.search(r"\\d+(?:\\.\\d+)?", ask(q))
            return (min(hi, max(lo, float(m.group()))) - lo) / (hi - lo) if m else None
        except Exception:
            return None

    def reward(prompts, completions, **kw):
        texts = [c[0]["content"] if isinstance(c, list) else c for c in completions]
        scores = list(pool.map(lambda pa: one(*pa), zip(prompts, texts)))
        with lock:
            calls["n"] += len(scores)
            calls["failed"] += sum(s is None for s in scores)
            if calls["n"] >= 64 and calls["failed"] > max_fail_share * calls["n"]:
                raise RuntimeError(f"judge {model_id} failed on {calls['failed']} of {calls['n']} answers")
        return [0.0 if s is None else s for s in scores]
    reward.__name__ = name
    return reward


def rlc_stage(n):
    return not RLC_STAGE or RLC_STAGE == str(n)


def rlc_model(model_id):
    return RLC_MODEL or model_id


def rlc_data(ds):
    return ds.select(range(min(RLC_TRAIN_ROWS, len(ds)))) if RLC_TRAIN_ROWS else ds


def rlc_weights(default):
    """The objective weights: the canvas's values, or one Pareto Sweep point from RLC_WEIGHTS (a JSON list)."""
    w = os.environ.get("RLC_WEIGHTS", "")
    return json.loads(w) if w else default


def rlc_out(path):
    """Output folder; a Pareto Sweep run adds its own suffix (RLC_TAG) so the runs do not overwrite each other."""
    return path + os.environ.get("RLC_TAG", "")


def rlc_args(config_class, **kw):
    kw["output_dir"] = rlc_out(kw["output_dir"])
    if RLC_VLLM_SERVER and kw.get("use_vllm"):
        kw.update(vllm_mode="server", vllm_server_base_url=RLC_VLLM_SERVER)
        kw.pop("vllm_gpu_memory_utilization", None)
    if RLC_MAX_STEPS:
        kw["max_steps"] = RLC_MAX_STEPS
    kw.setdefault("logging_steps", 1 if RLC_MAX_STEPS else 10)
    if RLC_SMOKE:
        kw.update(per_device_train_batch_size=2, gradient_accumulation_steps=1, report_to="none", save_strategy="no")
        for k in ("use_vllm", "vllm_mode", "vllm_gpu_memory_utilization"):
            kw.pop(k, None)
        if "num_generations" in kw:
            kw["num_generations"] = 2
        if "max_completion_length" in kw:
            kw["max_completion_length"] = min(kw["max_completion_length"], 64)
        if "max_length" in kw:
            kw["max_length"] = min(kw["max_length"], 512)
    return config_class(**kw)


class CanvasMetrics(TrainerCallback):
    """Appends every logged number to RLC_METRICS so the canvas can draw it on the trainer part."""
    def __init__(self, stage, node_id):
        self.stage, self.node_id = stage, node_id

    def _write(self, row):
        with open(RLC_METRICS, "a") as f:
            f.write(json.dumps(row) + "\\n")

    def on_train_begin(self, args, state, control, **kw):
        self._write({"stage": self.stage, "node_id": self.node_id, "event": "start", "time": time.time()})

    def on_log(self, args, state, control, logs=None, **kw):
        nums = {k: v for k, v in (logs or {}).items() if isinstance(v, (int, float))}
        self._write({"stage": self.stage, "node_id": self.node_id, "step": state.global_step, **nums})

    def on_train_end(self, args, state, control, **kw):
        self._write({"stage": self.stage, "node_id": self.node_id, "event": "end", "step": state.global_step, "time": time.time()})
`;

const MO_HELPERS = `
# ---------------------------------------------------------------- multi-objective helpers
def rlc_text(c):
    return c[0]["content"] if isinstance(c, list) else c


def rlc_call(fn, prompts, completions, **cols):
    """Calls a TRL-style reward function outside a trainer. Answers are passed in chat form, with a
    rough token count (about 4 characters per token) for rewards that read completion_ids."""
    comps = [[{"role": "assistant", "content": rlc_text(c)}] for c in completions]
    ids = [[0] * max(1, len(rlc_text(c)) // 4) for c in completions]
    out = fn(prompts=prompts, completions=comps, completion_ids=ids, **cols)
    return [0.0 if v is None else float(v) for v in out]


def rlc_lagrangian(objective, weights, constraints, update=True, name="constrained_reward"):
    """Lagrangian relaxation (as in Safe RLHF): reward = objective - sum_i lambda_i * (cost_i - limit_i).
    After each batch, lambda_i <- clip(lambda_i + lambda_lr * (mean cost_i - limit_i), 0, lambda_max),
    so the penalty grows while a limit is broken and shrinks when it is kept.
    Each GPU process keeps its own lambda, updated from its own batches."""
    lams = [float(c["lambda_init"]) for c in constraints]

    def reward(prompts, completions, **kw):
        n = len(completions)
        parts = [[0.0 if v is None else float(v) for v in f(prompts=prompts, completions=completions, **kw)] for f in objective]
        obj = [sum(w * p[k] for w, p in zip(weights, parts)) for k in range(n)]
        total = list(obj)
        log = kw.get("log_metric")
        for j, c in enumerate(constraints):
            cost = [0.0 if v is None else float(v) for v in c["fn"](prompts=prompts, completions=completions, **kw)]
            sign = 1.0 if c["sense"] == "at most" else -1.0
            excess = [sign * (x - c["limit"]) for x in cost]
            total = [t - lams[j] * e for t, e in zip(total, excess)]
            if log:
                log(f"lagrange/{c['name']}/lambda", lams[j])
                log(f"lagrange/{c['name']}/cost", sum(cost) / n)
            if update:
                lams[j] = min(c["lambda_max"], max(0.0, lams[j] + c["lambda_lr"] * sum(excess) / n))
        if log:
            log("lagrange/objective", sum(obj) / n)
        return total
    reward.__name__ = name
    return reward


def rlc_split(row):
    """(prompt messages, answer text) from a chat 'messages' row or a prompt/completion row."""
    if "messages" in row:
        msgs = row["messages"]
        last = max(i for i, m in enumerate(msgs) if m["role"] == "assistant")
        return msgs[:last], msgs[last]["content"]
    prompt = row["prompt"] if isinstance(row["prompt"], list) else [{"role": "user", "content": row["prompt"]}]
    return prompt, rlc_text(row["completion"])


def rlc_ric(ds, fns, names, decimals=2, batch=32):
    """Rewards-in-Context (Yang et al. 2024): score every demonstration with each objective and write
    the scores in front of the prompt, e.g. '<helpful>0.82 <harmless>0.40 ...'. SFT then learns which
    answer fits which scores; at answer time, write the scores you want."""
    from datasets import Dataset
    rows = list(ds)
    split = [rlc_split(r) for r in rows]
    cols = [k for k in rows[0] if k not in ("messages", "prompt", "completion")] if rows else []
    scores = [[] for _ in rows]
    for s in range(0, len(rows), batch):
        part = slice(s, s + batch)
        extra = {k: [r[k] for r in rows[part]] for k in cols}
        for fn in fns:
            vals = rlc_call(fn, [p for p, _ in split[part]], [a for _, a in split[part]], **extra)
            for k, v in enumerate(vals):
                scores[s + k].append(v)
    out = []
    for (prompt, answer), sc in zip(split, scores):
        tags = " ".join(f"<{n}>{v:.{decimals}f}" for n, v in zip(names, sc))
        msgs = [dict(m) for m in prompt]
        u = max(i for i, m in enumerate(msgs) if m["role"] == "user")
        msgs[u]["content"] = tags + " " + msgs[u]["content"]
        out.append({"messages": msgs + [{"role": "assistant", "content": answer}]})
    return Dataset.from_list(out)


def rlc_soup(models, mix, out, dtype="bfloat16"):
    """Rewarded soups (Rame et al. 2023): a weighted average of models fine-tuned from the same start."""
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    total = float(sum(mix))
    mix = [m / total for m in mix]
    soup = AutoModelForCausalLM.from_pretrained(models[0], torch_dtype=torch.float32)
    state = {k: v.clone() * mix[0] if v.is_floating_point() else v.clone() for k, v in soup.state_dict().items()}
    for path, share in zip(models[1:], mix[1:]):
        other = AutoModelForCausalLM.from_pretrained(path, torch_dtype=torch.float32).state_dict()
        for k, v in other.items():
            if v.is_floating_point():
                state[k] += share * v
        del other
    soup.load_state_dict(state)
    soup.to(getattr(torch, dtype)).save_pretrained(out)
    AutoTokenizer.from_pretrained(models[0]).save_pretrained(out)
    print(f"model soup of {len(models)} models with mix {mix} saved to {out}")


def rlc_modpo(model, args, train_dataset, margins, w=0.5, beta=0.1, max_length=1024, ref=None, callbacks=None):
    """MODPO (Zhou et al. 2024), following github.com/ZHZisZZ/modpo: DPO on the main objective's pairs,
    minus a margin from the other objectives' rewards, all divided by w (the main objective's weight):
      loss = -log sigmoid( (1/w) * [ beta*(chosen log-ratio - rejected log-ratio) - w_rest*(r(chosen) - r(rejected)) ] )
    The other objectives share 1 - w equally. Margins are computed once, before training."""
    import torch
    import torch.nn.functional as F
    from datasets import Dataset
    from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer
    tok = AutoTokenizer.from_pretrained(model)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    policy = AutoModelForCausalLM.from_pretrained(model, torch_dtype="auto")
    refm = AutoModelForCausalLM.from_pretrained(ref or model, torch_dtype="auto").eval()
    refm.requires_grad_(False)
    rows = list(train_dataset)
    prompts = [r["prompt"] if isinstance(r["prompt"], list) else [{"role": "user", "content": r["prompt"]}] for r in rows]
    chosen = [rlc_text(r["chosen"]) for r in rows]
    rejected = [rlc_text(r["rejected"]) for r in rows]
    cols = {k: [r[k] for r in rows] for k in (rows[0] if rows else {}) if k not in ("prompt", "chosen", "rejected")}
    w_rest = (1.0 - w) / len(margins) if margins else 0.0
    margin = [0.0] * len(rows)
    for fn in margins:
        rc, rr = rlc_call(fn, prompts, chosen, **cols), rlc_call(fn, prompts, rejected, **cols)
        margin = [m + w_rest * (a - b) for m, a, b in zip(margin, rc, rr)]

    def encode(p, a):
        head = tok(tok.apply_chat_template(p, tokenize=False, add_generation_prompt=True), add_special_tokens=False)["input_ids"]
        body = tok(a + (tok.eos_token or ""), add_special_tokens=False)["input_ids"]
        ids = (head + body)[:max_length]
        return ids, ([0] * len(head) + [1] * len(body))[:max_length]
    data = []
    for p, c, r, m in zip(prompts, chosen, rejected, margin):
        ci, cm = encode(p, c)
        ri, rm = encode(p, r)
        data.append({"c_ids": ci, "c_mask": cm, "r_ids": ri, "r_mask": rm, "margin": m})

    def collate(batch):
        seqs = [b["c_ids"] for b in batch] + [b["r_ids"] for b in batch]
        masks = [b["c_mask"] for b in batch] + [b["r_mask"] for b in batch]
        n = max(len(x) for x in seqs)
        pad = lambda x, v: x + [v] * (n - len(x))
        return {"input_ids": torch.tensor([pad(x, tok.pad_token_id) for x in seqs]),
                "attention_mask": torch.tensor([pad([1] * len(x), 0) for x in seqs]),
                "loss_mask": torch.tensor([pad(x, 0) for x in masks], dtype=torch.float32),
                "margin": torch.tensor([b["margin"] for b in batch], dtype=torch.float32)}

    def seq_logp(m, inputs):
        logits = m(input_ids=inputs["input_ids"], attention_mask=inputs["attention_mask"]).logits[:, :-1]
        lp = torch.log_softmax(logits.float(), dim=-1).gather(-1, inputs["input_ids"][:, 1:, None]).squeeze(-1)
        return (lp * inputs["loss_mask"][:, 1:]).sum(-1)

    class ModpoTrainer(Trainer):
        def compute_loss(self, model, inputs, return_outputs=False, num_items_in_batch=None):
            if next(refm.parameters()).device != inputs["input_ids"].device:
                refm.to(inputs["input_ids"].device)
            pc, pr = seq_logp(model, inputs).chunk(2)
            with torch.no_grad():
                rc, rr = seq_logp(refm, inputs).chunk(2)
            z = (beta * ((pc - rc) - (pr - rr)) - inputs["margin"]) / w
            loss = -F.logsigmoid(z).mean()
            return (loss, None) if return_outputs else loss

    return ModpoTrainer(model=policy, args=args, train_dataset=Dataset.from_list(data), data_collator=collate,
                        processing_class=tok, callbacks=callbacks)
`;

const SPIN_HELPERS = `
# ---------------------------------------------------------------- SPIN helpers
# SPIN (Chen et al. 2024) as rounds of TRL's DPOTrainer, following github.com/uclaml/SPIN:
# each round, last round's model answers every prompt greedily; the pair is
# chosen = the real answer from the demonstrations, rejected = the model's own answer.
def spin_split(row):
    """(prompt messages, real answer) from a demonstration row: chat 'messages' or prompt/completion."""
    if "messages" in row:
        msgs = row["messages"]
        last = max(i for i, m in enumerate(msgs) if m["role"] == "assistant")
        return msgs[:last], msgs[last]["content"]
    prompt, completion = row["prompt"], row["completion"]
    prompt = prompt if isinstance(prompt, list) else [{"role": "user", "content": prompt}]
    completion = completion[-1]["content"] if isinstance(completion, list) else completion
    return prompt, completion


def spin_generate(model_id, prompts, max_new_tokens, batch_size=16):
    """Greedy answers from one model, as in the paper's generation step."""
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    tok = AutoTokenizer.from_pretrained(model_id, padding_side="left")
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = AutoModelForCausalLM.from_pretrained(model_id, torch_dtype="auto").to(device).eval()
    out = []
    for i in range(0, len(prompts), batch_size):
        texts = [tok.apply_chat_template(p, tokenize=False, add_generation_prompt=True) for p in prompts[i:i + batch_size]]
        enc = tok(texts, return_tensors="pt", padding=True, add_special_tokens=False).to(device)
        with torch.no_grad():
            ids = model.generate(**enc, max_new_tokens=max_new_tokens, do_sample=False, pad_token_id=tok.pad_token_id)
        out += tok.batch_decode(ids[:, enc["input_ids"].shape[1]:], skip_special_tokens=True)
    del model
    if device == "cuda":
        torch.cuda.empty_cache()
    return out


def spin_pairs(model_id, demos, max_new_tokens):
    """One round of SPIN data: real answer as chosen, the model's own answer as rejected."""
    from datasets import Dataset
    split = [spin_split(r) for r in demos]
    own = spin_generate(model_id, [p for p, _ in split], max_new_tokens)
    return Dataset.from_list([{"prompt": p, "chosen": [{"role": "assistant", "content": real}],
                               "rejected": [{"role": "assistant", "content": mine}]} for (p, real), mine in zip(split, own)])
`;

  function trlScript(recipe) {
    const lines = [];
    lines.push(`# ${recipe.name} — generated by RL Post-Training Canvas`);
    lines.push("# Starting point for TRL (checked against the TRL docs, v1.20.0). Review dataset columns and TODOs before running.");
    lines.push("# Run each stage with: accelerate launch this_file.py  (or torchrun --nproc_per_node N)");
    lines.push(recipe.stages.some(s => s.method === "spin") ? "from datasets import concatenate_datasets, load_dataset" : "from datasets import load_dataset");
    const imports = new Set();
    let needPeft = false;
    recipe.stages.forEach(s => {
      if (s.framework !== "TRL") return;
      const mod = { ppo: "trl.experimental.ppo", orpo: "trl.experimental.orpo", online_dpo: "trl.experimental.online_dpo", simpo: "trl.experimental.cpo" }[s.method] || "trl";
      const c = CLASS[s.method]; if (c) imports.add(`from ${mod} import ${c[0]}, ${c[1]}`);
      if (s.model.lora || s.model.qlora) needPeft = true;
    });
    imports.forEach(i => lines.push(i));
    if (needPeft) lines.push("from peft import LoraConfig");
    if (recipe.stages.some(s => s.method === "ppo" || s.method === "kto" || s.method === "orpo" || s.method === "online_dpo" || s.method === "simpo" || s.ref_checkpoint))
      lines.push("from transformers import AutoModelForCausalLM, AutoModelForSequenceClassification, AutoTokenizer");
    const rf = recipe.stages.map(rewardFunctions);
    // rewards used outside the trainer's reward input: MODPO margins and Rewards-in-Context scores
    const xf = recipe.stages.map(s => ({ modpo: s.modpo ? rewardDefs(s.modpo.margins) : null, ric: s.data && s.data.ric ? rewardDefs(s.data.ric.rewards) : null }));
    const allRf = [...rf, ...xf.flatMap(x => [x.modpo, x.ric].filter(Boolean))];
    [...new Set(allRf.flatMap(x => x.imports))].forEach(i => lines.push(i));
    if (recipe.stages.some(s => s.method === "modpo")) lines.push("from transformers import TrainingArguments");
    lines.push(HELPERS);
    if (recipe.stages.some(s => s.method === "modpo" || s.method === "soup" || (s.data && s.data.ric) || (s.rewards || []).some(r => r.type_id === "lagrangian_reward"))) lines.push(MO_HELPERS);
    if (recipe.stages.some(s => s.method === "spin" && s.framework === "TRL")) lines.push(SPIN_HELPERS);
    const seenDefs = new Set();
    allRf.forEach(x => x.defs.forEach(d => { if (!seenDefs.has(d)) { seenDefs.add(d); lines.push(d, ""); } }));
    recipe.stages.forEach((s, i) => {
      lines.push(`# ---------------------------------------------------------------- stage ${i + 1}: ${s.name}`);
      const stageStart = lines.length;
      if (s.framework !== "TRL") { lines.push(`# This stage is set to run on ${s.framework}. Use training-plan.json with ${s.framework}'s own launcher; no TRL code is generated for it.`, ""); return; }
      const wrap = () => { const body = lines.splice(stageStart).map(l => l ? "    " + l : l); lines.push(`if rlc_stage(${i + 1}):`, ...body, ""); };
      if (s.method === "soup") {
        const ms = s.soup.models.map(x => x.fromStage ? py(x.id) : `rlc_model(${py(x.id)})`);
        if (ms.length < 2) lines.push("# A model soup needs two or more models wired into it.");
        lines.push(`rlc_soup([${ms.join(", ")}], ${py(s.soup.mix.length ? s.soup.mix : ms.map(() => 1))}, rlc_out(${py(s.output_dir)}), dtype=${py(s.soup.dtype)})`);
        wrap(); return;
      }
      if (s.method === "modpo") {
        const n = i + 1, mo = s.modpo, md = xf[i].modpo;
        const ds = s.data.dataset ? py(s.data.dataset) : '"YOUR_DATASET"';
        const model = s.model.fromStage ? py(s.model.id) : `rlc_model(${py(s.model.id)})`;
        lines.push(`train_dataset_${n} = rlc_data(rlc_load(${ds}))`);
        lines.push(`args_${n} = rlc_args(TrainingArguments,`, `    output_dir=${py(s.output_dir)},`, `    learning_rate=${py(Number(s.args.learning_rate))},`,
          `    num_train_epochs=${py(mo.epochs)},`, `    per_device_train_batch_size=${py(mo.batch)},`, `    gradient_accumulation_steps=${py(mo.accum)},`,
          `    remove_unused_columns=False,`, `    report_to="none",`, `)`);
        lines.push(`trainer_${n} = rlc_modpo(${model}, args_${n}, train_dataset_${n}, margins=[${md.names.join(", ")}], w=rlc_weights([${py(mo.w)}])[0], beta=${py(mo.beta)}, max_length=${py(mo.max_length)}${s.ref_checkpoint ? `, ref=${py(s.ref_checkpoint)}` : ""}, callbacks=[CanvasMetrics(${n}, ${py(s.node_id)})])`);
        lines.push(`trainer_${n}.train()`, `trainer_${n}.save_model(args_${n}.output_dir)`);
        wrap(); return;
      }
      if (!CLASS[s.method]) { lines.push(`# ${s.name} is not a TRL trainer. Use OpenRLHF or veRL with training-plan.json.`, ""); return; }
      const [Cfg, Tr] = CLASS[s.method];
      const ds = s.data.dataset ? py(s.data.dataset) : '"YOUR_DATASET"';
      if (!s.data.dataset && s.data.generated) lines.push(`# The data for this stage is produced by '${s.data.generated}' on the canvas. Save it to disk and point load_dataset at it.`);
      if (s.verl_filter_groups) lines.push(`# Dynamic sampling (drop same-reward groups) is set on the canvas, but TRL's GRPO has no such option, so it is left out here.`,
        `# In veRL it is algorithm.filter_groups: enable=True, metric=${s.verl_filter_groups.metric}, max_num_gen_batches=${s.verl_filter_groups.max_num_gen_batches} (see training-plan.json).`);
      if (s.method === "spin") { spinStage(lines, s, i, ds); const body = lines.splice(stageStart).map(l => l ? "    " + l : l); lines.push(`if rlc_stage(${i + 1}):`, ...body, ""); return; }
      lines.push(`train_dataset_${i + 1} = rlc_data(rlc_load(${ds}${s.data.prompt_builder ? ", " + py(s.data.prompt_builder) : ""}${s.data.size ? `, size=${s.data.size}` : ""}))`);
      if (s.data.ric) lines.push(`train_dataset_${i + 1} = rlc_ric(train_dataset_${i + 1}, [${xf[i].ric.names.join(", ")}], ${py(s.data.ric.names)}, decimals=${py(s.data.ric.decimals)})  # Rewards-in-Context: scores written into each prompt`);
      const args = Object.entries(s.args).filter(([k]) => k !== "temperature" || ["grpo", "rloo", "online_dpo", "ppo"].includes(s.method));
      lines.push(`args_${i + 1} = rlc_args(${Cfg},`);
      lines.push(`    output_dir=${py(s.output_dir)},`);
      args.forEach(([k, val]) => lines.push(`    ${k}=${py(val)},`));
      if (rf[i].weights.length > 1 && (s.method === "grpo" || s.method === "rloo")) lines.push(`    reward_weights=rlc_weights(${py(rf[i].weights)}),`);
      lines.push(")");
      let peft = "";
      if (s.model.lora || s.model.qlora) {
        const L = s.model.lora || s.model.qlora;
        const p = L.params || {};
        lines.push(`peft_${i + 1} = LoraConfig(r=${p.r ?? 16}, lora_alpha=${p.alpha ?? 32}, lora_dropout=${p.dropout ?? 0.05}, target_modules=${py(p.target_modules || "all-linear")}, task_type="CAUSAL_LM")`);
        if (s.model.qlora) lines.push(`# QLoRA: also load the base in 4-bit (BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type=${py((s.model.qlora.params || {}).quant || "nf4")})) via args.model_init_kwargs.`);
        peft = `, peft_config=peft_${i + 1}`;
      }
      const model = s.model.fromStage ? py(s.model.id) : `rlc_model(${py(s.model.id)})`;
      const cb = `, callbacks=[CanvasMetrics(${i + 1}, ${py(s.node_id)})]`;
      const rfuncs = rf[i].names.length === 1 ? rf[i].names[0] : `[${rf[i].names.join(", ")}]`;
      const refArg = s.ref_checkpoint ? `, ref_model=ref_model_${i + 1}` : "";
      if (s.ref_checkpoint) lines.push(`ref_model_${i + 1} = AutoModelForCausalLM.from_pretrained(${py(s.ref_checkpoint)})  # frozen reference from another checkpoint`);
      if (["sft", "reward", "dpo", "ipo"].includes(s.method)) {
        lines.push(`trainer_${i + 1} = ${Tr}(model=${model}${refArg}, args=args_${i + 1}, train_dataset=train_dataset_${i + 1}${peft}${cb})`);
      } else if (s.method === "grpo" || s.method === "rloo") {
        lines.push(`trainer_${i + 1} = ${Tr}(model=${model}, reward_funcs=${rf[i].names.length ? rfuncs : "None  # TODO: add a reward"}, args=args_${i + 1}, train_dataset=train_dataset_${i + 1}${peft}${cb})`);
      } else if (s.method === "online_dpo") {
        lines.push(`trainer_${i + 1} = ${Tr}(model=${model}${refArg}, reward_funcs=${rf[i].names.length ? rfuncs : "None  # TODO: add a judge"}, args=args_${i + 1}, train_dataset=train_dataset_${i + 1}${peft}${cb})`);
      } else if (["kto", "orpo", "simpo"].includes(s.method)) {
        lines.push(`tok_${i + 1} = AutoTokenizer.from_pretrained(${model})`);
        lines.push(`model_${i + 1} = AutoModelForCausalLM.from_pretrained(${model})`);
        lines.push(`trainer_${i + 1} = ${Tr}(model=model_${i + 1}${refArg}, args=args_${i + 1}, processing_class=tok_${i + 1}, train_dataset=train_dataset_${i + 1}${peft}${cb})`);
      } else if (s.method === "ppo") {
        const rm = rf[i].names[0] || '"REWARD_MODEL_ID"';
        lines.push(`tok_${i + 1} = AutoTokenizer.from_pretrained(${model})`);
        lines.push(`policy_${i + 1} = AutoModelForCausalLM.from_pretrained(${model})`);
        lines.push(`ref_${i + 1} = AutoModelForCausalLM.from_pretrained(${model})`);
        lines.push(`reward_${i + 1} = AutoModelForSequenceClassification.from_pretrained(${rm}, num_labels=1)`);
        lines.push(`value_${i + 1} = AutoModelForSequenceClassification.from_pretrained(${rm}, num_labels=1)`);
        lines.push(`# PPO expects tokenized prompts (input_ids); tokenize train_dataset_${i + 1} first, as in the TRL PPO example.`);
        lines.push(`trainer_${i + 1} = ${Tr}(args=args_${i + 1}, processing_class=tok_${i + 1}, model=policy_${i + 1}, ref_model=ref_${i + 1}, reward_model=reward_${i + 1}, value_model=value_${i + 1}, train_dataset=train_dataset_${i + 1}${cb})`);
      }
      lines.push(`trainer_${i + 1}.train()`);
      lines.push(`trainer_${i + 1}.save_model(args_${i + 1}.output_dir)`);
      // Indent the stage under "if rlc_stage(N):" so one pod can run one stage.
      const body = lines.splice(stageStart).map(l => l ? "    " + l : l);
      lines.push(`if rlc_stage(${i + 1}):`, ...body, "");
    });
    if (recipe.evals.length) lines.push("# Evaluation planned on the canvas: " + recipe.evals.map(e => e.name).join(", ") + ". Run it on held-out prompts after the last stage.");
    if (recipe.ablations.length) lines.push("# Ablations planned: " + recipe.ablations.map(a => `${a.name} ${JSON.stringify(a.params)}`).join("; "));
    return lines.join("\n") + "\n";
  }

  function spinStage(lines, s, i, ds) {
    const n = i + 1, sp = s.spin;
    const start = s.model.fromStage ? py(s.model.id) : `rlc_model(${py(s.model.id)})`;
    lines.push(`# SPIN: ${sp.rounds} round(s). Round k trains on pairs written by round k-1's model, which is also its frozen reference`);
    lines.push(`# (DPOTrainer copies the model it is given as the reference). A trial run does one round with short answers.`);
    lines.push(`demos_${n} = rlc_data(rlc_load(${ds}))`);
    lines.push(`model_${n} = ${start}`);
    lines.push(`previous_pairs_${n} = None`);
    lines.push(`for round_${n} in range(1 if RLC_SMOKE else ${sp.rounds}):`);
    lines.push(`    pairs_${n} = spin_pairs(model_${n}, demos_${n}, ${sp.gen_max_tokens} if not RLC_SMOKE else 32)`);
    if (sp.keep_previous) {
      lines.push(`    train_dataset_${n} = pairs_${n} if previous_pairs_${n} is None else concatenate_datasets([pairs_${n}, previous_pairs_${n}])`);
    } else lines.push(`    train_dataset_${n} = pairs_${n}`);
    lines.push(`    previous_pairs_${n} = pairs_${n}`);
    lines.push(`    round_dir_${n} = f"${s.output_dir}/round{round_${n} + 1}"`);
    lines.push(`    args_${n} = rlc_args(DPOConfig,`);
    lines.push(`        output_dir=round_dir_${n},`);
    Object.entries(s.args).forEach(([k, val]) => lines.push(`        ${k}=${py(val)},`));
    lines.push(`    )`);
    lines.push(`    trainer_${n} = DPOTrainer(model=model_${n}, args=args_${n}, train_dataset=train_dataset_${n}, callbacks=[CanvasMetrics(${n}, ${py(s.node_id)})])`);
    lines.push(`    trainer_${n}.train()`);
    lines.push(`    trainer_${n}.save_model(round_dir_${n})`);
    lines.push(`    model_${n} = round_dir_${n}`);
    lines.push(`trainer_${n}.save_model(${py(s.output_dir)})  # the last round is this stage's output`);
  }

  return { build, trlScript };
});
