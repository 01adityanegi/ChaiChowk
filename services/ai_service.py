"""
AI culinary assistant service.

Calls the Anthropic Messages API with multi-turn context and cart-aware
pairing, and falls back to a multi-signal culinary & pairing engine when
the API key is absent or unavailable.
"""
from __future__ import annotations

import json
import re
from typing import Any


# ── Multi-signal culinary & pairing engine (smart local fallback) ─────────────

_SYNONYM_GROUPS: list[tuple[list[str], list[str]]] = [
    (["chai", "tea", "masala", "kulhad", "adrak", "cutting"], ["chai", "tea", "masala", "adrak", "elaichi", "kahwa", "irani"]),
    (["coffee", "espresso", "latte", "cappuccino", "brew", "mocha", "caffeine"], ["coffee", "espresso", "latte", "cappuccino", "americano", "mocha", "brew"]),
    (["cold", "iced", "chilled", "cool", "refreshing", "summer", "shake", "frappe", "cooling"], ["cold", "iced", "chill", "shake", "frappe", "mojito", "cooler", "brew"]),
    (["hot", "warm", "cozy", "rainy", "monsoon", "comfort", "tired", "sleepy"], ["hot", "warm", "chai", "soup", "maggi", "bun", "toast", "adrak", "espresso"]),
    (["spicy", "fiery", "heat", "masaledar", "tangy", "chatpata", "piquant"], ["spicy", "peri", "masala", "chilli", "jalapeno", "tandoori", "schezwan"]),
    (["sweet", "dessert", "sugary", "chocolate", "cake", "brownie", "craving"], ["sweet", "dessert", "chocolate", "brownie", "cake", "cookie", "caramel", "honey", "waffle"]),
    (["snack", "bite", "quick", "street", "crispy", "crunchy", "samosa", "fries", "pakora"], ["snack", "samosa", "bun", "toast", "fries", "pakora", "sandwich", "maggi", "puff", "nachos"]),
    (["cheese", "cheesy", "creamy", "melted"], ["cheese", "cheesy", "paneer", "creamy", "butter", "maska"]),
    (["ginger", "adrak", "headache", "sore throat"], ["ginger", "adrak", "kahwa", "masala"]),
    (["healthy", "light", "fresh", "diet", "low calorie"], ["healthy", "light", "green", "kahwa", "salad", "oat", "grilled"]),
    (["filling", "heavy", "hungry", "meal", "breakfast", "brunch", "lunch"], ["sandwich", "maggi", "toast", "bowl", "platter", "combo", "bun", "panini"]),
    (["energy", "energize", "wake", "study", "work", "focus"], ["espresso", "coffee", "cold brew", "americano", "masala chai", "double"]),
]

_GREETING_WORDS = {"hi", "hello", "hey", "namaste", "hola", "hii", "yo", "good morning", "good evening", "good afternoon"}
_SURPRISE_WORDS = ("surprise", "popular", "bestseller", "best seller", "recommend", "signature", "famous", "chef", "what should i order")

_BEVERAGE_SLUGS = {"chai-specials", "hot-beverages", "cold-beverages", "beverages", "chai", "coffee"}
_FOOD_SLUGS = {"snacks", "street-bites", "desserts", "bakery", "food", "quick-bites", "mains"}


def _enrich_suggestion(sug: dict, item_by_id: dict[int, dict]) -> dict:
    item = item_by_id.get(sug.get("item_id"))
    if not item:
        return sug
    return {
        "item_id": item["id"],
        "reason": sug.get("reason", ""),
        "name": item.get("name", ""),
        "base_price": float(item.get("base_price", 0)),
        "image_url": item.get("image_url") or "",
        "is_veg": bool(item.get("is_veg")),
        "is_vegan": bool(item.get("is_vegan")),
        "is_gluten_free": bool(item.get("is_gluten_free")),
    }


