/**
 * Chai Chowk – Admin Operations & Analytics
 *
 * Implements:
 *   - Authentication check & session guard
 *   - Live KPIs with Indian number formatting (formatINR)
 *   - Lightweight accessible SVG hourly sales bar chart with tooltips
 *   - SVG payment methods donut chart with high-legibility legend
 *   - Low-stock inventory alerts with 1-tap restock action & audit logging
 *   - Menu catalogue management (CRUD)
 *   - Table QR generation & download
 *   - Coupon management
 */

import { api, formatINR, formatPrice, showToast } from './api.js';

class AdminApp {
  constructor() {
    this.activeTab = 'dashboard';
    this.init();
  }

  async init() {
    // 1. Check Auth
    try {
      const me = await api.get('/api/admin/auth/me');
      if (me.csrf_token) {
        localStorage.setItem('cc_csrf', me.csrf_token);
      }
      const welcome = document.getElementById('admin-welcome-text');
      if (welcome) welcome.textContent = `Signed in as ${me.username} (${me.role})`;
    } catch {
      window.location.href = '/login';
      return;
    }

    // 2. Load SVG sprite
    const container = document.getElementById('svg-sprite-container');
    if (container && container.innerHTML.trim() === '') {
      try {
        const res = await fetch('/static/icons/sprite.svg');
        if (res.ok) container.innerHTML = await res.text();
      } catch (e) {
        console.warn('SVG sprite error', e);
      }
    }

    this.bindEvents();
    this.loadDashboardData();
  }

