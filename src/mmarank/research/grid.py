"""Pre-registered hyperparameter grids (PROTOCOL §6.1) and a parallel runner.

Each configuration is run once over the whole stream. Its predictions (eta per
decisive bout, float32) and a small JSON summary are written to
<out>/<model>/<config>.{eta,json}; finished configurations are skipped, so a run
can be resumed.
"""

from __future__ import annotations

import itertools
import json
import multiprocessing as mp
import os
import time
from array import array
from pathlib import Path

from . import evaluate, models
from .stream import Stream


def _product(**axes) -> list[dict]:
    keys = list(axes)
    return [dict(zip(keys, vals)) for vals in itertools.product(*(axes[k] for k in keys))]


# Pre-registered axes (PROTOCOL §6.1, v0.9).
AXES: dict[str, dict[str, list]] = {
    "M0": {"K": [16, 24, 32, 48, 64, 80, 96, 128, 160, 200, 256]},
    "M1": {"c": [0, 10, 20, 30, 40, 55, 70, 90], "rd0": [150, 200, 250, 300, 350, 450], "min_rd": [0, 30, 50, 70]},
    "M2": {"tau": [0.2, 0.5, 0.8, 1.2], "rd0": [150, 200, 250, 300, 350, 450],
           "sigma0": [0.03, 0.06, 0.12, 0.2, 0.3, 0.4]},
    "M3": {"sigma0": [0.5, 1, 1.5, 2, 3, 4], "gamma": [0, 0.05, 0.1, 0.15, 0.2, 0.3], "p_draw": [0.005, 0.014, 0.03]},
    # M4 (protocol v0.10): the same pre-registered axes as M3, without M3's result-driven extensions.
    "M4": {"sigma0": [0.5, 1, 1.5, 2, 3, 4], "gamma": [0, 0.05, 0.1, 0.15, 0.2, 0.3], "p_draw": [0.005, 0.014, 0.03]},
    # Hypotheses on M4 (protocol v0.11). Base fixed at the S1 full-sequence choice (E3.2); one config for the
    # paired baseline, and only the hypothesis parameters vary.
    "M4base": {"sigma0": [2], "gamma": [0.15], "p_draw": [0.005]},
    "M4H1a": {"sigma0": [2], "gamma": [0.15], "p_draw": [0.005], "s_ud": [0.8, 0.9, 1.0], "s_sm": [0.55, 0.7, 0.85]},
    # H2 is added to the model accepted after H1a: if H1a is accepted, its full-sequence s values are added
    # here before the run (see PROTOCOL §7.1); promo_offset in beta units (site: 100 points ~ 0.5 beta).
    "M4H2": {"sigma0": [2], "gamma": [0.15], "p_draw": [0.005], "promo_k": [3, 10, 30], "promo_offset": [0, 0.25, 0.5]},
    # H1a was accepted (E3.4): base for H2 becomes M4 + H1a at its full-sequence choice, and H2 is rerun on it.
    # The M4H2 run above (on M4base) is kept as information only.
    "M4s": {"sigma0": [2], "gamma": [0.15], "p_draw": [0.005], "s_ud": [1.0], "s_sm": [0.7]},
    "M4sH2": {"sigma0": [2], "gamma": [0.15], "p_draw": [0.005], "s_ud": [1.0], "s_sm": [0.7],
              "promo_k": [3, 10, 30], "promo_offset": [0, 0.25, 0.5]},
}
# Extensions made by the grid-edge rule (§6.1 item 5), one list per round; logged in EXPERIMENTS.md.
EXTENSIONS: list[dict[str, dict[str, list]]] = [
    # round 1 (2026-11-06, E2.1)
    {"M1": {"rd0": [550]}, "M2": {"tau": [1.6], "rd0": [550]}, "M3": {"p_draw": [0.046]}},
    # round 2 (2026-11-06, E2.1)
    {"M2": {"tau": [2.0]}, "M3": {"p_draw": [0.062]}},
    # round 3 (2026-11-06, E2.1): last one allowed for p_draw
    {"M3": {"p_draw": [0.078]}},
    # round 4 (2026-12-15, E3.4): s_sm hit its upper edge 0.85; 1.0 is the last valid value
    {"M4H1a": {"s_sm": [1.0]}},
    # round 5 (2026-12-20, E3.4): H2 offset hit its upper edge 0.5 in every test year
    {"M4sH2": {"promo_offset": [0.75]}},
    # round 6 (2026-12-20, E3.4): offset 0.75 was again the upper edge in most test years
    {"M4sH2": {"promo_offset": [1.0]}},
]
MAX_EXTENSIONS = 3


