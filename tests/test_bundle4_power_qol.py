"""Unit tests for Pass 1 Bundle 4: QR transfer, Lyrics (.lrc + LRCLIB), and LUFS normalization."""

from __future__ import annotations

import io
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from unittest import mock

COMPANION_DIR = Path(__file__).resolve().parents[1] / "local-vault-companion"
if str(COMPANION_DIR) not in sys.path:
    sys.path.insert(0, str(COMPANION_DIR))

import lyrics as lrc_mod  # noqa: E402
import qr_transfer as qr_mod  # noqa: E402


class QrCodeAndTransferTests(unittest.TestCase):
    def test_qr_matrix_and_svg_versions(self) -> None:
        short_url = "http://192.168.1.5:51234/t/abc1234567890"
        mat = qr_mod.generate_qr_matrix(short_url)
        size = len(mat)
        self.assertIn(size, {21, 25, 29, 33, 37, 41})
        self.assertTrue(all(len(row) == size for row in mat))
        # Top-left finder pattern outer 7x7 ring dark corners + center 3x3 dark
        self.assertTrue(mat[0][0])
        self.assertTrue(mat[0][6])
        self.assertTrue(mat[6][0])
        self.assertTrue(mat[3][3])
        self.assertFalse(mat[1][1])

        svg = qr_mod.generate_qr_svg(short_url)
        self.assertTrue(svg.startswith("<svg "))
        self.assertTrue(svg.endswith("</svg>"))
        self.assertIn("<rect ", svg)

    def test_ephemeral_single_track_and_album_zip_transfer(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            f1 = root / "01 - Track One.m4a"
            f2 = root / "02 - Track Two.m4a"
            f1.write_bytes(b"FAKE-M4A-ONE-12345")
            f2.write_bytes(b"FAKE-M4A-TWO-67890")

            mgr = qr_mod.TransferManager(default_ttl_seconds=60)
            try:
                # 1. Single track transfer over loopback
                s1 = mgr.create_transfer(
                    [{"path": str(f1), "filename": f1.name}],
                    label="Track One",
                    bind_host="127.0.0.1",
                    public_host="127.0.0.1",
                )
                self.assertFalse(s1["is_zip"])
                self.assertIn("<svg", s1["qr_svg"])
                with urllib.request.urlopen(s1["url"], timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    self.assertEqual(resp.read(), b"FAKE-M4A-ONE-12345")

                # Invalid token must return 404
                bad_url = s1["url"].rsplit("/", 1)[0] + "/wrong-token"
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(bad_url, timeout=5)
                self.assertEqual(ctx.exception.code, 404)

                self.assertTrue(mgr.close_transfer(s1["token"]))

                # 2. Multi-track album ZIP transfer
                s2 = mgr.create_transfer(
                    [
                        {"path": str(f1), "filename": f1.name},
                        {"path": str(f2), "filename": f2.name},
                    ],
                    label="My Album",
                    bind_host="127.0.0.1",
                    public_host="127.0.0.1",
                )
                self.assertTrue(s2["is_zip"])
                self.assertEqual(s2["track_count"], 2)
                with urllib.request.urlopen(s2["url"], timeout=5) as resp:
                    raw_zip = resp.read()
                with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
                    self.assertEqual(sorted(zf.namelist()), ["01 - Track One.m4a", "02 - Track Two.m4a"])
                    self.assertEqual(zf.read("01 - Track One.m4a"), b"FAKE-M4A-ONE-12345")
                    self.assertEqual(zf.read("02 - Track Two.m4a"), b"FAKE-M4A-TWO-67890")
            finally:
                mgr.close_all()


class LyricsTests(unittest.TestCase):
    def test_sidecar_lrc_roundtrip_and_delete(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            audio = Path(td) / "Nights.m4a"
            audio.write_bytes(b"stub")

            empty = lrc_mod.read_sidecar_lyrics(audio)
            self.assertFalse(empty["has_sidecar"])

            sample_lrc = "[00:05.12] Round your city, round the clock\n[00:09.40] Everybody needs you"
            saved = lrc_mod.save_sidecar_lyrics(audio, sample_lrc)
            self.assertTrue(saved["has_sidecar"])
            self.assertEqual(saved["synced_lyrics"], sample_lrc)
            self.assertIn("Round your city", saved["plain_lyrics"])
            self.assertNotIn("[00:05.12]", saved["plain_lyrics"])

            cleared = lrc_mod.save_sidecar_lyrics(audio, "   ", delete_if_empty=True)
            self.assertFalse(cleared["has_sidecar"])

    def test_lrclib_exact_and_search_fallback(self) -> None:
        with mock.patch.object(
            lrc_mod,
            "_http_get_json",
            return_value={
                "trackName": "Nights",
                "artistName": "Frank Ocean",
                "syncedLyrics": "[00:01.00] Line 1",
                "plainLyrics": "Line 1",
            },
        ):
            res = lrc_mod.fetch_lrclib_lyrics("Nights", "Frank Ocean", "Blonde", 307.0)
            self.assertTrue(res["found"])
            self.assertEqual(res["synced_lyrics"], "[00:01.00] Line 1")

    def test_parse_lrc_lines_and_auto_fetch_caches_sidecar(self) -> None:
        raw = (
            "[ar:Frank Ocean]\n"
            "[ti:Novacane]\n"
            "[00:12.50][00:45.00] Sink full of dishes\n"
            "[00:05.10] I think I started somethin'\n"
        )
        lines = lrc_mod.parse_lrc_lines(raw)
        self.assertEqual(len(lines), 3)
        self.assertEqual(lines[0], {"time_ms": 5100, "text": "I think I started somethin'"})
        self.assertEqual(lines[1], {"time_ms": 12500, "text": "Sink full of dishes"})
        self.assertEqual(lines[2], {"time_ms": 45000, "text": "Sink full of dishes"})

        with tempfile.TemporaryDirectory() as td:
            audio = Path(td) / "Novacane.flac"
            audio.write_bytes(b"stub")
            track = {
                "path": str(audio),
                "title": "Novacane (Explicit Version)",
                "artist": "Frank Ocean",
                "album": "Nostalgia, Ultra.",
                "duration": 302.0,
            }
            lrc_mod._LRCLIB_MISS_CACHE.clear()
            with mock.patch.object(
                lrc_mod,
                "fetch_lyrics_multi_source",
                return_value={
                    "found": True,
                    "source": "lrclib",
                    "synced_lyrics": "[00:05.10] First line\n[00:10.00] Second line",
                    "plain_lyrics": "First line\nSecond line",
                },
            ) as mocked_fetch:
                res1 = lrc_mod.get_or_fetch_track_lyrics(track, auto_fetch=True, save_fetched=True)
                self.assertTrue(res1["synced"])
                self.assertTrue(res1["has_sidecar"])
                self.assertEqual(len(res1["lines"]), 2)
                self.assertEqual(mocked_fetch.call_count, 1)

                # Second call loads straight from the saved .lrc sidecar without hitting LRCLIB
                res2 = lrc_mod.get_or_fetch_track_lyrics(track, auto_fetch=True, save_fetched=True)
                self.assertEqual(res2["source"], "sidecar")
                self.assertEqual(mocked_fetch.call_count, 1)

            # Negative miss cache prevents repeated LRCLIB calls for unreleased tracks
            leak = Path(td) / "Unreleased.mp3"
            leak.write_bytes(b"stub")
            leak_track = {"path": str(leak), "title": "Unreleased Demo", "artist": "Unknown", "album": "", "duration": 120.0}
            with mock.patch.object(
                lrc_mod,
                "fetch_lyrics_multi_source",
                return_value={"found": False, "source": "none", "synced_lyrics": "", "plain_lyrics": ""},
            ) as mocked_miss:
                r1 = lrc_mod.get_or_fetch_track_lyrics(leak_track, auto_fetch=True)
                r2 = lrc_mod.get_or_fetch_track_lyrics(leak_track, auto_fetch=True)
                self.assertEqual(len(r1["lines"]), 0)
                self.assertEqual(len(r2["lines"]), 0)
                self.assertEqual(mocked_miss.call_count, 1)
                # force_refetch bypasses negative cache
                lrc_mod.get_or_fetch_track_lyrics(leak_track, auto_fetch=True, force_refetch=True)
                self.assertEqual(mocked_miss.call_count, 2)

    def test_multi_source_fallback_and_artist_aliases(self) -> None:
        self.assertTrue(lrc_mod._artists_overlap("Kanye West, Ant Clemons", "Ye"))
        self.assertFalse(lrc_mod._artists_overlap("Kanye West", "Dave, Snoh Aalegra"))
        self.assertTrue(lrc_mod._titles_match("Cash To Burn (feat. Ant Clemons)", "Cash To Burn"))

        with (
            mock.patch.object(lrc_mod, "fetch_lrclib_lyrics", return_value={"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lrclib"}),
            mock.patch.object(
                lrc_mod,
                "fetch_netease_lyrics",
                return_value={"found": True, "synced_lyrics": "[00:02.00] NetEase line", "plain_lyrics": "NetEase line", "source": "netease"},
            ),
            mock.patch.object(
                lrc_mod,
                "fetch_ovh_lyrics",
                return_value={"found": True, "synced_lyrics": "", "plain_lyrics": "Plain OVH\nLine 2\nLine 3", "source": "lyrics.ovh"},
            ),
        ):
            res = lrc_mod.fetch_lyrics_multi_source("Rare Song", "Kanye West", duration=180.0)
            self.assertTrue(res["found"])
            # Synced NetEase beats plain lyrics.ovh when run in parallel
            self.assertEqual(res["source"], "netease")

        # Fast path: LRCLIB synced hit short-circuits without calling NetEase or OVH
        with (
            mock.patch.object(
                lrc_mod,
                "fetch_lrclib_lyrics",
                return_value={"found": True, "synced_lyrics": "[00:01.00] Fast", "plain_lyrics": "Fast", "source": "lrclib"},
            ),
            mock.patch.object(lrc_mod, "fetch_netease_lyrics") as mocked_ne,
            mock.patch.object(lrc_mod, "fetch_ovh_lyrics") as mocked_ovh,
        ):
            fast_res = lrc_mod.fetch_lyrics_multi_source("Fast Song", "Frank Ocean", duration=200.0)
            self.assertEqual(fast_res["source"], "lrclib")
            self.assertEqual(mocked_ne.call_count, 0)
            self.assertEqual(mocked_ovh.call_count, 0)

        with (
            mock.patch.object(lrc_mod, "fetch_lrclib_lyrics", return_value={"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lrclib"}),
            mock.patch.object(lrc_mod, "fetch_netease_lyrics", return_value={"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "netease"}),
            mock.patch.object(
                lrc_mod,
                "fetch_ovh_lyrics",
                return_value={"found": True, "synced_lyrics": "", "plain_lyrics": "Line 1\nLine 2\nLine 3", "source": "lyrics.ovh"},
            ),
        ):
            res2 = lrc_mod.fetch_lyrics_multi_source("Rare Plain", "Kanye West", duration=180.0)
            self.assertTrue(res2["found"])
            self.assertEqual(res2["source"], "lyrics.ovh")


if __name__ == "__main__":
    unittest.main()
