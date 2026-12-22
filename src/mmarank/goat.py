"""Data for the GOAT calculator: five criteria per fighter, all measured against rivals of the same time.

Raw rating peaks are not comparable across years (EXPERIMENTS E3.8: 46 of the 50 highest are from 2018 on), and a
plain margin over same-month rivals favours thin divisions. So:
  peak   mean of the best 12 months of (margin over the other top-10 men) / (margin an ordinary #1 of a division
         with that depth and spread would have). 1 = an ordinary #1.
  reign  months at #1 of a division, a month in a thin division counting less (depth / FULL_DEPTH, at most 1)
  wins   wins over men who were in a division top 15 at the end of the month before: #1 = 1 ... #15 = 1/15,
         with the same discount for thin divisions
  span   months in a division top 10, same discount
  solid  top-15 wins / (top-15 wins + all losses + SOLID_PRIOR): few losses, shown against ranked men
peak, reign and span skip months more than a year after the fighter's latest bout (the inactivity penalty is on).
Each criterion is published as a share of the best fighter's value (0-100). The weights are the visitor's.
"""

from __future__ import annotations

import collections
import functools
import math
from statistics import NormalDist

from .config import MEN_DIVISIONS, RULES

CRITERIA = ("peak", "reign", "wins", "span", "solid")
FULL_DEPTH = 150  # ranked men in the division from which a month counts in full
MIN_DEPTH = 15  # a month in a smaller division has no peak index
PEAK_MONTHS = 12
SOLID_PRIOR = 3.0
SHOW = 20  # length of the list on the page; decides which fighters can be left out of the file
EARLY = "2004-01"  # many men have no known division before about 2012; before this month most do not

_N = NormalDist()


@functools.lru_cache(maxsize=None)
def expected_gap(n: int) -> float:
    """Expected (best - mean of 2nd..10th) of n standard normal draws (Blom's approximation)."""
    z = [_N.inv_cdf((n + 0.625 - i) / (n + 0.25)) for i in range(1, 11)]
    return z[0] - sum(z[1:]) / 9


def _sd(v: list[float]) -> float:
    m = math.fsum(v) / len(v)
    return math.sqrt(math.fsum((x - m) ** 2 for x in v) / len(v))


def division_tables(snapshots: dict[str, list[dict]]) -> dict[str, dict[str, list[dict]]]:
    out = {}
    for ym, rows in snapshots.items():
        per = {d: [] for d in MEN_DIVISIONS}
        for r in rows:
            if r["sex"] != "F" and r["div"] in per:
                per[r["div"]].append(r)
        for sel in per.values():
            sel.sort(key=lambda r: -r["score"])
        out[ym] = per
    return out


def _prev(ym: str) -> str:
    y, m = int(ym[:4]), int(ym[5:7])
    return f"{y - 1}-12" if m == 1 else f"{y}-{m - 1:02d}"


def raw_criteria(snapshots: dict[str, list[dict]], fight_log: dict[int, list]) -> dict[int, dict]:
    tables = division_tables(snapshots)
    index: dict[int, list[tuple[float, str]]] = collections.defaultdict(list)
    f: dict[int, dict] = collections.defaultdict(lambda: {
        "reign": 0.0, "span": 0.0, "wins": 0.0, "m1": 0, "m10": 0, "early": 0, "w15": 0, "l15": 0, "divs": collections.Counter()})
    rank: dict[tuple[str, int], tuple[int, float]] = {}  # (month, fighter) -> (division rank, depth discount)
    for ym in sorted(tables):
        for div, sel in tables[ym].items():
            n = len(sel)
            full = min(1.0, n / FULL_DEPTH)
            ordinary = expected_gap(n) * _sd([r["mu"] for r in sel]) if n >= MIN_DEPTH else 0.0
            top10 = sum(r["mu"] for r in sel[:10])
            for i, r in enumerate(sel[:RULES.list_size]):
                rank[ym, r["id"]] = (i + 1, full)
                if i >= 10 or r["penalty"] > 0:
                    continue
                x = f[r["id"]]
                x["m10"] += 1
                x["span"] += full
                x["early"] += ym < EARLY
                x["divs"][div] += 1
                if i == 0:
                    x["m1"] += 1
                    x["reign"] += full
                if ordinary > 0:
                    others = (top10 - r["mu"]) / 9
                    index[r["id"]].append(((r["mu"] - others) / ordinary, ym))
    for i, x in f.items():
        best = sorted(index[i], reverse=True)[:PEAK_MONTHS]
        # fewer than 12 such months: the missing ones count as 0, so one good month is not a peak
        x["peak"] = max(0.0, sum(v for v, _ in best) / PEAK_MONTHS)
        x["peak_at"] = best[0][1] if best else None
        x["peak_early"] = sum(ym < EARLY for _, ym in best)
        losses = 0
        for day, _, opp, result, *_ in fight_log.get(i, ()):
            hit = rank.get((_prev(day[:7]), opp))
            if result == "W" and hit:
                x["w15"] += 1
                x["wins"] += hit[1] * (RULES.list_size + 1 - hit[0]) / RULES.list_size
            elif result == "L":
                losses += 1
                x["l15"] += hit is not None
        x["losses"] = losses
        x["solid"] = x["w15"] / (x["w15"] + losses + SOLID_PRIOR)
    return dict(f)


def build(snapshots: dict[str, list[dict]], fight_log: dict[int, list], names: dict[int, str],
          nat: dict[int, str] | None = None) -> dict:
    raw = raw_criteria(snapshots, fight_log)
    top = {c: max((x[c] for x in raw.values()), default=0.0) or 1.0 for c in CRITERIA}
    share = {i: [100 * x[c] / top[c] for c in CRITERIA] for i, x in raw.items()}
    # A fighter beaten on every criterion by SHOW others can never be on the page, whatever the weights.
    keep: list[int] = []
    for i in sorted(share, key=lambda i: (-sum(share[i]), i)):  # anyone who beats i on everything comes first
        s = share[i]
        if sum(all(a >= b for a, b in zip(share[j], s)) for j in keep) < SHOW:
            keep.append(i)
    rows = []
    for i in keep:
        x = raw[i]
        rows.append({
            "id": i, "name": names.get(i, "?"), "nat": (nat or {}).get(i), "s": [round(v, 1) for v in share[i]],
            "div": x["divs"].most_common(1)[0][0], "peak_at": x["peak_at"],
            "m1": x["m1"], "m10": x["m10"], "w15": x["w15"], "l15": x["l15"], "losses": x["losses"],
            "early": x["early"] * 2 >= x["m10"] or x["peak_early"] * 2 >= PEAK_MONTHS,
        })
    return {"criteria": list(CRITERIA), "show": SHOW, "full_depth": FULL_DEPTH, "fighters": rows}
