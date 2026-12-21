"""Generate the Konnex phase 1 dataset.

    python seed/generate.py                 # writes seed/out/seed.sql and seed/out/summary.json
    python seed/generate.py --csv           # also writes one CSV per table to seed/out/csv/

Deterministic: the same code always produces byte-identical output. All
people, brands and products are fictional. Emails use example.com and
phone numbers use Ofcom's 07700 900xxx drama range, so nothing can reach a
real person.
"""
import argparse
import hashlib
import json
import os
import random
import string
import sys
import uuid
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

from faker import Faker

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from konnex_seed import catalogue  # noqa: E402
from konnex_seed import reference as ref  # noqa: E402
from konnex_seed.sqlout import PgArray, Tables  # noqa: E402

N_CUSTOMERS = 2500
SALE_START = datetime(2026, 11, 20, tzinfo=ref.UTC)   # current "was" prices dropped on this date
PRICE_START = datetime(2024, 12, 1, tzinfo=ref.UTC)
EVENT_START = datetime(2025, 1, 1, tzinfo=ref.UTC)

rng = random.Random(2026)
fake = Faker("en_GB")
fake.seed_instance(2026)


# ---------------------------------------------------------------- helpers

def wchoice(pairs):
    """Pick from [(value, weight), ...]."""
    total = sum(w for _, w in pairs)
    x = rng.uniform(0, total)
    for v, w in pairs:
        x -= w
        if x <= 0:
            return v
    return pairs[-1][0]


def det_uuid():
    return str(uuid.UUID(int=rng.getrandbits(128), version=4))


def rand_dt(start, end):
    span = (end - start).total_seconds()
    return start + timedelta(seconds=int(rng.uniform(0, span)))


def shop_hours(dt):
    """Move a timestamp to a believable shopping hour (UK evenings peak)."""
    hour = wchoice([(h, w) for h, w in zip(range(24),
                    [1, 1, 0, 0, 0, 0, 1, 2, 3, 4, 5, 5, 6, 6, 5, 5, 5, 6, 7, 9, 10, 9, 6, 3])])
    return dt.replace(hour=hour, minute=rng.randint(0, 59), second=rng.randint(0, 59))


def seasonal_date(start, end):
    """A date between start and end, weighted by monthly order volume."""
    for _ in range(50):
        d = rand_dt(start, end)
        if rng.random() < ref.MONTH_VOLUME[d.month - 1] / 12:
            return d
    return rand_dt(start, end)


def postcode(area):
    return f"{area} {rng.randint(1, 9)}{rng.choice(ref.INWARD_LETTERS)}{rng.choice(ref.INWARD_LETTERS)}"


def slugify(s):
    return s.lower().replace("'", "").replace(" ", "-")


def vat_of(gross_pence):
    """VAT inside a 20% VAT-inclusive price."""
    return round(gross_pence / 6)


# ---------------------------------------------------------------- catalogue

