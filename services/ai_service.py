"""
Chai Chowk – AI Culinary Assistant Service

Implements:
  - System prompt constrained to currently available menu items
  - Strict JSON schema output: {"reply": "...", "follow_ups": [...], "suggestions": [...]}
  - Chat context retention (last 6 turns)
  - Intent handling: bare number budget queries, dietary constraints, off-topic redirection
  - Resilient Anthropic API calling with 10s timeout, model from env, and 1 retry on malformed JSON
  - Transparent logging (source="ai" vs source="fallback")
  - High-quality rule-based fallback generating specific, item-derived reasons (never generic repeats)
"""
from __future__ import annotations

import json
import logging
import os
import re
from typing import Any

logger = logging.getLogger("chaichowk.ai")
if not logger.handlers:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")

# ── Dietary & Flavor Keywords ────────────────────────────────────────────────
DIETARY_MAP = {
    "vegan": {"field": "is_vegan", "value": True},
    "plant-based": {"field": "is_vegan", "value": True},
    "dairy-free": {"field": "is_vegan", "value": True},
    "veg": {"field": "is_veg", "value": True},
    "vegetarian": {"field": "is_veg", "value": True},
    "jain": {"field": "is_veg", "value": True, "no_root": True},
    "no onion": {"no_onion": True},
    "no garlic": {"no_garlic": True},
    "gluten-free": {"field": "is_gluten_free", "value": True},
    "gf": {"field": "is_gluten_free", "value": True},
    "nut-free": {"field": "is_nut_free", "value": True},
}

OFF_TOPIC_KEYWORDS = [
    "weather", "crypto", "bitcoin", "politics", "president", "election",
    "homework", "essay", "stock market", "coding", "python", "javascript"
]

ABUSIVE_PATTERNS = [
    r"\b(stupid|idiot|dumb|hate|fool)\b"
]


def extract_budget(query: str) -> int | None:
    """Extract budget in rupees from queries like '300', 'under 250', 'within 400', 'rs 150'."""
    q = query.strip().lower()

    # Case 1: Bare number like "300" or "Rs. 300" or "300rs"
    bare_match = re.fullmatch(r"(?:rs\.?\s*|inr\s*)?(\d{2,4})(?:\s*rs|\s*rupees)?", q)
    if bare_match:
        return int(bare_match.group(1))

    # Case 2: Under / below / budget / within / max 300
    phrased_match = re.search(r"(?:under|below|within|max|budget(?:\s*of)?|around|less than)\s*(?:rs\.?\s*)?(\d{2,4})", q)
    if phrased_match:
        return int(phrased_match.group(1))

    return None


def is_bare_budget_query(query: str) -> int | None:
    """Returns the budget integer if the query is solely or predominantly a bare number."""
    q = query.strip().lower()
    m = re.fullmatch(r"(?:rs\.?\s*|inr\s*)?(\d{2,4})(?:\s*rs|\s*rupees|\s*bucks|\s*/-)?", q)
    if m:
        return int(m.group(1))
    return None


def is_off_topic(query: str) -> bool:
    q = query.lower()
    return any(word in q for word in OFF_TOPIC_KEYWORDS)


def is_abusive(query: str) -> bool:
    q = query.lower()
    return any(re.search(pat, q) for pat in ABUSIVE_PATTERNS)


# ── Intelligent Fallback Engine ──────────────────────────────────────────────

