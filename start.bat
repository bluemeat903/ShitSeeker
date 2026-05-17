@echo off
REM ==========================================================
REM   ShitSeeker 本地启动脚本
REM   首次运行会安装依赖，之后双击直接启动 web 服务
REM ==========================================================

setlocal enabledelayedexpansion
cd /d "%~dp0"

set "MIRROR=https://pypi.tuna.tsinghua.edu.cn/simple"

echo 检查 Python...
python --version
if errorlevel 1 (
    echo   X 未检测到 Python，请先安装 Python 3.9+
    pause
    exit /b 1
)

echo.
echo 安装依赖（首次较慢，之后会跳过）...
python -m pip install -r requirements.txt -i %MIRROR%
if errorlevel 1 (
    echo   镜像失败，尝试默认源...
    python -m pip install -r requirements.txt
)

echo.
echo 启动 web 服务，访问 http://localhost:8765
echo （关闭本窗口即停止服务）
echo.
python app.py
pause
