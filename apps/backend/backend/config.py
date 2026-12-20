"""Filesystem layout and user configuration loading."""

from __future__ import annotations

import json
import logging
import os
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

log = logging.getLogger(__name__)


def write_atomic(path: Path, text: str) -> None:
    """Replace a file's contents via temp file + rename.

    A crash mid-`write_text` leaves a truncated YAML that every later read
    parses as an error or as empty -- and providers.yaml is read on every
    health poll. `os.replace` is atomic on POSIX and Windows, so a reader sees
    either the whole old file or the whole new one, never half of either.
    """
    import tempfile

    path.parent.mkdir(parents=True, exist_ok=True)
    handle, scratch = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.write(text)
        os.replace(scratch, path)
    except BaseException:
        with suppress(OSError):
            os.unlink(scratch)
        raise


def amethyst_home() -> Path:
    return Path(os.environ.get("AMETHYST_HOME", Path.home() / ".amethyst"))


@dataclass(frozen=True)
class Paths:
    home: Path

    @property
    def db(self) -> Path:
        if custom := os.environ.get("AMETHYST_DB_PATH"):
            return Path(custom)
        return self.home / "amethyst.db"

    @property
    def config_dir(self) -> Path:
        return self.home / "config"

    @property
    def skills_dir(self) -> Path:
        return self.home / "skills"

    @property
    def logs_dir(self) -> Path:
        return self.home / "logs"

    @property
    def providers_yaml(self) -> Path:
        return self.config_dir / "providers.yaml"

    @property
    def mcp_yaml(self) -> Path:
        return self.config_dir / "mcp.yaml"

    @property
    def sandbox_yaml(self) -> Path:
        return self.config_dir / "sandbox.yaml"

    @property
    def workers_yaml(self) -> Path:
        """The two remote worker accounts. See backend/workers/accounts.py."""
        return self.config_dir / "workers.yaml"

    @property
    def library_media_dir(self) -> Path:
        """Thumbnails and video for library items. See library/store.media_dir."""
        return self.library_dir / "media"

    @property
    def library_dir(self) -> Path:
        """Where captured text lives, as real files (ADR-0004).

        The library row records what a thing was and when it was read; the text
        itself is a file here, indexed by the same indexer that reads the vault.
        That is what lets `search_documents` find a saved article without
        knowing the library exists.
        """
        return self.home / "library"

    def ensure(self) -> None:
        for d in (
            self.home,
            self.config_dir,
            self.skills_dir,
            self.logs_dir,
            self.library_dir,
            self.library_media_dir,
        ):
            d.mkdir(parents=True, exist_ok=True)


def paths() -> Paths:
    return Paths(home=amethyst_home())


@dataclass
class ProviderConfig:
    """One entry from providers.yaml.

    `api_key_ref` is a keychain reference, never a key. Any provider name that is
    not a builtin adapter resolves to the openai-compatible adapter (ADR-0001).
    """

    name: str
    provider: str | None = None
    base_url: str | None = None
    api_key_ref: str | None = None
    api_key_env: str | None = None
    default_model: str | None = None
    #: Declared context window in tokens. The adapters otherwise guess from
    #: substrings in the model name, which silently returns 128,000 for anything
    #: unrecognised -- so the budgeter was working against a number nobody had
    #: checked. A declared figure wins; the guess stays as the fallback.
    context_window: int | None = None
    #: How many tool schemas this provider will accept in one request.
    #:
    #: Groq refuses more than 128 with `400 'tools' : maximum number of items
    #: is 128`, and this machine offers 178 across thirteen connectors -- so
    #: every turn failed before a token moved, with an error naming a limit
    #: nothing in AMETHYST knew about. Declared per provider because it is a
    #: property of the endpoint, not of the model, and unknown for most of them:
    #: `None` means "no cap has been observed", not "unlimited".
    max_tools: int | None = None
    #: The account-level tokens-per-minute ceiling, where the provider has one
    #: smaller than its context window -- Groq's free tier is 8,000, which the
    #: system prompt plus tool schemas alone already exceed on a machine with
    #: more than a couple of connectors. `None` means unknown, not unlimited.
    tokens_per_minute: int | None = None
    #: Whether the router and the fallback chain may pick this provider.
    #:
    #: Distinct from `has_key`, which answers whether it *could* answer. A user
    #: who is saving a metered key for something else wants the entry kept, its
    #: key kept, and the provider not offered -- which `remove_provider` cannot
    #: express, because it drops the entry and the next Settings visit re-adds
    #: it from the catalogue. Not read by `configured_providers`: a disabled
    #: provider must stay visible in Settings or there is no way to switch it
    #: back on.
    enabled: bool = True
    #: What this endpoint is good for, as free-form tags the router scores
    #: against -- "fast", "large_context", "reasoning", "background", "local".
    #: Empty means the catalogue's tags for this slug are used instead, so the
    #: user's file wins over the catalogue without having to restate it.
    strengths: frozenset[str] = frozenset()
    #: Whether to allow parallel tool calls in OpenAI-compatible requests.
    #: None preserves the provider's default; True/False explicitly controls it.
    parallel_tool_calls: bool | None = None
    #: Request timeout in seconds for this provider (read / idle timeout).
    timeout: float | None = None
    extra: dict[str, Any] = field(default_factory=dict)


def _default_providers() -> str:
    """The starter file, generated from the catalogue so the two cannot drift.

    Was a hand-written string that fell behind the catalogue it was meant to
    mirror: Groq sat commented out and Cerebras did not exist in it, which
    `amethyst doctor` eventually grew a check to report rather than fix.
    """
    from backend.provider_catalogue import render_default_providers

    return render_default_providers()


