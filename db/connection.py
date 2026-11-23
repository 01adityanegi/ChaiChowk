import threading
from typing import Optional
import pymysql
import pymysql.cursors
from config import get_config

_cfg = get_config()

# Thread-local storage gives each request thread its own connection,
# which is safe without a full connection-pool library.
_local = threading.local()


def get_db() -> pymysql.connections.Connection:
    """Return (or lazily open) the per-thread MySQL connection."""
    conn: Optional[pymysql.connections.Connection] = getattr(_local, "conn", None)

    if conn is None or not conn.open:
        conn = pymysql.connect(
            host=_cfg.DB_HOST,
            port=_cfg.DB_PORT,
            user=_cfg.DB_USER,
            password=_cfg.DB_PASSWORD,
            database=_cfg.DB_NAME,
            charset="utf8mb4",
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=False,
            connect_timeout=10,
        )
        _local.conn = conn

    return conn


def close_db(e=None) -> None:
    """Close the per-thread connection if open.  Called via teardown_appcontext."""
    conn: Optional[pymysql.connections.Connection] = getattr(_local, "conn", None)
    if conn and conn.open:
        conn.close()
    _local.conn = None


def execute(
    sql: str,
    args: Optional[tuple | list | dict] = None,
    *,
    commit: bool = False,
    many: bool = False,
) -> list[dict]:
    """
    Run a parameterised query and return all rows as dicts.

    Parameters
    ----------
    sql    : Parameterised SQL string (use %s placeholders).
    args   : Query parameters (tuple, list, or dict).
    commit : When True, commit the transaction after execution.
    many   : When True, use executemany (args must be a list of tuples).
    """
    conn = get_db()
    try:
        with conn.cursor() as cur:
            if many:
                cur.executemany(sql, args)
            else:
                cur.execute(sql, args)
            rows = cur.fetchall() or []
        if commit:
            conn.commit()
        return rows
    except Exception:
        conn.rollback()
        raise


def execute_one(
    sql: str,
    args: Optional[tuple | list | dict] = None,
    *,
    commit: bool = False,
) -> Optional[dict]:
    """Convenience wrapper – returns the first row or None."""
    rows = execute(sql, args, commit=commit)
    return rows[0] if rows else None


def execute_insert(
    sql: str,
    args: Optional[tuple | list | dict] = None,
) -> int:
    """Run an INSERT, commit, and return the new lastrowid."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute(sql, args)
            last_id: int = cur.lastrowid
        conn.commit()
        return last_id
    except Exception:
        conn.rollback()
        raise