def build_catalogue(out):
    products = catalogue.build_products()
    brand_ids = {}
    for i, name in enumerate(catalogue.BRANDS, 1):
        brand_ids[name] = i
        out["brand"].append({"id": i, "slug": slugify(name), "name": name, "created_at": PRICE_START})

    cat_ids, parent_of = {}, {}
    cid = 0
    for pslug, pname, children in ref.PARENT_CATEGORIES:
        cid += 1
        cat_ids[pslug] = cid
        out["category"].append({"id": cid, "parent_id": None, "slug": pslug, "name": pname, "sort_order": cid,
                                "shape": ref.PARENT_SHAPE[pslug]})
        for c in children:
            parent_of[c] = pslug
    for i, (slug, name, shape, *_rest) in enumerate(catalogue.CATEGORIES, 1):
        cid += 1
        cat_ids[slug] = cid
        out["category"].append({"id": cid, "parent_id": cat_ids[parent_of[slug]], "slug": slug, "name": name, "sort_order": i, "shape": shape})

    cat_name = {slug: name for slug, name, *_rest in catalogue.CATEGORIES}
    parent_name = {c: pname for _pslug, pname, children in ref.PARENT_CATEGORIES for c in children}
    attr_ids = {}
    variants = []  # dicts with id, product, sku, size, colour
    vid = 0
    price_id = 0
    img_id = 0
    for p in products:
        gender = {"Men's": "mens", "Women's": "womens"}.get(p["gender"], "unisex")
        out["product"].append({
            "id": p["id"], "brand_id": brand_ids[p["brand"]], "slug": p["slug"], "name": p["name"],
            "gender": gender, "tagline": p["tagline"],
            "description": p["tagline"] + " " + ". ".join(p["features"]) + ".",
            "status": "live", "is_new": p["isNew"], "rating": p["rating"], "review_count": p["reviews"],
            "keywords": f"{parent_name[p['category']]} {cat_name[p['category']]}",
            "activities": PgArray(catalogue.ACTIVITIES[p["category"]]),
            "created_at": PRICE_START, "updated_at": PRICE_START,
        })
        out["product_category"].append({"product_id": p["id"], "category_id": cat_ids[p["category"]], "is_primary": True})
        for k, v in p["specs"].items():
            if k not in attr_ids:
                attr_ids[k] = len(attr_ids) + 1
                out["attribute"].append({"id": attr_ids[k], "code": slugify(k).replace("(", "").replace(")", ""), "name": k})
            out["product_attribute"].append({"product_id": p["id"], "attribute_id": attr_ids[k], "value": v})
        colours = list(dict.fromkeys(v["colour"] for v in p["variants"]))
        for n, colour in enumerate(colours):
            img_id += 1
            out["product_image"].append({
                "id": img_id, "product_id": p["id"], "colour": colour,
                "s3_key": f"products/{p['slug']}/{slugify(colour)}.webp",
                "alt_text": f"{p['name']} in {colour}", "sort_order": n,
            })
        for v in p["variants"]:
            vid += 1
            out["variant"].append({
                "id": vid, "product_id": p["id"], "sku": v["sku"], "colour": v["colour"],
                "colour_hex": v["hex"], "colour_family": catalogue.COLOUR_FAMILY[v["colour"]], "size": v["size"], "status": "live",
            })
            if v["size"] in ("Regular", "Long"):
                out["variant_option"].append({"variant_id": vid, "name": "Length", "value": v["size"]})
            if p["was"]:
                price_id += 1
                out["price"].append({"id": price_id, "variant_id": vid, "amount_pence": p["was"], "was_pence": None,
                                     "vat_rate_bp": 2000, "valid_from": PRICE_START, "valid_to": SALE_START})
                price_id += 1
                out["price"].append({"id": price_id, "variant_id": vid, "amount_pence": p["price"], "was_pence": p["was"],
                                     "vat_rate_bp": 2000, "valid_from": SALE_START, "valid_to": None})
            else:
                price_id += 1
                out["price"].append({"id": price_id, "variant_id": vid, "amount_pence": p["price"], "was_pence": None,
                                     "vat_rate_bp": 2000, "valid_from": PRICE_START, "valid_to": None})
            variants.append({"id": vid, "product": p, "sku": v["sku"], "size": v["size"],
                             "colour": v["colour"], "stock": v["stock"]})

    out["promotion"].append({"id": 1, "code": "BF2026", "name": "Black Friday 2026",
                             "starts_at": datetime(2026, 11, 20, tzinfo=ref.UTC), "ends_at": datetime(2026, 12, 1, tzinfo=ref.UTC)})
    out["promotion"].append({"id": 2, "code": "SKI2026", "name": "Ski week 2026",
                             "starts_at": datetime(2026, 2, 5, tzinfo=ref.UTC), "ends_at": datetime(2026, 2, 12, tzinfo=ref.UTC)})
    out["promotion_rule"].append({"id": 1, "promotion_id": 1, "category_id": None, "product_id": None,
                                  "percent_off": 15, "min_spend_pence": 10000})
    out["promotion_rule"].append({"id": 2, "promotion_id": 2, "category_id": cat_ids["snow"], "product_id": None,
                                  "percent_off": 20, "min_spend_pence": None})
    return products, variants, cat_ids


def unit_price(p, when):
    if p["was"] and when < SALE_START:
        return p["was"]
    return p["price"]


# ---------------------------------------------------------------- channels and partners

def build_channels(out, products):
    ids = {}
    for i, (code, name, takes, comm, buf) in enumerate(ref.CHANNELS, 1):
        ids[code] = i
        out["channel"].append({"id": i, "code": code, "name": name, "takes_orders": takes,
                               "commission_bp": comm, "is_active": True})
        out["channel_stock_buffer"].append({"channel_id": i, "buffer_units": buf})
    lid = 0
    listed = {"web": products, "meta_catalogue": products, "partner_api": products,
              "ebay": rng.sample(products, 60), "tiktok_shop": rng.sample(products, 40)}
    for code, plist in listed.items():
        for p in sorted(plist, key=lambda x: x["id"]):
            lid += 1
            ext = None
            if code == "ebay":
                ext = str(rng.randint(10**11, 10**12 - 1))
            elif code == "tiktok_shop":
                ext = str(rng.randint(10**18, 10**19 - 1))
            elif code == "meta_catalogue":
                ext = p["variants"][0]["sku"]
            out["channel_listing"].append({"id": lid, "channel_id": ids[code], "product_id": p["id"],
                                           "external_id": ext, "status": "active",
                                           "last_synced_at": ref.AS_OF - timedelta(hours=rng.randint(1, 20))})
    for i, (name, kind, comm) in enumerate(ref.PARTNERS, 1):
        created = datetime(2025, 3, 1, tzinfo=ref.UTC) + timedelta(days=30 * i)
        out["partner"].append({"id": i, "name": name, "kind": kind,
                               "contact_email": f"partners+{slugify(name)}@example.com",
                               "commission_bp": comm, "created_at": created})
        key = "kxp_" + "".join(rng.choice(string.ascii_letters + string.digits) for _ in range(32))
        out["partner_api_key"].append({"id": i, "partner_id": i, "key_prefix": key[:8],
                                       "key_hash": hashlib.sha256(key.encode()).digest(),
                                       "usage_plan": "premium" if kind == "retailer" else "standard",
                                       "created_at": created, "revoked_at": None})
        for j in range(3):
            p = rng.choice(products)
            out["affiliate_link"].append({"id": (i - 1) * 3 + j + 1, "partner_id": i,
                                          "code": f"{slugify(name)[:10]}-{p['id']:03d}",
                                          "product_id": p["id"], "created_at": created})
    return ids


