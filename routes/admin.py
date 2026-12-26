"""
Admin routes – all protected by session-based auth + CSRF token.
GET    /api/admin/stats                – dashboard KPIs
GET    /api/admin/menu                 – full menu (including unavailable)
POST   /api/admin/menu/items           – create item
PUT    /api/admin/menu/items/<id>      – update item
DELETE /api/admin/menu/items/<id>      – delete item
GET    /api/admin/tables               – table list
POST   /api/admin/tables               – add table
GET    /api/admin/qr/<table_num>       – QR code PNG
GET    /api/admin/coupons              – coupon list
POST   /api/admin/coupons             – create coupon
GET    /api/admin/export/sales         – CSV export
POST   /api/admin/auth/login
POST   /api/admin/auth/logout
"""
import csv
import io
import os
from functools import wraps

from flask import (Blueprint, jsonify, request, session,
                   current_app, send_file, make_response)
from werkzeug.security import check_password_hash, generate_password_hash
from PIL import Image
from services.rate_limiter import rate_limit

from db.connection import execute, execute_one, execute_insert
from services.qr_service import generate_qr_png
from services.stats_service import get_dashboard_stats

bp = Blueprint("admin", __name__)


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


def _require_admin(f):
    """Decorator: reject requests that don't carry a valid admin session."""
    @wraps(f)
    def decorated(*args, **kwargs):
        if not session.get("admin_logged_in"):
            return _error("Authentication required", "UNAUTHORIZED", 401)
        return f(*args, **kwargs)
    return decorated


def _verify_csrf(f):
    """Decorator: verify X-CSRF-Token header on mutating requests."""
    @wraps(f)
    def decorated(*args, **kwargs):
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            token = request.headers.get("X-CSRF-Token", "")
            if token != session.get("csrf_token", ""):
                return _error("CSRF token invalid", "CSRF_FAILED", 403)
        return f(*args, **kwargs)
    return decorated


# ── Auth ──────────────────────────────────────────────────────────────────────

@bp.route("/admin/auth/login", methods=["POST"])
@rate_limit(limit=5, window_sec=60)
def admin_login():
    data     = request.get_json(silent=True) or {}
    username = data.get("username", "").strip()
    password = data.get("password", "")

    if not username or not password:
        return _error("username and password required", "MISSING_PARAM")

    user = execute_one(
        "SELECT * FROM admin_users WHERE username = %s AND is_active = TRUE",
        (username,),
    )
    if not user or not check_password_hash(user["password_hash"], password):
        return _error("Invalid credentials", "INVALID_CREDENTIALS", 401)

    execute(
        "UPDATE admin_users SET last_login = NOW() WHERE id = %s",
        (user["id"],), commit=True,
    )

    import secrets
    # Prevent session fixation by clearing session before storing new authentication
    session.clear()
    session["admin_logged_in"] = True
    session["admin_user_id"]   = user["id"]
    session["admin_username"]  = user["username"]
    session["admin_role"]      = user["role"]
    session["csrf_token"]      = secrets.token_hex(32)
    session.permanent          = True

    return jsonify(
        message="Login successful",
        csrf_token=session["csrf_token"],
        username=user["username"],
        role=user["role"],
    )


@bp.route("/admin/auth/logout", methods=["POST"])
def admin_logout():
    session.clear()
    return jsonify(message="Logged out")


@bp.route("/admin/auth/me")
@_require_admin
def admin_me():
    return jsonify(
        username=session.get("admin_username"),
        role=session.get("admin_role"),
        csrf_token=session.get("csrf_token"),
    )


# ── Dashboard ─────────────────────────────────────────────────────────────────

@bp.route("/admin/stats")
@_require_admin
def admin_stats():
    period = request.args.get("period", "today")
    from_date = request.args.get("from")
    to_date = request.args.get("to")
    group = request.args.get("group")
    stats = get_dashboard_stats(period=period, from_date=from_date, to_date=to_date, group_by=group)
    return jsonify(stats=stats)


