/**
 * ChaiChowk – Customer Menu Browsing, Table State & Multi-Device Sitting
 *
 * Implements:
 *   - Zero table-1 default fallback: Renders Scan QR Gate when ?table=N is omitted
 *   - Table state machine verification (/api/table/status/<n>)
 *   - "Table in Use" gate with 4-digit PIN join & Host approval requests
 *   - Host approval polling (/api/table/join-requests) with Approve/Deny toasts
 *   - Authoritative session token binding (X-Session-Token)
 *   - Dynamic category navigation rail & dietary filter chips
 *   - Live availability polling
 */

import {
  api,
  clearSessionToken,
  formatPrice,
  getDeviceUUID,
  getSessionToken,
  getTableNumber,
  resetClientState,
  setSessionToken,
  setTableNumber,
  showToast,
  startPolling,
} from './api.js';
import { CONFIG } from './config.js';

class MenuApp {
  constructor() {
    this.tableNumber = getTableNumber();
    this.deviceUUID = getDeviceUUID();
    this.categories = [];
    this.allItems = [];
    this.activeFilter = 'all';
    this.searchQuery = '';
    this.currentTheme = localStorage.getItem('cc_theme') || 'dark';
    this.isHost = false;
    this.isDelivery = false;
    this.joinCode = null;
    this.sessionStatus = null;

    this.init();
  }

  async init() {
    await this.injectSvgSprite();
    this.applyTheme(this.currentTheme);
    this.setupThemeToggle();

    // 1. Check table transition: if table changed, reset previous client state
    const lastTable = sessionStorage.getItem('cc_last_table_seen');
    if (this.tableNumber !== null && lastTable !== null && parseInt(lastTable, 10) !== this.tableNumber) {
      resetClientState(true);
    }
    if (this.tableNumber !== null) {
      sessionStorage.setItem('cc_last_table_seen', this.tableNumber.toString());
    }

    // 2. User at Home vs At Cafe Table
    // If NO table in URL / storage -> Open menu in Home Delivery Mode by default;
    // when the user scans a table QR (?table=N or /N), switch to that table number.
    if (this.tableNumber === null) {
      this.tableNumber = 0;
      this.isDelivery = true;
      setTableNumber(0);
    } else if (this.tableNumber === 0) {
      this.isDelivery = true;
    }

    // 3. Immediately reflect table in header badge & prepare switcher modal
    this.updateHeaderBadge();
    this.setupTableSwitcher();

    // 4. Validate Table State Machine & Device Session
    const isAuthorized = await this.validateTableSession();
    if (!isAuthorized) {
      return;
    }

    // 5. Update badge with validated host/guest status
    this.updateHeaderBadge();
    window.addEventListener('resize', () => this.updateHeaderBadge(), { passive: true });

    // 6. Fetch Menu Data
    await this.loadMenu();

    // 7. Render Home Delivery Banner if user is at home
    if (this.isDelivery) {
      this.renderDeliveryBanner();
    }

    // 8. Setup Search & Filter Handlers
    this.setupFilters();

    // 9. Global Modal Dismissal
    this.setupGlobalModalDismissal();

    // 10. Polling live availability
    startPolling(() => this.pollAvailability(), CONFIG.poll?.orders || 4000);

    // 11. If Host (and not delivery), poll incoming companion join requests
    if (this.isHost && !this.isDelivery) {
      startPolling(() => this.pollHostJoinRequests(), 3000);
    }
  }

  // ── 1. Table State Machine & Join Protocol ─────────────────────────────────

  async validateTableSession() {
    try {
      const res = await api.get(`/api/table/status/${this.tableNumber}`);
      this.sessionStatus = res.session_status;

      // Case 0: Home Delivery Session
      if (res.is_delivery || res.session_status === 'delivery' || this.tableNumber === 0) {
        this.isDelivery = true;
        this.isHost = true;
        if (res.session_token) {
          setSessionToken(this.tableNumber, res.session_token);
        }
        this.updateHeaderBadge();
        return true;
      }

      // Case A: Table needs cleaning
      if (res.session_status === 'needs_cleaning') {
        this.updateHeaderBadge();
        this.renderCleaningState();
        return false;
      }

      // Case B: Table is occupied by another guest party
      if (res.session_status === 'occupied_by_other') {
        this.updateHeaderBadge();
        this.renderOccupiedState(res);
        this.showOccupiedModal(res);
        return false;
      }

      // Case C: New session created or existing session resumed
      if (res.session_token) {
        setSessionToken(this.tableNumber, res.session_token);
        this.isHost = Boolean(res.is_host);
        this.joinCode = res.join_code;
        this.updateHeaderBadge();
        return true;
      }

      return false;
    } catch (err) {
      if (err.code === 'INVALID_TABLE') {
        this.sessionStatus = 'invalid';
        this.updateHeaderBadge();
        this.renderInvalidTableState();
      } else {
        this.sessionStatus = 'error';
        this.updateHeaderBadge();
        this.renderSessionErrorState(err.message || 'Unable to connect to table session');
        showToast(err.message || 'Unable to connect to table session', { type: 'error' });
      }
      return false;
    }
  }

