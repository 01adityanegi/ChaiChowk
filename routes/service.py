"""
Chai Chowk – Table Service & Floor Management Routes
Manages:
- Customer service requests (waiter, water, bill, other) bound to session
- Staff floor control: Free table, Mark table cleaned, Move sitting
- Audit logging for floor transitions
"""
from __future__ import annotations

from flask import Blueprint, jsonify, request

from db.connection import execute, execute_one, execute_insert
from services.session_service import (
    close_session,
    log_audit,
    move_table_session,
    validate_session,
)
from services.auth_service import staff_required

bp = Blueprint("service", __name__)

VALID_TYPES = {"waiter", "bill", "water", "other"}


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


@bp.route("/service-request", methods=["POST"])
def create_service_request():
    session_data, err = validate_session()
    if err:
        return jsonify(err), err.get("status", 401)

    data = request.get_json(silent=True) or {}
    request_type = data.get("request_type", "waiter")
    note = (data.get("note") or "").strip()[:255]

    if request_type not in VALID_TYPES:
        return _error(f"request_type must be one of {VALID_TYPES}", "INVALID_TYPE", 400)

    # Prevent duplicate open requests within 45 seconds
    existing = execute_one(
        """SELECT id FROM service_requests
           WHERE table_id = %s AND request_type = %s AND status = 'open'
             AND created_at > DATE_SUB(NOW(), INTERVAL 45 SECOND)""",
        (session_data["table_id"], request_type),
    )
    if existing:
        return _error("A similar request is already active for your table", "DUPLICATE_REQUEST", 429)

    rid = execute_insert(
        """INSERT INTO service_requests (table_id, session_id, request_type, note, status, created_at)
           VALUES (%s, %s, %s, %s, 'open', NOW())""",
        (session_data["table_id"], session_data["id"], request_type, note),
    )

    log_audit(
        actor_type="customer",
        actor_id=session_data.get("host_device_id"),
        action="service_request_created",
        target_type="service_request",
        target_id=str(rid),
        details={"table_number": session_data["table_number"], "request_type": request_type},
    )

    return jsonify(request_id=rid, message="Service request submitted to cafe staff"), 201


@bp.route("/service-requests")
def list_service_requests():
    """List service requests for kitchen / floor staff display."""
    table_num = request.args.get("table", type=int)
    status = request.args.get("status", "open")

    sql = """
        SELECT sr.*, ct.table_number, ct.label AS table_label
        FROM service_requests sr
        JOIN cafe_tables ct ON ct.id = sr.table_id
        WHERE sr.status = %s
    """
    args = [status]
    if table_num:
        sql += " AND ct.table_number = %s"
        args.append(table_num)

    sql += " ORDER BY sr.created_at DESC LIMIT 100"
    rows = execute(sql, tuple(args))
    return jsonify(requests=rows)


@bp.route("/service-requests/<int:req_id>", methods=["PATCH"])
def update_service_request(req_id: int):
    """Staff acknowledges or resolves a service request."""
    data = request.get_json(silent=True) or {}
    action = data.get("action", "acknowledge")  # acknowledge | resolve

    sr = execute_one("SELECT * FROM service_requests WHERE id = %s", (req_id,))
    if not sr:
        return _error("Request not found", "NOT_FOUND", 404)

    if action == "acknowledge":
        execute(
            "UPDATE service_requests SET status = 'acknowledged', acknowledged_at = NOW() WHERE id = %s",
            (req_id,),
            commit=True,
        )
    elif action == "resolve":
        execute(
            "UPDATE service_requests SET status = 'resolved', resolved_at = NOW() WHERE id = %s",
            (req_id,),
            commit=True,
        )
    else:
        return _error("action must be 'acknowledge' or 'resolve'", "INVALID_ACTION", 400)

    updated = execute_one("SELECT * FROM service_requests WHERE id = %s", (req_id,))
    return jsonify(request=updated)


# ── Staff Table Floor Operations ──────────────────────────────────────────────

@bp.route("/staff/tables/<int:table_num>/free", methods=["POST"])
@staff_required
def staff_free_table(table_num: int):
    """Staff frees a table sitting: closes the open session, marks table needs_cleaning."""
    table = execute_one("SELECT * FROM cafe_tables WHERE table_number = %s AND is_active = TRUE", (table_num,))
    if not table:
        return _error("Invalid table", "INVALID_TABLE", 404)

    sess = execute_one("SELECT * FROM table_sessions WHERE table_id = %s AND status = 'open'", (table["id"],))
    if sess:
        close_session(sess["id"], actor_type="staff", actor_id="staff_floor")
    else:
        execute("UPDATE cafe_tables SET status = 'needs_cleaning', updated_at = NOW() WHERE id = %s", (table["id"],), commit=True)
        log_audit("staff", "staff_floor", "table_mark_cleaning", "cafe_table", str(table["id"]), {"table_number": table_num})

    return jsonify(message=f"Table {table_num} is now freed and marked for cleaning", status="needs_cleaning")


@bp.route("/staff/tables/<int:table_num>/clean", methods=["POST"])
@staff_required
def staff_mark_cleaned(table_num: int):
    """Staff marks sanitized table as ready and available for next guest."""
    table = execute_one("SELECT * FROM cafe_tables WHERE table_number = %s AND is_active = TRUE", (table_num,))
    if not table:
        return _error("Invalid table", "INVALID_TABLE", 404)

    execute("UPDATE cafe_tables SET status = 'available', updated_at = NOW() WHERE id = %s", (table["id"],), commit=True)
    log_audit("staff", "staff_floor", "table_mark_available", "cafe_table", str(table["id"]), {"table_number": table_num})

    return jsonify(message=f"Table {table_num} is sanitized and marked available", status="available")


@bp.route("/staff/tables/move", methods=["POST"])
@staff_required
def staff_move_table():
    """Staff transfers an active sitting and all associated orders/bills to a new table."""
    data = request.get_json(silent=True) or {}
    session_id = data.get("session_id")
    target_table = data.get("target_table_number")

    if not session_id or not target_table:
        return _error("session_id and target_table_number required", "MISSING_PARAM", 400)

    success, msg = move_table_session(int(session_id), int(target_table), staff_username="staff_floor")
    if not success:
        return _error(msg, "MOVE_FAILED", 400)

    return jsonify(message=msg)
