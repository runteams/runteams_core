"""Bind the team domain to the current library: storage, chats, tools and the executor.

Each task gets one device conversation whose context names the task and whose
working folder is the goal workspace. A member bound to a library employee
works in that employee's own conversation (skills, programs, knowledge and
model settings); the lead and instruction-only members use a workspace
conversation. The executor starts turns through the host's existing chat
runner, so adapters, permissions and transcripts stay the same as elsewhere.
"""
import contextlib
import json
import logging
import os
import subprocess
import threading
import uuid

from runteams_core.agents import turn_usage
from runteams_core.foundation.contracts import ContractError
from runteams_core.storage import device_data
from runteams_core.teams import team_definition, team_dispatch, team_prompts, team_tools
from runteams_core.teams.team_catalog import TeamCatalog
from runteams_core.teams.team_store import TeamStore, task_row
from runteams_core.teams.team_work import TeamWork
from runteams_core.teams.team_workspace import TeamWorkspace

_log = logging.getLogger(__name__)
_lock = threading.RLock()
_services = {}
WORKSPACE = 'workspace'
CHECK_OUTPUT_LIMIT = 20000


def root():
    return device_data.root() / 'teams'


def _placeholders(value, task, goal_dir):
    return (value.replace('{goal_dir}', str(goal_dir))
            .replace('{task_dir}', str(goal_dir / 'tasks' / str(task['id']))))


def run_check(spec, task, goal_dir):
    """Run one delivery check with fixed arguments in the goal workspace."""
    argv = [_placeholders(item, task, goal_dir) for item in spec['argv']]
    try:
        completed = subprocess.run(argv, cwd=str(goal_dir), capture_output=True, text=True, encoding='utf-8',
                                   errors='replace', timeout=spec['timeout_seconds'],
                                   env={**os.environ, 'PYTHONUTF8': '1'})
    except (OSError, subprocess.SubprocessError) as error:
        return {'passed': False, 'output': '交付检查无法运行：{}'.format(error)}
    output = (completed.stdout + '\n' + completed.stderr).strip()
    return {'passed': completed.returncode == 0, 'output': output[-CHECK_OUTPUT_LIMIT:]}


def check_employee(ref):
    """A member must be an employee of this library."""
    from runteams_core.employees import employee_references, source_employee_runtime
    try:
        ref = employee_references.checked_reference(ref)
        if source_employee_runtime.describe(ref) is None:
            raise ContractError('员工不存在。')
    except (PermissionError, ValueError, KeyError, OSError) as error:
        raise ContractError('成员绑定的员工无效：{}'.format(error)) from None
    return ref


class TeamService:
    """The work domain and the team catalog of one library."""

    def __init__(self, work, catalog):
        from runteams_core.teams.team_automation import TeamAutomations
        self.work = work
        self.catalog = catalog
        self.automations = work.automations = TeamAutomations(work.store, work, catalog.get)


def services():
    """The team service of the current personal library."""
    if not device_data.personal():
        raise PermissionError('团队只在个人工作区可用。')
    scope = device_data.identity()
    key = str(root())
    with _lock:
        item = _services.get(key)
        if item is None or item[0] != scope:
            store = TeamStore(root() / 'teams.sqlite3', scope)
            catalog = TeamCatalog(store, check_employee)
            work = TeamWork(store, catalog.get, TeamWorkspace(root() / WORKSPACE), run_check)
            item = (scope, TeamService(work, catalog))
            _services[key] = item
        return item[1]


def service():
    return services().work


# -- conversations ----------------------------------------------------------
def binding(context):
    """The team task named by a conversation context, if any."""
    value = (context or {}).get('team_task')
    if not isinstance(value, dict) or type(value.get('task_id')) is not int or value.get('role') not in ('lead', 'member'):
        return None
    return value


def knowledge_reference(context):
    """The knowledge owner of the team a conversation works for, if it is a team conversation."""
    bound = binding(context)
    if bound is None:
        return None
    from runteams_core.teams import team_references
    work = service()
    with work.store.read() as connection:
        row = connection.execute('SELECT team_key FROM tasks WHERE id=?', (bound['task_id'],)).fetchone()
    return None if row is None else team_references.knowledge_owner(row['team_key'])


def tool_name(context):
    bound = binding(context)
    if bound is None:
        return None
    return team_prompts.LEAD_TOOL if bound['role'] == 'lead' else team_prompts.MEMBER_TOOL


