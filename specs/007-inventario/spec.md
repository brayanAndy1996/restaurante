# 007 · Inventario

- **Historias y requerimientos:**
  - **Entrega 7a (stock en la operación):** HU-20 (porciones del día, que 004 dejó a esta sección), HU-33 (ajuste y merma), HU-11 en lo que faltaba ("ver cuántos quedan", que 004 dejó pendiente, decisión 2 de 004); RF-67, RF-68, RF-69, RF-70, RF-72, RF-73; RF-38 (cargar porciones, que 004 dejó aquí) y RF-25 en "mostrando el stock disponible"; RF-74 en el kardex por cantidades; RF-13 en "ajustes de stock". RNF que aplican: RNF-03, RNF-06, RNF-09, RNF-10, RNF-13, RNF-17 y RNF-20.
  - **Entrega 7b (compras y costo promedio):** HU-32 (ingreso de mercadería), HU-34 (kardex y alertas); RF-71; RF-74 completo (costos del kardex y alertas de stock mínimo). RNF que aplican: RNF-03, RNF-06, RNF-10, RNF-14, RNF-17 y RNF-20.
  - **Quedan para otras secciones:** RF-81 "Stock, kardex y mermas" (sección de reportes: aquí solo quedan los datos, ver "Notas para otras secciones"); inventario por recetas e insumos y transferencias entre sucursales (fuera del MVP según los dos documentos).
  - Fuente de negocio: `fuentes.md` de esta carpeta y las decisiones de 003, 004 y 006 que siguen vigentes. Donde las fuentes no alcanzan, los criterios están escritos con la recomendación de cada pregunta de "Preguntas abiertas" y la citan como "pregunta N".
  - Las especificaciones anteriores llaman a esta sección "sección 6" (numeración del documento de requerimientos); su carpeta es `007-inventario`.
- **Ruta crítica:** sí, en parte. Propuesta del especificador para el paso 3: P1 a P4 en 7a y P5 y P6 en 7b; el resto no es crítico. Ver "Clasificación de ruta crítica".
- **Estado:** borrador (2026-11-29), pendiente de la aprobación del usuario y de las preguntas abiertas.

## Objetivo

Que cada sucursal sepa cuánto le queda de lo que vende: Cocina carga las porciones que preparó, cada envío a cocina descuenta el producto, los componentes de los combos y los productos ligados a los modificadores, la venta se bloquea en cero para lo que va por porciones (y para lo que va por unidades si la sucursal lo pide), el plato se marca agotado solo al llegar a cero y el comandero muestra cuántos quedan. El Supervisor corrige el stock con ajustes por conteo y mermas con motivo, las porciones que sobran se cierran solas al cambiar el día operativo, y cada movimiento queda en el kardex del producto. En la segunda entrega, el Cajero registra lo que trae el proveedor con su documento y su costo, el sistema valoriza el stock al costo promedio y avisa cuando un producto baja de su mínimo. Todo sin descontar dos veces ante microcortes o envíos simultáneos, y sin que una empresa vea nada de otra.

## Entregas: 7a y 7b

| Entrega | Qué entrega | Criterios | Por qué así |
| --- | --- | --- | --- |
| **7a · Stock en la operación** | Reglas de la sucursal, destino de los sobrantes por producto, reglas puras de stock, el puerto de inventario real (descuento al enviar, devolución o merma al anular, bloqueo en cero, agotado automático), carga de porciones, cierre del día de las porciones, ajustes por conteo y mermas con motivo, stock y kardex por cantidades, cantidad disponible en el comandero, pantallas y E2E | 1 a 62 y 99 | Concentra toda la ruta crítica de "Enviar comanda: descuento de stock" y todo lo que mueve cantidades. Los ajustes van aquí y no en 7b porque son la única forma de dejar el stock real de los productos por unidades antes de que existan las compras, y porque el ajuste por conteo y la merma no tocan costos. |
| **7b · Compras y costo promedio** | Proveedores, ingreso de mercadería con documento y costo, costo promedio y valorización de cada movimiento, anulación de un ingreso, kardex con costos, stock mínimo y alertas, pantallas | 63 a 98 y 100 | Todo lo que es dinero del inventario (costos) y que no está en la ruta crítica de `CLAUDE.md`. Se apoya en el kardex de 7a sin cambiar sus movimientos: solo llena sus columnas de costo. |

Se ejecutan en ese orden: 7a completa (fases A a D y su commit de cierre) y después 7b. 7a se puede usar sin 7b: el stock de los productos por unidades se lleva con ajustes y el kardex muestra cantidades sin costo.

Se evaluó la partición que propuso el orquestador (7a solo con stock y descuento; ajustes, mermas, kardex y cierre de porciones en 7b). Se descarta porque sin ajustes en 7a los productos por unidades empezarían siempre en cero (la venta los dejaría negativos o bloqueados) y las pruebas de 7a no tendrían una vía pública para fijar su stock; y porque el cierre de las porciones define qué es "lo disponible hoy", que el bloqueo en cero y el comandero ya necesitan. La línea que se mantiene es la misma que propuso: lo crítico queda entero en 7a y 7b no toca el descuento.

Se sigue el patrón de carpetas de 004 y 006: una sola carpeta con dos entregas dentro, no dos carpetas.

## Límites con otras secciones

| Tema | Entra aquí | Queda para | Lo que esta sección deja listo |
| --- | --- | --- | --- |
| Envío, anulaciones y mostrador (004, 006) | El puerto `INVENTARIO` real, sin cambiar su firma ni quién lo llama ni cuándo | — | Nada nuevo en pedidos ni en caja, salvo el nombre del módulo que provee el token (plan) |
| Agotados (003) | El agotado automático con `origen: 'SIN_STOCK'` y su reactivación automática | — | Dos métodos nuevos en `CartaDisponibilidadService` que no pisan un agotado manual |
| Carta (003) | `producto.destino_sobrantes` (RF-73, como lo previó 003) | — | Un método de consulta en carta con el tipo de control y el destino de los sobrantes |
| Comandero (004, HU-11) | La cantidad real en `GET /salon/stock` (sin cambiar su forma) y "Quedan N" en la PWA | — | `GET /inventario/reglas` para saber si la sucursal bloquea |
| Carta web y llamados (005) | Nada: la carta pública ya oculta lo `SIN_STOCK` | — | — |
| Cortesías (006) | Nada: descuentan stock porque ya se enviaron (006) | — | — |
| Reportes (RF-81) | Solo los datos (kardex, mermas, valorización) | Sección de reportes | Movimientos con tipo, origen, motivo, costo y autor |
| Pedidos web y delivery | Nada: confirmarlos usa el mismo envío y descuenta igual | Su sección | — |
| Recetas, insumos y transferencias | No (fuera del MVP) | Después del MVP | El kardex por producto y sucursal no impide agregarlas |

## Clasificación de ruta crítica

Propuesta del especificador para el paso 3. `CLAUDE.md` pone en la ruta crítica "Enviar comanda: ruteo por estación, descuento de stock (combos, modificadores y porciones) e idempotencia", los permisos con su trazabilidad de autor y auditoría, y el aislamiento entre empresas. El orquestador ya confirmó que el descuento de stock al enviar es crítico y que ingresos, ajustes, mermas, kardex y alertas no están en la lista; lo que sigue solo separa, dentro de eso, lo que necesita pruebas protegidas.

| Parte | Entrega | Crítica | Motivo |
| --- | --- | --- | --- |
| P1 · Reglas puras de stock: cierre pendiente y saldo vigente de las porciones, evaluación de una salida (bloqueo de porciones, aviso o bloqueo de unidades, qué se agota), diferencia de conteo, límites (criterios 4 a 8) | 7a | sí | Son la regla del descuento y del bloqueo en cero; las usan la API y la PWA. |
| P2 · Descuento y devolución: puerto real, sin módulo, venta por producto con combos, modificadores ligados y menú del día, bloqueo en cero, aviso o bloqueo de unidades, agotado automático y su reactivación, mostrador, todo o nada, idempotencia, concurrencia sin abrazos mortales, invariante del kardex, anulación que devuelve o mermea, el tipo de la parte, el día anterior (criterios 9 a 29) | 7a | sí | Es "descuento de stock (combos, modificadores y porciones) e idempotencia" de "Enviar comanda". |
| P3 · Aislamiento de 7a: RLS y referencias de las tablas nuevas, ids de otra empresa por HTTP, concurrencia entre empresas, el barrido del cierre con el contexto de cada empresa (criterios 58 a 62) | 7a | sí | Prueba obligatoria de aislamiento entre empresas. |
| P4 · Permisos y auditoría de 7a: clasificación de rutas, rechazos por rol, auditoría de ajustes, mermas y configuración, trazabilidad del autor de cada movimiento, kardex que no se modifica (criterios 45, 48, 54 a 57) | 7a | sí (propuesta) | RF-13 pide auditar los ajustes de stock y `CLAUDE.md` pone en la ruta crítica la trazabilidad de autor y la auditoría. Si el orquestador prefiere no protegerlo, queda con pruebas del desarrollador. |
| Configuración (1 a 3), carga de porciones salvo su efecto en el bloqueo (30 a 34), cierre del día (35 a 38), ajustes y mermas en su forma (39 a 44), stock y kardex (46, 47), comandero, PWA y tiempo real (49 a 53), E2E (99) | 7a | no | Mantenimiento simple, pantallas y consultas. Lo que tienen de crítico (que una carga desbloquee la venta, que un ajuste no rompa el saldo) lo cubren P2 y P4. |
| P5 · Aislamiento de 7b: tablas nuevas, referencias, ids de otra empresa, proveedores y documentos repetidos entre empresas (criterios 96 a 98) | 7b | sí | Prueba obligatoria de aislamiento entre empresas. |
| P6 · Permisos y auditoría de 7b: clasificación, rechazos por rol, auditoría de la anulación de un ingreso y del stock mínimo, trazabilidad (criterios 93 a 95) | 7b | sí (propuesta) | Mismo motivo que P4. |
| Proveedores, ingresos, costo promedio, anulación de ingresos, kardex con costos, mínimos, alertas, pantallas y E2E (63 a 92, 100) | 7b | no | No están en la lista: el costo promedio no es un monto de venta (no es IGV, ICBPER, descuento, redondeo ni división). Llevan pruebas unitarias del desarrollador en `packages/dominio` y de integración en la API. |

## Glosario

- **Producto con control:** un producto cuyo `tipoControlStock` es `UNIDADES` o `PORCIONES` (003). Los `SIN_CONTROL` no tienen stock.
- **Stock de un producto en una sucursal:** una fila (`stock_sucursal`) con su **saldo** (entero, en la unidad en que se vende), el día operativo al que pertenece el saldo de las porciones, el costo promedio (7b) y el stock mínimo (7b). Sin fila, el saldo es 0. Un saldo de unidades puede quedar negativo cuando la sucursal avisa y deja vender (RF-69).
- **Movimiento de kardex:** cada cambio del saldo, con su número correlativo por producto y sucursal, tipo, cantidad con signo, saldo después, fecha, día operativo, origen, motivo, costo (7b) y autor. El kardex de un producto es la lista de sus movimientos.
- **Tipos de movimiento:** `VENTA` (sale al enviar a cocina), `DEVOLUCION` (vuelve al anular un ítem enviado), `CARGA` (porciones que carga Cocina), `AJUSTE` (corrección por conteo, con signo), `MERMA` (sale por pérdida: manual, al anular con merma o al cerrar el día), `INGRESO` (7b, compra) y `ANULACION_INGRESO` (7b).
- **Origen de un movimiento:** la operación que lo causó: `ENVIO`, `ANULACION`, `CARGA`, `AJUSTE`, `MERMA`, `CIERRE_DIA`, `INGRESO` y `ANULACION_INGRESO`, con el id de esa operación.
- **Parte de stock:** lo que una línea consume de un producto con control (`partesDeStock` de 004, criterio 75): el producto, cada componente y cada producto ligado elegido, con su tipo de control tal como lo guardó la línea.
- **Carga de porciones:** las porciones que Cocina agrega al saldo de hoy de uno o varios productos por porciones (HU-20).
- **Destino de los sobrantes:** por producto, `MERMA` (lo que sobra al terminar el día se descarta) o `DIA_SIGUIENTE` (pasa al día siguiente) (RF-73).
- **Cierre del día de las porciones:** lo que pasa con el saldo de un producto por porciones cuando empieza un día operativo nuevo (hora de corte de la sucursal): se mermea o pasa, según su destino. Un **cierre pendiente** es uno que ya corresponde y todavía no se registró.
- **Saldo vigente:** el saldo con el cierre pendiente aplicado. Es lo que se muestra y lo que se compara para bloquear.
- **Ajuste por conteo:** el Supervisor escribe cuánto contó; el sistema registra la diferencia con el saldo vigente.
- **Merma:** una salida por pérdida (vencido, roto, derramado), con motivo.
- **Bloquear unidades:** regla de cada sucursal (`bloquearUnidadesSinStock`): si está activa, un producto por unidades no se vende por encima de su saldo; si no, se avisa y se deja vender (RF-69).
- **Control activo:** la sucursal tiene el módulo `INVENTARIO` en su plan (pregunta 2). Sin él, el inventario no descuenta, no bloquea ni muestra cantidades.
- **Proveedor (7b):** a quien la empresa le compra, compartido por sus sucursales, con nombre y, opcional, RUC.
- **Ingreso de mercadería (7b):** una compra recibida en una sucursal: proveedor, documento, fecha del documento y líneas con producto, cantidad y costo total de la línea.
- **Costo promedio (7b):** costo unitario vigente del stock de un producto en una sucursal, que cambia solo con los ingresos y sus anulaciones. **Valorizado:** saldo positivo × costo promedio.
- **Stock mínimo (7b):** cantidad por producto y sucursal; **bajo mínimo** es saldo vigente menor que el mínimo.

