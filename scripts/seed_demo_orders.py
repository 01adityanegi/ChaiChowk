#!/usr/bin/env python3
"""
Seed realistic demo orders for Chai Chowk across the last 14 days.
- 150 orders placed across realistic peak cafe hours (8am - 11pm IST)
- Varied payment methods (UPI, cash, card)
- Realistic prep times and status progression
- Associated table_sessions, order_items with unit_cost snapshot, and payments
- Flag --clear removes demo orders cleanly without touching real data
"""
import argparse
import random
import sys
import os
from datetime import datetime, timedelta

# Ensure tabletale is on sys.path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from db.connection import execute, execute_one, execute_insert


def clear_demo_orders():
    print("Clearing demo orders and sessions...")
    demo_orders = execute("SELECT id, session_id FROM orders WHERE kitchen_note = '[DEMO_SEED]'")
    order_ids = [o["id"] for o in demo_orders]
    session_ids = list({o["session_id"] for o in demo_orders if o.get("session_id")})

    if order_ids:
        placeholders = ",".join(["%s"] * len(order_ids))
        execute(f"DELETE FROM payments WHERE order_id IN ({placeholders})", tuple(order_ids), commit=True)
        execute(f"DELETE FROM order_items WHERE order_id IN ({placeholders})", tuple(order_ids), commit=True)
        execute(f"DELETE FROM orders WHERE id IN ({placeholders})", tuple(order_ids), commit=True)
        print(f"Deleted {len(order_ids)} demo orders and associated order_items/payments.")

    if session_ids:
        placeholders = ",".join(["%s"] * len(session_ids))
        execute(f"DELETE FROM session_devices WHERE session_id IN ({placeholders})", tuple(session_ids), commit=True)
        execute(f"DELETE FROM table_sessions WHERE id IN ({placeholders})", tuple(session_ids), commit=True)
        print(f"Deleted {len(session_ids)} demo table sessions.")

    print("Demo data cleared successfully.")


def seed_demo_orders(count: int = 150):
    tables = execute("SELECT id, table_number FROM cafe_tables WHERE is_active = TRUE")
    menu_items = execute("SELECT id, name, base_price, cost_price, category_id FROM menu_items WHERE is_available = TRUE")
    if not tables or not menu_items:
        print("Error: cafe_tables or menu_items are empty. Run database seed first.")
        return

    coupons = ["ARENA10", "WELCOME50", "CHAMP-724", "MASALA20"]
    payment_methods = ["upi", "upi", "upi", "cash", "card"]  # 60% UPI, 20% Cash, 20% Card

    now = datetime.now()
    print(f"Seeding {count} demo orders across the last 14 days...")

    seeded = 0
    for i in range(count):
        # Pick a random day in the last 14 days
        days_ago = random.randint(0, 13)
        # Weight towards peak cafe hours: 9-11 (breakfast/chai), 13-15 (lunch/beverage), 17-21 (evening bites/snack)
        hour_weights = [
            8, 9, 9, 10, 10, 11, 12, 13, 14, 15, 16, 17, 17, 18, 18, 19, 19, 20, 20, 21, 22
        ]
        hour = random.choice(hour_weights)
        minute = random.randint(0, 59)
        second = random.randint(0, 59)
        placed_at = (now - timedelta(days=days_ago)).replace(hour=hour, minute=minute, second=second)

        table = random.choice(tables)
        device_uuid = f"demo-device-{random.randint(1000, 9999)}"

        # Create table session
        session_id = execute_insert(
            """INSERT INTO table_sessions (table_id, session_token, host_device_id, join_code, status, started_at, ended_at, last_activity_at)
               VALUES (%s, MD5(RAND()), %s, %s, 'closed', %s, %s, %s)""",
            (table["id"], device_uuid, f"{random.randint(1000, 9999)}", placed_at - timedelta(minutes=10), placed_at + timedelta(minutes=45), placed_at + timedelta(minutes=45)),
        )

        # Select 1 to 4 items
        num_items = random.choices([1, 2, 3, 4], weights=[20, 45, 25, 10])[0]
        selected_items = random.sample(menu_items, min(num_items, len(menu_items)))

        subtotal = 0.0
        order_items_data = []
        for item in selected_items:
            qty = random.choices([1, 2, 3], weights=[70, 25, 5])[0]
            unit_price = float(item["base_price"])
            cost_price = float(item["cost_price"]) if item.get("cost_price") else round(unit_price * 0.38, 2)
            line_total = round(unit_price * qty, 2)
            subtotal += line_total
            order_items_data.append({
                "item_id": item["id"],
                "item_name": item["name"],
                "quantity": qty,
                "unit_price": unit_price,
                "unit_cost": cost_price,
                "line_total": line_total,
            })

        # Apply coupon occasionally
        coupon_code = None
        discount_amount = 0.0
        if random.random() < 0.25:
            coupon_code = random.choice(coupons)
            discount_amount = round(min(subtotal * 0.15, 60.0), 2)

        tax_amount = round((subtotal - discount_amount) * 0.05, 2)
        total_amount = round(subtotal - discount_amount + tax_amount, 2)
        payment_method = random.choice(payment_methods)

        # Prep time between 6 and 18 minutes
        prep_minutes = random.randint(6, 18)
        prepared_at = placed_at + timedelta(minutes=prep_minutes - 2)
        ready_at = placed_at + timedelta(minutes=prep_minutes)
        served_at = ready_at + timedelta(minutes=2)

        order_id = execute_insert(
            """INSERT INTO orders (
                   session_id, table_id, status, subtotal, tax_amount, discount_amount,
                   total_amount, coupon_code, payment_method, payment_status, placed_at,
                   prepared_at, ready_at, served_at, eta_minutes, kitchen_note
               ) VALUES (%s, %s, 'served', %s, %s, %s, %s, %s, %s, 'paid', %s, %s, %s, %s, %s, '[DEMO_SEED]')""",
            (
                session_id, table["id"], subtotal, tax_amount, discount_amount,
                total_amount, coupon_code, payment_method, placed_at,
                prepared_at, ready_at, served_at, prep_minutes
            ),
        )

        for oi in order_items_data:
            execute_insert(
                """INSERT INTO order_items (
                       order_id, item_id, item_name, quantity, unit_price, unit_cost, line_total, is_rated
                   ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                (
                    order_id, oi["item_id"], oi["item_name"], oi["quantity"],
                    oi["unit_price"], oi["unit_cost"], oi["line_total"], random.choice([0, 1])
                ),
            )

        # Record payment
        execute_insert(
            """INSERT INTO payments (
                   session_id, order_id, amount, payment_method, status, transaction_id, notes, created_at
               ) VALUES (%s, %s, %s, %s, 'captured', %s, 'Demo Seed Payment', %s)""",
            (session_id, order_id, total_amount, payment_method, f"TXN-{random.randint(100000, 999999)}", served_at),
        )
        seeded += 1

    print(f"Successfully seeded {seeded} demo orders, payments, and order items!")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Chai Chowk Demo Orders Seeder")
    parser.add_argument("--clear", action="store_true", help="Remove all seeded demo orders")
    parser.add_argument("--count", type=int, default=150, help="Number of demo orders to generate (default: 150)")
    args = parser.parse_args()

    if args.clear:
        clear_demo_orders()
    else:
        seed_demo_orders(args.count)
