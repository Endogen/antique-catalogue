"""Keep durable upload targets, links and edit forms tied to their original records."""

import sqlalchemy as sa

from alembic import op

revision = "0019_retire_deleted_ids"
down_revision = "0018_preserve_nonfinite_metadata"
branch_labels = None
depends_on = None

TABLES = (
    "users",
    "collections",
    "items",
    "item_images",
    "field_definitions",
    "schema_templates",
    "schema_template_fields",
)


def _rebuild(autoincrement: bool) -> None:
    # Alembic uses a separate connection without the app's cascade pragma.
    # Dropping a parent with cascades enabled would delete its children.
    if op.get_bind().exec_driver_sql("PRAGMA foreign_keys").scalar():
        raise RuntimeError("SQLite batch migrations require foreign_keys=OFF")
    for table in TABLES:
        with op.batch_alter_table(
            table, recreate="always", table_kwargs={"sqlite_autoincrement": autoincrement}
        ):
            pass


def upgrade() -> None:
    if op.get_bind().dialect.name != "sqlite":
        return
    _rebuild(True)
    # Copying the rows sets each sequence to the highest live ID. A deleted
    # target can still have a higher ID in a queued transfer or its receipt.
    for table, key in (
        ("collections", "collection_id"),
        ("items", "item_id"),
        ("item_images", "image_id"),
        ("schema_templates", "schema_template_id"),
    ):
        op.get_bind().execute(
            sa.text("""
                UPDATE sqlite_sequence SET seq = max(seq, coalesce((
                    SELECT max(id) FROM (
                        SELECT json_extract(target, :path) AS id FROM upload_sessions
                        WHERE (:path = '$.collection_id' AND
                               json_extract(target, '$.mode') IN ('capture-new', 'capture-add'))
                           OR (:path = '$.item_id' AND
                               json_extract(target, '$.mode') IN ('item', 'capture-add'))
                        UNION ALL
                        SELECT json_extract(result, :path) FROM upload_sessions
                        UNION ALL
                        SELECT resource_id FROM activity_logs WHERE resource_type = :kind
                    ) WHERE typeof(id) = 'integer'
                ), 0)) WHERE name = :table
            """),
            {"path": f"$.{key}", "kind": key.removesuffix("_id"), "table": table},
        )


def downgrade() -> None:
    if op.get_bind().dialect.name == "sqlite":
        _rebuild(False)
