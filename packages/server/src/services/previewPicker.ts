import {
  PREVIEW_ALT_CAPTURE_DEFAULT,
  PREVIEW_ALT_CAPTURE_MESSAGE,
  PREVIEW_ALT_MESSAGE,
  PREVIEW_HOVER_MESSAGE,
  PREVIEW_PICK_SOURCE,
  PREVIEW_PICK_TEXT_MAX,
  previewScrollbarInjection,
  workspaceSiteInspectorScript,
  workspaceSiteControlScript,
} from '@vibisual/shared';

/**
 * §7.11 — 프리뷰 요소 집기 주입 스크립트(`iframe-proxy` 가 HTML 을 고칠 때 넣는다 — 같은 오리진이라 `webview` 가 필요 없다).
 * 메시지는 `{ source, type, … }` 꼴, `source` 표식이 있는 것만 취급한다(페이지 자신의 postMessage 와 섞이지 않게).
 * 부모 → 프리뷰: `pick-mode {on}` · `alt-capture {on}`(§7.11 (G)). 프리뷰 → 부모: `pick {payload: PreviewPickPayload}` · `pick-cancel` · `alt {down, shift}` · `hover {on}`.
 * DOM 읽기만(네트워크·저장소·쿠키 ❌), 꺼져 있으면 무동작, 켜진 동안 클릭은 소비. Alt 다리만 기본 켬(`PREVIEW_ALT_CAPTURE_DEFAULT`, 안의 앱이 Alt 를 쓰면 헤더 토글로 양보).
 * 문자열로 사는 코드라 ES5 로 쓰고, 이스케이프가 필요한 이름은 선택자에 넣지 않는다(`nth-of-type` 경로).
 */
