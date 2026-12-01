#!/usr/bin/env python3
"""
Migrate Gentleman-Programming/engram SQLite → Cartisien/engram SQLite.

Reads from a COPY of engram.db, writes to a fresh Cartisien DB.
Does NOT modify the original engram.db.
"""

import sqlite3
import json
import uuid
import hashlib
import struct
import os
from datetime import datetime

SRC = os.path.expanduser("~/.engram/engram-cartisien.db")
DST = os.path.expanduser("~/.engram/cartisien-engram.db")

# --- helpers ---

def int_to_uuid(n: int) -> str:
    """Deterministic UUID5 from integer PK."""
    return str(uuid.uuid5(uuid.UUID("a1b2c3d4-e5f6-7890-abcd-ef1234567890"), str(n)))


def blob_to_json(blob: bytes | None) -> str | None:
    """Convert raw float32 embedding BLOB to JSON array string."""
    if blob is None:
        return None
    n = len(blob) // 4
    vec = struct.unpack(f"<{n}f", blob)
    return json.dumps(list(vec))


def content_hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def map_scope_to_tier(scope: str, obs_type: str | None) -> str:
    """Map engram scope → Cartisien tier."""
    if scope == "personal":
        return "long_term"
    # project scope
    return "working"


def combine_title_content(title: str, content: str) -> str:
    """Combine engram title + content into Cartisien content."""
    if not title:
        return content or ""
    if not content:
        return title
    # If content already starts with the title, don't duplicate
    if content.startswith(title):
        return content
    return f"{title}\n\n{content}"


# --- main ---

