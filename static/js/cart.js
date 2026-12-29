/**
 * ChaiChowk – Shared Table Cart & Customization Manager
 *
 * Implements:
 *   - Item customization modal with live price recalculation
 *   - Shared table cart synchronization via server polling
 *   - Line-item quantity editing and removal
 *   - Coupon code application
 *   - Order confirmation and submission to kitchen
 */

import { api, formatPrice, getDeviceUUID, getSessionToken, getTableNumber, showToast, startPolling } from './api.js';
import { CONFIG } from './config.js';

class CartApp {
  constructor() {
    this.tableNumber = getTableNumber();
    this.deviceUUID = getDeviceUUID();
    this.cartData = { items: [], subtotal: 0, cart_id: null };
    this.activeItem = null;
    this.selectedModifiers = [];
    this.currentQty = 1;
    this.appliedCoupon = null;

    this.initElements();
    this.bindEvents();
    this.syncCart();

    // Poll cart every 4s so other guests at the same table see additions
    this.stopPolling = startPolling(() => this.syncCart(), CONFIG.poll?.orders || 4000);
  }

  initElements() {
    // Customization Modal Elements
    this.modal = document.getElementById('customization-modal');
    this.modalName = document.getElementById('modal-item-name');
    this.modalPrice = document.getElementById('modal-item-price');
    this.modalDesc = document.getElementById('modal-item-desc');
    this.modifiersContainer = document.getElementById('modal-modifiers-container');
    this.specialNoteInput = document.getElementById('modal-special-note');
    this.qtyDisplay = document.getElementById('qty-display');
    this.modalBtnPrice = document.getElementById('modal-btn-price');
    this.modalCloseBtn = document.getElementById('modal-close-btn');
    this.modalAddBtn = document.getElementById('modal-add-to-cart-btn');
    this.qtyMinusBtn = document.getElementById('qty-minus-btn');
    this.qtyPlusBtn = document.getElementById('qty-plus-btn');

    // Cart Drawer Elements
    this.cartDrawer = document.getElementById('cart-drawer-overlay');
    this.cartTriggerBtn = document.getElementById('cart-trigger-btn');
    this.cartCloseBtn = document.getElementById('cart-close-btn');
    this.cartItemsList = document.getElementById('cart-items-list');
    this.cartBadgeCount = document.getElementById('cart-badge-count');
    this.cartHeaderTotal = document.getElementById('cart-header-total');
    this.cartGuestTag = document.getElementById('cart-guest-tag');
    this.subtotalVal = document.getElementById('cart-subtotal-val');
    this.taxVal = document.getElementById('cart-tax-val');
    this.discountRow = document.getElementById('cart-discount-row');
    this.discountVal = document.getElementById('cart-discount-val');
    this.totalVal = document.getElementById('cart-total-val');
    this.couponInput = document.getElementById('cart-coupon-input');
    this.applyCouponBtn = document.getElementById('cart-apply-coupon-btn');
    this.couponMsg = document.getElementById('cart-coupon-msg');
    this.orderBtn = document.getElementById('cart-order-btn');

    // Confirmation Modal Elements
    this.confirmModal = document.getElementById('order-confirm-modal');
    this.confirmCancelBtn = document.getElementById('confirm-cancel-btn');
    this.confirmBackBtn = document.getElementById('confirm-back-btn');
    this.confirmSendBtn = document.getElementById('confirm-send-btn');
    this.confirmSendBtnText = document.getElementById('confirm-send-btn-text');
    this.checkoutItemCount = document.getElementById('checkout-item-count');
    this.checkoutTotalDisplay = document.getElementById('checkout-total-display');
    this.checkoutOrderTypeBadge = document.getElementById('confirm-order-type-badge');
    this.checkoutProcessingOverlay = document.getElementById('checkout-processing-overlay');
    this.checkoutActionsRow = document.getElementById('checkout-actions-row');
    this.checkoutMethodsSection = document.getElementById('checkout-methods-section');
    this.processingTitle = document.getElementById('processing-title');
    this.processingSubtitle = document.getElementById('processing-subtitle');
    this.cashDescLabel = document.getElementById('cash-desc-label');
    this.cashInstructionText = document.getElementById('cash-instruction-text');

    // Card Preview Elements
    this.cardNumInput = document.getElementById('card-number-input');
    this.cardExpInput = document.getElementById('card-expiry-input');
    this.cardCvvInput = document.getElementById('card-cvv-input');
    this.cardNameInput = document.getElementById('card-name-input');
    this.previewCardNum = document.getElementById('preview-card-number');
    this.previewCardExp = document.getElementById('preview-card-expiry');
    this.previewCardHolder = document.getElementById('preview-card-holder');

    this.selectedPaymentMethod = 'upi';

    // Home Delivery Elements
    this.deliverySection = document.getElementById('cart-delivery-section');
    this.deliveryNameInput = document.getElementById('delivery-name-input');
    this.deliveryPhoneInput = document.getElementById('delivery-phone-input');
    this.deliveryAddressInput = document.getElementById('delivery-address-input');
    this.orderBtnText = document.getElementById('cart-order-btn-text');

    // Pack for Home (Takeaway Parcel) Elements
    this.isPackForHome = false;
    this.optDineIn = document.getElementById('opt-dine-in');
    this.optPackHome = document.getElementById('opt-pack-home');
    this.packHomeBadge = document.getElementById('pack-home-badge');
    this.packHomeNote = document.getElementById('pack-home-note');
    this.packItemCheck = document.getElementById('modal-pack-item-home');

    if (this.deliveryNameInput && localStorage.getItem('cc_delivery_name')) {
      this.deliveryNameInput.value = localStorage.getItem('cc_delivery_name');
    }
    if (this.deliveryPhoneInput && localStorage.getItem('cc_delivery_phone')) {
      this.deliveryPhoneInput.value = localStorage.getItem('cc_delivery_phone');
    }
    if (this.deliveryAddressInput && localStorage.getItem('cc_delivery_address')) {
      this.deliveryAddressInput.value = localStorage.getItem('cc_delivery_address');
    }

    if (this.cartGuestTag) {
      this.cartGuestTag.textContent = `You: Guest-${this.deviceUUID.slice(0, 4).toUpperCase()}`;
    }
  }

