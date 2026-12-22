/** 서버에 하나씩만 있는 중계 — 경로 묶음과 desktop main 이 같은 것을 쓴다. */
import { PreviewControlBroker } from './previewControlBroker.js';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from './projectGraphManager.js';
import { FolderContextMenuService } from './folderContextMenuService.js';

/** §5.5 #17-27 ⑮ (i) — 웹 페이지 판 조작 중계(판 신고 + 요청/응답). 메모리만 — 영속화 ❌. */
export const previewControlBroker = new PreviewControlBroker(broadcast);
/** §4 폴더 우클릭으로 프로젝트 열기 — desktop main 이 OS 메뉴를 적고(바람), 적은 결과를 돌려준다(상태 → 옵션창). */
export const folderContextMenu = new FolderContextMenuService(() => graphManager.getUiLocale());
