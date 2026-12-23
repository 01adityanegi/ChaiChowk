import unittest
from app import create_app
from services.stats_service import get_dashboard_stats
from db.connection import execute_one


class AdminDashboardTestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app()
        self.client = self.app.test_client()
        from db.connection import execute
        execute("UPDATE menu_items SET stock_quantity = 3, is_low_stock = TRUE WHERE id = 1", commit=True)

    def test_hourly_timeline_full_coverage(self):
        stats = get_dashboard_stats(period="today")
        timeline = stats.get("timeline", [])
        # Must have exactly 16 hourly slots (08:00 through 23:00) with zero gaps
        self.assertEqual(len(timeline), 16)
        self.assertEqual(timeline[0]["label"], "08:00")
        self.assertEqual(timeline[-1]["label"], "23:00")
        for pt in timeline:
            self.assertIn("orders", pt)
            self.assertIn("revenue", pt)
            self.assertIn("cost", pt)
            self.assertIn("profit", pt)

    def test_payment_methods_normalized(self):
        stats = get_dashboard_stats(period="today")
        pm = stats.get("payment_methods", [])
        names = [m["name"] for m in pm]
        self.assertIn("UPI", names)
        self.assertIn("Credit / Debit Card", names)
        self.assertIn("Cash", names)

    def test_admin_inventory_alerts_and_restock(self):
        with self.client.session_transaction() as sess:
            sess["admin_logged_in"] = True
            sess["admin_user_id"] = 1
            sess["admin_username"] = "admin"
            sess["csrf_token"] = "test-csrf-token"

        # 1. Fetch inventory alerts
        res = self.client.get("/api/admin/inventory")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertIn("items", data)
        self.assertGreater(len(data["items"]), 0)

        first_item_id = data["items"][0]["id"]

        # 2. Restock first item
        restock_res = self.client.post(
            f"/api/admin/inventory/{first_item_id}/restock",
            headers={"X-CSRF-Token": "test-csrf-token"}
        )
        self.assertEqual(restock_res.status_code, 200)
        restock_data = restock_res.get_json()
        self.assertTrue(restock_data.get("success"))
        self.assertEqual(restock_data.get("new_stock"), 50)

        # 3. Verify audit log entry
        audit_entry = execute_one(
            "SELECT action, target_type, target_id FROM audit_logs WHERE target_id = %s ORDER BY id DESC LIMIT 1",
            (first_item_id,)
        )
        self.assertIsNotNone(audit_entry)
        self.assertEqual(audit_entry["action"], "RESTOCK_REQUESTED")


if __name__ == "__main__":
    unittest.main()
