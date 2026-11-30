# 007 · Plan técnico

Entregas 7a (stock en la operación) y 7b (compras y costo promedio), pendientes de la aprobación del usuario. Los números entre paréntesis son criterios de `spec.md`; "pregunta N" remite a "Preguntas abiertas" y "decisión N" a "Decisiones del especificador". Se ejecuta 7a completa y después 7b.

## Módulos afectados

### Entrega 7a

- `packages/dominio`:
  - `src/inventario/catalogos.ts`: `TIPOS_MOVIMIENTO` (`VENTA`, `DEVOLUCION`, `CARGA`, `AJUSTE`, `MERMA`, `INGRESO`, `ANULACION_INGRESO`), `ORIGENES_MOVIMIENTO` (`ENVIO`, `ANULACION`, `CARGA`, `AJUSTE`, `MERMA`, `CIERRE_DIA`, `INGRESO`, `ANULACION_INGRESO`), `DESTINOS_SOBRANTES` (`MERMA`, `DIA_SIGUIENTE`), `TIPOS_OPERACION_STOCK`, `LIMITE_SALDO = 9999999`, `ACTOR_CIERRE = 'sistema:cierre-porciones'`. Los de 7b se agregan ahí mismo.
  - `src/inventario/porciones.ts` (ruta crítica P1): `cierrePendiente`, `saldoVigente`, `instanteDeCierre` (4, 5). `instanteDeCierre` se apoya en la misma aritmética de `dia-operativo.ts` (Lima sin horario de verano).
  - `src/inventario/salidas.ts` (P1): `evaluarSalida`, `evaluarEntrada`, `diferenciaDeConteo` (6 a 8).
  - Entrada propia `@restaurante/dominio/inventario` en `package.json` (`exports`) y alias en `apps/app/vite.config.ts`, como la de caja.
  - `src/carta/catalogos.ts` reexporta `DESTINOS_SOBRANTES`.
  - Pruebas protegidas en `test/inventario/`.
- `packages/contratos`: `src/inventario.ts` (nuevo: `reglasInventarioEntrada/Respuesta`, `reglasComanderoRespuesta`, `porcionesRespuesta`, `cargaEntrada`, `ajusteEntrada`, `mermaEntrada`, `operacionStockRespuesta`, `stockSucursalRespuesta`, `stockProducto`, `kardexConsulta`, `kardexRespuesta`, `movimientoKardex`, evento `inventarioStockEvento`); `src/carta.ts` (`destinoSobrantes` opcional en las entradas de producto y obligatorio en `productoRespuesta`); `src/errores.ts` (`STOCK_INSUFICIENTE`, `CANTIDAD_FUERA_DE_RANGO`, `faltantes`).
- `apps/api`:
  - `src/modulos/inventario/` (nuevo, dueño de `inventario_sucursal`, `stock_sucursal`, `movimiento_kardex`, `operacion_stock`): ver "Estructura".
  - `src/modulos/carta/`: columna `destino_sobrantes` en `productos.service.ts` (lectura, alta, edición y auditoría); `CartaDisponibilidadService.agotarPorStock` y `reactivarPorStock`; `CartaConsultaService.controlDeStock` y `productosConControl`.
  - `src/modulos/pedidos/inventario/inventario.module.ts`: la clase pasa a `PuertoInventarioModule`; `registrar(puerto?: InventarioPuerto | 'real')` resuelve el token: un objeto → `useValue`; `'real'` → `useExisting: InventarioService`; `undefined` → `InventarioNulo` en `NODE_ENV=test` y `InventarioService` fuera de `test` (9, decisión 1). El puerto (`inventario.puerto.ts`) no cambia.
  - `src/app.module.ts`, `src/aplicacion.ts`, `src/crear-worker.ts`: la opción `inventario` acepta `'real'`; el worker expone `cierrePorciones`.
  - `src/modulos/facturacion/` (solo `TrabajoEnSegundoPlano`, o su equivalente del worker): programa `CierrePorciones.barrer()` cada 5 minutos junto al barrido de envíos (37).
  - `src/migraciones/`: ver "Migraciones".
  - Pruebas protegidas en `test/inventario-critica/`; no protegidas en `test/inventario/`.
- `apps/app`:
  - `src/modulos/inventario/` (nuevo, bajo demanda): `InventarioPagina` (stock), `ContarHoja` (ajuste), `MermaHoja`, `KardexPagina`, `inventario.ts` (consultas y mutaciones con IK e `id` del cliente).
  - `src/modulos/disponibilidad/`: `PorcionesSeccion.tsx` y `porciones.ts` (lista y carga) en `DisponibilidadPagina`.
  - `src/modulos/salon/`: `comandero.ts` (cantidades del borrador con las partes de la carta, aviso y bloqueo), `CartaDelComandero.tsx` ("Quedan N" y "Sin stock"), lectura de `GET /salon/stock` y `GET /inventario/reglas`, escucha de `inventario.stock`, manejo de `STOCK_INSUFICIENTE`.
  - `src/modulos/carta/ProductoFormularioPagina.tsx` y `producto-form.ts`: "Al cierre del día…".
  - `src/modulos/administracion/inventario/ReglasInventario.tsx` (Ajustes › Inventario).
  - `src/modulos/acceso/navegacion.ts`: el destino "Inventario" para quien tiene `AJUSTAR_STOCK` con el módulo.
  - E2E en `apps/app/e2e/` (99).

### Entrega 7b

- `packages/dominio/src/inventario/`: `costos.ts` (66 a 70), `alertas.ts` (`bajoMinimo(saldo, minimo)`, `cruzaMinimo(antes, despues, minimo)`), `TIPOS_DOCUMENTO_INGRESO` en `catalogos.ts`. Pruebas del desarrollador en `packages/dominio/test/inventario/costos.spec.ts` (no protegidas).
- `packages/contratos/src/inventario.ts`: `proveedorEntrada`, `proveedorModificarEntrada`, `proveedorRespuesta`, `ingresoEntrada`, `ingresoRespuesta`, `ingresosRespuesta`, `anulacionIngresoEntrada`, `stockMinimoEntrada`, `alertasRespuesta`, evento `inventarioAlertaEvento`; `stockSucursalRespuesta.totalValorizado`.
- `apps/api/src/modulos/inventario/`: `proveedores.controller.ts` y `proveedores.service.ts` (dueño de `proveedor`), `ingresos.controller.ts` e `ingresos.service.ts` (dueño de `ingreso_mercaderia` y su detalle), `minimos.controller.ts`, `alertas.service.ts`; cambios en `movimientos.ts` (costos de cada movimiento y el cruce del mínimo).
- `apps/app`: `src/modulos/inventario/` (`IngresoPagina`, `IngresosLista`, `ProveedoresPagina`, `AlertasLista`, columnas de costo en stock y kardex, `MinimoHoja`), "Mercadería" en `src/modulos/caja/` para el Cajero, `AvisoDeAlertasStock` en el inicio de Supervisor y Administrador.

