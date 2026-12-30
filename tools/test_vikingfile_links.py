import importlib.util
import os
import unittest

spec = importlib.util.spec_from_file_location("vikingfile_links", os.path.join(os.path.dirname(os.path.abspath(__file__)), "vikingfile-links.py"))
links = importlib.util.module_from_spec(spec)
spec.loader.exec_module(links)

A, B, C = "Aaaaaaaaaa", "Bbbbbbbbbb", "Cccccccccc"
row = lambda code, **more: {"url": f"https://vikingfile.com/f/{code}", **more}


class VikingFileLinks(unittest.TestCase):
    def test_only_records_with_no_live_vikingfile_address_go(self):
        keeper = {"url": "https://filekeeper.net/aaaaaaaaaaaa"}
        mixed = row(A, browserUrl=f"https://vik1ngf1le.online/f/{B}")
        case = row(A.lower())
        self.assertEqual(links.without_dead([row(A), row(B), keeper, mixed, case], {A}), [row(B), keeper, mixed, case])

    def test_a_split_archive_goes_whole_and_its_other_copy_stays(self):
        part = lambda code, number, **more: row(code, record="one", label=f"USA Base - Vikingfile part {number}", **more)
        first, second = [part(A, 1), part(B, 2)], [part("Dddddddddd", 1), part("Eeeeeeeeee", 2)]
        other = part("Ffffffffff", 1) | {"record": "two"}
        self.assertEqual(links.without_dead([*first, *second, other], {B}), [*second, other])
        self.assertEqual(links.without_dead([*first, *second], {"Eeeeeeeeee"}), first)

    def test_dead_needs_two_checks_and_an_unclear_answer_stops(self):
        looks = []
        def ask(batch):
            looks.append(batch)
            return {code: code == C or (code == B and len(looks) > 1) for code in batch}
        self.assertEqual(links.check({A, B, C}, ask=ask, pause=0), {A})
        self.assertEqual(looks, [[A, B, C], [A, B]])
        def refused(batch):
            raise ValueError("busy")
        with self.assertRaises(ValueError):
            links.check({A}, ask=refused, pause=0)

    def test_the_provider_leaves_and_the_rest_of_the_line_stays(self):
        line = '    { "id": "PPSA1", "providers": ["akirabox", "vikingfile"], "art": {} },\r'
        self.assertEqual(links.without_provider(line), line.replace(', "vikingfile"', ''))


if __name__ == "__main__":
    unittest.main()
