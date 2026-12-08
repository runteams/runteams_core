# -*- coding: utf-8 -*-
"""RunTeams 支持的模型渠道目录。

这里只放跨前后端共享的声明式元数据。厂商协议实现仍由 ``model_channels``
里的适配器注册表负责；新增渠道时先在这里登记，再注册对应适配器即可。
"""

PROVIDERS = (
    {
        "id": "claude-code",
        "label": "Claude Code",
        "short_label": "Claude",
        "channel_name": "Claude 订阅",
        "config_env": "CLAUDE_CONFIG_DIR",
        "binary_env": "CLAUDE_BIN",
        "executable": "claude",
        "setup_url": "https://code.claude.com/docs/en/setup",
        "login_args": ["auth", "login"],
        "brand": "claude",
        "icon": "claude-code",
        "initial": "C",
        "default": True,
        "ui_order": 20,
        "default_effort": "high",
        "default_config_dir": "~/.claude",
        "project_skills_dir": ".claude/skills",
        "personal_skills_extra": [],
        "plugin_list_args": ["plugin", "list", "--json", "--available"],
        "plugin_add_args": ["plugin", "install", "{id}"],
        "plugin_add_command": "claude plugin install {id}",
        "plugin_remove_command": "claude plugin uninstall {id}",
        "official_marketplace": {
            "id": "claude-plugins-official",
            "source": "anthropics/claude-plugins-official",
            "catalog_cache": "plugins/plugin-catalog-cache.json",
        },
        "mcp_add_command": "claude mcp add <名称> <MCP URL 或命令>",
        "command_prefix": "/",
        "persistent_threads": False,
    },
    {
        "id": "codex",
        "label": "Codex",
        "short_label": "Codex",
        "channel_name": "Codex 订阅",
        "config_env": "CODEX_HOME",
        "binary_env": "CODEX_BIN",
        "executable": "codex",
        "setup_url": "https://developers.openai.com/codex/cli/",
        "login_args": ["login", "--device-auth"],
        "brand": "codex",
        "icon": "codex",
        "initial": "O",
        "default": False,
        "ui_order": 10,
        "default_effort": "high",
        "default_config_dir": "~/.codex",
        "project_skills_dir": ".agents/skills",
        "personal_skills_extra": ["~/.agents/skills"],
        "plugin_list_args": ["plugin", "list", "--available", "--json"],
        "plugin_add_args": ["plugin", "add", "{id}"],
        "plugin_add_command": "codex plugin add {id}",
        "plugin_remove_command": "codex plugin remove {id}",
        "mcp_add_command": "codex mcp add <名称> --url <MCP URL>",
        "command_prefix": "$",
        "persistent_threads": True,
    },
    {
        "id": "minimax-code",
        "label": "MiniMax Code",
        "short_label": "MiniMax",
        "channel_name": "MiniMax Code",
        "config_env": "MINIMAX_DATA_DIR",
        "binary_env": "MCODE_BIN",
        "executable": "mcode",
        "setup_url": "https://github.com/MiniMax-AI/minimax-code#quick-start",
        "login_args": ["login", "--region", "cn"],
        "brand": "minimax",
        "initial": "M",
        "default": False,
        "ui_order": 30,
        "default_effort": "",
        "default_config_dir": "~/.minimax",
        "project_skills_dir": ".agents/skills",
        "personal_skills_extra": [],
        "plugin_list_args": ["plugin", "list", "--json", "--available"],
        "account_usage_url": "https://agent.minimax.cn/",
        "command_prefix": "/",
        "persistent_threads": False,
    },
    {
        "id": "kimi-code",
        "label": "Kimi Code",
        "short_label": "Kimi",
        "channel_name": "Kimi Code",
        "config_env": "KIMI_CODE_HOME",
        "binary_env": "KIMI_BIN",
        "executable": "kimi",
        "setup_url": "https://www.kimi.com/code/docs/kimi-code-cli/guides/getting-started",
        "login_args": ["login", "--region", "mainland-cn"],
        "brand": "kimi",
        "initial": "K",
        "default": False,
        "ui_order": 40,
        "default_effort": "",
        "default_config_dir": "~/.kimi-code",
        "project_skills_dir": ".kimi-code/skills",
        "personal_skills_extra": ["~/.agents/skills"],
        "account_usage_url": "https://www.kimi.com/code/console",
        "command_prefix": "/",
        "persistent_threads": False,
    },
    {
        "id": "antigravity",
        "label": "Antigravity CLI",
        "short_label": "Antigravity",
        "channel_name": "Antigravity CLI",
        "config_env": "GEMINI_DIR",
        "binary_env": "AGY_BIN",
        "executable": "agy",
        "login_args": ["acp", "--login"],
        "setup_url": "https://antigravity.google/docs/getting-started/?tab=cli#download-and-install",
        "install_command": "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        "brand": "antigravity",
        "icon": "antigravity",
        "initial": "A",
        "default": False,
        "ui_order": 50,
        "default_config_dir": "~/.gemini",
        "project_skills_dir": ".agents/skills",
        "personal_skills_extra": ["~/.gemini/config/skills"],
        "plugin_list_args": ["plugin", "list", "--json"],
        "plugin_add_args": ["plugin", "install", "{id}"],
        "plugin_add_command": "agy plugin install {id}",
        "plugin_remove_command": "agy plugin uninstall {id}",
        "mcp_add_command": "agy mcp add <名称> <MCP URL 或命令>",
        "command_prefix": "/",
        "persistent_threads": False,
    },
)

PROVIDER_MAP = {item["id"]: item for item in PROVIDERS}
DEFAULT_PROVIDER_ID = next(item["id"] for item in PROVIDERS if item.get("default"))

# Durable product identifiers, independent of a host's SQLite primary keys.
# Never derive these from insertion order or reuse an identifier for a provider.
CHANNEL_IDS = {'claude-code': 1, 'codex': 2, 'minimax-code': 3, 'kimi-code': 4, 'antigravity': 5}


def channel_id(provider):
    if provider not in CHANNEL_IDS:
        raise ValueError('不支持的模型渠道')
    return CHANNEL_IDS[provider]


def channel_provider(identifier):
    try:
        identifier = int(identifier)
    except (TypeError, ValueError):
        return None
    return next((provider for provider, value in CHANNEL_IDS.items() if value == identifier), None)


def provider_ids():
    return tuple(item["id"] for item in PROVIDERS)


def supports(provider):
    return provider in PROVIDER_MAP


def provider_info(provider):
    return PROVIDER_MAP.get(provider) or PROVIDER_MAP[DEFAULT_PROVIDER_ID]


def public_catalog():
    """返回可直接交给前端的有序渠道目录副本。"""
    return [dict(item) for item in sorted(PROVIDERS, key=lambda row: row.get("ui_order", 999))]
