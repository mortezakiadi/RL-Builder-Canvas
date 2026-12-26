"""Patterns and recipes linked to the owner's public designs (mortezakiadi.github.io/aboutme/designs).

A PATTERN solves one technical problem and keeps working when the data or domain changes; each
pattern here implements one public design. A RECIPE combines patterns, fixes the real choices
(model, data, reward, deployment, the score that counts as done) for one use case, and points to
its public solution. Only designs and solutions that are public are listed here.
Imported by build_catalog.py after rl_agentic.py.
"""
import rl_scenarios as rs

DESIGNS = "https://mortezakiadi.github.io/Kubernetes-deep-dives/"
D01 = {"num": "01", "title": "Sandboxing and secure execution", "url": DESIGNS + "#design-sandboxing"}
D07 = {"num": "07", "title": "Scaling RL", "url": DESIGNS + "#design-scaling-rl"}
D08 = {"num": "08", "title": "Long-horizon reasoning", "url": DESIGNS + "#design-long-horizon"}
step = rs.step

rs.SCENARIOS.append({
    "id": "sandboxed_agent_tries", "box": {"grpo": {"rollout": {"type_id": "rollout_engine", "params": {"engine": "vLLM", "vllm_mode": "server", "gpu_memory_utilization": 0.85, "max_model_len": 16384, "dtype": "float16", "n": 8, "temperature": 1.0, "top_p": 1.0, "max_new_tokens": 512}}}}, "kind": "pattern", "designs": [D01],
    "title": "Sandboxed agent tries: one isolated sandbox per try",
    "family": "grpo", "policy": "online", "signal": "the gym's grader", "cost": 3, "no_extras": True,
    "keywords": ["sandbox", "sandboxing", "isolation", "nitro", "agent", "gym", "untrusted code", "design 01"],
    "when": "Your agent runs tools or code that nobody reviewed, and every try must start from a clean world that cannot reach the cluster, other tries or the internet. Swap in any gym: the pattern stays the same.",
    "watch": "Sandbox start time, tries that time out, any try that reaches a host it should not, and that each try's world starts identical.",
    "ablate": "Plain containers vs one Nitro Sandbox per try (start time and cost); warm sandboxes vs created on demand.",
    "steps": [
        step("base", "base_model", instruction="Add the model inside the agent.", why="RL changes only its weights."),
        step("lora", "lora_adapter", ["base"], {"r": 16, "alpha": 32, "dropout": 0.0, "target_modules": "all-linear"}, "Add a LoRA adapter.", "Only small low-rank matrices are trained (rank 16, alpha 32, on every linear layer), so a 7B model trains on one GPU next to nothing else."),
        step("tasks", "task_set", instruction="Add the tasks.", why="Training tasks and held-out tasks."),
        step("gym", "gym_environment", ["tasks"], instruction="Add the gym and connect the tasks.", why="The world, its tools and the grader. The grader runs after the try and is out of the agent's reach."),
        step("agent", "agent_harness", ["gym"], instruction="Add the agent harness.", why="The loop between the model and the gym's tools."),
        step("sandbox", "sandbox_pool", instruction="Add the sandbox pool.", why="One fresh sandbox per try, started from a queue and deleted afterwards. On EKS Auto Mode each try gets its own Nitro Sandbox, a small virtual machine."),
        step("runner", "harbor_runner", ["agent", "sandbox"], instruction="Add the runner.", why="Starts the sandbox, lets the agent work, runs the grader and saves the try."),
        step("traj", "trajectory_reward", ["gym", "runner"], {"aggregate": "outcome only"}, "Turn each try into one score.", "Here only the grader's outcome counts."),
        step("grpo", "grpo_trainer", ["lora", "tasks", "traj"], {"num_generations": 8, "beta": 0.0, "learning_rate": 2e-5, "temperature": 1.0, "per_device_train_batch_size": 32, "gradient_accumulation_steps": 1, "max_grad_norm": 1.0, "num_iterations": 1, "loss_type": "dapo", "scale_rewards": "group", "max_completion_length": 512}, "Add the GRPO Trainer.", "The tries of the same task form each group."),
        step("verl", "fw_verl", instruction="Run it with veRL.", why=""),
        step("gpu", "gpu_pool", {"gpu": "L40S 48GB", "count": 1}, "Add one GPU for the trainer.", "The model server the agents call gets its own GPU machine."),
        step("eval", "agent_eval", ["grpo", "tasks"], instruction="Evaluate on held-out tasks.", why=""),
    ],
    "extra_edges": [("runner", "grpo"), ("verl", "grpo"), ("gpu", "grpo")],
})