# ---------------------------------------------------------------- customers

APPAREL_SIZES = {"mens": [("S", 12), ("M", 30), ("L", 32), ("XL", 18), ("XXL", 6), ("XS", 2)],
                 "womens": [("XS", 10), ("S", 28), ("M", 34), ("L", 18), ("XL", 8), ("XXL", 2)]}
BOOT_SIZES = {"mens": [("7", 8), ("8", 18), ("9", 26), ("10", 24), ("11", 16), ("12", 8)],
              "womens": [("4", 14), ("5", 26), ("6", 30), ("7", 20), ("8", 10)]}


def build_customers(out):
    towns = [(t, w) for t, w in ((t[:3], t[3]) for t in ref.TOWNS)]
    phones = list(range(900000, 901000))
    rng.shuffle(phones)
    customers = []
    used_emails = set()
    addr_id = 0
    consent_id = 0
    for cid in range(1, N_CUSTOMERS + 1):
        gender = rng.choice(["mens", "womens"])
        first = fake.first_name_male() if gender == "mens" else fake.first_name_female()
        last = fake.last_name()
        base = f"{slugify(first)}.{slugify(last)}"
        email = f"{base}@example.com"
        n = 1
        while email in used_emails:
            n += 1
            email = f"{base}{n}@example.com"
        used_emails.add(email)

        created = shop_hours(seasonal_date(ref.SIGNUP_START, ref.AS_OF - timedelta(days=1)))
        channel = wchoice([("web", 84), ("ebay", 8), ("tiktok_shop", 5), ("partner_api", 3)])
        if channel == "web":
            source = wchoice([("checkout", 45), ("account", 15), ("welcome_popup", 22), ("newsletter", 18)])
        else:
            source = {"ebay": "ebay", "tiktok_shop": "tiktok_shop", "partner_api": "partner"}[channel]
        is_prospect = source in ("welcome_popup", "newsletter") and rng.random() < 0.45
        phone = None
        if phones and rng.random() < (0.45 if channel == "web" else 0.1):
            phone = f"+447700{phones.pop()}"
        dob = None
        if rng.random() < 0.7:
            age = rng.randint(18, 76)
            dob = date(ref.AS_OF.year - age, rng.randint(1, 12), rng.randint(1, 28))
        customers.append({
            "id": cid, "gender": gender, "channel": channel, "created": created, "prospect": is_prospect,
            "apparel": wchoice(APPAREL_SIZES[gender]), "boot": wchoice(BOOT_SIZES[gender]),
            "phone": phone, "first": first, "last": last, "source": source,
        })
        out["customer"].append({
            "id": cid, "customer_ref": det_uuid(),
            "cognito_sub": det_uuid() if source in ("account", "welcome_popup") or (channel == "web" and rng.random() < 0.35) else None,
            "email": email, "first_name": first, "last_name": last, "phone_e164": phone,
            "date_of_birth": dob, "source": source, "created_at": created, "updated_at": created, "deleted_at": None,
        })
        town, county, area = wchoice(towns)
        n_addr = 2 if rng.random() < 0.15 else 1
        for k in range(n_addr):
            addr_id += 1
            if k == 1:
                town, county, area = wchoice(towns)
            out["address"].append({
                "id": addr_id, "customer_id": cid, "line1": fake.street_address().split("\n")[0],
                "line2": None if rng.random() < 0.8 else f"Flat {rng.randint(1, 40)}",
                "town": town, "county": county, "postcode": postcode(area), "country": "GB",
                "is_default": k == 0, "created_at": created,
            })
            if k == 0:
                customers[-1]["ship_to"] = {"name": f"{first} {last}", "line1": out["address"][-1]["line1"],
                                            "town": town, "postcode": out["address"][-1]["postcode"], "country": "GB"}

        # Consent history. Marketplace buyers never gave Konnex marketing consent.
        csrc = {"checkout": "checkout", "account": "account", "welcome_popup": "welcome_popup",
                "newsletter": "hero_form"}.get(source, "import")
        email_ok = source in ("welcome_popup", "newsletter") or (channel == "web" and rng.random() < 0.55)
        consent_id += 1
        out["consent"].append({"id": consent_id, "customer_id": cid, "channel": "email", "granted": email_ok,
                               "source": csrc, "captured_at": created})
        customers[-1]["email_from"] = created if email_ok else None
        customers[-1]["email_until"] = None
        if email_ok and rng.random() < 0.09:
            until = rand_dt(created + timedelta(days=7), ref.AS_OF)
            consent_id += 1
            out["consent"].append({"id": consent_id, "customer_id": cid, "channel": "email", "granted": False,
                                   "source": "klaviyo_unsubscribe", "captured_at": until})
            customers[-1]["email_until"] = until
        sms_ok = bool(phone) and channel == "web" and rng.random() < 0.6
        customers[-1]["sms_from"] = None
        customers[-1]["sms_until"] = None
        if phone:
            consent_id += 1
            out["consent"].append({"id": consent_id, "customer_id": cid, "channel": "sms", "granted": sms_ok,
                                   "source": "welcome_popup" if source == "welcome_popup" else csrc,
                                   "captured_at": created})
            if sms_ok:
                customers[-1]["sms_from"] = created
                if rng.random() < 0.06:
                    until = rand_dt(created + timedelta(days=3), ref.AS_OF)
                    consent_id += 1
                    out["consent"].append({"id": consent_id, "customer_id": cid, "channel": "sms", "granted": False,
                                           "source": "twilio_stop", "captured_at": until})
                    customers[-1]["sms_until"] = until
    return customers


