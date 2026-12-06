const SEND_INTERVAL = 125;
const POLL_INTERVAL = 500;
const HEARTBEAT = 7000;
const FALLBACK_COLOR = '#47665c';
const fraction = (value) => Math.min(1, Math.max(0, value));
const color = (value) => /^#[\da-f]{6}$/i.test(value) ? value : FALLBACK_COLOR;
const idle = () => ({ activity: 'view', anchor: null, x: null, y: null });
const pointerBounds = el => (el.querySelector('.code-text') ?? el).getBoundingClientRect();

function makePointer(login) {
  const wrap = document.createElement('div');
  wrap.className = 'remote-pointer';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 17 21');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', 'M1 1.5 15.2 11l-6.1 1.3-2.7 6.1z');
  svg.append(path);
  const name = document.createElement('span');
  name.className = 'pointer-name';
  name.textContent = login;
  wrap.append(svg, name);
  return wrap;
}

export function startPresence({ root, people, count, overlay, viewer, anchors, request, fail, t, signal }) {
  const cursors = new Map();
  const highlighted = new Set();
  const listen = { signal, passive: true };
  let latest = idle();
  let pointer = null;
  let selected = null;
  let participants = [];
  let lastList = '';
  let lastSent = '';
  let lastTime = -Infinity;
  let sending = false;
  let sendTimer;
  let pollTimer;
  let frame = 0;
  const keys = [...anchors.keys()];
  let focusAnchor = anchors.get(keys[0])?.element;
  if (focusAnchor) focusAnchor.tabIndex = 0;
  root.style.setProperty('--self', color(viewer.color));

  function select(el) {
    if (focusAnchor) { focusAnchor.tabIndex = -1; delete focusAnchor.dataset.selected; }
    focusAnchor = el;
    selected = el?.dataset.anchor ?? null;
    if (el) { el.tabIndex = 0; el.dataset.selected = ''; }
  }

  function draw() {
    frame = 0;
    for (const element of highlighted) {
      delete element.dataset.active;
      element.style.removeProperty('--member');
    }
    highlighted.clear();
    for (const p of participants) {
      const anchor = anchors.get(p.anchor)?.element;
      const el = cursors.get(p.id);
      el.hidden = true;
      if (!anchor) continue;
      if (p.activity === 'inspect') {
        anchor.dataset.active = '';
        anchor.style.setProperty('--member', color(p.color));
        highlighted.add(anchor);
      }
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const rect = pointerBounds(anchor);
      const x = rect.left + fraction(p.x) * rect.width;
      const y = rect.top + fraction(p.y) * rect.height;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      if (!anchor.contains(document.elementFromPoint(x, y))) continue;
      el.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      el.style.setProperty('--member', color(p.color));
      el.lastElementChild.classList.toggle('flip', x > innerWidth - 100);
      el.lastElementChild.classList.toggle('below', y < 28);
      el.hidden = false;
    }
  }

  function paint() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function roster() {
    const rows = [{ ...viewer, ...latest }, ...participants];
    const key = JSON.stringify(rows.map((p) => [p.id, p.login, p.color, p.anchor, p.activity]));
    if (key === lastList) return;
    lastList = key;
    count.textContent = String(rows.length);
    const items = rows.map((p) => {
      const li = document.createElement('li');
      li.style.setProperty('--member', color(p.color));
      const box = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = p.id === viewer.id ? t('self', { user: p.login }) : p.login;
      const activity = document.createElement('small');
      const anchor = anchors.get(p.anchor);
      activity.textContent = anchor ? t(p.activity === 'inspect' ? 'inspectLine' : 'viewLine', {
        where: anchor.label || t('snapshot'), line: anchor.line,
      }) : t('view');
      box.append(name, activity);
      li.append(box);
      return li;
    });
    people.replaceChildren(...items);
  }

  async function send() {
    sendTimer = undefined;
    if (sending || signal.aborted) return;
    const value = JSON.stringify(latest);
    if (value === lastSent && performance.now() - lastTime < HEARTBEAT) return;
    lastTime = performance.now();
    sending = true;
    try {
      await request('/presence', latest);
      lastSent = value;
    } catch (err) { if (!signal.aborted) fail(err); }
    finally {
      sending = false;
      if (!signal.aborted && JSON.stringify(latest) !== value) queue();
    }
  }
  function queue() {
    if (!sending && sendTimer === undefined && !signal.aborted) {
      sendTimer = setTimeout(send, Math.max(0, SEND_INTERVAL - (performance.now() - lastTime)));
    }
  }
  function update(target) {
    const el = target?.closest('[data-anchor]');
    latest = idle();
    if (el && root.contains(el)) {
      const rect = pointerBounds(el);
      latest = { activity: selected === el.dataset.anchor ? 'inspect' : 'view', anchor: el.dataset.anchor,
        x: pointer ? fraction((pointer.x - rect.left) / Math.max(1, rect.width)) : null,
        y: pointer ? fraction((pointer.y - rect.top) / Math.max(1, rect.height)) : null };
    }
    roster();
    queue();
  }
  function move(event) { pointer = { x: event.clientX, y: event.clientY }; update(event.target); }
  function clearPointer() { pointer = null; update(null); }
  root.addEventListener('pointermove', move, listen);
  root.addEventListener('pointerdown', event => {
    const el = event.target.closest('[data-anchor]');
    if (el) select(el);
    move(event);
  }, listen);
  root.addEventListener('pointerleave', clearPointer, listen);
  root.addEventListener('pointercancel', clearPointer, listen);
  document.addEventListener('selectionchange', () => {
    const selection = document.getSelection();
    const el = selection?.focusNode?.parentElement?.closest('[data-anchor]');
    if (el && root.contains(el) && !selection.isCollapsed) {
      select(el);
      pointer = null;
      update(el);
    }
  }, listen);
  root.addEventListener('keydown', event => {
    const el = event.target.closest('[data-anchor]');
    if (!el || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    const offset = { ArrowUp: -1, ArrowDown: 1, Enter: 0 }[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const next = keys[keys.indexOf(el.dataset.anchor) + offset];
    const target = anchors.get(next)?.element ?? el;
    select(target);
    target.focus();
    pointer = null;
    update(target);
  }, { signal });
  function layout() { if (pointer) update(document.elementFromPoint(pointer.x, pointer.y)); paint(); }
  window.addEventListener('resize', layout, listen);
  document.addEventListener('scroll', layout, { ...listen, capture: true });

  async function poll() {
    try {
      const data = await request('/presence');
      if (signal.aborted) return;
      participants = data.participants.filter(p => p.id !== viewer.id);
      const ids = new Set(participants.map(p => p.id));
      for (const [id, el] of cursors) {
        if (!ids.has(id)) { el.remove(); cursors.delete(id); }
      }
      for (const p of participants) {
        if (cursors.has(p.id)) continue;
        const el = makePointer(p.login);
        el.hidden = true;
        cursors.set(p.id, el);
        overlay.append(el);
      }
      roster();
      paint();
      if (performance.now() - lastTime >= HEARTBEAT) queue();
      pollTimer = setTimeout(poll, POLL_INTERVAL);
    } catch (err) { if (!signal.aborted) fail(err); }
  }
  signal.addEventListener('abort', () => {
    clearTimeout(sendTimer);
    clearTimeout(pollTimer);
    cancelAnimationFrame(frame);
    overlay.replaceChildren();
  }, { once: true });
  roster();
  queue();
  void poll();
}
