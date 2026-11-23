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
            SELECT
                DATE(o.placed_at) AS time_label,
                COUNT(o.id) AS orders,
                COALESCE(SUM(o.subtotal - o.discount_amount), 0) AS revenue,
                COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost, 0)), 0) AS cost
            FROM orders o
            LEFT JOIN order_items oi ON oi.order_id = o.id
            WHERE o.placed_at BETWEEN %s AND %s
              AND o.status NOT IN ('cancelled')
              AND o.payment_status = 'paid'
            GROUP BY DATE(o.placed_at)
            ORDER BY DATE(o.placed_at) ASC
        """
    else:
        chart_sql = """
            SELECT
                CONCAT(LPAD(HOUR(o.placed_at), 2, '0'), ':00') AS time_label,
                COUNT(DISTINCT o.id) AS orders,
                COALESCE(SUM(o.subtotal - o.discount_amount), 0) AS revenue,
                COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost, 0)), 0) AS cost
            FROM orders o
            LEFT JOIN order_items oi ON oi.order_id = o.id
            WHERE o.placed_at BETWEEN %s AND %s
              AND o.status NOT IN ('cancelled')
              AND o.payment_status = 'paid'
            GROUP BY HOUR(o.placed_at)
            ORDER BY HOUR(o.placed_at) ASC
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

    # 4. Best Sellers by Quantity and Profit
    best_sellers = execute(
        """
        SELECT
            mi.id,
            mi.name,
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
        GROUP BY mi.id, mi.name, c.name
        ORDER BY qty_sold DESC
        LIMIT 10
        """,
        (start_str, end_str),
    )
    for b in best_sellers:
        b["qty_sold"] = int(b["qty_sold"])
        b["revenue"] = float(b["revenue"])
        b["profit"] = float(b["profit"])

    # 5. Payment Methods Split
    pm_rows = execute(
        """
        SELECT
            COALESCE(payment_method, 'upi') AS method,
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
    payment_methods = []
    for pm in pm_rows:
        payment_methods.append({
            "method": pm["method"],
            "count": int(pm["count"]),
            "amount": float(pm["amount"]),
        })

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

    return {
        "summary": {
            "order_count": int(kpi_row.get("order_count", 0)),
            "net_revenue": net_revenue,
            "gross_revenue": float(kpi_row.get("gross_revenue", 0.0)),
            "cogs": total_cogs,
            "gross_profit": gross_profit,
            "profit_margin": profit_margin,
            "tax_collected": float(kpi_row.get("tax_collected", 0.0)),
            "discounts_given": float(kpi_row.get("discounts_given", 0.0)),
            "avg_order_value": float(kpi_row.get("avg_order_value", 0.0)),
            "avg_prep_minutes": round(float(kpi_row.get("avg_prep_minutes", 0.0)), 1),
        },
        "timeline": chart_timeline,
        "best_sellers": best_sellers,
        "payment_methods": payment_methods,
        "table_turnover": table_turnover,
        "filters": {
            "period": period,
            "start": start_str,
            "end": end_str,
            "group": group,
        },
    }
