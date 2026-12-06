# App del personal (PWA)

PWA de React + Vite, móvil primero (se diseña a 360 px y se adapta a tableta y escritorio). Es lo que cada
trabajador abre en su celular: acceso con PIN, carta, disponibilidad, inventario y administración. Usa
`packages/ui`, `packages/contratos` y `packages/dominio`; la interfaz nunca calcula montos.

## Cómo correrla

Desde la raíz del repositorio, con la base preparada (`pnpm local:preparar`, ver el README de la raíz):

```bash
pnpm dev   # API en http://localhost:3000 y esta app en http://localhost:5173
```

Solo la PWA: `pnpm --filter @restaurante/app dev`. Llama a la API que diga `VITE_API_URL` (por defecto
`http://localhost:3000`); esa dirección de la PWA debe estar en `ORIGENES_PERMITIDOS` de la API.

| Comando                                      | Qué hace                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm --filter @restaurante/app test`        | Pruebas con Vitest y Testing Library (no necesitan base de datos)          |
| `pnpm --filter @restaurante/app typecheck`   | Verificación de tipos de la app y de las pruebas E2E                       |
| `pnpm --filter @restaurante/app lint`        | ESLint                                                                     |
| `pnpm --filter @restaurante/app build`       | Genera `dist/` con el service worker (solo guarda archivos estáticos)      |
| `pnpm --filter @restaurante/app presupuesto` | Peso del paquete inicial (gzip) contra el límite; correr después del build |
| `pnpm --filter @restaurante/app e2e`         | Playwright a 360 px contra la API real (ver el README de la raíz)          |

## E2E de la carta

`e2e/carta.spec.ts` tiene siete pruebas, en serie, que recorren la carta y la disponibilidad con cuatro personas de una empresa nueva (Administrador, Cocina/Barra, Cajero y Mozo) en un celular de 360 px: el Administrador arma la carta con una foto, un combo y un menú del día; Cocina/Barra arma el menú de hoy y marca un plato agotado solo por hoy; un Cajero cambia un precio y ve la sucursal 2 solo para leer; el Administrador convierte el combo en simple; y un Mozo no ve ni la Carta ni la Disponibilidad. Otras dos miran el diseño: a 360 px no hay desplazamiento lateral y los controles miden 44 px o más, y en una tableta la lista pasa a tabla. La API que levanta Playwright corre con `NODE_ENV=development`, así que las fotos de prueba se guardan en disco (`ARCHIVOS_DRIVER=disco`; la CI lo fija).

## E2E del salón y la cocina

`e2e/salon-cocina.spec.ts` tiene diez pruebas, en serie, con el tiempo real encendido (la API de Playwright lo trae por defecto en desarrollo y necesita `DATABASE_TIEMPO_REAL_URL`, como en la CI). Tres celulares de 360 px de la misma empresa se ven en vivo: un Mozo, Cocina/Barra y un Supervisor que mira el mapa y da la clave para anular. El Administrador diseña una zona con tres mesas; el Mozo abre la mesa 1, comanda un combo y un lomo en segundo tiempo, marcha, agrega adiciones, pide pre-cuentas, anula 1 de 2 con la clave del Supervisor, une la mesa 2 y mueve la cuenta a la mesa 3; un envío con `context.setOffline` queda «Pendiente de envío» y sale una sola vez al volver la red. Dos pruebas miran el diseño a 360 px y en una tableta. La carta, los usuarios y la empresa se crean por la API (`e2e/ayudas-salon.ts`); todo lo demás se hace desde la PWA y se comprueba con lo que la PWA mandó (cada escritura lleva su `Idempotency-Key`). No es una prueba protegida: las de 004 que protegen la API y el dominio están en `apps/api/test/salon-critica/` y `packages/dominio/test/salon/`.

## E2E de la impresión

`e2e/impresion.spec.ts` tiene diez pruebas, en serie, contra la API real, con el tiempo real encendido y sin ningún mock. Usa dos emuladores de impresora ESC/POS (servidores TCP, uno por impresora) y el simulador del puente, los mismos de `apps/api/test/soporte/puente/` (no dependen de Vitest; el E2E los importa de ahí). Un Administrador, un Mozo y Cocina/Barra, en celulares de 360 px: el Administrador crea dos impresoras de red que apuntan a los emuladores, pone Cocina en una y la pre-cuenta en la otra, vincula el puente copiando el texto del QR al simulador e imprime la página de prueba; el Mozo comanda y el ticket de Cocina llega al emulador en menos de 5 s mientras Barra sigue en el KDS; se apaga la impresora (aviso «no responde», la comanda siguiente queda en cola) y al prenderla sale y el aviso se va; se detiene el puente («puente desconectado») y la comanda y la pre-cuenta esperan hasta que vuelve (la pre-cuenta sale por la impresora de caja); un Mozo reimprime una comanda y el ticket lleva la marca «REIMPRESIÓN»; y en una tableta Ajustes › Impresión pasa a tablas. Usa el reloj real: el aviso de puente desconectado tarda unos 60 s más la revisión periódica de la API (20 s) y la de la PWA (15 s), así que la prueba dura cerca de dos minutos. El mapa de mesas se crea por la API (`e2e/ayudas-impresion.ts`); todo lo demás se hace desde la PWA. La API de Playwright necesita `API_URL_PUBLICA` apuntando a sí misma (por defecto `http://localhost:3000` en desarrollo) para que el QR traiga una dirección alcanzable.

