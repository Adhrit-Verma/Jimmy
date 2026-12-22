"""SQLite + FTS5 store for the context bus.

Schema follows AMBIENT_LAYER.md. Note what is absent: no `faces` table and no
`people` table. That is deliberate and must stay that way -- see Stage 1b.
"""
from __future__ import annotations

import json
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Iterable

from jimmy import vault

# `evidence` is declared TEXT rather than the spec's JSON: SQLite gives an
# unrecognised type name NUMERIC affinity, which would coerce numeric-looking
# payloads. Content is still JSON.
SCHEMA = """
CREATE TABLE IF NOT EXISTS capture_windows (
    id TEXT PRIMARY KEY, opened_at INT NOT NULL, closed_at INT, kind TEXT
);
CREATE TABLE IF NOT EXISTS frames (
    id INTEGER PRIMARY KEY, ts INT NOT NULL,
    window_id TEXT REFERENCES capture_windows(id),
    app TEXT, title TEXT, thumb_path TEXT, face_count INT DEFAULT 0
);
CREATE TABLE IF NOT EXISTS text_blocks (
    id INTEGER PRIMARY KEY,
    frame_id INT REFERENCES frames(id) ON DELETE CASCADE,
    source TEXT NOT NULL, text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audio_segments (
    id INTEGER PRIMARY KEY, ts_start INT NOT NULL, ts_end INT NOT NULL,
    window_id TEXT REFERENCES capture_windows(id),
    source TEXT NOT NULL, speaker_ord INT, text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY, ts INT NOT NULL, type TEXT NOT NULL,
    line TEXT NOT NULL, evidence TEXT, state TEXT DEFAULT 'shown'
);
CREATE TABLE IF NOT EXISTS embeddings (
    id INTEGER PRIMARY KEY, ref INT NOT NULL, ts INT NOT NULL,
    model TEXT NOT NULL, chunk TEXT NOT NULL, vec BLOB NOT NULL
);
-- D32: dates seen on screen or heard that a local model agreed are deadlines.
-- `key` (normalised text + due day) keeps the same deadline from being stored twice.
CREATE TABLE IF NOT EXISTS deadlines (
    id INTEGER PRIMARY KEY, seen_ts INT NOT NULL, due_ts INT NOT NULL,
    text TEXT NOT NULL, key TEXT NOT NULL UNIQUE, ref INT, state TEXT DEFAULT 'new'
);
CREATE INDEX IF NOT EXISTS ix_emb_ref ON embeddings(ref);
CREATE INDEX IF NOT EXISTS ix_emb_ts ON embeddings(ts);
CREATE INDEX IF NOT EXISTS ix_frames_ts ON frames(ts);
CREATE INDEX IF NOT EXISTS ix_frames_window ON frames(window_id);
CREATE INDEX IF NOT EXISTS ix_text_frame ON text_blocks(frame_id);
CREATE INDEX IF NOT EXISTS ix_audio_ts ON audio_segments(ts_start);
"""

# External-content FTS5: the index stores no copy of the text, triggers keep it
# in step with the base table. Same three triggers for each indexed table.
_FTS = """
CREATE VIRTUAL TABLE IF NOT EXISTS {fts} USING fts5(
    text, content='{tbl}', content_rowid='id', tokenize='porter unicode61'
);
CREATE TRIGGER IF NOT EXISTS {tbl}_ai AFTER INSERT ON {tbl} BEGIN
    INSERT INTO {fts}(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS {tbl}_ad AFTER DELETE ON {tbl} BEGIN
    INSERT INTO {fts}({fts}, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER IF NOT EXISTS {tbl}_au AFTER UPDATE ON {tbl} BEGIN
    INSERT INTO {fts}({fts}, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO {fts}(rowid, text) VALUES (new.id, new.text);
END;
"""

INDEXED = (("text_blocks", "text_fts"), ("audio_segments", "audio_fts"))


def now_ms() -> int:
    return int(time.time() * 1000)


