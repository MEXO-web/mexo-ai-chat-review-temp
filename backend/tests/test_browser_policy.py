import unittest
from unittest.mock import patch

from browser_policy import (
    NavigationDenied,
    action_requires_confirmation,
    validate_navigation_url,
)


class BrowserPolicyTests(unittest.TestCase):
    def test_accepts_public_https_host(self):
        url = validate_navigation_url(
            "https://example.com/path",
            resolver=lambda host: {"93.184.216.34"},
        )
        self.assertEqual(url, "https://example.com/path")

    def test_rejects_localhost_and_private_ip(self):
        with self.assertRaises(NavigationDenied):
            validate_navigation_url("http://localhost")
        with self.assertRaises(NavigationDenied):
            validate_navigation_url("http://127.0.0.1")
        with self.assertRaises(NavigationDenied):
            validate_navigation_url(
                "https://example.com",
                resolver=lambda host: {"10.0.0.8"},
            )

    def test_rejects_unsupported_schemes_ports_and_userinfo(self):
        for url in ("file:///etc/passwd", "ftp://example.com", "https://example.com:8443", "https://u:p@example.com"):
            with self.subTest(url=url), self.assertRaises(NavigationDenied):
                validate_navigation_url(url, resolver=lambda host: {"93.184.216.34"})

    def test_rejects_standard_port_when_it_does_not_match_scheme(self):
        for url in ("http://example.com:443", "https://example.com:80"):
            with self.subTest(url=url), self.assertRaises(NavigationDenied):
                validate_navigation_url(url, resolver=lambda host: {"93.184.216.34"})

    def test_rejects_mixed_public_and_private_dns_answers(self):
        with self.assertRaises(NavigationDenied):
            validate_navigation_url(
                "https://example.com",
                resolver=lambda host: {"93.184.216.34", "192.168.1.10"},
            )

    def test_high_impact_actions_need_confirmation(self):
        self.assertTrue(action_requires_confirmation("send_message"))
        self.assertTrue(action_requires_confirmation("delete_data"))
        self.assertFalse(action_requires_confirmation("read_page"))


if __name__ == "__main__":
    unittest.main()