## Criterios de aceptación

Rigen las convenciones de 004 y 006: empresas **A** y **B** dadas de alta por la vía de plataforma, cada una con dos sucursales (S1 y S2 en A) y usuarios de cada rol; "el Mozo" es una sesión de un usuario de A con rol `MOZO` en S1 activa (igual los demás roles); horas con el reloj de la API, de Lima; errores `{ codigo, mensaje, campos? }` sin detalles de PostgreSQL (más `faltantes` donde se indica); cantidades de stock enteras; costos como texto (`NUMERIC` en la base, `decimal.js` en el código); ids UUID en minúsculas; entradas estrictas (un campo desconocido es 400 `DATOS_INVALIDOS`) que nunca aceptan `empresaId`, `sucursalId` de la sesión, `creadoPor*` ni `actualizadoPor*`. "IK" es `Idempotency-Key` obligatoria. Las rutas de `/inventario/…` llevan `@RequiereModulo('INVENTARIO')` salvo `GET /inventario/reglas`; las de configuración (`/sucursales/:sucursalId/inventario`), ninguno.

**Datos de ejemplo.** La carta de ejemplo de 004 (Lomo saltado, Combo hamburguesa, Menú del día y Gaseosa 1 L, con sus componentes, grupos y productos ligados). S1 con hora de corte `05:00`, plan con `INVENTARIO` y `bloquearUnidadesSinStock: false`. Destino de los sobrantes: `MERMA` en todos los productos por porciones salvo "Ají de gallina", que tiene `DIA_SIGUIENTE`. **Stock inicial de S1** (cargado hoy, día operativo `2026-11-03`, por las rutas públicas): porciones de Hamburguesa clásica 10, Chicha morada 10, Menú del día 20, Refresco del día 20, Sopa de casa 15 y Ají de gallina 8 (carga de Cocina, criterio 31); unidades de Inca Kola 500 ml 24, Cerveza Pilsen 24, Huevo frito 30 y Gaseosa 1 L 12 (ajuste por conteo del Supervisor, criterio 39). **Envío E1:** `[Combo hamburguesa (Cerveza, Ensalada) × 3, Lomo saltado (3/4, Huevo) × 1, Gaseosa 1 L × 2]`. **Envío E2:** `[Menú del día (Sopa, Ají de gallina) × 2]`.

---

## Entrega 7a · Stock en la operación

### Configuración (RF-69, RF-73; no crítica)

1. **Reglas de la sucursal.** `GET /sucursales/:sucursalId/inventario` responde 200 `{ sucursalId, bloquearUnidadesSinStock }` (sin fila guardada, `false`). `PATCH /sucursales/:sucursalId/inventario` con `{ bloquearUnidadesSinStock }` (booleano obligatorio) responde 200 con lo mismo. Las dos llevan `@Permiso('ADMINISTRAR')`; los demás roles reciben 403 `PROHIBIDO` sin cambios ni auditoría; una sucursal de B o inexistente, 404. El cambio deja una fila `configurar_inventario_sucursal` con el antes y el después; repetirlo sin cambios responde 200 sin fila. Rige desde la siguiente petición.
2. **Lo que necesita el comandero.** `GET /inventario/reglas` (`@Permiso('ATENDER_MESA')`, con sucursal activa y sin módulo) responde 200 `{ sucursalId, controlActivo, bloquearUnidadesSinStock }` de la sucursal activa, con `controlActivo` = el plan de la sucursal incluye `INVENTARIO` (pregunta 2). Sin sucursal activa, 409 `SUCURSAL_NO_ELEGIDA`.
3. **Destino de los sobrantes** (RF-73; pregunta 4). Los productos de la carta ganan `destinoSobrantes`: `MERMA` o `DIA_SIGUIENTE`, por defecto `MERMA`. `POST /carta/productos` y `PATCH /carta/productos/:id` (003) lo aceptan como campo opcional y `productoRespuesta` lo trae siempre. Se guarda para cualquier producto, pero solo se usa en los `PORCIONES` (la PWA lo muestra solo con ese tipo, criterio 52). El cambio queda en la fila `modificar_producto` de 003 con el antes y el después y publica `carta.actualizada` como cualquier cambio de producto. No entra en la línea preparada ni en la vista de la carta de la sucursal.

### Reglas puras (`packages/dominio/src/inventario/`, ruta crítica P1)

Pruebas unitarias con cada ejemplo. Las cantidades son enteros; `LIMITE_SALDO = 9999999`. Una entrada mal formada lanza `RangeError`; una regla de negocio incumplida se devuelve como resultado con su código, no como excepción. Los días son `AAAA-MM-DD` válidos del calendario (si no, `RangeError`).

4. **`cierrePendiente(estado, hoy)`**, con `estado` `{ tipoControlStock, destinoSobrantes, saldo, diaDelSaldo }` (`diaDelSaldo`: día operativo al que pertenece el saldo, o `null`), devuelve `null` si `tipoControlStock` no es `PORCIONES`, si `diaDelSaldo` es `null` o si `diaDelSaldo` ≥ `hoy`; si no, `{ accion: 'MERMA', cantidad: saldo, diaCerrado: diaDelSaldo }` cuando `destinoSobrantes` es `MERMA` y `saldo` > 0, y `{ accion: 'PASAR', diaCerrado: diaDelSaldo }` en los demás casos. Ejemplos: `(PORCIONES, MERMA, 6, '2026-11-03')` con hoy `'2026-11-04'` → `{ MERMA, 6, '2026-11-03' }`; lo mismo con hoy `'2026-11-03'` → `null`; con `DIA_SIGUIENTE` → `{ PASAR, '2026-11-03' }`; con saldo 0 y `MERMA` → `{ PASAR, … }`; `UNIDADES` → `null`; hoy `'2026-11-07'` (tres días sin movimientos) → una sola `MERMA` de 6 del día `'2026-11-03'`; `diaDelSaldo` posterior a hoy → `null`. Un saldo negativo de porciones es `RangeError`.
5. **`saldoVigente(estado, hoy)`** devuelve el saldo con el cierre pendiente aplicado: 0 si es `MERMA`, el mismo saldo si no. **`instanteDeCierre(diaCerrado, horaCorte)`** devuelve el instante en que empieza el día operativo siguiente a `diaCerrado`: `('2026-11-03', '05:00')` → `2026-11-04T10:00:00.000Z` (las 05:00 de Lima del día 4); `('2026-12-31', '00:30')` → `2027-01-01T05:30:00.000Z`. Cumple `diaOperativo(instanteDeCierre(d, h), h)` = el día siguiente a `d` y `diaOperativo(instante − 1 ms, h)` = `d`.
6. **`evaluarSalida({ partes, saldos, bloquearUnidades })`**, con `partes: [{ productoId, nombre, cantidad, tipoControlStock }]` (sin productos repetidos; `cantidad` de 1 a `LIMITE_SALDO`) y `saldos` el saldo vigente de cada producto de las partes (un producto sin saldo es `RangeError`), devuelve:
   - `{ ok: true, resultado: [{ productoId, saldoAntes, saldoDespues, seAgota }] }` en el orden de `partes`, con `saldoDespues` = `saldoAntes` − `cantidad` y `seAgota` = es `PORCIONES` y `saldoDespues` es 0;
   - `{ ok: false, codigo: 'STOCK_INSUFICIENTE', faltantes: [{ productoId, nombre, disponible, pedido }] }` si alguna parte `PORCIONES`, o `UNIDADES` con `bloquearUnidades`, deja el saldo negativo; trae todas las que faltan, ordenadas por `nombre` y luego `productoId`, con `disponible` = el saldo si es positivo y 0 si no;
   - `{ ok: false, codigo: 'CANTIDAD_FUERA_DE_RANGO', productoIds }` si algún `saldoDespues` queda por debajo de −`LIMITE_SALDO`.
   Ejemplos con el stock inicial: E1 → Hamburguesa 10 → 7, Cerveza 24 → 21, Huevo frito 30 → 29, Gaseosa 12 → 10, ninguno se agota; E2 → Menú 20 → 18, Refresco 20 → 18, Sopa 15 → 13, Ají 8 → 6; Hamburguesa con saldo 2 y pedido 3 → `faltantes: [{ Hamburguesa clásica, disponible 2, pedido 3 }]`; Hamburguesa 3 y pedido 3 → `saldoDespues` 0 y `seAgota: true`; Gaseosa con saldo 1 y pedido 3: sin bloqueo → `saldoDespues` −2; con bloqueo → faltante `disponible 1, pedido 3`; Gaseosa con saldo −2 y bloqueo, pedido 1 → faltante `disponible 0, pedido 1`; Hamburguesa 2 y Chicha 0 en el mismo envío → dos faltantes, Chicha morada primero; `partes: []` → `{ ok: true, resultado: [] }`.
7. **`evaluarEntrada(saldo, cantidad)`** (cargas, devoluciones, ajustes y, en 7b, ingresos) devuelve `{ ok: true, saldoDespues }` o `{ ok: false, codigo: 'CANTIDAD_FUERA_DE_RANGO' }` si pasa de `LIMITE_SALDO`. **`diferenciaDeConteo(saldoVigente, contada)`** = `contada` − `saldoVigente`: `(10, 7)` → −3; `(−2, 5)` → 7; `(4, 4)` → 0. `contada` fuera de 0 a `LIMITE_SALDO` o no entera es `RangeError`.
8. **Entradas.** Toda función rechaza con `RangeError` cantidades no enteras o fuera de rango, saldos fuera de ±`LIMITE_SALDO`, tipos de control o destinos desconocidos, días mal formados y productos repetidos.

### Descuento al enviar y devolución al anular (HU-11, HU-20, RF-68 a RF-70; ruta crítica P2)

