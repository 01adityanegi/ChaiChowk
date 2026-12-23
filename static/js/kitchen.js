/**
 * ChaiChowk – Kitchen Display System (KDS) Application
 *
 * Implements:
 *   - PIN protection (stored in sessionStorage)
 *   - Web Audio chime synthesizer
 *   - 3-lane KDS board (Pending -> Preparing -> Ready)
 *   - Elapsed timers with amber (10m) / brick (15m) thresholds
 *   - Out-of-stock toggle panel
 *   - Table service alerts acknowledgment
 *   - Served history with undo
 */

import { api, showToast, startPolling } from './api.js';
import { CONFIG } from './config.js';

class KitchenApp {
  constructor() {
    this.pin = sessionStorage.getItem('cc_kitchen_pin') || '';
    this.audioEnabled = localStorage.getItem('cc_kds_sound') !== 'off';
    this.audioCtx = null;
    this.orders = [];
    this.knownOrderIds = new Set();
    this.newHighlightIds = new Set();
    this.hasLoadedInitialOrders = false;
    this.activeMobileLane = 'all';

    this.init();
  }

  async init() {
    // Inject SVG Sprite
    await this.injectSvgSprite();

    this.initElements();
    this.bindEvents();
    this.startClock();

    if (this.pin) {
      this.unlockKDS(this.pin, false);
    }
  }

  async injectSvgSprite() {
    const container = document.getElementById('svg-sprite-container');
    if (container && container.innerHTML.trim() === '') {
      try {
        const res = await fetch('/static/icons/sprite.svg');
        if (res.ok) container.innerHTML = await res.text();
      } catch (e) {
        console.warn('SVG sprite load error', e);
      }
    }
  }

  initElements() {
    this.pinOverlay = document.getElementById('kds-pin-overlay');
    this.pinForm = document.getElementById('kds-pin-form');
    this.pinInput = document.getElementById('kds-pin-input');
    this.pinError = document.getElementById('kds-pin-error');
    this.root = document.getElementById('kitchen-root');
    this.clockEl = document.getElementById('kds-live-clock');

    // Headers & actions
    this.audioBtn = document.getElementById('kds-audio-btn');
    this.audioLabel = document.getElementById('kds-audio-label');
    this.testSoundBtn = document.getElementById('kds-test-sound-btn');
    this.soundBanner = document.getElementById('kds-sound-banner');
    this.activateSoundBtn = document.getElementById('kds-activate-sound-btn');
    this.newOrderBanner = document.getElementById('kds-new-order-banner');
    this.newOrderText = document.getElementById('kds-new-order-text');
    this.mobileTabs = document.getElementById('kds-mobile-tabs');
    this.stockBtn = document.getElementById('kds-stock-btn');
    this.alertsBtn = document.getElementById('kds-alerts-btn');
    this.alertsBadge = document.getElementById('kds-alerts-badge');
    this.historyBtn = document.getElementById('kds-history-btn');
    this.lockBtn = document.getElementById('kds-lock-btn');

    // Lanes
    this.pendingContainer = document.getElementById('lane-pending-tickets');
    this.preparingContainer = document.getElementById('lane-preparing-tickets');
    this.readyContainer = document.getElementById('lane-ready-tickets');
    this.countPending = document.getElementById('count-pending');
    this.countPreparing = document.getElementById('count-preparing');
    this.countReady = document.getElementById('count-ready');

    // Modals
    this.stockModal = document.getElementById('stock-modal');
    this.stockCloseBtn = document.getElementById('stock-close-btn');
    this.stockList = document.getElementById('stock-items-list');

    this.alertsModal = document.getElementById('alerts-modal');
    this.alertsCloseBtn = document.getElementById('alerts-close-btn');
    this.alertsList = document.getElementById('kds-alerts-list');

    this.historyModal = document.getElementById('history-modal');
    this.historyCloseBtn = document.getElementById('history-close-btn');
    this.historyList = document.getElementById('kds-history-list');
  }