@bp.route("/admin/audit-logs")
@_require_admin
def admin_audit_logs():
    limit = min(200, int(request.args.get("limit", 100)))
    rows = execute("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT %s", (limit,))
    return jsonify(logs=rows)


# ── Menu management ───────────────────────────────────────────────────────────

@bp.route("/admin/menu")
@_require_admin
def admin_menu():
    items = execute(
        """SELECT mi.*, c.name AS category_name, c.slug AS category_slug
           FROM menu_items mi
           JOIN categories c ON c.id = mi.category_id
           ORDER BY c.sort_order, mi.sort_order"""
    )
    for it in items:
        it["base_price"] = float(it["base_price"])
        if it.get("happy_hour_price"):
            it["happy_hour_price"] = float(it["happy_hour_price"])
    categories = execute(
        "SELECT * FROM categories ORDER BY sort_order"
    )
    return jsonify(items=items, categories=categories)


@bp.route("/admin/menu/items", methods=["POST"])
@_require_admin
@_verify_csrf
def create_menu_item():
    data = request.get_json(silent=True) or {}
    required = ("category_id", "name", "base_price")
    if not all(data.get(k) for k in required):
        return _error(f"Required: {required}", "MISSING_PARAM")

    image_url = (data.get("image_url") or "").strip()
    if not image_url:
        cat = execute_one("SELECT slug FROM categories WHERE id = %s", (data["category_id"],))
        cat_slug = cat["slug"] if cat else "hot-beverages"
        image_url = f"/static/images/menu/{cat_slug}.jpg"

    iid = execute_insert(
        """INSERT INTO menu_items
           (category_id, name, description, base_price, image_url, is_veg, is_vegan,
            is_gluten_free, is_nut_free, spice_level, allergens, tags,
            is_available, sort_order)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            data["category_id"], data["name"],
            data.get("description", ""),
            float(data["base_price"]),
            image_url,
            bool(data.get("is_veg", True)),
            bool(data.get("is_vegan", False)),
            bool(data.get("is_gluten_free", False)),
            bool(data.get("is_nut_free", True)),
            int(data.get("spice_level", 0)),
            data.get("allergens", ""),
            data.get("tags", ""),
            bool(data.get("is_available", True)),
            int(data.get("sort_order", 0)),
        ),
    )
    item = execute_one("SELECT * FROM menu_items WHERE id = %s", (iid,))
    item["base_price"] = float(item["base_price"])
    return jsonify(item=item), 201


@bp.route("/admin/menu/items/<int:item_id>", methods=["PUT"])
@_require_admin
@_verify_csrf
def update_menu_item(item_id: int):
    data = request.get_json(silent=True) or {}
    item = execute_one("SELECT id FROM menu_items WHERE id = %s", (item_id,))
    if not item:
        return _error("Item not found", "NOT_FOUND", 404)

    fields = {
        "name", "description", "base_price", "image_url", "is_veg", "is_vegan",
        "is_gluten_free", "is_nut_free", "spice_level", "allergens",
        "tags", "is_available", "sort_order", "category_id",
        "happy_hour_price", "happy_hour_start", "happy_hour_end",
    }
    updates, args = [], []
    for field in fields:
        if field in data:
            updates.append(f"{field} = %s")
            args.append(data[field])

    if not updates:
        return _error("Nothing to update", "NO_CHANGES")

    args.append(item_id)
    execute(
        f"UPDATE menu_items SET {', '.join(updates)} WHERE id = %s",
        tuple(args), commit=True,
    )
    updated = execute_one("SELECT * FROM menu_items WHERE id = %s", (item_id,))
    updated["base_price"] = float(updated["base_price"])
    return jsonify(item=updated)


@bp.route("/admin/upload-image", methods=["POST"])
@_require_admin
def upload_image():
    """Upload dish or drink image, sanitize with Pillow, and return local static URL."""
    if "file" not in request.files:
        return _error("No file uploaded", "NO_FILE")
    f = request.files["file"]
    if not f or f.filename == "":
        return _error("Empty filename", "EMPTY_FILE")

    # Inspect file content and re-encode to sanitized WebP format
    try:
        f_bytes = f.read()
        if len(f_bytes) > 5 * 1024 * 1024: # 5MB limit
            return _error("Image size exceeds 5MB limit", "FILE_TOO_LARGE", 400)

        image = Image.open(io.BytesIO(f_bytes))
        image.verify() # Verify image header integrity

        # Re-open for actual processing (verify() corrupts internal buffer)
        image = Image.open(io.BytesIO(f_bytes))
        if image.format not in ("PNG", "JPEG", "JPG", "WEBP", "GIF"):
            return _error("Unsupported image format", "INVALID_FORMAT", 400)

        # Convert to RGB if RGBA/P
        if image.mode in ("RGBA", "P"):
            image = image.convert("RGB")

        # Resize if dimensions excessive
        max_dim = 1600
        if max(image.size) > max_dim:
            image.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

        import secrets
        safe_name = f"dish_{secrets.token_hex(8)}.webp"
        upload_dir = os.path.join(current_app.static_folder, "uploads")
        os.makedirs(upload_dir, exist_ok=True)
        file_path = os.path.join(upload_dir, safe_name)

        image.save(file_path, "WEBP", quality=85, optimize=True)

        url = f"/static/uploads/{safe_name}"
        return jsonify(success=True, image_url=url, filename=safe_name)
    except Exception as e:
        return _error(f"Invalid image file: {str(e)}", "INVALID_IMAGE", 400)


@bp.route("/admin/menu/items/<int:item_id>", methods=["DELETE"])
@_require_admin
@_verify_csrf
def delete_menu_item(item_id: int):
    item = execute_one("SELECT id FROM menu_items WHERE id = %s", (item_id,))
    if not item:
        return _error("Item not found", "NOT_FOUND", 404)
    execute("DELETE FROM menu_items WHERE id = %s", (item_id,), commit=True)
    return jsonify(message="Item deleted")


# ── Table & QR management ─────────────────────────────────────────────────────

@bp.route("/admin/tables")
@_require_admin
def admin_tables():
    rows = execute("SELECT * FROM cafe_tables ORDER BY table_number")
    return jsonify(tables=rows)


@bp.route("/admin/tables", methods=["POST"])
@_require_admin
@_verify_csrf
def create_table():
    data = request.get_json(silent=True) or {}
    table_num = data.get("table_number")
    if not table_num:
        return _error("table_number required", "MISSING_PARAM")

    import secrets
    tid = execute_insert(
        """INSERT INTO cafe_tables (table_number, label, capacity, qr_token)
           VALUES (%s, %s, %s, %s)""",
        (table_num, data.get("label", ""), int(data.get("capacity", 4)), secrets.token_hex(32)),
    )
    table = execute_one("SELECT * FROM cafe_tables WHERE id = %s", (tid,))
    return jsonify(table=table), 201


@bp.route("/admin/qr/<int:table_num>")
@_require_admin
def get_qr(table_num: int):
    table = execute_one(
        "SELECT * FROM cafe_tables WHERE table_number = %s AND is_active = TRUE",
        (table_num,),
    )
    if not table:
        return _error("Table not found", "NOT_FOUND", 404)

    base_url = current_app.config.get("BASE_URL", "http://localhost:5000")
    url      = f"{base_url}/?table={table_num}"
    png_bytes = generate_qr_png(url, table_number=table_num)

    return send_file(
        io.BytesIO(png_bytes),
        mimetype="image/png",
        as_attachment=True,
        download_name=f"table_{table_num}_qr.png",
    )


# ── Coupons ───────────────────────────────────────────────────────────────────

@bp.route("/admin/coupons")
@_require_admin
def admin_coupons():
    rows = execute("SELECT * FROM coupons ORDER BY id DESC")
    for r in rows:
        r["discount_value"] = float(r["discount_value"])
        r["min_order_amount"] = float(r["min_order_amount"])
    return jsonify(coupons=rows)


@bp.route("/admin/coupons", methods=["POST"])
@_require_admin
@_verify_csrf
def create_coupon():
    data = request.get_json(silent=True) or {}
    required = ("code", "discount_type", "discount_value")
    if not all(data.get(k) for k in required):
        return _error(f"Required: {required}", "MISSING_PARAM")

    cid = execute_insert(
        """INSERT INTO coupons
           (code, description, discount_type, discount_value,
            min_order_amount, max_uses, valid_until, is_active, source)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            data["code"].upper().strip(),
            data.get("description", ""),
            data["discount_type"],
            float(data["discount_value"]),
            float(data.get("min_order_amount", 0)),
            data.get("max_uses"),
            data.get("valid_until"),
            bool(data.get("is_active", True)),
            data.get("source", "manual"),
        ),
    )
    coupon = execute_one("SELECT * FROM coupons WHERE id = %s", (cid,))
    return jsonify(coupon=coupon), 201


