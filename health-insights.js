// Health records: lab-result CSV parsing, CGM statistics and plain-language insights.
// Pure functions only (no Firebase / DOM), so they can be tested in isolation.
// Insights describe what the records show and what to raise with the diabetologist.
// They never suggest insulin doses or treatment changes.

const DAY = 86400000;
const pad = n => String(n).padStart(2, "0");
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
const round = (n, p = 0) => { const f = 10 ** p; return Math.round(n * f) / f; };
export const slug = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "x";

/* ---------- Lab results CSV ---------- */
function splitCsvLine(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map(s => s.trim());
}
export function isLabCsv(text) {
  const first = String(text).replace(/^﻿/, "").split(/\r?\n/)[0].toLowerCase();
  return /\bdate\b/.test(first) && /\btest\b/.test(first) && /\bvalue\b/.test(first);
}
export const FLAGS = ["", "HIGH", "LOW", "BORDERLINE"];
function normFlag(f) { const u = String(f || "").trim().toUpperCase(); return u.startsWith("H") ? "HIGH" : u.startsWith("L") ? "LOW" : u.startsWith("B") ? "BORDERLINE" : ""; }
function normDate(s) {
  s = String(s || "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s); if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s); if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`; // day first (India)
  return null;
}
// Columns: date, lab, panel, test, value, unit, reference_range, flag (extra columns ignored).
export function parseLabCsv(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/).filter(l => l.trim());
  if (!lines.length || !isLabCsv(lines[0])) throw new Error("This doesn't look like a lab results table (needs date, test and value columns).");
  const head = splitCsvLine(lines[0]).map(h => h.toLowerCase());
  const col = re => head.findIndex(h => re.test(h));
  const i = { date: col(/^date$/), lab: col(/^lab/), panel: col(/^panel|^group|^category/), test: col(/^test/), value: col(/^value|^result/), unit: col(/^unit/), range: col(/range|reference/), flag: col(/^flag|status/) };
  const rows = [], bad = [];
  lines.slice(1).forEach((line, n) => {
    const c = splitCsvLine(line), get = k => (i[k] >= 0 ? c[i[k]] || "" : "");
    const date = normDate(get("date")), test = get("test"), valueText = get("value");
    if (!date || !test || valueText === "") { bad.push(n + 2); return; }
    const num = Number(valueText.replace(/,/g, ""));
    rows.push({ date, lab: get("lab"), panel: get("panel") || "Other", test, value: isFinite(num) ? num : null, valueText, unit: get("unit"), range: get("range"), flag: normFlag(get("flag")) });
  });
  return { rows, bad };
}
export function labDocId(r) { return `${r.date}_${slug(r.test)}_${slug(r.lab).slice(0, 20)}`; }
export function labCsv(results) {
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return ["date,lab,panel,test,value,unit,reference_range,flag", ...[...results].sort((a, b) => a.date.localeCompare(b.date) || (a.panel || "").localeCompare(b.panel || "")).map(r => [r.date, r.lab, r.panel, r.test, r.valueText ?? r.value, r.unit, r.range, r.flag].map(q).join(","))].join("\r\n");
}

/* ---------- Report files ---------- */
// Guess date / title / kind from a file name such as "2025-12-12 Lab A - Lipids.pdf".
export function guessReportMeta(name, lastModified = Date.now()) {
  const base = String(name).replace(/\.[^.]+$/, "");
  const m = /^(\d{4}-\d{2}-\d{2})[\s_-]*(.*)$/.exec(base);
  const date = m ? m[1] : dkey(new Date(lastModified));
  const title = ((m ? m[2] : base) || base).replace(/[_]+/g, " ").trim();
  const kind = /bill|invoice|receipt|order/i.test(base) ? "order" : /libre|agp|cgm|glucose[_ ]?data/i.test(base) ? "cgm" : /prescription|rx\b/i.test(base) ? "prescription" : "lab";
  return { date, title, kind };
}
export const REPORT_KINDS = { lab: "🧪 Lab report", cgm: "📡 Sensor / CGM report", order: "🧾 Bill / test order", prescription: "📝 Prescription / doctor note", other: "📄 Other" };

