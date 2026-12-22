"""The published ratings: TrueSkill Through Time with two extras (EXPERIMENTS E3.4).

`engine.run` keeps doing the bookkeeping (who is eligible, records, divisions, promotions,
inactivity penalty, fight log); this module replaces the ratings in its result. History is
smoothed once per calendar month, right before that month's snapshot, using only bouts up to
the snapshot date, so a list never sees a later bout.
"""

from __future__ import annotations

import collections
import math
from datetime import date as Date

from . import engine
from .config import MODEL, RULES, TTT_MODEL, ModelParams, RankingRules, TTTParams
from .data import Dataset
from .research import stream, ttt


def run(ds: Dataset, ttt_model: TTTParams = TTT_MODEL, model: ModelParams = MODEL, rules: RankingRules = RULES,
        fight_log: dict | None = None) -> engine.RunResult:
    log: dict = {} if fight_log is None else fight_log
    res = engine.run(ds, model=model, rules=rules, fight_log=log)

    rated = sorted((b for b in ds.bouts if b.rated), key=lambda b: (b.date, b.fight_id))
    st = stream.from_records((b.date, b.fight_id, b.event_id, b.a, b.b, b.draw, b.method_class, b.promotion)
                             for b in rated)
    dense: dict[int, int] = {}  # same numbering as from_records
    for b in rated:
        for f in (b.a, b.b):
            dense.setdefault(f, len(dense))
    m = ttt.TTT(st, ttt_model.sigma0, ttt_model.gamma, ttt_model.p_draw, s_ud=ttt_model.s_unanimous,
                s_sm=ttt_model.s_split, promo_k=ttt_model.promo_k, promo_offset=ttt_model.promo_offset,
                promo_window_months=ttt_model.promo_window_months)
    base, scale = ttt_model.display_base, ttt_model.points_per_beta

    # the log entry that carries the rating change of a fighter's date (engine puts it on the last bout)
    change = {(f, e[0]): e for f, entries in log.items() for e in entries if e[5] is not None}
    prob: dict[int, float] = {}  # fight_id -> P(actual winner wins)

    n_days, d = len(st.day_ord), 0
    ym = min(rated[0].date[:7], rules.first_published_month)
    while ym <= res.last_date[:7]:
        end = min(engine._month_end(ym), res.last_date)
        t = Date.fromisoformat(end).toordinal()
        first = d
        while d < n_days and st.day_ord[d] <= t:
            day = Date.fromordinal(st.day_ord[d]).isoformat()
            bouts = rated[st.day_start[d]:st.day_start[d + 1]]
            for b, eta in zip((b for b in bouts if not b.draw), m.predict_day(d)):
                prob[b.fight_id] = 1.0 / (1.0 + math.exp(-eta))
            fighters = {f for b in bouts for f in (b.a, b.b)}
            before = {f: m.prior(dense[f], st.day_ord[d])[0] for f in fighters}
            m.add_day(d)
            for f in fighters:
                change[(f, day)][5] = scale * (m._mean_now(dense[f]) - before[f])
            d += 1
        if d > first:
            for _ in range(ttt_model.sweeps_per_month):
                m.sweep()
        for r in res.snapshots.get(ym, ()):
            mu, var = m.prior(dense[r["id"]], t)
            r["mu"], r["rd"] = base + scale * mu, scale * math.sqrt(var)
            r["score"] = r["mu"] - model.display_k * r["rd"] - r["penalty"]
        ym = engine._next_month(ym)
    assert d == n_days, "every rated bout must be used"

    for p in res.predictions:
        p.p_a = prob[p.fight_id]
    for f, i in dense.items():
        mu, var = m.prior(i, st.day_ord[-1])
        res.states[f].mu, res.states[f].rd = base + scale * mu, scale * math.sqrt(var)
    res.stats["model"] = collections.OrderedDict(nodes=len(m.n_player), bouts=len(m.b_na))
    return res
