// Writes down what a program asks of C SQLite, so that the same calls can be put to both engines.
// The build renames SQLite's own functions below to real_..., which also keeps the calls SQLite
// makes to itself out of the log. A call is written after it returns: a statement that waited for
// another connection then comes after the commit it waited for.
#include <fcntl.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "sqlite3.h"

int real_open(const char *, sqlite3 **);
int real_close(sqlite3 *);
int real_exec(sqlite3 *, const char *, int (*)(void *, int, char **, char **), void *, char **);
int real_prepare_v2(sqlite3 *, const char *, int, sqlite3_stmt **, const char **);
int real_step(sqlite3_stmt *);
int real_reset(sqlite3_stmt *);
int real_finalize(sqlite3_stmt *);
int real_clear_bindings(sqlite3_stmt *);
int real_bind_int64(sqlite3_stmt *, int, sqlite3_int64);
int real_bind_double(sqlite3_stmt *, int, double);
int real_bind_text64(sqlite3_stmt *, int, const char *, sqlite3_uint64, void (*)(void *), unsigned char);

static int out = -1;
static pthread_once_t once = PTHREAD_ONCE_INIT;
static void start(void) { out = open(LOG, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600); }

// One write call each: lines of several threads and processes never mix.
static void note(char kind, const void *who, const void *db, const char *text, size_t len) {
  pthread_once(&once, start);
  char small[4096], *line = small;
  if (len + 128 > sizeof small && !(line = malloc(len + 128))) abort();
  int n = snprintf(line, 128, "%c %d %p %p %zu ", kind, (int)getpid(), who, db, len);
  if (len) memcpy(line + n, text, len);
  line[(size_t)n + len] = '\n';
  size_t all = (size_t)n + len + 1;
  if (write(out, line, all) != (ssize_t)all) abort();
  if (line != small) free(line);
}

int sqlite3_open(const char *path, sqlite3 **db) {
  int rc = real_open(path, db);
  note('O', *db, *db, path, strlen(path));
  return rc;
}
int sqlite3_close(sqlite3 *db) {
  if (db) note('X', db, db, "", 0);
  return real_close(db);
}
int sqlite3_exec(sqlite3 *db, const char *sql, int (*row)(void *, int, char **, char **), void *arg, char **why) {
  int rc = real_exec(db, sql, row, arg, why);
  note('E', db, db, sql, strlen(sql));
  return rc;
}
int sqlite3_prepare_v2(sqlite3 *db, const char *sql, int len, sqlite3_stmt **st, const char **rest) {
  int rc = real_prepare_v2(db, sql, len, st, rest);
  // A refused statement has no address; it is written under its connection's.
  note(*st ? 'P' : 'F', *st ? (void *)*st : (void *)db, db, sql, len < 0 ? strlen(sql) : strnlen(sql, (size_t)len));
  return rc;
}
int sqlite3_step(sqlite3_stmt *st) {
  static _Thread_local sqlite3_stmt *last;
  int fresh = !sqlite3_stmt_busy(st) || last != st;
  int rc = real_step(st);
  if (fresh) note('S', st, sqlite3_db_handle(st), "", 0);
  last = st;
  return rc;
}
int sqlite3_reset(sqlite3_stmt *st) {
  int rc = real_reset(st);
  if (st) note('R', st, sqlite3_db_handle(st), "", 0);
  return rc;
}
int sqlite3_finalize(sqlite3_stmt *st) {
  if (st) note('Z', st, sqlite3_db_handle(st), "", 0);
  return real_finalize(st);
}
int sqlite3_clear_bindings(sqlite3_stmt *st) {
  note('C', st, sqlite3_db_handle(st), "", 0);
  return real_clear_bindings(st);
}
static void bound(sqlite3_stmt *st, int at, char type, const char *text, size_t len) {
  char *all = malloc(len + 32);
  if (!all) abort();
  int n = snprintf(all, 32, "%d %c ", at, type);
  if (len) memcpy(all + n, text, len);
  note('B', st, sqlite3_db_handle(st), all, (size_t)n + len);
  free(all);
}
int sqlite3_bind_int64(sqlite3_stmt *st, int at, sqlite3_int64 v) {
  char text[32];
  bound(st, at, 'i', text, (size_t)snprintf(text, sizeof text, "%lld", v));
  return real_bind_int64(st, at, v);
}
int sqlite3_bind_double(sqlite3_stmt *st, int at, double v) {
  char text[64];
  bound(st, at, 'r', text, (size_t)snprintf(text, sizeof text, "%.17g", v));
  return real_bind_double(st, at, v);
}
int sqlite3_bind_text64(sqlite3_stmt *st, int at, const char *v, sqlite3_uint64 len, void (*done)(void *), unsigned char enc) {
  bound(st, at, 't', v, len);
  return real_bind_text64(st, at, v, len, done, enc);
}
