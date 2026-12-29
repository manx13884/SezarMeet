/* SezarMeet Custom UI Controls — Zero Native Browser/OS Chrome
 * Provides:
 *  - SezarSelect: custom portal dropdown auto-enhancing every <select> (keeps underlying <select> synced)
 *  - SezarPrompt / SezarAlert: themed in-app dialogs replacing prompt()/alert()
 *  - SezarRange: progress-filled custom range slider tracking
 *  - SezarStepper: custom [- | value | +] numeric input controls
 *  - SezarSearch: custom search input icon + themed clear button
 *  - SezarDisclosure: animated custom collapsible panels replacing <details>/<summary>
 *  - SezarTooltip: instant glass tooltips replacing delayed OS title tooltips
 *  - SezarContextMenu: rich custom right-click menu everywhere (replaces OS/WebView menu)
 *  - SezarColorPicker: in-app HSV + Hex color picker replacing OS <input type="color">
 */
(function (global) {
  'use strict';

  const CHEVRON_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
  const CHECK_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  const SEARCH_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
  const EYE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  const CTX_ICONS = {
    copy: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    cut: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>',
    paste: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>',
    selectAll: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 2"/></svg>',
    reply: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>',
    edit: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    trash: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
    undo: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
    redo: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
    pin: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg>',
    micOff: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/></svg>',
    sun: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>',
    settings: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z"/></svg>',
    grid: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>',
    target: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>',
    zoom: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16" y2="16"/></svg>',
    link: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    flip: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    sound: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
    clock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    plus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    minus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    eyeOff: EYE_OFF_SVG,
    check: CHECK_SVG,
  };

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function placeFloating(el, rect, preferAbove = false, gap = 5, matchWidth = false) {
    el.style.visibility = 'hidden';
    el.style.display = 'block';
    if (matchWidth) el.style.minWidth = `${Math.max(110, Math.round(rect.width))}px`;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const er = el.getBoundingClientRect();
    let left = rect.left;
    if (left + er.width > vw - 8) left = Math.max(8, vw - er.width - 8);
    if (left < 8) left = 8;

    const spaceBelow = vh - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    let top;
    if ((preferAbove && spaceAbove >= Math.min(er.height, 140)) || (spaceBelow < er.height && spaceAbove > spaceBelow)) {
      top = Math.max(8, rect.top - er.height - gap);
      el.dataset.placement = 'top';
    } else {
      top = Math.min(vh - er.height - 8, rect.bottom + gap);
      el.dataset.placement = 'bottom';
    }
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(Math.max(8, top))}px`;
    el.style.visibility = 'visible';
  }

  /* ==================== 1. CUSTOM IN-APP PROMPT & ALERT MODALS ==================== */
  function promptDialog({
    title = 'Input',
    message = '',
    placeholder = '',
    value = '',
    inputType = 'text',
    minLength = 0,
    maxLength = 128,
    okText = 'Save',
    cancelText = 'Cancel',
    danger = false,
  } = {}) {
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop confirm-backdrop';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');

      const card = document.createElement('div');
      card.className = 'modal confirm-card';

      const head = document.createElement('div');
      head.className = 'modal-header';
      const h3 = document.createElement('h3');
      h3.textContent = title;
      const closeX = document.createElement('button');
      closeX.type = 'button';
      closeX.className = 'wb-btn';
      closeX.textContent = '×';
      head.append(h3, closeX);

      const frag = document.createDocumentFragment();
      if (message) {
        const p = document.createElement('p');
        p.className = 'muted-text confirm-msg';
        p.textContent = message;
        frag.appendChild(p);
      }

      const inputGroup = document.createElement('div');
      inputGroup.className = 'input-group';
      const input = document.createElement('input');
      input.className = `input${inputType === 'password' ? ' mono' : ''}`;
      input.type = inputType;
      input.placeholder = placeholder;
      input.value = value;
      input.maxLength = maxLength;
      input.autocomplete = inputType === 'password' ? 'new-password' : 'off';
      inputGroup.appendChild(input);

      if (inputType === 'password') {
        const eye = document.createElement('button');
        eye.type = 'button';
        eye.className = 'icon-btn';
        eye.innerHTML = EYE_SVG;
        eye.setAttribute('aria-label', 'Show or hide password');
        eye.addEventListener('click', () => {
          const isPw = input.type === 'password';
          input.type = isPw ? 'text' : 'password';
          eye.innerHTML = isPw ? EYE_OFF_SVG : EYE_SVG;
        });
        inputGroup.appendChild(eye);
      }

      const errEl = document.createElement('div');
      errEl.className = 'sz-inline-err hidden';

      const actions = document.createElement('div');
      actions.className = 'confirm-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary btn-xs';
      cancelBtn.textContent = cancelText;
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = `btn btn-xs ${danger ? 'btn-danger' : 'btn-primary'}`;
      okBtn.textContent = okText;
      actions.append(cancelBtn, okBtn);

      card.append(head, frag, inputGroup, errEl, actions);
      backdrop.appendChild(card);
      document.body.appendChild(backdrop);

      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKey);
        backdrop.remove();
        resolve(val);
      };
      const trySubmit = () => {
        const v = input.value;
        if (minLength > 0 && v.length < minLength) {
          errEl.textContent = `Must be at least ${minLength} characters.`;
          errEl.classList.remove('hidden');
          input.focus();
          return;
        }
        done(v);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); trySubmit(); }
      };
      input.addEventListener('input', () => errEl.classList.add('hidden'));
      closeX.addEventListener('click', () => done(null));
      cancelBtn.addEventListener('click', () => done(null));
      okBtn.addEventListener('click', trySubmit);
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(null); });
      document.addEventListener('keydown', onKey);
      setTimeout(() => { input.focus(); input.select(); }, 20);
    });
  }

  function alertDialog({ title = 'Notice', message = '', okText = 'OK' } = {}) {
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop confirm-backdrop';
      backdrop.setAttribute('role', 'alertdialog');
      backdrop.setAttribute('aria-modal', 'true');

      const card = document.createElement('div');
      card.className = 'modal confirm-card';
      const head = document.createElement('div');
      head.className = 'modal-header';
      const h3 = document.createElement('h3');
      h3.textContent = title;
      const closeX = document.createElement('button');
      closeX.type = 'button';
      closeX.className = 'wb-btn';
      closeX.textContent = '×';
      head.append(h3, closeX);

      const p = document.createElement('p');
      p.className = 'muted-text confirm-msg';
      p.textContent = message;
      const actions = document.createElement('div');
      actions.className = 'confirm-actions';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn-primary btn-xs';
      okBtn.textContent = okText;
      actions.appendChild(okBtn);
      card.append(head, p, actions);
      backdrop.appendChild(card);
      document.body.appendChild(backdrop);

      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKey);
        backdrop.remove();
        resolve();
      };
      const onKey = (e) => {
        if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); done(); }
      };
      closeX.addEventListener('click', done);
      okBtn.addEventListener('click', done);
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(); });
      document.addEventListener('keydown', onKey);
      okBtn.focus();
    });
  }

  /* ==================== 2. CUSTOM PORTAL SELECT DROPDOWN ==================== */
  let activeSelectCtrl = null;

  function closeActiveSelect() {
    if (!activeSelectCtrl) return;
    activeSelectCtrl.close();
    activeSelectCtrl = null;
  }

  function enhanceSelect(select) {
    if (!(select instanceof HTMLSelectElement)) return null;
    if (select.dataset.szSelect === '1' || select.dataset.native === 'true' || select.multiple) return null;
    select.dataset.szSelect = '1';

    const wrap = document.createElement('div');
    wrap.className = 'sz-select';
    if (select.classList.contains('chess-select')) wrap.classList.add('sz-select-compact', 'sz-select-chess');
    if (select.classList.contains('wb-mini-select')) wrap.classList.add('sz-select-compact', 'sz-select-wb');
    if (select.id) wrap.dataset.for = select.id;
    if (select.dataset.el) wrap.dataset.forEl = select.dataset.el;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'sz-select-trigger';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (select.title) {
      trigger.setAttribute('title', select.title);
      select.removeAttribute('title');
    }

    const labelSpan = document.createElement('span');
    labelSpan.className = 'sz-select-value';
    const caret = document.createElement('span');
    caret.className = 'sz-select-caret';
    caret.innerHTML = CHEVRON_SVG;
    trigger.append(labelSpan, caret);

    // Move select inside wrapper, kept synced for forms/tests/accessibility
    select.parentNode?.insertBefore(wrap, select);
    wrap.append(select, trigger);
    select.classList.add('sz-select-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    // Sync label clicks to custom trigger
    if (select.id) {
      document.querySelectorAll(`label[for="${select.id}"]`).forEach((lbl) => {
        lbl.addEventListener('click', (e) => {
          e.preventDefault();
          trigger.focus();
          if (!select.disabled) open();
        });
      });
    }

    let menuEl = null;
    let activeIdx = -1;
    let typeBuf = '';
    let typeTimer = null;

    const syncLabel = () => {
      const opt = select.options[select.selectedIndex] || select.options[0];
      labelSpan.textContent = opt ? opt.textContent : 'Select…';
      trigger.disabled = Boolean(select.disabled);
      wrap.classList.toggle('disabled', Boolean(select.disabled));
    };

    const close = () => {
      if (menuEl) { menuEl.remove(); menuEl = null; }
      wrap.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
      if (activeSelectCtrl === ctrl) activeSelectCtrl = null;
    };

    const setHighlight = (idx) => {
      if (!menuEl) return;
      const items = Array.from(menuEl.querySelectorAll('.sz-select-opt:not(:disabled)'));
      if (!items.length) return;
      activeIdx = clamp(idx, 0, items.length - 1);
      items.forEach((it, i) => it.classList.toggle('focused', i === activeIdx));
      items[activeIdx].scrollIntoView({ block: 'nearest' });
    };

    const commitValue = (val) => {
      const changed = select.value !== val;
      select.value = val;
      syncLabel();
      close();
      if (changed) {
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      trigger.focus();
    };

    const open = () => {
      if (select.disabled) return;
      closeActiveContextMenu();
      closeActiveColorPicker();
      if (menuEl) { close(); return; }
      closeActiveSelect();

      menuEl = document.createElement('div');
      menuEl.className = 'sz-select-menu';
      menuEl.setAttribute('role', 'listbox');
      if (wrap.classList.contains('sz-select-compact')) menuEl.classList.add('compact');

      const opts = Array.from(select.options);
      if (!opts.length) {
        const empty = document.createElement('div');
        empty.className = 'sz-select-empty';
        empty.textContent = 'No options';
        menuEl.appendChild(empty);
      } else {
        opts.forEach((opt) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `sz-select-opt${opt.value === select.value ? ' selected' : ''}`;
          btn.setAttribute('role', 'option');
          btn.setAttribute('aria-selected', opt.value === select.value ? 'true' : 'false');
          btn.dataset.value = opt.value;
          btn.disabled = Boolean(opt.disabled);

          const chk = document.createElement('span');
          chk.className = 'sz-select-check';
          chk.innerHTML = opt.value === select.value ? CHECK_SVG : '';
          const txt = document.createElement('span');
          txt.className = 'sz-select-opt-text';
          txt.textContent = opt.textContent;
          btn.append(chk, txt);

          btn.addEventListener('mousedown', (ev) => {
            // Prevent blur of whiteboard inline text editor before option click commits!
            ev.preventDefault();
          });
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (!btn.disabled) commitValue(opt.value);
          });
          btn.addEventListener('mouseenter', () => {
            const enabled = Array.from(menuEl.querySelectorAll('.sz-select-opt:not(:disabled)'));
            const i = enabled.indexOf(btn);
            if (i >= 0) setHighlight(i);
          });
          menuEl.appendChild(btn);
        });
      }

      document.body.appendChild(menuEl);
      wrap.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
      placeFloating(menuEl, trigger.getBoundingClientRect(), false, 4, true);

      const enabled = Array.from(menuEl.querySelectorAll('.sz-select-opt:not(:disabled)'));
      const selIdx = enabled.findIndex((b) => b.classList.contains('selected'));
      setHighlight(selIdx >= 0 ? selIdx : 0);
      activeSelectCtrl = ctrl;
    };

    const ctrl = { close, sync: syncLabel };

    trigger.addEventListener('mousedown', (e) => {
      if (wrap.classList.contains('sz-select-wb')) e.preventDefault();
    });
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      open();
    });
    trigger.addEventListener('keydown', (e) => {
      if (select.disabled) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (menuEl) {
          const items = Array.from(menuEl.querySelectorAll('.sz-select-opt:not(:disabled)'));
          if (items[activeIdx]) commitValue(items[activeIdx].dataset.value);
          else close();
        } else {
          open();
        }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!menuEl) { open(); return; }
        setHighlight(activeIdx + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Home' && menuEl) {
        e.preventDefault(); setHighlight(0);
      } else if (e.key === 'End' && menuEl) {
        e.preventDefault(); setHighlight(999);
      } else if (e.key === 'Escape' && menuEl) {
        e.preventDefault(); e.stopPropagation(); close();
      } else if (e.key === 'Tab' && menuEl) {
        close();
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        typeBuf += e.key.toLowerCase();
        clearTimeout(typeTimer);
        typeTimer = setTimeout(() => { typeBuf = ''; }, 550);
        if (menuEl) {
          const items = Array.from(menuEl.querySelectorAll('.sz-select-opt:not(:disabled)'));
          const hit = items.findIndex((it) => it.textContent.trim().toLowerCase().startsWith(typeBuf));
          if (hit >= 0) setHighlight(hit);
        }
      }
    });

    // Keep synced when app code sets select.value programmatically or repopulates options
    select.addEventListener('change', syncLabel);
    const valDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (valDesc && valDesc.get && valDesc.set) {
      Object.defineProperty(select, 'value', {
        configurable: true,
        get() { return valDesc.get.call(this); },
        set(v) {
          valDesc.set.call(this, v);
          syncLabel();
        },
      });
    }
    const disDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'disabled');
    if (disDesc && disDesc.get && disDesc.set) {
      Object.defineProperty(select, 'disabled', {
        configurable: true,
        get() { return disDesc.get.call(this); },
        set(v) {
          disDesc.set.call(this, v);
          syncLabel();
        },
      });
    }

    let syncQueued = false;
    const scheduleSync = () => {
      if (syncQueued) return;
      syncQueued = true;
      queueMicrotask(() => {
        syncQueued = false;
        syncLabel();
      });
    };
    const mo = new MutationObserver(scheduleSync);
    mo.observe(select, { childList: true, attributes: true, attributeFilter: ['disabled'] });
    syncLabel();
    return ctrl;
  }

  /* ==================== 3. CUSTOM RANGE SLIDER PROGRESS ==================== */
  function enhanceRange(input) {
    if (!(input instanceof HTMLInputElement) || input.type !== 'range' || input.dataset.szRange === '1') return;
    input.dataset.szRange = '1';
    input.classList.add('sz-range');
    const sync = () => {
      const min = Number(input.min || 0);
      const max = Number(input.max || 100);
      const val = Number(input.value || 0);
      const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
      input.style.setProperty('--sz-pct', `${clamp(pct, 0, 100)}%`);
    };
    input.addEventListener('input', sync);
    input.addEventListener('change', sync);
    sync();
  }

  /* ==================== 4. CUSTOM NUMERIC STEPPER (- | value | +) ==================== */
  function enhanceNumber(input) {
    if (!(input instanceof HTMLInputElement) || input.type !== 'number' || input.dataset.szNum === '1') return;
    input.dataset.szNum = '1';

    const wrap = document.createElement('div');
    wrap.className = 'sz-stepper';
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'sz-step-btn';
    minus.innerHTML = CTX_ICONS.minus;
    minus.setAttribute('aria-label', 'Decrease');

    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'sz-step-btn';
    plus.innerHTML = CTX_ICONS.plus;
    plus.setAttribute('aria-label', 'Increase');

    input.parentNode?.insertBefore(wrap, input);
    input.classList.add('sz-step-input');
    wrap.append(minus, input, plus);

    const step = (dir) => {
      const min = input.min !== '' ? Number(input.min) : -Infinity;
      const max = input.max !== '' ? Number(input.max) : Infinity;
      const st = input.step && input.step !== 'any' ? Number(input.step) : 1;
      const cur = Number(input.value || 0);
      const next = clamp(cur + dir * st, min, max);
      input.value = String(next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    minus.addEventListener('click', () => step(-1));
    plus.addEventListener('click', () => step(1));
  }

  /* ==================== 5. CUSTOM SEARCH INPUT WITH CLEAR BUTTON ==================== */
  function enhanceSearch(input) {
    if (!(input instanceof HTMLInputElement) || input.type !== 'search' || input.dataset.szSearch === '1') return;
    input.dataset.szSearch = '1';

    const wrap = document.createElement('div');
    wrap.className = 'sz-search-wrap';
    const ico = document.createElement('span');
    ico.className = 'sz-search-ico';
    ico.innerHTML = SEARCH_SVG;
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'sz-search-clear hidden';
    clearBtn.textContent = '×';
    clearBtn.setAttribute('aria-label', 'Clear search');

    input.parentNode?.insertBefore(wrap, input);
    input.classList.add('sz-search-input');
    wrap.append(ico, input, clearBtn);

    const sync = () => clearBtn.classList.toggle('hidden', !input.value);
    input.addEventListener('input', sync);
    clearBtn.addEventListener('click', () => {
      input.value = '';
      sync();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    });
    sync();
  }

  /* ==================== 6. CUSTOM DISCLOSURE PANELS (NO <details>/<summary>) ==================== */
  function bindDisclosures(root = document) {
    root.querySelectorAll('.sz-disclosure').forEach((box) => {
      if (box.dataset.szDisc === '1') return;
      box.dataset.szDisc = '1';
      const head = box.querySelector('.sz-disclosure-head');
      const body = box.querySelector('.sz-disclosure-body');
      if (!head || !body) return;
      head.addEventListener('click', () => {
        const open = box.classList.toggle('open');
        head.setAttribute('aria-expanded', open ? 'true' : 'false');
        body.classList.toggle('hidden', !open);
      });
    });
  }

  /* ==================== 7. CUSTOM GLASS TOOLTIP (REPLACES OS title=) ==================== */
  let tipEl = null;
  let tipTimer = null;
  let tipTarget = null;
  let tipVisible = false;
  let tipRemovedTitle = false;

  function hideTooltip() {
    if (!tipTimer && !tipTarget && !tipVisible) return;
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    if (tipTarget && tipRemovedTitle && tipTarget.dataset.szTip && !tipTarget.hasAttribute('title')) {
      tipTarget.setAttribute('title', tipTarget.dataset.szTip);
    }
    tipRemovedTitle = false;
    tipTarget = null;
    if (tipVisible && tipEl) {
      tipVisible = false;
      tipEl.classList.remove('visible');
    }
  }

  function showTooltip(el, text) {
    if (!text) return;
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'sz-tooltip';
      tipEl.setAttribute('role', 'tooltip');
      document.body.appendChild(tipEl);
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    tipEl.textContent = text;
    placeFloating(tipEl, r, true, 7, false);
    if (!tipVisible) {
      tipVisible = true;
      tipEl.classList.add('visible');
    }
  }

  function readTipText(el) {
    if (!(el instanceof Element)) return '';
    return el.getAttribute('title') || el.dataset.szTip || '';
  }

  function suppressNativeTitle(el, text) {
    if (!(el instanceof Element) || !text) return;
    if (el.hasAttribute('title')) {
      el.dataset.szTip = text;
      if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', text);
      el.removeAttribute('title');
      tipRemovedTitle = true;
    }
  }

  function initTooltips() {
    document.addEventListener('mouseover', (e) => {
      const raw = e.target;
      if (!(raw instanceof Element)) { hideTooltip(); return; }
      if (raw.tagName === 'CANVAS') { hideTooltip(); return; }
      const target = raw.closest('[title], [data-sz-tip]');
      if (!target) { hideTooltip(); return; }
      const text = readTipText(target);
      if (!text) { hideTooltip(); return; }
      if (target === tipTarget) return;
      hideTooltip();
      tipTarget = target;
      tipTimer = setTimeout(() => {
        tipTimer = null;
        if (tipTarget === target && document.body.contains(target)) {
          suppressNativeTitle(target, text);
          showTooltip(target, text);
        }
      }, 260);
    }, { capture: true, passive: true });
    document.addEventListener('focusin', (e) => {
      const raw = e.target;
      if (!(raw instanceof Element)) return;
      const target = raw.closest('[title], [data-sz-tip]');
      if (!target || !target.matches?.(':focus-visible')) return;
      const text = readTipText(target);
      if (!text) return;
      hideTooltip();
      tipTarget = target;
      suppressNativeTitle(target, text);
      showTooltip(target, text);
    }, { capture: true, passive: true });
    document.addEventListener('mouseout', (e) => {
      if (!tipTarget && !tipTimer) return;
      const rel = e.relatedTarget;
      if (tipTarget && rel instanceof Node && tipTarget.contains(rel)) return;
      hideTooltip();
    }, { capture: true, passive: true });
    ['pointerdown', 'wheel', 'scroll', 'blur'].forEach((evt) => {
      document.addEventListener(evt, hideTooltip, { capture: true, passive: true });
    });
  }

  /* ==================== 8. CUSTOM RIGHT-CLICK CONTEXT MENU ==================== */
  let ctxEl = null;
  const ctxProviders = []; // [{ priority, match(target, event) -> items[] | null }]

  function closeActiveContextMenu() {
    if (ctxEl) { ctxEl.remove(); ctxEl = null; }
  }

  function registerContextMenu(provider, priority = 10) {
    ctxProviders.push({ priority, provider });
    ctxProviders.sort((a, b) => b.priority - a.priority);
  }

  function buildEditableItems(target) {
    const isInput = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
    const isEditable = isInput || target.isContentEditable;
    if (!isEditable) return null;

    const isPassword = isInput && target.type === 'password';
    const ro = isInput && (target.readOnly || target.disabled);
    const hasSel = isInput
      ? (target.selectionEnd > target.selectionStart)
      : Boolean(global.getSelection?.()?.toString());
    const hasText = isInput ? target.value.length > 0 : Boolean(target.textContent);

    const execEdit = (cmd) => {
      target.focus();
      try { document.execCommand(cmd); } catch {}
    };
    const items = [];
    if (!ro) {
      items.push({
        label: 'Cut', icon: 'cut', shortcut: 'Ctrl+X', disabled: !hasSel || isPassword,
        onClick: async () => {
          if (isInput && !isPassword) {
            const sel = target.value.slice(target.selectionStart, target.selectionEnd);
            try { await navigator.clipboard.writeText(sel); } catch {}
            const s = target.selectionStart, e = target.selectionEnd;
            target.value = target.value.slice(0, s) + target.value.slice(e);
            target.setSelectionRange(s, s);
            target.dispatchEvent(new Event('input', { bubbles: true }));
          } else execEdit('cut');
        },
      });
    }
    items.push({
      label: 'Copy', icon: 'copy', shortcut: 'Ctrl+C', disabled: !hasSel || isPassword,
      onClick: async () => {
        const sel = isInput ? target.value.slice(target.selectionStart, target.selectionEnd) : (global.getSelection?.()?.toString() || '');
        if (!sel) return;
        try { await navigator.clipboard.writeText(sel); } catch { execEdit('copy'); }
      },
    });
    if (!ro) {
      items.push({
        label: 'Paste', icon: 'paste', shortcut: 'Ctrl+V',
        onClick: async () => {
          target.focus();
          try {
            const clip = await navigator.clipboard.readText();
            if (isInput) {
              const s = target.selectionStart ?? target.value.length;
              const e = target.selectionEnd ?? target.value.length;
              target.value = target.value.slice(0, s) + clip + target.value.slice(e);
              target.setSelectionRange(s + clip.length, s + clip.length);
              target.dispatchEvent(new Event('input', { bubbles: true }));
            } else {
              execEdit('insertText');
            }
          } catch { execEdit('paste'); }
        },
      });
    }
    items.push({ type: 'sep' });
    items.push({
      label: 'Select all', icon: 'selectAll', shortcut: 'Ctrl+A', disabled: !hasText,
      onClick: () => {
        target.focus();
        if (isInput) target.select();
        else execEdit('selectAll');
      },
    });
    return items;
  }

  function showContextMenu(x, y, items) {
    closeActiveContextMenu();
    closeActiveSelect();
    closeActiveColorPicker();
    hideTooltip();
    if (!Array.isArray(items) || !items.length) return;

    ctxEl = document.createElement('div');
    ctxEl.className = 'sz-ctx-menu';
    ctxEl.setAttribute('role', 'menu');

    const buttons = [];
    for (const item of items) {
      if (!item) continue;
      if (item.type === 'sep') {
        const sep = document.createElement('div');
        sep.className = 'sz-ctx-sep';
        ctxEl.appendChild(sep);
        continue;
      }
      if (item.type === 'header') {
        const hd = document.createElement('div');
        hd.className = 'sz-ctx-header';
        hd.textContent = item.label || '';
        ctxEl.appendChild(hd);
        continue;
      }
      if (item.type === 'react-row' && Array.isArray(item.emojis)) {
        const row = document.createElement('div');
        row.className = 'sz-ctx-react-row';
        item.emojis.forEach((em) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'sz-ctx-react-btn';
          b.textContent = em;
          b.addEventListener('click', () => { closeActiveContextMenu(); item.onPick?.(em); });
          row.appendChild(b);
        });
        ctxEl.appendChild(row);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sz-ctx-item${item.danger ? ' danger' : ''}${item.active ? ' active' : ''}`;
      btn.setAttribute('role', 'menuitem');
      btn.disabled = Boolean(item.disabled);

      const ico = document.createElement('span');
      ico.className = 'sz-ctx-ico';
      ico.innerHTML = item.checked ? CHECK_SVG : (CTX_ICONS[item.icon] || '');
      const lbl = document.createElement('span');
      lbl.className = 'sz-ctx-label';
      lbl.textContent = item.label || '';
      btn.append(ico, lbl);

      if (item.shortcut) {
        const sc = document.createElement('span');
        sc.className = 'sz-ctx-shortcut';
        sc.textContent = item.shortcut;
        btn.appendChild(sc);
      }
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (btn.disabled) return;
        closeActiveContextMenu();
        item.onClick?.();
      });
      ctxEl.appendChild(btn);
      if (!btn.disabled) buttons.push(btn);
    }

    document.body.appendChild(ctxEl);
    const rect = ctxEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = x;
    let top = y;
    if (left + rect.width > vw - 8) left = Math.max(8, vw - rect.width - 8);
    if (top + rect.height > vh - 8) top = Math.max(8, vh - rect.height - 8);
    ctxEl.style.left = `${Math.round(Math.max(8, left))}px`;
    ctxEl.style.top = `${Math.round(Math.max(8, top))}px`;
    if (buttons[0]) buttons[0].classList.add('focused');
  }

  function initContextMenus() {
    document.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const target = e.target;
      if (!(target instanceof Element)) return;

      // 1. Registered high-priority contextual providers (chat msg, wb, chess, clock, video tile, etc.)
      for (const { provider } of ctxProviders) {
        try {
          const items = provider(target, e);
          if (Array.isArray(items) && items.length) {
            showContextMenu(e.clientX, e.clientY, items);
            return;
          }
        } catch {}
      }

      // 2. Editable inputs / textareas
      const editableItems = buildEditableItems(target);
      if (editableItems) {
        showContextMenu(e.clientX, e.clientY, editableItems);
        return;
      }

      // 3. Selected text copy
      const sel = global.getSelection?.()?.toString().trim();
      if (sel) {
        showContextMenu(e.clientX, e.clientY, [
          {
            label: 'Copy selection', icon: 'copy', shortcut: 'Ctrl+C',
            onClick: async () => { try { await navigator.clipboard.writeText(sel); } catch {} },
          },
        ]);
        return;
      }

      // 4. Default clean SezarMeet app menu (no OS/WebView browser menu)
      const fallbackItems = [
        {
          label: `Theme: ${global.SezarTheme?.getResolved?.() === 'light' ? 'Switch to Dark' : 'Switch to Light'}`,
          icon: 'sun',
          onClick: () => global.SezarTheme?.setMode(global.SezarTheme?.getResolved?.() === 'light' ? 'dark' : 'light'),
        },
        {
          label: 'Settings',
          icon: 'settings',
          onClick: () => {
            const btn = document.getElementById('room-screen')?.classList.contains('hidden')
              ? document.getElementById('lobby-settings-btn')
              : document.getElementById('room-settings-btn');
            btn?.click();
          },
        },
      ];
      showContextMenu(e.clientX, e.clientY, fallbackItems);
    });
  }

  /* ==================== 9. CUSTOM HSV / HEX COLOR PICKER ==================== */
  let colorPickerEl = null;

  function closeActiveColorPicker() {
    if (colorPickerEl) { colorPickerEl.remove(); colorPickerEl = null; }
  }

  function hexToHsv(hex) {
    const clean = String(hex || '#181c24').replace('#', '').trim();
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
    const n = parseInt(full, 16) || 0;
    const r = ((n >> 16) & 255) / 255;
    const g = ((n >> 8) & 255) / 255;
    const b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    const s = max === 0 ? 0 : d / max;
    return { h, s, v: max };
  }

  function hsvToHex(h, s, v) {
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    const toH = (u) => Math.round(clamp((u + m) * 255, 0, 255)).toString(16).padStart(2, '0');
    return `#${toH(r)}${toH(g)}${toH(b)}`;
  }

  function openColorPicker(anchorEl, initialHex, onPick) {
    closeActiveColorPicker();
    closeActiveSelect();
    closeActiveContextMenu();

    let hsv = hexToHsv(initialHex);
    const pop = document.createElement('div');
    pop.className = 'sz-cp';
    pop.addEventListener('pointerdown', (e) => e.stopPropagation());
    pop.addEventListener('click', (e) => e.stopPropagation());

    const svCanvas = document.createElement('canvas');
    svCanvas.width = 188;
    svCanvas.height = 124;
    svCanvas.className = 'sz-cp-sv';

    const svWrap = document.createElement('div');
    svWrap.className = 'sz-cp-sv-wrap';
    const svThumb = document.createElement('div');
    svThumb.className = 'sz-cp-thumb';
    svWrap.append(svCanvas, svThumb);

    const hueTrack = document.createElement('div');
    hueTrack.className = 'sz-cp-hue';
    const hueThumb = document.createElement('div');
    hueThumb.className = 'sz-cp-hue-thumb';
    hueTrack.appendChild(hueThumb);

    const row = document.createElement('div');
    row.className = 'sz-cp-row';
    const swatch = document.createElement('div');
    swatch.className = 'sz-cp-swatch';
    const hexInput = document.createElement('input');
    hexInput.type = 'text';
    hexInput.className = 'input mono sz-cp-hex';
    hexInput.maxLength = 7;
    hexInput.value = hsvToHex(hsv.h, hsv.s, hsv.v);
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn btn-primary btn-xs';
    doneBtn.textContent = 'Done';
    row.append(swatch, hexInput, doneBtn);

    const presets = document.createElement('div');
    presets.className = 'sz-cp-presets';
    ['#181c24', '#ffffff', '#dc2626', '#ea580c', '#eab308', '#16a34a', '#0d9488', '#2563eb', '#7c3aed', '#db2777'].forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sz-cp-dot';
      b.style.background = c;
      b.addEventListener('click', () => {
        hsv = hexToHsv(c);
        render(true);
      });
      presets.appendChild(b);
    });

    pop.append(svWrap, hueTrack, row, presets);
    document.body.appendChild(pop);
    colorPickerEl = pop;

    const ctx = svCanvas.getContext('2d');
    const render = (emit = false) => {
      const w = svCanvas.width, h = svCanvas.height;
      ctx.fillStyle = hsvToHex(hsv.h, 1, 1);
      ctx.fillRect(0, 0, w, h);
      const wg = ctx.createLinearGradient(0, 0, w, 0);
      wg.addColorStop(0, '#fff');
      wg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = wg;
      ctx.fillRect(0, 0, w, h);
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, 'rgba(0,0,0,0)');
      bg.addColorStop(1, '#000');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      svThumb.style.left = `${hsv.s * 100}%`;
      svThumb.style.top = `${(1 - hsv.v) * 100}%`;
      hueThumb.style.left = `${(hsv.h / 360) * 100}%`;
      const hex = hsvToHex(hsv.h, hsv.s, hsv.v);
      swatch.style.background = hex;
      if (document.activeElement !== hexInput) hexInput.value = hex;
      if (emit) onPick?.(hex);
    };

    const bindDrag = (el, onMove) => {
      const calc = (e) => {
        const r = el.getBoundingClientRect();
        onMove(clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1));
      };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture?.(e.pointerId);
        calc(e);
        const move = (ev) => calc(ev);
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      });
    };

    bindDrag(svWrap, (nx, ny) => { hsv.s = nx; hsv.v = 1 - ny; render(true); });
    bindDrag(hueTrack, (nx) => { hsv.h = nx * 360; render(true); });
    hexInput.addEventListener('input', () => {
      const v = hexInput.value.trim();
      if (/^#[0-9a-f]{6}$/i.test(v)) { hsv = hexToHsv(v); render(true); }
    });
    doneBtn.addEventListener('click', closeActiveColorPicker);

    render(false);
    placeFloating(pop, anchorEl.getBoundingClientRect(), false, 6, false);
  }

  /* ==================== PASSWORD EYE TOGGLE ==================== */
  function enhancePassword(input) {
    if (!input || input.dataset.szPw === '1' || input.closest('.sz-pw-wrap')) return;
    input.dataset.szPw = '1';
    const wrap = document.createElement('div');
    wrap.className = 'sz-pw-wrap';
    const parent = input.parentNode;
    if (!parent) return;
    parent.insertBefore(wrap, input);
    wrap.appendChild(input);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sz-pw-toggle';
    btn.setAttribute('aria-label', 'Show password');
    btn.innerHTML = EYE_SVG;
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? EYE_OFF_SVG : EYE_SVG;
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
    wrap.appendChild(btn);
  }

  function initDeclarativeControls() {
    document.addEventListener('click', async (e) => {
      const tabBtn = e.target?.closest?.('[data-settings-tab]');
      if (tabBtn) {
        const modal = tabBtn.closest('.modal');
        if (!modal) return;
        const target = tabBtn.getAttribute('data-settings-tab');
        modal.querySelectorAll('[data-settings-tab]').forEach((b) => {
          b.classList.toggle('active', b === tabBtn);
        });
        modal.querySelectorAll('[data-settings-pane]').forEach((pane) => {
          pane.classList.toggle('hidden', pane.getAttribute('data-settings-pane') !== target);
        });
        return;
      }

      const copyBtn = e.target?.closest?.('[data-copy-target]');
      if (copyBtn) {
        const sel = copyBtn.getAttribute('data-copy-target');
        const el = sel ? document.getElementById(sel) : null;
        const text = (el?.value ?? el?.textContent ?? '').trim();
        if (!text || /^-{3,}$/.test(text)) return;
        try {
          if (window.desktopAPI?.copyText) await window.desktopAPI.copyText(text);
          else await navigator.clipboard.writeText(text);
          const prev = copyBtn.textContent;
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = prev; }, 1200);
        } catch {}
        return;
      }

      const trigBtn = e.target?.closest?.('[data-trigger-click]');
      if (trigBtn) {
        const targetId = trigBtn.getAttribute('data-trigger-click');
        const targetEl = targetId ? document.getElementById(targetId) : null;
        if (targetEl) targetEl.click();
      }
    });
  }

  /* ==================== GLOBAL DISMISS & AUTO-SCAN ==================== */
  const ENHANCE_SELECTOR =
    'select:not([data-sz-select="1"]):not([data-native="true"]):not([multiple]),' +
    'input[type="range"]:not([data-sz-range="1"]),' +
    'input[type="number"]:not([data-sz-num="1"]),' +
    'input[type="search"]:not([data-sz-search="1"]),' +
    'input[type="password"]:not([data-sz-pw="1"]),' +
    '.sz-disclosure:not([data-sz-disc="1"])';
  const SKIP_SUBTREE_SELECTOR =
    '.sz-select-menu,.sz-tooltip,.sz-ctx-menu,.sz-cp,.wb-edge-layer,.wb-collab-bar,.wb-follow-banner,#reaction-layer,#analog-clock-root,#chat-messages,.toast-container';
  let isScanning = false;

  function enhanceElement(el) {
    const tag = el.tagName;
    if (tag === 'SELECT') enhanceSelect(el);
    else if (tag === 'INPUT') {
      const t = el.type;
      if (t === 'range') enhanceRange(el);
      else if (t === 'number') enhanceNumber(el);
      else if (t === 'search') enhanceSearch(el);
      else if (t === 'password') enhancePassword(el);
    } else if (el.classList?.contains('sz-disclosure')) {
      bindDisclosures(el.parentNode || document);
    }
  }

  function scan(root = document) {
    if (!root || !root.querySelectorAll || isScanning) return;
    isScanning = true;
    try {
      const list = root.querySelectorAll(ENHANCE_SELECTOR);
      for (let i = 0; i < list.length; i++) enhanceElement(list[i]);
    } finally {
      isScanning = false;
    }
  }

  function init() {
    scan(document);
    initTooltips();
    initContextMenus();
    initDeclarativeControls();

    // Auto-enhance dynamically created controls in one batched microtask, skipping high-churn non-form chrome
    const pendingNodes = new Set();
    let flushQueued = false;
    const flushPending = () => {
      flushQueued = false;
      if (!pendingNodes.size || isScanning) { pendingNodes.clear(); return; }
      isScanning = true;
      try {
        for (const node of pendingNodes) {
          if (!node.isConnected) continue;
          const tag = node.tagName;
          if (tag === 'SELECT' || tag === 'INPUT' || node.classList?.contains('sz-disclosure')) {
            enhanceElement(node);
          }
          if (node.firstElementChild) {
            const list = node.querySelectorAll(ENHANCE_SELECTOR);
            for (let i = 0; i < list.length; i++) enhanceElement(list[i]);
          }
        }
      } finally {
        pendingNodes.clear();
        isScanning = false;
      }
    };

    const mo = new MutationObserver((muts) => {
      if (isScanning) return;
      for (let i = 0; i < muts.length; i++) {
        const m = muts[i];
        const target = m.target;
        if (target instanceof Element && target.closest(SKIP_SUBTREE_SELECTOR)) continue;
        const added = m.addedNodes;
        for (let j = 0; j < added.length; j++) {
          const node = added[j];
          if (node.nodeType !== 1) continue;
          const tag = node.tagName;
          if (!node.firstElementChild && tag !== 'SELECT' && tag !== 'INPUT' && !node.classList?.contains('sz-disclosure')) {
            continue;
          }
          if (node.matches?.(SKIP_SUBTREE_SELECTOR)) continue;
          pendingNodes.add(node);
        }
      }
      if (pendingNodes.size && !flushQueued) {
        flushQueued = true;
        queueMicrotask(flushPending);
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('click', (e) => {
      if (!e.target?.closest?.('.sz-select, .sz-select-menu')) closeActiveSelect();
      if (!e.target?.closest?.('.sz-ctx-menu')) closeActiveContextMenu();
      if (!e.target?.closest?.('.sz-cp, .wb-color-btn-custom')) closeActiveColorPicker();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeActiveContextMenu();
        closeActiveSelect();
        closeActiveColorPicker();
        hideTooltip();
      } else if (ctxEl && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const items = Array.from(ctxEl.querySelectorAll('.sz-ctx-item:not(:disabled)'));
        if (!items.length) return;
        e.preventDefault();
        const cur = items.findIndex((b) => b.classList.contains('focused'));
        const next = (cur + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((b, i) => b.classList.toggle('focused', i === next));
        items[next].focus();
      }
    });
    window.addEventListener('resize', () => { closeActiveSelect(); closeActiveContextMenu(); closeActiveColorPicker(); hideTooltip(); });
    window.addEventListener('blur', () => { closeActiveContextMenu(); closeActiveSelect(); hideTooltip(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  global.SezarPrompt = promptDialog;
  global.SezarAlert = alertDialog;
  global.SezarUI = {
    scan,
    enhanceSelect,
    enhanceRange,
    enhanceNumber,
    enhanceSearch,
    prompt: promptDialog,
    alert: alertDialog,
    registerContextMenu,
    showContextMenu,
    closeMenus: () => { closeActiveContextMenu(); closeActiveSelect(); closeActiveColorPicker(); hideTooltip(); },
    openColorPicker,
    closeColorPicker: closeActiveColorPicker,
  };
})(window);
