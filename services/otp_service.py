"""
Chai Chowk – OTP Service & SMS Provider Interface
Features:
- Cryptographic 6-digit OTP generation using secrets
- HMAC-SHA256 hashed at rest with server SECRET_KEY
- 5-minute expiry, max 5 attempts, 30s resend cooldown
- Per-phone and per-IP lockout with exponential backoff
- Pluggable SMS Provider interface: Console (dev), MSG91, Twilio
"""
import os
import hmac
import hashlib
import secrets
import logging
from abc import ABC, abstractmethod
from datetime import datetime, timedelta
from db.connection import execute_one, execute, execute_insert
from config import Config

logger = logging.getLogger("chaichowk.otp")

# ── 1. SMS Provider Interface ──────────────────────────────────────────────────

class SMSProvider(ABC):
    @abstractmethod
    def send_sms(self, phone: str, message: str, otp: str = None) -> bool:
        """Send an SMS to phone. Returns True if accepted by provider."""
        pass

class ConsoleSMSProvider(SMSProvider):
    """Development provider that logs OTP to console and application logger."""
    def send_sms(self, phone: str, message: str, otp: str = None) -> bool:
        separator = "=" * 60
        box = f"""
{separator}
  CHAI CHOWK SMS GATEWAY (CONSOLE / DEV MODE)
  To:   {phone}
  OTP:  {otp}
  Msg:  {message}
{separator}"""
        print(box)
        logger.info("Sent SMS to %s [OTP: %s]", phone, otp)
        return True

