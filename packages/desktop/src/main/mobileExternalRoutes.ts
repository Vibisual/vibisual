/**
 * §4 「집 밖 접속의 경계」 — 서버 쓰기 경로의 분류표(데이터만, 판정은 `mobileExternalPolicy.ts`).
 * 여기 없는 쓰기는 막힌다. 새 경로를 만들면 알맞은 묶음에 한 줄을 더한다 — `mobileExternalRoutes.test.ts` 가 소스와 대조한다.
 * `:이름` 은 한 칸이다. 하위 전체를 뜻하는 표기는 두지 않는다 — 같은 앞머리에 새로 생긴 위험한 경로가 딸려 열린다.
 */

/** 왜 막나(또는 무엇인가): 실행 · 명령 저장 · 프로젝트/폴더 · 설정·계정 · 훅·에이전트 전용 창구 · 그 밖. */
export type ExternalRouteKind = 'run' | 'command' | 'project' | 'settings' | 'internal' | 'other';

/** 본문이나 쿼리까지 봐야 갈리는 경로. */
export type ExternalBodyCheck = 'play-layout' | 'user-defaults' | 'workspace-save' | 'workspace-path' | 'workspace-media' | 'permission-choice' | 'export-dir';

export interface ExternalRouteGroup {
  kind: ExternalRouteKind;
  verdict: 'allow' | 'block' | ExternalBodyCheck;
  routes: readonly string[];
}

