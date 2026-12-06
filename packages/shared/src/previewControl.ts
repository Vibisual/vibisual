// §5.5 #17-27 ⑮ (i) — 에이전트가 IDE 웹 페이지 판을 직접 읽고 누른다. 통로는 MCP 가 아니라 loopback `POST /api/preview-control`(§10).
import { AGENT_AUTH_POSIX, agentPowershellRequest, type AgentRuleShell } from './agentRuleShell.js';
import { pathKey, type PlatformName } from './pathCase.js';

/** 에이전트가 부르는 창구 · 화면이 쓰는 두 창구(신고·응답 — loopback 유입은 서버가 거절한다). */
export const PREVIEW_CONTROL_PATH = '/api/preview-control';
export const PREVIEW_CONTROL_PRESENCE_PATH = '/api/preview-control/presence';
export const PREVIEW_CONTROL_REPLY_PATH = '/api/preview-control/reply';

/** 서버가 판의 답을 기다리는 한도. 화면 쪽 페이지 대기(`PREVIEW_CONTROL_PAGE_TIMEOUT_MS`)보다 길어야 화면이 먼저 사유를 적어 보낸다. */
export const PREVIEW_CONTROL_TIMEOUT_MS = 8_000;
export const PREVIEW_CONTROL_PAGE_TIMEOUT_MS = 6_000;
/** 판 신고 주기와 수명 — 창이 신고 없이 사라져도(강제 종료) 수명이 지나면 목록에서 빠진다. */
export const PREVIEW_CONTROL_HEARTBEAT_MS = 30_000;
export const PREVIEW_CONTROL_PRESENCE_TTL_MS = 75_000;
/** 창 하나가 신고할 수 있는 판 수 · `snapshot` 한 번에 싣는 요소 수 · `type` 한 번의 글자 수. */
export const PREVIEW_CONTROL_PRESENCE_MAX = 16;
export const PREVIEW_CONTROL_SNAPSHOT_MAX = 300;
export const PREVIEW_CONTROL_TEXT_MAX = 4_000;
/** 페이지 콘솔 버퍼(건) · 한 건 글자 수. */
export const PREVIEW_CONTROL_LOG_MAX = 100;
/** 판 위 [AI 조작] 토글의 클라 로컬 키 — 기본은 끔이고 `'on'` 한 낱말만 켬으로 읽는다(켜기 전에는 AI 가 판을 모른다 — 0토큰). */
export const PREVIEW_AGENT_CONTROL_STORAGE_KEY = 'vibisual:preview:agentControl';

/** 부모 → 페이지 · 페이지 → 부모 메시지 표식. 표식이 없는 메시지는 양쪽 다 무시한다. */
export const PREVIEW_CONTROL_REQUEST = '__vibisualSiteControl';
export const PREVIEW_CONTROL_RESULT = '__vibisualSiteControlled';

export const PREVIEW_CONTROL_ACTIONS = ['status', 'snapshot', 'click', 'type', 'press', 'scroll', 'console', 'reload'] as const;
export type PreviewControlAction = (typeof PREVIEW_CONTROL_ACTIONS)[number];

/** 페이지에 넘기는 인자 — 동작마다 쓰는 칸만 남긴다. */
export interface PreviewControlArgs {
  ref?: number;
  text?: string;
  clear?: boolean;
  submit?: boolean;
  key?: string;
  dy?: number;
}

export type PreviewControlErrorCode =
  | 'no-preview' | 'disabled' | 'timeout' | 'bad-ref' | 'bad-args' | 'no-bridge' | 'page-error';

/** 서버 → 화면(`preview_control_request`). 그 창(`clientId`)의 그 판(`previewId`)만 일한다. */
export interface PreviewControlRequest {
  requestId: string;
  clientId: string;
  previewId: string;
  action: Exclude<PreviewControlAction, 'status'>;
  args: PreviewControlArgs;
  agentId: string;
}

/** 화면 → 서버. `text` 는 에이전트에게 그대로 돌려줄 평문이다. */
export interface PreviewControlReply {
  requestId: string;
  ok: boolean;
  text: string;
  error?: PreviewControlErrorCode;
}

/** 창이 신고하는 판 하나. */
export interface PreviewPresenceEntry {
  previewId: string;
  root: string;
  relPath: string;
  /** 지금 보는 곳(링크를 타고 옮겼으면 그 경로). 모르면 열었던 파일. */
  page: string;
  allowed: boolean;
  /** 마지막으로 쓴 시각(열림·주소 변경·조작) — 여러 판 중 고를 때 기준. */
  activeAt: number;
}

