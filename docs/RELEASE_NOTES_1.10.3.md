# V1.10.3 GitHub 登录与写作体验优化

## 问题修复

- **GitHub 登录**。使用 PaperThink 独立授权，支持自动续期。旧账户可在「设置 → 账户与同步」点击「使用 PaperThink 重新授权」，无需手动配置令牌。
- **账户邮箱**。授权后优先显示 GitHub 已验证的主邮箱。区分权限不足和临时连接失败，首页用户名随背景调整颜色。
- **论文预览**。改进 LaTeX 算法的分行、缩进和条件分支显示，减少伪代码挤成一段的问题。
- **侧栏与大纲**。减轻拖动侧栏时的排版负担。大纲可一键收起说明，保留题目与各级标题。
- **待办事项**。左滑删除，右滑完成。优化已完成分组，减少长列表中的视觉干扰。

## 使用说明

仅在 https://github.com/login/device 输入本次设备码，核对应用名称和账号后授权。论文备份所需的仓库读写权限覆盖账号可访问的私有仓库。登录不会自动上传论文。

[查看完整使用说明](https://github.com/GADCA/PaperThink/blob/v1.10.3/docs/USER_GUIDE.md)

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.10.3/PaperThink-Setup-1.10.3-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.10.3/PaperThink-Portable-1.10.3-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.10.3/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
