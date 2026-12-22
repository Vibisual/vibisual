/** 스킬 목록 · 지우기 · 복사 · 순서 · 즐겨찾기. */
import type { Express } from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { CONTEXT_SOURCE_IDS, BUILTIN_SLASH_COMMANDS } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { isContextSourceOn } from '../services/contextInventory.js';
import type { AvailableSkill, ClaudePluginInventory, ClaudePluginPlacement } from '@vibisual/shared';
import { placementAppliesHere } from '@vibisual/shared';
import { scanClaudePlugins } from '../services/claudePluginService.js';
import { onClaudePluginRefreshed } from '../services/claudePluginRefresh.js';
import { appStateGetSkillOrder, appStateSetSkillOrder, appStateRemoveSkillFromOrder, appStateGetSkillFavorites, appStateSetSkillFavorites } from '../services/appState.js';
import { codexInventoryService } from '../services/codexInventoryService.js';
import { SkillSharingService } from '../services/skillSharingService.js';
import { mountSkillSharingRoutes } from '../services/skillSharingRoutes.js';
import { pathKey, samePath } from '../services/pathKey.js';
import { logger } from '../logger.js';

export function registerSkillRoutes(app: Express) {
  // ─── Skills Discovery ───

  /** §5.5 #17-2/#17-4 — 목록 한 줄. 정의는 `@vibisual/shared` 의 `AvailableSkill` 하나이고 여기서는 별칭만 둔다 — 서버와 화면이 각자 모양을 들면 새 칸이 한쪽에만 생겨 조용히 어긋난다. */
  type SkillInfo = AvailableSkill;

  /** SKILL.md frontmatter에서 name/description 파싱 */
  function parseSkillMd(filePath: string): { name: string; description: string } | null {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      // YAML frontmatter: --- 로 시작, --- 로 끝
      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!fmMatch?.[1]) return null;
      const fm = fmMatch[1];
      const nameMatch = fm.match(/^name:\s*(.+)$/m);
      const descMatch = fm.match(/^description:\s*["']?(.*?)["']?\s*$/m);
      if (!nameMatch?.[1]) return null;
      return {
        name: nameMatch[1].trim().replace(/^["']|["']$/g, ''),
        description: descMatch?.[1]?.trim() ?? '',
      };
    } catch {
      return null;
    }
  }

  /** 디렉토리 내 스킬 폴더들 스캔 → SkillInfo[] */
  function scanSkillsDir(dir: string, source: 'project' | 'global' | 'plugin', pluginName?: string): SkillInfo[] {
    const results: SkillInfo[] = [];
    try {
      if (!fs.existsSync(dir)) return results;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const skillMd = path.join(dir, entry.name, 'SKILL.md');
        const parsed = parseSkillMd(skillMd);
        if (parsed) {
          results.push({ name: parsed.name, description: parsed.description, source, pluginName });
        }
      }
    } catch { /* ignore */ }
    return results;
  }

  /**
   * 슬래시 커맨드 `.md` 1개 파싱 → description. (커맨드는 skill 과 달리 frontmatter 가 선택)
   * frontmatter `description:` 우선, 없으면 본문 첫 비어있지 않은 줄(헤딩/HTML 주석 제외) — Claude Code 규칙.
   */
  function parseCommandMd(filePath: string): { description: string } | null {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      const fm = fmMatch?.[1] ?? '';
      const body = fmMatch ? (fmMatch[2] ?? '') : content;
      const descMatch = fm.match(/^description:\s*["']?(.*?)["']?\s*$/m);
      if (descMatch?.[1]) {
        return { description: descMatch[1].trim().replace(/^["']|["']$/g, '') };
      }
      const firstLine = body
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('<!--'));
      return { description: firstLine ?? '' };
    } catch {
      return null;
    }
  }

  /**
   * `.claude/commands/` 재귀 스캔 → SkillInfo[]. Claude Code 가 슬래시 커맨드를 읽는 디렉토리.
   * 최상위 `foo.md` → `foo`, 하위폴더 `bar/baz.md` → `bar:baz` (네임스페이스). skill 폴더와 달리 폴더가 아니라 `.md` 파일이 단위.
   */
  function scanCommandsDir(baseDir: string, source: 'project' | 'global' | 'plugin', pluginName?: string): SkillInfo[] {
    const results: SkillInfo[] = [];
    const walk = (dir: string, prefix: string): void => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, prefix ? `${prefix}:${entry.name}` : entry.name);
        } else if (entry.isFile() && entry.name.endsWith('.md')) {
          const base = entry.name.slice(0, -'.md'.length);
          const name = prefix ? `${prefix}:${base}` : base;
          const parsed = parseCommandMd(full);
          results.push({ name, description: parsed?.description ?? '', source, pluginName });
        }
      }
    };
    if (!fs.existsSync(baseDir)) return results;
    walk(baseDir, '');
    return results;
  }

  // §5.5 #17-33 ⑦ — "이 플러그인 스킬이 실제로 실리는가" 판정.
  // 안 깔리거나 꺼진 스킬을 고르면 프롬프트에 `/이름` 이 붙어 나가도(`skillsPrefix`) CLI 가 풀지 못한다 — 이 목록도 #17-33 ② 대로 CLI 자신의 답을 따른다.

  /**
   * 플러그인 설치·활성 상태 메모.
   * `/api/claude-plugins`(플러그인 창)는 캐시 없이 매번 CLI 에 묻지만, 이 목록은 IDE·세션 입력창을 띄울 때마다 불려 그때마다 461ms 짜리 스폰을 태울 수 없다.
   * 그래서 여기서만 짧게 들고, 플러그인을 바꾸는 아홉 동작과 자동 갱신이 끝날 때 한 곳에서 버린다.
   */
  const pluginStateCache = new Map<string, { at: number; inv: ClaudePluginInventory }>();
  const PLUGIN_STATE_TTL_MS = 60_000;

  /** 메모를 버린다 — 플러그인 상태를 바꾼 모든 자리가 이 하나를 부른다(빠뜨리면 목록이 옛 상태로 굳는다). */
  function invalidatePluginStateCache(): void {
    pluginStateCache.clear();
  }
  // 자동 갱신이 끝나면(마켓을 끌어왔거나 설치본을 올렸으면) 목록도 다시 세어야 한다.
  onClaudePluginRefreshed(invalidatePluginStateCache);

  async function getPluginState(projectPath: string): Promise<ClaudePluginInventory | null> {
    const key = pathKey(projectPath);
    const hit = pluginStateCache.get(key);
    if (hit && Date.now() - hit.at < PLUGIN_STATE_TTL_MS) return hit.inv;
    const inv = await scanClaudePlugins(projectPath);
    // 못 물었으면 메모하지 않는다 — 사유를 60초 동안 붙들면 CLI 가 돌아와도 목록이 안 살아난다.
    if (inv.unavailable) return null;
    pluginStateCache.set(key, { at: Date.now(), inv });
    return inv;
  }

  /** 스킬 한 줄에 새길 날것 세 칸 — 접는 것은 화면이 아니라 shared 의 `resolveSkillPluginState` 다. */
  type SkillPluginStatus = { id: string; installed: boolean; enabled: boolean; placement?: ClaudePluginPlacement };

  /** 같은 이름이 여러 자리에 깔렸을 때 **이 세션에 실제로 오는 쪽**이 이긴다. 클수록 이긴다. */
  function skillStatusRank(st: SkillPluginStatus): number {
    if (st.placement === 'other-project') return 0;
    return st.enabled ? 2 : 1;
  }

  /** 플러그인 이름 → 이 세션에서의 상태. CLI 에 못 물었으면 `null` 이고 그때는 아무 표식도 달지 않는다 — "안 깔렸다"고 잘못 적어 멀쩡한 스킬에 설치 단추를 붙이는 것이 목록이 잠깐 비는 것보다 나쁘다. */
  async function pluginSkillStatus(
    projectPath: string | null,
  ): Promise<Map<string, SkillPluginStatus> | null> {
    if (!projectPath) return null;
    const inv = await getPluginState(projectPath);
    if (!inv) return null;
    const byName = new Map<string, SkillPluginStatus>();
    // 깔린 것 먼저 — 같은 이름이 마켓에도 있으면 **깔린 쪽이 이긴다**(그것이 실제로 도는 것이다).
    for (const p of inv.installed) {
      const cand: SkillPluginStatus = {
        id: p.id,
        installed: true,
        // 깔림과 켜짐은 다른 상태이고(③), 남의 프로젝트에 매인 것은 켜져 있어도 이 세션엔 안 온다.
        enabled: p.enabled && placementAppliesHere(p.placement),
        // ⑦ — 화면이 `꺼짐`(사용자가 끔)과 `다른 프로젝트`(여기엔 설치본이 없음)를 가르는 칸.
        // 이 칸이 없으면 둘이 같은 `enabled:false` 로 접혀 뒤쪽에 틀린 처방(`enable`)이 나간다.
        placement: p.placement,
      };
      // 같은 플러그인이 **여러 자리에 깔려 있을 수 있다**(user 한 벌 + 남의 프로젝트 한 벌).
      // 그냥 덮어쓰면 CLI 가 준 순서에 따라 멀쩡한 것이 남의 자리 것에 밀려 사라진다 —
      // 이 세션에 실제로 오는 쪽을 남긴다.
      const prev = byName.get(p.name);
      if (!prev || skillStatusRank(cand) > skillStatusRank(prev)) byName.set(p.name, cand);
    }
    for (const m of inv.market) {
      if (byName.has(m.name)) continue;
      byName.set(m.name, { id: m.id, installed: false, enabled: false });
    }
    return byName;
  }

  /**
   * GET /api/available-skills — 프로젝트 + 설치 플러그인 스킬 목록.
   * §5.5 #17-2/#17-4 — `?agent=<id>`(권위) 또는 `?project=<name>` 이면 그 프로젝트의 `.claude/skills/` + `.claude/commands/` 를 프로젝트 스킬로, 미지정이면 전 프로젝트 병합.
   * plugin 스킬은 `~/.claude/plugins` 전역이라 project 와 무관하다.
   */
  mountSkillSharingRoutes(app, {
    service: new SkillSharingService(),
    rootForAgent: (agentId) => graphManager.getProjectPathForAgent(agentId),
    configForAgent: (agentId) => graphManager.getAgentConfig(agentId),
    changed: () => codexInventoryService.invalidate(),
  });

  app.get('/api/available-skills', async (req, res) => {
    try {
      const skills: SkillInfo[] = [];
      const seen = new Set<string>();

      // 1) 프로젝트 스킬 — 스캔할 경로: agent(권위) → project(표시명/path 해소) → 미지정 시 전 프로젝트.
      //    표시명은 활성 프로젝트 오염·이름 충돌·미해소로 어긋날 수 있어, agentId 가 있으면 그 에이전트의 소속 인스턴스에서 path 를 직접 얻는다.
      const agentParam = typeof req.query.agent === 'string' ? req.query.agent : '';
      const projectParam = typeof req.query.project === 'string' ? req.query.project : '';
      const scoped = agentParam || projectParam;
      let scopedPath: string | null = null;
      if (agentParam) scopedPath = graphManager.getProjectPathForAgent(agentParam);
      if (!scopedPath && projectParam) {
        scopedPath = graphManager.resolveProjectRef(projectParam)?.path ?? null;
      }
      const projectDirs: string[] = scoped
        ? (scopedPath ? [scopedPath] : []) // 지정했으나 미해소 → 빈 목록(전역 병합으로 새지 않게)
        : Object.values(graphManager.getSnapshot().projects).map((info) => info.path);
      for (const projectPath of projectDirs) {
        // skill 폴더(.claude/skills) 를 먼저 — 같은 이름이면 skill 이 command 를 이긴다(Claude Code 규칙).
        const projectSkillsDir = path.join(projectPath, '.claude', 'skills');
        for (const s of scanSkillsDir(projectSkillsDir, 'project')) {
          if (!seen.has(s.name)) { seen.add(s.name); skills.push(s); }
        }
        // 슬래시 커맨드(.claude/commands) — Claude Code 가 프로젝트 스킬처럼 노출하는 곳. (P_MPS_DEV 의 26개 등)
        const projectCommandsDir = path.join(projectPath, '.claude', 'commands');
        for (const s of scanCommandsDir(projectCommandsDir, 'project')) {
          if (!seen.has(s.name)) { seen.add(s.name); skills.push(s); }
        }
      }
      const projectSkillCount = skills.length;

      // 1.5) 글로벌(개인) 스킬 — 홈 `~/.claude/skills/` + `~/.claude/commands/`. 모든 프로젝트 공통.
      //   §5.5 #17-5 — claude CLI 가 헤드리스/인터랙티브 양쪽에서 읽는 개인 스킬 경로. 프로젝트가
      //   같은 이름을 먼저 차지하면 그게 이긴다(Claude Code: project > personal). seen 공유로 보장.
      const homeClaudeDir = path.join(os.homedir(), '.claude');
      for (const s of scanSkillsDir(path.join(homeClaudeDir, 'skills'), 'global')) {
        if (!seen.has(s.name)) { seen.add(s.name); skills.push(s); }
      }
      for (const s of scanCommandsDir(path.join(homeClaudeDir, 'commands'), 'global')) {
        if (!seen.has(s.name)) { seen.add(s.name); skills.push(s); }
      }
      logger.info(`[skills] agent="${agentParam}" project="${projectParam}" → path=${scopedPath ?? 'null'} dirs=${projectDirs.length} projectSkills=${projectSkillCount} globalSkills=${skills.length - projectSkillCount}`);

      // 2) 설치된 플러그인 스킬: `~/.claude/plugins/marketplaces/` 아래 각 마켓.
      // 카탈로그는 이 폴더에서 읽는다(스킬 본문이 있는 유일한 자리, 파일 읽기라 싸다). 항목마다 #17-33 ⑦ 판정(`pluginSkillStatus`)으로 깔렸는지·켜졌는지를 싣는다 — 없으면 안 깔린 스킬의 `/이름` 이 CLI 에서 평문으로 흘러간다.
      const pluginsBase = path.join(os.homedir(), '.claude', 'plugins', 'marketplaces');
      const pluginStatus = await pluginSkillStatus(scopedPath);
      /** 카탈로그 한 줄에 이 세션에서의 상태를 새긴다. CLI 에 못 물었으면 아무 표식도 안 단다. */
      const markPluginSkill = (s: SkillInfo, pluginName: string): SkillInfo => {
        if (!pluginStatus) return s;
        const st = pluginStatus.get(pluginName);
        // 마켓에도 설치본에도 없는 폴더(사용자가 손으로 넣은 것 등)는 판정 대상이 아니다.
        if (!st) return s;
        return {
          ...s,
          pluginId: st.id,
          installed: st.installed,
          enabled: st.enabled,
          ...(st.placement ? { placement: st.placement } : {}),
        };
      };
      try {
        if (fs.existsSync(pluginsBase)) {
          // 마켓플레이스 → 플러그인 → skills/ 탐색
          for (const marketplace of fs.readdirSync(pluginsBase, { withFileTypes: true })) {
            if (!marketplace.isDirectory()) continue;
            const mpDir = path.join(pluginsBase, marketplace.name);
            // 최상위 skills/ 폴더 (가장 대표적)
            const topSkills = path.join(mpDir, 'skills');
            const pluginLabel = marketplace.name.replace(/-marketplace$/, '');
            for (const s of scanSkillsDir(topSkills, 'plugin', pluginLabel)) {
              if (!seen.has(s.name)) { seen.add(s.name); skills.push(markPluginSkill(s, pluginLabel)); }
            }
            // plugins/ 하위 (claude-plugins-official 등)
            const pluginsSubDir = path.join(mpDir, 'plugins');
            try {
              if (fs.existsSync(pluginsSubDir)) {
                for (const plugin of fs.readdirSync(pluginsSubDir, { withFileTypes: true })) {
                  if (!plugin.isDirectory()) continue;
                  const pSkills = path.join(pluginsSubDir, plugin.name, 'skills');
                  for (const s of scanSkillsDir(pSkills, 'plugin', plugin.name)) {
                    if (!seen.has(s.name)) { seen.add(s.name); skills.push(markPluginSkill(s, plugin.name)); }
                  }
                }
              }
            } catch { /* ignore */ }
          }
        }
      } catch { /* ignore */ }

      /*
       * §5.5 #17-2 (보강) — 이 프로젝트에서 슬래시가 꺼져 있는가.
       * 꺼져 있으면 스폰마다 `--disable-slash-commands` 가 붙어 `skills`·`builtins` 가 전부 거절된다(내장 명령도 — 실측 2.1.263).
       * 판정은 주입원 표를 그리는 그 함수 그대로다(두 벌이면 화면과 실제가 갈린다). 목록은 거르지 않고 안 된다는 사실만 더한다.
       */
      const slashProjectKey = agentParam
        ? graphManager.getAgentProjectName(agentParam)
        : (projectParam || null);
      const slashCommandsEnabled = isContextSourceOn(
        graphManager.getContextOverrides(),
        { projectKey: slashProjectKey, agentId: agentParam || null, subAgentId: null },
        CONTEXT_SOURCE_IDS.slashCommands,
        true,
      );

      // §5.5 #17-2 — CLI 내장 슬래시 명령은 별도 배열로. skills 에 섞지 않아 Skills 사이드바(#17-4)는 그대로, `/` 자동완성 드롭다운에만 함께 보인다.
      res.json({
        ok: true,
        skills,
        builtins: BUILTIN_SLASH_COMMANDS,
        order: appStateGetSkillOrder(),
        favorites: appStateGetSkillFavorites(),
        slashCommandsEnabled,
      });
    } catch (err) {
      logger.error('GET /api/available-skills failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** §5.5 #17-4 — 등록된 프로젝트들의 .claude/skills/ 에서 frontmatter name 이 일치하는 스킬 폴더 절대경로 탐색. */
  function findProjectSkillDir(skillName: string): string | null {
    for (const info of Object.values(graphManager.getSnapshot().projects)) {
      const skillsDir = path.join(info.path, '.claude', 'skills');
      try {
        if (!fs.existsSync(skillsDir)) continue;
        for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const dir = path.join(skillsDir, entry.name);
          const parsed = parseSkillMd(path.join(dir, 'SKILL.md'));
          if (parsed && parsed.name === skillName) return dir;
        }
      } catch { /* next project */ }
    }
    return null;
  }

  /** DELETE /api/skill — 프로젝트 스킬을 디스크에서 제거 (source==='project' 만).
   *  frontmatter name 으로 폴더를 찾아 해당 스킬 디렉토리 전체를 삭제하고 고정 순서에서도 제거. */
  app.delete('/api/skill', (req, res) => {
    try {
      const { name, source } = req.body as { name?: string; source?: string };
      if (typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'name required' });
        return;
      }
      if (source !== 'project') {
        // 플러그인 스킬은 전역 설치본이라 디스크 삭제 대상에서 제외 (프로젝트 스킬만 제거).
        res.status(400).json({ error: 'only project skills can be deleted' });
        return;
      }
      const dir = findProjectSkillDir(name.trim());
      if (!dir) {
        res.status(404).json({ error: 'skill not found' });
        return;
      }
      fs.rmSync(dir, { recursive: true, force: true });
      appStateRemoveSkillFromOrder(name.trim());
      logger.info(`Skill deleted from disk: ${dir} ("${name.trim()}")`);
      res.json({ ok: true });
    } catch (err) {
      logger.error('DELETE /api/skill failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // §5.5 #17-4 — 스킬을 다른 프로젝트로 복사.
  // 목록을 만든 스캐너(scanSkillsDir / scanCommandsDir)와 같은 규칙으로 원본을 되찾는다 — 화면의 항목은 전부 복사할 수 있어야 한다.
  // 단위: 스킬은 폴더 통째(보조 파일·하위 폴더 포함), 슬래시 커맨드는 `.md` 파일 1개.

  /** 대상 목록에서 "전역(모든 프로젝트)" 을 가리키는 예약 ref — 클라와 공유하는 약속 값. */
  const SKILL_COPY_GLOBAL_TARGET = 'global';

  /** 복사 원본. `rel` 은 `.claude`(플러그인은 그 플러그인 폴더) 기준 상대 위치 — 대상에도 같은 자리에 놓는다. */
  interface SkillAsset {
    kind: 'skill-dir' | 'command-file';
    src: string;
    rel: string;
  }

  /** 대상 하나의 복사 결과. `same` = 원본과 같은 자리라 건드리지 않음, `exists` = 승인 없이는 덮지 않음. */
  interface SkillCopyResult {
    target: string;
    status: 'copied' | 'overwritten' | 'exists' | 'same' | 'error';
    error?: string;
  }

  /** `<root>/skills/<폴더>/SKILL.md` frontmatter name 일치 → 폴더. 없으면 `<root>/commands/<a>/<b>.md`. */
  function findSkillAssetIn(root: string, name: string): SkillAsset | null {
    try {
      const skillsDir = path.join(root, 'skills');
      for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(skillsDir, entry.name);
        const parsed = parseSkillMd(path.join(dir, 'SKILL.md'));
        if (parsed && parsed.name === name) {
          return { kind: 'skill-dir', src: dir, rel: path.join('skills', entry.name) };
        }
      }
    } catch { /* skills 폴더 없음 */ }
    // 커맨드 이름의 `:` 는 하위 폴더 구분(scanCommandsDir 규약의 역). 경로 탈출 토큰은 거부.
    const segs = name.split(':');
    const safe = segs.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..' && !seg.includes('/') && !seg.includes('\\'));
    if (safe) {
      const rel = `${path.join('commands', ...segs)}.md`;
      const file = path.join(root, rel);
      try {
        if (fs.statSync(file).isFile()) return { kind: 'command-file', src: file, rel };
      } catch { /* 그 이름의 커맨드 없음 */ }
    }
    return null;
  }

  /** 플러그인 원본 — 마켓플레이스·플러그인 폴더가 `.claude` 와 같은 `skills/` 구조를 쓴다. */
  function findPluginSkillAsset(name: string): SkillAsset | null {
    const base = path.join(os.homedir(), '.claude', 'plugins', 'marketplaces');
    const roots: string[] = [];
    try {
      for (const marketplace of fs.readdirSync(base, { withFileTypes: true })) {
        if (!marketplace.isDirectory()) continue;
        const mpDir = path.join(base, marketplace.name);
        roots.push(mpDir);
        try {
          for (const plugin of fs.readdirSync(path.join(mpDir, 'plugins'), { withFileTypes: true })) {
            if (plugin.isDirectory()) roots.push(path.join(mpDir, 'plugins', plugin.name));
          }
        } catch { /* plugins 하위 없음 */ }
      }
    } catch { /* 설치된 마켓플레이스 없음 */ }
    for (const root of roots) {
      const found = findSkillAssetIn(root, name);
      if (found) return found;
    }
    return null;
  }

  /** 출처별 원본 해소. project 는 fromPath(에이전트 권위) 우선, 미지정이면 등록된 전 프로젝트 탐색. */
  function resolveSkillAsset(name: string, source: SkillInfo['source'], fromPath: string | null): SkillAsset | null {
    if (source === 'plugin') return findPluginSkillAsset(name);
    if (source === 'global') return findSkillAssetIn(path.join(os.homedir(), '.claude'), name);
    const roots = fromPath
      ? [fromPath]
      : Object.values(graphManager.getSnapshot().projects).map((info) => info.path);
    for (const root of roots) {
      const found = findSkillAssetIn(path.join(root, '.claude'), name);
      if (found) return found;
    }
    return null;
  }

  /** 대상 ref → 놓을 `.claude` 폴더. `'global'` 은 홈, 그 외는 프로젝트 path 해소(표시명·path 둘 다 허용). */
  function resolveSkillTargetDir(target: string): string | null {
    if (target === SKILL_COPY_GLOBAL_TARGET) return path.join(os.homedir(), '.claude');
    const projectPath = graphManager.resolveProjectRef(target)?.path;
    return projectPath ? path.join(projectPath, '.claude') : null;
  }

  /** 원본과 대상이 같은 자리인가 (Windows 는 대소문자 무시). */
  function isSameSkillPath(a: string, b: string): boolean {
    // 대소문자를 실제로 무시하는 FS(win32/darwin)에서만 접는다 — mac 도 기본 APFS 는 무시한다.
    return samePath(path.resolve(a), path.resolve(b));
  }

  /**
   * POST /api/skill/copy — 스킬(폴더) 또는 슬래시 커맨드(.md)를 다른 프로젝트·전역으로 복사.
   * 이미 있는 대상은 `exists` 로 되돌려 **덮어쓰지 않는다** — 클라가 [덮어쓰기] 승인 후 `overwrite:true` 로 재전송.
   */
  app.post('/api/skill/copy', (req, res) => {
    try {
      const { name, source, agentId, fromProject, targets, overwrite } = req.body as {
        name?: unknown;
        source?: unknown;
        agentId?: unknown;
        fromProject?: unknown;
        targets?: unknown;
        overwrite?: unknown;
      };
      const skillName = typeof name === 'string' ? name.trim() : '';
      if (!skillName) {
        res.status(400).json({ error: 'name required' });
        return;
      }
      if (source !== 'project' && source !== 'global' && source !== 'plugin') {
        res.status(400).json({ error: 'source must be project|global|plugin' });
        return;
      }
      if (!Array.isArray(targets) || targets.length === 0 || targets.some((x) => typeof x !== 'string' || !x)) {
        res.status(400).json({ error: 'targets must be non-empty string[]' });
        return;
      }

      // 원본 프로젝트: agentId 가 권위(클라 표시명에 의존 ❌ — available-skills 조회와 같은 규약).
      let fromPath: string | null = null;
      if (typeof agentId === 'string' && agentId) fromPath = graphManager.getProjectPathForAgent(agentId);
      if (!fromPath && typeof fromProject === 'string' && fromProject) {
        fromPath = graphManager.resolveProjectRef(fromProject)?.path ?? null;
      }
      const asset = resolveSkillAsset(skillName, source, fromPath);
      if (!asset) {
        res.status(404).json({ error: 'skill not found' });
        return;
      }

      const results: SkillCopyResult[] = (targets as string[]).map((target) => {
        const claudeDir = resolveSkillTargetDir(target);
        if (!claudeDir) return { target, status: 'error', error: 'unknown target' };
        const dest = path.join(claudeDir, asset.rel);
        if (isSameSkillPath(dest, asset.src)) return { target, status: 'same' };
        const exists = fs.existsSync(dest);
        if (exists && overwrite !== true) return { target, status: 'exists' };
        try {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          if (exists) fs.rmSync(dest, { recursive: true, force: true });
          if (asset.kind === 'skill-dir') fs.cpSync(asset.src, dest, { recursive: true });
          else fs.copyFileSync(asset.src, dest);
          return { target, status: exists ? 'overwritten' : 'copied' };
        } catch (err) {
          return { target, status: 'error', error: err instanceof Error ? err.message : String(err) };
        }
      });

      const written = results.filter((r) => r.status === 'copied' || r.status === 'overwritten').length;
      logger.info(`[skills] copy "${skillName}" (${source}/${asset.kind}) → ${written}/${results.length} targets`);
      res.json({ ok: true, results });
    } catch (err) {
      logger.error('POST /api/skill/copy failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PUT /api/skill-order — SkillsView 고정 순서 저장 (type 별 전체 가시 순서 치환). */
  app.put('/api/skill-order', (req, res) => {
    try {
      const { type, order } = req.body as { type?: string; order?: unknown };
      if (type !== 'project' && type !== 'global' && type !== 'plugin') {
        res.status(400).json({ error: 'type must be project|global|plugin' });
        return;
      }
      if (!Array.isArray(order) || order.some((x) => typeof x !== 'string')) {
        res.status(400).json({ error: 'order must be string[]' });
        return;
      }
      appStateSetSkillOrder(type, order as string[]);
      res.json({ ok: true, order: appStateGetSkillOrder() });
    } catch (err) {
      logger.error('PUT /api/skill-order failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** §5.5 #17-4 — PUT /api/skill-favorites — SkillsView 즐겨찾기 목록 전체 치환(별 누른 순서대로). */
  app.put('/api/skill-favorites', (req, res) => {
    try {
      const { favorites } = req.body as { favorites?: unknown };
      if (!Array.isArray(favorites) || favorites.some((x) => typeof x !== 'string')) {
        res.status(400).json({ error: 'favorites must be string[]' });
        return;
      }
      appStateSetSkillFavorites(favorites as string[]);
      res.json({ ok: true, favorites: appStateGetSkillFavorites() });
    } catch (err) {
      logger.error('PUT /api/skill-favorites failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return { invalidatePluginStateCache };
}