def _extract_price_bounds(q: str) -> tuple[float | None, float | None]:
    between = re.search(r"between\s*(?:rs\.?|inr|₹)?\s*(\d+)\s*(?:and|to|-)\s*(?:rs\.?|inr|₹)?\s*(\d+)", q)
    if between:
        lo, hi = float(between.group(1)), float(between.group(2))
        return (min(lo, hi), max(lo, hi))
    m = re.search(r"(?:under|below|less than|within|max|budget|upto|up to)\s*(?:rs\.?|inr|₹)?\s*(\d+)", q)
    if m:
        return (None, float(m.group(1)))
    around = re.search(r"(?:around|about|near)\s*(?:rs\.?|inr|₹)?\s*(\d+)", q)
    if around:
        val = float(around.group(1))
        return (max(0.0, val - 50), val + 50)
    if any(w in q for w in ("cheap", "budget", "affordable", "inexpensive")):
        return (None, 180.0)
    return (None, None)


def _is_beverage(item: dict) -> bool:
    slug = (item.get("category_slug") or "").lower()
    name = (item.get("name") or "").lower()
    if slug in _BEVERAGE_SLUGS:
        return True
    return any(w in name for w in ("chai", "tea", "coffee", "latte", "brew", "shake", "cooler", "mojito"))


def _build_item_reason(item: dict, q: str, paired_with: str | None = None) -> str:
    parts: list[str] = []
    if paired_with:
        parts.append(f"Pairs wonderfully with {paired_with}")
    if item.get("is_vegan"):
        parts.append("100% plant-based favorite")
    elif item.get("is_gluten_free"):
        parts.append("Naturally gluten-free")

    if int(item.get("spice_level") or 0) >= 2 and any(w in q for w in ("spicy", "hot", "fiery", "chatpata")):
        parts.append("Rich, spiced kick that hits the spot")
    elif "bestseller" in (item.get("tags") or "").lower():
        parts.append("Chai Chowk bestseller")

    if len(parts) < 2 and item.get("description"):
        desc = item["description"].strip().rstrip(".")
        if len(desc) > 72:
            desc = desc[:69].rsplit(" ", 1)[0] + "..."
        if desc:
            parts.append(desc)

    summary = " — ".join(parts[:2]) if parts else "Freshly crafted in our kitchen"
    summary = summary[0].upper() + summary[1:]
    price = int(round(float(item.get("base_price", 0))))
    return f"{summary} (Rs. {price})."


def _suggest_follow_ups(q: str, suggestions: list[dict], has_cart: bool) -> list[str]:
    chips: list[str] = []
    if has_cart and not any(w in q for w in ("pair", "cart")):
        chips.append("Pair with my cart")
    if not any(w in q for w in ("under", "below", "cheap", "budget")):
        chips.append("Best options under Rs. 150")
    if any(w in q for w in ("spicy", "fiery", "heat")):
        chips.append("Pair with a cooling drink")
    elif not any(w in q for w in ("pair", "combo", "snack")):
        chips.append("Chai & snack combo")
    if not any(w in q for w in ("vegan", "gluten")):
        chips.append("Show vegan-friendly picks")
    return chips[:3]


