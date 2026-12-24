# RL Post-Training Canvas

A drag-and-drop canvas for designing LLM post-training pipelines: SFT, reward modelling, PPO, GRPO, RLOO, REINFORCE++, DPO, IPO, SimPO, ORPO, KTO, Online DPO and SPIN (self-play fine-tuning), plus the data, reward signals, rollouts, evaluation and ablations around them.

It started as a copy of a general "AI Builder Canvas" (a canvas for model architectures). This version puts everything an RL post-training researcher needs into its own palettes and adds the checks a pipeline needs before it is worth running.

This is the **RL Builder** (github.com/mortezakiadi/RL-Builder-Canvas): only the RL palettes. The general AI building blocks (data and tokenization, transformer and other architectures, training, quantization, inference, serving, hardware and the rest) are in the **AI Builder Canvas**, github.com/mortezakiadi/AI-Builder-Canvas, which has the same features.

![GRPO pipeline built by the demo](docs/img/grpo-pipeline.png)

## Watch it (2.6 minutes)

[![Screen recording: from a ready-made GRPO pipeline to a real run on Amazon EKS](docs/img/demo-poster.jpg)](docs/media/rl-builder-demo.mp4)

[docs/media/rl-builder-demo.mp4](docs/media/rl-builder-demo.mp4) shows the whole path in one take. A narrated demo builds a GRPO pipeline that trains Qwen2.5-1.5B with a custom quiz-quality reward. The Infrastructure view shows how that pipeline runs on EKS Auto Mode. Deploy fills in the account and project settings, including the automatic shutdown, and writes the deployment kit. The last part is the output of real runs of that kit on 23 December 2026: setup, a full 50-step GRPO run on one L40S GPU (27 minutes) that raised the judged score on 160 held-out answers from 0.36 to 0.64, the automatic teardown at the end of the run, and an earlier test in which the safety timer deleted the cluster from inside AWS. Account numbers in the recording are replaced with 111122223333.

## What it does

