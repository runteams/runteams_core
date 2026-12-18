"""Per-goal directories: everyone reads the goal, each task writes its own folder."""
import contextlib
from pathlib import Path, PurePosixPath
import threading

from runteams_core.foundation import folder_access
from runteams_core.foundation.contracts import ContractError

SHARED = 'shared'
DELIVERABLE = 'deliverable'
TASKS = 'tasks'
_INDEX_LIMIT = 400
READ_LIMIT = 2 * 1024 * 1024


class TeamWorkspace:
    def __init__(self, root):
        self.root = Path(root)
        self._perm_lock = threading.RLock()
        self._active = {}  # goal id -> {running task id: whether its owner is the lead}
        self._locked = {}  # goal id -> folders known to be read-only; absent until first checked

    def goal(self, goal_id):
        return self.root / 'goals' / str(int(goal_id))

    def task(self, goal_id, task_id):
        return self.goal(goal_id) / TASKS / str(int(task_id))

    def _sync_permissions(self, goal_id):
        """Keep read-only every folder that no running task may write.

        Agents run as the same OS user, so folders of tasks running at the same
        time, and the lead's folders while the lead runs, stay writable for all of them.
        """
        base = self.goal(goal_id)
        if not base.is_dir():
            return
        tasks_root = base / TASKS
        # Folder -> whether its whole content follows. The first two only guard their own entries.
        folders = {base: False, tasks_root: False, base / SHARED: True, base / DELIVERABLE: True}
        if tasks_root.is_dir():
            folders.update({child: True for child in tasks_root.iterdir()
                            if child.is_dir() and not child.is_symlink()})
        active = self._active.get(goal_id)
        wanted = set()
        if active:
            wanted = set(folders) - {tasks_root / str(task_id) for task_id in active}
            if any(active.values()):
                wanted -= {base, base / SHARED, base / DELIVERABLE}
        known = self._locked.get(goal_id)
        # An earlier process may have stopped mid-run: assume everything is locked once.
        locked = set(folders) if known is None else known & set(folders)
        for path in locked - wanted:
            if folder_access.set_writable(path, True, tree=folders[path]):
                locked.discard(path)
        for path in wanted - (known or set()):
            if folder_access.set_writable(path, False, tree=folders[path]):
                locked.add(path)
        self._locked[goal_id] = locked

    def prepare(self, goal_id, task_id=None):
        goal_id = int(goal_id)
        with self._perm_lock:
            base = self.goal(goal_id)
            needed = [base / SHARED, base / DELIVERABLE, base / TASKS]
            if task_id is not None:
                needed.append(self.task(goal_id, task_id))
            if not all(path.is_dir() for path in needed):
                for path in (base, base / TASKS):
                    if path.is_dir() and folder_access.set_writable(path, True, tree=False):
                        self._locked.get(goal_id, set()).discard(path)
                for path in needed:
                    path.mkdir(mode=0o700, parents=True, exist_ok=True)
            self._sync_permissions(goal_id)
            return base

    @contextlib.contextmanager
    def guard_run(self, task):
        """Enforce OS directory write boundaries while a task turn executes."""
        goal_id, task_id = int(task['goal_id']), int(task['id'])
        with self._perm_lock:
            self._active.setdefault(goal_id, {})[task_id] = task['owner_kind'] == 'lead'
            self.prepare(goal_id, task_id)
        try:
            yield
        finally:
            with self._perm_lock:
                active = self._active.get(goal_id, {})
                active.pop(task_id, None)
                if not active:
                    self._active.pop(goal_id, None)
                self._sync_permissions(goal_id)

    def writable(self, task):
        """Relative roots a task may write; the lead also owns shared and deliverable."""
        own = '{}/{}'.format(TASKS, task['id'])
        return [own, SHARED, DELIVERABLE] if task['owner_kind'] == 'lead' else [own]

    def relative(self, goal_id, value):
        """Normalize an output path the agent reported, relative to the goal."""
        if not isinstance(value, str) or not value.strip() or len(value) > 1000:
            raise ContractError('产出路径无效。')
        text = value.strip().replace('\\', '/')
        base = self.goal(goal_id).resolve()
        candidate = Path(text)
        if candidate.is_absolute():
            try:
                text = candidate.resolve().relative_to(base).as_posix()
            except ValueError:
                raise ContractError('产出必须放在目标工作区内：{}'.format(value))
        path = PurePosixPath(text)
        if path.is_absolute() or '..' in path.parts or not path.parts:
            raise ContractError('产出路径无效：{}'.format(value))
        return path.as_posix()

    def check_output(self, task, value):
        relative = self.relative(task['goal_id'], value)
        if task['owner_kind'] != 'lead':
            own = '{}/{}'.format(TASKS, task['id'])
            if (not any(relative == root or relative.startswith(root + '/') for root in (TASKS, SHARED, DELIVERABLE))
                    and (self.goal(task['goal_id']) / own / relative).exists()):
                relative = '{}/{}'.format(own, relative)
        if not any(relative == root or relative.startswith(root + '/') for root in self.writable(task)):
            raise ContractError('只能登记自己目录下的产出：{}'.format(relative))
        if not (self.goal(task['goal_id']) / relative).exists():
            raise ContractError('产出文件不存在：{}'.format(relative))
        return relative

    def read(self, goal_id, value):
        """A text file of the goal workspace for the user to view."""
        relative = self.relative(goal_id, value)
        base = self.goal(goal_id).resolve()
        path = (base / relative).resolve()
        if base not in path.parents or not path.is_file():
            raise ContractError('文件不存在：{}'.format(relative))
        size = path.stat().st_size
        with path.open('rb') as handle:
            raw = handle.read(READ_LIMIT)
        try:
            text = raw.decode('utf-8')
        except UnicodeDecodeError:
            return {'path': relative, 'size': size, 'text': None, 'binary': True}
        return {'path': relative, 'size': size, 'text': text, 'truncated': size > READ_LIMIT, 'binary': False}

    def index(self, goal_id):
        """A bounded listing of the goal workspace for prompts."""
        base = self.goal(goal_id)
        if not base.is_dir():
            return []
        items = []
        for path in sorted(base.rglob('*')):
            if path.is_file():
                items.append(path.relative_to(base).as_posix())
                if len(items) >= _INDEX_LIMIT:
                    items.append('…')
                    break
        return items
