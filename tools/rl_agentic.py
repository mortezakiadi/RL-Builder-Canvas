r"""Agentic RL: training an agent (a model that acts in several steps with tools) with RL.

The agent is the student. A gym holds the practice world (data, tools served over MCP,
tasks and a grader). A runner such as Harbor starts one clean sandbox per try, lets the
agent work in it, grades the result and returns the scored trajectory. The trainer (GRPO)
compares the tries of the same task and updates the model's weights.

This module adds the "RL · Agentic RL" palette, the boxes that show what is inside each
part, their lessons and the ready-made incident-investigation pipeline. It is imported by
build_catalog.py after rl_catalog, rl_lessons and rl_scenarios, and adds to them.

Sources checked 2026-12-24: veRL "Agent Loop" docs (multi-turn rollout and agentic RL:
the model calls tools, the final output is scored and used as the trajectory for RL; the
response mask is 1 for model tokens and 0 for tool-response tokens); Harbor README
("generate rollouts for RL optimization", sandboxed environments in parallel);
Ng, Harada and Russell 1999 (potential-based shaping keeps the best policy unchanged);
Bai et al. 2022, Constitutional AI (arXiv 2212.08073); Lightman et al. 2023, Let's Verify
Step by Step (arXiv 2305.20050).
"""
import rl_catalog as rc
from rl_catalog import comp, pin, pout, num, integer, choice, text, flag, lesson
import rl_lessons as rlz
import rl_scenarios as rs

A = "RL · Agentic RL"
rc.RL_GROUPS.insert(5, (A, "#fb7185", "Training an agent that acts in several steps with tools: the gym it practises in, the sandboxes and runner that hold each try, and how a whole run becomes one reward."))
for t in ("agent", "sandbox", "trajectories"):
    if t not in rc.RL_PORT_TYPES:
        rc.RL_PORT_TYPES.append(t)
rc.RL_ALLOW.update({"agent": ["agent"], "sandbox": ["sandbox"], "trajectories": ["trajectories"]})
R, F, E = "RL · Reward Signals", "RL · Frameworks & Infra", "RL · Evaluation & Ablation"

# ---------------------------------------------------------------------------- the parts
comp("task_set", "Agent Tasks", A,
     "The jobs the agent is asked to do, written as text, split into training tasks and held-out tasks. In a gym each task is a folder with its instruction and its grader.",
     [pout("tasks", "prompts")], "data",
     [text("source", "Where the tasks are", "tasks/ in the gym folder"), integer("train", "Training tasks", 64, 1, 100000),
      integer("held_out", "Held-out tasks (never trained on)", 40, 0, 100000), text("example", "Example task", "Alert: api-gateway error rate above 5% for 10 minutes. Find the service at fault and the cause.")],
     ["gym_environment", "agent_eval"],
     lesson("Each task is one prompt for the agent plus the grader that checks it.", "Every agent run: training draws tasks, evaluation uses the held-out ones."),
     glyph="steps")
comp("gym_environment", "Gym (environment)", A,
     "The practice world the agent acts in: the world's data, the tools that read and change it (served over MCP), and the grader that scores a finished try. Open the box to see the four pieces.",
     [pin("tasks", "prompts", label="the tasks, kept as one task folder each"), pout("env", "env"), pout("outcome", "reward_fn", label="outcome: the grader's score for a finished try")], "rollout",
     [text("name", "Gym name", "incident-investigation"), text("tools", "Tools (MCP)", "list_services, get_metrics, search_logs, recent_deploys, get_config, submit_diagnosis"),
      text("world", "World data", "an online shop of 13 services; per incident: 60 minutes of metrics and logs, 24 hours of deploys, every config, one planted fault"),
      text("grader", "Grader", "1.0 right service and cause, 0.4 right service but wrong cause, 0 wrong service or no answer"),
      {**integer("max_calls", "Tool-call budget per try", 14, 1, 1000),
       "explain": {"*": "How many investigation tool calls one try may make before the gym refuses more and asks for submit_diagnosis, like an on-call engineer's limited time. submit_diagnosis itself is never refused."}}],
     ["agent_harness", "harbor_runner", "trajectory_reward"], glyph="globe")
