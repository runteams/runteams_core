"""Publication portability gate: an asset must not rely on the author's machine.

The byte/hash closure checks only prove that *declared* files are intact. They
cannot see that a skill's prose tells the agent to run a binary that only exists
on the author's computer, or that a bundled Python archive carries host-specific
compiled extensions or omits a platform-conditional dependency (e.g. a Windows
module omitted when bundling from macOS). This gate scans agent-facing text and
bundled Python payloads, and rejects host-bound assets when a release is built or
accepted for publication. Reading an already signed release never runs it:
installed assets stay readable.
"""
import ast
import io
import re
import sys
import zipfile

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
_NATIVE_BINARY = ('.so', '.pyd', '.dylib', '.dll', '.exe')
_IMPORT_ERRORS = frozenset(('ImportError', 'ModuleNotFoundError', 'Exception', 'BaseException'))
_STDLIB = getattr(sys, 'stdlib_module_names', frozenset())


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


def _catches_import(handlers):
    for handler in handlers:
        if handler.type is None:
            return True
        if isinstance(handler.type, ast.Name) and handler.type.id in _IMPORT_ERRORS:
            return True
        if isinstance(handler.type, ast.Tuple) and any(
                isinstance(elt, ast.Name) and elt.id in _IMPORT_ERRORS for elt in handler.type.elts):
            return True
    return False


def _scan_python_platform_imports(label, source_bytes, provided):
    """Flag unguarded imports inside sys.platform / os.name branches."""
    if not _STDLIB:
        return []
    try:
        tree = ast.parse(source_bytes.decode('utf-8'))
    except (UnicodeDecodeError, SyntaxError, ValueError):
        return []
    findings = []

    def walk(node, in_try=False, in_platform=False, in_tc=False):
        if isinstance(node, ast.Try):
            catches = _catches_import(node.handlers)
            for stmt in node.body:
                walk(stmt, in_try or catches, in_platform, in_tc)
            for handler in node.handlers:
                for stmt in handler.body:
                    walk(stmt, in_try, in_platform, in_tc)
            for stmt in node.orelse + node.finalbody:
                walk(stmt, in_try, in_platform, in_tc)
            return
        if isinstance(node, ast.If):
            test = ast.unparse(node.test) if hasattr(ast, 'unparse') else ''
            tc = in_tc or 'TYPE_CHECKING' in test
            plat = in_platform or 'sys.platform' in test or 'os.name' in test
            for stmt in node.body:
                walk(stmt, in_try, plat, tc)
            for stmt in node.orelse:
                walk(stmt, in_try, plat, in_tc)
            return
        if in_platform and not in_try and not in_tc:
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split('.')[0]
                    if top not in _STDLIB and top not in provided:
                        findings.append(('missing_platform_dependency', label, node.lineno, top))
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                top = node.module.split('.')[0]
                if top not in _STDLIB and top not in provided:
                    findings.append(('missing_platform_dependency', label, node.lineno, top))
        for child in ast.iter_child_nodes(node):
            walk(child, in_try, in_platform, in_tc)

    walk(tree)
    return findings


def _is_test_module(name):
    lower = '/' + name.lower()
    return '/tests/' in lower or lower.endswith('_test.py') or '/test_' in lower


def _scan_skill_python(files, prefix):
    """Verify bundled Python scripts and zip archives are cross-platform pure Python."""
    findings = []
    skill_files = sorted(p for p in files
                         if p.startswith(prefix) and '/vendor/' not in p and '/node_modules/' not in p)
    provided = set()
    py_sources = []

    for path in skill_files:
        lower = path.lower()
        if lower.endswith(_NATIVE_BINARY):
            findings.append(('platform_native_binary', path, 0, path.rsplit('/', 1)[-1]))
            continue
        if lower.endswith('.py'):
            rel = path[len(prefix):]
            parts = rel.split('/')
            provided.add(parts[-1][:-3] if len(parts) == 1 else parts[0])
            if not _is_test_module(rel):
                py_sources.append((path, files[path]))
        elif lower.endswith('.zip'):
            try:
                with zipfile.ZipFile(io.BytesIO(files[path])) as archive:
                    for name in sorted(archive.namelist()):
                        if name.endswith('/'):
                            continue
                        nlow = name.lower()
                        if nlow.endswith(_NATIVE_BINARY):
                            findings.append(('platform_native_binary', f'{path}:{name}', 0, name.rsplit('/', 1)[-1]))
                            continue
                        parts = name.split('/')
                        if len(parts) == 1 and nlow.endswith('.py'):
                            provided.add(name[:-3])
                        elif len(parts) > 1:
                            provided.add(parts[0])
                        if nlow.endswith('.py') and not _is_test_module(name):
                            py_sources.append((f'{path}:{name}', archive.read(name)))
            except zipfile.BadZipFile:
                continue

    for label, body in py_sources:
        findings.extend(_scan_python_platform_imports(label, body, provided))
    return findings


def check_portability(files, compiled_employees):
    """Raise when any agent-facing text or bundled Python payload is host-bound."""
    paths = set()
    prefixes = set()
    for employee in compiled_employees.values():
        paths.add(relative(employee['soul_file']))
        for directory in employee['skill_dirs']:
            prefix = relative(directory) + '/'
            prefixes.add(prefix)
            paths.update(p for p in files
                         if p.startswith(prefix) and p.lower().endswith(_TEXT)
                         and '/vendor/' not in p and '/node_modules/' not in p)
    findings = []
    for path in sorted(paths):
        if path in files:
            findings.extend(_scan(path, files[path]))
    for prefix in sorted(prefixes):
        findings.extend(_scan_skill_python(files, prefix))
    if findings:
        shown = '；'.join(
            ('%s:%d「%s」(%s)' % (p, n, t, c) if n else '%s「%s」(%s)' % (p, t, c))
            for c, p, n, t in findings[:5])
        raise CreatorContractError(
            'non_portable_asset',
            '资产包含不可跨平台或依赖本机环境的内容，其他用户无法使用：' + shown +
            '。依赖必须以纯跨平台方式随包完整内置，不得包含平台原生二进制扩展、缺失跨平台条件依赖，或在指令中引用本机路径/要求安装。'
            '共 %d 处。' % len(findings))
