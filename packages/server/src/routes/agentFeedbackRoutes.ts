/** 에이전트 평가와 프로젝트 컨텍스트 파일. */
import type { Express } from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { AGENT_FEEDBACK_SUMMARY_ITEM_MAX } from '@vibisual/shared';
import type { WSMessage, AgentFeedback, AgentFeedbackTargetType, AgentFeedbackVerdict } from '@vibisual/shared';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from '../services/projectGraphManager.js';
import { distillFeedbackToRules } from '../services/feedbackDistillService.js';
import { CASE_INSENSITIVE_FS } from '../services/pathKey.js';
import { openFile, openFolder } from '../services/editorLauncher.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

interface AgentFeedbackRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint' | 'isWithinOpenableRoots'> {
  readonly findProjectRoot: (start: string) => string;
}

export function registerAgentFeedbackRoutes(app: Express, { broadcastSnapshot, saveCheckpoint, findProjectRoot, isWithinOpenableRoots }: AgentFeedbackRoutesDeps): void {
  /**
   * §4 — POST /api/agent-feedback — IDE 에서 AI 작업 결과(작업 신고/검수 카드/스트림 result)에 남기는 좋아요/싫어요.
   * targetId 별 upsert — 재평가는 verdict 교체, `verdict:null` 은 철회. 렌더러 in-process fetch 라 loopback 토큰 화이트리스트 불필요. 표시·학습 보조 전용.
   */
  app.post('/api/agent-feedback', (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<AgentFeedback> & { verdict?: AgentFeedbackVerdict | null };
      if (typeof body.agentId !== 'string' || !body.agentId) {
        res.status(400).json({ ok: false, error: 'agentId required' });
        return;
      }
      const targetTypes: AgentFeedbackTargetType[] = ['report', 'review', 'result'];
      const targetType = targetTypes.find((t) => t === body.targetType);
      if (!targetType || typeof body.targetId !== 'string' || !body.targetId) {
        res.status(400).json({ ok: false, error: 'targetType/targetId required' });
        return;
      }
      // verdict:null = 평가 철회 (해당 target 의 기존 피드백 제거)
      if (body.verdict == null) {
        const removed = graphManager.removeAgentFeedback(body.agentId, targetType, body.targetId);
        if (removed) {
          broadcast({ type: 'agent_feedback', payload: { agentId: body.agentId } } as WSMessage);
          broadcastSnapshot();
          saveCheckpoint();
        }
        res.json({ ok: true, removed });
        return;
      }
      if (body.verdict !== 'up' && body.verdict !== 'down') {
        res.status(400).json({ ok: false, error: 'verdict must be up/down/null' });
        return;
      }
      const summary = Array.isArray(body.summary)
        ? body.summary
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, AGENT_FEEDBACK_SUMMARY_ITEM_MAX))
            .slice(0, 5)
        : [];
      const feedback: AgentFeedback = {
        id: randomUUID(),
        agentId: body.agentId,
        ...(typeof body.subAgentId === 'string' && body.subAgentId ? { subAgentId: body.subAgentId } : {}),
        targetType,
        targetId: body.targetId,
        verdict: body.verdict,
        ...(typeof body.reason === 'string' && body.reason.trim() ? { reason: body.reason.trim() } : {}),
        summary,
        createdAt: Date.now(),
      };
      const ok = graphManager.setAgentFeedback(feedback);
      if (!ok) {
        res.status(404).json({ ok: false, error: 'agent not found' });
        return;
      }
      broadcast({ type: 'agent_feedback', payload: { agentId: feedback.agentId, subAgentId: feedback.subAgentId } } as WSMessage);
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, id: feedback.id });
    } catch (err) {
      logger.error('POST /api/agent-feedback failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §4 — POST /api/agent-feedback/:agentId/distill — 싫어요 피드백을 one-shot claude CLI(haiku)로 규칙 문장으로 증류해 제안만 돌려준다.
   * 적용은 사용자가 확인 모달에서 승인한 뒤 기존 `PUT /api/agent-config/:agentId` rules append 로(rulesHistory 롤백 가능). 자동 append 금지 — 일회성 싫어요가 영구 규칙이 되지 않게.
   */
  app.post('/api/agent-feedback/:agentId/distill', async (req, res) => {
    try {
      const agentId = req.params.agentId;
      const feedbacks = graphManager.getAgentFeedbacksForAgent(agentId);
      if (!feedbacks.some((f) => f.verdict === 'down')) {
        res.status(422).json({ ok: false, error: 'no down feedback to distill' });
        return;
      }
      const proposal = await distillFeedbackToRules(feedbacks);
      if (!proposal) {
        res.status(502).json({ ok: false, error: 'distill failed' });
        return;
      }
      res.json({ ok: true, proposal });
    } catch (err) {
      logger.error('POST /api/agent-feedback/:agentId/distill failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** GET /api/project-context — 프로젝트 컨텍스트 (프롬프트에 주입되는 것들) 조회 */
  app.get('/api/project-context', (_req, res) => {
    try {
      const root = findProjectRoot(process.cwd());
      const home = os.homedir();
      interface CtxItem { name: string; type: 'readable' | 'not_accessible'; summary?: string; lines?: number; path?: string }
      const items: CtxItem[] = [];

      // ─ Readable: CLAUDE.md (project)
      const claudeMd = path.join(root, 'CLAUDE.md');
      if (fs.existsSync(claudeMd)) {
        const content = fs.readFileSync(claudeMd, 'utf-8');
        const headings = content.split('\n').filter(l => l.startsWith('#')).slice(0, 8).map(h => h.replace(/^#+\s*/, ''));
        items.push({ name: 'CLAUDE.md', type: 'readable', summary: headings.join(' / '), lines: content.split('\n').length, path: claudeMd });
      }

      // ─ Readable: ~/.claude/CLAUDE.md (user-level)
      const userClaudeMd = path.join(home, '.claude', 'CLAUDE.md');
      if (fs.existsSync(userClaudeMd)) {
        const content = fs.readFileSync(userClaudeMd, 'utf-8');
        items.push({ name: '~/.claude/CLAUDE.md', type: 'readable', summary: `User-level instructions (${content.split('\n').length} lines)`, lines: content.split('\n').length, path: userClaudeMd });
      }

      // ─ Readable: .claude/settings.local.json (project settings)
      const projSettings = path.join(root, '.claude', 'settings.local.json');
      if (fs.existsSync(projSettings)) {
        try {
          const data = JSON.parse(fs.readFileSync(projSettings, 'utf-8')) as Record<string, unknown>;
          const keys = Object.keys(data);
          const hookCount = data['hooks'] && typeof data['hooks'] === 'object' ? Object.keys(data['hooks'] as object).length : 0;
          items.push({ name: '.claude/settings.local.json', type: 'readable', summary: `Keys: ${keys.join(', ')}${hookCount > 0 ? ` (${hookCount} hook events)` : ''}`, path: projSettings });
        } catch { items.push({ name: '.claude/settings.local.json', type: 'readable', summary: 'Parse error', path: projSettings }); }
      }

      // ─ Readable: ~/.claude/settings.json (global settings)
      const globalSettings = path.join(home, '.claude', 'settings.json');
      if (fs.existsSync(globalSettings)) {
        try {
          const data = JSON.parse(fs.readFileSync(globalSettings, 'utf-8')) as Record<string, unknown>;
          const hookCount = data['hooks'] && typeof data['hooks'] === 'object' ? Object.keys(data['hooks'] as object).length : 0;
          items.push({ name: '~/.claude/settings.json', type: 'readable', summary: `Global settings${hookCount > 0 ? ` (${hookCount} hook events)` : ''}`, path: globalSettings });
        } catch { items.push({ name: '~/.claude/settings.json', type: 'readable', summary: 'Parse error', path: globalSettings }); }
      }

      // ─ Readable: Agent definitions
      const agentsDir = path.join(root, '.claude', 'agents');
      if (fs.existsSync(agentsDir)) {
        const agents = fs.readdirSync(agentsDir).filter(f => f.endsWith('.md'));
        items.push({ name: '.claude/agents/', type: 'readable', summary: `${agents.length} agents: ${agents.map(f => f.replace('.md', '')).join(', ')}`, path: agentsDir });
      }

      // ─ Readable: Memory
      const memGlob = path.join(home, '.claude', 'projects');
      const memoryMd = findMemoryMd(memGlob, root);
      if (memoryMd) {
        const content = fs.readFileSync(memoryMd, 'utf-8');
        const entries = content.split('\n').filter(l => l.trim().startsWith('- [')).length;
        items.push({ name: 'MEMORY.md', type: 'readable', summary: `${entries} memory entries`, lines: content.split('\n').length, path: memoryMd });
      }

      // ─ Readable: Skills
      const skillsDir = path.join(root, '.claude', 'skills');
      if (fs.existsSync(skillsDir)) {
        const skills = fs.readdirSync(skillsDir).filter(f => fs.existsSync(path.join(skillsDir, f, 'SKILL.md')));
        if (skills.length > 0) {
          items.push({ name: '.claude/skills/', type: 'readable', summary: `${skills.length} skills: ${skills.join(', ')}`, path: skillsDir });
        }
      }

      // ─ Not accessible (Claude Code internal)
      items.push({ name: 'Built-in system prompt', type: 'not_accessible', summary: 'Claude Code core instructions, tool definitions, safety rules. Not readable from outside.' });
      items.push({ name: 'IDE context', type: 'not_accessible', summary: 'Open files, cursor position, selected text, workspace state.' });
      items.push({ name: 'Git status snapshot', type: 'not_accessible', summary: 'Branch, uncommitted changes, recent commits — injected at session start.' });
      items.push({ name: 'Conversation history', type: 'not_accessible', summary: 'All prior messages in the current session, compressed when nearing context limit.' });
      items.push({ name: 'Deferred tools list', type: 'not_accessible', summary: 'Available tools and MCP server tools registered in the session.' });
      items.push({ name: 'Model capabilities', type: 'not_accessible', summary: 'Active model ID, context window size, available features.' });

      res.json({ ok: true, items });
    } catch (err) {
      logger.error('GET /api/project-context failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** MEMORY.md를 프로젝트별 경로에서 찾는 헬퍼 */
  function findMemoryMd(projectsBase: string, projectRoot: string): string | null {
    if (!fs.existsSync(projectsBase)) return null;
    // .claude/projects/ 아래에서 현재 프로젝트에 매칭되는 디렉토리 탐색
    try {
      const dirs = fs.readdirSync(projectsBase);
      for (const d of dirs) {
        const memDir = path.join(projectsBase, d, 'memory', 'MEMORY.md');
        if (fs.existsSync(memDir)) {
          // 디렉토리 이름에 프로젝트 경로가 인코딩되어 있는지 확인.
          // 슬러그 대조는 **대소문자를 실제로 무시하는 FS 에서만** 접는다 — linux 에서 접으면
          // 케이스만 다른 다른 프로젝트의 MEMORY.md 를 집어 든다.
          const slug = projectRoot.replace(/[/\\:]/g, '-');
          const dKey = CASE_INSENSITIVE_FS ? d.toLowerCase() : d;
          const slugKey = CASE_INSENSITIVE_FS ? slug.toLowerCase() : slug;
          if (d.toLowerCase().includes('vibisual') || dKey.includes(slugKey)) {
            return memDir;
          }
        }
      }
      // fallback: 첫 번째 발견된 MEMORY.md
      for (const d of dirs) {
        const memDir = path.join(projectsBase, d, 'memory', 'MEMORY.md');
        if (fs.existsSync(memDir)) return memDir;
      }
    } catch { /* ignore */ }
    return null;
  }

  /** POST /api/open-context-path — 프로젝트 컨텍스트 파일/폴더 열기 */
  app.post('/api/open-context-path', (req, res) => {
    try {
      const { filePath, mode } = req.body as { filePath?: string; mode?: string };
      if (typeof filePath !== 'string') { res.status(400).json({ error: 'filePath required' }); return; }
      // 컨텍스트 파일은 프로젝트 루트 또는 홈 `~/.claude`(CLAUDE.md·settings·memory 등) 내부만 허용.
      // project-context 가 노출하는 경로 집합과 일치 — 임의 절대경로 열기 차단(모바일 페어링 기기 포함).
      const resolved = path.resolve(filePath);
      if (!isWithinOpenableRoots(resolved, [path.join(os.homedir(), '.claude')])) {
        logger.warn(`open-context-path blocked (outside allowed roots): "${filePath}"`);
        res.status(403).json({ error: 'Path outside allowed roots' });
        return;
      }
      if (!fs.existsSync(resolved)) { res.status(404).json({ error: 'Path not found' }); return; }
      if (mode === 'folder') {
        const dir = fs.statSync(resolved).isDirectory() ? resolved : path.dirname(resolved);
        openFolder(dir);
      } else {
        openFile(resolved);
      }
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/open-context-path failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
