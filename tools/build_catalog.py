#!/usr/bin/env python3
"""Refresh an independent Saudi-region product subset from Open Food Facts.

Fetches up to 300 rows per run, far below the search API limit.
Does not scrape HypeSave or retailer prices. Writes same-origin Pages JSON.
Open Food Facts data ODbL 1.0, https://world.openfoodfacts.org/ .
"""
from __future__ import annotations

import json
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "catalog"
SHARDS = OUT / "shards"
ITEMS = OUT / "products.json"
MANIFEST = OUT / "manifest.json"
FIELDS = "code,product_name,product_name_ar,product_name_en,brands,quantity,categories,countries_tags"
UA = "RasidPurchasesCatalog/1.0 (+https://github.com/drburghash-sys/purchase-)"
MAX_REQUESTS = 3
PAGE_SIZE = 100
MAX_PRODUCTS = 12000
TRANSLATE = str.maketrans({
    "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي",
    "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
    "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
    "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
    "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
})


def clean(s: str) -> str:
    s = unicodedata.normalize("NFKC", str(s or "")).lower().translate(TRANSLATE)
    s = "".join(c for c in s if not unicodedata.combining(c) and c != "ـ")
    return re.sub(r"\s+", " ", re.sub(r"[^ء-يa-z0-9]+", " ", s)).strip()


def adapt(raw: dict) -> dict | None:
    code = re.sub(r"[^0-9]", "", str(raw.get("code") or ""))
    name = str(raw.get("product_name_ar") or raw.get("product_name") or raw.get("product_name_en") or "").strip()
    if len(code) < 8 or len(code) > 14 or not name:
        return None
    return {
        "id": "barcode:" + code,
        "barcode": code,
        "name": name[:240],
        "brand": str(raw.get("brands") or "")[:100],
        "size": str(raw.get("quantity") or "")[:70],
        "category": str(raw.get("categories") or "")[:100],
        "countries": "saudi" if "saudi-arabia" in str(raw.get("countries_tags") or raw.get("countries_tags_en") or "").lower() else "unverified",
        "source": "Open Food Facts (ODbL)",
        "sourceUrl": "https://world.openfoodfacts.org/product/" + code,
    }


def fetch_page(page: int) -> list[dict]:
    params = urllib.parse.urlencode({
        "countries_tags_en": "saudi-arabia",
        "page_size": str(PAGE_SIZE),
        "page": str(page),
        "fields": FIELDS,
        "app_name": "RasidPurchases",
        "app_version": "1.0",
    })
    url = "https://world.openfoodfacts.org/api/v2/search?" + params
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=50) as response:
        if response.status != 200:
            raise RuntimeError(f"OFF returned HTTP {response.status}")
        payload = json.load(response)
    return payload.get("products", []) if isinstance(payload, dict) else []


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path: Path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def tokens(row: dict) -> set[str]:
    text = " ".join(str(row.get(k, "")) for k in ["name", "brand", "size", "barcode"])
    return {part for part in clean(text).split() if len(part) >= 2}


# Search topics rotate between refreshes to build a useful, broad catalog without
# requesting millions of records or violating OFF search rate limits.
TOPIC_QUERIES = [
    "تونة", "tuna", "قودي", "goody", "المراعي", "almarai",
    "أرز", "rice", "حليب", "milk", "نادك", "nadec",
    "لوزين", "lusine", "اندومي", "indomie", "أجبان", "cheese",
    "سنتوب", "sun top", "ساديا", "sadia", "عصير", "juice",
    "قهوة", "coffee", "شاي", "tea", "مكرونة", "pasta",
    "زبادي", "yogurt", "بسكويت", "biscuits", "ماء", "water",
    "puck", "كيري", "kiri", "صلصة", "tomato",
    "فول", "beans", "سكر", "sugar", "طحين", "flour",
    "شوكولاتة", "chocolate", "حفاظات", "diapers",
]
HF_QUERIES_PER_RUN = 6
HF_ROWS_PER_QUERY = 100

def _prefer_localized(value):
    if isinstance(value, list):
        for language in ("ar", "en"):
            for entry in value:
                if isinstance(entry, dict) and entry.get("lang") == language and entry.get("text"):
                    return str(entry["text"])
        for entry in value:
            if isinstance(entry, dict) and entry.get("text"):
                return str(entry["text"])
            if isinstance(entry, str) and entry.strip():
                return entry
        return ""
    if isinstance(value, dict):
        return str(value.get("ar") or value.get("en") or "")
    return str(value or "")


