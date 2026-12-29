"""
Kitchen Display System routes
GET   /api/kitchen/orders                   – active ticket list (pending+preparing+ready)
PATCH /api/kitchen/orders/<id>/status       – advance order status
GET   /api/kitchen/stock                    – full availability map
PATCH /api/kitchen/items/<id>/stock         – toggle availability / low-stock
GET   /api/kitchen/service-requests         – open service requests
PATCH /api/kitchen/service-requests/<id>    – acknowledge / resolve
GET   /api/kitchen/history                  – last 50 served orders
POST  /api/kitchen/history/<id>/undo        – move served back to ready
"""
from flask import Blueprint, jsonify, request, current_app, session
from db.connection import execute, execute_one
from services.rate_limiter import rate_limit

bp = Blueprint("kitchen", __name__)

VALID_TRANSITIONS = {
    "pending":          "preparing",
    "preparing":        "ready",
    "ready":            "served",
    "out_for_delivery": "served",
}


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


def _require_kitchen_auth():
    """Return None if authenticated via session or valid header, else an error response."""
    # 1. Check session cookie
    if session.get("kitchen_authenticated"):
        return None

    # 2. Check X-Kitchen-Pin header only (NO query string fallback to prevent URL log leakage)
    pin = request.headers.get("X-Kitchen-Pin", "").strip()
    if pin:
        ip = request.headers.get("X-Forwarded-For", request.remote_addr or "127.0.0.1").split(",")[0].strip()
        from services.rate_limiter import check_rate_limit
        allowed, _, retry_after = check_rate_limit(f"kitchen_pin:{ip}", limit=10, window_sec=60)
        if not allowed:
            return _error(f"Too many kitchen PIN attempts. Try again in {retry_after}s.", "RATE_LIMIT_EXCEEDED", 429)

        expected = current_app.config.get("KITCHEN_PIN", "4321")
        if pin == expected:
            session["kitchen_authenticated"] = True
            return None

    return _error("Invalid or missing kitchen PIN", "UNAUTHORIZED", 401)


def _serialize_order(order: dict) -> dict:
    for key in ("subtotal", "tax_amount", "discount_amount", "total_amount"):
        if order.get(key) is not None:
            order[key] = float(order[key])
    return order


@bp.route("/kitchen/orders")
def kitchen_orders():
    err = _require_kitchen_auth()
    if err:
        return err

    orders = execute(
        """
        SELECT o.*, ct.table_number, ct.label AS table_label
        FROM orders o
        JOIN cafe_tables ct ON ct.id = o.table_id
        WHERE o.status IN ('pending','preparing','ready','out_for_delivery')
        ORDER BY o.placed_at ASC
        """
    )
    result = []
    for o in orders:
        o = _serialize_order(o)
        o["items"] = execute(
            "SELECT * FROM order_items WHERE order_id = %s ORDER BY id", (o["id"],)
        )
        for it in o["items"]:
            it["unit_price"] = float(it["unit_price"])
            it["line_total"] = float(it["line_total"])
        result.append(o)

    return jsonify(orders=result)


@bp.route("/kitchen/orders/<int:order_id>/status", methods=["PATCH"])
def advance_order_status(order_id: int):
    err = _require_kitchen_auth()
    if err:
        return err

    order = execute_one(
        "SELECT id, status, order_type FROM orders WHERE id = %s", (order_id,)
    )
    if not order:
        return _error("Order not found", "NOT_FOUND", 404)

    current_status = order["status"]
    is_delivery = order.get("order_type") == "delivery"
    if is_delivery and current_status == "ready":
        next_status = "out_for_delivery"
    elif is_delivery and current_status == "out_for_delivery":
        next_status = "delivered"
    else:
        next_status = VALID_TRANSITIONS.get(current_status)
    if not next_status:
        return _error(
            f"Cannot advance from status '{current_status}'", "INVALID_TRANSITION"
        )

    # Set the relevant timestamp column
    timestamp_col_map = {
        "preparing":        "prepared_at",
        "ready":            "ready_at",
        "out_for_delivery": "ready_at",
        "delivered":        "delivered_at",
        "served":           "served_at",
    }
    ts_col = timestamp_col_map.get(next_status, "served_at")

    execute(
        f"UPDATE orders SET status = %s, {ts_col} = NOW() WHERE id = %s",
        (next_status, order_id),
        commit=True,
    )
    if is_delivery and next_status == "out_for_delivery":
        from services import delivery_service
        delivery_service.ensure_default_riders()
        current_order = execute_one("SELECT rider_id FROM orders WHERE id = %s", (order_id,))
        if current_order and not current_order.get("rider_id"):
            rider = execute_one(
                "SELECT id FROM riders WHERE is_approved = 1 ORDER BY status = 'online' DESC, id ASC LIMIT 1"
            )
            if rider:
                delivery_service.assign_rider_to_order(order_id, rider["id"], dispatch_now=False)
    updated = execute_one("SELECT * FROM orders WHERE id = %s", (order_id,))
    return jsonify(order=_serialize_order(updated))


@bp.route("/kitchen/orders/<int:order_id>/step-back", methods=["PATCH"])
def step_back_order_status(order_id: int):
    err = _require_kitchen_auth()
    if err:
        return err

    order = execute_one("SELECT id, status FROM orders WHERE id = %s", (order_id,))
    if not order:
        return _error("Order not found", "NOT_FOUND", 404)

    prev_map = {
        "preparing": "pending",
        "ready": "preparing",
    }
    prev_status = prev_map.get(order["status"])
    if not prev_status:
        return _error(f"Cannot step back from '{order['status']}'", "INVALID_TRANSITION")

    execute(
        "UPDATE orders SET status = %s WHERE id = %s",
        (prev_status, order_id),
        commit=True,
    )
    updated = execute_one("SELECT * FROM orders WHERE id = %s", (order_id,))
    return jsonify(order=_serialize_order(updated))


