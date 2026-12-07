import './style.css';
import { Chart, type PanelSpec, type Series, type EventMark } from './chart.ts';
import { CHANNELS, parseLog, type ChKey, type Flight } from './parse.ts';

const FLIGHT_COLORS = ['#4cc9f0', '#ff6b6b', '#a3e635', '#f5a524', '#c084fc', '#2dd4bf', '#f472b6', '#94a3b8'];
const DASHES = [[], [7, 4], [2, 3], [10, 3, 2, 3]];
const TRIM_PAD = 10; // seconds kept either side of activity when trimming idle

interface LogFile { name: string; flights: Flight[]; open: boolean }

const files: LogFile[] = [];
let selected: string[] = [];
const colorOf = new Map<string, string>();
let colorCounter = 0;

const saved = (() => { try { return JSON.parse(localStorage.getItem('esc-prefs') || '{}'); } catch { return {}; } })();
const enabled = new Set<ChKey>(saved.enabled ?? CHANNELS.filter((c) => c.on).map((c) => c.key));
let mode: 'stacked' | 'overlay' = saved.mode === 'overlay' ? 'overlay' : 'stacked';
let trim: boolean = saved.trim ?? true;
const savePrefs = () => localStorage.setItem('esc-prefs', JSON.stringify({ enabled: [...enabled], mode, trim }));

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const chart = new Chart($('chart'));

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const mmss = (s: number) => `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, '0')}`;
const allFlights = () => files.flatMap((f) => f.flights);
const flightById = (id: string) => allFlights().find((f) => f.id === id);
const flightName = (f: Flight) => (f.number ? `Flight ${f.number}` : `Idle ${f.index + 1}`);
const flightShort = (f: Flight) => (f.number ? `F${f.number}` : `I${f.index + 1}`);
const flightColor = (f: Flight) => {
  if (!colorOf.has(f.id)) colorOf.set(f.id, FLIGHT_COLORS[colorCounter++ % FLIGHT_COLORS.length]);
  return colorOf.get(f.id)!;
};

// ---------- loading ----------

async function loadFiles(list: FileList | File[]) {
  for (const file of Array.from(list)) {
    const text = await file.text();
    let flights = parseLog(text, file.name);
    if (!flights.length) { alert(`No log rows found in ${file.name}`); continue; }
    let name = file.name;
    for (let n = 2; files.some((f) => f.name === name); n++) name = `${file.name} (${n})`;
    if (name !== file.name) flights = parseLog(text, name);
    files.push({ name, flights, open: true });
    if (!selected.length) {
      const first = flights.find((f) => f.number) ?? flights[0];
      selected = [first.id];
    }
  }
  renderTree();
  renderChart();
}

// ---------- tree ----------

function renderTree() {
  const tree = $('tree');
  if (!files.length) { tree.innerHTML = '<div class="empty">No logs loaded yet.</div>'; return; }
  tree.innerHTML = files.map((file, fi) => {
    const ids = file.flights.map((f) => f.id);
    const n = ids.filter((id) => selected.includes(id)).length;
    const rows = file.flights.map((f) => {
      const sel = selected.includes(f.id);
      const s = f.stats;
      const sub = f.number
        ? `${mmss(s.activeDuration)} · ${s.usedAh.toFixed(2)} Ah · ${s.peakCurrent.toFixed(0)} A pk · ${s.minVoltage.toFixed(1)} V min`
        : `ground / idle · ${mmss(s.duration)}`;
      return `<div class="fl${sel ? ' sel' : ''}${f.number ? '' : ' idle'}" data-flight="${esc(f.id)}" style="--c:${flightColor(f)}" role="treeitem">
        <span class="sw"></span>
        <input type="checkbox" ${sel ? 'checked' : ''} aria-label="Toggle ${esc(flightName(f))}" />
        <div class="t"><b>${flightName(f)}</b>${f.partial ? '<span class="tag" title="Log starts mid-flight">partial</span>' : ''}
          <small>${sub}</small><small>log ${mmss(f.t0)} → ${mmss(f.t0 + s.duration)}</small></div>
      </div>`;
    }).join('');
    return `<div class="file${file.open ? '' : ' closed'}" data-file="${fi}">
        <span class="caret">▼</span>
        <input type="checkbox" class="all" ${n === ids.length ? 'checked' : ''} aria-label="Toggle all flights in ${esc(file.name)}" />
        <span class="name" title="${esc(file.name)}">${esc(file.name)}</span>
        <button class="x" title="Remove file" aria-label="Remove ${esc(file.name)}">×</button>
      </div>
      <div class="flights${file.open ? '' : ' closed'}">${rows}</div>`;
  }).join('');
  tree.querySelectorAll<HTMLInputElement>('.file .all').forEach((el) => {
    const fi = +el.closest<HTMLElement>('.file')!.dataset.file!;
    const ids = files[fi].flights.map((f) => f.id);
    const n = ids.filter((id) => selected.includes(id)).length;
    el.indeterminate = n > 0 && n < ids.length;
  });
}