## Diseño

### Estructura

```
apps/api/src/modulos/inventario/
  inventario.module.ts           importa Carta, Plataforma, Auditoría, Seguridad; exporta InventarioService,
                                 InventarioConsultaService y CierrePorciones
  inventario.service.ts          implementa InventarioPuerto (alEnviar, alAnular, disponibles)
  movimientos.ts                 MovimientosDeStock: el único que escribe stock_sucursal y movimiento_kardex
                                 (tomar filas en orden, cierre pendiente, evaluar, insertar, agotar/reactivar,
                                 registrar eventos); lo usan todos los servicios de abajo
  reglas.controller.ts           /sucursales/:sucursalId/inventario, /inventario/reglas
  reglas.service.ts              inventario_sucursal
  porciones.controller.ts        GET /inventario/porciones, POST /inventario/cargas
  ajustes.controller.ts          POST /inventario/ajustes, POST /inventario/mermas
  operaciones.service.ts         cargas, ajustes y mermas (operacion_stock, huella, réplicas, auditoría)
  consultas.controller.ts        GET /inventario/stock, GET /inventario/productos/:productoId/kardex
  inventario-consulta.service.ts saldos vigentes, stock y kardex (también para reportes, más adelante)
  cierre-porciones.ts            CierrePorciones.barrer() (worker)
  eventos-inventario.ts          inventario.stock (y en 7b inventario.alerta), después de confirmar
  errores-inventario.ts          stockInsuficiente(faltantes), cantidadFueraDeRango()
```

Dependencias: inventario → carta (`CartaConsultaService`, `CartaDisponibilidadService`), plataforma (`SucursalesConsultaService.horaCorte`, `SuscripcionService.modulosDeSucursal`, lista de empresas para el barrido), auditoría, seguridad (`SesionActual`, `UsuariosConsultaService.nombres` para el kardex). Pedidos no depende de inventario: define el token `INVENTARIO` y `PuertoInventarioModule` lo resuelve con `useExisting` del servicio que exporta `InventarioModule` (global). Inventario no lee tablas de pedidos ni de carta.

### Flujo de `alEnviar` (11 a 23; ruta crítica P2)

Corre dentro de la transacción del envío (o de la venta de mostrador), después de guardar ítems y comandas, como hoy.

1. Si `partes` está vacío, termina sin consultar nada.
2. `SuscripcionService.modulosDeSucursal(sucursalId)`: sin `INVENTARIO`, termina (10).
3. Lee las reglas de la sucursal (`bloquear_unidades_sin_stock`, sin fila `false`), la hora de corte y calcula `hoy` con el reloj de la API.
4. `CartaConsultaService.controlDeStock(productoIds)` (una consulta): el destino de los sobrantes de cada producto (para el cierre pendiente). El tipo que rige es el de la parte (decisión 5).
5. `MovimientosDeStock.tomar(sucursalId, productoIds)`: `INSERT INTO stock_sucursal … ON CONFLICT DO NOTHING` con las filas **en orden de `producto_id`** y después `SELECT … FOR UPDATE … ORDER BY producto_id` (ver "Orden de los cerrojos").
6. Para cada fila con cierre pendiente (`cierrePendiente`), registra el cierre (`MERMA` con fecha `instanteDeCierre` y actor del sistema, o solo el cambio de día) y anota los productos a agotar.
7. `evaluarSalida({ partes, saldos vigentes, bloquearUnidades })`. Si no es `ok`, lanza 422 `STOCK_INSUFICIENTE` con `faltantes` (o `CANTIDAD_FUERA_DE_RANGO`): la transacción del envío se revierte entera, también el cierre del paso 6 (lo volverá a registrar la siguiente operación o el barrido).
8. Inserta un `VENTA` por parte (un solo `INSERT … SELECT FROM jsonb_to_recordset`), con `numero = ultimo_numero + 1`, el `saldo`, `fecha`, `dia_operativo`, origen `ENVIO` y `envioId`; en 7b además el costo (`costoDeSalida`). Actualiza las filas (`saldo`, `ultimo_numero`, `dia_saldo` = hoy para las porciones).
9. Para los productos que se agotan (`seAgota`, y los del cierre con merma), en orden de `producto_id`: `CartaDisponibilidadService.agotarPorStock` (bloquea el producto `FOR NO KEY UPDATE`, como `marcarAgotado`; no pisa un agotado vigente; audita y registra `carta.disponibilidad`).
10. Registra `inventario.stock` con los productos tocados (y en 7b `inventario.alerta` por cada cruce). Los eventos salen después de confirmar, como los de pedidos.

`alAnular` sigue los pasos 2 a 6 y 8 con `DEVOLUCION` (+n) o el par `DEVOLUCION` y `MERMA` (25), sin el paso 7 salvo `evaluarEntrada` (rango); en el paso 9, `reactivarPorStock` para las porciones que pasan de 0 a más. `disponibles` hace los pasos 2 a 4 y una lectura sin bloqueo de las filas, y devuelve `saldoVigente` (49): cuatro consultas fijas.

Las cargas, los ajustes, las mermas, el cierre del barrido y los ingresos de 7b usan el mismo `MovimientosDeStock` con su propio tipo de movimiento, así el orden de cerrojos, el cierre pendiente, el invariante del kardex (22) y los eventos son uno solo.

### Orden de los cerrojos

