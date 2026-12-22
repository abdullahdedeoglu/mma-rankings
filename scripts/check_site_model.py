"""The site smooths history once a month; the accepted test (E3.4) did it daily. Score both on the same bouts."""
import math
from array import array

from mmarank import data, site_model
from mmarank.config import BUILD_DIR, RAW_DIR
from mmarank.research import report, stream

OUT = BUILD_DIR / "research" / stream.TAG
st = stream.load()
pos = {fid: i for i, fid in enumerate(st.fight_id)}
monthly = array("d", [float("nan")]) * st.n_decisive
for p in site_model.run(data.load(RAW_DIR / stream.TAG / "canon.db")).predictions:
    if p.fight_id in pos:
        monthly[pos[p.fight_id]] = math.log(p.p_a / (1 - p.p_a))
daily = array("f")  # stored as 32-bit floats
f = OUT / "M4sH2" / "sigma0=2,gamma=0.15,p_draw=0.005,s_ud=1.0,s_sm=0.7,promo_k=10,promo_offset=0.5.eta"
daily.frombytes(f.read_bytes())
idx = report.populations(st)["primary"]
c = report.compare(st, monthly, daily, idx, 2000)
for name, e in (("monthly", monthly), ("daily", daily)):
    m = report.summary(st, e, {"primary": idx})["primary"]
    print(name, round(m["log_loss"], 5), round(m["accuracy"], 5))
print("monthly - daily", {k: c[k] for k in ("mean", "event_ci")})
