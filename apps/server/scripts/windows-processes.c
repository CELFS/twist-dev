// Windows x64 Node-API binding. Use only owned job handles for shutdown.
// Fixed x64 system ABI declarations keep the macOS cross-build independent of a Windows SDK.
#define NAPI_EXTERN __declspec(dllimport)
#include <js_native_api.h>
typedef void *Handle;
typedef uint32_t Dword;
typedef uint64_t Time;
typedef struct {
  Dword size, usage, pid;
  uintptr_t heap;
  Dword module, threads, parent, priority, flags;
  char16_t file[260];
} ProcessEntry;
typedef struct {
  Dword size, faults;
  uintptr_t peak, resident, pools[6];
} Counters;
_Static_assert(sizeof(ProcessEntry) == 568 && sizeof(Counters) == 72, "Win64 ABI");
#define API __declspec(dllimport)
API Handle CreateJobObjectW(void*, void*);
API int AssignProcessToJobObject(Handle, Handle);
API int TerminateJobObject(Handle, Dword);
API int QueryInformationJobObject(Handle, int, void*, Dword, Dword*);
API int IsProcessInJob(Handle, Handle, int*);
API Handle OpenProcess(Dword, int, Dword);
API int GetProcessTimes(Handle, Time*, Time*, Time*, Time*);
API int K32GetProcessMemoryInfo(Handle, Counters*, Dword);
API Handle CreateToolhelp32Snapshot(Dword, Dword);
API int Process32FirstW(Handle, ProcessEntry*);
API int Process32NextW(Handle, ProcessEntry*);
API int CloseHandle(Handle);
API Handle GetProcessHeap(void);
API void *HeapAlloc(Handle, Dword, size_t);
API int HeapFree(Handle, Dword, void*);
API Dword GetExtendedTcpTable(void*, Dword*, int, Dword, int, Dword);
int _fltused = 0;

static napi_value fail(napi_env env) {
  napi_throw_error(env, NULL, "Cannot verify Windows process ownership");
  return NULL;
}
static napi_value number(napi_env env, double n) {
  napi_value v;
  napi_create_double(env, n, &v);
  return v;
}
static Dword argument(napi_env env, napi_callback_info info) {
  napi_value arg;
  size_t count = 1;
  Dword pid = 0;
  napi_get_cb_info(env, info, &count, &arg, NULL, NULL);
  if (count) napi_get_value_uint32(env, arg, &pid);
  return pid;
}
static Handle handle(napi_env env, napi_callback_info info) {
  napi_value arg;
  size_t count = 1;
  Handle job = NULL;
  napi_get_cb_info(env, info, &count, &arg, NULL, NULL);
  if (count) napi_get_value_external(env, arg, &job);
  return job;
}
static void dispose(napi_env env, void *data, void *hint) { CloseHandle(data); }

