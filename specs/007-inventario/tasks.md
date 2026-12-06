# 007 · Tareas

Cada tarea indica su rol y los criterios de `spec.md` que cubre. Ruta crítica confirmada por el orquestador (7a); 7a cerrada, 7b sin empezar.

**Orden de ejecución.** Primero **7a · Stock en la operación** completa (fases A, B, C y D, y su commit de cierre); después **7b · Compras y costo promedio** (fases A, B, C y D). Cada grupo de la fase C termina con un commit propio (lo hace el documentador) y la suite en verde, salvo las pruebas protegidas de 007 que se ponen en verde en un grupo posterior (cada tarea del tester dice cuáles pueden seguir en rojo). Las pruebas protegidas de 001 a 006 nunca quedan en rojo en un commit.

**Qué lleva pruebas protegidas.** Lo clasificado como ruta crítica en `spec.md`: en 7a, P1 reglas puras (4 a 8), P2 descuento y devolución (9 a 29), P3 aislamiento (58 a 62) y P4 permisos y auditoría (45, 48, 54 a 57; propuesta); en 7b, P5 aislamiento (96 a 98) y P6 permisos y auditoría (93 a 95; propuesta). Las escribe test-writer en la fase B, antes de implementar, y nadie más las toca. Lo demás lleva las pruebas que decida quien implementa.

**Nombres.** `T` son tareas de implementación, revisión y cierre; `P1` a `P6`, las pruebas protegidas; `R1` y `R2`, las confirmaciones en rojo del tester.

---

## Entrega 7a · Stock en la operación

### Fase A · Armado mínimo y firmas públicas (backend)

Deja lo necesario para que las pruebas protegidas compilen y corran. No implementa reglas, permisos ni tablas.

- [x] T1 · backend · Línea de base: medir el presupuesto de la PWA (`pnpm --filter @restaurante/app build && pnpm --filter @restaurante/app presupuesto`) y anotar el margen en `plan.md` ("PWA"). (criterios 50, 52)
- [x] T2 · backend · `packages/contratos`: `src/inventario.ts` con los esquemas de 7a de "Contrato" (entradas estrictas, límites de líneas y cantidades, `motivoSchema`); `destinoSobrantes` en `src/carta.ts`; `STOCK_INSUFICIENTE`, `CANTIDAD_FUERA_DE_RANGO` y `faltantes` en `src/errores.ts`. Pruebas unitarias de los esquemas. (criterios 1 a 3, 30, 31, 39, 40, 46, 47, 53; validación de datos)
- [x] T3 · backend · `packages/dominio/src/inventario/`: `catalogos.ts` implementado; firmas de `cierrePendiente`, `saldoVigente`, `instanteDeCierre`, `evaluarSalida`, `evaluarEntrada` y `diferenciaDeConteo` que lanzan `Error('No implementado')`; la entrada `@restaurante/dominio/inventario`. (criterios 4 a 8, firmas)
- [x] T4 · backend · Firmas que lanzan `Error('No implementado')`, en las rutas de archivo de `plan.md`: `InventarioModule` registrado en `AppModule` con todos los controladores y rutas de la tabla de endpoints de 7a **sin** `@Permiso` ni `@RequiereModulo` (se agregan en la fase C); `InventarioService` (los tres métodos del puerto), `CierrePorciones.barrer`, `CartaDisponibilidadService.agotarPorStock` y `reactivarPorStock`, `CartaConsultaService.controlDeStock` y `productosConControl`; `PuertoInventarioModule.registrar(puerto | 'real')` con la resolución del criterio 9 (`'real'` apunta al `InventarioService` sin implementar); `crearWorker(...).cierrePorciones`. Sin migraciones.

### Fase B · Pruebas primero (ruta crítica: P1 a P4)

