/* RL Post-Training Canvas — Kubernetes (Amazon EKS) infrastructure view.
 * Turns a pipeline design into (1) an architecture model the host draws and
 * (2) a deployment kit: scripts that create an EKS Auto Mode cluster, an S3 bucket,
 * an ECR image built by CodeBuild and the pods' IAM role; then the manifests for
 * one training job per stage, vLLM servers, sandboxes, evaluation and serving.
 *
 * Jobs copy what they need from S3 to node-local disk at the start and copy their
 * results back at the end (no S3 file-system mount: model caches and checkpoint
 * writers rename files, which S3 mounts do not support).
 *
 * Names checked against each project's docs on 2026-12-22:
 *   EKS Auto Mode NodePool (karpenter.sh/v1) and NodeClass (eks.amazonaws.com/v1),
 *   labels eks.amazonaws.com/instance-family and instance-gpu-count; Auto Mode
 *   ships the NVIDIA device plugin and the Pod Identity agent.
 *   KubeRay RayJob (ray.io/v1),
 *   TRL vLLM server mode: `VLLM_SERVER_DEV_MODE=1 vllm serve ... --weight-transfer-config '{"backend": "nccl"}'`
 *   and GRPOConfig(vllm_mode="server", vllm_server_base_url=...).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLInfra = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // GPU choice on the canvas -> EC2 instance family and GPUs per instance (largest size).
  const GPU = {
    "L4 24GB": { family: "g6", max: 8, mem: 24 }, "A10G 24GB": { family: "g5", max: 8, mem: 24 },
    "L40S 48GB": { family: "g6e", max: 8, mem: 48 }, "A100 80GB": { family: "p4de", max: 8, mem: 80 },
    "H100 80GB": { family: "p5", max: 8, mem: 80 }, "H200 141GB": { family: "p5e", max: 8, mem: 141 },
  };
  const NS = "rl-canvas";
  const TRAIN_IMAGE = "YOUR_REGISTRY/rl-canvas-trainer:v1";
  // TRL 1.20 accepts vLLM >= 0.23 and < 0.36; pin the base image so a rebuild gets the same stack.
  const VLLM_IMAGE = "vllm/vllm-openai:v0.35.0";

  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "x";

  // settings: { account: {profile, region}, project: {cluster, bucket, k8s_version, project_dir, trial_steps, trial_rows} }
  // from Deploy's Account and Project panels; they only fill in deploy/config.env and the Region label.
  function build(graph, cat, settings) {
    settings = settings || {};
    const A = (typeof RLAssistant !== "undefined") ? RLAssistant : require("./assistant.js");
    const R = (typeof RLRecipe !== "undefined") ? RLRecipe : require("./recipe.js");
    const v = A._view(graph, cat);
    const P = (n, k) => A._param(n, k, cat);
    // A setting of a piece inside a part's box: what the design set, else that piece's default.
    const S = (n, ref, k) => { const c = n && n.container; if (!c) return undefined;
      const tp = (c.slots || {})[ref] || (((cat.containers || {})[n.type_id] || {}).children || []).find(ch => ch.ref === ref)?.type_id;
      const v = (c.params || {})[ref] || {}; if (v[k] !== undefined) return v[k];
      const d = (((cat.components || {})[tp] || {}).params || []).find(p => p.key === k); return d ? d.default : undefined; };
    const up = (id, port) => v.inEdges(id, port).map(e => v.byId[e.source.node]).filter(Boolean);
    const recipe = R.build(graph, cat);
    const warnings = [], advice = [];
    const nodes = []; // architecture boxes: {id, kind, label, sub, group, stage}
    const links = []; // {from, to, label, kind}
    const files = {};

    // ---- storage and external services
    nodes.push({ id: "s3", kind: "storage", label: "S3 bucket", sub: "datasets, checkpoints, logs", group: "aws" });
    // A dataset is on the Hugging Face Hub when it is an id like "org/name"; a file name (.jsonl, .csv ...)
    // lives in your Project Code, and s3:// or an absolute path in your bucket.
    const notHub = (ds) => /^s3:|^\/|\.(jsonl?|csv|parquet)$/i.test(ds);
    const usesHub = recipe.stages.some(s => s.data.dataset && !notHub(s.data.dataset)) || recipe.stages.some(s => !s.model.fromStage);
    if (usesHub) nodes.push({ id: "hub", kind: "external", label: "Hugging Face Hub", sub: "base models and public datasets", group: "external" });

    // ---- one workload per training stage
    const pools = {}; // family -> {gpus per node, max nodes}
    let agentic = null; // settings for the agentic RL kit, when a Runner (Harbor) feeds the trainer
    let lastCkpt = null;
    recipe.stages.forEach((s, i) => {
      const t = v.byId[s.node_id];
      const stage = i + 1, name = `stage${stage}-${slug(s.method)}`;
      if (s.method === "soup") {
        const wid = `w${stage}`;
        nodes.push({ id: wid, kind: "job", label: `Stage ${stage}: ${s.name}`, heading: "A weight average on CPU:", sub: "Job, 1 pod · CPU only",
          say: `A Kubernetes Job with one pod that averages the weights of the ${s.soup.models.length} models the earlier stages trained. Averaging needs no GPU, so it runs on an ordinary CPU machine and stops once the mixed model is saved to S3.`,
          inside: [{ t: `${s.soup.models.length} models mixed ${s.soup.mix.join(" / ")}` }], group: "cpu", stage, placement: ["general-purpose node pool (no GPU)"],
          mounts: ["models copied from S3", "result copied to S3"] });
        s.soup.models.filter(x => x.fromStage).forEach(x => { const k = recipe.stages.findIndex(o => o.output_dir === x.id); if (k >= 0) links.push({ from: `w${k + 1}`, to: wid, label: `the model stage ${k + 1} trained, one of the models to average`, kind: "data",
            why: "Rewarded Soups trains one model per goal and then averages their weights, so each trained model is an input of the average.", used: `Once, when the average starts after stage ${k + 1} has saved its model to S3.` }); });
        links.push({ from: wid, to: "s3", label: `saves the mixed model to runs/${s.output_dir}/model in S3`, kind: "data",
          why: "S3 keeps the model after the pod is gone, and the evaluation reads it from there.", used: "Once, at the end of the average." });
        lastCkpt = wid;
        files[`k8s/${10 + stage}-stage${stage}-2-train-soup.yaml`] = soupJobYaml(stage, s, name);
        return;
      }
      // GPUs: a GPU Pool on the trainer's add-ons, directly or through DeepSpeed/vLLM add-ons
      const addons = up(t.id, "in_addons");
      let gpuNode = addons.find(n => n.type_id === "gpu_pool");
      if (!gpuNode) addons.forEach(a => { const g = up(a.id, "in_compute").find(n => n.type_id === "gpu_pool"); if (g) gpuNode = g; });
      const gpuType = gpuNode ? P(gpuNode, "gpu") : "L40S 48GB";
      const gpuCount = gpuNode ? Number(P(gpuNode, "count")) || 1 : 1;
      if (!gpuNode) warnings.push(`${s.name}: no GPU Pool part is connected, so the plan uses one L40S GPU (a g6e machine). This stage does use a GPU; connect a GPU Pool to the trainer's add-ons to choose another type or count.`);
      const g = GPU[gpuType] || GPU["L40S 48GB"];
      const perNode = Math.min(gpuCount, g.max), nodeCount = Math.ceil(gpuCount / g.max);
      pools[g.family] = { family: g.family, gpus: Math.max((pools[g.family] || {}).gpus || 0, perNode), nodes: Math.max((pools[g.family] || {}).nodes || 0, nodeCount), type: gpuType };
      const slots = Object.fromEntries((A.boxSlots(graph, cat, t) || []).map(x => [x.ref, x]));
      const rollout = slots.rollout && slots.rollout.active ? slots.rollout.params : null;
      const vllmServer = rollout && rollout.engine === "vLLM" && rollout.vllm_mode === "server";
      const isRay = s.framework === "veRL" || s.framework === "OpenRLHF";
      // What this one training process holds in GPU memory (TRL runs one Python process per GPU).
      const lora = !!(s.model.lora || s.model.qlora);
      const inside = [{ t: "policy (trainable)" }];
      if (slots.ref && slots.ref.active) {
        if (slots.ref.type_id === "ref_precomputed") inside.push({ t: "reference log-probs, computed once before training", note: "no reference model in memory" });
        else if (lora) inside.push({ t: "reference = base with the adapter off", note: "no second copy (LoRA)" });
        else inside.push({ t: "reference (frozen copy of the weights)", note: "second copy in memory" });
      }
      if (slots.critic && slots.critic.active) inside.push({ t: "critic (trainable)", note: "a third model; Ray frameworks can place it on other GPUs" });
      if (rollout && !vllmServer) inside.push(rollout.engine === "vLLM" ? { t: "vLLM engine, sharing the training GPUs", note: "server mode moves it to its own pod" } : { t: "generation by the policy itself (HF generate)", note: "slow; vLLM is the usual choice" });
      if (s.spin) inside.push({ t: `last round's model writing its own answers, before each of the ${s.spin.rounds} training rounds`, note: "same pod, one after the other" });
      const rw = (s.rewards || []).map(r => r.type_id);
      if (rw.some(x => ["answer_verifier", "format_reward", "length_penalty"].includes(x))) inside.push({ t: "reward functions (plain Python, no model)" });
      if (rw.includes("reward_model_pretrained") || rw.includes("__stage_rm")) inside.push({ t: "reward model (frozen)", note: "can be served as its own pod" });
      const wid = `w${stage}`;
      advice.push(...adviseStage({ stage, s, t, slots, rollout, vllmServer, gpuCount, gpuType, lora, rw, isRay, v, P, cat }));
      if (s.sweep) inside.push({ t: `Pareto Sweep: ${s.sweep.length} runs, one per weight (${s.sweep.join(", ")})`, note: "one after another" });
      nodes.push({ id: wid, kind: isRay ? "rayjob" : (nodeCount > 1 ? "indexedjob" : "job"), label: `Stage ${stage}: ${s.name}`,
        heading: isRay ? "Ray places each model on its own GPU group:" : `One training process${perNode > 1 ? ` per GPU (${perNode})` : ""}. In its GPU memory:`,
        sub: `${isRay ? "RayJob (KubeRay)" : nodeCount > 1 ? `Indexed Job, ${nodeCount} pods` : "Job, 1 pod"} · ${gpuCount} × ${gpuType.split(" ")[0]} (${g.family})`,
        say: `${isRay ? "A RayJob: KubeRay starts a small Ray cluster for this stage, and Ray puts each model on its own group of GPUs." : nodeCount > 1 ? `An Indexed Job: ${nodeCount} pods start together, one on each machine, and train as one run.` : "A Kubernetes Job: one pod that trains and stops when training ends."} It uses ${gpuCount} NVIDIA ${gpuType.split(" ")[0]} GPU${gpuCount > 1 ? "s" : ""} on ${nodeCount > 1 ? `${nodeCount} ${g.family} machines` : `one ${g.family} machine`}. It copies its code and data from S3 when it starts and copies the trained model back to S3 when it finishes.`,
        inside, group: "gpu", stage, family: g.family,
        placement: [`nodeSelector: instance-family=${g.family}`, "tolerates taint nvidia.com/gpu", ...(nodeCount > 1 ? [`podAntiAffinity: 1 pod per node (${nodeCount} nodes)`] : [])],
        mounts: ["code + inputs copied from S3 to /work", "script at /app", "results copied to S3 at the end"] });
      // the model this stage starts from: an earlier stage's checkpoint only when it is wired that way
      const src = s.model.fromStage ? recipe.stages.findIndex(o => o.output_dir === s.model.id) : -1;
      links.push(src >= 0 ? { from: `w${src + 1}`, to: wid, label: `starts from the model stage ${src + 1} trained`, kind: "data",
          why: `Each stage builds on the one before: stage ${stage} continues training the model stage ${src + 1} produced instead of starting again from the base model.`, used: `Once, when stage ${stage} starts: it copies that model from S3 to its disk.`, note: DISK_IN }
        : { from: usesHub ? "hub" : "s3", to: wid, label: s.model.id ? `downloads the base model ${s.model.id}, the weights training starts from` : "downloads the base model, the weights training starts from", kind: "data",
          why: `Training changes the weights of an existing model, so the stage needs that model's weights first. ${usesHub ? "They come straight from the Hugging Face Hub, with the token from the Secret when the model is gated." : "They come from S3, where you put them."}`,
          used: "Once, when the stage's pod starts, before the first training step. Several GB, so this is part of the start-up time.",
          note: usesHub ? "The training script downloads the weights from the Hub itself, into /work on the machine's own disk (a scratch folder deleted with the pod)." : DISK_IN });
      if (s.data.dataset) links.push({ from: notHub(s.data.dataset) || !usesHub ? "s3" : "hub", to: wid,
        label: /^s3:|^\//.test(s.data.dataset) || !notHub(s.data.dataset) ? `downloads the training data ${s.data.dataset}` : `copies your Project Code, with the training data ${s.data.dataset}, from S3 to the pod's disk`, kind: "data",
        why: "The trainer learns from these rows: the prompts it answers, or the examples and pairs it copies.", used: "Once, when the stage's pod starts. The trainer then reads the rows from its own disk.",
        note: /^s3:|^\//.test(s.data.dataset) || !notHub(s.data.dataset) ? (usesHub && !/^s3:|^\//.test(s.data.dataset) ? "The training script downloads this dataset from the Hub itself, into /work on the machine's own disk." : DISK_IN) : DISK_IN });
      links.push({ from: wid, to: "s3", label: `saves the trained model to runs/${s.output_dir}/model in S3`, kind: "data",
        why: "The pod and its disk are deleted when the Job ends, so the model must be in S3 to survive. The next stage, the evaluation and serving read it from there.",
        used: "Once, when training ends.", note: DISK_OUT });
      lastCkpt = wid;

      // vLLM server mode: its own Deployment on its own GPUs
      if (vllmServer) {
        const vid = `vllm${stage}`;
        nodes.push({ id: vid, kind: "deployment", label: `vLLM server for stage ${stage}`, sub: `Deployment + Service · ${perNode} × ${gpuType.split(" ")[0]}`,
          say: `A Deployment that keeps one pod running the vLLM inference server on ${perNode} ${gpuType.split(" ")[0]} GPU${perNode > 1 ? "s" : ""}. The trainer sends it prompts and gets the model's answers back, so writing answers and training run on separate GPUs.`, group: "gpu", stage, family: g.family,
          placement: [`nodeSelector: instance-family=${g.family}`, "tolerates taint nvidia.com/gpu", "podAffinity: prefer the trainer's node"], mounts: ["S3 at /checkpoints"] });
        links.push({ from: wid, to: vid, label: "sends prompts and gets the model's answers back", kind: "data",
          why: "Writing answers is most of the time in online RL. A separate vLLM server writes them much faster than the trainer could, on GPUs of its own.", used: "Every training step: a batch of prompts out, a group of answers per prompt back." });
        links.push({ from: wid, to: vid, label: "sends the new weights after each update (NCCL)", kind: "sync",
          why: "The answers must come from the model being trained. After each update the server gets the new weights, so the next answers come from the current model.", used: "After every training step." });
        pools[g.family].gpus = Math.min(g.max, pools[g.family].gpus + perNode);
        files[`k8s/${10 + stage}-stage${stage}-1-vllm-server.yaml`] = vllmYaml(stage, s, perNode, g.family, name);
      }
      // code sandbox and judge
      if (rw.includes("unit_test_reward")) {
        if (!nodes.some(n => n.id === "sandbox")) {
          nodes.push({ id: "sandbox", kind: "deployment", label: "Code sandbox", sub: "Deployment · each pod in its own Nitro Sandbox · CPU", group: "cpu", sandbox: true,
            say: "A Deployment of sandbox pods on CPU machines. Each pod runs inside its own Nitro Sandbox, a small virtual machine, and runs the code the model wrote against the unit tests. It cannot send anything out, so bad code cannot reach anything else.",
            placement: ["runtimeClassName: isolated-sandbox: each pod runs in its own Nitro Sandbox, a small virtual machine", "NetworkPolicy: no egress", "no service account token"] });
          files["k8s/06-code-sandbox.yaml"] = sandboxYaml();
        }
        links.push({ from: wid, to: "sandbox", label: "sends the model's code to run against the unit tests", kind: "data",
          why: "The reward is how many tests the code passes, and code the model wrote must never run next to your data or keys, so it runs in the sandbox.", used: "For every answer the model writes, every training step." });
      }
      // Agentic RL: a runner on the trainer's add-ons runs each try of the agent in its own sandbox.
      const runner = addons.find(n => n.type_id === "harbor_runner");
      if (runner) {
        const box = up(runner.id, "in_sandbox")[0], harness = up(runner.id, "in_agent")[0], gym = harness && up(harness.id, "in_env")[0];
        const tries = P(runner, "tries_per_task"), turns = harness ? P(harness, "max_turns") : 8, par = box ? P(box, "max_parallel") : 64;
        const nitro = !(box && P(box, "isolation") === "plain container");   // a Nitro Sandbox per try unless plain containers were chosen
        nodes.push({ id: "sandboxes", kind: "job", label: "Agent sandboxes: one pod per try", heading: "Inside each pod, for one try:", group: "cpu", stage,
          say: "One short-lived pod for each agent try. KEDA starts a pod for each message waiting on the queue. Inside it the gym, the agent and the grader run as containers for that one try; the pod saves the scored try to S3 and ends.",
          containers: [{ name: "fetch (init)", sub: "takes one try off the SQS queue", code: [["agentic/runner/fetch.py", "takes one try off the queue", "Runs first in every trial pod, then exits. It takes exactly one message off the SQS queue and writes the task (instruction, incident id, model name, policy version) to /logs/task.json on the pod's shared disk, where the gym and the agent read it. It keeps the message's receipt, so the message is deleted only after the trial is saved; if the pod dies first, the message comes back after 15 minutes and another pod runs the try."], ["agentic/k8s/trial-scaledjob.yaml", "the trial pod and its containers", "The ScaledJob tells KEDA: look at the SQS queue every 5 seconds and start one trial Job for each waiting message, at most the Sandbox Pool's limit at once. The TriggerAuthentication makes KEDA read the queue length with its own IAM role."]] },
            { name: `gym ${gym ? P(gym, "name") : ""} (MCP server)`, sub: "sidecar: the tools and the world's data", code: [["agentic/gym/server.py", "the gym's MCP server", "A sidecar container that stays up while the agent works. It builds the incident's world from its spec (13 services with 60 minutes of metrics and logs, 24 hours of deploys and every config, with one planted fault) and serves read-only tools over MCP on localhost:8000: list_services, get_metrics, search_logs, recent_deploys, get_config, and submit_diagnosis, which ends the try. The investigation has a budget of 14 calls. Every call is recorded in /logs/gym/, so the grader can check what the agent looked at. It knows nothing about grading."], ["agentic/gym/Dockerfile", "the gym image", "The gym image holds only the MCP server, the world generator (world.py) and the incident specs (incidents.json). CodeBuild builds it during setup."]] },
            { name: "agent harness", sub: `the model-and-tools loop, up to ${turns} turns`, code: [["agentic/agent/agent.py", "the agent loop", 'The loop between the model and the gym. It asks the gym for its tool list, sends the task and the tools to the vLLM server, runs each tool call the model asks for on the gym, adds the result to the conversation, and goes again until the model stops or the turn limit is reached. It records every turn, including the exact token ids the model wrote, in /logs/agent/trajectory.json, so the trainer trains on exactly those tokens. It never retries or repairs a broken call, so the score stays honest about the model.']] },
            { name: "grader (verifier)", sub: "scores the try, saves the trial to S3", code: [["agentic/runner/verify.py", "the grader", "Runs after the agent and the gym have stopped and never talks to them. It reads the trajectory, the gym's record of calls and the answer key, which exists only in this image: 1.0 for the right service and cause, 0.4 for the right service with the wrong cause, 0 for a service that only suffered from the fault, any other wrong service, or no answer. It also writes the step points per turn (+1 the first time the agent looks at the faulty service, -1 for naming a service it never looked at, -0.5 for repeating a call) and the progress measure. Then collect.py uploads the trial folder to S3, writes the one-line summary the trainer reads, and deletes the queue message."], ["agentic/runner/collect.py", "saves the trial", "Uploads every file of the trial to S3 (trajectory, gym state before and after, score), writes a one-line summary for the trainer, then deletes the queue message."]] }],
          sub: `KEDA ScaledJob · up to ${par} at once · ${nitro ? "each pod in its own Nitro Sandbox" : "plain containers"} · CPU`, sandbox: nitro,
          inside: [{ t: `agent harness: model ↔ tools, up to ${turns} turns`, note: "only the model's own tokens are trained on" },
            { t: `gym ${gym ? P(gym, "name") : ""} as an MCP server`, note: gym ? P(gym, "tools") : "" },
            { t: "grader runs after the try", note: "trajectory + score saved to S3" }],
          placement: [nitro ? "runtimeClassName: isolated-sandbox: the pod runs in its own Nitro Sandbox, a small virtual machine" : "a plain container, sharing the machine's kernel", "deleted after the try (one try per pod)", "runs as ServiceAccount rl-trainer, which may only use the bucket, the queue and Bedrock"] });
        const aid = `agentvllm${stage}`;
        nodes.push({ id: aid, kind: "deployment", label: "vLLM server the agents call", sub: `Deployment + Service · 1 × ${gpuType.split(" ")[0]}`,
          say: `A Deployment that keeps one pod running vLLM on one ${gpuType.split(" ")[0]} GPU. Every agent try calls it for the model's next step, and it loads each new version of the trained adapter while training goes on.`, group: "gpu", stage, family: g.family,
          containers: [{ name: "vLLM", sub: `serves ${(s.model && s.model.id) || "the base model"} + the current LoRA adapter`, code: [["agentic/k8s/agent-vllm.yaml", "the vLLM server and its sidecar", 'vLLM serves the base model through the OpenAI chat API with tool calling, and can load LoRA adapters while it runs. The agents choose the weights by model name: the base model for the evaluation before training, policy-vNNNN for the adapter of step NNNN during training.']] },
            { name: "weight-sync sidecar", sub: "loads each new adapter from S3 into vLLM", code: [["agentic/runner/vllm_sync.py", "the weight sync", 'Listens on port 8001. After each GRPO update the trainer saves the LoRA adapter to S3 and calls /sync. This sidecar downloads the adapter to the disk it shares with vLLM, asks vLLM to load it as policy-vNNNN, and unloads the one from two versions ago, so GPU memory stays flat.']] }],
          placement: [`nodeSelector: instance-family=${g.family}`, "tolerates taint nvidia.com/gpu"] });
        // its own machine: GPU instances of this family come with 1, 4 or 8 GPUs, so add a node, not a GPU per node
        pools[g.family].nodes = Math.max(1, pools[g.family].nodes || 1) + 1;
        links.push({ from: wid, to: "sqs", label: `puts the tries on the queue (${tries} tries per task)`, kind: "data",
          why: "GRPO compares several tries of the same task. Putting each try on a queue lets many sandbox pods run them at the same time, and a try whose pod dies comes back to the queue.", used: "At the start of every training step." });
        links.push({ from: "sqs", to: "sandboxes", label: "hands one try to each sandbox pod", kind: "data",
          why: "One message is one try, so each pod knows exactly which task it runs and the queue keeps count of what is left.", used: "Each time a sandbox pod starts." });
        links.push({ from: "keda", to: "sandboxes", label: "starts a sandbox pod for each waiting try", kind: "control",
          why: "Pods exist only while there are tries to run, so CPU machines are paid for only during a step.", used: "While messages wait on the queue; KEDA checks every few seconds." });
        links.push({ from: "sandboxes--c2", to: aid, label: "asks the model for its next step (OpenAI chat API)", kind: "data",
          why: "The agent is the model plus a loop: each turn the harness sends the conversation and the tools, and the model answers with its next tool call.", used: "On every turn of every try." });
        links.push({ from: usesHub ? "hub" : "s3", to: aid, label: s.model && s.model.id ? `downloads the base model ${s.model.id}` : "downloads the base model", kind: "data",
          why: "The vLLM server needs the model's weights to answer the agents.", used: "Once, when the vLLM server starts." });
        links.push({ from: "sandboxes--c3", to: "s3", label: "saves each scored try (trajectory and score)", kind: "data",
          why: "The trainer and the sandbox pod never talk directly; S3 holds the finished tries until the trainer collects them, and keeps them for checking later.", used: "At the end of every try." });
        links.push({ from: "s3", to: wid, label: "the trainer reads the scored tries of its group", kind: "data",
          why: "GRPO needs every try of a task with its score to compare them and update the model.", used: "Every training step, once all tries of the step are saved." });
        links.push({ from: wid, to: `${aid}--c1`, label: "sends the new LoRA adapter after each update (through S3)", kind: "sync",
          why: "The next tries must come from the updated model. The sidecar loads the new adapter into vLLM without restarting it.", used: "After every training step." });
        if (v.present.has("agent_constitution")) {
          if (!nodes.some(n => n.id === "judge")) nodes.push({ id: "judge", kind: "external", label: "Judge model", sub: "Amazon Bedrock", group: "external" });
          links.push({ from: wid, to: "judge", label: "asks the judge model whether each run broke a rule (CAI)", kind: "data",
            why: "Some rules cannot be checked by a program, so a model reads the run and says which rules it broke; broken rules lower the score.", used: "For every scored try, every training step." });
        }
        agentic = agenticConfig(v, P, up, t, runner, harness, box, gym, s, S);
        if (gym && P(gym, "name") !== "incident-investigation" && !((cat && cat.seedGyms) || {})[P(gym, "name")]) warnings.push(`Agentic RL: the kit runs the built-in incident-investigation gym. To use your own gym "${P(gym, "name")}", replace the files in agentic/gym and agentic/tasks; the agent, the runner and the trainer stay the same.`);
        const kver = String(((settings || {}).project || {}).k8s_version || "1.36").split(".").map(Number);
        if (nitro && (kver[0] < 1 || (kver[0] === 1 && kver[1] < 36))) warnings.push(`Agentic RL: Nitro Sandboxes need Kubernetes 1.36 or later; this project asks for ${((settings || {}).project || {}).k8s_version}. Set Kubernetes to 1.36 in the project settings.`);
        if (box && /gVisor|Firecracker/.test(P(box, "isolation"))) warnings.push("Agentic RL: EKS Auto Mode nodes cannot run gVisor or your own Firecracker, so each try runs in a Nitro Sandbox instead, the microVM isolation built into Auto Mode.");
      }
      if (rw.includes("llm_judge_reward") || (s.rewards || []).some(r => r.type_id === "custom_scorer" && (r.params || {}).calls_bedrock)) {
        if (!nodes.some(n => n.id === "judge")) nodes.push({ id: "judge", kind: "external", label: "Judge model", sub: "Amazon Bedrock", group: "external" });
        links.push({ from: wid, to: "judge", label: "asks the judge model to score each answer", kind: "data",
          why: "This reward needs a judgment no program can make, so a model on Amazon Bedrock reads each answer and gives it a score.", used: "For every answer, every training step." });
      }
      variantsOf(s, warnings).forEach(vr => {
        files[`k8s/${10 + stage}-stage${stage}-2-train-${slug(s.method)}${vr.tag}.yaml`] = isRay ? rayJobYaml(stage, s, name, perNode, nodeCount, g.family)
          : jobYaml(stage, s, name, perNode, nodeCount, g.family, vllmServer, recipe, vr);
      });
      if (s.sweep && recipe.stages.some(o => o !== s && o.model.fromStage && o.model.id === s.output_dir))
        warnings.push(`${s.name}: a later stage starts from this stage's model, but a Pareto Sweep makes one model per weight. Put the sweep on the last trainer.`);
      if (isRay && s.framework === "OpenRLHF") warnings.push(`${s.name}: the RayJob runs a placeholder entrypoint. Replace it with your OpenRLHF launch command (see training-plan.json).`);
      if (isRay && s.framework === "veRL") warnings.push(`${s.name}: the RayJob runs a placeholder entrypoint. Replace it with your veRL launch command and the settings in training-plan.json.`);
    });
    if (!recipe.stages.length) warnings.push("There is no trainer on the canvas, so there is no training workload.");
    // Separate pipelines on one canvas: every trainer still becomes a stage, run one after another.
    { const parent = {}; const f = (x) => { while (parent[x] !== undefined && parent[x] !== x) x = parent[x]; return x; };
      graph.nodes.forEach(n => { parent[n.id] = n.id; });
      (graph.edges || []).forEach(e => { const r1 = f(e.source.node), r2 = f(e.target.node); if (r1 !== r2) parent[r1] = r2; });
      const groups = {}; recipe.stages.forEach((st, i) => { (groups[f(st.node_id)] = groups[f(st.node_id)] || []).push(i + 1); });
      const list = Object.values(groups);
      if (list.length > 1) warnings.push(`This canvas holds ${list.length} pipelines that are not connected: ${list.map(g => (g.length > 1 ? "stages " : "stage ") + g.map(n => `${n} (${recipe.stages[n - 1].name})`).join(", ")).join("; ")}. Each trainer becomes its own GPU job, and the run script runs them one after another. Delete the parts you do not want to deploy, or keep each pipeline on its own canvas.`); }

    // ---- tracker, evaluation, serving
    const tracker = v.nodes.find(n => n.type_id === "experiment_tracker");
    if (tracker) {
      const b = P(tracker, "backend");
      if (b === "Weights & Biases") nodes.push({ id: "tracker", kind: "external", label: "Weights & Biases", sub: "hosted; API key in a Secret", group: "external" });
      else { nodes.push({ id: "tracker", kind: "deployment", label: b, sub: "Deployment + Service · CPU", group: "cpu", say: `A Deployment that keeps one ${b} server running on a CPU machine, so every job sends its training curves to one place you can open in a browser.` }); files["k8s/07-tracker.yaml"] = trackerYaml(b); }
      recipe.stages.forEach((s, i) => links.push({ from: `w${i + 1}`, to: "tracker", label: "sends its training curves (reward, KL, loss)", kind: "metric",
        why: "You watch the curves while the run goes, to stop a run that is going wrong before it spends more GPU hours.", used: "Every few training steps." }));
    }
    // A public gym (WebArena, AgentBench) named in a Gym part: the kit builds its containers and runs them in the namespace.
    const gymNode = v.nodes.find(n => n.type_id === "gym_environment" && cat && cat.seedGyms && cat.seedGyms[P(n, "name")]);
    const gymName = gymNode ? P(gymNode, "name") : "", gymSpec = gymName ? cat.seedGyms[gymName] : null;
    if (gymSpec) {
      // One pod per Deployment, as the kit runs them: a pod per website, or the controller pod and one pod per worker.
      const pods = gymName === "webarena"
        ? gymSpec.sites.map(x => ({ id: `gym-webarena-${x.name}`, label: `WebArena ${x.name} site`, sub: `Deployment + Service · port ${x.port} · CPU`,
            say: `A Deployment that runs the WebArena ${x.name} website from the WebArena team's own image, behind a Service at http://webarena-${x.name}:${x.port}, which is the address the agent's browser opens. The site keeps its data inside its container, so restarting the pod puts it back to the starting state.`,
            containers: [{ name: `${x.name} website`, sub: `${x.image}, port ${x.container_port}` }] }))
        : [{ id: "gym-agentbench-controller", label: "AgentBench controller", sub: `Deployment + Service · port ${gymSpec.controller.port} · CPU`,
            say: `A Deployment that runs the AgentBench controller with Redis beside it in the same pod, behind a Service at http://agentbench-controller:${gymSpec.controller.port}. The controller hands each task to a worker for its environment.`,
            containers: [{ name: "AgentBench controller", sub: "hands out tasks" }, { name: "redis", sub: "the controller's task store" }] },
          ...gymSpec.workers.map(w => ({ id: `gym-agentbench-${w.name}`, label: `AgentBench ${w.name} worker`, sub: "Deployment · CPU",
            say: `A Deployment that runs the ${w.name} task worker. It registers with the controller, runs that environment's tasks and checks each result.`,
            containers: [{ name: `${w.name} worker`, sub: w.task }] }))];
      pods.forEach(pd => nodes.push({ ...pd, kind: "deployment", group: "cpu" }));
      const agentEnd = nodes.some(n => n.id === "sandboxes") ? "sandboxes--c2" : null;   // the agent harness container of each try
      if (agentEnd) (gymName === "webarena" ? pods : pods.slice(0, 1)).forEach(pd => links.push({ from: agentEnd, to: pd.id, label: gymName === "webarena" ? "the agent's browser opens this site" : "the agent asks for tasks and sends its actions", kind: "data",
        why: gymName === "webarena" ? "WebArena tasks are done on real websites, so the agent must reach each site by its address inside the cluster." : "AgentBench runs the environments; the agent only sees the task and the results of its actions.",
        used: "On every turn of every try that uses this gym." }));
      if (gymName === "agentbench") pods.slice(1).forEach(pd => links.push({ from: pd.id, to: "gym-agentbench-controller", label: "registers with the controller and takes its tasks", kind: "control",
        why: "The controller decides which worker runs each task, so workers can be added or restarted without changing the agent.", used: "When the worker starts, and for every task after that." }));
      Object.assign(files, gymKit(gymName, gymSpec));
      warnings.push(`Gym ${gymName}: deploy/gym.sh builds its images into your Amazon ECR and runs it in the cluster (after setup.sh: deploy/gym.sh build, then deploy/gym.sh up). ${gymSpec.not_included} The agent harness still needs tools that drive ${gymName === "webarena" ? "a browser on these sites" : "the AgentBench controller"}; the kit's own agent only talks to the incident gym.`);
    }
    const evals = v.nodes.filter(n => ["benchmark_eval", "win_rate_eval", "safety_eval", "final_checker", "custom_eval"].includes(n.type_id));
    if (evals.length && lastCkpt) {
      nodes.push({ id: "eval", kind: "job", label: "Evaluation", sub: `Job · 1 GPU · ${evals.map(e => v.comp(e).display_name.split(" (")[0]).join(", ")}`, group: "gpu",
        say: `A Kubernetes Job with one pod on one GPU. After training it loads the final model from S3, runs ${evals.map(e => v.comp(e).display_name.split(" (")[0]).join(" and ")} on the held-out prompts, and writes the scores back to S3.`,
        family: (Object.values(pools)[0] || { family: "g6e" }).family, mounts: ["model + code copied from S3"] });
      if (!evals.some(e => e.type_id === "custom_eval")) warnings.push("Evaluation: only Your Evaluation (command) runs for real. The other evaluation parts export a job that prints what to run and stops.");
      links.push({ from: "s3", to: "eval", label: "loads the final model and the held-out prompts", kind: "data",
        why: "The score must come from prompts the model never trained on, and from the model the run actually produced.", used: "Once, after the last training stage has saved its model.", note: DISK_IN });
      links.push({ from: "eval", to: "s3", label: "saves the scores", kind: "data",
        why: "The scores outlive the evaluation pod, and run.sh copies them to your computer from S3.", used: "Once, at the end of the evaluation.", note: DISK_OUT.replace("the model folder (without the intermediate checkpoint folders) to runs/<stage>/model, and the log and run details to runs/<stage>/out", "the scores, the log and the run details") });
      // one evaluation job per Pareto Sweep run when the evaluated stage was swept
      const swept = recipe.stages.find(st => st.sweep && recipe.evals.some(e => e.type_id === "custom_eval" && (e.model || recipe.stages[recipe.stages.length - 1].output_dir) === st.output_dir));
      (swept ? variantsOf(swept, []) : [{ tag: "" }]).forEach(vr => { files[`k8s/90-evaluation${vr.tag}.yaml`] = evalYaml(recipe, Object.values(pools)[0] || { family: "g6e" }, v, P, vr.tag); });
    }
    const serve = v.nodes.find(n => n.type_id === "serve_policy");
    if (serve && lastCkpt) {
      const replicas = Number(P(serve, "replicas")) || 1;
      nodes.push({ id: "serve", kind: "deployment", label: `Serving (${P(serve, "engine")})`, sub: `Deployment + Service · ${replicas} replica${replicas > 1 ? "s" : ""} · 1 GPU each`, group: "gpu",
        say: `A Deployment that keeps ${replicas} pod${replicas > 1 ? "s" : ""} running ${P(serve, "engine")}, each on one GPU, behind a Service that gives ${replicas > 1 ? "them" : "it"} one address. The pods are spread across Availability Zones, so losing one zone does not stop the model from answering.`,
        family: (Object.values(pools)[0] || { family: "g6e" }).family, placement: ["topologySpread: across zones"], mounts: ["model copied from S3 at start"] });
      links.push({ from: "s3", to: "serve", label: "loads the final model to answer requests", kind: "data",
        why: "Serving runs the model the training produced, read from S3 so serving never depends on a training pod.", used: "Each time a serving pod starts." });
      files["k8s/95-serving.yaml"] = serveYaml(recipe, P(serve, "engine"), replicas, Object.values(pools)[0] || { family: "g6e" });
    }
    if (!pools.g6e && (evals.length || serve) && !Object.keys(pools).length) pools.g6e = { family: "g6e", gpus: 1, nodes: 1, type: "L40S 48GB" };

    const totalGpus = Object.values(pools).reduce((a, p) => a + p.gpus * Math.max(1, p.nodes), 0) + (evals.length ? 1 : 0) + (serve ? Number(P(serve, "replicas")) || 1 : 0);
    files["k8s/00-namespace-access.yaml"] = namespaceYaml(totalGpus, agentic ? agentic.max_parallel + 30 : 50);
    files["k8s/01-secrets.yaml"] = secretsYaml(!!tracker && P(tracker, "backend") === "Weights & Biases");
    files["k8s/02-settings.yaml"] = settingsYaml(recipe);
    files["k8s/03-node-pools.yaml"] = nodepoolsYaml(Object.values(pools));
    files["k8s/04-network-policies.yaml"] = netpolYaml(nodes.some(n => n.id === "sandbox"));
    files["k8s/05-training-script.yaml"] = scriptConfigMap(R.trlScript(recipe));
    const objects = diagramObjects(nodes, Object.values(pools), recipe, { usesHub, tracker: tracker && P(tracker, "backend"), ray: !nodes.some(n => n.id === "sandboxes") && recipe.stages.some(s => s.framework === "veRL" || s.framework === "OpenRLHF"), sandbox: nodes.some(n => n.id === "sandbox"), agentic: nodes.some(n => n.id === "sandboxes"), cluster: ((settings || {}).project || {}).cluster || "rl-canvas" });
    files["k8s/Dockerfile"] = dockerfile((recipe.stages.find(st => st.framework === "TRL" && st.framework_version) || {}).framework_version);
    if (agentic) {
      // The trainer is the kit's own agentic GRPO Job (one GPU), not a veRL RayJob.
      for (let k = warnings.length - 1; k >= 0; k--) if (/RayJob runs a placeholder/.test(warnings[k])) warnings.splice(k, 1);
      nodes.filter(n => /^w\d+$/.test(n.id)).forEach(n => { n.kind = "job"; n.sub = "Job, 1 pod · agentic GRPO trainer (LoRA) · 1 GPU";
        n.say = "A Kubernetes Job: one pod on its own GPU machine that runs the agentic GRPO trainer. Each step it puts the tries on the queue, waits for the scored tries in S3, and updates the LoRA adapter. It never shares a machine with the vLLM server the agents call.";
        n.heading = "One training process on one GPU:";
        n.inside = [{ t: `policy: ${agentic.model} + a LoRA adapter (trainable)` },
          { t: "no answer-writing engine here", note: "the agents call the vLLM server pod on the other GPU machine" },
          { t: "each step: publish the adapter, queue the tries, wait for the scored trials, one GRPO update" },
          ...(agentic.reward.rules.enabled ? [{ t: "asks the Judge model to check each run against the rules (CAI)" }] : [])];
        n.mounts = ["ConfigMap agentic-trainer at /cfg: trainer.py, agentic.json, the task list", "adapters and scored trials go through Amazon S3", "tries go out through Amazon SQS queue"];
        n.noScript = true; n.placement = (n.placement || []).filter(x => !/Ray/.test(x));
        n.code = [["agentic/trainer/trainer.py", "the agentic GRPO trainer", 'The GRPO loop for whole agent runs. Each step it publishes the current LoRA adapter, puts 8 tasks x 8 tries on the queue, waits for the scored trials in S3, turns every run into one score (outcome + 0.3 x step points + shaping - 0.5 x broken rules, each objective a discounted sum over the turns), compares each try with the other tries of its task, and takes one gradient step on the tokens the model wrote. It runs the held-out tasks before and after training.'], ["agentic/agentic.json", "its settings, from your parts", 'The settings the canvas read from your parts: the model, steps, tries per task, turn limit, the reward weights, the shaping terms, the rules and the judges. trainer.py reads this file; change a part on the canvas and download again to change it.'],
          ["agentic/k8s/trainer-job.yaml", "the Job that runs it", "A Kubernetes Job on its own GPU machine, never next to the vLLM server. It installs transformers, peft and boto3 in the PyTorch image, runs trainer.py with the files from the ConfigMap agentic-trainer, and copies its log to S3."]]; });
      // The agent's tries replace single answers: the trainer, the sandboxes and the vLLM server come from the agentic kit.
      Object.keys(files).filter(f => /^k8s\/(1\d-stage|05-training-script|Dockerfile)/.test(f)).forEach(f => delete files[f]);
      Object.entries((cat && cat.agentKit) || {}).forEach(([f, txt]) => { files[f] = txt; });
      files["agentic/agentic.json"] = JSON.stringify(agentic, null, 1) + "\n";
      if (!(cat && cat.agentKit)) warnings.push("Agentic RL: the agentic kit files could not be loaded; reload the page.");
    }
    Object.assign(files, deployKit(recipe, Object.values(pools), !agentic && !!(evals.length && lastCkpt && evals.some(e => e.type_id === "custom_eval")), !agentic && !!(serve && lastCkpt), settings, agentic));
    if (gymSpec && files["deploy/common.sh"]) files["deploy/common.sh"] = files["deploy/common.sh"].replace(/^IMAGES="([^"]*)"$/m, (m0, x) => `IMAGES="${x} ${gymRepos(gymName, gymSpec).join(" ")}"   # the gym's images are deleted by teardown.sh too`);
    files["k8s/README.md"] = readme(Object.keys(files).filter(f => f.startsWith("k8s/")).sort(), warnings);
    const ordered = Object.fromEntries(Object.keys(files).sort().map(k => [k, files[k]]));
    const minVcpu = { g6: 4, g5: 4, g6e: 8, p4de: 96, p5: 192, p5e: 192 };
    const needVcpu = Math.max(0, ...Object.values(pools).map(p => (minVcpu[p.family] || 8) * Math.max(1, p.gpus) * Math.max(1, p.nodes)));
    const judges = [...new Set([...v.nodes.filter(n => n.type_id === "llm_judge_reward").map(n => P(n, "judge")),
      ...Object.values(recipe.env || {}).filter(x => /^(us|eu|apac|global)\.[a-z]|^anthropic\.|^amazon\./.test(String(x)))].filter(Boolean))];
    const baseModels = [...new Set(v.nodes.filter(n => n.type_id === "base_model" || n.type_id === "teacher_model").map(n => P(n, "model_id")).filter(Boolean))];
    const datasets = v.nodes.filter(n => (v.comp(n).params || []).some(p => p.key === "dataset")).map(n => ({ node_id: n.id, part: v.comp(n).display_name, path: P(n, "dataset") }));
    return { nodes, links, files: ordered, warnings, advice, pools: Object.values(pools), stages: recipe.stages.length, region: (settings.account || {}).region || "us-west-2",
      needs: { vcpu: needVcpu, judges, baseModels, datasets, project: recipe.project, bedrock: recipe.bedrock }, ...objects };
  }

  // ---------------------------------------------------------------- best-practice review
  // Rules of thumb for how to split a training stage across pods. Each says why, and
  // gives an "apply" change when the canvas can make it by itself. Model sizes come from
  // the Base Model's "Size (billions of parameters)".
  function adviseStage(c) {
    const { stage, s, t, slots, rollout, vllmServer, gpuCount, lora, rw, isRay, v, P } = c;
    const out = [], m = s.method, online = ["grpo", "rloo", "online_dpo", "ppo", "reinforce_pp"].includes(m);
    const trlVllm = ["grpo", "rloo", "online_dpo"].includes(m);  // TRL's vLLM integration covers these trainers only
    let base = null; { let n = v.inEdges(t.id, "in_model")[0], g = 0; while (n && g++ < 20) { const x = v.byId[n.source.node]; if (!x) break; if (x.type_id === "base_model") { base = x; break; } n = v.inEdges(x.id, "in_model")[0]; } }
    const size = base ? Number(P(base, "size_b")) || 1 : null;
    const tag = `Stage ${stage} (${s.name})`;
    if (trlVllm && rollout && rollout.engine !== "vLLM" && !isRay)
      out.push({ stage, level: "change", title: `${tag}: generate with vLLM`, why: "Online RL spends most of its time writing answers. With HF generate the policy writes them itself, one batch at a time; vLLM batches and caches far better. TRL supports vLLM for GRPO, RLOO and Online DPO.",
        action: { kind: "slot", node: t.id, ref: "rollout", params: { engine: "vLLM", vllm_mode: gpuCount >= 4 ? "server" : "colocate" } }, label: gpuCount >= 4 ? "Use vLLM in server mode" : "Use vLLM (colocate)" });
    if (trlVllm && rollout && rollout.engine === "vLLM" && !vllmServer && gpuCount >= 4 && !isRay)
      out.push({ stage, level: "change", title: `${tag}: give generation its own GPUs`, why: `With ${gpuCount} GPUs, run vLLM as a separate server on some of them and train on the rest. TRL's docs: server mode suits dedicated inference GPUs; colocate shares memory with training and can contend for it. The diagram then shows two pods.`,
        action: { kind: "slot", node: t.id, ref: "rollout", params: { vllm_mode: "server" } }, label: "Switch to vLLM server mode" });
    if (trlVllm && rollout && rollout.engine === "vLLM" && !vllmServer && gpuCount < 4)
      out.push({ stage, level: "ok", title: `${tag}: keep generation in the training pod`, why: `With ${gpuCount} GPU${gpuCount > 1 ? "s" : ""} there is no GPU to spare for a separate vLLM server; colocate mode (TRL's default) uses the same GPUs for both. Revisit at 4 or more GPUs.` });
    if (slots.ref && slots.ref.active && !lora && ["dpo", "ipo", "kto"].includes(m) && slots.ref.type_id === "reference_model")
      out.push({ stage, level: "change", title: `${tag}: precompute the reference`, why: "Offline preference methods need the reference model only to score the fixed dataset. Scoring it once before training frees the memory of a whole second model for the run (TRL: precompute_ref_log_probs).",
        action: { kind: "slot", node: t.id, ref: "ref", type_id: "ref_precomputed" }, label: "Use precomputed reference log-probs" });
    if (slots.ref && slots.ref.active && !lora && online && size && size >= 7)
      out.push({ stage, level: "consider", title: `${tag}: avoid a second ${size}B copy`, why: `The KL term keeps a frozen ${size}B reference in memory next to the policy. Training through a LoRA adapter makes the reference free (adapter off). For GRPO, beta 0 (TRL's default) drops it entirely.` });
    if ((rw.includes("reward_model_pretrained") || rw.includes("__stage_rm")) && online)
      out.push({ stage, level: "consider", title: `${tag}: serve the reward model on its own`, why: "A learned reward model only scores answers. Running it as its own inference Deployment (one GPU, more replicas when scoring is slow) keeps training GPUs for the policy, and the same server can be reused for Best-of-N and evaluation. In TRL this needs a reward function that calls the server over HTTP." });
    if (rw.includes("llm_judge_reward"))
      out.push({ stage, level: "ok", title: `${tag}: the judge is already outside the pod`, why: "An LLM judge is an API call (Amazon Bedrock or a vLLM Deployment), so it never uses the training GPUs." });
    if (m === "ppo" && !isRay && !((size && size >= 7) || gpuCount >= 8))
      out.push({ stage, level: "consider", title: `${tag}: generation is the slow part`, why: "TRL's PPO generates with the policy itself; its vLLM integration covers GRPO, RLOO and Online DPO only. For faster PPO rollouts, OpenRLHF and veRL run PPO with vLLM generation on separate GPUs." });
    if (m === "ppo" && !isRay && ((size && size >= 7) || gpuCount >= 8))
      out.push({ stage, level: "consider", title: `${tag}: run PPO on a Ray framework`, why: `PPO holds four models: policy, reference, critic and reward model. ${size ? `At ${size}B` : "At this scale"} that is usually too much for one process; OpenRLHF and veRL place each on its own GPU group (separate Ray worker pods). Change the framework icon on the trainer's add-ons to OpenRLHF or veRL.` });
    if (gpuCount > 8 && !isRay && !v.inEdges(t.id, "in_addons").some(e => v.byId[e.source.node] && v.byId[e.source.node].type_id === "deepspeed_zero"))
      out.push({ stage, level: "consider", title: `${tag}: shard across nodes`, why: `${gpuCount} GPUs means several nodes. Add DeepSpeed ZeRO / FSDP to the trainer so weights, gradients and optimizer state are split instead of copied on every GPU.` });
    if (!out.length) out.push({ stage, level: "ok", title: `${tag}: one pod is the right shape`, why: "Everything this stage needs fits in one training process, and splitting it would only add network hops." });
    return out;
  }
  // ---------------------------------------------------------------- diagram objects
  // Everything the architecture diagram draws besides the workloads: AWS services,
  // The agentic RL kit's settings, read from the parts on the canvas (trainer/trainer.py reads them).
  function agenticConfig(v, P, up, t, runner, harness, box, gym, s, S) {
    const find = (type) => v.nodes.find(n => n.type_id === type);
    const tasks = up(t.id, "in_prompts").find(n => n.type_id === "task_set") || find("task_set");
    const steps = find("step_reward"), shaping = find("reward_shaping"), rules = find("agent_constitution"), traj = find("trajectory_reward"), ev = find("agent_eval");
    const weights = { success: 1, steps: 0.3, shaping: 1, rules: 1 };
    if (traj) String(P(traj, "weights") || "").split(",").forEach(x => { const m = x.trim().match(/^(\w+)\s+([-0-9.]+)$/); if (m && m[1] in weights) weights[m[1]] = Number(m[2]); });
    if (!steps) weights.steps = 0;
    if (!shaping) weights.shaping = 0;
    // One training step trains on (answers per micro-batch x accumulation steps) tries, which is that number
    // divided by the group size in tasks: 32 / 8 = 4 tasks x 8 tries in the saved recipes.
    const G = Number(P(runner, "tries_per_task")) || 8;
    const batch = Number(P(t, "per_device_train_batch_size")) || 32, accum = Number(P(t, "gradient_accumulation_steps")) || 1;
    const train = tasks ? Number(P(tasks, "train")) : 64, tasksPerStep = Math.max(1, Math.round(batch * accum / G));
    const lora = up(t.id, "in_model").find(n => n.type_id === "lora_adapter");
    const base = v.nodes.find(n => n.type_id === "base_model");
    const epochs = Number(P(t, "epochs")) || 1;
    return {
      model: (s.model && s.model.id) || "Qwen/Qwen2.5-7B-Instruct",
      steps: Math.max(1, Math.round(train * epochs / tasksPerStep)), tasks_per_step: tasksPerStep,
      group_size: G,
      train_tasks: train, held_out_tasks: tasks ? Number(P(tasks, "held_out")) : 40,
      lr: Number(P(t, "learning_rate")) || 3e-5, beta: Number(P(t, "beta")) || 0, temperature: Number(P(t, "temperature")) || 1,
      eval_trials: ev ? Number(P(ev, "tries")) : 2, eval_judge: ev ? P(ev, "judge") : "us.anthropic.claude-sonnet-5-5",
      lora: lora ? { r: Number(P(lora, "r")), alpha: Number(P(lora, "alpha")), dropout: Number(P(lora, "dropout")), target_modules: String(P(lora, "target_modules")) } : null,
      dtype: base ? P(base, "dtype") : "bfloat16",
      epsilon: Number(P(t, "epsilon") ?? 0.2), num_iterations: Number(P(t, "num_iterations") || 1), loss_type: P(t, "loss_type") || "dapo",
      max_grad_norm: Number(P(t, "max_grad_norm") ?? 1.0), gradient_checkpointing: P(t, "gradient_checkpointing") !== false,
      optimizer_step_tries: batch * accum,
      top_p: Number(S(t, "rollout", "top_p") ?? 1.0),
      vllm: { gpu_memory_utilization: Number(S(t, "rollout", "gpu_memory_utilization") ?? 0.85), max_model_len: Number(S(t, "rollout", "max_model_len") ?? 16384),
              dtype: (S(t, "rollout", "dtype") || "auto") === "float16" ? "half" : (S(t, "rollout", "dtype") || "auto"),
              // vLLM only accepts these LoRA ranks; the smallest one that holds the adapter's rank
              max_lora_rank: [8, 16, 32, 64, 128, 256, 320, 512].find(x => x >= (lora ? Number(P(lora, "r")) : 16)) || 512 },
      mask_tool_tokens: harness ? P(harness, "mask_tool_tokens") !== false : true, context: harness ? P(harness, "context") : "keep all turns",
      max_turns: harness ? Number(P(harness, "max_turns")) : 10,
      max_tokens: harness && P(harness, "max_tokens") != null ? Number(P(harness, "max_tokens")) : 512,
      max_calls: gym && P(gym, "max_calls") != null ? Number(P(gym, "max_calls")) : 14, max_parallel: box ? Number(P(box, "max_parallel")) : 64,
      trial_timeout_s: box ? Number(P(box, "timeout_s")) : 300, runtime_class: box && P(box, "isolation") === "plain container" ? "" : "isolated-sandbox", trial_cpu: box ? Number(P(box, "cpu")) : 0.5, wait_seconds: 1500,
      reward: {
        weights, aggregate: traj ? P(traj, "aggregate") : "discounted sum", gamma: traj ? Number(P(traj, "gamma")) : 0.95,
        gate_on_success: traj ? !!P(traj, "gate_on_success") : false,
        normalize: traj ? P(traj, "normalize") : "z-score per group",
        shaping: { per_call: shaping ? Number(P(shaping, "per_call")) : 0, invalid_call: shaping ? Number(P(shaping, "invalid_call")) : 0,
          gamma: shaping ? Number(P(shaping, "gamma")) : 1, potential_based: shaping ? P(shaping, "potential_based") !== false : false },
        rules: { enabled: !!rules, text: rules ? P(rules, "rules") : "", judge: rules ? P(rules, "judge") : "", on_break: rules ? P(rules, "on_break") : "", penalty: rules ? Number(P(rules, "penalty")) : 0 },
      },
    };
  }
  // cluster add-ons, the namespace's configuration objects, node pools, and how they connect.
  // How a pod's files get from S3 to its disk and back: S3 is never mounted. Said on every line that copies.
  const DISK_IN = "S3 is not mounted as a disk. The pod has a scratch folder, /work, on its machine's own disk (a Kubernetes emptyDir volume of up to 150 GiB that is deleted with the pod). The pod's first commands copy into it with the AWS CLI: your Project Code as s3://<bucket>/code/<version>.tgz, unpacked in /work, and the models of earlier stages. The copy uses the pod's short-lived credentials and the bucket permission.";
  const DISK_OUT = "The pod's last commands copy its results from /work back to S3 with the AWS CLI: the model folder (without the intermediate checkpoint folders) to runs/<stage>/model, and the log and run details to runs/<stage>/out. Anything left in /work is deleted with the pod.";
  function diagramObjects(nodes, pools, recipe, o) {
    const role = `rl-canvas-pods-${o.cluster || "rl-canvas"}`;   // the IAM role setup.sh creates for the pods
    const aws = [{ id: "s3", icon: "aws/Arch_Amazon-Simple-Storage-Service_48.svg", label: "Amazon S3", sub: "YOUR_BUCKET: data, checkpoints" },
      { id: "iam", icon: "aws/Res_AWS-Identity-Access-Management_Role_48.svg", label: "IAM role", sub: `${role}: ${recipe.bedrock ? "S3 bucket + Bedrock invoke, for the pods" : "S3 bucket read/write, for the pods"}` },
      { id: "ecr", icon: "aws/Arch_Amazon-Elastic-Container-Registry_48.svg", label: "Amazon ECR", sub: "trainer image, built by CodeBuild" }];
    const external = [];
    if (o.usesHub) external.push({ id: "hub", label: "Hugging Face Hub", sub: "base models, datasets", mono: "HF" });
    if (o.tracker === "Weights & Biases") external.push({ id: "tracker", label: "Weights & Biases", sub: "run metrics", mono: "W&B" });
    if (nodes.some(n => n.id === "judge")) aws.push({ id: "judge", icon: "aws/Arch_Amazon-Bedrock_48.svg", label: "Judge model", sub: "Amazon Bedrock (Converse API)" });
    const addons = [{ id: "karpenter", label: "EKS Auto Mode", sub: "launches and removes nodes (managed Karpenter)", mono: "K" },
      { id: "nvidia", label: "NVIDIA device plugin", sub: "built into Auto Mode nodes", mono: "NV" },
      { id: "podid", label: "Pod Identity agent", sub: "built into Auto Mode; gives pods the IAM role", mono: "ID" }];
    if (o.ray) addons.push({ id: "kuberay", label: "KubeRay operator", sub: "runs RayJobs", mono: "Ray" });
    if (o.sandbox || o.agentic) addons.push({ id: "nitro", label: "Nitro Sandbox runtime", sub: "built into Auto Mode: a microVM per sandboxed pod", mono: "NS" });
    if (o.agentic) {
      addons.push({ id: "keda", label: "KEDA", sub: "scales the agent sandboxes on queue length", mono: "KEDA" });
      aws.push({ id: "sqs", label: "Amazon SQS queue", sub: "rl-canvas-trials: one message per try", mono: "SQS" });
    }
    const config = [{ id: "sa", icon: "k8s/sa.svg", label: "rl-trainer", sub: `ServiceAccount: every pod of the run runs as it; linked to the IAM role ${role}` },
      { id: "secret", icon: "k8s/secret.svg", label: "rl-canvas-tokens", sub: "Secret: HF_TOKEN" },
      { id: "cm", icon: "k8s/cm.svg", label: "rl-canvas-script", sub: "ConfigMap: train_trl.py" },
      { id: "pvc", icon: "k8s/cm.svg", label: "rl-canvas-settings", sub: "ConfigMap: bucket, region, code version, your settings" },
      { id: "netpol", icon: "k8s/netpol.svg", label: "network rules", sub: o.agentic ? "same-namespace only; agent sandboxes reach only the vLLM server" : o.sandbox ? "same-namespace only; sandbox no egress" : "same-namespace only" },
      { id: "quota", icon: "k8s/quota.svg", label: "rl-canvas-quota", sub: "ResourceQuota: GPU ceiling" }];
    const poolList = pools.map(p => ({ id: "pool-" + p.family, family: p.family, label: `NodePool gpu-${p.family}`, gpu: true,
      sub: `${p.type} · up to ${p.gpus} GPU per node${p.nodes > 1 ? ` · ${p.nodes} nodes` : ""}`, taint: "taint nvidia.com/gpu: NoSchedule" }));
    if (nodes.some(n => n.group === "cpu")) poolList.push({ id: "pool-cpu", family: "cpu", label: "NodePool general-purpose", sub: "built into Auto Mode · CPU instances", taint: "no taint" });
    // How a pod gets AWS permissions: its service account is linked to the IAM role, the Pod Identity
    // agent on its machine hands it temporary credentials for that role, and the role allows each service.
    const infraLinks = [
      { from: "sa", to: "podid", label: `Pod Identity association: the ServiceAccount rl-trainer (namespace ${NS}) is linked to the IAM role ${role}`, kind: "security",
        where: { file: "deploy/setup.sh", find: "create-pod-identity-association", say: "the association (the step that makes it, in deploy/setup.sh)" },
        why: "The pods must read and write S3 (and the queue or Bedrock when the design uses them) without an access key stored in the cluster. The association tells EKS which IAM role pods running as this ServiceAccount may use, so the permission belongs to the ServiceAccount and every pod of the run gets the same role.",
        note: `This link is an EKS setting, not a Kubernetes object, so no YAML file holds it. deploy/setup.sh makes it with "aws eks create-pod-identity-association --namespace ${NS} --service-account rl-trainer --role-arn ...role/${role}". The ServiceAccount itself is in k8s/00-namespace-access.yaml.` },
      { from: "podid", to: "iam", label: `gives each pod that runs as rl-trainer short-lived credentials for the IAM role ${role}`, kind: "security",
        why: "Short-lived credentials renew on their own, so no long-lived key exists that could leak. Pod Identity is built into EKS Auto Mode, so the kit needs no OIDC provider or extra add-on.",
        note: `The Pod Identity agent runs on every machine. When a pod running as rl-trainer calls AWS, the agent asks EKS for credentials of ${role} and hands them to the pod. They expire and are renewed on their own, so no access key is stored anywhere.` },
      { from: "iam", to: "s3", label: "grants the pods read and write on the run's bucket", kind: "security", permission: true,
        where: { file: "deploy/setup.sh", find: "--policy-name pods", say: "the role's policy (the step that writes it, in deploy/setup.sh)" },
        why: "Every job copies its code, data and model from S3 and writes its results back, so a pod or a machine can disappear without losing work. The role allows only this run's bucket." },
      ...(o.agentic ? [{ from: "iam", to: "sqs", label: "grants the pods taking and deleting messages on the run's queue", kind: "security", permission: true,
        where: { file: "deploy/setup.sh", find: "--policy-name trials", say: "the queue permission (the step that adds it, in deploy/setup.sh)" },
        why: "Each agent try is one queue message. A pod deletes its message only after the try is saved, so a try whose pod dies comes back and another pod runs it. The role allows only this run's queue." }] : []),
      ...(nodes.some(n => n.id === "judge") ? [{ from: "iam", to: "judge", label: "grants the pods calling the judge model", kind: "security", permission: true,
        where: { file: "deploy/setup.sh", find: "bedrock:InvokeModel", say: "the Bedrock permission (in deploy/setup.sh)" },
        why: "Part of the reward is a judge model's verdict. Calling it on Amazon Bedrock means no second GPU server has to run for the judge." }] : []),
      { from: "karpenter", to: "pools", label: "launches nodes for waiting pods", kind: "control",
        why: "GPU machines cost money only while a job needs them. Auto Mode starts a machine when a GPU pod is waiting and removes it when it is empty." },
      { from: "ecr", to: "pools", label: "image pull", kind: "data",
        why: "The images are built into your own account's registry, in the same Region as the cluster, so machines pull them quickly and without Docker Hub's limits." },
      { from: "cm", to: "workloads", label: "mounted at /app", kind: "config",
        why: "The training script travels as a ConfigMap, so changing the script needs no new image build." },
      { from: "secret", to: "workloads", label: "env HF_TOKEN", kind: "security",
        why: "The Hugging Face token is needed to download gated models. A Secret keeps it out of the images, the logs and the settings ConfigMap." },
      { from: "pvc", to: "workloads", label: "environment variables", kind: "config",
        why: "Bucket, Region and your settings live in one place that every job reads, so no job file has them written in." },
      { from: "s3", to: "workloads", label: "code, data, models in; results out", kind: "data",
        why: "S3 is the only thing that outlives the pods: each job starts by copying its inputs from it and ends by copying its outputs to it, so a stopped run can resume." },
    ];
    return { aws, external, addons, config, poolList, infraLinks };
  }
  // ---------------------------------------------------------------- manifests
  const header = (what) => `# ${what}\n# Generated by RL Post-Training Canvas. A starting point: review before applying.\n`;
  function namespaceYaml(gpus, pods) {
    return header("Namespace, the service account the pods use to reach S3, and a GPU quota") + `apiVersion: v1
kind: Namespace
metadata:
  name: ${NS}
---
# deploy/setup.sh links this service account to an IAM role with EKS Pod Identity,
# so the pods can read and write the bucket (and call Bedrock when a component needs it).
apiVersion: v1
kind: ServiceAccount
metadata:
  name: rl-trainer
  namespace: ${NS}
---
# A ceiling on what this namespace may request, so a mistake cannot start 100 GPUs.
apiVersion: v1
kind: ResourceQuota
metadata:
  name: rl-canvas-quota
  namespace: ${NS}
spec:
  hard:
    requests.nvidia.com/gpu: "${Math.max(1, gpus)}"
    pods: "${pods || 50}"
`;
  }
  function secretsYaml(wandb) {
    return header("Tokens the pods read as environment variables. Fill in, or create with kubectl and do not commit real values.") + `# kubectl -n ${NS} create secret generic rl-canvas-tokens --from-literal=HF_TOKEN=... ${wandb ? "--from-literal=WANDB_API_KEY=..." : ""}
apiVersion: v1
kind: Secret
metadata:
  name: rl-canvas-tokens
  namespace: ${NS}
type: Opaque
stringData:
  HF_TOKEN: "REPLACE_ME"${wandb ? `
  WANDB_API_KEY: "REPLACE_ME"` : ""}
`;
  }
  function netpolYaml(sandbox) {
    let y = header("Network rules: only pods in this namespace may talk to each other") + `apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: same-namespace-only
  namespace: ${NS}
spec:
  podSelector: {}
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector: {}
`;
    if (sandbox) y += `---
# The code sandbox runs model-written code: it may receive requests but send nothing out.
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: sandbox-no-egress
  namespace: ${NS}
spec:
  podSelector:
    matchLabels: { app: code-sandbox }
  policyTypes: [Egress]
  egress: []
`;
    return y;
  }
  function settingsYaml(recipe) {
    const own = Object.entries(recipe.env || {}).map(([k, val]) => `  ${k}: ${JSON.stringify(String(val))}`).join("\n");
    const pp = recipe.project ? `/work/${String(recipe.project.python_path || ".").replace(/^\.\/?/, "").replace(/\/$/, "")}`.replace(/\/$/, "") : "/work";
    return header("Settings every job reads as environment variables. deploy/run.sh fills in the YOUR_ values.") + `apiVersion: v1
kind: ConfigMap
metadata:
  name: rl-canvas-settings
  namespace: ${NS}
data:
  BUCKET: "YOUR_BUCKET"
  AWS_REGION: "YOUR_REGION"
  AWS_DEFAULT_REGION: "YOUR_REGION"
  CODE_TAG: "YOUR_CODE_TAG"          # which upload of your Project Code the jobs unpack ("" = none)
  HF_HOME: /work/.hf                 # model downloads go to the node's own disk
  PYTHONPATH: "${pp}"
  PYTHONUNBUFFERED: "1"
  RLC_METRICS_FILE: /work/out/metrics.jsonl${own ? "\n  # from your parts on the canvas\n" + own : ""}
`;
  }
  function nodepoolsYaml(pools) {
    let y = header("EKS Auto Mode node pools. Auto Mode is managed Karpenter: a GPU node appears when a GPU pod is waiting\n# and is removed 5 minutes after it is empty. deploy/setup.sh creates the rl-canvas-gpu NodeClass\n# (the cluster's default NodeClass with a 200 GiB disk, room for the trainer image and model downloads).");
    pools.forEach(p => {
      y += `apiVersion: karpenter.sh/v1
kind: NodePool
metadata:
  name: gpu-${p.family}
spec:
  template:
    spec:
      nodeClassRef:
        group: eks.amazonaws.com
        kind: NodeClass
        name: rl-canvas-gpu
      requirements:
        - key: eks.amazonaws.com/instance-family
          operator: In
          values: ["${p.family}"]
        - key: eks.amazonaws.com/instance-gpu-count
          operator: In
          values: ["${p.gpus}"]         # exactly the GPUs one pod asks for
        - key: eks.amazonaws.com/instance-size
          operator: In
          values: ${JSON.stringify(p.gpus === 1 ? ["xlarge", "2xlarge"] : ["12xlarge", "16xlarge", "24xlarge", "48xlarge"])}   # the smallest sizes: Auto Mode otherwise may pick a 4x dearer machine with the same GPU
        - key: karpenter.sh/capacity-type
          operator: In
          values: ["on-demand"]
        - key: kubernetes.io/arch
          operator: In
          values: ["amd64"]
      taints:
        - key: nvidia.com/gpu
          effect: NoSchedule
  limits:
    nvidia.com/gpu: ${p.gpus * Math.max(1, p.nodes)}
  disruption:
    consolidationPolicy: WhenEmpty
    consolidateAfter: 5m
---
`;
    });
    return y.replace(/---\n$/, "");
  }
  function podCommon(perNode, family) {
    return `      serviceAccountName: rl-trainer
      enableServiceLinks: false   # otherwise a Service named "vllm" injects VLLM_PORT and breaks vLLM
      nodeSelector:
        eks.amazonaws.com/compute-type: auto
        eks.amazonaws.com/instance-family: ${family}
      tolerations:
        - key: nvidia.com/gpu
          operator: Exists
          effect: NoSchedule
      volumes:
        - name: work
          emptyDir: { sizeLimit: 150Gi }   # code, data, model downloads and outputs, on the node's disk
        - name: script
          configMap:
            name: rl-canvas-script
        - name: shm
          emptyDir:
            medium: Memory
            sizeLimit: 16Gi`;
  }
  // The job's shell program: unpack the code, fetch earlier stages' models, run,
  // then copy the results to S3 even when the run failed, and exit with its code.
  function wrapRun(run, cmd, needs, saves) {
    const L = [
      "set -eo pipefail",
      "mkdir -p /work/out && cd /work",
      'if [ -n "$CODE_TAG" ]; then aws s3 cp "s3://$BUCKET/code/$CODE_TAG.tgz" - --quiet | tar xz; fi',
      ...needs.map(d => `aws s3 cp "s3://$BUCKET/runs/${d}/model" "/work/${d}" --recursive --quiet`),
      `echo "run ${run} code \${CODE_TAG:-none}" > /work/out/run_info.txt`,
      "nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv >> /work/out/run_info.txt 2>/dev/null || true",
      "set +e",
      `( ${cmd} ) 2>&1 | tee /work/out/log.txt`,
      "rc=${PIPESTATUS[0]}",
      'echo "exit $rc" >> /work/out/run_info.txt',
      ...saves.map(d => `[ -d "/work/${d}" ] && aws s3 cp "/work/${d}" "s3://$BUCKET/runs/${d}/model" --recursive --quiet --exclude "checkpoint-*"`),
      `aws s3 cp /work/out "s3://$BUCKET/runs/${run}/out" --recursive --quiet`,
      "exit $rc",
    ];
    return L.map(l => "              " + l).join("\n");
  }
  function container(name, image, gpus, cpu, mem, script, extraEnv) {
    return `        - name: ${name}
          image: ${image}
          workingDir: /work
          command: ["bash", "-c"]
          args:
            - |
${script}
          securityContext:
            allowPrivilegeEscalation: false
          envFrom:
            - configMapRef: { name: rl-canvas-settings }
            - secretRef: { name: rl-canvas-tokens, optional: true }
          env:${extraEnv || ""}
            - name: RLC_RUN
              value: "${name}"
          resources:
            requests: { cpu: "${cpu}", memory: ${mem} }
            limits:
              nvidia.com/gpu: ${gpus}
          volumeMounts:
            - { name: work, mountPath: /work }
            - { name: script, mountPath: /app }
            - { name: shm, mountPath: /dev/shm }`;
  }
  function stageNeeds(recipe, s) {
    return s.model.fromStage ? [s.model.id] : [];
  }
  // One run per Pareto Sweep weight (or a single run without a sweep). The weights are the
  // first objective's share w and an equal split of the rest; for MODPO only w0.
  function variantsOf(s, warnings) {
    if (!s.sweep) return [{ tag: "", weights: null }];
    const k = s.method === "modpo" ? 1 : ((s.rewards || [])[0] && s.rewards[0].type_id === "lagrangian_reward" ? (s.rewards[0].objective || []).length : (s.rewards || []).length);
    if (s.method !== "modpo" && k < 2) { warnings.push(`${s.name}: the Pareto Sweep needs two or more objectives in a Reward Combiner; this trainer has ${k}, so it runs once.`); return [{ tag: "", weights: null }]; }
    const r4 = (x) => Math.round(x * 10000) / 10000;
    return s.sweep.map(w => ({ tag: `-w${String(w).replace(".", "-")}`, w, weights: s.method === "modpo" ? [w] : [r4(w), ...Array(k - 1).fill(r4((1 - w) / (k - 1)))] }));
  }
  function trainContainer(stage, s, perNode, extraEnv, cmd, recipe, vr) {
    const tag = (vr && vr.tag) || "";
    const env = `
            - name: RLC_STAGE
              value: "${stage}"           # train_trl.py runs only this stage${extraEnv}${vr && vr.weights ? `
            - name: RLC_WEIGHTS
              value: '${JSON.stringify(vr.weights)}'   # this run's objective weights (Pareto Sweep)
            - name: RLC_TAG
              value: "${tag}"` : ""}`;
    return container("trainer", TRAIN_IMAGE, perNode, 6 * perNode, `${48 * perNode}Gi`, wrapRun(`stage${stage}${tag}`, cmd, stageNeeds(recipe, s), [s.output_dir + tag]), env);
  }
  function soupJobYaml(stage, s, name) {
    const needs = s.soup.models.filter(x => x.fromStage).map(x => x.id);
    return header(`Stage ${stage}: ${s.name}, a weight average on CPU (no GPU needed)`) + `apiVersion: batch/v1
kind: Job
metadata:
  name: ${name}
  namespace: ${NS}
spec:
  backoffLimit: 0
  ttlSecondsAfterFinished: 86400
  template:
    metadata:
      labels: { app: rl-canvas, stage: "${stage}" }
    spec:
      restartPolicy: Never
      serviceAccountName: rl-trainer
      enableServiceLinks: false
      volumes:
        - name: work
          emptyDir: { sizeLimit: 100Gi }
        - name: script
          configMap:
            name: rl-canvas-script
        - name: shm
          emptyDir: { medium: Memory, sizeLimit: 1Gi }
      containers:
${container("trainer", TRAIN_IMAGE, 0, 4, "32Gi", wrapRun(`stage${stage}`, "python3 /app/train_trl.py", needs, [s.output_dir]), `
            - name: RLC_STAGE
              value: "${stage}"`).replace("\n            limits:\n              nvidia.com/gpu: 0", "")}
`;
  }
  function jobYaml(stage, s, name, perNode, nodeCount, family, vllmServer, recipe, vr) {
    name = name + ((vr && vr.tag) || "");
    const extra = vllmServer ? `
            - name: RLC_VLLM_SERVER
              value: http://vllm-${stage}:8000    # the trainer sets vllm_server_base_url to this` : "";
    if (nodeCount <= 1) {
      return header(`Stage ${stage}: ${s.name}, a Kubernetes Job on ${perNode} GPU(s)`) + `apiVersion: batch/v1
kind: Job
metadata:
  name: ${name}
  namespace: ${NS}
spec:
  backoffLimit: 0
  ttlSecondsAfterFinished: 86400
  template:
    metadata:
      labels: { app: rl-canvas, stage: "${stage}" }
    spec:
      restartPolicy: Never
${podCommon(perNode, family)}
      containers:
${trainContainer(stage, s, perNode, extra, `accelerate launch --num_processes ${perNode} /app/train_trl.py`, recipe, vr)}
`;
    }
    return header(`Stage ${stage}: ${s.name}, ${nodeCount} pods × ${perNode} GPUs with torchrun (Indexed Job + headless Service)`) + `apiVersion: v1
kind: Service
metadata:
  name: ${name}
  namespace: ${NS}
spec:
  clusterIP: None
  selector:
    job-name: ${name}
---
apiVersion: batch/v1
kind: Job
metadata:
  name: ${name}
  namespace: ${NS}
spec:
  completionMode: Indexed
  completions: ${nodeCount}
  parallelism: ${nodeCount}
  backoffLimit: 0
  ttlSecondsAfterFinished: 86400
  template:
    spec:
      subdomain: ${name}
      restartPolicy: Never
      affinity:
        podAntiAffinity:          # one training pod per GPU node
          requiredDuringSchedulingIgnoredDuringExecution:
            - labelSelector:
                matchLabels: { job-name: ${name} }
              topologyKey: kubernetes.io/hostname
${podCommon(perNode, family)}
      containers:
${trainContainer(stage, s, perNode, extra, `torchrun --nnodes ${nodeCount} --nproc_per_node ${perNode} --node_rank $JOB_COMPLETION_INDEX --master_addr ${name}-0.${name} --master_port 29500 /app/train_trl.py`, recipe, vr)}
`;
  }
  function rayJobYaml(stage, s, name, perNode, nodeCount, family) {
    return header(`Stage ${stage}: ${s.name} on ${s.framework}, a KubeRay RayJob (needs the KubeRay operator)`) + `apiVersion: ray.io/v1
kind: RayJob
metadata:
  name: ${name}
  namespace: ${NS}
spec:
  entrypoint: >-
    echo "Replace with the ${s.framework} launch command for ${s.method}; settings are in training-plan.json" && exit 1
  shutdownAfterJobFinishes: true
  ttlSecondsAfterFinished: 600
  rayClusterSpec:
    headGroupSpec:
      rayStartParams: {}
      template:
        spec:
          serviceAccountName: rl-trainer
          enableServiceLinks: false
          containers:
            - name: ray-head
              image: ${TRAIN_IMAGE}
              envFrom: [{ configMapRef: { name: rl-canvas-settings } }]
              resources:
                limits: { cpu: "8", memory: 32Gi }
              volumeMounts:
                - { name: work, mountPath: /work }
          volumes:
            - name: work
              emptyDir: { sizeLimit: 100Gi }
    workerGroupSpecs:
      - groupName: gpu
        replicas: ${nodeCount}
        minReplicas: ${nodeCount}
        maxReplicas: ${nodeCount}
        rayStartParams: {}
        template:
          spec:
            serviceAccountName: rl-trainer
            enableServiceLinks: false
            nodeSelector:
              eks.amazonaws.com/compute-type: auto
              eks.amazonaws.com/instance-family: ${family}
            tolerations:
              - key: nvidia.com/gpu
                operator: Exists
                effect: NoSchedule
            containers:
              - name: ray-worker
                image: ${TRAIN_IMAGE}
                envFrom: [{ configMapRef: { name: rl-canvas-settings } }]
                resources:
                  limits:
                    nvidia.com/gpu: ${perNode}
                volumeMounts:
                  - { name: work, mountPath: /work }
            volumes:
              - name: work
                emptyDir: { sizeLimit: 150Gi }
`;
  }
  function vllmYaml(stage, s, perNode, family, trainJob) {
    const local = s.model.fromStage ? `/work/${s.model.id}` : s.model.id;
    const fetch = s.model.fromStage ? `aws s3 cp "s3://$BUCKET/runs/${s.model.id}/model" "/work/${s.model.id}" --recursive --quiet && ` : "";
    return header(`vLLM server for stage ${stage} (TRL vllm_mode="server"). Start it before the stage ${stage} Job.`) + `apiVersion: apps/v1
kind: Deployment
metadata:
  name: vllm-${stage}
  namespace: ${NS}
spec:
  replicas: 1
  selector:
    matchLabels: { app: vllm-${stage} }
  template:
    metadata:
      labels: { app: vllm-${stage} }
    spec:
      affinity:
        podAffinity:              # prefer the trainer's node, so weight updates stay on fast local links
          preferredDuringSchedulingIgnoredDuringExecution:
            - weight: 100
              podAffinityTerm:
                labelSelector:
                  matchLabels: { job-name: ${trainJob} }
                topologyKey: kubernetes.io/hostname
${podCommon(perNode, family)}
      containers:
        - name: vllm
          image: ${TRAIN_IMAGE}
          command: ["bash", "-c"]
          args:
            - |
              ${fetch}exec vllm serve "${local}" --gpu-memory-utilization ${(s.vllm_server || {}).gpu_memory_utilization ?? 0.9}${(s.vllm_server || {}).max_model_len ? ` --max-model-len ${s.vllm_server.max_model_len}` : ""}${(s.vllm_server || {}).dtype && s.vllm_server.dtype !== "auto" ? ` --dtype ${s.vllm_server.dtype === "float16" ? "half" : s.vllm_server.dtype}` : ""} --tensor-parallel-size ${perNode} --weight-transfer-config '{"backend": "nccl"}' --logprobs-mode processed_logprobs --port 8000
          envFrom: [{ configMapRef: { name: rl-canvas-settings } }]
          env:
            - { name: VLLM_SERVER_DEV_MODE, value: "1" }
          ports: [{ containerPort: 8000 }]
          resources:
            limits:
              nvidia.com/gpu: ${perNode}
          volumeMounts:
            - { name: work, mountPath: /work }
            - { name: shm, mountPath: /dev/shm }
---
apiVersion: v1
kind: Service
metadata:
  name: vllm-${stage}
  namespace: ${NS}
spec:
  selector: { app: vllm-${stage} }
  ports: [{ port: 8000, targetPort: 8000 }]
`;
  }
  function sandboxYaml() {
    return header("Isolated code runner for the unit-test reward. Each pod runs in its own Nitro Sandbox (RuntimeClass isolated-sandbox, built into EKS Auto Mode from Kubernetes 1.36).") + `apiVersion: apps/v1
kind: Deployment
metadata:
  name: code-sandbox
  namespace: ${NS}
spec:
  replicas: 2
  selector:
    matchLabels: { app: code-sandbox }
  template:
    metadata:
      labels: { app: code-sandbox }
    spec:
      runtimeClassName: isolated-sandbox
      automountServiceAccountToken: false
      containers:
        - name: runner
          image: YOUR_REGISTRY/code-sandbox:latest   # a small HTTP service that runs code against tests
          ports: [{ containerPort: 8080 }]
          resources:
            limits: { cpu: "2", memory: 2Gi }
          securityContext:
            runAsNonRoot: true
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
---
apiVersion: v1
kind: Service
metadata:
  name: code-sandbox
  namespace: ${NS}
spec:
  selector: { app: code-sandbox }
  ports: [{ port: 8080 }]
`;
  }
  function trackerYaml(b) {
    const img = b === "MLflow" ? "ghcr.io/mlflow/mlflow:latest" : "tensorflow/tensorflow:latest";
    const cmd = b === "MLflow" ? `["mlflow", "server", "--host", "0.0.0.0", "--port", "5000", "--backend-store-uri", "/data/mlruns"]`
      : `["tensorboard", "--logdir", "/data", "--host", "0.0.0.0", "--port", "5000"]`;
    return header(`${b} for run metrics. Its store is on the pod's disk; every job also copies its metrics to S3 (runs/<stage>/out/metrics.jsonl).`) + `apiVersion: apps/v1
kind: Deployment
metadata:
  name: tracker
  namespace: ${NS}
spec:
  replicas: 1
  selector:
    matchLabels: { app: tracker }
  template:
    metadata:
      labels: { app: tracker }
    spec:
      serviceAccountName: rl-trainer
      containers:
        - name: tracker
          image: ${img}
          command: ${cmd}
          ports: [{ containerPort: 5000 }]
          volumeMounts:
            - { name: data, mountPath: /data }
      volumes:
        - name: data
          emptyDir: {}
---
apiVersion: v1
kind: Service
metadata:
  name: tracker
  namespace: ${NS}
spec:
  selector: { app: tracker }
  ports: [{ port: 5000 }]
`;
  }
  function evalYaml(recipe, pool, v, P, tag) {
    tag = tag || "";
    const last = recipe.stages[recipe.stages.length - 1];
    const custom = recipe.evals.filter(e => e.type_id === "custom_eval");
    const model = (e) => (e.model || (last ? last.output_dir : "MODEL")) + (recipe.stages.some(s => s.output_dir === (e.model || (last && last.output_dir)) && s.sweep) ? tag : "");
    const isStage = (m) => recipe.stages.some(s => m.startsWith(s.output_dir));
    const needs = [...new Set(custom.map(model).filter(isStage))];
    const cmd = custom.length
      ? custom.map(e => String(e.params.command || "").replace(/\{model\}/g, isStage(model(e)) ? `/work/${model(e)}` : model(e))).join(" && ")
      : `echo 'Run your evaluation of the model in s3://$BUCKET/runs/${last ? last.output_dir : "MODEL"}/model here, or use Your Evaluation (command) on the canvas' && exit 1`;
    const env = Object.entries(Object.assign({}, ...custom.map(e => { const o = {}; String(e.params.env || "").trim().split(/\s+/).filter(Boolean).forEach(kv => { const i = kv.indexOf("="); if (i > 0) o[kv.slice(0, i)] = kv.slice(i + 1); }); return o; })))
      .map(([k, val]) => `\n            - name: ${k}\n              value: ${JSON.stringify(val)}`).join("");
    return header(`Evaluation of the trained model${tag ? " from Pareto Sweep run " + tag.slice(1) : ""}${custom.length ? ": " + custom.map(e => e.name).join(", ") : ""}`) + `apiVersion: batch/v1
kind: Job
metadata:
  name: evaluation${tag}
  namespace: ${NS}
spec:
  backoffLimit: 0
  ttlSecondsAfterFinished: 86400
  template:
    metadata:
      labels: { app: rl-canvas, stage: eval }
    spec:
      restartPolicy: Never
${podCommon(1, pool.family)}
      containers:
${container("eval", TRAIN_IMAGE, 1, 6, "48Gi", wrapRun("evaluation" + tag, cmd, needs, []), env)}
`;
  }
  function serveYaml(recipe, engine, replicas, pool) {
    const last = recipe.stages[recipe.stages.length - 1];
    const dir = last ? last.output_dir : "MODEL";
    const fetch = `aws s3 cp "s3://$BUCKET/runs/${dir}/model" /work/model --recursive --quiet`;
    const run = engine === "SGLang"
      ? `${fetch} && exec python3 -m sglang.launch_server --model-path /work/model --host 0.0.0.0 --port 8000`
      : `${fetch} && exec vllm serve /work/model --port 8000`;
    const img = engine === "SGLang" ? "lmsysorg/sglang:v0.5.6   # pin a release; it needs the AWS CLI added for the model copy" : TRAIN_IMAGE;
    return header(`Serve the trained policy with ${engine}`) + `apiVersion: apps/v1
kind: Deployment
metadata:
  name: serve-policy
  namespace: ${NS}
spec:
  replicas: ${replicas}
  selector:
    matchLabels: { app: serve-policy }
  template:
    metadata:
      labels: { app: serve-policy }
    spec:
      topologySpreadConstraints:  # spread replicas across Availability Zones
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels: { app: serve-policy }
${podCommon(1, pool.family)}
      containers:
        - name: server
          image: ${img}
          command: ["bash", "-c"]
          args:
            - ${run}
          envFrom: [{ configMapRef: { name: rl-canvas-settings } }]
          ports: [{ containerPort: 8000 }]
          readinessProbe:
            httpGet: { path: /health, port: 8000 }
            periodSeconds: 10
          resources:
            limits:
              nvidia.com/gpu: 1
          volumeMounts:
            - { name: work, mountPath: /work }
            - { name: shm, mountPath: /dev/shm }
---
apiVersion: v1
kind: Service
metadata:
  name: serve-policy
  namespace: ${NS}
spec:
  selector: { app: serve-policy }
  ports: [{ port: 8000 }]
`;
  }
  function scriptConfigMap(script) {
    const body = script.split("\n").map(l => "    " + l).join("\n");
    return header("The exported TRL script, mounted at /app/train_trl.py") + `apiVersion: v1
kind: ConfigMap
metadata:
  name: rl-canvas-script
  namespace: ${NS}
data:
  train_trl.py: |
${body}
`;
  }
  function dockerfile(trlVersion) {
    // The TRL part's "version" setting: 1.20 means any 1.20.x, 1.20.0 means exactly that one.
    const v = String(trlVersion || "1.20.0"), pin = v.split(".").length >= 3 ? `==${v}` : `~=${v}.0`;
    return `# Trainer image: vLLM's image already has CUDA, PyTorch and vLLM; TRL goes on top.
# deploy/setup.sh builds it with AWS CodeBuild and pushes it to Amazon ECR, so nothing large is built on your computer.
FROM ${VLLM_IMAGE}
RUN pip install --no-cache-dir "trl[peft]${pin}" "datasets>=3" accelerate boto3 awscli math-verify
WORKDIR /work
ENTRYPOINT []
`;
  }
  // ---------------------------------------------------------------- public gyms (WebArena, AgentBench)
  // Image names, ports and set-up commands come from each project's own instructions, recorded in
  // seed-data/catalog.json with the commit they were read from.
  function gymRepos(name, g) {
    return name === "webarena" ? g.sites.map(x => `rl-canvas-webarena-${x.name}`) : ["controller", "redis", ...g.workers.map(x => x.name)].map(x => `rl-canvas-agentbench-${x}`);
  }
  function gymKit(name, g) {
    const F = {}, img = (x) => `YOUR_REGISTRY/rl-canvas-${name}-${x}:v1`;
    const dep = (app, containers) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${app}
  namespace: ${NS}
  labels: { app: ${app}, gym: ${name} }
spec:
  replicas: 1
  selector: { matchLabels: { app: ${app} } }
  template:
    metadata: { labels: { app: ${app}, gym: ${name} } }
    spec:
      automountServiceAccountToken: false   # the gym needs no AWS or Kubernetes access
      containers:
${containers}---
`;
    const svc = (app, port, target) => `apiVersion: v1
kind: Service
metadata:
  name: ${app}
  namespace: ${NS}
  labels: { gym: ${name} }
spec:
  selector: { app: ${app} }
  ports: [{ port: ${port}, targetPort: ${target} }]
---
`;
    const res = (cpu, mem) => `          resources: { requests: { cpu: "${cpu}", memory: ${mem} }, limits: { memory: ${mem} } }\n`;
    let yaml = header(`The ${name} gym: its containers, each reachable inside the namespace by its Service name`);
    const build = [], up = [];
    if (name === "webarena") {
      g.sites.forEach(x => {
        const app = `webarena-${x.name}`;
        const cmd = x.gitlab ? `          command: ["/bin/sh", "-c"]
          # GitLab must know the address the agent uses; the WebArena README sets it the same way after start.
          args: ["sed -i \\"s|^external_url.*|external_url 'http://${app}:${x.port}'|\\" /etc/gitlab/gitlab.rb && exec /opt/gitlab/embedded/bin/runsvdir-start"]
` : "";
        yaml += dep(app, `        - name: site
          image: ${img(x.name)}
${cmd}          ports: [{ containerPort: ${x.container_port} }]
${res(x.cpu, x.memory)}`) + svc(app, x.port, x.container_port);
        build.push(`fetch_site ${x.name} ${x.image} ${x.tar}`);
        const ex = `kubectl -n ${NS} exec deploy/${app} --`;
        if (x.magento) {
          up.push(`ready ${app}   # then give the shop its own address, as the WebArena README does`,
            `${ex} /var/www/magento2/bin/magento setup:store-config:set --base-url="http://${app}:${x.port}"`,
            `${ex} mysql -u magentouser -pMyPassword magentodb -e 'UPDATE core_config_data SET value="http://${app}:${x.port}/" WHERE path = "web/secure/base_url";'`);
          if (x.name === "shopping-admin") up.push(`${ex} php /var/www/magento2/bin/magento config:set admin/security/password_is_forced 0`, `${ex} php /var/www/magento2/bin/magento config:set admin/security/password_lifetime 0`);
          up.push(`${ex} /var/www/magento2/bin/magento cache:flush`);
        } else if (x.gitlab) up.push(`ready ${app}; echo "  GitLab needs about 5 more minutes to start"; sleep 300`, `${ex} gitlab-ctl reconfigure`);
        else up.push(`ready ${app}`);
      });
    } else {
      const c = g.controller, r = g.redis;
      yaml += dep("agentbench-controller", `        - name: controller
          image: ${img("controller")}
          args: ["controller"]
          ports: [{ containerPort: ${c.port} }]
${res("1", "2Gi")}        - name: redis   # the controller expects Redis on localhost, as in the project's compose file
          image: ${img("redis")}
          ports: [{ containerPort: ${r.port} }]
${res("0.5", "1Gi")}`) + svc("agentbench-controller", c.port, c.port);
      build.push(`mirror controller ${c.image}`, `mirror redis ${r.image}`);
      g.workers.forEach(w => {
        yaml += dep(`agentbench-${w.name}`, `        - name: worker
          image: ${img(w.name)}
          args: ["--controller", "http://agentbench-controller:${c.port}/api", "${w.task}"]
${res(w.cpu, w.memory)}`);
        build.push(`build_worker ${w.name} ${w.dockerfile}`);
      });
      up.push(`kubectl -n ${NS} rollout status deploy -l gym=${name} --timeout=20m`);
    }
    F[`gyms/${name}/k8s.yaml`] = yaml;
    const helpers = name === "webarena" ? `fetch_site() {  # name, image, tar URL (from the WebArena README, commit ${g.commit})
  [ -f "$G/$2.tar" ] || curl -fL -o "$G/$2.tar" "$3"
  docker load --input "$G/$2.tar"
  push "$2" "rl-canvas-webarena-$1"
}
ready() { kubectl -n ${NS} rollout status deploy/$1 --timeout=20m; sleep 30; }` : `mirror() {  # name, public image
  docker pull --platform linux/amd64 "$2" && push "$2" "rl-canvas-agentbench-$1"
}
build_worker() {  # name, Dockerfile (paths from extra/docker-compose.yml, commit ${g.commit})
  [ -d "$G/src" ] || { git clone https://github.com/THUDM/AgentBench "$G/src" && git -C "$G/src" checkout ${g.commit}; }
  docker build --platform linux/amd64 -t "agentbench-$1" -f "$G/src/$2" "$G/src" && push "agentbench-$1" "rl-canvas-agentbench-$1"
}`;
    F["deploy/gym.sh"] = `#!/usr/bin/env bash
# The ${name} gym: build its images into your Amazon ECR, run them in the cluster, reset or remove them.
#   deploy/gym.sh build   needs Docker on this computer${name === "webarena" ? "; downloads the website images the WebArena team hosts (tens of GB)" : "; clones AgentBench at the pinned commit"}
#   deploy/gym.sh up      after setup.sh: starts the containers and waits until they are ready
#   deploy/gym.sh reset   puts the gym back to its starting state (restarts the pods)
#   deploy/gym.sh down    removes the gym from the cluster (teardown.sh also deletes its images)
source "$(dirname "$0")/common.sh"
G="$STATE/gym-${name}"; mkdir -p "$G"
push() {  # tag a local image into Amazon ECR and push it
  aws ecr describe-repositories --repository-names "$2" >/dev/null 2>&1 || aws ecr create-repository --repository-name "$2" --tags Key=created-by,Value=rl-post-training-canvas >/dev/null
  docker tag "$1" "$REGISTRY/$2:$IMAGE_TAG" && docker push "$REGISTRY/$2:$IMAGE_TAG"
}
${helpers}
manifest() { sed -e "s|YOUR_REGISTRY|$REGISTRY|g" "$ROOT/gyms/${name}/k8s.yaml"; }
case "\${1:-}" in
  build)
    aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"
${build.map(l => "    " + l).join("\n")}
    ;;
  up)
    manifest | kubectl apply -f -
${up.map(l => "    " + l).join("\n")}
    echo "The ${name} gym is running in namespace ${NS}."
    ;;
  reset)
    kubectl -n ${NS} rollout restart deploy -l gym=${name}
    "$0" up
    ;;
  down)
    manifest | kubectl delete --ignore-not-found -f -
    ;;
  *) echo "usage: deploy/gym.sh build | up | reset | down"; exit 1 ;;
esac
`;
    return F;
  }
  function readme(names, warnings) {
    return `# Deploy this pipeline on Amazon EKS

Generated by RL Post-Training Canvas from the pipeline on the canvas.

## What you need on your computer
The AWS CLI v2, eksctl, kubectl and python3, and an AWS profile that may create an EKS cluster,
EC2 instances, IAM roles, an ECR repository, a CodeBuild project and an S3 bucket.

## The four commands
1. Edit deploy/config.env: your AWS profile, Region, cluster name and, if you use Project Code, its folder.
2. bash deploy/setup.sh     creates the bucket, builds the trainer image, creates the cluster (about 20 minutes).
3. bash deploy/run.sh trial  a short trial: every stage runs a few steps, to check the wiring.
   bash deploy/run.sh        the full run: stages one after another, then the evaluation.
   bash deploy/run.sh status what is running, and which GPU nodes exist.
4. bash deploy/teardown.sh  deletes the cluster and everything setup.sh created, then checks that nothing is left.

GPU nodes only exist while a GPU job is waiting or running; Auto Mode removes a node 5 minutes after it is empty.
Results are copied to s3://<bucket>/runs/<stage>/ and, at the end of run.sh, to the results folder next to deploy/.

## What the numbers mean
The number at the front of each file is its place in the apply order.
- 00–09: shared things every workload needs: namespace and access, secrets, settings, node pools, network rules, the training script, then shared services (code sandbox, tracker).
- 1N: training stage N. 1N-stageN-1 is its vLLM server (only when the trainer uses vLLM server mode), 1N-stageN-2 is the training job itself.
- 90: evaluation of the final model. 95: serving.

## Files run.sh applies
${names.filter(n => n.endsWith(".yaml") && !n.includes("01-secrets")).join("\n")}

01-secrets.yaml is not applied: setup.sh creates that Secret only when you set HF_TOKEN in config.env,
because an empty or placeholder token makes even public model downloads fail.

## Things to check
${warnings.length ? warnings.map(w => "- " + w).join("\n") : "- Nothing flagged."}
`;
  }
  // ---------------------------------------------------------------- deployment kit
  // Shell scripts that create, run and delete everything. They only use the AWS CLI,
  // eksctl, kubectl and python3, and every step can be run again safely.
  function deployKit(recipe, pools, hasEval, hasServe, settings, ag) {
    const A = (settings || {}).account || {}, Pj = (settings || {}).project || {};
    const fams = pools.map(p => p.family);
    const minVcpu = { g6: 4, g5: 4, g6e: 8, p4de: 96, p5: 192, p5e: 192 };
    const need = Math.max(0, ...pools.map(p => (minVcpu[p.family] || 8) * Math.max(1, p.gpus / 1) * Math.max(1, p.nodes)));
    const project = recipe.project;
    const stages = recipe.stages.map((s, i) => ({ n: i + 1, file: `${10 + i + 1}-stage${i + 1}`, job: `stage${i + 1}-${slug(s.method)}` }));
    const F = {};
    F["deploy/config.env"] = `# Settings for setup.sh, run.sh and teardown.sh. Keep secrets out of this file.
AWS_PROFILE=${A.profile || "default"}
AWS_REGION=${A.region || "us-west-2"}
CLUSTER_NAME=${Pj.cluster || "rl-canvas"}
K8S_VERSION=${Pj.k8s_version || "1.36"}   # 1.36 or later: Nitro Sandboxes need it
# S3 bucket for code, data and results. Empty: rl-canvas-<account id>-<region>, created by setup.sh.
BUCKET=${Pj.bucket || ""}
# Your Project Code folder${project ? " (from the Project Code part on the canvas)" : " (none on the canvas)"}.
PROJECT_DIR=${Pj.project_dir || (project ? project.folder : "")}
# A Hugging Face token, only for gated models. Leave it empty: setup.sh reads the token you saved in the
# canvas (~/.rl-canvas/secrets.json) or your huggingface-cli login, so it never sits in this file.
HF_TOKEN=
# A trial run (bash deploy/run.sh trial) stops each stage after this many steps and uses this many rows.
TRIAL_MAX_STEPS=${Pj.trial_steps || 3}
TRIAL_TRAIN_ROWS=${Pj.trial_rows || 16}
# 1: as soon as the full run has copied the results to this computer (or stopped with an error),
# run.sh calls teardown.sh, which deletes everything except the bucket. 0: you run teardown.sh yourself.
AUTO_TEARDOWN=${Pj.auto_teardown === false ? 0 : 1}
# Safety timer: this many hours after setup.sh, a scheduled job in your AWS account runs teardown.sh,
# even when this computer is off or a run is stuck. Running teardown.sh first cancels it. 0: no timer.
MAX_HOURS=${Pj.max_hours == null || Pj.max_hours === "" ? 8 : Number(Pj.max_hours)}
`;
    F["deploy/cluster.yaml"] = `# EKS Auto Mode cluster: AWS runs Karpenter, the NVIDIA device plugin, the Pod Identity agent,
# CoreDNS and the VPC CNI for you. The built-in general-purpose and system pools carry the
# small pods; the GPU NodePool in k8s/03-node-pools.yaml adds GPU nodes only when a job needs one.
apiVersion: eksctl.io/v1alpha5
kind: ClusterConfig
metadata:
  name: CLUSTER_NAME
  region: AWS_REGION
  version: "K8S_VERSION"
  tags: { created-by: rl-post-training-canvas }
autoModeConfig:
  enabled: true
  nodePools: [general-purpose, system]
`;
    F["deploy/buildspec.yml"] = ag ? `# AWS CodeBuild: build the gym, agent harness and runner images from agentic/ and push them to Amazon ECR.
version: 0.2
phases:
  pre_build:
    commands:
      - aws ecr get-login-password --region $AWS_REGION | docker login --username AWS --password-stdin $REGISTRY
  build:
    commands:
      - for i in gym agent runner; do docker build -t $REGISTRY/rl-canvas-$i:$IMAGE_TAG -f agentic/$i/Dockerfile . || exit 1; done
  post_build:
    commands:
      - for i in gym agent runner; do docker push $REGISTRY/rl-canvas-$i:$IMAGE_TAG || exit 1; done
` : `# AWS CodeBuild: build the trainer image from k8s/Dockerfile and push it to Amazon ECR.
version: 0.2
phases:
  pre_build:
    commands:
      - aws ecr get-login-password --region $AWS_REGION | docker login --username AWS --password-stdin $REGISTRY
  build:
    commands:
      - docker build -t $REGISTRY/rl-canvas-trainer:$IMAGE_TAG -f Dockerfile .
  post_build:
    commands:
      - docker push $REGISTRY/rl-canvas-trainer:$IMAGE_TAG
`;
    F["deploy/common.sh"] = `# Shared by the deploy scripts: reads config.env and works out names.
set -euo pipefail
HERE="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$HERE")"
set -a; source "$HERE/config.env"; set +a
export AWS_PROFILE AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION"
# Inside the safety-timer job in AWS there is no profile: the job's own role is used.
if [ -n "\${CODEBUILD_BUILD_ID:-}" ]; then unset AWS_PROFILE; fi
for t in aws eksctl kubectl python3; do command -v "$t" >/dev/null || { echo "Missing $t on this computer."; exit 1; }; done
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET=\${BUCKET:-rl-canvas-$ACCOUNT-$AWS_REGION}
# The Hugging Face token: this file, or the one saved in the canvas, or your huggingface-cli login.
if [ -z "\${HF_TOKEN:-}" ]; then
  HF_TOKEN=$(python3 -c "import json,os; p=os.path.expanduser('~/.rl-canvas/secrets.json'); t=os.path.expanduser('~/.cache/huggingface/token'); print((json.load(open(p)).get('HF_TOKEN','') if os.path.exists(p) else '') or (open(t).read().strip() if os.path.exists(t) else ''))" 2>/dev/null || true)
fi
REGISTRY="$ACCOUNT.dkr.ecr.$AWS_REGION.amazonaws.com"
IMAGE_TAG=v1
POD_ROLE="rl-canvas-pods-$CLUSTER_NAME"
BUILD_ROLE="rl-canvas-codebuild-$CLUSTER_NAME"
BUILD_PROJECT="rl-canvas-image-$CLUSTER_NAME"
# The safety timer: a schedule that starts a CodeBuild job, which runs teardown.sh in AWS.
STOP_PROJECT="rl-canvas-stop-$CLUSTER_NAME"
# The images this kit builds, and for agentic RL the trial queue and KEDA's own role.
IMAGES="${ag ? "rl-canvas-gym rl-canvas-agent rl-canvas-runner" : "rl-canvas-trainer"}"
AGENTIC=${ag ? 1 : 0}
QUEUE_NAME="rl-canvas-trials-$CLUSTER_NAME"
KEDA_ROLE="rl-canvas-keda-$CLUSTER_NAME"
STOP_ROLE="rl-canvas-stop-$CLUSTER_NAME"
SCHED_ROLE="rl-canvas-scheduler-$CLUSTER_NAME"
SCHEDULE="rl-canvas-stop-$CLUSTER_NAME"
STATE="$HERE/.state"; mkdir -p "$STATE"
NEEDS_BEDROCK=${recipe.bedrock ? 1 : 0}
step() { printf '\\n== %s\\n' "$*"; }
`;
    F["deploy/setup.sh"] = `#!/usr/bin/env bash
# Creates everything this pipeline needs. Safe to run again: each step skips what exists.
source "$(dirname "$0")/common.sh"

step "Account and quota"
echo "Account: $ACCOUNT  Region: $AWS_REGION  Cluster: $CLUSTER_NAME  Bucket: $BUCKET"
Q=$(aws service-quotas get-service-quota --service-code ec2 --quota-code L-DB2E81BA --query Quota.Value --output text 2>/dev/null || echo 0)
echo "Running On-Demand G and VT instances quota: $Q vCPUs (this pipeline needs at least ${need}${fams.some(f => f.startsWith("p")) ? "; P instances use a different quota, L-417A185B" : ""})"
python3 -c "import sys; sys.exit(0 if float('$Q') >= ${need} else 1)" || echo "WARNING: the quota looks too small; request an increase in Service Quotas."

step "S3 bucket"
if aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then echo "exists"; else
  if [ "$AWS_REGION" = us-east-1 ]; then aws s3api create-bucket --bucket "$BUCKET" >/dev/null
  else aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration LocationConstraint="$AWS_REGION" >/dev/null; fi
  aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  aws s3api put-bucket-tagging --bucket "$BUCKET" --tagging 'TagSet=[{Key=created-by,Value=rl-post-training-canvas}]'
  echo "created (private, encrypted by default)"
fi

step "Images (ECR + CodeBuild): $IMAGES"
for R in $IMAGES; do aws ecr describe-repositories --repository-names $R >/dev/null 2>&1 || \\
  aws ecr create-repository --repository-name $R --image-scanning-configuration scanOnPush=true --tags Key=created-by,Value=rl-post-training-canvas >/dev/null; done
MISSING=0; for R in $IMAGES; do aws ecr describe-images --repository-name $R --image-ids imageTag=$IMAGE_TAG >/dev/null 2>&1 || MISSING=1; done
if [ $MISSING = 0 ]; then echo "images $IMAGE_TAG exist"; else
  if ! aws iam get-role --role-name "$BUILD_ROLE" >/dev/null 2>&1; then
    aws iam create-role --role-name "$BUILD_ROLE" --tags Key=created-by,Value=rl-post-training-canvas --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"codebuild.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
    sleep 10
  fi
  aws iam put-role-policy --role-name "$BUILD_ROLE" --policy-name build --policy-document "{\\"Version\\":\\"2012-10-17\\",\\"Statement\\":[
    {\\"Effect\\":\\"Allow\\",\\"Action\\":[\\"logs:CreateLogGroup\\",\\"logs:CreateLogStream\\",\\"logs:PutLogEvents\\"],\\"Resource\\":\\"*\\"},
    {\\"Effect\\":\\"Allow\\",\\"Action\\":[\\"s3:GetObject\\",\\"s3:GetObjectVersion\\"],\\"Resource\\":\\"arn:aws:s3:::$BUCKET/build/*\\"},
    {\\"Effect\\":\\"Allow\\",\\"Action\\":\\"ecr:GetAuthorizationToken\\",\\"Resource\\":\\"*\\"},
    {\\"Effect\\":\\"Allow\\",\\"Action\\":[\\"ecr:BatchCheckLayerAvailability\\",\\"ecr:InitiateLayerUpload\\",\\"ecr:UploadLayerPart\\",\\"ecr:CompleteLayerUpload\\",\\"ecr:PutImage\\",\\"ecr:BatchGetImage\\"],\\"Resource\\":\\"arn:aws:ecr:$AWS_REGION:$ACCOUNT:repository/rl-canvas-*\\"}]}"
  TMP=$(mktemp -d); cp "$HERE/buildspec.yml" "$TMP/"
  if [ "$AGENTIC" = 1 ]; then cp -R "$ROOT/agentic" "$TMP/"; else cp "$ROOT/k8s/Dockerfile" "$TMP/"; fi
  (cd "$TMP" && python3 -c "
import os, zipfile
z = zipfile.ZipFile('context.zip', 'w')
for d, ds, fs in os.walk('.'):
    for f in fs:
        if f != 'context.zip': z.write(os.path.join(d, f))
")
  aws s3 cp "$TMP/context.zip" "s3://$BUCKET/build/context.zip" --quiet
  if ! aws codebuild batch-get-projects --names "$BUILD_PROJECT" --query 'projects[0].name' --output text 2>/dev/null | grep -q "$BUILD_PROJECT"; then
    aws codebuild create-project --name "$BUILD_PROJECT" --service-role "arn:aws:iam::$ACCOUNT:role/$BUILD_ROLE" \\
      --source "type=S3,location=$BUCKET/build/context.zip" --artifacts type=NO_ARTIFACTS \\
      --environment "type=LINUX_CONTAINER,image=aws/codebuild/standard:7.0,computeType=BUILD_GENERAL1_LARGE,privilegedMode=true,environmentVariables=[{name=REGISTRY,value=$REGISTRY},{name=IMAGE_TAG,value=$IMAGE_TAG}]" \\
      --tags key=created-by,value=rl-post-training-canvas >/dev/null
  fi
  # A role or policy made seconds ago takes a little while to work everywhere in IAM. A build that fails
  # before it starts (CLIENT_ERROR while queued or provisioning) is tried again, up to 3 times.
  for TRY in 1 2 3; do
    B=$(aws codebuild start-build --project-name "$BUILD_PROJECT" --query build.id --output text)
    echo "building $B (about 15 minutes)"
    while true; do S=$(aws codebuild batch-get-builds --ids "$B" --query 'builds[0].buildStatus' --output text); [ "$S" != IN_PROGRESS ] && break; sleep 30; done
    EARLY=$(aws codebuild batch-get-builds --ids "$B" --query "builds[0].phases[?phaseStatus=='CLIENT_ERROR' && (phaseType=='QUEUED' || phaseType=='PROVISIONING')] | length(@)" --output text)
    if [ "$S" != SUCCEEDED ] && [ "$EARLY" != 0 ] && [ "$TRY" -lt 3 ]; then echo "the build could not start yet (new IAM permissions still spreading); trying again in 30 seconds"; sleep 30; continue; fi
    break
  done
  echo "build: $S"; [ "$S" = SUCCEEDED ] || { echo "Build log: aws logs tail /aws/codebuild/$BUILD_PROJECT --since 1h, or the CodeBuild console: $BUILD_PROJECT"; exit 1; }
fi

step "EKS Auto Mode cluster"
if aws eks describe-cluster --name "$CLUSTER_NAME" >/dev/null 2>&1; then echo "exists"; aws eks update-kubeconfig --name "$CLUSTER_NAME" >/dev/null; else
  sed -e "s/CLUSTER_NAME/$CLUSTER_NAME/" -e "s/AWS_REGION/$AWS_REGION/" -e "s/K8S_VERSION/$K8S_VERSION/" "$HERE/cluster.yaml" > "$STATE/cluster.yaml"
  eksctl create cluster -f "$STATE/cluster.yaml"
fi
kubectl get nodepools

step "GPU NodeClass (the default NodeClass with a 200 GiB disk)"
for i in $(seq 1 30); do kubectl get nodeclass default >/dev/null 2>&1 && break; sleep 10; done
kubectl get nodeclass default -o json | python3 -c "
import json, sys
d = json.load(sys.stdin)
spec = dict(d['spec'])
spec['ephemeralStorage'] = dict(spec.get('ephemeralStorage', {}), size='200Gi')
print(json.dumps({'apiVersion': 'eks.amazonaws.com/v1', 'kind': 'NodeClass', 'metadata': {'name': 'rl-canvas-gpu'}, 'spec': spec}))
" | kubectl apply -f -

step "IAM role for the pods (EKS Pod Identity)"
if ! aws iam get-role --role-name "$POD_ROLE" >/dev/null 2>&1; then
  aws iam create-role --role-name "$POD_ROLE" --tags Key=created-by,Value=rl-post-training-canvas --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"pods.eks.amazonaws.com"},"Action":["sts:AssumeRole","sts:TagSession"]}]}' >/dev/null
fi
BEDROCK=""
[ "$NEEDS_BEDROCK" = 1 ] && BEDROCK=",{\\"Effect\\":\\"Allow\\",\\"Action\\":[\\"bedrock:InvokeModel\\",\\"bedrock:InvokeModelWithResponseStream\\"],\\"Resource\\":[\\"arn:aws:bedrock:*::foundation-model/*\\",\\"arn:aws:bedrock:*:$ACCOUNT:inference-profile/*\\"]}"
aws iam put-role-policy --role-name "$POD_ROLE" --policy-name pods --policy-document "{\\"Version\\":\\"2012-10-17\\",\\"Statement\\":[
  {\\"Effect\\":\\"Allow\\",\\"Action\\":\\"s3:ListBucket\\",\\"Resource\\":\\"arn:aws:s3:::$BUCKET\\"},
  {\\"Effect\\":\\"Allow\\",\\"Action\\":[\\"s3:GetObject\\",\\"s3:PutObject\\"],\\"Resource\\":\\"arn:aws:s3:::$BUCKET/*\\"}$BEDROCK]}"
aws eks list-pod-identity-associations --cluster-name "$CLUSTER_NAME" --namespace ${NS} --service-account rl-trainer --query 'associations[0].associationId' --output text | grep -q '^a-' || \\
  aws eks create-pod-identity-association --cluster-name "$CLUSTER_NAME" --namespace ${NS} --service-account rl-trainer --role-arn "arn:aws:iam::$ACCOUNT:role/$POD_ROLE" >/dev/null
echo "pods act as $POD_ROLE$([ "$NEEDS_BEDROCK" = 1 ] && echo ' (S3 + Bedrock)' || echo ' (S3)')"

if [ "$AGENTIC" = 1 ]; then
  step "Agentic RL: trial queue (SQS), queue permissions, KEDA"
  QUEUE_URL=$(aws sqs create-queue --queue-name "$QUEUE_NAME" --attributes VisibilityTimeout=900,MessageRetentionPeriod=86400 --tags created-by=rl-post-training-canvas --query QueueUrl --output text)
  QUEUE_ARN="arn:aws:sqs:$AWS_REGION:$ACCOUNT:$QUEUE_NAME"
  echo "queue $QUEUE_NAME"
  aws iam put-role-policy --role-name "$POD_ROLE" --policy-name trials --policy-document "{\\"Version\\":\\"2012-10-17\\",\\"Statement\\":[{\\"Effect\\":\\"Allow\\",\\"Action\\":[\\"sqs:SendMessage\\",\\"sqs:ReceiveMessage\\",\\"sqs:DeleteMessage\\",\\"sqs:GetQueueAttributes\\",\\"sqs:ChangeMessageVisibility\\"],\\"Resource\\":\\"$QUEUE_ARN\\"}]}"
  aws iam get-role --role-name "$KEDA_ROLE" >/dev/null 2>&1 || aws iam create-role --role-name "$KEDA_ROLE" --tags Key=created-by,Value=rl-post-training-canvas \\
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"pods.eks.amazonaws.com"},"Action":["sts:AssumeRole","sts:TagSession"]}]}' >/dev/null
  aws iam put-role-policy --role-name "$KEDA_ROLE" --policy-name read-queue-length --policy-document "{\\"Version\\":\\"2012-10-17\\",\\"Statement\\":[{\\"Effect\\":\\"Allow\\",\\"Action\\":\\"sqs:GetQueueAttributes\\",\\"Resource\\":\\"$QUEUE_ARN\\"}]}"
  aws eks list-pod-identity-associations --cluster-name "$CLUSTER_NAME" --namespace keda --service-account keda-operator --query 'associations[0].associationId' --output text | grep -q '^a-' || \\
    aws eks create-pod-identity-association --cluster-name "$CLUSTER_NAME" --namespace keda --service-account keda-operator --role-arn "arn:aws:iam::$ACCOUNT:role/$KEDA_ROLE" >/dev/null
  command -v helm >/dev/null || { echo "Missing helm on this computer (needed to install KEDA)."; exit 1; }
  helm repo add kedacore https://kedacore.github.io/charts >/dev/null 2>&1 || true
  helm repo update kedacore >/dev/null
  helm upgrade --install keda kedacore/keda --namespace keda --create-namespace --wait --timeout 10m >/dev/null
  kubectl -n keda rollout restart deploy/keda-operator >/dev/null   # pick up the Pod Identity association
  echo "KEDA installed (namespace keda); it reads the queue length as $KEDA_ROLE"
fi
step "Namespace"
kubectl apply -f "$ROOT/k8s/00-namespace-access.yaml"
if [ -n "\${HF_TOKEN:-}" ]; then kubectl -n ${NS} create secret generic rl-canvas-tokens --from-literal=HF_TOKEN="$HF_TOKEN" --dry-run=client -o yaml | kubectl apply -f -; fi

step "Safety timer"
if [ "\${MAX_HOURS:-0}" = 0 ]; then echo "off (MAX_HOURS=0 in config.env)"; else
  role() {  # name, AWS service that may use it
    aws iam get-role --role-name "$1" >/dev/null 2>&1 || { aws iam create-role --role-name "$1" --tags Key=created-by,Value=rl-post-training-canvas \\
      --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"'"$2"'"},"Action":"sts:AssumeRole"}]}' >/dev/null; sleep 10; }
  }
  role "$STOP_ROLE" codebuild.amazonaws.com
  role "$SCHED_ROLE" scheduler.amazonaws.com
  # What the teardown job may do: delete this cluster, its eksctl stacks and network, the kit's roles,
  # image build and repository, and this schedule. It can read the kit from the bucket and write logs.
  export ACCOUNT BUCKET CLUSTER_NAME AWS_REGION STOP_PROJECT SCHEDULE
  python3 - "$STATE/stop-policy.json" "$STATE/sched-policy.json" "$STATE/target.json" <<'PY'
import json, os, sys
A, B, C, R = os.environ["ACCOUNT"], os.environ["BUCKET"], os.environ["CLUSTER_NAME"], os.environ["AWS_REGION"]
P, S = os.environ["STOP_PROJECT"], os.environ["SCHEDULE"]
allow = lambda act, res: {"Effect": "Allow", "Action": act, "Resource": res}
stop = {"Version": "2012-10-17", "Statement": [
    allow(["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents", "logs:DeleteLogGroup"], "*"),
    allow(["s3:GetObject", "s3:GetObjectVersion", "s3:ListBucket"], [f"arn:aws:s3:::{B}", f"arn:aws:s3:::{B}/*"]),
    allow("eks:*", [f"arn:aws:eks:{R}:{A}:cluster/{C}", f"arn:aws:eks:{R}:{A}:*/{C}/*"]),
    allow(["eks:ListClusters", "eks:DescribeClusterVersions"], "*"),
    allow("cloudformation:*", f"arn:aws:cloudformation:{R}:{A}:stack/eksctl-{C}-*/*"),
    allow(["cloudformation:ListStacks", "cloudformation:DescribeStacks"], "*"),
    allow(["ec2:Describe*", "ec2:Delete*", "ec2:Detach*", "ec2:Disassociate*", "ec2:Revoke*", "ec2:Release*", "ec2:TerminateInstances", "elasticloadbalancing:Describe*", "elasticloadbalancing:Delete*"], "*"),
    allow(["iam:Get*", "iam:List*", "iam:Delete*", "iam:Detach*", "iam:Remove*"], [f"arn:aws:iam::{A}:role/eksctl-{C}-*", f"arn:aws:iam::{A}:role/rl-canvas-*-{C}", f"arn:aws:iam::{A}:instance-profile/eksctl-{C}-*"]),
    allow(["iam:List*", "iam:GetOpenIDConnectProvider"], "*"),
    allow(["ecr:Describe*", "ecr:DeleteRepository", "ecr:BatchDeleteImage"], f"arn:aws:ecr:{R}:{A}:repository/rl-canvas-*"),
    allow(["sqs:GetQueueUrl", "sqs:DeleteQueue"], f"arn:aws:sqs:{R}:{A}:rl-canvas-trials-{C}"),
    allow(["codebuild:BatchGetProjects", "codebuild:DeleteProject"], f"arn:aws:codebuild:{R}:{A}:project/rl-canvas-*-{C}"),
    allow(["scheduler:GetSchedule", "scheduler:DeleteSchedule"], f"arn:aws:scheduler:{R}:{A}:schedule/default/{S}")]}