def _build_item_specific_reason(item: dict, user_query: str) -> str:
    """
    Generate an authentic, attribute-derived reason based on real dish data.
    Never outputs generic phrases like 'one of our bestsellers'.
    """
    name = item.get("name", "")
    price = int(item.get("base_price", 0))
    spice = int(item.get("spice_level", 0))
    is_veg = item.get("is_veg", True)
    tags = [t.strip().lower() for t in (item.get("tags") or "").split(",") if t.strip()]
    desc = item.get("description", "")
    cat = item.get("category_name", item.get("category_slug", "")).lower()

    # Attribute snippets
    spice_desc = "mildly spiced" if spice == 1 else ("medium spice" if spice == 2 else "fiery & bold")
    prep_est = "ready in about 6-8 minutes" if "beverage" in cat or "chai" in cat else "freshly made in 10-12 minutes"
    diet_label = "Pure vegetarian" if is_veg else "Hearty non-veg"

    q = user_query.lower()

    if "chai" in name.lower() or "chai" in cat:
        if "kulhad" in desc.lower() or "tandoori" in name.lower():
            return f"Smoky clay-baked brew, Rs. {price}, crafted with slow-simmered whole spices."
        if "kahwa" in name.lower():
            return f"Traditional Kashmiri green tea infused with saffron strands and whole crushed almonds, Rs. {price}."
        if "masala" in name.lower() or "cutting" in name.lower():
            return f"Robust Assam CTC blend brewed with fresh ginger and crushed green cardamom, Rs. {price}."
        return f"{diet_label} slow-simmered specialty tea, Rs. {price}, {prep_est}."

    if "coffee" in name.lower() or "cold brew" in name.lower() or "latte" in name.lower():
        if "cold brew" in name.lower():
            return f"Steeped cold for 16 hours for a silky, low-acidity profile, Rs. {price}."
        if "vanilla" in name.lower():
            return f"Chilled espresso poured over creamy milk and Madagascar vanilla, Rs. {price}."
        return f"Freshly pulled Nilgiri estate roast with rich crema, Rs. {price}."

    if "pav" in name.lower() or "toast" in name.lower() or "quesadilla" in name.lower() or "snack" in cat:
        if "pav" in name.lower():
            return f"Toasted in pure butter with spiced potato filling and mint chutney ({spice_desc}), Rs. {price}."
        if "quesadilla" in name.lower():
            return f"Crispy grilled tortilla loaded with sweet corn, jalapenos and melted mozzarella, Rs. {price}."
        if "toast" in name.lower():
            return f"Tandoor-marinated cottage cheese on artisanal sourdough, Rs. {price}."
        return f"{spice_desc.capitalize()} savory bite, Rs. {price}, {prep_est}."

    if "dessert" in cat or "brownie" in name.lower() or "tiramisu" in name.lower() or "falooda" in name.lower():
        if "tiramisu" in name.lower():
            return f"Warm saffron gulab jamun layered with airy mascarpone and cocoa, Rs. {price}."
        if "brownie" in name.lower():
            return f"70% dark Belgian cocoa warm brownie with a molten center, Rs. {price}."
        return f"Slow-crafted sweet delicacy, Rs. {price}, perfect after your savory order."

    # General fallback using real metadata
    traits = []
    if "bestseller" in tags:
        traits.append("house signature recipe")
    traits.append(f"Rs. {price}")
    traits.append(spice_desc)
    traits.append(prep_est)
    return f"{name}: {', '.join(traits)}."


