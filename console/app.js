// Planproof review console. No framework, no build step.
// SECURITY: every value from the API (agent text, issue titles, results) is untrusted and
// is rendered with textContent only (never innerHTML). All authority lives on the server:
// the console only asks; the server authenticates, authorizes, validates and executes.

import {
  closurePreview,
  dependencyLinks,
  describeStep,
  effectGlyph,
  RISK_ORDER,
  shortHash,
  STATUS_LABEL,
  statusTone,
  timeAgo,
  verifyBundleInBrowser,
} from './lib.js';

// ---------------------------------------------------------------- DOM helpers
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    // CSP forbids inline style attributes; CSSOM assignment is allowed.
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'checked' || k === 'disabled' || k === 'value') el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const svgNS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'style') el.style.cssText = String(v);
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const app = () => document.getElementById('app');
const chip = (status, label) => h('span', { class: `chip ${statusTone(status)}` }, label ?? STATUS_LABEL[status] ?? status);
const risk = (r) => h('span', { class: `risk ${r}` }, r);
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

function toast(msg, isErr = false) {
  let t = document.querySelector('.toast');
  if (!t) document.body.append((t = h('div', { class: 'toast', role: 'status' })));
  const item = h('div', { class: isErr ? 'err' : '' }, msg);
  t.append(item);
  setTimeout(() => item.remove(), isErr ? 7000 : 3500);
}

async function copy(text, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} to clipboard`);
  } catch {
    toast('Copy failed (clipboard not available)', true);
  }
}

function hashEl(value, n = 16, label = 'Value') {
  if (!value) return h('span', { class: 'muted' }, '—');
  return h('span', { class: 'hash copy', title: `${value}\n(click to copy)`, onclick: () => copy(value, label) }, shortHash(value, n));
}

function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------- API client
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function api(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = sessionStorage.getItem('pp_csrf') || '';
  let res;
  try {
    res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'Cannot reach the Planproof server');
  }
  let json = null;
  try {
    json = await res.json();
  } catch {}
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    state.reviewer = null;
    if (location.hash !== '#/login') location.hash = '#/login';
    throw new ApiError(401, 'Your reviewer session expired. Please sign in again.');
  }
  if (!res.ok) throw new ApiError(res.status, (json && json.error) || res.statusText || 'Request failed');
  return json;
}

// ---------------------------------------------------------------- state & routing
const state = {
  reviewer: null,
  role: null, // 'reviewer' | 'viewer' (read-only judge account)
  key: null, // { fingerprint, publicKeyPem }
  selections: new Map(), // sessionId -> Set(stepIds)
  drift: new Map(), // sessionId -> last check-drift result
  explain: new Map(), // sessionId -> AI explanation text
  applying: new Set(),
  activityFilter: 'all',
  modalOpen: false,
};
let poller = null;
/** True when this screen must not offer actions: read-only account, or a recorded (historical) demonstration. */
const readOnly = (d) => state.role !== 'reviewer' || !!(d && d.recorded);
let lastRenderKey = '';

function stopPoll() {
  if (poller) clearInterval(poller);
  poller = null;
}
function poll(fn, ms) {
  stopPoll();
  poller = setInterval(() => {
    if (!state.modalOpen && document.visibilityState === 'visible') fn().catch(() => {});
  }, ms);
}

async function ensureKey() {
  if (!state.key) {
    try {
      state.key = await (await fetch('/.well-known/planproof-key.json')).json();
    } catch {
      state.key = null;
    }
  }
  return state.key;
}

async function route() {
  stopPoll();
  lastRenderKey = '';
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  await ensureKey();
  if (parts[0] === 'login') return renderLogin();
  if (!state.reviewer) {
    try {
      const me = await api('GET', '/api/me');
      state.reviewer = me.reviewer;
      state.role = me.role;
    } catch {
      return renderLogin();
    }
  }
  if (parts[0] === 'activity') return renderActivity();
  if (parts[0] === 'verify') return renderVerifyPage();
  if (parts[0] === 'sessions' && parts[1]) return renderSession(parts[1], parts[2] || 'review');
  return renderOverview();
}
window.addEventListener('hashchange', route);
// Boot exactly once. (A module script runs when readyState is already 'interactive', before
// DOMContentLoaded fires; calling route() for both rendered the login form twice, and on a slow
// connection the second render wiped what the user had already typed.)
let booted = false;
const boot = () => {
  if (booted) return;
  booted = true;
  route();
};
window.addEventListener('DOMContentLoaded', boot);
if (document.readyState !== 'loading') boot();

// ---------------------------------------------------------------- shell
function shell(title, crumbs, content, active) {
  const nav = [
    ['overview', 'Overview', '#/overview'],
    ['activity', 'Agent activity', '#/activity'],
    ['verify', 'Verify a proof', '#/verify'],
  ];
  const brand = h('div', { class: 'brand' }, logo(), h('div', {}, h('div', { class: 'brand-name' }, 'Planproof'), h('div', { class: 'brand-tag' }, 'Plan it. Approve it. Prove it.')));
  return h(
    'div',
    { class: 'shell' },
    h(
      'aside',
      { class: 'sidebar' },
      brand,
      h('nav', { class: 'nav', 'aria-label': 'Main' }, nav.map(([id, label, href]) => h('a', { href, class: active === id ? 'active' : '' }, label))),
      h(
        'div',
        { class: 'sidebar-foot' },
        h('div', {}, 'Signing key (Ed25519)'),
        h('div', { class: 'mono' }, state.key ? shortHash(state.key.fingerprint, 24) : 'unavailable'),
        h('a', { href: '/.well-known/planproof-key.pem' }, 'Download public key'),
      ),
    ),
    h(
      'div',
      { class: 'main' },
      h(
        'header',
        { class: 'topbar' },
        h('div', { class: 'crumbs' }, ...crumbs.map((c, i) => [i ? h('span', { class: 'muted' }, '/') : null, i === crumbs.length - 1 ? h('strong', {}, c) : c])),
        h(
          'div',
          { class: 'who' },
          state.role === 'viewer' ? h('span', { class: 'chip muted', title: 'Can inspect everything and verify proofs; cannot approve, reject or execute' }, 'Read-only judge account') : null,
          h('span', {}, state.role === 'viewer' ? 'Signed in as ' : 'Reviewer: ', h('strong', {}, state.reviewer || '—')),
          h('button', { class: 'btn small ghost', onclick: logout }, 'Sign out'),
        ),
      ),
      h('section', { class: 'content', id: 'content' }, title ? h('h1', {}, title) : null, content),
    ),
  );
}

function logo() {
  return s(
    'svg',
    { class: 'brand-mark', viewBox: '0 0 32 32', 'aria-hidden': 'true' },
    s('rect', { width: 32, height: 32, rx: 7, fill: '#0f1729', stroke: '#22304d' }),
    s('rect', { x: 7, y: 7, width: 18, height: 18, rx: 4, fill: 'none', stroke: '#2dd4bf', 'stroke-width': 2.2, 'stroke-dasharray': '4 3' }),
    s('path', { d: 'M11.5 16.5l3 3 6-7', fill: 'none', stroke: '#34d399', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  );
}

function mount(node) {
  app().replaceChildren(node);
}

async function logout() {
  try {
    await api('POST', '/api/auth/logout', {});
  } catch {}
  sessionStorage.removeItem('pp_csrf');
  state.reviewer = null;
  state.role = null;
  location.hash = '#/login';
}

// ---------------------------------------------------------------- login
function renderLogin() {
  const err = h('div');
  const name = h('input', { class: 'input', id: 'rv-name', autocomplete: 'username', required: true, placeholder: 'reviewer name' });
  const secret = h('input', { class: 'input', id: 'rv-secret', type: 'password', autocomplete: 'current-password', required: true, placeholder: 'ppr_… or ppv_…' });
  const submit = h('button', { class: 'btn primary', type: 'submit' }, 'Sign in');
  const form = h(
    'form',
    {
      class: 'card login',
      onsubmit: async (e) => {
        e.preventDefault();
        submit.disabled = true;
        err.replaceChildren();
        try {
          const r = await api('POST', '/api/auth/login', { reviewer: name.value.trim(), secret: secret.value });
          sessionStorage.setItem('pp_csrf', r.csrfToken);
          state.reviewer = r.reviewer;
          state.role = r.role;
          location.hash = '#/overview';
        } catch (x) {
          err.replaceChildren(h('div', { class: 'alert danger', role: 'alert' }, x.message));
        } finally {
          submit.disabled = false;
        }
      },
    },
    h(
      'div',
      { class: 'card-b' },
      h('div', { class: 'brand' }, logo(), h('div', {}, h('h1', { class: 'brand-name' }, 'Planproof'), h('div', { class: 'brand-tag' }, 'Human review console'))),
      h('p', { class: 'sub', style: 'margin:0' }, 'Planproof sits between an AI agent and GitHub. The agent can only propose changes; a human approves exactly which ones run; every result is checked against GitHub and sealed in a signed, independently verifiable proof.'),
      h('p', { class: 'muted', style: 'margin:0;font-size:12.5px' }, 'Hackathon judges: sign in with the read-only judge account provided with the submission. It can inspect everything but can never approve or execute. Agent credentials are rejected here: an AI agent can never approve its own plan.'),
      h('div', { class: 'field' }, h('label', { for: 'rv-name' }, 'Reviewer'), name),
      h('div', { class: 'field' }, h('label', { for: 'rv-secret' }, 'Secret'), secret),
      err,
      submit,
      h('div', { class: 'muted', style: 'font-size:12px' }, 'Sessions are HttpOnly + SameSite=Strict, CSRF-protected, and expire automatically.'),
    ),
  );
  mount(h('div', { class: 'login-wrap' }, form));
  name.focus();
}

// ---------------------------------------------------------------- overview
async function renderOverview() {
  const draw = async () => {
    const [o, list] = await Promise.all([api('GET', '/api/overview'), api('GET', '/api/sessions')]);
    const key = JSON.stringify([o, list]);
    if (key === lastRenderKey) return;
    lastRenderKey = key;
    const a = o.actions;
    const kpi = (label, value, tone = '') => h('div', { class: `card kpi ${tone}` }, h('div', { class: 'v' }, String(value)), h('div', { class: 'l' }, label));
    const sessions = [...list.sessions].sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1));
    const content = h(
      'div',
      {},
      h('p', { class: 'page-sub' }, 'Every number below is computed live from the Planproof server. Nothing here is sample data.'),
      h(
        'div',
        { class: 'kpis' },
        kpi('Agent sessions', o.sessions),
        kpi('Plans awaiting review', o.awaitingReview, o.awaitingReview ? 'pending-tone' : ''),
        kpi('Actions approved', a.approved),
        kpi('Actions rejected / excluded', a.rejected),
        kpi('Verified on GitHub', a.verified, a.verified ? 'ok-tone' : ''),
        kpi('Need attention', a.needsAttention, a.needsAttention ? 'alert-tone' : ''),
        kpi('Outcome unknown', a.outcomeUnknown, a.outcomeUnknown ? 'alert-tone' : ''),
        kpi('Blocked by policy', o.blockedCalls),
      ),
      h(
        'div',
        { class: 'grid two' },
        h(
          'div',
          { class: 'card' },
          h('div', { class: 'card-h' }, h('h2', {}, 'Agent plans'), h('span', { class: 'muted' }, `${sessions.length} total`)),
          sessions.length === 0
            ? h(
                'div',
                { class: 'empty' },
                h('h2', {}, 'No agent sessions yet'),
                h('div', {}, 'Connect an MCP agent to ', h('code', {}, '/mcp'), ' with an agent key (see docs/MCP_SETUP.md). Plans appear here as soon as the agent starts.'),
              )
            : h(
                'div',
                { class: 'tablewrap' },
                h(
                  'table',
                  { class: 't' },
                  h('thead', {}, h('tr', {}, h('th', {}, 'Plan'), h('th', {}, 'Agent'), h('th', {}, 'Operations'), h('th', {}, 'Status'), h('th', {}, 'Started'))),
                  h(
                    'tbody',
                    {},
                    sessions.map((x) =>
                      h(
                        'tr',
                        { class: 'clickable', onclick: () => (location.hash = `#/sessions/${x.id}/review`), tabindex: 0, onkeydown: (e) => e.key === 'Enter' && (location.hash = `#/sessions/${x.id}/review`) },
                        h('td', {}, h('div', {}, x.title, x.recorded ? h('span', { class: 'chip info', style: 'margin-left:8px', title: x.recorded.note }, 'Recorded demo · real GitHub') : null), h('div', { class: 'mono muted' }, `${x.id.slice(0, 8)} · v${x.planVersion}`)),
                        h('td', {}, x.agent || '—'),
                        h('td', {}, String(x.steps)),
                        h('td', {}, chip(x.status)),
                        h('td', { class: 'muted' }, timeAgo(x.createdAt)),
                      ),
                    ),
                  ),
                ),
              ),
        ),
        h(
          'div',
          { class: 'grid' },
          h(
            'div',
            { class: 'card' },
            h('div', { class: 'card-h' }, h('h2', {}, 'Security events'), h('a', { href: '#/activity' }, 'All activity')),
            o.securityEvents.length === 0
              ? h('div', { class: 'empty' }, 'No security events recorded.')
              : h('div', { class: 'card-b' }, o.securityEvents.map((e) => h('div', { style: 'margin-bottom:8px' }, h('div', { class: 'row' }, h('span', { class: 'chip warn plain' }, e.type), h('span', { class: 'muted' }, timeAgo(e.ts))), h('div', { class: 'muted mono', style: 'font-size:11.5px' }, `${e.agent || ''} · ${e.session.slice(0, 8)}`)))),
          ),
          h(
            'div',
            { class: 'card' },
            h('div', { class: 'card-h' }, h('h2', {}, 'Recent agent activity')),
            o.recentActivity.length === 0
              ? h('div', { class: 'empty' }, 'No activity yet.')
              : h('div', { class: 'card-b' }, o.recentActivity.slice(0, 8).map((x) => activityLine(x))),
          ),
        ),
      ),
    );
    mount(shell('Overview', ['Planproof', 'Overview'], content, 'overview'));
  };
  try {
    await draw();
  } catch (e) {
    return mountError('Overview', e);
  }
  poll(draw, 4000);
}

