// Built by build-windows.mjs. One x64 Shell operation per confirmed Git path.
// Declare only the Win64 ABI used here so the macOS cross-build needs no Windows SDK.
using U32 = unsigned int;
using U64 = unsigned long long;
using Handle = void *;
struct Guid { U32 a; unsigned short b, c; unsigned char d[8]; };
struct FileInfo {
    U32 attributes, times[6], volume, sizeHi, sizeLo, links, idHi, idLo;
};
struct BasicInfo { U64 created, accessed, written, changed; U32 attributes; };
extern "C" {
#define API __declspec(dllimport)
API wchar_t *GetCommandLineW();
API wchar_t **CommandLineToArgvW(const wchar_t *, int *);
API Handle CreateFileW(const wchar_t *, U32, U32, Handle, U32, U32, Handle);
API int GetFileInformationByHandle(Handle, FileInfo *);
API int GetFileInformationByHandleEx(Handle, int, void *, U32);
API int CloseHandle(Handle);
API void ExitProcess(U32);
API int CoInitializeEx(void *, U32);
API void CoUninitialize();
API int CoCreateInstance(const Guid &, Handle, U32, const Guid &, void **);
API int SHCreateItemFromParsingName(const wchar_t *, Handle, const Guid &, void **);
}

static constexpr Guid operationClass = {0x3ad05575,0x8857,0x4850,{0x92,0x77,0x11,0xb8,0x5b,0xdb,0x8e,0x09}};
static constexpr Guid operationID = {0x947aab5f,0x0a5c,0x4c13,{0xb4,0xd6,0x4b,0xf7,0x83,0x6f,0xc9,0xf8}};
static constexpr Guid itemID = {0x43826d1e,0xe718,0x42ee,{0xbc,0x55,0xa1,0xe2,0x61,0xc3,0x7b,0xfe}};
static constexpr Guid sinkID = {0x04b0f1a7,0x9490,0x44bc,{0x96,0xe1,0x42,0x96,0xa3,0x12,0x52,0xe2}};
static constexpr Guid unknownID = {0,0,0,{0xc0,0,0,0,0,0,0,0x46}};

static bool same(const Guid &a, const Guid &b) {
    if (a.a != b.a || a.b != b.b || a.c != b.c) return false;
    for (int i = 0; i < 8; ++i) if (a.d[i] != b.d[i]) return false;
    return true;
}

static U64 number(const wchar_t *s) {
    U64 value = 0;
    while (*s >= '0' && *s <= '9') value = value * 10 + (*s++ - '0');
    return *s ? 0 : value;
}

struct Sink {
    const wchar_t *path;
    U64 volume, id, ctime;
    bool moved = false;
    bool matches() {
        // OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT. Do not follow a replacement link.
        Handle handle = CreateFileW(path, 0x80, 7, nullptr, 3, 0x00200000, nullptr);
        if (handle == (Handle)-1) return false;
        FileInfo info;
        BasicInfo basic;
        bool valid = GetFileInformationByHandle(handle, &info) &&
            GetFileInformationByHandleEx(handle, 0, &basic, sizeof(basic)) &&
            !(info.attributes & (0x10 | 0x400)) && info.links == 1 &&
            info.volume == volume && ((U64(info.idHi) << 32) | info.idLo) == id &&
            (basic.changed - 116444736000000000ULL) * 100 == ctime;
        CloseHandle(handle);
        return valid;
    }