sched = {"Version": "2012-10-17", "Statement": [allow("codebuild:StartBuild", f"arn:aws:codebuild:{R}:{A}:project/{P}")]}
target = {"Arn": "arn:aws:scheduler:::aws-sdk:codebuild:startBuild", "RoleArn": f"arn:aws:iam::{A}:role/rl-canvas-scheduler-{C}", "Input": json.dumps({"ProjectName": P})}
for path, doc in zip(sys.argv[1:], (stop, sched, target)): open(path, "w").write(json.dumps(doc))
PY
  aws iam put-role-policy --role-name "$STOP_ROLE" --policy-name stop --policy-document "file://$STATE/stop-policy.json"
  aws iam put-role-policy --role-name "$SCHED_ROLE" --policy-name start-teardown --policy-document "file://$STATE/sched-policy.json"
  # The job needs kubectl access to the cluster to remove the GPU nodes first.
  aws eks create-access-entry --cluster-name "$CLUSTER_NAME" --principal-arn "arn:aws:iam::$ACCOUNT:role/$STOP_ROLE" >/dev/null 2>&1 || true
  aws eks associate-access-policy --cluster-name "$CLUSTER_NAME" --principal-arn "arn:aws:iam::$ACCOUNT:role/$STOP_ROLE" \\
    --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy --access-scope type=cluster >/dev/null
  # The kit itself goes to the bucket, so the job runs the same teardown.sh you would.
  TMP=$(mktemp -d); (cd "$ROOT" && python3 -c "
import os, zipfile
z = zipfile.ZipFile('$TMP/stop.zip', 'w')
for top in ('deploy', 'k8s'):
    for d, ds, fs in os.walk(top):
        ds[:] = [x for x in ds if x != '.state']
        for f in fs: z.write(os.path.join(d, f))
z.writestr('buildspec.yml', open('deploy/stop-buildspec.yml').read())
")
  aws s3 cp "$TMP/stop.zip" "s3://$BUCKET/build/stop.zip" --quiet
  if ! aws codebuild batch-get-projects --names "$STOP_PROJECT" --query 'projects[0].name' --output text 2>/dev/null | grep -q "$STOP_PROJECT"; then
    aws codebuild create-project --name "$STOP_PROJECT" --service-role "arn:aws:iam::$ACCOUNT:role/$STOP_ROLE" --timeout-in-minutes 90 \\
      --source "type=S3,location=$BUCKET/build/stop.zip" --artifacts type=NO_ARTIFACTS \\
      --environment "type=LINUX_CONTAINER,image=aws/codebuild/standard:7.0,computeType=BUILD_GENERAL1_SMALL" \\
      --tags key=created-by,value=rl-post-training-canvas >/dev/null
  fi
  AT=$(python3 -c "import datetime, os; print((datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=float(os.environ.get('MAX_HOURS', '8')))).strftime('%Y-%m-%dT%H:%M:%S'))")
  aws scheduler delete-schedule --name "$SCHEDULE" >/dev/null 2>&1 || true
  aws scheduler create-schedule --name "$SCHEDULE" --schedule-expression "at($AT)" --schedule-expression-timezone UTC \\
    --flexible-time-window Mode=OFF --action-after-completion DELETE --target "file://$STATE/target.json" >/dev/null
  echo "on: unless teardown.sh runs first, AWS deletes the cluster at $AT UTC ($MAX_HOURS hours from now)"
fi
step "Done. Next: bash deploy/run.sh trial"
`;
    F["deploy/push_code.sh"] = `#!/usr/bin/env bash
# Packs PROJECT_DIR and uploads it to s3://<bucket>/code/<tag>.tgz. Prints the tag.
source "$(dirname "$0")/common.sh"
[ -n "\${PROJECT_DIR:-}" ] || { echo ""; exit 0; }
DIR="\${PROJECT_DIR/#\\~/$HOME}"
[ -d "$DIR" ] || { echo "PROJECT_DIR $DIR does not exist" >&2; exit 1; }
TMP=$(mktemp -d)
if git -C "$DIR" rev-parse --git-dir >/dev/null 2>&1; then
  [ -z "$(git -C "$DIR" status --porcelain --untracked-files=no)" ] || echo "Note: $DIR has uncommitted changes; only committed files are uploaded." >&2
  TAG="code-$(git -C "$DIR" rev-parse --short=12 HEAD)"
  git -C "$DIR" archive --format=tar.gz -o "$TMP/code.tgz" HEAD
else
  tar czf "$TMP/code.tgz" -C "$DIR" --exclude .git --exclude __pycache__ --exclude results .
  TAG="code-$(python3 -c "import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],'rb').read()).hexdigest()[:12])" "$TMP/code.tgz")"
