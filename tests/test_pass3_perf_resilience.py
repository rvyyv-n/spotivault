"""Unit tests for Pass 3: Backend perf, concurrency, file-lock retries, and art-cache eviction."""

from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

COMPANION_DIR = Path(__file__).resolve().parents[1] / "local-vault-companion"
if str(COMPANION_DIR) not in sys.path:
    sys.path.insert(0, str(COMPANION_DIR))

import library_index as idx_mod  # noqa: E402
import media_engine as me_mod  # noqa: E402
import metadata_ai as ai_mod  # noqa: E402
import platform_utils as pu  # noqa: E402


class Pass3BackendPerfAndConcurrencyTests(unittest.TestCase):
    def test_shared_ssl_context_is_reused(self) -> None:
        c1 = pu.get_shared_ssl_context()
        c2 = pu.get_shared_ssl_context()
        self.assertIs(c1, c2)
        self.assertIs(ai_mod._build_ssl_context(), c1)

    def test_ollama_localhost_rewrite_and_fast_closed_port_probe(self) -> None:
        self.assertEqual(ai_mod._normalize_ollama_base_url("http://localhost:11434/"), "http://127.0.0.1:11434")
        # Closed local port should return [] quickly without calling _http_json
        with mock.patch.object(ai_mod, "is_local_port_open", return_value=False) as m_probe, \
             mock.patch.object(ai_mod, "_http_json") as m_http:
            res = ai_mod.detect_ollama_models("http://localhost:11434")
            self.assertEqual(res, [])
            m_probe.assert_called_once()
            m_http.assert_not_called()

    def test_retry_locked_io_recovers_from_transient_permission_error(self) -> None:
        attempts = {"n": 0}

        def flaky() -> str:
            attempts["n"] += 1
            if attempts["n"] < 3:
                raise PermissionError("WinError 32 simulated lock")
            return "ok"

        self.assertEqual(pu.retry_locked_io(flaky, retries=4, base_delay=0.005), "ok")
        self.assertEqual(attempts["n"], 3)

    def test_scan_directories_runs_ffprobe_outside_index_lock(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            music_dir = root / "Music"
            music_dir.mkdir()
            audio = music_dir / "track.m4a"
            audio.write_bytes(b"fake-audio")

            index = idx_mod.LibraryIndex(db_path=root / "library.db")
            probe_started = threading.Event()
            allow_probe_finish = threading.Event()
            lock_acquired_during_probe = {"ok": False}

            def slow_probe(p):
                probe_started.set()
                allow_probe_finish.wait(timeout=3.0)
                st = Path(p).stat()
                return {
                    "path": pu.normalize_path(p),
                    "filename": Path(p).name,
                    "folder": pu.normalize_path(Path(p).parent),
                    "ext": "m4a",
                    "spotify_compatible": True,
                    "title": "Track",
                    "artist": "Artist",
                    "album": "Album",
                    "album_artist": "Artist",
                    "genre": "",
                    "year": "2024",
                    "track_number": 1,
                    "disc_number": 1,
                    "comment": "",
                    "duration": 180.0,
                    "bitrate": 256,
                    "sample_rate": 44100,
                    "channels": 2,
                    "codec": "AAC",
                    "size": st.st_size,
                    "mtime_ns": st.st_mtime_ns,
                    "added_at": int(time.time()),
                    "has_artwork": False,
                }

            def reader_thread() -> None:
                if probe_started.wait(timeout=3.0):
                    # Try acquiring index._lock from another thread while probe is running!
                    acquired = index._lock.acquire(blocking=False)
                    if acquired:
                        lock_acquired_during_probe["ok"] = True
                        index._lock.release()
                    allow_probe_finish.set()

            t = threading.Thread(target=reader_thread, daemon=True)
            t.start()
            with mock.patch.object(idx_mod, "probe_audio_file", side_effect=slow_probe):
                res = index.scan_directories([str(music_dir)], force=True)
            t.join(timeout=3.0)

            self.assertTrue(lock_acquired_during_probe["ok"], "LibraryIndex._lock must NOT be held during ffprobe")
            self.assertEqual(res["added"], 1)

    def test_art_cache_evicted_even_when_mtime_ns_is_identical(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            art_dir = root / "art-cache"
            art_dir.mkdir()
            audio = root / "song.mp3"
            audio.write_bytes(b"mp3-stub")
            fixed_mtime_ns = audio.stat().st_mtime_ns

            index = idx_mod.LibraryIndex(db_path=root / "library.db")
            with index._lock, index._connect() as conn:
                tid = index._upsert_track(
                    conn,
                    {
                        "path": str(audio),
                        "filename": audio.name,
                        "folder": str(root),
                        "ext": "mp3",
                        "spotify_compatible": True,
                        "title": "Song",
                        "artist": "Artist",
                        "album": "Single",
                        "album_artist": "Artist",
                        "genre": "",
                        "year": "",
                        "track_number": 1,
                        "disc_number": 1,
                        "comment": "",
                        "duration": 180.0,
                        "bitrate": 320,
                        "sample_rate": 44100,
                        "channels": 2,
                        "codec": "MP3",
                        "size": 100,
                        "mtime_ns": fixed_mtime_ns,
                        "added_at": int(time.time()),
                        "has_artwork": True,
                    },
                )
                conn.commit()
                index._invalidate_cache()

            def same_mtime_write(_path, **_kw):
                row = dict(index.get_track(tid))
                row["mtime_ns"] = fixed_mtime_ns  # identical timestamp!
                return row

            with mock.patch.object(me_mod, "ART_CACHE_DIR", art_dir), \
                 mock.patch.object(idx_mod, "write_track_metadata", side_effect=same_mtime_write):
                stale_thumb = me_mod.get_artwork_cache_path(tid, fixed_mtime_ns)
                stale_thumb.write_bytes(b"OLD-THUMB")
                index.update_track(
                    tid,
                    tags={"title": "Song"},
                    artwork_url="https://example.com/new-cover.jpg",
                    propagate_album_art=False,
                    sync_paired=False,
                )

            self.assertFalse(stale_thumb.exists(), "Stale art-cache thumbnail must be evicted on identical-mtime rewrite")

    def test_metadata_ai_uses_unified_lock(self) -> None:
        self.assertIs(ai_mod._RATE_LIMITER._lock, ai_mod._CACHE_LOCK)
        self.assertIsInstance(ai_mod._ITUNES_CACHE, ai_mod._LockedDict)
        self.assertIsInstance(ai_mod._GENIUS_CACHE, ai_mod._LockedDict)

    def test_scan_does_not_clobber_concurrent_tag_edit(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            music_dir = root / "Music"
            music_dir.mkdir()
            audio = music_dir / "track.m4a"
            audio.write_bytes(b"v1-audio")
            st1 = audio.stat()

            index = idx_mod.LibraryIndex(db_path=root / "library.db")
            base_row = {
                "path": pu.normalize_path(audio),
                "filename": audio.name,
                "folder": pu.normalize_path(music_dir),
                "ext": "m4a",
                "spotify_compatible": True,
                "title": "Old Title",
                "artist": "Artist",
                "album": "Album",
                "album_artist": "Artist",
                "genre": "",
                "year": "2024",
                "track_number": 1,
                "disc_number": 1,
                "comment": "",
                "duration": 180.0,
                "bitrate": 256,
                "sample_rate": 44100,
                "channels": 2,
                "codec": "AAC",
                "size": st1.st_size,
                "mtime_ns": st1.st_mtime_ns,
                "added_at": int(time.time()),
                "has_artwork": False,
            }
            with index._lock, index._connect() as conn:
                tid = index._upsert_track(conn, base_row)
                conn.commit()
                index._invalidate_cache()

            def stale_probe_with_concurrent_edit(_p):
                # While scan is probing old v1, simulate a concurrent tag edit writing v2!
                audio.write_bytes(b"v2-audio-longer")
                st2 = audio.stat()
                fresh_row = dict(base_row)
                fresh_row["title"] = "Fresh Edited Title"
                fresh_row["size"] = st2.st_size
                fresh_row["mtime_ns"] = st2.st_mtime_ns
                with index._lock, index._connect() as conn:
                    index._upsert_track(conn, fresh_row)
                    conn.commit()
                    index._invalidate_cache()
                return dict(base_row)  # stale v1 probe result

            with mock.patch.object(idx_mod, "probe_audio_file", side_effect=stale_probe_with_concurrent_edit):
                index.scan_directories([str(music_dir)], force=True)

            self.assertEqual(index.get_track(tid)["title"], "Fresh Edited Title")


if __name__ == "__main__":
    unittest.main()