  bindEvents() {
    // Tab switching
    document.querySelectorAll('.admin-nav-item').forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.getAttribute('data-tab');
        this.switchTab(target);
      });
    });

    // Logout
    document.getElementById('admin-logout-btn')?.addEventListener('click', async () => {
      await api.post('/api/admin/auth/logout', {});
      localStorage.removeItem('cc_csrf');
      window.location.href = '/login';
    });

    // Header Refresh
    document.getElementById('admin-refresh-btn')?.addEventListener('click', () => {
      if (this.activeTab === 'dashboard') this.loadDashboardData(this.currentPeriod || 'today', this.customFrom, this.customTo);
      if (this.activeTab === 'orders') this.loadOrdersData();
      if (this.activeTab === 'menu') this.loadMenuData();
      if (this.activeTab === 'tables') this.loadTablesData();
      if (this.activeTab === 'coupons') this.loadCouponsData();
      showToast('Refreshed', { type: 'success' });
    });

    // Orders tab filters
    document.getElementById('admin-orders-type-filter')?.addEventListener('change', () => this.loadOrdersData());
    document.getElementById('admin-orders-status-filter')?.addEventListener('change', () => this.loadOrdersData());

    // Accessible chart table toggle
    document.getElementById('toggle-chart-table-btn')?.addEventListener('click', (e) => {
      const tableWrap = document.getElementById('chart-accessible-table');
      const btn = e.currentTarget;
      if (!tableWrap) return;
      const isHidden = tableWrap.hidden;
      tableWrap.hidden = !isHidden;
      btn.setAttribute('aria-expanded', String(isHidden));
      const span = btn.querySelector('span');
      if (span) span.textContent = isHidden ? 'Hide Table View' : 'Table View';
    });

    // Menu Item Modal & Image Upload Events
    this.bindMenuModalEvents();

    // Coupon Modal & Random Generation Events
    this.bindCouponModalEvents();

    // Dashboard Period Filter Events
    this.bindDashboardFilters();
  }

  bindDashboardFilters() {
    this.currentPeriod = 'today';
    this.customFrom = null;
    this.customTo = null;

    document.querySelectorAll('.stats-period-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.stats-period-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentPeriod = btn.getAttribute('data-period');
        this.customFrom = null;
        this.customTo = null;
        const fromInput = document.getElementById('stats-custom-from');
        const toInput = document.getElementById('stats-custom-to');
        if (fromInput) fromInput.value = '';
        if (toInput) toInput.value = '';
        this.loadDashboardData(this.currentPeriod);
      });
    });

    document.getElementById('stats-apply-custom-btn')?.addEventListener('click', () => {
      const fromVal = document.getElementById('stats-custom-from')?.value;
      const toVal = document.getElementById('stats-custom-to')?.value;
      if (!fromVal || !toVal) {
        showToast('Please select both from and to dates', { type: 'error' });
        return;
      }
      document.querySelectorAll('.stats-period-btn').forEach((b) => b.classList.remove('active'));
      this.currentPeriod = 'custom';
      this.customFrom = fromVal;
      this.customTo = toVal;
      this.loadDashboardData('custom', fromVal, toVal);
    });

    document.getElementById('export-filtered-csv-btn')?.addEventListener('click', () => {
      let url = '/api/admin/export/sales?';
      if (this.currentPeriod && this.currentPeriod !== 'custom') {
        url += `period=${this.currentPeriod}`;
      } else if (this.customFrom && this.customTo) {
        url += `from=${this.customFrom}&to=${this.customTo}`;
      } else {
        url += 'period=today';
      }
      window.location.href = url;
    });
  }

  bindMenuModalEvents() {
    const modal = document.getElementById('menu-item-modal');
    const addBtn = document.getElementById('add-menu-item-btn');
    const closeBtn = document.getElementById('menu-modal-close-btn');
    const cancelBtn = document.getElementById('menu-modal-cancel-btn');
    const form = document.getElementById('menu-item-form');
    const fileInput = document.getElementById('item-file-input');
    const urlInput = document.getElementById('item-image-url');
    const previewImg = document.getElementById('item-img-preview');
    const statusText = document.getElementById('upload-status-text');

    addBtn?.addEventListener('click', () => this.openMenuModal());
    closeBtn?.addEventListener('click', () => { if (modal) modal.hidden = true; });
    cancelBtn?.addEventListener('click', () => { if (modal) modal.hidden = true; });

    modal?.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
    });

    // Image file upload
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;

      if (statusText) statusText.textContent = 'Uploading picture...';

      const formData = new FormData();
      formData.append('file', file);

      try {
        const res = await fetch('/api/admin/upload-image', {
          method: 'POST',
          body: formData,
          credentials: 'include',
        });
        const data = await res.json();
        if (res.ok && data.image_url) {
          if (urlInput) urlInput.value = data.image_url;
          if (previewImg) previewImg.src = data.image_url;
          if (statusText) statusText.textContent = 'Uploaded successfully!';
          showToast('Image uploaded', { type: 'success' });
        } else {
          throw new Error(data.error || 'Upload failed');
        }
      } catch (err) {
        if (statusText) statusText.textContent = 'Upload failed';
        showToast(err.message || 'Image upload error', { type: 'error' });
      }
    });

    // Image URL manual change
    urlInput?.addEventListener('input', () => {
      const url = urlInput.value.trim();
      if (previewImg) {
        previewImg.src = url || '/static/images/menu/hot-beverages.jpg';
      }
    });

    // Form submit (Add or Edit)
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const itemId = document.getElementById('edit-item-id').value;
      const name = document.getElementById('item-name').value.trim();
      const categoryId = parseInt(document.getElementById('item-category').value, 10);
      const price = parseFloat(document.getElementById('item-price').value);
      const description = document.getElementById('item-desc').value.trim();
      const imageUrl = document.getElementById('item-image-url').value.trim();
      const isVeg = document.getElementById('item-is-veg').checked;
      const isVegan = document.getElementById('item-is-vegan').checked;
      const isGf = document.getElementById('item-is-gf').checked;
      const isNutFree = document.getElementById('item-is-nut-free').checked;
      const isAvailable = document.getElementById('item-is-available').checked;

      const payload = {
        name,
        category_id: categoryId,
        base_price: price,
        description,
        image_url: imageUrl,
        is_veg: isVeg,
        is_vegan: isVegan,
        is_gluten_free: isGf,
        is_nut_free: isNutFree,
        is_available: isAvailable,
      };

      try {
        if (itemId) {
          await api.put(`/api/admin/menu/items/${itemId}`, payload);
          showToast('Menu item updated successfully', { type: 'success' });
        } else {
          await api.post('/api/admin/menu/items', payload);
          showToast('New menu item added successfully', { type: 'success' });
        }
        if (modal) modal.hidden = true;
        this.loadMenuData();
      } catch (err) {
        showToast(err.message || 'Could not save menu item', { type: 'error' });
      }
    });
  }

  openMenuModal(item = null) {
    const modal = document.getElementById('menu-item-modal');
    if (!modal) return;

    const title = document.getElementById('menu-modal-title');
    const idInput = document.getElementById('edit-item-id');
    const nameInput = document.getElementById('item-name');
    const catSelect = document.getElementById('item-category');
    const priceInput = document.getElementById('item-price');
    const descInput = document.getElementById('item-desc');
    const urlInput = document.getElementById('item-image-url');
    const previewImg = document.getElementById('item-img-preview');
    const statusText = document.getElementById('upload-status-text');
    const isVeg = document.getElementById('item-is-veg');
    const isVegan = document.getElementById('item-is-vegan');
    const isGf = document.getElementById('item-is-gf');
    const isNutFree = document.getElementById('item-is-nut-free');
    const isAvailable = document.getElementById('item-is-available');

    if (item) {
      if (title) title.textContent = 'Edit Dish / Drink';
      if (idInput) idInput.value = item.id;
      if (nameInput) nameInput.value = item.name;
      if (catSelect) catSelect.value = item.category_id;
      if (priceInput) priceInput.value = item.base_price;
      if (descInput) descInput.value = item.description || '';
      if (urlInput) urlInput.value = item.image_url || '';
      if (previewImg) previewImg.src = item.image_url || '/static/images/menu/hot-beverages.jpg';
      if (isVeg) isVeg.checked = !!item.is_veg;
      if (isVegan) isVegan.checked = !!item.is_vegan;
      if (isGf) isGf.checked = !!item.is_gluten_free;
      if (isNutFree) isNutFree.checked = !!item.is_nut_free;
      if (isAvailable) isAvailable.checked = !!item.is_available;
    } else {
      if (title) title.textContent = 'Add New Dish / Drink';
      if (idInput) idInput.value = '';
      if (nameInput) nameInput.value = '';
      if (priceInput) priceInput.value = '';
      if (descInput) descInput.value = '';
      if (urlInput) urlInput.value = '';
      if (previewImg) previewImg.src = '/static/images/menu/hot-beverages.jpg';
      if (isVeg) isVeg.checked = true;
      if (isVegan) isVegan.checked = false;
      if (isGf) isGf.checked = false;
      if (isNutFree) isNutFree.checked = true;
      if (isAvailable) isAvailable.checked = true;
    }
    if (statusText) statusText.textContent = 'PNG, JPG, WEBP';
    modal.hidden = false;
  }

  bindCouponModalEvents() {
    const modal = document.getElementById('coupon-modal');
    const addBtn = document.getElementById('add-coupon-btn');
    const closeBtn = document.getElementById('coupon-modal-close-btn');
    const cancelBtn = document.getElementById('coupon-modal-cancel-btn');
    const form = document.getElementById('coupon-form');
    const randomBtn = document.getElementById('btn-generate-random-code');
    const codeInput = document.getElementById('coupon-code');

    addBtn?.addEventListener('click', () => this.openCouponModal());
    closeBtn?.addEventListener('click', () => { if (modal) modal.hidden = true; });
    cancelBtn?.addEventListener('click', () => { if (modal) modal.hidden = true; });

    modal?.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
    });

    randomBtn?.addEventListener('click', () => {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const prefixes = ['ARENA', 'CHAMP', 'CHAI', 'FEST', 'LUCKY', 'SPECIAL'];
      const p = prefixes[Math.floor(Math.random() * prefixes.length)];
      let suffix = '';
      for (let i = 0; i < 4; i++) {
        suffix += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      if (codeInput) codeInput.value = `${p}-${suffix}`;
    });

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const couponId = document.getElementById('edit-coupon-id').value;
      const code = document.getElementById('coupon-code').value.trim().toUpperCase();
      const description = document.getElementById('coupon-desc').value.trim();
      const discountType = document.getElementById('coupon-type').value;
      const discountValue = parseFloat(document.getElementById('coupon-val').value);
      const minSpend = parseFloat(document.getElementById('coupon-min-spend').value || '0');
      const maxUsesVal = document.getElementById('coupon-max-uses').value;
      const maxUses = maxUsesVal ? parseInt(maxUsesVal, 10) : null;
      const isActive = document.getElementById('coupon-is-active').checked;

      const payload = {
        code,
        description,
        discount_type: discountType,
        discount_value: discountValue,
        min_order_amount: minSpend,
        max_uses: maxUses,
        is_active: isActive,
      };

      try {
        if (couponId) {
          await api.put(`/api/admin/coupons/${couponId}`, payload);
          showToast(`Coupon ${code} updated successfully`, { type: 'success' });
        } else {
          await api.post('/api/admin/coupons', payload);
          showToast(`Coupon ${code} created successfully`, { type: 'success' });
        }
        if (modal) modal.hidden = true;
        this.loadCouponsData();
      } catch (err) {
        showToast(err.message || 'Could not save coupon', { type: 'error' });
      }
    });
  }

  openCouponModal(coupon = null) {
    const modal = document.getElementById('coupon-modal');
    if (!modal) return;

    const title = document.getElementById('coupon-modal-title');
    const idInput = document.getElementById('edit-coupon-id');
    const codeInput = document.getElementById('coupon-code');
    const descInput = document.getElementById('coupon-desc');
    const typeSelect = document.getElementById('coupon-type');
    const valInput = document.getElementById('coupon-val');
    const minInput = document.getElementById('coupon-min-spend');
    const maxInput = document.getElementById('coupon-max-uses');
    const activeCheck = document.getElementById('coupon-is-active');

    if (coupon) {
      if (title) title.textContent = 'Edit Promotional Coupon';
      if (idInput) idInput.value = coupon.id;
      if (codeInput) codeInput.value = coupon.code;
      if (descInput) descInput.value = coupon.description || '';
      if (typeSelect) typeSelect.value = coupon.discount_type || 'percent';
      if (valInput) valInput.value = coupon.discount_value;
      if (minInput) minInput.value = coupon.min_order_amount || 0;
      if (maxInput) maxInput.value = coupon.max_uses || '';
      if (activeCheck) activeCheck.checked = !!coupon.is_active;
    } else {
      if (title) title.textContent = 'Create Promotional Coupon';
      if (idInput) idInput.value = '';
      // Generate a default random code
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let suffix = '';
      for (let i = 0; i < 4; i++) suffix += chars.charAt(Math.floor(Math.random() * chars.length));
      if (codeInput) codeInput.value = `ARENA-${suffix}`;
      if (descInput) descInput.value = 'Game winner / promo reward discount';
      if (typeSelect) typeSelect.value = 'percent';
      if (valInput) valInput.value = '10';
      if (minInput) minInput.value = '50';
      if (maxInput) maxInput.value = '';
      if (activeCheck) activeCheck.checked = true;
    }

    modal.hidden = false;
  }

  switchTab(tabName) {
    this.activeTab = tabName;
    document.querySelectorAll('.admin-nav-item').forEach((t) => {
      t.classList.toggle('active', t.getAttribute('data-tab') === tabName);
    });

    document.querySelectorAll('.admin-tab-content').forEach((sec) => {
      sec.hidden = sec.id !== `tab-${tabName}`;
    });

    const titleEl = document.getElementById('section-title');
    if (titleEl) {
      const titles = {
        dashboard: 'Daily Dashboard',
        orders: 'Orders & Home Delivery',
        menu: 'Menu Catalogue',
        tables: 'Tables & QR Codes',
        coupons: 'Promotional Coupons',
      };
      titleEl.textContent = titles[tabName] || 'Management';
    }

    if (tabName === 'dashboard') this.loadDashboardData(this.currentPeriod || 'today', this.customFrom, this.customTo);
    if (tabName === 'orders') this.loadOrdersData();
    if (tabName === 'menu') this.loadMenuData();
    if (tabName === 'tables') this.loadTablesData();
    if (tabName === 'coupons') this.loadCouponsData();
  }

  async loadDashboardData(period = 'today', fromDate = null, toDate = null) {
    try {
      let queryUrl = `/api/admin/stats?period=${period}`;
      if (fromDate && toDate) {
        queryUrl += `&from=${fromDate}&to=${toDate}`;
      }
      const res = await api.get(queryUrl);
      const stats = res.stats || {};
      const summary = stats.summary || {};
      const timeline = stats.timeline || [];
      const insights = stats.insights || {};

      // 1. Top 4 KPI Cards + Sparklines
      const fmtRupee = (v) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(v || 0))}`;
      const setDelta = (elId, pct) => {
        const el = document.getElementById(elId);
        if (!el) return;
        const val = Number(pct || 0);
        const isUp = val >= 0;
        el.className = `kpi-spark-delta ${isUp ? 'delta-up' : 'delta-down'}`;
        el.textContent = `${isUp ? '↑' : '↓'} ${Math.abs(val).toFixed(1)}% vs prev`;
      };

      const revEl = document.getElementById('kpi-revenue');
      if (revEl) revEl.textContent = fmtRupee(summary.net_revenue);
      setDelta('kpi-revenue-delta', summary.revenue_delta_pct);

      const ordEl = document.getElementById('kpi-orders-count');
      if (ordEl) ordEl.textContent = summary.order_count || 0;
      setDelta('kpi-orders-delta', summary.orders_delta_pct);

      const custEl = document.getElementById('kpi-customers-count');
      if (custEl) custEl.textContent = summary.new_customers || 0;

      const aovEl = document.getElementById('kpi-aov-value');
      if (aovEl) aovEl.textContent = fmtRupee(summary.avg_order_value);
      setDelta('kpi-aov-delta', summary.aov_delta_pct);

      const revSeries = timeline.map((t) => t.revenue || 0);
      const ordSeries = timeline.map((t) => t.orders || 0);
      const aovSeries = timeline.map((t) => (t.orders > 0 ? t.revenue / t.orders : 0));
      this.renderSparkline('spark-revenue', revSeries, '#EA580C', 'grad-rev');
      this.renderSparkline('spark-orders', ordSeries, '#DC2626', 'grad-ord');
      this.renderSparkline('spark-customers', ordSeries, '#16A34A', 'grad-cust');
      this.renderSparkline('spark-aov', aovSeries, '#D97706', 'grad-aov');

      // 2. Subtitle & 4-Metric Bottom Strip
      const sub = document.getElementById('chart-timeline-sub');
      if (sub) {
        sub.textContent = stats.filters?.group === 'day' ? 'Daily Trend (IST)' : 'Hourly Breakdown (08:00 - 23:00 IST)';
      }
      const stripRev = document.getElementById('strip-period-rev');
      const stripOrd = document.getElementById('strip-period-orders');
      const stripPeakRev = document.getElementById('strip-peak-rev');
      const stripPeakOrd = document.getElementById('strip-peak-orders');
      if (stripRev) stripRev.textContent = fmtRupee(summary.net_revenue);
      if (stripOrd) stripOrd.textContent = summary.order_count || 0;
      if (stripPeakRev) stripPeakRev.textContent = insights.peak_revenue > 0 ? `${fmtRupee(insights.peak_revenue)} | ${insights.peak_hour}` : '₹0';
      if (stripPeakOrd) stripPeakOrd.textContent = insights.peak_orders > 0 ? `${insights.peak_orders} | ${insights.peak_orders_hour}` : '0';

      // 3. Business Insights Card
      const insProfit = document.getElementById('insight-profit');
      const insMargin = document.getElementById('insight-margin');
      const insTopItem = document.getElementById('insight-top-item');
      const insCogs = document.getElementById('insight-cogs');
      const insTax = document.getElementById('insight-tax');
      const insPeak = document.getElementById('insight-peak-hour');
      const insPrep = document.getElementById('insight-prep');
      if (insProfit) insProfit.textContent = fmtRupee(summary.gross_profit);
      if (insMargin) insMargin.textContent = `${(summary.profit_margin || 0).toFixed(1)}% Margin`;
      if (insTopItem) insTopItem.textContent = insights.top_item || '--';
      if (insCogs) insCogs.textContent = fmtRupee(summary.cogs);
      if (insTax) insTax.textContent = `GST: ${fmtRupee(summary.tax_collected)}`;
      if (insPeak) insPeak.textContent = insights.peak_hour || '--';
      if (insPrep) insPrep.textContent = `Avg Prep: ${Math.round(summary.avg_prep_minutes || 0)}m`;

      // 4. Draw Smooth Dual-Line Trend Chart
      this.drawTimelineChart(timeline);

      // 5. Render Orders by Category Donut
      this.renderCategoryDonut(stats.orders_by_category || [], summary.order_count || 0);

      // 6. Render Order Status Semi-Circle Gauge
      this.renderOrderStatusGauge(stats.order_status || { completed: 0, preparing: 0, pending: 0, cancelled: 0, total: 0 });

      // 7. Render SVG Payment Methods Donut
      this.renderPaymentMethods(stats.payment_methods || []);

      // 8. Load Low-Stock Inventory Alerts
      this.loadInventoryAlerts();

      // 9. Render Top Selling Dishes
      this.renderBestSellers(stats.best_sellers || []);

      // 10. Render Table & Home Delivery Turnover
      this.renderTableTurnover(stats.table_turnover || []);
    } catch (err) {
      showToast(err.message || 'Could not load stats', { type: 'error' });
    }
  }

  renderSparkline(containerId, values, color, gradId) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const pts = values && values.length >= 2 ? values : [2, 4, 3, 6, 5, 8];
    const w = 76;
    const h = 44;
    const min = Math.min(...pts);
    const max = Math.max(...pts, min + 1);
    const coords = pts.map((v, i) => {
      const x = (i / (pts.length - 1)) * w;
      const y = h - 6 - ((v - min) / (max - min)) * (h - 12);
      return [x, y];
    });

    let lineD = `M ${coords[0][0]} ${coords[0][1]}`;
    for (let i = 1; i < coords.length; i++) {
      const [px, py] = coords[i - 1];
      const [cx, cy] = coords[i];
      const mx = (px + cx) / 2;
      lineD += ` C ${mx} ${py}, ${mx} ${cy}, ${cx} ${cy}`;
    }
    const areaD = `${lineD} L ${w} ${h} L 0 ${h} Z`;

    el.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.28" />
            <stop offset="100%" stop-color="${color}" stop-opacity="0.0" />
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#${gradId})" />
        <path d="${lineD}" fill="none" stroke="${color}" stroke-width="2" style="stroke:${color};stroke-width:2px;stroke-linecap:round;" />
      </svg>
    `;
  }

  drawTimelineChart(timeline) {
    const container = document.getElementById('timeline-svg-container');
    const tableBody = document.getElementById('chart-table-body');
    const tooltip = document.getElementById('chart-tooltip');
    if (!container) return;

    if (!timeline || timeline.length === 0) {
      container.innerHTML = `
        <div class="flex items-center justify-center h-full text-xs text-muted">
          No order activity recorded in this period
        </div>
      `;
      if (tableBody) tableBody.innerHTML = '<tr><td colspan="5" class="text-center text-muted">No timeline records</td></tr>';
      return;
    }

    if (tableBody) {
      tableBody.innerHTML = timeline.map((pt) => `
        <tr>
          <td><strong>${pt.label}</strong></td>
          <td>${pt.orders}</td>
          <td>${formatINR(pt.revenue)}</td>
          <td>${formatINR(pt.cost)}</td>
          <td class="text-sage font-semibold">${formatINR(pt.profit)}</td>
        </tr>
      `).join('');
    }

    const maxRev = Math.max(...timeline.map((d) => d.revenue), 500);
    const niceRevMax = Math.ceil(maxRev / 500) * 500;
    const maxOrd = Math.max(...timeline.map((d) => d.orders), 5);
    const niceOrdMax = Math.ceil(maxOrd / 5) * 5;

    let peakRevIdx = 0;
    let peakOrdIdx = 0;
    timeline.forEach((pt, idx) => {
      if (pt.revenue > timeline[peakRevIdx].revenue) peakRevIdx = idx;
      if (pt.orders > timeline[peakOrdIdx].orders) peakOrdIdx = idx;
    });

    const svgW = 760;
    const svgH = 215;
    const padLeft = 40;
    const padRight = 28;
    const padTop = 26;
    const padBottom = 26;
    const usableW = svgW - padLeft - padRight;
    const usableH = svgH - padTop - padBottom;
    const n = timeline.length;
    const showEveryNth = n > 10 ? 3 : 1;

    const revCoords = timeline.map((pt, i) => {
      const x = n === 1 ? padLeft + usableW / 2 : padLeft + (i / (n - 1)) * usableW;
      const y = padTop + usableH - (pt.revenue / niceRevMax) * usableH;
      return [x, y];
    });

    const ordCoords = timeline.map((pt, i) => {
      const x = n === 1 ? padLeft + usableW / 2 : padLeft + (i / (n - 1)) * usableW;
      const y = padTop + usableH - (pt.orders / niceOrdMax) * usableH;
      return [x, y];
    });

    const buildSmoothPath = (pts) => {
      if (pts.length === 1) return `M ${pts[0][0]} ${pts[0][1]}`;
      let d = `M ${pts[0][0]} ${pts[0][1]}`;
      for (let i = 1; i < pts.length; i++) {
        const [px, py] = pts[i - 1];
        const [cx, cy] = pts[i];
        const mx = (px + cx) / 2;
        d += ` C ${mx} ${py}, ${mx} ${cy}, ${cx} ${cy}`;
      }
      return d;
    };

    const revLineD = buildSmoothPath(revCoords);
    const revAreaD = `${revLineD} L ${revCoords[revCoords.length - 1][0]} ${padTop + usableH} L ${revCoords[0][0]} ${padTop + usableH} Z`;
    const ordLineD = buildSmoothPath(ordCoords);
    const ordAreaD = `${ordLineD} L ${ordCoords[ordCoords.length - 1][0]} ${padTop + usableH} L ${ordCoords[0][0]} ${padTop + usableH} Z`;

    let svgHtml = `
      <svg class="timeline-svg" viewBox="0 0 ${svgW} ${svgH}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Revenue and orders trend chart">
        <defs>
          <linearGradient id="trendRevGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#EA580C" stop-opacity="0.22" />
            <stop offset="100%" stop-color="#EA580C" stop-opacity="0.01" />
          </linearGradient>
          <linearGradient id="trendOrdGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#16A34A" stop-opacity="0.16" />
            <stop offset="100%" stop-color="#16A34A" stop-opacity="0.0" />
          </linearGradient>
        </defs>
    `;

    // Horizontal gridlines & dual Y-axes (Left: Revenue, Right: Orders)
    [0, 0.25, 0.5, 0.75, 1].forEach((frac) => {
      const y = padTop + usableH * (1 - frac);
      const revVal = Math.round(niceRevMax * frac);
      const ordVal = Math.round(niceOrdMax * frac);
      const revLbl = revVal >= 1000 ? `${(revVal / 1000).toFixed(revVal % 1000 === 0 ? 0 : 1)}K` : `${revVal}`;
      svgHtml += `
        <line x1="${padLeft}" y1="${y}" x2="${svgW - padRight}" y2="${y}" class="chart-grid-line" />
        <text x="${padLeft - 8}" y="${y + 4}" class="chart-axis-text" text-anchor="end">${revLbl}</text>
        <text x="${svgW - padRight + 8}" y="${y + 4}" class="chart-axis-text" text-anchor="start">${ordVal}</text>
      `;
    });

    // Area fills & Smooth Lines
    svgHtml += `
      <path d="${revAreaD}" fill="url(#trendRevGrad)" />
      <path d="${ordAreaD}" fill="url(#trendOrdGrad)" />
      <path d="${revLineD}" fill="none" style="stroke:#EA580C;stroke-width:2.5px;stroke-linecap:round;" />
      <path d="${ordLineD}" fill="none" style="stroke:#16A34A;stroke-width:2px;stroke-linecap:round;" />
    `;

    // Peak Callouts
    if (timeline[peakRevIdx]?.revenue > 0) {
      const [px, py] = revCoords[peakRevIdx];
      const pkVal = timeline[peakRevIdx].revenue;
      const pkTxt = pkVal >= 1000 ? `₹${(pkVal / 1000).toFixed(1)}K` : `₹${Math.round(pkVal)}`;
      svgHtml += `
        <circle cx="${px}" cy="${py}" r="4" fill="#FFFFFF" style="stroke:#EA580C;stroke-width:2.5px;" />
        <rect x="${px - 22}" y="${Math.max(2, py - 24)}" width="44" height="17" rx="5" fill="#EA580C" />
        <text x="${px}" y="${Math.max(13, py - 12)}" fill="#FFFFFF" font-size="10" font-weight="700" text-anchor="middle">${pkTxt}</text>
      `;
    }
    if (timeline[peakOrdIdx]?.orders > 0) {
      const [ox, oy] = ordCoords[peakOrdIdx];
      const badgeX = Math.min(svgW - padRight - 14, ox + 20);
      const badgeY = Math.min(padTop + usableH - 18, oy + 6);
      svgHtml += `
        <circle cx="${ox}" cy="${oy}" r="3.5" fill="#FFFFFF" style="stroke:#16A34A;stroke-width:2px;" />
        <rect x="${badgeX - 13}" y="${badgeY}" width="26" height="16" rx="4" fill="#16A34A" />
        <text x="${badgeX}" y="${badgeY + 11.5}" fill="#FFFFFF" font-size="10" font-weight="700" text-anchor="middle">${timeline[peakOrdIdx].orders}</text>
      `;
    }

    // X-Axis labels & interactive hover columns
    const colW = usableW / Math.max(1, n);
    timeline.forEach((pt, idx) => {
      const [cx] = revCoords[idx];
      const lbl = pt.label.length > 5 ? pt.label.slice(5) : pt.label;
      const showLabel = idx % showEveryNth === 0 || idx === n - 1;
      svgHtml += `
        <g class="chart-bar-group" data-time="${pt.label}" data-orders="${pt.orders}" data-revenue="${pt.revenue}" data-profit="${pt.profit}">
          <rect class="chart-hit-target" x="${cx - colW / 2}" y="${padTop}" width="${colW}" height="${usableH + 10}" fill="transparent" style="cursor:pointer;" />
          ${showLabel ? `<text x="${cx}" y="${svgH - 6}" class="chart-axis-text" text-anchor="middle">${lbl}</text>` : ''}
        </g>
      `;
    });

    svgHtml += '</svg>';
    container.innerHTML = svgHtml;

    container.querySelectorAll('.chart-bar-group').forEach((group) => {
      group.addEventListener('mouseenter', () => {
        if (!tooltip) return;
        const time = group.getAttribute('data-time');
        const orders = group.getAttribute('data-orders');
        const rev = parseFloat(group.getAttribute('data-revenue') || 0);
        const profit = parseFloat(group.getAttribute('data-profit') || 0);
        tooltip.innerHTML = `
          <div class="chart-tooltip-header">${time} (IST)</div>
          <div>Orders: <strong>${orders}</strong></div>
          <div>Revenue: <strong>${formatINR(rev)}</strong></div>
          <div>Profit: <strong class="text-sage">${formatINR(profit)}</strong></div>
        `;
        tooltip.hidden = false;
      });
      group.addEventListener('mousemove', (e) => {
        if (!tooltip) return;
        const rect = container.getBoundingClientRect();
        tooltip.style.left = `${e.clientX - rect.left}px`;
        tooltip.style.top = `${e.clientY - rect.top}px`;
      });
      group.addEventListener('mouseleave', () => {
        if (tooltip) tooltip.hidden = true;
      });
    });
  }

  renderCategoryDonut(categories, totalOrders) {
    const svg = document.getElementById('category-donut-svg');
    const legend = document.getElementById('category-donut-legend');
    const totalEl = document.getElementById('cat-donut-total');
    const bannerText = document.getElementById('top-category-text');
    if (!svg || !legend) return;

    const palette = ['#EA580C', '#F59E0B', '#16A34A', '#9A6B4C', '#3B82F6', '#8B5CF6'];
    const totalCatOrders = categories.reduce((acc, c) => acc + (c.orders_count || 0), 0);
    if (totalEl) totalEl.textContent = totalOrders || totalCatOrders || 0;

    if (!categories || categories.length === 0 || totalCatOrders === 0) {
      svg.innerHTML = `<circle cx="80" cy="80" r="56" fill="none" style="stroke:#EAE2D8;stroke-width:22px;" />`;
      legend.innerHTML = '<p class="text-xs text-muted">No category orders in this period.</p>';
      if (bannerText) bannerText.textContent = 'No category data yet for this period.';
      return;
    }

    const cx = 80;
    const cy = 80;
    const R = 68;
    const r = 46;
    let angle = -Math.PI / 2;
    let paths = '';

    if (categories.length === 1) {
      paths = `<circle cx="${cx}" cy="${cy}" r="57" fill="none" style="stroke:${palette[0]};stroke-width:22px;" />`;
    } else {
      categories.forEach((cat, idx) => {
        if (!cat.orders_count) return;
        const slice = (cat.orders_count / totalCatOrders) * Math.PI * 2;
        const a1 = angle;
        const a2 = angle + slice;
        angle = a2;
        const x1 = cx + R * Math.cos(a1), y1 = cy + R * Math.sin(a1);
        const x2 = cx + R * Math.cos(a2), y2 = cy + R * Math.sin(a2);
        const x3 = cx + r * Math.cos(a2), y3 = cy + r * Math.sin(a2);
        const x4 = cx + r * Math.cos(a1), y4 = cy + r * Math.sin(a1);
        const largeArc = slice > Math.PI ? 1 : 0;
        const color = palette[idx % palette.length];
        paths += `<path d="M ${x1} ${y1} A ${R} ${R} 0 ${largeArc} 1 ${x2} ${y2} L ${x3} ${y3} A ${r} ${r} 0 ${largeArc} 0 ${x4} ${y4} Z" fill="${color}" style="stroke:#FFFFFF;stroke-width:2px;" />`;
      });
    }
    svg.innerHTML = paths;

    legend.innerHTML = categories.slice(0, 5).map((cat, idx) => {
      const color = palette[idx % palette.length];
      return `
        <div class="cat-legend-row">
          <div class="flex items-center gap-2 min-w-0">
            <span class="trend-dot" style="background:${color};flex-shrink:0;"></span>
            <div class="min-w-0">
              <span class="text-xs font-semibold block truncate" style="color:#1F1813;">${cat.category_name}</span>
              <span class="text-muted block" style="font-size:11px;">${cat.orders_count} Orders</span>
            </div>
          </div>
          <span class="text-xs font-bold" style="color:#1F1813;">${Math.round(cat.pct)}%</span>
        </div>
      `;
    }).join('');

    if (bannerText && categories[0]) {
      bannerText.innerHTML = `<strong>${categories[0].category_name}</strong> is the most ordered category (${Math.round(categories[0].pct)}%).`;
    }
  }

  renderOrderStatusGauge(status) {
    const svg = document.getElementById('order-status-gauge-svg');
    const pills = document.getElementById('order-status-pills');
    if (!svg || !pills) return;

    const total = status.total || 0;
    const segments = [
      { key: 'completed', label: 'Completed', count: status.completed || 0, color: '#16A34A', cls: 'st-completed' },
      { key: 'preparing', label: 'Preparing', count: status.preparing || 0, color: '#F59E0B', cls: 'st-preparing' },
      { key: 'pending', label: 'Pending', count: status.pending || 0, color: '#EA580C', cls: 'st-pending' },
      { key: 'cancelled', label: 'Cancelled', count: status.cancelled || 0, color: '#A8A29E', cls: 'st-cancelled' },
    ];

    const cx = 110;
    const cy = 100;
    const R = 74;
    const strokeW = 20;

    let paths = `<path d="M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${cx + R} ${cy}" fill="none" style="stroke:#F1ECE6;stroke-width:${strokeW}px;stroke-linecap:round;" />`;
    if (total > 0) {
      let currentAngle = Math.PI; // 180 deg (left) -> 0 deg (right)
      segments.forEach((seg) => {
        if (seg.count <= 0) return;
        const sweep = (seg.count / total) * Math.PI;
        const a1 = currentAngle;
        const a2 = currentAngle - sweep;
        currentAngle = a2;
        const x1 = cx + R * Math.cos(a1), y1 = cy - R * Math.sin(a1);
        const x2 = cx + R * Math.cos(a2), y2 = cy - R * Math.sin(a2);
        paths += `<path d="M ${x1} ${y1} A ${R} ${R} 0 0 1 ${x2} ${y2}" fill="none" style="stroke:${seg.color};stroke-width:${strokeW}px;" />`;
      });
    }
    svg.innerHTML = paths;

    pills.innerHTML = segments.map((seg) => {
      const pct = total > 0 ? Math.round((seg.count / total) * 100) : 0;
      return `
        <div class="status-stat-pill ${seg.cls}">
          <span class="status-stat-pct">${pct}%</span>
          <strong class="status-stat-cnt">${seg.count}</strong>
          <span class="status-stat-lbl">${seg.label}</span>
        </div>
      `;
    }).join('');
  }

  renderPaymentMethods(methods) {
    const donutSvg = document.getElementById('payment-donut-svg');
    const legend = document.getElementById('payment-methods-legend');
    const totalEl = document.getElementById('donut-center-total');
    if (!donutSvg || !legend) return;

    const totalAmt = methods.reduce((acc, m) => acc + m.amount, 0);
    if (totalEl) {
      totalEl.textContent = formatINR(totalAmt).replace('.00', '');
    }

    if (methods.length === 0 || totalAmt === 0) {
      donutSvg.innerHTML = `
        <circle cx="80" cy="80" r="55" fill="none" stroke="#E5DDD3" stroke-width="20" style="stroke:#E5DDD3;stroke-width:20px;" />
      `;
      legend.innerHTML = '<p class="text-xs text-muted">No settled payments in this period.</p>';
      return;
    }

    const colorMap = {
      upi: '#C8773E',    // Roasted Copper
      card: '#5E8B6A',   // Sage
      cash: '#E0A93B',   // Warm Amber
    };

    const cx = 80;
    const cy = 80;
    const R = 66; // outer radius
    const r = 44; // inner radius
    let currentAngle = -Math.PI / 2; // start at top

    let svgPaths = '';

    // If only one method has all revenue, draw full ring
    const nonZeroMethods = methods.filter((m) => m.amount > 0);
    if (nonZeroMethods.length === 1) {
      const m = nonZeroMethods[0];
      const strokeColor = colorMap[m.method.toLowerCase()] || '#C8773E';
      svgPaths = `
        <circle cx="${cx}" cy="${cy}" r="55" fill="none" stroke="${strokeColor}" stroke-width="22" class="donut-slice" style="stroke:${strokeColor};stroke-width:22px;" />
      `;
    } else {
      methods.forEach((m) => {
        if (m.amount <= 0) return;
        const pct = m.amount / totalAmt;
        const sliceAngle = pct * 2 * Math.PI;
        const startA = currentAngle;
        const endA = currentAngle + sliceAngle;
        currentAngle = endA;

        const x1 = cx + R * Math.cos(startA);
        const y1 = cy + R * Math.sin(startA);
        const x2 = cx + R * Math.cos(endA);
        const y2 = cy + R * Math.sin(endA);
        const x3 = cx + r * Math.cos(endA);
        const y3 = cy + r * Math.sin(endA);
        const x4 = cx + r * Math.cos(startA);
        const y4 = cy + r * Math.sin(startA);

        const largeArc = sliceAngle > Math.PI ? 1 : 0;
        const color = colorMap[m.method.toLowerCase()] || '#C8773E';

        const pathD = `M ${x1} ${y1} A ${R} ${R} 0 ${largeArc} 1 ${x2} ${y2} L ${x3} ${y3} A ${r} ${r} 0 ${largeArc} 0 ${x4} ${y4} Z`;

        svgPaths += `<path d="${pathD}" fill="${color}" style="stroke:#FFFFFF;stroke-width:2px;" class="donut-slice" data-method="${m.name}" data-amount="${m.amount}" />`;
      });
    }

    donutSvg.innerHTML = svgPaths;

    // Render External Legend with Swatches & Metrics
    legend.innerHTML = methods.map((m) => {
      const color = colorMap[m.method.toLowerCase()] || '#C8773E';
      const pct = totalAmt > 0 ? ((m.amount / totalAmt) * 100).toFixed(1) : '0.0';
      return `
        <div class="legend-card">
          <div class="flex justify-between items-center text-xs">
            <span class="flex items-center gap-2 font-semibold text-cream">
              <span class="chart-swatch" style="background: ${color};"></span>
              ${m.name || m.method.toUpperCase()}
            </span>
            <span class="text-copper font-medium">${pct}%</span>
          </div>
          <div class="flex justify-between items-center text-xs text-muted">
            <span>${m.count} payment${m.count === 1 ? '' : 's'}</span>
            <span class="text-cream font-medium">${formatINR(m.amount)}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  async loadInventoryAlerts() {
    const listContainer = document.getElementById('inventory-alerts-list');
    const badge = document.getElementById('low-stock-count-badge');
    if (!listContainer) return;

    try {
      const res = await api.get('/api/admin/inventory');
      const items = res.items || [];

      if (badge) {
        badge.textContent = items.length === 0 ? 'Stock Normal' : `${items.length} item${items.length === 1 ? '' : 's'} low`;
        badge.className = items.length === 0 ? 'badge badge-sage font-medium' : 'badge badge-amber font-medium';
      }

      if (items.length === 0) {
        listContainer.innerHTML = `
          <div class="p-4 text-center text-xs text-muted col-span-3">
            All ingredients and menu dishes are comfortably above safety thresholds.
          </div>
        `;
        return;
      }

      listContainer.innerHTML = items.map((it) => {
        const pct = Math.min(100, Math.max(8, Math.round((it.stock_quantity / it.max_stock) * 100)));
        const isCritical = it.stock_quantity <= 5;
        const fillColor = isCritical ? 'var(--brick)' : 'var(--amber)';

        return `
          <div class="inventory-item-card">
            <div class="flex justify-between items-start gap-2">
              <div>
                <span class="font-semibold text-cream text-xs block">${it.name}</span>
                <span class="text-muted" style="font-size: 11px;">${it.category_name}</span>
              </div>
              <span class="badge ${isCritical ? 'badge-brick' : 'badge-amber'}" style="font-size: 10px;">
                ${isCritical ? 'Critical' : 'Low Stock'}
              </span>
            </div>

            <div>
              <div class="flex justify-between text-xs mb-1" style="font-size: 11px;">
                <span class="text-muted">Stock Level</span>
                <span class="font-semibold text-cream">${it.stock_quantity} / ${it.max_stock} units</span>
              </div>
              <div class="stock-bar-track">
                <div class="stock-bar-fill" style="width: ${pct}%; background: ${fillColor};"></div>
              </div>
            </div>

            <button type="button" class="btn btn-secondary btn-xs btn-full mt-1 flex items-center justify-center gap-1 request-restock-btn" data-item-id="${it.id}">
              <svg width="12" height="12" class="text-copper"><use href="#icon-package"/></svg>
              <span>Request Restock</span>
            </button>
          </div>
        `;
      }).join('');

      // Wire 1-tap restock action
      listContainer.querySelectorAll('.request-restock-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const itemId = btn.getAttribute('data-item-id');
          btn.disabled = true;
          const origText = btn.innerHTML;
          btn.innerHTML = '<span>Ordering...</span>';

          try {
            const result = await api.post(`/api/admin/inventory/${itemId}/restock`, {});
            showToast(result.message || 'Restock requested successfully', { type: 'success' });
            this.loadInventoryAlerts();
          } catch (err) {
            showToast(err.message || 'Could not request restock', { type: 'error' });
            btn.disabled = false;
            btn.innerHTML = origText;
          }
        });
      });
    } catch (err) {
      console.warn('Inventory alerts load error:', err);
    }
  }

  renderBestSellers(items) {
    const container = document.getElementById('bestsellers-list');
    if (!container) return;

    if (items.length === 0) {
      container.innerHTML = '<p class="text-xs text-muted">No dishes sold in this period.</p>';
      return;
    }

    container.innerHTML = items.slice(0, 6).map((it, idx) => {
      const rankCls = idx === 0 ? 'rank-1' : idx === 1 ? 'rank-2' : idx === 2 ? 'rank-3' : 'rank-other';
      const thumb = it.image_url || '/static/images/menu/hot-beverages.jpg';
      return `
        <div class="bestseller-row">
          <div class="flex items-center gap-3 min-w-0">
            <span class="rank-pill ${rankCls}">${idx + 1}</span>
            <img src="${thumb}" alt="${it.name}" class="bestseller-thumb" onerror="this.src='/static/images/menu/hot-beverages.jpg'">
            <div class="min-w-0">
              <span class="font-semibold text-xs block truncate" style="color:#1F1813;">${it.name}</span>
              <span class="text-muted" style="font-size:11px;">${it.qty_sold} Orders</span>
            </div>
          </div>
          <div class="text-right flex-shrink-0">
            <span class="font-bold text-xs block" style="color:#1F1813;">₹${new Intl.NumberFormat('en-IN').format(Math.round(it.revenue || 0))}</span>
            <span class="text-sage" style="font-size:10px;font-weight:600;">+₹${Math.round(it.profit || 0)}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  renderTableTurnover(tables) {
    const container = document.getElementById('turnover-list');
    if (!container) return;

    if (tables.length === 0) {
      container.innerHTML = '<p class="text-xs text-muted">No table data available.</p>';
      return;
    }

    container.innerHTML = tables.map((t) => {
      const isDelivery = t.table_number === 0;
      const title = isDelivery ? 'Home Delivery' : `Table ${t.table_number} (${t.label || 'Dining Area'})`;
      const unitLabel = isDelivery
        ? (t.sessions_count === 1 ? 'Delivery' : 'Deliveries')
        : (t.sessions_count === 1 ? 'Sitting' : 'Sittings');
      const statusText = t.status === 'needs_cleaning'
        ? 'Needs Cleaning'
        : t.status.charAt(0).toUpperCase() + t.status.slice(1);
      return `
        <div class="flex justify-between items-center py-2.5 px-2 text-xs rounded-lg hover:bg-stone-50" style="border-bottom: 1px solid var(--line);">
          <div>
            <span class="font-bold text-cream block">${title}</span>
            <span class="text-muted">${t.sessions_count} ${unitLabel}</span>
          </div>
          <div class="text-right">
            <span class="text-copper font-bold block mb-0.5">${formatPrice(t.total_spent)}</span>
            <span class="badge ${t.status === 'occupied' ? 'badge-copper' : (t.status === 'needs_cleaning' ? 'badge-amber' : 'badge-sage')}">${statusText}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  async loadOrdersData() {
    const tbody = document.getElementById('admin-orders-table-body');
    if (!tbody) return;
    const typeVal = document.getElementById('admin-orders-type-filter')?.value || 'all';
    const statusVal = document.getElementById('admin-orders-status-filter')?.value || 'all';

    try {
      const [res, ridersRes] = await Promise.all([
        api.get(`/api/admin/orders?order_type=${typeVal}&status=${statusVal}`),
        api.get('/api/admin/riders').catch(() => ({ riders: [] })),
      ]);
      const orders = res.orders || [];
      const riders = ridersRes.riders || [];
      if (orders.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted py-6">No matching orders found.</td></tr>';
        return;
      }

      tbody.innerHTML = orders.map((o) => {
        const isDelivery = o.table_number === 0 || o.order_type === 'delivery';
        const itemsText = (o.items || []).map((i) => `${i.quantity}× ${i.item_name}`).join(', ');
        const statusCls = o.status === 'served' || o.status === 'completed' || o.status === 'delivered'
          ? 'badge-sage'
          : o.status === 'cancelled'
            ? 'badge-brick'
            : o.status === 'preparing' || o.status === 'ready' || o.status === 'out_for_delivery'
              ? 'badge-amber'
              : 'badge-copper';

        const riderControl = isDelivery ? `
          <div class="mt-1 flex items-center gap-1">
            <select class="form-select text-xs admin-rider-select" data-order-id="${o.id}" style="min-height: 28px; width: auto;">
              <option value="">Assign Rider...</option>
              ${riders.map((r) => `<option value="${r.id}" ${Number(o.rider_id) === Number(r.id) ? 'selected' : ''}>${r.name} (${r.status})</option>`).join('')}
            </select>
          </div>
        ` : '';

        return `
          <tr>
            <td>
              <span class="font-mono font-bold text-cream block">${o.order_number || '#' + o.id}</span>
              <span class="text-xs text-muted">${o.placed_at}</span>
            </td>
            <td>
              <span class="badge ${isDelivery ? 'badge-copper' : 'badge-sage'}">${o.table_label}</span>
              ${o.customer_name ? `<span class="text-xs text-muted block mt-1">${o.customer_name}</span>` : ''}
              ${o.rider_name ? `<span class="text-xs text-copper block">Rider: ${o.rider_name}</span>` : ''}
            </td>
            <td class="text-xs text-muted" style="max-width: 240px;">${itemsText || '--'}</td>
            <td class="font-semibold text-cream">₹${Math.round(o.total_amount)}</td>
            <td>
              <span class="text-xs uppercase font-medium block">${o.payment_method || 'UPI'}</span>
              <span class="text-xs ${o.payment_status === 'paid' ? 'text-sage' : 'text-amber'}">${o.payment_status}</span>
            </td>
            <td><span class="badge ${statusCls} uppercase">${o.status}</span></td>
            <td>
              <select class="form-select text-xs admin-order-status-select" data-order-id="${o.id}" style="min-height: 32px; width: auto;">
                ${['pending', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'served', 'completed', 'cancelled'].map((st) =>
                  `<option value="${st}" ${o.status === st ? 'selected' : ''}>${st}</option>`
                ).join('')}
              </select>
              ${riderControl}
            </td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('.admin-rider-select').forEach((sel) => {
        sel.addEventListener('change', async () => {
          const id = sel.getAttribute('data-order-id');
          if (!sel.value) return;
          try {
            await api.post(`/api/admin/orders/${id}/assign-rider`, {
              rider_id: Number(sel.value),
              dispatch_now: true,
            });
            showToast(`Rider assigned & Order #${id} dispatched`, { type: 'success' });
            this.loadOrdersData();
          } catch (err) {
            showToast(err.message || 'Could not assign rider', { type: 'error' });
          }
        });
      });

      tbody.querySelectorAll('.admin-order-status-select').forEach((sel) => {
        sel.addEventListener('change', async () => {
          const id = sel.getAttribute('data-order-id');
          try {
            await api.patch(`/api/admin/orders/${id}/status`, { status: sel.value });
            showToast(`Order #${id} updated to ${sel.value}`, { type: 'success' });
            this.loadOrdersData();
          } catch (err) {
            showToast(err.message || 'Could not update status', { type: 'error' });
          }
        });
      });
    } catch (err) {
      showToast(err.message || 'Could not load orders', { type: 'error' });
    }
  }

  async loadMenuData() {
    const tbody = document.getElementById('admin-menu-table-body');
    if (!tbody) return;
    try {
      const res = await api.get('/api/admin/menu');
      const items = res.items || [];
      const categories = res.categories || [];
      this.menuItems = items;
      this.categories = categories;

      // Populate category select dropdown in modal
      const catSelect = document.getElementById('item-category');
      if (catSelect && categories.length > 0) {
        catSelect.innerHTML = categories
          .map((c) => `<option value="${c.id}">${c.name}</option>`)
          .join('');
      }

      tbody.innerHTML = items
        .map(
          (it) => `
          <tr>
            <td>
              <img src="${it.image_url || '/static/images/menu/hot-beverages.jpg'}" alt="${it.name}" class="dish-thumbnail" onerror="this.src='/static/images/menu/hot-beverages.jpg'">
            </td>
            <td>
              <span class="font-semibold text-cream block">${it.name}</span>
              <span class="text-xs text-muted block">${it.description ? it.description.slice(0, 45) + '...' : ''}</span>
            </td>
            <td class="text-xs text-muted">${it.category_name}</td>
            <td class="font-medium text-copper">${formatPrice(it.base_price)}</td>
            <td>
              <span class="veg-indicator ${it.is_veg ? 'veg' : 'non-veg'}" title="${it.is_veg ? 'Veg' : 'Non-veg'}"></span>
              ${it.is_vegan ? '<span class="text-xs text-muted ml-1 font-mono">VG</span>' : ''}
              ${it.is_gluten_free ? '<span class="text-xs text-muted ml-1 font-mono">GF</span>' : ''}
            </td>
            <td>
              <span class="badge ${it.is_available ? 'badge-sage' : 'badge-brick'}">
                ${it.is_available ? 'In Stock' : 'Sold Out'}
              </span>
            </td>
            <td>
              <div class="btn-action-group">
                <button class="btn btn-secondary btn-sm btn-edit-item" data-id="${it.id}">Edit</button>
                <button class="btn btn-ghost btn-sm text-brick btn-del-item" data-id="${it.id}">Delete</button>
              </div>
            </td>
          </tr>
        `
        )
        .join('');

      tbody.querySelectorAll('.btn-edit-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = parseInt(btn.getAttribute('data-id'), 10);
          const item = this.menuItems.find((m) => m.id === id);
          if (item) this.openMenuModal(item);
        });
      });

      tbody.querySelectorAll('.btn-del-item').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (confirm('Are you sure you want to delete this menu item?')) {
            await api.delete(`/api/admin/menu/items/${id}`);
            showToast('Item deleted successfully', { type: 'info' });
            this.loadMenuData();
          }
        });
      });
    } catch (err) {
      showToast(err.message || 'Could not load menu', { type: 'error' });
    }
  }

  async loadTablesData() {
    const grid = document.getElementById('admin-tables-grid');
    if (!grid) return;
    try {
      const res = await api.get('/api/admin/tables');
      const tables = res.tables || [];

      grid.innerHTML = tables
        .map((t) => {
          const isDelivery = t.table_number === 0;
          const title = isDelivery ? 'Home Delivery' : `Table ${t.table_number}`;
          return `
          <div class="card p-4 flex flex-col justify-between">
            <div>
              <div class="flex justify-between items-center mb-2">
                <span class="font-display text-xl text-cream">${title}</span>
                <span class="badge ${isDelivery ? 'badge-copper' : 'badge-sage'}">${isDelivery ? 'Delivery' : 'Active'}</span>
              </div>
              <p class="text-xs text-muted">${t.label || (isDelivery ? 'Online & Doorstep Orders' : 'Dining Area')}</p>
              <p class="text-xs text-muted">${isDelivery ? 'Direct dispatch channel' : `Capacity: ${t.capacity} guests`}</p>
            </div>
            <div class="mt-4 flex gap-2">
              <a href="/api/admin/qr/${t.table_number}" class="btn btn-secondary btn-sm flex-1 text-center" download="${isDelivery ? 'home_delivery' : 'table_' + t.table_number}_qr.png">
                Download QR
              </a>
              <a href="/?table=${t.table_number}" target="_blank" class="btn btn-ghost btn-sm">Preview</a>
            </div>
          </div>
        `;
        })
        .join('');
    } catch (err) {
      showToast(err.message || 'Could not load tables', { type: 'error' });
    }
  }

  async loadCouponsData() {
    const tbody = document.getElementById('admin-coupons-table-body');
    if (!tbody) return;
    try {
      const res = await api.get('/api/admin/coupons');
      const coupons = res.coupons || [];
      this.coupons = coupons;

      tbody.innerHTML = coupons
        .map(
          (c) => `
          <tr>
            <td>
              <span class="font-mono font-bold text-copper block">${c.code}</span>
              <span class="badge badge-amber uppercase text-xs">${c.source}</span>
            </td>
            <td class="text-xs text-muted">${c.description || 'General discount'}</td>
            <td class="font-semibold text-cream">${c.discount_type === 'flat' ? formatPrice(c.discount_value) : `${c.discount_value}% OFF`}</td>
            <td>${formatPrice(c.min_order_amount)}</td>
            <td class="text-xs text-muted">${c.times_used} / ${c.max_uses ? c.max_uses : '∞'}</td>
            <td>
              <span class="badge ${c.is_active ? 'badge-sage' : 'badge-brick'}">
                ${c.is_active ? 'Active' : 'Disabled'}
              </span>
            </td>
            <td>
              <div class="btn-action-group">
                <button class="btn btn-secondary btn-sm btn-edit-coupon" data-id="${c.id}">Edit</button>
                <button class="btn btn-ghost btn-sm text-brick btn-del-coupon" data-id="${c.id}">Delete</button>
              </div>
            </td>
          </tr>
        `
        )
        .join('');

      tbody.querySelectorAll('.btn-edit-coupon').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = parseInt(btn.getAttribute('data-id'), 10);
          const coupon = this.coupons.find((cp) => cp.id === id);
          if (coupon) this.openCouponModal(coupon);
        });
      });

      tbody.querySelectorAll('.btn-del-coupon').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (confirm('Are you sure you want to delete this coupon?')) {
            await api.delete(`/api/admin/coupons/${id}`);
            showToast('Coupon deleted successfully', { type: 'info' });
            this.loadCouponsData();
          }
        });
      });
    } catch (err) {
      showToast(err.message || 'Could not load coupons', { type: 'error' });
    }
  }
}

// Instantiate
document.addEventListener('DOMContentLoaded', () => {
  window.adminApp = new AdminApp();
});

export { AdminApp };

