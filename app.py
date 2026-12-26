"""
ChaiChowk – Flask application factory.

Blueprint registration order matters for URL priority; keep it stable.
Enforces:
- Cache-Control: no-store on all /api/ endpoints
- GET /api/health health check with DB connectivity & IST timestamp
- Dedicated staff floor route (/staff/floor)
"""
from __future__ import annotations

import os
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

from flask import Flask, jsonify, render_template, request
from flask_cors import CORS

# Ensure the project root is on sys.path when this file is run directly.
sys.path.insert(0, os.path.dirname(__file__))

from config import get_config
from db.connection import close_db, execute_one


def create_app(cfg=None) -> Flask:
    app = Flask(
        __name__,
        static_folder="static",
        template_folder="templates",
    )

    # ── Load configuration ────────────────────────────────────────────────────
    resolved_cfg = cfg or get_config()
    app.config.from_object(resolved_cfg)
    app.secret_key = resolved_cfg.SECRET_KEY

    # ── CORS ──────────────────────────────────────────────────────────────────
    CORS(
        app,
        resources={r"/api/*": {"origins": resolved_cfg.CORS_ORIGINS}},
        supports_credentials=True,
    )

    # ── Teardown ──────────────────────────────────────────────────────────────
    app.teardown_appcontext(close_db)

    # ── Security & Cache Headers on /api/ and responses ──────────────────────
    @app.after_request
    def set_security_and_cache_headers(response):
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"

        # OWASP ASVS Standard Security Headers
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(self), geolocation=(self), microphone=()"

        # Content Security Policy (allows local assets, SVG sprites, map tiles, and Google Fonts)
        csp_directives = [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
            "font-src 'self' https://fonts.gstatic.com data:",
            "img-src 'self' data: https: blob: *",
            "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'"
        ]
        response.headers["Content-Security-Policy"] = "; ".join(csp_directives)

        if not app.debug:
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

        return response

    # ── Register blueprints ───────────────────────────────────────────────────
    from routes.auth    import auth_bp
    from routes.menu    import bp as menu_bp
    from routes.cart    import bp as cart_bp
    from routes.orders  import bp as orders_bp
    from routes.service import bp as service_bp
    from routes.ai      import bp as ai_bp
    from routes.arena   import bp as arena_bp
    from routes.kitchen import bp as kitchen_bp
    from routes.admin   import bp as admin_bp
    from routes.delivery import bp as delivery_bp

    app.register_blueprint(auth_bp) # /api/v1/auth
    app.register_blueprint(menu_bp,    url_prefix="/api")
    app.register_blueprint(cart_bp,    url_prefix="/api")
    app.register_blueprint(orders_bp,  url_prefix="/api")
    app.register_blueprint(service_bp, url_prefix="/api")
    app.register_blueprint(ai_bp,      url_prefix="/api")
    app.register_blueprint(arena_bp,   url_prefix="/api")
    app.register_blueprint(kitchen_bp, url_prefix="/api")
    app.register_blueprint(admin_bp,   url_prefix="/api")
    app.register_blueprint(delivery_bp, url_prefix="/api")

    # ── Health check ──────────────────────────────────────────────────────────
    @app.route("/api/health")
    def health_check():
        db_ok = False
        db_err = None
        try:
            res = execute_one("SELECT 1 AS ok")
            db_ok = bool(res and res.get("ok") == 1)
        except Exception as ex:
            db_err = str(ex)

        ist_now = datetime.now(ZoneInfo("Asia/Kolkata"))
        status_code = 200 if db_ok else 503
        return jsonify(
            status="healthy" if db_ok else "unhealthy",
            database={"connected": db_ok, "error": db_err},
            server_time_ist=ist_now.strftime("%Y-%m-%d %H:%M:%S %Z"),
            timezone="Asia/Kolkata",
        ), status_code

    # ── Favicon route ─────────────────────────────────────────────────────────
    @app.route("/favicon.ico")
    def favicon():
        from flask import Response
        svg_favicon = """<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='#C8773E'><path d='M18 8h1a4 4 0 0 1 0 8h-1M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z'/><line x1='6' y1='1' x2='6' y2='4'/><line x1='10' y1='1' x2='10' y2='4'/><line x1='14' y1='1' x2='14' y2='4'/></svg>"""
        return Response(svg_favicon, mimetype="image/svg+xml")

    # ── Page routes ───────────────────────────────────────────────────────────
    @app.route("/", defaults={"table": None})
    @app.route("/<int:table>")
    def index(table):
        """Customer-facing entry point."""
        return render_template("index.html")

    @app.route("/menu")
    def menu_page():
        return render_template("index.html")

    @app.route("/kitchen")
    def kitchen_page():
        return render_template("kitchen.html")

    @app.route("/staff/floor")
    def floor_page():
        return render_template("floor.html")

    @app.route("/rider")
    def rider_page():
        return render_template("rider.html")

    @app.route("/qr")
    def qr_page():
        return render_template("qr.html")

    @app.route("/admin", defaults={"path": ""})
    @app.route("/admin/<path:path>")
    def admin_page(path):
        return render_template("admin.html")

    @app.route("/login")
    def login_page():
        return render_template("login.html")

    @app.route("/styleguide")
    def styleguide_page():
        return render_template("styleguide.html")

    # ── Global error handlers ─────────────────────────────────────────────────
    @app.errorhandler(404)
    def not_found(e):
        if _wants_json():
            return jsonify(error="Not found", code="NOT_FOUND"), 404
        return render_template("404.html"), 404

    @app.errorhandler(405)
    def method_not_allowed(e):
        return jsonify(error="Method not allowed", code="METHOD_NOT_ALLOWED"), 405

    @app.errorhandler(500)
    def internal_error(e):
        return jsonify(error="Internal server error", code="INTERNAL_ERROR"), 500

    @app.errorhandler(429)
    def rate_limited(e):
        return jsonify(error="Rate limit exceeded", code="RATE_LIMITED"), 429

    return app


def _wants_json() -> bool:
    from flask import request
    best = request.accept_mimetypes.best_match(["application/json", "text/html"])
    return best == "application/json"


if __name__ == "__main__":
    application = create_app()
    port = int(os.environ.get("PORT", 5050))
    application.run(host="0.0.0.0", port=port, debug=True)
