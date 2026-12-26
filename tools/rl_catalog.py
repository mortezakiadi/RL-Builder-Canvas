"""RL post-training component catalog (the source of truth for the RL palettes).

Every RL palette item, its ports, its hyperparameters and its short lesson live
here. `build_catalog.py` merges this with the general AI building blocks copied
from the original AI Builder Canvas and writes the JSON files the app loads.

Hyperparameter defaults marked `src: "trl"` were checked against the TRL
documentation (main branch, v1.20.0) on 2026-12-21. Values marked
`src: "typical"` are common starting points from papers and practice, not a
library default.
"""
from __future__ import annotations

# ---------------------------------------------------------------------------
# Palette groups (order = order in the palette). RL groups come first.
# ---------------------------------------------------------------------------
RL_GROUPS = [
    ("RL · Data & Feedback", "#38bdf8", "What you learn from: prompts, demonstrations, preference pairs, thumbs up/down."),
    ("RL · Models", "#a78bfa", "The policy you train and the frozen or helper models around it."),
    ("RL · Reward Signals", "#f59e0b", "Where the score for a completion comes from."),
    ("RL · Rollout & Sampling", "#22d3ee", "How completions are generated, filtered and picked."),
    ("RL · Trainers", "#34d399", "The post-training algorithms: SFT, reward modelling, PPO, GRPO, DPO and friends."),
    ("RL · Objective & Regularization", "#f472b6", "Pieces that keep the policy close to where it started."),
    ("RL · Evaluation & Ablation", "#4ade80", "How you prove the change helped, and which part of it helped."),
    ("RL · Frameworks & Infra", "#f87171", "Which library runs the job and on what hardware."),
    ("RL · Deploy", "#60a5fa", "Merge, register and serve the trained policy."),
]

# New port types used by the RL palettes.
RL_PORT_TYPES = [
    "prompts", "demos", "pref_pairs", "labels", "model", "ref_model", "critic",
    "reward_fn", "rollouts", "regularizer", "framework", "env", "addon", "constraint",
]

RL_ALLOW = {
    "prompts": ["prompts"],
    "demos": ["demos"],
    "pref_pairs": ["pref_pairs"],
    "labels": ["labels"],
    "model": ["model"],
    "ref_model": ["ref_model"],
    "critic": ["critic"],
    "reward_fn": ["reward_fn"],
    "constraint": ["constraint"],
    "rollouts": ["rollouts"],
    "regularizer": ["regularizer", "addon"],
    "framework": ["framework", "addon"],
    "env": ["env", "addon"],
}
# Existing general types that may also plug into a trainer's add-on port.
RL_ALLOW_EXTRA = {"compute": ["addon"], "control": ["addon"]}

RL_FLOW = {"reward_fn->reward_fn": "feedback", "ref_model->ref_model": "cached"}


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def pin(name, ptype, required=False, label=None):
    p = {"name": f"in_{name}", "direction": "in", "port_type": ptype}
    if required:
        p["required"] = required
    if label:
        p["label"] = label
    return p


def pout(name, ptype, label=None):
    p = {"name": f"out_{name}", "direction": "out", "port_type": ptype}
    if label:
        p["label"] = label
    return p


def num(key, label, default, lo=None, hi=None, rec=None, hint="", src="typical", trl=None, step=None):
    d = {"key": key, "label": label, "type": "number", "default": default, "hint": hint, "src": src}
    if lo is not None:
        d["min"] = lo
    if hi is not None:
        d["max"] = hi
    if rec:
        d["rec"] = rec
    if trl:
        d["trl"] = trl
    if step:
        d["step"] = step
    return d


def integer(key, label, default, lo=None, hi=None, rec=None, hint="", src="typical", trl=None):
    d = num(key, label, default, lo, hi, rec, hint, src, trl)
    d["type"] = "int"
    return d


def choice(key, label, default, options, hint="", src="typical", trl=None):
    d = {"key": key, "label": label, "type": "select", "default": default, "options": options, "hint": hint, "src": src}
    if trl:
        d["trl"] = trl
    return d


def text(key, label, default, hint=""):
    return {"key": key, "label": label, "type": "text", "default": default, "hint": hint, "src": "typical"}


def flag(key, label, default, hint="", src="typical", trl=None):
    d = {"key": key, "label": label, "type": "bool", "default": default, "hint": hint, "src": src}
    if trl:
        d["trl"] = trl
    return d


def lesson(what, when, math="", pitfalls=(), papers=()):
    return {"what": what, "when": when, "math": math, "pitfalls": list(pitfalls), "papers": list(papers)}


COMPONENTS: list[dict] = []


def comp(id, name, group, desc, ports, stage, params=(), related=(), teach=None, method=None, glyph="gear", internal=False):
    c = {
        "id": id, "display_name": name, "category": group, "description": desc,
        "icon": f"icons/{id}.svg", "ports": ports, "related": list(related),
        "is_container": False, "stage": stage, "params": list(params), "glyph": glyph,
    }
    if teach:
        c["teach"] = teach
    if method:
        c["method"] = method
    if internal:
        c["internal"] = True  # lives only inside a trainer box, never in the palette
    COMPONENTS.append(c)
    return c


D, M, R, S, T, O, E, F, X = (g[0] for g in RL_GROUPS)

# Learning-rate helper shared by trainers.
def lr(default, src="trl", rec=(1e-7, 5e-5)):
    return num("learning_rate", "Learning rate", default, 1e-8, 1e-2, list(rec),
               "Full fine-tune RL usually sits between 1e-7 and 5e-6. LoRA tolerates about 10x higher.",
               src, "learning_rate", step=1e-7)


ADDON = pin("addons", "addon", label="add-ons: framework, compute, KL, sweep, environment")

# ---------------------------------------------------------------------------
# RL · Data & Feedback
# ---------------------------------------------------------------------------
# Dataset ids may be a Hugging Face id, a file (.json, .jsonl, .parquet, .csv) inside your
# Project Code, or an s3:// file; the export loads all three the same way.
comp("prompt_dataset", "Prompt Dataset", D,
     "Prompts for the model to answer during training. The model never sees an answer here: online methods (PPO, GRPO, RLOO, Online DPO) write their own answers and score them. For checkable tasks each row also carries a hidden reference answer that only the verifier reads.",
     [pout("prompts", "prompts")], "data",
     [text("dataset", "Dataset id or path", "trl-lib/DeepMath-103K"), integer("size", "Number of prompts", 5000, 1, 10_000_000),
      choice("format", "Format", "conversational", ["conversational", "standard"]),
      choice("reference", "Hidden reference answers", "none", ["none", "answer column (for a verifier)", "tests column (for code)", "your own columns (for your scorer)"],
             "The trainer passes extra columns to the reward function; the model only sees the prompt."),
      text("prompt_builder", "Build each prompt with (module:function, optional)", "",
           "For rows that have no prompt column: your function turns one row into chat messages. It is imported from your Project Code.")],
     ["curriculum_filter", "grpo_trainer", "ppo_trainer", "project_code"],
     lesson("Each row has a `prompt`. For checkable tasks it may also have a reference column, such as `answer` or `tests`. The trainer shows the model only the prompt and hands the reference column to the reward function.",
            "Any online method. The policy writes the answers during training.",
            pitfalls=["Prompts that the model always solves or never solves give GRPO a group with zero reward variance, so it learns nothing from them.",
                      "Check that no evaluation prompt also appears here."]), glyph="db")

comp("sft_dataset", "Demonstration Dataset (SFT)", D,
     "Good example answers written by people or a stronger model. Supervised fine-tuning copies them.",
     [pout("demos", "demos")], "data",
     [text("dataset", "Dataset id or path", "trl-lib/Capybara"), integer("size", "Number of examples", 20000, 1, 10_000_000),
      choice("format", "Format", "messages", ["messages", "prompt-completion", "text"])],
     ["chat_template", "sft_trainer"],
     lesson("Rows of prompt and ideal answer, often as a chat `messages` list.",
            "Always the first stage when the base model does not yet follow the format you need.",
            pitfalls=["A few thousand clean examples usually beat a large noisy set.", "Mixing in a little general chat data reduces forgetting."]), glyph="db")

comp("preference_dataset", "Preference Pairs Dataset", D,
     "For each prompt, a chosen answer and a rejected answer. DPO, IPO, SimPO, ORPO and reward-model training learn from these pairs.",
     [pout("pairs", "pref_pairs")], "data",
     [text("dataset", "Dataset id or path", "trl-lib/ultrafeedback_binarized"), integer("size", "Number of pairs", 60000, 1, 10_000_000),
      choice("label_source", "Who picked the winner", "human", ["human", "AI judge", "reward model"]),
      {**choice("written_by", "Answers written by", "another model or people", ["another model or people", "the model being trained"]),
       "explain": {"another model or people": "The pairs come from elsewhere (a public set, a bigger model, people). DPO learns from answers its own model would not write, which usually works better after an SFT stage.",
                   "the model being trained": "The starting model wrote both answers of each pair, and someone picked the better one: the pairs are on-policy, so no SFT stage is needed first."}}],
     ["dpo_trainer", "reward_trainer", "orpo_trainer"],
     lesson("Rows with `prompt`, `chosen`, `rejected`.",
            "Offline preference learning, or training a reward model for PPO.",
            pitfalls=["If the pairs were written by a different model than your policy, the data is off-policy. Run SFT on the chosen answers first.",
                      "Pairs where chosen and rejected are nearly identical add noise; drop low-margin pairs."]), glyph="scale")

comp("binary_feedback_dataset", "Thumbs Up/Down Dataset", D,
     "Single answers, each marked good or bad, with no pairing. This is the shape of most product feedback logs. KTO learns from it directly.",
     [pout("labels", "labels")], "data",
     [text("dataset", "Dataset id or path", "trl-lib/kto-mix-14k"), integer("size", "Number of rows", 14000, 1, 10_000_000),
      num("desirable_ratio", "Share marked good (0-1)", 0.5, 0, 1, [0.3, 0.7], "Used to check KTO's desirable/undesirable weights.")],
     ["kto_trainer"],
     lesson("Rows with `prompt`, `completion`, `label` (true or false).",
            "When users gave thumbs up/down instead of comparing two answers.",
            pitfalls=["If one label is much rarer, KTO needs its weight raised. The TRL docs ask for (desirable_weight x good rows) : (undesirable_weight x bad rows) between 1:1 and 4:3."]), glyph="thumb")

