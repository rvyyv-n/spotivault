"""Unit tests for Pass 1 Bundle 2: In-app music search across Catalog, YouTube, and SoundCloud."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

COMPANION_DIR = Path(__file__).resolve().parents[1] / "local-vault-companion"
if str(COMPANION_DIR) not in sys.path:
    sys.path.insert(0, str(COMPANION_DIR))

import media_engine as me_mod  # noqa: E402


class MusicSearchTests(unittest.TestCase):
    def test_empty_query_returns_empty(self) -> None:
        res = me_mod.search_music_sources("   ")
        self.assertEqual(res["results"], [])
        self.assertEqual(res["counts"], {"catalog": 0, "youtube": 0, "soundcloud": 0})

    def test_combines_catalog_youtube_and_soundcloud_deduplicating_urls(self) -> None:
        fake_cat = [
            {
                "id": "cat-1",
                "source": "catalog",
                "source_label": "Apple Music Catalog",
                "kind": "album",
                "title": "Blonde",
                "artist": "Frank Ocean",
                "album": "Blonde",
                "year": "2016",
                "duration": 0.0,
                "track_count": 17,
                "thumbnail": "https://img/blonde.jpg",
                "url": "https://music.apple.com/us/album/blonde/1146195596",
            }
        ]
        fake_yt_entries = [
            {
                "id": "r4l9bFqgMaQ",
                "title": "Frank Ocean - Nights",
                "uploader": "Frank Ocean",
                "duration": 307,
            },
            {
                "id": "r4l9bFqgMaQ",
                "webpage_url": "https://www.youtube.com/watch?v=r4l9bFqgMaQ",
                "title": "Duplicate YT entry",
                "uploader": "Frank Ocean",
                "duration": 307,
            },
        ]
        fake_sc_entries = [
            {
                "id": "sc1",
                "webpage_url": "https://soundcloud.com/frank/nights-demo",
                "title": "Nights (Demo)",
                "uploader": "frank",
                "duration": 290,
                "thumbnail": "https://img/sc.jpg",
            }
        ]

        def fake_ytdlp(spec, cookie_args=None):
            if spec.startswith("ytsearch"):
                return fake_yt_entries
            if spec.startswith("scsearch"):
                return fake_sc_entries
            return []

        with mock.patch.object(me_mod, "_search_catalog_itunes", return_value=fake_cat), \
             mock.patch.object(me_mod, "_yt_dlp_search_entries", side_effect=fake_ytdlp):
            res = me_mod.search_music_sources("Frank Ocean Nights", sources="all", limit=10)

        self.assertEqual(res["query"], "Frank Ocean Nights")
        urls = [r["url"] for r in res["results"]]
        self.assertEqual(len(urls), 3)
        self.assertIn("https://music.apple.com/us/album/blonde/1146195596", urls)
        self.assertIn("https://www.youtube.com/watch?v=r4l9bFqgMaQ", urls)
        self.assertIn("https://soundcloud.com/frank/nights-demo", urls)
        self.assertEqual(res["counts"]["catalog"], 1)
        self.assertEqual(res["counts"]["soundcloud"], 1)


if __name__ == "__main__":
    unittest.main()
