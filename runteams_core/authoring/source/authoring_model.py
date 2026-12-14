"""Run an isolated authoring request on the explicitly selected conversation channel."""
import json
import tempfile

from runteams_core.foundation.contracts import ContractError


def ask(payload, *, selection, instructions, owner):
    from runteams_core.agents import codex_threads
    from runteams_core.agents.adapters.adapter_base import EXECUTION_INTERNAL_ANALYSIS
    from runteams_core.agents.models import model_channels
    from runteams_core.agents.runner import run_agent
    from runteams_core.employees.source_employee_runtime import resolve_runtime
    from runteams_core.storage import device_data, product_store

    if (not isinstance(selection, dict) or set(selection) != {'channel_id', 'model', 'effort'}
            or type(selection['channel_id']) is not int or selection['channel_id'] <= 0
            or not isinstance(selection['model'], str) or not selection['model'].strip()
            or not isinstance(selection['effort'], str)):
        raise ContractError('当前对话未选定模型。')
    # An explicit selection makes the resolver reject unavailable models instead of
    # trying the device default or probing a different provider.
    runtime = resolve_runtime({}, selection=selection)
    channel = product_store.get_channel(selection['channel_id'])
    if (not channel or not channel.get('enabled') or channel['id'] != runtime['channel_id']
            or runtime['provider'] != channel['provider']
            or runtime['model'] != selection['model']):
        raise ContractError('当前对话的模型渠道不可用。')
    message = json.dumps(payload, ensure_ascii=False, allow_nan=False)
    with tempfile.TemporaryDirectory(prefix='runteams-authoring-') as folder:
        if channel['provider'] == 'codex':
            return codex_threads.run_turn(
                channel, None, message, instructions, model=runtime['model'], effort=runtime['effort'],
                cwd=folder, extensions_enabled=False, timeout=60, execution_profile=EXECUTION_INTERNAL_ANALYSIS,
                runtime_owner=(owner, device_data.identity()['cache_scope'], str(channel['id'])),
            )['text']
        return run_agent(
            model_channels.adapter_for(channel), instructions + '\n' + message,
            model=runtime['model'], reasoning_effort=runtime['effort'], cwd=folder,
            extra_args=['--tools', '', '--strict-mcp-config'] if channel['provider'] == 'claude-code' else None,
            mode='judge', execution_profile=EXECUTION_INTERNAL_ANALYSIS, timeout_sec=60,
        ).text
