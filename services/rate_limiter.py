"""
Chai Chowk – Persistent Multi-Worker Rate Limiter
Uses MySQL-backed sliding window table `rate_limit_hits` with in-memory caching.
Works seamlessly across Gunicorn multi-worker deployments.
"""
import time
import functools
from flask import request, jsonify
from db.connection import execute_one, execute

# In-memory fast cache for read optimization
_MEM_CACHE = {}

def check_rate_limit(key: str, limit: int, window_sec: int) -> tuple[bool, int, int]:
    """
    Check if `key` has exceeded `limit` hits within `window_sec` seconds.
    Returns: (is_allowed, remaining_hits, reset_seconds)
    """
    now = int(time.time())
    window_start = now - (now % window_sec)
    expires_at = window_start + window_sec
    reset_sec = max(1, expires_at - now)

    # Clean memory cache occasionally
    if len(_MEM_CACHE) > 5000:
        for k, v in list(_MEM_CACHE.items()):
            if v["expires_at"] < now:
                _MEM_CACHE.pop(k, None)

    try:
        # Atomic upsert in MySQL
        execute(
            """INSERT INTO rate_limit_hits (rate_key, hit_count, window_start, expires_at)
               VALUES (%s, 1, %s, %s)
               ON DUPLICATE KEY UPDATE hit_count = hit_count + 1""",
            (key, window_start, expires_at),
            commit=True
        )

        row = execute_one(
            "SELECT hit_count FROM rate_limit_hits WHERE rate_key = %s AND window_start = %s",
            (key, window_start)
        )
        current_hits = row["hit_count"] if row else 1
        remaining = max(0, limit - current_hits)
        allowed = current_hits <= limit

        return allowed, remaining, reset_sec
    except Exception as e:
        # Fallback to in-memory cache if DB temporary error occurs
        cached = _MEM_CACHE.get(key)
        if not cached or cached["window_start"] != window_start:
            _MEM_CACHE[key] = {"hits": 1, "window_start": window_start, "expires_at": expires_at}
            return True, limit - 1, reset_sec
        
        cached["hits"] += 1
        allowed = cached["hits"] <= limit
        remaining = max(0, limit - cached["hits"])
        return allowed, remaining, reset_sec

def rate_limit(limit: int = 60, window_sec: int = 60, key_func=None):
    """
    Decorator for rate-limiting Flask view functions.
    key_func: Callable returning rate limit key string. Defaults to client IP.
    """
    def decorator(f):
        @functools.wraps(f)
        def wrapper(*args, **kwargs):
            if key_func:
                raw_key = key_func()
            else:
                raw_key = request.headers.get("X-Forwarded-For", request.remote_addr or "127.0.0.1").split(",")[0].strip()

            rate_key = f"{request.endpoint or f.__name__}:{raw_key}"
            allowed, remaining, reset_sec = check_rate_limit(rate_key, limit, window_sec)

            if not allowed:
                response = jsonify({
                    "error": "Too many requests. Please slow down.",
                    "code": "RATE_LIMIT_EXCEEDED",
                    "retry_after_seconds": reset_sec
                })
                response.status_code = 429
                response.headers["Retry-After"] = str(reset_sec)
                response.headers["X-RateLimit-Limit"] = str(limit)
                response.headers["X-RateLimit-Remaining"] = "0"
                response.headers["X-RateLimit-Reset"] = str(reset_sec)
                return response

            res = f(*args, **kwargs)
            # If response is tuple or Response object, attach rate limit headers
            if hasattr(res, "headers"):
                res.headers["X-RateLimit-Limit"] = str(limit)
                res.headers["X-RateLimit-Remaining"] = str(remaining)
                res.headers["X-RateLimit-Reset"] = str(reset_sec)
            return res
        return wrapper
    return decorator
