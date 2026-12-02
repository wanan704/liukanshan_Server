import sqlite3
import threading
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_DB_PATH = (
    Path(__file__).resolve().parents[2] / "data" / "device_memos.db"
)
MAX_MEMOS_PER_DEVICE = 100
MAX_CONTENT_LENGTH = 1000


class MemoStoreError(Exception):
    pass


class MemoValidationError(MemoStoreError, ValueError):
    pass


class MemoLimitError(MemoStoreError):
    pass


class MemoStore:
    def __init__(self, db_path=DEFAULT_DB_PATH):
        self.db_path = Path(db_path)
        self._init_lock = threading.Lock()
        self._initialized = False

    def _connect(self):
        conn = sqlite3.connect(str(self.db_path), timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 5000")
        conn.execute("PRAGMA journal_mode = WAL")
        return conn

    def _ensure_initialized(self):
        if self._initialized:
            return
        with self._init_lock:
            if self._initialized:
                return
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
            with closing(self._connect()) as conn:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS device_memos (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        device_id TEXT NOT NULL,
                        content TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS idx_device_memos_device_created
                    ON device_memos(device_id, created_at DESC, id DESC);
                    """
                )
            self._initialized = True

    @staticmethod
    def _device_id(device_id):
        if not isinstance(device_id, str) or not device_id.strip():
            raise MemoValidationError("设备ID缺失")
        return device_id.strip()

    @staticmethod
    def _memo_id(memo_id):
        if isinstance(memo_id, bool):
            raise MemoValidationError("备忘录ID无效")
        if isinstance(memo_id, str):
            if not memo_id.isdigit():
                raise MemoValidationError("备忘录ID无效")
            memo_id = int(memo_id)
        if not isinstance(memo_id, int) or memo_id <= 0:
            raise MemoValidationError("备忘录ID无效")
        return memo_id

    def list(self, device_id):
        device_id = self._device_id(device_id)
        self._ensure_initialized()
        with closing(self._connect()) as conn:
            rows = conn.execute(
                """
                SELECT id, content, created_at
                FROM device_memos
                WHERE device_id = ?
                ORDER BY created_at DESC, id DESC
                """,
                (device_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def add(self, device_id, content):
        device_id = self._device_id(device_id)
        if not isinstance(content, str):
            raise MemoValidationError("备忘录内容必须是字符串")
        content = content.strip()
        if not content:
            raise MemoValidationError("备忘录内容不能为空")
        if len(content) > MAX_CONTENT_LENGTH:
            raise MemoValidationError("备忘录内容不能超过1000个字符")

        self._ensure_initialized()
        created_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        with closing(self._connect()) as conn:
            with conn:
                conn.execute("BEGIN IMMEDIATE")
                count = conn.execute(
                    "SELECT COUNT(*) FROM device_memos WHERE device_id = ?",
                    (device_id,),
                ).fetchone()[0]
                if count >= MAX_MEMOS_PER_DEVICE:
                    raise MemoLimitError("备忘录数量已达上限，每台设备最多100条")
                cursor = conn.execute(
                    """
                    INSERT INTO device_memos(device_id, content, created_at)
                    VALUES (?, ?, ?)
                    """,
                    (device_id, content, created_at),
                )
                memo_id = cursor.lastrowid
        return {"id": memo_id, "content": content, "created_at": created_at}

    def delete(self, device_id, memo_id):
        device_id = self._device_id(device_id)
        memo_id = self._memo_id(memo_id)
        self._ensure_initialized()
        with closing(self._connect()) as conn:
            with conn:
                cursor = conn.execute(
                    "DELETE FROM device_memos WHERE device_id = ? AND id = ?",
                    (device_id, memo_id),
                )
        return cursor.rowcount > 0

    list_memos = list
    add_memo = add
    delete_memo = delete


memo_store = MemoStore()
