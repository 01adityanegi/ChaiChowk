"""
Chai Chowk – Authoritative Session & Table Security Service
Enforces:
- Cryptographic session token verification (X-Session-Token)
- Table state machine: available -> occupied -> needs_cleaning
- Host / Guest multi-device access control with 4-digit join codes
- 90-minute idle session auto-closure
- Session transfer between tables with audit logging
"""
from __future__ import annotations

import json
import random
import secrets
from datetime import datetime
from typing import Optional, Tuple
from flask import request

from db.connection import execute, execute_one, execute_insert


def get_token_from_request() -> Optional[str]:
    """Extract session token from X-Session-Token header or query parameter."""
    token = request.headers.get("X-Session-Token")
    if not token:
        token = request.args.get("session_token")
    return token.strip() if token else None


def get_device_id_from_request() -> str:
    """Extract device UUID from X-Device-UUID header or query parameter."""
    dev = request.headers.get("X-Device-UUID") or request.args.get("device_uuid") or ""
    return dev.strip()


def generate_join_code() -> str:
    """Generate a readable 4-digit PIN for guest table joining."""
    return f"{random.randint(1000, 9999)}"


def log_audit(
    actor_type: str,
    actor_id: Optional[str],
    action: str,
    target_type: str,
    target_id: Optional[str],
    details: Optional[dict] = None,
) -> int:
    """Write an entry to the audit_logs table."""
    details_str = json.dumps(details or {})
    return execute_insert(
        """INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, details, created_at)
           VALUES (%s, %s, %s, %s, %s, %s, NOW())""",
        (actor_type, actor_id or "system", action, target_type, str(target_id or ""), details_str),
    )


def sweep_idle_sessions(timeout_minutes: int = 90) -> int:
    """
    Auto-close sessions with no activity for `timeout_minutes` that have no unpaid orders.
    Returns count of closed sessions.
    """
    idle_sessions = execute(
        f"""
        SELECT ts.id, ts.table_id, ts.session_token
        FROM table_sessions ts
        WHERE ts.status = 'open'
          AND ts.last_activity_at < DATE_SUB(NOW(), INTERVAL %s MINUTE)
          AND NOT EXISTS (
              SELECT 1 FROM orders o
              WHERE o.session_id = ts.id AND o.payment_status = 'unpaid'
          )
        """,
        (timeout_minutes,),
    )

    closed_count = 0
    for s in idle_sessions:
        execute(
            "UPDATE table_sessions SET status = 'closed', ended_at = NOW() WHERE id = %s",
            (s["id"],),
            commit=True,
        )
        # Table becomes needs_cleaning or available if never ordered
        has_orders = execute_one("SELECT 1 FROM orders WHERE session_id = %s LIMIT 1", (s["id"],))
        next_status = "needs_cleaning" if has_orders else "available"
        execute(
            "UPDATE cafe_tables SET status = %s WHERE id = %s",
            (next_status, s["table_id"]),
            commit=True,
        )
        log_audit(
            actor_type="system",
            actor_id="idle_protector",
            action="session_auto_close_idle",
            target_type="table_session",
            target_id=str(s["id"]),
            details={"table_id": s["table_id"], "next_table_status": next_status},
        )
        closed_count += 1

    return closed_count


def validate_session(
    token: Optional[str] = None,
    required_table_number: Optional[int] = None,
    touch_activity: bool = True,
) -> Tuple[Optional[dict], Optional[dict]]:
    """
    Validate a session token.
    Returns (session_dict, None) on success.
    Returns (None, error_response_dict) on failure.
    """
    if not token:
        token = get_token_from_request()

    if not token:
        return None, {"error": "Missing session token", "code": "SESSION_REQUIRED", "status": 401}

    # Lazy idle cleanup
    sweep_idle_sessions(90)

    session = execute_one(
        """
        SELECT ts.id, ts.table_id, ts.session_token, ts.host_device_id, ts.join_code,
               ts.status, ts.started_at, ts.last_activity_at,
               ct.table_number, ct.label AS table_label, ct.status AS table_status
        FROM table_sessions ts
        JOIN cafe_tables ct ON ct.id = ts.table_id
        WHERE ts.session_token = %s
        """,
        (token,),
    )

    if not session:
        return None, {"error": "Invalid session token", "code": "SESSION_INVALID", "status": 401}

    if session["status"] != "open":
        return None, {"error": "This sitting has been closed", "code": "SESSION_CLOSED", "status": 410}

    if required_table_number is not None and session["table_number"] != required_table_number:
        return None, {"error": "Session table mismatch", "code": "SESSION_TABLE_MISMATCH", "status": 403}

    if touch_activity:
        execute(
            "UPDATE table_sessions SET last_activity_at = NOW() WHERE id = %s",
            (session["id"],),
            commit=True,
        )

    return session, None


def get_active_session_for_table(table_id: int) -> Optional[dict]:
    """Fetch the active open session for a table."""
    return execute_one(
        """
        SELECT ts.*, ct.table_number, ct.label AS table_label, ct.status AS table_status
        FROM table_sessions ts
        JOIN cafe_tables ct ON ct.id = ts.table_id
        WHERE ts.table_id = %s AND ts.status = 'open'
        ORDER BY ts.started_at DESC LIMIT 1
        """,
        (table_id,),
    )