export function buildPreviewPickerScript(proxyBase: string, target: string): string {
  const lines = [
    '<script>',
    '(function(){',
    '  if (window.__vibisualPicker) return;',
    '  window.__vibisualPicker = true;',
    `  var SRC = ${JSON.stringify(PREVIEW_PICK_SOURCE)};`,
    `  var BASE = ${JSON.stringify(proxyBase)};`,
    `  var TARGET = ${JSON.stringify(target)};`,
    `  var TEXT_MAX = ${PREVIEW_PICK_TEXT_MAX};`,
    `  var ALT = ${JSON.stringify(PREVIEW_ALT_MESSAGE)}, ALT_CAP = ${JSON.stringify(PREVIEW_ALT_CAPTURE_MESSAGE)};`,
    `  var altOn = ${PREVIEW_ALT_CAPTURE_DEFAULT ? 'true' : 'false'}, altDown = false;`,
    `  var HOVER = ${JSON.stringify(PREVIEW_HOVER_MESSAGE)};`,
    '  var hoverIn = false;',
    '  var on = false, box = null;',
    '  function simpleName(s){ return /^[A-Za-z][A-Za-z0-9_-]*$/.test(s); }',
    '  function pageUrl(){',
    '    var p = location.pathname || "/";',
    '    if (p.indexOf(BASE) === 0) p = p.slice(BASE.length) || "/";',
    '    return (location.protocol === "https:" ? "https://" : "http://") + TARGET + p + (location.search || "");',
    '  }',
    '  function ensureBox(){',
    '    if (box && box.parentNode) return box;',
    '    box = document.createElement("div");',
    '    box.setAttribute("data-vibisual-pick", "1");',
    '    box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #3B82F6;background:rgba(59,130,246,0.16);border-radius:2px;display:none";',
    '    (document.body || document.documentElement).appendChild(box);',
    '    return box;',
    '  }',
    '  function place(el){',
    '    var r = el.getBoundingClientRect(); var b = ensureBox();',
    '    b.style.left = r.left + "px"; b.style.top = r.top + "px";',
    '    b.style.width = r.width + "px"; b.style.height = r.height + "px"; b.style.display = "block";',
    '  }',
    '  function hide(){ if (box) box.style.display = "none"; }',
    '  function classesOf(el){',
    '    var raw = (el.getAttribute && el.getAttribute("class")) || "";',
    '    return raw.split(/\\s+/).filter(function(c){ return c !== ""; });',
    '  }',
    '  function typeIndex(el){',
    '    var p = el.parentElement; if (!p) return 0;',
    '    var same = 0, i;',
    '    for (i = 0; i < p.children.length; i++) {',
    '      var c = p.children[i];',
    '      if (c === el) return same;',
    '      if (c.tagName === el.tagName) same++;',
    '    }',
    '    return same;',
    '  }',
    '  function selectorFor(el){',
    '    var parts = [], node = el, depth = 0;',
    '    while (node && node.nodeType === 1 && depth < 6) {',
    '      var tag = String(node.tagName).toLowerCase();',
    '      if (tag === "html" || tag === "body") break;',
    '      var testId = node.getAttribute ? node.getAttribute("data-testid") : null;',
    '      if (testId) { parts.unshift(tag + "[data-testid=" + JSON.stringify(testId) + "]"); break; }',
    '      if (node.id && simpleName(node.id)) { parts.unshift("#" + node.id); break; }',
    '      var part = tag;',
    '      var cls = classesOf(node).filter(simpleName).slice(0, 2);',
    '      if (cls.length) part += "." + cls.join(".");',
    '      var idx = typeIndex(node);',
    '      if (idx > 0) part += ":nth-of-type(" + (idx + 1) + ")";',
    '      parts.unshift(part);',
    '      node = node.parentElement; depth++;',
    '    }',
    '    return parts.join(" > ");',
    '  }',
    '  function payloadFor(el){',
    '    var r = el.getBoundingClientRect();',
    '    var text = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();',
    '    var testId = el.getAttribute ? el.getAttribute("data-testid") : null;',
    '    var out = {',
    '      selector: selectorFor(el),',
    '      tagName: String(el.tagName).toLowerCase(),',
    '      classes: classesOf(el),',
    '      textSnippet: text.length > TEXT_MAX ? text.slice(0, TEXT_MAX) : text,',
    '      rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },',
    '      pageUrl: pageUrl()',
    '    };',
    '    if (el.id) out.id = el.id;',
    '    if (testId) out.testId = testId;',
    '    return out;',
    '  }',
    '  function post(msg){ try { parent.postMessage(msg, "*"); } catch (e) {} }',
    '  function setMode(v){',
    '    on = !!v;',
    '    if (!on) hide();',
    '    try { document.documentElement.style.cursor = on ? "crosshair" : ""; } catch (e) {}',
    '  }',
    '  function onMove(e){ if (!on) return; var el = e.target; if (!el || el.nodeType !== 1 || el === box) return; place(el); }',
    '  function onClick(e){',
    '    if (!on) return;',
    '    var el = e.target; if (!el || el.nodeType !== 1) return;',
    '    e.preventDefault(); e.stopPropagation();',
    '    post({ source: SRC, type: "pick", payload: payloadFor(el) });',
    '    setMode(false);',
    '  }',
    '  function onKey(e){',
    '    if (!on) return;',
    '    if (e.key === "Escape" || e.keyCode === 27) { setMode(false); post({ source: SRC, type: "pick-cancel" }); }',
    '  }',
    // §7.11 (G) Alt 다리 — 이 페이지에 포커스가 있으면 Alt 가 부모에 안 가서 여기서 잡아 넘긴다. 부모가 포커스를 되가져가 이어지는 뗌·휠·클릭은 부모가 받는다.
    '  function isAlt(e){ return e.key === "Alt" || e.keyCode === 18; }',
    '  function onAltDown(e){',
    '    if (!altOn || !isAlt(e)) return;',
    // 우리 것이 강제 — 페이지가 자기 Alt 단축키로 쓰지 못하게 여기서 끊는다(토글을 끄면 안 온다).
    '    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();',
    '    if (altDown) return;',
    '    altDown = true;',
    '    post({ source: SRC, type: ALT, down: true, shift: !!e.shiftKey });',
    '  }',
    '  function onAltUp(e){',
    '    if (!isAlt(e) || !altDown) return;',
    '    altDown = false;',
    '    if (!altOn) return;',
    // 부모가 포커스를 가져갔으면 이 뗌은 오지 않는다 — 안 왔을 때를 위한 길이라 부모도 자기 keyup 을 본다.
    '    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();',
    '    post({ source: SRC, type: ALT, down: false, shift: false });',
    '  }',
    // 포커스를 부모에게 뺏긴 순간이 곧 이 상태다 — 여기서 뗌을 보내면 방금 켠 인스펙터가 즉시 꺼진다.
    // 그러니 **보내지 않고 눌림만 푼다**(다음 Alt 가 다시 신고될 수 있게).
    '  function onBlur(){ altDown = false; }',
    // §7.16 마우스 다리 — 프레임에 든 마우스는 부모가 못 받아 상자의 `:hover` 가 안 선다. 들고 남이 바뀔 때만 알린다(`mouseover` 는 수없이 온다).
    '  function setHover(v){ if (hoverIn === v) return; hoverIn = v; post({ source: SRC, type: HOVER, on: v }); }',
    '  function onOver(){ setHover(true); }',
    // `relatedTarget` 이 남아 있으면 아직 이 문서 안에서 옮겨 다니는 중이다 — 나간 것은 비었을 때뿐.
    '  function onOut(e){ if (!e || !e.relatedTarget) setHover(false); }',
    '  window.addEventListener("message", function(e){',
    '    var d = e.data;',
    '    if (!d || d.source !== SRC) return;',
    '    if (d.type === "pick-mode") setMode(!!d.on);',
    '    else if (d.type === ALT_CAP) altOn = !!d.on;',
    '  });',
    '  document.addEventListener("mousemove", onMove, true);',
    '  document.addEventListener("mouseover", onOver, true);',
    '  document.addEventListener("mouseout", onOut, true);',
    '  document.addEventListener("click", onClick, true);',
    '  document.addEventListener("keydown", onAltDown, true);',
    '  document.addEventListener("keyup", onAltUp, true);',
    '  document.addEventListener("keydown", onKey, true);',
    '  window.addEventListener("blur", onBlur);',
    '  window.addEventListener("scroll", hide, true);',
    '})();',
    '</script>',
  ];
  return lines.join('\n');
}

/**
 * §7.11 (G) — 프록시가 `</body>` 앞에 넣는 조각 한 벌(한쪽만 빠뜨리지 않게 묶는다). ① picker: Alt 를 부모에게 넘긴다
 * ② `workspaceSiteInspectorScript()`: 좌표 질문에 요소를 답한다(§5.5 #17-27 ⑮ (i)) — 없으면 패키지 앱(`vibproxy://`)은 `contentDocument` 를 못 읽어 강조할 상자가 없다.
 * ③ `previewScrollbarInjection()`: 안쪽 스크롤바 톤(부모 CSS 는 iframe 을 못 넘는다) — 문서 맨 뒤라 페이지 기본값을 덮는다.
 */
export function buildPreviewInjectionTail(proxyBase: string, target: string): string {
  return buildPreviewPickerScript(proxyBase, target)
    + workspaceSiteInspectorScript()
    // §5.5 #17-27 ⑱ (j) ⑤ — 프록시로 연 로컬 페이지도 웹 탭 [AI 조작] 대상이다. 부모가 부르기 전에는 콘솔 버퍼만 채운다.
    + workspaceSiteControlScript()
    + previewScrollbarInjection();
}
