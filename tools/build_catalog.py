"""Build every JSON file the app loads, and fail loudly on any inconsistency.

    python3 tools/build_catalog.py

Inputs:
  tools/base/*.json      general AI building blocks copied from the original
                         AI Builder Canvas (left unchanged except for removing
                         the old placeholder RL items the RL palettes replace)
  tools/rl_catalog.py    RL palettes, ports, hyperparameters, lessons
  tools/rl_scenarios.py  prefabricated scenarios

Outputs (data/): components.json, compatibility.json, composites.json,
containers.json, data_examples.json, guided_paths.json, must_have_rules.json,
palette_groups.json, frameworks.json, stages.json, scenarios.json, wizard.json
"""
from __future__ import annotations

import json
import os
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import rl_catalog as rc  # noqa: E402
import rl_scenarios as rs  # noqa: E402
import rl_lessons as rlz  # noqa: E402
import rl_examples  # noqa: E402
import rl_agentic  # noqa: E402,F401  (adds the Agentic RL palette to the three modules above)
import rl_design_patterns  # noqa: E402,F401  (patterns from the public designs, and which scenarios are recipes)
# The RL Builder carries only the RL palettes. The general AI building blocks live in the
# AI Builder Canvas (github.com/mortezakiadi/AI-Builder-Canvas); this build includes them only
# when their source files are present.
try:
    import general_boxes as gbx  # noqa: E402
    import general_lessons_a as gla  # noqa: E402
    import general_lessons_b as glb  # noqa: E402
    GENERAL = os.path.exists(os.path.join(HERE, "base", "components.json"))
except ImportError:
    gbx = gla = glb = None
    GENERAL = False
import greek as gk  # noqa: E402
import rl_concepts as rcn  # noqa: E402
import re  # noqa: E402

BASE = os.path.join(HERE, "base")
OUT = os.path.join(ROOT, "data")

# Old placeholder RL items in the general catalog. Their ports were only
# "control" in/out, so they could not express a real pipeline. The RL palettes
# replace them with items that have typed ports.
REMOVED = {"sft", "dpo", "ppo_step", "rlhf", "reward_model", "instruction_tuning", "lora", "qlora", "constitutional_ai"}

GENERAL_COLORS = {
    "Data & Tokenization": "#38bdf8", "Transformer Architecture": "#a78bfa",
    "Alternative Architectures": "#f472b6", "Training": "#34d399",
    "Training Optimization": "#22d3ee", "Quantization": "#fbbf24",
    "Inference Optimization": "#fb923c", "Serving & Runtime": "#60a5fa",
    "Hardware & Compute": "#f87171", "Memory Management": "#c084fc",
    "Networking & Interconnect": "#2dd4bf", "Context Management": "#facc15",
    "Evaluation & Observability": "#4ade80", "Orchestration & Agents": "#e879f9",
    "Multimodal & Vision": "#fb7185", "Safety & Alignment": "#dc2626",
    "AWS SageMaker & Bedrock": "#FF9900",
}

RL_EXAMPLES = {
    "prompt_dataset": {"in": "—", "out": '{"prompt": "What is 17 x 23?", "answer": "391"}', "note": "The model sees only the prompt. The answer column is the hidden answer key the verifier checks against."},
    "sft_dataset": {"in": "—", "out": '{"messages": [{"role":"user","content":"Summarise..."},{"role":"assistant","content":"The text says..."}]}'},
    "preference_dataset": {"in": "—", "out": '{"prompt": "Explain DNS", "chosen": "DNS maps names to IP addresses...", "rejected": "DNS is a website."}'},
    "binary_feedback_dataset": {"in": "—", "out": '{"prompt": "...", "completion": "...", "label": true}'},
    "answer_verifier": {"in": 'completion "... <answer>391</answer>", reference "391"', "out": "reward 1.0", "note": "A wrong or missing answer scores 0.0."},
    "grpo_trainer": {"in": "1 prompt -> G=4 answers with rewards [1, 0, 0, 1]", "out": "advantages [+0.87, -0.87, -0.87, +0.87]",
                     "note": "Mean 0.5, standard deviation 0.577. Each advantage is (reward - 0.5) / 0.577."},
    "rloo_trainer": {"in": "k=4 rewards [1, 0, 0, 1]", "out": "advantages [+0.67, -0.67, -0.67, +0.67]", "note": "Answer 1's baseline is the mean of the other three: (0+0+1)/3 = 0.33, so 1 - 0.33 = 0.67."},
    "dpo_trainer": {"in": "log-ratios: chosen +0.4, rejected -0.6 (vs reference), beta 0.1", "out": "loss = -log sigmoid(0.1 x 1.0) = 0.644"},
    "reward_trainer": {"in": "scores: chosen 1.2, rejected 0.3", "out": "loss = -log sigmoid(0.9) = 0.341"},
    "kto_trainer": {"in": "250 good rows, 750 bad rows", "out": "set desirable_weight 3.0 -> 3.0 x 250 : 1.0 x 750 = 750 : 750 (1:1)"},
    "best_of_n": {"in": "16 answers with PRM scores", "out": "1 answer (highest score)"},
    "curriculum_filter": {"in": "prompt solved 0/8, 3/8, 8/8", "out": "keeps only the 3/8 prompt", "note": "0/8 and 8/8 give identical rewards to every answer, so no advantage."},
}


