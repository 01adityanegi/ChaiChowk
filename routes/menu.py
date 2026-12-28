"""
Chai Chowk – Menu & Table Session Routes
Manages:
- Table QR verification & state machine (available, occupied, reserved, needs_cleaning)
- Authoritative session creation, host binding, and 4-digit join code verification
- Host polled approve / deny requests for multi-device sittings
- Staff floor map endpoint (GET /api/staff/tables)
- Dynamic menu & real-time item availability
"""
from __future__ import annotations

import io
import socket
from datetime import datetime
from flask import Blueprint, jsonify, request, send_file

from db.connection import execute, execute_one, execute_insert
from services.qr_service import generate_qr_png
from services.session_service import (
    create_table_session,
    get_active_session_for_table,
    get_device_id_from_request,
    get_token_from_request,
    join_session,
    log_audit,
    sweep_idle_sessions,
    validate_session,
)

bp = Blueprint("menu", __name__)


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


# ── Helpers ───────────────────────────────────────────────────────────────────

def _get_table_by_number(table_number: int) -> dict | None:
    return execute_one(
        "SELECT id, table_number, label, capacity, status, is_active FROM cafe_tables "
        "WHERE table_number = %s AND is_active = TRUE",
        (table_number,),
    )


def _get_menu_items(available_only: bool = True) -> list[dict]:
    extra = "AND mi.is_available = TRUE" if available_only else ""
    rows = execute(
        f"""
        SELECT
            mi.id, mi.category_id, c.name AS category_name, c.slug AS category_slug,
            c.icon_name AS category_icon,
            mi.name, mi.description, mi.base_price,
            mi.image_url, mi.is_veg, mi.is_vegan, mi.is_gluten_free,
            mi.is_nut_free, mi.spice_level, mi.allergens, mi.tags,
            mi.is_available, mi.is_low_stock,
            CASE
                WHEN mi.happy_hour_price IS NOT NULL
                 AND CURTIME() BETWEEN mi.happy_hour_start AND mi.happy_hour_end
                THEN mi.happy_hour_price
                ELSE mi.base_price
            END AS effective_price,
            mi.sort_order
        FROM menu_items mi
        JOIN categories c ON c.id = mi.category_id
        WHERE c.is_active = TRUE {extra}
        ORDER BY c.sort_order, mi.sort_order
        """,
    )
    return rows


def _get_modifiers(item_ids: list[int]) -> dict[int, list[dict]]:
    if not item_ids:
        return {}
    placeholders = ",".join(["%s"] * len(item_ids))
    rows = execute(
        f"""
        SELECT item_id, group_name, option_name, price_delta, is_default, sort_order
        FROM item_modifiers
        WHERE item_id IN ({placeholders})
        ORDER BY item_id, sort_order
        """,
        tuple(item_ids),
    )
    result: dict[int, list] = {}
    for r in rows:
        result.setdefault(r["item_id"], []).append(r)
    return result


def _get_ratings_summary(item_ids: list[int]) -> dict[int, dict]:
    """Return avg_rating, review_count, and latest 3 reviews per menu item."""
    if not item_ids:
        return {}
    placeholders = ",".join(["%s"] * len(item_ids))
    agg_rows = execute(
        f"""
        SELECT item_id,
               ROUND(AVG(score), 1) AS avg_rating,
               COUNT(*) AS review_count
        FROM ratings
        WHERE item_id IN ({placeholders})
        GROUP BY item_id
        """,
        tuple(item_ids),
    )
    summary: dict[int, dict] = {}
    for r in agg_rows:
        summary[r["item_id"]] = {
            "avg_rating": float(r["avg_rating"]) if r["avg_rating"] is not None else 0.0,
            "review_count": int(r["review_count"] or 0),
            "recent_reviews": [],
        }

    recent_rows = execute(
        f"""
        SELECT item_id, score, comment, rated_at
        FROM ratings
        WHERE item_id IN ({placeholders})
        ORDER BY rated_at DESC
        LIMIT 200
        """,
        tuple(item_ids),
    )
    for rr in recent_rows:
        entry = summary.setdefault(rr["item_id"], {"avg_rating": 0.0, "review_count": 0, "recent_reviews": []})
        if len(entry["recent_reviews"]) < 3:
            entry["recent_reviews"].append({
                "score": int(rr["score"]),
                "comment": rr["comment"] or "",
                "rated_at": str(rr["rated_at"]),
            })
    return summary


