"""Read the Mainland MiniMax Code account's available points."""
from contextlib import closing
from http.client import HTTPException, HTTPSConnection
import json
from pathlib import Path
import re
import time


def _read_json(path):
    with path.open("rb") as stream:
        return json.loads(stream.read(64 * 1024))


def _account_token(directory, state):
    if (state.get("status"), state.get("storeKind"), state.get("region"), state.get("buildEnv")) != (
            "authenticated", "file", "cn", "prod"):
        return ""
    expires = state.get("expiresAtMs")
    if not isinstance(expires, int) or expires <= time.time() * 1000:
        return ""
    records = _read_json(directory / "auth.json").get("records") or {}
    keys = ("clientId", "audience", "generation", "expiresAtMs")
    matches = [row for row in records.values() if all(row.get(key) == state.get(key) for key in keys)]
    token = matches[0].get("accessToken") if len(matches) == 1 else None
    return token if isinstance(token, str) and re.fullmatch(r"[\w.~+/-]+=*", token, re.ASCII) else ""


def available_credits(profile, timeout):
    """Use the active CLI login for the same read that backs MiniMax's usage page."""
    directory = Path(profile) / "auth" / "prod" / "cn" / "mcode-public"
    state_file = directory / "auth-state.json"
    try:
        state = _read_json(state_file)
        token = _account_token(directory, state)
        if not token:
            return None
        # A fixed HTTPS destination with no redirect or token refresh.
        with closing(HTTPSConnection("agent.minimax.cn", timeout=timeout)) as connection:
            connection.request("POST", "/matrix/api/v1/commerce/get_membership_info", b"{}", {
                "Authorization": f"Bearer {token}",
                "Accept": "application/json",
                "Content-Type": "application/json",
            })
            response = connection.getresponse()
            if response.status != 200:
                return None
            payload = json.loads(response.read(512 * 1024))
        if (payload.get("base_resp") or {}).get("status_code") != 0 or _read_json(state_file) != state:
            return None
        summary = (payload.get("data") or {}).get("op_credit_summary") or payload.get("op_credit_summary") or {}
        value = summary.get("total_remaining_amount")
        if isinstance(value, str) and re.fullmatch(r"[0-9]{1,12}(?:\.[0-9]{1,6})?", value):
            return value
    except (OSError, HTTPException, ValueError, TypeError, AttributeError):
        # Optional account data must leave the channel's connection state intact.
        pass
    return None
