#!/usr/bin/env python3
"""
Chai Chowk – Apply Migration 002 (Multi-Channel & Security)
Safely alters existing tables and ensures all new tables exist.
"""
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from db.connection import get_db

def apply_migration():
    conn = get_db()
    cursor = conn.cursor()

    def add_col_if_missing(table, col, col_def):
        cursor.execute("""
            SELECT 1 FROM information_schema.COLUMNS 
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s AND COLUMN_NAME = %s
        """, (table, col))
        if not cursor.fetchone():
            print(f"Adding {table}.{col}...")
            cursor.execute(f"ALTER TABLE `{table}` ADD COLUMN `{col}` {col_def}")
            conn.commit()

    # 1. Modify order_type enum on orders
    try:
        cursor.execute("ALTER TABLE orders MODIFY COLUMN order_type ENUM('dine_in', 'takeaway', 'delivery') NOT NULL DEFAULT 'dine_in'")
        conn.commit()
    except Exception as e:
        print("Note on order_type modify:", e)

    # 2. Add columns to orders
    cols_to_add = [
        ("orders", "customer_id", "INT NULL AFTER session_id"),
        ("orders", "customer_name", "VARCHAR(100) NULL AFTER customer_id"),
        ("orders", "customer_phone", "VARCHAR(20) NULL AFTER customer_name"),
        ("orders", "delivery_address", "TEXT NULL AFTER customer_phone"),
        ("orders", "delivery_address_id", "INT NULL AFTER delivery_address"),
        ("orders", "delivery_lat", "DECIMAL(10, 8) NULL AFTER delivery_address_id"),
        ("orders", "delivery_lng", "DECIMAL(11, 8) NULL AFTER delivery_lat"),
        ("orders", "delivery_fee", "DECIMAL(8, 2) NOT NULL DEFAULT 0.00 AFTER discount_amount"),
        ("orders", "packaging_fee", "DECIMAL(8, 2) NOT NULL DEFAULT 0.00 AFTER delivery_fee"),
        ("orders", "surge_fee", "DECIMAL(8, 2) NOT NULL DEFAULT 0.00 AFTER packaging_fee"),
        ("orders", "tip_amount", "DECIMAL(8, 2) NOT NULL DEFAULT 0.00 AFTER surge_fee"),
        ("orders", "cutlery_opt_out", "BOOLEAN NOT NULL DEFAULT FALSE AFTER kitchen_note"),
        ("orders", "contactless_delivery", "BOOLEAN NOT NULL DEFAULT FALSE AFTER cutlery_opt_out"),
        ("orders", "delivery_instructions", "TEXT NULL AFTER contactless_delivery"),
        ("orders", "scheduled_for", "DATETIME NULL AFTER eta_minutes"),
        ("orders", "rider_id", "INT NULL AFTER scheduled_for"),
        ("orders", "handover_otp_hash", "VARCHAR(64) NULL AFTER rider_id"),
        ("orders", "handover_otp_verified_at", "DATETIME NULL AFTER handover_otp_hash"),
        ("orders", "delivered_at", "DATETIME NULL AFTER served_at"),
        ("orders", "cancellation_reason", "VARCHAR(255) NULL AFTER delivered_at"),
        ("orders", "cancelled_at", "DATETIME NULL AFTER cancellation_reason"),
        ("orders", "refund_status", "ENUM('none', 'pending', 'processed', 'failed') NOT NULL DEFAULT 'none' AFTER cancelled_at"),
        ("orders", "refund_amount", "DECIMAL(8, 2) NOT NULL DEFAULT 0.00 AFTER refund_status"),
        ("orders", "refund_txn_id", "VARCHAR(100) NULL AFTER refund_amount"),
        ("orders", "rating_food", "TINYINT NULL AFTER refund_txn_id"),
        ("orders", "rating_delivery", "TINYINT NULL AFTER rating_food"),
        ("orders", "review_tags", "JSON NULL AFTER rating_delivery"),
        ("game_sessions", "target_table_number", "INT NULL AFTER opponent_session_id")
    ]

    for table, col, col_def in cols_to_add:
        add_col_if_missing(table, col, col_def)

    # 3. Create new tables
    tables = [
        """
        CREATE TABLE IF NOT EXISTS customers (
            id INT AUTO_INCREMENT PRIMARY KEY,
            phone VARCHAR(20) NOT NULL UNIQUE,
            name VARCHAR(100) NULL,
            email VARCHAR(120) NULL UNIQUE,
            chai_card_stamps INT NOT NULL DEFAULT 0,
            referral_code VARCHAR(20) NOT NULL UNIQUE,
            referred_by_id INT NULL,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_cust_phone (phone),
            INDEX idx_cust_referral (referral_code),
            FOREIGN KEY (referred_by_id) REFERENCES customers(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """,
        """
        CREATE TABLE IF NOT EXISTS customer_addresses (
            id INT AUTO_INCREMENT PRIMARY KEY,
            customer_id INT NOT NULL,
            label ENUM('Home', 'Work', 'Other') NOT NULL DEFAULT 'Home',
            house_flat VARCHAR(100) NOT NULL,
            landmark VARCHAR(150) NULL,
            address_line TEXT NOT NULL,
            latitude DECIMAL(10, 8) NOT NULL,
            longitude DECIMAL(11, 8) NOT NULL,
            delivery_instructions VARCHAR(255) NULL,
            is_default BOOLEAN NOT NULL DEFAULT FALSE,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_addr_customer (customer_id),
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """,
        """
        CREATE TABLE IF NOT EXISTS customer_otps (
            id INT AUTO_INCREMENT PRIMARY KEY,
            phone VARCHAR(20) NOT NULL,
            otp_hash VARCHAR(64) NOT NULL,
            purpose VARCHAR(30) NOT NULL DEFAULT 'login',
            attempts INT NOT NULL DEFAULT 0,
            resend_count INT NOT NULL DEFAULT 0,
            last_sent_at DATETIME NOT NULL,
            expires_at DATETIME NOT NULL,
            locked_until DATETIME NULL,
            verified_at DATETIME NULL,
            ip_address VARCHAR(45) NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_otp_lookup (phone, purpose, expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """,
        """
        CREATE TABLE IF NOT EXISTS customer_auth_tokens (
            id INT AUTO_INCREMENT PRIMARY KEY,
            customer_id INT NOT NULL,
            token_hash VARCHAR(64) NOT NULL UNIQUE,
            device_info VARCHAR(255) NULL,
            ip_address VARCHAR(45) NULL,
            expires_at DATETIME NOT NULL,
            revoked_at DATETIME NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_token_lookup (token_hash, revoked_at, expires_at),
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """,
        """
        CREATE TABLE IF NOT EXISTS wallet_ledger (
            id INT AUTO_INCREMENT PRIMARY KEY,
            customer_id INT NOT NULL,
            amount_paise INT NOT NULL,
            balance_after_paise INT NOT NULL,
            transaction_type ENUM('credit', 'debit', 'refund', 'referral_bonus', 'welcome_bonus') NOT NULL,
            reference_type VARCHAR(50) NULL,
            reference_id VARCHAR(100) NULL,
            description VARCHAR(255) NOT NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_ledger_cust (customer_id, created_at),
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """,
        """
        CREATE TABLE IF NOT EXISTS riders (
            id INT AUTO_INCREMENT PRIMARY KEY,
            phone VARCHAR(20) NOT NULL UNIQUE,
            name VARCHAR(100) NOT NULL,
            status ENUM('offline', 'online', 'busy', 'suspended') NOT NULL DEFAULT 'offline',
            current_lat DECIMAL(10, 8) NULL,
            current_lng DECIMAL(11, 8) NULL,
            last_location_at DATETIME NULL,
            vehicle_type VARCHAR(50) NOT NULL DEFAULT 'bike',
            vehicle_number VARCHAR(30) NULL,
            is_approved BOOLEAN NOT NULL DEFAULT FALSE,
            battery_pct INT NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_rider_status (status, is_approved)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """,
        """
        CREATE TABLE IF NOT EXISTS rider_locations (
            id INT AUTO_INCREMENT PRIMARY KEY,
            rider_id INT NOT NULL,
            latitude DECIMAL(10, 8) NOT NULL,
            longitude DECIMAL(11, 8) NOT NULL,
            accuracy_meters FLOAT NULL,
            recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_rider_loc_time (rider_id, recorded_at),
            FOREIGN KEY (rider_id) REFERENCES riders(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """,
        """
        CREATE TABLE IF NOT EXISTS delivery_zones (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            zone_type ENUM('radius', 'polygon') NOT NULL DEFAULT 'radius',
            radius_km DECIMAL(5, 2) NULL DEFAULT 7.00,
            polygon_geojson JSON NULL,
            base_fee DECIMAL(8, 2) NOT NULL DEFAULT 30.00,
            per_km_fee DECIMAL(8, 2) NOT NULL DEFAULT 8.00,
            free_threshold DECIMAL(8, 2) NOT NULL DEFAULT 400.00,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """,
        """
        CREATE TABLE IF NOT EXISTS rate_limit_hits (
            id INT AUTO_INCREMENT PRIMARY KEY,
            rate_key VARCHAR(100) NOT NULL,
            hit_count INT NOT NULL DEFAULT 1,
            window_start INT NOT NULL,
            expires_at INT NOT NULL,
            UNIQUE KEY uk_key_window (rate_key, window_start),
            INDEX idx_rate_expiry (expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """
    ]

    for sql in tables:
        cursor.execute(sql)
    conn.commit()

    # 4. Insert default zone and settings
    cursor.execute("""
        INSERT IGNORE INTO delivery_zones (id, name, zone_type, radius_km, base_fee, per_km_fee, free_threshold, is_active)
        VALUES (1, 'Chai Chowk Central (7km)', 'radius', 7.00, 30.00, 8.00, 400.00, TRUE)
    """)
    conn.commit()

    settings_defaults = [
        ('delivery_min_order_value', '99.00'),
        ('delivery_base_fee', '30.00'),
        ('delivery_per_km_fee', '8.00'),
        ('delivery_packaging_charge', '15.00'),
        ('delivery_surge_fee', '0.00'),
        ('delivery_free_threshold', '400.00'),
        ('delivery_is_busy', '0'),
        ('delivery_is_paused', '0'),
        ('delivery_prep_buffer_mins', '0'),
        ('delivery_open_time', '08:00'),
        ('delivery_close_time', '23:00'),
        ('cafe_latitude', '28.613939'),
        ('cafe_longitude', '77.209021'),
        ('cafe_name', 'Chai Chowk'),
        ('cafe_address', 'Connaught Place, Inner Circle, New Delhi')
    ]
    for k, v in settings_defaults:
        cursor.execute("INSERT IGNORE INTO settings (setting_key, setting_value) VALUES (%s, %s)", (k, v))
    conn.commit()

    print("Migration 002 completed successfully!")

if __name__ == "__main__":
    apply_migration()
