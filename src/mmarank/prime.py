"""Data for Prime vs Prime: every listed fighter's best 12 months, on two scales.

Results alone cannot tell how much stronger the sport has become (PROTOCOL §9, EXPERIMENTS E3.8), so the page shows
two answers, one for each extreme assumption:
  era  the eras were equally strong. Lead over the month's best nine other men of the division, divided by the lead an
       ordinary #1 of a division of that depth and spread has (goat.py). One unit is worth `unit` points: the ordinary
       lead in today's divisions.
  raw  the published ratings mean the same in every year, so the whole rise at the top is real.
"""

from __future__ import annotations

import collections
import statistics

from .config import RULES
from .goat import EARLY, FULL_DEPTH, MIN_DEPTH, _prev, _sd, division_tables, expected_gap

MONTHS = 12


def leads(snapshots: dict[str, list[dict]]) -> tuple[dict[int, list[dict]], float, dict[tuple[str, int], int]]:
    """Per fighter his active months with the era index; the points one unit is worth in the latest month; and who
    was in a top 15 when, as (month, fighter): rank, 0 while inactive; divisions of any size, as on the GOAT page."""
    out: dict[int, list[dict]] = collections.defaultdict(list)
    unit, top = 0.0, {}
    tables = division_tables(snapshots)
    for ym in sorted(tables):
        ordinary = []
        for div, sel in tables[ym].items():
            n = len(sel)
            top.update({(ym, r["id"]): i + 1 if r["penalty"] <= 0 else 0 for i, r in enumerate(sel[:RULES.list_size])})
            if n < MIN_DEPTH:
                continue
            o = expected_gap(n) * _sd([r["mu"] for r in sel])
            if o <= 0:
                continue
            ordinary.append(o)
            nine, ten = sum(r["mu"] for r in sel[:9]), sum(r["mu"] for r in sel[:10])
            for i, r in enumerate(sel):
                if r["penalty"] <= 0:
                    others = (ten - r["mu"]) / 9 if i < 10 else nine / 9
                    out[r["id"]].append({"ym": ym, "era": (r["mu"] - others) / o, "mu": r["mu"], "rd": r["rd"],
                                         "div": div, "n": n, "rank": i + 1, "w": r["w"], "l": r["l"], "d": r["d"], "u": r.get("u", 0)})
        if ordinary:
            unit = statistics.fmean(ordinary)
    return out, unit, top


def build(months: dict[int, list[dict]], unit: float, top: dict[tuple[str, int], int], fight_log: dict[int, list], names: dict[int, str],
          nat: dict[int, str] | None = None, listed: set[int] | None = None) -> dict:
    """The first three arguments come from leads()."""
    rows = []
    first = collections.Counter(f for (_, f), rank in top.items() if rank == 1)
    for f, ms in months.items():
        if (listed is not None and f not in listed) or len(ms) < MONTHS:
            continue
        best = sorted(ms, key=lambda r: (-r["era"], r["ym"]))[:MONTHS]
        # the division of most of the 12 months (ties: of the best month), and a second one with at least 3 of them
        share = collections.Counter(r["div"] for r in best).most_common()
        div = max(share, key=lambda x: (x[1], x[0] == best[0]["div"]))[0]
        other = next((d for d, k in share if d != div and k >= 3), None)
        w = l = 0
        for day, _, opp, result, *_ in fight_log.get(f, ()):
            if (_prev(day[:7]), opp) in top:
                w += result == "W"
                l += result == "L"
        mean = lambda k: statistics.fmean(r[k] for r in best)
        rows.append([f, names.get(f, "?"), (nat or {}).get(f), div,
                     round(mean("era"), 3), round(mean("mu")), round(mean("rd")), best[0]["ym"],
                     f'{best[0]["w"]}-{best[0]["l"]}' + (f'-{best[0]["d"]}' if best[0]["d"] else ""),
                     first[f], w, l, other, best[0]["u"],
                     # thin data: most of the 12 months are early or from a small division
                     int(sum(r["ym"] < EARLY or r["n"] < FULL_DEPTH for r in best) * 2 >= MONTHS)])
    rows.sort(key=lambda r: (-r[4], r[0]))
    return {"unit": round(unit, 1), "columns": ["id", "name", "nat", "div", "era", "mu", "rd", "best", "record", "first",
                                                "w15", "l15", "div2", "nc", "thin"], "fighters": rows}
