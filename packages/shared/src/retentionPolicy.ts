/** 보존 상한과 세션 생존 판정(§3.2.3 · §2.4). */
import type { BackgroundTaskProbeSettings, SessionLivenessProbeSettings } from './types.js';

// ─── 보존 정책 (§3.2.3) ───
// 캡이 값 길이에만 있고 키 개수엔 없었다(실측 2026-08-13: 경로 키 597개, `fileEdits` 5.77MB) — 아래가 빠진 축(A 시간·D 병합창·E 키 개수).
// ⚠ 0 = 그 축 끔(무제한). 여기 값은 `DEFAULT_RETENTION_SETTINGS` 기본값일 뿐, 판정은 늘 사용자 설정값으로.

/**
 * 파일 편집 이력 보존 기간(일). 이보다 오래된 `FileEdit` 은 버린다.
 * 30 = Claude Code `cleanupPeriodDays` 기본값과 같은 값(업계 관행 정렬).
 */
export const FILE_EDIT_RETENTION_DAYS = 30;

/** 편집 이력을 든 파일 경로 키 수 상한(LRU — 마지막 편집이 오래된 경로부터). 파일당 항목 수 상한의 짝. */
export const MAX_FILE_EDIT_PATHS = 300;

/** 같은 파일 연속 편집을 마지막 항목에 합치는 창(ms) — 없으면 연달아 고치는 에이전트가 `MAX_FILE_EDITS`(20)를 한 턴에 채운다. */
export const FILE_EDIT_MERGE_WINDOW_MS = 10_000;

/** 세션당 완료 명령(사용자 말풍선) 상한. ⚠ 자르는 것이 다시 만들 수 없는 타이핑 원문이라 넉넉히 — 200 은 실측(2026-08-19) 232건 세션에서 모자랐다. */
export const COMPLETED_COMMAND_MAX_PER_SESSION = 1000;

/**
 * `sub-streams/<agentId>/<subId>.jsonl` 보존 기간(일). 부팅 시 1회 정리.
 * ⚠ **살아있는 서브에이전트의 파일은 나이와 무관하게 보존**한다(§3.2.3 — 화면에 떠 있는 대화를 지우지 않는다).
 */
export const SUB_STREAM_RETENTION_DAYS = 30;

/**
 * §3.2.3 — 스트림 컴팩션 때 앞부분을 옮겨 두는 보관 파일 꼬리(IDE 가 위쪽을 거슬러 읽는다). 파일명으로 접힌 세션 id 엔 점이 없어 겹치지 않는다.
 * 보존 정리는 주인 세션의 일부로 본다.
 */
export const SUB_STREAM_ARCHIVE_SUFFIX = '.archive.jsonl';

/** 첨부 보존 기간(일, 부팅 1회). ⚠ 고아(참조 0)에만 — 체크포인트 노드·완료 명령이 가리키면 나이와 무관하게 남긴다(mtime 만 보면 참조 중인 파일이 지워진다). */
export const ATTACHMENT_RETENTION_DAYS = 30;

/** 휴지통 보존(일, 0 = 영구). 만료가 없으면 정리해도 용량이 그대로, 유예가 없으면 못 되돌린다 — 14일. */
export const TRASH_RETENTION_DAYS = 14;

/** 프로젝트당 원장 상한(§3.2.3 B축, 밀린 몫은 `retired` 로 접힌다) — `auditEntryMaxPerProject` 기본값(0 = 무제한). 200 이어도 전선 몫 `AUDIT_SNAPSHOT_ENTRIES`(120)를 덮는다. */
export const AUDIT_ENTRIES_MAX_PER_PROJECT = 200;

/** §5.26 (H) A축 — 압축 마커·파일 사본 보존 일수(기본값). 담는 것이 바이트라 편집 이력(30일)보다 짧다. ⚠ 살아 있는 세션의 마커·참조되는 blob 은 무관하게 보존(§3.2.3 규칙 2·3). */
export const INSURANCE_RETENTION_DAYS = 14;

/** §5.26 (H) E축 — 프로젝트당 보험 저장고 바이트 예산(MB, 기본값). 넘치면 미러부터 LRU 로 버리고 마커는 남긴다(실측 2026-08-13: `.vibisual` 20곳 합 216MB). */
export const INSURANCE_VAULT_MAX_MB = 256;

/** §5.26 (H) B축 — 프로젝트당 압축 마커 상한. 밀려난 몫은 `retired` 로 접힌다. */
export const INSURANCE_MARKERS_MAX_PER_PROJECT = 100;

/** §5.26 (H) B축 — 프로젝트당 파일 사본 줄 상한. 밀려난 몫은 `retired` 로 접힌다. */
export const INSURANCE_PREIMAGES_MAX_PER_PROJECT = 500;