## E2E de la caja

`e2e/caja.spec.ts` recorre la caja de la 6a en serie, contra la API real, con un emulador de impresora ESC/POS (con gaveta) y el simulador del puente. El Administrador deja lista la caja (tasa de IGV, dos cajas con sus series y su impresora); el Cajero abre su turno con fondo y cobra con efectivo (con vuelto) y Yape; una cuenta se divide por ítems y en partes iguales, también al recargar la pantalla y desde otro equipo; un descuento pide la clave del Supervisor; la venta de mostrador sale con su «Llamado N» en el KDS; el reporte X se imprime; el cierre es a ciegas, con una diferencia y su motivo, y la Z se imprime; y el Supervisor no puede cerrar la última caja con una mesa abierta. Corre en dos proyectos de Playwright: `celular` (360 × 740, y el Supervisor también usa una tableta) y `tablet` (768 × 1024, solo este archivo). Necesita la base preparada y con la semilla, como las demás E2E.

## E2E de la facturación electrónica

`e2e/facturacion.spec.ts` (6b) recorre la facturación de punta a punta: la API real con PostgreSQL, el worker de verdad (pg-boss), el PSE simulado, el padrón de ejemplo, el emulador de impresora ESC/POS y el simulador del puente de 3b. Cada persona vive en su propio contexto de navegador (Cajero, Supervisor y Administrador), y hay un contexto sin sesión para abrir el enlace del PDF. Los pasos corren en serie y cada uno depende del anterior. Son siete escenarios: cobrar una factura con el RUC completado desde el padrón y SUNAT la acepta en vivo; un RUC con baja de oficio que solo se cobra con «Emitir igual»; un rechazo del simulador que el Supervisor ve y se corrige con «Emitir otro» hasta que SUNAT acepta; una devolución parcial con la clave del Supervisor, que sale en efectivo de la caja del Cajero y aparece en el X; el cambio de una boleta por factura; compartir por WhatsApp el enlace del PDF y abrirlo sin sesión; y un «Emitir otro» de un reemplazo que también se rechaza.

Corre en dos proyectos de Playwright: `celular` (360 × 740) y `tablet` (768 × 1024).

