---
name: weaseln-data-migrations
description: Use when editing the Weaseln database schema, migration SQL, seed fixtures, database connections, or search performance artifacts.
---

# Weaseln data and migrations

The schema describes the app's data model, not everything in the deployed database. Review SQL changes against the checked-in migrations and the build runner rather than treating a schema diff as a safe deployment plan.

## Source map

- [Runtime client](../../../src/db.ts) uses the generated client with the Postgres adapter and `DATABASE_URL`; [CLI configuration](../../../prisma.config.ts) uses `DIRECT_URL`.
- [Schema](../../../prisma/schema.prisma), [migration files](../../../prisma/migrations), and the [build SQL runner](../../../scripts/apply-perf-migration.ts) are separate parts of a schema change. The runner connects through `DATABASE_URL` and applies only the SQL files in its list. It does not replay migration history or bootstrap a fresh database.
- [Package scripts](../../../package.json) invoke the runner before dev, during database setup, and during build. [Seed fixtures](../../../prisma/seed.ts) give browser QA predictable users and relationships.

## Common mistakes

- Running schema push against production: it can drop objects outside the schema, including the legacy blog table and search artifacts.
- Adding deployable SQL without registering it: for example, the post background column migration is listed in the runner alongside the performance and OAuth migrations. Check [the schema tests](../../../prisma/schema.test.ts) when adding a file.
- Rewriting an already deployed migration or testing by building against production: add a new migration, and verify against an explicitly local database. The normal build invokes the SQL runner and is not a read-only check.

## Verify

Use [schema tests](../../../prisma/schema.test.ts) for the migration contract, and run the [README's local setup](../../../README.md#getting-started) when verifying whether a database change applies. Check that the generated types and the resulting database agree.
