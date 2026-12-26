import datetime as dt
import pathlib
import plistlib
import tempfile
import unittest

import library_sync as sync


class LibraryXMLTests(unittest.TestCase):
    def read(self, rows):
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / 'Library.xml'
            path.write_bytes(plistlib.dumps({'Tracks': {str(i): r for i, r in enumerate(rows)}}))
            return sync.read_export(path)

    def test_playlist_only_excluded_and_duplicate_prefers_plays(self):
        base = {'Name': 'Song', 'Artist': 'Artist', 'Album': 'Album', 'Persistent ID': 'ONE'}
        rows, total = self.read([base, {**base, 'Play Count': 3, 'Persistent ID': 'TWO'},
                                 {'Name': 'Playlist song', 'Playlist Only': True}])
        self.assertEqual((len(rows), total), (1, 2))
        self.assertEqual(rows[0]['persistent_id'], 'TWO')
        self.assertEqual(rows[0]['apple_plays'], 3)

    def test_metadata_utc_conversion_duration_and_release_calendar(self):
        rows, _ = self.read([{'Name': 'Song', 'Total Time': 206999, 'Date Added': dt.datetime(2026, 9, 30, 18),
                              'Release Date': dt.datetime(2020, 1, 1), 'Disc Number': 2,
                              'Track Count': 9, 'Rating': 80, 'Loved': True}])
        self.assertEqual(rows[0]['date_added'], '2026-10-01T01:00')
        self.assertEqual(rows[0]['duration_s'], 206)
        self.assertEqual(rows[0]['extra']['releaseDate'], '2020-01-01')
        self.assertEqual(rows[0]['extra']['trackCount'], 9)
        self.assertEqual(rows[0]['my_rating'], 80)

    def test_stable_id_preserves_track_after_metadata_rename(self):
        rows, _ = self.read([{'Name': 'New title', 'Artist': 'New artist', 'Persistent ID': 'STABLE'}])
        track = {**rows[0], 'id': 'TR00001', 'title': 'Old title', 'artist': 'Old artist',
                 'album_artist': 'Old artist', 'date_added': '2020-01-01T00:00', 'in_library': 1,
                 'logged': 100, 'plays_to_12_2024': 99}
        matches, _ = sync.match(rows, [track], {'STABLE': 'TR00001'})
        self.assertEqual(matches, {0: 'TR00001'})
        diff = sync.changes(rows[0], track)
        self.assertEqual(diff['title'], 'New title')
        self.assertNotIn('date_added', diff)
        self.assertNotIn('plays_to_12_2024', diff)

    def test_malformed_library_rejected(self):
        with self.assertRaises(ValueError):
            sync.read_xml(plistlib.dumps({'Other': {}}))


if __name__ == '__main__':
    unittest.main()