/** 정리 기록(`RetentionLogEntry`) 보관 상한 — 링버퍼. 값이 아니라 **개수**에 건 캡(§3.2.3 E축). */
export const RETENTION_LOG_MAX = 500;

/** 하루를 ms 로. 보존 기간 계산 공용. */
export const RETENTION_DAY_MS = 24 * 60 * 60 * 1000;

/** 보존 설정 기본값 — `AppState.retention` 이 없을 때(구버전) 이 값으로 판정한다. */
/** §5.5 #17-9 ⑭ — 표식 없이 조용한 작업을 묻는 판정의 예산. 대상이 드물어(실측 2026-09-01: 셸 17건 중 2건) 모델 호출을 쓸 수 있다 — ⚠ 항목마다 반복 호출하면 자기증식이다. */

/** 이만큼 출력이 없으면 조사 착수. **시간은 착수 조건일 뿐 판정 근거가 아니다**(§5.5 #17-9 ⑩). */
export const BG_TASK_QUIET_PROBE_MINUTES = 10;

/** 판정 1회의 제한 시간. 넘기면 판정 없음(= 항목은 그대로) — 실측 4~15초라 넉넉하다. */
export const BG_TASK_PROBE_TIMEOUT_MS = 90_000;

/** 증거로 싣는 출력 꼬리 바이트. 프롬프트를 부풀리지 않으면서 마지막 상황을 담는 선. */
export const BG_TASK_PROBE_TAIL_BYTES = 800;

/** 명령에서 뽑아 상태를 조회할 경로 개수 상한 — 글롭 하나가 수천 건을 훑지 않게. */
export const BG_TASK_PROBE_MAX_PATHS = 6;

/** 한 경로가 글롭일 때 세어 볼 파일 수 상한. 개수만 알면 되므로 더 볼 이유가 없다. */
export const BG_TASK_PROBE_GLOB_SCAN_MAX = 500;

/** 모델이 쓴 사유를 화면·저장에 남길 때의 길이 상한. */
export const BG_TASK_PROBE_REASON_MAX = 160;

/** 앱 전체 시간당 판정 상한 — 자기증식을 막는 마지막 벽(선례: anthropics/claude-code#55151). 넘치면 미룰 뿐 항목은 남는다. */
export const BG_TASK_PROBE_MAX_PER_HOUR = 12;

/** 동시에 도는 판정 수. 1 = 한 번에 하나 — 줄 세우면 상한과 함께 총량이 예측 가능해진다. */
export const BG_TASK_PROBE_CONCURRENCY = 1;

/**
 * 같은 항목을 다시 물어보기까지의 배수. `alive` 로 나온 항목은 조용한 시간이 이 배수만큼
 * 더 길어져야 다시 묻는다 — 그래야 몇 시간짜리 대기 하나가 판정을 반복해서 태우지 않는다.
 */
export const BG_TASK_PROBE_BACKOFF_FACTOR = 3;

/** 백오프 상한(조용 임계의 배수). 이 이상으로는 간격이 벌어지지 않는다. */
export const BG_TASK_PROBE_BACKOFF_MAX = 24;

/** 판정 기본 모델. 실측(2026-09-01) 5/5 정확 · 건당 $0.013 으로 sonnet($0.022)보다 싸고 같은 답을 냈다. */
export const BG_TASK_PROBE_MODEL = 'haiku';

/** 판정 설정 기본값 — `AppState.bgTaskProbe` 가 없을 때(구버전) 이 값으로 동작한다. */
export const DEFAULT_BG_TASK_PROBE_SETTINGS: BackgroundTaskProbeSettings = {
  enabled: true,
  quietMinutes: BG_TASK_QUIET_PROBE_MINUTES,
  autoClose: true,
  killProcess: true,
  model: BG_TASK_PROBE_MODEL,
};
// ─── §2.4 세션 생존 판정 ("실행중…"이 진짜인가) ───
// `isSessionRunning` 근거는 전부 자기 신고 깃발이라 이 축만 에이전트가 직접 답한다. 구조·예산은 §5.5 #17-9 ⑭ 를 따른다(두 벌 ❌).

/** 판정 주기 — 사용자 지정 값. 돌고 있다고 표시되는 세션을 이 간격으로 훑는다. */
export const SESSION_PROBE_INTERVAL_MS = 10 * 60 * 1000;

/**
 * 대화록이 이만큼 조용해야 판정 착수. **조용함은 판정 근거가 아니라 착수 조건일 뿐이다** —
 * 방금 출력한 세션은 답이 뻔하므로 묻지 않는다(토큰 절약이 유일한 목적).
 */
