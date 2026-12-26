"""Reading the sites that refuse anonymous readers, and rendering the ones that stall.

Every test names the mutation that makes it fail.

No reader CLI is run here, and none needs to be installed for this to pass --
`test_convert.py` set that precedent explicitly ("The engines are not run
here"). What is worth locking down is the routing, the order the checks happen
in, the fact that credentials never reach a command line, and the sentence a
missing reader produces.
"""

from __future__ import annotations

import pytest

from backend.config import allow_source, load_social, save_social
from backend.web import social
from backend.web.jina import _split, fetch_rendered
from backend.web.social import READERS, SocialError, install_line, read, reader_for, search

ALL = tuple(reader.source for reader in READERS)


@pytest.fixture
def ready(monkeypatch):
    """Both readers installed and signed in, so the tests past the gate can run."""
    monkeypatch.setattr(social.shutil, "which", lambda name: f"/usr/bin/{name}")
    monkeypatch.setattr(social, "_credentials", lambda reader: {"TWITTER_AUTH_TOKEN": "t"})
    return True


# ------------------------------------------------------------------ routing


@pytest.mark.parametrize(
    ("url", "source"),
    [
        ("https://www.reddit.com/r/webdev/comments/143acrg/x/", "reddit"),
        ("https://old.reddit.com/r/webdev/comments/143acrg/x/", "reddit"),
        ("https://redd.it/143acrg", "reddit"),
        ("https://x.com/someone/status/123", "x"),
        ("https://twitter.com/someone/status/123", "x"),
    ],
)
def test_each_host_routes_to_the_reader_that_owns_it(url, source):
    """Routing by host, not by a list of URL shapes: a site changes its paths far
    more often than it changes its domain.

    Mutation check: match on the full hostname without the subdomain rule.
    """
    assert reader_for(url).source == source


def test_an_ordinary_page_has_no_reader():
    """The absence is what tells `fetch_url` this is still its job.

    Mutation check: return the first reader when nothing matches.
    """
    assert reader_for("https://example.com/an-article") is None


def test_a_lookalike_domain_does_not_match():
    """`notreddit.com` ends with the same letters and is not Reddit. Sending a
    session there is the failure this prevents.

    Mutation check: use `host.endswith(h)` without the leading dot.
    """
    assert reader_for("https://notreddit.com/r/x/comments/1/y/") is None


def test_the_post_id_comes_out_of_a_permalink():
    """`rdt read` wants an id; a permalink is what anybody actually has.

    Mutation check: take the last path segment instead of the one after
    'comments'.
    """
    assert social._post_id("https://www.reddit.com/r/webdev/comments/143acrg/slug/") == "143acrg"
    assert social._post_id("https://www.reddit.com/r/webdev/") is None


# -------------------------------------------------------------- permission


async def test_a_site_must_be_allowed_before_it_is_read(db, ready):
    """These readers carry a real session, so "read this subreddit" and "browse
    anywhere as me" are different permissions and only the user separates them.

    Mutation check: drop the `_require_allowed` call.
    """
    with pytest.raises(SocialError) as raised:
        await read(
            "https://www.reddit.com/r/webdev/comments/143acrg/x/", workspace="/tmp", allowed=()
        )
    assert "not on the allowed list" in str(raised.value)
    assert "amethyst social allow reddit" in str(raised.value)


async def test_allowing_one_site_does_not_allow_the_other(db, ready):
    """Mutation check: treat a non-empty allowlist as "everything"."""
    allow_source("reddit")
    assert load_social().allow == ("reddit",)
    with pytest.raises(SocialError) as raised:
        await search("x", "rust", limit=3, workspace="/tmp", allowed=load_social().allow)
    assert "not on the allowed list" in str(raised.value)


