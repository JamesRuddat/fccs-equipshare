import json
import os
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

import firebase_admin
from firebase_admin import credentials, firestore

CAP_COLLECTIONS = [
    # --- Core Uniforms, Insignia, Patches, Ranks & Ribbons ---
    "https://www.vanguardmil.com/collections/civil-air-patrol-insignia",
    "https://www.vanguardmil.com/collections/cadet-insignia",
    "https://www.vanguardmil.com/collections/senior-member-insignia",
    "https://www.vanguardmil.com/collections/patches-2",
    "https://www.vanguardmil.com/collections/civil-air-patrol-ribbons",
    "https://www.vanguardmil.com/collections/civil-air-patrol-devices",
    "https://www.vanguardmil.com/collections/cap-and-collar-devices",
    "https://www.vanguardmil.com/collections/cap-uniform-items",
    "https://www.vanguardmil.com/collections/civil-air-patrol-clothing",
    "https://www.vanguardmil.com/collections/cap-abu-uniform",
    "https://www.vanguardmil.com/collections/cap-ocp",
    "https://www.vanguardmil.com/collections/civil-air-patrol-dress",
    "https://www.vanguardmil.com/collections/cap-footwear",
    "https://www.vanguardmil.com/collections/cap-hats",
    "https://www.vanguardmil.com/collections/cap-name-tapes-and-name-plates",
    "https://www.vanguardmil.com/collections/civil-air-patrol-belts-and-buckles",
    "https://www.vanguardmil.com/collections/civil-air-patrol-uniform-accessories",

    # --- Secondary Uniform Accessories & Field Gear ---
    "https://www.vanguardmil.com/collections/civil-air-patrol-buttons",
    "https://www.vanguardmil.com/collections/civil-air-patrol-clutch-fasteners",
    "https://www.vanguardmil.com/collections/civil-air-patrol-cap-straps-and-rain-covers",
    "https://www.vanguardmil.com/collections/civil-air-patrol-epaulet-shapers-and-collar-stays",
    "https://www.vanguardmil.com/collections/civil-air-patrol-hook-and-loop",
    "https://www.vanguardmil.com/collections/civil-air-patrol-neckties-and-stoles",
    "https://www.vanguardmil.com/collections/civil-air-patrol-cummerbunds-and-suspenders",
    "https://www.vanguardmil.com/collections/civil-air-patrol-shirt-stays-and-garters",
    "https://www.vanguardmil.com/collections/civil-air-patrol-tie-tacs-and-bars",
    "https://www.vanguardmil.com/collections/civil-air-patrol-uniform-gauges",
    "https://www.vanguardmil.com/collections/civil-air-patrol-polish-kits",
    "https://www.vanguardmil.com/collections/civil-air-patrol-miniature-medals",
    "https://www.vanguardmil.com/collections/civil-air-patrol-parade-honor-guard",
    "https://www.vanguardmil.com/collections/civil-air-patrol-flight-glasses",
    "https://www.vanguardmil.com/collections/civil-air-patrol-safety-vests",
    "https://www.vanguardmil.com/collections/civil-air-patrol-field-equipment",
    "https://www.vanguardmil.com/collections/civil-air-patrol-camping-gear",
    "https://www.vanguardmil.com/collections/civil-air-patrol-training-materials",
    "https://www.vanguardmil.com/collections/civil-air-patrol-wing-specialized-items",
    "https://www.vanguardmil.com/collections/civil-air-patrol-id-holders-and-cases",
    "https://www.vanguardmil.com/collections/civil-air-patrol-luggage",
    "https://www.vanguardmil.com/collections/civil-air-patrol-new-items",
    "https://www.vanguardmil.com/collections/civil-air-patrol-clearance",

    # --- Optional: Leisure, Historical & Novelty (remove any you don't want in supply) ---
    "https://www.vanguardmil.com/collections/cap-leisure-wear",
    "https://www.vanguardmil.com/collections/cap-historical-insignia",
    "https://www.vanguardmil.com/collections/civil-air-patrol-decals-and-patches",
    "https://www.vanguardmil.com/collections/civil-air-patrol-lapel-pins",
    "https://www.vanguardmil.com/collections/civil-air-patrol-lapel-pins-1",
    "https://www.vanguardmil.com/collections/civil-air-patrol-model-rocketry",
    "https://www.vanguardmil.com/collections/civil-air-patrol-novelty-items",
    "https://www.vanguardmil.com/collections/civil-air-patrol-coins",
    "https://www.vanguardmil.com/collections/civil-air-patrol-jewelry-and-watches",
    "https://www.vanguardmil.com/collections/civil-air-patrol-key-rings-and-lanyards",
    "https://www.vanguardmil.com/collections/civil-air-patrol-notepads-and-pens",
    "https://www.vanguardmil.com/collections/civil-air-patrol-plaques-and-posters",
    "https://www.vanguardmil.com/collections/civil-air-patrol-coffee-mugs-and-glassware",
    "https://www.vanguardmil.com/collections/civil-air-patrol-clocks",
    "https://www.vanguardmil.com/collections/civil-air-patrol-cooking-attire",
    "https://www.vanguardmil.com/collections/civil-air-patrol-holiday-items",
    "https://www.vanguardmil.com/collections/civil-air-patrol-license-plates",
    "https://www.vanguardmil.com/collections/civil-air-patrol-paperweights-and-keepsakes",
    "https://www.vanguardmil.com/collections/cap-75th-limited-edition",
    "https://www.vanguardmil.com/collections/virtual-conference-2021",
    "https://www.vanguardmil.com/collections/civil-air-patrol-cyber-week-2018",
]

