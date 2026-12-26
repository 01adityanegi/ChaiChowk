/**
 * ChaiChowk – Rider & Delivery Dispatch Console
 */
import { api, showToast, startPolling } from './api.js';

class RiderConsole {
  constructor() {
    this.pin = sessionStorage.getItem('chaichowk_rider_pin') || '';
    this.pinGate = document.getElementById('rider-pin-gate');
    this.consoleEl = document.getElementById('rider-console');
    this.gridEl = document.getElementById('rider-orders-grid');
    this.pinInput = document.getElementById('rider-pin-input');
    this.pinBtn = document.getElementById('rider-pin-submit');

    this.pinBtn?.addEventListener('click', () => this.unlock());
    this.pinInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.unlock();
    });

    this.loadOrders();
    this.stopPolling = startPolling(() => {
      if (this.consoleEl && !this.consoleEl.hidden) this.loadOrders();
    }, 5000);
  }

  headers() {
    return this.pin ? { 'X-Kitchen-Pin': this.pin } : {};
  }

  async unlock() {
    this.pin = (this.pinInput?.value || '').trim();
    if (!this.pin) return;
    sessionStorage.setItem('chaichowk_rider_pin', this.pin);
    await this.loadOrders(true);
  }

  async loadOrders(showErr = false) {
    try {
      const res = await fetch('/api/rider/orders', { headers: this.headers(), credentials: 'same-origin' });
      if (!res.ok) {
        if (showErr) showToast('Invalid PIN or unauthorized', { type: 'error' });
        if (this.pinGate) this.pinGate.hidden = false;
        if (this.consoleEl) this.consoleEl.hidden = true;
        return;
      }
      const data = await res.json();
      if (this.pinGate) this.pinGate.hidden = true;
      if (this.consoleEl) this.consoleEl.hidden = false;
      this.renderOrders(data.orders || []);
    } catch {
      if (showErr) showToast('Failed to connect to server', { type: 'error' });
    }
  }

  renderOrders(orders) {
    if (!this.gridEl) return;
    if (orders.length === 0) {
      this.gridEl.innerHTML = '<div class="text-muted text-sm">No active delivery orders right now.</div>';
      return;
    }

    this.gridEl.innerHTML = orders.map((o) => {
      const itemsText = (o.items || []).map((i) => `${i.quantity}× ${i.item_name}`).join(', ');
      const isDone = o.status === 'delivered';
      return `
        <article class="rider-order-card">
          <div class="flex justify-between items-center">
            <span class="font-mono font-bold text-lg text-cream">Order #${o.id}</span>
            <span class="badge ${isDone ? 'badge-sage' : 'badge-copper'} uppercase">${o.status}</span>
          </div>
          <div class="text-sm">
            <div class="font-semibold text-cream">${o.customer_name || 'Guest'} • ${o.customer_phone || ''}</div>
            <div class="text-xs text-muted mt-1">${o.delivery_address || 'No address'}</div>
            ${o.delivery_instructions ? `<div class="text-xs text-copper mt-1">Note: ${o.delivery_instructions}</div>` : ''}
          </div>
          <div class="text-xs text-muted">${itemsText}</div>
          <div class="flex justify-between items-center text-xs">
            <span>Rider: <strong class="text-cream">${o.rider_name || 'Unassigned'}</strong></span>
            <span class="font-semibold text-cream">₹${Math.round(o.total_amount)} (${o.payment_status})</span>
          </div>
          ${!isDone ? `
            <div class="flex gap-2 mt-1">
              <button class="btn btn-secondary btn-sm flex-1 js-sim-step" data-id="${o.id}">Simulate GPS Step</button>
              <button class="btn btn-secondary btn-sm js-gps-now" data-id="${o.id}" data-rider="${o.rider_id || ''}">Use My GPS</button>
            </div>
            <div class="flex gap-2 mt-1">
              <input type="text" maxlength="4" inputmode="numeric" placeholder="4-digit OTP" class="form-input text-center font-mono js-otp-input" data-id="${o.id}" style="width: 120px;" />
              <button class="btn btn-primary btn-sm flex-1 js-deliver-btn" data-id="${o.id}">Verify & Deliver</button>
            </div>
          ` : `<div class="text-xs text-sage">Delivered at ${o.delivered_at || ''}</div>`}
        </article>
      `;
    }).join('');

    this.gridEl.querySelectorAll('.js-sim-step').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const res = await fetch(`/api/rider/orders/${id}/simulate-step`, {
          method: 'POST',
          headers: this.headers(),
          credentials: 'same-origin',
        });
        const data = await res.json();
        if (res.ok) {
          const t = data.tracking;
          showToast(`Order #${id}: ${t.distance_remaining_km} km away (${t.progress_pct}%)`, { type: 'success' });
          this.loadOrders();
        } else {
          showToast(data.error || 'Could not simulate step', { type: 'error' });
        }
      });
    });

    this.gridEl.querySelectorAll('.js-gps-now').forEach((btn) => {
      btn.addEventListener('click', () => {
        const riderId = btn.getAttribute('data-rider');
        if (!riderId) {
          showToast('Assign a rider first', { type: 'error' });
          return;
        }
        if (!navigator.geolocation) {
          showToast('Geolocation not supported', { type: 'error' });
          return;
        }
        navigator.geolocation.getCurrentPosition(async (pos) => {
          const res = await fetch('/api/rider/location', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...this.headers() },
            credentials: 'same-origin',
            body: JSON.stringify({
              rider_id: Number(riderId),
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
            }),
          });
          if (res.ok) showToast('Live GPS updated', { type: 'success' });
        });
      });
    });

    this.gridEl.querySelectorAll('.js-deliver-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const otpInput = this.gridEl.querySelector(`.js-otp-input[data-id="${id}"]`);
        const otp = (otpInput?.value || '').trim();
        const res = await fetch(`/api/rider/orders/${id}/deliver`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...this.headers() },
          credentials: 'same-origin',
          body: JSON.stringify({ otp }),
        });
        const data = await res.json();
        if (res.ok) {
          showToast(`Order #${id} delivered!`, { type: 'success' });
          this.loadOrders();
        } else {
          showToast(data.error || 'Invalid OTP', { type: 'error' });
        }
      });
    });
  }
}

document.addEventListener('DOMContentLoaded', () => new RiderConsole());
