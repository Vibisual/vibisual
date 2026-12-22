import { isInvokedByName } from '../../hooks/useCommand.js';
import { keySurface } from '../../hooks/keySurface.js';

interface OverlayElement { closest?: (selector: string) => { contains(node: Node | null): boolean } | null }

/**
 * 창 밖에 초점이 있어도 받는 IDE 명령(찾기·글자 크기·받아쓰기)이 이 본문의 것인가(§5.4 #43 (I)).
 * 다른 IDE 창·파일 창·그 위에 뜬 모달에서 난 키와, 앱 안 창(스튜디오·3D)을 쓰는 중의 키는 넘긴다.
 */
export function ideCommandIsMine(e: KeyboardEvent, main: Element | null): boolean {
  if (!main) return false;
  if ((e.target as OverlayElement | null)?.closest?.('[data-shortcut-scope="dialog"]')) return false;
  const overlay = (e.target as OverlayElement | null)?.closest?.('[data-ide-overlay]') ?? null;
  if (overlay) return overlay.contains(main);
  return isInvokedByName(e) || keySurface(e.target) !== 'app-window';
}
