// Stacked, time-synced canvas charts: wheel to zoom, drag to pan, double-click to reset.

export interface Series {
  name: string; // flight label ("F3") or channel label in overlay mode
  unit: string;
  dec: number;
  x: Float64Array;
  y: Float64Array;
  color: string;
  dash: number[];
  lo: number; // normalisation bounds (overlay mode only)
  hi: number;
}

export interface PanelSpec {
  title: string;
  unit: string;
  titleColor: string;
  zero: boolean;
  overlay: boolean;
  series: Series[];
}

export interface EventMark { t: number; code: string; color: string }

const FONT = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const LEFT = 58;
const RIGHT = 14;
const HEAD = 17;
const STRIP = 16;
const AXIS = 20;
const MIN_PANEL = 74;

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class Chart {
  private host: HTMLElement;
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private panels: PanelSpec[] = [];
  private events: EventMark[] = [];
  private full: [number, number] = [0, 1];
  private view: [number, number] = [0, 1];
  private cursor: number | null = null; // data-space x
  private raf = 0;
  private drag: { x: number; v0: number; v1: number } | null = null;
  private w = 0;
  private h = 0;

  constructor(host: HTMLElement) {
    this.host = host;
    host.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(host);
    this.canvas.addEventListener('pointermove', (e) => this.onMove(e));
    this.canvas.addEventListener('pointerleave', () => { if (!this.drag) { this.cursor = null; this.redraw(); } });
    this.canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    this.canvas.addEventListener('pointerup', () => { this.drag = null; this.canvas.style.cursor = 'crosshair'; });
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.canvas.addEventListener('dblclick', () => { this.view = [...this.full]; this.redraw(); });
    this.canvas.style.cursor = 'crosshair';
    this.canvas.style.touchAction = 'none';
  }

  setData(panels: PanelSpec[], events: EventMark[], full: [number, number], keepView = false) {
    this.panels = panels;
    this.events = events;
    const same = this.full[0] === full[0] && this.full[1] === full[1];
    this.full = full;
    if (!keepView || !same) this.view = [...full];
    this.resize();
  }

  private resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.host.getBoundingClientRect();
    this.w = Math.max(200, Math.floor(rect.width));
    const need = this.panels.length * MIN_PANEL + STRIP + AXIS;
    this.h = Math.max(Math.floor(rect.height), need);
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.canvas.style.width = this.w + 'px';
    this.canvas.style.height = this.h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.redraw();
  }

  private redraw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }

  private plotW() { return this.w - LEFT - RIGHT; }
  private xToPx(x: number) { return LEFT + ((x - this.view[0]) / (this.view[1] - this.view[0])) * this.plotW(); }
  private pxToX(px: number) { return this.view[0] + ((px - LEFT) / this.plotW()) * (this.view[1] - this.view[0]); }

  private onMove(e: PointerEvent) {
    const px = e.clientX - this.canvas.getBoundingClientRect().left;
    if (this.drag) {
      const span = this.drag.v1 - this.drag.v0;
      const dx = ((px - this.drag.x) / this.plotW()) * span;
      this.setView(this.drag.v0 - dx, this.drag.v1 - dx);
    }
    this.cursor = px >= LEFT && px <= this.w - RIGHT ? this.pxToX(px) : null;
    this.redraw();
  }

  private onDown(e: PointerEvent) {
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX - this.canvas.getBoundingClientRect().left, v0: this.view[0], v1: this.view[1] };
    this.canvas.style.cursor = 'grabbing';
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    const px = e.clientX - this.canvas.getBoundingClientRect().left;
    const anchor = this.pxToX(Math.min(Math.max(px, LEFT), this.w - RIGHT));
    const k = Math.exp(e.deltaY * 0.0015);
    this.setView(anchor - (anchor - this.view[0]) * k, anchor + (this.view[1] - anchor) * k);
    this.cursor = this.pxToX(px);
    this.redraw();
  }

  private setView(a: number, b: number) {
    const [f0, f1] = this.full;
    let span = Math.min(Math.max(b - a, 1), f1 - f0);
    if (a < f0) { a = f0; b = a + span; }
    if (b > f1) { b = f1; a = b - span; }
    this.view = [a, b];
  }

  private draw() {
    const { ctx, w, h } = this;
    const bg = css('--panel'), grid = css('--grid'), text = css('--muted'), fg = css('--fg');
    ctx.clearRect(0, 0, w, h);
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    const n = this.panels.length;
    if (!n) {
      ctx.fillStyle = text;
      ctx.textAlign = 'center';
      ctx.fillText('Select a flight and turn on a channel', w / 2, h / 2);
      return;
    }
    const ph = (h - STRIP - AXIS) / n;
    const [v0, v1] = this.view;

    // event strip
    ctx.textAlign = 'left';
    ctx.fillStyle = text;
    ctx.fillText('events', 4, STRIP / 2);
    for (const ev of this.events) {
      if (ev.t < v0 || ev.t > v1) continue;
      const px = this.xToPx(ev.t);
      ctx.fillStyle = ev.color;
      ctx.fillRect(px - 0.5, 2, 1.5, h - AXIS - 2);
      ctx.globalAlpha = 0.25;
      ctx.fillRect(px - 0.5, STRIP, 1.5, h - AXIS - STRIP);
      ctx.globalAlpha = 1;
      ctx.fillStyle = ev.color;
      ctx.fillText(ev.code, px + 4, STRIP / 2);
    }

    this.panels.forEach((p, i) => {
      const top = STRIP + i * ph;
      const y0 = top + HEAD;
      const y1 = top + ph - 5;
      ctx.fillStyle = bg;
      ctx.fillRect(LEFT, y0, this.plotW(), y1 - y0);

      // y range
      let lo = Infinity, hi = -Infinity;
      if (p.overlay) { lo = -0.04; hi = 1.04; } else {
        for (const s of p.series) {
          const [a, b] = lowerUpper(s.x, v0, v1);
          for (let k = a; k < b; k++) { const v = s.y[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
        }
        if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
        if (p.zero) lo = Math.min(lo, 0);
        if (hi - lo < 1e-9) { hi = lo + 1; }
        const pad = (hi - lo) * 0.06;
        hi += pad;
        if (!p.zero || lo < 0) lo -= pad;
      }
      const yToPx = (y: number) => y1 - ((y - lo) / (hi - lo)) * (y1 - y0);

      // grid + y labels
      ctx.lineWidth = 1;
      ctx.textAlign = 'right';
      if (!p.overlay) {
        for (const t of niceTicks(lo, hi, Math.max(2, Math.floor((y1 - y0) / 28)))) {
          const py = Math.round(yToPx(t)) + 0.5;
          ctx.strokeStyle = grid;
          ctx.beginPath(); ctx.moveTo(LEFT, py); ctx.lineTo(this.w - RIGHT, py); ctx.stroke();
          ctx.fillStyle = text;
          ctx.fillText(fmtTick(t), LEFT - 6, py);
        }
      }
      const xt = xTicks(v0, v1, this.plotW());
      for (const t of xt) {
        const px = Math.round(this.xToPx(t)) + 0.5;
        ctx.strokeStyle = grid;
        ctx.beginPath(); ctx.moveTo(px, y0); ctx.lineTo(px, y1); ctx.stroke();
      }

      // series
      ctx.save();
      ctx.beginPath(); ctx.rect(LEFT, y0, this.plotW(), y1 - y0); ctx.clip();
      for (const s of p.series) {
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash(s.dash);
        const map = p.overlay
          ? (v: number) => yToPx((v - s.lo) / (s.hi - s.lo || 1))
          : yToPx;
        this.stroke(s, map);
      }
      ctx.restore();

      // header: title + cursor values
      ctx.textAlign = 'left';
      ctx.fillStyle = p.titleColor;
      const title = p.unit ? `${p.title} (${p.unit})` : p.title;
      ctx.fillText(title, LEFT, top + HEAD / 2);
      let tx = LEFT + ctx.measureText(title).width + 14;
      if (this.cursor !== null) {
        for (const s of p.series) {
          const k = nearest(s.x, this.cursor);
          const ok = k >= 0 && Math.abs(s.x[k] - this.cursor) < 3 && Number.isFinite(s.y[k]);
          const txt = `${p.series.length > 1 ? s.name + ' ' : ''}${ok ? s.y[k].toFixed(s.dec) : '–'}${p.overlay ? ' ' + s.unit : ''}`;
          const wd = ctx.measureText(txt).width;
          if (tx + wd > this.w - RIGHT) break;
          ctx.fillStyle = s.color;
          ctx.fillText(txt, tx, top + HEAD / 2);
          tx += wd + 14;
        }
      }
      ctx.strokeStyle = grid;
      ctx.strokeRect(LEFT + 0.5, y0 + 0.5, this.plotW(), y1 - y0);
    });

    // x axis labels
    ctx.textAlign = 'center';
    ctx.fillStyle = text;
    const axisY = h - AXIS / 2 + 1;
    for (const t of xTicks(v0, v1, this.plotW())) ctx.fillText(fmtTime(t, v1 - v0), this.xToPx(t), axisY);

    // cursor
    if (this.cursor !== null) {
      const px = Math.round(this.xToPx(this.cursor)) + 0.5;
      ctx.strokeStyle = fg;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px, STRIP); ctx.lineTo(px, h - AXIS); ctx.stroke();
      ctx.globalAlpha = 1;
      const label = fmtTime(this.cursor, 1, true);
      const lw = ctx.measureText(label).width + 8;
      const lx = Math.min(Math.max(px - lw / 2, LEFT), this.w - RIGHT - lw);
      ctx.fillStyle = fg;
      ctx.fillRect(lx, h - AXIS + 1, lw, AXIS - 3);
      ctx.fillStyle = css('--bg');
      ctx.textAlign = 'center';
      ctx.fillText(label, lx + lw / 2, axisY);
    }
  }

  private stroke(s: Series, map: (v: number) => number) {
    const { ctx } = this;
    const [v0, v1] = this.view;
    let [a, b] = lowerUpper(s.x, v0, v1);
    a = Math.max(0, a - 1); b = Math.min(s.x.length, b + 1);
    if (b - a < 1) return;
    const pw = this.plotW();
    const dense = b - a > pw * 1.5;
    ctx.beginPath();
    let pen = false;
    if (!dense) {
      for (let k = a; k < b; k++) {
        const y = s.y[k];
        if (!Number.isFinite(y)) { pen = false; continue; }
        const px = this.xToPx(s.x[k]), py = map(y);
        if (pen) ctx.lineTo(px, py); else { ctx.moveTo(px, py); pen = true; }
      }
    } else {
      // min/max decimation per pixel column
      let col = -1, first = 0, last = 0, mn = 0, mx = 0;
      const flush = () => {
        if (col < 0) return;
        const px = LEFT + col + 0.5;
        const pts = [first, mn, mx, last];
        for (const y of pts) { if (pen) ctx.lineTo(px, map(y)); else { ctx.moveTo(px, map(y)); pen = true; } }
      };
      for (let k = a; k < b; k++) {
        const y = s.y[k];
        if (!Number.isFinite(y)) { flush(); col = -1; pen = false; continue; }
        const c = Math.floor(this.xToPx(s.x[k]) - LEFT);
        if (c !== col) { flush(); col = c; first = last = mn = mx = y; } else {
          last = y; if (y < mn) mn = y; if (y > mx) mx = y;
        }
      }
      flush();
    }
    ctx.stroke();
  }
}

