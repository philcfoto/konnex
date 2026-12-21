# seed

Generates the whole Konnex dataset, deterministically, from fixed seeds.
Same code, same output, byte for byte.

```bash
pip install -r seed/requirements.txt
python seed/generate.py          # seed/out/seed.sql + summary.json
python seed/generate.py --csv    # also one CSV per table in seed/out/csv/
```

Or rebuild a database end to end (migrations, seed, checks):

```bash
DATABASE_URL=postgres://postgres@localhost:5432/konnex scripts/db-reset.sh
```

The wider range is a second, separate step. `seed/grow.py` writes
`seed/out/grow.sql`, which takes a loaded database from 100 to 5,000 products
(44,820 SKUs, 40 invented brands, 76 categories, `konnex_seed/range.py`). It
only adds rows, so orders, customers and admin edits are kept, and a second
run changes nothing.

```bash
DATABASE_URL=... scripts/db-grow.sh                    # local
scripts/aws-grow.sh demo https://konnex.co.uk          # AWS, after the storefront is live
```

What the base seed makes ("today" is fixed at 19 December 2026):

- **Catalogue**: the same 100 products and 836 SKUs as the demo shop
  (`konnex_seed/catalogue.py`, seed 42), 8 fictional brands, 11 categories
  under 6 parents, dated prices with a Black Friday markdown.
- **Customers**: 2,500 with UK towns and postcode areas, sign-ups from June
  2024, email and SMS consent histories (including unsubscribes and STOPs),
  sizes that drive which variants they buy.
- **Orders**: 2 years (2025 and 2026) across web, eBay, TikTok Shop and the
  partner API, with seasonal peaks, welcome codes, delivery rules, payments,
  shipments, returns (more for wrong sizes), marketplace fees and commission.
- **Marketing**: 21 email and SMS campaigns sent only to customers who had
  consent at the time, with opens, clicks and orders attributed to clicks.
- **Behaviour**: about 165,000 GA4-style product events (list views, item
  views, basket adds, checkouts, purchases), every purchase tied to its order.
- **CRM**: RFM metrics and segments computed in SQL after loading.

Safety: emails are all `@example.com`; phones are only Ofcom's drama range
07700 900000 to 900999; brands, products and people are invented. Output in
`seed/out/` is git-ignored.