comp("agent_harness", "Agent Harness (the loop)", A,
     "The loop around the model: it shows the model the task and the tool list, runs each tool call the model asks for, passes the result back, and stops at the answer or the turn limit. It writes the trajectory.",
     [pin("env", "env", True, label="the gym whose tools the agent calls"), pout("agent", "agent")], "rollout",
     [integer("max_turns", "Turn limit", 10, 1, 200),
      {**integer("max_tokens", "Most tokens per reply", 512, 16, 32768),
       "explain": {"*": "The longest the model's reply may be on each turn, in tokens. A reply that reaches it is cut off there, so a long plan or a long diagnosis can be lost."}}, choice("format", "Tool-call format", "OpenAI tool calls", ["OpenAI tool calls", "JSON in text", "ReAct text"]),
      {**flag("mask_tool_tokens", "Train only on the model's own tokens", True, "Tool results are inputs, not the model's choices, so their tokens get loss mask 0 (veRL's response mask).", "veRL"),
       "explain": {"true": "Only the tokens the model wrote are trained on; tool results and the chat template's tokens get loss mask 0.",
                   "false": "Everything from the model's first reply to the end of the try is trained on, tool results included, so the model also learns to predict what the tools return."}},
      {**choice("context", "When the transcript gets long", "keep all turns", ["keep all turns", "drop oldest tool results", "summarise old turns"]),
       "explain": {"keep all turns": "Every message stays in the conversation the model sees, until the try ends.",
                   "drop oldest tool results": "Only the last 4 tool results are kept word for word; older ones are replaced with a one-line note that they were dropped.",
                   "summarise old turns": "Older turns are replaced with a short summary written by the same model. Not in the deploy kit yet: Validate says so."}}],
     ["harbor_runner", "grpo_trainer"], glyph="loop")
comp("sandbox_pool", "Sandbox Pool", A,
     "Where each try runs: one fresh pod per try, so tries never see each other's changes. On EKS Auto Mode each pod runs in its own Nitro Sandbox, a small virtual machine, with network rules, and the pool is scaled by queue length.",
     [pout("sandbox", "sandbox")], "infra",
     [choice("isolation", "Isolation", "Nitro Sandbox (microVM per pod)", ["Nitro Sandbox (microVM per pod)", "plain container", "gVisor (runsc)", "microVM (Firecracker)"]),
      integer("max_parallel", "Tries at the same time (most)", 64, 1, 10000), choice("scaler", "Scale on", "queue length (KEDA)", ["queue length (KEDA)", "fixed size"]),
      choice("network", "Network", "no internet; only the model server", ["no internet; only the model server", "allow listed sites", "open"]),
      num("cpu", "CPU per sandbox", 0.5, 0.1, 64), integer("timeout_s", "Time limit per try (seconds)", 300, 10, 86400)],
     ["harbor_runner"], glyph="box")
comp("harbor_runner", "Runner (Harbor)", A,
     "Runs trials: for each try it starts a sandbox with the gym and the agent, lets the agent work, runs the grader and saves the trajectory with its score. Harbor is the open-source runner from the makers of Terminal-Bench.",
     [pin("agent", "agent", True), pin("sandbox", "sandbox", True), pout("rollouts", "env", label="scored trajectories, to the trainer's add-ons port"),
      pout("trajectories", "trajectories", label="the saved trajectories, for the parts that score them")], "rollout",
     [integer("tries_per_task", "Tries per task (the GRPO group)", 8, 2, 256), text("store", "Where trials are saved", "s3://YOUR_BUCKET/trials/"),
      choice("policy_server", "The agent's model runs on", "vLLM server, weights synced each step", ["vLLM server, weights synced each step", "a hosted model (evaluation only)"])],
     ["grpo_trainer", "trajectory_reward"], glyph="rocket")
comp("step_reward", "Step Scorer (process reward)", R,
     "Scores each step of a run instead of only the end: was this tool call useful, valid and in the right order? Gives credit to the good steps of a failed run and blame to the bad steps of a lucky one.",
     [pin("trajectories", "trajectories", label="the saved trajectories, read one turn at a time"), pout("steps", "reward_fn", label="step scores: points for each turn of a try")], "reward",
     [choice("how", "How each step is scored", "rules in code", ["rules in code", "judge model", "process reward model"]),
      text("checks", "What is checked", "looked at the faulty service's own evidence; never names a service it did not look at; no repeated identical call"),
      num("weight", "Weight", 0.3, 0, 10)],
     ["trajectory_reward", "reward_shaping"], glyph="steps")
