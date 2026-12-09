"""Lossless resource packing and path validation, without a console/toolchain."""
# Copyright (C) 2026 PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
import json
from pathlib import Path
import tempfile
import unittest
from resource_packs import pack_resources, CHUNK_BYTES


class ResourcePackTests(unittest.TestCase):
    def fixture(self, root):
        app = root / "app"
        originals = {"data/releases/PPSA00001.json": b'[ {"url":"https://example.com/a?x=1&y=2","archivePassword":"A+B (x)"} ]\r\n',
                     "data/pages/PPSA00001.json": '{"about":["日本語 è 😀"],"shots":[],"summary":""}\n'.encode()}
        files = {}
        for name, raw in originals.items():
            path = app / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
            files[Path(name)] = path
        return files, originals

    def test_exact_text_preservation_and_unchanged_sources(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); files, originals = self.fixture(root)
            packed = pack_resources(files, {"data/catalog": ["data/releases", "data/pages"]}, root / "out")
            index = json.loads(packed[Path("data/catalog/index.json")].read_bytes())
            self.assertEqual(index["format"], 1)
            self.assertEqual(set(index["files"]), set(originals))
            for name, raw in originals.items():
                pack = json.loads(packed[Path("data/catalog") / index["files"][name]].read_bytes())
                self.assertEqual(pack[name].encode(), raw)
                self.assertEqual(files[Path(name)].read_bytes(), raw)
                self.assertNotIn(Path(name), packed)
            self.assertEqual({p: f.read_bytes() for p, f in packed.items()},
                {p: f.read_bytes() for p, f in pack_resources(files, {"data/catalog": ["data/releases", "data/pages"]}, root / "other").items()})

    def test_bounded_chunks_and_unpacked_resources_are_preserved(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); files, _ = self.fixture(root)
            for i in range(8):
                path = root / f"large{i}.json"; path.write_text(json.dumps({"text": "a" * 80000}))
                files[Path(f"data/pages/PPSA{i + 2:05d}.json")] = path
            font = root / "font.txt"; font.write_bytes(b'license'); files[Path("third_party/font.txt")] = font
            packed = pack_resources(files, {"data/catalog": ["data/releases", "data/pages"]}, root / "out")
            self.assertIs(packed[Path("third_party/font.txt")], font)
            chunks = [p for p in packed if p.name.startswith("pack-")]
            self.assertGreater(len(chunks), 1)
            self.assertTrue(all(packed[p].stat().st_size <= CHUNK_BYTES for p in chunks))

    def test_invalid_paths_collisions_and_invalid_json_fail_before_writing(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); files, _ = self.fixture(root)
            for output, directories in [("../outside", ["data/pages"]), ("/absolute", ["data/pages"]),
                                        ("sce_sys/pack", ["data/pages"]), ("data/catalog", ["../outside"]),
                                        ("data/pages", ["data/pages"]), ("data/catalog", ["missing"])]:
                with self.assertRaises(ValueError):
                    pack_resources(files, {output: directories}, root / "out")
            next(iter(files.values())).write_text("not JSON")
            with self.assertRaises(ValueError):
                pack_resources(files, {"data/catalog": ["data/releases"]}, root / "out")


if __name__ == "__main__":
    unittest.main()