- **RL palettes.** Parts in ten groups: Data & Feedback, Models, Reward Signals, Rollout & Sampling, Trainers, Agentic RL, Objective & Regularization, Evaluation & Ablation, Frameworks & Infra, Deploy.
- **Agentic RL** (training an agent that acts in several steps with tools; papers call this "agentic RL"). The agent is the student: RL changes only the weights of the model inside it. The parts are Agent Tasks, a Gym (world data, tools served over MCP, task folders and a grader), the Agent Harness (the model-and-tools loop, with a loss mask so only the model's own tokens are trained), a Sandbox Pool (one pod per try in its own Nitro Sandbox, scaled on queue length) and a Runner (Harbor) that grades each try and returns the scored trajectory. On the reward side there is a Step Scorer (process reward), Reward Shaping for agents (per-call cost, invalid-call penalty, potential-based progress bonus), a Constitution for Agents (CAI rules a judge checks on each action and on the whole run), and the Trajectory Reward, which aggregates the per-turn scores over the run (outcome only, sum, discounted sum, mean, worst or last step) and weights the objectives into the one score GRPO compares. Each of these opens as a box that shows its pieces. The ready-made pipeline trains an on-call agent to find the cause of an incident in a 13-service shop (github.com/mortezakiadi/RL-Gym-Harbor), and the Infrastructure view adds the SQS queue, KEDA, the agent sandboxes and the vLLM server the agents call. The deployment kit runs it on EKS: in a real run, Qwen2.5-7B named the right service in 48% of held-out tries instead of 20% after 16 GRPO steps.
- **Typed connections.** Every port carries a type such as `prompts`, `pref_pairs`, `reward_fn` or `ref_model`. A connection is refused when the output cannot feed the input, and the message says why. After you drop a part, the parts it can connect to turn green, and a panel offers one-click connections.
- **Required inputs.** A trainer that is missing an input it needs (PPO without a critic, DPO without a reference model) is drawn dashed with a red count. Some inputs are required only for certain settings: GRPO needs a reference model only when its KL coefficient `beta` is above 0.
- **Hyperparameters per part**, each labelled with where its default comes from: the TRL documentation (v1.20.0) or a typical starting point from papers and practice. Values outside the usual range are flagged.
- **Checks.** *What's missing*, *Suggest next*, *Validate* and *Explain my design* run in the browser with no model call, so the same design always gets the same answer. They catch, for example: GRPO with a group size of 1; evaluating on training prompts; using the same judge for training reward and evaluation; DPO on off-policy pairs with no SFT stage; KTO weights outside the 1:1 to 4:3 balance the TRL docs ask for; a framework that does not run the chosen trainer; a rough GPU-memory estimate that does not fit.
- **Pipeline coverage strip** above the canvas: which stages (data, models, reward, trainer, rollouts, evaluation, ablation, framework, deploy) the design has, with a score.
- **12 prefabricated scenarios.** Each one can be watched as a narrated demo that builds itself, built step by step, or dropped as a whole wired pipeline in one move (the *Patterns* palette).
- **Which method?** Four questions about your feedback data, online budget, compute and task, and it recommends a scenario with the reason.
- **Export code.** A TRL starting script with one block per training stage, a framework-neutral `training-plan.json`, and the design file.
- **Trainer boxes.** A training job holds several models at once, so trainers that load more than one (PPO, GRPO, RLOO, REINFORCE++, Online DPO, DPO, IPO, KTO, SPIN) are boxes. Click ▸ on the trainer to open it: each row is one model with its role (trainable, 🔒 frozen, ⟳ synced), and dotted lines show how they relate ("frozen copy at the start", "weights copied after each update"). Every slot comes ready-made and can be swapped: pick another option in the Properties panel, drop a part from the palette onto its row, or wire a part into the trainer's matching input from outside. The reference slot of DPO, IPO and KTO can be a frozen copy, precomputed log-probs, another checkpoint, or a refreshed reference (TR-DPO); each exports to the matching TRL setting.
- **Layout with forks, merges and loops.** Auto-layout (and every pattern drop) arranges parts left to right by data flow. Several inputs to one part fan in from a column on its left; one output used twice fans out. A line that returns to an earlier part, such as iterative DPO sampling again from the model it just trained, is drawn as a loop underneath. Add-ons (framework, GPUs, seeds) hang in a row under the part they plug into. Separate pipelines are stacked.
- **Difficulty belongs to a prompt and a model together.** The Difficulty Filter takes the prompts, the model, and the check that decides whether an answer is right, and keeps prompts that model solves only sometimes. Inside the GRPO box, a second option drops same-reward groups during training (dynamic sampling, from DAPO). veRL's DAPO recipe supports it as filter_groups; TRL's GRPO does not, so Validate warns and the TRL export leaves it out with a note.
- **Infrastructure view and deployment kit (Amazon EKS Auto Mode).** The *Pipeline | Infrastructure* switch draws how the pipeline runs on an EKS Auto Mode cluster, full size in the canvas area (zoom, move boxes, reroute lines, colours, SVG/PNG export), and *Deploy* writes everything needed to run it: a namespace, service account and GPU quota, a settings ConfigMap, GPU node pools sized from each stage's GPU Pool, one workload per training stage (a Job for TRL, an Indexed Job with torchrun across several nodes, a KubeRay RayJob for veRL or OpenRLHF), a separate vLLM server when the trainer box uses vLLM server mode, a gVisor code sandbox for unit-test rewards, the tracker, evaluation and serving. Each job copies its code and inputs from S3 to the node's disk, runs, and copies its model, logs and metrics back to S3. *Download all* adds four scripts: setup (bucket, trainer image built by CodeBuild into ECR, the cluster, the pods' IAM role through EKS Pod Identity with Bedrock access when a part calls Bedrock), run (a short trial or the full run, stage by stage, then the evaluation), and teardown (deletes everything and checks each service). The RayJob entrypoint for veRL and OpenRLHF is still a placeholder.
- **Multi-objective RL.** Parts and ready-made patterns for training against several goals at once: the Reward Combiner (weighted sum); *Constraint* + *Constrained Reward (Lagrangian)*, which maximises one goal while keeping others under a limit with a penalty weight λ the training adjusts (as in Safe RLHF); *Pareto Sweep*, one training job per weighting plus a table of the runs on the Pareto front; *Model Soup*, a weight average of models trained for different goals (Rewarded Soups); *Rewards-in-Context Data*, which writes each answer's scores into its prompt so the trade-off is chosen at answer time; and the *MODPO Trainer*, DPO with a margin from the other objectives. Each exports to code that ran end to end on a tiny model with real judges.
- **Deploy: account and project settings.** Deploy opens with *Account setup*: pick an AWS profile (read from your ~/.aws files, names only) and a Region, optionally save a Hugging Face token, and *Save and check* signs in read-only to report the identity, the GPU quota against what the pipeline needs, existing clusters, whether the judge models exist in the Region and whether the base model needs a token. *Project settings* suggests a cluster name and bucket, checks the project folder (git state, data files) and shows each dataset of the design in a large data viewer (paged table, search, column choice, full rows with chat turns as a conversation). The settings fill in deploy/config.env. Account settings and tokens stay in ~/.rl-canvas on your computer (tokens in a file only your user can read); project settings are saved with the design. Neither is ever written into the repository or the download.
- **Saving.** With `python3 serve.py`, Save writes each design as a file under `~/.rl-canvas/designs` (outside the repository, private to your user), and the last autosave too, so designs open from any address and survive restarts; the browser keeps a copy. Designs saved only in a browser are copied to files the first time that address is opened through serve.py.
- **Your own code.** *Project Code* points at your repository, which the setup packs into S3 for every job. *Your Scorer* turns a function in it into the training reward (it receives the answers and the full dataset rows), the Prompt Dataset can build prompts with your function and load .jsonl, .parquet, .csv or s3:// files, and *Your Evaluation* runs your own evaluation command on the trained model. examples/ holds a design that trains the Post-Training-with-RL quiz writer with GRPO this way.
- **Chat with a tutor while you build.** The 💬 Chat button opens a conversation beside the canvas, answered by Claude on Amazon Bedrock through the local server. Every message carries a snapshot of the canvas (parts, lines, changed settings, what's inside trainer boxes, what Validate says), so the tutor teaches step by step from what you actually built: "you connected the verifier, good; now add…". Parts it names appear as chips you can drag onto the canvas or click for their lesson; formulas render; suggested changes (add, connect, set a setting, swap a box slot, select a part to show its properties, open a lesson, start a guided build, validate) appear as buttons and nothing happens until you click. The conversation is kept in the browser. Start the server with `python3 serve.py --aws-profile YOUR_PROFILE` (boto3 and Bedrock access needed; model and region via `--chat-model` and `--region`, default Claude Sonnet 5.5 in us-west-2).
- **Ask a question.** Type a question in the box at the top; with the chat running it goes to the tutor as a conversation, with the prepared lesson linked under your question. Without the chat server it opens the prepared answer: for example "what is the emergence of CoT in DeepSeek?", "what is the GRPO training loop?" or "what is the advantage function?". The answer explains it in plain words, shows the formula with clickable pieces, lists the icons to drop (with Learn, Find in palette and ＋ Add), lists what to try on the canvas, and can build the example with you step by step, play it as a demo, or drop it all at once. 17 concepts are prepared; for other questions it lists the icons whose names match.
- **Seed datasets you can look at.** Select a data part (Prompt Dataset, Demonstration Dataset, Preference Pairs, Thumbs Up/Down, Held-out Eval Prompts, Agent Tasks or Gym) and Properties lists the real public datasets that fit it, best fit first for the parts already on your canvas: GSM8K and the Tülu 3 RLVR prompts next to a GRPO trainer, UltraFeedback and the Tülu 3 preference pairs next to DPO, the HH red-team attempts and JailbreakBench next to a safety evaluation, SWE-Gym, WebArena and AgentBench next to an agent gym. 33 datasets are listed with their license, pinned revision and role (training, test set, red-teaming or gym); 20 of them, the permissively licensed ones, have up to 200 sample rows in `seed-data/`. *Rows* opens the sample with what each column means, *Use it* puts the dataset in the part, and *Ask* opens the tutor on the dataset and its rows. A test set is never offered on a part that trains. `python3 seed-data/download.py <id>` fetches a full dataset at its pinned revision; see `seed-data/README.md` for the licenses.
- **Public gyms in the deployment kit.** Set a Gym part's name to `webarena` or `agentbench` (*Use it* in its seed list does this) and *Deploy* adds `deploy/gym.sh` and `gyms/<name>/k8s.yaml`: `gym.sh build` loads the project's own images (the WebArena websites, or the AgentBench controller and its ALFWorld and WebShop workers) into your Amazon ECR, `gym.sh up` runs them in the namespace behind Services the agent reaches by name, `gym.sh reset` puts them back to their starting state, and teardown deletes the images. The Infrastructure view draws each gym pod. The agent harness still needs tools for that gym (a browser for WebArena); the kit's own agent talks to the incident gym.
- **Undo and redo** for every change (toolbar buttons, ⌘Z / ⇧⌘Z, Ctrl+Z / Ctrl+Y).
- **Run.** With the included runner, the *Run* button starts the exported script on your machine and streams its log. A *trial run* (on by default) uses 5 steps per stage, 32 training rows, a small model and no vLLM, to prove the pipeline works before you spend GPU time.
- **Results on the canvas.** While a run goes, each trainer shows a strip with its main number (reward for online RL, the chosen-vs-rejected margin for DPO-style methods, loss for SFT), a trend arrow and a small chart. Click the trainer for every metric. Warnings appear when most GRPO groups have identical rewards, answers double in length, KL climbs past 10, a value turns NaN, or DPO's chosen and rejected rewards both fall. You can also import results from a run made elsewhere: a Hugging Face `trainer_state.json` or the `metrics.jsonl` the script writes.
- **Lessons.** The *Learn* button on any RL part (or *Open the full lesson* in its properties) shows the formula in LaTeX, a plain-English reading, and every piece of the formula in its own colour. Click a piece, a coloured word or a chip to highlight it everywhere and read what it means and how to say it (β is "BAY-tuh"). Each concept keeps one colour in every lesson: the policy is always orange, the frozen reference always violet. The lesson also shows where the part sits in a pipeline (what usually feeds it and what it feeds, taken from the scenarios), a worked example with real numbers, and pitfalls. This covers all 282 parts, RL and general: 140 have a formula, and every Greek letter in a formula can be clicked for how to say it and what it means there. The rest have the plain reading and the pipeline position. Formulas are drawn with KaTeX, stored in the repo so it works offline.

| Scenarios | Hyperparameters | Which method? |
|---|---|---|
| ![](docs/img/scenarios.png) | ![](docs/img/hyperparameters.png) | ![](docs/img/method-picker.png) |

## Recipes and patterns

- **A pattern** solves one technical problem and keeps working when the data or the domain changes, for example "SFT, then DPO". Most ready-made pipelines are patterns.
- **A recipe** combines patterns into one complete solution for a use case. It fixes the real choices (model, data, reward, deployment, the score that counts as done) and links to a public solution that shows it working.
- Both are in the palette (the **Recipes** and **Patterns** sections) and in **Scenarios & demos**. Dropping one puts the whole pipeline on the canvas.
- To open one directly, start the RL Builder and add `?scenario=<id>` to its address, for example `http://127.0.0.1:8765/?scenario=ptrl_grpo_quiz`.

Recipes:

| Recipe | id | Implements | Public solution |
|---|---|---|---|
| Post-Training-with-RL: GRPO with the quiz-item reward | `ptrl_grpo_quiz` | - | [Post-Training-with-RL](https://github.com/mortezakiadi/Post-Training-with-RL). Real run on EKS: the judged score of the quiz items went from 0.36 to 0.64. |
| Agentic RL: train an on-call agent to find the cause of an incident | `agentic_incident_rca` | [Design 01: Sandboxing and secure execution](https://mortezakiadi.github.io/Kubernetes-deep-dives/#design-sandboxing), [Design 08: Long-horizon reasoning](https://mortezakiadi.github.io/Kubernetes-deep-dives/#design-long-horizon) | [RL-Gym-Harbor](https://github.com/mortezakiadi/RL-Gym-Harbor). Real run on EKS: Qwen2.5-7B named the right service in 48% of held-out tries instead of 20% after 16 GRPO steps. |

Patterns that implement a public design:

| Pattern | id | Implements |
|---|---|---|
| Sandboxed agent tries: one isolated sandbox per try | `sandboxed_agent_tries` | [Design 01: Sandboxing and secure execution](https://mortezakiadi.github.io/Kubernetes-deep-dives/#design-sandboxing) |
| RL at scale: a separate rollout engine and weight sync | `rl_at_scale` | [Design 07: Scaling RL](https://mortezakiadi.github.io/Kubernetes-deep-dives/#design-scaling-rl) |
| Long-horizon agent: credit for each turn, not only the end | `long_horizon_credit` | [Design 08: Long-horizon reasoning](https://mortezakiadi.github.io/Kubernetes-deep-dives/#design-long-horizon), [Design 01: Sandboxing and secure execution](https://mortezakiadi.github.io/Kubernetes-deep-dives/#design-sandboxing) |

## Run it

No build step and no dependencies. Start the included server and open the page:

```bash
python3 serve.py
# open http://127.0.0.1:8765/
```

Any static server also works (`python3 -m http.server 8765`), but then the *Run* button can only import results.

Designs autosave in the browser. *Save* and *Open* keep named designs in the browser; *Open* also imports a design file.

## Run a training job

![Trial run results drawn under each trainer](docs/img/run-results.png)

The runner runs the exported script with the Python you point it at, so that Python needs `torch`, `transformers`, `trl`, `datasets` (and `peft` for LoRA, `math-verify` for the math answer reward):

```bash
python3 -m venv ~/.venvs/rl-canvas
~/.venvs/rl-canvas/bin/pip install "trl==1.20.*" transformers datasets peft accelerate math-verify
python3 serve.py --python ~/.venvs/rl-canvas/bin/python
```

The *Run* dialog lists which of those packages it found and will not start while one is missing or Validate reports an error. Each run gets its own folder under `runs/` with the script, `log.txt` and `metrics.jsonl`. One run at a time.

The server listens on 127.0.0.1 only, and it refuses any request whose Host or Origin is not itself, so another website open in your browser cannot start a run. It still runs Python code on your machine: read the script in *Export recipe* first.

To run on a GPU machine instead, copy the exported script there and set the same switches yourself: `RLC_SMOKE=1 RLC_MAX_STEPS=5 RLC_TRAIN_ROWS=32 RLC_MODEL=Qwen/Qwen2.5-0.5B-Instruct python train_trl.py` for a trial, or none of them for the full run. Then import its `metrics.jsonl` or `trainer_state.json` with *Run* → *Import results*.

## Layout

| Path | What it is |
|---|---|
| `index.html`, `host/host.js`, `host/host.css` | The page around the canvas: top bar, coverage strip, scenarios, demo player, method picker, save/open, export. |
| `host/assistant.js` | Suggest, missing, validate, explain, coverage, goal matching and the method picker. Pure functions, also loaded by the tests. |
| `host/recipe.js` | Export to a training plan (training-plan.json) and a TRL script (with trial-run switches and a metrics callback). |
| `host/infra.js` | Builds the Kubernetes (EKS) architecture and manifests from a design. |
| `host/chat.js`, `host/chat_system.md` | The tutor chat: catalog and canvas snapshot sent to the model, reply rendering, the tutor's instructions. |
| `host/infra-diagram.js` | Draws the Kubernetes architecture with official icons. |
| `tools/rl_concepts.py` | Source of truth for the Ask box's concepts. |
| `vendor/icons/` | AWS Architecture Icons and the Kubernetes icon set (see NOTICE.md). |
| `serve.py` | Serves the app and runs exported scripts locally (standard library only). |
| `editor/` | The canvas editor (vanilla JS + SVG), forked from the original and extended with grouped palettes, parameters, required-input marking, drop qualification and demo playback. |
| `data/` | Generated catalog JSON. Do not edit by hand. |
| `tools/rl_catalog.py` | Source of truth for the RL parts, ports, hyperparameters, lessons and framework support. |
| `tools/rl_scenarios.py` | Source of truth for the scenarios and the method picker. |
| `tools/rl_lessons.py` | Source of truth for the lesson formulas, plain readings and formula pieces. |
| `tools/greek.py` | Pronunciation and per-lesson meaning of every Greek letter. |
| `host/lesson.js` | Turns lesson formulas into coloured, clickable KaTeX. |
| `vendor/katex/` | KaTeX 0.19.1 (MIT licence), so formulas render without internet. |
| `tools/build_catalog.py` | Builds `data/` and fails on any illegal connection, unknown part or bad default. |
| `tools/build_icons.py` | Draws the RL icons. |
| `tests/assistant.test.mjs` | Every scenario validates clean and covers its stages; each check fires on a crafted bad design; export uses the documented TRL classes and wires the metrics callback. |
| `seed-data/` | The seed dataset catalog, sample rows and `download.py`. Built by `tools/fetch_seed_samples.py` from `tools/seed_datasets.py`. |
| `tests/test_serve.py` | The runner starts and finishes a run, collects metrics, and refuses other sites and bad input. |

## Change the catalog

```bash
python3 tools/build_catalog.py   # rebuild data/
python3 tools/build_icons.py     # redraw RL icons
node --test tests/assistant.test.mjs
python3 -m unittest tests/test_serve.py
```

## Where the facts come from

- Multi-objective methods: Safe RLHF (arXiv 2310.12773), Rewarded soups (arXiv 2306.04488), Rewards-in-Context (arXiv 2402.10207), MODPO (arXiv 2310.03708; loss as in github.com/ZHZisZZ/modpo, src/trainer/modpo_trainer.py), checked on 2026-12-22.
- SPIN settings (beta 0.1, learning rate 5e-7, 3 epochs per round, greedy answers of up to 256 tokens, previous round's pairs kept): the official SPIN code, github.com/uclaml/SPIN, checked on 2026-12-22. TRL has no SPIN trainer, so the export runs rounds of TRL's DPOTrainer.
- EKS Auto Mode node pools, NodeClass and labels, and its built-in NVIDIA device plugin and Pod Identity agent: the Amazon EKS User Guide, checked on 2026-12-22.
- TRL trainer classes, imports, argument names and defaults: the TRL documentation, main branch v1.20.0, checked on 2026-12-21. PPO, ORPO, Online DPO and CPO/SimPO are in `trl.experimental`.
- OpenRLHF methods (SFT, reward model, PPO, REINFORCE++, GRPO, RLOO, DPO/IPO/cDPO): its README, checked 2026-12-21.
- veRL methods (SFT, PPO, GRPO, GSPO, ReMax, REINFORCE++, RLOO, PRIME, DAPO, Dr.GRPO): its README, checked 2026-12-21.
- Values marked "typical" are starting points, not library defaults. The memory estimate is a planning figure, not a measurement.

See `docs/PRODUCT_REVIEW.md` for what is missing, what to build next, and how to position it for AI engineers.