@bp.route("/kitchen/orders/<int:order_id>/cancel", methods=["PATCH"])
def cancel_kitchen_order(order_id: int):
    err = _require_kitchen_auth()
    if err:
        return err

    order = execute_one("SELECT id, status FROM orders WHERE id = %s", (order_id,))
    if not order:
        return _error("Order not found", "NOT_FOUND", 404)
    if order["status"] not in ("pending", "preparing", "ready"):
        return _error(f"Cannot cancel order in status '{order['status']}'", "INVALID_TRANSITION")

    execute(
        "UPDATE orders SET status = 'cancelled' WHERE id = %s",
        (order_id,),
        commit=True,
    )
    updated = execute_one("SELECT * FROM orders WHERE id = %s", (order_id,))
    return jsonify(order=_serialize_order(updated))


@bp.route("/kitchen/stock")
def kitchen_stock():
    err = _require_kitchen_auth()
    if err:
        return err

    items = execute(
        """SELECT mi.id, mi.name, mi.is_available, mi.is_low_stock,
                  c.name AS category_name
           FROM menu_items mi
           JOIN categories c ON c.id = mi.category_id
           ORDER BY c.sort_order, mi.sort_order"""
    )
    return jsonify(items=items)


@bp.route("/kitchen/items/<int:item_id>/stock", methods=["PATCH"])
def toggle_stock(item_id: int):
    err = _require_kitchen_auth()
    if err:
        return err

    data      = request.get_json(silent=True) or {}
    available = data.get("is_available")
    low_stock = data.get("is_low_stock")

    item = execute_one("SELECT id FROM menu_items WHERE id = %s", (item_id,))
    if not item:
        return _error("Item not found", "NOT_FOUND", 404)

    updates = []
    args    = []
    if available is not None:
        updates.append("is_available = %s")
        args.append(bool(available))
    if low_stock is not None:
        updates.append("is_low_stock = %s")
        args.append(bool(low_stock))

    if not updates:
        return _error("Provide is_available or is_low_stock", "MISSING_PARAM")

    args.append(item_id)
    execute(
        f"UPDATE menu_items SET {', '.join(updates)} WHERE id = %s",
        tuple(args),
        commit=True,
    )
    updated = execute_one(
        "SELECT id, name, is_available, is_low_stock FROM menu_items WHERE id = %s",
        (item_id,),
    )
    return jsonify(item=updated)


@bp.route("/kitchen/service-requests")
def kitchen_service_requests():
    err = _require_kitchen_auth()
    if err:
        return err

    rows = execute(
        """SELECT sr.*, ct.table_number
           FROM service_requests sr
           JOIN cafe_tables ct ON ct.id = sr.table_id
           WHERE sr.status IN ('open','acknowledged')
           ORDER BY sr.created_at ASC
           LIMIT 50"""
    )
    return jsonify(requests=rows)


@bp.route("/kitchen/service-requests/<int:req_id>", methods=["PATCH"])
def kitchen_update_service_request(req_id: int):
    err = _require_kitchen_auth()
    if err:
        return err

    data   = request.get_json(silent=True) or {}
    action = data.get("action", "acknowledge")

    sr = execute_one("SELECT * FROM service_requests WHERE id = %s", (req_id,))
    if not sr:
        return _error("Request not found", "NOT_FOUND", 404)

    if action == "acknowledge":
        execute(
            "UPDATE service_requests SET status = 'acknowledged', acknowledged_at = NOW() WHERE id = %s",
            (req_id,), commit=True,
        )
    elif action == "resolve":
        execute(
            "UPDATE service_requests SET status = 'resolved', resolved_at = NOW() WHERE id = %s",
            (req_id,), commit=True,
        )
    else:
        return _error("action must be acknowledge or resolve", "INVALID_ACTION")

    updated = execute_one("SELECT * FROM service_requests WHERE id = %s", (req_id,))
    return jsonify(request=updated)


@bp.route("/kitchen/history")
def kitchen_history():
    err = _require_kitchen_auth()
    if err:
        return err

    orders = execute(
        """SELECT o.*, ct.table_number
           FROM orders o
           JOIN cafe_tables ct ON ct.id = o.table_id
           WHERE o.status = 'served'
           ORDER BY o.served_at DESC
           LIMIT 50"""
    )
    for o in orders:
        o = _serialize_order(o)
        o["items"] = execute(
            "SELECT * FROM order_items WHERE order_id = %s", (o["id"],)
        )
    return jsonify(orders=orders)


@bp.route("/kitchen/history/<int:order_id>/undo", methods=["POST"])
def undo_served(order_id: int):
    err = _require_kitchen_auth()
    if err:
        return err

    order = execute_one(
        "SELECT id, status FROM orders WHERE id = %s AND status = 'served'", (order_id,)
    )
    if not order:
        return _error("Served order not found", "NOT_FOUND", 404)

    execute(
        "UPDATE orders SET status = 'ready', served_at = NULL WHERE id = %s",
        (order_id,), commit=True,
    )
    return jsonify(message="Order moved back to Ready")

