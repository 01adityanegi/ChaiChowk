-- ============================================================
--  ChaiChowk – seed data
--  Run AFTER schema.sql:
--    mysql -u root -p chaichowk < db/seed.sql
-- ============================================================

USE chaichowk;

-- ── Cafe tables ───────────────────────────────────────────────
INSERT INTO cafe_tables (table_number, label, capacity, qr_token) VALUES
(1,  'Window Seat',    2, UUID()),
(2,  'Corner Nook',    4, UUID()),
(3,  'Central Round',  4, UUID()),
(4,  'Garden View',    6, UUID()),
(5,  'Bar Counter',    2, UUID()),
(6,  'Private Booth',  4, UUID()),
(7,  'Communal',       8, UUID()),
(8,  'Lounge Left',    2, UUID()),
(9,  'Lounge Right',   2, UUID()),
(10, 'Mezzanine',      4, UUID());

-- ── Categories ────────────────────────────────────────────────
INSERT INTO categories (name, slug, icon_name, sort_order) VALUES
('Hot Beverages',  'hot-beverages',  'coffee',       1),
('Cold Beverages', 'cold-beverages', 'glass-water',  2),
('Chai Specials',  'chai-specials',  'cup-saucer',   3),
('Snacks',         'snacks',         'sandwich',     4),
('Mains',          'mains',          'utensils',     5),
('Desserts',       'desserts',       'cake',         6),
('Combos',         'combos',         'package',      7);

-- ── Menu items ────────────────────────────────────────────────
-- Hot Beverages (category_id = 1)
INSERT INTO menu_items (category_id, name, description, base_price, is_veg, is_vegan, is_gluten_free, spice_level, allergens, tags, sort_order) VALUES
(1, 'Classic Espresso',
 'Double shot of freshly pulled espresso from single-origin Coorg beans.',
 120.00, TRUE, TRUE, TRUE, 0, 'none', 'bestseller', 1),

(1, 'Cappuccino',
 'Velvety steamed milk and thick microfoam over a rich espresso base.',
 160.00, TRUE, FALSE, TRUE, 0, 'dairy', 'popular', 2),

(1, 'Masala Chai Latte',
 'House-blended spice mix with Assam CTC tea and your choice of milk.',
 140.00, TRUE, FALSE, TRUE, 1, 'dairy', 'bestseller,spicy', 3),

(1, 'Pour Over – Nilgiri',
 'Single-origin Nilgiri pour-over, light and floral with a citrus finish.',
 180.00, TRUE, TRUE, TRUE, 0, 'none', 'specialty,slow-brew', 4),

(1, 'Hot Chocolate',
 'Dark Belgian couverture, steamed whole milk, and a pinch of sea salt.',
 170.00, TRUE, FALSE, TRUE, 0, 'dairy', 'seasonal', 5);

-- Cold Beverages (category_id = 2)
INSERT INTO menu_items (category_id, name, description, base_price, is_veg, is_vegan, is_gluten_free, spice_level, allergens, tags, sort_order) VALUES
(2, 'Cold Brew',
 '18-hour cold-steeped Arabica, served over hand-chipped ice.',
 190.00, TRUE, TRUE, TRUE, 0, 'none', 'bestseller', 1),

(2, 'Mango Passion Cooler',
 'Alphonso mango puree, passion fruit syrup, soda, and fresh mint.',
 160.00, TRUE, TRUE, TRUE, 0, 'none', 'seasonal,popular', 2),

(2, 'Rose Falooda',
 'Rose syrup, basil seeds, vermicelli, and chilled whole milk.',
 180.00, TRUE, FALSE, FALSE, 0, 'dairy,gluten', 'popular,cold', 3),

(2, 'Lemon Ginger Fizz',
 'Fresh squeezed lemon, raw ginger juice, honey, and sparkling water.',
 130.00, TRUE, TRUE, TRUE, 1, 'none', 'refreshing', 4),

