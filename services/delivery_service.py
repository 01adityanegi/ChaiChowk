"""
Delivery Tracking Service for ChaiChowk.

Handles:
- Cafe origin & Haversine distance / dynamic ETA calculations
- Rider management & default rider seeding
- Rider assignment & dispatch (out_for_delivery)
- Live GPS location updates & route simulation
- 4-digit Handover OTP generation & verification
"""
from __future__ import annotations

import hashlib
import hmac
import math
from typing import Optional

from flask import current_app

from db.connection import execute, execute_insert, execute_one

# Default Cafe Origin (Chai Chowk Central)
DEFAULT_CAFE_LAT = 12.9716
DEFAULT_CAFE_LNG = 77.5946

# Fallback customer coordinates (~2.1 km NE of cafe) when browser geolocation isn't provided
DEFAULT_DEST_LAT = 12.9865
DEFAULT_DEST_LNG = 77.6095


def get_cafe_coords() -> tuple[float, float]:
    lat = float(current_app.config.get("CAFE_LAT", DEFAULT_CAFE_LAT))
    lng = float(current_app.config.get("CAFE_LNG", DEFAULT_CAFE_LNG))
    return lat, lng


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate great-circle distance in kilometers between two GPS points."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)), 2)


def estimate_eta_minutes(status: str, distance_km: float) -> int:
    """Compute realistic ETA in minutes based on order status and remaining distance."""
    travel_mins = max(2, round(distance_km * 4.2))
    if status in ("delivered", "served", "cancelled"):
        return 0
    if status == "out_for_delivery":
        return travel_mins
    if status == "ready":
        return travel_mins + 4
    if status == "preparing":
        return travel_mins + 12
    return travel_mins + 20


def compute_handover_otp(order_id: int) -> str:
    """Derive a deterministic 4-digit handover OTP for an order using HMAC-SHA256."""
    secret = (current_app.config.get("SECRET_KEY") or "chaichowk-dev-secret").encode("utf-8")
    digest = hmac.new(secret, f"handover-otp:{order_id}".encode("utf-8"), hashlib.sha256).digest()
    num = int.from_bytes(digest[:4], "big") % 9000 + 1000
    return str(num)


def hash_otp(otp: str) -> str:
    return hashlib.sha256(otp.strip().encode("utf-8")).hexdigest()


def ensure_default_riders() -> None:
    """Seed initial delivery riders if the riders table is empty."""
    existing = execute_one("SELECT COUNT(*) AS cnt FROM riders")
    if existing and int(existing.get("cnt", 0)) > 0:
        return

    cafe_lat, cafe_lng = get_cafe_coords()
    defaults = [
        ("Aarav Sharma", "+919876501101", "Scooter", "KA-01-CC-4421", cafe_lat + 0.0012, cafe_lng - 0.0010, 88),
        ("Vikram Nair", "+919876501102", "E-Bike", "KA-01-CC-7789", cafe_lat - 0.0008, cafe_lng + 0.0015, 94),
        ("Rohan Verma", "+919876501103", "Motorcycle", "KA-01-CC-9034", cafe_lat + 0.0005, cafe_lng + 0.0006, 76),
    ]
    for name, phone, vtype, vnum, lat, lng, batt in defaults:
        execute_insert(
            """
            INSERT INTO riders
                (name, phone, status, current_lat, current_lng, last_location_at,
                 vehicle_type, vehicle_number, is_approved, battery_pct)
            VALUES (%s, %s, 'online', %s, %s, NOW(), %s, %s, 1, %s)
            """,
            (name, phone, lat, lng, vtype, vnum, batt),
        )


