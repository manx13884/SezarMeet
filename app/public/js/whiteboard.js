/* SezarMeet InkZero Whiteboard — Ultra-Low-Latency Stylus & Vector Engine (E2EE)
 * Ported from InkZero (C++20 / OpenGL SDF) to HTML5 Canvas 2D + Pointer Events.
 * Features:
 *   - 200+ Hz stylus coalesced events, true pen pressure curve, barrel/eraser end auto-switch
 *   - OneEuroFilter2D stabilizer (Smooth / Ultra / Raw) + curvature-damped Wet-Ink Prediction
 *   - 3 independent pen slots (color + XS–XL width) + HSV custom color picker
 *   - Union-masked Highlighter (zero overlap darkening), 6 neon colors, S/M/L
 *   - Shapes (Line, Arrow w/ solid barbs, Rect, Circle/Ellipse) + Dashed mode + Shift angle/ratio lock
 *   - Dual-mode Eraser (Stroke delete + exact analytic Partial circle-segment split, XS–XL)
 *   - Smooth quadratic-Bezier Laser Pointer comet trail (outer glow + bright inner core)
 *   - Rich Text boxes (Vazirmatn/system fonts, B/I/U, Auto/RTL/LTR) & 5-color draggable/resizable Sticky Notes
 *   - Lasso & Rect Select (move, resize, Ctrl+D duplicate, Delete) + Clipboard Image/Text paste
 *   - Multi-page slides, Dark/Light smart ink inversion, Grid (None/Dots/Lines), Snap-to-grid
 *   - Spotlight presentation mode, Focus mode (Tab), Custom stylus cursor, Fit/Reset zoom
 *   - Native binary .inkz v3 save/open (compatible with InkZero C++), SVG export, PNG export
 *   - Static layer bitmap cache for zero-lag ink even over thousands of strokes
 *   - Strictly zero-knowledge E2EE sync over LiveKit / TURN DataChannel (wb:* messages)
 */