Las escribe test-writer a partir de `spec.md` y de los contratos públicos, sin mirar la implementación. Todos los archivos nuevos llevan al inicio `// spec: 007-inventario (pruebas protegidas)` y viven en `apps/api/test/inventario-critica/` (salvo las de `packages/dominio`, en `packages/dominio/test/inventario/`). Usan la app real con `crearAplicacion({ inventario: 'real' })`, `RelojManual`, `PublicadorEnMemoria` (o el tiempo real habilitado donde se prueban salas), la carta de ejemplo de 004 creada por las rutas de 003, empresas por `POST /plataforma/empresas` y usuarios por `POST /usuarios`. El stock inicial se fija **por las rutas públicas** (carga de Cocina y ajuste del Supervisor), nunca por SQL. Toda escritura por SQL (solo para las pruebas de RLS) fija antes un actor. Los nombres son sugeridos.

- [x] P1 · test-writer · Reglas puras, en `packages/dominio/test/inventario/`:
  - `porciones.spec.ts`: cada ejemplo de los criterios 4 y 5; bordes de la hora de corte (1 ms antes y en el instante); varios días sin movimientos; reloj hacia atrás.
  - `salidas.spec.ts`: E1 y E2 con el stock inicial, cada ejemplo del criterio 6 (bloqueo de porciones, unidades con y sin bloqueo, saldo negativo, varios faltantes en orden, se agota), `CANTIDAD_FUERA_DE_RANGO`, `evaluarEntrada` y `diferenciaDeConteo` del 7; propiedad: para partes y saldos al azar, si `ok`, cada `saldoDespues` es `saldoAntes − cantidad` y ninguna porción queda negativa; si no, cada faltante es una porción o una unidad con bloqueo que no alcanza.
  - `entradas.spec.ts`: los `RangeError` del criterio 8.
  (criterios 4 a 8)
- [x] P2 · test-writer · Descuento y devolución:
  - `puerto-real.spec.ts`: el puerto por defecto fuera de `test` es el real y en `test` el nulo (9); sin `INVENTARIO` en el plan no se descuenta, no se bloquea ni se agota, y el cambio de plan rige desde la siguiente petición (10).
  - `venta.spec.ts`: E1 y E2 con sus movimientos exactos (tipo, cantidad, saldo, número, origen, autor, día) (11); envío sin partes con control; bloqueo de porciones con el cuerpo exacto de `faltantes` y todo o nada (sin envío, ítems, comandas, trabajos, movimientos, agotados ni eventos) (12); nunca cargado (12); unidades que avisan y quedan negativas (13); unidades que bloquean, también con saldo negativo y junto a una porción (14); agotado automático con auditoría, evento y el siguiente envío rechazado por la carta, sin pisar un agotado manual (15); unidades que no se agotan (16); reactivación automática solo de `SIN_STOCK` (17); mostrador con faltante sin orden, comprobante, número de llamado ni serie consumida (18); fuera de rango (29).
  - `venta-idempotencia.spec.ts`: misma IK, mismo `id` con otra IK y otra sesión, diez concurrentes con el mismo `id`: un movimiento por producto (19).
  - `venta-concurrencia.spec.ts`: las últimas cinco porciones con diez envíos (20), también con unidades con bloqueo; cincuenta pares cruzados sin 500 ni 409 persistente (21); envío y carga a la vez (23). Después de cada escenario, el invariante del criterio 22 con una consulta de solo lectura al kardex.
  - `anulacion.spec.ts`: "vuelve" con sus devoluciones y la reactivación (24); "merma" con el par y el saldo sin cambio (25); anulación de la orden y falla del inventario que revierte y devuelve la autorización (26); el tipo de la parte después de cambiar el tipo del producto (27); el día anterior con el cierre registrado antes de la devolución (28).
  - Antes de escribir, buscar en `apps/api/test/salon-critica/`, `caja-critica/`, `llamados-critica/` y `carta-critica/` pruebas protegidas que afirmen la forma exacta de `productoRespuesta`, de `errorRespuesta` o la lista de rutas; si alguna cambia con esta sección, avisar al orquestador en lugar de tocarla.
  (criterios 9 a 29)
