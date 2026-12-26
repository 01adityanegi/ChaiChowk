#!/usr/bin/env python3
"""
Tests for ChaiChowk Delivery Tracking System:
- Home Delivery order placement with coordinates
- Customer live delivery tracking endpoint + session isolation
- Rider seeding, assignment, GPS location updates & route simulation
- 4-digit Handover OTP verification & delivery completion
- /rider console page rendering
"""
import json
import os
import sys
import unittest
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app
from db.connection import execute, execute_one


class TestDeliveryTracking(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app()
        cls.client = cls.app.test_client()
        cls.kitchen_pin = cls.app.config.get("KITCHEN_PIN", "4321")

    def _create_delivery_order(self, dev_uuid: str) -> tuple[str, int]:
        # 1. Start delivery session on table 0
        res = self.client.get("/api/table/status/0", headers={"X-Device-UUID": dev_uuid})
        self.assertEqual(res.status_code, 200)
        token = json.loads(res.data)["session_token"]

        # 2. Pick an available menu item
        item = execute_one("SELECT id FROM menu_items WHERE is_available = 1 LIMIT 1")
        self.assertIsNotNone(item)

        # 3. Add to cart
        cart_res = self.client.post(
            "/api/cart/items",
            headers={"X-Device-UUID": dev_uuid, "X-Session-Token": token},
            json={"item_id": item["id"], "quantity": 1},
        )
        self.assertIn(cart_res.status_code, (200, 201))

        # 4. Place delivery order
        order_res = self.client.post(
            "/api/orders",
            headers={"X-Device-UUID": dev_uuid, "X-Session-Token": token},
            json={
                "order_type": "delivery",
                "customer_name": "Delivery Tester",
                "customer_phone": "+919876543210",
                "delivery_address": "42 MG Road, Indiranagar",
                "delivery_lat": 12.9865,
                "delivery_lng": 77.6095,
                "payment_method": "upi",
            },
        )
        self.assertEqual(order_res.status_code, 201)
        order_id = json.loads(order_res.data)["order"]["id"]
        return token, order_id

    def test_01_rider_console_renders(self):
        res = self.client.get("/rider")
        self.assertEqual(res.status_code, 200)
        self.assertIn(b"ChaiChowk Rider Console", res.data)

    def test_02_rider_orders_requires_auth(self):
        res = self.client.get("/api/rider/orders")
        self.assertEqual(res.status_code, 401)

    def test_03_full_delivery_tracking_lifecycle(self):
        dev_a = f"uuid-deliv-a-{uuid.uuid4().hex[:8]}"
        dev_b = f"uuid-deliv-b-{uuid.uuid4().hex[:8]}"

        token_a, order_id = self._create_delivery_order(dev_a)

        # Session isolation: Device B cannot track Device A's order
        res_b_sess = self.client.get("/api/table/status/0", headers={"X-Device-UUID": dev_b})
        token_b = json.loads(res_b_sess.data)["session_token"]
        iso_res = self.client.get(
            f"/api/orders/{order_id}/delivery-tracking",
            headers={"X-Device-UUID": dev_b, "X-Session-Token": token_b},
        )
        self.assertEqual(iso_res.status_code, 404)

        # Initial tracking payload before rider assignment
        t0_res = self.client.get(
            f"/api/orders/{order_id}/delivery-tracking",
            headers={"X-Device-UUID": dev_a, "X-Session-Token": token_a},
        )
        self.assertEqual(t0_res.status_code, 200)
        t0 = json.loads(t0_res.data)["tracking"]
        self.assertEqual(t0["order_id"], order_id)
        self.assertIsNone(t0["rider"])
        self.assertGreater(t0["total_distance_km"], 0)

        # Rider console lists the order and auto-seeds riders
        rider_list_res = self.client.get(
            "/api/rider/orders",
            headers={"X-Kitchen-Pin": self.kitchen_pin},
        )
        self.assertEqual(rider_list_res.status_code, 200)
        riders = json.loads(rider_list_res.data)["riders"]
        self.assertGreaterEqual(len(riders), 1)

        # Simulate step (auto-assigns rider, dispatches out_for_delivery, moves GPS closer)
        sim_res = self.client.post(
            f"/api/rider/orders/{order_id}/simulate-step",
            headers={"X-Kitchen-Pin": self.kitchen_pin},
        )
        self.assertEqual(sim_res.status_code, 200)
        sim_t = json.loads(sim_res.data)["tracking"]
        self.assertEqual(sim_t["status"], "out_for_delivery")
        self.assertIsNotNone(sim_t["rider"])
        self.assertIsNotNone(sim_t["handover_otp"])
        self.assertLess(sim_t["distance_remaining_km"], sim_t["total_distance_km"])

        otp = sim_t["handover_otp"]

        # Wrong OTP is rejected
        bad_deliv = self.client.post(
            f"/api/rider/orders/{order_id}/deliver",
            headers={"X-Kitchen-Pin": self.kitchen_pin},
            json={"otp": "0000"},
        )
        self.assertEqual(bad_deliv.status_code, 403)

        # Correct OTP completes delivery
        ok_deliv = self.client.post(
            f"/api/rider/orders/{order_id}/deliver",
            headers={"X-Kitchen-Pin": self.kitchen_pin},
            json={"otp": otp},
        )
        self.assertEqual(ok_deliv.status_code, 200)
        done_t = json.loads(ok_deliv.data)["tracking"]
        self.assertEqual(done_t["status"], "delivered")
        self.assertTrue(done_t["handover_verified"])
        self.assertEqual(done_t["progress_pct"], 100)


if __name__ == "__main__":
    unittest.main()