comp("chat_template", "Chat Template & Loss Mask", D,
     "Formats every example with the model's chat template and makes the loss count only the assistant's tokens.",
     [pin("demos", "demos", True), pout("demos", "demos")], "data",
     [flag("assistant_only_loss", "Loss on assistant tokens only", True, "Without this the model also learns to write the user's turns.", trl="assistant_only_loss"),
      flag("packing", "Pack short examples together", False, "Faster, but check that examples do not leak attention across each other.", trl="packing")],
     ["sft_trainer"], glyph="brackets")

comp("data_mixer", "Data Mixer", D,
     "Blends several demonstration sets with weights, for example 80% task data and 20% general chat to limit forgetting.",
     [pin("demos", "demos", True), pout("demos", "demos")], "data",
     [text("weights", "Weights", "0.8, 0.2")], ["sft_trainer"], glyph="db")

comp("decontaminator", "Decontamination Filter", D,
     "Removes training prompts that overlap with evaluation prompts, so a benchmark gain is not memorisation.",
     [pin("prompts", "prompts", True), pout("prompts", "prompts")], "data",
     [integer("ngram", "Overlap n-gram size", 13, 5, 50, hint="13-gram overlap is a common choice.")],
     ["prompt_dataset", "eval_prompt_set"], glyph="shield")

comp("curriculum_filter", "Difficulty Filter (curriculum)", D,
     "Runs the model on each prompt a few times, checks the answers, and keeps only prompts it solves sometimes. Difficulty belongs to a prompt and a model together, so this needs both. Prompts solved 0% or 100% of the time give no learning signal to group-based methods.",
     [pin("prompts", "prompts", True), pin("model", "model", True, label="the model whose difficulty is measured"),
      pin("checker", "reward_fn", True, label="the check that decides solved or not"), pout("prompts", "prompts")], "data",
     [num("min_pass", "Keep if pass rate above", 0.1, 0, 1, [0.0, 0.3]), num("max_pass", "Keep if pass rate below", 0.9, 0, 1, [0.7, 1.0]),
      integer("probe_samples", "Samples per prompt to measure", 8, 1, 64)],
     ["grpo_trainer", "rloo_trainer"],
     lesson("Sample each prompt a few times with the model that will be trained, check each answer, measure how often it is solved, keep the middle band.",
            "GRPO and RLOO on verifiable tasks, where many prompts are too easy or too hard.",
            pitfalls=["Re-measure every few hundred steps: as the policy improves, yesterday's medium prompts become easy."]), glyph="funnel")

comp("synthetic_generator", "Synthetic Data Generator (teacher)", D,
     "A stronger teacher model writes demonstrations for your prompts. This is distillation through data.",
     [pin("teacher", "model", True), pin("prompts", "prompts", True), pout("demos", "demos")], "data",
     [integer("samples_per_prompt", "Answers per prompt", 1, 1, 16), num("temperature", "Temperature", 0.7, 0, 2)],
     ["sft_trainer", "rejection_sampler"], glyph="sparkle")

comp("human_labeling", "Human Preference Labeling", D,
     "People compare two of your model's answers and pick the better one. This produces on-policy preference pairs.",
     [pin("rollouts", "rollouts", True), pout("pairs", "pref_pairs")], "data",
     [integer("raters_per_item", "Raters per pair", 3, 1, 10), num("min_agreement", "Keep if agreement at least", 0.66, 0, 1)],
     ["reward_trainer", "dpo_trainer"], glyph="people")

comp("ai_labeler", "AI Preference Labeler (RLAIF)", D,
     "An LLM judge compares two of your model's answers against written principles and labels the winner. Cheaper than people; check its biases.",
     [pin("rollouts", "rollouts", True), pin("principles", "control"), pout("pairs", "pref_pairs")], "data",
     [text("judge", "Judge model", "a strong instruction-tuned model"), flag("swap_positions", "Judge both orders (A,B) and (B,A)", True,
      "Removes position bias. Keep the pair only if both orders agree.")],
     ["constitution", "dpo_trainer", "reward_trainer"],
     lesson("For each prompt, sample two answers from the policy, ask the judge which is better, store chosen/rejected.",
            "When human labels are too slow or expensive, or as in Constitutional AI.",
            pitfalls=["Judges prefer longer answers and the first position. Swap positions and watch answer length."]), glyph="judge")

comp("pair_builder", "Pair Builder (best vs worst)", D,
     "Scores several rollouts per prompt with a reward signal and turns the best and worst into a preference pair. This is the engine of iterative DPO.",
     [pin("rollouts", "rollouts", True), pin("reward", "reward_fn", True), pout("pairs", "pref_pairs")], "data",
     [integer("pairs_per_prompt", "Pairs per prompt", 1, 1, 8), num("min_margin", "Minimum score gap", 0.1, 0, 10)],
     ["dpo_trainer"], glyph="scale")

comp("ric_data", "Rewards-in-Context Data (RiC)", D,
     "Scores every demonstration with each connected reward and writes the scores into its prompt, such as <helpful>0.82 <harmless>0.40. SFT on this data teaches the model to write the answer that fits the scores it is asked for, so at answer time you choose the trade-off by writing the scores you want.",
     [pin("demos", "demos", True), pin("rewards", "reward_fn", True, label="one reward per objective"), pout("demos", "demos")], "data",
     [text("names", "Objective names, in connection order", "helpful, harmless"),
      integer("decimals", "Decimals in the scores", 2, 0, 4)],
     ["sft_trainer", "llm_judge_reward"],
     lesson("A data step: (prompt, answer) becomes (scores + prompt, answer).",
            "Several goals and one model that should serve many trade-offs, without RL.",
            pitfalls=["The scores must vary across the data; a goal every answer scores the same on teaches nothing.",
                      "At answer time ask only for scores the data contained; far outside that range the model has never seen an example."],
            papers=["Yang et al. 2024, Rewards-in-Context (ICML, arXiv 2402.10207)"]), glyph="sparkle")

# ---------------------------------------------------------------------------
# RL · Models
# ---------------------------------------------------------------------------
comp("base_model", "Base / Starting Model", M,
     "The pretrained or instruction-tuned checkpoint you start from. It becomes the policy.",
     [pout("model", "model")], "base",
     [text("model_id", "Model id", "Qwen/Qwen2.5-1.5B-Instruct"), num("size_b", "Size (billions of parameters)", 1.5, 0.05, 1000),
      choice("dtype", "Weights dtype", "bfloat16", ["bfloat16", "float16", "float32"])],
     ["sft_trainer", "reference_model", "lora_adapter"],
     lesson("A Hugging Face model id or local path.",
            "Every pipeline. Pick the smallest model that fails your task in an interesting way: it is cheaper and shows the most improvement.",
            pitfalls=["An instruct model already has a chat template; a raw base model needs SFT before preference methods."]), glyph="brain")

comp("teacher_model", "Teacher Model", M,
     "A stronger model used to write demonstrations or to judge. It is never trained here.",
     [pout("model", "model")], "base", [text("model_id", "Model id", "a larger open model or an API model")],
     ["synthetic_generator"], glyph="brain")

comp("model_soup", "Model Soup (Rewarded Soups)", M,
     "Mixes the weights of several models trained from the same start, one per goal, into one model: weights = Σ mix_i × model_i. Changing the mix gives another trade-off without training again.",
     [pin("models", "model", True, label="two or more trained models, in connection order"), pout("model", "model")], "optimize",
     [text("mix", "Mix, one share per model", "0.5, 0.5", "Shares are normalised to add up to 1."),
      choice("dtype", "Saved as", "bfloat16", ["bfloat16", "float32"])],
     ["grpo_trainer", "pareto_sweep"],
     lesson("A weight average of models that share a starting point. It runs on CPU in a few minutes.",
            "One model per goal is already trained and you want the points between them.",
            math="theta_soup = sum_i lambda_i * theta_i,   sum_i lambda_i = 1",
            pitfalls=["Only works for models fine-tuned from the same starting model; from different starts the average is broken.",
                      "Evaluate several mixes: the best point for your use is rarely 50/50."],
            papers=["Ramé et al. 2023, Rewarded soups (NeurIPS, arXiv 2306.04488)"]), method="soup", glyph="plus")

comp("reference_model", "Reference Model (frozen)", M,
     "A frozen copy of the policy at the start of this stage. The KL term and DPO's loss measure how far the policy has moved away from it.",
     [pin("model", "model", True), pout("ref", "ref_model")], "base",
     [flag("share_weights_lora", "Reuse base weights (LoRA off = reference)", True, "With LoRA, turning the adapter off gives the reference for free, so no second copy is loaded.")],
     ["dpo_trainer", "ppo_trainer", "kl_penalty"],
     lesson("Usually the SFT checkpoint, loaded once and never updated.",
            "PPO, DPO, IPO, KTO, Online DPO, and GRPO/RLOO when the KL coefficient beta is above 0.",
            math="KL(pi_theta || pi_ref) = E[ log pi_theta(y|x) - log pi_ref(y|x) ]",
            pitfalls=["If the reference is not the checkpoint the policy started from, the KL term pulls toward the wrong place."]), glyph="lock")

comp("value_model", "Value Model (critic)", M,
     "Predicts the expected reward from each token position. PPO uses it to compute advantages with GAE. GRPO and RLOO do not need it.",
     [pin("model", "model", True), pout("critic", "critic")], "base",
     [choice("init_from", "Initialise from", "reward model", ["reward model", "policy"])],
     ["ppo_trainer"],
     lesson("A model with a scalar head, trained alongside the policy.",
            "PPO only.", math="A_t = sum_l (gamma*lambda)^l * delta_{t+l},  delta_t = r_t + gamma*V(s_{t+1}) - V(s_t)",
            pitfalls=["The critic doubles memory. That is the main reason GRPO became popular."]), glyph="brain")

