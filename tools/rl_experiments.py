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
                "n": 2, "status": "done",
                "title": "Can training spread the correct answer over A to D?",
                "hypothesis": "The judged model never puts the correct answer at D (0 of 160 answers; A 51%, B 34%, C 14%), so a test-wise learner could guess. Asking for an assigned letter in the prompt and checking it in the reward spreads the answers evenly without lowering the final score.",
                "change": "Each training prompt is given a correct-answer letter, A to D in equal shares. The prompt asks for it, and a new Answer check scores whether the answer is at that letter.",
                "control": "The same judged GRPO run trained on the prompts without letters (two seeds), and the untrained model, all tested on the same lettered test prompts. The control shows whether the instruction alone is enough.",
                "metric": "Share of answers at the assigned letter, the most-used letter's share, the final score and the correct answer rate.",
                "win_if": "At least 80% of answers at the assigned letter, no letter above 35%, and the final score's range overlapping or above the control's.",
                "runs": [
                    {"label": "Untrained model", "final": 0.328, "ci": [0.291, 0.366], "correct": 0.288, "extra": "72.5% at the asked letter; most-used letter 26.9%"},
                    {"label": "Control, seed 0", "final": 0.623, "ci": [0.580, 0.665], "correct": 0.663, "extra": "46.3% at the asked letter; B 37.5%"},
                    {"label": "Control, seed 1", "final": 0.662, "ci": [0.620, 0.702], "correct": 0.700, "extra": "55.0% at the asked letter; B 35.6%"},
                    {"label": "Letter check, seed 0", "final": 0.647, "ci": [0.610, 0.685], "correct": 0.738, "extra": "52.5% at the asked letter; B 40.6%"},
                    {"label": "Letter check, seed 1", "final": 0.661, "ci": [0.628, 0.692], "correct": 0.688, "extra": "68.8% at the asked letter; B 28.1%"},
                ],
                "result": "Not a win. Neither seed with the letter check reached 80% at the asked letter (52.5% and 68.8%), and one still put 40.6% of its answers on B. The final scores of all four trained runs overlap (0.623 to 0.662), so the check cost no quality.",
                "interpretation": "Training made the model follow this instruction less: the untrained model put 72.5% at the asked letter, the controls 46% and 55%. The check won some of it back (60.6% against 50.6% on average), but its two seeds differ by 16 points, so the size of the gain is uncertain. A likely reason it was weak: it is one of several checks in the Answer step, so a wrong position moves a try's reward only a little.",
                "decision": "Do not use training for the answer position. A program can do it exactly: move the correct option to the assigned letter and relabel the options, the Answer and the Feedback to match. That is round 3, with no GPU.",
                "evidence": "Post-Training-with-RL docs/13-experiment-answer-position.md, results/exp2_summary.json, results/runs/exp2-*. Five EKS runs on 2026-12-25.",
            },
            {
                "n": 3, "status": "done",
                "title": "Does a program that reorders the options fix the position without hurting quality?",
                "hypothesis": "Moving the correct option to an assigned letter after generation, and relabelling the Answer and Feedback to match, puts nearly every answer at the asked letter and leaves the final score unchanged.",
                "change": "A post-processing step on the control's answers (seed 1); no training. Items a swap could break are left alone: no single answer letter, a letter on two lines, or text naming an option by its letter.",
                "control": "The same 160 answers before reordering.",
                "metric": "Share at the assigned letter, letter spread, final score.",
                "win_if": "At least 99% at the assigned letter, every letter between 20% and 30%, and the final score's range overlapping the control's.",
                "runs": [
                    {"label": "Control seed 1, as written", "final": 0.662, "ci": [0.620, 0.702], "correct": 0.700, "extra": "55.0% at the asked letter; A 34%, B 36%, C 18%, D 13%"},
                    {"label": "The same answers, reordered", "final": 0.673, "ci": [0.629, 0.717], "correct": 0.681, "extra": "98.1% at the asked letter; A 26%, B 24%, C 26%, D 24%"},
                ],
                "result": "Two of the three bars met: the letters are even (24% to 26%) and the final score is unchanged (0.673 against 0.662). 98.1% at the asked letter is just under 99%; the 3 answers still wrong are among the 7 the program left alone.",
                "interpretation": "The position problem is solved by a program in seconds, where two GPU runs of training reached 52.5% and 68.8%. The correct answer rate moved from 70.0% to 68.1% on the same items, 3 answers in 160, which is within one judge pass's variation.",
                "decision": "Keep the reordering after generation, and regenerate the few items it cannot reorder. Move on to the biggest remaining weakness: the judge accepts the distractors in only 2.5% of answers.",
                "evidence": "Post-Training-with-RL tools/reorder_options.py, docs/13-experiment-answer-position.md (Round 3), results/exp3_summary.json.",
            },
            {
                "n": 4, "status": "done",
                "title": "Why are the distractors almost never accepted?",
                "hypothesis": "The judge's distractor question passes in only 2.5% of the judged model's answers. Either the question is too strict to be useful as a reward, or the model cannot write plausible wrong options; a second labeller on 40 answers tells which, before any training.",
                "change": "No training. Claude Fable, given the full AWS documentation page through the AWS Documentation MCP server, judges each wrong option of 40 answers on both halves of the question: wrong by the facts, and believable. (Planned as a person's labels; at the owner's choice a stronger model labelled instead.)",
                "control": "The Sonnet judge's own yes/no on the same 40 answers.",
                "metric": "Agreement between Fable and Sonnet; how often each half fails.",
                "win_if": "Set before reading: at least 80% agreement means the model is the problem and the next round trains on it; less means the judge question is rewritten first.",
                "runs": [
                    {"label": "Sonnet, one yes/no per item", "extra": "0 of 40 acceptable"},
                    {"label": "Fable, option by option, with the docs page", "extra": "15 of 40 acceptable; 12 items have a second correct option; 18 have a distractor that is not believable"},
                ],
                "result": "Agreement 25 of 40 (62.5%), under the 80% bar. Fable found 12 items whose 'wrong' options include a correct one, such as '1 day' beside the answer '24 hours'.",
                "interpretation": "The single question mixes two faults, a second right answer and an unbelievable option, and rejects nearly everything, so it gives GRPO almost no signal. The items with two right answers are a real quality fault the reward should target directly.",
                "decision": "Rewrite the judge's distractor check as two per-option questions (wrong? believable?) and add a code check that no option restates the answer in other units or words. Measure again before training.",
                "evidence": "Post-Training-with-RL docs/14-experiment-distractor-judge.md, labeling/round4_fable.json, labeling/round4_judge.json.",
            },
            {
                "n": 5, "status": "done",
                "title": "Does splitting the distractor question make the judge agree with Fable?",
                "hypothesis": "Round 4's single question mixed two faults. Asked separately for each wrong option (is it wrong? is it believable?), the Sonnet judge should agree with Fable's round 4 labels.",
                "change": "No training. The judge asks two questions per wrong option and the step gets two checks, one per question. A new code check fails a wrong option that gives the answer's amount in other units, such as '1 day' for '24 hours'.",
                "control": "Fable's round 4 labels on the same 40 answers.",
                "metric": "Agreement with Fable per item on the combined verdict, on each half, and per option.",
                "win_if": "Set before running: at least 80% agreement on the combined verdict puts the split question into the next training round; less means the half that disagrees most is reworked first.",
                "runs": [
                    {"label": "Sonnet, split question", "extra": "3 of 40 acceptable (round 4: 0); 'wrong' half agrees on 36 of 40 items; 'believable' half on 26 of 40"},
                    {"label": "Code check, same amount in other units", "extra": "flags 2 items, both also flagged by Fable"},
                ],
                "result": "Agreement 28 of 40 (70%), up from 62.5% but under the 80% bar. On the 'wrong' half Sonnet and Fable now agree on 112 of 120 options.",
                "interpretation": "The 'wrong' half works. The 'believable' half is where they differ: 24 options Fable calls believable, Sonnet does not, and only 2 the other way. Sonnet rejects an option as 'a different kind of thing' whenever it names another service or a feature from another part of the topic.",
                "decision": "Rework the believable question first, then measure again. The code check stays: it caught both unit restatements with no false alarm.",
                "evidence": "Post-Training-with-RL docs/15-experiment-split-judge.md, tools/round5.py, labeling/round5_judge.json, results/exp5_summary.json.",
            },
        ],
    },
}