def load(name):
    with open(os.path.join(BASE, name), encoding="utf-8") as f:
        return json.load(f)


def write(name, obj):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=1, ensure_ascii=False)
        f.write("\n")


def fail(msg):
    print("BUILD FAILED:", msg)
    sys.exit(1)


def absorb_into_boxes(sc, ref_type, edges, steps_out, by_id, allow):
    """A reference or critic made from the same model the trainer starts from, and
    a vLLM add-on, already live inside the trainer's box. Remove them as separate
    parts, record the slot settings on the trainer, and turn their guided steps
    into notes that point at the box."""
    src_of = lambda ref, port: next((e["from"] for e in edges if e["to"] == ref and e["to_port"] == port), None)
    absorbed, slots, notes, owner = set(), {}, {}, {}
    for e in list(edges):
        t = e["to"]
        box = rc.TRAINER_BOXES.get(ref_type.get(t))
        if not box:
            continue
        s, stype = e["from"], ref_type[e["from"]]
        slot = box["port_slots"].get(e["to_port"])
        if slot and stype in ("reference_model", "value_model") and src_of(s, "in_model") == src_of(t, "in_model") \
                and all(x["to"] == t for x in edges if x["from"] == s):
            absorbed.add(s); owner[s] = t
            slots.setdefault(t, {})[slot] = {"type_id": stype, "params": next(st for st in sc["steps"] if st.get("ref") == s)["params"]}
            what = "frozen reference copy" if stype == "reference_model" else "critic (value model)"
            notes[s] = (f"The {by_id[ref_type[t]]['display_name']} box already holds its {what}. Click ▸ on the trainer to see it.",
                        "Inside one training job the trainer loads these from the same starting model, so they are not separate parts.")
        if stype == "vllm_colocate" and e["to_port"] == "in_addons" and "rollout" in {c["ref"] for c in box["children"]}:
            absorbed.add(s); owner[s] = t
            st = next(x for x in sc["steps"] if x.get("ref") == s)
            gpu = src_of(s, "in_compute")
            slots.setdefault(t, {})["rollout"] = {"type_id": "rollout_engine", "params": {"engine": "vLLM", "vllm_mode": st["params"].get("mode", "colocate"),
                                                                                           **({"gpu_memory_utilization": st["params"]["gpu_memory_utilization"]} if "gpu_memory_utilization" in st["params"] else {})}}
            notes[s] = (f"Set the {by_id[ref_type[t]]['display_name']} box's rollout engine to vLLM (colocate). Click ▸ on the trainer to see it.",
                        "Generation is most of the time in GRPO; vLLM makes it several times faster.")
            if gpu:  # the GPUs now plug straight into the trainer
                edges.append({"from": gpu, "from_port": "out_compute", "to": t, "to_port": "in_addons"})
                steps_out.append({"action": "connect", "from": gpu, "to": t, "from_port": "out_compute", "to_port": "in_addons",
                                  "instruction": f"Connect {by_id[ref_type[gpu]]['display_name']} to {by_id[ref_type[t]]['display_name']}.",
                                  "explanation": "Plugged into the trainer's add-ons port."})
    if not absorbed:
        return
    edges[:] = [e for e in edges if e["from"] not in absorbed and e["to"] not in absorbed]
    out = []
    for st in steps_out:
        if st.get("action") == "add" and st["ref"] in absorbed:
            continue
        if st.get("action") == "connect" and (st["from"] in absorbed or st["to"] in absorbed):
            continue
        if st.get("action") == "add":
            st["connect_from"] = [c for c in st["connect_from"] if c["ref"] not in absorbed]
        out.append(st)
        if st.get("action") == "add" and st["ref"] in slots:
            st["slots"] = slots[st["ref"]]
            for r in sorted(absorbed):
                if owner[r] == st["ref"]:
                    out.append({"action": "note", "instruction": notes[r][0], "explanation": notes[r][1]})
    steps_out[:] = out
    sc["_absorbed"], sc["_slots"] = absorbed, slots


GREEK_RE = re.compile(r"\\(" + "|".join(sorted(gk.GREEK, key=len, reverse=True)) + r")(?![A-Za-z])")


