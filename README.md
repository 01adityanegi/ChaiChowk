# ChaiChowk


**AI-Powered QR Table Ordering and Social Gaming Platform for Cafes**

*Every table is a chowk.*

Chai Chowk lets cafe customers scan a QR code on their table and order, pay and play from their phone, with no app download and no login for dine-in. Kitchen staff receive live orders with alerts, and owners get sales, profit and inventory analytics.

---

## Table of contents

- [Problem statement](#problem-statement)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [Cinematic intro frames](#cinematic-intro-frames)
- [Main screens and routes](#main-screens-and-routes)
- [API overview](#api-overview)
- [Security](#security)
- [Testing](#testing)
- [Deployment](#deployment)
- [Known limitations](#known-limitations)
- [Roadmap](#roadmap)
- [Team](#team)
- [License](#license)

---

## Problem statement

Cafes in India still depend on waiters to hand over menus, take orders, pass them to the kitchen and prepare bills. This manual process causes waiting time, wrong or lost orders, billing errors and poor table management. Customers sit idle while food is prepared, and owners have no live view of kitchen load, table status, sales or profit.

Chai Chowk is a low-cost, app-free web system that connects the customer, the kitchen and the owner in real time.

---

## Features

### Customer (dine-in, no login)
- Cinematic scroll-driven intro: walk through the cafe door and sit at your table
- Menu with categories, search, dietary and allergen filters, and item customisation
- Shared table cart so everyone at the table adds to one order
- AI assistant for natural-language dish suggestions with one-tap add to cart
- Live order tracker (Pending, Preparing, Ready, Served)
- Service buttons: call waiter, request bill, water
- Bill with GST, tips, split bill, and payment by UPI, card, netbanking or cash
- Visit badges: collect 7 badges to unlock a reward set by the cafe owner
- Ratings and re-order

### Chowk Arena (cross-table games)
- Tic-Tac-Toe, Rock-Paper-Scissors and Trivia against other tables
- Server-side move validation and daily leaderboard
- Rewards and gift-a-drink between tables

### Kitchen display (`/kitchen`)
- Live order lanes: New, Preparing, Ready
- Full ticket detail with order time, elapsed timer, modifiers and notes
- Sound alerts, late-order highlighting and acknowledgement of new orders
- Out-of-stock switch that updates customer menus

### Admin panel (`/admin`)
- Sales, gross profit, orders, average order value and payment-method split
- Hourly and daily charts, best sellers, peak hours
- Inventory levels and usage charts
- Menu management, table management and QR code generation
- Coupons, badge reward settings, CSV export

### Delivery and takeaway (extension)
- Phone OTP login, saved addresses, delivery fee engine
- Live order tracking and rider app

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | HTML5, CSS3, Vanilla JavaScript (ES modules) |
| Backend | Python 3.11+, Flask |
| Database | MySQL 8 |
| Live updates | `fetch()` polling (Server-Sent Events planned) |
| AI | Anthropic API, called from the backend only |
| Payments | Razorpay (test mode) |
| QR codes | `qrcode` library |
| Maps (delivery) | Leaflet with OpenStreetMap |

---

## Architecture

```
Customer phone (HTML, CSS, JS)
        |
        v
   Flask REST API  ----->  MySQL
        |   |
        |   +-----------> AI API (server side only)
        |   +-----------> Razorpay (payments)
        v
Kitchen display and Admin panel
(live updates by polling)
```

Key database tables: `cafe_tables`, `table_sessions`, `categories`, `menu_items`, `orders`, `order_items`, `bills`, `payments`, `game_sessions`, `customer_badges`, `reward_vouchers`, `admin_users`, `settings`.

---

## Project structure

```
chaichowk/
  app.py                 Flask app factory and blueprint registration
  config.py
  requirements.txt
  .env.example
  README.md
  db/
    schema.sql
    seed.sql
    connection.py
  routes/
    menu.py  cart.py  orders.py  ai.py  arena.py
    kitchen.py  admin.py  service.py
  services/
    ai_service.py  game_engine.py  qr_service.py  stats_service.py
  static/
    css/       tokens.css  base.css  intro.css  menu.css  arena.css  kitchen.css  admin.css
    js/        config.js  intro-player.js  api.js  menu.js  cart.js  tracker.js
               ai-chat.js  arena.js  kitchen.js  admin.js  games/
    frames/    desktop/  mobile/
    icons/
  templates/
    index.html  kitchen.html  admin.html  login.html  404.html
```

Adjust this tree if your folder layout differs.

---

## Getting started

### Prerequisites
- Python 3.11 or newer
- MySQL 8
- ffmpeg (only if you want to generate intro frames)

### 1. Clone the repository
```bash
git clone https://github.com/<your-username>/chaichowk.git
cd chaichowk
```

### 2. Create a virtual environment and install dependencies
```bash
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

### 3. Create the database
```bash
mysql -u root -p -e "CREATE DATABASE chai_chowk CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u root -p chai_chowk < db/schema.sql
mysql -u root -p chai_chowk < db/seed.sql
```

### 4. Configure environment variables
```bash
cp .env.example .env
```
Edit `.env` with your own values (see below).

### 5. Run the app
```bash
python app.py
```
Open `http://127.0.0.1:5000`.

### 6. Try the dine-in flow
1. Open `http://127.0.0.1:5000/?table=4` in a phone-sized browser window.
2. Browse the menu and place an order.
3. Open `http://127.0.0.1:5000/kitchen` on another screen and enter the kitchen PIN.
4. Move the order from Pending to Preparing to Ready and watch the customer tracker update.

---

## Environment variables

Create a `.env` file from `.env.example`. Never commit it.

| Variable | Purpose |
|---|---|
| `SECRET_KEY` | Flask session signing key (long random string) |
| `BASE_URL` | Public URL used in QR codes, for example `https://yourcafe.example.com` |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MySQL connection |
| `KITCHEN_PIN` | PIN for the kitchen screen |
| `ANTHROPIC_API_KEY` | Key for the AI assistant (server side only) |
| `ANTHROPIC_MODEL` | Model name used by the assistant |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay credentials (use test keys while developing) |
| `RAZORPAY_WEBHOOK_SECRET` | Verifies Razorpay webhooks |
| `CAFE_UPI_VPA` | Cafe UPI ID for direct UPI intent and QR |
| `TIMEZONE` | Defaults to `Asia/Kolkata` |

If the AI key is missing or the API fails, the assistant falls back to rule-based suggestions.

---

## Cinematic intro frames

The scroll intro plays a frame sequence (about 250 to 300 images) that shows walking into the cafe and sitting at a table. Extract frames from your video with ffmpeg:

```bash
# Desktop (1280 px wide)
ffmpeg -i intro.mp4 -vf "fps=30,scale=1280:-2" -c:v libwebp -quality 80 static/frames/desktop/frame_%04d.webp

# Mobile (720 px wide)
ffmpeg -i intro.mp4 -vf "fps=30,scale=720:-2" -c:v libwebp -quality 75 static/frames/mobile/frame_%04d.webp
```

Set `frameCount` and the file pattern in `static/js/config.js`. For sharper results, export from a source video of 1080p or higher.

---

## Main screens and routes

| Route | Who uses it | Purpose |
|---|---|---|
| `/?table=N` | Customer | Intro and ordering for table N |
| `/kitchen` | Kitchen staff | Live order display (PIN protected) |
| `/staff/floor` | Waiter | Table status and service requests |
| `/admin` | Owner | Dashboard, menu, tables, QR codes |
| `/rider` | Rider | Delivery app (extension) |
| `/api/health` | Monitoring | Health check |

Opening the site without a valid `?table=N` shows a "scan your table QR code" screen. There is no default table.

---

## API overview

All responses are JSON. Errors use one format: `{"error": "...", "code": "..."}`.

| Area | Example endpoints |
|---|---|
| Session | `POST /api/session` |
| Menu | `GET /api/menu`, `GET /api/menu/availability` |
| Cart and orders | `GET/POST /api/cart`, `POST /api/orders`, `GET /api/orders` |
| AI | `POST /api/ai/suggest` |
| Arena | `GET /api/arena/lobby`, `POST /api/arena/invite`, `POST /api/games/<id>/move` |
| Kitchen | `GET /api/kitchen/orders`, `PATCH /api/kitchen/orders/<id>/status` |
| Billing | `GET /api/bill`, `POST /api/pay/create`, `POST /api/pay/verify` |
| Admin | `GET /api/admin/stats`, `GET /api/admin/qr/<table>` |

Customer requests carry an `X-Session-Token` header. The server derives the table and session from that token, so one table can never read another table's cart, orders or bill.

---

## Security

- Table session tokens and session-scoped queries (no cross-table data access)
- Prices and totals calculated on the server; the browser is never trusted
- Parameterised SQL only
- Admin passwords hashed; CSRF protection and role checks on staff and admin routes
- Payment signature verification and idempotency keys; card details never reach this server
- Rate limiting on AI, order and payment routes
- Secrets only in `.env`; `.env` is git-ignored
- `Cache-Control: no-store` on API responses

Report security issues privately to the maintainers instead of opening a public issue.

---

## Testing

```bash
pytest
```

Suggested manual checklist:
1. Two phones on two different tables cannot see each other's cart or orders.
2. A second device scanning an occupied table is blocked from silently joining.
3. An order appears on the kitchen screen within a few seconds and survives a kitchen reconnect.
4. A failed or abandoned payment can be retried without double charging.
5. Admin revenue matches the payments list for the selected date range.

---

## Deployment

1. Use a Linux server with Python 3.11+ and MySQL 8.
2. Run Flask behind **gunicorn** and **nginx**.
3. Enable HTTPS (for example with Let's Encrypt). HTTPS is required for payment webhooks and UPI flows.
4. Set production values in `.env` and use live gateway keys only after review.
5. Schedule daily database backups.

Example:
```bash
gunicorn -w 3 -b 127.0.0.1:8000 "app:create_app()"
```

---

## Known limitations

- Live updates use polling, which suits a single cafe but is not built for very large scale.
- Payments run in Razorpay test mode until you add live keys and complete verification.
- Browsers cannot always play custom sounds when the page is closed. For reliable kitchen alerts, keep the kitchen display open on a plugged-in tablet with sound enabled.
- GST rates, FSSAI details and data-privacy obligations must be confirmed by the cafe owner with an accountant or lawyer.
- SMS OTP and map services are optional extras and may have usage costs.

---

## Roadmap

- Server-Sent Events or WebSockets for instant updates
- Inventory-linked automatic sold-out switching
- Loyalty wallet and referrals
- Multi-branch support
- Progressive Web App install and offline menu

---

## Team

**Aditya Negi** and **Yash Vishwas**

Project Guide: Mr. Abhijeet Kushwaha
Department of Computer Science and Engineering
Dr. A.P.J. Abdul Kalam Government Institute of Technology, Tanakpur
Academic Session: 2026-27

---

## License

Add a license before publishing. MIT is a common choice for student projects; if you pick it, add a `LICENSE` file and replace this section with `Licensed under the MIT License.`