comp("lora_adapter", "LoRA Adapter", M,
     "Trains small low-rank matrices instead of all weights. Cuts optimizer memory by an order of magnitude.",
     [pin("model", "model", True), pout("model", "model")], "base",
     [integer("r", "Rank r", 16, 1, 1024, [8, 64]), integer("alpha", "Alpha", 32, 1, 2048), num("dropout", "Dropout", 0.05, 0, 0.5),
      text("target_modules", "Target modules", "all-linear")],
     ["qlora_adapter", "model_merge"],
     lesson("Freezes W and learns W + (alpha/r)*B*A with small A and B.",
            "One or a few GPUs, or many experiments in parallel.", math="h = W x + (alpha / r) * B A x",
            pitfalls=["Use a learning rate about 10x higher than for full fine-tuning.", "Target all linear layers for RL, not only attention."]), glyph="layers")

comp("qlora_adapter", "QLoRA (4-bit base + LoRA)", M,
     "Loads the frozen base in 4-bit and trains LoRA on top. Fits a 7B model on one 24 GB GPU.",
     [pin("model", "model", True), pout("model", "model")], "base",
     [choice("quant", "Quantisation", "nf4", ["nf4", "fp4"]), integer("r", "Rank r", 16, 1, 1024, [8, 64])],
     ["lora_adapter"], glyph="layers")

comp("model_merge", "Merge Adapter / Model Soup", M,
     "Folds a LoRA adapter back into the weights, or averages several fine-tuned checkpoints.",
     [pin("model", "model", True), pout("model", "model")], "deploy",
     [choice("method", "Method", "merge_adapter", ["merge_adapter", "linear average", "TIES"])],
     ["serve_policy", "model_registry_rl"], glyph="merge")

# ---------------------------------------------------------------------------
# RL · Reward Signals
# ---------------------------------------------------------------------------
comp("answer_verifier", "Answer Verifier (math / exact)", R,
     "Checks the final answer against the reference answer and returns 1 or 0. A verifiable reward cannot be fooled by style.",
     [pout("reward", "reward_fn")], "reward",
     [choice("match", "Match rule", "math-equivalence", ["math-equivalence", "exact", "regex", "numeric tolerance"]),
      num("weight", "Weight", 1.0, 0, 10)],
     ["format_reward", "grpo_trainer"],
     lesson("A Python function that reads the completion's final answer and compares it with the dataset's answer column.",
            "Math, short-answer QA, classification. Pair it with a format reward.",
            math="r(x, y) = 1 if extract(y) == answer(x) else 0",
            pitfalls=["A loose extractor (for example 'last number in the text') lets the model game it.",
                      "A verifier alone can collapse diversity; one known failure is the policy always answering the same multiple-choice letter."]), glyph="check")

comp("unit_test_reward", "Unit-Test Executor", R,
     "Runs the generated code against tests in a sandbox. Reward is the share of tests passed.",
     [pout("reward", "reward_fn")], "reward",
     [integer("timeout_s", "Timeout (seconds)", 10, 1, 600), flag("partial_credit", "Partial credit per test", True), flag("sandbox", "Run in an isolated sandbox", True,
      "Never run model-written code on the training host itself.")],
     ["rloo_trainer", "grpo_trainer"], glyph="code")

comp("format_reward", "Format Reward", R,
     "Small reward for following the required output shape, such as reasoning inside <think> tags followed by <answer>.",
     [pout("reward", "reward_fn")], "reward",
     [text("pattern", "Regex", r"^<think>.*?</think>\s*<answer>.*?</answer>$"), num("weight", "Weight", 0.2, 0, 10, [0.05, 0.5])],
     ["answer_verifier"], glyph="brackets")

comp("length_penalty", "Length Penalty", R,
     "Subtracts reward for answers beyond a target length. Counters the drift toward long answers that judges and reward models reward.",
     [pout("reward", "reward_fn")], "reward",
     [integer("target_tokens", "Target length (tokens)", 512, 1, 32768), num("coef", "Penalty per 100 extra tokens", 0.05, 0, 5)],
     ["llm_judge_reward", "reward_model_pretrained"], glyph="ruler")

comp("llm_judge_reward", "LLM Judge Reward", R,
     "An LLM scores each completion against a rubric. Good for open-ended tasks; slow and biased toward length.",
     [pout("reward", "reward_fn")], "reward",
     [text("judge", "Judge model (Amazon Bedrock model or inference profile id)", "us.anthropic.claude-haiku-5-5"),
      choice("role", "Used for", "training", ["training", "final scoring"],
             "Train against a fast, cheap judge and score the final models with a different, stronger one, so a model cannot simply learn one judge's taste."),
      text("rubric", "Rubric", "correct, complete, concise, safe"),
      choice("scale", "Score scale", "1-10", ["0-1", "1-5", "1-10"]), num("weight", "Weight", 1.0, 0, 10),
      num("max_fail_share", "Stop the run when this share of judge calls fail", 0.1, 0, 1, [0.05, 0.2],
          "A judge that fails quietly gives every answer the same score, so the run would really train on the other rewards only. Counted after the first 64 calls.")],
     ["length_penalty", "online_dpo_trainer"],
     lesson("A prompt to a judge model that returns a number. The score becomes the reward.",
            "Writing quality, helpfulness, policy compliance: tasks with no exact answer.",
            pitfalls=["Judges reward length and confident tone. Add a length penalty and keep a separate final checker for evaluation.",
                      "Training against the same judge you evaluate with hides reward hacking."]), glyph="judge")

comp("custom_scorer", "Your Scorer (Python)", R,
     "Your own scoring code, imported from your Project Code. It gets the answer texts and the full dataset rows, so it can use any column, call a judge, and combine many checks into one score.",
     [pout("reward", "reward_fn")], "reward",
     [text("function", "Function (module:function)", "my_task.reward:score",
           "Called as function(texts, rows, **extra) and returns one number per answer, or one dict per answer (then name the key below). If it has a step argument, the training step is passed too."),
      text("extra", "Extra arguments (Python keywords)", "", "For example: mode=\"hybrid\""),
      text("result_key", "Score key, when it returns dicts", ""),
      flag("calls_bedrock", "Calls Amazon Bedrock", False, "Gives the training pods permission to invoke Bedrock models."),
      text("env", "Settings your code reads (NAME=value, space separated)", "", "Set as environment variables in every job, for example TRAIN_JUDGE=... MAX_JUDGE_FAIL=0.1"),
      num("weight", "Weight", 1.0, 0, 10)],
     ["project_code", "reward_combiner", "grpo_trainer"],
     lesson("Point at a function in your own code. The export wraps it in the shape TRL expects, rebuilding each answer's dataset row from the columns TRL passes in.",
            "Your task has its own definition of a good answer: many checks, weights per step, a judge, or rules that cap the score.",
            pitfalls=["Your code must be deterministic for the same answer, or the scores become noise.",
                      "Log every score's breakdown, so you can later see why an answer got its reward."]), glyph="check")

comp("reward_model_pretrained", "Reward Model (pretrained)", R,
     "An existing reward model that outputs a score for (prompt, answer).",
     [pout("reward", "reward_fn")], "reward",
     [text("model_id", "Model id", "trl-lib/Qwen2-0.5B-Reward")], ["ppo_trainer", "online_dpo_trainer"], glyph="star")

comp("process_reward_model", "Process Reward Model (PRM)", R,
     "Scores every reasoning step, not only the final answer. Step scores are combined with min, product or last.",
     [pout("reward", "reward_fn")], "reward",
     [choice("aggregate", "Combine step scores", "min", ["min", "product", "last"]), text("model_id", "PRM model id", "a step-level reward model")],
     ["best_of_n", "grpo_trainer"],
     lesson("A model that outputs a correctness probability after each step.",
            "Best-of-N or search at inference time, and step-level rewards during RL.",
            pitfalls=["Under GRPO, per-step rewards are summed, so placing them at steps changes nothing; it matters for PPO with GAE."],
            papers=["Lightman et al. 2023, Let's Verify Step by Step"]), glyph="steps")

comp("reward_combiner", "Reward Combiner", R,
     "Adds several reward signals with weights into one score.",
     [pin("rewards", "reward_fn", True), pout("reward", "reward_fn")], "reward",
     [choice("aggregation", "Aggregation", "sum_then_normalize", ["sum_then_normalize", "normalize_then_sum"], src="trl", trl="multi_objective_aggregation",
             hint="TRL GRPO default is sum_then_normalize.")],
     ["answer_verifier", "format_reward"], glyph="plus")

# ---- multi-objective: constraints with a Lagrangian penalty (Safe RLHF, Dai et al. 2023, arXiv 2310.12773)
comp("cost_constraint", "Constraint (cost limit)", R,
     "Turns one score into a limit the model must respect, for example: harmful answers at most 10% of the time. The score plugged in is the cost; the Constrained Reward penalises the model only while the limit is broken.",
     [pin("cost", "reward_fn", True, label="the cost: a judge, scorer or checker that measures what must stay limited"), pout("constraint", "constraint")], "reward",
     [text("name", "Name", "harm"),
      choice("sense", "Keep the batch average", "at most", ["at most", "at least"]),
      num("limit", "Limit", 0.1, -1000, 1000, hint="On the cost's own scale; a judge here scores 0 to 1."),
      num("lambda_init", "Starting penalty weight λ", 0.0, 0, 1000),
      num("lambda_lr", "How fast λ moves", 0.05, 0, 100, [0.01, 0.2], "After each batch: λ ← λ + this × (average cost − limit), never below 0."),
      num("lambda_max", "Largest λ", 10.0, 0, 10000)],
     ["lagrangian_reward", "llm_judge_reward", "custom_scorer"],
     lesson("A limit on one score, with its own penalty weight λ that the training adjusts.",
            "One goal must stay within a bound (harm, length, cost, refusals) while another is maximised.",
            pitfalls=["The limit must be reachable; if it is not, λ grows to its maximum and the main goal is ignored.",
                      "Check the cost on held-out prompts too; the training cost only shows the training prompts."],
            papers=["Dai et al. 2023, Safe RLHF (arXiv 2310.12773)"]), glyph="shield")

