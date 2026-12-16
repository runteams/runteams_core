"""The product authoring entry: SDK source, never a parallel employee definition.

New drafts and fully submitted projects share LocalSources/Revisions with imports.
Existing definitions are historical data, not permission to invent SDK provenance.
"""
import json
import uuid

from runteams_core.storage import device_data
from runteams_core.authoring.creator_contracts import CreatorContractError, canonical, decode_files, digest, strict_json
from runteams_core.authoring.source.creator_local_source import current_store


def _workspace(session):
    from runteams_core.storage import product_store as product
    if (not session or not product.device_chat(session['id']) or session.get('kind') != 'general'
            or session.get('subject_type') != 'workspace' or session.get('scope_pipeline_id')
            or (session.get('context') or {}).get('context_type', 'general') != 'general'):
        raise ValueError('请在个人对话中创建员工；已有员工请继续其原 SDK 源码。')
    scope = device_data.identity()
    if scope.get('organization_id'):
        raise PermissionError('请在个人工作区创作员工。')
    return scope


def bind(session_id, original, scope, *, request_sha256):
    """Adopt the same chat atomically; keep messages, public ID and attachments."""
    from runteams_core.storage import product_store as product
    with product.chat_lock(session_id):
        session = product.get_chat(session_id, include_messages=False)
        context = (session or {}).get('context') or {}
        if context.get('creator_local_source_id'):
            if (context.get('creator_local_scope') != scope['cache_scope'] or
                    context.get('creator_submission_sha256') != request_sha256):
                raise ValueError('本对话已绑定另一份源码，请继续编辑原工程。')
            return session
        _workspace(session)
        context = {'context_type':'worker', 'intent':'create', 'phase':'design',
            'label':original['project']['name'], 'creator_authoring':True,
            'creator_local_source_id':original['id'], 'creator_local_scope':scope['cache_scope'],
            'creator_submission_sha256':request_sha256}
        with device_data.connect() as connection:
            device_data.check(scope)
            changed = connection.execute("UPDATE chats SET kind='employee_design',context_json=?,"
                "status='active',updated_at=? WHERE id=? AND kind='general' AND subject_type='workspace'",
                (json.dumps(context,ensure_ascii=False),product.now(),session_id)).rowcount
            if changed != 1:
                raise ValueError('对话已变化，请重新打开。')
            from runteams_core.storage.device_runtime_links import reset
            reset(connection, session_id)
        return product.get_chat(session_id, include_messages=False)


def attachment_source(session, attachment_id):
    """Resolve only a saved user folder in this chat, never an Agent-supplied path."""
    import re
    from runteams_core.conversations import chat_attachments
    from runteams_core.storage import product_store as product
    from runteams_core.agents.tools.agent_tool_registry import AgentToolError
    from runteams_core.authoring.creator_contracts import read_folder
    if not isinstance(attachment_id,str) or not re.fullmatch('[a-f0-9]{24}',attachment_id):
        raise AgentToolError('请选择当前对话中的文件夹附件；本次未执行导入。')
    messages=product.get_chat(session['id'])['messages']
    items=[item for message in messages if message.get('role')=='user'
        for item in message.get('attachments') or [] if item.get('id')==attachment_id]
    if not items or any(item.get('kind')!='folder' for item in items):
        raise AgentToolError('当前对话中没有这份文件夹附件；本次未执行导入。')
    item=items[-1]
    try:
        inputs=chat_attachments._normalized_inputs(session['id'],item)
    except ValueError as exc:
        raise AgentToolError('文件夹附件快照不可用，请重新添加；本次未执行导入。') from exc
    if len(inputs)!=1 or inputs[0][0].get('kind')!='folder':
        raise AgentToolError('文件夹附件快照无效，请重新添加；本次未执行导入。')
    return read_folder(inputs[0][1])