- [x] P3 · test-writer · Aislamiento, en `rls-inventario.spec.ts`, `referencias-inventario.spec.ts` y `aislamiento-inventario.spec.ts`: lectura, actualización, borrado e inserción entre empresas en cada tabla del criterio 59 con actor de A y el mensaje de la política; cada referencia cruzada del 60; ids de B en rutas y cuerpos, ids de cliente repetidos entre empresas y productos con el mismo nombre (61); 100 envíos concurrentes alternando A y B con pool de 2, eventos solo en su empresa, y el barrido con dos empresas (62). (criterios 58 a 62)
- [x] P4 · test-writer · Permisos y auditoría (si el orquestador confirma P4 como crítica), en `permisos-inventario.spec.ts`: clasificación de las rutas recorriendo las registradas en Nest, sin rutas nuevas bajo `/ordenes`, `/salon`, `/cocina` ni `/carta` (54); rechazos por rol con contraseña y con PIN sin cambios, auditoría ni eventos, rol de la sucursal activa, sin sucursal y sin módulo (55); filas `ajustar_stock`, `registrar_merma` y `configurar_inventario_sucursal` exactas y ninguna en réplicas ni rechazos (45, 56); autor de cada movimiento, incluida la anulación con clave y la sesión de soporte (57); `UPDATE` y `DELETE` de `movimiento_kardex` y `operacion_stock` rechazados por privilegio (48). (criterios 45, 48, 54 a 57)
- [x] R1 · tester · Confirmar que P1 a P4 fallan por la razón esperada ("No implementado", tablas inexistentes, rutas sin `@Permiso` que no responden 403) y no por importación, sintaxis, configuración o tiempo de espera; y que las pruebas de 001 a 006 siguen en verde (con el puerto nulo por defecto en `test`). La fase B se commitea entera.

### Fase C · Implementación por grupo

Las tareas de backend y frontend no modifican, borran ni debilitan las pruebas de la fase B. El frontend usa la skill `impeccable` y sigue `DESIGN.md` y `PRODUCT.md`.

#### C1 · Reglas puras, modelo y configuración (RF-67, RF-73)

- [x] T5 · backend · Implementar `packages/dominio/src/inventario/` (porciones y salidas) hasta que P1 pase. (criterios 4 a 8)
- [x] T6 · backend · Migraciones 1 y 2 de `plan.md` (`destino_sobrantes`; `inventario_sucursal`, `stock_sucursal`, `movimiento_kardex`, `operacion_stock` con RLS, trazabilidad, llaves compuestas, `CHECK`, índices únicos parciales y privilegios). Comprobar que las pruebas de catálogo de 001 y 002 las recorren. (criterios 48, 58 a 60)
- [x] T7 · backend · Carta: `destinoSobrantes` en alta, edición, respuesta y auditoría; `controlDeStock`, `productosConControl`, `agotarPorStock` y `reactivarPorStock` con sus pruebas de integración (no pisa un agotado manual; solo quita `SIN_STOCK`). (criterios 3, 15, 17)
- [x] T8 · backend · Reglas de la sucursal (`/sucursales/:sucursalId/inventario`, `/inventario/reglas`) con permisos, auditoría y 404 de B. (criterios 1, 2)
- [x] T9 · tester · Suite, lint y tipos; P1 en verde; P2 a P4 pueden seguir en rojo.

#### C2 · El puerto real (RF-68 a RF-70; HU-11)

- [x] T10 · backend · `MovimientosDeStock` (toma ordenada, cierre pendiente, evaluar, insertar, agotar y reactivar, eventos acumulados) y `InventarioService` (`alEnviar`, `alAnular`, `disponibles`), con el módulo del plan, la resolución del puerto del criterio 9 y `EventosInventario`. Medir el tiempo del envío de 50 líneas con el puerto real contra la cota de 004 y anotarlo en `plan.md`. (criterios 9 a 29, 49, 53)
- [x] T11 · tester · Suite, lint y tipos; P2 en verde; P3 y P4 pueden seguir en rojo.

#### C3 · Porciones, cierre, ajustes, mermas y consultas (HU-20, HU-33, RF-38, RF-72 a RF-74)