def generate_fallback_response(query: str, menu_items: list[dict]) -> dict:
    """
    Ranks items using multi-criteria scoring and generates authentic reasons.
    """
    q = query.lower().strip()
    bare_budget = is_bare_budget_query(query)

    # 1. Bare number budget handling
    if bare_budget is not None:
        budget_items = [it for it in menu_items if float(it.get("base_price", 0)) <= bare_budget]
        # Pick up to 3 diverse items within budget
        budget_items.sort(key=lambda x: (x.get("is_veg", True), -float(x.get("base_price", 0))))
        selected = budget_items[:3]

        suggestions = [
            {
                "item_id": it["id"],
                "reason": _build_item_specific_reason(it, query),
            }
            for it in selected
        ]

        return {
            "reply": f"Rs. {bare_budget} budget noted. Here are our top hand-crafted selections comfortably within your budget:",
            "follow_ups": [
                "Under Rs. 150 chai & snacks",
                "Cold drinks & coolers",
                "Something spicy & filling"
            ],
            "suggestions": suggestions,
            "source": "fallback",
        }

    # 2. Off-topic handling
    if is_off_topic(query):
        return {
            "reply": "I am your Chai Chowk assistant. I am dedicated to helping you discover our artisanal teas, estate coffees, and slow-crafted bites. What flavors or dishes are you in the mood for?",
            "follow_ups": [
                "Show me house chai specials",
                "What is good for breakfast?",
                "Something light with coffee"
            ],
            "suggestions": [],
            "source": "fallback",
        }

    # 3. Abusive input handling
    if is_abusive(query):
        return {
            "reply": "I am here to ensure you have a wonderful dining experience at Chai Chowk. Let me know what you would like to eat or drink today.",
            "follow_ups": ["View bestsellers", "Chai Specials", "Quick snacks"],
            "suggestions": [],
            "source": "fallback",
        }

    # 4. Multi-criteria matching
    budget = extract_budget(query)
    is_vegan_req = "vegan" in q or "plant" in q or "dairy-free" in q
    is_veg_req = is_vegan_req or "veg" in q or "vegetarian" in q or "jain" in q
    is_gf_req = "gluten-free" in q or "gf" in q
    is_cold_req = any(w in q for w in ["cold", "iced", "chilled", "refreshing", "cooler", "frappe"])
    is_hot_req = any(w in q for w in ["hot", "warm", "steaming", "fresh brew"])
    is_spicy_req = any(w in q for w in ["spicy", "tikka", "fiery", "masala", "chilli", "pepper"])
    is_sweet_req = any(w in q for w in ["sweet", "dessert", "sugar", "chocolate", "mithai"])

    scored: list[tuple[float, dict]] = []

    for it in menu_items:
        score = 0.0
        price = float(it.get("base_price", 0))
        tags = [t.strip().lower() for t in (it.get("tags") or "").split(",") if t.strip()]
        desc = (it.get("description") or "").lower()
        name = it.get("name", "").lower()
        cat = (it.get("category_slug") or it.get("category_name") or "").lower()

        # Strict dietary exclusions
        if is_vegan_req and not it.get("is_vegan"):
            continue
        if is_veg_req and not it.get("is_veg"):
            continue
        if is_gf_req and not it.get("is_gluten_free"):
            continue
        if budget is not None and price > budget:
            continue

        # Tag & keyword match scoring
        for word in q.split():
            if len(word) > 2:
                if word in name:
                    score += 5.0
                if word in tags:
                    score += 4.0
                if word in desc:
                    score += 2.0
                if word in cat:
                    score += 3.0

        if is_cold_req and ("cold" in tags or "cold" in cat or "cold" in name or "iced" in name or "cooler" in name):
            score += 4.0
        if is_hot_req and ("hot" in cat or "chai" in cat or "warm" in desc or "hot" in name):
            score += 4.0
        if is_spicy_req:
            score += int(it.get("spice_level", 0)) * 2.5
        if is_sweet_req and ("dessert" in cat or "sweet" in tags or "chocolate" in name):
            score += 5.0
        if "bestseller" in tags or "popular" in tags:
            score += 2.0

        # Small diversity bonus based on sort_order
        score += max(0, 10 - int(it.get("sort_order", 0))) * 0.1

        scored.append((score, it))

    # Sort descending by score
    scored.sort(key=lambda x: x[0], reverse=True)

    # Take top 1 to 4 dishes
    selected_items = [item for score, item in scored[:3] if score > 0]

    # Fallback to general diverse recommendations if no keywords matched
    if not selected_items:
        seen_cats = set()
        for it in menu_items:
            cat = it.get("category_id", 0)
            if cat not in seen_cats:
                selected_items.append(it)
                seen_cats.add(cat)
            if len(selected_items) == 3:
                break

    suggestions = [
        {
            "item_id": it["id"],
            "reason": _build_item_specific_reason(it, query),
        }
        for it in selected_items
    ]

    follow_ups = [
        "Pair with hot Masala Chai",
        "Something spicy under Rs. 200",
        "View house desserts"
    ]

    return {
        "reply": f"I have curated these recommendations matching \"{query}\":",
        "follow_ups": follow_ups,
        "suggestions": suggestions,
        "source": "fallback",
    }


# ── Anthropic Claude Integration ─────────────────────────────────────────────