def has_consent(c, channel, when):
    start, until = c[f"{channel}_from"], c[f"{channel}_until"]
    return start is not None and start <= when and (until is None or when < until)


# ---------------------------------------------------------------- orders

def pick_variant(c, product):
    vs = product["variants"]
    sizes = {v["size"] for v in vs}
    want = None
    if c["apparel"] in sizes:
        want = c["apparel"]
    elif f"UK {c['boot']}" in sizes:
        want = f"UK {c['boot']}"
    # 15% buy a size off their usual one (gifts, or a guess): those come back more.
    if want and rng.random() < 0.15:
        want = None
    pool = [v for v in vs if v["size"] == want] or vs
    return rng.choice(pool)


def pick_product(c, when, by_cat):
    m = when.month - 1
    cats = [(slug, ref.SEASON[slug][m] + 0.5) for slug in by_cat]
    slug = wchoice(cats)
    prods = by_cat[slug]
    fit = [p for p in prods if p["gender"] is None or
           (p["gender"] == "Men's") == (c["gender"] == "mens")]
    pool = fit or prods
    return wchoice([(p, p["reviews"] + 20) for p in pool])


def order_dates(c):
    """Order timestamps for one customer: a first order, then gaps that grow."""
    target = wchoice([(1, 34), (2, 22), (3, 14), (4, 10), (5, 7), (6, 5), (8, 4), (11, 3), (14, 1)])
    start = max(c["created"], ref.HISTORY_START)
    if start >= ref.AS_OF - timedelta(hours=2):
        return []
    # Most first orders happen at sign-up; marketplace buyers always.
    signed_up_in_window = c["created"] >= ref.HISTORY_START
    if signed_up_in_window and (c["source"] in ("checkout", "ebay", "tiktok_shop", "partner") or rng.random() < 0.5):
        first = c["created"] + timedelta(minutes=rng.randint(2, 40))
    elif signed_up_in_window:
        first = seasonal_date(start, min(start + timedelta(days=120), ref.AS_OF - timedelta(hours=1)))
    else:  # signed up before the history window: first order any time in it
        first = seasonal_date(start, ref.AS_OF - timedelta(hours=1))
    dates = [shop_hours(first) if first.date() != c["created"].date() else first]
    mean_gap = rng.choice([35, 55, 80, 120])
    churn = rng.random() < 0.25            # some customers simply stop buying
    while len(dates) < target:
        gap = rng.expovariate(1 / mean_gap) + 7
        if churn and len(dates) >= 2 and rng.random() < 0.5:
            break
        nxt = shop_hours(dates[-1] + timedelta(days=gap))
        if nxt >= ref.AS_OF:
            break
        dates.append(nxt)
    return [d for d in dates if ref.HISTORY_START <= d < ref.AS_OF]


def build_orders(out, customers, variants_by_sku, products, channel_ids, cat_slug_of):
    by_cat = defaultdict(list)
    for p in products:
        by_cat[p["category"]].append(p)

    drafts = []
    for c in customers:
        if c["prospect"]:
            continue
        for d in order_dates(c):
            ch = c["channel"]
            if ch == "web" and rng.random() < 0.06:
                ch = rng.choice(["ebay", "tiktok_shop"])
            n_lines = wchoice([(1, 60), (2, 28), (3, 12)])
            lines = {}
            for _ in range(n_lines):
                p = pick_product(c, d, by_cat)
                v = pick_variant(c, p)
                if v["sku"] in lines:
                    continue
                qty = 1 if rng.random() < 0.9 or p["category"] not in ("camp-kitchen", "head-torches") else 2
                lines[v["sku"]] = (p, v, qty)
            drafts.append({"customer": c, "placed_at": d, "channel": ch, "lines": list(lines.values())})
    drafts.sort(key=lambda o: (o["placed_at"], o["customer"]["id"]))
    return drafts, by_cat


def campaign_orders(customers, sends_by_customer, by_cat):
    """Some clicks turn into an order within two days: these carry the
    campaign's send ID, so attribution has something to show."""
    extra = []
    by_id = {c["id"]: c for c in customers}
    for cid in sorted(sends_by_customer):
        c = by_id[cid]
        for clicked, _sid, _code, chan in sends_by_customer[cid]:
            if rng.random() >= (0.22 if chan == "email" else 0.28):
                continue
            when = clicked + timedelta(minutes=rng.randint(5, 60 * 48))
            if when >= ref.AS_OF:
                continue
            lines = {}
            for _ in range(wchoice([(1, 65), (2, 35)])):
                p = pick_product(c, when, by_cat)
                v = pick_variant(c, p)
                lines[v["sku"]] = (p, v, 1)
            extra.append({"customer": c, "placed_at": when, "channel": "web", "lines": list(lines.values())})
    return extra


