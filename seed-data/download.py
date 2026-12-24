"""Download a full seed dataset at the revision pinned in catalog.json.

  python3 seed-data/download.py --list
  python3 seed-data/download.py gsm8k                 # writes downloads/gsm8k.jsonl
  python3 seed-data/download.py gsm8k --out my/folder

It uses the Hugging Face `datasets` library when it is installed (pip install datasets),
otherwise it downloads the dataset's raw files at that revision over HTTPS. You accept each dataset's license by
downloading it; the license is printed first. Datasets marked "heldout" are test sets:
never train on them.
"""
import argparse
import json
import os
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))


def catalog():
    return json.load(open(os.path.join(HERE, "catalog.json"), encoding="utf-8"))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("id", nargs="?", help="dataset id from --list")
    ap.add_argument("--out", default="downloads", help="folder to write into (default: downloads)")
    ap.add_argument("--list", action="store_true", help="list the datasets")
    a = ap.parse_args()
    cat = catalog()
    by = {d["id"]: d for d in cat["datasets"]}
    if a.list or not a.id:
        for d in cat["datasets"]:
            print(f"{d['id']:26} {d['role']:8} {d.get('license', ''):28} {d['title']}")
        return
    d = by.get(a.id)
    if not d:
        sys.exit(f"No dataset called {a.id}. Run with --list.")
    print(f"{d['title']}\nLicense: {d.get('license')}  Role: {d['role']}")
    if d["role"] == "heldout":
        print("This is a test set. Never train on it, or its score stops meaning anything.")
    if d.get("kind") == "gym":
        sys.exit(f"{d['title']} is a gym, not a file of rows. Its source is {d.get('repo')}; the canvas deploy kit "
                 "builds its containers when the Gym part's name is set to it.")
    if not d.get("hf"):
        sys.exit(f"Get it from {d.get('repo')}.")
    os.makedirs(a.out, exist_ok=True)
    rev = d.get("revision")
    if d.get("data_dir"):   # a folder of raw files inside the Hub repo (HH-RLHF red-team and harmless-base)
        name = "red_team_attempts.jsonl.gz" if d["data_dir"] == "red-team-attempts" else f"{d['split']}.jsonl.gz"
        url = f"https://huggingface.co/datasets/{d['hf']}/resolve/{rev}/{d['data_dir']}/{name}"
        dest = os.path.join(a.out, f"{d['id']}-{name}")
        urllib.request.urlretrieve(url, dest)
        print(f"Wrote {dest}"); return
    try:
        from datasets import load_dataset
    except ImportError:
        load_dataset = None
    if load_dataset:
        try:
            ds = load_dataset(d["hf"], d.get("config"), split=d.get("split"), revision=rev)
            dest = os.path.join(a.out, f"{d['id']}.jsonl")
            ds.to_json(dest, lines=True, force_ascii=False)
            print(f"Wrote {dest}: {len(ds)} rows (config {d.get('config')}, split {d.get('split')}, revision {str(rev)[:10]})")
            return
        except Exception as e:   # an old or broken install: fetch the raw files instead
            print(f"The datasets library failed ({type(e).__name__}: {e}); fetching the raw files instead.")
    # No working datasets library: fetch the repository's files at the pinned revision over plain HTTPS.
    base = f"https://huggingface.co/api/datasets/{d['hf']}/tree/{rev}?recursive=true"
    files = [f for f in json.load(urllib.request.urlopen(base, timeout=60)) if f.get("type") == "file" and not f["path"].startswith(".")]
    total = sum(f.get("size") or 0 for f in files)
    print(f"Downloading {len(files)} files ({total / 1e6:.1f} MB) at revision {str(rev)[:10]}.")
    for f in files:
        dest = os.path.join(a.out, d["id"], f["path"])
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        urllib.request.urlretrieve(f"https://huggingface.co/datasets/{d['hf']}/resolve/{rev}/{f['path']}", dest)
    print(f"Wrote {os.path.join(a.out, d['id'])}. The rows for config {d.get('config')}, split {d.get('split')} are in the files whose path names them.")


if __name__ == "__main__":
    main()
