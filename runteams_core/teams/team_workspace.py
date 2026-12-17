"""Per-goal directories: everyone reads the goal, each task writes its own folder."""
import contextlib
import os
from pathlib import Path, PurePosixPath
import threading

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
        self._active = {}

    def goal(self, goal_id):
        return self.root / 'goals' / str(int(goal_id))

    def task(self, goal_id, task_id):
        return self.goal(goal_id) / TASKS / str(int(task_id))

    @staticmethod
    def _chmod_tree(directory, *, writable):
        if not directory.exists():
            return
        dir_mode = 0o700 if writable else 0o500
        file_mode = 0o600 if writable else 0o400
        if writable:
            try:
                os.chmod(directory, dir_mode)
            except OSError:
                pass
        for current, dirs, files in os.walk(directory, topdown=writable):
            cur = Path(current)
            if writable:
                for d in dirs:
                    p = cur / d
                    if not p.is_symlink():
                        try: os.chmod(p, dir_mode)
                        except OSError: pass
            for f in files:
                p = cur / f
                if not p.is_symlink():
                    try: os.chmod(p, file_mode)
                    except OSError: pass
            if not writable and not cur.is_symlink():
                try: os.chmod(cur, dir_mode)
                except OSError: pass

    def _sync_permissions(self, goal_id):
        goal_id = int(goal_id)
        base = self.goal(goal_id)
        if not base.exists():
            return
        state = self._active.get(goal_id)
        lock_members = bool(state and state['members'] and state['lead'] == 0)
        if not lock_members:
            for p in (base, base / TASKS):
                if p.exists():
                    try: os.chmod(p, 0o700)
                    except OSError: pass
            for sub in (base / SHARED, base / DELIVERABLE):
                self._chmod_tree(sub, writable=True)
            tasks_root = base / TASKS
            if tasks_root.is_dir():
                for child in tasks_root.iterdir():
                    if child.is_dir() and not child.is_symlink():
                        self._chmod_tree(child, writable=True)
            return
        active_ids = {str(tid) for tid in state['members']}
        tasks_root = base / TASKS
        if tasks_root.is_dir():
            try: os.chmod(tasks_root, 0o700)
            except OSError: pass
            for child in tasks_root.iterdir():
                if child.is_dir() and not child.is_symlink():
                    self._chmod_tree(child, writable=(child.name in active_ids))
            try: os.chmod(tasks_root, 0o500)
            except OSError: pass
        for sub in (base / SHARED, base / DELIVERABLE):
            self._chmod_tree(sub, writable=False)
        try: os.chmod(base, 0o500)
        except OSError: pass

    def prepare(self, goal_id, task_id=None):
        goal_id = int(goal_id)
        with self._perm_lock:
            base = self.goal(goal_id)
            for p in (base, base / TASKS):
                if p.exists():
                    try: os.chmod(p, 0o700)
                    except OSError: pass
            for path in (base / SHARED, base / DELIVERABLE, base / TASKS):
                path.mkdir(mode=0o700, parents=True, exist_ok=True)
            if task_id is not None:
                task_dir = self.task(goal_id, task_id)
                if task_dir.exists():
                    try: os.chmod(task_dir, 0o700)
                    except OSError: pass
                task_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
            self._sync_permissions(goal_id)
            return base

    @contextlib.contextmanager
    def guard_run(self, task):
        """Enforce OS directory write boundaries while a member turn executes."""
        goal_id = int(task['goal_id'])
        task_id = int(task['id'])
        is_lead = task['owner_kind'] == 'lead'
        with self._perm_lock:
            self.prepare(goal_id, task_id)
            entry = self._active.setdefault(goal_id, {'lead': 0, 'members': set()})
            if is_lead:
                entry['lead'] += 1
            else:
                entry['members'].add(task_id)
            self._sync_permissions(goal_id)
        try:
            yield
        finally:
            with self._perm_lock:
                entry = self._active.get(goal_id)
                if entry is not None:
                    if is_lead:
                        entry['lead'] = max(0, entry['lead'] - 1)
                    else:
                        entry['members'].discard(task_id)
                    if entry['lead'] == 0 and not entry['members']:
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
