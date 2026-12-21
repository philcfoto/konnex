"""The Konnex catalogue: 100 fictional products with variants.

Ported from tools/generate_products.py in the blueprint site so the database
and the demo shop hold exactly the same products, SKUs, prices and stock.
Same algorithm, same seed (42), but a private Random instance.
"""
import random

rng = random.Random(42)

BRANDS = ["Fellwick", "Cairnline", "Northscar", "Tarnway", "Brackenridge",
          "Glenmorrow", "Highcombe", "Stonebeck"]

MODELS = ["Aldermoor", "Greyhaven", "Windcairn", "Lowfell", "Hollowmere",
          "Ravensgill", "Thornby", "Coldharbour", "Sedgefell", "Marrick",
          "Edenvale", "Skarth", "Orrin", "Bleaklow", "Westmere", "Harrowgate",
          "Fenwick", "Kelderby", "Rookhope", "Swaleside", "Ashcombe", "Tormoor",
          "Gillbeck", "Wyndham", "Lunesdale", "Carrock", "Haldane", "Mardale"]

COLOURS = {
    "Moss": "#4f6b3a", "Slate": "#4a5560", "Ember": "#c9542a", "Midnight": "#1f2a44",
    "Glacier": "#8fb8d0", "Ochre": "#c9962a", "Heather": "#8a6a8f", "Black": "#22262a",
    "Pine": "#24533f", "Sand": "#c8b48d", "Lagoon": "#1f7a80", "Berry": "#9c2f4f",
}

# The colour filter's families for the names above.
COLOUR_FAMILY = {
    "Moss": "Green", "Slate": "Grey", "Ember": "Orange", "Midnight": "Blue", "Glacier": "Blue", "Ochre": "Yellow",
    "Heather": "Purple", "Black": "Black", "Pine": "Green", "Sand": "Brown", "Lagoon": "Blue", "Berry": "Pink",
}

APPAREL = ["XS", "S", "M", "L", "XL", "XXL"]
BOOTS_M = ["7", "8", "9", "10", "11", "12"]
BOOTS_W = ["4", "5", "6", "7", "8"]

# category: (name, shape, count, price range (GBP), template)
CATEGORIES = [
    ("waterproof-jackets", "Waterproof jackets", "jacket", 12, (90, 320), "apparel"),
    ("insulated-jackets", "Insulated jackets", "puffer", 9, (80, 280), "apparel"),
    ("fleeces", "Fleeces and midlayers", "fleece", 9, (35, 110), "apparel"),
    ("walking-boots", "Walking boots", "boot", 11, (85, 220), "boots"),
    ("trail-shoes", "Trail shoes", "shoe", 8, (70, 150), "boots"),
    ("tents", "Tents", "tent", 9, (120, 650), "tent"),
    ("sleeping-bags", "Sleeping bags", "bag", 8, (45, 320), "sleeping"),
    ("backpacks", "Backpacks", "backpack", 12, (40, 190), "pack"),
    ("camp-kitchen", "Camp kitchen", "stove", 8, (20, 120), "single"),
    ("head-torches", "Head torches", "torch", 6, (18, 85), "colour"),
    ("snow", "Ski and snow", "goggles", 8, (40, 180), "colour"),
]
assert sum(c[3] for c in CATEGORIES) == 100

# Shop by activity, per category.
ACTIVITIES = {
    "waterproof-jackets": ["hiking"], "insulated-jackets": ["hiking", "snow"], "fleeces": ["hiking", "camping"],
    "walking-boots": ["hiking"], "trail-shoes": ["hiking", "running"], "tents": ["camping"], "sleeping-bags": ["camping"],
    "camp-kitchen": ["camping"], "backpacks": ["hiking", "travel"], "head-torches": ["camping", "running"], "snow": ["snow"],
}

