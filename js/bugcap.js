// Recent diagnostics stay in memory until a player sends a bug report.
(function () {
  'use strict';
  const logs = [], requests = [], clicks = [];
  function add(list, limit, entry) {
    list.push({ t: Date.now(), ...entry });
    if (list.length > limit) list.shift();
  }
  function describe(value) {
    try {
      if (value instanceof Error) return String(value.stack || value.message);
      if (value && typeof value === 'object') return JSON.stringify(value) ?? String(value);
      return String(value);
    } catch {
      try { return String(value); } catch { return '[unprintable]'; }
    }
  }
  function log(level, args) {
    let msg = '';
    for (const value of args) {
      msg += (msg ? ' ' : '') + describe(value).slice(0, 500 - msg.length);
      if (msg.length >= 500) break;
    }
    add(logs, 30, { level, msg: msg.slice(0, 500) });
  }
  for (const level of ['error', 'warn']) {
    const original = window.console?.[level];
    if (typeof original !== 'function') continue;
    window.console[level] = function (...args) {
      try { log(level, args); } catch { /* Diagnostics must never interrupt the caller. */ }
      return original.apply(window.console, args);
    };
  }
  window.addEventListener('error', e => log('error', [e.error || e.message || 'Resource error']));
  window.addEventListener('unhandledrejection', e => log('error', [e.reason]));
  function failed(input, status) {
    let url = '[unknown URL]';
    try {
      const parsed = new URL(input?.url ?? input, document.baseURI);
      url = /^https?:$/.test(parsed.protocol) ? parsed.origin + parsed.pathname : parsed.protocol;
    } catch { /* Skip malformed URLs, which may contain credentials. */ }
    add(requests, 20, { url: url.slice(0, 300), status });
  }
  const fetch = window.fetch;
  if (fetch) window.fetch = async function (...args) {
    let response;
    try { response = await fetch.apply(window, args); }
    catch (error) { failed(args[0], 0); throw error; }
    if (!response.ok) failed(args[0], response.status);
    return response;
  };
  document.addEventListener('click', e => {
    const el = e.target;
    if (!el || !el.tagName || el.closest('#bugbg')) return;
    const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const classes = Array.from(el.classList).slice(0, 2).map(c => '.' + c).join('');
    const target = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + classes + (label ? ' ' + label : '');
    add(clicks, 20, { target: target.slice(0, 120) });
  }, true);
  const clone = list => list.map(entry => ({ ...entry }));
  window.BugCap = {
    snapshot: () => ({ console: clone(logs), requests: clone(requests), clicks: clone(clicks) })
  };
})();