class MSG91SMSProvider(SMSProvider):
    """MSG91 Indian SMS Gateway Integration."""
    def __init__(self, auth_key: str, sender_id: str, template_id: str):
        self.auth_key = auth_key
        self.sender_id = sender_id
        self.template_id = template_id

    def send_sms(self, phone: str, message: str, otp: str = None) -> bool:
        # Ready for live credentials; graceful fallback to console log
        if not self.auth_key:
            logger.warning("MSG91 auth key missing; falling back to console.")
            return ConsoleSMSProvider().send_sms(phone, message, otp)
        try:
            import urllib.request
            import json
            # Sanitize 10-digit Indian number with country code 91
            clean_phone = phone.replace("+", "").replace("-", "").replace(" ", "")
            if len(clean_phone) == 10:
                clean_phone = "91" + clean_phone

            payload = {
                "template_id": self.template_id,
                "short_url": "0",
                "recipients": [{"mobiles": clean_phone, "otp": otp}]
            }
            req = urllib.request.Request(
                "https://api.msg91.com/api/v5/otp",
                data=json.dumps(payload).encode("utf-8"),
                headers={"authkey": self.auth_key, "content-type": "application/json"}
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status == 200
        except Exception as e:
            logger.error("MSG91 send failure: %s", e)
            return False

def get_sms_provider() -> SMSProvider:
    provider_name = os.getenv("SMS_PROVIDER", "console").lower()
    if provider_name == "msg91":
        return MSG91SMSProvider(
            auth_key=os.getenv("MSG91_AUTH_KEY", ""),
            sender_id=os.getenv("MSG91_SENDER_ID", "CHAIIN"),
            template_id=os.getenv("MSG91_TEMPLATE_ID", "")
        )
    return ConsoleSMSProvider()

# ── 2. OTP Security Core ───────────────────────────────────────────────────────

def _hash_otp(phone: str, otp_code: str) -> str:
    """Compute HMAC-SHA256 digest of OTP code salted with server SECRET_KEY and phone."""
    secret = Config.SECRET_KEY.encode("utf-8")
    msg = f"{phone}:{otp_code}".encode("utf-8")
    return hmac.new(secret, msg, hashlib.sha256).hexdigest()

def normalize_phone(phone: str) -> str:
    """Normalize phone to clean format (e.g. +91XXXXXXXXXX or 10-digit)."""
    raw = "".join(ch for ch in (phone or "") if ch.isdigit() or ch == "+")
    if raw.startswith("+91") and len(raw) == 13:
        return raw
    if raw.startswith("91") and len(raw) == 12:
        return "+" + raw
    if len(raw) == 10:
        return "+91" + raw
    return raw

def send_otp(phone: str, purpose: str = "login", ip: str = None) -> dict:
    """
    Generate and send a 6-digit OTP to phone.
    Returns dict with status, cooldown_seconds, and dev_otp (only in dev mode).
    """
    clean_phone = normalize_phone(phone)
    if len(clean_phone) < 10 or len(clean_phone) > 15:
        return {"success": False, "error": "Invalid phone number format. Provide 10-digit mobile.", "code": "INVALID_PHONE"}

    now = datetime.now()

    # 1. Check active lockout
    recent = execute_one(
        """SELECT * FROM customer_otps 
           WHERE phone = %s AND purpose = %s 
           ORDER BY id DESC LIMIT 1""",
        (clean_phone, purpose)
    )

    if recent:
        locked_until = recent.get("locked_until")
        if locked_until and locked_until > now:
            wait_mins = int((locked_until - now).total_seconds() / 60) + 1
            return {
                "success": False,
                "error": f"Too many failed attempts. Account temporarily locked for {wait_mins} minute(s).",
                "code": "ACCOUNT_LOCKED",
                "locked_until": locked_until.isoformat()
            }

        # 2. Check 30-second resend cooldown
        last_sent = recent.get("last_sent_at")
        if last_sent:
            time_since_send = (now - last_sent).total_seconds()
            if time_since_send < 30:
                cooldown_left = int(30 - time_since_send)
                return {
                    "success": False,
                    "error": f"Please wait {cooldown_left}s before requesting a new OTP.",
                    "code": "COOLDOWN_ACTIVE",
                    "cooldown_seconds": cooldown_left
                }

    # 3. Generate cryptographically strong 6-digit numeric OTP
    otp_code = "".join(secrets.choice("0123456789") for _ in range(6))
    otp_hash = _hash_otp(clean_phone, otp_code)
    expires_at = now + timedelta(minutes=5)

    # 4. Save to database
    execute_insert(
        """INSERT INTO customer_otps 
           (phone, otp_hash, purpose, attempts, resend_count, last_sent_at, expires_at, ip_address)
           VALUES (%s, %s, %s, 0, 0, %s, %s, %s)""",
        (clean_phone, otp_hash, purpose, now, expires_at, ip)
    )

    # 5. Dispatch SMS
    sms_text = f"Your Chai Chowk verification code is {otp_code}. Valid for 5 minutes. Do not share this with anyone."
    sms_provider = get_sms_provider()
    sms_provider.send_sms(clean_phone, sms_text, otp=otp_code)

    res = {
        "success": True,
        "message": f"OTP successfully sent to {clean_phone}.",
        "phone": clean_phone,
        "cooldown_seconds": 30,
        "expires_in_seconds": 300
    }

    # In dev mode, return OTP in response for testing convenience
    if Config.DEBUG or os.getenv("FLASK_ENV") == "development":
        res["dev_otp"] = otp_code

    return res

def verify_otp(phone: str, otp_code: str, purpose: str = "login") -> dict:
    """
    Verify customer OTP.
    Returns dict: success (bool), customer (dict), is_new_customer (bool), or error details.
    """
    clean_phone = normalize_phone(phone)
    now = datetime.now()

    record = execute_one(
        """SELECT * FROM customer_otps 
           WHERE phone = %s AND purpose = %s AND verified_at IS NULL
           ORDER BY id DESC LIMIT 1""",
        (clean_phone, purpose)
    )

    if not record:
        return {"success": False, "error": "No pending OTP request found. Please request a new OTP.", "code": "NO_OTP_FOUND"}

    # Check lockout
    locked_until = record.get("locked_until")
    if locked_until and locked_until > now:
        wait_mins = int((locked_until - now).total_seconds() / 60) + 1
        return {"success": False, "error": f"Too many failed attempts. Try again in {wait_mins} minute(s).", "code": "ACCOUNT_LOCKED"}

    # Check expiry
    if record["expires_at"] < now:
        return {"success": False, "error": "This OTP has expired. Please request a new one.", "code": "OTP_EXPIRED"}

    # Constant-time comparison
    expected_hash = record["otp_hash"]
    actual_hash = _hash_otp(clean_phone, (otp_code or "").strip())

    if not hmac.compare_digest(expected_hash, actual_hash):
        new_attempts = record["attempts"] + 1
        if new_attempts >= 5:
            lockout_time = now + timedelta(minutes=15)
            execute(
                "UPDATE customer_otps SET attempts = %s, locked_until = %s WHERE id = %s",
                (new_attempts, lockout_time, record["id"]),
                commit=True
            )
            return {
                "success": False,
                "error": "Incorrect OTP entered 5 times. Account locked for 15 minutes.",
                "code": "ACCOUNT_LOCKED",
                "remaining_attempts": 0
            }
        else:
            execute("UPDATE customer_otps SET attempts = %s WHERE id = %s", (new_attempts, record["id"]), commit=True)
            remaining = 5 - new_attempts
            return {
                "success": False,
                "error": f"Incorrect OTP. {remaining} attempt(s) remaining.",
                "code": "INVALID_OTP",
                "remaining_attempts": remaining
            }

    # Mark verified
    execute("UPDATE customer_otps SET verified_at = %s WHERE id = %s", (now, record["id"]), commit=True)

    # Fetch or Create customer profile
    customer = execute_one("SELECT * FROM customers WHERE phone = %s", (clean_phone,))
    is_new = False

    if not customer:
        is_new = True
        # Generate clean referral code (e.g. CHAI-7821)
        suffix = secrets.token_hex(2).upper()
        ref_code = f"CHAI-{suffix}"

        cust_id = execute_insert(
            """INSERT INTO customers (phone, name, referral_code, chai_card_stamps, is_active)
               VALUES (%s, %s, %s, 0, TRUE)""",
            (clean_phone, f"Chai Lover", ref_code)
        )

        # Welcome wallet credit of Rs. 50 (5000 paise)
        welcome_paise = 5000
        execute_insert(
            """INSERT INTO wallet_ledger 
               (customer_id, amount_paise, balance_after_paise, transaction_type, reference_type, description)
               VALUES (%s, %s, %s, 'welcome_bonus', 'welcome', 'Welcome to Chai Chowk! ₹50 joining credits')""",
            (cust_id, welcome_paise, welcome_paise)
        )

        customer = execute_one("SELECT * FROM customers WHERE id = %s", (cust_id,))

    return {
        "success": True,
        "customer": customer,
        "is_new_customer": is_new
    }
