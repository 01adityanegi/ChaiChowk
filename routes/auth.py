"""
Chai Chowk – Multi-Channel Customer Authentication & Profile Routes
Endpoints:
  POST /api/v1/auth/otp/send       - Send 6-digit OTP to mobile
  POST /api/v1/auth/otp/verify     - Verify OTP, issue HttpOnly access/refresh tokens
  POST /api/v1/auth/token/refresh  - Rotate refresh token, issue fresh access token
  POST /api/v1/auth/logout         - Revoke session, clear auth cookies
  GET  /api/v1/auth/me             - Current user profile, addresses, stamps, wallet balance
  PUT  /api/v1/auth/profile        - Update customer name and email
  GET  /api/v1/auth/addresses      - Get saved delivery addresses
  POST /api/v1/auth/addresses      - Add new delivery address
  DELETE /api/v1/auth/addresses/<id> - Delete saved address
  GET  /api/v1/auth/wallet/ledger  - Integer paise transaction ledger
"""
from flask import Blueprint, request, jsonify, make_response, g
from services.otp_service import send_otp, verify_otp, normalize_phone
from services.auth_service import (
    create_access_token, create_refresh_token, rotate_refresh_token,
    set_auth_cookies, clear_auth_cookies, customer_required, optional_customer,
    get_customer_wallet_balance_paise, revoke_all_customer_tokens
)
from services.rate_limiter import rate_limit
from db.connection import execute_one, execute, execute_insert

auth_bp = Blueprint("auth_bp", __name__, url_prefix="/api/v1/auth")

@auth_bp.route("/otp/send", methods=["POST"])
@rate_limit(limit=5, window_sec=60) # Max 5 OTP requests per minute per IP
def api_send_otp():
    data = request.get_json(silent=True) or {}
    phone = data.get("phone", "").strip()
    purpose = data.get("purpose", "login").strip()
    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "127.0.0.1").split(",")[0].strip()

    if not phone:
        return jsonify({"error": "Phone number is required.", "code": "MISSING_PHONE"}), 400

    result = send_otp(phone=phone, purpose=purpose, ip=ip)
    if not result.get("success"):
        return jsonify(result), 400
    return jsonify(result), 200

@auth_bp.route("/otp/verify", methods=["POST"])
@rate_limit(limit=10, window_sec=60) # Max 10 verify attempts per minute per IP
def api_verify_otp():
    data = request.get_json(silent=True) or {}
    phone = data.get("phone", "").strip()
    otp_code = data.get("otp", "").strip()
    purpose = data.get("purpose", "login").strip()
    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "127.0.0.1").split(",")[0].strip()
    device_info = request.headers.get("User-Agent", "Web")[:250]

    if not phone or not otp_code:
        return jsonify({"error": "Phone and OTP are required.", "code": "MISSING_FIELDS"}), 400

    result = verify_otp(phone=phone, otp_code=otp_code, purpose=purpose)
    if not result.get("success"):
        return jsonify(result), 400

    customer = result["customer"]
    customer_id = customer["id"]

    # Issue access and refresh tokens
    access_token = create_access_token(customer_id, customer["phone"])
    refresh_token = create_refresh_token(customer_id, device_info=device_info, ip=ip)

    # Attach wallet balance
    wallet_paise = get_customer_wallet_balance_paise(customer_id)

    response = make_response(jsonify({
        "success": True,
        "message": "Login successful.",
        "is_new_customer": result.get("is_new_customer", False),
        "customer": {
            "id": customer["id"],
            "phone": customer["phone"],
            "name": customer["name"],
            "email": customer["email"],
            "chai_card_stamps": customer["chai_card_stamps"],
            "referral_code": customer["referral_code"],
            "wallet_balance_paise": wallet_paise,
            "wallet_balance_rupees": round(wallet_paise / 100.0, 2)
        }
    }))

    # Set secure HttpOnly cookies
    set_auth_cookies(response, access_token, refresh_token)
    return response, 200

@auth_bp.route("/token/refresh", methods=["POST"])
def api_refresh_token():
    refresh_token = request.cookies.get("cc_refresh_token")
    if not refresh_token:
        # Fallback to JSON body if requested
        data = request.get_json(silent=True) or {}
        refresh_token = data.get("refresh_token")

    if not refresh_token:
        return jsonify({"error": "Refresh token missing.", "code": "MISSING_REFRESH_TOKEN"}), 401

    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "127.0.0.1").split(",")[0].strip()
    rotation = rotate_refresh_token(refresh_token, ip)
    if not rotation:
        response = make_response(jsonify({"error": "Session expired or invalid. Please log in again.", "code": "SESSION_EXPIRED"}), 401)
        clear_auth_cookies(response)
        return response

    new_access, new_refresh, _ = rotation
    response = make_response(jsonify({"success": True, "message": "Token refreshed."}))
    set_auth_cookies(response, new_access, new_refresh)
    return response, 200

