@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到Node.js，请先安装Node.js 24或更新版本，然后重新打开此文件。
  pause
  exit /b 1
)
if not exist ".env" node tools/setup-local.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
echo 请在浏览器打开 http://localhost:3000
echo 第一次启用请用记事本打开.env，复制SETUP_KEY后面的初始化密钥。
echo 此窗口需要保持打开。关闭后服务停止，数据仍保留在data目录。
node server.mjs
pause