TYPE_NAME = {
    "waterproof-jackets": ["Waterproof Jacket", "Shell Jacket", "3L Jacket", "Storm Jacket"],
    "insulated-jackets": ["Down Jacket", "Synthetic Jacket", "Insulated Hoody", "Belay Jacket"],
    "fleeces": ["Fleece", "Grid Fleece Hoody", "Midlayer", "Half-Zip Fleece"],
    "walking-boots": ["GTX Walking Boot", "Mid Walking Boot", "Leather Hiking Boot", "Mountain Boot"],
    "trail-shoes": ["Trail Shoe", "Approach Shoe", "Trail Runner", "Hiking Shoe"],
    "tents": ["2 Tent", "3 Tent", "1 Tent", "4 Tent"],
    "sleeping-bags": ["Down Sleeping Bag", "Synthetic Sleeping Bag", "3-Season Bag", "Summer Bag"],
    "backpacks": ["30 Daypack", "45 Trekking Pack", "22 Daypack", "65 Expedition Pack"],
    "camp-kitchen": ["Stove", "Cook Set", "Mug", "Gas Stove System"],
    "head-torches": ["400 Head Torch", "250 Head Torch", "800 Head Torch"],
    "snow": ["Ski Goggles", "Ski Helmet", "Snow Gloves", "Goggles"],
}

FEATURES = {
    "apparel": ["Adjustable hood that fits over a helmet", "Two hand pockets above hipbelt height",
                "Pit zips for venting on the climb", "Packs into its own pocket",
                "Recycled face fabric", "PFC-free durable water repellent", "Articulated sleeves",
                "Drop-tail hem"],
    "boots": ["Waterproof, breathable membrane", "Grippy rubber outsole with deep lugs",
              "Cushioned midsole for long days", "Protective toe cap", "Gusseted tongue keeps debris out",
              "Quick-lace hardware", "Recycled laces and lining"],
    "tent": ["Pitches outer first in the rain", "Two porches for gear", "Colour-coded poles",
             "Taped seams throughout", "Mesh inner for ventilation", "Pack size fits a 45 L pack"],
    "sleeping": ["Draught collar and baffled zip", "Ergonomic hood", "Compression sack included",
                 "Two-way zip", "Responsibly sourced fill", "Internal stash pocket"],
    "pack": ["Adjustable back system", "Integrated rain cover", "Hydration compatible",
             "Hipbelt pockets", "Trekking pole loops", "Side compression straps", "Recycled fabric"],
    "single": ["Stable pot supports", "Fast boil in under 4 minutes", "Packs inside the pot",
               "Piezo igniter", "Lightweight aluminium construction"],
    "colour": ["Rechargeable over USB-C", "Weather resistant", "Lightweight, comfortable strap",
               "Multiple brightness modes", "Two-year guarantee"],
}

TAGLINES = {
    "apparel": "Built for wet, wild British hills and the walk back to the car park.",
    "boots": "Steady, supportive and waterproof for rocky paths and boggy moorland.",
    "tent": "A reliable shelter that goes up fast when the weather turns.",
    "sleeping": "Warm, packable comfort for nights under canvas.",
    "pack": "Carries comfortably all day, from the first stile to the summit cairn.",
    "single": "Simple, dependable kit for a hot brew anywhere.",
    "colour": "Small kit that makes a big difference when conditions change.",
}


def money(lo, hi):
    """Price in pence, ending in 00 or 50 like a retailer."""
    return rng.randint(lo, hi) * 100 - rng.choice([1, 1, 1, 0])


def stock():
    r = rng.random()
    if r < 0.08:
        return 0
    if r < 0.2:
        return rng.randint(1, 3)
    return rng.randint(4, 40)