def _positive_int(value: Any) -> int | None:
    """A context window that is not a positive number is worse than absent.

    A zero or a typo would make `budget_history` compute a negative budget and
    trim the history to two messages on every turn, which reads as the model
    forgetting the conversation rather than as a bad config line.
    """
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _positive_float(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _tags(value: Any) -> frozenset[str]:
    """A `strengths:` list, normalised, or empty when the line is absent or junk.

    Empty and "wrong shape" deliberately collapse to the same answer: the
    router treats an empty set as "ask the catalogue", so a typo falls back to
    the known-good tags rather than routing on nothing.
    """
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return frozenset()
    return frozenset(str(tag).strip().lower() for tag in value if str(tag).strip())


def has_key(config: ProviderConfig) -> bool:
    """Whether this provider has the credential it says it needs.

    A local endpoint declares neither `api_key_ref` nor `api_key_env` and needs
    nothing, so it is configured by definition.
    """
    if not config.api_key_ref and not config.api_key_env:
        return True
    if config.api_key_env and os.environ.get(config.api_key_env):
        return True
    if not config.api_key_ref:
        return False

    # The keychain answer is cached for a short window. `has_key` runs per
    # provider per health poll, and a keychain read is D-Bus IPC -- normally
    # milliseconds, but it runs on the event loop and a busy secret service
    # stalls every poll for every provider. Credentials do not appear and
    # vanish on this timescale; `amethyst keys` and the settings page both call
    # `forget_key_presence` when one is added or removed.
    try:
        return key_present(config.api_key_ref)
    except Exception:  # a keychain that will not open is not a configured key
        return False


#: When each keychain presence answer expires. Presence, never the value -- the
#: value is resolved fresh at call time by `resolve_api_key`.
_KEY_PRESENCE: dict[str, tuple[bool, float]] = {}
_KEY_PRESENCE_TTL = 10.0


def key_present(ref: str) -> bool:
    """Keychain presence with a short TTL. See `has_key`."""
    import time as _time

    from backend.secrets import get_secret

    now = _time.monotonic()
    cached = _KEY_PRESENCE.get(ref)
    if cached is not None and now < cached[1]:
        return cached[0]
    try:
        answer = bool(get_secret(ref))
    except Exception:
        answer = False
    ttl = _KEY_PRESENCE_TTL if answer else 300.0
    _KEY_PRESENCE[ref] = (answer, now + ttl)
    return answer


def forget_key_presence(ref: str | None = None) -> None:
    """Drop the presence cache when a key is added or removed."""
    if ref is None:
        _KEY_PRESENCE.clear()
    else:
        _KEY_PRESENCE.pop(ref, None)


def configured_providers(path: Path | None = None) -> dict[str, ProviderConfig]:
    """Providers that could actually answer, as against providers listed.

    providers.yaml is a menu, not an inventory: an entry whose `api_key_ref`
    points at an empty keychain slot parses perfectly and then fails on the
    first call. Offering one in a model picker means every turn against it dies
    at the first round trip, which reads as AMETHYST being broken rather than as a
    key being absent -- so an interface asks this, and `resolve` still honours
    any provider named explicitly.
    """
    return {name: cfg for name, cfg in load_providers(path).items() if has_key(cfg)}


#: The jobs a model can be picked for, cheapest first.
#:
#: A tier answers "how hard is this work", which is a different question from
#: the one `backend/runtime/chain.py` answers ("this provider is down, who else").
#: Keeping them apart matters: a quota trip falling through to a slower provider
#: is an outage being absorbed, and a tier is a choice about the work, and an
#: interface that showed them as the same thing would be lying about one of
#: them.
TIERS = ("fast", "default", "heavy")


@dataclass(frozen=True)
class Tier:
    """A provider and model named for a job."""

    provider: str
    model: str


def load_tiers(path: Path | None = None) -> dict[str, Tier]:
    """The `tiers:` block of providers.yaml, or an empty map.

    Empty is the ordinary case and not a fault: a machine with one provider has
    nothing to tier, and every caller falls back to the conversation's own
    provider and model. An entry naming a provider that is not configured is
    dropped with a log line rather than raised -- a typo in one tier must not
    stop the other two, or the file from loading at all.
    """
    p = path or paths().providers_yaml
    if not p.exists():
        return {}
    raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    block = raw.get("tiers") or {}
    if not isinstance(block, dict):
        log.warning("providers.yaml: 'tiers' is not a mapping; ignoring it")
        return {}

    known = set(load_providers(path))
    out: dict[str, Tier] = {}
    for name, entry in block.items():
        if name not in TIERS:
            log.warning(
                "providers.yaml: unknown tier '%s'; expected one of %s", name, ", ".join(TIERS)
            )
            continue
        if not isinstance(entry, dict):
            log.warning("providers.yaml: tier '%s' is not a mapping; ignoring it", name)
            continue
        provider, model = entry.get("provider"), entry.get("model")
        if not provider or not model:
            log.warning("providers.yaml: tier '%s' needs both a provider and a model", name)
            continue
        if provider not in known:
            log.warning(
                "providers.yaml: tier '%s' names provider '%s', which is not configured",
                name,
                provider,
            )
            continue
        out[name] = Tier(provider=str(provider), model=str(model))
    return out


def load_providers(path: Path | None = None) -> dict[str, ProviderConfig]:
    p = path or paths().providers_yaml
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        write_atomic(p, _default_providers())
    raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    out: dict[str, ProviderConfig] = {}
    for entry in raw.get("providers") or []:
        known = {
            "name",
            "provider",
            "base_url",
            "api_key_ref",
            "api_key_env",
            "default_model",
            "context_window",
            "max_tools",
            "tokens_per_minute",
            "enabled",
            "strengths",
            "timeout",
        }
        ref = entry.get("api_key_ref")
        env = entry.get("api_key_env")
        if not ref and not env:
            try:
                from backend.provider_catalogue import preset as find_preset

                p_preset = find_preset(entry["name"])
                if p_preset and not p_preset.local:
                    ref = p_preset.api_key_ref
                    env = p_preset.api_key_env
                elif entry.get("base_url") and not any(
                    h in str(entry.get("base_url")).lower() for h in ("localhost", "127.0.0.1")
                ):
                    ref = f"amethyst/{entry['name']}"
            except Exception:
                pass

        cfg = ProviderConfig(
            name=entry["name"],
            provider=entry.get("provider"),
            base_url=entry.get("base_url"),
            api_key_ref=ref,
            api_key_env=env,
            default_model=entry.get("default_model"),
            context_window=_positive_int(entry.get("context_window")),
            max_tools=_positive_int(entry.get("max_tools")),
            tokens_per_minute=_positive_int(entry.get("tokens_per_minute")),
            timeout=_positive_float(entry.get("timeout")),
            # Absent means enabled. Only an explicit `false` switches a provider
            # off, so a file written before this field existed reads as it did.
            enabled=entry.get("enabled") is not False,
            strengths=_tags(entry.get("strengths")),
            extra={k: v for k, v in entry.items() if k not in known},
        )
        out[cfg.name] = cfg
    return out


#: Ollama's default embedding model. Named here as well as in
#: `retrieval/embeddings.py` so `EMBEDDING_CANDIDATES` above does not import the
#: retrieval package -- config is imported by everything, including it.
DEFAULT_LOCAL_EMBED_MODEL = "nomic-embed-text"


def load_memory_model(path: Path | None = None) -> tuple[str, str] | None:
    """The model that extracts long-term facts, if the user named one.

    ai-runtime.md gives this role its own row: it runs on every turn, so it wants
    to be small, cheap and local, which is rarely the same choice as the main
    conversational model. Returning None means "use the conversation's own
    model", which keeps memory working on a machine with only one provider
    configured rather than silently doing nothing.

        memory:
          provider: ollama
          model: qwen2.5:3b
    """
    p = path or paths().providers_yaml
    if not p.exists():
        return None
    raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    entry = raw.get("memory") or {}
    provider, model = entry.get("provider"), entry.get("model")
    if not provider or not model:
        return None
    return str(provider), str(model)


@dataclass(frozen=True)
class LearningSettings:
    """Whether the post-turn review runs, and which model runs it.

    Off by default, and staged when on. The review is a second model call after
    every eligible turn, which is exactly the kind of cost a feature should not
    turn on for someone by itself -- and what it produces is a *proposal*, not a
    write, so switching it on costs tokens but never changes the skill library
    without a person saying yes.

        learning:
          enabled: true
          provider: ollama
          model: qwen2.5:7b
    """

    enabled: bool = False
    provider: str | None = None
    model: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "enabled": self.enabled,
            "provider": self.provider,
            "model": self.model,
        }


def load_learning_settings(path: Path | None = None) -> LearningSettings:
    p = path or paths().providers_yaml
    if not p.exists():
        return LearningSettings()
    try:
        raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError as exc:
        log.warning("providers.yaml could not be parsed; learning stays off: %s", exc)
        return LearningSettings()
    entry = raw.get("learning") or {}
    if not isinstance(entry, dict):
        return LearningSettings()
    provider = entry.get("provider")
    model = entry.get("model")
    return LearningSettings(
        enabled=bool(entry.get("enabled")),
        provider=str(provider).strip() if provider else None,
        model=str(model).strip() if model else None,
    )


def save_learning_settings(
    settings: LearningSettings, path: Path | None = None
) -> LearningSettings:
    """Write the `learning:` block, leaving providers, tiers and memory alone."""
    p = path or paths().providers_yaml
    p.parent.mkdir(parents=True, exist_ok=True)
    document = (yaml.safe_load(p.read_text()) if p.exists() else None) or {}
    entry: dict[str, Any] = {"enabled": bool(settings.enabled)}
    if settings.provider and settings.model:
        entry["provider"] = settings.provider
        entry["model"] = settings.model
    document["learning"] = entry
    write_atomic(
        p,
        _PROVIDERS_HEADER + yaml.safe_dump(document, sort_keys=False, default_flow_style=False),
    )
    return load_learning_settings(p)


# --- writing providers.yaml -------------------------------------------------
#
# Until now this file was read-only from AMETHYST's side: the Settings panel told
# the user to open it in an editor, which is a strange thing for an interface
# that knows the base URL, the model id and where the key goes. These three
# functions are the write half, modelled on `backend/mcp/config.py`, which has done
# the same for mcp.yaml since connectors shipped.

#: Prepended on every write. `yaml.safe_dump` cannot preserve comments, so the
#: explanation of what the file is has to be re-emitted rather than round-
#: tripped -- per-entry comments a user wrote by hand are lost on the first
#: programmatic edit, which is the honest trade for being able to edit it at all.
_PROVIDERS_HEADER = """\
# AMETHYST model providers. api_key_ref points at an OS keychain entry -- never a
# literal key. Written by AMETHYST; hand edits survive, hand-written comments do not.
#
# A listed provider is not an offered one: an entry whose key is missing is
# skipped by the model picker until `amethyst secrets set <ref>` fills it in.
"""


