// One JavaScript engine per plugin, kept between calls: plugins remember log-ins and dates in their own variables.
//
// Any thread may wait for its call in `lnb_js_wait`, and whoever waits also turns the engine: LOAD and RUN hand
// the engine to that thread alone until `lnb_js_rest`. Answers to requests may be posted from any thread.
#define _GNU_SOURCE
#include <errno.h>
#include <malloc.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "quickjs.h"

// The bridge's C half, asked while a script waits: a script's own words for dates and sorting come from Java.
int32_t bridge_send(const uint8_t *op, size_t op_len, const uint8_t *arg, size_t arg_len);
uint64_t bridge_take(uint8_t *out, size_t cap);

typedef struct { uint8_t *at; size_t len; } Bytes;

typedef struct Item {
  struct Item *next;
  int64_t id;
  bool ok;
  // A message in: which flow and its JSON, or an answer's JSON and bytes. A message out: the operation too.
  Bytes op, head, body;
} Item;
typedef struct { Item *first, *last; } List;

typedef struct Call {
  struct Call *next;
  int64_t id;
  // `heard`: what the plugin stored before it ended is stored, so the waiting thread may go.
  bool ended, heard, ok;
  Bytes text, marks;
} Call;

typedef struct Engine {
  struct Engine *next;
  Bytes name;
  JSRuntime *rt;
  JSContext *cx;
  JSValue api;
  pthread_mutex_t lock;
  pthread_cond_t news;
  List starts, answers, asks, writes;
  Call *calls;
  int refs;
  // `listed`: a new call may still find it. `busy`: one thread owns `cx`.
  bool listed, ready, busy;
  // Set once: why this engine never runs again.
  _Atomic(const char *) dead;
  int64_t next_call, asked;
  int64_t timer_at;
  uint64_t used_at;
  // Milliseconds of running since a call last ended, and the most a call may take.
  int64_t spent, limit, turn_start;
  uint64_t store_seen;
  // Bytes the engine has from malloc, and the most it ever had.
  size_t held, most;
  Bytes agent, zone, language, said;
} Engine;

static pthread_mutex_t gate = PTHREAD_MUTEX_INITIALIZER;
static Engine *engines;
static uint64_t uses;
static Bytes runtime;

typedef struct Note { struct Note *next; Bytes name, text; } Note;
static Note *notes;

enum { DONE = 1, FAILED = 2, ASKED = 3, LOAD = 4, RUN = 5 };
enum { IDLE_KEPT = 6 };
// The largest recorded novel, 27 million characters over 21 pages, takes 124 MB at its most; this only stops a runaway,
// before Android ends the app for it.
static const size_t MEMORY_LIMIT = (size_t)512 << 20;

static const char too_long[] = "The plugin ran too long and was stopped.";
static const char too_big[] = "The plugin used too much memory and was stopped.";
// Matched by engine.blood, which adds the name: LNReader has the same words for a plugin that is missing or broken.
static const char broken[] = "Unknown plugin";
static const char silent[] = "The plugin stopped without an answer.";

static int64_t now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000LL + t.tv_nsec / 1000000;
}

// The time this thread has computed. A clock would also count the time Android keeps the app frozen behind another.
static int64_t worked_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t);
  return t.tv_sec * 1000LL + t.tv_nsec / 1000000;
}

static Bytes copy(const void *at, size_t len) {
  Bytes b = {malloc(len + 1), len};
  if (!b.at) abort();
  if (len) memcpy(b.at, at, len);
  b.at[len] = 0;
  return b;
}
static void let_go(Bytes *b) { free(b->at); *b = (Bytes){0}; }
static uint64_t give(Bytes b, uint8_t *out, size_t cap) {
  if (cap >= b.len && b.len) memcpy(out, b.at, b.len);
  return b.len;
}
static bool same(Bytes b, const uint8_t *at, size_t len) { return b.len == len && !memcmp(b.at, at, len); }

static Item *item(int64_t id, bool ok) {
  Item *i = calloc(1, sizeof *i);
  if (!i) abort();
  i->id = id;
  i->ok = ok;
  return i;
}
static void push(List *l, Item *i) {
  if (l->first) l->last->next = i; else l->first = i;
  l->last = i;
}
static Item *pop(List *l) {
  Item *i = l->first;
  if (i) l->first = i->next;
  return i;
}
static void drop_item(Item *i) {
  let_go(&i->op), let_go(&i->head), let_go(&i->body);
  free(i);
}
static void drop_list(List *l) { for (Item *i; (i = pop(l));) drop_item(i); }

