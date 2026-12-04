"""Small canonical contracts shared by storage, UI and Agent Runtime adapters."""

import copy
import hashlib
import json
from pathlib import PurePosixPath
import re


class ContractError(ValueError):
    pass


class PipelineIntakeContractChanged(ContractError):
    """A confirmed batch refers to an earlier team intake contract."""


class InvalidWorkInputEnvelope(ContractError):
    """A work input schema declares a task envelope around its parameters."""


class FrozenRuntimeChanged(ContractError):
    """The saved work requires a different verified runtime."""


class DocumentLossError(ContractError):
    """永久删除会销毁已发布的文档；调用方必须先确认份数。"""

    def __init__(self, message, documents):
        super().__init__(message)
        self.documents = int(documents)


_KEY = re.compile(r"^[a-z][a-z0-9-]{0,79}$")
_RUN_STATES = ("completed", "blocked", "needs_human", "failed")
HANDOFF_RESOURCE_TYPES = (
    "text", "number", "url", "boolean", "date",
    "markdown", "word", "pdf", "image", "table", "json", "txt", "folder",
)
HANDOFF_TYPE_EXTENSIONS = {
    ".md": "markdown", ".markdown": "markdown",
    ".doc": "word", ".docx": "word",
    ".pdf": "pdf",
    ".png": "image", ".jpg": "image", ".jpeg": "image",
    ".gif": "image", ".webp": "image", ".svg": "image",
    ".csv": "table", ".tsv": "table", ".xls": "table", ".xlsx": "table",
    ".json": "json",
    ".txt": "txt", ".log": "txt",
}
DEFAULT_EMPLOYEE_AVATAR = "preset:colleague:colleague-001"


def canonical_json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(canonical_json(value).encode("utf-8")).hexdigest()


def _object(value, label):
    if not isinstance(value, dict):
        raise ContractError("{}必须是对象".format(label))
    return copy.deepcopy(value)


def _text(value, label, required=True, limit=8000):
    text = str(value or "").strip()
    if required and not text:
        raise ContractError("{}不能为空".format(label))
    if len(text) > limit:
        raise ContractError("{}过长".format(label))
    return text


def _key(value, label):
    value = _text(value, label, limit=80).lower()
    if not _KEY.fullmatch(value):
        raise ContractError("{}只能包含小写字母、数字和连字符".format(label))
    return value


def normalize_package_key(value):
    return _key(value, "能力包 key")


# Platform tools a skill package may request in runteams.json ``platform_tools``.
# The platform never grants them by package name: an employee gets exactly the
# platform tools declared by the skills it mounts (see protocol.tool_definitions).
PLATFORM_TOOLS = ("list_documents", "get_document", "write_document",
                  "list_work_items", "get_work_item", "write_work_item")


def normalize_platform_tools(value):
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise ContractError("platform_tools 必须是平台工具名称数组")
    names = []
    for raw in value:
        name = str(raw or "").strip()
        if name not in PLATFORM_TOOLS:
            raise ContractError("未知的平台工具：{}".format(name or "(空)"))
        if name not in names:
            names.append(name)
    return names


def resolve_deliverable_text(value, day):
    """Fill ``{date}`` or ``{{date}}`` in a deliverable path or name.

    Recurring work (for example a daily report) declares ``报告-{date}.md`` so
    each run delivers its own dated document instead of a pile of same-named ones.
    """
    # Consume the complete double-brace token first, so it cannot leave a
    # literal pair of braces around the resolved date.
    return str(value or "").replace("{{date}}", day).replace("{date}", day)


def normalize_action_offers(value, work):
    if not isinstance(value, list):
        raise ContractError("建议动作必须是数组")
    declarations = {a["id"] for a in work.get("result_actions") or []}
    if any(not isinstance(a, str) or a not in declarations for a in value):
        raise ContractError("只能建议本次冻结工作合同已声明的动作")
    if len(value) != len(set(value)):
        raise ContractError("建议动作不能重复")
    return list(value)


def json_schema_violations(value, schema, path="$", limit=50):
    """Validate complete local JSON Schema, including refs and compound branches."""
    from jsonschema import Draft202012Validator
    from jsonschema.exceptions import SchemaError
    try:
        Draft202012Validator.check_schema(schema)
        errors = list(Draft202012Validator(schema).iter_errors(value))
    except SchemaError as exc:
        raise ContractError("业务接口JSON Schema无效：" + exc.message) from exc
    errors.sort(key=lambda error: tuple(str(v) for v in error.absolute_path))
    return [(path + ''.join('['+str(v)+']' if isinstance(v, int) else '.'+str(v) for v in error.absolute_path)
             + '：' + error.message) for error in errors[:limit]]


def normalize_work_result(value):
    value = _object(value, "工作结果")
    status = str(value.get("status") or "").strip()
    if status not in _RUN_STATES:
        raise ContractError("工作结果状态无效")
    output = value.get("output")
    if output is None:
        output = {}
    if not isinstance(output, (dict, list, str, int, float, bool)):
        raise ContractError("工作结果 output 必须可序列化")
    work_done = value.get("work_done")
    if work_done is not None:
        if not isinstance(work_done, list) or len(work_done) > 3:
            raise ContractError("已完成工作应为不超过三项的列表")
        work_done = [_text(item, "已完成工作", required=True, limit=240) for item in work_done]
    return {
        "schema": "runteams.work-result/v1",
        "status": status,
        "summary": _text(value.get("summary"), "结果摘要", required=status == "completed", limit=4000),
        **({"work_done": work_done} if work_done is not None else {}),
        "output": copy.deepcopy(output),
        "artifacts": list(value.get("artifacts") or []),
        "issues": list(value.get("issues") or []),
        **({"actions": copy.deepcopy(value["actions"])} if "actions" in value else {}),
    }
