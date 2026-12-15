"""A task may change its brief and declared inputs, never the workflow itself."""
import copy
import json
import re

from runteams_core.agents.language_policy import system_text
from runteams_core.authoring.creator_contracts import canonical, digest
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import pipeline_card_actions as cards
from runteams_core.pipelines.pipeline_result_checks import group_progress
from runteams_core.pipelines.pipeline_task_configuration import validate_values


def continuation_only(reply):
    """A bare request to proceed never opens a brief edit or grants new permissions."""
    if not reply:
        return False
    text = ' '.join(reply.casefold().split()).rstrip('。.!！')
    return bool(re.fullmatch(
        r'(?:(?:没关系|没问题|可以接受|能接受|好的?|可以|行|接受|ok)[，,、 ]*)?'
        r'(?:请)?继续(?:吧|做吧?|执行|处理|工作|推进|往下做)?'
        r"|(?:(?:ok(?:ay)?|that['’]s fine|fine|no problem|yes)[, ]+)?"
        r'(?:please )?(?:continue|proceed|go ahead|keep going)(?:[, ]+please)?', text))


def pending_request(frozen):
    # Also cover work queued before continuation replies were separated from edits.
    reply = frozen.get('pipeline_change_request')
    return reply if reply and not continuation_only(reply) else None


SCHEMA = {'type': 'object', 'minProperties': 1, 'additionalProperties': False, 'properties': {
    'objective': {'type': 'string', 'minLength': 1, 'maxLength': 2000,
                  'description': 'Complete revised brief, only when the objective itself changes.'},
    'parameters': {'type': 'object', 'minProperties': 1,
                   'description': 'Only changed user inputs listed in editable_task. For a target map, '
                                  'send changed totals only. Zero cancels the outstanding portion.'}}}


def review_schema(*, chat=False):
    """The model writes the copy. The host owns the two possible effects."""
    def text(limit):
        return {'type': 'string', 'maxLength': limit, 'pattern': r'\S'}

    def option(effect, *, prompt=False):
        fields = {'label': text(100), 'description': text(300)}
        if prompt:
            fields['response_prompt'] = text(240)
        return {'type': 'object', 'description': effect, 'additionalProperties': False,
                'properties': fields, 'required': list(fields)}

    fields = {'question': text(240), 'apply': option(
        'Explicitly accept the proposed change and continue. Name the actual action and its impact.')}
    if chat:
        fields['cancel'] = option('Leave the task unchanged and do not continue.')
    else:
        fields['revise'] = option(
            'Ask for a different instruction without applying this change. Write a specific response_prompt.',
            prompt=True)
    return {'type': 'object', 'properties': fields, 'required': list(fields), 'additionalProperties': False,
            'description': 'Write the question and every option in the user’s language for this particular task. '
            'Use short action labels and complementary descriptions. Explain what changes and what remains '
            'using verified facts. Avoid internal field names, full brief comparisons and generic labels.'}


def review_copy(review, *, chat=False):
    from jsonschema import Draft202012Validator

    if not Draft202012Validator(review_schema(chat=chat)).is_valid(review):
        raise ContractError('请提供完整的 review，写明本次变更的问题、两个选项及说明。')

    def clean(key):
        option = {field: value.strip() for field, value in review[key].items()}
        if len(option['label'].splitlines()) != 1:
            raise ContractError('选项名称应为单行文字。')
        return option

    apply, other = clean('apply'), clean('cancel' if chat else 'revise')
    if apply['label'].casefold() == other['label'].casefold():
        raise ContractError('确认变更和不应用变更的选项须各不相同。')
    return review['question'].strip(), apply, other


def validate(change):
    from jsonschema import Draft202012Validator
    if (not Draft202012Validator(SCHEMA).is_valid(change) or len(canonical(change)) > 65536
            or 'objective' in change and not change['objective'].strip()):
        raise ContractError('请提供新的任务要求或需要调整的输入。')


def _fields(frozen):
    context = frozen['pipeline_work']
    return [p for p in cards.queued_fields(frozen)
            if p['type'] in ('text', 'textarea', 'number', 'select', 'multiselect', 'checklist', 'checkbox')
            and (not p.get('visible_to') or context['position_key'] in p['visible_to'])]


def _quota_rule(frozen):
    if not frozen.get('pipeline_quota_remaining'):
        return None
    from runteams_core.pipelines import source_pipeline_flow as flow
    context = frozen['pipeline_work']
    position = flow.work._position(context['asset'], context['position_key'])[0]
    unit = flow.declared(frozen['package'], position['skill_key']) or {}
    rule = unit.get('output_schema', {}).get('x-runteams-handoff-checks', {}).get('group_quota')
    if not rule:
        return None
    keys = {rule['groups'], rule['targets']}
    graph = context['asset']['pipeline']
    if graph.get('parameters') and not keys <= {p['key'] for p in _fields(frozen)}:
        return None
    if keys <= frozen['pipeline_input'].get('parameters', {}).keys():
        return rule
    return None


