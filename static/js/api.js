/**
 * ChaiChowk – Hardened API & Session Client
 *
 * Implements:
 *   - Zero table-1 fallback (returns null if URL lacks ?table=N)
 *   - Mandatory X-Session-Token header on all API calls
 *   - Session-namespaced client storage: chaichowk:{table}:{session_token}:{key}
 *   - Active polling timer registry with stopAllPolling()
 *   - resetClientState() for clean URL/table transitions
 */

import { CONFIG } from './config.js';

// ── Active Polling Timers Registry ──────────────────────────────────────────
const _activePollers = new Set();

export function stopAllPolling() {
  _activePollers.forEach((stopFn) => {
    try {
      stopFn();
    } catch {
      // Quiet fail
    }
  });
  _activePollers.clear();
}

// ── Device UUID (Persistent per browser) ────────────────────────────────────
function _generateUUID() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function getDeviceUUID() {
  let uuid = localStorage.getItem('chaichowk_device_uuid');
  if (!uuid) {
    uuid = _generateUUID();
    localStorage.setItem('chaichowk_device_uuid', uuid);
  }
  return uuid;
}

// ── Table Number Resolution (Clean URL & Dynamic Table State) ───────────────
export function getTableNumber() {
  const urlParam = new URLSearchParams(window.location.search).get('table');
  if (urlParam !== null && urlParam !== '' && !isNaN(parseInt(urlParam, 10)) && parseInt(urlParam, 10) >= 0) {
    const parsed = parseInt(urlParam, 10);
    sessionStorage.setItem('chaichowk_active_table', parsed.toString());
    // Hide ?table=N from browser URL address bar immediately
    try {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, document.title, cleanUrl);
    } catch {}
    return parsed;
  }

  // Also support /<table_number> route (e.g. /1, /2)
  const pathMatch = window.location.pathname.match(/^\/(\d+)$/);
  if (pathMatch) {
    const parsed = parseInt(pathMatch[1], 10);
    if (!isNaN(parsed) && parsed >= 0) {
      sessionStorage.setItem('chaichowk_active_table', parsed.toString());
      try {
        window.history.replaceState({}, document.title, '/' + window.location.hash);
      } catch {}
      return parsed;
    }
  }

  // Fallback to active sitting table stored in session
  const stored = sessionStorage.getItem('chaichowk_active_table');
  if (stored !== null && stored !== '' && !isNaN(parseInt(stored, 10))) {
    const parsed = parseInt(stored, 10);
    if (parsed >= 0) {
      return parsed;
    }
  }

  return null; // Authoritative: No default fallback to Table 1!
}

export function setTableNumber(num) {
  if (num !== null && num !== undefined && !isNaN(parseInt(num, 10)) && parseInt(num, 10) >= 0) {
    const parsed = parseInt(num, 10);
    sessionStorage.setItem('chaichowk_active_table', parsed.toString());
    try {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, document.title, cleanUrl);
    } catch {}
  }
}

// ── Session Token Management ────────────────────────────────────────────────
export function getSessionToken(tableNumber = null) {
  const table = (tableNumber !== null && tableNumber !== undefined) ? tableNumber : getTableNumber();
  if (table === null || table === undefined) return null;
  return sessionStorage.getItem(`chaichowk:table_${table}:session_token`) ||
         localStorage.getItem(`chaichowk:table_${table}:session_token`) || null;
}

export function setSessionToken(tableNumber, token) {
  if (tableNumber === null || tableNumber === undefined || !token) return;
  sessionStorage.setItem(`chaichowk:table_${tableNumber}:session_token`, token);
  localStorage.setItem(`chaichowk:table_${tableNumber}:session_token`, token);
}

export function clearSessionToken(tableNumber) {
  sessionStorage.removeItem('chaichowk_active_table');
  if (tableNumber === null || tableNumber === undefined) return;
  sessionStorage.removeItem(`chaichowk:table_${tableNumber}:session_token`);
  localStorage.removeItem(`chaichowk:table_${tableNumber}:session_token`);
}

// ── Namespaced Storage (chaichowk:{table}:{token}:{key}) ────────────────────
export function getNamespacedKey(key, tableNumber = null) {
  const table = (tableNumber !== null && tableNumber !== undefined) ? tableNumber : (getTableNumber() ?? 'guest');
  const token = (getSessionToken(table) || 'nosession').slice(0, 12);
  return `chaichowk:${table}:${token}:${key}`;
}

export function storageGet(key, defaultVal = null) {
  try {
    const raw = localStorage.getItem(getNamespacedKey(key));
    return raw !== null ? JSON.parse(raw) : defaultVal;
  } catch {
    return defaultVal;
  }
}

export function storageSet(key, val) {
  try {
    localStorage.setItem(getNamespacedKey(key), JSON.stringify(val));
  } catch {
    // Quiet fail
  }
}

export function storageRemove(key) {
  try {
    localStorage.removeItem(getNamespacedKey(key));
  } catch {
    // Quiet fail
  }
}