function kindBadge(kind) {
  if (kind === 'read') return h('span', { class: 'kind read' }, 'Read');
  if (kind === 'write') return h('span', { class: 'kind proposed', title: 'Proposed mutation: NOT executed until a human approves' }, 'Proposed');
  if (kind === 'blocked') return h('span', { class: 'kind blocked' }, 'Blocked');
  if (kind === 'virtual-read') return h('span', { class: 'kind virtual' }, 'Planned-state read');
  return h('span', { class: 'kind read' }, kind);
}

function activityLine(x) {
  return h(
    'div',
    { class: 'row', style: 'margin-bottom:8px;flex-wrap:nowrap' },
    kindBadge(x.kind),
    h('div', { style: 'min-width:0;flex:1' }, h('div', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, x.summary), h('div', { class: 'muted', style: 'font-size:12px' }, `${x.agent || '—'} · ${timeAgo(x.ts)}`)),
    chip(x.status, x.status),
  );
}

// ---------------------------------------------------------------- activity
async function renderActivity() {
  const draw = async () => {
    const { activity } = await api('GET', '/api/activity?limit=200');
    const f = state.activityFilter;
    const rows = activity.filter((x) => f === 'all' || (f === 'reads' && (x.kind === 'read' || x.kind === 'virtual-read')) || (f === 'proposed' && x.kind === 'write') || (f === 'blocked' && x.kind === 'blocked'));
    const key = JSON.stringify([f, rows]);
    if (key === lastRenderKey) return;
    lastRenderKey = key;
    const filterBtn = (id, label) => h('button', { class: f === id ? 'on' : '', 'aria-pressed': f === id, onclick: () => ((state.activityFilter = id), (lastRenderKey = ''), draw()) }, label);
    const content = h(
      'div',
      {},
      h('p', { class: 'page-sub' }, 'Chronological feed of everything agents did through Planproof. Reads ran live; proposed mutations have NOT run until a human approves them.'),
      h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter' }, filterBtn('all', 'All'), filterBtn('reads', 'Reads'), filterBtn('proposed', 'Proposed mutations'), filterBtn('blocked', 'Blocked')),
      h(
        'div',
        { class: 'card' },
        rows.length === 0
          ? h('div', { class: 'empty' }, h('h2', {}, 'Nothing here yet'), 'Agent calls appear as soon as an agent connects.')
          : h(
              'div',
              { class: 'tablewrap' },
              h(
                'table',
                { class: 't' },
                h('thead', {}, h('tr', {}, ['Time', 'Agent', 'Repository', 'Type', 'Operation', 'Target / action', 'Status', 'Plan'].map((x) => h('th', {}, x)))),
                h(
                  'tbody',
                  {},
                  rows.map((x) =>
                    h(
                      'tr',
                      {},
                      h('td', { class: 'mono', title: x.ts }, new Date(x.ts).toLocaleTimeString()),
                      h('td', {}, x.agent || '—'),
                      h('td', { class: 'mono' }, x.repo || '—'),
                      h('td', {}, kindBadge(x.kind)),
                      h('td', { class: 'mono' }, x.tool),
                      h('td', {}, x.summary, x.error ? h('div', { class: 'muted', style: 'font-size:12px' }, x.error) : null),
                      h('td', {}, chip(x.status, x.status)),
                      h('td', {}, h('a', { href: `#/sessions/${x.session}/review`, class: 'mono' }, x.session.slice(0, 8))),
                    ),
                  ),
                ),
              ),
            ),
      ),
    );
    mount(shell('Agent activity', ['Planproof', 'Agent activity'], content, 'activity'));
  };
  try {
    await draw();
  } catch (e) {
    return mountError('Agent activity', e);
  }
  poll(draw, 3000);
}

