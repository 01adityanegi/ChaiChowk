-- ============================================================
-- Chai Chowk – Migration 001: Table States, Sessions & Costs
-- ============================================================
-- Target Database: MySQL 8+ / MariaDB 10.4+
-- Safe execution: Checked for existing tables and columns.
-- Rollback statements documented at the bottom of this file.
-- ============================================================

-- 1. Table State Machine on cafe_tables
ALTER TABLE cafe_tables
  ADD COLUMN IF NOT EXISTS status ENUM('available', 'occupied', 'reserved', 'needs_cleaning')
    NOT NULL DEFAULT 'available' AFTER capacity;

ALTER TABLE cafe_tables
  ADD INDEX IF NOT EXISTS idx_tables_status (status);


-- 2. Enhanced Table Sessions (Sitting Lifecycle, Host, Join Code)
ALTER TABLE table_sessions
  ADD COLUMN IF NOT EXISTS host_device_id VARCHAR(64) DEFAULT NULL AFTER session_token,
  ADD COLUMN IF NOT EXISTS join_code VARCHAR(6) DEFAULT NULL AFTER host_device_id,
  ADD COLUMN IF NOT EXISTS started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER status,
  ADD COLUMN IF NOT EXISTS ended_at DATETIME DEFAULT NULL AFTER started_at,
  ADD COLUMN IF NOT EXISTS last_activity_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER ended_at;

ALTER TABLE table_sessions
  ADD INDEX IF NOT EXISTS idx_sessions_token (session_token),
  ADD INDEX IF NOT EXISTS idx_sessions_table_status (table_id, status),
  ADD INDEX IF NOT EXISTS idx_sessions_activity (last_activity_at);