def wrap_greek(cid, ls):
    """Turn every bare Greek letter in the formula into a clickable piece."""
    parts = dict(ls.get("parts", {}))
    out = []
    for line in ls.get("tex", []):
        chunks = re.split(r"(\[\[\w+\]\])", line)
        for i, ch in enumerate(chunks):
            if ch.startswith("[["):
                continue
            def sub(m):
                name = m.group(1)
                pid = "gk_" + name
                if pid not in parts:
                    sym, say, generic = gk.GREEK[name]
                    own = gk.MEANING.get((cid, name))
                    what = f"Here {sym} ({name}): {own}." if own else f"Here {sym} ({name}) is {generic}."
                    parts[pid] = {"tex": "\\" + name, "color": "#e2e8f0", "name": f"{sym} ({name})", "say": say, "what": what}
                return f"[[{pid}]]"
            chunks[i] = GREEK_RE.sub(sub, ch)
        out.append("".join(chunks))
    return {**ls, "tex": out, "parts": parts} if ls.get("tex") else ls


def build_concepts(by_id, concept_paths, scenario_ids):
    """Concepts for the Ask box: resolved formula pieces, icons, and the guide to play."""
    out = []
    marker = re.compile(r"\[\[(\w+)\]\]|\{\{(\w+):")
    for c in rcn.CONCEPTS:
        c2 = wrap_greek("concept_" + c["id"], {"tex": c.get("tex", []), "parts": c.get("parts", {})})
        text = " ".join(c2.get("tex", []) + [c["answer"], c.get("example", "")])
        order, parts = [], {}
        for m in marker.finditer(text):
            pid = m.group(1) or m.group(2)
            if pid in order:
                continue
            base = dict(rlz.PIECES.get(pid) or (gla.GP.get(pid) if gla else None) or {})
            base.update(c2.get("parts", {}).get(pid, {}))
            if not all(k in base for k in ("tex", "color", "name")):
                fail(f"concept {c['id']}: piece {pid} needs tex, color and name")
            parts[pid] = base; order.append(pid)
        for (t, _why) in c["icons"]:
            if t not in by_id:
                fail(f"concept {c['id']}: unknown icon {t}")
        if c.get("scenario") and c["scenario"] not in scenario_ids:
            fail(f"concept {c['id']}: unknown scenario {c['scenario']}")
        for r in c.get("related", []):
            if r not in {x["id"] for x in rcn.CONCEPTS}:
                fail(f"concept {c['id']}: unknown related concept {r}")
        entry = {k: c[k] for k in ("id", "title", "keywords", "answer", "example", "try", "related", "source") if k in c}
        entry.update(tex=c2.get("tex", []), parts=parts, order=order, icons=[{"type_id": t, "why": w} for (t, w) in c["icons"]])
        if c.get("build"):
            entry["path"] = concept_paths["concept_" + c["id"]]
        if c.get("scenario"):
            entry["scenario"] = c["scenario"]
        out.append(entry)
    return out


