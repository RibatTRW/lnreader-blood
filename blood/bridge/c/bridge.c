#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static JavaVM *vm;
static jclass shell;
static jmethodID shell_call;
static jmethodID to_string;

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

// Must run inside JNI_OnLoad: only there does FindClass see the app's own classes.
int32_t bridge_attach(uint64_t java_vm) {
  JNIEnv *env = NULL;
  vm = (JavaVM *)java_vm;
  if ((*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK) return -1;
  jclass found = (*env)->FindClass(env, "io/github/ribattrw/lnreaderblood/Shell");
  if (!found) return -1;
  shell = (*env)->NewGlobalRef(env, found);
  shell_call = (*env)->GetStaticMethodID(env, shell, "call", "([B[B)[B");
  jclass object = (*env)->FindClass(env, "java/lang/Object");
  to_string = object ? (*env)->GetMethodID(env, object, "toString", "()Ljava/lang/String;") : NULL;
  return shell_call && to_string ? 0 : -1;
}

static jbyteArray bytes(JNIEnv *env, const uint8_t *at, size_t len) {
  jbyteArray out = (*env)->NewByteArray(env, (jsize)len);
  if (out && len) (*env)->SetByteArrayRegion(env, out, 0, (jsize)len, (const jbyte *)at);
  return out;
}

static int32_t refuse(JNIEnv *env) {
  jthrowable thrown = (*env)->ExceptionOccurred(env);
  (*env)->ExceptionClear(env);
  jstring text = thrown ? (*env)->CallObjectMethod(env, thrown, to_string) : NULL;
  if ((*env)->ExceptionCheck(env)) (*env)->ExceptionClear(env);
  const char *utf = text ? (*env)->GetStringUTFChars(env, text, NULL) : NULL;
  (*env)->ExceptionClear(env);
  const char *said = utf ? utf : "Java failed without a message";
  int32_t status = keep(REFUSED, said, strlen(said));
  if (utf) (*env)->ReleaseStringUTFChars(env, text, utf);
  return status;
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
  int32_t status;
  jbyteArray a = bytes(env, op, op_len), b = a ? bytes(env, arg, arg_len) : NULL;
  jbyteArray r = b ? (*env)->CallStaticObjectMethod(env, shell, shell_call, a, b) : NULL;
  if ((*env)->ExceptionCheck(env)) {
    status = refuse(env);
  } else {
    jsize n = r ? (*env)->GetArrayLength(env, r) : 0;
    jbyte *at = n ? (*env)->GetByteArrayElements(env, r, NULL) : NULL;
    status = n && !at ? NO_MEMORY : keep(ANSWERED, at, (size_t)n);
    if (at) (*env)->ReleaseByteArrayElements(env, r, at, JNI_ABORT);
    (*env)->ExceptionClear(env);
  }
  (*env)->PopLocalFrame(env, NULL);
  return status;
}

uint64_t bridge_take(uint8_t *out, size_t cap) {
  size_t len = answer.len;
  if (len && cap >= len) {
    memcpy(out, answer.at, len);
    let_go();
  }
  return len;
}
