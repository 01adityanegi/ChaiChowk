/**
 * ChaiChowk – Live Order Tracker, Table Service & Bill Split
 *
 * Implements:
 *   - Short-polling order status sync (every 4s)
 *   - Stepper transitions (Pending -> Preparing -> Ready -> Served)
 *   - Haptic vibration and toast alerts on Ready
 *   - Table Service requests (Call Waiter, Water, Bill)
 *   - Bill splitting calculator and UPI deep-link payment
 *   - Per-dish 5-star ratings submission
 */

import { api, formatPrice, getDeviceUUID, getSessionToken, getTableNumber, showToast, startPolling } from './api.js';
import { CONFIG } from './config.js';

class TrackerApp {
  constructor() {
    this.tableNumber = getTableNumber();
    this.deviceUUID = getDeviceUUID();
    this.currentOrders = [];
    this.activeOrder = null;
    this.ratingTarget = null;
    this.selectedStars = 5;
    this.cachedHistoryOrders = [];
    this.currentHistoryFilter = 'all';

    this.initElements();
    this.bindEvents();
    this.pollOrders();

    // Start live order polling every 2s (live, no reload needed)
    this.stopPolling = startPolling(() => this.pollOrders(), 2000);
    this.refreshLoyalty();
  }

  initElements() {
    // Banner elements
    this.activeBanner = document.getElementById('active-order-banner');
    this.activeOrderLabel = document.getElementById('active-order-label');
    this.viewActiveOrderBtn = document.getElementById('view-active-order-btn');

    // Tracker Modal elements
    this.trackerModal = document.getElementById('tracker-modal');
    this.trackerCloseBtn = document.getElementById('tracker-close-btn');
    this.trackerOrderId = document.getElementById('tracker-order-id');
    this.trackerEtaVal = document.getElementById('tracker-eta-val');
    this.trackerStatusDesc = document.getElementById('tracker-status-desc');
    this.trackerItemsList = document.getElementById('tracker-items-list');
    this.trackerBillBtn = document.getElementById('tracker-bill-btn');

    // Live Delivery Tracking Panel elements
    this.deliveryPanel = document.getElementById('delivery-tracking-panel');
    this.deliveryDistanceLabel = document.getElementById('delivery-distance-label');
    this.deliveryProgressBadge = document.getElementById('delivery-progress-badge');
    this.deliveryLiveMapEl = document.getElementById('delivery-live-map');
    this.deliveryAddressLine = document.getElementById('delivery-address-line');
    this.deliveryRiderName = document.getElementById('delivery-rider-name');
    this.deliveryRiderVehicle = document.getElementById('delivery-rider-vehicle');
    this.deliveryRiderCall = document.getElementById('delivery-rider-call');
    this.deliveryOtpCard = document.getElementById('delivery-otp-card');
    this.deliveryHandoverOtp = document.getElementById('delivery-handover-otp');
    this.deliveryMap = null;
    this.deliveryMarkers = {};
    this.deliveryRouteLine = null;

    // Order History Modal elements
    this.headerHistoryBtn = document.getElementById('header-history-btn');
    this.headerHistoryBadge = document.getElementById('header-history-badge');
    this.mobileOrdersBadge = document.getElementById('mobile-orders-badge');
    this.historyModal = document.getElementById('order-history-modal');
    this.historyCloseBtn = document.getElementById('history-close-btn');
    this.historyContainer = document.getElementById('history-orders-container');
    this.historyTabs = document.querySelectorAll('.history-tab-btn');
    this.historyTablePill = document.getElementById('history-table-pill');

    // Mobile nav items
    this.mobileNavItems = document.querySelectorAll('.mobile-nav-item');

    // Service Modal elements
    this.serviceModal = document.getElementById('service-modal');
    this.serviceTriggerBtn = document.getElementById('service-trigger-btn');
    this.serviceCloseBtn = document.getElementById('service-close-btn');
    this.serviceNoteInput = document.getElementById('service-note-input');

    // Bill Modal elements
    this.billModal = document.getElementById('bill-modal');
    this.billCloseBtn = document.getElementById('bill-close-btn');
    this.billTableLabel = document.getElementById('bill-table-label');
    this.billInvoiceNo = document.getElementById('bill-invoice-no');
    this.billInvoiceDate = document.getElementById('bill-invoice-date');
    this.billStatusBadge = document.getElementById('bill-status-badge');
    this.billItemsList = document.getElementById('bill-items-list');
    this.billSubtotal = document.getElementById('bill-subtotal');
    this.billDiscountRow = document.getElementById('bill-discount-row');
    this.billDiscountLabel = document.getElementById('bill-discount-label');
    this.billDiscount = document.getElementById('bill-discount');
    this.billTax = document.getElementById('bill-tax');
    this.billGrandTotal = document.getElementById('bill-grand-total');
    this.billPaidRow = document.getElementById('bill-paid-row');
    this.billPaidAmount = document.getElementById('bill-paid-amount');
    this.billDueRow = document.getElementById('bill-due-row');
    this.billDueAmount = document.getElementById('bill-due-amount');
    this.billPrintBtn = document.getElementById('bill-print-btn');
    this.billPaidBanner = document.getElementById('bill-paid-banner');
    this.billSettlementSection = document.getElementById('bill-settlement-section');
    this.billUpiLink = document.getElementById('bill-upi-link');
    this.billCashBtn = document.getElementById('bill-cash-btn');
    this.splitSlider = document.getElementById('split-slider');
    this.splitMinusBtn = document.getElementById('split-minus-btn');
    this.splitPlusBtn = document.getElementById('split-plus-btn');
    this.splitPersonCount = document.getElementById('split-person-count');
    this.splitEachAmount = document.getElementById('split-each-amount');

    // Bill settlement controls
    this.billSettleBtn = document.getElementById('bill-settle-btn');
    this.billSettleBtnText = document.getElementById('bill-settle-btn-text');
    this.billCallStaffBtn = document.getElementById('bill-call-staff-btn');
    this.billUpiDeepLink = document.getElementById('bill-upi-deep-link');
    this.selectedBillMethod = 'upi';

    // Rating Modal elements
    this.ratingModal = document.getElementById('rating-modal');
    this.ratingCloseBtn = document.getElementById('rating-close-btn');
    this.ratingDishName = document.getElementById('rating-dish-name');
    this.ratingComment = document.getElementById('rating-comment');
    this.ratingSubmitBtn = document.getElementById('rating-submit-btn');
    this.starButtons = document.querySelectorAll('.star-btn');

    // Loyalty / Coupons Modal elements
    this.headerLoyaltyBtn = document.getElementById('header-loyalty-btn');
    this.headerLoyaltyBadge = document.getElementById('header-loyalty-badge');
    this.loyaltyModal = document.getElementById('loyalty-modal');
    this.loyaltyCloseBtn = document.getElementById('loyalty-close-btn');
    this.loyaltyStampsGrid = document.getElementById('loyalty-stamps-grid');
    this.loyaltyStampsText = document.getElementById('loyalty-stamps-text');
    this.loyaltyCouponsList = document.getElementById('loyalty-coupons-list');
    this.claimFreeCoffeeBtn = document.getElementById('claim-free-coffee-btn');
  }

