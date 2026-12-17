import json
import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path


def test_migrations_preserve_legacy_values_and_match_models(tmp_path):
    backend = Path(__file__).resolve().parents[1]
    database = tmp_path / "migrations.db"
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{database}"}

    def alembic(*args):
        result = subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=backend,
            env=env,
            text=True,
            capture_output=True,
        )
        assert result.returncode == 0, result.stdout + result.stderr

    alembic("upgrade", "0015_add_activity_context")
    with closing(sqlite3.connect(database)) as db, db:
        db.execute(
            "INSERT INTO users (id,email,username,password_hash,is_active,is_verified) "
            "VALUES (1,'test@example.com','test','unused',1,1)"
        )
        db.execute(
            "INSERT INTO collections (id,owner_id,name,is_public,is_featured) "
            "VALUES (1,1,'Test',1,0)"
        )
        db.execute(
            "INSERT INTO field_definitions "
            "(collection_id,name,field_type,is_required,is_private,position) "
            "VALUES (1,'Maker','text',0,0,0)"
        )
        db.execute(
            "INSERT INTO items (collection_id,name,metadata,is_featured,is_highlight,is_draft) "
            "VALUES (1,'Vase',?,0,0,0)",
            [json.dumps({"Maker": "Meissen", "Lost field": "Private history"})],
        )
        db.execute("INSERT INTO schema_templates (owner_id,name) VALUES (1,'Ceramics')")
        db.execute(
            "INSERT INTO schema_template_fields "
            "(schema_template_id,name,field_type,is_required,is_private,position) "
            "VALUES (1,'Maker','text',0,0,0)"
        )
        db.execute("INSERT INTO item_images (item_id,filename) VALUES (1,'vase.jpg')")
    alembic("upgrade", "0018_preserve_nonfinite_metadata")
    with closing(sqlite3.connect(database)) as db, db:
        db.execute(
            "INSERT INTO upload_sessions (id,owner_id,target,filename,size,received,data) "
            "VALUES ('pending',1,?,'old.jpg',4,0,X'')",
            [json.dumps({"mode": "item", "item_id": 2})],
        )
    alembic("upgrade", "head")
    alembic("check")
    with closing(sqlite3.connect(database)) as db, db:
        metadata, preserved = db.execute("SELECT metadata,preserved_metadata FROM items").fetchone()
        assert json.loads(metadata) == {"Maker": "Meissen"}
        assert json.loads(preserved)[0]["value"] == "Private history"
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("SELECT item_id,filename FROM item_images").fetchall() == [
            (1, "vase.jpg")
        ]
        assert db.execute("SELECT id FROM upload_sessions").fetchall() == [("pending",)]
        for table in (
            "users",
            "collections",
            "items",
            "item_images",
            "field_definitions",
            "schema_templates",
            "schema_template_fields",
        ):
            # Copy the original row back without its ID, then roll back this probe.
            db.execute(f"CREATE TEMP TABLE saved AS SELECT * FROM {table}")
            db.execute("UPDATE saved SET id=NULL")
            db.execute(f"DELETE FROM {table}")
            new_id = db.execute(f"INSERT INTO {table} SELECT * FROM saved").lastrowid
            assert new_id > (2 if table == "items" else 1)
            db.rollback()
            db.execute("DROP TABLE saved")
    alembic("downgrade", "0015_add_activity_context")
    with closing(sqlite3.connect(database)) as db, db:
        assert json.loads(db.execute("SELECT metadata FROM items").fetchone()[0]) == {
            "Maker": "Meissen",
            "Lost field": "Private history",
        }
    alembic("upgrade", "head")
    alembic("check")


def test_migration_preserves_nonfinite_values_privately(tmp_path):
    backend = Path(__file__).resolve().parents[1]
    database = tmp_path / "nonfinite.db"
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{database}"}

    def upgrade(revision):
        subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", revision],
            cwd=backend,
            env=env,
            check=True,
            capture_output=True,
        )

    upgrade("0017_collection_transfers")
    with closing(sqlite3.connect(database)) as db, db:
        db.execute(
            "INSERT INTO users (id,email,username,password_hash,is_active,is_verified) "
            "VALUES (1,'test@example.com','test','unused',1,1)"
        )
        db.execute(
            "INSERT INTO collections (id,owner_id,name,is_public,is_featured) "
            "VALUES (1,1,'Test',1,0)"
        )
        for number in (float("inf"), float("-inf"), float("nan")):
            db.execute(
                "INSERT INTO items (collection_id,name,metadata,preserved_metadata,"
                "is_featured,is_highlight,is_draft) VALUES (1,'Vase',?,?,0,0,0)",
                [
                    json.dumps({"Cost": number, "Finite": 9.5}),
                    json.dumps(
                        [
                            {
                                "name": "Old",
                                "value": {"nested": [number]},
                                "reason": "Unassigned field",
                            }
                        ]
                    ),
                ],
            )
    upgrade("head")
    with closing(sqlite3.connect(database)) as db, db:
        rows = db.execute("SELECT metadata,preserved_metadata FROM items ORDER BY id").fetchall()
        for (metadata, preserved), text in zip(rows, ("inf", "-inf", "nan"), strict=True):
            assert json.loads(metadata) == {"Finite": 9.5}
            saved = json.loads(preserved)
            assert saved[0]["value"] == {"nested": [text]}
            assert saved[1] == {
                "name": "Cost",
                "value": text,
                "reason": "Non-finite number preserved as text",
            }
    upgrade("head")
    with closing(sqlite3.connect(database)) as db, db:
        assert (
            db.execute("SELECT metadata,preserved_metadata FROM items ORDER BY id").fetchall()
            == rows
        )
