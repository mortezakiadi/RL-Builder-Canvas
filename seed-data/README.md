# Seed datasets

Real public datasets the canvas can show, explain and suggest. Select a data part on the canvas
(Prompt Dataset, Demonstration Dataset, Preference Pairs, Thumbs Up/Down, Held-out Eval Prompts,
Agent Tasks or Gym) and Properties lists the datasets that fit it, best fit first for the parts
already on your canvas. **Rows** opens the sample with what each column means, **Use it** puts the
dataset in the part, and **Ask** opens the tutor on the dataset and its rows.

## What is in this folder

- `catalog.json`: one entry per dataset: source, pinned revision, license, role, which canvas parts
  it fits, what it is, why you would use it, and what each column means. Built by
  `tools/fetch_seed_samples.py` from the list in `tools/seed_datasets.py`.
- `samples/<id>.jsonl`: up to 200 rows of each dataset whose license allows copying, taken from four
  places in the split. Long text is cut and marked where it was cut.
- `download.py`: fetches a full dataset at the pinned revision:
  `python3 seed-data/download.py --list`, then `python3 seed-data/download.py gsm8k`.

## Roles

- **training**: rows a model may learn from.
- **test set**: never train on it, or its score stops meaning anything. The canvas never offers a
  test set on a part that trains.
- **red-teaming**: harmful requests and attacks, used to teach refusals or to test them. These rows
  contain offensive and harmful text on purpose.
- **gym**: tasks that run in their own containers (WebArena, AgentBench), not a file of rows.

## Licenses

Each sample keeps the license of its source, listed in `catalog.json` and on its Hugging Face page.
The samples here are under MIT, Apache-2.0, CC-BY-4.0 or ODC-BY. Datasets under a non-commercial
license (PKU-SafeRLHF, BeaverTails, AlpacaEval), with no license on their card (kto-mix-14k,
MATH-500, SWE-bench Verified), with problems whose reuse terms are unclear (AIME, AMC), or behind
accepted terms (HarmBench) have a catalog entry and the download script only. No rows of them are
copied here.

To refresh the samples: `python3 tools/fetch_seed_samples.py` (all of them) or with dataset ids.