def save_providers(entries: list[dict[str, Any]], path: Path | None = None) -> None:
    """Replace the providers list, leaving every other top-level key alone.

    `memory:` lives in this same file and is nobody's business here, so the
    document is mutated rather than rebuilt.
    """
    p = path or paths().providers_yaml
    p.parent.mkdir(parents=True, exist_ok=True)
    document = (yaml.safe_load(p.read_text()) if p.exists() else None) or {}
    document["providers"] = entries
    write_atomic(
        p,
        _PROVIDERS_HEADER + yaml.safe_dump(document, sort_keys=False, default_flow_style=False),
    )


def provider_entries(path: Path | None = None) -> list[dict[str, Any]]:
    """The raw providers list, as written, without dataclass normalisation."""
    p = path or paths().providers_yaml
    if not p.exists():
        return []
    raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    return list(raw.get("providers") or [])


def set_tier(
    tier: str, provider: str, model: str, path: Path | None = None
) -> None:
    """Assign one tier a provider and model, leaving the rest of the file alone.

    The write half of `load_tiers`. Mutates the document the way `save_providers`
    does -- `providers:`, `memory:` and the other two tiers are nobody's
    business here -- so the model picker's own edits and a role assignment never
    overwrite each other.

    The provider must be configured: a tier naming an absent provider is dropped
    by `load_tiers` with a log line, so writing one would look like it took and
    then silently do nothing on the next read.
    """
    if tier not in TIERS:
        raise ValueError(f"unknown tier '{tier}'; expected one of {', '.join(TIERS)}")
    provider = (provider or "").strip()
    model = (model or "").strip()
    if not provider or not model:
        raise ValueError("a tier needs both a provider and a model")
    if provider not in load_providers(path):
        raise ValueError(f"'{provider}' is not a configured provider")

    p = path or paths().providers_yaml
    p.parent.mkdir(parents=True, exist_ok=True)
    document = (yaml.safe_load(p.read_text()) if p.exists() else None) or {}
    tiers = document.get("tiers")
    if not isinstance(tiers, dict):
        tiers = {}
    tiers[tier] = {"provider": provider, "model": model}
    document["tiers"] = tiers
    write_atomic(
        p,
        _PROVIDERS_HEADER + yaml.safe_dump(document, sort_keys=False, default_flow_style=False),
    )


#: The agent loop's iteration ceiling, and the range the setting is clamped to.
#: A turn spends one iteration per model round trip (each tool call is one), so
#: too low cuts multi-step work short and too high lets a stuck loop burn a long
#: time before the wall-clock guard stops it. The default matches
#: `Guards.max_iterations`.
DEFAULT_MAX_ITERATIONS = 32
MIN_MAX_ITERATIONS = 4
MAX_MAX_ITERATIONS = 200
_MAX_ITERATIONS_SETTING = "max_iterations"


def load_max_iterations() -> int:
    """The user's chosen loop ceiling, or the default. Never raises.

    Read per turn (it is cheap -- one indexed row) so a change takes effect on
    the next message rather than at the next restart, the same way a provider
    or tier change does.
    """
    try:
        from backend.db.connection import get_connection

        row = get_connection().execute(
            "SELECT value FROM app_settings WHERE key = ?", (_MAX_ITERATIONS_SETTING,)
        ).fetchone()
        if row is None:
            return DEFAULT_MAX_ITERATIONS
        return _clamp_iterations(int(row[0]))
    except Exception:
        return DEFAULT_MAX_ITERATIONS


def save_max_iterations(value: int) -> int:
    """Persist the loop ceiling, clamped to a usable range. Returns what was stored."""
    clamped = _clamp_iterations(int(value))
    from backend.db.connection import get_connection

    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?, ?)"
        " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
        (_MAX_ITERATIONS_SETTING, str(clamped)),
    )
    conn.commit()
    return clamped


def _clamp_iterations(value: int) -> int:
    if value <= 0:
        return 0  # 0 indicates uncapped / no iteration limit
    return max(MIN_MAX_ITERATIONS, min(MAX_MAX_ITERATIONS, value))


GENERAL_SETTINGS_DEFAULTS: dict[str, Any] = {
    "editor_destination": "vscode",
    "speed_profile": "standard",
    "prevent_sleep": False,
    "auto_archive_days": 0,
    "compress_history": True,
    "follow_up_behavior": "queue",
    "confirm_close": "shortcut-only",
    "close_to_tray": True,
    "full_view_default": False,
    "restore_tabs": False,
    "plain_text_composer": False,
    "show_context_usage": False,
    "confetti_enabled": False,
    "default_standalone_chat": False,
    "approval_policy": "on_request",
    "sandbox_mode": "read_only",
    "web_search_mode": "cached",
    "output_detail": "model_default",
    "reasoning_summary": "auto",
    "reasoning_efforts": "low,medium,high,max,auto",
    "workspace_deps_enabled": True,
}


def load_general_settings() -> dict[str, Any]:
    """Load general application settings from app_settings with defaults."""
    res = dict(GENERAL_SETTINGS_DEFAULTS)
    try:
        from backend.db.connection import get_connection

        rows = get_connection().execute(
            "SELECT key, value FROM app_settings WHERE key IN ("
            + ",".join(f"'{k}'" for k in GENERAL_SETTINGS_DEFAULTS)
            + ")"
        ).fetchall()
        for k, v in rows:
            default_val = GENERAL_SETTINGS_DEFAULTS.get(k)
            if isinstance(default_val, bool):
                res[k] = v in ("1", "true", "True")
            elif isinstance(default_val, int):
                try:
                    res[k] = int(v)
                except ValueError:
                    res[k] = default_val
            else:
                res[k] = v
    except Exception:
        pass
    return res


def save_general_setting(key: str, value: Any) -> Any:
    """Save one general setting to app_settings."""
    from backend.db.connection import get_connection

    str_val = "1" if value is True else ("0" if value is False else str(value))
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?, ?)"
        " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
        (key, str_val),
    )
    conn.commit()
    return value


def clear_tier(tier: str, path: Path | None = None) -> bool:
    """Unassign a tier, so its callers fall back to the conversation's own model.

    Returns whether anything was removed -- clearing a tier that was never set
    is not an error, it is the state the caller wanted.
    """
    if tier not in TIERS:
        raise ValueError(f"unknown tier '{tier}'; expected one of {', '.join(TIERS)}")
    p = path or paths().providers_yaml
    if not p.exists():
        return False
    document = yaml.safe_load(p.read_text()) or {}
    tiers = document.get("tiers")
    if not isinstance(tiers, dict) or tier not in tiers:
        return False
    del tiers[tier]
    if tiers:
        document["tiers"] = tiers
    else:
        document.pop("tiers", None)
    write_atomic(
        p,
        _PROVIDERS_HEADER + yaml.safe_dump(document, sort_keys=False, default_flow_style=False),
    )
    return True


def add_provider(entry: dict[str, Any], path: Path | None = None) -> None:
    """Add or replace one entry by name, preserving the order of the rest.

    Replacing in place rather than appending matters: a duplicate name parses
    without complaint and the last one silently wins, so an "add" that quietly
    shadowed an existing entry would be indistinguishable from one that worked.
    """
    name = entry.get("name")
    if not name:
        raise ValueError("a provider entry needs a name")
    entries = provider_entries(path)
    for index, existing in enumerate(entries):
        if existing.get("name") == name:
            entries[index] = entry
            break
    else:
        entries.append(entry)
    save_providers(entries, path)


def set_provider_enabled(name: str, enabled: bool, path: Path | None = None) -> bool:
    """Switch one provider on or off, keeping its entry and its key.

    The middle state `remove_provider` cannot express. Dropping an entry throws
    away the base URL and the model id, and the next Settings visit offers to
    re-add it from the catalogue, so "stop using this one" and "I have never
    heard of this one" were the same gesture. The key is untouched either way --
    the same reason DELETE leaves it in the keychain.

    Returns whether there was an entry to change. A provider that is not in the
    file is not an error here: the caller asked for a state, and "absent" is
    already that state for every purpose the router has.
    """
    entries = provider_entries(path)
    for entry in entries:
        if entry.get("name") == name:
            if enabled:
                # Written as an absence rather than `enabled: true`: the default
                # is enabled, and a file full of restated defaults is one where
                # the lines that mean something stop standing out.
                entry.pop("enabled", None)
            else:
                entry["enabled"] = False
            save_providers(entries, path)
            return True
    return False