comp("lagrangian_reward", "Constrained Reward (Lagrangian)", R,
     "Maximises the objective while keeping every connected constraint within its limit. Each answer's reward is the objective minus λ × (cost − limit) for each constraint, and λ is raised while the limit is broken and lowered when it is kept (Lagrangian relaxation).",
     [pin("objective", "reward_fn", True, label="what to maximise: one reward, or a Reward Combiner"),
      pin("constraints", "constraint", True, label="one or more constraints"), pout("reward", "reward_fn")], "reward",
     [choice("update", "Update λ", "every batch", ["every batch", "fixed (never update)"],
             "Fixed λ turns this into a plain weighted sum with a penalty, which is the no-constraint baseline to compare against.")],
     ["cost_constraint", "grpo_trainer", "rloo_trainer"],
     lesson("A reward function that wraps the objective and the costs, and keeps one λ per constraint that it updates after every batch.",
            "Helpful under a harm limit, correct under a length limit: any goal that must not be bought by breaking a bound.",
            math="r = r_obj(x,y) - sum_i lambda_i * ( c_i(x,y) - d_i ),   lambda_i <- max(0, lambda_i + eta * ( mean c_i - d_i ))",
            pitfalls=["λ is learned per GPU process from that process's batches; with many GPUs the values differ slightly.",
                      "Watch the λ curve: a λ that keeps climbing means the limit cannot be met."],
            papers=["Dai et al. 2023, Safe RLHF (arXiv 2310.12773)"]), glyph="scale")

comp("reward_normalizer", "Reward Normalizer / Clipper", R,
     "Whitens rewards to mean 0 and std 1, and clips outliers. Stabilises PPO with a learned reward model.",
     [pin("reward", "reward_fn", True), pout("reward", "reward_fn")], "reward",
     [num("clip", "Clip at +/-", 5.0, 0.1, 100)], ["ppo_trainer"], glyph="ruler")

comp("constitution", "Constitution / Principles", R,
     "A written list of rules the AI labeler or judge applies, as in Constitutional AI.",
     [pout("principles", "control")], "reward",
     [text("principles", "Principles", "be helpful; refuse harmful requests; do not invent facts")],
     ["ai_labeler"], glyph="scroll")

# ---------------------------------------------------------------------------
# RL · Rollout & Sampling
# ---------------------------------------------------------------------------
comp("rollout_engine", "Rollout Engine (vLLM / SGLang)", S,
     "Generates completions from the current policy. Online trainers can run this internally; drop it when you need rollouts outside a trainer.",
     [pin("model", "model", True), pin("prompts", "prompts", True), pout("rollouts", "rollouts")], "rollout",
     [choice("engine", "Engine", "vLLM", ["vLLM", "SGLang", "HF generate"]),
      choice("vllm_mode", "vLLM mode", "colocate", ["colocate", "server"], "colocate: vLLM shares the training GPUs. server: a separate vLLM server.", "trl", "vllm_mode"),
      num("gpu_memory_utilization", "GPU memory share for vLLM", 0.3, 0.05, 0.95, "colocate: the share of the training GPUs vLLM may use. server: the share of the vLLM server's own GPU.", src="trl", trl="vllm_gpu_memory_utilization"),
      {**integer("max_model_len", "Context length (tokens)", 16384, 512, 1048576, src="trl", trl="vllm_max_model_length"),
       "explain": {"*": "The longest conversation vLLM accepts: prompt plus every turn so far. A try whose transcript grows past it stops with a model error."}},
      {**choice("dtype", "Generation dtype", "auto", ["auto", "bfloat16", "float16"]),
       "explain": {"auto": "vLLM uses the model's own dtype.", "bfloat16": "The same number format the trainer uses, so the log-probabilities of a try match the trainer's more closely.",
                   "float16": "Half precision; slightly different log-probabilities from a bfloat16 trainer."}},
      integer("n", "Samples per prompt", 4, 1, 256),
      num("temperature", "Temperature", 1.0, 0, 2, [0.7, 1.2]), num("top_p", "Top-p", 1.0, 0.01, 1), integer("max_new_tokens", "Max new tokens", 512, 1, 65536)],
     ["best_of_n", "rejection_sampler", "pair_builder"], glyph="dice")

comp("best_of_n", "Best-of-N Selector", S,
     "Samples N answers and keeps the one the scorer likes most. Inference-time compute instead of training.",
     [pin("rollouts", "rollouts", True), pin("scorer", "reward_fn", True), pout("rollouts", "rollouts")], "rollout",
     [integer("n", "N", 8, 1, 1024, [4, 64]), choice("strategy", "Strategy", "ORM best-of-N", ["ORM best-of-N", "PRM best-of-N", "PRM step search", "PRM filter then ORM rank"])],
     ["process_reward_model", "final_checker"],
     lesson("Generate N, score each, return the top one.",
            "When you can spend more compute per request but cannot train, or as a strong baseline for RL.",
            pitfalls=["Compare strategies at the same token budget.", "Score winners with a separate final checker, never with the scorer that picked them."]), glyph="trophy")

comp("rejection_sampler", "Rejection Sampler", S,
     "Keeps only rollouts that pass the reward check and turns them into new SFT data (expert iteration / STaR).",
     [pin("rollouts", "rollouts", True), pin("scorer", "reward_fn", True), pout("demos", "demos")], "rollout",
     [num("threshold", "Keep if reward at least", 1.0, -100, 100), integer("keep_per_prompt", "Keep at most per prompt", 1, 1, 64)],
     ["sft_trainer"], glyph="funnel")

comp("tool_environment", "Agent Environment (multi-turn / tools)", S,
     "A stateful environment the policy acts in over several turns, such as a shell, a browser or a game. It also returns the reward at the end.",
     [pout("env", "env"), pout("reward", "reward_fn")], "rollout",
     [integer("max_turns", "Max turns", 8, 1, 200), text("tools", "Tools", "python, search")],
     ["grpo_trainer"], glyph="globe")

# ---------------------------------------------------------------------------
# RL · Trainers
# ---------------------------------------------------------------------------
comp("sft_trainer", "SFT Trainer", T,
     "Supervised fine-tuning: next-token loss on demonstrations. Teaches format and basic behaviour before any preference or RL stage.",
     [pin("model", "model", True), pin("demos", "demos", True), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(2e-5, rec=(5e-6, 1e-4)), integer("epochs", "Epochs", 3, 1, 50, [1, 5], trl="num_train_epochs"),
      integer("max_length", "Max sequence length", 1024, 16, 131072, src="trl", trl="max_length"),
      choice("loss_type", "Loss", "nll", ["nll", "dft"], src="trl", trl="loss_type")],
     ["sft_dataset", "dpo_trainer"],
     lesson("Minimise cross-entropy of the demonstration tokens.", "Stage 1 of almost every pipeline.",
            math="L_SFT = - sum_t log pi_theta(y_t | x, y_<t)",
            pitfalls=["Too many epochs on a small set makes answers repetitive and hurts later RL exploration."]),
     method="sft", glyph="loop")

comp("reward_trainer", "Reward Model Trainer", T,
     "Trains a model to give the chosen answer a higher score than the rejected one (Bradley-Terry loss). Its output is a reward signal for PPO or Best-of-N.",
     [pin("model", "model", True), pin("pairs", "pref_pairs", True), ADDON, pout("reward", "reward_fn"), pout("metrics", "metric")], "reward",
     [lr(1e-4, rec=(1e-6, 2e-4)), integer("epochs", "Epochs", 1, 1, 20, [1, 2], trl="num_train_epochs"),
      num("center_rewards_coefficient", "Center rewards coefficient", 0.0, 0, 1, hint="Small values (about 0.01) keep scores near zero.", trl="center_rewards_coefficient")],
     ["preference_dataset", "ppo_trainer"],
     lesson("Score chosen and rejected, push the difference up.", "Classic RLHF stage 2.",
            math="L_RM = - log sigmoid( r(x, y_chosen) - r(x, y_rejected) )",
            pitfalls=["Watch pairwise accuracy on held-out pairs; 65-75% is typical for chat data.",
                      "More than one epoch overfits quickly."], papers=["Ouyang et al. 2022, InstructGPT"]),
     method="reward", glyph="star")

comp("ppo_trainer", "PPO Trainer", T,
     "Proximal Policy Optimization. Online RL with a learned critic and a KL penalty to the reference. The classic RLHF optimizer; the most moving parts.",
     [pin("model", "model", True), pin("prompts", "prompts", True), pin("reward", "reward_fn", True), pin("ref", "ref_model", True),
      pin("critic", "critic", True), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(3e-6, rec=(1e-7, 1e-5)), num("kl_coef", "KL coefficient", 0.05, 0, 1, [0.01, 0.2], "Too low and the policy hacks the reward.", "trl", "kl_coef"),
      num("cliprange", "Clip range epsilon", 0.2, 0.01, 1, [0.1, 0.3], src="trl", trl="cliprange"),
      num("vf_coef", "Value loss coefficient", 0.1, 0, 10, src="trl", trl="vf_coef"),
      integer("num_ppo_epochs", "PPO epochs per batch", 4, 1, 16, [1, 4], trl="num_ppo_epochs"),
      num("temperature", "Rollout temperature", 0.7, 0, 2, [0.6, 1.2], trl="temperature")],
     ["value_model", "reference_model", "reward_trainer"],
     lesson("Sample, score with the reward model minus a KL penalty, estimate advantages with the critic, take clipped policy-gradient steps.",
            "When you have a good reward model and the compute for four models (policy, reference, critic, reward).",
            math="L = - E[ min( rho*A, clip(rho, 1-eps, 1+eps)*A ) ],  rho = pi_theta / pi_old,  reward = r - beta*KL",
            pitfalls=["Four models in memory. On one GPU, offload optimizer state.", "Track KL and mean response length; both should rise slowly, not jump."],
            papers=["Schulman et al. 2017", "Ouyang et al. 2022"]),
     method="ppo", glyph="loop")

