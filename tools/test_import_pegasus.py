"""Refreshing Pegasus sources must retain verified passwords and recognize host aliases."""
import importlib.util
from pathlib import Path
import json
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('pegasus', Path(__file__).with_name('import-pegasus.py'))
pegasus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pegasus)


class ImportPasswordsTest(unittest.TestCase):
    def plan(self, existing, new_url='https://vik1ngf1le.online/f/Example123'):
        with tempfile.TemporaryDirectory() as cache:
            package = {'titleId': 'PPSA00001', 'title': 'Example', 'category': 'game',
                       'downloadLinks': [{'name': 'Base - VikingFile', 'url': new_url}]}
            Path(cache, 'dlps.json').write_text(json.dumps({'packages': [package]}), encoding='utf-8')
            games = {'PPSA00001': {'title': 'Example', 'platform': 'ps5', 'providers': ['vikingfile'], 'index': 0, 'ours': False}}
            with patch.object(pegasus, 'catalog_games', return_value=(games, [])), \
                    patch.object(pegasus, 'read_releases', return_value={'PPSA00001': existing}):
                return pegasus.build_plan(SimpleNamespace(cache=cache, new=True))

    def test_refresh_keeps_exact_password_across_viking_aliases(self):
        previous = [{'source': 'pegasus-dlps', 'url': 'https://vikingfile.com/f/Example123',
                     'archivePassword': '(DLPSGAME.COM)_123'}]
        rows = self.plan(previous)['records']['PPSA00001']
        self.assertEqual(rows[0]['archivePassword'], '(DLPSGAME.COM)_123')

    def test_the_closed_viking_address_is_written_as_the_main_one(self):
        rows = self.plan([], 'https://vik1ngfile.site/f/Example123')['records']['PPSA00001']
        self.assertEqual({rows[0]['url'], rows[0]['browserUrl']}, {'https://vikingfile.com/f/Example123'})

    def test_a_file_found_gone_does_not_come_back(self):
        with patch.object(pegasus, 'vikingfile_dead', return_value={'vikingfile.com:Example123'}):
            plan = self.plan([])
        self.assertEqual((plan['records'], plan['skipped']), ({}, {'dead': 1}))

    def test_rootz_and_buzzheavier_are_kept_as_the_app_names_them(self):
        for url, provider, key in (('https://www.rootz.so/d/uRzl2', 'Rootz', 'rootz.so'), ('https://buzzheavier.com/x8rnfsgq4xsl', 'Buzzheavier', 'buzzheavier')):
            row = self.plan([], url)['records']['PPSA00001'][0]
            self.assertEqual((row['provider'], row['url'], pegasus.spec_of(url)[2]), (provider, url, key))
            self.assertTrue(row['label'].endswith(' - ' + provider))
        with patch.object(pegasus, 'rootz_dead', return_value={'rootz.so:uRzl2'}):
            self.assertEqual(self.plan([], 'https://www.rootz.so/d/uRzl2')['skipped'], {'dead': 1})

    def test_a_password_is_not_assigned_to_another_file(self):
        previous = [{'source': 'pegasus-dlps', 'url': 'https://vikingfile.com/f/Other12345', 'archivePassword': 'Old'}]
        self.assertNotIn('archivePassword', self.plan(previous)['records']['PPSA00001'][0])

    def test_existing_manual_alias_is_not_added_as_a_duplicate(self):
        previous = [{'source': 'manual', 'url': 'https://vikingfile.com/f/Example123'}]
        self.assertEqual(self.plan(previous)['records'], {})

    def test_conflicting_existing_passwords_stop_before_writing(self):
        previous = [{'source': 'pegasus-dlps', 'url': 'https://vikingfile.com/f/Example123', 'archivePassword': value}
                    for value in ['One', 'Two']]
        with self.assertRaisesRegex(ValueError, 'Conflicting existing archive passwords'):
            self.plan(previous)