  bindEvents() {
    this.pinForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const enteredPin = this.pinInput.value.trim();
      this.unlockKDS(enteredPin, true);
    });

    this.lockBtn?.addEventListener('click', () => {
      sessionStorage.removeItem('cc_kitchen_pin');
      this.pin = '';
      if (this.root) this.root.hidden = true;
      if (this.pinOverlay) this.pinOverlay.hidden = false;
      if (this.stopPolling) this.stopPolling();
    });

    // Audio chime toggle & mobile unlock
    this.audioBtn?.addEventListener('click', () => this.toggleAudio());
    this.testSoundBtn?.addEventListener('click', () => {
      this.ensureAudioUnlocked(true);
      this.playChime();
      showToast('Kitchen bell chime played', { type: 'info' });
    });
    this.activateSoundBtn?.addEventListener('click', () => {
      this.ensureAudioUnlocked(true);
      this.playChime();
      showToast('Mobile sound & push alerts activated!', { type: 'success' });
    });

    // Unlock Web Audio on first tap anywhere on mobile
    const unlockOnce = () => {
      this.ensureAudioUnlocked(false);
      document.removeEventListener('touchstart', unlockOnce);
      document.removeEventListener('click', unlockOnce);
    };
    document.addEventListener('touchstart', unlockOnce, { passive: true });
    document.addEventListener('click', unlockOnce, { passive: true });

    // Mobile lane switcher
    this.mobileTabs?.querySelectorAll('.kds-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeMobileLane = btn.getAttribute('data-lane') || 'all';
        this.mobileTabs.querySelectorAll('.kds-tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.applyMobileLaneFilter();
      });
    });

    this.updateAudioUI();

    // Stock modal
    this.stockBtn?.addEventListener('click', () => this.openStockModal());
    this.stockCloseBtn?.addEventListener('click', () => {
      if (this.stockModal) this.stockModal.hidden = true;
    });

    // Alerts modal
    this.alertsBtn?.addEventListener('click', () => this.openAlertsModal());
    this.alertsCloseBtn?.addEventListener('click', () => {
      if (this.alertsModal) this.alertsModal.hidden = true;
    });

    // History modal
    this.historyBtn?.addEventListener('click', () => this.openHistoryModal());
    this.historyCloseBtn?.addEventListener('click', () => {
      if (this.historyModal) this.historyModal.hidden = true;
    });
  }

  startClock() {
    const update = () => {
      if (this.clockEl) {
        this.clockEl.textContent = new Date().toLocaleTimeString();
      }
    };
    update();
    setInterval(update, 1000);
  }

  async unlockKDS(pin, showFeedback = true) {
    try {
      // Test PIN against server
      await api.get('/api/kitchen/orders', { 'X-Kitchen-Pin': pin });

      this.pin = pin;
      sessionStorage.setItem('cc_kitchen_pin', pin);

      if (this.pinOverlay) this.pinOverlay.hidden = true;
      if (this.root) this.root.hidden = false;

      // Start live polling for kitchen orders & alerts every 2s
      if (this.stopPolling) this.stopPolling();
      this.pollOrders();
      this.pollAlerts();
      this.stopPolling = startPolling(async () => {
        await this.pollOrders();
        await this.pollAlerts();
      }, 2000);
    } catch (err) {
      if (showFeedback && this.pinError) {
        this.pinError.hidden = false;
        this.pinError.textContent = 'Incorrect PIN. Please try again.';
      }
    }
  }

  ensureAudioUnlocked(requestPush = false) {
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) this.audioCtx = new AudioContextClass();
    }
    if (this.audioCtx?.state === 'suspended') {
      this.audioCtx.resume().then(() => this.updateAudioUI()).catch(() => {});
    }
    if (requestPush && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().then(() => this.updateAudioUI()).catch(() => {});
    }
    this.updateAudioUI();
  }

  updateAudioUI() {
    if (this.audioLabel) {
      this.audioLabel.textContent = this.audioEnabled ? 'Sound ON' : 'Sound OFF';
    }
    if (this.audioBtn) {
      this.audioBtn.classList.toggle('is-active', this.audioEnabled);
    }
    if (this.soundBanner) {
      const needsAudioUnlock = this.audioEnabled && (!this.audioCtx || this.audioCtx.state === 'suspended');
      const needsPush = 'Notification' in window && Notification.permission === 'default';
      this.soundBanner.hidden = !(needsAudioUnlock || needsPush);
    }
  }

  toggleAudio() {
    this.audioEnabled = !this.audioEnabled;
    localStorage.setItem('cc_kds_sound', this.audioEnabled ? 'on' : 'off');
    if (this.audioEnabled) {
      this.ensureAudioUnlocked(true);
      this.playChime();
      showToast('Kitchen bell sound enabled', { type: 'success' });
    } else {
      this.updateAudioUI();
      showToast('Kitchen bell muted', { type: 'info' });
    }
  }

  playChime() {
    if (!this.audioEnabled) return;
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) this.audioCtx = new AudioContextClass();
    }
    if (!this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    try {
      const now = this.audioCtx.currentTime;
      // Crisp 3-tone kitchen service bell chime (cuts through mobile speakers)
      const notes = [
        { freq: 659.25, start: 0.0, dur: 0.25 },   // E5
        { freq: 880.0,  start: 0.14, dur: 0.30 },  // A5
        { freq: 1174.66, start: 0.28, dur: 0.55 }, // D6
      ];
      notes.forEach(({ freq, start, dur }) => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + start);
        gain.gain.setValueAtTime(0.001, now + start);
        gain.gain.exponentialRampToValueAtTime(0.45, now + start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
        osc.connect(gain);
        gain.connect(this.audioCtx.destination);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.02);
      });
    } catch (e) {
      console.warn('Audio play error', e);
    }
  }

  notifyNewOrders(newOrders) {
    if (!newOrders.length) return;
    this.playChime();

    if ('vibrate' in navigator) {
      try {
        navigator.vibrate([250, 100, 250, 100, 350]);
      } catch {}
    }

    const first = newOrders[0];
    const isDel = first.order_type === 'delivery' || first.table_number === 0;
    const sourceLabel = isDel ? 'Home Delivery' : `Table ${first.table_number}`;
    const msg = newOrders.length === 1
      ? `New Order #${first.order_number || first.id} from ${sourceLabel}!`
      : `${newOrders.length} new orders arrived! (Latest: ${sourceLabel})`;

    if (this.newOrderBanner && this.newOrderText) {
      this.newOrderText.textContent = msg;
      this.newOrderBanner.hidden = false;
      clearTimeout(this._bannerTimer);
      this._bannerTimer = setTimeout(() => {
        if (this.newOrderBanner) this.newOrderBanner.hidden = true;
      }, 6000);
    }

    showToast(msg, { type: 'success' });

    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('Chai Chowk Kitchen', { body: msg, tag: 'kds-new-order' });
      } catch {}
    }

    newOrders.forEach((o) => this.newHighlightIds.add(o.id));
    setTimeout(() => {
      newOrders.forEach((o) => this.newHighlightIds.delete(o.id));
      this.renderBoard();
    }, 6000);
  }

  async pollOrders() {
    if (!this.pin) return;
    try {
      const res = await api.get('/api/kitchen/orders', { 'X-Kitchen-Pin': this.pin });
      const orders = res.orders || [];

      if (!this.hasLoadedInitialOrders) {
        orders.forEach((o) => this.knownOrderIds.add(o.id));
        this.hasLoadedInitialOrders = true;
      } else {
        const newlyArrived = orders.filter((o) => !this.knownOrderIds.has(o.id));
        orders.forEach((o) => this.knownOrderIds.add(o.id));
        const newPending = newlyArrived.filter((o) => o.status === 'pending' || o.status === 'placed');
        if (newPending.length > 0) {
          this.notifyNewOrders(newPending);
        }
      }

      this.orders = orders;
      this.renderBoard();
    } catch {
      // Quiet poll error
    }
  }

  applyMobileLaneFilter() {
    const laneMap = {
      pending: document.querySelector('.lane-pending'),
      preparing: document.querySelector('.lane-preparing'),
      ready: document.querySelector('.lane-ready'),
    };
    Object.entries(laneMap).forEach(([key, el]) => {
      if (!el) return;
      el.classList.toggle('mobile-hidden', this.activeMobileLane !== 'all' && this.activeMobileLane !== key);
    });
  }

  renderBoard() {
    const pending = this.orders.filter((o) => o.status === 'pending');
    const preparing = this.orders.filter((o) => o.status === 'preparing');
    const ready = this.orders.filter((o) => o.status === 'ready');

    if (this.countPending) this.countPending.textContent = pending.length;
    if (this.countPreparing) this.countPreparing.textContent = preparing.length;
    if (this.countReady) this.countReady.textContent = ready.length;

    const tAll = document.getElementById('tab-count-all');
    const tPen = document.getElementById('tab-count-pending');
    const tPre = document.getElementById('tab-count-preparing');
    const tRea = document.getElementById('tab-count-ready');
    if (tAll) tAll.textContent = this.orders.length;
    if (tPen) tPen.textContent = pending.length;
    if (tPre) tPre.textContent = preparing.length;
    if (tRea) tRea.textContent = ready.length;

    this.renderLane(this.pendingContainer, pending, 'Start Prep (Send to Brew/Cook)', 'btn-primary');
    this.renderLane(this.preparingContainer, preparing, 'Mark Ready for Table', 'btn-secondary');
    this.renderLane(this.readyContainer, ready, 'Mark Served & Complete', 'btn-secondary');
    this.applyMobileLaneFilter();
  }

  renderLane(container, ordersList, advanceLabel, btnClass) {
    if (!container) return;

    if (ordersList.length === 0) {
      container.innerHTML = `<div class="text-xs text-muted text-center py-8">Lane clear</div>`;
      return;
    }

    container.innerHTML = ordersList
      .map((ord) => {
        // Calculate elapsed minutes
        const elapsedMinutes = Math.floor((Date.now() - new Date(ord.placed_at).getTime()) / 60000);
        let timerClass = '';
        if (elapsedMinutes >= 15) {
          timerClass = 'timer-brick';
        } else if (elapsedMinutes >= 10) {
          timerClass = 'timer-amber';
        }

        const items = ord.items || [];
        const itemsHtml = items
          .map((it) => {
            let modsText = '';
            if (it.modifiers) {
              const parsed = typeof it.modifiers === 'string' ? JSON.parse(it.modifiers) : it.modifiers;
              if (Array.isArray(parsed) && parsed.length > 0) {
                modsText = parsed.map((m) => m.option).join(', ');
              }
            }

            const isItemPack = it.special_note && it.special_note.includes('[Pack for Home]');
            return `
              <div class="kds-ticket-item">
                <div>
                  <span class="ticket-item-qty">${it.quantity}x</span>
                  <span class="ticket-item-name">${it.item_name}</span>
                  ${isItemPack ? '<span class="badge badge-amber text-xs ml-1" style="font-size:0.65rem; padding: 1px 4px;"><svg width="10" height="10" style="display:inline; vertical-align:-1px; margin-right:2px;"><use href="#icon-package"/></svg>Pack for Home</span>' : ''}
                  ${modsText ? `<span class="ticket-item-modifiers">${modsText}</span>` : ''}
                  ${it.special_note ? `<span class="ticket-item-note">Note: "${it.special_note}"</span>` : ''}
                </div>
              </div>
            `;
          })
          .join('');

        const isDelivery = ord.order_type === 'delivery' || ord.table_number === 0;
        const isTakeaway = ord.order_type === 'takeaway' || (ord.kitchen_note && ord.kitchen_note.includes('PACK FOR HOME'));
        const tableBadgeText = isDelivery
          ? `Home Delivery #${ord.id}`
          : isTakeaway
            ? `Table ${ord.table_number} • Takeaway`
            : `Table ${ord.table_number}`;
        const tableBadgeStyle = isDelivery
          ? 'style="background:var(--copper); color:#fff; font-weight:700;"'
          : isTakeaway
            ? 'style="background:var(--amber); color:#1A130E; font-weight:700;"'
            : '';
        const customAdvanceLabel = isDelivery && ord.status === 'ready'
          ? 'Dispatch for Delivery'
          : isTakeaway && ord.status === 'ready'
            ? 'Handover Parcel'
            : advanceLabel;

        const takeawayBannerHtml = isTakeaway ? `
          <div class="text-xs p-1.5 mb-2 flex items-center gap-1 font-bold rounded" style="background:rgba(224,169,59,0.18); color:var(--amber); border:1px solid rgba(224,169,59,0.35);">
            <svg width="14" height="14"><use href="#icon-package"/></svg>
            <span>PACK FOR HOME (TAKEAWAY PARCEL)</span>
          </div>
        ` : '';

        const deliveryMetaHtml = isDelivery ? `
          <div class="text-xs p-2 mb-2" style="background:rgba(200,119,62,0.12); border-radius:var(--radius-sm); border:1px solid rgba(200,119,62,0.25); text-align:left;">
            <div class="font-semibold text-cream">${ord.customer_name || 'Guest'} • ${ord.customer_phone || 'No phone'}</div>
            <div class="text-muted mt-0.5">${ord.delivery_address || 'Address not specified'}</div>
          </div>
        ` : '';

        return `
          <article class="kds-ticket ${timerClass}" data-id="${ord.id}">
            <div class="kds-ticket-header">
              <span class="ticket-table-badge" ${tableBadgeStyle}>${tableBadgeText}</span>
              <div class="ticket-timer text-muted">
                <svg width="14" height="14"><use href="#icon-clock"/></svg>
                <span>${elapsedMinutes}m elapsed</span>
              </div>
            </div>

            ${takeawayBannerHtml}
            ${deliveryMetaHtml}

            <div class="kds-ticket-items">
              ${itemsHtml}
            </div>

            <div class="kds-ticket-footer">
              <button class="btn ${btnClass} btn-advance btn-advance-order" data-id="${ord.id}">
                ${customAdvanceLabel}
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    container.querySelectorAll('.btn-advance-order').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        btn.disabled = true;
        await this.advanceOrderStatus(id);
      });
    });
  }

  async advanceOrderStatus(orderId) {
    try {
      await api.patch(`/api/kitchen/orders/${orderId}/status`, {}, { 'X-Kitchen-Pin': this.pin });
      showToast(`Order #${orderId} advanced`, { type: 'success' });
      this.pollOrders();
    } catch (err) {
      showToast(err.message || 'Could not advance status', { type: 'error' });
    }
  }

  async openStockModal() {
    if (!this.stockModal) return;
    try {
      const res = await api.get('/api/kitchen/stock', { 'X-Kitchen-Pin': this.pin });
      const items = res.items || [];

      if (this.stockList) {
        this.stockList.innerHTML = items
          .map(
            (it) => `
            <div class="stock-item-row">
              <div>
                <span class="font-medium text-sm text-cream block">${it.name}</span>
                <span class="text-xs text-muted block">${it.category_name}</span>
              </div>
              <div class="flex items-center gap-2">
                <button class="btn btn-sm ${it.is_available ? 'btn-secondary' : 'btn-primary'} btn-toggle-avail" data-id="${it.id}" data-val="${it.is_available}">
                  ${it.is_available ? 'In Stock' : '86 / Sold Out'}
                </button>
              </div>
            </div>
          `
          )
          .join('');

        this.stockList.querySelectorAll('.btn-toggle-avail').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-id');
            const current = btn.getAttribute('data-val') === 'true' || btn.getAttribute('data-val') === '1';
            await this.toggleItemStock(id, !current);
            this.openStockModal(); // refresh
          });
        });
      }

      this.stockModal.hidden = false;
    } catch (err) {
      showToast(err.message || 'Failed to load stock', { type: 'error' });
    }
  }

  async toggleItemStock(itemId, isAvailable) {
    try {
      await api.patch(
        `/api/kitchen/items/${itemId}/stock`,
        { is_available: isAvailable },
        { 'X-Kitchen-Pin': this.pin }
      );
      showToast(`Item availability updated`, { type: 'info' });
    } catch (err) {
      showToast(err.message || 'Could not toggle item', { type: 'error' });
    }
  }

  async pollAlerts() {
    if (!this.pin) return;
    try {
      const res = await api.get('/api/kitchen/service-requests', { 'X-Kitchen-Pin': this.pin });
      const reqs = res.requests || [];
      if (this.alertsBadge) {
        this.alertsBadge.textContent = reqs.length;
        this.alertsBadge.hidden = reqs.length === 0;
      }
    } catch {
      // Quiet fail
    }
  }

  async openAlertsModal() {
    if (!this.alertsModal) return;
    try {
      const res = await api.get('/api/kitchen/service-requests', { 'X-Kitchen-Pin': this.pin });
      const reqs = res.requests || [];

      if (this.alertsList) {
        if (reqs.length === 0) {
          this.alertsList.innerHTML = `<p class="text-sm text-muted text-center py-4">No active staff alerts.</p>`;
        } else {
          this.alertsList.innerHTML = reqs
            .map(
              (r) => `
              <div class="card p-3 flex justify-between items-center">
                <div>
                  <span class="badge badge-amber uppercase text-xs">${r.request_type}</span>
                  <span class="font-bold text-sm text-cream ml-2">Table ${r.table_number}</span>
                  ${r.note ? `<p class="text-xs text-muted mt-1">"${r.note}"</p>` : ''}
                </div>
                <button class="btn btn-primary btn-sm btn-resolve-alert" data-id="${r.id}">
                  Acknowledge & Resolve
                </button>
              </div>
            `
            )
            .join('');

          this.alertsList.querySelectorAll('.btn-resolve-alert').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const id = btn.getAttribute('data-id');
              await api.patch(`/api/kitchen/service-requests/${id}`, { action: 'resolve' }, { 'X-Kitchen-Pin': this.pin });
              showToast('Alert resolved', { type: 'success' });
              this.openAlertsModal();
              this.pollAlerts();
            });
          });
        }
      }

      this.alertsModal.hidden = false;
    } catch (err) {
      showToast(err.message || 'Could not load alerts', { type: 'error' });
    }
  }

  async openHistoryModal() {
    if (!this.historyModal) return;
    try {
      const res = await api.get('/api/kitchen/history', { 'X-Kitchen-Pin': this.pin });
      const orders = res.orders || [];

      if (this.historyList) {
        if (orders.length === 0) {
          this.historyList.innerHTML = `<p class="text-sm text-muted text-center py-4">No served orders yet today.</p>`;
        } else {
          this.historyList.innerHTML = orders
            .map(
              (o) => `
              <div class="card p-3 flex justify-between items-center">
                <div>
                  <span class="font-bold text-sm text-cream">Table ${o.table_number} • Order #${o.id}</span>
                  <span class="text-xs text-muted block">Served at ${new Date(o.served_at).toLocaleTimeString()}</span>
                </div>
                <button class="btn btn-secondary btn-sm btn-undo-order" data-id="${o.id}">
                  Undo (Move to Ready)
                </button>
              </div>
            `
            )
            .join('');

          this.historyList.querySelectorAll('.btn-undo-order').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const id = btn.getAttribute('data-id');
              await api.post(`/api/kitchen/history/${id}/undo`, {}, { 'X-Kitchen-Pin': this.pin });
              showToast(`Order #${id} returned to Ready lane`, { type: 'info' });
              this.openHistoryModal();
              this.pollOrders();
            });
          });
        }
      }

      this.historyModal.hidden = false;
    } catch (err) {
      showToast(err.message || 'Could not load history', { type: 'error' });
    }
  }
}

// Instantiate
document.addEventListener('DOMContentLoaded', () => {
  window.kitchenApp = new KitchenApp();
});

export { KitchenApp };