(function (global) {
  'use strict';

  const SIZE_PRESETS = [1.5, 2.6, 4.2, 7.0, 12.0];
  const SIZE_LABELS = ['XS', 'S', 'M', 'L', 'XL'];

  const ERASER_SIZES = [8.0, 14.0, 22.0, 34.0, 50.0];
  const ERASER_LABELS = ['XS', 'S', 'M', 'L', 'XL'];

  const HL_COLORS = ['#fde047', '#4ade80', '#38bdf8', '#f472b6', '#fb923c', '#c084fc'];
  const HL_SIZES = [4.5, 7.0, 10.5];
  const HL_LABELS = ['S', 'M', 'L'];

  const PALETTE = [
    '#f5f7fa', // Crisp Chalk White
    '#181c24', // Deep Ink Black (Pen 1 Light)
    '#dc2626', // Vibrant Red (Pen 2)
    '#16a34a', // Vibrant Green (Pen 3)
    '#2f7df6', // Royal Blue
    '#38bdf8', // Electric Cyan
    '#fbbf24', // Warm Amber
    '#fb923c', // Vivid Orange
    '#e11d48', // Crimson
    '#c084fc', // Soft Violet
  ];

  const PEER_COLORS = ['#0ea5e9', '#f97316', '#a855f7', '#ec4899', '#10b981', '#eab308', '#6366f1', '#f43f5e'];

  const STICKY_COLORS = ['#fef08a', '#bbf7d0', '#bae6fd', '#fbcfe8', '#ddd6fe'];
  const FONT_FAMILIES = [
    { id: 'Vazirmatn', label: 'Vazirmatn (FA/EN)' },
    { id: 'Inter', label: 'Inter' },
    { id: 'Roboto', label: 'Roboto' },
    { id: 'Open Sans', label: 'Open Sans' },
    { id: 'monospace', label: 'Monospace' },
  ];

  const CURSOR_STYLES = ['fountain', 'pencil', 'dot', 'ring', 'crosshair', 'system'];
  const SMOOTH_MODES = ['smooth', 'ultra', 'raw'];
  const GRID_MODES = ['dots', 'lines', 'none'];
  const LASER_LIFETIME = 0.9; // seconds
  const MAX_DC_BYTES = 12000;
  const MAX_IMAGE_DATA_URL_BYTES = 320000;
  const PEER_CURSOR_TTL_MS = 6000;
  const PEER_VIEW_TTL_MS = 18000;
  const CHALK_WHITE = '#f5f7fa';
  const INK_BLACK = '#181c24';

  const ICONS = {
    pen: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    highlighter: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>',
    line: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="19" x2="19" y2="5"/></svg>',
    arrow: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="19" x2="19" y2="5"/><polyline points="10 5 19 5 19 14"/></svg>',
    rect: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="5" width="16" height="14" rx="2"/></svg>',
    ellipse: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="8" ry="6"/></svg>',
    dashed: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="12" x2="7" y2="12"/><line x1="10" y1="12" x2="14" y2="12"/><line x1="17" y1="12" x2="21" y2="12"/></svg>',
    text: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg>',
    sticky: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10l6-6V5a2 2 0 0 0-2-2Z"/><polyline points="14 21 14 15 20 15"/></svg>',
    lasso: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 22a5 5 0 0 1-2-4"/><path d="M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1"/><circle cx="5" cy="18" r="2"/></svg>',
    select: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/></svg>',
    eraser: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m7 21-4.3-4.3a2 2 0 0 1 0-2.8L13.6 3a2 2 0 0 1 2.8 0l4.6 4.6a2 2 0 0 1 0 2.8L11.4 20"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>',
    laser: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>',
    pan: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>',
    undo: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
    redo: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
    sun: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
    moon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
    grid: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>',
    gridDots: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="6" r="1.8"/><circle cx="12" cy="6" r="1.8"/><circle cx="18" cy="6" r="1.8"/><circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/><circle cx="6" cy="18" r="1.8"/><circle cx="12" cy="18" r="1.8"/><circle cx="18" cy="18" r="1.8"/></svg>',
    gridOff: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="4" y1="20" x2="20" y2="4"/></svg>',
    more: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg>',
    exportPng: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    clear: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
    lock: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  };

  function peerColorFor(id) {
    const s = String(id || 'peer');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return PEER_COLORS[h % PEER_COLORS.length];
  }

  function uid() {
    if (global.crypto?.randomUUID) return crypto.randomUUID().slice(0, 12);
    return Math.random().toString(36).slice(2, 14);
  }

  function r1(n) { return Math.round(n * 10) / 10; }
  function r2(n) { return Math.round(n * 100) / 100; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function hexToRgbaObj(hex, alpha = 1) {
    const clean = String(hex || '#181c24').replace('#', '');
    const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16) || 0;
    return {
      r: ((n >> 16) & 255) / 255,
      g: ((n >> 8) & 255) / 255,
      b: (n & 255) / 255,
      a: alpha,
    };
  }

  function rgbaObjToHex(r, g, b) {
    const toH = (v) => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0');
    return `#${toH(r)}${toH(g)}${toH(b)}`;
  }

  function approxHex(a, b, eps = 0.08) {
    const ca = hexToRgbaObj(a);
    const cb = hexToRgbaObj(b);
    return Math.abs(ca.r - cb.r) < eps && Math.abs(ca.g - cb.g) < eps && Math.abs(ca.b - cb.b) < eps;
  }

  function hasArabicOrRtl(str) {
    return /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/.test(str || '');
  }

  function distPointToSegSq(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return (px - ax) ** 2 + (py - ay) ** 2;
    const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    return (px - cx) ** 2 + (py - cy) ** 2;
  }

  function pointInPolygon(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function stickyHeaderH(h) {
    return clamp(h / 11, 20, 30);
  }

  function computeStrokeBounds(item) {
    if (item.type === 'text' || item.type === 'sticky' || item.type === 'image') {
      return { x0: item.x, y0: item.y, x1: item.x + (item.w || 220), y1: item.y + (item.h || 64) };
    }
    const pts = item.pts || [];
    if (!pts.length) return { x0: 0, y0: 0, x1: 0, y1: 0 };
    let x0 = pts[0][0], y0 = pts[0][1], x1 = pts[0][0], y1 = pts[0][1], maxR = pts[0][2] || item.width * 0.5 || 2;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      if (p[0] < x0) x0 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[0] > x1) x1 = p[0];
      if (p[1] > y1) y1 = p[1];
      if ((p[2] || 0) > maxR) maxR = p[2];
    }
    return { x0: x0 - maxR, y0: y0 - maxR, x1: x1 + maxR, y1: y1 + maxR };
  }

  function cloneItem(item) {
    if (!item) return item;
    if (item.pts) return { ...item, pts: item.pts.map((p) => [p[0], p[1], p[2]]) };
    return { ...item };
  }

  function escapeXml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ==================== One-Euro Filter 2D (exact port from InkZero canvas.h) ==================== */
  class OneEuroFilter2D {
    constructor() {
      this.initialized = false;
      this.px = 0; this.py = 0;
      this.vx = 0; this.vy = 0;
    }
    static alpha(cutoff, dt) {
      const tau = 1 / (2 * Math.PI * cutoff);
      return 1 / (1 + tau / Math.max(dt, 1e-4));
    }
    reset(x, y) {
      this.px = x; this.py = y;
      this.vx = 0; this.vy = 0;
      this.initialized = true;
    }
    filter(x, y, dt, minCutoff, beta, dCutoff = 2.0) {
      if (!this.initialized) { this.reset(x, y); return { x, y }; }
      const invDt = 1 / Math.max(dt, 1e-4);
      const vx = (x - this.px) * invDt;
      const vy = (y - this.py) * invDt;
      const ad = OneEuroFilter2D.alpha(dCutoff, dt);
      const vhx = vx * ad + this.vx * (1 - ad);
      const vhy = vy * ad + this.vy * (1 - ad);
      const speed = Math.hypot(vhx, vhy);
      const cutoff = minCutoff + beta * speed;
      const a = OneEuroFilter2D.alpha(cutoff, dt);
      const phx = x * a + this.px * (1 - a);
      const phy = y * a + this.py * (1 - a);
      this.px = phx; this.py = phy;
      this.vx = vhx; this.vy = vhy;
      return { x: phx, y: phy };
    }
  }

  /* ==================== Shape Geometry Builder (exact port from InkZero canvas.h) ==================== */
  function snapAngle(sx, sy, ex, ey, shiftHeld) {
    if (!shiftHeld) return { x: ex, y: ey };
    const dx = ex - sx, dy = ey - sy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return { x: ex, y: ey };
    const step = Math.PI / 12; // 15 deg
    const ang = Math.round(Math.atan2(dy, dx) / step) * step;
    return { x: sx + Math.cos(ang) * len, y: sy + Math.sin(ang) * len };
  }

  function buildShapePoints(kind, sx, sy, ex, ey, width, shiftHeld) {
    const r = r2(Math.max(0.5, width * 0.5));
    const pts = [];
    if (kind === 'line') {
      const p1 = snapAngle(sx, sy, ex, ey, shiftHeld);
      pts.push([r1(sx), r1(sy), r], [r1(p1.x), r1(p1.y), r]);
    } else if (kind === 'arrow') {
      const p1 = snapAngle(sx, sy, ex, ey, shiftHeld);
      pts.push([r1(sx), r1(sy), r], [r1(p1.x), r1(p1.y), r]);
      const dx = p1.x - sx, dy = p1.y - sy;
      const len = Math.hypot(dx, dy);
      if (len > 4) {
        const ux = dx / len, uy = dy / len;
        const px = -uy, py = ux;
        const headLen = clamp(len * 0.22, Math.max(10, r * 4.5), Math.max(28, r * 7.5));
        const headW = headLen * 0.45;
        pts.push(
          [r1(p1.x - ux * headLen + px * headW), r1(p1.y - uy * headLen + py * headW), r],
          [r1(p1.x), r1(p1.y), r],
          [r1(p1.x - ux * headLen - px * headW), r1(p1.y - uy * headLen - py * headW), r]
        );
      }
    } else if (kind === 'rect') {
      let x1 = ex, y1 = ey;
      if (shiftHeld) {
        const dx = ex - sx, dy = ey - sy;
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        x1 = sx + (dx >= 0 ? side : -side);
        y1 = sy + (dy >= 0 ? side : -side);
      }
      pts.push(
        [r1(sx), r1(sy), r],
        [r1(x1), r1(sy), r],
        [r1(x1), r1(y1), r],
        [r1(sx), r1(y1), r],
        [r1(sx), r1(sy), r]
      );
    } else if (kind === 'ellipse') {
      let x1 = ex, y1 = ey;
      if (shiftHeld) {
        const dx = ex - sx, dy = ey - sy;
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        x1 = sx + (dx >= 0 ? side : -side);
        y1 = sy + (dy >= 0 ? side : -side);
      }
      const cx = (sx + x1) * 0.5, cy = (sy + y1) * 0.5;
      const rx = Math.abs(x1 - sx) * 0.5, ry = Math.abs(y1 - sy) * 0.5;
      const N = 64;
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        pts.push([r1(cx + Math.cos(a) * rx), r1(cy + Math.sin(a) * ry), r]);
      }
    }
    return pts;
  }

  /* ==================== Exact Analytic Partial Eraser (port from InkZero canvas.h) ==================== */
  function splitStrokeByCircle(item, cx, cy, hitR) {
    const pts = item.pts || [];
    if (pts.length === 0) return { hit: false, fragments: [] };
    if (pts.length === 1) {
      const rr = hitR + (pts[0][2] || item.width * 0.5) * 0.5;
      const d2 = (cx - pts[0][0]) ** 2 + (cy - pts[0][1]) ** 2;
      return d2 <= rr * rr ? { hit: true, fragments: [] } : { hit: false, fragments: [item] };
    }
    let anyHit = false;
    for (let j = 1; j < pts.length; j++) {
      const a = pts[j - 1], b = pts[j];
      const rr = hitR + ((a[2] || 1) + (b[2] || 1)) * 0.25;
      if (distPointToSegSq(cx, cy, a[0], a[1], b[0], b[1]) <= rr * rr) { anyHit = true; break; }
    }
    if (!anyHit) return { hit: false, fragments: [item] };

    const fragments = [];
    let cur = [];
    const interp = (a, b, t) => [
      r1(a[0] + (b[0] - a[0]) * t),
      r1(a[1] + (b[1] - a[1]) * t),
      r2((a[2] || 1) + ((b[2] || 1) - (a[2] || 1)) * t),
    ];
    const pushPt = (p) => {
      if (!cur.length) cur.push(p);
      else {
        const last = cur[cur.length - 1];
        if ((p[0] - last[0]) ** 2 + (p[1] - last[1]) ** 2 > 0.04) cur.push(p);
      }
    };
    const flush = () => {
      if (cur.length >= 2) {
        fragments.push({
          ...item,
          id: uid(),
          type: item.type === 'highlighter' ? 'highlighter' : 'pen',
          pts: cur,
        });
      }
      cur = [];
    };

    for (let j = 1; j < pts.length; j++) {
      const pa = pts[j - 1], pb = pts[j];
      const dx = pb[0] - pa[0], dy = pb[1] - pa[1];
      const fx = pa[0] - cx, fy = pa[1] - cy;
      const rr = hitR + ((pa[2] || 1) + (pb[2] || 1)) * 0.25;
      const qa = dx * dx + dy * dy;
      const qc = fx * fx + fy * fy - rr * rr;
      if (qa < 1e-6) {
        if (qc <= 0) flush();
        else { pushPt(pa); pushPt(pb); }
        continue;
      }
      const qb = fx * dx + fy * dy;
      const disc = qb * qb - qa * qc;
      if (disc <= 0) { pushPt(pa); pushPt(pb); continue; }
      const sq = Math.sqrt(disc);
      const t0 = (-qb - sq) / qa;
      const t1 = (-qb + sq) / qa;
      if (t1 <= 0 || t0 >= 1) {
        pushPt(pa); pushPt(pb);
      } else if (t0 <= 0 && t1 >= 1) {
        flush();
      } else if (t0 > 0 && t1 < 1) {
        pushPt(pa);
        pushPt(interp(pa, pb, t0));
        flush();
        pushPt(interp(pa, pb, t1));
        pushPt(pb);
      } else if (t0 > 0) {
        pushPt(pa);
        pushPt(interp(pa, pb, t0));
        flush();
      } else {
        flush();
        pushPt(interp(pa, pb, t1));
        pushPt(pb);
      }
    }
    flush();
    return { hit: true, fragments };
  }

  /* ==================== Native Binary .inkz v3 Encoder / Decoder ==================== */
  const INKZ_TOOL_MAP = ['pen', 'line', 'arrow', 'rect', 'ellipse', 'eraser', 'pan', 'highlighter'];
  function encodeInkzBinary(theme, grid, pages, activePage) {
    // Calculate exact byte length
    let size = 24; // header: 4 + 5*4
    const te = new TextEncoder();
    const encodedPages = pages.map((pg) => {
      const strokes = pg.items.filter((it) => it.pts && it.pts.length > 0);
      const texts = pg.items.filter((it) => it.type === 'text' || it.type === 'sticky');
      size += 16; // cam_x, cam_y, zoom, count
      for (const s of strokes) size += 32 + s.pts.length * 12;
      size += 4; // nimgs = 0 (keep file compact/universal; images stay PNG/JSON)
      size += 4; // ntxts
      const tEncs = texts.map((tx) => {
        const fb = te.encode(tx.font || 'Vazirmatn');
        const tb = te.encode(tx.text || '');
        size += 68 + fb.length + tb.length;
        return { tx, fb, tb };
      });
      return { pg, strokes, tEncs };
    });

    const buf = new ArrayBuffer(size);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    let o = 0;
    const writeU32 = (v) => { dv.setUint32(o, v >>> 0, true); o += 4; };
    const writeF32 = (v) => { dv.setFloat32(o, v || 0, true); o += 4; };
    const writeColor = (hex, a = 1) => {
      const c = hexToRgbaObj(hex, a);
      writeF32(c.r); writeF32(c.g); writeF32(c.b); writeF32(c.a);
    };

    u8[0] = 73; u8[1] = 78; u8[2] = 75; u8[3] = 90; o = 4; // 'INKZ'
    writeU32(3);
    writeU32(theme === 'dark' ? 0 : 1);
    writeU32(grid === 'none' ? 0 : grid === 'dots' ? 1 : 2);
    writeU32(pages.length);
    writeU32(Math.max(0, activePage));

    for (const ep of encodedPages) {
      writeF32(ep.pg.panX || 0);
      writeF32(ep.pg.panY || 0);
      writeF32(ep.pg.zoom || 1);
      writeU32(ep.strokes.length);
      for (const s of ep.strokes) {
        const kIdx = Math.max(0, INKZ_TOOL_MAP.indexOf(s.type));
        writeU32(kIdx);
        writeU32(s.dashed ? 1 : 0);
        writeColor(s.color, s.type === 'highlighter' ? 0.34 : 1.0);
        writeF32(s.width || 2.6);
        writeU32(s.pts.length);
        for (const p of s.pts) {
          writeF32(p[0]); writeF32(p[1]); writeF32(p[2] || (s.width || 2.6) * 0.5);
        }
      }
      writeU32(0); // images count
      writeU32(ep.tEncs.length);
      for (const { tx, fb, tb } of ep.tEncs) {
        writeF32(tx.x || 0); writeF32(tx.y || 0);
        writeF32(tx.w || 220); writeF32(tx.h || 64);
        writeF32(tx.size || 20);
        const flags = (tx.bold ? 1 : 0) | (tx.italic ? 2 : 0) | (tx.underline ? 4 : 0) | (tx.type === 'sticky' ? 8 : 0);
        writeU32(flags);
        writeU32(tx.dir === 'rtl' ? 1 : tx.dir === 'ltr' ? 2 : 0);
        writeColor(tx.color || '#181c24', 1);
        writeColor(tx.bg || '#fef08a', 1);
        writeU32(fb.length); u8.set(fb, o); o += fb.length;
        writeU32(tb.length); u8.set(tb, o); o += tb.length;
      }
    }
    return buf;
  }

  function decodeInkzBinary(buf) {
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    const td = new TextDecoder();
    if (buf.byteLength < 24 || u8[0] !== 73 || u8[1] !== 78 || u8[2] !== 75 || u8[3] !== 90) {
      throw new Error('Invalid .inkz file header.');
    }
    let o = 4;
    const readU32 = () => { const v = dv.getUint32(o, true); o += 4; return v; };
    const readF32 = () => { const v = dv.getFloat32(o, true); o += 4; return v; };
    const readColor = () => {
      const r = readF32(), g = readF32(), b = readF32(); readF32();
      return rgbaObjToHex(r, g, b);
    };
    const version = readU32();
    if (version < 1 || version > 3) throw new Error(`Unsupported .inkz version: ${version}`);
    const theme = readU32() === 0 ? 'dark' : 'light';
    const gCode = readU32();
    const grid = gCode === 0 ? 'none' : gCode === 1 ? 'dots' : 'lines';
    const npages = Math.min(100, Math.max(1, readU32()));
    const activePage = clamp(readU32(), 0, npages - 1);
    const pages = [];

    for (let pi = 0; pi < npages; pi++) {
      const panX = readF32(), panY = readF32(), zoom = clamp(readF32() || 1, 0.2, 5);
      const count = readU32();
      const items = [];
      for (let i = 0; i < count; i++) {
        const kIdx = readU32();
        const flags = readU32();
        const color = readColor();
        const baseW = readF32();
        const npts = readU32();
        const pts = [];
        for (let j = 0; j < npts; j++) {
          pts.push([r1(readF32()), r1(readF32()), r2(readF32())]);
        }
        const type = INKZ_TOOL_MAP[kIdx] || 'pen';
        items.push({ id: uid(), type, color, width: r2(baseW), dashed: Boolean(flags & 1), pts });
      }
      if (version >= 3) {
        const nimgs = readU32();
        for (let i = 0; i < nimgs; i++) {
          readF32(); readF32(); readF32(); readF32();
          readU32(); readU32();
          const nb = readU32();
          o += nb; // Skip raw RGBA blobs in browser import for memory safety
        }
        const ntxts = readU32();
        for (let i = 0; i < ntxts; i++) {
          const x = readF32(), y = readF32(), w = readF32(), h = readF32(), size = readF32();
          const flags = readU32(), dirU = readU32();
          const color = readColor(), bg = readColor();
          const flen = readU32(); const font = td.decode(u8.subarray(o, o + flen)); o += flen;
          const tlen = readU32(); const text = td.decode(u8.subarray(o, o + tlen)); o += tlen;
          items.push({
            id: uid(),
            type: (flags & 8) ? 'sticky' : 'text',
            x: r1(x), y: r1(y), w: r1(w), h: r1(h), size: r1(size),
            bold: Boolean(flags & 1), italic: Boolean(flags & 2), underline: Boolean(flags & 4),
            dir: dirU === 1 ? 'rtl' : dirU === 2 ? 'ltr' : 'auto',
            color, bg, font: font || 'Vazirmatn', text,
          });
        }
      }
      pages.push({ id: uid(), items, panX, panY, zoom, undoStack: [], redoStack: [] });
    }
    return { theme, grid, activePage, pages };
  }

  /* ==================== Main Whiteboard Class ==================== */
  class E2EEWhiteboard {
    constructor(container, options = {}) {
      this.container = container;
      this.onSend = options.onSend || (() => {});
      this.getLocalId = options.getLocalId || (() => 'local');
      this.getLocalName = options.getLocalName || (() => 'You');
      this.onToast = options.onToast || (() => {});

      // Multi-page store
      this.pages = [this._createPage()];
      this.activePage = 0;

      // InkZero settings (sync initial board theme with app theme; toggle via 'B')
      this.theme = (typeof document !== 'undefined' && document.documentElement && document.documentElement.getAttribute('data-theme') === 'light') ? 'light' : 'dark';
      this.grid = 'dots';
      this.snapToGrid = false;
      this.dashedMode = false;
      this.pressureEnabled = true;
      this.smoothMode = 'smooth'; // smooth | ultra | raw
      this.cursorStyle = 'fountain'; // fountain | pencil | dot | ring | crosshair | system
      this.spotlightMode = false;
      this.focusMode = false;

      // 3 independent pen slots (all default to M = 4.2px; Pen 1 smart-inverts #181c24 <-> #f5f7fa on B)
      this.pens = [
        { color: this.theme === 'dark' ? '#f5f7fa' : '#181c24', sizeIdx: 2 }, // Pen 1: Black (Light) / White (Dark), M
        { color: '#dc2626', sizeIdx: 2 }, // Pen 2: Vibrant Red, M
        { color: '#16a34a', sizeIdx: 2 }, // Pen 3: Vibrant Green, M
      ];
      this.activePen = 0;
      this.hlColor = HL_COLORS[0];
      this.hlSizeIdx = 1;
      this.eraserMode = 'stroke'; // stroke | partial
      this.eraserSizeIdx = 2; // M (22px)
      this.stickyColor = STICKY_COLORS[0];
      this.textFont = 'Vazirmatn';
      this.textSize = 22;
      this.textBold = false;
      this.textItalic = false;
      this.textUnderline = false;
      this.textDir = 'auto';

      this.tool = 'pen';
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      // Interactive state
      this.isDrawing = false;
      this.isPanning = false;
      this.isErasing = false;
      this.tempEraser = false;
      this.spaceHeld = false;
      this.draft = null;
      this.rawCount = 0;
      this.filter = new OneEuroFilter2D();
      this.smoothPressure = 1;
      this.prevFilt = { x: 0, y: 0 };
      this.prevMid = { x: 0, y: 0 };
      this.prevRad = 2.1;
      this.latestRaw = { x: 0, y: 0 };
      this.prevRawVel = { x: 0, y: 0 };
      this.wetVel = { x: 0, y: 0 };
      this.wetDir = { x: 0, y: 0 };
      this.prevVelTs = 0;
      this.lastSampleTs = 0;
      this.shapeStart = { x: 0, y: 0 };
      this.lastEphemeralTs = 0;
      this.lastCursorTxTs = 0;
      this.lastViewTxTs = 0;
      this.cursorScreen = null;
      this._cursorHint = '';
      this._confirmOpen = false;
      this.panStart = null;
      this.partialEraseBefore = null;
      this.partialEraseChanged = false;
      this.partialTouchedIds = new Set();

      // Selection / Object drag / Resize
      this.selectedIds = new Set();
      this.lassoPoly = [];
      this.rectSel = null;
      this.dragMode = null; // 'move-sel' | 'move-obj' | 'resize-obj'
      this.dragStartWorld = null;
      this.dragStartSnapshots = new Map();
      this.dragResizeTarget = null;
      this.dragMoved = false;
      this.activeTextEditor = null;

      // Remote & animated overlays + live cursor/viewport presence
      this.remotePreviews = new Map();
      this.remotePeers = new Map(); // id -> { id, name, color, page, x, y, tx, ty, vx, vy, zoom, lastCursorTs, lastViewTs }
      this.followingPeerId = '';
      this.incomingImages = new Map(); // id -> { page, x, y, w, h, total, chunks, received }
      this.localLaser = [];
      this.remoteLasers = new Map();
      this.imageCache = new Map(); // id -> HTMLImageElement
      this._lastCollabRenderKey = '';
      this._lastEdgeRenderTs = 0;
      this._edgeKey = '';
      this._edgePills = new Map();
      this._canvasRect = null;
      this._peerPruneTimer = null;
      this._destroyed = false;

      // Rendering caches
      this.staticCanvas = document.createElement('canvas');
      this.staticCtx = this.staticCanvas.getContext('2d', { alpha: false });
      this.maskCanvas = document.createElement('canvas');
      this.maskCtx = this.maskCanvas.getContext('2d');
      this._staticDirty = true;
      this._dirty = true;
      this.rafId = null;

      this._onKeyDown = (e) => this._handleKeyDown(e);
      this._onKeyUp = (e) => this._handleKeyUp(e);
      this._onPaste = (e) => this._handlePaste(e);
      this._onWinResize = () => { this._canvasRect = null; };

      this._buildUI();
      this._bindEvents();
      this.resize();
      this._startLoop();
    }

    get dirty() { return this._dirty; }
    set dirty(v) {
      this._dirty = Boolean(v);
      if (this._dirty) this._requestFrame();
    }
    get staticDirty() { return this._staticDirty; }
    set staticDirty(v) {
      this._staticDirty = Boolean(v);
      if (this._staticDirty) this._requestFrame();
    }

    _createPage() {
      return { id: uid(), items: [], panX: 0, panY: 0, zoom: 1, undoStack: [], redoStack: [] };
    }

    get page() { return this.pages[this.activePage]; }
    get items() { return this.page.items; }
    set items(v) { this.page.items = v; }
    get undoStack() { return this.page.undoStack; }
    get redoStack() { return this.page.redoStack; }

    get activeColor() {
      return this.tool === 'highlighter' ? this.hlColor : this.pens[this.activePen].color;
    }

    get activeWidth() {
      return this.tool === 'highlighter'
        ? HL_SIZES[this.hlSizeIdx]
        : SIZE_PRESETS[this.pens[this.activePen].sizeIdx];
    }

    _computeRadius(tool, baseWidth, pressure, pointerType) {
      const half = tool === 'highlighter' ? baseWidth * 1.75 : baseWidth * 0.5;
      if (!this.pressureEnabled || pointerType !== 'pen' || tool === 'highlighter') {
        return Math.max(0.5, half);
      }
      const p = clamp(pressure, 0.05, 1.0);
      return Math.max(0.45, half * (0.36 + 0.78 * Math.pow(p, 0.8)));
    }

    /* ==================== UI CONSTRUCTION ==================== */
    _buildUI() {
      this.container.innerHTML = '';
      this.container.classList.add('whiteboard-wrap', 'inkz-wb');
      this.container.dataset.theme = this.theme;

      // Top Floating Toolbar (compact, InkZero-inspired)
      const toolbar = document.createElement('div');
      toolbar.className = 'wb-toolbar inkz-toolbar';
      toolbar.setAttribute('role', 'toolbar');
      toolbar.setAttribute('aria-label', 'InkZero Whiteboard tools');

      // 3 Independent Pen Slots
      this.penSlotBtns = [];
      for (let i = 0; i < 3; i++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wb-btn wb-pen-slot';
        b.title = i === 0 ? 'Pen' : `Pen ${i + 1} (${i + 1}) — click again for color/size`;
        b.dataset.penSlot = String(i);
        b.innerHTML = `<span class="wb-pen-dot"></span><span class="wb-pen-num">${i + 1}</span>`;
        b.addEventListener('click', () => this.selectPenSlot(i, true));
        toolbar.appendChild(b);
        this.penSlotBtns.push(b);
      }

      // Color / Size popover trigger dot (also accessible via 'K')
      toolbar.appendChild(this._sep());

      this.toolButtons = new Map();
      const addTool = (id, title, icon, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wb-btn';
        b.title = title;
        b.innerHTML = icon;
        b.addEventListener('click', onClick || (() => this.setTool(id)));
        toolbar.appendChild(b);
        this.toolButtons.set(id, b);
        return b;
      };

      addTool('highlighter', 'Highlighter (H)', ICONS.highlighter, () => {
        if (this.tool === 'highlighter') this._togglePopover('hl');
        else { this._closePopovers(); this.setTool('highlighter'); }
      });
      addTool('line', 'Line (L)', ICONS.line);
      addTool('arrow', 'Arrow (A)', ICONS.arrow);
      addTool('rect', 'Rectangle (R)', ICONS.rect);
      addTool('ellipse', 'Ellipse (C)', ICONS.ellipse);

      this.dashedBtn = this._actionBtn('Dashed shapes (D)', ICONS.dashed, () => {
        this.dashedMode = !this.dashedMode;
        this._syncToolbarUI();
        this._toast(this.dashedMode ? 'Dashed shapes ON' : 'Dashed shapes OFF');
      });
      toolbar.appendChild(this.dashedBtn);

      toolbar.appendChild(this._sep());

      addTool('text', 'Text', ICONS.text);
      addTool('sticky', 'Sticky Note (N)', ICONS.sticky, () => {
        if (this.tool === 'sticky') this._togglePopover('sticky');
        else { this._closePopovers(); this.setTool('sticky'); }
      });
      addTool('select', 'Select / Move', ICONS.select);
      addTool('lasso', 'Lasso select (S)', ICONS.lasso);

      toolbar.appendChild(this._sep());

      addTool('eraser', 'Eraser (object)', ICONS.eraser, () => {
        if (this.tool === 'eraser') this._togglePopover('eraser');
        else { this._closePopovers(); this.setTool('eraser'); }
      });
      addTool('laser', 'Laser pointer', ICONS.laser);
      addTool('pan', 'Pan canvas', ICONS.pan);

      toolbar.appendChild(this._sep());

      toolbar.appendChild(this._actionBtn('Undo (Ctrl+Z)', ICONS.undo, () => this.undo()));
      toolbar.appendChild(this._actionBtn('Redo (Ctrl+Y)', ICONS.redo, () => this.redo()));
      toolbar.appendChild(this._sep());
      this.themeBtn = this._actionBtn('Board theme: Light/Dark (B)', ICONS.moon, () => this.toggleTheme(true));
      this.gridBtn = this._actionBtn('Grid: Dots / Lines / None (G)', ICONS.gridDots, () => this.cycleGrid());
      this.gridBtn.classList.add('wb-text-btn');
      toolbar.append(this.themeBtn, this.gridBtn);
      toolbar.appendChild(this._sep());
      toolbar.appendChild(this._actionBtn('Export PNG locally', ICONS.exportPng, () => this.exportPng()));
      toolbar.appendChild(this._actionBtn('Clear board', ICONS.clear, () => this.clearWithConfirm()));

      this.moreBtn = this._actionBtn('More options (Theme, Grid, Pen, .inkz, SVG)', ICONS.more, () => this._togglePopover('more'));
      toolbar.appendChild(this.moreBtn);

      // Compatibility color swatch & size buttons inside Pen popover (also directly clickable)
      this.popovers = {};
      this.popovers.pen = this._buildPenPopover();
      this.popovers.hl = this._buildHlPopover();
      this.popovers.eraser = this._buildEraserPopover();
      this.popovers.sticky = this._buildStickyPopover();
      this.popovers.more = this._buildMorePopover();

      // Main Canvas
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'wb-canvas';
      this.ctx = this.canvas.getContext('2d');

      // Drag/drop file input for .inkz & images
      this.fileInput = document.createElement('input');
      this.fileInput.type = 'file';
      this.fileInput.accept = '.inkz,image/*';
      this.fileInput.style.display = 'none';
      this.fileInput.addEventListener('change', () => {
        const f = this.fileInput.files?.[0];
        this.fileInput.value = '';
        if (!f) return;
        if (f.name.toLowerCase().endsWith('.inkz')) this.openInkz(f);
        else this._insertImageFile(f);
      });

      // Bottom-left Zoom badge
      const zoomBadge = document.createElement('div');
      zoomBadge.className = 'wb-zoom-badge';
      this.zoomOutBtn = document.createElement('button');
      this.zoomOutBtn.type = 'button'; this.zoomOutBtn.textContent = '−'; this.zoomOutBtn.title = 'Zoom out';
      this.zoomLabel = document.createElement('span'); this.zoomLabel.textContent = '100%';
      this.zoomInBtn = document.createElement('button');
      this.zoomInBtn.type = 'button'; this.zoomInBtn.textContent = '+'; this.zoomInBtn.title = 'Zoom in';
      this.zoomResetBtn = document.createElement('button');
      this.zoomResetBtn.type = 'button'; this.zoomResetBtn.textContent = '↺'; this.zoomResetBtn.title = 'Reset zoom';
      this.zoomFitBtn = document.createElement('button');
      this.zoomFitBtn.type = 'button'; this.zoomFitBtn.textContent = 'Fit'; this.zoomFitBtn.title = 'Fit to content (F)';
      zoomBadge.append(this.zoomOutBtn, this.zoomLabel, this.zoomInBtn, this.zoomResetBtn, this.zoomFitBtn);

      // Bottom-center Multi-Page bar
      const pageBar = document.createElement('div');
      pageBar.className = 'wb-page-bar';
      this.prevPageBtn = document.createElement('button');
      this.prevPageBtn.type = 'button'; this.prevPageBtn.textContent = '‹'; this.prevPageBtn.title = 'Previous page (PgUp)';
      this.pageLabel = document.createElement('span'); this.pageLabel.textContent = '1 / 1';
      this.nextPageBtn = document.createElement('button');
      this.nextPageBtn.type = 'button'; this.nextPageBtn.textContent = '›'; this.nextPageBtn.title = 'Next page (PgDn)';
      this.addPageBtn = document.createElement('button');
      this.addPageBtn.type = 'button'; this.addPageBtn.textContent = '+'; this.addPageBtn.title = 'New page (Ctrl+N)';
      this.dupPageBtn = document.createElement('button');
      this.dupPageBtn.type = 'button'; this.dupPageBtn.textContent = '⧉'; this.dupPageBtn.title = 'Duplicate page';
      this.delPageBtn = document.createElement('button');
      this.delPageBtn.type = 'button'; this.delPageBtn.textContent = '×'; this.delPageBtn.title = 'Delete current page';
      pageBar.append(this.prevPageBtn, this.pageLabel, this.nextPageBtn, this.addPageBtn, this.dupPageBtn, this.delPageBtn);

      // Bottom-right Status Chip
      this.statusChip = document.createElement('div');
      this.statusChip.className = 'wb-status-chip';
      this.statusChipText = document.createElement('span');
      this.statusChip.innerHTML = ICONS.lock;
      this.statusChip.appendChild(this.statusChipText);

      // Collaborative presence bar (top-right) + off-screen directional edge pills + Follow banner
      this.collabBar = document.createElement('div');
      this.collabBar.className = 'wb-collab-bar hidden';
      this.edgeLayer = document.createElement('div');
      this.edgeLayer.className = 'wb-edge-layer';
      this.followBanner = document.createElement('div');
      this.followBanner.className = 'wb-follow-banner hidden';

      // Focus exit pill (shown only when Tab focus mode is active)
      this.focusExitBtn = document.createElement('button');
      this.focusExitBtn.type = 'button';
      this.focusExitBtn.className = 'wb-focus-exit hidden';
      this.focusExitBtn.textContent = 'Show Toolbar (Tab)';
      this.focusExitBtn.addEventListener('click', () => this.toggleFocusMode());

      this.toolbar = toolbar;
      this.zoomBadge = zoomBadge;
      this.pageBar = pageBar;

      this.container.append(
        toolbar,
        this.popovers.pen,
        this.popovers.hl,
        this.popovers.eraser,
        this.popovers.sticky,
        this.popovers.more,
        this.canvas,
        this.edgeLayer,
        this.collabBar,
        this.followBanner,
        this.fileInput,
        zoomBadge,
        pageBar,
        this.statusChip,
        this.focusExitBtn
      );

      this._syncToolbarUI();
      this._updateStatusChip();
    }

    _buildPenPopover() {
      const pop = document.createElement('div');
      pop.className = 'wb-popover hidden';
      const title = document.createElement('div');
      title.className = 'wb-pop-title';
      title.textContent = 'Pen Color & Size (K)';
      const row = document.createElement('div');
      row.className = 'wb-swatch-row';
      this.colorButtons = new Map();
      for (const c of PALETTE) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wb-color';
        b.style.background = c;
        b.title = `Color ${c}`;
        b.addEventListener('click', () => { this.setColor(c); });
        row.appendChild(b);
        this.colorButtons.set(c, b);
      }
      const customRow = document.createElement('div');
      customRow.className = 'wb-pop-row';
      const lbl = document.createElement('span'); lbl.textContent = 'Custom';
      this.customColorValue = '#181c24';
      this.customColorBtn = document.createElement('button');
      this.customColorBtn.type = 'button';
      this.customColorBtn.className = 'wb-color-picker wb-color-btn-custom';
      this.customColorBtn.setAttribute('aria-label', 'Pick custom color');
      this.customColorBtn.style.background = this.customColorValue;
      this.customColorBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cur = this.customColorValue || '#181c24';
        global.SezarUI?.openColorPicker?.(this.customColorBtn, cur, (hex) => {
          this.customColorValue = hex;
          this.customColorBtn.style.background = hex;
          this.setColor(hex);
        });
      });
      customRow.append(lbl, this.customColorBtn);

      const szRow = document.createElement('div');
      szRow.className = 'wb-pop-row';
      this.sizeButtons = new Map();
      SIZE_PRESETS.forEach((w, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wb-size';
        b.textContent = SIZE_LABELS[idx];
        b.title = `Stroke ${w}px`;
        b.addEventListener('click', () => this.setSizeIdx(idx));
        szRow.appendChild(b);
        this.sizeButtons.set(idx, b);
      });

      this.penPreviewBar = document.createElement('div');
      this.penPreviewBar.className = 'wb-stroke-preview';
      pop.append(title, row, customRow, szRow, this.penPreviewBar);
      return pop;
    }

    _buildHlPopover() {
      const pop = document.createElement('div');
      pop.className = 'wb-popover hidden';
      const t = document.createElement('div'); t.className = 'wb-pop-title'; t.textContent = 'Highlighter (H)';
      const row = document.createElement('div'); row.className = 'wb-swatch-row';
      this.hlColorBtns = [];
      for (const c of HL_COLORS) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'wb-color'; b.style.background = c; b.title = `Highlight ${c}`;
        b.addEventListener('click', () => { this.hlColor = c; this._syncToolbarUI(); });
        row.appendChild(b);
        this.hlColorBtns.push({ c, b });
      }
      const szRow = document.createElement('div'); szRow.className = 'wb-pop-row';
      this.hlSizeBtns = [];
      HL_LABELS.forEach((lbl, idx) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'wb-size'; b.textContent = lbl;
        b.addEventListener('click', () => { this.hlSizeIdx = idx; this._syncToolbarUI(); });
        szRow.appendChild(b);
        this.hlSizeBtns.push({ idx, b });
      });
      pop.append(t, row, szRow);
      return pop;
    }

    _buildEraserPopover() {
      const pop = document.createElement('div');
      pop.className = 'wb-popover hidden';
      const t = document.createElement('div'); t.className = 'wb-pop-title'; t.textContent = 'Eraser Mode & Size';
      const modeRow = document.createElement('div'); modeRow.className = 'wb-pop-row';
      this.erStrokeBtn = document.createElement('button');
      this.erStrokeBtn.type = 'button'; this.erStrokeBtn.className = 'wb-chip-btn'; this.erStrokeBtn.textContent = 'Whole Stroke';
      this.erStrokeBtn.addEventListener('click', () => { this.eraserMode = 'stroke'; this._syncToolbarUI(); });
      this.erPartialBtn = document.createElement('button');
      this.erPartialBtn.type = 'button'; this.erPartialBtn.className = 'wb-chip-btn'; this.erPartialBtn.textContent = 'Partial Split';
      this.erPartialBtn.addEventListener('click', () => { this.eraserMode = 'partial'; this._syncToolbarUI(); });
      modeRow.append(this.erStrokeBtn, this.erPartialBtn);

      const szRow = document.createElement('div'); szRow.className = 'wb-pop-row';
      this.erSizeBtns = [];
      ERASER_LABELS.forEach((lbl, idx) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'wb-size'; b.textContent = lbl; b.title = `${ERASER_SIZES[idx]}px`;
        b.addEventListener('click', () => { this.eraserSizeIdx = idx; this.eraserMode = 'partial'; this._syncToolbarUI(); });
        szRow.appendChild(b);
        this.erSizeBtns.push({ idx, b });
      });
      pop.append(t, modeRow, szRow);
      return pop;
    }

    _buildStickyPopover() {
      const pop = document.createElement('div');
      pop.className = 'wb-popover hidden';
      const t = document.createElement('div'); t.className = 'wb-pop-title'; t.textContent = 'Sticky Note Color';
      const row = document.createElement('div'); row.className = 'wb-swatch-row';
      this.stickyColorBtns = [];
      for (const c of STICKY_COLORS) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'wb-color'; b.style.background = c; b.title = `Sticky ${c}`;
        b.addEventListener('click', () => { this.stickyColor = c; this._syncToolbarUI(); });
        row.appendChild(b);
        this.stickyColorBtns.push({ c, b });
      }
      pop.append(t, row);
      return pop;
    }

    _buildMorePopover() {
      const pop = document.createElement('div');
      pop.className = 'wb-popover wb-pop-more hidden';
      const mkBtn = (label, onClick) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'wb-menu-item'; b.textContent = label;
        b.addEventListener('click', onClick);
        return b;
      };
      this.menuThemeBtn = mkBtn('Board: Light (B)', () => { this.toggleTheme(true); });
      this.menuGridBtn = mkBtn('Grid: Dots (G)', () => { this.cycleGrid(); });
      this.menuSnapBtn = mkBtn('Snap to Grid: Off', () => { this.snapToGrid = !this.snapToGrid; this._syncMenuLabels(); });
      this.menuPressureBtn = mkBtn('Pen Pressure: On (P)', () => { this.pressureEnabled = !this.pressureEnabled; this._syncMenuLabels(); this._updateStatusChip(); });
      this.menuSmoothBtn = mkBtn('Stabilizer: Smooth (Q)', () => { this.cycleSmooth(); });
      this.menuCursorBtn = mkBtn('Cursor: Fountain (M)', () => { this.cycleCursor(); });
      this.menuSpotBtn = mkBtn('Spotlight: Off', () => { this.spotlightMode = !this.spotlightMode; this._syncMenuLabels(); this.dirty = true; });
      this.menuFocusBtn = mkBtn('Focus Mode (Tab)', () => { this._closePopovers(); this.toggleFocusMode(); });

      const sep = document.createElement('div'); sep.className = 'wb-pop-sep';
      const btnImg = mkBtn('Insert Image…', () => { this._closePopovers(); this.fileInput.accept = 'image/*'; this.fileInput.click(); });
      const btnSaveInkz = mkBtn('Save .inkz (InkZero)', () => { this._closePopovers(); this.saveInkz(); });
      const btnOpenInkz = mkBtn('Open .inkz…', () => { this._closePopovers(); this.fileInput.accept = '.inkz'; this.fileInput.click(); });
      const btnSvg = mkBtn('Export SVG', () => { this._closePopovers(); this.exportSvg(); });
      const btnPng = mkBtn('Export PNG', () => { this._closePopovers(); this.exportPng(); });

      pop.append(
        this.menuThemeBtn, this.menuGridBtn, this.menuSnapBtn,
        this.menuPressureBtn, this.menuSmoothBtn, this.menuCursorBtn,
        this.menuSpotBtn, this.menuFocusBtn,
        sep, btnImg, btnSaveInkz, btnOpenInkz, btnSvg, btnPng
      );
      return pop;
    }

    _sep() { const el = document.createElement('div'); el.className = 'wb-sep'; return el; }
    _actionBtn(title, icon, onClick) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'wb-btn'; b.title = title; b.innerHTML = icon;
      b.addEventListener('click', onClick);
      return b;
    }

    _togglePopover(name) {
      const target = this.popovers[name];
      if (!target) return;
      const wasHidden = target.classList.contains('hidden');
      this._closePopovers();
      if (wasHidden) target.classList.remove('hidden');
    }

    _closePopovers() {
      Object.values(this.popovers || {}).forEach((p) => p.classList.add('hidden'));
    }

    _syncToolbarUI() {
      this.penSlotBtns.forEach((b, i) => {
        b.classList.toggle('active', this.tool === 'pen' && this.activePen === i);
        const dot = b.querySelector('.wb-pen-dot');
        if (dot) dot.style.background = this.pens[i].color;
      });
      this.toolButtons.forEach((b, id) => b.classList.toggle('active', this.tool === id));
      this.dashedBtn.classList.toggle('active', this.dashedMode);

      const curCol = this.pens[this.activePen].color;
      this.colorButtons?.forEach((b, c) => b.classList.toggle('active', c.toLowerCase() === curCol.toLowerCase()));
      if (this.customColorBtn) { this.customColorValue = curCol; this.customColorBtn.style.background = curCol; }
      this.sizeButtons?.forEach((b, idx) => b.classList.toggle('active', idx === this.pens[this.activePen].sizeIdx));
      if (this.penPreviewBar) {
        const w = SIZE_PRESETS[this.pens[this.activePen].sizeIdx];
        this.penPreviewBar.innerHTML = `<span style="display:block;height:${Math.max(2, Math.min(14, w))}px;width:72%;border-radius:999px;background:${curCol};margin:0 auto;"></span>`;
      }
      this.hlColorBtns?.forEach(({ c, b }) => b.classList.toggle('active', c === this.hlColor));
      this.hlSizeBtns?.forEach(({ idx, b }) => b.classList.toggle('active', idx === this.hlSizeIdx));
      this.stickyColorBtns?.forEach(({ c, b }) => b.classList.toggle('active', c === this.stickyColor));
      this.erStrokeBtn?.classList.toggle('active', this.eraserMode === 'stroke');
      this.erPartialBtn?.classList.toggle('active', this.eraserMode === 'partial');
      this.erSizeBtns?.forEach(({ idx, b }) => b.classList.toggle('active', idx === this.eraserSizeIdx));

      this.container.dataset.theme = this.theme;
      if (this.themeBtn) {
        this.themeBtn.innerHTML = this.theme === 'dark' ? ICONS.sun : ICONS.moon;
        this.themeBtn.title = this.theme === 'dark' ? 'Switch board to Light (B)' : 'Switch board to Dark (B)';
      }
      if (this.gridBtn) {
        const ico = this.grid === 'dots' ? ICONS.gridDots : this.grid === 'lines' ? ICONS.grid : ICONS.gridOff;
        const lbl = this.grid === 'dots' ? 'Dots' : this.grid === 'lines' ? 'Lines' : 'Off';
        this.gridBtn.innerHTML = `${ico}<span>${lbl}</span>`;
        this.gridBtn.title = `Grid: ${lbl} — click to cycle (G)`;
      }
      this.pageLabel.textContent = `${this.activePage + 1} / ${this.pages.length}`;
      this.prevPageBtn.disabled = this.activePage <= 0;
      this.nextPageBtn.disabled = this.activePage >= this.pages.length - 1;
      this.delPageBtn.disabled = this.pages.length <= 1;
      this._syncMenuLabels();
      this._updateCanvasCursor();
    }

    _syncMenuLabels() {
      if (!this.menuThemeBtn) return;
      this.menuThemeBtn.textContent = `Board: ${this.theme === 'dark' ? 'Dark' : 'Light'} (B)`;
      this.menuGridBtn.textContent = `Grid: ${this.grid[0].toUpperCase()}${this.grid.slice(1)} (G)`;
      this.menuSnapBtn.textContent = `Snap to Grid: ${this.snapToGrid ? 'On' : 'Off'}`;
      this.menuPressureBtn.textContent = `Pen Pressure: ${this.pressureEnabled ? 'On' : 'Off'} (P)`;
      this.menuSmoothBtn.textContent = `Stabilizer: ${this.smoothMode[0].toUpperCase()}${this.smoothMode.slice(1)} (Q)`;
      this.menuCursorBtn.textContent = `Cursor: ${this.cursorStyle[0].toUpperCase()}${this.cursorStyle.slice(1)} (M)`;
      this.menuSpotBtn.textContent = `Spotlight: ${this.spotlightMode ? 'On' : 'Off'}`;
    }

    _updateStatusChip() {
      if (!this.statusChipText) return;
      this.statusChipText.textContent = `E2EE · ${this.smoothMode} · ${this.pressureEnabled ? 'Pressure' : 'Flat'}`;
    }

    _updateCanvasCursor() {
      if (!this.canvas) return;
      this.canvas.classList.remove('cursor-grab-obj', 'cursor-move-obj', 'cursor-resize-obj');
      if (this._cursorHint) this.canvas.classList.add(this._cursorHint);
      if (this.tool === 'pan' || this.spaceHeld) this.canvas.style.cursor = 'grab';
      else if (this.tool === 'text') this.canvas.style.cursor = 'text';
      else if (this.tool === 'select') this.canvas.style.cursor = 'default';
      else if (this.cursorStyle === 'system') this.canvas.style.cursor = 'crosshair';
      else this.canvas.style.cursor = 'none';
    }

    _updateSelectHoverCursor(w) {
      let hint = '';
      if (this.dragMode === 'resize-obj') {
        hint = 'cursor-resize-obj';
      } else if (this.dragMode === 'move-sel') {
        hint = 'cursor-move-obj';
      } else if (this.tool === 'select' && w) {
        if (this.selectedIds.size === 1) {
          const id = Array.from(this.selectedIds)[0];
          const obj = this.items.find((x) => x.id === id);
          if (obj && (obj.type === 'text' || obj.type === 'sticky' || obj.type === 'image')) {
            const b = computeStrokeBounds(obj);
            const hr = 12 / this.zoom;
            if (Math.abs(w.x - b.x1) <= hr && Math.abs(w.y - b.y1) <= hr) {
              hint = 'cursor-resize-obj';
            }
          }
        }
        if (!hint && this.selectedIds.size > 0 && this._pointInSelectionBox(w)) {
          hint = 'cursor-grab-obj';
        }
        if (!hint) {
          const pad = 6 / this.zoom;
          for (let i = this.items.length - 1; i >= 0; i--) {
            const b = computeStrokeBounds(this.items[i]);
            if (w.x >= b.x0 - pad && w.x <= b.x1 + pad && w.y >= b.y0 - pad && w.y <= b.y1 + pad) {
              hint = 'cursor-grab-obj';
              break;
            }
          }
        }
      }
      if (hint !== this._cursorHint) {
        this._cursorHint = hint;
        this._updateCanvasCursor();
      }
    }

    _toast(msg, type = '') { this.onToast(msg, type); }

    /* ==================== TOOL & SETTINGS API ==================== */
    selectPenSlot(idx, togglePopIfActive = false) {
      if (idx < 0 || idx > 2) return;
      this._finishTextEditor();
      if (togglePopIfActive && this.tool === 'pen' && this.activePen === idx) {
        this._togglePopover('pen');
      } else {
        this._closePopovers();
        this.activePen = idx;
        this.tool = 'pen';
        this.selectedIds.clear();
        this._syncToolbarUI();
        this.dirty = true;
      }
    }

    setTool(t) {
      this._finishTextEditor();
      this.tool = t;
      this._cursorHint = '';
      if (t !== 'select' && t !== 'lasso') this.selectedIds.clear();
      this._syncToolbarUI();
      this.dirty = true;
    }

    setColor(c) {
      this.pens[this.activePen].color = c;
      this.tool = 'pen';
      this._syncToolbarUI();
    }

    setSizeIdx(idx) {
      this.pens[this.activePen].sizeIdx = clamp(idx, 0, SIZE_PRESETS.length - 1);
      this._syncToolbarUI();
    }

    toggleTheme(broadcast = false) {
      const wasDark = this.theme === 'dark';
      this.theme = wasDark ? 'light' : 'dark';
      this._smartInvertColors(wasDark);
      this.staticDirty = true;
      this.dirty = true;
      this._syncToolbarUI();
      if (broadcast) this.onSend({ t: 'wb:theme', theme: this.theme }, true);
      this._toast(this.theme === 'dark' ? 'Dark Board' : 'Light Board');
    }

    _smartInvertColors(wasDark) {
      const fromCol = wasDark ? CHALK_WHITE : INK_BLACK;
      const toCol = wasDark ? INK_BLACK : CHALK_WHITE;
      for (const pen of this.pens) {
        if (approxHex(pen.color, fromCol)) pen.color = toCol;
      }
      for (const pg of this.pages) {
        for (const it of pg.items) {
          if (it.type === 'sticky' || it.type === 'image' || it.type === 'highlighter') continue;
          if (approxHex(it.color, fromCol)) it.color = toCol;
        }
      }
    }

    cycleGrid() {
      const i = (GRID_MODES.indexOf(this.grid) + 1) % GRID_MODES.length;
      this.grid = GRID_MODES[i];
      this.staticDirty = true;
      this.dirty = true;
      this._syncToolbarUI();
      this._toast(`Grid: ${this.grid}`);
    }

    cycleSmooth() {
      const i = (SMOOTH_MODES.indexOf(this.smoothMode) + 1) % SMOOTH_MODES.length;
      this.smoothMode = SMOOTH_MODES[i];
      this._syncMenuLabels();
      this._updateStatusChip();
      this._toast(`Stabilizer: ${this.smoothMode}`);
    }

    cycleCursor() {
      const i = (CURSOR_STYLES.indexOf(this.cursorStyle) + 1) % CURSOR_STYLES.length;
      this.cursorStyle = CURSOR_STYLES[i];
      this._syncMenuLabels();
      this._updateCanvasCursor();
      this.dirty = true;
      this._toast(`Cursor: ${this.cursorStyle}`);
    }

    toggleFocusMode() {
      this.focusMode = !this.focusMode;
      this.toolbar.classList.toggle('hidden', this.focusMode);
      this.zoomBadge.classList.toggle('hidden', this.focusMode);
      this.pageBar.classList.toggle('hidden', this.focusMode);
      this.statusChip.classList.toggle('hidden', this.focusMode);
      this.collabBar?.classList.toggle('hidden', this.focusMode || this.remotePeers.size === 0);
      this.edgeLayer?.classList.toggle('hidden', this.focusMode);
      this.followBanner?.classList.toggle('hidden', this.focusMode || !this.followingPeerId);
      this.focusExitBtn.classList.toggle('hidden', !this.focusMode);
    }

    /* ==================== COLLABORATIVE PRESENCE & VIEWPORT SYNC ==================== */
    _getCanvasRect(force = false) {
      if (!this.canvas) return null;
      if (force || !this._canvasRect || this._canvasRect.width < 2 || this._canvasRect.height < 2) {
        this._canvasRect = this.canvas.getBoundingClientRect();
      }
      return this._canvasRect;
    }

    _viewportCenterWorld() {
      const rect = this._getCanvasRect();
      const w = rect?.width || 800;
      const h = rect?.height || 600;
      return this.screenToWorld(w * 0.5, h * 0.5);
    }

    _broadcastView(force = false) {
      const now = performance.now();
      if (!force && now - this.lastViewTxTs < 180) return;
      this.lastViewTxTs = now;
      const c = this._viewportCenterWorld();
      this.onSend({ t: 'wb:view', page: this.activePage, cx: r1(c.x), cy: r1(c.y), zoom: r2(this.zoom), name: this.getLocalName() }, false);
    }

    bringEveryoneHere() {
      const c = this._viewportCenterWorld();
      this.onSend({ t: 'wb:bring', page: this.activePage, cx: r1(c.x), cy: r1(c.y), zoom: r2(this.zoom), name: this.getLocalName() }, true);
      this._toast('Brought participants to your view.', 'ok');
    }

    jumpToPeer(peerId, follow = false) {
      const peer = this.remotePeers.get(peerId);
      if (!peer) return;
      if (peer.page !== this.activePage && peer.page >= 0 && peer.page < this.pages.length) {
        this._saveViewToPage();
        this.activePage = peer.page;
        this._loadViewFromPage();
      }
      const rect = this._getCanvasRect(true) || { width: 800, height: 600 };
      const targetX = typeof peer.tx === 'number' && (Date.now() - peer.lastCursorTs < PEER_CURSOR_TTL_MS) ? peer.tx : peer.vx;
      const targetY = typeof peer.ty === 'number' && (Date.now() - peer.lastCursorTs < PEER_CURSOR_TTL_MS) ? peer.ty : peer.vy;
      if (typeof targetX === 'number' && typeof targetY === 'number') {
        const z = clamp(peer.zoom || this.zoom, 0.25, 4.0);
        if (follow) this.zoom = z;
        this.panX = rect.width * 0.5 - targetX * this.zoom;
        this.panY = rect.height * 0.5 - targetY * this.zoom;
        this._updateZoomLabel();
        this.staticDirty = true;
        this.dirty = true;
      }
      if (follow) {
        this.followingPeerId = this.followingPeerId === peerId ? '' : peerId;
      }
      this._lastCollabRenderKey = '';
      this._updateCollabBar();
      this._updateFollowBanner();
      this._renderEdgeIndicators(true);
    }

    _stopFollowing() {
      if (!this.followingPeerId) return;
      this.followingPeerId = '';
      this._lastCollabRenderKey = '';
      this._updateCollabBar();
      this._updateFollowBanner();
    }

    _updateCollabBar() {
      if (!this.collabBar) return;
      const now = Date.now();
      const active = [];
      for (const [id, p] of this.remotePeers.entries()) {
        if (now - Math.max(p.lastCursorTs || 0, p.lastViewTs || 0) > PEER_VIEW_TTL_MS) {
          this.remotePeers.delete(id);
          if (this.followingPeerId === id) this.followingPeerId = '';
          continue;
        }
        active.push(p);
      }
      const key = `${this.followingPeerId}|${this.activePage}|${this.focusMode ? 1 : 0}|${active.map((p) => `${p.id}:${p.name}:${p.page}`).join(',')}`;
      if (key === this._lastCollabRenderKey) return;
      this._lastCollabRenderKey = key;

      if (!active.length || this.focusMode) {
        this.collabBar.classList.add('hidden');
        if (this.collabBar.firstChild) this.collabBar.innerHTML = '';
        this._updateFollowBanner();
        return;
      }
      this.collabBar.classList.remove('hidden');
      this.collabBar.innerHTML = '';
      for (const p of active) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `wb-collab-pill${this.followingPeerId === p.id ? ' following' : ''}`;
        pill.title = this.followingPeerId === p.id ? `Stop following ${p.name}` : `Jump to & follow ${p.name}`;
        const dot = document.createElement('span');
        dot.className = 'wb-collab-dot';
        dot.style.background = p.color;
        dot.textContent = (p.name || '?').trim().charAt(0).toUpperCase();
        const nm = document.createElement('span');
        const pageTag = p.page !== this.activePage ? ` · P${p.page + 1}` : '';
        nm.textContent = `${p.name || 'Peer'}${pageTag}`;
        pill.append(dot, nm);
        pill.addEventListener('click', () => this.jumpToPeer(p.id, true));
        this.collabBar.appendChild(pill);
      }
      const bring = document.createElement('button');
      bring.type = 'button';
      bring.className = 'wb-bring-btn';
      bring.textContent = 'Bring all';
      bring.title = 'Bring everyone to your current view';
      bring.addEventListener('click', () => this.bringEveryoneHere());
      this.collabBar.appendChild(bring);
      this._updateFollowBanner();
    }

    _updateFollowBanner() {
      if (!this.followBanner) return;
      const peer = this.followingPeerId ? this.remotePeers.get(this.followingPeerId) : null;
      if (!peer || this.focusMode) {
        if (!this.followBanner.classList.contains('hidden')) {
          this.followBanner.classList.add('hidden');
          this.followBanner.innerHTML = '';
        }
        return;
      }
      this.followBanner.classList.remove('hidden');
      this.followBanner.innerHTML = '';
      const txt = document.createElement('span');
      txt.textContent = `Following ${peer.name || 'Peer'}`;
      const stop = document.createElement('button');
      stop.type = 'button';
      stop.textContent = 'Stop';
      stop.addEventListener('click', () => this._stopFollowing());
      this.followBanner.append(txt, stop);
    }

    _renderEdgeIndicators(force = false) {
      if (!this.edgeLayer) return;
      if (this.focusMode || !this.remotePeers.size) {
        if (this._edgePills.size) {
          this.edgeLayer.innerHTML = '';
          this._edgePills.clear();
          this._edgeKey = '';
        }
        return;
      }
      const rect = this._getCanvasRect();
      if (!rect || rect.width < 40 || rect.height < 40) return;
      const now = Date.now();
      const w = rect.width, h = rect.height;
      const cx = w * 0.5, cy = h * 0.5;
      const padX = 56, padY = 58;

      const entries = [];
      let sig = `${Math.round(w)}x${Math.round(h)}|${this.activePage}`;
      for (const peer of this.remotePeers.values()) {
        if (now - Math.max(peer.lastCursorTs || 0, peer.lastViewTs || 0) > PEER_VIEW_TTL_MS) continue;
        const onOtherPage = peer.page !== this.activePage;
        const wx = (now - (peer.lastCursorTs || 0) < PEER_CURSOR_TTL_MS && typeof peer.x === 'number') ? peer.x : peer.vx;
        const wy = (now - (peer.lastCursorTs || 0) < PEER_CURSOR_TTL_MS && typeof peer.y === 'number') ? peer.y : peer.vy;
        if (!onOtherPage && (typeof wx !== 'number' || typeof wy !== 'number')) continue;

        const sx = (typeof wx === 'number' ? wx : 0) * this.zoom + this.panX;
        const sy = (typeof wy === 'number' ? wy : 0) * this.zoom + this.panY;
        const offScreen = onOtherPage || sx < 12 || sx > w - 12 || sy < 40 || sy > h - 18;
        if (!offScreen) continue;

        let ex = cx, ey = cy, arrow = '→';
        if (onOtherPage) {
          ex = w - 72;
          ey = Math.min(h - 68, 86);
          arrow = `P${peer.page + 1}`;
        } else {
          const dx = sx - cx;
          const dy = sy - cy;
          const maxRx = Math.max(20, cx - padX);
          const maxRy = Math.max(20, cy - padY);
          const tx = Math.abs(dx) > 0.01 ? maxRx / Math.abs(dx) : Infinity;
          const ty = Math.abs(dy) > 0.01 ? maxRy / Math.abs(dy) : Infinity;
          const t = Math.min(tx, ty);
          ex = clamp(cx + dx * t, padX, w - padX);
          ey = clamp(cy + dy * t, padY, h - padY);
          const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
          if (ang > -22.5 && ang <= 22.5) arrow = '→';
          else if (ang > 22.5 && ang <= 67.5) arrow = '↘';
          else if (ang > 67.5 && ang <= 112.5) arrow = '↓';
          else if (ang > 112.5 && ang <= 157.5) arrow = '↙';
          else if (ang > -67.5 && ang <= -22.5) arrow = '↗';
          else if (ang > -112.5 && ang <= -67.5) arrow = '↑';
          else if (ang > -157.5 && ang <= -112.5) arrow = '↖';
          else arrow = '←';
        }
        const rx = Math.round(ex), ry = Math.round(ey);
        const label = onOtherPage ? `${arrow} · ${peer.name || 'Peer'}` : `${arrow} ${peer.name || 'Peer'}`;
        entries.push({ id: peer.id, x: rx, y: ry, color: peer.color, label, name: peer.name || 'Peer' });
        sig += `|${peer.id}:${rx},${ry}:${label}`;
      }

      if (!force && sig === this._edgeKey) return;
      this._edgeKey = sig;

      const aliveIds = new Set();
      for (const e of entries) {
        aliveIds.add(e.id);
        let pill = this._edgePills.get(e.id);
        if (!pill) {
          pill = document.createElement('button');
          pill.type = 'button';
          pill.className = 'wb-edge-pill';
          const pid = e.id;
          pill.addEventListener('click', () => this.jumpToPeer(pid, false));
          this._edgePills.set(e.id, pill);
          this.edgeLayer.appendChild(pill);
        }
        const nextTransform = `translate3d(${e.x}px, ${e.y}px, 0) translate(-50%, -50%)`;
        if (pill.style.transform !== nextTransform) pill.style.transform = nextTransform;
        if (pill.style.background !== e.color) pill.style.background = e.color;
        if (pill.textContent !== e.label) pill.textContent = e.label;
        const nextTip = `Click to jump to ${e.name}`;
        if (pill.dataset.tip !== nextTip) {
          pill.dataset.tip = nextTip;
          pill.title = nextTip;
        }
      }
      for (const [id, pill] of this._edgePills.entries()) {
        if (!aliveIds.has(id)) {
          pill.remove();
          this._edgePills.delete(id);
        }
      }
    }

    /* ==================== MULTI-PAGE SLIDES ==================== */
    _saveViewToPage() {
      this.page.panX = this.panX;
      this.page.panY = this.panY;
      this.page.zoom = this.zoom;
    }

    _loadViewFromPage() {
      this.panX = this.page.panX || 0;
      this.panY = this.page.panY || 0;
      this.zoom = this.page.zoom || 1;
      this._updateZoomLabel();
      this.selectedIds.clear();
      this.staticDirty = true;
      this.dirty = true;
      this._syncToolbarUI();
    }

    switchPage(idx, broadcast = true) {
      if (idx < 0 || idx >= this.pages.length || idx === this.activePage) return;
      this._finishTextEditor();
      this._saveViewToPage();
      this.activePage = idx;
      if (broadcast) this._stopFollowing();
      this._loadViewFromPage();
      if (broadcast) {
        this.onSend({ t: 'wb:page', op: 'switch', index: idx }, true);
        this._broadcastView(true);
      }
      this._lastCollabRenderKey = '';
      this._updateCollabBar();
      this._renderEdgeIndicators();
    }

    addPage(broadcast = true) {
      this._finishTextEditor();
      this._saveViewToPage();
      const np = this._createPage();
      this.pages.push(np);
      this.activePage = this.pages.length - 1;
      if (broadcast) this._stopFollowing();
      this._loadViewFromPage();
      if (broadcast) {
        this.onSend({ t: 'wb:page', op: 'add', id: np.id, index: this.activePage }, true);
        this._broadcastView(true);
      }
      this._toast(`New page ${this.activePage + 1} / ${this.pages.length}`, 'ok');
    }

    duplicatePage(broadcast = true) {
      this._finishTextEditor();
      this._saveViewToPage();
      const copy = {
        id: uid(),
        items: this.page.items.map((it) => ({ ...cloneItem(it), id: uid() })),
        panX: this.panX,
        panY: this.panY,
        zoom: this.zoom,
        undoStack: [],
        redoStack: [],
      };
      this.pages.splice(this.activePage + 1, 0, copy);
      this.activePage += 1;
      if (broadcast) this._stopFollowing();
      this._loadViewFromPage();
      if (broadcast) {
        this.onSend({ t: 'wb:page', op: 'dup', id: copy.id, index: this.activePage, items: copy.items.filter((i) => i.type !== 'image') }, true);
        for (const it of copy.items) {
          if (it.type === 'image') this._sendImageChunked(this.activePage, it);
        }
        this._broadcastView(true);
      }
      this._toast(`Duplicated page ${this.activePage + 1} / ${this.pages.length}`, 'ok');
    }

    deletePage(broadcast = true) {
      if (this.pages.length <= 1) return;
      this._finishTextEditor();
      const idx = this.activePage;
      this.pages.splice(idx, 1);
      if (this.activePage >= this.pages.length) this.activePage = this.pages.length - 1;
      this._loadViewFromPage();
      if (broadcast) {
        this.onSend({ t: 'wb:page', op: 'del', index: idx }, true);
        this._broadcastView(true);
      }
      this._toast(`Deleted page (${this.activePage + 1} / ${this.pages.length})`);
    }

    /* ==================== COORDINATES & VIEW ==================== */
    screenToWorld(sx, sy) {
      return { x: (sx - this.panX) / this.zoom, y: (sy - this.panY) / this.zoom };
    }

    snapWorld(p) {
      if (!this.snapToGrid) return p;
      const step = 26;
      return { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step };
    }

    adjustZoom(factor, sx, sy) {
      this._stopFollowing();
      const rect = this.canvas.getBoundingClientRect();
      const cx = sx !== undefined ? sx : rect.width * 0.5;
      const cy = sy !== undefined ? sy : rect.height * 0.5;
      const wx = (cx - this.panX) / this.zoom;
      const wy = (cy - this.panY) / this.zoom;
      this.zoom = clamp(this.zoom * factor, 0.25, 5.0);
      this.panX = cx - wx * this.zoom;
      this.panY = cy - wy * this.zoom;
      this._updateZoomLabel();
      this.staticDirty = true;
      this.dirty = true;
      this._broadcastView();
    }

    resetView() {
      this._stopFollowing();
      this.zoom = 1; this.panX = 0; this.panY = 0;
      this._updateZoomLabel();
      this.staticDirty = true;
      this.dirty = true;
      this._broadcastView(true);
    }

    fitToContent() {
      this._stopFollowing();
      if (!this.items.length) return this.resetView();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const it of this.items) {
        const b = computeStrokeBounds(it);
        if (b.x0 < x0) x0 = b.x0;
        if (b.y0 < y0) y0 = b.y0;
        if (b.x1 > x1) x1 = b.x1;
        if (b.y1 > y1) y1 = b.y1;
      }
      if (!isFinite(x0)) return this.resetView();
      const rect = this.canvas.getBoundingClientRect();
      const cw = Math.max(40, x1 - x0), ch = Math.max(40, y1 - y0);
      const pad = 48;
      this.zoom = clamp(Math.min((rect.width - pad * 2) / cw, (rect.height - pad * 2) / ch), 0.25, 3.0);
      this.panX = rect.width * 0.5 - ((x0 + x1) * 0.5) * this.zoom;
      this.panY = rect.height * 0.5 - ((y0 + y1) * 0.5) * this.zoom;
      this._updateZoomLabel();
      this.staticDirty = true;
      this.dirty = true;
      this._broadcastView(true);
    }

    _updateZoomLabel() {
      this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
    }

    /* ==================== EVENTS ==================== */
    _bindEvents() {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.container);
      window.addEventListener('resize', this._onWinResize, { passive: true });

      this.canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
      this.canvas.addEventListener('pointermove', (e) => this._onPointerMove(e));
      this.canvas.addEventListener('pointerup', (e) => this._onPointerUp(e));
      this.canvas.addEventListener('pointercancel', (e) => this._onPointerUp(e));
      this.canvas.addEventListener('pointerleave', () => {
        this.cursorScreen = null;
        if (this._cursorHint) { this._cursorHint = ''; this._updateCanvasCursor(); }
        this.dirty = true;
      });
      this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      this.canvas.addEventListener('dblclick', (e) => this._onDblClick(e));
      this.canvas.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });

      this.container.addEventListener('dragover', (e) => e.preventDefault());
      this.container.addEventListener('drop', (e) => {
        e.preventDefault();
        const f = e.dataTransfer?.files?.[0];
        if (!f) return;
        if (f.name.toLowerCase().endsWith('.inkz')) this.openInkz(f);
        else if (f.type.startsWith('image/')) this._insertImageFile(f);
      });

      this.zoomOutBtn.addEventListener('click', () => this.adjustZoom(0.84));
      this.zoomInBtn.addEventListener('click', () => this.adjustZoom(1.19));
      this.zoomResetBtn.addEventListener('click', () => this.resetView());
      this.zoomFitBtn.addEventListener('click', () => this.fitToContent());

      this.prevPageBtn.addEventListener('click', () => this.switchPage(this.activePage - 1));
      this.nextPageBtn.addEventListener('click', () => this.switchPage(this.activePage + 1));
      this.addPageBtn.addEventListener('click', () => this.addPage());
      this.dupPageBtn.addEventListener('click', () => this.duplicatePage());
      this.delPageBtn.addEventListener('click', () => this.deletePage());

      document.addEventListener('keydown', this._onKeyDown);
      document.addEventListener('keyup', this._onKeyUp);
      document.addEventListener('paste', this._onPaste);
    }

    destroy() {
      this._destroyed = true;
      if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
      if (this._peerPruneTimer) { clearInterval(this._peerPruneTimer); this._peerPruneTimer = null; }
      if (this._resizeObserver) this._resizeObserver.disconnect();
      window.removeEventListener('resize', this._onWinResize);
      document.removeEventListener('keydown', this._onKeyDown);
      document.removeEventListener('keyup', this._onKeyUp);
      document.removeEventListener('paste', this._onPaste);
      this._edgePills.clear();
      this._finishTextEditor();
      this.container.innerHTML = '';
    }

    resize() {
      const rect = this.container.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.round(rect.width * this.dpr);
      const ph = Math.round(rect.height * this.dpr);
      if (this.canvas.width !== pw || this.canvas.height !== ph) {
        this.canvas.width = pw;
        this.canvas.height = ph;
        this.staticCanvas.width = pw;
        this.staticCanvas.height = ph;
        this.maskCanvas.width = pw;
        this.maskCanvas.height = ph;
      }
      this._canvasRect = this.canvas.getBoundingClientRect();
      this.staticDirty = true;
      this.dirty = true;
    }

    _localCoords(e, forceRect = false) {
      const r = this._getCanvasRect(forceRect) || { left: 0, top: 0 };
      return { sx: e.clientX - r.left, sy: e.clientY - r.top, rect: r };
    }

    _isPenEraserInput(e) {
      return (e.pointerType === 'pen' && (e.button === 5 || Boolean(e.buttons & 32)))
        || e.button === 2
        || Boolean(e.buttons & 2 && this.tool === 'pen');
    }

    _onPointerDown(e) {
      this._closePopovers();
      if (this.activeTextEditor) this._finishTextEditor();
      const { sx, sy } = this._localCoords(e, true);
      this.cursorScreen = { x: sx, y: sy };
      const w = this.screenToWorld(sx, sy);

      // Pan via middle click, Space+drag, or Pan tool
      if (e.button === 1 || this.spaceHeld || this.tool === 'pan') {
        this.isPanning = true;
        this.panStart = { sx, sy, px: this.panX, py: this.panY };
        this.canvas.setPointerCapture(e.pointerId);
        this.canvas.style.cursor = 'grabbing';
        return;
      }

      // Stylus barrel button / eraser tail / right-click -> instant vector erase!
      if (this._isPenEraserInput(e)) {
        this.tempEraser = true;
        this._beginErase(w);
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }

      if (e.button !== 0) return;
      this.canvas.setPointerCapture(e.pointerId);

      if (this.tool === 'eraser') {
        this._beginErase(w);
        return;
      }
      if (this.tool === 'laser') {
        this.isDrawing = true;
        const now = performance.now() / 1000;
        this.localLaser = [{ x: w.x, y: w.y, t: now }];
        this.onSend({ t: 'wb:laser', page: this.activePage, x: r1(w.x), y: r1(w.y), name: this.getLocalName() }, false);
        this.dirty = true;
        return;
      }
      if (this.tool === 'text') {
        this._openTextEditor(w.x, w.y, null, false);
        return;
      }
      if (this.tool === 'sticky') {
        const note = {
          id: uid(),
          type: 'sticky',
          x: r1(w.x - 100),
          y: r1(w.y - 60),
          w: 200,
          h: 130,
          text: '',
          font: this.textFont,
          size: 16,
          bg: this.stickyColor,
          color: '#181c24',
          dir: 'auto',
        };
        this._addItem(note);
        this._pushUndo({ op: 'add', items: [cloneItem(note)] });
        this.onSend({ t: 'wb:add', page: this.activePage, item: note }, true);
        this._openTextEditor(note.x, note.y, note, true);
        return;
      }
      if (this.tool === 'select') {
        this._beginSelectOrDrag(w);
        return;
      }
      if (this.tool === 'lasso') {
        if (this.selectedIds.size > 0 && this._pointInSelectionBox(w)) {
          this._startDragSelected(w);
        } else {
          this.selectedIds.clear();
          this.lassoPoly = [w];
          this.isDrawing = true;
        }
        this.dirty = true;
        return;
      }

      // Pen / Highlighter / Shapes
      const now = performance.now() / 1000;
      this.selectedIds.clear();
      this.isDrawing = true;
      this.filter.reset(w.x, w.y);
      this.smoothPressure = e.pressure > 0 ? e.pressure : 1;
      const rad = r2(this._computeRadius(this.tool, this.activeWidth, this.smoothPressure, e.pointerType));
      this.prevFilt = { x: w.x, y: w.y };
      this.prevMid = { x: w.x, y: w.y };
      this.prevRad = rad;
      this.latestRaw = { x: w.x, y: w.y };
      this.prevRawVel = { x: w.x, y: w.y };
      this.wetVel = { x: 0, y: 0 };
      this.wetDir = { x: 0, y: 0 };
      this.prevVelTs = now;
      this.lastSampleTs = now;
      this.rawCount = 1;
      const startPt = this._isShapeTool(this.tool) ? this.snapWorld(w) : w;
      this.shapeStart = startPt;
      this.draft = {
        id: uid(),
        type: this.tool,
        color: this.activeColor,
        width: this.activeWidth,
        dashed: this.dashedMode && this._isShapeTool(this.tool),
        pts: [[r1(startPt.x), r1(startPt.y), rad]],
      };
      this.dirty = true;
    }

    _onPointerMove(e) {
      const { sx, sy, rect } = this._localCoords(e);
      this.cursorScreen = { x: sx, y: sy };

      if (this.isPanning && this.panStart) {
        this._stopFollowing();
        this.panX = this.panStart.px + (sx - this.panStart.sx);
        this.panY = this.panStart.py + (sy - this.panStart.sy);
        this.staticDirty = true;
        this.dirty = true;
        this._broadcastView();
        return;
      }

      const hoverW = this.screenToWorld(sx, sy);
      if (!this.isDrawing && !this.isErasing) {
        this._updateSelectHoverCursor(hoverW);
      }

      const nowMs = performance.now();
      if (nowMs - this.lastCursorTxTs > 90) {
        this.lastCursorTxTs = nowMs;
        this.onSend({ t: 'wb:cursor', page: this.activePage, x: r1(hoverW.x), y: r1(hoverW.y), name: this.getLocalName() }, false);
      }

      if (this.spotlightMode || this.cursorStyle !== 'system') {
        this.dirty = true;
      }

      // Collect ALL coalesced high-frequency stylus events (200+ Hz tablets!)
      const events = (typeof e.getCoalescedEvents === 'function' && (this.isDrawing || this.isErasing))
        ? e.getCoalescedEvents()
        : [e];
      const list = events && events.length ? events : [e];

      for (const ev of list) {
        const lsx = ev.clientX - rect.left;
        const lsy = ev.clientY - rect.top;
        const w = this.screenToWorld(lsx, lsy);

        if (this.isErasing) {
          this._eraseAt(w);
          continue;
        }
        if (this.dragMode) {
          this._updateDrag(w);
          continue;
        }
        if (!this.isDrawing) continue;

        if (this.tool === 'laser') {
          const now = performance.now() / 1000;
          const last = this.localLaser[this.localLaser.length - 1];
          if (!last || (w.x - last.x) ** 2 + (w.y - last.y) ** 2 > (2.0 / this.zoom) ** 2) {
            this.localLaser.push({ x: w.x, y: w.y, t: now });
          }
          if (now - this.lastEphemeralTs > 0.032) {
            this.lastEphemeralTs = now;
            this.onSend({ t: 'wb:laser', page: this.activePage, x: r1(w.x), y: r1(w.y), name: this.getLocalName() }, false);
          }
          this.dirty = true;
          continue;
        }
        if (this.tool === 'lasso') {
          this.lassoPoly.push(w);
          this.dirty = true;
          continue;
        }
        if (!this.draft) continue;

        if (this.draft.type === 'pen' || this.draft.type === 'highlighter') {
          const now = performance.now() / 1000;
          let dt = now - this.lastSampleTs;
          if (dt <= 0.0001 || dt > 0.1) dt = 0.004;
          this.lastSampleTs = now;

          // Corner-safe velocity tracking for Wet-Ink Prediction
          const vdt = now - this.prevVelTs;
          if (vdt > 0.0005 && vdt < 0.08) {
            const dx = w.x - this.prevRawVel.x;
            const dy = w.y - this.prevRawVel.y;
            const dlen = Math.hypot(dx, dy);
            if (dlen > 0.3 / this.zoom) {
              const ivx = dx / vdt, ivy = dy / vdt;
              const ux = dx / dlen, uy = dy / dlen;
              const align = (this.wetDir.x ** 2 + this.wetDir.y ** 2 > 0.5)
                ? clamp(this.wetDir.x * ux + this.wetDir.y * uy, 0, 1)
                : 1;
              const damp = align * align;
              this.wetVel = { x: (this.wetVel.x * 0.55 + ivx * 0.45) * damp, y: (this.wetVel.y * 0.55 + ivy * 0.45) * damp };
              this.wetDir = { x: ux, y: uy };
              this.prevRawVel = { x: w.x, y: w.y };
              this.prevVelTs = now;
            }
          }
          this.latestRaw = { x: w.x, y: w.y };

          let pos = { x: w.x, y: w.y };
          if (this.smoothMode === 'smooth') pos = this.filter.filter(w.x, w.y, dt, 10.0, 0.12 * this.zoom, 3.0);
          else if (this.smoothMode === 'ultra') pos = this.filter.filter(w.x, w.y, dt, 4.0, 0.05 * this.zoom, 2.0);

          const pRaw = ev.pointerType === 'pen' ? (ev.pressure > 0 ? ev.pressure : 0.5) : 1.0;
          this.smoothPressure = this.smoothPressure * 0.6 + pRaw * 0.4;
          const rad = this._computeRadius(this.draft.type, this.draft.width, this.smoothPressure, ev.pointerType);

          const minDist = (this.smoothMode === 'raw' ? 0.5 : 1.1) / this.zoom;
          if ((pos.x - this.prevFilt.x) ** 2 + (pos.y - this.prevFilt.y) ** 2 < minDist * minDist) {
            this.prevRad = rad;
            continue;
          }

          if (this.rawCount === 1) {
            const mx = (this.prevFilt.x + pos.x) * 0.5;
            const my = (this.prevFilt.y + pos.y) * 0.5;
            this.draft.pts.push([r1(mx), r1(my), r2((this.prevRad + rad) * 0.5)]);
            this.prevMid = { x: mx, y: my };
          } else {
            const mx = (this.prevFilt.x + pos.x) * 0.5;
            const my = (this.prevFilt.y + pos.y) * 0.5;
            const segLen = Math.hypot(mx - this.prevMid.x, my - this.prevMid.y) * this.zoom;
            const steps = clamp(Math.floor(segLen / 4.0), 1, 6);
            const r0 = this.draft.pts[this.draft.pts.length - 1][2];
            const rEnd = (this.prevRad + rad) * 0.5;
            for (let k = 1; k <= steps; k++) {
              const t = k / steps;
              const it = 1 - t;
              const qx = this.prevMid.x * it * it + this.prevFilt.x * 2 * it * t + mx * t * t;
              const qy = this.prevMid.y * it * it + this.prevFilt.y * 2 * it * t + my * t * t;
              const rq = r0 + (rEnd - r0) * t;
              this.draft.pts.push([r1(qx), r1(qy), r2(rq)]);
            }
            this.prevMid = { x: mx, y: my };
          }
          this.prevFilt = pos;
          this.prevRad = rad;
          this.rawCount += 1;
        } else {
          const endPt = this.snapWorld(w);
          this.draft.pts = buildShapePoints(
            this.draft.type,
            this.shapeStart.x, this.shapeStart.y,
            endPt.x, endPt.y,
            this.draft.width,
            ev.shiftKey
          );
        }
      }

      if (this.draft) {
        const now = performance.now() / 1000;
        if (now - this.lastEphemeralTs > 0.065 && this.draft.pts.length < 320) {
          this.lastEphemeralTs = now;
          this.onSend({ t: 'wb:preview', page: this.activePage, item: this.draft }, false);
        }
        this.dirty = true;
      }
    }

    _onPointerUp(e) {
      if (this.isPanning) {
        this.isPanning = false;
        this.panStart = null;
        this._updateCanvasCursor();
        this._broadcastView(true);
        return;
      }
      if (this.isErasing) {
        this._endErase();
        this.tempEraser = false;
        return;
      }
      if (this.dragMode) {
        this._endDrag();
        const { sx, sy } = this._localCoords(e);
        this._updateSelectHoverCursor(this.screenToWorld(sx, sy));
        return;
      }
      if (!this.isDrawing) return;
      this.isDrawing = false;

      if (this.tool === 'laser') {
        this.dirty = true;
        return;
      }
      if (this.tool === 'lasso') {
        this._finishLasso();
        return;
      }
      if (!this.draft) return;

      if ((this.draft.type === 'pen' || this.draft.type === 'highlighter') && this.rawCount >= 2) {
        this.draft.pts.push([r1(this.latestRaw.x), r1(this.latestRaw.y), r2(this.prevRad)]);
      }
      const finalized = this.draft;
      this.draft = null;
      this._addItem(finalized);
      this._pushUndo({ op: 'add', items: [cloneItem(finalized)] });
      this._sendStrokeSafely(finalized);
      this.staticDirty = true;
      this.dirty = true;
    }

    _onDblClick(e) {
      const { sx, sy } = this._localCoords(e);
      const w = this.screenToWorld(sx, sy);
      for (let i = this.items.length - 1; i >= 0; i--) {
        const it = this.items[i];
        if (it.type === 'text' || it.type === 'sticky') {
          const b = computeStrokeBounds(it);
          if (w.x >= b.x0 && w.x <= b.x1 && w.y >= b.y0 && w.y <= b.y1) {
            this._openTextEditor(it.x, it.y, it, it.type === 'sticky');
            return;
          }
        }
      }
    }

    _onWheel(e) {
      e.preventDefault();
      const { sx, sy } = this._localCoords(e);
      if (e.ctrlKey || e.metaKey) {
        const delta = e.deltaY < 0 ? 1 : -1;
        this.setSizeIdx(this.pens[this.activePen].sizeIdx + delta);
        this._toast(`Pen size: ${SIZE_LABELS[this.pens[this.activePen].sizeIdx]}`);
        return;
      }
      this.adjustZoom(e.deltaY < 0 ? 1.12 : 0.89, sx, sy);
    }

    _isShapeTool(t) { return t === 'line' || t === 'arrow' || t === 'rect' || t === 'ellipse'; }

    /* ==================== KEYBOARD SHORTCUTS (LAYOUT-INDEPENDENT via e.code) & PASTE ==================== */
    _handleKeyDown(e) {
      if (this.container.classList.contains('hidden')) return;
      const ae = document.activeElement;
      if (ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) return;

      const code = e.code || '';
      if (code === 'Space' && !e.repeat) {
        this.spaceHeld = true;
        this._updateCanvasCursor();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && code === 'KeyD' && this.selectedIds.size > 0) {
        e.preventDefault(); this._duplicateSelection(); return;
      }
      if ((e.ctrlKey || e.metaKey) && code === 'KeyN') {
        e.preventDefault(); this.addPage(); return;
      }
      if ((e.ctrlKey || e.metaKey) && (code === 'Delete' || e.key === 'Delete')) {
        e.preventDefault(); this.clearWithConfirm(); return;
      }
      if ((code === 'Delete' || code === 'Backspace' || e.key === 'Delete' || e.key === 'Backspace') && this.selectedIds.size > 0) {
        e.preventDefault(); this._deleteSelected(); return;
      }
      if (code === 'Escape' || e.key === 'Escape') { this._closePopovers(); this.selectedIds.clear(); this._stopFollowing(); this.dirty = true; return; }
      if (code === 'Tab' || e.key === 'Tab') { e.preventDefault(); this.toggleFocusMode(); return; }
      if (code === 'PageUp' || e.key === 'PageUp') { e.preventDefault(); this.switchPage(this.activePage - 1); return; }
      if (code === 'PageDown' || e.key === 'PageDown') { e.preventDefault(); this.switchPage(this.activePage + 1); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3') this.selectPenSlot(Number(code.slice(5)) - 1, false);
      else if (code === 'KeyK') this._togglePopover('pen');
      else if (code === 'BracketLeft') this.setSizeIdx(this.pens[this.activePen].sizeIdx - 1);
      else if (code === 'BracketRight') this.setSizeIdx(this.pens[this.activePen].sizeIdx + 1);
      else if (code === 'KeyH') this.setTool('highlighter');
      else if (code === 'KeyL') this.setTool('line');
      else if (code === 'KeyA') this.setTool('arrow');
      else if (code === 'KeyR') this.setTool('rect');
      else if (code === 'KeyC') this.setTool('ellipse');
      else if (code === 'KeyD') { this.dashedMode = !this.dashedMode; this._syncToolbarUI(); }
      else if (code === 'KeyT') this.setTool('text');
      else if (code === 'KeyN') this.setTool('sticky');
      else if (code === 'KeyV') this.setTool('select');
      else if (code === 'KeyS') this.setTool('lasso');
      else if (code === 'KeyE') this.setTool('eraser');
      else if (code === 'KeyX') this.setTool('laser');
      else if (code === 'KeyB') this.toggleTheme(true);
      else if (code === 'KeyG') this.cycleGrid();
      else if (code === 'KeyP') { this.pressureEnabled = !this.pressureEnabled; this._syncMenuLabels(); this._updateStatusChip(); }
      else if (code === 'KeyQ') this.cycleSmooth();
      else if (code === 'KeyM') this.cycleCursor();
      else if (code === 'KeyF') this.fitToContent();
      else if (code === 'Digit0') this.resetView();
    }

    _handleKeyUp(e) {
      if (e.code === 'Space') {
        this.spaceHeld = false;
        this._updateCanvasCursor();
      }
    }

    _handlePaste(e) {
      if (this.container.classList.contains('hidden')) return;
      const ae = document.activeElement;
      if (ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) return;
      const items = e.clipboardData?.items || [];
      for (const ci of items) {
        if (ci.type.startsWith('image/')) {
          const f = ci.getAsFile();
          if (f) { this._insertImageFile(f); e.preventDefault(); return; }
        }
      }
      const txt = e.clipboardData?.getData('text/plain');
      if (txt && txt.trim()) {
        const rect = this.canvas.getBoundingClientRect();
        const center = this.screenToWorld(rect.width * 0.5 - 100, rect.height * 0.5 - 30);
        const item = {
          id: uid(), type: 'text', x: r1(center.x), y: r1(center.y), w: 280, h: 64,
          text: txt.trim().slice(0, 600), font: this.textFont, size: this.textSize,
          bold: this.textBold, italic: this.textItalic, underline: this.textUnderline,
          dir: this.textDir, color: this.theme === 'dark' ? CHALK_WHITE : INK_BLACK,
        };
        this._addItem(item);
        this._pushUndo({ op: 'add', items: [cloneItem(item)] });
        this.onSend({ t: 'wb:add', page: this.activePage, item }, true);
        this.staticDirty = true;
        this.dirty = true;
        this._toast('Pasted text box');
      }
    }

    _insertImageFile(file) {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const attempts = [
            { maxDim: 1280, q: 0.82 },
            { maxDim: 1024, q: 0.70 },
            { maxDim: 800, q: 0.58 },
          ];
          const off = document.createElement('canvas');
          let dataUrl = '';
          let tw = img.width, th = img.height;
          for (const step of attempts) {
            tw = img.width; th = img.height;
            if (tw > step.maxDim || th > step.maxDim) {
              const sc = step.maxDim / Math.max(tw, th);
              tw = Math.max(1, Math.round(tw * sc));
              th = Math.max(1, Math.round(th * sc));
            }
            off.width = tw; off.height = th;
            const octx = off.getContext('2d');
            octx.fillStyle = this.theme === 'dark' ? '#0f131a' : '#ffffff';
            octx.fillRect(0, 0, tw, th);
            octx.drawImage(img, 0, 0, tw, th);
            dataUrl = off.toDataURL('image/jpeg', step.q);
            if (dataUrl.length <= MAX_IMAGE_DATA_URL_BYTES) break;
          }
          const rect = this.canvas.getBoundingClientRect();
          const dispW = Math.min(480, img.width);
          const dispH = Math.max(32, Math.round(dispW * (img.height / Math.max(1, img.width))));
          const c = this.screenToWorld(rect.width * 0.5, rect.height * 0.5);
          const item = {
            id: uid(), type: 'image',
            x: r1(c.x - dispW * 0.5), y: r1(c.y - dispH * 0.5), w: dispW, h: dispH,
            dataUrl,
          };
          this._addItem(item);
          this._pushUndo({ op: 'add', items: [cloneItem(item)] });
          if (dataUrl.length <= MAX_IMAGE_DATA_URL_BYTES) {
            this._sendImageChunked(this.activePage, item);
            this._toast('Image shared with participants (E2EE).', 'ok');
          } else {
            this._toast('Image too large to sync; inserted locally.', 'err');
          }
          this.staticDirty = true;
          this.dirty = true;
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    }

    _sendImageChunked(pageIdx, item, dest = undefined) {
      if (!item || !item.dataUrl) return;
      const str = item.dataUrl;
      if (str.length <= MAX_DC_BYTES - 512) {
        this.onSend({ t: 'wb:add', page: pageIdx, item }, true, dest);
        return;
      }
      const chunkLen = MAX_DC_BYTES - 400;
      const chunks = [];
      for (let i = 0; i < str.length; i += chunkLen) chunks.push(str.slice(i, i + chunkLen));
      this.onSend({
        t: 'wb:img-start',
        page: pageIdx,
        id: item.id,
        x: item.x, y: item.y, w: item.w, h: item.h,
        total: chunks.length,
      }, true, dest);
      const sendBatch = (idx) => {
        const end = Math.min(chunks.length, idx + 3);
        for (let k = idx; k < end; k++) {
          this.onSend({ t: 'wb:img-chunk', page: pageIdx, id: item.id, i: k, d: chunks[k] }, true, dest);
        }
        if (end < chunks.length) setTimeout(() => sendBatch(end), 12);
        else this.onSend({ t: 'wb:img-end', page: pageIdx, id: item.id }, true, dest);
      };
      sendBatch(0);
    }

    /* ==================== ERASER (STROKE + PARTIAL SPLIT) ==================== */
    _beginErase(w) {
      this.isErasing = true;
      this.partialEraseBefore = null;
      this.partialEraseChanged = false;
      this.partialTouchedIds.clear();
      this._erasedThisDrag = [];
      this._eraseAt(w);
    }

    _eraseAt(w) {
      if (this.eraserMode === 'partial') {
        const hitR = ERASER_SIZES[this.eraserSizeIdx] / this.zoom;
        let changed = false;
        const removeIds = [];
        const addItems = [];
        const nextItems = [];
        for (const it of this.items) {
          if (!it.pts || !it.pts.length) { nextItems.push(it); continue; }
          const b = computeStrokeBounds(it);
          if (w.x < b.x0 - hitR || w.x > b.x1 + hitR || w.y < b.y0 - hitR || w.y > b.y1 + hitR) {
            nextItems.push(it); continue;
          }
          const res = splitStrokeByCircle(it, w.x, w.y, hitR);
          if (!res.hit) { nextItems.push(it); continue; }
          changed = true;
          if (!this.partialEraseChanged) {
            this.partialEraseBefore = this.items.map(cloneItem);
            this.partialEraseChanged = true;
          }
          removeIds.push(it.id);
          for (const frag of res.fragments) { nextItems.push(frag); addItems.push(frag); }
        }
        if (changed) {
          this.items = nextItems;
          this.onSend({ t: 'wb:replace', page: this.activePage, removeIds, addItems }, true);
          this.staticDirty = true;
          this.dirty = true;
        }
        return;
      }

      const hitR = 11 / this.zoom;
      const kept = [];
      let any = false;
      for (let i = this.items.length - 1; i >= 0; i--) {
        const it = this.items[i];
        const b = computeStrokeBounds(it);
        let hit = false;
        if (w.x >= b.x0 - hitR && w.x <= b.x1 + hitR && w.y >= b.y0 - hitR && w.y <= b.y1 + hitR) {
          if (it.pts && it.pts.length) {
            if (it.pts.length === 1) {
              hit = (w.x - it.pts[0][0]) ** 2 + (w.y - it.pts[0][1]) ** 2 <= (hitR + (it.pts[0][2] || 2)) ** 2;
            } else {
              for (let j = 1; j < it.pts.length; j++) {
                const a = it.pts[j - 1], c = it.pts[j];
                const rr = hitR + Math.max(a[2] || 2, c[2] || 2);
                if (distPointToSegSq(w.x, w.y, a[0], a[1], c[0], c[1]) <= rr * rr) { hit = true; break; }
              }
            }
          } else {
            hit = true; // inside text / sticky / image bounding box
          }
        }
        if (hit && !any) {
          any = true;
          this._erasedThisDrag.push(it);
          this.onSend({ t: 'wb:del', page: this.activePage, id: it.id }, true);
        } else {
          kept.push(it);
        }
      }
      if (any) {
        this.items = kept.reverse();
        this.staticDirty = true;
        this.dirty = true;
      }
    }

    _endErase() {
      this.isErasing = false;
      if (this.partialEraseChanged && this.partialEraseBefore) {
        this._pushUndo({ op: 'replaceAll', before: this.partialEraseBefore, after: this.items.map(cloneItem) });
        this.partialEraseBefore = null;
        this.partialEraseChanged = false;
      } else if (this._erasedThisDrag?.length) {
        this._pushUndo({ op: 'del', items: this._erasedThisDrag.map(cloneItem) });
        this._erasedThisDrag = [];
      }
    }

    /* ==================== SELECT, LASSO, MOVE & RESIZE ==================== */
    _pointInSelectionBox(w) {
      const b = this._selectionBounds();
      if (!b) return false;
      const pad = 6 / this.zoom;
      return w.x >= b.x0 - pad && w.x <= b.x1 + pad && w.y >= b.y0 - pad && w.y <= b.y1 + pad;
    }

    _selectionBounds() {
      if (!this.selectedIds.size) return null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const it of this.items) {
        if (!this.selectedIds.has(it.id)) continue;
        const b = computeStrokeBounds(it);
        if (b.x0 < x0) x0 = b.x0; if (b.y0 < y0) y0 = b.y0;
        if (b.x1 > x1) x1 = b.x1; if (b.y1 > y1) y1 = b.y1;
      }
      return isFinite(x0) ? { x0, y0, x1, y1 } : null;
    }

    _beginSelectOrDrag(w) {
      // Check resize handle of single selected object first
      if (this.selectedIds.size === 1) {
        const id = Array.from(this.selectedIds)[0];
        const obj = this.items.find((x) => x.id === id);
        if (obj && (obj.type === 'text' || obj.type === 'sticky' || obj.type === 'image')) {
          const b = computeStrokeBounds(obj);
          const hr = 12 / this.zoom;
          if (Math.abs(w.x - b.x1) <= hr && Math.abs(w.y - b.y1) <= hr) {
            this.dragMode = 'resize-obj';
            this.dragResizeTarget = obj;
            this.dragStartWorld = w;
            this.dragStartSnapshots = new Map([[obj.id, cloneItem(obj)]]);
            this.dragMoved = false;
            return;
          }
        }
      }
      if (this.selectedIds.size > 0 && this._pointInSelectionBox(w)) {
        this._startDragSelected(w);
        return;
      }
      // Hit-test topmost item
      for (let i = this.items.length - 1; i >= 0; i--) {
        const it = this.items[i];
        const b = computeStrokeBounds(it);
        const pad = 6 / this.zoom;
        if (w.x >= b.x0 - pad && w.x <= b.x1 + pad && w.y >= b.y0 - pad && w.y <= b.y1 + pad) {
          this.selectedIds = new Set([it.id]);
          this._startDragSelected(w);
          this.dirty = true;
          return;
        }
      }
      this.selectedIds.clear();
      this.rectSel = { x0: w.x, y0: w.y, x1: w.x, y1: w.y };
      this.dragMode = 'rect-sel';
      this.dirty = true;
    }

    _startDragSelected(w) {
      this.dragMode = 'move-sel';
      this.dragStartWorld = w;
      this.dragMoved = false;
      this.dragStartSnapshots = new Map();
      for (const it of this.items) {
        if (this.selectedIds.has(it.id)) this.dragStartSnapshots.set(it.id, cloneItem(it));
      }
    }

    _updateDrag(w) {
      if (this.dragMode === 'rect-sel' && this.rectSel) {
        this.rectSel.x1 = w.x; this.rectSel.y1 = w.y;
        this.dirty = true;
        return;
      }
      if (this.dragMode === 'resize-obj' && this.dragResizeTarget) {
        const orig = this.dragStartSnapshots.get(this.dragResizeTarget.id);
        this.dragResizeTarget.w = Math.max(80, r1(orig.w + (w.x - this.dragStartWorld.x)));
        this.dragResizeTarget.h = Math.max(48, r1(orig.h + (w.y - this.dragStartWorld.y)));
        this.dragMoved = true;
        this.staticDirty = true;
        this.dirty = true;
        return;
      }
      if (this.dragMode === 'move-sel') {
        const dx = w.x - this.dragStartWorld.x;
        const dy = w.y - this.dragStartWorld.y;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) this.dragMoved = true;
        for (const it of this.items) {
          const orig = this.dragStartSnapshots.get(it.id);
          if (!orig) continue;
          if (orig.pts) {
            it.pts = orig.pts.map((p) => [r1(p[0] + dx), r1(p[1] + dy), p[2]]);
          } else {
            it.x = r1(orig.x + dx);
            it.y = r1(orig.y + dy);
          }
        }
        this.staticDirty = true;
        this.dirty = true;
      }
    }

    _endDrag() {
      if (this.dragMode === 'rect-sel' && this.rectSel) {
        const rx0 = Math.min(this.rectSel.x0, this.rectSel.x1);
        const ry0 = Math.min(this.rectSel.y0, this.rectSel.y1);
        const rx1 = Math.max(this.rectSel.x0, this.rectSel.x1);
        const ry1 = Math.max(this.rectSel.y0, this.rectSel.y1);
        this.rectSel = null;
        this.selectedIds.clear();
        for (const it of this.items) {
          const b = computeStrokeBounds(it);
          if (b.x1 >= rx0 && b.x0 <= rx1 && b.y1 >= ry0 && b.y0 <= ry1) this.selectedIds.add(it.id);
        }
      } else if (this.dragMoved && (this.dragMode === 'move-sel' || this.dragMode === 'resize-obj')) {
        const before = Array.from(this.dragStartSnapshots.values());
        const after = this.items.filter((it) => this.dragStartSnapshots.has(it.id)).map(cloneItem);
        this._pushUndo({ op: 'modify', before, after });
        for (const it of after) {
          if (it.type === 'image') this.onSend({ t: 'wb:update', page: this.activePage, item: { ...it, dataUrl: undefined } }, true);
          else this.onSend({ t: 'wb:update', page: this.activePage, item: it }, true);
        }
      }
      this.dragMode = null;
      this.dragResizeTarget = null;
      this.dragStartSnapshots.clear();
      this.dirty = true;
    }

    _finishLasso() {
      if (this.lassoPoly.length >= 3) {
        this.selectedIds.clear();
        for (const it of this.items) {
          const b = computeStrokeBounds(it);
          const cx = (b.x0 + b.x1) * 0.5, cy = (b.y0 + b.y1) * 0.5;
          if (pointInPolygon(cx, cy, this.lassoPoly)) this.selectedIds.add(it.id);
        }
      }
      this.lassoPoly = [];
      this.dirty = true;
    }

    _duplicateSelection() {
      const added = [];
      for (const it of this.items) {
        if (!this.selectedIds.has(it.id)) continue;
        const copy = cloneItem(it);
        copy.id = uid();
        if (copy.pts) copy.pts = copy.pts.map((p) => [r1(p[0] + 18), r1(p[1] + 18), p[2]]);
        else { copy.x = r1(copy.x + 18); copy.y = r1(copy.y + 18); }
        added.push(copy);
      }
      if (!added.length) return;
      this.selectedIds = new Set(added.map((x) => x.id));
      for (const it of added) {
        this._addItem(it);
        if (it.type === 'image') this._sendImageChunked(this.activePage, it);
        else this.onSend({ t: 'wb:add', page: this.activePage, item: it }, true);
      }
      this._pushUndo({ op: 'add', items: added.map(cloneItem) });
      this.staticDirty = true;
      this.dirty = true;
    }

    _deleteSelected() {
      const removed = this.items.filter((it) => this.selectedIds.has(it.id));
      if (!removed.length) return;
      this.items = this.items.filter((it) => !this.selectedIds.has(it.id));
      for (const it of removed) this.onSend({ t: 'wb:del', page: this.activePage, id: it.id }, true);
      this._pushUndo({ op: 'del', items: removed.map(cloneItem) });
      this.selectedIds.clear();
      this.staticDirty = true;
      this.dirty = true;
    }

    /* ==================== INLINE RICH TEXT & STICKY EDITOR ==================== */
    _openTextEditor(wx, wy, existingItem, isSticky) {
      this._finishTextEditor();
      const sx = wx * this.zoom + this.panX;
      const sy = wy * this.zoom + this.panY;
      const ta = document.createElement(isSticky ? 'textarea' : 'input');
      if (!isSticky) ta.type = 'text';
      ta.className = `wb-text-input${isSticky ? ' wb-sticky-input' : ''}`;
      ta.dir = existingItem?.dir || this.textDir;
      ta.placeholder = isSticky ? 'Sticky note…' : 'Type text…';
      ta.value = existingItem?.text || '';
      ta.style.left = `${Math.max(8, sx)}px`;
      ta.style.top = `${Math.max(isSticky ? sy + 18 : 42, sy)}px`;
      ta.style.fontFamily = `${existingItem?.font || this.textFont}, system-ui, sans-serif`;
      ta.style.fontSize = `${Math.max(13, (existingItem?.size || (isSticky ? 15 : this.textSize)) * this.zoom)}px`;
      if (isSticky) {
        ta.style.width = `${Math.max(140, (existingItem?.w || 200) * this.zoom)}px`;
        ta.style.height = `${Math.max(80, ((existingItem?.h || 130) - 24) * this.zoom)}px`;
        ta.style.background = existingItem?.bg || this.stickyColor;
      }

      const bar = document.createElement('div');
      bar.className = 'wb-text-toolbar';
      bar.style.left = `${Math.max(8, sx)}px`;
      bar.style.top = `${Math.max(40, sy - 30)}px`;

      let state = {
        font: existingItem?.font || this.textFont,
        bold: Boolean(existingItem?.bold),
        italic: Boolean(existingItem?.italic),
        underline: Boolean(existingItem?.underline),
        dir: existingItem?.dir || this.textDir,
      };
      const fontSel = document.createElement('select');
      fontSel.className = 'wb-mini-select';
      for (const ff of FONT_FAMILIES) {
        const o = document.createElement('option');
        o.value = ff.id; o.textContent = ff.label;
        if (ff.id === state.font) o.selected = true;
        fontSel.appendChild(o);
      }
      fontSel.addEventListener('change', () => { state.font = fontSel.value; ta.style.fontFamily = `${state.font}, sans-serif`; });
      const mkTog = (lbl, key) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = `wb-mini-btn${state[key] ? ' active' : ''}`; b.textContent = lbl;
        b.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          state[key] = !state[key];
          b.classList.toggle('active', state[key]);
          ta.style.fontWeight = state.bold ? '700' : '400';
          ta.style.fontStyle = state.italic ? 'italic' : 'normal';
          ta.style.textDecoration = state.underline ? 'underline' : 'none';
        });
        return b;
      };
      const dirBtn = document.createElement('button');
      dirBtn.type = 'button'; dirBtn.className = 'wb-mini-btn'; dirBtn.textContent = state.dir.toUpperCase();
      dirBtn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        state.dir = state.dir === 'auto' ? 'rtl' : state.dir === 'rtl' ? 'ltr' : 'auto';
        dirBtn.textContent = state.dir.toUpperCase();
        ta.dir = state.dir;
      });
      bar.append(fontSel, mkTog('B', 'bold'), mkTog('I', 'italic'), mkTog('U', 'underline'), dirBtn);

      const commit = () => {
        if (!this.activeTextEditor) return;
        const val = ta.value.trim();
        bar.remove(); ta.remove();
        this.activeTextEditor = null;
        if (existingItem) {
          if (!val && !isSticky) {
            this.items = this.items.filter((x) => x.id !== existingItem.id);
            this.onSend({ t: 'wb:del', page: this.activePage, id: existingItem.id }, true);
          } else {
            const before = cloneItem(existingItem);
            existingItem.text = val;
            existingItem.font = state.font;
            existingItem.bold = state.bold;
            existingItem.italic = state.italic;
            existingItem.underline = state.underline;
            existingItem.dir = state.dir;
            this._pushUndo({ op: 'modify', before: [before], after: [cloneItem(existingItem)] });
            this.onSend({ t: 'wb:update', page: this.activePage, item: existingItem }, true);
          }
        } else if (val) {
          const item = {
            id: uid(),
            type: 'text',
            x: r1(wx), y: r1(wy),
            w: Math.max(120, r1(val.length * this.textSize * 0.62)),
            h: r1(this.textSize * 1.6),
            text: val,
            font: state.font,
            size: this.textSize,
            bold: state.bold,
            italic: state.italic,
            underline: state.underline,
            dir: state.dir,
            color: this.pens[this.activePen].color,
          };
          this._addItem(item);
          this._pushUndo({ op: 'add', items: [cloneItem(item)] });
          this.onSend({ t: 'wb:add', page: this.activePage, item }, true);
        }
        this.staticDirty = true;
        this.dirty = true;
      };

      ta.addEventListener('keydown', (ev) => {
        if (!isSticky && ev.key === 'Enter') { ev.preventDefault(); commit(); }
        else if (isSticky && ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); commit(); }
        else if (ev.key === 'Escape') { ev.preventDefault(); bar.remove(); ta.remove(); this.activeTextEditor = null; }
      });

      this.container.append(bar, ta);
      this.activeTextEditor = { ta, bar, commit };
      setTimeout(() => ta.focus(), 10);
    }

    _finishTextEditor() {
      if (this.activeTextEditor) this.activeTextEditor.commit();
    }

    /* ==================== ITEMS, UNDO/REDO & SYNC ==================== */
    _addItem(item) {
      if (this.items.some((x) => x.id === item.id)) return;
      this.items.push(item);
      this.remotePreviews.clear();
    }

    _pushUndo(act) {
      this.undoStack.push(act);
      if (this.undoStack.length > 80) this.undoStack.shift();
      this.redoStack.length = 0;
    }

    undo() {
      this._finishTextEditor();
      const act = this.undoStack.pop();
      if (!act) return;
      if (act.op === 'add') {
        const ids = new Set(act.items.map((x) => x.id));
        this.items = this.items.filter((x) => !ids.has(x.id));
        for (const it of act.items) this.onSend({ t: 'wb:del', page: this.activePage, id: it.id }, true);
      } else if (act.op === 'del') {
        for (const it of act.items) {
          this._addItem(cloneItem(it));
          if (it.type === 'image') this._sendImageChunked(this.activePage, it);
          else this.onSend({ t: 'wb:add', page: this.activePage, item: it }, true);
        }
      } else if (act.op === 'clear') {
        this.items = act.items.map(cloneItem);
        this.sendSnapshotTo(undefined);
      } else if (act.op === 'modify') {
        for (const b of act.before) {
          const idx = this.items.findIndex((x) => x.id === b.id);
          if (idx >= 0) this.items[idx] = cloneItem(b);
          if (b.type === 'image') {
            this.onSend({ t: 'wb:update', page: this.activePage, item: { ...b, dataUrl: undefined } }, true);
          } else {
            this.onSend({ t: 'wb:update', page: this.activePage, item: b }, true);
          }
        }
      } else if (act.op === 'replaceAll') {
        this.items = act.before.map(cloneItem);
        this.onSend({ t: 'wb:replace', page: this.activePage, removeIds: act.after.map((x) => x.id), addItems: act.before }, true);
      }
      this.redoStack.push(act);
      this.staticDirty = true;
      this.dirty = true;
    }

    redo() {
      this._finishTextEditor();
      const act = this.redoStack.pop();
      if (!act) return;
      if (act.op === 'add') {
        for (const it of act.items) {
          this._addItem(cloneItem(it));
          if (it.type === 'image') this._sendImageChunked(this.activePage, it);
          else this.onSend({ t: 'wb:add', page: this.activePage, item: it }, true);
        }
      } else if (act.op === 'del') {
        const ids = new Set(act.items.map((x) => x.id));
        this.items = this.items.filter((x) => !ids.has(x.id));
        for (const it of act.items) this.onSend({ t: 'wb:del', page: this.activePage, id: it.id }, true);
      } else if (act.op === 'clear') {
        this.items = [];
        this.onSend({ t: 'wb:clear', page: this.activePage }, true);
      } else if (act.op === 'modify') {
        for (const a of act.after) {
          const idx = this.items.findIndex((x) => x.id === a.id);
          if (idx >= 0) this.items[idx] = cloneItem(a);
          if (a.type === 'image') {
            this.onSend({ t: 'wb:update', page: this.activePage, item: { ...a, dataUrl: undefined } }, true);
          } else {
            this.onSend({ t: 'wb:update', page: this.activePage, item: a }, true);
          }
        }
      } else if (act.op === 'replaceAll') {
        this.items = act.after.map(cloneItem);
        this.onSend({ t: 'wb:replace', page: this.activePage, removeIds: act.before.map((x) => x.id), addItems: act.after }, true);
      }
      this.undoStack.push(act);
      this.staticDirty = true;
      this.dirty = true;
    }

    async clearWithConfirm() {
      if (!this.items.length || this._confirmOpen) return;
      this._confirmOpen = true;
      let ok = false;
      try {
        ok = await global.SezarConfirm({
          title: 'Clear Whiteboard',
          message: 'Clear this page for all participants?',
          okText: 'Clear Page',
          cancelText: 'Cancel',
          danger: true,
        });
      } finally {
        this._confirmOpen = false;
      }
      if (!ok || !this.items.length) return;
      const before = this.items.map(cloneItem);
      this.items = [];
      this.selectedIds.clear();
      this._pushUndo({ op: 'clear', items: before });
      this.onSend({ t: 'wb:clear', page: this.activePage }, true);
      this.staticDirty = true;
      this.dirty = true;
    }

    _sendStrokeSafely(item) {
      const json = JSON.stringify({ t: 'wb:add', page: this.activePage, item });
      if (json.length <= MAX_DC_BYTES || !item.pts || item.pts.length <= 2) {
        this.onSend({ t: 'wb:add', page: this.activePage, item }, true);
        return;
      }
      // Decimate gently only if a massive stroke exceeds safe SCTP frame size
      const stride = Math.ceil(json.length / MAX_DC_BYTES);
      const compactPts = item.pts.filter((_, i) => i === 0 || i === item.pts.length - 1 || i % stride === 0);
      this.onSend({ t: 'wb:add', page: this.activePage, item: { ...item, pts: compactPts } }, true);
    }

    getSnapshot() { return this.items; }
    hasContent() { return this.pages.some((p) => p.items.length > 0) || this.pages.length > 1; }

    sendSnapshotTo(targetId) {
      if (!this.hasContent()) return;
      const dest = targetId ? [targetId] : undefined;
      this.onSend({
        t: 'wb:meta',
        theme: this.theme,
        grid: this.grid,
        pageCount: this.pages.length,
        pageIds: this.pages.map((p) => p.id),
        activePage: this.activePage,
      }, true, dest);
      this.pages.forEach((pg, pi) => {
        if (!pg.items.length) return;
        let batch = [];
        let bytes = 0;
        const images = [];
        for (const it of pg.items) {
          if (it.type === 'image' && it.dataUrl) {
            images.push(it);
            continue;
          }
          const s = JSON.stringify(it).length;
          if (batch.length && bytes + s > MAX_DC_BYTES) {
            this.onSend({ t: 'wb:snapshot', page: pi, items: batch }, true, dest);
            batch = []; bytes = 0;
          }
          batch.push(it);
          bytes += s;
        }
        if (batch.length) this.onSend({ t: 'wb:snapshot', page: pi, items: batch }, true, dest);
        for (const imgItem of images) this._sendImageChunked(pi, imgItem, dest);
      });
    }

    _upsertRemotePeer(senderId, name) {
      const id = senderId || 'peer';
      let p = this.remotePeers.get(id);
      if (!p) {
        p = {
          id, name: name || 'Peer', color: peerColorFor(id), page: this.activePage,
          x: undefined, y: undefined, tx: undefined, ty: undefined,
          vx: undefined, vy: undefined, zoom: 1, lastCursorTs: 0, lastViewTs: 0,
        };
        this.remotePeers.set(id, p);
      } else if (name) {
        p.name = name;
      }
      this._ensurePeerPruneTimer();
      return p;
    }

    handleMessage(msg, senderId) {
      if (!msg || typeof msg.t !== 'string') return;
      const pi = typeof msg.page === 'number' && msg.page >= 0 ? msg.page : this.activePage;
      const ensurePage = (idx) => {
        while (this.pages.length <= idx) this.pages.push(this._createPage());
        return this.pages[idx];
      };

      switch (msg.t) {
        case 'wb:add':
          if (msg.item && msg.item.id) {
            const pg = ensurePage(pi);
            if (!pg.items.some((x) => x.id === msg.item.id)) {
              pg.items.push(msg.item);
              this.remotePreviews.delete(senderId);
              if (pi === this.activePage) { this.staticDirty = true; this.dirty = true; }
            }
            this._syncToolbarUI();
          }
          break;
        case 'wb:img-start':
          if (msg.id && typeof msg.total === 'number' && msg.total > 0 && msg.total <= 40) {
            this.incomingImages.set(msg.id, {
              page: pi, x: msg.x || 0, y: msg.y || 0, w: msg.w || 320, h: msg.h || 200,
              total: msg.total, chunks: new Array(msg.total), received: 0,
            });
          }
          break;
        case 'wb:img-chunk': {
          const rec = msg.id ? this.incomingImages.get(msg.id) : null;
          if (rec && typeof msg.i === 'number' && msg.i >= 0 && msg.i < rec.total && typeof msg.d === 'string') {
            if (rec.chunks[msg.i] === undefined) rec.received += 1;
            rec.chunks[msg.i] = msg.d;
          }
          break;
        }
        case 'wb:img-end': {
          const rec = msg.id ? this.incomingImages.get(msg.id) : null;
          if (rec) {
            this.incomingImages.delete(msg.id);
            if (rec.received === rec.total) {
              const dataUrl = rec.chunks.join('');
              if (dataUrl.startsWith('data:image/')) {
                const pg = ensurePage(rec.page);
                if (!pg.items.some((x) => x.id === msg.id)) {
                  pg.items.push({ id: msg.id, type: 'image', x: rec.x, y: rec.y, w: rec.w, h: rec.h, dataUrl });
                  if (rec.page === this.activePage) { this.staticDirty = true; this.dirty = true; }
                }
              }
            }
          }
          break;
        }
        case 'wb:del':
          if (typeof msg.id === 'string') {
            const pg = ensurePage(pi);
            pg.items = pg.items.filter((x) => x.id !== msg.id);
            if (pi === this.activePage) { this.staticDirty = true; this.dirty = true; }
          }
          break;
        case 'wb:replace': {
          const pg = ensurePage(pi);
          const rem = new Set(Array.isArray(msg.removeIds) ? msg.removeIds : []);
          pg.items = pg.items.filter((x) => !rem.has(x.id));
          for (const it of msg.addItems || []) {
            if (it && it.id && !pg.items.some((x) => x.id === it.id)) pg.items.push(it);
          }
          if (pi === this.activePage) { this.staticDirty = true; this.dirty = true; }
          break;
        }
        case 'wb:update':
          if (msg.item && msg.item.id) {
            const pg = ensurePage(pi);
            const idx = pg.items.findIndex((x) => x.id === msg.item.id);
            if (idx >= 0) {
              // Preserve existing image dataUrl when receiving position/size-only updates
              const merged = (pg.items[idx].type === 'image' && !msg.item.dataUrl && pg.items[idx].dataUrl)
                ? { ...pg.items[idx], ...msg.item, dataUrl: pg.items[idx].dataUrl }
                : msg.item;
              pg.items[idx] = merged;
            } else if (msg.item.type !== 'image' || msg.item.dataUrl) {
              pg.items.push(msg.item);
            }
            if (pi === this.activePage) { this.staticDirty = true; this.dirty = true; }
          }
          break;
        case 'wb:preview':
          if (msg.item && msg.item.id && pi === this.activePage) {
            this.remotePreviews.set(senderId || msg.item.id, msg.item);
            this.dirty = true;
          }
          break;
        case 'wb:cursor':
          if (typeof msg.x === 'number' && typeof msg.y === 'number') {
            const peer = this._upsertRemotePeer(senderId, msg.name);
            peer.page = pi;
            peer.tx = msg.x; peer.ty = msg.y;
            if (typeof peer.x !== 'number') { peer.x = msg.x; peer.y = msg.y; }
            peer.lastCursorTs = Date.now();
            this._updateCollabBar();
            this.dirty = true;
          }
          break;
        case 'wb:view':
          if (typeof msg.cx === 'number' && typeof msg.cy === 'number') {
            const peer = this._upsertRemotePeer(senderId, msg.name);
            peer.page = pi;
            peer.vx = msg.cx; peer.vy = msg.cy;
            peer.zoom = clamp(Number(msg.zoom) || 1, 0.25, 5.0);
            peer.lastViewTs = Date.now();
            if (this.followingPeerId === peer.id) {
              if (peer.page !== this.activePage && peer.page >= 0 && peer.page < this.pages.length) {
                this._saveViewToPage();
                this.activePage = peer.page;
                this._loadViewFromPage();
              }
              const rect = this.canvas.getBoundingClientRect();
              this.zoom = peer.zoom;
              this.panX = rect.width * 0.5 - peer.vx * this.zoom;
              this.panY = rect.height * 0.5 - peer.vy * this.zoom;
              this._updateZoomLabel();
              this.staticDirty = true;
            }
            this._updateCollabBar();
            this.dirty = true;
          }
          break;
        case 'wb:bring':
          if (typeof msg.cx === 'number' && typeof msg.cy === 'number') {
            const peer = this._upsertRemotePeer(senderId, msg.name);
            peer.page = pi;
            peer.vx = msg.cx; peer.vy = msg.cy;
            peer.zoom = clamp(Number(msg.zoom) || 1, 0.25, 5.0);
            peer.lastViewTs = Date.now();
            if (pi !== this.activePage && pi >= 0 && pi < this.pages.length) {
              this._saveViewToPage();
              this.activePage = pi;
              this._loadViewFromPage();
            }
            const rect = this.canvas.getBoundingClientRect();
            this.zoom = peer.zoom;
            this.panX = rect.width * 0.5 - msg.cx * this.zoom;
            this.panY = rect.height * 0.5 - msg.cy * this.zoom;
            this._updateZoomLabel();
            this.staticDirty = true;
            this.dirty = true;
            this._toast(`Jumped to ${msg.name || 'presenter'}'s view`);
            this._updateCollabBar();
          }
          break;
        case 'wb:laser':
          if (typeof msg.x === 'number' && typeof msg.y === 'number' && pi === this.activePage) {
            const key = senderId || 'peer';
            const now = performance.now() / 1000;
            let trail = this.remoteLasers.get(key);
            if (!trail) { trail = { name: msg.name || '', pts: [] }; this.remoteLasers.set(key, trail); }
            trail.name = msg.name || trail.name;
            const prev = trail.pts[trail.pts.length - 1];
            if (prev && now - prev.t < 0.25) {
              const dist = Math.hypot(msg.x - prev.x, msg.y - prev.y);
              const steps = clamp(Math.floor(dist / 16), 0, 4);
              for (let s = 1; s < steps; s++) {
                const f = s / steps;
                trail.pts.push({
                  x: prev.x + (msg.x - prev.x) * f,
                  y: prev.y + (msg.y - prev.y) * f,
                  t: prev.t + (now - prev.t) * f,
                });
              }
            }
            trail.pts.push({ x: msg.x, y: msg.y, t: now });
            this.dirty = true;
          }
          break;
        case 'wb:clear': {
          const pg = ensurePage(pi);
          pg.items = [];
          pg.undoStack.length = 0;
          pg.redoStack.length = 0;
          this.remotePreviews.clear();
          if (pi === this.activePage) { this.staticDirty = true; this.dirty = true; }
          this._toast('Whiteboard page cleared.');
          break;
        }
        case 'wb:theme':
          if ((msg.theme === 'dark' || msg.theme === 'light') && msg.theme !== this.theme) {
            const wasDark = this.theme === 'dark';
            this.theme = msg.theme;
            this._smartInvertColors(wasDark);
            this.staticDirty = true;
            this.dirty = true;
            this._syncToolbarUI();
          }
          break;
        case 'wb:page':
          if (msg.op === 'add') {
            if (!msg.id || !this.pages.some((p) => p.id === msg.id)) {
              this.pages.push({ ...this._createPage(), id: msg.id || uid() });
            }
            this._syncToolbarUI();
          } else if (msg.op === 'dup' && typeof msg.index === 'number') {
            if (!msg.id || !this.pages.some((p) => p.id === msg.id)) {
              this.pages.splice(msg.index, 0, {
                ...this._createPage(),
                id: msg.id || uid(),
                items: Array.isArray(msg.items) ? msg.items : [],
              });
            }
            this._syncToolbarUI();
          } else if (msg.op === 'del' && typeof msg.index === 'number' && this.pages.length > 1) {
            this.pages.splice(msg.index, 1);
            if (this.activePage >= this.pages.length) this.activePage = this.pages.length - 1;
            this._loadViewFromPage();
          } else if (msg.op === 'switch' && typeof msg.index === 'number' && msg.index >= 0 && msg.index < this.pages.length) {
            this._saveViewToPage();
            this.activePage = msg.index;
            this._loadViewFromPage();
          }
          break;
        case 'wb:meta':
          if (msg.theme === 'dark' || msg.theme === 'light') this.theme = msg.theme;
          if (GRID_MODES.includes(msg.grid)) this.grid = msg.grid;
          if (Array.isArray(msg.pageIds)) {
            while (this.pages.length < msg.pageIds.length) this.pages.push(this._createPage());
            msg.pageIds.forEach((pid, i) => { if (pid) this.pages[i].id = pid; });
          }
          this._syncToolbarUI();
          this.staticDirty = true;
          this.dirty = true;
          break;
        case 'wb:snapshot':
          if (Array.isArray(msg.items)) {
            const pg = ensurePage(pi);
            let added = 0;
            for (const it of msg.items) {
              if (it && it.id && !pg.items.some((x) => x.id === it.id)) {
                pg.items.push(it);
                added += 1;
              }
            }
            if (added && pi === this.activePage) { this.staticDirty = true; this.dirty = true; }
            this._syncToolbarUI();
          }
          break;
        default:
          break;
      }
    }

    /* ==================== EXPORT PNG (2.5x HIGH-RES VECTOR) / SVG / NATIVE .INKZ ==================== */
    exportPng() {
      const rect = this.canvas.getBoundingClientRect();
      let wx0 = 0, wy0 = 0, worldW = Math.max(800, rect.width || 800), worldH = Math.max(500, rect.height || 500);
      if (this.items.length) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const it of this.items) {
          const b = computeStrokeBounds(it);
          if (b.x0 < x0) x0 = b.x0; if (b.y0 < y0) y0 = b.y0;
          if (b.x1 > x1) x1 = b.x1; if (b.y1 > y1) y1 = b.y1;
        }
        if (isFinite(x0)) {
          const pad = 48;
          wx0 = x0 - pad; wy0 = y0 - pad;
          worldW = Math.max(640, x1 - x0 + pad * 2);
          worldH = Math.max(400, y1 - y0 + pad * 2);
          // Also include the visible screen if user drew inside it nicely
          const vW = rect.width / this.zoom, vH = rect.height / this.zoom;
          if (worldW < vW && worldH < vH) {
            const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;
            worldW = Math.max(worldW, Math.min(vW, 1280));
            worldH = Math.max(worldH, Math.min(vH, 720));
            wx0 = cx - worldW * 0.5;
            wy0 = cy - worldH * 0.5;
          }
        }
      } else {
        wx0 = -this.panX / this.zoom;
        wy0 = -this.panY / this.zoom;
        worldW = Math.max(960, rect.width / this.zoom);
        worldH = Math.max(540, rect.height / this.zoom);
      }

      // Render crisp vectors at 2.5x scale (capped at 4096px max edge for memory safety)
      const maxEdge = 4096;
      const scale = clamp(Math.min(2.5, maxEdge / Math.max(worldW, worldH)), 1.0, 3.0);
      const pw = Math.round(worldW * scale);
      const ph = Math.round(worldH * scale);

      const out = document.createElement('canvas');
      out.width = pw;
      out.height = ph;
      const ctx = out.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // Background
      ctx.fillStyle = this.theme === 'dark' ? '#0f131a' : '#f8fafc';
      ctx.fillRect(0, 0, pw, ph);

      // Subtle high-DPI grid
      const step = 26;
      if (this.grid !== 'none') {
        const startX = Math.floor(wx0 / step) * step;
        const startY = Math.floor(wy0 / step) * step;
        ctx.save();
        ctx.setTransform(scale, 0, 0, scale, -wx0 * scale, -wy0 * scale);
        if (this.grid === 'dots') {
          ctx.fillStyle = this.theme === 'dark' ? 'rgba(148,163,184,0.20)' : 'rgba(100,116,139,0.22)';
          for (let gx = startX; gx < wx0 + worldW; gx += step) {
            for (let gy = startY; gy < wy0 + worldH; gy += step) ctx.fillRect(gx - 0.7, gy - 0.7, 1.4, 1.4);
          }
        } else {
          ctx.strokeStyle = this.theme === 'dark' ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.14)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          for (let gx = startX; gx < wx0 + worldW; gx += step) { ctx.moveTo(gx, wy0); ctx.lineTo(gx, wy0 + worldH); }
          for (let gy = startY; gy < wy0 + worldH; gy += step) { ctx.moveTo(wx0, gy); ctx.lineTo(wx0 + worldW, gy); }
          ctx.stroke();
        }
        ctx.restore();
      }

      const hiMask = document.createElement('canvas');
      hiMask.width = pw; hiMask.height = ph;
      const hmctx = hiMask.getContext('2d');

      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, -wx0 * scale, -wy0 * scale);
      for (const it of this.items) { if (it.type === 'image') this._drawImage(ctx, it); }
      for (const it of this.items) {
        if (it.type !== 'highlighter' || !it.pts?.length) continue;
        hmctx.save();
        hmctx.setTransform(1, 0, 0, 1, 0, 0);
        hmctx.clearRect(0, 0, pw, ph);
        hmctx.setTransform(scale, 0, 0, scale, -wx0 * scale, -wy0 * scale);
        hmctx.strokeStyle = it.color; hmctx.fillStyle = it.color;
        hmctx.lineCap = 'round'; hmctx.lineJoin = 'round';
        const hw = (it.width || 7) * 3.5;
        hmctx.lineWidth = hw;
        if (it.pts.length === 1) {
          hmctx.beginPath(); hmctx.arc(it.pts[0][0], it.pts[0][1], hw * 0.5, 0, Math.PI * 2); hmctx.fill();
        } else {
          hmctx.beginPath(); hmctx.moveTo(it.pts[0][0], it.pts[0][1]);
          for (let i = 1; i < it.pts.length; i++) hmctx.lineTo(it.pts[i][0], it.pts[i][1]);
          hmctx.stroke();
        }
        hmctx.restore();
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 0.34;
        ctx.drawImage(hiMask, 0, 0);
        ctx.restore();
      }
      ctx.setTransform(scale, 0, 0, scale, -wx0 * scale, -wy0 * scale);
      for (const it of this.items) { if (it.pts && it.type !== 'highlighter') this._drawStroke(ctx, it); }
      for (const it of this.items) { if (it.type === 'sticky') this._drawSticky(ctx, it); }
      for (const it of this.items) { if (it.type === 'text') this._drawText(ctx, it); }
      ctx.restore();

      const a = document.createElement('a');
      a.href = out.toDataURL('image/png');
      a.download = `sezar-inkzero-${pw}x${ph}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
      a.click();
      this._toast(`Exported high-res PNG (${pw}×${ph}).`, 'ok');
    }

    exportSvg() {
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(800, Math.round(rect.width)), h = Math.max(600, Math.round(rect.height));
      const bg = this.theme === 'dark' ? '#0f131a' : '#f8fafc';
      const els = [`<rect width="${w}" height="${h}" fill="${bg}"/>`];
      for (const it of this.items) {
        if (it.pts && it.pts.length) {
          const sx = (x) => r1(x * this.zoom + this.panX);
          const sy = (y) => r1(y * this.zoom + this.panY);
          const d = it.pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p[0])} ${sy(p[1])}`).join(' ');
          const op = it.type === 'highlighter' ? ' opacity="0.34"' : '';
          const dash = it.dashed ? ' stroke-dasharray="10 7"' : '';
          els.push(`<path d="${d}" fill="none" stroke="${it.color}" stroke-width="${r2((it.width || 2.6) * this.zoom)}" stroke-linecap="round" stroke-linejoin="round"${op}${dash}/>`);
        } else if (it.type === 'text') {
          const dirAttr = it.dir && it.dir !== 'auto' ? ` direction="${it.dir}"` : '';
          els.push(`<text x="${r1(it.x * this.zoom + this.panX)}" y="${r1((it.y + (it.size || 22)) * this.zoom + this.panY)}" fill="${it.color}" font-family="${escapeXml(it.font || 'Vazirmatn')}, sans-serif" font-size="${r1((it.size || 22) * this.zoom)}"${dirAttr}>${escapeXml(it.text)}</text>`);
        } else if (it.type === 'sticky') {
          const x = r1(it.x * this.zoom + this.panX), y = r1(it.y * this.zoom + this.panY);
          els.push(`<rect x="${x}" y="${y}" width="${r1(it.w * this.zoom)}" height="${r1(it.h * this.zoom)}" rx="8" fill="${it.bg || '#fef08a'}"/>`);
          els.push(`<text x="${x + 10}" y="${y + 40}" fill="#181c24" font-family="Vazirmatn, sans-serif" font-size="${r1(15 * this.zoom)}">${escapeXml(it.text)}</text>`);
        }
      }
      const svg = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${els.join('')}</svg>`;
      const blob = new Blob([svg], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'sezar-inkzero.svg'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this._toast('Exported SVG.', 'ok');
    }

    saveInkz() {
      this._saveViewToPage();
      const buf = encodeInkzBinary(this.theme, this.grid, this.pages, this.activePage);
      const blob = new Blob([buf], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sezar-board-${new Date().toISOString().slice(0, 10)}.inkz`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this._toast('Saved native InkZero .inkz file.', 'ok');
    }

    async openInkz(file) {
      try {
        const buf = await file.arrayBuffer();
        const data = decodeInkzBinary(buf);
        this.theme = data.theme;
        this.grid = data.grid;
        this.pages = data.pages;
        this.activePage = data.activePage;
        this._loadViewFromPage();
        this.sendSnapshotTo(undefined);
        this._toast(`Opened .inkz (${this.pages.length} page${this.pages.length > 1 ? 's' : ''}).`, 'ok');
      } catch (err) {
        this._toast(err?.message || 'Failed to open .inkz file.', 'err');
      }
    }

    /* ==================== RENDERING LOOP (DEMAND-DRIVEN + DIRTY-RECT MASK + BATCHED STROKES) ==================== */
    _ensurePeerPruneTimer() {
      if (this._peerPruneTimer || this._destroyed || !this.remotePeers.size) return;
      this._peerPruneTimer = setInterval(() => {
        if (this._destroyed) { clearInterval(this._peerPruneTimer); this._peerPruneTimer = null; return; }
        const hadPeers = this.remotePeers.size > 0;
        this._updateCollabBar();
        this._renderEdgeIndicators();
        if (hadPeers && !this.remotePeers.size) {
          clearInterval(this._peerPruneTimer);
          this._peerPruneTimer = null;
          this._requestFrame();
        }
      }, 1500);
    }

    _requestFrame() {
      if (this._destroyed || this.rafId || !this._tickBound) return;
      this.rafId = requestAnimationFrame(this._tickBound);
    }

    _startLoop() {
      this._tickBound = () => {
        this.rafId = null;
        if (this._destroyed) return;
        // Skip painting when hidden; will wake on resize() or next dirty flag
        if (!this.container || this.container.offsetParent === null) return;

        const now = performance.now() / 1000;
        const nowMs = Date.now();
        let keepRunning = false;

        if (this.localLaser.length) {
          this.localLaser = this.localLaser.filter((p) => now - p.t <= LASER_LIFETIME);
          this._dirty = true;
          if (this.localLaser.length) keepRunning = true;
        }
        if (this.remoteLasers.size) {
          for (const [k, trail] of this.remoteLasers.entries()) {
            trail.pts = trail.pts.filter((p) => now - p.t <= LASER_LIFETIME);
            if (!trail.pts.length) this.remoteLasers.delete(k);
            this._dirty = true;
          }
          if (this.remoteLasers.size) keepRunning = true;
        }
        // Smoothly interpolate remote cursor positions
        let peerMoving = false;
        if (this.remotePeers.size) {
          for (const p of this.remotePeers.values()) {
            if (typeof p.tx === 'number' && typeof p.x === 'number') {
              const dx = p.tx - p.x, dy = p.ty - p.y;
              if (Math.abs(dx) > 0.3 || Math.abs(dy) > 0.3) {
                p.x += dx * 0.28;
                p.y += dy * 0.28;
                peerMoving = true;
              }
            }
          }
          if (peerMoving) {
            this._dirty = true;
            keepRunning = true;
          }
        }

        if (this._staticDirty) {
          this._rebuildStatic();
          this._staticDirty = false;
          this._dirty = true;
        }
        if (this._dirty) {
          this._renderComposite(now);
          this._dirty = false;
        }
        if (this.remotePeers.size && (peerMoving || nowMs - this._lastEdgeRenderTs > 120)) {
          this._lastEdgeRenderTs = nowMs;
          this._updateCollabBar();
          this._renderEdgeIndicators();
        }
        if (keepRunning || this._dirty || this._staticDirty) {
          this._requestFrame();
        }
      };
      this._requestFrame();
    }

    _rebuildStatic() {
      const ctx = this.staticCtx;
      const dpr = this.dpr;
      const w = this.staticCanvas.width / dpr;
      const h = this.staticCanvas.height / dpr;
      if (w < 1 || h < 1) return;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = this.theme === 'dark' ? '#0f131a' : '#f8fafc';
      ctx.fillRect(0, 0, w, h);

      // Grid (Dots / Lines / None)
      const step = 26 * this.zoom;
      if (this.grid !== 'none' && step >= 10) {
        const ox = ((this.panX % step) + step) % step;
        const oy = ((this.panY % step) + step) % step;
        if (this.grid === 'dots') {
          ctx.fillStyle = this.theme === 'dark' ? 'rgba(148,163,184,0.18)' : 'rgba(100,116,139,0.2)';
          for (let gx = ox; gx < w; gx += step) {
            for (let gy = oy; gy < h; gy += step) ctx.fillRect(gx, gy, 1.4, 1.4);
          }
        } else {
          ctx.strokeStyle = this.theme === 'dark' ? 'rgba(148,163,184,0.10)' : 'rgba(100,116,139,0.13)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let gx = ox; gx < w; gx += step) { ctx.moveTo(gx, 0); ctx.lineTo(gx, h); }
          for (let gy = oy; gy < h; gy += step) { ctx.moveTo(0, gy); ctx.lineTo(w, gy); }
          ctx.stroke();
        }
      }

      ctx.translate(this.panX, this.panY);
      ctx.scale(this.zoom, this.zoom);

      // Viewport culling bounds in world coordinates
      const pad = 48 / this.zoom;
      const vx0 = -this.panX / this.zoom - pad;
      const vy0 = -this.panY / this.zoom - pad;
      const vx1 = (w - this.panX) / this.zoom + pad;
      const vy1 = (h - this.panY) / this.zoom + pad;
      const visible = (it) => {
        const b = computeStrokeBounds(it);
        return !(b.x1 < vx0 || b.x0 > vx1 || b.y1 < vy0 || b.y0 > vy1);
      };

      // Draw images first (behind ink)
      for (const it of this.items) { if (it.type === 'image' && visible(it)) this._drawImage(ctx, it); }
      // Draw highlighters union-masked (never double-darkens overlapping turns!)
      for (const it of this.items) { if (it.type === 'highlighter' && visible(it)) this._drawMaskedHighlighter(it); }
      // Draw solid strokes & shapes
      for (const it of this.items) { if (it.pts && it.type !== 'highlighter' && visible(it)) this._drawStroke(ctx, it); }
      // Draw sticky notes & rich text on top
      for (const it of this.items) { if (it.type === 'sticky' && visible(it)) this._drawSticky(ctx, it); }
      for (const it of this.items) { if (it.type === 'text' && visible(it)) this._drawText(ctx, it); }

      ctx.restore();
      const cntStr = String(this.items.length);
      if (this.container.dataset.itemCount !== cntStr) this.container.dataset.itemCount = cntStr;
    }

    _drawMaskedHighlighter(it, targetCtx = this.staticCtx, alpha = 0.34) {
      const pts = it.pts;
      if (!pts || !pts.length) return;
      const mctx = this.maskCtx;
      const dpr = this.dpr;
      const mw = this.maskCanvas.width, mh = this.maskCanvas.height;
      const w = (it.width || 7) * 3.5;
      const padW = w * 0.6;

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const x = pts[i][0], y = pts[i][1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const bx = clamp(Math.floor(((minX - padW) * this.zoom + this.panX) * dpr), 0, mw);
      const by = clamp(Math.floor(((minY - padW) * this.zoom + this.panY) * dpr), 0, mh);
      const bx1 = clamp(Math.ceil(((maxX + padW) * this.zoom + this.panX) * dpr), 0, mw);
      const by1 = clamp(Math.ceil(((maxY + padW) * this.zoom + this.panY) * dpr), 0, mh);
      const bw = bx1 - bx, bh = by1 - by;
      if (bw <= 0 || bh <= 0) return;

      mctx.save();
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.clearRect(bx, by, bw, bh);
      mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mctx.translate(this.panX, this.panY);
      mctx.scale(this.zoom, this.zoom);
      mctx.strokeStyle = it.color;
      mctx.fillStyle = it.color;
      mctx.lineCap = 'round';
      mctx.lineJoin = 'round';
      mctx.lineWidth = w;
      if (pts.length === 1) {
        mctx.beginPath(); mctx.arc(pts[0][0], pts[0][1], w * 0.5, 0, Math.PI * 2); mctx.fill();
      } else {
        mctx.beginPath(); mctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) mctx.lineTo(pts[i][0], pts[i][1]);
        mctx.stroke();
      }
      mctx.restore();

      targetCtx.save();
      targetCtx.setTransform(1, 0, 0, 1, 0, 0);
      targetCtx.globalAlpha = alpha;
      targetCtx.drawImage(this.maskCanvas, bx, by, bw, bh, bx, by, bw, bh);
      targetCtx.restore();
    }

    _drawStroke(ctx, it) {
      const pts = it.pts;
      if (!pts || !pts.length) return;
      ctx.save();
      ctx.fillStyle = it.color;
      ctx.strokeStyle = it.color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (pts.length === 1) {
        const rad = pts[0][2] || (it.width || 2.6) * 0.5;
        ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], rad, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        return;
      }

      if (it.dashed) {
        const dashLen = Math.max(8, (it.width || 2.6) * 3.2);
        const gapLen = Math.max(6, (it.width || 2.6) * 2.2);
        ctx.lineWidth = it.width || 2.6;
        if (it.type === 'arrow' && pts.length >= 4) {
          ctx.setLineDash([dashLen, gapLen]);
          ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[1][0], pts[1][1]); ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          for (let i = 2; i < pts.length; i++) {
            if (i === 2) ctx.moveTo(pts[i][0], pts[i][1]);
            else ctx.lineTo(pts[i][0], pts[i][1]);
          }
          ctx.stroke();
        } else {
          ctx.setLineDash([dashLen, gapLen]);
          ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
          ctx.stroke();
        }
        ctx.restore();
        return;
      }

      // Variable-width pressure strokes for Pen, batched by quantized 0.25px width
      if (it.type === 'pen') {
        let curW = -1;
        let pathOpen = false;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i];
          const w = Math.max(0.8, Math.round(((a[2] || 1.3) + (b[2] || 1.3)) * 4) * 0.25);
          if (w !== curW) {
            if (pathOpen) ctx.stroke();
            curW = w;
            ctx.lineWidth = w;
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            pathOpen = true;
          }
          ctx.lineTo(b[0], b[1]);
        }
        if (pathOpen) ctx.stroke();
      } else {
        ctx.lineWidth = it.width || 2.6;
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawImage(ctx, it) {
      if (!it.dataUrl) return;
      let img = this.imageCache.get(it.id);
      if (!img) {
        img = new Image();
        img.onload = () => { this.staticDirty = true; this.dirty = true; };
        img.src = it.dataUrl;
        this.imageCache.set(it.id, img);
      }
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, it.x, it.y, it.w, it.h);
      }
    }

    _drawSticky(ctx, it) {
      const w = it.w || 200, h = it.h || 130;
      const hh = stickyHeaderH(h);
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.18)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = it.bg || '#fef08a';
      ctx.beginPath();
      ctx.roundRect(it.x, it.y, w, h, 8);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.08)';
      ctx.beginPath();
      ctx.roundRect(it.x, it.y, w, hh, [8, 8, 0, 0]);
      ctx.fill();
      this._drawWrappedText(ctx, it.text || '', it.x + 10, it.y + hh + 10, w - 20, it.size || 15, it.font || 'Vazirmatn', it.color || '#181c24', it.bold, it.italic, it.underline, it.dir);
      ctx.restore();
    }

    _drawText(ctx, it) {
      ctx.save();
      this._drawWrappedText(ctx, it.text || '', it.x, it.y, Math.max(200, it.w || 300), it.size || 22, it.font || 'Vazirmatn', it.color || (this.theme === 'dark' ? CHALK_WHITE : INK_BLACK), it.bold, it.italic, it.underline, it.dir);
      ctx.restore();
    }

    _drawWrappedText(ctx, text, x, y, maxW, size, font, color, bold, italic, underline, dir) {
      if (!text) return;
      const isRtl = dir === 'rtl' ? true : dir === 'ltr' ? false : hasArabicOrRtl(text);
      ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${size}px "${font}", Vazirmatn, system-ui, sans-serif`;
      ctx.fillStyle = color;
      ctx.textBaseline = 'top';
      ctx.direction = isRtl ? 'rtl' : 'ltr';
      ctx.textAlign = isRtl ? 'right' : 'left';
      const drawX = isRtl ? x + maxW : x;
      const lines = String(text).split('\n');
      let cy = y;
      const lh = size * 1.38;
      for (const line of lines) {
        ctx.fillText(line, drawX, cy, maxW);
        if (underline) {
          const tw = Math.min(maxW, ctx.measureText(line).width);
          const ux0 = isRtl ? drawX - tw : drawX;
          ctx.strokeStyle = color;
          ctx.lineWidth = Math.max(1, size * 0.06);
          ctx.beginPath(); ctx.moveTo(ux0, cy + size + 1); ctx.lineTo(ux0 + tw, cy + size + 1); ctx.stroke();
        }
        cy += lh;
      }
    }

    _renderComposite(now) {
      const ctx = this.ctx;
      const dpr = this.dpr;
      const w = this.canvas.width / dpr;
      const h = this.canvas.height / dpr;
      if (w < 1 || h < 1) return;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.staticCanvas, 0, 0);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(this.panX, this.panY);
      ctx.scale(this.zoom, this.zoom);

      // Remote in-flight previews
      for (const pv of this.remotePreviews.values()) {
        if (pv.type === 'highlighter') {
          this._drawMaskedHighlighter(pv, ctx, 0.25);
        } else {
          ctx.save(); ctx.globalAlpha = 0.72;
          this._drawStroke(ctx, pv);
          ctx.restore();
        }
      }

      // Active local draft + curvature-damped Wet-Ink Prediction
      if (this.draft) {
        if (this.draft.type === 'highlighter') {
          this._drawMaskedHighlighter(this.draft, ctx, 0.34);
        } else {
          this._drawStroke(ctx, this.draft);
          if (this.draft.type === 'pen' && this.draft.pts.length) {
            const spd = Math.hypot(this.wetVel.x, this.wetVel.y);
            if (spd > 60 / this.zoom) {
              const predSec = clamp(0.012, 0.002, 0.02);
              let px = this.wetVel.x * predSec, py = this.wetVel.y * predSec;
              const plen = Math.hypot(px, py);
              const maxP = 20 / this.zoom;
              if (plen > maxP) { px *= maxP / plen; py *= maxP / plen; }
              ctx.save();
              ctx.strokeStyle = this.draft.color;
              ctx.lineCap = 'round';
              ctx.lineWidth = Math.max(1, this.prevRad * 1.85);
              ctx.beginPath();
              ctx.moveTo(this.latestRaw.x, this.latestRaw.y);
              ctx.lineTo(this.latestRaw.x + px, this.latestRaw.y + py);
              ctx.stroke();
              ctx.restore();
            }
          }
        }
      }

      // Selection box + resize handle
      const sb = this._selectionBounds();
      if (sb) {
        ctx.save();
        ctx.strokeStyle = '#14b8a6';
        ctx.lineWidth = 1.5 / this.zoom;
        ctx.setLineDash([5 / this.zoom, 4 / this.zoom]);
        ctx.strokeRect(sb.x0 - 4 / this.zoom, sb.y0 - 4 / this.zoom, sb.x1 - sb.x0 + 8 / this.zoom, sb.y1 - sb.y0 + 8 / this.zoom);
        ctx.setLineDash([]);
        if (this.selectedIds.size === 1) {
          const single = this.items.find((x) => this.selectedIds.has(x.id));
          if (single && !single.pts) {
            ctx.fillStyle = '#14b8a6';
            ctx.fillRect(sb.x1 - 4 / this.zoom, sb.y1 - 4 / this.zoom, 8 / this.zoom, 8 / this.zoom);
          }
        }
        ctx.restore();
      }

      // Lasso polygon
      if (this.lassoPoly.length > 1) {
        ctx.save();
        ctx.strokeStyle = '#14b8a6';
        ctx.fillStyle = 'rgba(20,184,166,0.12)';
        ctx.lineWidth = 1.5 / this.zoom;
        ctx.setLineDash([4 / this.zoom, 4 / this.zoom]);
        ctx.beginPath(); ctx.moveTo(this.lassoPoly[0].x, this.lassoPoly[0].y);
        for (let i = 1; i < this.lassoPoly.length; i++) ctx.lineTo(this.lassoPoly[i].x, this.lassoPoly[i].y);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();
      }

      // Rect select marquee
      if (this.rectSel) {
        ctx.save();
        const x = Math.min(this.rectSel.x0, this.rectSel.x1);
        const y = Math.min(this.rectSel.y0, this.rectSel.y1);
        const rw = Math.abs(this.rectSel.x1 - this.rectSel.x0);
        const rh = Math.abs(this.rectSel.y1 - this.rectSel.y0);
        ctx.strokeStyle = '#14b8a6';
        ctx.fillStyle = 'rgba(20,184,166,0.10)';
        ctx.lineWidth = 1.4 / this.zoom;
        ctx.strokeRect(x, y, rw, rh);
        ctx.fillRect(x, y, rw, rh);
        ctx.restore();
      }

      // Smooth Glowing Laser Comet Trails (local + remote)
      this._drawLaserTrail(ctx, this.localLaser, now, '');
      for (const trail of this.remoteLasers.values()) {
        this._drawLaserTrail(ctx, trail.pts, now, trail.name);
      }

      ctx.restore();

      // Screen-space overlays: Remote live cursors + Spotlight + Custom Stylus Cursor + Eraser Ring
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._drawRemoteCursors(ctx, w, h);
      if (this.spotlightMode && this.cursorScreen) {
        ctx.fillStyle = 'rgba(6, 10, 16, 0.58)';
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.arc(this.cursorScreen.x, this.cursorScreen.y, 110, 0, Math.PI * 2, true);
        ctx.fill('evenodd');
      }
      if (this.cursorScreen && !this.isPanning) {
        this._drawStylusCursor(ctx, this.cursorScreen.x, this.cursorScreen.y);
      }
      ctx.restore();
    }

    _drawRemoteCursors(ctx, w, h) {
      const nowMs = Date.now();
      for (const peer of this.remotePeers.values()) {
        if (peer.page !== this.activePage) continue;
        if (nowMs - (peer.lastCursorTs || 0) > PEER_CURSOR_TTL_MS) continue;
        if (typeof peer.x !== 'number' || typeof peer.y !== 'number') continue;
        const sx = peer.x * this.zoom + this.panX;
        const sy = peer.y * this.zoom + this.panY;
        if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;

        ctx.save();
        ctx.translate(sx, sy);
        // Pointer arrow
        ctx.fillStyle = peer.color;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 14);
        ctx.lineTo(4.2, 10.6);
        ctx.lineTo(10.8, 10.2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Name pill flag
        const label = String(peer.name || 'Peer').slice(0, 18);
        ctx.font = '600 10.5px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(label).width;
        const bx = 9, by = 13, bh = 17, bw = tw + 11;
        ctx.fillStyle = peer.color;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 999);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText(label, bx + 5.5, by + bh * 0.5 + 0.5);
        ctx.restore();
      }
    }

    _smoothLaserCurve(pts, now) {
      const alive = [];
      for (let i = 0; i < pts.length; i++) {
        const l = clamp(1 - Math.max(0, now - pts[i].t) / LASER_LIFETIME, 0, 1);
        if (l > 0.015) alive.push({ x: pts[i].x, y: pts[i].y, l });
      }
      if (alive.length <= 2) return alive;
      // Quadratic midpoint spline subdivision for silky curve with zero jagged elbows
      const out = [{ x: alive[0].x, y: alive[0].y, l: alive[0].l }];
      for (let i = 1; i < alive.length - 1; i++) {
        const p0 = out[out.length - 1];
        const cp = alive[i];
        const nx = (cp.x + alive[i + 1].x) * 0.5;
        const ny = (cp.y + alive[i + 1].y) * 0.5;
        const nl = (cp.l + alive[i + 1].l) * 0.5;
        const dist = Math.hypot(nx - p0.x, ny - p0.y) * this.zoom;
        const steps = clamp(Math.ceil(dist / 8), 1, 5);
        for (let k = 1; k <= steps; k++) {
          const t = k / steps;
          const it = 1 - t;
          out.push({
            x: it * it * p0.x + 2 * it * t * cp.x + t * t * nx,
            y: it * it * p0.y + 2 * it * t * cp.y + t * t * ny,
            l: it * it * p0.l + 2 * it * t * cp.l + t * t * nl,
          });
        }
      }
      out.push(alive[alive.length - 1]);
      return out;
    }

    _drawRibbonPolygon(ctx, curve, fillStyle, maxHalfPx) {
      const n = curve.length;
      if (n === 1) {
        const p = curve[0];
        const r = Math.max(0.6, (maxHalfPx * Math.pow(p.l, 0.7)) / this.zoom);
        ctx.fillStyle = fillStyle;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
        return;
      }
      const invZ = 1 / this.zoom;
      const lx = new Float32Array(n);
      const ly = new Float32Array(n);
      const rx = new Float32Array(n);
      const ry = new Float32Array(n);
      let prevNx = 0, prevNy = 1;
      for (let i = 0; i < n; i++) {
        const pPrev = curve[i > 0 ? i - 1 : 0];
        const pNext = curve[i < n - 1 ? i + 1 : n - 1];
        let dx = pNext.x - pPrev.x;
        let dy = pNext.y - pPrev.y;
        const len = Math.hypot(dx, dy);
        let nx = prevNx, ny = prevNy;
        if (len > 1e-4) {
          nx = -dy / len;
          ny = dx / len;
          prevNx = nx;
          prevNy = ny;
        }
        const hw = Math.max(0.35, maxHalfPx * Math.pow(curve[i].l, 0.72) * invZ);
        lx[i] = curve[i].x + nx * hw;
        ly[i] = curve[i].y + ny * hw;
        rx[i] = curve[i].x - nx * hw;
        ry[i] = curve[i].y - ny * hw;
      }
      ctx.fillStyle = fillStyle;
      ctx.beginPath();
      ctx.moveTo(lx[0], ly[0]);
      for (let i = 1; i < n; i++) ctx.lineTo(lx[i], ly[i]);
      const head = curve[n - 1];
      const hR = Math.max(0.35, maxHalfPx * Math.pow(head.l, 0.72) * invZ);
      ctx.arc(head.x, head.y, hR, Math.atan2(ly[n - 1] - head.y, lx[n - 1] - head.x), Math.atan2(ry[n - 1] - head.y, rx[n - 1] - head.x), true);
      for (let i = n - 1; i >= 0; i--) ctx.lineTo(rx[i], ry[i]);
      ctx.closePath();
      ctx.fill();
    }

    _drawLaserTrail(ctx, pts, now, label) {
      if (!pts || !pts.length) return;
      const curve = this._smoothLaserCurve(pts, now);
      if (!curve.length) return;

      // 3-layer seamless neon comet ribbon rendered as tapered polygons (zero maskCanvas blits, zero dots!)
      ctx.save();
      this._drawRibbonPolygon(ctx, curve, 'rgba(255, 31, 61, 0.24)', 8.5);
      this._drawRibbonPolygon(ctx, curve, 'rgba(255, 77, 97, 0.55)', 4.6);
      this._drawRibbonPolygon(ctx, curve, 'rgba(255, 245, 245, 0.96)', 2.0);
      ctx.restore();

      const head = curve[curve.length - 1];
      ctx.save();
      const haloR = (13 * Math.pow(head.l, 0.6)) / this.zoom;
      const grad = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, haloR);
      grad.addColorStop(0, `rgba(255, 255, 255, ${head.l.toFixed(3)})`);
      grad.addColorStop(0.28, `rgba(255, 55, 72, ${(0.82 * head.l).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255, 31, 61, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(head.x, head.y, haloR, 0, Math.PI * 2);
      ctx.fill();
      if (label) {
        ctx.font = `600 ${11 / this.zoom}px Inter, system-ui, sans-serif`;
        ctx.fillStyle = '#ef4444';
        ctx.fillText(label, head.x + 12 / this.zoom, head.y - 8 / this.zoom);
      }
      ctx.restore();
    }

    _drawStylusCursor(ctx, x, y) {
      if (this.tool === 'eraser' || this.tempEraser) {
        const rad = this.eraserMode === 'partial' ? ERASER_SIZES[this.eraserSizeIdx] : 11;
        ctx.save();
        ctx.strokeStyle = this.theme === 'dark' ? '#f8fafc' : '#0f172a';
        ctx.fillStyle = 'rgba(229, 72, 77, 0.14)';
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.restore();
        return;
      }
      if (this.cursorStyle === 'system' || this.tool === 'pan' || this.tool === 'select' || this.tool === 'text') return;
      const col = this.tool === 'laser' ? '#ef4444' : this.activeColor;
      const r = this.tool === 'highlighter' ? HL_SIZES[this.hlSizeIdx] * 1.4 : Math.max(2.5, this.activeWidth * 0.55);
      ctx.save();
      if (this.cursorStyle === 'dot') {
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      } else if (this.cursorStyle === 'ring') {
        ctx.strokeStyle = col; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(x, y, Math.max(4, r), 0, Math.PI * 2); ctx.stroke();
      } else if (this.cursorStyle === 'crosshair') {
        ctx.strokeStyle = this.theme === 'dark' ? '#e2e8f0' : '#0f172a'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(x - 8, y); ctx.lineTo(x + 8, y); ctx.moveTo(x, y - 8); ctx.lineTo(x, y + 8); ctx.stroke();
      } else if (this.cursorStyle === 'pencil') {
        ctx.translate(x, y);
        ctx.strokeStyle = '#0f172a'; ctx.fillStyle = col; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(6, -12); ctx.lineTo(12, -6); ctx.closePath(); ctx.fill(); ctx.stroke();
      } else {
        // Fountain nib
        ctx.translate(x, y);
        ctx.fillStyle = col;
        ctx.strokeStyle = this.theme === 'dark' ? '#e2e8f0' : '#0f172a';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(10, -4);
        ctx.lineTo(13, -11);
        ctx.lineTo(11, -13);
        ctx.lineTo(4, -10);
        ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  }

  global.E2EEWhiteboard = E2EEWhiteboard;
})(window);