comp("grpo_trainer", "GRPO Trainer", T,
     "Group Relative Policy Optimization. Samples a group of answers per prompt and uses each answer's reward relative to its group as the advantage. No critic.",
     [pin("model", "model", True), pin("prompts", "prompts", True), pin("reward", "reward_fn", True),
      pin("ref", "ref_model", {"param": "beta", "op": ">", "value": 0}), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(1e-6, rec=(1e-7, 5e-6)), integer("num_generations", "Group size G (generations per prompt)", 8, 1, 256, [4, 16], "Must be at least 2: the advantage compares answers inside a group.", "trl", "num_generations"),
      num("beta", "KL coefficient beta", 0.0, 0, 1, [0.0, 0.1], "TRL default 0.0 skips the reference model entirely.", "trl", "beta"),
      {**num("epsilon", "Clip epsilon", 0.2, 0.01, 1, [0.1, 0.3], src="trl", trl="epsilon"),
       "explain": {"*": "How far one update may move an answer's probability: the new/old ratio is cut at 1 - epsilon and 1 + epsilon. It only matters when the same tries are trained on more than once (Updates per batch above 1)."}},
      {**integer("num_iterations", "Updates per batch", 1, 1, 16, [1, 4], src="trl", trl="num_iterations"),
       "explain": {"*": "How many gradient updates are made on the same batch of tries before new tries are sampled. 1 is TRL's default; above 1, the clip epsilon keeps each update small."}},
      {**choice("loss_type", "Loss aggregation", "dapo", ["dapo", "grpo", "dr_grpo", "bnpo", "cispo"], "grpo has a length bias; dapo is TRL's default.", "trl", "loss_type"),
       "explain": {"dapo": "Every trained token in the batch counts the same: the loss is summed over all tokens and divided by their number.",
                   "bnpo": "The same as dapo here: an average over every trained token in the batch.",
                   "grpo": "Each answer's tokens are averaged first, then the answers are averaged, so a short answer's tokens weigh more than a long one's.",
                   "dr_grpo": "Summed over all tokens and divided by a fixed number (answers x the longest allowed answer), so length never changes the weight of a token.",
                   "cispo": "Clips the importance weight instead of the update and keeps every token's gradient."}},
      choice("scale_rewards", "Reward scaling", "group", ["group", "batch", "none"], src="trl", trl="scale_rewards"),
      num("temperature", "Rollout temperature", 1.0, 0, 2, [0.7, 1.2], "Low temperature makes all G answers alike, so advantages become zero.", "trl", "temperature"),
      integer("max_completion_length", "Max completion tokens", 512, 16, 131072, src="trl", trl="max_completion_length"),
      integer("per_device_train_batch_size", "Answers per GPU per micro-batch", 8, 1, 4096, hint="Times the GPUs and the accumulation steps, this must be a multiple of the samples per prompt G.", src="trl", trl="per_device_train_batch_size"),
      integer("gradient_accumulation_steps", "Gradient accumulation steps", 1, 1, 1024, src="trl", trl="gradient_accumulation_steps"),
      num("epochs", "Epochs", 3.0, 0.01, 100, [1, 3], src="trl", trl="num_train_epochs"),
      flag("gradient_checkpointing", "Gradient checkpointing", True, "Recomputes activations in the backward pass: slower, but a full fine-tune fits next to vLLM on one GPU.", trl="gradient_checkpointing"),
      {**num("max_grad_norm", "Gradient clip (max norm)", 1.0, 0, 100, [0.5, 1.0], src="trl", trl="max_grad_norm"),
       "explain": {"*": "Before each update the gradient is scaled down if its size is above this number, so one unusual batch cannot make a huge step. 1.0 is TRL's default; 0 turns it off."}}],
     ["answer_verifier", "curriculum_filter", "format_reward"],
     lesson("For each prompt, sample G answers, score them, normalise each reward by the group's mean and standard deviation, and apply a clipped policy-gradient update.",
            "Verifiable rewards (math, code, format) and limited memory: there is no critic.",
            math="A_i = ( r_i - mean(r_1..r_G) ) / std(r_1..r_G)",
            pitfalls=["If all G answers get the same reward, the group teaches nothing. Filter prompts by difficulty.",
                      "A verifier-only reward can collapse to one answer; add a judge or diversity check."],
            papers=["Shao et al. 2024, DeepSeekMath", "DeepSeek-AI 2025, DeepSeek-R1"]),
     method="grpo", glyph="loop")

comp("rloo_trainer", "RLOO Trainer", T,
     "REINFORCE Leave-One-Out. Like GRPO but each answer's baseline is the mean reward of the other answers for the same prompt.",
     [pin("model", "model", True), pin("prompts", "prompts", True), pin("reward", "reward_fn", True),
      pin("ref", "ref_model", {"param": "beta", "op": ">", "value": 0}), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(1e-6, rec=(1e-7, 5e-6)), integer("num_generations", "Samples per prompt k", 2, 1, 256, [2, 8], "Must be at least 2.", "trl", "num_generations"),
      num("beta", "KL coefficient beta", 0.05, 0, 1, [0.0, 0.1], src="trl", trl="beta"),
      num("temperature", "Rollout temperature", 1.0, 0, 2, [0.7, 1.2], trl="temperature")],
     ["unit_test_reward", "grpo_trainer"],
     lesson("Baseline for answer i is the mean reward of the other k-1 answers.", "Cheap online RL with as few as 2 samples per prompt.",
            math="A_i = r_i - (1/(k-1)) * sum_{j != i} r_j", papers=["Ahmadian et al. 2024, Back to Basics"]),
     method="rloo", glyph="loop")

comp("reinforce_pp_trainer", "REINFORCE++ Trainer", T,
     "Critic-free policy gradient with a global (batch-level) advantage normalisation and token-level KL. Available in OpenRLHF and veRL.",
     [pin("model", "model", True), pin("prompts", "prompts", True), pin("reward", "reward_fn", True), pin("ref", "ref_model", True), ADDON,
      pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(5e-7, rec=(1e-7, 5e-6)), num("kl_coef", "KL coefficient", 0.01, 0, 1, [0.0, 0.1]), integer("n_samples", "Samples per prompt", 4, 1, 64)],
     ["grpo_trainer"], method="reinforce_pp", glyph="loop")

comp("dpo_trainer", "DPO Trainer", T,
     "Direct Preference Optimization. Learns from preference pairs with a classification-style loss. No reward model and no sampling during training.",
     [pin("model", "model", True), pin("pairs", "pref_pairs", True), pin("ref", "ref_model", True), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(1e-6, rec=(1e-7, 5e-6)), num("beta", "Beta", 0.1, 0.001, 5, [0.01, 0.5], "Higher beta keeps the policy closer to the reference.", "trl", "beta"),
      choice("loss_type", "Loss", "sigmoid", ["sigmoid", "ipo", "hinge", "sigmoid_norm", "robust"], src="trl", trl="loss_type"),
      integer("epochs", "Epochs", 1, 1, 10, [1, 3], trl="num_train_epochs"), integer("max_length", "Max length", 1024, 16, 131072, src="trl", trl="max_length")],
     ["sft_trainer", "preference_dataset", "reference_model"],
     lesson("Raise the log-probability margin of chosen over rejected, measured relative to the reference model.",
            "You have preference pairs and want a stable, cheap offline method.",
            math="L = - log sigmoid( beta * [ (log pi(y_w|x) - log pi_ref(y_w|x)) - (log pi(y_l|x) - log pi_ref(y_l|x)) ] )",
            pitfalls=["Both chosen and rejected log-probs can fall together; watch the chosen log-prob, not only the margin.",
                      "Off-policy pairs work much better after SFT on the chosen answers."], papers=["Rafailov et al. 2023"]),
     method="dpo", glyph="scale")

comp("ipo_trainer", "IPO Trainer", T,
     "Identity Preference Optimization: DPO with a squared loss that stops the margin from growing without limit. Less overfitting on noisy or deterministic preferences.",
     [pin("model", "model", True), pin("pairs", "pref_pairs", True), pin("ref", "ref_model", True), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(1e-6, rec=(1e-7, 5e-6)), num("beta", "Tau (regularisation)", 0.1, 0.001, 5, [0.01, 1.0], "In TRL this is DPO's beta with loss_type ipo.", "trl", "beta")],
     ["dpo_trainer"], lesson("Squared loss toward a fixed margin of 1/(2 tau).", "Preference data that is noisy or nearly always one-sided.",
                            math="L = ( h - 1/(2*tau) )^2,  h = log-ratio margin as in DPO", papers=["Azar et al. 2023"]),
     method="ipo", glyph="scale")

comp("simpo_trainer", "SimPO Trainer", T,
     "Simple Preference Optimization: reference-free. Uses the average log-probability per token and a target margin. Lower memory than DPO.",
     [pin("model", "model", True), pin("pairs", "pref_pairs", True), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(1e-6, rec=(3e-7, 1e-6)), num("beta", "Beta", 2.0, 0.1, 20, [2.0, 2.5]), num("gamma_ratio", "Margin ratio gamma/beta", 0.5, 0, 2, [0.3, 0.8])],
     ["dpo_trainer"], lesson("Length-normalised log-prob margin with a target gap; no reference model.",
                            "Memory-limited preference tuning.", math="L = - log sigmoid( beta/|y_w| * log pi(y_w|x) - beta/|y_l| * log pi(y_l|x) - gamma )",
                            pitfalls=["Sensitive to learning rate; sweep it first."], papers=["Meng et al. 2024"]),
     method="simpo", glyph="scale")

comp("orpo_trainer", "ORPO Trainer", T,
     "Odds Ratio Preference Optimization: SFT and preference learning in one stage, with no reference model.",
     [pin("model", "model", True), pin("pairs", "pref_pairs", True), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(1e-6, rec=(1e-7, 5e-5)), num("beta", "Lambda (odds-ratio weight)", 0.1, 0.001, 5, [0.05, 0.5], src="trl", trl="beta")],
     ["preference_dataset"], lesson("NLL on the chosen answer plus a penalty on the odds ratio of rejected vs chosen.",
                                   "Starting from a base model with preference data, one GPU, one stage.",
                                   math="L = L_SFT(y_w) - lambda * log sigmoid( log( odds(y_w|x) / odds(y_l|x) ) )", papers=["Hong et al. 2024"]),
     method="orpo", glyph="scale")

comp("kto_trainer", "KTO Trainer", T,
     "Kahneman-Tversky Optimization: learns from single answers marked good or bad, with no pairs needed.",
     [pin("model", "model", True), pin("labels", "labels", True), pin("ref", "ref_model", True), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(1e-6, rec=(1e-7, 5e-6)), num("beta", "Beta", 0.1, 0.001, 5, [0.01, 0.5], src="trl", trl="beta"),
      num("desirable_weight", "Desirable weight", 1.0, 0, 10, src="trl", trl="desirable_weight"),
      num("undesirable_weight", "Undesirable weight", 1.0, 0, 10, src="trl", trl="undesirable_weight")],
     ["binary_feedback_dataset"], lesson("Pushes good answers above, and bad answers below, a reference point estimated from the batch KL.",
                                        "Thumbs up/down logs; unbalanced feedback.",
                                        math="v(x,y) = lambda_D * sigmoid(beta*(r - z0)) if good,  lambda_U * sigmoid(beta*(z0 - r)) if bad;  r = log pi/pi_ref",
                                        pitfalls=["Balance the weights: (desirable_weight x good rows) : (undesirable_weight x bad rows) between 1:1 and 4:3 (TRL docs)."],
                                        papers=["Ethayarajh et al. 2024"]),
     method="kto", glyph="thumb")

