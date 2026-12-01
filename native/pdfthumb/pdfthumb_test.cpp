// Uji asap untuk pdfthumb.dll (dijalankan di CI): memuat DLL, membuat provider,
// merender PDF kecil, memastikan PDF rusak/kosong gagal tanpa crash, dan
// memastikan Register/Unregister per-user mengembalikan registry seperti semula.
// Pemakaian: pdfthumb_test.exe <path pdfthumb.dll>
#include <windows.h>
#include <shlwapi.h>
#include <thumbcache.h>

#include <cstdio>
#include <string>
#include <vector>

static const CLSID kClsid = {0xB7769F3F, 0x0A1A, 0x4344, {0x83, 0xCB, 0x52, 0xCD, 0xD6, 0x42, 0xD9, 0x14}};
static int g_fail = 0;

#define CHECK(cond, msg)                                       \
  do {                                                         \
    if (cond) {                                                \
      std::printf("ok   : %s\n", msg);                         \
    } else {                                                   \
      std::printf("GAGAL: %s (baris %d)\n", msg, __LINE__);    \
      ++g_fail;                                                \
    }                                                          \
  } while (0)

typedef HRESULT(STDAPICALLTYPE* GetClassObjectFn)(REFCLSID, REFIID, void**);
typedef HRESULT(STDAPICALLTYPE* InstallFn)(BOOL, PCWSTR);

static std::string MakePdf(bool encryptedMarker) {
  (void)encryptedMarker;
  std::string out = "%PDF-1.4\n";
  std::vector<size_t> off;
  auto obj = [&](const std::string& body) {
    off.push_back(out.size());
    out += std::to_string(off.size()) + " 0 obj\n" + body + "\nendobj\n";
  };
  obj("<</Type/Catalog/Pages 2 0 R>>");
  obj("<</Type/Pages/Kids[3 0 R]/Count 1>>");
  obj("<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]/Contents 4 0 R/Resources<<>>>>");
  std::string content = "0 0 0 rg 20 20 100 100 re f";
  obj("<</Length " + std::to_string(content.size()) + ">>\nstream\n" + content + "\nendstream");
  size_t xref = out.size();
  out += "xref\n0 5\n0000000000 65535 f \n";
  for (size_t o : off) {
    char line[32];
    std::snprintf(line, sizeof(line), "%010zu 00000 n \n", o);
    out += line;
  }
  out += "trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n" + std::to_string(xref) + "\n%%EOF\n";
  return out;
}

static HRESULT Thumb(GetClassObjectFn getObj, const std::string& bytes, UINT cx, HBITMAP* bmp, WTS_ALPHATYPE* alpha) {
  IClassFactory* cf = nullptr;
  HRESULT hr = getObj(kClsid, IID_IClassFactory, reinterpret_cast<void**>(&cf));
  if (FAILED(hr)) return hr;
  IInitializeWithStream* init = nullptr;
  hr = cf->CreateInstance(nullptr, IID_IInitializeWithStream, reinterpret_cast<void**>(&init));
  cf->Release();
  if (FAILED(hr)) return hr;
  IStream* st = SHCreateMemStream(reinterpret_cast<const BYTE*>(bytes.data()), static_cast<UINT>(bytes.size()));
  hr = init->Initialize(st, STGM_READ);
  IThumbnailProvider* tp = nullptr;
  if (SUCCEEDED(hr)) hr = init->QueryInterface(IID_IThumbnailProvider, reinterpret_cast<void**>(&tp));
  if (SUCCEEDED(hr)) {
    hr = tp->GetThumbnail(cx, bmp, alpha);
    tp->Release();
  }
  init->Release();
  if (st) st->Release();
  return hr;
}

static bool KeyHasDefault(const wchar_t* path, std::wstring* val) {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, path, 0, KEY_QUERY_VALUE, &k) != ERROR_SUCCESS) return false;
  wchar_t buf[256];
  DWORD sz = sizeof(buf), type = 0;
  LONG rc = RegQueryValueExW(k, nullptr, nullptr, &type, reinterpret_cast<BYTE*>(buf), &sz);
  RegCloseKey(k);
  if (rc != ERROR_SUCCESS) return false;
  if (val) *val = buf;
  return true;
}

static bool KeyExists(const wchar_t* path) {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, path, 0, KEY_READ, &k) != ERROR_SUCCESS) return false;
  RegCloseKey(k);
  return true;
}

