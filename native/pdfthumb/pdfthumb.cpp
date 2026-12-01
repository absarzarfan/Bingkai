// Bingkai PDF thumbnail provider (IThumbnailProvider + IInitializeWithStream).
// Merender halaman pertama PDF dengan Windows.Data.Pdf (API bawaan Windows).
// Registrasi per-user (HKCU), tanpa admin. Lihat native/pdfthumb/README.md.
#include <windows.h>
#include <unknwn.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <thumbcache.h>

#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Storage.Streams.h>
#include <winrt/Windows.Data.Pdf.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.UI.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

// CLSID khusus Bingkai: {B7769F3F-0A1A-4344-83CB-52CDD642D914}
static const CLSID CLSID_BingkaiPdfThumb =
    {0xB7769F3F, 0x0A1A, 0x4344, {0x83, 0xCB, 0x52, 0xCD, 0xD6, 0x42, 0xD9, 0x14}};
static const wchar_t kClsidStr[] = L"{B7769F3F-0A1A-4344-83CB-52CDD642D914}";
static const wchar_t kThumbIid[] = L"{e357fccd-a995-4576-b01f-234630154e96}";
static const wchar_t kFriendlyName[] = L"Bingkai PDF Thumbnail Provider";

// Batas supaya Explorer tidak hang atau kehabisan memori.
static const ULONGLONG kMaxPdfBytes = 200ull * 1024 * 1024;  // 200 MB
static const UINT kMaxEdge = 4096;                            // sisi terpanjang thumbnail
static const DWORD kRenderTimeoutMs = 8000;                   // batas waktu render

static HMODULE g_module = nullptr;
static volatile LONG g_objects = 0;
static volatile LONG g_locks = 0;

static void ModuleAnchor() {}

// ---------------------------------------------------------------- render

struct Job {
  std::vector<BYTE> data;
  UINT cx = 256;
  HRESULT hr = E_FAIL;
  UINT w = 0, h = 0;
  std::vector<BYTE> px;  // BGRA premultiplied, top-down
  HANDLE done = nullptr;
  HMODULE keepAlive = nullptr;
  ~Job() {
    if (done) CloseHandle(done);
  }
};

static void RenderFirstPage(Job& job) {
  using namespace winrt::Windows::Data::Pdf;
  using namespace winrt::Windows::Storage::Streams;
  using namespace winrt::Windows::Graphics::Imaging;

  InMemoryRandomAccessStream src;
  {
    DataWriter writer(src);
    writer.WriteBytes(winrt::array_view<uint8_t const>(job.data.data(),
                                                       static_cast<uint32_t>(job.data.size())));
    writer.StoreAsync().get();
    writer.FlushAsync().get();
    writer.DetachStream();
  }
  src.Seek(0);

  PdfDocument doc = PdfDocument::LoadFromStreamAsync(src).get();
  if (doc.IsPasswordProtected() || doc.PageCount() == 0) {
    job.hr = E_FAIL;
    return;
  }
  PdfPage page = doc.GetPage(0);
  auto size = page.Size();
  if (!(size.Width >= 1.0f) || !(size.Height >= 1.0f)) {
    job.hr = E_FAIL;
    return;
  }
  double edge = std::min<UINT>(std::max<UINT>(job.cx, 1), kMaxEdge);
  double scale = edge / std::max(size.Width, size.Height);
  UINT w = std::max<UINT>(1, static_cast<UINT>(std::lround(size.Width * scale)));
  UINT h = std::max<UINT>(1, static_cast<UINT>(std::lround(size.Height * scale)));

  PdfPageRenderOptions opt;
  opt.DestinationWidth(w);
  opt.DestinationHeight(h);
  opt.BackgroundColor(winrt::Windows::UI::Colors::White());

  InMemoryRandomAccessStream out;
  page.RenderToStreamAsync(out, opt).get();
  page.Close();
  out.Seek(0);

  BitmapDecoder dec = BitmapDecoder::CreateAsync(out).get();
  PixelDataProvider pdp =
      dec.GetPixelDataAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Premultiplied,
                            BitmapTransform(), ExifOrientationMode::IgnoreExifOrientation,
                            ColorManagementMode::DoNotColorManage)
          .get();
  winrt::com_array<uint8_t> pixels = pdp.DetachPixelData();
  job.w = dec.PixelWidth();
  job.h = dec.PixelHeight();
  if (job.w == 0 || job.h == 0 ||
      pixels.size() < static_cast<size_t>(job.w) * job.h * 4) {
    job.hr = E_FAIL;
    return;
  }
  job.px.assign(pixels.begin(), pixels.begin() + static_cast<size_t>(job.w) * job.h * 4);
  job.hr = S_OK;
}

