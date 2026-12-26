/* SezarMeet Physical Analog Wall Clock Overlay
 * 1:1 photorealistic floating corner clocks with exact matching hands & center caps.
 * Models:
 *   1. 'vintage' — Vintage Crackle Roman (spade hour/min, thin stick second, silver cap)
 *   2. 'bronze'  — Antique Distressed Bronze Roman (pear/spade hour/min, gold cap, optional second)
 *   3. 'quartz'  — Classic Oil-Rubbed Bronze Quartz (pear/spade hour/min, baton counterweight second, black cap)
 * Features:
 *   - Drag anywhere inside viewport (clamped safely on screen & on resize)
 *   - Smooth resize handle (88px–380px) + +/- buttons + Shift+Wheel
 *   - Instant switching between all 3 models, Tick vs Sweep movement, Show/Hide second hand
 *   - Saves full state locally in localStorage ('sezar_clock_v1')
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'sezar_clock_v1';
  const MIN_SIZE = 88;
  const MAX_SIZE = 380;
  const DEFAULT_SIZE = 164;

  const CLOCK_MODELS = [
    {
      id: 'vintage',
      label: 'Vintage Crackle',
      file: 'vintage.webp',
      defaultSweep: true,
      defaultSecond: true,
    },
    {
      id: 'bronze',
      label: 'Antique Bronze',
      file: 'bronze.webp',
      defaultSweep: true,
      defaultSecond: false, // Exact 1:1 match to reference photo (2 hands + brass cap)
    },
    {
      id: 'quartz',
      label: 'Classic Quartz',
      file: 'quartz.webp',
      defaultSweep: false, // Authentic 1Hz quartz tick
      defaultSecond: true,
    },
    {
      id: 'school',
      label: 'Classic School',
      file: 'school.webp',
      defaultSweep: false,
      defaultSecond: false, // Exact 1:1 match to reference photo (2 bold baton hands)
    },
    {
      id: 'yinyang',
      label: 'Yin-Yang Gold',
      file: 'yinyang.webp',
      defaultSweep: true,
      defaultSecond: true,
    },
    {
      id: 'oak',
      label: 'Minimal Oak Wood',
      file: 'oak.webp',
      defaultSweep: true,
      defaultSecond: false, // Exact 1:1 match to reference photo (2 white baton hands + black pin)
    },
  ];

  // Hand SVG paths drawn in normalized 200x200 coordinate space centered at (100, 100), pointing straight UP (12 o'clock)
  function buildHandsSvg(modelId) {
    if (modelId === 'vintage') {
      // Exact 1:1 match to Vintage Crackle Roman clock:
      // - Matte black spade/leaf hour hand with bulbous teardrop swelling near tip
      // - Longer slender matte black diamond/spade minute hand
      // - Razor-thin matte black stick second hand with straight counterweight tail
      // - Brushed silver metallic rivet center cap
      return `
        <svg class="ac-hands-svg" viewBox="0 0 200 200" aria-hidden="true">
          <defs>
            <filter id="ac-sh-hr-v" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.0" dy="1.8" stdDeviation="1.2" flood-color="#000" flood-opacity="0.34"/>
            </filter>
            <filter id="ac-sh-min-v" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.4" dy="2.3" stdDeviation="1.4" flood-color="#000" flood-opacity="0.32"/>
            </filter>
            <filter id="ac-sh-sec-v" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.6" dy="2.6" stdDeviation="1.3" flood-color="#000" flood-opacity="0.28"/>
            </filter>
            <radialGradient id="ac-cap-silver" cx="38%" cy="35%" r="65%">
              <stop offset="0%" stop-color="#f1f5f9"/>
              <stop offset="45%" stop-color="#94a3b8"/>
              <stop offset="88%" stop-color="#475569"/>
              <stop offset="100%" stop-color="#1e293b"/>
            </radialGradient>
          </defs>
          <g class="ac-hand-group ac-hour" filter="url(#ac-sh-hr-v)">
            <path d="M97.4 106 L98.3 100 L97.6 74 C93.8 70.5 92.6 66.2 94.8 61.5 C96.8 57.5 99.1 53.5 100 47.5 C100.9 53.5 103.2 57.5 105.2 61.5 C107.4 66.2 106.2 70.5 102.4 74 L101.7 100 L102.6 106 Z" fill="#0d0e11"/>
            <circle cx="100" cy="100" r="6.4" fill="#0d0e11"/>
          </g>
          <g class="ac-hand-group ac-minute" filter="url(#ac-sh-min-v)">
            <path d="M98.0 108 L98.5 100 L98.2 55 C95.6 52.3 95.3 48.2 97.1 44.2 C98.5 41.2 99.5 34.5 100 22.5 C100.5 34.5 101.5 41.2 102.9 44.2 C104.7 48.2 104.4 52.3 101.8 55 L101.5 100 L102.0 108 Z" fill="#0a0b0e"/>
            <circle cx="100" cy="100" r="5.0" fill="#0a0b0e"/>
          </g>
          <g class="ac-hand-group ac-second" filter="url(#ac-sh-sec-v)">
            <rect x="99.15" y="18" width="1.7" height="108" rx="0.6" fill="#0f1115"/>
            <circle cx="100" cy="100" r="3.4" fill="#0f1115"/>
          </g>
          <circle cx="100" cy="100" r="5.6" fill="#181b20"/>
          <circle cx="100" cy="100" r="3.6" fill="url(#ac-cap-silver)"/>
        </svg>`;
    }

    if (modelId === 'bronze') {
      // Exact 1:1 match to Antique Distressed Bronze Roman clock:
      // - Slender matte black spade/pear hour & minute hands with delicate neck swell
      // - Shiny domed warm gold/brass center rivet cap
      // - Authentic 2-hand face by default (with optional subtle brass/black sweep second hand)
      return `
        <svg class="ac-hands-svg" viewBox="0 0 200 200" aria-hidden="true">
          <defs>
            <filter id="ac-sh-hr-b" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.0" dy="1.9" stdDeviation="1.3" flood-color="#000" flood-opacity="0.34"/>
            </filter>
            <filter id="ac-sh-min-b" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.4" dy="2.5" stdDeviation="1.5" flood-color="#000" flood-opacity="0.32"/>
            </filter>
            <filter id="ac-sh-sec-b" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.5" dy="2.6" stdDeviation="1.2" flood-color="#000" flood-opacity="0.26"/>
            </filter>
            <radialGradient id="ac-cap-brass" cx="35%" cy="32%" r="68%">
              <stop offset="0%" stop-color="#fde68a"/>
              <stop offset="38%" stop-color="#d97706"/>
              <stop offset="78%" stop-color="#92400e"/>
              <stop offset="100%" stop-color="#451a03"/>
            </radialGradient>
          </defs>
          <g class="ac-hand-group ac-hour" filter="url(#ac-sh-hr-b)">
            <path d="M98.2 103 L98.5 74 C95.6 71.2 95.4 67.0 97.6 63.4 C98.9 61.2 99.6 58.0 100 52.5 C100.4 58.0 101.1 61.2 102.4 63.4 C104.6 67.0 104.4 71.2 101.5 74 L101.8 103 Z" fill="#141416"/>
            <circle cx="100" cy="100" r="5.6" fill="#141416"/>
          </g>
          <g class="ac-hand-group ac-minute" filter="url(#ac-sh-min-b)">
            <path d="M98.5 103 L98.8 66 C96.2 63.2 96.2 59.4 98.0 56.2 C99.1 54.0 99.7 46.5 100 32.5 C100.3 46.5 100.9 54.0 102.0 56.2 C103.8 59.4 103.8 63.2 101.2 66 L101.5 103 Z" fill="#111113"/>
            <circle cx="100" cy="100" r="4.6" fill="#111113"/>
          </g>
          <g class="ac-hand-group ac-second" filter="url(#ac-sh-sec-b)">
            <line x1="100" y1="30" x2="100" y2="117" stroke="#92400e" stroke-width="1.35" stroke-linecap="round"/>
            <circle cx="100" cy="100" r="2.6" fill="#78350f"/>
          </g>
          <circle cx="100" cy="100" r="5.4" fill="#1c1917"/>
          <circle cx="100" cy="100" r="4.1" fill="url(#ac-cap-brass)"/>
        </svg>`;
    }

    if (modelId === 'school') {
      // Exact 1:1 match to Classic School Round clock:
      // - Bold matte-black parallel flat-ended rectangular baton hour & minute hands with straight tails
      // - Authentic 2-hand face by default (optional thin matte-black/crimson second hand via S toggle)
      // - Matte-black domed center rivet cap
      return `
        <svg class="ac-hands-svg" viewBox="0 0 200 200" aria-hidden="true">
          <defs>
            <filter id="ac-sh-hr-s" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.0" dy="1.8" stdDeviation="1.3" flood-color="#000" flood-opacity="0.28"/>
            </filter>
            <filter id="ac-sh-min-s" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.4" dy="2.3" stdDeviation="1.5" flood-color="#000" flood-opacity="0.26"/>
            </filter>
            <filter id="ac-sh-sec-s" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.5" dy="2.4" stdDeviation="1.2" flood-color="#000" flood-opacity="0.24"/>
            </filter>
            <radialGradient id="ac-cap-school" cx="35%" cy="32%" r="65%">
              <stop offset="0%" stop-color="#3f3f46"/>
              <stop offset="45%" stop-color="#18181b"/>
              <stop offset="100%" stop-color="#09090b"/>
            </radialGradient>
          </defs>
          <g class="ac-hand-group ac-hour" filter="url(#ac-sh-hr-s)">
            <rect x="97.0" y="49" width="6.0" height="69" rx="1.1" fill="#101114"/>
            <circle cx="100" cy="100" r="5.4" fill="#101114"/>
          </g>
          <g class="ac-hand-group ac-minute" filter="url(#ac-sh-min-s)">
            <rect x="97.7" y="25" width="4.6" height="94" rx="1.0" fill="#0d0e11"/>
            <circle cx="100" cy="100" r="4.6" fill="#0d0e11"/>
          </g>
          <g class="ac-hand-group ac-second" filter="url(#ac-sh-sec-s)">
            <rect x="99.2" y="20" width="1.6" height="101" rx="0.5" fill="#dc2626"/>
            <circle cx="100" cy="100" r="2.6" fill="#dc2626"/>
          </g>
          <circle cx="100" cy="100" r="4.4" fill="url(#ac-cap-school)"/>
        </svg>`;
    }

    if (modelId === 'yinyang') {
      // Exact 1:1 match to Textured Impasto Yin-Yang Gold clock:
      // - Brushed champagne-gold antique Louis/spade hour & minute hands with flared tails and collar notches
      // - Delicate brushed gold needle second hand with flat counterweight
      // - Brushed champagne-gold domed center cap
      return `
        <svg class="ac-hands-svg" viewBox="0 0 200 200" aria-hidden="true">
          <defs>
            <linearGradient id="ac-gold-hand" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#9e7f47"/>
              <stop offset="32%" stop-color="#e7cd92"/>
              <stop offset="52%" stop-color="#f3dfb0"/>
              <stop offset="72%" stop-color="#c9a864"/>
              <stop offset="100%" stop-color="#8b6d38"/>
            </linearGradient>
            <radialGradient id="ac-cap-gold" cx="35%" cy="32%" r="68%">
              <stop offset="0%" stop-color="#f6e7be"/>
              <stop offset="45%" stop-color="#c9a662"/>
              <stop offset="88%" stop-color="#7c5e2b"/>
              <stop offset="100%" stop-color="#4e3916"/>
            </radialGradient>
            <filter id="ac-sh-hr-y" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.2" dy="2.1" stdDeviation="1.4" flood-color="#000" flood-opacity="0.45"/>
            </filter>
            <filter id="ac-sh-min-y" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.6" dy="2.6" stdDeviation="1.6" flood-color="#000" flood-opacity="0.42"/>
            </filter>
            <filter id="ac-sh-sec-y" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.7" dy="2.8" stdDeviation="1.3" flood-color="#000" flood-opacity="0.36"/>
            </filter>
          </defs>
          <g class="ac-hand-group ac-hour" filter="url(#ac-sh-hr-y)">
            <path d="M96.2 115.5 L97.6 105 L97.8 77 C96.4 76.4 96.4 74.8 97.8 74.2 C94.2 70.6 93.8 66.0 96.4 61.6 C98.2 58.6 99.3 55.2 100 49.0 C100.7 55.2 101.8 58.6 103.6 61.6 C106.2 66.0 105.8 70.6 102.2 74.2 C103.6 74.8 103.6 76.4 102.2 77 L102.4 105 L103.8 115.5 Z" fill="url(#ac-gold-hand)" stroke="#6d5224" stroke-width="0.35" stroke-linejoin="round"/>
            <circle cx="100" cy="100" r="6.2" fill="url(#ac-gold-hand)" stroke="#6d5224" stroke-width="0.35"/>
          </g>
          <g class="ac-hand-group ac-minute" filter="url(#ac-sh-min-y)">
            <path d="M96.8 117.5 L98.0 105 L98.3 56.5 C97.0 55.9 97.0 54.4 98.3 53.8 C95.6 50.8 95.6 46.8 97.7 43.2 C99.0 40.8 99.6 34.8 100 24.5 C100.4 34.8 101.0 40.8 102.3 43.2 C104.4 46.8 104.4 50.8 101.7 53.8 C103.0 54.4 103.0 55.9 101.7 56.5 L102.0 105 L103.2 117.5 Z" fill="url(#ac-gold-hand)" stroke="#6d5224" stroke-width="0.3" stroke-linejoin="round"/>
            <circle cx="100" cy="100" r="5.0" fill="url(#ac-gold-hand)" stroke="#6d5224" stroke-width="0.3"/>
          </g>
          <g class="ac-hand-group ac-second" filter="url(#ac-sh-sec-y)">
            <line x1="100" y1="22" x2="100" y2="104" stroke="url(#ac-gold-hand)" stroke-width="1.35" stroke-linecap="round"/>
            <rect x="98.6" y="100" width="2.8" height="22" rx="0.4" fill="url(#ac-gold-hand)" stroke="#6d5224" stroke-width="0.25"/>
            <circle cx="100" cy="100" r="2.8" fill="url(#ac-gold-hand)"/>
          </g>
          <circle cx="100" cy="100" r="4.3" fill="url(#ac-cap-gold)" stroke="#5b4319" stroke-width="0.4"/>
        </svg>`;
    }

    if (modelId === 'oak') {
      // Exact 1:1 match to Minimalist Oak Wood clock:
      // - Crisp flat matte-white rectangular baton hour & minute hands with squared tails past pivot
      // - Authentic 2-hand face by default (optional thin crisp white second hand via S toggle)
      // - Small glossy jet-black domed center pin
      return `
        <svg class="ac-hands-svg" viewBox="0 0 200 200" aria-hidden="true">
          <defs>
            <linearGradient id="ac-white-hand" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#e8edf2"/>
              <stop offset="50%" stop-color="#ffffff"/>
              <stop offset="100%" stop-color="#dce3ea"/>
            </linearGradient>
            <radialGradient id="ac-cap-oak" cx="35%" cy="32%" r="65%">
              <stop offset="0%" stop-color="#52525b"/>
              <stop offset="45%" stop-color="#18181b"/>
              <stop offset="100%" stop-color="#050506"/>
            </radialGradient>
            <filter id="ac-sh-hr-o" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.0" dy="1.8" stdDeviation="1.3" flood-color="#3b2610" flood-opacity="0.34"/>
            </filter>
            <filter id="ac-sh-min-o" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.4" dy="2.4" stdDeviation="1.5" flood-color="#3b2610" flood-opacity="0.32"/>
            </filter>
            <filter id="ac-sh-sec-o" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="1.4" dy="2.2" stdDeviation="1.1" flood-color="#3b2610" flood-opacity="0.28"/>
            </filter>
          </defs>
          <g class="ac-hand-group ac-hour" filter="url(#ac-sh-hr-o)">
            <rect x="96.5" y="51" width="7.0" height="67" rx="0.7" fill="url(#ac-white-hand)"/>
          </g>
          <g class="ac-hand-group ac-minute" filter="url(#ac-sh-min-o)">
            <rect x="97.1" y="27" width="5.8" height="92" rx="0.6" fill="url(#ac-white-hand)"/>
          </g>
          <g class="ac-hand-group ac-second" filter="url(#ac-sh-sec-o)">
            <rect x="99.25" y="22" width="1.5" height="99" rx="0.4" fill="#ffffff"/>
            <circle cx="100" cy="100" r="2.6" fill="#ffffff"/>
          </g>
          <circle cx="100" cy="100" r="2.9" fill="url(#ac-cap-oak)"/>
        </svg>`;
    }

    // 'quartz' — Exact 1:1 match to Classic Oil-Rubbed Bronze QUARTZ clock:
    // - Matte black classic pear/spade hour & minute hands
    // - Iconic thin matte black second hand with bold flat rectangular counterweight bar
    // - Glossy jet-black center cap
    return `
      <svg class="ac-hands-svg" viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <filter id="ac-sh-hr-q" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="1.0" dy="1.8" stdDeviation="1.2" flood-color="#000" flood-opacity="0.33"/>
          </filter>
          <filter id="ac-sh-min-q" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="1.4" dy="2.4" stdDeviation="1.4" flood-color="#000" flood-opacity="0.30"/>
          </filter>
          <filter id="ac-sh-sec-q" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="1.5" dy="2.5" stdDeviation="1.1" flood-color="#000" flood-opacity="0.26"/>
          </filter>
          <radialGradient id="ac-cap-black" cx="35%" cy="32%" r="65%">
            <stop offset="0%" stop-color="#52525b"/>
            <stop offset="42%" stop-color="#18181b"/>
            <stop offset="100%" stop-color="#09090b"/>
          </radialGradient>
        </defs>
        <g class="ac-hand-group ac-hour" filter="url(#ac-sh-hr-q)">
          <path d="M98.3 103 L98.5 76 C94.6 72.8 94.3 67.6 97.2 63.6 C98.7 61.5 99.6 58.2 100 51.5 C100.4 58.2 101.3 61.5 102.8 63.6 C105.7 67.6 105.4 72.8 101.5 76 L101.7 103 Z" fill="#111113"/>
          <circle cx="100" cy="100" r="5.0" fill="#111113"/>
        </g>
        <g class="ac-hand-group ac-minute" filter="url(#ac-sh-min-q)">
          <path d="M98.5 103 L98.8 60 C95.2 57.0 95.1 52.0 97.6 48.2 C99.0 46.0 99.6 41.2 100 30.5 C100.4 41.2 101.0 46.0 102.4 48.2 C104.9 52.0 104.8 57.0 101.2 60 L101.5 103 Z" fill="#0d0e11"/>
          <circle cx="100" cy="100" r="4.2" fill="#0d0e11"/>
        </g>
        <g class="ac-hand-group ac-second" filter="url(#ac-sh-sec-q)">
          <line x1="100" y1="27" x2="100" y2="103" stroke="#111113" stroke-width="1.35" stroke-linecap="round"/>
          <rect x="98.1" y="100" width="3.8" height="26" rx="0.5" fill="#111113"/>
          <circle cx="100" cy="100" r="2.8" fill="#111113"/>
        </g>
        <circle cx="100" cy="100" r="4.0" fill="url(#ac-cap-black)"/>
      </svg>`;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  class AnalogWallClock {
    constructor(container, options = {}) {
      this.container = container;
      this.assetBase = options.assetBase || '/clocks';
      this.onVisibilityChange = options.onVisibilityChange || (() => {});

      const defaultSweep = Object.fromEntries(CLOCK_MODELS.map((m) => [m.id, m.defaultSweep]));
      const defaultSecond = Object.fromEntries(CLOCK_MODELS.map((m) => [m.id, m.defaultSecond]));
      const saved = this._loadState();
      this.visible = Boolean(saved.visible);
      this.style = CLOCK_MODELS.some((m) => m.id === saved.style) ? saved.style : 'vintage';
      this.size = clamp(Number(saved.size) || DEFAULT_SIZE, MIN_SIZE, MAX_SIZE);
      // Store position as fractions of viewport so clock stays pinned neatly across resizes
      this.x = typeof saved.x === 'number' ? saved.x : null;
      this.y = typeof saved.y === 'number' ? saved.y : null;
      this.sweepMap = { ...defaultSweep, ...(saved.sweepMap || {}) };
      this.secondMap = { ...defaultSecond, ...(saved.secondMap || {}) };

      this._rafId = null;
      this._tickTimer = null;
      this._dragState = null;
      this._resizeState = null;
      this._lastSecTick = -1;

      this._onResizeBound = () => this._clampPosition();
      this._buildUI();
      this._applyModel(this.style, false);
      this._applySize(this.size, false);
      this._applyInitialPos();
      this._syncVisibility();
      window.addEventListener('resize', this._onResizeBound);
    }

    _loadState() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
      } catch {
        return {};
      }
    }

    _saveState() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          visible: this.visible,
          style: this.style,
          size: this.size,
          x: this.x,
          y: this.y,
          sweepMap: this.sweepMap,
          secondMap: this.secondMap,
        }));
      } catch {}
    }

    _buildUI() {
      this.container.innerHTML = '';
      this.container.className = 'analog-clock-root hidden';

      this.card = document.createElement('div');
      this.card.className = 'analog-clock-widget';
      this.card.setAttribute('role', 'region');
      this.card.setAttribute('aria-label', 'Physical analog wall clock');

      this.faceWrap = document.createElement('div');
      this.faceWrap.className = 'ac-face-wrap';
      this.faceWrap.title = 'Drag to move · Shift+Scroll to resize';

      this.dialImg = document.createElement('img');
      this.dialImg.className = 'ac-dial-img';
      this.dialImg.draggable = false;
      this.dialImg.alt = 'Analog clock dial';

      this.handsMount = document.createElement('div');
      this.handsMount.className = 'ac-hands-mount';

      this.faceWrap.append(this.dialImg, this.handsMount);

      // Subtle corner resize handle (visible on hover)
      this.resizeHandle = document.createElement('button');
      this.resizeHandle.type = 'button';
      this.resizeHandle.className = 'ac-resize-handle';
      this.resizeHandle.title = 'Drag to resize clock';
      this.resizeHandle.setAttribute('aria-label', 'Resize clock');
      this.resizeHandle.innerHTML = '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M11 5L5 11M11 9L9 11"/></svg>';

      // Compact floating hover controls (switches all 3 models, size, sweep/tick, second hand, close)
      this.controls = document.createElement('div');
      this.controls.className = 'ac-controls';

      this.styleBtns = new Map();
      for (const m of CLOCK_MODELS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ac-style-btn';
        b.dataset.clockStyle = m.id;
        b.title = m.label;
        b.innerHTML = `<img src="${this.assetBase}/${m.file}" alt="${m.label}" draggable="false" />`;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          this.setStyle(m.id);
        });
        this.controls.appendChild(b);
        this.styleBtns.set(m.id, b);
      }

      const sep1 = document.createElement('span'); sep1.className = 'ac-ctrl-sep';
      const minusBtn = document.createElement('button');
      minusBtn.type = 'button'; minusBtn.className = 'ac-ctrl-btn'; minusBtn.textContent = '−'; minusBtn.title = 'Smaller';
      minusBtn.addEventListener('click', (e) => { e.stopPropagation(); this.setSize(this.size - 24); });

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button'; plusBtn.className = 'ac-ctrl-btn'; plusBtn.textContent = '+'; plusBtn.title = 'Larger';
      plusBtn.addEventListener('click', (e) => { e.stopPropagation(); this.setSize(this.size + 24); });

      this.sweepBtn = document.createElement('button');
      this.sweepBtn.type = 'button'; this.sweepBtn.className = 'ac-ctrl-btn ac-ctrl-text';
      this.sweepBtn.title = 'Toggle Tick / Smooth Sweep movement';
      this.sweepBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.sweepMap[this.style] = !this.sweepMap[this.style];
        this._syncControlStates();
        this._restartClockLoop();
        this._saveState();
      });

      this.secBtn = document.createElement('button');
      this.secBtn.type = 'button'; this.secBtn.className = 'ac-ctrl-btn ac-ctrl-text';
      this.secBtn.textContent = 'S';
      this.secBtn.title = 'Toggle second hand';
      this.secBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.secondMap[this.style] = !this.secondMap[this.style];
        this._syncControlStates();
        this._updateHands(true);
        this._saveState();
      });

      const sep2 = document.createElement('span'); sep2.className = 'ac-ctrl-sep';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button'; closeBtn.className = 'ac-ctrl-btn ac-close-btn'; closeBtn.textContent = '×'; closeBtn.title = 'Hide clock';
      closeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.setVisible(false); });

      this.controls.append(sep1, minusBtn, plusBtn, this.sweepBtn, this.secBtn, sep2, closeBtn);
      this.card.append(this.faceWrap, this.resizeHandle, this.controls);
      this.container.appendChild(this.card);

      this._bindInteractions();
    }

    _bindInteractions() {
      // Drag to reposition anywhere
      this.faceWrap.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const rect = this.card.getBoundingClientRect();
        this._dragState = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origLeft: rect.left,
          origTop: rect.top,
        };
        this.faceWrap.setPointerCapture(e.pointerId);
        this.card.classList.add('dragging');
      });
      this.faceWrap.addEventListener('pointermove', (e) => {
        if (!this._dragState || e.pointerId !== this._dragState.id) return;
        const left = this._dragState.origLeft + (e.clientX - this._dragState.startX);
        const top = this._dragState.origTop + (e.clientY - this._dragState.startY);
        this._setPosPixels(left, top, false);
      });
      const endDrag = (e) => {
        if (!this._dragState || (e && e.pointerId !== this._dragState.id)) return;
        this._dragState = null;
        this.card.classList.remove('dragging');
        this._saveState();
      };
      this.faceWrap.addEventListener('pointerup', endDrag);
      this.faceWrap.addEventListener('pointercancel', endDrag);

      // Corner drag to resize
      this.resizeHandle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        this._resizeState = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origSize: this.size,
        };
        this.resizeHandle.setPointerCapture(e.pointerId);
        this.card.classList.add('resizing');
      });
      this.resizeHandle.addEventListener('pointermove', (e) => {
        if (!this._resizeState || e.pointerId !== this._resizeState.id) return;
        const delta = Math.max(e.clientX - this._resizeState.startX, e.clientY - this._resizeState.startY);
        this._applySize(clamp(Math.round(this._resizeState.origSize + delta), MIN_SIZE, MAX_SIZE), false);
      });
      const endResize = (e) => {
        if (!this._resizeState || (e && e.pointerId !== this._resizeState.id)) return;
        this._resizeState = null;
        this.card.classList.remove('resizing');
        this._saveState();
      };
      this.resizeHandle.addEventListener('pointerup', endResize);
      this.resizeHandle.addEventListener('pointercancel', endResize);

      // Shift+Wheel quick resize
      this.card.addEventListener('wheel', (e) => {
        if (!e.shiftKey) return;
        e.preventDefault();
        this.setSize(this.size + (e.deltaY < 0 ? 16 : -16));
      }, { passive: false });
    }

    _applyModel(id, save = true) {
      const model = CLOCK_MODELS.find((m) => m.id === id) || CLOCK_MODELS[0];
      this.style = model.id;
      this.card.dataset.clockStyle = model.id;
      this.dialImg.src = `${this.assetBase}/${model.file}`;
      this.dialImg.alt = `${model.label} wall clock`;
      this.handsMount.innerHTML = buildHandsSvg(model.id);
      this._hourEl = this.handsMount.querySelector('.ac-hour');
      this._minEl = this.handsMount.querySelector('.ac-minute');
      this._secEl = this.handsMount.querySelector('.ac-second');
      this._syncControlStates();
      this._updateHands(true);
      this._restartClockLoop();
      if (save) this._saveState();
    }

    _syncControlStates() {
      this.styleBtns.forEach((b, id) => b.classList.toggle('active', id === this.style));
      const isSweep = Boolean(this.sweepMap[this.style]);
      const showSec = Boolean(this.secondMap[this.style]);
      this.sweepBtn.textContent = isSweep ? 'SWP' : 'TCK';
      this.sweepBtn.classList.toggle('active', isSweep);
      this.secBtn.classList.toggle('active', showSec);
      if (this._secEl) this._secEl.style.display = showSec ? '' : 'none';
    }

    _applySize(px, save = true) {
      this.size = clamp(Math.round(px), MIN_SIZE, MAX_SIZE);
      this.card.style.width = `${this.size}px`;
      this.card.style.height = `${this.size}px`;
      this._clampPosition();
      if (save) this._saveState();
    }

    _applyInitialPos() {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      if (this.x === null || this.y === null) {
        // Default: neatly tucked in top-left corner below the room topbar
        this._setPosPixels(14, 54, false);
      } else {
        this._setPosPixels(this.x * vw, this.y * vh, false);
      }
    }

    _setPosPixels(left, top, save = true) {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const maxL = Math.max(4, vw - this.size - 4);
      const maxT = Math.max(4, vh - this.size - 4);
      const cl = clamp(Math.round(left), 4, maxL);
      const ct = clamp(Math.round(top), 4, maxT);
      this.card.style.left = `${cl}px`;
      this.card.style.top = `${ct}px`;
      // Flip hover control pill above clock if near bottom dock
      this.card.classList.toggle('controls-above', ct + this.size + 48 > vh);
      this.x = cl / vw;
      this.y = ct / vh;
      if (save) this._saveState();
    }

    _clampPosition() {
      if (this.x === null || this.y === null) return;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      this._setPosPixels(this.x * vw, this.y * vh, false);
    }

    _updateHands(force = false) {
      if (!this._hourEl || !this._minEl) return;
      const now = new Date();
      const ms = now.getMilliseconds();
      const s = now.getSeconds();
      const m = now.getMinutes();
      const h = now.getHours() % 12;
      const isSweep = Boolean(this.sweepMap[this.style]);

      if (!force && !isSweep && s === this._lastSecTick) return;
      this._lastSecTick = s;

      const secVal = isSweep ? s + ms / 1000 : s;
      const minVal = m + (isSweep ? secVal / 60 : s / 60);
      const hrVal = h + minVal / 60;

      const secDeg = secVal * 6;
      const minDeg = minVal * 6;
      const hrDeg = hrVal * 30;

      const hrStr = hrDeg.toFixed(2);
      if (force || hrStr !== this._lastHrDeg) {
        this._lastHrDeg = hrStr;
        this._hourEl.setAttribute('transform', `rotate(${hrStr} 100 100)`);
      }
      const minStr = minDeg.toFixed(2);
      if (force || minStr !== this._lastMinDeg) {
        this._lastMinDeg = minStr;
        this._minEl.setAttribute('transform', `rotate(${minStr} 100 100)`);
      }
      if (this._secEl && this.secondMap[this.style]) {
        const secStr = secDeg.toFixed(2);
        if (force || secStr !== this._lastSecDeg) {
          this._lastSecDeg = secStr;
          this._secEl.setAttribute('transform', `rotate(${secStr} 100 100)`);
        }
      }

      // Accessible live readout updated at most once per second (never at 60fps!)
      if (force || s !== this._lastAriaSec) {
        this._lastAriaSec = s;
        const pad = (n) => String(n).padStart(2, '0');
        this.card.setAttribute('aria-label', `Clock ${pad(now.getHours())}:${pad(m)}:${pad(s)} — drag to move`);
      }
    }

    _stopClockLoop() {
      if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = null; }
      if (this._tickTimer) { clearInterval(this._tickTimer); this._tickTimer = null; }
    }

    _restartClockLoop() {
      this._stopClockLoop();
      if (!this.visible || document.hidden) return;
      if (!this._onVisBound) {
        this._onVisBound = () => {
          if (document.hidden) this._stopClockLoop();
          else if (this.visible) this._restartClockLoop();
        };
        document.addEventListener('visibilitychange', this._onVisBound);
      }
      this._lastSecTick = -1;
      this._lastAriaSec = -1;
      this._updateHands(true);

      const showSec = Boolean(this.secondMap[this.style]);
      if (this.sweepMap[this.style] && showSec) {
        let lastFrameTs = 0;
        const frame = (ts) => {
          if (!this.visible || document.hidden) { this._rafId = null; return; }
          if (ts - lastFrameTs >= 32) {
            lastFrameTs = ts;
            this._updateHands(true);
          }
          this._rafId = requestAnimationFrame(frame);
        };
        this._rafId = requestAnimationFrame(frame);
      } else {
        this._tickTimer = setInterval(() => this._updateHands(false), showSec ? 250 : 1000);
      }
    }

    _syncVisibility() {
      this.container.classList.toggle('hidden', !this.visible);
      if (this.visible) {
        this._clampPosition();
        this._restartClockLoop();
      } else {
        this._stopClockLoop();
      }
      this.onVisibilityChange(this.visible);
    }

    /* ==================== Public API ==================== */
    toggle() { this.setVisible(!this.visible); }
    setVisible(v) {
      this.visible = Boolean(v);
      this._syncVisibility();
      this._saveState();
    }
    setStyle(id) { this._applyModel(id, true); }
    setSize(px) { this._applySize(px, true); }
    getState() {
      return {
        visible: this.visible,
        style: this.style,
        size: this.size,
        sweep: Boolean(this.sweepMap[this.style]),
        showSecond: Boolean(this.secondMap[this.style]),
      };
    }
    destroy() {
      this._stopClockLoop();
      window.removeEventListener('resize', this._onResizeBound);
      if (this._onVisBound) {
        document.removeEventListener('visibilitychange', this._onVisBound);
        this._onVisBound = null;
      }
    }
  }

  global.AnalogWallClock = AnalogWallClock;
  global.ANALOG_CLOCK_MODELS = CLOCK_MODELS;
})(window);