9. **El puerto real.** `InventarioService` (módulo `inventario`) implementa `InventarioPuerto` de 004 **sin cambiar su firma** (`alEnviar`, `alAnular`, `disponibles`) y es el puerto por defecto de la aplicación. El envío (004, criterio 72), la venta de mostrador (006, criterio 80) y las anulaciones (004, criterios 39 y 42) lo siguen llamando igual: una vez por operación, dentro de su transacción, nunca en una réplica. `crearAplicacion({ inventario })` (004, "Interfaces") acepta además `'real'`; en `NODE_ENV=test` el puerto por defecto sigue siendo `InventarioNulo`, para que las suites de 001 a 006 no cambien, y las pruebas de esta sección pasan `inventario: 'real'` (decisión del especificador 1). Fuera de `test`, sin la opción, el puerto es el real.
10. **Sin el módulo** (pregunta 2). Si el plan de la sucursal no incluye `INVENTARIO`, `alEnviar` y `alAnular` no leen ni escriben nada de inventario y `disponibles` devuelve vacío: no se descuenta, no se bloquea, no se marcan agotados y el comandero no muestra cantidades. El stock guardado no cambia mientras tanto; al volver el módulo, rige desde la siguiente petición con los saldos que había.
11. **Venta.** Con control activo, `alEnviar({ sucursalId, envioId, partes })` registra, por cada parte, un movimiento `VENTA` con `cantidad` = −la cantidad de la parte, el `saldo` después, el número siguiente del kardex de ese producto en esa sucursal, `fecha` = ahora, el día operativo de ahora, origen `ENVIO` con el `envioId` y como autor quien envía; y deja el saldo de la fila en ese valor. Las partes ya vienen sumadas por producto (`partesDeStockDeEnvio`): un producto da un solo movimiento por envío. Con E1: cuatro movimientos (Hamburguesa clásica −3 → 7, Cerveza Pilsen −3 → 21, Huevo frito −1 → 29, Gaseosa 1 L −2 → 10); el Lomo saltado y el Combo hamburguesa (`SIN_CONTROL`), el Plátano frito y la Ensalada no mueven nada. Con E2: Menú del día −2, Refresco del día −2, Sopa de casa −2 y Ají de gallina −2. Un envío sin partes con control no lee ni escribe nada de inventario.
12. **Bloqueo de las porciones** (RF-69). Si después del envío el saldo vigente de algún producto `PORCIONES` quedaría negativo, el envío responde 422 `STOCK_INSUFICIENTE` con `faltantes: [{ productoId, nombre, disponible, pedido }]` (criterio 6) y un mensaje con los nombres ("No alcanza: Hamburguesa clásica (quedan 2)"), y **nada se guarda** (004, criterio 18): ni envío, ni ítems, ni comandas, ni trabajos de impresión, ni movimientos, ni agotados, ni eventos. Lo mismo para un producto por porciones que nunca se cargó en la sucursal (saldo 0). Ejemplo: con la Hamburguesa en 2, E1 responde 422 con un faltante `{ Hamburguesa clásica, 2, 3 }` y los saldos de las cuatro partes no cambian; el mismo envío (nuevo `id`) con `Combo hamburguesa × 2` responde 201.
13. **Unidades que avisan** (RF-69). Con `bloquearUnidadesSinStock: false`, un producto `UNIDADES` se vende aunque no alcance y su saldo queda negativo: con la Gaseosa en 1, `Gaseosa 1 L × 3` responde 201 y la Gaseosa queda en −2. La respuesta del envío no cambia (`envioRespuesta` de 004); el aviso lo da la PWA antes de enviar (criterio 50).
14. **Unidades que bloquean.** Con `bloquearUnidadesSinStock: true`, un producto `UNIDADES` se rechaza como una porción (criterio 12): con la Gaseosa en 1, `Gaseosa 1 L × 3` responde 422 `STOCK_INSUFICIENTE` con `{ Gaseosa 1 L, disponible 1, pedido 3 }`; con la Gaseosa en −2, `× 1` responde 422 con `disponible 0`. En un mismo envío, el faltante de unidades y el de porciones salen juntos.
15. **Agotado automático** (RF-70, HU-20). Cuando un envío deja en 0 el saldo de un producto `PORCIONES`, en la misma transacción el producto queda agotado en la sucursal con `origen: 'SIN_STOCK'` y `hasta: 'REACTIVAR'` (con `CartaDisponibilidadService`, 003 criterio 53), la fila de auditoría `marcar_agotado` de 003 (actor: quien envió; `origen` en el detalle) y, después de confirmar, el evento `carta.disponibilidad` con `origen: 'SIN_STOCK'`. Si el producto ya tenía un agotado vigente (manual o del sistema), queda como estaba: el sistema nunca cambia el `hasta` ni el `origen` de un agotado manual. Ejemplo: con la Hamburguesa en 3, `Combo hamburguesa (Inca Kola, Papas) × 3` responde 201, la Hamburguesa queda en 0 y agotada; en la carta de la sucursal el combo pasa a `vendible: false` con `COMPONENTE_NO_DISPONIBLE`; el siguiente envío del combo responde 422 `PRODUCTO_NO_VENDIBLE` (004, criterio 17) antes de llegar al inventario; la carta web lo oculta (005).
16. **Las unidades no se agotan solas** (pregunta 5). Un producto `UNIDADES` que llega a 0 o menos no se marca agotado, bloquee o no la sucursal: el comandero muestra "Sin stock" (criterio 50) y, si la sucursal bloquea, el envío se rechaza (criterio 14).
17. **Reactivación automática.** Cuando un movimiento deja el saldo de un producto `PORCIONES` por encima de 0 (carga, devolución, ajuste) y el producto tiene un agotado vigente con `origen: 'SIN_STOCK'`, en la misma transacción se reactiva (003, criterio 41: borra la fila, fila `reactivar_agotado` y evento `carta.disponibilidad` con `agotado: false`). Un agotado `MANUAL` no se toca nunca. Si alguien reactiva a mano un agotado `SIN_STOCK` con el saldo en 0, la carta lo vuelve a ofrecer pero el envío sigue bloqueado por el criterio 12, hasta la próxima carga.
18. **Mostrador** (006, criterio 80). La venta de mostrador descuenta igual (es el mismo envío): con un faltante responde 422 `STOCK_INSUFICIENTE` y no queda nada (ni orden, ni comprobante, ni número de llamado, ni número de serie, ni trabajos, ni movimientos).
19. **Réplicas** (RNF-10; 004, criterios 25 a 27). Repetir un envío con la misma IK, o con el mismo `id` de envío y otra IK u otra sesión, no crea movimientos ni cambia saldos: el saldo se descuenta una vez. Diez envíos concurrentes con el mismo `id` dejan exactamente un movimiento `VENTA` por producto. La base lo garantiza además con un índice único por (origen `ENVIO`, id del envío, producto, tipo): un segundo intento de registrar la misma venta falla y revierte su transacción.
20. **Las últimas porciones** (concurrencia). Con la Hamburguesa en 5, diez envíos concurrentes de `Combo hamburguesa × 1` a diez órdenes distintas terminan con exactamente cinco 201 y cinco 422 (`STOCK_INSUFICIENTE`, o `PRODUCTO_NO_VENDIBLE` si llegaron después del agotado), la Hamburguesa en 0 con cinco movimientos `VENTA` consecutivos después del de la carga, un solo agotado y una sola fila `marcar_agotado`. Igual con `UNIDADES` y bloqueo.
21. **Sin abrazos mortales.** Cincuenta pares de envíos simultáneos a órdenes distintas, uno con `[Gaseosa, Inca Kola]` y otro con `[Inca Kola, Gaseosa]` (más combinaciones con productos que se agotan), terminan todos en 201 o en 422 de stock; ninguno en 500 ni en un 409 `CONFLICTO` que no se resuelva repitiendo. El orden de los cerrojos es el de `plan.md` ("Orden de los cerrojos"), igual para el envío, las anulaciones, la carga, el ajuste, la merma, el cierre y (7b) el ingreso.
22. **El kardex cuadra** (invariante). Después de cada escenario de los criterios 11 a 29, para toda fila de stock: el saldo es la suma de las cantidades de sus movimientos, sus números van de 1 en 1 sin saltos ni repetidos, y el saldo de cada movimiento es el del anterior más su cantidad.
23. **Envío y carga a la vez.** Con la Hamburguesa en 2, un `Combo hamburguesa × 3` y una carga de 10 al mismo tiempo: o el envío responde 422 (llegó antes) y el saldo queda en 12, o responde 201 (llegó después) y queda en 9; nunca otra cosa.
24. **Anular con "vuelve"** (004, criterio 39). Una anulación de ítem con `destinoStock: 'VUELVE'` registra un movimiento `DEVOLUCION` por cada parte del ítem con la cantidad anulada (positiva), origen `ANULACION` con el id de la anulación y como autor quien anula. Ejemplo: después de E1, anular 2 del combo devuelve 2 a la Hamburguesa (7 → 9) y 2 a la Cerveza (21 → 23). Si el producto es `PORCIONES` y estaba agotado por el sistema, se reactiva (criterio 17).
25. **Anular con "merma".** Con `destinoStock: 'MERMA'` se registran, por cada parte, un `DEVOLUCION` y un `MERMA` de la misma cantidad, en ese orden (mismo origen, motivo del `MERMA`: "Anulación"): el saldo no cambia y la merma queda en el kardex para los reportes. Ejemplo: anular 1 Lomo saltado (3/4, Huevo) con merma deja en el kardex del Huevo frito +1 y −1, con el saldo en 29.
26. **Anular la orden** (004, criterio 42). La anulación de una orden llama una vez al puerto con todas sus partes (origen `ANULACION` con el id de la orden) y registra lo mismo que los criterios 24 y 25. Si el inventario falla (por ejemplo, `CANTIDAD_FUERA_DE_RANGO`), la anulación responde ese error, nada se guarda y la autorización consumida se devuelve (004, criterio 36).
27. **Manda el tipo de la parte.** El movimiento sigue el tipo de control que guardó la línea (la parte): un producto que se vendió como `UNIDADES` y después pasó a `SIN_CONTROL` recibe igual su devolución al anular; uno que se vendió como `SIN_CONTROL` y después pasó a tener control no recibe nada (no se le había descontado). El bloqueo y el agotado de un envío usan el tipo de la parte, que es el de la carta en ese mismo instante.
28. **El día anterior.** Una devolución o una venta de un producto por porciones con un cierre pendiente (por ejemplo, una orden abierta antes de las 05:00 que se anula después) registra primero el cierre (criterio 35) y después su movimiento sobre el saldo del día nuevo. Ejemplo: Sopa de casa con 13 del día 3 y destino `MERMA`; a las 05:10 del día 4 se anula con "vuelve" 1 Sopa: el kardex queda con `MERMA` −13 (cierre, fecha 05:00) y `DEVOLUCION` +1, saldo 1, y la Sopa sale del agotado del sistema si lo tenía.
29. **Fuera de rango.** Una operación que dejaría un saldo fuera de ±`LIMITE_SALDO` responde 422 `CANTIDAD_FUERA_DE_RANGO` sin guardar nada (en el envío, con la misma regla de todo o nada).

### Porciones del día (HU-20, RF-38; no crítica salvo su efecto en el bloqueo, que es P2)

30. **La lista.** `GET /inventario/porciones` (`@Permiso('GESTIONAR_DISPONIBILIDAD')`) responde 200 `{ sucursalId, diaOperativo, productos: [{ productoId, nombre, familia: { id, nombre }, disponible, cargadasHoy, vendidasHoy, destinoSobrantes, agotado }] }` con los productos `PORCIONES` activos y disponibles en la sucursal activa, en el orden de familias y productos de la carta. `disponible` es el saldo vigente (criterio 5); `cargadasHoy` y `vendidasHoy` suman los `CARGA` y las `VENTA` netas de devoluciones del día operativo actual; `agotado` dice si tiene un agotado vigente (de cualquier origen). Se arma con un número fijo de consultas, el mismo con 5 que con 100 productos.
31. **Cargar.** `POST /inventario/cargas` con IK (`GESTIONAR_DISPONIBILIDAD`) y `{ id, lineas: [{ productoId, cantidad }] }` (`id`: UUID del cliente; `lineas`: de 1 a 50, sin productos repetidos; `cantidad`: entero de 1 a 9999) responde 201 `operacionStockRespuesta` `{ id, tipo: 'CARGA', motivo: null, lineas: [{ productoId, nombre, cantidad, saldoAntes, saldoDespues }], registradaPor: { id, nombre }, registradaEn }`. Cada línea registra un `CARGA` +cantidad (después del cierre pendiente, si lo hay) y reactiva el agotado del sistema (criterio 17). Cada producto debe ser `PORCIONES` y de la empresa: uno `UNIDADES` o `SIN_CONTROL`, de B o inexistente responde 422 `REFERENCIA_INVALIDA` con `campos` en `lineas.<i>.productoId` (el mismo cuerpo para B y para uno inexistente) y nada se guarda.
32. **Las cargas se suman** (pregunta 3). Cargar 20 y después 10 Ají de gallina deja 30 (más lo que hubiera). Un error de carga lo corrige el Supervisor con un ajuste por conteo (criterio 39).
33. **Réplicas.** La misma IK con el mismo cuerpo devuelve lo guardado; el mismo `id` con otra IK y las mismas líneas devuelve la operación guardada sin cargar de nuevo; el mismo `id` con otras líneas, 422 `CLAVE_IDEMPOTENCIA_REUTILIZADA`. Diez cargas concurrentes con el mismo `id` cargan una vez.
34. **Quién.** Cocina/Barra, Supervisor y Administrador; Mozo y Cajero, 403 `PROHIBIDO`. La carga no lleva fila de auditoría (no es un ajuste): queda en el kardex con su autor y en la trazabilidad de la operación.

### Cierre del día de las porciones (RF-73; no crítica)