static DWORD WINAPI RenderThread(LPVOID param) {
  auto* holder = static_cast<std::shared_ptr<Job>*>(param);
  HMODULE keep = (*holder)->keepAlive;
  {
    std::shared_ptr<Job> job = *holder;
    delete holder;
    try {
      winrt::init_apartment(winrt::apartment_type::multi_threaded);
      try {
        RenderFirstPage(*job);
      } catch (...) {
        job->hr = E_FAIL;  // PDF rusak, format tidak didukung, dsb.
      }
      winrt::uninit_apartment();
    } catch (...) {
      job->hr = E_FAIL;
    }
    SetEvent(job->done);
  }
  FreeLibraryAndExitThread(keep, 0);
  return 0;
}

// Menjalankan render di thread terpisah dengan batas waktu. Jika lewat batas, thread
// dibiarkan selesai sendiri (DLL dijaga tetap termuat) dan kita kembalikan gagal.
static HRESULT RenderWithTimeout(std::shared_ptr<Job> job) {
  job->done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (!job->done) return E_FAIL;
  if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, reinterpret_cast<LPCWSTR>(&ModuleAnchor),
                          &job->keepAlive))
    return E_FAIL;
  auto* holder = new std::shared_ptr<Job>(job);
  HANDLE th = CreateThread(nullptr, 0, RenderThread, holder, 0, nullptr);
  if (!th) {
    delete holder;
    FreeLibrary(job->keepAlive);
    return E_FAIL;
  }
  CloseHandle(th);
  if (WaitForSingleObject(job->done, kRenderTimeoutMs) != WAIT_OBJECT_0) return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
  return job->hr;
}

static HBITMAP MakeBitmap(const Job& job) {
  BITMAPINFO bi = {};
  bi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bi.bmiHeader.biWidth = static_cast<LONG>(job.w);
  bi.bmiHeader.biHeight = -static_cast<LONG>(job.h);  // top-down
  bi.bmiHeader.biPlanes = 1;
  bi.bmiHeader.biBitCount = 32;
  bi.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HBITMAP bmp = CreateDIBSection(nullptr, &bi, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (!bmp || !bits) {
    if (bmp) DeleteObject(bmp);
    return nullptr;
  }
  std::memcpy(bits, job.px.data(), static_cast<size_t>(job.w) * job.h * 4);
  return bmp;
}

// ---------------------------------------------------------------- COM object

class ThumbProvider : public IInitializeWithStream, public IThumbnailProvider {
 public:
  ThumbProvider() : refs_(1) { InterlockedIncrement(&g_objects); }

  // IUnknown
  IFACEMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IInitializeWithStream)
      *ppv = static_cast<IInitializeWithStream*>(this);
    else if (riid == IID_IThumbnailProvider)
      *ppv = static_cast<IThumbnailProvider*>(this);
    else {
      *ppv = nullptr;
      return E_NOINTERFACE;
    }
    AddRef();
    return S_OK;
  }
  IFACEMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&refs_); }
  IFACEMETHODIMP_(ULONG) Release() override {
    ULONG r = InterlockedDecrement(&refs_);
    if (r == 0) {
      InterlockedDecrement(&g_objects);
      delete this;
    }
    return r;
  }

  // IInitializeWithStream
  IFACEMETHODIMP Initialize(IStream* stream, DWORD) override {
    if (!stream) return E_INVALIDARG;
    if (stream_) return HRESULT_FROM_WIN32(ERROR_ALREADY_INITIALIZED);
    stream_ = stream;
    stream_->AddRef();
    return S_OK;
  }

  // IThumbnailProvider
  IFACEMETHODIMP GetThumbnail(UINT cx, HBITMAP* phbmp, WTS_ALPHATYPE* pdwAlpha) override {
    if (!phbmp || !pdwAlpha) return E_POINTER;
    *phbmp = nullptr;
    *pdwAlpha = WTSAT_UNKNOWN;
    if (!stream_) return E_UNEXPECTED;
    try {
      auto job = std::make_shared<Job>();
      job->cx = cx;
      HRESULT hr = ReadAll(job->data);
      if (FAILED(hr)) return E_FAIL;
      hr = RenderWithTimeout(job);
      if (FAILED(hr)) return E_FAIL;  // Explorer memakai ikon biasa
      HBITMAP bmp = MakeBitmap(*job);
      if (!bmp) return E_FAIL;
      *phbmp = bmp;
      *pdwAlpha = WTSAT_ARGB;
      return S_OK;
    } catch (...) {
      return E_FAIL;
    }
  }

 private:
  ~ThumbProvider() {
    if (stream_) stream_->Release();
  }

  HRESULT ReadAll(std::vector<BYTE>& out) {
    STATSTG st = {};
    HRESULT hr = stream_->Stat(&st, STATFLAG_NONAME);
    if (FAILED(hr)) return hr;
    if (st.cbSize.QuadPart == 0 || st.cbSize.QuadPart > kMaxPdfBytes) return E_FAIL;
    LARGE_INTEGER zero = {};
    hr = stream_->Seek(zero, STREAM_SEEK_SET, nullptr);
    if (FAILED(hr)) return hr;
    out.resize(static_cast<size_t>(st.cbSize.QuadPart));
    size_t got = 0;
    while (got < out.size()) {
      ULONG want = static_cast<ULONG>(std::min<size_t>(out.size() - got, 1u << 20));
      ULONG read = 0;
      hr = stream_->Read(out.data() + got, want, &read);
      if (FAILED(hr)) return hr;
      if (read == 0) break;
      got += read;
    }
    if (got != out.size()) return E_FAIL;
    return S_OK;
  }

  volatile LONG refs_;
  IStream* stream_ = nullptr;
};