rs.SCENARIOS.append({
    "id": "rl_at_scale", "kind": "pattern", "designs": [D07],
    "title": "RL at scale: a separate rollout engine and weight sync",
    "family": "grpo", "policy": "online", "signal": "automatic checker", "cost": 4,
    "keywords": ["scale", "scaling rl", "rollout engine", "weight sync", "async", "verl", "vllm", "sglang", "long tail", "design 07"],
    "when": "A GRPO recipe works on a small run and you need more GPUs, longer answers or a bigger model. Generation moves to its own rollout engine, the trainer sends new weights after each step, and you watch where the time goes before climbing to the next size.",
    "watch": "Step time split into rollout, reward, training and weight sync; the slowest rollouts (long tail); policy staleness; the gap between the trainer's and the engine's log-probabilities; reward per GPU-hour.",
    "ablate": "Rollouts on the training GPUs vs a separate engine; synchronous vs one-step-stale updates; each size about 4x the last before committing the big budget.",
    "steps": [
        step("base", "base_model", instruction="Add the starting model.", why=""),
        step("prompts", "prompt_dataset", {"reference": "answer column (for a verifier)"}, "Add prompts with hidden reference answers.", ""),
        step("ver", "answer_verifier", instruction="Add the answer verifier.", why="Reward throughput matters at scale; code checks are fast and cannot be talked into a high score."),
        step("fmt", "format_reward", instruction="Add a small format reward.", why="Rewards putting the answer where the verifier can find it."),
        step("comb", "reward_combiner", ["ver", "fmt"], instruction="Combine the two rewards.", why=""),
        step("filter", "curriculum_filter", ["prompts", "base", "ver"], instruction="Keep prompts of medium difficulty.", why="Prompts the model always or never solves give zero advantage and waste rollout time."),
        step("grpo", "grpo_trainer", ["base", "filter", "comb"], {"num_generations": 16, "beta": 0.0}, "Add the GRPO Trainer.", "Bigger groups give steadier advantages at scale."),
        step("verl", "fw_verl", instruction="Run it with veRL.", why="veRL separates the rollout workers from the trainer and syncs the weights."),
        step("gpu", "gpu_pool", {"count": 8}, "Add the GPUs.", ""),
        step("vllm", "vllm_colocate", ["gpu"], {"mode": "server"}, "Generate on a separate vLLM server.", "At scale the bottleneck moves from the trainer to rollouts; a separate rollout server scales on its own and gets new weights after each step."),
        step("evp", "eval_prompt_set", instruction="Add held-out prompts.", why=""),
        step("bench", "benchmark_eval", ["grpo", "evp"], {"k": 1}, "Benchmark accuracy at each size.", "The fitted compute-performance curve decides whether to climb to the next size."),
    ],
    "extra_edges": [("verl", "grpo"), ("vllm", "grpo")],
})

