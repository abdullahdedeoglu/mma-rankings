import random

from mmarank import goat, prime

MS = [f"2010-{m:02d}" for m in range(1, 13)] + ["2011-01"]


def field(star=None, n=300, seed=1, shift=0.0, div="LW", idle=False):
    rng = random.Random(seed)
    rows = [{"id": 100 + i, "mu": rng.gauss(1800, 400) + shift, "penalty": 0.0} for i in range(n)]
    if star is not None:
        rows.append({"id": 1, "mu": star + shift, "penalty": 20.0 if idle else 0.0})
    for r in rows:
        r.update(rd=200.0, score=r["mu"] - 400, div=div, sex="M", w=10, l=1, d=0)
    return rows


def test_index_ignores_a_rise_of_the_whole_division():
    a, _, _ = prime.leads({ym: field(3300) for ym in MS})
    b, unit, _ = prime.leads({ym: field(3300, shift=700) for ym in MS})
    assert abs(a[1][0]["era"] - b[1][0]["era"]) < 1e-9 and b[1][0]["mu"] - a[1][0]["mu"] == 700
    sel = [r["mu"] for r in field(3300)]
    assert abs(unit - goat.expected_gap(301) * goat._sd(sel)) < 1e-6


def test_same_index_as_the_goat_page_for_the_leader():
    s = {ym: field(3300) for ym in MS[:12]}
    assert abs(prime.leads(s)[0][1][0]["era"] - goat.raw_criteria(s, {})[1]["peak"]) < 1e-9


def test_build_takes_the_best_twelve_active_months():
    s = {ym: field(3300 if ym != "2010-05" else 2500) for ym in MS}
    s["2011-02"] = field(4000, idle=True)  # inactive: does not count
    months, unit, top = prime.leads(s)
    log = {1: [["2010-03-05", 0, 100 + i, "W", "SUB", 1.0, "X"] for i in range(300)]}
    g = prime.build(months, unit, top, log, {1: "Star"}, listed={1})
    row = dict(zip(g["columns"], g["fighters"][0]))
    assert row["mu"] == 3300 and row["best"] == "2010-01" and row["first"] >= 12 and row["record"] == "10-1"
    assert (row["w15"], row["l15"], row["thin"]) == (14, 0, 0)  # the star himself holds one of the 15 places
    del s["2010-01"], s["2010-02"]
    months, unit, top = prime.leads(s)
    assert prime.build(months, unit, top, {}, {}, listed={1})["fighters"] == []  # eleven active months are not enough


def test_division_of_most_months_and_first_places_in_small_divisions():
    s = {ym: field(3300, div="LW") for ym in MS[:7]} | {ym: field(3500, div="WW") for ym in MS[7:12]}
    s["2011-01"] = field(3300, n=5)  # too small for the index, but still a first place (as on the GOAT page)
    months, unit, top = prime.leads(s)
    g = prime.build(months, unit, top, {}, {}, listed={1})
    row = dict(zip(g["columns"], g["fighters"][0]))
    assert (row["div"], row["div2"], row["best"]) == ("LW", "WW", "2010-08")
    assert row["first"] == 13 == goat.raw_criteria(s, {})[1]["m1"]


def test_small_or_early_divisions_are_marked():
    months, unit, top = prime.leads({ym: field(3300, n=60) for ym in MS})
    assert prime.build(months, unit, top, {}, {}, listed={1})["fighters"][0][-1] == 1