@bp.route("/admin/coupons/<int:coupon_id>", methods=["PUT"])
@_require_admin
@_verify_csrf
def update_coupon(coupon_id: int):
    data = request.get_json(silent=True) or {}
    cp = execute_one("SELECT id FROM coupons WHERE id = %s", (coupon_id,))
    if not cp:
        return _error("Coupon not found", "NOT_FOUND", 404)

    fields = {
        "code", "description", "discount_type", "discount_value",
        "min_order_amount", "max_uses", "valid_until", "is_active", "source"
    }
    updates, args = [], []
    for field in fields:
        if field in data:
            if field == "code":
                updates.append(f"{field} = %s")
                args.append(str(data[field]).upper().strip())
            elif field in ("discount_value", "min_order_amount"):
                updates.append(f"{field} = %s")
                args.append(float(data[field]))
            elif field in ("is_active",):
                updates.append(f"{field} = %s")
                args.append(bool(data[field]))
            else:
                updates.append(f"{field} = %s")
                args.append(data[field])

    if not updates:
        return _error("Nothing to update", "NO_CHANGES")

    args.append(coupon_id)
    execute(f"UPDATE coupons SET {', '.join(updates)} WHERE id = %s", tuple(args), commit=True)
    updated = execute_one("SELECT * FROM coupons WHERE id = %s", (coupon_id,))
    if updated:
        updated["discount_value"] = float(updated["discount_value"])
        updated["min_order_amount"] = float(updated["min_order_amount"])
    return jsonify(coupon=updated)


