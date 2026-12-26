"""Layer 3: the agent kit end to end on this computer's CPU, with a tiny model and no AWS.
    python run.py FILES_DIR [--model Qwen/Qwen2.5-0.5B-Instruct]
FILES_DIR holds the deploy kit the canvas generated (agentic/...). Everything the kit's pods do runs
here, from the kit's own files:
  a local stand-in for S3 and SQS (moto server)  instead of the bucket and the queue
  cpu_llm.py                                       instead of the vLLM server
  agentic/runner/vllm_sync.py                      the weight-sync sidecar, pointed at the stand-in
  one "pod" at a time: fetch.py, gym/server.py, agent/agent.py, verify.py (+ collect)
  agentic/trainer/trainer.py in trial mode (RLC_MAX_STEPS=1): evaluate, one GRPO step, evaluate
AWS_ENDPOINT_URL points every AWS call at the local stand-in, so nothing reaches a real account.
The rule judge needs Amazon Bedrock, so it is switched off here and the report says so.
Writes report.json in FILES_DIR and exits 0 only if the trainer finished its step.
"""
import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
ap = argparse.ArgumentParser()
ap.add_argument("files")
ap.add_argument("--model", default="Qwen/Qwen2.5-0.5B-Instruct")
ap.add_argument("--max-tokens", type=int, default=256)
ap.add_argument("--turns", type=int, default=4)
a = ap.parse_args()
D, K = os.path.abspath(a.files), os.path.join(os.path.abspath(a.files), "agentic")
PY, HERE = sys.executable, os.path.dirname(os.path.abspath(__file__))
LOG = open(os.path.join(D, "cpu_test.log"), "w")
def say(*x):
    print(*x, flush=True); LOG.write(" ".join(map(str, x)) + "\n"); LOG.flush()
def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p
def wait_port(p, secs):
    end = time.time() + secs
    while time.time() < end:
        try:
            socket.create_connection(("127.0.0.1", p), 1).close(); return True
        except OSError:
            time.sleep(0.5)
    return False
procs = []
def start(cmd, env, name):
    p = subprocess.Popen(cmd, env=env, stdin=subprocess.DEVNULL, stdout=LOG, stderr=subprocess.STDOUT, cwd=os.path.dirname(cmd[1]) if len(cmd) > 1 and cmd[1].endswith(".py") else None)
    procs.append(p); say(f"started {name}"); return p
def stop_all():
    for p in procs:
        if p.poll() is None:
            p.send_signal(signal.SIGTERM)
    time.sleep(1)
    for p in procs:
        if p.poll() is None:
            p.kill()
