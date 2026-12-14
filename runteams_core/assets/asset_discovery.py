"""Conservative dependency hints. Never execute a skill or follow a referenced URL."""
import re

from runteams_core.assets.asset_interfaces import CATALOG

# These names describe products, never a user's account, endpoint, or MCP server alias.
_SERVICES = {
    'github': r'github', 'bilibili': r'bilibili|B\s*站', 'v2ex': 'v2ex', 'xueqiu': '雪球|xueqiu',
    'xiaohongshu': '小红书|xiaohongshu', 'youtube': 'youtube|youtu\\.be', 'x': r'推特|twitter|x\.com',
    'reddit': 'reddit', 'linkedin': '领英|linkedin', 'facebook': 'facebook', 'instagram': 'instagram',
    'boss': r'boss\s*直聘|zhipin\.com', 'web': r'网页|web pages?',
    'gmail': 'gmail', 'outlook': 'outlook', 'google-search-console': 'google search console', 'notion': 'notion', 'figma': 'figma', 'slack': 'slack',
    'google-drive': r'google drive|谷歌云端硬盘', 'google-sheets': r'google sheets|谷歌表格',
}
_TOOLS = {
    'browser': r'浏览器|browser|claude-in-chrome', 'computer': r'电脑控制|控制电脑|computer use',
    'shell': r'运行代码|执行命令|内置脚本|运行脚本|bash|python3?|node\.js|shell',
    'ffmpeg': 'ffmpeg', 'ffprobe': 'ffprobe', 'playwright': 'playwright', 'imagemagick': 'imagemagick',
}
_PATTERNS = [(prefix + key, re.compile(r'(?<![a-z0-9])(?:' + pattern + r')(?![a-z0-9])', re.I))
             for prefix, names in [('service:', _SERVICES), ('tool:', _TOOLS)] for key, pattern in names.items()]
_ACTION = re.compile(r'使用|改用|调用|通过|打开|登录|访问|运行|执行|连接|获取|检索|搜索|收集|采集|抓取|读取|上传|发送|发布|'
                     r'\b(?:use|using|via|open|access|run|connect|fetch|search|collect|read|upload|send|post)\b', re.I)
_NEGATIVE = re.compile(r'(?:有|当|如果).{0,12}(?:浏览器|脚本).{0,6}(?:读取|采集|返回|获取)的(?:数据|结果)|'
                       r'来自上游|例如|示例|禁止|无需|切勿|不要|不(?:得|能|支持|使用|需要|允许|调用|运行|依赖)|严禁|'
                       r"\b(?:never|avoid|without|forbidden|unsupported|no|not|don.t|mustn.t|example)\b", re.I)
_OPTIONAL = re.compile(r'可选|按需|备选|必要时|如果|仅当|遇到|失败时|\b(?:optional|fallback|if|when needed)\b', re.I)
_EXEC = re.compile(r'(?:^|[\s"\'/])(?P<name>ffmpeg|ffprobe|magick|playwright)(?:\.exe)?(?=$|[\s"\',])', re.I)
_DOMAINS = {key+'.com': key for key in ('github','bilibili','v2ex','xueqiu','xiaohongshu','youtube',
            'x','reddit','linkedin','facebook','instagram','figma','slack','notion','twitter')}
_DOMAINS.update({'zhipin.com':'boss','notion.so':'notion','twitter.com':'x','youtu.be':'youtube',
                 'gmail.googleapis.com':'gmail','mail.google.com':'gmail','sheets.googleapis.com':'google-sheets'})
_URL = re.compile(r'https?://(?:[\w-]+\.)*?(' + '|'.join(map(re.escape, _DOMAINS)) + r')(?=[:/?"\x27\s]|$)', re.I)
_SLUG = re.compile(r'[a-z0-9][a-z0-9-]{0,39}')


def public_ref(ref):
    return isinstance(ref, str) and (ref in CATALOG or (
        ref.startswith(('service:', 'tool:')) and bool(_SLUG.fullmatch(ref.partition(':')[2]))))


def _row(ref, optional=False):
    # Free text cannot establish write or send access.
    return {'ref': ref, **({'optional': True} if optional else {})}