def _smart_local_engine(
    query: str,
    menu_items: list[dict],
    history: list[dict] | None = None,
    cart_items: list[dict] | None = None,
) -> dict:
    """Multi-signal culinary scoring, dietary filtering, and pairing engine."""
    q = query.lower().strip()
    item_by_id = {it["id"]: it for it in menu_items}

    # Handle pure greetings / open-ended help warmly
    q_clean = re.sub(r"[^\w\s]", "", q).strip()
    if q_clean in _GREETING_WORDS or q_clean in ("help", "menu", "what can you do"):
        bestsellers = [it for it in menu_items if "bestseller" in (it.get("tags") or "").lower()][:3]
        if not bestsellers:
            bestsellers = menu_items[:3]
        suggestions = [
            _enrich_suggestion({"item_id": it["id"], "reason": _build_item_reason(it, q)}, item_by_id)
            for it in bestsellers
        ]
        return {
            "reply": "Namaste! Welcome to ChaiChowk. Tell me your craving, budget, or dietary needs — or start with our house favorites:",
            "suggestions": suggestions,
            "follow_up_chips": ["Best chai & snack combo", "Spicy bites under Rs. 200", "Cold brew not too sweet"],
            "source": "smart_engine",
        }

    # Incorporate recent user context on short follow-ups ("make it cheaper", "something else", "more spicy")
    effective_q = q
    if history and len(q.split()) <= 5:
        prev_user = [m.get("content", "") for m in history if m.get("role") == "user"]
        if prev_user and any(w in q for w in ("cheaper", "less", "instead", "else", "pair", "with", "more", "another", "mild")):
            effective_q = f"{prev_user[-1].lower()} {q}"

    price_min, price_cap = _extract_price_bounds(effective_q)
    want_vegan = any(w in effective_q for w in ("vegan", "plant-based", "plant based", "dairy-free", "dairy free", "no dairy", "lactose"))
    want_veg = want_vegan or any(w in effective_q for w in ("vegetarian", "veg ", "pure veg", "no meat"))
    want_gf = any(w in effective_q for w in ("gluten-free", "gluten free", "no gluten"))
    want_nut_free = any(w in effective_q for w in ("nut-free", "nut free", "no nuts", "peanut"))
    want_caffeine_free = any(w in effective_q for w in ("caffeine-free", "caffeine free", "no caffeine", "decaf", "non coffee", "without caffeine"))
    want_mild = any(w in effective_q for w in ("not spicy", "no spice", "mild", "less spicy"))
    want_not_sweet = any(w in effective_q for w in ("not too sweet", "less sweet", "unsweetened", "no sugar", "sugar free"))
    want_combo = any(w in effective_q for w in ("combo", "pair", "pairing", "goes well", "with "))
    want_surprise = any(w in effective_q for w in _SURPRISE_WORDS)

    cart_ids = {int(c["id"]) for c in (cart_items or []) if isinstance(c, dict) and str(c.get("id", "")).isdigit()}
    cart_names = [str(c.get("name", "")) for c in (cart_items or []) if isinstance(c, dict) and c.get("name")]

    # Detect if user explicitly asked to pair with a specific menu item in their query
    explicit_pair_item: dict | None = None
    if want_combo:
        for it in menu_items:
            it_name = (it.get("name") or "").lower()
            if it_name and len(it_name) >= 4 and it_name in effective_q:
                explicit_pair_item = it
                break

    # Tokenize query words (>= 3 chars) for direct text matching
    query_words = [w for w in re.findall(r"[a-z]+", effective_q) if len(w) >= 3]

    scored_items: list[tuple[float, dict]] = []
    for item in menu_items:
        # Exclude the item user is asking to pair WITH
        if explicit_pair_item and item["id"] == explicit_pair_item["id"]:
            continue

        # Hard dietary & price filters
        if want_vegan and not item.get("is_vegan"):
            continue
        if want_veg and not item.get("is_veg"):
            continue
        if want_gf and not item.get("is_gluten_free"):
            continue
        if want_nut_free and not item.get("is_nut_free"):
            continue
        price = float(item.get("base_price", 0))
        if price_cap is not None and price > price_cap:
            continue
        if price_min is not None and price < price_min:
            continue

        spice = int(item.get("spice_level") or 0)
        if want_mild and spice >= 2:
            continue

        haystack = " ".join([
            (item.get("name") or "").lower(),
            (item.get("description") or "").lower(),
            (item.get("tags") or "").lower(),
            (item.get("category_name") or "").lower(),
            (item.get("category_slug") or "").lower(),
        ])

        if want_caffeine_free and any(w in haystack for w in ("coffee", "espresso", "latte", "cappuccino", "americano", "mocha", "brew", "chai", "tea")):
            continue
        if want_not_sweet and any(w in haystack for w in ("chocolate", "brownie", "caramel", "sweet", "syrup", "dessert")):
            continue

        score = 0.0

        # 1. Direct query word matches
        for w in query_words:
            if w in (item.get("name") or "").lower():
                score += 4.0
            elif w in haystack:
                score += 2.0

        # 2. Synonym group matches
        for triggers, targets in _SYNONYM_GROUPS:
            if any(t in effective_q for t in triggers):
                matches = sum(1 for tgt in targets if tgt in haystack)
                if matches:
                    score += 2.5 + min(matches, 3) * 0.8

        # 3. Spice preference
        if any(w in effective_q for w in ("spicy", "fiery", "heat", "chatpata")):
            if spice >= 2:
                score += 3.5
            elif spice == 1:
                score += 1.0

        # 4. Bestseller / popular boost
        tags_str = (item.get("tags") or "").lower()
        if "bestseller" in tags_str or "popular" in tags_str:
            score += 2.2 if want_surprise else 1.2

        # 5. Avoid items already in cart unless directly named
        if item["id"] in cart_ids:
            score -= 3.0

        # 6. Explicit item pairing boost (beverage <-> food)
        if explicit_pair_item:
            if _is_beverage(explicit_pair_item) and not _is_beverage(item):
                score += 4.0
            elif not _is_beverage(explicit_pair_item) and _is_beverage(item):
                score += 4.0

        # 7. Cart-aware pairing boost
        if cart_items:
            cart_has_bev = any(
                any(w in cn.lower() for w in ("chai", "tea", "coffee", "latte", "brew", "shake"))
                for cn in cart_names
            )
            if cart_has_bev and not _is_beverage(item):
                score += 2.0
            elif not cart_has_bev and _is_beverage(item):
                score += 2.0

        scored_items.append((score, item))

    scored_items.sort(key=lambda pair: (pair[0], -float(pair[1].get("base_price", 0))), reverse=True)

    # Pick top 3 (with combo diversity if user asked for combo/pairing)
    selected: list[dict] = []
    if want_combo and not explicit_pair_item and len(scored_items) >= 2:
        bevs = [it for sc, it in scored_items if sc > 0 and _is_beverage(it)]
        foods = [it for sc, it in scored_items if sc > 0 and not _is_beverage(it)]
        if bevs and foods:
            selected = [bevs[0], foods[0]]
            for _, it in scored_items:
                if it not in selected and len(selected) < 3:
                    selected.append(it)

    if not selected:
        selected = [it for sc, it in scored_items if sc > 0][:3]

    # Fallback if nothing matched positive score
    if not selected and scored_items:
        selected = [it for _, it in scored_items[:3]]

    if not selected:
        msg = "I couldn't find an exact match for those filters"
        if price_cap is not None:
            msg += f" under Rs. {int(price_cap)}"
        msg += ". Try relaxing one filter or ask for our bestsellers!"
        return {
            "reply": msg,
            "suggestions": [],
            "follow_up_chips": ["Show bestsellers", "Best chai & snack combo", "Options under Rs. 200"],
            "source": "smart_engine",
        }

    paired_ref = explicit_pair_item["name"] if explicit_pair_item else (
        cart_names[0] if cart_names and any(w in q for w in ("pair", "cart", "with")) else None
    )
    suggestions = [
        _enrich_suggestion(
            {"item_id": it["id"], "reason": _build_item_reason(it, effective_q, paired_with=paired_ref)},
            item_by_id,
        )
        for it in selected
    ]

    # Craft a warm, contextual reply
    if explicit_pair_item:
        reply = f"Great choice! Here's what pairs best with {explicit_pair_item['name']}:"
    elif want_combo and len(selected) >= 2:
        reply = f"Here's a handpicked ChaiChowk pairing — {selected[0]['name']} with {selected[1]['name']}:"
    elif cart_names and any(w in q for w in ("pair", "with", "complete", "cart")):
        reply = f"To pair with {cart_names[0]} in your cart, you'll love these:"
    elif price_cap is not None:
        reply = f"Here are our top picks under Rs. {int(price_cap)}:"
    elif want_vegan:
        reply = "Here are our freshest plant-based & vegan-friendly picks:"
    elif want_surprise:
        reply = "Here are ChaiChowk's most-loved house favorites right now:"
    else:
        reply = "Here are my top picks from the ChaiChowk kitchen for you:"

    return {
        "reply": reply,
        "suggestions": suggestions,
        "follow_up_chips": _suggest_follow_ups(effective_q, suggestions, bool(cart_items)),
        "source": "smart_engine",
    }


