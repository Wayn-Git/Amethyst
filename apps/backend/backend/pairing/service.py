"""Pairing service coordinator for CONTRACT v2.

Manages the lifecycle of pairing sessions:
- Validation of phone-only LLM key
- Generating token, cert, fingerprint, and QR code (base64url JSON)
- Lifecycle of the ephemeral PairingServer
- Approval / Denial flow with bundle generation
- Local revocation of devices
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import io
import json
import logging
import os
import secrets
import threading
import time
from typing import Any

import segno

from backend.config import configured_providers, load_drive_inbox_settings, load_tiers
from backend.db.connection import get_connection, transaction
from backend.mcp.composio_service import composio_service
from backend.pairing.cert import get_or_create_tls_cert
from backend.pairing.config import (
    get_phone_composio_config,
    get_phone_llm_config,
    get_use_separate_keys,
    get_auto_sync_keys,
    has_phone_llm_key,
)
from backend.pairing.network import get_candidate_ipv4_addresses, get_lan_ipv4_addresses
from backend.pairing.server import PairingServer
from backend.secrets import get_secret, resolve_api_key

log = logging.getLogger(__name__)

DEFAULT_SUMMARY_PROMPT = (
    "You are a helpful assistant. Summarize content or conversations concisely, "
    "preserving key context, user requests, decisions, and actionable tasks."
)


def build_credentials_bundle(
    device_id: str,
    token: str = "",
    hosts: list[str] | None = None,
) -> dict[str, Any]:
    """Construct complete credentials and configuration bundle for a paired companion device."""
    if get_use_separate_keys():
        phone_cfg = get_phone_llm_config()
        phone_composio_cfg = get_phone_composio_config()
        if not phone_cfg.get("api_key"):
            raise ValueError("Phone-only LLM API key is missing.")
        if not phone_composio_cfg.get("api_key") or not phone_composio_cfg.get("user_id"):
            raise ValueError(
                "Phone-only Composio credentials (API key and User ID) are missing."
            )

        llm_bundle = {
            "providers": [
                {
                    "provider": phone_cfg["provider"],
                    "model": phone_cfg["model"],
                    "api_key": phone_cfg["api_key"],
                }
            ],
            "default": 0,
            "provider": phone_cfg["provider"],
            "model": phone_cfg["model"],
            "api_key": phone_cfg["api_key"],
        }
        composio_bundle = {
            "api_key": phone_composio_cfg["api_key"],
            "user_id": phone_composio_cfg["user_id"],
        }
        shared_providers_list = [phone_cfg["provider"], "composio"]
    else:
        configured = configured_providers()
        tiers = load_tiers()
        default_tier = tiers.get("default")

        if default_tier and default_tier.provider in configured:
            default_provider_name = default_tier.provider
            default_model = default_tier.model
            default_api_key = (
                resolve_api_key(
                    ref=configured[default_tier.provider].api_key_ref,
                    env=configured[default_tier.provider].api_key_env,
                )
                or ""
            )
        elif configured:
            first_name = next(iter(configured))
            first_cfg = configured[first_name]
            default_provider_name = first_name
            default_model = first_cfg.default_model or ""
            default_api_key = (
                resolve_api_key(
                    ref=first_cfg.api_key_ref,
                    env=first_cfg.api_key_env,
                )
                or ""
            )
        else:
            default_provider_name = ""
            default_model = ""
            default_api_key = ""

        default_idx = 0
        providers_list = []
        for idx, (name, cfg) in enumerate(configured.items()):
            p_key = resolve_api_key(ref=cfg.api_key_ref, env=cfg.api_key_env) or ""
            if not p_key:
                p_key = get_secret(f"amethyst/{name}") or ""
            if name == default_provider_name:
                default_idx = idx
                if not default_api_key:
                    default_api_key = p_key
            p_model = (
                default_tier.model
                if (default_tier and default_tier.provider == name and default_tier.model)
                else (cfg.default_model or "")
            )
            item = {
                "provider": name,
                "model": p_model,
                "api_key": p_key,
            }
            if cfg.base_url:
                item["base_url"] = cfg.base_url
            providers_list.append(item)

        # Include google / gemini if configured in secrets or env
        gemini_key = (
            get_secret("amethyst/google")
            or os.environ.get("GEMINI_API_KEY", "").strip()
            or ""
        )
        has_google = any(p["provider"] in ("google", "gemini") for p in providers_list)
        if gemini_key and not has_google:
            providers_list.append({
                "provider": "google",
                "model": "gemini-3.5-flash",
                "api_key": gemini_key,
            })
            if not default_api_key:
                default_provider_name = "google"
                default_model = "gemini-3.5-flash"
                default_api_key = gemini_key
                default_idx = len(providers_list) - 1

        if not default_api_key:
            for idx, p in enumerate(providers_list):
                if p.get("api_key"):
                    default_idx = idx
                    default_provider_name = p["provider"]
                    default_model = p["model"]
                    default_api_key = p["api_key"]
                    break

        llm_bundle = {
            "providers": providers_list,
            "default": default_idx,
            "provider": default_provider_name,
            "model": default_model,
            "api_key": default_api_key,
        }

        main_composio_key = composio_service.get_api_key() or ""
        main_composio_uid = (
            composio_service._get_stable_user_id()
            if hasattr(composio_service, "_get_stable_user_id")
            else ""
        )
        if not main_composio_key or not main_composio_uid:
            phone_composio = get_phone_composio_config()
            if not main_composio_key:
                main_composio_key = phone_composio.get("api_key") or ""
            if not main_composio_uid:
                main_composio_uid = phone_composio.get("user_id") or ""
        if main_composio_key and not main_composio_uid:
            main_composio_uid = "default"

        composio_bundle = {
            "api_key": main_composio_key,
            "user_id": main_composio_uid,
        }
        shared_providers_list = [p["provider"] for p in providers_list]
        if main_composio_key:
            shared_providers_list.append("composio")

    auto_sync = get_auto_sync_keys()
    if not auto_sync and not get_use_separate_keys():
        # User opted out of automated key sync from PC: omit sensitive credentials
        for p in llm_bundle.get("providers", []):
            p["api_key"] = ""
        llm_bundle["api_key"] = ""
        composio_bundle["api_key"] = ""

    drive_cfg = load_drive_inbox_settings()
    root_id = drive_cfg.root_folder_id or ""
    inbox_id = drive_cfg.inbox_folder_id or ""
    if not root_id:
        try:
            from backend.library.storage.config import StorageConfigStore
            root_id = StorageConfigStore().get_config().get("gdrive_root_id") or ""
        except Exception:
            pass
    if not inbox_id and root_id:
        inbox_id = root_id

    main_port = int(os.environ.get("AMETHYST_BIND_PORT", "8000").strip() or "8000")
    link_meta: dict[str, Any] = {}
    try:
        from backend.link.service import link_service

        link_meta = link_service.bundle_metadata()
    except Exception:
        link_meta = {}

    bundle: dict[str, Any] = {
        "device_id": device_id,
        "token": token,
        "hosts": hosts or [],
        "api_port": main_port,
        "link": link_meta,
        "auto_sync_keys": auto_sync,
        "llm": llm_bundle,
        "composio": composio_bundle,
        "drive": {
            "root_folder_id": root_id,
            "inbox_folder_id": inbox_id,
            "connected": bool(root_id),
        },
        "prompts": {
            "summary": DEFAULT_SUMMARY_PROMPT,
        },
        "shared_providers": shared_providers_list,
    }

    try:
        from backend.auth import microsoft
        ms_status = microsoft.get_connection_status()
        if ms_status.get("connected"):
            ms_bundle = microsoft.get_token_bundle_for_handoff()
            if ms_bundle and ms_bundle.get("refresh_token"):
                bundle["microsoft"] = ms_bundle
    except Exception as exc:
        log.warning("Could not append microsoft handoff bundle: %s", exc)

    return bundle


class PairingService:
    """Singleton coordinator for PC-side CONTRACT v2 pairing."""

    def __init__(self) -> None:
        self._server: PairingServer | None = None
        self._lock = threading.Lock()
        self._last_token: str | None = None
        self._last_code: str | None = None
        self._last_bundle: dict[str, Any] | None = None
        self._last_hosts: list[str] = []
        self._last_port: int | None = None
        self._last_qr_payload: dict[str, Any] | None = None
        self._last_qr_base64: str | None = None
        self._pending_ack: dict[str, Any] | None = None

    def start_pairing(self) -> dict[str, Any]:
        """Start CONTRACT v2 pairing session.

        Raises:
            ValueError: If phone-only LLM API key is missing.
        """
        # When separate phone-only keys setting is ON, block pairing if they're missing.
        # Default is OFF, where pairing auto-captures existing PC configuration.
        if get_use_separate_keys():
            if not has_phone_llm_key():
                raise ValueError(
                    "Phone-only LLM API key is required when separate keys are enabled. "
                    "Please configure a dedicated phone LLM key in Settings."
                )

            phone_composio_cfg = get_phone_composio_config()
            if not phone_composio_cfg["api_key"] or not phone_composio_cfg["user_id"]:
                if not phone_composio_cfg["api_key"] and not phone_composio_cfg["user_id"]:
                    raise ValueError(
                        "Phone-only Composio API key and User ID are required when separate keys are enabled. "
                        "Please configure dedicated phone Composio credentials in Settings."
                    )
                if not phone_composio_cfg["api_key"]:
                    raise ValueError(
                        "Phone-only Composio API key is required when separate keys are enabled. "
                        "Please configure a dedicated phone Composio API key in Settings."
                    )
                raise ValueError(
                    "Phone-only Composio User ID is required when separate keys are enabled. "
                    "Please configure a dedicated phone Composio User ID in Settings."
                )

        with self._lock:
            # Terminate any existing server
            if self._server and not self._server.is_closed:
                self._server.close()
                self._server = None

            # 1. 128-bit random token CSPRNG (16 bytes = 32 hex chars) & 6-digit numeric code
            token = secrets.token_hex(16)
            self._last_token = token
            code = f"{secrets.randbelow(900000) + 100000}"
            self._last_code = code
            self._last_bundle = None
            self._pending_ack = None

            # 2. LAN + Tailnet IPv4 detection (LAN first, fallback Tailnet)
            hosts = get_candidate_ipv4_addresses()
            if not hosts:
                hosts = ["127.0.0.1"]
            self._last_hosts = hosts

            # 3. TLS Cert & Fingerprint
            cert_path, key_path, fp = get_or_create_tls_cert(hosts=hosts)

            # 4. Expiry (2 minutes)
            exp = int(time.time()) + 120

            # 5. Start pairing server on random free port
            server = PairingServer(
                token=token,
                cert_path=cert_path,
                key_path=key_path,
                exp=exp,
                bind_host="0.0.0.0",
            )
            server.start()
            self._server = server
            self._last_port = server.port

            # Auto-reverse ports over ADB if an Android device is connected via USB
            try:
                import shutil
                import subprocess

                adb = shutil.which("adb")
                if adb:
                    r_pair = subprocess.run(
                        [adb, "reverse", f"tcp:{server.port}", f"tcp:{server.port}"],
                        capture_output=True,
                        timeout=0.8,
                    )
                    main_port = int(os.environ.get("AMETHYST_BIND_PORT", "8000").strip() or "8000")
                    subprocess.run(
                        [adb, "reverse", f"tcp:{main_port}", f"tcp:{main_port}"],
                        capture_output=True,
                        timeout=0.8,
                    )
                    if r_pair.returncode == 0 and "127.0.0.1" not in hosts:
                        hosts = list(hosts) + ["127.0.0.1"]
                        self._last_hosts = hosts
            except Exception as adb_exc:
                log.debug("ADB auto-reverse skipped: %s", adb_exc)

            # 6. QR payload (JSON base64url, NO keys)
            payload = {
                "v": 2,
                "hosts": hosts,
                "port": server.port,
                "token": token,
                "code": code,
                "fp": fp,
                "exp": exp,
            }
            self._last_qr_payload = payload

            json_bytes = json.dumps(payload, separators=(",", ":")).encode("utf-8")
            qr_base64url = base64.urlsafe_b64encode(json_bytes).decode("ascii").rstrip("=")
            self._last_qr_base64 = qr_base64url

            # Render SVG QR
            qr_svg = ""
            try:
                buf = io.BytesIO()
                segno.make(qr_base64url, error="h").save(
                    buf, kind="svg", xmldecl=False, svgns=True, border=2, unit="", omitsize=True
                )
                qr_svg = buf.getvalue().decode("utf-8")
            except Exception as exc:
                log.warning("Could not render pairing QR SVG: %s", exc)

            return {
                "ok": True,
                "payload": payload,
                "qr": qr_base64url,
                "qr_svg": qr_svg,
                "code": code,
                "port": server.port,
                "hosts": hosts,
                "exp": exp,
                "expires_in": 120,
            }

    def _get_shared_credentials_preview(self) -> dict[str, Any]:
        """Summarize what will be shared upon approval WITHOUT exposing any secret values."""
        if get_use_separate_keys():
            phone_cfg = get_phone_llm_config()
            phone_composio = get_phone_composio_config()
            return {
                "shared_providers": [
                    {
                        "provider": phone_cfg["provider"],
                        "model": phone_cfg["model"],
                    }
                ],
                "composio_user_id": phone_composio.get("user_id", ""),
            }

        configured = configured_providers()
        tiers = load_tiers()
        default_tier = tiers.get("default")

        providers = []
        for name, cfg in configured.items():
            model = (
                default_tier.model
                if (default_tier and default_tier.provider == name and default_tier.model)
                else (cfg.default_model or "")
            )
            providers.append({
                "provider": name,
                "model": model,
            })

        composio_uid = (
            composio_service._get_stable_user_id()
            if hasattr(composio_service, "_get_stable_user_id")
            else ""
        )
        return {
            "shared_providers": providers,
            "composio_user_id": composio_uid,
        }

    def get_status(self) -> dict[str, Any]:
        """Poll the status of the active pairing server."""
        with self._lock:
            server = self._server
            if not server:
                return {"status": "idle"}

            now = time.time()
            if server.is_closed or now >= server.exp:
                return {
                    "status": "expired",
                    "remaining_seconds": 0,
                    "bad_attempts": server.bad_attempts,
                }

            remaining = max(0, int(server.exp - now))
            if server.pending_device_label:
                preview = self._get_shared_credentials_preview()
                return {
                    "status": "pending_approval",
                    "device_label": server.pending_device_label,
                    "remaining_seconds": remaining,
                    "shared_providers": preview["shared_providers"],
                    "composio_user_id": preview["composio_user_id"],
                    "warning": "This phone will be able to use these keys. If it is lost, rotate them.",
                }

            return {
                "status": "waiting_for_phone",
                "remaining_seconds": remaining,
                "port": server.port,
                "hosts": self._last_hosts,
            }

    def approve_pairing(self, device_label: str | None = None) -> dict[str, Any]:
        """Approve pending pairing and deliver the bundle to the phone."""
        with self._lock:
            server = self._server
            if not server or server.is_closed or time.time() >= server.exp:
                raise ValueError("No active pairing session or session has expired")

            label = (
                device_label
                or server.pending_device_label
                or "Paired Phone"
            ).strip()

            # Generate unique device_id
            device_id = f"phone_{secrets.token_hex(8)}"
            bundle = self._persist_paired_device(
                device_id=device_id,
                label=label,
                token=server.token,
                hosts=self._last_hosts,
                link_endpoint_id=getattr(server, "pending_link_endpoint_id", None),
            )

            self._last_bundle = bundle
            self._pending_ack = {
                "token": server.token,
                "device_id": device_id,
                "has_microsoft": bool("microsoft" in bundle),
            }

            # Unblock phone response
            server.approve(bundle)

            return {
                "ok": True,
                "device_id": device_id,
                "device_label": label,
            }

    def confirm_pairing(self, device_id: str | None = None, token: str | None = None) -> dict[str, Any]:
        """Acknowledge pairing bundle receipt from phone, safely triggering one-way token handoff."""
        with self._lock:
            if not self._pending_ack or not token:
                raise ValueError("No pending pairing session to confirm or missing token")

            if not hmac.compare_digest(str(token).strip(), self._pending_ack["token"]):
                raise ValueError("Invalid pairing confirmation token")

            if device_id and str(device_id).strip() != self._pending_ack["device_id"]:
                raise ValueError("Invalid pairing confirmation device_id")

            has_ms = self._pending_ack.get("has_microsoft", False)
            self._pending_ack = None
            self._last_token = None

            if has_ms:
                from backend.auth import microsoft
                microsoft.relinquish_refresh_token_after_handoff()

            if self._server and not self._server.is_closed:
                self._server.close_async()

            return {"ok": True}

    def _persist_paired_device(
        self,
        *,
        device_id: str,
        label: str,
        token: str,
        hosts: list[str],
        link_endpoint_id: str | None = None,
    ) -> dict[str, Any]:
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        bundle = build_credentials_bundle(device_id=device_id, token=token, hosts=hosts)
        shared_providers_list = bundle.get("shared_providers", [])

        from backend.sync import devices as sync_devices
        from backend.sync.devices import DEFAULT_PERMISSIONS

        paired_permissions = dict(DEFAULT_PERMISSIONS)
        paired_permissions.update({
            "terminal": True,
            "screen": True,
            "webcam": True,
            "mic": True,
            "system": True,
            "clipboard": True,
            "files": True,
            "audio": True,
            "power": True,
            "input": True,
            "phone": True,
            "library": True,
            "agent": True,
            "dashboard": True,
            "shared_providers": shared_providers_list,
        })
        permissions_json = json.dumps(paired_permissions)
        conn = get_connection()
        clean_label_lower = (label or "").strip().lower()
        replaced_ids: list[str] = []
        with transaction(conn):
            # Prevent duplicate rows from stacking up when the same phone re-pairs.
            existing_rows = conn.execute(
                "SELECT id, name FROM devices WHERE role = 'control' AND revoked_at IS NULL AND id != ?",
                (device_id,),
            ).fetchall()
            for r in existing_rows:
                existing_id = str(r["id"])
                existing_name = str(r["name"] or "").strip().lower()
                if (
                    (clean_label_lower and existing_name == clean_label_lower)
                    or (not sync_devices.is_generic_name(label) and sync_devices.is_generic_name(existing_name))
                ):
                    conn.execute(
                        "UPDATE devices SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL",
                        (existing_id,),
                    )
                    replaced_ids.append(existing_id)
            conn.execute(
                """
                INSERT INTO devices (id, name, role, token_hash, permissions, created_at)
                VALUES (?, ?, 'control', ?, ?, datetime('now'))
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    token_hash = excluded.token_hash,
                    permissions = excluded.permissions,
                    revoked_at = NULL,
                    last_seen_at = datetime('now')
                """,
                (device_id, label, token_hash, permissions_json),
            )
        for old_id in replaced_ids:
            sync_devices.invalidate_auth_cache(old_id)
            try:
                from backend.link.service import link_service

                link_service.revoke_device(old_id)
            except Exception:
                pass
        if link_endpoint_id:
            try:
                from backend.link.service import link_service

                link_service.authorize_device(device_id, link_endpoint_id)
            except Exception as exc:
                log.warning("Could not authorize link endpoint for %s: %s", device_id, exc)
        try:
            from backend.phone import sync_hub

            sync_hub.mark_device_paired(device_id, label)
        except Exception:
            pass
        return bundle

    def complete_link_claim(
        self,
        *,
        endpoint_id: str,
        device_label: str,
        secret: str,
    ) -> dict[str, Any]:
        """Complete off-LAN `amethyst-link://pair` claim verified by `amethyst-link`."""
        from backend.link.service import link_service

        if not link_service.verify_pair_secret(secret):
            raise ValueError("Invalid or expired off-LAN pairing secret")

        label = (device_label or "Mobile Companion").strip()
        device_id = f"phone_{secrets.token_hex(8)}"
        token = secrets.token_hex(32)
        hosts = get_candidate_ipv4_addresses() or ["127.0.0.1"]
        bundle = self._persist_paired_device(
            device_id=device_id,
            label=label,
            token=token,
            hosts=hosts,
            link_endpoint_id=endpoint_id,
        )
        link_service.clear_pair_session()
        return bundle

    def claim_code(
        self,
        code: str,
        device_label: str | None = None,
        link_endpoint_id: str | None = None,
    ) -> dict[str, Any]:
        """Claim a pairing session using a 6-digit numeric code."""
        with self._lock:
            server = self._server
            if not server or server.is_closed or time.time() >= server.exp:
                raise ValueError("No active pairing session or session has expired")

            clean_code = str(code).strip().replace("-", "").replace(" ", "")
            if not self._last_code or not hmac.compare_digest(clean_code, self._last_code):
                server.bad_attempts += 1
                if server.bad_attempts >= 5:
                    server.close()
                    raise ValueError("Too many failed attempts. Pairing locked out.")
                raise ValueError("Invalid pairing code. Check code on PC.")

            label = (device_label or "Mobile Companion").strip()
            server.pending_device_label = label
            if link_endpoint_id:
                server.pending_link_endpoint_id = str(link_endpoint_id).strip() or None
            return {
                "ok": True,
                "status": "waiting_approval",
                "device_label": label,
            }

    def get_code_status(self, code: str) -> dict[str, Any]:
        """Check status of a code-based claim."""
        with self._lock:
            server = self._server
            clean_code = str(code).strip().replace("-", "").replace(" ", "")
            if not self._last_code or not hmac.compare_digest(clean_code, self._last_code):
                return {"status": "invalid"}

            if self._last_bundle:
                return {
                    "status": "approved",
                    "bundle": self._last_bundle,
                }

            if server and server.approval_decision == "deny":
                return {"status": "denied"}

            if not server or server.is_closed or time.time() >= server.exp:
                return {"status": "expired"}

            if server.pending_device_label:
                return {"status": "waiting_approval"}

            return {"status": "waiting_for_phone"}

    def deny_pairing(self) -> dict[str, Any]:
        """Deny pending pairing and close the server."""
        with self._lock:
            self._pending_ack = None
            server = self._server
            if not server:
                return {"ok": True, "status": "idle"}

            server.deny()
            return {"ok": True, "status": "denied"}

    def cancel_pairing(self) -> dict[str, Any]:
        """Close active pairing server."""
        with self._lock:
            self._pending_ack = None
            if self._server:
                self._server.close()
                self._server = None
            return {"ok": True, "status": "cancelled"}

    def revoke_device(self, device_id: str) -> dict[str, Any]:
        """Revoke a paired device locally and return checklist of shared provider keys."""
        conn = get_connection()
        row = conn.execute("SELECT permissions FROM devices WHERE id = ?", (device_id,)).fetchone()
        shared_providers: list[str] = []
        if row and row["permissions"]:
            try:
                perms = json.loads(row["permissions"])
                if isinstance(perms, dict) and "shared_providers" in perms:
                    shared_providers = perms["shared_providers"]
            except Exception:
                pass

        if not shared_providers:
            configured = configured_providers()
            shared_providers = list(configured.keys())
            if composio_service.get_api_key():
                shared_providers.append("composio")

        with transaction(conn):
            cur = conn.execute("DELETE FROM devices WHERE id = ?", (device_id,))
            deleted = cur.rowcount > 0

        try:
            from backend.sync import devices as sync_devices

            sync_devices.invalidate_auth_cache(device_id)
        except Exception:
            pass
        try:
            from backend.link.service import link_service

            link_service.revoke_device(device_id)
        except Exception:
            pass
        try:
            from backend.phone import sync_hub

            sync_hub.mark_device_revoked(device_id)
        except Exception:
            pass

        providers_str = (
            ", ".join(
                p if isinstance(p, str) else f"{p.get('provider', '')} ({p.get('model', '')})"
                for p in shared_providers
            )
            if shared_providers
            else "none"
        )

        return {
            "ok": True,
            "device_id": device_id,
            "forgotten_locally": deleted,
            "shared_providers": shared_providers,
            "checklist": [
                {
                    "provider": p if isinstance(p, str) else p.get("provider", str(p)),
                    "rotated": False,
                }
                for p in shared_providers
            ],
            "reminder": (
                "Revoking on this computer forgets the device locally, but does NOT rotate or delete any API keys. "
                f"Keys for the following services were shared: {providers_str}. "
                "Please manually rotate or delete them at your providers."
            ),
        }


pairing_service = PairingService()
