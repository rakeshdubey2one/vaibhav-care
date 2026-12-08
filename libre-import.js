// Parse a LibreView "Glucose Data" CSV export (FreeStyle LibreLink / Libre 2).
// Pure functions only, so they can be tested outside the browser.
//
// Export layout: line 1 is a title row ("Glucose Data,Generated on,…"), line 2 holds the
// column headers, then one row per record. Record Type 0 = historic sensor reading
// (every 15 min), 1 = scan, 2 = strip, 4 = insulin, 5 = food, 6 = notes / events.
// Device Timestamp is the phone's local time, e.g. "20-02-2026 07:09 PM".
// Only glucose (types 0 and 1) is imported. Insulin/food notes made in LibreLink are skipped:
// the app's insulin log is the record of doses actually given.

const MMOL_TO_MGDL = 18.016;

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

const TS_RE = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})[ T]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?$/;

function pad(n) { return String(n).padStart(2, "0"); }

// recentDays: keep only readings within this many days of the newest reading (older feed is
// usually an earlier sensor and not useful for day-to-day review). 0 keeps everything.
export function parseLibreCsv(text, { recentDays = 0 } = {}) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/).filter(l => l.trim() !== "");
  const headerIdx = lines.findIndex(l => /Device Timestamp/i.test(l) && /Record Type/i.test(l));
  if (headerIdx < 0) throw new Error("This file doesn't look like a LibreView glucose export (no 'Device Timestamp' / 'Record Type' columns).");
  const head = splitCsvLine(lines[headerIdx]);
  const col = re => head.findIndex(h => re.test(h));
  const iTs = col(/^Device Timestamp$/i), iType = col(/^Record Type$/i), iSerial = col(/^Serial Number$/i), iDevice = col(/^Device$/i);
  const iHist = col(/^Historic Glucose/i), iScan = col(/^Scan Glucose/i);
  if (iHist < 0 || iScan < 0) throw new Error("Couldn't find the Historic / Scan Glucose columns in this file.");
  const mmol = /mmol/i.test(head[iHist]);

  // First pass: split timestamps so we can work out day/month order.
  const raw = [];
  const skipped = { insulin: 0, food: 0, notes: 0, other: 0, unreadable: 0 };
  let dmyVotes = 0, mdyVotes = 0, ymd = false;
  for (const line of lines.slice(headerIdx + 1)) {
    const c = splitCsvLine(line);
    const type = Number(c[iType]);
    if (type !== 0 && type !== 1) {
      if (type === 4) skipped.insulin++; else if (type === 5) skipped.food++; else if (type === 6) skipped.notes++; else skipped.other++;
      continue;
    }
    const v = Number(c[type === 0 ? iHist : iScan]);
    const m = TS_RE.exec(c[iTs] || "");
    if (!m || !isFinite(v) || v <= 0) { skipped.unreadable++; continue; }
    const a = Number(m[1]), b = Number(m[2]);
    if (m[1].length === 4) ymd = true; else { if (a > 12) dmyVotes++; if (b > 12) mdyVotes++; }
    raw.push({ m, type, v, serial: iSerial >= 0 ? c[iSerial] : "", device: iDevice >= 0 ? c[iDevice] : "" });
  }
  if (dmyVotes && mdyVotes) throw new Error("The dates in this file mix day/month orders, so they can't be read safely.");
  const monthFirst = !ymd && mdyVotes > 0; // default (and India's LibreView format): day first

  const seen = new Set(), readings = [];
  let device = "";
  for (const r of raw) {
    const { m } = r;
    let y, mo, d;
    if (ymd) { y = +m[1]; mo = +m[2]; d = +m[3]; } else if (monthFirst) { mo = +m[1]; d = +m[2]; y = +m[3]; } else { d = +m[1]; mo = +m[2]; y = +m[3]; }
    let h = +m[4]; const mi = +m[5], ap = (m[6] || "").toUpperCase();
    if (ap === "PM" && h < 12) h += 12; if (ap === "AM" && h === 12) h = 0;
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) { skipped.unreadable++; continue; }
    const value = Math.round(mmol ? r.v * MMOL_TO_MGDL : r.v);
    if (value < 20 || value > 600) { skipped.unreadable++; continue; }
    const day = `${y}-${pad(mo)}-${pad(d)}`, t = `${pad(h)}:${pad(mi)}`, k = r.type === 0 ? "h" : "s";
    const key = `${day} ${t} ${k} ${value}`;
    if (seen.has(key)) continue; // LibreLink repeats identical scans in the same minute
    seen.add(key);
    readings.push({ day, t, v: value, k });
    device = device || r.device;
  }
  readings.sort((a, b) => (a.day + a.t).localeCompare(b.day + b.t));
  let older = 0;
  if (recentDays > 0 && readings.length) {
    const [y, mo, d] = readings.at(-1).day.split("-").map(Number);
    const c = new Date(y, mo - 1, d - (recentDays - 1));
    const cutoff = `${c.getFullYear()}-${pad(c.getMonth() + 1)}-${pad(c.getDate())}`;
    const kept = readings.filter(r => r.day >= cutoff);
    older = readings.length - kept.length;
    readings.splice(0, readings.length, ...kept);
  }
  skipped.older = older;

  const days = {};
  for (const r of readings) (days[r.day] ||= []).push({ t: r.t, v: r.v, k: r.k });
  return {
    days, readings, device: device || "FreeStyle Libre", unit: mmol ? "mmol/L (converted to mg/dL)" : "mg/dL",
    counts: { total: readings.length, historic: readings.filter(r => r.k === "h").length, scan: readings.filter(r => r.k === "s").length },
    skipped,
    first: readings[0] ? `${readings[0].day} ${readings[0].t}` : null,
    last: readings.length ? `${readings.at(-1).day} ${readings.at(-1).t}` : null
  };
}

// Merge new readings into what's already stored for a day. Returns the merged, time-sorted list
// and how many were new.
export function mergeDayReadings(existing = [], incoming = []) {
  const key = r => `${r.t} ${r.k} ${r.v}`;
  const map = new Map(existing.map(r => [key(r), r]));
  let added = 0;
  for (const r of incoming) if (!map.has(key(r))) { map.set(key(r), r); added++; }
  return { readings: [...map.values()].sort((a, b) => a.t.localeCompare(b.t) || a.k.localeCompare(b.k)), added };
}

// Group readings below 70 into episodes: a new episode starts after a gap of more than 30 minutes.
export function lowEpisodes(readings, gapMinutes = 30) {
  const lows = readings.filter(r => r.value < 70).map(r => new Date(r.occurredAt).getTime()).sort((a, b) => a - b);
  let n = 0, prev = -Infinity;
  for (const t of lows) { if (t - prev > gapMinutes * 60000) n++; prev = t; }
  return n;
}
