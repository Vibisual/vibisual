# Privacy

## Who receives my code?

Opening a project does not upload the repository. When you run a task, the
selected engine processes your prompt and may receive project instructions,
earlier messages and contents of files the agent reads. Connected tools and
sharing can send parts of that work to additional recipients. Vibisual does
not operate a hosted conversation relay or collect your code or token totals
as app telemetry.

| Engine | Who can receive prompts and file contents? | Where does usage information go? | What is saved on the PC? |
|---|---|---|---|
| **Claude Code** | The Claude CLI sends the turn to Anthropic by default, or to the cloud provider you configured. Pasted code, attachments it reads and tool output can be included. | The serving provider meters the request. Vibisual reads token counts and available plan or limit information locally through the CLI and its records. | Claude session transcripts, Vibisual project history and available per-run token and cost figures. |
| **Codex** | The Codex CLI sends the turn to OpenAI by default, or to the model provider in your Codex configuration. This can include project instructions, submitted images, file excerpts and command output. | The serving provider meters the request. The CLI returns token counts and can retrieve account limits and credits for display. | Codex session files, Vibisual project history and per-run token counts when available. |
| **Local model** | The llama.cpp process on your PC receives the prompt, conversation history, project instructions and local tool results over loopback. External tools, sharing or a handoff can send specific content elsewhere as described below. | llama.cpp returns available token counts to Vibisual on the same PC. Local inference has no cloud billing request. | Downloaded model and runtime, saved conversation and tool results, project history and available token counts. |

## What is saved on your computer