static napi_value bindJob(napi_env env, napi_callback_info info) {
  Handle child = OpenProcess(0x0101, 0, argument(env, info)); // SET_QUOTA | TERMINATE
  if (!child) return fail(env);
  Handle job = CreateJobObjectW(NULL, NULL);
  int ok = job && AssignProcessToJobObject(job, child);
  CloseHandle(child);
  napi_value v;
  if (!ok || napi_create_external(env, job, dispose, NULL, &v) != napi_ok) {
    if (job) CloseHandle(job);
    return fail(env);
  }
  return v;
}
static napi_value stopJob(napi_env env, napi_callback_info info) {
  Handle job = handle(env, info);
  if (!job || !TerminateJobObject(job, 1)) return fail(env);
  return NULL;
}
static napi_value active(napi_env env, napi_callback_info info) {
  Handle job = handle(env, info);
  struct { Time times[4]; Dword faults, total, live, ended; } accounting;
  if (!job || !QueryInformationJobObject(job, 1, &accounting, sizeof(accounting), NULL)) return fail(env);
  return number(env, accounting.live);
}
static napi_value members(napi_env env, napi_callback_info info) {
  Handle job = handle(env, info);
  if (!job) return fail(env);
  // Filter the snapshot by job PID before opening handles. Recheck ownership on the open handle.
  struct { Time times[4]; Dword faults, total, live, ended; } accounting;
  if (!QueryInformationJobObject(job, 1, &accounting, sizeof(accounting), NULL)) return fail(env);
  struct { Dword assigned, count; uintptr_t pids[]; } *list;
  Dword bytes = sizeof(*list) + sizeof(uintptr_t) * accounting.live;
  list = HeapAlloc(GetProcessHeap(), 0, bytes);
  if (!list) return fail(env);
  if (!QueryInformationJobObject(job, 3, list, bytes, NULL) || list->count != list->assigned) {
    HeapFree(GetProcessHeap(), 0, list);
    return fail(env);
  }
  Handle snap = CreateToolhelp32Snapshot(2, 0);
  if (snap == (Handle)-1) { HeapFree(GetProcessHeap(), 0, list); return fail(env); }
  ProcessEntry item;
  item.size = sizeof(item);
  napi_value rows;
  napi_create_array(env, &rows);
  Dword index = 0;
  if (!Process32FirstW(snap, &item)) { CloseHandle(snap); HeapFree(GetProcessHeap(), 0, list); return fail(env); }
  do {
    Dword i = 0;
    while (i < list->count && item.pid != list->pids[i]) i++;
    if (i == list->count) continue;
    Handle child = OpenProcess(0x1000, 0, item.pid);
    if (!child) continue;
    int owned = 0;
    Time start, end, kernel, user;
    Counters memory;
    memory.size = sizeof(memory);
    if (IsProcessInJob(child, job, &owned) && owned &&
        GetProcessTimes(child, &start, &end, &kernel, &user) &&
        K32GetProcessMemoryInfo(child, &memory, sizeof(memory))) {
      napi_value row, name;
      napi_create_object(env, &row);
      napi_create_string_utf16(env, item.file, NAPI_AUTO_LENGTH, &name);
      napi_set_named_property(env, row, "name", name);
      napi_set_named_property(env, row, "pid", number(env, item.pid));
      napi_set_named_property(env, row, "parent", number(env, item.parent));
      napi_set_named_property(env, row, "birth", number(env, start / 10));
      napi_set_named_property(env, row, "seconds", number(env, (kernel + user) / 1e7));
      napi_set_named_property(env, row, "bytes", number(env, memory.resident));
      napi_set_element(env, rows, index++, row);
    }
    CloseHandle(child);
  } while (Process32NextW(snap, &item));
  CloseHandle(snap);
  HeapFree(GetProcessHeap(), 0, list);
  return rows;
}
static napi_value listener(napi_env env, napi_callback_info info) {
  const Dword port = argument(env, info);
  Dword found = 0;
  for (int ipv6 = 0; ipv6 <= 1; ipv6++) {
    Dword size = 0, family = ipv6 ? 23 : 2;
    // TCP_TABLE_OWNER_PID_LISTENER, MIB_TCP{6}ROW_OWNER_PID
    if (GetExtendedTcpTable(NULL, &size, 0, family, 3, 0) != 122) return NULL;
    Dword *table = HeapAlloc(GetProcessHeap(), 0, size);
    if (!table) return NULL;
    int ok = !GetExtendedTcpTable(table, &size, 0, family, 3, 0);
    const Dword stride = ipv6 ? 14 : 6;
    if (ok) for (Dword i = 0; i < table[0]; ++i) {
      Dword *row = table + 1 + i * stride;
      Dword value = row[ipv6 ? 5 : 2], pid = row[stride - 1];
      if ((((value & 255) << 8) | ((value >> 8) & 255)) != port) continue;
      if (found && found != pid) { ok = 0; break; }
      found = pid;
    }
    HeapFree(GetProcessHeap(), 0, table);
    if (!ok) return NULL;
  }
  return found ? number(env, found) : NULL;
}

__declspec(dllexport) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value fn;
#define METHOD(name) napi_create_function(env,#name,NAPI_AUTO_LENGTH,name,NULL,&fn); napi_set_named_property(env,exports,#name,fn)
  METHOD(bindJob);
  METHOD(stopJob);
  METHOD(active);
  METHOD(members);
  METHOD(listener);
  return exports;
}
