import json
import urllib.request

HEADERS = {"User-Agent": "Mozilla/5.0 (EquipShare Collection Discovery)"}

def find_cap_collections():
    found = []
    page = 1

    while True:
        url = f"https://www.vanguardmil.com/collections.json?limit=250&page={page}"
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=20) as resp:
            cols = json.loads(resp.read().decode("utf-8")).get("collections", [])

        if not cols:
            break

        for c in cols:
            title = (c.get("title") or "").strip()
            handle = (c.get("handle") or "").strip()
            haystack = f"{title} {handle}".lower()

            if "civil air patrol" in haystack or "cap" in haystack.split("-") or "cap " in haystack or haystack.startswith("cap"):
                found.append((title, f"https://www.vanguardmil.com/collections/{handle}", c.get("products_count")))

        page += 1

    print(f"Found {len(found)} CAP-related collections:\n")
    for title, url, count in sorted(found, key=lambda x: x[0].lower()):
        print(f"- {title} ({count} items): {url}")

if __name__ == "__main__":
    find_cap_collections()