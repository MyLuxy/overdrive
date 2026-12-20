"""Offline regression checks for the enrichment tool's title-list refresh."""
import importlib.util
import os
import pathlib
import tempfile
import types
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("enrich_catalog", pathlib.Path(__file__).with_name("enrich-catalog.py"))
enrich = importlib.util.module_from_spec(spec)
spec.loader.exec_module(enrich)

TITLE_LIST = b"titleId\tconceptId\tname\tcontentId\nCUSA00001_00\t100\tExample\tEP0000\n"


class TitleListsTest(unittest.TestCase):
    def test_missing_and_expired_lists_are_downloaded(self):
        for expired in (False, True):
            with self.subTest(expired=expired), tempfile.TemporaryDirectory() as directory:
                cache = enrich.Cache(directory)
                if expired:
                    for platform in ("PS5", "PS4"):
                        path = cache.directory / f"{platform}_Titles.tsv"
                        path.write_bytes(TITLE_LIST)
                        os.utime(path, (0, 0))
                with patch.object(enrich, "fetch", return_value=TITLE_LIST) as fetch:
                    concept, region, names, siblings = enrich.load_titles(cache)
                self.assertEqual([call.args[0] for call in fetch.call_args_list], [
                    f"https://raw.githubusercontent.com/andshrew/PlayStation-Titles/main/{platform}_Titles.tsv"
                    for platform in ("PS5", "PS4")
                ])
                self.assertEqual(concept["CUSA00001"], "100")
                self.assertEqual(region["CUSA00001"], "EP")
                self.assertEqual(names["CUSA00001"], "Example")
                self.assertIn("CUSA00001", siblings["100"])
                for platform in ("PS5", "PS4"):
                    self.assertEqual((cache.directory / f"{platform}_Titles.tsv").read_bytes(), TITLE_LIST)

    def test_fresh_lists_do_not_download(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = enrich.Cache(directory)
            for platform in ("PS5", "PS4"):
                (cache.directory / f"{platform}_Titles.tsv").write_bytes(TITLE_LIST)
            with patch.object(enrich, "fetch") as fetch:
                enrich.load_titles(cache)
            fetch.assert_not_called()


class CoverFallbacksTest(unittest.TestCase):
    LINE = ('    { "id": "PPSA37954", "title": "CRYMELIGHT", "platform": "ps5", "providers": ["vikingfile"], '
            '"art": { "cover": "https://pegasus-dl.dev/api/posters/abc", "tint": "#cbc2c2", "hero": "https://example.com/h.png" }, '
            '"region": "JPN" },')
    FALLBACK = "https://image.api.playstation.com/vulcan/ap/rnd/202610/0211/x.png?w=440&thumb=false"

    def test_only_covers_without_a_second_copy_on_a_fragile_host_are_taken(self):
        game = enrich.parse_line(self.LINE)
        self.assertTrue(enrich.fragile_cover(game))
        game["art"]["coverFallbacks"] = [self.FALLBACK]
        self.assertFalse(enrich.fragile_cover(game))
        game["art"] = {"cover": self.FALLBACK}
        self.assertFalse(enrich.fragile_cover(game))
        self.assertFalse(enrich.fragile_cover({"art": {}}))

    def test_the_fallback_goes_right_after_the_cover_and_nothing_else_changes(self):
        edited = enrich.edit_fallbacks(self.LINE, [self.FALLBACK])
        game = enrich.parse_line(edited)
        self.assertEqual(game["art"]["coverFallbacks"], [self.FALLBACK])
        self.assertEqual(list(game["art"]), ["cover", "coverFallbacks", "tint", "hero"])
        self.assertEqual(edited.replace(f', "coverFallbacks": ["{self.FALLBACK}"]', ""), self.LINE)
        self.assertEqual(enrich.edit_fallbacks(edited, ["https://example.com/other.png"]), edited)

    def test_a_catalog_line_with_javascript_in_it_does_not_stop_the_run(self):
        script = '    { "id": "PPSA38500", "title": "GTA VI", "art": { "cover": "https://example.com/c.png", "logo": gtaViLogo } },'
        lines = [script, self.LINE]
        args = types.SimpleNamespace(ids=None, write=False, igdb_only=True, no_search=True, workers=1)
        with tempfile.TemporaryDirectory() as directory, patch.object(enrich, "load_titles", return_value=({}, {}, {}, {})), \
                patch.object(enrich, "chihiro", return_value=None):
            self.assertEqual(enrich.run_fallbacks(args, enrich.Cache(directory), None, lines), {})


if __name__ == "__main__":
    unittest.main()
