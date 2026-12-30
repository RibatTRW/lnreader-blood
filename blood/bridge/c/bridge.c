#ifdef __ANDROID__
#include <jni.h>
#endif
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

// Each thread keeps its own answer, so two parts can call Java at once.
static _Thread_local struct { uint8_t *at; size_t len; } answer;

enum { ANSWERED = 0, REFUSED = 1, NO_MEMORY = 2 };

static void let_go(void) {
  free(answer.at);
  answer.at = NULL;
  answer.len = 0;
}

static int32_t keep(int32_t status, const void *at, size_t len) {
  let_go();
  if (!len) return status;
  answer.at = malloc(len);
  if (!answer.at) return NO_MEMORY;
  memcpy(answer.at, at, len);
  answer.len = len;
  return status;
}

#ifdef __ANDROID__

static JavaVM *vm;
static jclass shell;
static jmethodID shell_call;
static jmethodID shell_words;

// Must run inside JNI_OnLoad: only there does FindClass see the app's own classes.
int32_t bridge_attach(uint64_t java_vm) {
  JNIEnv *env = NULL;
  vm = (JavaVM *)java_vm;
  if ((*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK) return -1;
  jclass found = (*env)->FindClass(env, "io/github/ribattrw/lnreaderblood/Shell");
  if (!found) return -1;
  shell = (*env)->NewGlobalRef(env, found);
  shell_call = (*env)->GetStaticMethodID(env, shell, "call", "([B[B)[B");
  shell_words = shell_call ? (*env)->GetStaticMethodID(env, shell, "words", "(Ljava/lang/Throwable;)[B") : NULL;
  return shell_words ? 0 : -1;
}

static jbyteArray bytes(JNIEnv *env, const uint8_t *at, size_t len) {
  jbyteArray out = (*env)->NewByteArray(env, (jsize)len);
  if (out && len) (*env)->SetByteArrayRegion(env, out, 0, (jsize)len, (const jbyte *)at);
  return out;
}

static int32_t keep_array(JNIEnv *env, int32_t status, jbyteArray from) {
  jsize n = from ? (*env)->GetArrayLength(env, from) : 0;
  jbyte *at = n ? (*env)->GetByteArrayElements(env, from, NULL) : NULL;
  status = n && !at ? NO_MEMORY : keep(status, at, (size_t)n);
  if (at) (*env)->ReleaseByteArrayElements(env, from, at, JNI_ABORT);
  (*env)->ExceptionClear(env);
  return status;
}

// Java turns its words into bytes itself. JNI's own text functions write a NUL, and half a surrogate pair,
// in a way that is not UTF-8, and Blood would lose the whole message.
static int32_t refuse(JNIEnv *env) {
  jthrowable thrown = (*env)->ExceptionOccurred(env);
  (*env)->ExceptionClear(env);
  jbyteArray said = thrown ? (*env)->CallStaticObjectMethod(env, shell, shell_words, thrown) : NULL;
  if ((*env)->ExceptionCheck(env)) {
    (*env)->ExceptionClear(env);
    said = NULL;
  }
  if (said) return keep_array(env, REFUSED, said);
  static const char none[] = "Java failed without a message";
  return keep(REFUSED, none, sizeof none - 1);
}

int32_t bridge_send(const uint8_t *op, size_t op_len, const uint8_t *arg, size_t arg_len) {
  JNIEnv *env = NULL;
  if (!vm || (*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK) {
    static const char none[] = "this thread was not started by Java";
    return keep(REFUSED, none, sizeof none - 1);
  }
  if (op_len > INT32_MAX || arg_len > INT32_MAX) {
    static const char big[] = "the argument is larger than a Java array";
    return keep(REFUSED, big, sizeof big - 1);
  }
  // Without a frame, a long Blood loop would overflow Java's table of local references.
  if ((*env)->PushLocalFrame(env, 8) != 0) return refuse(env);
  jbyteArray a = bytes(env, op, op_len), b = a ? bytes(env, arg, arg_len) : NULL;
  jbyteArray r = b ? (*env)->CallStaticObjectMethod(env, shell, shell_call, a, b) : NULL;
  int32_t status = (*env)->ExceptionCheck(env) ? refuse(env) : keep_array(env, ANSWERED, r);
  (*env)->PopLocalFrame(env, NULL);
  return status;
}

#else

// `blood test` runs on the build computer, where a part's Blood code works and Java is refused.
int32_t bridge_attach(uint64_t java_vm) { return java_vm ? -1 : 0; }

int32_t bridge_send(const uint8_t *op, size_t op_len, const uint8_t *arg, size_t arg_len) {
  (void)op, (void)op_len, (void)arg, (void)arg_len;
  static const char none[] = "there is no Java here";
  return keep(REFUSED, none, sizeof none - 1);
}

#endif

uint64_t bridge_take(uint8_t *out, size_t cap) {
  size_t len = answer.len;
  if (len && cap >= len) {
    memcpy(out, answer.at, len);
    let_go();
  }
  return len;
}
