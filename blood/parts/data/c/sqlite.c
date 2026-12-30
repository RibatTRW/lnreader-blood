#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "sqlite3.h"

typedef struct { sqlite3 *db; sqlite3_str *text; } Conn;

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

int32_t lnb_sqlite_run(uint64_t db, const uint8_t *sql, size_t len) {
  Conn *c = (Conn *)db;
  char *text = strndup((const char *)sql, len);
  if (!text) return SQLITE_NOMEM;
  sqlite3_free(sqlite3_str_finish(c->text));
  c->text = sqlite3_str_new(c->db);
  char *why = NULL;
  int code = sqlite3_exec(c->db, text, row, c->text, &why);
  if (code != SQLITE_OK) {
    sqlite3_str_reset(c->text);
    sqlite3_str_appendall(c->text, why ? why : sqlite3_errstr(code));
  }
  sqlite3_free(why);
  free(text);
  return code;
}

uint64_t lnb_sqlite_text(uint64_t db, uint8_t *out, size_t cap) {
  Conn *c = (Conn *)db;
  size_t len = (size_t)sqlite3_str_length(c->text);
  if (len && cap >= len) memcpy(out, sqlite3_str_value(c->text), len);
  return len;
}

void lnb_sqlite_close(uint64_t db) {
  Conn *c = (Conn *)db;
  sqlite3_free(sqlite3_str_finish(c->text));
  sqlite3_close(c->db);
  free(c);
}
