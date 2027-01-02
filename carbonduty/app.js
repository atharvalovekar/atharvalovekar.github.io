// CarbonDuty page: loads the carbonduty Python package into Pyodide and runs it on every input change.
const PY_FILES = ["__init__.py", "factors.py", "emissions.py", "cost.py", "profiles.py", "report.py"];
const $ = (id) => document.getElementById(id);
const FIELDS = ["name", "sector", "product", "output", "electricity", "grid", "credit", "pfc_rate", "pre_tonnes", "pre_see",
  "shipped", "price", "benchmark", "origin", "fx"];
const LABEL = (k) => k.replace(/_/g, " ").replace(/\bcaco3\b/i, "(CaCO₃)").replace(/\bcamgco3 2\b/i, "(CaMg(CO₃)₂)")
  .replace(/^\w/, (c) => c.toUpperCase()).replace(/^Lpg$/, "LPG");

let py, meta, bridge, timer;
const eur = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const f2 = (n) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const f1 = (n) => n.toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function numInput(id, step) {
  const l = document.createElement("label");
  l.innerHTML = `${LABEL(id)}<input type="number" min="0" step="${step}" inputmode="decimal" id="${id}">`;
  return l;
}

function fill(p) {
  for (const k of ["name", "sector", "product", "output", "electricity", "grid", "credit", "pfc_rate", "pre_tonnes", "pre_see"])
    $(k).value = p[k];
  for (const f of meta.fuels) $("f_" + f).value = p.fuels[f] || 0;
  for (const m of meta.process) $("p_" + m).value = p.process[m] || 0;
  $("pre_name").value = p.pre_name || "";
  sector();
}

function blank() {
  return { name: "My installation", sector: "iron_steel", product: "Steel billets", output: 10000, electricity: 0,
    grid: meta.grid, credit: 0, pfc_rate: 0, pre_tonnes: 0, pre_see: 0, pre_name: "",
    fuels: {}, process: {} };
}

function sector() { document.querySelector(".only-al").hidden = $("sector").value !== "aluminium"; }

function payload() {
  const d = {};
  for (const k of FIELDS) d[k] = $(k).value;
  d.fuels = Object.fromEntries(meta.fuels.map((f) => [f, $("f_" + f).value || 0]));
  d.process = Object.fromEntries(meta.process.map((m) => [m, $("p_" + m).value || 0]));
  d.pre_name = $("pre_name").value;
  for (const k of ["output", "electricity", "grid", "credit", "pfc_rate", "pre_tonnes", "pre_see", "shipped", "price", "benchmark", "origin", "fx"])
    d[k] = d[k] === "" ? 0 : d[k];
  return d;
}

function chart(path) {
  const W = 560, H = 200, pad = { l: 44, r: 8, t: 14, b: 26 };
  const max = Math.max(1, ...path.map((r) => r.per_t));
  const bw = (W - pad.l - pad.r) / path.length;
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, max / 2, max];
  let s = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`;
  for (const t of ticks) s += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" style="stroke:var(--rule)" stroke-dasharray="3 3"/><text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end">€${eur.format(t)}</text>`;
  path.forEach((r, i) => {
    const x = pad.l + i * bw + bw * 0.18, w = bw * 0.64, top = y(r.per_t);
    s += `<rect class="bar${i === path.length - 1 ? " last" : ""}" x="${x}" y="${top}" width="${w}" height="${H - pad.b - top}"><title>${r.year}: €${f1(r.per_t)} per tonne</title></rect>`;
    s += `<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${String(r.year).slice(2)}</text>`;
  });
  return s + "</svg>";
}

