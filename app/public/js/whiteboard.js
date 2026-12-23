/* Lightweight vector HTML5 Canvas whiteboard synced strictly over LiveKit E2EE data channel */
(function (global) {
  'use strict';

  const COLORS = [
    '#0f172a',
    '#e11d48',
    '#0d9488',
    '#2563eb',
    '#d97706',
    '#64748b',
  ];

  const SIZES = [
    { id: 's', label: 'S', width: 2 },
    { id: 'm', label: 'M', width: 4 },
    { id: 'l', label: 'L', width: 8 },
  ];

  const TOOLS = [
    { id: 'pen', title: 'قلم', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>' },
    { id: 'laser', title: 'نشانگر لیزری', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>' },
    { id: 'line', title: 'خط', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="19" x2="19" y2="5"/></svg>' },
    { id: 'arrow', title: 'فلش', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="19" x2="19" y2="5"/><polyline points="10 5 19 5 19 14"/></svg>' },
    { id: 'rect', title: 'مستطیل', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="5" width="16" height="14" rx="2"/></svg>' },
    { id: 'ellipse', title: 'بیضی', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="8" ry="6"/></svg>' },
    { id: 'text', title: 'متن (فارسی / انگلیسی)', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg>' },
    { id: 'eraser', title: 'پاک‌کن شیء', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m7 21-4.3-4.3a2 2 0 0 1 0-2.8L13.6 3a2 2 0 0 1 2.8 0l4.6 4.6a2 2 0 0 1 0 2.8L11.4 20"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>' },
    { id: 'pan', title: 'جابه‌جایی صفحه', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>' },
  ];

  function uid() {
    if (global.crypto && crypto.randomUUID) {
      return crypto.randomUUID().slice(0, 12);
    }
    return Math.random().toString(36).slice(2, 14);
  }

  class E2EEWhiteboard {
    constructor(container, options = {}) {
      this.container = container;
      this.onSend = options.onSend || (() => {});
      this.getLocalId = options.getLocalId || (() => 'local');
      this.getLocalName = options.getLocalName || (() => 'شما');
      this.onToast = options.onToast || (() => {});

      this.items = []; // Ordered list of committed elements
      this.itemMap = new Map(); // id -> element
      this.remotePreviews = new Map(); // senderId -> in-progress element
      this.remoteLasers = new Map(); // senderId -> { x, y, name, ts }

      // Independent per-user undo/redo history
      this.undoStack = [];
      this.redoStack = [];

      this.tool = 'pen';
      this.color = COLORS[0];
      this.size = SIZES[1].width;
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;

      this.isDrawing = false;
      this.isPanning = false;
      this.draft = null;
      this.panStart = null;
      this.activeTextInput = null;
      this.lastEphemeralTs = 0;
      this.dirty = true;
      this.rafId = null;

      this._buildUI();
      this._bindEvents();
      this.resize();
      this._startLoop();
    }

    _buildUI() {
      this.container.innerHTML = '';
      this.container.classList.add('whiteboard-wrap');

      const toolbar = document.createElement('div');
      toolbar.className = 'wb-toolbar';
      toolbar.setAttribute('role', 'toolbar');
      toolbar.setAttribute('aria-label', 'ابزارهای وایت‌برد');

      this.toolButtons = new Map();
      for (const t of TOOLS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wb-btn' + (t.id === this.tool ? ' active' : '');
        btn.title = t.title;
        btn.innerHTML = t.icon;
        btn.addEventListener('click', () => this.setTool(t.id));
        toolbar.appendChild(btn);
        this.toolButtons.set(t.id, btn);
      }

      toolbar.appendChild(this._sep());

      this.colorButtons = new Map();
      for (const c of COLORS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wb-color' + (c === this.color ? ' active' : '');
        btn.style.background = c;
        btn.title = `رنگ ${c}`;
        btn.addEventListener('click', () => this.setColor(c));
        toolbar.appendChild(btn);
        this.colorButtons.set(c, btn);
      }

      toolbar.appendChild(this._sep());

      this.sizeButtons = new Map();
      for (const s of SIZES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wb-size' + (s.width === this.size ? ' active' : '');
        btn.textContent = s.label;
        btn.title = `ضخامت ${s.width}px`;
        btn.addEventListener('click', () => this.setSize(s.width));
        toolbar.appendChild(btn);
        this.sizeButtons.set(s.width, btn);
      }

      toolbar.appendChild(this._sep());

      const undoBtn = this._actionBtn(
        'واگرد (Ctrl+Z)',
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
        () => this.undo()
      );
      const redoBtn = this._actionBtn(
        'ازنو (Ctrl+Y)',
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
        () => this.redo()
      );
      const exportBtn = this._actionBtn(
        'ذخیره تصویر PNG (فقط در سیستم شما)',
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
        () => this.exportPng()
      );
      const clearBtn = this._actionBtn(
        'پاک کردن کامل تخته',
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
        () => this.clearWithConfirm()
      );
      toolbar.append(undoBtn, redoBtn, exportBtn, clearBtn);

      this.canvas = document.createElement('canvas');
      this.canvas.className = 'wb-canvas';
      this.ctx = this.canvas.getContext('2d');

      const zoomBadge = document.createElement('div');
      zoomBadge.className = 'wb-zoom-badge';
      this.zoomOutBtn = document.createElement('button');
      this.zoomOutBtn.type = 'button';
      this.zoomOutBtn.textContent = '−';
      this.zoomLabel = document.createElement('span');
      this.zoomLabel.textContent = '100%';
      this.zoomInBtn = document.createElement('button');
      this.zoomInBtn.type = 'button';
      this.zoomInBtn.textContent = '+';
      this.zoomResetBtn = document.createElement('button');
      this.zoomResetBtn.type = 'button';
      this.zoomResetBtn.textContent = '↺';
      this.zoomResetBtn.title = 'بازنشانی زوم';
      zoomBadge.append(this.zoomOutBtn, this.zoomLabel, this.zoomInBtn, this.zoomResetBtn);

      const statusChip = document.createElement('div');
      statusChip.className = 'wb-status-chip';
      statusChip.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg><span>همگام‌سازی E2EE</span>';

      this.container.append(toolbar, this.canvas, zoomBadge, statusChip);
    }

    _sep() {
      const el = document.createElement('div');
      el.className = 'wb-sep';
      return el;
    }

    _actionBtn(title, icon, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wb-btn';
      btn.title = title;
      btn.innerHTML = icon;
      btn.addEventListener('click', onClick);
      return btn;
    }

    _bindEvents() {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.container);

      this.canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
      this.canvas.addEventListener('pointermove', (e) => this._onPointerMove(e));
      this.canvas.addEventListener('pointerup', (e) => this._onPointerUp(e));
      this.canvas.addEventListener('pointercancel', (e) => this._onPointerUp(e));
      this.canvas.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });

      this.zoomOutBtn.addEventListener('click', () => this.adjustZoom(0.85));
      this.zoomInBtn.addEventListener('click', () => this.adjustZoom(1.18));
      this.zoomResetBtn.addEventListener('click', () => {
        this.zoom = 1;
        this.panX = 0;
        this.panY = 0;
        this._updateZoomLabel();
        this.dirty = true;
      });
    }

    destroy() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      if (this._resizeObserver) this._resizeObserver.disconnect();
    }

    setTool(tool) {
      this._commitTextInput();
      this.tool = tool;
      for (const [id, btn] of this.toolButtons.entries()) {
        btn.classList.toggle('active', id === tool);
      }
      if (tool === 'pan') this.canvas.style.cursor = 'grab';
      else if (tool === 'text') this.canvas.style.cursor = 'text';
      else if (tool === 'eraser') this.canvas.style.cursor = 'cell';
      else this.canvas.style.cursor = 'crosshair';
    }

    setColor(color) {
      this.color = color;
      for (const [c, btn] of this.colorButtons.entries()) {
        btn.classList.toggle('active', c === color);
      }
    }

    setSize(size) {
      this.size = size;
      for (const [w, btn] of this.sizeButtons.entries()) {
        btn.classList.toggle('active', w === size);
      }
    }

    resize() {
      const rect = this.container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.floor(rect.width * dpr);
      this.canvas.height = Math.floor(rect.height * dpr);
      this.dpr = dpr;
      this.dirty = true;
    }

    adjustZoom(factor, centerX, centerY) {
      const rect = this.canvas.getBoundingClientRect();
      const cx = centerX !== undefined ? centerX : rect.width / 2;
      const cy = centerY !== undefined ? centerY : rect.height / 2;
      const nextZoom = Math.max(0.35, Math.min(3.5, this.zoom * factor));
      const worldX = (cx - this.panX) / this.zoom;
      const worldY = (cy - this.panY) / this.zoom;
      this.zoom = nextZoom;
      this.panX = cx - worldX * this.zoom;
      this.panY = cy - worldY * this.zoom;
      this._updateZoomLabel();
      this.dirty = true;
    }

    _updateZoomLabel() {
      this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
    }

    _toWorld(e) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      return {
        x: Math.round(((sx - this.panX) / this.zoom) * 10) / 10,
        y: Math.round(((sy - this.panY) / this.zoom) * 10) / 10,
        sx,
        sy,
      };
    }

    _onWheel(e) {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= 4) {
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        this.adjustZoom(factor, sx, sy);
      } else {
        this.panX -= e.deltaX;
        this.panY -= e.deltaY;
        this.dirty = true;
      }
    }

    _onPointerDown(e) {
      if (e.button !== 0) return;
      const pt = this._toWorld(e);

      if (this.tool === 'pan') {
        this.isPanning = true;
        this.panStart = { x: e.clientX - this.panX, y: e.clientY - this.panY };
        this.canvas.setPointerCapture(e.pointerId);
        this.canvas.style.cursor = 'grabbing';
        return;
      }

      if (this.tool === 'text') {
        this._commitTextInput();
        this._openTextInput(pt);
        return;
      }

      if (this.tool === 'eraser') {
        this._eraseAt(pt.x, pt.y);
        return;
      }

      if (this.tool === 'laser') {
        this._emitLaser(pt.x, pt.y);
        return;
      }

      this.isDrawing = true;
      this.canvas.setPointerCapture(e.pointerId);

      const id = uid();
      if (this.tool === 'pen') {
        this.draft = {
          id,
          type: 'pen',
          color: this.color,
          size: this.size,
          owner: this.getLocalId(),
          points: [[pt.x, pt.y]],
        };
      } else {
        this.draft = {
          id,
          type: this.tool,
          color: this.color,
          size: this.size,
          owner: this.getLocalId(),
          x1: pt.x,
          y1: pt.y,
          x2: pt.x,
          y2: pt.y,
        };
      }
      this.dirty = true;
    }

    _onPointerMove(e) {
      const pt = this._toWorld(e);

      if (this.isPanning && this.panStart) {
        this.panX = e.clientX - this.panStart.x;
        this.panY = e.clientY - this.panStart.y;
        this.dirty = true;
        return;
      }

      if (this.tool === 'laser') {
        this._emitLaser(pt.x, pt.y);
        return;
      }

      if (!this.isDrawing || !this.draft) return;

      if (this.draft.type === 'pen') {
        const last = this.draft.points[this.draft.points.length - 1];
        const dx = pt.x - last[0];
        const dy = pt.y - last[1];
        if (dx * dx + dy * dy >= 4) {
          this.draft.points.push([pt.x, pt.y]);
          this._emitPreview(this.draft);
        }
      } else {
        this.draft.x2 = pt.x;
        this.draft.y2 = pt.y;
        this._emitPreview(this.draft);
      }
      this.dirty = true;
    }

    _onPointerUp(e) {
      if (this.isPanning) {
        this.isPanning = false;
        this.panStart = null;
        this.canvas.style.cursor = 'grab';
        try { this.canvas.releasePointerCapture(e.pointerId); } catch {}
        return;
      }

      if (!this.isDrawing || !this.draft) return;
      this.isDrawing = false;
      try { this.canvas.releasePointerCapture(e.pointerId); } catch {}

      const el = this.draft;
      this.draft = null;

      if (el.type === 'pen' && el.points.length < 2) {
        el.points.push([el.points[0][0] + 0.5, el.points[0][1] + 0.5]);
      }

      this._addItem(el);
      this.undoStack.push({ op: 'add', item: structuredClone(el) });
      this.redoStack.length = 0;

      // Finalized item sent reliably over E2EE data channel
      this.onSend({ t: 'wb:add', item: el }, true);
      this.dirty = true;
    }

    _emitLaser(x, y) {
      const now = performance.now();
      if (now - this.lastEphemeralTs < 35) return;
      this.lastEphemeralTs = now;
      this.remoteLasers.set('__local__', { x, y, name: '', ts: now });
      this.onSend({ t: 'wb:laser', x, y, name: this.getLocalName() }, false);
      this.dirty = true;
    }

    _emitPreview(el) {
      const now = performance.now();
      if (now - this.lastEphemeralTs < 45) return;
      this.lastEphemeralTs = now;
      this.onSend({ t: 'wb:preview', item: el }, false);
    }

    _openTextInput(pt) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'wb-text-input';
      input.placeholder = 'متن را بنویسید... (Enter)';
      input.dir = 'auto';
      input.style.left = `${pt.sx}px`;
      input.style.top = `${pt.sy - 16}px`;
      input.style.color = this.color;
      input.style.fontSize = `${Math.max(15, this.size * 4)}px`;

      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          this._commitTextInput();
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          input.remove();
          this.activeTextInput = null;
        }
      });
      input.addEventListener('blur', () => this._commitTextInput());

      this.container.appendChild(input);
      this.activeTextInput = { input, x: pt.x, y: pt.y, color: this.color, size: this.size };
      setTimeout(() => input.focus(), 0);
    }

    _commitTextInput() {
      if (!this.activeTextInput) return;
      const { input, x, y, color, size } = this.activeTextInput;
      this.activeTextInput = null;
      const text = input.value.trim();
      input.remove();
      if (!text) return;

      const el = {
        id: uid(),
        type: 'text',
        x,
        y,
        text: text.slice(0, 300),
        color,
        size: Math.max(16, size * 4),
        owner: this.getLocalId(),
      };
      this._addItem(el);
      this.undoStack.push({ op: 'add', item: structuredClone(el) });
      this.redoStack.length = 0;
      this.onSend({ t: 'wb:add', item: el }, true);
      this.dirty = true;
    }

    _eraseAt(wx, wy) {
      const hit = this._findHit(wx, wy);
      if (!hit) return;
      this._removeItem(hit.id);
      this.undoStack.push({ op: 'del', item: structuredClone(hit) });
      this.redoStack.length = 0;
      this.onSend({ t: 'wb:del', id: hit.id }, true);
      this.dirty = true;
    }

    _findHit(wx, wy) {
      const threshold = 10 / this.zoom;
      for (let i = this.items.length - 1; i >= 0; i--) {
        const el = this.items[i];
        if (el.type === 'pen') {
          for (const [px, py] of el.points) {
            if (Math.hypot(wx - px, wy - py) <= threshold + el.size) return el;
          }
        } else if (el.type === 'line' || el.type === 'arrow') {
          if (pointToSegmentDist(wx, wy, el.x1, el.y1, el.x2, el.y2) <= threshold + el.size) {
            return el;
          }
        } else if (el.type === 'rect' || el.type === 'ellipse') {
          const minX = Math.min(el.x1, el.x2) - threshold;
          const maxX = Math.max(el.x1, el.x2) + threshold;
          const minY = Math.min(el.y1, el.y2) - threshold;
          const maxY = Math.max(el.y1, el.y2) + threshold;
          if (wx >= minX && wx <= maxX && wy >= minY && wy <= maxY) return el;
        } else if (el.type === 'text') {
          const w = Math.max(60, el.text.length * el.size * 0.58);
          const h = el.size * 1.4;
          if (wx >= el.x - w && wx <= el.x + w && wy >= el.y - h && wy <= el.y + h / 2) return el;
        }
      }
      return null;
    }

    _addItem(el) {
      if (this.itemMap.has(el.id)) return;
      this.items.push(el);
      this.itemMap.set(el.id, el);
      this.remotePreviews.delete(el.owner);
    }

    _removeItem(id) {
      if (!this.itemMap.has(id)) return;
      this.itemMap.delete(id);
      this.items = this.items.filter((el) => el.id !== id);
    }

    undo() {
      const action = this.undoStack.pop();
      if (!action) return;
      if (action.op === 'add') {
        this._removeItem(action.item.id);
        this.onSend({ t: 'wb:del', id: action.item.id }, true);
      } else if (action.op === 'del') {
        this._addItem(action.item);
        this.onSend({ t: 'wb:add', item: action.item }, true);
      }
      this.redoStack.push(action);
      this.dirty = true;
    }

    redo() {
      const action = this.redoStack.pop();
      if (!action) return;
      if (action.op === 'add') {
        this._addItem(action.item);
        this.onSend({ t: 'wb:add', item: action.item }, true);
      } else if (action.op === 'del') {
        this._removeItem(action.item.id);
        this.onSend({ t: 'wb:del', id: action.item.id }, true);
      }
      this.undoStack.push(action);
      this.dirty = true;
    }

    clearWithConfirm() {
      if (this.items.length === 0) return;
      if (!global.confirm('آیا مطمئن هستید که کل تخته برای همه شرکت‌کنندگان پاک شود؟')) return;
      this.items = [];
      this.itemMap.clear();
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      this.onSend({ t: 'wb:clear' }, true);
      this.dirty = true;
    }

    exportPng() {
      // Export onto clean white background strictly in browser memory
      const out = document.createElement('canvas');
      out.width = this.canvas.width;
      out.height = this.canvas.height;
      const octx = out.getContext('2d');
      octx.fillStyle = '#f8fafc';
      octx.fillRect(0, 0, out.width, out.height);
      octx.drawImage(this.canvas, 0, 0);
      const a = document.createElement('a');
      a.href = out.toDataURL('image/png');
      a.download = `whiteboard-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
      a.click();
      this.onToast('تصویر وایت‌برد روی دستگاه شما ذخیره شد.', 'ok');
    }

    getSnapshot() {
      return this.items;
    }

    handleMessage(msg, senderId) {
      if (!msg || typeof msg.t !== 'string') return;
      switch (msg.t) {
        case 'wb:add':
          if (msg.item && msg.item.id) {
            this._addItem(msg.item);
            this.dirty = true;
          }
          break;
        case 'wb:del':
          if (typeof msg.id === 'string') {
            this._removeItem(msg.id);
            this.dirty = true;
          }
          break;
        case 'wb:preview':
          if (msg.item && msg.item.id) {
            this.remotePreviews.set(senderId || msg.item.owner, msg.item);
            this.dirty = true;
          }
          break;
        case 'wb:laser':
          if (typeof msg.x === 'number' && typeof msg.y === 'number') {
            this.remoteLasers.set(senderId || 'peer', {
              x: msg.x,
              y: msg.y,
              name: typeof msg.name === 'string' ? msg.name.slice(0, 24) : '',
              ts: performance.now(),
            });
            this.dirty = true;
          }
          break;
        case 'wb:clear':
          this.items = [];
          this.itemMap.clear();
          this.undoStack.length = 0;
          this.redoStack.length = 0;
          this.remotePreviews.clear();
          this.dirty = true;
          this.onToast('تخته وایت‌برد پاک شد.');
          break;
        case 'wb:snapshot':
          if (Array.isArray(msg.items)) {
            let added = 0;
            for (const item of msg.items) {
              if (item && item.id && !this.itemMap.has(item.id)) {
                this._addItem(item);
                added += 1;
              }
            }
            if (added > 0) this.dirty = true;
          }
          break;
        default:
          break;
      }
    }

    _startLoop() {
      const tick = () => {
        const now = performance.now();
        // Prune expired laser pointers
        for (const [key, laser] of this.remoteLasers.entries()) {
          if (now - laser.ts > 1600) {
            this.remoteLasers.delete(key);
            this.dirty = true;
          }
        }
        if (this.dirty) {
          this._render();
          this.dirty = false;
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _render() {
      const ctx = this.ctx;
      const dpr = this.dpr || 1;
      const w = this.canvas.width / dpr;
      const h = this.canvas.height / dpr;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Subtle dot grid background
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, w, h);

      const gridStep = 28 * this.zoom;
      if (gridStep >= 10) {
        ctx.fillStyle = 'rgba(100, 116, 139, 0.2)';
        const ox = ((this.panX % gridStep) + gridStep) % gridStep;
        const oy = ((this.panY % gridStep) + gridStep) % gridStep;
        for (let gx = ox; gx < w; gx += gridStep) {
          for (let gy = oy; gy < h; gy += gridStep) {
            ctx.fillRect(gx, gy, 1.5, 1.5);
          }
        }
      }

      ctx.translate(this.panX, this.panY);
      ctx.scale(this.zoom, this.zoom);

      for (const el of this.items) {
        this._drawElement(ctx, el);
      }
      for (const el of this.remotePreviews.values()) {
        ctx.save();
        ctx.globalAlpha = 0.72;
        this._drawElement(ctx, el);
        ctx.restore();
      }
      if (this.draft) {
        this._drawElement(ctx, this.draft);
      }

      // Draw ephemeral laser pointers
      const now = performance.now();
      for (const [key, laser] of this.remoteLasers.entries()) {
        const age = now - laser.ts;
        const alpha = Math.max(0, 1 - age / 1600);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(laser.x, laser.y, 7 / this.zoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
        ctx.lineWidth = 5 / this.zoom;
        ctx.stroke();
        if (key !== '__local__' && laser.name) {
          ctx.font = `600 ${12 / this.zoom}px Vazirmatn, sans-serif`;
          ctx.fillStyle = '#991b1b';
          ctx.fillText(laser.name, laser.x + 12 / this.zoom, laser.y + 4 / this.zoom);
        }
        ctx.restore();
      }

      ctx.restore();
    }

    _drawElement(ctx, el) {
      ctx.save();
      ctx.strokeStyle = el.color || '#0f172a';
      ctx.fillStyle = el.color || '#0f172a';
      ctx.lineWidth = el.size || 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (el.type === 'pen' && Array.isArray(el.points) && el.points.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(el.points[0][0], el.points[0][1]);
        for (let i = 1; i < el.points.length - 1; i++) {
          const midX = (el.points[i][0] + el.points[i + 1][0]) / 2;
          const midY = (el.points[i][1] + el.points[i + 1][1]) / 2;
          ctx.quadraticCurveTo(el.points[i][0], el.points[i][1], midX, midY);
        }
        const last = el.points[el.points.length - 1];
        ctx.lineTo(last[0], last[1]);
        ctx.stroke();
      } else if (el.type === 'line') {
        ctx.beginPath();
        ctx.moveTo(el.x1, el.y1);
        ctx.lineTo(el.x2, el.y2);
        ctx.stroke();
      } else if (el.type === 'arrow') {
        const angle = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
        const head = Math.max(12, el.size * 3.8);
        ctx.beginPath();
        ctx.moveTo(el.x1, el.y1);
        ctx.lineTo(el.x2, el.y2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(el.x2, el.y2);
        ctx.lineTo(el.x2 - head * Math.cos(angle - Math.PI / 6), el.y2 - head * Math.sin(angle - Math.PI / 6));
        ctx.moveTo(el.x2, el.y2);
        ctx.lineTo(el.x2 - head * Math.cos(angle + Math.PI / 6), el.y2 - head * Math.sin(angle + Math.PI / 6));
        ctx.stroke();
      } else if (el.type === 'rect') {
        ctx.strokeRect(el.x1, el.y1, el.x2 - el.x1, el.y2 - el.y1);
      } else if (el.type === 'ellipse') {
        const cx = (el.x1 + el.x2) / 2;
        const cy = (el.y1 + el.y2) / 2;
        const rx = Math.abs(el.x2 - el.x1) / 2;
        const ry = Math.abs(el.y2 - el.y1) / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (el.type === 'text' && el.text) {
        const isPersian = /[\u0600-\u06FF]/.test(el.text);
        ctx.font = `500 ${el.size || 18}px Vazirmatn, Tahoma, sans-serif`;
        ctx.textAlign = isPersian ? 'right' : 'left';
        ctx.textBaseline = 'middle';
        ctx.direction = isPersian ? 'rtl' : 'ltr';
        ctx.fillText(el.text, el.x, el.y);
      }

      ctx.restore();
    }
  }

  function pointToSegmentDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  global.E2EEWhiteboard = E2EEWhiteboard;
})(window);