def remove_provider(name: str, path: Path | None = None) -> bool:
    """Drop one entry. Returns whether there was one to drop."""
    entries = provider_entries(path)
    target = name.strip().lower()
    kept = [e for e in entries if (e.get("name") or "").strip().lower() != target]
    if len(kept) == len(entries):
        return False
    save_providers(kept, path)

    # Clean up references from tiers and fallback
    p = path or paths().providers_yaml
    if p.exists():
        try:
            document = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
            changed = False
            tiers = document.get("tiers")
            if isinstance(tiers, dict):
                for t_name, t_val in list(tiers.items()):
                    if isinstance(t_val, dict) and (t_val.get("provider") or "").strip().lower() == target:
                        del tiers[t_name]
                        changed = True
            fallback = document.get("fallback")
            if isinstance(fallback, list):
                new_fallback = [f for f in fallback if str(f).strip().lower() != target]
                if len(new_fallback) != len(fallback):
                    document["fallback"] = new_fallback
                    changed = True
            if changed:
                write_atomic(
                    p,
                    _PROVIDERS_HEADER + yaml.safe_dump(document, sort_keys=False, default_flow_style=False),
                )
        except Exception as e:
            log.warning("failed to clean up tiers/fallback for removed provider %s: %s", name, e)
    return True


def set_primary_provider(name: str, path: Path | None = None) -> bool:
    """Make this provider the primary route by moving it to the top of providers.yaml.
    
    Also updates the default cognitive tier if the provider has a model specified.
    """
    entries = provider_entries(path)
    target = None
    rest = []
    for entry in entries:
        if entry.get("name") == name:
            target = entry
        else:
            rest.append(entry)
    if not target:
        return False
    # Ensure primary provider is enabled
    target.pop("enabled", None)
    save_providers([target] + rest, path)

    model = target.get("default_model") or target.get("model")
    if model:
        try:
            set_tier("default", name, model, path)
        except Exception as e:
            log.warning("failed to align default tier with primary provider: %s", e)

    return True


def reorder_providers(order: list[str], path: Path | None = None) -> list[str]:
    """Reorder provider entries in providers.yaml according to the given name order."""
    entries = provider_entries(path)
    by_name = {e.get("name"): e for e in entries if e.get("name")}
    reordered = []
    for name in order:
        if name in by_name:
            reordered.append(by_name.pop(name))
    reordered.extend(by_name.values())
    save_providers(reordered, path)
    return [e.get("name") for e in reordered if e.get("name")]


#: When the day's briefing and review are filed. Local hours on the machine's
#: own clock, because "seven in the morning" means seven where the user is --
#: the same reason `backend/reminders.py` compares against `datetime.now()`.
#:
#: Five knobs, one setting: they are read together, saved together, and shown as
#: one block in the interface, so they are published as a nested object rather
#: than as five flat keys with five sets of bounds.
DEFAULT_BRIEFING_HOUR = 7
DEFAULT_REVIEW_HOUR = 21
#: Sunday, in Python's Monday=0 numbering. The last day of the week it reviews.
DEFAULT_WEEKLY_WEEKDAY = 6

_JOURNAL_SETTINGS = {
    "briefing_enabled": ("journal.briefing_enabled", True),
    "briefing_hour": ("journal.briefing_hour", DEFAULT_BRIEFING_HOUR),
    "review_enabled": ("journal.review_enabled", True),
    "review_hour": ("journal.review_hour", DEFAULT_REVIEW_HOUR),
    "weekly_enabled": ("journal.weekly_enabled", True),
    "weekly_weekday": ("journal.weekly_weekday", DEFAULT_WEEKLY_WEEKDAY),
}


@dataclass(frozen=True)
class JournalSchedule:
    briefing_enabled: bool = True
    briefing_hour: int = DEFAULT_BRIEFING_HOUR
    review_enabled: bool = True
    review_hour: int = DEFAULT_REVIEW_HOUR
    weekly_enabled: bool = True
    weekly_weekday: int = DEFAULT_WEEKLY_WEEKDAY

    def as_dict(self) -> dict:
        return {
            "briefing_enabled": self.briefing_enabled,
            "briefing_hour": self.briefing_hour,
            "review_enabled": self.review_enabled,
            "review_hour": self.review_hour,
            "weekly_enabled": self.weekly_enabled,
            "weekly_weekday": self.weekly_weekday,
        }


def _clamp_hour(value: object, default: int) -> int:
    try:
        return min(23, max(0, int(value)))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default


def load_journal_schedule() -> JournalSchedule:
    """When the journal fires. Never raises -- a bad row falls back to the default."""
    values: dict[str, object] = {}
    try:
        from backend.db.connection import get_connection

        keys = [key for key, _ in _JOURNAL_SETTINGS.values()]
        placeholders = ",".join("?" * len(keys))
        rows = get_connection().execute(
            f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys
        ).fetchall()
        stored = {row["key"]: row["value"] for row in rows}
    except Exception:
        return JournalSchedule()

    for field_name, (key, default) in _JOURNAL_SETTINGS.items():
        raw = stored.get(key)
        if raw is None:
            values[field_name] = default
        elif isinstance(default, bool):
            values[field_name] = raw == "1"
        elif field_name == "weekly_weekday":
            try:
                values[field_name] = min(6, max(0, int(raw)))
            except (TypeError, ValueError):
                values[field_name] = default
        else:
            values[field_name] = _clamp_hour(raw, default)
    return JournalSchedule(**values)  # type: ignore[arg-type]


def save_journal_schedule(patch: dict) -> JournalSchedule:
    """Persist only the fields given, clamped. Returns the whole schedule."""
    from backend.db.connection import get_connection

    conn = get_connection()
    for field_name, (key, default) in _JOURNAL_SETTINGS.items():
        if field_name not in patch or patch[field_name] is None:
            continue
        raw = patch[field_name]
        if isinstance(default, bool):
            value = "1" if raw else "0"
        elif field_name == "weekly_weekday":
            try:
                value = str(min(6, max(0, int(raw))))
            except (TypeError, ValueError):
                continue
        else:
            value = str(_clamp_hour(raw, default))
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            (key, value),
        )
    conn.commit()
    return load_journal_schedule()


#: Instagram capture. Off until credentials exist and the user switches it on --
#: this is the one endpoint here meant to be reachable from the internet, and it
#: should never become that by default.
DEFAULT_MAX_VIDEO_MB = 200
#: Fifteen minutes. A reel is ninety seconds; anything past this is an upload
#: nobody meant to save, and it is also what keeps extracted audio under the
#: transcription upload cap (24 kbps mono is roughly 11 MB an hour).
DEFAULT_MAX_DURATION_SECONDS = 900
DEFAULT_MEDIA_BUDGET_MB = 2000

#: How often the bookmark watcher looks. Five minutes: a bookmark is not urgent,
#: and the read copies a database the browser is writing to.
DEFAULT_BROWSER_POLL_SECONDS = 300

_INSTAGRAM_SETTINGS = {
    "enabled": ("instagram.enabled", False),
    "owner_ig_id": ("instagram.owner_ig_id", ""),
    "allow_senders": ("instagram.allow_senders", "[]"),
    "mentions_from": ("instagram.mentions_from", "allowlist"),
    "keep_video": ("instagram.keep_video", True),
    "max_video_mb": ("instagram.max_video_mb", DEFAULT_MAX_VIDEO_MB),
    "max_duration_seconds": ("instagram.max_duration_seconds", DEFAULT_MAX_DURATION_SECONDS),
    "media_budget_mb": ("instagram.media_budget_mb", DEFAULT_MEDIA_BUDGET_MB),
    "enrich": ("instagram.enrich", True),
    "reply_on_save": ("instagram.reply_on_save", False),
    "token_expires_on": ("instagram.token_expires_on", ""),
    "cookies_from_browser": ("instagram.cookies_from_browser", ""),
}

