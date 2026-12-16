"""Team reference syntax and scope: which saved source file a team comes from."""
import copy
import re

from runteams_core.authoring.creator_contracts import relative
from runteams_core.foundation.contracts import ContractError
from runteams_core.storage import device_data

REFERENCE = 'runteams.local-team-reference/1'

FIELDS = {'schema', 'source_id', 'team_source'}


def checked_reference(value, scope=None):
    scope = device_data.identity() if scope is None else scope
    from runteams_core.foundation.identity.work_identity import checked_source_scope
    if not isinstance(value, dict):
        raise ContractError('团队源码引用无效。')
    try:
        owner_fields = checked_source_scope(value, scope)
    except PermissionError:
        raise PermissionError('团队不属于当前资料库、账户或部署。') from None
    if set(value) != FIELDS | owner_fields or value.get('schema') != REFERENCE:
        raise ContractError('团队源码引用无效。')
    if not isinstance(value['source_id'], str) or not re.fullmatch('[a-f0-9]{64}', value['source_id']):
        raise ContractError('团队源码身份无效。')
    relative(value['team_source'])
    return copy.deepcopy(value)


KNOWLEDGE_OWNER = 'runteams.team-knowledge-owner/1'


def knowledge_owner(team_key):
    """Personal knowledge belongs to the team, not to one saved revision of its source."""
    return {'schema': KNOWLEDGE_OWNER, 'team': team_key}


def reference(source_id, team_source, *, scope=None):
    scope = device_data.identity() if scope is None else scope
    from runteams_core.foundation.identity.work_identity import source_scope
    return checked_reference({'schema': REFERENCE, 'source_id': source_id, 'team_source': team_source,
                              **source_scope(scope)}, scope)
