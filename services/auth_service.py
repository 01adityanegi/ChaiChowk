"""
Chai Chowk – Authentication & Session Management Service
Features:
- Short-lived Access Token (15 min) in HttpOnly, Secure, SameSite=Lax cookie
- Rotating Refresh Token (7 days) stored hashed (SHA256) in customer_auth_tokens
- Revoke-all mechanism on suspicious activity / full logout
- Wallet ledger balance helpers (integer paise)
- Decorators: @customer_required, @optional_customer, @staff_required, @admin_required
"""
import os
import hmac
import hashlib
import secrets
import json
import base64
from datetime import datetime, timedelta
from functools import wraps
from flask import request, jsonify, g, session, make_response
from config import Config
from db.connection import execute_one, execute, execute_insert

ACCESS_TOKEN_LIFETIME = timedelta(minutes=15)
REFRESH_TOKEN_LIFETIME = timedelta(days=7)

# ── 1. Cryptographic Token Generation ──────────────────────────────────────────

def _sign_payload(payload_bytes: bytes) -> str:
    return hmac.new(Config.SECRET_KEY.encode("utf-8"), payload_bytes, hashlib.sha256).hexdigest()

def create_access_token(customer_id: int, phone: str) -> str:
    """Create signed access token valid for 15 minutes."""
    exp = int((datetime.now() + ACCESS_TOKEN_LIFETIME).timestamp())
    payload = {
        "sub": customer_id,
        "phone": phone,
        "exp": exp,
        "type": "access"
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    sig = _sign_payload(raw)
    b64_payload = base64.urlsafe_b64encode(raw).decode("utf-8").rstrip("=")
    return f"{b64_payload}.{sig}"

def verify_access_token(token_str: str) -> dict | None:
    """Verify signed access token and return payload if valid and not expired."""
    if not token_str or "." not in token_str:
        return None
    try:
        parts = token_str.split(".")
        if len(parts) != 2:
            return None
        b64_payload, sig = parts
        # Padding
        padded = b64_payload + "=" * (-len(b64_payload) % 4)
        raw = base64.urlsafe_b64decode(padded)
        expected_sig = _sign_payload(raw)
        if not hmac.compare_digest(expected_sig, sig):
            return None
        payload = json.loads(raw.decode("utf-8"))
        if payload.get("exp", 0) < int(datetime.now().timestamp()):
            return None
        return payload
    except Exception:
        return None

def create_refresh_token(customer_id: int, device_info: str = None, ip: str = None) -> str:
    """Generate secure random refresh token and persist hashed in customer_auth_tokens."""
    raw_token = secrets.token_urlsafe(48)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    expires_at = datetime.now() + REFRESH_TOKEN_LIFETIME

    execute_insert(
        """INSERT INTO customer_auth_tokens (customer_id, token_hash, device_info, ip_address, expires_at)
           VALUES (%s, %s, %s, %s, %s)""",
        (customer_id, token_hash, device_info, ip, expires_at)
    )
    return raw_token

def rotate_refresh_token(raw_refresh_token: str, ip: str = None) -> tuple[str, str, int] | None:
    """
    Validate refresh token, revoke old one, and issue fresh access + refresh tokens.
    Returns (new_access_token, new_refresh_token, customer_id) or None.
    """
    if not raw_refresh_token:
        return None
    token_hash = hashlib.sha256(raw_refresh_token.encode("utf-8")).hexdigest()
    now = datetime.now()

    row = execute_one(
        """SELECT * FROM customer_auth_tokens 
           WHERE token_hash = %s AND revoked_at IS NULL AND expires_at > %s""",
        (token_hash, now)
    )
    if not row:
        return None

    customer_id = row["customer_id"]
    cust = execute_one("SELECT * FROM customers WHERE id = %s AND is_active = TRUE", (customer_id,))
    if not cust:
        return None

    # Revoke old refresh token (Token Rotation pattern)
    execute("UPDATE customer_auth_tokens SET revoked_at = %s WHERE id = %s", (now, row["id"]), commit=True)

    # Issue new pair
    new_access = create_access_token(customer_id, cust["phone"])
    new_refresh = create_refresh_token(customer_id, row.get("device_info"), ip)

    return new_access, new_refresh, customer_id

def revoke_all_customer_tokens(customer_id: int):
    """Revoke all refresh tokens for customer (e.g. on password change or suspicious activity)."""
    execute(
        "UPDATE customer_auth_tokens SET revoked_at = %s WHERE customer_id = %s AND revoked_at IS NULL",
        (datetime.now(), customer_id),
        commit=True
    )

# ── 2. Cookie Management Helpers ───────────────────────────────────────────────

def set_auth_cookies(response, access_token: str, refresh_token: str = None):
    """Set secure HttpOnly cookies on response object."""
    is_secure = not Config.DEBUG and os.getenv("FLASK_ENV") != "development"
    # Access token cookie (15 mins)
    response.set_cookie(
        "cc_access_token",
        access_token,
        max_age=15 * 60,
        httponly=True,
        secure=is_secure,
        samesite="Lax",
        path="/"
    )
    if refresh_token:
        # Refresh token cookie (7 days)
        response.set_cookie(
            "cc_refresh_token",
            refresh_token,
            max_age=7 * 24 * 60 * 60,
            httponly=True,
            secure=is_secure,
            samesite="Lax",
            path="/"
        )
    return response

def clear_auth_cookies(response):
    """Clear all auth cookies on logout."""
    response.delete_cookie("cc_access_token", path="/")
    response.delete_cookie("cc_refresh_token", path="/")
    return response

# ── 3. Customer Profile & Wallet Helpers ───────────────────────────────────────

def get_customer_wallet_balance_paise(customer_id: int) -> int:
    """Calculate authoritative integer paise balance from ledger."""
    row = execute_one(
        """SELECT balance_after_paise FROM wallet_ledger 
           WHERE customer_id = %s ORDER BY id DESC LIMIT 1""",
        (customer_id,)
    )
    return row["balance_after_paise"] if row else 0

def add_wallet_entry(customer_id: int, amount_paise: int, tx_type: str, description: str, ref_type: str = None, ref_id: str = None) -> int:
    """Append a wallet transaction and return new balance in paise."""
    current_bal = get_customer_wallet_balance_paise(customer_id)
    new_bal = current_bal + amount_paise
    if new_bal < 0:
        raise ValueError("Insufficient wallet balance.")
    execute_insert(
        """INSERT INTO wallet_ledger (customer_id, amount_paise, balance_after_paise, transaction_type, reference_type, reference_id, description)
           VALUES (%s, %s, %s, %s, %s, %s, %s)""",
        (customer_id, amount_paise, new_bal, tx_type, ref_type, ref_id, description)
    )
    return new_bal

# ── 4. Decorators & RBAC Guards ────────────────────────────────────────────────

def get_current_customer() -> dict | None:
    """Inspect request cookies or Authorization header to resolve authenticated customer."""
    token = request.cookies.get("cc_access_token")
    if not token and request.headers.get("Authorization"):
        auth_hdr = request.headers.get("Authorization", "")
        if auth_hdr.startswith("Bearer "):
            token = auth_hdr.split("Bearer ", 1)[1].strip()

    payload = verify_access_token(token) if token else None

    # If access token expired, try transparent rotation via refresh cookie
    if not payload and request.cookies.get("cc_refresh_token"):
        ip = request.headers.get("X-Forwarded-For", request.remote_addr or "127.0.0.1").split(",")[0].strip()
        rotation_res = rotate_refresh_token(request.cookies.get("cc_refresh_token"), ip)
        if rotation_res:
            new_access, new_refresh, cust_id = rotation_res
            payload = verify_access_token(new_access)
            g._new_auth_cookies = (new_access, new_refresh)

    if payload:
        cust = execute_one("SELECT * FROM customers WHERE id = %s AND is_active = TRUE", (payload["sub"],))
        return cust
    return None

def customer_required(f):
    """Endpoint requires authenticated customer."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        cust = get_current_customer()
        if not cust:
            return jsonify({"error": "Authentication required. Please log in with phone OTP.", "code": "UNAUTHORIZED"}), 401
        g.customer = cust
        response = f(*args, **kwargs)
        # If tokens were rotated, attach updated cookies
        if hasattr(g, "_new_auth_cookies") and hasattr(response, "set_cookie"):
            set_auth_cookies(response, g._new_auth_cookies[0], g._new_auth_cookies[1])
        return response
    return wrapper

def optional_customer(f):
    """Injects g.customer if logged in, else None (e.g. for guest dine-in)."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        g.customer = get_current_customer()
        response = f(*args, **kwargs)
        if hasattr(g, "_new_auth_cookies") and hasattr(response, "set_cookie"):
            set_auth_cookies(response, g._new_auth_cookies[0], g._new_auth_cookies[1])
        return response
    return wrapper

def staff_required(f):
    """Guards floor operations and staff endpoints."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        # 1. Check admin session
        if session.get("admin_logged_in") or session.get("staff_authenticated"):
            return f(*args, **kwargs)
        # 2. Check X-Staff-Secret or X-Kitchen-Pin header
        staff_pin = request.headers.get("X-Staff-Pin") or request.headers.get("X-Kitchen-Pin")
        if staff_pin and staff_pin.strip() == Config.KITCHEN_PIN:
            return f(*args, **kwargs)
        return jsonify({"error": "Staff authorization required.", "code": "FORBIDDEN"}), 403
    return wrapper
