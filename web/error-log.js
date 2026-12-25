// AgendaFio — envia erros do cliente para os logs do painel admin (sem senhas/dados sensíveis).
(function () {
  var sent = 0;
  function send(message, context) {
    if (sent >= 10) return; sent++;
    try {
      var inApp = /AgendaFio(Android|App)/i.test(navigator.userAgent || '');
      fetch('/api/logs/client', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
        body: JSON.stringify({
          source: inApp ? 'apk' : 'site',
          where: location.pathname,
          message: String(message || '').slice(0, 500),
          context: String(context || '').slice(0, 500)
        })
      }).catch(function () {});
    } catch (e) {}
  }
  window.addEventListener('error', function (e) {
    send('Erro na tela: ' + (e.message || 'desconhecido'), (e.filename || '') + ':' + (e.lineno || ''));
  });
  window.addEventListener('unhandledrejection', function (e) {
    send('Erro não tratado: ' + ((e.reason && e.reason.message) || e.reason || ''), '');
  });
  var _fetch = window.fetch;
  window.fetch = function (input, opts) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    return _fetch.apply(this, arguments).then(function (res) {
      try {
        if (!res.ok && url.indexOf('/api/') !== -1 && url.indexOf('/api/logs/client') === -1 && res.status >= 400 && res.status !== 401) {
          var path = url.split('?')[0];
          res.clone().json().then(function (d) {
            send('Falha ' + res.status + ' em ' + path, (d && (d.error || d.message)) || '');
          }).catch(function () { send('Falha ' + res.status + ' em ' + path, ''); });
        }
      } catch (e) {}
      return res;
    }, function (err) {
      if (url.indexOf('/api/') !== -1 && url.indexOf('/api/logs/client') === -1)
        send('Sem conexão em ' + url.split('?')[0], (err && err.message) || '');
      throw err;
    });
  };
})();
