"""Per-goal directories: everyone reads the goal, each task writes its own folder."""
from pathlib import Path, PurePosixPath

from runteams_core.foundation.contracts import ContractError

SHARED = 'shared'
DELIVERABLE = 'deliverable'
TASKS = 'tasks'
_INDEX_LIMIT = 400
READ_LIMIT = 2 * 1024 * 1024


class TeamWorkspace:
    def __init__(self, root):
        self.root = Path(root)

    def goal(self, goal_id):
        return self.root / 'goals' / str(int(goal_id))

    def task(self, goal_id, task_id):
        return self.goal(goal_id) / TASKS / str(int(task_id))

    def prepare(self, goal_id, task_id=None):
        base = self.goal(goal_id)
        for path in (base / SHARED, base / DELIVERABLE, base / TASKS):
            path.mkdir(mode=0o700, parents=True, exist_ok=True)
        if task_id is not None:
            self.task(goal_id, task_id).mkdir(mode=0o700, parents=True, exist_ok=True)
        return base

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
