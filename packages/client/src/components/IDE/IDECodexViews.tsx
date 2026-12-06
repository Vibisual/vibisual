/**
 * IDECodexViews.tsx — §5.25 (M) 코덱스 버블 사이드바의 MCP·훅·플러그인·스킬. 코덱스에는 다섯이 다 있어 §5.19 (G)(프로바이더 버블엔 안 띄움)를 적용하지 않는다 — 있는 것을 감추지 않는다.
 * ① 클로드 목록을 빌리지 않는다(코덱스 실물 `codex mcp`·`codex plugin`·`~/.codex/skills`·`~/.codex/hooks.json`·`AGENTS.md`)
 * ② 설치·켜고 끄기는 코덱스 소유(우리 훅 스위치는 옵션창에만) ③ `null`(못 읽음)과 빈 배열(없음)을 다르게 그린다.
 */
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { CodexSkillsInventory } from '@vibisual/shared';

import { useGraphStore } from '../../stores/graphStore.js';
import { ScrollFade } from '../ScrollFade.js';
import { useCodexInventory } from './useCodexInventory.js';

// §5.25 (M-1) · §5.5 #17-4 — 스킬 칸은 Claude 칸과 같은 부품을 쓰려고 제 파일로 나갔다(사이드바 표가 여기서 가져간다).
export { IDECodexSkillsView } from './IDECodexSkillsView.js';

/** 켜짐/꺼짐 점 — MCP 서버·플러그인이 공유한다. */
const DOT_ON = 'bg-emerald-400';
const DOT_OFF = 'bg-gray-600';

/** MCP·플러그인·훅 칸이 공유하는 껍데기 — 제목 · [다시 읽기] · 스크롤 · 빈/미독 안내(스킬 칸은 `IDESkillsPane`). */
function CodexPane({
  titleKey, count, inventory, agentId, emptyKey, children, error,
}: {
  titleKey: string;
  count: number | null;
  inventory: CodexSkillsInventory | null;
  agentId: string | null;
  emptyKey: string;
  children: React.ReactNode;
  /** 이 갈래를 못 읽은 사유(`inventory.errors.*`). 있으면 빈 목록 안내 대신 이것을 적는다. */
  error?: string | undefined;
}): React.JSX.Element {
  const { t } = useTranslation();
  const refresh = useGraphStore((s) => s.refreshCodexInventory);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-gray-800 px-2 py-1.5">
        <span className="truncate text-[12px] font-semibold text-gray-300">
          {t(titleKey)}
          {count !== null && count > 0 && <span className="ml-1 font-normal text-gray-500">{count}</span>}
        </span>
        <button
          type="button"
          onClick={() => { void refresh(agentId ?? undefined); }}
          className="app-nodrag flex-shrink-0 rounded px-1.5 py-0.5 text-[12px] text-gray-400 transition-colors hover:bg-gray-700 hover:text-gray-100"
          title={t('ide.codex.reload')}
        >
          {t('ide.codex.reload')}
        </button>
      </div>
      {/* `fill` 이 있어야 래퍼가 flex 컨테이너로 서서 안쪽 스크롤 칸이 남은 높이를 받는다 —
          없으면 `scroll-fade relative` 로 서고 내용이 길어질 때 스크롤이 아니라 잘린다(§5.10 (N) (g)). */}
      <ScrollFade fill className="min-h-0 flex-1">
        {inventory === null ? (
          /* 아직 못 읽었다 — 비어 있다와 다른 말이다. */
          <p className="px-2 py-3 text-[12px] text-gray-500">{t('ide.codex.loading')}</p>
        ) : (
          <>
            {/* 사유 줄은 빈 목록 판정보다 먼저 — 서버는 못 읽은 갈래를 "빈 목록 + 사유"로 보낸다(안에 두면 "없습니다"에 가린다). */}
            <CodexReadError reason={error} />
            {count === 0
              ? (error ? null : <p className="px-2 py-3 text-[12px] text-gray-500">{t(emptyKey)}</p>)
              : children}
          </>
        )}
      </ScrollFade>
    </div>
  );
}

/** 한 갈래를 못 읽었을 때 그 칸 머리에 서는 줄. 사유는 서버가 준 그대로 적는다. */
function CodexReadError({ reason }: { reason: string | undefined }): React.JSX.Element | null {
  const { t } = useTranslation();
  if (!reason) return null;
  return (
    <p className="border-b border-amber-500/20 bg-amber-500/10 px-2 py-1.5 text-[12px] text-amber-300">
      {t('ide.codex.readFailed', { reason })}
    </p>
  );
}