# ── Anthropic API call ────────────────────────────────────────────────────────

def get_suggestions(
    query: str,
    menu_items: list[dict],
    api_key: str,
    model: str,
    history: list[dict] | None = None,
    cart_items: list[dict] | None = None,
) -> dict:
    """
    Call Anthropic with conversation & cart context and return structured suggestions.
    Falls back to the smart local culinary engine on any failure or missing key.
    """
    if not api_key:
        return _smart_local_engine(query, menu_items, history=history, cart_items=cart_items)

    # Slim the menu payload to reduce tokens while keeping category & dietary metadata
    slim_menu = [
        {
            "id":          it["id"],
            "name":        it["name"],
            "category":    it.get("category_name") or it.get("category_slug") or "",
            "description": (it.get("description") or "")[:120],
            "price":       float(it["base_price"]),
            "is_veg":      bool(it.get("is_veg")),
            "is_vegan":    bool(it.get("is_vegan")),
            "is_gf":       bool(it.get("is_gluten_free")),
            "is_nut_free": bool(it.get("is_nut_free", True)),
            "spice":       int(it.get("spice_level", 0)),
            "allergens":   it.get("allergens", ""),
            "tags":        it.get("tags", ""),
        }
        for it in menu_items
    ]
    valid_ids = {it["id"] for it in menu_items}

    system_prompt = (
        "You are ChaiChowk's warm, knowledgeable AI culinary assistant at an Indian specialty cafe. "
        "Recommend ONLY items from the JSON menu list provided. "
        "Respect the customer's dietary needs, allergies, budget, spice level, and current cart items (suggest complementary pairings!). "
        "Reply in a warm, concise tone. "
        "Return ONLY valid JSON in this exact shape (no markdown fences): "
        '{"reply": "<conversational reply>", '
        '"suggestions": [{"item_id": <int>, "reason": "<one specific, appetizing sentence>"}], '
        '"follow_up_chips": ["<short follow-up prompt 1>", "<short follow-up prompt 2>"]} '
        "Up to 3 suggestions and up to 3 short follow_up_chips. "
        "If no item matches, return an empty suggestions array and explain why."
    )

    messages: list[dict[str, str]] = []
    for turn in (history or [])[-6:]:
        role = turn.get("role")
        content = str(turn.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": content[:300]})

    cart_summary = ""
    if cart_items:
        cart_names = [f"{c.get('name', 'Item')} x{c.get('qty', 1)}" for c in cart_items if isinstance(c, dict)]
        if cart_names:
            cart_summary = f"\nCustomer's current cart: {', '.join(cart_names)}"

    user_message = (
        f"Menu: {json.dumps(slim_menu)}{cart_summary}\n\n"
        f"Customer request: {query}"
    )
    messages.append({"role": "user", "content": user_message})

    try:
        import anthropic  # type: ignore
        client = anthropic.Anthropic(api_key=api_key)
        message = client.messages.create(
            model=model,
            max_tokens=600,
            system=system_prompt,
            messages=messages,
        )
        raw = message.content[0].text.strip()

        # Strip accidental markdown fences
        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)

        parsed = json.loads(raw)

        if not isinstance(parsed.get("reply"), str):
            raise ValueError("Missing reply field")
        suggestions = parsed.get("suggestions", [])
        if not isinstance(suggestions, list):
            raise ValueError("suggestions must be a list")

        item_by_id = {it["id"]: it for it in menu_items}
        clean_suggestions = [
            _enrich_suggestion(s, item_by_id) for s in suggestions
            if isinstance(s, dict)
            and isinstance(s.get("item_id"), int)
            and s["item_id"] in valid_ids
        ][:3]

        raw_chips = parsed.get("follow_up_chips", [])
        clean_chips = [str(c).strip() for c in raw_chips if isinstance(c, str) and c.strip()][:3]

        return {
            "reply": parsed["reply"],
            "suggestions": clean_suggestions,
            "follow_up_chips": clean_chips,
            "source": "ai",
        }

    except Exception:
        return _smart_local_engine(query, menu_items, history=history, cart_items=cart_items)
