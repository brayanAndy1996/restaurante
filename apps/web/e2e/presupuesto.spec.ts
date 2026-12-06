import { expect, test } from '@playwright/test';
import {
  KB,
  esDeLaPrimeraCarga,
  esperarDescargas,
  scriptsDeclarados,
  suma,
  sumaCuerpos,
  vigilarDescargas,
} from './ayudas-web';

// Presupuesto de peso (criterio 88): lo que de verdad baja la primera vista a 360 × 740, medido en el navegador con
// los bytes que pasaron por la red (cabeceras y cuerpo comprimido). `scripts/presupuesto.mjs` mide lo mismo en el build;
// aquí se comprueba contra la carta armada y servida de verdad, con fotos, el logo y la disponibilidad.
const CODIGO_MESA = 'Mesa4AbCdEfGhIjKlMnOpQ';
// "Gran Carta" de la API falsa: 10 familias × 15 productos con foto y descripción, un tercio con un grupo de 4 opciones
// y un quinto combos de 3 componentes (el criterio 88 pide el HTML en 60 kB o menos con 150 productos).
const CARTA_GRANDE = '/gran-carta/centro';
const CODIGO_MESA_GRANDE = 'GranMesa1AbCdEfGhIjKlM';
const PRODUCTOS_DE_LA_CARTA_GRANDE = 150;

test.skip(!!process.env.E2E_API_URL, 'Usa los datos de la API falsa');

const esJs = (d: { tipo: string; url: string }) => d.tipo === 'script';