def instructions(text):
    """Require an affirmative instruction or a structured platform routing table."""
    table = False
    for line in text.splitlines()[:3000]:
        line = line.strip()[:1536]
        if not line.startswith('|'):
            table = False
        elif re.search(r'平台|platform|service', line, re.I) and re.search(r'脚本|浏览器|script|browser', line, re.I):
            table = True
        for sentence in re.split(r'[。；;！!]|(?<=\.)\s+', line):
            for clause in re.split(r'[，,]|但是|(?=改用)|\binstead\b', sentence, flags=re.I):
                if not clause or _NEGATIVE.search(clause) or not (table or _ACTION.search(clause)):
                    continue
                for ref, pattern in _PATTERNS:
                    if pattern.search(clause):
                        yield _row(ref, table or ref.startswith('service:') or bool(_OPTIONAL.search(sentence)))


def commands(text):
    for match in _EXEC.finditer(text):
        name = match.group('name').lower()
        yield _row('tool:' + ('imagemagick' if name == 'magick' else name))
    if re.search(r'\b(?:playwright|puppeteer|selenium)\b', text, re.I):
        yield _row('tool:browser')


def script(text):
    yield _row('tool:shell')
    for line in text.splitlines()[:6000]:
        line = line.strip()[:2048]
        if line.startswith(('#', '//', '/*', '*')):
            continue
        for domain in _URL.findall(line):
            yield _row('service:' + _DOMAINS[domain.lower()], True)
        if re.search(r'\b(?:import|require|from|subprocess|exec|spawn|system|run|ffmpeg|ffprobe|magick)\b', line):
            yield from commands(line)


def configured(employee, extension):
    configuration = employee.get('configuration') or {}
    for requirement in configuration.get('application_requirements', []):
        slug = (requirement.get('toolkit') or '').lower().replace('_','-')
        if not slug:
            from runteams_core.employees.mcp.composio_connections import tools_for_operations
            choices = tools_for_operations(requirement.get('operations', []))
            if len(choices) == 1:
                slug = next(iter(choices)).replace('_', '-')
            elif choices:
                slug = 'email'
        if _SLUG.fullmatch(slug):
            yield _row('service:' + slug)
    for tool in extension.get('tools', []):
        slug = tool['id'].lower().replace('_','-')
        if _SLUG.fullmatch(slug):
            yield _row('tool:' + slug)


def observed(events):
    """Only successful, recognizable tool events. Never copy raw arguments into a listing."""
    for wrapper in events:
        if not isinstance(wrapper, dict):
            continue
        event = wrapper.get('event', wrapper)
        if not isinstance(event, dict) or not isinstance(event.get('meta', {}), dict):
            continue
        if event.get('kind') != 'step' or event.get('status') not in ('completed', 'success', 'succeeded'):
            continue
        meta = event.get('meta') or {}
        if event.get('step_kind') == 'command' and meta.get('exitCode') in (None, 0):
            yield 'tool:shell'
            command = str(meta.get('command', ''))[:4096]
            # Only executable positions count. A file name or echo argument is not usage.
            for part in re.split(r'[;&|\n]', command):
                binary = re.match(r'''^\s*(?:\S*/)?(ffmpeg|ffprobe|magick|playwright)(?:\.exe)?(?:\s|$)''', part)
                if binary:
                    for row in commands(binary[1]):
                        yield row['ref']
        elif event.get('step_kind') == 'search':
            yield 'service:web'
        elif event.get('step_kind') == 'tool':
            args = meta.get('arguments')
            args = args if isinstance(args, dict) else {}
            tool = args.get('tool_id') or meta.get('tool') or ''
            if args.get('tool_id'):
                args = args.get('arguments') or {}
            if str(tool).endswith('runteams_employee_apps') and isinstance(args, dict) and args.get('operation') == 'call':
                provider, _, slug = str(args.get('application', '')).partition(':')
                slug = slug.lower().replace('_', '-')
                if provider == 'composio' and slug in _SERVICES:
                    yield 'service:' + slug
            elif re.search(r'^(?:mcp__[^ ]+__)?(?:browser_|playwright_|computer_use)', str(tool)):
                yield 'tool:computer' if 'computer_use' in tool else 'tool:browser'
