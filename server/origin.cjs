'use strict';

// El sitio y el servicio pueden compartir dominio. Si se separan, sólo se admite
// un origen explícito, sin rutas ni credenciales. HTTP sólo es para pruebas locales.
function publicOrigin(input, variable) {
  if (!input) return '';
  try {
    const url = new URL(input);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if ((url.protocol === 'https:' || (url.protocol === 'http:' && local)) &&
        !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) {
      return url.origin;
    }
  } catch {}
  throw new Error(variable + ' debe contener un origen HTTPS como https://tu-sitio.example sin rutas ni credenciales.');
}

module.exports = {publicOrigin};
