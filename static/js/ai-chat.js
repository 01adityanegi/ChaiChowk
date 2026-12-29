/**
 * ChaiChowk – AI Culinary Assistant Chat Sheet
 *
 * Implements:
 *   - Multi-turn conversational food & beverage recommendations
 *   - Cart-aware pairing suggestions
 *   - Quick-prompt & dynamic follow-up chips
 *   - Recommendation cards with dietary badges & 1-tap "Add" / "Add All Combo"
 *   - Loading state and Clear Chat support
 */

import { api, formatPrice, getDeviceUUID, getTableNumber, showToast } from './api.js';

class AIChatApp {
  constructor() {
    this.tableNumber = getTableNumber();
    this.deviceUUID = getDeviceUUID();
    this.isQuerying = false;
    this.history = [];

    this.initElements();
    this.bindEvents();
  }

  initElements() {
    this.chatBtn = document.getElementById('ai-chat-btn');
    this.chatSheet = document.getElementById('ai-chat-sheet');
    this.closeBtn = document.getElementById('ai-chat-close-btn');
    this.clearBtn = document.getElementById('ai-chat-clear-btn');
    this.messagesLog = document.getElementById('ai-messages-log');
    this.queryInput = document.getElementById('ai-query-input');
    this.sendBtn = document.getElementById('ai-send-btn');
    this.promptChips = document.querySelectorAll('.ai-prompt-chip');

    // Main page AI Spotlight Bar
    this.spotlightInput = document.getElementById('ai-spotlight-input');
    this.spotlightSubmit = document.getElementById('ai-spotlight-submit');
    this.spotlightPills = document.querySelectorAll('.ai-quick-pill');
  }