def build_lessons(by_id, patterns, base_composites=None, base_paths=None, containers=None):
    """Resolve each lesson's pieces and add where the part sits in the scenarios."""
    out = {}
    marker = re.compile(r"\[\[(\w+)\]\]|\{\{(\w+):")
    general = {**gla.G, **glb.G} if GENERAL else {}
    every = {**{k: (v, False) for k, v in rlz.L.items()}, **{k: (v, True) for k, v in general.items()}}
    for c in by_id.values():
        if c.get("general") and c["id"] not in general:
            fail(f"general part {c['id']} has no lesson")
    for cid, (ls, is_general) in every.items():
        if cid not in by_id:
            fail(f"lesson for unknown component {cid}")
        ls = wrap_greek(cid, ls)
        text = " ".join(ls.get("tex", []) + [ls.get("plain", ""), ls.get("example", "")])
        ids = []
        for m in marker.finditer(text):
            pid = m.group(1) or m.group(2)
            if pid not in ids:
                ids.append(pid)
        parts = {}
        for pid in ids:
            base = dict(rlz.PIECES.get(pid, {}))
            if is_general and gla:
                base.update(gla.GP.get(pid, {}))
            base.update(ls.get("parts", {}).get(pid, {}))
            if "tex" not in base or "color" not in base or "name" not in base:
                fail(f"lesson {cid}: piece {pid} needs tex, color and name")
            parts[pid] = base
        out[cid] = {k: ls[k] for k in ("tex", "plain", "example", "role", "note") if k in ls} | {"parts": parts, "order": ids}
    # where each RL part sits: what feeds it and what it feeds, across all scenarios
    feeds, fed_by, used_in = defaultdict(lambda: defaultdict(int)), defaultdict(lambda: defaultdict(int)), defaultdict(set)
    for pid, p in patterns.items():
        if not p.get("scenario"):
            continue
        types = {n["ref"]: n["type_id"] for n in p["nodes"]}
        for t in types.values():
            used_in[t].add(p["scenario"])
        for e in p["edges"]:
            a, b = types[e["from"]], types[e["to"]]
            feeds[a][(b, e["to_port"])] += 1
            fed_by[b][(a, e["to_port"])] += 1
    # the general composites and guided paths from the original canvas
    for p in (base_composites or {}).values():
        types = {n["ref"]: n["type_id"] for n in p["nodes"]}
        for e in p.get("edges", []):
            feeds[types[e["from"]]][(types[e["to"]], e["to_port"])] += 1
            fed_by[types[e["to"]]][(types[e["from"]], e["to_port"])] += 1
    for p in (base_paths or []):
        types = {s["ref"]: s["type_id"] for s in p["steps"] if s.get("action") == "add" and s.get("ref")}
        for s in p["steps"]:
            if s.get("action") != "add":
                continue
            for src in s.get("connect_from", []) or []:
                r = src if isinstance(src, str) else src.get("ref")
                if r in types:
                    feeds[types[r]][(s["type_id"], (src.get("to_port") if isinstance(src, dict) else None) or "")] += 1
                    fed_by[s["type_id"]][(types[r], (src.get("to_port") if isinstance(src, dict) else None) or "")] += 1
    path_titles = {p["id"]: p["title"] for p in (base_paths or [])}
    in_paths = defaultdict(set)
    for p in (base_paths or []):
        for s in p["steps"]:
            if s.get("type_id"):
                in_paths[s["type_id"]].add(p["id"])
    inside = defaultdict(list)  # part -> trainers whose box can hold it
    for tid, box in rc.TRAINER_BOXES.items():
        for ch in box["children"]:
            for t in ch["allowed"]:
                inside[t].append(tid)
    for (cid, spec) in (containers or {}).items():
        if cid in rc.TRAINER_BOXES:
            continue
        for ch in spec["children"]:
            for t in ch["allowed"]:
                inside[t].append(cid)
    for cid in [c["id"] for c in rc.COMPONENTS] + [c["id"] for c in by_id.values() if c.get("general")]:
        lesson = out.setdefault(cid, {"parts": {}, "order": []})
        if cid in (containers or {}) and cid not in rc.TRAINER_BOXES:
            spec = containers[cid]
            lesson["box"] = [{"ref": ch["ref"], "type_id": ch["type_id"], "role": ch["role"], "why": gbx.ROLE_WHY.get(ch["role"], ""),
                              "allowed": ch["allowed"], "active_when": None,
                              "relation": next((r["label"] for r in spec["relations"] if r["to"] == ch["ref"] and r["kind"] != "skip"), None)} for ch in spec["children"]]
            lesson["box_title"] = spec.get("title")
        if in_paths.get(cid):
            lesson["paths"] = sorted(path_titles[p] for p in in_paths[cid])
        if cid in rc.TRAINER_BOXES:
            box = rc.TRAINER_BOXES[cid]
            lesson["box"] = [{"ref": ch["ref"], "type_id": ch["type_id"], "role": ch["role"], "why": ch["why"],
                              "allowed": ch["allowed"], "active_when": ch.get("active_when"),
                              "relation": next((r["label"] for r in box["relations"] if r["to"] == ch["ref"]), None)} for ch in box["children"]]
        if inside.get(cid):
            lesson["inside_of"] = sorted(set(inside[cid]))
        lesson["where"] = {
            "group": by_id[cid]["category"],
            "after": [{"id": a, "port": port, "n": n} for (a, port), n in sorted(fed_by[cid].items(), key=lambda kv: -kv[1])],
            "before": [{"id": b, "port": port, "n": n} for (b, port), n in sorted(feeds[cid].items(), key=lambda kv: -kv[1])],
            "scenarios": sorted(used_in[cid]),
        }
    return out