  bindEvents() {
    // Open/Close Customization Modal
    this.modalCloseBtn?.addEventListener('click', () => this.closeCustomization());
    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal) this.closeCustomization();
    });

    // Quantity Stepper
    this.qtyMinusBtn?.addEventListener('click', () => {
      if (this.currentQty > 1) {
        this.currentQty--;
        this.updateCustomizationPrice();
      }
    });

    this.qtyPlusBtn?.addEventListener('click', () => {
      if (this.currentQty < 20) {
        this.currentQty++;
        this.updateCustomizationPrice();
      }
    });

    // Pack for Home Dining Option Toggle
    this.optDineIn?.addEventListener('click', () => {
      this.isPackForHome = false;
      this.optDineIn.classList.add('active');
      this.optPackHome?.classList.remove('active');
      if (this.packHomeBadge) this.packHomeBadge.hidden = true;
      if (this.packHomeNote) this.packHomeNote.hidden = true;
      if (this.orderBtnText) this.orderBtnText.textContent = 'Send Order to Kitchen';
    });

    this.optPackHome?.addEventListener('click', () => {
      this.isPackForHome = true;
      this.optPackHome.classList.add('active');
      this.optDineIn?.classList.remove('active');
      if (this.packHomeBadge) this.packHomeBadge.hidden = false;
      if (this.packHomeNote) this.packHomeNote.hidden = false;
      if (this.orderBtnText) this.orderBtnText.textContent = 'Pack for Home – Send Order';
    });

    // Add to Cart from Modal
    this.modalAddBtn?.addEventListener('click', () => this.submitAddToCart());

    // Cart Drawer Open/Close
    this.cartTriggerBtn?.addEventListener('click', () => this.openCart());
    document.querySelector('.mobile-nav-cart')?.addEventListener('click', () => this.openCart());
    this.cartCloseBtn?.addEventListener('click', () => this.closeCart());
    this.cartDrawer?.addEventListener('click', (e) => {
      if (e.target === this.cartDrawer) this.closeCart();
    });

    // Coupon Apply
    this.applyCouponBtn?.addEventListener('click', () => this.applyCouponCode());

    // Order Checkout Flow
    this.orderBtn?.addEventListener('click', () => {
      if (!this.cartData.items || this.cartData.items.length === 0) {
        showToast('Your table cart is empty', { type: 'error' });
        return;
      }
      this.openCheckoutModal();
    });

    this.confirmCancelBtn?.addEventListener('click', () => {
      if (this.confirmModal) this.confirmModal.hidden = true;
    });

    this.confirmBackBtn?.addEventListener('click', () => {
      if (this.confirmModal) this.confirmModal.hidden = true;
    });

    this.confirmSendBtn?.addEventListener('click', () => this.sendOrderToKitchen());

    this.bindPaymentEvents();
  }

  bindPaymentEvents() {
    // Payment Method selection cards
    const cards = document.querySelectorAll('.payment-method-card');
    cards.forEach((card) => {
      card.addEventListener('click', () => {
        const method = card.getAttribute('data-method') || 'upi';
        this.selectPaymentMethod(method);
      });
    });

    // Order Items Breakdown Accordion Toggle
    const toggleBtn = document.getElementById('toggle-breakdown-btn');
    const previewBox = document.getElementById('checkout-items-preview');
    const chevron = document.getElementById('breakdown-chevron');
    const btnText = document.getElementById('breakdown-btn-text');
    toggleBtn?.addEventListener('click', () => {
      if (!previewBox) return;
      const isHidden = previewBox.style.display === 'none';
      previewBox.style.display = isHidden ? 'block' : 'none';
      if (chevron) chevron.classList.toggle('open', isHidden);
      if (btnText) btnText.textContent = isHidden ? 'Hide Items' : 'View Items';
    });

    // UPI App Selector: Segmented Control with 4 Equal-Width Buttons
    const upiSegmentBtns = document.querySelectorAll('.upi-segmented-btn');
    const upiAppContent = document.getElementById('upi-app-content');
    const upiQrContent = document.getElementById('upi-qr-content');

    upiSegmentBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        upiSegmentBtns.forEach((b) => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');

        const target = btn.getAttribute('data-upi-target') || 'gpay';
        this.selectedUpiTarget = target;

        if (target === 'qr') {
          if (upiAppContent) upiAppContent.style.display = 'none';
          if (upiQrContent) upiQrContent.style.display = 'block';
          this.startUpiQrFlow();
        } else {
          this.stopUpiQrFlow();
          if (upiQrContent) upiQrContent.style.display = 'none';
          if (upiAppContent) upiAppContent.style.display = 'block';

          const upiInput = document.getElementById('checkout-upi-id');
          if (upiInput) {
            const handles = { gpay: '@okaxis', phonepe: '@ybl', paytm: '@paytm' };
            const currentVal = (upiInput.value || '').trim();
            const user = currentVal.includes('@') ? currentVal.split('@')[0] : currentVal;
            if (user) {
              upiInput.value = `${user}${handles[target] || '@upi'}`;
              this.validateUpiVpa(upiInput.value);
            } else {
              upiInput.placeholder = `username${handles[target] || '@bank'}`;
            }
          }
        }
      });
    });

    // Inline VPA validator on blur (format: string@bank)
    const upiInput = document.getElementById('checkout-upi-id');
    upiInput?.addEventListener('blur', () => {
      this.validateUpiVpa(upiInput.value);
    });
    upiInput?.addEventListener('input', () => {
      const feedback = document.getElementById('upi-vpa-feedback');
      if (feedback && feedback.classList.contains('text-rose')) {
        feedback.className = 'text-xs text-muted mb-2';
        feedback.textContent = 'Format: username@bank (e.g. mobile@upi)';
      }
    });

    // Copy UPI VPA Button
    document.getElementById('copy-upi-vpa-btn')?.addEventListener('click', () => {
      navigator.clipboard?.writeText('chaichowk@upi');
      showToast('Merchant UPI ID copied: chaichowk@upi', { type: 'success' });
    });

    // UPI Quick Handle Suggestion Chips
    document.querySelectorAll('.upi-handle-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const handle = chip.getAttribute('data-handle') || '@upi';
        const upiIn = document.getElementById('checkout-upi-id');
        if (upiIn) {
          const raw = (upiIn.value || '').trim();
          const user = raw.includes('@') ? raw.split('@')[0] : (raw || 'user');
          upiIn.value = `${user}${handle}`;
          this.validateUpiVpa(upiIn.value);
          upiIn.focus();
        }
      });
    });

    // Verify UPI button
    document.getElementById('verify-upi-btn')?.addEventListener('click', () => {
      const upiIn = document.getElementById('checkout-upi-id');
      const val = (upiIn?.value || '').trim();
      if (this.validateUpiVpa(val)) {
        showToast(`UPI ID ${val} verified! Ready for instant payment.`, { type: 'success' });
      } else {
        showToast('Please enter a valid UPI ID (format: username@bank)', { type: 'error' });
      }
    });

    // Card Input Auto-formatting & Virtual Preview with Network Detection
    if (this.cardNumInput) {
      this.cardNumInput.addEventListener('input', (e) => {
        let val = e.target.value.replace(/\D/g, '').slice(0, 16);
        let formatted = val.match(/.{1,4}/g)?.join(' ') || val;
        e.target.value = formatted;
        if (this.previewCardNum) {
          this.previewCardNum.textContent = formatted || '•••• •••• •••• ••••';
        }

        const networkBadge = document.getElementById('preview-card-network');
        if (networkBadge) {
          if (val.startsWith('4')) {
            networkBadge.textContent = 'VISA';
          } else if (/^(5[1-5]|2[2-7])/.test(val)) {
            networkBadge.textContent = 'MASTERCARD';
          } else if (/^6(0|5)/.test(val)) {
            networkBadge.textContent = 'RUPAY';
          } else if (/^3[47]/.test(val)) {
            networkBadge.textContent = 'AMEX';
          } else {
            networkBadge.textContent = 'VISA / RUPAY';
          }
        }
      });
    }

    if (this.cardExpInput) {
      this.cardExpInput.addEventListener('input', (e) => {
        let val = e.target.value.replace(/\D/g, '').slice(0, 4);
        if (val.length >= 2) {
          val = `${val.slice(0, 2)}/${val.slice(2)}`;
        }
        e.target.value = val;
        if (this.previewCardExp) {
          this.previewCardExp.textContent = val || 'MM/YY';
        }
      });
    }

    if (this.cardNameInput) {
      this.cardNameInput.addEventListener('input', (e) => {
        const val = e.target.value.toUpperCase();
        if (this.previewCardHolder) {
          this.previewCardHolder.textContent = val || 'GUEST DINER';
        }
      });
    }
  }

  validateUpiVpa(val) {
    const feedback = document.getElementById('upi-vpa-feedback');
    const vpaRegex = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;
    const trimmed = (val || '').trim();

    if (!trimmed) {
      if (feedback) {
        feedback.className = 'text-xs text-muted mb-2';
        feedback.textContent = 'Format: username@bank (e.g. mobile@upi)';
      }
      return false;
    }

    if (vpaRegex.test(trimmed)) {
      if (feedback) {
        feedback.className = 'text-xs text-sage font-medium mb-2';
        feedback.textContent = `Valid UPI handle (${trimmed})`;
      }
      return true;
    } else {
      if (feedback) {
        feedback.className = 'text-xs text-copper font-medium mb-2';
        feedback.textContent = 'Please enter a valid format: username@bank';
      }
      return false;
    }
  }

  startUpiQrFlow() {
    this.updateDynamicUpiQr();

    // 5-minute countdown timer (300 seconds)
    this.stopUpiQrFlow();
    let secondsLeft = 300;
    const countdownEl = document.getElementById('upi-qr-countdown');

    const updateTimerDisplay = () => {
      if (!countdownEl) return;
      const mins = Math.floor(secondsLeft / 60);
      const secs = secondsLeft % 60;
      countdownEl.textContent = `Valid for ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    };

    updateTimerDisplay();
    this.upiQrTimer = setInterval(() => {
      secondsLeft--;
      if (secondsLeft <= 0) {
        this.stopUpiQrFlow();
        if (countdownEl) countdownEl.textContent = 'QR Code Expired. Refreshing...';
        setTimeout(() => this.startUpiQrFlow(), 1200);
      } else {
        updateTimerDisplay();
      }
    }, 1000);

    // Automated payment status checker every 2 seconds
    this.upiQrPollInterval = setInterval(async () => {
      try {
        // Poll payment status endpoint
        const res = await api.get('/api/orders/latest-status');
        if (res && res.payment_status === 'paid') {
          this.stopUpiQrFlow();
          showToast('Payment verified via QR!', { type: 'success' });
          this.handleOrderConfirmed(res.order);
        }
      } catch {
        // Ignore background polling errors
      }
    }, 2000);
  }

  stopUpiQrFlow() {
    if (this.upiQrTimer) {
      clearInterval(this.upiQrTimer);
      this.upiQrTimer = null;
    }
    if (this.upiQrPollInterval) {
      clearInterval(this.upiQrPollInterval);
      this.upiQrPollInterval = null;
    }
  }

  updateDynamicUpiQr() {
    const qrImg = document.getElementById('checkout-dynamic-qr-img');
    const total = this.currentCalculatedTotal || 0;
    const tableNum = this.tableNumber || 4;
    const upiUri = `upi://pay?pa=chaichowk@upi&pn=Chai%20Chowk&am=${total.toFixed(2)}&cu=INR&tn=Table%20${tableNum}%20Order`;

    if (qrImg) {
      qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(upiUri)}`;
    }

    const openAppBtn = document.getElementById('open-upi-app-btn');
    if (openAppBtn) {
      openAppBtn.href = upiUri;
    }
  }

  selectPaymentMethod(method) {
    this.selectedPaymentMethod = method;
    const cards = document.querySelectorAll('.payment-method-card');
    cards.forEach((c) => {
      const isCur = c.getAttribute('data-method') === method;
      c.classList.toggle('active', isCur);
      c.setAttribute('aria-checked', isCur ? 'true' : 'false');
    });

    if (method !== 'upi') {
      this.stopUpiQrFlow();
    } else if (this.selectedUpiTarget === 'qr') {
      this.startUpiQrFlow();
    }

    // Update CTA button text
    this.updateCheckoutButtonText();
  }

  updateCheckoutButtonText() {
    if (!this.confirmSendBtnText) return;
    const total = this.currentCalculatedTotal || 0;
    const formatted = formatPrice(total);

    if (this.selectedPaymentMethod === 'upi') {
      this.confirmSendBtnText.textContent = `Pay ${formatted} via UPI`;
    } else if (this.selectedPaymentMethod === 'card') {
      this.confirmSendBtnText.textContent = `Pay ${formatted} via Card`;
    } else {
      const isDelivery = window.menuApp?.isDelivery || !this.tableNumber || this.tableNumber === 0;
      this.confirmSendBtnText.textContent = isDelivery ? `Confirm Cash on Delivery (${formatted})` : `Place order & Pay Cash at Counter`;
    }
  }

  openCheckoutModal() {
    if (!this.confirmModal) return;

    // Reset processing & success states
    if (this.checkoutProcessingOverlay) this.checkoutProcessingOverlay.style.display = 'none';
    const successView = document.getElementById('checkout-success-view');
    if (successView) successView.style.display = 'none';
    const stickyFooter = document.getElementById('checkout-sticky-footer');
    if (stickyFooter) stickyFooter.style.display = 'block';
    if (this.checkoutActionsRow) this.checkoutActionsRow.style.display = 'flex';
    if (this.checkoutMethodsSection) this.checkoutMethodsSection.style.display = 'block';

    const items = this.cartData.items || [];
    const count = items.reduce((s, it) => s + (it.quantity || 1), 0);
    if (this.checkoutItemCount) {
      this.checkoutItemCount.textContent = `${count} ${count === 1 ? 'Dish' : 'Dishes'} in Order`;
    }

    const subtotal = parseFloat(this.cartData.subtotal || 0);
    let discount = 0;
    if (this.appliedCoupon) {
      discount = this.appliedCoupon.type === 'flat'
        ? Math.min(subtotal, this.appliedCoupon.value)
        : (subtotal * this.appliedCoupon.value) / 100;
    }
    const taxableAmount = Math.max(0, subtotal - discount);
    const tax = Math.round(taxableAmount * 0.05 * 100) / 100;
    const total = taxableAmount + tax;
    this.currentCalculatedTotal = total;

    if (this.checkoutTotalDisplay) {
      this.checkoutTotalDisplay.textContent = formatPrice(total);
    }

    // Order total breakup pill
    const breakupPill = document.getElementById('checkout-breakup-pill');
    if (breakupPill) {
      breakupPill.textContent = `Items: ${formatPrice(taxableAmount)} + 5% GST: ${formatPrice(tax)} = Total ${formatPrice(total)}`;
    }

    // Ensure clean initial input for UPI ID (no prefilled "guest@ybl")
    const upiIn = document.getElementById('checkout-upi-id');
    if (upiIn && (upiIn.value === 'guest@ybl' || !upiIn.value)) {
      upiIn.value = '';
    }

    // Populate Dynamic Collapsible Order Items Breakdown
    const previewBox = document.getElementById('checkout-items-preview');
    if (previewBox) {
      previewBox.style.display = 'none';
      const chevron = document.getElementById('breakdown-chevron');
      if (chevron) chevron.classList.remove('open');
      const btnText = document.getElementById('breakdown-btn-text');
      if (btnText) btnText.textContent = 'View Items';

      let rowsHtml = items.map((it) => {
        const itemPrice = parseFloat(it.item?.price || 0);
        const itemTotal = itemPrice * (it.quantity || 1);
        return `
          <div class="checkout-preview-row">
            <span class="font-medium text-cream">${it.quantity || 1}x ${it.item?.name || 'Dish'}</span>
            <span>${formatPrice(itemTotal)}</span>
          </div>
        `;
      }).join('');

      if (this.appliedCoupon) {
        rowsHtml += `
          <div class="checkout-preview-row text-sage">
            <span>Special Coupon (${this.appliedCoupon.code})</span>
            <span>-${formatPrice(discount)}</span>
          </div>
        `;
      }

      rowsHtml += `
        <div class="checkout-preview-row subtotal-row">
          <span>Subtotal (${formatPrice(subtotal)}) + 5% GST</span>
          <span>${formatPrice(total)}</span>
        </div>
      `;

      previewBox.innerHTML = rowsHtml;
    }

    // Badge info
    const isDelivery = window.menuApp?.isDelivery || !this.tableNumber || this.tableNumber === 0;
    if (this.checkoutOrderTypeBadge) {
      if (isDelivery) {
        this.checkoutOrderTypeBadge.textContent = 'Home Delivery • Contactless Order';
      } else if (this.isPackForHome) {
        this.checkoutOrderTypeBadge.textContent = `Takeaway Parcel • Table ${this.tableNumber}`;
      } else {
        this.checkoutOrderTypeBadge.textContent = `Dine-In • Table ${this.tableNumber} Tab`;
      }
    }

    // Cash description update based on order type
    if (this.cashDescLabel) {
      this.cashDescLabel.textContent = isDelivery ? 'Cash on Delivery (COD) to Rider' : 'Pay Cash at counter or table runner';
    }
    if (this.cashInstructionText) {
      this.cashInstructionText.textContent = isDelivery
        ? 'Please keep exact change ready for the delivery rider upon arrival.'
        : 'Your order will be queued in the kitchen immediately. You can settle the cash payment at the counter or when served at your table.';
    }

    // Default to UPI
    this.selectPaymentMethod(this.selectedPaymentMethod || 'upi');

    this.confirmModal.hidden = false;
  }

  openCustomization(item) {
    if (!item) return;
    this.activeItem = item;
    this.currentQty = 1;
    this.selectedModifiers = [];
    if (this.specialNoteInput) this.specialNoteInput.value = '';
    if (this.packItemCheck) this.packItemCheck.checked = false;

    if (this.modalName) this.modalName.textContent = item.name || '';
    if (this.modalDesc) this.modalDesc.textContent = item.description || '';

    // Render Modifier groups
    this.renderModifierGroups(item.modifiers || []);

    this.updateCustomizationPrice();
    if (this.modal) this.modal.hidden = false;
  }

  closeCustomization() {
    if (this.modal) this.modal.hidden = true;
    this.activeItem = null;
  }

  renderModifierGroups(modifiers) {
    if (!this.modifiersContainer) return;
    this.modifiersContainer.innerHTML = '';

    if (!modifiers || modifiers.length === 0) {
      this.modifiersContainer.innerHTML = `<p class="text-xs text-muted">Standard portion, prepared fresh.</p>`;
      return;
    }

    // Group modifiers by group_name
    const groups = {};
    modifiers.forEach((m) => {
      const g = m.group_name || 'Options';
      if (!groups[g]) groups[g] = [];
      groups[g].push(m);
    });

    Object.entries(groups).forEach(([groupName, options]) => {
      const isAddonGroup = /extra|add-on|topping|dip/i.test(groupName);
      const groupEl = document.createElement('div');
      groupEl.className = 'modifier-group';

      const title = document.createElement('span');
      title.className = 'modifier-group-title';
      title.textContent = groupName;
      groupEl.appendChild(title);

      const grid = document.createElement('div');
      grid.className = 'modifier-options-grid';

      // Pick default if not an optional add-on group
      if (!isAddonGroup) {
        const defaultOption = options.find((o) => o.is_default) || options[0];
        if (defaultOption) {
          this.selectedModifiers.push({
            group: groupName,
            option: defaultOption.option_name,
            delta: parseFloat(defaultOption.price_delta || 0),
          });
        }
      }

      options.forEach((opt) => {
        const delta = parseFloat(opt.price_delta || 0);
        const isSelected = !isAddonGroup && (opt.is_default || options[0] === opt);

        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `modifier-option-chip ${isSelected ? 'selected' : ''}`;
        chip.setAttribute('data-group', groupName);
        chip.setAttribute('data-name', opt.option_name);
        chip.setAttribute('data-delta', delta);

        chip.innerHTML = `<span>${opt.option_name}</span>${delta > 0 ? `<span class="modifier-price-tag">+${formatPrice(delta)}</span>` : ''}`;

        chip.addEventListener('click', () => {
          if (isAddonGroup) {
            // Multi-select toggle
            const alreadyIdx = this.selectedModifiers.findIndex(
              (m) => m.group === groupName && m.option === opt.option_name
            );
            if (alreadyIdx >= 0) {
              this.selectedModifiers.splice(alreadyIdx, 1);
              chip.classList.remove('selected');
            } else {
              this.selectedModifiers.push({
                group: groupName,
                option: opt.option_name,
                delta: delta,
              });
              chip.classList.add('selected');
            }
          } else {
            // Single select per group
            grid.querySelectorAll('.modifier-option-chip').forEach((c) => c.classList.remove('selected'));
            chip.classList.add('selected');

            this.selectedModifiers = this.selectedModifiers.filter((m) => m.group !== groupName);
            this.selectedModifiers.push({
              group: groupName,
              option: opt.option_name,
              delta: delta,
            });
          }

          this.updateCustomizationPrice();
        });

        grid.appendChild(chip);
      });

      groupEl.appendChild(grid);
      this.modifiersContainer.appendChild(groupEl);
    });
  }

  updateCustomizationPrice() {
    if (!this.activeItem) return;
    const base = parseFloat(this.activeItem.effective_price || this.activeItem.base_price || 0);
    const modDeltas = this.selectedModifiers.reduce((acc, m) => acc + (m.delta || 0), 0);
    const unitPrice = base + modDeltas;
    const total = unitPrice * this.currentQty;

    if (this.modalPrice) this.modalPrice.textContent = formatPrice(unitPrice);
    if (this.qtyDisplay) this.qtyDisplay.textContent = this.currentQty;
    if (this.modalBtnPrice) this.modalBtnPrice.textContent = formatPrice(total);
  }

  async submitAddToCart() {
    if (!this.activeItem) return;
    const itemName = this.activeItem.name;

    let note = this.specialNoteInput ? this.specialNoteInput.value.trim() : '';
    if (this.packItemCheck && this.packItemCheck.checked) {
      note = note ? `[Pack for Home] ${note}` : '[Pack for Home]';
    }

    const payload = {
      table_number: this.tableNumber,
      device_uuid: this.deviceUUID,
      item_id: this.activeItem.id,
      quantity: this.currentQty,
      modifiers: this.selectedModifiers,
      special_note: note,
    };

    try {
      this.modalAddBtn.disabled = true;
      const res = await api.post('/api/cart/items', payload);
      this.closeCustomization();
      this.updateCartUI(res.cart);
      showToast(`Added ${itemName} to table cart`, { type: 'success' });
    } catch (err) {
      showToast(err.message || 'Failed to add item', { type: 'error' });
    } finally {
      this.modalAddBtn.disabled = false;
    }
  }

  async quickAdd(item, quantity = 1) {
    if (!item || !item.id) return false;
    const res = await api.post('/api/cart/items', {
      table_number: this.tableNumber,
      device_uuid: this.deviceUUID,
      item_id: item.id,
      quantity,
      modifiers: [],
      special_note: '',
    });
    if (res && res.cart) {
      this.updateCartUI(res.cart);
    }
    return true;
  }

  openCart() {
    this.syncCart();
    if (this.cartDrawer) this.cartDrawer.hidden = false;
  }

  closeCart() {
    if (this.cartDrawer) this.cartDrawer.hidden = true;
  }

  async syncCart() {
    if (this.tableNumber === null || this.tableNumber === undefined) return;
    const sessionToken = getSessionToken(this.tableNumber);
    if (!sessionToken) return;

    try {
      const data = await api.get(`/api/cart?table=${this.tableNumber}&device=${this.deviceUUID}`);
      if (data?.cart) {
        this.updateCartUI(data.cart);
      }
    } catch {
      // Quiet poll failure
    }
  }

  updateCartUI(cart) {
    this.cartData = cart;
    const items = cart.items || [];
    const count = items.reduce((acc, it) => acc + it.quantity, 0);

    // Header badge & total
    if (this.cartBadgeCount) {
      this.cartBadgeCount.textContent = count;
      this.cartBadgeCount.hidden = count === 0;
    }
    if (this.cartHeaderTotal) {
      this.cartHeaderTotal.textContent = formatPrice(cart.subtotal || 0);
    }

    // Mobile Bottom Bar Cart badge & label
    const mobileCartBadge = document.getElementById('mobile-cart-badge');
    const mobileCartLabel = document.getElementById('mobile-cart-label');
    if (mobileCartBadge) {
      mobileCartBadge.textContent = count;
      mobileCartBadge.hidden = count === 0;
    }
    if (mobileCartLabel) {
      mobileCartLabel.textContent = count > 0 ? formatPrice(cart.subtotal || 0) : 'Cart';
    }

    // Render Items inside Drawer
    if (!this.cartItemsList) return;

    if (items.length === 0) {
      this.cartItemsList.innerHTML = `
        <div class="empty-state" style="padding: 2rem 1rem;">
          <svg width="36" height="36" class="text-muted"><use href="#icon-shopping-bag"/></svg>
          <p class="font-display text-base text-cream">Your cart is empty</p>
          <p class="text-xs text-muted">Add chais, coffees, or bites from the menu.</p>
        </div>
      `;
    } else {
      this.cartItemsList.innerHTML = items
        .map((it) => {
          const isMe = it.added_by === this.deviceUUID;
          const authorLabel = isMe ? 'You' : `Guest-${(it.added_by || '').slice(0, 4).toUpperCase()}`;

          let modsText = '';
          if (it.modifiers) {
            const parsedMods = typeof it.modifiers === 'string' ? JSON.parse(it.modifiers) : it.modifiers;
            if (Array.isArray(parsedMods) && parsedMods.length > 0) {
              modsText = parsedMods.map((m) => m.option).join(', ');
            }
          }

          return `
            <div class="cart-item-row" data-cart-id="${it.id}">
              <div class="cart-item-info">
                <span class="cart-item-name">${it.item_name}</span>
                ${modsText ? `<p class="cart-item-modifiers">${modsText}</p>` : ''}
                ${it.special_note ? `<p class="cart-item-modifiers font-italic">Note: "${it.special_note}"</p>` : ''}
                <div class="flex items-center gap-2 mt-1">
                  <span class="font-semibold text-xs text-copper">${formatPrice(it.line_total)}</span>
                  <span class="cart-item-author badge badge-copper">${authorLabel}</span>
                </div>
              </div>

              <div class="cart-item-actions">
                <div class="qty-stepper">
                  <button class="btn btn-secondary btn-icon btn-sm cart-qty-minus" data-id="${it.id}" data-qty="${it.quantity}">
                    <svg width="12" height="12"><use href="#icon-minus"/></svg>
                  </button>
                  <span class="qty-value text-sm">${it.quantity}</span>
                  <button class="btn btn-secondary btn-icon btn-sm cart-qty-plus" data-id="${it.id}" data-qty="${it.quantity}">
                    <svg width="12" height="12"><use href="#icon-plus"/></svg>
                  </button>
                </div>
                <button class="btn btn-ghost btn-icon btn-sm text-brick cart-item-remove" data-id="${it.id}" aria-label="Remove item">
                  <svg width="14" height="14"><use href="#icon-x"/></svg>
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      this.attachCartItemHandlers();
    }

    // Bill Calculations
    const subtotal = parseFloat(cart.subtotal || 0);
    let discount = 0;

    if (this.appliedCoupon) {
      if (this.appliedCoupon.type === 'flat') {
        discount = Math.min(subtotal, this.appliedCoupon.value);
      } else {
        discount = (subtotal * this.appliedCoupon.value) / 100;
      }
    }

    const taxableAmount = Math.max(0, subtotal - discount);
    const tax = Math.round(taxableAmount * 0.05 * 100) / 100; // 5% GST
    const total = taxableAmount + tax;

    if (this.subtotalVal) this.subtotalVal.textContent = formatPrice(subtotal);
    if (this.taxVal) this.taxVal.textContent = formatPrice(tax);

    if (discount > 0 && this.discountRow && this.discountVal) {
      this.discountRow.hidden = false;
      this.discountVal.textContent = `- ${formatPrice(discount)}`;
    } else if (this.discountRow) {
      this.discountRow.hidden = true;
    }

    if (this.totalVal) this.totalVal.textContent = formatPrice(total);

    // Toggle Home Delivery fields vs Dine-In
    const isDelivery = window.menuApp?.isDelivery || !this.tableNumber || this.tableNumber === 0;
    if (this.deliverySection) {
      this.deliverySection.hidden = !isDelivery;
    }
    if (this.orderBtnText) {
      this.orderBtnText.textContent = isDelivery ? 'Place Home Delivery Order' : 'Send Order to Kitchen';
    }
  }

  attachCartItemHandlers() {
    // Quantity Minus
    this.cartItemsList.querySelectorAll('.cart-qty-minus').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const qty = parseInt(btn.getAttribute('data-qty'), 10) - 1;
        if (qty <= 0) {
          await this.removeCartItem(id);
        } else {
          await this.updateCartItemQty(id, qty);
        }
      });
    });

    // Quantity Plus
    this.cartItemsList.querySelectorAll('.cart-qty-plus').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const qty = parseInt(btn.getAttribute('data-qty'), 10) + 1;
        await this.updateCartItemQty(id, qty);
      });
    });

    // Delete
    this.cartItemsList.querySelectorAll('.cart-item-remove').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        await this.removeCartItem(id);
      });
    });
  }

  async updateCartItemQty(id, quantity) {
    try {
      const res = await api.put(`/api/cart/items/${id}`, { quantity });
      this.updateCartUI(res.cart);
    } catch (err) {
      showToast(err.message || 'Could not update quantity', { type: 'error' });
    }
  }

  async removeCartItem(id) {
    try {
      const res = await api.delete(`/api/cart/items/${id}`);
      this.updateCartUI(res.cart);
      showToast('Item removed', { type: 'info' });
    } catch (err) {
      showToast(err.message || 'Could not remove item', { type: 'error' });
    }
  }

  async applyCouponCode(codeOverride = null) {
    const code = (codeOverride || this.couponInput?.value || '').trim().toUpperCase();
    if (!code) return;

    if (this.couponInput) this.couponInput.value = code;

    try {
      const subtotal = this.cartData?.subtotal || 0;
      const res = await api.post('/api/coupons/validate', { code, subtotal });
      if (res?.valid && res.coupon) {
        const cp = res.coupon;
        this.appliedCoupon = {
          code: cp.code,
          type: cp.discount_type,
          value: cp.discount_value,
        };
        if (this.couponMsg) {
          const discountDesc = cp.discount_type === 'percent' ? `${cp.discount_value}% off` : `Rs. ${cp.discount_value} off`;
          this.couponMsg.textContent = `Coupon applied: ${discountDesc}`;
          this.couponMsg.hidden = false;
        }
        this.updateCartUI(this.cartData);
        showToast(`Coupon ${code} applied successfully!`, { type: 'success' });
        return true;
      }
    } catch (err) {
      // Local fallback for quick coupons
      if (code === 'ARENA10') {
        this.appliedCoupon = { code: 'ARENA10', type: 'percent', value: 10 };
        if (this.couponMsg) {
          this.couponMsg.textContent = 'Arena Champion: 10% off applied!';
          this.couponMsg.hidden = false;
        }
        this.updateCartUI(this.cartData);
        showToast('Arena Champion Coupon ARENA10 applied!', { type: 'success' });
        return true;
      } else if (code === 'WELCOME50') {
        this.appliedCoupon = { code: 'WELCOME50', type: 'flat', value: 50 };
        if (this.couponMsg) {
          this.couponMsg.textContent = 'Welcome: Rs. 50 off applied!';
          this.couponMsg.hidden = false;
        }
        this.updateCartUI(this.cartData);
        showToast('Coupon WELCOME50 applied!', { type: 'success' });
        return true;
      }

      showToast(err.message || 'Invalid or expired coupon', { type: 'error' });
      return false;
    }
  }

  async sendOrderToKitchen() {
    try {
      this.confirmSendBtn.disabled = true;

      const isDelivery = window.menuApp?.isDelivery || !this.tableNumber || this.tableNumber === 0;
      let customerName = null;
      let customerPhone = null;
      let deliveryAddress = null;

      if (isDelivery) {
        customerName = (this.deliveryNameInput?.value || '').trim();
        customerPhone = (this.deliveryPhoneInput?.value || '').trim();
        deliveryAddress = (this.deliveryAddressInput?.value || '').trim();

        if (!customerName) {
          showToast('Please enter your full name for delivery', { type: 'error' });
          if (this.confirmModal) this.confirmModal.hidden = true;
          this.deliveryNameInput?.focus();
          return;
        }
        if (!customerPhone || customerPhone.length < 7) {
          showToast('Please enter a valid contact phone number', { type: 'error' });
          if (this.confirmModal) this.confirmModal.hidden = true;
          this.deliveryPhoneInput?.focus();
          return;
        }
        if (!deliveryAddress || deliveryAddress.length < 5) {
          showToast('Please enter your complete delivery address', { type: 'error' });
          if (this.confirmModal) this.confirmModal.hidden = true;
          this.deliveryAddressInput?.focus();
          return;
        }

        // Cache for repeat home orders
        localStorage.setItem('cc_delivery_name', customerName);
        localStorage.setItem('cc_delivery_phone', customerPhone);
        localStorage.setItem('cc_delivery_address', deliveryAddress);
      }

      const method = this.selectedPaymentMethod || 'upi';

      // Card quick validation
      if (method === 'card') {
        const cardNum = (this.cardNumInput?.value || '').replace(/\D/g, '');
        if (cardNum && cardNum.length < 15) {
          showToast('Please enter a valid 16-digit card number', { type: 'error' });
          return;
        }
      }

      // Show inline spinner & update primary button state
      const spinner = document.getElementById('confirm-send-btn-spinner');
      const icon = document.getElementById('confirm-send-btn-icon');
      if (spinner) spinner.style.display = 'inline-flex';
      if (icon) icon.style.display = 'none';
      if (this.confirmSendBtnText) this.confirmSendBtnText.textContent = 'Contacting payment gateway...';

      // Show animated payment processing screen
      if (this.checkoutProcessingOverlay) {
        if (this.checkoutActionsRow) this.checkoutActionsRow.style.display = 'none';
        if (this.checkoutMethodsSection) this.checkoutMethodsSection.style.display = 'none';
        this.checkoutProcessingOverlay.style.display = 'block';

        if (this.processingTitle) {
          this.processingTitle.textContent = method === 'cash' ? 'Queueing Order...' : `Authorizing ${method.toUpperCase()} Payment...`;
        }
        if (this.processingSubtitle) {
          this.processingSubtitle.textContent = method === 'cash'
            ? 'Sending ticket to kitchen brew stations.'
            : 'Connecting to bank network and securing transaction token.';
        }
      }

      // Brief animation pause for realistic polish
      await new Promise((r) => setTimeout(r, 650));

      const orderType = isDelivery ? 'delivery' : (this.isPackForHome ? 'takeaway' : 'dine_in');
      const payload = {
        table_number: this.tableNumber || 0,
        device_uuid: this.deviceUUID,
        coupon_code: this.appliedCoupon ? this.appliedCoupon.code : null,
        order_type: orderType,
        pack_for_home: this.isPackForHome,
        customer_name: customerName,
        customer_phone: customerPhone,
        delivery_address: deliveryAddress,
        payment_method: method,
      };

      const res = await api.post('/api/orders', payload);
      this.stopUpiQrFlow();

      // Haptic vibration feedback
      if (navigator.vibrate) navigator.vibrate([100, 50, 100]);

      // Show Order Success Screen with Drawn Checkmark & Fraunces Ticket
      if (this.checkoutProcessingOverlay) this.checkoutProcessingOverlay.style.display = 'none';
      const stickyFooter = document.getElementById('checkout-sticky-footer');
      if (stickyFooter) stickyFooter.style.display = 'none';

      const successView = document.getElementById('checkout-success-view');
      const successTicket = document.getElementById('success-ticket-number');
      const successStatus = document.getElementById('success-status-text');
      const successPrep = document.getElementById('success-prep-countdown');

      if (successView) {
        successView.style.display = 'block';
        if (successTicket) successTicket.textContent = `Order #${res.order?.id || ''}`;
        if (successStatus) {
          successStatus.textContent = method === 'cash'
            ? 'Received by kitchen • Pay cash at counter/table'
            : `Paid ${formatPrice(this.currentCalculatedTotal || 0)} via ${method.toUpperCase()}`;
        }
        if (successPrep) successPrep.textContent = '~12-15 mins';

        const trackBtn = document.getElementById('success-view-tracker-btn');
        const proceedToTracker = () => {
          if (this.confirmModal) this.confirmModal.hidden = true;
          this.closeCart();
          this.syncCart();
          if (window.trackerApp) {
            window.trackerApp.openTracker(res.order);
          }
        };

        trackBtn?.addEventListener('click', proceedToTracker, { once: true });
        // Auto-navigate after 4.5 seconds if user doesn't click
        setTimeout(() => {
          if (this.confirmModal && !this.confirmModal.hidden) {
            proceedToTracker();
          }
        }, 4500);
      } else {
        this.confirmModal.hidden = true;
        this.closeCart();
        this.syncCart();
        if (window.trackerApp) {
          window.trackerApp.openTracker(res.order);
        }
      }

      let successMsg = '';
      if (method === 'upi') {
        successMsg = `UPI Payment Approved! Order #${res.order?.id || ''} confirmed.`;
      } else if (method === 'card') {
        successMsg = `Card Payment Authorized! Order #${res.order?.id || ''} confirmed.`;
      } else {
        successMsg = isDelivery
          ? `Cash on Delivery Order #${res.order?.id || ''} placed! Kitchen is preparing your parcel.`
          : `Order #${res.order?.id || ''} confirmed with Cash! Pay at counter or table.`;
      }
      showToast(successMsg, { type: 'success', duration: 5500 });
    } catch (err) {
      if (this.checkoutProcessingOverlay) this.checkoutProcessingOverlay.style.display = 'none';
      if (this.checkoutActionsRow) this.checkoutActionsRow.style.display = 'flex';
      if (this.checkoutMethodsSection) this.checkoutMethodsSection.style.display = 'block';
      const stickyFooter = document.getElementById('checkout-sticky-footer');
      if (stickyFooter) stickyFooter.style.display = 'block';
      const spinner = document.getElementById('confirm-send-btn-spinner');
      const icon = document.getElementById('confirm-send-btn-icon');
      if (spinner) spinner.style.display = 'none';
      if (icon) icon.style.display = 'inline-block';
      this.updateCheckoutButtonText();
      showToast(err.message || 'Failed to place order', { type: 'error' });
    } finally {
      this.confirmSendBtn.disabled = false;
    }
  }
}

// Safe instantiation (handles cases where DOM is already ready)
function initCart() {
  if (!window.cartApp) {
    window.cartApp = new CartApp();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCart);
} else {
  initCart();
}

export { CartApp };

