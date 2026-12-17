"""Local library and device backup hooks snapshot, verify, and quarantine team stores and workspaces."""
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest


class TeamBackupTests(unittest.TestCase):
    def test_local_library_backup_snapshots_and_verifies_teams_workspace_and_managed_folders(self):
        with TemporaryDirectory(ignore_cleanup_errors=True) as temp_dir:
            subprocess.run([
                sys.executable, '-B', '-c',
                """
import json, sys, uuid
from pathlib import Path
from runteams_core.application.local_application import LocalApplication
from runteams_core.storage import product_store
from runteams_core.storage.backups import library_backup
from runteams_core.teams import team_backup, team_runtime

root = Path(sys.argv[1])
data_dir = root / 'library'
backup_dir = root / 'snapshot'
app = LocalApplication(data_dir)
with app.runtime.scope():
    svc = team_runtime.services()
    created = svc.catalog.create({
        'name': '本地情报组',
        'members': [{'key': 'scout', 'name': '采集员', 'description': '搜集资料', 'instructions': '搜集并标注来源'}],
    }, operation_id=str(uuid.uuid4()))
    tkey = created['team']
    goal_id = svc.work.create_goal(tkey, '整理本周动态', operation_id=str(uuid.uuid4()))['goal_id']
    goal_task = svc.work.overview(goal_id)['task']
    chat_id = team_runtime.ensure_chat(svc.work, goal_task)
    (svc.work.workspace.goal(goal_id) / 'deliverable' / 'summary.md').write_text('# Summary\\nOK\\n', encoding='utf-8')
    svc.automations.save(tkey, {
        'name': '每周复盘',
        'goal': '整理本周动态',
        'schedule_kind': 'interval',
        'interval_sec': 3600,
        'schedule': {'timezone': 'UTC'},
        'enabled': True,
    })

manifest = library_backup.snapshot(app, backup_dir)
assert 'teams/teams.sqlite3' in manifest['files'], manifest['files']
assert any(k.endswith('deliverable/summary.md') for k in manifest['files']), manifest['files']
verified = library_backup.verify(backup_dir)
assert verified['schema'] == library_backup.SCHEMA

# Verify managed (custom=False) team folder paths rewrite to portable library:// URI and rebase cleanly
folders_path = backup_dir / 'conversation-folders' / 'folders.json'
folders_doc = json.loads(folders_path.read_text('utf-8'))
if not any(not v.get('custom') for v in folders_doc['chats'].values()):
    sample_key = next(iter(folders_doc['chats']))
    raw_dir = Path(folders_doc['chats'][sample_key]['path'])
    folders_doc['chats'][sample_key] = {'id': 'managed', 'path': str(raw_dir), 'custom': False, 'sealed': True}
    folders_path.write_text(json.dumps(folders_doc), 'utf-8')
    library_backup.folders(backup_dir, source_root=app.binding.root)
    folders_doc = json.loads(folders_path.read_text('utf-8'))
chat_paths = [v['path'] for v in folders_doc['chats'].values() if not v.get('custom')]
assert any(p.startswith('library://teams/workspace/goals/') for p in chat_paths), chat_paths
library_backup.folders(backup_dir, final_root=root / 'restored')
rebased_doc = json.loads(folders_path.read_text('utf-8'))
assert any(str(root / 'restored' / 'teams' / 'workspace' / 'goals') in v['path'] for v in rebased_doc['chats'].values())

# Restored team automations are paused until explicitly re-enabled
assert team_backup.quarantine_restored(backup_dir) is True
assert team_backup.quarantine_restored(backup_dir) is False
                """,
                temp_dir,
            ], check=True, timeout=60, env={
                **os.environ,
                'RUNTEAMS_DATA': str(Path(temp_dir) / 'library'),
                'RUNTEAMS_AUTOMATION_DISPATCH': '0',
            })


if __name__ == '__main__':
    unittest.main()