class Factory : public IClassFactory {
 public:
  IFACEMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IClassFactory) {
      *ppv = static_cast<IClassFactory*>(this);
      return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
  }
  IFACEMETHODIMP_(ULONG) AddRef() override { return 2; }
  IFACEMETHODIMP_(ULONG) Release() override { return 1; }
  IFACEMETHODIMP CreateInstance(IUnknown* outer, REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    *ppv = nullptr;
    if (outer) return CLASS_E_NOAGGREGATION;
    auto* p = new (std::nothrow) ThumbProvider();
    if (!p) return E_OUTOFMEMORY;
    HRESULT hr = p->QueryInterface(riid, ppv);
    p->Release();
    return hr;
  }
  IFACEMETHODIMP LockServer(BOOL lock) override {
    if (lock)
      InterlockedIncrement(&g_locks);
    else
      InterlockedDecrement(&g_locks);
    return S_OK;
  }
};

static Factory g_factory;

// ---------------------------------------------------------------- registrasi (HKCU)

// Kunci tempat handler thumbnail dipasang. Semuanya di bawah HKCU\Software\Classes.
static const wchar_t* const kTargets[] = {L".pdf", L"SystemFileAssociations\\.pdf"};

static std::wstring ModulePath() {
  wchar_t buf[MAX_PATH * 2];
  DWORD n = GetModuleFileNameW(g_module, buf, ARRAYSIZE(buf));
  return std::wstring(buf, n);
}

static std::wstring Classes(const std::wstring& sub) { return L"Software\\Classes\\" + sub; }

static bool ReadDefault(const std::wstring& path, std::wstring& out) {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, path.c_str(), 0, KEY_QUERY_VALUE, &k) != ERROR_SUCCESS) return false;
  wchar_t buf[512];
  DWORD sz = sizeof(buf), type = 0;
  LONG rc = RegQueryValueExW(k, nullptr, nullptr, &type, reinterpret_cast<BYTE*>(buf), &sz);
  RegCloseKey(k);
  if (rc != ERROR_SUCCESS || type != REG_SZ) return false;
  out.assign(buf, sz / sizeof(wchar_t));
  while (!out.empty() && out.back() == L'\0') out.pop_back();
  return true;
}

static bool SetValue(const std::wstring& path, const wchar_t* name, const std::wstring& value) {
  HKEY k;
  if (RegCreateKeyExW(HKEY_CURRENT_USER, path.c_str(), 0, nullptr, 0, KEY_SET_VALUE, nullptr, &k, nullptr) !=
      ERROR_SUCCESS)
    return false;
  LONG rc = RegSetValueExW(k, name, 0, REG_SZ, reinterpret_cast<const BYTE*>(value.c_str()),
                           static_cast<DWORD>((value.size() + 1) * sizeof(wchar_t)));
  RegCloseKey(k);
  return rc == ERROR_SUCCESS;
}

static bool KeyExists(const std::wstring& path) {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, path.c_str(), 0, KEY_READ, &k) != ERROR_SUCCESS) return false;
  RegCloseKey(k);
  return true;
}

// Hapus kunci hanya bila kosong (tanpa subkey, tanpa nilai). RegDeleteKeyW gagal bila punya subkey.
static void DeleteIfEmpty(const std::wstring& path) {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, path.c_str(), 0, KEY_READ, &k) != ERROR_SUCCESS) return;
  DWORD subkeys = 0, values = 0;
  RegQueryInfoKeyW(k, nullptr, nullptr, nullptr, &subkeys, nullptr, nullptr, &values, nullptr, nullptr, nullptr,
                   nullptr);
  RegCloseKey(k);
  if (subkeys == 0 && values == 0) RegDeleteKeyW(HKEY_CURRENT_USER, path.c_str());
}

static std::wstring ClsidKey() { return Classes(std::wstring(L"CLSID\\") + kClsidStr); }
static std::wstring RestoreKey() { return ClsidKey() + L"\\Restore"; }
static std::wstring SelfPrefix() { return L"Created:"; }

