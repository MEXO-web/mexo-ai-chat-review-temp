"""Security policy primitives for the shared MEXO Web Agent.

This module is deliberately not a browser executor. Navigation must pass this
policy in the browser worker, and the worker must additionally enforce network
egress restrictions to prevent DNS rebinding and redirect-based SSRF.
"""
from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlsplit


class NavigationDenied(ValueError):
    """Raised when a destination is outside the public-web navigation policy."""


def _resolved_addresses(hostname: str) -> set[str]:
    try:
        rows = socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise NavigationDenied("destination_host_unresolved") from exc
    return {row[4][0].split("%", 1)[0] for row in rows}


def validate_navigation_url(url: str, resolver=_resolved_addresses) -> str:
    """Return a normalized public HTTP(S) URL or reject it.

    The browser worker must call this for every initial URL and redirect.
    DNS results must also be pinned/checked at connection time by network
    egress controls; a one-time DNS lookup alone is not sufficient.
    """
    if not isinstance(url, str) or not url or len(url) > 2048:
        raise NavigationDenied("invalid_url")
    try:
        parts = urlsplit(url.strip())
        port = parts.port
    except ValueError as exc:
        raise NavigationDenied("invalid_url") from exc
    scheme = parts.scheme.lower()
    if scheme not in {"http", "https"}:
        raise NavigationDenied("unsupported_scheme")
    if not parts.hostname or parts.username is not None or parts.password is not None:
        raise NavigationDenied("invalid_authority")
    allowed_port = 80 if scheme == "http" else 443
    if port is not None and port != allowed_port:
        raise NavigationDenied("unsupported_port")
    host = parts.hostname.rstrip(".").lower()
    if host in {"localhost", "localhost.localdomain"} or host.endswith(
        (".localhost", ".local", ".internal", ".test", ".invalid")
    ):
        raise NavigationDenied("non_public_hostname")
    try:
        addresses = {str(ipaddress.ip_address(host))}
    except ValueError:
        addresses = resolver(host)
    if not addresses:
        raise NavigationDenied("destination_host_unresolved")
    for address in addresses:
        try:
            ip = ipaddress.ip_address(address)
        except ValueError as exc:
            raise NavigationDenied("invalid_dns_answer") from exc
        if not ip.is_global:
            raise NavigationDenied("non_public_network")
    return parts.geturl()


CONFIRMATION_ACTIONS = frozenset({
    "send_message",
    "publish_content",
    "delete_data",
    "purchase",
    "submit_payment",
    "change_security_settings",
    "upload_publicly",
})


def action_requires_confirmation(action: str) -> bool:
    """High-impact actions require a fresh, explicit user confirmation."""
    return action in CONFIRMATION_ACTIONS


MAX_ACTIONS_PER_TASK = 40
MAX_NAVIGATION_REDIRECTS = 8