@bp.route("/admin/coupons/<int:coupon_id>", methods=["DELETE"])
@_require_admin
@_verify_csrf
def delete_coupon(coupon_id: int):
    cp = execute_one("SELECT id FROM coupons WHERE id = %s", (coupon_id,))
    if not cp:
        return _error("Coupon not found", "NOT_FOUND", 404)
    execute("DELETE FROM coupons WHERE id = %s", (coupon_id,), commit=True)
    return jsonify(message="Coupon deleted successfully")


# ── CSV export ────────────────────────────────────────────────────────────────

@bp.route("/admin/export/sales")
@_require_admin
def export_sales():
    date_from = request.args.get("from", "")
    date_to = request.args.get("to", "")
    period = request.args.get("period", "")

    from services.stats_service import resolve_date_range
    start_dt, end_dt, _ = resolve_date_range(period=period or None, from_date=date_from or None, to_date=date_to or None)

    sql = """
        SELECT
            DATE(o.placed_at) AS order_date,
            CONCAT('INV-', LPAD(o.id, 5, '0')) AS invoice_no,
            ct.table_number AS `table`,
            o.id AS order_id,
            o.subtotal,
            o.discount_amount AS discount,
            o.tax_amount AS tax,
            0.00 AS tip,
            o.total_amount AS total,
            COALESCE(o.payment_method, 'upi') AS method,
            o.status,
            COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost, mi.cost_price, 0)), 0) AS total_cost
        FROM orders o
        JOIN cafe_tables ct ON ct.id = o.table_id
        LEFT JOIN order_items oi ON oi.order_id = o.id
        LEFT JOIN menu_items mi ON mi.id = oi.item_id
        WHERE o.placed_at BETWEEN %s AND %s
          AND o.status != 'cancelled'
        GROUP BY o.id, ct.table_number
        ORDER BY o.placed_at DESC
    """
    rows = execute(sql, (start_dt, end_dt))

    output = io.StringIO()
    fieldnames = [
        "date", "invoice_no", "table", "items", "subtotal",
        "discount", "tax", "tip", "total", "method", "status", "profit"
    ]
    writer = csv.DictWriter(output, fieldnames=fieldnames)
    writer.writeheader()

    for r in rows:
        order_id = r["order_id"]
        item_rows = execute("SELECT item_name, quantity FROM order_items WHERE order_id = %s", (order_id,))
        items_str = "; ".join(f"{it['quantity']}x {it['item_name']}" for it in item_rows)

        subtotal = float(r["subtotal"])
        discount = float(r["discount"])
        tax = float(r["tax"])
        total = float(r["total"])
        cost = float(r["total_cost"])
        profit = round((subtotal - discount) - cost, 2)

        writer.writerow({
            "date": str(r["order_date"]),
            "invoice_no": r["invoice_no"],
            "table": "Home Delivery" if r["table"] == 0 else f"Table {r['table']}",
            "items": items_str,
            "subtotal": f"{subtotal:.2f}",
            "discount": f"{discount:.2f}",
            "tax": f"{tax:.2f}",
            "tip": "0.00",
            "total": f"{total:.2f}",
            "method": str(r["method"]).upper(),
            "status": r["status"],
            "profit": f"{profit:.2f}",
        })

    output.seek(0)
    response = make_response(output.getvalue())
    response.headers["Content-Type"] = "text/csv; charset=utf-8"
    response.headers["Content-Disposition"] = f"attachment; filename=sales_export_{start_dt[:10]}_to_{end_dt[:10]}.csv"
    return response


