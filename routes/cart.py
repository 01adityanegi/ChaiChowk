"""
Chai Chowk – Cart Routes (Authoritative Session-Bound)
Enforces:
- Derives session_id authoritatively from X-Session-Token
- Never allows cross-session cart access or leakage
- Real-time cart calculations and coupon verification
"""
from __future__ import annotations

import json
from flask import Blueprint, jsonify, request

from db.connection import execute, execute_one, execute_insert
from services.session_service import validate_session

bp = Blueprint("cart", __name__)


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


def _get_or_create_cart(session_id: int) -> dict:
    cart = execute_one(
        "SELECT * FROM carts WHERE session_id = %s ORDER BY id DESC LIMIT 1",
        (session_id,),
    )
    if not cart:
        cid = execute_insert(
            "INSERT INTO carts (session_id, discount_amount) VALUES (%s, 0.00)",
            (session_id,),
        )
        cart = execute_one("SELECT * FROM carts WHERE id = %s", (cid,))
    return cart


def _cart_response(cart_id: int, coupon_code: str = None, discount_amount: float = 0.0) -> dict:
    items = execute(
        """
        SELECT ci.id, ci.item_id, mi.name AS item_name, mi.image_url,
               ci.quantity, ci.modifiers, ci.special_note,
               ci.unit_price, ci.added_by,
               ci.unit_price * ci.quantity AS line_total
        FROM cart_items ci
        JOIN menu_items mi ON mi.id = ci.item_id
        WHERE ci.cart_id = %s
        ORDER BY ci.added_at ASC
        """,
        (cart_id,),
    )
    for it in items:
        it["unit_price"] = float(it["unit_price"])
        it["line_total"] = float(it["line_total"])
        if isinstance(it.get("modifiers"), str):
            try:
                it["modifiers"] = json.loads(it["modifiers"])
            except Exception:
                it["modifiers"] = []

    subtotal = sum(i["line_total"] for i in items)
    discount = float(discount_amount or 0.0)
    tax = round(max(0.0, subtotal - discount) * 0.05, 2)
    grand_total = round(max(0.0, subtotal - discount) + tax, 2)

    return {
        "cart_id": cart_id,
        "items": items,
        "subtotal": round(subtotal, 2),
        "discount": round(discount, 2),
        "tax": round(tax, 2),
        "grand_total": round(grand_total, 2),
        "coupon_code": coupon_code,
    }


@bp.route("/cart")
def get_cart():
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    cart = _get_or_create_cart(session_data["id"])
    return jsonify(_cart_response(cart["id"], cart.get("coupon_code"), cart.get("discount_amount") or 0.0))


@bp.route("/cart/items", methods=["POST"])
def add_to_cart():
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    data = request.get_json(silent=True) or {}
    item_id = data.get("item_id")
    quantity = max(1, int(data.get("quantity", 1)))
    modifiers = data.get("modifiers", [])
    special_note = (data.get("special_note") or "").strip()[:255]
    device_id = session_data.get("host_device_id") or "Guest"

    if not item_id:
        return _error("item_id required", "MISSING_PARAM", 400)

    menu_item = execute_one(
        """SELECT mi.*,
                  CASE
                      WHEN mi.happy_hour_price IS NOT NULL
                       AND CURTIME() BETWEEN mi.happy_hour_start AND mi.happy_hour_end
                      THEN mi.happy_hour_price
                      ELSE mi.base_price
                  END AS effective_price
           FROM menu_items mi
           WHERE mi.id = %s AND mi.is_available = TRUE""",
        (item_id,),
    )
    if not menu_item:
        return _error("Item is unavailable or not found", "ITEM_UNAVAILABLE", 404)

    unit_price = float(menu_item["effective_price"])

    # Calculate modifier delta
    if modifiers and isinstance(modifiers, list):
        for mod in modifiers:
            price_delta = float(mod.get("price_delta") or 0.0)
            unit_price += price_delta

    cart = _get_or_create_cart(session_data["id"])
    modifiers_json = json.dumps(modifiers)

    execute_insert(
        """INSERT INTO cart_items
           (cart_id, item_id, quantity, modifiers, special_note, unit_price, added_by, added_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())""",
        (cart["id"], item_id, quantity, modifiers_json, special_note, unit_price, device_id),
    )

    return jsonify(message="Item added to cart", cart=_cart_response(cart["id"], cart.get("coupon_code"), cart.get("discount_amount") or 0.0)), 201


@bp.route("/cart/items/<int:line_item_id>", methods=["PUT"])
def update_cart_item(line_item_id: int):
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    cart = _get_or_create_cart(session_data["id"])

    # Ensure item belongs strictly to this session's cart
    item = execute_one(
        "SELECT * FROM cart_items WHERE id = %s AND cart_id = %s",
        (line_item_id, cart["id"]),
    )
    if not item:
        return _error("Not found", "NOT_FOUND", 404)

    data = request.get_json(silent=True) or {}
    new_qty = data.get("quantity")
    if new_qty is not None:
        new_qty = int(new_qty)
        if new_qty <= 0:
            execute("DELETE FROM cart_items WHERE id = %s", (line_item_id,), commit=True)
        else:
            execute("UPDATE cart_items SET quantity = %s WHERE id = %s", (new_qty, line_item_id), commit=True)

    return jsonify(message="Cart updated", cart=_cart_response(cart["id"], cart.get("coupon_code"), cart.get("discount_amount") or 0.0))


