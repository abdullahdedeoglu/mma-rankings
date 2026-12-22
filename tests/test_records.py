from mmarank import records
from mmarank.engine import Prediction, RunResult

N = records.MIN_DEPTH


def months(first, count):
    y, m = first
    return [f"{y + (m - 1 + k) // 12}-{(m - 1 + k) % 12 + 1:02d}" for k in range(count)]


def table(order, n=N, div="LW", penalty=()):
    """n men in one division; `order` are the leaders, best first, the rest are fillers from id 1000."""
    ids = [*order, *range(1000, 1000 + n - len(order))]
    return [{"id": f, "score": 3000 - i, "mu": 3400 - i, "penalty": 20.0 if f in penalty else 0.0, "div": div, "sex": "M"}
            for i, f in enumerate(ids)]


def result(snaps, preds=()):
    return RunResult(snaps, list(preds), {}, "2010-12-31")


def bout(day, opp, res):
    return [day, 0, opp, res, "SUB", 1.0, "X"]


def test_reign_breaks_on_lost_idle_or_thin_months():
    ms = months((2010, 1), 9)
    s = {ym: table([1, 2]) for ym in ms}
    s[ms[2]] = table([2, 1])  # lost the top for a month
    s[ms[6]] = table([1, 2], penalty=(1,))  # idle for over a year
    s[ms[7]] = table([1, 2], n=N - 1)  # division too thin
    got = [(r["id"], r["n"], r["from"], r["now"]) for r in records.reigns(records._History(result(s)))]
    assert got == [(1, 3, ms[3], False), (1, 2, ms[0], False), (2, 1, ms[2], False), (1, 1, ms[8], True)]


def test_climb_and_age_ignore_men_who_were_first_before_the_division_was_deep():
    ms = months((2010, 1), 3)
    s = {ms[0]: table([1, 2], n=20), ms[1]: table([1, 2]), ms[2]: table([2, 1])}
    log = {f: [bout("2009-01-10", 1000, "W"), bout("2010-03-02", 1001, "W")] for f in (1, 2)}
    h = records._History(result(s))
    assert [(r["id"], r["n"], r["bouts"]) for r in records.climbs(h, log)] == [(2, 14, 2)]
    young, old = records.ages(h, {1: "1980-01-05", 2: "1990-03-05"})
    assert [(r["id"], r["n"]) for r in young] == [(2, 240)]
    assert [(r["id"], r["n"]) for r in old] == [(1, 361), (2, 240)]


def test_uncrowned_and_two_divisions():
    ms = months((2010, 1), 4)
    s = {ym: table([1, 2]) + table([3, 4], div="WW") for ym in ms}
    s[ms[3]] = table([5, 2]) + table([1, 4], div="WW")
    h = records._History(result(s))
    assert [(r["id"], r["n"]) for r in records.uncrowned(h)] == [(2, 4), (4, 4)]
    assert [(r["id"], r["divs"]) for r in records.two_divisions(h)] == [(1, [["LW", 3], ["WW", 1]])]


def test_streaks_count_only_listed_rivals_and_end_with_a_loss_or_draw():
    ms = months((2010, 1), 8)
    h = records._History(result({ym: table([1, 2, 3, 4]) for ym in ms}))
    log = {1: [bout("2010-02-10", 2, "W"), bout("2010-03-10", 1100, "W"), bout("2010-04-10", 3, "NC"),
               bout("2010-05-10", 4, "W"), bout("2010-06-10", 1100, "L"), bout("2010-07-10", 2, "W")],
           2: [bout("2010-02-10", 3, "W"), bout("2010-03-10", 4, "D")]}
    assert [(r["id"], r["n"], r["open"], r["best"]) for r in records.streaks(h, log)] == [
        (1, 2, False, 2), (1, 1, True, 2), (2, 1, False, 3)]


def test_streaks_keep_everyone_level_with_the_last_row():
    h = records._History(result({"2010-01": table([1, 2])}))
    log = {f: [bout("2010-02-10", 1, "W")] for f in range(50, 63)}
    assert len(records.streaks(h, log)) == 13


def test_upsets_need_a_listed_loser_and_enough_bouts():
    ms = months((2010, 1), 3)
    h = records._History(result({ym: table([1, 2]) for ym in ms}))
    p = lambda a, b, pa, na=5: Prediction("2010-02-10", a, a, b, pa, na, 9, "X", "SUB")
    res = result({}, [p(50, 1, 0.2), p(51, 2, 0.1), p(52, 1, 0.01, na=2), p(53, 1140, 0.02), p(54, 1, 0.05)])
    assert [r["id"] for r in records._upsets(res, h, {54: "F"})] == [51, 50]


def test_movers():
    order = list(range(1, 21))
    now = [2, 1, *range(3, 14), 20, *range(14, 20)]  # 20 jumps to 14; 1 and 2 swap
    now.remove(5)  # 5 is gone
    s = {"2010-11": table(order) + table([30], div="WW"), "2010-12": table([30, *now]) + table([], div="WW")}
    m = records.movers(records._History(result(s)), {20: [bout("2010-12-03", 9, "W"), bout("2010-11-03", 8, "W")]}, [])
    assert m["up"][0] == {"id": 20, "div": "LW", "was": 20, "now": 14, "bouts": [["W", 9]]}
    assert m["down"][0]["id"] == 5 and m["down"][0]["now"] is None
    assert [(r["id"], r["came"], r["now"]) for r in m["new"]] == [(30, "WW", 1)]
    assert m["upset"] is None


def test_movers_division_change_and_favourites():
    s = {"2010-11": table([1, 2, 3]) + table([], div="WW"), "2010-12": table([1, 3]) + table([*range(2000, 2020), 2], div="WW")}
    h = records._History(result(s))
    favourite = {"date": "2010-12-05", "p": 0.55}
    m = records.movers(h, {}, [favourite])
    gone = next(r for r in m["down"] if r["id"] == 2)
    assert (gone["div"], gone["was"], gone["now"], gone["went"]) == ("LW", 2, None, ["WW", 21])
    assert m["upset"] is None
    assert records.movers(h, {}, [{**favourite, "p": 0.3}])["upset"]["p"] == 0.3