# ── Inventory & Restock Alerts ─────────────────────────────────────────────

@bp.route("/admin/inventory", methods=["GET"])
@_require_admin
def get_inventory_alerts():
    """Returns inventory items with low stock (< 10 units or is_low_stock = TRUE)."""
    rows = execute(
        """
        SELECT 
            mi.id,
            mi.name,
            c.name AS category_name,
            COALESCE(mi.stock_quantity, 0) AS stock_quantity,
            50 AS max_stock,
            mi.is_low_stock,
            mi.is_available
        FROM menu_items mi
        LEFT JOIN categories c ON c.id = mi.category_id
        WHERE mi.is_low_stock = TRUE OR COALESCE(mi.stock_quantity, 0) < 10
        ORDER BY mi.stock_quantity ASC, mi.name ASC
        """
    )
    items = []
    for r in rows:
        items.append({
            "id": r["id"],
            "name": r["name"],
            "category_name": r["category_name"] or "Cafe",
            "stock_quantity": int(r["stock_quantity"]),
            "max_stock": int(r["max_stock"]),
            "is_low_stock": bool(r["is_low_stock"]),
            "is_available": bool(r["is_available"]),
        })
    return jsonify(items=items)


@bp.route("/admin/inventory/<int:item_id>/restock", methods=["POST"])
@_require_admin
@_verify_csrf
def request_item_restock(item_id: int):
    """Logs a restock request to audit_logs and updates stock to standard capacity."""
    item = execute_one("SELECT id, name, stock_quantity FROM menu_items WHERE id = %s", (item_id,))
    if not item:
        return _error("Item not found", "NOT_FOUND", 404)

    admin_id = session.get("admin_user_id", 1)
    admin_name = session.get("admin_username", "admin")

    execute(
        "UPDATE menu_items SET stock_quantity = 50, is_low_stock = FALSE, updated_at = NOW() WHERE id = %s",
        (item_id,),
        commit=True,
    )

    details = f"Restock requested by {admin_name} for '{item['name']}' (Previous stock: {item['stock_quantity']})"
    execute_insert(
        """
        INSERT INTO audit_logs (actor_type, actor_id, action, target_type, target_id, details, created_at)
        VALUES ('staff', %s, 'RESTOCK_REQUESTED', 'menu_item', %s, %s, NOW())
        """,
        (admin_id, item_id, details),
    )

    return jsonify(
        success=True,
        message=f"Restock request logged for '{item['name']}'. Stock reset to 50 units.",
        item_id=item_id,
        new_stock=50,
    )