$('tree').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const fileEl = t.closest<HTMLElement>('.file');
  if (fileEl) {
    const file = files[+fileEl.dataset.file!];
    if (t.classList.contains('x')) {
      const gone = new Set(file.flights.map((f) => f.id));
      selected = selected.filter((id) => !gone.has(id));
      files.splice(files.indexOf(file), 1);
    } else if (t.classList.contains('all')) {
      const ids = file.flights.filter((f) => f.number).map((f) => f.id);
      const allOn = ids.every((id) => selected.includes(id));
      selected = allOn ? selected.filter((id) => !ids.includes(id)) : [...selected, ...ids.filter((id) => !selected.includes(id))];
    } else {
      file.open = !file.open;
    }
    renderTree(); renderChart();
    return;
  }
  const row = t.closest<HTMLElement>('.fl');
  if (!row) return;
  const id = row.dataset.flight!;
  if (t instanceof HTMLInputElement) {
    selected = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
  } else {
    selected = [id];
  }
  renderTree(); renderChart();
});

// ---------- chips / options ----------

function renderChips() {
  $('chips').innerHTML = CHANNELS.map((c) =>
    `<button class="chip${enabled.has(c.key) ? ' on' : ''}" data-ch="${c.key}" style="--c:${c.color}"><i></i>${c.label}</button>`).join('');
}
$('chips').addEventListener('click', (e) => {
  const key = (e.target as HTMLElement).closest<HTMLElement>('.chip')?.dataset.ch as ChKey | undefined;
  if (!key) return;
  enabled.has(key) ? enabled.delete(key) : enabled.add(key);
  savePrefs(); renderChips(); renderChart(true);
});
$('mode').addEventListener('click', (e) => {
  const m = (e.target as HTMLElement).dataset.mode as typeof mode | undefined;
  if (!m) return;
  mode = m; savePrefs(); syncOpts(); renderChart(true);
});
$<HTMLInputElement>('trim').addEventListener('change', (e) => {
  trim = (e.target as HTMLInputElement).checked; savePrefs(); renderChart();
});
function syncOpts() {
  $('mode').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  $<HTMLInputElement>('trim').checked = trim;
}

// ---------- chart ----------

function window_(f: Flight): [number, number] {
  const n = f.t.length;
  if (!trim || !f.active) return [0, n];
  const lo = f.t[f.active[0]] - TRIM_PAD, hi = f.t[f.active[1]] + TRIM_PAD;
  let a = 0, b = n;
  while (a < n && f.t[a] < lo) a++;
  while (b > a && f.t[b - 1] > hi) b--;
  return [a, b];
}

