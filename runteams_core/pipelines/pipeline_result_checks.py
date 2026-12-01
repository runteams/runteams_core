"""Opt-in semantic checks over actual typed stage inputs and submitted output."""
from runteams_core.foundation.contracts import ContractError


def _coverage(rule, inputs, output):
    if (not isinstance(rule, dict) or set(rule) - {'scope', 'result', 'when', 'all_tested'}
            or any(not isinstance(rule.get(k), str) for k in ('scope', 'result'))
            or 'when' in rule and not isinstance(rule['when'], str)
            or 'all_tested' in rule and not isinstance(rule['all_tested'], str)):
        raise ContractError('逐项覆盖校验声明无效。')
    if 'when' in rule and output.get('route') != rule['when']:
        return
    scope, observed = inputs.get(rule['scope']), output.get(rule['result'])
    if not isinstance(scope, dict) or not scope or not isinstance(observed, dict) or observed.keys() != scope.keys():
        raise ContractError('逐项结果与已固定的工作清单不一致。请按原编号补齐遗漏并核对额外项。')
    if 'all_tested' in rule:
        work = inputs.get(rule['all_tested'])
        if (not isinstance(work, dict) or work.keys() != scope.keys()
                or any(not isinstance(row, dict) or row.get('status') != 'tested' for row in work.values())):
            raise ContractError('清单仍有未实测项目，不能通过覆盖复核。')


def _recheck(rule, inputs, output, previous):
    fields = {'when', 'scope', 'observations', 'items'}
    if not isinstance(rule, dict) or set(rule) != fields or any(not isinstance(rule[k], str) for k in fields):
        raise ContractError('定向补测校验声明无效。')
    if output.get('route') != rule['when']:
        return
    scope, observations, items = inputs.get(rule['scope']), inputs.get(rule['observations']), output.get(rule['items'])
    if (not isinstance(scope, dict) or not isinstance(observations, dict) or not isinstance(items, dict)
            or not items or not items.keys() <= scope.keys() or not items.keys() <= observations.keys()
            or any(not isinstance(observations[key], dict) or not isinstance(observations[key].get('status'), str) for key in items)):
        raise ContractError('补测必须指定已在清单内的具体编号。')
    repeated = set()
    for previous_inputs, previous_output in previous:
        if previous_output.get('route') != rule['when']:
            continue
        previous_items = previous_output.get(rule['items'])
        previous_scope = previous_inputs.get(rule['scope'])
        previous_observations = previous_inputs.get(rule['observations'])
        if not all(isinstance(value, dict) for value in (previous_items, previous_scope, previous_observations)):
            continue
        for identifier in items.keys() & previous_items.keys():
            earlier = previous_observations.get(identifier)
            if (isinstance(earlier, dict) and previous_scope.get(identifier) == scope[identifier]
                    and earlier.get('status') == observations[identifier]['status']):
                repeated.add(identifier)
    if repeated:
        identifiers = '、'.join(sorted(repeated)[:12])
        raise ContractError(f'补测编号 {identifiers} 已按同一清单和证据状态退回过。请交付实际覆盖和限制，只退回仍可推进的编号。')


def check(rules, inputs, output, *, previous=()):
    if not isinstance(rules, dict) or set(rules) - {'route', 'coverage', 'counts', 'recheck'}:
        raise ContractError('岗位交接校验声明无效。')

    route = rules.get('route')
    if route is not None:
        if (not isinstance(route, dict) or set(route) != {'parameter', 'values'}
                or not isinstance(route['parameter'], str) or not isinstance(route['values'], dict)):
            raise ContractError('岗位流向校验声明无效。')
        value = inputs.get(route['parameter'])
        if not isinstance(value, str) or value not in route['values'] or output.get('route') != route['values'][value]:
            raise ContractError('提交的岗位流向与工单用途不符。')

    coverage = rules.get('coverage')
    if coverage is not None:
        if isinstance(coverage, list):
            if not coverage:
                raise ContractError('逐项覆盖校验声明无效。')
            for rule in coverage:
                _coverage(rule, inputs, output)
        else:
            _coverage(coverage, inputs, output)

    recheck = rules.get('recheck')
    if recheck is not None:
        _recheck(recheck, inputs, output, previous)

    counts = rules.get('counts')
    if counts is not None:
        if not isinstance(counts, list) or not all(isinstance(value, str) for value in counts):
            raise ContractError('岗位验收数量校验声明无效。')
        if output.get('route') == 'passed':
            for key in counts:
                tally = output.get(key)
                if (not isinstance(tally, dict) or not isinstance(tally.get('total'), int)
                        or tally.get('passed') != tally['total']
                        or 'screenshots' in tally and tally['screenshots'] != tally['total']):
                    raise ContractError('验收总数、通过数及适用的实拍截图数必须一致。')
