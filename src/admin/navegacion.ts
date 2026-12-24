/**
 * Makes the server-rendered console behave like a single-page app: links and forms are
 * fetched in the background and only <main> is replaced. Every route keeps answering
 * full pages and redirects, so the console still works without JavaScript.
 *
 * - A form may be answered with JSON, { redirect } or { error }, as the login does; the
 *   error shows next to the form. The others answer with their page.
 * - A form's result page (it may hold a one-time password) never takes a new address,
 *   so reloading cannot repeat the action.
 * - While a form is on its way nothing else is sent or opened, so its answer is not lost.
 * - Excel downloads and new-tab clicks are left to the browser.
 */
export const NAVEGACION_SCRIPT = `
(function () {
  var main = document.querySelector('main');
  var turno = 0;
  var enviando = false;

  function mostrar(html, url, agregar) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var nuevo = doc.querySelector('main');
    if (!nuevo) throw new Error('unexpected page');
    var otraPagina = !agregar || (url && new URL(url).pathname !== location.pathname);
    if (url && agregar && url !== location.href) history.pushState(null, '', url);
    document.title = doc.title;
    main.innerHTML = nuevo.innerHTML;
    // Scripts set through innerHTML do not run; the notices use one to clean the address.
    main.querySelectorAll('script').forEach(function (viejo) {
      var s = document.createElement('script');
      s.textContent = viejo.textContent;
      viejo.replaceWith(s);
    });
    var foco = main.querySelector('[autofocus]');
    (foco || main).focus({ preventScroll: true });
    var aviso = main.querySelector('.banner');
    if (aviso) aviso.scrollIntoView({ block: 'nearest' });
    else if (otraPagina) window.scrollTo(0, 0);
  }

  function fallar(mensaje, form) {
    var previo = document.getElementById('aviso-red');
    if (previo) previo.remove();
    var aviso = document.createElement('div');
    aviso.id = 'aviso-red';
    aviso.className = 'banner err';
    aviso.setAttribute('role', 'alert');
    aviso.textContent = mensaje;
    // Only a form with its own message has room for the notice beside it.
    if (form && form.getAttribute('data-falla')) form.before(aviso);
    else main.prepend(aviso);
    aviso.scrollIntoView({ block: 'nearest' });
  }

  function rechazar(mensaje, form) {
    fallar(mensaje, form);
    var clave = form.querySelector('input[type=password]');
    if (clave) { clave.value = ''; clave.focus(); }
  }

  function pedir(url, opciones, agregar, mensajeFalla, form) {
    var mio = ++turno;
    main.setAttribute('aria-busy', 'true');
    return fetch(url, opciones)
      .then(function (res) {
        var tipo = res.headers.get('Content-Type') || '';
        if (form && tipo.indexOf('application/json') === 0) {
          return res.json().then(function (r) {
            if (r.redirect) return pedir(r.redirect, undefined, agregar, FALLA_PAGINA);
            if (!r.error) throw new Error('unexpected answer');
            rechazar(r.error, form);
          });
        }
        if (tipo.indexOf('text/html') !== 0) throw new Error('not a page');
        return res.text().then(function (html) {
          if (mio === turno) mostrar(html, !opciones || res.redirected ? res.url : null, agregar);
        });
      })
      .catch(function () { if (mio === turno) fallar(mensajeFalla, form); })
      .then(function () { if (mio === turno) main.removeAttribute('aria-busy'); });
  }

  var FALLA_PAGINA = 'No se pudo cargar la página. Inténtalo de nuevo.';
  var FALLA_FORM = 'No se recibió una respuesta válida. Comprueba si el cambio se aplicó antes de repetirlo.';

  // Client-side table search: an input[data-filtro="<tableId>"] shows only the rows
  // of that table whose data-buscar contains the query. A tr[data-vacio] row appears
  // when nothing matches.
  document.addEventListener('input', function (e) {
    var campo = e.target.closest && e.target.closest('[data-filtro]');
    if (!campo) return;
    var tabla = document.getElementById(campo.getAttribute('data-filtro'));
    if (!tabla) return;
    var q = campo.value.trim().toLowerCase();
    var visibles = 0;
    tabla.querySelectorAll('tbody tr').forEach(function (tr) {
      if (tr.hasAttribute('data-vacio')) return;
      var txt = tr.getAttribute('data-buscar');
      if (txt == null) txt = tr.textContent.toLowerCase();
      var ok = !q || txt.indexOf(q) !== -1;
      tr.hidden = !ok;
      if (ok) visibles++;
    });
    var vacio = tabla.querySelector('tr[data-vacio]');
    if (vacio) vacio.hidden = visibles !== 0;
  });

  document.addEventListener('submit', function (e) {
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (enviando) return;
    var form = e.target;
    var boton = e.submitter;
    var datos = new URLSearchParams(new FormData(form));
    enviando = true;
    if (boton) boton.disabled = true;
    pedir(form.getAttribute('action'), { method: 'POST', headers: { Accept: 'application/json, text/html' }, body: datos }, true, form.getAttribute('data-falla') || FALLA_FORM, form)
      .then(function () {
        enviando = false;
        if (boton) boton.disabled = false;
      });
  });

  document.addEventListener('click', function (e) {
    var abrir = e.target.closest('[data-open]');
    if (abrir) {
      var dlg = document.getElementById(abrir.getAttribute('data-open'));
      if (dlg && dlg.showModal) { e.preventDefault(); dlg.showModal(); }
      return;
    }
    var cerrar = e.target.closest('[data-close]');
    if (cerrar) {
      var propio = cerrar.closest('dialog');
      if (propio) { e.preventDefault(); propio.close(); }
      return;
    }
    // A click whose target is the dialog element is on its backdrop ONLY when it
    // falls outside the dialog box; a click in the dialog's own padding still
    // targets it but must not close it.
    if (e.target.tagName === 'DIALOG') {
      var r = e.target.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
      return;
    }
    var copiar = e.target.closest('button.copy');
    if (copiar) {
      navigator.clipboard.writeText(copiar.getAttribute('data-url')).then(function () {
        copiar.textContent = '¡Copiado!';
        setTimeout(function () { copiar.textContent = 'Copiar URL'; }, 1500);
      });
      return;
    }
    var a = e.target.closest('a[href]');
    if (!a || a.target || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var url = new URL(a.href);
    var consola = url.pathname === '/admin' || url.pathname.indexOf('/admin/') === 0;
    if (url.origin !== location.origin || !consola || url.pathname.slice(-6) === '/excel') return;
    e.preventDefault();
    if (!enviando) pedir(url.href, undefined, true, FALLA_PAGINA);
  });

  window.addEventListener('popstate', function () {
    if (!enviando) pedir(location.href, undefined, false, FALLA_PAGINA);
  });
})();
`;
