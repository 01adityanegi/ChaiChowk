#!/usr/bin/env python3
"""
Chai Chowk – Automated Session Isolation & Security Test
Proves:
1. Device A on Table 1 gets a distinct session token.
2. Device B on Table 2 gets an isolated session token.
3. Device A CANNOT read Table 2's cart items.
4. Device A CANNOT view or poll Table 2's orders.
5. Guessing another session's order ID returns HTTP 404 {"error":"Not found","code":"NOT_FOUND"}.
6. Guessing another session's cart item ID to mutate or delete returns HTTP 404.
7. /api/ responses always carry Cache-Control: no-store.
"""
import sys
import os
import unittest
import json

# Ensure tabletale is on sys.path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app
from db.connection import execute, execute_one, execute_insert


class TestSessionIsolation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app()
        cls.client = cls.app.test_client()

        # Ensure Table 1 and Table 2 are active
        execute("UPDATE cafe_tables SET is_active = TRUE WHERE table_number IN (1, 2)", commit=True)

        # Clear existing test sessions on table 1 and 2
        t1 = execute_one("SELECT id FROM cafe_tables WHERE table_number = 1")
        t2 = execute_one("SELECT id FROM cafe_tables WHERE table_number = 2")

        if t1 and t2:
            execute("UPDATE table_sessions SET status = 'closed' WHERE table_id IN (%s, %s)", (t1["id"], t2["id"]), commit=True)
            execute("UPDATE cafe_tables SET status = 'available' WHERE id IN (%s, %s)", (t1["id"], t2["id"]), commit=True)

    def test_01_cache_control_no_store(self):
        """Verify Cache-Control: no-store header on /api/ endpoints."""
        res = self.client.get("/api/menu")
        self.assertIn("no-store", res.headers.get("Cache-Control", ""))

    def test_02_health_check(self):
        """Verify /api/health endpoint returns DB connectivity and IST timestamp."""
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        data = json.loads(res.data)
        self.assertEqual(data["status"], "healthy")
        self.assertTrue(data["database"]["connected"])
        self.assertEqual(data["timezone"], "Asia/Kolkata")

    def test_03_device_table_sessions_creation(self):
        """Create distinct sessions for Device A on Table 1 and Device B on Table 2."""
        dev_a = "uuid-test-device-a-table-1"
        dev_b = "uuid-test-device-b-table-2"

        # Device A scans Table 1
        res_a = self.client.get("/api/table/status/1", headers={"X-Device-UUID": dev_a})
        self.assertEqual(res_a.status_code, 200)
        data_a = json.loads(res_a.data)
        self.assertTrue(data_a.get("is_host"))
        self.assertIsNotNone(data_a.get("session_token"))
        self.__class__.token_a = data_a["session_token"]
        self.__class__.dev_a = dev_a

        # Device B scans Table 2
        res_b = self.client.get("/api/table/status/2", headers={"X-Device-UUID": dev_b})
        self.assertEqual(res_b.status_code, 200)
        data_b = json.loads(res_b.data)
        self.assertTrue(data_b.get("is_host"))
        self.assertIsNotNone(data_b.get("session_token"))
        self.__class__.token_b = data_b["session_token"]
        self.__class__.dev_b = dev_b

        # Verify tokens are distinct
        self.assertNotEqual(self.token_a, self.token_b)

    def test_04_cart_isolation(self):
        """Prove Device A on Table 1 cannot see Device B's Table 2 cart items."""
        # Device B adds an item to Table 2 cart
        item = execute_one("SELECT id FROM menu_items WHERE is_available = TRUE LIMIT 1")
        self.assertIsNotNone(item)

        res_add_b = self.client.post(
            "/api/cart/items",
            headers={"X-Session-Token": self.token_b, "X-Device-UUID": self.dev_b},
            json={"item_id": item["id"], "quantity": 3},
        )
        self.assertEqual(res_add_b.status_code, 201)

        # Device B views their cart -> contains 1 item with quantity 3
        res_view_b = self.client.get(
            "/api/cart",
            headers={"X-Session-Token": self.token_b, "X-Device-UUID": self.dev_b},
        )
        data_b = json.loads(res_view_b.data)
        self.assertEqual(len(data_b["items"]), 1)
        self.assertEqual(data_b["items"][0]["quantity"], 3)
        b_cart_item_id = data_b["items"][0]["id"]

        # Device A views their cart -> must be completely empty!
        res_view_a = self.client.get(
            "/api/cart",
            headers={"X-Session-Token": self.token_a, "X-Device-UUID": self.dev_a},
        )
        data_a = json.loads(res_view_a.data)
        self.assertEqual(len(data_a["items"]), 0)

        # Device A attempts to delete or modify Device B's cart item -> 404 NOT_FOUND!
        res_hack_delete = self.client.delete(
            f"/api/cart/items/{b_cart_item_id}",
            headers={"X-Session-Token": self.token_a, "X-Device-UUID": self.dev_a},
        )
        self.assertEqual(res_hack_delete.status_code, 404)
        err = json.loads(res_hack_delete.data)
        self.assertEqual(err.get("code"), "NOT_FOUND")

    def test_05_orders_isolation(self):
        """Prove Device A cannot read Table 2 orders or guess Table 2 order IDs."""
        # Device B places an order from their cart
        res_order_b = self.client.post(
            "/api/orders",
            headers={"X-Session-Token": self.token_b, "X-Device-UUID": self.dev_b},
            json={},
        )
        self.assertEqual(res_order_b.status_code, 201)
        order_b_id = json.loads(res_order_b.data)["order"]["id"]

        # Device A attempts to query Table 2's order ID directly -> must return 404 NOT_FOUND!
        res_spy_order = self.client.get(
            f"/api/orders/{order_b_id}",
            headers={"X-Session-Token": self.token_a, "X-Device-UUID": self.dev_a},
        )
        self.assertEqual(res_spy_order.status_code, 404)
        err = json.loads(res_spy_order.data)
        self.assertEqual(err.get("code"), "NOT_FOUND")

        # Device A polls Table 2's orders using Table 1 session token -> 403 Table Mismatch!
        res_spy_poll = self.client.get(
            "/api/table/2/orders",
            headers={"X-Session-Token": self.token_a, "X-Device-UUID": self.dev_a},
        )
        self.assertEqual(res_spy_poll.status_code, 403)

    def test_06_unregistered_device_on_occupied_table(self):
        """Device C scanning Table 1 (occupied) must get occupied_by_other, not silent merge."""
        dev_c = "uuid-test-device-c-unregistered"
        res_c = self.client.get("/api/table/status/1", headers={"X-Device-UUID": dev_c})
        self.assertEqual(res_c.status_code, 200)
        data_c = json.loads(res_c.data)
        self.assertEqual(data_c.get("session_status"), "occupied_by_other")
        self.assertTrue(data_c.get("requires_code"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
