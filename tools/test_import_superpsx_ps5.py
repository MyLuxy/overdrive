import importlib.util
import os
import unittest

spec = importlib.util.spec_from_file_location("superpsx_ps5", os.path.join(os.path.dirname(os.path.abspath(__file__)), "import-superpsx-ps5.py"))
ps5 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ps5)

FK = "https://filekeeper.net/"


def page(*sections):
    return {"content": "".join(f'<div class="spsx-ver"><div class="spsx-ver-t"></div><div class="spsx-file"><span class="spsx-file-name">{name}</span>'
                               + "".join(f'<a class="spsx-host" href="{url}">FileK</a>' for url in urls)
                               + '<span class="spsx-pass-v">SuperPSX</span></div></div>' for name, urls in sections)}


def post(title, ids=("PPSA00001",)):
    return {"title": title, "ids": list(ids), "region": "EUR", "downloads": ["https://www.superpsx.com/dll-a/"]}


def plan(posts, pages, games=None, releases=None, dead=()):
    games = games or {"PPSA00001": {"title": "Demo", "platform": "ps5"}}
    return ps5.build_plan(posts, {"dll-a": pages}, games, releases or {}, set(dead), True)


class SuperPsxPs5(unittest.TestCase):
    def test_headings_give_version_and_words_and_never_dlc(self):
        self.assertEqual(ps5.section_of("Game (v01.002) (BackPort 4.xx) (DLCs Merged) (EXFAT)"), ("01.002", ["exFAT", "BackPort 4.xx"]))
        self.assertEqual(ps5.section_of("Game ( v01.006.000 ) (BackPort 4.xx+)(FPKG)"), ("01.006.000", ["FPKG", "BackPort 4.xx+"]))
        for name in ("DLC (3)", "Update v1.02", "Fix (9.xx to 12.xx) (FPKG)", "Backport (4.xx Only) (FPKG)", "Game Part 1"):
            self.assertIsNone(ps5.section_of(name), name)

    def test_only_single_live_unknown_filekeeper_games_come_in(self):
        a, b, c, d = (letter * 12 for letter in "abcd")
        body = page(("Game (v01.002) (FPKG)", [FK + a, "https://vikingfile.com/f/Ab01234567", "https://datanodes.to/" + "f" * 12]), ("Game (v01.003)", [FK + b]),
                    ("Game (v01.004)", [FK + c]), ("Game (v01.006)", [FK + "download"]), ("Game (v01.005)", [FK + d, FK + "e" * 12]))
        records, new, skipped = plan([post("Demo PS5")], body, releases={"PPSA00001": [{"url": FK + c}]}, dead={"filekeeper.net:" + b})
        self.assertEqual([r["url"] for r in records["PPSA00001"]], [FK + a])
        self.assertEqual(records["PPSA00001"][0]["label"], "EUR 01.002 Base FPKG - FileKeeper")
        self.assertEqual(records["PPSA00001"][0]["archivePassword"], "SuperPSX")
        self.assertEqual((new, skipped), ({}, {"dead": 1, "known": 1, "part of a set": 2}))

    def test_another_region_joins_the_same_title_and_a_ps4_game_gets_a_twin(self):
        body = page(("Game (v01.002)", [FK + "a" * 12]))
        records, new, _ = plan([post("Demo Deluxe Edition PS5", ["PPSA00002"])], body)
        self.assertEqual((records["PPSA00001"][0]["titleId"], new), ("PPSA00002", {}))
        records, new, _ = plan([post("Demo PS5", ["PPSA00002"])], body, games={"CUSA00001": {"title": "Demo", "platform": "ps4"}})
        self.assertEqual(new["PPSA00002"]["twin"], "CUSA00001")

    def test_the_files_own_id_is_kept_on_the_posts_game(self):
        records, new, _ = ps5.build_plan([post("Demo PS5")], {"dll-a": page(("Game (v01.002)", [FK + "a" * 12]))},
                                         {"PPSA00001": {"title": "Demo", "platform": "ps5"}}, {}, set(), True, {"a" * 12: "PPSA00009"})
        self.assertEqual((records["PPSA00001"][0]["titleId"], new), ("PPSA00009", {}))

    def test_a_post_with_several_ids_and_no_named_file_is_left_out(self):
        records, _, skipped = plan([post("Demo PS5", ["PPSA00001", "PPSA00002"])], page(("Game", [FK + "a" * 12])))
        self.assertEqual((records, skipped), ({}, {"no title id": 1}))


if __name__ == "__main__":
    unittest.main()