- [x] T12 · backend · Cargas (`/inventario/porciones`, `/inventario/cargas`) con réplicas por `id` y huella. (criterios 30 a 34)
- [x] T13 · backend · `CierrePorciones.barrer()` con el contexto de cada empresa y `SKIP LOCKED`, programado cada 5 minutos en el worker; pruebas del desarrollador del cierre perezoso, del barrido y del cierre revertido con su operación. (criterios 35 a 38, 62)
- [x] T14 · backend · Ajustes y mermas con su auditoría; stock y kardex con el cierre pendiente a la vista y paginación. (criterios 39 a 47)
- [x] T15 · backend · `@Permiso` y `@RequiereModulo` en todas las rutas de 7a según la tabla de endpoints; trazabilidad del autor. (criterios 54 a 57)
- [x] T16 · tester · Suite, lint y tipos; P1 a P4 en verde.

#### C4 · PWA (HU-11, HU-20, HU-33)

- [x] T17 · frontend · Comandero: "Quedan N" y "Sin stock" con `GET /salon/stock` y `GET /inventario/reglas`, consumo del borrador con `partesDeStock`, aviso de unidades y bloqueo, manejo de `STOCK_INSUFICIENTE`, `inventario.stock` y el refresco de 30 segundos. (criterios 50, 51)
- [x] T18 · frontend · Cocina › Disponibilidad › Porciones del día; Inventario (stock, Contar, Merma, kardex); Ajustes › Inventario; "Al cierre del día…" en el formulario de producto; destino "Inventario" en la navegación. (criterio 52)
- [x] T19 · frontend · E2E del criterio 99 con Playwright. (criterio 99)
- [x] T20 · tester · Suite completa, lint, tipos, presupuesto de la PWA y E2E.

### Fase D · Ataque, revisión y cierre

- [x] T21 · adversarial · Recibe `spec.md`, `plan.md` y el código de 7a (no las notas de quien implementó). Buscar al menos: doble descuento (réplicas, mostrador, cobro y envío a la vez, ids de anulación que coinciden con ids de orden), saldo negativo de porciones, abrazos mortales con la edición de producto, el menú del día y el mostrador, un agotado manual pisado, un cierre registrado dos veces o con otra fecha, stock o eventos de otra empresa, rutas sin clasificar. Cada falla se convierte en una prueba nueva (test-writer) y se vuelve a la fase C.
- [x] T22 · orquestador · `git diff` desde el commit de la fase B: ningún commit de implementación tocó los archivos de P1 a P4.
- [x] T23 · revisor · Comparar el cambio con `spec.md` y `CLAUDE.md` (módulo dueño de sus tablas, sin consultas a tablas ajenas, `decimal.js`, efectos después de confirmar, idempotencia).
- [x] T24 · tester · Suite completa, lint y tipos.
- [x] T25 · documentador · Commit de cierre de 7a y README (inventario: puerto real, porciones, cierre, ajustes, kardex).

### Solo ruta crítica (7a)

- [x] Pruebas escritas por test-writer y confirmadas en rojo (P1 a P4, R1)
- [x] Pruebas en verde tras la implementación (T9, T11, T16)
- [x] Ataque adversarial sin fallas abiertas (T21)

**Totales de 7a.** 63 criterios (1 a 62 y 99) y 30 tareas (T1 a T25, P1 a P4 y R1).

---

## Entrega 7b · Compras y costo promedio

### Fase A · Firmas (backend)

- [ ] T26 · backend · `packages/contratos/src/inventario.ts` con los esquemas de 7b; `packages/dominio/src/inventario/costos.ts` y `alertas.ts` con sus firmas; controladores y servicios de proveedores, ingresos, mínimos y alertas que lanzan `Error('No implementado')`, sin `@Permiso` ni `@RequiereModulo`. Sin migraciones. (criterios 63 a 92, firmas)

### Fase B · Pruebas primero (ruta crítica: P5 y P6)

- [ ] P5 · test-writer · Aislamiento de 7b, en `rls-compras.spec.ts` y `aislamiento-compras.spec.ts`: cada tabla del criterio 96, las referencias del 97 y los ids, nombres, RUC y documentos repetidos entre empresas del 98; el promedio de A sin cambios por un ingreso de B. (criterios 96 a 98)
- [ ] P6 · test-writer · Permisos y auditoría de 7b (si el orquestador la confirma), en `permisos-compras.spec.ts`: clasificación y rechazos por rol (93); filas de auditoría exactas (94); trazabilidad de ingresos, anulaciones y sus movimientos (95). (criterios 93 a 95)
- [ ] R2 · tester · Confirmar que P5 y P6 fallan por la razón esperada y que todo lo de 7a sigue en verde.

