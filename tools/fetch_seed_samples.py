"""Build seed-data/: the catalog of seed datasets and a small sample of each.

For every dataset in tools/seed_datasets.py this reads the Hugging Face Hub again
(license on the card, current revision, number of rows), and for the ones whose
license lets us copy rows it saves up to 200 rows to seed-data/samples/<id>.jsonl.
Rows are taken from four places spread through the split, not only the first rows.

Run from the repo folder:  python3 tools/fetch_seed_samples.py [id ...]
"""
import datetime
import gzip
import io
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from seed_datasets import SEEDS, GYMS  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "seed-data")
SAMPLES = os.path.join(OUT, "samples")
ROWS_SERVER = "https://datasets-server.huggingface.co"
MAX_ROWS, MAX_BYTES, CHUNKS = 200, 350_000, 4


def get_json(url, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": "rl-builder-canvas-seed-data"})
    for wait in (5, 15, 40, 90, 0):   # the Hub answers 429 when called too often; wait and try again
        try:
            return json.load(urllib.request.urlopen(req, timeout=timeout))
        except urllib.error.HTTPError as e:
            if e.code != 429 or not wait:
                raise
            time.sleep(wait)


def hub_card(hf):
    try:
        d = get_json(f"https://huggingface.co/api/datasets/{hf}")
    except Exception as e:
        return {"error": str(e)}
    lic = (d.get("cardData") or {}).get("license")
    if isinstance(lic, list):
        lic = ", ".join(lic)
    return {"sha": d.get("sha"), "license_on_card": lic or None, "gated": bool(d.get("gated"))}


def trim_value(v, n):
    if isinstance(v, str):
        return v if len(v) <= n else v[:n] + f" … [trimmed here; the full text is {len(v)} characters]"
    if isinstance(v, list):
        if len(v) > 30 and all(isinstance(x, str) for x in v):   # e.g. hundreds of test names
            return [trim_value(x, n) for x in v[:30]] + [f"… and {len(v) - 30} more in the full row"]
        return [trim_value(x, n) for x in v]
    if isinstance(v, dict):
        return {k: trim_value(x, n) for k, x in v.items()}
    return v


def rows_from_server(s):
    q = urllib.parse.quote(s["hf"], safe="")
    base = f"{ROWS_SERVER}/rows?dataset={q}&config={urllib.parse.quote(s['config'])}&split={urllib.parse.quote(s['split'])}"
    first = get_json(f"{base}&offset=0&length=1")
    total = int(first.get("num_rows_total") or 0)
    per = MAX_ROWS // CHUNKS
    starts = sorted({min(max(0, total - per), round(i * total / CHUNKS)) for i in range(CHUNKS)}) if total > MAX_ROWS else [0]
    chunks = []
    for st in starts:
        rows = []
        length = per if total > MAX_ROWS else min(MAX_ROWS, total)
        while length > 0:   # the server returns at most 100 rows a call
            d = get_json(f"{base}&offset={st}&length={min(length, 100)}")
            got = [r["row"] for r in d.get("rows", [])]
            rows.extend(got)
            st += len(got); length -= len(got)
            if not got:
                break
            time.sleep(1)
        chunks.append(rows)
    # Interleave the chunks, so a size cap still keeps rows from every part of the split.
    mixed = [c[i] for i in range(max(map(len, chunks))) for c in chunks if i < len(c)]
    return mixed, total


def rows_from_local(s):
    """Rows of a task set this repository makes itself (the incident recipe's own tasks)."""
    if s["local"] != "incident_tasks":
        raise ValueError(f"unknown local set {s['local']}")
    kit = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "kit", "agentic", "tasks")
    instr = json.load(open(os.path.join(kit, "instructions.json")))
    truth = json.load(open(os.path.join(kit, "ground_truth.json")))
    rows = [{"incident": k, "split": "training" if v["split"] == "train" else "held out", "instruction": v["instruction"],
             "alert_service": truth[k]["alert_service"], "answer_service": truth[k]["service"], "answer_cause": truth[k]["cause"].replace("_", " "),
             "victims": truth[k]["victims"]} for k, v in instr.items()]
    train = [r for r in rows if r["split"] == "training"][:40]; held = [r for r in rows if r["split"] == "held out"][:20]
    mixed = [x for pair in zip(train[::2], train[1::2], held) for x in pair] + train[60:]
    return mixed, len(rows)
