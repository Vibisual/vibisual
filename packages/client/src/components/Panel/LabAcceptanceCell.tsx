import type { LabResult } from '@vibisual/shared';
import { useTranslation } from 'react-i18next';
import { RecordedCheck } from '../IDE/ReviewEvidenceSection.js';

const verdicts = {
  passed: { label: 'canvas.lab.acceptance.passed', color: 'text-emerald-300' },
  failed: { label: 'canvas.lab.acceptance.failed', color: 'text-rose-300' },
  unverified: { label: 'ide.review.evidence.unverified', color: 'text-gray-400' },
};

export function LabAcceptanceCell({ result }: { result: LabResult | undefined }): React.JSX.Element {
  const { t } = useTranslation();
  if (!result || result.status === 'pending' || result.status === 'running') return <span>—</span>;
  const evidence = result.acceptance;
  if (!evidence) return <span className="text-gray-400">{t('ide.review.evidence.noRecords')}</span>;
  const verdict = verdicts[evidence.status];
  return (
    <details className="min-w-24">
      <summary className={`cursor-pointer text-[12px] font-semibold ${verdict.color}`}>{t(verdict.label)}</summary>
      <div className="mt-2 min-w-48 space-y-2 text-[12px]">
        <div>
          <h4 className="font-semibold">{t('canvas.spec.criteria')}</h4>
          {evidence.criteria.length > 0 ? (
            <ul>
              {evidence.criteria.map((command) => (
                <li key={command} className="break-all">
                  <code>{command}</code>
                  {evidence.missingCriteria?.includes(command) && <span className="ml-1 text-gray-400">{t('ide.review.evidence.noRecords')}</span>}
                </li>
              ))}
            </ul>
          ) : <p className="text-gray-400">{t('canvas.lab.noCriteria')}</p>}
        </div>
        <div>
          <h4 className="font-semibold">{t('ide.review.evidence.recordedChecks')}</h4>
          {evidence.checks.length > 0 ? (
            <ul className="divide-y divide-gray-700/40">
              {evidence.checks.map((check) => <RecordedCheck key={`${check.source}-${check.recordId}`} check={check} />)}
            </ul>
          ) : <p className="text-gray-400">{t('ide.review.evidence.noRecords')}</p>}
        </div>
      </div>
    </details>
  );
}
