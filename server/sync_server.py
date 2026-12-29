#!/usr/bin/env python3
from __future__ import annotations
"""
弦音 · Violin Trainer 3.0 轻量多端云同步服务端 (独立 SQLite WAL + FastAPI/stdlib HTTP).

设计原则:
  - 零重型依赖 (纯 Python 3.9+ 标准库即可直接运行, 内存占用 < 25 MB, 零影响同机其他业务)
  - 密码使用 PBKDF2-HMAC-SHA256 (260,000 次迭代 + 随机盐), Token 使用 HMAC-SHA256 (30 天有效)
  - 双向增量同步: 乐谱库 (MusicXML + 文件夹 + 星标 + 软删除) 与 练习日历 (每日打卡/分数/笔记)
  - 挂载路径前缀默认为 /violin-api (配合 Caddy reverse_proxy 127.0.0.1:8770 即可走现有 HTTPS)

常用命令:
  python3 sync_server.py --db /var/lib/xianyin/xianyin.db --create-user <账号> <密码>
  python3 sync_server.py --db /var/lib/xianyin/xianyin.db --host 127.0.0.1 --port 8770
"""

import argparse
import base64
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

TOKEN_TTL_SEC = 30 * 86400  # 30 days auto-login like stock-radar
PBKDF2_ITERS = 260_000


def now_ms() -> int:
    return int(time.time() * 1000)