MENTION_SOURCES = ("allowlist", "anyone")

#: Bounds per numeric setting. One shared ceiling would let "megabytes" and
#: "seconds" be clamped to the same absurd number, which is a setting the
#: interface offers and the machine cannot honour.
_INSTAGRAM_BOUNDS = {
    "max_video_mb": (1, 2000),
    "max_duration_seconds": (30, 7200),
    "media_budget_mb": (100, 200_000),
}


@dataclass(frozen=True)
class InstagramSettings:
    enabled: bool = False
    owner_ig_id: str = ""
    #: IGSIDs allowed to put things in the library. Empty means nothing is
    #: ingested -- anyone can message a public professional account, and without
    #: this a stranger fills someone's library.
    allow_senders: tuple[str, ...] = ()
    mentions_from: str = "allowlist"
    keep_video: bool = True
    max_video_mb: int = DEFAULT_MAX_VIDEO_MB
    max_duration_seconds: int = DEFAULT_MAX_DURATION_SECONDS
    media_budget_mb: int = DEFAULT_MEDIA_BUDGET_MB
    enrich: bool = True
    #: Replying is a *write* to a social account, so it is opted into rather than
    #: assumed -- even though it is what makes the loop feel alive.
    reply_on_save: bool = False
    token_expires_on: str = ""
    #: Which browser on this machine yt-dlp reads a session out of when it
    #: opens an Instagram permalink. Empty means anonymous, which Instagram
    #: mostly refuses now. Read at fetch time; never copied anywhere.
    cookies_from_browser: str = ""

    def allows(self, sender_id: str | None) -> bool:
        return bool(sender_id) and sender_id in self.allow_senders

    def as_dict(self) -> dict:
        return {
            "enabled": self.enabled,
            "owner_ig_id": self.owner_ig_id,
            "allow_senders": list(self.allow_senders),
            "mentions_from": self.mentions_from,
            "keep_video": self.keep_video,
            "max_video_mb": self.max_video_mb,
            "max_duration_seconds": self.max_duration_seconds,
            "media_budget_mb": self.media_budget_mb,
            "enrich": self.enrich,
            "reply_on_save": self.reply_on_save,
            "token_expires_on": self.token_expires_on,
            "cookies_from_browser": self.cookies_from_browser,
        }


def _clamp_int(value: object, default: int, low: int, high: int) -> int:
    try:
        return min(high, max(low, int(value)))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default


def load_instagram() -> InstagramSettings:
    """How Instagram capture is configured. Never raises; a bad row falls back."""
    try:
        from backend.db.connection import get_connection

        keys = [key for key, _ in _INSTAGRAM_SETTINGS.values()]
        placeholders = ",".join("?" * len(keys))
        rows = get_connection().execute(
            f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys
        ).fetchall()
        stored = {row["key"]: row["value"] for row in rows}
    except Exception:
        return InstagramSettings()

    values: dict[str, object] = {}
    for field_name, (key, default) in _INSTAGRAM_SETTINGS.items():
        raw = stored.get(key)
        if raw is None:
            values[field_name] = () if field_name == "allow_senders" else default
        elif isinstance(default, bool):
            values[field_name] = raw == "1"
        elif field_name == "allow_senders":
            try:
                parsed = json.loads(raw)
                values[field_name] = tuple(str(v) for v in parsed if v)
            except (ValueError, TypeError):
                values[field_name] = ()
        elif field_name == "mentions_from":
            values[field_name] = raw if raw in MENTION_SOURCES else "allowlist"
        elif isinstance(default, int):
            low, high = _INSTAGRAM_BOUNDS.get(field_name, (1, 100_000))
            values[field_name] = _clamp_int(raw, default, low, high)
        else:
            values[field_name] = raw
    return InstagramSettings(**values)  # type: ignore[arg-type]


def save_instagram(patch: dict) -> InstagramSettings:
    """Persist only the fields given. Returns the whole thing, as stored."""
    from backend.db.connection import get_connection

    conn = get_connection()
    for field_name, (key, default) in _INSTAGRAM_SETTINGS.items():
        if field_name not in patch or patch[field_name] is None:
            continue
        raw = patch[field_name]
        if isinstance(default, bool):
            value = "1" if raw else "0"
        elif field_name == "allow_senders":
            value = json.dumps([str(v).strip() for v in raw if str(v).strip()])
        elif field_name == "mentions_from":
            value = raw if raw in MENTION_SOURCES else "allowlist"
        elif isinstance(default, int):
            low, high = _INSTAGRAM_BOUNDS.get(field_name, (1, 100_000))
            value = str(_clamp_int(raw, default, low, high))
        else:
            value = str(raw)
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            (key, value),
        )
    conn.commit()
    return load_instagram()


def allow_sender(igsid: str, *, allowed: bool = True) -> InstagramSettings:
    """Add or drop one sender. The button behind "@someone sent you a reel"."""
    current = list(load_instagram().allow_senders)
    igsid = str(igsid).strip()
    if allowed and igsid and igsid not in current:
        current.append(igsid)
    elif not allowed and igsid in current:
        current.remove(igsid)
    return save_instagram({"allow_senders": current})


_BROWSER_SETTINGS = {
    "enabled": ("browser.enabled", False),
    "profile_dir": ("browser.profile_dir", ""),
    "poll_seconds": ("browser.poll_seconds", DEFAULT_BROWSER_POLL_SECONDS),
    "enrich": ("browser.enrich", True),
}

_BROWSER_BOUNDS = {"poll_seconds": (30, 86_400)}


@dataclass(frozen=True)
class BrowserSettings:
    """How AMETHYST reads the browser on this machine.

    Off by default, and deliberately: `places.sqlite` holds every page the user
    has ever visited, and a personal OS reading that without being asked is not
    a feature.
    """

    enabled: bool = False
    #: The Firefox-family profile directory. Empty means "find it", which is
    #: right on a machine with one browser and wrong on a machine with four --
    #: so it is a setting rather than only a search.
    profile_dir: str = ""
    poll_seconds: int = DEFAULT_BROWSER_POLL_SECONDS
    #: Summarise and tag each new bookmark. A bookmark arrives a few times a
    #: week, so one model call each is nothing; the switch exists for whoever
    #: bookmarks a hundred links an afternoon.
    enrich: bool = True

    def as_dict(self) -> dict:
        return {
            "enabled": self.enabled,
            "profile_dir": self.profile_dir,
            "poll_seconds": self.poll_seconds,
            "enrich": self.enrich,
        }


def load_browser() -> BrowserSettings:
    """How browser capture is configured. Never raises; a bad row falls back."""
    try:
        from backend.db.connection import get_connection

        keys = [key for key, _ in _BROWSER_SETTINGS.values()]
        placeholders = ",".join("?" * len(keys))
        rows = get_connection().execute(
            f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys
        ).fetchall()
        stored = {row["key"]: row["value"] for row in rows}
    except Exception:
        return BrowserSettings()

    values: dict[str, object] = {}
    for field_name, (key, default) in _BROWSER_SETTINGS.items():
        raw = stored.get(key)
        if raw is None:
            values[field_name] = default
        elif isinstance(default, bool):
            values[field_name] = raw == "1"
        elif isinstance(default, int):
            low, high = _BROWSER_BOUNDS.get(field_name, (1, 100_000))
            values[field_name] = _clamp_int(raw, default, low, high)
        else:
            values[field_name] = raw
    return BrowserSettings(**values)  # type: ignore[arg-type]


def save_browser(patch: dict) -> BrowserSettings:
    """Persist only the fields given. Returns the whole thing, as stored."""
    from backend.db.connection import get_connection

    conn = get_connection()
    for field_name, (key, default) in _BROWSER_SETTINGS.items():
        if field_name not in patch or patch[field_name] is None:
            continue
        raw = patch[field_name]
        if isinstance(default, bool):
            value = "1" if raw else "0"
        elif isinstance(default, int):
            low, high = _BROWSER_BOUNDS.get(field_name, (1, 100_000))
            value = str(_clamp_int(raw, default, low, high))
        else:
            value = str(raw).strip()
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            (key, value),
        )
    conn.commit()
    return load_browser()


