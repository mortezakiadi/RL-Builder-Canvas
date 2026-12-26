/* The Experiments view: every round of one recipe's experiment log, side by side, so a researcher
 * sees at a glance what was tried, what moved and what was decided.
 *   a summary table of every round: the question, the verdict against the bar set before the run, the decision
 *   per round, a chart: each run's final score as a dot with its 95% range, the control's score as a
 *     dashed line, so a change that sits inside the control's range reads as no change
 *   the bar, the result and the decision in words
 *   a one-page decision note to print or save as PDF
 * Reads data/experiments.json (written from tools/rl_experiments.py).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RLExperiments = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const CONTROL = /control|untrained|answer 1|round 5 wording|sonnet, one yes\/no/i;
  const VERDICT = { win: ["win", "#34d399"], "not a win": ["not a win", "#f87171"], "bar missed": ["bar missed", "#fbbf24"], planned: ["planned", "#94a3b8"], mixed: ["mixed", "#fbbf24"] };
  function badge(v) { const [t, c] = VERDICT[v] || [v || "", "#94a3b8"]; return v ? `<span class="xv" style="border-color:${c};color:${c}">${esc(t)}</span>` : ""; }
  // Dots with 95% ranges on one score axis; the control is a dashed line.
  function chart(runs) {
    const pts = runs.filter(r => typeof r.final === "number");
    if (pts.length < 2) return "";
    const lo = Math.min(...pts.map(r => (r.ci || [r.final])[0])), hi = Math.max(...pts.map(r => (r.ci || [, r.final])[1] ?? r.final));
    const pad = (hi - lo) * 0.15 || 0.05, a = Math.max(0, lo - pad), b = Math.min(1, hi + pad);
    const W = 560, L = 190, rowH = 24, H = pts.length * rowH + 34, x = (v) => L + (v - a) / (b - a) * (W - L - 20);
    const ctl = pts.find(r => CONTROL.test(r.label));
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => a + f * (b - a));
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="xchart" role="img" aria-label="Final score of each run with its 95% range">`;
    ticks.forEach(t => { svg += `<line x1="${x(t)}" y1="4" x2="${x(t)}" y2="${H - 24}" stroke="#334155"/><text x="${x(t)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#94a3b8">${t.toFixed(2)}</text>`; });
    if (ctl) svg += `<line x1="${x(ctl.final)}" y1="4" x2="${x(ctl.final)}" y2="${H - 24}" stroke="#94a3b8" stroke-dasharray="4 3"/>` +
      (ctl.ci ? `<rect x="${x(ctl.ci[0])}" y="4" width="${Math.max(1, x(ctl.ci[1]) - x(ctl.ci[0]))}" height="${H - 28}" fill="#94a3b8" opacity="0.08"/>` : "");
    pts.forEach((r, i) => {
      const y = 16 + i * rowH, isC = r === ctl, col = isC ? "#94a3b8" : "#fb923c";
      svg += `<text x="${L - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#e2e8f0">${esc(r.label.length > 30 ? r.label.slice(0, 18) + "…" + r.label.slice(-11) : r.label)}</text>`;
      if (r.ci) svg += `<line x1="${x(r.ci[0])}" y1="${y}" x2="${x(r.ci[1])}" y2="${y}" stroke="${col}" stroke-width="2"/>`;
      svg += `<circle cx="${x(r.final)}" cy="${y}" r="4.5" fill="${col}"/><text x="${x(r.final) + 8}" y="${y - 6}" font-size="10" fill="${col}">${r.final.toFixed(3)}</text>`;
    });
    return svg + `</svg><div class="xcap">Each dot is a run's final score; the line through it is its 95% range. The dashed line and grey band are the control${ctl ? ` (${esc(ctl.label)})` : ""}: a run inside the band is no clear change.</div>`;
  }
  const pct = (v) => (v == null ? "" : `${Math.round(v * 1000) / 10}%`);
  function roundHtml(r) {
    const runs = r.runs || [];
    return `<div class="xround"><div class="xhead"><b>Round ${r.n}: ${esc(r.title)}</b> ${badge(r.verdict)}</div>
      <div class="xgrid"><div><p><b>Hypothesis:</b> ${esc(r.hypothesis)}</p><p><b>Changed:</b> ${esc(r.change)}</p><p><b>Control:</b> ${esc(r.control)}</p>
        <p><b>Win if (set before the run):</b> ${esc(r.win_if)}</p></div>
      <div>${chart(runs)}${runs.length ? `<table class="xt"><tr><th>Run</th><th>Final</th><th>95% range</th><th>Correct</th><th>Also</th></tr>${runs.map(x => `<tr${CONTROL.test(x.label) ? ' class="xctl"' : ""}><td>${esc(x.label)}</td><td>${x.final != null ? x.final.toFixed(3) : ""}</td><td>${x.ci ? `${x.ci[0].toFixed(3)} to ${x.ci[1].toFixed(3)}` : ""}</td><td>${pct(x.correct)}</td><td>${esc(x.extra || "")}</td></tr>`).join("")}</table>` : ""}</div></div>
      ${r.result ? `<p><b>Result:</b> ${esc(r.result)}</p>` : ""}${r.interpretation ? `<p><b>What it means:</b> ${esc(r.interpretation)}</p>` : ""}${r.decision ? `<p><b>Decision:</b> ${esc(r.decision)}</p>` : ""}
      <p class="dim">Evidence: ${esc(r.evidence || "")}</p></div>`;
  }
  function summary(e) {
    return `<table class="xt xsum"><tr><th>Round</th><th>Question</th><th>Verdict</th><th>What we did next</th></tr>${e.rounds.map(r => `<tr><td>${r.n}</td><td>${esc(r.title)}</td><td>${badge(r.verdict)}</td><td>${esc(r.short || r.decision || "")}</td></tr>`).join("")}</table>`;
  }
  function html(e, title) {
    if (!e || !(e.rounds || []).length) return `<p class="dim">No experiment log for this design yet.</p>`;
    return `<div class="xview"><p class="lead">${esc(e.question)} ${esc(e.metric_note || "")}</p>
      <h4>Every round at a glance</h4>${summary(e)}
      ${e.rounds.map(roundHtml).join("")}</div>`;
  }
  // A one-page note to print or save as PDF: the question, each round's bar, result and decision.
  function note(e, title) {
    const rows = e.rounds.map(r => `<h3>Round ${r.n}: ${esc(r.title)} (${esc(r.verdict || r.status)})</h3>
      <p><b>Bar, set before the run:</b> ${esc(r.win_if)}</p>${r.result ? `<p><b>Result:</b> ${esc(r.result)}</p>` : ""}<p><b>Decision:</b> ${esc(r.decision || r.short || "")}</p>`).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}: decision note</title><style>
      body{font:12px/1.45 -apple-system,Helvetica,Arial,sans-serif;max-width:760px;margin:24px auto;color:#0f172a} h1{font-size:18px} h3{font-size:13px;margin:12px 0 2px} p{margin:2px 0}
      table{border-collapse:collapse;width:100%;margin:8px 0} td,th{border:1px solid #cbd5e1;padding:3px 6px;text-align:left;font-size:11px}</style></head><body>
      <h1>${esc(title)}: decision note</h1><p>${esc(e.question)}</p>
      <table><tr><th>Round</th><th>Verdict</th><th>What we did next</th></tr>${e.rounds.map(r => `<tr><td>${r.n}. ${esc(r.title)}</td><td>${esc(r.verdict || r.status)}</td><td>${esc(r.short || "")}</td></tr>`).join("")}</table>
      ${rows}<p style="margin-top:14px;color:#64748b">Written from the recipe's experiment log on ${new Date().toLocaleDateString()}.</p></body></html>`;
  }
  return { html, note, chart };
});
