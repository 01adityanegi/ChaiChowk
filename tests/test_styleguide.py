import unittest
from app import create_app


class StyleguideTestCase(unittest.TestCase):
    def setUp(self):
        self.app = create_app()
        self.client = self.app.test_client()

    def test_styleguide_page_renders_successfully(self):
        res = self.client.get("/styleguide")
        self.assertEqual(res.status_code, 200)
        html = res.get_data(as_text=True)
        # Must contain brand name 'Chai Chowk'
        self.assertIn("Chai Chowk Design System", html)
        self.assertNotIn("ChaiChowk", html)
        # Must contain Roasted Copper tokens
        self.assertIn("--bg-deep", html)
        self.assertIn("#14100D", html)
        self.assertIn("#C8773E", html)
        self.assertIn("#7C9A82", html)
        self.assertIn("#E0A93B", html)
        self.assertIn("#C4533F", html)
        # Must contain Fraunces & Inter font specimens
        self.assertIn("Fraunces", html)
        self.assertIn("Inter", html)
        # Must contain Lucide icon symbols
        self.assertIn("#icon-crown", html)
        self.assertIn("#icon-gem", html)
        self.assertIn("#icon-coffee", html)
        self.assertIn("#icon-sparkles", html)

    def test_tokens_css_contains_roasted_copper_palette(self):
        res = self.client.get("/static/css/tokens.css")
        self.assertEqual(res.status_code, 200)
        css = res.get_data(as_text=True)
        self.assertIn("#14100D", css)
        self.assertIn("#1E1814", css)
        self.assertIn("#2A211B", css)
        self.assertIn("#F4EBDD", css)
        self.assertIn("#C8773E", css)
        self.assertIn("#7C9A82", css)
        self.assertIn("#E0A93B", css)
        self.assertIn("#C4533F", css)
        self.assertIn("prefers-reduced-motion", css)
        self.assertIn(":focus-visible", css)


if __name__ == "__main__":
    unittest.main()
