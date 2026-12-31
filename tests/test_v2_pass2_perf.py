"""v2 Pass 2 backend performance, ETag/304, gzip, config cache, and startup cleanup tests."""

from __future__ import annotations

import gzip
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

COMPANION_DIR = Path(__file__).resolve().parent.parent / "local-vault-companion"
sys.path.insert(0, str(COMPANION_DIR))

import config as lv_config  # noqa: E402
import library_index as lv_index  # noqa: E402
import media_engine as lv_media  # noqa: E402
import metadata_ai as lv_ai  # noqa: E402
import qr_transfer as lv_qr  # noqa: E402
import server as lv_server  # noqa: E402


def _seed_track(
    index: lv_index.LibraryIndex,
    path: Path,
    *,
    title: str,
    artist: str = "Kanye West",
    album: str = "Yandhi",
    ext: str = "m4a",
    duration: float = 200.0,
    bitrate: int = 256,
    has_artwork: bool = False,
) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        path.write_bytes(b"fake-audio-data")
    st = path.stat()
    info = {
        "path": str(path),
        "filename": path.name,
        "folder": str(path.parent),
        "ext": ext,
        "spotify_compatible": ext in {"mp3", "m4a", "mp4"},
        "title": title,
        "artist": artist,
        "album": album,
        "album_artist": artist,
        "genre": "Hip-Hop",
        "year": "2019",
        "track_number": 1,
        "disc_number": 1,
        "comment": "",
        "duration": duration,
        "bitrate": bitrate,
        "sample_rate": 44100,
        "channels": 2,
        "codec": ext.upper(),
        "size": st.st_size,
        "mtime_ns": st.st_mtime_ns,
        "added_at": int(st.st_mtime),
        "has_artwork": has_artwork,
    }
    with index._lock, index._connect() as conn:
        tid = index._upsert_track(conn, info)
        conn.commit()
        index._invalidate_cache()
    return tid