    // IFileOperationProgressSink lives through the synchronous PerformOperations call.
    virtual int QueryInterface(const Guid &iid, void **out) {
        *out = same(iid, unknownID) || same(iid, sinkID) ? this : nullptr;
        return *out ? 0 : 0x80004002;
    }
    virtual U32 AddRef() { return 2; }
    virtual U32 Release() { return 1; }
    virtual int StartOperations() { return 0; }
    virtual int FinishOperations(int) { return 0; }
    virtual int PreRenameItem(U32, Handle, Handle) { return 0; }
    virtual int PostRenameItem(U32, Handle, Handle, int, Handle) { return 0; }
    virtual int PreMoveItem(U32, Handle, Handle, Handle) { return 0; }
    virtual int PostMoveItem(U32, Handle, Handle, Handle, int, Handle) { return 0; }
    virtual int PreCopyItem(U32, Handle, Handle, Handle) { return 0; }
    virtual int PostCopyItem(U32, Handle, Handle, Handle, int, Handle) { return 0; }
    virtual int PreDeleteItem(U32 flags, Handle) {
        // Veto permanent deletion if the shell cannot recycle this item.
        return (flags & 0x80) && matches() ? 0 : 0x80004004;
    }
    virtual int PostDeleteItem(U32 flags, Handle, int result, Handle) {
        moved = (flags & 0x80) && result == 0;
        return 0;
    }
    virtual int PreNewItem(U32, Handle, Handle) { return 0; }
    virtual int PostNewItem(U32, Handle, Handle, Handle, U32, int, Handle) { return 0; }
    virtual int UpdateProgress(U32, U32) { return 0; }
    virtual int ResetTimer() { return 0; }
    virtual int PauseTimer() { return 0; }
    virtual int ResumeTimer() { return 0; }
};

struct Unknown {
    virtual int QueryInterface(const Guid &, void **) = 0;
    virtual U32 AddRef() = 0;
    virtual U32 Release() = 0;
};
struct Operation : Unknown {
    virtual int Advise() = 0;
    virtual int Unadvise() = 0;
    virtual int SetOperationFlags(U32) = 0;
    virtual int SetProgressMessage() = 0;
    virtual int SetProgressDialog() = 0;
    virtual int SetProperties() = 0;
    virtual int SetOwnerWindow() = 0;
    virtual int ApplyPropertiesToItem() = 0;
    virtual int ApplyPropertiesToItems() = 0;
    virtual int RenameItem() = 0;
    virtual int RenameItems() = 0;
    virtual int MoveItem() = 0;
    virtual int MoveItems() = 0;
    virtual int CopyItem() = 0;
    virtual int CopyItems() = 0;
    virtual int DeleteItem(Unknown *, Sink *) = 0;
    virtual int DeleteItems() = 0;
    virtual int NewItem() = 0;
    virtual int PerformOperations() = 0;
    virtual int GetAnyOperationsAborted(int *) = 0;
};

static bool recycle(Sink &sink) {
    Operation *op;
    if (!sink.matches() || CoCreateInstance(operationClass, nullptr, 1, operationID, (void **)&op) < 0) return false;
    Unknown *item;
    bool ok = false;
    if (SHCreateItemFromParsingName(sink.path, nullptr, itemID, (void **)&item) >= 0) {
        // RECYCLEONDELETE, EARLYFAILURE, NO_CONNECTED_ELEMENTS, NOERRORUI, SILENT, NOCONFIRMATION.
        int aborted = 1;
        ok = op->SetOperationFlags(0x80000 | 0x100000 | 0x2000 | 0x400 | 4 | 0x10) >= 0 &&
            op->DeleteItem(item, &sink) >= 0 && op->PerformOperations() >= 0 &&
            op->GetAnyOperationsAborted(&aborted) >= 0 && !aborted && sink.moved;
        item->Release();
    }
    op->Release();
    return ok;
}

extern "C" void start() {
    int count;
    auto args = CommandLineToArgvW(GetCommandLineW(), &count);
    if (!args || count != 5 || CoInitializeEx(nullptr, 2) < 0) { ExitProcess(1); return; }
    Sink sink;
    sink.path = args[1];
    sink.volume = number(args[2]);
    sink.id = number(args[3]);
    sink.ctime = number(args[4]);
    bool ok = recycle(sink);
    CoUninitialize();
    ExitProcess(ok ? 0 : 1);
}