class SyncDB:
    def __init__(self, db_path: Path):
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self.db_path = str(db_path)
        self._init_schema()
        self.secret = self._load_or_create_secret()

    def _conn(self) -> sqlite3.Connection:
        c = sqlite3.connect(self.db_path, timeout=15)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL;")
        c.execute("PRAGMA foreign_keys=ON;")
        return c

    def _init_schema(self):
        with self._conn() as c:
            c.executescript(
                """
                CREATE TABLE IF NOT EXISTS meta (
                    k TEXT PRIMARY KEY,
                    v TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    account TEXT UNIQUE NOT NULL,
                    pw_hash TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS scores (
                    user_id INTEGER NOT NULL,
                    score_id TEXT NOT NULL,
                    piece TEXT NOT NULL,
                    folder TEXT NOT NULL DEFAULT '独奏收藏',
                    starred INTEGER NOT NULL DEFAULT 0,
                    xml TEXT NOT NULL DEFAULT '',
                    meta_json TEXT NOT NULL DEFAULT '{}',
                    deleted INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL,
                    PRIMARY KEY (user_id, score_id),
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS calendar_days (
                    user_id INTEGER NOT NULL,
                    day TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    updated_at INTEGER NOT NULL,
                    PRIMARY KEY (user_id, day),
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS user_prefs (
                    user_id INTEGER PRIMARY KEY,
                    prefs_json TEXT NOT NULL DEFAULT '{}',
                    updated_at INTEGER NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );
                """
            )

    def _load_or_create_secret(self) -> bytes:
        env_sec = os.environ.get("XIANYIN_TOKEN_SECRET")
        if env_sec:
            return env_sec.encode("utf-8")
        with self._conn() as c:
            row = c.execute("SELECT v FROM meta WHERE k='token_secret'").fetchone()
            if row:
                return bytes.fromhex(row["v"])
            sec = secrets.token_bytes(32)
            c.execute("INSERT INTO meta(k, v) VALUES('token_secret', ?)", (sec.hex(),))
            return sec

    @staticmethod
    def hash_password(password: str) -> str:
        salt = secrets.token_bytes(16)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERS)
        return f"pbkdf2${PBKDF2_ITERS}${salt.hex()}${dk.hex()}"

    @staticmethod
    def verify_password(password: str, stored: str) -> bool:
        try:
            parts = stored.split("$")
            if len(parts) != 4 or parts[0] != "pbkdf2":
                return False
            iters = int(parts[1])
            salt = bytes.fromhex(parts[2])
            expected = bytes.fromhex(parts[3])
            dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iters)
            return hmac.compare_digest(dk, expected)
        except Exception:
            return False

    def create_or_update_user(self, account: str, password: str, allow_update: bool = False) -> dict:
        acc = account.strip()
        if len(acc) < 3 or len(acc) > 48:
            raise ValueError("账号长度需在 3–48 位之间")
        if len(password) < 4 or len(password) > 64:
            raise ValueError("密码长度需在 4–64 位之间")
        pw_hash = self.hash_password(password)
        ts = now_ms()
        with self._conn() as c:
            row = c.execute("SELECT id FROM users WHERE account=?", (acc,)).fetchone()
            if row:
                if not allow_update:
                    raise ValueError("该账号已存在，请直接登录")
                c.execute("UPDATE users SET pw_hash=? WHERE id=?", (pw_hash, row["id"]))
                return {"id": row["id"], "account": acc}
            cur = c.execute("INSERT INTO users(account, pw_hash, created_at) VALUES(?,?,?)", (acc, pw_hash, ts))
            return {"id": cur.lastrowid, "account": acc}

    def authenticate(self, account: str, password: str) -> dict | None:
        acc = account.strip()
        with self._conn() as c:
            row = c.execute("SELECT id, account, pw_hash FROM users WHERE account=?", (acc,)).fetchone()
            if not row or not self.verify_password(password, row["pw_hash"]):
                return None
            return {"id": row["id"], "account": row["account"]}

    def issue_token(self, user: dict) -> str:
        payload = json.dumps({"uid": user["id"], "acc": user["account"], "exp": int(time.time()) + TOKEN_TTL_SEC}, separators=(",", ":")).encode("utf-8")
        b64 = base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")
        sig = hmac.new(self.secret, b64.encode("ascii"), hashlib.sha256).hexdigest()
        return f"{b64}.{sig}"

    def verify_token(self, token: str) -> dict | None:
        try:
            b64, sig = token.split(".", 1)
            expected = hmac.new(self.secret, b64.encode("ascii"), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(sig, expected):
                return None
            pad = "=" * (-len(b64) % 4)
            data = json.loads(base64.urlsafe_b64decode(b64 + pad).decode("utf-8"))
            if data.get("exp", 0) < time.time():
                return None
            return {"id": int(data["uid"]), "account": str(data["acc"])}
        except Exception:
            return None

    def pull(self, user_id: int, since_ms: int = 0) -> dict:
        with self._conn() as c:
            scores = [
                {
                    "id": r["score_id"],
                    "piece": r["piece"],
                    "folder": r["folder"],
                    "starred": bool(r["starred"]),
                    "xml": r["xml"],
                    "meta": json.loads(r["meta_json"] or "{}"),
                    "deleted": bool(r["deleted"]),
                    "updatedAt": r["updated_at"],
                }
                for r in c.execute(
                    "SELECT score_id, piece, folder, starred, xml, meta_json, deleted, updated_at FROM scores WHERE user_id=? AND updated_at>? ORDER BY updated_at ASC",
                    (user_id, since_ms),
                )
            ]
            days = [
                {
                    "day": r["day"],
                    "payload": json.loads(r["payload_json"] or "{}"),
                    "updatedAt": r["updated_at"],
                }
                for r in c.execute(
                    "SELECT day, payload_json, updated_at FROM calendar_days WHERE user_id=? AND updated_at>? ORDER BY day ASC",
                    (user_id, since_ms),
                )
            ]
            pref_row = c.execute("SELECT prefs_json, updated_at FROM user_prefs WHERE user_id=?", (user_id,)).fetchone()
            prefs = json.loads(pref_row["prefs_json"]) if pref_row else {}
            prefs_at = pref_row["updated_at"] if pref_row else 0
            return {
                "ok": True,
                "serverTime": now_ms(),
                "scores": scores,
                "days": days,
                "prefs": prefs,
                "prefsUpdatedAt": prefs_at,
            }

    def push(self, user_id: int, payload: dict) -> dict:
        ts = now_ms()
        accepted_scores = 0
        accepted_days = 0
        with self._conn() as c:
            for s in payload.get("scores") or []:
                sid = str(s.get("id") or "").strip()
                if not sid or len(sid) > 128:
                    continue
                client_at = int(s.get("updatedAt") or ts)
                xml_str = str(s.get("xml") or "")
                if len(xml_str) > 2_500_000:
                    continue
                existing = c.execute(
                    "SELECT updated_at FROM scores WHERE user_id=? AND score_id=?", (user_id, sid)
                ).fetchone()
                if existing and existing["updated_at"] > client_at:
                    continue
                c.execute(
                    """
                    INSERT INTO scores(user_id, score_id, piece, folder, starred, xml, meta_json, deleted, updated_at)
                    VALUES(?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(user_id, score_id) DO UPDATE SET
                        piece=excluded.piece,
                        folder=excluded.folder,
                        starred=excluded.starred,
                        xml=CASE WHEN excluded.deleted=1 THEN '' ELSE excluded.xml END,
                        meta_json=excluded.meta_json,
                        deleted=excluded.deleted,
                        updated_at=excluded.updated_at
                    """,
                    (
                        user_id,
                        sid,
                        str(s.get("piece") or "未命名曲目")[:90],
                        str(s.get("folder") or "独奏收藏")[:32],
                        1 if s.get("starred") else 0,
                        "" if s.get("deleted") else xml_str,
                        json.dumps(s.get("meta") or {}, ensure_ascii=False)[:16000],
                        1 if s.get("deleted") else 0,
                        max(client_at, 1),
                    ),
                )
                accepted_scores += 1

            for d in payload.get("days") or []:
                day_key = str(d.get("day") or "").strip()
                if len(day_key) != 10:
                    continue
                client_at = int(d.get("updatedAt") or ts)
                incoming = d.get("payload") or {}
                existing = c.execute(
                    "SELECT payload_json, updated_at FROM calendar_days WHERE user_id=? AND day=?", (user_id, day_key)
                ).fetchone()
                if existing:
                    # Smart merge: combine stats & sessions by timestamp so phone + Mac practice same day never overwrite each other!
                    old_obj = json.loads(existing["payload_json"] or "{}")
                    merged = _merge_day_payload(old_obj, incoming, prefer_new=(client_at >= existing["updated_at"]))
                    new_at = max(client_at, existing["updated_at"], ts)
                    c.execute(
                        "UPDATE calendar_days SET payload_json=?, updated_at=? WHERE user_id=? AND day=?",
                        (json.dumps(merged, ensure_ascii=False), new_at, user_id, day_key),
                    )
                else:
                    c.execute(
                        "INSERT INTO calendar_days(user_id, day, payload_json, updated_at) VALUES(?,?,?,?)",
                        (user_id, day_key, json.dumps(incoming, ensure_ascii=False), max(client_at, 1)),
                    )
                accepted_days += 1

            if isinstance(payload.get("prefs"), dict):
                client_at = int(payload.get("prefsUpdatedAt") or ts)
                existing = c.execute("SELECT updated_at FROM user_prefs WHERE user_id=?", (user_id,)).fetchone()
                if not existing or client_at >= existing["updated_at"]:
                    c.execute(
                        """
                        INSERT INTO user_prefs(user_id, prefs_json, updated_at) VALUES(?,?,?)
                        ON CONFLICT(user_id) DO UPDATE SET prefs_json=excluded.prefs_json, updated_at=excluded.updated_at
                        """,
                        (user_id, json.dumps(payload["prefs"], ensure_ascii=False)[:32000], client_at),
                    )
        return {"ok": True, "serverTime": now_ms(), "acceptedScores": accepted_scores, "acceptedDays": accepted_days}


def _merge_day_payload(old: dict, new: dict, prefer_new: bool) -> dict:
    # Deduplicate stats by ISO time + piece
    seen_stats = {}
    for src in (old.get("stats") or []) + (new.get("stats") or []):
        if isinstance(src, dict):
            k = f"{src.get('time','')}|{src.get('piece','')}|{src.get('durationSec','')}"
            seen_stats[k] = src
    seen_sess = list(dict.fromkeys([*(old.get("sessions") or []), *(new.get("sessions") or [])]))
    note_old = (old.get("note") or "").strip()
    note_new = (new.get("note") or "").strip()
    note = note_new if (prefer_new and note_new) or not note_old else note_old
    return {"stats": list(seen_stats.values()), "sessions": seen_sess, "note": note}


def make_handler(db: SyncDB, prefix: str):
    pfx = prefix.rstrip("/")

    class SyncHandler(BaseHTTPRequestHandler):
        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

        def _json(self, code: int, data: dict):
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _route(self) -> tuple[str, dict]:
            parsed = urlparse(self.path)
            path = parsed.path
            if pfx and path.startswith(pfx):
                path = path[len(pfx) :] or "/"
            return path, parse_qs(parsed.query)

        def _read_json(self) -> dict:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 25 * 1024 * 1024:
                raise ValueError("请求体为空或超出 25 MB 限制")
            return json.loads(self.rfile.read(length).decode("utf-8"))

        def _user(self) -> dict | None:
            auth = self.headers.get("Authorization", "")
            if not auth.startswith("Bearer "):
                return None
            return db.verify_token(auth[7:].strip())

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self):
            route, qs = self._route()
            if route in ("/", "/health"):
                self._json(200, {"ok": True, "service": "xianyin-sync", "version": "3.0.0", "serverTime": now_ms()})
                return
            user = self._user()
            if not user:
                self._json(401, {"ok": False, "error": "登录已失效，请重新登录"})
                return
            if route == "/auth/me":
                self._json(200, {"ok": True, "account": user["account"], "serverTime": now_ms()})
                return
            if route == "/sync/pull":
                since = int((qs.get("since") or ["0"])[0] or 0)
                self._json(200, db.pull(user["id"], since))
                return
            self._json(404, {"ok": False, "error": "Not found"})

        def do_POST(self):
            route, _ = self._route()
            try:
                body = self._read_json()
            except Exception as e:
                self._json(400, {"ok": False, "error": str(e)})
                return

            if route == "/auth/register":
                try:
                    user = db.create_or_update_user(str(body.get("account") or ""), str(body.get("password") or ""), allow_update=False)
                    self._json(200, {"ok": True, "account": user["account"], "token": db.issue_token(user)})
                except ValueError as e:
                    self._json(400, {"ok": False, "error": str(e)})
                return

            if route == "/auth/login":
                user = db.authenticate(str(body.get("account") or ""), str(body.get("password") or ""))
                if not user:
                    self._json(401, {"ok": False, "error": "账号或密码错误"})
                    return
                self._json(200, {"ok": True, "account": user["account"], "token": db.issue_token(user)})
                return

            user = self._user()
            if not user:
                self._json(401, {"ok": False, "error": "请先登录同步账号"})
                return

            if route == "/sync/push":
                self._json(200, db.push(user["id"], body))
                return

            self._json(404, {"ok": False, "error": "Not found"})

        def log_message(self, fmt, *args):
            pass

    return SyncHandler


def main():
    parser = argparse.ArgumentParser(description="弦音 3.0 轻量多端云同步服务")
    parser.add_argument("--db", default="./xianyin_sync.db")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument("--prefix", default="/violin-api")
    parser.add_argument("--create-user", nargs=2, metavar=("ACCOUNT", "PASSWORD"), help="创建或重置指定账号密码")
    args = parser.parse_args()

    db = SyncDB(Path(args.db))
    if args.create_user:
        u = db.create_or_update_user(args.create_user[0], args.create_user[1], allow_update=True)
        print(json.dumps({"ok": True, "account": u["account"], "db": args.db}, ensure_ascii=False))
        return

    server = ThreadingHTTPServer((args.host, args.port), make_handler(db, args.prefix))
    print(json.dumps({"ready": True, "listen": f"http://{args.host}:{args.port}{args.prefix}", "db": args.db}, ensure_ascii=False), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