def assign_campaigns(out, customers, segments_hint):
    """Sends for each campaign, to customers who had consent at send time."""
    sends_by_customer = defaultdict(list)
    send_id = 0
    for i, (code, name, kind, channel, day) in enumerate(ref.CAMPAIGNS, 1):
        sent_at = datetime.fromisoformat(day).replace(hour=9, minute=30, tzinfo=ref.UTC)
        out["campaign"].append({"id": i, "code": code, "name": name, "channel": channel, "kind": kind,
                                "segment_id": None, "sent_at": sent_at})
        for c in customers:
            if c["created"] >= sent_at or not has_consent(c, channel, sent_at):
                continue
            if kind == "win_back" and segments_hint.get(c["id"], 0) < 1:
                continue
            send_id += 1
            opened = clicked = None
            open_p = 0.42 if channel == "email" else 0.0
            if rng.random() < open_p:
                opened = sent_at + timedelta(minutes=rng.randint(3, 60 * 30))
                if rng.random() < 0.18:
                    clicked = opened + timedelta(minutes=rng.randint(0, 20))
            if channel == "sms" and rng.random() < 0.09:
                clicked = sent_at + timedelta(minutes=rng.randint(1, 120))
                opened = clicked
            prefix = "01KX" if channel == "email" else "SM"
            row = {"id": send_id, "campaign_id": i, "customer_id": c["id"],
                   "provider_message_id": prefix + "".join(rng.choice(string.ascii_uppercase + string.digits) for _ in range(22)),
                   "sent_at": sent_at, "opened_at": opened, "clicked_at": clicked}
            out["campaign_send"].append(row)
            if clicked:
                sends_by_customer[c["id"]].append((clicked, send_id, code, channel))
    return sends_by_customer