function mountError(title, e) {
  mount(shell(title, ['Planproof', title], h('div', { class: 'alert danger', role: 'alert' }, e.message || String(e)), ''));
}

// ---------------------------------------------------------------- session
async function renderSession(id, tab) {
  let d;
  const load = async () => (d = await api('GET', `/api/sessions/${id}`));
  try {
    await load();
  } catch (e) {
    return mountError('Plan', e);
  }
  const draw = () => {
    const highest = d.steps.reduce((m, x) => (RISK_ORDER[x.risk] > RISK_ORDER[m] ? x.risk : m), 'low');
    const tabs = [
      ['review', 'Plan review'],
      ['execution', 'Execution'],
      ['verification', 'Verification'],
      ['proof', 'Proof'],
    ];
    const meta = (k, v) => h('div', {}, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v));
    const body = tab === 'execution' ? viewExecution(d, reload) : tab === 'verification' ? viewVerification(d, reload) : tab === 'proof' ? viewProof(d) : viewReview(d, reload);
    const content = h(
      'div',
      {},
      h(
        'div',
        { class: 'session-head' },
        h('div', {}, h('h1', {}, d.title), h('div', { class: 'row' }, chip(d.status), d.steps.length ? risk(highest) : null, h('span', { class: 'muted' }, `${d.steps.length} proposed operation${d.steps.length === 1 ? '' : 's'}`))),
      ),
      h(
        'div',
        { class: 'meta card', style: 'padding:14px 16px' },
        meta('Plan ID', h('span', { class: 'mono' }, `${d.id.slice(0, 8)} · v${d.planVersion}`)),
        meta('Agent', d.agent || '—'),
        meta('Repository', d.repos.length ? d.repos.join(', ') : '—'),
        meta('Created', fmtTime(d.createdAt)),
        meta('Plan fingerprint', hashEl(d.submittedPlanHash, 16, 'Plan fingerprint')),
        meta('Approval expires', d.approval ? `${fmtTime(d.approval.expiresAt)}` : '—'),
        meta('Approved by', d.approval ? d.approval.approver : '—'),
        meta('Ledger', `${d.ledger.events} events · ${d.ledger.checkpoints.length} signed`),
      ),
      d.recorded
        ? h(
            'div',
            { class: 'alert info', role: 'note', style: 'margin-top:12px' },
            h('strong', {}, 'Recorded demonstration (not live). '),
            `${d.recorded.note} Recorded ${fmtTime(d.recorded.recordedAt)}. Everything shown is the stored, signed record of that run; GitHub IDs link to the real comments. It is read-only: it can never be approved or executed again.`,
            d.recorded.evidence ? h('span', {}, ' Raw evidence: ', h('a', { href: d.recorded.evidence, target: '_blank', rel: 'noopener noreferrer' }, 'repository')) : null,
          )
        : null,
      h('nav', { class: 'tabs', 'aria-label': 'Plan sections' }, tabs.map(([t, l]) => h('a', { href: `#/sessions/${id}/${t}`, class: t === tab ? 'active' : '' }, l))),
      body,
    );
    mount(shell(null, ['Planproof', h('a', { href: '#/overview' }, 'Plans'), d.title], content, ''));
  };
  const reload = async () => {
    await load();
    lastRenderKey = JSON.stringify(d);
    draw();
  };
  lastRenderKey = JSON.stringify(d);
  draw();
  poll(async () => {
    const prev = lastRenderKey;
    await load();
    const k = JSON.stringify(d);
    if (k !== prev) {
      lastRenderKey = k;
      draw();
    }
  }, 2000);
}

// ---------------------------------------------------------------- review
function selectionFor(d) {
  if (!state.selections.has(d.id)) state.selections.set(d.id, new Set(d.steps.filter((x) => !x.explicitApproval).map((x) => x.id)));
  return state.selections.get(d.id);
}