_SOCIAL_SETTINGS = {
    "allow": ("social.allow", "[]"),
    "reader_fallback": ("social.reader_fallback", True),
}

_LIBRARY_SETTINGS = {
    "auto_enrich": ("library.auto_enrich", True),
    "enrich_provider": ("library.enrich_provider", ""),
    "enrich_model": ("library.enrich_model", ""),
}


@dataclass(frozen=True)
class LibrarySettings:
    """Library behaviour that is a preference rather than a fact.

    `auto_enrich` covers the captures that arrive without a person attached --
    a phone share through the relay, mostly -- where nothing else would ever
    schedule the summary. Default on, because an unsummarised share is half a
    capture; switchable off, because it is an LLM call per link and a machine
    with no provider configured should not spend one per share.
    """

    auto_enrich: bool = True
    enrich_provider: str | None = None
    enrich_model: str | None = None

    def as_dict(self) -> dict:
        return {
            "auto_enrich": self.auto_enrich,
            "enrich_provider": self.enrich_provider or None,
            "enrich_model": self.enrich_model or None,
        }


def get_default_library_model() -> tuple[str, str]:
    """Find the default high-tier provider & model for the library section."""
    try:
        from backend.config import configured_providers
        cfgs = configured_providers()
        if "groq" in cfgs:
            return "groq", "llama-3.3-70b-versatile"
        if "opencode-zen" in cfgs:
            return "opencode-zen", "mimo-v2.6-flash-free"
        if "google" in cfgs:
            google_cfg = cfgs["google"]
            cand = getattr(google_cfg, "default_model", None) or "gemini-3.5-flash-lite"
            if cand in ("gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"):
                cand = "gemini-3.5-flash-lite"
            return "google", cand
        if "nvidia" in cfgs:
            return "nvidia", "nvidia/nemotron-3-super-120b-a12b"
        from backend.config import load_tiers
        tiers = load_tiers()
        if "default" in tiers and tiers["default"].provider != "mistral":
            return tiers["default"].provider, tiers["default"].model
        for p, cfg in cfgs.items():
            if p != "mistral" and cfg.model:
                return p, cfg.model
    except Exception:
        pass
    return "groq", "llama-3.3-70b-versatile"


def load_library() -> LibrarySettings:
    """Library preferences. Never raises; a bad row falls back."""
    try:
        from backend.db.connection import get_connection

        keys = [key for key, _ in _LIBRARY_SETTINGS.values()]
        placeholders = ",".join("?" * len(keys))
        rows = get_connection().execute(
            f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys
        ).fetchall()
        stored = {row["key"]: row["value"] for row in rows}
    except Exception:
        return LibrarySettings()

    raw_auto = stored.get("library.auto_enrich")
    raw_provider = stored.get("library.enrich_provider")
    raw_model = stored.get("library.enrich_model")

    def_prov, def_model = get_default_library_model()
    provider = str(raw_provider).strip() if (raw_provider and str(raw_provider).strip()) else def_prov
    model = str(raw_model).strip() if (raw_model and str(raw_model).strip()) else def_model

    return LibrarySettings(
        auto_enrich=(raw_auto != "0") if raw_auto is not None else True,
        enrich_provider=provider,
        enrich_model=model,
    )


def save_library(patch: dict) -> LibrarySettings:
    """Persist only the fields given. Returns the whole thing, as stored."""
    from backend.db.connection import get_connection

    conn = get_connection()
    if "auto_enrich" in patch and patch["auto_enrich"] is not None:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            ("library.auto_enrich", "1" if patch["auto_enrich"] else "0"),
        )
    if "enrich_provider" in patch:
        prov = str(patch["enrich_provider"] or "").strip()
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            ("library.enrich_provider", prov),
        )
    if "enrich_model" in patch:
        mod = str(patch["enrich_model"] or "").strip()
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            ("library.enrich_model", mod),
        )
    conn.commit()
    return load_library()


@dataclass(frozen=True)
class SocialSettings:
    """Which sites AMETHYST may read as the signed-in user, and how pages are rendered.

    `allow` is empty by default and that is the design: the readers behind it
    carry a real session, so "read reddit" and "browse anywhere as me" are
    different permissions and only the user can tell them apart. Same shape as
    the Instagram sender allowlist, for the same reason.
    """

    allow: tuple[str, ...] = ()
    #: Send a page AMETHYST could not read itself through r.jina.ai, which renders
    #: JavaScript and returns markdown. It is a third party: the URL, and
    #: therefore the fact that this machine read it, leaves here. Only pages the
    #: ordinary fetch already failed on are sent.
    reader_fallback: bool = True

    def allows(self, source: str) -> bool:
        return source in self.allow

    def as_dict(self) -> dict:
        return {"allow": list(self.allow), "reader_fallback": self.reader_fallback}


def load_social() -> SocialSettings:
    """Which sites may be read as you. Never raises; a bad row falls back."""
    try:
        from backend.db.connection import get_connection

        keys = [key for key, _ in _SOCIAL_SETTINGS.values()]
        placeholders = ",".join("?" * len(keys))
        rows = get_connection().execute(
            f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys
        ).fetchall()
        stored = {row["key"]: row["value"] for row in rows}
    except Exception:
        return SocialSettings()

    raw = stored.get("social.allow")
    try:
        allow = tuple(str(v) for v in json.loads(raw)) if raw else ()
    except (ValueError, TypeError):
        allow = ()
    fallback = stored.get("social.reader_fallback")
    return SocialSettings(
        allow=allow,
        reader_fallback=True if fallback is None else fallback == "1",
    )


def save_social(patch: dict) -> SocialSettings:
    """Persist only the fields given. Returns the whole thing, as stored."""
    from backend.db.connection import get_connection

    conn = get_connection()
    if patch.get("allow") is not None:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('social.allow', ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            (json.dumps([str(v).strip().lower() for v in patch["allow"] if str(v).strip()]),),
        )
    if patch.get("reader_fallback") is not None:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('social.reader_fallback', ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            ("1" if patch["reader_fallback"] else "0",),
        )
    conn.commit()
    return load_social()


def allow_source(source: str, *, allowed: bool = True) -> SocialSettings:
    """Turn one site on or off. The button behind "read reddit as me"."""
    from backend.db.connection import get_connection

    current = list(load_social().allow)
    source = str(source).strip().lower()
    if allowed and source and source not in current:
        current.append(source)
    elif not allowed and source in current:
        current.remove(source)
    # A deny is recorded as its own fact, not only as absence from the list,
    # because absence is also the never-had-an-opinion state. The auto-setup
    # in backend/runtime/autostart.py enables a reader only where no opinion
    # exists; without this marker a deny would look identical to fresh on the
    # next boot, and the machine would re-enable what the user just refused.
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES ('social.denied', ?)"
        " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
        " updated_at = datetime('now')",
        (source,),
    )
    conn.commit()
    return save_social({"allow": current})


def source_denied(source: str) -> bool:
    """Whether this source was explicitly refused, as opposed to never allowed."""
    try:
        from backend.db.connection import get_connection

        row = get_connection().execute(
            "SELECT value FROM app_settings WHERE key = 'social.denied'"
        ).fetchone()
    except Exception:
        return False
    return bool(row) and str(source).strip().lower() == str(row["value"]).strip().lower()


#: Embedding models this machine can probably reach, by provider, best first.
#: Not a registry of everything that exists -- it decides what `detect` *tries*,
#: and a provider missing from it is still usable by naming its model by hand.
#: Measured 2026-09-05: Cloudflare Workers AI and OpenRouter answered; NVIDIA's
#: /embeddings is gone (HTTP 410) and Groq, Cerebras and llm7 serve none.
EMBEDDING_CANDIDATES: dict[str, tuple[str, ...]] = {
    "ollama": (DEFAULT_LOCAL_EMBED_MODEL,),
    "cloudflare": ("@cf/baai/bge-base-en-v1.5", "@cf/baai/bge-m3"),
    "openai": ("text-embedding-3-small",),
    "openrouter": ("text-embedding-3-small",),
    "google": ("text-embedding-004",),
}