(2, 'Iced Vanilla Latte',
 'Cold espresso over oat milk, finished with house vanilla syrup.',
 180.00, TRUE, FALSE, TRUE, 0, 'dairy', 'popular', 5);

-- Chai Specials (category_id = 3)
INSERT INTO menu_items (category_id, name, description, base_price, is_veg, is_vegan, is_gluten_free, spice_level, allergens, tags, sort_order) VALUES
(3, 'Kashmiri Kahwa',
 'Green tea steeped with saffron, cardamom, cinnamon, and slivered almonds.',
 190.00, TRUE, FALSE, TRUE, 0, 'nuts', 'specialty,popular', 1),

(3, 'Cutting Chai',
 'Mumbai-style half-glass strong CTC tea with ginger and tulsi.',
 60.00, TRUE, FALSE, TRUE, 1, 'dairy', 'bestseller', 2),

(3, 'Sulaimani',
 'Black Malabar tea with lemon, cardamom, and a hint of saffron.',
 90.00, TRUE, TRUE, TRUE, 0, 'none', 'specialty', 3),

(3, 'Tandoori Chai',
 'Tea poured over a clay-fired hot kulhad for a smoky, earthy character.',
 120.00, TRUE, FALSE, TRUE, 0, 'dairy', 'specialty,popular', 4);

-- Snacks (category_id = 4)
INSERT INTO menu_items (category_id, name, description, base_price, is_veg, is_vegan, is_gluten_free, spice_level, allergens, tags, sort_order) VALUES
(4, 'Masala Pav',
 'Butter-toasted pav stuffed with spiced potato filling and fresh chutney.',
 120.00, TRUE, FALSE, FALSE, 2, 'gluten,dairy', 'bestseller,spicy', 1),

(4, 'Paneer Tikka Toast',
 'Marinated grilled paneer, roasted peppers, mint chutney on multigrain toast.',
 180.00, TRUE, FALSE, FALSE, 2, 'dairy,gluten', 'popular', 2),

(4, 'Vada Pav Slider',
 'Crispy fried potato dumpling, dry garlic chutney, fried green chilli, pav.',
 100.00, TRUE, FALSE, FALSE, 3, 'gluten,nuts', 'bestseller,spicy', 3),

(4, 'Corn Cheese Quesadilla',
 'Charred tortilla, sweet corn, smoked cheddar, jalapeños, sour cream dip.',
 220.00, TRUE, FALSE, FALSE, 2, 'dairy,gluten', 'popular,cheesy', 4),

(4, 'Mezze Platter',
 'Hummus, baba ganoush, tabouleh, olives, and warm pita triangles.',
 280.00, TRUE, TRUE, FALSE, 0, 'gluten,sesame', 'sharing', 5);

-- Mains (category_id = 5)
INSERT INTO menu_items (category_id, name, description, base_price, is_veg, is_vegan, is_gluten_free, spice_level, allergens, tags, sort_order) VALUES
(5, 'Dal Makhani Bowl',
 'Slow-cooked black lentils, butter, cream, served with jeera rice and pickle.',
 320.00, TRUE, FALSE, TRUE, 1, 'dairy', 'bestseller', 1),

(5, 'Shakshuka',
 'Spiced tomato-pepper sauce with two poached eggs and sourdough toast.',
 280.00, TRUE, FALSE, FALSE, 2, 'gluten,dairy', 'popular,brunch', 2),

(5, 'Pesto Zoodles',
 'Spiralised zucchini, house basil-walnut pesto, cherry tomatoes, pine nuts.',
 260.00, TRUE, TRUE, TRUE, 0, 'nuts', 'healthy,vegan', 3),

(5, 'Spiced Chickpea Wrap',
 'Whole wheat lavash, roasted chickpeas, pickled onion, harissa yoghurt.',
 240.00, TRUE, FALSE, FALSE, 2, 'gluten,dairy', 'popular,filling', 4);

