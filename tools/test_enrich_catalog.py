"""Offline regression checks for the enrichment tool's title-list refresh."""
import gzip
import importlib.util
import io
import json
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


def logo_png(size, letters=None, colour=(255, 255, 255, 255), back=(0, 0, 0, 0)):
    image = enrich.Image.new("RGBA", size, back)
    if letters:
        image.paste(colour, letters)
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


def store_page(cache):
    return '<script id="env" type="application/json">' + json.dumps({"cache": cache}) + "</script>"


class LogosTest(unittest.TestCase):
    LINE = CoverFallbacksTest.LINE
    LOGO = "https://image.api.playstation.com/vulcan/ap/rnd/202206/0720/own.png"
    MEDIA = [{"role": "MASTER", "url": "https://x/m.png"}, {"role": "LOGO", "url": LOGO}]
    OTHER = [{"role": "LOGO", "url": "https://x/other.png"}]

    def test_the_games_own_logo_wins_over_an_add_ons(self):
        page = store_page({"Product:A": {"storeDisplayClassification": "ADD_ON_PACK", "media": self.OTHER},
                           "Product:B": {"storeDisplayClassification": "FULL_GAME", "media": self.OTHER},
                           "Concept:9": {"media": self.OTHER}, "Concept:7": {"name": "Example", "media": self.MEDIA}})
        self.assertEqual(enrich.logo_in_page(page, "7"), {"logo": self.LOGO, "name": "Example"})
        only = store_page({"Product:A": {"storeDisplayClassification": "ADD_ON_PACK", "media": self.OTHER},
                           "Concept:7": {"media": None}})
        self.assertEqual(enrich.logo_in_page(only, "7"), {"logo": "", "name": ""})
        self.assertEqual(enrich.logo_in_page("<html>refused</html>", "7"), {"logo": "", "name": ""})

    @unittest.skipIf(enrich.Image is None, "needs Pillow")
    def test_what_a_logo_looks_like(self):
        self.assertEqual(enrich.logo_look(logo_png((400, 100), (10, 10, 100, 60))), {"aspect": 4.0, "dark": False})
        letters = enrich.Image.open(io.BytesIO(logo_png((200, 100))))
        for x in range(10, 190, 20):
            letters.paste((10, 10, 10, 255), (x, 20, x + 8, 80))
        out = io.BytesIO()
        letters.save(out, "PNG")
        self.assertEqual(enrich.logo_look(out.getvalue()), {"aspect": 2.0, "dark": True})
        self.assertEqual(enrich.logo_look(logo_png((200, 100), (10, 10, 150, 80), (10, 10, 10, 255))), {"skip": "dark"})
        shaded = logo_png((200, 100), (10, 10, 40, 80), (120, 0, 0, 255))
        self.assertEqual(enrich.logo_look(shaded), {"skip": "dark"})
        self.assertEqual(enrich.logo_look(logo_png((200, 100), back=(255, 255, 255, 255))), {"skip": "not transparent"})
        self.assertEqual(enrich.logo_look(logo_png((200, 100))), {"skip": "empty"})
        self.assertEqual(enrich.logo_look(b"<html>"), {"skip": "unreadable"})

    def test_the_line_keeps_everything_else(self):
        before = enrich.parse_line(self.LINE)
        line = enrich.edit_logo(self.LINE, self.LOGO, {"aspect": 1.778, "dark": True})
        after = enrich.parse_line(line)
        self.assertEqual({key: after["art"].pop(key) for key in ("logo", "logoAspect", "logoDark")},
                         {"logo": self.LOGO, "logoAspect": 1.778, "logoDark": True})
        self.assertEqual(after, before)
        self.assertEqual(enrich.edit_logo(line, "https://x/2.png", {"aspect": 1, "dark": False}), line)

    def test_a_logo_of_another_game_or_of_the_whole_series_is_not_taken(self):
        for title, name, same in (("Call of Duty Modern Warfare II", "Call of Duty", False), ("Park Beyond", "Sonic Origins", False),
                                  ("Metal Gear Solid 3 Snake Eater", "METAL GEAR SOLID 2: Sons of Liberty", False),
                                  ("Darkest Dungeon 2", "Darkest Dungeon II", True), ("Skyrim", "The Elder Scrolls V: Skyrim Special Edition", True),
                                  ("Fairy Tail 2 Ultimate Edition", "FAIRY TAIL 2", True), ("Madden NFL 25", "EA SPORTS Madden NFL 25", True)):
            self.assertEqual(enrich.logo_is_of(title, name), same, title)

    def test_a_refused_page_is_asked_again_and_an_empty_one_is_not(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = enrich.Cache(directory)
            with patch.object(enrich, "fetch", return_value=None):
                self.assertIsNone(enrich.store_logo(cache, "7", "UP"))
            page = gzip.compress(store_page({"Concept:7": {"media": []}}).encode())
            with patch.object(enrich, "fetch", return_value=page) as fetch:
                self.assertEqual(enrich.store_logo(cache, "7", "UP"), {"logo": "", "name": ""})
                self.assertEqual(enrich.store_logo(cache, "7", "UP"), {"logo": "", "name": ""})
                self.assertEqual(fetch.call_count, 1)


if __name__ == "__main__":
    unittest.main()