  renderSessionErrorState(errorMessage) {
    const main = document.querySelector('.menu-main');
    if (!main) return;

    main.innerHTML = `
      <div class="empty-state text-center py-12 px-4 max-w-lg mx-auto">
        <div class="mb-4" style="width: 64px; height: 64px; margin: 0 auto; border-radius: 50%; background: rgba(196, 83, 63, 0.15); display: flex; align-items: center; justify-content: center;">
          <svg width="32" height="32" class="text-brick"><use href="#icon-alert-circle"/></svg>
        </div>
        <h2 class="font-display text-2xl text-cream mb-2">Connection Issue</h2>
        <p class="text-sm text-muted mb-6">${errorMessage}</p>
        <div class="flex flex-col gap-2 max-w-xs mx-auto">
          <button type="button" class="btn btn-primary btn-sm flex items-center justify-center gap-2" id="error-scan-qr-btn">
            <svg width="16" height="16"><use href="#icon-camera"/></svg>
            <span>Scan Table QR Code</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.location.reload()">
            <span>Retry Connection</span>
          </button>
        </div>
      </div>
    `;

    document.getElementById('error-scan-qr-btn')?.addEventListener('click', () => {
      const qrModal = document.getElementById('qr-scanner-modal');
      if (qrModal) qrModal.hidden = false;
      if (window.qrScanner) window.qrScanner.open();
    });
  }

  renderOccupiedState(data) {
    const main = document.querySelector('.menu-main');
    if (!main) return;

    main.innerHTML = `
      <div class="empty-state text-center py-12 px-4 max-w-lg mx-auto">
        <div class="challenge-game-avatar mb-4" style="width: 72px; height: 72px; margin: 0 auto; border-radius: 50%; background: rgba(200, 119, 62, 0.15); display: flex; align-items: center; justify-content: center;">
          <svg width="36" height="36" class="text-copper"><use href="#icon-users"/></svg>
        </div>
        <h1 class="font-display text-2xl text-cream mb-2">Table ${this.tableNumber} is in Use</h1>
        <p class="text-sm text-muted mb-6">
          Other guests currently have an active sitting at this table. If you are dining with them, enter their 4-digit sitting PIN or ask the host to approve your device.
        </p>

        <!-- Option 1: 4-digit PIN -->
        <div class="card p-4 mb-3 text-left" style="background: var(--bg-card); border: 1px solid var(--line); border-radius: var(--radius-xl);">
          <label class="text-xs font-semibold text-copper uppercase tracking-wider block mb-2">Option 1: Enter 4-Digit Sitting Code</label>
          <div class="flex gap-2">
            <input type="text" id="main-join-pin-input" maxlength="6" placeholder="e.g. 4821" class="field-input font-mono text-center font-bold text-base" style="letter-spacing: 0.2em; max-width: 180px;">
            <button type="button" class="btn btn-primary btn-sm flex-1" id="main-join-pin-btn">Join Table</button>
          </div>
          <p class="text-xs text-muted mt-2">Ask the host at your table for the 4-digit PIN displayed in their header.</p>
        </div>

        <!-- Option 2: Request Host approval -->
        <div class="card p-4 mb-4 text-left" style="background: var(--bg-card); border: 1px solid var(--line); border-radius: var(--radius-xl);">
          <label class="text-xs font-semibold text-copper uppercase tracking-wider block mb-2">Option 2: Ask Table Host to Approve</label>
          <button type="button" class="btn btn-secondary btn-full flex items-center justify-center gap-2" id="main-join-req-btn">
            <svg width="16" height="16"><use href="#icon-zap"/></svg>
            <span>Send Join Request to Table Host</span>
          </button>
          <div id="main-join-req-status" class="text-xs text-copper mt-2 text-center" hidden>
            Waiting for table host to tap Approve...
          </div>
        </div>

        <button type="button" class="btn btn-ghost btn-full flex items-center justify-center gap-2" id="main-choose-another-btn">
          <svg width="16" height="16"><use href="#icon-camera"/></svg>
          <span>Scan Another Table QR Stand</span>
        </button>
      </div>
    `;

    // Hook up PIN join
    const pinInput = document.getElementById('main-join-pin-input');
    const pinBtn = document.getElementById('main-join-pin-btn');
    pinBtn?.addEventListener('click', async () => {
      const code = pinInput?.value.trim();
      if (!code || code.length < 4) {
        showToast('Please enter the 4-digit sitting PIN', { type: 'error' });
        return;
      }
      try {
        pinBtn.disabled = true;
        const joinRes = await api.post(`/api/table/${this.tableNumber}/join`, {
          join_code: code,
          device_uuid: this.deviceUUID,
        });
        setSessionToken(this.tableNumber, joinRes.session_token);
        this.isHost = false;
        showToast('Connected to table sitting!', { type: 'success' });
        window.location.reload();
      } catch (err) {
        showToast(err.message || 'Incorrect PIN code', { type: 'error' });
      } finally {
        pinBtn.disabled = false;
      }
    });

    // Hook up Request approval
    const reqBtn = document.getElementById('main-join-req-btn');
    const reqStatus = document.getElementById('main-join-req-status');
    let pollStop = null;
    reqBtn?.addEventListener('click', async () => {
      try {
        reqBtn.disabled = true;
        const reqRes = await api.post(`/api/table/${this.tableNumber}/request-join`, {
          device_uuid: this.deviceUUID,
        });
        if (reqStatus) {
          reqStatus.hidden = false;
          reqStatus.textContent = 'Waiting for table host to tap Approve on their phone...';
        }
        pollStop = startPolling(async () => {
          const st = await api.get(`/api/table/join-status?request_id=${reqRes.request_id}&device_uuid=${this.deviceUUID}`);
          if (st.status === 'approved' && st.session_token) {
            if (pollStop) pollStop();
            setSessionToken(this.tableNumber, st.session_token);
            this.isHost = false;
            showToast('Host approved! Welcome to the table.', { type: 'success' });
            window.location.reload();
          } else if (st.status === 'denied') {
            if (pollStop) pollStop();
            if (reqStatus) reqStatus.textContent = 'Join request was declined by host.';
            reqBtn.disabled = false;
            showToast('Host declined the join request', { type: 'error' });
          }
        }, 2000);
      } catch (err) {
        showToast(err.message || 'Unable to send request', { type: 'error' });
        reqBtn.disabled = false;
      }
    });

    // Choose another table -> Open camera scanner
    document.getElementById('main-choose-another-btn')?.addEventListener('click', () => {
      if (pollStop) pollStop();
      const qrModal = document.getElementById('qr-scanner-modal');
      if (qrModal) qrModal.hidden = false;
      if (window.qrScanner) window.qrScanner.open();
    });
  }