def _team_files(session_id, name, *, quick_questions=None, ordered=True):
    key = 'team-' + digest([session_id, name])[:24]
    path = 'pipelines/team.json'
    return {
        'project.json': canonical({'schema': 'runteams.creator-project/2', 'key': key, 'name': name,
            'version': '1.0.0', 'sdk': 'mcp-apps/1-dev', 'entrypoints': {'employees': [], 'pipelines': [path]},
            'dependency_lock': 'dependencies.lock.json', 'source_access': {'default': 'author', 'public_files': []}}),
        'dependencies.lock.json': canonical({'schema': 'runteams.dependencies/2', 'root': key,
            'runtime': {'protocol': 'mcp', 'managed_node': '24'}, 'dependencies': []}),
        path: canonical({'schema': 'runteams.pipeline-source/3', 'key': key, 'employees': [],
            'pipeline': {'name': name, 'positions': [], 'edges': [], **({'routing_policy': 'flow-order'} if ordered else {}),
                **({'quick_questions': quick_questions} if quick_questions is not None else {})}})}


def _create_team(arguments):
    """Create a lead-and-members team in the personal library from instruction members; employees can be bound later in its editor."""
    import uuid
    from runteams_core.agents.tools.agent_tool_registry import AgentToolError, AgentToolResult
    from runteams_core.foundation.contracts import ContractError
    from runteams_core.teams import team_runtime
    try:
        created = team_runtime.services().catalog.create(
            {'name': arguments['name'].strip(), 'members': arguments.get('members') or [],
             'quick_questions': arguments['quick_questions'],
             **({'lead': {'instructions': arguments['instructions']}} if arguments.get('instructions') else {})},
            operation_id=str(uuid.uuid4()))
    except (ContractError, PermissionError) as error:
        raise AgentToolError(str(error)) from error
    return AgentToolResult('creator_source', '团队已创建。', {'state': 'saved', 'team': created['team'],
                                                           'name': arguments['name'].strip(), 'published': False})


def _save_team(session_id, scope, files, raw, report):
    from runteams_core.foundation import file_locks
    from runteams_core.pipelines.pipeline_references import reference
    from runteams_core.storage import product_store as product
    from runteams_core.storage.device_runtime_links import reset
    from runteams_core.authoring.source.creator_source_import import inspect_source

    store = current_store(scope['cache_scope'])
    path, = strict_json(files['project.json'])['entrypoints']['pipelines']
    ref = reference(report['source']['sha256'], path)
    with file_locks.held(store.root / f'.team-chat-{int(session_id)}.lock'):
        session = product.get_chat(session_id, include_messages=False)
        _workspace(session)
        context = session['context']
        bound = context.get('source_pipeline_workspace')
        if (bound and bound != ref) or context.get('creator_local_source_id'):
            raise ValueError('对话已绑定其他作品，请从新对话创建。')
        original = store.save(raw, report['source']['sha256'], inspect_source)
        if original['id'] != ref['source_id']:
            raise ValueError('智能体团队源码回执不匹配。')
        if not bound:
            updated = {'context_type': 'general', 'intent': 'general', 'source_pipeline_workspace': ref,
                       'source_pipeline_discussion': str(uuid.uuid5(uuid.NAMESPACE_URL, f'runteams:chat:{session_id}'))}
            with device_data.connect() as connection:
                device_data.check(scope)
                changed = connection.execute("UPDATE chats SET context_json=?,updated_at=? WHERE id=? "
                    "AND kind='general' AND subject_type='workspace' AND json_extract(context_json,"
                    "'$.source_pipeline_workspace') IS NULL AND json_extract(context_json,'$.creator_local_source_id') IS NULL",
                    (json.dumps(updated), product.now(), session_id)).rowcount
                if changed != 1:
                    raise ValueError('对话已变化，请重新打开。')
                reset(connection, session_id)
    return {'state': 'saved', 'reference': ref, 'session_id': session_id,
            'name': strict_json(files[path])['pipeline']['name'], 'published': False}


