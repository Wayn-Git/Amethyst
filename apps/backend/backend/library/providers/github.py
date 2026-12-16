"""GitHub Repository Metadata Provider.

Fetches repository stars, descriptions, languages, topics, and latest releases
for open-source developer tools and apps.
Free public API, requires no API key.
"""

from __future__ import annotations

import logging
import re
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

GITHUB_API_BASE = "https://api.github.com"


class GitHubProvider(BaseProvider):
    """GitHub Provider for Open-Source Developer Tools and Software Repositories."""

    name = "github"
    type = "app"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400  # 24 hours

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch repository details by GitHub URL or 'owner/repo' path."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="app", provider=self.name)

        match = re.search(r"github\.com/([a-zA-Z0-9_.-]+)/([a-zA-Z0-9_.-]+)", clean_id)
        if match:
            owner, repo = match.group(1), match.group(2)
        elif "/" in clean_id and " " not in clean_id:
            parts = clean_id.split("/")
            owner, repo = parts[0], parts[1]
        else:
            search_items = await self.search(clean_id, limit=1)
            if search_items and "/" in search_items[0].id:
                owner, repo = search_items[0].id.split("/")[:2]
            else:
                return result

        repo = repo.replace(".git", "")
        repo_url = f"{GITHUB_API_BASE}/repos/{owner}/{repo}"
        resp = await http_client.get(repo_url, provider=self.name, rate_limit=self.rate_limit_per_second)

        if not resp or resp.status_code != 200:
            return result

        data = resp.json() or {}
        full_name = data.get("full_name") or f"{owner}/{repo}"
        description = data.get("description") or ""
        stars = data.get("stargazers_count", 0)
        language = data.get("language")
        topics = data.get("topics") or []
        html_url = data.get("html_url") or f"https://github.com/{owner}/{repo}"
        avatar_url = (data.get("owner") or {}).get("avatar_url")
        license_info = (data.get("license") or {}).get("spdx_id")

        # Fetch latest release if available
        release_tag = None
        rel_resp = await http_client.get(
            f"{repo_url}/releases/latest",
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
        )
        if rel_resp and rel_resp.status_code == 200:
            rel_data = rel_resp.json() or {}
            release_tag = rel_data.get("tag_name")

        # Format attributes
        attributes: dict[str, Any] = {
            "Developer": owner,
            "Stars": f"★ {stars:,}",
        }
        if language:
            attributes["Language"] = language
        if release_tag:
            attributes["Latest Release"] = release_tag
        if license_info and license_info != "NOASSERTION":
            attributes["License"] = license_info

        actions = [{
            "label": f"View on GitHub (★ {stars:,})",
            "url": html_url,
            "kind": "tool",
        }]

        f = result.fields
        f["title"] = FieldResult(name="title", value=full_name, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=description, source=self.name)
        f["cover"] = FieldResult(name="cover", value=avatar_url, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
        f["stars"] = FieldResult(name="stars", value=stars, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search GitHub repositories."""
        clean_q = (query or "").strip()
        if not clean_q:
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            f"{GITHUB_API_BASE}/search/repositories",
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"q": clean_q, "per_page": limit},
        )

        if not resp or resp.status_code != 200:
            return []

        items = resp.json().get("items") or []
        results: list[SearchResult] = []
        for it in items[:limit]:
            results.append(
                SearchResult(
                    id=it.get("full_name") or "",
                    title=it.get("full_name") or "",
                    image=(it.get("owner") or {}).get("avatar_url"),
                    provider=self.name,
                    type="app",
                    extra={"stars": it.get("stargazers_count"), "description": it.get("description")},
                )
            )

        return results