/** 서버가 들고 있는 창 하나의 신고. */
export interface PreviewPresenceClient {
  clientId: string;
  receivedAt: number;
  previews: PreviewPresenceEntry[];
}

export interface PreviewPresenceTarget extends PreviewPresenceEntry {
  clientId: string;
}

type NormalizedInput =
  | { ok: true; action: PreviewControlAction; args: PreviewControlArgs }
  | { ok: false; message: string };

const KEY_PATTERN = /^[A-Za-z0-9 ]$|^(Enter|Escape|Tab|Backspace|Delete|Space|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown)$/;

function readRef(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return v;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return undefined;
}

/** 에이전트 본문 → 동작·인자. 사유 글은 그대로 에이전트에게 돌아가므로 고칠 방법을 함께 적는다. */
export function normalizePreviewControlInput(body: unknown): NormalizedInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const action = typeof b.action === 'string' ? b.action.trim() : '';
  if (!(PREVIEW_CONTROL_ACTIONS as readonly string[]).includes(action)) {
    return { ok: false, message: `action must be one of: ${PREVIEW_CONTROL_ACTIONS.join(', ')}` };
  }
  const act = action as PreviewControlAction;
  const ref = readRef(b.ref);
  const needsRef = act === 'click' || act === 'type';
  if (needsRef && ref === undefined) return { ok: false, message: `${act} needs "ref" (a number from snapshot)` };
  const args: PreviewControlArgs = {};
  if (ref !== undefined && (needsRef || act === 'scroll' || act === 'press')) args.ref = ref;
  if (act === 'type') {
    if (typeof b.text !== 'string') return { ok: false, message: 'type needs "text"' };
    if (b.text.length > PREVIEW_CONTROL_TEXT_MAX) return { ok: false, message: `text is longer than ${PREVIEW_CONTROL_TEXT_MAX}` };
    args.text = b.text;
    if (b.clear === true) args.clear = true;
    if (b.submit === true) args.submit = true;
  }
  if (act === 'press') {
    const key = typeof b.key === 'string' ? b.key : '';
    if (!KEY_PATTERN.test(key)) return { ok: false, message: 'press needs "key": one character or Enter/Escape/Tab/Backspace/Delete/Space/Arrow*/Home/End/PageUp/PageDown' };
    args.key = key === 'Space' ? ' ' : key;
  }
  if (act === 'scroll' && args.ref === undefined && typeof b.dy === 'number' && Number.isFinite(b.dy)) {
    args.dy = Math.max(-100_000, Math.min(100_000, Math.round(b.dy)));
  }
  return { ok: true, action: act, args };
}

/** 화면이 보낸 신고 한 건을 믿을 수 있는 모양으로만 남긴다(모양이 틀린 판은 버린다). */
export function normalizePreviewPresence(raw: unknown): PreviewPresenceEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: PreviewPresenceEntry[] = [];
  for (const item of raw) {
    if (out.length >= PREVIEW_CONTROL_PRESENCE_MAX) break;
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    if (typeof r.previewId !== 'string' || !r.previewId || typeof r.root !== 'string' || !r.root
      || typeof r.relPath !== 'string' || !r.relPath) continue;
    out.push({
      previewId: r.previewId.slice(0, 80),
      root: r.root,
      relPath: r.relPath,
      page: typeof r.page === 'string' && r.page ? r.page.slice(0, 500) : r.relPath,
      allowed: r.allowed !== false,
      activeAt: typeof r.activeAt === 'number' && Number.isFinite(r.activeAt) ? r.activeAt : 0,
    });
  }
  return out;
}

/** 그 프로젝트 루트에 떠 있는 판 — 최근에 쓴 것부터. 수명이 지난 창의 신고는 없는 것으로 본다. */
export function previewTargetsForRoot(
  clients: Iterable<PreviewPresenceClient>,
  root: string,
  platform: PlatformName,
  now: number,
): PreviewPresenceTarget[] {
  const want = pathKey(root, platform);
  const out: PreviewPresenceTarget[] = [];
  for (const c of clients) {
    if (now - c.receivedAt > PREVIEW_CONTROL_PRESENCE_TTL_MS) continue;
    for (const p of c.previews) {
      if (pathKey(p.root, platform) === want) out.push({ ...p, clientId: c.clientId });
    }
  }
  return out.sort((a, b) => b.activeAt - a.activeAt);
}