def _validate_arguments(arguments, *, bound_pipeline=False):
    """Reject malformed calls before any SDK read/write, with a model-visible result."""
    from runteams_core.agents.tools.agent_tool_registry import AgentToolError
    if not isinstance(arguments, dict):
        raise AgentToolError('SDK 工具参数必须是对象。')
    action = arguments.get('action')
    if action in ('create_pipeline', 'create_team'):
        fields = {'action', 'name'}
        if (not fields <= arguments.keys() <= fields | {'quick_questions'} | ({'members', 'instructions'} if action == 'create_team' else set()) or not isinstance(arguments['name'], str)
                or not 1 <= len(arguments['name'].strip()) <= 80):
            raise AgentToolError('创建智能体团队需要 1 至 80 字的名称。')
        if 'quick_questions' in arguments:
            from runteams_core.pipelines.portable_pipeline import validate_quick_questions
            try:
                validate_quick_questions(arguments['quick_questions'])
            except ValueError as error:
                raise AgentToolError(str(error)) from error
        elif not bound_pipeline:
            raise AgentToolError('创建智能体团队前，请根据团队用途选出 2–3 个双语快捷问题，填入 quick_questions。')
    elif action in ('schema', 'reference'):
        kinds = ('employee', 'pipeline', 'team', 'skill') if action == 'schema' else ('project', 'dependencies', 'authoring')
        if set(arguments) != {'action', 'kind'} or arguments.get('kind') not in kinds:
            raise AgentToolError('{} 必须且只能提供 action、kind；kind 可选 {}。例如 {{"action":"{}","kind":"{}"}}。'
                .format(action, ' / '.join(kinds), action, kinds[0]))
    elif action in ('submit', 'import'):
        field = 'files' if action == 'submit' else 'attachment_id'
        if set(arguments) != {'action', field}:
            raise AgentToolError('{} 必须且只能提供 action、{}；未执行保存。'.format(action, field))
        if action == 'submit' and (not isinstance(arguments['files'], dict) or not arguments['files']):
            raise AgentToolError('submit 的 files 必须是非空的相对路径到 base64 字节映射；未执行保存。')
        if action == 'import':
            import re
            if not isinstance(arguments[field], str) or not re.fullmatch('[a-f0-9]{24}', arguments[field]):
                raise AgentToolError('import 的 attachment_id 必须是当前对话已保存的24位文件夹附件编号；未执行保存。')
    else:
        raise AgentToolError('SDK action 可选 schema、reference、submit、import；创建员工先读取合同，再提交完整源码。')


# Companion notices for the pinned ffmpeg-static release, in LICENSE / README order.
# Keep downloads out of the compiler, the import path and the employee runtime.
_NOTICE_HASHES = {
    'darwin-arm64': ('cb48bf09a11f5fb576cddb0431c8f5ed0a60157a9ec942adffc13907cbe083f2',
                     '05ba4b92c96605434b1aaae3eedf5a2c280c9607bf78ffca9a5b536d9af2dc6a'),
    'darwin-x86_64': ('2e1d16c72fd74e12063776371da757322f8b77589386532f4fd8634bde7de1af',
                      'e88a0325f8e5b75210355e37341824f074d3cd82def2125be54c914b62848a36'),
    'linux-arm64': ('8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903',
                    'd6777d2fd276b23f0ac6666fa619e88ffe4826521881c7ff83836e30cb4acec2'),
    'linux-x86_64': ('8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903',
                     '72f4b1b06d419d22ace6e7cc75f06826f90737345aa0b1736158929f4aacc537'),
    'win32-x86_64': ('8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903',
                     'a636a7183c58006351acbaf35303c0ed85c6e1320fd4e80de453ba6157de6311'),
}


