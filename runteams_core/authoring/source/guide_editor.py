"""Read guide declarations without consumer values and commit a reviewed source revision."""
from runteams_core.authoring.creator_contracts import canonical, strict_json
from runteams_core.authoring.creator_definitions import validate_author
from runteams_core.authoring.source.creator_source_revisions import Revisions
from runteams_core.configuration.asset_onboarding import check_usage_guide
from runteams_core.configuration.employee_configuration import EMPTY


def _declarations(definition):
    return {key: definition[key] for key in ('groups', 'application_requirements') if key in definition}


def describe(files, identity, revision, kind, entry):
    if kind not in ('employee', 'pipeline', 'team') or entry not in strict_json(files.get('project.json'))['entrypoints'].get(kind + 's', []):
        raise ValueError('请重新打开资产。')
    source = strict_json(files.get(entry))
    asset = source['pipeline'] if kind == 'pipeline' else source['team'] if kind == 'team' else source
    definition = source.get('configuration', EMPTY)
    owners = [{'id': '', 'name': asset['name'], **_declarations(definition)}]
    if kind in ('pipeline', 'team'):
        # Application bindings belong to an employee, never to the board.
        owners[0].pop('application_requirements', None)
        for member in source['employees']:
            if kind == 'pipeline':
                names = [p['name'] for p in asset['positions']
                         if p.get('kind') == 'employee' and p['employee_ref'] == member['ref']]
            else:
                names = [m['name'] for m in asset['members'] if m.get('employee_ref') == member['ref']]
            if not names:
                continue
            if 'dependency' in member:
                from runteams_core.pipelines.pipeline_employee_dependencies import describe as resolve
                from runteams_core.pipelines.pipeline_references import reference
                employee = resolve(reference(identity, entry), member, revision)['asset']['employee']
            else:
                employee = strict_json(files.get(member['source']))
            owners.append({'id': member['ref'], 'name': ' / '.join(names),
                           **_declarations(employee.get('configuration', EMPTY))})
    return {'revision': revision, 'kind': kind, 'entry': entry, 'name': asset['name'],
            'description': (source.get('description') or asset.get('description') or '')[:600],
            'owners': owners, 'guide': definition.get('usage_guide'), 'legacy': definition.get('onboarding', [])}


def read(store, identity, kind, entry):
    with Revisions(store, identity).current_snapshot(display_only=True) as (revision, files):
        result = describe(files, identity, revision, kind, entry)
    store.check_scope()
    return result


def apply_guide(files, info, guide):
    """Apply a complete guide to the inspected entry without changing its settings."""
    kind, entry = info['kind'], info['entry']
    source = strict_json(files[entry])
    if guide is None and not (info['guide'] or info['legacy']):
        return
    definition = source.setdefault('configuration', dict(EMPTY))
    definition.pop('onboarding', None)
    if guide is None:
        definition.pop('usage_guide', None)
    else:
        definition['usage_guide'] = guide
    validate_author(kind, source)
    check_usage_guide(definition, {o['id']: o for o in info['owners'][1:]})
    files[entry] = canonical(source) + b'\n'


def save(store, identity, body):
    if not isinstance(body, dict) or set(body) != {'kind', 'entry', 'base_revision', 'operation_key', 'guide'}:
        raise ValueError('引导保存参数无效。')
    revisions = Revisions(store, identity)
    files = revisions.files_at(body['base_revision'])
    kind, entry = body['kind'], body['entry']
    info = describe(files, identity, body['base_revision'], kind, entry)
    if not isinstance(body['guide'], dict):
        raise ValueError('引导保存参数无效。')
    apply_guide(files, info, body['guide'])
    result = revisions.commit(files, body['base_revision'], body['operation_key'])
    store.check_scope()
    return {'revision': result['revision'], 'guide': body['guide']}
