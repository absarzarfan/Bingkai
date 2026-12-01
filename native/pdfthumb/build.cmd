@echo off
rem Membangun pdfthumb.dll (x64) dan pdfthumb_test.exe. Jalankan dari "x64 Native Tools Command Prompt"
rem atau setelah vcvars64.bat. Pemakaian: build.cmd [folder-keluaran]  (default: native\pdfthumb\out)
setlocal
set OUT=%~1
if "%OUT%"=="" set OUT=%~dp0out
if not exist "%OUT%" mkdir "%OUT%"
pushd "%~dp0"

cl /nologo /std:c++20 /EHsc /O2 /MT /W3 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX ^
  /guard:cf pdfthumb.cpp /LD /Fe:"%OUT%\pdfthumb.dll" /Fo:"%OUT%\\" ^
  /link /DEF:pdfthumb.def /DYNAMICBASE /NXCOMPAT /GUARD:CF ole32.lib oleaut32.lib advapi32.lib shell32.lib shlwapi.lib gdi32.lib user32.lib windowsapp.lib
if errorlevel 1 (popd & exit /b 1)

cl /nologo /std:c++20 /EHsc /O2 /MT /W3 /DUNICODE /D_UNICODE /DNOMINMAX ^
  pdfthumb_test.cpp /Fe:"%OUT%\pdfthumb_test.exe" /Fo:"%OUT%\\" ^
  /link ole32.lib advapi32.lib shlwapi.lib user32.lib gdi32.lib
if errorlevel 1 (popd & exit /b 1)

popd
echo OK: %OUT%\pdfthumb.dll
endlocal
