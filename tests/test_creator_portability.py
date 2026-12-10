import pytest

from runteams_core.authoring.compilation.creator_portability import check_portability
from runteams_core.authoring.creator_contracts import CreatorContractError

EMPLOYEES = {'e.json': {'soul_file': 'soul.md', 'skill_dirs': ['skills/a']}}


def _files(skill):
    return {'soul.md': b'ok', 'skills/a/SKILL.md': skill.encode()}


@pytest.mark.parametrize('text', [
    '运行 /Users/mac/x/.venv/bin/agent-reach read',
    '使用本机已安装的 agent-reach CLI',
    '先 pip install agent-reach',
    '用 `which ffmpeg` 定位',
    '/opt/homebrew/bin/ffmpeg',
])
def test_host_bound_skill_is_rejected(text):
    with pytest.raises(CreatorContractError) as error:
        check_portability(_files(text), EMPLOYEES)
    assert error.value.code == 'non_portable_asset'


def test_self_contained_skill_passes():
    check_portability(_files('调用内置 MCP 工具 reach_search 检索。'), EMPLOYEES)