async def test_a_link_that_is_not_a_post_is_named_before_a_missing_reader(db, monkeypatch):
    """Asked in this order deliberately. Telling somebody to install rdt-cli when
    they handed over a subreddit rather than a post is a true sentence about the
    wrong thing -- `convert.py` rejected that ordering for the same reason.

    Mutation check: run the `missing` check before the post-id check.
    """
    monkeypatch.setattr(social.shutil, "which", lambda _: None)
    with pytest.raises(SocialError) as raised:
        await read("https://www.reddit.com/r/webdev/", workspace="/tmp", allowed=("reddit",))
    assert "not a post" in str(raised.value)
    assert "install" not in str(raised.value).lower()


# ------------------------------------------------------------ named failures


def test_a_missing_reader_names_an_installer_this_machine_has(monkeypatch):
    """"Install it with pipx" on a machine with uv and no pipx is one more thing
    to work out. The sentence names what is here.

    Mutation check: hard-code pipx.
    """
    monkeypatch.setattr(
        social.shutil, "which", lambda name: "/usr/bin/uv" if name == "uv" else None
    )
    assert install_line(READERS[0]).startswith("uv tool install")

    monkeypatch.setattr(
        social.shutil, "which", lambda name: "/usr/bin/pipx" if name == "pipx" else None
    )
    assert install_line(READERS[0]).startswith("pipx install")


def test_installed_but_signed_out_says_something_different(monkeypatch):
    """"Not installed" and "installed but signed out" need different actions, so
    they are different sentences.

    Mutation check: return the install sentence for both.
    """
    monkeypatch.setattr(social.shutil, "which", lambda name: f"/usr/bin/{name}")
    monkeypatch.setattr(social, "_credentials", lambda reader: {})
    x = next(r for r in READERS if r.source == "x")
    message = social.missing(x)
    assert "no signed-in session" in message
    assert "not installed" not in message


async def test_an_unreadable_host_points_at_the_tool_that_does_read_it(db, ready):
    """Mutation check: refuse without naming fetch_url."""
    with pytest.raises(SocialError) as raised:
        await read("https://example.com/a", workspace="/tmp", allowed=ALL)
    assert "fetch_url" in str(raised.value)


# ------------------------------------------------------------- credentials


async def test_credentials_never_reach_the_command_line(db, monkeypatch, ready):
    """`/proc` is world-readable: every process on this machine can read another's
    argv. A token there is a token given away.

    Mutation check: pass the token as an argument in the Reader's argv template.
    """
    seen = {}

    async def fake_exec(*argv, **kwargs):
        seen["argv"] = argv
        seen["env"] = kwargs.get("env") or {}
        raise OSError("not really running anything")

    monkeypatch.setattr(social.asyncio, "create_subprocess_exec", fake_exec)
    allow_source("x")
    with pytest.raises(SocialError):
        await search("x", "rust", limit=3, workspace="/tmp", allowed=("x",))

    joined = " ".join(seen["argv"])
    assert "TWITTER_AUTH_TOKEN" not in joined
    assert "t" == seen["env"]["TWITTER_AUTH_TOKEN"], "the token must reach the env instead"


async def test_a_query_with_a_quote_in_it_stays_one_argument(db, monkeypatch, ready):
    """The query is user text arriving from a model. Joined by shlex exactly once,
    so a search for `"; rm -rf ~` is a search.

    Mutation check: build the command by f-string instead of shlex.join.
    """
    seen = {}

    async def fake_exec(*argv, **kwargs):
        seen["argv"] = argv
        raise OSError("stop here")

    monkeypatch.setattr(social.asyncio, "create_subprocess_exec", fake_exec)
    with pytest.raises(SocialError):
        await search("x", '"; rm -rf ~', limit=3, workspace="/tmp", allowed=("x",))
    joined = " ".join(seen["argv"])
    assert "rm -rf ~" not in joined or "'" in joined, joined


# ----------------------------------------------------------------- renderer