35. **Qué pasa a la hora de corte** (pregunta 6). Cuando empieza un día operativo nuevo en la sucursal, cada producto `PORCIONES` con saldo positivo del día anterior: con destino `MERMA`, recibe un movimiento `MERMA` por todo su saldo, origen `CIERRE_DIA`, motivo "Sobrantes del día AAAA-MM-DD", `fecha` = `instanteDeCierre` (criterio 5), día operativo = el día cerrado y autor el sistema (`sistema:cierre-porciones`), y queda agotado por el sistema (criterio 15, sin pisar un agotado vigente); con destino `DIA_SIGUIENTE`, su saldo pasa al día nuevo sin movimiento. Un producto por porciones con saldo 0 solo cambia de día. Los productos por unidades no se cierran.
36. **Siempre a la vista, aunque nadie lo haya registrado.** Toda lectura (`disponibles`, las listas y el kardex) muestra el saldo vigente con el cierre pendiente aplicado, sin escribir. Toda escritura sobre ese stock (envío, anulación, carga, ajuste, merma, ingreso) registra primero el cierre pendiente y después su propio movimiento. El resultado es el mismo sin importar quién lo registre ni cuándo: la `MERMA` del cierre lleva siempre la fecha de la hora de corte y es el primer movimiento del día nuevo. Ejemplo: Sopa de casa con 13 a las 23:00 del día 3; a las 05:00 del día 4 `GET /salon/stock` y `GET /inventario/porciones` dicen 0; Ají de gallina con 6 sigue en 6.
37. **El barrido.** El worker (006, 6b) corre `CierrePorciones.barrer()` cada 5 minutos: recorre las empresas activas, cada una con su contexto de empresa y el actor `sistema:cierre-porciones`, y registra los cierres pendientes (con su agotado). Una empresa que falla no detiene a las demás; un cierre que ya registró otra transacción no se repite (índice único por producto, sucursal y día cerrado). Con `NODE_ENV=test` las pruebas lo llaman a mano.
38. **Un cierre por día.** Si pasan varios días sin movimientos, hay una sola `MERMA` (la del día del saldo, criterio 4). Si el reloj de la API retrocede, no se cierra nada.

### Ajustes por conteo y mermas (HU-33, RF-72, RF-13; no crítica salvo la auditoría, que es P4)

39. **Ajuste por conteo.** `POST /inventario/ajustes` con IK (`@Permiso('AJUSTAR_STOCK')`) y `{ id, motivo, lineas: [{ productoId, cantidadContada }] }` (`motivo`: `motivoSchema`, de 1 a 300; `lineas`: de 1 a 200, sin productos repetidos; `cantidadContada`: entero de 0 a `LIMITE_SALDO`) responde 201 `operacionStockRespuesta` con `tipo: 'AJUSTE'`, el motivo y, por línea, `saldoAntes` (el vigente, después del cierre pendiente), `saldoDespues` = la contada y `cantidad` = la diferencia (criterio 7). Cada línea con diferencia distinta de 0 registra un `AJUSTE` con esa cantidad y el motivo; una línea sin diferencia aparece con `cantidad: 0` y no registra movimiento. Ejemplo: Gaseosa en 10, contada 7 → `AJUSTE` −3, saldo 7; Inca Kola en −2, contada 5 → +7.
40. **Merma.** `POST /inventario/mermas` con IK (`AJUSTAR_STOCK`) y `{ id, motivo, lineas: [{ productoId, cantidad }] }` (`cantidad`: entero de 1 a `LIMITE_SALDO`) registra un `MERMA` −cantidad por línea con el motivo. Una merma no puede dejar el saldo vigente negativo: si no alcanza, 422 `STOCK_INSUFICIENTE` con `faltantes` y nada se guarda (si el saldo del sistema está mal, primero se cuenta, criterio 39).
41. **Efecto en los agotados.** Un ajuste o una merma que deja en 0 un producto `PORCIONES` lo agota por el sistema (criterio 15); un ajuste que lo deja por encima de 0, lo reactiva (criterio 17).
42. **Qué productos.** Cada producto debe ser de la empresa y tener control (`UNIDADES` o `PORCIONES`), activo o no (puede quedar stock de un producto dado de baja): uno `SIN_CONTROL`, de B o inexistente responde 422 `REFERENCIA_INVALIDA` con `campos` en `lineas.<i>.productoId` y nada se guarda.
43. **Réplicas.** Como el criterio 33, con la huella de las líneas y el motivo.
44. **Quién** (pregunta 7). Supervisor y Administrador, sin clave (la matriz no la pide); Mozo, Cajero y Cocina/Barra, 403 `PROHIBIDO`.
45. **Auditoría** (RF-13; ruta crítica P4). Cada ajuste deja exactamente una fila `ajustar_stock` y cada merma una `registrar_merma`, en la misma transacción, con `entidad: 'operacion_stock'`, la sucursal, el motivo y en `detalle` `{ lineas: [{ productoId, nombre, saldoAntes, saldoDespues, cantidad }] }`; ninguna en una réplica ni en un rechazo. Un ajuste en el que ninguna línea cambia nada igual deja su fila (es un conteo hecho).

### Stock y kardex (RF-74 en cantidades, HU-34 sin costos; no crítica salvo la inmutabilidad, que es P4)

46. **El stock de la sucursal.** `GET /inventario/stock?control=UNIDADES|PORCIONES&buscar=` (`AJUSTAR_STOCK`) responde 200 `{ sucursalId, diaOperativo, productos: [stockProducto] }` con `stockProducto` `{ productoId, nombre, familia: { id, nombre }, tipoControlStock, activo, saldo, costoPromedio, valorizado, stockMinimo, bajoMinimo, ultimoMovimientoEn }`: los productos con control de la empresa que están activos y disponibles en la sucursal activa, más los que tienen saldo distinto de 0 en ella aunque estén inactivos, ordenados por familia y nombre. `saldo` es el vigente. En 7a, `costoPromedio` y `valorizado` son `null`, `stockMinimo` es `null` y `bajoMinimo` es `false` (7b los llena). `buscar` filtra por nombre sin distinguir mayúsculas ni tildes. Número fijo de consultas.
47. **El kardex de un producto.** `GET /inventario/productos/:productoId/kardex?desde&hasta&antesDe&limite` (`AJUSTAR_STOCK`) responde 200 `{ producto: { id, nombre, tipoControlStock }, sucursalId, saldo, costoPromedio, valorizado, movimientos: [movimientoKardex], siguiente }` de la sucursal activa, con los movimientos del más nuevo al más viejo. `movimientoKardex` es `{ numero, pendiente, fecha, diaOperativo, tipo, origen: { tipo, id }, cantidad, saldo, costoUnitario, costoTotal, costoPromedio, motivo, autor }` (`pendiente: false` salvo el cierre pendiente), con `autor` `{ tipo: 'PERSONA', id, nombre }` o `{ tipo: 'SISTEMA' }`. `desde` y `hasta` filtran por día operativo (inclusive); `limite` de 1 a 200, por defecto 50; `antesDe` (un `numero`) pagina y `siguiente` es el `numero` desde el que sigue, o `null`. Un producto de B o inexistente responde 404 con el mismo cuerpo; uno sin movimientos, la lista vacía con saldo 0. Un cierre pendiente se muestra como el movimiento que será (`numero: null`, `pendiente: true`, autor el sistema), arriba de todo. En 7a los costos son `null` (7b, criterio 84).
48. **El kardex no se cambia** (ruta crítica P4). `restaurante_api` solo tiene `SELECT` e `INSERT` sobre `movimiento_kardex` y `operacion_stock`: un `UPDATE` o un `DELETE` con el contexto de la empresa se rechazan por falta de privilegio. Un error se corrige con un movimiento nuevo (ajuste), nunca editando uno.

### El comandero (HU-11, RF-25; no crítica)

49. **Cuántos quedan.** Con el puerto real, `GET /salon/stock?productoIds=…` (004, criterio 73, sin cambiar su forma) responde por cada producto pedido de la empresa que tiene control su saldo vigente en la sucursal activa (entero: 0 si nunca se cargó; negativo si se vendió de más por unidades). Los `SIN_CONTROL`, los de B y los inexistentes no aparecen. Sin el módulo, `{ productos: [] }`. Número fijo de consultas, el mismo con 2 que con 200 productos.
50. **En la PWA** (HU-11; pregunta 8). Con `controlActivo` (criterio 2), cada producto con control muestra en el comandero "Quedan N" (también el menú del día y, en la hoja de un combo, cada opción cuyo producto ligado tiene control), y "Sin stock" con 0 o menos. Al armar el borrador, la PWA suma lo que consume cada línea con las partes de la carta (producto, componentes y ligados): un producto por porciones (o por unidades con bloqueo) que no alcanza no se puede agregar más allá de lo que queda ("Quedan 2"); uno por unidades sin bloqueo muestra un aviso que no detiene ("Quedan 2. Se enviará igual."). Ante un 422 `STOCK_INSUFICIENTE`, marca las líneas del borrador que llevan un producto de `faltantes` con "Quedan N" y no pierde el borrador.
51. **Al día.** `inventario.stock` (criterio 53) hace que el comandero vuelva a pedir `GET /salon/stock` de los productos que muestra; sin tiempo real, lo pide cada 30 segundos en segundo plano y al reconectar.

### Interfaz (PWA, no crítica)

52. **Pantallas** (skill `impeccable`, tipo "Operate"). En **Cocina › Disponibilidad**, una sección "Porciones del día" con la lista del criterio 30 (disponible en grande, cargadas y vendidas de hoy, "Se mermea al cierre" o "Pasa a mañana") y "Cargar", que abre un teclado numérico por producto y permite cargar varios a la vez; al confirmar, la lista muestra el saldo nuevo y quita el "Sin stock". En **Inventario** (Supervisor y Administrador): la lista de stock con filtro y búsqueda, "Contar" (ajuste de varios productos con la cantidad contada, la diferencia a la vista antes de confirmar y el motivo con atajos: "Conteo", "Error de carga", "Corrección"), "Merma" (cantidad y motivo con atajos: "Vencido", "Se cayó", "Mal preparado") y el kardex de cada producto (tabla con fecha, tipo, cantidad, saldo y autor; el cierre pendiente marcado como tal). En **Ajustes › Inventario** (Administrador): "Bloquear la venta de productos por unidades sin stock", con una línea que explica qué pasa con cada opción. En el formulario de producto (003): "Al cierre del día, las porciones que sobran: se mermean / pasan al día siguiente", visible solo con "Por porciones del día".
53. **Tiempo real** (no crítico). Después de confirmar, todo cambio de saldo (venta, devolución, carga, ajuste, merma, cierre y, en 7b, ingreso y su anulación) publica `inventario.stock` `{ sucursalId, productoIds }` en la sala de la sucursal, con los productos que cambiaron (si son más de 100, `productoIds: null`: "vuelve a pedir todo"). Una réplica, una reversión o un rechazo no publican nada. El evento pesa menos de 4 KB y nunca llega a otra empresa ni a otra sucursal.

### Permisos, auditoría y trazabilidad (ruta crítica P4)

54. **Clasificación de las rutas.** Toda ruta de `/inventario…` y `/sucursales/:sucursalId/inventario` lleva exactamente la acción y el módulo de la tabla de endpoints; la prueba recorre las rutas registradas en Nest y falla si una no está clasificada o tiene otra acción. Ninguna ruta nueva cuelga de `/ordenes`, `/salon`, `/cocina` ni `/carta` (la clasificación protegida de 003 y 004 no cambia). La matriz de `packages/dominio` no cambia.
55. **Rechazos por rol.** Para cada rol sin la acción (Mozo y Cajero en `GESTIONAR_DISPONIBILIDAD`; Mozo, Cajero y Cocina/Barra en `AJUSTAR_STOCK`; Cocina/Barra en `ATENDER_MESA`; todos salvo el Administrador en `ADMINISTRAR`), con contraseña y con PIN, cada ruta responde 403 `PROHIBIDO` sin cambios, sin auditoría y sin eventos. El rol es el de la sucursal activa; sin el módulo, 403 `MODULO_NO_INCLUIDO`; sin sucursal activa, el orden de rechazos de 006 (criterio 99).
56. **Auditoría.** Cada acción de "Acciones auditadas en esta sección" deja exactamente una fila en la misma transacción, con el actor, la sucursal, el equipo, la sesión y la hora del reloj; ninguna en las réplicas ni en lo que no cambia nada (salvo el ajuste, criterio 45).
57. **Trazabilidad** (RNF-20). Las tablas nuevas se crean con `sqlTablaDeEmpresaTrazable` y `llaveDeEquipo: true`. El autor de cada movimiento es quien hizo la operación que lo causó, con su equipo: el mozo que envió, el cajero que vendió en mostrador, quien pidió la anulación (el actor de la petición, como en 004: si hubo clave, el supervisor queda como autorizador en la auditoría de la anulación, no como autor del movimiento), quien cargó, ajustó o mermó; el cierre y el barrido, el sistema; una sesión de soporte queda trazada con el superadministrador.

