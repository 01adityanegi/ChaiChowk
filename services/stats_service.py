"""
Chai Chowk – Statistics Service
Computes KPIs, revenue, gross profit, prep times, and breakdowns.
All queries enforce parameterisation and convert timestamps to Asia/Kolkata (IST).
"""
from __future__ import annotations

from datetime import datetime, date, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")

from db.connection import execute, execute_one


def get_ist_now() -> datetime:
    return datetime.now(IST)


def resolve_date_range(period: Optional[str] = None, from_date: Optional[str] = None, to_date: Optional[str] = None) -> tuple[str, str, str]:
    """
    Returns (start_datetime_str, end_datetime_str, group_by) in IST.
    Defaults to 'today'.
    """
    now_ist = get_ist_now()
    today_ist = now_ist.date()

    if period == "yesterday":
        y = today_ist - timedelta(days=1)
        start = f"{y} 00:00:00"
        end = f"{y} 23:59:59"
        group = "hour"
    elif period == "7d":
        start_d = today_ist - timedelta(days=6)
        start = f"{start_d} 00:00:00"
        end = f"{today_ist} 23:59:59"
        group = "day"
    elif period == "30d":
        start_d = today_ist - timedelta(days=29)
        start = f"{start_d} 00:00:00"
        end = f"{today_ist} 23:59:59"
        group = "day"
    elif from_date and to_date:
        start = f"{from_date} 00:00:00"
        end = f"{to_date} 23:59:59"
        d1 = datetime.strptime(from_date, "%Y-%m-%d").date()
        d2 = datetime.strptime(to_date, "%Y-%m-%d").date()
        group = "hour" if (d2 - d1).days <= 1 else "day"
    else:  # 'today' default
        start = f"{today_ist} 00:00:00"
        end = f"{today_ist} 23:59:59"
        group = "hour"

    return start, end, group