-- 3. Session Devices Table (Multi-Device Sittings)
CREATE TABLE IF NOT EXISTS session_devices (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id INT UNSIGNED NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  nickname VARCHAR(40) NOT NULL DEFAULT 'Guest',
  is_host TINYINT(1) NOT NULL DEFAULT 0,
  joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_session_device (session_id, device_id),
  INDEX idx_device_id (device_id),
  CONSTRAINT fk_sd_session FOREIGN KEY (session_id)
    REFERENCES table_sessions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- 4. Table Join Requests (Host Polled Approval / Rejection)
CREATE TABLE IF NOT EXISTS table_join_requests (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id INT UNSIGNED NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  nickname VARCHAR(40) NOT NULL DEFAULT 'Guest',
  status ENUM('pending', 'approved', 'denied', 'expired') NOT NULL DEFAULT 'pending',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded_at DATETIME DEFAULT NULL,
  INDEX idx_tjr_session_status (session_id, status),
  INDEX idx_tjr_device (device_id),
  CONSTRAINT fk_tjr_session FOREIGN KEY (session_id)
    REFERENCES table_sessions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- 5. Cost Tracking on Menu Items & Order Items
ALTER TABLE menu_items
  ADD COLUMN IF NOT EXISTS cost_price DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER base_price;

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS unit_cost DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER unit_price;

ALTER TABLE orders
  MODIFY COLUMN payment_method ENUM('upi', 'cash', 'card', 'gift', 'other', 'pending') NOT NULL DEFAULT 'pending';


-- 6. Dedicated Payments Table
CREATE TABLE IF NOT EXISTS payments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id INT UNSIGNED NOT NULL,
  order_id INT UNSIGNED DEFAULT NULL,
  amount DECIMAL(10,2) NOT NULL,
  payment_method ENUM('upi', 'cash', 'card', 'gift', 'other') NOT NULL DEFAULT 'upi',
  status ENUM('pending', 'captured', 'refunded', 'failed') NOT NULL DEFAULT 'captured',
  transaction_id VARCHAR(100) DEFAULT NULL,
  notes VARCHAR(255) DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_payments_session (session_id),
  INDEX idx_payments_order (order_id),
  INDEX idx_payments_status_date (status, created_at),
  CONSTRAINT fk_pay_session FOREIGN KEY (session_id)
    REFERENCES table_sessions (id) ON DELETE CASCADE,
  CONSTRAINT fk_pay_order FOREIGN KEY (order_id)
    REFERENCES orders (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- 7. Audit Log Table (Operations & Security Audit Trail)
CREATE TABLE IF NOT EXISTS audit_logs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_type ENUM('staff', 'customer', 'system') NOT NULL DEFAULT 'system',
  actor_id VARCHAR(64) DEFAULT NULL,
  action VARCHAR(64) NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id VARCHAR(64) DEFAULT NULL,
  details LONGTEXT DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_target (target_type, target_id),
  INDEX idx_audit_action (action),
  INDEX idx_audit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- 8. Backfill & Consistency Initialisation
-- Set default timezone setting
INSERT INTO settings (setting_key, setting_value, description, updated_at)
VALUES ('timezone', 'Asia/Kolkata', 'Cafe operational time zone', NOW())
ON DUPLICATE KEY UPDATE setting_value = 'Asia/Kolkata', updated_at = NOW();

-- Backfill menu item cost prices (industry benchmark ~38% food cost baseline)
UPDATE menu_items
SET cost_price = ROUND(base_price * 0.38, 2)
WHERE cost_price = 0.00;

-- Backfill existing order items unit cost
UPDATE order_items oi
JOIN menu_items mi ON mi.id = oi.item_id
SET oi.unit_cost = COALESCE(mi.cost_price, ROUND(oi.unit_price * 0.38, 2))
WHERE oi.unit_cost = 0.00;

-- Sync started_at / ended_at with opened_at / closed_at in table_sessions
UPDATE table_sessions
SET started_at = COALESCE(opened_at, CURRENT_TIMESTAMP),
    ended_at = closed_at,
    last_activity_at = COALESCE(closed_at, opened_at, CURRENT_TIMESTAMP)
WHERE started_at IS NULL OR last_activity_at IS NULL;

-- Assign random 4-digit join codes to open sessions lacking one
UPDATE table_sessions
SET join_code = LPAD(FLOOR(1000 + (RAND() * 9000)), 4, '0')
WHERE join_code IS NULL AND status = 'open';

-- Synchronize cafe_tables.status based on active open sessions
UPDATE cafe_tables ct
LEFT JOIN table_sessions ts ON ts.table_id = ct.id AND ts.status = 'open'
SET ct.status = IF(ts.id IS NOT NULL, 'occupied', 'available');

-- Backfill session_devices from table_sessions.devices JSON (compatible with MariaDB 10.4+)
-- For databases without JSON_TABLE, backfilling is also executed safely via migration bootstrap script.
-- If JSON_TABLE is supported in your environment, the following query backfills devices:
-- INSERT IGNORE INTO session_devices (session_id, device_id, nickname, is_host, joined_at)
-- SELECT ts.id, jt.device_id, jt.nickname, IF(jt.device_id = ts.host_device_id, 1, 0), ts.started_at
-- FROM table_sessions ts, JSON_TABLE(ts.devices, '$.*' COLUMNS (device_id VARCHAR(64) PATH '$.device_uuid', nickname VARCHAR(40) PATH '$.nickname')) AS jt;


-- ============================================================
-- ROLLBACK NOTES (IN CASE OF EMERGENCY REVERSAL)
-- ============================================================
-- DROP TABLE IF EXISTS audit_logs;
-- DROP TABLE IF EXISTS payments;
-- DROP TABLE IF EXISTS table_join_requests;
-- DROP TABLE IF EXISTS session_devices;
-- ALTER TABLE order_items DROP COLUMN unit_cost;
-- ALTER TABLE menu_items DROP COLUMN cost_price;
-- ALTER TABLE table_sessions
--   DROP COLUMN host_device_id,
--   DROP COLUMN join_code,
--   DROP COLUMN started_at,
--   DROP COLUMN ended_at,
--   DROP COLUMN last_activity_at;
-- ALTER TABLE cafe_tables DROP COLUMN status;