HEADERS = {"User-Agent": "Mozilla/5.0 (EquipShare Weekly Sync)"}


def fetch_json(url: str, timeout: int = 20):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def clean_product_url(url: str) -> str:
    if not url:
        return ""
    parsed = urllib.parse.urlparse(url.strip())
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path.rstrip('/')}"

def is_cap_product(product: dict) -> bool:
    title = (product.get("title") or "").lower()
    ptype = (product.get("product_type") or "").lower()
    tags = " ".join(
        t.lower() for t in (
            product.get("tags", [])
            if isinstance(product.get("tags"), list)
            else str(product.get("tags", "")).split(",")
        )
    )
    variants = product.get("variants") or []
    skus = " ".join((v.get("sku") or "").upper() for v in variants)

    if "civil air patrol" in title or "civil air patrol" in tags or "civil air patrol" in ptype:
        return True
    if "cap " in title or title.startswith("cap") or "cap " in ptype:
        return True
    if "CAP" in skus:
        return True
    return False

def extract_categories(product: dict) -> list:
    product_type = (product.get("product_type") or "").strip()
    raw_tags = product.get("tags", [])
    tags_list = [t.strip() for t in (raw_tags if isinstance(raw_tags, list) else str(raw_tags).split(",")) if t.strip()]

    cats = []
    if product_type:
        cats.append(product_type)
    for t in tags_list:
        if t and len(t) <= 30 and not t.startswith(("meta-", "sku-", "hide")) and t not in cats:
            cats.append(t)
    return cats[:4] if cats else ["General"]


def fetch_all_cap_products() -> dict:
    by_url = {}
    for col_url in CAP_COLLECTIONS:
        page = 1
        while True:
            api_url = f"{col_url}/products.json?limit=250&page={page}"
            print(f"Fetching {api_url} ...")
            try:
                products = fetch_json(api_url).get("products", [])
                if not products:
                    break

                for p in products:
                    handle = p.get("handle")
                    if not handle:
                        continue
                    url = f"https://www.vanguardmil.com/products/{handle}"
                    if url in by_url:
                        continue

                    variants = p.get("variants", [])
                    images = p.get("images", [])
                    first_v = variants[0] if variants else {}

                    by_url[url] = {
                        "title": p.get("title", "").strip(),
                        "vanguardUrl": url,
                        "sku": (first_v.get("sku") or "").strip(),
                        "variantId": str(first_v.get("id", "")),
                        "price": float(first_v.get("price") or 0),
                        "image": images[0].get("src", "") if images else "",
                        "categories": extract_categories(p),
                    }

                page += 1
                time.sleep(0.4)
            except Exception as e:
                print(f"  [!] Error on {api_url}: {e}")
                break

    print(f"Found {len(by_url)} unique Vanguard CAP products.")
    return by_url