class Store:
    """Thread-safe enough: one connection behind one lock.

    ponytail: single global write lock. Writes are a handful per second at most,
    so contention is not real yet. Split per-table or move to a writer thread only
    if a profile says the lock is the bottleneck.
    """

    def __init__(self, path: str | Path = ":memory:"):
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self.generation = 0              # D40: bumped when rows are deleted (forget)
        self.conn = vault.connect(self.path)      # D82: encrypted at rest
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self.conn.execute("PRAGMA foreign_keys=ON")
        with self._lock:
            self.conn.executescript(SCHEMA)
            for tbl, fts in INDEXED:
                self.conn.executescript(_FTS.format(tbl=tbl, fts=fts))
            # D32: columns added after first release; older databases get them here.
            for tbl, col in (("frames", "url TEXT"), ("cards", "app TEXT")):
                if col.split()[0] not in {r[1] for r in self.conn.execute(f"PRAGMA table_info({tbl})")}:
                    self.conn.execute(f"ALTER TABLE {tbl} ADD COLUMN {col}")
            self.conn.commit()

    # --- writes ----------------------------------------------------------
    def _write(self, sql: str, args: Iterable[Any]) -> int:
        with self._lock:
            cur = self.conn.execute(sql, tuple(args))
            self.conn.commit()
            return cur.lastrowid

    def open_window(self, kind: str = "app", ts: int | None = None) -> str:
        wid = uuid.uuid4().hex
        self._write(
            "INSERT INTO capture_windows(id, opened_at, kind) VALUES (?,?,?)",
            (wid, ts or now_ms(), kind),
        )
        return wid

    def close_window(self, window_id: str, ts: int | None = None) -> None:
        self._write(
            "UPDATE capture_windows SET closed_at=? WHERE id=? AND closed_at IS NULL",
            (ts or now_ms(), window_id),
        )

    def add_frame(self, window_id, app, title, thumb_path=None, face_count=0, ts=None, url=None) -> int:
        return self._write(
            "INSERT INTO frames(ts, window_id, app, title, thumb_path, face_count, url)"
            " VALUES (?,?,?,?,?,?,?)",
            (ts or now_ms(), window_id, app, title, thumb_path, face_count, url),
        )

    def add_text(self, frame_id: int, source: str, text: str) -> int | None:
        text = (text or "").strip()
        if not text:
            return None
        return self._write(
            "INSERT INTO text_blocks(frame_id, source, text) VALUES (?,?,?)",
            (frame_id, source, text),
        )

    def add_audio(self, ts_start, ts_end, source, text, window_id=None, speaker_ord=None) -> int | None:
        text = (text or "").strip()
        if not text:
            return None
        return self._write(
            "INSERT INTO audio_segments(ts_start, ts_end, window_id, source, speaker_ord, text)"
            " VALUES (?,?,?,?,?,?)",
            (ts_start, ts_end, window_id, source, speaker_ord, text),
        )

    def add_card(self, type_: str, line: str, evidence: Any = None, ts=None, state="shown",
                 app: str | None = None) -> int:
        return self._write(
            "INSERT INTO cards(ts, type, line, evidence, state, app) VALUES (?,?,?,?,?,?)",
            (ts or now_ms(), type_, line, json.dumps(evidence) if evidence is not None else None, state, app),
        )

    def muted(self, type_: str, app: str | None, since_ms: int, n: int) -> bool:
        """D32: you waved this kind of card away `n` times in this app and never used
        one. Jimmy learns from that instead of asking again."""
        if not app:
            return False
        with self._lock:
            d, u = self.conn.execute(
                "SELECT COALESCE(SUM(state = 'dismissed'), 0), COALESCE(SUM(state = 'used'), 0) FROM cards "
                "WHERE type = ? AND app = ? AND ts >= ?", (type_, app, since_ms)).fetchone()
        return d >= n and u == 0

    def cards_since(self, type_: str, since_ms: int) -> int:
        with self._lock:
            return self.conn.execute("SELECT COUNT(*) FROM cards WHERE type = ? AND ts >= ?",
                                     (type_, since_ms)).fetchone()[0]

    # --- deadlines (D32) ---------------------------------------------------
    def add_deadline(self, seen_ts: int, due_ts: int, text: str, key: str, ref: int | None = None) -> bool:
        with self._lock:
            cur = self.conn.execute("INSERT OR IGNORE INTO deadlines(seen_ts, due_ts, text, key, ref) "
                                    "VALUES (?,?,?,?,?)", (seen_ts, due_ts, text, key, ref))
            self.conn.commit()
            return cur.rowcount == 1

    def has_deadline(self, key: str) -> bool:
        with self._lock:
            return self.conn.execute("SELECT 1 FROM deadlines WHERE key = ?", (key,)).fetchone() is not None

    def deadlines(self, since_ms: int = 0, until_ms: int = 1 << 62) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self.conn.execute(
                "SELECT * FROM deadlines WHERE due_ts BETWEEN ? AND ? ORDER BY due_ts", (since_ms, until_ms))]

    def set_deadline_state(self, did: int, state: str) -> None:
        self._write("UPDATE deadlines SET state = ? WHERE id = ?", (state, did))

    def new_text(self, after_id: int, after_audio: int, limit: int = 400) -> tuple[list[dict], int, int]:
        """Screen blocks and mic speech stored since the given ids, for scanning."""
        with self._lock:
            blocks = [dict(r) for r in self.conn.execute(
                "SELECT t.id AS ref, f.ts AS ts, t.text AS text FROM text_blocks t JOIN frames f ON f.id = t.frame_id "
                "WHERE t.id > ? ORDER BY t.id LIMIT ?", (after_id, limit))]
            speech = [dict(r) for r in self.conn.execute(
                "SELECT -id AS ref, ts_start AS ts, text FROM audio_segments WHERE id > ? AND source = 'mic' "
                "ORDER BY id LIMIT ?", (after_audio, limit))]
        top_b = blocks[-1]["ref"] if blocks else after_id
        top_a = -speech[-1]["ref"] if speech else after_audio
        return blocks + speech, top_b, top_a

    def last_ids(self) -> tuple[int, int]:
        with self._lock:
            return (self.conn.execute("SELECT COALESCE(MAX(id), 0) FROM text_blocks").fetchone()[0],
                    self.conn.execute("SELECT COALESCE(MAX(id), 0) FROM audio_segments").fetchone()[0])

    # --- reads -----------------------------------------------------------
    def search(self, query: str, limit: int = 30, since_ms: int = 0,
               until_ms: int = 1 << 62, snippet_tokens: int = 12) -> list[dict]:
        """Unified FTS across screen text and speech, best match first.

        `snippet_tokens` is small for the CLI; Jimmy asks for more so the model
        gets a sentence of context rather than a keyword.
        """
        n = max(1, min(64, int(snippet_tokens)))
        sql = """
        SELECT 'screen' AS kind, f.ts AS ts, f.app AS app, f.title AS title,
               t.source AS source, bm25(text_fts) AS rank, f.thumb_path AS thumb_path,
               f.window_id AS window_id, t.id AS ref
          FROM text_fts JOIN text_blocks t ON t.id = text_fts.rowid
                        JOIN frames f ON f.id = t.frame_id
         WHERE text_fts MATCH ? AND f.ts BETWEEN ? AND ?
        UNION ALL
        SELECT 'audio', a.ts_start, NULL, NULL, a.source, bm25(audio_fts), NULL, a.window_id,
               -a.id
          FROM audio_fts JOIN audio_segments a ON a.id = audio_fts.rowid
         WHERE audio_fts MATCH ? AND a.ts_start BETWEEN ? AND ? AND a.source != 'command'
         ORDER BY rank LIMIT ?
        """
        args = (query, since_ms, until_ms, query, since_ms, until_ms, limit)
        snip = {t: f"SELECT snippet({t}, 0, '[', ']', '...', {n}) FROM {t} WHERE {t} MATCH ? AND rowid = ?"
                for t in ("text_fts", "audio_fts")}
        with self._lock:
            out = [dict(r) for r in self.conn.execute(sql, args)]
            for r in out:
                fts = "text_fts" if r["ref"] > 0 else "audio_fts"
                r["snippet"] = self.conn.execute(snip[fts], (query, abs(r["ref"]))).fetchone()[0]
        return out

    def activity(self, since_ms: int, until_ms: int, limit: int = 15) -> list[dict]:
        """Which app/title was on screen, when, and for how many captured frames."""
        sql = """SELECT app, title, MIN(ts) AS first_ts, MAX(ts) AS last_ts, COUNT(*) AS frames
                   FROM frames WHERE ts BETWEEN ? AND ?
                  GROUP BY app, title ORDER BY last_ts DESC LIMIT ?"""
        with self._lock:
            return [dict(r) for r in self.conn.execute(sql, (since_ms, until_ms, limit))]

    def block_count(self, until_ms: int) -> int:
        """Text blocks captured before `until_ms` (the denominator of term_share)."""
        with self._lock:
            return self.conn.execute("SELECT COUNT(*) FROM text_blocks t JOIN frames f ON f.id = t.frame_id "
                                     "WHERE f.ts < ?", (until_ms,)).fetchone()[0]

    def term_share(self, term: str, until_ms: int, total: int | None = None) -> float:
        """Fraction of text blocks before `until_ms` that contain `term` (0..1).

        The gate's IDF: a word in 30 % of everything ("claude", "discord") says
        nothing about a specific earlier moment.
        """
        with self._lock:
            if total is None:
                total = self.block_count(until_ms)
            if not total:
                return 0.0
            hits = self.conn.execute(
                "SELECT COUNT(*) FROM text_fts JOIN text_blocks t ON t.id = text_fts.rowid "
                "JOIN frames f ON f.id = t.frame_id WHERE text_fts MATCH ? AND f.ts < ?",
                ('"' + term.replace('"', "") + '"', until_ms)).fetchone()[0]
        return hits / total

    def events(self, since_ms: int, until_ms: int) -> list[dict]:
        """Frames (with the new text they stored) and speech, in time order: the
        stream the gate sees live, reconstructed for replay."""
        sql = """
        SELECT 'frame' AS kind, f.ts AS ts, f.ts AS ts_end, f.app AS app, f.title AS title,
               f.window_id AS window_id, NULL AS source,
               COALESCE((SELECT group_concat(t.text, char(10)) FROM text_blocks t
                          WHERE t.frame_id = f.id), '') AS text
          FROM frames f WHERE f.ts BETWEEN ? AND ?
        UNION ALL
        SELECT 'speech', a.ts_start, a.ts_end, NULL, NULL, a.window_id, a.source, a.text
          FROM audio_segments a WHERE a.ts_end BETWEEN ? AND ?
        ORDER BY ts_end"""
        with self._lock:
            return [dict(r) for r in self.conn.execute(sql, (since_ms, until_ms, since_ms, until_ms))]

    # --- Stage 5: embeddings and the timeline ----------------------------
    # `ref` is the same as in search(): > 0 a text block id, < 0 an audio segment id.
    def unembedded(self, model: str, limit: int = 200) -> list[dict]:
        """Text and speech not yet embedded with `model`, oldest first."""
        # Indexing runs oldest first and stops at the first failure, so nothing is
        # missing below the newest embedded id: start there. The NOT EXISTS stays as
        # a guard, now over a few rows instead of all history (D38).
        sql = """
        SELECT t.id AS ref, f.ts AS ts, t.text AS text FROM text_blocks t
          JOIN frames f ON f.id = t.frame_id
         WHERE t.id > (SELECT COALESCE(MAX(ref), 0) FROM embeddings WHERE model = ? AND ref > 0)
           AND NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.ref = t.id AND e.model = ?)
        UNION ALL
        SELECT -a.id, a.ts_start, a.text FROM audio_segments a
         WHERE a.id > (SELECT COALESCE(-MIN(ref), 0) FROM embeddings WHERE model = ? AND ref < 0)
           AND a.source != 'command' AND NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.ref = -a.id AND e.model = ?)
         ORDER BY ts LIMIT ?"""
        with self._lock:
            return [dict(r) for r in self.conn.execute(sql, (model, model, model, model, limit))]

    def add_embeddings(self, rows: list[tuple[int, int, str, str, bytes]]) -> None:
        """rows: (ref, ts, model, chunk, float32 bytes)."""
        with self._lock:
            self.conn.executemany(
                "INSERT INTO embeddings(ref, ts, model, chunk, vec) VALUES (?,?,?,?,?)", rows)
            self.conn.commit()

    def vectors(self, model: str, since_ms: int, until_ms: int) -> list[dict]:
        """Every embedded chunk in a window, with where and when it was seen."""
        sql = """
        SELECT e.ref, e.ts, e.chunk, e.vec, f.id AS frame_id, f.app, f.title, NULL AS source
          FROM embeddings e JOIN text_blocks t ON t.id = e.ref JOIN frames f ON f.id = t.frame_id
         WHERE e.ref > 0 AND e.model = ? AND e.ts BETWEEN ? AND ?
        UNION ALL
        SELECT e.ref, e.ts, e.chunk, e.vec, NULL, NULL, NULL, a.source
          FROM embeddings e JOIN audio_segments a ON a.id = -e.ref
         WHERE e.ref < 0 AND e.model = ? AND e.ts BETWEEN ? AND ? AND a.source != 'command'"""
        with self._lock:
            return [dict(r) for r in self.conn.execute(sql, (model, since_ms, until_ms,
                                                             model, since_ms, until_ms))]

    def vector_pages(self, model: str, since_ms: int, until_ms: int, page: int = 2048):
        """(embedding id, vec bytes) pages for a window: text then speech, each by
        (ts, id), the order the old one-shot read returned them in."""
        arms = ("""SELECT e.id, e.ts, e.vec FROM embeddings e JOIN text_blocks t ON t.id = e.ref
                     JOIN frames f ON f.id = t.frame_id
                    WHERE e.ref > 0 AND e.model = ? AND e.ts BETWEEN ? AND ? AND (e.ts, e.id) > (?, ?)
                    ORDER BY e.ts, e.id LIMIT ?""",
                """SELECT e.id, e.ts, e.vec FROM embeddings e JOIN audio_segments a ON a.id = -e.ref
                    WHERE e.ref < 0 AND e.model = ? AND e.ts BETWEEN ? AND ? AND a.source != 'command'
                      AND (e.ts, e.id) > (?, ?) ORDER BY e.ts, e.id LIMIT ?""")
        for sql in arms:
            last = (-1, -1)
            while True:
                with self._lock:
                    rows = self.conn.execute(sql, (model, since_ms, until_ms, *last, page)).fetchall()
                if not rows:
                    break
                last, full = (rows[-1][1], rows[-1][0]), len(rows) == page
                out, rows = [(r[0], r[2]) for r in rows], None
                yield out
                del out
                if not full:
                    break

    def vector_rows(self, ids: list[int]) -> dict[int, dict]:
        """Where and when each embedding id was seen, for search results."""
        if not ids:
            return {}
        marks = ",".join("?" * len(ids))
        sql = f"""
        SELECT e.id AS id, e.ref, e.ts, e.chunk, f.id AS frame_id, f.app, f.title, NULL AS source
          FROM embeddings e JOIN text_blocks t ON t.id = e.ref JOIN frames f ON f.id = t.frame_id
         WHERE e.id IN ({marks}) AND e.ref > 0
        UNION ALL
        SELECT e.id, e.ref, e.ts, e.chunk, NULL, NULL, NULL, a.source
          FROM embeddings e JOIN audio_segments a ON a.id = -e.ref WHERE e.id IN ({marks}) AND e.ref < 0"""
        with self._lock:
            return {r["id"]: {k: r[k] for k in r.keys() if k != "id"} for r in self.conn.execute(sql, (*ids, *ids))}

    def last_frame_id(self) -> int:
        with self._lock:
            return self.conn.execute("SELECT COALESCE(MAX(id), 0) FROM frames").fetchone()[0]

    def days(self) -> list[str]:
        """Local dates (YYYY-MM-DD) that have captures, newest first."""
        with self._lock:
            return [r[0] for r in self.conn.execute(
                "SELECT DISTINCT date(ts / 1000, 'unixepoch', 'localtime') AS d FROM frames ORDER BY d DESC")]

    def timeline(self, since_ms: int, until_ms: int) -> list[dict]:
        """Every frame in a window, for the scrub strip."""
        with self._lock:
            return [dict(r) for r in self.conn.execute(
                "SELECT id, ts, app, title, thumb_path, face_count, url FROM frames "
                "WHERE ts BETWEEN ? AND ? ORDER BY ts", (since_ms, until_ms))]

    def frame(self, frame_id: int) -> dict | None:
        """One frame with the new text it stored and speech within 2 minutes of it."""
        with self._lock:
            f = self.conn.execute("SELECT id, ts, app, title, thumb_path, face_count, window_id, url "
                                  "FROM frames WHERE id = ?", (frame_id,)).fetchone()
            if not f:
                return None
            out = dict(f)
            out["text"] = [dict(r) for r in self.conn.execute(
                "SELECT source, text FROM text_blocks WHERE frame_id = ?", (frame_id,))]
            out["speech"] = [dict(r) for r in self.conn.execute(
                "SELECT ts_start, source, text FROM audio_segments WHERE ts_start BETWEEN ? AND ? "
                "ORDER BY ts_start", (f["ts"] - 120_000, f["ts"] + 120_000))]
        return out

    def frame_for(self, ref: int, ts: int) -> dict | None:
        """The frame behind a search hit: its own frame for screen text (ref > 0),
        the closest frame in time for speech (ref < 0), so every piece of evidence
        can show a thumbnail."""
        cols = "f.id, f.ts, f.app, f.title, f.thumb_path, f.url"
        with self._lock:
            if ref > 0:
                row = self.conn.execute(f"SELECT {cols} FROM text_blocks t JOIN frames f "
                                        "ON f.id = t.frame_id WHERE t.id = ?", (ref,)).fetchone()
            else:
                # The nearest frame either side, on the ts index; a tie goes to the earlier.
                before = self.conn.execute(f"SELECT {cols} FROM frames f WHERE f.ts <= ? "
                                           "ORDER BY f.ts DESC, f.id LIMIT 1", (ts,)).fetchone()
                after = self.conn.execute(f"SELECT {cols} FROM frames f WHERE f.ts > ? "
                                          "ORDER BY f.ts, f.id LIMIT 1", (ts,)).fetchone()
                row = before if (before and (not after or ts - before["ts"] <= after["ts"] - ts)) else after
        return dict(row) if row else None

    def window_content(self, window_id: str, title: str) -> tuple[dict | None, str]:
        """(latest frame, everything stored for this title in this capture window, in
        screen order): what the page or document the user is on now contains (D27).
        By title, because a capture window spans the whole app: all of Chrome's tabs."""
        with self._lock:
            f = self.conn.execute("SELECT id, ts, app, title, thumb_path, url FROM frames WHERE window_id = ? "
                                  "AND title IS ? ORDER BY ts DESC LIMIT 1", (window_id, title)).fetchone()
            text = "\n".join(r[0] for r in self.conn.execute(
                "SELECT t.text FROM text_blocks t JOIN frames f ON f.id = t.frame_id "
                "WHERE f.window_id = ? AND f.title IS ? ORDER BY f.ts", (window_id, title)))
        return (dict(f) if f else None), text

    def latest_frame(self, app: str, title: str, since_ms: int, until_ms: int) -> dict | None:
        with self._lock:
            row = self.conn.execute(
                "SELECT id, ts, app, title, thumb_path, url FROM frames WHERE app IS ? AND title IS ? "
                "AND ts BETWEEN ? AND ? ORDER BY ts DESC LIMIT 1",
                (app, title, since_ms, until_ms)).fetchone()
        return dict(row) if row else None

    def set_card_state(self, card_id: int, state: str) -> None:
        self._write("UPDATE cards SET state = ? WHERE id = ?", (state, card_id))

    def block_text(self, ref: int) -> str:
        """Full text behind a search hit's `ref` (> 0: a text block, < 0: speech)."""
        sql = ("SELECT text FROM text_blocks WHERE id = ?" if ref > 0
               else "SELECT text FROM audio_segments WHERE id = ?")
        with self._lock:
            row = self.conn.execute(sql, (abs(ref),)).fetchone()
        return row[0] if row else ""

    def blocks_after(self, block_id: int) -> list[tuple[int, str, str]]:
        """(block id, window_id, text) of every text block stored after `block_id`."""
        with self._lock:
            return [(r[0], r[1], r[2]) for r in self.conn.execute(
                "SELECT t.id, f.window_id, t.text FROM text_blocks t JOIN frames f ON f.id = t.frame_id "
                "WHERE t.id > ? ORDER BY t.id", (block_id,))]

    def blocks_before(self, until_ms: int) -> list[tuple[str, str]]:
        """(window_id, text) of every text block captured before `until_ms`."""
        with self._lock:
            return [(r[0], r[1]) for r in self.conn.execute(
                "SELECT f.window_id, t.text FROM text_blocks t JOIN frames f ON f.id = t.frame_id "
                "WHERE f.ts < ?", (until_ms,))]

    def frame_times(self, since_ms: int, until_ms: int) -> list[int]:
        """Timestamps of every captured frame in a window, oldest first."""
        with self._lock:
            return [r[0] for r in self.conn.execute(
                "SELECT ts FROM frames WHERE ts BETWEEN ? AND ? ORDER BY ts", (since_ms, until_ms))]

    def speech(self, since_ms: int, until_ms: int, limit: int = 10) -> list[dict]:
        """Transcribed speech in a window, most recent first."""
        sql = """SELECT ts_start, source, text FROM audio_segments
                  WHERE ts_start BETWEEN ? AND ? AND source != 'command' ORDER BY ts_start DESC LIMIT ?"""
        with self._lock:
            return [dict(r) for r in self.conn.execute(sql, (since_ms, until_ms, limit))]

    def tallies(self, since_ms: int, until_ms: int) -> dict:
        """Counts for the Insights view (D31): words of new text seen (spaces + line
        breaks + 1 per block, close enough), faces blurred, speech, commands, cards."""
        with self._lock:
            words, faces = self.conn.execute(
                "SELECT COALESCE(SUM(LENGTH(t.text) - LENGTH(REPLACE(REPLACE(t.text, ' ', ''), char(10), '')) + 1), 0),"
                " (SELECT COALESCE(SUM(face_count), 0) FROM frames WHERE ts BETWEEN ? AND ?)"
                " FROM text_blocks t JOIN frames f ON f.id = t.frame_id WHERE f.ts BETWEEN ? AND ?",
                (since_ms, until_ms, since_ms, until_ms)).fetchone()
            segs, speech_ms, commands = self.conn.execute(
                "SELECT COALESCE(SUM(source != 'command'), 0),"
                " COALESCE(SUM(CASE WHEN source != 'command' THEN ts_end - ts_start END), 0),"
                " COALESCE(SUM(source = 'command'), 0)"
                " FROM audio_segments WHERE ts_start BETWEEN ? AND ?", (since_ms, until_ms)).fetchone()
            cards = dict(self.conn.execute("SELECT state, COUNT(*) FROM cards WHERE ts BETWEEN ? AND ? "
                                           "GROUP BY state", (since_ms, until_ms)).fetchall())
        return {"words": words, "faces": faces, "speech": {"segments": segs, "ms": speech_ms},
                "commands": commands, "cards": cards}

    # --- D39: forgetting a span, and giving the space back -----------------
    _SPAN = {"frames": "ts", "audio_segments": "ts_start", "cards": "ts", "deadlines": "seen_ts"}

    def _thumb(self, rel: str) -> Path:
        p = Path(rel)
        return p if p.is_absolute() else Path(self.path).parent / p

    def measure(self, since_ms: int, until_ms: int) -> dict:
        """What forget() would delete: screenshots, lines heard, and their disk bytes."""
        with self._lock:
            frames = self.conn.execute("SELECT COUNT(*) FROM frames WHERE ts >= ? AND ts < ?",
                                       (since_ms, until_ms)).fetchone()[0]
            speech = self.conn.execute("SELECT COUNT(*) FROM audio_segments WHERE ts_start >= ? AND ts_start < ?",
                                       (since_ms, until_ms)).fetchone()[0]
            thumbs = [r[0] for r in self.conn.execute(
                "SELECT thumb_path FROM frames WHERE ts >= ? AND ts < ? AND thumb_path IS NOT NULL",
                (since_ms, until_ms))]
        size = 0
        for rel in thumbs:
            try:
                size += self._thumb(rel).stat().st_size
            except OSError:
                pass
        return {"frames": frames, "speech": speech, "bytes": size}

    def forget(self, since_ms: int, until_ms: int) -> dict:
        """Delete everything captured in [since, until): screenshots and their text,
        speech, cards, meaning-search vectors, deadlines seen then, capture windows
        left empty. Only after the user said yes (the Asker asks). Windows still
        open are kept, so capture can go on writing to them."""
        out: dict = {}
        self.generation += 1             # D40: caches built on what's gone start over
        with self._lock:
            c, span = self.conn, (since_ms, until_ms)
            thumbs = [r[0] for r in c.execute(
                "SELECT thumb_path FROM frames WHERE ts >= ? AND ts < ? AND thumb_path IS NOT NULL", span)]
            # Vectors by the ids they point at: ids can be reused once the rows are gone.
            c.execute("DELETE FROM embeddings WHERE (ref > 0 AND ref IN (SELECT t.id FROM text_blocks t "
                      "JOIN frames f ON f.id = t.frame_id WHERE f.ts >= ? AND f.ts < ?)) OR (ref < 0 AND -ref IN "
                      "(SELECT id FROM audio_segments WHERE ts_start >= ? AND ts_start < ?))", span + span)
            c.execute("DELETE FROM text_blocks WHERE frame_id IN (SELECT id FROM frames WHERE ts >= ? AND ts < ?)",
                      span)   # explicitly, so the FTS triggers run
            for tbl, col in self._SPAN.items():
                out[tbl] = c.execute(f"DELETE FROM {tbl} WHERE {col} >= ? AND {col} < ?", span).rowcount
            c.execute("DELETE FROM capture_windows WHERE closed_at IS NOT NULL AND opened_at >= ? AND opened_at < ? "
                      "AND id NOT IN (SELECT window_id FROM frames WHERE window_id IS NOT NULL) "
                      "AND id NOT IN (SELECT window_id FROM audio_segments WHERE window_id IS NOT NULL)", span)
            c.commit()
        for rel in thumbs:
            p = self._thumb(rel)
            with vault.files:
                p.unlink(missing_ok=True)
            try:
                p.parent.rmdir()                # the day's folder, once it's empty
            except OSError:
                pass
        return out

    def size(self) -> int:
        if self.path == ":memory:":
            return 0
        return sum(Path(self.path + ext).stat().st_size for ext in ("", "-wal") if Path(self.path + ext).exists())

    def compact(self) -> tuple[int, int]:
        """Give deleted space back to the disk and merge the search indexes (D39).
        (bytes before, after). Seconds on a big database; writers wait meanwhile."""
        before = self.size()
        with self._lock:
            self.conn.commit()
            for _, fts in INDEXED:
                self.conn.execute(f"INSERT INTO {fts}({fts}) VALUES ('optimize')")
            self.conn.commit()
            self.conn.execute("VACUUM")
            self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            self.conn.execute("PRAGMA optimize")
        return before, self.size()

    def stats(self) -> dict:
        tables = ("capture_windows", "frames", "text_blocks", "audio_segments", "cards")
        with self._lock:
            out = {t: self.conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}
            row = self.conn.execute("SELECT MIN(ts), MAX(ts) FROM frames").fetchone()
        out["first_frame_ms"], out["last_frame_ms"] = row[0], row[1]
        return out

    def close(self) -> None:
        with self._lock:
            self.conn.commit()
            try:
                self.conn.execute("PRAGMA optimize")    # refresh the planner's statistics (D38)
            except vault.Error:
                pass
            self.conn.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