def _release_file(name, limit, expected):
    import hashlib
    import http.client
    import urllib.request
    from runteams_core.assets.native_tools import RELEASE

    url = f'https://github.com/eugeneware/ffmpeg-static/releases/download/{RELEASE}/{name}'
    try:
        with urllib.request.urlopen(url, timeout=30) as response:
            body = response.read(limit + 1)
    except (OSError, http.client.HTTPException) as error:
        raise CreatorContractError('native_tool_unavailable',
            f'无法获取 {name}。请保留 native_tools，联网后重试或导入完整的离线资产包。') from error
    if len(body) > limit or hashlib.sha256(body).hexdigest() != expected:
        raise CreatorContractError('invalid_native_tools', f'{name} 校验失败。请保留依赖声明并核对发行文件。')
    return body


def _bundle_declared_tools(files, saved, scope):
    """Only for validated entry declarations on a chat submit with no bundled bytes."""
    from concurrent.futures import ThreadPoolExecutor
    from runteams_core.agents.environment.agent_environment import platform_key
    from runteams_core.assets.native_tools import PAYLOADS, RELEASE, path

    # Replaying a bound submission must work offline and retain the original identity.
    source_id = saved.get('creator_local_source_id') or (saved.get('source_pipeline_workspace') or {}).get('source_id')
    if source_id:
        original = current_store(scope['cache_scope']).files(source_id)
        return {**files, **{k: v for k, v in original.items() if k.startswith('native-tools/')}}

    entries = strict_json(files['project.json'])['entrypoints']
    pins = sorted({pin for entry in entries['employees'] + entries.get('pipelines', [])
                   for pin in strict_json(files[entry]).get('native_tools', [])})
    platform = platform_key()
    if not pins or platform not in _NOTICE_HASHES or any(platform not in PAYLOADS.get(pin, {}) for pin in pins):
        raise CreatorContractError('invalid_native_tools', f'当前平台 {platform} 没有匹配的工具发行包。')
    distro = platform.replace('x86_64', 'x64')
    with ThreadPoolExecutor(max_workers=4) as pool:
        notices = {suffix: pool.submit(_release_file, f'{distro}.{suffix}', 65536, checksum)
                   for suffix, checksum in zip(('LICENSE', 'README'), _NOTICE_HASHES[platform])}
        payloads = {pin: pool.submit(_release_file, f"{pin.split('@')[0]}-{distro}.gz",
                                    *PAYLOADS[pin][platform][0]) for pin in pins}
        bundled = dict(files)
        for pin, payload in payloads.items():
            bundled[path(pin, platform)] = payload.result()
            for suffix, notice in notices.items():
                bundled[f'native-tools/{pin}/{platform}.{suffix}'] = notice.result()
            bundled[f'native-tools/{pin}/origin.txt'] = (
                f'https://github.com/eugeneware/ffmpeg-static/releases/tag/{RELEASE}\n'.encode())
    device_data.check(scope)
    return bundled


