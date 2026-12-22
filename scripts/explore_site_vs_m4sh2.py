"""Exploratory (not pre-registered): the site's Glicko model against M4 + H1a + H2 (M4sH2, nested choice),
on the same bouts and population as E3.3."""
import json
import math
from array import array

from mmarank import data, engine
from mmarank.config import BUILD_DIR, MODEL, RAW_DIR
from mmarank.research import report, stream

OUT = BUILD_DIR / "research" / stream.TAG
st = stream.load()
pops = report.populations(st)
pos = {fid: i for i, fid in enumerate(st.fight_id)}
site = array("d", [float("nan")]) * st.n_decisive
for p in engine.run(data.load(RAW_DIR / stream.TAG / "canon.db"), model=MODEL, snapshots=False).predictions:
    i = pos.get(p.fight_id)
    if i is not None:
        q = min(max(p.p_a, 1e-12), 1 - 1e-12)
        site[i] = math.log(q / (1 - q))
assert not any(math.isnan(site[i]) for i in pops["primary"])
sel = json.loads((OUT / "selection_M4sH2.json").read_text())
new = report.procedure_eta(st, OUT, "M4sH2", "own", sel)
s = {"site": report.summary(st, site, pops), "M4sH2": report.summary(st, new, pops)}
for pop in s["site"]:
    a, b = s["site"][pop]["log_loss"], s["M4sH2"][pop]["log_loss"]
    print(f"{pop:22} site {a:.5f} M4sH2 {b:.5f} {b - a:+.5f}")
c = report.compare(st, new, site, pops["primary"], 2000)
print("M4sH2 - site", {k: c[k] for k in ("mean", "event_ci", "month_ci", "brier_diff")})
(OUT / "explore_site_vs_m4sh2.json").write_text(json.dumps({"summary": s, "comparison": c}, indent=1, default=float))
