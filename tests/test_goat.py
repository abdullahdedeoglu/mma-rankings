import collections
import itertools
import random

from mmarank import goat


def row(i, mu, div="LW", penalty=0.0, sex="M"):
    return {"id": i, "mu": mu, "score": mu - 400 - penalty, "penalty": penalty, "div": div, "sex": sex}


def snaps(months, n=200, star=300.0):
    """One division, evenly spread; fighter 1 leads by `star`."""
    return {ym: [row(1, 2000 + star)] + [row(i, 2000 - i) for i in range(2, n + 1)] for ym in months}


YEAR = [f"2010-{m:02d}" for m in range(1, 13)]


def test_counts_and_wins_use_the_list_before_the_bout():
    s = snaps(YEAR)
    s["2010-06"][1]["mu"] = s["2010-06"][1]["score"] = 0.0  # fighter 2 drops out at the end of June
    log = {1: [["2010-06-20", 1, 2, "W", "SUB", 1.0, "X"],  # still #2 at the end of May
               ["2010-07-20", 2, 2, "W", "SUB", 1.0, "X"],  # unranked at the end of June
               ["2010-08-20", 3, 150, "L", "SUB", -1.0, "X"],
               ["2010-09-20", 4, 3, "NC", "NC", None, "X"]]}
    x = goat.raw_criteria(s, log)[1]
    assert (x["m1"], x["m10"], x["w15"], x["l15"], x["losses"]) == (12, 12, 1, 0, 1)
    assert abs(x["wins"] - 14 / 15) < 1e-12
    assert abs(x["solid"] - 1 / (1 + 1 + goat.SOLID_PRIOR)) < 1e-12


def test_thin_divisions_count_less_and_inactive_months_are_no_peak():
    deep, thin = (goat.raw_criteria(snaps(YEAR, n), {})[1] for n in (300, 30))
    assert deep["reign"] == 12 and abs(thin["reign"] - 12 * 30 / goat.FULL_DEPTH) < 1e-9
    assert goat.expected_gap(30) > goat.expected_gap(300)
    idle = snaps(YEAR)
    for rows in idle.values():
        rows[0]["penalty"] = 20.0
    assert goat.raw_criteria(idle, {}).get(1) is None  # idle in every month: no month counts


def test_early_mark_covers_an_early_peak():
    early = [f"{y}-{m:02d}" for y in (2002, 2003) for m in range(1, 13)]
    late = [f"{y}-{m:02d}" for y in range(2004, 2010) for m in range(1, 13)]
    s = {**snaps(early, star=600.0), **snaps(late, star=100.0)}  # most months late, best months early
    assert goat.build(s, {}, {})["fighters"][0]["early"]
    assert not goat.build(snaps(late), {}, {})["fighters"][0]["early"]


def test_ordinary_number_one_scores_about_one():
    rng, got = random.Random(3), []
    for _ in range(300):
        rows = [row(i, rng.gauss(1800, 400)) for i in range(400)]
        raw = goat.raw_criteria({"2010-01": rows}, {})
        best = max(rows, key=lambda r: r["score"])["id"]
        got.append(raw[best]["peak"] * goat.PEAK_MONTHS)
    assert abs(sum(got) / len(got) - 1) < 0.08


def test_women_are_left_out():
    s = snaps(YEAR)
    for rows in s.values():
        rows[0]["sex"] = "F"
    assert 1 not in goat.raw_criteria(s, {})


def test_nobody_who_could_be_shown_is_left_out(monkeypatch):
    rng = random.Random(1)
    raw = {i: {**{c: rng.random() ** 2 for c in goat.CRITERIA}, "divs": collections.Counter(LW=1), "peak_at": None, "peak_early": 0,
               "m1": 0, "m10": 1, "w15": 0, "l15": 0, "losses": 0, "early": 0} for i in range(500)}
    monkeypatch.setattr(goat, "raw_criteria", lambda *_: raw)
    kept = {r["id"] for r in goat.build({}, {}, {})["fighters"]}
    assert len(kept) < 500
    best = {c: max(x[c] for x in raw.values()) for c in goat.CRITERIA}
    for w in itertools.product((0, 1, 5, 10), repeat=5):
        if any(w):
            order = sorted(raw, key=lambda i: -sum(k * raw[i][c] / best[c] for k, c in zip(w, goat.CRITERIA)))
            assert set(order[:goat.SHOW]) <= kept