// ---- helpers ----

function lowerUpper(x: Float64Array, v0: number, v1: number): [number, number] {
  return [bisect(x, v0), bisect(x, v1)];
}

function bisect(x: Float64Array, v: number): number {
  let lo = 0, hi = x.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (x[m] < v) lo = m + 1; else hi = m; }
  return lo;
}

function nearest(x: Float64Array, v: number): number {
  if (!x.length) return -1;
  const i = bisect(x, v);
  if (i === 0) return 0;
  if (i >= x.length) return x.length - 1;
  return v - x[i - 1] < x[i] - v ? i - 1 : i;
}

function niceTicks(lo: number, hi: number, count: number): number[] {
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const r = raw / mag;
  const step = (r < 1.5 ? 1 : r < 3.5 ? 2 : r < 7.5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(Math.abs(t) < step * 1e-9 ? 0 : t);
  return out;
}

function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000) return (v / 1000).toFixed(a >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return Number.isInteger(v) ? String(v) : v.toFixed(a < 10 ? 2 : 1).replace(/0$/, '');
}

function xTicks(v0: number, v1: number, widthPx: number): number[] {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];
  const want = Math.max(2, Math.floor(widthPx / 90));
  const step = steps.find((s) => (v1 - v0) / s <= want) ?? 1200;
  const out: number[] = [];
  for (let t = Math.ceil(v0 / step) * step; t <= v1; t += step) out.push(t);
  return out;
}

function fmtTime(t: number, span: number, precise = false): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  if (precise || span < 20) return `${m}:${s.toFixed(1).padStart(4, '0')}`;
  return `${m}:${Math.round(s).toString().padStart(2, '0')}`;
}