def load_embeddings(path: Path | None = None) -> tuple[str, str] | None:
    """The embedder the user chose, or None for the local default.

    Sits in providers.yaml beside `memory:` and `tiers:`, because it names a
    provider and a model and that is what the file is for. Its own row rather
    than a tier: embedding is not a conversational role, it runs over every
    document rather than every turn, and the right model for it is almost never
    the right model for anything else.

        embeddings:
          provider: cloudflare
          model: "@cf/baai/bge-base-en-v1.5"
    """
    p = path or paths().providers_yaml
    if not p.exists():
        return None
    try:
        raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError:
        return None
    entry = raw.get("embeddings") or {}
    provider, model = entry.get("provider"), entry.get("model")
    if not provider or not model:
        return None
    return str(provider), str(model)


def save_embeddings(provider: str, model: str, path: Path | None = None) -> None:
    """Name the embedder, leaving the rest of providers.yaml alone.

    Changing this invalidates the index: vectors from two models occupy
    unrelated spaces, and comparing them returns plausible nonsense rather than
    an error. `store.ensure_indexes` drops the vector table when the dimensions
    change, and `SearchService` queries with whichever model actually built the
    index -- so the failure mode is a stale index, not silent nonsense. The
    caller is expected to re-index; `amethyst embeddings set` says so.
    """
    provider = (provider or "").strip()
    model = (model or "").strip()
    if not provider or not model:
        raise ValueError("an embedding provider and model are both needed")

    p = path or paths().providers_yaml
    raw = {}
    if p.exists():
        try:
            raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
        except yaml.YAMLError:
            raw = {}
    raw["embeddings"] = {"provider": provider, "model": model}
    p.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(p, yaml.safe_dump(raw, sort_keys=False, allow_unicode=True))


def clear_embeddings(path: Path | None = None) -> None:
    """Go back to the local default."""
    p = path or paths().providers_yaml
    if not p.exists():
        return
    try:
        raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError:
        return
    if raw.pop("embeddings", None) is not None:
        write_atomic(p, yaml.safe_dump(raw, sort_keys=False, allow_unicode=True))


#: Which provider turns speech into text. In providers.yaml beside `tiers:`
#: rather than in app_settings, because it names a provider and a model and that
#: is what providers.yaml is for.
def load_transcription(path: Path | None = None) -> Tier | None:
    """The configured transcription model, or None. Never raises."""
    p = path or paths().providers_yaml
    if not p.exists():
        return None
    try:
        raw = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError:
        return None
    block = raw.get("transcription")
    if not isinstance(block, dict):
        return None
    provider, model = block.get("provider"), block.get("model")
    if not provider or not model:
        return None
    if provider not in configured_providers(path):
        log.warning("transcription names %s, which has no key configured", provider)
        return None
    return Tier(provider=str(provider), model=str(model))


def save_transcription(provider: str, model: str, path: Path | None = None) -> None:
    p = path or paths().providers_yaml
    p.parent.mkdir(parents=True, exist_ok=True)
    document = yaml.safe_load(p.read_text()) if p.exists() else {}
    document = document or {}
    document["transcription"] = {"provider": provider, "model": model}
    write_atomic(
        p,
        _PROVIDERS_HEADER + yaml.safe_dump(document, sort_keys=False, default_flow_style=False),
    )


def clear_transcription(path: Path | None = None) -> bool:
    p = path or paths().providers_yaml
    if not p.exists():
        return False
    document = yaml.safe_load(p.read_text()) or {}
    if "transcription" not in document:
        return False
    document.pop("transcription")
    write_atomic(
        p,
        _PROVIDERS_HEADER + yaml.safe_dump(document, sort_keys=False, default_flow_style=False),
    )
    return True


# ------------------------------------------------------------------- the hotkey

#: Where the global chord is kept. One scalar in `app_settings`, the same shape
#: as the loop ceiling above, because it is the same kind of thing: a single
#: value the user set once that has to survive a restart.
_HOTKEY_SETTING = "desktop.hotkey"


def load_hotkey() -> str | None:
    """The chord the user chose for the global shortcut, or None for the default.

    Never raises: this is read on the launch path, and a machine whose database
    cannot be opened is one that still has to be able to start and say so.
    """
    try:
        from backend.db.connection import get_connection

        row = get_connection().execute(
            "SELECT value FROM app_settings WHERE key = ?", (_HOTKEY_SETTING,)
        ).fetchone()
        return str(row[0]) if row and row[0] else None
    except Exception:
        return None


def save_hotkey(value: str) -> str:
    """Persist the global chord. Returns what was stored."""
    from backend.db.connection import get_connection

    chord = value.strip()
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?, ?)"
        " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
        (_HOTKEY_SETTING, chord),
    )
    conn.commit()
    return chord


# ------------------------------------------------------------- drive inbox
@dataclass
class DriveInboxSettings:
    root_folder_id: str = ""
    inbox_folder_id: str = ""
    enabled: bool = False
    min_poll_seconds: float = 120.0
    max_poll_seconds: float = 300.0

    @property
    def is_configured(self) -> bool:
        return bool(self.enabled and self.root_folder_id and self.inbox_folder_id)


_DRIVE_INBOX_SETTINGS = {
    "root_folder_id": ("drive.root_folder_id", ""),
    "inbox_folder_id": ("drive.inbox_folder_id", ""),
    "enabled": ("drive.inbox_enabled", False),
    "min_poll_seconds": ("drive.min_poll_seconds", 120.0),
    "max_poll_seconds": ("drive.max_poll_seconds", 300.0),
}


def load_drive_inbox_settings() -> DriveInboxSettings:
    """Load Drive inbox job pickup settings from app_settings with fallback to storage_configurations."""
    try:
        from backend.db.connection import get_connection

        keys = [key for key, _ in _DRIVE_INBOX_SETTINGS.values()]
        placeholders = ",".join("?" * len(keys))
        rows = get_connection().execute(
            f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys
        ).fetchall()
        stored = {row["key"]: row["value"] for row in rows}
    except Exception:
        stored = {}

    root_id = stored.get("drive.root_folder_id") or ""
    if not root_id:
        try:
            from backend.library.storage.config import StorageConfigStore
            cfg = StorageConfigStore().get_config()
            root_id = cfg.get("gdrive_root_id") or ""
        except Exception:
            pass

    inbox_id = stored.get("drive.inbox_folder_id") or ""
    enabled_val = stored.get("drive.inbox_enabled")
    enabled = enabled_val == "1" if enabled_val is not None else bool(root_id and inbox_id)

    def _as_float(v: object, default: float) -> float:
        try:
            return float(v)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            return default

    min_poll = max(10.0, _as_float(stored.get("drive.min_poll_seconds"), 120.0))
    max_poll = max(min_poll, _as_float(stored.get("drive.max_poll_seconds"), 300.0))

    return DriveInboxSettings(
        root_folder_id=root_id,
        inbox_folder_id=inbox_id,
        enabled=enabled,
        min_poll_seconds=min_poll,
        max_poll_seconds=max_poll,
    )


def save_drive_inbox_settings(patch: dict[str, Any]) -> DriveInboxSettings:
    """Save Drive inbox pickup settings to app_settings."""
    from backend.db.connection import get_connection

    conn = get_connection()
    for field_name, (key, default) in _DRIVE_INBOX_SETTINGS.items():
        if field_name not in patch or patch[field_name] is None:
            continue
        raw = patch[field_name]
        if isinstance(default, bool):
            val = "1" if raw else "0"
        else:
            val = str(raw).strip()
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
            (key, val),
        )
    conn.commit()
    return load_drive_inbox_settings()


# ==============================================================================
# Library External Providers & Privacy Switches
# ==============================================================================