fi
aws s3 cp "$TMP/code.tgz" "s3://$BUCKET/code/$TAG.tgz" --quiet
echo "$TAG"
`;
    const stageRuns = stages.map(st => `run_stage ${st.n} "${st.file}"`).join("\n");
    F["deploy/run.sh"] = `#!/usr/bin/env bash
# Runs the pipeline on the cluster made by setup.sh.
#   bash deploy/run.sh trial    every stage for a few steps (TRIAL_MAX_STEPS, TRIAL_TRAIN_ROWS)
#   bash deploy/run.sh          the full run
#   bash deploy/run.sh status   jobs, pods and GPU nodes right now
source "$(dirname "$0")/common.sh"
MODE=\${1:-full}
aws eks update-kubeconfig --name "$CLUSTER_NAME" >/dev/null
if [ "$MODE" = status ]; then kubectl -n ${NS} get jobs,pods -o wide; kubectl get nodeclaims; exit 0; fi
MAXS=0; ROWS=0; [ "$MODE" = trial ] && { MAXS=$TRIAL_MAX_STEPS; ROWS=$TRIAL_TRAIN_ROWS; }
# Whichever way the run ends, the results come back; after a full run, AUTO_TEARDOWN=1 deletes everything but the bucket.
finish() {
  local rc=$?; trap - EXIT
  step "Results"
  mkdir -p "$ROOT/results"
  aws s3 cp "s3://$BUCKET/runs/" "$ROOT/results/" --recursive --quiet --exclude "*/model/*" || true
  echo "logs, metrics and scores are in $ROOT/results; models stay in s3://$BUCKET/runs/<stage>/model"
  ${recipe.stages.some(s => s.sweep) ? 'python3 "$HERE/pareto.py" "$ROOT/results" || true' : ""}
  if [ "$MODE" = full ] && [ "\${AUTO_TEARDOWN:-0}" = 1 ]; then step "Automatic teardown (AUTO_TEARDOWN=1)"; bash "$HERE/teardown.sh" || rc=1; fi
  exit $rc
}
trap finish EXIT