Necesita la base preparada, migrada y con la semilla, y en el `.env` de la raíz: `DATABASE_COLAS_URL`, `DATABASE_REFERENCIA_URL`, `WORKER=habilitado`, `CLAVE_CIFRADO`, `API_URL_PUBLICA=http://localhost:3000` y `PADRON_RUC_URL` apuntando al padrón de ejemplo (`file://` con la ruta absoluta a `apps/api/test/soporte/padron-ejemplo.zip`). La API de la prueba es la de `e2e/soporte/api-con-simulador.cjs`: la misma API compilada (`pnpm --filter @restaurante/api build`), con un `SimuladorPse` cuyas reglas se mueven por el puerto de control (`E2E_PSE_CONTROL_URL`, por defecto `http://127.0.0.1:3100`; el puerto que escucha lo fija `E2E_PSE_CONTROL_PUERTO`). Si ya hay una API en el puerto 3000 (por ejemplo, con `pnpm dev`), Playwright la reutiliza y la prueba no sirve: párala antes.

```bash
pnpm --filter @restaurante/app e2e facturacion.spec.ts
```

## E2E del inventario

`e2e/inventario.spec.ts` (7a, criterio 99) recorre el flujo de comandar con inventario, en serie, contra la API real y PostgreSQL, sin mocks. Cuatro personas de la misma empresa (Cocina/Barra, Mozo, Supervisor y Administrador), en celulares de 360 px: Cocina/Barra carga dos porciones de «Hamburguesa clásica» en Disponibilidad › Porciones del día; el Mozo ve «Quedan 2» en el combo, agrega dos, no puede agregar un tercero, envía y ve «Sin stock»; el Supervisor anula un combo con «Vuelve al stock» y el comandero del Mozo, sin recargar, vuelve a mostrar «Quedan 1»; el Supervisor cuenta y merma la cerveza (por unidades) y lee su kardex; y el Administrador ve la regla de la sucursal en Ajustes › Inventario y el destino de los sobrantes en el producto. Una prueba más mira la pantalla en una tableta (768 × 1024), donde el stock y el kardex pasan a tabla. La empresa, las personas, las mesas y la carta se crean por la API (`e2e/ayudas-inventario.ts`); lo demás se hace desde la PWA, y cada escritura se comprueba con la `Idempotency-Key` que mandó la PWA. Necesita la base preparada y con la semilla, como las demás E2E.

```bash
pnpm --filter @restaurante/app e2e inventario.spec.ts
```

## E2E de las compras (7b)

`e2e/inventario-compras.spec.ts` (7b, criterio 100) recorre el ingreso de mercadería de punta a punta, contra la API real y PostgreSQL, sin mocks. La Cajera crea el proveedor y registra 24 «Cerveza Pilsen» con factura desde Mercadería de Caja; el Supervisor ve el costo promedio y el valor en el stock, el kardex con el ingreso, fija un mínimo de 30 y ve el aviso del inicio y la lista de alertas; la Cajera no ve alertas. Dentro del mismo archivo, la prueba de la tableta abre un contexto de 768 × 1024. El producto lo crea por la API el helper `e2e/ayudas-inventario.ts`, igual que en la E2E de 7a. Corre en el proyecto `celular`; el proyecto `tablet` solo repite `caja`, `facturacion` y `pedidos`, así que esta prueba no corre en él. Necesita la base preparada y con la semilla, como las demás E2E de la PWA.

```bash
pnpm --filter @restaurante/app e2e inventario-compras.spec.ts
```

## "Pendiente de envío"

Las escrituras de la carta y de Disponibilidad no se pierden por un microcorte. `src/lib/envios.ts`
(`enviarSinPerder`) manda la escritura con **una** clave de idempotencia y, si la red no responde, sigue
esperando y reenvía con la misma clave (el servidor la aplica una sola vez). Mientras espera, la pantalla
dice **"Pendiente de envío"**, el cambio se ve como si ya estuviera hecho y el banner de "Sin conexión" lo
cuenta. Lo que la persona escribió sigue en su formulario. Reintenta unos 35 minutos y luego avisa del error.

Dos límites que conviene conocer:

