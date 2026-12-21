"""Static reference data for the seed: places, campaigns, partners, notes.

Everything here is fictional. Postcodes use real outward areas so the data
looks British, with random inward codes; they are not real addresses.
"""
from datetime import datetime, timezone

UTC = timezone.utc

# Fixed "today" so every run produces identical data.
AS_OF = datetime(2026, 12, 19, tzinfo=UTC)
HISTORY_START = datetime(2025, 1, 1, tzinfo=UTC)
SIGNUP_START = datetime(2024, 6, 1, tzinfo=UTC)

# (town, county, postcode area, weight). Weighted towards the north and
# the hills, where outdoor shoppers cluster.
TOWNS = [
    ("Kendal", "Cumbria", "LA9", 3), ("Keswick", "Cumbria", "CA12", 2), ("Penrith", "Cumbria", "CA11", 2),
    ("Carlisle", "Cumbria", "CA1", 2), ("Lancaster", "Lancashire", "LA1", 2), ("Preston", "Lancashire", "PR1", 2),
    ("Manchester", "Greater Manchester", "M14", 5), ("Stockport", "Greater Manchester", "SK4", 3),
    ("Sheffield", "South Yorkshire", "S11", 5), ("Leeds", "West Yorkshire", "LS6", 5), ("Harrogate", "North Yorkshire", "HG1", 2),
    ("York", "North Yorkshire", "YO10", 3), ("Skipton", "North Yorkshire", "BD23", 2), ("Newcastle upon Tyne", "Tyne and Wear", "NE2", 4),
    ("Durham", "County Durham", "DH1", 2), ("Buxton", "Derbyshire", "SK17", 2), ("Matlock", "Derbyshire", "DE4", 1),
    ("Derby", "Derbyshire", "DE22", 2), ("Nottingham", "Nottinghamshire", "NG7", 3), ("Birmingham", "West Midlands", "B13", 5),
    ("Bristol", "Bristol", "BS6", 5), ("Bath", "Somerset", "BA1", 2), ("Exeter", "Devon", "EX4", 2), ("Plymouth", "Devon", "PL4", 2),
    ("Cardiff", "South Glamorgan", "CF24", 4), ("Swansea", "West Glamorgan", "SA1", 2), ("Betws-y-Coed", "Conwy", "LL24", 1),
    ("Bangor", "Gwynedd", "LL57", 1), ("London", "Greater London", "SW11", 8), ("London", "Greater London", "N16", 6),
    ("London", "Greater London", "SE22", 5), ("Brighton", "East Sussex", "BN1", 3), ("Guildford", "Surrey", "GU1", 2),
    ("Reading", "Berkshire", "RG1", 2), ("Oxford", "Oxfordshire", "OX4", 3), ("Cambridge", "Cambridgeshire", "CB1", 3),
    ("Norwich", "Norfolk", "NR2", 2), ("Edinburgh", "City of Edinburgh", "EH9", 5), ("Glasgow", "Glasgow City", "G12", 5),
    ("Aviemore", "Highland", "PH22", 1), ("Fort William", "Highland", "PH33", 1), ("Inverness", "Highland", "IV2", 2),
    ("Aberdeen", "Aberdeenshire", "AB10", 2), ("Perth", "Perth and Kinross", "PH1", 1), ("Belfast", "County Antrim", "BT9", 3),
]

INWARD_LETTERS = "ABDEFGHJLNPQRSTUWXYZ"

# Month weights (Jan..Dec) per category slug: spring hiking, summer camping,
# winter ski, Black Friday and Christmas peaks.
SEASON = {
    "waterproof-jackets": [6, 6, 8, 9, 8, 6, 5, 6, 8, 10, 12, 12],
    "insulated-jackets":  [9, 6, 4, 2, 1, 1, 1, 1, 3, 8, 14, 16],
    "fleeces":            [7, 6, 6, 6, 5, 4, 4, 4, 6, 9, 11, 12],
    "walking-boots":      [5, 6, 10, 12, 11, 8, 7, 8, 10, 9, 8, 7],
    "trail-shoes":        [4, 5, 8, 11, 12, 11, 10, 9, 8, 6, 6, 5],
    "tents":              [1, 2, 5, 9, 12, 14, 14, 11, 5, 2, 3, 3],
    "sleeping-bags":      [2, 2, 4, 8, 11, 12, 12, 10, 5, 3, 4, 4],
    "backpacks":          [5, 5, 8, 10, 11, 10, 10, 9, 8, 6, 8, 9],
    "camp-kitchen":       [2, 3, 5, 8, 11, 12, 12, 10, 6, 3, 6, 8],
    "head-torches":       [6, 4, 3, 3, 3, 2, 2, 3, 6, 10, 12, 12],
    "snow":               [16, 12, 6, 1, 0, 0, 0, 0, 1, 4, 10, 16],
}
# Overall order volume by month (more orders in spring and Nov/Dec).
MONTH_VOLUME = [7, 6, 8, 9, 9, 8, 8, 8, 8, 8, 12, 11]