  showOccupiedModal(data) {
    const modal = document.getElementById('table-occupied-modal');
    if (!modal) return;

    const heading = document.getElementById('occupied-table-heading');
    if (heading) heading.textContent = `Table ${this.tableNumber} is in use`;

    const pinInput = document.getElementById('join-pin-input');
    const pinBtn = document.getElementById('join-pin-submit-btn');
    const reqBtn = document.getElementById('join-request-submit-btn');
    const reqStatus = document.getElementById('join-request-status');
    const chooseAnotherBtn = document.getElementById('occupied-choose-another-btn');

    modal.hidden = false;

    // Option 1: 4-digit PIN join
    if (pinBtn) {
      pinBtn.onclick = async () => {
        const code = pinInput?.value.trim();
        if (!code || code.length < 4) {
          showToast('Please enter the 4-digit sitting PIN', { type: 'error' });
          return;
        }

        try {
          pinBtn.disabled = true;
          const joinRes = await api.post(`/api/table/${this.tableNumber}/join`, {
            join_code: code,
            device_uuid: this.deviceUUID,
          });

          setSessionToken(this.tableNumber, joinRes.session_token);
          this.isHost = false;
          modal.hidden = true;
          showToast('Connected to table sitting!', { type: 'success' });
          window.location.reload();
        } catch (err) {
          showToast(err.message || 'Incorrect PIN code', { type: 'error' });
        } finally {
          pinBtn.disabled = false;
        }
      };
    }

    // Option 2: Request Host approval
    let pollStop = null;
    if (reqBtn) {
      reqBtn.onclick = async () => {
        try {
          reqBtn.disabled = true;
          const reqRes = await api.post(`/api/table/${this.tableNumber}/request-join`, {
            device_uuid: this.deviceUUID,
          });

          if (reqStatus) {
            reqStatus.hidden = false;
            reqStatus.textContent = 'Waiting for table host to tap Approve on their phone...';
          }

          // Poll for approval
          pollStop = startPolling(async () => {
            const st = await api.get(`/api/table/join-status?request_id=${reqRes.request_id}&device_uuid=${this.deviceUUID}`);
            if (st.status === 'approved' && st.session_token) {
              if (pollStop) pollStop();
              setSessionToken(this.tableNumber, st.session_token);
              this.isHost = false;
              modal.hidden = true;
              showToast('Host approved! Welcome to the table.', { type: 'success' });
              window.location.reload();
            } else if (st.status === 'denied') {
              if (pollStop) pollStop();
              if (reqStatus) reqStatus.textContent = 'Join request was declined by host.';
              reqBtn.disabled = false;
              showToast('Host declined the join request', { type: 'error' });
            }
          }, 2000);
        } catch (err) {
          showToast(err.message || 'Unable to send request', { type: 'error' });
          reqBtn.disabled = false;
        }
      };
    }

    if (chooseAnotherBtn) {
      chooseAnotherBtn.onclick = () => {
        if (pollStop) pollStop();
        modal.hidden = true;
        const qrModal = document.getElementById('qr-scanner-modal');
        if (qrModal) qrModal.hidden = false;
        if (window.qrScanner) window.qrScanner.open();
      };
    }
  }

  async pollHostJoinRequests() {
    try {
      const res = await api.get('/api/table/join-requests');
      const requests = res.requests || [];
      if (requests.length === 0) return;

      const req = requests[0];
      const toastId = `join-toast-${req.id}`;
      if (document.getElementById(toastId)) return;

      const container = document.getElementById('toast-container') || document.body;
      const toast = document.createElement('div');
      toast.id = toastId;
      toast.className = 'toast toast-info flex flex-col gap-2 p-3';
      toast.style.minWidth = '280px';
      toast.innerHTML = `
        <div class="font-semibold text-xs text-copper">Companion Join Request</div>
        <div class="text-xs text-cream">${req.nickname} wants to join this table sitting.</div>
        <div class="flex gap-2 mt-1">
          <button class="btn btn-secondary btn-xs flex-1 btn-deny-req">Deny</button>
          <button class="btn btn-primary btn-xs flex-1 btn-approve-req">Approve</button>
        </div>
      `;
      container.appendChild(toast);

      toast.querySelector('.btn-approve-req').onclick = async () => {
        try {
          await api.post(`/api/table/join-requests/${req.id}/respond`, { decision: 'approved' });
          toast.remove();
          showToast(`Approved ${req.nickname}!`, { type: 'success' });
        } catch (e) {
          showToast('Failed to respond', { type: 'error' });
        }
      };

      toast.querySelector('.btn-deny-req').onclick = async () => {
        try {
          await api.post(`/api/table/join-requests/${req.id}/respond`, { decision: 'denied' });
          toast.remove();
          showToast(`Declined ${req.nickname}.`, { type: 'info' });
        } catch (e) {
          showToast('Failed to respond', { type: 'error' });
        }
      };
    } catch {
      // Quiet fail
    }
  }

