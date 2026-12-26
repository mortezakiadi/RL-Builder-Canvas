"""Serve the canvas and, optionally, run exported training scripts on this machine.

    python3 serve.py                      # http://127.0.0.1:8765/
    python3 serve.py --port 9000 --python /path/to/venv/bin/python
    python3 serve.py --aws-profile admin       # enables the chat (Amazon Bedrock)

The page works without this file (any static server will do). With it, the
"Run" dialog can start the exported TRL script as a local process, stream its
log, and draw the training metrics on the trainer parts of the canvas.

Safety: it listens on 127.0.0.1 only and refuses requests whose Host or Origin
is not this server, so another website open in your browser cannot start a
run. It runs only the script the canvas generated, in its own folder under
runs/. It is still your machine running Python code: read the script first.
Standard library only, except the chat, which needs boto3 and AWS credentials
that can call Amazon Bedrock. The model, region and profile are settings
(--chat-model, --region, --aws-profile or RLC_CHAT_MODEL, RLC_AWS_REGION,
RLC_AWS_PROFILE); nothing about an account is stored in the code.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.abspath(__file__))
RUNS = os.path.join(ROOT, "runs")
RUN_ID = re.compile(r"^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$")
PACKAGES = ["torch", "transformers", "trl", "datasets", "peft", "accelerate", "math_verify"]
MAX_SCRIPT = 400_000
LOG_TAIL = 12_000

CHAT = {"model": os.environ.get("RLC_CHAT_MODEL", "us.anthropic.claude-sonnet-5-5"),
        "region": os.environ.get("RLC_AWS_REGION", "us-west-2"),
        "profile": os.environ.get("RLC_AWS_PROFILE") or None}
MAX_CHAT_MESSAGES, MAX_CHAT_TEXT, MAX_CONTEXT = 40, 24_000, 160_000
MAX_FILES, MAX_TOOL_ROUNDS = 1_500_000, 8  # the design's generated files the tutor may read, and its reads per reply
# Your designs are saved as files in your home folder, never inside this repository,
# so they survive restarts, other ports and a cleared browser, and are never pushed.
HOME = os.environ.get("RLC_HOME") or os.path.join(os.path.expanduser("~"), ".rl-canvas")
DESIGNS = os.path.join(HOME, "designs")
MAX_DESIGN = 2_000_000


def design_file(name: str) -> str:
    slug = re.sub(r"[^\w .-]+", "-", str(name)).strip(" .-")[:80] or "Untitled"
    return os.path.join(DESIGNS, slug + ".json")


def write_private(path: str, obj) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def list_designs() -> list:
    out = []
    if os.path.isdir(DESIGNS):
        for fn in os.listdir(DESIGNS):
            if fn.endswith(".json"):
                try:
                    d = json.load(open(os.path.join(DESIGNS, fn), encoding="utf-8"))
                    out.append({"name": d.get("name"), "saved_at": d.get("saved_at"), "parts": len((d.get("graph") or {}).get("nodes") or [])})
                except Exception:
                    continue
    return sorted(out, key=lambda d: d.get("saved_at") or "", reverse=True)
_bedrock = None
_procs: dict[str, subprocess.Popen] = {}
_lock = threading.Lock()
_pkg_cache: dict = {}


def check_packages(python: str) -> dict:
    if python in _pkg_cache:
        return _pkg_cache[python]
    code = ("import importlib, json\nout={}\nfor m in %r:\n"
            "    try:\n        mod=importlib.import_module(m); out[m]=getattr(mod,'__version__','installed')\n"
            "    except Exception: out[m]=None\nprint(json.dumps(out))") % (PACKAGES,)
    try:
        r = subprocess.run([python, "-c", code], capture_output=True, text=True, timeout=60)
        res = json.loads(r.stdout.strip().splitlines()[-1]) if r.returncode == 0 and r.stdout.strip() else {m: None for m in PACKAGES}
    except Exception:
        res = {m: None for m in PACKAGES}
    _pkg_cache[python] = res
    return res


def chat_available() -> bool:
    try:
        import boto3  # noqa: F401
        return True
    except ImportError:
        return False


def bedrock():
    global _bedrock
    if _bedrock is None:
        import boto3
        from botocore.config import Config
        sess = boto3.Session(profile_name=CHAT["profile"]) if CHAT["profile"] else boto3.Session()
        _bedrock = sess.client("bedrock-runtime", region_name=CHAT["region"], config=Config(read_timeout=180, retries={"max_attempts": 2}))
    return _bedrock


# The tutor reads the files this design generates (everything Deploy and Export code would give)
# through three tools, instead of being sent all of them in every message.
FILE_TOOLS = [
    {"toolSpec": {"name": "list_files", "description": "List every file the Deploy and Export code buttons generate for the design on the canvas right now, with its size in lines.",
                  "inputSchema": {"json": {"type": "object", "properties": {}}}}},
    {"toolSpec": {"name": "read_file", "description": "Read one generated file. Long files come in pieces: pass start_line to read further.",
                  "inputSchema": {"json": {"type": "object", "properties": {"path": {"type": "string"}, "start_line": {"type": "integer"}}, "required": ["path"]}}}},
    {"toolSpec": {"name": "search_files", "description": "Find lines containing a word or phrase (not case-sensitive) in all generated files. Returns path, line number and the line.",
                  "inputSchema": {"json": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}}}},
]
def run_file_tool(name: str, args: dict, files: dict) -> str:
    if name == "list_files":
        return "\n".join(f"{p} ({v.count(chr(10)) + 1} lines)" for p, v in sorted(files.items())) or "(no files: the canvas is empty)"
    if name == "read_file":
        path = str(args.get("path", ""))
        if path not in files:
            return f"No file {path!r}. Files: " + ", ".join(sorted(files))
        lines, start = files[path].split("\n"), max(1, int(args.get("start_line") or 1))
        piece = lines[start - 1:start - 1 + 400]
        more = f"\n... ({len(lines) - (start - 1 + len(piece))} more lines; read again with start_line={start + len(piece)})" if start - 1 + len(piece) < len(lines) else ""
        return "\n".join(f"{start + i}: {l}" for i, l in enumerate(piece)) + more
    if name == "search_files":
        q = str(args.get("text", "")).lower()
        hits = [f"{p}:{i + 1}: {l.strip()[:200]}" for p, v in sorted(files.items()) for i, l in enumerate(v.split("\n")) if q and q in l.lower()]
        return "\n".join(hits[:80]) + (f"\n... {len(hits) - 80} more" if len(hits) > 80 else "") if hits else f"No line contains {q!r}."
    return f"unknown tool {name}"
def chat_call(catalog: str, messages: list, files: dict | None = None) -> dict:
    """One tutor reply. The fixed instructions and the catalog are cacheable; the canvas
    snapshot travels in the latest user message."""
    with open(os.path.join(ROOT, "host", "chat_system.md")) as f:
        instructions = f.read()
    system = [{"text": instructions}, {"text": "## Catalog\n" + catalog}, {"cachePoint": {"type": "default"}}]
    msgs = []
    for m in messages[-MAX_CHAT_MESSAGES:]:
        role = "assistant" if m.get("role") == "assistant" else "user"
        text = str(m.get("text") or "")[:MAX_CHAT_TEXT] or "(empty)"
        if msgs and msgs[-1]["role"] == role:  # Bedrock wants alternating turns
            msgs[-1]["content"][0]["text"] += "\n\n" + text
        else:
            msgs.append({"role": role, "content": [{"text": text}]})
    if not msgs or msgs[0]["role"] != "user":
        msgs.insert(0, {"role": "user", "content": [{"text": "(start)"}]})
    extra = {"toolConfig": {"tools": FILE_TOOLS}} if files else {}
    reads = []
    for _round in range(MAX_TOOL_ROUNDS + 1):
        r = bedrock().converse(modelId=CHAT["model"], system=system, messages=msgs,
                               inferenceConfig={"maxTokens": 2500},
                               additionalModelRequestFields={"thinking": {"type": "between_tools"}}, **extra)
        out = r["output"]["message"]
        uses = [b["toolUse"] for b in out["content"] if "toolUse" in b]
        if r.get("stopReason") != "tool_use" or not uses:
            break
        msgs.append(out)
        results = []
        for u in uses:
            reads.append({"tool": u["name"], "input": u.get("input", {})})
            res = run_file_tool(u["name"], u.get("input") or {}, files) if _round < MAX_TOOL_ROUNDS else "No more reads for this reply; answer with what you have."
            results.append({"toolResult": {"toolUseId": u["toolUseId"], "content": [{"text": res[:30_000]}]}})
        msgs.append({"role": "user", "content": results})
    text = "\n".join(b["text"] for b in out["content"] if "text" in b) or "I read the files but ran out of reads before writing an answer. Ask again, naming the file or setting you mean."
    return {"text": text, "stop": r.get("stopReason"), "usage": r.get("usage", {}), "model": CHAT["model"], "reads": reads}


def read_meta(run_id: str) -> dict:
    with open(os.path.join(RUNS, run_id, "meta.json")) as f:
        return json.load(f)


def write_meta(run_id: str, meta: dict) -> None:
    tmp = os.path.join(RUNS, run_id, "meta.json.tmp")
    with open(tmp, "w") as f:
        json.dump(meta, f, indent=1)
    os.replace(tmp, os.path.join(RUNS, run_id, "meta.json"))


def refresh_status(run_id: str, meta: dict) -> dict:
    p = _procs.get(run_id)
    if meta.get("status") == "running":
        if p is None:
            meta["status"] = "lost"  # server restarted while it ran
            write_meta(run_id, meta)
        elif p.poll() is not None:
            meta["status"] = "finished" if p.returncode == 0 else ("stopped" if meta.get("stop_requested") else "failed")
            meta["returncode"] = p.returncode
            meta["ended_at"] = time.time()
            write_meta(run_id, meta)
            _procs.pop(run_id, None)
    return meta


def read_metrics(run_id: str) -> list:
    path = os.path.join(RUNS, run_id, "metrics.jsonl")
    out = []
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                try:
                    out.append(json.loads(line))
                except json.JSONDecodeError:
                    pass  # a line still being written
    return out


def log_tail(run_id: str) -> str:
    path = os.path.join(RUNS, run_id, "log.txt")
    if not os.path.exists(path):
        return ""
    with open(path, "rb") as f:
        f.seek(0, os.SEEK_END)
        size = f.tell()
        f.seek(max(0, size - LOG_TAIL))
        return f.read().decode("utf-8", "replace")


class Handler(SimpleHTTPRequestHandler):
    server_version = "RLCanvas/1"
    python = sys.executable
    port = 8765

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        # Always revalidate static files, so an updated app is never served from a stale browser cache.
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):  # keep the terminal quiet except for API calls
        if self.path.startswith("/api/"):
            sys.stderr.write("%s %s\n" % (self.command, self.path))

    # ---- request guards -------------------------------------------------
    def _allowed(self) -> bool:
        ok_hosts = {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}
        if self.headers.get("Host") not in ok_hosts:
            return False
        origin = self.headers.get("Origin")
        if origin and urlparse(origin).netloc not in ok_hosts:
            return False
        return True

    def _json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_SCRIPT + MAX_FILES + 10_000:
            raise ValueError("request too large")
        return json.loads(self.rfile.read(n) or b"{}")

    # ---- routes ----------------------------------------------------------
    def do_GET(self):
        if not self.path.startswith("/api/"):
            if self.path.startswith("/runs/"):
                return self.send_error(HTTPStatus.NOT_FOUND)  # run folders are read through the API only
            return super().do_GET()
        if not self._allowed():
            return self._json({"error": "forbidden"}, 403)
        u = urlparse(self.path)
        if u.path == "/api/status":
            return self._json({"runner": True, "python": self.python, "packages": check_packages(self.python),
                               "chat": {"available": chat_available(), "model": CHAT["model"], "region": CHAT["region"]},
                               "active": [rid for rid, p in _procs.items() if p.poll() is None]})
        if u.path == "/api/test/status":
            import deploy_test
            return self._json(deploy_test.status((parse_qs(u.query).get("id") or [""])[0]))
        if u.path == "/api/runs":
            os.makedirs(RUNS, exist_ok=True)
            items = []
            for rid in sorted(os.listdir(RUNS), reverse=True)[:30]:
                if RUN_ID.match(rid) and os.path.exists(os.path.join(RUNS, rid, "meta.json")):
                    items.append(refresh_status(rid, read_meta(rid)))
            return self._json({"runs": items})
        if u.path == "/api/designs":
            return self._json({"designs": list_designs(), "folder": DESIGNS})
        if u.path == "/api/design":
            name = (parse_qs(u.query).get("name") or [""])[0]
            f = design_file(name)
            if not name or not os.path.exists(f):
                return self._json({"error": "no such design"}, 404)
            return self._json(json.load(open(f, encoding="utf-8")))
        if u.path == "/api/account":
            import setup_api
            return self._json(setup_api.get_account())
        if u.path == "/api/autosave":
            f = os.path.join(HOME, "autosave.json")
            return self._json(json.load(open(f, encoding="utf-8")) if os.path.exists(f) else {})
        m = re.match(r"^/api/runs/([^/]+)$", u.path)
        if m and RUN_ID.match(m.group(1)) and os.path.isdir(os.path.join(RUNS, m.group(1))):
            rid = m.group(1)
            with _lock:
                meta = refresh_status(rid, read_meta(rid))
            return self._json({**meta, "log": log_tail(rid), "metrics": read_metrics(rid)})
        return self._json({"error": "not found"}, 404)

    def do_POST(self):
        if not self._allowed():
            return self._json({"error": "forbidden"}, 403)
        u = urlparse(self.path)
        try:
            body = self._body()
        except Exception as e:
            return self._json({"error": f"bad request: {e}"}, 400)
        if u.path == "/api/run":
            return self._start(body)
        if u.path == "/api/chat":
            return self._chat(body)
        if u.path in ("/api/design", "/api/autosave", "/api/design/delete"):
            return self._design(u.path, body)
        if u.path in ("/api/test/feasibility", "/api/test/start", "/api/test/kind-cleanup"):
            import deploy_test
            fn = {"/api/test/feasibility": deploy_test.feasibility, "/api/test/start": deploy_test.start,
                  "/api/test/kind-cleanup": lambda b: deploy_test.cleanup_kind()}[u.path]
            try:
                return self._json(fn(body))
            except Exception as e:
                return self._json({"error": f"{type(e).__name__}: {str(e)[:200]}"}, 502)
        if u.path in ("/api/account", "/api/account/check", "/api/project/check", "/api/data/preview"):
            import setup_api
            fn = {"/api/account": setup_api.save_account, "/api/account/check": setup_api.check_account,
                  "/api/project/check": setup_api.check_folder, "/api/data/preview": setup_api.preview}[u.path]
            try:
                return self._json(fn(body))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            except Exception as e:
                return self._json({"error": f"{type(e).__name__}: {str(e)[:200]}"}, 502)
        m = re.match(r"^/api/runs/([^/]+)/stop$", u.path)
        if m and RUN_ID.match(m.group(1)):
            return self._stop(m.group(1))
        return self._json({"error": "not found"}, 404)

    def _start(self, body):
        script = body.get("script")
        if not isinstance(script, str) or not script.strip() or len(script) > MAX_SCRIPT:
            return self._json({"error": "script missing or too large"}, 400)
        opts = body.get("options") or {}
        env = os.environ.copy()
        try:
            if opts.get("trial", True):
                env["RLC_SMOKE"] = "1"
                env["RLC_MAX_STEPS"] = str(max(1, min(int(opts.get("max_steps", 5)), 10_000)))
                env["RLC_TRAIN_ROWS"] = str(max(1, min(int(opts.get("train_rows", 32)), 10_000_000)))
                model = str(opts.get("model") or "").strip()
                if model:
                    if not re.match(r"^[\w./-]{1,200}$", model):
                        return self._json({"error": "model id has unexpected characters"}, 400)
                    env["RLC_MODEL"] = model
        except (TypeError, ValueError):
            return self._json({"error": "bad options"}, 400)
        with _lock:
            if any(p.poll() is None for p in _procs.values()):
                return self._json({"error": "a run is already active; stop it first"}, 409)
            rid = time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3)
            d = os.path.join(RUNS, rid)
            os.makedirs(d)
            with open(os.path.join(d, "train_trl.py"), "w") as f:
                f.write(script)
            env["RLC_METRICS_FILE"] = os.path.join(d, "metrics.jsonl")
            env["PYTHONUNBUFFERED"] = "1"
            env.setdefault("TOKENIZERS_PARALLELISM", "false")
            log = open(os.path.join(d, "log.txt"), "wb")
            p = subprocess.Popen([self.python, "-u", "train_trl.py"], cwd=d, env=env, stdout=log, stderr=subprocess.STDOUT,
                                 start_new_session=True)
            log.close()
            _procs[rid] = p
            meta = {"id": rid, "name": str(body.get("name") or "Untitled")[:120], "status": "running", "started_at": time.time(),
                    "pid": p.pid, "options": {k: v for k, v in env.items() if k.startswith("RLC_") and k != "RLC_METRICS_FILE"},
                    "stages": body.get("stages") or []}
            write_meta(rid, meta)
        return self._json(meta)

    def _chat(self, body):
        if not chat_available():
            return self._json({"error": "The chat needs boto3 in the Python that runs serve.py (pip install boto3)."}, 503)
        catalog, messages, files = body.get("catalog"), body.get("messages"), body.get("files") or {}
        if not isinstance(catalog, str) or len(catalog) > MAX_CONTEXT or not isinstance(messages, list) or not messages:
            return self._json({"error": "bad chat request"}, 400)
        if not isinstance(files, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in files.items()):
            return self._json({"error": "bad chat request: files"}, 400)
        try:
            return self._json(chat_call(catalog, messages, files))
        except Exception as e:  # credentials, access, throttling: say which, never echo secrets
            name = type(e).__name__
            msg = str(e)
            if "security token" in msg or "ExpiredToken" in msg or "NoCredentials" in name or "credentials" in msg.lower():
                hint = "AWS credentials were not accepted. Start serve.py with --aws-profile set to a profile that can call Amazon Bedrock."
            elif "AccessDenied" in msg:
                hint = f"This AWS identity may not invoke {CHAT['model']} in {CHAT['region']}."
            elif "Throttl" in msg:
                hint = "Amazon Bedrock is throttling requests; wait a moment and try again."
            else:
                hint = msg[:300]
            return self._json({"error": hint}, 502)

    def _design(self, path, body):
        if path == "/api/design/delete":
            f = design_file(body.get("name") or "")
            if os.path.exists(f):
                os.remove(f)
            return self._json({"ok": True})
        graph = body.get("graph")
        if not isinstance(graph, dict) or not isinstance(graph.get("nodes"), list) or len(json.dumps(body)) > MAX_DESIGN:
            return self._json({"error": "not a design"}, 400)
        if path == "/api/autosave":
            write_private(os.path.join(HOME, "autosave.json"), {"graph": graph, "saved_at": body.get("saved_at")})
            return self._json({"ok": True})
        name = str(body.get("name") or graph.get("name") or "Untitled pipeline")[:120]
        f = design_file(name)
        write_private(f, {"name": name, "graph": graph, "results": body.get("results") or {}, "saved_at": body.get("saved_at") or time.strftime("%Y-%m-%dT%H:%M:%S")})
        return self._json({"ok": True, "file": f})
    def _stop(self, rid):
        with _lock:
            p = _procs.get(rid)
            if not p or p.poll() is not None:
                return self._json({"error": "not running"}, 409)
            meta = read_meta(rid)
            meta["stop_requested"] = True
            write_meta(rid, meta)
            try:
                os.killpg(p.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass

        def hard_kill():
            time.sleep(10)
            if p.poll() is None:
                try:
                    os.killpg(p.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        threading.Thread(target=hard_kill, daemon=True).start()
        return self._json({"ok": True})


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--python", default=sys.executable, help="Python that has torch/transformers/trl installed")
    ap.add_argument("--aws-profile", default=CHAT["profile"], help="AWS profile for the chat (Amazon Bedrock)")
    ap.add_argument("--region", default=CHAT["region"], help="AWS region for the chat")
    ap.add_argument("--chat-model", default=CHAT["model"], help="Bedrock model or inference profile id for the chat")
    a = ap.parse_args()
    CHAT.update(profile=a.aws_profile, region=a.region, model=a.chat_model)
    if not shutil.which(a.python) and not os.path.exists(a.python):
        sys.exit(f"python not found: {a.python}")
    Handler.python, Handler.port = a.python, a.port
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    print(f"RL Post-Training Canvas on http://127.0.0.1:{a.port}/  (runs use {a.python}; chat: {CHAT['model'] if chat_available() else 'off, boto3 missing'})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        for p in list(_procs.values()):
            if p.poll() is None:
                try:
                    os.killpg(p.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass


if __name__ == "__main__":
    main()