function render(o, d) {
  const last = o.path[o.path.length - 1];
  $("v2034").textContent = `€${f1(last.per_t)}`;
  $("v2034s").textContent = `per tonne exported · €${eur.format(last.net_eur)} a year on ${eur.format(+d.shipped)} t · ₹${f2(last.net_inr / 1e7)} crore`;
  $("see_d").textContent = f2(o.see_direct);
  $("see_i").textContent = f2(o.see_indirect);
  $("see_c").textContent = f2(o.see_counted);
  $("see_c_note").textContent = o.indirect_counted ? "tCO₂ per t, direct + indirect" : "tCO₂ per t, direct only for this sector";
  $("chart").innerHTML = chart(o.path);
  $("flat-note").hidden = +d.benchmark > 0;
  $("path").tBodies[0].innerHTML = o.path.map((r) =>
    `<tr><td>${r.year}</td><td>${eur.format(Math.round(r.certificates))}</td><td>${eur.format(Math.round(r.net_eur))}</td><td>${f1(r.per_t)}</td><td>${f2(r.net_inr / 1e7)}</td></tr>`).join("");
  $("sens").innerHTML = o.sensitivity.map((s) =>
    `<div class="${+s.price === +d.price ? "cur" : ""}">€${s.price}/t<b>€${f1(s.per_t)}</b></div>`).join("");
}

function run() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const d = payload();
    try {
      const o = JSON.parse(bridge.run(JSON.stringify(d)));
      render(o, d);
      $("status").hidden = true; $("out").hidden = false;
    } catch (e) {
      const msg = String(e.message || e).split("\n").filter(Boolean).pop();
      $("status").hidden = false; $("status").className = "status err";
      $("status").textContent = "Check the inputs: " + msg;
    }
  }, 120);
}

async function xlsx() {
  const b = $("xlsx"); b.disabled = true; const old = b.textContent; b.textContent = "Preparing the workbook…";
  try {
    await py.loadPackage("micropip");
    await py.runPythonAsync("import micropip\nawait micropip.install('openpyxl')");
    bridge.workbook(JSON.stringify(payload()), "/tmp/carbonduty.xlsx");
    const bytes = py.FS.readFile("/tmp/carbonduty.xlsx");
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "carbonduty.xlsx" });
    document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  } catch (e) { $("xlsx-note").textContent = "Could not build the workbook here: " + (e.message || e); }
  b.disabled = false; b.textContent = old;
}

async function main() {
  try {
    py = await loadPyodide();
    py.FS.mkdirTree("/home/pyodide/carbonduty");
    const files = await Promise.all(PY_FILES.map((f) => fetch("py/carbonduty/" + f).then((r) => { if (!r.ok) throw new Error(f); return r.text(); })));
    PY_FILES.forEach((f, i) => py.FS.writeFile("/home/pyodide/carbonduty/" + f, files[i]));
    py.FS.writeFile("/home/pyodide/bridge.py", await (await fetch("py/bridge.py")).text());
    py.runPython("import sys; sys.path.insert(0, '/home/pyodide')");
    bridge = py.pyimport("bridge");
    meta = JSON.parse(bridge.meta());
  } catch (e) {
    $("status").className = "status err";
    $("status").textContent = "The calculator could not load: " + (e.message || e) + ". Reload the page to try again.";
    return;
  }
  const fu = $("fuels"), pr = $("process");
  for (const f of meta.fuels) { const l = numInput("f_" + f, 100); l.firstChild.textContent = LABEL(f); fu.append(l); }
  for (const m of meta.process) { const l = numInput("p_" + m, 10); l.firstChild.textContent = LABEL(m); pr.append(l); }
  const hidden = Object.assign(document.createElement("input"), { id: "pre_name", type: "hidden" });
  document.body.append(hidden);

  const sel = $("profile");
  sel.innerHTML = Object.keys(meta.profiles).map((k) => `<option>${k}</option>`).join("") + `<option value="">Blank installation</option>`;
  sel.value = "Coal DRI + EAF billets";
  Object.assign($("shipped"), { value: 10000 }); $("price").value = 80; $("benchmark").value = 0; $("origin").value = 0; $("fx").value = 100;
  fill(meta.profiles[sel.value]);
  sel.addEventListener("change", () => { fill(sel.value ? meta.profiles[sel.value] : blank()); $("profile-note").hidden = !sel.value; run(); });
  $("sector").addEventListener("change", sector);
  document.querySelector(".calc").addEventListener("input", run);
  $("xlsx").addEventListener("click", xlsx);
  $("status").textContent = "Ready";
  run();
}
main();
