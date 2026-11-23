-- ============================================================
--  ChaiChowk – MySQL 8 schema
--  Charset : utf8mb4 / utf8mb4_unicode_ci
--  Engine  : InnoDB with foreign keys enforced
--  Run     : mysql -u root -p chaichowk < db/schema.sql
-- ============================================================

CREATE DATABASE IF NOT EXISTS chaichowk
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE chaichowk;

SET FOREIGN_KEY_CHECKS = 0;

-- ── Tables ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS cafe_tables (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    table_number    SMALLINT UNSIGNED NOT NULL UNIQUE,
    label           VARCHAR(60)  NOT NULL DEFAULT '',
    capacity        TINYINT UNSIGNED NOT NULL DEFAULT 4,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    qr_token        VARCHAR(64)  NOT NULL DEFAULT '',
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_table_number (table_number),
    INDEX idx_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Categories ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS categories (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name            VARCHAR(80)  NOT NULL,
    slug            VARCHAR(80)  NOT NULL UNIQUE,
    icon_name       VARCHAR(60)  NOT NULL DEFAULT 'utensils',
    sort_order      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_sort (sort_order),
    INDEX idx_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Menu items ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS menu_items (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    category_id     INT UNSIGNED NOT NULL,
    name            VARCHAR(120) NOT NULL,
    description     TEXT,
    base_price      DECIMAL(8,2) NOT NULL,
    image_url       VARCHAR(255) DEFAULT NULL,
    -- dietary flags (bitmap for fast filtering)
    is_veg          BOOLEAN NOT NULL DEFAULT TRUE,
    is_vegan        BOOLEAN NOT NULL DEFAULT FALSE,
    is_gluten_free  BOOLEAN NOT NULL DEFAULT FALSE,
    is_nut_free     BOOLEAN NOT NULL DEFAULT TRUE,
    spice_level     TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0=none 1=mild 2=medium 3=hot 4=extra-hot',
    allergens       VARCHAR(255) DEFAULT NULL COMMENT 'comma-separated: nuts,dairy,gluten,soy',
    tags            VARCHAR(255) DEFAULT NULL COMMENT 'comma-separated: bestseller,cold,seasonal',
    -- availability
    is_available    BOOLEAN NOT NULL DEFAULT TRUE,
    is_low_stock    BOOLEAN NOT NULL DEFAULT FALSE,
    -- happy-hour pricing (NULL = no rule)
    happy_hour_price DECIMAL(8,2) DEFAULT NULL,
    happy_hour_start TIME DEFAULT NULL,
    happy_hour_end   TIME DEFAULT NULL,
    sort_order      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_item_category FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
    INDEX idx_category (category_id),
    INDEX idx_available (is_available),
    INDEX idx_veg (is_veg),
    INDEX idx_sort (sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Item modifiers / add-ons ─────────────────────────────────

CREATE TABLE IF NOT EXISTS item_modifiers (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    item_id         INT UNSIGNED NOT NULL,
    group_name      VARCHAR(80)  NOT NULL COMMENT 'e.g. Size, Milk, Add-ons',
    option_name     VARCHAR(80)  NOT NULL,
    price_delta     DECIMAL(6,2) NOT NULL DEFAULT 0.00 COMMENT 'added to base_price',
    is_default      BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    CONSTRAINT fk_modifier_item FOREIGN KEY (item_id) REFERENCES menu_items(id) ON DELETE CASCADE,
    INDEX idx_item (item_id),
    INDEX idx_group (item_id, group_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Table sessions ───────────────────────────────────────────

CREATE TABLE IF NOT EXISTS table_sessions (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    table_id        INT UNSIGNED NOT NULL,
    session_token   VARCHAR(64)  NOT NULL UNIQUE,
    -- JSON map of device_uuid -> anonymous nickname
    devices         JSON NOT NULL DEFAULT (JSON_OBJECT()),
    status          ENUM('open','closed') NOT NULL DEFAULT 'open',
    opened_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at       DATETIME DEFAULT NULL,
    CONSTRAINT fk_session_table FOREIGN KEY (table_id) REFERENCES cafe_tables(id) ON DELETE CASCADE,
    INDEX idx_table_status (table_id, status),
    INDEX idx_token (session_token)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Shared carts (one active cart per table session) ─────────

CREATE TABLE IF NOT EXISTS carts (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    session_id      INT UNSIGNED NOT NULL,
    coupon_code     VARCHAR(40)  DEFAULT NULL,
    discount_amount DECIMAL(8,2) NOT NULL DEFAULT 0.00,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_cart_session FOREIGN KEY (session_id) REFERENCES table_sessions(id) ON DELETE CASCADE,
    INDEX idx_session (session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cart_items (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    cart_id         INT UNSIGNED NOT NULL,
    item_id         INT UNSIGNED NOT NULL,
    quantity        TINYINT UNSIGNED NOT NULL DEFAULT 1,
    -- selected modifiers stored as JSON: [{"group": "Size", "option": "Large", "delta": 30}]
    modifiers       JSON NOT NULL DEFAULT (JSON_ARRAY()),
    special_note    VARCHAR(255) DEFAULT NULL,
    unit_price      DECIMAL(8,2) NOT NULL COMMENT 'price at time of add including modifiers',
    added_by        VARCHAR(64)  NOT NULL COMMENT 'device_uuid',
    added_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_cart_item_cart FOREIGN KEY (cart_id) REFERENCES carts(id) ON DELETE CASCADE,
    CONSTRAINT fk_cart_item_menu FOREIGN KEY (item_id) REFERENCES menu_items(id) ON DELETE RESTRICT,
    INDEX idx_cart (cart_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Orders ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS orders (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    session_id      INT UNSIGNED NOT NULL,
    table_id        INT UNSIGNED NOT NULL,
    status          ENUM('pending','preparing','ready','served','cancelled') NOT NULL DEFAULT 'pending',
    subtotal        DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    tax_amount      DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    total_amount    DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    coupon_code     VARCHAR(40)  DEFAULT NULL,
    is_gift         BOOLEAN NOT NULL DEFAULT FALSE,
    gifted_by_table INT UNSIGNED DEFAULT NULL,
    payment_method  ENUM('upi','cash','gift','pending') NOT NULL DEFAULT 'pending',
    payment_status  ENUM('unpaid','paid') NOT NULL DEFAULT 'unpaid',
    placed_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    prepared_at     DATETIME DEFAULT NULL,
    ready_at        DATETIME DEFAULT NULL,
    served_at       DATETIME DEFAULT NULL,
    eta_minutes     TINYINT UNSIGNED DEFAULT NULL,
    kitchen_note    VARCHAR(255) DEFAULT NULL,
    CONSTRAINT fk_order_session FOREIGN KEY (session_id) REFERENCES table_sessions(id),
    CONSTRAINT fk_order_table   FOREIGN KEY (table_id)   REFERENCES cafe_tables(id),
    INDEX idx_session   (session_id),
    INDEX idx_table     (table_id),
    INDEX idx_status    (status),
    INDEX idx_placed_at (placed_at),
    -- kitchen polling query
    INDEX idx_kitchen (status, placed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS order_items (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    order_id        INT UNSIGNED NOT NULL,
    item_id         INT UNSIGNED NOT NULL,
    item_name       VARCHAR(120) NOT NULL COMMENT 'snapshot at order time',
    quantity        TINYINT UNSIGNED NOT NULL DEFAULT 1,
    modifiers       JSON NOT NULL DEFAULT (JSON_ARRAY()),
    special_note    VARCHAR(255) DEFAULT NULL,
    unit_price      DECIMAL(8,2) NOT NULL,
    line_total      DECIMAL(10,2) NOT NULL,
    allergen_flags  VARCHAR(255) DEFAULT NULL,
    is_rated        BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT fk_oi_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
    CONSTRAINT fk_oi_item  FOREIGN KEY (item_id)  REFERENCES menu_items(id),
    INDEX idx_order (order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Service requests (call waiter / bill / water) ────────────

CREATE TABLE IF NOT EXISTS service_requests (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    table_id        INT UNSIGNED NOT NULL,
    session_id      INT UNSIGNED NOT NULL,
    request_type    ENUM('waiter','bill','water','other') NOT NULL,
    note            VARCHAR(255) DEFAULT NULL,
    status          ENUM('open','acknowledged','resolved') NOT NULL DEFAULT 'open',
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    acknowledged_at DATETIME DEFAULT NULL,
    resolved_at     DATETIME DEFAULT NULL,
    CONSTRAINT fk_sr_table   FOREIGN KEY (table_id)   REFERENCES cafe_tables(id),
    CONSTRAINT fk_sr_session FOREIGN KEY (session_id) REFERENCES table_sessions(id),
    INDEX idx_table_open (table_id, status),
    INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Ratings ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS ratings (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    order_item_id   INT UNSIGNED NOT NULL,
    item_id         INT UNSIGNED NOT NULL,
    table_id        INT UNSIGNED NOT NULL,
    device_uuid     VARCHAR(64)  NOT NULL,
    score           TINYINT UNSIGNED NOT NULL COMMENT '1-5',
    comment         VARCHAR(255) DEFAULT NULL,
    rated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_rating_oi   FOREIGN KEY (order_item_id) REFERENCES order_items(id),
    CONSTRAINT fk_rating_item FOREIGN KEY (item_id)       REFERENCES menu_items(id),
    INDEX idx_item (item_id),
    INDEX idx_rated_at (rated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Coupons and rewards ──────────────────────────────────────

CREATE TABLE IF NOT EXISTS coupons (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    code            VARCHAR(40)  NOT NULL UNIQUE,
    description     VARCHAR(255) NOT NULL DEFAULT '',
    discount_type   ENUM('percent','flat') NOT NULL DEFAULT 'flat',
    discount_value  DECIMAL(8,2) NOT NULL,
    min_order_amount DECIMAL(8,2) NOT NULL DEFAULT 0.00,
    max_uses        INT UNSIGNED DEFAULT NULL COMMENT 'NULL = unlimited',
    times_used      INT UNSIGNED NOT NULL DEFAULT 0,
    valid_from      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    valid_until     DATETIME DEFAULT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    source          ENUM('manual','game_reward','referral') NOT NULL DEFAULT 'manual',
    INDEX idx_code (code),
    INDEX idx_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rewards (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    session_id      INT UNSIGNED NOT NULL,
    table_id        INT UNSIGNED NOT NULL,
    reward_type     ENUM('coupon','free_addon') NOT NULL,
    coupon_id       INT UNSIGNED DEFAULT NULL,
    free_item_id    INT UNSIGNED DEFAULT NULL,
    description     VARCHAR(255) NOT NULL DEFAULT '',
    is_claimed      BOOLEAN NOT NULL DEFAULT FALSE,
    granted_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_at      DATETIME DEFAULT NULL,
    CONSTRAINT fk_reward_session FOREIGN KEY (session_id) REFERENCES table_sessions(id),
    CONSTRAINT fk_reward_table   FOREIGN KEY (table_id)   REFERENCES cafe_tables(id),
    CONSTRAINT fk_reward_coupon  FOREIGN KEY (coupon_id)  REFERENCES coupons(id),
    INDEX idx_session (session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Game sessions ────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS game_sessions (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    game_type       ENUM('ttt','rps','trivia') NOT NULL,
    -- challenger and opponent are table session IDs
    challenger_session_id INT UNSIGNED NOT NULL,
    opponent_session_id   INT UNSIGNED DEFAULT NULL,
    challenger_nickname   VARCHAR(40) NOT NULL DEFAULT 'Player 1',
    opponent_nickname     VARCHAR(40) DEFAULT NULL,
    status          ENUM('inviting','active','completed','cancelled','expired') NOT NULL DEFAULT 'inviting',
    -- current state stored as JSON (board, scores, round, etc.)
    state           JSON NOT NULL DEFAULT (JSON_OBJECT()),
    current_turn    ENUM('challenger','opponent') DEFAULT 'challenger',
    winner          ENUM('challenger','opponent','draw') DEFAULT NULL,
    invite_expires_at DATETIME NOT NULL,
    started_at      DATETIME DEFAULT NULL,
    completed_at    DATETIME DEFAULT NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_gs_challenger FOREIGN KEY (challenger_session_id) REFERENCES table_sessions(id),
    CONSTRAINT fk_gs_opponent   FOREIGN KEY (opponent_session_id)   REFERENCES table_sessions(id),
    INDEX idx_challenger (challenger_session_id),
    INDEX idx_opponent (opponent_session_id),
    INDEX idx_status (status),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS game_moves (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    game_session_id INT UNSIGNED NOT NULL,
    player_role     ENUM('challenger','opponent') NOT NULL,
    move_data       JSON NOT NULL COMMENT 'game-specific payload',
    move_number     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    made_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_gm_session FOREIGN KEY (game_session_id) REFERENCES game_sessions(id) ON DELETE CASCADE,
    INDEX idx_session_move (game_session_id, move_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Leaderboard view (derived) ───────────────────────────────
-- Daily leaderboard is computed at query time from game_sessions.

-- ── Admin users ──────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS admin_users (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    username        VARCHAR(60)  NOT NULL UNIQUE,
    password_hash   VARCHAR(255) NOT NULL,
    display_name    VARCHAR(80)  NOT NULL DEFAULT '',
    role            ENUM('super','manager','staff') NOT NULL DEFAULT 'staff',
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    last_login      DATETIME DEFAULT NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── App settings (key-value) ─────────────────────────────────

CREATE TABLE IF NOT EXISTS settings (
    setting_key     VARCHAR(80)  NOT NULL PRIMARY KEY,
    setting_value   TEXT NOT NULL,
    description     VARCHAR(255) DEFAULT NULL,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;

