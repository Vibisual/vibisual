/** 그림 크게 보기의 상태 모양 — 무엇을, 어느 자리에서 열었는가. */
import { clientPathKey } from '../../utils/platform.js';

/**
 * §5.5 #17-25 — 라이트박스가 연 이미지가 아직 안 보낸 입력창 첨부일 때 그 자리 — 주석본 저장이 이 항목을 교체한다(옛 파일은 지운다).
 * 이미 보낸 이미지를 열었으면 undefined — 지난 기록은 손대지 않는다.
 */
export interface ImageLightboxAttachment {
  agentId: string;
  sessionId: string | null;
  tempId: string;
}
/** §5.5 #17-25 ④-1 — 라이트박스가 연 이미지가 디스크 파일일 때 그 자리. 첨부와 저장 대상이 달라 갈라 둔다(`PUT /api/workspace-image`). */
export interface ImageLightboxWorkspaceFile {
  /** 프로젝트 루트 절대 경로 */
  root: string;
  /** 루트 기준 상대 경로 */
  path: string;
  /** 읽을 때 본 수정 시각 — 저장할 때 되돌려 보내 그 사이 변경을 판정 */
  mtimeMs: number;
  revision?: string;
  /** 원본 형식 그대로 구워 덮어쓸 수 있는가(png·jpeg·webp 만) */
  bakeable: boolean;
  /** 구울 MIME — `canvas.toBlob` 의 두 번째 인자 */
  mime: string;
}
/**
 * §5.5 #17-25 — 라이트박스를 연 자리(창 슬롯 + 분할 칸). 호스트는 본문마다 있어 이 자리와 맞을 때만 그린다(`lightboxHostMatches`).
 * 칸 밖(편집창·사이드바)에서 열었으면 `cell` 은 null — 그 창의 초점 칸이 그린다.
 */
export interface ImageLightboxOrigin {
  slot: string;
  cell: string | null;
}
export interface ImageLightboxState {
  url: string;
  origin: ImageLightboxOrigin;
  attachment?: ImageLightboxAttachment;
  workspace?: ImageLightboxWorkspaceFile;
}

/** 같은 상대 경로도 다른 프로젝트의 이미지 갱신 신호를 공유하지 않는다. */
export function workspaceImageFileKey(root: string, relPath: string): string {
  return JSON.stringify([clientPathKey(root), clientPathKey(relPath)]);
}