- **La cola vive en memoria.** Si se recarga o se cierra la pestaña, los envíos que esperaban la red se
  pierden. Por eso la app pide confirmación al salir (`beforeunload`) mientras haya alguno pendiente, y la
  persona debe volver a hacer ese cambio.
- **Un envío pendiente pertenece a la sesión que lo pidió.** Guarda quién lo pidió (el token) y en qué
  sucursal. Si la sesión se cierra, entra otra persona (también con "Cambiar usuario") o cambia la sucursal
  mientras espera, el envío se cancela y **no** sale con la sesión nueva: la auditoría no debe atribuir un
  cambio a otra persona ni aplicarlo en otra sucursal. La pantalla (o, si ya no está, un aviso global
  hasta que se toca "Entendido") dice, por ejemplo, "No se envió: cambiaste de usuario".

## Salón y tiempo real

El destino inicial sale del rol y del plan (`modulos/acceso/navegacion.ts`): "Salón" para quien atiende mesas,
"Cocina" para quien solo usa la cocina. `lib/tiempo-real.ts` abre una conexión de Socket.IO por sesión
(`socket.io-client` se carga bajo demanda, no cuenta en el paquete inicial), invalida las consultas de
TanStack Query con cada evento y se reconecta a 1, 2, 5 y 10 s. Sin conexión, las pantallas en vivo se
refrescan cada 30 s con `ETag` y `X-Actividad: segundo-plano` (`useIntervaloDeSondeo`). Se cierra al salir,
al cambiar de usuario y al cambiar de sucursal. En las pruebas, `test/preparar.ts` instala sockets de mentira.

La pantalla de cocina y barra es `/cocina` (`modulos/cocina`): comandas en orden de llegada, filtros de estación que se recuerdan, tiempo transcurrido con avisos a los 10 y 20 minutos, «Preparando», «Listo», «Todo listo» y «Enterado», sonido que se puede silenciar (`sonido.ts`) y comandas recientes. Cada «Listo» avisa en el salón a quien comandó y al mozo responsable (lista «Avisos»). En un iPad o una tableta conviene dejarla en primer plano: en segundo plano, el navegador corta la conexión, y al volver la pantalla se pone al día.

## Aviso de impresión

`BannerDeImpresion` (en `AppLayout`, así que sale en todas las pantallas de la sucursal) avisa, en un banner ají con palabras, cuando el puente de impresión está desconectado (más de 60 s sin señal), cuando no hay puente vinculado o cuando una impresora no responde, siempre con los tickets que quedan en cola. No sale si la sucursal no tiene impresoras. La consulta `GET /impresion/estado` (`modulos/impresion/estado.ts`) se repite cada 15 s con `X-Actividad: segundo-plano` y al instante con el evento `impresion.estado`; la comparten el banner, la etiqueta de impresión del KDS y Ajustes › Impresión (que ya no sondea por su cuenta). Un puente que deja de latir se nota entre dos consultas porque se calcula con la hora de la API (`ahora` más lo transcurrido). Una impresora «sin datos» (por ejemplo, una Bluetooth) no es un fallo y no avisa. El código del inicio no importa `lib/monto.ts` ni `decimal.js`.

## Ver las fotos de los productos en desarrollo

Las fotos de la carta las guarda y las sirve la API. En desarrollo, arranca la API con
`ARCHIVOS_DRIVER=disco` (es el valor por defecto con `NODE_ENV=development`): las guarda en la carpeta
`ARCHIVOS_DIRECTORIO` (por defecto `./archivos`, ignorada por git) y las sirve en
`http://localhost:3000/archivos/*` (`ARCHIVOS_URL_PUBLICA`). La PWA solo usa la dirección que le da la API
en cada producto (`fotoUrl`), de otro origen: la API ya manda las cabeceras CORS y CORP necesarias. Con
`ARCHIVOS_DRIVER=memoria` (pruebas) las fotos no se pueden ver; en producción son de Cloudflare R2.