function renderChart(keepView = false) {
  const flights = selected.map(flightById).filter((f): f is Flight => !!f);
  const defs = CHANNELS.filter((c) => enabled.has(c.key));
  const multi = flights.length > 1;
  let span = 0;

  // per flight: window + shifted x
  const sliced = flights.map((f) => {
    const [a, b] = window_(f);
    const off = f.t[a];
    const x = new Float64Array(b - a);
    for (let i = a; i < b; i++) x[i - a] = f.t[i] - off;
    span = Math.max(span, x.length ? x[x.length - 1] : 0);
    return { f, a, b, off, x };
  });

  const mk = (s: (typeof sliced)[number], key: ChKey): Float64Array => s.f.ch[key].subarray(s.a, s.b);
  const panels: PanelSpec[] = [];

  if (mode === 'stacked') {
    for (const d of defs) {
      const series: Series[] = sliced.map((s) => ({
        name: flightShort(s.f), unit: d.unit, dec: d.dec, x: s.x, y: mk(s, d.key),
        color: multi ? flightColor(s.f) : d.color, dash: [], lo: 0, hi: 1,
      }));
      if (series.length) panels.push({ title: d.label, unit: d.unit, titleColor: d.color, zero: d.zero, overlay: false, series });
    }
  } else if (sliced.length && defs.length) {
    const series: Series[] = [];
    defs.forEach((d) => {
      let lo = Infinity, hi = -Infinity;
      for (const s of sliced) for (const v of mk(s, d.key)) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      if (d.zero) lo = Math.min(lo, 0);
      sliced.forEach((s, i) => series.push({
        name: multi ? `${d.label} ${flightShort(s.f)}` : d.label, unit: d.unit, dec: d.dec, x: s.x, y: mk(s, d.key),
        color: d.color, dash: DASHES[i % DASHES.length], lo, hi,
      }));
    });
    panels.push({ title: `Overlay · each channel scaled to its own range${multi ? ' · dashes = flights' : ''}`, unit: '', titleColor: '#8b98a8', zero: false, overlay: true, series });
  }

  const marks: EventMark[] = sliced.flatMap((s) =>
    s.f.events.filter((e) => e.t >= s.off && e.t <= s.off + s.x[s.x.length - 1])
      .map((e) => ({ t: e.t - s.off, code: e.code, color: multi ? flightColor(s.f) : '#f5a524' })));

  chart.setData(panels, marks, [0, Math.max(span, 1)], keepView);
  renderStats(flights);
}

function renderStats(flights: Flight[]) {
  const el = $('stats');
  if (!flights.length) { el.innerHTML = ''; return; }
  const f1 = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '–');
  el.innerHTML = `<table><thead><tr><th>Flight</th><th>Active</th><th>Used Ah</th><th>Peak A</th><th>Avg A</th><th>Peak W</th><th>Avg W</th>
    <th>Start V</th><th>Min V</th><th>Max °C</th><th>Max RPM</th><th>Avg RPM</th><th>Max thr %</th></tr></thead><tbody>${flights.map((f) => {
    const s = f.stats;
    return `<tr style="--c:${flightColor(f)}"><td><i></i>${flightName(f)}</td><td>${mmss(s.activeDuration)}</td><td>${f1(s.usedAh, 3)}</td>
      <td>${f1(s.peakCurrent)}</td><td>${f1(s.avgCurrent)}</td><td>${f1(s.peakPower, 0)}</td><td>${f1(s.avgPower, 0)}</td>
      <td>${f1(s.startVoltage, 2)}</td><td>${f1(s.minVoltage, 2)}</td><td>${f1(s.maxTemp, 0)}</td><td>${f1(s.maxRpm, 0)}</td><td>${f1(s.avgRpm, 0)}</td><td>${f1(s.maxThrottle)}</td></tr>`;
  }).join('')}</tbody></table>`;
}

// ---------- file input / drag & drop ----------

$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  if (input.files) loadFiles(input.files).then(() => { input.value = ''; });
});
const drop = $('drop');
for (const ev of ['dragenter', 'dragover']) window.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
for (const ev of ['dragleave', 'drop']) window.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || (e as DragEvent).relatedTarget === null) drop.classList.remove('over'); });
window.addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) loadFiles(e.dataTransfer.files); });

renderChips();
syncOpts();
renderTree();
renderChart();
