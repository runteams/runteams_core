"""What an asset touches outside itself. Names and icons come from the product catalog."""
import json

from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.resources import root as resource_root

CATALOG = json.loads((resource_root() / 'contracts/asset-interfaces.json').read_text(encoding='utf-8'))
ACCESS = ('read', 'write', 'send')


def checked_needs(rows):
    """Declared needs may name only catalogued services and tools, once each."""
    seen = set()
    for row in rows:
        ref, via = row['ref'], row.get('via')
        service = ref.startswith('service:')
        if (ref not in CATALOG or not ref.startswith(('service:', 'tool:')) or ref in seen
                or ('access' in row) != service or (via is not None and (not service or via not in CATALOG
                or not via.startswith('tool:')))):
            raise ContractError("资产依赖声明无效或重复：" + ref)
        seen.add(ref)
    return rows


def merge_needs(rows):
    """One row per reference. Widest access wins; it is optional only if every use is."""
    result = {}
    for row in rows:
        current = result.get(row['ref'])
        if current is None:
            result[row['ref']] = dict(row)
            continue
        if 'access' in row:
            current['access'] = max(current['access'], row['access'], key=ACCESS.index)
        if not row.get('optional'):
            current.pop('optional', None)
        # An access path that needs no tool makes the service reachable without it.
        if not row.get('via'):
            current.pop('via', None)
    return list(result.values())


def skill_needs(extension, environment=()):
    """Declared rows plus what the skill's other structured fields already say."""
    rows = list(checked_needs(extension.get('needs', [])))
    rows += [{'ref': 'tool:' + name} for name in environment]
    for tool in extension.get('tools', []):
        rows += [{'ref': 'input:secret', 'name': name} for name in tool['credentials']]
    for asset in (extension.get('work') or {}).get('assets', []):
        rows.append({'ref': 'input:' + asset['type'], 'name': asset.get('label') or asset['name'],
                     **({} if asset['required'] else {'optional': True})})
    return rows


def complete_needs(rows, providers=()):
    """Add the tools that declared access paths imply, and the model channels."""
    named = [row for row in rows if 'name' in row]
    merged = merge_needs([row for row in rows if 'name' not in row])
    tools = {}
    for row in merged:
        if via := row.get('via'):
            tools[via] = tools.get(via, True) and bool(row.get('optional'))
    derived = [{'ref': ref, **({'optional': True} if optional else {})} for ref, optional in tools.items()]
    models = [{'ref': 'model:' + name} for name in sorted(providers) if 'model:' + name in CATALOG]
    unique = {(row['ref'], row['name']): row for row in named}
    return merge_needs(merged + derived + models) + list(unique.values())
