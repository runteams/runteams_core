"""Canonical naming normalization and semantic title resolution for tasks, reports, and runs."""
from datetime import datetime, timezone
import json
import re
from zoneinfo import ZoneInfo


GENERIC_REPORT_TITLES = frozenset({
    '阶段汇报', '工作汇报', '执行汇报', '任务报告', '任务汇报', '过程记录', '汇报', '报告',
    'stage report', 'work report', 'execution report', 'task report', 'process record', 'report',
})

_OWNER_SUFFIXES = ('智能体团队', '流水线', '团队', '专家', '助手', '专员', '员', ' pipeline', ' team', ' agent')
_PREFIX_DELIMITERS = r'\s*(?:\||｜|·|—|–|-|:|：|/)\s*'
_COMPOUND_DELIMITER = re.compile(r'\s*(?P<pipe>\||｜)\s*|\s*(?:—|–)\s*|\s+-\s+|：\s*|:\s+')
_CJK_WORD = re.compile(r'^[\u4e00-\u9fff]{2,}$')
_BOILERPLATE_TAILS = (
    '结构化采集报告', '采集报告', '巡检报告', '调研报告', '分析报告', '审计报告', '工作汇报', '阶段汇报', '任务报告',
    '高热条目', '热门条目', '一手条目', '数据采集', '内容采集', '信息采集', '批量采集', '批量抓取', '批量检索',
    '去重清洗', '正文提取', '通道规划', '全网数据', '多平台', '结构化',
    '任务', '工单', '项目', '专项', '工作', '执行', '处理', '报告', '汇报', '速览', '汇总', '清单', '档案',
    '归档', '清洗', '去重', '采集', '抓取', '检索', '深挖', '提取', '巡检', '监控', '监测', '审计', '核验',
    '复核', '分析', '调研', '选品', '条目', '数据', '内容', '信息', '热门', '高热', '一手', '全网', '批量',
    '自动', '定时',
    'task', 'work', 'job', 'run', 'report', 'summary', 'brief', 'collection', 'scraping', 'crawl',
    'audit', 'review', 'pipeline', 'items', 'entries', 'trending', 'hot', 'structured', 'batch',
)
_TRAILING_CONNECTORS = ' \t与和及并&/的-_'
_HISTORICAL_SPLIT = re.compile(r'[。！？；;\n]|[.!?](?:\s|$)')


def _owner_variants(names):
    variants = []
    seen = set()
    for raw in names:
        text = ' '.join(str(raw or '').split()).strip()
        if not text:
            continue
        candidates = [text]
        lowered = text.lower()
        for suffix in _OWNER_SUFFIXES:
            if lowered.endswith(suffix) and len(text) - len(suffix) >= 3:
                candidates.append(text[:len(text) - len(suffix)].strip())
        for item in candidates:
            key = item.lower()
            if item and key not in seen:
                seen.add(key)
                variants.append(item)
    variants.sort(key=len, reverse=True)
    return variants


def _owner_action_tails(variants):
    tails = []
    seen = set()
    for variant in variants:
        for part in re.split(r'[与和及并/、\s]+', variant):
            if not _CJK_WORD.match(part):
                continue
            candidates = [part]
            for width in (4, 3, 2):
                if len(part) > width:
                    candidates.append(part[-width:])
            for item in candidates:
                if item not in seen:
                    seen.add(item)
                    tails.append(item)
    return tails


def _strip_boilerplate_tail(text, extra_tails=()):
    tails = sorted({*_BOILERPLATE_TAILS, *extra_tails}, key=len, reverse=True)
    current = text.strip()
    changed = False
    while current:
        matched = False
        lowered = current.lower()
        for tail in tails:
            tail_low = tail.lower()
            if not lowered.endswith(tail_low):
                continue
            cut = len(current) - len(tail)
            if tail.isascii() and cut > 0 and current[cut - 1].isalnum():
                continue
            current = current[:cut].rstrip(_TRAILING_CONNECTORS).strip()
            changed = True
            matched = True
            break
        if not matched:
            break
    return current, changed


def _normalize_compound_prefix(text, variants, shared_prefixes=(), depth=0):
    if depth > 2:
        return text
    match = _COMPOUND_DELIMITER.search(text)
    if not match:
        return text
    left = text[:match.start()].strip()
    right = text[match.end():].strip()
    if not (1 <= len(left) <= 32 and len(right) >= 3):
        return text
    is_pipe = bool(match.group('pipe'))
    shared = {str(item).strip().lower() for item in shared_prefixes if str(item or '').strip()}
    is_shared = left.lower() in shared
    topic, stripped = _strip_boilerplate_tail(left, _owner_action_tails(variants))
    if not (is_pipe or is_shared or stripped):
        return text
    right = _normalize_compound_prefix(right, variants, shared_prefixes, depth + 1)
    if not topic or topic.lower() in right.lower():
        return right
    if len(topic) <= 24:
        return f'{right} · {topic}'
    return text


