# ChaiChowk

A cinematic scroll-driven cafe entrance experience combined with a QR-based table ordering system, AI food assistant, cross-table multiplayer games, kitchen display system, and admin panel.

---

## Quick Start

### 1. Prerequisites

| Tool | Version |
|------|---------|
| Python | 3.11+ |
| MySQL | 8.0+ |
| Node / npm | Not required (vanilla JS, no build step) |

### 2. Clone and set up environment

```bash
git clone <repo>
cd tabletale

python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### 3. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env` and fill in:

- `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`
- `FLASK_SECRET_KEY` — a long random string (run `python -c "import secrets; print(secrets.token_hex(32))"`)
- `ANTHROPIC_API_KEY` — from console.anthropic.com (optional; falls back to rule-based AI)
- `BASE_URL` — your public URL for QR code generation

Generate a hashed admin password:

```bash
python -c "from werkzeug.security import generate_password_hash; print(generate_password_hash('yourpassword'))"
```

Paste the output into `ADMIN_PASSWORD_HASH` in `.env`.

### 4. Set up the database

```bash
mysql -u root -p -e "CREATE DATABASE chaichowk CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u root -p -e "CREATE USER 'chaichowk'@'localhost' IDENTIFIED BY 'yourpassword'; GRANT ALL ON chaichowk.* TO 'chaichowk'@'localhost'; FLUSH PRIVILEGES;"
mysql -u chaichowk -p chaichowk < db/schema.sql
mysql -u chaichowk -p chaichowk < db/seed.sql
```

> **Note**: The seed file includes a default admin user `admin` with password `chaichowk123`.
> Change this in production via the admin panel.

### 5. Add intro frame images (optional but recommended)

The cinematic intro requires a WebP frame sequence placed in:

```
static/frames/desktop/frame_0001.webp  ...  frame_0280.webp
static/frames/mobile/frame_0001.webp   ...  frame_0280.webp
```

#### Generate frames from a video using FFmpeg

```bash
# Desktop (1280px wide, 72% quality)
ffmpeg -i intro.mp4 \
  -vf "fps=30,scale=1280:-2" \
  -c:v libwebp -quality 72 \
  static/frames/desktop/frame_%04d.webp

# Mobile (720px wide, 70% quality)
ffmpeg -i intro.mp4 \
  -vf "fps=30,scale=720:-2" \
  -c:v libwebp -quality 70 \
  static/frames/mobile/frame_%04d.webp
```

Adjust `CONFIG.intro.frameCount` in `static/js/config.js` to match your actual frame count.

If no frames are present the app falls back gracefully to a static branded screen and shows the menu directly.

### 6. Run the development server

```bash
source .venv/bin/activate
flask --app app run --debug
```

App is now at `http://localhost:5000`.

| URL | Description |
|-----|-------------|
| `http://localhost:5000/?table=1` | Customer ordering app (table 1) |
| `http://localhost:5000/kitchen` | Kitchen Display System (PIN from .env) |
| `http://localhost:5000/admin` | Admin panel |
| `http://localhost:5000/login` | Admin login |

---

## Project Structure

```
tabletale/
├── app.py                  Flask application factory
├── config.py               Configuration object (reads .env)
├── requirements.txt
├── .env.example
├── README.md
│
├── db/
│   ├── schema.sql          Full MySQL 8 schema
│   ├── seed.sql            Realistic seed data (5 categories, 25+ items in INR)
│   └── connection.py       Thread-local PyMySQL connection helper
│
├── routes/
│   ├── menu.py             GET /api/menu, /api/menu/availability
│   ├── cart.py             GET/POST/PUT/DELETE /api/cart
│   ├── orders.py           POST /api/orders, GET /api/orders/<id>
│   ├── service.py          POST /api/service-request
│   ├── ai.py               POST /api/ai/suggest
│   ├── arena.py            Lobby, invites, game moves
│   ├── kitchen.py          Kitchen display endpoints (PIN-protected)
│   └── admin.py            Auth, CRUD, stats, QR, CSV export
│
├── services/
│   ├── ai_service.py       Anthropic API + rule-based fallback
│   ├── game_engine.py      Server-side Tic-Tac-Toe, RPS, Trivia logic
│   ├── qr_service.py       Branded QR PNG generation (Pillow)
│   └── stats_service.py    Dashboard KPI queries
│
├── static/
│   ├── css/
│   │   ├── tokens.css      Design tokens ("Roasted Copper" palette)
│   │   ├── base.css        Reset, utilities, components
│   │   ├── intro.css       Cinematic intro styles (Stage 3)
│   │   ├── menu.css        Customer ordering app (Stage 2)
│   │   ├── arena.css       Social games arena (Stage 5)
│   │   ├── kitchen.css     Kitchen display (Stage 6)
│   │   └── admin.css       Admin panel (Stage 7)
│   ├── js/
│   │   ├── config.js       Frame paths, polling intervals, story chapters
│   │   ├── api.js          Fetch wrapper, polling helpers, toast, formatPrice
│   │   ├── intro-player.js Scroll-scrubbed image sequence (Stage 3)
│   │   ├── menu.js         Menu browsing, filters, item cards (Stage 2)
│   │   ├── cart.js         Cart drawer, checkout (Stage 2)
│   │   ├── tracker.js      Live order status (Stage 2)
│   │   ├── ai-chat.js      AI chat sheet (Stage 4)
│   │   ├── arena.js        Lobby, invites (Stage 5)
│   │   ├── games/
│   │   │   ├── ttt.js      Tic-Tac-Toe UI (Stage 5)
│   │   │   ├── rps.js      Rock-Paper-Scissors UI (Stage 5)
│   │   │   └── trivia.js   Trivia game UI (Stage 5)
│   │   ├── kitchen.js      KDS app (Stage 6)
│   │   └── admin.js        Admin app (Stage 7)
│   ├── frames/
│   │   ├── desktop/        frame_0001.webp … frame_NNNN.webp
│   │   └── mobile/         frame_0001.webp … frame_NNNN.webp
│   └── icons/              SVG sprite (Stage 2)
│
└── templates/
    ├── index.html           Customer app shell
    ├── kitchen.html         KDS shell
    ├── admin.html           Admin shell
    ├── login.html           Admin login
    └── 404.html             Error page
```

