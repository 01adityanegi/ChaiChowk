import unittest
from app import create_app
from db.connection import execute_one


class TestPaymentSheet(unittest.TestCase):
    def setUp(self):
        self.app = create_app()
        self.client = self.app.test_client()

    def test_latest_status_endpoint(self):
        res = self.client.get('/api/orders/latest-status')
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertIn('payment_status', data)
        self.assertIn('status', data)


if __name__ == '__main__':
    unittest.main()
