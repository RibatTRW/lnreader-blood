#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "sqlite3.h"

// The tables a screen can watch. Their order is the bit order of Conn.dirty.
static const char *const watched[] = {"Novel", "Chapter", "Category", "NovelCategory", "Repository", "Setting", "background_tasks"};
enum { WATCHED = sizeof watched / sizeof *watched };
static _Atomic uint64_t versions[WATCHED];

typedef struct {
  sqlite3 *db;
  sqlite3_str *text;
  sqlite3_stmt *stmt;
  char *sql;
  uint32_t dirty;
} Conn;

// Two connections that switch a brand-new database to write-ahead logging at the same moment can get a
// locked error that the busy timeout does not cover, so opening and preparing happen one at a time.
static pthread_mutex_t gate = PTHREAD_MUTEX_INITIALIZER;

typedef struct Ready { struct Ready *next; char path[]; } Ready;
static Ready *ready;

void lnb_sqlite_lock(void) { pthread_mutex_lock(&gate); }
void lnb_sqlite_unlock(void) { pthread_mutex_unlock(&gate); }

static int is_ready(const char *path) {
  for (Ready *r = ready; r; r = r->next) if (!strcmp(r->path, path)) return 1;
  return 0;
}

// Both need the gate.
int32_t lnb_sqlite_is_ready(const uint8_t *path, size_t len) {
  char *name = strndup((const char *)path, len);
  int found = name && is_ready(name);
  free(name);
  return found;
}

void lnb_sqlite_set_ready(const uint8_t *path, size_t len) {
  // Without memory for the note, the next opening prepares again, which changes nothing.
  Ready *r = malloc(sizeof *r + len + 1);
  if (!r) return;
  memcpy(r->path, path, len);
  r->path[len] = 0;
  r->next = ready;
  ready = r;
}

static void touched(void *at, int op, const char *db, const char *table, sqlite3_int64 row) {
  (void)op; (void)db; (void)row;
  Conn *c = at;
  for (int i = 0; i < WATCHED; i++) if (!strcmp(table, watched[i])) c->dirty |= 1u << i;
}

static void rolled_back(void *at) { ((Conn *)at)->dirty = 0; }

// A commit hook runs before the commit, when a screen that looks again would still read the old rows.
static void publish(Conn *c) {
  if (!c->dirty || !sqlite3_get_autocommit(c->db)) return;
  for (int i = 0; i < WATCHED; i++) if (c->dirty & 1u << i) atomic_fetch_add(&versions[i], 1);
  c->dirty = 0;
}

uint64_t lnb_sqlite_version(const uint8_t *table, size_t len) {
  for (int i = 0; i < WATCHED; i++)
    if (strlen(watched[i]) == len && !memcmp(watched[i], table, len)) return atomic_load(&versions[i]);
  return 0;
}

uint64_t lnb_sqlite_open(const uint8_t *path, size_t len) {
  Conn *c = calloc(1, sizeof *c);
  char *name = c ? strndup((const char *)path, len) : NULL;
  int code = name ? sqlite3_open(name, &c->db) : SQLITE_NOMEM;
  free(name);
  if (code != SQLITE_OK) {
    if (c) sqlite3_close(c->db);
    free(c);
    return 0;
  }
  // Another connection holding the write lock should delay a statement, not fail it.
  sqlite3_busy_timeout(c->db, 5000);
  sqlite3_update_hook(c->db, touched, c);
  sqlite3_rollback_hook(c->db, rolled_back, c);
  return (uint64_t)c;
}

static int row(void *at, int n, char **cells, char **names) {
  (void)names;
  sqlite3_str *text = at;
  for (int i = 0; i < n; i++) {
    if (i) sqlite3_str_appendchar(text, 1, '|');
    sqlite3_str_appendall(text, cells[i] ? cells[i] : "null");
  }
  sqlite3_str_appendchar(text, 1, '\n');
  return 0;
}

static void say(Conn *c, const char *why) {
  sqlite3_free(sqlite3_str_finish(c->text));
  c->text = sqlite3_str_new(c->db);
  if (why) sqlite3_str_appendall(c->text, why);
}

int32_t lnb_sqlite_run(uint64_t db, const uint8_t *sql, size_t len) {
  Conn *c = (Conn *)db;
  char *text = strndup((const char *)sql, len);
  if (!text) return SQLITE_NOMEM;
  say(c, NULL);
  char *why = NULL;
  int code = sqlite3_exec(c->db, text, row, c->text, &why);
  if (code != SQLITE_OK) say(c, why ? why : sqlite3_errstr(code));
  sqlite3_free(why);
  free(text);
  publish(c);
  return code;
}

