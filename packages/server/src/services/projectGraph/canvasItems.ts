/** 사용자가 캔버스에 두는 항목 — 메모 상자 · 앱 버블 · 화면 캡처 · 플레이 버블. */
import { HOST_PLATFORM } from '../pathKey.js';
import { commandAppNodeIds } from '@vibisual/shared';
import type { BubbleData, CommentBox, AppBubble, CaptureBubble, PlayBubble, PlayRecipe } from '@vibisual/shared';
import { COMMENT_BOX_DEFAULTS } from '@vibisual/shared';
import { makeAppBubbleId, pushPastFile, sanitizeLinkedAgentIds } from '@vibisual/shared';
import { APP_BUBBLE_REF_MAX, APP_CANVAS_FACE, APP_NODE_RESIZE } from '@vibisual/shared';
import { appBubbleDimension } from '../graphLoadSanitize.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type CanvasItemsHost = Pick<ProjectGraph, 'bumpMutationVersion' | 'appWork' | 'agents' | 'getAgentConfig' | 'commandQueuesRef'>;

export class CanvasItems {
  constructor(private readonly graph: CanvasItemsHost) {}

  /** 언리얼 블프 스타일 Comment Box. 메인 캔버스 배경 주석. */
  commentBoxes = new Map<string, CommentBox>();
  /** §5.9 화면/프로그램 캡처 버블 (id → CaptureBubble). 사용자 생성 독립 캔버스 요소. */
  captureBubbles = new Map<string, CaptureBubble>();
  /** §5.13 — 내부 앱 버블(범용). 앱이 늘어도 이 Map 하나로 끝난다. */
  appBubbles = new Map<string, AppBubble>();
  /** §5.14 — 플레이 버블(이 프로젝트를 켜는 버튼 + 확정된 실행 레시피). */
  playBubbles = new Map<string, PlayBubble>();

  // Comment Box — 언리얼 블루프린트식 주석 상자