def get_dashboard_stats(
    period: Optional[str] = "today",
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    group_by: Optional[str] = None,
) -> dict:
    start_str, end_str, default_group = resolve_date_range(period, from_date, to_date)
    group = group_by or default_group

    # 1. Summary KPIs (Revenue, Tax, Discount, Profit, AOV, Orders)
    # Revenue = subtotal - discount (Net Sales) for paid/captured orders
    kpi_row = execute_one(
        """
        SELECT
            COUNT(DISTINCT o.id) AS order_count,
            COALESCE(SUM(o.subtotal - o.discount_amount), 0) AS net_revenue,
            COALESCE(SUM(o.total_amount), 0) AS gross_revenue,
            COALESCE(SUM(o.tax_amount), 0) AS tax_collected,
            COALESCE(SUM(o.discount_amount), 0) AS discounts_given,
            COALESCE(AVG(o.total_amount), 0) AS avg_order_value,
            COALESCE(
                AVG(TIMESTAMPDIFF(SECOND, o.placed_at, COALESCE(o.ready_at, o.placed_at)) / 60),
                0
            ) AS avg_prep_minutes
        FROM orders o
        WHERE o.placed_at BETWEEN %s AND %s
          AND o.status NOT IN ('cancelled')
          AND o.payment_status = 'paid'
        """,
        (start_str, end_str),
    ) or {}

    # 2. Total Cost of Goods Sold (COGS) to calculate Gross Profit
    cogs_row = execute_one(
        """
        SELECT COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost, mi.cost_price, 0)), 0) AS total_cogs
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        LEFT JOIN menu_items mi ON mi.id = oi.item_id
        WHERE o.placed_at BETWEEN %s AND %s
          AND o.status NOT IN ('cancelled')
          AND o.payment_status = 'paid'
        """,
        (start_str, end_str),
    ) or {}

    net_revenue = float(kpi_row.get("net_revenue", 0.0))
    total_cogs = float(cogs_row.get("total_cogs", 0.0))
    gross_profit = round(net_revenue - total_cogs, 2)
    profit_margin = round((gross_profit / net_revenue * 100), 1) if net_revenue > 0 else 0.0

    # 3. Chart Timeline (Hourly or Daily breakdown)
    if group == "day":
        chart_sql = """
            WITH filtered_orders AS (
                SELECT 
                    o.id,
                    DATE(CONVERT_TZ(o.placed_at, '+00:00', '+05:30')) AS order_date,
                    (o.subtotal - o.discount_amount) AS net_revenue
                FROM orders o
                WHERE o.placed_at BETWEEN %s AND %s
                  AND o.status NOT IN ('cancelled')
                  AND o.payment_status = 'paid'
            ),
            order_costs AS (
                SELECT
                    fo.id AS order_id,
                    fo.order_date,
                    fo.net_revenue,
                    COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost, mi.cost_price, 0)), 0) AS order_cost
                FROM filtered_orders fo
                LEFT JOIN order_items oi ON oi.order_id = fo.id
                LEFT JOIN menu_items mi ON mi.id = oi.item_id
                GROUP BY fo.id, fo.order_date, fo.net_revenue
            )
            SELECT 
                DATE_FORMAT(oc.order_date, '%%Y-%%m-%%d') AS time_label,
                COUNT(oc.order_id) AS orders,
                COALESCE(SUM(oc.net_revenue), 0) AS revenue,
                COALESCE(SUM(oc.order_cost), 0) AS cost
            FROM order_costs oc
            GROUP BY oc.order_date
            ORDER BY oc.order_date ASC
        """
    else:
        chart_sql = """
            WITH RECURSIVE hours_seq AS (
                SELECT 8 AS hr
                UNION ALL
                SELECT hr + 1 FROM hours_seq WHERE hr < 23
            ),
            filtered_orders AS (
                SELECT 
                    o.id,
                    HOUR(CONVERT_TZ(o.placed_at, '+00:00', '+05:30')) AS order_hour,
                    (o.subtotal - o.discount_amount) AS net_revenue
                FROM orders o
                WHERE o.placed_at BETWEEN %s AND %s
                  AND o.status NOT IN ('cancelled')
                  AND o.payment_status = 'paid'
            ),
            order_costs AS (
                SELECT
                    fo.id AS order_id,
                    fo.order_hour,
                    fo.net_revenue,
                    COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost, mi.cost_price, 0)), 0) AS order_cost
                FROM filtered_orders fo
                LEFT JOIN order_items oi ON oi.order_id = fo.id
                LEFT JOIN menu_items mi ON mi.id = oi.item_id
                GROUP BY fo.id, fo.order_hour, fo.net_revenue
            )
            SELECT 
                CONCAT(LPAD(hs.hr, 2, '0'), ':00') AS time_label,
                COUNT(oc.order_id) AS orders,
                COALESCE(SUM(oc.net_revenue), 0) AS revenue,
                COALESCE(SUM(oc.order_cost), 0) AS cost
            FROM hours_seq hs
            LEFT JOIN order_costs oc ON oc.order_hour = hs.hr
            GROUP BY hs.hr
            ORDER BY hs.hr ASC
        """

    timeline_rows = execute(chart_sql, (start_str, end_str))
    chart_timeline = []
    for r in timeline_rows:
        rev = float(r["revenue"])
        cst = float(r["cost"])
        chart_timeline.append({
            "label": str(r["time_label"]),
            "orders": int(r["orders"]),
            "revenue": rev,
            "cost": cst,
            "profit": round(rev - cst, 2),
        })

    # 4. Best Sellers by Quantity and Profit (with image_url for UI thumbnails)
    best_sellers = execute(
        """
        SELECT
            mi.id,
            mi.name,
            mi.image_url,
            c.name AS category_name,
            SUM(oi.quantity) AS qty_sold,
            SUM(oi.line_total) AS revenue,
            SUM(oi.quantity * (oi.unit_price - COALESCE(oi.unit_cost, mi.cost_price, 0))) AS profit
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        JOIN menu_items mi ON mi.id = oi.item_id
        JOIN categories c ON c.id = mi.category_id
        WHERE o.placed_at BETWEEN %s AND %s
          AND o.status NOT IN ('cancelled')
          AND o.payment_status = 'paid'
        GROUP BY mi.id, mi.name, mi.image_url, c.name
        ORDER BY qty_sold DESC
        LIMIT 10
        """,
        (start_str, end_str),
    )
    for b in best_sellers:
        b["qty_sold"] = int(b["qty_sold"])
        b["revenue"] = float(b["revenue"])
        b["profit"] = float(b["profit"])

    # 5. Payment Methods Split (UPI, Card, Cash)
    pm_rows = execute(
        """
        SELECT
            LOWER(COALESCE(payment_method, 'upi')) AS method,
            COUNT(*) AS count,
            COALESCE(SUM(total_amount), 0) AS amount
        FROM orders
        WHERE placed_at BETWEEN %s AND %s
          AND status NOT IN ('cancelled')
          AND payment_status = 'paid'
        GROUP BY method
        ORDER BY amount DESC
        """,
        (start_str, end_str),
    )
    METHOD_NAMES = {
        "upi": "UPI",
        "card": "Credit / Debit Card",
        "cash": "Cash",
    }
    method_dict = {
        "upi": {"method": "upi", "name": "UPI", "count": 0, "amount": 0.0},
        "card": {"method": "card", "name": "Credit / Debit Card", "count": 0, "amount": 0.0},
        "cash": {"method": "cash", "name": "Cash", "count": 0, "amount": 0.0},
    }
    for pm in pm_rows:
        m_key = pm["method"]
        if m_key in method_dict:
            method_dict[m_key]["count"] = int(pm["count"])
            method_dict[m_key]["amount"] = float(pm["amount"])
        else:
            method_dict[m_key] = {
                "method": m_key,
                "name": METHOD_NAMES.get(m_key, m_key.title()),
                "count": int(pm["count"]),
                "amount": float(pm["amount"]),
            }
    payment_methods = list(method_dict.values())

    # 6. Table Turnover
    table_turnover = execute(
        """
        SELECT
            ct.table_number,
            ct.label,
            ct.status,
            COUNT(DISTINCT ts.id) AS sessions_count,
            COALESCE(SUM(o.total_amount), 0) AS total_spent
        FROM cafe_tables ct
        LEFT JOIN table_sessions ts ON ts.table_id = ct.id AND ts.started_at BETWEEN %s AND %s
        LEFT JOIN orders o ON o.session_id = ts.id AND o.payment_status = 'paid'
        WHERE ct.is_active = TRUE
        GROUP BY ct.id, ct.table_number, ct.label, ct.status
        ORDER BY ct.table_number ASC
        """,
        (start_str, end_str),
    )
    for tt in table_turnover:
        tt["sessions_count"] = int(tt["sessions_count"])
        tt["total_spent"] = float(tt["total_spent"])

    # 7. Orders by Category (for Donut Chart)
    cat_rows = execute(
        """
        SELECT
            c.name AS category_name,
            COUNT(DISTINCT o.id) AS orders_count,
            COALESCE(SUM(oi.quantity), 0) AS item_qty,
            COALESCE(SUM(oi.line_total), 0) AS revenue
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        JOIN menu_items mi ON mi.id = oi.item_id
        JOIN categories c ON c.id = mi.category_id
        WHERE o.placed_at BETWEEN %s AND %s
          AND o.status NOT IN ('cancelled')
          AND o.payment_status = 'paid'
        GROUP BY c.id, c.name
        ORDER BY orders_count DESC, item_qty DESC
        """,
        (start_str, end_str),
    )
    total_cat_orders = sum(int(r["orders_count"]) for r in cat_rows) or 0
    orders_by_category = []
    for r in cat_rows:
        cnt = int(r["orders_count"])
        orders_by_category.append({
            "category_name": r["category_name"],
            "orders_count": cnt,
            "item_qty": int(r["item_qty"]),
            "revenue": float(r["revenue"]),
            "pct": round((cnt / total_cat_orders) * 100, 1) if total_cat_orders > 0 else 0.0,
        })

    # 8. Order Status Breakdown (for Semi-Circle Gauge)
    status_rows = execute(
        """
        SELECT LOWER(o.status) AS status, COUNT(*) AS cnt
        FROM orders o
        WHERE o.placed_at BETWEEN %s AND %s
        GROUP BY LOWER(o.status)
        """,
        (start_str, end_str),
    )
    status_counts = {"completed": 0, "preparing": 0, "pending": 0, "cancelled": 0}
    for sr in status_rows:
        st = sr["status"]
        cnt = int(sr["cnt"])
        if st in ("served", "completed", "delivered"):
            status_counts["completed"] += cnt
        elif st in ("preparing", "ready"):
            status_counts["preparing"] += cnt
        elif st in ("cancelled",):
            status_counts["cancelled"] += cnt
        else:
            status_counts["pending"] += cnt
    status_counts["total"] = sum(status_counts.values())

    # 9. New Customers (distinct sessions/phones) & Previous Period Deltas
    cust_row = execute_one(
        """
        SELECT COUNT(DISTINCT COALESCE(NULLIF(o.customer_phone, ''), CAST(o.session_id AS CHAR))) AS customers
        FROM orders o
        WHERE o.placed_at BETWEEN %s AND %s
          AND o.status NOT IN ('cancelled')
        """,
        (start_str, end_str),
    ) or {}
    new_customers = int(cust_row.get("customers", 0))

    start_dt = datetime.strptime(start_str, "%Y-%m-%d %H:%M:%S")
    end_dt = datetime.strptime(end_str, "%Y-%m-%d %H:%M:%S")
    span = (end_dt - start_dt) + timedelta(seconds=1)
    prev_start_str = (start_dt - span).strftime("%Y-%m-%d %H:%M:%S")
    prev_end_str = (start_dt - timedelta(seconds=1)).strftime("%Y-%m-%d %H:%M:%S")

    prev_kpi = execute_one(
        """
        SELECT
            COUNT(DISTINCT o.id) AS order_count,
            COALESCE(SUM(o.subtotal - o.discount_amount), 0) AS net_revenue,
            COALESCE(AVG(o.total_amount), 0) AS avg_order_value
        FROM orders o
        WHERE o.placed_at BETWEEN %s AND %s
          AND o.status NOT IN ('cancelled')
          AND o.payment_status = 'paid'
        """,
        (prev_start_str, prev_end_str),
    ) or {}

    def _delta_pct(curr: float, prev: float) -> float:
        if prev <= 0:
            return 100.0 if curr > 0 else 0.0
        return round(((curr - prev) / prev) * 100, 1)

    order_count = int(kpi_row.get("order_count", 0))
    aov = float(kpi_row.get("avg_order_value", 0.0))

    # 10. Business Insights
    peak_rev_pt = max(chart_timeline, key=lambda x: x["revenue"], default=None)
    peak_ord_pt = max(chart_timeline, key=lambda x: x["orders"], default=None)

    return {
        "summary": {
            "order_count": order_count,
            "net_revenue": net_revenue,
            "gross_revenue": float(kpi_row.get("gross_revenue", 0.0)),
            "cogs": total_cogs,
            "gross_profit": gross_profit,
            "profit_margin": profit_margin,
            "tax_collected": float(kpi_row.get("tax_collected", 0.0)),
            "discounts_given": float(kpi_row.get("discounts_given", 0.0)),
            "avg_order_value": aov,
            "avg_prep_minutes": round(float(kpi_row.get("avg_prep_minutes", 0.0)), 1),
            "new_customers": new_customers,
            "revenue_delta_pct": _delta_pct(net_revenue, float(prev_kpi.get("net_revenue", 0.0))),
            "orders_delta_pct": _delta_pct(order_count, float(prev_kpi.get("order_count", 0))),
            "aov_delta_pct": _delta_pct(aov, float(prev_kpi.get("avg_order_value", 0.0))),
        },
        "timeline": chart_timeline,
        "best_sellers": best_sellers,
        "payment_methods": payment_methods,
        "orders_by_category": orders_by_category,
        "order_status": status_counts,
        "table_turnover": table_turnover,
        "insights": {
            "peak_hour": peak_rev_pt["label"] if peak_rev_pt and peak_rev_pt["revenue"] > 0 else "--",
            "peak_revenue": peak_rev_pt["revenue"] if peak_rev_pt else 0.0,
            "peak_orders_hour": peak_ord_pt["label"] if peak_ord_pt and peak_ord_pt["orders"] > 0 else "--",
            "peak_orders": peak_ord_pt["orders"] if peak_ord_pt else 0,
            "top_category": orders_by_category[0]["category_name"] if orders_by_category else "--",
            "top_item": best_sellers[0]["name"] if best_sellers else "--",
        },
        "filters": {
            "period": period,
            "start": start_str,
            "end": end_str,
            "group": group,
        },
    }
