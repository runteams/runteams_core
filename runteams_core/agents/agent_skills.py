from runteams_core.foundation.resources import root as resource_root
"""Standard Agent Skills for platform workflows, loaded through native file tools.

The initial model context includes the catalog and any shared reply defaults.
Full instructions and resources remain ordinary portable SKILL.md directories.
Native CLI skills keep their own discovery, configuration and permissions.
"""
import hashlib
import json
from pathlib import Path

from runteams_core.assets.skills.skill_metadata import frontmatter as _frontmatter


ROOT = resource_root() / 'agent_skills'
CHAT_SKILLS = ('runteams-employee-authoring', 'runteams-pipeline-design',
               'runteams-task-dispatch', 'runteams-automation-management',
               'runteams-document-work', 'runteams-work-report', 'runteams-work-item-triage',
               'runteams-work-execution', 'runteams-reply-content')
EMPLOYEE_SKILLS = ('runteams-work-execution', 'runteams-task-dispatch',
                   'runteams-document-work', 'runteams-work-report', 'runteams-automation-management',
                   'runteams-work-item-triage', 'runteams-reply-content')

REPLY_GUIDANCE = (
    'When the user needs to scan, compare, sort, filter, or choose follow-ups from multiple records with shared '
    'fields, include a native interactive view in the first final response by default. Choose the component '
    'without asking the user to name it: Table for record comparisons and follow-up, Messages for reading '
    'content in conversation order, and Chart for verified comparable values. State the conclusion in prose '
    'and put individual evidence in the view. Use brief prose for a single fact, an empty or failed result, '
    'or a request for plain text. Read runteams-reply-content and its references/protocol.md before using '
    'a view. Emit a valid runteams-view v2 fence. Check every field and value, preserve missing values, '
    'and distinguish inferences and recommendations from source facts.'
)

# Skill files are optional reading, so the standard every saved deliverable must meet travels here.
WRITING_STANDARD = (
    'This applies to every report or document you save. Task and role instructions add specifics.\n'
    '- Write for the person who will use it, not about the work you did. Open with the answer: what you found '
    'or made, and what it means for them.\n'
    '- Keep only what changes their understanding or next action. Cut restatements of the request, process '
    'narration, self-assessment, generic advice, and anything already said.\n'
    '- Be specific: real names, figures, dates and examples from sources you checked, with judgment marked as '
    'judgment. A sentence that would fit any subject is filler. When the material cannot support a conclusion, '
    'say what is missing instead of padding.\n'
    '- The title states the finding or names the deliverable, not the work status or the wording of the task.\n'
    '- Let the content choose the form: paragraphs for reasoning, lists for parallel points or steps, a table '
    'to compare several records on a few shared fields, a chart for a real numeric comparison. Use headings '
    'only where a reader would scan for them, and do not hide content in collapsed sections.\n'
    '- Show what the reader needs rather than raw records: choose the table columns, name links by what they '
    'open, and keep audit detail in the internal handoff notes.\n'
    '- Before saving, reread it as that person. Revise until they could act on it without asking you anything '
    'and every section earns its place.'
)


def catalog(names, *, root=None):
    skill_root = ROOT if root is None else Path(root)
    result = []
    for name in names:
        if not isinstance(name, str) or '/' in name or '\\' in name or name.startswith('.'):
            raise ValueError('平台技能名称无效')
        path = skill_root / name / 'SKILL.md'
        metadata = _frontmatter(path.read_text(encoding='utf-8'))
        if metadata['name'] != name:
            raise ValueError('平台技能目录与标准名称不一致')
        result.append({'name': name, 'description': metadata['description'],
                       'location': str(path.resolve())})
    return result


def revision(names=CHAT_SKILLS, *, root=None):
    """Invalidate resumed native contexts when loaded workflow bytes change."""
    digest = hashlib.sha256()
    from runteams_core.agents.agent_guidance import BASE_AGENT_INSTRUCTION
    digest.update(BASE_AGENT_INSTRUCTION.encode('utf-8'))
    if 'runteams-reply-content' in names:
        digest.update(REPLY_GUIDANCE.encode('utf-8'))
    if 'runteams-work-report' in names:
        digest.update(WRITING_STANDARD.encode('utf-8'))
    skill_root = ROOT if root is None else Path(root)
    for item in catalog(names, root=skill_root):
        directory = Path(item['location']).parent
        for path in sorted(directory.rglob('*')):
            if path.is_file():
                digest.update(str(path.relative_to(skill_root.resolve())).encode())
                digest.update(b'\0' + path.read_bytes() + b'\0')
    return digest.hexdigest()


def instructions(names=CHAT_SKILLS, *, required=None, root=None):
    skills = catalog(names, root=root)
    if required and required not in {item['name'] for item in skills}:
        raise ValueError('本轮必需的技能未提供')
    handoff = (
        '\n\n# Work handoff\nFor bound employee work with the report tool available, save a standalone '
        'deliverable using the current work’s runteams_work_report when the user needs a checklist, report, '
        'plan, or material someone else can use. Existing Markdown may be registered from the work directory’s '
        'output/ folder. Use the task card to deliver the current position’s result, available files, and statuses '
        'that affect their use. Put required process evidence in the structured handoff or an '
        '## Internal handoff notes section at the end of the same Markdown document. Refer to existing results '
        'through their original entry points. Use successful tool receipts for document links. Recover from '
        'fixable save failures and explain what remains. A team position submits through its result contract '
        'and hands the user back to the original task document. Respect the original agreement for brief '
        'answers, discussion, specific formats, or no-save requests.'
        '\n\n# Writing standard\n' + WRITING_STANDARD
        if 'runteams-work-report' in names else ''
    )
    return ('# RunTeams skills\n'
            'Choose relevant skills for the current work. Read location with native file tools, then read '
            'package-relative references as needed. Resolve paths from the directory containing SKILL.md. '
            'Read only the skills you need. Explicit user requests take precedence over general skill advice. '
            'Skill descriptions do not grant account access, permission for external actions, or access to '
            'platform data. Public Skills, plugins, MCP servers, and native tools enabled in the official CLI '
            'remain available for relevant work.\n'
            + (('Required skill for this turn: ' + required + '.\n') if required else '')
            + json.dumps(skills, ensure_ascii=False) + handoff
            + ('\n\n# Reply presentation\n' + REPLY_GUIDANCE
               if any(item['name'] == 'runteams-reply-content' for item in skills) else ''))