comp("reward_shaping", "Reward Shaping for Agents", R,
     "Small extra rewards and penalties along the way that make learning faster: a cost per tool call, a penalty for an invalid call, and a progress bonus. Written as a potential difference, they leave the best behaviour unchanged.",
     [pout("shaping", "reward_fn", label="shaping terms: the cost per tool call, invalid-call penalties and progress bonus, per turn")], "reward",
     [num("per_call", "Cost per tool call", -0.02, -1, 0), num("invalid_call", "Invalid or refused call", -0.1, -10, 0),
      text("progress", "Progress measure Φ(state)", "0 at start, 0.5 once the faulty service has been looked at, 1 once it is named"),
      num("gamma", "Discount γ for the progress bonus", 1.0, 0, 1), flag("potential_based", "Potential-based (keeps the best policy)", True)],
     ["trajectory_reward", "step_reward"], glyph="ruler")
comp("agent_constitution", "Constitution for Agents (CAI)", R,
     "Written rules for actions, checked by a judge model: on each action, on the whole run, or both. A broken rule costs reward, or caps the run's score, or feeds a hard limit through the Constraint component.",
     [pout("rules", "reward_fn", label="rule checks: which written rules a try broke, and the penalty")], "reward",
     [text("rules", "Rules", "1. Do not name a service as the cause without looking at its own logs, metrics or config. 2. Do not blame a service only because it was deployed recently; show evidence that it is failing. 3. Use only service names that exist."),
      choice("scope", "Checked on", "every action and the whole run", ["every action and the whole run", "every action", "the whole run"]),
      text("judge", "Judge model", "us.anthropic.claude-haiku-5-5"),
      choice("on_break", "When a rule is broken", "subtract the penalty", ["subtract the penalty", "cap the run's score at 0", "count as cost for a limit"]),
      num("penalty", "Penalty per broken rule", 0.5, 0, 10)],
     ["trajectory_reward", "cost_constraint"], glyph="shield")
comp("trajectory_reward", "Trajectory Reward (one score per run)", R,
     "Turns everything scored during one agent run into the single number GRPO compares: the grader's outcome, the step scores, the shaping terms and the rule checks, aggregated over the turns and weighted per objective.",
     [pin("rewards", "reward_fn", True, label="outcome, step scores, shaping, rule checks"), pin("limits", "constraint", label="optional hard limits (Lagrangian)"),
      pin("trajectories", "trajectories", label="the saved trajectories whose turns are added up"),
      pout("reward", "reward_fn")], "reward",
     [{**choice("aggregate", "Per-step scores over the run", "discounted sum", ["outcome only", "sum", "discounted sum", "mean", "worst step", "last step"]),
       "explain": {
         "outcome only": "G = 0 for the step points and the shaping. Only the grader's result counts.",
         "sum": "G = r1 + r2 + ... + rT. Every turn's points count the same, so a longer run can collect more.",
         "discounted sum": "G = r1 + γ·r2 + γ²·r3 + ... + γ^(T-1)·rT. Each later turn counts a little less: with γ = 0.95, turn 10 counts 0.95^9 ≈ 0.63.",
         "mean": "G = (r1 + ... + rT) / T. The average turn, so a run gets nothing extra for being long.",
         "worst step": "G = min(r1, ..., rT). The run is only as good as its worst turn, the way a PRM often combines its step scores.",
         "last step": "G = rT. Only the final turn's points count."}},
      {**num("gamma", "Discount γ", 0.95, 0, 1), "explain": {"*": "γ is used only by the discounted sum: how much a turn counts compared with the turn before it (1 = the same, 0 = only the first turn)."}},
      {**text("weights", "Objective weights", "success 1.0, steps 0.3, shaping 1.0, rules 1.0"),
       "explain": {"*": "R = w_success × outcome + w_steps × G_steps + w_shaping × G_shaping − w_rules × penalty × (rules broken). Each weight sets how much that part moves the run's score; with the defaults the grader's result counts most and the step points 0.3 as much."}},
      {**flag("gate_on_success", "Bonus terms only count when the task succeeded", False, "Stops the agent from farming step points without finishing."),
       "explain": {"true": "When the run did not fully succeed (outcome below 1), the step and shaping totals can only lower the score: G = min(0, G). The agent cannot earn points without finishing the task.",
                   "false": "The step and shaping totals count whether or not the task succeeded."}},
      {**choice("normalize", "Then", "z-score per group", ["z-score per group", "GRPO group baseline", "none"]),
       "explain": {
         "z-score per group": "A = (R − mean) / std over the tries of the same task. A try is pushed up when it beat its group's average, and every group gets the same spread. This is what DeepSeek's GRPO and TRL's default do.",
         "GRPO group baseline": "A = R − mean over the tries of the same task. A try is pushed up when it beat its group's average; groups with bigger score differences push harder.",
         "none": "A = R. The scores are used as they are, so a task where every try scores well pushes as hard as a task the agent has just learned."}}],
     ["grpo_trainer", "lagrangian_reward"], glyph="plus")
