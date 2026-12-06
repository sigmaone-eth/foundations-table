'use strict';

const API_BASE = 'https://foundations-api.estefanogomez23.workers.dev';
const tokenKey = 'ft-admin-token';
const statuses = ['new', 'read', 'archived'];
const byId = id => document.getElementById(id);
const label = status => status[0].toUpperCase() + status.slice(1);
let token = sessionStorage.getItem(tokenKey);
let filter = 'all';
let selectedId = '';
let openBug;
let listVersion = 0;
let detailVersion = 0;
let shotUrl;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action, className) {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function clearDetail() {
  detailVersion++;
  selectedId = '';
  openBug = null;
  if (byId('lightbox').open) byId('lightbox').close();
  byId('full-shot').removeAttribute('src');
  byId('report').replaceChildren(element('p', 'Select a report to see its details.', 'empty'));
  if (shotUrl) URL.revokeObjectURL(shotUrl);
  shotUrl = null;
  byId('split').classList.remove('show-detail');
  highlightSelection();
}

function showLogin(message = '') {
  token = null;
  sessionStorage.removeItem(tokenKey);
  listVersion++;
  clearDetail();
  byId('list').replaceChildren();
  byId('filters').replaceChildren();
  byId('sync').textContent = '';
  byId('dashboard').hidden = byId('tools').hidden = true;
  byId('login').hidden = false;
  byId('login-form').reset();
  byId('login-error').textContent = message;
  byId('password').focus();
}

async function api(path, method = 'GET', body) {
  const session = token;
  const headers = {};
  if (session) headers.Authorization = 'Bearer ' + session;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(API_BASE + '/admin/' + path, {
    method, headers, body: JSON.stringify(body), cache: 'no-store', credentials: 'omit',
  });
  if (!response.ok) {
    if (response.status === 401 && session && token === session) showLogin('Your session expired. Sign in again.');
    throw Object.assign(new Error('Request failed'), { status: response.status });
  }
  return response;
}

byId('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector('button');
  if (submit.disabled) return;
  submit.disabled = true;
  byId('login-error').textContent = '';
  try {
    const response = await api('login', 'POST', { password: byId('password').value });
    const session = await response.json();
    sessionStorage.setItem(tokenKey, session.token);
    token = session.token;
    byId('login-form').reset();
    showDashboard();
  } catch (error) {
    const messages = { 401: 'Incorrect password.', 429: 'Too many attempts. Try again in 15 minutes.', 503: 'Admin sign-in is not configured.' };
    byId('login-error').textContent = messages[error.status] || 'Unable to sign in. Check your connection and try again.';
  } finally {
    submit.disabled = false;
  }
});

byId('logout').addEventListener('click', () => {
  api('logout', 'POST').catch(() => {});
  showLogin();
});

function showDashboard() {
  filter = 'all';
  byId('login').hidden = true;
  byId('dashboard').hidden = byId('tools').hidden = false;
  clearDetail();
  for (const status of [...statuses, 'all']) {
    const tab = button(label(status), () => {
      if (filter === status) return;
      filter = status;
      clearDetail();
      updateFilters();
      byId('list').replaceChildren();
      refresh();
    });
    tab.dataset.status = status;
    tab.append(element('span', '—', 'count'));
    byId('filters').append(tab);
  }
  updateFilters();
  refresh();
}

function updateFilters(counts) {
  for (const tab of byId('filters').children) {
    const status = tab.dataset.status;
    tab.setAttribute('aria-pressed', String(filter === status));
    if (counts) tab.lastChild.textContent = status === 'all' ? counts.new + counts.read + counts.archived : counts[status];
  }
}

async function refresh() {
  const version = ++listVersion;
  byId('sync').textContent = 'Syncing…';
  try {
    const result = await (await api('bugs?status=' + filter)).json();
    if (version !== listVersion) return;
    updateFilters(result.counts);
    const current = result.bugs.find(bug => bug.id === selectedId);
    if (selectedId && !current) clearDetail();
    if (current && openBug && current.status !== openBug.status) updateStatus(current.status);
    const focusedId = document.activeElement?.dataset.reportId;
    byId('list').replaceChildren(...result.bugs.map(reportRow));
    if (!result.bugs.length) byId('list').append(element('p', 'No reports in this view.', 'empty'));
    highlightSelection();
    if (focusedId) findRow(focusedId)?.focus({ preventScroll: true });
    byId('sync').textContent = 'Synced ' + new Date().toLocaleTimeString();
  } catch {
    if (version === listVersion) byId('sync').textContent = 'Sync failed. Try Refresh.';
  }
}