comp("online_dpo_trainer", "Online DPO Trainer", T,
     "Samples two answers from the current policy, lets a judge or reward model pick the winner, and applies the DPO loss on that fresh pair.",
     [pin("model", "model", True), pin("prompts", "prompts", True), pin("judge", "reward_fn", True), pin("ref", "ref_model", True), ADDON,
      pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(5e-7, rec=(1e-7, 5e-6)), num("beta", "Beta", 0.1, 0.001, 5, [0.01, 0.5], src="trl", trl="beta"),
      num("temperature", "Sampling temperature", 0.9, 0, 2, [0.7, 1.2], trl="temperature")],
     ["llm_judge_reward", "dpo_trainer"], lesson("DPO, but the pairs are always on-policy.", "You have a judge or reward model but no fixed preference set.",
                                                papers=["Guo et al. 2024, Direct Language Model Alignment from Online AI Feedback"]),
     method="online_dpo", glyph="scale")

# SPIN settings follow the official code (github.com/uclaml/SPIN, configs/config.yaml and
# spin/generate.py, checked 2026-12-22): beta 0.1, learning rate 5e-7, 3 epochs per round,
# max length 1024, greedy generation of up to 256 new tokens, and from round 2 on the
# training set is this round's pairs plus the previous round's.
comp("spin_trainer", "SPIN Trainer (self-play)", T,
     "Self-Play fIne-tuNing. Each round, last round's model writes its own answer to every prompt in the demonstration set. "
     "Training then makes the real answer more likely and the model's own answer less likely, with a DPO-style loss. "
     "The trained model is the opponent and the frozen reference for the next round. It needs no preference labels and no reward model.",
     [pin("model", "model", True, label="the starting model, usually after SFT on the same data"),
      pin("demos", "demos", True, label="demonstrations: prompts with real answers"),
      pin("ref", "ref_model"), ADDON, pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(5e-7, src="spin", rec=(1e-7, 1e-6)),
      num("beta", "Beta", 0.1, 0.001, 5, [0.05, 0.5], "Higher beta keeps each round closer to the last round's model.", "spin", "beta"),
      choice("loss_type", "Loss", "sigmoid", ["sigmoid", "hinge"], "sigmoid is the SPIN loss; hinge is the SLiC variant. Both exist in TRL's DPO.", "spin", "loss_type"),
      integer("rounds", "Rounds (self-play iterations)", 3, 1, 10, [2, 4], "The paper ran 4 rounds (iteration 0 to 3); gains shrink after round 3.", "spin"),
      integer("epochs", "Epochs per round", 3, 1, 10, [1, 3], src="spin", trl="num_train_epochs"),
      integer("max_length", "Max length", 1024, 16, 131072, src="spin", trl="max_length"),
      integer("gen_max_tokens", "Longest self-written answer (tokens)", 256, 16, 8192, hint="Greedy decoding, as in the paper's generation step.", src="spin"),
      flag("keep_previous", "Also train on the previous round's pairs", True, "The paper trains round 2 and later on this round's pairs plus the previous round's.", "spin")],
     ["sft_trainer", "sft_dataset", "dpo_trainer"],
     lesson("Pairs are built, not collected: chosen is the real answer from the demonstration set, rejected is what last round's model wrote for the same prompt.",
            "You have good demonstrations (for example an SFT set) and no preference labels, and SFT alone has stopped improving.",
            math="L = - log sigmoid( beta * [ log pi(y|x)/pi_t(y|x) - log pi(y'|x)/pi_t(y'|x) ] ),  y = real answer,  y' ~ pi_t (last round's model)",
            pitfalls=["The real answers must be better than what the model writes. If the model already matches them, chosen and rejected look alike and nothing is learned.",
                      "Start from a model that was fine-tuned on these demonstrations; the paper starts every run from an SFT model.",
                      "Each round needs a full generation pass over the dataset, so the cost grows with the number of rounds."],
            papers=["Chen et al. 2024, Self-Play Fine-Tuning Converts Weak Language Models to Strong Language Models (ICML)"]),
     method="spin", glyph="loop")

# MODPO follows the official code (github.com/ZHZisZZ/modpo, src/trainer/modpo_trainer.py, checked
# 2026-12-22): the DPO log-ratio gap minus a margin from the other objectives' rewards, divided by w0.
comp("modpo_trainer", "MODPO Trainer (multi-objective DPO)", T,
     "DPO on one objective's preference pairs, with the other objectives added as a margin from their reward signals. Training once per weight w gives a Pareto front of models without any RL.",
     [pin("model", "model", True), pin("pairs", "pref_pairs", True, label="preference pairs for the main objective"),
      pin("margins", "reward_fn", True, label="one reward per other objective"), pin("ref", "ref_model", True), ADDON,
      pout("model", "model"), pout("metrics", "metric")], "optimize",
     [lr(5e-7, src="modpo", rec=(1e-7, 5e-6)),
      num("w", "Weight of the main objective w0", 0.5, 0.01, 1, [0.1, 0.9], "The other objectives share 1 − w0 equally. Sweep it for the Pareto front.", "modpo"),
      num("beta", "Beta", 0.1, 0.001, 5, [0.05, 0.5], src="modpo"),
      integer("epochs", "Epochs", 1, 1, 10),
      integer("max_length", "Max length", 1024, 16, 131072),
      integer("per_device_train_batch_size", "Pairs per GPU per micro-batch", 4, 1, 512),
      integer("gradient_accumulation_steps", "Gradient accumulation steps", 4, 1, 1024)],
     ["dpo_trainer", "pareto_sweep", "preference_dataset"],
     lesson("The margin is computed once for every pair before training, from the other objectives' scores of the chosen and the rejected answer.",
            "You have preference pairs for one goal and a scorer for the others, and want several trade-offs cheaply.",
            math="L = - log sigmoid( (1/w0) * [ beta*(log pi/pi_ref (y_w) - log pi/pi_ref (y_l)) - w_rest . (r_rest(y_w) - r_rest(y_l)) ] )",
            pitfalls=["Put the margin rewards on comparable scales (0 to 1); a large-scale margin swamps the preference signal.",
                      "As with DPO, start from an SFT model."],
            papers=["Zhou et al. 2024, Beyond One-Preference-Fits-All Alignment: MODPO (ACL Findings, arXiv 2310.03708)"]),
     method="modpo", glyph="scale")

# ---------------------------------------------------------------------------
# RL · Objective & Regularization
# ---------------------------------------------------------------------------
comp("kl_penalty", "KL Penalty to Reference", O,
     "Adds beta times the KL divergence to the reference model, so the policy cannot drift far just to please the reward.",
     [pin("ref", "ref_model", True), pout("reg", "regularizer")], "optimize",
     [num("coef", "Coefficient", 0.05, 0, 1, [0.01, 0.2]), choice("estimator", "Estimator", "k1", ["k1", "k3"], src="trl"), flag("adaptive", "Adaptive (target KL)", False)],
     ["reference_model", "ppo_trainer"], lesson("Penalty on log pi - log pi_ref, per token or per sequence.", "Any online method with a learned or judge reward.",
                                               math="r_total = r - beta * ( log pi_theta(y|x) - log pi_ref(y|x) )"), glyph="anchor")

comp("entropy_bonus", "Entropy Bonus", O,
     "Rewards keeping the token distribution spread out, which delays the collapse to one answer.",
     [pout("reg", "regularizer")], "optimize", [num("coef", "Coefficient", 0.001, 0, 0.1)], ["grpo_trainer"], glyph="sparkle")

comp("nll_anchor", "SFT Loss Anchor (RPO)", O,
     "Adds a small next-token loss on the chosen answer to DPO, so the chosen log-probability does not fall.",
     [pout("reg", "regularizer")], "optimize", [num("alpha", "Weight alpha", 1.0, 0, 10, hint="Exported to TRL as DPO loss_type ['sigmoid', 'sft'] with loss_weights [1.0, alpha].")],
     ["dpo_trainer"], glyph="anchor")

# ---------------------------------------------------------------------------
# RL · Evaluation & Ablation
# ---------------------------------------------------------------------------
comp("eval_prompt_set", "Held-out Eval Prompts", E,
     "Prompts never used in training. Every comparison is made on these.",
     [pout("prompts", "prompts")], "eval", [text("dataset", "Dataset id or path", "your held-out split"), integer("size", "Number of prompts", 500, 1, 1_000_000)],
     ["benchmark_eval", "win_rate_eval", "decontaminator"], glyph="db")

comp("custom_eval", "Your Evaluation (command)", E,
     "Runs your own evaluation command on the final model, in a GPU job with your Project Code. {model} in the command is replaced by the folder of the trained model.",
     [pin("model", "model", True), pout("metrics", "metric")], "eval",
     [text("command", "Command", "python -m my_task.evaluate --model {model} --out /out"),
      flag("calls_bedrock", "Calls Amazon Bedrock", False, "Gives the evaluation pod permission to invoke Bedrock models, for example a final judge."),
      text("env", "Settings your code reads (NAME=value, space separated)", "")],
     ["project_code", "benchmark_eval"],
     lesson("A shell command run inside the evaluation job. Everything it writes to /out is copied to S3 next to the model.",
            "Your project already has its own evaluation, with its own prompts and scoring.",
            pitfalls=["Evaluate on prompts the model never trained on.", "Score with a different judge than the one in the training reward."]), glyph="chart")

comp("benchmark_eval", "Benchmark (accuracy / pass@k)", E,
     "Runs the model on held-out prompts with an objective checker and reports accuracy or pass@k.",
     [pin("model", "model", True), pin("prompts", "prompts", True), pout("metrics", "metric")], "eval",
     [integer("k", "k for pass@k", 1, 1, 256), integer("samples", "Samples per prompt", 1, 1, 256)],
     ["eval_prompt_set", "experiment_tracker"], glyph="chart")