---

## API Reference (brief)

All API responses use `Content-Type: application/json`.

Error format:
```json
{ "error": "Human-readable message", "code": "MACHINE_CODE" }
```

### Menu
| Method | Path | Auth |
|--------|------|------|
| GET | `/api/menu?table=N` | None |
| GET | `/api/menu/availability` | None |
| GET | `/api/menu/categories` | None |
| GET | `/api/menu/items/<id>` | None |

### Cart & Orders
| Method | Path | Auth |
|--------|------|------|
| GET | `/api/cart?table=N&device=UUID` | None |
| POST | `/api/cart/items` | None |
| PUT | `/api/cart/items/<id>` | None |
| DELETE | `/api/cart/items/<id>` | None |
| POST | `/api/orders` | None |
| GET | `/api/orders/<id>` | None |
| GET | `/api/table/<n>/orders` | None |

### Kitchen (PIN header required: `X-Kitchen-Pin`)
| Method | Path |
|--------|------|
| GET | `/api/kitchen/orders` |
| PATCH | `/api/kitchen/orders/<id>/status` |
| PATCH | `/api/kitchen/items/<id>/stock` |
| GET | `/api/kitchen/history` |

### Admin (Session cookie + CSRF token required)
| Method | Path |
|--------|------|
| POST | `/api/admin/auth/login` |
| GET | `/api/admin/stats` |
| GET | `/api/admin/qr/<table_num>` |
| GET | `/api/admin/export/sales` |

---

## Production Deployment (gunicorn + nginx)

### Install gunicorn (already in requirements.txt)

```bash
gunicorn -w 4 -b 127.0.0.1:8000 "app:create_app()" \
  --access-logfile - --error-logfile - --timeout 60
```

### nginx config snippet

```nginx
server {
    listen 443 ssl http2;
    server_name yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;

    client_max_body_size 10M;

    location /static/ {
        alias /path/to/tabletale/static/;
        expires 7d;
        add_header Cache-Control "public";
    }

    location / {
        proxy_pass         http://127.0.0.1:8000;
        proxy_set_header   Host $host;
        proxy_set_header   X-Real-IP $remote_addr;
        proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
    }
}
```

### systemd service

```ini
[Unit]
Description=ChaiChowk Flask App
After=network.target

[Service]
User=www-data
WorkingDirectory=/path/to/tabletale
EnvironmentFile=/path/to/tabletale/.env
ExecStart=/path/to/tabletale/.venv/bin/gunicorn -w 4 -b 127.0.0.1:8000 "app:create_app()"
Restart=always

[Install]
WantedBy=multi-user.target
```

---

## Security Checklist

- Secrets in `.env` only — never committed, never sent to the browser
- Parameterised SQL throughout (`%s` placeholders via PyMySQL)
- Admin passwords hashed with `werkzeug.security.generate_password_hash` (PBKDF2-SHA256, 600k rounds)
- CSRF tokens on every admin POST/PUT/PATCH/DELETE (session cookie + `X-CSRF-Token` header)
- Rate limiting on AI suggestions (10 req/min per device, in-memory)
- Kitchen PIN verification via `X-Kitchen-Pin` header on every kitchen route
- CORS restricted to configured origins
- Input sanitisation: lengths capped, ENUMs validated, item IDs cross-checked

---

## Testing Checklist

### Stage 1 — Backend foundation
- [ ] `python -c "from app import create_app; app = create_app(); print('OK')"` — passes
- [ ] `GET /api/menu?table=1` — returns categories and items after seeding
- [ ] `GET /api/menu/availability` — returns id/available/low_stock map
- [ ] `POST /api/cart/items` with valid payload — creates cart item, returns cart
- [ ] `POST /api/orders` — creates order, clears cart, returns order with totals
- [ ] `GET /api/kitchen/orders` with correct PIN — returns active tickets
- [ ] `POST /api/admin/auth/login` with admin/chaichowk123 — returns csrf_token
- [ ] `GET /api/admin/qr/1` after login — returns PNG image bytes
- [ ] AI rule-based fallback: `POST /api/ai/suggest` with no ANTHROPIC_API_KEY — returns suggestions

---

## Build Stages

| Stage | Contents |
|-------|---------|
| **1 (complete)** | Folder structure, DB, config, Flask factory, all routes (complete), services, CSS tokens, JS config/api |
| 2 | Customer app: menu UI, cart drawer, order tracker, service buttons, bill/payment, ratings |
| 3 | Cinematic intro player (canvas, scroll scrubbing, story chapters, hotspots, transitions) |
| 4 | AI assistant: chat sheet, suggestions, skeletons, error states |
| 5 | Social Arena: lobby, Tic-Tac-Toe, Rock-Paper-Scissors, Trivia, confetti, leaderboard |
| 6 | Kitchen Display System: ticket lanes, stock panel, alerts, history |
| 7 | Admin panel: dashboard, menu CRUD, table QR, coupons, CSV export, analytics charts |
| 8 | README (this file), test checklist, deployment guide |

