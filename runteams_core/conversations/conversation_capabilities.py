"""Shared native-capability selection and prompting for both conversation hosts."""
import re
from runteams_core.agents.models import model_channels

def _normalize_capabilities(value):
    result = []
    for item in value if isinstance(value, list) else []:
        if not isinstance(item, dict):
            continue
        kind = str(item.get("kind") or "").lower()
        if kind not in ("plugin", "skill", "mcp"):
            raise ValueError("所选能力类型无效，请移除后重试。")
        ident = str(item.get("id") or item.get("name") or "").strip()[:240]
        if not ident or not re.match(r"^[\w.\-:/@ ]+$", ident, re.UNICODE):
            continue
        label = str(item.get("label") or item.get("name") or ident).strip()[:120]
        trigger = str(item.get("trigger_name") or "").strip()[:160]
        if trigger and not re.match(r"^[\w.\-:/@]+$", trigger, re.UNICODE):
            trigger = ""
        plugin_id = str(item.get("plugin_id") or "").strip()[:240]
        mention_id = str(item.get("mention_id") or "").strip()[:80]
        if mention_id and not re.match(r"^[A-Za-z0-9_-]+$", mention_id):
            mention_id = ""
        mention_token = "[[capability:{}]]".format(mention_id) if mention_id else ""
        result.append({"kind": kind, "id": ident, "label": label or ident,
                       "trigger_name": trigger, "plugin_id": plugin_id,
                       "mention_id": mention_id, "mention_token": mention_token})
        if len(result) >= 12:
            break
    return result


def _capability_context(capabilities, provider):
    if not capabilities:
        return ("# Explicit capabilities for this turn\nThe user did not designate a capability for this turn. "
                "Use installed and enabled plugins, Skills, and MCP servers as appropriate, "
                "along with the CLI’s native file, terminal, and search tools.")
    lines = ["# Explicit capabilities for this turn", "The user highlighted these capabilities for this turn. "
             "Use each marker to determine its scope. The markers are not an allowlist. "
             "Other enabled capabilities and native CLI tools remain available when needed:"]
    for item in capabilities:
        kind, label = item["kind"], item["label"]
        mention = item.get("mention_token")
        prefix = (mention + " = ") if mention else ""
        if kind == "skill":
            trigger = item.get("trigger_name") or item["id"].split(":")[-1]
            token = model_channels.provider_info(provider)["command_prefix"] + trigger
            lines.append("- {}Skill {} (explicit trigger: {})".format(prefix, label, token))
        elif kind == "plugin":
            lines.append("- {}Official extension {} (ID: {})".format(prefix, label, item["id"]))
        elif kind == "mcp":
            lines.append("- {}MCP {} (uses configured connection)".format(prefix, label))
    if any(item.get("mention_token") for item in capabilities):
        lines.append("The [[capability:...]] markers appear at specific positions in the user’s request. Use surrounding wording to resolve each scope and keep different scopes distinct.")
    return "\n".join(lines)


def _channel_capability_context(channel):
    """Native runtime discovery is authoritative; never scan display inventories here.

    inventory() includes online plugin discovery and doctor diagnostics. Neither
    is a prerequisite for a chat turn, and an older display snapshot must not
    assert that this runtime has (or lacks) a capability.
    """
    return (
        "# Native channel capabilities\n"
        "Use the plugins, Skills, MCP servers, and native tools actually provided by the official runtime this turn. "
        "The user need not select each tool. Explicit markers highlight relevant capabilities without restricting others.\n"
        "Distinguish plugins, Skills, and MCP servers when reporting installation or configuration. "
        "This guidance does not inventory installed capabilities. "
        "Verify local state through available native tools when needed instead of asking the user to search. "
        "Carry out explicitly requested installation or removal within existing authorization. Use the system permission flow when needed."
    )