### Aislamiento entre empresas (ruta crítica P3)

58. **Catálogo.** Las tablas nuevas cumplen el criterio 38 de 001 y el 88 de 002; las pruebas de catálogo existentes las recorren solas.
59. **Por tabla.** Para `inventario_sucursal`, `stock_sucursal`, `movimiento_kardex` y `operacion_stock`, con el contexto de A y un actor de A: no se leen, actualizan ni borran filas de B por id ni sin `WHERE`, ni se insertan filas con `empresa_id` de B; el rechazo es de la política RLS.
60. **Referencias cruzadas.** Con el contexto de A, una fila de A que apunte a una de B (stock con producto o sucursal de B, movimiento con stock, producto o sucursal de B, operación con sucursal de B, reglas con sucursal de B) falla por la llave foránea compuesta, igual que con un id inexistente.
61. **Por HTTP.** En toda ruta de esta entrega, un id de B en la ruta responde 404 y en el cuerpo 422 `REFERENCIA_INVALIDA`, con el mismo cuerpo que un id inexistente y sin cambios en B. Los ids de cliente de las operaciones son únicos por empresa: el mismo id usado en B crea su propia operación. Un envío de A nunca descuenta stock de B aunque los productos se llamen igual.
62. **Concurrencia y procesos.** Con un pool de 2 conexiones, 100 envíos concurrentes alternando A y B (cada una con su Hamburguesa en 50) dejan cada stock con sus 50 movimientos consecutivos y cada evento `inventario.stock` y `carta.disponibilidad` solo en su empresa. El barrido del cierre (criterio 37) con dos empresas registra cada cierre con el contexto de su empresa: con el contexto de A no ve ni escribe el stock de B.

---

## Entrega 7b · Compras y costo promedio

### Proveedores (RF-71; no crítica)

63. **Crear.** `POST /inventario/proveedores` (`@Permiso('REGISTRAR_INGRESO_MERCADERIA')`, `Idempotency-Key` opcional como en 002) con `{ nombre, ruc?, telefono? }` responde 201 `proveedorRespuesta` `{ id, nombre, ruc, telefono, activo }`. `nombre`: de 1 a 120, único en la empresa sin distinguir mayúsculas ni espacios repetidos (409 `CONFLICTO` con `campos.nombre`); `ruc`: `rucSchema` con dígito verificador válido (`validarRuc`), único en la empresa (409 con `campos.ruc`), opcional (pregunta 9); `telefono`: de 6 a 20 caracteres con dígitos, espacios y `+`, opcional. Los proveedores son de la empresa: los ven todas sus sucursales.
64. **Listar y editar.** `GET /inventario/proveedores?buscar&incluirInactivos` los lista por nombre (por defecto solo activos). `PATCH /inventario/proveedores/:id` con `{ nombre?, ruc?, telefono?, activo? }` (al menos uno) aplica las mismas reglas. Un proveedor no se borra; inactivo, no se ofrece ni se acepta en un ingreso nuevo, y sus ingresos siguen mostrándolo.
65. **Auditoría.** `crear_proveedor` y `modificar_proveedor` con el antes y el después; repetir sin cambios responde 200 sin fila.

### Reglas puras de costos (`packages/dominio/src/inventario/costos.ts`; no crítica)

Pruebas unitarias del desarrollador con cada ejemplo. Los costos de entrada siguen `^\d{1,8}(\.\d{1,2})?$`; los costos unitarios y promedios salen con 6 decimales y los totales con 2, `ROUND_HALF_UP`, con una copia propia de `Decimal` (`precision: 40`). Una entrada mal formada lanza `RangeError`.

66. **`costoUnitarioDeLinea(costoTotal, cantidad)`** = `costoTotal` / `cantidad` con 6 decimales: `("36.00", 12)` → `"3.000000"`; `("10.00", 7)` → `"1.428571"`; `("0.00", 5)` → `"0.000000"`.
67. **`promedioTrasIngreso({ saldo, costoPromedio }, { cantidad, costoTotal })`**: si `saldo` ≤ 0 o `costoPromedio` es `null`, el promedio nuevo es el costo unitario del ingreso; si no, (`saldo` × `costoPromedio` + `costoTotal`) / (`saldo` + `cantidad`) con 6 decimales. Ejemplos: `({ 10, "2.500000" }, { 12, "36.00" })` → `"2.772727"`; `({ 0, null }, { 24, "60.00" })` → `"2.500000"`; `({ −3, "2.500000" }, { 24, "72.00" })` → `"3.000000"`; `({ 5, "2.000000" }, { 5, "0.00" })` → `"1.000000"`.
68. **`costoDeSalida(cantidad, costoPromedio)`** devuelve `{ costoUnitario: costoPromedio, costoTotal: redondear(cantidad × costoPromedio) }`, o los dos `null` si `costoPromedio` es `null`: `(5, "2.772727")` → `{ "2.772727", "13.86" }`.
69. **`promedioTrasAnularIngreso({ saldo, costoPromedio }, { cantidad, costoTotal })`**: si `saldo` − `cantidad` > 0, (`saldo` × `costoPromedio` − `costoTotal`) / (`saldo` − `cantidad`) con 6 decimales, y 0 si queda negativo; si no, el promedio no cambia. Ejemplo: `({ 22, "2.772727" }, { 12, "36.00" })` → `"2.499999"` (la diferencia de un millonésimo con el 2.500000 original es el redondeo y se acepta); `({ 12, "3.000000" }, { 12, "36.00" })` → `"3.000000"`.
70. **`valorizado(saldo, costoPromedio)`** = redondear(`saldo` × `costoPromedio`) si `saldo` > 0 y hay promedio; `"0.00"` si `saldo` ≤ 0; `null` sin promedio.

### Ingreso de mercadería (HU-32, RF-71; no crítica)

71. **Registrar.** `POST /inventario/ingresos` con IK (`REGISTRAR_INGRESO_MERCADERIA`) y `{ id, proveedorId, documento: { tipo, numero? }, fechaDocumento, lineas: [{ productoId, cantidad, costoTotal }], observacion? }` responde 201 `ingresoRespuesta` `{ id, sucursalId, proveedor: { id, nombre, ruc }, documento: { tipo, numero }, fechaDocumento, observacion, total, lineas: [{ productoId, nombre, cantidad, costoTotal, costoUnitario, saldoDespues, costoPromedioDespues }], registradoPor: { id, nombre }, registradoEn, anulacion: null }`. `total` es la suma de `costoTotal`. Cada línea registra un `INGRESO` +cantidad con `costoUnitario` (criterio 66), `costoTotal` y el promedio nuevo (criterio 67), origen `INGRESO` con el id del ingreso, en la sucursal activa.
72. **Documento** (pregunta 10). `tipo`: `FACTURA`, `BOLETA`, `GUIA_REMISION`, `NOTA_VENTA` o `SIN_DOCUMENTO`. `numero`: obligatorio salvo con `SIN_DOCUMENTO` (con él, prohibido): de 1 a 30 caracteres en mayúsculas, dígitos y guiones (se guarda en mayúsculas). `fechaDocumento`: `AAAA-MM-DD`, no posterior a hoy (Lima) ni anterior a 366 días (si no, 400 con `campos`). El mismo proveedor, tipo y número en otro ingreso no anulado de la empresa responde 409 `CONFLICTO` con `campos` en `documento.numero` (para no registrar dos veces la misma factura); `SIN_DOCUMENTO` no se compara.
73. **Líneas.** De 1 a 100, sin productos repetidos; `cantidad`: entero de 1 a 99999; `costoTotal`: `montoSchema` de `"0.00"` a `"99999999.99"` (pregunta 11: el costo es lo que se pagó por esa línea). Cada producto debe ser `UNIDADES` de la empresa, activo o no: uno `PORCIONES` o `SIN_CONTROL`, de B o inexistente responde 422 `REFERENCIA_INVALIDA` con `campos` en `lineas.<i>.productoId` y nada se guarda. `proveedorId` debe ser un proveedor activo de la empresa (si no, 422 `REFERENCIA_INVALIDA` con `campos.proveedorId`, el mismo cuerpo para uno de B y uno inexistente). `observacion`: de 1 a 300 o ausente.
74. **Réplicas.** Como el criterio 33. Diez ingresos concurrentes con el mismo `id` registran uno.
75. **Consultar.** `GET /inventario/ingresos?desde&hasta&proveedorId&antesDe&limite` lista los ingresos de la sucursal activa del más nuevo al más viejo (por `registradoEn`), filtrados por día operativo del registro; `GET /inventario/ingresos/:id` responde `ingresoRespuesta`. Los dos con `REGISTRAR_INGRESO_MERCADERIA`: el Cajero ve todos los de la sucursal (pregunta 14). Uno de otra sucursal de A o de B, 404.
76. **Ingreso y venta a la vez.** Un ingreso y un envío del mismo producto al mismo tiempo terminan con el saldo y el promedio que corresponden al orden en que tomaron el stock (el kardex lo muestra en ese orden y cuadra, criterio 22).
77. **Quién.** Cajero, Supervisor y Administrador; Mozo y Cocina/Barra, 403 `PROHIBIDO`. El registro de un ingreso no lleva fila de auditoría (no es un ajuste): queda en el kardex y en la trazabilidad.

### Costos en el kardex (HU-34, RF-74; no crítica)

78. **Cada salida al costo promedio.** Desde 7b, todo movimiento que resta (`VENTA`, `MERMA` y `AJUSTE` negativo) guarda `costoUnitario` = el promedio vigente y `costoTotal` (criterio 68), sin cambiar el promedio; sin promedio (nunca hubo un ingreso), los dos `null`.
79. **Entradas que no son compras.** `DEVOLUCION`, `CARGA` y `AJUSTE` positivo entran al promedio vigente (con su `costoTotal`) y no lo cambian. Las porciones nunca tienen promedio (no se compran: pregunta 13), así que sus costos son `null`.
80. **Cada movimiento guarda el promedio después**, para que el kardex se lea sin recalcular. Ejemplo de la Gaseosa 1 L, sin ingresos previos y con saldo 12 del ajuste inicial (costos `null`): ingreso de 24 por `"60.00"` → `INGRESO` +24, costo unitario `"2.500000"`, total `"60.00"`, saldo 36, promedio `"2.500000"`; envío de 2 → `VENTA` −2, `"2.500000"`, `"5.00"`, saldo 34; ingreso de 12 por `"36.00"` → promedio (34 × 2.5 + 36) / 46 = `"2.630435"`; merma de 1 → `MERMA` −1, `"2.630435"`, `"2.63"`.
81. **Los movimientos de 7a no cambian.** Los movimientos registrados antes de 7b quedan con sus costos `null`; el primer ingreso de un producto fija su promedio (criterio 67, saldo ≤ 0 o sin promedio).

### Anular un ingreso (pregunta 12; no crítica salvo su auditoría, que es P6)

82. **Anular.** `POST /inventario/ingresos/:id/anulacion` con IK (`AJUSTAR_STOCK`) y `{ motivo }` responde 200 `ingresoRespuesta` con `anulacion: { motivo, anuladoPor: { id, nombre }, anuladoEn }`. Registra por cada línea un `ANULACION_INGRESO` −cantidad al costo unitario de esa línea (no al promedio), con el promedio nuevo del criterio 69, origen `ANULACION_INGRESO` con el id del ingreso. El saldo de unidades puede quedar negativo (lo vendido mientras tanto). Un ingreso ya anulado responde 409 `CONFLICTO` (salvo la réplica de la misma IK); uno de otra sucursal de A o de B, 404. Su documento queda libre para registrarse otra vez (criterio 72). Deja una fila `anular_ingreso` con el motivo y las líneas.
83. **Sin edición.** Un ingreso no se edita: se anula y se registra de nuevo.

### Kardex y stock con costos (HU-34; no crítica)

84. **Kardex completo.** El kardex del criterio 47 muestra, por movimiento, fecha, tipo, cantidad, costo (`costoUnitario` y `costoTotal`) y saldo (HU-34), más el promedio después; arriba, `saldo`, `costoPromedio` y `valorizado` (criterio 70). Un `INGRESO` muestra además el proveedor y el documento (`origen.detalle` `{ proveedor, documento }`, solo en ese tipo).
85. **Stock valorizado.** `GET /inventario/stock` (criterio 46) llena `costoPromedio` y `valorizado` y agrega `totalValorizado` de la sucursal (suma de `valorizado`).

### Stock mínimo y alertas (RF-74, HU-34; no crítica)