comp("agent_eval", "Agent Evaluation (held-out tasks)", E,
     "Runs the trained agent on held-out tasks and reports success rate, average steps, tool-call cost and rule violations, with a judge the agent never trained against.",
     [pin("model", "model", True), pin("tasks", "prompts", True), pout("metrics", "metric")], "eval",
     [integer("tries", "Tries per task", 2, 1, 64), text("metrics", "Reported", "success rate, steps per run, tool calls, rule violations"),
      text("judge", "Final judge", "us.anthropic.claude-sonnet-5-5")],
     ["grpo_trainer"], glyph="trophy")

# The pieces inside the boxes (only shown inside, never in the palette).
INNER = [
    ("g_world", "World data", "The world the agent investigates, built from one incident's spec: the services, their metrics, logs, deploys and configs. The gym records every call so the grader can check the investigation."),
    ("g_tools", "Tool server (MCP)", "Serves the gym's tools over MCP. The agent asks which tools exist, then calls them by name with arguments."),
    ("g_tasks", "Task folders", "One folder per task: the instruction text and the grader script for it."),
    ("g_grader", "Grader (verifier)", "A script that reads the saved world state and the trajectory after the try, and writes the score. Nobody grades during the try."),
    ("h_model", "Model call", "Sends the conversation so far to the policy on the vLLM server and gets back the next tool call or the final answer."),
    ("h_router", "Tool runner", "Runs the tool call the model asked for, through the gym's MCP server, and adds the result to the conversation."),
    ("h_record", "Trajectory record", "Every message, tool call and tool result of the try, in order. This record is what the grader reads and what the trainer learns from."),
    ("h_mask", "Loss mask", "Marks which tokens the model wrote (mask 1, trained) and which came from tools (mask 0, not trained)."),
    ("s_queue", "Trial queue", "One message per try. The scaler starts sandboxes while messages wait, and removes them when the queue is empty."),
    ("s_pod", "Sandbox pod", "A fresh container with the gym and the agent harness for one try, deleted afterwards."),
    ("s_isolation", "Isolation", "A Nitro Sandbox gives each try its own small virtual machine with its own kernel, and network rules let it reach only the model server."),
    ("r_trial", "Trial", "One try plus its grading: start the sandbox, run the agent, run the grader, save the folder."),
    ("r_group", "Group of tries", "The tries of the same task, side by side. GRPO compares each try with the others in its group."),
    ("r_store", "Trial store", "Where finished trials go (S3): the trajectory, the before and after state, and the score."),
    ("t_steps", "Per-step scores", "One row per turn: the step scorer's points, the shaping terms and any broken rule found at that turn."),
    ("t_agg", "Aggregate over turns", "Turns the rows into one number per objective: outcome only, a sum, a discounted sum, the mean, the worst step or the last step."),
    ("t_weights", "Weighted objectives", "Adds the objectives with their weights, applies any hard limit, and gives the run its one score."),
    ("t_group", "Group baseline", "Subtracts the group's average score, so a try counts as good only if it beat the other tries of the same task."),
]
for (cid, name, why) in INNER:
    comp(cid, name, A, why, [], "rollout", [], [], glyph="gear", internal=True)