def editable(frozen):
    payload = frozen['pipeline_input']
    params = payload.get('parameters', {})
    fields = _fields(frozen)
    result = {'objective': payload['objective'], 'fields': fields,
              'parameters': {p['key']: params.get(p['key'], p.get('default')) for p in fields}}
    if rule := _quota_rule(frozen):
        result['target_map'] = rule['targets']
        result['parameters'][rule['targets']] = params[rule['targets']]
        result['remaining_by_group'] = frozen['pipeline_quota_remaining']
    return result


def _adjust_targets(rule, params, prior, remaining, patch):
    """Work already verified is a floor on the retained rows, even after a reduction."""
    if not isinstance(patch, dict) or not patch or not prior or group_progress(rule, params, prior) != remaining:
        raise ContractError('请按已保存的进度调整目标。')
    targets = params[rule['targets']]
    changes = []
    for group, desired in sorted(patch.items()):
        if (group not in targets or type(desired) is not int or desired < 0 or desired > targets[group]):
            raise ContractError('只能减少原任务已指定的目标，不能新增分组或扩大范围。')
        original = targets[group]
        # Zero means cancel work still to do. Positive numbers are explicit target
        # revisions. group_progress keeps every prior ID, including over-coverage.
        new = desired or original - remaining.get(group, 0)
        if new == original:
            continue
        changes.append({'key': rule['targets'], 'group': group, 'before': original, 'after': new})
        if new:
            targets[group] = new
        else:
            del targets[group]
    if not targets:
        raise ContractError('还没有已完成的条目，请至少保留一个分组。')
    params[rule['groups']] = [group for group in params[rule['groups']] if group in targets]
    return changes, group_progress(rule, params, prior)


def plan(frozen, change, prior=None):
    """Compute the same validated diff for a preview and for the eventual commit."""
    validate(change)
    payload = copy.deepcopy(frozen['pipeline_input'])
    params = payload.setdefault('parameters', {})
    updates = dict(change.get('parameters', {}))
    delta = []
    update = {'pipeline_input': payload}
    if 'objective' in change and change['objective'].strip() != payload['objective']:
        new = change['objective'].strip()
        delta.append({'before': payload['objective'], 'after': new})
        payload['objective'] = new
    rule = _quota_rule(frozen) if updates else None
    if rule and rule['targets'] in updates:
        changes, remaining = _adjust_targets(rule, params, prior, frozen['pipeline_quota_remaining'],
                                             updates.pop(rule['targets']))
        delta.extend(changes)
        update['pipeline_quota_remaining'] = remaining
    if updates:
        fields = {p['key']:p for p in _fields(frozen)}
        if not updates.keys() <= fields.keys() or rule and rule['groups'] in updates:
            raise ContractError('只能修改本岗位可见的普通用户输入。')
        validate_values([fields[k] for k in updates], updates)
        for key, value in sorted(updates.items()):
            field = fields[key]
            before = params.get(key, field.get('default'))
            if before != value:
                delta.append({'key': key, 'label': field.get('label', key), 'before': before, 'after': value})
                params[key] = copy.deepcopy(value)
    if not delta:
        raise ContractError('当前任务要求没有变化。')
    update['pipeline_change'] = {'visit': frozen['pipeline_visit'], 'diff': delta}
    update['initial_pipeline_input'] = frozen.get('initial_pipeline_input', frozen['pipeline_input'])
    return update


def describe(update, policy):
    def display(value):
        return json.dumps(value, ensure_ascii=False)
    lines = []
    for item in update['pipeline_change']['diff']:
        label = item.get('group') or item.get('label') or system_text('pipeline_change_objective', policy)
        lines.append(f"{label}  {display(item['before'])} → {display(item['after'])}")
    text = '\n'.join(lines)
    if len(text) > 3200:
        raise ContractError('变更内容过长，无法完整展示，请分次调整。')
    return text


def proposal(frozen, change, prior, review):
    update = plan(frozen, change, prior)
    question, apply, revise = review_copy(review)
    label = apply['label']
    result = {'status': 'blocked', 'summary': question, 'output': prior or {},
              'human_request': {'question': question,
                'blocker': {'kind': 'decision', 'user_action': question, 'reason': apply['description']},
                'options': [dict(apply, input_mode='none'), dict(revise, input_mode='text')]}}
    return result, {'change': change, 'label': label, 'base': digest(frozen['pipeline_input']),
                    'diff': update['pipeline_change']['diff']}


def commit(core, connection, row, frozen, change, prior, proposal=None):
    update = plan(frozen, change, prior)
    if proposal and (proposal['base'] != digest(frozen['pipeline_input']) or
                     update['pipeline_change']['diff'] != proposal['diff']):
        raise ContractError('任务要求已有变化，请重新核对。')
    core.repository.event('workflow_run:' + str(row['id']), 'workflow.task_changed',
                          {'position_key': frozen['pipeline_work']['position_key'], **update['pipeline_change']},
                          connection=connection)
    return update