/* ---------- Grouping helpers ---------- */
export const PANEL_ORDER = ["Diabetes", "CGM", "Vitamins", "Minerals", "Iron", "Thyroid", "Lipids", "Liver", "Kidney", "Electrolytes", "Inflammation", "CBC", "Urine"];
export function groupResults(results) {
  const byTest = new Map();
  for (const r of results) { const k = `${r.panel}|${r.test}`; if (!byTest.has(k)) byTest.set(k, []); byTest.get(k).push(r); }
  const panels = new Map();
  for (const list of byTest.values()) {
    list.sort((a, b) => b.date.localeCompare(a.date));
    const p = list[0].panel || "Other"; if (!panels.has(p)) panels.set(p, []);
    panels.get(p).push({ test: list[0].test, latest: list[0], history: list });
  }
  const rank = p => { const i = PANEL_ORDER.indexOf(p); return i < 0 ? 99 : i; };
  return [...panels.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0])).map(([panel, tests]) => ({ panel, tests }));
}

/* ---------- CGM statistics ---------- */
// readings: [{value, occurredAt}] from the 15-minute sensor history (not scans).
export function cgmStats(readings, { days = 14, end } = {}) {
  if (!readings.length) return null;
  const sorted = [...readings].sort((a, b) => new Date(a.occurredAt) - new Date(b.occurredAt));
  const last = new Date(end || sorted.at(-1).occurredAt);
  const from = new Date(last.getTime() - days * DAY);
  const rs = sorted.filter(r => { const t = new Date(r.occurredAt); return t > from && t <= last; });
  if (!rs.length) return null;
  const v = rs.map(r => r.value), n = v.length;
  const avg = v.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - avg) ** 2, 0) / n);
  const pct = f => round(v.filter(f).length / n * 100, 1);
  const hourly = Array.from({ length: 24 }, () => ({ n: 0, sum: 0, lows: 0 }));
  const dayset = new Set();
  rs.forEach(r => { const t = new Date(r.occurredAt), h = hourly[t.getHours()]; h.n++; h.sum += r.value; if (r.value < 70) h.lows++; dayset.add(dkey(t)); });
  return {
    from, to: last, n, days: dayset.size, coverage: round(Math.min(1, n / (days * 96)) * 100),
    avg: round(avg), gmi: round(3.31 + 0.02392 * avg, 1), cv: round(sd / avg * 100, 1),
    tir: pct(x => x >= 70 && x <= 180), tar: pct(x => x > 180 && x <= 250), tar250: pct(x => x > 250), tbr: pct(x => x >= 54 && x < 70), tbr54: pct(x => x < 54),
    hourly: hourly.map(h => (h.n ? { avg: round(h.sum / h.n), n: h.n, lows: h.lows } : null)),
    lows: rs.filter(r => r.value < 70)
  };
}
const bandAvg = (hourly, hours) => { const hs = hours.map(h => hourly[h]).filter(Boolean); if (!hs.length) return null; return round(hs.reduce((s, h) => s + h.avg * h.n, 0) / hs.reduce((s, h) => s + h.n, 0)); };
const hourName = h => { const x = ((h % 24) + 24) % 24; return x === 0 ? "midnight" : x === 12 ? "noon" : `${x % 12} ${x < 12 ? "AM" : "PM"}`; };

/* ---------- Insights ---------- */
const T = {
  hba1c: /hba1c|glycosylated|glycated/i, gmi: /^gmi/i, fbs: /fasting (blood )?(sugar|glucose)|^fbs/i,
  vitd: /vitamin d|25-?oh|25-hydroxy/i, crp: /c-reactive|^crp/i, hdl: /^hdl/i, tg: /triglycer/i, ldl: /^ldl/i,
  creat: /^(serum )?creatinine$/i, acr: /albumin.?creatinine|microalbumin|\bacr\b|urine albumin/i, tsh: /^tsh|thyroid stimulating/i, chol: /cholesterol/i
};
function monthsAgo(date, now) { return (now - parseDay(date)) / (30.44 * DAY); }
function fmtDate(s) { return parseDay(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); }
function ago(date, now) { const m = monthsAgo(date, now); return m < 1.5 ? `${Math.max(1, Math.round(m * 4.35))} week(s) ago` : `${Math.round(m)} months ago`; }

