from backend.library.enrich import parse_enrichment, Enrichment

def test_parse_enrichment_extracts_structured_entity():
    raw_json = '''{
        "category": "movie",
        "summary": "A horror-comedy film where a creature preys on people who show anxiety.",
        "tags": ["cinema", "comedy"],
        "entity": {
            "title": "Remain Calm",
            "subtitle": "Jake Lewis · Horror Comedy",
            "rating": "10.0/10 TMDB",
            "synopsis": "A creature forces victims to smile to survive.",
            "actions": [
                {"label": "Watch trailer", "url": "https://youtube.com/watch?v=123", "kind": "trailer"},
                {"label": "Open details", "url": "https://themoviedb.org/movie/456", "kind": "details"}
            ],
            "attributes": {
                "Genre": "Horror Comedy",
                "Rating": "10.0/10 TMDB",
                "Cast": "Pauly Shore, Doug Jones",
                "Creator": "Jake Lewis",
                "Runtime": "13 min",
                "Released": "13 Oct 2026"
            }
        },
        "resources": []
    }'''
    res = parse_enrichment(raw_json)
    assert res is not None
    assert hasattr(res, "entity")
    assert res.entity is not None
    assert res.entity["title"] == "Remain Calm"
    assert res.entity["subtitle"] == "Jake Lewis · Horror Comedy"
    assert res.entity["attributes"]["Cast"] == "Pauly Shore, Doug Jones"
    assert len(res.entity["actions"]) == 2


def test_single_product_consolidates_store_links_without_duplicate_resources():
    raw_json = '''{
        "category": "tool",
        "summary": "Review of Sony WH-1000XM4 wireless noise-canceling headphones.",
        "tags": ["hardware"],
        "entity": {
            "title": "Sony WH-1000XM4",
            "subtitle": "Wireless ANC Headphones",
            "actions": [
                {"label": "Amazon", "url": "https://www.amazon.com/dp/B0863TXGM3?tag=foo", "kind": "store"}
            ],
            "attributes": {
                "Price": "$278",
                "Brand": "Sony"
            }
        },
        "resources": [
            {"type": "product", "name": "Sony WH-1000XM4", "detail": "Amazon listing", "url": "https://amazon.com/dp/B0863TXGM3/"},
            {"type": "product", "name": "Sony WH-1000XM4 (Best Buy)", "detail": "Best Buy listing", "url": "https://www.bestbuy.com/site/sony-wh-1000xm4/6408356.p?ref=123"},
            {"type": "link", "name": "amazon.com", "detail": "Link from content", "url": "https://www.amazon.com/dp/B0863TXGM3?utm_source=ig"}
        ]
    }'''
    res = parse_enrichment(
        raw_json,
        source_text="Check out Sony WH-1000XM4 on Amazon https://www.amazon.com/dp/B0863TXGM3?tag=foo and Best Buy https://www.bestbuy.com/site/sony-wh-1000xm4/6408356.p",
    )
    assert res is not None
    assert res.entity is not None
    assert res.entity["title"] == "Sony WH-1000XM4"

    action_urls = [a["url"] for a in res.entity["actions"]]
    assert len(action_urls) == 2
    assert any("amazon.com/dp/B0863TXGM3" in u for u in action_urls)
    assert any("bestbuy.com/site/sony-wh-1000xm4/6408356.p" in u for u in action_urls)

    product_resources = [r for r in res.resources if r.get("type") == "product"]
    assert len(product_resources) == 1
    assert product_resources[0]["name"] == "Sony WH-1000XM4"

    from backend.library.enrich import canonical_url_key
    res_keys = [canonical_url_key(r["url"]) for r in res.resources if r.get("url")]
    assert len(res_keys) == len(set(res_keys))


def test_dedupe_resources_registers_upgraded_key_and_canonicalizes_product_aliases():
    from backend.library.enrich import dedupe_resources

    amazon_url = "https://www.amazon.com/dp/B0863TXGM3?tag=foo"
    bestbuy_url = "https://www.bestbuy.com/site/sony-wh-1000xm4/6408356.p"
    gear_url = "https://www.bhphotovideo.com/c/product/12345"

    resources = [
        {"type": "link", "name": "amazon.com", "url": amazon_url},
        {"type": "hardware", "name": "Sony WH-1000XM4", "url": amazon_url, "detail": "Amazon"},
        {"type": "product", "name": "Sony WH-1000XM4 (Best Buy)", "url": bestbuy_url},
        {"type": "gadget", "name": "Sony WH-1000XM4", "url": gear_url},
    ]

    deduped = dedupe_resources(resources)
    assert len(deduped) == 1
    assert deduped[0]["type"] == "hardware"
    assert deduped[0]["name"] == "Sony WH-1000XM4"
    assert deduped[0]["detail"] == "Amazon"

