import { defineConfig } from 'tsup';

export default defineConfig({
  // `llamados` es una entrada aparte, sin `decimal.js`: la carta web la importa en el navegador
  // (`@restaurante/dominio/llamados`) sin arrastrar las reglas de montos (peso de la primera carga, criterio 88).
  // `caja` también es una entrada aparte (historia 006): la PWA la carga bajo demanda, junto con `decimal.js`, solo en
  // las pantallas de caja y cobro, fuera del paquete inicial.
  // `inventario` (historia 007) también va aparte: la PWA lo carga bajo demanda, en las pantallas de stock y en el
  // comandero, sin pasar por el paquete inicial.
  entry: {
    index: 'src/index.ts',
    llamados: 'src/llamados/index.ts',
    caja: 'src/caja/index.ts',
    inventario: 'src/inventario/index.ts',
    // Historia 008: `delivery` va aparte y sin `decimal.js` (la carta web y la PWA lo cargan bajo demanda);
    // `delivery-montos` es su parte con `decimal.js`.
    delivery: 'src/delivery/index.ts',
    'delivery-montos': 'src/delivery/montos.ts',
    // Historia 009: `reportes` va aparte (la PWA lo carga bajo demanda desde la pantalla de Reportes).
    reportes: 'src/reportes/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2022',
});