// ---- text ----

// The length of the character at `s`, or 0 when it is not UTF-8; `bad` is then how many bytes one
// replacement character stands for, as browsers and Java count them.
static size_t character(const uint8_t *s, size_t n, uint32_t *code, size_t *bad) {
  uint8_t c = s[0], low = 0x80, high = 0xbf;
  size_t more;
  *bad = 1;
  if (c < 0x80) { *code = c; return 1; }
  if (c >= 0xc2 && c <= 0xdf) more = 1, *code = c & 0x1f;
  else if (c >= 0xe0 && c <= 0xef) { more = 2, *code = c & 0xf; if (c == 0xe0) low = 0xa0; if (c == 0xed) high = 0x9f; }
  else if (c >= 0xf0 && c <= 0xf4) { more = 3, *code = c & 7; if (c == 0xf0) low = 0x90; if (c == 0xf4) high = 0x8f; }
  else return 0;
  for (size_t k = 1; k <= more; k++) {
    if (k >= n || s[k] < low || s[k] > high) { *bad = k; return 0; }
    *code = *code << 6 | (s[k] & 0x3f);
    low = 0x80, high = 0xbf;
  }
  return more + 1;
}

static bool is_utf8(const uint8_t *s, size_t n) {
  uint32_t code;
  size_t bad;
  for (size_t i = 0; i < n;) {
    if (s[i] < 0x80) { i++; continue; }
    size_t len = character(s + i, n - i, &code, &bad);
    if (!len) return false;
    i += len;
  }
  return true;
}

static JSValue text_of(JSContext *c, const uint8_t *s, size_t n) {
  if (is_utf8(s, n)) return JS_NewStringLen(c, n ? (const char *)s : "", n);
  uint16_t *out = malloc(n * 2);
  if (!out) return JS_ThrowOutOfMemory(c);
  size_t made = 0;
  for (size_t i = 0; i < n;) {
    uint32_t code;
    size_t bad, len = character(s + i, n - i, &code, &bad);
    if (!len) { out[made++] = 0xfffd; i += bad; continue; }
    if (code > 0xffff) { out[made++] = 0xd7c0 + (code >> 10); out[made++] = 0xdc00 | (code & 0x3ff); }
    else out[made++] = code;
    i += len;
  }
  JSValue v = JS_NewStringUTF16(c, out, made);
  free(out);
  return v;
}

// QuickJS writes half a surrogate pair as three bytes that are not UTF-8. Three bytes also hold U+FFFD.
static Bytes bytes_of(JSContext *c, JSValueConst v) {
  size_t n = 0;
  const char *s = JS_ToCStringLen(c, &n, v);
  Bytes b = copy(s ? s : "", n);
  if (s) JS_FreeCString(c, s);
  else JS_FreeValue(c, JS_GetException(c));
  for (size_t i = 0; i + 2 < b.len; i++) if (b.at[i] == 0xed && b.at[i + 1] >= 0xa0) memcpy(b.at + i, "\xef\xbf\xbd", 3);
  return b;
}

// ---- what the runtime may ask of us ----

static Engine *of(JSContext *c) { return JS_GetContextOpaque(c); }

// QuickJS gives the bytes back by asking for a size of 0; ours never grow.
static void *free_bytes(JSRuntime *rt, void *opaque, void *at, size_t size) {
  (void)rt; (void)opaque;
  if (!size) free(at);
  return NULL;
}
static JSValue buffer(JSContext *c, Bytes b) { return JS_NewArrayBuffer(c, b.at, b.len, 0, free_bytes, NULL, false); }

static JSValue host_now(JSContext *c, JSValueConst self, int n, JSValueConst *v) {
  (void)self; (void)n; (void)v;
  return JS_NewInt64(c, now_ms());
}

static JSValue host_word(JSContext *c, JSValueConst self, int n, JSValueConst *v, int which) {
  (void)self; (void)n; (void)v;
  Engine *e = of(c);
  Bytes b = which == 0 ? e->agent : which == 1 ? e->zone : e->language;
  return text_of(c, b.at, b.len);
}

static JSValue host_encode(JSContext *c, JSValueConst self, int n, JSValueConst *v) {
  (void)self; (void)n;
  Bytes b = bytes_of(c, v[0]);
  return buffer(c, b);
}