-- Desserts (category_id = 6)
INSERT INTO menu_items (category_id, name, description, base_price, is_veg, is_vegan, is_gluten_free, spice_level, allergens, tags, sort_order) VALUES
(6, 'Gulab Jamun Tiramisu',
 'Espresso-soaked gulab jamun layered with mascarpone and coffee dust.',
 220.00, TRUE, FALSE, FALSE, 0, 'dairy,gluten', 'popular,fusion', 1),

(6, 'Kulfi Falooda Cup',
 'Pista kulfi, rose falooda, basil seeds, and rabri drizzle.',
 190.00, TRUE, FALSE, TRUE, 0, 'dairy,nuts', 'seasonal,popular', 2),

(6, 'Dark Chocolate Brownie',
 'Dense fudge brownie, 72% cacao, served warm with vanilla bean ice cream.',
 180.00, TRUE, FALSE, FALSE, 0, 'dairy,gluten,nuts', 'bestseller', 3);

-- Combos (category_id = 7)
INSERT INTO menu_items (category_id, name, description, base_price, is_veg, is_vegan, is_gluten_free, spice_level, allergens, tags, sort_order) VALUES
(7, 'Chai and Bite Combo',
 'Any cutting chai + masala pav or vada pav. Rs. 40 off.',
 140.00, TRUE, FALSE, FALSE, 1, 'gluten,dairy', 'value,bestseller', 1),

(7, 'Work-from-Cafe Bundle',
 'Cold brew or pour-over + paneer tikka toast + brownie. Rs. 80 off.',
 460.00, TRUE, FALSE, FALSE, 1, 'gluten,dairy,nuts', 'value,popular', 2);

-- ── Item modifiers ────────────────────────────────────────────
-- Cappuccino (item_id = 2) – size and milk
INSERT INTO item_modifiers (item_id, group_name, option_name, price_delta, is_default, sort_order) VALUES
(2, 'Size',  'Regular (250ml)', 0,     TRUE,  1),
(2, 'Size',  'Large (350ml)',   30,    FALSE, 2),
(2, 'Milk',  'Whole Milk',      0,     TRUE,  1),
(2, 'Milk',  'Oat Milk',        20,    FALSE, 2),
(2, 'Milk',  'Soy Milk',        20,    FALSE, 3),
(2, 'Milk',  'Almond Milk',     25,    FALSE, 4);

-- Masala Chai Latte (item_id = 3)
INSERT INTO item_modifiers (item_id, group_name, option_name, price_delta, is_default, sort_order) VALUES
(3, 'Milk',    'Whole Milk',   0,  TRUE,  1),
(3, 'Milk',    'Oat Milk',     20, FALSE, 2),
(3, 'Spice',   'Mild',         0,  FALSE, 1),
(3, 'Spice',   'Regular',      0,  TRUE,  2),
(3, 'Spice',   'Extra Spicy',  0,  FALSE, 3),
(3, 'Add-ons', 'Extra Ginger', 10, FALSE, 1),
(3, 'Add-ons', 'Tulsi',        10, FALSE, 2),
(3, 'Add-ons', 'Cardamom Pod', 10, FALSE, 3);

-- Cold Brew (item_id = 6)
INSERT INTO item_modifiers (item_id, group_name, option_name, price_delta, is_default, sort_order) VALUES
(6, 'Size',      'Regular (300ml)',    0,  TRUE,  1),
(6, 'Size',      'Large (450ml)',      40, FALSE, 2),
(6, 'Add-ons',   'Vanilla Sweet Cream', 30, FALSE, 1),
(6, 'Add-ons',   'Chocolate Drizzle',   20, FALSE, 2);

-- Dal Makhani Bowl (item_id = 20)
INSERT INTO item_modifiers (item_id, group_name, option_name, price_delta, is_default, sort_order) VALUES
(20, 'Spice', 'Mild',         0,  FALSE, 1),
(20, 'Spice', 'Medium',       0,  TRUE,  2),
(20, 'Spice', 'Spicy',        0,  FALSE, 3),
(20, 'Base',  'Jeera Rice',   0,  TRUE,  1),
(20, 'Base',  'Garlic Naan',  30, FALSE, 2),
(20, 'Base',  'Laccha Paratha', 25, FALSE, 3);