class TestV2Pass2BackendPerf(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="lv_v2p2_")
        self.root = Path(self.tmp.name)
        self.cfg_dir = self.root / "cfg"
        self.music_dir = self.root / "music"
        self.staging_dir = self.cfg_dir / "staging"
        self.preview_dir = self.staging_dir / "preview-cache"
        self.art_dir = self.cfg_dir / "art-cache"
        self.db_file = self.cfg_dir / "library.db"
        self.cfg_file = self.cfg_dir / "config.json"
        for d in (self.cfg_dir, self.music_dir, self.staging_dir, self.preview_dir, self.art_dir):
            d.mkdir(parents=True, exist_ok=True)
        lv_config.clear_config_cache()

    def tearDown(self) -> None:
        lv_config.clear_config_cache()
        self.tmp.cleanup()

    def test_library_etag_304_gzip_cors_and_invalidation(self) -> None:
        index = lv_index.LibraryIndex(db_path=self.db_file)
        _seed_track(index, self.music_dir / "01 - Chakras.m4a", title="Chakras", artist="Kanye West", album="Yandhi")

        fake_cfg = {
            "download_dir": str(self.music_dir),
            "watched_dirs": [str(self.music_dir)],
            "artist_aliases": {},
            "deduplicate_lossless_pairs": True,
            "fold_single_track_albums": False,
        }
        with mock.patch.object(lv_server, "INDEX", index), mock.patch.object(
            lv_server, "load_config", return_value=fake_cfg
        ):
            httpd = lv_server.QuietThreadingHTTPServer(("127.0.0.1", 0), lv_server.LocalVaultHandler)
            port = httpd.server_address[1]
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                url = f"http://127.0.0.1:{port}/api/library"

                # 1. Gzipped 200 OK with ETag + CORS headers
                req_gz = urllib.request.Request(url, headers={"Accept-Encoding": "gzip"})
                with urllib.request.urlopen(req_gz, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    etag1 = resp.headers.get("ETag")
                    self.assertTrue(etag1 and etag1.startswith('"lv-'))
                    self.assertEqual(resp.headers.get("Content-Encoding"), "gzip")
                    self.assertEqual(resp.headers.get("Cache-Control"), "no-cache")
                    self.assertIn("ETag", resp.headers.get("Access-Control-Expose-Headers") or "")
                    self.assertIn("If-None-Match", resp.headers.get("Access-Control-Allow-Headers") or "")
                    raw_gz = resp.read()
                payload = json.loads(gzip.decompress(raw_gz).decode("utf-8"))
                self.assertTrue(payload["ok"])
                self.assertEqual(len(payload["tracks"]), 1)

                # 2. Matching If-None-Match -> 304 Not Modified (even without invoking get_library_snapshot!)
                with mock.patch.object(index, "get_library_snapshot", side_effect=AssertionError("Should not rebuild on 304")):
                    req_304 = urllib.request.Request(url, headers={"If-None-Match": etag1, "Accept-Encoding": "gzip"})
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        urllib.request.urlopen(req_304, timeout=5)
                    self.assertEqual(ctx.exception.code, 304)
                    self.assertEqual(ctx.exception.headers.get("ETag"), etag1)
                    ctx.exception.close()

                    # Weak ETag prefix (W/) must also match
                    req_weak = urllib.request.Request(url, headers={"If-None-Match": f"W/{etag1}"})
                    with self.assertRaises(urllib.error.HTTPError) as ctx_w:
                        urllib.request.urlopen(req_weak, timeout=5)
                    self.assertEqual(ctx_w.exception.code, 304)
                    ctx_w.exception.close()

                # 3. Non-gzip client receives plain JSON with same ETag
                with urllib.request.urlopen(url, timeout=5) as resp_plain:
                    self.assertEqual(resp_plain.status, 200)
                    self.assertIsNone(resp_plain.headers.get("Content-Encoding"))
                    self.assertEqual(resp_plain.headers.get("ETag"), etag1)
                    plain_data = json.loads(resp_plain.read().decode("utf-8"))
                self.assertEqual(len(plain_data["tracks"]), 1)

                # 4. Invalidation on library mutation -> new ETag + 200 OK
                _seed_track(index, self.music_dir / "02 - Storm.m4a", title="The Storm", artist="Kanye West", album="Yandhi")
                req_after = urllib.request.Request(url, headers={"If-None-Match": etag1, "Accept-Encoding": "gzip"})
                with urllib.request.urlopen(req_after, timeout=5) as resp2:
                    self.assertEqual(resp2.status, 200)
                    etag2 = resp2.headers.get("ETag")
                    self.assertNotEqual(etag2, etag1)
                    data2 = json.loads(gzip.decompress(resp2.read()).decode("utf-8"))
                self.assertEqual(len(data2["tracks"]), 2)
            finally:
                httpd.shutdown()
                httpd.server_close()
                t.join(timeout=3)

    def test_load_config_caches_by_mtime_and_avoids_prefs_scan(self) -> None:
        self.cfg_file.write_text(
            json.dumps(
                {
                    "download_dir": str(self.music_dir),
                    "watched_dirs": [str(self.music_dir)],
                    "artist_aliases": {"ye": "Kanye West"},
                }
            ),
            encoding="utf-8",
        )
        with mock.patch.object(lv_config, "CONFIG_DIR", self.cfg_dir), mock.patch.object(
            lv_config, "CONFIG_FILE", self.cfg_file
        ), mock.patch.object(lv_config, "ART_CACHE_DIR", self.art_dir), mock.patch.object(
            lv_config, "detect_spotify_local_dirs", side_effect=AssertionError("Should skip prefs glob when config has dirs")
        ), mock.patch.object(lv_config, "ensure_dirs", wraps=lv_config.ensure_dirs) as mocked_ensure:
            c1 = lv_config.load_config()
            self.assertEqual(mocked_ensure.call_count, 1)
            # Mutating returned copy must not pollute cached state
            c1["watched_dirs"].append("X:/Bogus")
            c1["artist_aliases"]["fake"] = "Fake"

            c2 = lv_config.load_config()
            self.assertEqual(mocked_ensure.call_count, 1, "Second load_config should hit cache without calling ensure_dirs")
            self.assertNotIn("X:/Bogus", c2["watched_dirs"])
            self.assertNotIn("fake", c2["artist_aliases"])

            # save_config updates cache immediately
            saved = lv_config.save_config({"clean_titles": False})
            self.assertFalse(saved["clean_titles"])
            c3 = lv_config.load_config()
            self.assertFalse(c3["clean_titles"])

    def test_scandir_watcher_dedupes_nested_roots_and_tracks_digest(self) -> None:
        sub = self.music_dir / "AlbumA"
        hidden = self.music_dir / ".hidden"
        sub.mkdir()
        hidden.mkdir()
        f1 = sub / "01.mp3"
        f1.write_bytes(b"abc")
        (hidden / "secret.mp3").write_bytes(b"ignored")

        index = lv_index.LibraryIndex(db_path=self.db_file)
        # Nested sub-root + parent root should deduplicate cleanly
        fp = index.compute_watched_fingerprint([str(sub), str(self.music_dir)])
        self.assertEqual(len(fp), 1)
        d1 = index.compute_watched_digest([str(sub), str(self.music_dir)])
        self.assertEqual(d1[0], 1)

        # Adding a file changes digest immediately
        f2 = self.music_dir / "02.flac"
        f2.write_bytes(b"defg")
        d2 = index.compute_watched_digest([str(self.music_dir)])
        self.assertEqual(d2[0], 2)
        self.assertNotEqual(d1, d2)

    def test_startup_orphan_cleanup_preserves_recent_and_sweeps_stale(self) -> None:
        # 1. Stale vs recent staging batches
        old_batch = self.staging_dir / "abandoned_old"
        recent_batch = self.staging_dir / "active_recent"
        old_batch.mkdir()
        recent_batch.mkdir()
        old_f = old_batch / "old.wav"
        recent_f = recent_batch / "recent.wav"
        old_f.write_bytes(b"X" * 1000)
        recent_f.write_bytes(b"Y" * 1000)
        old_ts = time.time() - 7200
        os.utime(old_f, (old_ts, old_ts))
        os.utime(old_batch, (old_ts, old_ts))

        # 2. preview-cache inside staging: stray .tmp.wav + stale .wav + fresh .wav
        tmp_wav = self.preview_dir / ".abc.123456.tmp.wav"
        old_wav = self.preview_dir / "oldprev.wav"
        fresh_wav = self.preview_dir / "freshprev.wav"
        tmp_wav.write_bytes(b"1" * 500)
        old_wav.write_bytes(b"2" * 800)
        fresh_wav.write_bytes(b"3" * 900)
        os.utime(old_wav, (old_ts, old_ts))

        # 3. Orphaned QR transfer temp dir
        qr_tmp_root = self.root / "fake_temp"
        qr_tmp_root.mkdir()
        orphan_qr = qr_tmp_root / "spotivault-qr-crashed123"
        orphan_qr.mkdir()
        (orphan_qr / "album.zip").write_bytes(b"PK\x03\x04")

        with mock.patch.object(lv_media, "STAGING_DIR", self.staging_dir), mock.patch.object(
            lv_media, "PREVIEW_CACHE_DIR", self.preview_dir
        ), mock.patch.object(lv_qr.tempfile, "gettempdir", return_value=str(qr_tmp_root)):
            res = lv_server.cleanup_startup_orphans(
                staging_max_age_seconds=3600,
                preview_max_age_seconds=3600,
                qr_max_age_seconds=0,
            )

        self.assertEqual(res["removed_batches"], 1)
        self.assertEqual(res["removed_preview_files"], 2)  # tmp_wav + old_wav
        self.assertEqual(res["removed_qr_dirs"], 1)
        self.assertFalse(old_batch.exists())
        self.assertTrue(recent_batch.exists(), "Recent staging batch must be preserved")
        self.assertTrue(self.preview_dir.exists(), "preview-cache dir must not be nuked by staging TTL sweep")
        self.assertFalse(tmp_wav.exists())
        self.assertFalse(old_wav.exists())
        self.assertTrue(fresh_wav.exists(), "Fresh preview WAV must be preserved")
        self.assertFalse(orphan_qr.exists())

    def test_warm_artwork_cache_strictly_caps_max_items(self) -> None:
        index = lv_index.LibraryIndex(db_path=self.db_file)
        for i in range(10):
            _seed_track(
                index,
                self.music_dir / f"alb_{i}" / "01.m4a",
                title=f"Song {i}",
                artist=f"Artist {i}",
                album=f"Album {i}",
                has_artwork=True,
            )
        calls = 0

        def fake_extract(*_args: object, **_kwargs: object) -> Path:
            nonlocal calls
            calls += 1
            return self.art_dir / f"fake_{calls}.jpg"

        with mock.patch.object(lv_index, "ART_CACHE_DIR", self.art_dir), mock.patch.object(
            lv_media, "ART_CACHE_DIR", self.art_dir
        ), mock.patch.object(lv_index, "extract_embedded_artwork", side_effect=fake_extract):
            warmed = index.warm_artwork_cache(max_items=3, watched_dirs=[str(self.music_dir)], aliases={})

        self.assertEqual(warmed, 3)
        self.assertEqual(calls, 3, "warm_artwork_cache must cap extraction at max_items even when albums > max_items")

    def test_indexed_find_track_for_lyrics_skips_snapshot(self) -> None:
        index = lv_index.LibraryIndex(db_path=self.db_file)
        _seed_track(index, self.music_dir / "track.flac", title="Nights", artist="Frank Ocean", album="Blonde", ext="flac", duration=307.0, bitrate=900)
        m4a_id = _seed_track(index, self.music_dir / "track.m4a", title="Nights", artist="Frank Ocean", album="Blonde", ext="m4a", duration=307.2, bitrate=256)

        with mock.patch.object(index, "get_library_snapshot", side_effect=AssertionError("Must not call snapshot")):
            hit = index.find_track_for_lyrics("nights", artist="Frank Ocean", duration=307.0)
        self.assertIsNotNone(hit)
        self.assertEqual(hit["id"], m4a_id, "Should prefer Spotify-compatible track on tie")

    def test_find_pair_partner_targeted_and_commit_import_probes_outside_lock(self) -> None:
        index = lv_index.LibraryIndex(db_path=self.db_file)
        flac_id = _seed_track(index, self.music_dir / "lossless" / "01.flac", title="Runaway", artist="Kanye West", album="MBDTF", ext="flac", duration=547.0, bitrate=1000)
        m4a_id = _seed_track(index, self.music_dir / "ready" / "01.m4a", title="Runaway", artist="Kanye West", album="MBDTF", ext="m4a", duration=547.5, bitrate=256)
        fake_cfg = {"deduplicate_lossless_pairs": True, "artist_aliases": {}}
        with mock.patch.object(lv_index, "load_config", return_value=fake_cfg):
            # Force stale pair map so targeted duration-window SQLite query runs
            index._pair_map_version = -99
            self.assertEqual(index._find_pair_partner_id(m4a_id), flac_id)
            self.assertEqual(index._find_pair_partner_id(flac_id), m4a_id)

        # Verify commit_staged_import runs probe_audio_file OUTSIDE index._lock
        staged_file = self.root / "dropped.mp3"
        staged_file.write_bytes(b"mp3-bytes")
        dest_file = self.music_dir / "dropped.mp3"
        dest_file.write_bytes(b"mp3-bytes")
        lock_free = {"ok": False}

        def fake_probe(p: Path) -> dict[str, object]:
            acquired = index._lock.acquire(blocking=False)
            if acquired:
                lock_free["ok"] = True
                index._lock.release()
            st = Path(p).stat()
            return {
                "path": str(p),
                "filename": Path(p).name,
                "folder": str(Path(p).parent),
                "ext": "mp3",
                "spotify_compatible": True,
                "title": "Dropped",
                "artist": "Artist",
                "album": "Single",
                "album_artist": "Artist",
                "genre": "",
                "year": "",
                "track_number": 0,
                "disc_number": 0,
                "comment": "",
                "duration": 100.0,
                "bitrate": 320,
                "sample_rate": 44100,
                "channels": 2,
                "codec": "MP3",
                "size": st.st_size,
                "mtime_ns": st.st_mtime_ns,
                "added_at": int(st.st_mtime),
                "has_artwork": False,
            }

        with mock.patch.object(
            lv_index,
            "load_staged_item",
            return_value={"stage_id": "st1", "saved_path": str(staged_file), "original_filename": "dropped.mp3", "probed": {}},
        ), mock.patch.object(lv_index, "import_staged_file", return_value=[dest_file]), mock.patch.object(
            lv_index, "delete_staging_batch"
        ), mock.patch.object(lv_index, "probe_audio_file", side_effect=fake_probe):
            res = index.commit_staged_import(
                batch_id="batch_lock_test",
                items=[{"stage_id": "st1", "tags": {"title": "Dropped", "artist": "Artist", "album": "Single"}}],
                cfg={"download_dir": str(self.music_dir), "watched_dirs": [str(self.music_dir)], "organize_by_artist_album": False, "artist_aliases": {}},
            )
        self.assertEqual(res["imported_count"], 1)
        self.assertTrue(lock_free["ok"], "commit_staged_import must run probe_audio_file outside self._lock")

    def test_locked_dict_bounds_and_album_merge_inverted_index(self) -> None:
        d: lv_ai._LockedDict = lv_ai._LockedDict(maxsize=3)
        for k in ("a", "b", "c", "d", "e"):
            d[k] = k
        self.assertEqual(len(d), 3)
        self.assertNotIn("a", d)
        self.assertNotIn("b", d)
        self.assertIn("e", d)

        # Comma exception & O(1) punctuation-stripped alias lookup parity
        self.assertEqual(lv_ai.split_artist_parts("Tyler, The Creator, Frank Ocean"), ["Tyler, The Creator", "Frank Ocean"])
        self.assertEqual(lv_ai.apply_artist_alias("Tyler The Creator", {"tyler, the creator": "Tyler, The Creator"}), "Tyler, The Creator")
        self.assertEqual(lv_ai.apply_artist_alias("K.Dot", {"k-dot": "Kendrick Lamar"}), "Kendrick Lamar")

        # Artist-inverted album merge still catches near-duplicate typos
        index = lv_index.LibraryIndex(db_path=self.db_file)
        _seed_track(index, self.music_dir / "t1.m4a", title="One", artist="Kanye West", album="Turbo Grafx 16")
        _seed_track(index, self.music_dir / "t2.m4a", title="Two", artist="Kanye West", album="Turbo Grafix 16")
        snap = index.get_library_snapshot([str(self.music_dir)], aliases={}, deduplicate_pairs=True, fold_single_track_albums=False)
        self.assertEqual(len(snap["album_merge_suggestions"]), 1)
        self.assertGreaterEqual(snap["album_merge_suggestions"][0]["similarity"], 0.84)


if __name__ == "__main__":
    unittest.main(verbosity=2)