# ── Live Orders & Home Delivery Management ─────────────────────────────────

@bp.route("/admin/orders", methods=["GET"])
@_require_admin
def list_admin_orders():
    """Return recent & active orders for the Admin Orders tab."""
    status_filter = (request.args.get("status") or "").strip().lower()
    order_type = (request.args.get("order_type") or "").strip().lower()

    where_clauses = ["1=1"]
    params: list = []
    if status_filter and status_filter != "all":
        where_clauses.append("LOWER(o.status) = %s")
        params.append(status_filter)
    if order_type and order_type != "all":
        if order_type == "delivery":
            where_clauses.append("(o.order_type = 'delivery' OR ct.table_number = 0)")
        else:
            where_clauses.append("(o.order_type != 'delivery' AND ct.table_number > 0)")

    where_sql = " AND ".join(where_clauses)
    rows = execute(
        f"""
        SELECT o.id, CONCAT('#', o.id) AS order_number, o.order_type, o.status, o.payment_status,
               o.payment_method, o.total_amount, o.placed_at,
               o.customer_name, o.customer_phone, o.delivery_address,
               o.rider_id, r.name AS rider_name, r.phone AS rider_phone,
               ct.table_number
        FROM orders o
        JOIN cafe_tables ct ON ct.id = o.table_id
        LEFT JOIN riders r ON r.id = o.rider_id
        WHERE {where_sql}
        ORDER BY o.placed_at DESC
        LIMIT 80
        """,
        tuple(params),
    )

    for r in rows:
        r["total_amount"] = float(r["total_amount"] or 0)
        r["placed_at"] = str(r["placed_at"])
        r["table_label"] = "Home Delivery" if r["table_number"] == 0 or r["order_type"] == "delivery" else f"Table {r['table_number']}"
        items = execute(
            "SELECT item_name, quantity, line_total FROM order_items WHERE order_id = %s",
            (r["id"],),
        )
        for it in items:
            it["line_total"] = float(it["line_total"] or 0)
        r["items"] = items

    return jsonify(orders=rows)


@bp.route("/admin/orders/<int:order_id>/status", methods=["PATCH"])
@_require_admin
@_verify_csrf
def update_admin_order_status(order_id: int):
    data = request.get_json(silent=True) or {}
    new_status = (data.get("status") or "").strip().lower()
    allowed = {
        "placed", "accepted", "preparing", "ready",
        "out_for_delivery", "delivered", "served", "completed", "cancelled",
    }
    if new_status not in allowed:
        return _error(f"Invalid status. Must be one of: {', '.join(sorted(allowed))}", "INVALID_STATUS")

    order = execute_one("SELECT id, status FROM orders WHERE id = %s", (order_id,))
    if not order:
        return _error("Order not found", "NOT_FOUND", 404)

    if new_status == "delivered":
        execute(
            "UPDATE orders SET status = %s, delivered_at = NOW() WHERE id = %s",
            (new_status, order_id),
            commit=True,
        )
    else:
        execute(
            "UPDATE orders SET status = %s WHERE id = %s",
            (new_status, order_id),
            commit=True,
        )
    return jsonify(success=True, order_id=order_id, status=new_status)