rs.SCENARIOS.append({
    "id": "long_horizon_credit", "box": {"grpo": {"rollout": {"type_id": "rollout_engine", "params": {"engine": "vLLM", "vllm_mode": "server", "gpu_memory_utilization": 0.85, "max_model_len": 16384, "dtype": "float16", "n": 8, "temperature": 1.0, "top_p": 1.0, "max_new_tokens": 512}}}}, "kind": "pattern", "designs": [D08, D01],
    "title": "Long-horizon agent: credit for each turn, not only the end",
    "family": "grpo", "policy": "online", "signal": "end-of-task grader + per-turn scores", "cost": 4, "no_extras": True,
    "keywords": ["long horizon", "credit assignment", "process reward", "per-turn", "multi-turn", "trajectory", "agent", "design 08"],
    "when": "Success depends on many decisions inside one long try (tens of turns) and the only reliable signal is pass or fail at the end. Score the turns as well, add them up over the try, and keep the grader out of the agent's reach.",
    "watch": "Share of groups where every try scores the same; how the per-turn scores relate to the final outcome; tries that farm step points without finishing; turns per try.",
    "ablate": "Outcome only vs outcome plus per-turn scores; a discounted sum vs a plain sum over turns; with and without the bonus only counting when the task succeeded.",
    "steps": [
        step("base", "base_model", instruction="Add the model inside the agent.", why=""),
        step("lora", "lora_adapter", ["base"], {"r": 16, "alpha": 32, "dropout": 0.0, "target_modules": "all-linear"}, "Add a LoRA adapter.", "Only small low-rank matrices are trained (rank 16, alpha 32, on every linear layer), so a 7B model trains on one GPU next to nothing else."),
        step("tasks", "task_set", instruction="Add long tasks.", why=""),
        step("gym", "gym_environment", ["tasks"], instruction="Add the gym and connect the tasks.", why="Its grader gives the end-of-task outcome."),
        step("agent", "agent_harness", ["gym"], {"max_turns": 60}, "Add the agent harness.", "Long tries: up to 60 turns."),
        step("sandbox", "sandbox_pool", instruction="Add the sandbox pool.", why="Long-lived sandboxes, one per try."),
        step("runner", "harbor_runner", ["agent", "sandbox"], instruction="Add the runner.", why=""),
        step("steps", "step_reward", ["runner"], {"how": "rules in code"}, "Score each turn.", "Turn-level scores give credit to the good turns of a failed try and blame to the bad turns of a lucky one. Here the gym's grader scores each turn by its rules; a trained process reward model is the next option to build."),
        step("shaping", "reward_shaping", instruction="Add reward shaping.", why="A small progress bonus written as a potential difference."),
        step("traj", "trajectory_reward", ["gym", "steps", "shaping", "runner"], {"aggregate": "discounted sum", "gate_on_success": True}, "Combine the turns into one score.", "The bonus terms only count when the task succeeded, so the agent cannot farm them."),
        step("grpo", "grpo_trainer", ["lora", "tasks", "traj"], {"num_generations": 8, "beta": 0.0, "learning_rate": 2e-5, "temperature": 1.0, "per_device_train_batch_size": 32, "gradient_accumulation_steps": 1, "max_grad_norm": 1.0, "num_iterations": 1, "loss_type": "dapo", "scale_rewards": "group", "max_completion_length": 512}, "Add the GRPO Trainer.", ""),
        step("verl", "fw_verl", instruction="Run it with veRL.", why=""),
        step("gpu", "gpu_pool", {"gpu": "L40S 48GB", "count": 1}, "Add one GPU for the trainer.", ""),
        step("eval", "agent_eval", ["grpo", "tasks"], instruction="Evaluate on held-out tasks.", why=""),
    ],
    "extra_edges": [("runner", "grpo"), ("verl", "grpo"), ("gpu", "grpo")],
})

