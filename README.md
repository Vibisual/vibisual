<div align="center">

# Vibisual

### The first Visual Development Environment for AI coding agents.

</div>

<img src="docs/media/demo.gif" alt="Vibisual demo — files an agent reads and edits appear as bubbles on the map, then the heatmap colours them by activity" width="100%" />

<div align="center">

Design your agent team on a canvas, watch them work, and edit right there.

A free, open-source desktop app (GUI) for Claude Code and Codex: a live visualizer
for multi-agent and sub-agent runs, with write approvals, a built-in editor and a usage dashboard.

*See your AI agents think.*

**[vibisual.pro](https://vibisual.pro)** — the project site · [Docs](https://vibisual.pro/docs/) · [Blog](https://vibisual.pro/blog/)

[![Website](https://img.shields.io/badge/website-vibisual.pro-0ea5b7)](https://vibisual.pro)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Vibisual/vibisual?color=blue)](https://github.com/Vibisual/vibisual/releases/latest)
[![Build](https://img.shields.io/github/actions/workflow/status/Vibisual/vibisual/ci.yml?branch=main&label=build)](https://github.com/Vibisual/vibisual/actions/workflows/ci.yml)
[![Downloads](https://img.shields.io/github/downloads/Vibisual/vibisual/total?label=downloads&color=blue)](https://github.com/Vibisual/vibisual/releases)
[![Node.js](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)](https://nodejs.org)
[![Built with Claude Code](https://img.shields.io/badge/built%20with-Claude%20Code-7c3aed)](https://claude.com/claude-code)
[![Status: early](https://img.shields.io/badge/status-early-orange)](#)

English · [简体中文](README.zh-CN.md)

</div>

---

## IDE → ADE → VDE

Coding agents don't type. They act — reading files, running commands,
spawning other agents. Yet the tools we watch them with are still text:
a terminal, a chat log, a list of tasks.

| | Who writes the code | What you do | Examples |
|---|---|---|---|
| **IDE** | You | **Type** it | VS Code, Cursor |
| **ADE** | The agent | **Read** the terminal | Warp |
| **VDE** | The agents | **Watch** the map | **Vibisual** |

A Visual Development Environment draws agent work as *space* instead of
text — and keeps design, execution, observation, and editing on that one
surface.

## What it does

### 1. Draws the run as a live map

Claude Code hook events — including `PreToolUse`, `PostToolUse`,
`UserPromptSubmit`, and `SessionStart` — become nodes on a live
canvas. Sub-agent spawns become edges. Tool calls become child
bubbles. Folders and files light up as they are touched.

The output of a multi-agent session is a tree printed as a wall of
text. Vibisual draws that tree as it grows.

### 2. Designs the agent team as a visual graph

The bubble map is both the runtime view **and** the design surface for
your harness. Instead of editing `settings.json` in a text editor, you
build the harness on a canvas:

- **Place agents as nodes.** Drop a bubble onto the canvas to define a
  new sub-agent. Each node carries its own configuration — model,
  permission mode, tools, isolation, max turns, effort level, skills,
  and per-agent rules.
- **Wire them with edges.** Connect agents with task edges to define
  handoffs and dependencies between them. The edges become the
  control-flow graph of your harness.
- **The graph defines the harness.** In the current early release,
  Vibisual reads the graph and launches the corresponding Claude Code
  sub-agent workflow. The same canvas you designed on is the canvas
  you watch the run on.

What used to be a buried `settings.json` tree is now a workflow you can
see, edit, and rearrange at any time.

### 3. Lets you fix things without leaving the map

Double-click a bubble and the workspace opens in place: the agent's live
stream, a file tree, a code editor with syntax highlighting, diffs, and a
terminal — all in the same window as the canvas.

You direct, the agents build, and when something needs a human hand you
fix it on the spot instead of switching to another app.

## Watch the full walkthrough

[![Vibisual — one task, two agents: the full walkthrough](docs/media/walkthrough.gif)](https://vibisual.pro/blog/walkthrough/)

▶ [Watch it with sound (1:41)](https://vibisual.pro/blog/walkthrough/) — one task, done by a Claude agent and a Codex agent

## Quick Start

Install the desktop app for your OS. No agent CLI is required beforehand.
[Download the latest release](https://github.com/Vibisual/vibisual/releases/latest) · [Official installation guide](https://vibisual.pro/docs/install/)

### Choose an engine and start your first task

On first launch, accept the desktop app terms and choose a default engine for new
agents. You can add the others later. Claude agents always run on Vibisual's own copy
of Claude Code; any other Claude Code on your computer is neither used nor changed.
For Codex, Vibisual uses an existing CLI if you have one. Sign-in is skipped if you
are already signed in.

| Engine | What to have ready | What Vibisual installs | When to sign in |
|---|---|---|---|
| Claude Code | Internet access and either a Claude subscription with Claude Code access or a usage-billed Anthropic Console account. | Click **Install** to download an app-managed copy of Claude Code from Anthropic. Skipped if that copy is already there. | Once the CLI is ready, approve the sign-in in your browser if prompted. |
| Codex | Internet access and a ChatGPT account with Codex access. | If the Codex CLI is missing, click **Install** to download an app-managed copy from OpenAI. | Once the CLI is ready, use **Browser sign-in** or **Device code** if prompted. |
| Local models | Internet for the initial downloads, disk space for the model and enough memory to run it. | Choose a project folder first. From the agent bubble, download the llama.cpp engine and a GGUF model that fits your computer. | No account, API key or sign-in is required. |

Choose the folder the agent should work in, such as your repository root. Right-click an empty spot on its canvas and follow the path for your engine.

- **Claude Code** — Choose **Claude → Create Claude Agent**, then double-click the new bubble to open its IDE.
- **Codex** — Choose **Codex → Create Codex Agent**, then double-click the new bubble to open its IDE with the CLI’s default model.
- **Local models** — Choose **All Model**, double-click the new bubble and click **Download & install engine**. Pick a GGUF file from the Hugging Face catalog and click **Download**. The bubble’s IDE opens when the model is ready.

Enter your first request in the IDE and click **Run**. Try “Suggest three names for a to-do app.”

### Install

One line, if you would rather not pick a file yourself. Both scripts download a
published release from GitHub and hand it to your system installer — read them
first if you prefer ([install.sh](scripts/install.sh),
[install.ps1](scripts/install.ps1)).

```bash
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/Vibisual/vibisual/main/scripts/install.sh | sh
```

```powershell
# Windows
irm https://raw.githubusercontent.com/Vibisual/vibisual/main/scripts/install.ps1 | iex
```

Or download the build for your platform from the
[Releases page](https://github.com/Vibisual/vibisual/releases/latest):

| Platform | File | First launch |
|---|---|---|
| Windows (x64) | `Vibisual-<version>-setup.exe` | Run it. Installs without a wizard, then launches. |
| Debian / Ubuntu / Mint | `vibisual_<version>_amd64.deb` | Open it, or `sudo apt install ./vibisual_<version>_amd64.deb`. Dependencies are resolved for you. |
| Fedora / RHEL / openSUSE | `vibisual-<version>.x86_64.rpm` | Open it, or `sudo dnf install ./vibisual-<version>.x86_64.rpm`. |
| Other Linux | `Vibisual-<version>.AppImage` | Needs `libfuse2` — see below. Prefer the .deb/.rpm if your distro takes one. |
| macOS (Apple Silicon) | `Vibisual-<version>-arm64.dmg` | Open the DMG and drag Vibisual into Applications. |
| macOS (Intel) | `Vibisual-<version>.dmg` | Open the DMG and drag Vibisual into Applications. |

#### macOS first launch

Open Vibisual from Applications. If macOS warns you, check the summary for
your version tag and processor in the [Release workflow runs](https://github.com/Vibisual/vibisual/actions/workflows/release.yml).
The release pipeline signs and notarizes `Vibisual.app` inside the DMG when
configured. The summary reports the DMG and the enclosed app separately.

- **Developer ID signature.** CI signs the app when a distribution certificate is configured. Without one, the app can be unsigned or ad hoc signed. Neither identifies its developer to macOS.
- **Apple notarization.** CI submits the signed app when the required Apple credentials are configured. A valid stapled ticket confirms notarization. Without a verified ticket, CI reports notarization as confirmed only if Gatekeeper accepts the app with the source `Notarized Developer ID`.
- **Gatekeeper.** The runner checks whether Gatekeeper allows the DMG to open and whether it allows the app to run. Your Mac applies its own security settings on first launch.

A signing-only build must have a valid Developer ID signature. A build configured
for notarization must also have a valid stapled ticket and pass Gatekeeper.
Gatekeeper may block other builds on first launch. If macOS cannot verify
the developer or check the app for malicious software,
confirm that the DMG came from the official release and follow the instructions
for the warning you see. [Apple’s guide to opening apps safely](https://support.apple.com/en-us/102445)

For an older release without a summary, run the installer check in `observe`
mode on a Mac with the matching processor and Xcode tools. [Installer check script](.github/scripts/inspect-macos-installer.sh)

#### Linux — take the .deb or .rpm if you can

They install like any other package and need nothing else from you: your package
manager pulls the libraries in, and Vibisual shows up in the application menu.

```bash
sudo apt install ./vibisual_<version>_amd64.deb     # Debian, Ubuntu, Mint
sudo dnf install ./vibisual-<version>.x86_64.rpm    # Fedora, RHEL, openSUSE
```

#### Linux — the AppImage needs libfuse2

The AppImage is there for distributions that take neither format (Arch, NixOS,
and friends). AppImages use FUSE 2, which recent distributions no longer ship —
Ubuntu 24.04 carries FUSE 3 only, and without FUSE 2 the file exits immediately
with `dlopen(): error loading libfuse.so.2`. Install it once:

```bash
sudo apt install libfuse2t64      # Ubuntu 24.04+ — "libfuse2" on 22.04 and older
chmod +x Vibisual-<version>.AppImage
./Vibisual-<version>.AppImage
```

If you would rather not install anything, unpack it instead. `AppRun` reads
its own location from `APPDIR`, which the AppImage runtime normally fills in,
so set it yourself when running the unpacked copy:

```bash
./Vibisual-<version>.AppImage --appimage-extract
APPDIR="$PWD/squashfs-root" ./squashfs-root/AppRun
```

### Build from source (contributors)

Requires Node.js 22+, pnpm and Rust (rustup). CPU-intensive kernels compile to
embedded WebAssembly; users of the packaged app do not need Rust installed.
See [Rust compute](packages/compute/README.md) for the build and compatibility rules.

```bash
git clone https://github.com/Vibisual/vibisual.git
cd vibisual
rustup toolchain install 1.99.1 --profile minimal --target wasm32-unknown-unknown
pnpm install

# Build every package, then launch the desktop app
pnpm build
pnpm --filter @vibisual/desktop preview

# Build an installer for your platform
pnpm build:win     # or build:mac, build:linux
```

### About the hook installer

On a normal desktop launch, Vibisual registers its hooks in `~/.claude/settings.json` regardless of which engine you choose, so external Claude Code sessions can appear on the canvas. It backs up an existing file before changing it (`.bak-vibisual-*`) and removes its hooks on normal shutdown. Set `VIBISUAL_SKIP_HOOK_INSTALL=1` before launch to manage global hooks yourself. Isolated instances using `VIBISUAL_HOME` also skip this step. Global Codex hooks are opt-in.

Before publication, the smoke workflow installs and launches the Windows,
macOS (Apple Silicon and Intel) and Linux builds on their respective runners.
Day-to-day development happens on Windows.

## Status

Vibisual is an early preview. Features may change between releases. The current version and its installers are on the [latest release page](https://github.com/Vibisual/vibisual/releases/latest).

**Tested mostly on Windows.** Day-to-day development happens on Windows, so
macOS and Linux get far less hands-on use. If something is broken on either,
please [open an issue](https://github.com/Vibisual/vibisual/issues/new) — we'll
fix it quickly.

Vibisual runs on your machine and requires no Vibisual account. Claude Code and Codex send prompts and relevant project context to their providers. Local models run inference on your computer.

## Security and privacy

Vibisual uses Claude Code hooks to visualize agent activity. Hook
payloads may include prompts, tool calls, file paths, shell commands,
session metadata, and other local development context.

Review the generated hook configuration before pointing Vibisual at a
repository that holds secrets, credentials, private code, customer data,
or production access — the same review you would give any tool that runs
commands on your behalf.

Claude Code command hooks run with the permissions of your local user
account. Only install and run hooks from code you trust.

Vibisual collects nothing — no account, no telemetry, no analytics, no crash
uploads. [PRIVACY.md](PRIVACY.md) lists exactly what leaves your machine and
when, and [SECURITY.md](SECURITY.md) describes the security model and how to
report a vulnerability privately.

## Pricing

The desktop app — the canvas, the IDE, the agents, the plugins — installs and
runs with no account, no license key, and no usage cap. The source is
Apache-2.0; the builds we publish come under the [EULA](EULA.md), which is also
free for any use, personal or commercial — see [License](#license).

Paid add-ons may come later — extra capacity, work that runs somewhere other than
your own machine, features built for teams.

## Star history

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Vibisual/vibisual/metrics/stars-dark.svg">
  <img alt="Vibisual star history" src="https://raw.githubusercontent.com/Vibisual/vibisual/metrics/stars-light.svg" width="100%">
</picture>

Drawn from [`traction.csv`](https://github.com/Vibisual/vibisual/blob/metrics/traction.csv)
on the `metrics` branch — a daily snapshot of the numbers GitHub already
publishes about this repository. No third-party chart service is embedded here,
so opening this page does not report you to anyone.

## License

**The source code is Apache License 2.0** — see [LICENSE](LICENSE). Read it, change it, build your own from it, redistribute it. That right is permanent and is not affected by anything below.

**The builds we publish are covered by the [EULA](EULA.md)** — the installers and binaries on the Releases page. They are free for any use, personal or commercial, on as many machines as you like, with no account, license key, or usage cap. What the EULA asks is that you not redistribute, repackage, or rebrand *our* build. If you want to ship something, build it from source and give it your own name.

"Vibisual" and the Vibisual logo are trademarks of 길근오 (the project owner); see [TRADEMARK.md](TRADEMARK.md) for the policy.

## Contributing

By contributing, you agree to the DCO sign-off requirement and the additional contribution terms described in [CONTRIBUTING.md](CONTRIBUTING.md), including permission for the project owner to relicense contributions for future commercial offerings.

## Disclaimer

Vibisual is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Anthropic.

Claude, Claude Code, and Anthropic are trademarks or registered trademarks of Anthropic, PBC. All product names, logos, and brands are property of their respective owners.
