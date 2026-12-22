"""Data for the records page: a handful of all-time records and the movers of the latest month.

Everything is counted on the site's own men's division lists; no new model. Small early divisions make records
easy (EXPERIMENTS E3.8), so a division's month counts only when at least MIN_DEPTH men were eligible in it.
Months in which a fighter carries the inactivity penalty (over a year since the last bout) do not count for him.
"""

from __future__ import annotations

import collections

from .config import RULES
from .engine import RunResult
from .goat import FULL_DEPTH as MIN_DEPTH
from .goat import _prev, division_tables

SIZE = 10  # rows per record
MOVERS = 5
MIN_BOUTS = 3  # both men, before the bout, for an upset: with less data the probability means little
LIST = RULES.list_size
RECORDS = ("reigns", "upsets", "streaks", "climbs", "uncrowned", "two", "young", "old")


def _month_no(ym: str) -> int:
    return int(ym[:4]) * 12 + int(ym[5:7])


def _top(rows: list[dict], key, size: int = SIZE) -> list[dict]:
    return sorted(rows, key=key)[:size]


class _History:
    """Ranks per month, and the qualified months (deep enough division, active fighter)."""

    def __init__(self, res: RunResult):
        self.months = sorted(res.snapshots)
        self.tables = division_tables(res.snapshots)
        self.rank: dict[tuple[str, int], tuple[int, str]] = {}  # qualified division, any activity, top 15
        self.held: dict[int, list[tuple[str, int, str]]] = collections.defaultdict(list)  # active men, by month
        for ym in self.months:
            for div, sel in self.tables[ym].items():
                if len(sel) < MIN_DEPTH:
                    continue
                for i, r in enumerate(sel[:LIST]):
                    self.rank[ym, r["id"]] = (i + 1, div)
                    if r["penalty"] <= 0:
                        self.held[r["id"]].append((ym, i + 1, div))
        # A man's very first month at #1, kept only if it qualifies: otherwise he got there in a thinner time
        self.first_top: dict[int, tuple[str, str]] = {}
        early: set[int] = set()
        for ym in self.months:
            for div, sel in self.tables[ym].items():
                if sel and (f := sel[0]["id"]) not in self.first_top and f not in early:
                    if len(sel) >= MIN_DEPTH and sel[0]["penalty"] <= 0:
                        self.first_top[f] = (ym, div)
                    else:
                        early.add(f)


def reigns(h: _History) -> list[dict]:
    """Longest unbroken runs of months at #1 of one division."""
    out = []
    for f, months in h.held.items():
        run: dict | None = None
        for ym, rank, div in months:
            if rank != 1:
                run = None
            elif run and run["div"] == div and _month_no(ym) == _month_no(run["to"]) + 1:
                run["to"] = ym
                run["n"] += 1
            else:
                run = {"id": f, "div": div, "from": ym, "to": ym, "n": 1}
                out.append(run)
    for r in out:
        r["now"] = r["to"] == h.months[-1]
    return _top(out, lambda r: (-r["n"], r["from"], r["id"]))


def uncrowned(h: _History) -> list[dict]:
    """Most months at #2 without a single month at #1, in any division, deep or not."""
    ever = {sel[0]["id"] for per in h.tables.values() for sel in per.values() if sel}
    out = []
    for f, months in h.held.items():
        second = [(ym, div) for ym, rank, div in months if rank == 2]
        if second and f not in ever:
            out.append({"id": f, "n": len(second), "divs": list(dict.fromkeys(d for _, d in second)),
                        "from": second[0][0], "to": second[-1][0]})
    return _top(out, lambda r: (-r["n"], r["from"], r["id"]))


def two_divisions(h: _History) -> list[dict]:
    """Men who were #1 in more than one division, by the months in the lesser of the two."""
    out = []
    for f, months in h.held.items():
        c = collections.Counter(div for _, rank, div in months if rank == 1)
        if len(c) > 1:
            out.append({"id": f, "divs": [[d, n] for d, n in c.most_common()], "n": c.most_common(2)[1][1]})
    return _top(out, lambda r: (-len(r["divs"]), -r["n"], -sum(n for _, n in r["divs"]), r["id"]))


def climbs(h: _History, fight_log: dict[int, list]) -> list[dict]:
    """Shortest time from the first recorded bout to #1."""
    out = []
    for f, (ym, div) in h.first_top.items():
        start = fight_log[f][0][0]
        out.append({"id": f, "div": div, "n": _month_no(ym) - _month_no(start),
                    "bouts": sum(e[0][:7] <= ym for e in fight_log[f]), "from": start[:7], "to": ym})
    return _top(out, lambda r: (r["n"], r["bouts"], r["id"]))


def ages(h: _History, born: dict[int, str]) -> tuple[list[dict], list[dict]]:
    """Youngest men at their first month at #1 and oldest at their last one (age in months)."""
    young = [{"id": f, "div": div, "n": _month_no(ym) - _month_no(born[f]), "at": ym}
             for f, (ym, div) in h.first_top.items() if born.get(f)]
    old = []
    for f, months in h.held.items():
        last = next(((ym, div) for ym, rank, div in reversed(months) if rank == 1), None)
        if last and born.get(f):
            old.append({"id": f, "div": last[1], "n": _month_no(last[0]) - _month_no(born[f]), "at": last[0]})
    return _top(young, lambda r: (r["n"], r["id"])), _top(old, lambda r: (-r["n"], r["id"]))