def finalise_orders(out, drafts, channel_ids, sends_by_customer, cat_slug_of):
    order_id = line_id = pay_id = ship_id = ret_id = code_id = comm_id = 0
    sold = Counter()
    returned = Counter()
    used_codes = set()
    welcome_done = set()
    ordered_before = set()
    stock_moves = []
    attributed = Counter()
    for o in drafts:
        c = o["customer"]
        order_id += 1
        number = f"KX-{100000 + order_id}"
        when = o["placed_at"]
        ch = o["channel"]
        subtotal = 0
        line_rows = []
        for p, v, qty in o["lines"]:
            price = unit_price(p, when)
            line_id += 1
            subtotal += price * qty
            line_rows.append({"id": line_id, "order_id": order_id, "variant_id": v["id"], "sku": v["sku"],
                              "product_name": p["name"], "quantity": qty, "unit_price_pence": price,
                              "vat_rate_bp": 2000, "line_total_pence": price * qty, "returned_qty": 0,
                              "_cat": p["category"], "_size": v["size"], "_size_ok": v["size"] in (c["apparel"], f"UK {c['boot']}")})

        # Welcome code: issued at sign-up for pop-up and hero sign-ups, used on the first web order.
        discount, code_ref = 0, None
        if ch == "web" and c["id"] not in welcome_done and c["source"] in ("welcome_popup", "newsletter"):
            welcome_done.add(c["id"])
            code_id += 1
            code = "KONNEX10-" + "".join(rng.choice("ABCDEFGHJKMNPQRSTUVWXYZ23456789") for _ in range(4))
            while code in used_codes:
                code = "KONNEX10-" + "".join(rng.choice("ABCDEFGHJKMNPQRSTUVWXYZ23456789") for _ in range(4))
            used_codes.add(code)
            issued = c["created"]
            redeem = when <= issued + timedelta(days=30) and c["id"] not in ordered_before
            out["discount_code"].append({"id": code_id, "code": code, "kind": "welcome", "percent_off": 10,
                                         "customer_id": c["id"], "first_order_only": True, "issued_at": issued,
                                         "expires_at": issued + timedelta(days=30),
                                         "redeemed_at": when if redeem else None})
            if redeem:
                discount = round(subtotal * 0.10)
                code_ref = code_id
        ordered_before.add(c["id"])
        net = subtotal - discount
        if ch == "web":
            next_day = rng.random() < 0.08
            delivery = 795 if next_day else (0 if net >= 5000 else 495)
            service = "next_day" if next_day else ("click_collect" if rng.random() < 0.05 else "standard")
            if service == "click_collect":
                delivery = 0
        else:
            delivery, service = 0, "standard"
        total = net + delivery

        # Attribution: a click in the 72 hours before a web order.
        send_ref, utm = None, (None, None, None)
        if ch == "web":
            for clicked, sid, code, chan in reversed(sends_by_customer.get(c["id"], [])):
                if clicked <= when <= clicked + timedelta(hours=72):
                    send_ref = sid
                    utm = ("klaviyo" if chan == "email" else "twilio", chan, code.lower())
                    attributed[code] += 1
                    break
            if send_ref is None:
                utm = wchoice([((None, None, None), 40), (("google", "organic", None), 22), (("google", "cpc", "shopping"), 12),
                               (("instagram", "social", "catalogue"), 10), (("tiktok", "social", "spark"), 6),
                               (("facebook", "social", "catalogue"), 5), (("bing", "organic", None), 5)])
        partner_id = None
        if ch == "partner_api":
            partner_id = (c["id"] % len(ref.PARTNERS)) + 1
            utm = ("partner", "affiliate", ref.PARTNERS[partner_id - 1][0].lower().replace(" ", "-"))

        age = ref.AS_OF - when
        cancelled = rng.random() < 0.015 and age > timedelta(days=3)
        if cancelled:
            status = "cancelled"
        elif age < timedelta(days=1):
            status = "paid"
        elif age < timedelta(days=4):
            status = "dispatched"
        else:
            status = "delivered"

        dispatched = delivered = None
        if status in ("dispatched", "delivered"):
            dispatched = (when + timedelta(hours=rng.randint(4, 30))).replace(minute=rng.randint(0, 59))
            if status == "delivered":
                days = 1 if service == "next_day" else rng.randint(2, 4)
                delivered = dispatched + timedelta(days=days, hours=rng.randint(0, 6))
                if delivered > ref.AS_OF:
                    status, delivered = "dispatched", None

        # Returns: apparel and footwear come back most, wrong sizes most of all.
        refund_total = 0
        returned_lines = 0
        if status == "delivered":
            for lr in line_rows:
                base = {"waterproof-jackets": 0.12, "insulated-jackets": 0.12, "fleeces": 0.10,
                        "walking-boots": 0.11, "trail-shoes": 0.10}.get(lr["_cat"], 0.035)
                if not lr["_size_ok"] and lr["_size"] not in ("One size", "Regular", "Long", "S/M", "M/L"):
                    base *= 2.2
                if rng.random() < base:
                    got = delivered + timedelta(days=rng.randint(4, 24))
                    if got >= ref.AS_OF:
                        continue
                    qty = lr["quantity"]
                    share = (lr["line_total_pence"] / subtotal) if subtotal else 0
                    refund = lr["line_total_pence"] - round(discount * share)
                    ret_id += 1
                    reason = wchoice(ref.RETURN_REASONS)
                    if lr["_size_ok"] and reason in ("too_small", "too_big"):
                        reason = "changed_mind"
                    out["order_return"].append({"id": ret_id, "order_id": order_id, "order_line_id": lr["id"],
                                                "quantity": qty, "reason": reason, "refund_pence": refund,
                                                "received_at": got})
                    lr["returned_qty"] = qty
                    refund_total += refund
                    returned_lines += 1
                    if reason != "faulty":
                        returned[lr["variant_id"]] += qty
                        stock_moves.append((lr["variant_id"], qty, "return", number, got))
            if returned_lines:
                status = "returned" if returned_lines == len(line_rows) else "part_returned"
                if status == "returned" and delivery:
                    refund_total += 0  # delivery is not refunded

        out["orders"].append({
            "id": order_id, "order_number": number, "customer_id": c["id"], "channel_id": channel_ids[ch],
            "status": status, "placed_at": when, "subtotal_pence": subtotal, "discount_pence": discount,
            "delivery_pence": delivery, "total_pence": total, "vat_pence": vat_of(total),
            "discount_code_id": code_ref, "campaign_send_id": send_ref, "partner_id": partner_id,
            "utm_source": utm[0], "utm_medium": utm[1], "utm_campaign": utm[2], "ship_to": c["ship_to"],
        })
        for lr in line_rows:
            out["order_line"].append({k: v for k, v in lr.items() if not k.startswith("_")})
            if not cancelled:
                sold[lr["variant_id"]] += lr["quantity"]
                stock_moves.append((lr["variant_id"], -lr["quantity"],
                                    "sale" if ch == "web" else "channel_sale", number, when))

        pay_id += 1
        provider = {"web": "stripe", "partner_api": "stripe", "ebay": "ebay", "tiktok_shop": "tiktok_shop"}[ch]
        if provider == "stripe":
            pref = "pi_3" + "".join(rng.choice(string.ascii_letters + string.digits) for _ in range(23))
        elif provider == "ebay":
            pref = f"ebay-pay-{rng.randint(10**9, 10**10 - 1)}"
        else:
            pref = f"tts-pay-{rng.randint(10**15, 10**16 - 1)}"
        pstatus = "succeeded"
        refunded = 0
        if cancelled:
            pstatus, refunded = "refunded", total
        elif refund_total:
            refunded = min(refund_total, total)
            pstatus = "refunded" if refunded == total else "part_refunded"
        out["payment"].append({"id": pay_id, "order_id": order_id, "provider": provider, "provider_ref": pref,
                               "status": pstatus, "amount_pence": total, "refunded_pence": refunded,
                               "created_at": when + timedelta(seconds=rng.randint(5, 50))})
        if dispatched:
            ship_id += 1
            carrier = wchoice(ref.CARRIERS)
            track = {"Royal Mail": lambda: f"KX{rng.randint(10**8, 10**9 - 1)}GB",
                     "DPD": lambda: f"{rng.randint(10**13, 10**14 - 1)}",
                     "Evri": lambda: f"H00{rng.choice('ABCDEFGHJK')}{rng.randint(10**11, 10**12 - 1)}"}[carrier]()
            out["shipment"].append({"id": ship_id, "order_id": order_id, "carrier": carrier, "service": service,
                                    "tracking_ref": track, "dispatched_at": dispatched, "delivered_at": delivered})
        if ch in ("ebay", "tiktok_shop"):
            fee_bp = 1290 if ch == "ebay" else 900
            ext = (f"{rng.randint(10, 27)}-{rng.randint(10000, 99999)}-{rng.randint(10000, 99999)}" if ch == "ebay"
                   else str(rng.randint(10**17, 10**18 - 1)))
            out["channel_order"].append({"order_id": order_id, "channel_id": channel_ids[ch], "external_id": ext,
                                         "imported_at": when + timedelta(minutes=rng.randint(1, 5)),
                                         "fee_pence": round(total * fee_bp / 10000)})
        if partner_id:
            comm_id += 1
            rate = ref.PARTNERS[partner_id - 1][2]
            cstatus = "void" if cancelled or status == "returned" else ("paid" if age > timedelta(days=45) else "pending")
            out["commission"].append({"id": comm_id, "partner_id": partner_id, "order_id": order_id,
                                      "amount_pence": round((total - delivery) * rate / 10000), "status": cstatus,
                                      "created_at": when})
    return sold, returned, stock_moves, attributed


