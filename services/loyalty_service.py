"""
Review Coupon & 6-Coupon Free Coffee Loyalty Service for ChaiChowk.

Flow:
1. Customer places an order and waits until it is processed
   (status in: ready, out_for_delivery, served, delivered).
2. Customer submits a review for a dish or drink in that order.
3. Customer receives 1 Review Coupon (e.g. REV-XXXXXX) and +1 stamp.
4. On reaching 6 coupons/stamps, 6 stamps convert into a Free Coffee reward
   (FREECOFFEE-XXXXXX, redeemable for a free signature coffee in the cart).
"""
from __future__ import annotations

import secrets
from typing import Optional

from db.connection import execute, execute_insert, execute_one

PROCESSED_ORDER_STATUSES = ("ready", "out_for_delivery", "served", "delivered")
STAMPS_FOR_FREE_COFFEE = 6
REVIEW_COUPON_VALUE = 25.00
FREE_COFFEE_MAX_VALUE = 180.00
DEFAULT_FREE_COFFEE_ITEM_ID = 2  # Cappuccino (₹160)


def ensure_loyalty_tables() -> None:
    """Create loyalty tables if they do not yet exist."""
    execute(
        """
        CREATE TABLE IF NOT EXISTS review_loyalty_wallets (
            device_uuid           VARCHAR(64) PRIMARY KEY,
            stamps                INT UNSIGNED NOT NULL DEFAULT 0,
            total_reviews         INT UNSIGNED NOT NULL DEFAULT 0,
            free_coffees_unlocked INT UNSIGNED NOT NULL DEFAULT 0,
            updated_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
                                  ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """,
        commit=True,
    )
    execute(
        """
        CREATE TABLE IF NOT EXISTS review_coupons (
            id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            device_uuid     VARCHAR(64) NOT NULL,
            code            VARCHAR(40) NOT NULL UNIQUE,
            coupon_type     ENUM('review_discount','free_coffee') NOT NULL DEFAULT 'review_discount',
            discount_value  DECIMAL(8,2) NOT NULL,
            order_id        INT UNSIGNED DEFAULT NULL,
            order_item_id   INT UNSIGNED DEFAULT NULL,
            item_id         INT UNSIGNED DEFAULT NULL,
            is_redeemed     BOOLEAN NOT NULL DEFAULT FALSE,
            created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_device (device_uuid),
            INDEX idx_code (code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """,
        commit=True,
    )


def _generate_code(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(3).upper()}"


def _ensure_wallet(device_uuid: str) -> dict:
    ensure_loyalty_tables()
    wallet = execute_one(
        "SELECT * FROM review_loyalty_wallets WHERE device_uuid = %s",
        (device_uuid,),
    )
    if not wallet:
        execute(
            """
            INSERT INTO review_loyalty_wallets (device_uuid, stamps, total_reviews, free_coffees_unlocked)
            VALUES (%s, 0, 0, 0)
            ON DUPLICATE KEY UPDATE device_uuid = device_uuid
            """,
            (device_uuid,),
            commit=True,
        )
        wallet = execute_one(
            "SELECT * FROM review_loyalty_wallets WHERE device_uuid = %s",
            (device_uuid,),
        )
    return wallet


def get_loyalty_status(device_uuid: str) -> dict:
    """Return current stamp progress, free coffees available, and active coupons."""
    wallet = _ensure_wallet(device_uuid)
    rows = execute(
        """
        SELECT rc.id, rc.code, rc.coupon_type, rc.discount_value, rc.is_redeemed, rc.created_at,
               c.times_used, c.max_uses
        FROM review_coupons rc
        LEFT JOIN coupons c ON c.code = rc.code
        WHERE rc.device_uuid = %s
        ORDER BY rc.created_at DESC
        LIMIT 30
        """,
        (device_uuid,),
    )
    coupons = []
    free_coffee_coupons = []
    for r in rows:
        used = bool(r["is_redeemed"]) or (r.get("max_uses") is not None and int(r.get("times_used") or 0) >= int(r["max_uses"]))
        entry = {
            "id": r["id"],
            "code": r["code"],
            "coupon_type": r["coupon_type"],
            "discount_value": float(r["discount_value"]),
            "is_redeemed": used,
            "created_at": str(r["created_at"]),
        }
        coupons.append(entry)
        if not used and r["coupon_type"] == "free_coffee":
            free_coffee_coupons.append(entry)

    return {
        "device_uuid": device_uuid,
        "stamps": int(wallet["stamps"]),
        "stamps_needed": STAMPS_FOR_FREE_COFFEE,
        "total_reviews": int(wallet["total_reviews"]),
        "free_coffees_unlocked": int(wallet["free_coffees_unlocked"]),
        "available_free_coffees": len(free_coffee_coupons),
        "free_coffee_coupons": free_coffee_coupons,
        "coupons": [c for c in coupons if not c["is_redeemed"]],
        "all_coupons": coupons,
    }