  // ── 2. Scan QR Gate (No Table in URL) ──────────────────────────────────────

  async renderScanGate() {
    const main = document.querySelector('.menu-main');
    if (!main) return;

    main.innerHTML = `
      <div class="empty-state text-center py-12 px-4 max-w-lg mx-auto">
        <div class="mb-4" style="width: 72px; height: 72px; margin: 0 auto; border-radius: 50%; background: rgba(200, 119, 62, 0.15); display: flex; align-items: center; justify-content: center;">
          <svg width="36" height="36" class="text-copper"><use href="#icon-camera"/></svg>
        </div>
        <h1 class="font-display text-2xl text-cream mb-2">Scan Your Table's QR Code</h1>
        <p class="text-sm text-muted mb-6">
          To ensure table security, private orders, and arena rewards, browsing the menu requires scanning the QR code stand at your cafe table.
        </p>

        <button type="button" class="btn btn-primary btn-full flex items-center justify-center gap-2 mb-3" id="open-scan-gate-btn">
          <svg width="18" height="18"><use href="#icon-camera"/></svg>
          <span class="font-semibold">Scan Table QR Stand</span>
        </button>

        <label for="scan-gate-camera-input" class="btn btn-secondary btn-full flex items-center justify-center gap-2 mb-2" style="cursor: pointer; min-height: 44px;">
          <svg width="18" height="18"><use href="#icon-camera"/></svg>
          <span>Open Phone Camera</span>
          <input type="file" id="scan-gate-camera-input" accept="image/*" capture="environment" style="position:absolute;width:1px;height:1px;opacity:0;overflow:hidden;pointer-events:none;">
        </label>

        <label for="scan-gate-file-input" class="btn btn-ghost btn-full flex items-center justify-center gap-2 mb-4" style="cursor: pointer; min-height: 44px;">
          <svg width="18" height="18"><use href="#icon-image"/></svg>
          <span>Upload QR Stand Photo</span>
          <input type="file" id="scan-gate-file-input" accept="image/*" style="position:absolute;width:1px;height:1px;opacity:0;overflow:hidden;pointer-events:none;">
        </label>

        <div class="card p-3 text-left" style="background: var(--bg-card); border: 1px solid var(--line); border-radius: var(--radius-lg);">
          <div class="flex items-center gap-2 mb-1">
            <svg width="16" height="16" class="text-copper"><use href="#icon-coffee"/></svg>
            <span class="text-xs font-semibold text-copper uppercase tracking-wider">Physical Stand Required</span>
          </div>
          <p class="text-xs text-muted">
            Each physical table has a unique QR stand. Manual table selection is disabled to ensure billing privacy and accurate kitchen dispatch.
          </p>
        </div>
      </div>
    `;

    document.getElementById('open-scan-gate-btn')?.addEventListener('click', () => {
      const qrModal = document.getElementById('qr-scanner-modal');
      if (qrModal) qrModal.hidden = false;
      if (window.qrScanner) window.qrScanner.open();
    });

    document.getElementById('scan-gate-file-input')?.addEventListener('change', (e) => {
      if (window.qrScanner) window.qrScanner.handleFileUpload(e);
    });
  }

  renderCleaningState() {
    const main = document.querySelector('.menu-main');
    if (!main) return;

    main.innerHTML = `
      <div class="empty-state text-center py-12 px-4 max-w-lg mx-auto">
        <div class="mb-4" style="width: 64px; height: 64px; margin: 0 auto; border-radius: 50%; background: rgba(217, 119, 6, 0.15); display: flex; align-items: center; justify-content: center;">
          <svg width="32" height="32" class="text-amber"><use href="#icon-rotate-cw"/></svg>
        </div>
        <h2 class="font-display text-2xl text-cream mb-2">Table ${this.tableNumber} is Being Sanitized</h2>
        <p class="text-sm text-muted mb-6">
          Our cafe crew is cleaning and preparing this table for the next sitting. Please wait a moment or scan another table's QR stand.
        </p>
        <button type="button" class="btn btn-primary btn-sm flex items-center justify-center gap-2 mx-auto" id="cleaning-scan-another-btn">
          <svg width="16" height="16"><use href="#icon-camera"/></svg>
          <span>Scan Another Table QR Stand</span>
        </button>
      </div>
    `;

    document.getElementById('cleaning-scan-another-btn')?.addEventListener('click', () => {
      const qrModal = document.getElementById('qr-scanner-modal');
      if (qrModal) qrModal.hidden = false;
      if (window.qrScanner) window.qrScanner.open();
    });
  }

  renderInvalidTableState() {
    const main = document.querySelector('.menu-main');
    if (!main) return;

    main.innerHTML = `
      <div class="empty-state text-center py-12 px-4 max-w-lg mx-auto">
        <svg width="48" height="48" class="text-copper mb-3"><use href="#icon-alert-circle"/></svg>
        <h2 class="font-display text-2xl text-cream mb-2">Table Not Found</h2>
        <p class="text-sm text-muted mb-6">Table #${this.tableNumber} is either inactive or not registered in our cafe system.</p>
        <button type="button" class="btn btn-primary btn-sm flex items-center justify-center gap-2 mx-auto" id="invalid-scan-qr-btn">
          <svg width="16" height="16"><use href="#icon-camera"/></svg>
          <span>Scan Table QR Stand</span>
        </button>
      </div>
    `;

    document.getElementById('invalid-scan-qr-btn')?.addEventListener('click', () => {
      const qrModal = document.getElementById('qr-scanner-modal');
      if (qrModal) qrModal.hidden = false;
      if (window.qrScanner) window.qrScanner.open();
    });
  }

