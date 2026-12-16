"""Validated team roster: lead guidance, members, playbooks and limits."""
import copy
import re

from runteams_core.foundation.contracts import ContractError

_KEY = re.compile(r'^[a-z][a-z0-9-]{0,79}$')
DEFAULT_LIMITS = {'max_parallel': 4, 'max_rounds': 5, 'budget_tokens': 0}
_LIMIT_RANGES = {'max_parallel': (1, 16), 'max_rounds': (1, 20), 'budget_tokens': (0, 10**10)}


def _text(value, label, limit, required=True):
    if value is None and not required:
        return ''
    if not isinstance(value, str) or (required and not value.strip()) or len(value) > limit:
        raise ContractError('{}无效。'.format(label))
    return value.strip()


def _key(value, label):
    if not isinstance(value, str) or not _KEY.fullmatch(value):
        raise ContractError('{}只能使用小写字母、数字和连字符：{}'.format(label, value))
    return value


def check(command, label):
    """A delivery check runs one bundled program with fixed arguments."""
    if not isinstance(command, dict):
        raise ContractError('{}无效。'.format(label))
    argv = command.get('argv')
    if (not isinstance(argv, list) or not argv or len(argv) > 32
            or not all(isinstance(item, str) and 0 < len(item) <= 1000 for item in argv)):
        raise ContractError('{}的命令无效。'.format(label))
    timeout = command.get('timeout_seconds', 120)
    if type(timeout) is not int or not 1 <= timeout <= 1800:
        raise ContractError('{}的超时时间无效。'.format(label))
    return {'key': _key(command.get('key'), label + ' key'),
            'description': _text(command.get('description'), label + '说明', 500, required=False),
            'argv': list(argv), 'timeout_seconds': timeout}


def validate(value):
    if not isinstance(value, dict):
        raise ContractError('团队定义无效。')
    lead = value.get('lead') or {}
    if not isinstance(lead, dict):
        raise ContractError('负责人说明无效。')
    members, seen = [], set()
    for raw in value.get('members') or []:
        if not isinstance(raw, dict):
            raise ContractError('团队成员无效。')
        key = _key(raw.get('key'), '成员 key')
        if key in seen or key == 'lead':
            raise ContractError('成员 key 重复：{}'.format(key))
        seen.add(key)
        members.append({'key': key, 'name': _text(raw.get('name'), '成员名称', 160),
                        'description': _text(raw.get('description'), '成员说明', 2000),
                        # An instruction member works from this text until it is bound to a packaged employee.
                        'instructions': _text(raw.get('instructions'), '成员工作说明', 40000, required=False),
                        'employee': copy.deepcopy(raw.get('employee'))})
    if not members:
        raise ContractError('团队至少需要一名成员。')
    playbooks, seen = [], set()
    for raw in value.get('playbooks') or []:
        if not isinstance(raw, dict):
            raise ContractError('剧本无效。')
        key = _key(raw.get('key'), '剧本 key')
        if key in seen:
            raise ContractError('剧本 key 重复：{}'.format(key))
        seen.add(key)
        checks = [check(item, '交付检查') for item in raw.get('checks') or []]
        if len({item['key'] for item in checks}) != len(checks):
            raise ContractError('交付检查 key 重复。')
        playbooks.append({'key': key, 'name': _text(raw.get('name'), '剧本名称', 160),
                          'text': _text(raw.get('text'), '剧本内容', 60000), 'checks': checks})
    limits = dict(DEFAULT_LIMITS)
    for name, raw in (value.get('limits') or {}).items():
        if name not in _LIMIT_RANGES or type(raw) is not int:
            raise ContractError('团队限制无效：{}'.format(name))
        low, high = _LIMIT_RANGES[name]
        if not low <= raw <= high:
            raise ContractError('团队限制超出范围：{}'.format(name))
        limits[name] = raw
    questions = value.get('quick_questions') or []
    if questions:
        from runteams_core.pipelines.portable_pipeline import validate_quick_questions
        questions = validate_quick_questions(questions)
    return {
        'key': _key(value.get('key'), '团队 key'),
        'name': _text(value.get('name'), '团队名称', 160),
        'description': _text(value.get('description'), '团队说明', 12000, required=False),
        'quick_questions': questions,
        'lead': {'name': _text(lead.get('name') or '负责人', '负责人名称', 160),
                 'instructions': _text(lead.get('instructions'), '负责人说明', 20000, required=False),
                 'employee': copy.deepcopy(lead.get('employee'))},
        'standard': _text(value.get('standard'), '团队规范', 12000, required=False),
        'members': members,
        'playbooks': playbooks,
        'limits': limits,
    }


def member(definition, key):
    for item in definition['members']:
        if item['key'] == key:
            return item
    raise ContractError('团队里没有这名成员：{}'.format(key))


def playbook(definition, key):
    for item in definition['playbooks']:
        if item['key'] == key:
            return item
    raise ContractError('团队里没有这个剧本：{}'.format(key))
