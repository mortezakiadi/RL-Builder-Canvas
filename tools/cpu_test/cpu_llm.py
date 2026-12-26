"""A stand-in for the vLLM server, for the laptop test (layer 3). Not part of the deploy kit.
It answers the three calls the agent kit makes to vLLM, with a small model on the CPU:
  POST /v1/chat/completions   tool calls in the Hermes format Qwen writes (<tool_call>{...}</tool_call>),
                              with per-token log-probabilities and token ids ("token_id:N"),
                              as vLLM gives with return_tokens_as_token_ids
  POST /v1/load_lora_adapter  loads a LoRA adapter under a name (policy-vNNNN)
  POST /v1/unload_lora_adapter
It proves the kit's code paths around the model. It does NOT prove anything about vLLM itself:
its batching, its memory, its LoRA hot-swap or its numbers on a GPU.
    python cpu_llm.py --model Qwen/Qwen2.5-0.5B-Instruct --port 8100
"""
import argparse
import json
import re
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer
ap = argparse.ArgumentParser()
ap.add_argument("--model", required=True)
ap.add_argument("--port", type=int, default=8100)
a = ap.parse_args()
tok = AutoTokenizer.from_pretrained(a.model)
base = AutoModelForCausalLM.from_pretrained(a.model, torch_dtype=torch.float32)
base.eval()
model, adapters, lock = base, set(), threading.Lock()
CALL = re.compile(r"<tool_call>\s*(\{.*?\})\s*</tool_call>", re.S)
def load_adapter(name, path):
    global model
    from peft import PeftModel
    if not adapters:
        model = PeftModel.from_pretrained(base, path, adapter_name=name)
    else:
        model.load_adapter(path, adapter_name=name)
    adapters.add(name)
def chat(body):
    name = body.get("model")
    ids = tok.apply_chat_template(body["messages"], tools=body.get("tools") or None, add_generation_prompt=True, return_tensors="pt")
    temp, top_p = float(body.get("temperature", 1.0)), float(body.get("top_p", 1.0))
    gen = dict(max_new_tokens=int(body.get("max_tokens") or 256), do_sample=temp > 0, output_scores=True,
               return_dict_in_generate=True, pad_token_id=tok.eos_token_id)
    if temp > 0:
        gen.update(temperature=temp, top_p=top_p)
    with lock, torch.no_grad():
        if name in adapters:
            model.set_adapter(name)
            out = model.generate(input_ids=ids, **gen)
        elif adapters:
            with model.disable_adapter():
                out = model.generate(input_ids=ids, **gen)
        else:
            out = model.generate(input_ids=ids, **gen)
    new = out.sequences[0, ids.shape[1]:].tolist()
    lps = [float(torch.log_softmax(s[0].float(), -1)[t]) for s, t in zip(out.scores, new)]
    stop = tok.eos_token_id in new or (tok.convert_tokens_to_ids("<|im_end|>") in new)
    keep = [t for t in new if t not in (tok.eos_token_id, tok.convert_tokens_to_ids("<|im_end|>"))]
    text = tok.decode(keep, skip_special_tokens=False)
    calls = []
    for m in CALL.finditer(text):
        try:
            c = json.loads(m.group(1))
            calls.append({"id": "call_" + uuid.uuid4().hex[:8], "type": "function",
                          "function": {"name": c.get("name"), "arguments": json.dumps(c.get("arguments", {}))}})
        except ValueError:
            pass
    content = CALL.sub("", text).strip() or None
    lp = [{"token": f"token_id:{t}", "logprob": l, "bytes": list(tok.decode([t]).encode("utf-8")), "top_logprobs": []}
          for t, l in zip(keep, lps)]
    return {"id": "chatcmpl-" + uuid.uuid4().hex[:10], "object": "chat.completion", "created": int(time.time()), "model": name,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": content, **({"tool_calls": calls} if calls else {})},
                         "finish_reason": "tool_calls" if calls else ("stop" if stop else "length"), "logprobs": {"content": lp}}],
            "usage": {"prompt_tokens": ids.shape[1], "completion_tokens": len(keep), "total_tokens": ids.shape[1] + len(keep)}}
class H(BaseHTTPRequestHandler):
    def log_message(self, *x):
        pass
    def _send(self, code, obj):
        data = (obj if isinstance(obj, str) else json.dumps(obj)).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        self._send(200, {"object": "list", "data": [{"id": a.model}] + [{"id": n} for n in sorted(adapters)]})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        try:
            if self.path.endswith("/chat/completions"):
                return self._send(200, chat(body))
            if self.path.endswith("/load_lora_adapter"):
                with lock:
                    load_adapter(body["lora_name"], body["lora_path"])
                return self._send(200, f"Success: LoRA adapter '{body['lora_name']}' added successfully.")
            if self.path.endswith("/unload_lora_adapter"):
                with lock:
                    if body["lora_name"] in adapters:
                        model.delete_adapter(body["lora_name"]); adapters.discard(body["lora_name"])
                return self._send(200, "Success")
            self._send(404, {"error": "not found"})
        except Exception as e:
            self._send(500, {"error": {"message": f"{type(e).__name__}: {e}"}})
print(f"stand-in model server for {a.model} on port {a.port}", flush=True)
ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()