- **Project records.** The project's `.vibisual/save/` directory holds canvas and
  agent checkpoints and session event logs. These can contain prompt and reply
  text, paths, commands, tool inputs and outputs, including source excerpts.
  Desktop hooks normally forward Claude Code events to a listener on this PC,
  including events from external Claude sessions. Global Codex hooks are opt-in.
  Submitted attachments and verification evidence can have their own files under
  the project's `.vibisual/`. Attaching a file can create a local copy before
  you submit the turn. [Hook routing](hooks/handler.mjs#L26) ·
  [Desktop hook setup](packages/desktop/src/main/index.ts#L782) · [Checkpoints](packages/server/src/services/statePersistence.ts) ·
  [Session logs](packages/server/src/services/streamBufferStore.ts) ·
  [Attachments](packages/server/src/index.ts#L4992) · [Verification evidence](packages/server/src/services/verificationAutomation.ts)
- **Engine records.** Claude Code may keep JSONL transcripts under
  `~/.claude/projects/`. Codex can keep conversation and usage records under
  `$CODEX_HOME/sessions/` (normally `~/.codex/sessions/`). Local models keep
  conversation history, including tool calls and results, under
  `~/.vibisual/local-sessions/`, the runtime under `~/.vibisual/engine/` and
  model files under `~/.vibisual/models/`. If enabled, full tool output can also
  be saved under the project's `.vibisual/local-outputs/`, and model state for
  resuming inference under `~/.vibisual/local-kv/`. Removing a project does
  not erase the separate home-directory stores or copies already received by
  another service.
  [Claude transcripts](packages/server/src/services/sessionDiscovery.ts) ·
  [Codex sessions](packages/server/src/services/codexContext.ts) ·
  [Local history](packages/server/src/services/localRunner.ts#L362) ·
  [Runtime](packages/server/src/services/localEngineService.ts) · [Models](packages/server/src/services/localModelService.ts) ·
  [Saved tool output and model state](packages/server/src/services/localAssistRuntime.ts)
- **Settings and credentials.** Machine settings, including known project paths,
  are saved in `~/.vibisual/app-state.json`. Optional API credit keys are stored
  there as well. The desktop app uses the OS credential protection available to
  Electron. Keys can be stored in plaintext when encryption is unavailable, and
  Linux's basic storage backend provides no strong protection. Rotating backups
  may also contain previous settings. The desktop app's OS user-data directory
  holds window state, hook connection details and local diagnostics. Crash logs
  and native minidumps stay there with uploading disabled.
  [Machine settings](packages/server/src/services/appState.ts) · [Key storage](packages/server/src/services/apiCreditService.ts#L230) ·
  [OS protection](packages/desktop/src/main/apiCreditCipher.ts) · [Crash reporting](packages/desktop/src/main/crashLog.ts#L102)
- **Agreement acceptance.** `~/.vibisual/legal-consent.json` records the EULA
  version, a fingerprint of the bundled documents, language, acceptance time and
  app version. An isolated desktop profile uses its own user-data directory.
  The consent window works offline. A new EULA version or a missing valid
  acceptance record triggers a new prompt. [Acceptance storage](packages/desktop/src/main/consentRecord.ts)
- **Screen capture.** A capture bubble displays the selected screen or window.
  Saving a snapshot, recording or verification artifact creates a local file.
  Submitting a capture as an attachment to a cloud agent can share the image
  with its provider. [Capture controls](packages/client/src/components/BubbleMap/CaptureNode.tsx) ·
  [Image input](packages/server/src/services/codexTurnInput.ts)

## What leaves your machine, and when

Engine runs, account lookups, downloads and optional connections have different
recipients. The desktop update check carries no project files, prompts or model
usage totals.

**1. Update checks, and the update itself.** While the app runs it asks whether
a newer version exists, on start and then every four hours. The answer is a small
`latest.yml` (`latest-mac.yml`, `latest-linux.yml`) listing the newest version
and its SHA-512 digest.

The shipped `UPDATE_FEED_URL` is empty, so the default update check goes to
GitHub. A build or a `VIBISUAL_UPDATE_FEED_URL` override can select a different
feed. When configured to use the Vibisual update proxy, the check goes there and
the proxy answers with the same file — it forwards the installer download itself
back to GitHub with a redirect, so the bytes you install never pass through us.
If the initial feed probe fails, the app uses its GitHub default.
[Feed selection](packages/desktop/src/main/updaterManager.ts#L225)
· [Proxy counters and redirects](infra/update-proxy/src/worker.js)

*What our proxy keeps, if the build uses one.* We want one number: roughly how
many installations are running. The request already carries an IP address and a
user agent, as every web request does. We do not store either. They are combined
with a secret and **that day's date**, hashed with SHA-256, and only the first
sixteen hex characters are written down — because the date is part of the input,
the same machine hashes to an unrelated value tomorrow, so yesterday's records
cannot be linked to today's. Each record holds that hash, the date, and which of
the three platforms asked. It expires automatically after 35 days. There are no
cookies, no device identifiers, and no query strings; the aggregate is published
at `/stats` and contains only dates and counts. The source is
[`infra/update-proxy/src/worker.js`](infra/update-proxy/src/worker.js) — about
two hundred lines, and this paragraph is a description of it rather than a
promise about it. Our lawful basis is legitimate interest in delivering updates
and in knowing the size of the installed base; Cloudflare operates the edge that
runs this code and acts as our processor. Because nothing we store can be traced
back to a person — that is the point of the rotating salt — we cannot look up,
export, or delete an individual's records, and neither can anyone else.

The default feed and Vibisual proxy use GitHub release assets. On Windows and
Linux a custom feed can direct the download to a different host. The
downloaded installer runs when you quit. On macOS the app fetches the release
asset itself, checks it against the SHA-256 digest GitHub publishes for that
asset — or, when GitHub lists none, the one in the same release's
`SHA256SUMS.txt`; with neither, nothing is downloaded — confirms the binary matches your processor architecture, and swaps the
installed bundle after you press install and the app closes — Apple's updater
refuses an unsigned build outright, so that path is ours rather than theirs, and
the digest check is what stands in for the signature we do not have yet. If any
of it fails, nothing is installed; pressing the button then opens the release
page and, if the download itself broke, fetches the file again. There
is no in-app switch for update checking today — block the app at your firewall
if you need it silent.

**2. Sending a task.** Each engine has its own path.

- **Claude Code.** Vibisual passes your task, relevant project context and any
  attachment paths to the local `claude` process. The CLI handles the provider
  connection. Text you paste, files the CLI reads, and tool output it uses can
  enter the request. The usual recipient is Anthropic. Claude Code can also be
  configured for Amazon Bedrock, Google Vertex AI or Microsoft Foundry.
  [Prompt assembly](packages/server/src/services/turnPrompt.ts#L81) ·
  [CLI input](packages/server/src/services/subAgentManager.ts#L5115) · [Cloud provider settings](packages/shared/src/apiCredit.ts#L199)
- **Codex.** Vibisual gives the Codex CLI the project working directory,
  applicable instructions, task text and submitted image paths. Codex can
  include the images, relevant file contents, conversation history and tool
  results when it calls OpenAI or your configured model provider.
  [Thread and turn requests](packages/server/src/services/codexAppServerRunner.ts#L272) ·
  [Text and image inputs](packages/server/src/services/codexTurnInput.ts#L34) · [Provider configuration](packages/server/src/services/codexConfigService.ts)
- **Local model.** Vibisual sends the conversation and permitted tool results
  to its own llama.cpp server at `127.0.0.1`. Reading a project file for this
  model stays on the PC. If a workflow passes instructions or results to a
  Claude Code or Codex agent, that material becomes input for the receiving
  engine. The optional connections below can also disclose parts of a local task.
  [Local inference](packages/server/src/services/localRunner.ts#L1793) ·
  [File tools](packages/server/src/services/localTools.ts#L186) · [Agent handoffs](packages/server/src/index.ts#L17967)

The CLI handles sign-in with its provider. The provider's retention and data
controls depend on your account, plan, settings and applicable agreement.
[Anthropic privacy policy](https://www.anthropic.com/legal/privacy) ·
[OpenAI privacy policy](https://openai.com/policies/privacy-policy/)

**3. Usage, model lists and optional billing.** These lookups can happen
separately from sending a task. Project content is not part of the lookup
requests.

- **Claude Code.** Vibisual obtains usage limits and reset times from the
  authenticated CLI's `/usage` report, its local cache or the CLI status line.
  For a missing plan label, it selects the plan type and rate-limit tier from
  the local Claude credentials file. It does not use that file's OAuth token
  to query Anthropic. When `ANTHROPIC_API_KEY` is set, Vibisual can also send
  that key directly to Anthropic's `/v1/models` endpoint. It caches model
  metadata in `~/.vibisual/model-registry.json`.
  [Usage probe](packages/server/src/services/claudeUsageProbe.ts#L387) ·
  [Plan and limits](packages/server/src/services/claudeUsageService.ts#L19) · [Model-list request](packages/server/src/services/modelRegistryService.ts#L661)
- **Codex.** Vibisual asks the authenticated Codex CLI for available models
  and account usage. Its `account/rateLimits/read` request has empty
  parameters. The CLI can return plan, usage windows, reset times and available
  credits. Vibisual caches this account reading in memory. The sign-in check uses
  `codex login status` without opening the CLI's credential file.
  [Limits and credits](packages/server/src/services/codexUsageService.ts#L139) ·
  [Model list](packages/server/src/services/codexModelRpc.ts) · [Login status](packages/server/src/services/codexAuthService.ts)
- **Run totals.** Vibisual keeps available token counts and cost figures for
  the project on the PC. A local model supplies its own input and output token
  counts over loopback. The cost map can estimate a cloud run from model prices
  and token counts. None of these totals is posted to a Vibisual usage service.
  [Run accounting](packages/server/src/services/subAgentManager.ts#L5724) ·
  [Local counts](packages/server/src/services/subAgentManager.ts#L6040) · [Cost estimates](packages/server/src/services/costMap.ts)
- **API credits.** If you supply an Anthropic or OpenAI execution key,
  Vibisual can verify it with that provider's models endpoint and use it for
  turns routed to API billing. Supplying a separate admin key enables direct
  requests for the organization's monthly costs, and for the organization name
  on Anthropic. These requests send the key, reporting period and any pagination
  parameters. The returned spend is held in memory. [Key verification](packages/server/src/services/apiCreditService.ts#L408) ·
  [Cost queries](packages/server/src/services/apiCreditService.ts#L540) ·
  [Anthropic endpoints](packages/shared/src/apiCredit.ts#L33) · [OpenAI endpoints](packages/shared/src/openaiCredit.ts#L12)

**4. Installing and updating engines.** Installing an app-managed Claude Code
CLI requests a release manifest and the matching binary from `downloads.claude.ai`.
For Codex, Vibisual requests the release metadata and matching archive from
OpenAI's GitHub releases. Enabled automatic updates for an engine in use can
contact the same hosts. Claude version checks can also query the npm registry.
These requests identify the release or platform artifact being requested and
expose ordinary network metadata such as the IP address. They carry no prompts
or project files. [Release and download selection](packages/server/src/services/managedEngineService.ts#L420) ·
[Automatic update conditions](packages/server/src/services/managedEngineService.ts#L274) · [npm version check](packages/server/src/services/claudeVersionService.ts#L48)

### When local-model features or sharing contact other services

- **Runtime and model downloads.** Installing llama.cpp requests release
  metadata and binaries for your platform from GitHub. Opening the model picker
  with the engine ready can fetch a popular-model list from Hugging Face before
  you type a search. Searching, inspecting or downloading a model sends the
  search terms, filters, repository or requested filename as applicable. A
  download host can see the file and byte range requested. The catalog does
  not receive your conversation or project files.
  [Runtime download](packages/server/src/services/localEngineService.ts#L606) ·
  [Initial catalog lookup](packages/client/src/components/LocalModel/LocalModelWindow.tsx#L173) ·
  [Catalog and GGUF downloads](packages/server/src/services/localModelService.ts#L346)
- **Web search and fetch.** When permitted to use `WebSearch`, the local agent
  sends its search text and a result limit to Firecrawl at
  `api.firecrawl.dev/v2/search`. If set, `FIRECRAWL_API_KEY` is sent as a
  bearer credential. A query can contain code, names or paths drawn from your
  prompt or files. `WebFetch` requests the specified HTTP(S) URL and follows
  redirects. The destination receives the requested path and query string.
  Returned search results or page text become local tool results. The separate
  right-click web search opens Google with the text you selected.
  [WebSearch](packages/server/src/services/localTools.ts#L455) · [WebFetch](packages/server/src/services/localTools.ts#L403) ·
  [Search endpoint](packages/shared/src/constants.ts#L8560) · [Selected-text search](packages/client/src/components/IDE/webSearchUrl.ts)
- **Discord or Telegram.** The bridge is off by default. Checking or connecting
  a bot sends its token to the corresponding messenger to authenticate. Vibisual
  also saves the token, settings and paired chat details in an unencrypted
  `chat-bridge.json` file in the app's user-data directory. When the channel is
  enabled, paired direct chats can receive questions, reports, status and
  permission cards. Even the default cards can include a command, file path,
  URL or prompt excerpt. Full verbosity can forward excerpts of output and
  thinking plus tool names. A paired user can explicitly request recent log
  excerpts in either mode. Messages and replies pass through the messenger, so
  code quoted in them can reach the service and chat recipients even during a
  local-model run. [Bot settings storage](packages/desktop/src/main/chat/index.ts#L212) ·
  [Pairing and forwarding](packages/desktop/src/main/chat/index.ts#L422) ·
  [Card contents](packages/desktop/src/main/chat/cards.ts#L37) ·
  [Discord authentication](packages/desktop/src/main/chat/discord.ts#L114) · [Telegram authentication](packages/desktop/src/main/chat/telegram.ts#L57)
- **Team review.** Publishing from a review card sends the previewed Markdown
  and any selected code diff to a private GitHub repository using the desktop
  user's GitHub CLI account. GitHub retains the snapshot and account-attributed
  PR reviews. The optional team-operated review service uses GitHub OAuth to
  check repository access. It holds the login token and current participants'
  GitHub names, document positions and activity in memory. Repository members
  can retain copies of content they have already accessed. [Team review setup](tools/team-review/README.md)
- **Paired browser or phone.** Enabling remote access lets a paired browser
  receive permitted project data and live activity directly from your PC.
  Exposing it beyond the LAN through UPnP requires a separate action. If the
  router cannot provide its public IP, the app tries `api.ipify.org`,
  `icanhazip.com` and `ifconfig.me` in order. Those lookups expose the public IP
  without sending project content. [Remote access and IP discovery](packages/desktop/src/main/mobileAccess.ts) · [Security](SECURITY.md)
- **Previews, commands and connected tools.** Opening a web page contacts that
  site and the hosts for its resources. If you enable agent control of a preview,
  page text and console output can enter the agent's context, and interacting
  with a form can send its contents to the site. A permitted shell command or a
  configured network tool can send its arguments or file contents to its
  destination. [Preview data](packages/shared/src/previewControl.ts) ·
  [Agent control](packages/server/src/index.ts#L10422) · [Local shell execution](packages/server/src/services/localTools.ts#L305)

## The website

[vibisual.pro](https://vibisual.pro) is a static page served by GitHub Pages. It
sets no cookies and uses no advertising trackers. The web fonts and React
runtime are served by the site itself rather than from a CDN.

The website visitor figure uses the external counter at
`abacus.jasoncameron.dev`, under `vibisual-pro/site-total`. On the production
origin, `https://vibisual.pro`, Web Locks serializes requests across tabs. Inside
the lock, a browser without the existing `vibisual-visited` local-storage marker
saves and verifies a `pending` marker before attempting an increment. After a
valid response it attempts to save `1`; either marker makes later requests read-only.
An uncertain result is never automatically retried as an increment. Unavailable
storage or locks, preview/test origins and detected browser automation use only
read-only requests.

The browser contacts Abacus directly, so the service receives its network
request. Browser storage holds the language choice, visit marker, last visitor
count and public GitHub statistics cache. If the counter request fails, the last
cached visitor count remains. This conservative duplicate prevention can miss
visits. Clearing storage, using another browser or external automated requests
can still add duplicate counts. The upstream counter is publicly writable;
it cannot establish verified visits or unique people.

A scheduled workflow only reads the counter's `/get` endpoint and preserves
the aggregate response with its own observation time, hash and source snapshot.
Failed reads retain the previous valid record; valid decreases and zero remain
unchanged. These records contain no IP addresses, device identifiers or
individual browsing history. This collection sends no new device identifier
or application usage event.

There is no Google Analytics, Plausible or Cloudflare beacon on the page.
A separate, optional page-view counter, when switched on, goes to the update
proxy described in item 1 and sends exactly one value: `view`, or `download` when
you click a link to a release file. No path, no referrer, no cookie, no device
identifier. It is stored the same way as the update check — a hash of that day's
salt, expiring after 35 days — and the script is disabled until the proxy address
is filled in, at which point it becomes visible in the page source.

GitHub Pages keeps its own server logs as the host, under
[GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement).
The GitHub statistics on the page (stars, release version, download counts) are
read from a `stats.json` file we publish, without your browser calling GitHub.
Its schema, `asOf` timestamp and source snapshots apply to those GitHub
statistics, not to the separate website visitor counter.

## What we know about you

Aggregate counters — nothing more, and nothing that names a person.

- **Public GitHub counters.** How many times each release file was downloaded
  and how many people starred the repository. That data is produced by GitHub's
  servers and would exist whether or not we recorded it. A scheduled workflow
  copies it into a CSV so the project has a growth curve over time.
  The README's standard shields.io `github/downloads` badge sums all public
  release asset download counters, including update metadata, delta files,
  archives, installers and CI downloads. The website's installer-download
  metric counts only `.exe`, `.dmg`, `.AppImage`, `.deb` and `.rpm` files.
  Both are request counters, not people or completed installations. They can
  include bots, updates, testing and repeat downloads; we do not subtract a
  guessed bot count or a fixed CI baseline to turn them into user counts.
  Timestamped public per-asset snapshots preserve the source observations and
  definitions for recalculation. Missing measurements of completed installs
  and active users remain unavailable, not zero. GitHub's counters do not
  identify the downloader to us, so they cannot establish unique people,
  retention or advertising reach.
- **Update-check counts**, if the build points at our proxy — the daily,
  de-duplicated total described in item 1, broken down by platform and nothing
  else. These count daily IP/user-agent combinations, not verified machines
  or people: shared networks can merge them, network changes can split them,
  and automated requests can be included. The daily salt prevents linking
  days, so these records cannot establish monthly unique users or retention.
- **Website visitor counter:** the aggregate Abacus total described above.
  **Page views** from the separate proxy counter are available only if enabled.

The desktop app does not send these counters any prompts, project paths, file
contents or token totals. The engine and sharing sections above describe which
other recipients can receive that material.

## Children

Vibisual is a developer tool and is not directed at children. The only data we
hold that has any connection to an individual machine is the salted daily hash
described in item 1, and it is designed so that it cannot be tied back to a
person or a device — which also means we cannot find and delete a particular
one on request. Data sent to an engine provider or an enabled third-party
service is subject to that recipient's own data controls.

## Changes

This file is versioned with the source. Material changes will be noted in
[CHANGELOG.md](CHANGELOG.md), and the commit history is the authoritative record
of what changed and when.