# ── Table & Session State Machine ─────────────────────────────────────────────

@bp.route("/table/status/<int:table_num>")
def table_status(table_num: int):
    """
    Called on initial scan or navigation to a table URL.
    Enforces table state machine & device ownership:
      - Table does not exist -> 404
      - Table needs_cleaning -> returns status 'needs_cleaning'
      - Table available / no session -> creates session, binds this device as host
      - Table occupied & device in session -> resumes session
      - Table occupied & new device -> returns 'occupied_by_other' (prompts for 4-digit code / join request)
    """
    sweep_idle_sessions(90)
    device_id = get_device_id_from_request()
    if not device_id:
        return _error("Device UUID header required", "DEVICE_REQUIRED", 400)

    table = _get_table_by_number(table_num)
    if not table:
        return _error(f"Table {table_num} does not exist or is inactive", "INVALID_TABLE", 404)

    # 0. Dedicated Home Delivery handling (Table 0)
    if table_num == 0:
        dev_session = execute_one(
            """
            SELECT ts.id, ts.session_token, ts.join_code, ts.status
            FROM table_sessions ts
            WHERE ts.table_id = %s AND ts.host_device_id = %s AND ts.status = 'open'
            ORDER BY ts.id DESC LIMIT 1
            """,
            (table["id"], device_id),
        )
        if not dev_session:
            new_session = create_table_session(table["id"], device_id, f"Home-{device_id[:4].upper()}")
            token = new_session["session_token"]
            code = new_session["join_code"]
        else:
            token = dev_session["session_token"]
            code = dev_session["join_code"]

        return jsonify(
            table=table,
            session_status="delivery",
            session_token=token,
            join_code=code,
            is_host=True,
            role="delivery",
            is_delivery=True,
        )

    active_session = get_active_session_for_table(table["id"])

    # 1. No active session -> New sitting initiated
    if not active_session:
        if table["status"] == "needs_cleaning":
            return jsonify(
                table=table,
                session_status="needs_cleaning",
                message="This table has just been vacated and is being sanitized. Please wait a moment or pick another table.",
            )

        nickname = request.args.get("nickname") or f"Guest-{device_id[:4].upper()}"
        new_session = create_table_session(table["id"], device_id, nickname)
        return jsonify(
            table=_get_table_by_number(table_num),
            session_status="created",
            session_token=new_session["session_token"],
            join_code=new_session["join_code"],
            is_host=True,
            role="host",
        )

    # 2. Active session exists: check if device is registered in session_devices
    device_record = execute_one(
        "SELECT * FROM session_devices WHERE session_id = %s AND device_id = %s",
        (active_session["id"], device_id),
    )

    if device_record:
        # Existing device resuming session
        return jsonify(
            table=_get_table_by_number(table_num),
            session_status="active",
            session_token=active_session["session_token"],
            join_code=active_session["join_code"],
            is_host=bool(device_record["is_host"]),
            role="host" if device_record["is_host"] else "guest",
        )

    # 3. Active session exists but device is new -> do not silently merge
    return jsonify(
        table=_get_table_by_number(table_num),
        session_status="occupied_by_other",
        session_id=active_session["id"],
        message="This table is currently in use by other guests.",
        requires_code=True,
    )