86. **Fijar el mínimo.** `PUT /inventario/productos/:productoId/minimo` (`AJUSTAR_STOCK`, pregunta 14) con `{ stockMinimo }` (entero de 1 a `LIMITE_SALDO`, o `null` para quitarlo) responde 200 `stockProducto` (criterio 46) de la sucursal activa. El producto debe tener control (si no, 422 `REFERENCIA_INVALIDA`); uno de B o inexistente, 404. Deja una fila `configurar_stock_minimo` con el antes y el después; sin cambios, 200 sin fila.
87. **Bajo mínimo.** Un producto está bajo mínimo cuando su saldo vigente es menor que su mínimo (RF-74: "baja del mínimo"); con mínimo 12 y saldo 12 no lo está, con 11 sí. `stockProducto.bajoMinimo` lo dice.
88. **Las alertas.** `GET /inventario/alertas` (`AJUSTAR_STOCK`) responde 200 `{ sucursalId, alertas: [{ productoId, nombre, saldo, stockMinimo, desde }] }` con los productos bajo mínimo de la sucursal activa, del que bajó hace más tiempo al más reciente; `desde` es la fecha del movimiento que lo dejó bajo mínimo (o la del cambio de mínimo que lo dejó así).
89. **El aviso.** Cuando una operación hace que un producto pase de no estar bajo mínimo a estarlo, o al revés (una venta, una merma, un cierre, un ingreso, un ajuste, un cambio de mínimo), después de confirmar se publica `inventario.alerta` `{ sucursalId, productoId, bajoMinimo }` en la sala de la sucursal; mientras sigue bajo mínimo, las ventas siguientes no vuelven a avisar. Una réplica, una reversión o un rechazo no publican nada.
90. **En la PWA.** El Supervisor y el Administrador de la sucursal ven en su inicio el número de alertas ("3 productos bajo su mínimo") que lleva a la lista, y al recibir `inventario.alerta` con `bajoMinimo: true`, un aviso corto que no tapa la operación ("Inca Kola 500 ml bajó de su mínimo: quedan 3, mínimo 12"). Los demás roles no ven alertas. La lista se vuelve a pedir al entrar y con cada `inventario.alerta`.

### Interfaz de 7b (PWA, no crítica)

91. **Ingreso.** "Mercadería" en **Caja** (Cajero) y en **Inventario** (Supervisor y Administrador): elegir o crear el proveedor (con búsqueda), el documento (tipo, número y fecha), y las líneas con buscador de productos por unidades, cantidad y costo de la línea, con el costo unitario y el total a la vista; al confirmar, el resumen con el saldo nuevo de cada producto. Si el documento ya se registró, el aviso lo dice y lleva a ese ingreso.
92. **Lo demás.** En **Inventario**: la lista de ingresos con su detalle y "Anular" (Supervisor y Administrador, con motivo); el stock con costo promedio y valorizado; el kardex con costos; "Mínimo" en cada producto; la lista de alertas; **Proveedores** (crear, editar, desactivar).

### Permisos, auditoría y trazabilidad de 7b (ruta crítica P6)

93. **Clasificación y rechazos.** Las rutas nuevas entran en la clasificación del criterio 54 con su acción y su módulo; para cada rol sin la acción (Mozo y Cocina/Barra en `REGISTRAR_INGRESO_MERCADERIA`; Mozo, Cajero y Cocina/Barra en `AJUSTAR_STOCK`), con contraseña y con PIN, 403 `PROHIBIDO` sin cambios, auditoría ni eventos.
94. **Auditoría.** `crear_proveedor`, `modificar_proveedor`, `anular_ingreso` y `configurar_stock_minimo`, como el criterio 56.
95. **Trazabilidad.** Las tablas nuevas con `sqlTablaDeEmpresaTrazable` y `llaveDeEquipo: true`; cada ingreso y su anulación quedan con quién y desde qué equipo; los movimientos de un ingreso, con quien lo registró; los de su anulación, con quien lo anuló.

### Aislamiento de 7b (ruta crítica P5)

96. **Por tabla.** Para `proveedor`, `ingreso_mercaderia` e `ingreso_mercaderia_linea`, lo mismo que el criterio 59.
97. **Referencias cruzadas.** Un ingreso de A con proveedor o sucursal de B, una línea con ingreso o producto de B, fallan por la llave foránea compuesta.
98. **Por HTTP.** Ids de B en la ruta, 404; en el cuerpo (proveedor, producto), 422 con el mismo cuerpo que uno inexistente. El mismo nombre o RUC de proveedor y el mismo documento existen en A y en B sin conflicto. El costo promedio de A nunca cambia por un ingreso de B.

### E2E (no crítico)

99. **7a.** Con Playwright, el flujo crítico "comandar" con inventario: Cocina carga 2 porciones de Hamburguesa clásica; el mozo ve "Quedan 2", envía 2 combos y ve "Sin stock"; intenta un tercero y no puede agregarlo; el Supervisor anula 1 con "vuelve" y el comandero vuelve a mostrar "Quedan 1".
100. **7b.** El Cajero registra un ingreso de 24 Gaseosas con proveedor nuevo y factura; el Supervisor ve el kardex con el ingreso, el costo y el saldo, fija un mínimo de 30 y ve la alerta.

## Acciones auditadas en esta sección

| Acción | Entrega | Entidad | Detalle |
| --- | --- | --- | --- |
| `configurar_inventario_sucursal` | 7a | `sucursal` | antes y después de `bloquearUnidadesSinStock` |
| `ajustar_stock` | 7a | `operacion_stock` | motivo; `lineas` con saldo antes, después y cantidad |
| `registrar_merma` | 7a | `operacion_stock` | motivo; `lineas` con saldo antes, después y cantidad |
| `marcar_agotado` / `reactivar_agotado` (de 003) | 7a | `producto` | con `origen: 'SIN_STOCK'` cuando los pone el sistema |
| `modificar_producto` (de 003) | 7a | `producto` | incluye `destinoSobrantes` |
| `crear_proveedor` / `modificar_proveedor` | 7b | `proveedor` | antes y después |
| `anular_ingreso` | 7b | `ingreso_mercaderia` | motivo; líneas con cantidad y costo |
| `configurar_stock_minimo` | 7b | `producto` | sucursal, antes y después |

## Casos límite

- Un producto por porciones que nunca se cargó en la sucursal no está agotado (no llegó a cero por un movimiento): la carta lo ofrece, el comandero lo muestra "Sin stock" (saldo 0) y el envío lo rechaza con `STOCK_INSUFICIENTE`. La carta web lo muestra hasta la primera carga y su primer agotado; un llamado con él no pasa a la cuenta porque el envío lo rechaza (005).
- Cocina reactiva a mano un agotado del sistema con el saldo en 0: la carta lo ofrece, el envío lo sigue bloqueando (criterio 17).
- Un agotado manual vigente y el saldo que llega a 0: el agotado manual se queda como estaba; si después se cargan porciones, no se reactiva solo (lo reactiva una persona).
- Se cambia el tipo de un producto con stock: el saldo queda guardado. De `PORCIONES` a `UNIDADES`, el saldo sigue y deja de cerrarse al día siguiente; de `UNIDADES` a `PORCIONES`, el saldo pasa a ser "del día" de su último movimiento y se cierra según su destino. Un agotado `SIN_STOCK` de un producto que dejó de ser por porciones se quita a mano (o con la siguiente entrada de stock). Un producto que pasa a `SIN_CONTROL` deja de mostrar cantidades y conserva su kardex.
- El comandero tiene "Quedan 2" de hace 20 segundos y otro mozo vendió las dos: el envío responde 422 y la PWA marca la línea con "Quedan 0".
- El mismo producto como componente de un combo y como producto ligado de una opción, o en dos líneas del mismo envío: se suma en una sola parte (`partesDeStockDeEnvio`) y se compara una vez.
- Un envío con un faltante de porciones y otro de unidades que solo avisan: el envío se rechaza por la porción; las unidades no se descuentan (todo o nada).
- Unidades negativas por vender sin stock: el kardex muestra el saldo negativo; el siguiente ingreso fija el promedio con su propio costo (criterio 67); el valorizado de un saldo negativo es 0.
- Un ajuste por conteo mientras se vende: la diferencia se calcula con el saldo que hay cuando el ajuste toma el stock; una venta que llega después descuenta sobre lo contado. Si el Supervisor contó antes de esa venta, su conteo pisa la venta: se recomienda contar con el salón en pausa (aviso en la pantalla "Contar").
- Una anulación con merma de un producto por porciones agotado: el saldo no cambia, el agotado sigue.
- Una orden abierta de un día para otro que se anula con "vuelve": la porción vuelve al día nuevo (criterio 28), aunque se haya preparado ayer.
- El reloj de la API pasa la hora de corte con el comandero abierto: la siguiente consulta ya muestra el saldo vigente del día nuevo; el evento llega cuando el barrido o una operación registran el cierre.
- Una empresa sin el módulo `INVENTARIO` que lo contrata después: todos los saldos empiezan en 0; los productos por porciones quedan "Sin stock" hasta la primera carga. La PWA lo advierte al Administrador al activar el plan (fuera de esta sección: lo muestra la pantalla de Inventario vacía con "Carga las porciones y cuenta las unidades para empezar").
- Una sucursal desactivada: su stock y su kardex se conservan; nadie opera en ella.
- Un ingreso con costo 0 (bonificación del proveedor): baja el promedio (criterio 67, último ejemplo).
- Dos ingresos con la misma factura al mismo tiempo: uno responde 201 y el otro 409 (índice único parcial).
- El barrido y una venta registran el mismo cierre a la vez: uno lo inserta y el otro lo encuentra hecho (índice único) y sigue con su propia operación.

## Reglas de negocio aplicables

- Stock por sucursal según el tipo de control de cada producto: por unidades, por porciones del día o sin control (RF-67; Inventario del diseño).
- Se descuenta al enviar a cocina, incluidos los componentes de los combos y los productos ligados a los modificadores; elegir Inca Kola en el combo descuenta una Inca Kola (RF-68, HU-07, HU-08; "Combos y modificadores").
- En los productos por porciones la venta se bloquea al llegar a cero; en los productos por unidades se avisa y se deja vender, o se bloquea si la sucursal lo configura (RF-69; "Sin stock").
- Un producto por porciones que llega a cero se marca agotado solo (RF-70, HU-20).
- Cocina carga las porciones preparadas y cada venta descuenta una (RF-38, HU-20; tabla de Inventario). Cocina/Barra, Supervisor y Administrador cargan porciones (Roles y permisos).
- Si se anula un ítem enviado, el supervisor decide si el stock vuelve o es merma (Anulaciones; RF-29).
- Al cierre del día, las porciones sobrantes pasan a merma o al día siguiente según cada producto (RF-73; "Cierre del día"). Cada sucursal tiene su hora de corte del día operativo (Operación).
- Ajustes por conteo y mermas, con motivo, que quedan en el kardex; los hacen el Supervisor y el Administrador (RF-72, HU-33; Roles y permisos). Los ajustes de stock se auditan (RF-13).
- El comandero muestra cuántas unidades quedan, y la carta web oculta lo agotado (RF-25, HU-11; "Stock visible").
- Kardex por producto: entra por compras, sale por ventas y se corrige con ajustes y mermas; cada movimiento muestra fecha, tipo, cantidad, costo y saldo (RF-74, HU-34; tabla de Inventario).
- Ingresos de mercadería con proveedor, documento, cantidades y costo, que recalculan el costo promedio; los registran el Cajero, el Supervisor y el Administrador (RF-71, HU-32; Roles y permisos). Valorización al costo promedio ("Valorización").
- El panel avisa cuando un producto baja de su stock mínimo (RF-74, HU-34; "Alertas").
- Las cortesías descuentan stock (porque ya se enviaron) y no se cobran (Ventas y precios; 006).
- Fuera del MVP: recetas e insumos, y transferencias entre sucursales.

## Contrato

### Endpoints (7a)

