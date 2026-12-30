"""Unit tests for Pass 1 Bundle 1: Conversion, Spotify-ready dir, FLAC+M4A pairing, and Sync Doctor."""

from __future__ import annotations

import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

COMPANION_DIR = Path(__file__).resolve().parents[1] / "local-vault-companion"
if str(COMPANION_DIR) not in sys.path:
    sys.path.insert(0, str(COMPANION_DIR))

import config as cfg_mod  # noqa: E402
import library_index as idx_mod  # noqa: E402
import media_engine as me_mod  # noqa: E402


class SpotifySyncDoctorTests(unittest.TestCase):
    def test_missing_and_covered_folders(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            dl_dir = root / "Spotify Local Files"
            sub_dir = dl_dir / "Artist" / "Album"
            flac_dir = root / "Lossless Archive"
            dl_dir.mkdir(parents=True)
            sub_dir.mkdir(parents=True)
            flac_dir.mkdir(parents=True)

            status = cfg_mod.get_spotify_sync_status(
                {"watched_dirs": [str(dl_dir), str(sub_dir), str(flac_dir)], "spotify_ready_dir": ""},
                prefs_found=True,
                spotify_local_dirs=[str(dl_dir)],
            )
            self.assertTrue(status["prefs_found"])
            self.assertFalse(status["in_sync"])
            # dl_dir and its subfolder sub_dir are covered; only flac_dir is missing
            self.assertEqual(len(status["missing_in_spotify"]), 1)
            self.assertEqual(Path(status["missing_in_spotify"][0]).name, "Lossless Archive")

    def test_prefs_not_found_is_not_alarmist(self) -> None:
        status = cfg_mod.get_spotify_sync_status(
            {"watched_dirs": ["/music/local"], "spotify_ready_dir": ""},
            prefs_found=False,
            spotify_local_dirs=[],
        )
        self.assertFalse(status["prefs_found"])
        self.assertTrue(status["in_sync"])
        self.assertEqual(status["missing_in_spotify"], [])

    def test_spotify_ready_dir_included_in_sync_check(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            dl_dir = root / "Downloads"
            ready_dir = root / "SpotifyReady"
            dl_dir.mkdir()
            ready_dir.mkdir()

            status = cfg_mod.get_spotify_sync_status(
                {"watched_dirs": [str(dl_dir)], "spotify_ready_dir": str(ready_dir)},
                prefs_found=True,
                spotify_local_dirs=[str(dl_dir)],
            )
            self.assertFalse(status["in_sync"])
            self.assertEqual(len(status["missing_in_spotify"]), 1)
            self.assertEqual(Path(status["missing_in_spotify"][0]).name, "SpotifyReady")


class SmartFlacM4aPairTests(unittest.TestCase):
    def _insert_track(self, index: idx_mod.LibraryIndex, info: dict) -> str:
        with index._lock, index._connect() as conn:
            tid = index._upsert_track(conn, info)
            conn.commit()
            index._invalidate_cache()
        return tid

    def test_collapses_matching_flac_and_m4a_and_syncs_edits(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            db_path = root / "library.db"
            flac_dir = root / "Archive"
            m4a_dir = root / "SpotifyReady"
            flac_dir.mkdir()
            m4a_dir.mkdir()

            flac_file = flac_dir / "01 - Nights.flac"
            m4a_file = m4a_dir / "01 - Nights.m4a"
            other_flac = flac_dir / "02 - Solo.flac"
            flac_file.write_bytes(b"fLaC-stub")
            m4a_file.write_bytes(b"m4a-stub")
            other_flac.write_bytes(b"fLaC-solo")

            index = idx_mod.LibraryIndex(db_path=db_path)
            now = int(time.time())
            flac_id = self._insert_track(
                index,
                {
                    "path": str(flac_file),
                    "filename": flac_file.name,
                    "folder": str(flac_dir),
                    "ext": "flac",
                    "size": 32_000_000,
                    "mtime_ns": flac_file.stat().st_mtime_ns,
                    "duration": 307.2,
                    "bitrate": 980,
                    "sample_rate": 44100,
                    "channels": 2,
                    "codec": "flac",
                    "title": "Nights",
                    "artist": "Frank Ocean",
                    "album": "Blonde",
                    "album_artist": "Frank Ocean",
                    "year": "2016",
                    "genre": "R&B",
                    "track_number": 9,
                    "disc_number": 1,
                    "comment": "",
                    "has_artwork": True,
                    "spotify_compatible": False,
                    "added_at": now,
                },
            )
            m4a_id = self._insert_track(
                index,
                {
                    "path": str(m4a_file),
                    "filename": m4a_file.name,
                    "folder": str(m4a_dir),
                    "ext": "m4a",
                    "size": 9_500_000,
                    "mtime_ns": m4a_file.stat().st_mtime_ns,
                    "duration": 307.0,
                    "bitrate": 256,
                    "sample_rate": 44100,
                    "channels": 2,
                    "codec": "aac",
                    "title": "Nights",
                    "artist": "Frank Ocean",
                    "album": "Blonde",
                    "album_artist": "Frank Ocean",
                    "year": "2016",
                    "genre": "R&B",
                    "track_number": 9,
                    "disc_number": 1,
                    "comment": "",
                    "has_artwork": False,
                    "spotify_compatible": True,
                    "added_at": now + 1,
                },
            )
            solo_id = self._insert_track(
                index,
                {
                    "path": str(other_flac),
                    "filename": other_flac.name,
                    "folder": str(flac_dir),
                    "ext": "flac",
                    "size": 28_000_000,
                    "mtime_ns": other_flac.stat().st_mtime_ns,
                    "duration": 257.0,
                    "bitrate": 950,
                    "sample_rate": 44100,
                    "channels": 2,
                    "codec": "flac",
                    "title": "Solo",
                    "artist": "Frank Ocean",
                    "album": "Blonde",
                    "album_artist": "Frank Ocean",
                    "year": "2016",
                    "genre": "R&B",
                    "track_number": 5,
                    "disc_number": 1,
                    "comment": "",
                    "has_artwork": True,
                    "spotify_compatible": False,
                    "added_at": now + 2,
                },
            )

            snap = index.get_library_snapshot(
                [str(flac_dir), str(m4a_dir)],
                aliases={},
                deduplicate_pairs=True,
                fold_single_track_albums=False,
            )
            self.assertEqual(snap["stats"]["raw_track_count"], 3)
            self.assertEqual(snap["stats"]["track_count"], 2)
            self.assertEqual(snap["stats"]["paired_lossless_count"], 1)
            self.assertEqual(snap["stats"]["duplicate_count"], 0)

            by_id = {t["id"]: t for t in snap["tracks"]}
            self.assertIn(m4a_id, by_id)
            self.assertIn(solo_id, by_id)
            self.assertNotIn(flac_id, by_id)

            paired = by_id[m4a_id]
            self.assertTrue(paired["has_lossless_pair"])
            self.assertEqual(paired["paired_lossless_id"], flac_id)
            self.assertEqual(paired["paired_lossless_ext"], "flac")
            self.assertTrue(paired["has_artwork"])  # inherited from paired FLAC

            # Verify editing metadata on the M4A syncs to the paired FLAC too
            written_paths: list[str] = []

            def fake_write(path, tags=None, **_kwargs):
                written_paths.append(str(path))
                row = index.get_track(idx_mod.track_id_for_path(str(path)))
                out = dict(row)
                for k, v in (tags or {}).items():
                    if v is not None:
                        out[k] = v
                out["mtime_ns"] = int(row["mtime_ns"]) + 100
                return out

            with mock.patch.object(idx_mod, "write_track_metadata", side_effect=fake_write):
                index.update_track(m4a_id, tags={"genre": "Alternative R&B"}, propagate_album_art=False)

            self.assertEqual(len(written_paths), 2)
            self.assertIn(str(m4a_file), written_paths)
            self.assertIn(str(flac_file), written_paths)
            self.assertEqual(index.get_track(flac_id)["genre"], "Alternative R&B")
            self.assertEqual(index.get_track(m4a_id)["genre"], "Alternative R&B")

    def test_fold_single_track_self_titled_album_into_singles(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            db_path = root / "library.db"
            music_dir = root / "Music"
            music_dir.mkdir()
            f1 = music_dir / "Chanel.m4a"
            f2 = music_dir / "Nights.m4a"
            f1.write_bytes(b"m4a-1")
            f2.write_bytes(b"m4a-2")

            index = idx_mod.LibraryIndex(db_path=db_path)
            now = int(time.time())
            t1 = self._insert_track(
                index,
                {
                    "path": str(f1),
                    "filename": f1.name,
                    "folder": str(music_dir),
                    "ext": "m4a",
                    "size": 5000,
                    "mtime_ns": f1.stat().st_mtime_ns,
                    "duration": 210.0,
                    "bitrate": 256,
                    "sample_rate": 44100,
                    "channels": 2,
                    "codec": "aac",
                    "title": "Chanel",
                    "artist": "Frank Ocean",
                    "album": "Chanel",
                    "album_artist": "Frank Ocean",
                    "year": "2017",
                    "genre": "R&B",
                    "track_number": 1,
                    "disc_number": 1,
                    "comment": "",
                    "has_artwork": False,
                    "spotify_compatible": True,
                    "added_at": now,
                },
            )
            t2 = self._insert_track(
                index,
                {
                    "path": str(f2),
                    "filename": f2.name,
                    "folder": str(music_dir),
                    "ext": "m4a",
                    "size": 5000,
                    "mtime_ns": f2.stat().st_mtime_ns,
                    "duration": 307.0,
                    "bitrate": 256,
                    "sample_rate": 44100,
                    "channels": 2,
                    "codec": "aac",
                    "title": "Nights",
                    "artist": "Frank Ocean",
                    "album": "Blonde",
                    "album_artist": "Frank Ocean",
                    "year": "2016",
                    "genre": "R&B",
                    "track_number": 9,
                    "disc_number": 1,
                    "comment": "",
                    "has_artwork": False,
                    "spotify_compatible": True,
                    "added_at": now + 1,
                },
            )

            snap_off = index.get_library_snapshot([str(music_dir)], aliases={}, fold_single_track_albums=False)
            self.assertEqual(len(snap_off["albums"]), 2)
            self.assertEqual(snap_off["single_track_ids"], [])

            snap_on = index.get_library_snapshot([str(music_dir)], aliases={}, fold_single_track_albums=True)
            self.assertEqual(len(snap_on["albums"]), 1)
            self.assertEqual(snap_on["albums"][0]["name"], "Blonde")
            self.assertEqual(snap_on["single_track_ids"], [t1])
            self.assertNotIn(t2, snap_on["single_track_ids"])

    def test_single_does_not_hijack_named_album_flac_pair(self) -> None:
        visible, pair_map, records = idx_mod._pair_tracks_lossless_and_native(
            [
                {
                    "id": "m4a_single",
                    "title": "Intro",
                    "primary_artist": "Artist",
                    "album": "Singles",
                    "folder": "/music/singles",
                    "ext": "m4a",
                    "duration": 95.0,
                    "bitrate": 256,
                    "size": 3000,
                    "path": "/music/singles/Intro.m4a",
                    "filename": "Intro.m4a",
                },
                {
                    "id": "flac_album",
                    "title": "Intro",
                    "primary_artist": "Artist",
                    "album": "Album X",
                    "folder": "/music/album_x",
                    "ext": "flac",
                    "duration": 95.0,
                    "bitrate": 900,
                    "sample_rate": 44100,
                    "size": 15000,
                    "path": "/music/album_x/Intro.flac",
                    "filename": "Intro.flac",
                },
            ]
        )
        self.assertEqual(len(visible), 2)
        self.assertEqual(pair_map, {})
        self.assertEqual(records, [])

    def test_main_artist_vs_featured_guest_flags(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            music_dir = root / "Music"
            music_dir.mkdir()
            f1 = music_dir / "Brothers.flac"
            f1.write_bytes(b"flac-stub")

            index = idx_mod.LibraryIndex(db_path=root / "library.db")
            self._insert_track(
                index,
                {
                    "path": str(f1),
                    "filename": f1.name,
                    "folder": str(music_dir),
                    "ext": "flac",
                    "size": 10000,
                    "mtime_ns": f1.stat().st_mtime_ns,
                    "duration": 200.0,
                    "bitrate": 900,
                    "sample_rate": 44100,
                    "channels": 2,
                    "codec": "FLAC",
                    "title": "Brothers (feat. Ant Clemons)",
                    "artist": "Kanye West, Ant Clemons",
                    "album": "Yandhi",
                    "album_artist": "Kanye West",
                    "year": "2018",
                    "genre": "Hip-Hop",
                    "track_number": 1,
                    "disc_number": 1,
                    "comment": "",
                    "has_artwork": False,
                    "spotify_compatible": False,
                    "added_at": int(time.time()),
                },
            )
            snap = index.get_library_snapshot([str(music_dir)], aliases={})
            by_name = {a["name"]: a for a in snap["artists"]}
            self.assertIn("Kanye West", by_name)
            self.assertIn("Ant Clemons", by_name)
            self.assertTrue(by_name["Kanye West"]["is_main_artist"])
            self.assertFalse(by_name["Ant Clemons"]["is_main_artist"])
            self.assertEqual(snap["stats"]["main_artist_count"], 1)
            self.assertEqual(snap["stats"]["artist_count"], 2)


class ConversionManagerAndOutputDirTests(unittest.TestCase):
    def test_convert_track_uses_spotify_ready_folder(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            db_path = root / "library.db"
            archive_dir = root / "Lossless"
            ready_dir = root / "SpotifyReady"
            archive_dir.mkdir()
            ready_dir.mkdir()

            flac_file = archive_dir / "01 - Track.flac"
            flac_file.write_bytes(b"flac-bytes")

            index = idx_mod.LibraryIndex(db_path=db_path)
            with index._lock, index._connect() as conn:
                tid = index._upsert_track(
                    conn,
                    {
                        "path": str(flac_file),
                        "filename": flac_file.name,
                        "folder": str(archive_dir),
                        "ext": "flac",
                        "size": 1000,
                        "mtime_ns": flac_file.stat().st_mtime_ns,
                        "duration": 180.0,
                        "bitrate": 900,
                        "sample_rate": 44100,
                        "channels": 2,
                        "codec": "flac",
                        "title": "Track",
                        "artist": "Kanye West",
                        "album": "Yandhi",
                        "album_artist": "Kanye West",
                        "year": "2018",
                        "genre": "",
                        "track_number": 1,
                        "disc_number": 1,
                        "comment": "",
                        "has_artwork": False,
                        "spotify_compatible": False,
                        "added_at": int(time.time()),
                    },
                )
                conn.commit()
                index._invalidate_cache()

            captured_out_dir = {}

            def fake_convert(src, fmt, keep_original=True, output_dir=None, target_stem=None, normalize_lufs=False):
                captured_out_dir["output_dir"] = Path(output_dir)
                Path(output_dir).mkdir(parents=True, exist_ok=True)
                stem = target_stem or Path(src).stem
                out_file = Path(output_dir) / f"{stem}.{fmt}"
                out_file.write_bytes(b"m4a-bytes")
                return out_file

            fake_cfg = {
                "download_dir": str(root / "Downloads"),
                "spotify_ready_dir": str(ready_dir),
                "artist_aliases": {},
            }
            with mock.patch.object(idx_mod, "load_config", return_value=fake_cfg), \
                 mock.patch.object(idx_mod, "convert_audio_file", side_effect=fake_convert), \
                 mock.patch.object(index, "index_single_file", return_value={"id": "newid", "path": str(ready_dir / "Kanye West" / "Yandhi" / "01 - Track.m4a")}), \
                 mock.patch.object(index, "sync_track_to_album_artwork", return_value=False):
                index.convert_track(tid, "m4a", keep_original=True, use_spotify_ready_dir=True)

            self.assertEqual(
                captured_out_dir["output_dir"],
                ready_dir / "Kanye West" / "Yandhi",
            )
            self.assertTrue(flac_file.exists())

    def test_conversion_manager_runs_and_skips(self) -> None:
        tracks = {
            "t1": {"id": "t1", "title": "Song 1", "ext": "flac"},
            "t2": {"id": "t2", "title": "Song 2", "ext": "m4a"},
            "t3": {"id": "t3", "title": "Song 3", "ext": "wav"},
        }
        converted_ids: list[str] = []

        def fake_convert(tid, fmt, **_kw):
            converted_ids.append(tid)
            return {"id": f"{tid}_m4a", "path": f"/out/{tid}.{fmt}", "title": tracks[tid]["title"]}

        mgr = me_mod.ConversionManager(convert_fn=fake_convert, get_track_fn=tracks.get, max_workers=1)
        job = mgr.enqueue(["t1", "t2", "t3"], "m4a", label="Test Album")
        deadline = time.time() + 5.0
        while time.time() < deadline:
            cur = mgr.get_job(job.id)
            if cur and cur["status"] in {"completed", "error", "cancelled"}:
                break
            time.sleep(0.02)

        final = mgr.get_job(job.id)
        self.assertIsNotNone(final)
        self.assertEqual(final["status"], "completed")
        self.assertEqual(final["completed"], 2)
        self.assertEqual(final["skipped"], 1)
        self.assertEqual(final["failed"], 0)
        self.assertEqual(final["progress"], 100.0)
        self.assertEqual(converted_ids, ["t1", "t3"])


if __name__ == "__main__":
    unittest.main()