uint64_t lnb_sqlite_text(uint64_t db, uint8_t *out, size_t cap) {
  Conn *c = (Conn *)db;
  size_t len = (size_t)sqlite3_str_length(c->text);
  if (len && cap >= len) memcpy(out, sqlite3_str_value(c->text), len);
  return len;
}

// A connection keeps its last statement, so a loop that inserts 5,000 rows compiles it once.
int32_t lnb_sqlite_prepare(uint64_t db, const uint8_t *sql, size_t len) {
  Conn *c = (Conn *)db;
  if (c->stmt && sqlite3_stmt_busy(c->stmt)) {
    say(c, "a statement is still being read on this connection");
    return SQLITE_MISUSE;
  }
  if (c->stmt && strlen(c->sql) == len && !memcmp(c->sql, sql, len)) return SQLITE_OK;
  sqlite3_finalize(c->stmt);
  c->stmt = NULL;
  free(c->sql);
  c->sql = strndup((const char *)sql, len);
  int code = c->sql ? sqlite3_prepare_v2(c->db, c->sql, -1, &c->stmt, NULL) : SQLITE_NOMEM;
  if (code != SQLITE_OK) say(c, sqlite3_errmsg(c->db));
  return code;
}

// Positions are SQLite's own: parameters count from 1, columns from 0.
int32_t lnb_sqlite_bind_int(uint64_t db, int32_t at, int64_t v) { return sqlite3_bind_int64(((Conn *)db)->stmt, at, v); }
int32_t lnb_sqlite_bind_real(uint64_t db, int32_t at, double v) { return sqlite3_bind_double(((Conn *)db)->stmt, at, v); }
int32_t lnb_sqlite_bind_text(uint64_t db, int32_t at, const uint8_t *v, size_t len) {
  // SQLite binds NULL for a null pointer, which is what an empty slice may carry.
  return sqlite3_bind_text64(((Conn *)db)->stmt, at, len ? (const char *)v : "", len, SQLITE_TRANSIENT, SQLITE_UTF8);
}

int32_t lnb_sqlite_step(uint64_t db) {
  Conn *c = (Conn *)db;
  int code = sqlite3_step(c->stmt);
  if (code != SQLITE_ROW && code != SQLITE_DONE) {
    say(c, sqlite3_errmsg(c->db));
    code &= 0xff;
  }
  return code;
}

// Ends the read, so the statement holds no lock and keeps no parameter of its last use.
void lnb_sqlite_finish(uint64_t db) {
  Conn *c = (Conn *)db;
  sqlite3_reset(c->stmt);
  sqlite3_clear_bindings(c->stmt);
  publish(c);
}

int32_t lnb_sqlite_columns(uint64_t db) { return sqlite3_column_count(((Conn *)db)->stmt); }
int32_t lnb_sqlite_params(uint64_t db) { return sqlite3_bind_parameter_count(((Conn *)db)->stmt); }
int32_t lnb_sqlite_kind(uint64_t db, int32_t at) { return sqlite3_column_type(((Conn *)db)->stmt, at); }
int64_t lnb_sqlite_int(uint64_t db, int32_t at) { return sqlite3_column_int64(((Conn *)db)->stmt, at); }
double lnb_sqlite_real(uint64_t db, int32_t at) { return sqlite3_column_double(((Conn *)db)->stmt, at); }
int64_t lnb_sqlite_changes(uint64_t db) { return sqlite3_changes64(((Conn *)db)->db); }

uint64_t lnb_sqlite_bytes(uint64_t db, int32_t at, uint8_t *out, size_t cap) {
  sqlite3_stmt *s = ((Conn *)db)->stmt;
  const unsigned char *text = sqlite3_column_text(s, at);
  size_t len = (size_t)sqlite3_column_bytes(s, at);
  if (len && cap >= len) memcpy(out, text, len);
  return len;
}

uint64_t lnb_sqlite_name(uint64_t db, int32_t at, uint8_t *out, size_t cap) {
  const char *name = sqlite3_column_name(((Conn *)db)->stmt, at);
  size_t len = name ? strlen(name) : 0;
  if (len && cap >= len) memcpy(out, name, len);
  return len;
}

void lnb_sqlite_close(uint64_t db) {
  Conn *c = (Conn *)db;
  sqlite3_finalize(c->stmt);
  free(c->sql);
  sqlite3_free(sqlite3_str_finish(c->text));
  sqlite3_close(c->db);
  free(c);
}