| Método y ruta | Acción | Módulo | Entrada | Salida |
| --- | --- | --- | --- | --- |
| `GET /sucursales/:sucursalId/inventario` | `ADMINISTRAR` | — | — | 200 `reglasInventarioRespuesta` |
| `PATCH /sucursales/:sucursalId/inventario` | `ADMINISTRAR` | — | `reglasInventarioEntrada` | 200 `reglasInventarioRespuesta` |
| `GET /inventario/reglas` | `ATENDER_MESA` | — (con sucursal activa) | — | 200 `reglasComanderoRespuesta` |
| `GET /inventario/porciones` | `GESTIONAR_DISPONIBILIDAD` | `INVENTARIO` | — | 200 `porcionesRespuesta` |
| `POST /inventario/cargas` | `GESTIONAR_DISPONIBILIDAD` | `INVENTARIO` | IK + `cargaEntrada` | 201 `operacionStockRespuesta` |
| `POST /inventario/ajustes` | `AJUSTAR_STOCK` | `INVENTARIO` | IK + `ajusteEntrada` | 201 `operacionStockRespuesta` |
| `POST /inventario/mermas` | `AJUSTAR_STOCK` | `INVENTARIO` | IK + `mermaEntrada` | 201 `operacionStockRespuesta` |
| `GET /inventario/stock` | `AJUSTAR_STOCK` | `INVENTARIO` | `?control&buscar` | 200 `stockSucursalRespuesta` |
| `GET /inventario/productos/:productoId/kardex` | `AJUSTAR_STOCK` | `INVENTARIO` | `?desde&hasta&antesDe&limite` | 200 `kardexRespuesta` |
| `GET /salon/stock` (004, sin cambios de forma) | `ATENDER_MESA` | `SALON` | `?productoIds` | 200 `stockSalonRespuesta` |
| `POST`/`PATCH /carta/productos…` (003) | sin cambios | — | `+ destinoSobrantes?` | `productoRespuesta` `+ destinoSobrantes` |

### Endpoints (7b)

| Método y ruta | Acción | Módulo | Entrada | Salida |
| --- | --- | --- | --- | --- |
| `GET /inventario/proveedores` | `REGISTRAR_INGRESO_MERCADERIA` | `INVENTARIO` | `?buscar&incluirInactivos` | 200 `[proveedorRespuesta]` |
| `POST /inventario/proveedores` | `REGISTRAR_INGRESO_MERCADERIA` | `INVENTARIO` | `proveedorEntrada` | 201 `proveedorRespuesta` |
| `PATCH /inventario/proveedores/:id` | `REGISTRAR_INGRESO_MERCADERIA` | `INVENTARIO` | `proveedorModificarEntrada` | 200 `proveedorRespuesta` |
| `GET /inventario/ingresos` | `REGISTRAR_INGRESO_MERCADERIA` | `INVENTARIO` | `?desde&hasta&proveedorId&antesDe&limite` | 200 `ingresosRespuesta` |
| `GET /inventario/ingresos/:id` | `REGISTRAR_INGRESO_MERCADERIA` | `INVENTARIO` | — | 200 `ingresoRespuesta` |
| `POST /inventario/ingresos` | `REGISTRAR_INGRESO_MERCADERIA` | `INVENTARIO` | IK + `ingresoEntrada` | 201 `ingresoRespuesta` |
| `POST /inventario/ingresos/:id/anulacion` | `AJUSTAR_STOCK` | `INVENTARIO` | IK + `{ motivo }` | 200 `ingresoRespuesta` |
| `PUT /inventario/productos/:productoId/minimo` | `AJUSTAR_STOCK` | `INVENTARIO` | `{ stockMinimo }` | 200 `stockProducto` |
| `GET /inventario/alertas` | `AJUSTAR_STOCK` | `INVENTARIO` | — | 200 `alertasRespuesta` |

Orden de rechazos de las escrituras (el de 004 y 006): 401, 409 `SUCURSAL_NO_ELEGIDA` si no hay rol, 403 de rol, 403 `MODULO_NO_INCLUIDO`, 400 de forma (incluida la falta de IK), réplica de la misma IK, 404, réplica del mismo id de cliente, 409 de estado, 422.

### Códigos de error nuevos (`CODIGOS_ERROR`)

- 422 `STOCK_INSUFICIENTE` (con `faltantes: [{ productoId, nombre, disponible, pedido }]`, campo nuevo de `errorRespuestaSchema`, solo en este código).
- 422 `CANTIDAD_FUERA_DE_RANGO`.

### Eventos en tiempo real

| Evento | Sala | Datos | Cuándo |
| --- | --- | --- | --- |
| `inventario.stock` (7a) | sucursal | `{ sucursalId, productoIds: string[] | null }` | Después de confirmar todo cambio de saldo (criterio 53) |
| `carta.disponibilidad` (003, sin cambios) | sucursal | `{ sucursalId, productoId, agotado, hasta, origen }` | Agotado y reactivación del sistema (criterios 15 y 17) |
| `inventario.alerta` (7b) | sucursal | `{ sucursalId, productoId, bajoMinimo }` | Al cruzar el mínimo (criterio 89) |

### Paquetes compartidos

- `packages/dominio/src/inventario/`: `catalogos.ts` (`TIPOS_MOVIMIENTO`, `ORIGENES_MOVIMIENTO`, `DESTINOS_SOBRANTES`, `TIPOS_DOCUMENTO_INGRESO` en 7b, `LIMITE_SALDO`), `porciones.ts` (`cierrePendiente`, `saldoVigente`, `instanteDeCierre`), `salidas.ts` (`evaluarSalida`, `evaluarEntrada`, `diferenciaDeConteo`) — ruta crítica P1 —, y en 7b `costos.ts` (criterios 66 a 70) y `alertas.ts` (`bajoMinimo`, `cruzaMinimo`). Entrada propia `@restaurante/dominio/inventario` (como la de caja). `DESTINOS_SOBRANTES` lo reexporta `carta/catalogos.ts`.
- `packages/contratos/src/inventario.ts`: los esquemas de entrada y respuesta de las tablas de endpoints y los dos eventos; `src/carta.ts` con `destinoSobrantes`; `src/errores.ts` con los códigos y `faltantes`.

### Interfaces de la API (contratos públicos para las pruebas y otras secciones)

- `crearAplicacion({ inventario?: InventarioPuerto | 'real' })` y `crearWorker({ inventario? })`: en `NODE_ENV=test` el valor por defecto es `InventarioNulo`; `'real'` instala `InventarioService`; fuera de `test`, el real (criterio 9).
- `InventarioService` (`apps/api/src/modulos/inventario/`): implementa `InventarioPuerto` (004) sin cambios de firma.
- `CierrePorciones.barrer(): Promise<{ empresas: number; cierres: number }>` y `crearWorker(...).cierrePorciones` para llamarlo a mano en las pruebas (criterio 37).
- `CartaDisponibilidadService.agotarPorStock({ sucursalId, productoId })` (no pisa un agotado vigente; `origen: 'SIN_STOCK'`, `hasta: 'REACTIVAR'`) y `reactivarPorStock({ sucursalId, productoId })` (solo quita uno vigente con `origen: 'SIN_STOCK'`): carta, criterios 15 y 17.
- `CartaConsultaService.controlDeStock(productoIds): Promise<Map<productoId, { nombre, tipoControlStock, destinoSobrantes, activo, familia }>>` y `productosConControl(sucursalId, filtro)`: lo que inventario lee de la carta, sin consultar sus tablas.
- `EventosInventario` (`inventario.stock`, `inventario.alerta`).

### Permisos

| Acción de la matriz | Rutas | Roles |
| --- | --- | --- |
| `ATENDER_MESA` | `GET /inventario/reglas` (y `GET /salon/stock` de 004) | Mozo, Cajero, Supervisor, Administrador |
| `GESTIONAR_DISPONIBILIDAD` | porciones y cargas | Cocina/Barra, Supervisor, Administrador |
| `AJUSTAR_STOCK` | ajustes, mermas, stock, kardex; en 7b anulación de ingresos, mínimos y alertas | Supervisor, Administrador |
| `REGISTRAR_INGRESO_MERCADERIA` (7b) | proveedores e ingresos | Cajero, Supervisor, Administrador |
| `ADMINISTRAR` | reglas de la sucursal | Administrador |

Ninguna ruta pide clave de supervisor (la matriz marca ✓ o —, nunca "clave", en estas acciones).

## Cambios al modelo de datos

Todas las tablas nuevas son de empresa, con `empresa_id`, RLS forzada, política `aislamiento_empresa`, llaves foráneas compuestas con `empresa_id` y trazabilidad (`sqlTablaDeEmpresaTrazable` con `llaveDeEquipo: true`). Ninguna migración escribe datos.

### 7a

- **`producto`** (carta): `destino_sobrantes text NOT NULL DEFAULT 'MERMA' CHECK (destino_sobrantes IN ('MERMA','DIA_SIGUIENTE'))`.
- **`inventario_sucursal`** (inventario): `sucursal_id` (FK compuesta, único), `bloquear_unidades_sin_stock boolean NOT NULL DEFAULT false`. Privilegios de `restaurante_api`: `SELECT`, `INSERT`, `UPDATE`.
- **`stock_sucursal`**: `sucursal_id`, `producto_id` (FK compuestas; único `(producto_id, sucursal_id)`), `saldo integer NOT NULL DEFAULT 0 CHECK (saldo BETWEEN -9999999 AND 9999999)`, `dia_saldo date NULL` (día operativo del saldo, para las porciones), `ultimo_numero integer NOT NULL DEFAULT 0`, `costo_promedio numeric(14,6) NULL CHECK (>= 0)` (lo usa 7b), `stock_minimo integer NULL CHECK (stock_minimo BETWEEN 1 AND 9999999)` (7b), `bajo_minimo_desde timestamptz NULL` (7b). `SELECT`, `INSERT`, `UPDATE`.
- **`movimiento_kardex`**: `sucursal_id`, `producto_id` (FK compuesta a `stock_sucursal (producto_id, sucursal_id, empresa_id)`), `numero integer` (único `(producto_id, sucursal_id, numero)`), `tipo` (`CHECK` con `TIPOS_MOVIMIENTO`), `cantidad integer CHECK (cantidad <> 0)`, `saldo integer`, `fecha timestamptz`, `dia_operativo date`, `origen` (`CHECK` con `ORIGENES_MOVIMIENTO`), `origen_id uuid NULL`, `dia_cerrado date NULL` (solo `CIERRE_DIA`, `CHECK`), `motivo text NULL` (1 a 300), `costo_unitario numeric(14,6) NULL`, `costo_total numeric(14,2) NULL`, `costo_promedio numeric(14,6) NULL`. Índices únicos parciales: `(empresa_id, origen, origen_id, producto_id, tipo)` donde `origen IN ('ENVIO','CARGA','AJUSTE','MERMA','INGRESO','ANULACION_INGRESO')`; `(producto_id, sucursal_id, dia_cerrado)` donde `origen = 'CIERRE_DIA'`. Índices por `(sucursal_id, producto_id, dia_operativo)` y `(sucursal_id, dia_operativo, tipo)` (reportes). Privilegios: `SELECT`, `INSERT` (criterio 48).
- **`operacion_stock`**: `id` del cliente (único `(empresa_id, id)`), `sucursal_id`, `tipo` (`CARGA`, `AJUSTE`, `MERMA`), `motivo text NULL` (obligatorio salvo en `CARGA`, `CHECK`), `huella_entrada bytea`. Es la "Carga de porciones" del modelo del diseño, junto con ajustes y mermas. `SELECT`, `INSERT`.

### 7b

- **`proveedor`**: `nombre` (1 a 120), `nombre_normalizado` (único por empresa), `ruc char(11) NULL` (único por empresa cuando no es nulo), `telefono NULL`, `activo boolean`. `SELECT`, `INSERT`, `UPDATE`.
- **`ingreso_mercaderia`**: `id` del cliente, `sucursal_id`, `proveedor_id` (FK compuesta), `documento_tipo` (`CHECK`), `documento_numero NULL` (`CHECK` con el tipo), `fecha_documento date`, `observacion NULL`, `total numeric(12,2)`, `huella_entrada bytea`, `anulado_en timestamptz NULL`, `motivo_anulacion NULL`, `anulado_por_usuario_id NULL` (FK compuesta; los tres juntos, `CHECK`). Único parcial `(empresa_id, proveedor_id, documento_tipo, documento_numero)` donde `anulado_en IS NULL AND documento_tipo <> 'SIN_DOCUMENTO'`. `SELECT`, `INSERT`, `UPDATE` (solo la anulación).
- **`ingreso_mercaderia_linea`**: `ingreso_id` (FK compuesta), `producto_id` (FK compuesta), `posicion`, `cantidad integer CHECK (1..99999)`, `costo_total numeric(12,2) CHECK (>= 0)`, `costo_unitario numeric(14,6)`. Único `(ingreso_id, producto_id)`. `SELECT`, `INSERT`.

## Fuera de alcance

- Recetas, insumos, escandallos y unidades de medida distintas de la unidad de venta (fuera del MVP; pregunta 13 para la unidad).
- Transferencias de stock entre sucursales (fuera del MVP).
- Reportes de stock, kardex y mermas con exportación (RF-81, sección de reportes).
- Órdenes de compra, cuentas por pagar y pagos a proveedores.
- Stock por lote o por fecha de vencimiento.
- Inventario inicial masivo desde Excel (se hace con un ajuste por conteo de varias líneas).
- Agotado automático de productos por unidades (pregunta 5).
- Alertas por correo o WhatsApp: solo en la PWA.

