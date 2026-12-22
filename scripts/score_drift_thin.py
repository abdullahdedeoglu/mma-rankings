"""Equal pool size test for E3.8: thin the December 2026 divisions to their size in an earlier year, at random.
Usage: score_drift_thin.py DRIFT.json   (the output of score_drift.py)"""
import collections
import json
import random
import statistics as st
import sys
D=json.load(open(sys.argv[1])); by=collections.defaultdict(lambda:collections.defaultdict(list))
DIV={"HW","LHW","MW","WW","LW","FW","BW","FLW"}
for y,i,dv,now,rd,h in D["rows"]:
    if dv in DIV: by[y][dv].append((now-2*rd,now))
random.seed(7)
def top(l): return [m for _,m in sorted(l,reverse=True)[:15]]
def gap(l): t=top(l); return t[0]-st.mean(t[1:10]) if len(t)>=10 else None
for ref in(2000,2006,2012):
    A=[];G=[]
    for _ in range(400):
        a=[];g=[]
        for dv in DIV:
            n=len(by[ref][dv]); l=by[2026][dv]
            if n<15: continue
            s=random.sample(l,min(n,len(l))); a+=top(s); g.append(gap(s))
        A.append(st.mean(a)); G.append(st.mean(g))
    ok=[d for d in DIV if len(by[ref][d])>=15]
    print(ref,"sizes",{d:len(by[ref][d]) for d in ok},"actual top %.0f"%st.mean([m for d in ok for m in top(by[ref][d])]),"2026 %.0f"%st.mean([m for d in ok for m in top(by[2026][d])]),"2026 thinned %.0f"%st.mean(A),
     "| gap actual %.0f, 2026 %.0f, thinned %.0f"%(st.mean(gap(by[ref][d]) for d in ok),st.mean(gap(by[2026][d]) for d in ok),st.mean(G)))
print({y:sum(len(by[y][d]) for d in DIV) for y in(1997,2000,2003,2006,2009,2012,2015,2020,2026)})
