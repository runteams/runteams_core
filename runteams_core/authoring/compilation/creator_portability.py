"""Publication portability gate: an asset must not rely on the author's machine.

The byte/hash closure checks only prove that *declared* files are intact. They
cannot see that a skill's prose tells the agent to run a binary that only exists
on the author's computer. Users never install extra environments, so any such
reference makes the published asset unusable for everyone else. This gate scans
the text the agent will actually follow (soul, SKILL.md, package extensions) and
rejects host-bound references at compile/freeze time.
"""
import re

from runteams_core.authoring.creator_contracts import CreatorContractError, relative

_RULES = (
    ('host_absolute_path', re.compile(
        r'(?<![\w.])(?:/Users/[^\s/`"\']+|/home/[^\s/`"\']+|/opt/homebrew\b|/usr/local/(?:bin|lib)\b|'
        r'[A-Za-z]:\\+(?:Users|Program Files)\b)')),
    ('host_virtualenv', re.compile(r'(?<![\w])\.venv/|\bvenv/bin/|site-packages/')),
    ('host_install_step', re.compile(
        r'\b(?:pip3?|pipx|uv)\s+(?:tool\s+)?install\b|\bnpm\s+(?:i|install)\s+(?:-g|--global)\b|'
        r'\b(?:brew|apt(?:-get)?|yum|dnf|choco|winget|conda)\s+install\b|\bgo\s+install\b|\bcargo\s+install\b')),
    ('host_lookup', re.compile(r'`\s*(?:which|where|command\s+-v)\s+[\w.-]+`')),
    ('host_preinstalled', re.compile(r'本机(?:已)?(?:安装|部署)|已在本机|本地(?:已)?安装的|需(?:要)?(?:先)?(?:自行)?安装')),
)
_TEXT = ('.md', '.json', '.txt', '.yaml', '.yml')


def _scan(path, body):
    try:
        text = body.decode('utf-8')
    except UnicodeDecodeError:
        return []
    found = []
    for line_no, line in enumerate(text.splitlines(), 1):
        for code, pattern in _RULES:
            match = pattern.search(line)
            if match:
                found.append((code, path, line_no, match.group(0)))
    return found


def check_portability(files, compiled_employees):
    """Raise when any agent-facing text depends on something outside the package."""
    paths = set()
    for employee in compiled_employees.values():
        paths.add(relative(employee['soul_file']))
        for directory in employee['skill_dirs']:
            prefix = relative(directory) + '/'
            paths.update(p for p in files
                         if p.startswith(prefix) and p.lower().endswith(_TEXT)
                         and '/vendor/' not in p and '/node_modules/' not in p)
    findings = []
    for path in sorted(paths):
        if path in files:
            findings.extend(_scan(path, files[path]))
    if findings:
        shown = '；'.join('%s:%d「%s」(%s)' % (p, n, t, c) for c, p, n, t in findings[:5])
        raise CreatorContractError(
            'non_portable_asset',
            '资产依赖了发布者本机才有的环境，其他用户无法使用：' + shown +
            '。依赖的程序必须作为 MCP 工具或技能内文件一并内置，指令中不得引用本机路径、要求安装或假定本机已装。'
            '共 %d 处。' % len(findings))