function viewReview(d, reload) {
  const reviewing = d.status === 'submitted' && !readOnly(d);
  const sel = selectionFor(d);
  const preview = closurePreview(d.steps, [...sel]);
  const { dependents } = dependencyLinks(d.steps);
  const drift = state.drift.get(d.id);
  const staleIds = new Set([...(drift?.stale || []).map((x) => x.id), ...d.steps.filter((x) => x.state === 'stale').map((x) => x.id)]);

  const notices = [];
  if (d.status === 'submitted' && readOnly(d)) notices.push(h('div', { class: 'alert info' }, 'Waiting for a reviewer decision. This account is read-only: only a reviewer can approve or reject.'));
  if (d.status === 'planning') notices.push(h('div', { class: 'alert info' }, 'The agent is still planning. Operations appear here live; you can approve once it submits the plan.'));
  if (d.status === 'changes_requested') notices.push(h('div', { class: 'alert info' }, `Sent back to the agent with feedback: “${d.feedback ?? ''}”. Waiting for a revised plan.`));
  if (d.status === 'rejected') notices.push(h('div', { class: 'alert warn' }, `This plan was rejected: “${d.feedback ?? ''}”. Nothing was executed.`));
  if (!reviewing && d.approval) notices.push(h('div', { class: 'alert success' }, `Reviewed by ${d.approval.approver} at ${fmtTime(d.approval.approvedAt)}. See Execution for what ran.`));

  const toolbar = h(
    'div',
    { class: 'row', style: 'margin:4px 0 14px' },
    h(
      'button',
      {
        class: 'btn small',
        onclick: async (e) => {
          e.target.disabled = true;
          try {
            const r = await api('POST', `/api/sessions/${d.id}/check-drift`, {});
            state.drift.set(d.id, { ...r, at: new Date().toISOString() });
            toast(r.stale.length ? `${r.stale.length} operation(s) no longer valid` : `All ${r.checked} checked resources unchanged`, r.stale.length > 0);
            await reload();
          } catch (x) {
            toast(x.message, true);
            e.target.disabled = false;
          }
        },
      },
      'Re-check against live GitHub',
    ),
    h(
      'button',
      {
        class: 'btn small',
        onclick: async (e) => {
          e.target.disabled = true;
          try {
            const r = await api('POST', `/api/sessions/${d.id}/explain`, {});
            state.explain.set(d.id, r.text);
            await reload();
          } catch (x) {
            toast(x.status === 503 ? 'AI explanations are not configured on this server' : x.message, true);
            e.target.disabled = false;
          }
        },
      },
      'Explain in plain language (AI)',
    ),
    drift ? h('span', { class: 'muted', style: 'font-size:12.5px' }, `Last validity check: ${timeAgo(drift.at)} · ${drift.checked} resources`) : null,
  );

  const agentSummary = d.summary
    ? h('div', { class: 'card', style: 'margin-bottom:14px' }, h('div', { class: 'card-b' }, h('div', { class: 'untrusted-lbl' }, 'Agent’s own summary · unverified claim'), h('div', { class: 'untrusted' }, d.summary)))
    : null;
  const explanation = state.explain.get(d.id)
    ? h('div', { class: 'card', style: 'margin-bottom:14px' }, h('div', { class: 'card-b' }, h('div', { class: 'advisory-lbl' }, 'AI explanation · advisory only · cannot approve or verify anything'), h('div', { style: 'white-space:pre-wrap' }, state.explain.get(d.id))))
    : null;

  const ops = d.steps.map((x) => {
    const checked = reviewing ? sel.has(x.id) : x.decision === 'approved';
    const excludedBy = preview.excluded.get(x.id);
    const done = ['applied'].includes(x.state);
    const cls = ['op', checked ? 'selected' : '', x.explicitApproval ? 'critical' : '', done ? 'done' : '', x.verification?.status === 'verified' ? 'verified' : '', !reviewing && x.decision !== 'approved' ? 'rejected' : '', reviewing && excludedBy ? 'excluded' : ''].join(' ');
    const before = x.preview?.before;
    const after = x.preview?.after;
    return h(
      'article',
      { class: cls, 'aria-label': `Operation ${x.id}` },
      h(
        'div',
        { class: 'op-h' },
        reviewing
          ? h('input', {
              type: 'checkbox',
              checked,
              'aria-label': `Approve ${x.id}: ${x.action}`,
              onchange: (e) => {
                if (e.target.checked) sel.add(x.id);
                else sel.delete(x.id);
                lastRenderKey = '';
                reload();
              },
            })
          : null,
        h('span', { class: `glyph ${x.effect}` }, effectGlyph(x.effect)),
        h('span', { class: 'op-id' }, x.id),
        h('span', { class: 'op-title' }, x.action),
        risk(x.risk),
        x.explicitApproval ? h('span', { class: 'chip danger plain' }, 'Explicit approval required') : null,
        h('span', { class: 'spacer' }),
        chip(x.displayStatus, x.displayStatus),
      ),
      h(
        'div',
        { class: 'op-b' },
        h('div', { class: 'explain' }, describeStep(x)),
        h(
          'div',
          { class: 'kv' },
          h('div', { class: 'k' }, 'Target'),
          h('div', { class: 'mono' }, x.preview?.target || '—'),
          h('div', { class: 'k' }, 'Repository'),
          h('div', { class: 'mono' }, x.repo || '—'),
          h('div', { class: 'k' }, 'Tool'),
          h('div', { class: 'mono' }, `${x.server}.${x.tool}`),
          h('div', { class: 'k' }, 'Depends on'),
          h('div', {}, x.dependsOn.length ? x.dependsOn.map((dId) => h('span', { class: 'hash', style: 'margin-right:6px' }, dId)) : h('span', { class: 'muted' }, 'nothing')),
          h('div', { class: 'k' }, 'Required by'),
          h('div', {}, (dependents.get(x.id) || []).length ? dependents.get(x.id).map((dId) => h('span', { class: 'hash', style: 'margin-right:6px' }, dId)) : h('span', { class: 'muted' }, 'nothing')),
          h('div', { class: 'k' }, 'Still valid'),
          h('div', {}, staleIds.has(x.id) ? h('span', { class: 'chip warn' }, 'Changed since planning: will not run') : x.state === 'applied' ? h('span', { class: 'chip success' }, 'Re-checked against GitHub just before it ran') : x.decision !== 'pending' && !reviewing ? h('span', { class: 'muted' }, 'not applicable (not executed)') : drift ? h('span', { class: 'chip success' }, 'Unchanged on GitHub') : h('span', { class: 'muted' }, 'not checked yet (also re-checked automatically before execution)')),
        ),
        before || after
          ? h(
              'div',
              { class: 'diff' },
              h('div', {}, h('div', { class: 'lbl' }, 'Current (as the agent read it)'), h('pre', {}, before ? JSON.stringify(before, null, 2) : 'not read by the agent; Planproof re-reads it at approval')),
              h('div', { class: 'after' }, h('div', { class: 'lbl' }, 'Proposed change'), h('pre', {}, after ? JSON.stringify(after, null, 2) : '—')),
            )
          : null,
        x.explicitApproval ? h('div', { class: 'crit-banner' }, 'Security-sensitive: this operation will not run unless you tick it AND confirm it separately in the approval dialog.') : null,
        x.reasons.length ? h('ul', { class: 'reasons' }, x.reasons.map((r) => h('li', {}, r))) : null,
        reviewing && excludedBy ? h('div', { class: 'alert warn' }, `Will be excluded: it depends on ${excludedBy.join(', ')}, which you have not approved.`) : null,
        x.decisionReason && !reviewing ? h('div', { class: 'muted' }, `Decision: ${x.decision} (${x.decisionReason})`) : null,
        h('details', {}, h('summary', {}, 'Exact call the executor would send'), h('pre', {}, JSON.stringify({ tool: x.tool, arguments: x.args }, null, 2))),
      ),
    );
  });

  const graph = dependencyGraph(d.steps, reviewing ? preview : null);
  const selectedCritical = d.steps.filter((x) => sel.has(x.id) && x.explicitApproval);
  const willRun = preview.approved.length;
  const excludedCount = preview.excluded.size;
  const notSelected = d.steps.length - sel.size;

  const bar = reviewing
    ? h(
        'div',
        { class: 'actionbar', role: 'region', 'aria-label': 'Approval actions' },
        h('div', { class: 'tally' }, 'Will run ', h('b', {}, String(willRun)), ' · excluded by dependency ', h('b', {}, String(excludedCount)), ' · not selected ', h('b', {}, String(notSelected)), selectedCritical.length ? h('span', { style: 'color:var(--red)' }, ` · ${selectedCritical.length} critical selected`) : null),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn danger', onclick: () => openRejectPlan(d, reload) }, 'Reject entire plan'),
        h('button', { class: 'btn', onclick: () => openSendBack(d, reload) }, 'Send back to agent'),
        h(
          'button',
          {
            class: 'btn',
            onclick: () => {
              state.selections.set(d.id, new Set(d.steps.filter((x) => !x.explicitApproval && !staleIds.has(x.id)).map((x) => x.id)));
              openApprove(d, reload);
            },
          },
          'Approve all eligible…',
        ),
        h('button', { class: 'btn primary', disabled: willRun === 0, onclick: () => openApprove(d, reload) }, `Approve ${willRun} selected…`),
      )
    : null;

  return h(
    'div',
    {},
    notices,
    reviewing ? toolbar : null,
    agentSummary,
    explanation,
    d.steps.length === 0 ? h('div', { class: 'card empty' }, h('h2', {}, 'No proposed operations'), 'The agent has not staged any changes yet.') : null,
    ops,
    d.steps.length > 1 ? h('div', { class: 'card deps', style: 'margin-top:6px' }, h('div', { class: 'card-h' }, h('h2', {}, 'Dependencies'), h('span', { class: 'muted' }, 'Arrows point from a prerequisite to what needs it. Deselecting a prerequisite excludes its dependents (the server enforces this).')), h('div', { class: 'card-b' }, graph)) : null,
    bar,
  );
}