def clean_agent_title(title, *owner_names, shared_prefixes=(), max_length=200):
    """Strip redundant leading asset, position, parent-task, or compound boilerplate prefixes."""
    text = ' '.join(str(title or '').split()).strip()
    if not text:
        return ''
    variants = _owner_variants(owner_names)
    if variants:
        pattern = re.compile(
            r'^(?:' + '|'.join(re.escape(item) for item in variants) + r')' + _PREFIX_DELIMITERS,
            re.IGNORECASE,
        )
        for _ in range(4):
            match = pattern.match(text)
            if not match:
                break
            rest = text[match.end():].strip()
            if len(rest) < 3:
                break
            text = rest
    text = _normalize_compound_prefix(text, variants, shared_prefixes)
    return text[:max_length]


def distinct_report_title(candidate, position_names=(), task_title='', pipeline_name=''):
    """Return a deliverable report title when specific, or '' for generic stage placeholders."""
    cleaned = clean_agent_title(candidate, pipeline_name, *position_names, task_title, max_length=200)
    if not cleaned or cleaned.lower() in GENERIC_REPORT_TITLES:
        return ''
    for position in position_names:
        pos = ' '.join(str(position or '').split()).strip()
        if not pos:
            continue
        if cleaned.lower() == pos.lower() or any(
            cleaned.lower() == (pos + suffix).lower()
            for suffix in ('汇报', '报告', '记录', ' report', ' summary', ' notes')
        ):
            return ''
    return cleaned


def execution_outcome_title(output, *, position_names=(), task_title='', pipeline_name='', state='completed'):
    """Extract a concise run-level outcome or blocker title distinct from bare role placeholders."""
    if not isinstance(output, dict):
        return ''
    explicit = distinct_report_title(
        output.get('title'),
        position_names=position_names,
        task_title=task_title,
        pipeline_name=pipeline_name,
    )
    if explicit:
        return explicit[:80]
    if output.get('schema') != 'runteams.work-result/v1':
        return ''
    blocked = state in ('blocked', 'needs_human', 'failed')
    candidates = (output.get('issues') or []) if blocked else (
        [output.get('summary'), *(output.get('work_done') or [])] if state == 'completed' else []
    )
    clause_split = re.compile(r'[，：:]' if blocked else r'[：:]')
    for value in candidates:
        if not isinstance(value, str) or not value.strip():
            continue
        sentence = _HISTORICAL_SPLIT.split(value.strip(), 1)[0]
        phrase = clause_split.split(sentence, 1)[0].strip()
        phrase = clean_agent_title(phrase, pipeline_name, *position_names, task_title, max_length=80)
        if 8 <= len(phrase) <= 48 and not re.search(r'[<>`\[\]]|://', phrase):
            return phrase
    return ''


def scheduled_run_title(plan_name, scheduled_for, *, schedule_kind='daily', schedule_config=None):
    """Prefix recurring automation admissions with a compact local batch timestamp."""
    base = ' '.join(str(plan_name or '').split()).strip()
    if not base:
        return ''
    config = schedule_config
    if isinstance(config, str):
        try:
            config = json.loads(config)
        except ValueError:
            config = {}
    tz_name = (config or {}).get('timezone') if isinstance(config, dict) else None
    tz = None
    if isinstance(tz_name, str) and tz_name.strip():
        try:
            tz = ZoneInfo(tz_name.strip())
        except (KeyError, ValueError):
            tz = None
    instant = None
    raw_time = str(scheduled_for or '').strip()
    if raw_time and not raw_time.startswith('manual:'):
        try:
            parsed = datetime.fromisoformat(raw_time.replace('Z', '+00:00'))
            instant = parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            instant = None
    if instant is None:
        instant = datetime.now(timezone.utc)
    localized = instant.astimezone(tz) if tz is not None else instant.astimezone()
    include_clock = str(schedule_kind or '').lower() == 'interval' or raw_time.startswith('manual:')
    stamp = localized.strftime('%m-%d %H:%M' if include_clock else '%m-%d')
    date_prefix = localized.strftime('%m-%d')
    if date_prefix in base:
        return base[:200]
    return f'{stamp} · {base}'[:200]
