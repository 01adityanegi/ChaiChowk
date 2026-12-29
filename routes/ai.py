"""
AI suggestion route
POST /api/ai/suggest

Accepts: { "query": "...", "table_number": N, "device_uuid": "..." }
Returns: { "reply": "...", "suggestions": [{"item_id": N, "reason": "..."}] }

The Anthropic API key never leaves the backend.
"""
from flask import Blueprint, jsonify, request, current_app
from db.connection import execute
from services.ai_service import get_suggestions

bp = Blueprint("ai", __name__)

# In-memory rate-limit store (device_uuid -> [timestamps])
_rate_store: dict[str, list[float]] = {}


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


def _check_rate_limit(device_uuid: str, max_per_minute: int) -> bool:
    """Return True if the device is within the rate limit."""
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
    data        = request.get_json(silent=True) or {}
    query       = (data.get("query") or "").strip()
    table_num   = data.get("table_number")
    device_uuid = data.get("device_uuid", "anonymous")
    history     = data.get("history") if isinstance(data.get("history"), list) else []
    cart_items  = data.get("cart_items") if isinstance(data.get("cart_items"), list) else []

    if not query:
        return _error("query is required", "MISSING_PARAM")
    if len(query) > 300:
        return _error("query too long (max 300 chars)", "QUERY_TOO_LONG")

    max_rpm = current_app.config.get("AI_RATE_LIMIT_PER_MINUTE", 10)
    if not _check_rate_limit(device_uuid, max_rpm):
        return _error("Too many AI requests. Please wait a moment.", "RATE_LIMITED"), 429

    # Fetch only currently available menu items with category metadata for the AI context
    menu_items = execute(
        """SELECT m.id, m.name, m.description, m.base_price, m.image_url,
                  m.is_veg, m.is_vegan, m.is_gluten_free, m.is_nut_free,
                  m.spice_level, m.allergens, m.tags,
                  c.slug AS category_slug, c.name AS category_name
           FROM menu_items m
           LEFT JOIN categories c ON c.id = m.category_id
           WHERE m.is_available = TRUE
           ORDER BY m.sort_order""",
    )
    for it in menu_items:
        it["base_price"] = float(it["base_price"])

    if not menu_items:
        return jsonify(
            reply="Our menu is currently unavailable. Please check back soon.",
            suggestions=[],
            follow_up_chips=[],
        )

    result = get_suggestions(
        query=query,
        menu_items=menu_items,
        api_key=current_app.config.get("ANTHROPIC_API_KEY", ""),
        model=current_app.config.get("ANTHROPIC_MODEL", "claude-3-haiku-20240307"),
        history=history[-6:],
        cart_items=cart_items[:10],
    )
    return jsonify(result)

