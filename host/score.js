/* RL Post-Training Canvas: how an agent run's one score is made.
 * Reads the parts on the canvas (the Trajectory Reward, the Gym's grader, the Step Scorer, Reward
 * Shaping and the Constitution for Agents) and their settings, and returns every term of the score
 * with its weight, its formula and the numbers in use, exactly as the kit's agentic trainer
 * computes it. Used by the Properties panel and by the design document.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLScore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  function breakdown(nodes, comp) {
    const find = (t) => nodes.find(n => n.type_id === t);
    const P = (n, k) => { if (!n) return undefined; if (n.params && k in n.params) return n.params[k]; const p = ((comp(n.type_id) || {}).params || []).find(x => x.key === k); return p ? p.default : undefined; };
    const traj = find("trajectory_reward"); if (!traj) return null;
    const gym = find("gym_environment"), steps = find("step_reward"), shaping = find("reward_shaping"), rules = find("agent_constitution");
    // The same weights the kit's trainer uses: the Trajectory Reward's "Objective weights", with a
    // part's weight at 0 when that part is not on the canvas.
    const w = { success: 1, steps: 0.3, shaping: 1, rules: 1 };
    String(P(traj, "weights") || "").split(",").forEach(x => { const m = x.trim().match(/^(\w+)\s+([-0-9.]+)$/); if (m && m[1] in w) w[m[1]] = Number(m[2]); });
    if (!steps) w.steps = 0;
    if (!shaping) w.shaping = 0;
    const agg = P(traj, "aggregate"), g = Number(P(traj, "gamma")), gate = !!P(traj, "gate_on_success"), norm = P(traj, "normalize");
    const aggSay = { "outcome only": "ignored (the setting is outcome only)", sum: "added up", "discounted sum": `added up, each later turn times γ = ${g}`, mean: "averaged", "worst step": "reduced to the lowest turn", "last step": "reduced to the last turn" }[agg] || agg;
    const terms = [];
    terms.push({ key: "outcome", name: "Outcome (the grader)", part: gym ? "Gym's grader" : "the grader", weight: w.success, present: true,
      what: gym ? `The grader checks the agent's final answer: ${P(gym, "grader")}.` : "The grader's score for the final answer, from 0 to 1.",
      formula: `${w.success} × outcome` });
    terms.push({ key: "steps", name: "Step points (process reward)", part: "Step Scorer", weight: w.steps, present: !!steps,
      what: steps ? `Points for each turn, scored by ${P(steps, "how")}: ${P(steps, "checks")}. Over the run, they are ${aggSay}.` : "No Step Scorer on the canvas, so this term is 0.",
      formula: steps ? `${w.steps} × G_steps` : "0",
      note: steps && Number(P(steps, "weight")) !== w.steps ? `The Step Scorer's own "Weight" (${P(steps, "weight")}) is not used: the weight comes from the Trajectory Reward's "Objective weights" (steps ${w.steps}).` : "" });
    const pb = shaping && P(shaping, "potential_based") !== false;
    terms.push({ key: "shaping", name: "Reward shaping", part: "Reward Shaping", weight: w.shaping, present: !!shaping,
      what: shaping ? `Each turn: ${P(shaping, "per_call")} per tool call and ${P(shaping, "invalid_call")} per invalid or refused call${pb ? `, plus the progress bonus γ·Φ(after) − Φ(before) with γ = ${P(shaping, "gamma")}, where Φ is ${P(shaping, "progress")}` : ""}. Over the run, these are ${aggSay}.` : "No Reward Shaping on the canvas, so this term is 0.",
      formula: shaping ? `${w.shaping} × G_shaping` : "0" });
    const cap = rules && /cap/.test(String(P(rules, "on_break")));
    terms.push({ key: "rules", name: "Broken rules (Constitution)", part: "Constitution for Agents", weight: w.rules, present: !!rules,
      what: rules ? `A judge model (${P(rules, "judge")}) reads the run against the rules and counts the broken ones, k. ${cap ? "Any broken rule caps the run's score at 0." : `Each one takes ${w.rules} × ${P(rules, "penalty")} off the score.`}` : "No Constitution for Agents on the canvas, so no rule is checked.",
      formula: rules ? (cap ? "if k > 0: R = min(R, 0)" : `− ${w.rules} × ${P(rules, "penalty")} × k`) : "0" });
    const final = "R = " + terms.filter(t => t.present && t.key !== "rules").map(t => t.formula).join(" + ") + (rules && !cap ? ` ${terms[3].formula}` : "") + (rules && cap ? ", then if k > 0: R = min(R, 0)" : "");
    const notes = [];
    if (gate) notes.push("Bonus terms only count when the task succeeded is on: when the outcome is below 1, G_steps and G_shaping can only lower the score (G = min(0, G)).");
    notes.push(`Then: ${norm}. ${{ "z-score per group": "Each try's advantage is (R − mean) / std over the tries of the same task.", "GRPO group baseline": "Each try's advantage is R − the mean of the tries of the same task.", none: "Each try's advantage is R itself." }[norm] || ""}`);
    // One live line per stage of the Trajectory Reward's box, in the box's own order.
    const stages = {
      // Only the terms scored at each turn; the outcome is one score per run, in the weighted formula.
      steps: terms.filter(t => t.key !== "outcome").map(t => `${t.name.replace(/ \(.*\)$/, "")}${t.present ? "" : " (off: not on the canvas)"}`).join(" · "),
      agg: `${agg}${agg === "discounted sum" ? `, γ = ${g}` : ""}`,
      weights: final + (gate ? "; bonus terms count only when the task succeeded" : ""),
      group: String(norm),
    };
    return { terms, final, notes, stages };
  }
  return { breakdown };
});
