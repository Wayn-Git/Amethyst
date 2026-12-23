"""Network interface inspection for CONTRACT v2 LAN pairing.

Finds real LAN IPv4 addresses while skipping loopback, docker, and VPN interfaces.
"""

from __future__ import annotations

import ipaddress
import logging
import socket
from typing import Sequence

log = logging.getLogger(__name__)

# Prefix/substring blacklist for virtual/container/VPN interfaces
EXCLUDED_IFACE_PREFIXES = (
    "lo",
    "docker",
    "br-",
    "veth",
    "tun",
    "tap",
    "tailscale",
    "wg",
    "utun",
    "ppp",
    "dummy",
    "virbr",
    "vmnet",
    "vbox",
    "flannel",
    "cni",
    "vethernet",
    "wsl",
    "hyper-v",
    "ham",
    "zt",
)


def is_excluded_interface(name: str) -> bool:
    lower = name.lower()
    return any(lower.startswith(prefix) for prefix in EXCLUDED_IFACE_PREFIXES)


def is_lan_ipv4(addr: str) -> bool:
    try:
        ip = ipaddress.IPv4Address(addr)
    except (ipaddress.AddressValueError, ValueError):
        return False

    if ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
        return False
    return ip.is_private


def get_lan_ipv4_addresses() -> list[str]:
    """Return all valid LAN IPv4 addresses for the PC, sorted.

    Skips loopback, docker, and VPN interfaces.
    """
    hosts: set[str] = set()

    try:
        import psutil

        if_addrs = psutil.net_if_addrs()
        for iface_name, addrs in if_addrs.items():
            if is_excluded_interface(iface_name):
                continue
            for a in addrs:
                if a.family == socket.AF_INET and is_lan_ipv4(a.address):
                    hosts.add(a.address)
    except Exception as exc:
        log.warning("psutil interface discovery error: %s", exc)

    primary_ip: str | None = None
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.settimeout(0.2)
            # Unroutable address to probe default route without sending packets
            probe.connect(("192.0.2.1", 9))
            addr = str(probe.getsockname()[0])
            if is_lan_ipv4(addr):
                primary_ip = addr
                hosts.add(addr)
    except OSError:
        pass

    ordered = sorted(hosts)
    if primary_ip and primary_ip in ordered:
        ordered.remove(primary_ip)
        ordered.insert(0, primary_ip)
    return ordered


_TAILNET_NET = ipaddress.IPv4Network("100.64.0.0/10")


def is_tailnet_ipv4(addr: str) -> bool:
    try:
        return ipaddress.IPv4Address(addr) in _TAILNET_NET
    except (ipaddress.AddressValueError, ValueError):
        return False


def get_tailnet_ipv4_addresses() -> list[str]:
    """Return Tailscale / CGNAT IPv4 addresses (100.64.0.0/10) as secondary candidates."""
    hosts: set[str] = set()
    try:
        import psutil

        for _iface_name, addrs in psutil.net_if_addrs().items():
            for a in addrs:
                if a.family == socket.AF_INET and is_tailnet_ipv4(a.address):
                    hosts.add(a.address)
    except Exception as exc:
        log.debug("psutil tailnet discovery error: %s", exc)
    return sorted(hosts)


def get_candidate_ipv4_addresses() -> list[str]:
    """Return physical LAN IPv4s first, followed by any active Tailscale IPv4s."""
    lan = get_lan_ipv4_addresses()
    tailnet = [ip for ip in get_tailnet_ipv4_addresses() if ip not in lan]
    return lan + tailnet