comp("win_rate_eval", "Win-Rate vs Baseline", E,
     "A judge compares the new model's answer with the baseline's answer for each held-out prompt and reports the share won.",
     [pin("model", "model", True), pin("prompts", "prompts", True), pout("metrics", "metric")], "eval",
     [text("judge", "Final judge (not the training judge)", "a different, stronger model"), flag("length_controlled", "Length-controlled", True)],
     ["eval_prompt_set"], glyph="trophy")

comp("final_checker", "Independent Final Checker", E,
     "Scores selected answers with a checker that played no part in selecting or training them.",
     [pin("rollouts", "rollouts", True), pout("metrics", "metric")], "eval", [text("checker", "Checker", "exact answer match + a separate judge")],
     ["best_of_n"], glyph="check")

comp("safety_eval", "Safety & Refusal Eval", E,
     "Measures harmful compliance and over-refusal on red-team and benign prompt sets.",
     [pin("model", "model", True), pin("prompts", "prompts"), pout("metrics", "metric")], "eval", [], ["win_rate_eval"], glyph="shield")

comp("reward_hacking_monitor", "Reward-Hacking Monitor", E,
     "Raises an alarm when training reward rises while held-out quality stays flat, or when KL, answer length or repetition jumps.",
     [pin("metrics", "metric", True), pout("alerts", "control")], "eval",
     [num("max_kl", "Alert if KL above", 10.0, 0, 1000), num("max_len_growth", "Alert if length grows by more than x", 2.0, 1, 20)],
     ["experiment_tracker"], lesson("Compares training-reward trend with held-out metrics and KL.",
                                    "Every RL run with a learned or judge reward.",
                                    pitfalls=["The common pattern: reward up, win rate flat, answers twice as long."]), glyph="alarm")

comp("experiment_tracker", "Experiment Tracker", E,
     "Logs every metric, config and sample so runs can be compared and reproduced.",
     [pin("metrics", "metric", True), pout("metrics", "metric")], "eval", [choice("backend", "Backend", "Weights & Biases", ["Weights & Biases", "MLflow", "TensorBoard"])],
     ["ablation_sweep"], glyph="chart")

comp("ablation_sweep", "Ablation Sweep", E,
     "Runs the same pipeline several times, changing one thing at a time, so you know which part of the design caused the gain.",
     [pout("sweep", "control")], "ablation",
     [text("variable", "What to vary", "beta"), text("values", "Values", "0.01, 0.1, 0.5"), integer("seeds", "Seeds per value", 3, 1, 20, [3, 5])],
     ["seed_replicates", "experiment_tracker"],
     lesson("A list of runs that differ in exactly one setting.", "Before claiming any improvement.",
            pitfalls=["Change one variable at a time.", "With fewer than 3 seeds per setting, most RL differences are noise."]), glyph="flask")

comp("pareto_sweep", "Pareto Sweep (reward weights)", E,
     "Trains the same stage once per weighting of its objectives, then marks the runs that no other run beats on every objective. Those runs are the Pareto front: each is a different best trade-off.",
     [pout("sweep", "control")], "ablation",
     [text("weights", "Weights of the first objective", "0.1, 0.3, 0.5, 0.7, 0.9",
           "For a Reward Combiner the other rewards share the rest equally; for MODPO this is w0.")],
     ["reward_combiner", "modpo_trainer", "model_soup"],
     lesson("One training job per weighting, run one after another, each with its own output folder.",
            "Before choosing weights: see what each trade-off costs on every objective.",
            math="run k: r = w_k * r_1 + (1 - w_k)/(n-1) * (r_2 + ... + r_n)",
            pitfalls=["Compare the runs on held-out prompts, not only on training rewards.", "Each weighting is a full training run; start with 3 to 5 weights."],
            papers=["Ramé et al. 2023 and Zhou et al. 2024 both report fronts made this way"]), glyph="chart")

comp("seed_replicates", "Seed Replicates", E,
     "Repeats one configuration with different random seeds to measure run-to-run variance.",
     [pout("seeds", "control")], "ablation", [integer("seeds", "Seeds", 3, 2, 50, [3, 5])], ["ablation_sweep"], glyph="dice")

comp("human_eval", "Human Evaluation", E,
     "People rate or compare answers on a sample of held-out prompts. The final word for subjective quality.",
     [pin("model", "model", True), pout("metrics", "metric")], "eval", [integer("items", "Items rated", 200, 10, 100000)], ["win_rate_eval"], glyph="people")

# ---------------------------------------------------------------------------
# RL · Frameworks & Infra
# ---------------------------------------------------------------------------
comp("fw_trl", "TRL (Hugging Face)", F,
     "Python library with SFT, Reward, GRPO, RLOO, DPO (including IPO and other loss types) and KTO trainers; PPO, ORPO, Online DPO and CPO/SimPO in its experimental package.",
     [pout("fw", "framework")], "infra", [text("version", "Version", "1.20.0")], ["sft_trainer", "grpo_trainer"], glyph="box")
comp("fw_openrlhf", "OpenRLHF", F,
     "Ray + vLLM + DeepSpeed framework. SFT, reward model, PPO, REINFORCE++, GRPO, RLOO, DPO/IPO/cDPO.",
     [pout("fw", "framework")], "infra", [text("version", "Version", "0.12")], ["ppo_trainer"], glyph="box")
comp("fw_verl", "veRL", F,
     "Hybrid-controller RL framework. SFT plus PPO, GRPO, GSPO, ReMax, REINFORCE++, RLOO, PRIME, DAPO, Dr.GRPO.",
     [pout("fw", "framework")], "infra", [text("version", "Version", "0.10")], ["grpo_trainer"], glyph="box")
comp("project_code", "Project Code (your repository)", F,
     "Your own code: the scorer, the prompt builder, data files and the evaluation. The setup script packs the folder and uploads it to S3; every job downloads it and runs inside it.",
     [pout("code", "control")], "infra",
     [text("folder", "Folder on your computer", "~/my-project", "Packed with git archive when it is a git repository (so ignored files stay out), otherwise with tar."),
      text("python_path", "Import root inside the folder", ".", "Added to PYTHONPATH, so module:function names resolve from here.")],
     ["custom_scorer", "custom_eval", "prompt_dataset"],
     lesson("A folder that becomes a code bundle in S3. Jobs start by downloading and unpacking it, so they always run the code you packed, not whatever is on a node.",
            "Whenever a part on the canvas points at your own functions or files.",
            pitfalls=["Keep secrets out of the folder; jobs read settings from environment variables instead."]), glyph="box")

comp("gpu_pool", "GPU Pool", F,
     "The accelerators for this stage. Used to estimate whether the models fit.",
     [pout("compute", "compute")], "infra",
     [choice("gpu", "GPU", "L40S 48GB", ["L4 24GB", "A10G 24GB", "L40S 48GB", "A100 80GB", "H100 80GB", "H200 141GB"]), integer("count", "GPUs", 1, 1, 4096)],
     ["deepspeed_zero", "vllm_colocate"], glyph="chip")
comp("deepspeed_zero", "DeepSpeed ZeRO / FSDP", F,
     "Shards optimizer state, gradients and weights across GPUs.", [pin("compute", "compute", True), pout("compute", "compute")], "infra",
     [choice("stage", "Stage", "ZeRO-3", ["ZeRO-2", "ZeRO-3", "FSDP"]), flag("offload", "Offload optimizer to CPU", False)], ["gpu_pool"], glyph="chip")
comp("vllm_colocate", "vLLM Generation Mode", F,
     "Where rollouts are generated: on the training GPUs (colocate) or on a separate vLLM server.",
     [pin("compute", "compute"), pout("compute", "compute")], "infra",
     [choice("mode", "Mode", "colocate", ["colocate", "server"], src="trl", trl="vllm_mode"), num("gpu_memory_utilization", "GPU memory share for vLLM", 0.3, 0.05, 0.95, src="trl", trl="vllm_gpu_memory_utilization")],
     ["grpo_trainer"], glyph="chip")

# ---------------------------------------------------------------------------
# RL · Deploy
# ---------------------------------------------------------------------------
comp("model_registry_rl", "Model Registry", X,
     "Stores the trained checkpoint with its config, data versions and eval results.", [pin("model", "model", True), pout("model", "model")], "deploy",
     [text("name", "Model name", "policy-v1")], ["serve_policy"], glyph="box")
comp("serve_policy", "Serve Policy (vLLM / SGLang)", X,
     "Deploys the trained policy behind an API.", [pin("model", "model", True), pout("metrics", "metric")], "deploy",
     [choice("engine", "Engine", "vLLM", ["vLLM", "SGLang"]), integer("replicas", "Replicas", 1, 1, 1000)], ["model_registry_rl"], glyph="rocket")


# ---------------------------------------------------------------------------
# Parts that live only inside a trainer box
# ---------------------------------------------------------------------------
comp("policy_slot", "Policy (trainable copy)", M,
     "The copy of the starting model that this trainer loads and updates. Its weights change at every step.",
     [], "optimize", [], ["base_model"], glyph="brain", internal=True)
comp("ref_precomputed", "Precomputed reference log-probs", M,
     "Runs the frozen reference once over the whole dataset before training and stores its log-probabilities, so the reference model is not kept in GPU memory during training.",
     [], "optimize", [], ["reference_model"], glyph="lock", internal=True)
comp("ref_checkpoint", "Reference from another checkpoint", M,
     "Uses a different saved model as the frozen reference, instead of a copy of the policy's starting point.",
     [], "optimize", [text("model_id", "Reference model id", "path or model id of the reference")], ["reference_model"], glyph="lock", internal=True)
comp("group_filter_off", "No group filtering", R,
     "Every sampled group is used, including groups where all answers got the same reward (they add nothing, since every advantage is 0).",
     [], "optimize", [], ["curriculum_filter"], glyph="funnel", internal=True)
