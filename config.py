import os
import secrets
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))
load_dotenv()


class Config:
    # ── Flask ────────────────────────────────────────────────────────────────
    # Strict secret key: generate ephemeral strong key if not set, avoiding default insecure keys
    _default_secret = os.environ.get("FLASK_SECRET_KEY") or os.environ.get("SECRET_KEY")
    if not _default_secret or _default_secret == "dev-insecure-key":
        _default_secret = secrets.token_hex(32)
    SECRET_KEY: str = _default_secret

    DEBUG: bool = os.environ.get("FLASK_DEBUG", "0") == "1"
    TESTING: bool = False

    # ── Cookies & Sessions (OWASP ASVS Level 1-2) ───────────────────────────
    SESSION_COOKIE_HTTPONLY: bool = True
    SESSION_COOKIE_SAMESITE: str = "Lax"
    SESSION_COOKIE_SECURE: bool = os.environ.get("FLASK_ENV") == "production"
    PERMANENT_SESSION_LIFETIME: int = 86400  # 24 hours

    # ── Database ─────────────────────────────────────────────────────────────
    DB_HOST: str = os.environ.get("DB_HOST", "localhost")
    DB_PORT: int = int(os.environ.get("DB_PORT", 3306))
    DB_USER: str = os.environ.get("DB_USER", "chaichowk")
    DB_PASSWORD: str = os.environ.get("DB_PASSWORD", "")
    DB_NAME: str = os.environ.get("DB_NAME", "chaichowk")

    # ── Application ───────────────────────────────────────────────────────────
    BASE_URL: str = os.environ.get("BASE_URL", "http://localhost:5000")
    KITCHEN_PIN: str = os.environ.get("KITCHEN_PIN", "4321")
    ADMIN_USERNAME: str = os.environ.get("ADMIN_USERNAME", "admin")
    ADMIN_PASSWORD_HASH: str = os.environ.get("ADMIN_PASSWORD_HASH", "")

    # ── AI ────────────────────────────────────────────────────────────────────
    ANTHROPIC_API_KEY: str = os.environ.get("ANTHROPIC_API_KEY", "")
    ANTHROPIC_MODEL: str = os.environ.get("ANTHROPIC_MODEL", "claude-3-haiku-20240307")
    AI_RATE_LIMIT_PER_MINUTE: int = int(os.environ.get("AI_RATE_LIMIT_PER_MINUTE", 10))

    # ── Rate limiting ─────────────────────────────────────────────────────────
    RATE_LIMIT_WINDOW: int = int(os.environ.get("RATE_LIMIT_WINDOW", 60))
    RATE_LIMIT_MAX: int = int(os.environ.get("RATE_LIMIT_MAX", 60))

    # ── Kitchen thresholds (seconds) ─────────────────────────────────────────
    KITCHEN_AMBER_THRESHOLD: int = 600   # 10 minutes
    KITCHEN_BRICK_THRESHOLD: int = 900   # 15 minutes

    # ── Game session timeout (seconds) ───────────────────────────────────────
    GAME_INVITE_TTL: int = 60
    GAME_IDLE_TTL: int = 600

    # ── Polling intervals (ms) ────────────────────────────────────────────────
    POLL_ORDERS_MS: int = int(os.environ.get("POLL_ORDERS_MS", 4000))
    POLL_GAMES_MS: int = int(os.environ.get("POLL_GAMES_MS", 1500))
    POLL_KITCHEN_MS: int = int(os.environ.get("POLL_KITCHEN_MS", 3000))

    # ── Delivery Defaults ────────────────────────────────────────────────────
    DELIVERY_MAX_RADIUS_KM: float = float(os.environ.get("DELIVERY_MAX_RADIUS_KM", 7.0))
    CAFE_LATITUDE: float = float(os.environ.get("CAFE_LATITUDE", 28.613939))
    CAFE_LONGITUDE: float = float(os.environ.get("CAFE_LONGITUDE", 77.209021))

    # ── CORS origins ─────────────────────────────────────────────────────────
    # Reject wildcard with credentials; restrict to explicit origins in production
    _cors_raw = os.environ.get("CORS_ORIGINS", "")
    if _cors_raw and _cors_raw != "*":
        CORS_ORIGINS: list[str] = [orig.strip() for orig in _cors_raw.split(",") if orig.strip()]
    else:
        CORS_ORIGINS: list[str] = ["http://localhost:5000", "http://127.0.0.1:5000", "http://localhost:5050", "http://127.0.0.1:5050"]


class DevelopmentConfig(Config):
    DEBUG = True


class ProductionConfig(Config):
    DEBUG = False
    TESTING = False


config_map: dict[str, type[Config]] = {
    "development": DevelopmentConfig,
    "production": ProductionConfig,
    "default": DevelopmentConfig,
}


def get_config() -> Config:
    env = os.environ.get("FLASK_ENV", "development")
    return config_map.get(env, DevelopmentConfig)()