DRY_RUN = os.environ.get("DRY_RUN", "false").lower() == "true"


def init_firestore():
    raw_sa = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
    if raw_sa:
        cred = credentials.Certificate(json.loads(raw_sa))
    elif os.path.exists("serviceAccountKey.json"):
        cred = credentials.Certificate("serviceAccountKey.json")
    else:
        raise RuntimeError(
            "Missing Firebase credentials. Set FIREBASE_SERVICE_ACCOUNT or place serviceAccountKey.json here."
        )
    firebase_admin.initialize_app(cred)
    return firestore.client()


def main():
    vanguard_items = fetch_all_cap_products()

    if DRY_RUN:
        print(f"\n[DRY RUN] Found {len(vanguard_items)} unique Vanguard CAP products. Nothing was written to Firestore.\n")
        for i, info in enumerate(list(vanguard_items.values())[:25], start=1):
            print(f"{i:2d}. {info['title']} | SKU: {info['sku'] or 'N/A'} | ${info['price']:.2f} | {info['categories']}")
        if len(vanguard_items) > 25:
            print(f"... and {len(vanguard_items) - 25} more.")
        return

    db = init_firestore()
    now_iso = datetime.now(timezone.utc).isoformat()
    today = now_iso[:10]

    supply_ref = db.collection("supply")
    history_ref = db.collection("price_history")

    existing_docs = list(supply_ref.stream())
    seen_urls = set()

    updated = 0
    flagged = 0
    added = 0
    price_logs = 0

    for doc in existing_docs:
        data = doc.to_dict() or {}
        raw_url = (data.get("vanguardUrl") or "").strip()
        if not raw_url or "vanguardmil.com/products/" not in raw_url:
            continue

        c_url = clean_product_url(raw_url)
        seen_urls.add(c_url)

        if c_url in vanguard_items:
            info = vanguard_items[c_url]
            updates = {
                "vanguardDiscontinued": False,
                "vanguardLastSeen": today,
            }

            if not data.get("sku") and info["sku"]:
                updates["sku"] = info["sku"]
            if not data.get("variantId") and info["variantId"]:
                updates["variantId"] = info["variantId"]
            if not data.get("image") and info["image"]:
                updates["image"] = info["image"]

            old_price = float(data.get("price") or 0)
            new_price = info["price"]
            if new_price > 0 and abs(new_price - old_price) >= 0.01:
                updates["price"] = new_price
                history_ref.add({
                    "itemId": doc.id,
                    "title": data.get("title") or info["title"],
                    "sku": info["sku"],
                    "variantId": info["variantId"],
                    "oldPrice": round(old_price, 2),
                    "newPrice": round(new_price, 2),
                    "change": round(new_price - old_price, 2),
                    "date": today,
                    "timestamp": now_iso,
                })
                price_logs += 1

            doc.reference.update(updates)
            updated += 1
        else:
            if not data.get("vanguardDiscontinued"):
                doc.reference.update({
                    "vanguardDiscontinued": True,
                    "vanguardRemovedAt": today,
                })
                flagged += 1

    for c_url, info in vanguard_items.items():
        if c_url in seen_urls:
            continue

        supply_ref.add({
            "locationCode": "XX-00",
            "location": "Unlisted",
            "title": info["title"],
            "categories": info["categories"],
            "price": info["price"],
            "status": "OUT",
            "stock": {"OS": 0},
            "isOneSize": True,
            "sizes": ["OS"],
            "image": info["image"],
            "vanguardUrl": info["vanguardUrl"],
            "sku": info["sku"],
            "variantId": info["variantId"],
            "hideFromCatalog": False,
            "soldInPairs": False,
            "vanguardDiscontinued": False,
            "vanguardLastSeen": today,
            "autoAddedFromVanguard": True,
        })
        added += 1

    print(f"Sync complete: {updated} updated, {added} added, {flagged} flagged discontinued, {price_logs} price changes logged.")


if __name__ == "__main__":
    main()