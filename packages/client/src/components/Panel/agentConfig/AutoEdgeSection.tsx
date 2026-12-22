/** 이 에이전트에서 나가는 작업 엣지 목록(§5.4). */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useGraphStore } from '../../../stores/graphStore.js';

/** 이 agent 가 source 인 outbound(primary) 엣지 + 타겟 메타. `inactive` = 타겟 tools==[] → 프롬프트 비주입. */
function useOutboundEdgesForAgent(agentId: string): Array<{
  edgeId: string;
  command: string;
  returnFormat: string;
  hasArtifact: boolean;
  targetLabel: string;
  targetModel: string;
  targetTools: string[];
  inactive: boolean;
}> {
  const taskEdges = useGraphStore((s) => s.taskEdges);
  const agents = useGraphStore((s) => s.agents);
  const agentConfigs = useGraphStore((s) => s.agentConfigs);

  return useMemo(() => {
    const all = Object.values(taskEdges);
    const primaryOutbound = all.filter(
      (e) => e.sourceAgentId === agentId && (e.bundleRole ?? 'primary') === 'primary',
    );
    return primaryOutbound.map((edge) => {
      const target = agents.find((a) => a.id === edge.targetAgentId);
      const cfg = agentConfigs[edge.targetAgentId];
      const artifact = edge.bundleId
        ? all.find((e) => e.bundleId === edge.bundleId && e.bundleRole === 'auto-artifact')
        : undefined;
      const inactive = cfg !== undefined && cfg.tools.length === 0;
      return {
        edgeId: edge.id,
        command: edge.command,
        returnFormat: edge.returnFormat ?? 'summary',
        hasArtifact: Boolean(artifact),
        targetLabel: target?.label ?? edge.targetAgentId,
        targetModel: cfg?.model ?? 'unknown',
        targetTools: cfg?.tools ?? [],
        inactive,
      };
    });
  }, [taskEdges, agents, agentConfigs, agentId]);
}

export function AutoEdgeSection({
  agentId,
  compact,
}: { agentId: string; compact?: boolean }): React.JSX.Element | null {
  const { t } = useTranslation();
  const edges = useOutboundEdgesForAgent(agentId);
  if (edges.length === 0) {
    return compact ? null : (
      <div className="rounded border border-gray-800 bg-gray-950/40 px-2.5 py-2 text-[12px] text-gray-600">
        {t('panel.agentConfig.autoEdge.empty')}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded border border-indigo-800/50 bg-indigo-950/20 px-2.5 py-2">
      <div className="flex items-center gap-1.5">
        <span className="flex items-center gap-1 text-[12px] uppercase tracking-wider text-indigo-300">
          <svg viewBox="0 0 24 24" className="h-3 w-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
          {t('panel.agentConfig.autoEdge.title')}
        </span>
        <span className="text-[12px] text-indigo-500/70">{edges.length}</span>
      </div>
      <div className="flex flex-col gap-1">
        {edges.map((e) => {
          const rowCls = e.inactive
            ? 'rounded bg-gray-800/50 px-2 py-1 text-[12px] text-gray-500 opacity-70'
            : 'rounded bg-indigo-950/30 px-2 py-1 text-[12px] text-indigo-100';
          const labelCls = e.inactive
            ? 'font-semibold text-gray-400 line-through decoration-gray-500/60'
            : 'font-semibold text-indigo-200';
          const metaCls = e.inactive ? 'text-[12px] text-gray-500' : 'text-[12px] text-indigo-400/80';
          const usageCls = e.inactive ? 'mt-0.5 text-gray-500' : 'mt-0.5 text-indigo-100/90';
          const usagePh = e.inactive ? 'text-gray-600' : 'text-indigo-300/50';
          return (
            <div key={e.edgeId} className={rowCls}>
              <div className="flex items-center gap-1.5">
                <span className={labelCls}>→ {e.targetLabel}</span>
                <span className={metaCls}>
                  {e.targetModel}
                  {e.inactive
                    ? ` · ${t('panel.agentConfig.autoEdge.toolsNone')}`
                    : (e.targetTools.length > 0 ? ` · ${e.targetTools.join(', ')}` : '')}
                </span>
              </div>
              {!compact && (
                <>
                  <div className={usageCls}>{t('panel.agentConfig.autoEdge.usage')} {e.command || <span className={usagePh}>{t('panel.agentConfig.autoEdge.unspecified')}</span>}</div>
                  <div className={metaCls + ' mt-0.5'}>
                    {t('bubbleMap.taskEdgePopup.returnFormat')}: {t(`bubbleMap.taskEdgePopup.${e.returnFormat}`)} · {e.hasArtifact ? t('panel.agentConfig.autoEdge.sync') : t('panel.agentConfig.autoEdge.async')}
                  </div>
                  {e.inactive && (
                    <div className="mt-0.5 flex items-start gap-1 text-[12px] text-amber-400/80">
                      <svg viewBox="0 0 24 24" className="mt-px h-3 w-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
                      <span>{t('panel.agentConfig.autoEdge.inactiveWarn')}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
      {!compact && (
        <div className="mt-1 text-[12px] text-indigo-500/70">
          {t('panel.agentConfig.autoEdge.footnote')}
        </div>
      )}
    </div>
  );
}