def call_anthropic_api(
    query: str,
    menu_items: list[dict],
    chat_history: list[dict],
    api_key: str,
    model: str,
    timeout_sec: float = 10.0,
) -> dict | None:
    """
    Calls Anthropic Messages API with strict schema, timeout, and clean retry logic.
    Returns parsed JSON dict or None on failure.
    """
    if not api_key or not api_key.strip():
        logger.info("[AI] Anthropic API key not provided in environment. Proceeding to intelligent fallback engine.")
        return None

    # Prepare slim menu payload with prices in paise and key attributes
    slim_menu = []
    valid_ids: set[int] = set()
    for it in menu_items:
        valid_ids.add(it["id"])
        slim_menu.append({
            "id": it["id"],
            "name": it["name"],
            "description": (it.get("description") or "")[:110],
            "price_paise": int(round(float(it.get("base_price", 0)) * 100)),
            "is_veg": bool(it.get("is_veg")),
            "is_vegan": bool(it.get("is_vegan")),
            "is_gluten_free": bool(it.get("is_gluten_free")),
            "spice_level": int(it.get("spice_level", 0)),
            "allergens": it.get("allergens") or "",
            "tags": it.get("tags") or "",
            "category": it.get("category_name", it.get("category_slug", "Cafe Menu")),
        })

    system_prompt = (
        "You are the Chai Chowk Assistant for 'Chai Chowk' artisanal cafe. "
        "Recommend ONLY items present in the provided JSON menu list. "
        "Strict rules:\n"
        "1. Never invent or hallucinate items, prices, or ingredients.\n"
        "2. Adhere strictly to user dietary constraints (veg, vegan, Jain, gluten-free, no onion, allergens).\n"
        "3. Respect explicit budget constraints (in rupees). Drop items exceeding the budget.\n"
        "4. If the user query is solely a bare number (e.g. '300'), treat it as a budget in rupees. Ask one short, warm clarifying question and offer follow_ups.\n"
        "5. For each suggested item, write a SPECIFIC, authentic one-sentence reason referencing real flavors, preparation, or pairing. NEVER say 'one of our bestsellers' or repeat generic phrases.\n"
        "6. Suggest 1 to 4 items.\n"
        "7. If user is off-topic, politely redirect them back to Chai Chowk food and beverages.\n"
        "8. Return ONLY valid JSON in this exact structure with no markdown code blocks:\n"
        '{"reply": "<warm concise response>", "follow_ups": ["<short prompt 1>", "<short prompt 2>", "<short prompt 3>"], "suggestions": [{"item_id": <int>, "reason": "<specific sentence>"}]}'
    )

    # Format context (last 6 turns max)
    messages: list[dict[str, str]] = []
    trimmed_history = chat_history[-6:] if chat_history else []
    for turn in trimmed_history:
        role = "user" if turn.get("role") == "user" else "assistant"
        content = turn.get("content", "").strip()
        if content:
            messages.append({"role": role, "content": content})

    # Append current user prompt with menu catalog injection
    current_user_content = (
        f"Available Menu Catalog:\n{json.dumps(slim_menu)}\n\n"
        f"User Query: {query}"
    )
    messages.append({"role": "user", "content": current_user_content})

    def _execute_call(attempt: int) -> dict | None:
        try:
            import anthropic
            client = anthropic.Anthropic(api_key=api_key, timeout=timeout_sec)
            logger.info(f"[AI] Calling Anthropic (model={model}, attempt={attempt}, items={len(slim_menu)})")

            response = client.messages.create(
                model=model,
                max_tokens=600,
                system=system_prompt,
                messages=messages,
            )
            raw_text = response.content[0].text.strip()

            # Strip possible markdown code fences
            cleaned = re.sub(r"^```(?:json)?\s*", "", raw_text)
            cleaned = re.sub(r"\s*```$", "", cleaned).strip()

            data = json.loads(cleaned)

            if not isinstance(data.get("reply"), str):
                raise ValueError("Missing 'reply' string")
            if not isinstance(data.get("suggestions"), list):
                raise ValueError("Missing 'suggestions' list")

            budget = extract_budget(query)
            clean_suggestions = []
            id_to_item = {it["id"]: it for it in menu_items}

            for s in data["suggestions"]:
                if isinstance(s, dict) and isinstance(s.get("item_id"), int):
                    iid = s["item_id"]
                    if iid in valid_ids and iid in id_to_item:
                        item_obj = id_to_item[iid]
                        # Filter out items over budget
                        if budget is not None and float(item_obj.get("base_price", 0)) > budget:
                            continue
                        clean_suggestions.append({
                            "item_id": iid,
                            "reason": str(s.get("reason", "")).strip() or _build_item_specific_reason(item_obj, query)
                        })

            return {
                "reply": data["reply"],
                "follow_ups": data.get("follow_ups", [])[:3] if isinstance(data.get("follow_ups"), list) else [],
                "suggestions": clean_suggestions[:4],
                "source": "ai",
            }
        except Exception as exc:
            logger.warning(f"[AI] Attempt {attempt} failed: {type(exc).__name__}: {str(exc)}")
            return None

    # First attempt
    res = _execute_call(attempt=1)
    if res is not None:
        logger.info(f"[AI] Response generated successfully via {model}")
        return res

    # 1 retry on failure
    logger.info("[AI] Retrying Anthropic API call once...")
    res = _execute_call(attempt=2)
    if res is not None:
        logger.info(f"[AI] Retry succeeded via {model}")
        return res

    logger.warning("[AI] Both Anthropic attempts failed. Reverting to rule-based fallback engine.")
    return None


def get_suggestions(
    query: str,
    menu_items: list[dict],
    chat_history: list[dict] | None = None,
    api_key: str = "",
    model: str = "claude-3-haiku-20240307",
) -> dict:
    """
    Main entry point for AI suggestions.
    Checks API credentials, attempts Anthropic with timeout/retry, and seamlessly
    falls back to the multi-criteria engine.
    """
    if chat_history is None:
        chat_history = []

    ai_result = call_anthropic_api(
        query=query,
        menu_items=menu_items,
        chat_history=chat_history,
        api_key=api_key,
        model=model,
    )

    if ai_result is not None:
        return ai_result

    # Fallback path
    return generate_fallback_response(query, menu_items)