  bindEvents() {
    this.chatBtn?.addEventListener('click', () => this.openSheet());
    this.closeBtn?.addEventListener('click', () => this.closeSheet());
    this.clearBtn?.addEventListener('click', () => this.clearChat());

    this.chatSheet?.addEventListener('click', (e) => {
      if (e.target === this.chatSheet) this.closeSheet();
    });

    this.sendBtn?.addEventListener('click', () => this.handleSend());
    this.queryInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.handleSend();
    });

    this.promptChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const query = chip.getAttribute('data-query');
        if (query) {
          if (this.queryInput) this.queryInput.value = query;
          this.handleSend();
        }
      });
    });

    // Spotlight Bar bindings
    this.spotlightSubmit?.addEventListener('click', () => {
      const q = this.spotlightInput?.value?.trim();
      this.openSheet();
      if (q && this.queryInput) {
        this.queryInput.value = q;
        this.handleSend();
      }
    });

    this.spotlightInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const q = this.spotlightInput?.value?.trim();
        if (q) {
          this.openSheet();
          if (this.queryInput) this.queryInput.value = q;
          this.handleSend();
        }
      }
    });

    this.spotlightPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const q = pill.getAttribute('data-query');
        if (q) {
          this.openSheet();
          if (this.queryInput) this.queryInput.value = q;
          this.handleSend();
        }
      });
    });
  }

  openSheet() {
    if (this.chatSheet) {
      this.chatSheet.hidden = false;
      this.queryInput?.focus();
    }
  }

  closeSheet() {
    if (this.chatSheet) this.chatSheet.hidden = true;
  }

  clearChat() {
    this.history = [];
    if (this.messagesLog) {
      this.messagesLog.innerHTML = `
        <div class="ai-msg bot-msg">
          <div class="ai-bubble">
            Namaste! What are you craving today? Tell me your taste, budget, or dietary needs and I will curate the perfect cafe recommendation.
          </div>
        </div>
      `;
    }
  }

  getCartSnapshot() {
    const cart = window.cartApp?.cartData?.items || window.cartApp?.cart || window.cartApp?.items || [];
    if (!Array.isArray(cart)) return [];
    return cart.map((c) => ({
      id: c.item_id || c.id,
      name: c.name || c.item_name || '',
      qty: c.qty || c.quantity || 1,
    })).filter((c) => c.id);
  }

  async handleSend() {
    if (this.isQuerying) return;
    const query = (this.queryInput?.value || '').trim();
    if (!query) return;

    this.appendUserMessage(query);
    if (this.queryInput) this.queryInput.value = '';

    const skeletonEl = this.appendLoadingSkeleton();
    this.isQuerying = true;
    if (this.sendBtn) this.sendBtn.disabled = true;

    try {
      const res = await api.post('/api/ai/suggest', {
        query,
        table_number: this.tableNumber,
        device_uuid: this.deviceUUID,
        history: this.history.slice(-6),
        cart_items: this.getCartSnapshot(),
      });

      skeletonEl.remove();
      const reply = res.reply || 'Here are my picks for you:';
      const suggestions = res.suggestions || [];
      const followUpChips = res.follow_up_chips || [];

      this.history.push({ role: 'user', content: query });
      this.history.push({ role: 'assistant', content: reply });

      this.appendBotResponse(reply, suggestions, followUpChips);
    } catch (err) {
      skeletonEl.remove();
      this.appendBotResponse(
        err.message || 'I am having trouble accessing the kitchen suggestions right now. Please browse the menu or try again.',
        [],
        []
      );
    } finally {
      this.isQuerying = false;
      if (this.sendBtn) this.sendBtn.disabled = false;
    }
  }

  appendUserMessage(text) {
    if (!this.messagesLog) return;
    const msg = document.createElement('div');
    msg.className = 'ai-msg user-msg';
    msg.innerHTML = `<div class="ai-bubble">${this.escapeHTML(text)}</div>`;
    this.messagesLog.appendChild(msg);
    this.scrollToBottom();
  }

  appendLoadingSkeleton() {
    const el = document.createElement('div');
    el.className = 'ai-msg bot-msg';
    el.innerHTML = `
      <div class="ai-bubble" style="width: 240px;">
        <div class="text-xs text-muted mb-2">Curating from Chai Chowk's kitchen...</div>
        <div class="skeleton" style="height: 12px; width: 85%; margin-bottom: 6px;"></div>
        <div class="skeleton" style="height: 12px; width: 60%;"></div>
      </div>
    `;
    this.messagesLog.appendChild(el);
    this.scrollToBottom();
    return el;
  }

  appendBotResponse(replyText, suggestions, followUpChips = []) {
    if (!this.messagesLog) return;

    const msg = document.createElement('div');
    msg.className = 'ai-msg bot-msg';

    let suggestionsHtml = '';
    const validSugIds = [];

    if (Array.isArray(suggestions) && suggestions.length > 0) {
      suggestionsHtml = suggestions
        .map((sug) => {
          const menuMatch = window.menuApp?.allItems?.find((i) => i.id === sug.item_id);
          const item = menuMatch || (sug.name ? {
            id: sug.item_id,
            name: sug.name,
            base_price: sug.base_price,
            image_url: sug.image_url,
            is_veg: sug.is_veg,
            is_vegan: sug.is_vegan,
            is_gluten_free: sug.is_gluten_free,
          } : null);
          const title = item ? this.escapeHTML(item.name) : `Item #${sug.item_id}`;
          const price = item && (item.effective_price || item.base_price) != null
            ? formatPrice(item.effective_price || item.base_price)
            : '';
          const imgUrl = item?.image_url;
          if (item) validSugIds.push(item.id);

          const badges = [];
          if (item?.is_vegan) badges.push('<span class="badge badge-sage" style="font-size:10px;padding:1px 5px;">Vegan</span>');
          else if (item?.is_veg) badges.push('<span class="badge badge-sage" style="font-size:10px;padding:1px 5px;">Veg</span>');
          if (item?.is_gluten_free) badges.push('<span class="badge" style="font-size:10px;padding:1px 5px;">GF</span>');

          return `
            <div class="ai-suggestion-card" data-id="${sug.item_id}">
              <div class="flex items-center gap-3">
                ${imgUrl ? `<img src="${this.escapeHTML(imgUrl)}" alt="${title}" class="ai-sug-thumb" loading="lazy" onerror="this.remove();">` : ''}
                <div>
                  <div class="flex items-center gap-1 flex-wrap">
                    <span class="font-medium text-sm text-cream">${title}</span>
                    ${badges.join('')}
                  </div>
                  <span class="text-xs text-muted block mb-1">${this.escapeHTML(sug.reason || '')}</span>
                  ${price ? `<span class="font-semibold text-xs text-copper">${price}</span>` : ''}
                </div>
              </div>
              <button class="btn btn-primary btn-sm btn-quick-add" data-id="${sug.item_id}" type="button">
                <svg width="12" height="12"><use href="#icon-plus"/></svg>
                <span>Add</span>
              </button>
            </div>
          `;
        })
        .join('');

      if (validSugIds.length >= 2) {
        suggestionsHtml += `
          <button type="button" class="btn btn-secondary btn-xs btn-full mt-1 btn-add-all-combo" data-ids="${validSugIds.join(',')}">
            Add All ${validSugIds.length} Picks to Cart
          </button>
        `;
      }
    }

    let chipsHtml = '';
    if (Array.isArray(followUpChips) && followUpChips.length > 0) {
      chipsHtml = `
        <div class="flex flex-wrap gap-1 mt-3">
          ${followUpChips.map((c) => `<button type="button" class="chip ai-followup-chip text-xs" data-query="${this.escapeHTML(c)}">${this.escapeHTML(c)}</button>`).join('')}
        </div>
      `;
    }

    msg.innerHTML = `
      <div class="ai-bubble w-full">
        <p>${this.escapeHTML(replyText)}</p>
        ${suggestionsHtml ? `<div class="mt-3 flex flex-col gap-2">${suggestionsHtml}</div>` : ''}
        ${chipsHtml}
      </div>
    `;

    this.messagesLog.appendChild(msg);

    // Attach Add to Cart clicks
    msg.querySelectorAll('.btn-quick-add').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = parseInt(btn.getAttribute('data-id'), 10);
        const sug = suggestions.find((s) => s.item_id === id);
        const item = window.menuApp?.allItems?.find((i) => i.id === id)
          || (sug?.name ? { id, name: sug.name, base_price: sug.base_price, image_url: sug.image_url } : null);
        if (item && window.cartApp) {
          window.cartApp.openCustomization(item);
        }
      });
    });

    // Attach Add All Combo click
    msg.querySelector('.btn-add-all-combo')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const ids = (btn.getAttribute('data-ids') || '').split(',').map((n) => parseInt(n, 10)).filter(Boolean);
      if (!window.cartApp || !ids.length) return;
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = 'Adding picks to cart...';
      let added = 0;
      try {
        for (const id of ids) {
          const sug = suggestions.find((s) => s.item_id === id);
          const item = window.menuApp?.allItems?.find((i) => i.id === id)
            || (sug?.name ? { id, name: sug.name, base_price: sug.base_price } : null);
          if (item && typeof window.cartApp.quickAdd === 'function') {
            await window.cartApp.quickAdd(item, 1);
            added++;
          }
        }
        if (added > 0) {
          showToast(`Added ${added} curated picks to your cart!`, { type: 'success' });
          btn.textContent = `Added ${added} Picks ✓`;
        } else {
          btn.disabled = false;
          btn.textContent = origText;
        }
      } catch (err) {
        showToast(err.message || 'Could not add all items', { type: 'error' });
        btn.disabled = false;
        btn.textContent = origText;
      }
    });

    // Attach follow-up chip clicks
    msg.querySelectorAll('.ai-followup-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const q = chip.getAttribute('data-query');
        if (q && this.queryInput) {
          this.queryInput.value = q;
          this.handleSend();
        }
      });
    });

    this.scrollToBottom();
  }

  scrollToBottom() {
    if (this.messagesLog) {
      this.messagesLog.scrollTop = this.messagesLog.scrollHeight;
    }
  }

  escapeHTML(str) {
    return String(str).replace(/[&<>'"]/g,
      (tag) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
    );
  }
}

// Safe instantiation (handles cases where DOM is already ready)
function initAIChat() {
  if (!window.aiChatApp) {
    window.aiChatApp = new AIChatApp();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAIChat);
} else {
  initAIChat();
}

export { AIChatApp };
