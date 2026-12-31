"""Unit tests for passive GitHub Releases update check and CI workflow validation."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
COMPANION_DIR = REPO_ROOT / "local-vault-companion"
sys.path.insert(0, str(COMPANION_DIR))

import config as lv_config  # noqa: E402
import server as lv_server  # noqa: E402
import update_check as lv_update  # noqa: E402


class TestUpdateCheck(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="lv_upd_")
        self.cache_file = Path(self.tmp.name) / "update-cache.json"
        lv_update.clear_update_check_memory_cache()

    def tearDown(self) -> None:
        lv_update.clear_update_check_memory_cache()
        self.tmp.cleanup()

    def test_semver_comparison(self) -> None:
        self.assertTrue(lv_update.is_newer_version("v1.0.1", "1.0.0"))
        self.assertTrue(lv_update.is_newer_version("1.10.0", "1.2.0"))
        self.assertTrue(lv_update.is_newer_version("2.0.0", "1.9.9"))
        self.assertTrue(lv_update.is_newer_version("1.0.0", "1.0.0-rc.1"))
        self.assertTrue(lv_update.is_newer_version("1.0.0-rc.2", "1.0.0-rc.1"))
        self.assertFalse(lv_update.is_newer_version("1.0.0", "1.0.0"))
        self.assertFalse(lv_update.is_newer_version("v1.0.0", "1.0.0"))
        self.assertFalse(lv_update.is_newer_version("0.9.9", "1.0.0"))
        self.assertFalse(lv_update.is_newer_version("1.0.0-beta.1", "1.0.0"))
        self.assertFalse(lv_update.is_newer_version("not-a-version", "1.0.0"))
        self.assertFalse(lv_update.is_newer_version(None, "1.0.0"))

    def test_24h_cache_and_ttl_expiry(self) -> None:
        calls = 0

        def fake_fetch(_repo: str) -> dict[str, object]:
            nonlocal calls
            calls += 1
            return {
                "tag_name": "v1.2.0" if calls == 1 else "v1.3.0",
                "html_url": f"https://github.com/rvyyv-n/spotivault/releases/tag/v1.{calls + 1}.0",
                "name": f"SpotiVault v1.{calls + 1}.0",
                "published_at": "2026-12-31T00:00:00Z",
                "draft": False,
                "prerelease": False,
            }

        t0 = 1_750_000_000.0
        res1 = lv_update.check_for_updates(
            current_version="1.0.0",
            cache_file=self.cache_file,
            now=t0,
            fetcher=fake_fetch,
        )
        self.assertEqual(calls, 1)
        self.assertTrue(res1["ok"])
        self.assertFalse(res1["cached"])
        self.assertFalse(res1["offline"])
        self.assertTrue(res1["update_available"])
        self.assertEqual(res1["latest_version"], "1.2.0")
        self.assertEqual(res1["latest_tag"], "v1.2.0")
        self.assertTrue(self.cache_file.is_file())

        # Within 24h TTL: served from memory cache without calling fetcher
        res2 = lv_update.check_for_updates(
            current_version="1.0.0",
            cache_file=self.cache_file,
            now=t0 + 3600,
            fetcher=fake_fetch,
        )
        self.assertEqual(calls, 1)
        self.assertTrue(res2["cached"])
        self.assertTrue(res2["update_available"])

        # After clearing memory cache (simulating companion restart): served from disk cache!
        lv_update.clear_update_check_memory_cache()
        res3 = lv_update.check_for_updates(
            current_version="1.2.0",  # upgraded locally -> update_available must flip False immediately
            cache_file=self.cache_file,
            now=t0 + 7200,
            fetcher=fake_fetch,
        )
        self.assertEqual(calls, 1)
        self.assertTrue(res3["cached"])
        self.assertFalse(res3["update_available"])

        # After 24h TTL expires: refreshes from GitHub
        res4 = lv_update.check_for_updates(
            current_version="1.2.0",
            cache_file=self.cache_file,
            now=t0 + lv_update.UPDATE_CACHE_TTL_SECONDS + 1,
            fetcher=fake_fetch,
        )
        self.assertEqual(calls, 2)
        self.assertFalse(res4["cached"])
        self.assertTrue(res4["update_available"])
        self.assertEqual(res4["latest_version"], "1.3.0")

    def test_offline_fallback_and_backoff(self) -> None:
        calls = 0

        def fail_fetch(_repo: str) -> dict[str, object]:
            nonlocal calls
            calls += 1
            raise urllib.error.URLError("Temporary failure in name resolution")

        t0 = 1_750_000_000.0
        # Offline with no prior cache
        res1 = lv_update.check_for_updates(
            current_version="1.0.0",
            cache_file=self.cache_file,
            now=t0,
            fetcher=fail_fetch,
        )
        self.assertEqual(calls, 1)
        self.assertTrue(res1["ok"])
        self.assertTrue(res1["offline"])
        self.assertFalse(res1["update_available"])
        self.assertIsNone(res1["latest_version"])

        # Second passive call within backoff window MUST NOT hit network again
        res2 = lv_update.check_for_updates(
            current_version="1.0.0",
            cache_file=self.cache_file,
            now=t0 + 60,
            fetcher=fail_fetch,
        )
        self.assertEqual(calls, 1)
        self.assertTrue(res2["offline"])

        # Seed disk cache, then expire TTL and go offline -> returns stale cached release gracefully
        lv_update.clear_update_check_memory_cache()
        self.cache_file.write_text(
            json.dumps(
                {
                    "repo": lv_config.GITHUB_REPO,
                    "checked_at": int(t0),
                    "no_releases": False,
                    "latest_tag": "v1.4.0",
                    "latest_version": "1.4.0",
                    "release_url": "https://github.com/rvyyv-n/spotivault/releases/tag/v1.4.0",
                    "release_name": "v1.4.0",
                    "published_at": "2026-12-31T00:00:00Z",
                    "draft": False,
                    "prerelease": False,
                }
            ),
            encoding="utf-8",
        )
        res_stale = lv_update.check_for_updates(
            current_version="1.0.0",
            cache_file=self.cache_file,
            now=t0 + lv_update.UPDATE_CACHE_TTL_SECONDS + 10,
            fetcher=fail_fetch,
        )
        self.assertEqual(calls, 2)
        self.assertTrue(res_stale["ok"])
        self.assertTrue(res_stale["offline"])
        self.assertTrue(res_stale["stale"])
        self.assertTrue(res_stale["cached"])
        self.assertTrue(res_stale["update_available"])
        self.assertEqual(res_stale["latest_version"], "1.4.0")

    def test_no_releases_404_handled_cleanly(self) -> None:
        def fetch_404(_repo: str) -> dict[str, object]:
            return {"no_releases": True}

        res = lv_update.check_for_updates(
            current_version="1.0.0",
            cache_file=self.cache_file,
            now=1_750_000_000.0,
            fetcher=fetch_404,
        )
        self.assertTrue(res["ok"])
        self.assertFalse(res["offline"])
        self.assertFalse(res["update_available"])
        self.assertEqual(res.get("status"), "no_releases")

    def test_http_update_check_endpoint(self) -> None:
        fake_res = {
            "ok": True,
            "current_version": lv_config.APP_VERSION,
            "latest_version": "1.1.0",
            "latest_tag": "v1.1.0",
            "update_available": True,
            "release_url": "https://github.com/rvyyv-n/spotivault/releases/tag/v1.1.0",
            "release_name": "v1.1.0",
            "published_at": "2026-12-31T00:00:00Z",
            "checked_at": 1_750_000_000,
            "cached": True,
            "offline": False,
            "update_commands": lv_update.update_commands_for_os(),
        }
        with mock.patch.object(lv_server, "check_for_updates", return_value=fake_res) as mocked:
            httpd = lv_server.QuietThreadingHTTPServer(("127.0.0.1", 0), lv_server.LocalVaultHandler)
            port = httpd.server_address[1]
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/update-check", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    data = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(data["ok"])
                self.assertTrue(data["update_available"])
                self.assertEqual(data["latest_version"], "1.1.0")
                mocked.assert_called_once_with(force=False)
            finally:
                httpd.shutdown()
                httpd.server_close()
                t.join(timeout=3)


class TestGitHubActionsCIWorkflow(unittest.TestCase):
    def test_ci_workflow_exists_and_covers_all_platforms_and_checks(self) -> None:
        wf_path = REPO_ROOT / ".github" / "workflows" / "ci.yml"
        self.assertTrue(wf_path.is_file(), "Missing .github/workflows/ci.yml")
        text = wf_path.read_text(encoding="utf-8")

        # Basic structural checks (zero external YAML deps in stdlib)
        self.assertNotIn("\t", text, "YAML must not contain tab indentation")
        for required in (
            "on:",
            "push:",
            "pull_request:",
            "ubuntu-latest",
            "macos-latest",
            "windows-latest",
            "python -m py_compile local-vault-companion/*.py",
            "python -m unittest discover -s tests",
            "node --check",
            "node tests/test_frontend_perf.mjs",
        ):
            self.assertIn(required, text, f"CI workflow missing required entry: {required}")

    def test_release_assets_and_demo_size_budget(self) -> None:
        demo_path = REPO_ROOT / "images" / "demo.webp"
        self.assertTrue(demo_path.is_file(), "Missing images/demo.webp")
        self.assertLess(demo_path.stat().st_size, 2 * 1024 * 1024, "images/demo.webp should stay under 2 MB")
        app_manifest = json.loads((REPO_ROOT / "spicetify-apps" / "local-vault" / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(app_manifest.get("name"), "Local Vault")
        for sf in app_manifest.get("subfiles") or []:
            self.assertTrue((REPO_ROOT / "spicetify-apps" / "local-vault" / sf).is_file(), f"Missing subfile {sf}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