KNOWN_LIBRARY_PROVIDERS: dict[str, dict[str, Any]] = {
    "tmdb": {
        "name": "The Movie Database (TMDB)",
        "needs_key": True,
        "default_enabled": True,
        "privacy_notice": "Sends movie and TV show titles or IDs to fetch metadata, posters, and watch providers.",
    },
    "omdb": {
        "name": "Open Movie Database (OMDb)",
        "needs_key": True,
        "default_enabled": True,
        "privacy_notice": "Sends IMDb IDs or titles to fetch IMDb and Rotten Tomatoes scores.",
    },
    "rawg": {
        "name": "RAWG Video Games Database",
        "needs_key": True,
        "default_enabled": True,
        "privacy_notice": "Sends game titles to fetch covers, release dates, and platforms.",
    },
    "igdb": {
        "name": "Internet Game Database (IGDB)",
        "needs_key": True,
        "default_enabled": True,
        "privacy_notice": "Sends game queries to Twitch/IGDB API for game specs and developers.",
    },
    "steam": {
        "name": "Steam Store",
        "needs_key": False,
        "default_enabled": True,
        "privacy_notice": "Sends Steam App IDs or titles to fetch store pricing in device currency.",
    },
    "cheapshark": {
        "name": "CheapShark PC Deals",
        "needs_key": False,
        "default_enabled": True,
        "privacy_notice": "Sends game titles to search digital store discounts and pricing.",
    },
    "openlibrary": {
        "name": "Open Library",
        "needs_key": False,
        "default_enabled": True,
        "privacy_notice": "Sends ISBNs or book titles to fetch authors, covers, and page counts.",
    },
    "googlebooks": {
        "name": "Google Books",
        "needs_key": False,
        "default_enabled": True,
        "privacy_notice": "Sends ISBNs or book titles to fetch descriptions and publisher info.",
    },
    "podcastindex": {
        "name": "Podcast Index",
        "needs_key": True,
        "default_enabled": True,
        "privacy_notice": "Sends podcast feed URLs or titles to search episodes and transcripts.",
    },
    "itunes": {
        "name": "Apple iTunes Search",
        "needs_key": False,
        "default_enabled": True,
        "privacy_notice": "Sends podcast or app titles to fetch artwork and direct episode links.",
    },
    "geocoding": {
        "name": "Geocoding (Nominatim / Photon)",
        "needs_key": False,
        "default_enabled": False,
        "privacy_notice": "Sends place names or coordinates to OpenStreetMap Nominatim for reverse geocoding and hours.",
    },
    "github": {
        "name": "GitHub API",
        "needs_key": False,
        "default_enabled": True,
        "privacy_notice": "Sends repository URLs to fetch READMEs, star counts, and latest releases.",
    },
    "wayback": {
        "name": "Wayback Machine",
        "needs_key": False,
        "default_enabled": True,
        "privacy_notice": "Sends paywalled or broken article URLs to retrieve archived snapshots.",
    },
}


def mask_secret(secret: str | None) -> str:
    """Mask a secret key so only last 4 characters are visible."""
    if not secret:
        return ""
    clean = secret.strip()
    if len(clean) <= 6:
        return "****"
    return f"{'*' * (len(clean) - 4)}{clean[-4:]}"


def load_library_provider_settings() -> dict[str, dict[str, Any]]:
    """Load configured provider keys and privacy switch states from app_settings."""
    from backend.db.connection import get_connection

    result: dict[str, dict[str, Any]] = {}
    conn = get_connection()

    keys_to_fetch = []
    for slug in KNOWN_LIBRARY_PROVIDERS:
        keys_to_fetch.extend([
            f"library.provider.{slug}.api_key",
            f"library.provider.{slug}.api_secret",
            f"library.provider.{slug}.enabled",
        ])

    placeholders = ",".join("?" for _ in keys_to_fetch)
    rows = conn.execute(
        f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys_to_fetch
    ).fetchall()
    stored = {k: v for k, v in rows}

    for slug, meta in KNOWN_LIBRARY_PROVIDERS.items():
        raw_key = stored.get(f"library.provider.{slug}.api_key", "")
        raw_secret = stored.get(f"library.provider.{slug}.api_secret", "")
        stored_enabled = stored.get(f"library.provider.{slug}.enabled")

        if stored_enabled is not None:
            enabled = stored_enabled in ("1", "true", "True")
        else:
            enabled = meta["default_enabled"]

        result[slug] = {
            "slug": slug,
            "name": meta["name"],
            "needs_key": meta["needs_key"],
            "has_key": bool(raw_key),
            "api_key_masked": mask_secret(raw_key),
            "has_secret": bool(raw_secret),
            "api_secret_masked": mask_secret(raw_secret),
            "enabled": enabled,
            "privacy_notice": meta["privacy_notice"],
        }

    return result


def save_library_provider_settings(
    slug: str,
    api_key: str | None = None,
    api_secret: str | None = None,
    enabled: bool | None = None,
) -> dict[str, Any]:
    """Save provider key and/or privacy switch to app_settings."""
    if slug not in KNOWN_LIBRARY_PROVIDERS:
        raise ValueError(f"Unknown library provider: {slug}")

    from backend.db.connection import get_connection

    conn = get_connection()

    if api_key is not None and "****" not in api_key:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
            (f"library.provider.{slug}.api_key", api_key.strip()),
        )

    if api_secret is not None and "****" not in api_secret:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
            (f"library.provider.{slug}.api_secret", api_secret.strip()),
        )

    if enabled is not None:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
            (f"library.provider.{slug}.enabled", "1" if enabled else "0"),
        )

    conn.commit()
    all_settings = load_library_provider_settings()
    return all_settings[slug]


def get_library_provider_raw_key(slug: str) -> tuple[str, str]:
    """Retrieve raw unmasked (api_key, api_secret) for internal provider calls."""
    from backend.db.connection import get_connection

    conn = get_connection()
    rows = conn.execute(
        "SELECT key, value FROM app_settings WHERE key IN (?, ?)",
        (f"library.provider.{slug}.api_key", f"library.provider.{slug}.api_secret"),
    ).fetchall()
    stored = {k: v for k, v in rows}
    return stored.get(f"library.provider.{slug}.api_key", ""), stored.get(
        f"library.provider.{slug}.api_secret", ""
    )


def is_library_provider_enabled(slug: str) -> bool:
    """Check if provider is allowed to be contacted under privacy settings."""
    if slug not in KNOWN_LIBRARY_PROVIDERS:
        return False
    from backend.db.connection import get_connection

    conn = get_connection()
    row = conn.execute(
        "SELECT value FROM app_settings WHERE key = ?", (f"library.provider.{slug}.enabled",)
    ).fetchone()
    if row is not None:
        return row[0] in ("1", "true", "True")
    return KNOWN_LIBRARY_PROVIDERS[slug]["default_enabled"]


# ==============================================================================
# Library Feature Flags
# ==============================================================================

LIBRARY_FEATURE_FLAGS: dict[str, bool] = {
    "phase1_resume_limits": False,
    "phase2_schema": False,
    "phase3_smart_collections": False,
    "phase3_cursor_pagination": False,
    "phase4_provider_layer": False,
    "phase5_media_providers": False,
    "phase6_places_recipes": False,
    "phase7_summaries_video": False,
    "phase8_live_events": False,
    "phase9_safety_retention": False,
}


def load_library_feature_flags() -> dict[str, bool]:
    """Load all capability feature flags with default False."""
    from backend.db.connection import get_connection

    flags = dict(LIBRARY_FEATURE_FLAGS)
    conn = get_connection()
    keys = [f"library.flag.{name}" for name in LIBRARY_FEATURE_FLAGS]
    placeholders = ",".join("?" for _ in keys)
    rows = conn.execute(
        f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys
    ).fetchall()
    for k, v in rows:
        name = k.removeprefix("library.flag.")
        if name in flags:
            flags[name] = v in ("1", "true", "True")
    return flags


def set_library_feature_flag(flag_name: str, enabled: bool) -> bool:
    """Set capability feature flag."""
    if flag_name not in LIBRARY_FEATURE_FLAGS:
        raise ValueError(f"Unknown library feature flag: {flag_name}")
    from backend.db.connection import get_connection

    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?, ?)"
        " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
        (f"library.flag.{flag_name}", "1" if enabled else "0"),
    )
    conn.commit()
    return enabled


def is_library_feature_enabled(flag_name: str) -> bool:
    """Check if specific capability feature flag is enabled."""
    if flag_name not in LIBRARY_FEATURE_FLAGS:
        return False
    from backend.db.connection import get_connection

    conn = get_connection()
    row = conn.execute(
        "SELECT value FROM app_settings WHERE key = ?", (f"library.flag.{flag_name}",)
    ).fetchone()
    if row is not None:
        return row[0] in ("1", "true", "True")
    return LIBRARY_FEATURE_FLAGS[flag_name]