def main():
    if os.path.exists(DST):
        os.remove(DST)
        print(f"Removed existing {DST}")

    src = sqlite3.connect(SRC)
    src.row_factory = sqlite3.Row
    dst = sqlite3.connect(DST)

    print("Creating Cartisien schema...")
    dst.executescript("""
        CREATE TABLE IF NOT EXISTS memories (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            content TEXT NOT NULL,
            role TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            tier TEXT NOT NULL DEFAULT 'working',
            content_hash TEXT NOT NULL,
            embedding TEXT,
            importance REAL DEFAULT 0.5,
            metadata TEXT,
            consolidated_from TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS user_memories (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            content TEXT NOT NULL,
            role TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            tier TEXT NOT NULL DEFAULT 'working',
            content_hash TEXT NOT NULL,
            embedding TEXT,
            importance REAL DEFAULT 0.5,
            metadata TEXT,
            consolidated_from TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS graph_edges (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            from_entity TEXT NOT NULL,
            relation TEXT NOT NULL,
            to_entity TEXT NOT NULL,
            confidence REAL DEFAULT 1.0,
            memory_id TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS epistemic_verified (
            memory_id TEXT PRIMARY KEY,
            verified_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS epistemic_events (
            id TEXT PRIMARY KEY,
            memory_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            value REAL,
            related_memory_id TEXT,
            source TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS insights (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL,
            content TEXT NOT NULL,
            memory_ids TEXT DEFAULT '[]',
            session_id TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS collision_weights (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            strategy TEXT NOT NULL UNIQUE,
            weight REAL NOT NULL DEFAULT 0.5,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS digests (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL,
            subtype TEXT NOT NULL,
            entity_id TEXT,
            topic_tags TEXT DEFAULT '[]',
            source_refs TEXT DEFAULT '[]',
            body TEXT NOT NULL,
            version INTEGER DEFAULT 1,
            confidence REAL DEFAULT 0.5,
            status TEXT DEFAULT 'current',
            superseded_by TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS digest_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type TEXT NOT NULL,
            summary TEXT NOT NULL,
            metadata TEXT DEFAULT '{}',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS skills (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            triggers TEXT DEFAULT '[]',
            steps TEXT NOT NULL,
            pitfalls TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_memories_session ON memories(session_id);
        CREATE INDEX IF NOT EXISTS idx_memories_tier ON memories(tier);
        CREATE INDEX IF NOT EXISTS idx_memories_timestamp ON memories(timestamp);
        CREATE INDEX IF NOT EXISTS idx_memories_hash ON memories(content_hash);
        CREATE INDEX IF NOT EXISTS idx_user_memories_user ON user_memories(user_id);
        CREATE INDEX IF NOT EXISTS idx_graph_edges_session ON graph_edges(session_id);
        CREATE INDEX IF NOT EXISTS idx_graph_edges_from ON graph_edges(from_entity);
        CREATE INDEX IF NOT EXISTS idx_graph_edges_to ON graph_edges(to_entity);
        CREATE INDEX IF NOT EXISTS idx_digests_slug ON digests(slug);
        CREATE INDEX IF NOT EXISTS idx_digests_status ON digests(status);
    """)
    dst.commit()

    # --- migrate observations → memories ---
    print("Migrating observations → memories...")
    rows = src.execute("""
        SELECT id, sync_id, session_id, type, title, content, tool_name,
               project, scope, topic_key, normalized_hash, revision_count,
               duplicate_count, last_seen_at, created_at, updated_at,
               deleted_at, review_after, expires_at,
               embedding, embedding_model, embedding_created_at
        FROM observations
        WHERE deleted_at IS NULL
        ORDER BY id
    """).fetchall()

    mem_inserted = 0
    mem_skipped = 0
    for r in rows:
        content = combine_title_content(r["title"] or "", r["content"] or "")
        if not content.strip():
            mem_skipped += 1
            continue

        mem_id = int_to_uuid(r["id"])
        session_id = r["session_id"] or "unknown"
        role = "assistant"  # most engram observations are agent-created
        timestamp = r["created_at"] or datetime.utcnow().isoformat()
        tier = map_scope_to_tier(r["scope"] or "project", r["type"])
        chash = content_hash(content)
        emb_json = blob_to_json(r["embedding"])

        # metadata: preserve original fields
        meta = {}
        if r["type"]:
            meta["type"] = r["type"]
        if r["project"]:
            meta["project"] = r["project"]
        if r["scope"]:
            meta["scope"] = r["scope"]
        if r["topic_key"]:
            meta["topic_key"] = r["topic_key"]
        if r["tool_name"]:
            meta["tool_name"] = r["tool_name"]
        if r["sync_id"]:
            meta["sync_id"] = r["sync_id"]
        if r["embedding_model"]:
            meta["embedding_model"] = r["embedding_model"]

        dst.execute("""
            INSERT OR IGNORE INTO memories
                (id, session_id, content, role, timestamp, tier, content_hash,
                 embedding, importance, metadata, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            mem_id, session_id, content, role, timestamp, tier, chash,
            emb_json, 0.5, json.dumps(meta, ensure_ascii=False), r["created_at"]
        ))
        mem_inserted += 1

    dst.commit()
    print(f"  observations: {mem_inserted} migrated, {mem_skipped} skipped")

    # --- migrate user_prompts → user_memories ---
    print("Migrating user_prompts → user_memories...")
    prompts = src.execute("""
        SELECT id, sync_id, session_id, content, project, created_at
        FROM user_prompts
        ORDER BY id
    """).fetchall()

    um_inserted = 0
    for r in prompts:
        um_id = int_to_uuid(r["id"] + 100000)  # offset to avoid collision with observations
        content = r["content"] or ""
        if not content.strip():
            continue
        chash = content_hash(content)
        meta = {}
        if r["project"]:
            meta["project"] = r["project"]
        if r["sync_id"]:
            meta["sync_id"] = r["sync_id"]

        dst.execute("""
            INSERT OR IGNORE INTO user_memories
                (id, user_id, content, role, timestamp, tier, content_hash,
                 embedding, importance, metadata, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0.3, ?, ?)
        """, (
            um_id, "lex", content, "user", r["created_at"] or datetime.utcnow().isoformat(),
            "working", chash, json.dumps(meta, ensure_ascii=False), r["created_at"]
        ))
        um_inserted += 1

    dst.commit()
    print(f"  user_prompts: {um_inserted} migrated")

    # --- migrate memory_relations → graph_edges ---
    print("Migrating memory_relations → graph_edges...")
    rels = src.execute("""
        SELECT id, source_id, target_id, relation, reason, confidence,
               judgment_status, session_id, created_at
        FROM memory_relations
        WHERE judgment_status != 'rejected'
        ORDER BY id
    """).fetchall()

    ge_inserted = 0
    for r in rels:
        # source_id and target_id in engram are observation IDs (integers as strings)
        # Convert to Cartisien UUID format
        from_entity = r["source_id"] or ""
        to_entity = r["target_id"] or ""
        if not from_entity or not to_entity:
            continue

        # Try to convert integer IDs to UUIDs
        try:
            from_uuid = int_to_uuid(int(from_entity))
        except (ValueError, TypeError):
            from_uuid = from_entity
        try:
            to_uuid = int_to_uuid(int(to_entity))
        except (ValueError, TypeError):
            to_uuid = to_entity

        dst.execute("""
            INSERT INTO graph_edges
                (session_id, from_entity, relation, to_entity, confidence, memory_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (
            r["session_id"] or "unknown",
            from_uuid, r["relation"] or "related", to_uuid,
            r["confidence"] or 0.5, None, r["created_at"]
        ))
        ge_inserted += 1

    dst.commit()
    print(f"  memory_relations: {ge_inserted} migrated")

    # --- create FTS5 virtual table ---
    print("Creating FTS5 index...")
    dst.executescript("""
        CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
            id UNINDEXED, session_id UNINDEXED, content,
            content=memories, content_rowid=rowid
        );

        -- Populate FTS index
        INSERT INTO memories_fts(rowid, id, session_id, content)
        SELECT rowid, id, session_id, content FROM memories;

        CREATE VIRTUAL TABLE IF NOT EXISTS user_memories_fts USING fts5(
            id UNINDEXED, user_id UNINDEXED, content,
            content=user_memories, content_rowid=rowid
        );

        INSERT INTO user_memories_fts(rowid, id, user_id, content)
        SELECT rowid, id, user_id, content FROM user_memories;

        CREATE VIRTUAL TABLE IF NOT EXISTS digests_fts USING fts5(
            id UNINDEXED, slug, body,
            content=digests, content_rowid=rowid
        );
    """)
    dst.commit()

    # --- summary ---
    print("\n=== Migration Summary ===")
    for table in ["memories", "user_memories", "graph_edges", "epistemic_verified",
                   "epistemic_events", "insights", "digests", "skills"]:
        count = dst.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        print(f"  {table}: {count}")

    print(f"\nFTS5 tables: memories_fts, user_memories_fts, digests_fts")
    print(f"Embedding vector status:")
    with_emb = dst.execute("SELECT COUNT(*) FROM memories WHERE embedding IS NOT NULL").fetchone()[0]
    total = dst.execute("SELECT COUNT(*) FROM memories").fetchone()[0]
    print(f"  memories with embedding: {with_emb}/{total}")

    src.close()
    dst.close()
    print(f"\nDone! New DB: {DST}")
    print(f"Original DB untouched: ~/.engram/engram.db")


if __name__ == "__main__":
    main()
