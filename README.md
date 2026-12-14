# 音乐下载 Next

[EchoMusicNext](https://github.com/hoowhoami/EchoMusicNext) 的第三方音乐下载插件，使用 Qt Quick 和宿主的下载服务。无需额外安装下载器。

**[下载 v1.4.0 安装包](https://github.com/E7G/echo-music-download-next/releases/download/v1.4.0/echo-music-download-next-1.4.0.echomod)** · [所有版本](https://github.com/E7G/echo-music-download-next/releases) · [MIT 许可](LICENSE)

![音乐下载 Next 深色界面，使用示例数据](docs/dark.png)

[浅色界面](docs/light.png) · [下载设置](docs/settings.png)（预览均为示例数据）

## 安装与使用

1. 使用 **EchoMusicNext 0.1.13 或更高版本**，插件 SDK 1.x。已在 Windows 版 0.1.13 验证加载。
2. 从 Releases 下载以 `.echomod` 结尾的文件，不要选 GitHub 自动生成的 Source code 压缩包。
3. 在播放器的插件管理中选择本地安装，导入插件并启用「音乐下载 Next」。
4. 打开侧栏「音乐下载」，选择可写目录。点击「下载当前歌曲」，或在歌曲菜单中选择「下载到本地」。

## 功能

- **单曲与批量**：支持播放栏、歌曲菜单、播放队列和酷狗歌单，可按歌单建立子文件夹。
- **音质与命名**：标准、高品、FLAC 优先或自动；可自定义歌手和歌名的排列顺序。
- **任务管理**：显示进度和速度，支持暂停、继续、重试、搜索与批量操作。
- **附加文件**：可选导出含可用翻译的 LRC 和独立封面，不改写音频标签。
- **清理本地文件**：可选在移除已完成下载记录时一并删除音频、同名 LRC 和封面；默认关闭，自动历史轮换不会删文件。

## 权限与限制

插件使用 `kugouApi` 查询歌曲、音源及歌词，使用 `downloads` 传输文件，使用 `localFiles` 访问授权目录。音源和音质取决于服务端返回及账号权限，请仅保存有权下载的音乐。

断点续传取决于音源服务器与链接是否有效。宿主最多保留 64 条原生任务记录；满额后滚动移除最早的已完成记录，但自动轮换始终保留本地文件。手动删除时是否同时删除本地文件由设置控制。尚未提交给宿主的等待项不会跨重启保留。更多细节见 [插件说明](src/README.md)。

## 测试与打包

安装 Node.js 24 后，在仓库根目录执行，无需安装 npm 依赖：

```sh
node --test
node tools/build.mjs
```

测试使用模拟宿主和示例曲目，不登录账号、不访问音源。打包脚本只读取 `src/`，在 `dist/` 生成安装包和 SHA-256 校验文件。发布版使用 Node.js 24.14.0 构建。

- [插件入口](src/entry.mjs) · [下载页](src/DownloadPage.qml) · [插件清单](src/manifest.json)
- 插件基于 [HaydenXue/echo-music-download](https://github.com/HaydenXue/echo-music-download) 的 1.1.2 版继续开发；保留上游 MIT 版权声明，并注明本项目适配与修改。打包函数取自 [EchoMusicNextPlugins](https://github.com/hoowhoami/EchoMusicNextPlugins/blob/64f00f6bba15572f825f2fb589145203baa3d5dc/packages/tools/archives.mjs)，其许可见 [tools/LICENSE](tools/LICENSE)。
