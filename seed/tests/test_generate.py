"""Fast checks on the generator that need no database."""
import hashlib
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SEED = os.path.dirname(HERE)
sys.path.insert(0, SEED)


def run(out):
    subprocess.run([sys.executable, os.path.join(SEED, "generate.py"), "--out", str(out)],
                   check=True, capture_output=True)
    with open(os.path.join(out, "seed.sql"), "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    with open(os.path.join(out, "summary.json")) as f:
        return digest, json.load(f)


def test_output_is_deterministic(tmp_path):
    a, summary = run(tmp_path / "a")
    b, _ = run(tmp_path / "b")
    assert a == b
    rows = summary["rows"]
    assert rows["product"] == 100
    assert rows["variant"] == 836
    assert rows["customer"] == 2500
    assert rows["orders"] > 3000
    assert summary["orders_attributed_to_campaigns"] > 100


def test_catalogue_matches_blueprint_shop():
    from konnex_seed import catalogue
    products = catalogue.build_products()
    assert len(products) == 100
    assert sum(len(p["variants"]) for p in products) == 836
    assert len({v["sku"] for p in products for v in p["variants"]}) == 836


def test_no_real_contact_details(tmp_path):
    run(tmp_path)
    sql = (tmp_path / "seed.sql").read_text(encoding="utf-8")
    start = sql.index("COPY customer ")
    block = sql[start:sql.index("\\.", start)]
    for line in block.splitlines()[1:]:
        cols = line.split("\t")
        assert cols[3].endswith("@example.com"), cols[3]
        if cols[6] != "\\N":
            assert cols[6].startswith("+447700900"), cols[6]
