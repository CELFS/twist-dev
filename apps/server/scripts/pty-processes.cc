// Linked into the macOS PTY binding by build-pty.mjs. Never inspect arguments or environments.
#include <libproc.h>
#include <mach/mach_time.h>
#include <sys/resource.h>
#include <napi.h>
#include <unistd.h>
#include <vector>

static bool identity(pid_t pid, proc_bsdinfo& info) {
  return pid > 1 && pid != getpid() &&
    proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) == sizeof(info) &&
    info.pbi_pid == static_cast<uint32_t>(pid);
}

static double birth(const proc_bsdinfo& info) {
  return info.pbi_start_tvsec * 1000000.0 + info.pbi_start_tvusec;
}

static Napi::Value processBirth(const Napi::CallbackInfo& args) {
  proc_bsdinfo info;
  if (!identity(args[0].As<Napi::Number>().Int32Value(), info)) return args.Env().Undefined();
  return Napi::Number::New(args.Env(), birth(info));
}

// Sample only known members. Recheck birth after reading counters to reject recycled PIDs.
static Napi::Value processUsage(const Napi::CallbackInfo& args) {
  const pid_t pid = args[0].As<Napi::Number>().Int32Value();
  rusage_info_v2 usage{};
  proc_bsdinfo info;
  mach_timebase_info_data_t clock;
  if (proc_pid_rusage(pid, RUSAGE_INFO_V2, reinterpret_cast<rusage_info_t*>(&usage)) != 0 ||
      !identity(pid, info) || birth(info) != args[1].As<Napi::Number>().DoubleValue() ||
      mach_timebase_info(&clock) != KERN_SUCCESS) return args.Env().Undefined();
  auto row = Napi::Object::New(args.Env());
  row.Set("name", info.pbi_name[0] ? info.pbi_name : info.pbi_comm);
  row.Set("bytes", static_cast<double>(usage.ri_resident_size));
  row.Set("seconds", (usage.ri_user_time + usage.ri_system_time) * 1e-9 * clock.numer / clock.denom);
  return row;
}

static Napi::Value processTable(const Napi::CallbackInfo& args) {
  auto env = args.Env();
  const int size = proc_listpids(PROC_UID_ONLY, getuid(), nullptr, 0);
  if (size <= 0) throw Napi::Error::New(env, "Cannot enumerate terminal processes");
  std::vector<pid_t> pids(size / sizeof(pid_t));
  const int bytes = proc_listpids(PROC_UID_ONLY, getuid(), pids.data(), size);
  if (bytes <= 0 || bytes >= size) throw Napi::Error::New(env, "Incomplete process list");
  auto result = Napi::Array::New(env);
  uint32_t index = 0;
  for (size_t i = 0; i < bytes / sizeof(pid_t); i++) {
    const pid_t pid = pids[i];
    proc_bsdinfo info;
    if (!identity(pid, info)) continue;
    const pid_t session = getsid(pid);
    auto row = Napi::Array::New(env, 4);
    row.Set(0u, pid);
    row.Set(1u, info.pbi_ppid);
    row.Set(2u, session);
    row.Set(3u, birth(info));
    result.Set(index++, row);
  }
  return result;
}