function findRow(id) {
  return Array.from(byId('list').children).find(row => row.dataset.reportId === id);
}

function highlightSelection() {
  for (const row of byId('list').querySelectorAll('button')) {
    row.setAttribute('aria-current', String(row.dataset.reportId === selectedId));
  }
}

function timestamp(value) {
  const date = new Date(value);
  const time = element('time', Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString());
  if (!Number.isNaN(date.getTime())) time.dateTime = time.title = date.toISOString();
  return time;
}

function reportRow(bug) {
  const row = button('', () => openReport(bug.id), 'row');
  row.dataset.reportId = bug.id;
  const summary = element('span', null, 'summary');
  summary.append(element('strong', label(bug.status), 'status ' + bug.status), timestamp(bug.created_at));
  if (bug.has_shot) summary.append(element('span', 'Screenshot', 'badge'));
  const { console: logs, requests, clicks } = bug.counts;
  row.append(summary, element('strong', bug.text, 'preview'), element('span', bug.page, 'path'),
    element('span', logs + ' console · ' + requests + ' requests · ' + clicks + ' clicks', 'metrics'));
  return row;
}

async function openReport(id) {
  clearDetail();
  selectedId = id;
  const version = detailVersion;
  highlightSelection();
  byId('split').classList.add('show-detail');
  byId('report').textContent = 'Loading report…';
  byId('detail').focus();
  try {
    const { bug } = await (await api('bugs/' + encodeURIComponent(id))).json();
    if (version !== detailVersion) return;
    openBug = bug;
    renderReport(bug, version);
  } catch (error) {
    if (version === detailVersion) byId('report').textContent = error.status === 404 ? 'This report is no longer available.' : 'Could not load report. Select it again to retry.';
  }
}

function section(title, ...children) {
  const group = element('section', null, 'group');
  group.append(element('h3', title), ...children);
  return group;
}

const trustedPageOrigins = new Set([
  'https://sigmaone-eth.github.io',
  'http://localhost:8124',
  'http://127.0.0.1:8124',
]);

function safePage(page) {
  try {
    const url = new URL(page);
    if (trustedPageOrigins.has(url.origin)) {
      const link = element('a', page);
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return link;
    }
  } catch { /* External, relative, and malformed URLs are displayed as text. */ }
  return element('span', page || '—');
}

const diagnostics = [
  { key: 'console', title: 'Console errors and warnings', value: entry => entry.msg, pill: entry => entry.level },
  { key: 'requests', title: 'Failed requests', value: entry => entry.url, pill: entry => entry.status || 'ERR' },
  { key: 'clicks', title: 'Recent clicks', value: entry => entry.target },
];

function diagnosticSection(bug, spec) {
  const list = element('ul', null, 'events');
  for (const entry of bug[spec.key]) {
    const item = element('li');
    item.append(timestamp(entry.t));
    if (spec.pill) item.append(element('strong', spec.pill(entry), 'pill ' + (entry.level || '')));
    item.append(element('span', spec.value(entry)));
    list.append(item);
  }
  return section(spec.title, list.children.length ? list : element('p', 'None recorded', 'muted'));
}

function updateStatus(status) {
  openBug.status = status;
  for (const option of byId('report').querySelectorAll('[data-status]')) {
    option.setAttribute('aria-pressed', String(option.dataset.status === status));
  }
}