class TwoGamesOneIdTest(unittest.TestCase):
    """The PS5's one Call of Duty app gave Modern Warfare 4 the page of Modern Warfare 3 (2026-12-29)."""

    def plan(self, package, slug='dlps', games=None):
        with tempfile.TemporaryDirectory() as cache:
            Path(cache, slug + '.json').write_text(json.dumps({'packages': [{'category': 'game', **package}]}), encoding='utf-8')
            listed = {tid: {'title': title, 'platform': 'ps5', 'providers': [], 'index': 0, 'ours': False}
                      for tid, title in (games or {'PPSA01649': 'Call of Duty Modern Warfare 4', 'PPSA24263': 'Call of Duty Modern Warfare 3',
                                                   'PPSA24096': 'Cronos: The New Dawn'}).items()}
            with patch.object(pegasus, 'catalog_games', return_value=(listed, [])), patch.object(pegasus, 'read_releases', return_value={}):
                return pegasus.build_plan(SimpleNamespace(cache=cache, new=True))

    def package(self, title_id, title, *names):
        return {'titleId': title_id, 'title': title, 'downloadLinks': [
            {'name': name, 'url': 'https://vikingfile.com/f/File%05d' % n} for n, name in enumerate(names)]}

    def test_modern_warfare_3_and_4_share_an_id_and_stay_apart(self):
        four = self.plan(self.package('PPSA01649', 'Call of Duty: Modern Warfare 4', 'Dump - VikingFile'))['records']
        three = self.plan(self.package('PPSA01649', 'Call of Duty® Modern Warfare III', 'Dump - VikingFile'))['records']
        self.assertEqual((list(four), list(three)), (['PPSA01649'], ['PPSA24263']))
        self.assertEqual(three['PPSA24263'][0]['titleId'], 'PPSA01649')

    def test_another_games_title_is_left_out_and_named(self):
        plan = self.plan(self.package('PPSA24096', 'Days Gone Remastered', 'Dump - VikingFile'))
        self.assertEqual((plan['records'], [c[0] for c in plan['conflicts']]), ({}, ['PPSA24096']))

    def test_the_same_title_written_another_way_stays(self):
        for title in ('Cronos The New Dawn', '[exFAT] Cronos The New Dawn Deluxe Edition', 'Cronos: The New Dawn™ PS5'):
            self.assertIn('PPSA24096', self.plan(self.package('PPSA24096', title, 'Dump - VikingFile'))['records'], title)

    def test_superpsx_gives_whole_games_only(self):
        names = ('Version 1 - Game EXFAT · v01.011 · DLCs Merged · 4.xx - Viki', 'Backport 4.xx · @BestPig - Viki', 'Fix 6.xx - Viki',
                 'DLCs FPKG - Viki', 'Original files FPKG · 8.xx+ - Viki', 'Game · v01.005 - Viki', 'Game · v01.005 - Viki')
        rows = self.plan(self.package('PPSA24096', 'Cronos The New Dawn', *names), 'superpsx')['records']['PPSA24096']
        self.assertEqual([row['label'] for row in rows], ['Game EXFAT · v01.011 · 4.xx - Viki'])

    def test_padrinos_parts_and_add_ons_stay_out(self):
        names = ('USA 6.xx Base RAR #1 - Vikingfile', 'EUR 8.xx Only DLCs (PKG – DUPLEX) - Vikingfile', 'Viki - DLC (FFPFSC)',
                 'EXFAT v1.0 · DLCs Merged · BackPort 4.xx - Vikingfile', 'Vikingfile (EXFAT)')
        rows = self.plan(self.package('PPSA24096', 'Cronos The New Dawn', *names), 'padrino-store')['records']['PPSA24096']
        self.assertEqual([row['label'] for row in rows], ['EXFAT v1.0 · BackPort 4.xx - Vikingfile', 'Vikingfile (EXFAT)'])


if __name__ == '__main__':
    unittest.main()
