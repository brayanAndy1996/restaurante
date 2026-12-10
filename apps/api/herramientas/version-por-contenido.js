// Versión de una herramienta de ESLint calculada a partir de su código. ESLint incluye `meta.name@meta.version` del plugin y del parser
// en la huella de la configuración con la que decide si un archivo de `--cache` sigue valiendo: con una versión escrita a mano, cambiar
// una regla sin acordarse de subirla deja resultados viejos en la caché. Con el contenido, cualquier cambio de la regla la invalida.

'use strict';

const { createHash } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { join, relative } = require('node:path');

/**
 * @param {string[]} rutas Archivos o carpetas (se recorren enteras, sin recursión) que forman la herramienta.
 * @returns {string} Un resumen corto y estable de su contenido.
 */
function versionPorContenido(rutas) {
  const archivos = [];
  const pendientes = [...rutas];
  while (pendientes.length > 0) {
    const ruta = pendientes.pop();
    let entradas;
    try {
      entradas = readdirSync(ruta, { withFileTypes: true });
    } catch {
      archivos.push(ruta); // no es una carpeta: es un archivo
      continue;
    }
    for (const entrada of entradas) {
      const hija = join(ruta, entrada.name);
      if (entrada.isDirectory()) pendientes.push(hija);
      else if (entrada.name.endsWith('.js')) archivos.push(hija);
    }
  }
  const resumen = createHash('sha256');
  for (const archivo of archivos.sort()) {
    resumen.update(relative(__dirname, archivo));
    resumen.update(readFileSync(archivo));
  }
  return resumen.digest('hex').slice(0, 16);
}

module.exports = { versionPorContenido };
