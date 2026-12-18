"""Model tokens a conversation turn spent, reported by the agent runners to the turn's host.

A host keeps one record per turn and saves it with the reply as `usage`.
Counts exclude cache hits: an agent re-reads its whole context on every tool
call, so counting hits would exhaust any budget without matching the cost.
"""
FIELDS = ('input_tokens', 'cached_input_tokens', 'output_tokens')


def report(activity, meta):
    """Hand one model run's counts to the turn's host, when both sides support it."""
    record = getattr(activity, 'record_usage', None)
    values = {key: meta[key] for key in FIELDS if type((meta or {}).get(key)) is int and meta[key] >= 0}
    if callable(record) and values:
        record(values)


def add(total, values):
    for key, value in values.items():
        total[key] = total.get(key, 0) + value
    return total


def tokens(usage):
    """Uncached input plus output of one saved record."""
    if not isinstance(usage, dict):
        return 0
    count = {key: usage[key] if type(usage.get(key)) is int else 0 for key in FIELDS}
    return max(0, count['input_tokens'] - count['cached_input_tokens']) + count['output_tokens']


class CodexTurn:
    """Counts one Codex turn from the thread's running totals."""

    def __init__(self):
        self.before = None
        self.total = None

    @staticmethod
    def _counts(value):
        value = value if isinstance(value, dict) else {}
        return {key: value[name] if type(value.get(name)) is int else 0 for key, name in (
            ('input_tokens', 'inputTokens'), ('cached_input_tokens', 'cachedInputTokens'),
            ('output_tokens', 'outputTokens'))}

    def update(self, usage):
        if not isinstance(usage, dict) or not isinstance(usage.get('total'), dict):
            return
        self.total = self._counts(usage['total'])
        if self.before is None:
            last = self._counts(usage.get('last'))
            self.before = {key: self.total[key] - last[key] for key in self.total}

    def counts(self):
        if self.total is None:
            return {}
        return {key: max(0, self.total[key] - self.before[key]) for key in self.total}
