import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// PWA: el manifiesto y la caché de los archivos estáticos (nunca de la API: los datos siempre vienen
// de la red, no hay modo sin conexión). La fuente latina se precarga; el latino extendido se descarga
// solo si un texto lo necesita.
export default defineConfig({
  // Lee el `.env` de la raíz; Vite solo expone al navegador las variables que empiezan con VITE_.
  envDir: '../..',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icono.svg', 'icono-180.png'],
      manifest: {
        name: 'Restaurante',
        short_name: 'Restaurante',
        description: 'Aplicación del personal del restaurante.',
        lang: 'es-PE',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#f4f7f9',
        theme_color: '#1d4a9e',
        icons: [
          { src: 'icono-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icono-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icono-512-enmascarable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: ['**/*latin-ext*'],
        navigateFallback: '/index.html',
        // Las llamadas a la API nunca pasan por la caché del service worker.
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    // Contratos y dominio se leen desde su código fuente (como ya se hace con `packages/ui`) y no desde el
    // `dist` de tsup: ahí todo queda en un solo archivo y el bundler no puede repartirlo, así que los esquemas
    // de todas las pantallas (y decimal.js) caían en el paquete inicial. Con un archivo por módulo (y
    // `sideEffects: false` en sus package.json) cada pantalla arrastra solo lo que importa. La API sigue
    // usando el `dist`; los tipos también.
    alias: {
      '@restaurante/contratos': fileURLToPath(
        new URL('../../packages/contratos/src/index.ts', import.meta.url),
      ),
      // La entrada de caja (montos, partes y pagos) va aparte y antes de la general: si no, se resolvería como
      // `…/src/index.ts/caja`. Así solo los bloques de caja bajan `decimal.js` y el cálculo de la cuenta.
      '@restaurante/dominio/caja': fileURLToPath(
        new URL('../../packages/dominio/src/caja/index.ts', import.meta.url),
      ),
      // Igual la de inventario (historia 007): reglas de stock del comandero y de las pantallas de inventario.
      '@restaurante/dominio/inventario': fileURLToPath(
        new URL('../../packages/dominio/src/inventario/index.ts', import.meta.url),
      ),
      // Historia 009: el rango y los periodos rápidos de Reportes, aparte y antes de la general. Solo los baja esa
      // pantalla; la entrada exporta también `combinarVentas`, que usa `decimal.js`, y el empaquetador descarta lo que
      // la pantalla no importa.
      '@restaurante/dominio/reportes': fileURLToPath(
        new URL('../../packages/dominio/src/reportes/index.ts', import.meta.url),
      ),
      // Historia 008: las reglas del pedido (sin `decimal.js`) y sus montos (con él) van aparte y antes de la general.
      '@restaurante/dominio/delivery/montos': fileURLToPath(
        new URL('../../packages/dominio/src/delivery/montos.ts', import.meta.url),
      ),
      '@restaurante/dominio/delivery': fileURLToPath(
        new URL('../../packages/dominio/src/delivery/index.ts', import.meta.url),
      ),
      '@restaurante/dominio': fileURLToPath(
        new URL('../../packages/dominio/src/index.ts', import.meta.url),
      ),
    },
  },
  server: { port: 5173, strictPort: true, host: true },
  preview: { port: 5173, strictPort: true, host: true },
  build: { target: 'es2022', sourcemap: false },
});
