"""The agent kit's loss, run on a CPU (the trainer itself needs a GPU).
    /opt/anaconda3/bin/python3 -m pytest -q tests/test_agentic_trainer.py
token_loss is copied out of kit/agentic/trainer/trainer.py by its source, so the test always checks the
code that ships. With the saved recipes' settings (dapo, one update per batch) it must give the same
gradient as the trainer gave before these settings existed: -(advantage x log-probability), summed
and divided by the number of trained tokens.
"""
import ast
from pathlib import Path
import pytest
torch = pytest.importorskip("torch")
SRC = Path(__file__).resolve().parent.parent / "kit" / "agentic" / "trainer" / "trainer.py"
def loss_fn(**settings):
    tree = ast.parse(SRC.read_text())
    fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "token_loss")
    env = {"torch": torch, "EPSILON": 0.2, "BETA": 0.0, "LOSS_TYPE": "dapo", "MAX_TOKENS": 512, **settings}
    exec(compile(ast.Module(body=[fn], type_ignores=[]), str(SRC), "exec"), env)
    return env["token_loss"]
def grad_of(loss_of, logp0):
    logp = logp0.clone().requires_grad_(True)
    loss_of(logp).backward()
    return logp.grad
def test_saved_settings_match_the_old_loss():
    logp0, adv, n_tok = torch.tensor([-1.2, -0.4, -2.0]), 0.7, 10
    f = loss_fn()
    new = grad_of(lambda lp: f(lp, lp.detach(), adv, torch.zeros_like(lp), n_tok, 4), logp0)
    old = grad_of(lambda lp: (-(adv * lp)).sum() / n_tok, logp0)
    assert torch.allclose(new, old)
def test_clip_stops_a_second_update_that_moved_too_far():
    f = loss_fn(EPSILON=0.2)
    old = torch.tensor([-1.0, -1.0])
    moved = old + torch.log(torch.tensor([1.5, 1.1]))        # ratios 1.5 (past 1.2) and 1.1 (inside)
    g = grad_of(lambda lp: f(lp, old, 1.0, torch.zeros_like(lp), 2, 1), moved)
    assert g[0].item() == 0.0 and g[1].item() < 0.0           # the clipped token gets no push; the other still does
def test_grpo_weighs_a_short_try_more_per_token_than_dapo():
    lp = torch.tensor([-1.0, -1.0])
    dapo = loss_fn(LOSS_TYPE="dapo")(lp, lp, 1.0, torch.zeros(2), 10, 2)
    grpo = loss_fn(LOSS_TYPE="grpo")(lp, lp, 1.0, torch.zeros(2), 10, 2)
    assert abs(dapo.item() + 0.2) < 1e-6                     # 2 tokens of 10 in the step
    assert abs(grpo.item() + 0.5) < 1e-6                     # this try's mean, over 2 tries
def test_dr_grpo_divides_by_a_fixed_number():
    lp = torch.tensor([-1.0, -1.0, -1.0])
    v = loss_fn(LOSS_TYPE="dr_grpo", MAX_TOKENS=100)(lp, lp, 1.0, torch.zeros(3), 7, 2)
    assert abs(v.item() + 3 / 200) < 1e-6