function dependencyGraph(steps, preview) {
  const hasEdges = steps.some((x) => x.dependsOn.length);
  if (!hasEdges) return h('div', { class: 'muted' }, 'No dependencies between these operations: each one can be approved on its own.');
  const depth = new Map();
  for (const x of steps) depth.set(x.id, x.dependsOn.length ? Math.max(...x.dependsOn.map((dd) => (depth.get(dd) ?? 0) + 1)) : 0);
  const cols = new Map();
  for (const x of steps) {
    const c = depth.get(x.id);
    if (!cols.has(c)) cols.set(c, []);
    cols.get(c).push(x);
  }
  const W = 150, H = 44, GX = 70, GY = 18;
  const pos = new Map();
  let maxRows = 0;
  for (const [c, list] of cols) {
    maxRows = Math.max(maxRows, list.length);
    list.forEach((x, i) => pos.set(x.id, { x: 10 + c * (W + GX), y: 10 + i * (H + GY) }));
  }
  const width = 20 + cols.size * (W + GX);
  const height = 20 + maxRows * (H + GY);
  const edges = [];
  for (const x of steps) for (const dd of x.dependsOn) {
    const a = pos.get(dd), b = pos.get(x.id);
    if (a && b) edges.push(s('path', { class: 'edge', d: `M${a.x + W} ${a.y + H / 2} C ${a.x + W + GX / 2} ${a.y + H / 2}, ${b.x - GX / 2} ${b.y + H / 2}, ${b.x} ${b.y + H / 2}`, 'marker-end': 'url(#arrow)' }));
  }
  const nodes = steps.map((x) => {
    const p = pos.get(x.id);
    const cls = preview ? (preview.approved.includes(x.id) ? 'on' : preview.excluded.has(x.id) ? 'ex' : '') : x.decision === 'approved' ? 'on' : '';
    return s('g', { class: `node ${cls}`, transform: `translate(${p.x},${p.y})` }, s('rect', { width: W, height: H, rx: 8 }), s('text', { x: 10, y: 18 }, x.id), s('text', { x: 10, y: 34, style: 'font-weight:400;font-size:11px;fill:#a7b2c8' }, x.action.slice(0, 20)));
  });
  return s(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Dependency graph' },
    s('defs', {}, s('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, s('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: '#74809a' }))),
    edges,
    nodes,
  );
}

function modal(title, body, actions) {
  state.modalOpen = true;
  const close = () => {
    state.modalOpen = false;
    bg.remove();
  };
  const bg = h(
    'div',
    { class: 'modal-bg', onclick: (e) => e.target === bg && close(), onkeydown: (e) => e.key === 'Escape' && close() },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'card-h' }, h('h2', {}, title), h('button', { class: 'btn ghost small', onclick: close, 'aria-label': 'Close' }, '✕')), h('div', { class: 'card-b' }, body, h('div', { class: 'row', style: 'justify-content:flex-end' }, actions(close)))),
  );
  document.body.append(bg);
  bg.querySelector('input, textarea, button')?.focus();
  return close;
}

function openApprove(d, reload) {
  const sel = selectionFor(d);
  const preview = closurePreview(d.steps, [...sel]);
  const run = d.steps.filter((x) => preview.approved.includes(x.id));
  const excluded = d.steps.filter((x) => preview.excluded.has(x.id));
  const rejected = d.steps.filter((x) => !sel.has(x.id));
  const critical = run.filter((x) => x.explicitApproval);
  const confirmations = new Map(critical.map((x) => [x.id, { box: false, typed: '' }]));
  const err = h('div');
  let submitBtn;
  const refresh = () => {
    submitBtn.disabled = run.length === 0 || [...confirmations.entries()].some(([id, c]) => !c.box || c.typed.trim() !== id);
  };
  const list = (title, steps, tone) =>
    steps.length ? h('div', {}, h('div', { class: 'muted', style: 'font-size:12px;text-transform:uppercase;letter-spacing:.4px' }, `${title} (${steps.length})`), h('ul', { class: 'reasons', style: `color:var(--${tone})` }, steps.map((x) => h('li', {}, `${x.id} · ${x.action}`)))) : null;
  const body = h(
    'div',
    { style: 'display:grid;gap:12px' },
    h('div', { class: 'sub' }, 'You are approving the exact plan with fingerprint ', hashEl(d.submittedPlanHash, 20, 'Plan fingerprint'), '. If the agent changed anything since you loaded it, the server will refuse.'),
    list('Will run after you press Apply', run, 'emerald'),
    list('Excluded (depends on something not approved)', excluded, 'orange'),
    list('Rejected (not selected)', rejected, 'text-3'),
    critical.length
      ? h(
          'div',
          { class: 'crit-banner', style: 'display:grid;gap:10px' },
          h('strong', {}, `Explicit confirmation for ${critical.length} security-sensitive operation(s)`),
          critical.map((x) =>
            h(
              'div',
              { style: 'display:grid;gap:6px' },
              h(
                'label',
                { class: 'row', style: 'align-items:flex-start;flex-wrap:nowrap' },
                h('input', { type: 'checkbox', onchange: (e) => ((confirmations.get(x.id).box = e.target.checked), refresh()) }),
                h('span', {}, `I have reviewed ${x.id}: ${x.action}. ${x.reasons.filter((r) => r.startsWith('policy')).join(' ')}`),
              ),
              h('input', { class: 'input', placeholder: `Type ${x.id} to confirm`, 'aria-label': `Type ${x.id} to confirm`, oninput: (e) => ((confirmations.get(x.id).typed = e.target.value), refresh()) }),
            ),
          ),
        )
      : null,
    h('div', { class: 'muted', style: 'font-size:12.5px' }, 'Your approval is signed by the server, names you as approver, and expires after 30 minutes. Nothing runs until you press Apply.'),
    err,
  );
  modal('Approve plan', body, (close) => [
    h('button', { class: 'btn', onclick: close }, 'Cancel'),
    (submitBtn = h(
      'button',
      {
        class: 'btn primary',
        onclick: async () => {
          submitBtn.disabled = true;
          err.replaceChildren();
          try {
            await api('POST', `/api/sessions/${d.id}/approve`, { stepIds: [...sel], expectedPlanHash: d.submittedPlanHash, confirmCritical: critical.map((x) => x.id) });
            close();
            toast(`Approved ${run.length} operation(s). Nothing has run yet.`);
            location.hash = `#/sessions/${d.id}/execution`;
          } catch (x) {
            err.replaceChildren(h('div', { class: 'alert danger', role: 'alert' }, x.message));
            submitBtn.disabled = false;
          }
        },
      },
      `Sign approval for ${run.length}`,
    )),
  ]);
  refresh();
}

function reasonModal(title, intro, cta, danger, submit) {
  const ta = h('textarea', { class: 'input', 'aria-label': 'Reason', placeholder: 'Explain your decision (shown to the agent and recorded in the ledger)' });
  const err = h('div');
  modal(title, h('div', { style: 'display:grid;gap:10px' }, h('div', { class: 'sub' }, intro), ta, err), (close) => [
    h('button', { class: 'btn', onclick: close }, 'Cancel'),
    h(
      'button',
      {
        class: `btn ${danger ? 'danger' : 'primary'}`,
        onclick: async (e) => {
          if (!ta.value.trim()) return err.replaceChildren(h('div', { class: 'alert warn' }, 'Please give a reason.'));
          e.target.disabled = true;
          try {
            await submit(ta.value.trim());
            close();
          } catch (x) {
            err.replaceChildren(h('div', { class: 'alert danger' }, x.message));
            e.target.disabled = false;
          }
        },
      },
      cta,
    ),
  ]);
}

