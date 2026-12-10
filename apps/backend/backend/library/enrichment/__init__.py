"""Enrichment, grounding, summaries, overview blocks, and link resolution."""

from backend.library.enrichment.card_description import build_card_description
from backend.library.enrichment.grounding import (
    filter_grounded_entities,
    find_grounding_evidence,
    is_grounded,
)
from backend.library.enrichment.links_resolver import (
    detect_url_kind,
    favicon_for_url,
    resolve_links_and_entities,
    resolve_named_entity,
)
from backend.library.enrichment.overview_block import (
    build_overview_block,
    detect_overview_block_type,
    render_overview_block_markdown,
)
from backend.library.enrichment.summarizer import LibrarySummarizer
from backend.library.enrichment.wayback import WaybackClient, should_trigger_wayback_fallback
from backend.library.enrichment.web_research import clean_search_subject, gather_web_research

__all__ = [
    "build_card_description",
    "filter_grounded_entities",
    "find_grounding_evidence",
    "is_grounded",
    "detect_url_kind",
    "favicon_for_url",
    "resolve_links_and_entities",
    "resolve_named_entity",
    "build_overview_block",
    "detect_overview_block_type",
    "render_overview_block_markdown",
    "LibrarySummarizer",
    "WaybackClient",
    "should_trigger_wayback_fallback",
    "clean_search_subject",
    "gather_web_research",
]

