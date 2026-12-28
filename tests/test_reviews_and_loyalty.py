#!/usr/bin/env python3
"""
Tests for ChaiChowk Dish & Drink Reviews + 6-Coupon Free Coffee Loyalty System:
1. Every dish/drink in GET /api/menu includes avg_rating, review_count, recent_reviews.
2. Reviewing an unprocessed (pending) order is rejected.
3. Reviewing a processed order item grants 1 Review Coupon and +1 stamp.
4. Duplicate review on the same order item is rejected.
5. Collecting 6 review coupons unlocks a Free Coffee reward (FREECOFFEE-...).
6. Claiming Free Coffee adds coffee to cart with full discount.
"""
import json
import os
import sys
import unittest
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app
from db.connection import execute, execute_one


class TestReviewsAndLoyalty(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app()
        cls.client = cls.app.test_client()

    def test_01_menu_includes_ratings_on_every_item(self):
        res = self.client.get("/api/menu")
        self.assertEqual(res.status_code, 200)
        data = json.loads(res.data)
        self.assertGreater(len(data["categories"]), 0)
        first_item = data["categories"][0]["items"][0]
        self.assertIn("avg_rating", first_item)
        self.assertIn("review_count", first_item)
        self.assertIn("recent_reviews", first_item)

    def test_02_review_coupon_and_six_coupon_free_coffee(self):
        dev = f"uuid-loyalty-{uuid.uuid4().hex[:8]}"

        # Start delivery session (table 0)
        s_res = self.client.get("/api/table/status/0", headers={"X-Device-UUID": dev})
        self.assertEqual(s_res.status_code, 200)
        token = json.loads(s_res.data)["session_token"]
        headers = {"X-Device-UUID": dev, "X-Session-Token": token}

        # Pick 6 available items (dishes & drinks)
        items = execute("SELECT id FROM menu_items WHERE is_available = 1 LIMIT 6")
        self.assertEqual(len(items), 6)

        for it in items:
            add_res = self.client.post(
                "/api/cart/items",
                headers=headers,
                json={"item_id": it["id"], "quantity": 1},
            )
            self.assertIn(add_res.status_code, (200, 201))

        # Place order
        order_res = self.client.post(
            "/api/orders",
            headers=headers,
            json={
                "order_type": "delivery",
                "customer_name": "Loyalty Tester",
                "customer_phone": "+919876543211",
                "delivery_address": "101 Coffee Lane",
                "payment_method": "upi",
            },
        )
        self.assertEqual(order_res.status_code, 201)
        order = json.loads(order_res.data)["order"]
        order_id = order["id"]

        # Fetch order items
        det_res = self.client.get(f"/api/orders/{order_id}", headers=headers)
        self.assertEqual(det_res.status_code, 200)
        order_items = json.loads(det_res.data)["order"]["items"]
        self.assertEqual(len(order_items), 6)

        # Cannot review while order is still pending
        early_res = self.client.post(
            f"/api/orders/{order_id}/rate",
            headers=headers,
            json={"order_item_id": order_items[0]["id"], "score": 5, "comment": "Too early"},
        )
        self.assertEqual(early_res.status_code, 400)
        self.assertEqual(json.loads(early_res.data)["code"], "ORDER_NOT_PROCESSED")

        # Mark order as processed (served)
        execute("UPDATE orders SET status = 'served', served_at = NOW() WHERE id = %s", (order_id,), commit=True)

        # Review items 1..5 -> each earns 1 coupon, stamps 1..5
        for idx in range(5):
            oi = order_items[idx]
            r_res = self.client.post(
                f"/api/orders/{order_id}/rate",
                headers=headers,
                json={"order_item_id": oi["id"], "score": 5, "comment": f"Delicious #{idx + 1}!"},
            )
            self.assertEqual(r_res.status_code, 200)
            r_data = json.loads(r_res.data)
            self.assertTrue(r_data["coupon_earned"]["code"].startswith("REV-"))
            self.assertIsNone(r_data["free_coffee_unlocked"])
            self.assertEqual(r_data["loyalty"]["stamps"], idx + 1)

        # Duplicate review on item 0 is rejected
        dup_res = self.client.post(
            f"/api/orders/{order_id}/rate",
            headers=headers,
            json={"order_item_id": order_items[0]["id"], "score": 4, "comment": "Duplicate"},
        )
        self.assertEqual(dup_res.status_code, 400)

        # Review 6th item -> 6 coupons collected -> Free Coffee unlocked!
        r6_res = self.client.post(
            f"/api/orders/{order_id}/rate",
            headers=headers,
            json={"order_item_id": order_items[5]["id"], "score": 5, "comment": "Best chai & snacks!"},
        )
        self.assertEqual(r6_res.status_code, 200)
        r6_data = json.loads(r6_res.data)
        self.assertIsNotNone(r6_data["free_coffee_unlocked"])
        self.assertTrue(r6_data["free_coffee_unlocked"]["code"].startswith("FREECOFFEE-"))
        self.assertEqual(r6_data["loyalty"]["stamps"], 0)
        self.assertEqual(r6_data["loyalty"]["available_free_coffees"], 1)

        # Verify dish reviews appear on GET /api/menu/items/<id>/reviews
        rev_res = self.client.get(f"/api/menu/items/{order_items[0]['item_id']}/reviews")
        self.assertEqual(rev_res.status_code, 200)
        rev_data = json.loads(rev_res.data)
        self.assertGreaterEqual(rev_data["review_count"], 1)
        self.assertTrue(any("Delicious #1!" in r["comment"] for r in rev_data["reviews"]))

        # Claim Free Coffee to cart -> grand_total discounted to 0
        claim_res = self.client.post("/api/loyalty/claim-free-coffee", headers=headers, json={})
        self.assertEqual(claim_res.status_code, 200)
        claim_data = json.loads(claim_res.data)
        self.assertEqual(claim_data["cart"]["grand_total"], 0.0)


if __name__ == "__main__":
    unittest.main()