  // ── 3. Header & Table Switcher ─────────────────────────────────────────────

  updateHeaderBadge() {
    const headerTableText = document.getElementById('header-table-text');
    const headerTableIcon = document.querySelector('#header-table-badge svg use');
    if (!headerTableText) return;

    if (this.isDelivery || this.tableNumber === 0) {
      headerTableText.textContent = window.innerWidth <= 540 ? 'Delivery' : 'Home Delivery';
      if (headerTableIcon) {
        headerTableIcon.setAttribute('href', '#icon-bike');
      }
      return;
    }

    if (headerTableIcon) {
      headerTableIcon.setAttribute('href', '#icon-coffee');
    }

    if (!this.tableNumber) {
      headerTableText.textContent = 'Scan QR';
      return;
    }

    if (this.isHost) {
      const pinStr = this.joinCode ? ` • PIN: ${this.joinCode}` : '';
      headerTableText.textContent = `Table ${this.tableNumber} (Host${pinStr})`;
      return;
    }

    if (this.sessionStatus === 'occupied_by_other') {
      headerTableText.textContent = `Table ${this.tableNumber} (In Use)`;
      return;
    }

    if (this.sessionStatus === 'needs_cleaning') {
      headerTableText.textContent = `Table ${this.tableNumber} (Cleaning)`;
      return;
    }

    if (this.sessionStatus === 'invalid') {
      headerTableText.textContent = `Table ${this.tableNumber} (Not Found)`;
      return;
    }

    const hasToken = getSessionToken(this.tableNumber);
    if (hasToken) {
      headerTableText.textContent = `Table ${this.tableNumber} (Guest)`;
      return;
    }

    headerTableText.textContent = `Table ${this.tableNumber}`;
  }

  renderDeliveryBanner() {
    const existing = document.getElementById('home-delivery-banner');
    if (existing) return;

    const hero = document.querySelector('.hero-section') || document.querySelector('.menu-main');
    if (!hero) return;

    const banner = document.createElement('div');
    banner.id = 'home-delivery-banner';
    banner.className = 'container mx-auto px-4 pt-3 pb-1';
    banner.innerHTML = `
      <div class="card p-3 flex flex-wrap items-center justify-between gap-3" style="background: rgba(200, 119, 62, 0.08); border: 1px solid rgba(200, 119, 62, 0.25); border-radius: var(--radius-lg);">
        <div class="flex items-center gap-3">
          <div style="width: 36px; height: 36px; border-radius: 50%; background: rgba(200, 119, 62, 0.2); display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
            <svg width="20" height="20" class="text-copper"><use href="#icon-bike"/></svg>
          </div>
          <div>
            <div class="text-sm font-semibold text-cream">Home Delivery Mode</div>
            <div class="text-xs text-muted">Fresh handcrafted brews & snacks delivered hot to your doorstep.</div>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs flex items-center gap-1.5" id="delivery-scan-table-btn">
          <svg width="14" height="14"><use href="#icon-camera"/></svg>
          <span>At Cafe? Scan Table Stand</span>
        </button>
      </div>
    `;

    hero.parentNode.insertBefore(banner, hero);

    document.getElementById('delivery-scan-table-btn')?.addEventListener('click', () => {
      const qrModal = document.getElementById('qr-scanner-modal');
      if (qrModal) qrModal.hidden = false;
      if (window.qrScanner) window.qrScanner.open();
    });
  }

