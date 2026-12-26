/* SezarMeet Theme Manager (System / Light / Dark) & Themed Confirm Dialog */
(function (global) {
  'use strict';

  const LS_THEME = 'sezar_theme';
  const MODES = ['system', 'light', 'dark'];
  const mq = global.matchMedia ? global.matchMedia('(prefers-color-scheme: dark)') : null;

  function getMode() {
    try {
      const m = localStorage.getItem(LS_THEME);
      return MODES.includes(m) ? m : 'dark';
    } catch {
      return 'dark';
    }
  }

  function getResolved(mode = getMode()) {
    if (mode === 'light' || mode === 'dark') return mode;
    return mq && !mq.matches ? 'light' : 'dark';
  }

  function syncButtons(mode = getMode(), resolved = getResolved(mode)) {
    document.querySelectorAll('[data-theme-mode]').forEach((el) => {
      const active = el.dataset.themeMode === mode;
      el.classList.toggle('active', active);
      el.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      const label = mode === 'system' ? `Theme: System (${resolved})` : `Theme: ${mode[0].toUpperCase()}${mode.slice(1)}`;
      btn.title = `${label} — click to switch`;
      btn.setAttribute('aria-label', label);
      btn.dataset.resolvedTheme = resolved;
    });
  }

  function apply(mode = getMode()) {
    const valid = MODES.includes(mode) ? mode : 'dark';
    const resolved = getResolved(valid);
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themeMode = valid;
    syncButtons(valid, resolved);
    global.dispatchEvent(new CustomEvent('sezar:themechange', { detail: { mode: valid, resolved } }));
    return resolved;
  }

  function setMode(mode) {
    const valid = MODES.includes(mode) ? mode : 'dark';
    try { localStorage.setItem(LS_THEME, valid); } catch {}
    return apply(valid);
  }

  function cycle() {
    const cur = getMode();
    const next = MODES[(MODES.indexOf(cur) + 1) % MODES.length];
    return setMode(next);
  }

  if (mq) {
    const onMq = () => { if (getMode() === 'system') apply('system'); };
    if (mq.addEventListener) mq.addEventListener('change', onMq);
    else if (mq.addListener) mq.addListener(onMq);
  }

  // Apply immediately in <head> to avoid flash of wrong theme
  apply();

  document.addEventListener('DOMContentLoaded', () => {
    syncButtons();
    document.querySelectorAll('[data-theme-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setMode(btn.dataset.themeMode));
    });
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => cycle());
    });
  });

  // Custom styled in-app confirmation modal (replaces native browser confirm())
  function confirmDialog({ title = 'Confirm', message = '', okText = 'Confirm', cancelText = 'Cancel', danger = false } = {}) {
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

      const body = document.createElement('p');
      body.className = 'muted-text confirm-msg';
      body.textContent = message;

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

      card.append(head, body, actions);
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
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); done(false); }
        else if (e.key === 'Enter') { e.preventDefault(); done(true); }
      };
      closeX.addEventListener('click', () => done(false));
      cancelBtn.addEventListener('click', () => done(false));
      okBtn.addEventListener('click', () => done(true));
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(false); });
      document.addEventListener('keydown', onKey);
      okBtn.focus();
    });
  }

  global.SezarTheme = { getMode, getResolved, setMode, cycle, apply };
  global.SezarConfirm = confirmDialog;
})(window);