def variants_for(template, gender, colours):
    out = []
    if template == "apparel":
        for c in colours:
            for s in APPAREL:
                out.append({"colour": c, "size": s})
    elif template == "boots":
        sizes = BOOTS_W if gender == "Women's" else BOOTS_M
        for c in colours:
            for s in sizes:
                out.append({"colour": c, "size": f"UK {s}"})
    elif template == "sleeping":
        for s in ["Regular", "Long"]:
            out.append({"colour": colours[0], "size": s})
    elif template == "pack":
        for c in colours:
            for s in ["S/M", "M/L"]:
                out.append({"colour": c, "size": s})
    elif template == "colour":
        for c in colours:
            out.append({"colour": c, "size": "One size"})
    else:  # tent, single
        out.append({"colour": colours[0], "size": "One size"})
    return out


def build_products():
    """Return the product list. Call once: it consumes the seeded RNG."""
    products = []
    used = set()
    pid = 1
    for slug_c, cat_name, shape, count, (lo, hi), template in CATEGORIES:
        for i in range(count):
            brand = rng.choice(BRANDS)
            model = rng.choice(MODELS)
            while (brand, model, slug_c) in used:
                model = rng.choice(MODELS)
            used.add((brand, model, slug_c))
            tname = rng.choice(TYPE_NAME[slug_c])
            gender = None
            if template in ("apparel", "boots"):
                gender = rng.choice(["Men's", "Women's"])
            name = f"{brand} {model} {tname}"
            if gender:
                name = f"{brand} {model} {gender} {tname}"
            n_col = {"apparel": rng.randint(2, 4), "boots": rng.randint(1, 2),
                     "pack": rng.randint(1, 3), "colour": rng.randint(1, 3)}.get(template, 1)
            colours = rng.sample(list(COLOURS), n_col)
            price = money(lo, hi)
            was = None
            if rng.random() < 0.22:
                was = price
                price = int(price * rng.choice([0.7, 0.75, 0.8, 0.85])) // 100 * 100 + 99
            vs = variants_for(template, gender, colours)
            sku_base = f"KX{pid:04d}"
            variants = []
            for j, v in enumerate(vs):
                variants.append({
                    "sku": f"{sku_base}-{j + 1:02d}",
                    "colour": v["colour"],
                    "hex": COLOURS[v["colour"]],
                    "size": v["size"],
                    "stock": stock(),
                })
            specs = {}
            if template == "apparel":
                specs["Weight"] = f"{rng.randint(240, 620)} g"
                if slug_c == "waterproof-jackets":
                    specs["Hydrostatic head"] = f"{rng.choice([15000, 20000, 28000])} mm"
                if slug_c == "insulated-jackets":
                    specs["Fill"] = rng.choice(["700 fill-power down", "800 fill-power down", "Synthetic, 100 g/m²"])
            elif template == "boots":
                specs["Weight (pair)"] = f"{rng.randint(780, 1500)} g"
                specs["Upper"] = rng.choice(["Suede and mesh", "Full-grain leather", "Recycled synthetic"])
            elif template == "tent":
                specs["Weight"] = f"{rng.uniform(1.3, 4.8):.1f} kg"
                specs["Flysheet"] = f"{rng.choice([3000, 4000, 5000])} mm HH"
            elif template == "sleeping":
                specs["Comfort rating"] = f"{rng.choice([-5, -2, 0, 2, 5, 8])} °C"
                specs["Weight"] = f"{rng.randint(650, 1800)} g"
            elif template == "pack":
                specs["Weight"] = f"{rng.uniform(0.6, 2.4):.1f} kg"
            products.append({
                "id": pid,
                "slug": f"{brand}-{model}-{tname}".lower().replace(" ", "-").replace("'", ""),
                "name": name,
                "brand": brand,
                "category": slug_c,
                "gender": gender,
                "shape": shape,
                "price": price,
                "was": was,
                "rating": round(rng.uniform(3.6, 4.9), 1),
                "reviews": rng.randint(3, 240),
                "tagline": TAGLINES[template],
                "features": rng.sample(FEATURES[template], 4),
                "specs": specs,
                "isNew": rng.random() < 0.12,
                "variants": variants,
            })
            pid += 1
    return products
