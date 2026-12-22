"""Score level over the years (PROTOCOL §3, pool level diagnostic; EXPERIMENTS E3.8). Exploratory: nothing is tuned.
Usage: score_drift.py TAG OUT.json [PROMO_OFFSET | off]     (default: the site's 0.5; off = every debutant starts at 1500)

Fits like the site (one sweep per month). For every December since 1997 it stores two ratings of each eligible man
(>= 3 rated bouts, active in the last 24 months):
  now  = the rating known at that month's end (what the site shows)
  hind = the rating of the same day after the whole history is known (40 more sweeps at the end)
"""
import json
import math
import sys
from datetime import date

from mmarank import data, engine
from mmarank.config import RAW_DIR, TTT_MODEL as P
from mmarank.research import stream, ttt

tag, out = sys.argv[1], sys.argv[2]
offset = sys.argv[3] if len(sys.argv) > 3 else str(P.promo_offset)
ds = data.load(RAW_DIR / tag / "canon.db")
snaps = engine.run(ds).snapshots
rated = sorted((b for b in ds.bouts if b.rated), key=lambda b: (b.date, b.fight_id))
st = stream.from_records((b.date, b.fight_id, b.event_id, b.a, b.b, b.draw, b.method_class, b.promotion) for b in rated)
dense: dict[int, int] = {}
for b in rated:
    for f in (b.a, b.b):
        dense.setdefault(f, len(dense))
hyp = {} if offset == "off" else {"promo_k": P.promo_k, "promo_offset": float(offset),
                                  "promo_window_months": P.promo_window_months}
m = ttt.TTT(st, P.sigma0, P.gamma, P.p_draw, s_ud=P.s_unanimous, s_sm=P.s_split, **hyp)
show = lambda x: P.display_base + P.points_per_beta * x

rows, loss = [], {}
days = [date.fromordinal(t).isoformat() for t in st.day_ord]
for d, day in enumerate(days):
    for eta in m.predict_day(d):
        s = loss.setdefault(day[:4], [0, 0.0])
        s[0] += 1
        s[1] += math.log1p(math.exp(-eta))
    m.add_day(d)
    if d + 1 == len(days) or days[d + 1][:7] != day[:7]:
        m.sweep()
        if day[5:7] == "12" and day[:4] >= "1997":
            t = date(int(day[:4]), 12, 31).toordinal()
            for r in snaps[day[:7]]:
                if r["sex"] != "F":
                    i = dense[r["id"]]
                    mu, var = m.prior(i, t)
                    rows.append([int(day[:4]), r["id"], r["div"], show(mu), P.points_per_beta * math.sqrt(var), m.last_node[i], t])
for _ in range(40):
    m.sweep()


def mean(k: int) -> float:
    return (m.fwd_tau[k] + m.lik_tau[k] + m.bwd_tau[k]) / (m.fwd_pi[k] + m.lik_pi[k] + m.bwd_pi[k])


for r in rows:  # between two fights the smoothed mean moves in a straight line
    k, t = r[5], r[6]
    q = m.n_next[k]
    x = mean(k)
    if q >= 0:
        x += (mean(q) - x) * (t - m.n_t[k]) / (m.n_t[q] - m.n_t[k])
    r[5:] = [show(x)]
debut: dict[str, list[float]] = {}
first: dict[int, str] = {}
for b in rated:
    for f in (b.a, b.b):
        first.setdefault(f, b.date[:4])
for f, y in first.items():
    debut.setdefault(y, []).append(show(m.debut_mu.get(dense[f], 0.0)))
json.dump({"offset": offset, "loss": loss, "debut": {y: sum(v) / len(v) for y, v in debut.items()},
           "columns": ["year", "id", "div", "now", "rd", "hind"], "rows": rows}, open(out, "w"))
print("done", offset, len(rows))