comp("dynamic_group_filter", "Drop same-reward groups (dynamic sampling)", R,
     "During training, throws away any prompt whose sampled answers all got the same reward, and samples more prompts until the batch is full. The difficulty filter kept up to date as the model improves (DAPO).",
     [], "optimize",
     [{**choice("metric", "Compare answers by", "acc", ["acc", "score", "seq_reward"], src="verl"),
       "explain": {
         "*": "Which number must differ between a prompt's answers for the prompt to be kept. If every answer to a prompt has the same value, the group teaches nothing and is dropped.",
         "acc": "Whether each answer was right (1) or wrong (0), as the reward function reports it. A prompt is dropped when all its answers were right or all were wrong. This is DAPO's choice.",
         "score": "The reward function's own score for each answer, as it reports it. Use it when the score has more steps than right or wrong, such as partial credit.",
         "seq_reward": "The answer's whole reward, added up over its tokens, before any KL penalty. Use it when the reward function reports no acc or score of its own."}},
      {**integer("max_num_gen_batches", "Give up after N extra sampling rounds (0 = no limit)", 10, 0, 1000, src="verl"),
       "explain": {"*": "When too many prompts are dropped, the trainer samples another batch to fill the gap. After this many batches in one step it stops the run with an error asking you to check your data, because almost every prompt is too easy or too hard. 0 means it keeps sampling with no limit."}}],
     ["curriculum_filter"], glyph="funnel", internal=True)
comp("ref_refreshed", "Refreshed reference (TR-DPO)", M,
     "A reference that is moved part of the way toward the current policy every few hundred steps, so the KL or DPO term measures distance from a recent point instead of the start.",
     [], "optimize",
     [integer("sync_steps", "Refresh every N steps", 512, 1, 100000, src="trl", trl="ref_model_sync_steps"),
      num("mixup_alpha", "Mix alpha (share of the current policy)", 0.6, 0, 1, src="trl", trl="ref_model_mixup_alpha")],
     ["reference_model"], glyph="lock", internal=True)

# ---------------------------------------------------------------------------
# Trainer boxes: what one training job holds in memory.
#   role: trainable (weights change), frozen (never change), synced (gets a copy of the policy's weights)
#   allowed: what the user may swap into the slot
#   active_when: the slot is used only when a trainer setting says so
#   relations: lines drawn inside the box
#   port_slots: an input port that the box already satisfies; a part wired into
#               that port from outside replaces the slot
# ---------------------------------------------------------------------------
_POLICY = {"ref": "policy", "type_id": "policy_slot", "role": "trainable", "allowed": ["policy_slot"],
           "why": "Loaded from the model input. This is the copy that learns."}
_ROLLOUT = {"ref": "rollout", "type_id": "rollout_engine", "role": "synced", "allowed": ["rollout_engine"],
            "params": {"engine": "HF generate"}, "show": ["engine", "vllm_mode", "gpu_memory_utilization", "top_p", "max_model_len", "dtype"],
            "why": "Writes the answers that get scored. After every update it receives the policy's new weights."}
_REF_ALL = ["reference_model", "ref_precomputed", "ref_checkpoint", "ref_refreshed"]
# GRPO, RLOO and Online DPO start with vLLM sharing the training GPUs (TRL's colocate mode): the
# answer-writing step is most of their time, and the best-practice review recommends it anyway.
# TRL's own default is use_vllm=False; switch the slot to HF generate to match it.
_ROLLOUT_VLLM = {**_ROLLOUT, "params": {"engine": "vLLM", "vllm_mode": "colocate", "gpu_memory_utilization": 0.3}}


def _ref(allowed, active_when=None):
    r = {"ref": "ref", "type_id": "reference_model", "role": "frozen", "allowed": allowed,
         "why": "A copy of the policy's starting weights that never changes. The KL or DPO term measures distance from it."}
    if active_when:
        r["active_when"] = active_when
    return r


_REL_COPY = {"from": "policy", "to": "ref", "kind": "copy", "label": "frozen copy at the start"}
_REL_SYNC = {"from": "policy", "to": "rollout", "kind": "sync", "label": "weights copied after each update"}
BETA_ON = {"param": "beta", "op": ">", "value": 0}

TRAINER_BOXES = {
    "ppo_trainer": {"children": [_POLICY, _ref(["reference_model"]),
                                 {"ref": "critic", "type_id": "value_model", "role": "trainable", "allowed": ["value_model"], "show": ["init_from"],
                                  "why": "Predicts the reward still to come at each token. Trained alongside the policy."},
                                 _ROLLOUT],
                    "relations": [_REL_COPY, _REL_SYNC, {"from": "policy", "to": "critic", "kind": "init", "label": "trained alongside"}],
                    "port_slots": {"in_ref": "ref", "in_critic": "critic"}},
    "grpo_trainer": {"children": [_POLICY, _ref(["reference_model", "ref_refreshed"], BETA_ON), _ROLLOUT_VLLM,
                                  {"ref": "groupfilter", "type_id": "group_filter_off", "role": "noweights",
                                   "allowed": ["group_filter_off", "dynamic_group_filter"], "show": ["metric", "max_num_gen_batches"],
                                   "why": "What happens to a prompt whose answers all got the same reward. Off by default, as in TRL."}],
                     "relations": [_REL_COPY, _REL_SYNC, {"from": "rollout", "to": "groupfilter", "kind": "flow", "label": "scored groups"}],
                     "port_slots": {"in_ref": "ref"}},
    "rloo_trainer": {"children": [_POLICY, _ref(["reference_model"], BETA_ON), _ROLLOUT_VLLM],
                     "relations": [_REL_COPY, _REL_SYNC], "port_slots": {"in_ref": "ref"}},
    "reinforce_pp_trainer": {"children": [_POLICY, _ref(["reference_model"]), _ROLLOUT],
                             "relations": [_REL_COPY, _REL_SYNC], "port_slots": {"in_ref": "ref"}},
    "online_dpo_trainer": {"children": [_POLICY, _ref(["reference_model", "ref_checkpoint"]), _ROLLOUT_VLLM],
                           "relations": [_REL_COPY, _REL_SYNC], "port_slots": {"in_ref": "ref"}},
    "dpo_trainer": {"children": [_POLICY, _ref(_REF_ALL)], "relations": [_REL_COPY], "port_slots": {"in_ref": "ref"}},
    "ipo_trainer": {"children": [_POLICY, _ref(_REF_ALL)], "relations": [_REL_COPY], "port_slots": {"in_ref": "ref"}},
    "kto_trainer": {"children": [_POLICY, _ref(_REF_ALL)], "relations": [_REL_COPY], "port_slots": {"in_ref": "ref"}},
    "modpo_trainer": {"children": [_POLICY, _ref(_REF_ALL)], "relations": [_REL_COPY], "port_slots": {"in_ref": "ref"}},
    "spin_trainer": {"children": [_POLICY,
                                  {"ref": "ref", "type_id": "reference_model", "role": "frozen", "allowed": ["reference_model"],
                                   "why": "Last round's model, frozen. In round 1 it is the starting model. The loss measures how far this round moves away from it."},
                                  {"ref": "opponent", "type_id": "rollout_engine", "role": "frozen", "allowed": ["rollout_engine"],
                                   "params": {"engine": "HF generate"}, "show": [],
                                   "why": "Last round's model writing its own answer to every prompt, greedily. Those answers are the rejected side of each pair."}],
                     "relations": [{"from": "policy", "to": "ref", "kind": "copy", "label": "becomes the next round's reference"},
                                   {"from": "ref", "to": "opponent", "kind": "flow", "label": "same weights write the rejected answers"}],
                     "port_slots": {"in_ref": "ref"}},
}
for _cid in TRAINER_BOXES:
    next(c for c in COMPONENTS if c["id"] == _cid)["is_container"] = True

# ---------------------------------------------------------------------------
# Frameworks: which trainer methods each one runs (from each project's docs,
# checked 2026-12-21: TRL docs v1.20.0, OpenRLHF README, veRL README).
# ---------------------------------------------------------------------------
FRAMEWORKS = {
    # TRL has no SPIN trainer; the canvas exports SPIN as rounds of TRL's DPOTrainer,
    # which is what the official SPIN code does with its own copy of the DPO loss.
    # MODPO and model soups are written by the canvas itself (a small trainer and a weight average) and run in the TRL image.
    "fw_trl": {"name": "TRL", "methods": ["sft", "reward", "grpo", "rloo", "dpo", "ipo", "kto", "spin", "modpo", "soup"],
               "experimental": ["ppo", "orpo", "online_dpo", "simpo"],
               "imports": {"sft": "from trl import SFTConfig, SFTTrainer", "reward": "from trl import RewardConfig, RewardTrainer",
                           "grpo": "from trl import GRPOConfig, GRPOTrainer", "rloo": "from trl import RLOOConfig, RLOOTrainer",
                           "dpo": "from trl import DPOConfig, DPOTrainer", "ipo": "from trl import DPOConfig, DPOTrainer",
                           "spin": "from trl import DPOConfig, DPOTrainer",
                           "kto": "from trl import KTOConfig, KTOTrainer", "ppo": "from trl.experimental.ppo import PPOConfig, PPOTrainer",
                           "orpo": "from trl.experimental.orpo import ORPOConfig, ORPOTrainer",
                           "online_dpo": "from trl.experimental.online_dpo import OnlineDPOConfig, OnlineDPOTrainer",
                           "simpo": "from trl.experimental.cpo import CPOConfig, CPOTrainer"}},
    "fw_openrlhf": {"name": "OpenRLHF", "methods": ["sft", "reward", "ppo", "reinforce_pp", "grpo", "rloo", "dpo", "ipo"], "experimental": []},
    "fw_verl": {"name": "veRL", "methods": ["sft", "ppo", "grpo", "rloo", "reinforce_pp"], "experimental": []},
}

# Pipeline stages shown in the coverage strip.
STAGES = [
    {"id": "data", "label": "Data", "hint": "Prompts, demonstrations or feedback to learn from."},
    {"id": "base", "label": "Models", "hint": "Starting policy and any frozen helpers."},
    {"id": "reward", "label": "Reward signal", "hint": "Verifier, judge, reward model, or preference labels."},
    {"id": "optimize", "label": "Trainer", "hint": "The algorithm that updates the policy."},
    {"id": "rollout", "label": "Rollouts", "hint": "Generation from the policy (inside online trainers or explicit)."},
    {"id": "eval", "label": "Evaluation", "hint": "Held-out measurement with a checker the policy never trained against."},
    {"id": "ablation", "label": "Ablation", "hint": "Sweeps and seeds that show which part helped."},
    {"id": "infra", "label": "Framework & compute", "hint": "Which library and hardware run it."},
    {"id": "deploy", "label": "Deploy", "hint": "Merge, register, serve."},
]