def test_the_renderers_preamble_is_split_from_its_markdown():
    """Jina puts `Title:` and `URL Source:` above the content. Filing those as the
    article's first paragraph is how a summary starts "Title: ...".

    Mutation check: return the whole payload as the body.
    """
    meta, body = _split(
        "Title: A page\nURL Source: https://example.com/\nMarkdown Content:\nThe actual words.\n"
    )
    assert meta["title"] == "A page"
    assert body == "The actual words."


async def test_a_blocked_page_is_not_filed_as_the_article(monkeypatch):
    """The renderer answers 200 and puts the failure in the body. Reading only the
    status code files "You've been blocked by network security" as the page --
    measured against Reddit on 2026-09-05, which does exactly this.

    Mutation check: return the body whenever the status is 200.
    """

    class Response:
        status_code = 200
        text = (
            "Title: \nURL Source: https://www.reddit.com/r/webdev/\n"
            "Warning: Target URL returned error 403: Forbidden\n"
            "Markdown Content:\nYou've been blocked by network security.\n"
        )

    class Client:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, *_, **__):
            return Response()

    monkeypatch.setattr("backend.web.jina.httpx.AsyncClient", lambda **_: Client())
    assert await fetch_rendered("https://www.reddit.com/r/webdev/") is None


async def test_the_renderer_is_a_setting_the_user_can_switch_off(db):
    """It is a third party: the URL, and the fact this machine read it, leaves
    here. That has to be visible and reversible.

    Mutation check: ignore the setting.
    """
    assert load_social().reader_fallback is True
    assert save_social({"reader_fallback": False}).reader_fallback is False
    assert load_social().reader_fallback is False


# -------------------------------------------- X / Reddit link expansion + URLs


async def test_x_oembed_expands_entities_urls_and_quote(monkeypatch):
    """Syndication/fxtwitter t.co links and quoted tweets expand into text and external_links."""
    from backend.web.reader import x_oembed

    payload = {
        "text": "Check cats https://t.co/abc",
        "user": {"name": "Alice", "screen_name": "alice"},
        "entities": {
            "urls": [
                {
                    "url": "https://t.co/abc",
                    "expanded_url": "https://http.cats",
                    "display_url": "http.cats",
                },
                {
                    "url": "https://t.co/self",
                    "expanded_url": "https://x.com/alice/status/999",
                    "display_url": "x.com/alice/status/999",
                },
            ]
        },
        "quoted_tweet": {
            "text": "Quoted tip https://t.co/q1",
            "user": {"name": "Bob", "screen_name": "bob"},
            "entities": {
                "urls": [
                    {
                        "url": "https://t.co/q1",
                        "expanded_url": "https://https.cats/404",
                        "display_url": "https.cats/404",
                    }
                ]
            },
        },
    }

    class FakeResp:
        def __init__(self, status_code, data):
            self.status_code = status_code
            self._data = data

        def json(self):
            return self._data

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, url, **_):
            if "cdn.syndication.twimg.com" in url:
                return FakeResp(200, payload)
            return FakeResp(404, {})

    monkeypatch.setattr("backend.web.reader.httpx.AsyncClient", lambda **_: FakeClient())

    res = await x_oembed("https://x.com/alice/status/1234567890")
    assert res is not None
    assert "https://http.cats" in res["text"]
    assert "https://t.co/abc" not in res["text"]
    assert "https://https.cats/404" in res["text"]
    assert "Quoted tip" in res["text"]
    ext_urls = [item["url"] for item in res["external_links"]]
    assert "https://http.cats" in ext_urls
    assert "https://https.cats/404" in ext_urls
    assert all("x.com/alice/status/999" not in u for u in ext_urls)


