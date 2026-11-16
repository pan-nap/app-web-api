@echo off
REM One-click download of TRTC local build deps (Windows batch)
REM Usage: double-click or run init-libs.bat in cmd
REM Download LiteAVSDK_Professional from Maven Central and extract classes.jar
REM Keep this file ASCII-only: cmd reads .bat in the system codepage, UTF-8 comments break parsing

set AAR_VERSION=13.3.0.20247
set LIBS_DIR=%~dp0..\utssdk\app-android\libs
set AAR_FILE=%LIBS_DIR%\LiteAVSDK_Professional-%AAR_VERSION%.aar
set JAR_FILE=%LIBS_DIR%\classes.jar
set AAR_URL=https://repo1.maven.org/maven2/com/tencent/liteav/LiteAVSDK_Professional/%AAR_VERSION%/LiteAVSDK_Professional-%AAR_VERSION%.aar

if not exist "%LIBS_DIR%" mkdir "%LIBS_DIR%"

if exist "%JAR_FILE%" (
    echo [OK] classes.jar already exists, skipping download
    exit /b 0
)

echo [Downloading] LiteAVSDK_Professional %AAR_VERSION% ...
curl -L -o "%AAR_FILE%" "%AAR_URL%"
if %ERRORLEVEL% neq 0 (
    echo [FAILED] Download failed
    exit /b 1
)

echo [Extracting] classes.jar ...
REM AAR is a zip: Git Bash ships GNU tar which cannot read it, so use the Windows bsdtar explicitly
if exist "%SystemRoot%\System32\tar.exe" (
    "%SystemRoot%\System32\tar.exe" -xf "%AAR_FILE%" -C "%LIBS_DIR%" classes.jar
)
if not exist "%JAR_FILE%" (
    REM Fallback: Expand-Archive only accepts the .zip suffix, so copy the AAR first
    copy /Y "%AAR_FILE%" "%LIBS_DIR%\tmp.zip" >nul
    powershell -NoProfile -Command "Expand-Archive -LiteralPath '%LIBS_DIR%\tmp.zip' -DestinationPath '%LIBS_DIR%' -Force"
    del "%LIBS_DIR%\tmp.zip" >nul 2>nul
)

if exist "%JAR_FILE%" (
    echo [OK] Done! classes.jar ready
    exit /b 0
) else (
    echo [FAILED] Extract failed
    exit /b 1
)
