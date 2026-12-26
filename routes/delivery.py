"""
Delivery Tracking & Rider Dispatch routes.

Customer endpoints (session-isolated):
  GET  /api/orders/<order_id>/delivery-tracking   – live rider location, ETA, timeline, handover OTP

Admin endpoints (session + CSRF):
  GET  /api/admin/riders                          – list delivery riders
  POST /api/admin/riders                          – register a new delivery rider
  POST /api/admin/orders/<order_id>/assign-rider  – assign rider & dispatch delivery

Rider / Staff console endpoints (Admin session, Kitchen session, or X-Kitchen-Pin):
  GET  /api/rider/orders                          – list active & recent delivery orders
  POST /api/rider/location                        – update rider GPS coordinates
  POST /api/rider/orders/<order_id>/simulate-step – advance rider along route (demo/testing)
  POST /api/rider/orders/<order_id>/deliver       – verify handover OTP & mark delivered
"""
from __future__ import annotations

from flask import Blueprint, jsonify, request, session, current_app

from db.connection import execute, execute_one
from routes.admin import _require_admin, _verify_csrf
from routes.kitchen import _require_kitchen_auth
from services.session_service import validate_session
from services import delivery_service

bp = Blueprint("delivery", __name__)


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


def _require_staff_or_rider():
    """Allow Admin session, Kitchen session, or valid X-Kitchen-Pin header."""
    if session.get("admin_logged_in"):
        return None
    return _require_kitchen_auth()


@bp.route("/orders/<int:order_id>/delivery-tracking", methods=["GET"])
def customer_delivery_tracking(order_id: int):
    """Return live delivery tracking for the authenticated customer's order."""
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    order = execute_one(
        "SELECT id, session_id FROM orders WHERE id = %s AND session_id = %s",
        (order_id, session_data["id"]),
    )
    if not order:
        return _error("Order not found", "NOT_FOUND", 404)

    tracking = delivery_service.get_delivery_tracking_payload(order_id)
    return jsonify(tracking=tracking)


@bp.route("/admin/riders", methods=["GET"])
@_require_admin
def admin_list_riders():
    riders = delivery_service.list_riders()
    return jsonify(riders=riders)


@bp.route("/admin/riders", methods=["POST"])
@_require_admin
@_verify_csrf
def admin_create_rider():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    phone = (data.get("phone") or "").strip()
    vehicle_type = (data.get("vehicle_type") or "Scooter").strip()[:50]
    vehicle_number = (data.get("vehicle_number") or "").strip()[:30]

    if not name or not phone:
        return _error("Rider name and phone are required", "INVALID_INPUT", 400)

    rider = delivery_service.create_rider(name, phone, vehicle_type, vehicle_number)
    return jsonify(rider=rider), 201


@bp.route("/admin/orders/<int:order_id>/assign-rider", methods=["POST"])
@_require_admin
@_verify_csrf
def admin_assign_rider(order_id: int):
    data = request.get_json(silent=True) or {}
    rider_id = data.get("rider_id")
    dispatch_now = bool(data.get("dispatch_now", True))

    if not rider_id:
        return _error("rider_id is required", "RIDER_REQUIRED", 400)

    try:
        tracking = delivery_service.assign_rider_to_order(
            order_id, int(rider_id), dispatch_now=dispatch_now
        )
    except ValueError as ex:
        return _error(str(ex), "ASSIGN_FAILED", 400)

    return jsonify(success=True, tracking=tracking)


@bp.route("/rider/orders", methods=["GET"])
def rider_orders():
    err = _require_staff_or_rider()
    if err:
        return err

    delivery_service.ensure_default_riders()
    riders = delivery_service.list_riders()

    orders = execute(
        """
        SELECT o.id, o.status, o.order_type, o.customer_name, o.customer_phone,
               o.delivery_address, o.delivery_lat, o.delivery_lng,
               o.total_amount, o.payment_method, o.payment_status,
               o.placed_at, o.ready_at, o.delivered_at, o.rider_id,
               o.contactless_delivery, o.delivery_instructions,
               r.name AS rider_name, r.phone AS rider_phone, r.vehicle_number
        FROM orders o
        JOIN cafe_tables ct ON ct.id = o.table_id
        LEFT JOIN riders r ON r.id = o.rider_id
        WHERE (o.order_type = 'delivery' OR ct.table_number = 0)
          AND o.status IN ('pending', 'preparing', 'ready', 'out_for_delivery', 'delivered')
        ORDER BY FIELD(o.status, 'out_for_delivery', 'ready', 'preparing', 'pending', 'delivered'),
                 o.placed_at DESC
        LIMIT 50
        """
    )

    for o in orders:
        o["total_amount"] = float(o["total_amount"] or 0)
        if o.get("delivery_lat") is not None:
            o["delivery_lat"] = float(o["delivery_lat"])
        if o.get("delivery_lng") is not None:
            o["delivery_lng"] = float(o["delivery_lng"])
        for ts in ("placed_at", "ready_at", "delivered_at"):
            if o.get(ts):
                o[ts] = str(o[ts])
        o["items"] = execute(
            "SELECT item_name, quantity, line_total FROM order_items WHERE order_id = %s",
            (o["id"],),
        )
        for it in o["items"]:
            it["line_total"] = float(it["line_total"] or 0)

    return jsonify(orders=orders, riders=riders)


@bp.route("/rider/location", methods=["POST"])
def rider_update_location():
    err = _require_staff_or_rider()
    if err:
        return err

    data = request.get_json(silent=True) or {}
    rider_id = data.get("rider_id")
    lat = data.get("lat")
    lng = data.get("lng")
    accuracy = float(data.get("accuracy_meters") or 12.0)

    if rider_id is None or lat is None or lng is None:
        return _error("rider_id, lat, and lng are required", "INVALID_COORDS", 400)

    try:
        res = delivery_service.update_rider_location(
            int(rider_id), float(lat), float(lng), accuracy
        )
    except ValueError as ex:
        return _error(str(ex), "NOT_FOUND", 404)

    return jsonify(success=True, location=res)


@bp.route("/rider/orders/<int:order_id>/simulate-step", methods=["POST"])
def rider_simulate_step(order_id: int):
    err = _require_staff_or_rider()
    if err:
        return err

    try:
        tracking = delivery_service.simulate_rider_step(order_id)
    except ValueError as ex:
        return _error(str(ex), "SIMULATE_FAILED", 400)

    return jsonify(success=True, tracking=tracking)


@bp.route("/rider/orders/<int:order_id>/deliver", methods=["POST"])
def rider_complete_delivery(order_id: int):
    err = _require_staff_or_rider()
    if err:
        return err

    data = request.get_json(silent=True) or {}
    otp = (data.get("otp") or "").strip()
    bypass_otp = bool(data.get("bypass_otp")) and bool(session.get("admin_logged_in"))

    try:
        tracking = delivery_service.complete_delivery(
            order_id, otp=otp, bypass_otp=bypass_otp
        )
    except ValueError as ex:
        return _error(str(ex), "NOT_FOUND", 404)
    except PermissionError as ex:
        return _error(str(ex), "INVALID_OTP", 403)

    return jsonify(success=True, tracking=tracking)