rs.SCENARIOS.append({
    "id": "tc_review_decisions", "kind": "pattern", "designs": [],
    "title": "Learning from reviewers' accept / reject decisions: KTO vs DPO vs SFT",
    "family": "kto", "policy": "offline", "signal": "reviewers' yes / no per item", "cost": 3, "no_extras": True,
    "keywords": ["review decisions", "accept reject", "thumbs up", "learning architect", "kto", "dpo", "sft", "compare methods", "which method", "reviewer feedback", "t&c"],
    "business": ("A Learning Architect who reviews quiz items leaves one decision per item: accept it, with small edits at most, or reject it. "
                 "Those decisions pile up for free, but nobody knows the best way to train on them. "
                 "KTO learns from each yes or no on its own, DPO needs an accepted and a rejected answer to the same prompt, and SFT copies the accepted answers and ignores the rest. "
                 "The goal is a measured recommendation for which training job to run when new decisions come in. "
                 "The three methods train on the same decisions and are scored by the same final judge, so the only difference is how each uses the reviewers' work."),
    "good": ["The same 800 decisions feed all three methods: KTO trains on all 800, DPO on the 168 accepted-and-rejected pairs from the 52 prompts that got both, SFT on the 82 accepted answers.",
             "Each method is scored on the same 40 held-out prompts, 4 answers each, by the final judge (Claude Sonnet), with a 95% range.",
             "A method is recommended only if it is at least 0.03 above the others on both seeds and its range clears the next best; otherwise the cheapest one within 0.03 of the best is recommended and the report says the methods did not separate.",
             "Answer lengths are compared too, since longer answers can fool a judge."],
    "when": "You have reviewers' accept / reject decisions on generated items and want to know whether to train with KTO, DPO or SFT. Each method trains from the same decisions, and the comparison picks one.",
    "watch": "Each method's final score with its 95% range on both seeds, correct answers, the final judge's accept share, and answer length.",
    "ablate": "KTO's desirable weight (balance 1:1 vs the KTO paper's 4:3); DPO on all pairs vs one pair per prompt; SFT on accepted answers vs accepted plus lightly edited ones.",
    "steps": [
        step("base", "base_model", {"model_id": "Qwen/Qwen2.5-1.5B-Instruct", "size_b": 1.5}, "Add the starting model.", "The same model the quiz recipe trains; every method starts from it."),
        step("code", "project_code", {"folder": "~/Documents/Post-Training-with-RL", "python_path": "."}, "Add your Project Code.", "It holds the decisions, the three data files built from them, and the evaluation."),
        step("kdata", "binary_feedback_dataset", {"dataset": "results/reviewdata/kto.jsonl", "size": 800, "desirable_ratio": 0.1025}, "Add the decisions as yes / no data.", "All 800 decisions: 82 accepted, 718 rejected."),
        step("pdata", "preference_dataset", {"dataset": "results/reviewdata/dpo.jsonl", "size": 168, "label_source": "AI judge", "written_by": "the model being trained"}, "Add the same decisions as pairs.", "An accepted and a rejected answer to the same prompt: 168 pairs from 52 prompts."),
        step("sdata", "sft_dataset", {"dataset": "results/reviewdata/sft.jsonl", "size": 82}, "Add the accepted answers only.", "SFT copies these 82 answers and never sees a rejection."),
        step("kto", "kto_trainer", ["base", "kdata"], {"learning_rate": 5e-7, "beta": 0.1, "desirable_weight": 8.76, "undesirable_weight": 1.0}, "Train with KTO.", "The desirable weight 718 / 82 = 8.76 balances 82 yes against 718 no, as the KTO paper suggests."),
        step("dpo", "dpo_trainer", ["base", "pdata"], {"learning_rate": 5e-7, "beta": 0.1, "epochs": 2}, "Train with DPO.", "The same settings as the quiz project's DPO scenario."),
        step("sft", "sft_trainer", ["base", "sdata"], {"learning_rate": 1e-5, "epochs": 2}, "Train with SFT.", "The loss counts only the answer, not the prompt."),
        step("trl", "fw_trl", instruction="Run it with TRL.", why="TRL has all three trainers."),
        step("gpu", "gpu_pool", {"gpu": "L40S 48GB", "count": 1}, "Add one GPU.", "Each job fits on one L40S."),
        step("seeds", "seed_replicates", {"seeds": 2}, "Run every method twice.", "Two seeds show how much a result moves on its own; in the quiz rounds two seeds differed by up to 16 points."),
        step("eval_kto", "custom_eval", ["kto"], {"command": "python3 -m jobs.generate --model {model} --prompts data/prompts_test.jsonl --n 4 --seed 3 --out /work/out/test_gen.jsonl && python3 -m jobs.score --prompts data/prompts_test.jsonl --gen /work/out/test_gen.jsonl --out /work/out/test_gen.final.jsonl --judge final | tee /work/out/score_summary.json", "calls_bedrock": True}, "Score the KTO model.", "The quiz project's own evaluation, on the 40 held-out prompts."),
        step("eval_dpo", "custom_eval", ["dpo"], {"command": "python3 -m jobs.generate --model {model} --prompts data/prompts_test.jsonl --n 4 --seed 3 --out /work/out/test_gen.jsonl && python3 -m jobs.score --prompts data/prompts_test.jsonl --gen /work/out/test_gen.jsonl --out /work/out/test_gen.final.jsonl --judge final | tee /work/out/score_summary.json", "calls_bedrock": True}, "Score the DPO model.", ""),
        step("eval_sft", "custom_eval", ["sft"], {"command": "python3 -m jobs.generate --model {model} --prompts data/prompts_test.jsonl --n 4 --seed 3 --out /work/out/test_gen.jsonl && python3 -m jobs.score --prompts data/prompts_test.jsonl --gen /work/out/test_gen.jsonl --out /work/out/test_gen.final.jsonl --judge final | tee /work/out/score_summary.json", "calls_bedrock": True}, "Score the SFT model.", ""),
    ],
    "extra_edges": [("trl", "kto"), ("trl", "dpo"), ("trl", "sft"), ("code", "kto"), ("code", "dpo"), ("code", "sft"), ("gpu", "kto"), ("gpu", "dpo"), ("gpu", "sft"), ("seeds", "kto"), ("seeds", "dpo"), ("seeds", "sft")],
})
# The two recipes: complete solutions for one use case, each with a public solution.
for sc in rs.SCENARIOS:
    if sc["id"] == "agentic_incident_rca":
        sc.update(kind="recipe", designs=[D01, D08], uses=["sandboxed_agent_tries", "long_horizon_credit"],
                  solution={"title": "RL-Gym-Harbor", "url": "https://github.com/mortezakiadi/RL-Gym-Harbor"},
                  evidence="Real run on EKS: Qwen2.5-7B named the right service in 48% of held-out tries instead of 20% after 16 GRPO steps.",
                  business=("When an alert fires, the on-call engineer has to find which service is really at fault and why, while customers are affected. "
                            "The alert usually fires on a service that is only suffering, such as the api-gateway, not on the one that broke, and a recent harmless deploy often looks guilty. "
                            "Finding the cause means reading metrics, logs, deploys and configs across many services. "
                            "The goal is an agent that does that investigation with read-only tools and hands the engineer a diagnosis: the service at fault and the cause. "
                            "Reinforcement learning fits because nobody can write the right steps in advance, but a grader can check the final answer."),
                  good=["Names the service that is really at fault, not one that only suffered from it (the grader gives 1.0 for the right service and cause, 0.4 for the right service only, 0 otherwise).",
                        "Looks at the faulty service's own metrics, logs or config before naming it (step points).",
                        "Never blames a service only because it was deployed recently, and only names services that exist (rules checked by a judge).",
                        "Uses few tool calls (a small cost per call).",
                        "Measured on 40 held-out incidents the agent never trained on, including faults in services it never saw them in."])
    if sc["id"] == "ptrl_grpo_quiz":
        sc.update(kind="recipe",
                  solution={"title": "Post-Training-with-RL", "url": "https://github.com/mortezakiadi/Post-Training-with-RL"},
                  evidence="Real run on EKS: the judged score of the quiz items went from 0.36 to 0.64.",
                  business=("AWS Training and Certification writers draft knowledge-check questions for every course, and a reviewer checks each one before it ships. "
                            "A draft goes back to the writer when its marked answer is wrong, when a second option is also right, when it does not test the learning objective, or when its feedback only names the right letter. "
                            "Each trip back costs the writer and the reviewer time. "
                            "The goal is a small open model, run in our own AWS account, that writes from the documentation facts a question a reviewer accepts with no edits. "
                            "Reinforcement learning fits because each of those faults can be checked, by a program or by a judge model reading the facts, so the model can be trained against the checks."),
                  good=["The marked answer is really right, according to the documentation facts the model was given. If it is not, the item's score is halved.",
                        "Only one answer is right: every wrong option is wrong by the facts, and no wrong option gives the answer in other units (\"1 day\" beside \"24 hours\").",
                        "The question tests the learning objective at its level (Remember, Understand, Apply or Analyze); Apply and Analyze questions start from a short situation.",
                        "The feedback has a line for every option, marks only the right one Correct, and explains why in at least 8 words.",
                        "It follows the writing rules: five headings in order, four options of similar length, no \"all of the above\" or \"none of the above\", no NOT or EXCEPT, the service's full name first, no dashes joining clauses, and the right answer spread evenly over A to D.",
                        "Score weights: objective 10%, question 25%, options 20%, answer 15%, feedback 30%. Measured by a stronger judge (Claude Sonnet) than the one used in training (Claude Haiku), on 40 test prompts never trained on."])
