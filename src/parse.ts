// Parser for Scorpion Tribunus III ESC CSV logs, and splitting into flights.

export type ChKey =
  | 'throttle' | 'current' | 'voltage' | 'capacity' | 'temp'
  | 'output' | 'phase' | 'bec' | 'power' | 'rpm';

export interface ChannelDef {
  key: ChKey;
  header: string; // CSV header name (before the comma)
  label: string;
  unit: string;
  color: string;
  dec: number;
  zero: boolean; // y axis always includes zero
  on: boolean; // shown by default
}

export const CHANNELS: ChannelDef[] = [
  { key: 'throttle', header: 'throttle', label: 'Throttle', unit: '%', color: '#cbd5e1', dec: 1, zero: true, on: true },
  { key: 'current', header: 'current', label: 'Current', unit: 'A', color: '#ff5d5d', dec: 1, zero: true, on: true },
  { key: 'voltage', header: 'battery voltage', label: 'Battery voltage', unit: 'V', color: '#4cc9f0', dec: 2, zero: false, on: true },
  { key: 'power', header: 'electrical power', label: 'Electrical power', unit: 'W', color: '#ffd166', dec: 0, zero: true, on: true },
  { key: 'rpm', header: 'motor rpm', label: 'Motor RPM', unit: 'rpm', color: '#a3e635', dec: 0, zero: true, on: true },
  { key: 'temp', header: 'cpu/mosfet temperature', label: 'CPU/MOSFET temp', unit: '°C', color: '#f472b6', dec: 0, zero: false, on: true },
  { key: 'capacity', header: 'power consumption', label: 'Consumed', unit: 'Ah', color: '#7aa2ff', dec: 3, zero: true, on: false },
  { key: 'output', header: 'output power', label: 'Output power', unit: '%', color: '#c4b5fd', dec: 1, zero: true, on: false },
  { key: 'phase', header: 'phase current', label: 'Phase current', unit: 'A', color: '#ff9e7a', dec: 1, zero: true, on: false },
  { key: 'bec', header: 'bec voltage', label: 'BEC voltage', unit: 'V', color: '#2dd4bf', dec: 1, zero: false, on: false },
];

export interface FlightEvent { t: number; code: string }

export interface FlightStats {
  duration: number; // s, whole flight record
  activeDuration: number; // s with throttle above threshold
  peakCurrent: number;
  avgCurrent: number;
  peakPower: number;
  avgPower: number;
  usedAh: number;
  minVoltage: number;
  startVoltage: number;
  maxTemp: number;
  maxRpm: number;
  avgRpm: number;
  maxThrottle: number;
}

export interface Flight {
  id: string;
  fileName: string;
  index: number; // position within the file (0-based)
  number: number; // flight number among flights with activity (0 = ground/idle only)
  t: Float64Array; // seconds since the first sample of this flight
  t0: number; // log time of the first sample
  ch: Record<ChKey, Float64Array>;
  events: FlightEvent[];
  meta: { sn?: string; bl?: string; fw?: string };
  partial: boolean; // log started mid-flight (no reset seen, capacity already counting)
  active: [number, number] | null; // [first, last] active sample index
  stats: FlightStats;
}

export const ACTIVE_THROTTLE = 5; // % — above this the motor is considered running
const GAP_SPLIT_S = 60;

interface Builder {
  meta: Flight['meta'];
  reset: boolean;
  t: number[];
  ch: Record<ChKey, number[]>;
  events: FlightEvent[];
  lastCode: string;
}

const num = (s: string | undefined): number => {
  if (s === undefined) return NaN;
  const v = parseFloat(s.trim().replace(',', '.'));
  return Number.isFinite(v) ? v : NaN;
};

const newBuilder = (meta: Flight['meta'], reset: boolean): Builder => ({
  meta,
  reset,
  t: [],
  ch: Object.fromEntries(CHANNELS.map((c) => [c.key, [] as number[]])) as Record<ChKey, number[]>,
  events: [],
  lastCode: '--',
});

const DEFAULT_ORDER = [
  'time', 'throttle', 'current', 'battery voltage', 'power consumption', 'cpu/mosfet temperature',
  'output power', 'phase current', 'bec voltage', 'electrical power', 'motor rpm', 'errors',
];

function mapHeader(line: string): Map<string, number> {
  const m = new Map<string, number>();
  line.split(';').forEach((h, i) => m.set(h.split(',')[0].trim().toLowerCase(), i));
  return m;
}