def create_table_session(table_id: int, host_device_id: str, nickname: str = "Host") -> dict:
    """Create a new session, mark table occupied, and record host device."""
    token = secrets.token_hex(32)
    join_code = generate_join_code()

    session_id = execute_insert(
        """
        INSERT INTO table_sessions
            (table_id, session_token, host_device_id, join_code, status, started_at, last_activity_at)
        VALUES
            (%s, %s, %s, %s, 'open', NOW(), NOW())
        """,
        (table_id, token, host_device_id, join_code),
    )

    # Add host to session_devices
    execute(
        """
        INSERT INTO session_devices (session_id, device_id, nickname, is_host, joined_at)
        VALUES (%s, %s, %s, 1, NOW())
        """,
        (session_id, host_device_id, nickname or "Host"),
        commit=True,
    )

    # Mark table occupied
    execute(
        "UPDATE cafe_tables SET status = 'occupied', updated_at = NOW() WHERE id = %s",
        (table_id,),
        commit=True,
    )

    log_audit(
        actor_type="customer",
        actor_id=host_device_id,
        action="session_create",
        target_type="table_session",
        target_id=str(session_id),
        details={"table_id": table_id, "join_code": join_code},
    )

    return execute_one(
        """
        SELECT ts.*, ct.table_number, ct.label AS table_label, ct.status AS table_status
        FROM table_sessions ts
        JOIN cafe_tables ct ON ct.id = ts.table_id
        WHERE ts.id = %s
        """,
        (session_id,),
    )


def join_session(session_id: int, device_id: str, nickname: str = "Guest") -> bool:
    """Join an existing open session."""
    execute(
        """
        INSERT INTO session_devices (session_id, device_id, nickname, is_host, joined_at)
        VALUES (%s, %s, %s, 0, NOW())
        ON DUPLICATE KEY UPDATE nickname = VALUES(nickname)
        """,
        (session_id, device_id, nickname or "Guest"),
        commit=True,
    )
    execute(
        "UPDATE table_sessions SET last_activity_at = NOW() WHERE id = %s",
        (session_id,),
        commit=True,
    )
    log_audit(
        actor_type="customer",
        actor_id=device_id,
        action="session_join",
        target_type="table_session",
        target_id=str(session_id),
        details={"nickname": nickname},
    )
    return True


def close_session(session_id: int, actor_type: str = "system", actor_id: str = "system") -> bool:
    """Close a session, mark table needs_cleaning."""
    sess = execute_one("SELECT * FROM table_sessions WHERE id = %s", (session_id,))
    if not sess:
        return False

    execute(
        "UPDATE table_sessions SET status = 'closed', ended_at = NOW() WHERE id = %s",
        (session_id,),
        commit=True,
    )
    execute(
        "UPDATE cafe_tables SET status = 'needs_cleaning', updated_at = NOW() WHERE id = %s",
        (sess["table_id"],),
        commit=True,
    )
    log_audit(
        actor_type=actor_type,
        actor_id=actor_id,
        action="session_close",
        target_type="table_session",
        target_id=str(session_id),
        details={"table_id": sess["table_id"]},
    )
    return True


def move_table_session(session_id: int, target_table_number: int, staff_username: str = "staff") -> Tuple[bool, str]:
    """Transfer an open session and its orders/cart to a new table."""
    sess = execute_one("SELECT * FROM table_sessions WHERE id = %s AND status = 'open'", (session_id,))
    if not sess:
        return False, "Active sitting not found"

    target = execute_one("SELECT * FROM cafe_tables WHERE table_number = %s AND is_active = TRUE", (target_table_number,))
    if not target:
        return False, f"Target table {target_table_number} does not exist"

    if target["status"] != "available" and target["id"] != sess["table_id"]:
        return False, f"Table {target_table_number} is currently {target['status']}"

    old_table_id = sess["table_id"]
    new_table_id = target["id"]

    if old_table_id == new_table_id:
        return True, "Session is already on this table"

    # Update session table
    execute("UPDATE table_sessions SET table_id = %s, last_activity_at = NOW() WHERE id = %s", (new_table_id, session_id), commit=True)
    # Update orders table
    execute("UPDATE orders SET table_id = %s WHERE session_id = %s", (new_table_id, session_id), commit=True)
    # Update service requests
    execute("UPDATE service_requests SET table_id = %s WHERE session_id = %s", (new_table_id, session_id), commit=True)

    # Old table -> needs_cleaning; New table -> occupied
    execute("UPDATE cafe_tables SET status = 'needs_cleaning', updated_at = NOW() WHERE id = %s", (old_table_id,), commit=True)
    execute("UPDATE cafe_tables SET status = 'occupied', updated_at = NOW() WHERE id = %s", (new_table_id,), commit=True)

    log_audit(
        actor_type="staff",
        actor_id=staff_username,
        action="session_move_table",
        target_type="table_session",
        target_id=str(session_id),
        details={"from_table_id": old_table_id, "to_table_number": target_table_number, "to_table_id": new_table_id},
    )
    return True, f"Successfully moved sitting to Table {target_table_number}"