  /** Comment Box 생성. 서버에서 ID 발급. */
  createCommentBox(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    text?: string;
    color?: string;
    textColor?: string;
    fontSize?: number;
    opacity?: number;
    childNodeIds?: string[];
  }): CommentBox {
    const id = `comment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const box: CommentBox = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      text: input.text ?? '',
      color: input.color ?? COMMENT_BOX_DEFAULTS.DEFAULT_COLOR,
      ...(input.textColor !== undefined && { textColor: input.textColor }),
      ...(input.fontSize !== undefined && { fontSize: input.fontSize }),
      ...(input.opacity !== undefined && { opacity: input.opacity }),
      childNodeIds: input.childNodeIds ?? [],
      createdAt: now,
      updatedAt: now,
    };
    this.commentBoxes.set(id, box);
    return box;
  }

  /** Comment Box 업데이트. 위치/크기/스타일/자식 목록 등 부분 갱신. */
  updateCommentBox(
    id: string,
    updates: Partial<Omit<CommentBox, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>,
  ): CommentBox | null {
    const box = this.commentBoxes.get(id);
    if (!box) return null;
    if (updates.x !== undefined) box.x = updates.x;
    if (updates.y !== undefined) box.y = updates.y;
    if (updates.width !== undefined) box.width = updates.width;
    if (updates.height !== undefined) box.height = updates.height;
    if (updates.text !== undefined) box.text = updates.text;
    if (updates.color !== undefined) box.color = updates.color;
    if (updates.textColor !== undefined) box.textColor = updates.textColor;
    if (updates.fontSize !== undefined) box.fontSize = updates.fontSize;
    if (updates.opacity !== undefined) box.opacity = updates.opacity;
    if (updates.childNodeIds !== undefined) box.childNodeIds = [...updates.childNodeIds];
    box.updatedAt = Date.now();
    return box;
  }

  /** Comment Box 삭제. */
  deleteCommentBox(id: string): boolean {
    return this.commentBoxes.delete(id);
  }

  /** Comment Box 단일 조회. */
  getCommentBox(id: string): CommentBox | undefined {
    return this.commentBoxes.get(id);
  }

  /** 이 인스턴스가 소유한 모든 Comment Box (스냅샷/체크포인트 공통). */
  getCommentBoxes(): CommentBox[] {
    return [...this.commentBoxes.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptCommentBox(box: CommentBox): boolean {
    if (this.commentBoxes.has(box.id)) return false;
    this.commentBoxes.set(box.id, box);
    return true;
  }

  // ─── §5.9 화면/프로그램 캡처 버블 — 사용자 생성 독립 캔버스 요소 (CommentBox 패턴) ───

  /** 캡처 버블 생성. 서버에서 ID 발급. */
  // §5.13 내부 앱 버블 — 앱마다 타입을 만들지 않고 `appId` 만 다른 그릇이다(앱이 늘어도 코어 자국이 상수).

  createAppBubble(input: {
    /** §5.4 #36 (F) — 매니저가 형식·중복을 본 클라 id(낙관 생성). 없거나 이 인스턴스에 이미 있으면 새로 짓는다. */
    id?: string;
    projectName: string;
    appId: string;
    x: number;
    y: number;
    width?: number;
    height?: number;
    title?: string;
    ref?: string;
    /** §5.4 #36 (B) — 궤도 위성으로 만들며 바로 잇는 경우. 다듬은 뒤 비면 칸을 두지 않는다. */
    linkedAgentIds?: unknown;
  }): AppBubble {
    const id = input.id !== undefined && !this.appBubbles.has(input.id) ? input.id : makeAppBubbleId();
    const linked = sanitizeLinkedAgentIds(input.linkedAgentIds);
    const bubble: AppBubble = {
      id,
      projectName: input.projectName,
      appId: input.appId,
      x: input.x,
      y: input.y,
      width: input.width ?? 200,
      height: input.height ?? 200,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.ref === undefined ? {} : { ref: input.ref }),
      ...(linked && linked.length > 0 ? { linkedAgentIds: linked } : {}),
      createdAt: Date.now(),
    };
    this.appBubbles.set(id, bubble);
    // Map 을 직접 만졌으므로 스냅샷 캐시(mutationVersion + 200ms TTL)를 무효화한다.
    // 빠뜨리면 생성 직후의 broadcastSnapshot 이 **버블 없는 캐시본**을 그대로 내보내,
    // 다음 활동이 있을 때까지 캔버스에 아무것도 안 뜬다.
    this.graph.bumpMutationVersion();
    return bubble;
  }

  updateAppBubble(
    id: string,
    updates: Partial<Omit<AppBubble, 'id' | 'projectName' | 'appId' | 'createdAt'>>,
  ): AppBubble | null {
    const bubble = this.appBubbles.get(id);
    if (!bubble) return null;
    if (updates.x !== undefined) bubble.x = updates.x;
    if (updates.y !== undefined) bubble.y = updates.y;
    // §5.4 #36 (G) — 크기는 손잡이로 바뀐다. 유한한 양수만 받고 상한으로 자른다 — 손으로 보낸 PATCH 가 문자열·음수를
    //   적거나 캔버스를 통째로 덮는 노드를 만들지 않게. 못 받는 값은 칸을 건드리지 않는다(부분 페이로드 규칙과 같다).
    const width = appBubbleDimension(updates.width, APP_NODE_RESIZE.maxWidth);
    if (width !== null) bubble.width = width;
    const height = appBubbleDimension(updates.height, APP_NODE_RESIZE.maxHeight);
    if (height !== null) bubble.height = height;
    // §5.4 #36 (G) — 사용자가 크기를 정한 형태. 두 값만 받고, `null`·빈 값은 지운다([기본 크기로]). 그 밖은 무시.
    const rawSized = (updates as Record<string, unknown>)['sizedForm'];
    if (rawSized === 'nameplate' || rawSized === 'screen') bubble.sizedForm = rawSized;
    else if (rawSized === null || rawSized === '') delete bubble.sizedForm;
    // §5.4 #36 (J) ① — 결과 칸 비율. 유한한 양수만 받아 상·하한으로 자르고 `null` 은 지운다. 그 밖은 칸을 건드리지 않는다.
    const rawAspect = (updates as Record<string, unknown>)['stageAspect'];
    if (typeof rawAspect === 'number' && Number.isFinite(rawAspect) && rawAspect > 0) {
      bubble.stageAspect = Math.min(APP_CANVAS_FACE.stageAspectMax, Math.max(APP_CANVAS_FACE.stageAspectMin, rawAspect));
    } else if (rawAspect === null) {
      delete bubble.stageAspect;
    }
    if (updates.title !== undefined) bubble.title = updates.title;
    // §5.13 (L) — 노드가 가리키는 앱 작업 문서. 앱이 해석하는 열쇠라 뜻은 모르지만, 글자열이 아니면 받지 않는다
    //   (손으로 보낸 PATCH 가 객체·숫자를 적어 앱 창을 깨지 않게). 빈 글자는 지운다.
    const rawRef = (updates as Record<string, unknown>)['ref'];
    if (typeof rawRef === 'string') {
      const ref = rawRef.trim().slice(0, APP_BUBBLE_REF_MAX);
      if (ref === '') delete bubble.ref;
      else {
        bubble.ref = ref;
        this.graph.appWork.clearWorkPreview(bubble);
      }
    } else if (rawRef === null) {
      delete bubble.ref;
    }
    if (updates.preservePinned !== undefined) bubble.preservePinned = updates.preservePinned;
    // §5.4 #36 (H) ① — 연결선 켜고 끄기. 불리언만 받는다(손으로 보낸 PATCH 의 다른 값은 칸을 건드리지 않는다 —
    //   부분 페이로드 규칙). 끄면 칸을 지운다(없음 = 보인다 — 저장본에 쓸데없는 false 를 남기지 않는다).
    const rawHidden = (updates as Record<string, unknown>)['linksHidden'];
    if (rawHidden === true) bubble.linksHidden = true;
    else if (rawHidden === false || rawHidden === null) delete bubble.linksHidden;
    // §5.4 #36 (B) — 잇기·끊기. 본문이 배열이 아니면 칸을 건드리지 않는다(부분 페이로드가 연결을 지우지 않게).
    if (updates.linkedAgentIds !== undefined) {
      const linked = sanitizeLinkedAgentIds(updates.linkedAgentIds);
      if (linked) {
        if (linked.length > 0) bubble.linkedAgentIds = linked;
        else delete bubble.linkedAgentIds;
      }
    }
    // §5.4 #36 (C) — 담긴 파일은 여기서 **비우기만** 한다. 넣는 길은 검증하는 결과 전달 창구 하나다
    //   (`setAppBubbleFile` — 프로젝트 안의 존재하는 파일만). PATCH 로 아무 경로나 적히면 그 검증이 무의미해진다.
    const rawFile = (updates as Record<string, unknown>)['file'];
    if (rawFile === null || rawFile === '') {
      delete bubble.file;
      delete bubble.fileAt; // §5.4 #36 (F) — 버전은 파일과 한 몸이다.
    }
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /**
   * §5.4 #36 (C) — 결과 전달로 담긴 파일을 적는다. `relPath` 는 호출부(매니저)가 이미 **프로젝트 안의
   * 존재하는 파일**로 검증해 루트 기준 상대 경로로 바꾼 값이다.
   * §5.4 #36 (F) — `modifiedAt`(그 파일의 수정 시각)을 결과 버전으로 함께 적는다. 모르면 칸을 지운다.
   */
  setAppBubbleFile(id: string, relPath: string, modifiedAt?: number): AppBubble | null {
    const bubble = this.appBubbles.get(id);
    if (!bubble) return null;
    // §5.4 #36 (H) ③ — 바뀌기 전 결과를 **지난 결과**로 남긴다(노드 아래 구슬 줄). 같은 파일을 다시 보낸 것은 쌓지 않는다 —
    //   그 파일은 방금 덮였다. 판정은 shared `pushPastFile` 한 벌(비교는 이 기계의 경로 규칙 — 플랫폼은 인자로 넘긴다).
    const past = pushPastFile(bubble.pastFiles, { file: bubble.file, at: bubble.fileAt }, relPath, HOST_PLATFORM);
    if (past.length > 0) bubble.pastFiles = past;
    else delete bubble.pastFiles;
    bubble.file = relPath;
    this.graph.appWork.clearWorkPreview(bubble);
    if (typeof modifiedAt === 'number' && Number.isFinite(modifiedAt)) bubble.fileAt = modifiedAt;
    else delete bubble.fileAt;
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /** §5.4 #36 (A) — 캔버스 형태(말풍선 ↔ 버블). 대상(클라 `canUseAgentCard` 와 같은 조건)이 아니면 `ok: false` → 404/409. */
  setAgentForm(nodeId: string, form: 'card' | 'bubble'): { ok: true; form: 'card' | 'bubble' } | { ok: false; reason: 'not-found' | 'not-eligible' } {
    let agent: BubbleData | undefined;
    for (const a of this.graph.agents.values()) {
      if (a.id === nodeId) { agent = a; break; }
    }
    if (!agent) return { ok: false, reason: 'not-found' };
    if (agent.bubbleType !== 'agent' || agent.customCreated !== true || agent.trashed === true) {
      return { ok: false, reason: 'not-eligible' };
    }
    if (form === 'card' && this.graph.getAgentConfig(agent.id)?.executionMode === 'interactive-terminal') {
      return { ok: false, reason: 'not-eligible' };
    }
    if (form === 'card') agent.agentForm = 'card';
    else delete agent.agentForm;
    this.graph.bumpMutationVersion();
    return { ok: true, form };
  }

  /**
   * §5.4 #36 (H) — 연결 보기: `hidden` 연결선 · `lens` 보기(기본 "연결된 것 위주" ↔ "작업 파일") · `bubblesHidden` 주변 버블. 표시 계층만 바꾼다.
   * 대상은 에이전트 버블 전부(아니면 `not-eligible`). 준 칸만 바꾸고(부분 페이로드가 다른 칸을 지우지 않게) 기본값은 칸을 지운다.
   * `dedicatedHidden` — §5.4 #36 (K) 전용 버블에서 체크를 푼 종류(호출부가 `normalizeDedicatedHidden` 로 고른 값).
   */
  setAgentLinkView(
    nodeId: string,
    patch: { hidden?: boolean; bubblesHidden?: boolean; lens?: 'linked' | 'files'; dedicatedHidden?: string[] },
  ): { ok: true; linksHidden: boolean; linkLens: 'linked' | 'files' } | { ok: false; reason: 'not-found' | 'not-eligible' } {
    let agent: BubbleData | undefined;
    for (const a of this.graph.agents.values()) {
      if (a.id === nodeId) { agent = a; break; }
    }
    if (!agent) return { ok: false, reason: 'not-found' };
    if (agent.bubbleType !== 'agent') return { ok: false, reason: 'not-eligible' };
    if (patch.hidden === true) agent.linksHidden = true;
    else if (patch.hidden === false) delete agent.linksHidden;
    if (patch.bubblesHidden === true) agent.bubblesHidden = true;
    else if (patch.bubblesHidden === false) delete agent.bubblesHidden;
    if (patch.lens === 'files') agent.linkLens = 'files';
    else if (patch.lens === 'linked') delete agent.linkLens;
    if (patch.dedicatedHidden !== undefined) {
      if (patch.dedicatedHidden.length > 0) agent.dedicatedHidden = patch.dedicatedHidden;
      else delete agent.dedicatedHidden;
    }
    this.graph.bumpMutationVersion();
    return { ok: true, linksHidden: agent.linksHidden === true, linkLens: agent.linkLens === 'files' ? 'files' : 'linked' };
  }

  /** 삭제. 핀이 걸려 있으면 거절한다(§2.4 preserve-pin). */
  deleteAppBubble(id: string): boolean {
    const bubble = this.appBubbles.get(id);
    if (bubble?.preservePinned === true) return false;
    const removed = this.appBubbles.delete(id);
    if (removed) {
      this.graph.appWork.workPreviewWatch.delete(id);
      this.graph.bumpMutationVersion();
    }
    return removed;
  }

  getAppBubble(id: string): AppBubble | undefined {
    return this.appBubbles.get(id);
  }

  getAppBubbles(): AppBubble[] {
    return [...this.appBubbles.values()];
  }

  /** §5.4 #36 (C) — 이 sub 가 지금 도는 명령이 고른 앱 노드(도는 명령이 없으면 null). 연결 강제가 칩을 끈 명령을 가른다. */
  getExecutingAppScope(subId: string): { appNodeIds: string[]; off: boolean } | null {
    for (const queue of this.graph.commandQueuesRef.values()) {
      const executing = queue.find((c) => c.subAgentId === subId && c.status === 'executing');
      if (executing) return { appNodeIds: commandAppNodeIds(executing), off: executing.appNodesOff === true };
    }
    return null;
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptAppBubble(bubble: AppBubble): boolean {
    if (this.appBubbles.has(bubble.id)) return false;
    this.appBubbles.set(bubble.id, { ...bubble });
    this.graph.bumpMutationVersion();
    return true;
  }

  createCaptureBubble(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    sourceId: string;
    sourceName: string;
    sourceKind: CaptureBubble['sourceKind'];
  }): CaptureBubble {
    const id = `capture-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const bubble: CaptureBubble = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      sourceId: input.sourceId,
      sourceName: input.sourceName,
      sourceKind: input.sourceKind,
      createdAt: now,
      updatedAt: now,
    };
    this.captureBubbles.set(id, bubble);
    return bubble;
  }

  /** 캡처 버블 업데이트. 위치/크기/소스 등 부분 갱신. */
  updateCaptureBubble(
    id: string,
    updates: Partial<Omit<CaptureBubble, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>,
  ): CaptureBubble | null {
    const bubble = this.captureBubbles.get(id);
    if (!bubble) return null;
    if (updates.x !== undefined) bubble.x = updates.x;
    if (updates.y !== undefined) bubble.y = updates.y;
    if (updates.width !== undefined) bubble.width = updates.width;
    if (updates.height !== undefined) bubble.height = updates.height;
    if (updates.sourceId !== undefined) bubble.sourceId = updates.sourceId;
    if (updates.sourceName !== undefined) bubble.sourceName = updates.sourceName;
    if (updates.sourceKind !== undefined) bubble.sourceKind = updates.sourceKind;
    bubble.updatedAt = Date.now();
    return bubble;
  }

  /** 캡처 버블 삭제. */
  deleteCaptureBubble(id: string): boolean {
    return this.captureBubbles.delete(id);
  }

  /** 캡처 버블 단일 조회. */
  getCaptureBubble(id: string): CaptureBubble | undefined {
    return this.captureBubbles.get(id);
  }

  /** 이 인스턴스가 소유한 모든 캡처 버블 (스냅샷/체크포인트 공통). */
  getCaptureBubbles(): CaptureBubble[] {
    return [...this.captureBubbles.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptCaptureBubble(bubble: CaptureBubble): boolean {
    if (this.captureBubbles.has(bubble.id)) return false;
    this.captureBubbles.set(bubble.id, bubble);
    return true;
  }

  // §5.14 — 플레이 버블

  createPlayBubble(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    title?: string;
    recipe?: PlayRecipe;
  }): PlayBubble {
    const id = `play-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const bubble: PlayBubble = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.recipe !== undefined ? { recipe: input.recipe } : {}),
      status: 'idle',
      createdAt: now,
      updatedAt: now,
    };
    this.playBubbles.set(id, bubble);
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /** 좌표·크기·제목·레시피·실행 상태 전부 이 문 하나로. `recipe` 는 통째로 교체한다(반쪽 레시피는 무엇이 실행될지 모른다). */
  updatePlayBubble(
    id: string,
    updates: Partial<Omit<PlayBubble, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>,
  ): PlayBubble | null {
    const bubble = this.playBubbles.get(id);
    if (!bubble) return null;
    const writable = bubble as unknown as Record<string, unknown>;
    for (const key of [
      'x', 'y', 'width', 'height', 'previewX', 'previewY', 'previewWidth', 'previewHeight',
      'title', 'recipe', 'status', 'url', 'port', 'attached', 'error', 'lastStartedAt', 'previewOpen', 'preservePinned',
      // §5.17 (C) — 이 목록에 없으면 값이 조용히 버려진다. 영속 자체는 레코드가 통째로 저장되므로
      //   여기 한 줄이 곧 "누가 만든 화면인지" 를 재시작 뒤에도 남기는 전부다.
      'ownerAgentId',
    ] as const) {
      if (!(key in updates)) continue;
      const value = updates[key];
      // `undefined` 를 그대로 대입하면 JSON 직렬화에서는 사라지지만 in-memory 에는 키가 남아
      // `'port' in bubble` 류 판정이 어긋난다 — 명시적으로 지운다.
      if (value === undefined) delete writable[key];
      else writable[key] = value;
    }
    bubble.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /** 삭제. §2.4 preserve-pin 이 걸려 있으면 거절한다(앱 버블과 같은 규칙). */
  deletePlayBubble(id: string): boolean {
    const bubble = this.playBubbles.get(id);
    if (!bubble) return false;
    if (bubble.preservePinned === true) return false;
    const removed = this.playBubbles.delete(id);
    if (removed) this.graph.bumpMutationVersion();
    return removed;
  }

  getPlayBubble(id: string): PlayBubble | undefined {
    return this.playBubbles.get(id);
  }

  getPlayBubbles(): PlayBubble[] {
    return [...this.playBubbles.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptPlayBubble(bubble: PlayBubble): boolean {
    if (this.playBubbles.has(bubble.id)) return false;
    this.playBubbles.set(bubble.id, { ...bubble });
    this.graph.bumpMutationVersion();
    return true;
  }
}