function openRejectPlan(d, reload) {
  reasonModal('Reject entire plan', 'Nothing in this plan will run. The rejection is signed and recorded in the ledger.', 'Reject plan', true, async (reason) => {
    await api('POST', `/api/sessions/${d.id}/reject-plan`, { reason });
    toast('Plan rejected. Nothing was executed.');
    await reload();
  });
}

function openSendBack(d, reload) {
  reasonModal('Send back to agent', 'The agent receives your feedback and must submit a revised plan. Placeholders from this version can never be reused.', 'Send feedback', false, async (feedback) => {
    await api('POST', `/api/sessions/${d.id}/reject`, { feedback });
    toast('Sent back to the agent.');
    await reload();
  });
}

// ---------------------------------------------------------------- execution
function stage(x) {
  const st = x.displayStatus;
  if (st === 'verified') return { cls: 'verified done', icon: '✓', label: 'Verified on GitHub' };
  if (st === 'executing') return { cls: 'running', icon: '…', label: 'Executing' };
  if (st === 'executed (verifying)') return { cls: 'running done', icon: '…', label: 'Executed · verifying' };
  if (st === 'executed (unverifiable)') return { cls: 'done', icon: '?', label: 'Executed · cannot be verified' };
  if (st === 'needs attention') return { cls: 'attention done', icon: '!', label: 'Needs attention' };
  if (st === 'outcome unknown') return { cls: 'attention', icon: '?', label: 'Outcome unknown (never assumed successful)' };
  if (st === 'blocked (stale)') return { cls: 'attention', icon: '⚠', label: 'Blocked: changed on GitHub since approval' };
  if (st === 'skipped') return { cls: '', icon: '–', label: 'Skipped' };
  return { cls: '', icon: '○', label: 'Queued (approved, not executed)' };
}

function viewExecution(d, reload) {
  const approved = d.steps.filter((x) => x.decision === 'approved');
  if (!d.approval) {
    return h('div', { class: 'card empty' }, h('h2', {}, 'Not approved yet'), d.status === 'rejected' ? 'This plan was rejected; nothing will run.' : h('span', {}, 'Review the plan first. ', h('a', { href: `#/sessions/${d.id}/review` }, 'Go to plan review')));
  }
  const ap = d.approval;
  const expired = Date.parse(ap.expiresAt) < Date.now();
  const applying = state.applying.has(d.id) || d.status === 'applying';
  const banner = {
    approved: expired ? ['warn', 'This approval has expired. Review and approve again before executing.'] : ['info', `Approved and signed. ${approved.length} operation(s) are ready; nothing has run yet.`],
    applying: ['info', 'Executing approved operations. Each one is re-checked against GitHub right before it runs, then verified by reading GitHub back.'],
    applied: ['success', 'All approved operations ran and were verified on GitHub.'],
    applied_unverified: ['warn', 'All approved operations ran, but some cannot be verified by read-back.'],
    partially_applied: ['warn', 'Some approved operations did not run (blocked as stale or skipped). Everything that ran was verified.'],
    needs_attention: ['danger', 'NEEDS ATTENTION: at least one operation failed verification or has an unknown outcome. Unknown outcomes are never treated as success.'],
    failed: ['danger', 'Execution failed. See the details below.'],
  }[d.status];
  const applyBtn = h(
    'button',
    {
      class: 'btn primary',
      disabled: d.status !== 'approved' || expired || applying,
      onclick: async () => {
        state.applying.add(d.id);
        applyBtn.disabled = true;
        applyBtn.textContent = 'Executing…';
        const fast = setInterval(() => reload().catch(() => {}), 1000);
        try {
          const r = await api('POST', `/api/sessions/${d.id}/apply`, {});
          toast(`Execution finished: ${STATUS_LABEL[r.status] || r.status}`, r.status !== 'applied');
        } catch (x) {
          toast(x.message, true);
        } finally {
          clearInterval(fast);
          state.applying.delete(d.id);
          await reload();
        }
      },
    },
    applying ? 'Executing…' : `Apply ${approved.length} approved operation(s)`,
  );
  const driftBox = d.drift && Object.keys(d.drift.diffs || {}).length
    ? h('div', { class: 'alert warn' }, h('strong', {}, 'Changed on GitHub since approval: '), Object.entries(d.drift.diffs).map(([k, v]) => h('div', { class: 'mono', style: 'font-size:12px' }, `${k}: ${v.join('; ')}`)))
    : null;
  return h(
    'div',
    { class: 'grid' },
    banner ? h('div', { class: `alert ${banner[0]}`, role: 'status' }, banner[1]) : null,
    driftBox,
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'card-h' }, h('h2', {}, 'Signed approval'), d.status === 'approved' && !readOnly(d) ? applyBtn : chip(d.status)),
      h(
        'div',
        { class: 'card-b kv' },
        h('div', { class: 'k' }, 'Approver'), h('div', {}, ap.approver),
        h('div', { class: 'k' }, 'Approved at'), h('div', {}, fmtTime(ap.approvedAt)),
        h('div', { class: 'k' }, 'Expires'), h('div', {}, fmtTime(ap.expiresAt), expired ? h('span', { class: 'chip warn', style: 'margin-left:8px' }, 'expired') : null),
        h('div', { class: 'k' }, 'Approved'), h('div', {}, `${ap.stepIds.length} · ${ap.stepIds.join(', ')}`),
        h('div', { class: 'k' }, 'Not approved'), h('div', {}, String(d.steps.length - ap.stepIds.length)),
        h('div', { class: 'k' }, 'Repositories'), h('div', { class: 'mono' }, ap.repos.join(', ')),
        h('div', { class: 'k' }, 'Approval fingerprint'), h('div', {}, hashEl(ap.planHash, 24, 'Approval fingerprint')),
        h('div', { class: 'k' }, 'Signature'), h('div', {}, hashEl(ap.signature, 24, 'Signature')),
        h('div', { class: 'k' }, 'Signing key'), h('div', {}, hashEl(ap.keyId, 24, 'Key fingerprint')),
      ),
    ),
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'card-h' }, h('h2', {}, 'Execution progress'), h('span', { class: 'muted' }, 'Statuses come from the server’s execution and verification records')),
      h(
        'div',
        { class: 'card-b progress' },
        approved.map((x) => {
          const st = stage(x);
          return h(
            'div',
            { class: `pstep ${st.cls}` },
            h('div', { class: 'dot', 'aria-hidden': 'true' }, st.icon),
            h('div', {}, h('div', {}, h('span', { class: 'op-id' }, `${x.id} `), x.action), h('div', { class: 'muted', style: 'font-size:12.5px' }, st.label, x.error ? ` · ${x.error}` : '')),
            ['needs attention', 'outcome unknown'].includes(x.displayStatus) && !readOnly(d)
              ? h(
                  'button',
                  {
                    class: 'btn small',
                    title: 'Re-checks GitHub first; re-sends only if the action provably did not happen',
                    onclick: async (e) => {
                      e.target.disabled = true;
                      try {
                        const r = await api('POST', `/api/sessions/${d.id}/retry/${x.id}`, {});
                        toast(`Retry ${x.id}: ${r.step.state} / ${r.step.verification}`);
                      } catch (err) {
                        toast(err.message, true);
                      }
                      await reload();
                    },
                  },
                  'Reconcile / retry',
                )
              : chip(x.displayStatus, x.displayStatus),
          );
        }),
      ),
    ),
  );
}