def record_review_and_reward(
    *,
    device_uuid: str,
    table_id: int,
    order_id: int,
    order_item_id: int,
    item_id: int,
    score: int,
    comment: str,
) -> dict:
    """Save a dish/drink review, grant 1 coupon, and unlock a free coffee every 6 coupons."""
    ensure_loyalty_tables()
    _ensure_wallet(device_uuid)

    # Prevent duplicate review for the same order_item_id
    existing = execute_one(
        "SELECT id FROM ratings WHERE order_item_id = %s",
        (order_item_id,),
    )
    if existing:
        raise ValueError("This item has already been reviewed")

    rating_id = execute_insert(
        """
        INSERT INTO ratings (order_item_id, item_id, table_id, device_uuid, score, comment, rated_at)
        VALUES (%s, %s, %s, %s, %s, %s, NOW())
        """,
        (order_item_id, item_id, table_id, device_uuid, score, comment or None),
    )
    execute("UPDATE order_items SET is_rated = 1 WHERE id = %s", (order_item_id,), commit=True)

    # 1. Grant 1 review coupon
    rev_code = _generate_code("REV")
    execute_insert(
        """
        INSERT INTO coupons
            (code, description, discount_type, discount_value, min_order_amount, max_uses, is_active, source)
        VALUES (%s, %s, 'flat', %s, 99.00, 1, TRUE, 'manual')
        """,
        (rev_code, "Review Reward: ₹25 off your next order", REVIEW_COUPON_VALUE),
    )
    execute_insert(
        """
        INSERT INTO review_coupons
            (device_uuid, code, coupon_type, discount_value, order_id, order_item_id, item_id)
        VALUES (%s, %s, 'review_discount', %s, %s, %s, %s)
        """,
        (device_uuid, rev_code, REVIEW_COUPON_VALUE, order_id, order_item_id, item_id),
    )

    # 2. Increment stamps and check for 6-coupon Free Coffee milestone
    execute(
        """
        UPDATE review_loyalty_wallets
        SET stamps = stamps + 1,
            total_reviews = total_reviews + 1
        WHERE device_uuid = %s
        """,
        (device_uuid,),
        commit=True,
    )
    wallet = execute_one(
        "SELECT * FROM review_loyalty_wallets WHERE device_uuid = %s",
        (device_uuid,),
    )

    free_coffee_code: Optional[str] = None
    if int(wallet["stamps"]) >= STAMPS_FOR_FREE_COFFEE:
        free_coffee_code = _generate_code("FREECOFFEE")
        execute_insert(
            """
            INSERT INTO coupons
                (code, description, discount_type, discount_value, min_order_amount, max_uses, is_active, source)
            VALUES (%s, %s, 'flat', %s, 0.00, 1, TRUE, 'game_reward')
            """,
            (free_coffee_code, "6-Review Milestone: Free Coffee!", FREE_COFFEE_MAX_VALUE),
        )
        execute_insert(
            """
            INSERT INTO review_coupons
                (device_uuid, code, coupon_type, discount_value, order_id, order_item_id, item_id)
            VALUES (%s, %s, 'free_coffee', %s, %s, %s, %s)
            """,
            (device_uuid, free_coffee_code, FREE_COFFEE_MAX_VALUE, order_id, order_item_id, item_id),
        )
        execute(
            """
            UPDATE review_loyalty_wallets
            SET stamps = stamps - %s,
                free_coffees_unlocked = free_coffees_unlocked + 1
            WHERE device_uuid = %s
            """,
            (STAMPS_FOR_FREE_COFFEE, device_uuid),
            commit=True,
        )

    loyalty = get_loyalty_status(device_uuid)
    return {
        "rating_id": rating_id,
        "coupon_earned": {
            "code": rev_code,
            "discount_value": REVIEW_COUPON_VALUE,
            "description": "₹25 off (min order ₹99)",
        },
        "free_coffee_unlocked": (
            {
                "code": free_coffee_code,
                "discount_value": FREE_COFFEE_MAX_VALUE,
                "description": "Free Signature Coffee unlocked!",
            }
            if free_coffee_code
            else None
        ),
        "loyalty": loyalty,
    }