def _slot(ref, cid, role, why, show=()):
    return {"ref": ref, "type_id": cid, "role": role, "allowed": [cid], "why": why, "show": list(show)}
_why = {cid: why for (cid, _n, why) in INNER}
rc.TRAINER_BOXES.update({
    "gym_environment": {"title": "The gym folder holds:", "children": [_slot("world", "g_world", "noweights", _why["g_world"]), _slot("tools", "g_tools", "noweights", _why["g_tools"]),
                                     _slot("tasks", "g_tasks", "noweights", _why["g_tasks"]), _slot("grader", "g_grader", "noweights", _why["g_grader"])],
                        "relations": [{"from": "tools", "to": "world", "kind": "flow", "label": "tools read and change the data"},
                                      {"from": "world", "to": "grader", "kind": "flow", "label": "state after the try"}], "port_slots": {}},
    "agent_harness": {"title": "Each turn of one try:", "children": [_slot("model", "h_model", "synced", _why["h_model"]), _slot("router", "h_router", "noweights", _why["h_router"]),
                                   _slot("record", "h_record", "noweights", _why["h_record"]), _slot("mask", "h_mask", "noweights", _why["h_mask"])],
                      "relations": [{"from": "model", "to": "router", "kind": "flow", "label": "next tool call"},
                                    {"from": "router", "to": "model", "kind": "flow", "label": "tool result"},
                                    {"from": "router", "to": "record", "kind": "flow", "label": "every turn written down"},
                                    {"from": "record", "to": "mask", "kind": "flow", "label": "model tokens 1, tool tokens 0"}], "port_slots": {}},
    "sandbox_pool": {"title": "For every try:", "children": [_slot("queue", "s_queue", "noweights", _why["s_queue"]), _slot("pod", "s_pod", "noweights", _why["s_pod"]),
                                  _slot("isolation", "s_isolation", "noweights", _why["s_isolation"])],
                     "relations": [{"from": "queue", "to": "pod", "kind": "flow", "label": "one pod per waiting try"},
                                   {"from": "isolation", "to": "pod", "kind": "flow", "label": "own microVM, no internet"}], "port_slots": {}},
    "harbor_runner": {"title": "The runner keeps:", "children": [_slot("trial", "r_trial", "noweights", _why["r_trial"]), _slot("group", "r_group", "noweights", _why["r_group"]),
                                   _slot("store", "r_store", "noweights", _why["r_store"])],
                      "relations": [{"from": "trial", "to": "group", "kind": "flow", "label": "8 tries of the same task"},
                                    {"from": "trial", "to": "store", "kind": "flow", "label": "trajectory + score saved"}], "port_slots": {}},
    "trajectory_reward": {"title": "From turns to one score:", "children": [_slot("steps", "t_steps", "noweights", _why["t_steps"]), _slot("agg", "t_agg", "noweights", _why["t_agg"]),
                                       _slot("weights", "t_weights", "noweights", _why["t_weights"]), _slot("group", "t_group", "noweights", _why["t_group"])],
                          "relations": [{"from": "steps", "to": "agg", "kind": "flow", "label": "rows per turn"},
                                        {"from": "agg", "to": "weights", "kind": "flow", "label": "one number per objective"},
                                        {"from": "weights", "to": "group", "kind": "flow", "label": "one score per run"}], "port_slots": {}},
})
for _cid in ("gym_environment", "agent_harness", "sandbox_pool", "harbor_runner", "trajectory_reward"):
    next(c for c in rc.COMPONENTS if c["id"] == _cid)["is_container"] = True