// ---------------------------------------------------------------- verification
function viewVerification(d, reload) {
  const ran = d.steps.filter((x) => x.decision === 'approved');
  const notRun = d.steps.filter((x) => x.decision !== 'approved');
  const verified = ran.filter((x) => x.verification?.status === 'verified').length;
  const attention = ran.filter((x) => ['needs attention', 'outcome unknown'].includes(x.displayStatus)).length;
  const idOf = (x) => (x.result && typeof x.result === 'object' ? x.result.id ?? x.result.number ?? null : null);
  const urlOf = (x) => (x.result && typeof x.result === 'object' && typeof x.result.url === 'string' && x.result.url.startsWith('https://github.com/') ? x.result.url : null);
  const reports = d.reports || [];
  return h(
    'div',
    { class: 'grid' },
    ran.length === 0
      ? h('div', { class: 'card empty' }, h('h2', {}, 'Nothing has been executed'), 'Verification results appear after approved operations run.')
      : h('div', { class: `alert ${attention ? 'danger' : verified === ran.length ? 'success' : 'info'}` }, `${verified} of ${ran.length} approved operation(s) verified by reading GitHub back.`, attention ? ` ${attention} NEED ATTENTION.` : ''),
    ran.length
      ? h(
          'div',
          { class: 'card' },
          h('div', { class: 'card-h' }, h('h2', {}, 'Intended vs actual'), h('span', { class: 'muted' }, 'Independent read-back through the read-only GitHub connection')),
          h(
            'div',
            { class: 'tablewrap' },
            h(
              'table',
              { class: 't' },
              h('thead', {}, h('tr', {}, ['Operation', 'Intended', 'Actual GitHub result', 'Verification method', 'Resource ID', 'Checked', 'Status'].map((x) => h('th', {}, x)))),
              h(
                'tbody',
                {},
                ran.map((x) => {
                  const v = x.verification;
                  const det = v?.detail && typeof v.detail === 'object' ? v.detail : {};
                  return h(
                    'tr',
                    {},
                    h('td', { class: 'mono' }, x.id),
                    h('td', {}, x.action),
                    h('td', {}, x.state === 'applied' || x.state === 'outcome_unknown' ? (urlOf(x) ? h('a', { href: urlOf(x), target: '_blank', rel: 'noopener noreferrer' }, 'View on GitHub ↗') : h('span', { class: 'muted' }, x.result ? 'returned (no link)' : 'no result')) : h('span', { class: 'muted' }, x.state)),
                    h('td', {}, det.contract || (v?.status === 'unverifiable' ? 'no read-back contract' : '—'), det.probe ? h('div', { class: 'muted mono', style: 'font-size:11.5px' }, det.probe.tool) : null),
                    h('td', { class: 'mono' }, idOf(x) ?? '—'),
                    h('td', { class: 'muted' }, det.checkedAt ? fmtTime(det.checkedAt) : '—'),
                    h('td', {}, chip(x.displayStatus, x.displayStatus), det.failures && det.failures.length ? h('ul', { class: 'reasons', style: 'color:var(--red)' }, det.failures.map((f) => h('li', {}, f))) : null),
                  );
                }),
              ),
            ),
          ),
        )
      : null,
    notRun.length
      ? h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Not executed (by human decision)')), h('div', { class: 'card-b' }, notRun.map((x) => h('div', { class: 'row', style: 'margin-bottom:6px' }, h('span', { class: 'op-id' }, x.id), h('span', {}, x.action), chip(x.displayStatus, x.displayStatus), h('span', { class: 'muted' }, x.decisionReason || '')))))
      : null,
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'card-h' }, h('h2', {}, 'Agent claims vs evidence'), h('span', { class: 'muted' }, 'AI extracts claims; deterministic code decides each verdict')),
      h(
        'div',
        { class: 'card-b', style: 'display:grid;gap:14px' },
        reports.length === 0
          ? h('div', { class: 'muted' }, 'The agent has not submitted a summary or report yet.')
          : reports.map((r) =>
              h(
                'div',
                {},
                h('div', { class: 'untrusted-lbl' }, `${r.source === 'final_report' ? 'Agent’s final report' : 'Agent’s plan summary'} · unverified claim`),
                h('div', { class: 'untrusted' }, r.text),
                r.verdicts
                  ? h(
                      'table',
                      { class: 't', style: 'margin-top:8px' },
                      h('thead', {}, h('tr', {}, h('th', {}, 'Claim'), h('th', {}, 'Verdict'), h('th', {}, 'Evidence'))),
                      h('tbody', {}, r.verdicts.map((v) => h('tr', {}, h('td', {}, `“${v.claim.text}”`), h('td', {}, h('span', { class: `chip ${v.verdict === 'verified' ? 'success' : v.verdict === 'contradicted' ? 'danger' : 'muted'}` }, v.verdict)), h('td', { class: 'muted' }, v.explanation)))),
                    )
                  : ran.length && !readOnly(d)
                    ? h(
                        'button',
                        {
                          class: 'btn small',
                          style: 'margin-top:8px',
                          onclick: async (e) => {
                            e.target.disabled = true;
                            try {
                              await api('POST', `/api/sessions/${d.id}/audit`, { reportId: r.id });
                              await reload();
                            } catch (x) {
                              toast(x.status === 503 ? 'AI claim extraction is not configured on this server' : x.message, true);
                              e.target.disabled = false;
                            }
                          },
                        },
                        'Compare claims with evidence',
                      )
                    : null,
              ),
            ),
      ),
    ),
  );
}

// ---------------------------------------------------------------- proof
function verificationChecks(browser, server) {
  const row = (ok, title, detail) => h('div', { class: `check ${ok === null ? 'na' : ok ? 'ok' : 'bad'}` }, h('span', { class: 'mark' }, ok === null ? '·' : ok ? '✓' : '✗'), h('div', {}, h('div', {}, title), detail ? h('div', { class: 'muted', style: 'font-size:12.5px' }, detail) : null));
  const b = browser;
  return h(
    'div',
    { class: 'checks' },
    row(b ? b.ok || !/hash|event|chain|tampered|reordered|session/.test(b.error || '') : null, 'Hash chain (recomputed in this browser)', b ? (b.ok ? `${b.events} events, every hash recomputed` : b.error) : 'not run'),
    row(b ? b.ok : null, 'Ed25519 signatures (checked in this browser with WebCrypto)', b ? (b.ok ? `${b.checkpoints} signed checkpoint(s), signed through event ${b.signedThrough}${b.unsignedTail ? `, ${b.unsignedTail} UNSIGNED trailing events` : ''}` : b.error) : 'not run'),
    row(b ? b.ok && b.pinned : null, 'Signer matches this server’s published key', b && b.ok ? `key ${shortHash(b.keyFingerprint, 24)}` : b ? b.error : 'not run'),
    row(server ? server.ok : null, 'Server-side verification (POST /api/verify)', server ? (server.ok ? 'valid and pinned to the published key' : server.error) : 'not run'),
  );
}

