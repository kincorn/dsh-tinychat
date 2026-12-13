@echo off
set ELECTRON_RUN_AS_NODE=1
set DSH_INSTALL_DIR=D:\Develop\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh
"%DSH_NODE_EXECUTABLE%" "%~dp0..\test\host.agents-md.mjs" %*