## Impacto en especificaciones anteriores

- **003 (carta):** `producto.destino_sobrantes` y su campo en los contratos (criterio 3); dos métodos nuevos en `CartaDisponibilidadService` y dos de consulta en `CartaConsultaService`. Las rutas de carta no cambian de acción. Si alguna prueba protegida de 003 afirma la forma exacta de `productoRespuesta`, el implementador avisa al orquestador en lugar de tocarla.
- **004 (salón):** el puerto deja de ser el nulo fuera de `test` (criterio 9); `GET /salon/stock` devuelve datos reales sin cambiar su forma; el comandero muestra "Quedan N" (la decisión 2 de 004 se completa). La clase `InventarioModule` de `pedidos/inventario` pasa a llamarse `PuertoInventarioModule` (el nombre lo toma el módulo nuevo); ninguna prueba la importa. Ningún archivo de prueba protegida de 004 cambia: siguen usando `InventarioDePrueba`.
- **006 (caja):** la venta de mostrador puede responder 422 `STOCK_INSUFICIENTE` (ya previsto: "puerto `INVENTARIO`"); el worker gana el barrido del cierre.
- **002 (acceso):** `GET /sesion` no cambia; la matriz no cambia.

## Notas para otras secciones

- **Reportes (RF-81):** el kardex tiene todo lo que pide "Stock, kardex y mermas": movimientos con tipo, origen, día operativo, motivo, autor y (desde 7b) costo; las mermas son los `MERMA` (manuales, de anulaciones y de cierres, distinguibles por su origen); el valorizado sale del promedio. Leer por `InventarioConsultaService`, no por las tablas.
- **Pedidos web y delivery:** al confirmar un pedido se envía con el mismo servicio de 004 y descuenta igual; si responde `STOCK_INSUFICIENTE`, el pedido no se confirma.
- **Recetas (después del MVP):** un tipo `RECETA` se agregaría a `TIPOS_CONTROL_STOCK` y `partesDeStock` daría los insumos; el kardex por producto y sucursal sirve igual para un insumo.

## Riesgos aceptados propuestos

- **El puerto por defecto en las pruebas es el nulo** (criterio 9): una prueba de 001 a 006 que no pasa `inventario` nunca ejercita el real. Se mitiga con las pruebas protegidas de esta sección sobre las mismas rutas (envío, mostrador, anulaciones) con `'real'` y con una prueba de que fuera de `test` el puerto por defecto es el real.
- **Las anulaciones no tienen índice único propio en el kardex:** el id de una anulación de orden es el de la orden y el de una anulación de ítem lo genera el cliente, así que un índice sobre ese id podría chocar entre los dos y bloquear la anulación de una orden. La unicidad la garantiza pedidos (004: el puerto se llama una vez por anulación, nunca en una réplica, protegido por sus pruebas). El ataque de esta sección debe intentarlo.
- **Un conteo pisa las ventas hechas entre que se contó y se confirmó** (caso límite): se acepta para el MVP con el aviso en la pantalla.

## Preguntas abiertas

Cada una con mi recomendación; los criterios ya están escritos con ella. Las 9 a 14 son de 7b y se pueden responder antes de empezarla.

1. **¿Dividimos la sección en 7a (stock en la operación) y 7b (compras y costo promedio)?** **Recomiendo sí** ("Entregas"): 7a tiene toda la ruta crítica y se puede usar sola (unidades con ajustes, kardex sin costo); 7b agrega el dinero del inventario sin tocar el descuento. La diferencia con la propuesta del orquestador es que los ajustes, las mermas, el kardex por cantidades y el cierre de porciones van en 7a.
2. **¿Qué pasa con una sucursal cuyo plan no incluye el módulo `INVENTARIO`?** **Recomiendo** que no se lleve stock: no se descuenta, no se bloquea en cero, no hay agotado automático ni "Quedan N", y las rutas de inventario (también la carga de porciones) responden 403 `MODULO_NO_INCLUIDO`; los agotados manuales siguen funcionando. Alternativa: el inventario funciona siempre y el módulo solo habilita compras y kardex (pero entonces RF-38 y el bloqueo en cero rigen para todos los planes).
3. **¿La carga de porciones suma o fija el total?** **Recomiendo que sume** (cada tanda que sale de cocina se agrega), y que un error de carga lo corrija el Supervisor con un ajuste por conteo. Alternativa: Cocina escribe "hay N" y el sistema registra la diferencia; es más simple de entender, pero le da a Cocina un ajuste sin supervisor (la matriz deja los ajustes al Supervisor).
4. **¿Qué destino tienen por defecto las porciones que sobran?** **Recomiendo `MERMA`** (son porciones "del día"), con la opción por producto de pasarlas al día siguiente (por ejemplo, un guiso que se guarda). Alternativa: `DIA_SIGUIENTE` por defecto.
5. **¿Los productos por unidades también se marcan agotados solos?** RF-70 habla solo de porciones. **Recomiendo no:** el comandero muestra "Sin stock" y, si la sucursal bloquea, el envío se rechaza; la carta web los sigue mostrando hasta que alguien los marque agotados. Alternativa: marcarlos agotados solos cuando la sucursal bloquea (y reactivarlos con el ingreso).
6. **¿Cuándo es "el cierre del día" de las porciones?** **Recomiendo la hora de corte del día operativo de la sucursal** (la misma de los agotados "hasta fin del día" y de los trabajos de impresión), sin depender de que se cierre la caja: una sucursal puede tener varias cajas y la Z no es por sucursal. Alternativa: al cerrar la última caja del día con la Z.
7. **¿El ajuste por conteo y la merma piden clave?** La matriz da "Ajustes de stock y mermas" solo al Supervisor y al Administrador, sin "clave". **Recomiendo** que así sea: el Mozo, el Cajero y Cocina no pueden, ni con clave. Alternativa: dejar que Cocina registre mermas de porciones con la clave del Supervisor (cambia la matriz del diseño).
8. **¿El comandero muestra la cantidad también de los productos por unidades?** HU-11 dice "cada producto con control de stock" y el diseño "cuántas unidades quedan". **Recomiendo sí**, para los dos tipos (criterio 50), y que con unidades sin bloqueo el aviso no detenga.
9. **(7b) ¿El proveedor necesita RUC?** **Recomiendo** RUC opcional (se compra también en el mercado), validado con su dígito verificador y único en la empresa cuando se pone; el proveedor es una tabla propia de la empresa (el diseño lo lista como entidad), reutilizable entre sucursales. Alternativa: proveedor como texto libre en cada ingreso.
10. **(7b) ¿El documento del ingreso es obligatorio?** **Recomiendo** tipo obligatorio (factura, boleta, guía de remisión, nota de venta o "sin documento") y número obligatorio salvo "sin documento", con aviso de documento repetido por proveedor. Alternativa: documento siempre obligatorio.
11. **(7b, contador) ¿El costo se registra con IGV o sin IGV?** **Recomiendo** el costo pagado por la línea, tal como lo dice el documento (IGV incluido), un solo número por línea: el kardex del MVP es de gestión, no contable, y muchas compras son sin factura. A confirmar con el contador; si pide el costo sin IGV para el régimen general, se agrega el desglose en el ingreso sin cambiar el kardex.
12. **(7b) ¿Cómo se corrige un ingreso mal registrado?** **Recomiendo** que el Supervisor o el Administrador lo anulen con motivo (sale la misma cantidad al costo de ese ingreso y el promedio se recalcula) y se registre de nuevo; sin edición. Sin anulación, un costo mal escrito deformaría el promedio para siempre (un ajuste no corrige costos). Alternativa: sin anulación en el MVP.
13. **(7b) ¿Unidad de medida explícita?** **Recomiendo no en el MVP:** el stock va siempre en la unidad en que se vende el producto (una gaseosa, una porción); una compra por cajas se registra en unidades ("24", no "2 cajas"). Las unidades de medida llegan con las recetas. Por lo mismo, los ingresos son solo de productos por unidades: las porciones se cargan.
14. **(7b) ¿Quién ve el kardex y las alertas, y quién fija el mínimo?** **Recomiendo** el Supervisor (su sucursal) y el Administrador (`AJUSTAR_STOCK`) para el stock, el kardex, los mínimos y las alertas; el Cajero solo registra ingresos y ve la lista de ingresos de la sucursal, no el kardex. Alternativa: el kardex como reporte, con el alcance de reportes (Supervisor su sucursal, Administrador todas sin cambiar de sucursal).

## Decisiones del especificador

1. **Puerto real y pruebas antiguas.** El puerto real es el de producción, pero en `NODE_ENV=test` el valor por defecto sigue siendo `InventarioNulo` (`crearAplicacion({ inventario: 'real' })` lo activa). Las suites protegidas de 004 a 006 usan la carta de ejemplo con productos por porciones sin cargar: con el puerto real por defecto fallarían todas por `STOCK_INSUFICIENTE`, y no se pueden tocar. Es el mismo patrón que `tiempoReal` (deshabilitado por defecto en `test`).
2. **El puerto de 004 no cambia de firma.** Sus pruebas protegidas afirman la entrada exacta de `alEnviar` y de `alAnular`. Por eso el rechazo no trae `campos` por línea (el puerto recibe las partes sumadas) sino `faltantes` por producto, y la PWA ubica las líneas con la carta que ya tiene.
3. **El aviso de las unidades lo da la PWA, no la respuesta del envío.** `envioRespuesta` (004) no cambia y una réplica devuelve lo mismo.
4. **`GET /salon/stock` no cambia de forma** (sus pruebas protegidas usan `toEqual`); lo que el comandero necesita además va en `GET /inventario/reglas`.
5. **Un saldo por producto y sucursal**, sea cual sea su tipo, con el día del saldo para las porciones; el tipo de la parte manda en ventas y devoluciones (criterio 27). No se lee la carta para decidir el tipo de una venta: es el de la línea preparada en la misma transacción.
6. **Cierre perezoso más barrido.** No hay tareas por sucursal a la hora exacta: toda lectura muestra el saldo vigente, toda escritura registra antes el cierre pendiente, y el barrido del worker cada 5 minutos lo registra para que el agotado y la merma aparezcan aunque nadie toque el producto. La fecha del movimiento es siempre la de la hora de corte, así el resultado no depende de quién lo registra.
7. **La anulación con merma deja dos movimientos** (`DEVOLUCION` y `MERMA`), para que las mermas por anulación cuenten en los reportes de mermas sin buscar en pedidos.
8. **Agotado del sistema con `hasta: 'REACTIVAR'`**, y reactivación automática solo de los del sistema: con `FIN_DEL_DIA`, una porción que pasa al día siguiente en 0 aparecería vendible al día siguiente sin stock.
9. **Motivo de ajustes y mermas como texto** (`motivoSchema`) con atajos en la PWA, igual que las anulaciones de 004; sin catálogo de motivos.
10. **Ajuste por la cantidad contada** (absoluta), no por la diferencia: es lo que la persona tiene en la mano después de contar (HU-33 "tras un conteo").
11. **Cantidades enteras** en la unidad de venta (las ventas son enteras); costos unitarios y promedios con 6 decimales y totales con 2, en `NUMERIC`, calculados con `decimal.js`.
12. **Costo promedio móvil** con la regla de saldo no positivo (el ingreso fija el promedio con su propio costo): evita promedios negativos o infinitos cuando se vendió sin stock.
13. **Tablas:** `stock_sucursal` (Stock por sucursal), `movimiento_kardex` (Movimiento de kardex), `operacion_stock` (Carga de porciones, más ajustes y mermas), `inventario_sucursal` (reglas), `proveedor`, `ingreso_mercaderia` e `ingreso_mercaderia_linea` (Ingreso de mercadería con su detalle, que el diseño no nombra).
14. **Todas las rutas de inventario bajo `/inventario`** (también proveedores), para que la clasificación de rutas de 003 a 006 no cambie.

## Cambios propuestos a los documentos compartidos

- Requerimientos: en HU-20, "en cero, el plato se marca agotado; vuelve a ofrecerse cuando se cargan porciones". En RF-69, aclarar que sin el módulo `INVENTARIO` no se bloquea (pregunta 2). En RF-73, "al empezar el día operativo siguiente (hora de corte)" (pregunta 6).
- Diseño: en el modelo de datos, fila Inventario, agregar "Detalle del ingreso" y "Reglas de inventario de la sucursal"; en "Inventario", "las anulaciones con merma quedan en el kardex como devolución y merma".