// ── Client State Reset (Cross-table isolation) ──────────────────────────────
export function resetClientState(keepActiveTable = false) {
  // 1. Stop all polling loops
  stopAllPolling();

  // 2. Close all modals
  document.querySelectorAll('.modal-overlay').forEach((m) => {
    m.hidden = true;
  });

  // 3. Clear transient storage keys
  sessionStorage.removeItem('cc_table_number');
  if (!keepActiveTable) {
    sessionStorage.removeItem('chaichowk_active_table');
  }

  // 4. Reset in-memory window components if present
  try {
    if (window.cartApp) {
      window.cartApp.cartData = { items: [], subtotal: 0, cart_id: null };
      if (typeof window.cartApp.updateCartUI === 'function') {
        window.cartApp.updateCartUI({ items: [], subtotal: 0, cart_id: null });
      }
    }
  } catch (err) {
    console.warn('Error resetting cartApp:', err);
  }

  try {
    if (window.trackerApp) {
      window.trackerApp.currentOrders = [];
      window.trackerApp.cachedHistoryOrders = [];
      if (window.trackerApp.historyContainer) {
        window.trackerApp.historyContainer.innerHTML = '';
      }
    }
  } catch (err) {
    console.warn('Error resetting trackerApp:', err);
  }
}

// ── Core Fetch Wrapper ───────────────────────────────────────────────────────
async function request(method, path, body, extraHeaders = {}) {
  const url = CONFIG.apiBase + path;
  const table = getTableNumber();
  const sessionToken = getSessionToken(table);

  const headers = {
    'Content-Type': 'application/json',
    'X-Device-UUID': getDeviceUUID(),
    ...extraHeaders,
  };

  // Authoritatively attach session token if available
  if (sessionToken) {
    headers['X-Session-Token'] = sessionToken;
  }

  // Attach CSRF token for mutating admin requests
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) {
    const csrf = localStorage.getItem('cc_csrf');
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  const opts = {
    method: method.toUpperCase(),
    headers,
    credentials: 'include',
  };
  if (body !== undefined) opts.body = JSON.stringify(body);

  let response;
  try {
    response = await fetch(url, opts);
  } catch (networkErr) {
    const err = new Error('Network error – please check your cafe connection');
    err.code = 'NETWORK_ERROR';
    err.status = 0;
    throw err;
  }

  let data;
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    const err = new Error(data.error || `HTTP ${response.status}`);
    err.code = data.code || 'HTTP_ERROR';
    err.status = response.status;
    err.details = data;
    throw err;
  }

  return data;
}

export const api = {
  get: (path, headers) => request('GET', path, undefined, headers),
  post: (path, body, headers) => request('POST', path, body, headers),
  put: (path, body, headers) => request('PUT', path, body, headers),
  patch: (path, body, headers) => request('PATCH', path, body, headers),
  delete: (path, headers) => request('DELETE', path, undefined, headers),
};

// ── Robust Polling Helper ───────────────────────────────────────────────────
export function startPolling(fn, intervalMs) {
  let timerId = null;
  let stopped = false;
  let inFlight = false;

  async function tick() {
    if (stopped) return;
    if (inFlight) return;
    inFlight = true;

    try {
      await fn();
    } catch {
      // Caller handles errors
    } finally {
      inFlight = false;
    }

    if (!stopped) {
      clearTimeout(timerId);
      const delay = document.visibilityState === 'hidden' ? Math.max(intervalMs, 2500) : intervalMs;
      timerId = setTimeout(tick, delay);
    }
  }

  const triggerImmediate = () => {
    if (!stopped) {
      clearTimeout(timerId);
      timerId = setTimeout(tick, 0);
    }
  };

  document.addEventListener('visibilitychange', triggerImmediate);
  window.addEventListener('focus', triggerImmediate);

  const startTick = () => {
    if (!stopped) {
      timerId = setTimeout(tick, 50);
    }
  };

  if (document.readyState === 'complete') {
    startTick();
  } else {
    window.addEventListener('load', startTick, { once: true });
  }

  const stop = function () {
    stopped = true;
    clearTimeout(timerId);
    timerId = null;
    document.removeEventListener('visibilitychange', triggerImmediate);
    window.removeEventListener('focus', triggerImmediate);
    _activePollers.delete(stop);
  };

  _activePollers.add(stop);
  return stop;
}

// ── Toast Helper (Lucide Icons Only, No Emojis) ─────────────────────────────
export function showToast(message, { type = 'info', duration = 3500 } = {}) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  toast.setAttribute('role', 'status');
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('leaving');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
  }, duration);
}

// ── Format Currency ─────────────────────────────────────────────────────────
/**
 * Format currency using Indian numbering system (e.g. Rs. 1,24,500.00)
 * @param {number|string} amount
 * @param {boolean} isPaise
 * @returns {string}
 */
export function formatINR(amount, isPaise = false) {
  const rupees = isPaise ? (Number(amount) / 100) : Number(amount || 0);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
  return `Rs. ${formatted}`;
}

export function formatPrice(amount) {
  return formatINR(amount);
}