async def test_reddit_post_keeps_dest_url_with_selftext(monkeypatch):
    """Reddit JSON posts with both selftext and url_overridden_by_dest keep both outbound links."""
    from backend.web.reader import reddit_post

    payload = [
        {
            "data": {
                "children": [
                    {
                        "data": {
                            "title": "Cool resources",
                            "author": "alice",
                            "subreddit": "webdev",
                            "selftext": "See [docs](https://http.cats/200)",
                            "url_overridden_by_dest": "https://sony.com/wh1000xm4",
                        }
                    }
                ]
            }
        }
    ]

    class FakeResp:
        def __init__(self, status_code, data):
            self.status_code = status_code
            self._data = data

        def json(self):
            return self._data

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, url, **_):
            if ".json" in url:
                return FakeResp(200, payload)
            return FakeResp(404, {})

    monkeypatch.setattr("backend.web.reader.httpx.AsyncClient", lambda **_: FakeClient())

    res = await reddit_post("https://www.reddit.com/r/webdev/comments/abc123/cool_resources/")
    assert res is not None
    ext_urls = [item["url"] for item in res["external_links"]]
    assert "https://http.cats/200" in ext_urls
    assert "https://sony.com/wh1000xm4" in ext_urls
    assert "https://sony.com/wh1000xm4" in res["text"]


def test_extract_urls_captures_schemeless_custom_tld_and_ignores_files():
    """extract_urls harvests schemeless custom-TLD domains while rejecting files, versions, and emails."""
    from backend.library.enrich import extract_urls

    assert extract_urls(
        "Try http.cats or https.cats/404 not photo.jpg or main.py or v2.1.0 or v2.1.io or 127.0.0.1 or user@http.cats or alice.smith@foo.bar"
    ) == ["https://http.cats", "https://https.cats/404"]


async def test_x_oembed_fxtwitter_and_vxtwitter_expand_links_and_quotes(monkeypatch):
    """fxtwitter and vxtwitter branches also expand links and quotes into external_links."""
    from backend.web.reader import x_oembed

    class FakeResp:
        def __init__(self, status_code, data):
            self.status_code = status_code
            self._data = data

        def json(self):
            return self._data

    fx_payload = {
        "tweet": {
            "text": "See docs https://t.co/fx1",
            "author": {"name": "Alice", "screen_name": "alice"},
            "raw_text": {
                "facets": [
                    {
                        "type": "url",
                        "original": "https://t.co/fx1",
                        "replacement": "https://http.cats/201",
                        "display": "http.cats/201",
                    }
                ]
            },
            "quote": {
                "text": "Quote link https://https.cats/302",
                "author": {"name": "Bob", "screen_name": "bob"},
            },
        }
    }

    class FxClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, url, **_):
            if "api.fxtwitter.com" in url:
                return FakeResp(200, fx_payload)
            return FakeResp(404, {})

    monkeypatch.setattr("backend.web.reader.httpx.AsyncClient", lambda **_: FxClient())
    fx_res = await x_oembed("https://x.com/alice/status/1234567890")
    assert fx_res is not None
    assert "https://http.cats/201" in fx_res["text"]
    assert "https://https.cats/302" in fx_res["text"]
    assert {l["url"] for l in fx_res["external_links"]} == {
        "https://http.cats/201",
        "https://https.cats/302",
    }

    vx_payload = {
        "text": "VX link https://http.cats/418",
        "user_name": "Alice",
        "user_screen_name": "alice",
        "qrt": {
            "text": "QRT https://https.cats/500",
            "user_screen_name": "bob",
        },
    }

    class VxClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, url, **_):
            if "api.vxtwitter.com" in url:
                return FakeResp(200, vx_payload)
            return FakeResp(404, {})

    monkeypatch.setattr("backend.web.reader.httpx.AsyncClient", lambda **_: VxClient())
    vx_res = await x_oembed("https://x.com/alice/status/1234567890")
    assert vx_res is not None
    assert "Quoted @bob: QRT https://https.cats/500" in vx_res["text"]
    assert {l["url"] for l in vx_res["external_links"]} == {
        "https://http.cats/418",
        "https://https.cats/500",
    }


