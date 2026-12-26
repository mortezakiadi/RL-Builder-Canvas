"""Testing a design's deployment before paying for a training run, in layers.
Each layer proves some things and cannot prove others; the report says which layers passed, failed
or were skipped, so a pass in a cheaper place is never read as a pass on EKS.
  1  the generated files themselves (always run): YAML and JSON parse, every placeholder in the agent
     kit is filled in by run.sh, every Python file compiles
  2  a local kind cluster in Docker: every Kubernetes object is checked by a real API server
     (--dry-run=server), after the add-on definitions the files use (KEDA) are installed
  2b EKS without GPUs: the same dry run against the project's own EKS cluster, plus an IAM check that the
     pods' role may use the bucket, the queue and Bedrock
  3  the agent kit on this computer's CPU with a tiny model (tools/cpu_test/run.py), in its own Python
     environment in ~/.rl-canvas/cpu-test, made the first time: S3 and SQS are a local stand-in, so
     nothing reaches AWS
  4  the real one-step trial on EKS: run.sh trial, then teardown if asked
Layers 2 to 4 are offered only when this computer and account can run them; feasibility() says what
is missing otherwise. Everything runs through Python and Docker, so it works the same on Windows,
Linux and macOS (layers 2b and 4 call the deploy kit's bash scripts, so they need bash).
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
KIND_CLUSTER = "rl-canvas-test"
LAYERS = [
    {"id": "1", "name": "Check the generated files", "always": True, "cost": "free", "time": "seconds",
     "proves": "Every deploy file is well formed: the Kubernetes and JSON files parse, run.sh fills in every placeholder, and the agent kit's Python compiles.",
     "cannot": "Nothing about running: no cluster, no AWS, no GPU."},
    {"id": "2", "name": "Dry run on a local kind cluster", "cost": "free", "time": "about 3 minutes, about 1 GB of disk",
     "proves": "A real Kubernetes API server accepts every object: fields, types and the KEDA add-on's objects.",
     "cannot": "Anything that only EKS has: Auto Mode machine labels, the Nitro Sandbox runtime, Pod Identity, access to S3, SQS and Bedrock, GPU scheduling."},
    {"id": "2b", "name": "Dry run on your EKS cluster, no GPUs", "cost": "the cluster's control plane while it exists; no machines start", "time": "about 1 minute",
     "proves": "EKS itself accepts every object, the runtime and add-ons exist, and the pods' role may use the bucket, the queue and Bedrock.",
     "cannot": "That the pods start, that the model fits, or that training works."},
    {"id": "3", "name": "Agent kit on this computer's CPU", "cost": "free; nothing reaches AWS", "time": "about 5 minutes (the first time also about 15 minutes to install PyTorch and download a 1 GB model), about 5 GB of disk",
     "proves": "The gym, the agent loop, the grader, the reward and the LoRA update run end to end with a tiny model.",
     "cannot": "vLLM serving, loading a new adapter into vLLM, CUDA, half-precision numbers or GPU memory fit."},
    {"id": "4", "name": "One-step trial on EKS with a GPU", "cost": "a GPU machine for about 30 to 60 minutes, plus the cluster", "time": "about 1 hour",
     "proves": "The design really runs: machines start, pods run, the model trains one step and the results come back.",
     "cannot": "How well a full run trains; only the full run shows that."},
]
def _which(*names):
    return {n: shutil.which(n) for n in names}
def _run(cmd, timeout=120, input=None, env=None):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, input=input, env=env)
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except FileNotFoundError:
        return 127, f"{cmd[0]} is not installed"
    except subprocess.TimeoutExpired:
        return 124, f"{' '.join(cmd[:3])} did not finish within {timeout} seconds"
def _free_gb(path):
    return shutil.disk_usage(path).free / 1e9
def _aws_env(profile, region):
    env = dict(os.environ)
    if profile:
        env["AWS_PROFILE"] = profile
    if region:
        env["AWS_REGION"] = env["AWS_DEFAULT_REGION"] = region
    return env
def feasibility(body: dict) -> dict:
    """What each layer needs, and what is missing on this computer and account."""
    profile, region, cluster = body.get("profile"), body.get("region") or "us-west-2", body.get("cluster") or ""
    tools = _which("docker", "kind", "kubectl", "helm", "aws", "bash")
    free = _free_gb(os.path.expanduser("~"))
    docker_ok = bool(tools["docker"]) and _run(["docker", "info", "--format", "{{.ServerVersion}}"], 20)[0] == 0
    try:
        import yaml  # noqa: F401
        yaml_ok = True
    except ImportError:
        yaml_ok = False
    aws_ok, cluster_ok, aws_why = False, False, ""
    if tools["aws"]:
        rc, out = _run(["aws", "sts", "get-caller-identity", "--output", "json"], 30, env=_aws_env(profile, region))
        aws_ok = rc == 0
        aws_why = "" if aws_ok else "AWS credentials for the profile in Account setup"
        if aws_ok and cluster:
            rc, _ = _run(["aws", "eks", "describe-cluster", "--name", cluster, "--query", "cluster.status", "--output", "text"], 30, env=_aws_env(profile, region))
            cluster_ok = rc == 0
    out = []
    for L in LAYERS:
        miss = []
        if L["id"] == "1" and not yaml_ok:
            miss.append("PyYAML in the Python that runs serve.py (pip install pyyaml)")
        if L["id"] == "2":
            if not docker_ok:
                miss.append("Docker, installed and running")
            for t in ("kind", "kubectl", "helm"):
                if not tools[t]:
                    miss.append(f"{t} (see kind.sigs.k8s.io, kubernetes.io/docs/tasks/tools, helm.sh)" if t == "kind" else t)
            if free < 3:
                miss.append(f"3 GB of free disk (now {free:.1f} GB)")
        if L["id"] in ("2b", "4"):
            for t in ("aws", "kubectl", "bash"):
                if not tools[t]:
                    miss.append(t)
            if tools["aws"] and not aws_ok:
                miss.append(aws_why)
            if L["id"] == "2b" and aws_ok and not cluster_ok:
                miss.append(f"the project's EKS cluster{(' ' + cluster) if cluster else ''}: run setup.sh first (it creates the control plane; no machines start until a run)")
            if L["id"] == "4" and not cluster and aws_ok:
                miss.append("a cluster name in Project settings")
        if L["id"] == "3":
            if not body.get("agentic"):
                miss.append("built for agent designs so far (a design with a Runner); other designs come later")
            if free < (2 if os.path.exists(_venv_python()) else 6):
                miss.append(f"{2 if os.path.exists(_venv_python()) else 6} GB of free disk (now {free:.1f} GB)")
            if not os.path.exists(_venv_python()) and sys.version_info < (3, 10):
                miss.append("Python 3.10 or later for serve.py")
        out.append({**L, "feasible": not miss, "missing": miss})
    return {"layers": out, "free_gb": round(free, 1), "os": os.name}
VENV = os.path.join(os.path.expanduser("~"), ".rl-canvas", "cpu-test")
CPU_PACKAGES = ["torch", "transformers>=4.51,<5", "peft>=0.15", "mcp==1.30.0", "openai>=1.60", "boto3>=1.35", "moto[server]>=5", "numpy"]
def _venv_python():
    return os.path.join(VENV, "Scripts", "python.exe") if os.name == "nt" else os.path.join(VENV, "bin", "python")
# ------------------------------------------------------------------ layer 1
PLACEHOLDER = re.compile(r"\b(?:YOUR_[A-Z_]+|AGENT_[A-Z_]+|TRIAL_[A-Z_]+|GPU_FAMILY|RUNTIME_CLASS|MAX_PARALLEL)\b")
def layer1(files: dict) -> dict:
    import yaml
    problems, checked = [], 0
    run_sh = files.get("deploy/run.sh", "")
    for name, text in sorted(files.items()):
        if name.endswith(".json"):
            checked += 1
            try:
                json.loads(text)
            except ValueError as e:
                problems.append(f"{name}: not valid JSON ({e})")
        elif re.search(r"\.ya?ml$", name):
            checked += 1
            try:
                list(yaml.safe_load_all(text))
            except yaml.YAMLError as e:
                problems.append(f"{name}: not valid YAML ({str(e).splitlines()[0]})")
            if name.startswith("agentic/k8s/"):
                tokens = set(PLACEHOLDER.findall(text)) | set(re.findall(r'value: "([A-Z_]+)"', text))
                for t in sorted(tokens):
                    if not re.search(r"s\|[\\\"]*" + t + r"[\\\"]*\|", run_sh):
                        problems.append(f"{name}: {t} is never filled in by run.sh")
        elif name.endswith(".py"):
            checked += 1
            try:
                compile(text, name, "exec")
            except SyntaxError as e:
                problems.append(f"{name}: Python does not compile (line {e.lineno}: {e.msg})")
        elif name.endswith(".sh") and shutil.which("bash"):
            checked += 1
            rc, out = _run(["bash", "-n"], 20, input=text)
            if rc != 0:
                problems.append(f"{name}: bash syntax error ({out.strip()[:160]})")
    return {"ok": not problems, "checked": checked, "problems": problems}
# ------------------------------------------------------------------ layers 2, 2b, 4 run in the background
JOBS: dict = {}
def _write_files(files: dict) -> str:
    d = tempfile.mkdtemp(prefix="rl-canvas-test-")
    for name, text in files.items():
        p = os.path.join(d, name)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
    return d
# Stand-in values for the agent kit's placeholders, so its files can be checked before run.sh fills them in.
STAND_IN = {"YOUR_BUCKET": "test-bucket", "YOUR_REGISTRY": "123456789012.dkr.ecr.us-west-2.amazonaws.com", "YOUR_REGION": "us-west-2",
            "YOUR_QUEUE_URL": "https://sqs.us-west-2.amazonaws.com/123456789012/test", "AGENT_MODEL": "Qwen/Qwen2.5-7B-Instruct",
            "AGENT_DTYPE": "half", "AGENT_MAX_LEN": "16384", "AGENT_GPU_MEM": "0.85", "AGENT_LORA_RANK": "16", "GPU_FAMILY": "g6e",
            "MAX_PARALLEL": "64", "TRIAL_TIMEOUT": "300", "TRIAL_CPU": "0.5", "TRIAL_STEPS": "1", "RUNTIME_CLASS": "isolated-sandbox"}
QUOTED = {"MAX_TURNS": "10", "MAX_TOKENS": "512", "MAX_CALLS": "14"}
def _k8s_files(d):
    """The Kubernetes files: everything under k8s/ and agentic/k8s/ (the agent kit's files with stand-in values)."""
    out = []
    for sub in ("k8s", os.path.join("agentic", "k8s")):
        base = os.path.join(d, sub)
        if not os.path.isdir(base):
            continue
        for n in sorted(os.listdir(base)):
            if not re.search(r"\.ya?ml$", n):
                continue
            f = os.path.join(base, n)
            if sub != "k8s":
                text = open(f, encoding="utf-8").read()
                for k, v in STAND_IN.items():
                    text = re.sub(r"\b" + k + r"\b", v, text)
                for k, v in QUOTED.items():
                    text = text.replace(f'"{k}"', f'"{v}"')
                f = os.path.join(d, "rendered-" + n)
                open(f, "w", encoding="utf-8").write(text)
            out.append(f)
    return out
def _dry_run(job, kube_args, files_dir):
    """kubectl apply --dry-run=server on every Kubernetes file; objects whose kind the cluster does not know are listed apart."""
    failed, unknown, ok = [], [], 0
    import yaml
    for f in _k8s_files(files_dir):
        rel = os.path.relpath(f, files_dir).replace("rendered-", "agentic/k8s/")
        try:
            if not [x for x in yaml.safe_load_all(open(f, encoding="utf-8").read()) if x]:
                job["log"].append(f"{rel}: holds no objects for this design; nothing to check")
                continue
        except yaml.YAMLError:
            pass                          # layer 1 already reports a file that does not parse
        rc, out = _run(["kubectl", *kube_args, "apply", "--dry-run=server", "-f", f], 120)
        out = out.replace(f, rel).replace(files_dir + os.sep, "")
        job["log"].append(f"{rel}: {'accepted' if rc == 0 else 'refused'}")
        if rc == 0:
            ok += 1
        elif "no matches for kind" in out or "ensure CRDs are installed" in out:
            unknown.append(f"{rel}: {out.strip().splitlines()[-1][:200]}")
        else:
            failed.append(f"{rel}: {out.strip().splitlines()[-1][:300]}")
    return ok, failed, unknown
def _layer2(job, files_dir):
    rc, out = _run(["kind", "get", "clusters"], 30)
    if KIND_CLUSTER not in out.split():
        job["log"].append("creating the kind cluster (about a minute)")
        rc, out = _run(["kind", "create", "cluster", "--name", KIND_CLUSTER, "--wait", "120s"], 600)
        if rc != 0:
            return {"ok": False, "problems": [f"kind could not create its cluster: {out.strip()[-300:]}"]}
    ctx = ["--context", f"kind-{KIND_CLUSTER}"]
    job["log"].append("installing KEDA's object definitions")
    _run(["helm", "repo", "add", "kedacore", "https://kedacore.github.io/charts"], 60)
    _run(["helm", "repo", "update", "kedacore"], 120)
    # The KEDA chart keeps its object definitions among its templates, so render it and keep only those.
    import yaml
    rc, rendered = _run(["helm", "template", "keda", "kedacore/keda", "--namespace", "keda"], 180)
    crds = [d for d in yaml.safe_load_all(rendered) if isinstance(d, dict) and d.get("kind") == "CustomResourceDefinition"] if rc == 0 else []
    if not crds:
        return {"ok": False, "problems": [f"could not get KEDA's object definitions from its Helm chart: {rendered.strip()[-200:]}"]}
    rc, out = _run(["kubectl", *ctx, "apply", "--server-side", "-f", "-"], 180, input=yaml.safe_dump_all(crds))
    job["log"].append(f"installed {len(crds)} KEDA object definitions" if rc == 0 else f"KEDA definitions failed: {out.strip()[-200:]}")
    _run(["kubectl", *ctx, "create", "namespace", "rl-canvas"], 30)
    ok, failed, unknown = _dry_run(job, ctx, files_dir)
    notes = [f"{len(unknown)} object(s) use kinds only EKS has; layer 2b checks them"] if unknown else []
    return {"ok": not failed, "accepted": ok, "problems": failed, "eks_only": unknown, "notes": notes}
def _layer2b(job, files_dir, body):
    profile, region, cluster = body.get("profile"), body.get("region") or "us-west-2", body.get("cluster")
    env = _aws_env(profile, region)
    kc = os.path.join(files_dir, "kubeconfig")
    rc, out = _run(["aws", "eks", "update-kubeconfig", "--name", cluster, "--kubeconfig", kc], 60, env=env)
    if rc != 0:
        return {"ok": False, "problems": [f"could not reach the cluster {cluster}: {out.strip()[-200:]}"]}
    ok, failed, unknown = _dry_run(job, ["--kubeconfig", kc], files_dir)
    problems = failed + [f"EKS does not know this kind either: {u}" for u in unknown]
    # The pods' role may use the bucket, the queue and Bedrock.
    rc, arn = _run(["aws", "iam", "get-role", "--role-name", f"rl-canvas-pods-{cluster}", "--query", "Role.Arn", "--output", "text"], 30, env=env)
    if rc == 0:
        cfg = dict(re.findall(r"^([A-Z_]+)=(.*)$", open(os.path.join(files_dir, "deploy", "config.env")).read(), re.M)) if os.path.exists(os.path.join(files_dir, "deploy", "config.env")) else {}
        acct = _run(["aws", "sts", "get-caller-identity", "--query", "Account", "--output", "text"], 30, env=env)[1].strip()
        bucket = cfg.get("BUCKET") or f"rl-canvas-{acct}-{region}"
        checks = [("s3:GetObject", f"arn:aws:s3:::{bucket}/*"), ("s3:PutObject", f"arn:aws:s3:::{bucket}/*")]
        if any(n.startswith("agentic/") for n in os.listdir(files_dir)) or os.path.isdir(os.path.join(files_dir, "agentic")):
            q = f"arn:aws:sqs:{region}:{acct}:rl-canvas-trials-{cluster}"
            checks += [("sqs:SendMessage", q), ("sqs:ReceiveMessage", q)]
        if "bedrock" in json.dumps(body.get("needs", {})).lower():
            checks.append(("bedrock:InvokeModel", "*"))
        denied = []
        for act, res in checks:
            rc2, dec = _run(["aws", "iam", "simulate-principal-policy", "--policy-source-arn", arn.strip(), "--action-names", act,
                             "--resource-arns", res, "--query", "EvaluationResults[0].EvalDecision", "--output", "text"], 60, env=env)
            if dec.strip() != "allowed":
                denied.append(f"{act} on {res} ({dec.strip() or 'no answer'})")
        problems += [f"the pods' role may not use {d}" for d in denied]
        job["log"].append(f"IAM: {len(checks) - len(denied)} of {len(checks)} actions allowed for the pods' role")
    else:
        job["log"].append("IAM: the pods' role does not exist yet (setup.sh creates it); skipped")
    return {"ok": not problems, "accepted": ok, "problems": problems}
def _layer3(job, files_dir):
    py = _venv_python()
    if not os.path.exists(py):
        job["log"].append("making the Python environment for this layer (only the first time; about 15 minutes)")
        rc, out = _run([sys.executable, "-m", "venv", VENV], 300)
        if rc == 0:
            rc, out = _run([py, "-m", "pip", "install", "-q", *CPU_PACKAGES], 3600)
        if rc != 0:
            return {"ok": False, "problems": [f"could not install the packages: {out.strip()[-300:]}"]}
    job["log"].append("running the agent kit on this computer's CPU with a tiny model (about 5 minutes)")
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tools", "cpu_test", "run.py")
    rc, out = _run([py, script, files_dir], 7200, env={**os.environ, "PYTHONUNBUFFERED": "1"})
    try:
        r = json.load(open(os.path.join(files_dir, "report.json")))
    except (OSError, ValueError):
        return {"ok": False, "problems": [f"the CPU run stopped without a report: {out.strip()[-400:]}"]}
    parts = r.get("parts", {})
    problems = [f"{k}: {v}" for k, v in parts.items() if v != "ok"] + ([r["error"]] if r.get("error") else [])
    st = r.get("step", {})
    notes = [f"{r.get('tries', 0)} tries, tool calls per try {r.get('tool_calls_per_try')}, rewards {r.get('rewards')}; "
             f"the training step updated the LoRA adapter on {st.get('trained_tokens', 0)} tokens in {r.get('minutes')} minutes, with {r.get('model')}."] + r.get("notes", [])
    job["log"] += [f"{k}: {v}" for k, v in parts.items()]
    return {"ok": bool(r.get("ok")) and not problems, "problems": problems, "notes": notes}
def _layer4(job, files_dir, body):
    env = _aws_env(body.get("profile"), body.get("region") or "us-west-2")
    log_path = os.path.join(files_dir, "trial.log")
    steps = [["bash", "deploy/setup.sh"], ["bash", "deploy/run.sh", "trial"]] + ([["bash", "deploy/teardown.sh"]] if body.get("teardown", True) else [])
    for cmd in steps:
        job["log"].append(f"running {' '.join(cmd[1:])}")
        with open(log_path, "a") as lf:
            p = subprocess.run(cmd, cwd=files_dir, env=env, stdout=lf, stderr=subprocess.STDOUT, timeout=4 * 3600)
        if p.returncode != 0:
            tail = open(log_path).read()[-1500:]
            if cmd[1] != "deploy/teardown.sh" and body.get("teardown", True):
                subprocess.run(["bash", "deploy/teardown.sh"], cwd=files_dir, env=env, capture_output=True, timeout=3600)
            return {"ok": False, "problems": [f"{' '.join(cmd[1:])} failed; the last lines of its log: {tail}"]}
    return {"ok": True, "problems": [], "notes": [f"the trial's full log is in {log_path}"]}
def start(body: dict) -> dict:
    """Runs the chosen layers in order in the background; layer 1 always runs first."""
    files = body.get("files") or {}
    chosen = [x for x in body.get("layers", []) if x in ("2", "2b", "3", "4")]
    jid = uuid.uuid4().hex[:10]
    job = {"id": jid, "status": "running", "log": [], "results": {}, "started": time.time(), "chosen": chosen}
    JOBS[jid] = job
    def work():
        try:
            job["results"]["1"] = layer1(files)
            if not job["results"]["1"]["ok"]:
                job["log"].append("layer 1 found problems; the other layers were not run")
                return
            d = _write_files(files)
            for lid in chosen:
                job["log"].append(f"layer {lid} started")
                job["results"][lid] = {"2": lambda: _layer2(job, d), "2b": lambda: _layer2b(job, d, body), "3": lambda: _layer3(job, d), "4": lambda: _layer4(job, d, body)}[lid]()
                if not job["results"][lid]["ok"]:
                    job["log"].append(f"layer {lid} found problems; later layers were not run")
                    break
        except Exception as e:
            job["error"] = f"{type(e).__name__}: {str(e)[:300]}"
        finally:
            job["status"] = "done"
            job["ended"] = time.time()
    threading.Thread(target=work, daemon=True).start()
    return {"id": jid}
def status(jid: str) -> dict:
    j = JOBS.get(jid)
    return j if j else {"error": "no such test"}
def cleanup_kind() -> dict:
    rc, out = _run(["kind", "delete", "cluster", "--name", KIND_CLUSTER], 300)
    return {"ok": rc == 0, "output": out[-300:]}