def list_riders() -> list[dict]:
    """Return all approved riders along with their active delivery count."""
    ensure_default_riders()
    rows = execute(
        """
        SELECT r.*,
               (SELECT COUNT(*) FROM orders o
                WHERE o.rider_id = r.id AND o.status = 'out_for_delivery') AS active_deliveries
        FROM riders r
        ORDER BY r.status = 'online' DESC, r.id ASC
        """
    )
    for r in rows:
        if r.get("current_lat") is not None:
            r["current_lat"] = float(r["current_lat"])
        if r.get("current_lng") is not None:
            r["current_lng"] = float(r["current_lng"])
        if r.get("last_location_at"):
            r["last_location_at"] = str(r["last_location_at"])
        r["active_deliveries"] = int(r.get("active_deliveries") or 0)
    return rows


def create_rider(name: str, phone: str, vehicle_type: str = "Scooter", vehicle_number: str = "") -> dict:
    cafe_lat, cafe_lng = get_cafe_coords()
    rider_id = execute_insert(
        """
        INSERT INTO riders
            (name, phone, status, current_lat, current_lng, last_location_at,
             vehicle_type, vehicle_number, is_approved, battery_pct)
        VALUES (%s, %s, 'online', %s, %s, NOW(), %s, %s, 1, 100)
        """,
        (name, phone, cafe_lat, cafe_lng, vehicle_type, vehicle_number or None),
    )
    return execute_one("SELECT * FROM riders WHERE id = %s", (rider_id,))


def assign_rider_to_order(order_id: int, rider_id: int, dispatch_now: bool = True) -> dict:
    """Assign a rider to a delivery order and optionally advance it to out_for_delivery."""
    ensure_default_riders()
    order = execute_one(
        """
        SELECT o.*, ct.table_number
        FROM orders o
        JOIN cafe_tables ct ON ct.id = o.table_id
        WHERE o.id = %s
        """,
        (order_id,),
    )
    if not order:
        raise ValueError("Order not found")
    if order.get("order_type") != "delivery" and int(order.get("table_number") or 0) != 0:
        raise ValueError("Rider can only be assigned to Home Delivery orders")

    rider = execute_one("SELECT * FROM riders WHERE id = %s", (rider_id,))
    if not rider:
        raise ValueError("Rider not found")

    otp_plain = compute_handover_otp(order_id)
    otp_digest = hash_otp(otp_plain)

    cafe_lat, cafe_lng = get_cafe_coords()
    dest_lat = float(order["delivery_lat"]) if order.get("delivery_lat") is not None else DEFAULT_DEST_LAT
    dest_lng = float(order["delivery_lng"]) if order.get("delivery_lng") is not None else DEFAULT_DEST_LNG

    new_status = order["status"]
    if dispatch_now and order["status"] in ("pending", "preparing", "ready"):
        new_status = "out_for_delivery"

    execute(
        """
        UPDATE orders
        SET rider_id = %s,
            handover_otp_hash = COALESCE(handover_otp_hash, %s),
            delivery_lat = COALESCE(delivery_lat, %s),
            delivery_lng = COALESCE(delivery_lng, %s),
            status = %s,
            ready_at = COALESCE(ready_at, NOW())
        WHERE id = %s
        """,
        (rider_id, otp_digest, dest_lat, dest_lng, new_status, order_id),
        commit=True,
    )

    # Ensure rider has starting coordinates at cafe if missing and mark busy
    r_lat = float(rider["current_lat"]) if rider.get("current_lat") is not None else cafe_lat
    r_lng = float(rider["current_lng"]) if rider.get("current_lng") is not None else cafe_lng
    execute(
        """
        UPDATE riders
        SET status = 'busy',
            current_lat = %s,
            current_lng = %s,
            last_location_at = NOW()
        WHERE id = %s
        """,
        (r_lat, r_lng, rider_id),
        commit=True,
    )
    return get_delivery_tracking_payload(order_id)