async def test_capture_x_and_reddit_persists_external_links_into_resources(
    db, amethyst_home, monkeypatch
):
    """capture_url writes external_links from x_oembed/reddit_post into item resources immediately."""
    import json
    from backend.library.service import LibraryService
    from backend.retrieval.indexer import Indexer

    class _FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"

        async def embed(self, texts):
            return [[0.0] * 4 for _ in texts]

    async def fake_x_oembed(url, **_):
        return {
            "title": "@alice: Check cats",
            "author": "Alice (@alice)",
            "site": "x.com",
            "text": "Check cats https://http.cats",
            "thumbnail_url": None,
            "avatar_url": None,
            "video_url": None,
            "slide_urls": [],
            "external_links": [
                {"url": "https://http.cats", "title": "HTTP Cats", "display_url": "http.cats"}
            ],
        }

    async def fake_reddit_post(url, **_):
        return {
            "title": "Cool resources",
            "author": "/u/alice",
            "site": "reddit.com",
            "text": "Subreddit: r/webdev\n\nSee [docs](https://http.cats/200)\n\nLink: https://sony.com/wh1000xm4",
            "thumbnail_url": None,
            "video_url": None,
            "slide_urls": [],
            "subreddit": "webdev",
            "external_links": [
                {"url": "https://http.cats/200", "title": "docs", "display_url": "http.cats/200"},
                {"url": "https://sony.com/wh1000xm4", "title": "sony.com", "display_url": "sony.com/wh1000xm4"},
            ],
        }

    monkeypatch.setattr("backend.library.service.x_oembed", fake_x_oembed)
    monkeypatch.setattr("backend.library.service.reddit_post", fake_reddit_post)

    svc = LibraryService(indexer=Indexer(embedder=_FakeEmbedder()))

    x_cap = await svc.capture_url("https://x.com/alice/status/1234567890")
    x_res = x_cap.item["resources"]
    if isinstance(x_res, str):
        x_res = json.loads(x_res)
    assert any(r.get("type") == "link" and r.get("url") == "https://http.cats" for r in (x_res or []))

    r_cap = await svc.capture_url("https://www.reddit.com/r/webdev/comments/abc123/cool_resources/")
    r_res = r_cap.item["resources"]
    if isinstance(r_res, str):
        r_res = json.loads(r_res)
    r_urls = {r.get("url") for r in (r_res or []) if r.get("type") == "link"}
    assert "https://http.cats/200" in r_urls
    assert "https://sony.com/wh1000xm4" in r_urls


async def test_x_oembed_card_scheme_prefers_binding_card_url_and_fx_empty_entities(monkeypatch):
    """card:// URLs do not shadow binding_values.card_url, and empty entities fall back to facets."""
    from backend.web.reader import x_oembed

    class FakeResp:
        def __init__(self, status_code, data):
            self.status_code = status_code
            self._data = data

        def json(self):
            return self._data

    synd_payload = {
        "text": "Card post",
        "user": {"name": "Alice", "screen_name": "alice"},
        "card": {
            "url": "card://123456789",
            "title": "Card Title",
            "binding_values": {
                "card_url": {"string_value": "https://http.cats/202"},
                "title": {"string_value": "Card Title"},
            },
        },
    }

    class SyndClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, url, **_):
            if "cdn.syndication.twimg.com" in url:
                return FakeResp(200, synd_payload)
            return FakeResp(404, {})

    monkeypatch.setattr("backend.web.reader.httpx.AsyncClient", lambda **_: SyndClient())
    synd_res = await x_oembed("https://x.com/alice/status/1234567890")
    assert synd_res is not None
    assert synd_res["external_links"] == [
        {"url": "https://http.cats/202", "title": "Card Title", "display_url": "http.cats/202"}
    ]

    fx_empty_entities_payload = {
        "tweet": {
            "text": "See https://t.co/fxempty",
            "author": {"name": "Alice", "screen_name": "alice"},
            "entities": {},
            "raw_text": {
                "facets": [
                    {
                        "type": "url",
                        "original": "https://t.co/fxempty",
                        "replacement": "https://https.cats/204",
                        "display": "https.cats/204",
                    }
                ]
            },
        }
    }

    class FxClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, url, **_):
            if "api.fxtwitter.com" in url:
                return FakeResp(200, fx_empty_entities_payload)
            return FakeResp(404, {})

    monkeypatch.setattr("backend.web.reader.httpx.AsyncClient", lambda **_: FxClient())
    fx_res = await x_oembed("https://x.com/alice/status/1234567890")
    assert fx_res is not None
    assert "https://https.cats/204" in fx_res["text"]
    assert fx_res["external_links"] == [
        {"url": "https://https.cats/204", "title": "", "display_url": "https.cats/204"}
    ]


