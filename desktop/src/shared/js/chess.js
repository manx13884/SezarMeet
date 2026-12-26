/* SezarMeet E2EE 2-Player Chess Table (powered by chess.js)
 * Zero-knowledge: all seats, moves, clocks, draw offers, and snapshots travel strictly
 * through the room's existing E2EE data channel (LiveKit AES-256-GCM or TURN Mesh AES-256-GCM).
 * Zero external CDNs, zero jQuery, zero interference with calls/whiteboard/chat.
 */
(function (global) {
  'use strict';

  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];
  const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const PIECE_UNICODE = {
    wp: '♙', wn: '♘', wb: '♗', wr: '♖', wq: '♕', wk: '♔',
    bp: '♟', bn: '♞', bb: '♝', br: '♜', bq: '♛', bk: '♚',
  };

  const CLOCK_PRESETS = {
    none: { label: '∞', baseMs: 0, incMs: 0 },
    '3+2': { label: '3+2', baseMs: 180_000, incMs: 2_000 },
    '5+0': { label: '5+0', baseMs: 300_000, incMs: 0 },
    '10+0': { label: '10+0', baseMs: 600_000, incMs: 0 },
  };

  const THEMES = [
    { id: 'slate', label: 'Slate' },
    { id: 'wood', label: 'Wood' },
    { id: 'emerald', label: 'Emerald' },
  ];

  // Crisp, clean Staunton vector SVG pieces (inline, CSP-safe, HiDPI sharp)
  const PIECE_SVG = {
    wk: `<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.6V6M20 8h5" fill="none"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/><path d="M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7"/><path d="M12.5 30c5.5-3 14.5-3 20 0M12.5 33.5c5.5-3 14.5-3 20 0M12.5 37c5.5-3 14.5-3 20 0" fill="none"/></g>`,
    wq: `<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2"/><circle cx="14" cy="9" r="2"/><circle cx="22.5" cy="8" r="2"/><circle cx="31" cy="9" r="2"/><circle cx="39" cy="12" r="2"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none"/></g>`,
    wr: `<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/><path d="M34 14l-3 3H14l-3-3"/><path d="M31 17v12.5H14V17"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/><path d="M11 14h23" fill="none"/></g>`,
    wb: `<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.4-1 10.1.4 13.5-2 3.4 2.4 10.1 1 13.5 2 0 0 1.6.5 3 2-.7 1-1.6 1-3 .5-3.4-1-10.1.5-13.5-1-3.4 1.5-10.1 0-13.5 1-1.4.5-2.3.5-3-.5 1.4-1.5 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none"/></g>`,
    wn: `<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.4 2.9-5.5 7.4-8 9-3 2-2.8 4.3-5 4-1-.9 1.4-3 0-3-1 0 .2 1.2-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.9-1.9 2-3.5c-.7-1-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.8-2 2.5-3c1 0 1 3 1 3"/><circle cx="9.5" cy="25.5" r=".8" fill="#1e293b"/><ellipse cx="14.9" cy="15.8" rx=".6" ry="1.4" transform="rotate(30 14.9 15.8)" fill="#1e293b"/></g>`,
    wp: `<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 9a4 4 0 0 0-3.2 6.4 6.5 6.5 0 0 0-2.8 5.4c0 2 .9 3.8 2.4 5-3 1-7.4 5.5-7.4 13.2h22c0-7.7-4.4-12.2-7.4-13.2 1.5-1.2 2.4-3 2.4-5 0-2.3-1.1-4.2-2.8-5.4A4 4 0 0 0 22.5 9z"/></g>`,
    bk: `<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.6V6M20 8h5" fill="none" stroke="#18212f" stroke-width="2.4"/><path d="M22.5 11.6V6M20 8h5" fill="none" stroke="#cbd5e1" stroke-width="1.2"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" stroke="#18212f"/><path d="M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7"/><path d="M12.5 30c5.5-3 14.5-3 20 0M12.5 33.5c5.5-3 14.5-3 20 0M12.5 37c5.5-3 14.5-3 20 0" fill="none"/></g>`,
    bq: `<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2"/><circle cx="14" cy="9" r="2"/><circle cx="22.5" cy="8" r="2"/><circle cx="31" cy="9" r="2"/><circle cx="39" cy="12" r="2"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path d="M11 30c3.5-1 19-1 23 0M12 33.5c6-1 15-1 21 0" fill="none"/></g>`,
    br: `<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12.5 32l1.5-2.5h17l1.5 2.5h-20zM12 36v-4h21v4H12z"/><path d="M14 29.5v-13h17v13H14z"/><path d="M14 16.5L11 14h23l-3 2.5H14zM11 14V9h4v2h5V9h5v2h5V9h4v5H11z"/><path d="M12 35.5h21M13 31.5h19M14 29.5h17M14 16.5h17M11 14h23" fill="none"/></g>`,
    bb: `<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.4-1 10.1.4 13.5-2 3.4 2.4 10.1 1 13.5 2 0 0 1.6.5 3 2-.7 1-1.6 1-3 .5-3.4-1-10.1.5-13.5-1-3.4 1.5-10.1 0-13.5 1-1.4.5-2.3.5-3-.5 1.4-1.5 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none"/></g>`,
    bn: `<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.4 2.9-5.5 7.4-8 9-3 2-2.8 4.3-5 4-1-.9 1.4-3 0-3-1 0 .2 1.2-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.9-1.9 2-3.5c-.7-1-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.8-2 2.5-3c1 0 1 3 1 3"/><circle cx="9.5" cy="25.5" r=".8" fill="#cbd5e1" stroke="none"/><ellipse cx="14.9" cy="15.8" rx=".6" ry="1.4" transform="rotate(30 14.9 15.8)" fill="#cbd5e1" stroke="none"/></g>`,
    bp: `<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 9a4 4 0 0 0-3.2 6.4 6.5 6.5 0 0 0-2.8 5.4c0 2 .9 3.8 2.4 5-3 1-7.4 5.5-7.4 13.2h22c0-7.7-4.4-12.2-7.4-13.2 1.5-1.2 2.4-3 2.4-5 0-2.3-1.1-4.2-2.8-5.4A4 4 0 0 0 22.5 9z"/></g>`,
  };

  function pieceSvg(color, type) {
    const body = PIECE_SVG[`${color}${type}`] || '';
    return `<svg viewBox="0 0 45 45" class="chess-piece-svg" aria-hidden="true">${body}</svg>`;
  }

  function fmtClock(ms) {
    const clamped = Math.max(0, Math.ceil(ms / 1000));
    const m = String(Math.floor(clamped / 60)).padStart(2, '0');
    const s = String(clamped % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  // Subtle Web Audio sound effects (zero external files!)
  let audioCtx = null;
  function playTone(kind) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      if (kind === 'move') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(110, now + 0.055);
        gain.gain.setValueAtTime(0.09, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
        osc.start(now); osc.stop(now + 0.065);
      } else if (kind === 'capture') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(175, now);
        osc.frequency.exponentialRampToValueAtTime(65, now + 0.085);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.start(now); osc.stop(now + 0.095);
      } else if (kind === 'check') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(620, now);
        osc.frequency.setValueAtTime(880, now + 0.06);
        gain.gain.setValueAtTime(0.07, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.start(now); osc.stop(now + 0.17);
      } else if (kind === 'end') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.setValueAtTime(554, now + 0.09);
        osc.frequency.setValueAtTime(659, now + 0.18);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        osc.start(now); osc.stop(now + 0.44);
      }
    } catch {}
  }

  class E2EEChess {
    constructor(container, opts) {
      this.container = container;
      this.onSend = opts.onSend;
      this.getLocalId = opts.getLocalId;
      this.getLocalName = opts.getLocalName;
      this.onToast = opts.onToast || (() => {});
      this.onActivity = opts.onActivity || (() => {});

      const ChessCtor = global.ChessJS?.Chess;
      if (!ChessCtor) {
        container.innerHTML = '<div class="chess-wrap"><div class="chat-empty">Chess rules library failed to load.</div></div>';
        return;
      }

      this.engine = new ChessCtor();
      this.seats = { w: null, b: null }; // { id, name } | null
      this.clockPreset = '5+0';
      this.clocks = { w: CLOCK_PRESETS['5+0'].baseMs, b: CLOCK_PRESETS['5+0'].baseMs };
      this.clockRunning = false;
      this.lastTickTs = 0;
      this.result = null; // { winner: 'w'|'b'|'draw', reason: string } | null
      this.drawOfferBy = null; // 'w'|'b'|null
      this.lastMove = null; // { from, to } | null
      this.history = []; // array of SAN strings
      this.selectedSquare = null;
      this.legalTargets = [];
      this.flipped = false;
      this.theme = 'slate';
      this.soundOn = true;
      this.pendingPromo = null; // { from, to, color }
      this.confirmResign = false;
      this.tickTimer = null;
      this.dragState = null;

      this._buildUI();
      this._render();
      this._startClockLoop();
    }

    myColor() {
      const id = this.getLocalId();
      if (this.seats.w?.id === id) return 'w';
      if (this.seats.b?.id === id) return 'b';
      return null;
    }

    isPlaying() {
      return Boolean(this.myColor());
    }

    hasActiveState() {
      return Boolean(this.seats.w || this.seats.b || this.history.length > 0 || this.result);
    }

    getSnapshot() {
      return {
        fen: this.engine.fen(),
        history: [...this.history],
        seats: { w: this.seats.w ? { ...this.seats.w } : null, b: this.seats.b ? { ...this.seats.b } : null },
        clockPreset: this.clockPreset,
        clocks: { w: this.clocks.w, b: this.clocks.b },
        clockRunning: this.clockRunning,
        lastMove: this.lastMove ? { ...this.lastMove } : null,
        result: this.result ? { ...this.result } : null,
        drawOfferBy: this.drawOfferBy,
      };
    }

    _buildUI() {
      this.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'chess-wrap';
      wrap.dataset.theme = this.theme;
      wrap.innerHTML = `
        <div class="chess-topbar">
          <div class="chess-top-group">
            <span class="chess-title">♟ Chess Table <span class="tiny-chip ok">E2EE</span></span>
            <select class="chess-select" data-el="clock-select" title="Time control (applies before first move)">
              <option value="none">∞ Untimed</option>
              <option value="3+2">3+2 Blitz</option>
              <option value="5+0" selected>5+0 Blitz</option>
              <option value="10+0">10+0 Rapid</option>
            </select>
            <select class="chess-select" data-el="theme-select" title="Board theme">
              <option value="slate">Slate</option>
              <option value="wood">Wood</option>
              <option value="emerald">Emerald</option>
            </select>
          </div>
          <div class="chess-top-group">
            <button type="button" class="wb-btn" data-act="flip" title="Flip board">⇅</button>
            <button type="button" class="wb-btn active" data-act="sound" title="Toggle sounds"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg></button>
            <button type="button" class="btn btn-secondary btn-xs" data-act="new" title="Start new game">New</button>
          </div>
        </div>

        <div class="chess-main">
          <div class="chess-board-col">
            <div class="chess-player-bar" data-el="top-bar"></div>
            <div class="chess-board-stage" data-el="board-stage">
              <div class="chess-board" data-el="board" role="grid" aria-label="Chess board"></div>
              <div class="chess-promo-backdrop hidden" data-el="promo"></div>
              <div class="chess-drag-ghost hidden" data-el="drag-ghost"></div>
            </div>
            <div class="chess-player-bar" data-el="bottom-bar"></div>
          </div>

          <aside class="chess-side">
            <div class="chess-status-card" data-el="status"></div>
            <div class="chess-draw-banner hidden" data-el="draw-banner"></div>
            <div class="chess-seat-actions" data-el="seat-actions"></div>
            <div class="chess-moves-head">Moves</div>
            <div class="chess-moves" data-el="moves"></div>
            <div class="chess-game-actions" data-el="game-actions"></div>
          </aside>
        </div>
      `;
      this.wrap = wrap;
      this.container.appendChild(wrap);

      const q = (k) => wrap.querySelector(`[data-el="${k}"]`);
      this.els = {
        board: q('board'),
        boardStage: q('board-stage'),
        promo: q('promo'),
        dragGhost: q('drag-ghost'),
        topBar: q('top-bar'),
        bottomBar: q('bottom-bar'),
        status: q('status'),
        drawBanner: q('draw-banner'),
        seatActions: q('seat-actions'),
        moves: q('moves'),
        gameActions: q('game-actions'),
        clockSelect: q('clock-select'),
        themeSelect: q('theme-select'),
        soundBtn: wrap.querySelector('[data-act="sound"]'),
      };

      wrap.querySelector('[data-act="flip"]').addEventListener('click', () => {
        this.flipped = !this.flipped;
        this._render();
      });
      this.els.soundBtn.addEventListener('click', () => {
        this.soundOn = !this.soundOn;
        this.els.soundBtn.classList.toggle('active', this.soundOn);
        this.els.soundBtn.innerHTML = this.soundOn
          ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
          : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
      });
      wrap.querySelector('[data-act="new"]').addEventListener('click', () => {
        this.resetGame(true, false);
      });
      this.els.themeSelect.addEventListener('change', (e) => {
        this.theme = e.target.value;
        this.wrap.dataset.theme = this.theme;
      });
      this.els.clockSelect.addEventListener('change', (e) => {
        if (this.history.length > 0 && !this.result) {
          e.target.value = this.clockPreset;
          this.onToast('Time control can only be changed before the first move.');
          return;
        }
        const preset = e.target.value;
        if (!CLOCK_PRESETS[preset]) return;
        this.clockPreset = preset;
        this.clocks = { w: CLOCK_PRESETS[preset].baseMs, b: CLOCK_PRESETS[preset].baseMs };
        this.clockRunning = false;
        this._render();
        this.onSend({ t: 'chess:clock', preset }, true);
      });

      this._bindBoardPointer();
    }

    _bindBoardPointer() {
      const board = this.els.board;
      const ghost = this.els.dragGhost;

      const squareFromPoint = (clientX, clientY) => {
        const rect = board.getBoundingClientRect();
        if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
        const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
        const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
        const f = this.flipped ? FILES[7 - col] : FILES[col];
        const r = this.flipped ? RANKS[7 - row] : RANKS[row];
        return `${f}${r}`;
      };

      board.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (this.pendingPromo || this.result) return;
        const sqEl = e.target.closest('.chess-sq');
        if (!sqEl) return;
        const sq = sqEl.dataset.sq;
        const piece = this.engine.get(sq);
        const myCol = this.myColor();
        const isMyTurn = myCol && this.engine.turn() === myCol;

        // Click-to-move if a legal target is tapped
        if (this.selectedSquare && this.legalTargets.includes(sq)) {
          this._attemptMove(this.selectedSquare, sq);
          return;
        }

        // Select own piece only on own turn
        if (piece && isMyTurn && piece.color === myCol) {
          this.selectedSquare = sq;
          this.legalTargets = this.engine.moves({ square: sq, verbose: true }).map((m) => m.to);
          this._renderBoard();

          // Prepare pointer drag
          const rect = board.getBoundingClientRect();
          const sz = rect.width / 8;
          this.dragState = { from: sq, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, active: false, size: sz, color: piece.color, type: piece.type };
          board.setPointerCapture?.(e.pointerId);
        } else {
          this.selectedSquare = null;
          this.legalTargets = [];
          this._renderBoard();
        }
      });

      board.addEventListener('pointermove', (e) => {
        const d = this.dragState;
        if (!d || e.pointerId !== d.pointerId) return;
        const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
        if (!d.active && dist > 6) {
          d.active = true;
          ghost.innerHTML = pieceSvg(d.color, d.type);
          ghost.style.width = `${d.size}px`;
          ghost.style.height = `${d.size}px`;
          ghost.classList.remove('hidden');
          const origSq = board.querySelector(`[data-sq="${d.from}"]`);
          if (origSq) origSq.classList.add('dragging-origin');
        }
        if (d.active) {
          const stRect = this.els.boardStage.getBoundingClientRect();
          ghost.style.transform = `translate(${e.clientX - stRect.left - d.size / 2}px, ${e.clientY - stRect.top - d.size / 2}px)`;
        }
      });

      const endDrag = (e) => {
        const d = this.dragState;
        if (!d || e.pointerId !== d.pointerId) return;
        this.dragState = null;
        ghost.classList.add('hidden');
        board.querySelectorAll('.dragging-origin').forEach((el) => el.classList.remove('dragging-origin'));
        if (d.active) {
          const target = squareFromPoint(e.clientX, e.clientY);
          if (target && target !== d.from && this.legalTargets.includes(target)) {
            this._attemptMove(d.from, target);
          }
        }
      };
      board.addEventListener('pointerup', endDrag);
      board.addEventListener('pointercancel', endDrag);
    }

    _attemptMove(from, to) {
      const piece = this.engine.get(from);
      if (!piece) return;
      const myCol = this.myColor();
      if (!myCol || this.engine.turn() !== myCol || this.result) return;

      // Detect pawn promotion
      const isPromo = piece.type === 'p' && ((piece.color === 'w' && to[1] === '8') || (piece.color === 'b' && to[1] === '1'));
      if (isPromo) {
        const legal = this.engine.moves({ square: from, verbose: true }).some((m) => m.to === to && m.promotion);
        if (!legal) return;
        this.pendingPromo = { from, to, color: piece.color };
        this._renderPromoPicker();
        return;
      }
      this._commitMove(from, to, undefined, true);
    }

    _commitMove(from, to, promotion, broadcast) {
      let mv;
      try {
        mv = this.engine.move({ from, to, promotion });
      } catch {
        mv = null;
      }
      if (!mv) return false;

      // Apply clock increment to the side that just moved
      const preset = CLOCK_PRESETS[this.clockPreset] || CLOCK_PRESETS.none;
      if (preset.baseMs > 0) {
        if (this.clockRunning) {
          const now = Date.now();
          if (this.lastTickTs > 0) {
            this.clocks[mv.color] = Math.max(0, this.clocks[mv.color] - (now - this.lastTickTs));
          }
          this.clocks[mv.color] += preset.incMs;
          this.lastTickTs = now;
        } else {
          this.clockRunning = true;
          this.lastTickTs = Date.now();
        }
      }

      this.history.push(mv.san);
      this.lastMove = { from: mv.from, to: mv.to };
      this.selectedSquare = null;
      this.legalTargets = [];
      this.pendingPromo = null;
      this.drawOfferBy = null;
      this.confirmResign = false;
      this.els.promo.classList.add('hidden');

      this._evaluateGameOver();

      if (this.soundOn) {
        if (this.result) playTone('end');
        else if (this.engine.inCheck()) playTone('check');
        else if (mv.captured) playTone('capture');
        else playTone('move');
      }

      this._render();

      if (broadcast) {
        this.onSend({
          t: 'chess:move',
          from: mv.from,
          to: mv.to,
          promotion: mv.promotion || undefined,
          clocks: { w: this.clocks.w, b: this.clocks.b },
          clockRunning: this.clockRunning,
          fen: this.engine.fen(),
        }, true);
      }
      return true;
    }

    _evaluateGameOver() {
      if (this.result) return;
      if (this.engine.isCheckmate()) {
        const winner = this.engine.turn() === 'w' ? 'b' : 'w';
        this.result = { winner, reason: 'Checkmate' };
        this.clockRunning = false;
      } else if (this.engine.isStalemate()) {
        this.result = { winner: 'draw', reason: 'Stalemate' };
        this.clockRunning = false;
      } else if (this.engine.isInsufficientMaterial()) {
        this.result = { winner: 'draw', reason: 'Insufficient material' };
        this.clockRunning = false;
      } else if (this.engine.isThreefoldRepetition()) {
        this.result = { winner: 'draw', reason: 'Threefold repetition' };
        this.clockRunning = false;
      } else if (this.engine.isDraw()) {
        this.result = { winner: 'draw', reason: '50-move rule draw' };
        this.clockRunning = false;
      }
    }

    _startClockLoop() {
      if (this.tickTimer) clearInterval(this.tickTimer);
      this.tickTimer = setInterval(() => {
        if (!this.clockRunning || this.result) return;
        const preset = CLOCK_PRESETS[this.clockPreset];
        if (!preset || preset.baseMs === 0) return;
        const now = Date.now();
        if (this.lastTickTs === 0) { this.lastTickTs = now; return; }
        const dt = now - this.lastTickTs;
        this.lastTickTs = now;
        const turn = this.engine.turn();
        this.clocks[turn] = Math.max(0, this.clocks[turn] - dt);
        this._renderPlayerBars();
        if (this.clocks[turn] <= 0 && !this.result) {
          const winner = turn === 'w' ? 'b' : 'w';
          this.result = { winner, reason: 'Time out' };
          this.clockRunning = false;
          if (this.soundOn) playTone('end');
          this._render();
          if (this.myColor() === turn) {
            this.onSend({ t: 'chess:timeout', loser: turn }, true);
          }
        }
      }, 250);
    }

    takeSeat(color) {
      const id = this.getLocalId();
      const name = this.getLocalName() || 'Player';
      const other = color === 'w' ? 'b' : 'w';
      if (this.seats[color] && this.seats[color].id !== id) {
        return this.onToast(`Seat already taken by ${this.seats[color].name}.`, 'err');
      }
      if (this.seats[other]?.id === id) this.seats[other] = null;
      this.seats[color] = { id, name };
      this.flipped = color === 'b';
      this._render();
      this.onSend({ t: 'chess:seat', color, name }, true);
    }

    leaveSeat() {
      const myCol = this.myColor();
      if (!myCol) return;
      this.seats[myCol] = null;
      this._render();
      this.onSend({ t: 'chess:leave-seat', color: myCol }, true);
    }

    resetGame(broadcast, swapColors = false) {
      this.engine.reset();
      this.history = [];
      this.lastMove = null;
      this.result = null;
      this.drawOfferBy = null;
      this.selectedSquare = null;
      this.legalTargets = [];
      this.pendingPromo = null;
      this.confirmResign = false;
      this.els.promo.classList.add('hidden');
      const preset = CLOCK_PRESETS[this.clockPreset] || CLOCK_PRESETS.none;
      this.clocks = { w: preset.baseMs, b: preset.baseMs };
      this.clockRunning = false;
      this.lastTickTs = 0;
      if (swapColors) {
        const tmp = this.seats.w;
        this.seats.w = this.seats.b;
        this.seats.b = tmp;
        const myCol = this.myColor();
        if (myCol) this.flipped = myCol === 'b';
      }
      this._render();
      if (broadcast) this.onSend({ t: 'chess:reset', swapColors, preset: this.clockPreset }, true);
    }

    handleMessage(msg, senderId) {
      if (!msg || !msg.t) return;
      if (msg.t === 'chess:seat' && (msg.color === 'w' || msg.color === 'b')) {
        const other = msg.color === 'w' ? 'b' : 'w';
        if (this.seats[other]?.id === senderId) this.seats[other] = null;
        this.seats[msg.color] = { id: senderId, name: String(msg.name || 'Player').slice(0, 40) };
        this._render();
        this.onActivity(`${this.seats[msg.color].name} sat down as ${msg.color === 'w' ? 'White' : 'Black'}.`);
      } else if (msg.t === 'chess:leave-seat' && (msg.color === 'w' || msg.color === 'b')) {
        if (this.seats[msg.color]?.id === senderId) {
          this.seats[msg.color] = null;
          this._render();
        }
      } else if (msg.t === 'chess:clock' && CLOCK_PRESETS[msg.preset] && this.history.length === 0) {
        this.clockPreset = msg.preset;
        this.clocks = { w: CLOCK_PRESETS[msg.preset].baseMs, b: CLOCK_PRESETS[msg.preset].baseMs };
        this.els.clockSelect.value = msg.preset;
        this._render();
      } else if (msg.t === 'chess:move' && msg.from && msg.to) {
        const turnCol = this.engine.turn();
        // Verify sender owns the seat for this turn (when seated)
        if (this.seats[turnCol] && this.seats[turnCol].id !== senderId) return;
        const ok = this._commitMove(msg.from, msg.to, msg.promotion, false);
        if (ok && msg.clocks) {
          this.clocks = { w: Number(msg.clocks.w) || 0, b: Number(msg.clocks.b) || 0 };
          this.clockRunning = Boolean(msg.clockRunning);
          this.lastTickTs = Date.now();
          this._renderPlayerBars();
        } else if (!ok && msg.fen) {
          // Resync from authoritative FEN if needed
          try {
            this.engine.load(msg.fen);
            this._render();
          } catch {}
        }
        this.onActivity(`Chess move played.`);
      } else if (msg.t === 'chess:draw-offer' && (msg.by === 'w' || msg.by === 'b')) {
        this.drawOfferBy = msg.by;
        this._render();
        this.onActivity(`${this.seats[msg.by]?.name || 'Opponent'} offered a draw.`);
      } else if (msg.t === 'chess:draw-reply') {
        if (msg.accept && this.drawOfferBy) {
          this.result = { winner: 'draw', reason: 'Agreed draw' };
          this.clockRunning = false;
          if (this.soundOn) playTone('end');
        }
        this.drawOfferBy = null;
        this._render();
      } else if (msg.t === 'chess:resign' && (msg.by === 'w' || msg.by === 'b')) {
        this.result = { winner: msg.by === 'w' ? 'b' : 'w', reason: 'Resignation' };
        this.clockRunning = false;
        this.drawOfferBy = null;
        if (this.soundOn) playTone('end');
        this._render();
      } else if (msg.t === 'chess:timeout' && (msg.loser === 'w' || msg.loser === 'b') && !this.result) {
        this.result = { winner: msg.loser === 'w' ? 'b' : 'w', reason: 'Time out' };
        this.clocks[msg.loser] = 0;
        this.clockRunning = false;
        if (this.soundOn) playTone('end');
        this._render();
      } else if (msg.t === 'chess:reset') {
        if (msg.preset && CLOCK_PRESETS[msg.preset]) {
          this.clockPreset = msg.preset;
          this.els.clockSelect.value = msg.preset;
        }
        this.resetGame(false, Boolean(msg.swapColors));
      } else if (msg.t === 'chess:snapshot' && msg.state) {
        this.applySnapshot(msg.state);
      }
    }

    handlePeerDisconnected(peerId) {
      let changed = false;
      if (this.seats.w?.id === peerId) { this.seats.w = null; changed = true; }
      if (this.seats.b?.id === peerId) { this.seats.b = null; changed = true; }
      if (changed) this._render();
    }

    applySnapshot(st) {
      try {
        if (st.fen) this.engine.load(st.fen);
        if (Array.isArray(st.history)) this.history = [...st.history];
        if (st.seats) this.seats = { w: st.seats.w || null, b: st.seats.b || null };
        if (st.clockPreset && CLOCK_PRESETS[st.clockPreset]) {
          this.clockPreset = st.clockPreset;
          this.els.clockSelect.value = st.clockPreset;
        }
        if (st.clocks) this.clocks = { w: Number(st.clocks.w) || 0, b: Number(st.clocks.b) || 0 };
        this.clockRunning = Boolean(st.clockRunning);
        this.lastTickTs = Date.now();
        this.lastMove = st.lastMove || null;
        this.result = st.result || null;
        this.drawOfferBy = st.drawOfferBy || null;
        this.selectedSquare = null;
        this.legalTargets = [];
        this._render();
      } catch {}
    }

    _computeCaptured() {
      const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
      const present = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
      const board = this.engine.board();
      for (const row of board) {
        for (const sq of row) {
          if (sq && sq.type !== 'k') present[sq.color][sq.type] += 1;
        }
      }
      const capturedBy = { w: [], b: [] };
      const order = ['q', 'r', 'b', 'n', 'p'];
      for (const t of order) {
        for (let i = 0; i < Math.max(0, start[t] - present.b[t]); i++) capturedBy.w.push(`b${t}`);
        for (let i = 0; i < Math.max(0, start[t] - present.w[t]); i++) capturedBy.b.push(`w${t}`);
      }
      const matW = order.reduce((s, t) => s + present.w[t] * PIECE_VALUES[t], 0);
      const matB = order.reduce((s, t) => s + present.b[t] * PIECE_VALUES[t], 0);
      return { capturedBy, diff: matW - matB };
    }

    _render() {
      if (!this.engine) return;
      this.els.clockSelect.value = this.clockPreset;
      this.els.clockSelect.disabled = this.history.length > 0 && !this.result;
      this._renderBoard();
      this._renderPlayerBars();
      this._renderSidebar();
    }

    _renderBoard() {
      const boardEl = this.els.board;
      boardEl.innerHTML = '';
      const turn = this.engine.turn();
      const inCheck = this.engine.inCheck();
      let checkSquare = '';
      if (inCheck) {
        const b = this.engine.board();
        for (let r = 0; r < 8; r++) {
          for (let c = 0; c < 8; c++) {
            const p = b[r][c];
            if (p && p.type === 'k' && p.color === turn) checkSquare = `${FILES[c]}${RANKS[r]}`;
          }
        }
      }

      const ranks = this.flipped ? [...RANKS].reverse() : RANKS;
      const files = this.flipped ? [...FILES].reverse() : FILES;

      for (let ri = 0; ri < 8; ri++) {
        for (let fi = 0; fi < 8; fi++) {
          const sq = `${files[fi]}${ranks[ri]}`;
          const isLight = (FILES.indexOf(files[fi]) + RANKS.indexOf(ranks[ri])) % 2 === 0;
          const el = document.createElement('div');
          el.className = `chess-sq ${isLight ? 'light' : 'dark'}`;
          el.dataset.sq = sq;
          if (this.lastMove && (this.lastMove.from === sq || this.lastMove.to === sq)) el.classList.add('last-move');
          if (this.selectedSquare === sq) el.classList.add('selected');
          if (checkSquare === sq) el.classList.add('in-check');

          const piece = this.engine.get(sq);
          if (piece) {
            el.insertAdjacentHTML('beforeend', pieceSvg(piece.color, piece.type));
          }

          if (this.legalTargets.includes(sq)) {
            const hint = document.createElement('span');
            hint.className = piece ? 'chess-capture-ring' : 'chess-move-dot';
            el.appendChild(hint);
          }

          if (fi === 0) {
            const rk = document.createElement('span');
            rk.className = 'chess-coord rank';
            rk.textContent = ranks[ri];
            el.appendChild(rk);
          }
          if (ri === 7) {
            const fl = document.createElement('span');
            fl.className = 'chess-coord file';
            fl.textContent = files[fi];
            el.appendChild(fl);
          }

          boardEl.appendChild(el);
        }
      }
    }

    _renderPromoPicker() {
      const pp = this.pendingPromo;
      if (!pp) return this.els.promo.classList.add('hidden');
      this.els.promo.innerHTML = '';
      const card = document.createElement('div');
      card.className = 'chess-promo-card';
      const title = document.createElement('div');
      title.className = 'chess-promo-title';
      title.textContent = 'Promote pawn';
      const row = document.createElement('div');
      row.className = 'chess-promo-row';
      for (const t of ['q', 'r', 'b', 'n']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chess-promo-btn';
        b.innerHTML = pieceSvg(pp.color, t);
        b.addEventListener('click', () => this._commitMove(pp.from, pp.to, t, true));
        row.appendChild(b);
      }
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'link-btn';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => {
        this.pendingPromo = null;
        this.selectedSquare = null;
        this.legalTargets = [];
        this.els.promo.classList.add('hidden');
        this._renderBoard();
      });
      card.append(title, row, cancel);
      this.els.promo.appendChild(card);
      this.els.promo.classList.remove('hidden');
    }

    _renderPlayerBars() {
      const topCol = this.flipped ? 'w' : 'b';
      const botCol = this.flipped ? 'b' : 'w';
      const { capturedBy, diff } = this._computeCaptured();
      const turn = this.engine.turn();
      const timed = CLOCK_PRESETS[this.clockPreset]?.baseMs > 0;

      const fill = (bar, col) => {
        const seat = this.seats[col];
        const active = !this.result && turn === col;
        const adv = col === 'w' ? (diff > 0 ? `+${diff}` : '') : (diff < 0 ? `+${Math.abs(diff)}` : '');
        const caps = capturedBy[col].map((k) => PIECE_UNICODE[k]).join('');
        const low = timed && this.clocks[col] < 20_000 && this.clockRunning && active;

        bar.classList.toggle('active-turn', active);
        bar.innerHTML = '';
        const left = document.createElement('div');
        left.className = 'chess-pb-left';
        const dot = document.createElement('span');
        dot.className = `chess-seat-dot ${col}`;
        const nm = document.createElement('span');
        nm.className = 'chess-pb-name';
        nm.textContent = seat ? seat.name : `Open ${col === 'w' ? 'White' : 'Black'} seat`;
        const capSpan = document.createElement('span');
        capSpan.className = 'chess-pb-caps';
        capSpan.textContent = `${caps}${adv ? ` ${adv}` : ''}`;
        left.append(dot, nm, capSpan);

        const clockEl = document.createElement('div');
        clockEl.className = `chess-clock${active ? ' running' : ''}${low ? ' low' : ''}`;
        clockEl.textContent = timed ? fmtClock(this.clocks[col]) : '∞';
        bar.append(left, clockEl);
      };

      fill(this.els.topBar, topCol);
      fill(this.els.bottomBar, botCol);
    }

    _renderSidebar() {
      const turn = this.engine.turn();
      const myCol = this.myColor();
      const stEl = this.els.status;
      stEl.className = 'chess-status-card';
      if (this.result) {
        stEl.classList.add('ended');
        if (this.result.winner === 'draw') {
          stEl.textContent = `Draw · ${this.result.reason}`;
        } else {
          const wName = this.seats[this.result.winner]?.name || (this.result.winner === 'w' ? 'White' : 'Black');
          stEl.textContent = `${this.result.reason} · ${wName} wins!`;
        }
      } else if (this.engine.inCheck()) {
        stEl.classList.add('check');
        stEl.textContent = `Check! ${turn === 'w' ? 'White' : 'Black'} to move`;
      } else {
        const who = turn === 'w' ? 'White' : 'Black';
        const hint = myCol === turn ? ' (Your turn)' : '';
        stEl.textContent = `${who} to move${hint}`;
      }

      // Draw offer banner
      const db = this.els.drawBanner;
      if (this.drawOfferBy && !this.result) {
        db.innerHTML = '';
        db.classList.remove('hidden');
        if (myCol && myCol !== this.drawOfferBy) {
          const txt = document.createElement('span');
          txt.textContent = `${this.seats[this.drawOfferBy]?.name || 'Opponent'} offered a draw`;
          const btns = document.createElement('div');
          btns.className = 'chess-draw-btns';
          const acc = document.createElement('button');
          acc.type = 'button'; acc.className = 'btn btn-primary btn-xs'; acc.textContent = 'Accept';
          acc.addEventListener('click', () => {
            this.result = { winner: 'draw', reason: 'Agreed draw' };
            this.drawOfferBy = null; this.clockRunning = false;
            if (this.soundOn) playTone('end');
            this._render();
            this.onSend({ t: 'chess:draw-reply', accept: true }, true);
          });
          const dec = document.createElement('button');
          dec.type = 'button'; dec.className = 'btn btn-secondary btn-xs'; dec.textContent = 'Decline';
          dec.addEventListener('click', () => {
            this.drawOfferBy = null; this._render();
            this.onSend({ t: 'chess:draw-reply', accept: false }, true);
          });
          btns.append(acc, dec);
          db.append(txt, btns);
        } else {
          db.textContent = `Draw offer sent by ${this.seats[this.drawOfferBy]?.name || this.drawOfferBy}…`;
        }
      } else {
        db.classList.add('hidden');
      }

      // Seat actions
      const sa = this.els.seatActions;
      sa.innerHTML = '';
      if (!myCol) {
        if (!this.seats.w) {
          const bw = document.createElement('button');
          bw.type = 'button'; bw.className = 'btn btn-primary btn-xs grow'; bw.textContent = 'Play White';
          bw.addEventListener('click', () => this.takeSeat('w'));
          sa.appendChild(bw);
        }
        if (!this.seats.b) {
          const bb = document.createElement('button');
          bb.type = 'button'; bb.className = 'btn btn-secondary btn-xs grow'; bb.textContent = 'Play Black';
          bb.addEventListener('click', () => this.takeSeat('b'));
          sa.appendChild(bb);
        }
        if (this.seats.w && this.seats.b) {
          const sp = document.createElement('div');
          sp.className = 'chess-spectator-note';
          sp.textContent = '👁 Spectating live game';
          sa.appendChild(sp);
        }
      } else {
        const leave = document.createElement('button');
        leave.type = 'button'; leave.className = 'link-btn';
        leave.textContent = `Stand up (${myCol === 'w' ? 'White' : 'Black'})`;
        leave.addEventListener('click', () => this.leaveSeat());
        sa.appendChild(leave);
      }

      // Move history (2-column SAN table)
      const mvBox = this.els.moves;
      mvBox.innerHTML = '';
      if (!this.history.length) {
        mvBox.innerHTML = '<div class="chess-moves-empty">No moves yet. Pick White or Black to start!</div>';
      } else {
        for (let i = 0; i < this.history.length; i += 2) {
          const row = document.createElement('div');
          row.className = 'chess-move-row';
          const num = document.createElement('span');
          num.className = 'chess-move-num';
          num.textContent = `${Math.floor(i / 2) + 1}.`;
          const wMove = document.createElement('span');
          wMove.className = `chess-move-san${i === this.history.length - 1 ? ' latest' : ''}`;
          wMove.textContent = this.history[i];
          const bMove = document.createElement('span');
          bMove.className = `chess-move-san${i + 1 === this.history.length - 1 ? ' latest' : ''}`;
          bMove.textContent = this.history[i + 1] || '';
          row.append(num, wMove, bMove);
          mvBox.appendChild(row);
        }
        mvBox.scrollTop = mvBox.scrollHeight;
      }

      // Game action buttons
      const ga = this.els.gameActions;
      ga.innerHTML = '';
      if (this.result) {
        const rem = document.createElement('button');
        rem.type = 'button'; rem.className = 'btn btn-primary btn-xs grow'; rem.textContent = 'Rematch (swap)';
        rem.addEventListener('click', () => this.resetGame(true, true));
        ga.appendChild(rem);
      } else if (myCol) {
        const draw = document.createElement('button');
        draw.type = 'button'; draw.className = 'btn btn-secondary btn-xs grow';
        draw.textContent = 'Offer Draw';
        draw.disabled = Boolean(this.drawOfferBy);
        draw.addEventListener('click', () => {
          this.drawOfferBy = myCol;
          this._render();
          this.onSend({ t: 'chess:draw-offer', by: myCol }, true);
        });
        const res = document.createElement('button');
        res.type = 'button';
        res.className = `btn btn-xs grow ${this.confirmResign ? 'btn-danger' : 'btn-secondary'}`;
        res.textContent = this.confirmResign ? 'Confirm?' : 'Resign';
        res.addEventListener('click', () => {
          if (!this.confirmResign) {
            this.confirmResign = true;
            this._renderSidebar();
            setTimeout(() => { if (this.confirmResign) { this.confirmResign = false; this._renderSidebar(); } }, 3500);
            return;
          }
          this.confirmResign = false;
          this.result = { winner: myCol === 'w' ? 'b' : 'w', reason: 'Resignation' };
          this.clockRunning = false;
          this.drawOfferBy = null;
          if (this.soundOn) playTone('end');
          this._render();
          this.onSend({ t: 'chess:resign', by: myCol }, true);
        });
        ga.append(draw, res);
      }
    }

    destroy() {
      if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }
      this.container.innerHTML = '';
    }
  }

  global.E2EEChess = E2EEChess;
})(window);