function viewProof(d) {
  const holder = h('div', { class: 'grid' }, h('div', { class: 'card empty' }, 'Exporting the signed proof and verifying it…'));
  (async () => {
    try {
      const bundle = await api('GET', `/api/sessions/${d.id}/bundle`);
      const key = await ensureKey();
      const browser = await verifyBundleInBrowser(bundle, key?.fingerprint);
      let server = null;
      try {
        server = (await api('POST', '/api/verify', { bundle })).pinnedToThisServer;
      } catch (e) {
        server = { ok: false, error: e.message };
      }
      const head = bundle.events.at(-1)?.hash;
      const ev = (type) => bundle.events.filter((e) => e.type === type);
      const approval = ev('plan.approved').at(-1)?.payload;
      const exec = ev('apply.finished').at(-1)?.payload;
      const verifs = ev('step.verified').map((e) => e.payload);
      const cpSeqs = new Set(bundle.checkpoints.map((c) => c.seq));
      const tamperBox = h('div');
      holder.replaceChildren(
        h(
          'div',
          { class: `alert ${browser.ok && browser.pinned && server?.ok ? 'success' : 'danger'}`, role: 'status' },
          browser.ok && browser.pinned && server?.ok ? 'This proof is VALID: intact hash chain, valid signatures, signed by this server’s published key.' : `This proof did NOT verify: ${browser.ok ? server?.error : browser.error}`,
        ),
        h(
          'div',
          { class: 'grid two' },
          h(
            'div',
            { class: 'card' },
            h('div', { class: 'card-h' }, h('h2', {}, 'Signed proof')),
            h(
              'div',
              { class: 'card-b kv' },
              h('div', { class: 'k' }, 'Proof ID'), h('div', {}, hashEl(`${bundle.sessionId}@${head}`, 28, 'Proof ID')),
              h('div', { class: 'k' }, 'Repository'), h('div', { class: 'mono' }, d.repos.join(', ') || '—'),
              h('div', { class: 'k' }, 'Plan fingerprint'), h('div', {}, hashEl(approval?.planHash || d.submittedPlanHash, 24, 'Plan fingerprint')),
              h('div', { class: 'k' }, 'Proof fingerprint'), h('div', {}, hashEl(head, 24, 'Proof fingerprint (head hash)')),
              h('div', { class: 'k' }, 'Signing key'), h('div', {}, hashEl(browser.keyFingerprint || key?.fingerprint, 24, 'Key fingerprint')),
              h('div', { class: 'k' }, 'Events'), h('div', {}, `${bundle.events.length} · ${bundle.checkpoints.length} signed checkpoints`),
              h('div', { class: 'k' }, 'Exported'), h('div', {}, fmtTime(bundle.createdAt)),
            ),
            h(
              'div',
              { class: 'card-b row', style: 'border-top:1px solid var(--border)' },
              h('button', { class: 'btn primary', onclick: () => download(`planproof-${d.id.slice(0, 8)}.bundle.json`, JSON.stringify(bundle, null, 2)) }, 'Download signed proof'),
              h('a', { class: 'btn', href: '/.well-known/planproof-key.pem' }, 'Download public key'),
              h('button', { class: 'btn', onclick: () => copy(head, 'Proof fingerprint') }, 'Copy proof fingerprint'),
            ),
          ),
          h(
            'div',
            { class: 'card' },
            h('div', { class: 'card-h' }, h('h2', {}, 'Independent verification')),
            h('div', { class: 'card-b' }, verificationChecks(browser, server), h('div', { class: 'hr' }), h('div', { class: 'muted', style: 'font-size:12.5px' }, 'Offline: ', h('code', {}, `npx planproof verify planproof-${d.id.slice(0, 8)}.bundle.json --fingerprint ${key?.fingerprint ?? '<fingerprint>'}`)), h('div', { class: 'row', style: 'margin-top:10px' }, h('button', {
              class: 'btn small',
              onclick: async () => {
                const copyB = structuredClone(bundle);
                const target = copyB.events.find((e) => e.type === 'step.verified') || copyB.events[1];
                if (target.payload && typeof target.payload === 'object') target.payload = { ...target.payload, status: target.payload.status === 'verified' ? 'failed' : 'verified', tampered: true };
                const r = await verifyBundleInBrowser(copyB, key?.fingerprint);
                tamperBox.replaceChildren(h('div', { class: `alert ${r.ok ? 'danger' : 'success'}`, style: 'margin-top:10px' }, r.ok ? 'Unexpected: tampered copy verified' : `Tampered copy rejected as expected: ${r.error} (event ${r.seq ?? '?'})`));
              },
            }, 'Tamper with a local copy and re-verify')), tamperBox),
          ),
        ),
        h(
          'div',
          { class: 'grid two' },
          h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Approval record')), h('div', { class: 'card-b' }, approval ? h('pre', { class: 'mono', style: 'white-space:pre-wrap;margin:0;font-size:12px' }, JSON.stringify(approval, null, 2)) : h('span', { class: 'muted' }, 'No approval in this proof.'))),
          h(
            'div',
            { class: 'card' },
            h('div', { class: 'card-h' }, h('h2', {}, 'Execution & verification records')),
            h('div', { class: 'card-b' }, exec ? h('pre', { class: 'mono', style: 'white-space:pre-wrap;margin:0 0 10px;font-size:12px' }, JSON.stringify(exec, null, 2)) : h('div', { class: 'muted' }, 'Not executed.'), verifs.map((v) => h('div', { class: 'row', style: 'margin-bottom:4px' }, h('span', { class: 'op-id' }, v.stepId), chip(v.status === 'verified' ? 'verified' : 'needs attention', v.status), h('span', { class: 'muted', style: 'font-size:12.5px' }, v.contract || '')))),
          ),
        ),
        h(
          'div',
          { class: 'card' },
          h('div', { class: 'card-h' }, h('h2', {}, 'Ledger (hash chain)'), h('span', { class: 'muted' }, '● = covered by an Ed25519-signed checkpoint')),
          h('div', { class: 'tablewrap' }, h('table', { class: 't ledger' }, h('thead', {}, h('tr', {}, ['#', 'Time', 'Event', 'Hash', 'Previous'].map((x) => h('th', {}, x)), h('th', {}, h('span', { class: 'sr-only' }, 'Signed checkpoint')))), h('tbody', {}, bundle.events.map((e) => h('tr', {}, h('td', { class: 'mono' }, e.seq), h('td', { class: 'muted' }, new Date(e.ts).toLocaleTimeString()), h('td', { class: 'mono' }, e.type), h('td', {}, hashEl(e.hash, 10, 'Event hash')), h('td', {}, hashEl(e.prevHash, 10, 'Previous hash')), h('td', {}, cpSeqs.has(e.seq) ? h('span', { title: 'signed checkpoint', style: 'color:var(--emerald)' }, '●') : '')))))),
        ),
      );
    } catch (e) {
      holder.replaceChildren(h('div', { class: 'alert danger' }, e.message));
    }
  })();
  return holder;
}

// ---------------------------------------------------------------- verify page
async function renderVerifyPage() {
  const key = await ensureKey();
  const out = h('div');
  const fp = h('input', { class: 'input mono', value: key?.fingerprint || '', 'aria-label': 'Expected key fingerprint' });
  const ta = h('textarea', { class: 'input', placeholder: 'Paste a proof bundle (JSON) here, or choose a file…', 'aria-label': 'Proof bundle JSON', style: 'min-height:160px' });
  const file = h('input', {
    type: 'file',
    accept: 'application/json,.json',
    'aria-label': 'Choose a proof bundle file (JSON)',
    onchange: async (e) => {
      const f = e.target.files[0];
      if (f) ta.value = await f.text();
    },
  });
  const run = async () => {
    let bundle;
    try {
      bundle = JSON.parse(ta.value);
    } catch {
      return out.replaceChildren(h('div', { class: 'alert danger' }, 'That is not valid JSON.'));
    }
    out.replaceChildren(h('div', { class: 'muted' }, 'Verifying…'));
    const browser = await verifyBundleInBrowser(bundle, fp.value.trim() || undefined);
    let server = null;
    try {
      server = (await api('POST', '/api/verify', { bundle })).pinnedToThisServer;
    } catch (e) {
      server = { ok: false, error: e.message };
    }
    out.replaceChildren(
      h('div', { class: `alert ${browser.ok && (browser.pinned || !fp.value.trim()) ? 'success' : 'danger'}`, style: 'margin-bottom:12px' }, browser.ok ? (browser.pinned ? 'VALID and signed by the expected key.' : 'Internally consistent, but NOT pinned to a key: anyone could have produced it.') : `INVALID: ${browser.error}`),
      verificationChecks(browser, server),
    );
  };
  const content = h(
    'div',
    { class: 'grid' },
    h('p', { class: 'page-sub' }, 'Check any Planproof proof bundle. The hash chain and signatures are recomputed here in your browser (WebCrypto), and separately by the server.'),
    h(
      'div',
      { class: 'card' },
      h(
        'div',
        { class: 'card-b', style: 'display:grid;gap:12px' },
        h('div', { class: 'field' }, h('label', {}, 'Expected signing-key fingerprint (published at /.well-known/planproof-key.json)'), fp),
        h('div', { class: 'field' }, h('label', {}, 'Proof bundle'), file, ta),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: run }, 'Verify proof')),
        out,
      ),
    ),
  );
  mount(shell('Verify a proof', ['Planproof', 'Verify a proof'], content, 'verify'));
}