static HRESULT DoRegister() {
  std::wstring dll = ModulePath();
  if (dll.empty()) return E_FAIL;
  if (!SetValue(ClsidKey(), nullptr, kFriendlyName)) return E_FAIL;
  if (!SetValue(ClsidKey() + L"\\InprocServer32", nullptr, dll)) return E_FAIL;
  if (!SetValue(ClsidKey() + L"\\InprocServer32", L"ThreadingModel", L"Apartment")) return E_FAIL;

  for (const wchar_t* t : kTargets) {
    std::wstring target = Classes(t);
    std::wstring handlerKey = target + L"\\ShellEx\\" + kThumbIid;
    std::wstring prev;
    bool hadKey = KeyExists(handlerKey);
    bool hadValue = hadKey && ReadDefault(handlerKey, prev);
    if (hadValue && prev == kClsidStr) continue;  // sudah terpasang, jangan timpa cadangan
    // Cadangkan kondisi awal agar Unregister bisa mengembalikannya.
    if (hadValue) {
      if (!SetValue(RestoreKey(), t, prev)) return E_FAIL;
    } else {
      // Catat kunci induk mana yang belum ada, supaya bisa dibersihkan tepat.
      if (!KeyExists(target)) SetValue(RestoreKey(), (SelfPrefix() + L"target:" + t).c_str(), L"1");
      if (!KeyExists(target + L"\\ShellEx"))
        SetValue(RestoreKey(), (SelfPrefix() + L"shellex:" + t).c_str(), L"1");
    }
    if (!SetValue(handlerKey, nullptr, kClsidStr)) return E_FAIL;
  }
  SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
  return S_OK;
}

static bool ReadRestore(const std::wstring& name, std::wstring& out) {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, RestoreKey().c_str(), 0, KEY_QUERY_VALUE, &k) != ERROR_SUCCESS) return false;
  wchar_t buf[512];
  DWORD sz = sizeof(buf), type = 0;
  LONG rc = RegQueryValueExW(k, name.c_str(), nullptr, &type, reinterpret_cast<BYTE*>(buf), &sz);
  RegCloseKey(k);
  if (rc != ERROR_SUCCESS || type != REG_SZ) return false;
  out.assign(buf, sz / sizeof(wchar_t));
  while (!out.empty() && out.back() == L'\0') out.pop_back();
  return true;
}

static HRESULT DoUnregister() {
  for (const wchar_t* t : kTargets) {
    std::wstring target = Classes(t);
    std::wstring shellex = target + L"\\ShellEx";
    std::wstring handlerKey = shellex + L"\\" + kThumbIid;
    std::wstring cur;
    if (!ReadDefault(handlerKey, cur) || cur != kClsidStr) continue;  // bukan milik kita, biarkan

    std::wstring prev;
    if (ReadRestore(t, prev)) {
      SetValue(handlerKey, nullptr, prev);  // kembalikan handler lama
    } else {
      RegDeleteKeyW(HKEY_CURRENT_USER, handlerKey.c_str());
      std::wstring tmp;
      if (ReadRestore(SelfPrefix() + L"shellex:" + t, tmp)) DeleteIfEmpty(shellex);
      if (ReadRestore(SelfPrefix() + L"target:" + t, tmp)) DeleteIfEmpty(target);
    }
  }
  // Hapus CLSID (termasuk Restore dan InprocServer32).
  SHDeleteKeyW(HKEY_CURRENT_USER, ClsidKey().c_str());
  SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
  return S_OK;
}

// ---------------------------------------------------------------- ekspor DLL

BOOL APIENTRY DllMain(HMODULE module, DWORD reason, LPVOID) {
  if (reason == DLL_PROCESS_ATTACH) {
    g_module = module;
    DisableThreadLibraryCalls(module);
  }
  return TRUE;
}

STDAPI DllCanUnloadNow() { return (g_objects == 0 && g_locks == 0) ? S_OK : S_FALSE; }

STDAPI DllGetClassObject(REFCLSID clsid, REFIID riid, void** ppv) {
  if (!ppv) return E_POINTER;
  *ppv = nullptr;
  if (clsid != CLSID_BingkaiPdfThumb) return CLASS_E_CLASSNOTAVAILABLE;
  return g_factory.QueryInterface(riid, ppv);
}

STDAPI DllRegisterServer() { return DoRegister(); }
STDAPI DllUnregisterServer() { return DoUnregister(); }

// regsvr32 /n /i:user pdfthumb.dll  -> DllInstall(TRUE, L"user")
// regsvr32 /u /n /i:user pdfthumb.dll -> DllInstall(FALSE, L"user")
// Semua registrasi selalu per-user (HKCU); argumen cmdline diabaikan.
STDAPI DllInstall(BOOL install, PCWSTR) { return install ? DoRegister() : DoUnregister(); }
