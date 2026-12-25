import importlib.util
import os
import unittest

spec = importlib.util.spec_from_file_location("filekeeper_links", os.path.join(os.path.dirname(os.path.abspath(__file__)), "filekeeper-links.py"))
links = importlib.util.module_from_spec(spec)
spec.loader.exec_module(links)

A, B = "aaaaaaaaaaaa", "bbbbbbbbbbbb"
row = lambda code, **more: {"url": f"https://filekeeper.net/{code}/Game.pkg", **more}


class FileKeeperLinks(unittest.TestCase):
    def test_only_records_with_no_live_filekeeper_address_go(self):
        viking = {"url": "https://vikingfile.com/f/Ab01234567"}
        akira = {"url": f"https://akirabox.com/{A}/file"}
        mixed = row(A, browserUrl=f"https://filekeeper.net/{B}")
        self.assertEqual(links.without_dead([row(A), row(B), viking, akira, mixed], {A}), [row(B), viking, akira, mixed])

    def test_dead_needs_two_404_and_other_answers_keep_the_link(self):
        answers = {A: [404, 404], B: [404, 200], "c" * 12: [200], "d" * 12: [0]}
        dead, unanswered = links.check(answers, ask=lambda code: answers[code].pop(0), pause=0)
        self.assertEqual((dead, unanswered), ({A}, {"d" * 12}))

    def test_the_page_names_the_files_title_id(self):
        page = '<title>Download x</title><span class="t" id="dl-filename">[SPSX]-Demo-PPSA05213-EUR-FPKG.pkg</span>'
        self.assertEqual(links.FILE_ID.search(page).group(1), "PPSA05213")

    def test_the_provider_leaves_and_the_rest_of_the_line_stays(self):
        line = '    { "id": "PPSA1", "title": "X", "providers": ["akirabox", "filekeeper", "vikingfile"], "art": {} },\r'
        self.assertEqual(links.without_provider(line), line.replace('"filekeeper", ', ''))
        self.assertEqual(links.without_provider('"providers": ["filekeeper"]'), '"providers": []')


if __name__ == "__main__":
    unittest.main()