def fetch_hf_subset(topic_index):
    """Search OFF's official mirrored dataset, preserving its ODbL source.
    Searches cover common Arabic/English terms; results are not claimed to be
    stocked in Saudi stores until their country tag actually says Saudi Arabia.
    """
    base = "https://datasets-server.huggingface.co"
    dataset = "openfoodfacts/product-database"
    def get(endpoint, query):
        url = base + "/" + endpoint + "?" + urllib.parse.urlencode(query)
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=45) as response:
            return json.load(response)

    details = get("splits", {"dataset": dataset})
    splits = details.get("splits", [])
    choice = next((r for r in splits if r.get("split") == "food" and r.get("config") == "default"), None)
    if not choice:
        choice = next((r for r in splits if r.get("split") == "food"), None)
    if not choice:
        raise RuntimeError("The official OFF food split is not available")

    found = []
    for offset in range(HF_QUERIES_PER_RUN):
        term = TOPIC_QUERIES[(topic_index + offset) % len(TOPIC_QUERIES)]
        try:
            response = get("search", {
                "dataset": dataset, "config": choice["config"],
                "split": choice["split"], "query": term,
                "offset": 0, "length": HF_ROWS_PER_QUERY,
            })
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            print(f"Mirror search for {term!r} failed: {exc}", flush=True)
            continue
        rows = response.get("rows", [])
        print(f"Mirror search {term!r}: {len(rows)} rows", flush=True)
        for element in rows:
            raw = element.get("row") or {}
            found.append({
                "code": raw.get("code"),
                "product_name": _prefer_localized(raw.get("product_name")),
                "product_name_ar": _prefer_localized(raw.get("product_name_ar")),
                "product_name_en": _prefer_localized(raw.get("product_name_en")),
                "brands": _prefer_localized(raw.get("brands")),
                "quantity": _prefer_localized(raw.get("quantity")),
                "categories": _prefer_localized(raw.get("categories")),
                "countries_tags": raw.get("countries_tags") or [],
            })
    return found



def main():
    existing = read_json(ITEMS, [])
    manifest = read_json(MANIFEST, {})
    all_items = {r["id"]: r for r in existing if isinstance(r, dict) and r.get("id")}
    # Earlier releases mislabeled every imported product as Saudi-listed.
    # Availability cannot be inferred from the source of a free-text result.
    for stored in all_items.values():
        if stored.get("countries") == "saudi-arabia":
            stored["countries"] = "unverified"
    next_page = max(1, int(manifest.get("nextPage") or 1))
    fresh = 0
    failures = []
    for attempt in range(MAX_REQUESTS):
        page = next_page
        try:
            rows = fetch_page(page)
            print(f"OFF page={page}: {len(rows)} rows", flush=True)
        except (urllib.error.URLError, ValueError, RuntimeError, TimeoutError) as exc:
            failures.append(str(exc)[:180])
            print(f"OFF page={page} unavailable: {exc}", flush=True)
            if all_items and page > 1:
                # A transient 503 for one page should not halt all future catalog growth.
                # Revisit missed pages when pagination wraps to page 1.
                next_page = page + 1
                break
            break
        if not rows:
            next_page = 1
            break
        for raw in rows:
            product = adapt(raw)
            if not product:
                continue
            if product["id"] not in all_items:
                fresh += 1
            all_items[product["id"]] = product
        next_page += 1
        if len(rows) < PAGE_SIZE:
            next_page = 1
            break
        if len(all_items) >= MAX_PRODUCTS:
            print(f"Maximum subset size reached: {MAX_PRODUCTS}", flush=True)
            next_page = 1
            break
        if attempt < MAX_REQUESTS - 1:
            time.sleep(9)  # well under 10 searches/minute
    # Try the permitted public mirror on every refresh, even if the primary
    # API returned only a partial result. Otherwise catalog growth stalls.
    current_topic = max(0, int(manifest.get("nextTopicIndex") or 0))
    next_topic = current_topic
    try:
        for entry in fetch_hf_subset(current_topic):
            product = adapt(entry)
            if product:
                if product["id"] not in all_items:
                    fresh += 1
                all_items[product["id"]] = product
        next_topic = (current_topic + HF_QUERIES_PER_RUN) % len(TOPIC_QUERIES)
    except Exception as exc:
        print("Official mirror not available: " + str(exc)[:200], flush=True)

    if not all_items:
        raise SystemExit("No verified products from official public sources; catalog remains unpublished.")

    products = sorted(all_items.values(), key=lambda x: x["id"])
    if len(products) > MAX_PRODUCTS:
        products = products[-MAX_PRODUCTS:]
    grouped = {}
    for p in products:
        for letter in {f"{ord(t[0]):04x}" for t in tokens(p)}:
            grouped.setdefault(letter, []).append(p)
    SHARDS.mkdir(parents=True, exist_ok=True)
    current = {f"{x}.json" for x in grouped}
    for path in SHARDS.glob("*.json"):
        if path.name not in current:
            path.unlink()
    for letter, rows in grouped.items():
        write_json(SHARDS / f"{letter}.json", rows)

    updated = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    write_json(ITEMS, products)
    write_json(MANIFEST, {
        "version": 1, "status": "ready", "source": "Open Food Facts (ODbL)",
        "attributionUrl": "https://world.openfoodfacts.org/",
        "licenseUrl": "https://opendatacommons.org/licenses/odbl/1-0/",
        "region": "Saudi Arabia", "count": len(products),
        "nextPage": next_page, "nextTopicIndex": next_topic, "updatedAt": updated,
        "shards": sorted(grouped), "shardCounts": {k: len(v) for k, v in grouped.items()},
    })
    print(f"Published {len(products)} products, +{fresh} new, {len(grouped)} search shards.", flush=True)


if __name__ == "__main__":
    main()
