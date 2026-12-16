"""Durable task tree, runs, reports and wake inbox for lead-managed teams.

One database per device library. A goal is the root task owned by the team
lead; delegated work is a child task with exactly one owner. Every state
change happens inside one write transaction together with its audit event.
"""
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3
import threading

from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.regular_files import sqlite_file_uri
from runteams_core.storage.repository import utc_now

VERSION = 3
DIRECTORY = 'teams'
DATABASE = 'teams.sqlite3'

TASK_STATES = ('pending', 'working', 'waiting', 'done', 'canceled')
OPEN_STATES = ('pending', 'working', 'waiting')
OUTCOMES = ('complete', 'partial', 'failed')
OWNER_KINDS = ('lead', 'member', 'user')

AUTOMATIONS = '''
CREATE TABLE automations(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_key TEXT NOT NULL,
  name TEXT NOT NULL,
  goal TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('interval','daily','weekly')),
  interval_sec INTEGER NOT NULL,
  schedule_json TEXT NOT NULL CHECK(json_valid(schedule_json)),
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run TEXT,
  last_run TEXT,
  last_goal_id INTEGER,
  last_result TEXT NOT NULL DEFAULT '',
  template_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX automations_due ON automations(enabled, next_run)
'''

SCHEMA = '''
CREATE TABLE binding(version INTEGER NOT NULL, scope TEXT NOT NULL);
CREATE TABLE teams(
  key TEXT PRIMARY KEY,
  definition_json TEXT NOT NULL CHECK(json_valid(definition_json)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE tasks(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_key TEXT NOT NULL,
  goal_id INTEGER REFERENCES tasks(id),
  parent_id INTEGER REFERENCES tasks(id),
  owner_kind TEXT NOT NULL CHECK(owner_kind IN ('lead','member','user')),
  owner_key TEXT NOT NULL,
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','working','waiting','done','canceled')),
  waiting_json TEXT CHECK(waiting_json IS NULL OR json_valid(waiting_json)),
  depends_on_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(depends_on_json)),
  check_json TEXT CHECK(check_json IS NULL OR json_valid(check_json)),
  goal_json TEXT CHECK(goal_json IS NULL OR json_valid(goal_json)),
  chat_id INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT);
CREATE INDEX team_task_children ON tasks(parent_id);
CREATE INDEX team_task_goal ON tasks(goal_id);
CREATE TABLE runs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  state TEXT NOT NULL CHECK(state IN ('running','finished','failed','canceled')),
  wake_json TEXT NOT NULL CHECK(json_valid(wake_json)),
  submitted INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL, finished_at TEXT);
CREATE UNIQUE INDEX team_one_active_run ON runs(task_id) WHERE state='running';
CREATE TABLE reports(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  run_id INTEGER REFERENCES runs(id),
  outcome TEXT NOT NULL CHECK(outcome IN ('complete','partial','failed')),
  summary TEXT NOT NULL,
  outputs_json TEXT NOT NULL CHECK(json_valid(outputs_json)),
  findings TEXT NOT NULL DEFAULT '',
  assumptions TEXT NOT NULL DEFAULT '',
  check_json TEXT CHECK(check_json IS NULL OR json_valid(check_json)),
  delivered_to_parent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL);
CREATE TABLE inbox(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  kind TEXT NOT NULL,
  data_json TEXT NOT NULL CHECK(json_valid(data_json)),
  run_id INTEGER REFERENCES runs(id),
  created_at TEXT NOT NULL);
CREATE INDEX team_inbox_open ON inbox(task_id) WHERE run_id IS NULL;
CREATE TABLE questions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  questions_json TEXT NOT NULL CHECK(json_valid(questions_json)),
  answer_json TEXT CHECK(answer_json IS NULL OR json_valid(answer_json)),
  created_at TEXT NOT NULL, answered_at TEXT);
CREATE TABLE operations(
  id TEXT PRIMARY KEY,
  request_json TEXT NOT NULL CHECK(json_valid(request_json)),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)));
CREATE TABLE events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER,
  type TEXT NOT NULL,
  data_json TEXT NOT NULL CHECK(json_valid(data_json)),
  created_at TEXT NOT NULL);
'''


def dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def loads(value, default=None):
    return default if value is None else json.loads(value)


