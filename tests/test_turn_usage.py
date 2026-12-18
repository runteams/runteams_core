import unittest

from runteams_core.agents import turn_usage


class TurnUsageTest(unittest.TestCase):
    def test_counts_exclude_cache_hits_and_ignore_missing_data(self):
        seen = {}

        class Activity:
            def record_usage(self, values):
                turn_usage.add(seen, values)
        meta = {'input_tokens': 900, 'cached_input_tokens': 800, 'output_tokens': 50, 'cost_usd': 1.5}
        turn_usage.report(Activity(), meta)
        turn_usage.report(Activity(), {'input_tokens': 10, 'output_tokens': None})
        turn_usage.report(Activity(), {})
        turn_usage.report(None, meta)
        self.assertEqual(seen, {'input_tokens': 910, 'cached_input_tokens': 800, 'output_tokens': 50})
        self.assertEqual(turn_usage.tokens(seen), 160)
        self.assertEqual(turn_usage.tokens(None), 0)

    def test_codex_turn_is_the_growth_of_the_thread_total(self):
        def usage(total, last):
            names = ('inputTokens', 'cachedInputTokens', 'outputTokens')
            return {'total': dict(zip(names, total)), 'last': dict(zip(names, last))}
        turn = turn_usage.CodexTurn()
        self.assertEqual(turn.counts(), {})
        turn.update(usage((1100, 500, 30), (100, 50, 10)))
        turn.update(usage((1300, 650, 45), (200, 150, 15)))
        self.assertEqual(turn.counts(), {'input_tokens': 300, 'cached_input_tokens': 200, 'output_tokens': 25})


if __name__ == '__main__':
    unittest.main()
