import unittest
from unittest.mock import patch

from providers import is_web_search_request, search_web


class WebResearchTests(unittest.TestCase):
    def test_explicit_arabic_search_phrases_are_detected(self):
        for message in (
            "ابحث عن أفضل محركات الألعاب",
            "هاتلي معلومة من النت عن Vulkan",
            "عايز أحدث معلومات من الإنترنت",
        ):
            with self.subTest(message=message):
                self.assertTrue(is_web_search_request(message))

    def test_ordinary_chat_does_not_force_web_search(self):
        self.assertFalse(is_web_search_request("اشرح لي الفرق بين Unity و Unreal"))

    def test_explicit_search_opt_out_does_not_trigger_web_search(self):
        for message in (
            "ما تبحثش على النت، اشرح لي Vulkan",
            "مش عايز معلومة من النت، اشرح الفرق",
            "لا تستخدم الإنترنت في الإجابة",
        ):
            with self.subTest(message=message):
                self.assertFalse(is_web_search_request(message))

    @patch.dict("os.environ", {"TAVILY_API_KEY": "test-key"})
    @patch("providers._post_json")
    def test_search_returns_page_content_and_canonical_source_url(self, post):
        post.return_value = {
            "results": [{
                "title": "Official documentation",
                "url": "https://example.com/docs",
                "raw_content": "Full extracted page text",
                "content": "Short snippet",
                "score": 0.95,
            }]
        }
        results = search_web("test query")
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["url"], "https://example.com/docs")
        self.assertEqual(results[0]["content"], "Full extracted page text")
        self.assertEqual(post.call_args.args[0], "https://api.tavily.com/search")
        self.assertTrue(post.call_args.args[1]["include_raw_content"])


if __name__ == "__main__":
    unittest.main()
