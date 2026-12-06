import { t, locale } from './messages.js';
import { renderMarkdown } from './document.js';
import { startPresence } from './presence.js';

const $ = id => document.getElementById(id);
const roomPath = /^\/r\/([a-z0-9-]+)\/([a-z0-9._-]+)\/([1-9]\d*)\/([a-f0-9]{40})\/?$/i.exec(location.pathname);
const api = roomPath ? '/api' + roomPath[0].replace(/\/$/, '') : '';
const refreshMs = 45000;
const states = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', COMMENTED: 'commented', DISMISSED: 'dismissed', PENDING: 'pending' };
const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
let session;
let signedOut = false;
let signingOut = false;

document.documentElement.lang = locale;
document.title = t('room') + ' · Vibisual';
document.querySelectorAll('[data-msg]').forEach(el => { el.textContent = t(el.dataset.msg); });
$('evidence').setAttribute('aria-label', t('snapshot'));
$('signin').href = '/auth/login?next=' + encodeURIComponent(location.pathname);

async function json(url, body, signal, keepalive = false) {
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout, keepalive,
  });
  if (!response.ok) throw Object.assign(new Error('HTTP ' + response.status), { status: response.status });
  return response.status === 204 ? null : response.json();
}

function clearRoom(leave) {
  if (session) {
    const wasJoined = session.joined;
    session.controller.abort();
    clearTimeout(session.refresh);
    session = undefined;
    if (leave && wasJoined) void json(api + '/presence', { leave: true }, undefined, true).catch(() => {});
  }
  $('room').hidden = $('account').hidden = $('manage').hidden = $('approve').hidden = true;
  for (const id of ['evidence', 'viewer', 'repository', 'pull', 'sha', 'count', 'people', 'decisions', 'notice', 'pointers']) $(id).replaceChildren();
  for (const id of ['manage', 'pull']) $(id).removeAttribute('href');
  $('sha').removeAttribute('title');
}

function gate(title, message, action) {
  $('gate').hidden = false;
  $('gate-heading').textContent = t(title);
  $('gate-message').textContent = message ? t(message) : '';
  $('signin').hidden = action !== 'signin';
  $('retry').hidden = action !== 'retry' && action !== 'signout';
  $('retry').textContent = t(action === 'signout' ? 'signout' : 'retry');
  $('retry').onclick = action === 'signout' ? logout : openRoom;
}
function failed(error) {
  clearRoom(false);
  if (error.status === 401) gate('login', 'loginMessage', 'signin');
  else if (error.status === 403 || error.status === 404) {
    gate('denied', 'deniedMessage', 'retry');
    $('account').hidden = false;
  } else if (error.status === 409) gate('changed', 'changedMessage', 'retry');
  else gate('offline', 'offlineMessage', 'retry');
  $('gate-heading').focus({ preventScroll: true });
}

function renderDecisions(decisions) {
  const items = decisions.slice().reverse().map(decision => {
    const li = document.createElement('li');
    const name = document.createElement('strong');
    const decisionLabel = t(states[decision.state] || 'reviewed');
    name.textContent = decision.login ? decision.login + ' · ' + decisionLabel : decisionLabel;
    const info = document.createElement('small');
    const details = [];
    if (decision.actorId) details.push('GitHub ID ' + decision.actorId);
    if (decision.commit) details.push(decision.commit.slice(0, 12));
    info.append(document.createTextNode(details.join(' · ')));
    if (decision.at) {
      const time = document.createElement('time');
      time.dateTime = decision.at;
      const stamp = Date.parse(decision.at);
      time.textContent = Number.isFinite(stamp) ? date.format(stamp) : decision.at;
      info.append(time);
    }
    li.append(name, info);
    return li;
  });
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = t('noDecisions');
    items.push(li);
  }
  $('decisions').replaceChildren(...items);
}

async function refresh(state) {
  clearTimeout(state.refresh);
  const requestNumber = ++state.readCount;
  const data = await json(api, undefined, state.controller.signal);
  if (session !== state || requestNumber !== state.readCount) return;
  $('viewer').textContent = '@' + data.viewer.login;
  $('approve').hidden = !data.canApprove;
  $('manage').hidden = !data.canManageAccess;
  $('manage').href = 'https://github.com/' + roomPath[1] + '/' + roomPath[2] + '/settings/access';
  renderDecisions(data.decisions);
  if (!state.joined) {
    const anchors = renderMarkdown($('evidence'), data.markdown);
    $('repository').textContent = roomPath[1] + ' / ' + roomPath[2];
    $('pull').textContent = t('pull', { number: roomPath[3] });
    $('pull').href = 'https://github.com/' + roomPath[1] + '/' + roomPath[2] + '/pull/' + roomPath[3];
    $('sha').textContent = roomPath[4].slice(0, 12);
    $('sha').title = roomPath[4];
    $('room').hidden = $('account').hidden = false;
    $('gate').hidden = true;
    state.joined = true;
    startPresence({ root: $('evidence'), people: $('people'), count: $('count'), overlay: $('pointers'),
      viewer: data.viewer, anchors, t, signal: state.controller.signal,
      request: (path, body) => json(api + path, body, state.controller.signal),
      fail: err => { if (session === state) failed(err); } });
  }
  state.refresh = setTimeout(() => refresh(state).catch(err => { if (session === state) failed(err); }), refreshMs);
}

function openRoom() {
  if (signingOut || document.hidden) return;
  clearRoom(false);
  if (!api) { gate('denied', 'deniedMessage'); return; }
  if (signedOut) { gate('login', 'loginMessage', 'signin'); return; }
  gate('loading');
  const state = { controller: new AbortController(), joined: false, readCount: 0 };
  session = state;
  $('approve').disabled = false;
  $('approve').textContent = t('approve');
  void refresh(state).catch(err => { if (session === state) failed(err); });
}

async function logout() {
  if (signingOut) return;
  signedOut = signingOut = true;
  clearRoom(true);
  gate('loading');
  try {
    await json('/auth/logout', {});
    gate('login', 'loginMessage', 'signin');
  } catch { gate('logoutError', 'logoutMessage', 'signout'); }
  finally { signingOut = false; }
}

$('signout').onclick = logout;
$('approve').onclick = async () => {
  const state = session;
  if (!state?.joined || $('approve').disabled) return;
  $('approve').disabled = true;
  $('approve').textContent = t('approving');
  $('notice').textContent = '';
  try {
    await json(api + '/approve', {}, state.controller.signal);
    if (session === state) await refresh(state);
  } catch (err) {
    if (session !== state) return;
    if (err.status === 422) $('notice').textContent = t('rejected');
    else failed(err);
  } finally {
    if (session === state) {
      $('approve').disabled = false;
      $('approve').textContent = t('approve');
    }
  }
};

function suspend() { clearRoom(true); if (!signedOut) gate('loading'); }
document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else if (!signedOut) openRoom(); });
window.addEventListener('pagehide', suspend);
window.addEventListener('pageshow', event => { if (event.persisted && !signedOut) openRoom(); });
openRoom();
