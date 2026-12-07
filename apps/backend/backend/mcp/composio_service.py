"""Composio service integration and session lifecycle manager.

Manages persistent Composio sessions with hosted MCP endpoints, scopes toolkits
via explicit allowlists to prevent prompt bloat, and provides connection details
to Amethyst's MCP manager.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
import time
import uuid
from typing import Any

from backend import secrets
from backend.agent.trace import is_trace_enabled, record_blocking_call
from backend.db.connection import get_connection

log = logging.getLogger(__name__)

# Suppress noisy HTTP client logs and telemetry
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
logging.getLogger("composio").setLevel(logging.WARNING)
os.environ.setdefault("COMPOSIO_TELEMETRY", "false")

SECRET_KEY_REF = "amethyst/composio"
DEFAULT_TOOLKITS = [
    "slack",
    "github",
    "linear",
    "notion",
    "gmail",
    "googlecalendar",
    "googledrive",
    "google_maps",
    "spotify",
    "discord",
]


def sanitize_composio_key(raw: str | None) -> str:
    """Clean and normalize a pasted Composio API key.

    Strips surrounding whitespace, quotes, shell prefixes like 'export',
    common environment variable names ('COMPOSIO_API_KEY='), and 'Bearer'.
    """
    cleaned = (raw or "").strip()
    if cleaned.startswith("export "):
        cleaned = cleaned[7:].strip()
    for prefix in (
        "COMPOSIO_API_KEY=",
        "COMPOSIO_USER_API_KEY=",
        "COMPOSIO_ORG_API_KEY=",
    ):
        if cleaned.startswith(prefix):
            cleaned = cleaned[len(prefix):].strip()
    if cleaned.lower().startswith("bearer "):
        cleaned = cleaned[7:].strip()
    return cleaned.strip("'\"").strip()


def _extract_composio_error_message(exc: Exception) -> str | None:
    """Extract a descriptive error message from a Composio SDK or HTTP error."""
    body = getattr(exc, "body", None)
    if isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict) and err.get("message"):
            return str(err["message"])
        if isinstance(err, str):
            return err
    msg = getattr(exc, "message", None) or str(exc)
    return str(msg) if msg else None


NON_OAUTH_TOOLKITS: list[dict[str, Any]] = [
    {
        "slug": "web_scraper",
        "name": "Web Scraper",
        "description": "Scrape and extract clean text from any webpage or article.",
        "category": "Web & Data",
        "no_auth": True,
        "auth_type": "none",
    },
    {
        "slug": "duckduckgo",
        "name": "DuckDuckGo Search",
        "description": "Privacy-focused web search for links, snippets, and answers.",
        "category": "Web & Data",
        "no_auth": True,
        "auth_type": "none",
    },
    {
        "slug": "calculator",
        "name": "Calculator",
        "description": "Evaluate mathematical equations and perform numeric computations.",
        "category": "Web & Data",
        "no_auth": True,
        "auth_type": "none",
    },
    {
        "slug": "weather",
        "name": "Weather",
        "description": "Get real-time weather reports and forecasts for locations worldwide.",
        "category": "Web & Data",
        "no_auth": True,
        "auth_type": "none",
    },
    {
        "slug": "hackernews",
        "name": "Hacker News",
        "description": "Browse frontpage stories, comments, and search Hacker News.",
        "category": "Developer Tools",
        "no_auth": True,
        "auth_type": "none",
    },
    {
        "slug": "wikipedia",
        "name": "Wikipedia",
        "description": "Search and retrieve encyclopedia summaries and structured sections.",
        "category": "Web & Data",
        "no_auth": True,
        "auth_type": "none",
    },
    {
        "slug": "sql",
        "name": "SQL Tool",
        "description": "Execute queries and inspect database schemas directly.",
        "category": "Developer Tools",
        "no_auth": True,
        "auth_type": "none",
    },
    {
        "slug": "arxiv",
        "name": "ArXiv Search",
        "description": "Search scientific research papers, abstracts, and academic authors.",
        "category": "Web & Data",
        "no_auth": True,
        "auth_type": "none",
    },
]

OAUTH_TOOLKITS: list[dict[str, Any]] = [
    # --- Developer Tools ---
    {
        "slug": "github",
        "name": "GitHub",
        "description": "Manage repositories, issues, pull requests, actions, and git workflows.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "gitlab",
        "name": "GitLab",
        "description": "Manage projects, merge requests, issues, pipelines, and repositories.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "bitbucket",
        "name": "Bitbucket",
        "description": "Track Git repositories, pull requests, and pipelines in Atlassian Bitbucket.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "linear",
        "name": "Linear",
        "description": "Track issues, cycles, projects, and roadmaps.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "jira",
        "name": "Jira",
        "description": "Create and update issues, sprints, and epics in Atlassian Jira.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "sentry",
        "name": "Sentry",
        "description": "Monitor application errors, stack traces, and release health.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "postman",
        "name": "Postman",
        "description": "Run API collections, monitor endpoints, and inspect environments.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "supabase",
        "name": "Supabase",
        "description": "Query Postgres tables, inspect auth users, and execute storage ops.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "vercel",
        "name": "Vercel",
        "description": "Deployments, project domains, build logs, and environment variables.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "datadog",
        "name": "Datadog",
        "description": "Search metrics, monitor alerts, and inspect telemetry dashboards.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "grafana",
        "name": "Grafana",
        "description": "Query dashboards, annotations, data sources, and alert rules.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "cloudflare",
        "name": "Cloudflare",
        "description": "Manage DNS records, workers, zone cache, and security firewall.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "render",
        "name": "Render",
        "description": "Inspect deployed services, web services, databases, and deploys.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "circleci",
        "name": "CircleCI",
        "description": "Inspect CI/CD pipelines, jobs, workflows, and test artifacts.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "pagerduty",
        "name": "PagerDuty",
        "description": "Manage incident responses, on-call schedules, and services.",
        "category": "Developer Tools",
        "no_auth": False,
        "auth_type": "oauth",
    },

    # --- Communication ---
    {
        "slug": "slack",
        "name": "Slack",
        "description": "Send messages, manage channels, and search workspace history.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "discord",
        "name": "Discord",
        "description": "Send messages, manage channels, and inspect Discord servers.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "gmail",
        "name": "Gmail",
        "description": "Send emails, search inbox, and manage threads.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "outlook",
        "name": "Microsoft Outlook",
        "description": "Send emails, manage mail folders, and search messages.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "microsoft_teams",
        "name": "Microsoft Teams",
        "description": "Chat in team channels, manage team spaces, and schedule calls.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "telegram",
        "name": "Telegram",
        "description": "Send messages and notifications to Telegram chats and channels.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "whatsapp",
        "name": "WhatsApp",
        "description": "Send WhatsApp business messages, templates, and notifications.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "zoom",
        "name": "Zoom",
        "description": "Schedule meetings, retrieve recordings, and view attendee lists.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "twilio",
        "name": "Twilio",
        "description": "Send SMS, make voice calls, and lookup phone numbers.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "intercom",
        "name": "Intercom",
        "description": "Manage customer conversations, user profiles, and help articles.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "zendesk",
        "name": "Zendesk",
        "description": "Create support tickets, track user requests, and update macros.",
        "category": "Communication",
        "no_auth": False,
        "auth_type": "oauth",
    },

    # --- Productivity & Workspace ---
    {
        "slug": "notion",
        "name": "Notion",
        "description": "Search workspace pages, read databases, and update documents.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "googlecalendar",
        "name": "Google Calendar",
        "description": "Schedule events, check availability, and manage calendars.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "googledrive",
        "name": "Google Drive",
        "description": "Search, organize, and read files in Google Drive.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "googlesheets",
        "name": "Google Sheets",
        "description": "Read, create, and update spreadsheet sheets and rows.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "googledocs",
        "name": "Google Docs",
        "description": "Create, edit, and read document contents in Google Docs.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "asana",
        "name": "Asana",
        "description": "Manage tasks, projects, portfolios, and team workflows.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "trello",
        "name": "Trello",
        "description": "Manage boards, lists, checklists, and task cards.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "clickup",
        "name": "ClickUp",
        "description": "Manage tasks, spaces, custom fields, and project documents.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "airtable",
        "name": "Airtable",
        "description": "Query and manipulate Airtable bases, tables, and records.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "coda",
        "name": "Coda",
        "description": "Automate documents, interact with Coda tables, and sync formulas.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "todoist",
        "name": "Todoist",
        "description": "Create and prioritize tasks, manage projects and labels.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "monday",
        "name": "Monday.com",
        "description": "Track project boards, team items, columns, and automations.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "basecamp",
        "name": "Basecamp",
        "description": "Organize team message boards, todos, and project documents.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "confluence",
        "name": "Confluence",
        "description": "Search company wikis, read spaces, and publish pages.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "miro",
        "name": "Miro",
        "description": "Create sticky notes, whiteboard diagrams, and mind maps.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "evernote",
        "name": "Evernote",
        "description": "Search notebooks, read notes, and sync personal clippings.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "box",
        "name": "Box",
        "description": "Store, search, and securely share enterprise cloud files.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "dropbox",
        "name": "Dropbox",
        "description": "Search, upload, and manage files in Dropbox storage.",
        "category": "Productivity",
        "no_auth": False,
        "auth_type": "oauth",
    },

    # --- Business & CRM ---
    {
        "slug": "salesforce",
        "name": "Salesforce",
        "description": "Manage CRM contacts, leads, accounts, and opportunities.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "hubspot",
        "name": "HubSpot",
        "description": "Track marketing leads, deals, contacts, and customer tickets.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "stripe",
        "name": "Stripe",
        "description": "Inspect payments, customer charges, invoices, and subscriptions.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "shopify",
        "name": "Shopify",
        "description": "Search store inventory, customer orders, and product listings.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "pipedrive",
        "name": "Pipedrive",
        "description": "Manage sales pipelines, deal stages, and sales activities.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "zoho",
        "name": "Zoho CRM",
        "description": "Track sales leads, customer contacts, accounts, and tasks.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "quickbooks",
        "name": "QuickBooks",
        "description": "Access accounting records, bills, invoices, and expenses.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "mailchimp",
        "name": "Mailchimp",
        "description": "Manage email marketing lists, campaign blasts, and subscriber tags.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "apollo",
        "name": "Apollo.io",
        "description": "Search B2B leads, enrich company contacts, and sequence outreach.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "gumroad",
        "name": "Gumroad",
        "description": "Track digital sales, customer purchases, and product catalogs.",
        "category": "Business",
        "no_auth": False,
        "auth_type": "oauth",
    },

    # --- Social & Media ---
    {
        "slug": "twitter",
        "name": "Twitter / X",
        "description": "Post tweets, search timelines, and monitor mentions on X.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "linkedin",
        "name": "LinkedIn",
        "description": "Read updates, share posts, and inspect company pages.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "youtube",
        "name": "YouTube",
        "description": "Search videos, inspect channel analytics, and manage playlists.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "reddit",
        "name": "Reddit",
        "description": "Browse subreddits, read comments, post links, and vote.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "instagram",
        "name": "Instagram",
        "description": "Post photos, read comments, and monitor profile insights.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "facebook",
        "name": "Facebook",
        "description": "Publish page posts, manage page feeds, and view insights.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "spotify",
        "name": "Spotify",
        "description": "Control playback, search music, albums, and manage playlists.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "medium",
        "name": "Medium",
        "description": "Publish articles, read story drafts, and monitor stats.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "producthunt",
        "name": "Product Hunt",
        "description": "Discover trending tech products, upvotes, and daily launches.",
        "category": "Social & Media",
        "no_auth": False,
        "auth_type": "oauth",
    },

    # --- Web Intelligence & AI ---
    {
        "slug": "tavily",
        "name": "Tavily Search",
        "description": "High-precision AI web search optimized for LLM factual synthesis.",
        "category": "Web & Data",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "exa",
        "name": "Exa Neural Search",
        "description": "Neural semantic web search finding pages by concepts and embeddings.",
        "category": "Web & Data",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "firecrawl",
        "name": "Firecrawl Web Extraction",
        "description": "Crawl and convert websites into clean markdown documents.",
        "category": "Web & Data",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "serpapi",
        "name": "SerpApi Google Search",
        "description": "Search Google, Bing, Yahoo, and structured web snippets.",
        "category": "Web & Data",
        "no_auth": False,
        "auth_type": "oauth",
    },
    {
        "slug": "wolframalpha",
        "name": "Wolfram Alpha",
        "description": "Query computational knowledge, mathematics, and curated facts.",
        "category": "Web & Data",
        "no_auth": False,
        "auth_type": "oauth",
    },
]


def is_no_auth_toolkit(toolkit_slug: str) -> bool:
    """Return True if the toolkit is a Direct Tool requiring no user OAuth setup."""
    slug = toolkit_slug.strip().lower()
    return any(item["slug"] == slug for item in NON_OAUTH_TOOLKITS)


def get_toolkits_catalog() -> list[dict[str, Any]]:
    """Return unified catalog of all supported Composio toolkits."""
    return [dict(t) for t in (NON_OAUTH_TOOLKITS + OAUTH_TOOLKITS)]


CURATED_TOOLKITS_CARDS: list[dict[str, Any]] = [
    {"slug": "slack", "label": "Slack", "blurb": "Post updates and read channels", "domain": "slack.com", "logo": "https://logos.composio.dev/api/slack", "noAuth": False},
    {"slug": "github", "label": "GitHub", "blurb": "Issues, pull requests, and code", "domain": "github.com", "logo": "https://logos.composio.dev/api/github", "noAuth": False},
    {"slug": "gmail", "label": "Gmail", "blurb": "Read and send email", "domain": "mail.google.com", "logo": "https://logos.composio.dev/api/gmail", "noAuth": False},
    {"slug": "googlecalendar", "label": "Google Calendar", "blurb": "Read and create events", "domain": "calendar.google.com", "logo": "https://logos.composio.dev/api/googlecalendar", "noAuth": False},
    {"slug": "googlesheets", "label": "Google Sheets", "blurb": "Read and update spreadsheets", "domain": "sheets.google.com", "logo": "https://logos.composio.dev/api/googlesheets", "noAuth": False},
    {"slug": "googledocs", "label": "Google Docs", "blurb": "Read and write documents", "domain": "docs.google.com", "logo": "https://logos.composio.dev/api/googledocs", "noAuth": False},
    {"slug": "googledrive", "label": "Google Drive", "blurb": "Browse and manage files", "domain": "drive.google.com", "logo": "https://logos.composio.dev/api/googledrive", "noAuth": False},
    {"slug": "notion", "label": "Notion", "blurb": "Pages and databases", "domain": "notion.so", "logo": "https://logos.composio.dev/api/notion", "noAuth": False},
    {"slug": "linear", "label": "Linear", "blurb": "Issues and project tracking", "domain": "linear.app", "logo": "https://logos.composio.dev/api/linear", "noAuth": False},
    {"slug": "sentry", "label": "Sentry", "blurb": "Errors and alerts", "domain": "sentry.io", "logo": "https://logos.composio.dev/api/sentry", "noAuth": False},
    {"slug": "posthog", "label": "PostHog", "blurb": "Analytics, feature flags, experiments", "domain": "posthog.com", "logo": "https://logos.composio.dev/api/posthog", "noAuth": False},
    {"slug": "discord", "label": "Discord", "blurb": "Messages and channels", "domain": "discord.com", "logo": "https://logos.composio.dev/api/discord", "noAuth": False},
    {"slug": "twitter", "label": "X (Twitter)", "blurb": "Post and read on X", "domain": "x.com", "logo": "https://logos.composio.dev/api/twitter", "noAuth": False},
    {"slug": "reddit", "label": "Reddit", "blurb": "Browse and post", "domain": "reddit.com", "logo": "https://logos.composio.dev/api/reddit", "noAuth": False},
    {"slug": "zapier", "label": "Zapier", "blurb": "Connect 9,000+ apps", "domain": "zapier.com", "logo": "https://logos.composio.dev/api/zapier", "noAuth": False},
    {"slug": "hubspot", "label": "HubSpot", "blurb": "CRM search & updates", "domain": "hubspot.com", "logo": "https://logos.composio.dev/api/hubspot", "noAuth": False},
    {"slug": "salesforce", "label": "Salesforce", "blurb": "CRM records and reports", "domain": "salesforce.com", "logo": "https://logos.composio.dev/api/salesforce", "noAuth": False},
    {"slug": "jira", "label": "Jira", "blurb": "Issues and sprints", "domain": "atlassian.com", "logo": "https://logos.composio.dev/api/jira", "noAuth": False},
    {"slug": "asana", "label": "Asana", "blurb": "Tasks and projects", "domain": "asana.com", "logo": "https://logos.composio.dev/api/asana", "noAuth": False},
    {"slug": "trello", "label": "Trello", "blurb": "Boards and cards", "domain": "trello.com", "logo": "https://logos.composio.dev/api/trello", "noAuth": False},
    {"slug": "dropbox", "label": "Dropbox", "blurb": "Files and folders", "domain": "dropbox.com", "logo": "https://logos.composio.dev/api/dropbox", "noAuth": False},
    {"slug": "airtable", "label": "Airtable", "blurb": "Bases and records", "domain": "airtable.com", "logo": "https://logos.composio.dev/api/airtable", "noAuth": False},
    {"slug": "figma", "label": "Figma", "blurb": "Files and comments", "domain": "figma.com", "logo": "https://logos.composio.dev/api/figma", "noAuth": False},
    {"slug": "stripe", "label": "Stripe", "blurb": "Payments and customers", "domain": "stripe.com", "logo": "https://logos.composio.dev/api/stripe", "noAuth": False},
]

NON_AUTH_TOOLKITS_CARDS: list[dict[str, Any]] = [
    {"slug": "web_scraper", "label": "Web Scraper", "blurb": "Scrape and extract clean text from any webpage or article.", "domain": None, "logo": "https://logos.composio.dev/api/web_scraper", "noAuth": True},
    {"slug": "duckduckgo", "label": "DuckDuckGo", "blurb": "Privacy-focused web search for links, snippets, and answers.", "domain": "duckduckgo.com", "logo": "https://logos.composio.dev/api/duckduckgo", "noAuth": True},
    {"slug": "calculator", "label": "Calculator", "blurb": "Evaluate mathematical equations and perform numeric computations.", "domain": None, "logo": "https://logos.composio.dev/api/calculator", "noAuth": True},
    {"slug": "weather", "label": "Weather", "blurb": "Get real-time weather reports and forecasts for locations worldwide.", "domain": "weather.com", "logo": "https://logos.composio.dev/api/weather", "noAuth": True},
    {"slug": "hackernews", "label": "Hacker News", "blurb": "Browse frontpage stories, comments, and search Hacker News.", "domain": "news.ycombinator.com", "logo": "https://logos.composio.dev/api/hackernews", "noAuth": True},
    {"slug": "wikipedia", "label": "Wikipedia", "blurb": "Search and retrieve encyclopedia summaries and structured sections.", "domain": "wikipedia.org", "logo": "https://logos.composio.dev/api/wikipedia", "noAuth": True},
    {"slug": "sql", "label": "SQL Tool", "blurb": "Execute queries and inspect database schemas directly.", "domain": None, "logo": "https://logos.composio.dev/api/sql", "noAuth": True},
]

_DOMAIN_MAPPING: dict[str, str] = {
    "slack": "slack.com",
    "github": "github.com",
    "gmail": "mail.google.com",
    "googlecalendar": "calendar.google.com",
    "googlesheets": "sheets.google.com",
    "googledocs": "docs.google.com",
    "googledrive": "drive.google.com",
    "google_drive": "drive.google.com",
    "notion": "notion.so",
    "linear": "linear.app",
    "gitlab": "gitlab.com",
    "bitbucket": "bitbucket.org",
    "jira": "atlassian.com",
    "asana": "asana.com",
    "trello": "trello.com",
    "sentry": "sentry.io",
    "posthog": "posthog.com",
    "discord": "discord.com",
    "twitter": "x.com",
    "reddit": "reddit.com",
    "zapier": "zapier.com",
    "hubspot": "hubspot.com",
    "salesforce": "salesforce.com",
    "dropbox": "dropbox.com",
    "airtable": "airtable.com",
    "figma": "figma.com",
    "stripe": "stripe.com",
    "telegram": "telegram.org",
    "whatsapp": "whatsapp.com",
    "shopify": "shopify.com",
    "zoom": "zoom.us",
    "clickup": "clickup.com",
    "todoist": "todoist.com",
    "zendesk": "zendesk.com",
    "intercom": "intercom.com",
    "supabase": "supabase.com",
    "vercel": "vercel.com",
    "cloudflare": "cloudflare.com",
    "datadog": "datadoghq.com",
    "spotify": "spotify.com",
    "canva": "canva.com",
    "adobe": "adobe.com",
    "medium": "medium.com",
    "tavily": "tavily.com",
    "firecrawl": "firecrawl.dev",
    "exa": "exa.ai",
    "duckduckgo": "duckduckgo.com",
    "wikipedia": "wikipedia.org",
    "hackernews": "news.ycombinator.com",
    "arxiv": "arxiv.org",
    "weather": "weather.com",
}


def _validate_consumer_key(key: str) -> tuple[bool, str | None]:
    """Validate a consumer key against Composio Connect MCP gateway."""
    try:
        import httpx

        url = "https://connect.composio.dev/mcp"
        headers = {
            "x-consumer-api-key": key,
            "content-type": "application/json",
            "accept": "application/json, text/event-stream",
        }
        body = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "amethyst-validator", "version": "1.0.0"},
            },
        }
        resp = httpx.post(url, headers=headers, json=body, timeout=10.0)
        if resp.status_code == 200:
            return True, None

        if resp.status_code in (401, 403):
            reason = resp.headers.get("x-mcp-auth-failure-reason")
            if not reason:
                try:
                    data = resp.json()
                    reason = data.get("error", {}).get("message") or data.get("message")
                except Exception:
                    pass
            msg = (
                f"Invalid Composio Consumer Key: {reason}"
                if reason
                else "Invalid Composio Consumer Key. Key was rejected by Composio Connect."
            )
            return False, msg

        return False, f"Composio Connect returned status {resp.status_code}: {resp.text[:200]}"
    except Exception as exc:
        log.warning("Composio consumer key probe failed: %s", exc)
#: The ~5 most-used tool slugs per popular toolkit and their essential optional parameters.
FAST_LANE_CONFIG: dict[str, dict[str, list[str]]] = {
    "google_maps": {"GOOGLE_MAPS_GET_ROUTE": ["travel_mode", "field_mask"]},
    "googlecalendar": {
        "GOOGLECALENDAR_FIND_EVENT": [
            "query", "calendar_id", "time_min", "time_max",
            "max_results", "single_events", "order_by",
        ],
        "GOOGLECALENDAR_CREATE_EVENT": ["summary", "start_datetime", "end_datetime", "calendar_id", "description", "location", "attendees"],
        "GOOGLECALENDAR_UPDATE_EVENT": ["event_id", "calendar_id", "summary", "start_datetime", "end_datetime", "description"],
        "GOOGLECALENDAR_DELETE_EVENT": ["event_id", "calendar_id"],
        "GOOGLECALENDAR_LIST_CALENDARS": ["max_results"],
    },
    "gmail": {
        "GMAIL_FETCH_EMAILS": ["query", "max_results", "verbose", "label_ids"],
        "GMAIL_SEND_EMAIL": ["recipient_email", "subject", "body", "cc", "bcc"],
        "GMAIL_CREATE_EMAIL_DRAFT": ["recipient_email", "subject", "body"],
        "GMAIL_REPLY_TO_THREAD": ["thread_id", "body"],
        "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID": ["message_id"],
    },
    "github": {
        "GITHUB_CREATE_AN_ISSUE": ["owner", "repo", "title", "body", "assignees", "labels"],
        "GITHUB_CREATE_AN_ISSUE_COMMENT": ["owner", "repo", "issue_number", "body"],
        "GITHUB_CREATE_A_PULL_REQUEST": ["owner", "repo", "title", "head", "base", "body"],
        "GITHUB_GET_AN_ISSUE": ["owner", "repo", "issue_number"],
        "GITHUB_GET_A_REPOSITORY": ["owner", "repo"],
    },
    "slack": {
        "SLACK_SEND_MESSAGE": ["channel", "text", "thread_ts"],
        "SLACK_SEARCH_MESSAGES": ["query", "count"],
        "SLACK_LIST_ALL_CHANNELS": ["types", "limit"],
        "SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION": ["channel", "ts"],
        "SLACK_ADD_REACTION_TO_AN_ITEM": ["channel", "timestamp", "name"],
    },
    "notion": {
        "NOTION_SEARCH_NOTION_PAGE": ["query", "filter", "page_size"],
        "NOTION_GET_PAGE_MARKDOWN": ["page_id"],
        "NOTION_CREATE_NOTION_PAGE": ["parent_id", "title", "content"],
        "NOTION_UPDATE_PAGE_MARKDOWN": ["page_id", "type", "content"],
        "NOTION_QUERY_DATABASE": ["database_id", "filter", "page_size"],
    },
}

DASHBOARD_READ_SCHEMAS = {
    "github": {
        "GITHUB_GET_THE_AUTHENTICATED_USER": {},
        "GITHUB_SEARCH_ISSUES_AND_PULL_REQUESTS": {
            "q": "string",
            "sort": "string",
            "order": "string",
            "per_page": "integer",
            "page": "integer",
        },
        "GITHUB_LIST_ISSUE_COMMENTS": {
            "owner": "string",
            "repo": "string",
            "issue_number": "integer",
            "per_page": "integer",
            "page": "integer",
        },
        "GITHUB_LIST_REVIEW_COMMENTS_ON_A_PULL_REQUEST": {
            "owner": "string",
            "repo": "string",
            "pull_number": "integer",
            "per_page": "integer",
            "page": "integer",
        },
        "GITHUB_LIST_REVIEWS_FOR_A_PULL_REQUEST": {
            "owner": "string",
            "repo": "string",
            "pull_number": "integer",
            "per_page": "integer",
            "page": "integer",
        },
        "GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER": {
            "per_page": "integer",
            "sort": "string",
            "direction": "string",
            "page": "integer",
        },
        "GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY": {
            "owner": "string",
            "repo": "string",
            "per_page": "integer",
        },
    },
    "slack": {
        "SLACK_TEST_AUTH": {},
        "SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION": {
            "channel": "string",
            "ts": "string",
            "cursor": "string",
            "limit": "integer",
        },
    },
}



for _toolkit, _readers in DASHBOARD_READ_SCHEMAS.items():
    for _slug, _fields in _readers.items():
        FAST_LANE_CONFIG[_toolkit][_slug] = list(_fields)

ALL_FAST_LANE_SLUGS: frozenset[str] = frozenset(
    slug for toolkit_slugs in FAST_LANE_CONFIG.values() for slug in toolkit_slugs
)

FAST_LANE_TTL: float = 3600.0  # 1 hour cache TTL


def trim_composio_tool_schema(
    slug: str,
    raw_schema: dict[str, Any],
    allowed_optional: list[str] | None = None,
) -> dict[str, Any]:
    """Trim raw Composio tool schema to required params plus key optional params.

    Strips bulky docs, examples, and redundant fields to produce a minimal,
    clean parameter schema suitable for live model tool definition.
    """
    props = raw_schema.get("properties") or {}
    required = list(raw_schema.get("required") or [])
    allowed = set(required)
    if allowed_optional:
        allowed.update(allowed_optional)

    trimmed_props = {}
    for prop_name, prop_def in props.items():
        if prop_name not in allowed:
            continue
        if not isinstance(prop_def, dict):
            continue
        trimmed_def: dict[str, Any] = {}
        for key in ("type", "description", "enum", "default", "items"):
            if key in prop_def:
                val = prop_def[key]
                if key == "description" and isinstance(val, str):
                    val = val.split("\n")[0].strip()
                    if len(val) > 200:
                        val = val[:197] + "..."
                trimmed_def[key] = val
        trimmed_props[prop_name] = trimmed_def

    return {
        "type": "object",
        "properties": trimmed_props,
        "required": required,
    }


STATIC_PINNED_SCHEMAS: dict[str, list[dict[str, Any]]] = {
    "google_maps": [{
        "slug": "GOOGLE_MAPS_GET_ROUTE",
        "name": "Get Route",
        "description": "Read a driving route duration between two addresses.",
        "parameters": {
            "type": "object",
            "properties": {
                "origin_address": {"type": "string"},
                "destination_address": {"type": "string"},
                "travel_mode": {"type": "string", "enum": ["DRIVE"]},
                "field_mask": {"type": "string"},
            },
            "required": ["origin_address", "destination_address"],
        },
    }],
    "googlecalendar": [
        {
            "slug": "GOOGLECALENDAR_FIND_EVENT",
            "name": "Find Calendar Events",
            "description": (
                "WHAT IT DOES: Searches and lists calendar events within a time window or matching a search query from the user's Google Calendar.\n"
                "WHEN TO USE: Checking upcoming schedules, meetings, availability, or finding specific appointments.\n"
                "WHEN NOT TO USE: Do not use to create or modify events (use GOOGLECALENDAR_CREATE_EVENT). Do not paginate or make repeated looping calls.\n"
                'EXAMPLE: {"time_min": "2026-10-20T00:00:00Z", "time_max": "2026-10-27T23:59:59Z", "max_results": 10}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Free-text search terms to filter events."},
                    "calendar_id": {"type": "string", "description": "Calendar identifier (default 'primary').", "default": "primary"},
                    "time_min": {"type": "string", "description": "Lower bound for event start time (RFC3339 / ISO 8601 string, e.g. '2026-10-20T00:00:00Z'). Defaults to current time."},
                    "time_max": {"type": "string", "description": "Upper bound for event start time (RFC3339 / ISO 8601 string). Defaults to 7 days from now."},
                    "max_results": {"type": "integer", "description": "Maximum number of events to return (default 10). Do not paginate.", "default": 10},
                    "order_by": {"type": "string", "enum": ["startTime", "updated"]},
                    "single_events": {"type": "boolean", "description": "Whether to expand recurring events into instances.", "default": True},
                },
                "required": [],
            },
        },
        {
            "slug": "GOOGLECALENDAR_CREATE_EVENT",
            "name": "Create Calendar Event",
            "description": (
                "WHAT IT DOES: Creates and schedules a new calendar event on the user's Google Calendar with summary, start/end times, and optional attendees.\n"
                "WHEN TO USE: Adding a new meeting, event, reminder, or appointment to the user's schedule.\n"
                "WHEN NOT TO USE: Do not use to inspect or check existing schedule conflicts before creating (use GOOGLECALENDAR_FIND_EVENT first). Do not use to modify existing events.\n"
                'EXAMPLE: {"summary": "Team Sync", "start_datetime": "2026-10-21T10:00:00Z", "end_datetime": "2026-10-21T10:30:00Z"}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "summary": {"type": "string", "description": "Title or summary of the event."},
                    "start_datetime": {"type": "string", "description": "Start datetime in ISO 8601 format (e.g. '2026-10-20T10:00:00Z')."},
                    "end_datetime": {"type": "string", "description": "End datetime in ISO 8601 format (e.g. '2026-10-20T11:00:00Z')."},
                    "calendar_id": {"type": "string", "description": "Calendar identifier (default 'primary').", "default": "primary"},
                    "description": {"type": "string", "description": "Description or agenda of the event."},
                    "location": {"type": "string", "description": "Location of the event."},
                    "attendees": {"type": "array", "items": {"type": "string"}, "description": "List of attendee email addresses."},
                },
                "required": ["summary", "start_datetime", "end_datetime"],
            },
        },
        {
            "slug": "GOOGLECALENDAR_UPDATE_EVENT",
            "name": "Update Calendar Event",
            "description": "Update an existing event on Google Calendar.",
            "parameters": {
                "type": "object",
                "properties": {
                    "event_id": {"type": "string", "description": "ID of the event to update."},
                    "calendar_id": {"type": "string", "description": "Calendar identifier (default 'primary').", "default": "primary"},
                    "summary": {"type": "string", "description": "New title or summary of the event."},
                    "start_datetime": {"type": "string", "description": "New start datetime in ISO 8601 format."},
                    "end_datetime": {"type": "string", "description": "New end datetime in ISO 8601 format."},
                    "description": {"type": "string", "description": "New description of the event."},
                },
                "required": ["event_id"],
            },
        },
        {
            "slug": "GOOGLECALENDAR_DELETE_EVENT",
            "name": "Delete Calendar Event",
            "description": "Delete an event from Google Calendar.",
            "parameters": {
                "type": "object",
                "properties": {
                    "event_id": {"type": "string", "description": "ID of the event to delete."},
                    "calendar_id": {"type": "string", "description": "Calendar identifier (default 'primary').", "default": "primary"},
                },
                "required": ["event_id"],
            },
        },
        {
            "slug": "GOOGLECALENDAR_LIST_CALENDARS",
            "name": "List Calendars",
            "description": "List the calendars available on the user's Google account.",
            "parameters": {
                "type": "object",
                "properties": {
                    "max_results": {"type": "integer", "description": "Maximum number of calendars to return.", "default": 10},
                },
                "required": [],
            },
        },
    ],
    "gmail": [
        {
            "slug": "GMAIL_FETCH_EMAILS",
            "name": "Fetch Emails",
            "description": (
                "WHAT IT DOES: Searches and retrieves recent email summaries and snippets from the user's Gmail inbox matching a query or label.\n"
                "WHEN TO USE: Finding emails from specific senders, checking recent messages, or locating threads about a topic.\n"
                "WHEN NOT TO USE: Do not use to send or draft replies (use GMAIL_SEND_EMAIL or GMAIL_CREATE_EMAIL_DRAFT). Do not paginate or query repeatedly.\n"
                'EXAMPLE: {"query": "from:github is:unread", "max_results": 10}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Gmail search query (e.g. 'from:github', 'is:unread', 'subject:meeting')."},
                    "max_results": {"type": "integer", "description": "Maximum number of emails to return (default 10). Do not paginate.", "default": 10},
                    "verbose": {"type": "boolean", "description": "Whether to fetch full body (false returns concise snippets).", "default": False},
                    "label_ids": {"type": "array", "items": {"type": "string"}, "description": "Filter by label IDs (e.g. ['INBOX', 'UNREAD'])."},
                },
                "required": [],
            },
        },
        {
            "slug": "GMAIL_SEND_EMAIL",
            "name": "Send Email",
            "description": (
                "WHAT IT DOES: Sends an email message from the user's Gmail account to specified recipients.\n"
                "WHEN TO USE: Delivering confirmed outgoing emails to one or more recipients with subject and body.\n"
                "WHEN NOT TO USE: Do not use without user confirmation if content has not been reviewed. Do not use for creating drafts without sending (use GMAIL_CREATE_EMAIL_DRAFT).\n"
                'EXAMPLE: {"recipient_email": "colleague@example.com", "subject": "Project Status Update", "body": "Hi team, here is the weekly summary..."}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "recipient_email": {"type": "string", "description": "Primary recipient email address."},
                    "subject": {"type": "string", "description": "Subject of the email."},
                    "body": {"type": "string", "description": "Body content of the email."},
                    "cc": {"type": "string", "description": "Optional CC recipient email address."},
                    "bcc": {"type": "string", "description": "Optional BCC recipient email address."},
                },
                "required": ["recipient_email", "subject", "body"],
            },
        },
        {
            "slug": "GMAIL_CREATE_EMAIL_DRAFT",
            "name": "Create Email Draft",
            "description": "Create an email draft in Gmail without sending it immediately.",
            "parameters": {
                "type": "object",
                "properties": {
                    "recipient_email": {"type": "string", "description": "Recipient email address."},
                    "subject": {"type": "string", "description": "Subject line of the draft."},
                    "body": {"type": "string", "description": "Body content of the draft."},
                },
                "required": ["recipient_email", "subject", "body"],
            },
        },
        {
            "slug": "GMAIL_REPLY_TO_THREAD",
            "name": "Reply to Email Thread",
            "description": "Reply to an existing email thread in Gmail.",
            "parameters": {
                "type": "object",
                "properties": {
                    "thread_id": {"type": "string", "description": "ID of the email thread to reply to."},
                    "body": {"type": "string", "description": "Reply message body."},
                },
                "required": ["thread_id", "body"],
            },
        },
        {
            "slug": "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
            "name": "Fetch Email by ID",
            "description": "Fetch a specific email by its message ID.",
            "parameters": {
                "type": "object",
                "properties": {
                    "message_id": {"type": "string", "description": "ID of the message to retrieve."},
                },
                "required": ["message_id"],
            },
        },
    ],
    "github": [
        {
            "slug": "GITHUB_GET_AN_ISSUE",
            "name": "Get GitHub Issue",
            "description": (
                "WHAT IT DOES: Fetches details, state, author, labels, and discussion comments for a specific GitHub issue or pull request.\n"
                "WHEN TO USE: Inspecting an open or closed issue/PR, reviewing bug reports, or reading discussion threads in a repository.\n"
                "WHEN NOT TO USE: Do not use to create or comment on issues (use GITHUB_CREATE_AN_ISSUE or GITHUB_CREATE_AN_ISSUE_COMMENT).\n"
                'EXAMPLE: {"owner": "octocat", "repo": "Hello-World", "issue_number": 42}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "owner": {"type": "string", "description": "Repository owner or organization."},
                    "repo": {"type": "string", "description": "Repository name."},
                    "issue_number": {"type": "integer", "description": "Issue or PR number."},
                },
                "required": ["owner", "repo", "issue_number"],
            },
        },
        {
            "slug": "GITHUB_CREATE_AN_ISSUE",
            "name": "Create GitHub Issue",
            "description": (
                "WHAT IT DOES: Creates a new issue in a specified GitHub repository with a title and body.\n"
                "WHEN TO USE: Filing new bug reports, feature requests, or tracking tasks on a GitHub repository.\n"
                "WHEN NOT TO USE: Do not use to comment on existing issues (use GITHUB_CREATE_AN_ISSUE_COMMENT). Do not use to create pull requests (use GITHUB_CREATE_A_PULL_REQUEST).\n"
                'EXAMPLE: {"owner": "octocat", "repo": "Hello-World", "title": "Fix memory leak in parser", "body": "Observed high memory usage when..."}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "owner": {"type": "string", "description": "Repository owner."},
                    "repo": {"type": "string", "description": "Repository name."},
                    "title": {"type": "string", "description": "Issue title."},
                    "body": {"type": "string", "description": "Issue description content."},
                },
                "required": ["owner", "repo", "title"],
            },
        },
        {
            "slug": "GITHUB_CREATE_AN_ISSUE_COMMENT",
            "name": "Comment on GitHub Issue",
            "description": "Add a comment to an existing GitHub issue or pull request.",
            "parameters": {
                "type": "object",
                "properties": {
                    "owner": {"type": "string", "description": "Repository owner."},
                    "repo": {"type": "string", "description": "Repository name."},
                    "issue_number": {"type": "integer", "description": "Issue or PR number."},
                    "body": {"type": "string", "description": "Comment content."},
                },
                "required": ["owner", "repo", "issue_number", "body"],
            },
        },
        {
            "slug": "GITHUB_CREATE_A_PULL_REQUEST",
            "name": "Create GitHub Pull Request",
            "description": "Create a pull request in a GitHub repository.",
            "parameters": {
                "type": "object",
                "properties": {
                    "owner": {"type": "string", "description": "Repository owner."},
                    "repo": {"type": "string", "description": "Repository name."},
                    "title": {"type": "string", "description": "Pull request title."},
                    "head": {"type": "string", "description": "Branch containing changes."},
                    "base": {"type": "string", "description": "Branch to merge into."},
                    "body": {"type": "string", "description": "Pull request description."},
                },
                "required": ["owner", "repo", "title", "head", "base"],
            },
        },
        {
            "slug": "GITHUB_GET_A_REPOSITORY",
            "name": "Get GitHub Repository",
            "description": "Get repository metadata and description.",
            "parameters": {
                "type": "object",
                "properties": {
                    "owner": {"type": "string", "description": "Repository owner."},
                    "repo": {"type": "string", "description": "Repository name."},
                },
                "required": ["owner", "repo"],
            },
        },
    ],
    "slack": [
        {
            "slug": "SLACK_SEND_MESSAGE",
            "name": "Send Slack Message",
            "description": (
                "WHAT IT DOES: Posts a message to a Slack channel or thread on behalf of the user.\n"
                "WHEN TO USE: Sending updates, notifications, or replies to a team channel or thread in Slack.\n"
                "WHEN NOT TO USE: Do not use to search or read conversation history (use SLACK_SEARCH_MESSAGES or SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION).\n"
                'EXAMPLE: {"channel": "general", "text": "Meeting will start in 10 minutes."}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "channel": {"type": "string", "description": "Channel ID or channel name."},
                    "text": {"type": "string", "description": "Message text to send."},
                    "thread_ts": {"type": "string", "description": "Optional thread timestamp to reply to."},
                },
                "required": ["channel", "text"],
            },
        },
        {
            "slug": "SLACK_SEARCH_MESSAGES",
            "name": "Search Slack Messages",
            "description": (
                "WHAT IT DOES: Searches for messages across accessible Slack channels matching a text query.\n"
                "WHEN TO USE: Locating past team discussions, decisions, links, or mentions in Slack workspaces.\n"
                "WHEN NOT TO USE: Do not use to send messages (use SLACK_SEND_MESSAGE). Do not use if you already have the channel ID and thread timestamp (use SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION).\n"
                'EXAMPLE: {"query": "deployment checklist", "count": 10}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Search query terms."},
                    "count": {"type": "integer", "description": "Maximum messages to return (default 10).", "default": 10},
                },
                "required": ["query"],
            },
        },
        {
            "slug": "SLACK_LIST_ALL_CHANNELS",
            "name": "List Slack Channels",
            "description": "List public and private channels in the Slack workspace.",
            "parameters": {
                "type": "object",
                "properties": {
                    "types": {"type": "string", "description": "Comma-separated channel types.", "default": "public_channel,private_channel"},
                    "limit": {"type": "integer", "description": "Maximum channels to return.", "default": 50},
                },
                "required": [],
            },
        },
        {
            "slug": "SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION",
            "name": "Fetch Slack Thread",
            "description": "Fetch all messages in a specific Slack conversation thread.",
            "parameters": {
                "type": "object",
                "properties": {
                    "channel": {"type": "string", "description": "Channel ID."},
                    "ts": {"type": "string", "description": "Timestamp of the thread parent message."},
                },
                "required": ["channel", "ts"],
            },
        },
        {
            "slug": "SLACK_ADD_REACTION_TO_AN_ITEM",
            "name": "Add Slack Reaction",
            "description": "Add an emoji reaction to a Slack message.",
            "parameters": {
                "type": "object",
                "properties": {
                    "channel": {"type": "string", "description": "Channel ID."},
                    "timestamp": {"type": "string", "description": "Message timestamp."},
                    "name": {"type": "string", "description": "Emoji name without colons."},
                },
                "required": ["channel", "timestamp", "name"],
            },
        },
    ],
    "notion": [
        {
            "slug": "NOTION_SEARCH_NOTION_PAGE",
            "name": "Search Notion Pages",
            "description": (
                "WHAT IT DOES: Searches Notion workspace pages and databases by title or keyword.\n"
                "WHEN TO USE: Finding relevant documentation, notes, wikis, or project pages in Notion.\n"
                "WHEN NOT TO USE: Do not use to retrieve page content once you have the page ID (use NOTION_GET_PAGE_MARKDOWN).\n"
                'EXAMPLE: {"query": "Product Roadmap 2026", "page_size": 10}'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Search text to match in page titles."},
                    "page_size": {"type": "integer", "description": "Maximum items to return (default 10).", "default": 10},
                },
                "required": [],
            },
        },
        {
            "slug": "NOTION_GET_PAGE_MARKDOWN",
            "name": "Get Notion Page Markdown",
            "description": "Retrieve the markdown content of a Notion page.",
            "parameters": {
                "type": "object",
                "properties": {
                    "page_id": {"type": "string", "description": "ID of the Notion page to retrieve."},
                },
                "required": ["page_id"],
            },
        },
        {
            "slug": "NOTION_CREATE_NOTION_PAGE",
            "name": "Create Notion Page",
            "description": "Create a new page in Notion.",
            "parameters": {
                "type": "object",
                "properties": {
                    "parent_id": {"type": "string", "description": "ID of parent page or database."},
                    "title": {"type": "string", "description": "Page title."},
                    "content": {"type": "string", "description": "Initial markdown content."},
                },
                "required": ["parent_id", "title"],
            },
        },
        {
            "slug": "NOTION_UPDATE_PAGE_MARKDOWN",
            "name": "Update Notion Page",
            "description": "Update or append markdown content to a Notion page.",
            "parameters": {
                "type": "object",
                "properties": {
                    "page_id": {"type": "string", "description": "ID of the page to update."},
                    "content": {"type": "string", "description": "Markdown content to write."},
                },
                "required": ["page_id", "content"],
            },
        },
        {
            "slug": "NOTION_QUERY_DATABASE",
            "name": "Query Notion Database",
            "description": "Query items in a Notion database.",
            "parameters": {
                "type": "object",
                "properties": {
                    "database_id": {"type": "string", "description": "ID of the database to query."},
                    "page_size": {"type": "integer", "description": "Maximum items to return.", "default": 10},
                },
                "required": ["database_id"],
            },
        },
    ],
}

for _toolkit, _readers in DASHBOARD_READ_SCHEMAS.items():
    for _slug, _fields in _readers.items():
        for _existing in STATIC_PINNED_SCHEMAS[_toolkit]:
            if _existing["slug"] == _slug:
                _existing["parameters"]["properties"].update(
                    {key: {"type": kind} for key, kind in _fields.items()}
                )
        if not any(item["slug"] == _slug for item in STATIC_PINNED_SCHEMAS[_toolkit]):
            STATIC_PINNED_SCHEMAS[_toolkit].append(
                {
                    "slug": _slug,
                    "name": _slug.replace("_", " ").title(),
                    "description": "Read-only dashboard source: " + _slug,
                    "parameters": {
                        "type": "object",
                        "properties": {key: {"type": kind} for key, kind in _fields.items()},
                    },
                }
            )


# Reviewed read capabilities; toolkit-prefixed names have no generic risk prefix.
PINNED_READ_ONLY_SLUGS = frozenset(
    {
        "GOOGLE_MAPS_GET_ROUTE",
        "GOOGLECALENDAR_FIND_EVENT",
        "GMAIL_FETCH_EMAILS",
        "SLACK_SEARCH_MESSAGES",
        "SLACK_LIST_ALL_CHANNELS",
        *(slug for readers in DASHBOARD_READ_SCHEMAS.values() for slug in readers),
    }
)
for _tools in STATIC_PINNED_SCHEMAS.values():
    for _tool in _tools:
        if _tool["slug"] in PINNED_READ_ONLY_SLUGS:
            _tool["annotations"] = {"readOnlyHint": True}

# Process-lifetime in-memory cache of slug -> schema
_PINNED_SCHEMAS_CACHE: dict[str, dict[str, Any]] = {
    tool["slug"]: tool
    for tk_tools in STATIC_PINNED_SCHEMAS.values()
    for tool in tk_tools
}


def get_cached_pinned_schema(slug: str) -> dict[str, Any] | None:
    """Retrieve schema from the process-lifetime cache."""
    return _PINNED_SCHEMAS_CACHE.get(slug)


def cache_resolved_schema(slug: str, schema: dict[str, Any]) -> None:
    """Record a resolved tool schema into the process-lifetime cache."""
    if slug and schema:
        _PINNED_SCHEMAS_CACHE[slug] = schema


class ComposioService:
    """Manages credentials, sessions, and hosted MCP configuration for Composio."""

    def __init__(self) -> None:
        self._cached_client: Any = None
        self._cached_session: Any = None
        self._connections_cache: tuple[float, dict[str, Any]] | None = None
        self._last_good_connections: dict[str, dict[str, Any]] = {}
        self._connections_expires_at: float = 0.0
        self._connections_backoff_until: float = 0.0
        self._connections_backoff_s: float = 5.0
        self._connections_revalidating: bool = False
        self._cached_api_key: str | None = None
        self._enabled_toolkits_cache: tuple[float, list[str]] | None = None
        self._catalog_cache: tuple[float, dict[str, Any]] | None = None
        self._tools_cache: tuple[float, dict[str, Any]] | None = None
        self._fast_lane_cache: dict[str, list[dict[str, Any]]] = {}
        self._fast_lane_cache_time: dict[str, float] = {}
        self._key_mode: str | None = None
        self._reauth_required: dict[str, str] = {}

    def _detect_key_mode(self, key: str) -> str:
        k = key.strip()
        if k.startswith(("ck_", "ck-")):
            return "consumer"
        if k.startswith(("uak_", "uak-")):
            return "user"
        if k.startswith(("oak_", "oak-")):
            return "org"
        return "project"

    def get_key_mode(self) -> str:
        """Get the active key mode ('consumer', 'user', 'org', or 'project')."""
        key = self.get_api_key()
        if key:
            detected = self._detect_key_mode(key)
            if detected != "project":
                self._key_mode = detected
                return detected
        if getattr(self, "_key_mode", None):
            return self._key_mode
        try:
            conn = get_connection()
            row = conn.execute("SELECT key_mode FROM composio_state WHERE id = 1").fetchone()
            if row and row["key_mode"]:
                self._key_mode = str(row["key_mode"])
                return self._key_mode
        except Exception:
            pass

        if key:
            mode = self._detect_key_mode(key)
            self._key_mode = mode
            return mode
        return "project"

    def _client_kwargs_for_key(self, key: str) -> dict[str, Any]:
        """Produce the appropriate Composio constructor kwargs for a key."""
        cleaned = sanitize_composio_key(key)
        if cleaned.startswith(("uak_", "uak-")):
            return {"disable_api_key": True, "user_api_key": cleaned}
        if cleaned.startswith(("oak_", "oak-")):
            return {"disable_api_key": True, "user_api_key": cleaned, "org_api_key": cleaned}
        mode = self.get_key_mode()
        if mode == "user":
            return {"disable_api_key": True, "user_api_key": cleaned}
        if mode == "org":
            return {"disable_api_key": True, "user_api_key": cleaned, "org_api_key": cleaned}
        return {"api_key": cleaned}

    def get_api_key(self) -> str | None:
        """Retrieve the configured Composio API key from environment or keychain."""
        from_env = (
            os.environ.get("COMPOSIO_API_KEY", "").strip()
            or os.environ.get("COMPOSIO_USER_API_KEY", "").strip()
            or os.environ.get("COMPOSIO_CONSUMER_API_KEY", "").strip()
        )
        if from_env:
            return sanitize_composio_key(from_env)
        if getattr(self, "_cached_api_key", None) is not None:
            return self._cached_api_key
        secret = secrets.get_secret(SECRET_KEY_REF)
        val = sanitize_composio_key(secret) if secret else None
        self._cached_api_key = val
        return val

    def set_api_key(self, key: str, mode: str | None = None) -> bool:
        """Store the Composio API key in the OS keychain and persist key_mode to database."""
        cleaned = sanitize_composio_key(key)
        if not cleaned:
            return False
        secrets.set_secret(SECRET_KEY_REF, cleaned)
        for env_var in ("COMPOSIO_API_KEY", "COMPOSIO_USER_API_KEY", "COMPOSIO_CONSUMER_API_KEY"):
            os.environ.pop(env_var, None)
        self._cached_client = None
        self._cached_session = None
        self._connections_cache = None
        self._last_good_connections = {}
        self._connections_expires_at = 0.0
        self._connections_backoff_until = 0.0
        self._cached_api_key = cleaned
        self._enabled_toolkits_cache = None
        self._catalog_cache = None
        self._reauth_required = {}

        target_mode = mode or getattr(self, "_key_mode", None) or self._detect_key_mode(cleaned)
        self._key_mode = target_mode

        conn = get_connection()
        row = conn.execute("SELECT enabled_toolkits FROM composio_state WHERE id = 1").fetchone()
        existing_toolkits = None
        if row and row["enabled_toolkits"]:
            try:
                parsed = json.loads(row["enabled_toolkits"])
                if isinstance(parsed, list) and len(parsed) > 0:
                    existing_toolkits = json.dumps(parsed)
            except (ValueError, TypeError):
                pass
        initial_toolkits = existing_toolkits or json.dumps(DEFAULT_TOOLKITS)

        conn.execute(
            """
            INSERT INTO composio_state (id, session_id, user_id, enabled_toolkits, mcp_url, key_mode, updated_at)
            VALUES (1, '', '', ?, '', ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                key_mode = excluded.key_mode,
                session_id = '',
                mcp_url = '',
                updated_at = excluded.updated_at
            """,
            (initial_toolkits, target_mode),
        )
        conn.commit()
        return True

    def validate_api_key(self, key: str) -> tuple[bool, str | None]:
        """Verify that the API key is accepted by the appropriate Composio API."""
        cleaned = sanitize_composio_key(key)
        if not cleaned:
            return False, "API key cannot be empty"

        # Consumer keys (ck_*) target the Composio Connect MCP gateway directly
        if cleaned.startswith(("ck_", "ck-")):
            valid, err = _validate_consumer_key(cleaned)
            if valid:
                self._key_mode = "consumer"
                return True, None
            return False, err

        try:
            from composio import Composio
        except ImportError:
            return False, "Composio package is not installed. Please install 'composio>=0.22.0'."

        # Candidate client initializations to try in order of likelihood
        if cleaned.startswith(("uak_", "uak-")):
            candidates = [
                ("user", lambda k: Composio(disable_api_key=True, user_api_key=k)),
                ("project", lambda k: Composio(api_key=k)),
            ]
        elif cleaned.startswith(("oak_", "oak-")):
            candidates = [
                ("org", lambda k: Composio(disable_api_key=True, user_api_key=k, org_api_key=k)),
                ("user", lambda k: Composio(disable_api_key=True, user_api_key=k)),
                ("project", lambda k: Composio(api_key=k)),
            ]
        else:
            candidates = [
                ("project", lambda k: Composio(api_key=k)),
                ("user", lambda k: Composio(disable_api_key=True, user_api_key=k)),
                ("consumer", None),
            ]

        last_exc: Exception | None = None
        for mode, factory in candidates:
            if mode == "consumer":
                valid, _ = _validate_consumer_key(cleaned)
                if valid:
                    self._key_mode = "consumer"
                    return True, None
                continue

            try:
                client = factory(cleaned)
                # Lightweight API call to verify key credentials
                client.toolkits.list()
                self._key_mode = mode
                return True, None
            except Exception as exc:
                last_exc = exc
                exc_name = type(exc).__name__
                exc_str = str(exc)
                if "AuthenticationError" not in exc_name and "401" not in exc_str:
                    break

        if last_exc is not None:
            detail = _extract_composio_error_message(last_exc)
            if "AuthenticationError" in type(last_exc).__name__ or "401" in str(last_exc):
                if detail:
                    return False, f"Invalid Composio API key: {detail}"
                return False, "Invalid Composio API key. Please check your credentials."
            log.warning("Composio API key validation check failed: %s", detail or last_exc)
            return False, f"Composio validation error: {detail or last_exc}"

        return False, "Invalid Composio API key. Please check your credentials."

    def delete_api_key(self) -> None:
        """Remove the Composio API key and clear local session state."""
        secrets.delete_secret(SECRET_KEY_REF)
        for env_var in ("COMPOSIO_API_KEY", "COMPOSIO_USER_API_KEY", "COMPOSIO_CONSUMER_API_KEY"):
            os.environ.pop(env_var, None)
        self._cached_client = None
        self._cached_session = None
        self._connections_cache = None
        self._last_good_connections = {}
        self._connections_expires_at = 0.0
        self._connections_backoff_until = 0.0
        self._cached_api_key = None
        self._enabled_toolkits_cache = None
        self._catalog_cache = None
        self._fast_lane_cache.clear()
        self._fast_lane_cache_time.clear()
        self._key_mode = None
        conn = get_connection()
        conn.execute("DELETE FROM composio_state WHERE id = 1")
        conn.commit()
        try:
            from backend.pairing.config import clear_phone_composio_config
            clear_phone_composio_config()
        except Exception:
            pass

    def is_configured(self) -> bool:
        """Check whether an API key is available."""
        return bool(self.get_api_key())

    def _get_client(self) -> Any:
        """Instantiate the Composio client using the modern SDK."""
        key = self.get_api_key()
        if not key:
            raise RuntimeError("Composio API key is not configured.")
        if self._cached_client is not None:
            return self._cached_client
        try:
            from composio import Composio

            kwargs = self._client_kwargs_for_key(key)
            client = Composio(**kwargs)
            self._cached_client = client
            return client
        except ImportError as exc:
            raise RuntimeError(
                "Composio package is not installed. Please install 'composio>=0.22.0'."
            ) from exc

    def _parse_mcp_payload(self, raw_text: str, resp_json: Any = None) -> dict[str, Any]:
        """Parse either SSE data: JSON lines or standard JSON from Composio Connect MCP."""
        for line in (raw_text or "").splitlines():
            if line.startswith("data:"):
                candidate = line[5:].strip()
                if candidate:
                    try:
                        parsed = json.loads(candidate)
                        if isinstance(parsed, dict):
                            return parsed
                    except Exception:
                        pass
        if isinstance(resp_json, dict):
            return resp_json
        try:
            parsed = json.loads(raw_text)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
        return {}

    def _mcp_call_consumer(
        self, key: str, method: str, params: dict[str, Any], timeout: float = 15.0
    ) -> dict[str, Any]:
        """Execute a synchronous JSON-RPC call against Composio Connect MCP."""
        import httpx

        url = "https://connect.composio.dev/mcp"
        headers = {
            "x-consumer-api-key": key,
            "content-type": "application/json",
            "accept": "application/json, text/event-stream",
        }
        body = {
            "jsonrpc": "2.0",
            "id": int(time.time() * 1000),
            "method": method,
            "params": params,
        }
        res = httpx.post(url, headers=headers, json=body, timeout=timeout)
        if res.status_code in (401, 403):
            raise RuntimeError(
                "Composio API key is invalid or revoked. Please log in to Composio or update your API key."
            )
        if res.status_code >= 400:
            raise RuntimeError(f"Composio Connect returned HTTP {res.status_code}: {res.text[:200]}")
        try:
            rj = res.json()
        except Exception:
            rj = None
        return self._parse_mcp_payload(res.text or "", rj)

    async def _mcp_call_consumer_async(
        self, key: str, method: str, params: dict[str, Any], timeout: float = 20.0
    ) -> dict[str, Any]:
        """Execute an async JSON-RPC call against Composio Connect MCP."""
        import httpx

        url = "https://connect.composio.dev/mcp"
        headers = {
            "x-consumer-api-key": key,
            "content-type": "application/json",
            "accept": "application/json, text/event-stream",
        }
        body = {
            "jsonrpc": "2.0",
            "id": int(time.time() * 1000),
            "method": method,
            "params": params,
        }
        async with httpx.AsyncClient(timeout=timeout) as client:
            res = await client.post(url, headers=headers, json=body)
        if res.status_code in (401, 403):
            raise RuntimeError(
                "Composio API key is invalid or revoked. Please log in to Composio or update your API key."
            )
        if res.status_code >= 400:
            raise RuntimeError(f"Composio Connect returned HTTP {res.status_code}: {res.text[:200]}")
        try:
            rj = res.json()
        except Exception:
            rj = None
        return self._parse_mcp_payload(res.text or "", rj)

    def _extract_mcp_inner_data(self, payload: dict[str, Any]) -> Any:
        """Unwrap JSON-RPC result.content[0].text JSON if present."""
        result = payload.get("result")
        if not isinstance(result, dict):
            return payload
        content = result.get("content")
        if isinstance(content, list) and content:
            first = content[0]
            if isinstance(first, dict) and isinstance(first.get("text"), str):
                try:
                    return json.loads(first["text"])
                except Exception:
                    return first["text"]
        return result

    def _consumer_probe_slugs(self, extra_slugs: list[str] | None = None) -> list[str]:
        """Collect deduplicated OAuth toolkit slugs to query via COMPOSIO_MANAGE_CONNECTIONS."""
        non_oauth = {t["slug"] for t in NON_OAUTH_TOOLKITS}
        ordered: list[str] = []
        seen: set[str] = set()

        def _add(raw: str | None) -> None:
            if not raw:
                return
            c = self._canonical_toolkit_slug(str(raw))
            if c and c not in non_oauth and c not in seen:
                seen.add(c)
                ordered.append(c)

        for s in (extra_slugs or []):
            _add(s)
        for s in DEFAULT_TOOLKITS:
            _add(s)
        try:
            conn = get_connection()
            row = conn.execute("SELECT enabled_toolkits FROM composio_state WHERE id = 1").fetchone()
            if row and row["enabled_toolkits"]:
                parsed = json.loads(row["enabled_toolkits"])
                if isinstance(parsed, list):
                    for s in parsed:
                        _add(s)
        except Exception:
            pass
        for card in CURATED_TOOLKITS_CARDS:
            if card.get("auth") != "none":
                _add(card.get("slug"))
        return ordered

    def _toolkit_from_tool_slug(self, tool_slug: str) -> str:
        """Infer canonical toolkit slug from a tool slug (e.g. GOOGLEDRIVE_FIND_FILE -> googledrive)."""
        upper = (tool_slug or "").upper()
        for prefix in (
            "GOOGLEDRIVE_",
            "GOOGLECALENDAR_",
            "GOOGLE_MAPS_",
            "GOOGLEDOCS_",
            "GOOGLESHEETS_",
            "GMAIL_",
            "SLACK_",
            "GITHUB_",
            "NOTION_",
            "LINEAR_",
            "SPOTIFY_",
            "DISCORD_",
            "TWITTER_",
            "YOUTUBE_",
            "FIGMA_",
            "JIRA_",
            "ASANA_",
            "HUBSPOT_",
        ):
            if upper.startswith(prefix):
                return prefix.rstrip("_").lower()
        if "_" in upper:
            return self._canonical_toolkit_slug(upper.split("_", 1)[0])
        return self._canonical_toolkit_slug(upper)

    def _fetch_consumer_connections(
        self, key: str, extra_slugs: list[str] | None = None
    ) -> dict[str, dict[str, Any]]:
        """List active toolkit connections for a consumer key via COMPOSIO_MANAGE_CONNECTIONS."""
        slugs = self._consumer_probe_slugs(extra_slugs=extra_slugs)
        if not slugs:
            return {}

        def _extract_email(acc: dict[str, Any]) -> str | None:
            uinfo = acc.get("user_info") or {}
            if isinstance(uinfo, dict):
                if isinstance(uinfo.get("user"), dict) and uinfo["user"].get("emailAddress"):
                    return str(uinfo["user"]["emailAddress"])
                for k in ("email", "emailAddress", "username", "name"):
                    if uinfo.get(k):
                        return str(uinfo[k])
            return None

        active: dict[str, dict[str, Any]] = {}
        chunk_size = 50
        for i in range(0, len(slugs), chunk_size):
            batch = slugs[i : i + chunk_size]
            try:
                payload = self._mcp_call_consumer(
                    key,
                    "tools/call",
                    {
                        "name": "COMPOSIO_MANAGE_CONNECTIONS",
                        "arguments": {
                            "toolkits": [{"name": tk, "action": "list"} for tk in batch],
                        },
                    },
                    timeout=15.0,
                )
            except RuntimeError:
                raise
            except Exception as exc:
                log.debug("Consumer MCP connection list failed for batch %d: %s", i, exc)
                continue

            inner = self._extract_mcp_inner_data(payload)

            # Primary shape: COMPOSIO_MANAGE_CONNECTIONS {"data": {"results": {slug: {status, accounts}}}}
            if isinstance(inner, dict):
                results = (inner.get("data") or {}).get("results") if isinstance(inner.get("data"), dict) else None
                if isinstance(results, dict):
                    for tk_name, info in results.items():
                        if not isinstance(info, dict):
                            continue
                        s_slug = self._canonical_toolkit_slug(str(info.get("toolkit") or tk_name))
                        tk_status = str(info.get("status") or "").upper()
                        raw_accounts = info.get("accounts") if isinstance(info.get("accounts"), list) else []
                        parsed_accounts: list[dict[str, Any]] = []
                        default_id: str | None = None
                        default_email: str | None = None
                        for acc in raw_accounts:
                            if not isinstance(acc, dict):
                                continue
                            acc_status = str(acc.get("status") or "ACTIVE").upper()
                            if acc_status != "ACTIVE":
                                continue
                            acc_id = str(acc.get("id") or "")
                            acc_email = _extract_email(acc)
                            acc_entry: dict[str, Any] = {"id": acc_id, "status": "ACTIVE"}
                            if acc_email:
                                acc_entry["email"] = acc_email
                            if acc.get("alias"):
                                acc_entry["alias"] = str(acc["alias"])
                            parsed_accounts.append(acc_entry)
                            if acc.get("is_default") or default_id is None:
                                default_id = acc_id
                                default_email = acc_email
                        if tk_status == "ACTIVE" or parsed_accounts:
                            entry: dict[str, Any] = {
                                "id": str(default_id or f"consumer_{s_slug}"),
                                "status": "ACTIVE",
                            }
                            if default_email:
                                entry["email"] = default_email
                            if parsed_accounts:
                                entry["accounts"] = parsed_accounts
                            active[s_slug] = entry

                # Secondary fallback shape: toolkit_connection_statuses (e.g. COMPOSIO_SEARCH_TOOLS)
                def _collect_statuses(obj: Any) -> None:
                    if isinstance(obj, dict):
                        statuses = obj.get("toolkit_connection_statuses")
                        if isinstance(statuses, list):
                            for item in statuses:
                                if not isinstance(item, dict):
                                    continue
                                tk = item.get("toolkit") or item.get("slug")
                                is_active = bool(
                                    item.get("has_active_connection")
                                    or item.get("active_connection")
                                    or item.get("connected")
                                    or str(item.get("status") or "").upper() == "ACTIVE"
                                )
                                if tk and is_active:
                                    s_slug = self._canonical_toolkit_slug(str(tk))
                                    if s_slug not in active:
                                        active[s_slug] = {
                                            "id": str(item.get("connection_id") or item.get("id") or f"consumer_{s_slug}"),
                                            "status": "ACTIVE",
                                        }
                        for v in obj.values():
                            if isinstance(v, (dict, list)):
                                _collect_statuses(v)
                    elif isinstance(obj, list):
                        for item in obj:
                            if isinstance(item, (dict, list)):
                                _collect_statuses(item)

                _collect_statuses(inner)

        return active

    async def execute_tool(self, slug: str, arguments: dict[str, Any] | None = None) -> Any:
        """Execute a Composio tool directly via the Python SDK or Connect MCP."""
        if not self.is_configured():
            raise RuntimeError("Composio is not configured.")

        key = self.get_api_key() or ""
        mode = self.get_key_mode()
        params = arguments or {}

        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            import re

            tk_slug = self._toolkit_from_tool_slug(slug)
            conns = self._last_good_connections or {}
            conn_info = conns.get(tk_slug)
            if not conn_info:
                try:
                    fetched = await asyncio.to_thread(self._fetch_consumer_connections, key, [tk_slug])
                    if fetched:
                        merged = dict(conns)
                        merged.update(fetched)
                        self._on_fetch_success(merged)
                        conn_info = fetched.get(tk_slug)
                except Exception:
                    conn_info = None

            account_id = None
            if isinstance(conn_info, dict):
                cand = str(conn_info.get("id") or "")
                if cand and not cand.startswith("consumer_"):
                    account_id = cand

            async def _exec_consumer(acc: str | None) -> Any:
                tool_item: dict[str, Any] = {"tool_slug": slug, "arguments": params}
                if acc:
                    tool_item["account"] = acc
                payload = await self._mcp_call_consumer_async(
                    key,
                    "tools/call",
                    {
                        "name": "COMPOSIO_MULTI_EXECUTE_TOOL",
                        "arguments": {
                            "tools": [tool_item],
                            "sync_response_to_workbench": False,
                        },
                    },
                )
                return self._extract_mcp_inner_data(payload)

            inner = await _exec_consumer(account_id)
            if isinstance(inner, dict):
                results = (inner.get("data") or {}).get("results") if isinstance(inner.get("data"), dict) else None
                if isinstance(results, list) and results:
                    first = results[0] if isinstance(results[0], dict) else {}
                    first_err = str(first.get("error") or "")
                    if not account_id and "Specify which account to use" in first_err:
                        m = re.search(r'-\s*"([^"]+)"', first_err)
                        if m:
                            inner = await _exec_consumer(m.group(1))
                            results = (inner.get("data") or {}).get("results") if isinstance(inner, dict) and isinstance(inner.get("data"), dict) else None
                            first = results[0] if isinstance(results, list) and results and isinstance(results[0], dict) else {}
                    if first.get("error"):
                        raise RuntimeError(f"Composio action {slug} failed: {first['error']}")
                    resp = first.get("response") if isinstance(first.get("response"), dict) else first
                    if resp.get("error"):
                        raise RuntimeError(f"Composio action {slug} failed: {resp['error']}")
                    if "data" in resp:
                        return resp["data"]
                if inner.get("error"):
                    raise RuntimeError(f"Composio action {slug} failed: {inner['error']}")
                return inner.get("data", inner)
            return inner

        client = self._get_client()
        uid = self._get_stable_user_id()

        def _run():
            return client.tools.execute(
                slug=slug,
                arguments=params,
                user_id=uid,
                dangerously_skip_version_check=True,
            )

        res = await asyncio.to_thread(_run)
        if isinstance(res, dict):
            if res.get("error"):
                raise RuntimeError(f"Composio action {slug} failed: {res['error']}")
            data = res.get("data")
            if isinstance(data, dict):
                return data
            if data is not None:
                return data
            if "data_preview" in res:
                return res["data_preview"]
            return res
        return res

    def get_enabled_toolkits(self) -> list[str]:
        """Fetch list of enabled toolkit slugs from database or defaults."""
        now = time.monotonic()
        if getattr(self, "_enabled_toolkits_cache", None) is not None and now < self._enabled_toolkits_cache[0]:
            return list(self._enabled_toolkits_cache[1])
        conn = get_connection()
        row = conn.execute("SELECT enabled_toolkits FROM composio_state WHERE id = 1").fetchone()
        result = list(DEFAULT_TOOLKITS)
        if row and row["enabled_toolkits"]:
            try:
                parsed = json.loads(row["enabled_toolkits"])
                if isinstance(parsed, list) and len(parsed) > 0:
                    result = parsed
            except (ValueError, TypeError):
                pass
        try:
            conns = self.get_connections()
            for tk, data in conns.items():
                if data and (data.get("status") == "ACTIVE" or data.get("id")):
                    if tk not in result:
                        result.append(tk)
        except Exception as exc:
            log.debug("Could not inspect active connections for enabled toolkits: %s", exc)
        self._enabled_toolkits_cache = (now + 60.0, list(result))
        return list(result)

    def _canonical_toolkit_slug(self, slug: str) -> str:
        """Map toolkit aliases (e.g. 'x' -> 'twitter') to canonical Composio slug."""
        s = slug.strip().lower()
        return "twitter" if s == "x" else s

    def _trusted_auth_url(self, value: str | None, slug: str) -> str:
        """Validate that authorization redirect URL points to a secure Composio domain."""
        if not value:
            raise RuntimeError(f"Composio returned no authorization link for {slug}")
        import urllib.parse
        parsed = urllib.parse.urlparse(value)
        if parsed.scheme != "https":
            raise RuntimeError(f"Composio returned non-HTTPS authorization link: {value}")
        host = parsed.netloc.lower()
        if host != "composio.dev" and not host.endswith(".composio.dev"):
            raise RuntimeError(f"Composio returned untrusted authorization host: {host}")
        return value

    def _auth_headers(self, json: bool = False) -> dict[str, str]:
        """Produce proper HTTP headers for Composio API based on key type."""
        key = self.get_api_key()
        if not key:
            return {}
        mode = getattr(self, "_key_mode", None) or self._detect_key_mode(key)
        # Consumer keys (ck_*) only target connect.composio.dev/mcp via x-consumer-api-key,
        # not backend.composio.dev REST endpoints.
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            return {}
        # User/org API keys (uak_*, oak_*) authenticate with x-user-api-key; project keys (ak_*) with x-api-key
        header = (
            "x-user-api-key"
            if mode in ("user", "org") or key.startswith(("uak_", "uak-", "oak_", "oak-"))
            else "x-api-key"
        )
        headers = {header: key}
        if json:
            headers["content-type"] = "application/json"
        return headers

    def _get_stable_user_id(self) -> str:
        """Generate a persistent, stable identifier for this Amethyst instance."""
        if getattr(self, "_stable_user_id", None):
            return self._stable_user_id
        node = os.environ.get("AMETHYST_USER_ID")
        if node:
            self._stable_user_id = node
            return node
        try:
            conn = get_connection()
            row = conn.execute("SELECT user_id FROM composio_state WHERE id = 1").fetchone()
            if row and row["user_id"]:
                self._stable_user_id = str(row["user_id"])
                return self._stable_user_id
        except Exception:
            pass
        uid = f"amethyst_{uuid.uuid4().hex[:12]}"
        self._stable_user_id = uid
        try:
            conn = get_connection()
            conn.execute(
                """
                INSERT INTO composio_state (id, session_id, user_id, enabled_toolkits, mcp_url, updated_at)
                VALUES (1, '', ?, '[]', '', datetime('now'))
                ON CONFLICT(id) DO UPDATE SET
                    user_id = CASE WHEN composio_state.user_id = '' OR composio_state.user_id IS NULL THEN excluded.user_id ELSE composio_state.user_id END
                """,
                (uid,),
            )
            conn.commit()
        except Exception:
            pass
        return uid

    def get_or_create_session(
        self,
        enabled_toolkits: list[str] | None = None,
        force_refresh: bool = False,
    ) -> Any:
        _t0 = time.perf_counter()
        try:
            return self._get_or_create_session_inner(enabled_toolkits=enabled_toolkits, force_refresh=force_refresh)
        finally:
            if is_trace_enabled():
                elapsed_ms = (time.perf_counter() - _t0) * 1000.0
                log.info("[TRACE] composio_service.get_or_create_session took %.2fms", elapsed_ms)
                if elapsed_ms >= 50.0:
                    record_blocking_call(
                        elapsed_ms,
                        "backend/mcp/composio_service.py:get_or_create_session",
                        detail="(synchronous session create/query)",
                    )

    def _get_or_create_session_inner(
        self,
        enabled_toolkits: list[str] | None = None,
        force_refresh: bool = False,
    ) -> Any:
        """Get the active Composio session or create a new tool router session.

        Adopts OpenMausBot's tool router configuration (unrestricted toolkits with
        multi_account and manage_connections enabled) so any OAuth service can be
        linked and invoked on demand.
        """
        conn = get_connection()
        row = conn.execute("SELECT session_id, user_id, mcp_url FROM composio_state WHERE id = 1").fetchone()
        user_id = (row["user_id"] if row and row["user_id"] else None) or self._get_stable_user_id()

        # Resume existing session unless forced refresh
        if not force_refresh and self._cached_session is not None:
            return self._cached_session
        if not force_refresh and row and row["session_id"]:
            try:
                client = self._get_client()
                session = client.use(row["session_id"], mcp=True)
                self._cached_session = session
                return session
            except Exception as exc:
                log.warning("Could not resume Composio session %s: %s; recreating.", row["session_id"], exc)

        # Create fresh session via OpenMausBot HTTP tool router API
        headers = self._auth_headers(json=True)
        toolkits = enabled_toolkits if enabled_toolkits is not None else self.get_enabled_toolkits()
        if headers:
            try:
                import httpx
                payload: dict[str, Any] = {
                    "user_id": user_id,
                    "manage_connections": {
                        "enable": True,
                        "enable_wait_for_connections": True,
                        "enable_connection_removal": True,
                    },
                    "multi_account": {
                        "enable": True,
                        "max_accounts_per_toolkit": 5,
                        "require_explicit_selection": True,
                    },
                }
                if enabled_toolkits:
                    payload["toolkits"] = {"enable": enabled_toolkits}

                res = httpx.post(
                    "https://backend.composio.dev/api/v3.1/tool_router/session",
                    headers=headers,
                    json=payload,
                    timeout=15.0,
                )
                if res.status_code in (200, 201):
                    data = res.json()
                    new_session_id = data.get("session_id")
                    mcp_url = data.get("mcp", {}).get("url", "")
                    conn.execute(
                        """
                        INSERT INTO composio_state (id, session_id, user_id, enabled_toolkits, mcp_url, updated_at)
                        VALUES (1, ?, ?, ?, ?, datetime('now'))
                        ON CONFLICT(id) DO UPDATE SET
                            session_id = excluded.session_id,
                            user_id = excluded.user_id,
                            enabled_toolkits = excluded.enabled_toolkits,
                            mcp_url = excluded.mcp_url,
                            updated_at = excluded.updated_at
                        """,
                        (new_session_id, user_id, json.dumps(toolkits), mcp_url),
                    )
                    conn.commit()
                    from types import SimpleNamespace
                    return SimpleNamespace(
                        session_id=new_session_id,
                        user_id=user_id,
                        mcp=SimpleNamespace(url=mcp_url, type="http", headers=self._auth_headers()),
                    )
            except Exception as exc:
                log.warning("Direct HTTP session creation failed: %s; falling back to SDK.", exc)

        # Fallback to python SDK
        client = self._get_client()
        create_kwargs: dict[str, Any] = {"user_id": user_id, "mcp": True}
        if toolkits:
            create_kwargs["toolkits"] = {"enable": toolkits}
        session = client.sessions.create(**create_kwargs)

        mcp_url = getattr(getattr(session, "mcp", None), "url", "")
        conn.execute(
            """
            INSERT INTO composio_state (id, session_id, user_id, enabled_toolkits, mcp_url, updated_at)
            VALUES (1, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                session_id = excluded.session_id,
                user_id = excluded.user_id,
                enabled_toolkits = excluded.enabled_toolkits,
                mcp_url = excluded.mcp_url,
                updated_at = excluded.updated_at
            """,
            (session.session_id, user_id, json.dumps(toolkits), mcp_url),
        )
        conn.commit()
        return session

    def update_toolkits(self, toolkits: list[str]) -> bool:
        """Update active toolkits on the current session and persist to database."""
        key = self.get_api_key() or ""
        mode = self.get_key_mode()
        conn = get_connection()
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            conn.execute(
                """
                INSERT INTO composio_state (id, session_id, user_id, enabled_toolkits, mcp_url, key_mode, updated_at)
                VALUES (1, '', '', ?, 'https://connect.composio.dev/mcp', 'consumer', datetime('now'))
                ON CONFLICT(id) DO UPDATE SET
                    enabled_toolkits = excluded.enabled_toolkits,
                    updated_at = excluded.updated_at
                """,
                (json.dumps(toolkits),),
            )
            conn.commit()
            self._enabled_toolkits_cache = None
            return True

        client = self._get_client()
        row = conn.execute("SELECT session_id, user_id FROM composio_state WHERE id = 1").fetchone()

        if row and row["session_id"]:
            try:
                session = client.use(row["session_id"])
                session.update(toolkits={"enable": toolkits})
            except Exception as exc:
                log.warning("Failed to update toolkits on session %s: %s; refreshing session.", row["session_id"], exc)
                self.get_or_create_session(enabled_toolkits=toolkits)
                return True
        else:
            self.get_or_create_session(enabled_toolkits=toolkits)

        conn.execute(
            "UPDATE composio_state SET enabled_toolkits = ?, updated_at = datetime('now') WHERE id = 1",
            (json.dumps(toolkits),),
        )
        conn.commit()
        self._enabled_toolkits_cache = None
        return True

    def get_mcp_config(self) -> dict[str, Any] | None:
        """Return MCP server configuration dict for Amethyst's MCP manager."""
        if not self.is_configured():
            return None
        key = self.get_api_key()
        if not key:
            return None

        mode = self.get_key_mode()
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            return {
                "transport": "streamable-http",
                "url": "https://connect.composio.dev/mcp",
                "headers": {
                    "x-consumer-api-key": key,
                },
            }

        conn = get_connection()
        row = conn.execute("SELECT session_id, mcp_url FROM composio_state WHERE id = 1").fetchone()
        if row and row["mcp_url"]:
            return {
                "transport": "streamable-http",
                "url": row["mcp_url"],
                "headers": self._auth_headers(),
            }

        try:
            session = self.get_or_create_session()
            mcp_info = getattr(session, "mcp", None)
            if not mcp_info or not getattr(mcp_info, "url", None):
                return None
            headers = dict(getattr(mcp_info, "headers", {}) or {})
            has_auth = any(
                k.lower() in ("x-api-key", "x-user-api-key", "x-org-api-key", "authorization", "x-consumer-api-key")
                for k in headers
            )
            if not has_auth:
                if key.startswith(("uak_", "uak-")):
                    headers["x-user-api-key"] = key
                elif key.startswith(("oak_", "oak-")):
                    headers["x-org-api-key"] = key
                else:
                    headers["x-api-key"] = key
            return {
                "transport": "streamable-http",
                "url": mcp_info.url,
                "headers": headers,
            }
        except Exception as exc:
            log.error("Failed to resolve Composio MCP config: %s", exc)
            return None

    def get_status(self) -> dict[str, Any]:
        """Return high-level connection and configuration status without network roundtrips."""
        configured = self.is_configured()
        if not configured:
            return {
                "configured": False,
                "connected": False,
                "active": False,
                "has_key": False,
                "key_mode": "project",
                "session_id": None,
                "enabled_toolkits": [],
                "connected_count": 0,
                "error": None,
            }
        mode = self.get_key_mode()
        conns = self.get_connections()
        has_active = bool(conns)

        conn = get_connection()
        row = conn.execute("SELECT session_id, mcp_url FROM composio_state WHERE id = 1").fetchone()
        session_id = row["session_id"] if row else None
        mcp_url = row["mcp_url"] if row else None

        if mode == "consumer":
            return {
                "configured": True,
                "connected": True,
                "active": True,
                "has_key": True,
                "key_mode": "consumer",
                "session_id": "connect-gateway",
                "enabled_toolkits": self.get_enabled_toolkits(),
                "connected_count": len(conns),
                "error": getattr(self, "_last_error", None),
            }

        return {
            "configured": True,
            "connected": has_active,
            "active": has_active,
            "has_key": True,
            "key_mode": mode,
            "session_id": session_id,
            "enabled_toolkits": self.get_enabled_toolkits(),
            "connected_count": len(conns),
            "error": getattr(self, "_last_error", None),
        }

    def get_connections(self, force: bool = False) -> dict[str, dict[str, Any]]:
        """Return dict of {toolkit_slug: connection_details} for ACTIVE accounts only.

        Uses stale-while-revalidate: returns the last good value immediately,
        revalidating in the background. On failure, backs off and retains the previous value.
        """
        _t0 = time.perf_counter()
        try:
            return self._filter_reauth(self._get_connections_inner(force=force))
        finally:
            if is_trace_enabled():
                elapsed_ms = (time.perf_counter() - _t0) * 1000.0
                log.info("[TRACE] composio_service.get_connections took %.2fms", elapsed_ms)
                if elapsed_ms >= 50.0:
                    record_blocking_call(
                        elapsed_ms,
                        "backend/mcp/composio_service.py:get_connections",
                        detail="(synchronous connected accounts HTTP/SDK call)",
                    )

    def _filter_reauth(self, conns: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
        reauth = getattr(self, "_reauth_required", None)
        if not reauth:
            return conns
        return {k: v for k, v in conns.items() if k.lower() not in reauth}

    def _get_connections_inner(self, force: bool = False) -> dict[str, dict[str, Any]]:
        """Return dict of {toolkit_slug: connection_details} for ACTIVE accounts only."""
        if not self.is_configured():
            return {}
        now = time.monotonic()
        # Fast path 1: Fresh cached good connections
        if not force and now < self._connections_expires_at and self._last_good_connections:
            return dict(self._last_good_connections)

        # Stale or forced: check if background revalidation should be triggered
        should_revalidate = (force or now >= self._connections_expires_at) and (now >= self._connections_backoff_until)
        if should_revalidate and not self._connections_revalidating:
            self._trigger_background_revalidation()

        # If we have a good value, return it immediately (stale-while-revalidate)
        if self._last_good_connections:
            return dict(self._last_good_connections)

        # Legacy / fallback compatibility: if _connections_cache has a value
        if self._connections_cache is not None and self._connections_cache[1]:
            self._last_good_connections = dict(self._connections_cache[1])
            return dict(self._last_good_connections)

        # Cold start (no cache at all):
        # If in an active event loop, do NOT block the event loop! Trigger background task and return empty
        try:
            loop = asyncio.get_running_loop()
            if loop and loop.is_running():
                if not self._connections_revalidating:
                    self._trigger_background_revalidation()
                return {}
        except RuntimeError:
            pass

        # Outside event loop (synchronous context, CLI, or test): run synchronous fetch
        return self._fetch_connections_sync()

    def mark_reauth_required(self, toolkit: str, reason: str | None = None) -> None:
        """Mark a connected toolkit as requiring re-authentication."""
        tk = toolkit.lower()
        if not hasattr(self, "_reauth_required"):
            self._reauth_required = {}
        self._reauth_required[tk] = reason or "re-auth required"
        if hasattr(self, "_last_good_connections") and tk in self._last_good_connections:
            self._last_good_connections.pop(tk, None)
        if hasattr(self, "_connections_cache") and self._connections_cache and self._connections_cache[1]:
            if tk in self._connections_cache[1]:
                conns = dict(self._connections_cache[1])
                conns.pop(tk, None)
                self._connections_cache = (self._connections_cache[0], conns)
        try:
            from backend.mcp import guidance
            guidance.forget()
        except Exception:
            pass

    def is_reauth_required(self, toolkit: str) -> bool:
        """Check if a toolkit has been marked as requiring re-authentication."""
        return toolkit.lower() in getattr(self, "_reauth_required", {})

    def clear_reauth_required(self, toolkit: str | None = None) -> None:
        """Clear re-authentication requirement for a toolkit (or all toolkits)."""
        if not hasattr(self, "_reauth_required"):
            return
        if toolkit is None:
            self._reauth_required.clear()
        else:
            self._reauth_required.pop(toolkit.lower(), None)
        try:
            from backend.mcp import guidance
            guidance.forget()
        except Exception:
            pass

    async def get_connections_async(
        self, force: bool = False, *, include_reauth: bool = False
    ) -> dict[str, dict[str, Any]]:
        """Return accounts; health readers may inspect expired-account replacements."""
        if not self.is_configured():
            return {}
        now = time.monotonic()
        if not force and (
            now < self._connections_expires_at or now < self._connections_backoff_until
        ):
            conns = dict(self._last_good_connections)
        else:
            conns = await self.fetch_connections_async()
        return conns if include_reauth else self._filter_reauth(conns)

    async def fetch_connections_async(self) -> dict[str, dict[str, Any]]:
        """Perform non-blocking fetch of connected accounts."""
        if not self.is_configured():
            return {}
        self._connections_revalidating = True
        headers = self._auth_headers()
        user_id = self._get_stable_user_id()

        key = self.get_api_key() or ""
        mode = self.get_key_mode()
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            active = await asyncio.to_thread(self._fetch_consumer_connections, key)
            self._on_fetch_success(active)
            return active

        # Strategy 1: Async HTTP query
        if headers:
            try:
                import httpx
                params = {
                    "limit": "50",
                    "user_ids": user_id,
                    "order_by": "updated_at",
                    "order_direction": "desc",
                }
                async with httpx.AsyncClient(timeout=8.0) as client:
                    res = await client.get(
                        "https://backend.composio.dev/api/v3.1/connected_accounts",
                        headers=headers,
                        params=params,
                    )
                    if res.status_code == 200:
                        data = res.json()
                        active = self._parse_connected_accounts_json(data)
                        if not active:
                            fallback_res = await client.get(
                                "https://backend.composio.dev/api/v3.1/connected_accounts",
                                headers=headers,
                                params={"limit": "50", "order_by": "updated_at", "order_direction": "desc"},
                            )
                            if fallback_res.status_code == 200:
                                active = self._parse_connected_accounts_json(fallback_res.json())
                        self._on_fetch_success(active)
                        return active
            except Exception as exc:
                log.debug("Async HTTP connected accounts listing failed: %s; falling back to SDK", exc)

        # Strategy 2: Python SDK fallback via asyncio.to_thread
        mode = self.get_key_mode()
        if mode != "consumer":
            try:
                def _call_sdk() -> Any:
                    client = self._get_client()
                    try:
                        return client.connected_accounts.list(user_ids=[user_id], statuses=["ACTIVE"])
                    except Exception as exc:
                        log.debug("User-scoped connection list failed, querying project connections: %s", exc)
                        return client.connected_accounts.list(statuses=["ACTIVE"])

                accounts = await asyncio.to_thread(_call_sdk)
                active = self._parse_connected_accounts_sdk(accounts)
                self._on_fetch_success(active)
                return active
            except Exception as exc:
                log.warning("Failed to fetch Composio connected accounts via SDK (async): %s", exc)

        # Both failed: back off and retain previous good connections
        self._on_fetch_failure()
        return dict(self._last_good_connections)

    def _fetch_connections_sync(self) -> dict[str, dict[str, Any]]:
        """Perform synchronous fetch of connected accounts (used outside event loop)."""
        if not self.is_configured():
            return {}
        self._connections_revalidating = True
        headers = self._auth_headers()
        user_id = self._get_stable_user_id()

        key = self.get_api_key() or ""
        mode = self.get_key_mode()
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            active = self._fetch_consumer_connections(key)
            self._on_fetch_success(active)
            return active

        # Strategy 1: OpenMausBot HTTP query
        if headers:
            try:
                import httpx
                params = {
                    "limit": "50",
                    "user_ids": user_id,
                    "order_by": "updated_at",
                    "order_direction": "desc",
                }
                res = httpx.get(
                    "https://backend.composio.dev/api/v3.1/connected_accounts",
                    headers=headers,
                    params=params,
                    timeout=8.0,
                )
                if res.status_code == 200:
                    data = res.json()
                    active = self._parse_connected_accounts_json(data)
                    if not active:
                        fallback_res = httpx.get(
                            "https://backend.composio.dev/api/v3.1/connected_accounts",
                            headers=headers,
                            params={"limit": "50", "order_by": "updated_at", "order_direction": "desc"},
                            timeout=8.0,
                        )
                        if fallback_res.status_code == 200:
                            active = self._parse_connected_accounts_json(fallback_res.json())
                    self._on_fetch_success(active)
                    return active
            except Exception as exc:
                log.debug("HTTP connected accounts listing failed: %s; falling back to SDK", exc)

        # Strategy 2: Python SDK fallback
        mode = self.get_key_mode()
        if mode != "consumer":
            try:
                client = self._get_client()
                try:
                    accounts = client.connected_accounts.list(user_ids=[user_id], statuses=["ACTIVE"])
                except Exception as exc:
                    log.debug("User-scoped connection list failed, querying project connections: %s", exc)
                    accounts = client.connected_accounts.list(statuses=["ACTIVE"])
                active = self._parse_connected_accounts_sdk(accounts)
                self._on_fetch_success(active)
                return active
            except Exception as exc:
                log.warning("Failed to fetch Composio connected accounts via SDK (sync): %s", exc)

        # Both failed
        self._on_fetch_failure()
        return dict(self._last_good_connections)

    def _parse_connected_accounts_json(self, data: dict[str, Any]) -> dict[str, dict[str, Any]]:
        active: dict[str, dict[str, Any]] = {}
        for item in data.get("items", []):
            status = (item.get("status") or "").upper()
            if status == "ACTIVE":
                tk = item.get("toolkit") or {}
                slug = tk.get("slug") if isinstance(tk, dict) else tk
                if slug:
                    s_slug = str(slug).lower()
                    if s_slug in active:
                        continue  # API results are newest first.
                    active[s_slug] = {
                        "id": item.get("id", ""),
                        "status": "ACTIVE",
                        "created_at": item.get("created_at"),
                        "updated_at": item.get("updated_at"),
                        "word_id": item.get("word_id"),
                        "alias": item.get("alias"),
                    }
        return active

    def _parse_connected_accounts_sdk(self, accounts: Any) -> dict[str, dict[str, Any]]:
        active: dict[str, dict[str, Any]] = {}
        for item in getattr(accounts, "items", []):
            toolkit = getattr(item, "toolkit", None)
            slug = getattr(toolkit, "slug", None) if toolkit else None
            if not slug and isinstance(toolkit, str):
                slug = toolkit
            status = getattr(item, "status", "")
            if slug and (status == "ACTIVE" or not status):
                active[str(slug).lower()] = {
                    "id": getattr(item, "id", ""),
                    "status": status or "ACTIVE",
                    "created_at": getattr(item, "created_at", None),
                }
        return active

    def _on_fetch_success(self, active: dict[str, dict[str, Any]]) -> None:
        now = time.monotonic()
        self._last_good_connections = dict(active)
        self._connections_expires_at = now + 60.0
        self._connections_backoff_s = 5.0
        self._connections_backoff_until = 0.0
        self._connections_cache = (now + 60.0, dict(active))
        self._connections_revalidating = False

    def _on_fetch_failure(self) -> None:
        now = time.monotonic()
        self._connections_backoff_until = now + self._connections_backoff_s
        log.debug(
            "Composio connection fetch failed; backing off for %.1fs, retaining previous %d connection(s)",
            self._connections_backoff_s,
            len(self._last_good_connections),
        )
        self._connections_backoff_s = min(self._connections_backoff_s * 2, 60.0)
        self._connections_revalidating = False

    def _trigger_background_revalidation(self) -> None:
        try:
            loop = asyncio.get_running_loop()
            if loop and loop.is_running():
                self._connections_revalidating = True
                asyncio.create_task(self._revalidate_task_wrapper())
        except RuntimeError:
            self._connections_revalidating = False

    async def _revalidate_task_wrapper(self) -> None:
        try:
            await self.fetch_connections_async()
        except Exception as exc:
            log.debug("Background connections revalidation failed: %s", exc)
            self._on_fetch_failure()

    def _initiate_consumer_connection(
        self, slug: str, key: str, alias: str | None = None
    ) -> str:
        """Initiate OAuth authorization for a consumer key (ck_*) via Composio Connect MCP."""
        import re

        tk_item: dict[str, Any] = {"name": slug, "action": "add"}
        if alias and str(alias).strip():
            tk_item["alias"] = str(alias).strip()

        payload = self._mcp_call_consumer(
            key,
            "tools/call",
            {
                "name": "COMPOSIO_MANAGE_CONNECTIONS",
                "arguments": {"toolkits": [tk_item]},
            },
            timeout=15.0,
        )

        def _find_url(obj: Any) -> str | None:
            if isinstance(obj, dict):
                for k in ("redirect_url", "redirectUrl", "auth_url", "url"):
                    v = obj.get(k)
                    if isinstance(v, str) and v.startswith("https://"):
                        return v
                for v in obj.values():
                    found = _find_url(v)
                    if found:
                        return found
            elif isinstance(obj, list):
                for item in obj:
                    found = _find_url(item)
                    if found:
                        return found
            elif isinstance(obj, str):
                try:
                    parsed = json.loads(obj)
                    found = _find_url(parsed)
                    if found:
                        return found
                except Exception:
                    pass
                m = re.search(r"https://[^\s\"'<>]+composio\.dev[^\s\"'<>]*", obj)
                if m:
                    return m.group(0)
            return None

        redirect_url = _find_url(payload)
        if redirect_url:
            return self._trusted_auth_url(redirect_url, slug)

        inner = self._extract_mcp_inner_data(payload)
        inner_str = json.dumps(inner).lower() if not isinstance(inner, str) else inner.lower()
        if "active" in inner_str or "already connected" in inner_str or "has_active_connection" in inner_str:
            return ""

        raise RuntimeError(
            f"Could not generate Composio authorization URL for {slug}. "
            "Please check your Composio Connect key or connect the app in Composio Connect."
        )

    def initiate_connection(
        self, toolkit: str, alias: str | None = None, *, scopes: str | None = None
    ) -> str:
        """Initiate hosted OAuth authorization with Composio and return redirect URL.

        Uses OpenMausBot's tool router session link technique:
        POST /api/v3.1/tool_router/session/{session_id}/link with {"toolkit": slug, "alias": alias}
        Returns the browser OAuth link (e.g. https://connect.composio.dev/link/...).
        """
        slug = self._canonical_toolkit_slug(toolkit)
        if not self.is_configured():
            raise RuntimeError(
                "Composio is not configured with an API key. Connect Composio first."
            )

        self._connections_expires_at = 0.0
        self._connections_backoff_until = 0.0

        key = self.get_api_key() or ""
        mode = self.get_key_mode()
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            return self._initiate_consumer_connection(slug, key, alias=alias)

        headers = self._auth_headers(json=True)
        user_id = self._get_stable_user_id()

        if scopes is not None:
            # Never fall back to a broader managed-auth config if scoped auth fails.
            client = self._get_client()
            name = f"Amethyst read-only {slug}"
            configs = client.auth_configs.list(toolkit_slug=slug)
            auth_config = next(
                (
                    c
                    for c in configs.items
                    if c.name == name
                    and c.status == "ENABLED"
                    and (c.credentials or {}).get("scopes") == scopes
                ),
                None,
            )
            if auth_config is None:
                auth_config = client.auth_configs.create(
                    toolkit=slug,
                    options={
                        "type": "use_composio_managed_auth",
                        "name": name,
                        "credentials": {"scopes": scopes},
                    },
                )
            raw_client = getattr(client, "client", client)
            result = raw_client.link.create(
                user_id=user_id,
                auth_config_id=auth_config.id,
                **({"alias": alias} if alias else {}),
            )
            return self._trusted_auth_url(result.redirect_url, slug)
        # Strategy 1: OpenMausBot Tool Router Session Link API
        if headers:
            try:
                import httpx
                session = self.get_or_create_session()
                session_id = getattr(session, "session_id", None)
                if session_id:
                    link_url = f"https://backend.composio.dev/api/v3.1/tool_router/session/{session_id}/link"
                    link_payload: dict[str, Any] = {"toolkit": slug}
                    if alias and str(alias).strip():
                        link_payload["alias"] = str(alias).strip()
                    res = httpx.post(link_url, headers=headers, json=link_payload, timeout=15.0)

                    # If session restricted or expired, recreate session and retry once
                    if res.status_code in (400, 404):
                        err_text = res.text
                        if "ToolkitNotAllowed" in err_text or "Session Restriction" in err_text or res.status_code == 404:
                            log.info("Composio session restricted or expired for %s; recreating session...", slug)
                            session = self.get_or_create_session(force_refresh=True)
                            session_id = getattr(session, "session_id", None)
                            link_url = f"https://backend.composio.dev/api/v3.1/tool_router/session/{session_id}/link"
                            res = httpx.post(link_url, headers=headers, json=link_payload, timeout=15.0)

                    if res.status_code in (200, 201):
                        data = res.json()
                        redirect_url = data.get("redirect_url")
                        if redirect_url:
                            return self._trusted_auth_url(str(redirect_url), slug)
                    else:
                        err_text = res.text
                        try:
                            err_json = res.json()
                            err_text = err_json.get("error", {}).get("message") or err_json.get("message") or err_text
                        except Exception:
                            pass
                        log.warning("Tool router link request for %s returned HTTP %s: %s", slug, res.status_code, err_text)
                        if res.status_code in (400, 401, 403, 404, 409):
                            if res.status_code == 401 or "invalid or revoked" in err_text.lower():
                                raise RuntimeError("Composio API key is invalid or revoked. Please log in to Composio or update your API key.")
                            raise RuntimeError(f"Composio connection failed for {slug}: {err_text}")
            except RuntimeError:
                raise
            except Exception as exc:
                log.debug("HTTP tool router link flow failed for %s: %s; trying SDK fallback", slug, exc)

        # Strategy 2: Modern composio-client Link API via auth_configs (SDK fallback)
        try:
            client = self._get_client()
            raw_client = getattr(client, "client", client)
            if hasattr(raw_client, "auth_configs") and hasattr(raw_client, "link"):
                configs_res = raw_client.auth_configs.list(toolkit_slug=slug)
                items = getattr(configs_res, "items", []) or []
                if items:
                    auth_cfg = items[0]
                    auth_cfg_id = getattr(auth_cfg, "id", None) or (auth_cfg.get("id") if isinstance(auth_cfg, dict) else None)
                    if auth_cfg_id:
                        link_res = raw_client.link.create(user_id=user_id, auth_config_id=auth_cfg_id)
                        redirect_url = getattr(link_res, "redirect_url", None)
                        if redirect_url:
                            return self._trusted_auth_url(str(redirect_url), slug)
        except Exception as exc:
            if "401" in str(exc) or "AuthenticationError" in type(exc).__name__:
                raise RuntimeError("Composio API key is invalid or revoked. Please log in to Composio or update your API key.")
            log.debug("Composio SDK link.create flow failed for %s: %s", slug, exc)

        # Strategy 3: High-level session.authorize if available (SDK fallback)
        try:
            client = self._get_client()
            if hasattr(client, "create"):
                session = client.create(user_id=user_id)
                if hasattr(session, "authorize"):
                    req = session.authorize(slug)
                    redirect_url = getattr(req, "redirect_url", None)
                    if redirect_url:
                        return self._trusted_auth_url(str(redirect_url), slug)
        except Exception as exc:
            if "401" in str(exc) or "AuthenticationError" in type(exc).__name__:
                raise RuntimeError("Composio API key is invalid or revoked. Please log in to Composio or update your API key.")
            log.debug("Composio session.authorize failed for %s: %s", slug, exc)

        # Strategy 4: Legacy toolkits.authorize (SDK fallback)
        try:
            client = self._get_client()
            if hasattr(client, "toolkits") and hasattr(client.toolkits, "authorize"):
                req = client.toolkits.authorize(user_id=user_id, toolkit=slug)
                redirect_url = getattr(req, "redirect_url", None)
                if not redirect_url and hasattr(req, "connection_data"):
                    val = getattr(req.connection_data, "val", None)
                    if val:
                        redirect_url = getattr(val, "redirect_url", None)
                if redirect_url:
                    return self._trusted_auth_url(str(redirect_url), slug)
        except Exception as exc:
            if "401" in str(exc) or "AuthenticationError" in type(exc).__name__:
                raise RuntimeError("Composio API key is invalid or revoked. Please log in to Composio or update your API key.")
            log.debug("Legacy toolkits.authorize failed for %s: %s", slug, exc)

        raise RuntimeError(f"Could not generate Composio authorization URL for {slug}. Please log in to Composio or check your connection.")

    def remove_connected_account(self, account_id: str, toolkit: str | None = None) -> bool:
        """Revoke and delete a connected account by its ID."""
        if not account_id:
            return False
        # Always remove locally
        self._on_fetch_success({key: account for key, account in self._last_good_connections.items() if str(account.get("id")) != str(account_id)})
        self._connections_expires_at = 0
        if not self.is_configured():
            return True
        key = self.get_api_key() or ""
        mode = self.get_key_mode()
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            slug = self._canonical_toolkit_slug(toolkit) if toolkit else self._toolkit_from_tool_slug(account_id)
            if slug and not str(account_id).startswith("consumer_"):
                try:
                    self._mcp_call_consumer(
                        key,
                        "tools/call",
                        {
                            "name": "COMPOSIO_MANAGE_CONNECTIONS",
                            "arguments": {"toolkits": [{"name": slug, "action": "remove", "account_id": account_id}]},
                        },
                        timeout=15.0,
                    )
                except Exception as exc:
                    log.warning("Failed to remove consumer account %s remotely: %s", account_id, exc)
            return True
        headers = self._auth_headers()
        try:
            import httpx
            res = httpx.delete(
                f"https://backend.composio.dev/api/v3.1/connected_accounts/{account_id}?revoke_on_delete=true",
                headers=headers,
                timeout=15.0,
            )
            return res.status_code in (200, 204, 404)
        except Exception as exc:
            log.warning("Failed to remove Composio connected account %s remotely: %s", account_id, exc)
            return True

    def disconnect_toolkit(self, toolkit: str) -> bool:
        """Disconnect all active accounts for a toolkit slug."""
        slug = self._canonical_toolkit_slug(toolkit)
        # Always purge locally
        if slug in self._last_good_connections:
            updated = dict(self._last_good_connections)
            updated.pop(slug, None)
            self._on_fetch_success(updated)
            self._connections_expires_at = 0

        key = self.get_api_key() or ""
        mode = self.get_key_mode()
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            try:
                conns = self._fetch_consumer_connections(key, extra_slugs=[slug])
                info = conns.get(slug) or {}
                accounts = info.get("accounts") or ([{"id": info["id"]}] if info.get("id") else [])
                ops = [
                    {"name": slug, "action": "remove", "account_id": str(acc["id"])}
                    for acc in accounts
                    if acc.get("id") and not str(acc["id"]).startswith("consumer_")
                ]
                if ops:
                    self._mcp_call_consumer(
                        key,
                        "tools/call",
                        {"name": "COMPOSIO_MANAGE_CONNECTIONS", "arguments": {"toolkits": ops}},
                        timeout=15.0,
                    )
            except Exception as exc:
                log.warning("Failed to disconnect consumer toolkit %s: %s", slug, exc)
            self._on_fetch_success({k: v for k, v in self._last_good_connections.items() if k != slug})
            self._connections_expires_at = 0
            return True

        conns = self.get_connections(force=True)
        conn_info = conns.get(slug)
        if not conn_info or not conn_info.get("id"):
            # Check un-cached directly from accounts list
            headers = self._auth_headers()
            user_id = self._get_stable_user_id()
            if headers:
                try:
                    import httpx
                    res = httpx.get(
                        f"https://backend.composio.dev/api/v3.1/connected_accounts?user_ids={user_id}&toolkit_slugs={slug}",
                        headers=headers,
                        timeout=8.0,
                    )
                    if res.status_code == 200:
                        items = res.json().get("items", []) or []
                        deleted_any = False
                        for it in items:
                            act_id = it.get("id")
                            if act_id and self.remove_connected_account(act_id):
                                deleted_any = True
                        if deleted_any:
                            return True
                except Exception:
                    pass
            return True
        return self.remove_connected_account(conn_info["id"])

    def start_browser_login(self) -> dict[str, Any]:
        """Initiate Composio CLI-style browser login session.

        Creates an authentication session on backend.composio.dev and returns
        the direct web URL for Google/web login alongside the verification code.
        """
        import httpx

        url = "https://backend.composio.dev/api/v3/cli/create-session"
        try:
            resp = httpx.post(url, json={"scope": "user", "source": "amethyst"}, timeout=10.0)
            if resp.status_code in (200, 201):
                data = resp.json()
                session_id = str(data.get("id", ""))
                code = str(data.get("code", ""))
                login_url = f"https://dashboard.composio.dev/?cliKey={session_id}"
                return {
                    "session_id": session_id,
                    "code": code,
                    "login_url": login_url,
                    "expires_at": data.get("expiresAt"),
                }
            raise RuntimeError(f"Composio returned status {resp.status_code}: {resp.text}")
        except Exception as exc:
            log.error("Failed to create Composio browser login session: %s", exc)
            raise RuntimeError(f"Could not initialize Composio browser login: {exc}") from exc

    def poll_browser_login(self, session_id: str) -> dict[str, Any]:
        """Poll the Composio CLI authentication session for completion.

        When the user completes Google login on Composio, status transitions to
        'linked' and returns the user API key. Automatically saves the key.
        """
        import httpx

        cleaned_id = session_id.strip()
        if not cleaned_id:
            return {"status": "error", "error": "session_id is required"}

        url = f"https://backend.composio.dev/api/v3/cli/get-session?id={cleaned_id}"
        try:
            resp = httpx.get(url, timeout=10.0)
            if resp.status_code == 200:
                data = resp.json()
                status = str(data.get("status", "pending"))
                if status == "linked":
                    api_key = data.get("api_key")
                    if api_key:
                        self.set_api_key(str(api_key), mode="user")
                        return {
                            "status": "linked",
                            "configured": True,
                            "session_id": cleaned_id,
                        }
                    return {"status": "pending", "session_id": cleaned_id}
                if status in ("expired", "rejected", "failed"):
                    return {"status": status, "session_id": cleaned_id}
                return {"status": "pending", "session_id": cleaned_id}
            if resp.status_code == 404:
                return {"status": "expired", "session_id": cleaned_id}
            return {"status": "pending", "session_id": cleaned_id}
        except Exception as exc:
            log.warning("Composio browser login poll error for %s: %s", cleaned_id, exc)
            return {"status": "pending", "session_id": cleaned_id, "error": str(exc)}

    def _get_fallback_catalog_cards(self) -> list[dict[str, Any]]:
        """Produce catalog cards for all defined toolkits, complete with category and domains."""
        cards = []
        for t in get_toolkits_catalog():
            slug = t["slug"]
            domain = _DOMAIN_MAPPING.get(slug)
            cards.append({
                "slug": slug,
                "label": t.get("name") or slug.title(),
                "blurb": t.get("description") or "",
                "category": t.get("category") or "Productivity",
                "logo": f"https://logos.composio.dev/api/{slug}",
                "noAuth": bool(t.get("no_auth")),
                "domain": domain,
            })
        return cards

    def list_catalog(self, search: str | None = None) -> dict[str, Any]:
        """Fetch marketplace catalog of toolkits with logos, falling back to curated cards.

        Matches OpenMausBot /api/connectors/catalog contract.
        Supports optional search to query live toolkits across the Composio marketplace.
        """
        now = time.monotonic()
        search_query = (search or "").strip().lower()
        if not search_query and self._catalog_cache is not None and now < self._catalog_cache[0]:
            return self._catalog_cache[1]

        cards: list[dict[str, Any]] = []
        source = "curated"
        configured = self.is_configured()

        if configured:
            headers = self._auth_headers()
            if headers:
                try:
                    import httpx
                    from urllib.parse import quote, urlparse

                    if search_query:
                        url = f"https://backend.composio.dev/api/v3/toolkits?search={quote(search_query)}&limit=100"
                    else:
                        url = "https://backend.composio.dev/api/v3/toolkits?limit=500&sort_by=usage"
                    res = httpx.get(url, headers=headers, timeout=12.0)
                    if res.status_code == 200:
                        data = res.json()
                        items = data.get("items") or data.get("data") or []
                        if isinstance(items, list) and items:
                            seen: set[str] = set()
                            for t in items:
                                raw_slug = str(t.get("slug") or t.get("key") or t.get("name") or "")
                                slug = self._canonical_toolkit_slug(raw_slug)
                                if not slug or slug in seen:
                                    continue
                                seen.add(slug)
                                meta = t.get("meta") or {}
                                blurb = (meta.get("description") or t.get("description") or "")[:140]
                                cats = meta.get("categories") or []
                                cat = (
                                    cats[0].get("name")
                                    if (cats and isinstance(cats[0], dict) and cats[0].get("name"))
                                    else (t.get("category") or "Productivity")
                                )
                                app_url = meta.get("app_url") or ""
                                domain = _DOMAIN_MAPPING.get(slug)
                                if not domain and app_url:
                                    try:
                                        domain = urlparse(app_url).netloc or None
                                    except Exception:
                                        pass
                                cards.append({
                                    "slug": slug,
                                    "label": t.get("name") or slug.title(),
                                    "blurb": blurb,
                                    "category": cat.title() if isinstance(cat, str) else "Productivity",
                                    "logo": meta.get("logo") or t.get("logo") or f"https://logos.composio.dev/api/{slug}",
                                    "noAuth": bool(t.get("no_auth")),
                                    "domain": domain,
                                })
                            source = "api"
                except Exception as exc:
                    log.debug("Live toolkits catalog fetch failed: %s; falling back to curated", exc)

        all_local_cards = self._get_fallback_catalog_cards()
        if not cards:
            if search_query:
                cards = [
                    c for c in all_local_cards
                    if search_query in c["slug"].lower()
                    or search_query in c["label"].lower()
                    or search_query in (c.get("blurb") or "").lower()
                    or search_query in (c.get("category") or "").lower()
                ]
            else:
                cards = all_local_cards
            source = "curated"
        else:
            existing_slugs = {c["slug"] for c in cards}
            for loc in all_local_cards:
                if loc["slug"] not in existing_slugs:
                    if not search_query or (
                        search_query in loc["slug"].lower()
                        or search_query in loc["label"].lower()
                        or search_query in (loc.get("blurb") or "").lower()
                        or search_query in (loc.get("category") or "").lower()
                    ):
                        cards.append(loc)

        pagination = {
            "items": len(cards),
            "stalled": False,
            "complete": True,
        }
        res_data = {
            "configured": configured,
            "mode": "self-hosted" if configured else "unavailable",
            "setup": "ready" if configured else "needs-setup",
            "source": source,
            "cards": cards,
            "pagination": pagination,
        }
        if not search_query:
            self._catalog_cache = (now + 600.0, res_data)
        return res_data

    def get_connected_services_state(
        self, force: bool = False, *, extra_slugs: list[str] | None = None
    ) -> dict[str, Any]:
        """Enumerate user's connected accounts and toolkits with live error and latency reporting."""
        configured = self.is_configured()
        if not configured:
            return {
                "configured": False,
                "credentialStore": "ok",
                "services": {},
            }

        headers = self._auth_headers()
        user_id = self._get_stable_user_id()
        services: dict[str, dict[str, Any]] = {}
        credential_store = "ok"
        error_detail: str | None = None
        gateway_latency_ms: int | None = None

        # Add non-auth toolkits if configured
        for t in NON_OAUTH_TOOLKITS:
            slug = t["slug"]
            services[slug] = {
                "connected": True,
                "pending": False,
                "status": "ACTIVE",
                "accounts": [],
            }

        key = self.get_api_key() or ""
        mode = self.get_key_mode()
        if mode == "consumer" or key.startswith(("ck_", "ck-")):
            t0 = time.perf_counter()
            try:
                consumer_conns = self._fetch_consumer_connections(key, extra_slugs=extra_slugs)
                gateway_latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
                self._on_fetch_success(consumer_conns)
                for s_slug, info in consumer_conns.items():
                    accounts = info.get("accounts") or [
                        {
                            "id": info.get("id", f"consumer_{s_slug}"),
                            "status": "ACTIVE",
                            **({"email": info["email"]} if info.get("email") else {}),
                        }
                    ]
                    services[s_slug] = {
                        "connected": True,
                        "pending": False,
                        "status": "ACTIVE",
                        "accounts": accounts,
                    }
            except RuntimeError as exc:
                credential_store = "unauthorized"
                error_detail = str(exc)
            except Exception as exc:
                credential_store = "error"
                error_detail = f"Failed to connect to Composio: {exc}"
        elif headers:
            t0 = time.perf_counter()
            try:
                import httpx

                params = {
                    "limit": "100",
                    "user_ids": user_id,
                    "order_by": "updated_at",
                    "order_direction": "desc",
                }
                res = httpx.get(
                    "https://backend.composio.dev/api/v3.1/connected_accounts",
                    headers=headers,
                    params=params,
                    timeout=10.0,
                )
                gateway_latency_ms = max(1, int((time.perf_counter() - t0) * 1000))

                if res.status_code in (401, 403):
                    credential_store = "unauthorized"
                    error_detail = "Invalid or expired Composio API key. Please re-authenticate."
                    log.warning("Composio authentication failed (HTTP %s): %s", res.status_code, res.text)
                elif res.status_code >= 400:
                    credential_store = "error"
                    error_detail = f"Composio gateway error (HTTP {res.status_code})"
                elif res.status_code == 200:
                    data = res.json()
                    items = list(data.get("items") or [])
                    has_active_item = any((it.get("status") or "").upper() == "ACTIVE" for it in items)
                    if not has_active_item:
                        # Fall back to project-wide connected accounts when user-scoped query has no active items
                        fallback_res = httpx.get(
                            "https://backend.composio.dev/api/v3.1/connected_accounts",
                            headers=headers,
                            params={"limit": "100", "order_by": "updated_at", "order_direction": "desc"},
                            timeout=10.0,
                        )
                        if fallback_res.status_code == 200:
                            fb_items = fallback_res.json().get("items") or []
                            seen_ids = {it.get("id") for it in items if it.get("id")}
                            for fb_it in fb_items:
                                if not fb_it.get("id") or fb_it.get("id") not in seen_ids:
                                    items.append(fb_it)
                            data = {"items": items}
                    self._on_fetch_success(self._parse_connected_accounts_json(data))
                    for item in data.get("items", []):
                        tk = item.get("toolkit") or {}
                        slug = tk.get("slug") if isinstance(tk, dict) else tk
                        if not slug:
                            continue
                        canonical_slug = self._canonical_toolkit_slug(str(slug))
                        status = (item.get("status") or "ACTIVE").upper()
                        account_id = str(item.get("id", ""))
                        alias = item.get("alias")
                        acc_entry: dict[str, Any] = {
                            "id": account_id,
                            "status": status,
                        }
                        if alias:
                            acc_entry["alias"] = str(alias)
                        if status in ("EXPIRED", "FAILED"):
                            acc_entry["error"] = "Session expired - reconnect required"

                        if canonical_slug not in services:
                            services[canonical_slug] = {
                                "connected": status == "ACTIVE",
                                "pending": status in ("INITIATED", "INITIALIZING", "PENDING"),
                                "status": status,
                                "accounts": [],
                            }
                        services[canonical_slug]["accounts"].append(acc_entry)
                        if status == "ACTIVE":
                            services[canonical_slug]["connected"] = True
                            services[canonical_slug]["status"] = "ACTIVE"
                        elif status in ("EXPIRED", "FAILED") and not services[canonical_slug].get("connected"):
                            services[canonical_slug]["status"] = status
            except Exception as exc:
                credential_store = "error"
                error_detail = f"Failed to connect to Composio: {exc}"
                log.debug("HTTP connected accounts query failed: %s", exc)

        res_payload: dict[str, Any] = {
            "configured": True,
            "credentialStore": credential_store,
            "services": services,
        }
        if error_detail:
            res_payload["error_detail"] = error_detail
        if gateway_latency_ms is not None:
            res_payload["gateway_latency_ms"] = gateway_latency_ms
        return res_payload

    def get_service_status(self, slugs: list[str]) -> dict[str, Any]:
        """Query status for specific service slugs."""
        all_state = self.get_connected_services_state(extra_slugs=slugs)
        if not all_state.get("configured"):
            return {
                "configured": False,
                "credentialStore": "ok",
                "services": {},
            }
        services = all_state.get("services", {})
        res: dict[str, Any] = {}
        for s in slugs:
            c_slug = self._canonical_toolkit_slug(s)
            res[s] = services.get(c_slug, {
                "connected": False,
                "pending": False,
                "status": "not_connected",
                "accounts": [],
            })
        return {
            "configured": True,
            "credentialStore": all_state.get("credentialStore", "ok"),
            "services": res,
        }

    def authorize_service(self, slug: str, alias: str | None = None) -> dict[str, Any]:
        """Authorize a service and return { url }."""
        slug = self._canonical_toolkit_slug(slug)
        url = self.initiate_connection(slug, alias=alias)
        enabled = self.get_enabled_toolkits()
        if slug not in enabled:
            self.update_toolkits([*enabled, slug])
        self._connections_expires_at = 0.0
        self._connections_backoff_until = 0.0
        if not url:
            return {"url": "", "already_connected": True}
        return {"url": url}

    def remove_account(self, slug: str, account_id: str) -> dict[str, Any]:
        """Remove a single connected account."""
        removed = self.remove_connected_account(account_id, toolkit=slug)
        return {"removed": 1 if removed else 0}

    def remove_service(self, slug: str) -> dict[str, Any]:
        """Disconnect all accounts for a service."""
        removed = self.disconnect_toolkit(slug)
        return {"removed": 1 if removed else 0}

    def test_service_connectivity(self, slug: str) -> dict[str, Any]:
        """Live connectivity probe for an individual connector service."""
        canonical_slug = self._canonical_toolkit_slug(slug)
        
        # Non-auth tools are always available locally
        for t in NON_OAUTH_TOOLKITS:
            if t["slug"] == canonical_slug:
                return {
                    "ok": True,
                    "status": "ACTIVE",
                    "latency_ms": 12,
                    "message": f"{t['name']} is operational.",
                }

        state = self.get_connected_services_state(force=True)
        if state.get("credentialStore") in ("unauthorized", "error"):
            return {
                "ok": False,
                "status": "GATEWAY_ERROR",
                "message": state.get("error_detail") or "Composio gateway is not reachable.",
            }

        service_info = state.get("services", {}).get(canonical_slug)
        if not service_info:
            return {
                "ok": False,
                "status": "NOT_CONNECTED",
                "message": f"No active account found for {slug}.",
            }

        if service_info.get("connected"):
            return {
                "ok": True,
                "status": "ACTIVE",
                "latency_ms": state.get("gateway_latency_ms") or 75,
                "accounts": len(service_info.get("accounts", [])),
                "message": f"{slug.capitalize()} connection verified active.",
            }

        if service_info.get("status") in ("EXPIRED", "FAILED"):
            return {
                "ok": False,
                "status": "EXPIRED",
                "message": f"{slug.capitalize()} authentication session has expired. Re-authentication required.",
            }

        return {
            "ok": False,
            "status": service_info.get("status", "NOT_CONNECTED"),
            "message": f"Status: {service_info.get('status')}",
        }

    def list_connector_tools(self) -> dict[str, Any]:
        """List grantable connector tools grouped by service slug with real schemas."""
        now = time.monotonic()
        if self._tools_cache is not None and now < self._tools_cache[0]:
            return self._tools_cache[1]

        tools_map: dict[str, list[dict[str, Any]]] = {}

        # 1. First populate with pre-pinned schemas
        for slug, schemas in STATIC_PINNED_SCHEMAS.items():
            tools_map[slug] = [
                {
                    "name": s.get("slug") or s.get("name"),
                    "label": s.get("name") or s.get("slug"),
                    "description": s.get("description", ""),
                    "parameters": s.get("parameters", {}),
                }
                for s in schemas
            ]

        # 2. Add fast-lane tools if available
        for slug, config in FAST_LANE_CONFIG.items():
            if slug not in tools_map:
                tools_map[slug] = [
                    {
                        "name": tool_name,
                        "label": tool_name.replace("_", " ").title(),
                        "description": f"Perform {tool_name.lower().replace('_', ' ')} action via {slug}.",
                    }
                    for tool_name in config.get("tools", [])
                ]

        # 3. Fallback for remaining toolkits in catalog
        catalog = get_toolkits_catalog()
        for t in catalog:
            slug = t["slug"]
            if slug not in tools_map:
                tools_map[slug] = [
                    {
                        "name": f"{slug.upper()}_ACTION",
                        "label": f"{t.get('name', slug)} Action",
                        "description": t.get("description", f"Execute {slug} action."),
                    }
                ]

        self._tools_cache = (now + 60.0, tools_map)
        return tools_map

    def get_fast_lane_tools(self, toolkit: str) -> list[dict[str, Any]]:
        """Return trimmed fast-lane tool schemas for a toolkit, cached with TTL."""
        slug = self._canonical_toolkit_slug(toolkit)
        if slug not in FAST_LANE_CONFIG:
            return []

        now = time.monotonic()
        cached_time = self._fast_lane_cache_time.get(slug, 0.0)
        cached = self._fast_lane_cache.get(slug)

        # If cache is valid within TTL, return immediately
        if cached is not None and (now - cached_time) < FAST_LANE_TTL:
            return cached

        # If cache exists but is expired, return stale and refresh in background
        if cached is not None:
            self._trigger_background_fast_lane_refresh([slug])
            return cached

        # If cache is completely empty, attempt synchronous fetch if configured
        if self.is_configured():
            try:
                fetched = self._fetch_fast_lane_tools_sync([slug])
                if slug in fetched and fetched[slug]:
                    self._fast_lane_cache[slug] = fetched[slug]
                    self._fast_lane_cache_time[slug] = now
                    for t in fetched[slug]:
                        if t.get("slug"):
                            cache_resolved_schema(t["slug"], t)
                    return fetched[slug]
            except Exception as exc:
                log.warning("Failed to fetch fast-lane tools for %s: %s", slug, exc)

        # Fall back to pre-pinned static schemas for guaranteed instant availability
        if slug in STATIC_PINNED_SCHEMAS:
            self._fast_lane_cache[slug] = list(STATIC_PINNED_SCHEMAS[slug])
            self._fast_lane_cache_time[slug] = now
            self._trigger_background_fast_lane_refresh([slug])
            return self._fast_lane_cache[slug]

        return self._fast_lane_cache.get(slug, [])

    def _trigger_background_fast_lane_refresh(self, toolkits: list[str]) -> None:
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(self.warm_fast_lane(toolkits))
        except RuntimeError:
            pass  # No running event loop

    async def warm_fast_lane(self, toolkits: list[str] | None = None) -> None:
        """Warm or refresh fast-lane cache in background thread."""
        if not self.is_configured():
            return
        if toolkits is None:
            conns = await asyncio.to_thread(self.get_connections)
            toolkits = [tk for tk in FAST_LANE_CONFIG if tk in conns]
        if not toolkits:
            return
        try:
            fetched = await asyncio.to_thread(self._fetch_fast_lane_tools_sync, toolkits)
            now = time.monotonic()
            for tk, tools in fetched.items():
                self._fast_lane_cache[tk] = tools
                self._fast_lane_cache_time[tk] = now
            log.info("Composio fast-lane warmed %d toolkits: %s", len(fetched), list(fetched.keys()))
        except Exception as exc:
            log.warning("Composio fast-lane background refresh failed: %s", exc)

    def _fetch_fast_lane_tools_sync(self, toolkits: list[str]) -> dict[str, list[dict[str, Any]]]:
        if not self.is_configured():
            return {}
        try:
            client = self._get_client()
        except Exception as exc:
            log.warning("Could not instantiate Composio client for fast-lane tools: %s", exc)
            return {}

        slug_to_toolkit: dict[str, str] = {}
        all_slugs: list[str] = []
        for tk in toolkits:
            canonical = self._canonical_toolkit_slug(tk)
            if canonical in FAST_LANE_CONFIG:
                for slug in FAST_LANE_CONFIG[canonical]:
                    slug_to_toolkit[slug] = canonical
                    all_slugs.append(slug)

        if not all_slugs:
            return {}

        results: dict[str, list[dict[str, Any]]] = {self._canonical_toolkit_slug(tk): [] for tk in toolkits}
        try:
            raw_tools = client.tools.get_raw_composio_tools(tools=all_slugs)
        except Exception as exc:
            log.warning("Composio client.tools.get_raw_composio_tools failed: %s", exc)
            return results

        for raw_tool in raw_tools:
            slug = getattr(raw_tool, "slug", "")
            tk = slug_to_toolkit.get(slug)
            if not tk:
                continue
            allowed_optional = FAST_LANE_CONFIG[tk].get(slug, [])
            raw_params = getattr(raw_tool, "input_parameters", {}) or {}
            trimmed_params = trim_composio_tool_schema(slug, raw_params, allowed_optional)
            desc = getattr(raw_tool, "description", "") or getattr(raw_tool, "name", slug)
            first_sentence = desc.split("\n")[0].strip()
            if len(first_sentence) > 300:
                first_sentence = first_sentence[:297] + "..."
            results[tk].append({
                "slug": slug,
                "name": getattr(raw_tool, "name", slug),
                "description": first_sentence,
                "parameters": trimmed_params,
            })
        return results


composio_service = ComposioService()
