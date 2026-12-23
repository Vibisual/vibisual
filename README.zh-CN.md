<div align="center">

# Vibisual

### 首个面向 AI 编程代理的可视化开发环境。

</div>

<img src="docs/media/demo.gif" alt="Vibisual 演示 —— 代理读取和修改的文件以气泡形式出现在地图上，热力图按活动量着色" width="100%" />

<div align="center">

在画布上设计你的代理团队，看着它们工作，并就地修改。

免费、开源的 Claude Code 与 Codex 桌面应用（GUI）：实时可视化多代理与子代理的运行，
带写入审批、内置编辑器和用量面板。

*See your AI agents think.*

**[vibisual.pro](https://vibisual.pro)** — 项目主页 · [文档](https://vibisual.pro/docs/) · [博客](https://vibisual.pro/blog/)

[![Website](https://img.shields.io/badge/website-vibisual.pro-0ea5b7)](https://vibisual.pro)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/Vibisual/vibisual/total?label=downloads&color=blue)](https://github.com/Vibisual/vibisual/releases)
[![Node.js](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)](https://nodejs.org)
[![Built with Claude Code](https://img.shields.io/badge/built%20with-Claude%20Code-7c3aed)](https://claude.com/claude-code)
[![Status: early](https://img.shields.io/badge/status-early-orange)](#)

[English](README.md) · 简体中文

</div>

---

## IDE → ADE → VDE

编程代理不打字。它们**行动** —— 读文件、执行命令、派生别的代理。可我们用来观察它们的工具
依然是文本：一个终端、一段对话记录、一张任务清单。

| | 谁写代码 | 你做什么 | 例子 |
|---|---|---|---|
| **IDE** | 你 | **敲**代码 | VS Code、Cursor |
| **ADE** | 代理 | **读**终端 | Warp |
| **VDE** | 一群代理 | **看**地图 | **Vibisual** |

可视化开发环境把代理的工作画成**空间**而不是文本 —— 并且把设计、执行、观察和编辑
留在同一个平面上。

## 它能做什么

### 1. 把运行过程画成实时地图

Claude Code 的 hook 事件 —— 包括 `PreToolUse`、`PostToolUse`、`UserPromptSubmit`
和 `SessionStart` —— 会变成实时画布上的节点。子代理的派生变成连线，工具调用变成子气泡，
被触碰到的文件夹和文件会亮起来。

多代理会话的产物，本质上是一棵树，却被打印成一堵文字墙。Vibisual 在这棵树生长的同时把它画出来。

### 2. 把代理团队设计成一张可视化的图

气泡地图既是运行时视图，**也是**你这套 harness 的设计平面。你不必在文本编辑器里改
`settings.json`，而是在画布上把它搭出来：

- **把代理放成节点。** 往画布上放一个气泡，就定义了一个新的子代理。每个节点带着自己的
  配置 —— 模型、权限模式、工具、隔离方式、最大轮数、思考强度、技能，以及针对该代理的规则。
- **用连线把它们接起来。** 用任务连线连接代理，定义彼此之间的交接与依赖。这些连线就是
  你这套 harness 的控制流图。
- **图本身就是 harness。** 在当前的早期版本里，Vibisual 读取这张图并启动对应的
  Claude Code 子代理工作流。你用来设计的那块画布，就是你看它运行的那块画布。

过去埋在 `settings.json` 深处的那棵树，现在是一条你随时能看见、能改、能重排的工作流。

### 3. 让你不用离开地图就能动手

双击一个气泡，工作区就地展开：代理的实时输出流、文件树、带语法高亮的代码编辑器、diff，
以及一个终端 —— 全部和画布在同一个窗口里。

你来指挥，代理来建造；需要人手的时候，你当场修，而不是切到另一个应用去。

## 完整演示

[![Vibisual —— 一个任务，两个代理：完整演示](docs/media/walkthrough.gif)](https://vibisual.pro/blog/walkthrough/?lang=zh-CN)

▶ [观看带声音的完整版（1:41）](https://vibisual.pro/blog/walkthrough/) —— 一个任务，由 Claude 代理和 Codex 代理完成

## 快速开始

先安装适合你操作系统的桌面应用。三种引擎都可以从应用内开始配置，无需预装任何代理 CLI。[下载最新版本](https://github.com/Vibisual/vibisual/releases/latest) · [官方安装指南（英文）](https://vibisual.pro/docs/install/?lang=zh)

### 选择引擎并开始第一个任务

首次启动时，同意桌面应用的使用条款，然后为新代理选择默认引擎。你也可以稍后添加其他引擎。Claude 代理始终使用 Vibisual 自带的 Claude Code 副本运行，电脑上的其他 Claude Code 既不会被使用，也不会被更改。选择 Codex 时，如果已安装 CLI，则直接使用。已登录时会跳过登录步骤。

| 引擎 | 提前准备 | Vibisual 会安装什么 | 何时登录 |
|---|---|---|---|
| Claude Code | 需要联网，并准备可使用 Claude Code 的 Claude 订阅或按量计费的 Anthropic Console 账户。 | 点击**安装**，由应用从 Anthropic 下载并管理一份 Claude Code 副本。如果该副本已存在，则跳过此步骤。 | CLI 就绪后，如果出现登录提示，在浏览器中完成授权。 |
| Codex | 需要联网，并准备可使用 Codex 的 ChatGPT 账户。 | 如果缺少 Codex CLI，点击**安装**，由应用从 OpenAI 下载并管理一份副本。 | CLI 就绪后，如果出现登录提示，选择**浏览器登录**或**设备代码**。 |
| 本地模型 | 首次下载需要联网，还要有足够的磁盘空间存放模型，以及足够的内存运行模型。 | 先选择项目文件夹，再打开代理气泡，下载 llama.cpp 推理引擎和适合本机的 GGUF 模型。 | 无需账户、API 密钥或登录。 |

选择代理要处理的文件夹，例如仓库根目录。在项目画布的空白处点击右键，按所选引擎创建气泡。

- **Claude Code** — 选择 **Claude → 创建 Claude Agent**，双击新气泡打开 IDE。
- **Codex** — 选择 **Codex → 创建 Codex Agent**，双击新气泡即可使用 CLI 的默认模型进入 IDE。
- **本地模型** — 选择**所有模型**，双击新气泡，点击**下载并安装引擎**。从 Hugging Face 目录选一个 GGUF 文件，点击**下载**。模型就绪后，该气泡的 IDE 会自动打开。

在 IDE 中输入第一条请求，然后点击**运行**。可以先试试“给一个待办事项应用起三个名字”。

### 安装

如果你不想自己挑文件，一行就够。两个脚本都只做一件事：从 GitHub 下载已发布的安装包，
交给你系统自己的安装器 —— 运行前建议先读一遍
（[install.sh](scripts/install.sh)、[install.ps1](scripts/install.ps1)）。

```bash
# macOS 与 Linux
curl -fsSL https://raw.githubusercontent.com/Vibisual/vibisual/main/scripts/install.sh | sh
```

```powershell
# Windows
irm https://raw.githubusercontent.com/Vibisual/vibisual/main/scripts/install.ps1 | iex
```

或者从[发布页](https://github.com/Vibisual/vibisual/releases/latest)下载对应平台的安装包：

| 平台 | 文件 | 首次启动 |
|---|---|---|
| Windows (x64) | `Vibisual-<version>-setup.exe` | 直接运行。没有安装向导，装完自动启动。 |
| Debian / Ubuntu / Mint | `vibisual_<version>_amd64.deb` | 双击打开，或 `sudo apt install ./vibisual_<version>_amd64.deb`。依赖会自动解决。 |
| Fedora / RHEL / openSUSE | `vibisual-<version>.x86_64.rpm` | 双击打开，或 `sudo dnf install ./vibisual-<version>.x86_64.rpm`。 |
| 其他 Linux | `Vibisual-<version>.AppImage` | 需要 `libfuse2`，见下文。发行版能装 .deb/.rpm 的话优先用那个。 |
| macOS (Apple Silicon) | `Vibisual-<version>-arm64.dmg` | 打开 DMG，将 Vibisual 拖入「应用程序」。 |
| macOS (Intel) | `Vibisual-<version>.dmg` | 打开 DMG，将 Vibisual 拖入「应用程序」。 |

#### macOS 首次打开应用

从「应用程序」打开 Vibisual。如果 macOS 显示警告，请在 [Release 工作流记录](https://github.com/Vibisual/vibisual/actions/workflows/release.yml)中找到对应版本标签，查看与你的处理器匹配的摘要。配置相应凭据后，发布流程会对 DMG 中的 `Vibisual.app` 签名并提交公证。摘要分别列出 DMG 和应用的检查结果。

- **Developer ID 签名。** 配置了分发证书时，CI 会给应用签名。没有证书时，应用可能未签名，也可能只有临时签名（ad hoc）。这两种情况都无法向 macOS 证明开发者身份。
- **Apple 公证。** 配齐所需的 Apple 凭据后，CI 会将签名后的应用提交公证。应用附带的公证票据通过验证即可确认公证成功。如果未能验证附带票据，只有在 Gatekeeper 允许应用运行且报告来源为 `Notarized Developer ID` 时，CI 才会确认公证成功。
- **Gatekeeper 判定。** 构建机会分别检查 Gatekeeper 是否允许打开 DMG，以及是否允许运行其中的应用。首次打开时，你的 Mac 会根据本机的安全设置作出判定。

仅配置签名的构建必须具有有效的 Developer ID 签名。配置了公证的构建还必须附带有效的公证票据，并通过 Gatekeeper 检查。对于其他构建，Gatekeeper 可能会阻止首次打开。如果 macOS 提示无法验证开发者，或无法检查应用是否含有恶意软件，请先核实 DMG 来自官方发布页，再按实际警告查看 [Apple 的安全打开应用指南](https://support.apple.com/zh-cn/102445)。

如果旧版本没有摘要，可以在处理器匹配且装有 Xcode 工具的 Mac 上，以 `observe` 模式运行[安装包检查脚本](.github/scripts/inspect-macos-installer.sh)。

#### Linux —— 能装 .deb 或 .rpm 就装它

它们和普通软件包一样安装，不需要你做别的：包管理器会把依赖拉齐，Vibisual 会出现在
应用菜单里。

```bash
sudo apt install ./vibisual_<version>_amd64.deb     # Debian、Ubuntu、Mint
sudo dnf install ./vibisual-<version>.x86_64.rpm    # Fedora、RHEL、openSUSE
```

#### Linux —— AppImage 需要 libfuse2

AppImage 是给两种格式都不吃的发行版准备的（Arch、NixOS 之类）。AppImage 用的是 FUSE 2，
而较新的发行版已经不再自带 —— Ubuntu 24.04 只带 FUSE 3，没有 FUSE 2 时文件会立刻退出，
报 `dlopen(): error loading libfuse.so.2`。装一次即可：

```bash
sudo apt install libfuse2t64      # Ubuntu 24.04+ —— 22.04 及更早叫 "libfuse2"
chmod +x Vibisual-<version>.AppImage
./Vibisual-<version>.AppImage
```

如果你什么都不想装，也可以把它解开来跑。`AppRun` 从 `APPDIR` 读取自身位置，平时这个变量
由 AppImage 运行时填好，所以跑解压版时需要你自己设：

```bash
./Vibisual-<version>.AppImage --appimage-extract
APPDIR="$PWD/squashfs-root" ./squashfs-root/AppRun
```

### 从源码构建（贡献者）

```bash
git clone https://github.com/Vibisual/vibisual.git
cd vibisual
# 需要 Node.js 22+、pnpm 和 rustup；打包应用的用户无需安装 Rust
rustup toolchain install 1.99.1 --profile minimal --target wasm32-unknown-unknown
pnpm install

# 先构建所有包，再启动桌面应用
pnpm build
pnpm --filter @vibisual/desktop preview

# 构建对应平台的安装包
pnpm build:win     # 也可以是 build:mac、build:linux
```

### 关于 hook 安装器

桌面应用正常启动时，无论你选哪种引擎，Vibisual 都会在 `~/.claude/settings.json` 中注册自己的 hook，让外部 Claude Code 会话显示在画布上。修改已有文件前会创建带时间戳的备份（`.bak-vibisual-*`），正常退出时会移除本次注册的 hook。要自行管理全局 hook，可以在启动前设置 `VIBISUAL_SKIP_HOOK_INSTALL=1`。使用 `VIBISUAL_HOME` 的隔离实例也会跳过这一步。Codex 的全局 hook 需要手动启用。

发布前，冒烟测试工作流会在 Windows、macOS（Apple Silicon 和 Intel）与 Linux 各自的运行环境中安装并启动对应的构建。日常开发在 Windows 上进行。

## 状态

Vibisual 目前是早期预览版，功能可能随版本变化。当前版本号和安装包见[最新发布页](https://github.com/Vibisual/vibisual/releases/latest)。

**主要在 Windows 上测试。** 日常开发都在 Windows 上进行，所以 macOS 和 Linux 上手实测的
机会少得多。如果在这两个平台上遇到问题，请
[提一个 issue](https://github.com/Vibisual/vibisual/issues/new) —— 我们会尽快修。

Vibisual 在本机运行，无需 Vibisual 账号。Claude Code 和 Codex 会将提示词及相关的项目上下文发送给各自的服务提供商。本地模型在你的电脑上完成推理。

## 安全与隐私

Vibisual 通过 Claude Code hooks 来可视化代理活动。hook 载荷中可能包含提示词、工具调用、
文件路径、shell 命令、会话元数据，以及其他本地开发上下文。

在把 Vibisual 对准含有密钥、凭据、私有代码、客户数据或生产环境访问权限的仓库之前，
请先检查生成的 hook 配置 —— 就像你审视任何一个代你执行命令的工具那样。

Claude Code 的命令 hook 以你本地用户账户的权限运行。只安装和运行你信任的代码里的 hook。

Vibisual 不收集任何东西 —— 没有账号，没有遥测，没有分析，也没有崩溃上报。
[PRIVACY.md](PRIVACY.md) 逐条列出了什么会离开你的机器、在什么时候；
[SECURITY.md](SECURITY.md) 说明了安全模型，以及如何私下报告漏洞。

## 定价

桌面应用 —— 画布、IDE、代理、插件 —— 安装即用，不需要账号，不需要许可证密钥，
也没有用量上限。源代码遵循 Apache-2.0；我们发布的安装包适用 [EULA](EULA.md)，
同样对个人和商业用途免费 —— 见[许可证](#许可证)。

之后可能会有付费的增值部分：额外的算力额度、跑在你自己机器之外的工作、为团队做的功能。

## 许可证

**源代码遵循 Apache License 2.0** —— 见 [LICENSE](LICENSE)。你可以阅读、修改、
自行构建、再分发。这项权利是永久的，不受下面条款影响。

**我们发布的安装包适用 [EULA](EULA.md)** —— 即 Releases 页面上的安装程序和
二进制文件。它对个人和商业用途都免费，机器数量不限，不需要账号、许可证密钥，
也没有用量上限。EULA 要求的是：不要再分发、重新打包或改换品牌来发布**我们的**
构建产物。如果你想发布自己的产品，请从源代码构建并使用你自己的名称。

"Vibisual" 与 Vibisual 标志是 길근오（项目所有者）的商标；政策见
[TRADEMARK.md](TRADEMARK.md)。

## 参与贡献

提交贡献即表示你同意 DCO 签署要求，以及 [CONTRIBUTING.md](CONTRIBUTING.md) 中描述的
附加贡献条款，其中包括允许项目所有者为将来的商业产品对贡献进行再许可。

## 免责声明

Vibisual 是一个独立的开源项目，与 Anthropic 无关联、未获其背书、也未受其赞助。

Claude、Claude Code 和 Anthropic 是 Anthropic, PBC 的商标或注册商标。
所有产品名称、标志和品牌均为其各自所有者的财产。