export function parseLog(text: string, fileName: string): Flight[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let cols = new Map<string, number>(DEFAULT_ORDER.map((n, i) => [n, i]));
  const builders: Builder[] = [];
  let cur: Builder | null = null;
  let lastT = 0;
  let lastAh = 0;

  const begin = (meta: Flight['meta'], reset: boolean) => {
    cur = newBuilder(meta, reset);
    builders.push(cur);
  };

  for (const line of lines) {
    if (!line.trim()) continue;
    const c = line.split(';');
    if (/^time/i.test(c[0].trim())) {
      cols = mapHeader(line);
      cur = null; // a repeated header means a fresh recording
      continue;
    }
    const tIdx = cols.get('time') ?? 0;
    const t = num(c[tIdx]);
    if (Number.isNaN(t)) {
      if (/reset/i.test(c[0])) {
        const grab = (re: RegExp) => line.match(re)?.[1];
        begin({ sn: grab(/SN:\s*([^;]+)/i), bl: grab(/BL:\s*([^;]+)/i), fw: grab(/FW:\s*([^;]+)/i) }, true);
      }
      continue;
    }
    const ah = num(c[cols.get('power consumption') ?? 4]);
    if (!cur) begin({}, false);
    const b: Builder = cur!;
    if (b.t.length > 0 && (t < lastT || t - lastT > GAP_SPLIT_S || ah < lastAh - 0.01)) {
      begin({}, false);
    }
    const bb: Builder = cur!;
    bb.t.push(t);
    for (const def of CHANNELS) {
      const i = cols.get(def.header);
      bb.ch[def.key].push(i === undefined ? NaN : num(c[i]));
    }
    const code = (c[cols.get('errors') ?? 11] ?? '--').trim();
    if (code !== bb.lastCode) {
      if (code !== '--') bb.events.push({ t, code });
      bb.lastCode = code;
    }
    lastT = t;
    lastAh = Number.isNaN(ah) ? lastAh : ah;
  }

  const flights: Flight[] = [];
  let number = 0;
  builders.filter((b) => b.t.length >= 2).forEach((b, index) => {
    const t0 = b.t[0];
    const ch = {} as Record<ChKey, Float64Array>;
    for (const def of CHANNELS) ch[def.key] = Float64Array.from(b.ch[def.key]);
    const t = Float64Array.from(b.t, (v) => v - t0);
    const events = b.events.map((e) => ({ t: e.t - t0, code: e.code }));
    let first = -1;
    let last = -1;
    for (let i = 0; i < t.length; i++) {
      if (ch.throttle[i] > ACTIVE_THROTTLE) {
        if (first < 0) first = i;
        last = i;
      }
    }
    const active: [number, number] | null = first >= 0 ? [first, last] : null;
    if (active) number++;
    flights.push({
      id: `${fileName}#${index}`,
      fileName,
      index,
      number: active ? number : 0,
      t,
      t0,
      ch,
      events,
      meta: b.meta,
      partial: !b.reset && ch.capacity[0] > 0.05,
      active,
      stats: computeStats(t, ch, active),
    });
  });
  return flights;
}

function computeStats(t: Float64Array, ch: Record<ChKey, Float64Array>, active: [number, number] | null): FlightStats {
  const n = t.length;
  const s: FlightStats = {
    duration: t[n - 1] - t[0],
    activeDuration: 0,
    peakCurrent: 0, avgCurrent: 0, peakPower: 0, avgPower: 0,
    usedAh: 0, minVoltage: NaN, startVoltage: NaN, maxTemp: NaN, maxRpm: 0, avgRpm: 0, maxThrottle: 0,
  };
  let cap0 = NaN;
  let cap1 = NaN;
  for (let i = 0; i < n; i++) {
    const c = ch.capacity[i];
    if (Number.isFinite(c)) {
      if (Number.isNaN(cap0)) cap0 = c;
      cap1 = c;
    }
  }
  s.usedAh = Number.isFinite(cap1) ? cap1 - cap0 : 0;
  s.maxTemp = finiteMax(ch.temp);
  if (!active) return s;
  const [a, b] = active;
  s.activeDuration = t[b] - t[a];
  let k = 0;
  let sc = 0, sp = 0, sr = 0;
  for (let i = a; i <= b; i++) {
    if (!(ch.throttle[i] > ACTIVE_THROTTLE)) continue;
    k++;
    sc += ch.current[i] || 0;
    sp += ch.power[i] || 0;
    sr += ch.rpm[i] || 0;
    s.peakCurrent = Math.max(s.peakCurrent, ch.current[i] || 0);
    s.peakPower = Math.max(s.peakPower, ch.power[i] || 0);
    s.maxRpm = Math.max(s.maxRpm, ch.rpm[i] || 0);
    s.maxThrottle = Math.max(s.maxThrottle, ch.throttle[i] || 0);
    const v = ch.voltage[i];
    if (v > 1 && !(v >= s.minVoltage)) s.minVoltage = v;
  }
  if (k) { s.avgCurrent = sc / k; s.avgPower = sp / k; s.avgRpm = sr / k; }
  for (let i = a; i <= b; i++) {
    if (ch.voltage[i] > 1) { s.startVoltage = ch.voltage[i]; break; }
  }
  return s;
}

function finiteMax(a: Float64Array): number {
  let m = NaN;
  for (const v of a) if (Number.isFinite(v) && !(v <= m)) m = v;
  return m;
}