// labs: [{date,test,panel,value,unit,flag,range}], sensor: [{value,occurredAt}] (15-min history),
// entries: diary entries (activity/insulin/glucose), reports: [{date,title,kind}]
export function buildInsights({ labs = [], sensor = [], entries = [], reports = [], now = new Date() } = {}) {
  const items = [];
  const add = (level, tag, title, text, ask) => items.push({ level, tag, title, text, ask });
  const nonCgm = labs.filter(r => r.panel !== "CGM");
  const latest = re => nonCgm.filter(r => re.test(r.test)).sort((a, b) => b.date.localeCompare(a.date))[0];
  const series = re => labs.filter(r => re.test(r.test) && r.value != null).sort((a, b) => a.date.localeCompare(b.date));

  /* Glucose control: CGM now vs earlier, plus lab HbA1c */
  const stats = cgmStats(sensor, { days: 14 });
  const a1c = latest(T.hba1c);
  if (stats) {
    const stale = (now - stats.to) / DAY > 21;
    const prev = series(T.gmi).filter(r => parseDay(r.date) < new Date(stats.from.getTime() - 7 * DAY)).at(-1);
    const level = stats.tir >= 70 && stats.tar250 < 5 ? "good" : stats.tir >= 50 ? "watch" : "alert";
    let text = `Last ${stats.days} day(s) of sensor data (to ${stats.to.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}): average ${stats.avg} mg/dL, estimated HbA1c (GMI) ${stats.gmi.toFixed(1)}%, ${round(stats.tir)}% of the time in 70–180 (goal over 70%), ${round(stats.tar250)}% above 250 (goal under 5%), ${round(stats.tbr + stats.tbr54, 1)}% below 70 (goal under 4%). Variability ${stats.cv}% (goal under 36%).`;
    if (prev) text += ` Earlier estimate (${fmtDate(prev.date)}): GMI ${prev.value}% → now ${stats.gmi.toFixed(1)}%: ${stats.gmi > prev.value + 0.2 ? "control has slipped since then." : stats.gmi < prev.value - 0.2 ? "control has improved since then." : "about the same now."}`;
    if (a1c) text += ` Last lab HbA1c: ${a1c.value}% (${fmtDate(a1c.date)}).`;
    if (stale) text += " Note: this sensor data is over 3 weeks old.";
    add(level, "Glucose", level === "good" ? "Glucose is mostly in range" : stats.tir >= 50 ? "Glucose is often above range" : "Glucose is above range most of the time", text,
      level === "good" ? null : "Review the overall glucose pattern and targets.");
    if (stats.coverage < 70) add("info", "Sensor", `Sensor data covers only ${stats.coverage}% of the last 14 days`, `Fewer readings make every number above less reliable. Keeping the sensor on and scanning or syncing regularly gives a truer picture.`, null);

    /* Daily patterns (need at least 2 days of data) */
    if (stats.days >= 2) {
      const night = bandAvg(stats.hourly, [0, 1, 2]), dawn = bandAvg(stats.hourly, [5, 6, 7, 8]);
      if (night != null && dawn != null && dawn - night >= 40 && dawn > 180) {
        let peakH = 5; [5, 6, 7, 8].forEach(h => { if (stats.hourly[h] && (!stats.hourly[peakH] || stats.hourly[h].avg > stats.hourly[peakH].avg)) peakH = h; });
        add("watch", "Pattern", "Glucose climbs overnight and peaks around breakfast",
          `On average it rises from about ${night} mg/dL at midnight–2 AM to about ${stats.hourly[peakH].avg} at ${hourName(peakH)}, without a meal in between. Overnight insulin, the early-morning (dawn) rise and late snacks can all cause this, so it's one for the diabetologist.`,
          `Glucose rises steadily from about ${night} at night to about ${stats.hourly[peakH].avg} at ${hourName(peakH)}. Is the overnight insulin plan right?`);
      }
      let eveH = null; [17, 18, 19, 20].forEach(h => { if (stats.hourly[h] && stats.hourly[h].avg >= 200 && (eveH == null || stats.hourly[h].avg > stats.hourly[eveH].avg)) eveH = h; });
      if (eveH != null) {
        const late = bandAvg(stats.hourly, [21, 22]);
        add("watch", "Pattern", `Evening spike around ${hourName(eveH)}`,
          `Average ${stats.hourly[eveH].avg} mg/dL at ${hourName(eveH)}${late != null ? `, then down to about ${late} by 9–10 PM` : ""}. Logging the evening snack/meal and its timing will show what drives it.`,
          `There's an evening spike (~${stats.hourly[eveH].avg} at ${hourName(eveH)}). How should the evening snack and meal insulin timing be handled?`);
      }
    }
  } else {
    add("info", "Sensor", "No sensor data imported yet", "Import a LibreView CSV export to see glucose patterns here.", null);
  }

  /* Lows: use all sensor history so older clusters still show */
  const lows = sensor.filter(r => r.value < 70);
  if (lows.length >= 3) {
    const byHour = Array(24).fill(0); lows.forEach(r => byHour[new Date(r.occurredAt).getHours()]++);
    let best = 0, bestH = 0; for (let h = 0; h < 24; h++) { const c = byHour[h] + byHour[(h + 1) % 24]; if (c > best) { best = c; bestH = h; } }
    const lowest = lows.reduce((a, b) => (b.value < a.value ? b : a));
    // Activity logged up to 3 hours before a low
    const acts = entries.filter(e => e.type === "activity" && e.activity !== "Sleep").map(e => new Date(e.occurredAt).getTime());
    const nearAct = acts.length ? lows.filter(r => { const t = new Date(r.occurredAt).getTime(); return acts.some(a => t - a >= -30 * 60000 && t - a <= 3 * 3600000); }).length : 0;
    const clustered = best / lows.length >= 0.5;
    add(lowest.value < 54 ? "alert" : "watch", "Lows",
      clustered ? `Lows tend to happen between ${hourName(bestH)} and ${hourName(bestH + 2)}` : `${lows.length} low readings on the sensor`,
      `${clustered ? `${best} of ${lows.length}` : `${lows.length}`} sensor readings below 70${clustered ? ` fell in that window` : ""}. Lowest: ${lowest.value} mg/dL on ${new Date(lowest.occurredAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.${nearAct ? ` ${nearAct} of them came within 3 hours of logged exercise.` : ""}`,
      clustered ? `Lows cluster between ${hourName(bestH)} and ${hourName(bestH + 2)}${nearAct ? ", often after exercise" : ""}. What should be done around that time?` : null);
  }

  /* Lab flags with plain-language notes */
  const notes = [
    [T.vitd, "Vitamin D", r => r.value != null && r.value < 20 ? "alert" : "watch", r => `${r.value} ${r.unit} on ${fmtDate(r.date)} (sufficient is 30–100). Low vitamin D is common in diabetes and matters for growing bones.${monthsAgo(r.date, now) > 3 ? " A re-test is due." : ""}`, "Vitamin D treatment plan and when to re-test."],
    [T.crp, "Inflammation (CRP)", () => "watch", r => `CRP ${r.value} ${r.unit} on ${fmtDate(r.date)} (normal under 6). Usually a sign of infection or inflammation at the time, which also pushes glucose up.`, "Was the high CRP followed up? Does it need a repeat test?"],
    [T.hdl, "HDL (good) cholesterol", () => "watch", r => `${r.value} ${r.unit} on ${fmtDate(r.date)} (aim for over 40). Tends to improve with better glucose control and regular exercise.`, null],
    [T.tg, "Triglycerides", () => "watch", r => `${r.value} ${r.unit} on ${fmtDate(r.date)} (desirable under 150). Often follows high glucose.`, null],
    [T.fbs, "Fasting glucose (lab)", () => "watch", r => `${r.value} ${r.unit} on ${fmtDate(r.date)} (non-diabetic 70–110).`, null]
  ];
  const covered = new Set();
  for (const [re, name, lvl, text, ask] of notes) {
    const r = latest(re); if (!r || !r.flag) continue; covered.add(r);
    add(lvl(r), "Lab", `${name} is ${r.flag.toLowerCase()}`, text(r), ask);
  }
  const hba = a1c;
  if (hba && hba.flag && !stats) add(hba.value >= 8 ? "alert" : "watch", "Lab", `HbA1c ${hba.value}%`, `On ${fmtDate(hba.date)} (goal under 7%).`, "Review HbA1c and targets.");
  covered.add(hba);
  // Any other flagged latest results
  const latestEach = groupResults(nonCgm).flatMap(g => g.tests.map(t => t.latest));
  // (Diabetes-panel values such as estimated average glucose are already covered by the glucose card.)
  latestEach.filter(r => r.flag && !covered.has(r) && r.panel !== "Diabetes").forEach(r =>
    add("watch", "Lab", `${r.test} is ${r.flag.toLowerCase()}`, `${r.valueText ?? r.value} ${r.unit || ""} on ${fmtDate(r.date)}${r.range ? ` (reference ${r.range})` : ""}.`, `${r.test} was ${r.flag.toLowerCase()}. Does it need follow-up?`));

  /* All-normal panels */
  const groups = groupResults(nonCgm).filter(g => g.panel !== "Diabetes");
  const okPanels = groups.filter(g => g.tests.every(t => !t.latest.flag)).map(g => g.panel);
  if (okPanels.length) add("good", "Normal", "These were all normal", `${okPanels.join(", ")}.`, null);

  /* Overdue / missing checks */
  const due = [];
  if (!hba) due.push("HbA1c (none on record)");
  else if (monthsAgo(hba.date, now) > 3) due.push(`HbA1c (last done ${ago(hba.date, now)}; usually every 3 months)`);
  [[T.chol, "lipids"], [T.creat, "kidney function"], [T.tsh, "thyroid"]].forEach(([re, n]) => { const r = latest(re); if (!r) due.push(`${n} (none on record)`); else if (monthsAgo(r.date, now) > 12) due.push(`${n} (last done ${ago(r.date, now)}; yearly)`); });
  const acr = latest(T.acr); if (!acr) due.push("urine albumin/creatinine ratio (kidney screen, none on record)"); else if (monthsAgo(acr.date, now) > 12) due.push(`urine albumin/creatinine (last done ${ago(acr.date, now)})`);
  if (!reports.some(r => /eye|retin|fundus|ophthal/i.test(r.title || ""))) due.push("eye check (none on record)");
  if (due.length) add("watch", "Due", "Checks that are due or missing", due.map(d => d[0].toUpperCase() + d.slice(1)).join(" · "), `Order the due tests: ${due.map(d => d.split(" (")[0]).join(", ")}.`);

  /* Orders with no results yet */
  const lastLab = nonCgm.reduce((m, r) => (r.date > m ? r.date : m), "");
  reports.filter(r => r.kind === "order" && r.date > lastLab).forEach(r =>
    add("info", "Awaiting", "Test results not uploaded yet", `${r.title} (${fmtDate(r.date)}) has a bill/order but no results after it. Upload the results report when it arrives.`, null));

  const rank = { alert: 0, watch: 1, info: 2, good: 3 };
  items.sort((a, b) => rank[a.level] - rank[b.level]);
  return { items, questions: items.map(i => i.ask).filter(Boolean), stats };
}