static JSValue host_decode(JSContext *c, JSValueConst self, int n, JSValueConst *v) {
  (void)self; (void)n;
  size_t len = 0;
  const uint8_t *at = JS_GetUint8Array(c, &len, v[0]);
  return at || !JS_HasException(c) ? text_of(c, at, len) : JS_EXCEPTION;
}

static JSValue host_is_utf8(JSContext *c, JSValueConst self, int n, JSValueConst *v) {
  (void)self; (void)n;
  size_t len = 0;
  const uint8_t *at = JS_GetUint8Array(c, &len, v[0]);
  return at || !JS_HasException(c) ? JS_NewBool(c, is_utf8(at, len)) : JS_EXCEPTION;
}

static JSValue host_base64(JSContext *c, JSValueConst self, int n, JSValueConst *v) {
  (void)self; (void)n;
  static const char set[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  size_t len = 0;
  const uint8_t *s = JS_GetUint8Array(c, &len, v[0]);
  if (!s && JS_HasException(c)) return JS_EXCEPTION;
  size_t made = (len + 2) / 3 * 4;
  char *out = malloc(made + 1), *to = out;
  if (!out) return JS_ThrowOutOfMemory(c);
  for (size_t i = 0; i < len; i += 3) {
    size_t left = len - i;
    uint32_t w = s[i] << 16 | (left > 1 ? s[i + 1] << 8 : 0) | (left > 2 ? s[i + 2] : 0);
    *to++ = set[w >> 18];
    *to++ = set[w >> 12 & 63];
    *to++ = left > 1 ? set[w >> 6 & 63] : '=';
    *to++ = left > 2 ? set[w & 63] : '=';
  }
  JSValue r = JS_NewStringLen(c, out, made);
  free(out);
  return r;
}

// post(op, id, json, bytes): an id of 0 expects no answer.
static JSValue host_post(JSContext *c, JSValueConst self, int n, JSValueConst *v) {
  (void)self;
  Engine *e = of(c);
  int64_t id = 0;
  if (JS_ToInt64(c, &id, v[1])) return JS_EXCEPTION;
  size_t len = 0;
  const uint8_t *at = n > 3 && !JS_IsUndefined(v[3]) ? JS_GetUint8Array(c, &len, v[3]) : NULL;
  if (JS_HasException(c)) return JS_EXCEPTION;
  if (e->dead) return JS_UNDEFINED;
  Item *i = item(id, true);
  i->op = bytes_of(c, v[0]);
  i->head = bytes_of(c, v[2]);
  i->body = copy(at, len);
  pthread_mutex_lock(&e->lock);
  if (id) e->asked++, push(&e->asks, i); else push(&e->writes, i);
  pthread_cond_broadcast(&e->news);
  pthread_mutex_unlock(&e->lock);
  return JS_UNDEFINED;
}

// done(call, ok, text, marks): what the call answered, or why it failed and the marks of that error.
static JSValue host_done(JSContext *c, JSValueConst self, int n, JSValueConst *v) {
  (void)self;
  Engine *e = of(c);
  int64_t id = 0;
  if (JS_ToInt64(c, &id, v[0])) return JS_EXCEPTION;
  Bytes text = bytes_of(c, v[2]), marks = n > 3 ? bytes_of(c, v[3]) : (Bytes){0};
  pthread_mutex_lock(&e->lock);
  for (Call *k = e->calls; k; k = k->next) {
    // A plugin that catches the refusal that ended its engine has nothing more to say.
    if (k->id != id || k->ended || e->dead) continue;
    k->ended = true;
    k->ok = JS_ToBool(c, v[1]);
    k->text = text, k->marks = marks;
    text = marks = (Bytes){0};
  }
  e->spent = 0;
  e->turn_start = worked_ms();
  pthread_cond_broadcast(&e->news);
  pthread_mutex_unlock(&e->lock);
  let_go(&text), let_go(&marks);
  return JS_UNDEFINED;
}

// java(op, json, bytes): the answer's text, or null when Java refused. With bytes, the JSON goes before them
// after its length in four bytes, as `network.framed` writes it.
static JSValue host_java(JSContext *c, JSValueConst self, int n, JSValueConst *v) {
  (void)self;
  size_t len = 0;
  const uint8_t *at = n > 2 && !JS_IsUndefined(v[2]) ? JS_GetUint8Array(c, &len, v[2]) : NULL;
  if (JS_HasException(c)) return JS_EXCEPTION;
  Bytes op = bytes_of(c, v[0]), arg = bytes_of(c, v[1]);
  if (n > 2 && !JS_IsUndefined(v[2])) {
    Bytes frame = {malloc(4 + arg.len + len), 4 + arg.len + len};
    if (!frame.at) abort();
    for (int k = 0; k < 4; k++) frame.at[k] = arg.len >> (24 - 8 * k);
    memcpy(frame.at + 4, arg.at, arg.len);
    if (len) memcpy(frame.at + 4 + arg.len, at, len);
    let_go(&arg);
    arg = frame;
  }
  int32_t status = bridge_send(op.at, op.len, arg.at, arg.len);
  let_go(&op), let_go(&arg);
  size_t size = bridge_take(NULL, 0);
  uint8_t *said = malloc(size + 1);
  if (!said) abort();
  bridge_take(said, size);
  JSValue r = status ? JS_NULL : text_of(c, said, size);
  free(said);
  return r;
}

static int interrupted(JSContext *c, void *opaque) {
  (void)c;
  Engine *e = opaque;
  if (!e->dead && e->spent + worked_ms() - e->turn_start > e->limit) e->dead = too_long;
  return e->dead != NULL;
}

// ---- memory ----

// QuickJS's own limit is an error a plugin can catch and go on from, over and over; here the first refusal ends the
// engine.
static bool fits(Engine *e, size_t more) {
  if (e->held + more <= MEMORY_LIMIT) return true;
  if (!e->dead) e->dead = too_big;
  return false;
}
static void *hold(Engine *e, void *at) {
  if (at) e->held += malloc_usable_size(at);
  if (e->held > e->most) e->most = e->held;
  return at;
}
static void *js_get(void *o, size_t n) { return fits(o, n) ? hold(o, malloc(n)) : NULL; }
static void *js_get_zeros(void *o, size_t count, size_t n) {
  size_t all;
  return !__builtin_mul_overflow(count, n, &all) && fits(o, all) ? hold(o, calloc(count, n)) : NULL;
}
static void js_put(void *o, void *at) {
  ((Engine *)o)->held -= malloc_usable_size(at);
  free(at);
}
static void *js_regrow(void *o, void *at, size_t n) {
  Engine *e = o;
  size_t had = malloc_usable_size(at);
  if (n > had && !fits(e, n - had)) return NULL;
  void *to = realloc(at, n);
  if (!to) return NULL;
  e->held -= had;
  return hold(e, to);
}
static size_t js_size(const void *at) { return malloc_usable_size((void *)at); }
static const JSMallocFunctions memory = {js_get_zeros, js_get, js_put, js_regrow, js_size};

// ---- running ----

static void swallow(JSContext *c) { JS_FreeValue(c, JS_GetException(c)); }

static void run_jobs(Engine *e) {
  JSContext *c;
  int r;
  while (!e->dead && (r = JS_ExecutePendingJob(e->rt, &c)) != 0) if (r < 0) swallow(c);
}

// Takes the arguments over.
static JSValue call_api(Engine *e, const char *name, int n, JSValue *v) {
  JSValue f = JS_GetPropertyStr(e->cx, e->api, name);
  JSValue r = e->dead ? JS_UNDEFINED : JS_Call(e->cx, f, JS_UNDEFINED, n, v);
  JS_FreeValue(e->cx, f);
  for (int i = 0; i < n; i++) JS_FreeValue(e->cx, v[i]);
  if (JS_IsException(r)) { swallow(e->cx); r = JS_UNDEFINED; }
  run_jobs(e);
  return r;
}

static size_t stack_left(void) {
  enum { WANTED = 16 << 20, SPARE = 256 << 10 };
  pthread_attr_t a;
  void *base = NULL;
  size_t size = 0;
  char here;
  if (pthread_getattr_np(pthread_self(), &a)) return SPARE;
  pthread_attr_getstack(&a, &base, &size);
  pthread_attr_destroy(&a);
  size_t left = (size_t)(&here - (char *)base);
  return left > (size_t)WANTED + SPARE ? WANTED : left > 2 * SPARE ? left - SPARE : left / 2;
}

// The engine moves between threads, whose stacks lie elsewhere.
static void turn(Engine *e) {
  JS_UpdateStackTop(e->rt);
  JS_SetMaxStackSize(e->rt, stack_left());
  e->turn_start = worked_ms();
}
static void turned(Engine *e) { e->spent += worked_ms() - e->turn_start; }

static JSValue compiled(JSContext *c) {
  pthread_mutex_lock(&gate);
  Bytes code = runtime;
  pthread_mutex_unlock(&gate);
  return code.at ? JS_ReadObject(c, code.at, code.len, JS_READ_OBJ_BYTECODE) : JS_ThrowInternalError(c, "no runtime");
}

int32_t lnb_js_has_runtime(void) {
  pthread_mutex_lock(&gate);
  int32_t has = runtime.at != NULL;
  pthread_mutex_unlock(&gate);
  return has;
}

// Compiles the runtime once; every engine starts from the result. 0 when it does not compile.
int32_t lnb_js_set_runtime(const uint8_t *source, size_t len) {
  if (lnb_js_has_runtime()) return 1;
  JSRuntime *rt = JS_NewRuntime();
  JSContext *c = rt ? JS_NewContext(rt) : NULL;
  if (!c) return 0;
  JS_SetMaxStackSize(rt, stack_left());
  Bytes text = copy(source, len);
  JSValue code = JS_Eval(c, (char *)text.at, len, "plugins_runtime.js", JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_COMPILE_ONLY);
  let_go(&text);
  size_t size = 0;
  uint8_t *made = JS_IsException(code) ? NULL : JS_WriteObject(c, &size, code, JS_WRITE_OBJ_BYTECODE);
  if (made) {
    pthread_mutex_lock(&gate);
    if (!runtime.at) runtime = copy(made, size);
    pthread_mutex_unlock(&gate);
    js_free(c, made);
  }
  JS_FreeValue(c, code);
  JS_FreeContext(c);
  JS_FreeRuntime(rt);
  return lnb_js_has_runtime();
}

static void add_host(Engine *e) {
  static const struct { const char *name; int args; JSCFunction *run; } all[] = {
    {"now", 0, host_now}, {"encode", 1, host_encode}, {"decode", 1, host_decode}, {"isUtf8", 1, host_is_utf8},
    {"base64", 1, host_base64}, {"post", 4, host_post}, {"done", 4, host_done}, {"java", 3, host_java},
  };
  static const char *const words[] = {"agent", "zone", "language"};
  JSContext *c = e->cx;
  JSValue host = JS_NewObject(c), global = JS_GetGlobalObject(c);
  for (size_t i = 0; i < sizeof all / sizeof *all; i++)
    JS_SetPropertyStr(c, host, all[i].name, JS_NewCFunction(c, all[i].run, all[i].name, all[i].args));
  for (int i = 0; i < 3; i++)
    JS_SetPropertyStr(c, host, words[i], JS_NewCFunctionMagic(c, host_word, words[i], 0, JS_CFUNC_generic_magic, i));
  JS_SetPropertyStr(c, global, "__host", host);
  JS_FreeValue(c, global);
}

// ---- finding and letting go ----

static void destroy(Engine *e) {
  if (e->cx) {
    JS_UpdateStackTop(e->rt);
    JS_FreeValue(e->cx, e->api);
    JS_FreeContext(e->cx);
  }
  if (e->rt) JS_FreeRuntime(e->rt);
  drop_list(&e->starts), drop_list(&e->answers), drop_list(&e->asks), drop_list(&e->writes);
  for (Call *k; (k = e->calls);) { e->calls = k->next; let_go(&k->text), let_go(&k->marks); free(k); }
  let_go(&e->name), let_go(&e->agent), let_go(&e->zone), let_go(&e->language), let_go(&e->said);
  pthread_cond_destroy(&e->news);
  pthread_mutex_destroy(&e->lock);
  free(e);
}

static void unlist(Engine *e) {
  for (Engine **at = &engines; *at; at = &(*at)->next) if (*at == e) { *at = e->next; break; }
  e->listed = false;
}

// Needs the gate. Answers an engine to destroy after leaving it, the longest unused of too many idle ones.
static Engine *too_many(void) {
  int idle = 0;
  Engine *oldest = NULL;
  for (Engine *e = engines; e; e = e->next) {
    if (e->refs) continue;
    idle++;
    if (!oldest || e->used_at < oldest->used_at) oldest = e;
  }
  if (idle <= IDLE_KEPT) return NULL;
  unlist(oldest);
  return oldest;
}

// The engine of the plugin `name`, a new one when there is none. Every opening needs a `lnb_js_close`.
uint64_t lnb_js_open(const uint8_t *name, size_t len, int64_t limit) {
  pthread_mutex_lock(&gate);
  Engine *e = engines;
  while (e && !same(e->name, name, len)) e = e->next;
  if (!e) {
    e = calloc(1, sizeof *e);
    if (!e) abort();
    e->name = copy(name, len);
    e->timer_at = -1;
    e->store_seen = UINT64_MAX;
    e->limit = limit;
    pthread_condattr_t clock;
    pthread_condattr_init(&clock);
    pthread_condattr_setclock(&clock, CLOCK_MONOTONIC);
    pthread_mutex_init(&e->lock, NULL);
    pthread_cond_init(&e->news, &clock);
    pthread_condattr_destroy(&clock);
    e->listed = true;
    e->next = engines;
    engines = e;
  }
  e->refs++;
  e->used_at = ++uses;
  pthread_mutex_unlock(&gate);
  return (uint64_t)e;
}

// Keeps the engine for one more thread, which closes it too.
void lnb_js_hold(uint64_t h) {
  pthread_mutex_lock(&gate);
  ((Engine *)h)->refs++;
  pthread_mutex_unlock(&gate);
}

void lnb_js_close(uint64_t h) {
  Engine *e = (Engine *)h, *gone = NULL;
  pthread_mutex_lock(&gate);
  if (e->dead && e->listed) unlist(e);
  if (!--e->refs) gone = e->listed ? too_many() : e;
  pthread_mutex_unlock(&gate);
  if (gone) destroy(gone);
}

// The next call starts the plugin anew. Calls under way end in the old engine, as in LNReader.
void lnb_js_forget(const uint8_t *name, size_t len) {
  Engine *gone = NULL;
  pthread_mutex_lock(&gate);
  for (Engine *e = engines; e; e = e->next) {
    if (!same(e->name, name, len)) continue;
    unlist(e);
    if (!e->refs) gone = e;
    break;
  }
  pthread_mutex_unlock(&gate);
  if (gone) destroy(gone);
}

// Forgets every engine and every note, for a restored backup that brings other plugins.
void lnb_js_forget_all(void) {
  Engine *gone = NULL;
  pthread_mutex_lock(&gate);
  for (Engine *e; (e = engines);) {
    unlist(e);
    if (!e->refs) e->next = gone, gone = e;
  }
  for (Note *n; (n = notes);) { notes = n->next; let_go(&n->name); let_go(&n->text); free(n); }
  pthread_mutex_unlock(&gate);
  for (Engine *e; (e = gone);) { gone = e->next; destroy(e); }
}

// ---- calls ----

int64_t lnb_js_start(uint64_t h, const uint8_t *flow, size_t flow_len, const uint8_t *args, size_t len) {
  Engine *e = (Engine *)h;
  Call *k = calloc(1, sizeof *k);
  if (!k) abort();
  pthread_mutex_lock(&e->lock);
  int64_t id = k->id = ++e->next_call;
  k->next = e->calls;
  e->calls = k;
  Item *i = item(id, true);
  i->op = copy(flow, flow_len);
  i->head = copy(args, len);
  push(&e->starts, i);
  pthread_cond_broadcast(&e->news);
  pthread_mutex_unlock(&e->lock);
  return id;
}

void lnb_js_answer(uint64_t h, int64_t id, int32_t ok, const uint8_t *head, size_t head_len, const uint8_t *body, size_t len) {
  Engine *e = (Engine *)h;
  Item *i = item(id, ok != 0);
  i->head = copy(head, head_len);
  i->body = copy(body, len);
  pthread_mutex_lock(&e->lock);
  e->asked--;
  push(&e->answers, i);
  pthread_cond_broadcast(&e->news);
  pthread_mutex_unlock(&e->lock);
}

// Waits for the next thing the thread of call `id` has to do. ASKED puts a request in `took`; DONE and FAILED
// put the call's words and marks there, and forget the call.
int32_t lnb_js_wait(uint64_t h, int64_t id, uint64_t *took) {
  Engine *e = (Engine *)h;
  int32_t what = 0;
  pthread_mutex_lock(&e->lock);
  while (!what) {
    Call **at = &e->calls;
    while (*at && (*at)->id != id) at = &(*at)->next;
    Call *k = *at;
    const char *fail = NULL;
    if (!k || k->heard) what = k && k->ok ? DONE : FAILED;
    else if (k->ended || (e->dead && e->busy)) {}  // The thread that owns the engine still stores what it wrote.
    else if (e->dead) fail = e->dead;
    else if (e->asks.first) { *took = (uint64_t)pop(&e->asks); what = ASKED; break; }
    else if (!e->busy) {
      bool due = e->timer_at >= 0 && e->timer_at <= now_ms();
      if (!e->ready) what = LOAD;
      else if (e->starts.first || e->answers.first || due) what = RUN;
      else if (!e->asked && e->timer_at < 0) fail = silent;
      if (what) { e->busy = true; break; }
    }
    if (fail) { k->text = copy(fail, strlen(fail)); what = FAILED; }
    if (what) {
      Item *i = item(id, what == DONE);
      if (k) { i->head = k->text, i->body = k->marks; *at = k->next; free(k); }
      *took = (uint64_t)i;
      break;
    }
    if (e->busy || e->timer_at < 0) { pthread_cond_wait(&e->news, &e->lock); continue; }
    struct timespec t = {e->timer_at / 1000, e->timer_at % 1000 * 1000000};
    pthread_cond_timedwait(&e->news, &e->lock, &t);
  }
  pthread_mutex_unlock(&e->lock);
  return what;
}

// ---- for the thread that owns the engine ----

// Makes the engine ready for its first plugin. 0 when the runtime does not run.
int32_t lnb_js_begin(uint64_t h, const uint8_t *agent, size_t agent_len, const uint8_t *zone, size_t zone_len,
                     const uint8_t *language, size_t language_len) {
  Engine *e = (Engine *)h;
  if (e->cx) return 1;
  e->agent = copy(agent, agent_len);
  e->zone = copy(zone, zone_len);
  e->language = copy(language, language_len);
  e->rt = JS_NewRuntime2(&memory, e);
  e->cx = e->rt ? JS_NewContext(e->rt) : NULL;
  if (!e->cx) return 0;
  // Collecting starts when this much was added; pages make trees of many megabytes that stay alive.
  JS_SetGCThreshold(e->rt, 32 << 20);
  JS_SetInterruptHandler(e->rt, interrupted, e);
  JS_SetContextOpaque(e->cx, e);
  e->api = JS_UNDEFINED;
  turn(e);
  add_host(e);
  JSValue code = compiled(e->cx);
  JSValue r = JS_IsException(code) ? code : JS_EvalFunction(e->cx, code);
  bool ok = !JS_IsException(r);
  if (!ok) swallow(e->cx);
  JS_FreeValue(e->cx, r);
  JSValue global = JS_GetGlobalObject(e->cx);
  e->api = JS_GetPropertyStr(e->cx, global, "__runtime");
  JSAtom name = JS_NewAtom(e->cx, "__runtime");
  JS_DeleteProperty(e->cx, global, name, 0);
  JS_FreeAtom(e->cx, name);
  JS_FreeValue(e->cx, global);
  run_jobs(e);
  turned(e);
  return ok && JS_IsObject(e->api);
}

// Whether the plugin's kept values changed since they were last handed over.
int32_t lnb_js_store_old(uint64_t h, uint64_t version) { return ((Engine *)h)->store_seen != version; }

void lnb_js_store(uint64_t h, uint64_t version, const uint8_t *pairs, size_t len) {
  Engine *e = (Engine *)h;
  turn(e);
  JSValue v[] = {text_of(e->cx, pairs, len)};
  JS_FreeValue(e->cx, call_api(e, "store", 1, v));
  e->store_seen = version;
  turned(e);
}

// Runs a plugin's code. What the plugin says of itself waits in `lnb_js_said`; it is empty when the code fails.
void lnb_js_load(uint64_t h, const uint8_t *id, size_t id_len, const uint8_t *code, size_t len) {
  Engine *e = (Engine *)h;
  e->spent = 0;
  turn(e);
  JSValue v[] = {text_of(e->cx, id, id_len), text_of(e->cx, code, len)};
  JSValue r = call_api(e, "load", 2, v);
  let_go(&e->said);
  e->said = JS_IsString(r) ? bytes_of(e->cx, r) : copy("", 0);
  JS_FreeValue(e->cx, r);
  turned(e);
  if (e->dead) e->said.len = 0;
}
uint64_t lnb_js_said(uint64_t h, uint8_t *out, size_t cap) { return give(((Engine *)h)->said, out, cap); }

void lnb_js_unload(uint64_t h, const uint8_t *id, size_t len) {
  Engine *e = (Engine *)h;
  if (e->dead) return;
  turn(e);
  JSValue v[] = {text_of(e->cx, id, len)};
  JS_FreeValue(e->cx, call_api(e, "forget", 1, v));
  turned(e);
}

// Takes in what came and runs what is due.
void lnb_js_run(uint64_t h) {
  Engine *e = (Engine *)h;
  JSContext *c = e->cx;
  turn(e);
  for (;;) {
    pthread_mutex_lock(&e->lock);
    Item *start = pop(&e->starts), *answer = start ? NULL : pop(&e->answers);
    pthread_mutex_unlock(&e->lock);
    if (start) {
      JSValue v[] = {JS_NewInt64(c, start->id), text_of(c, e->name.at, e->name.len),
                     text_of(c, start->op.at, start->op.len), text_of(c, start->head.at, start->head.len)};
      drop_item(start);
      JS_FreeValue(c, call_api(e, "start", 4, v));
    } else if (answer) {
      Bytes body = answer->body;
      answer->body = (Bytes){0};
      JSValue v[] = {JS_NewInt64(c, answer->id), JS_NewBool(c, answer->ok),
                     text_of(c, answer->head.at, answer->head.len),
                     buffer(c, body)};
      drop_item(answer);
      JS_FreeValue(c, call_api(e, "answer", 4, v));
    } else break;
    if (e->dead) break;
  }
  // A timer that sets itself again at once must not keep this thread from storing and sending.
  for (int i = 0; i < 100 && !e->dead; i++) {
    JSValue r = call_api(e, "timer", 0, NULL);
    bool ran = JS_ToBool(c, r) == 1;
    JS_FreeValue(c, r);
    if (!ran) break;
  }
  int64_t in = -1;
  JSValue r = call_api(e, "next", 0, NULL);
  if (JS_IsNumber(r)) JS_ToInt64(c, &in, r);
  JS_FreeValue(c, r);
  turned(e);
  pthread_mutex_lock(&e->lock);
  e->timer_at = in < 0 ? -1 : now_ms() + in;
  pthread_mutex_unlock(&e->lock);
}

// The next value to store, or 0.
uint64_t lnb_js_write(uint64_t h) {
  Engine *e = (Engine *)h;
  pthread_mutex_lock(&e->lock);
  Item *i = pop(&e->writes);
  pthread_mutex_unlock(&e->lock);
  return (uint64_t)i;
}

// Gives the engine back. `loaded` is false when the plugin could not be loaded.
void lnb_js_rest(uint64_t h, int32_t loaded) {
  Engine *e = (Engine *)h;
  pthread_mutex_lock(&e->lock);
  if (!loaded && !e->dead) e->dead = broken;
  for (Call *k = e->calls; k; k = k->next) k->heard = k->ended;
  e->ready = true;
  e->busy = false;
  pthread_cond_broadcast(&e->news);
  pthread_mutex_unlock(&e->lock);
}

// The most bytes the engine ever held, for measuring.
int64_t lnb_js_memory(uint64_t h) { return ((Engine *)h)->most; }

// ---- items ----

int64_t lnb_js_item_id(uint64_t i) { return ((Item *)i)->id; }
uint64_t lnb_js_item_op(uint64_t i, uint8_t *out, size_t cap) { return give(((Item *)i)->op, out, cap); }
uint64_t lnb_js_item_head(uint64_t i, uint8_t *out, size_t cap) { return give(((Item *)i)->head, out, cap); }
uint64_t lnb_js_item_body(uint64_t i, uint8_t *out, size_t cap) { return give(((Item *)i)->body, out, cap); }
void lnb_js_item_free(uint64_t i) { drop_item((Item *)i); }

// ---- notes: what the installed plugins say of themselves, for as long as the app runs ----

void lnb_js_note(const uint8_t *name, size_t name_len, const uint8_t *text, size_t len) {
  pthread_mutex_lock(&gate);
  Note **at = &notes;
  while (*at && !same((*at)->name, name, name_len)) at = &(*at)->next;
  Note *n = *at;
  if (n) { *at = n->next; let_go(&n->name); let_go(&n->text); free(n); }
  if (len) {
    n = calloc(1, sizeof *n);
    if (!n) abort();
    n->name = copy(name, name_len);
    n->text = copy(text, len);
    n->next = notes;
    notes = n;
  }
  pthread_mutex_unlock(&gate);
}

uint64_t lnb_js_noted(const uint8_t *name, size_t name_len, uint8_t *out, size_t cap) {
  uint64_t len = 0;
  pthread_mutex_lock(&gate);
  for (Note *n = notes; n; n = n->next) if (same(n->name, name, name_len)) len = give(n->text, out, cap);
  pthread_mutex_unlock(&gate);
  return len;
}
