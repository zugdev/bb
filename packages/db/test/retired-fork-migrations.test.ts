import { describe, expect, it } from "vitest";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate as drizzleMigrate } from "drizzle-orm/better-sqlite3/migrator";
import { createConnection, migrate } from "../src/index.js";
import type { DbConnection } from "../src/connection.js";

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

const migrationsFolder = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "drizzle",
);
const mergeBaseMigrationCount = 150;

const retiredForkMigrations = [
  {
    tag: "0150_thread_last_user_message_at",
    when: 1793726477395,
    sql: "ALTER TABLE `threads` ADD `last_user_message_at` integer;--> statement-breakpoint\nUPDATE `threads`\nSET `last_user_message_at` = (\n  SELECT MAX(`created_at`) FROM `prompt_history_entries`\n  WHERE `prompt_history_entries`.`thread_id` = `threads`.`id`\n)\nWHERE EXISTS (\n  SELECT 1 FROM `prompt_history_entries`\n  WHERE `prompt_history_entries`.`thread_id` = `threads`.`id`\n);\n",
  },
  {
    tag: "0151_thread_snoozed_until",
    when: 1794210444594,
    sql: "ALTER TABLE `threads` ADD `snoozed_until` integer;",
  },
  {
    tag: "0152_thread_incognito",
    when: 1794894743735,
    sql: "ALTER TABLE `threads` ADD `incognito` integer DEFAULT false NOT NULL;",
  },
  {
    tag: "0153_clear_project_execution_defaults",
    when: 1794932106600,
    sql: "DELETE FROM `project_execution_defaults`;",
  },
] as const;

function readJournalEntries(folder: string): JournalEntry[] {
  const journal: { entries: JournalEntry[] } = JSON.parse(
    readFileSync(join(folder, "meta", "_journal.json"), "utf8"),
  );
  return journal.entries;
}

function writeForkMigrationsFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "bb-fork-migrations-"));
  mkdirSync(join(folder, "meta"));
  const baseEntries = readJournalEntries(migrationsFolder).slice(
    0,
    mergeBaseMigrationCount,
  );
  for (const entry of baseEntries) {
    copyFileSync(
      join(migrationsFolder, `${entry.tag}.sql`),
      join(folder, `${entry.tag}.sql`),
    );
  }
  const forkEntries = retiredForkMigrations.map((migration, index) => {
    writeFileSync(join(folder, `${migration.tag}.sql`), migration.sql);
    return {
      idx: mergeBaseMigrationCount + index,
      version: "6",
      when: migration.when,
      tag: migration.tag,
      breakpoints: true,
    };
  });
  writeFileSync(
    join(folder, "meta", "_journal.json"),
    JSON.stringify({
      version: "7",
      dialect: "sqlite",
      entries: [...baseEntries, ...forkEntries],
    }),
  );
  return folder;
}

function migrateToForkState(db: DbConnection): void {
  const folder = writeForkMigrationsFolder();
  try {
    db.$client.exec(`
      CREATE TEMP TABLE bb_migration_existing_installation (existing INTEGER NOT NULL);
      INSERT INTO bb_migration_existing_installation (existing) VALUES (0);
      CREATE TEMP TABLE bb_migration_local_host (id TEXT PRIMARY KEY);
      CREATE TEMP TABLE bb_migration_queued_message_groups (id TEXT PRIMARY KEY, group_with_next INTEGER NOT NULL);
    `);
    db.$client.pragma("foreign_keys = OFF");
    drizzleMigrate(db, { migrationsFolder: folder });
    db.$client.pragma("foreign_keys = ON");
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
}

function appliedCreatedAts(db: DbConnection): number[] {
  return db.$client
    .prepare<[], { createdAt: number }>(
      "SELECT created_at AS createdAt FROM __drizzle_migrations ORDER BY created_at",
    )
    .all()
    .map((row) => row.createdAt);
}

describe("retired fork migrations", () => {
  it("applies every upstream migration over a fork database and keeps its thread columns", () => {
    const db = createConnection(":memory:");
    try {
      migrateToForkState(db);
      expect(appliedCreatedAts(db)).toEqual(
        expect.arrayContaining(retiredForkMigrations.map((m) => m.when)),
      );
      db.$client.exec(`
        INSERT INTO projects (id, name, kind, sort_key, created_at, updated_at)
        VALUES ('proj_fork', 'Fork', 'standard', 'a0', 1000, 1000);
        INSERT INTO threads (id, project_id, provider_id, latest_attention_at, created_at, updated_at, snoozed_until, incognito, last_user_message_at)
        VALUES ('thr_snoozed', 'proj_fork', 'codex', 1, 1, 1, 9000, 1, 7000);
        INSERT INTO threads (id, project_id, provider_id, latest_attention_at, created_at, updated_at)
        VALUES ('thr_plain', 'proj_fork', 'codex', 1, 1, 1);
      `);

      migrate(db);

      const applied = appliedCreatedAts(db);
      for (const entry of readJournalEntries(migrationsFolder)) {
        expect(applied).toContain(entry.when);
      }
      for (const migration of retiredForkMigrations) {
        expect(applied).not.toContain(migration.when);
      }
      expect(
        db.$client
          .prepare(
            "SELECT id, snoozed_until AS snoozedUntil, incognito, last_user_message_at AS lastUserMessageAt FROM threads ORDER BY id",
          )
          .all(),
      ).toEqual([
        {
          id: "thr_plain",
          snoozedUntil: null,
          incognito: 0,
          lastUserMessageAt: null,
        },
        {
          id: "thr_snoozed",
          snoozedUntil: 9000,
          incognito: 1,
          lastUserMessageAt: 7000,
        },
      ]);
      expect(
        db.$client
          .prepare(
            "SELECT name FROM sqlite_master WHERE name = '_bb_fork_thread_columns_pending'",
          )
          .all(),
      ).toEqual([]);

      migrate(db);
      expect(appliedCreatedAts(db)).toEqual(applied);
    } finally {
      db.$client.close();
    }
  });
});