/** `status` 의 답이자 턴 앞 한 줄의 몸. 판이 없으면 빈 문자열. */
export function describePreviewTargets(targets: readonly PreviewPresenceTarget[]): string {
  // 서버가 실제로 고르는 판(켠 판 중 가장 최근)에만 표시한다.
  const chosen = targets.find((t) => t.allowed);
  return targets
    .map((t) => `- ${t.page}${t.page !== t.relPath ? ` (opened: ${t.relPath})` : ''}${t.allowed ? '' : ' — AI control is OFF (user switch)'}${t === chosen ? ' ← target' : ''}`)
    .join('\n');
}

/** [AI 조작] 을 켠 판이 있는 턴에만 붙는 한 줄(턴 메시지). 호출부가 켠 판만 넘긴다 — 꺼진 판은 AI 가 모른다. */
export function buildPreviewPresenceTurnLine(targets: readonly PreviewPresenceTarget[]): string {
  if (targets.length === 0) return '';
  return `\n\n# 열린 웹 페이지 (IDE 웹 페이지 판 — 조작 가능)\n${describePreviewTargets(targets)}`;
}

/**
 * 에이전트에게 싣는 사용법 — 사용자가 [AI 조작] 을 켠 판이 생긴 턴에 대화당 한 번(호출부가 지문으로 거른다). 같은 입력이면 같은 글이어야 지문이 맞는다.
 * 토큰·주소는 스폰 env 에 있어 여기에 박지 않는다.
 */
export function buildPreviewControlRule(agentId: string, subAgentId: string, shell: AgentRuleShell = 'posix'): string {
  const sample = JSON.stringify({ agentId, subAgentId, action: 'snapshot' });
  const request = shell === 'powershell'
    ? agentPowershellRequest({ serverBase: '', endpoint: PREVIEW_CONTROL_PATH, body: sample, after: ['$Response'] })
    : `\`\`\`bash
curl -s -X POST "\${VIBISUAL_BASE}${PREVIEW_CONTROL_PATH}" -H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}" \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
${sample}
JSON
\`\`\``;
  return `

# IDE 웹 페이지 판 조작 (화면을 직접 보고 누른다)
사용자가 Vibisual IDE 의 "웹 페이지" 판에서 [AI 조작] 을 켰다. 너는 그 화면을 읽고 누르고 입력할 수 있고, 사용자는 네가 누르는 장면을 그 판에서 본다.
이 안내는 대화에 한 번만 온다. 이후 턴 앞에 "# 열린 웹 페이지" 줄이 있을 때만 쓴다(그 줄이 없으면 판이 닫혔거나 사용자가 껐다 — 부르지 마라).

${request}
- action 과 칸: \`snapshot\` · \`click\` {ref} · \`type\` {ref, text, clear?, submit?} · \`press\` {key, ref?} · \`scroll\` {ref | dy} · \`console\` · \`reload\` · \`status\`. 답은 평문이다.
- 순서: \`snapshot\` 으로 요소 번호 \`[n]\` 을 받고 → 조작 → 다시 \`snapshot\`·\`console\` 로 결과를 확인한다. 번호는 snapshot 마다 새로 매겨진다(옛 번호를 쓰지 마라).
- UI 를 고친 뒤 확인할 때·사용자가 눌러 보라고 할 때 쓴다. 누르기 전에 무엇을 누를지 한 줄 말해라. 결제·삭제·바깥 전송처럼 되돌릴 수 없는 동작은 사용자 승인 뒤에만.
- 403(사용자가 [AI 조작] 을 껐다)이면 다시 시도하지 말고 알려라. 클릭·입력은 스크립트 이벤트라 드래그·붙여넣기 같은 진짜 입력 전용 동작은 안 된다.`;
}

/**
 * 페이지 안 손. 부모(우리 창)가 보낸 메시지만 듣고, 부모가 부르지 않으면 콘솔 버퍼를 채우는 일 말고는 아무것도 하지 않는다.
 * 콘솔·오류를 받아 두는 것은 `console` 동작이 그 페이지가 뜬 뒤부터의 것을 읽어야 해서다 — 그래서 `<head>` 바로 뒤(가장 먼저)에 선다.
 */
export function workspaceSiteControlScript(): string {
  return `<script>${previewControlBootstrap()}</script>`;
}

