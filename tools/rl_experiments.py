"""Experiment logs: the rounds run on a recipe, each with its hypothesis, the one thing changed,
the control, the metric and the bar that counts as a win, then the measured result, what it means
and what was decided. build_catalog.py writes them to data/experiments.json; the recipe's detail
view and its design document show them.

Every number here comes from a real run. The source of each round is named in "evidence".
"""

EXPERIMENTS = {
    "ptrl_grpo_quiz": {
        "question": "How do we get a small model to write quiz items an AWS T&C reviewer would accept?",
        "metric_note": "Final score: the Sonnet judge (never used in training) plus the 17 code checks, 0 to 1, on 4 answers to each of the 40 test prompts (160 answers), with a 95% range from resampling the 40 prompts. Correct answer rate: share of answers whose marked letter the judge finds correct.",
        "rounds": [
            {
                "n": 1, "status": "done",
                "title": "Does the reward need a judge, or are code checks enough?",
                "hypothesis": "The 17 code checks teach the format but cannot tell whether the marked answer is right, so adding a judge model to the reward raises the final score and the correct answer rate.",
                "change": "Reward: code checks alone, then code checks plus 4 yes/no questions to the Claude Haiku judge, with the score halved when the judge says the marked answer is wrong.",
                "control": "The same GRPO settings with the code-only reward (two seeds), and the untrained model.",
                "metric": "Final score and correct answer rate on the 40 test prompts.",
                "win_if": "The final score's range clears both code-only seeds, and the correct answer rate rises above the base model's 36%.",
                "runs": [
                    {"label": "Base model, no training", "final": 0.360, "ci": [0.332, 0.386], "correct": 0.359},
                    {"label": "GRPO, code checks only (seed 0)", "final": 0.504, "ci": [0.463, 0.547], "correct": 0.269},
                    {"label": "GRPO, code checks only (seed 1)", "final": 0.555, "ci": [0.512, 0.599], "correct": 0.344},
                    {"label": "GRPO, code checks + judge", "final": 0.685, "ci": [0.637, 0.728], "correct": 0.725},
                ],
                "result": "With the judge the final score rose to 0.685 (range 0.637 to 0.728), above both code-only seeds (0.504 and 0.555), and the correct answer rate rose to 72.5% from 27% and 34%.",
                "interpretation": "The code-only runs learned the format almost perfectly but not correctness: one marked B in 91% of its answers, because nothing in the code reward cared which letter was right. One seed of the judge run is a limit: the gap to code-only is larger than the seed spread seen there (0.05), so the conclusion holds, but the exact size is uncertain.",
                "decision": "Keep the judge in the reward. Next, look at what the judged model still does wrong.",
                "evidence": "Post-Training-with-RL results/runs: trl-grpo-code, trl-grpo-code-s1, trl-grpo-hybrid; results/summary.json.",
            },
            {
                "n": 2, "status": "running",
                "title": "Can training spread the correct answer over A to D?",
                "hypothesis": "The judged model never puts the correct answer at D (0 of 160 answers; A 51%, B 34%, C 14%), so a test-wise learner could guess. Asking for an assigned letter in the prompt and checking it in the reward spreads the answers evenly without lowering the final score.",
                "change": "Each training prompt is given a correct-answer letter, A to D in equal shares. The prompt asks for it, and a new Answer check scores whether the answer is at that letter.",
                "control": "The same judged GRPO run trained on the prompts without letters (two seeds), and the untrained model, all tested on the same lettered test prompts. The control shows whether the instruction alone is enough.",
                "metric": "Share of answers at the assigned letter, the most-used letter's share, the final score and the correct answer rate.",
                "win_if": "At least 80% of answers at the assigned letter, no letter above 35%, and the final score's range overlapping or above the control's.",
                "runs": [],
                "result": "", "interpretation": "", "decision": "",
                "evidence": "Post-Training-with-RL: tools/key_letters.py, the key_at_assigned_letter check in task/verifier.py; runs exp2-*.",
            },
        ],
    },
}