def axes(model: str) -> dict[str, list]:
    ax = {k: list(v) for k, v in AXES[model].items()}
    for rnd in EXTENSIONS:
        for k, vals in rnd.get(model, {}).items():
            ax[k] = sorted(set(ax[k]) | set(vals))
    return ax


GRIDS: dict[str, list[dict]] = {m: _product(**axes(m)) for m in AXES}
PARAM_COUNT = {"M0": 1, "M1": 3, "M2": 3, "M3": 3, "M4": 3, "M4base": 3, "M4H1a": 5, "M4H2": 5, "M4s": 5, "M4sH2": 7}
# Natural grid edges that do not trigger the extension rule (PROTOCOL §6.1, item 5).
NATURAL_EDGES = {("M1", "c", 0), ("M1", "min_rd", 0), ("M3", "gamma", 0), ("M4", "gamma", 0),
                 ("M4H1a", "s_ud", 1.0), ("M4H1a", "s_sm", 1.0)}  # s = 1 is "no softening"; it cannot go higher


def config_id(params: dict) -> str:
    return ",".join(f"{k}={v}" for k, v in params.items())


def parse_id(cid: str) -> dict:
    out = {}
    for part in cid.split(","):
        k, v = part.rsplit("=", 1)
        out[k] = float(v) if "." in v else int(v)
    return out


_ST: Stream | None = None
_MASK = None


def _work(job):
    model, params, outdir = job
    cid = config_id(params)
    t0 = time.time()
    eta = models.run(model, _ST, params)
    summary = evaluate.summarize(_ST, eta, _MASK)
    summary.update({"model": model, "params": params, "seconds": round(time.time() - t0, 1)})
    with open(outdir / f"{cid}.eta", "wb") as fh:
        array("f", eta).tofile(fh)
    (outdir / f"{cid}.json").write_text(json.dumps(summary))
    return model, cid, summary["seconds"]


def _init_worker(st: Stream) -> None:
    global _ST, _MASK
    _ST = st
    _MASK = evaluate.primary_mask(st)


def run_grid(st: Stream, model_names, out: Path, workers: int | None = None, verbose: bool = True) -> None:
    global _ST, _MASK
    _ST = st
    _MASK = evaluate.primary_mask(st)
    jobs = []
    for m in model_names:
        d = out / m
        d.mkdir(parents=True, exist_ok=True)
        for p in GRIDS[m]:
            if not (d / f"{config_id(p)}.json").exists():
                jobs.append((m, p, d))
    if verbose:
        print(f"{len(jobs)} configurations to run", flush=True)
    if not jobs:
        return
    workers = workers or max(1, (os.cpu_count() or 2) - 1)
    if "fork" in mp.get_all_start_methods():
        ctx, init, initargs = mp.get_context("fork"), None, ()  # workers inherit the stream
    else:  # Windows: each worker gets a pickled copy of the stream once
        ctx, init, initargs = mp.get_context("spawn"), _init_worker, (st,)
    with ctx.Pool(workers, initializer=init, initargs=initargs) as pool:
        for k, (m, cid, sec) in enumerate(pool.imap_unordered(_work, jobs), 1):
            if verbose:
                print(f"[{k}/{len(jobs)}] {m} {cid} {sec}s", flush=True)


def load_summaries(out: Path, model: str) -> dict[str, dict]:
    return {p.stem: json.loads(p.read_text()) for p in sorted((out / model).glob("*.json"))}


def load_eta(out: Path, model: str, cid: str) -> array:
    a = array("f")
    with open(out / model / f"{cid}.eta", "rb") as fh:
        a.frombytes(fh.read())
    return a


def edge_hits(model: str, selection: dict) -> list[str]:
    """Selected configurations on a grid edge (extension rule, PROTOCOL §6.1 item 5).
    Each hit says the next value by the last step, or why the axis cannot be extended."""
    ax = axes(model)
    n_ext = {k: sum(k in rnd.get(model, {}) for rnd in EXTENSIONS) for k in ax}
    hits = set()
    for variant in ("own", "lambda"):
        for Y, row in selection[variant].items():
            for k, v in parse_id(row["config"]).items():
                vals = ax[k]
                if len(vals) < 2 or v not in (vals[0], vals[-1]) or (model, k, v) in NATURAL_EDGES:
                    continue
                side = "min" if v == vals[0] else "max"
                nxt = round(2 * vals[0] - vals[1], 6) if side == "min" else round(2 * vals[-1] - vals[-2], 6)
                if nxt <= 0:
                    note = "stuck (next value <= 0)"
                elif n_ext[k] >= MAX_EXTENSIONS:
                    note = "stuck (3 extensions used)"
                else:
                    note = f"extend to {nxt}"
                hits.add(f"{variant}: {k}={v} ({side}) -> {note}")
    return sorted(hits)
