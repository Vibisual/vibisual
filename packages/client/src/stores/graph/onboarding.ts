/** §4 — 첫 실행의 엔진 고르기와 프로젝트 폴더 열기. */
import type { UserDefaults, EngineChoice } from '@vibisual/shared';
import { providerForEngine } from '@vibisual/shared';
import { classifyProjectFolderResponse } from '../../components/Auth/projectFolderGateFlow.js';
import { API_BASE } from './storeRequests.js';
import type { AgentEngineKind } from '@vibisual/shared';
import { type ProjectFolderOpenResult } from '../../components/Auth/projectFolderGateFlow.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface OnboardingSlice {
  // ─── §5.25 (C) — 첫 진입 엔진 선택 관문. **기본값만 정한다**(셋 다 병행 가능). ───
  /** 관문 직접 열기(옵션창) / 닫기. */
  engineChooserForced: boolean;
  engineChooserDismissed: boolean;
  setEngineChooser: (state: { forced?: boolean; dismissed?: boolean }) => void;
  /**
   * 엔진을 골라 **기본값으로 저장**한다(`UserDefaults.engineChoice` + `agentConfig.provider`).
   * 나머지 둘을 잠그지 않는다 — 우클릭 메뉴에는 세 갈래가 그대로 남는다.
   */
  chooseEngine: (engine: AgentEngineKind) => Promise<void>;

  /** §4 (첫 실행 온보딩) ③ — 프로젝트 폴더 게이트(설치·로그인 다음 마지막 칸). 폴더 없이 만들면 서버가 409 로 돌려보내고 클라가 이 게이트를 연다. */
  projectGateForced: boolean;
  /** [나중에] 로 닫았는가 — 자동으로는 다시 뜨지 않고 상단 배너만 남는다(권장형). */
  projectGateDismissed: boolean;
  /** 게이트가 떠 있는 이유(창 첫 문장이 갈린다). `'onboarding'` = 순서상 이 칸 · `'create-blocked'` = 만들려다 막혔다(안내문이 그 사정을 말한다). */
  projectGateReason: 'onboarding' | 'create-blocked';
  setProjectGate: (state: { forced?: boolean; dismissed?: boolean; reason?: 'onboarding' | 'create-blocked' }) => void;
  /** 폴더 선택(`POST /api/projects/open-folder`) — 창구는 이 하나뿐이다(File 메뉴·게이트가 각자 fetch 하면 고른 뒤 동작이 갈린다). 취소와 실패(원인 포함)를 갈라 돌려준다. */
  openProjectFolder: () => Promise<ProjectFolderOpenResult>;
  /** 사용자가 연 프로젝트로 탭을 바꾸고 폴더 게이트를 닫는다 — [폴더 열기]와 OS 폴더 우클릭(§4)이 같은 동작을 한다. */
  activateOpenedProject: (name: string) => void;
}

export const createOnboardingSlice = (set: SetGraph, get: GetGraph): OnboardingSlice => ({
  // ─── §5.25 (C) — 첫 진입 엔진 선택. **기본값만** 정하고 나머지 둘을 잠그지 않는다. ───
  engineChooserForced: false,
  engineChooserDismissed: false,
  setEngineChooser: (state) => set((s) => ({
    engineChooserForced: state.forced ?? s.engineChooserForced,
    engineChooserDismissed: state.dismissed ?? s.engineChooserDismissed,
  })),
  chooseEngine: async (engine) => {
    const choice: EngineChoice = { kind: engine, chosenAt: Date.now() };
    // 클로드는 `provider` 가 **없는** 것이 정체다(§5.19 (C) 무변경의 근거) — 지우려면 null 을
    //   보내야 한다(`undefined` 는 JSON.stringify 가 키째 버려 서버에 도착하지 않는다).
    const provider = providerForEngine(engine) ?? null;
    try {
      const r = await fetch(`${API_BASE}/api/user-defaults`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineChoice: choice, agentConfig: { provider } }),
      });
      const data = await r.json() as { ok?: boolean; userDefaults?: UserDefaults };
      if (!r.ok || !data.ok || !data.userDefaults) throw new Error('Could not save main provider');
      get().applyUserDefaults(data.userDefaults);
      set({ engineChooserForced: false, engineChooserDismissed: false });
    } catch (error) {
      throw error;
    }
  },

  // §4 (첫 실행 온보딩) ③ — 프로젝트 폴더 게이트.
  projectGateForced: false,
  projectGateDismissed: false,
  projectGateReason: 'onboarding',
  setProjectGate: (state) => set((s) => ({
    projectGateForced: state.forced ?? s.projectGateForced,
    projectGateDismissed: state.dismissed ?? s.projectGateDismissed,
    projectGateReason: state.reason ?? s.projectGateReason,
  })),
  activateOpenedProject: (name) => {
    // 스냅샷 broadcast 로 프로젝트가 등록된다 — 여기서는 그 탭을 활성으로 세우고(탭 전환의
    // 부수 효과까지 같이 타도록 `setActiveProject` 를 그대로 쓴다), 게이트가 열려 있었다면
    // 목적을 이뤘으니 닫는다(다음 스냅샷을 기다리지 않는다).
    get().setActiveProject(name);
    set({ projectGateForced: false, projectGateDismissed: false });
  },
  openProjectFolder: async () => {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/api/projects/open-folder`, { method: 'POST' });
    } catch (error) {
      // 서버 연결 실패 — 게이트는 그대로 두어 사용자가 다시 시도할 수 있게 한다.
      return { ok: false, cancelled: false, error: { kind: 'network', detail: error instanceof Error ? error.message : null } };
    }
    const body: unknown = await res.json().catch(() => undefined);
    const result = classifyProjectFolderResponse(res.status, body);
    // 탭 표시명 — 같은 이름 폴더가 이미 열려 있으면 스냅샷은 `이름 (구분자)` 로 쓴다(원래 이름으로는 탭이 안 바뀐다).
    if (result.ok) get().activateOpenedProject(result.name);
    return result;
  },
});