  bindEvents() {
    // Active banner trigger
    this.viewActiveOrderBtn?.addEventListener('click', () => {
      if (this.activeOrder) this.openTracker(this.activeOrder);
    });

    // Tracker close
    this.trackerCloseBtn?.addEventListener('click', () => {
      if (this.trackerModal) this.trackerModal.hidden = true;
    });

    // Tracker bill button
    this.trackerBillBtn?.addEventListener('click', () => {
      if (this.trackerModal) this.trackerModal.hidden = true;
      this.openBillModal();
    });

    // Order History modal triggers
    this.headerHistoryBtn?.addEventListener('click', () => this.openHistoryModal());
    this.historyCloseBtn?.addEventListener('click', () => {
      if (this.historyModal) this.historyModal.hidden = true;
    });
    this.historyModal?.addEventListener('click', (e) => {
      if (e.target === this.historyModal) this.historyModal.hidden = true;
    });

    // Order History tabs
    this.historyTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        this.historyTabs.forEach((t) => {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');
        const filter = tab.getAttribute('data-history-filter') || 'all';
        this.currentHistoryFilter = filter;
        this.renderOrderHistory(this.cachedHistoryOrders, filter);
      });
    });

    // Mobile Bottom Navigation Bar handler
    this.bindMobileNav();

    // Service request modal open/close
    this.serviceTriggerBtn?.addEventListener('click', () => {
      if (this.serviceModal) this.serviceModal.hidden = false;
    });
    this.serviceCloseBtn?.addEventListener('click', () => {
      if (this.serviceModal) this.serviceModal.hidden = true;
    });

    // Service buttons
    document.querySelectorAll('.btn-service').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.getAttribute('data-type');
        this.submitServiceRequest(type);
      });
    });

    // Bill modal open/close
    this.billCloseBtn?.addEventListener('click', () => {
      if (this.billModal) this.billModal.hidden = true;
    });
    this.billModal?.addEventListener('click', (e) => {
      if (e.target === this.billModal) this.billModal.hidden = true;
    });
    this.billPrintBtn?.addEventListener('click', () => {
      window.print();
    });

    // Split bill slider events
    this.splitSlider?.addEventListener('input', (e) => this.updateSplit(parseInt(e.target.value, 10)));
    this.splitMinusBtn?.addEventListener('click', () => {
      if (this.splitSlider && this.splitSlider.value > 1) {
        this.splitSlider.value = parseInt(this.splitSlider.value, 10) - 1;
        this.updateSplit(parseInt(this.splitSlider.value, 10));
      }
    });
    this.splitPlusBtn?.addEventListener('click', () => {
      if (this.splitSlider && this.splitSlider.value < 10) {
        this.splitSlider.value = parseInt(this.splitSlider.value, 10) + 1;
        this.updateSplit(parseInt(this.splitSlider.value, 10));
      }
    });

    this.billCashBtn?.addEventListener('click', () => {
      this.submitServiceRequest('bill', 'Customer requested bill presentation and cash payment at table');
      showToast('Staff notified for bill settlement at your table', { type: 'success' });
    });

    // Bill settlement method selector
    document.querySelectorAll('[data-bill-method]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const method = chip.getAttribute('data-bill-method') || 'upi';
        this.selectBillMethod(method);
      });
    });

    this.billSettleBtn?.addEventListener('click', () => this.settleBillPayment());
    this.billCallStaffBtn?.addEventListener('click', () => {
      this.submitServiceRequest('bill', 'Customer requested printed receipt and payment assistance at table');
      showToast('Staff notified. A table runner is on their way.', { type: 'success' });
    });

    // Rating star selection
    this.starButtons.forEach((star) => {
      star.addEventListener('click', () => {
        const val = parseInt(star.getAttribute('data-value'), 10);
        this.setStarRating(val);
      });
    });

    this.ratingCloseBtn?.addEventListener('click', () => {
      if (this.ratingModal) this.ratingModal.hidden = true;
      this.ratingTarget = null;
    });

    this.ratingSubmitBtn?.addEventListener('click', () => this.submitDishRating());

    // Loyalty / Coupons Modal triggers
    this.headerLoyaltyBtn?.addEventListener('click', () => this.openLoyaltyModal());
    this.loyaltyCloseBtn?.addEventListener('click', () => {
      if (this.loyaltyModal) this.loyaltyModal.hidden = true;
    });
    this.claimFreeCoffeeBtn?.addEventListener('click', () => this.claimFreeCoffee());
  }

  async pollOrders() {
    let table = this.tableNumber;
    if (table === null || table === undefined) {
      table = getTableNumber();
      if (table !== null && table !== undefined) {
        this.tableNumber = table;
      } else {
        table = 0;
      }
    }
    const sessionToken = getSessionToken(table);
    if (!sessionToken) return;

    try {
      const data = await api.get(`/api/table/${table}/orders`);
      const orders = data.orders || [];
      const prevOrders = this.currentOrders;
      this.currentOrders = orders;

      // Find active orders (pending, preparing, ready, out_for_delivery)
      const active = orders.find((o) => ['pending', 'preparing', 'ready', 'out_for_delivery'].includes(o.status));
      this.activeOrder = active || orders[0] || null;

      // Detect status change to ready or out_for_delivery -> trigger vibration & alert
      if (active && prevOrders.length > 0) {
        const prev = prevOrders.find((o) => o.id === active.id);
        const isTakeaway = active.order_type === 'takeaway' || (active.kitchen_note && active.kitchen_note.includes('PACK FOR HOME'));
        if (prev && prev.status !== 'ready' && active.status === 'ready') {
          if (navigator.vibrate) navigator.vibrate([250, 100, 250]);
          let msg = `Order #${active.id} is Ready! Freshly prepared for your table.`;
          if (isTakeaway) {
            msg = `Order #${active.id} is Packed & Ready for Pickup! (Pack for Home)`;
          } else if (active.order_type === 'delivery' || table === 0) {
            msg = `Order #${active.id} is Packed & Ready for dispatch!`;
          }
          showToast(msg, { type: 'success', duration: 6000 });
        } else if (prev && prev.status !== 'out_for_delivery' && active.status === 'out_for_delivery') {
          if (navigator.vibrate) navigator.vibrate([250, 100, 250]);
          showToast(`Order #${active.id} is Out for Delivery to your doorstep!`, { type: 'success', duration: 6000 });
        }
      }

      this.updateActiveBanner(active);

      // Update badge states for Order History
      const activeCount = orders.filter((o) => ['pending', 'preparing', 'ready', 'out_for_delivery'].includes(o.status)).length;
      if (this.headerHistoryBadge) {
        this.headerHistoryBadge.hidden = activeCount === 0;
      }
      if (this.mobileOrdersBadge) {
        this.mobileOrdersBadge.hidden = activeCount === 0;
      }

      // If tracker modal is open for this order, refresh its UI & live delivery GPS
      if (this.trackerModal && !this.trackerModal.hidden && this.activeOrder) {
        this.updateTrackerUI(this.activeOrder);
        if (this.activeOrder.order_type === 'delivery' || table === 0) {
          this.refreshDeliveryTracking(this.activeOrder.id);
        }
      }

      // If history modal is open, silently sync without interrupting scroll or wiping DOM
      if (this.historyModal && !this.historyModal.hidden) {
        this.syncHistorySilently();
      }
    } catch {
      // Quiet fail
    }
  }

  updateDeliveryMap(t) {
    if (!this.deliveryLiveMapEl || typeof window.L === 'undefined' || !t.origin || !t.destination) return;

    const L = window.L;
    const origin = [Number(t.origin.lat), Number(t.origin.lng)];
    const dest = [Number(t.destination.lat), Number(t.destination.lng)];
    const riderPos = t.rider
      ? [Number(t.rider.lat), Number(t.rider.lng)]
      : origin;

    if (!this.deliveryMap) {
      this.deliveryMap = L.map(this.deliveryLiveMapEl, {
        zoomControl: true,
        attributionControl: false,
      });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
      }).addTo(this.deliveryMap);

      const makeIcon = (emoji, border) => L.divIcon({
        className: 'delivery-pin-wrapper',
        html: `<div class="delivery-pin-badge" style="border-color:${border};">${emoji}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });

      this.deliveryMarkers.origin = L.marker(origin, { icon: makeIcon('☕', '#C8773E') })
        .addTo(this.deliveryMap)
        .bindPopup('Chai Chowk Kitchen');
      this.deliveryMarkers.dest = L.marker(dest, { icon: makeIcon('🏠', '#2E7D32') })
        .addTo(this.deliveryMap)
        .bindPopup(t.delivery_address || 'Delivery Doorstep');
      this.deliveryMarkers.rider = L.marker(riderPos, { icon: makeIcon('🛵', '#C8773E') })
        .addTo(this.deliveryMap)
        .bindPopup(t.rider ? `${t.rider.name} (Rider)` : 'Preparing at Kitchen');

      this.deliveryRouteLine = L.polyline([origin, dest], {
        color: '#C8773E',
        weight: 4,
        opacity: 0.75,
        dashArray: '8, 8',
      }).addTo(this.deliveryMap);

      this.deliveryMap.fitBounds(L.latLngBounds([origin, dest, riderPos]), { padding: [28, 28] });
    } else {
      this.deliveryMarkers.origin.setLatLng(origin);
      this.deliveryMarkers.dest.setLatLng(dest);
      this.deliveryMarkers.rider.setLatLng(riderPos);
      if (this.deliveryRouteLine) {
        this.deliveryRouteLine.setLatLngs([origin, dest]);
      }
    }

    setTimeout(() => {
      if (this.deliveryMap) this.deliveryMap.invalidateSize();
    }, 80);
  }

  updateActiveBanner(activeOrder) {
    if (!this.activeBanner) return;

    if (!activeOrder) {
      this.activeBanner.hidden = true;
      return;
    }

    this.activeBanner.hidden = false;
    const isTakeaway = activeOrder.order_type === 'takeaway' || (activeOrder.kitchen_note && activeOrder.kitchen_note.includes('PACK FOR HOME'));
    const isDelivery = !isTakeaway && (activeOrder.order_type === 'delivery' || this.tableNumber === 0);

    const labels = isTakeaway ? {
      pending: 'Takeaway Order Received (Pack for Home)',
      preparing: 'Chef is Preparing & Packaging Your Parcel',
      ready: 'Parcel Packed & Ready for Pickup!',
      served: 'Parcel Picked Up / Handed Over',
    } : (isDelivery ? {
      pending: 'Delivery Order Received in Kitchen',
      preparing: 'Chef is Preparing Your Delivery Box',
      ready: 'Packed & Awaiting Courier',
      out_for_delivery: 'Out for Delivery to Your Doorstep',
    } : {
      pending: 'Order Received in Kitchen',
      preparing: 'Chef is Preparing Your Order',
      ready: 'Order is Ready & Being Served',
    });

    if (this.activeOrderLabel) {
      this.activeOrderLabel.textContent = labels[activeOrder.status] || 'Order in progress';
    }
  }

  openTracker(order) {
    this.activeOrder = order;
    this.updateTrackerUI(order);
    if (this.trackerModal) this.trackerModal.hidden = false;
    const isDelivery = order.order_type === 'delivery' || this.tableNumber === 0;
    if (isDelivery && order.order_type !== 'takeaway') {
      this.refreshDeliveryTracking(order.id);
    }
  }

  async refreshDeliveryTracking(orderId) {
    if (!this.deliveryPanel) return;
    try {
      const res = await api.get(`/api/orders/${orderId}/delivery-tracking`);
      const t = res.tracking;
      if (!t) return;

      this.deliveryPanel.hidden = false;

      if (this.deliveryDistanceLabel) {
        if (t.status === 'delivered' || t.status === 'served') {
          this.deliveryDistanceLabel.textContent = 'Arrived at your doorstep';
        } else if (t.rider) {
          this.deliveryDistanceLabel.textContent = `${t.distance_remaining_km} km away • ETA ${t.eta_minutes} min`;
        } else {
          this.deliveryDistanceLabel.textContent = `${t.total_distance_km} km from kitchen`;
        }
      }

      const pct = Math.max(0, Math.min(100, Number(t.progress_pct || 0)));
      if (this.deliveryProgressBadge) {
        this.deliveryProgressBadge.textContent = `${pct}%`;
      }

      // Update real interactive Leaflet map
      this.updateDeliveryMap(t);

      if (this.deliveryAddressLine) {
        this.deliveryAddressLine.textContent = t.delivery_address ? `Delivering to: ${t.delivery_address}` : '';
      }

      if (t.rider) {
        if (this.deliveryRiderName) this.deliveryRiderName.textContent = t.rider.name;
        if (this.deliveryRiderVehicle) {
          const v = [t.rider.vehicle_type, t.rider.vehicle_number].filter(Boolean).join(' • ');
          this.deliveryRiderVehicle.textContent = v || 'Delivery Partner';
        }
        if (this.deliveryRiderCall && t.rider.phone) {
          this.deliveryRiderCall.href = `tel:${t.rider.phone}`;
          this.deliveryRiderCall.hidden = false;
        }
      } else {
        if (this.deliveryRiderName) this.deliveryRiderName.textContent = 'Assigning delivery partner...';
        if (this.deliveryRiderVehicle) this.deliveryRiderVehicle.textContent = 'Will be assigned once packed';
        if (this.deliveryRiderCall) this.deliveryRiderCall.hidden = true;
      }

      if (this.deliveryOtpCard && this.deliveryHandoverOtp) {
        if (t.handover_otp && t.status !== 'delivered' && t.status !== 'served') {
          this.deliveryOtpCard.hidden = false;
          this.deliveryHandoverOtp.textContent = t.handover_otp;
        } else {
          this.deliveryOtpCard.hidden = true;
        }
      }

      if (this.trackerEtaVal && t.eta_minutes !== undefined && t.status === 'out_for_delivery') {
        this.trackerEtaVal.textContent = `${t.eta_minutes} mins`;
      }
    } catch {
      // Quiet fail
    }
  }

  updateDeliveryMap(t) {
    if (!this.deliveryLiveMapEl || typeof window.L === 'undefined' || !t.origin || !t.destination) return;

    const L = window.L;
    const origin = [Number(t.origin.lat), Number(t.origin.lng)];
    const dest = [Number(t.destination.lat), Number(t.destination.lng)];
    const riderPos = t.rider
      ? [Number(t.rider.lat), Number(t.rider.lng)]
      : origin;

    if (!this.deliveryMap) {
      this.deliveryMap = L.map(this.deliveryLiveMapEl, {
        zoomControl: true,
        attributionControl: false,
      });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
      }).addTo(this.deliveryMap);

      const makeIcon = (emoji, border) => L.divIcon({
        className: 'delivery-pin-wrapper',
        html: `<div class="delivery-pin-badge" style="border-color:${border};">${emoji}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });

      this.deliveryMarkers.origin = L.marker(origin, { icon: makeIcon('☕', '#C8773E') })
        .addTo(this.deliveryMap)
        .bindPopup('Chai Chowk Kitchen');
      this.deliveryMarkers.dest = L.marker(dest, { icon: makeIcon('🏠', '#2E7D32') })
        .addTo(this.deliveryMap)
        .bindPopup(t.delivery_address || 'Delivery Doorstep');
      this.deliveryMarkers.rider = L.marker(riderPos, { icon: makeIcon('🛵', '#C8773E') })
        .addTo(this.deliveryMap)
        .bindPopup(t.rider ? `${t.rider.name} (Rider)` : 'Preparing at Kitchen');

      this.deliveryRouteLine = L.polyline([origin, dest], {
        color: '#C8773E',
        weight: 4,
        opacity: 0.75,
        dashArray: '8, 8',
      }).addTo(this.deliveryMap);

      this.deliveryMap.fitBounds(L.latLngBounds([origin, dest, riderPos]), { padding: [28, 28] });
    } else {
      this.deliveryMarkers.origin.setLatLng(origin);
      this.deliveryMarkers.dest.setLatLng(dest);
      this.deliveryMarkers.rider.setLatLng(riderPos);
      if (this.deliveryRouteLine) {
        this.deliveryRouteLine.setLatLngs([origin, dest]);
      }
    }

    setTimeout(() => {
      if (this.deliveryMap) this.deliveryMap.invalidateSize();
    }, 80);
  }

  updateTrackerUI(order) {
    if (!order) return;

    const isTakeaway = order.order_type === 'takeaway' || (order.kitchen_note && order.kitchen_note.includes('PACK FOR HOME'));
    const isDelivery = !isTakeaway && (order.order_type === 'delivery' || this.tableNumber === 0);

    if (this.trackerOrderId) {
      const typeBadge = isTakeaway ? ' • Takeaway' : (isDelivery ? ' • Home Delivery' : '');
      this.trackerOrderId.textContent = `Order #${order.id}${typeBadge} • Placed ${new Date(order.placed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    }

    if (this.deliveryPanel) {
      this.deliveryPanel.hidden = !isDelivery;
    }

    // Step labels customization for takeaway / delivery
    const stepReadyLabel = document.querySelector('#step-ready span');
    const stepServedLabel = document.querySelector('#step-served span');
    if (stepReadyLabel) {
      stepReadyLabel.textContent = isTakeaway ? 'Packed' : (isDelivery ? 'Out for Delivery' : 'Ready');
    }
    if (stepServedLabel) {
      stepServedLabel.textContent = isTakeaway ? 'Handed Over' : (isDelivery ? 'Delivered' : 'Served');
    }

    // Update Stepper
    let currentIdx = 0;
    if (order.status === 'pending') currentIdx = 0;
    else if (order.status === 'preparing') currentIdx = 1;
    else if (order.status === 'ready' || order.status === 'out_for_delivery') currentIdx = 2;
    else if (order.status === 'served' || order.status === 'delivered') currentIdx = 3;

    const statuses = ['pending', 'preparing', 'ready', 'served'];
    statuses.forEach((st, idx) => {
      const node = document.getElementById(`step-${st}`);
      if (!node) return;

      node.classList.remove('active', 'completed');
      if (idx < currentIdx) {
        node.classList.add('completed');
      } else if (idx === currentIdx) {
        node.classList.add('active');
      }
    });

    // Update Connectors
    for (let i = 1; i <= 3; i++) {
      const conn = document.getElementById(`connector-${i}`);
      if (conn) {
        if (i <= currentIdx) {
          conn.classList.add('completed');
        } else {
          conn.classList.remove('completed');
        }
      }
    }

    // ETA Card
    const etaText = isTakeaway ? {
      pending: '15-20 mins',
      preparing: '10-15 mins',
      ready: 'Ready for pickup',
      served: 'Enjoy at home!',
    } : (isDelivery ? {
      pending: '25-35 mins',
      preparing: '15-20 mins',
      ready: '10-15 mins',
      out_for_delivery: '5-10 mins',
      delivered: 'Delivered!',
      served: 'Delivered!',
    } : {
      pending: '10-15 mins',
      preparing: '5-8 mins',
      ready: 'Served now',
      served: 'Enjoy your meal!',
    });

    const descText = isTakeaway ? {
      pending: 'Your takeaway parcel order is queued at the brew counter.',
      preparing: 'Dishes are freshly cooked & carefully packaged for home take-out.',
      ready: 'Your takeaway parcel is packed and ready for pickup at the counter!',
      served: 'Parcel has been handed over. Enjoy your meal at home!',
    } : (isDelivery ? {
      pending: 'Your delivery order is queued at the brew counter.',
      preparing: 'Dishes are freshly cooked & carefully packaged for transit.',
      ready: 'Parcel is packed and awaiting courier dispatch.',
      out_for_delivery: 'Courier is en route to your delivery address!',
      delivered: 'Delivered to your doorstep. Enjoy your meal!',
      served: 'Delivered to your doorstep. Enjoy your meal!',
    } : {
      pending: 'Order has been assigned to the brew counter.',
      preparing: 'Fresh ingredients are being prepared to perfection.',
      ready: 'Your table runner is serving your dishes right now.',
      served: 'Hope you loved every bite! Tap Rate below to review.',
    });

    if (this.trackerEtaVal) this.trackerEtaVal.textContent = etaText[order.status] || '10 mins';
    if (this.trackerStatusDesc) this.trackerStatusDesc.textContent = descText[order.status] || '';

    // Render Items with Rating Button once order is processed
    if (this.trackerItemsList) {
      const items = order.items || [];
      const isProcessed = ['ready', 'out_for_delivery', 'served', 'delivered'].includes(order.status);
      this.trackerItemsList.innerHTML = items
        .map((it) => {
          const canRate = isProcessed && !it.is_rated;
          return `
            <div class="flex justify-between items-center py-2" style="border-bottom: 1px solid var(--line);">
              <div>
                <span class="font-medium text-sm text-cream">${it.quantity}x ${it.item_name}</span>
                <span class="text-xs text-copper block">${formatPrice(it.line_total)}</span>
              </div>
              ${canRate ? `<button class="btn btn-secondary btn-sm btn-rate-dish" data-order-id="${order.id}" data-item-id="${it.id}" data-name="${it.item_name}">Rate Dish</button>` : ''}
              ${it.is_rated ? `<span class="badge badge-sage text-xs">Rated</span>` : ''}
            </div>
          `;
        })
        .join('');

      this.trackerItemsList.querySelectorAll('.btn-rate-dish').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.openRatingModal({
            orderId: btn.getAttribute('data-order-id'),
            orderItemId: btn.getAttribute('data-item-id'),
            dishName: btn.getAttribute('data-name'),
          });
        });
      });
    }
  }

  async submitServiceRequest(type, customNote = '') {
    const note = customNote || (this.serviceNoteInput ? this.serviceNoteInput.value.trim() : '');
    try {
      await api.post('/api/service-request', {
        table_number: this.tableNumber,
        request_type: type,
        note,
        device_uuid: this.deviceUUID,
      });

      if (this.serviceModal) this.serviceModal.hidden = true;
      if (this.serviceNoteInput) this.serviceNoteInput.value = '';
      showToast('Staff has been notified. Someone will be right with you.', { type: 'success' });
    } catch (err) {
      showToast(err.message || 'Unable to submit request', { type: 'error' });
    }
  }

  openBillModal() {
    if (!this.billModal) return;

    const tblNum = this.tableNumber || 0;
    if (this.billTableLabel) {
      this.billTableLabel.textContent = tblNum > 0 ? `Table ${tblNum} Tab` : 'Counter / Delivery Tab';
    }

    // Collect all order items & invoice totals across all non-cancelled orders for table
    const validOrders = this.currentOrders.filter((o) => o.status !== 'cancelled');
    let allItems = [];
    let subtotal = 0;
    let discount = 0;
    let tax = 0;
    let grandTotal = 0;
    let paidAmount = 0;
    let coupons = [];

    validOrders.forEach((ord) => {
      const ordTotal = parseFloat(ord.total_amount || 0);
      subtotal += parseFloat(ord.subtotal || 0);
      discount += parseFloat(ord.discount_amount || 0);
      tax += parseFloat(ord.tax_amount || 0);
      grandTotal += ordTotal;
      if (ord.payment_status === 'paid') {
        paidAmount += ordTotal;
      }
      if (ord.coupon_code && !coupons.includes(ord.coupon_code)) {
        coupons.push(ord.coupon_code);
      }
      if (ord.items) allItems.push(...ord.items);
    });

    // Fallback if subtotal wasn't populated on legacy records
    if (subtotal === 0 && allItems.length > 0) {
      subtotal = allItems.reduce((acc, it) => acc + parseFloat(it.line_total || 0), 0);
    }

    const balanceDue = Math.max(0, Math.round((grandTotal - paidAmount) * 100) / 100);
    this.cachedGrandTotal = grandTotal;
    this.cachedBalanceDue = balanceDue;

    // Invoice number & timestamp
    if (this.billInvoiceNo) {
      if (validOrders.length === 0) {
        this.billInvoiceNo.textContent = 'INV-00000';
      } else {
        const ids = validOrders.map((o) => o.id).sort((a, b) => a - b);
        const fmtId = (id) => `INV-${String(id).padStart(5, '0')}`;
        this.billInvoiceNo.textContent = ids.length === 1 ? fmtId(ids[0]) : `${fmtId(ids[0])} – ${fmtId(ids[ids.length - 1])}`;
      }
    }

    if (this.billInvoiceDate) {
      const latest = validOrders[0]?.placed_at ? new Date(validOrders[0].placed_at) : new Date();
      this.billInvoiceDate.textContent = latest.toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    }

    if (this.billStatusBadge) {
      const isPaid = validOrders.length > 0 && balanceDue <= 0;
      this.billStatusBadge.textContent = isPaid ? 'Paid' : paidAmount > 0 ? 'Partial' : 'Unpaid';
      this.billStatusBadge.classList.toggle('paid', isPaid);
      this.billStatusBadge.classList.toggle('unpaid', !isPaid);
    }

    if (this.billItemsList) {
      if (allItems.length === 0) {
        this.billItemsList.innerHTML = `<p class="text-sm text-muted text-center py-4">No active orders found.</p>`;
      } else {
        this.billItemsList.innerHTML = allItems
          .map((it) => {
            const mods = Array.isArray(it.modifiers) && it.modifiers.length
              ? `<div class="invoice-item-sub">${it.modifiers.map((m) => m.name || m).join(', ')}</div>`
              : '';
            const unitStr = it.quantity > 1 ? `<div class="invoice-item-sub">${formatPrice(it.unit_price)} each</div>` : '';
            return `
              <div class="invoice-item-row">
                <div>
                  <div class="text-cream font-medium">${it.quantity}x ${it.item_name}</div>
                  ${mods}
                  ${unitStr}
                </div>
                <span class="font-medium text-copper">${formatPrice(it.line_total)}</span>
              </div>
            `;
          })
          .join('');
      }
    }

    if (this.billSubtotal) this.billSubtotal.textContent = formatPrice(subtotal);
    if (this.billTax) this.billTax.textContent = formatPrice(tax);
    if (this.billGrandTotal) this.billGrandTotal.textContent = formatPrice(grandTotal);

    if (this.billDiscountRow) {
      if (discount > 0) {
        this.billDiscountRow.hidden = false;
        if (this.billDiscountLabel) {
          this.billDiscountLabel.textContent = coupons.length ? `Discount (${coupons.join(', ')})` : 'Discount';
        }
        if (this.billDiscount) this.billDiscount.textContent = `- ${formatPrice(discount)}`;
      } else {
        this.billDiscountRow.hidden = true;
      }
    }

    if (this.billPaidRow && this.billDueRow) {
      if (paidAmount > 0 && balanceDue > 0) {
        this.billPaidRow.hidden = false;
        this.billDueRow.hidden = false;
        if (this.billPaidAmount) this.billPaidAmount.textContent = `- ${formatPrice(paidAmount)}`;
        if (this.billDueAmount) this.billDueAmount.textContent = formatPrice(balanceDue);
      } else {
        this.billPaidRow.hidden = true;
        this.billDueRow.hidden = true;
      }
    }

    const allSettled = validOrders.length > 0 && balanceDue <= 0;
    if (this.billPaidBanner) this.billPaidBanner.hidden = !allSettled;
    if (this.billSettlementSection) this.billSettlementSection.hidden = allSettled || validOrders.length === 0;

    // UPI Deep Link & text
    const payAmt = balanceDue > 0 ? balanceDue : grandTotal;
    const upiUrl = `upi://pay?pa=chaichowk@upi&pn=Chai%20Chowk&am=${payAmt.toFixed(2)}&cu=INR&tn=Table${tblNum}`;
    if (this.billUpiLink) {
      this.billUpiLink.href = upiUrl;
    }
    const upiDeepLink = document.getElementById('bill-upi-deep-link');
    if (upiDeepLink) {
      upiDeepLink.href = upiUrl;
    }

    if (this.splitSlider) {
      this.splitSlider.value = 1;
      this.updateSplit(1);
    }

    // Initialize default bill method
    this.selectBillMethod(this.selectedBillMethod || 'upi');

    this.billModal.hidden = false;
  }

  selectBillMethod(method) {
    this.selectedBillMethod = method;
    document.querySelectorAll('[data-bill-method]').forEach((c) => {
      c.classList.toggle('active', c.getAttribute('data-bill-method') === method);
    });

    const upiPanel = document.getElementById('bill-subpanel-upi');
    const cardPanel = document.getElementById('bill-subpanel-card');
    const cashPanel = document.getElementById('bill-subpanel-cash');

    if (upiPanel) upiPanel.style.display = method === 'upi' ? 'block' : 'none';
    if (cardPanel) cardPanel.style.display = method === 'card' ? 'block' : 'none';
    if (cashPanel) cashPanel.style.display = method === 'cash' ? 'block' : 'none';

    if (this.billSettleBtnText) {
      const payAmt = this.cachedBalanceDue > 0 ? this.cachedBalanceDue : (this.cachedGrandTotal || 0);
      const amt = formatPrice(payAmt);
      if (method === 'upi') this.billSettleBtnText.textContent = `Settle via UPI (${amt})`;
      else if (method === 'card') this.billSettleBtnText.textContent = `Settle via Card (${amt})`;
      else this.billSettleBtnText.textContent = `Request Cash Bill (${amt})`;
    }
  }

  async settleBillPayment() {
    if (!this.cachedBalanceDue || this.cachedBalanceDue <= 0) {
      showToast('No outstanding amount to settle', { type: 'info' });
      return;
    }

    const method = this.selectedBillMethod || 'upi';
    if (method === 'cash') {
      this.submitServiceRequest('bill', 'Customer requested cash bill payment at table');
      showToast('Staff notified for cash settlement at table', { type: 'success' });
      if (this.billModal) this.billModal.hidden = true;
      return;
    }

    try {
      if (this.billSettleBtn) this.billSettleBtn.disabled = true;
      if (this.billSettleBtnText) this.billSettleBtnText.textContent = 'Processing Settlement...';

      // Brief pause for realistic animation
      await new Promise((r) => setTimeout(r, 650));

      const res = await api.post(`/api/table/${this.tableNumber || 0}/pay-bill`, {
        payment_method: method,
      });

      if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
      showToast(`Bill settled successfully via ${method.toUpperCase()}! Thank you for dining with us.`, {
        type: 'success',
        duration: 5000,
      });

      if (this.billModal) this.billModal.hidden = true;
      await this.pollOrders();
    } catch (err) {
      showToast(err.message || 'Payment settlement failed', { type: 'error' });
    } finally {
      if (this.billSettleBtn) this.billSettleBtn.disabled = false;
      this.selectBillMethod(this.selectedBillMethod || 'upi');
    }
  }

  updateSplit(people) {
    if (this.splitPersonCount) {
      this.splitPersonCount.textContent = `${people} ${people === 1 ? 'Person' : 'People'}`;
    }
    const each = this.cachedGrandTotal > 0 ? this.cachedGrandTotal / people : 0;
    if (this.splitEachAmount) {
      this.splitEachAmount.textContent = formatPrice(each);
    }
  }

  openRatingModal(target) {
    this.ratingTarget = target;
    if (this.ratingDishName) this.ratingDishName.textContent = target.dishName;
    if (this.ratingComment) this.ratingComment.value = '';
    this.setStarRating(5);
    if (this.ratingModal) this.ratingModal.hidden = false;
  }

  setStarRating(score) {
    this.selectedStars = score;
    this.starButtons.forEach((star) => {
      const val = parseInt(star.getAttribute('data-value'), 10);
      if (val <= score) {
        star.classList.add('active');
      } else {
        star.classList.remove('active');
      }
    });
  }

  async submitDishRating() {
    if (!this.ratingTarget) return;

    try {
      this.ratingSubmitBtn.disabled = true;
      const res = await api.post(`/api/orders/${this.ratingTarget.orderId}/rate`, {
        order_item_id: parseInt(this.ratingTarget.orderItemId, 10),
        score: this.selectedStars,
        comment: this.ratingComment ? this.ratingComment.value.trim() : '',
        device_uuid: this.deviceUUID,
      });

      if (this.ratingModal) this.ratingModal.hidden = true;
      const cCode = res.coupon_earned?.code;
      const loyalty = res.loyalty;
      if (res.free_coffee_unlocked) {
        showToast(`6/6 Coupons Collected! FREE COFFEE unlocked (${res.free_coffee_unlocked.code})!`, { type: 'success', duration: 7000 });
      } else if (cCode && loyalty) {
        showToast(`Review saved! Earned coupon ${cCode} (${loyalty.stamps}/6 toward Free Coffee)`, { type: 'success', duration: 5500 });
      } else {
        showToast('Thank you for rating our culinary creation!', { type: 'success' });
      }
      this.refreshLoyalty();
      this.pollOrders();
    } catch (err) {
      showToast(err.message || 'Could not submit rating', { type: 'error' });
    } finally {
      this.ratingSubmitBtn.disabled = false;
    }
  }

  async refreshLoyalty() {
    try {
      const res = await api.get('/api/loyalty');
      const l = res.loyalty;
      if (!l) return;
      if (this.headerLoyaltyBadge) {
        this.headerLoyaltyBadge.textContent = l.available_free_coffees > 0
          ? `FREE (${l.available_free_coffees})`
          : `${l.stamps}/${l.stamps_needed}`;
      }
      if (this.loyaltyModal && !this.loyaltyModal.hidden) {
        this.renderLoyaltyModal(l);
      }
    } catch {
      // Quiet fail
    }
  }

  updateDeliveryMap(t) {
    if (!this.deliveryLiveMapEl || typeof window.L === 'undefined' || !t.origin || !t.destination) return;

    const L = window.L;
    const origin = [Number(t.origin.lat), Number(t.origin.lng)];
    const dest = [Number(t.destination.lat), Number(t.destination.lng)];
    const riderPos = t.rider
      ? [Number(t.rider.lat), Number(t.rider.lng)]
      : origin;

    if (!this.deliveryMap) {
      this.deliveryMap = L.map(this.deliveryLiveMapEl, {
        zoomControl: true,
        attributionControl: false,
      });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
      }).addTo(this.deliveryMap);

      const makeIcon = (emoji, border) => L.divIcon({
        className: 'delivery-pin-wrapper',
        html: `<div class="delivery-pin-badge" style="border-color:${border};">${emoji}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });

      this.deliveryMarkers.origin = L.marker(origin, { icon: makeIcon('☕', '#C8773E') })
        .addTo(this.deliveryMap)
        .bindPopup('Chai Chowk Kitchen');
      this.deliveryMarkers.dest = L.marker(dest, { icon: makeIcon('🏠', '#2E7D32') })
        .addTo(this.deliveryMap)
        .bindPopup(t.delivery_address || 'Delivery Doorstep');
      this.deliveryMarkers.rider = L.marker(riderPos, { icon: makeIcon('🛵', '#C8773E') })
        .addTo(this.deliveryMap)
        .bindPopup(t.rider ? `${t.rider.name} (Rider)` : 'Preparing at Kitchen');

      this.deliveryRouteLine = L.polyline([origin, dest], {
        color: '#C8773E',
        weight: 4,
        opacity: 0.75,
        dashArray: '8, 8',
      }).addTo(this.deliveryMap);

      this.deliveryMap.fitBounds(L.latLngBounds([origin, dest, riderPos]), { padding: [28, 28] });
    } else {
      this.deliveryMarkers.origin.setLatLng(origin);
      this.deliveryMarkers.dest.setLatLng(dest);
      this.deliveryMarkers.rider.setLatLng(riderPos);
      if (this.deliveryRouteLine) {
        this.deliveryRouteLine.setLatLngs([origin, dest]);
      }
    }

    setTimeout(() => {
      if (this.deliveryMap) this.deliveryMap.invalidateSize();
    }, 80);
  }

  async openLoyaltyModal() {
    if (!this.loyaltyModal) return;
    this.loyaltyModal.hidden = false;
    try {
      const res = await api.get('/api/loyalty');
      if (res.loyalty) this.renderLoyaltyModal(res.loyalty);
    } catch (err) {
      showToast(err.message || 'Could not load rewards', { type: 'error' });
    }
  }

  renderLoyaltyModal(l) {
    if (this.loyaltyStampsGrid) {
      const stamps = Number(l.stamps || 0);
      const needed = Number(l.stamps_needed || 6);
      this.loyaltyStampsGrid.innerHTML = Array.from({ length: needed }, (_, idx) => {
        const filled = idx < stamps;
        return `<div class="loyalty-stamp ${filled ? 'filled' : ''}">${filled ? '☕' : idx + 1}</div>`;
      }).join('');
    }
    if (this.loyaltyStampsText) {
      this.loyaltyStampsText.textContent = `${l.stamps} of ${l.stamps_needed} review coupons collected for a Free Coffee`;
    }
    if (this.claimFreeCoffeeBtn) {
      this.claimFreeCoffeeBtn.hidden = !(l.available_free_coffees > 0);
    }
    if (this.loyaltyCouponsList) {
      const coupons = l.coupons || [];
      if (coupons.length === 0) {
        this.loyaltyCouponsList.innerHTML = '<div class="text-xs text-muted text-center py-4">No active coupons yet. Rate a dish or drink after your order is processed!</div>';
      } else {
        this.loyaltyCouponsList.innerHTML = coupons.map((c) => `
          <div class="card p-3 flex justify-between items-center">
            <div>
              <div class="font-mono font-bold text-sm text-copper">${c.code}</div>
              <div class="text-xs text-muted">${c.coupon_type === 'free_coffee' ? 'Free Signature Coffee (up to ₹180)' : `₹${Math.round(c.discount_value)} off (min order ₹99)`}</div>
            </div>
            <button type="button" class="btn btn-secondary btn-xs js-apply-reward-coupon" data-code="${c.code}">Apply</button>
          </div>
        `).join('');

        this.loyaltyCouponsList.querySelectorAll('.js-apply-reward-coupon').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const code = btn.getAttribute('data-code');
            try {
              await api.post('/api/cart/apply-coupon', { coupon_code: code });
              showToast(`Coupon ${code} applied to your cart!`, { type: 'success' });
              if (this.loyaltyModal) this.loyaltyModal.hidden = true;
            } catch (err) {
              showToast(err.message || 'Could not apply coupon', { type: 'error' });
            }
          });
        });
      }
    }
  }

  async claimFreeCoffee() {
    try {
      const res = await api.post('/api/loyalty/claim-free-coffee', {});
      showToast(res.message || 'Free Coffee added to your cart!', { type: 'success' });
      if (this.loyaltyModal) this.loyaltyModal.hidden = true;
      this.refreshLoyalty();
    } catch (err) {
      showToast(err.message || 'Could not claim free coffee', { type: 'error' });
    }
  }

  bindMobileNav() {
    this.mobileNavItems.forEach((item) => {
      item.addEventListener('click', () => {
        const target = item.getAttribute('data-nav');
        this.mobileNavItems.forEach((i) => i.classList.remove('active'));
        item.classList.add('active');

        if (target === 'menu') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (target === 'orders') {
          this.openHistoryModal();
        } else if (target === 'service') {
          if (this.serviceModal) this.serviceModal.hidden = false;
        } else if (target === 'arena') {
          const arenaBtn = document.getElementById('arena-trigger-btn');
          if (arenaBtn) arenaBtn.click();
        } else if (target === 'cart') {
          const cartBtn = document.getElementById('cart-trigger-btn');
          if (cartBtn) cartBtn.click();
        }
      });
    });
  }

  async openHistoryModal(filter = 'all') {
    if (!this.historyModal) return;
    const table = (this.tableNumber !== null && this.tableNumber !== undefined) ? this.tableNumber : (getTableNumber() ?? 0);
    if (this.historyTablePill) {
      this.historyTablePill.textContent = (table === 0) ? 'Home Delivery' : `Table ${table}`;
    }
    this.historyModal.hidden = false;

    // If orders are already cached, render immediately without jank or wiping DOM
    if (this.cachedHistoryOrders && this.cachedHistoryOrders.length > 0) {
      this.renderOrderHistory(this.cachedHistoryOrders, filter || this.currentHistoryFilter || 'all');
      await this.syncHistorySilently();
    } else {
      await this.loadOrderHistory(filter, true);
    }
  }

  async loadOrderHistory(filter = 'all', showLoading = false) {
    if (!this.historyContainer) return;
    const table = (this.tableNumber !== null && this.tableNumber !== undefined) ? this.tableNumber : (getTableNumber() ?? 0);

    if (showLoading || !this.cachedHistoryOrders || this.cachedHistoryOrders.length === 0) {
      this.historyContainer.innerHTML = `
        <div class="history-empty-state">
          <div class="intro-spinner-ring" aria-hidden="true" style="width:36px;height:36px;margin:0 auto;">
            <svg viewBox="0 0 50 50">
              <circle cx="25" cy="25" r="20" fill="none" stroke="var(--line)" stroke-width="3"/>
              <circle cx="25" cy="25" r="20" fill="none" stroke="var(--copper)" stroke-width="3" stroke-dasharray="125.6" stroke-dashoffset="60"/>
            </svg>
          </div>
          <p class="text-xs text-muted mt-2">Loading previous orders...</p>
        </div>
      `;
    }

    try {
      const res = await api.get(`/api/table/${table}/history`);
      this.cachedHistoryOrders = res.orders || [];
      this.renderOrderHistory(this.cachedHistoryOrders, this.currentHistoryFilter || filter);
    } catch (err) {
      if (!this.cachedHistoryOrders || this.cachedHistoryOrders.length === 0) {
        this.historyContainer.innerHTML = `
          <div class="history-empty-state">
            <p class="text-sm text-copper">Failed to fetch orders</p>
            <p class="text-xs text-muted">${err.message || 'Please check your connection and try again'}</p>
            <button class="btn btn-secondary btn-sm mt-3" id="retry-history-btn">Retry</button>
          </div>
        `;
        document.getElementById('retry-history-btn')?.addEventListener('click', () => this.loadOrderHistory(filter, true));
      }
    }
  }

  async syncHistorySilently() {
    if (!this.historyContainer || !this.historyModal || this.historyModal.hidden) return;
    try {
      const table = (this.tableNumber !== null && this.tableNumber !== undefined) ? this.tableNumber : (getTableNumber() ?? 0);
      const res = await api.get(`/api/table/${table}/history`);
      const newOrders = res.orders || [];

      // Check if data actually changed
      const oldSig = (this.cachedHistoryOrders || [])
        .map((o) => `${o.id}:${o.status}:${(o.items || []).length}:${(o.items || []).map((i) => i.is_rated).join(',')}`)
        .join('|');
      const newSig = newOrders
        .map((o) => `${o.id}:${o.status}:${(o.items || []).length}:${(o.items || []).map((i) => i.is_rated).join(',')}`)
        .join('|');

      if (oldSig === newSig) {
        // Data is identical! Never touch DOM or wipe scroll position.
        return;
      }

      // If changed, preserve scroll position precisely
      this.cachedHistoryOrders = newOrders;
      const prevScrollTop = this.historyContainer.scrollTop;
      this.renderOrderHistory(this.cachedHistoryOrders, this.currentHistoryFilter || 'all');
      this.historyContainer.scrollTop = prevScrollTop;
    } catch {
      // Quiet fail on background sync
    }
  }

  renderOrderHistory(orders, filter = 'all') {
    if (!this.historyContainer) return;

    let filtered = orders;
    if (filter === 'active') {
      filtered = orders.filter((o) => ['pending', 'preparing', 'ready', 'out_for_delivery'].includes(o.status));
    } else if (filter === 'completed') {
      filtered = orders.filter((o) => ['served', 'cancelled'].includes(o.status));
    }

    if (!filtered || filtered.length === 0) {
      const emptyMessages = {
        all: 'No previous orders found. Explore the menu and place your first crafted brew!',
        active: 'No active orders in the kitchen right now. Ready for another cup of chai or snack?',
        completed: 'No completed orders yet.',
      };
      this.historyContainer.innerHTML = `
        <div class="history-empty-state">
          <div class="history-empty-icon">
            <svg width="26" height="26"><use href="#icon-receipt"/></svg>
          </div>
          <h3 class="font-display text-base text-cream">No Orders Yet</h3>
          <p class="text-xs text-muted max-w-xs text-center">${emptyMessages[filter] || emptyMessages.all}</p>
          <button type="button" class="btn btn-primary btn-sm mt-2" id="history-explore-btn">
            <svg width="14" height="14"><use href="#icon-book-open"/></svg>
            <span>Browse Menu</span>
          </button>
        </div>
      `;
      document.getElementById('history-explore-btn')?.addEventListener('click', () => {
        this.historyModal.hidden = true;
      });
      return;
    }

    const html = filtered.map((order) => {
      const isLive = ['pending', 'preparing', 'ready', 'out_for_delivery'].includes(order.status);
      const isProcessed = ['ready', 'out_for_delivery', 'served', 'delivered'].includes(order.status);
      const isTakeaway = order.order_type === 'takeaway' || (order.kitchen_note && order.kitchen_note.includes('PACK FOR HOME'));
      const isDelivery = !isTakeaway && (order.order_type === 'delivery' || this.tableNumber === 0);
      const placedDate = new Date(order.placed_at);
      const timeStr = placedDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const dateStr = placedDate.toLocaleDateString([], { month: 'short', day: 'numeric' });

      const itemsHtml = (order.items || []).map((it) => {
        const mods = Array.isArray(it.modifiers) ? it.modifiers : [];
        const modsText = mods.map((m) => m.option || m.option_name || '').filter(Boolean).join(' • ');
        const thumb = it.image_url || 'https://images.unsplash.com/photo-1510591509098-f4fdc6d0ff04?auto=format&fit=crop&w=200&q=80';
        const vegDot = it.is_veg
          ? '<span class="veg-indicator veg" title="Vegetarian"></span>'
          : '<span class="veg-indicator non-veg" title="Non-Vegetarian"></span>';

        return `
          <div class="history-item-row">
            <div class="history-item-left">
              <img src="${thumb}" alt="${it.item_name}" class="history-item-thumb" loading="lazy">
              <div class="history-item-info">
                <div class="history-item-title-row">
                  ${vegDot}
                  <span>${it.quantity}x ${it.item_name}</span>
                </div>
                ${modsText ? `<div class="history-item-modifiers">${modsText}</div>` : ''}
                ${it.special_note ? `<div class="text-xs text-muted italic">"${it.special_note}"</div>` : ''}
              </div>
            </div>
            <div class="history-item-right">
              <span class="history-item-price">${formatPrice(it.line_total)}</span>
              ${isProcessed && !it.is_rated ? `
                <button type="button" class="btn btn-secondary btn-xs btn-history-rate" data-order-id="${order.id}" data-item-id="${it.id}" data-name="${it.item_name}">
                  <svg width="12" height="12"><use href="#icon-star"/></svg>
                  <span>Rate &amp; Coupon</span>
                </button>
              ` : ''}
              ${it.is_rated ? `
                <span class="text-xs text-amber flex items-center gap-1 font-semibold" title="Rated by you">
                  <svg width="12" height="12"><use href="#icon-star"/></svg>
                  <span>${it.user_rating_score || 5}/5</span>
                </span>
              ` : ''}
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="history-order-card" data-order-id="${order.id}">
          <div class="history-card-header">
            <div class="history-order-meta">
              <div class="flex items-center gap-1.5">
                <span class="history-order-num">Order #${order.id}</span>
                ${isTakeaway ? `<span class="badge badge-copper text-xs" style="padding:1px 6px; font-size:11px;"><svg width="10" height="10" style="display:inline;vertical-align:-1px;margin-right:2px;"><use href="#icon-package"/></svg>Takeaway</span>` : (isDelivery ? `<span class="badge badge-copper text-xs" style="padding:1px 6px; font-size:11px;"><svg width="10" height="10" style="display:inline;vertical-align:-1px;margin-right:2px;"><use href="#icon-bike"/></svg>Delivery</span>` : '')}
              </div>
              <span class="history-order-time">${dateStr} at ${timeStr}</span>
            </div>
            <span class="history-status-badge ${order.status}">
              ${isLive ? '<span class="status-pulse-dot" aria-hidden="true"></span>' : ''}
              ${order.status.replace(/_/g, ' ')}
            </span>
          </div>

          <div class="history-card-items">
            ${itemsHtml}
          </div>

          <div class="history-card-footer">
            <div class="history-total-block">
              <span class="history-total-label">Total Amount</span>
              <span class="history-total-val">${formatPrice(order.total_amount)}</span>
            </div>

            <div class="history-card-actions">
              ${isLive ? `
                <button type="button" class="btn btn-secondary btn-sm btn-history-track" data-order-id="${order.id}">
                  <svg width="14" height="14"><use href="#icon-clock"/></svg>
                  <span>Track Live</span>
                </button>
              ` : ''}
              <button type="button" class="btn btn-primary btn-sm btn-history-reorder" data-order-id="${order.id}">
                <svg width="14" height="14"><use href="#icon-rotate-ccw"/></svg>
                <span>Re-Order</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    this.historyContainer.innerHTML = html;

    // Bind Re-Order buttons
    this.historyContainer.querySelectorAll('.btn-history-reorder').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const orderId = btn.getAttribute('data-order-id');
        await this.handleReorder(orderId, btn);
      });
    });

    // Bind Live Tracker buttons
    this.historyContainer.querySelectorAll('.btn-history-track').forEach((btn) => {
      btn.addEventListener('click', () => {
        const orderId = parseInt(btn.getAttribute('data-order-id'), 10);
        const order = orders.find((o) => o.id === orderId);
        if (order) {
          if (this.historyModal) this.historyModal.hidden = true;
          this.openTracker(order);
        }
      });
    });

    // Bind Rate buttons
    this.historyContainer.querySelectorAll('.btn-history-rate').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.openRatingModal({
          orderId: btn.getAttribute('data-order-id'),
          orderItemId: btn.getAttribute('data-item-id'),
          dishName: btn.getAttribute('data-name'),
        });
      });
    });
  }

  async handleReorder(orderId, btn) {
    try {
      if (btn) btn.disabled = true;
      const res = await api.post(`/api/orders/${orderId}/reorder`, {
        table_number: this.tableNumber,
        device_uuid: this.deviceUUID,
      });

      showToast(res.message || 'Items added to your cart!', { type: 'success' });
      if (window.cartApp) {
        await window.cartApp.syncCart();
      }
      if (this.historyModal) this.historyModal.hidden = true;
      const cartTrigger = document.getElementById('cart-trigger-btn');
      if (cartTrigger) cartTrigger.click();
    } catch (err) {
      showToast(err.message || 'Could not re-order items', { type: 'error' });
    } finally {
      if (btn) btn.disabled = false;
    }
  }
}

// Safe instantiation (handles cases where DOM is already ready)
function initTracker() {
  if (!window.trackerApp) {
    window.trackerApp = new TrackerApp();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initTracker);
} else {
  initTracker();
}

export { TrackerApp };

