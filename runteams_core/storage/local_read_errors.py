"""Local SQLite error classification and public read failures."""
import logging
import sqlite3
import time


def read_failure(error):
    if sqlite_busy(error):
        return {'error': '本机数据库正忙，请稍后重新读取。', 'code': 'local_storage_busy'}, 503
    code = getattr(error, 'sqlite_errorcode', None)
    full = (isinstance(code, int) and code & 0xff == sqlite3.SQLITE_FULL
            or code is None and str(error).lower() == 'database or disk is full')
    if full:
        return {'error': '本机存储空间不足，暂时无法读取资料。请释放磁盘空间后重试。',
                'code': 'local_storage_full'}, 507
    return {'error': '暂时无法读取本机资料。请检查磁盘空间和文件访问权限后重试。',
            'code': 'local_storage_read_failed'}, 503


def sqlite_busy(error):
    code = getattr(error, 'sqlite_errorcode', None)
    return (isinstance(error, sqlite3.OperationalError) and isinstance(code, int)
            and code & 0xff == sqlite3.SQLITE_BUSY)

def log_slow_write(store, acquired_at):
    """Show the owning call path on release without logging SQL or its parameters."""
    if acquired_at is not None:
        elapsed = time.monotonic() - acquired_at
        if elapsed >= 5:
            logging.getLogger(__name__).warning(
                "Slow SQLite write transaction in %s (%.1fs)", store, elapsed, stack_info=True)