step "Project Code"
TAG=$(bash "$HERE/push_code.sh"); echo "\${TAG:-no Project Code}"

step "Shared settings"
OUT="$STATE/rendered"; rm -rf "$OUT"; mkdir -p "$OUT"
for f in "$ROOT"/k8s/*.yaml; do
  sed -e "s|YOUR_BUCKET|$BUCKET|g" -e "s|YOUR_REGISTRY|$REGISTRY|g" -e "s|YOUR_REGION|$AWS_REGION|g" -e "s|YOUR_CODE_TAG|$TAG|g" "$f" > "$OUT/$(basename "$f")"
done
python3 - "$OUT/02-settings.yaml" "$MAXS" "$ROWS" <<'PY'
import sys
p, steps, rows = sys.argv[1:]
open(p, "a").write(f'  RLC_MAX_STEPS: "{steps}"\\n  RLC_TRAIN_ROWS: "{rows}"\\n')
PY
for f in "$OUT"/0[0-9]-*.yaml; do case "$f" in *01-secrets*) ;; *) kubectl apply -f "$f";; esac; done

wait_job() {  # prints progress every 30 seconds; returns 0 when the job succeeded
  local job=$1 t0=$(date +%s)
  while true; do
    s=$(kubectl -n ${NS} get job "$job" -o jsonpath='{.status.succeeded}/{.status.failed}' 2>/dev/null || echo "/")
    [ "\${s%/*}" = 1 ] && { echo "  $job: done after $(( ($(date +%s)-t0)/60 )) min"; return 0; }
    [ -n "\${s#*/}" ] && [ "\${s#*/}" != 0 ] && { echo "  $job: FAILED"; kubectl -n ${NS} logs "job/$job" --tail=40 || true; return 1; }
    p=$(kubectl -n ${NS} get pods -l job-name="$job" -o jsonpath='{.items[0].status.phase}' 2>/dev/null || true)
    n=$(kubectl get nodeclaims --no-headers 2>/dev/null | wc -l | tr -d ' ')
    echo "  $job: pod \${p:-waiting}, node claims $n, $(( ($(date +%s)-t0)/60 )) min"
    sleep 30
  done
}
job_of() { awk '/^kind: Job/{j=1} j && /^  name:/{print $2; exit}' "$1"; }
run_job_file() {  # applies one Job file and waits for it
  local f=$1 job; job=$(job_of "$f")
  kubectl -n ${NS} delete job "$job" --ignore-not-found >/dev/null
  kubectl apply -f "$f"
  wait_job "$job"
}
agentic_run() {  # the vLLM server the agents call, the trial sandboxes (KEDA), then the GRPO trainer
  step "Agentic RL: vLLM server, trial sandboxes, GRPO trainer"
  local A="$STATE/agentic"; rm -rf "$A"; mkdir -p "$A"
  QUEUE_URL=$(aws sqs get-queue-url --queue-name "$QUEUE_NAME" --query QueueUrl --output text)
  aws sqs purge-queue --queue-url "$QUEUE_URL" 2>/dev/null || true
  aws s3 rm "s3://$BUCKET/runs/agentic/" --recursive --quiet || true
  eval "$(python3 -c "
import json; c = json.load(open('$ROOT/agentic/agentic.json'))
v = c.get('vllm') or {}
print('MODEL_ID=%s MAX_PARALLEL=%d MAX_TURNS=%d MAX_TOKENS=%d MAX_CALLS=%d TRIAL_TIMEOUT=%d TRIAL_CPU=%s RUNTIME_CLASS=%s AGENT_DTYPE=%s AGENT_MAX_LEN=%d AGENT_GPU_MEM=%s AGENT_LORA_RANK=%d' % (c['model'], c['max_parallel'], c['max_turns'], c.get('max_tokens', 512), c.get('max_calls', 14), c['trial_timeout_s'], c['trial_cpu'], c.get('runtime_class') or 'none', v.get('dtype', 'half'), v.get('max_model_len', 16384), v.get('gpu_memory_utilization', 0.85), v.get('max_lora_rank', 16)))")"
  for f in "$ROOT"/agentic/k8s/*.yaml; do
    sed -e "s|YOUR_BUCKET|$BUCKET|g" -e "s|YOUR_REGISTRY|$REGISTRY|g" -e "s|YOUR_REGION|$AWS_REGION|g" -e "s|YOUR_QUEUE_URL|$QUEUE_URL|g" \\
        -e "s|AGENT_MODEL|$MODEL_ID|g" -e "s|AGENT_DTYPE|$AGENT_DTYPE|g" -e "s|AGENT_MAX_LEN|$AGENT_MAX_LEN|g" -e "s|AGENT_GPU_MEM|$AGENT_GPU_MEM|g" -e "s|AGENT_LORA_RANK|$AGENT_LORA_RANK|g" -e "s|GPU_FAMILY|${fams[0] || "g6e"}|g" -e "s|MAX_PARALLEL|$MAX_PARALLEL|g" -e "s|\\"MAX_TURNS\\"|\\"$MAX_TURNS\\"|g" -e "s|\\"MAX_TOKENS\\"|\\"$MAX_TOKENS\\"|g" -e "s|\\"MAX_CALLS\\"|\\"$MAX_CALLS\\"|g" \\
        -e "s|TRIAL_TIMEOUT|$TRIAL_TIMEOUT|g" -e "s|TRIAL_CPU|$TRIAL_CPU|g" -e "s|RUNTIME_CLASS|$RUNTIME_CLASS|g" -e "/runtimeClassName: none/d" -e "s|TRIAL_STEPS|$MAXS|g" "$f" > "$A/$(basename "$f")"
  done
  kubectl apply -f "$A/agent-vllm.yaml"
  echo "  waiting for the vLLM server (a GPU node starts, then the model loads)"
  kubectl -n ${NS} rollout status deploy/vllm-agent --timeout=40m
  kubectl apply -f "$A/trial-scaledjob.yaml"
  kubectl -n ${NS} create configmap agentic-trainer --from-file=trainer.py="$ROOT/agentic/trainer/trainer.py" \\
    --from-file=agentic.json="$ROOT/agentic/agentic.json" --from-file=instructions.json="$ROOT/agentic/tasks/instructions.json" --dry-run=client -o yaml | kubectl apply --server-side --force-conflicts -f -   # server-side: the task list is too big for the last-applied annotation
  run_job_file "$A/trainer-job.yaml" || { kubectl -n ${NS} logs job/agentic-grpo --tail=60 || true; return 1; }
  kubectl -n ${NS} logs job/agentic-grpo | grep -E "^(Agentic GRPO|step |EVAL )" || true
  kubectl delete -f "$A/trial-scaledjob.yaml" --ignore-not-found >/dev/null
  kubectl delete -f "$A/agent-vllm.yaml" --ignore-not-found >/dev/null
}
run_stage() {  # number, file prefix; a Pareto Sweep stage has one Job file per weight, run one after another
  local n=$1 pre=$2
  step "Stage $n"
  for f in "$OUT"/$pre-1-*.yaml; do [ -e "$f" ] || continue; kubectl apply -f "$f"; kubectl -n ${NS} rollout status deploy/vllm-$n --timeout=40m; done
  for f in "$OUT"/$pre-2-*.yaml; do run_job_file "$f" || exit 1; done
  for f in "$OUT"/$pre-1-*.yaml; do [ -e "$f" ] || continue; kubectl delete -f "$f" --ignore-not-found; done
}
${ag ? "agentic_run || exit 1" : stageRuns}
${hasEval ? `step "Evaluation"
for f in "$OUT"/90-evaluation*.yaml; do run_job_file "$f" || exit 1; done
` : ""}${hasServe ? `step "Serving"
kubectl apply -f "$OUT/95-serving.yaml"
echo "  kubectl -n ${NS} port-forward svc/serve-policy 8000:8000   then call http://localhost:8000/v1/chat/completions"
` : ""}
`;
    if (recipe.stages.some(s => s.sweep)) F["deploy/pareto.py"] = `"""Pareto front of the sweep runs: python3 deploy/pareto.py results
Reads each run's metrics (results/stage<N>-w<weight>/out/metrics.jsonl) and averages the last
10 logged values of every per-objective reward. A run is on the front when no other run is at
least as good on every objective and better on one. These are TRAINING rewards; confirm the
chosen point with the evaluation on held-out prompts (results/evaluation-w<weight>/out)."""
import glob, json, os, re, sys

root = sys.argv[1] if len(sys.argv) > 1 else "results"
runs = {}
for path in sorted(glob.glob(os.path.join(root, "stage*-w*", "out", "metrics.jsonl"))):
    run = path.split(os.sep)[-3]
    rows = [json.loads(l) for l in open(path) if l.strip()]
    keys = sorted({k for r in rows for k in r if re.match(r"^(rewards/[^/]+/mean|lagrange/[^/]+/cost|lagrange/objective)$", k)})
    vals = {k: [r[k] for r in rows if k in r][-10:] for k in keys}
    runs[run] = {k: sum(v) / len(v) for k, v in vals.items() if v}
if not runs:
    sys.exit("No sweep runs found under " + root)
objs = sorted({k for r in runs.values() for k in r})
lower = lambda k: k.startswith("lagrange/") and k.endswith("/cost")   # a cost: lower is better
better = lambda a, b, k: (a <= b) if lower(k) else (a >= b)
front = [r for r in runs if not any(all(better(runs[o].get(k, 0), runs[r].get(k, 0), k) for k in objs)
                                    and any(runs[o].get(k, 0) != runs[r].get(k, 0) for k in objs) for o in runs if o != r)]
print("run".ljust(24) + "".join(k.split("/")[1][-15:].rjust(16) for k in objs) + "   on the front")
for r in runs:
    print(r.ljust(24) + "".join(f"{runs[r].get(k, float('nan')):16.3f}" for k in objs) + ("   yes" if r in front else ""))
`;
    F["deploy/stop-buildspec.yml"] = `# The safety timer's job: AWS CodeBuild runs the kit's own teardown.sh (see setup.sh, "Safety timer").
version: 0.2
phases:
  install:
    commands:
      - curl -sL "https://github.com/eksctl-io/eksctl/releases/latest/download/eksctl_Linux_amd64.tar.gz" | tar xz -C /usr/local/bin
      - curl -sLo /usr/local/bin/kubectl "https://dl.k8s.io/release/$(curl -sL https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl" && chmod +x /usr/local/bin/kubectl
  build:
    commands:
      - bash deploy/teardown.sh
`;
    F["deploy/teardown.sh"] = `#!/usr/bin/env bash
# Deletes everything setup.sh created, then checks each service directly.
#   bash deploy/teardown.sh                 keeps the S3 bucket (your results)
#   bash deploy/teardown.sh --delete-bucket also empties and deletes the bucket
source "$(dirname "$0")/common.sh"
TIMER_JOB=\${CODEBUILD_BUILD_ID:+1}   # set when the safety timer runs this in AWS
step "Safety timer"
aws scheduler delete-schedule --name "$SCHEDULE" >/dev/null 2>&1 && echo "cancelled" || echo "none waiting"
step "Workloads and GPU nodes"
if aws eks describe-cluster --name "$CLUSTER_NAME" >/dev/null 2>&1; then
  aws eks update-kubeconfig --name "$CLUSTER_NAME" >/dev/null
  # Remember the cluster's machines, to check afterwards that each one is really gone.
  kubectl get nodes -o jsonpath='{range .items[*]}{.spec.providerID}{"\\n"}{end}' 2>/dev/null | sed 's#.*/##' | grep '^i-' > "$STATE/instances.txt" || true
  kubectl delete namespace ${NS} --ignore-not-found --wait=true --timeout=10m || true
  kubectl delete nodepool ${fams.map(f => "gpu-" + f).join(" ")} --ignore-not-found || true
  for i in $(seq 1 30); do [ "$(kubectl get nodeclaims --no-headers 2>/dev/null | grep -c gpu-)" = 0 ] && break; sleep 10; done
  kubectl delete nodeclass rl-canvas-gpu --ignore-not-found || true
  step "Cluster (about 10 minutes)"
  eksctl delete cluster --name "$CLUSTER_NAME" --region "$AWS_REGION" --wait
  # update-kubeconfig added this cluster to your kubeconfig; remove it so kubectl does not point at a deleted cluster.
  K="arn:aws:eks:$AWS_REGION:$ACCOUNT:cluster/$CLUSTER_NAME"
  if [ "$(kubectl config current-context 2>/dev/null)" = "$K" ]; then kubectl config unset current-context >/dev/null; fi
  kubectl config delete-context "$K" >/dev/null 2>&1 || true; kubectl config delete-cluster "$K" >/dev/null 2>&1 || true; kubectl config unset "users.$K" >/dev/null 2>&1 || true
else echo "no cluster $CLUSTER_NAME"; fi
step "IAM roles, image build, image repository, safety timer job"
ROLES="$POD_ROLE $BUILD_ROLE $SCHED_ROLE"; [ "$AGENTIC" = 1 ] && ROLES="$ROLES $KEDA_ROLE"; [ -z "$TIMER_JOB" ] && ROLES="$ROLES $STOP_ROLE"
for r in $ROLES; do
  if aws iam get-role --role-name "$r" >/dev/null 2>&1; then
    for p in $(aws iam list-role-policies --role-name "$r" --query PolicyNames --output text); do aws iam delete-role-policy --role-name "$r" --policy-name "$p"; done
    aws iam delete-role --role-name "$r" && echo "deleted role $r"
  fi
done
aws codebuild delete-project --name "$BUILD_PROJECT" >/dev/null 2>&1 && echo "deleted CodeBuild project $BUILD_PROJECT" || true
[ -z "$TIMER_JOB" ] && { aws codebuild delete-project --name "$STOP_PROJECT" >/dev/null 2>&1 && echo "deleted CodeBuild project $STOP_PROJECT" || true; }
# The build logs of the image build and of the timer job.
aws logs delete-log-group --log-group-name "/aws/codebuild/$BUILD_PROJECT" >/dev/null 2>&1 && echo "deleted its build logs" || true
[ -z "$TIMER_JOB" ] && { aws logs delete-log-group --log-group-name "/aws/codebuild/$STOP_PROJECT" >/dev/null 2>&1 || true; }
for R in $IMAGES; do aws ecr delete-repository --repository-name $R --force >/dev/null 2>&1 && echo "deleted ECR repository $R" || true; done
if [ "$AGENTIC" = 1 ]; then
  Q=$(aws sqs get-queue-url --queue-name "$QUEUE_NAME" --query QueueUrl --output text 2>/dev/null) && aws sqs delete-queue --queue-url "$Q" && echo "deleted queue $QUEUE_NAME" || true
fi
if [ "\${1:-}" = --delete-bucket ]; then
  step "Bucket"
  aws s3 rm "s3://$BUCKET" --recursive --quiet || true
  aws s3api delete-bucket --bucket "$BUCKET" && echo "deleted $BUCKET" || true
fi
step "Check: what is left"
left=0
aws eks describe-cluster --name "$CLUSTER_NAME" >/dev/null 2>&1 && { echo "cluster still exists"; left=1; }
# Auto Mode machines do not show up in a tag-filtered EC2 search, so each recorded machine is asked for by id.
if [ -s "$STATE/instances.txt" ]; then
  n=$(aws ec2 describe-instances --instance-ids $(cat "$STATE/instances.txt") --query "length(Reservations[].Instances[?State.Name!='terminated' && State.Name!='shutting-down'][])" --output text 2>/dev/null || echo 0)
  [ "$n" != 0 ] && { echo "$n EC2 machines of the cluster still run"; left=1; } || echo "all $(wc -l < "$STATE/instances.txt" | tr -d ' ') machines of the cluster are gone"
fi
aws scheduler get-schedule --name "$SCHEDULE" >/dev/null 2>&1 && { echo "safety timer schedule still exists"; left=1; }
for r in $ROLES; do aws iam get-role --role-name "$r" >/dev/null 2>&1 && { echo "role $r still exists"; left=1; }; done
for R in $IMAGES; do aws ecr describe-repositories --repository-names $R >/dev/null 2>&1 && { echo "ECR repository $R still exists"; left=1; }; done
[ "$AGENTIC" = 1 ] && aws sqs get-queue-url --queue-name "$QUEUE_NAME" >/dev/null 2>&1 && { echo "queue $QUEUE_NAME still exists"; left=1; }
aws codebuild batch-get-projects --names "$BUILD_PROJECT" --query 'projects[0].name' --output text 2>/dev/null | grep -q "$BUILD_PROJECT" && { echo "CodeBuild project still exists"; left=1; }
aws cloudformation describe-stacks --stack-name "eksctl-$CLUSTER_NAME-cluster" >/dev/null 2>&1 && { echo "eksctl CloudFormation stack still exists"; left=1; }
aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1 && echo "bucket $BUCKET kept (results); delete with --delete-bucket"
[ $left = 0 ] && echo "Nothing else is left." || exit 1
`;
    return F;
  }

  return { build, GPU };
});
