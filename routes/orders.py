"""
Chai Chowk – Orders & Settlement Routes (Authoritative Session-Bound)
Enforces:
- Session-token derivation (X-Session-Token): no cross-table order leakage
- Unit cost snapshotting into order_items at order creation
- 404 response on any foreign session order ID lookups (prevents ID sniffing)
- Payment recording (payments table) and session closure -> needs_cleaning
"""
from __future__ import annotations

import json
from flask import Blueprint, jsonify, request

from db.connection import execute, execute_one, execute_insert
from services.session_service import close_session, log_audit, validate_session

bp = Blueprint("orders", __name__)


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


def _serialize_order(order: dict) -> dict:
    for key in (
        "subtotal", "tax_amount", "discount_amount", "total_amount",
        "delivery_fee", "packaging_fee", "surge_fee", "tip_amount",
        "refund_amount", "delivery_lat", "delivery_lng",
    ):
        if order.get(key) is not None:
            order[key] = float(order[key])
    return order


@bp.route("/orders", methods=["POST"])
def place_order():
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    session_id = session_data["id"]
    table_id = session_data["table_id"]
    table_number = session_data.get("table_number", 0)

    data = request.get_json(silent=True) or {}
    order_type = data.get("order_type") or ("delivery" if table_number == 0 else "dine_in")
    pack_for_home = bool(data.get("pack_for_home"))
    if pack_for_home or order_type == "takeaway":
        order_type = "takeaway"

    from services.auth_service import get_current_customer
    current_cust = get_current_customer()
    customer_id = current_cust["id"] if current_cust else None

    customer_name = (data.get("customer_name") or "").strip() or (current_cust.get("name") if current_cust else None)
    customer_phone = (data.get("customer_phone") or "").strip() or (current_cust.get("phone") if current_cust else None)
    delivery_address = (data.get("delivery_address") or "").strip() or None
    delivery_lat = data.get("delivery_lat")
    delivery_lng = data.get("delivery_lng")
    delivery_instructions = (data.get("delivery_instructions") or "").strip() or None
    contactless_delivery = 1 if data.get("contactless_delivery") else 0

    kitchen_note = (data.get("kitchen_note") or "").strip()
    if order_type == "takeaway" and "[PACK FOR HOME]" not in kitchen_note:
        kitchen_note = f"[PACK FOR HOME / TAKEAWAY] {kitchen_note}".strip()

    if order_type == "delivery":
        if not customer_name:
            customer_name = "Guest"
        if not delivery_address:
            return _error("Delivery address is required for home delivery", "ADDRESS_REQUIRED", 400)
        if not customer_phone:
            return _error("Contact phone number is required for delivery", "PHONE_REQUIRED", 400)

    cart = execute_one(
        "SELECT * FROM carts WHERE session_id = %s ORDER BY id DESC LIMIT 1",
        (session_id,),
    )
    if not cart:
        return _error("Cart is empty", "EMPTY_CART", 400)

    items = execute(
        """
        SELECT ci.id AS cart_item_id, ci.item_id, mi.name AS item_name,
               ci.quantity, ci.modifiers, ci.special_note, ci.unit_price,
               COALESCE(mi.cost_price, ROUND(ci.unit_price * 0.38, 2)) AS unit_cost,
               mi.allergens
        FROM cart_items ci
        JOIN menu_items mi ON mi.id = ci.item_id
        WHERE ci.cart_id = %s
        """,
        (cart["id"],),
    )
    if not items:
        return _error("Cart is empty", "EMPTY_CART", 400)

    # Subtotal calculation
    subtotal = sum(float(i["unit_price"]) * i["quantity"] for i in items)
    discount = float(cart.get("discount_amount") or 0.0)
    coupon_code = cart.get("coupon_code")

    # If coupon was set, verify & update usage count
    if coupon_code:
        execute(
            "UPDATE coupons SET times_used = times_used + 1 WHERE code = %s",
            (coupon_code,),
            commit=True,
        )
        execute(
            "UPDATE review_coupons SET is_redeemed = TRUE WHERE code = %s",
            (coupon_code,),
            commit=True,
        )

    tax = round(max(0.0, subtotal - discount) * 0.05, 2)
    total = round(max(0.0, subtotal - discount) + tax, 2)

    payment_method = (data.get("payment_method") or "upi").lower()
    if payment_method not in ("upi", "card", "cash", "gift"):
        payment_method = "upi"

    payment_status = "paid" if payment_method in ("upi", "card") else "unpaid"

    order_id = execute_insert(
        """INSERT INTO orders
           (session_id, customer_id, table_id, order_type, customer_name, customer_phone,
            delivery_address, delivery_lat, delivery_lng, delivery_instructions, contactless_delivery,
            subtotal, tax_amount, discount_amount, total_amount,
            coupon_code, kitchen_note, status, payment_method, payment_status, placed_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'pending', %s, %s, NOW())""",
        (session_id, customer_id, table_id, order_type, customer_name, customer_phone,
         delivery_address, delivery_lat, delivery_lng, delivery_instructions, contactless_delivery,
         subtotal, tax, discount, total, coupon_code, kitchen_note or None, payment_method, payment_status),
    )

    if payment_status == "paid":
        txn_prefix = "UPI" if payment_method == "upi" else "CARD"
        execute_insert(
            """INSERT INTO payments
               (session_id, order_id, amount, payment_method, status, transaction_id, created_at)
               VALUES (%s, %s, %s, %s, 'captured', %s, NOW())""",
            (session_id, order_id, total, payment_method, f"TXN-{txn_prefix}-{order_id}-{int(total)}"),
        )

    # Copy cart items -> order items with cost price snapshot
    for it in items:
        line_total = round(float(it["unit_price"]) * it["quantity"], 2)
        mods_str = it["modifiers"] if isinstance(it["modifiers"], str) else json.dumps(it["modifiers"] or [])
        execute_insert(
            """INSERT INTO order_items
               (order_id, item_id, item_name, quantity, modifiers,
                special_note, unit_price, unit_cost, line_total, allergen_flags)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (
                order_id, it["item_id"], it["item_name"],
                it["quantity"], mods_str,
                it["special_note"], float(it["unit_price"]), float(it["unit_cost"]),
                line_total, it["allergens"],
            ),
        )

    # Clear active cart
    execute("DELETE FROM cart_items WHERE cart_id = %s", (cart["id"],), commit=True)
    execute("UPDATE carts SET coupon_code = NULL, discount_amount = 0.00 WHERE id = %s", (cart["id"],), commit=True)

    order = execute_one("SELECT * FROM orders WHERE id = %s", (order_id,))
    log_audit(
        actor_type="customer",
        actor_id=session_data.get("host_device_id"),
        action="order_placed",
        target_type="order",
        target_id=str(order_id),
        details={"total": total, "table_number": session_data["table_number"]},
    )
    return jsonify(order=_serialize_order(order)), 201


@bp.route("/orders/<int:order_id>")
def get_order(order_id: int):
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    # Strictly filter by session_id; return 404 if order belongs to another session
    order = execute_one(
        "SELECT * FROM orders WHERE id = %s AND session_id = %s",
        (order_id, session_data["id"]),
    )
    if not order:
        return _error("Not found", "NOT_FOUND", 404)

    items = execute(
        "SELECT * FROM order_items WHERE order_id = %s ORDER BY id",
        (order_id,),
    )
    for it in items:
        it["unit_price"] = float(it["unit_price"])
        it["unit_cost"] = float(it.get("unit_cost") or 0.0)
        it["line_total"] = float(it["line_total"])

    order = _serialize_order(order)
    order["items"] = items
    return jsonify(order=order)


@bp.route("/table/<int:table_num>/orders")
def table_orders(table_num: int):
    """Return all orders strictly for the caller's authorized session."""
    session_data, err = validate_session(required_table_number=table_num)
    if err:
        return jsonify(err), err.get("status", 401)

    orders = execute(
        "SELECT * FROM orders WHERE session_id = %s ORDER BY placed_at DESC",
        (session_data["id"],),
    )
    result = []
    for o in orders:
        o = _serialize_order(o)
        o["items"] = execute(
            "SELECT * FROM order_items WHERE order_id = %s ORDER BY id",
            (o["id"],),
        )
        for it in o["items"]:
            it["unit_price"] = float(it["unit_price"])
            it["unit_cost"] = float(it.get("unit_cost") or 0.0)
            it["line_total"] = float(it["line_total"])
        result.append(o)

    return jsonify(orders=result)


@bp.route("/orders/latest-status")
def latest_order_status():
    """Return the latest order's payment and preparation status for QR polling."""
    session_data, err = validate_session()
    if err:
        return jsonify(payment_status="pending", status="pending"), 200

    order = execute_one(
        "SELECT * FROM orders WHERE session_id = %s ORDER BY id DESC LIMIT 1",
        (session_data["id"],),
    )
    if not order:
        return jsonify(payment_status="pending", status="pending"), 200

    order = _serialize_order(order)
    return jsonify(
        payment_status=order.get("payment_status", "pending"),
        status=order.get("status", "pending"),
        order=order,
    )


@bp.route("/table/<int:table_num>/history")
def table_history(table_num: int):
    """Return order history strictly for caller's active session."""
    session_data, err = validate_session(required_table_number=table_num)
    if err:
        return jsonify(err), err.get("status", 401)

    orders = execute(
        "SELECT * FROM orders WHERE session_id = %s ORDER BY placed_at DESC",
        (session_data["id"],),
    )
    result = []
    for o in orders:
        o = _serialize_order(o)
        items = execute(
            """SELECT oi.*, mi.image_url, mi.is_veg,
                      r.score AS user_rating_score
               FROM order_items oi
               JOIN menu_items mi ON mi.id = oi.item_id
               LEFT JOIN ratings r ON r.order_item_id = oi.id
               WHERE oi.order_id = %s
               ORDER BY oi.id ASC""",
            (o["id"],),
        )
        for it in items:
            it["unit_price"] = float(it["unit_price"])
            it["unit_cost"] = float(it.get("unit_cost") or 0.0)
            it["line_total"] = float(it["line_total"])
            if isinstance(it.get("modifiers"), str):
                try:
                    it["modifiers"] = json.loads(it["modifiers"])
                except Exception:
                    it["modifiers"] = []
        o["items"] = items
        result.append(o)

    return jsonify(orders=result)


@bp.route("/orders/<int:order_id>/pay", methods=["POST"])
def pay_order(order_id: int):
    """
    Settle payment for an order.
    When all orders in the sitting are paid, the sitting is closed and table marked needs_cleaning.
    """
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    order = execute_one(
        "SELECT * FROM orders WHERE id = %s AND session_id = %s",
        (order_id, session_data["id"]),
    )
    if not order:
        return _error("Not found", "NOT_FOUND", 404)

    data = request.get_json(silent=True) or {}
    method = data.get("payment_method") or "upi"
    if method not in ("upi", "cash", "card", "gift", "other"):
        method = "upi"

    total_amount = float(order["total_amount"])

    # Update order payment status
    execute(
        "UPDATE orders SET payment_status = 'paid', payment_method = %s WHERE id = %s",
        (method, order_id),
        commit=True,
    )

    # Insert payment record
    execute_insert(
        """INSERT INTO payments
           (session_id, order_id, amount, payment_method, status, transaction_id, created_at)
           VALUES (%s, %s, %s, %s, 'captured', %s, NOW())""",
        (session_data["id"], order_id, total_amount, method, f"TXN-{order_id}-{int(total_amount)}"),
    )

    # Check if all orders in session are paid
    unpaid = execute_one(
        "SELECT COUNT(*) AS c FROM orders WHERE session_id = %s AND payment_status = 'unpaid' AND status != 'cancelled'",
        (session_data["id"],),
    )

    all_paid = (unpaid["c"] == 0)
    if all_paid:
        close_session(session_data["id"], actor_type="customer", actor_id="bill_settlement")

    return jsonify(
        message="Payment recorded successfully",
        order_id=order_id,
        all_paid=all_paid,
        next_table_status="needs_cleaning" if all_paid else "occupied",
    )


@bp.route("/table/<int:table_num>/pay-bill", methods=["POST"])
def pay_table_bill(table_num: int):
    """
    Settle all unpaid orders for the active table sitting.
    Accepts: { payment_method: 'upi' | 'card' | 'cash', tip: float }
    """
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    data = request.get_json(silent=True) or {}
    method = (data.get("payment_method") or "upi").lower()
    if method not in ("upi", "card", "cash"):
        method = "upi"

    tip = max(0.0, float(data.get("tip") or 0.0))

    unpaid_orders = execute(
        "SELECT id, total_amount FROM orders WHERE session_id = %s AND payment_status = 'unpaid' AND status != 'cancelled'",
        (session_data["id"],),
    )

    if not unpaid_orders:
        return jsonify(
            success=True,
            message="No unpaid orders found for this table",
            all_paid=True,
            total_settled=0.0,
        )

    total_settled = 0.0
    for ord_row in unpaid_orders:
        ord_id = ord_row["id"]
        amt = float(ord_row["total_amount"])
        total_settled += amt
        execute(
            "UPDATE orders SET payment_status = 'paid', payment_method = %s WHERE id = %s",
            (method, ord_id),
            commit=True,
        )
        txn_id = f"BILL-{method.upper()}-{ord_id}-{int(amt)}"
        execute_insert(
            """INSERT INTO payments
               (session_id, order_id, amount, payment_method, status, transaction_id, created_at)
               VALUES (%s, %s, %s, %s, 'captured', %s, NOW())""",
            (session_data["id"], ord_id, amt, method, txn_id),
        )

    # Close session now that all orders are paid
    close_session(session_data["id"], actor_type="customer", actor_id="bill_settlement")

    return jsonify(
        success=True,
        message=f"Bill settled via {method.upper()}!",
        total_settled=round(total_settled + tip, 2),
        payment_method=method,
        all_paid=True,
        next_table_status="needs_cleaning",
        transaction_id=f"TXN-BILL-{session_data['id']}-{int(total_settled)}",
    )


@bp.route("/orders/<int:order_id>/rate", methods=["POST"])
def rate_order_item(order_id: int):
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    order = execute_one(
        "SELECT * FROM orders WHERE id = %s AND session_id = %s",
        (order_id, session_data["id"]),
    )
    if not order:
        return _error("Not found", "NOT_FOUND", 404)

    from services import loyalty_service

    if order["status"] not in loyalty_service.PROCESSED_ORDER_STATUSES:
        return _error(
            "You can submit a review once your order has been processed.",
            "ORDER_NOT_PROCESSED",
            400,
        )

    data = request.get_json(silent=True) or {}
    order_item_id = data.get("order_item_id")
    score = int(data.get("score", 5))
    comment = (data.get("comment") or "").strip()[:255]
    device_id = (
        request.headers.get("X-Device-UUID")
        or data.get("device_uuid")
        or session_data.get("host_device_id")
        or "Guest"
    )

    if not order_item_id or not (1 <= score <= 5):
        return _error("Valid order_item_id and score (1-5) required", "INVALID_PARAM", 400)

    oi = execute_one(
        "SELECT * FROM order_items WHERE id = %s AND order_id = %s",
        (order_item_id, order_id),
    )
    if not oi:
        return _error("Not found", "NOT_FOUND", 404)

    try:
        reward_result = loyalty_service.record_review_and_reward(
            device_uuid=device_id,
            table_id=session_data["table_id"],
            order_id=order_id,
            order_item_id=int(order_item_id),
            item_id=int(oi["item_id"]),
            score=score,
            comment=comment,
        )
    except ValueError as ex:
        return _error(str(ex), "ALREADY_RATED", 400)

    return jsonify(
        message="Review submitted! You earned 1 coupon.",
        **reward_result,
    )


@bp.route("/orders/<int:order_id>/reorder", methods=["POST"])
def reorder_previous(order_id: int):
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    order = execute_one(
        "SELECT * FROM orders WHERE id = %s AND session_id = %s",
        (order_id, session_data["id"]),
    )
    if not order:
        return _error("Not found", "NOT_FOUND", 404)

    items = execute("SELECT * FROM order_items WHERE order_id = %s", (order_id,))
    if not items:
        return _error("No items found in order", "EMPTY_ORDER", 400)

    cart = execute_one("SELECT * FROM carts WHERE session_id = %s", (session_data["id"],))
    if not cart:
        cid = execute_insert("INSERT INTO carts (session_id) VALUES (%s)", (session_data["id"],))
        cart_id = cid
    else:
        cart_id = cart["id"]

    for it in items:
        execute_insert(
            """INSERT INTO cart_items (cart_id, item_id, quantity, modifiers, special_note, unit_price, added_by, added_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())""",
            (cart_id, it["item_id"], it["quantity"], it["modifiers"], it["special_note"], it["unit_price"], "Re-Order"),
        )

    return jsonify(message=f"Added {len(items)} items to cart from Order #{order_id}")
