"""The portable marketplace team: verified without any machine, account or runtime state."""
import copy

from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_definition, team_source

SCHEMA = team_source.ASSET_SCHEMA
FIELDS = {'schema', 'team', 'employees', 'avatar', 'avatar_file', 'native_tools', 'workspace_background',
          'configuration', 'program_bundles', 'knowledge'}


def verified_team_asset(value):
    """Return the asset when it is a complete, self-consistent team; raise ContractError otherwise."""
    from runteams_core.automation.automation_template_contract import FIELD
    if not isinstance(value, dict) or value.get('schema') != SCHEMA:
        raise ContractError('市场团队资产无效。')
    unknown = set(value) - FIELDS - {FIELD}
    if unknown:
        raise ContractError('市场团队资产含未知字段：{}'.format('、'.join(sorted(unknown))))
    team, rows = value.get('team'), value.get('employees')
    if not isinstance(team, dict) or not isinstance(rows, list) or len(rows) > 64:
        raise ContractError('市场团队资产无效。')
    from runteams_core.configuration.configuration_schema import current_owner
    from runteams_core.employees.portable_employee import verify as verified_employee
    refs = {}
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'ref', 'asset'} or not isinstance(row['ref'], str):
            raise ContractError('团队员工条目无效。')
        if row['ref'] in refs:
            raise ContractError('团队员工引用重复。')
        asset = row['asset']
        if isinstance(asset, dict) and 'employee' in asset:
            asset = {**asset, 'employee': current_owner(asset['employee'])}
        refs[row['ref']] = verified_employee(asset)
    bound = {m.get('employee_ref') for m in team.get('members') or [] if m.get('employee_ref')}
    if bound - set(refs) or set(refs) - bound:
        raise ContractError('团队成员与随附员工不一致。')
    # The definition must stand on its own once each ref stands for a bundled employee.
    standing = {**copy.deepcopy(team), 'key': 'verify',
                'members': [{**m, **({'employee': {'ref': m['employee_ref']}} if m.get('employee_ref') else {})}
                            for m in team.get('members') or []]}
    for member in standing['members']:
        member.pop('employee_ref', None)
    team_definition.validate(standing)
    if FIELD in value:
        from runteams_core.automation.automation_template_contract import validate_templates
        validate_templates(value[FIELD], 'team')
    if 'knowledge' in value:
        _check_knowledge(value['knowledge'])
    if 'avatar' in value or 'avatar_file' in value:
        from runteams_core.pipelines.pipeline_avatars import image_src
        image_src(value)
    if 'workspace_background' in value:
        from runteams_core.assets import workspace_background
        workspace_background.image_src(value)
    if 'configuration' in value:
        from runteams_core.configuration.asset_onboarding import check_usage_guide
        from runteams_core.configuration.configuration_schema import validate_declaration
        checked_configuration = current_owner(value)['configuration']
        validate_declaration(checked_configuration)
        try:
            check_usage_guide(checked_configuration, {
                row['ref']: current_owner(row['asset']['employee']).get('configuration', {'groups': []})
                for row in rows if row['ref'] in bound})
        except ValueError as error:
            raise ContractError(str(error)) from error
    if 'program_bundles' in value:
        from runteams_core.authoring.compilation.creator_mcp_source import verify_pipeline_programs
        try:
            verify_pipeline_programs(value['program_bundles'])
        except ValueError as error:
            raise ContractError('团队程序附件校验失败：' + str(error)) from error
    return value


MAX_KNOWLEDGE_FILES = 100
MAX_KNOWLEDGE_BYTES = 16 * 1024 * 1024


def _check_knowledge(rows):
    """Reference files the author chose to ship with the team: plain files, each checked against its hash."""
    import base64
    import binascii
    import hashlib
    from runteams_core.assets import knowledge_archive
    from runteams_core.authoring.creator_contracts import CreatorContractError
    if not isinstance(rows, list) or not 0 < len(rows) <= MAX_KNOWLEDGE_FILES:
        raise ContractError('团队随附资料无效。')
    names, total = set(), 0
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'name', 'sha256', 'size', 'data_base64'}:
            raise ContractError('团队随附资料无效。')
        try:
            name = knowledge_archive.file_name(row['name'])
            body = base64.b64decode(row['data_base64'], validate=True)
        except (CreatorContractError, binascii.Error, TypeError):
            raise ContractError('团队随附资料无效。') from None
        if '/' in name or name.casefold() in names or len(body) != row['size'] or hashlib.sha256(body).hexdigest() != row['sha256']:
            raise ContractError('团队随附资料无效。')
        names.add(name.casefold())
        total += len(body)
    if total > MAX_KNOWLEDGE_BYTES:
        raise ContractError('团队随附资料超过 16 MiB。')