/** MCP — `codex mcp list --json`. 켜고 끄기 ❌ — 그쪽 `config.toml` 은 고치지 않는다(§5.25 안전선). */
export const IDECodexMcpView = memo(function IDECodexMcpView(): React.JSX.Element {
  const { t } = useTranslation();
  const { inventory, agentId } = useCodexInventory();
  const servers = inventory?.mcpServers ?? [];
  return (
    <CodexPane
      titleKey="ide.codex.mcp.title" count={inventory ? servers.length : null}
      inventory={inventory} agentId={agentId} emptyKey="ide.codex.mcp.empty" error={inventory?.errors?.mcp}
    >
      <ul>
        {servers.map((s) => (
          <li key={s.name} className="border-b border-gray-800/60 px-2 py-1.5">
            <div className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${s.enabled ? DOT_ON : DOT_OFF}`} />
              <span className="truncate text-[12px] font-medium text-gray-200">{s.name}</span>
              <span className="ml-auto flex-shrink-0 rounded bg-gray-700/50 px-1 text-[12px] text-gray-400">
                {s.transport}
              </span>
            </div>
            {s.target && (
              <p className="mt-0.5 truncate text-[12px] text-gray-500" title={s.target}>{s.target}</p>
            )}
            {/* 꺼진 사유는 코덱스가 준 그대로 — 우리가 해석해 다시 쓰지 않는다. */}
            {!s.enabled && s.disabledReason && (
              <p className="mt-0.5 text-[12px] text-amber-400/80">{s.disabledReason}</p>
            )}
          </li>
        ))}
      </ul>
      <p className="px-2 py-2 text-[12px] text-gray-600">{t('ide.codex.mcp.readOnly')}</p>
    </CodexPane>
  );
});

/** 플러그인 — `codex plugin list --json`. 깔린 것이 앞, 장터에만 있는 것이 뒤. */
export const IDECodexPluginsView = memo(function IDECodexPluginsView(): React.JSX.Element {
  const { t } = useTranslation();
  const { inventory, agentId } = useCodexInventory();
  const plugins = inventory?.plugins ?? [];
  const installedCount = useMemo(() => plugins.filter((p) => p.installed).length, [plugins]);
  return (
    <CodexPane
      titleKey="ide.codex.plugins.title" count={inventory ? plugins.length : null}
      inventory={inventory} agentId={agentId} emptyKey="ide.codex.plugins.empty" error={inventory?.errors?.plugins}
    >
      <p className="px-2 py-1 text-[12px] text-gray-500">
        {t('ide.codex.plugins.installedCount', { count: installedCount })}
      </p>
      <ul>
        {plugins.map((p) => (
          <li key={`${p.marketplace ?? ''}/${p.name}`} className="border-b border-gray-800/60 px-2 py-1.5">
            <div className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${p.installed && p.enabled ? DOT_ON : DOT_OFF}`} />
              <span className={`truncate text-[12px] ${p.installed ? 'font-medium text-gray-200' : 'text-gray-500'}`}>
                {p.name}
              </span>
              {p.version && <span className="ml-auto flex-shrink-0 text-[12px] text-gray-600">{p.version}</span>}
            </div>
            <p className="mt-0.5 text-[12px] text-gray-500">
              {/* 깔림·켜짐은 다른 사실이다 — "깔렸지만 꺼둠"이 실제로 있다. */}
              {p.installed
                ? (p.enabled ? t('ide.codex.plugins.enabled') : t('ide.codex.plugins.disabled'))
                : t('ide.codex.plugins.notInstalled')}
              {p.marketplace && <span className="text-gray-600"> · {p.marketplace}</span>}
            </p>
          </li>
        ))}
      </ul>
    </CodexPane>
  );
});

/** 훅 — `~/.codex/hooks.json`. **남의 훅도 그대로 보여 준다**(우리 것만 그리면 사라진 줄 안다). */
export const IDECodexHooksView = memo(function IDECodexHooksView(): React.JSX.Element {
  const { t } = useTranslation();
  const { inventory, agentId } = useCodexInventory();
  const hooks = inventory?.hooks ?? [];
  return (
    <CodexPane
      titleKey="ide.codex.hooks.title" count={inventory ? hooks.length : null}
      inventory={inventory} agentId={agentId} emptyKey="ide.codex.hooks.empty"
    >
      <ul>
        {hooks.map((h, i) => (
          <li key={`${h.event}-${String(i)}`} className="border-b border-gray-800/60 px-2 py-1.5">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[12px] font-medium text-gray-200">{h.event}</span>
              {h.ours && (
                <span className="ml-auto flex-shrink-0 rounded bg-sky-500/15 px-1 text-[12px] text-sky-300">
                  {t('ide.codex.hooks.ours')}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[12px] text-gray-500" title={h.command}>{h.command}</p>
          </li>
        ))}
      </ul>
      {/* 옵션창 이름을 여기 박아 두면 로케일마다 어긋난다 — 화면에 실제로 뜨는 라벨을 그대로 받아 적는다. */}
      <p className="px-2 py-2 text-[12px] text-gray-600">
        {t('ide.codex.hooks.switchHint', {
          options: t('panel.options.title', { defaultValue: 'Options' }),
          engines: t('panel.options.engines.title', { defaultValue: 'Engines' }),
        })}
      </p>
    </CodexPane>
  );
});