# ---------------------------------------------------------------- stock

def build_stock(out, variants, sold, returned, stock_moves):
    out["warehouse"].append({"id": 1, "code": "DC1", "name": "Konnex distribution centre, Penrith", "postcode": "CA11 9ZZ"})
    moves = []
    for v in variants:
        on_hand = v["stock"]
        out["stock_level"].append({"variant_id": v["id"], "warehouse_id": 1, "on_hand": on_hand, "reserved": 0,
                                   "updated_at": ref.AS_OF})
        # Opening stock is whatever makes the ledger add up to today's on-hand.
        opening = on_hand + sold[v["id"]] - returned[v["id"]]
        if opening:
            moves.append((v["id"], opening, "receipt", "PO-OPENING-2024-12", PRICE_START))
    moves.extend(stock_moves)
    moves.sort(key=lambda m: (m[4], m[0]))
    for i, (vid, qty, reason, refno, when) in enumerate(moves, 1):
        out["stock_movement"].append({"id": i, "variant_id": vid, "warehouse_id": 1, "quantity": qty,
                                      "reason": reason, "reference": refno, "occurred_at": when})


# ---------------------------------------------------------------- behaviour events

def build_events(out, products, variants_by_product, scale):
    """GA4-style product events: every web order gets its browsing session,
    plus many sessions that never buy. Each product has its own appeal, so
    funnels differ by product."""
    appeal = {p["id"]: rng.uniform(0.5, 1.6) for p in products}
    popularity = [(p, p["reviews"] + 30) for p in products]
    eid = 0
    rows = out["product_event"]

    def ev(name, when, session, cust, p, v=None, order=None, device="mobile", src=None, list_name=None):
        nonlocal eid
        eid += 1
        rows.append({"id": eid, "occurred_at": when, "event_name": name, "session_id": session,
                     "customer_id": cust, "product_id": p["id"], "variant_id": v,
                     "channel": "web", "device": device, "utm_source": src, "list_name": list_name, "order_id": order})

    web_orders = [o for o in out["orders"] if o["channel_id"] == 1]
    lines_by_order = defaultdict(list)
    for lr in out["order_line"]:
        lines_by_order[lr["order_id"]].append(lr)
    pid_of_variant = {}
    for pid, vs in variants_by_product.items():
        for v in vs:
            pid_of_variant[v["id"]] = pid
    prod_by_id = {p["id"]: p for p in products}

    # Converting sessions.
    for o in web_orders:
        session = det_uuid()
        device = wchoice([("mobile", 68), ("desktop", 26), ("tablet", 6)])
        t = o["placed_at"] - timedelta(minutes=rng.randint(6, 40))
        lines = lines_by_order[o["id"]]
        first_p = prod_by_id[pid_of_variant[lines[0]["variant_id"]]]
        ev("view_item_list", t, session, o["customer_id"], first_p, device=device, src=o["utm_source"],
           list_name=rng.choice(["category", "search results", "home: new in"]))
        for lr in lines:
            p = prod_by_id[pid_of_variant[lr["variant_id"]]]
            t += timedelta(seconds=rng.randint(20, 240))
            ev("view_item", t, session, o["customer_id"], p, lr["variant_id"], device=device, src=o["utm_source"])
            t += timedelta(seconds=rng.randint(15, 180))
            ev("add_to_cart", t, session, o["customer_id"], p, lr["variant_id"], device=device, src=o["utm_source"])
        t += timedelta(seconds=rng.randint(30, 200))
        ev("begin_checkout", t, session, o["customer_id"], first_p, device=device, src=o["utm_source"])
        for lr in lines:
            p = prod_by_id[pid_of_variant[lr["variant_id"]]]
            ev("purchase", o["placed_at"], session, o["customer_id"], p, lr["variant_id"], order=o["id"],
               device=device, src=o["utm_source"])

    # Browsing sessions that do not convert.
    n_browse = int(len(web_orders) * scale)
    for _ in range(n_browse):
        session = det_uuid()
        device = wchoice([("mobile", 72), ("desktop", 22), ("tablet", 6)])
        t = shop_hours(seasonal_date(EVENT_START, ref.AS_OF - timedelta(hours=1)))
        src = wchoice([(None, 35), ("google", 30), ("instagram", 14), ("tiktok", 10), ("facebook", 6), ("klaviyo", 5)])
        p0 = wchoice(popularity)
        ev("view_item_list", t, session, None, p0, device=device, src=src,
           list_name=rng.choice(["category", "search results", "home: new in", "recommendations"]))
        for _ in range(wchoice([(1, 50), (2, 28), (3, 14), (4, 8)])):
            p = wchoice(popularity)
            v = rng.choice(variants_by_product[p["id"]])
            t += timedelta(seconds=rng.randint(15, 300))
            ev("view_item", t, session, None, p, v["id"], device=device, src=src)
            if rng.random() < 0.07 * appeal[p["id"]]:
                t += timedelta(seconds=rng.randint(10, 120))
                ev("add_to_cart", t, session, None, p, v["id"], device=device, src=src)
                if rng.random() < 0.25:
                    t += timedelta(seconds=rng.randint(30, 600))
                    ev("remove_from_cart", t, session, None, p, v["id"], device=device, src=src)
    rows.sort(key=lambda r: (r["occurred_at"], r["id"]))
    for i, r in enumerate(rows, 1):
        r["id"] = i


