// Lightweight Swagger UI enhancement: displays total request duration, backend X-Response-Time,
// status, method, endpoint, and timestamp in the live response panel without altering Swagger internals.
export const SWAGGER_RESPONSE_TIME_SCRIPT = `
(function () {
  if (typeof window === 'undefined' || window.__eduRecordTimingAttached) return;
  window.__eduRecordTimingAttached = true;

  var originalFetch = window.fetch;
  if (typeof originalFetch !== 'function') return;

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/v1') === -1) {
      return originalFetch.apply(this, arguments);
    }

    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var startedAt = performance.now();
    var timestamp = new Date().toISOString();

    return originalFetch.apply(this, arguments).then(function (response) {
      var totalMs = (performance.now() - startedAt).toFixed(2);
      var backendTime = response.headers.get('X-Response-Time') || 'n/a';
      var endpoint = url.replace(/^https?:\\/\\/[^/]+/, '').split('?')[0];

      window.setTimeout(function () {
        var wrappers = document.querySelectorAll('.opblock.is-open .live-responses-table');
        wrappers.forEach(function (table) {
          var parent = table.parentElement;
          if (!parent) return;
          var badge = parent.querySelector('.edu-response-timing-badge');
          if (!badge) {
            badge = document.createElement('div');
            badge.className = 'edu-response-timing-badge';
            badge.style.cssText =
              'margin:8px 0;padding:8px 12px;border-radius:6px;background:#f4f6fb;border:1px solid #d9e1f2;font-family:monospace;font-size:12px;color:#172033;';
            parent.insertBefore(badge, table);
          }
          badge.textContent =
            method + ' ' + endpoint +
            ' | Status: ' + response.status +
            ' | Total: ' + totalMs + 'ms' +
            ' | Backend (X-Response-Time): ' + backendTime +
            ' | Time: ' + timestamp;
        });
      }, 60);

      return response;
    });
  };
})();
`;