### Fase C · Implementación

- [ ] T27 · backend · `costos.ts` y `alertas.ts` con pruebas unitarias de cada ejemplo de los criterios 66 a 70 y 87 (no protegidas). (criterios 66 a 70, 87)
- [ ] T28 · backend · Migración 3 (`proveedor`, `ingreso_mercaderia`, `ingreso_mercaderia_linea`). (criterios 96, 97)
- [ ] T29 · backend · Proveedores con unicidad de nombre y RUC y su auditoría. (criterios 63 a 65)
- [ ] T30 · backend · Ingresos: registro con documento, líneas, costo y promedio, réplicas, documento repetido, consultas; costos en todos los movimientos desde 7b; anulación de un ingreso. Pruebas de integración del desarrollador con el ejemplo de la Gaseosa del criterio 80 y la concurrencia del 76. (criterios 71 a 83)
- [ ] T31 · backend · Kardex y stock con costos y valorizado; mínimos, alertas, `bajo_minimo_desde` y `inventario.alerta`; permisos y módulo de las rutas de 7b. (criterios 84 a 89, 93 a 95)
- [ ] T32 · frontend · Mercadería (Caja e Inventario), proveedores, lista de ingresos con anulación, columnas de costo, mínimos, alertas en el inicio de Supervisor y Administrador; E2E del criterio 100. (criterios 90 a 92, 100)
- [ ] T33 · tester · Suite completa, lint, tipos, presupuesto y E2E; P5 y P6 en verde.

### Fase D · Ataque, revisión y cierre

- [ ] T34 · adversarial · Con `spec.md`, `plan.md` y el código de 7b: documentos repetidos, anulación doble, promedios negativos o infinitos, ingreso de porciones o de otra empresa, alertas en otra sucursal o empresa. Cada falla, una prueba nueva y vuelta a la fase C.
- [ ] T35 · orquestador · `git diff`: ningún commit de implementación tocó P5 ni P6 (ni P1 a P4).
- [ ] T36 · revisor · Comparar con `spec.md` y `CLAUDE.md`.
- [ ] T37 · documentador · Commit de cierre de 7b y README; el orquestador propone los "Cambios propuestos a los documentos compartidos" de `spec.md`.

### Solo ruta crítica (7b)

- [ ] Pruebas escritas por test-writer y confirmadas en rojo (P5, P6, R2)
- [ ] Pruebas en verde tras la implementación (T33)
- [ ] Ataque adversarial sin fallas abiertas (T34)

**Falla del ataque adversarial de 7b (2026-12-06, fuera de inventario)**

- `jsonCanonico` (`apps/api/src/nucleo/idempotencia/huella.ts`) recorría el cuerpo sin límite antes de `PipeZod`. Un cuerpo JSON muy anidado con `Idempotency-Key` desbordaba la pila y daba 500 `ERROR_INTERNO`. Solo lo provocaba un usuario autenticado con permiso, y no dejaba datos.
  - Prueba protegida: `apps/api/test/nucleo-critica/idempotencia-cuerpo-anidado.spec.ts`. Prueba del desarrollador: `apps/api/test/nucleo/huella-json-canonico.spec.ts`.
  - Arreglo (`3579445` prueba, `57042f0` arreglo, `4eab9ae` refactor): la huella de idempotencia admite hasta 64 niveles de objetos o arreglos; más de 64 responde 400 `DATOS_INVALIDOS` antes de reservar la clave. Las huellas dentro del límite no cambian. El segundo ataque sobre el arreglo no encontró fallas.
  - Decisiones y observaciones: `specs/007-inventario/plan.md`, "Decisiones tras el ataque adversarial de 7b".

**Totales de 7b.** 37 criterios (63 a 98 y 100) y 15 tareas (T26 a T37, P5, P6 y R2).