  setupTableSwitcher() {
    const badge = document.getElementById('header-table-badge');
    const modal = document.getElementById('table-switcher-modal');
    const closeBtn = document.getElementById('table-switcher-close-btn');
    const scanBtn = document.getElementById('table-switcher-scan-qr-btn');
    const heading = document.getElementById('table-switcher-current-heading');
    const roleDesc = document.getElementById('table-switcher-role-desc');

    if (!badge || !modal) return;

    badge.style.cursor = 'pointer';
    badge.setAttribute('title', 'Table Security & Sitting Info');

    badge.addEventListener('click', () => {
      if (heading) {
        if (this.isDelivery || this.tableNumber === 0) {
          heading.textContent = 'Home Delivery Order';
        } else {
          heading.textContent = this.tableNumber ? `Table ${this.tableNumber} Sitting` : 'No Table Selected';
        }
      }
      if (roleDesc) {
        if (this.isDelivery || this.tableNumber === 0) {
          roleDesc.textContent = 'Ordering from home • Dishes delivered to your doorstep. Dining at cafe? Scan your table QR stand below.';
        } else if (!this.tableNumber) {
          roleDesc.textContent = 'Please scan a table QR stand to begin ordering.';
        } else if (this.isHost) {
          const pinNotice = this.joinCode ? ` • Join PIN: ${this.joinCode}` : '';
          roleDesc.textContent = `Sitting Host${pinNotice} • Active Sitting`;
        } else {
          roleDesc.textContent = 'Companion Guest • Joined Sitting';
        }
      }
      modal.hidden = false;
    });

    closeBtn?.addEventListener('click', () => {
      modal.hidden = true;
    });

    scanBtn?.addEventListener('click', () => {
      modal.hidden = true;
      const qrModal = document.getElementById('qr-scanner-modal');
      if (qrModal) qrModal.hidden = false;
      if (window.qrScanner) window.qrScanner.open();
    });

    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
    });
  }

  // ── 4. Theme & Icons ───────────────────────────────────────────────────────

  async injectSvgSprite() {
    const container = document.getElementById('svg-sprite-container');
    if (container && container.innerHTML.trim() === '') {
      try {
        const res = await fetch('/static/icons/sprite.svg');
        if (res.ok) {
          container.innerHTML = await res.text();
        }
      } catch (e) {
        console.warn('SVG sprite load error', e);
      }
    }
  }

  applyTheme(theme) {
    document.body.classList.remove('theme-dark', 'theme-light');
    document.body.classList.add(`theme-${theme}`);
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('cc_theme', theme);

    const darkIcon = document.querySelector('.theme-icon-dark');
    const lightIcon = document.querySelector('.theme-icon-light');
    if (darkIcon && lightIcon) {
      if (theme === 'light') {
        darkIcon.style.display = 'none';
        lightIcon.style.display = 'block';
      } else {
        darkIcon.style.display = 'block';
        lightIcon.style.display = 'none';
      }
    }
  }

  setupThemeToggle() {
    const toggleBtn = document.getElementById('theme-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        const newTheme = this.currentTheme === 'dark' ? 'light' : 'dark';
        this.currentTheme = newTheme;
        this.applyTheme(newTheme);
      });
    }
  }

  setupGlobalModalDismissal() {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay:not([hidden])').forEach((el) => {
          el.hidden = true;
        });
      }
    });

    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          overlay.hidden = true;
        }
      });
    });
  }

  // ── 5. Menu Loading & Rendering ───────────────────────────────────────────

  async loadMenu() {
    const container = document.getElementById('menu-sections-container');
    if (!container) return;

    try {
      const data = await api.get(`/api/menu?table=${this.tableNumber}`);
      this.categories = data.categories || [];
      this.allItems = [];
      this.categories.forEach((cat) => {
        cat.items.forEach((it) => {
          this.allItems.push({ ...it, category_slug: cat.slug, category_name: cat.name });
        });
      });

      this.renderCategoryNav();
      this.renderMenuGrid();
    } catch (err) {
      container.innerHTML = `
        <div class="error-state text-center py-8">
          <svg width="40" height="40" class="text-copper mb-2"><use href="#icon-alert-circle"/></svg>
          <h3 class="font-display text-xl text-cream">Unable to load cafe menu</h3>
          <p class="text-sm text-muted">${err.message || 'Please check your connection'}</p>
          <button class="btn btn-secondary btn-sm mt-3" onclick="location.reload()">Retry</button>
        </div>
      `;
    }
  }

  renderCategoryNav() {
    const rail = document.getElementById('category-nav-rail');
    if (!rail) return;

    rail.innerHTML = '';
    this.categories.forEach((cat, idx) => {
      const chip = document.createElement('button');
      chip.className = `category-chip ${idx === 0 ? 'active' : ''}`;
      chip.setAttribute('role', 'tab');
      chip.setAttribute('data-target', cat.slug);
      chip.setAttribute('title', `Browse ${cat.name}`);
      chip.innerHTML = `
        <svg width="17" height="17" aria-hidden="true"><use href="#icon-${cat.icon || 'utensils'}"/></svg>
        <span>${cat.name}</span>
      `;

      chip.addEventListener('click', (e) => {
        e.preventDefault();
        document.querySelectorAll('.category-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');

        // Center chip in horizontal rail ONLY — never use scrollIntoView which causes vertical page jumping!
        const scrollLeft = chip.offsetLeft - (rail.clientWidth / 2) + (chip.offsetWidth / 2);
        rail.scrollTo({ left: scrollLeft, behavior: 'smooth' });

        const targetSection = document.getElementById(`cat-group-${cat.slug}`);
        if (targetSection) {
          const headerOffset = 118;
          const elementPosition = targetSection.getBoundingClientRect().top;
          const offsetPosition = elementPosition + window.pageYOffset - headerOffset;
          window.scrollTo({
            top: offsetPosition,
            behavior: 'smooth'
          });
        }
      });

      rail.appendChild(chip);
    });

    this.initCategoryScrollSpy();
  }

  initCategoryScrollSpy() {
    if (this._categoryObserver) {
      this._categoryObserver.disconnect();
    }

    const sections = document.querySelectorAll('.menu-category-group');
    const rail = document.querySelector('.category-nav-rail');
    if (!sections.length) return;

    this._categoryObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const id = entry.target.id.replace('cat-group-', '');
          const activeChip = document.querySelector(`.category-chip[data-target="${id}"]`);
          if (activeChip && !activeChip.classList.contains('active')) {
            document.querySelectorAll('.category-chip').forEach((c) => c.classList.remove('active'));
            activeChip.classList.add('active');

            // Scroll ONLY the horizontal category rail. NEVER call element.scrollIntoView() which triggers runaway auto-scroll on the window!
            if (rail) {
              const scrollLeft = activeChip.offsetLeft - (rail.clientWidth / 2) + (activeChip.offsetWidth / 2);
              rail.scrollTo({ left: scrollLeft, behavior: 'smooth' });
            }
          }
        }
      });
    }, {
      rootMargin: '-120px 0px -65% 0px',
      threshold: 0
    });

    sections.forEach((s) => this._categoryObserver.observe(s));
  }

  setupFilters() {
    const filterButtons = document.querySelectorAll('.dietary-filters-section .chip');
    filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        filterButtons.forEach((b) => {
          b.classList.remove('active');
          b.setAttribute('aria-pressed', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-pressed', 'true');
        this.activeFilter = btn.getAttribute('data-filter') || 'all';
        this.renderMenuGrid();
      });
    });

    const searchInput = document.getElementById('menu-search-input');
    const clearBtn = document.getElementById('search-clear-btn');

    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.trim().toLowerCase();
        if (clearBtn) clearBtn.hidden = !this.searchQuery;
        this.renderMenuGrid();
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        this.searchQuery = '';
        clearBtn.hidden = true;
        this.renderMenuGrid();
      });
    }
  }

  filterItem(item) {
    if (this.searchQuery) {
      const q = this.searchQuery;
      const matchName = item.name.toLowerCase().includes(q);
      const matchDesc = (item.description || '').toLowerCase().includes(q);
      const matchTags = (item.tags || '').toLowerCase().includes(q);
      const matchCat = (item.category_name || '').toLowerCase().includes(q);
      if (!matchName && !matchDesc && !matchTags && !matchCat) return false;
    }

    switch (this.activeFilter) {
      case 'veg':
        return Boolean(item.is_veg);
      case 'vegan':
        return Boolean(item.is_vegan);
      case 'gluten_free':
        return Boolean(item.is_gluten_free);
      case 'nut_free':
        return Boolean(item.is_nut_free);
      case 'spicy':
        return (item.spice_level || 0) >= 1;
      case 'bestseller':
        return (item.tags || '').includes('bestseller');
      case 'all':
      default:
        return true;
    }
  }

  getFavorites() {
    try {
      return JSON.parse(localStorage.getItem('cc_favorites') || '[]');
    } catch {
      return [];
    }
  }

  toggleFavorite(itemId) {
    let favs = this.getFavorites();
    if (favs.includes(itemId)) {
      favs = favs.filter((id) => id !== itemId);
      showToast('Removed from favorites', { type: 'info' });
    } else {
      favs.push(itemId);
      showToast('Saved to your favorites!', { type: 'success' });
    }
    localStorage.setItem('cc_favorites', JSON.stringify(favs));
    this.renderMenuGrid();
  }

  renderMenuGrid() {
    const container = document.getElementById('menu-sections-container');
    if (!container) return;

    let hasMatches = false;
    let html = '';

    this.categories.forEach((cat) => {
      const filtered = cat.items.filter((it) => this.filterItem(it));
      if (filtered.length === 0) return;
      hasMatches = true;

      let sectionTitle = cat.name.toUpperCase();
      if (!sectionTitle.includes('OUR') && !sectionTitle.includes('SPECIAL')) {
        sectionTitle = `OUR SPECIAL ${sectionTitle}`;
      }

      html += `
        <section id="cat-group-${cat.slug}" class="menu-category-group">
          <div class="category-group-header">
            <h2 class="category-group-title font-display">${sectionTitle}</h2>
            <div class="carousel-nav-arrows">
              <button type="button" class="carousel-nav-btn prev-btn" data-target="track-${cat.slug}" aria-label="Previous dishes" title="Previous">
                <svg width="16" height="16"><use href="#icon-chevron-left"/></svg>
              </button>
              <button type="button" class="carousel-nav-btn next-btn" data-target="track-${cat.slug}" aria-label="Next dishes" title="Next">
                <svg width="16" height="16"><use href="#icon-chevron-right"/></svg>
              </button>
            </div>
          </div>
          <div class="menu-carousel-track" id="track-${cat.slug}">
            ${filtered.map((item) => this.renderItemCard(item, cat.icon)).join('')}
          </div>
        </section>
      `;
    });

    if (!hasMatches) {
      container.innerHTML = `
        <div class="empty-state">
          <svg width="40" height="40" class="text-muted"><use href="#icon-search"/></svg>
          <h3 class="font-display text-xl text-cream">No dishes found</h3>
          <p class="text-sm text-muted">Try adjusting your search terms or dietary filters.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = html;
    this.attachCardEventListeners();
    this.initCategoryScrollSpy();
  }

  renderItemCard(item, catIcon) {
    const isSoldOut = !item.is_available;
    const isBestseller = (item.tags || '').includes('bestseller');
    const isFavorited = this.getFavorites().includes(item.id);

    return `
      <article class="menu-item-card ${isSoldOut ? 'sold-out' : ''}" data-item-id="${item.id}" tabindex="0" role="button" aria-label="${item.name}, ${formatPrice(item.effective_price || item.base_price)}">
        <div class="item-visual-banner" aria-hidden="true">
          ${item.image_url ? `<img src="${item.image_url}" alt="${item.name}" class="item-card-img" loading="lazy" onerror="this.style.display='none';">` : ''}
          <div class="item-fallback-icon" style="${item.image_url ? 'opacity: 0;' : 'opacity: 0.35;'} position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none;">
            <svg class="item-visual-icon" width="48" height="48"><use href="#icon-${catIcon || 'coffee'}"/></svg>
          </div>
          <div class="item-badges-layer">
            <span class="veg-indicator ${item.is_veg ? 'veg' : 'non-veg'}" title="${item.is_veg ? 'Vegetarian' : 'Non-Vegetarian'}"></span>
            ${isBestseller ? `<span class="item-bestseller-badge"><svg width="10" height="10"><use href="#icon-star"/></svg> Bestseller</span>` : ''}
          </div>
          <button type="button" class="card-fav-btn ${isFavorited ? 'favorited' : ''}" data-id="${item.id}" aria-label="Save to favorites" title="Favorite">
            <svg width="16" height="16" fill="${isFavorited ? '#C8773E' : 'none'}" stroke="currentColor"><use href="#icon-heart"/></svg>
          </button>
        </div>

        <div class="item-content">
          <div class="flex justify-between items-start gap-2">
            <h3 class="item-name font-display">${item.name}</h3>
            <button type="button" class="item-review-pill" data-action="reviews" data-id="${item.id}" aria-label="View reviews for ${item.name}">
              <span class="text-amber">★</span>
              <span>${item.review_count > 0 ? `${item.avg_rating} (${item.review_count})` : 'Reviews'}</span>
            </button>
          </div>
          <p class="item-description">${item.description || ''}</p>

          <div class="item-footer">
            <div class="item-price-block">
              <span class="item-price">${formatPrice(item.effective_price || item.base_price)}</span>
            </div>

            ${isSoldOut
              ? `<span class="badge badge-brick font-medium">Sold Out</span>`
              : `<button class="btn btn-primary btn-sm item-order-btn item-add-btn" data-action="customise" data-id="${item.id}" aria-label="Order ${item.name}">
                   <span>Order Now</span>
                 </button>`
            }
          </div>
        </div>
      </article>
    `;
  }

  attachCarouselAndCardEvents() {
    document.querySelectorAll('.item-review-pill').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const itemId = btn.getAttribute('data-id');
        if (itemId) this.openItemReviewsModal(itemId);
      });
    });

    const revClose = document.getElementById('item-reviews-close-btn');
    const revModal = document.getElementById('item-reviews-modal');
    if (revClose && revModal && !revClose.dataset.bound) {
      revClose.dataset.bound = '1';
      revClose.addEventListener('click', () => { revModal.hidden = true; });
    }
  }

  async openItemReviewsModal(itemId) {
    const modal = document.getElementById('item-reviews-modal');
    const titleEl = document.getElementById('item-reviews-title');
    const summaryEl = document.getElementById('item-reviews-summary');
    const listEl = document.getElementById('item-reviews-list');
    if (!modal || !listEl) return;

    listEl.innerHTML = '<div class="text-xs text-muted text-center py-4">Loading reviews...</div>';
    modal.hidden = false;

    try {
      const data = await api.get(`/api/menu/items/${itemId}/reviews`);
      if (titleEl) titleEl.textContent = `${data.item_name} Reviews`;
      if (summaryEl) {
        summaryEl.textContent = data.review_count > 0
          ? `★ ${data.avg_rating} average from ${data.review_count} review${data.review_count === 1 ? '' : 's'}`
          : 'No reviews yet — be the first after your order is processed!';
      }
      const reviews = data.reviews || [];
      if (reviews.length === 0) {
        listEl.innerHTML = '<div class="text-sm text-muted text-center py-6">No customer reviews yet for this item.</div>';
        return;
      }
      listEl.innerHTML = reviews.map((r) => `
        <div class="card p-3">
          <div class="flex justify-between items-center mb-1">
            <span class="text-amber font-semibold text-sm">${'★'.repeat(r.score)}${'☆'.repeat(5 - r.score)}</span>
            <span class="text-xs text-muted">${r.rated_at}</span>
          </div>
          <p class="text-sm text-cream">${r.comment || 'Rated without comment'}</p>
        </div>
      `).join('');
    } catch (err) {
      listEl.innerHTML = `<div class="text-xs text-brick text-center py-4">${err.message || 'Could not load reviews'}</div>`;
    }
  }

  attachCardEventListeners() {
    this.attachCarouselAndCardEvents();

    document.querySelectorAll('.carousel-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-target');
        const track = document.getElementById(targetId);
        if (!track) return;
        const scrollAmount = track.clientWidth * 0.75;
        if (btn.classList.contains('prev-btn')) {
          track.scrollBy({ left: -scrollAmount, behavior: 'smooth' });
        } else {
          track.scrollBy({ left: scrollAmount, behavior: 'smooth' });
        }
      });
    });

    document.querySelectorAll('.card-fav-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const itemId = parseInt(btn.getAttribute('data-id'), 10);
        this.toggleFavorite(itemId);
      });
    });

    document.querySelectorAll('.menu-item-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.card-fav-btn') || e.target.closest('.item-review-pill')) return;
        if (card.classList.contains('sold-out')) return;
        const itemId = parseInt(card.getAttribute('data-item-id'), 10);
        const item = this.allItems.find((i) => i.id === itemId);
        if (item && window.cartApp) {
          window.cartApp.openCustomization(item);
        }
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          card.click();
        }
      });
    });

    document.querySelectorAll('.item-add-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const itemId = parseInt(btn.getAttribute('data-id'), 10);
        const item = this.allItems.find((i) => i.id === itemId);
        if (item && window.cartApp) {
          window.cartApp.openCustomization(item);
        }
      });
    });
  }

  async pollAvailability() {
    try {
      const data = await api.get('/api/menu/availability');
      if (!data?.items) return;

      let changed = false;
      this.allItems.forEach((item) => {
        const serverState = data.items[item.id];
        if (serverState && serverState.available !== item.is_available) {
          item.is_available = serverState.available;
          changed = true;
        }
      });

      if (changed) {
        this.renderMenuGrid();
      }
    } catch {
      // Quiet fail
    }
  }
}

// Safe instantiation (handles cases where DOM is already ready)
function initMenu() {
  if (!window.menuApp) {
    window.menuApp = new MenuApp();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initMenu);
} else {
  initMenu();
}

export { MenuApp };