export const EXTERNAL_ROUTE_GROUPS: readonly ExternalRouteGroup[] = [
  // ── 막음 ────────────────────────────────────────────────────────────────
  {
    // PC 에서 프로세스를 띄우거나 디버거로 코드를 실행한다.
    kind: 'run', verdict: 'block',
    routes: [
      'POST /api/restart-server',
      'POST /api/play-bubbles/:id/start',
      'POST /api/shelf-bubbles/:id/items/:itemId/run',
      'POST /api/debug/attach', 'POST /api/debug/detach', 'POST /api/debug/control', 'POST /api/debug/evaluate',
      'POST /api/debug/release', 'POST /api/debug/breakpoints/push', 'PUT /api/debug/breakpoints',
      'POST /api/unreal/attach',
      'POST /api/external-debuggers/launch',
      // 설치·교체·삭제 — 실행 파일이 바뀐다.
      'POST /api/claude-setup/install', 'POST /api/codex-setup/install', 'POST /api/claude-version/install',
      'POST /api/managed-engines/:engine/rollback',
      'POST /api/local-llm/engine/install', 'DELETE /api/local-llm/engine',
      'POST /api/local-llm/models/download', 'DELETE /api/local-llm/models/:modelId',
      'POST /api/voice-asr/install', 'DELETE /api/voice-asr',
      'POST /api/media-tools/install',
    ],
  },
  {
    // 나중에 PC 에서 돌 명령을 정한다. 돌리는 길을 막아도 PC 앞의 사람이 누르면 실행된다.
    kind: 'command', verdict: 'block',
    routes: [
      'POST /api/play-bubbles', 'POST /api/play-bubbles/:id/detect',
      'POST /api/shelf-bubbles/:id/items', 'PATCH /api/shelf-bubbles/:id/items/:itemId', 'POST /api/shelf-bubbles/:id/import',
      // 권한 모드·플러그인 폴더가 든 에이전트 설정을 통째로 받는다.
      'POST /api/canvas/paste',
      'PUT /api/lab-runs/:id/variants', 'POST /api/lab-runs/:id/variants', 'POST /api/lab-runs/:id/variants/:vid/promote',
      // 이름을 바꾸고 옮기면 밖에서 저장한 문서가 설정·스크립트가 된다.
      'PATCH /api/workspace-entry', 'POST /api/workspace-entry/move',
      // 스킬 폴더에는 실행되는 파일이 들어 있다.
      'POST /api/skill/copy', 'POST /api/skill-sharing', 'POST /api/orchestra/export-skill', 'DELETE /api/skill',
    ],
  },
  {
    // 읽고 쓰는 범위를 넓히거나(프로젝트 등록) PC 화면에 창을 연다. `open-external` 은 스크립트도 연결 프로그램으로 돌린다.
    kind: 'project', verdict: 'block',
    routes: [
      'POST /api/projects/open-path', 'POST /api/projects/open-folder',
      'POST /api/open-in-editor', 'POST /api/open-node-file', 'POST /api/open-node-folder', 'POST /api/open-context-path',
      'POST /api/reveal-path', 'POST /api/open-external', 'POST /api/app-themes/open-folder', 'POST /api/mic-settings/open',
    ],
  },
  {
    // 훅·MCP·플러그인·보호 경계·로그인·키.
    kind: 'settings', verdict: 'block',
    routes: [
      'POST /api/codex-hooks/install', 'POST /api/codex-hooks/uninstall', 'POST /api/hooks/toggle', 'POST /api/usage-collector',
      'POST /api/mcp-servers/toggle', 'POST /api/claude-plugins/action', 'PUT /api/claude-plugin-refresh',
      'POST /api/audit-boundary/:projectName', 'POST /api/path-locks',
      'POST /api/auth/logout', 'POST /api/codex-auth/logout', 'POST /api/claude-accounts', 'DELETE /api/claude-accounts/:id',
      'POST /api/api-credits/key', 'DELETE /api/api-credits/key', 'POST /api/api-credits/admin-key', 'DELETE /api/api-credits/admin-key',
      'POST /api/openai-credits/key', 'DELETE /api/openai-credits/key', 'POST /api/openai-credits/admin-key', 'DELETE /api/openai-credits/admin-key',
    ],
  },
  {
    // 훅과 에이전트만 부른다(화면은 부르지 않는다). 열어 두면 훅을 흉내 내 아무 폴더나 프로젝트로 등록하고 실행 명령을 신고할 수 있다.
    kind: 'internal', verdict: 'block',
    routes: [
      'POST /api/session-start', 'POST /api/hook-event', 'POST /api/subagent-statusline', 'POST /api/rate-limits',
      'POST /api/engine-bridge', 'POST /api/codex-tool-check', 'POST /api/codex-progress',
      'POST /api/permission-check', 'POST /api/ask-user-question', 'POST /api/play-recipe',
      'POST /api/agent-compact', 'POST /api/agent-report', 'POST /api/agent-questions', 'POST /api/agent-review', 'POST /api/agent-list',
      'POST /api/agent-ledger', 'POST /api/agent-recall', 'POST /api/preview-control',
      'POST /api/cmd/send', 'POST /api/cmd/wait', 'GET /api/cmd/read',
      'POST /api/task-edges/dispatch', 'POST /api/orchestra/runs/:runId/plan', 'POST /api/orchestra/runs/:runId/formation',
      'POST /api/auto-agent/:sessionId/verification', 'POST /api/verification-tools/:operation',
      'POST /api/auto-goal/context', 'POST /api/auto-goal/review', 'POST /api/auto-goal/assess', 'POST /api/auto-goal/outcome',
    ],
  },
  {
    // 읽기지만 프로젝트 밖의 아무 경로나 있는지 답한다.
    kind: 'project', verdict: 'block',
    routes: ['GET /api/external-path'],
  },

  // ── 본문을 보고 가름 ──────────────────────────────────────────────────────
  { kind: 'command', verdict: 'play-layout', routes: ['PATCH /api/play-bubbles/:id'] },
  { kind: 'settings', verdict: 'user-defaults', routes: ['PUT /api/user-defaults'] },
  { kind: 'settings', verdict: 'permission-choice', routes: ['POST /api/permission-decide'] },
  {
    // 켜 둔 개발 서버는 저장된 코드를 그 자리에서 실행한다 — 밖에서는 글 문서와 그림·미디어만 저장한다.
    kind: 'command', verdict: 'workspace-save', routes: ['PUT /api/workspace-file'],
  },
  { kind: 'command', verdict: 'workspace-path', routes: ['POST /api/workspace-entry', 'DELETE /api/workspace-entry'] },
  { kind: 'command', verdict: 'workspace-media', routes: ['PUT /api/workspace-image', 'PUT /api/workspace-media'] },
  {
    // 프로젝트 밖 폴더를 내보낼 곳으로 정하면 거기에 파일이 써진다.
    kind: 'project', verdict: 'export-dir',
    routes: [
      'POST /api/app/vibistudio/doc/:docId/render', 'PUT /api/app/vibistudio/export-settings', 'POST /api/app/vibistudio/export-presets',
    ],
  },

  // ── 허용 ────────────────────────────────────────────────────────────────
  {
    // 권한·도구·실행 방식 칸이 달라지면 서버가 403 으로 거절한다(`externalIngress.ts` — 지금 값과 대조해야 해서 서버 몫이다).
    kind: 'settings', verdict: 'allow',
    routes: ['PUT /api/agent-config/:agentId'],
  },
  {
    // 이미 이 PC 에 열려 있던 프로젝트의 사본(워크트리)이거나 PC 에서 닫은 탭이다 — 새 폴더를 가리킬 수 없다.
    kind: 'project', verdict: 'allow',
    routes: [
      'POST /api/create-worktree', 'POST /api/worktree/:nodeId/merge', 'POST /api/worktree/:nodeId/sync', 'DELETE /api/worktree/:nodeId',
      'POST /api/worktree/cleanup-folder',
      'POST /api/closed-tabs/reopen', 'POST /api/closed-tabs', 'DELETE /api/closed-tabs',
      'DELETE /api/projects/:name', 'POST /api/projects/:name/stop-agents', 'PATCH /api/projects/order', 'PATCH /api/app-state',
    ],
  },
  {
    // 정해진 프로그램을 정해진 인자로 부르거나(git·변환기) 도는 것을 멈춘다 — 명령을 고를 수 없다.
    kind: 'run', verdict: 'allow',
    routes: [
      'POST /api/git-commit', 'POST /api/git-init', 'POST /api/media-convert', 'POST /api/refresh-servers',
      'POST /api/stop-server', 'POST /api/play-bubbles/:id/stop', 'DELETE /api/play-bubbles/:id',
      'POST /api/voice-asr/session/start', 'POST /api/voice-asr/session/stop',
      'POST /api/local-llm/models/cancel', 'POST /api/voice-asr/install/cancel',
    ],
  },
  {
    // 에이전트에게 일을 시키고 답하고 멈춘다 — 원격 사용의 목적이고 에이전트의 권한 확인을 거친다.
    kind: 'other', verdict: 'allow',
    routes: [
      'POST /api/commands/:sessionId', 'DELETE /api/commands/:sessionId/:commandId', 'PATCH /api/commands/:sessionId/:commandId/mode',
      'POST /api/commands/:sessionId/pop', 'PUT /api/commands/:sessionId/reorder',
      'POST /api/agent-attachments/:sessionId/upload', 'DELETE /api/agent-attachments/:sessionId',
      'POST /api/ask-user-question/decide',
      'PUT /api/session-loop/:agentId/:subId', 'DELETE /api/session-loop/:agentId/:subId',
      'PUT /api/session-goal/:agentId/:subId', 'DELETE /api/session-goal/:agentId/:subId', 'POST /api/session-goal/:agentId/:subId/progress',
      'PUT /api/session-goal/:agentId/:subId/steps', 'PUT /api/session-goal/:agentId/:subId/steps/:stepId/kind',
      'POST /api/local-assist/:agentId/:subId/plan', 'POST /api/codex-review',
      'POST /api/subagents/:agentId', 'DELETE /api/subagents/:agentId/:subId', 'POST /api/subagents/:agentId/:subId/stop',
      'POST /api/subagents/:agentId/:subId/stop-session', 'POST /api/subagents/:agentId/stop-all', 'POST /api/subagents/:agentId/remove-bulk',
      'POST /api/subagents/:agentId/restore', 'PATCH /api/subagents/:agentId/order', 'DELETE /api/subagents/:agentId/running-task/:taskId',
      'POST /api/create-custom-agent', 'POST /api/create-auto-agent', 'POST /api/create-pipeline', 'POST /api/dismiss-agent',
      'POST /api/auto-agent/:sessionId/message', 'POST /api/auto-agent/:sessionId/answer-questions',
      'POST /api/auto-agent/:sessionId/toggle-questions', 'POST /api/auto-agent/:sessionId/self-test',
      'POST /api/task-edges', 'PUT /api/task-edges/:id', 'DELETE /api/task-edges/:id', 'POST /api/task-edges/dispatch/:cmdId/cancel',
      'POST /api/play-bubbles/:id/ask-agent', 'PUT /api/agent-card-tasks/:agentId',
      'POST /api/review-requests/:id/decision', 'DELETE /api/review-requests/:id',
      'POST /api/verification-runs', 'POST /api/verification-runs/:id/stop', 'POST /api/verification-runs/:id/rework',
      'POST /api/verification-runs/:id/save-procedure', 'DELETE /api/verification-runs/:id', 'POST /api/verification-target/probe',
      'POST /api/verification-demos', 'PATCH /api/verification-demos/:demoId', 'DELETE /api/verification-demos/:demoId',
      'POST /api/verification-demos/:demoId/frames',
      'POST /api/insurance/compact', 'POST /api/insurance/snapshot', 'POST /api/insurance/resurrect', 'POST /api/insurance/restore-file',
      'POST /api/insurance/ledger/edit',
      'POST /api/lab-runs', 'PATCH /api/lab-runs/:id', 'DELETE /api/lab-runs/:id', 'POST /api/lab-runs/:id/start',
      'DELETE /api/lab-runs/:id/variants/:vid',
      'POST /api/spec-docs', 'PATCH /api/spec-docs/:id', 'DELETE /api/spec-docs/:id', 'POST /api/spec-docs/:id/items',
      'POST /api/spec-docs/:id/generate-tasks', 'DELETE /api/spec-docs/:id/items/:itemId/task',
      'POST /api/conti/generate', 'POST /api/conti/from-script', 'PATCH /api/conti/:contiId', 'DELETE /api/conti/:contiId',
      'POST /api/conti/:contiId/patch-element', 'POST /api/conti/:contiId/frames', 'POST /api/conti/:contiId/frames/reorder',
      'PATCH /api/conti/:contiId/frames/:frameIndex', 'DELETE /api/conti/:contiId/frames/:frameIndex', 'POST /api/conti/:contiId/render-link',
      'POST /api/agent-iframe', 'POST /api/preview-control/presence', 'POST /api/preview-control/reply',
      'POST /api/agent-feedback', 'POST /api/agent-feedback/:agentId/distill',
      'POST /api/agent-turn-ack', 'POST /api/usage-limit-ack', 'POST /api/usage-limit-resume',
    ],
  },
  {
    // 캔버스 배치·메모·표시 상태.
    kind: 'other', verdict: 'allow',
    routes: [
      'DELETE /api/bubble/:nodeId', 'PATCH /api/bubble/:nodeId/label', 'PATCH /api/bubble/:nodeId/form',
      'PATCH /api/bubble/:nodeId/disappear', 'PATCH /api/bubble/:nodeId/disappear-pause', 'PATCH /api/bubble/:nodeId/preserve-pin',
      'PATCH /api/bubble/:nodeId/link-pin', 'PATCH /api/bubble/:nodeId/link-view', 'POST /api/bubble/:nodeId/link-replay',
      'POST /api/bubbles/delete', 'POST /api/bubbles/positions', 'PATCH /api/bubbles/positions', 'POST /api/layout-bounds/:projectName',
      'POST /api/bundle-files', 'POST /api/satellite/toggle', 'POST /api/satellite/max', 'POST /api/root/toggle',
      'POST /api/domain-entries/max', 'POST /api/domain-entries/check', 'POST /api/domain-entries/clear',
      'POST /api/external-folder/merge-depth', 'PUT /api/external-folder-budget',
      'POST /api/file-edits/unlimited', 'POST /api/command-history/unlimited',
      'POST /api/trash/restore', 'POST /api/trash/purge', 'DELETE /api/trash/agent/:sessionId',
      'POST /api/comment-boxes', 'PATCH /api/comment-boxes/:id', 'DELETE /api/comment-boxes/:id',
      'POST /api/app-bubbles', 'PATCH /api/app-bubbles/:id', 'DELETE /api/app-bubbles/:id', 'POST /api/app-bubbles/:id/output',
      'POST /api/capture-bubbles', 'PATCH /api/capture-bubbles/:id', 'DELETE /api/capture-bubbles/:id',
      'POST /api/shelf-bubbles', 'PATCH /api/shelf-bubbles/:id', 'DELETE /api/shelf-bubbles/:id',
      'DELETE /api/shelf-bubbles/:id/items/:itemId', 'PUT /api/shelf-bubbles/:id/items/order',
      'PUT /api/visual-kind/:key', 'POST /api/visual-kind/:key/pin', 'POST /api/visual-kind/:key/trash', 'POST /api/goal-action/pin',
      'PUT /api/session-memos', 'PUT /api/session-sketches', 'PUT /api/session-tints', 'POST /api/canvas-memos/:action',
      'PUT /api/team-review-link/:agentId/:cardId',
      'POST /api/cmd-attention-seen', 'PUT /api/cmd-pane-tree', 'POST /api/cmd-terminal-state',
      'PUT /api/skill-order', 'PUT /api/skill-favorites', 'PUT /api/ide-activity-bar', 'PUT /api/web-fold',
    ],
  },
  {
    // 값의 범위가 정해진 설정과 새로고침 — 실행 파일·명령·권한·읽기 범위에 닿지 않는다.
    kind: 'settings', verdict: 'allow',
    routes: [
      'PUT /api/ui-locale', 'POST /api/app-themes', 'PUT /api/keymap', 'DELETE /api/keymap',
      'PUT /api/context-overrides/:agentId', 'DELETE /api/context-overrides/:agentId',
      'PUT /api/spec-reading/settings', 'PATCH /api/spec-reading/settings', 'POST /api/spec-reading/scope', 'POST /api/spec-reading/waive',
      'POST /api/auto-goal/scope', 'POST /api/auto-goal/dismiss', 'DELETE /api/auto-goal/skills/:id',
      'POST /api/auto-goal/skills/:id/approve', 'POST /api/auto-goal/skills/:id/retire', 'POST /api/auto-goal/skills/:id/request-review',
      'POST /api/orchestra/scope', 'PUT /api/orchestra/settings', 'POST /api/config-trim/scope', 'PUT /api/config-trim/settings',
      'PUT /api/token-saver-settings', 'PUT /api/claude-auto-compact', 'PUT /api/retention-settings', 'POST /api/retention-trash/restore',
      'POST /api/storage-cleanup', 'PUT /api/bg-task-probe-settings', 'PUT /api/session-probe-settings', 'PUT /api/process-guard-settings',
      'POST /api/auth/status/refresh', 'POST /api/claude-accounts/refresh', 'POST /api/claude-accounts/:id/refresh',
      // 이미 등록한 계정 사이의 전환 — 한도가 찼을 때 밖에서 이어 가는 길이다.
      'POST /api/claude-accounts/:id/select',
      'POST /api/codex-auth/refresh', 'POST /api/claude-setup/refresh', 'POST /api/codex-setup/refresh', 'POST /api/claude-usage/refresh',
      'POST /api/claude-version/dismiss-session', 'POST /api/codex-inventory/refresh', 'POST /api/codex-models/refresh', 'POST /api/models/refresh',
      'PUT /api/api-credits/settings', 'POST /api/api-credits/verify', 'POST /api/api-credits/console/refresh', 'POST /api/api-credits/retry',
      'PUT /api/openai-credits/settings', 'POST /api/openai-credits/verify', 'POST /api/openai-credits/console/refresh', 'POST /api/openai-credits/retry',
    ],
  },
  {
    // 내부 앱·플러그인 — 프로젝트 안 정해진 자리에만 쓴다(각 앱이 경로를 검사한다).
    kind: 'other', verdict: 'allow',
    routes: [
      'PUT /api/plugins/ssot-drift/config', 'POST /api/plugins/ssot-drift/create-doc',
      'POST /api/app/memo/notes', 'PATCH /api/app/memo/notes/:id', 'POST /api/app/memo/settings', 'PUT /api/app/memo/uploads/:uploadId',
      'DELETE /api/app/memo/uploads/:uploadId', 'POST /api/app/memo/notes/:id/assets', 'POST /api/app/memo/jobs', 'POST /api/app/memo/jobs/:id/apply',
      'POST /api/app/creation/docs', 'POST /api/app/creation/docs/:id/commit', 'POST /api/app/creation/docs/:id/undo',
      'POST /api/app/creation/docs/:id/redo', 'POST /api/app/creation/docs/:id/restore', 'POST /api/app/creation/docs/:id/links/:linkId/keep',
      'POST /api/app/creation/docs/:id/candidates', 'POST /api/app/creation/docs/:id/candidates-cleanup',
      'POST /api/app/creation/docs/:id/candidates/:candidateId/accept', 'POST /api/app/creation/docs/:id/candidates/:candidateId/discard',
      'POST /api/app/creation/docs/:id/candidates/:candidateId/rebase', 'POST /api/app/creation/docs/:id/outputs',
      'POST /api/app/creation/docs/:id/check', 'POST /api/app/creation/blobs/missing', 'PUT /api/app/creation/blobs',
      'POST /api/app/vibisound/docs', 'POST /api/app/vibisound/doc/:docId/copy', 'POST /api/app/vibisound/doc/:docId/patch',
      'POST /api/app/vibisound/doc/:docId/undo', 'POST /api/app/vibisound/doc/:docId/redo', 'POST /api/app/vibisound/assets/import',
      'PUT /api/app/vibisound/assets', 'PUT /api/app/vibisound/settings',
      'PUT /api/app/vibistudio/assets', 'PUT /api/app/vibistudio/materials', 'POST /api/app/vibistudio/assets/import',
      'POST /api/app/vibistudio/composition', 'POST /api/app/vibistudio/composition/probe',
      'POST /api/app/vibistudio/docs', 'POST /api/app/vibistudio/doc/:docId/copy', 'POST /api/app/vibistudio/doc/:docId/patch',
      'POST /api/app/vibistudio/doc/:docId/patch/check', 'DELETE /api/app/vibistudio/doc/:docId',
      'POST /api/app/vibistudio/doc/:docId/transcript/cut', 'POST /api/app/vibistudio/doc/:docId/captions/import',
      'POST /api/app/vibistudio/doc/:docId/cues', 'POST /api/app/vibistudio/doc/:docId/asset-facts', 'POST /api/app/vibistudio/doc/:docId/derive',
      'DELETE /api/app/vibistudio/export-presets/:presetId', 'POST /api/app/vibistudio/job/:jobId/control', 'POST /api/app/vibistudio/jobs/control',
      'POST /api/app/vibistudio/doc/:docId/history', 'POST /api/app/vibistudio/doc/:docId/history/:revId/restore',
      'DELETE /api/app/vibistudio/doc/:docId/history/:revId', 'POST /api/app/vibistudio/doc/:docId/pass',
      'POST /api/app/vibistudio/doc/:docId/history/:revId/scene-restore', 'POST /api/app/vibistudio/doc/:docId/pass/:passId/scene',
      'POST /api/app/vibistudio/jobs/claim', 'PUT /api/app/vibistudio/job/:jobId/output', 'POST /api/app/vibistudio/job/:jobId/output/commit',
      'DELETE /api/app/vibistudio/job/:jobId/output', 'POST /api/app/vibistudio/job/:jobId/report',
      'POST /api/app/vibistudio/libs/requests', 'PATCH /api/app/vibistudio/libs/requests/:id', 'PUT /api/app/vibistudio/libs/file',
      'POST /api/app/vibistudio/libs/url', 'POST /api/app/vibistudio/libs/project', 'DELETE /api/app/vibistudio/libs/:id',
      'POST /api/app/vibistudio/libs/:id/vendor',
      'POST /api/app/vibistudio/doc/:docId/notes', 'PATCH /api/app/vibistudio/doc/:docId/notes/:noteId', 'DELETE /api/app/vibistudio/doc/:docId/notes/:noteId',
      'POST /api/app/vibistudio/parts/use', 'POST /api/app/vibistudio/parts/save',
      'POST /api/app/vibistudio/doc/:docId/render-cache/env', 'POST /api/app/vibistudio/doc/:docId/render-cache/query',
      'PUT /api/app/vibistudio/doc/:docId/render-cache/:key',
      'POST /api/app/vibistudio/style/scan', 'PUT /api/app/vibistudio/style',
      'POST /api/app/vibi3d/drafts/save', 'POST /api/app/vibi3d/drafts/discard', 'POST /api/app/vibi3d/sessions', 'DELETE /api/app/vibi3d/sessions/:id',
      'POST /api/app/vibi3d/sessions/:id/publish', 'POST /api/app/vibi3d/sessions/:id/ack', 'POST /api/app/vibi3d/sessions/:id/commands',
      'POST /api/app/vibi3d/sessions/:id/checkpoint', 'POST /api/app/vibi3d/sessions/:id/propose', 'POST /api/app/vibi3d/sessions/:id/captures',
      'POST /api/app/vibi3d/sessions/:id/resume', 'POST /api/app/vibi3d/sessions/:id/progress',
      'POST /api/app/vibi3d/documents/:docId/ensure', 'POST /api/app/vibi3d/documents/:docId/claim', 'POST /api/app/vibi3d/documents/:docId/runs',
      'POST /api/app/vibi3d/documents/:docId/reopen',
    ],
  },
];