def streaks(h: _History, fight_log: dict[int, list]) -> list[dict]:
    """Most wins over top-15 men without a loss or draw in between (NC and DQ are skipped)."""
    out = []
    for f, log in fight_log.items():
        run = None
        for day, _, opp, result, *_ in log:
            if result in ("L", "D"):
                if run:
                    run["open"] = False
                run = None
            elif result == "W":
                hit = h.rank.get((_prev(day[:7]), opp))
                if hit:
                    if run is None:
                        run = {"id": f, "n": 0, "div": hit[1], "from": day[:7], "best": hit[0], "open": True}
                        out.append(run)
                    run["n"] += 1
                    run["to"], run["div"], run["best"] = day[:7], hit[1], min(run["best"], hit[0])
    out.sort(key=lambda r: (-r["n"], not r["open"], r["best"], r["from"], r["id"]))
    return [r for r in out if r["n"] >= out[min(SIZE, len(out)) - 1]["n"]]  # everyone level with the last row stays


def _upsets(res: RunResult, h: _History, sex: dict[int, str]) -> list[dict]:
    out = []
    for p in res.predictions:
        hit = h.rank.get((_prev(p.date[:7]), p.b))
        if hit and min(p.n_a, p.n_b) >= MIN_BOUTS and sex.get(p.a) != "F":
            out.append({"id": p.a, "opp": p.b, "date": p.date, "p": round(p.p_a, 4), "rank": hit[0], "div": hit[1],
                        "method": p.method_class, "promo": p.promotion})
    return sorted(out, key=lambda r: (r["p"], r["date"], r["id"]))


def movers(h: _History, fight_log: dict[int, list], upsets: list[dict]) -> dict:
    """Changes between the last two monthly lists. Ranks go beyond 15, so newcomers show where they came from."""
    ym, before = h.months[-1], _prev(h.months[-1])

    def ranks(m: str) -> dict[int, tuple[str, int]]:
        return {r["id"]: (div, i + 1) for div, sel in h.tables.get(m, {}).items() for i, r in enumerate(sel)}

    now, old = ranks(ym), ranks(before)
    up, down, new_here = [], [], []
    for f in now.keys() | old.keys():
        (div, new), (odiv, was) = now.get(f, (None, None)), old.get(f, (None, None))
        if min(new or 999, was or 999) > LIST:
            continue
        bouts = [[e[3], e[2]] for e in fight_log.get(f, ()) if e[0][:7] == ym]
        row = {"id": f, "div": div or odiv, "was": was if div == odiv or div is None else None, "now": new, "bouts": bouts}
        if div and div != odiv:  # changed division, or was not eligible a month ago
            if new <= LIST:
                new_here.append({**row, "came": odiv})
            else:  # left a published list for another division
                down.append({**row, "div": odiv, "was": was, "now": None, "went": [div, new]})
        elif new is None:
            down.append(row)
        elif new < was and new <= LIST:
            up.append(row)
        elif new > was and was <= LIST:
            down.append(row)
    up.sort(key=lambda r: (r["now"] - r["was"], r["now"], r["id"]))
    new_here.sort(key=lambda r: (r["now"], r["id"]))
    down.sort(key=lambda r: (r["now"] is not None, r["was"] - (r["now"] or 0), r["was"], r["id"]))
    return {"month": ym, "before": before, "up": up[:MOVERS], "down": down[:MOVERS], "new": new_here[:MOVERS],
            "upset": next((u for u in upsets if u["date"][:7] == ym and u["p"] < 0.5), None)}


def build(res: RunResult, fight_log: dict[int, list], names: dict[int, str], sex: dict[int, str],
          nat: dict[int, str] | None = None, born: dict[int, str] | None = None, listed: set[int] | None = None) -> dict:
    h = _History(res)
    upsets = _upsets(res, h, sex)
    young, old = ages(h, born or {})
    out = {"min_depth": MIN_DEPTH, "through": res.last_date, "reigns": reigns(h), "upsets": upsets[:SIZE],
           "streaks": streaks(h, fight_log), "climbs": climbs(h, fight_log), "uncrowned": uncrowned(h),
           "two": two_divisions(h), "young": young, "old": old, "movers": movers(h, fight_log, upsets)}
    m = out["movers"]
    used = {r["id"] for k in RECORDS for r in out[k]} | {r["opp"] for r in out["upsets"]}
    used |= {i for k in ("up", "down", "new") for r in m[k] for i in (r["id"], *(o for _, o in r["bouts"]))}
    if m["upset"]:
        used |= {m["upset"]["id"], m["upset"]["opp"]}
    # id -> name, country, has a page of his own
    out["people"] = {i: [names.get(i, "?"), (nat or {}).get(i), int(listed is None or i in listed)] for i in sorted(used)}
    return out