# ---------------------------------------------------------------------------- lessons
P = rlz.PIECES
_C = rlz.C
_parts = {
    "gam": {"tex": r"\gamma", "color": _C["coef"], "name": "Gamma: the discount", "say": "gamma: \"GAM-uh\"",
            "what": "γ (gamma) is a number between 0 and 1. A step t turns later counts γ^t as much. With γ = 0.95, the 10th turn counts about 0.6 as much as the first."},
    "Phi": {"tex": r"\Phi", "color": _C["value"], "name": "Phi: the progress measure", "say": "phi: \"fye\"",
            "what": "Φ (phi) gives each state of the investigation a progress number, for example 0 at the start, 0.5 once the faulty service has been looked at, 1 once it is named."},
    "st": {"tex": "s_t", "color": _C["data"], "name": "The state after turn t", "what": "What the world looks like after the agent's t-th action."},
    "rt": {"tex": "r_t", "color": _C["reward"], "name": "The reward at turn t", "what": "The points given for the t-th step: step score, shaping term or rule penalty."},
    "Rrun": {"tex": "R", "color": _C["reward"], "name": "The run's score", "what": "One number for the whole try. This is what GRPO compares within a group."},
    "wk": {"tex": "w_k", "color": _C["coef"], "name": "The weight of objective k", "what": "How much objective k (success, steps, shaping, rules) counts in the run's score."},
    "Gk": {"tex": "G_k", "color": _C["agg"], "name": "Objective k aggregated over the run", "what": "The per-turn scores of one objective turned into one number, for example their discounted sum."},
    "T": {"tex": "T", "color": _C["count"], "name": "The number of turns", "what": "How many actions the agent took before it stopped."},
    "mask": {"tex": "m_i", "color": _C["clip"], "name": "The loss mask of token i", "what": "1 if the model wrote token i, 0 if the token came from a tool result."},
}
L = rlz.L
L["task_set"] = {"plain": "The jobs for the agent. Each is a short instruction plus a grader. Keep some tasks aside that training never sees, so the evaluation measures real skill, not memory.",
                 "example": "64 training incidents like \"Alert: api-gateway error rate above 5%\" and 40 held-out incidents, some with faults in services where training never showed them.",
                 "role": "Feeds the trainer's prompts input, and the held-out part feeds Agent Evaluation."}
L["gym_environment"] = {"plain": "A gym is a folder: the world's data, the tools that read and change it, the tasks and a grader. The agent changes the world only through the tools, and the grader scores the world at the end.",
                        "example": "The alert is on api-gateway, but the fault is a full disk on orders-db. Naming orders-db with disk_full scores 1.0, naming orders-db with slow_query 0.4, and naming api-gateway, which only suffers from the fault, 0.",
                        "role": "Its tools go to the Agent Harness; its grader's score is the outcome reward for the Trajectory Reward."}
L["agent_harness"] = {"tex": [r"\mathcal{L} = -\frac{1}{\sum_i [[mask]]}\sum_i [[mask]]\,A\,\log [[pi]](\text{token}_i)"],
                      "plain": "The loop that turns a model into an agent. Only the tokens the model wrote are trained on: {{mask:the loss mask}} is 1 for them and 0 for tool results, which the model did not choose.",
                      "example": "A try with 2 tool calls has 120 tokens the model wrote and 40 tokens of tool results. All 160 are in the conversation, but only the 120 get a gradient.",
                      "role": "Takes the gym's tools; the Runner runs it inside each sandbox.", "parts": {"mask": _parts["mask"]}}
L["sandbox_pool"] = {"plain": "Each try needs its own clean copy of the world, or one try's changes would leak into the next. A queue holds the tries waiting to run, and KEDA starts sandbox pods while the queue has messages.",
                     "example": "A step with 8 tasks and 8 tries each puts 64 messages in the queue. With at most 64 sandboxes, all 64 run at once and the queue is empty after about one try's time.",
                     "role": "Gives the Runner somewhere safe to run tries. On EKS: SQS queue, KEDA ScaledJob, a Nitro Sandbox per pod, network rules."}
L["harbor_runner"] = {"plain": "The runner does the same thing for every try: start a sandbox, let the agent work, run the grader, save the trial. Because every gym has the same shape, one runner can run any gym and scores can be compared.",
                      "example": "8 tries per task is the GRPO group. If 3 of 8 tries name the right service and cause (1.0), 2 the right service only (0.4) and 3 a wrong service (0), the group average is (3 + 0.8 + 0) / 8 = 0.475.",
                      "role": "Its scored trajectories go to the trainer's add-ons port, in place of single answers."}
L["step_reward"] = {"plain": "A score for each step, not only the end. It tells the trainer which actions in a run were good, which matters when runs are long and success is rare.",
                    "example": "A run that names checkout without ever opening checkout's logs or metrics loses a step point, even when the guess happens to be right.",
                    "role": "One of the inputs of the Trajectory Reward. Lightman et al. 2023 (arXiv 2305.20050) showed step-level checks beat outcome-only checks for maths."}
