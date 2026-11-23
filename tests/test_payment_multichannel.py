import unittest
import uuid
from app import create_app
from db.connection import execute, execute_one, execute_insert


class TestPaymentMultiChannel(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app()
        cls.client = cls.app.test_client()

    def setUp(self):
        execute("DELETE FROM rate_limit_hits", commit=True)
        # Use a fresh device UUID and Table 0 (Delivery) which authoritatively creates a session
        self.device_uuid = str(uuid.uuid4())
        res = self.client.get("/api/table/status/0", headers={"X-Device-UUID": self.device_uuid})
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.session_token = data["session_token"]
        self.headers = {
            "X-Device-UUID": self.device_uuid,
            "X-Session-Token": self.session_token,
        }

    def test_upi_order_payment(self):
        # Add item to cart
        res_cart = self.client.post("/api/cart/items", headers=self.headers, json={"item_id": 1, "quantity": 1})
        self.assertIn(res_cart.status_code, (200, 201))

        # Place order with UPI
        res_order = self.client.post("/api/orders", headers=self.headers, json={
            "table_number": 0,
            "order_type": "delivery",
            "customer_name": "Test Diner",
            "customer_phone": "9876543210",
            "delivery_address": "123 Chai Lane, Jaipur",
            "payment_method": "upi",
        })
        self.assertIn(res_order.status_code, (200, 201))
        order_data = res_order.get_json()["order"]
        self.assertEqual(order_data["payment_method"], "upi")
        self.assertEqual(order_data["payment_status"], "paid")

        # Verify payment record
        pay_row = execute_one("SELECT * FROM payments WHERE order_id = %s", (order_data["id"],))
        self.assertIsNotNone(pay_row)
        self.assertEqual(pay_row["payment_method"], "upi")
        self.assertEqual(pay_row["status"], "captured")

    def test_cash_order_and_bill_settlement(self):
        # Add item to cart
        res_cart = self.client.post("/api/cart/items", headers=self.headers, json={"item_id": 1, "quantity": 2})
        self.assertIn(res_cart.status_code, (200, 201))

        # Place order with Cash
        res_order = self.client.post("/api/orders", headers=self.headers, json={
            "table_number": 0,
            "order_type": "delivery",
            "customer_name": "Test Diner",
            "customer_phone": "9876543210",
            "delivery_address": "123 Chai Lane, Jaipur",
            "payment_method": "cash",
        })
        self.assertIn(res_order.status_code, (200, 201))
        order_data = res_order.get_json()["order"]
        self.assertEqual(order_data["payment_method"], "cash")
        self.assertEqual(order_data["payment_status"], "unpaid")

        # Now settle bill via Card
        res_bill = self.client.post("/api/table/0/pay-bill", headers=self.headers, json={
            "payment_method": "card",
        })
        self.assertEqual(res_bill.status_code, 200)
        bill_data = res_bill.get_json()
        self.assertTrue(bill_data["success"])
        self.assertTrue(bill_data["all_paid"])
        self.assertEqual(bill_data["payment_method"], "card")

        # Check order is now paid
        updated_order = execute_one("SELECT * FROM orders WHERE id = %s", (order_data["id"],))
        self.assertEqual(updated_order["payment_status"], "paid")
        self.assertEqual(updated_order["payment_method"], "card")


if __name__ == "__main__":
    unittest.main()
