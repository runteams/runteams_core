"""Native quota snapshots must follow both the CLI profile and the displayed scope."""
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from unittest.mock import patch

from runteams_core.agents.models import model_channels as channels


class CodexQuotaSnapshotTests(unittest.TestCase):
    def setUp(self):
        profile = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.channel = {"provider": "codex", "id": 1, "config_dir": str(profile)}
        self.auth = profile / "auth.json"
        self.auth.touch()
        self.exe = str(profile / "codex")
        Path(self.exe).touch()
        self.limit = {"resets_at": time.time() + 600, "remaining_percent": 70}
        self.query = self.enterContext(patch.object(channels, "_codex_rate_limits", return_value=self.limit))
        self.config = self.enterContext(patch.object(channels, "_codex_app_server_request",
            return_value={"config": {"cli_auth_credentials_store": "file"}}))
        self.enterContext(patch.object(channels, "_CODEX_USAGE_SLOT", None))

    def read(self, scope="workspace", refresh=False):
        return channels._codex_usage_read(self.channel, self.exe, {}, 5, scope, refresh)

    def test_only_reuses_same_profile_and_scope_with_original_observation_time(self):
        self.assertEqual(self.read(), self.read())
        self.assertEqual(self.query.call_count, 1)
        self.read("another-workspace")
        self.auth.write_text("fixture identity changed")
        self.read("another-workspace")
        self.read("another-workspace", refresh=True)
        self.assertEqual(self.query.call_count, 4)

    def test_failed_refresh_retires_success_and_native_store_must_be_confirmed(self):
        self.read()
        self.query.side_effect = RuntimeError("unavailable")
        with self.assertRaises(RuntimeError):
            self.read(refresh=True)
        self.query.side_effect = None
        self.read()
        self.config.return_value = {"config": {"cli_auth_credentials_store": "keyring"}}
        self.read()
        self.read()
        self.assertEqual(self.query.call_count, 5)

    def test_reset_and_short_ttl_both_cap_reuse(self):
        self.read()
        with patch.object(channels.time, "time", return_value=self.limit["resets_at"] + 1):
            self.read()
        with patch.object(channels.time, "monotonic", return_value=time.monotonic() + 31):
            self.read()
        self.assertEqual(self.query.call_count, 3)

    def test_short_window_expires_before_weekly_summary(self):
        now = time.time()
        self.limit["windows"] = [{"resets_at": now + 10}]
        self.read()
        with patch.object(channels.time, "time", return_value=now + 11):
            self.read()
        self.assertEqual(self.query.call_count, 2)

    def test_simultaneous_calls_join_a_single_official_query(self):
        started, release = Event(), Event()
        def held(*args, **kwargs):
            started.set()
            self.assertTrue(release.wait(5))
            return self.limit
        self.query.side_effect = held
        with ThreadPoolExecutor(2) as pool:
            first = pool.submit(self.read)
            self.assertTrue(started.wait(5))
            second = pool.submit(self.read)
            release.set()
            self.assertEqual(first.result(), second.result())
        self.query.assert_called_once()


class CodexQuotaTransportTests(unittest.TestCase):
    send_failure = RuntimeError("failed to fetch codex rate limits: error sending request for url (redacted)")
    weekly = {"rateLimits": {"primary": {"usedPercent": 10, "windowDurationMins": 10080}}}

    def test_usage_reports_both_windows_and_does_not_guess_a_weekly_limit(self):
        short = {"usedPercent": 100, "windowDurationMins": 300, "resetsAt": 2000000000}
        week = {"usedPercent": 2, "windowDurationMins": 10080, "resetsAt": 2000500000}
        limits = {"secondary": week, "primary": short}
        with patch.object(channels, "_codex_app_server_request", return_value={"rateLimits": limits}), \
                patch.object(channels, "resolve_channel_executable", return_value="codex"), \
                patch.object(channels, "_probe_env", return_value={}):
            result = channels.channel_usage({"provider": "codex", "id": 2})
            self.assertEqual((result["window"], result["remaining_percent"]), ("weekly", 98))
            self.assertEqual([(w["key"], w["remaining_percent"], w["resets_at"]) for w in result["windows"]],
                             [("five_hour", 0, 2000000000), ("seven_day", 98, 2000500000)])
            week["usedPercent"] = False
            single = channels._codex_rate_limits("codex", {})
            self.assertEqual((single["window"], single["remaining_percent"]), ("five_hour", 0))

    def test_other_product_does_not_supply_a_missing_short_window(self):
        products = {"other": {"usedPercent": 20, "windowDurationMins": 300},
                    "codex": self.weekly["rateLimits"]}
        with patch.object(channels, "_codex_app_server_request", return_value={"rateLimitsByLimitId": products}):
            usage = channels._codex_rate_limits("codex", {})
            self.assertEqual([row["key"] for row in usage["windows"]], ["seven_day"])

    def test_transient_send_failure_retries_only_with_remaining_time(self):
        with patch.object(channels, "_codex_app_server_request", side_effect=[self.send_failure, self.weekly]) as rpc, \
                patch.object(channels.time, "monotonic", side_effect=[10, 11.25]):
            self.assertEqual(channels._codex_rate_limits("codex", {}, 5)["remaining_percent"], 90)
        self.assertEqual([call.args[-1] for call in rpc.call_args_list], [5, 3.75])

    def test_exhausted_budget_and_other_failures_do_not_retry(self):
        with patch.object(channels, "_codex_app_server_request", side_effect=self.send_failure) as rpc, \
                patch.object(channels.time, "monotonic", side_effect=[10, 14.9]):
            with self.assertRaises(channels.UsageQueryError):
                channels._codex_rate_limits("codex", {}, 5)
            rpc.assert_called_once()
        for error in (RuntimeError("HTTP 429"), RuntimeError("HTTP 401")):
            with patch.object(channels, "_codex_app_server_request", side_effect=error) as rpc:
                with self.assertRaisesRegex(RuntimeError, str(error)):
                    channels._codex_rate_limits("codex", {})
                rpc.assert_called_once()

    def test_repeated_transport_failure_keeps_login_state_and_exposes_only_public_error(self):
        with patch.object(channels, "resolve_channel_executable", return_value="codex"), \
                patch.object(channels, "_probe_env", return_value={}), \
                patch.object(channels, "_codex_app_server_request", side_effect=self.send_failure) as rpc, \
                patch.object(channels, "_probe_codex_auth") as login:
            row = channels.channel_usage({"provider": "codex", "enabled": True})
        self.assertEqual(rpc.call_count, 2)
        login.assert_not_called()
        self.assertEqual((row["status"], row["code"], row["remaining_percent"]), ("error", "network_unavailable", None))
        self.assertNotIn("redacted", row["detail"])