/** 조각 본문(태그 없이). 두 번 돌아도 한 번만 선다 — 웹뷰는 문서마다 이것을 실행해 세운다(⑱ (j) ⑤). */
export function previewControlBootstrap(): string {
  const consts = [
    `var REQ=${JSON.stringify(PREVIEW_CONTROL_REQUEST)},RES=${JSON.stringify(PREVIEW_CONTROL_RESULT)};`,
    `var MAX=${PREVIEW_CONTROL_SNAPSHOT_MAX},LOG_MAX=${PREVIEW_CONTROL_LOG_MAX};`,
  ].join('');
  return `(function(){${consts}${CONTROL_BODY}})();`;
}

/**
 * 웹뷰(인터넷 페이지)용 — 부모가 메시지를 보낼 길이 없어 `webview.executeJavaScript` 로 조각을 세우고 바로 부른다.
 * 마지막 식의 값(`{ok,text,error}`)이 그대로 돌아온다. 페이지가 이 함수를 바꿔치기할 수는 있다 — 답은 그 페이지가 보여 준 것일 뿐이다.
 */
export function previewControlExecScript(req: { action: string; args: PreviewControlArgs }): string {
  const payload = JSON.stringify({ action: req.action, args: req.args });
  return `${previewControlBootstrap()}(function(){var f=window.__vibisualControlRun;`
    + `return typeof f==="function"?f(${payload}):{ok:false,error:"no-bridge",text:"helper script did not start on this page"};})();`;
}