test.describe('primera vista a 360 × 740', () => {
  for (const { nombre, ruta, limiteJsKb, productos } of [
    // 141 kB: el límite que el orquestador fijó en 008 (T36, `plan.md` y `scripts/presupuesto.mjs`) para el botón «Agregar»
    // oculto, el ancla del aviso y el cargador del pedido.
    { nombre: 'la carta', ruta: '/sabor-norteno/miraflores', limiteJsKb: 141, productos: 9 },
    { nombre: 'el modo mesa', ruta: `/m/${CODIGO_MESA}`, limiteJsKb: 150, productos: 9 },
    // Con 150 productos (criterio 88): el mismo techo de 400 kB en la primera vista y el HTML en 60 kB o menos.
    {
      nombre: 'la carta de 150 productos',
      ruta: CARTA_GRANDE,
      limiteJsKb: 141,
      productos: PRODUCTOS_DE_LA_CARTA_GRANDE,
    },
    {
      nombre: 'el modo mesa con 150 productos',
      ruta: `/m/${CODIGO_MESA_GRANDE}`,
      limiteJsKb: 150,
      productos: PRODUCTOS_DE_LA_CARTA_GRANDE,
    },
  ]) {
    test(`${nombre} baja 400 kB o menos en total, sin fuentes web y con lo comprimido`, async ({
      page,
    }) => {
      const descargas = vigilarDescargas(page);
      const respuesta = await page.goto(ruta);
      expect(respuesta?.status()).toBe(200);
      const declarados = scriptsDeclarados((await respuesta?.text()) ?? '');
      await esperarDescargas(page);
      // La medida vale lo que vale la carta: la página trae todos los productos del catálogo de la prueba.
      await expect(page.locator('[data-producto-id]')).toHaveCount(productos);

      const total = suma(descargas);
      // La primera carga son los scripts que declara el HTML. Lo que la carta de la sucursal baja después, con `import()`
      // (el carrito: barra, hojas y reglas de montos con `decimal.js`, 008), tiene su propio límite de 31 kB (criterio
      // 102; subido de 30 a 31 el 2026-12-06, T41, por el arreglo de la renovación de 24 horas del carrito, `plan.md` "C10").
      const primeraCarga = esDeLaPrimeraCarga(declarados);
      const js = sumaCuerpos(descargas, primeraCarga);
      const diferido = sumaCuerpos(descargas, (d) => esJs(d) && !primeraCarga(d));
      const css = sumaCuerpos(descargas, (d) => d.tipo === 'stylesheet');
      const html = sumaCuerpos(descargas, (d) => d.tipo === 'document');
      test.info().annotations.push({
        type: 'peso',
        description: `${nombre}: total ${(total / KB).toFixed(1)} kB · JS ${(js / KB).toFixed(1)} kB (más ${(diferido / KB).toFixed(1)} kB bajo demanda) · CSS ${(css / KB).toFixed(1)} kB · HTML ${(html / KB).toFixed(1)} kB · ${descargas.length} peticiones`,
      });

      expect(total, 'la primera vista transfiere 400 kB o menos').toBeLessThanOrEqual(400 * KB);
      expect(js, `JavaScript de la primera carga: ${limiteJsKb} kB o menos`).toBeLessThanOrEqual(
        limiteJsKb * KB,
      );
      expect(
        diferido,
        'lo que baja después de la primera vista: 31 kB o menos',
      ).toBeLessThanOrEqual(31 * KB);
      expect(css, 'CSS: 20 kB o menos').toBeLessThanOrEqual(20 * KB);
      expect(html, 'HTML (gzip): 60 kB o menos').toBeLessThanOrEqual(60 * KB);
      // La pila del sistema: ni un byte de tipografía.
      expect(descargas.filter((d) => d.tipo === 'font')).toEqual([]);
      // Lo que baja el servidor viene comprimido (salvo lo diminuto, que el servidor no comprime).
      for (const d of descargas.filter(
        (d) => ['document', 'script', 'stylesheet'].includes(d.tipo) && d.cuerpo > KB,
      )) {
        expect(d.codificacion, `${d.url} viene comprimido`).toMatch(/gzip|br|zstd/);
      }
      // Cada foto de la lista, 25 kB o menos; el logo, 15 kB o menos.
      for (const d of descargas.filter((d) => d.tipo === 'image')) {
        const esLogo = d.url.includes(encodeURIComponent('/archivos/logo'));
        expect(d.cuerpo, `${d.url} pesa lo que debe`).toBeLessThanOrEqual((esLogo ? 15 : 25) * KB);
      }
    });
  }

  test('el modo mesa no baja las hojas ni los montos hasta el primer toque, y entonces baja poco', async ({
    page,
  }) => {
    const descargas = vigilarDescargas(page);
    await page.goto(`/m/${CODIGO_MESA}`);
    await esperarDescargas(page);
    const antes = sumaCuerpos(descargas, esJs);
    expect(descargas.filter(esJs).every((d) => !d.url.includes('decimal'))).toBe(true);

    // El primer toque (y un plato) baja el bloque aparte: hojas y reglas de montos de `packages/dominio`.
    await page.getByRole('button', { name: /^Chicha morada, 16 soles/ }).click();
    await expect(page.getByRole('dialog', { name: 'Chicha morada' })).toBeVisible();
    await esperarDescargas(page);
    const despues = sumaCuerpos(descargas, esJs);
    const bloque = despues - antes;
    test.info().annotations.push({
      type: 'peso',
      description: `bloque que baja al primer toque: ${(bloque / KB).toFixed(1)} kB (JS total ${(despues / KB).toFixed(1)} kB)`,
    });
    expect(bloque, 'lo que baja al primer toque').toBeGreaterThan(0);
    expect(bloque).toBeLessThanOrEqual(25 * KB);
  });

  test('la carta pública no baja nada del modo mesa', async ({ page }) => {
    const descargas = vigilarDescargas(page);
    const respuesta = await page.goto('/sabor-norteno/miraflores');
    // El HTML que mandó el servidor, no el DOM: el navegador le suma los `<script>` de lo que baja con `import()`.
    const declarados = scriptsDeclarados((await respuesta?.text()) ?? '');
    await esperarDescargas(page);
    await page.mouse.wheel(0, 600);
    await esperarDescargas(page);
    const cuerpos = await Promise.all(
      descargas.filter(esJs).map((d) => page.request.get(d.url).then((r) => r.text())),
    );
    expect(cuerpos.some((texto) => texto.includes('Avisamos al mozo'))).toBe(false);
    // Las reglas de montos con `decimal.js` solo llegan con el carrito, después de la primera vista (008): nunca en
    // los scripts que declara el HTML.
    const deLaPrimeraCarga = descargas.filter(esDeLaPrimeraCarga(declarados));
    expect(deLaPrimeraCarga.length).toBeGreaterThan(0);
    const cuerposPrimeraCarga = await Promise.all(
      deLaPrimeraCarga.map((d) => page.request.get(d.url).then((r) => r.text())),
    );
    expect(cuerposPrimeraCarga.some((texto) => texto.includes('DecimalError'))).toBe(false);
  });
});