def tool(arguments, context):
    """General chat reads contracts, imports an attached folder or submits SDK bytes."""
    from runteams_core.storage import product_store as product
    from runteams_core.agents.tools.agent_tool_registry import AgentToolError, AgentToolResult
    session = product.get_chat(context.get('chat_id'), include_messages=False)
    scope = device_data.identity()
    if scope.get('storage_kind') == 'local':
        if context.get('library_id') != scope['library_id']:
            raise PermissionError('本机资料库已变化，请重新打开对话。')
    elif context.get('actor_id') != scope['account_id']:
        raise PermissionError('账户已变化，请重新打开对话。')
    if not (session or {}).get('context', {}).get('creator_local_source_id'):
        _workspace(session)
    else:
        from runteams_core.authoring.creator_local_authoring import source
        source(session).current()
    _validate_arguments(arguments, bound_pipeline=bool((session.get('context') or {}).get('source_pipeline_workspace')))
    action = arguments.get('action')
    if action == 'create_team':
        return _create_team(arguments)
    if action == 'schema' and set(arguments) == {'action','kind'}:
        from runteams_core.authoring.creator_definitions import author_schema
        result = {'schema':author_schema(arguments['kind'])}
    elif action == 'reference' and set(arguments) == {'action','kind'}:
        from runteams_core.authoring.creator_authoring import reference
        result = reference(arguments['kind'])
    elif (action == 'create_pipeline' or action == 'submit' and set(arguments) == {'action','files'}
            or action == 'import' and set(arguments) == {'action','attachment_id'}):
        from runteams_core.authoring.source.creator_source_archive import pack
        from runteams_core.authoring.source.creator_source_import import inspect_source
        saved = session.get('context') or {}
        if saved.get('creator_local_source_id') and saved.get('creator_submission_sha256') != digest(arguments):
            raise AgentToolError('本对话已绑定原源码，请在原工程中编辑；本次未执行提交。')
        # Only rejected input validation is recoverable. Storage/binding failures
        # below may follow a write and must retain their original failure semantics.
        try:
            files = (_team_files(session['id'], arguments['name'].strip(), quick_questions=arguments.get('quick_questions')) if action == 'create_pipeline' else
                attachment_source(session,arguments['attachment_id']) if action=='import'
                else decode_files(arguments['files']))
            if action == 'create_pipeline' and saved.get('source_pipeline_workspace'):
                from runteams_core.authoring.creator_contracts import tree
                old = _team_files(session['id'], arguments['name'].strip(), quick_questions=arguments.get('quick_questions'), ordered=False)
                if tree(old)['sha256'] == saved['source_pipeline_workspace']['source_id']:
                    files = old
            raw = pack(files)
            try:
                report = inspect_source(raw)
            except CreatorContractError as error:
                if (action != 'submit' or error.code != 'invalid_native_tools'
                        or any(name.startswith('native-tools/') for name in files)):
                    raise
                files = _bundle_declared_tools(files, saved, scope)
                raw = pack(files)
                report = inspect_source(raw)
            if report['pipelines'] == 1 and strict_json(files['project.json'])['schema'] == 'runteams.creator-project/2':
                if action == 'submit' and not saved.get('source_pipeline_workspace'):
                    path, = strict_json(files['project.json'])['entrypoints']['pipelines']
                    if 'quick_questions' not in strict_json(files[path])['pipeline']:
                        raise CreatorContractError('missing_pipeline_quick_questions',
                            '请在 pipeline.quick_questions 写入从团队真实用途选出的 2–3 个双语快捷问题。')
                result = _save_team(session['id'], scope, files, raw, report)
                device_data.check(scope)
                return AgentToolResult('creator_source', '智能体团队已创建。', result)
            if saved.get('source_pipeline_workspace'):
                raise AgentToolError('当前对话已经绑定智能体团队，请在新对话中创建其他作品。')
            if (strict_json(files['project.json'])['schema'] != 'runteams.creator-project/2'
                    or report['employees'] != 1 or report['pipelines']):
                raise CreatorContractError('invalid_employee_bundle', '员工须提交一份完整的当前 SDK 源码。')
            if action == 'submit' and not saved.get('creator_local_source_id'):
                from runteams_core.authoring.source.employee_starters import validate_submission
                try:
                    validate_submission(files)
                except ValueError as exc:
                    raise CreatorContractError('invalid_employee_starters', str(exc)) from exc
        except CreatorContractError as exc:
            raise AgentToolError('SDK 源码校验未通过（{}）：{} 本次未保存或绑定，请修正源码后重新提交。'
                .format(exc.code, str(exc))) from exc
        source_store = current_store(scope['cache_scope'])
        original = source_store.save(raw, report['source']['sha256'], inspect_source)
        adopted = bind(session['id'],original,scope,request_sha256=digest(arguments))
        result = {'state':'saved','source_id':original['id'],'session_id':adopted['id'],
            'published':False,'next':'本轮源码已保存。后续对话直接编辑本工程；可在资源中查看、编辑和构建源码。'}
    else:
        raise ValueError('创建员工请读取 SDK 合同后 submit 完整源码，或 import 当前对话的文件夹附件；后续在原工程中编辑。')
    device_data.check(scope)
    return AgentToolResult('creator_source','SDK 源码操作已完成。',result)

