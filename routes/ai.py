"""
Chai Chowk – AI Culinary Assistant Routes
POST /api/ai/suggest

Accepts:
  {
    "query": "Something spicy under 200",
    "table_number": 4,
    "device_uuid": "...",
    "chat_history": [{"role": "user"|"assistant", "content": "..."}]
  }

Returns:
  {
    "reply": "...",
    "follow_ups": ["...", "..."],
    "suggestions": [{"item_id": N, "reason": "..."}],
    "source": "ai" | "fallback"
  }
"""
from __future__ import annotations

import logging
import os
from flask import Blueprint, jsonify, request, current_app

from db.connection import execute
from services.ai_service import get_suggestions

logger = logging.getLogger("chaichowk.ai.route")
bp = Blueprint("ai", __name__)

_rate_store: dict[str, list[float]] = {}


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


def _check_rate_limit(device_uuid: str, max_per_minute: int) -> bool:
    import time
    now = time.time()
    window = 60.0
    history = _rate_store.get(device_uuid, [])
    history = [t for t in history if now - t < window]
    if len(history) >= max_per_minute:
        _rate_store[device_uuid] = history
        return False
    history.append(now)
    _rate_store[device_uuid] = history
    return True


@bp.route("/ai/suggest", methods=["POST"])
def ai_suggest():
    data = request.get_json(silent=True) or {}
    query = (data.get("query") or "").strip()
    table_num = data.get("table_number")
    device_uuid = data.get("device_uuid", "anonymous")
    chat_history = data.get("chat_history") or []

    if not query:
        return _error("query is required", "MISSING_PARAM")
    if len(query) > 300:
        return _error("query too long (max 300 chars)", "QUERY_TOO_LONG")

    max_rpm = current_app.config.get("AI_RATE_LIMIT_PER_MINUTE", 15)
    if not _check_rate_limit(device_uuid, max_rpm):
        return _error("Too many AI requests. Please wait a moment.", "RATE_LIMITED", 429)

    # Fetch currently available menu items joined with category information
    menu_items = execute(
        """SELECT mi.id, mi.name, mi.description, mi.base_price, mi.is_veg, mi.is_vegan,
                  mi.is_gluten_free, mi.is_nut_free, mi.spice_level, mi.allergens, mi.tags,
                  mi.sort_order, mi.category_id, c.name AS category_name, c.slug AS category_slug
           FROM menu_items mi
           JOIN categories c ON c.id = mi.category_id
           WHERE mi.is_available = TRUE
           ORDER BY c.sort_order, mi.sort_order"""
    )
    for it in menu_items:
        it["base_price"] = float(it["base_price"])

    if not menu_items:
        return jsonify(
            reply="Our kitchen menu is currently unavailable. Please check back shortly.",
            follow_ups=[],
            suggestions=[],
            source="fallback",
        )

    # Model resolution: read dynamically from ANTHROPIC_MODEL environment variable
    model_name = os.environ.get(
        "ANTHROPIC_MODEL",
        current_app.config.get("ANTHROPIC_MODEL", "claude-3-haiku-20240307")
    )
    api_key = os.environ.get(
        "ANTHROPIC_API_KEY",
        current_app.config.get("ANTHROPIC_API_KEY", "")
    )

    result = get_suggestions(
        query=query,
        menu_items=menu_items,
        chat_history=chat_history if isinstance(chat_history, list) else [],
        api_key=api_key,
        model=model_name,
    )

    logger.info(f"[AI] Served query '{query[:30]}' from source='{result.get('source', 'fallback')}' with {len(result.get('suggestions', []))} suggestions.")
    return jsonify(result)