function renderReport(bug, version) {
  const actions = element('div', null, 'actions');
  const feedback = element('p', '', 'feedback');
  feedback.setAttribute('role', 'status');
  for (const status of statuses) {
    const option = button(label(status), () => {
      if (status !== bug.status) mutate(status);
    });
    option.dataset.status = status;
    actions.append(option);
  }
  const fallback = element('textarea');
  fallback.readOnly = true;
  fallback.hidden = true;
  fallback.setAttribute('aria-label', 'Markdown report to copy');
  actions.append(button('Copy for Claude', async () => {
    const markdown = formatMarkdown(bug);
    try {
      await navigator.clipboard.writeText(markdown);
      fallback.hidden = true;
      feedback.textContent = 'Copied!';
    } catch {
      if (version !== detailVersion) return;
      feedback.textContent = 'Copy the selected Markdown below.';
      fallback.hidden = false;
      fallback.value = markdown;
      fallback.focus();
      fallback.select();
    }
  }), button('Delete', () => {
    if (window.confirm('Delete this bug report and its screenshot permanently?')) mutate(null);
  }, 'danger'));

  async function mutate(status) {
    const session = token;
    for (const control of actions.children) control.disabled = true;
    feedback.textContent = '';
    try {
      await api('bugs/' + encodeURIComponent(bug.id), status ? 'PATCH' : 'DELETE', status ? { status } : undefined);
      if (token !== session) return;
      if (version === detailVersion) {
        if (!status || (filter !== 'all' && filter !== status)) clearDetail();
        else updateStatus(status);
      }
      await refresh();
    } catch {
      if (version === detailVersion) feedback.textContent = 'Change failed. Refresh and try again.';
    } finally {
      for (const control of actions.children) control.disabled = false;
    }
  }

  const meta = element('dl');
  for (const [name, value] of [['Created', timestamp(bug.created_at)], ['Build', bug.build], ['Page URL', safePage(bug.page)], ['User agent', bug.ua]]) {
    const data = element('dd');
    data.append(value || '—');
    meta.append(element('dt', name), data);
  }
  const report = byId('report');
  report.replaceChildren(element('h2', 'Report details'), element('p', bug.id, 'identifier'), actions, feedback, fallback,
    section('Description', element('p', bug.text, 'description')));
  updateStatus(bug.status);
  if (bug.has_shot) {
    const shot = section('Screenshot', element('p', 'Loading screenshot…'));
    report.append(shot);
    loadShot(bug.id, shot, version);
  }
  report.append(section('Metadata', meta), section('Game context', element('pre', bug.context || 'None recorded')),
    ...diagnostics.map(spec => diagnosticSection(bug, spec)));
}

function formatMarkdown(bug) {
  const lines = ['# Bug ' + bug.id, '', 'Created: ' + bug.created_at, 'Status: ' + bug.status, 'Build: ' + (bug.build || '—'),
    'Page URL: ' + (bug.page || '—'), 'User agent: ' + (bug.ua || '—'), '', '## Description', '', bug.text];
  if (bug.boxes.length) {
    lines.push('', '## Highlighted boxes', '', ...bug.boxes.map(({ x, y, w, h }) => '- x=' + x + ', y=' + y + ', w=' + w + ', h=' + h));
  }
  const context = bug.context || 'None recorded';
  const fence = '~'.repeat(Math.max(3, ...(context.match(/~+/g) || []).map(run => run.length + 1)));
  lines.push('', '## Game context', '', fence, context, fence);
  for (const spec of diagnostics) {
    lines.push('', '## ' + spec.title, '');
    if (!bug[spec.key].length) lines.push('None recorded');
    for (const entry of bug[spec.key]) {
      const time = timestamp(entry.t);
      lines.push('- ' + (time.dateTime || time.textContent) + ' | ' + (spec.pill ? spec.pill(entry) + ' | ' : '') + spec.value(entry));
    }
  }
  return lines.join('\n');
}

async function loadShot(id, container, version) {
  const placeholder = container.lastChild;
  try {
    const blob = await (await api('shots/' + encodeURIComponent(id))).blob();
    if (version !== detailVersion) return;
    shotUrl = URL.createObjectURL(blob);
    const img = element('img');
    img.alt = 'Open full-size screenshot';
    const preview = button('', () => {
      byId('full-shot').src = shotUrl;
      byId('lightbox').showModal();
    }, 'shot');
    const download = element('a', 'Download screenshot', 'download');
    download.href = shotUrl;
    download.download = 'bug-' + String(id).replace(/[^a-zA-Z0-9_-]/g, '') + '.jpg';
    img.addEventListener('error', () => {
      if (version === detailVersion) preview.replaceWith(element('p', 'Screenshot preview unavailable.'));
    });
    img.src = shotUrl;
    preview.append(img);
    placeholder.replaceWith(preview, download);
  } catch {
    if (version === detailVersion) placeholder.textContent = 'Screenshot unavailable.';
  }
}

byId('close').addEventListener('click', () => byId('lightbox').close());
byId('lightbox').addEventListener('click', event => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
byId('back').addEventListener('click', () => {
  const row = findRow(selectedId);
  clearDetail();
  row?.focus();
});
byId('refresh').addEventListener('click', refresh);
setInterval(() => { if (token && !document.hidden) refresh(); }, 60000);
if (token) showDashboard();
else showLogin();