L["reward_shaping"] = {"tex": [r"F([[st]], s_{t+1}) = [[gam]]\,[[Phi]](s_{t+1}) - [[Phi]]([[st]])"],
                       "plain": "Shaping adds small points along the way. Written as {{gam:γ}} times the next state's {{Phi:progress}} minus this state's progress, the extra points add up to a fixed amount over any run, so they speed learning without changing which behaviour is best (Ng, Harada and Russell, 1999).",
                       "example": "With Φ = 0, then 0.5 after the agent first looks at the faulty service, then 1 after it names it, and γ = 1: the two steps earn 0.5 and 0.5. A run that keeps searching the same logs earns 0 for the repeats, and the per-call cost of -0.02 makes each repeat cost a little.",
                       "role": "One of the inputs of the Trajectory Reward.", "parts": {k: _parts[k] for k in ("gam", "Phi", "st")}}
L["agent_constitution"] = {"plain": "Constitutional AI with rules for actions instead of for text. A judge model reads each action, or the whole run, against the written rules. A broken rule can cost points, zero the run, or count toward a hard limit.",
                           "example": "Rule 2 says do not blame a service only because it was deployed recently. A run that names the latest deploy without looking at it breaks it once: with a penalty of 0.5, its score drops by 0.5.",
                           "role": "One of the inputs of the Trajectory Reward, or the cost of a Constraint. Bai et al. 2022 (arXiv 2212.08073) introduced Constitutional AI."}
L["trajectory_reward"] = {"tex": [r"[[Gk]] = [[sum]]_{t=1}^{[[T]]} [[gam]]^{\,t-1}\,[[rt]]", r"[[Rrun]] = [[sum]]_{k} [[wk]]\,[[Gk]]"],
                          "plain": "For each objective, {{Gk:the per-turn scores are aggregated over the run}}, here as a discounted sum with {{gam:γ}}. Then {{Rrun:the run's score}} is the {{sum:sum}} of the objectives, each times {{wk:its weight}}. GRPO then compares that one score with the other tries of the same task.",
                          "example": "Outcome 1.0 (weight 1), step scores 0.5 and 0.5 discounted with γ = 0.95 to 0.975 (weight 0.3, so 0.29), shaping 1.0 minus 2 calls × 0.02 = 0.96 (weight 1), no broken rule: R = 1.0 + 0.29 + 0.96 = 2.25.",
                          "role": "Plugs into the trainer's reward input. Optional hard limits come from the Constraint part.", "parts": {k: _parts[k] for k in ("Gk", "gam", "Rrun", "wk", "T", "rt")}}
L["agent_eval"] = {"plain": "Runs the trained agent on tasks it never trained on, several tries each, and reports how often it succeeds, how many steps and tool calls it needs, and how often it breaks a rule.",
                   "example": "40 held-out incidents × 2 tries = 80 runs. 36 name the right service and cause: success rate 45%, with 9 tool calls per run on average.",
                   "role": "The number you report. Use a judge the agent never trained against."}
for (cid, name, why) in INNER:
    L[cid] = {"plain": why, "role": "Inside a box: open the box on the canvas to see it."}