@bp.route("/cart/items/<int:line_item_id>", methods=["DELETE"])
def remove_cart_item(line_item_id: int):
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    cart = _get_or_create_cart(session_data["id"])

    # Ensure item belongs strictly to this session's cart
    item = execute_one(
        "SELECT * FROM cart_items WHERE id = %s AND cart_id = %s",
        (line_item_id, cart["id"]),
    )
    if not item:
        return _error("Not found", "NOT_FOUND", 404)

    execute("DELETE FROM cart_items WHERE id = %s", (line_item_id,), commit=True)
    return jsonify(message="Item removed", cart=_cart_response(cart["id"], cart.get("coupon_code"), cart.get("discount_amount") or 0.0))


@bp.route("/cart", methods=["DELETE"])
def clear_cart():
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    cart = _get_or_create_cart(session_data["id"])
    execute("DELETE FROM cart_items WHERE cart_id = %s", (cart["id"],), commit=True)
    execute("UPDATE carts SET coupon_code = NULL, discount_amount = 0.00 WHERE id = %s", (cart["id"],), commit=True)
    return jsonify(message="Cart cleared", cart=_cart_response(cart["id"]))


@bp.route("/cart/apply-coupon", methods=["POST"])
def apply_cart_coupon():
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    data = request.get_json(silent=True) or {}
    code = (data.get("coupon_code") or "").strip().upper()
    if not code:
        return _error("Coupon code required", "MISSING_PARAM", 400)

    cart = _get_or_create_cart(session_data["id"])
    resp = _cart_response(cart["id"])
    subtotal = resp["subtotal"]

    if subtotal <= 0:
        return _error("Cart is empty", "EMPTY_CART", 400)

    cp = execute_one(
        """SELECT * FROM coupons
           WHERE code = %s AND is_active = TRUE
             AND (valid_until IS NULL OR valid_until > NOW())
             AND (max_uses IS NULL OR times_used < max_uses)
             AND min_order_amount <= %s""",
        (code, subtotal),
    )
    if not cp:
        return _error("Invalid, expired, or inapplicable coupon code", "INVALID_COUPON", 400)

    if cp["discount_type"] == "flat":
        discount = min(float(cp["discount_value"]), subtotal)
    else:
        discount = round(subtotal * float(cp["discount_value"]) / 100, 2)

    execute(
        "UPDATE carts SET coupon_code = %s, discount_amount = %s WHERE id = %s",
        (code, discount, cart["id"]),
        commit=True,
    )

    return jsonify(
        message=f"Coupon {code} applied successfully!",
        cart=_cart_response(cart["id"], code, discount),
    )


@bp.route("/loyalty", methods=["GET"])
def get_loyalty():
    """Return review coupon stamps and unlocked Free Coffee rewards for this device."""
    from services import loyalty_service
    from services.session_service import get_device_id_from_request

    device_id = get_device_id_from_request()
    if not device_id:
        session_data, err = validate_session()
        if err:
            return jsonify(err), err.get("status", 401)
        device_id = session_data.get("host_device_id") or "Guest"

    return jsonify(loyalty=loyalty_service.get_loyalty_status(device_id))


@bp.route("/loyalty/claim-free-coffee", methods=["POST"])
def claim_free_coffee():
    """Add a signature coffee to the cart and apply an unlocked FREECOFFEE coupon."""
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    from services import loyalty_service
    from services.session_service import get_device_id_from_request

    device_id = get_device_id_from_request() or session_data.get("host_device_id") or "Guest"
    status = loyalty_service.get_loyalty_status(device_id)
    free_coupons = status.get("free_coffee_coupons") or []
    if not free_coupons:
        return _error(
            "You need 6 review coupons to unlock a Free Coffee.",
            "NO_FREE_COFFEE",
            400,
        )

    coupon_code = free_coupons[0]["code"]
    data = request.get_json(silent=True) or {}
    coffee_id = int(data.get("item_id") or loyalty_service.DEFAULT_FREE_COFFEE_ITEM_ID)
    coffee = execute_one(
        "SELECT id, name, base_price FROM menu_items WHERE id = %s AND is_available = TRUE",
        (coffee_id,),
    )
    if not coffee:
        coffee = execute_one(
            "SELECT id, name, base_price FROM menu_items WHERE is_available = TRUE AND category_id IN (1, 2) LIMIT 1"
        )
    if not coffee:
        return _error("No coffee item currently available", "NO_ITEM", 404)

    cart = _get_or_create_cart(session_data["id"])
    price = float(coffee["base_price"])
    execute_insert(
        """
        INSERT INTO cart_items (cart_id, item_id, quantity, modifiers, special_note, unit_price, added_by)
        VALUES (%s, %s, 1, '[]', 'Free Coffee Loyalty Reward', %s, %s)
        """,
        (cart["id"], coffee["id"], price, device_id),
    )

    resp = _cart_response(cart["id"])
    discount = min(price, float(resp["subtotal"]))
    execute(
        "UPDATE carts SET coupon_code = %s, discount_amount = %s WHERE id = %s",
        (coupon_code, discount, cart["id"]),
        commit=True,
    )

    return jsonify(
        message=f"Free {coffee['name']} added with coupon {coupon_code}!",
        cart=_cart_response(cart["id"], coupon_code, discount),
        loyalty=loyalty_service.get_loyalty_status(device_id),
    )
