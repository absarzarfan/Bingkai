; Opsi installer NSIS: thumbnail PDF di File Explorer (komponen native resources\pdfthumb.dll).
; Registrasi per-user lewat regsvr32 (/n /i:user), tanpa admin. DLL disalin ke
; %LOCALAPPDATA%\Bingkai\pdfthumb\pdfthumb-<versi>.dll supaya pembaruan aplikasi tidak
; menimpa file yang sedang dimuat Explorer. Logika yang sama ada di src/core/pdfthumb.js.
!include "LogicLib.nsh"
!include "x64.nsh"
!include "nsDialogs.nsh"

!ifndef BUILD_UNINSTALLER
  Var PdfThumbCheck
  Var PdfThumbState
!endif

; Fungsi halaman didefinisikan lewat makro karena ${isUpdated} (plugin StdUtils) baru
; bisa dipakai setelah header installer dimuat, bukan saat file ini di-include.
!macro PdfThumbPageFuncs
  Function PdfThumbPageCreate
    ; Lewati pada mode senyap, pembaruan, OS 32-bit, atau build tanpa DLL.
    ${If} ${Silent}
      Abort
    ${EndIf}
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    ${IfNot} ${RunningX64}
      Abort
    ${EndIf}
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Thumbnail PDF" "Pilihan tambahan untuk File Explorer"
    ${NSD_CreateLabel} 0 0 100% 34u "Tampilkan halaman pertama PDF sebagai ikon di File Explorer. Berlaku untuk akun Windows ini saja dan tidak memerlukan hak admin. Bisa diubah kapan saja di Pengaturan, dan dibersihkan otomatis saat Bingkai dihapus."
    Pop $0
    ${NSD_CreateCheckbox} 0 42u 100% 12u "Aktifkan thumbnail PDF di File Explorer"
    Pop $PdfThumbCheck
    ${If} $PdfThumbState == 1
      ${NSD_Check} $PdfThumbCheck
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function PdfThumbPageLeave
    ${NSD_GetState} $PdfThumbCheck $PdfThumbState
  FunctionEnd
!macroend

!macro customInit
  ; Bawaan: aktif. Pilihan sebelumnya (HKCU\Software\Bingkai\PdfThumb) dihormati saat install ulang.
  StrCpy $PdfThumbState 1
  ReadRegStr $0 HKCU "Software\Bingkai" "PdfThumb"
  ${If} $0 == "0"
    StrCpy $PdfThumbState 0
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  !insertmacro PdfThumbPageFuncs
  Page custom PdfThumbPageCreate PdfThumbPageLeave
!macroend

!macro customInstall
  WriteRegStr HKCU "Software\Bingkai" "PdfThumb" "$PdfThumbState"
  ${If} $PdfThumbState == 1
  ${AndIf} ${RunningX64}
  ${AndIf} ${FileExists} "$INSTDIR\resources\pdfthumb.dll"
    CreateDirectory "$LOCALAPPDATA\Bingkai\pdfthumb"
    CopyFiles /SILENT "$INSTDIR\resources\pdfthumb.dll" "$LOCALAPPDATA\Bingkai\pdfthumb\pdfthumb-${VERSION}.dll"
    ; ExecWait menunggu regsvr32 selesai dan mengembalikan exit code (0 = berhasil).
    ; Installer 32-bit: matikan redirect agar regsvr32 64-bit yang jalan, sebab DLL-nya x64.
    ${DisableX64FSRedirection}
    ExecWait '"$WINDIR\System32\regsvr32.exe" /s /n /i:user "$LOCALAPPDATA\Bingkai\pdfthumb\pdfthumb-${VERSION}.dll"' $0
    ${EnableX64FSRedirection}
    ${If} $0 != 0
      DetailPrint "Thumbnail PDF: regsvr32 gagal dengan kode $0 (aplikasi tetap terpasang, aktifkan ulang di Pengaturan)"
      WriteRegStr HKCU "Software\Bingkai" "PdfThumb" "0"
    ${Else}
      DetailPrint "Thumbnail PDF: aktif"
    ${EndIf}
  ${EndIf}
!macroend

; Dijalankan sebelum file aplikasi dihapus, termasuk saat pembaruan (uninstaller lama).
!macro customUnInstall
  ${If} ${RunningX64}
    ${DisableX64FSRedirection}
    FindFirst $2 $3 "$LOCALAPPDATA\Bingkai\pdfthumb\pdfthumb-*.dll"
    ${DoWhile} $3 != ""
      ExecWait '"$WINDIR\System32\regsvr32.exe" /u /s /n /i:user "$LOCALAPPDATA\Bingkai\pdfthumb\$3"' $1
      ${If} $1 != 0
        DetailPrint "Thumbnail PDF: unregister $3 gagal dengan kode $1"
      ${EndIf}
      FindNext $2 $3
    ${Loop}
    FindClose $2
    ${EnableX64FSRedirection}
  ${EndIf}
  ; Hapus salinan DLL bila tidak sedang dimuat Explorer; yang terkunci dibiarkan.
  Delete "$LOCALAPPDATA\Bingkai\pdfthumb\pdfthumb-*.dll"
  RMDir "$LOCALAPPDATA\Bingkai\pdfthumb"
  RMDir "$LOCALAPPDATA\Bingkai"
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Bingkai" "PdfThumb"
    DeleteRegKey /ifempty HKCU "Software\Bingkai"
  ${EndIf}
!macroend
