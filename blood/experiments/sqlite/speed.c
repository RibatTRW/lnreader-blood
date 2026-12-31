// Times nine tasks of a library on one SQLite: speed <library> <new database>
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include "sqlite3.h"

static __typeof__(&sqlite3_open) db_open;
static __typeof__(&sqlite3_exec) db_exec;
static __typeof__(&sqlite3_prepare_v2) prepare;
static __typeof__(&sqlite3_bind_int64) bind_int;
static __typeof__(&sqlite3_bind_text) bind_text;
static __typeof__(&sqlite3_step) step;
static __typeof__(&sqlite3_reset) reset;
static __typeof__(&sqlite3_finalize) finalize;
static __typeof__(&sqlite3_column_count) column_count;
static __typeof__(&sqlite3_column_text) column_text;
static __typeof__(&sqlite3_column_bytes) column_bytes;
static __typeof__(&sqlite3_errmsg) errmsg;
static __typeof__(&sqlite3_update_hook) update_hook;
static __typeof__(&sqlite3_rollback_hook) rollback_hook;

static sqlite3 *db;
static size_t heard, taken;

static void hear(void *arg, int op, const char *name, const char *table, sqlite3_int64 row) {
  (void)arg, (void)op, (void)name, (void)row;
  heard += (size_t)table[0];
}
static void undone(void *arg) { (void)arg; }

static void need(int ok) {
  if (ok) return;
  fprintf(stderr, "%s\n", db ? errmsg(db) : dlerror());
  exit(1);
}
static void run(const char *sql) { need(db_exec(db, sql, NULL, NULL, NULL) == SQLITE_OK); }

static double now(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (double)t.tv_sec * 1e3 + (double)t.tv_nsec / 1e6;
}
static int up(const void *a, const void *b) {
  double x = *(const double *)a, y = *(const double *)b;
  return (x > y) - (x < y);
}

static void add_novels(void) {
  sqlite3_stmt *st;
  char path[32], name[32];
  run("BEGIN IMMEDIATE");
  need(prepare(db, "INSERT INTO Novel(path, pluginId, name, inLibrary) VALUES (?, 'p', ?, 1)", -1, &st, NULL) == SQLITE_OK);
  for (int i = 0; i < 1000; i++) {
    bind_text(st, 1, path, snprintf(path, sizeof path, "/n%d", i), SQLITE_TRANSIENT);
    bind_text(st, 2, name, snprintf(name, sizeof name, "Novel %d", i * 7919 % 1000), SQLITE_TRANSIENT);
    need(step(st) == SQLITE_DONE);
    reset(st);
  }
  finalize(st);
  run("COMMIT");
}
static void add_chapters(int novel, int count) {
  sqlite3_stmt *st;
  char path[32], name[32];
  run("BEGIN IMMEDIATE");
  need(prepare(db, "INSERT INTO Chapter(novelId, path, name, position) VALUES (?, ?, ?, ?)", -1, &st, NULL) == SQLITE_OK);
  for (int i = 0; i < count; i++) {
    bind_int(st, 1, novel);
    bind_text(st, 2, path, snprintf(path, sizeof path, "/c%d", i), SQLITE_TRANSIENT);
    bind_text(st, 3, name, snprintf(name, sizeof name, "Chapter %d", i), SQLITE_TRANSIENT);
    bind_int(st, 4, i);
    need(step(st) == SQLITE_DONE);
    reset(st);
  }
  finalize(st);
  run("COMMIT");
}
static void ask(const char *sql) {
  sqlite3_stmt *st;
  int rc;
  need(prepare(db, sql, -1, &st, NULL) == SQLITE_OK);
  while ((rc = step(st)) == SQLITE_ROW)
    for (int i = column_count(st); i--;) taken += (size_t)column_bytes(st, i) + (column_text(st, i) != NULL);
  need(rc == SQLITE_DONE);
  finalize(st);
}

static void add_long_novel(void) { add_chapters(1, 5000); }

#define ADDED "CREATE TRIGGER added AFTER INSERT ON Chapter BEGIN UPDATE Novel SET totalChapters = totalChapters + 1," \
  " chaptersUnread = chaptersUnread + CASE WHEN NEW.unread = 1 THEN 1 ELSE 0 END WHERE id = NEW.novelId; END;"