def update_rider_location(rider_id: int, lat: float, lng: float, accuracy_meters: float = 12.0) -> dict:
    rider = execute_one("SELECT id FROM riders WHERE id = %s", (rider_id,))
    if not rider:
        raise ValueError("Rider not found")

    execute(
        """
        UPDATE riders
        SET current_lat = %s, current_lng = %s, last_location_at = NOW()
        WHERE id = %s
        """,
        (lat, lng, rider_id),
        commit=True,
    )
    execute_insert(
        """
        INSERT INTO rider_locations (rider_id, latitude, longitude, accuracy_meters, recorded_at)
        VALUES (%s, %s, %s, %s, NOW())
        """,
        (rider_id, lat, lng, accuracy_meters),
    )
    return {"rider_id": rider_id, "lat": lat, "lng": lng}


def simulate_rider_step(order_id: int) -> dict:
    """Move the assigned rider 30% closer to the customer's delivery coordinates."""
    order = execute_one("SELECT * FROM orders WHERE id = %s", (order_id,))
    if not order:
        raise ValueError("Order not found")

    if not order.get("rider_id"):
        # Auto-assign first online/available rider if none assigned yet
        ensure_default_riders()
        rider = execute_one(
            "SELECT id FROM riders WHERE is_approved = 1 ORDER BY status = 'online' DESC, id ASC LIMIT 1"
        )
        if not rider:
            raise ValueError("No riders available")
        assign_rider_to_order(order_id, rider["id"], dispatch_now=True)
        order = execute_one("SELECT * FROM orders WHERE id = %s", (order_id,))

    rider = execute_one("SELECT * FROM riders WHERE id = %s", (order["rider_id"],))
    cafe_lat, cafe_lng = get_cafe_coords()
    cur_lat = float(rider["current_lat"]) if rider and rider.get("current_lat") is not None else cafe_lat
    cur_lng = float(rider["current_lng"]) if rider and rider.get("current_lng") is not None else cafe_lng
    dest_lat = float(order["delivery_lat"]) if order.get("delivery_lat") is not None else DEFAULT_DEST_LAT
    dest_lng = float(order["delivery_lng"]) if order.get("delivery_lng") is not None else DEFAULT_DEST_LNG

    dist = haversine_km(cur_lat, cur_lng, dest_lat, dest_lng)
    if dist <= 0.08:
        next_lat, next_lng = dest_lat, dest_lng
    else:
        next_lat = round(cur_lat + (dest_lat - cur_lat) * 0.35, 8)
        next_lng = round(cur_lng + (dest_lng - cur_lng) * 0.35, 8)

    update_rider_location(order["rider_id"], next_lat, next_lng)
    return get_delivery_tracking_payload(order_id)


def complete_delivery(order_id: int, otp: Optional[str] = None, bypass_otp: bool = False) -> dict:
    """Verify handover OTP (unless bypassed by admin) and mark order as delivered."""
    order = execute_one("SELECT * FROM orders WHERE id = %s", (order_id,))
    if not order:
        raise ValueError("Order not found")
    if order["status"] == "delivered":
        return get_delivery_tracking_payload(order_id)

    if not bypass_otp:
        expected_hash = order.get("handover_otp_hash") or hash_otp(compute_handover_otp(order_id))
        if not otp or hash_otp(otp) != expected_hash:
            raise PermissionError("Invalid handover OTP")

    execute(
        """
        UPDATE orders
        SET status = 'delivered',
            delivered_at = NOW(),
            served_at = COALESCE(served_at, NOW()),
            handover_otp_verified_at = CASE WHEN %s THEN handover_otp_verified_at ELSE NOW() END,
            payment_status = CASE WHEN payment_method = 'cash' THEN 'paid' ELSE payment_status END
        WHERE id = %s
        """,
        (1 if bypass_otp else 0, order_id),
        commit=True,
    )

    if order.get("rider_id"):
        remaining = execute_one(
            "SELECT COUNT(*) AS cnt FROM orders WHERE rider_id = %s AND status = 'out_for_delivery'",
            (order["rider_id"],),
        )
        if not remaining or int(remaining.get("cnt", 0)) == 0:
            execute("UPDATE riders SET status = 'online' WHERE id = %s", (order["rider_id"],), commit=True)

    return get_delivery_tracking_payload(order_id)


