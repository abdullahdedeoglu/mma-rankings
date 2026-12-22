"""The published model: ratings replaced consistently, no future information in any list."""

import math
import random

import pytest

from mmarank import engine, methods, site_model
from mmarank.config import MODEL, TTT_MODEL
from mmarank.data import Bout

METHODS = ["KO", "Submission (Armbar)", "Decision (Unanimous)", "Decision (Split)", "Decision (Majority)"]


class _DS:
    def __init__(self, bouts):
        self.bouts, self.sex = bouts, {}


def _bouts(n_months=30, seed=5):
    rng, out, fid = random.Random(seed), [], 0
    for k in range(n_months):
        for day in (5, 19):
            card = rng.sample(range(1, 41), 12)
            for a, b in zip(card[::2], card[1::2]):
                fid += 1
                if b < a and rng.random() < 0.7:
                    a, b = b, a
                method = rng.choice(METHODS)
                x = Bout(fid, fid // 6, f"{2018 + k // 12}-{k % 12 + 1:02d}-{day:02d}", rng.choice(["UFC", "X"]), None,
                         False, methods.classify(method), a, b, rng.random() < 0.03, True, method)
                x.rated = rng.random() > 0.03
                out.append(x)
    return out


def test_no_future_information_in_lists_or_predictions():
    bouts = _bouts()
    full = site_model.run(_DS(bouts))
    cut = site_model.run(_DS([b for b in bouts if b.date <= "2019-06-30"]))
    key = lambda rows: {r["id"]: (r["mu"], r["rd"], r["score"]) for r in rows}
    assert len(cut.snapshots["2019-05"]) > 20
    for ym in ("2018-08", "2019-02", "2019-05"):
        assert key(full.snapshots[ym]) == key(cut.snapshots[ym])
    early = {p.fight_id: p.p_a for p in full.predictions if p.date <= "2019-06-30"}
    assert early == {p.fight_id: p.p_a for p in cut.predictions}


def test_only_ratings_differ_from_the_bookkeeping_engine():
    bouts = _bouts()
    log_new, log_old = {}, {}
    new, old = site_model.run(_DS(bouts), fight_log=log_new), engine.run(_DS(bouts), fight_log=log_old)
    assert new.snapshots.keys() == old.snapshots.keys()
    for ym in new.snapshots:
        for a, b in zip(new.snapshots[ym], old.snapshots[ym], strict=True):
            assert {k: v for k, v in a.items() if k not in ("mu", "rd", "score")} == \
                   {k: v for k, v in b.items() if k not in ("mu", "rd", "score")}
            assert a["score"] == pytest.approx(a["mu"] - MODEL.display_k * a["rd"] - a["penalty"])
            assert 0 < a["rd"] <= TTT_MODEL.sigma0 * TTT_MODEL.points_per_beta + 1e-9
    assert [(p.fight_id, p.a) for p in new.predictions] == [(p.fight_id, p.a) for p in old.predictions]
    assert all(0 < p.p_a < 1 for p in new.predictions)
    for f in log_new:  # same entries, a change exactly where the engine had one
        assert [e[:5] + [e[5] is None] for e in log_new[f]] == [e[:5] + [e[5] is None] for e in log_old[f]]


def test_rating_change_has_the_right_sign():
    x = Bout(1, 1, "2020-01-01", "UFC", None, False, methods.classify("KO"), 1, 2, False, True, "KO")
    x.rated = True
    log: dict = {}
    res = site_model.run(_DS([x]), fight_log=log)
    assert log[1][0][5] > 0 > log[2][0][5]
    assert res.states[1].mu > res.states[2].mu and math.isfinite(res.states[1].rd)