-- ── Coupons ───────────────────────────────────────────────────
INSERT INTO coupons (code, description, discount_type, discount_value, min_order_amount, max_uses, valid_until, is_active, source) VALUES
('WELCOME50',  'Welcome coupon – flat Rs. 50 off',    'flat',    50.00, 200.00, 500,  DATE_ADD(NOW(), INTERVAL 1 YEAR),  TRUE, 'manual'),
('ARENA10',    'Game winner reward – 10% off',         'percent', 10.00, 150.00, NULL, DATE_ADD(NOW(), INTERVAL 6 MONTH), TRUE, 'game_reward'),
('HAPPYHOUR',  'Happy hour – 15% off between 3-5pm',  'percent', 15.00, 100.00, NULL, DATE_ADD(NOW(), INTERVAL 1 YEAR),  TRUE, 'manual');

-- ── Default settings ──────────────────────────────────────────
INSERT INTO settings (setting_key, setting_value, description) VALUES
('cafe_name',          'ChaiChowk',           'Display name of the cafe'),
('gst_percent',        '5',                   'GST percentage applied to orders'),
('service_charge',     '0',                   'Service charge percentage (0 = disabled)'),
('currency_symbol',    'Rs.',                 'Currency symbol for display'),
('currency_code',      'INR',                 'ISO currency code'),
('upi_id',             'chaichowk@upi',       'UPI ID for payment deep-link'),
('kitchen_amber_min',  '10',                  'Prep timer amber threshold in minutes'),
('kitchen_brick_min',  '15',                  'Prep timer brick threshold in minutes'),
('arena_enabled',      '1',                   '1 = Social Arena is enabled'),
('intro_frame_count',  '280',                 'Total frames in the scroll intro sequence'),
('intro_frame_width_desktop', '1280',         'Width of desktop intro frames'),
('intro_frame_width_mobile',  '720',          'Width of mobile intro frames'),
('trivia_question_bank', '[
  {"q":"Which spice gives chai its yellow hue?","opts":["Cardamom","Turmeric","Saffron","Ginger"],"a":1},
  {"q":"What does Arabica mean?","opts":["From Arabia","A coffee species","Double shot","Dark roast"],"a":1},
  {"q":"Coorg is known for which coffee type?","opts":["Robusta","Liberica","Arabica","Excelsa"],"a":2},
  {"q":"How many grams in a standard espresso double shot?","opts":["7g","14g","21g","28g"],"a":1},
  {"q":"Falooda is a dessert drink that originated in?","opts":["Persia","India","Thailand","Turkey"],"a":0},
  {"q":"What is the boiling point of water at sea level?","opts":["90C","95C","100C","105C"],"a":2},
  {"q":"Which tea undergoes full oxidation?","opts":["Green","White","Oolong","Black"],"a":3},
  {"q":"Masala chai literally means?","opts":["Spiced tea","Sweet tea","Milk tea","Morning tea"],"a":0},
  {"q":"Sulaimani chai is popular in which Indian state?","opts":["Punjab","Kerala","Rajasthan","UP"],"a":1},
  {"q":"Kahwa originates from which region?","opts":["Darjeeling","Coorg","Kashmir","Assam"],"a":2}
]', 'JSON array of trivia questions for the Arena');

-- ── Admin user (password: chaichowk123) ───────────────────────
-- Hash generated with: werkzeug.security.generate_password_hash('chaichowk123')
INSERT INTO admin_users (username, password_hash, display_name, role) VALUES
('admin',
 'pbkdf2:sha256:600000$sCjHtPNVfzCvPtyz$3c74b7ada7e3c2bae0f3d9f2d8e8a2c0e8e5b6c8e2d5f4a7b6c8d2e3f5a4b7',
 'ChaiChowk Admin',
 'super');

