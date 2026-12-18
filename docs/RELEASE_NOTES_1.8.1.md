# V1.8.1 更新代理与下载重试

## 新增功能

- **更新代理**。在「设置 → 软件更新」中选择跟随系统、直接连接或本机 HTTP 代理。默认使用 Windows 手动代理设置，仅影响软件更新。

## 体验优化

- **单文件重试**。下载时遇到连接超时或中断，自动重试当前文件，最多两次。同一次更新中已完成的文件无需重新下载。
- **失败提示**。区分检查更新和下载失败，针对连接超时、代理配置和文件校验等问题给出提示。

## 升级说明

代理设置在升级到 V1.8.1 后生效。如果旧版本无法连接 GitHub，可临时开启全局代理后检查更新，或下载下方安装包。选择「本机 HTTP 代理」时，请填写代理软件的 HTTP 或混合端口。

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.8.1/PaperThink-Setup-1.8.1-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.8.1/PaperThink-Portable-1.8.1-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.8.1/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