def instructions(context):
    bound = binding(context)
    if bound is None:
        return ''
    work = service()
    with work.store.read() as connection:
        task = task_row(connection, bound['task_id'])
    definition = work.definitions(task['team_key'])
    if bound['role'] == 'lead':
        return team_prompts.lead_instructions(definition)
    return team_prompts.member_instructions(definition, team_definition.member(definition, task['owner_key']))


def model_choice(selection):
    if selection is None:
        return None
    from runteams_core.employees import source_employee_runtime
    if (not isinstance(selection, dict) or type(selection.get('channel_id')) is not int
            or not isinstance(selection.get('model'), str) or not selection['model'].strip()
            or not isinstance(selection.get('effort'), str)):
        raise ContractError('岗位模型选择无效。')
    runtime = source_employee_runtime.resolve_runtime({}, selection=selection)
    return {key: runtime[key] for key in ('channel_id', 'model', 'effort')}


def _workspace_chat(context, selection=None):
    from runteams_core.storage import product_store as store
    if selection:
        choice = model_choice(selection)
        return store.create_chat(channel_id=choice['channel_id'], model=choice['model'],
                                 reasoning_effort=choice['effort'], extensions_enabled=True, context=context)
    channels = store.list_channels()
    if not channels:
        raise ContractError('还没有可用的模型渠道。')
    return store.create_chat(channel_id=channels[0]['id'], model='', reasoning_effort='', extensions_enabled=True,
                             context=context)


def _employee_chat(ref, title, context, selection=None):
    from runteams_core.employees import source_employee_runtime
    package = source_employee_runtime.prepare(ref, str(uuid.uuid4()), runtime_selection=selection)
    return source_employee_runtime.create_chat(package, title=title, work_context=context)


def ensure_chat(work, task):
    """Create the task conversation once and seal it to the goal workspace."""
    if task['chat_id']:
        return task['chat_id']
    from runteams_core.storage import product_store as store
    from runteams_core.conversations.conversation_folders import bind_team_task_directory
    definition = work.definitions(task['team_key'])
    role = 'lead' if task['owner_kind'] == 'lead' else 'member'
    context = {'team_task': {'task_id': task['id'], 'role': role}}
    if role == 'lead':
        name, employee = definition['lead']['name'], None
    else:
        member = team_definition.member(definition, task['owner_key'])
        name, employee = member['name'], member['employee']
    title = '{} · {}'.format(name, task['title'])[:80]
    with work.store.read() as connection:
        selection = TeamCatalog.role_models(connection, task['team_key']).get(task['owner_key'])
    if employee is not None:
        chat_id = _employee_chat(employee, title, context, selection)
    else:
        chat_id = _workspace_chat(context, selection)
        store.set_chat_channel_title(chat_id, title)
    goal_dir = work.workspace.prepare(task['goal_id'], task['id'])
    directory = goal_dir if role == 'lead' else work.workspace.task(task['goal_id'], task['id'])
    bind_team_task_directory(chat_id, str(directory.resolve()), task['id'])
    with work.store.write() as connection:
        current = task_row(connection, task['id'])
        if current['chat_id']:
            return current['chat_id']
        connection.execute('UPDATE tasks SET chat_id=? WHERE id=?', (chat_id, task['id']))
    return chat_id


# -- tools ------------------------------------------------------------------
def call_tool(name, arguments, context):
    """Dispatch a team tool for the conversation that called it."""
    from runteams_core.storage import product_store as store
    chat_id = (context or {}).get('chat_id')
    session = store.get_chat(chat_id, include_messages=False) if chat_id else None
    bound = binding((session or {}).get('context'))
    if bound is None or tool_name(session['context']) != name:
        raise ContractError('这段对话不是团队任务对话，不能使用这项工具。')
    work = service()
    with work.store.read() as connection:
        run = connection.execute("SELECT id FROM runs WHERE task_id=? AND state='running'",
                                 (bound['task_id'],)).fetchone()
    if run is None:
        raise ContractError('这项任务当前没有进行中的执行。')
    description, schema, handler = team_tools.TOOLS[name]
    return handler(work, run['id'], arguments)


# -- usage ------------------------------------------------------------------
def _last_message(chat_id):
    with device_data.connect(readonly=True) as connection:
        return connection.execute('SELECT COALESCE(MAX(id),0) FROM chat_messages WHERE chat_id=?',
                                  (chat_id,)).fetchone()[0]


def _tokens_since(chat_id, message_id):
    """Tokens recorded with the replies of one run, including failed and stopped ones."""
    with device_data.connect(readonly=True) as connection:
        rows = connection.execute("SELECT metadata FROM chat_messages WHERE chat_id=? AND id>? AND role='bot'",
                                  (chat_id, message_id)).fetchall()
    return sum(turn_usage.tokens(json.loads(row[0] or '{}').get('usage')) for row in rows)


