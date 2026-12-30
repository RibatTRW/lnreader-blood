// The bridge's C half for replay.py on a developer's computer: it answers the sort keys and dates that
// plugins/Words.java answers on Android, from the same ICU library.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <unicode/ucol.h>
#include <unicode/ucal.h>
#include <unicode/ustring.h>

static _Thread_local struct { uint8_t *at; size_t len; } answer;

static void keep(const void *at, size_t len) {
  free(answer.at);
  answer.at = malloc(len + 1);
  memcpy(answer.at, at, len);
  answer.len = len;
}

// `text` is the last field of what intl.js sends, so it runs to the closing quote and brace.
static size_t text_field(const uint8_t *arg, size_t len, UChar *out) {
  static const char mark[] = "\"text\":\"";
  const char *from = memmem(arg, len, mark, sizeof mark - 1);
  size_t n = 0;
  if (!from) return 0;
  from += sizeof mark - 1;
  const char *end = (const char *)arg + len - 2;
  while (from < end) {
    if (*from == '\\') {
      char c = from[1];
      if (c == 'u') { char hex[5] = {0}; memcpy(hex, from + 2, 4); out[n++] = (UChar)strtoul(hex, NULL, 16); from += 6; continue; }
      out[n++] = c == 'n' ? '\n' : c == 't' ? '\t' : c == 'r' ? '\r' : c == 'b' ? '\b' : c == 'f' ? '\f' : c;
      from += 2;
      continue;
    }
    const char *to = from;
    while (to < end && *to != '\\') to++;
    UErrorCode e = U_ZERO_ERROR;
    int32_t made = 0;
    u_strFromUTF8(out + n, (int32_t)(to - from) + 1, &made, from, (int32_t)(to - from), &e);
    n += made;
    from = to;
  }
  return n;
}

int32_t bridge_send(const uint8_t *op, size_t op_len, const uint8_t *arg, size_t arg_len) {
  if (op_len == 16 && !memcmp(op, "plugins.sort_key", 16)) {
    static _Thread_local UCollator *order;
    UErrorCode e = U_ZERO_ERROR;
    if (!order) order = ucol_open("en-US", &e), ucol_setAttribute(order, UCOL_NORMALIZATION_MODE, UCOL_ON, &e);
    UChar *text = malloc((arg_len + 1) * sizeof *text);
    size_t n = text_field(arg, arg_len, text);
    int32_t size = ucol_getSortKey(order, text, (int32_t)n, NULL, 0);
    uint8_t *key = malloc(size);
    char *hex = malloc(size * 2 + 1);
    ucol_getSortKey(order, text, (int32_t)n, key, size);
    for (int32_t i = 0; i < size; i++) hex[2 * i] = "0123456789abcdef"[key[i] >> 4], hex[2 * i + 1] = "0123456789abcdef"[key[i] & 15];
    keep(hex, size * 2);
    free(text), free(key), free(hex);
    return 0;
  }
  keep("no Java here", 12);
  return 1;
}

uint64_t bridge_take(uint8_t *out, size_t cap) {
  size_t len = answer.len;
  if (len && cap >= len) { memcpy(out, answer.at, len); answer.len = 0; }
  return len;
}