# Parts of the Infrastructure view (editor mode=layout). They come from the pipeline, so they
# are not in any palette; each has one input and one output so the canvas can draw lines.
INFRA = [  # id, name, icon (vendor/icons/... or None for a letter badge), letters, colour, description
    ("infra_s3", "Amazon S3", "aws/Arch_Amazon-Simple-Storage-Service_48.svg", "", "#7AA116", "The bucket: your code bundle, data, models, logs and scores."),
    ("infra_iam", "IAM role", "aws/Res_AWS-Identity-Access-Management_Role_48.svg", "", "#DD344C", "What the pods may do in AWS: read and write the bucket, and call Bedrock when a part needs it."),
    ("infra_ecr", "Amazon ECR", "aws/Arch_Amazon-Elastic-Container-Registry_48.svg", "", "#ED7100", "Holds the trainer image that AWS CodeBuild builds."),
    ("infra_bedrock", "Amazon Bedrock", "aws/Arch_Amazon-Bedrock_48.svg", "", "#01A88D", "The judge models that score answers."),
    ("infra_hf", "Hugging Face Hub", None, "HF", "#334155", "Base models and public datasets, downloaded by the jobs."),
    ("infra_tracker", "Experiment tracker", None, "W&B", "#334155", "Run metrics."),
    ("infra_automode", "EKS Auto Mode", "aws/Arch_Amazon-Elastic-Kubernetes-Service_48.svg", "", "#ED7100", "Launches a node when a pod is waiting and removes it when it is empty (managed Karpenter)."),
    ("infra_nvidia", "NVIDIA device plugin", None, "NV", "#76b900", "Built into Auto Mode nodes; exposes the GPUs to pods."),
    ("infra_podid", "Pod Identity agent", None, "ID", "#7c3aed", "Built into Auto Mode; gives pods the IAM role."),
    ("infra_kuberay", "KubeRay operator", None, "Ray", "#028CF0", "Runs RayJobs for veRL and OpenRLHF."),
    ("infra_gvisor", "gVisor (runsc)", None, "gV", "#4285f4", "Sandboxed container runtime for model-written code."),
    ("infra_nitro", "Nitro Sandbox runtime", None, "NS", "#d97706", "Built into EKS Auto Mode from Kubernetes 1.36: a pod with runtimeClassName isolated-sandbox runs in its own small virtual machine, kept apart by the Nitro hypervisor."),
    ("infra_keda", "KEDA", None, "KEDA", "#326ce5", "Starts agent sandbox pods while tries wait in the queue, and removes them when it is empty."),
    ("infra_sqs", "Amazon SQS queue", None, "SQS", "#E7157B", "Holds one message per agent try until a sandbox takes it."),
    ("infra_sa", "ServiceAccount", "k8s/sa.svg", "", "#326ce5", "The identity the pods run as; linked to the IAM role."),
    ("infra_secret", "Secret", "k8s/secret.svg", "", "#326ce5", "Tokens the pods read, such as HF_TOKEN."),
    ("infra_script", "ConfigMap (script)", "k8s/cm.svg", "", "#326ce5", "The exported training script, mounted at /app."),
    ("infra_settings", "ConfigMap (settings)", "k8s/cm.svg", "", "#326ce5", "Bucket, Region, code version and your settings, as environment variables."),
    ("infra_netpol", "NetworkPolicy", "k8s/netpol.svg", "", "#326ce5", "Who may talk to whom inside the cluster."),
    ("infra_quota", "ResourceQuota", "k8s/quota.svg", "", "#326ce5", "A ceiling on the GPUs this namespace can ask for."),
    ("infra_nodepool", "NodePool", "k8s/node.svg", "", "#059669", "Which EC2 instances Auto Mode may launch for these pods."),
    ("infra_job", "Job", "k8s/job.svg", "", "#326ce5", "One training stage or the evaluation: runs to the end, then stops."),
    ("infra_rayjob", "RayJob", "k8s/job.svg", "", "#028CF0", "A training stage on Ray (veRL or OpenRLHF)."),
    ("infra_deployment", "Deployment", "k8s/deploy.svg", "", "#326ce5", "A long-running server: vLLM, serving, the sandbox or the tracker."),
    ("infra_container", "Container", "k8s/pod.svg", "", "#326ce5", "One container of a pod: the pod's containers share its network and disk."),
]


def build_infra():
    import shutil
    comps = []
    for (iid, name, icon, letters, col, desc) in INFRA:
        dst = os.path.join(ROOT, "icons", iid + ".svg")
        if icon:
            shutil.copyfile(os.path.join(ROOT, "vendor", "icons", icon), dst)
        else:
            fs = 10 if len(letters) > 2 else 12
            open(dst, "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="{col}"/>'
                                 f'<text x="12" y="16" font-family="Helvetica,Arial,sans-serif" font-size="{fs}" font-weight="700" fill="#fff" text-anchor="middle">{letters}</text></svg>')
        comps.append({"id": iid, "display_name": name, "category": "Infrastructure", "description": desc, "icon": f"icons/{iid}.svg",
                      "ports": [{"name": "in_a", "direction": "in", "port_type": "infra"}, {"name": "out_a", "direction": "out", "port_type": "infra"}],
                      "related": [], "is_container": False, "params": [], "infra": True})
    write("infra_components.json", comps)
    return len(comps)