int wmain(int argc, wchar_t** argv) {
  if (argc < 2) {
    std::printf("pemakaian: pdfthumb_test <dll>\n");
    return 2;
  }
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  HMODULE dll = LoadLibraryW(argv[1]);
  CHECK(dll != nullptr, "LoadLibrary pdfthumb.dll");
  if (!dll) return 1;
  auto getObj = reinterpret_cast<GetClassObjectFn>(GetProcAddress(dll, "DllGetClassObject"));
  auto install = reinterpret_cast<InstallFn>(GetProcAddress(dll, "DllInstall"));
  CHECK(getObj && install && GetProcAddress(dll, "DllRegisterServer") && GetProcAddress(dll, "DllUnregisterServer") &&
            GetProcAddress(dll, "DllCanUnloadNow"),
        "semua ekspor ada");
  if (!getObj || !install) return 1;

  // --- render PDF valid
  HBITMAP bmp = nullptr;
  WTS_ALPHATYPE alpha = WTSAT_UNKNOWN;
  HRESULT hr = Thumb(getObj, MakePdf(false), 256, &bmp, &alpha);
  CHECK(SUCCEEDED(hr) && bmp, "PDF valid menghasilkan bitmap");
  if (SUCCEEDED(hr) && bmp) {
    BITMAP b = {};
    GetObjectW(bmp, sizeof(b), &b);
    std::printf("     ukuran bitmap %ldx%ld\n", b.bmWidth, b.bmHeight);
    CHECK(b.bmHeight == 256 && b.bmWidth >= 169 && b.bmWidth <= 173, "sisi terpanjang = 256, rasio 2:3");
    bool dark = false, light = false;
    const BYTE* px = static_cast<const BYTE*>(b.bmBits);
    for (LONG i = 0; px && i < b.bmWidth * b.bmHeight; ++i) {
      if (px[i * 4] < 40 && px[i * 4 + 1] < 40 && px[i * 4 + 2] < 40) dark = true;
      if (px[i * 4] > 240 && px[i * 4 + 1] > 240 && px[i * 4 + 2] > 240) light = true;
    }
    CHECK(dark && light, "bitmap berisi kotak hitam di latar putih");
    DeleteObject(bmp);
  }
  // ukuran kecil
  bmp = nullptr;
  hr = Thumb(getObj, MakePdf(false), 32, &bmp, &alpha);
  CHECK(SUCCEEDED(hr) && bmp, "cx=32 berhasil");
  if (bmp) DeleteObject(bmp);

  // --- kasus gagal: harus E_FAIL dan tidak crash
  bmp = nullptr;
  hr = Thumb(getObj, std::string("ini bukan pdf sama sekali, hanya teks acak"), 256, &bmp, &alpha);
  CHECK(FAILED(hr) && !bmp, "teks acak -> gagal");
  bmp = nullptr;
  hr = Thumb(getObj, std::string(), 256, &bmp, &alpha);
  CHECK(FAILED(hr) && !bmp, "stream kosong -> gagal");
  bmp = nullptr;
  std::string trunc = MakePdf(false).substr(0, 120);
  hr = Thumb(getObj, trunc, 256, &bmp, &alpha);
  CHECK(FAILED(hr) && !bmp, "PDF terpotong -> gagal");
  bmp = nullptr;
  hr = Thumb(getObj, MakePdf(false), 0, &bmp, &alpha);
  CHECK(!FAILED(hr) || !bmp, "cx=0 tidak crash");
  if (bmp) DeleteObject(bmp);

  // --- registrasi per-user dan pemulihan
  const wchar_t* kHandler = L"Software\\Classes\\.pdf\\ShellEx\\{e357fccd-a995-4576-b01f-234630154e96}";
  const wchar_t* kHandler2 = L"Software\\Classes\\SystemFileAssociations\\.pdf\\ShellEx\\{e357fccd-a995-4576-b01f-234630154e96}";
  const wchar_t* kClsidKey = L"Software\\Classes\\CLSID\\{B7769F3F-0A1A-4344-83CB-52CDD642D914}";
  bool hadPdf = KeyExists(L"Software\\Classes\\.pdf");
  bool hadSfa = KeyExists(L"Software\\Classes\\SystemFileAssociations\\.pdf");
  CHECK(!KeyHasDefault(kHandler, nullptr), "awal: belum ada handler HKCU .pdf");

  CHECK(install(TRUE, L"user") == S_OK, "DllInstall(TRUE) sukses");
  std::wstring v;
  CHECK(KeyHasDefault(kHandler, &v) && v == L"{B7769F3F-0A1A-4344-83CB-52CDD642D914}", "handler .pdf menunjuk CLSID kita");
  CHECK(KeyHasDefault(kHandler2, &v) && v == L"{B7769F3F-0A1A-4344-83CB-52CDD642D914}", "handler SystemFileAssociations menunjuk CLSID kita");
  CHECK(KeyExists(kClsidKey), "CLSID terdaftar di HKCU");
  CHECK(install(TRUE, L"user") == S_OK, "DllInstall kedua (idempoten)");

  CHECK(install(FALSE, L"user") == S_OK, "DllInstall(FALSE) sukses");
  CHECK(!KeyHasDefault(kHandler, nullptr) && !KeyHasDefault(kHandler2, nullptr), "handler dihapus");
  CHECK(!KeyExists(kClsidKey), "CLSID dihapus");
  CHECK(KeyExists(L"Software\\Classes\\.pdf") == hadPdf, "kunci .pdf kembali ke kondisi awal");
  CHECK(KeyExists(L"Software\\Classes\\SystemFileAssociations\\.pdf") == hadSfa, "kunci SystemFileAssociations\\.pdf kembali ke kondisi awal");

  // --- pemulihan handler pihak lain
  {
    HKEY k;
    RegCreateKeyExW(HKEY_CURRENT_USER, kHandler, 0, nullptr, 0, KEY_SET_VALUE, nullptr, &k, nullptr);
    const wchar_t other[] = L"{11111111-2222-3333-4444-555555555555}";
    RegSetValueExW(k, nullptr, 0, REG_SZ, reinterpret_cast<const BYTE*>(other), sizeof(other));
    RegCloseKey(k);
    install(TRUE, L"user");
    CHECK(KeyHasDefault(kHandler, &v) && v == L"{B7769F3F-0A1A-4344-83CB-52CDD642D914}", "menimpa handler pihak lain saat aktif");
    install(FALSE, L"user");
    CHECK(KeyHasDefault(kHandler, &v) && v == other, "handler pihak lain dikembalikan saat Unregister");
    SHDeleteKeyW(HKEY_CURRENT_USER, L"Software\\Classes\\.pdf\\ShellEx");
    if (!hadPdf) SHDeleteKeyW(HKEY_CURRENT_USER, L"Software\\Classes\\.pdf");
    if (!hadSfa) SHDeleteKeyW(HKEY_CURRENT_USER, L"Software\\Classes\\SystemFileAssociations\\.pdf");
  }

  std::printf(g_fail ? "\n%d uji GAGAL\n" : "\nsemua uji lulus\n", g_fail);
  return g_fail ? 1 : 0;
}