def rows_from_file(s):
    url = s["file"].format(rev=s["revision"])
    raw = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "rl-builder-canvas-seed-data"}), timeout=120).read()
    text = gzip.decompress(raw).decode("utf-8") if url.endswith(".gz") else raw.decode("utf-8")
    text = text.strip()
    allrows = json.loads(text) if text.startswith("[") else [json.loads(l) for l in text.splitlines() if l.strip()]
    total = len(allrows)
    step = max(1, total // MAX_ROWS)
    return allrows[::step][:MAX_ROWS], total


def build(only):
    os.makedirs(SAMPLES, exist_ok=True)
    old = {}
    cat_path = os.path.join(OUT, "catalog.json")
    if os.path.exists(cat_path):
        old = {d["id"]: d for d in json.load(open(cat_path, encoding="utf-8"))["datasets"]}
    today = datetime.date.today().isoformat()
    out = []
    for s in SEEDS:
        d = {k: v for k, v in s.items() if k not in ("file", "trim", "local")}
        d.setdefault("kind", "dataset")
        if only and s["id"] not in only and s["id"] in old:
            # Keep the rows and Hub facts already fetched; take the text from the list again.
            kept = {k: v for k, v in old[s["id"]].items() if k in ("hub", "rows_total", "sample", "sample_rows", "sample_taken", "trimmed_at", "columns_seen", "sample_error", "revision")}
            out.append({**d, **kept}); continue
        if d["kind"] == "dataset" and s.get("hf"):
            card = hub_card(s["hf"])
            d["hub"] = card
            if not s.get("revision") and card.get("sha"):
                d["revision"] = card["sha"]
            elif card.get("sha") and card["sha"] != s.get("revision"):
                print(f"  note {s['id']}: the Hub is now at {card['sha'][:10]}, the pinned revision is {str(s.get('revision'))[:10]}")
        if s.get("copy"):
            try:
                rows, total = rows_from_local(s) if s.get("local") else rows_from_file(s) if s.get("file") else rows_from_server(s)
            except Exception as e:
                print(f"  FAILED {s['id']}: {e}"); d["sample_error"] = str(e); out.append(d); continue
            n = s.get("trim", 4000)
            rows = [trim_value(r, n) for r in rows]
            lines, size = [], 0
            for r in rows:
                line = json.dumps(r, ensure_ascii=False)
                if size + len(line) > MAX_BYTES and lines:
                    break
                lines.append(line); size += len(line) + 1
            with open(os.path.join(SAMPLES, f"{s['id']}.jsonl"), "w", encoding="utf-8") as f:
                f.write("\n".join(lines) + "\n")
            d.update(rows_total=total, sample=f"samples/{s['id']}.jsonl", sample_rows=len(lines), sample_taken=today, trimmed_at=n,
                     columns_seen=sorted({k for l in lines for k in json.loads(l).keys()}))
            print(f"  {s['id']}: {len(lines)} of {total} rows, {size // 1000} kB")
        else:
            if d["kind"] == "dataset" and s.get("hf") and "config" in s:
                try:
                    q = urllib.parse.quote(s["hf"], safe="")
                    first = get_json(f"{ROWS_SERVER}/rows?dataset={q}&config={urllib.parse.quote(s['config'])}&split={urllib.parse.quote(s['split'])}&offset=0&length=1")
                    d["rows_total"] = int(first.get("num_rows_total") or 0)
                except Exception:
                    pass
            print(f"  {s['id']}: no rows copied ({s.get('no_copy_reason', '')[:60]})")
        out.append(d)
    json.dump({"note": "Built by tools/fetch_seed_samples.py from tools/seed_datasets.py. Each sample keeps its source's license; see seed-data/README.md.",
               "datasets": out, "gyms": GYMS}, open(cat_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"wrote {cat_path}: {len(out)} entries")


if __name__ == "__main__":
    build(set(sys.argv[1:]))