class TeamStore:
    """Owns the teams database file of one library scope."""

    def __init__(self, path, scope):
        self.path = Path(path)
        self.scope = scope
        self._lock = threading.RLock()

    @classmethod
    def for_library(cls, root, scope):
        return cls(Path(root) / DIRECTORY / DATABASE, scope)

    def _open(self):
        if self.path.parent.is_symlink() or self.path.is_symlink():
            raise ContractError('团队数据路径无效。')
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        connection = sqlite3.connect(sqlite_file_uri(self.path), uri=True, timeout=30, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute('PRAGMA foreign_keys=ON')
        return connection

    def _initialize(self, connection):
        version = connection.execute('PRAGMA user_version').fetchone()[0]
        if version == 0:
            if connection.execute('SELECT 1 FROM sqlite_master LIMIT 1').fetchone():
                raise ContractError('团队数据结构无效，原资料保持不变。')
            connection.execute('PRAGMA journal_mode=WAL')
            connection.execute('BEGIN IMMEDIATE')
            try:
                for statement in (SCHEMA + ';' + AUTOMATIONS).split(';'):
                    if statement.strip():
                        connection.execute(statement)
                connection.execute('INSERT INTO binding VALUES(?,?)', (VERSION, dumps(self.scope)))
                connection.execute('PRAGMA user_version=' + str(VERSION))
                connection.execute('COMMIT')
            except BaseException:
                connection.execute('ROLLBACK')
                raise
            try:
                self.path.chmod(0o600)
            except OSError:
                pass
        elif version in (1, 2):
            # Later versions only add the automations table and its template column; the rest is unchanged.
            connection.execute('BEGIN IMMEDIATE')
            try:
                if version == 1:
                    for statement in AUTOMATIONS.split(';'):
                        if statement.strip():
                            connection.execute(statement)
                else:
                    connection.execute('ALTER TABLE automations ADD COLUMN template_id TEXT')
                connection.execute('UPDATE binding SET version=?', (VERSION,))
                connection.execute('PRAGMA user_version=' + str(VERSION))
                connection.execute('COMMIT')
            except BaseException:
                connection.execute('ROLLBACK')
                raise
        elif version != VERSION:
            raise ContractError('团队数据版本不受支持，原资料保持不变。')
        row = connection.execute('SELECT scope FROM binding').fetchone()
        if row is None or json.loads(row['scope']) != self.scope:
            raise PermissionError('团队数据属于其他资料库。')

    @contextmanager
    def write(self):
        """One serialized write transaction; commits on success."""
        with self._lock, closing(self._open()) as connection:
            self._initialize(connection)
            connection.execute('BEGIN IMMEDIATE')
            try:
                yield connection
                connection.execute('COMMIT')
            except BaseException:
                connection.execute('ROLLBACK')
                raise

    @contextmanager
    def read(self):
        with self._lock, closing(self._open()) as connection:
            self._initialize(connection)
            connection.execute('BEGIN')
            try:
                yield connection
            finally:
                connection.execute('ROLLBACK')


def event(connection, task_id, kind, data=None):
    connection.execute('INSERT INTO events(task_id,type,data_json,created_at) VALUES(?,?,?,?)',
                       (task_id, kind, dumps(data or {}), utc_now()))


def task_row(connection, task_id):
    row = connection.execute('SELECT * FROM tasks WHERE id=?', (task_id,)).fetchone()
    if row is None:
        raise ContractError('任务不存在：{}'.format(task_id))
    return row


def task_view(row):
    return {
        'id': row['id'], 'team_key': row['team_key'], 'goal_id': row['goal_id'] or row['id'],
        'parent_id': row['parent_id'], 'owner_kind': row['owner_kind'], 'owner_key': row['owner_key'],
        'title': row['title'], 'brief': row['brief'], 'status': row['status'],
        'waiting': loads(row['waiting_json']), 'depends_on': loads(row['depends_on_json'], []),
        'check': loads(row['check_json']), 'goal': loads(row['goal_json']), 'chat_id': row['chat_id'],
        'revision': row['revision'], 'created_at': row['created_at'], 'updated_at': row['updated_at'],
        'finished_at': row['finished_at'],
    }


def report_view(row):
    return {
        'id': row['id'], 'task_id': row['task_id'], 'run_id': row['run_id'], 'outcome': row['outcome'],
        'summary': row['summary'], 'outputs': loads(row['outputs_json'], []), 'findings': row['findings'],
        'assumptions': row['assumptions'], 'check': loads(row['check_json']), 'created_at': row['created_at'],
    }