| Operación | Orden |
| --- | --- |
| Envío (004) | orden (`FOR UPDATE`) → `producto` (`FOR KEY SHARE`, **una sola pasada ascendente por id** de todo lo que las líneas pueden tocar, **antes** de leer el tipo de control de la carta: `CartaVentaService.bloquearProductosDeLineas`, que llama a la función `bloquear_productos_de_venta`; es un punto fijo: con los cerrojos tomados vuelve a mirar la estructura y, si aparece un producto nuevo, suelta todo y repite desde cero con el conjunto ampliado, tope de 5 intentos; rondas 3 y 4) → lectura de la carta (`prepararLineas`; si lo que tocan las líneas no está en lo bloqueado, el producto se pide **sin esperar**, `SKIP LOCKED`, y se vuelve a leer; si no se puede, 409 `CONFLICTO`) → inserción de `envio` → ítems y comandas (inserciones; las llaves foráneas a `producto` ya están cubiertas) → `stock_sucursal` en orden de `producto_id` (inserción y `FOR UPDATE`) → `producto` para agotar, en orden de `producto_id` (`FOR NO KEY UPDATE`, dentro de carta). Ya no hay un segundo candado de pedidos después de insertar el envío |
| Venta de mostrador (006) | consultivo `cobro-id` → turno (`FOR SHARE`) → emisor (`FOR SHARE`) → contador de llamado → envío como arriba (orden nueva) → serie → cuota |
| Anulación de ítem u orden (004) | orden (`FOR UPDATE`) → ítems (`FOR UPDATE`) → `stock_sucursal` en orden → `producto` para reactivar o agotar |
| Carga, ajuste, merma | consultivo `operacion-stock:<empresaId>:<id>` (réplicas simultáneas) → `producto` (`FOR KEY SHARE`, ascendente por id, con el tipo de control leído después: `CartaConsultaService.bloquearYLeerControlDeStock`) → `stock_sucursal` en orden → `producto` (agotar o reactivar, compatible con el `KEY SHARE` propio) |
| Ingreso y su anulación (7b) | consultivo `ingreso:<empresaId>:<id>` → proveedor (`FOR SHARE`, que no se desactive en medio) → `stock_sucursal` en orden |
| Cierre del barrido | lista de filas vencidas sin bloquear → `producto` (`FOR KEY SHARE`, ascendente por id, tipo leído después) → `stock_sucursal` de las vencidas en orden, `FOR UPDATE SKIP LOCKED` (si una operación la tiene, ella registra el cierre) → `producto` |
| Agotado manual (003) | `producto` (`FOR NO KEY UPDATE`); no toca stock |
| `PATCH` de grupo de modificadores (003, corregido en la ronda 5) | consultivo por el id del grupo (los `PATCH` del mismo grupo se turnan; lo que se lee sin bloquear no cambia) → `producto` ligados que hay que validar (`FOR SHARE`, ascendente por id, `validarLigados`) → grupo (`FOR UPDATE`) → sus modificadores (`FOR UPDATE`, por id). Antes tomaba el grupo y los modificadores y después los productos: cerraba un ciclo de tres con el agotado del envío y el armado del menú del día |
| Armado del menú del día (003) | menú (`FOR NO KEY UPDATE`) → modificadores elegidos (`FOR SHARE`, por id). Ya seguía la regla |
| Edición de producto (003) | consultivo por el id del producto → familia de destino (`FOR UPDATE`) → `producto` propio y componentes (`FOR UPDATE`, por id) → grupos asignados (`FOR SHARE`, por id; antes iban antes que el producto, ronda 5). Un alta de producto lee familia, estación, componentes y luego grupos. Después de lo anterior: `producto` (`FOR UPDATE`); si cambia `tipoControlStock` lejos de `PORCIONES`, después `stock_sucursal` de ese producto (`FOR UPDATE`, que espera) para registrar el cierre pendiente y limpiar `dia_saldo` (ronda 2). No cierra ciclo: quien tiene una fila de stock del producto tiene antes su `KEY SHARE`, que el `FOR UPDATE` del `PATCH` espera |

Regla general (ronda 5): quien necesite candados de `producto` y de modificadores o grupos toma siempre primero los de `producto` (ascendente por id) y después los de grupos y modificadores. Nadie toma `stock_sucursal` después de `producto` ni de `serie`, salvo el `PATCH` que cambia el tipo de control (ver la fila de arriba: todo el que retiene una fila de ese producto ya tiene su `KEY SHARE`, así que el `PATCH` nunca espera una fila retenida por alguien que espere el producto), y nadie toma una orden después de `stock_sucursal`: no hay ciclos (21). Las inserciones en `stock_sucursal` van ordenadas para que dos `INSERT … ON CONFLICT` con los mismos productos en otro orden no se esperen cruzados en el índice único. El `INSERT` en `stock_sucursal` toma `FOR KEY SHARE` sobre `producto` por la llave foránea, que no choca con el `FOR NO KEY UPDATE` del agotado.

### Cierre del día (35 a 38)

- `stock_sucursal.dia_saldo` guarda el día operativo del último movimiento de una porción. Toda lectura calcula `saldoVigente(estado, hoy)`; toda escritura registra antes el cierre pendiente (paso 6). Así no hace falta una tarea a la hora exacta.
- `CierrePorciones.barrer()` recorre las empresas activas con un actor de sistema y su contexto de empresa (como `BarridoEnviosPse` de 6b), y por cada sucursal con su `hoy` toma con `SKIP LOCKED` las filas con `dia_saldo < hoy`, pide a carta el tipo y el destino, y registra el cierre (los `UNIDADES` solo limpian `dia_saldo`). Una transacción por sucursal; un error se registra y sigue con la siguiente. El índice único parcial por `(producto_id, sucursal_id, dia_cerrado)` es la red si una operación y el barrido lo intentan a la vez: el que pierde vuelve a leer la fila y sigue.
- El destino que rige es el vigente cuando se registra el cierre (a lo sumo 5 minutos después de la hora de corte, por el barrido).

### Réplicas e idempotencia (19, 33, 43, 74)

