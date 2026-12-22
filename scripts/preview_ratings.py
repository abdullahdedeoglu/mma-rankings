"""Current ratings of the candidate model M4 + H1a + H2 (full-sequence settings, EXPERIMENTS E3.4), for a list preview.
Usage: preview_ratings.py TAG REFIT_DAYS OUT.json   -> {canon fighter id: [mean, variance]} in beta units, as of the last day.
Between refits the model only filters forward; debut priors are fixed from that state (daily refits in the tested runs)."""
import json
import sys
import time

from mmarank import data
from mmarank.config import RAW_DIR
from mmarank.research import stream, ttt

tag, every, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
st = stream.load(tag)
rated = sorted((b for b in data.load(RAW_DIR / tag / "canon.db").bouts if b.rated), key=lambda b: (b.date, b.fight_id))
dense: dict[int, int] = {}
for b in rated:
    for f in (b.a, b.b):
        dense.setdefault(f, len(dense))
assert len(dense) == st.n_fighters
t0 = time.time()
m = ttt.TTT(st, 2.0, 0.15, 0.005, s_ud=1.0, s_sm=0.7, promo_k=10, promo_offset=0.5)
last = st.day_ord[0]
for d in range(len(st.day_ord)):
    m.add_day(d)
    if st.day_ord[d] - last >= every:
        m.sweep()
        last = st.day_ord[d]
print(f"online part {time.time() - t0:.0f}s", flush=True)
t = st.day_ord[-1]
prev = None
for s in range(40):
    m.sweep()
    if s in (29, 39):
        cur = [m.prior(i, t)[0] for i in range(st.n_fighters)]
        if prev:
            print(f"last 10 sweeps: max change {max(abs(x - y) for x, y in zip(cur, prev)):.1e} beta")
        prev = cur
json.dump({f: m.prior(i, t) for f, i in dense.items()}, open(out, "w"))
print(f"done {time.time() - t0:.0f}s")