# ---------------------------------------------------------------- baskets and notes

def build_baskets_and_notes(out, customers, variants_by_product, products):
    bid = 0
    recent = [c for c in customers if c["channel"] == "web" and c["created"] < ref.AS_OF - timedelta(days=2)]
    for c in rng.sample(recent, 260):
        bid += 1
        created = shop_hours(rand_dt(ref.AS_OF - timedelta(days=60), ref.AS_OF - timedelta(hours=3)))
        status = "abandoned" if created < ref.AS_OF - timedelta(hours=1) else "open"
        out["basket"].append({"id": bid, "basket_ref": det_uuid(), "customer_id": c["id"], "status": status,
                              "created_at": created, "updated_at": created + timedelta(minutes=rng.randint(1, 25))})
        for p in rng.sample(products, wchoice([(1, 60), (2, 30), (3, 10)])):
            v = rng.choice(variants_by_product[p["id"]])
            out["basket_line"].append({"basket_id": bid, "variant_id": v["id"], "quantity": 1,
                                       "added_at": created})
    nid = 0
    buyers = [c for c in customers if not c["prospect"]]
    for c in rng.sample(buyers, 180):
        nid += 1
        out["crm_note"].append({"id": nid, "customer_id": c["id"], "author": rng.choice(ref.CRM_AGENTS),
                                "body": rng.choice(ref.CRM_NOTES),
                                "created_at": rand_dt(max(c["created"], ref.HISTORY_START), ref.AS_OF)})


# ---------------------------------------------------------------- main

TABLE_ORDER = [
    "brand", "category", "product", "product_category", "attribute", "product_attribute", "product_image",
    "variant", "variant_option", "price", "promotion", "promotion_rule",
    "warehouse", "stock_level", "stock_movement",
    "channel", "channel_stock_buffer", "channel_listing", "partner", "partner_api_key", "affiliate_link",
    "customer", "address", "consent", "crm_note",
    "campaign", "campaign_send", "discount_code", "basket", "basket_line",
    "orders", "order_line", "payment", "shipment", "order_return", "channel_order", "commission",
    "product_event",
]


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "out"))
    ap.add_argument("--csv", action="store_true", help="also write one CSV per table")
    ap.add_argument("--browse-sessions-per-order", type=float, default=12.0,
                    help="non-converting browsing sessions per web order (default 12)")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    out = defaultdict(list)
    products, variants, cat_ids = build_catalogue(out)
    variants_by_sku = {v["sku"]: v for v in variants}
    variants_by_product = defaultdict(list)
    for v in variants:
        variants_by_product[v["product"]["id"]].append(v)
    for p in products:  # give catalogue variants their database IDs
        for pv in p["variants"]:
            pv["id"] = variants_by_sku[pv["sku"]]["id"]
    channel_ids = build_channels(out, products)
    customers = build_customers(out)
    cat_slug_of = {p["id"]: p["category"] for p in products}
    drafts, by_cat = build_orders(out, customers, variants_by_sku, products, channel_ids, cat_slug_of)

    # Win-back campaigns go to customers whose last order is old by then.
    last_order = {}
    for o in drafts:
        last_order[o["customer"]["id"]] = o["placed_at"]
    hint = {cid: 1 for cid, d in last_order.items() if d < datetime(2026, 3, 1, tzinfo=ref.UTC)}
    sends = assign_campaigns(out, customers, hint)
    drafts.extend(campaign_orders(customers, sends, by_cat))
    drafts.sort(key=lambda o: (o["placed_at"], o["customer"]["id"]))
    sold, returned, moves, attributed = finalise_orders(out, drafts, channel_ids, sends, cat_slug_of)
    build_stock(out, variants, sold, returned, moves)
    build_baskets_and_notes(out, customers, variants_by_product, products)
    build_events(out, products, variants_by_product, args.browse_sessions_per_order)

    tables = Tables()
    for t in TABLE_ORDER:
        for row in out[t]:
            tables.add(t, row)
    missing = [t for t in TABLE_ORDER if not out[t]]
    if missing:
        raise SystemExit(f"no rows generated for: {missing}")
    tables.write_sql(os.path.join(args.out, "seed.sql"), ref.AS_OF)
    if args.csv:
        tables.write_csv(os.path.join(args.out, "csv"))
    summary = {"as_of": ref.AS_OF.isoformat(), "rows": {t: tables.count(t) for t in TABLE_ORDER},
               "orders_attributed_to_campaigns": sum(attributed.values())}
    with open(os.path.join(args.out, "summary.json"), "w") as f:
        json.dump(summary, f, indent=2)
    print(tables.summary())


if __name__ == "__main__":
    main()
