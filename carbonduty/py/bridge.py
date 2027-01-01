"""Glue between the browser page and the carbonduty package (runs in Pyodide and in CPython tests)."""
from __future__ import annotations

import json

from carbonduty.cost import CostInputs, cost_path, price_sensitivity
from carbonduty.emissions import FuelUse, Installation, Precursor, ProcessInput, specific_embedded_emissions
from carbonduty.factors import FUELS, PROCESS
from carbonduty.profiles import ALL, INDIA_GRID_EF


def _profile_dict(inst: Installation) -> dict:
    pfc = next((p for p in inst.process if p.material == "pfc_co2e"), None)
    pre = inst.precursors[0] if inst.precursors else None
    return {
        "name": inst.name, "sector": inst.sector, "product": inst.product,
        "output": inst.output_tonnes, "electricity": inst.electricity_mwh,
        "grid": inst.grid_ef_t_per_mwh or INDIA_GRID_EF,
        "credit": inst.waste_gas_credit_tco2 + inst.exported_heat_tco2,
        "fuels": {f: next((x.tonnes for x in inst.fuels if x.fuel == f), 0.0) for f in FUELS},
        "process": {m: next((x.tonnes for x in inst.process if x.material == m), 0.0) for m in PROCESS},
        "pfc_rate": pfc.ef_t_per_t if pfc else 0.0,
        "pre_tonnes": pre.tonnes if pre else 0.0, "pre_see": pre.see_direct if pre else 0.0,
        "pre_name": pre.name if pre else "",
    }


def meta() -> str:
    return json.dumps({"fuels": list(FUELS), "process": list(PROCESS), "grid": INDIA_GRID_EF,
                       "profiles": {k: _profile_dict(f()) for k, f in ALL.items()}})


def installation(d: dict) -> Installation:
    proc = [ProcessInput(m, float(t)) for m, t in d["process"].items() if float(t)]
    if d["sector"] == "aluminium" and float(d.get("pfc_rate") or 0):
        proc.append(ProcessInput("pfc_co2e", float(d["output"]), ef_t_per_t=float(d["pfc_rate"])))
    pre = [Precursor(d.get("pre_name") or "Precursor", float(d["pre_tonnes"]), float(d["pre_see"]))] if float(d.get("pre_tonnes") or 0) else []
    return Installation(d["name"], d["sector"], d["product"], float(d["output"]),
                        [FuelUse(f, float(t)) for f, t in d["fuels"].items() if float(t)], proc, pre,
                        float(d["electricity"]), float(d["grid"]), waste_gas_credit_tco2=float(d["credit"]))


def cost_inputs(d: dict, see_counted: float) -> CostInputs:
    bench = float(d.get("benchmark") or 0)
    return CostInputs(float(d["shipped"]), see_counted, float(d["price"]), bench or None,
                      float(d.get("origin") or 0), float(d["fx"]))


def run(payload: str) -> str:
    d = json.loads(payload)
    inst = installation(d)
    res = specific_embedded_emissions(inst)
    ci = cost_inputs(d, res.see_counted)
    path = cost_path(ci)
    sens = price_sensitivity(CostInputs(**{**ci.__dict__, "year": 2034}), [50, 65, 80, 100, 120])
    return json.dumps({
        "direct_t": inst.direct_emissions(), "see_direct": res.see_direct, "see_indirect": res.see_indirect,
        "see_counted": res.see_counted, "indirect_counted": res.indirect_counted, "rows": res.as_rows(),
        "path": [{"year": r.year, "certificates": r.certificates, "net_eur": r.net_cost_eur,
                  "per_t": r.cost_per_tonne_eur, "net_inr": r.net_cost_inr} for r in path],
        "sensitivity": [{"price": p, "per_t": v} for p, v in sens],
    })


def workbook(payload: str, path: str) -> str:
    from carbonduty.report import write_report
    d = json.loads(payload)
    inst = installation(d)
    res = specific_embedded_emissions(inst)
    write_report(inst, cost_inputs(d, res.see_counted), path)
    return path