@bp.route("/table/<int:table_num>/join", methods=["POST"])
def join_table(table_num: int):
    """
    Verify 4-digit join code to join an occupied table session.
    """
    data = request.get_json(silent=True) or {}
    device_id = get_device_id_from_request() or data.get("device_uuid")
    join_code = (data.get("join_code") or "").strip()
    nickname = (data.get("nickname") or f"Guest-{device_id[:4].upper()}").strip()

    if not device_id or not join_code:
        return _error("Device UUID and 4-digit join code required", "MISSING_PARAM", 400)

    table = _get_table_by_number(table_num)
    if not table:
        return _error("Invalid table", "INVALID_TABLE", 404)

    active_session = get_active_session_for_table(table["id"])
    if not active_session:
        return _error("No active session found for this table", "NO_SESSION", 404)

    if active_session.get("join_code") != join_code:
        return _error("Incorrect 4-digit join code", "INVALID_JOIN_CODE", 403)

    join_session(active_session["id"], device_id, nickname)
    return jsonify(
        message="Successfully joined table session",
        session_token=active_session["session_token"],
        table=table,
        is_host=False,
        role="guest",
    )


@bp.route("/table/<int:table_num>/request-join", methods=["POST"])
def request_join_table(table_num: int):
    """
    Submits a join request to the table host for approval.
    """
    data = request.get_json(silent=True) or {}
    device_id = get_device_id_from_request() or data.get("device_uuid")
    nickname = (data.get("nickname") or f"Guest-{device_id[:4].upper()}").strip()

    if not device_id:
        return _error("Device UUID required", "MISSING_PARAM", 400)

    table = _get_table_by_number(table_num)
    if not table:
        return _error("Invalid table", "INVALID_TABLE", 404)

    active_session = get_active_session_for_table(table["id"])
    if not active_session:
        return _error("No active sitting at this table", "NO_SESSION", 404)

    # Clean up previous pending requests from same device
    execute(
        "UPDATE table_join_requests SET status = 'expired' WHERE session_id = %s AND device_id = %s AND status = 'pending'",
        (active_session["id"], device_id),
        commit=True,
    )

    req_id = execute_insert(
        """INSERT INTO table_join_requests (session_id, device_id, nickname, status, created_at)
           VALUES (%s, %s, %s, 'pending', NOW())""",
        (active_session["id"], device_id, nickname),
    )

    return jsonify(
        message="Join request submitted to table host",
        request_id=req_id,
        table_number=table_num,
    )


@bp.route("/table/join-status")
def check_join_status():
    """Polled by the joining device until host approves or denies."""
    req_id = request.args.get("request_id", type=int)
    device_id = get_device_id_from_request()
    if not req_id or not device_id:
        return _error("request_id and device_uuid required", "MISSING_PARAM", 400)

    req_row = execute_one(
        """SELECT tjr.*, ts.session_token
           FROM table_join_requests tjr
           JOIN table_sessions ts ON ts.id = tjr.session_id
           WHERE tjr.id = %s AND tjr.device_id = %s""",
        (req_id, device_id),
    )
    if not req_row:
        return _error("Join request not found", "NOT_FOUND", 404)

    return jsonify(
        status=req_row["status"],
        session_token=req_row["session_token"] if req_row["status"] == "approved" else None,
    )


@bp.route("/table/join-requests")
def list_host_join_requests():
    """Polled by host device to inspect and approve/deny join requests."""
    session_data, err = validate_session(touch_activity=False)
    if err:
        return jsonify(err), err.get("status", 401)

    device_id = get_device_id_from_request()
    if session_data.get("host_device_id") != device_id:
        return jsonify(requests=[])

    pending = execute(
        """SELECT id, device_id, nickname, created_at
           FROM table_join_requests
           WHERE session_id = %s AND status = 'pending'
             AND created_at > DATE_SUB(NOW(), INTERVAL 5 MINUTE)
           ORDER BY created_at ASC""",
        (session_data["id"],),
    )
    return jsonify(requests=pending)