@auth_bp.route("/logout", methods=["POST"])
@optional_customer
def api_logout():
    if g.customer:
        revoke_all_customer_tokens(g.customer["id"])
    response = make_response(jsonify({"success": True, "message": "Logged out successfully."}))
    clear_auth_cookies(response)
    return response, 200

@auth_bp.route("/me", methods=["GET"])
@customer_required
def api_get_me():
    cust = g.customer
    wallet_paise = get_customer_wallet_balance_paise(cust["id"])

    # Fetch addresses
    addresses = execute(
        "SELECT * FROM customer_addresses WHERE customer_id = %s ORDER BY is_default DESC, id DESC",
        (cust["id"],)
    )

    return jsonify({
        "customer": {
            "id": cust["id"],
            "phone": cust["phone"],
            "name": cust["name"],
            "email": cust["email"],
            "chai_card_stamps": cust["chai_card_stamps"],
            "referral_code": cust["referral_code"],
            "wallet_balance_paise": wallet_paise,
            "wallet_balance_rupees": round(wallet_paise / 100.0, 2),
            "addresses": addresses
        }
    }), 200

@auth_bp.route("/profile", methods=["PUT"])
@customer_required
def api_update_profile():
    cust = g.customer
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip()

    updates = []
    params = []
    if name:
        updates.append("name = %s")
        params.append(name[:100])
    if email:
        updates.append("email = %s")
        params.append(email[:120])

    if not updates:
        return jsonify({"error": "Nothing to update.", "code": "NO_CHANGES"}), 400

    params.append(cust["id"])
    execute(f"UPDATE customers SET {', '.join(updates)} WHERE id = %s", tuple(params), commit=True)
    updated = execute_one("SELECT * FROM customers WHERE id = %s", (cust["id"],))

    return jsonify({
        "success": True,
        "message": "Profile updated successfully.",
        "customer": {
            "id": updated["id"],
            "phone": updated["phone"],
            "name": updated["name"],
            "email": updated["email"],
            "chai_card_stamps": updated["chai_card_stamps"],
            "referral_code": updated["referral_code"]
        }
    }), 200

@auth_bp.route("/addresses", methods=["GET"])
@customer_required
def api_get_addresses():
    addresses = execute(
        "SELECT * FROM customer_addresses WHERE customer_id = %s ORDER BY is_default DESC, id DESC",
        (g.customer["id"],)
    )
    return jsonify({"addresses": addresses}), 200

@auth_bp.route("/addresses", methods=["POST"])
@customer_required
def api_add_address():
    cust_id = g.customer["id"]
    data = request.get_json(silent=True) or {}

    house_flat = (data.get("house_flat") or "").strip()
    landmark = (data.get("landmark") or "").strip()
    address_line = (data.get("address_line") or "").strip()
    label = data.get("label", "Home")
    if label not in ("Home", "Work", "Other"):
        label = "Home"

    try:
        lat = float(data.get("latitude", 0))
        lng = float(data.get("longitude", 0))
    except (ValueError, TypeError):
        return jsonify({"error": "Valid latitude and longitude required.", "code": "INVALID_COORDS"}), 400

    if not house_flat or not address_line:
        return jsonify({"error": "House/flat number and address line are required.", "code": "MISSING_ADDRESS"}), 400

    delivery_instructions = (data.get("delivery_instructions") or "").strip()[:255]
    is_default = bool(data.get("is_default", False))

    if is_default:
        execute("UPDATE customer_addresses SET is_default = FALSE WHERE customer_id = %s", (cust_id,), commit=True)

    addr_id = execute_insert(
        """INSERT INTO customer_addresses 
           (customer_id, label, house_flat, landmark, address_line, latitude, longitude, delivery_instructions, is_default)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
        (cust_id, label, house_flat, landmark, address_line, lat, lng, delivery_instructions, is_default)
    )

    new_addr = execute_one("SELECT * FROM customer_addresses WHERE id = %s", (addr_id,))
    return jsonify({"success": True, "address": new_addr}), 201

@auth_bp.route("/addresses/<int:addr_id>", methods=["DELETE"])
@customer_required
def api_delete_address(addr_id):
    execute("DELETE FROM customer_addresses WHERE id = %s AND customer_id = %s", (addr_id, g.customer["id"]), commit=True)
    return jsonify({"success": True, "message": "Address deleted."}), 200

@auth_bp.route("/wallet/ledger", methods=["GET"])
@customer_required
def api_get_wallet_ledger():
    ledger = execute(
        """SELECT id, amount_paise, balance_after_paise, transaction_type, reference_type, description, created_at 
           FROM wallet_ledger WHERE customer_id = %s ORDER BY id DESC LIMIT 50""",
        (g.customer["id"],)
    )
    current_balance_paise = get_customer_wallet_balance_paise(g.customer["id"])
    return jsonify({
        "balance_paise": current_balance_paise,
        "balance_rupees": round(current_balance_paise / 100.0, 2),
        "ledger": ledger
    }), 200
