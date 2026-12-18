import json
import tempfile
import unittest
import uuid
from pathlib import Path

from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_definition, team_dispatch, team_prompts, team_tools
from runteams_core.teams.team_store import TeamStore
from runteams_core.teams.team_work import TeamWork
from runteams_core.teams.team_workspace import TeamWorkspace

SEO = team_definition.validate({
    'key': 'claude-seo', 'name': 'SEO team',
    'lead': {'name': 'SEO lead', 'instructions': 'Pick specialists by business type.'},
    'members': [
        {'key': key, 'name': key, 'description': key + ' specialist'}
        for key in ('technical', 'content', 'schema', 'geo', 'performance', 'local')
    ],
    'playbooks': [{'key': 'full-audit', 'name': 'Full audit', 'text': 'Crawl once, fan out, score.',
                   'checks': [{'key': 'deliverable', 'argv': ['validate']},
                              {'key': 'findings', 'argv': ['findings']}]}],
    'limits': {'max_parallel': 4, 'max_rounds': 6},
})


def op():
    return str(uuid.uuid4())


class TeamCoreTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        self.checks = []

        def checker(spec, task, goal_dir):
            self.checks.append(spec['key'])
            if spec['key'] == 'deliverable':
                path = goal_dir / 'deliverable' / 'audit-data.json'
                ok = path.is_file() and 'health_score' in json.loads(path.read_text())
                return {'passed': ok, 'output': '' if ok else 'audit-data.json missing health_score'}
            return {'passed': True, 'output': ''}

        self.work = TeamWork(TeamStore(root / 'teams.sqlite3', {'library': 'test'}),
                             lambda key: SEO, TeamWorkspace(root / 'workspace'), checker)

    def tearDown(self):
        self.directory.cleanup()

    def write(self, goal_id, relative, text='x'):
        path = self.work.workspace.goal(goal_id) / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return relative

    def status(self, task_id):
        return self.work.overview(task_id)['task']['status']

    def claim(self, limit=8):
        return {item['task']['id']: item for item in team_dispatch.claim(self.work, limit)}

    def lead_tool(self, run_id, **arguments):
        return team_tools.lead(self.work, run_id, arguments)

    def member_tool(self, run_id, **arguments):
        return team_tools.member(self.work, run_id, arguments)

    def test_board_keeps_member_activity_and_only_attributes_explicit_questions(self):
        goal = self.work.create_goal('claude-seo', 'Check links', operation_id=op())['goal_id']
        run = self.claim()[goal]['run_id']
        result = self.lead_tool(run, operation='delegate', summary='Found 36 projects. Checking links.',
                                operation_id=op(), tasks=[
                                    {'member': 'technical', 'title': 'Check links', 'brief': 'Check all URLs'},
                                    {'member': 'content', 'title': 'Review', 'brief': 'Read the pages'}])
        child = result['tasks'][0]['task_id']
        with self.assertRaises(ContractError):
            self.lead_tool(run, operation='ask_user', task_id=goal, questions=[{'prompt': 'Keep it?'}])
        question = self.lead_tool(run, operation='ask_user', task_id=child, questions=[{'prompt': 'Keep it?'}])
        team_dispatch.finish(self.work, run)
        self.claim()
        row, = self.work.goals('claude-seo', board=True)
        self.assertNotIn('brief', row)
        self.assertEqual(row['progress_summary'], 'Found 36 projects. Checking links.')
        self.assertEqual(row['question'], 'Keep it?')
        self.assertEqual(row['question_task_ids'], [child])
        self.assertEqual(row['progress']['working'], 2)
        self.work.answer(question['question_id'], {'0': 'Yes'}, operation_id=op())
        row, = self.work.goals('claude-seo')
        self.assertEqual((row['question'], row['question_task_ids']), ('', []))
        self.work.pause_goal(goal)
        self.assertEqual(self.work.goals('claude-seo')[0]['paused'], 'user')

    def test_scoped_board_includes_older_goals_and_delivery_but_not_after_reopen(self):
        goal = self.work.create_goal('claude-seo', 'Weekly review', operation_id=op())['goal_id']
        run = self.claim()[goal]['run_id']
        path = self.write(goal, 'deliverable/review.md')
        self.lead_tool(run, operation='complete', summary='Ready', outputs=[path], operation_id=op())
        team_dispatch.finish(self.work, run)
        self.work.create_goal('claude-seo', 'Later', operation_id=op())
        self.assertEqual(len(self.work.goals('claude-seo', limit=1)), 1)
        rows = self.work.goals('claude-seo', limit=1, board=True)
        self.assertEqual(len(rows), 2)
        self.assertEqual((rows[1]['progress_summary'], rows[1]['delivery']), ('Ready', path))
        self.work.message(goal, 'Add sources', operation_id=op())
        row = self.work.goals('claude-seo', board=True)[1]
        self.assertEqual((row['progress_summary'], row['delivery']), ('', ''))

    def test_goal_list_carries_member_tasks_for_the_board(self):
        goal = self.work.create_goal('claude-seo', '审计 example.com', operation_id=op())['goal_id']
        lead_run = self.claim()[goal]['run_id']
        self.lead_tool(lead_run, operation='delegate', operation_id=op(), tasks=[
            {'ref': 'a', 'member': 'technical', 'title': 'tech', 'brief': 'b'},
            {'ref': 'b', 'member': 'content', 'title': 'content', 'brief': 'b'}])
        team_dispatch.finish(self.work, lead_run)
        row = self.work.goals('claude-seo')[0]
        self.assertEqual([c['owner_key'] for c in row['children']], ['technical', 'content'])
        self.assertEqual(row['progress']['pending'], 2)
        self.assertIsNone(row['children'][0]['outcome'])

    def test_task_turns_show_the_users_words_and_team_events_instead_of_wake_prompts(self):
        goal = self.work.create_goal('claude-seo', '审计 example.com', operation_id=op())['goal_id']
        claimed = self.claim()[goal]
        prompt = team_prompts.wake_message(self.work, claimed)
        self.work.record_prompt(claimed['run_id'], prompt)
        created = self.lead_tool(claimed['run_id'], operation='delegate', operation_id=op(), tasks=[
            {'ref': 'a', 'member': 'technical', 'title': '技术检查', 'brief': 'b'}])
        team_dispatch.finish(self.work, claimed['run_id'])
        member = self.claim()[created['tasks'][0]['task_id']]
        self.member_tool(member['run_id'], operation='submit', outcome='complete', summary='ok')
        team_dispatch.finish(self.work, member['run_id'])
        self.work.message(goal, '顺便看看移动端', operation_id=op())
        second = self.claim()[goal]
        self.work.record_prompt(second['run_id'], team_prompts.wake_message(self.work, second))
        turns = team_prompts.turns(self.work, goal)
        self.assertEqual(turns[0]['prompt'], prompt)
        self.assertEqual(turns[0]['display'], [{'kind': 'user', 'text': '审计 example.com'}])
        self.assertEqual(turns[1]['display'], [{'kind': 'note', 'text': '成员已汇报：技术检查'},
                                               {'kind': 'user', 'text': '顺便看看移动端'}])

    def test_full_audit_fans_out_waits_once_and_finishes_with_a_checked_deliverable(self):
        goal = self.work.create_goal('claude-seo', '审计 example.com', operation_id=op())['goal_id']
        runs = self.claim()
        self.assertEqual(list(runs), [goal])
        lead_run = runs[goal]['run_id']
        self.assertIn('New goal from the user', team_prompts.wake_message(self.work, runs[goal]))
        self.lead_tool(lead_run, operation='plan', acceptance=['7 categories scored', 'validated audit-data.json'],
                       playbook='full-audit')
        self.write(goal, 'shared/raw/crawl-summary.json', '{}')
        created = self.lead_tool(lead_run, operation='delegate', operation_id=op(), tasks=[
            {'ref': key, 'member': key, 'title': key + ' audit',
             'brief': 'Read shared/raw/. Write findings to your folder.'}
            for key in ('technical', 'content', 'schema', 'geo', 'performance', 'local')])['tasks']
        ids = {item['member']: item['task_id'] for item in created}
        team_dispatch.finish(self.work, lead_run, tokens=1000)
        self.assertEqual(self.status(goal), 'waiting')

        first = self.claim(limit=8)
        self.assertEqual(len(first), 4, 'goal concurrency caps parallel members')
        for member, task_id in ids.items():
            if task_id not in first:
                continue
            run = first[task_id]['run_id']
            self.assertEqual(self.member_tool(run, operation='read')['task']['id'], task_id)
            output = self.write(goal, 'tasks/{}/findings.md'.format(task_id))
            outcome = 'partial' if member == 'performance' else 'complete'
            self.member_tool(run, operation='submit', outcome=outcome, summary=member + ' done', outputs=[output])
            team_dispatch.finish(self.work, run)

        # A partial result wakes the lead immediately, alongside the queued members.
        second = self.claim(limit=8)
        if ids['performance'] in first:
            self.assertIn(goal, second)
            self.assertIn('reported a problem', team_prompts.wake_message(self.work, second[goal]))
            team_dispatch.finish(self.work, second.pop(goal)['run_id'])
        for task_id, item in second.items():
            output = self.write(goal, 'tasks/{}/findings.md'.format(task_id))
            self.member_tool(item['run_id'], operation='submit', outcome='complete', summary='ok', outputs=[output])
            team_dispatch.finish(self.work, item['run_id'])

        third = self.claim()
        self.assertEqual(list(third), [goal], 'one wake once everything has reported')
        message = team_prompts.wake_message(self.work, third[goal])
        self.assertIn('Delegated work has reported', message)
        lead_run = third[goal]['run_id']
        self.assertEqual(len(self.lead_tool(lead_run, operation='overview')['children']), 6)
        self.lead_tool(lead_run, operation='reopen', task_id=ids['content'],
                       feedback='Company name contradicts geo findings; verify.')
        with self.assertRaisesRegex(ContractError, '未完成的任务'):
            self.lead_tool(lead_run, operation='complete', summary='too early')
        team_dispatch.finish(self.work, lead_run)

        rework = self.claim()
        self.assertEqual(list(rework), [ids['content']])
        self.assertIn('reopened your task', team_prompts.wake_message(self.work, rework[ids['content']]))
        self.member_tool(rework[ids['content']]['run_id'], operation='submit', outcome='complete', summary='fixed')
        team_dispatch.finish(self.work, rework[ids['content']]['run_id'])
        self.assertEqual(len(self.work.report(ids['content'])), 2)

        final = self.claim()
        lead_run = final[goal]['run_id']
        self.write(goal, 'deliverable/audit-data.json', '{}')
        with self.assertRaisesRegex(ContractError, '交付检查没有通过'):
            self.lead_tool(lead_run, operation='complete', summary='Audit ready',
                           outputs=['deliverable/audit-data.json'])
        self.write(goal, 'deliverable/audit-data.json', '{"health_score": 71}')
        self.lead_tool(lead_run, operation='complete', summary='Audit ready', outputs=['deliverable/audit-data.json'])
        team_dispatch.finish(self.work, lead_run)
        self.assertEqual(self.status(goal), 'done')
        self.assertEqual(self.checks, ['deliverable', 'deliverable'])
        self.assertEqual(self.claim(), {})

    def start_goal_with(self, tasks):
        goal = self.work.create_goal('claude-seo', 'request', operation_id=op())['goal_id']
        run = self.claim()[goal]['run_id']
        created = self.lead_tool(run, operation='delegate', operation_id=op(), tasks=tasks)['tasks']
        team_dispatch.finish(self.work, run)
        return goal, {item['ref']: item['task_id'] for item in created}

    def test_dependent_task_starts_after_its_prerequisite_reports(self):
        goal, ids = self.start_goal_with([
            {'ref': 'a', 'member': 'content', 'title': 'metadata', 'brief': 'b'},
            {'ref': 'b', 'member': 'schema', 'title': 'fix kit', 'brief': 'b', 'depends_on': ['a']}])
        runs = self.claim()
        self.assertEqual(list(runs), [ids['a']])
        self.member_tool(runs[ids['a']]['run_id'], operation='submit', outcome='complete', summary='rows ready')
        team_dispatch.finish(self.work, runs[ids['a']]['run_id'])
        runs = self.claim()
        self.assertEqual(list(runs), [ids['b']])
        read = self.member_tool(runs[ids['b']]['run_id'], operation='read')
        self.assertEqual(read['prerequisites'][0]['report']['summary'], 'rows ready')

    def test_silent_member_gets_one_correction_then_a_failed_report_reaches_the_lead(self):
        goal, ids = self.start_goal_with([{'ref': 'a', 'member': 'geo', 'title': 't', 'brief': 'b'},
                                          {'ref': 'b', 'member': 'local', 'title': 't', 'brief': 'b'}])
        runs = self.claim()
        team_dispatch.finish(self.work, runs[ids['a']]['run_id'])
        self.member_tool(runs[ids['b']]['run_id'], operation='submit', outcome='complete', summary='ok')
        team_dispatch.finish(self.work, runs[ids['b']]['run_id'])
        retry = self.claim()
        self.assertIn('without submitting a report', team_prompts.wake_message(self.work, retry[ids['a']]))
        team_dispatch.finish(self.work, retry[ids['a']]['run_id'])
        self.assertEqual(self.work.report(ids['a'])[0]['outcome'], 'failed')
        lead = self.claim()[goal]
        kinds = [item['kind'] for item in lead['items']]
        self.assertEqual(kinds, ['child_problem', 'children_done'])

    def test_problem_report_and_group_completion_share_one_lead_run(self):
        goal, ids = self.start_goal_with([{'ref': 'a', 'member': 'performance', 'title': 't', 'brief': 'b'},
                                          {'ref': 'b', 'member': 'local', 'title': 't', 'brief': 'b'}])
        runs = self.claim()
        self.member_tool(runs[ids['a']]['run_id'], operation='submit', outcome='partial', summary='no field data')
        team_dispatch.finish(self.work, runs[ids['a']]['run_id'])
        self.member_tool(runs[ids['b']]['run_id'], operation='submit', outcome='complete', summary='ok')
        team_dispatch.finish(self.work, runs[ids['b']]['run_id'])
        lead = self.claim()[goal]
        self.assertEqual([item['kind'] for item in lead['items']], ['child_problem', 'children_done'])
        message = team_prompts.wake_message(self.work, lead)
        self.assertIn('no field data', message)
        self.assertIn('Delegated work has reported', message)
        team_dispatch.finish(self.work, lead['run_id'])
        self.assertEqual(self.claim()[goal]['items'][0]['kind'], 'idle', 'nothing is delivered twice')

    def test_transport_errors_retry_twice_before_settling(self):
        goal, ids = self.start_goal_with([{'ref': 'a', 'member': 'geo', 'title': 't', 'brief': 'b'}])
        for _ in range(2):
            run = self.claim()[ids['a']]
            self.assertEqual(run['items'][0]['kind'], 'assigned' if _ == 0 else 'retry')
            team_dispatch.finish(self.work, run['run_id'], error='connection reset')
        run = self.claim()[ids['a']]
        self.assertEqual(run['items'][0]['kind'], 'retry')
        self.member_tool(run['run_id'], operation='submit', outcome='complete', summary='ok')
        team_dispatch.finish(self.work, run['run_id'])
        self.assertEqual(self.status(ids['a']), 'done')

    def test_outputs_must_be_inside_the_task_folder(self):
        goal, ids = self.start_goal_with([{'ref': 'a', 'member': 'geo', 'title': 't', 'brief': 'b'}])
        run = self.claim()[ids['a']]['run_id']
        self.write(goal, 'shared/raw/x.json')
        with self.assertRaisesRegex(ContractError, '自己目录'):
            self.member_tool(run, operation='submit', outcome='complete', summary='s', outputs=['shared/raw/x.json'])
        with self.assertRaisesRegex(ContractError, '路径无效'):
            self.member_tool(run, operation='submit', outcome='complete', summary='s', outputs=['../escape'])
        with self.assertRaisesRegex(ContractError, '不存在'):
            self.member_tool(run, operation='submit', outcome='complete', summary='s',
                             outputs=['tasks/{}/none.md'.format(ids['a'])])

    def test_member_delivery_check_can_reject_then_accept_as_partial(self):
        self.checks.clear()
        work = self.work
        original = work.checker
        work.checker = lambda spec, task, goal_dir: {'passed': False, 'output': 'schema invalid'}
        goal = work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        run = self.claim()[goal]['run_id']
        self.lead_tool(run, operation='plan', playbook='full-audit')
        task = self.lead_tool(run, operation='delegate', operation_id=op(), tasks=[
            {'member': 'schema', 'title': 't', 'brief': 'b', 'check': 'findings'}])['tasks'][0]['task_id']
        team_dispatch.finish(self.work, run)
        member_run = self.claim()[task]['run_id']
        with self.assertRaisesRegex(ContractError, '第 1 次'):
            self.member_tool(member_run, operation='submit', outcome='complete', summary='s')
        result = self.member_tool(member_run, operation='submit', outcome='complete', summary='s')
        self.assertEqual(result['outcome'], 'partial')
        self.assertIn('schema invalid', self.work.report(task)[0]['findings'])
        work.checker = original

    def test_round_limit_pauses_the_goal_until_the_user_resumes(self):
        goal = self.work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        for _ in range(6):
            run = self.claim()[goal]['run_id']
            self.lead_tool(run, operation='ask_user', questions=[{'prompt': 'Which domain?'}])
            team_dispatch.finish(self.work, run)
            question = self.work.overview(goal)['questions'][-1]['id']
            self.work.answer(question, {'0': 'example.com'}, operation_id=op())
        self.assertEqual(self.claim(), {})
        self.assertEqual(self.work.overview(goal)['goal']['paused'], 'rounds')
        self.work.resume_goal(goal, extra_rounds=2)
        run = self.claim()[goal]
        self.assertEqual([item['kind'] for item in run['items']], ['user_reply', 'resumed'])

    def test_user_pause_stops_new_runs_and_a_message_to_the_lead_resumes(self):
        goal = self.work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        run = self.claim()[goal]['run_id']
        self.work.pause_goal(goal)
        self.assertTrue(self.work.goal_paused(goal))
        team_dispatch.finish(self.work, run, error='canceled')
        self.assertEqual(self.claim(), {})
        self.assertEqual(self.work.overview(goal)['goal']['paused'], 'user')
        self.work.message(goal, 'carry on', operation_id=op())
        self.assertFalse(self.work.goal_paused(goal))
        self.assertIn(goal, self.claim())

    def test_question_waits_for_the_user_and_the_answer_wakes_the_lead(self):
        goal = self.work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        run = self.claim()[goal]['run_id']
        question = self.lead_tool(run, operation='ask_user', questions=[{'prompt': 'Staging header?'}])['question_id']
        team_dispatch.finish(self.work, run)
        self.assertEqual(self.work.overview(goal)['task']['waiting'], {'kind': 'user', 'question_id': question})
        self.assertEqual(self.claim(), {})
        self.work.answer(question, {'0': 'X-Auth: 1'}, operation_id=op())
        self.assertIn('answered your questions', team_prompts.wake_message(self.work, self.claim()[goal]))

    def test_idle_lead_is_nudged_once_then_marked_stalled(self):
        goal = self.work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        team_dispatch.finish(self.work, self.claim()[goal]['run_id'])
        nudge = self.claim()[goal]
        self.assertEqual(nudge['items'][0]['kind'], 'idle')
        team_dispatch.finish(self.work, nudge['run_id'])
        self.assertEqual(self.work.overview(goal)['task']['waiting'], {'kind': 'stalled'})

    def test_user_message_reopens_a_finished_goal(self):
        goal = self.work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        run = self.claim()[goal]['run_id']
        self.lead_tool(run, operation='complete', summary='done')
        team_dispatch.finish(self.work, run)
        self.assertEqual(self.status(goal), 'done')
        self.work.message(goal, 'Now build the schema fixes.', operation_id=op())
        self.assertEqual(self.claim()[goal]['items'][0]['kind'], 'message')

    def test_cancel_cascades_and_releases_the_waiting_lead(self):
        goal, ids = self.start_goal_with([{'ref': 'a', 'member': 'geo', 'title': 't', 'brief': 'b'}])
        self.work.cancel(ids['a'], 'not needed')
        self.assertEqual(self.status(ids['a']), 'canceled')
        self.assertEqual(self.claim()[goal]['items'][0]['kind'], 'children_done')

    def test_operations_replay_and_reject_changed_requests(self):
        operation = op()
        first = self.work.create_goal('claude-seo', 'r', operation_id=operation)
        self.assertEqual(self.work.create_goal('claude-seo', 'r', operation_id=operation), first)
        with self.assertRaisesRegex(ContractError, '不同的请求'):
            self.work.create_goal('claude-seo', 'other', operation_id=operation)

    def test_tools_reject_a_finished_run(self):
        goal = self.work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        run = self.claim()[goal]['run_id']
        team_dispatch.finish(self.work, run)
        with self.assertRaisesRegex(ContractError, '已经结束'):
            self.lead_tool(run, operation='delegate', tasks=[{'member': 'geo', 'title': 't', 'brief': 'b'}])

    def test_interrupted_runs_recover_with_a_retry(self):
        goal = self.work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        self.claim()
        team_dispatch.recover(self.work)
        self.assertEqual(self.claim()[goal]['items'][0]['kind'], 'retry')

    def test_tokens_are_recorded_per_task_and_member(self):
        goal = self.work.create_goal('claude-seo', 'r', operation_id=op())['goal_id']
        lead = self.claim()[goal]['run_id']
        members = [item['key'] for item in SEO['members'][:2]]
        self.work.delegate(lead, [{'member': key, 'title': key, 'brief': 'b'} for key in members])
        team_dispatch.finish(self.work, lead, tokens=1000)
        for count, claimed in enumerate(sorted(self.claim().values(), key=lambda item: item['task']['id']), 1):
            team_dispatch.finish(self.work, claimed['run_id'], tokens=count * 100)
        overview = self.work.overview(goal)
        self.assertEqual((overview['tokens'], overview['task']['tokens']), (1300, 1000))
        self.assertEqual([child['tokens'] for child in overview['children']], [100, 200])
        self.assertEqual(self.work.member_tokens('claude-seo'), {'lead': 1000, members[0]: 100, members[1]: 200})

    def test_definition_rejects_duplicates_and_bad_limits(self):
        with self.assertRaisesRegex(ContractError, '重复'):
            team_definition.validate({'key': 'a', 'name': 'A', 'members': [
                {'key': 'x', 'name': 'x', 'description': 'x'}, {'key': 'x', 'name': 'x', 'description': 'x'}]})
        with self.assertRaisesRegex(ContractError, '超出范围'):
            team_definition.validate({'key': 'a', 'name': 'A', 'limits': {'max_parallel': 99},
                                      'members': [{'key': 'x', 'name': 'x', 'description': 'x'}]})



class MarketRentalTest(unittest.TestCase):
    def work(self, expires_at):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        definition = {**SEO, 'market': {'listing_id': 'seo', 'version': '1.0.0', 'author_id': 'a', 'expires_at': expires_at}}
        return TeamWork(TeamStore(root / 'teams.sqlite3', {'library': 'test'}), lambda key: definition,
                        TeamWorkspace(root / 'workspace'), lambda *a: {'passed': True})

    def test_a_rented_team_stops_taking_goals_when_the_rental_ends(self):
        with self.assertRaises(ContractError) as error:
            self.work('2000-01-01T00:00:00Z').create_goal('claude-seo', 'audit', operation_id=str(uuid.uuid4()))
        self.assertIn('租用已到期', str(error.exception))
        self.assertTrue(self.work('2999-01-01T00:00:00Z').create_goal('claude-seo', 'audit', operation_id=str(uuid.uuid4()))['goal_id'])
        self.assertTrue(self.work(None).create_goal('claude-seo', 'audit', operation_id=str(uuid.uuid4()))['goal_id'])


if __name__ == '__main__':
    unittest.main()
