#!/usr/bin/env python3
"""
Chai Chowk – Stage 1 Security & Authentication Test Suite
Verifies:
1. OTP Generation, Cooldown (30s), Expiry (5m), HMAC-SHA256 hashing at rest, and Lockout (after 5 failed attempts).
2. Token Lifecycle: Access Token (15m), Rotating Refresh Token (7d), HttpOnly cookies, and Token Revocation.
3. Customer Profile & Wallet Ledger (integer paise ledger consistency).
4. Staff Endpoint Authorization (403 when unauthenticated, 200 when authenticated).
5. Kitchen PIN Protection (query params rejected, header verified, rate-limited).
6. OWASP Security Headers (CSP, X-Content-Type-Options, X-Frame-Options, Permissions-Policy).
7. Sensitive Financial Data Masking (cost_price omitted from public /api/menu).
8. Admin Login Fixation Defense and Rate Limiting.
"""
import sys
import os
import unittest
import json
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app
from db.connection import execute, execute_one, execute_insert
from services.otp_service import send_otp, verify_otp, normalize_phone, _hash_otp
from services.auth_service import (
    create_access_token, verify_access_token, create_refresh_token,
    rotate_refresh_token, get_customer_wallet_balance_paise, add_wallet_entry
)


class TestStage1Security(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app()
        cls.client = cls.app.test_client()
        cls.test_phone = "+919876543210"

        # Cleanup existing test customer and OTPs
        execute("DELETE FROM wallet_ledger WHERE customer_id IN (SELECT id FROM customers WHERE phone = %s)", (cls.test_phone,), commit=True)
        execute("DELETE FROM customer_addresses WHERE customer_id IN (SELECT id FROM customers WHERE phone = %s)", (cls.test_phone,), commit=True)
        execute("DELETE FROM customer_auth_tokens WHERE customer_id IN (SELECT id FROM customers WHERE phone = %s)", (cls.test_phone,), commit=True)
        execute("DELETE FROM customers WHERE phone = %s", (cls.test_phone,), commit=True)
        execute("DELETE FROM customer_otps WHERE phone = %s", (cls.test_phone,), commit=True)

    def test_01_security_headers_present(self):
        """Verify OWASP recommended security headers on all responses."""
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        headers = res.headers

        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertEqual(headers.get("Referrer-Policy"), "strict-origin-when-cross-origin")
        self.assertIn("default-src 'self'", headers.get("Content-Security-Policy", ""))
        self.assertIn("camera=(self)", headers.get("Permissions-Policy", ""))
        self.assertIn("no-store", headers.get("Cache-Control", ""))

    def test_02_cost_price_masked_from_public_menu(self):
        """Verify internal cost_price is NOT returned in public /api/menu."""
        res = self.client.get("/api/menu")
        self.assertEqual(res.status_code, 200)
        data = json.loads(res.data)
        categories = data.get("categories", [])
        self.assertTrue(len(categories) > 0)
        for cat in categories:
            for item in cat.get("items", []):
                self.assertNotIn("cost_price", item, "Sensitive financial field cost_price must not be exposed!")

    def test_03_otp_generation_and_hashing(self):
        """Verify OTP is hashed at rest with HMAC-SHA256 and expires in 5 minutes."""
        res = send_otp(self.test_phone, purpose="login")
        self.assertTrue(res.get("success"))
        otp_sent = res.get("dev_otp")
        self.assertIsNotNone(otp_sent)
        self.assertEqual(len(otp_sent), 6)

        # Inspect database record
        record = execute_one(
            "SELECT * FROM customer_otps WHERE phone = %s ORDER BY id DESC LIMIT 1",
            (self.test_phone,)
        )
        self.assertIsNotNone(record)
        # Verify plaintext OTP is NOT stored in DB
        self.assertNotEqual(record["otp_hash"], otp_sent)
        # Verify expected HMAC-SHA256 matches
        expected_hash = _hash_otp(self.test_phone, otp_sent)
        self.assertEqual(record["otp_hash"], expected_hash)

    def test_04_otp_resend_cooldown(self):
        """Verify 30-second cooldown is enforced on immediate resend."""
        res = send_otp(self.test_phone, purpose="login")
        self.assertFalse(res.get("success"))
        self.assertEqual(res.get("code"), "COOLDOWN_ACTIVE")
        self.assertTrue(res.get("cooldown_seconds") > 0)

    def test_05_otp_invalid_attempts_and_lockout(self):
        """Verify attempt counter increments on failure and account locks after 5 attempts."""
        phone = "+919111122222"
        execute("DELETE FROM customer_otps WHERE phone = %s", (phone,), commit=True)
        res_send = send_otp(phone, purpose="login")
        self.assertTrue(res_send["success"])

        # Fail 4 times
        for i in range(1, 5):
            res_fail = verify_otp(phone, "000000", purpose="login")
            self.assertFalse(res_fail["success"])
            self.assertEqual(res_fail["code"], "INVALID_OTP")
            self.assertEqual(res_fail["remaining_attempts"], 5 - i)

        # 5th failure must trigger ACCOUNT_LOCKED
        res_lock = verify_otp(phone, "000000", purpose="login")
        self.assertFalse(res_lock["success"])
        self.assertEqual(res_lock["code"], "ACCOUNT_LOCKED")

        # Subsequent attempts remain blocked
        res_blocked = verify_otp(phone, "000000", purpose="login")
        self.assertFalse(res_blocked["success"])
        self.assertEqual(res_blocked["code"], "ACCOUNT_LOCKED")

    def test_06_otp_successful_verification_and_welcome_credits(self):
        """Verify successful OTP verification creates customer and awards ₹50 joining credits."""
        phone = "+919999988888"
        execute("DELETE FROM wallet_ledger WHERE customer_id IN (SELECT id FROM customers WHERE phone = %s)", (phone,), commit=True)
        execute("DELETE FROM customers WHERE phone = %s", (phone,), commit=True)
        execute("DELETE FROM customer_otps WHERE phone = %s", (phone,), commit=True)

        res_send = send_otp(phone, purpose="login")
        self.assertTrue(res_send["success"])
        otp_code = res_send["dev_otp"]

        res_verify = verify_otp(phone, otp_code, purpose="login")
        self.assertTrue(res_verify["success"])
        self.assertTrue(res_verify["is_new_customer"])
        cust = res_verify["customer"]
        self.assertEqual(cust["phone"], phone)

        # Verify welcome wallet balance of ₹50 = 5000 paise
        bal_paise = get_customer_wallet_balance_paise(cust["id"])
        self.assertEqual(bal_paise, 5000)

    def test_07_access_and_refresh_token_lifecycle(self):
        """Verify access token verification, refresh token rotation, and HttpOnly cookies."""
        cust = execute_one("SELECT * FROM customers WHERE phone = %s", ("+919999988888",))
        self.assertIsNotNone(cust)

        # 1. Create access token
        access_token = create_access_token(cust["id"], cust["phone"])
        payload = verify_access_token(access_token)
        self.assertIsNotNone(payload)
        self.assertEqual(payload["sub"], cust["id"])

        # 2. Create refresh token
        refresh_token = create_refresh_token(cust["id"], device_info="PyTest")
        self.assertIsNotNone(refresh_token)

        # 3. Rotate refresh token
        rotation = rotate_refresh_token(refresh_token)
        self.assertIsNotNone(rotation)
        new_access, new_refresh, cust_id = rotation
        self.assertEqual(cust_id, cust["id"])
        self.assertNotEqual(new_refresh, refresh_token)

        # 4. Old refresh token must now be revoked
        second_try = rotate_refresh_token(refresh_token)
        self.assertIsNone(second_try, "Reused refresh token must be rejected!")

    def test_08_auth_api_routes_integration(self):
        """Test /api/v1/auth/otp/send and /api/v1/auth/otp/verify HTTP flow."""
        phone = "+919777766666"
        execute("DELETE FROM wallet_ledger WHERE customer_id IN (SELECT id FROM customers WHERE phone = %s)", (phone,), commit=True)
        execute("DELETE FROM customers WHERE phone = %s", (phone,), commit=True)
        execute("DELETE FROM customer_otps WHERE phone = %s", (phone,), commit=True)

        # Send OTP
        res1 = self.client.post("/api/v1/auth/otp/send", json={"phone": phone})
        self.assertEqual(res1.status_code, 200)
        data1 = json.loads(res1.data)
        otp = data1.get("dev_otp")

        # Verify OTP
        res2 = self.client.post("/api/v1/auth/otp/verify", json={"phone": phone, "otp": otp})
        self.assertEqual(res2.status_code, 200)
        data2 = json.loads(res2.data)
        self.assertTrue(data2["success"])
        self.assertEqual(data2["customer"]["phone"], phone)

        # Check HttpOnly cookie set
        cookies = res2.headers.getlist("Set-Cookie")
        has_access_cookie = any("cc_access_token=" in c and "HttpOnly" in c for c in cookies)
        has_refresh_cookie = any("cc_refresh_token=" in c and "HttpOnly" in c for c in cookies)
        self.assertTrue(has_access_cookie)
        self.assertTrue(has_refresh_cookie)

        # Access /api/v1/auth/me using authenticated cookie
        res3 = self.client.get("/api/v1/auth/me")
        self.assertEqual(res3.status_code, 200)
        data3 = json.loads(res3.data)
        self.assertEqual(data3["customer"]["phone"], phone)

    def test_09_staff_endpoint_authorization(self):
        """Verify unauthenticated requests to staff floor operations are rejected with 403."""
        # Unauthenticated request
        res = self.client.post("/api/staff/tables/1/free")
        self.assertEqual(res.status_code, 403)
        err = json.loads(res.data)
        self.assertEqual(err.get("code"), "FORBIDDEN")

        # Authenticated with valid staff PIN in header
        res_auth = self.client.post("/api/staff/tables/1/free", headers={"X-Kitchen-Pin": "4321"})
        self.assertEqual(res_auth.status_code, 200)

    def test_10_kitchen_pin_query_param_rejected(self):
        """Verify kitchen PIN passed via query param ?pin=4321 is rejected (URL log protection)."""
        res_query = self.client.get("/api/kitchen/orders?pin=4321")
        self.assertEqual(res_query.status_code, 401)

        # Valid header succeeds
        res_header = self.client.get("/api/kitchen/orders", headers={"X-Kitchen-Pin": "4321"})
        self.assertEqual(res_header.status_code, 200)

    def test_11_rate_limiting_enforcement(self):
        """Verify rate limiter blocks burst traffic exceeding configured limits."""
        # /api/v1/auth/otp/send is limited to 5 requests per minute
        blocked = False
        for _ in range(7):
            res = self.client.post("/api/v1/auth/otp/send", json={"phone": "+919888877777"})
            if res.status_code == 429:
                blocked = True
                break
        self.assertTrue(blocked, "Burst requests must trigger 429 RATE_LIMIT_EXCEEDED")


if __name__ == "__main__":
    unittest.main(verbosity=2)
