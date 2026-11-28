# PMaster Workspace

一个面向 macOS 和 Windows 的本地项目工作台。从 PMaster 的「项目」页提取，独立运行。它登记项目文件夹，并提供搜索、归类和外部工具入口。项目文件保存在原目录。

## 下载与启动

| 平台 | ZIP 文件名 | 解压后打开 |
| --- | --- | --- |
| macOS 13+ · Apple Silicon | `PMaster-Workspace-0.1.0-mac-arm64.zip` | `PMaster Workspace.app` |
| macOS 13+ · Intel | `PMaster-Workspace-0.1.0-mac-x64.zip` | `PMaster Workspace.app` |
| Windows 10/11 · x64 | `PMaster-Workspace-0.1.0-win-x64.zip` | `PMaster-Workspace.exe` |
| Windows 11 · ARM64 | `PMaster-Workspace-0.1.0-win-arm64.zip` | `PMaster-Workspace.exe` |

Windows 需要保留完整解压目录，运行时文件位于 EXE 旁边。项目库保存在系统的用户应用数据目录，换用新版本时可继续读取。当前 macOS 包使用临时签名，Windows 包未签名。通过网络下载后，系统可能显示发布者提示。 [Apple 对 macOS 发布者提示的说明](https://support.apple.com/zh-cn/102445)

## 日常使用

- 点击「添加项目」选择一个或多个文件夹，也可以将文件夹拖到主区域、侧栏分类或分类卡片。重复登记同一路径会选中现有项目。
- 通过左侧分类树浏览多级分类，通过面包屑返回上级。分类可以在侧栏右键创建子分类、编辑和删除。删除分类时，直属项目和子分类会提升一级。可搜索与原版对应的 61 个图标，也可以选择系统默认色或预设色。
- 通过项目行左端手柄拖动项目，也可以用右键菜单移动分类、调整别名、收藏、复制路径或移出列表。「项目详情」提供标签编辑、路径重新定位和 Git 分支。
- 双击项目或点击行内打开按钮，使用绑定的 IDE 打开。可以从识别到的 IDE 中选择，或手动选择 macOS 的 `.app` 与 Windows 的 `.exe`。自动选择会尝试已识别的 IDE，随后使用系统文件管理器。GitHub Desktop 快捷入口需要预先安装 GitHub Desktop，Windows 支持默认安装位置。
- 使用 `⌘F` / `Ctrl+F` 聚焦搜索，匹配当前视图内的名称、绝对路径或标签。使用 `⌘I` / `Ctrl+I` 切换项目详情。

## 导入原 PMaster 项目库

在侧栏底部选择「项目库 → 导入原 PMaster 数据」，再选择含有 `projects.json`、`categories.json` 的文件夹。原 macOS 应用一般将它们存放在 `~/Library/Application Support/PMaster`。

导入保留分类层级、项目路径、别名、标签和收藏。已有同 ID 或同目录的项目会保留当前记录。外部应用的绑定按机器设置。换系统或目录发生变化时，在项目详情中选择「重新定位目录」和「选择应用」，重新绑定即可。

「导出项目库」保存一个 JSON 备份，可以通过「导入项目库」合并到另一台电脑。备份包含项目元数据和本地路径。

## 开发与打包

需要 Node.js 24 或更新版本。

```sh
npm ci
npm start
npm test
npm run smoke
```

在 macOS 上打包：

```sh
npm run dist:mac -- --arm64 --x64
```

在 Windows 上打包：

```powershell
npm run dist:win -- --x64 --arm64
```

ZIP 生成在 `dist/`。将本目录作为独立仓库的根目录时，GitHub Actions 会在四种目标架构上分别运行模型测试、桌面交互测试和发布包测试，并上传通过验收的 ZIP。发布包测试从解压后的程序入口启动应用，验证文件夹拖入、Git 分支读取、收藏和重启恢复。

## 许可证

项目采用 [MIT](LICENSE) 许可证。分类图标使用 [Lucide](assets/Lucide-LICENSE.txt)，预设调色板来自 [Open Color](assets/OpenColor-LICENSE.txt)。