report = {"model": a.model, "parts": {}, "notes": ["the rule judge (Amazon Bedrock) is switched off in this test"]}
try:
    ports = {k: free_port() for k in ("aws", "llm", "sync")}
    env = {k: v for k, v in os.environ.items() if not k.startswith("AWS_")}
    env.update(AWS_ACCESS_KEY_ID="test", AWS_SECRET_ACCESS_KEY="test", AWS_REGION="us-west-2", AWS_DEFAULT_REGION="us-west-2",
               AWS_ENDPOINT_URL=f"http://127.0.0.1:{ports['aws']}", PYTHONUNBUFFERED="1", TOKENIZERS_PARALLELISM="false")
    # 1. the stand-in for S3 and SQS
    moto = shutil.which("moto_server", path=os.path.dirname(PY)) or "moto_server"     # moto_server.exe on Windows
    start([moto, "-p", str(ports["aws"])], env, "the S3 and SQS stand-in")
    if not wait_port(ports["aws"], 30):
        raise RuntimeError("the S3 and SQS stand-in did not start")
    import boto3
    s3 = boto3.client("s3", endpoint_url=env["AWS_ENDPOINT_URL"], region_name="us-west-2", aws_access_key_id="test", aws_secret_access_key="test")
    sqs = boto3.client("sqs", endpoint_url=env["AWS_ENDPOINT_URL"], region_name="us-west-2", aws_access_key_id="test", aws_secret_access_key="test")
    bucket = "cpu-test"
    s3.create_bucket(Bucket=bucket, CreateBucketConfiguration={"LocationConstraint": "us-west-2"})
    queue = sqs.create_queue(QueueName="trials", Attributes={"VisibilityTimeout": "900"})["QueueUrl"]
    env.update(BUCKET=bucket, QUEUE_URL=queue)
    report["parts"]["S3 and SQS stand-in"] = "ok"
    # 2. the trainer's config: the design's own, with a tiny model and the smallest trial
    cfg = tempfile.mkdtemp(prefix="cfg-")
    C = json.load(open(os.path.join(K, "agentic.json")))
    report["design"] = {k: C.get(k) for k in ("loss_type", "lora", "epsilon", "num_iterations", "max_grad_norm", "mask_tool_tokens", "context", "lr")}
    C.update(model=a.model, tasks_per_step=1, group_size=2, eval_trials=1, max_turns=a.turns, max_tokens=a.max_tokens, wait_seconds=3600, dtype="float32",
             gradient_checkpointing=False)
    C["reward"]["rules"]["enabled"] = False
    # A tiny model's tries often all score the same, and GRPO skips such a group, so the update would
    # never run. "none" trains every try with its own score, which exercises the same update code.
    C["reward"]["normalize"] = "none"
    report["notes"].append('the reward\'s group step is set to "none" so the training update runs even when every try scores the same')
    json.dump(C, open(os.path.join(cfg, "agentic.json"), "w"))
    shutil.copy(os.path.join(K, "tasks", "instructions.json"), cfg)
    # 3. the stand-in model server and the kit's own weight-sync sidecar
    llm = start([PY, os.path.join(HERE, "cpu_llm.py"), "--model", a.model, "--port", str(ports["llm"])], env, "the stand-in model server (downloads the model the first time)")
    if not wait_port(ports["llm"], 1200):
        raise RuntimeError("the stand-in model server did not start (see cpu_test.log)")
    report["parts"]["model server stand-in"] = "ok"
    adapters = tempfile.mkdtemp(prefix="adapters-")
    start([PY, os.path.join(K, "runner", "vllm_sync.py")], {**env, "ADAPTERS_DIR": adapters, "VLLM_URL": f"http://127.0.0.1:{ports['llm']}", "SYNC_PORT": str(ports["sync"])}, "the kit's weight-sync sidecar")
    wait_port(ports["sync"], 30)
    # 4. one pod at a time, as the ScaledJob would start them
    done = threading.Event(); pods = {"ran": 0, "rewards": [], "stops": []}
    def pod_loop():
        while not done.is_set():
            logs = tempfile.mkdtemp(prefix="pod-")
            e = {**env, "LOGS_DIR": logs, "INSTRUCTIONS": os.path.join(K, "tasks", "instructions.json")}
            subprocess.run([PY, os.path.join(K, "runner", "fetch.py")], env=e, stdin=subprocess.DEVNULL, stdout=LOG, stderr=subprocess.STDOUT, cwd=os.path.join(K, "runner"))
            if not os.path.exists(os.path.join(logs, "task.json")):
                continue
            task = json.load(open(os.path.join(logs, "task.json")))
            if task.get("skip"):
                continue
            gp = free_port()
            gym = subprocess.Popen([PY, os.path.join(K, "gym", "server.py")], env={**e, "GYM_PORT": str(gp), "MAX_CALLS": str(C.get("max_calls", 14)),
                                   "INCIDENTS": os.path.join(K, "tasks", "incidents.json")}, stdin=subprocess.DEVNULL, stdout=LOG, stderr=subprocess.STDOUT, cwd=os.path.join(K, "gym"))
            wait_port(gp, 60)
            subprocess.run([PY, os.path.join(K, "agent", "agent.py")], env={**e, "GYM_URL": f"http://127.0.0.1:{gp}/mcp",
                           "LLM_BASE_URL": f"http://127.0.0.1:{ports['llm']}/v1", "MAX_TURNS": str(a.turns), "MAX_TOKENS": str(a.max_tokens)},
                           stdin=subprocess.DEVNULL, stdout=LOG, stderr=subprocess.STDOUT, cwd=os.path.join(K, "agent"), timeout=1800)
            gym.terminate(); gym.wait(10)
            subprocess.run([PY, os.path.join(K, "runner", "verify.py")], env={**e, "TRUTH_FILE": os.path.join(K, "tasks", "ground_truth.json")},
                           stdin=subprocess.DEVNULL, stdout=LOG, stderr=subprocess.STDOUT, cwd=os.path.join(K, "runner"))
            r = os.path.join(logs, "verifier", "reward.json")
            if os.path.exists(r):
                rr = json.load(open(r)); pods["rewards"].append(rr["reward"]); pods["stops"].append(rr["stop_reason"]); pods.setdefault("calls", []).append(len(rr["tool_calls"]))
            pods["ran"] += 1
            say(f"try {pods['ran']} done: {task['task_id']} trial {task['trial']}, reward {pods['rewards'][-1] if pods['rewards'] else '?'}")
            shutil.rmtree(logs, ignore_errors=True)
    threading.Thread(target=pod_loop, daemon=True).start()
    # 5. the kit's trainer, trial mode: evaluate, one GRPO step, evaluate
    say("the trainer starts: evaluate, one training step, evaluate")
    t0 = time.time()
    tr = subprocess.run([PY, os.path.join(K, "trainer", "trainer.py")], env={**env, "CFG_DIR": cfg, "RLC_MAX_STEPS": "1",
                        "SYNC_URL": f"http://127.0.0.1:{ports['sync']}/sync"}, stdin=subprocess.DEVNULL, stdout=LOG, stderr=subprocess.STDOUT, cwd=os.path.join(K, "trainer"), timeout=7200)
    done.set()
    keys = [o["Key"] for o in s3.list_objects_v2(Bucket=bucket, Prefix="").get("Contents", [])]
    step = next((k for k in keys if k.endswith("metrics/step-0001.json")), None)
    report["trainer_exit"] = tr.returncode
    report["minutes"] = round((time.time() - t0) / 60, 1)
    report["tries"] = pods["ran"]; report["rewards"] = pods["rewards"]; report["stop_reasons"] = pods["stops"]
    if step:
        report["step"] = json.loads(s3.get_object(Bucket=bucket, Key=step)["Body"].read())
    report["parts"].update({"gym, agent loop and grader": "ok" if pods["ran"] else "no tries ran",
                            "agent called the gym's tools": "ok" if sum(pods.get("calls", [])) else "no tool call in any try",
                            "trainer: reward, GRPO step and LoRA update": "ok" if step and report.get("step", {}).get("trained_tokens", 0) > 0 else ("finished, but trained no tokens" if step else "did not finish its step"),
                            "weight sync into the model server": "ok" if any("policy/v0001" in k for k in keys) else "no adapter published"})
    report["tool_calls_per_try"] = pods.get("calls", [])
    report["ok"] = tr.returncode == 0 and all(v == "ok" for v in report["parts"].values())
except Exception as e:
    report["ok"] = False; report["error"] = f"{type(e).__name__}: {e}"
finally:
    stop_all()
    json.dump(report, open(os.path.join(D, "report.json"), "w"), indent=1)
    say(json.dumps(report)[:2000])
sys.exit(0 if report.get("ok") else 1)