def main():
    os.makedirs(OUT, exist_ok=True)
    n_infra = build_infra()
    base_components = [c for c in load("components.json") if c["id"] not in REMOVED] if GENERAL else []
    for c in base_components:
        c["related"] = [r for r in c.get("related", []) if r not in REMOVED]
        c["general"] = True
    rl_components = rc.COMPONENTS
    for (gid, name, catg, desc, _role) in (gbx.INTERNAL if GENERAL else []):
        base_components.append({"id": gid, "display_name": name, "category": catg, "description": desc, "icon": f"icons/{gid}.svg",
                                "ports": [], "related": [], "is_container": False, "general": True, "internal": True, "params": []})
    for gid in (gbx.NEW_BOXES if GENERAL else {}):
        next(c for c in base_components if c["id"] == gid)["is_container"] = True
    ids = [c["id"] for c in base_components + rl_components]
    dup = {i for i in ids if ids.count(i) > 1}
    if dup:
        fail(f"duplicate component ids {dup}")
    components = rl_components + base_components
    by_id = {c["id"]: c for c in components}
    for c in rl_components:
        for r in c["related"]:
            if r not in by_id:
                fail(f"{c['id']} relates to unknown {r}")
        names = [p["name"] for p in c["ports"]]
        if len(names) != len(set(names)):
            fail(f"{c['id']} has duplicate port names")
        for p in c["params"]:
            if p["type"] in ("number", "int") and "min" in p and "max" in p and not (p["min"] <= p["default"] <= p["max"]):
                fail(f"{c['id']}.{p['key']} default outside min/max")
            if p["type"] == "select" and p["default"] not in p["options"]:
                fail(f"{c['id']}.{p['key']} default not in options")

    # compatibility
    compat = load("compatibility.json")
    allow = compat["allow"]
    for t in rc.RL_PORT_TYPES:
        if t not in compat["port_types"]:
            compat["port_types"].append(t)
    for k, v in rc.RL_ALLOW.items():
        allow[k] = v
    for k, extra in rc.RL_ALLOW_EXTRA.items():
        allow[k] = allow.get(k, []) + [e for e in extra if e not in allow.get(k, [])]
    flow = compat["flow"]
    for o, ins in allow.items():
        for i in ins:
            key = f"{o}->{i}"
            if key not in flow:
                flow[key] = "control" if i == "addon" else "data"
    flow.update(rc.RL_FLOW)
    for c in components:
        for p in c["ports"]:
            if p["port_type"] not in compat["port_types"]:
                fail(f"{c['id']} uses unknown port type {p['port_type']}")

    def can(o, i):
        return i in allow.get(o, [])

    # containers / composites / paths from the base, minus removed items
    containers = {k: v for k, v in load("containers.json").items() if k not in REMOVED} if GENERAL else {}
    # General containers: same box format as the trainers, with a role per part.
    internal_role = {gid: role for (gid, _n, _c, _d, role) in (gbx.INTERNAL if GENERAL else [])}
    for cid, spec in list(containers.items()):
        allowed = {s["name"]: s["allowed_types"] for s in spec.get("slots", [])}
        kids = [{"ref": ch["ref"], "type_id": ch["type_id"], "role": gbx.ROLE_OF.get(ch["type_id"], "trainable"),
                 "allowed": allowed.get(ch["ref"], [ch["type_id"]])} for ch in spec["children"]]
        rels = []
        for e in spec.get("edges", []):
            ptype = next((p["port_type"] for p in by_id[next(ch["type_id"] for ch in spec["children"] if ch["ref"] == e["from"])]["ports"] if p["name"] == e["from_port"]), "")
            rels.append({"from": e["from"], "to": e["to"], "kind": "skip" if e["to_port"] == "in_skip" else "flow",
                         "label": "skip: adds the block's input back" if e["to_port"] == "in_skip" else gbx.PORT_WORDS.get(ptype, ptype.replace("_", " "))})
        containers[cid] = {**spec, "rl": True, "children": kids, "relations": rels, "port_slots": {}, "title": gbx.TITLES.get(cid, "Inside, in order:")}
    for cid, nb in (gbx.NEW_BOXES.items() if GENERAL else []):
        containers[cid] = {"display_name": by_id[cid]["display_name"], "rl": True, "edges": [], "slots": [], "port_slots": {}, "title": "Inside:",
                           "children": [{"ref": r, "type_id": t, "role": internal_role[t], "allowed": [t]} for (r, t) in nb["children"]],
                           "relations": [{"from": a, "to": b, "kind": k, "label": l} for (a, b, k, l) in nb["relations"]]}
    for cid, spec in containers.items():
        for ch in spec["children"]:
            if ch["type_id"] not in by_id or any(t not in by_id for t in ch["allowed"]):
                fail(f"box {cid}: unknown part in slot {ch['ref']}")

    for tid, box in rc.TRAINER_BOXES.items():
        for ch in box["children"]:
            for t in ch["allowed"]:
                if t not in by_id:
                    fail(f"box {tid}: slot {ch['ref']} allows unknown {t}")
            for k in ch.get("params", {}):
                if k not in {p["key"] for p in by_id[ch["type_id"]]["params"]}:
                    fail(f"box {tid}: {ch['type_id']} has no param {k}")
        for port in box["port_slots"]:
            if port not in {p["name"] for p in by_id[tid]["ports"]}:
                fail(f"box {tid}: no port {port}")
        containers[tid] = {"display_name": by_id[tid]["display_name"], "rl": True, "title": box.get("title", "One GPU job holds:"),
                           "children": [{**ch, "dx": 0, "dy": i * 40} for i, ch in enumerate(box["children"])],
                           "edges": [], "relations": box["relations"], "port_slots": box["port_slots"],
                           "slots": [{"name": ch["ref"], "allowed_types": ch["allowed"]} for ch in box["children"] if len(ch["allowed"]) > 1]}
    base_composites = {k: v for k, v in load("composites.json").items()
                       if not ({n["type_id"] for n in v["nodes"]} & REMOVED)} if GENERAL else {}
    base_paths = [p for p in load("guided_paths.json") if not ({s.get("type_id") for s in p["steps"]} & REMOVED)] if GENERAL else []
    examples = {k: v for k, v in load("data_examples.json").items() if k not in REMOVED} if GENERAL else {}
    examples.update(RL_EXAMPLES)
    examples.update({k: v for k, v in rl_examples.EXAMPLES.items() if k not in RL_EXAMPLES})

    # scenarios -> patterns + guided paths
    patterns, paths, scenarios_out, concept_paths = {}, [], [], {}
    concept_builds = [{"id": "concept_" + c["id"], "title": c["title"], "keywords": [], "when": "", "steps": c["build"], "concept": True}
                      for c in rcn.CONCEPTS if c.get("build")]
    for sc in rs.SCENARIOS + concept_builds:
        ref_type, used_in = {}, defaultdict(set)   # used_in[ref] = in-port names already wired
        edges, steps_out = [], []

        def resolve(src, dst, explicit=None):
            s_ct, d_ct = by_id[ref_type[src]], by_id[ref_type[dst]]
            outs = [p for p in s_ct["ports"] if p["direction"] == "out"]
            ins = [p for p in d_ct["ports"] if p["direction"] == "in"]
            best = None
            for ip in ins:
                if explicit and ip["name"] != explicit:
                    continue
                for op in outs:
                    if not can(op["port_type"], ip["port_type"]):
                        continue
                    score = (ip["name"] not in used_in[dst]) * 4 + (op["port_type"] == ip["port_type"]) * 2 + bool(ip.get("required"))
                    if best is None or score > best[0]:
                        best = (score, op["name"], ip["name"])
            if not best:
                fail(f"scenario {sc['id']}: {ref_type[src]} cannot connect to {ref_type[dst]}")
            used_in[dst].add(best[2])
            return best[1], best[2]

        for st in sc["steps"]:
            if st.get("note"):
                steps_out.append({"action": "note", "instruction": st["instruction"], "explanation": st.get("why", "")})
                continue
            if st["type_id"] not in by_id:
                fail(f"scenario {sc['id']}: unknown type {st['type_id']}")
            for k in st["params"]:
                if k not in {p["key"] for p in by_id[st["type_id"]]["params"]}:
                    fail(f"scenario {sc['id']}: {st['type_id']} has no param {k}")
            ref_type[st["ref"]] = st["type_id"]
            cf = []
            for src in st["from"]:
                if src not in ref_type:
                    fail(f"scenario {sc['id']}: {st['ref']} connects from unknown {src}")
                op, ip = resolve(src, st["ref"])
                edges.append({"from": src, "from_port": op, "to": st["ref"], "to_port": ip})
                cf.append({"ref": src, "to_port": ip, "from_port": op})
            steps_out.append({"ref": st["ref"], "action": "add", "type_id": st["type_id"], "connect_from": cf,
                              "params": st["params"], "instruction": st["instruction"], "explanation": st["why"]})
        for (src, dst) in sc.get("extra_edges", []):
            op, ip = resolve(src, dst)
            edges.append({"from": src, "from_port": op, "to": dst, "to_port": ip})
            steps_out.append({"action": "connect", "from": src, "to": dst, "from_port": op, "to_port": ip,
                              "instruction": f"Connect {by_id[ref_type[src]]['display_name']} to {by_id[ref_type[dst]]['display_name']}.",
                              "explanation": "Plugged into the trainer's add-ons port." if ip == "in_addons" else
                              "This closes the loop: the next round samples from the model this round trained."})

        absorb_into_boxes(sc, ref_type, edges, steps_out, by_id, allow)
        # Settings a recipe saves for the pieces inside a trainer's box ("box": {ref: {slot: {type_id, params}}}).
        for ref, sl in (sc.get("box") or {}).items():
            merged = sc.setdefault("_slots", {}).setdefault(ref, {})
            for slot, v in sl.items():
                merged[slot] = {"type_id": v["type_id"], "params": {**(merged.get(slot, {}).get("params") or {}), **(v.get("params") or {})}}
            for st in steps_out:
                if st.get("action") == "add" and st.get("ref") == ref:
                    st["slots"] = merged

        # layout: column = longest path depth, rows stacked per column
        depth = {}
        preds = defaultdict(list)
        for e in edges:
            preds[e["to"]].append(e["from"])
        order = [st["ref"] for st in sc["steps"] if not st.get("note") and st["ref"] not in sc.get("_absorbed", set())]
        for r in order:
            depth[r] = 0
        for _ in range(len(order)):
            for r in order:
                for p in preds[r]:
                    depth[r] = max(depth[r], depth[p] + 1)
        rows = defaultdict(int)
        nodes = []
        for st in sc["steps"]:
            if st.get("note") or st["ref"] in sc.get("_absorbed", set()):
                continue
            col = depth[st["ref"]]
            nodes.append({"ref": st["ref"], "type_id": st["type_id"], "dx": col * 230, "dy": rows[col] * 92, "params": st["params"],
                          **({"slots": sc["_slots"][st["ref"]]} if st["ref"] in sc.get("_slots", {}) else {})})
            rows[col] += 1
        pid = "pattern_" + sc["id"]
        if sc.get("concept"):
            patterns[pid] = {"display_name": sc["title"], "concept": sc["id"], "nodes": nodes, "edges": edges}
            concept_paths[sc["id"]] = {"id": sc["id"], "title": sc["title"], "keywords": [], "summary": "", "steps": steps_out, "pattern": pid}
            continue
        patterns[pid] = {"display_name": sc["title"], "scenario": sc["id"], "kind": sc.get("kind", "pattern"), "nodes": nodes, "edges": edges}
        paths.append({"id": sc["id"], "title": sc["title"], "keywords": sc["keywords"], "summary": sc["when"], "scenario": True, "steps": steps_out})
        scenarios_out.append({k: sc[k] for k in ("id", "title", "family", "policy", "signal", "cost", "when", "watch", "ablate", "keywords")}
                             | {"pattern": pid, "size": len(nodes), "kind": sc.get("kind", "pattern")}
                             | {k: sc[k] for k in ("designs", "uses", "solution", "evidence", "business", "good") if k in sc})

    composites = dict(patterns)
    composites.update(base_composites)

    groups = [{"name": n, "color": col, "blurb": b, "rl": True} for (n, col, b) in rc.RL_GROUPS]
    groups.insert(0, {"name": "Patterns · one-drop pipelines", "color": "#FF9900", "blurb": "A pattern solves one technical problem and keeps working when the data or domain changes. Drop a complete, wired pipeline in one move.", "rl": True, "patterns": True})
    groups.insert(0, {"name": "Recipes · complete solutions", "color": "#10b981", "blurb": "A recipe combines patterns into one complete solution for a use case, with real settings and a public solution that shows it working. Drop it to get the whole solution on the canvas.", "rl": True})
    seen = set()
    for c in base_components:
        if c["category"] not in seen:
            seen.add(c["category"])
            groups.append({"name": c["category"], "color": GENERAL_COLORS.get(c["category"], "#94a3b8"), "blurb": "", "rl": False})
    if GENERAL:
        groups.append({"name": "Composites", "color": "#94a3b8", "blurb": "General AI composites from the original canvas.", "rl": False, "composites": True})

    for g in rc.RL_GROUPS:
        if not any(c["category"] == g[0] for c in rl_components):
            fail(f"empty palette group {g[0]}")

    write("components.json", components)
    write("compatibility.json", compat)
    write("composites.json", composites)
    write("containers.json", containers)
    write("data_examples.json", examples)
    write("guided_paths.json", paths + base_paths)
    write("must_have_rules.json", load("must_have_rules.json") if GENERAL else [])
    write("palette_groups.json", groups)
    write("frameworks.json", rc.FRAMEWORKS)
    write("stages.json", rc.STAGES)
    # The agentic RL kit (gym, agent harness, runner, trainer, manifests): files the deployment kit copies as they are.
    kit = {}
    kdir = os.path.join(ROOT, "kit")
    for d, ds, fs in os.walk(kdir):
        ds[:] = [x for x in ds if x != "__pycache__"]
        for f in sorted(fs):
            if f.endswith(".pyc"):
                continue
            p = os.path.join(d, f)
            kit[os.path.relpath(p, kdir).replace(os.sep, "/")] = open(p, encoding="utf-8").read()
    write("agentic_kit.json", kit)
    # Experiment logs: the rounds run on each recipe, with their evidence (tools/rl_experiments.py).
    from rl_experiments import EXPERIMENTS
    write("experiments.json", EXPERIMENTS)
    write("scenarios.json", scenarios_out)
    write("wizard.json", rs.WIZARD)
    write("lessons.json", build_lessons(by_id, patterns, base_composites, base_paths, containers))
    write("concepts.json", build_concepts(by_id, concept_paths, {s["id"] for s in rs.SCENARIOS}))
    print(f"OK: {len(rl_components)} RL components, {len(base_components)} general, {len(patterns)} scenarios/patterns, "
          f"{len(base_composites)} general composites, {len(groups)} palette groups")


if __name__ == "__main__":
    main()