// LNReader does this at every start, with four triggers on the same events.
static void renew_triggers(void) {
  run("DROP TRIGGER IF EXISTS added; DROP TRIGGER IF EXISTS changed; DROP TRIGGER IF EXISTS removed; DROP TRIGGER IF EXISTS sorted;" ADDED
      "CREATE TRIGGER changed AFTER UPDATE OF unread ON Chapter BEGIN UPDATE Novel SET"
      " chaptersUnread = (SELECT COUNT(*) FROM Chapter WHERE novelId = NEW.novelId AND unread = 1) WHERE id = NEW.novelId; END;"
      "CREATE TRIGGER removed AFTER DELETE ON Chapter BEGIN UPDATE Novel SET totalChapters = totalChapters - 1,"
      " chaptersUnread = (SELECT COUNT(*) FROM Chapter WHERE novelId = OLD.novelId AND unread = 1) WHERE id = OLD.novelId; END;"
      "CREATE TRIGGER sorted AFTER INSERT ON Category BEGIN"
      " UPDATE Category SET sort = (SELECT IFNULL(sort, NEW.id)) WHERE id = NEW.id; END");
}

// Runs `sql`, or `work` where the task is more than one statement.
static void timed(const char *task, const char *sql, void (*work)(void), int times) {
  double took[99];
  for (int i = 0; i < times; i++) {
    double from = now();
    if (sql) ask(sql);
    else work();
    took[i] = now() - from;
  }
  qsort(took, (size_t)times, sizeof *took, up);
  printf("%.4f %s\n", took[times / 2], task);
}

int main(int argc, char **argv) {
  if (argc != 3) return 64;
  void *lib = dlopen(argv[1], RTLD_NOW);
  need(lib != NULL);
#define TAKE(to, name) need((to = (__typeof__(to))dlsym(lib, #name)) != NULL)
  TAKE(db_open, sqlite3_open);
  TAKE(db_exec, sqlite3_exec);
  TAKE(prepare, sqlite3_prepare_v2);
  TAKE(bind_int, sqlite3_bind_int64);
  TAKE(bind_text, sqlite3_bind_text);
  TAKE(step, sqlite3_step);
  TAKE(reset, sqlite3_reset);
  TAKE(finalize, sqlite3_finalize);
  TAKE(column_count, sqlite3_column_count);
  TAKE(column_text, sqlite3_column_text);
  TAKE(column_bytes, sqlite3_column_bytes);
  TAKE(errmsg, sqlite3_errmsg);
  TAKE(update_hook, sqlite3_update_hook);
  TAKE(rollback_hook, sqlite3_rollback_hook);
  need(db_open(argv[2], &db) == SQLITE_OK);
  update_hook(db, hear, NULL);
  rollback_hook(db, undone, NULL);
  run("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = 10000; PRAGMA foreign_keys = ON;"
      "CREATE TABLE Novel(id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, path TEXT NOT NULL, pluginId TEXT NOT NULL,"
      " name TEXT NOT NULL, inLibrary INTEGER DEFAULT 0, totalChapters INTEGER DEFAULT 0, chaptersUnread INTEGER DEFAULT 0);"
      "CREATE TABLE Chapter(id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, novelId INTEGER NOT NULL, path TEXT NOT NULL,"
      " name TEXT NOT NULL, unread INTEGER DEFAULT 1, readTime TEXT, position INTEGER DEFAULT 0, page TEXT DEFAULT '1');"
      "CREATE UNIQUE INDEX chapterPath ON Chapter(novelId, path);"
      "CREATE INDEX chapterOrder ON Chapter(novelId, position, page, id);"
      "CREATE INDEX chapterUnread ON Chapter(novelId, unread);"
      "CREATE TABLE Category(id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, name TEXT NOT NULL, sort INTEGER);"
      "CREATE UNIQUE INDEX categoryName ON Category(name);"
      "CREATE INDEX categorySort ON Category(sort);" ADDED);
  timed("add 1,000 novels", NULL, add_novels, 1);
  timed("add 5,000 chapters with a trigger", NULL, add_long_novel, 1);
  for (int novel = 2; novel <= 20; novel++) add_chapters(novel, 1000);
  timed("list 5,000 chapters", "SELECT id, path, name, unread, position, page FROM Chapter WHERE novelId = 1 ORDER BY position", NULL, 9);
  timed("library sorted by name", "SELECT * FROM Novel WHERE inLibrary = 1 ORDER BY name COLLATE NOCASE", NULL, 9);
  timed("count unread per novel", "SELECT n.id, COUNT(*) FROM Novel n JOIN Chapter c ON c.novelId = n.id WHERE c.unread = 1 GROUP BY n.id ORDER BY n.id", NULL, 9);
  timed("search names", "SELECT id FROM Chapter WHERE name LIKE '%99%' ORDER BY id", NULL, 9);
  timed("mark one chapter read", "UPDATE Chapter SET unread = 0 WHERE id = 77", NULL, 99);
  timed("mark 5,000 chapters read", "UPDATE Chapter SET unread = 1 - unread WHERE novelId = 1", NULL, 5);
  timed("make the four triggers again", NULL, renew_triggers, 99);
  return heard && taken ? 0 : 1;
}
