"""A minimal pipeline source project for tests of existing pipelines."""
from runteams_core.authoring.creator_contracts import canonical, digest


def team_files(session_id, name, *, quick_questions=None, ordered=True):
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