# -- executor ---------------------------------------------------------------
class TeamExecutor:
    """Claims runnable tasks and drives one conversation turn per run.

    `run_turn(chat_id, prompt, cancel_event, operation)` is the host's chat
    runner and returns (state, text) like the employee schedule runner.
    `enter()` opens the host's library scope around team bookkeeping; the
    chat runner enters its own scope.
    """

    def __init__(self, run_turn, *, limit=team_dispatch.DEFAULT_PARALLEL, service_factory=service, scope=None,
                 ready=lambda: True, enter=contextlib.nullcontext):
        self.run_turn = run_turn
        self.ready = ready
        self.enter = enter
        self.limit = limit
        self.service_factory = service_factory
        self.scope = scope
        self.wakeup = threading.Event()
        self.stopping = threading.Event()
        self.active = {}
        self.goal_of = {}
        self.workers = {}
        self.thread = None
        self._guard = threading.Lock()

    def start(self):
        with self._guard:
            if self.thread is not None and self.thread.is_alive():
                return
            with self.enter():
                team_dispatch.recover(self.service_factory())
            self.stopping.clear()
            self.thread = threading.Thread(target=self._loop, name='runteams-team-executor', daemon=True)
            self.thread.start()

    def wake(self):
        self.wakeup.set()

    def stop(self, timeout=10):
        """Cancel running turns and wait briefly so each run is settled before exit."""
        self.stopping.set()
        self.wakeup.set()
        for cancel in list(self.active.values()):
            cancel.set()
        for thread in [self.thread, *list(self.workers.values())]:
            if thread is not None and thread is not threading.current_thread():
                thread.join(timeout)

    def _loop(self):
        while not self.stopping.is_set():
            try:
                if not self.ready():
                    self.wakeup.wait(2)
                    self.wakeup.clear()
                    continue
                with self.enter():
                    if self.scope is not None:
                        device_data.check(self.scope)
                    work = self.service_factory()
                    if getattr(work, 'automations', None) is not None:
                        work.automations.fire_due()
                    claims = team_dispatch.claim(work, self.limit)
                for claimed in claims:
                    cancel = threading.Event()
                    self.active[claimed['run_id']] = cancel
                    self.goal_of[claimed['run_id']] = claimed['task']['goal_id']
                    worker = threading.Thread(target=self._run, args=(work, claimed, cancel), daemon=True,
                                              name='runteams-team-run-{}'.format(claimed['run_id']))
                    self.workers[claimed['run_id']] = worker
                    worker.start()
                self._interrupt_paused(work)
            except Exception:
                _log.exception('Team executor tick failed')
            self.wakeup.wait(5)
            self.wakeup.clear()

    def _interrupt_paused(self, work):
        """A paused goal's running turns are stopped; the run settles and is retried on resume."""
        for run_id, cancel in list(self.active.items()):
            goal_id = self.goal_of.get(run_id)
            if goal_id and not cancel.is_set():
                with self.enter():
                    if work.goal_paused(goal_id):
                        cancel.set()

    def _run(self, work, claimed, cancel):
        error, spent = None, lambda: 0
        try:
            task = claimed['task']
            with self.enter():
                chat_id = ensure_chat(work, task)
                # Role rules travel as conversation scope on every turn (see instructions()).
                prompt = team_prompts.wake_message(work, claimed)
                work.record_prompt(claimed['run_id'], prompt)
                seen = _last_message(chat_id)
                spent = lambda: _tokens_since(chat_id, seen)
            operation = 'team-run:{}'.format(claimed['run_id'])
            with work.workspace.guard_run(task):
                state, text = self.run_turn(chat_id, prompt, cancel, operation)
            if state != 'completed':
                error = '{}：{}'.format(state, text or '')
        except Exception as exc:
            _log.exception('Team run %s failed', claimed['run_id'])
            error = str(exc) or exc.__class__.__name__
        finally:
            self.active.pop(claimed['run_id'], None)
            self.goal_of.pop(claimed['run_id'], None)
            try:
                with self.enter():
                    try:
                        tokens = spent()
                    except Exception:
                        # A missing count must never leave the run open.
                        _log.exception('Token usage of team run %s could not be read', claimed['run_id'])
                        tokens = 0
                    team_dispatch.finish(work, claimed['run_id'], error=error, tokens=tokens)
            except Exception:
                _log.exception('Team run %s could not be settled', claimed['run_id'])
            self.workers.pop(claimed['run_id'], None)
            self.wake()


def new_operation():
    return str(uuid.uuid4())
