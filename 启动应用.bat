@echo off
chcp 65001 >nul
echo 正在启动 活细胞成像类器官药物毒性实时评价系统...
echo.
set PATH=C:\msys64\mingw64\bin;%PATH%
cd /d "%~dp0"
npx tauri dev
pause