- **Envío:** no cambia (004). Además, índice único parcial `(empresa_id, origen, origen_id, producto_id, tipo)` para origen `ENVIO`: un segundo registro de la misma venta falla con violación de unicidad y la transacción se revierte (la traducción de errores de 003 lo convierte en 409 `CONFLICTO`, que al repetirse devuelve el envío guardado).
- **Cargas, ajustes y mermas:** como los envíos de 004. `Idempotency-Key` obligatoria (interceptor de 002) y, además, el `id` del cliente en `operacion_stock` con su `huella_entrada` (sha-256 de las líneas normalizadas: ids en minúsculas, ordenadas por producto, y el motivo): mismo `id` y misma huella → devuelve la operación guardada (se arma desde sus movimientos); otra huella → 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`. Un cerrojo consultivo de transacción por el id serializa las réplicas simultáneas.
- **Anulaciones:** sin índice propio (riesgo aceptado en `spec.md`); las garantiza pedidos.
- **Ingresos (7b):** igual que las cargas, con la huella de proveedor, documento, fecha, líneas y observación.

### Eventos

`EventosInventario.stock(sucursalId, productoIds)` acumula en la transacción los productos tocados y publica un solo `inventario.stock` al confirmar (con `null` si pasan de 100). Usa el `PublicadorEventos` de 003 (Socket.IO con el adaptador de PostgreSQL en la API; el emisor de PostgreSQL en el worker). En 7b, `inventario.alerta` por producto que cruza el mínimo.

### Costos (7b)

- `MovimientosDeStock` calcula el costo de cada movimiento con `packages/dominio/src/inventario/costos.ts` y guarda `costo_unitario`, `costo_total` y `costo_promedio` (después) en el movimiento, y el promedio en `stock_sucursal`. Los movimientos de 7a quedan con `null` (81).
- El cruce del mínimo se calcula con el saldo antes y después de cada operación; `stock_sucursal.bajo_minimo_desde` guarda desde cuándo, para `GET /inventario/alertas` sin recorrer el kardex.

### PWA

- El comandero ya pinta "Sin stock" para un agotado `SIN_STOCK` (`comandero.ts:56`). Se agrega la cantidad: `GET /salon/stock` de los productos con control de la carta visible (más los productos ligados y componentes de los combos visibles), con un `Map` por producto; `consumoDelBorrador(borrador, carta)` suma las partes de cada línea con las mismas reglas de `partesDeStock` (se reutiliza `partesDeStock` de `packages/dominio` con una línea armada desde la vista de la carta).
- Presupuesto: las pantallas de inventario van bajo demanda; el comandero solo suma unas decenas de líneas. Medir con `pnpm --filter @restaurante/app presupuesto` en la fase A (T1).
- Línea de base medida (2026-11-29, fase A, T1; antes de tocar la PWA): paquete inicial de **160,6 kB gzip** de un límite de 170 kB, es decir, un margen de **9,4 kB**; 128 bloques bajo demanda. Para medir hay que construir antes los `dist` de `@restaurante/dominio`, `@restaurante/contratos` y `@restaurante/ui`.
- Medición final de 7a (2026-11-29, C4, T17 a T19): paquete inicial de **161,6 kB gzip** de 170 kB, margen de **8,4 kB** (+1,0 kB sobre la línea de base: el destino `inventario` de la navegación, el evento `inventario.stock` en `lib/tiempo-real.ts`, `faltantes` en `ErrorApi` y las rutas lazy de `App.tsx`); 139 bloques bajo demanda. Todo lo nuevo va en bloques aparte: el comandero con stock (`stock.ts`, `useStockDelComandero.ts`) dentro del bloque ya lazy del comandero y del mostrador; Inventario, Contar, Merma, Kardex y Ajustes › Inventario, cada uno su bloque; «Porciones del día» como bloque lazy dentro de Disponibilidad.

## Decisiones

| Decisión | Alternativa descartada | Motivo |
| --- | --- | --- |
| Una carpeta con dos entregas (7a, 7b) | Dos carpetas `007a-…` y `007b-…` | Es el patrón de 004 y 006 |
| Ajustes, mermas, kardex y cierre de porciones en 7a | En 7b, como propuso el orquestador | Sin ajustes no hay forma de fijar el stock de unidades; el cierre define lo disponible (spec, "Entregas") |
| Puerto real; `InventarioNulo` por defecto solo en `test` | Real en todos lados | Las pruebas protegidas de 004 a 006 envían porciones sin cargar (decisión 1) |
| Firma del puerto sin cambios; `faltantes` por producto | Agregar las partes por línea al puerto | Las pruebas protegidas de 004 afirman la entrada exacta (decisión 2) |
| `GET /salon/stock` sin cambios; `GET /inventario/reglas` aparte | Agregar campos a `stockSalonRespuesta` | Pruebas protegidas con `toEqual` (decisión 4) |
| Un `MovimientosDeStock` que escribe todo | Cada servicio con su SQL | Un solo orden de cerrojos, un solo invariante |
| Cierre perezoso más barrido | Tarea programada por sucursal a su hora de corte | Sin tareas a hora fija (patrón de 003); el resultado no depende de quién lo registra (decisión 6) |
| `SKIP LOCKED` en el barrido | Esperar el cerrojo | El barrido nunca frena una venta; la operación que tiene la fila registra el cierre |
| Agotado del sistema `REACTIVAR` con reactivación solo de `SIN_STOCK` | `FIN_DEL_DIA` | Una porción en 0 que pasa al día siguiente no debe aparecer vendible (decisión 8) |
| Anulación con merma como `DEVOLUCION` + `MERMA` | Sin movimientos (el stock ya salió) | Las mermas por anulación cuentan en los reportes (decisión 7) |
| `movimiento_kardex` solo `SELECT` e `INSERT` | `UPDATE` para correcciones | Kardex inmutable; se corrige con un movimiento (48) |
| Saldo entero en la unidad de venta | `NUMERIC` con decimales | Las ventas son enteras; sin recetas no hay fracciones (pregunta 13) |
| Promedio con 6 decimales, totales con 2 | 2 decimales en todo | Con 2 decimales el promedio de compras por caja se deforma rápido |
| Rutas de proveedores bajo `/inventario` | `/proveedores` | La clasificación de rutas queda en un solo prefijo |
| Clase del puerto renombrada a `PuertoInventarioModule` | Otro nombre para el módulo nuevo | El módulo de dominio se llama como su carpeta, igual que los demás |
| `stockSalonRespuestaSchema.disponible` pasa de `nonnegative()` a `int()` (admite negativos) | Dejarlo `nonnegative()` y truncar en 0 | El criterio 49 exige mostrar el saldo negativo de unidades vendidas de más; no es una prueba protegida de 004, así que se puede relajar (decisión del orquestador tras revisar P2) |
| El autor del cierre del día lo pone la base: trigger `trazabilidad_cierre` (`BEFORE INSERT … WHEN (NEW.origen = 'CIERRE_DIA')`) en `movimiento_kardex` | Fijar un segundo actor en la transacción, o registrar el cierre en otra transacción | El actor de la transacción se fija una sola vez y el cierre se escribe dentro de la transacción de quien lo dispara (criterios 28, 36 y 57); en otra transacción esperaría la fila bloqueada y un rechazo dejaría el cierre escrito (decisión del implementador en C2, confirmada por el orquestador) |
| `MovimientosDeStock.registrar` escribe el cierre pendiente junto con los movimientos de la operación, después de evaluar | Escribir el cierre al tomar las filas (paso 6 antes del 7) | El resultado es el mismo (si se rechaza, todo se revierte) y un rechazo no hace escrituras inútiles |
| `ErrorAplicacion.detalle.faltantes` y el filtro global lo devuelven en el cuerpo del 422 | Un error propio de inventario | `faltantes` ya está en `errorRespuestaSchema`; el filtro copia los campos del detalle como con `diferencias` |
| `operacion_stock.lineas jsonb` guarda la respuesta de las líneas de cada carga, ajuste o merma (migración 4); la réplica la devuelve tal cual | Armar la réplica desde los movimientos del kardex | La línea de un ajuste sin diferencia (`cantidad: 0`, criterio 39) no registra movimiento y no habría de dónde sacar su producto ni sus saldos (decisión del implementador en C3) |
| La `cantidad` de cada línea de `operacionStockRespuesta` es la del movimiento, con signo: carga positiva, ajuste con la diferencia y merma negativa; el autor de una sesión de soporte se muestra como `PERSONA` con el id del superadministrador y el nombre `Soporte` | Una merma con cantidad positiva; un tercer tipo de autor | `autorMovimiento` solo admite `PERSONA` y `SISTEMA` (criterio 47) y el superadministrador no es una persona de la empresa pero sí quien hizo la operación (criterio 57) (decisión del implementador en C3) |
| El barrido toma las filas vencidas con `MovimientosDeStock.abrirVencidas` (un solo `SELECT … FOR UPDATE SKIP LOCKED` por sucursal, en orden de `producto_id`) y las cierra con el mismo `registrar` de las demás operaciones; una fila que ya no es una porción solo limpia su `dia_saldo` | Una consulta por fila, o un SQL propio del barrido | Un solo escritor del kardex y de `stock_sucursal`; `SKIP LOCKED` nunca espera, así que no cierra ciclos con los demás cerrojos (decisión del implementador en C3) |
| `CierrePorciones.barrer()` devuelve `Promise<{ empresas: number, cierres: number }>` | `Promise<void>` | P3 necesita confirmar cuántas empresas y cierres procesó el barrido sin leer el kardex entero; `crearWorker(...).cierrePorciones` expone el mismo resultado (decisión del orquestador tras revisar P3) |
| El barrido calcula `hoy` de cada sucursal con el reloj inyectado (`Reloj`), nunca con el reloj del sistema | Leer la hora del sistema dentro del barrido | Así las pruebas con `RelojManual` controlan el barrido igual que el resto de la ruta crítica, sin depender de la fecha real (decisión del orquestador tras revisar P3) |

## Decisiones tras la ronda 2 de ataque adversarial (2026-11-30)

La ronda 2 atacó la corrección de la ronda 1 y encontró 3 fallas: una condición de carrera real entre un `PATCH` de `tipoControlStock` y las cargas/ajustes/mermas/el barrido (que deja agotados huérfanos y `dia_saldo` inconsistente según quién gane la carrera), un `PATCH` que borra un cierre ya vencido sin registrarlo, y productos `SIN_CONTROL` con saldo que la PWA ofrece en Contar/Merma pero la API rechaza siempre, dejándolos varados para siempre.

| Decisión | Alternativa descartada | Motivo |
| --- | --- | --- |
| Cargas, ajustes, mermas y el barrido toman el mismo candado de `producto` (`FOR KEY SHARE`, ascendente por id) que ya toman el envío y la anulación, **antes** de leer el tipo de control vigente y antes de tomar la fila de `stock_sucursal`. Se expone como un método público de carta (reutilizando la lógica de `bloquearEnOrden`) para que inventario no duplique el candado. | Dejar que cada operación lea el tipo de control sin candado, como hoy | Es la misma clase de abrazo/carrera que la falla 3 de la ronda 1, solo que sin ciclo: aquí la carrera deja un resultado distinto según quién gane, no un deadlock. Serializar con el mismo candado que ya usa el `PATCH` (`bloquearEnOrden`) elimina la ventana. |
| Un `PATCH` que cambia `tipoControlStock` lejos de `PORCIONES` registra primero el cierre pendiente (si ya correspondía, con su propio movimiento `MERMA`/paso de día y su fecha real), usando el mismo `MovimientosDeStock.abrir`/`registrar` que cualquier otra operación, y solo entonces limpia `dia_saldo`. Nunca lo limpia sin antes dejarlo asentado en el kardex si ya estaba vencido. | Limpiar `dia_saldo` directamente con `SKIP LOCKED`, como hace hoy `olvidarDiaDeSaldo` | Viola el criterio 36 ("el resultado es el mismo sin importar quién lo registre ni cuándo"): un cierre que ya correspondía desde la hora de corte no puede desaparecer porque alguien cambió el tipo del producto antes de que el barrido pasara. |
| Un ajuste o una merma aceptan un producto `SIN_CONTROL` **si tiene una fila de `stock_sucursal` existente** (tuvo control antes), para poder llevar su saldo a 0 y cerrarlo; uno que nunca tuvo control (sin fila) sigue dando 422 `REFERENCIA_INVALIDA`. La PWA ya no necesita filtrar nada en Contar/Merma: lo que `GET /inventario/stock` ofrece, la API lo acepta. | Que la PWA deje de ofrecer los `SIN_CONTROL` en Contar/Merma, y queden varados para siempre | Extiende el mismo principio de "conserva su kardex" de la ronda 1 (decisión 5): un producto con historia de stock necesita una vía para cerrarlo a 0, no solo para consultarlo. |

## Decisiones tras la ronda 3 de ataque adversarial (2026-11-30)

La ronda 3 atacó lo que dejaron las dos rondas anteriores y encontró 2 fallas más, además de una observación. La corrección de la ronda 2 cerró la carrera del `PATCH` de `tipoControlStock` para cargas, ajustes, mermas y el barrido, pero no para el envío (y, por él, la venta de mostrador): `prepararLineas` sigue leyendo el tipo de la carta antes de que `bloquearProductosDeLineas` tome el candado. Y el gancho nuevo de la ronda 2 (`cerrarAlDejarDeSerPorcion`) registra el cierre vencido sin mirar si la sucursal tiene el módulo `INVENTARIO`, al revés que el barrido.

| Decisión | Alternativa descartada | Motivo |
| --- | --- | --- |
| El envío determina el conjunto completo de productos involucrados (línea, componentes de combo, ligados por modificador, el propio combo/menú) y llama a `bloquearProductosDeLineas` (el mismo candado `FOR KEY SHARE` ascendente que ya usan operaciones y el barrido) **antes** de leer el `tipoControlStock` de cada parte, no después de insertar la fila de `envio` como hoy. Solo entonces fija el tipo de cada parte y evalúa bloqueo/agotado. | Dejar el candado donde está hoy (después de `prepararLineas`) | Es la misma carrera que cerró la ronda 2 para operaciones y el barrido, sin cerrar para el envío: con un `PATCH` de tipo intercalado, el envío puede vender una porción con saldo 0 como si no tuviera control, o rechazar una venta de unidades que no debía bloquearse (falla 1 de la ronda 3). |
| `cerrarAlDejarDeSerPorcion` no registra nada (ni cierre, ni limpieza de `dia_saldo`) si la sucursal no tiene el módulo `INVENTARIO` en su plan; deja la fila exactamente como estaba, igual que hace el barrido | Registrar el cierre igual, como hoy | El criterio 10 dice que sin el módulo "el stock guardado no cambia... al volver el módulo, rige desde la siguiente petición con los saldos que había"; el gancho del `PATCH` no es una excepción (falla 2 de la ronda 3). El cierre que corresponda se resuelve solo cuando el módulo vuelva a estar activo y algo toque la fila. |
| Un ajuste sobre un producto `SIN_CONTROL` (con fila de stock existente) solo acepta `cantidadContada: 0`; cualquier otro valor es 422 `DATOS_INVALIDOS` con un mensaje que explica que un producto sin control solo puede cerrarse a cero | Aceptar cualquier cantidad, como hoy | La decisión de la ronda 2 fue "para poder llevar su saldo a 0", no para seguir acumulando stock de un producto que ya no se vende con control (observación de la ronda 3) |

## Decisiones tras la ronda 4 de ataque adversarial (2026-11-30)

La ronda 4 encontró que la corrección de la ronda 3 (el candado antes de leer el tipo) solo es correcta mientras la ESTRUCTURA de la carta no cambie a mitad del envío. Si el combo gana/pierde un componente, o un grupo de modificadores cambia a qué producto liga una opción, aparece un producto nuevo que el primer candado nunca bloqueó, y vuelve la misma carrera (falla 1). El segundo candado de pedidos ("red de seguridad", que corre después del `INSERT INTO envio`) intentaba tapar ese hueco, pero al pedir ids nuevos en una llamada separada rompe el orden ascendente global y forma un abrazo mortal real con el `PATCH` de un combo (falla 2, confirmado con `deadlock detected` de PostgreSQL). La causa raíz de ambas es la misma: no se puede calcular con certeza qué productos toca una línea sin leer la carta, y no se puede leer la carta con seguridad sin haber bloqueado antes exactamente esos productos. Es un problema de punto fijo, no de un candado mal puesto.

| Decisión | Alternativa descartada | Motivo |
| --- | --- | --- |
| El envío calcula su conjunto de productos a bloquear, lo bloquea entero en una sola pasada ascendente (`bloquearProductosDeLineas`), y recién entonces lee la carta (`prepararLineas`). Si los componentes/ligados reales que trae esa lectura no son subconjunto de lo ya bloqueado (la carta cambió de estructura mientras esperaba), **se revierte a un `SAVEPOINT` tomado antes del primer candado y se reintenta desde cero** con el conjunto ampliado (la unión de lo que se tenía más lo nuevo), siempre en una sola pasada ascendente por intento. Tope de 5 intentos; si no converge, 409 `CONFLICTO` para que el cliente reenvíe. Se elimina el segundo candado "red de seguridad" de pedidos: ya no hace falta y era la causa de la falla 2. | Dejar el segundo candado y solo arreglar su orden; o bloquear preventivamente toda la carta en cada envío | Es la única forma de garantizar que, dentro de un intento, el envío adquiere SIEMPRE sus candados en una sola pasada ascendente (la propiedad que evita ciclos): un candado adicional en una llamada separada, después de ya tener otros, puede pedir un id menor a uno que ya se tiene, que es exactamente el ciclo de la falla 2. Reintentar desde un `SAVEPOINT` con el conjunto ampliado conserva esa propiedad en cada intento. En la práctica, un cambio de estructura de carta a mitad de un envío es rarísimo (un Administrador editando justo esa combinación en esos milisegundos), así que el costo esperado de un reintento es casi siempre cero. |
| El `PATCH` de un grupo de modificadores (o de los componentes de un combo) **no necesita tomar ningún candado nuevo sobre los productos que pasa a ligar o dejar de ligar**: le basta con seguir tomando el candado de los productos que ya toca hoy (`bloquearEnOrden`, sin cambios) | Hacer que el `PATCH` de un grupo también bloquee los productos que liga, como ya hace el de un combo con sus componentes | Con el punto fijo del envío (decisión anterior), no hace falta: si el envío no tenía bloqueado el producto nuevo, lo descubre al leer la carta y reintenta bloqueándolo. El `PATCH` no necesita saber que un envío podría estar en curso. |
| **No es una falla, queda como caso extremo aceptado y documentado:** si una sucursal SIN el módulo `INVENTARIO` tiene un cierre de porciones vencido y, mientras el módulo sigue apagado, el producto cambia de tipo de control (deja de ser `PORCIONES`), ese cierre nunca se registra, ni siquiera cuando el módulo vuelva a activarse — porque al volver, la fila ya no es de un producto por porciones y el cierre deja de tener sentido (decisión de la ronda 1: el tipo vigente manda). | Registrar el cierre perdido en algún momento, por ejemplo al reactivar el módulo, con el tipo que tenía antes | Sería inconsistente con que "el tipo vigente del producto decide si hay cierre" (ronda 1): un cierre de porciones no puede aparecer de la nada sobre un producto que hoy no es por porciones. Es una combinación de dos condiciones infrecuentes (módulo apagado y cambio de tipo) y el efecto es menor (una merma de sobrantes que no se registra, no una pérdida de ventas ni un dato inválido en lo que se muestra hoy). |

**Implementación de la ronda 4 (desviación del implementador, a confirmar por el orquestador).** El plan pedía un `SAVEPOINT` tomado antes del primer candado. La guarda de la API (`guarda-api.ts`, criterio 22b de 002, pruebas protegidas) rechaza `SAVEPOINT`, `RELEASE` y `ROLLBACK TO` desde el código de `fn`, y relajarla es tocar la barrera de seguridad del contexto de empresa. Se obtiene el mismo efecto dentro de la base: la migración `202611300001-carta-candado-de-venta.ts` crea `public.bloquear_productos_de_venta(uuid[])` (no `SECURITY DEFINER`, solo `restaurante_api`), cuyo bloque `BEGIN … EXCEPTION` es una subtransacción: PostgreSQL suelta los cerrojos de fila tomados dentro cuando se revierte. Cada intento: (1) bloquea el conjunto candidato en una sola pasada `ORDER BY id FOR KEY SHARE`; (2) con los cerrojos tomados, recalcula la estructura (componentes de combos y ligados por modificador de las raíces); (3) si hay algo que no se bloqueó, revierte el bloque (se sueltan todos los cerrojos del intento) y repite con la unión. Tope de 5 intentos: devuelve `NULL` y el envío responde 409 `CONFLICTO` sin haber escrito nada. La ventana restante (la estructura cambia entre el último chequeo de la función y la lectura de la carta, milisegundos) la cubre el envío con `bloquearSinEsperar` y una nueva lectura (hasta 5), o 409.

## Decisiones tras la ronda 5 de ataque adversarial (2026-11-30)

La ronda 5 encontró un abrazo mortal real de tres transacciones que ninguna ronda anterior había tocado: el agotado/reactivación de un envío o una anulación (toma `producto` `FOR NO KEY UPDATE`, ascendente), el armado del menú del día (toma el menú `FOR NO KEY UPDATE` y después sus modificadores `FOR SHARE`) y el `PATCH` de un grupo de modificadores (toma el grupo y sus modificadores `FOR UPDATE` y **después** los productos ligados `FOR SHARE`). El armado ya sigue la regla correcta (productos antes que modificadores); el `PATCH` de un grupo la sigue al revés, y eso cierra el ciclo: envío espera al armado, el armado espera al `PATCH` del grupo, y el `PATCH` del grupo espera al envío.

| Decisión | Alternativa descartada | Motivo |
| --- | --- | --- |
| **Regla global nueva de "Orden de los cerrojos":** cualquier operación que necesite candados sobre `producto` y sobre modificadores/grupos de modificadores a la vez toma siempre primero los de `producto` (ascendente por id, con el conjunto conocido de antemano por el cuerpo de la petición: productos ligados, viejos y nuevos) y solo después los de modificadores/grupos. El `PATCH /carta/grupos-modificadores/:id` se corrige para que bloquee los productos ligados (`validarLigados`) ANTES de bloquear el grupo y sus modificadores, invirtiendo el orden que tiene hoy. | Dejar el orden de hoy y en vez de eso hacer que el armado del menú y el agotado del inventario tomen el candado de modificadores antes que el de producto | Es la misma clase de problema que ya resolvieron las rondas 3 y 4 (un camino que bloquea en el orden contrario al resto cierra el ciclo); la regla "producto antes que modificador/grupo" es la que YA sigue el armado del menú del día, así que conviene que todos los caminos la sigan en vez de inventar una regla nueva por camino |
| Se audita el resto de las rutas de carta que toquen modificadores o grupos a la vez que productos (por ejemplo, si existiera un alta/edición de un modificador suelto fuera del `PATCH` de grupo) para que sigan la misma regla | Corregir solo el caso exacto que reprodujo el adversarial | Evita dejar la misma clase de ciclo en un camino que la ronda 5 no probó por falta de tiempo, no porque esté a salvo |

## Migraciones

1. `202611290001-carta-destino-sobrantes.ts` (7a): `ALTER TABLE producto ADD COLUMN destino_sobrantes text NOT NULL DEFAULT 'MERMA' CHECK (…)`. Sin datos que mover (el valor por defecto rellena).
2. `202611290002-inventario.ts` (7a): `inventario_sucursal`, `stock_sucursal`, `movimiento_kardex`, `operacion_stock`, con `sqlTablaDeEmpresaTrazable` (`llaveDeEquipo: true`), llaves foráneas compuestas, `CHECK`, índices únicos parciales y privilegios del criterio 48. El `down` borra las tablas.
3. `202611290003-inventario-actor-del-cierre.ts` (7a): función `public.trazabilidad_cierre()` y trigger del mismo nombre en `movimiento_kardex`: las filas con origen `CIERRE_DIA` quedan a nombre de `sistema:cierre-porciones`, sin importar el actor de la transacción que las registra. El `down` los quita.
4. `202611290004-operacion-stock-lineas.ts` (7a, C3): `ALTER TABLE operacion_stock ADD COLUMN lineas jsonb NOT NULL DEFAULT '[]'`, la respuesta de las líneas de la operación para devolverla en una réplica. El `down` quita la columna.
5. `2026MMDD0001-inventario-compras.ts` (7b, con la fecha en que se implemente): `proveedor`, `ingreso_mercaderia`, `ingreso_mercaderia_linea`. `stock_sucursal` ya tiene `costo_promedio`, `stock_minimo` y `bajo_minimo_desde` desde la 2.

## Decisiones tras la ronda 1 de ataque adversarial (2026-11-29)

El ataque encontró 6 fallas. Tres (1b/1c combinadas abajo, 2, 3) exponen un hueco real de la especificación — qué pasa con el cierre y el agotado de porciones cuando el `tipoControlStock` de un producto cambia mientras tiene stock u operaciones en vuelo — que ni spec.md ni plan.md resolvían; las decido aquí. Las otras (1a, 4, 5) son violaciones de criterios ya escritos (16, 21, 27) y se corrigen sin nueva decisión de negocio.

| Decisión | Alternativa descartada | Motivo |
| --- | --- | --- |
| El cierre pendiente y `dia_saldo` de una fila de `stock_sucursal` se deciden siempre con el `tipoControlStock` **actual** del producto (lectura fresca de carta), nunca con el tipo que guardó una parte histórica. Cambiar el tipo no cierra nada por sí solo: si la fila no tenía `dia_saldo` (porque era `UNIDADES`), el primer movimiento después del cambio a `PORCIONES` lo fija en el día de ese movimiento, sin merma retroactiva del saldo que había. Si el producto deja de ser `PORCIONES`, `dia_saldo` vuelve a `NULL` y el cierre deja de aplicar desde ese momento. | Seguir usando el tipo de la parte para el cierre (como hoy); o mermar retroactivamente el saldo acumulado como `UNIDADES` al pasar a `PORCIONES` | El tipo de la parte (criterio 27) gobierna si una devolución ocurre y las reglas de bloqueo/agotado **de ese envío**, no la mecánica de cierre de la fila, que es una propiedad del producto vigente, no de una venta pasada. Mermar stock existente solo por un cambio de tipo sería una pérdida de inventario que nadie pidió. Corrige las fallas 1a, 1b, 1c y 2 del ataque. |
| Al cambiar `tipoControlStock` de `PORCIONES` a otra cosa, si el producto tiene un agotado vigente con `origen: 'SIN_STOCK'`, se reactiva en la misma transacción del `PATCH` (igual que `reactivarPorStock`, con su fila `reactivar_agotado`) | Dejarlo agotado hasta que algo más lo reactive | Un `SIN_STOCK` es inválido para un producto que ya no se agota solo (criterio 16); sin este ajuste queda huérfano para siempre (falla 3) |
| El envío y la anulación toman candado sobre **todos** los productos que una comanda puede tocar (líneas, componentes, ligados **y** el propio combo/menú) en una sola pasada `SELECT … WHERE id = ANY(...) ORDER BY id FOR KEY SHARE`, antes de insertar las líneas de comanda y antes de agotar, con el mismo orden ascendente por id que ya usa `bloquearEnOrden` del módulo de carta | Dejar que el candado de `producto` lo tome cada paso por su cuenta (la llave foránea de `comanda_linea` y el `FOR NO KEY UPDATE` del agotado, cada uno en su momento) | Es el ciclo de la falla 4: sin un orden único entre pedidos y carta, un envío que agota y un `PATCH` de un combo pueden abrazarse. El riesgo ya estaba anotado en "Riesgos"; el ataque lo confirmó reproducible. |
| `alAnular` solo registra una `DEVOLUCION` (o el par `DEVOLUCION`+`MERMA`) para una parte si existe un movimiento `VENTA` previo con el mismo `origen_id` y producto; si no existe (el módulo estaba apagado, o cualquier otro motivo, al momento del envío), no registra nada para esa parte | Devolver siempre lo que diga la parte, como hoy | Generaliza el principio ya escrito en el criterio 27 ("no recibe nada, no se le había descontado") del caso `SIN_CONTROL` a cualquier motivo por el que la venta original no tocó inventario. Corrige la falla 5 (stock fantasma al reactivar el módulo con órdenes abiertas). |
| Implementación de las decisiones anteriores (sin migraciones nuevas): (a) `MovimientosDeStock.abrir` siempre lee el tipo vigente de la carta y `registrar` guarda `dia_saldo = NULL` en toda escritura de un producto que no es porción; (b) la carta expone `GanchosDeProducto` (enganche dentro de la transacción del `PATCH`) y el inventario registra el suyo (`EnlaceConCarta`) para borrar `dia_saldo` de las filas al dejar de ser `PORCIONES`, con `SKIP LOCKED` para no esperar filas de stock después de tener el producto; (c) el puerto gana un método opcional `alAnularDeEnvios` (la entrada de `alAnular` no cambia: las pruebas protegidas de 004 comparan su forma exacta) con las partes agrupadas por el envío que las vendió; pedidos lo usa si el puerto lo tiene (`anularEnInventario`) y el inventario real solo devuelve las que tienen una `VENTA` de ese envío y producto; (d) `bloquearProductosDeLineas` (pedidos) toma `FOR KEY SHARE` ordenado por id sobre todos los productos de las líneas en el envío y en las dos anulaciones; (e) `stockProductoSchema` y `kardexRespuestaSchema` admiten `tipoControlStock: 'SIN_CONTROL'`, y un producto `SIN_CONTROL` sin fila de stock sigue siendo 404 en el kardex | Un `UPDATE` directo de `stock_sucursal` desde carta; un puerto nuevo de pedidos con envío por parte; mantener el contrato solo con `UNIDADES`/`PORCIONES` | Carta no puede depender de inventario ni consultar sus tablas; sin el enganche un regreso a `PORCIONES` cerraría (mermaría) lo que se tuvo como unidades |
| `GET /inventario/stock` y `GET /inventario/productos/:id/kardex` muestran un producto por su **fila de stock existente** (`stock_sucursal`/`movimiento_kardex` con historia), sin importar si su `tipoControlStock` actual es `SIN_CONTROL`; el 404 queda solo para un producto de otra empresa o inexistente | Mantener el 404 para `SIN_CONTROL`, como hoy | El criterio dice que el producto "conserva su kardex"; si nadie puede consultarlo, no lo conserva en la práctica (falla 6, menor) |



- **Abrazos mortales nuevos en el envío** (21): el envío toma ahora filas de stock y productos. Mitigación: orden único de cerrojos ("Orden de los cerrojos"), inserciones ordenadas, prueba protegida con pares cruzados; el ataque adversarial debe buscar un ciclo con la edición de producto, el armado del menú del día y el mostrador.
- **Tiempo del envío** (RNF-02, RNF-03): suma cuatro o cinco consultas por envío con partes con control. Medir en la prueba de 50 líneas de 004 con el puerto real; la cota es la de 004.
- **Pruebas antiguas con el puerto nulo** (decisión 1): ver "Riesgos aceptados propuestos" en `spec.md`.
- **Cierre registrado por una operación que después se revierte** (paso 7): el cierre se revierte con ella y lo registra la siguiente; el resultado es el mismo (36). Prueba del desarrollador.
- **Formas exactas en pruebas protegidas de 003** (`productoRespuesta` con `destinoSobrantes`): si alguna falla, el implementador avisa al orquestador antes de seguir.
- **El barrido en producción** depende del worker de 6b: si el worker no corre, las porciones se cierran igual al tocarlas, pero el agotado del cierre aparece recién con la siguiente operación. Se monitorea igual que el barrido de envíos.