@bp.route("/table/join-requests/<int:request_id>/respond", methods=["POST"])
def respond_join_request(request_id: int):
    """Host approves or denies a pending join request."""
    session_data, err = validate_session(touch_activity=True)
    if err:
        return jsonify(err), err.get("status", 401)

    device_id = get_device_id_from_request()
    if session_data.get("host_device_id") != device_id:
        return _error("Only the table host can approve join requests", "FORBIDDEN", 403)

    data = request.get_json(silent=True) or {}
    decision = data.get("decision")  # 'approved' or 'denied'
    if decision not in ("approved", "denied"):
        return _error("decision must be 'approved' or 'denied'", "INVALID_PARAM", 400)

    req_row = execute_one(
        "SELECT * FROM table_join_requests WHERE id = %s AND session_id = %s AND status = 'pending'",
        (request_id, session_data["id"]),
    )
    if not req_row:
        return _error("Pending join request not found", "NOT_FOUND", 404)

    execute(
        "UPDATE table_join_requests SET status = %s, responded_at = NOW() WHERE id = %s",
        (decision, request_id),
        commit=True,
    )

    if decision == "approved":
        join_session(session_data["id"], req_row["device_id"], req_row["nickname"])

    return jsonify(message=f"Request {decision} successfully")


@bp.route("/tables/available")
def get_available_tables():
    """Return only tables currently marked 'available' for manual QR selector."""
    sweep_idle_sessions(90)
    tables = execute(
        "SELECT id, table_number, label, capacity, status FROM cafe_tables "
        "WHERE is_active = TRUE AND status = 'available' "
        "ORDER BY table_number ASC"
    )
    return jsonify(tables=tables)


@bp.route("/staff/tables")
def staff_floor_map():
    """Staff floor view: real-time visual map of all tables, statuses, and active session info."""
    sweep_idle_sessions(90)
    rows = execute(
        """
        SELECT
            ct.id, ct.table_number, ct.label, ct.capacity, ct.status,
            ts.id AS session_id, ts.session_token, ts.started_at, ts.last_activity_at,
            (SELECT COUNT(*) FROM session_devices sd WHERE sd.session_id = ts.id) AS device_count,
            (SELECT COUNT(*) FROM orders o WHERE o.session_id = ts.id AND o.status NOT IN ('cancelled')) AS order_count,
            (SELECT COUNT(*) FROM orders o WHERE o.session_id = ts.id AND o.payment_status = 'unpaid' AND o.status NOT IN ('cancelled')) AS unpaid_order_count,
            (SELECT COALESCE(SUM(o.total_amount), 0) FROM orders o WHERE o.session_id = ts.id AND o.status NOT IN ('cancelled')) AS session_total,
            (SELECT COUNT(*) FROM service_requests sr WHERE sr.table_id = ct.id AND sr.status = 'open') AS open_service_requests
        FROM cafe_tables ct
        LEFT JOIN table_sessions ts ON ts.id = (
            SELECT s.id FROM table_sessions s
            WHERE s.table_id = ct.id AND s.status = 'open'
            ORDER BY s.started_at DESC, s.id DESC LIMIT 1
        )
        WHERE ct.is_active = TRUE
        ORDER BY ct.table_number ASC
        """
    )
    for r in rows:
        r["session_total"] = float(r.get("session_total") or 0.0)
    return jsonify(tables=rows)


# ── Menu Browsing Routes ──────────────────────────────────────────────────────

@bp.route("/menu")
def get_menu():
    table_param = request.args.get("table", type=int)
    table = None

    if table_param is not None:
        table = _get_table_by_number(table_param)
        if table is None:
            return _error(f"Table {table_param} does not exist or is inactive.", "INVALID_TABLE", 404)

    items = _get_menu_items(available_only=True)
    item_ids = [i["id"] for i in items]
    modifiers_map = _get_modifiers(item_ids)
    ratings_map = _get_ratings_summary(item_ids)

    categories: dict[str, dict] = {}
    for item in items:
        slug = item["category_slug"]
        if slug not in categories:
            categories[slug] = {
                "id": item["category_id"],
                "name": item["category_name"],
                "slug": slug,
                "icon": item["category_icon"],
                "items": [],
            }
        item["modifiers"] = modifiers_map.get(item["id"], [])
        item["base_price"] = float(item["base_price"])
        item["effective_price"] = float(item["effective_price"])
        r_info = ratings_map.get(item["id"], {})
        item["avg_rating"] = r_info.get("avg_rating", 0.0)
        item["review_count"] = r_info.get("review_count", 0)
        item["recent_reviews"] = r_info.get("recent_reviews", [])
        categories[slug]["items"].append(item)

    return jsonify(
        table=table,
        categories=list(categories.values()),
    )


