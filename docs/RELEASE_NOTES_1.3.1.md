# V1.3.1 安装界面与目录选择优化

## 本版亮点

- **重排 Windows 安装界面**。上方显示 PaperThink 清晨云景，下方白底表单独立显示安装路径。浏览文件夹和恢复默认位置放在输入框下方。
- **支持选择安装目录**。可使用默认目录、输入完整路径，或浏览选择可写文件夹。遇到权限或路径错误时，可直接在当前页面更正。
- **完善新目录安装和快捷方式**。可以在旧窗口运行时把新版安装到空目录。安装完成后，桌面和开始菜单的 PaperThink 快捷方式指向新位置。保存工作并退出旧窗口后即可打开新版。

## 如何升级

已使用 Windows 正式版的用户可在「设置 → 软件更新」点击「检查更新」。开启自动检查后，V1.3 会自动下载所需文件。需要手动重启时，先保存手头的工作。当前使用源码版或旧本地部署的用户，可从下方获取正式版。

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.3.1/PaperThink-Setup-1.3.1-x64.exe)。从 Windows 文件资源管理器运行，可为当前用户选择安装位置。
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.3.1/PaperThink-Portable-1.3.1-x64.zip)。完整解压到可写目录，打开其中的 `PaperThink.exe`。
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.3.1/SHA256SUMS.txt)。

Windows 发行包未做 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和各文件的 SHA-256。