// 스크립트 본문 — `${` 를 쓰지 않는다(템플릿 보간과 겹친다). ES2017 이하 문법만(오래된 페이지 CSP·파서와 무관하게 돌게).
const CONTROL_BODY = String.raw`
if(window.__vibisualControl) return; window.__vibisualControl=1;
var refs=[],logs=[],seq=0;
function clip(s,n){s=String(s==null?"":s).replace(/\s+/g," ").trim();return s.length>n?s.slice(0,n)+"…":s}
function push(level,args){try{var parts=[];for(var i=0;i<args.length;i++){var a=args[i];if(a&&a.message&&a.name)parts.push(a.name+": "+a.message);else if(a&&typeof a==="object"){try{parts.push(JSON.stringify(a))}catch(e){parts.push(String(a))}}else parts.push(String(a))}logs.push({seq:++seq,level:level,text:clip(parts.join(" "),300)});if(logs.length>LOG_MAX)logs.shift()}catch(e){}}
["error","warn","log","info"].forEach(function(k){var o=console[k];if(typeof o!=="function")return;console[k]=function(){push(k,arguments);return o.apply(this,arguments)}});
addEventListener("error",function(e){if(e&&e.message)push("error",[e.message+(e.filename?" ("+String(e.filename).split("/").pop()+":"+e.lineno+")":"")])});
addEventListener("unhandledrejection",function(e){var r=e&&e.reason;push("error",["Unhandled rejection: "+(r&&r.message?r.message:String(r))])});
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,HEAD:1,META:1,LINK:1,IFRAME:1};
var TEXTY={H1:1,H2:1,H3:1,H4:1,H5:1,H6:1,P:1,LI:1,TD:1,TH:1,LABEL:1,SPAN:1,DIV:1,STRONG:1,EM:1,B:1,SMALL:1,PRE:1,CODE:1,DT:1,DD:1,FIGCAPTION:1,CAPTION:1,LEGEND:1,BLOCKQUOTE:1};
var ROLE=/^(button|link|checkbox|radio|tab|menuitem|switch|option|textbox|combobox|slider|searchbox)$/;
function attr(el,n){try{return el.getAttribute(n)}catch(e){return null}}
function shown(el){var r=el.getBoundingClientRect();if(r.width<1||r.height<1)return false;var s=getComputedStyle(el);return s.visibility!=="hidden"&&s.display!=="none"&&s.opacity!=="0"}
function interactive(el){var t=el.tagName;if(t==="A")return attr(el,"href")!==null||attr(el,"onclick")!==null;if(t==="BUTTON"||t==="INPUT"||t==="SELECT"||t==="TEXTAREA"||t==="SUMMARY")return true;var role=attr(el,"role");if(role&&ROLE.test(role))return true;if(el.isContentEditable&&!(el.parentElement&&el.parentElement.isContentEditable))return true;if(attr(el,"onclick")!==null)return true;var ti=attr(el,"tabindex");return ti!==null&&ti!=="-1"}
function ownText(el){var s="";for(var n=el.firstChild;n;n=n.nextSibling)if(n.nodeType===3)s+=n.nodeValue;return clip(s,100)}
function label(el){return clip(attr(el,"aria-label")||el.innerText||el.textContent||attr(el,"placeholder")||attr(el,"title")||attr(el,"alt")||attr(el,"name")||"",80)}
function describe(el){var t=el.tagName.toLowerCase(),out=t,role=attr(el,"role");
 if(t==="input"){var ty=(attr(el,"type")||"text").toLowerCase();out+="[type="+ty+"]";var nm=clip(attr(el,"aria-label")||attr(el,"placeholder")||attr(el,"name")||attr(el,"id")||"",60);if(nm)out+=' "'+nm+'"';if(ty==="checkbox"||ty==="radio"){if(el.checked)out+=" checked"}else if(ty!=="password"&&el.value)out+=' value="'+clip(el.value,80)+'"'}
 else if(t==="textarea"){var tn=clip(attr(el,"aria-label")||attr(el,"placeholder")||attr(el,"name")||"",60);if(tn)out+=' "'+tn+'"';if(el.value)out+=' value="'+clip(el.value,80)+'"'}
 else if(t==="select"){var o=el.options&&el.options[el.selectedIndex];out+=' value="'+clip(o?o.text:"",60)+'" options='+(el.options?el.options.length:0)}
 else{if(role)out+="[role="+role+"]";var l=label(el);if(l)out+=' "'+l+'"';if(t==="a"&&attr(el,"href"))out+=" href="+clip(attr(el,"href"),80)}
 if(el.disabled||attr(el,"aria-disabled")==="true")out+=" disabled";if(document.activeElement===el)out+=" focused";return out}
function snapshot(){refs=[];var lines=[],cut=false,walked=0;
 function walk(el,depth,inside){if(cut||walked++>8000)return;if(SKIP[el.tagName])return;
  var body=el.tagName==="BODY",vis=!body&&shown(el);if(!body&&!vis&&getComputedStyle(el).display==="none")return;
  var take=false,inter=false;if(vis){inter=interactive(el);take=inter||(!inside&&TEXTY[el.tagName]&&ownText(el)!=="")||el.tagName==="IMG"}
  if(take){if(refs.length>=MAX){cut=true;return}var n=refs.length;refs.push(el);var pad=new Array(Math.min(depth,8)+1).join("  ");
   lines.push(pad+"["+n+"] "+(inter||el.tagName==="IMG"?describe(el):el.tagName.toLowerCase()+' "'+ownText(el)+'"'))}
  if(el.tagName==="SVG"||el.tagName==="svg"||el.tagName==="SELECT")return;
  for(var c=el.firstElementChild;c;c=c.nextElementSibling)walk(c,take?depth+1:depth,inside||inter)}
 if(document.body)walk(document.body,0,false);
 var maxY=Math.max(0,document.documentElement.scrollHeight-innerHeight);
 var head="title: "+clip(document.title,120)+"\nurl: "+location.pathname+location.search+location.hash+"\nviewport: "+innerWidth+"x"+innerHeight+" scrollY: "+Math.round(scrollY)+"/"+maxY+"\n";
 return head+(lines.length?lines.join("\n"):"(no visible elements)")+(cut?"\n… cut at "+MAX+" elements — scroll and snapshot again":"")}
function get(ref){var el=refs[ref];if(!el||!el.isConnected)throw{code:"bad-ref",message:"ref ["+ref+"] is gone — run snapshot again"};return el}
function flash(el){try{var r=el.getBoundingClientRect(),d=document.createElement("div");d.style.cssText="position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #f59e0b;border-radius:4px;box-shadow:0 0 0 4px rgba(245,158,11,.25);transition:opacity .4s;left:"+(r.left-3)+"px;top:"+(r.top-3)+"px;width:"+(r.width+6)+"px;height:"+(r.height+6)+"px";document.documentElement.appendChild(d);setTimeout(function(){d.style.opacity="0"},600);setTimeout(function(){if(d.parentNode)d.parentNode.removeChild(d)},1100)}catch(e){}}
function fire(el,type,x,y){var P=type.indexOf("pointer")===0&&typeof PointerEvent==="function"?PointerEvent:MouseEvent;el.dispatchEvent(new P(type,{bubbles:true,cancelable:true,composed:true,clientX:x,clientY:y,button:0,buttons:/down$/.test(type)?1:0,view:window,pointerType:"mouse",isPrimary:true}))}
function into(el){try{el.scrollIntoView({block:"center",inline:"nearest"})}catch(e){el.scrollIntoView()}}
function click(el){into(el);var r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;flash(el);fire(el,"pointerdown",x,y);fire(el,"mousedown",x,y);try{el.focus({preventScroll:true})}catch(e){}fire(el,"pointerup",x,y);fire(el,"mouseup",x,y);el.click();return "clicked: "+describe(el)}
function setVal(el,v){var proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:el.tagName==="SELECT"?HTMLSelectElement.prototype:HTMLInputElement.prototype;var d=Object.getOwnPropertyDescriptor(proto,"value");if(d&&d.set)d.set.call(el,v);else el.value=v}
function key(el,k){var o={key:k,code:k.length===1?(/[a-z]/i.test(k)?"Key"+k.toUpperCase():k===" "?"Space":""):k,bubbles:true,cancelable:true,composed:true};var go=el.dispatchEvent(new KeyboardEvent("keydown",o));if(k.length===1)el.dispatchEvent(new KeyboardEvent("keypress",o));el.dispatchEvent(new KeyboardEvent("keyup",o));return go}
function type(el,a){into(el);flash(el);try{el.focus({preventScroll:true})}catch(e){}var text=a.text||"";
 if(el.tagName==="SELECT"){var hit=-1;for(var i=0;i<el.options.length;i++){var o=el.options[i];if(o.value===text||clip(o.text,200)===clip(text,200)){hit=i;break}}if(hit<0)throw{code:"bad-args",message:"no option matches \""+clip(text,60)+"\""};setVal(el,el.options[hit].value);el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}))}
 else if(el.isContentEditable){if(a.clear)document.execCommand("selectAll",false);document.execCommand("insertText",false,text)}
 else if(el.tagName==="INPUT"||el.tagName==="TEXTAREA"){setVal(el,(a.clear?"":el.value)+text);el.dispatchEvent(new InputEvent("input",{bubbles:true,data:text,inputType:"insertText"}));el.dispatchEvent(new Event("change",{bubbles:true}))}
 else throw{code:"bad-args",message:"["+refs.indexOf(el)+"] is not editable — "+describe(el)};
 var tail="";if(a.submit){if(el.form){if(el.form.requestSubmit)el.form.requestSubmit();else el.form.submit();tail=" + form submitted"}else{key(el,"Enter");tail=" + Enter"}}
 return "typed: "+describe(el)+tail}
function scroll(a){if(a.ref!=null)into(get(a.ref));else scrollBy(0,a.dy==null?Math.round(innerHeight*0.8):a.dy);return "scrollY: "+Math.round(scrollY)+"/"+Math.max(0,document.documentElement.scrollHeight-innerHeight)}
function readLogs(){var out=logs.map(function(l){return "["+l.level+"] "+l.text});logs=[];return out.length?out.join("\n"):"(no console output since the last read)"}
function run(d){var a=d.args||{};switch(d.action){
 case "snapshot":return snapshot();
 case "click":return click(get(a.ref));
 case "type":return type(get(a.ref),a);
 case "press":{var el=a.ref!=null?get(a.ref):(document.activeElement||document.body);if(a.ref!=null){flash(el);try{el.focus({preventScroll:true})}catch(e){}}var go=key(el,a.key||"");if(go&&a.key==="Enter"&&el.form&&el.tagName==="INPUT"){if(el.form.requestSubmit)el.form.requestSubmit();else el.form.submit()}return "pressed "+JSON.stringify(a.key)+" on "+describe(el)}
 case "scroll":return scroll(a);
 case "console":return readLogs();
 default:throw{code:"bad-args",message:"unknown action "+d.action}}}
function answer(d){try{return{ok:true,text:String(run(d))}}catch(err){return{ok:false,error:err&&err.code?err.code:"page-error",text:err&&err.message?String(err.message):String(err)}}}
window.__vibisualControlRun=answer;
addEventListener("message",function(e){var d=e.data;if(!d||d[REQ]!==true)return;if(e.source!==parent)return;
 var r=answer(d),m={};m[RES]=true;m.id=d.id;m.ok=r.ok;m.text=r.text;if(r.error)m.error=r.error;
 try{parent.postMessage(m,"*")}catch(err){}});
`;