async def test_enrich_preserves_manually_edited_title_even_if_generic(db, amethyst_home, monkeypatch):
    """enrich() must never overwrite a title when extra_data.title_edited is set."""
    import json
    from unittest.mock import AsyncMock, patch
    from backend.library.enrich import Enrichment
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.retrieval.indexer import Indexer

    class _FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"

        async def embed(self, texts):
            return [[0.1, 0.2] for _ in texts]

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=_FakeEmbedder()))
    item_id = store.create(
        kind="post",
        title="Post by someone",
        url="https://example.com/post/abc",
        consumed_on="2026-12-05",
    )
    t_file = amethyst_home / "library" / f"{item_id:06d}-custom.md"
    t_file.parent.mkdir(parents=True, exist_ok=True)
    t_file.write_text("Long enough transcript about coffee brewing and espresso extraction. " * 4)
    store.update(
        item_id,
        text_source="caption",
        text_path=str(t_file),
        extra_data=json.dumps({"title_edited": True}),
    )

    mock_enrichment = Enrichment(
        category="food",
        summary="A guide to espresso extraction.",
        tags=("coffee",),
        entity={"title": "Espresso Guide"},
    )
    with patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)), \
         patch("backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item", new=AsyncMock(return_value={"summary": "A guide to espresso extraction."})):
        await svc.enrich(item_id)

    saved = store.get(item_id)
    assert saved["title"] == "Post by someone"


async def test_x_oembed_fallback_unshortens_tco_links(monkeypatch):
    """oEmbed fallback unshortens t.co links in text and HTML anchors before extracting external_links."""
    import json
    from backend.web.reader import x_oembed

    class FakeResp:
        def __init__(self, status_code, text):
            self.status_code = status_code
            self.text = text

        def json(self):
            return json.loads(self.text)

    oembed_html = (
        '<blockquote class="twitter-tweet"><p lang="en" dir="ltr">'
        'Check out <a href="https://t.co/abc123">https://t.co/abc123</a> '
        'and <a href="https://t.co/def456">http.cats/201</a>'
        '</p>&mdash; Alice (@alice) <a href="https://twitter.com/alice/status/123456">date</a></blockquote>'
    )

    class OEmbedOnlyClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, url, **_):
            if "publish.twitter.com/oembed" in url:
                return FakeResp(200, json.dumps({
                    "html": oembed_html,
                    "author_name": "Alice",
                    "author_url": "https://twitter.com/alice",
                }))
            return FakeResp(404, "{}")

    async def fake_unshorten(u):
        return {
            "https://t.co/abc123": "https://http.cats/418",
            "https://t.co/def456": "https://http.cats/201",
        }.get(u, u)

    monkeypatch.setattr("backend.web.reader.httpx.AsyncClient", lambda **_: OEmbedOnlyClient())
    monkeypatch.setattr("backend.library.enrichment.links_resolver.unshorten_url", fake_unshorten)

    res = await x_oembed("https://x.com/alice/status/123456")
    assert res is not None
    assert "https://http.cats/418" in res["text"]
    assert "https://t.co/abc123" not in res["text"]
    ext_urls = [item["url"] for item in res["external_links"]]
    assert "https://http.cats/418" in ext_urls
    assert "https://http.cats/201" in ext_urls
    assert not any("t.co/" in u for u in ext_urls)