PARENT_CATEGORIES = [
    ("clothing", "Clothing", ["waterproof-jackets", "insulated-jackets", "fleeces"]),
    ("footwear", "Footwear", ["walking-boots", "trail-shoes"]),
    ("camping", "Camping", ["tents", "sleeping-bags", "camp-kitchen"]),
    ("packs", "Rucksacks and bags", ["backpacks"]),
    ("accessories", "Accessories", ["head-torches"]),
    ("ski-snow", "Ski and snow", ["snow"]),
]

PARENT_SHAPE = {"clothing": "jacket", "footwear": "boot", "camping": "tent", "packs": "backpack", "accessories": "torch", "ski-snow": "goggles"}

# (code, name, kind, channel, date)
CAMPAIGNS = [
    ("NL-2025-01", "January layers newsletter", "newsletter", "email", "2025-01-14"),
    ("PR-2025-03", "Spring hiking event: boots and waterproofs", "promotion", "email", "2025-03-20"),
    ("NL-2025-04", "Easter in the hills newsletter", "newsletter", "email", "2025-04-10"),
    ("PR-2025-05", "Camping season starts", "promotion", "email", "2025-05-08"),
    ("NL-2025-06", "Summer trails newsletter", "newsletter", "email", "2025-06-12"),
    ("SMS-2025-07", "Summer sale text", "promotion", "sms", "2025-07-03"),
    ("NL-2025-09", "Autumn kit check newsletter", "newsletter", "email", "2025-09-11"),
    ("PR-2025-10", "Head torch week", "promotion", "email", "2025-10-23"),
    ("PR-2025-11", "Black Friday 2025", "promotion", "email", "2025-11-27"),
    ("SMS-2025-11", "Black Friday 2025 text", "promotion", "sms", "2025-11-28"),
    ("NL-2025-12", "Christmas gift guide", "newsletter", "email", "2025-12-04"),
    ("WB-2026-01", "We miss you: 15% off", "win_back", "email", "2026-01-20"),
    ("PR-2026-02", "Ski week deals", "promotion", "email", "2026-02-05"),
    ("PR-2026-03", "Spring hiking event 2026", "promotion", "email", "2026-03-19"),
    ("NL-2026-05", "Wild camping guide newsletter", "newsletter", "email", "2026-05-07"),
    ("SMS-2026-06", "Summer sale text 2026", "promotion", "sms", "2026-06-25"),
    ("NL-2026-08", "Late summer newsletter", "newsletter", "email", "2026-08-13"),
    ("WB-2026-09", "Come back to the hills: 15% off", "win_back", "email", "2026-09-17"),
    ("PR-2026-11", "Black Friday 2026", "promotion", "email", "2026-11-26"),
    ("SMS-2026-11", "Black Friday 2026 text", "promotion", "sms", "2026-11-27"),
    ("NL-2026-12", "Christmas gift guide 2026", "newsletter", "email", "2026-12-03"),
]

# (name, kind, commission basis points)
PARTNERS = [
    ("Trail Notes Journal", "affiliate", 600),
    ("Northern Fell Runners Club", "club", 300),
    ("Lakeside Hire and Guide Co", "retailer", 800),
]

CHANNELS = [
    # code, name, takes_orders, commission_bp, buffer
    ("web", "Konnex website", True, 0, 0),
    ("ebay", "eBay UK", True, 1290, 2),
    ("tiktok_shop", "TikTok Shop", True, 900, 2),
    ("meta_catalogue", "Instagram and Facebook (catalogue)", False, 0, 0),
    ("partner_api", "Partner API", True, 0, 1),
]

CARRIERS = [("Royal Mail", 45), ("DPD", 30), ("Evri", 25)]

CRM_AGENTS = ["Priya (Service)", "Tom (Service)", "Aisha (Sales)", "Callum (Service)"]
CRM_NOTES = [
    "Asked whether the boots can be resoled. Sent the repair partner details.",
    "Delivery arrived with a damaged box; product fine. Offered 10% goodwill code.",
    "Wanted advice on a 3-season sleeping bag for the Cairngorms in October.",
    "Requested size exchange on a jacket; exchange approved.",
    "Club leader asking about group discounts for a DofE expedition.",
    "Called about waterproofing care for a 3L jacket. Sent the care guide.",
    "Courier marked as delivered but not received. Opened carrier claim.",
    "Asked to be told when the tent is back in stock.",
    "Changed delivery address after dispatch; contacted carrier.",
    "Positive feedback on the fitting advice for walking boots.",
]

RETURN_REASONS = [("too_small", 30), ("too_big", 25), ("changed_mind", 25), ("not_as_described", 12), ("faulty", 8)]
