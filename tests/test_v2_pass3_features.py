"""v2 Pass 3 unit tests: YouTube chapter splitter, bulk lyrics pre-fetch, and LRC timing offset shift."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

COMPANION_DIR = Path(__file__).resolve().parent.parent / "local-vault-companion"
sys.path.insert(0, str(COMPANION_DIR))

import library_index as lv_index  # noqa: E402
import lyrics as lv_lyrics  # noqa: E402
import media_engine as lv_media  # noqa: E402
import server as lv_server  # noqa: E402


class TestYouTubeChapterAutoSplitter(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="lv_ch_")
        self.root = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_parse_video_chapters_normalizes_and_cleans(self) -> None:
        raw = [
            {"start_time": 0, "end_time": 182.5, "title": "01. Intro (Official Audio)"},
            {"start_time": 182.5, "end_time": 183.0, "title": "Tiny transition"},  # < 1.0s skipped
            {"start_time": 183.0, "end_time": 340.0, "title": "24"},  # purely numeric title preserved
            {"start_time": 340.0, "title": "03 - Outro"},  # missing end_time inferred from total_duration
        ]
        parsed = lv_media.parse_video_chapters(raw, total_duration=500.0, clean_titles=True)
        self.assertEqual(len(parsed), 3)
        self.assertEqual(parsed[0]["track_number"], 1)
        self.assertEqual(parsed[0]["title"], "Intro")
        self.assertEqual(parsed[0]["start_time"], 0.0)
        self.assertEqual(parsed[0]["end_time"], 182.5)
        self.assertEqual(parsed[1]["track_number"], 2)
        self.assertEqual(parsed[1]["title"], "24")
        self.assertEqual(parsed[2]["track_number"], 3)
        self.assertEqual(parsed[2]["title"], "Outro")
        self.assertEqual(parsed[2]["end_time"], 500.0)
        self.assertEqual(parsed[2]["duration"], 160.0)

        # Single chapter returns empty (not a multi-track split)
        self.assertEqual(lv_media.parse_video_chapters([{"start_time": 0, "end_time": 120, "title": "Only"}], 120), [])

    def test_probe_url_exposes_video_chapters(self) -> None:
        fake_yt = {
            "webpage_url": "https://www.youtube.com/watch?v=abc12345678",
            "extractor_key": "Youtube",
            "title": "Kanye West - Yandhi (Full Album)",
            "uploader": "Leaks Archive",
            "duration": 400.0,
            "thumbnail": "https://img.youtube.com/vi/abc12345678/maxresdefault.jpg",
            "formats": [
                {"format_id": "140", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 128, "asr": 44100}
            ],
            "chapters": [
                {"start_time": 0.0, "end_time": 190.0, "title": "01. Chakras"},
                {"start_time": 190.0, "end_time": 400.0, "title": "02. The Storm"},
            ],
        }
        with mock.patch.object(lv_media, "_run_yt_dlp_json", return_value=fake_yt):
            probed = lv_media.probe_url("https://www.youtube.com/watch?v=abc12345678", clean_titles=True, cfg={})
        self.assertEqual(probed["kind"], "track")
        self.assertEqual(len(probed["chapters"]), 2)
        self.assertEqual(probed["chapters"][0]["title"], "Chakras")
        self.assertEqual(probed["chapters"][1]["title"], "The Storm")

    def test_build_chapter_split_command_formats_tags_and_artwork(self) -> None:
        src = self.root / "full_album.m4a"
        src.write_bytes(b"fake")
        art = self.root / "cover.jpg"
        art.write_bytes(b"\xff\xd8\xff\xe0fakejpeg")

        cmd_m4a = lv_media.build_chapter_split_command(
            src,
            self.root / "01 - Chakras.m4a",
            12.5,
            195.25,
            tags={"title": "Chakras", "artist": "Kanye West", "album": "Yandhi", "year": "2018", "track": "1/8"},
            artwork_path=art,
            ffmpeg_bin="ffmpeg",
        )
        self.assertEqual(cmd_m4a[0], "ffmpeg")
        self.assertIn("-ss", cmd_m4a)
        self.assertIn("12.500", cmd_m4a)
        self.assertIn("-to", cmd_m4a)
        self.assertIn("195.250", cmd_m4a)
        self.assertIn("1:v:0", cmd_m4a)
        self.assertIn("attached_pic", cmd_m4a)
        self.assertIn("aac", cmd_m4a)
        self.assertIn("-map_chapters", cmd_m4a)
        self.assertIn("title=Chakras", cmd_m4a)
        self.assertIn("album=Yandhi", cmd_m4a)
        self.assertIn("track=1/8", cmd_m4a)

        # MP3 uses libmp3lame + id3v2_version 3
        cmd_mp3 = lv_media.build_chapter_split_command(
            src,
            self.root / "02 - Storm.mp3",
            195.25,
            390.0,
            tags={"title": "The Storm"},
            ffmpeg_bin="ffmpeg",
        )
        self.assertIn("libmp3lame", cmd_mp3)
        self.assertIn("-id3v2_version", cmd_mp3)
        self.assertIn("-vn", cmd_mp3)

        # WAV uses pcm_s16le without video stream map
        cmd_wav = lv_media.build_chapter_split_command(
            src,
            self.root / "03 - Alien.wav",
            390.0,
            510.0,
            artwork_path=art,
            ffmpeg_bin="ffmpeg",
        )
        self.assertIn("pcm_s16le", cmd_wav)
        self.assertIn("-vn", cmd_wav)

        # Invalid chapter timestamps raise ValueError
        with self.assertRaises(ValueError):
            lv_media.build_chapter_split_command(src, self.root / "bad.m4a", 50.0, 50.0)

    def test_download_manager_chapter_split_pipeline(self) -> None:
        out_dir = self.root / "dl_chapters"
        out_dir.mkdir()
        indexed_files: list[str] = []
        split_cmds: list[list[str]] = []

        class FakePopen:
            def __init__(self, cmd: list[str]) -> None:
                # Extract -o template path and write fake downloaded master audio file
                out_idx = cmd.index("-o") + 1
                tmp_tpl = cmd[out_idx]
                master = Path(tmp_tpl.replace("%(ext)s", "m4a"))
                master.write_bytes(b"fake-master-audio")
                self.stdout = [b"LVPROG:100.0%|5.0MiB/s|00:00\n"]

            def wait(self) -> int:
                return 0

            def poll(self) -> int:
                return 0

        def fake_run_cmd(cmd: list[str], **_kwargs: object) -> mock.MagicMock:
            split_cmds.append(list(cmd))
            dest = Path(cmd[-1])
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(b"split-chapter-m4a")
            res = mock.MagicMock()
            res.returncode = 0
            res.stderr = b""
            return res

        def fake_probe(p: Path) -> dict[str, object]:
            return {"ext": Path(p).suffix.lstrip("."), "bitrate": 256}

        dm = lv_media.DownloadManager(on_complete=lambda p: indexed_files.append(p), max_workers=1)
        with mock.patch.object(lv_media, "popen_cmd", side_effect=lambda cmd, **_kw: FakePopen(cmd)), mock.patch.object(
            lv_media, "run_cmd", side_effect=fake_run_cmd
        ), mock.patch.object(lv_media, "probe_audio_file", side_effect=fake_probe):
            job = dm.enqueue(
                {
                    "url": "https://www.youtube.com/watch?v=chaptertest1",
                    "format_choice": "m4a",
                    "title": "Yandhi",
                    "artist": "Kanye West",
                    "album": "Yandhi",
                    "embed_artwork": False,
                    "chapters": [
                        {"title": "Chakras", "track_number": 1, "start_time": 0.0, "end_time": 120.0},
                        {"title": "The Storm", "track_number": 2, "start_time": 120.0, "end_time": 250.0},
                    ],
                },
                {"download_dir": str(out_dir), "organize_by_artist_album": True, "embed_artwork": False},
            )
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                if job.status in {"completed", "error", "cancelled"}:
                    break
                time.sleep(0.02)

        self.assertEqual(job.status, "completed", f"Unexpected error: {job.error}")
        self.assertEqual(len(split_cmds), 2)
        self.assertEqual(len(indexed_files), 2)
        self.assertEqual(len(job.output_paths), 2)
        self.assertTrue(any("01 - Chakras.m4a" in p for p in indexed_files))
        self.assertTrue(any("02 - The Storm.m4a" in p for p in indexed_files))


class TestBulkLyricsPrefetchManager(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="lv_lyr_bulk_")
        self.root = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_prefetch_lifecycle_skips_existing_and_rate_limits(self) -> None:
        t1 = self.root / "01.m4a"
        t2 = self.root / "02.m4a"
        t3 = self.root / "03.m4a"
        for p in (t1, t2, t3):
            p.write_bytes(b"audio")
        # Track 1 already has a local .lrc sidecar -> must skip without network delay!
        (self.root / "01.lrc").write_text("[00:01.00]Existing\n", encoding="utf-8")

        tracks = {
            "t1": {"id": "t1", "title": "Existing", "artist": "A", "path": str(t1)},
            "t2": {"id": "t2", "title": "Found Song", "artist": "A", "path": str(t2)},
            "t3": {"id": "t3", "title": "Missing Song", "artist": "A", "path": str(t3)},
        }
        fetch_times: list[tuple[str, float]] = []

        def fake_fetch(track: dict[str, object], **_kwargs: object) -> dict[str, object]:
            fetch_times.append((str(track["id"]), time.monotonic()))
            if track["id"] == "t2":
                return {"has_sidecar": True, "synced_lyrics": "[00:02.00]Hello"}
            return {"has_sidecar": False, "synced_lyrics": "", "plain_lyrics": ""}

        mgr = lv_lyrics.LyricsPrefetchManager(
            get_track_fn=lambda tid: tracks.get(tid),
            fetch_fn=fake_fetch,
            default_delay_seconds=0.12,
        )
        job = mgr.enqueue(["t1", "t2", "t3"], label="Test Album Lyrics")

        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            cur = mgr.get_job(job.id)
            if cur and cur["status"] in {"completed", "error", "cancelled"}:
                break
            time.sleep(0.02)

        final = mgr.get_job(job.id)
        self.assertIsNotNone(final)
        self.assertEqual(final["status"], "completed")
        self.assertEqual(final["skipped"], 1)
        self.assertEqual(final["found"], 1)
        self.assertEqual(final["not_found"], 1)
        self.assertEqual(final["failed"], 0)
        self.assertEqual(final["progress"], 100.0)
        # Verify t1 was skipped and t2->t3 respected rate limit delay
        self.assertEqual([x[0] for x in fetch_times], ["t2", "t3"])
        self.assertGreaterEqual(fetch_times[1][1] - fetch_times[0][1], 0.09)

    def test_prefetch_cancel_interrupts_rate_limit_immediately(self) -> None:
        tracks = {}
        for i in range(5):
            p = self.root / f"c{i}.m4a"
            p.write_bytes(b"audio")
            tracks[f"c{i}"] = {"id": f"c{i}", "title": f"Song {i}", "artist": "A", "path": str(p)}

        first_started = threading.Event()
        calls: list[str] = []

        def fake_fetch(track: dict[str, object], **_kwargs: object) -> dict[str, object]:
            calls.append(str(track["id"]))
            first_started.set()
            return {"has_sidecar": True, "synced_lyrics": "[00:01.00]Ok"}

        mgr = lv_lyrics.LyricsPrefetchManager(
            get_track_fn=lambda tid: tracks.get(tid),
            fetch_fn=fake_fetch,
            default_delay_seconds=5.0,  # long sleep that cancel() must interrupt immediately
        )
        job = mgr.enqueue(list(tracks.keys()), label="Cancel Test")
        self.assertTrue(first_started.wait(timeout=3.0))
        time.sleep(0.05)

        t_cancel = time.monotonic()
        self.assertTrue(mgr.cancel(job.id))
        deadline = time.monotonic() + 2.0
        while time.monotonic() < deadline:
            cur = mgr.get_job(job.id)
            if cur and cur["status"] == "cancelled" and cur["completed_at"] is not None:
                break
            time.sleep(0.02)

        elapsed = time.monotonic() - t_cancel
        final = mgr.get_job(job.id)
        self.assertEqual(final["status"], "cancelled")
        self.assertLess(elapsed, 1.5, "Cancelling during rate-limit wait must abort immediately")
        self.assertEqual(len(calls), 1)

    def test_http_prefetch_and_jobs_endpoints(self) -> None:
        db_file = self.root / "library.db"
        index = lv_index.LibraryIndex(db_path=db_file)
        song = self.root / "song.m4a"
        song.write_bytes(b"audio")
        st = song.stat()
        with index._lock, index._connect() as conn:
            tid = index._upsert_track(
                conn,
                {
                    "path": str(song),
                    "filename": song.name,
                    "folder": str(self.root),
                    "ext": "m4a",
                    "spotify_compatible": True,
                    "title": "Nights",
                    "artist": "Frank Ocean",
                    "album": "Blonde",
                    "album_artist": "Frank Ocean",
                    "genre": "",
                    "year": "2016",
                    "track_number": 1,
                    "disc_number": 1,
                    "comment": "",
                    "duration": 307.0,
                    "bitrate": 256,
                    "sample_rate": 44100,
                    "channels": 2,
                    "codec": "AAC",
                    "size": st.st_size,
                    "mtime_ns": st.st_mtime_ns,
                    "added_at": int(st.st_mtime),
                    "has_artwork": False,
                },
            )
            conn.commit()

        mgr = lv_lyrics.LyricsPrefetchManager(
            get_track_fn=index.get_track,
            fetch_fn=lambda tr, **_kw: {"has_sidecar": True, "synced_lyrics": "[00:05.00]Round the city"},
            default_delay_seconds=0.0,
        )
        with mock.patch.object(lv_server, "INDEX", index), mock.patch.object(lv_server, "LYRICS_JOBS", mgr):
            httpd = lv_server.QuietThreadingHTTPServer(("127.0.0.1", 0), lv_server.LocalVaultHandler)
            port = httpd.server_address[1]
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                base = f"http://127.0.0.1:{port}"
                req = urllib.request.Request(
                    f"{base}/api/lyrics/prefetch",
                    data=json.dumps({"track_ids": [tid], "label": "Blonde"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    started = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(started["ok"])
                jid = started["job"]["id"]

                deadline = time.monotonic() + 3.0
                jobs_data = {}
                while time.monotonic() < deadline:
                    with urllib.request.urlopen(f"{base}/api/lyrics/jobs", timeout=5) as resp:
                        jobs_data = json.loads(resp.read().decode("utf-8"))
                    if jobs_data["jobs"] and jobs_data["jobs"][0]["status"] == "completed":
                        break
                    time.sleep(0.02)
                self.assertEqual(jobs_data["jobs"][0]["found"], 1)

                req_del = urllib.request.Request(f"{base}/api/lyrics/jobs/{jid}", method="DELETE")
                with urllib.request.urlopen(req_del, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
            finally:
                httpd.shutdown()
                httpd.server_close()
                t.join(timeout=3)


class TestLiveLyricsTimestampShift(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="lv_lrc_shift_")
        self.root = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_shift_lrc_timestamps_positive_negative_and_zero_clamp(self) -> None:
        sample = (
            "[ar:Frank Ocean]\n"
            "[ti:Nights]\n"
            "[offset:250]\n"
            "[00:00.30]Early intro line\n"
            "[00:10.50][01:20.00]Repeated chorus\n"
            "[01:02.750]Three-digit ms line\n"
        )

        # Positive shift (+500ms)
        pos = lv_lyrics.shift_lrc_timestamps(sample, 500)
        self.assertIn("[ar:Frank Ocean]", pos)
        self.assertNotIn("[offset:", pos)
        self.assertIn("[00:00.80]Early intro line", pos)
        self.assertIn("[00:11.00][01:20.50]Repeated chorus", pos)
        self.assertIn("[01:03.25]Three-digit ms line", pos)

        # Negative shift (-1000ms) must clamp the 0.30s line cleanly at [00:00.00]
        neg = lv_lyrics.shift_lrc_timestamps(sample, -1000)
        self.assertIn("[00:00.00]Early intro line", neg)
        self.assertIn("[00:09.50][01:19.00]Repeated chorus", neg)
        self.assertIn("[01:01.75]Three-digit ms line", neg)

        # Extreme negative shift clamps everything to [00:00.00] without negative numbers
        extreme = lv_lyrics.shift_lrc_timestamps("[00:02.00]Line", -99_000)
        self.assertEqual(extreme, "[00:00.00]Line")

    def test_http_shift_lyrics_endpoint_persists_sidecar(self) -> None:
        db_file = self.root / "library.db"
        index = lv_index.LibraryIndex(db_path=db_file)
        audio = self.root / "leak.m4a"
        audio.write_bytes(b"audio")
        lrc = self.root / "leak.lrc"
        lrc.write_text("[00:00.40]Start\n[00:12.00]Verse 1\n", encoding="utf-8")
        st = audio.stat()
        with index._lock, index._connect() as conn:
            tid = index._upsert_track(
                conn,
                {
                    "path": str(audio),
                    "filename": audio.name,
                    "folder": str(self.root),
                    "ext": "m4a",
                    "spotify_compatible": True,
                    "title": "Leak",
                    "artist": "Ye",
                    "album": "Yandhi",
                    "album_artist": "Ye",
                    "genre": "",
                    "year": "2018",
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
                    "added_at": int(st.st_mtime),
                    "has_artwork": False,
                },
            )
            conn.commit()

        with mock.patch.object(lv_server, "INDEX", index):
            httpd = lv_server.QuietThreadingHTTPServer(("127.0.0.1", 0), lv_server.LocalVaultHandler)
            port = httpd.server_address[1]
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/tracks/{tid}/lyrics/shift",
                    data=json.dumps({"offset_ms": -500}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    data = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(data["ok"])
                self.assertTrue(data["synced"])
                self.assertEqual(data["lines"][0]["time_ms"], 0)
                self.assertEqual(data["lines"][1]["time_ms"], 11500)
                saved_text = lrc.read_text(encoding="utf-8")
                self.assertIn("[00:00.00]Start", saved_text)
                self.assertIn("[00:11.50]Verse 1", saved_text)
            finally:
                httpd.shutdown()
                httpd.server_close()
                t.join(timeout=3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