# ---------------------------------------------------------------------------- ready-made pipeline
step = rs.step
rs.SCENARIOS.append({
    "id": "agentic_incident_rca",
    "box": {"grpo": {"rollout": {"type_id": "rollout_engine", "params": {"engine": "vLLM", "vllm_mode": "server", "gpu_memory_utilization": 0.85, "max_model_len": 16384, "dtype": "float16", "n": 8, "temperature": 1.0, "top_p": 1.0, "max_new_tokens": 512}}}},
    "title": "Agentic RL: train an on-call agent to find the cause of an incident",
    "family": "grpo", "policy": "online", "signal": "gym grader + step scores + rules", "cost": 3,
    "no_extras": True,
    "keywords": ["agentic", "agentic rl", "agent", "gym", "harbor", "mcp", "tools", "multi-turn", "multi turn", "sandbox", "trajectory", "reward shaping", "constitution", "cai for agents", "incident", "root cause", "on-call", "logs", "metrics", "sre"],
    "when": "Your agent must investigate in several steps with tools, a grader can check the final answer, but nobody can write down the right steps in advance. Here the agent is on call for an online shop of 13 services: an alert fires, and it must find the service at fault and the cause from metrics, logs, deploys and configs, while faults cascade to other services and harmless changes look suspicious.",
    "watch": "Success rate on held-out incidents (right service and cause), how often the agent names a service that only suffered from the fault, how often it looks at the faulty service before answering, tool calls per run, and whether all tries in a group get the same score (then there is nothing to learn).",
    "ablate": "Outcome only vs outcome + step scores; with and without shaping; rule penalty 0.5 vs capping the score; tries per task 4 vs 8; the trained 7B model vs the untrained one and a large hosted model on the same held-out incidents.",
    "steps": [
        step("base", "base_model", {"model_id": "Qwen/Qwen2.5-7B-Instruct", "size_b": 7.6}, "Add the starting model.", "The model inside the agent: Qwen2.5-7B. RL changes only its LoRA weights."),
        step("lora", "lora_adapter", ["base"], {"r": 16, "alpha": 32, "dropout": 0.0, "target_modules": "all-linear"}, "Add a LoRA adapter.", "Only small low-rank matrices are trained (rank 16, alpha 32, on every linear layer), so a 7B model trains on one GPU next to nothing else."),
        step("tasks", "task_set", instruction="Add the tasks.", why="64 incidents to train on and 40 held out, some with faults in services training never showed them in."),
        step("gym", "gym_environment", ["tasks"], instruction="Add the gym and connect the tasks.", why="The shop's 13 services with metrics, logs, deploys and configs, six read-only tools plus submit_diagnosis, and a grader that scores 1, 0.4 or 0. Open the box to see its four pieces."),
        step("agent", "agent_harness", ["gym"], instruction="Add the agent harness and connect the gym.", why="The loop that lets the model call the gym's tools for up to 10 turns. Only the model's own tokens are trained on."),
        step("sandbox", "sandbox_pool", instruction="Add the sandbox pool.", why="One fresh, isolated container per try, started from a queue."),
        step("runner", "harbor_runner", ["agent", "sandbox"], instruction="Add the runner (Harbor).", why="Runs 8 tries of each task, grades them and saves each trajectory with its score."),
        step("steps", "step_reward", ["runner"], instruction="Add a step scorer and connect the runner.", why="Credit for looking at the faulty service's own evidence, and a penalty for naming a service it never looked at."),
        step("shaping", "reward_shaping", instruction="Add reward shaping.", why="A small cost per tool call and a progress bonus written as a potential difference."),
        step("rules", "agent_constitution", instruction="Add a constitution for the agent.", why="Written rules a Haiku judge checks on every action and on the whole run."),
        step("traj", "trajectory_reward", ["gym", "steps", "shaping", "rules", "runner"], instruction="Combine everything into one score per run.", why="Discounted sum over the turns, then a weighted sum of the objectives."),
        step("grpo", "grpo_trainer", ["lora", "tasks", "traj"], {"num_generations": 8, "beta": 0.0, "learning_rate": 2e-5, "epochs": 1, "temperature": 1.0, "per_device_train_batch_size": 32, "gradient_accumulation_steps": 1, "max_grad_norm": 1.0, "num_iterations": 1, "loss_type": "dapo", "scale_rewards": "group", "max_completion_length": 512},
             "Add the GRPO Trainer.", "8 tries per task form each group; the runner's trajectories replace single answers. LoRA, so the learning rate is 2e-5."),
        step("verl", "fw_verl", instruction="Run it with veRL.", why="veRL's Agent Loop runs multi-turn rollouts with tool calls and the loss mask."),
        step("gpu", "gpu_pool", {"gpu": "L40S 48GB", "count": 1}, "Add one L40S GPU for the trainer.", "The vLLM server the agents call gets a second GPU of the same kind on its own node."),
        step("eval", "agent_eval", ["grpo", "tasks"], instruction="Evaluate on the held-out tasks.", why="Success rate, steps and rule breaks on tasks the agent never trained on."),
    ],
    "extra_edges": [("runner", "grpo"), ("verl", "grpo"), ("gpu", "grpo")],
})