def get_delivery_tracking_payload(order_id: int) -> Optional[dict]:
    """Assemble full live delivery tracking state for an order."""
    order = execute_one(
        """
        SELECT o.*, ct.table_number
        FROM orders o
        JOIN cafe_tables ct ON ct.id = o.table_id
        WHERE o.id = %s
        """,
        (order_id,),
    )
    if not order:
        return None

    cafe_lat, cafe_lng = get_cafe_coords()
    dest_lat = float(order["delivery_lat"]) if order.get("delivery_lat") is not None else DEFAULT_DEST_LAT
    dest_lng = float(order["delivery_lng"]) if order.get("delivery_lng") is not None else DEFAULT_DEST_LNG

    rider_info = None
    rider_lat, rider_lng = cafe_lat, cafe_lng
    if order.get("rider_id"):
        rider = execute_one("SELECT * FROM riders WHERE id = %s", (order["rider_id"],))
        if rider:
            rider_lat = float(rider["current_lat"]) if rider.get("current_lat") is not None else cafe_lat
            rider_lng = float(rider["current_lng"]) if rider.get("current_lng") is not None else cafe_lng
            rider_info = {
                "id": rider["id"],
                "name": rider["name"],
                "phone": rider["phone"],
                "status": rider["status"],
                "vehicle_type": rider["vehicle_type"],
                "vehicle_number": rider["vehicle_number"],
                "lat": rider_lat,
                "lng": rider_lng,
                "last_location_at": str(rider["last_location_at"]) if rider.get("last_location_at") else None,
            }

    total_km = haversine_km(cafe_lat, cafe_lng, dest_lat, dest_lng)
    remaining_km = (
        0.0
        if order["status"] in ("delivered", "served", "cancelled")
        else haversine_km(rider_lat, rider_lng, dest_lat, dest_lng)
    )
    progress_pct = (
        100
        if order["status"] in ("delivered", "served")
        else (
            0
            if total_km <= 0 or order["status"] in ("pending", "preparing", "ready")
            else min(98, max(8, round((1 - remaining_km / total_km) * 100)))
        )
    )
    eta_mins = estimate_eta_minutes(order["status"], remaining_km)

    # Show handover OTP while order is active for delivery
    handover_otp = None
    if order["status"] in ("ready", "out_for_delivery"):
        handover_otp = compute_handover_otp(order_id)

    return {
        "order_id": order["id"],
        "order_type": order.get("order_type") or "delivery",
        "status": order["status"],
        "eta_minutes": eta_mins,
        "distance_remaining_km": remaining_km,
        "total_distance_km": total_km,
        "progress_pct": progress_pct,
        "handover_otp": handover_otp,
        "handover_verified": bool(order.get("handover_otp_verified_at")),
        "contactless_delivery": bool(order.get("contactless_delivery")),
        "delivery_instructions": order.get("delivery_instructions"),
        "delivery_address": order.get("delivery_address"),
        "customer_name": order.get("customer_name"),
        "customer_phone": order.get("customer_phone"),
        "origin": {"lat": cafe_lat, "lng": cafe_lng, "label": "Chai Chowk Kitchen"},
        "destination": {"lat": dest_lat, "lng": dest_lng, "label": order.get("delivery_address") or "Delivery Address"},
        "rider": rider_info,
        "timeline": {
            "placed_at": str(order["placed_at"]) if order.get("placed_at") else None,
            "prepared_at": str(order["prepared_at"]) if order.get("prepared_at") else None,
            "ready_at": str(order["ready_at"]) if order.get("ready_at") else None,
            "delivered_at": str(order["delivered_at"]) if order.get("delivered_at") else None,
        },
    }