export const SESSION_PROBE_QUIET_MINUTES = 3;

/** 판정 1회의 제한 시간. 넘기면 판정 없음(= 세션 그대로). */
export const SESSION_PROBE_TIMEOUT_MS = 90_000;

/** 증거로 싣는 대화록 꼬리 바이트. 프롬프트를 부풀리지 않으면서 마지막 상황을 담는 선. */
export const SESSION_PROBE_TAIL_BYTES = 1_200;

/** 꼬리 창 — 뒤에서 거슬러 읽어 증거 줄(대화·코덱스 항목)이 이만큼 차면 멈춘다. 요약엔 끝 `SESSION_PROBE_TAIL_BYTES` 만. */
export const SESSION_PROBE_TAIL_WINDOW_BYTES = 256 * 1024;

/** 거슬러 읽는 전체 상한. CLI 2.1.300 부터 대화록에 요청마다 수백 KB 줄(시스템 프롬프트·도구 정의)이 있어 고정 창이면 그 줄로만 찬다. */
export const SESSION_PROBE_TAIL_SCAN_BYTES = 8 * 1024 * 1024;

/** 이보다 긴 줄은 머리만 보고 증거 줄(대화·코덱스 항목)이 아니면 담지 않는다 — 통째로 파싱하지 않는다. */
export const SESSION_PROBE_TAIL_BULK_LINE_BYTES = 64 * 1024;

/** 모델이 쓴 사유·대기 대상을 화면·저장에 남길 때의 길이 상한. */
export const SESSION_PROBE_REASON_MAX = 160;

/** 앱 전체 시간당 세션 판정 상한 — 자기증식을 막는 마지막 벽. 넘치면 미룰 뿐. */
export const SESSION_PROBE_MAX_PER_HOUR = 12;

/** 동시에 도는 세션 판정 수. 1 = 한 번에 하나 — 총량이 예측 가능해진다. */
export const SESSION_PROBE_CONCURRENCY = 1;

/**
 * 같은 세션을 다시 묻기까지의 배수. `working` 으로 나온 세션은 조용한 시간이 이 배수만큼 더
 * 길어져야 다시 묻는다 — 몇 시간짜리 정당한 작업 하나가 판정을 반복해서 태우지 않게.
 */
export const SESSION_PROBE_BACKOFF_FACTOR = 3;

/** 백오프 상한(조용 임계의 배수). */
export const SESSION_PROBE_BACKOFF_MAX = 24;

/** 판정 기본 모델 — 값싼 쪽. 질문을 쪼개 물으면 haiku 로 충분하다는 것이 ⑭ 의 실측 결과다. */
export const SESSION_PROBE_MODEL = 'haiku';

/** 판정 설정 기본값 — `AppState.sessionProbe` 가 없을 때(구버전) 이 값으로 동작한다. */
export const DEFAULT_SESSION_PROBE_SETTINGS: SessionLivenessProbeSettings = {
  enabled: true,
  quietMinutes: SESSION_PROBE_QUIET_MINUTES,
  autoClose: true,
  model: SESSION_PROBE_MODEL,
};

/** 설정 UI 입력 한계. `quietMinutes: 0` 은 "조용함과 무관하게 물음"이라 허용한다. */
export const SESSION_PROBE_LIMITS = { quietMinutes: { min: 0, max: 1440, step: 1 } } as const;

/** 판정에 쓸 수 있는 모델 별칭 — 목록 밖 값은 기본값으로(임의 문자열이 CLI 로 새지 않게). */
export const SESSION_PROBE_MODELS = ['haiku', 'sonnet', 'opus'] as const;

/** 들어온 세션 판정 설정을 안전한 값으로 정규화한다(서버·클라 공용). */
export function normalizeSessionProbeSettings(
  input?: Partial<SessionLivenessProbeSettings> | null,
): SessionLivenessProbeSettings {
  const out = { ...DEFAULT_SESSION_PROBE_SETTINGS };
  if (!input || typeof input !== 'object') return out;
  if (typeof input.enabled === 'boolean') out.enabled = input.enabled;
  if (typeof input.autoClose === 'boolean') out.autoClose = input.autoClose;
  if (typeof input.quietMinutes === 'number' && Number.isFinite(input.quietMinutes)) {
    const { min, max } = SESSION_PROBE_LIMITS.quietMinutes;
    out.quietMinutes = Math.min(max, Math.max(min, Math.floor(input.quietMinutes)));
  }
  if (typeof input.model === 'string' && (SESSION_PROBE_MODELS as readonly string[]).includes(input.model)) {
    out.model = input.model;
  }
  return out;
}
