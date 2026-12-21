"""Fast checks on the wider range that need no database."""
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SEED = os.path.dirname(HERE)
sys.path.insert(0, SEED)


def grow(out):
    subprocess.run([sys.executable, os.path.join(SEED, "grow.py"), "--out", str(out)], check=True, capture_output=True)
    with open(os.path.join(out, "grow.sql")) as f:
        return f.read()


def rows(sql, table):
    block = re.search(rf"^COPY {table} \((.*?)\) FROM stdin;\n(.*?)^\\\.$", sql, re.M | re.S)
    cols = block[1].split(", ")
    return [dict(zip(cols, line.split("\t"))) for line in block[2].splitlines()]


def test_same_output_each_time_and_only_adds(tmp_path):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    sql = grow(tmp_path / "a")
    assert sql == grow(tmp_path / "b")
    assert not re.search(r"\b(TRUNCATE|DELETE FROM|DROP TABLE)\b", sql)
    # The category tree is the only existing data it may change.
    assert re.findall(r"^UPDATE (\w+)", sql, re.M) == ["category"]


def test_range_is_complete_and_clear_of_the_original_products(tmp_path):
    from konnex_seed import catalogue
    sql = grow(tmp_path)
    products, variants = rows(sql, "g_product"), rows(sql, "g_variant")
    assert [int(p["id"]) for p in products] == list(range(101, 5001))
    slugs = {p["slug"] for p in products}
    assert len(slugs) == 4900
    skus = {v["sku"] for v in variants}
    assert len(skus) == len(variants) == 43984
    original = catalogue.build_products()
    assert not skus & {v["sku"] for p in original for v in p["variants"]}
    assert {v["product_id"] for v in variants} == {p["id"] for p in products}
    for p in products:
        assert int(p["price"]) > 0
        assert p["was"] == "\\N" or int(p["was"]) > int(p["price"])