@bp.route("/menu/availability")
def get_availability():
    rows = execute("SELECT id, is_available, is_low_stock FROM menu_items ORDER BY id")
    return jsonify(items={r["id"]: {"available": r["is_available"], "low_stock": r["is_low_stock"]} for r in rows})


@bp.route("/menu/categories")
def get_categories():
    rows = execute("SELECT id, name, slug, icon_name, sort_order FROM categories WHERE is_active = TRUE ORDER BY sort_order")
    return jsonify(categories=rows)


@bp.route("/menu/items/<int:item_id>")
def get_item(item_id: int):
    item = execute_one(
        """
        SELECT mi.*, c.name AS category_name, c.slug AS category_slug
        FROM menu_items mi
        JOIN categories c ON c.id = mi.category_id
        WHERE mi.id = %s
        """,
        (item_id,),
    )
    if not item:
        return _error("Item not found", "NOT_FOUND", 404)

    item["base_price"] = float(item["base_price"])
    mods = execute("SELECT * FROM item_modifiers WHERE item_id = %s ORDER BY sort_order", (item_id,))
    item["modifiers"] = mods
    r_info = _get_ratings_summary([item_id]).get(item_id, {})
    item["avg_rating"] = r_info.get("avg_rating", 0.0)
    item["review_count"] = r_info.get("review_count", 0)
    item["recent_reviews"] = r_info.get("recent_reviews", [])
    return jsonify(item=item)


@bp.route("/menu/items/<int:item_id>/reviews")
def get_item_reviews(item_id: int):
    """Return all customer reviews for a specific dish or drink."""
    item = execute_one("SELECT id, name FROM menu_items WHERE id = %s", (item_id,))
    if not item:
        return _error("Item not found", "NOT_FOUND", 404)

    rows = execute(
        """
        SELECT id, score, comment, rated_at
        FROM ratings
        WHERE item_id = %s
        ORDER BY rated_at DESC
        LIMIT 50
        """,
        (item_id,),
    )
    reviews = [
        {
            "id": r["id"],
            "score": int(r["score"]),
            "comment": r["comment"] or "",
            "rated_at": str(r["rated_at"]),
        }
        for r in rows
    ]
    avg = round(sum(r["score"] for r in reviews) / len(reviews), 1) if reviews else 0.0
    return jsonify(
        item_id=item_id,
        item_name=item["name"],
        avg_rating=avg,
        review_count=len(reviews),
        reviews=reviews,
    )


@bp.route("/tables")
def get_public_tables():
    rows = execute("SELECT table_number, label, capacity, status FROM cafe_tables WHERE is_active = TRUE ORDER BY table_number")
    return jsonify(tables=rows)


@bp.route("/qr/<int:table_num>")
def public_table_qr(table_num: int):
    table = _get_table_by_number(table_num)
    if not table:
        return _error(f"Table {table_num} does not exist", "NOT_FOUND", 404)

    host = request.host
    if "localhost" in host or "127.0.0.1" in host:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("8.8.8.8", 80))
            lan_ip = s.getsockname()[0]
            s.close()
        except Exception:
            lan_ip = "127.0.0.1"
        port = host.split(":")[1] if ":" in host else "5050"
        target_url = f"http://{lan_ip}:{port}/?table={table_num}"
    else:
        target_url = f"{request.scheme}://{host}/?table={table_num}"

    png_bytes = generate_qr_png(target_url, table_number=table_num)
    return send_file(
        io.BytesIO(png_bytes),
        mimetype="image/png",
        as_attachment=False,
        download_name=f"chaichowk_table_{table_num}_qr.png",
    )
