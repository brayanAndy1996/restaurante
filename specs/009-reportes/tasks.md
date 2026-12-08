# 009 · Tareas

Cada tarea indica su rol y los criterios de `spec.md` que cubre. Ruta crítica confirmada por el orquestador (2026-12-06): P1 a P4, repartidas entre 9a y 9b.

**Orden de ejecución.** Primero **9a · Ventas y control** completa (fases A, B, C y D, y su commit de cierre); después **9b · Stock, comprobantes y Excel** (fases A, B, C y D). Cada grupo de la fase C termina con un commit propio (lo hace el documentador) y la suite en verde, salvo las pruebas protegidas de 009 que se ponen en verde en un grupo posterior (cada tarea del tester dice cuáles pueden seguir en rojo). Las pruebas protegidas de 001 a 008 nunca quedan en rojo en un commit; en particular las del X y la Z de 006, que pasan por `resumenDeTurnos`.

**Qué lleva pruebas protegidas.** Lo propuesto como ruta crítica en `spec.md`: P1 aislamiento (42 a 45, 72), P2 alcance por rol (1 a 8, 63, 65, 73), P3 cuadre de montos (11 a 20, 22, 26, 27, 29, 31, 32, 66, 67, 69) y P4 fidelidad del control (33 a 41, 71). Las escribe test-writer en la fase B de cada entrega, antes de implementar, y nadie más las toca. Lo demás lleva las pruebas que decida quien implementa.

**Nombres.** `T` son tareas de implementación, revisión y cierre; `P1` a `P4`, las pruebas protegidas (con sufijo `a` o `b` según la entrega); `R1`, la confirmación en rojo del tester.

**Actualización (2026-12-08, 9c):** se suma la entrega 9c (criterios 78 a 92), después del cierre de 9b, con las tareas T39 a T51, la confirmación en rojo R3 y las pruebas protegidas P1c, P3c y P4c. Lleva pruebas protegidas: P3 (78 a 82), P4 (83, y que los rechazos 429 y 503 no auditen) y P1 (86 a 91). Los criterios 84, 85 y 92 llevan las pruebas que decida quien implementa.

---

## Entrega 9a · Ventas y control · 9a cerrada (2026-12-07)

### Fase A · Armado mínimo y firmas públicas (backend)

Deja lo necesario para que las pruebas protegidas compilen y corran. No implementa reglas, alcance ni consultas.

- [x] T1 · backend · Línea de base: medir el presupuesto de la PWA (`pnpm build --force` y `pnpm --filter @restaurante/app presupuesto`) y anotar el margen en `plan.md` ("PWA"). (criterio 52)
- [x] T2 · backend · `packages/contratos/src/reportes.ts` con los esquemas de 9a de "Contrato" (entradas estrictas, `rangoReporteEntrada` con el máximo de 93 días, respuestas con montos como texto de 2 decimales; `tipo` con `TIPOS_EVENTO_CONTROL` de dominio). Pruebas unitarias de los esquemas. (criterios 6, 11, 21, 25, 30, 33)
- [x] T3 · backend · `packages/dominio/src/reportes/`: `rango.ts` y `instantes.ts` implementados (son de soporte); `TIPOS_EVENTO_CONTROL` y la correspondencia de acciones implementadas; firmas de las funciones de `cuadre.ts` y `control.ts` que lanzan `Error('No implementado')`; la entrada `@restaurante/dominio/reportes`. (criterios 6, 37, firmas)
- [x] T4 · backend · Firmas que lanzan `Error('No implementado')`, en las rutas de archivo de `plan.md`: `ReportesModule` registrado en `AppModule` con los controladores y rutas de 9a **sin** `@RequiereModulo` ni `@AlcanceDeReportes` (se agregan en la fase C); el decorador `@AlcanceDeReportes` y su interceptor (sin efecto todavía); `ComprobantesConsultaService`, `CobrosConsultaService`, `PedidosConsultaService.datosDeOrdenes` y `productosDeItems`, `CartaConsultaService.productosParaReporte`, `AuditoriaService.eventosDeControl`, `totalesDeControl` y `usuariosDeControl`, `EquiposConsultaService.nombres`. Sin migraciones.

### Fase B · Pruebas primero (ruta crítica de 9a)

Las escribe test-writer a partir de `spec.md` y de los contratos públicos, sin mirar la implementación. Todos los archivos nuevos llevan al inicio `// spec: 009-reportes (pruebas protegidas)` y viven en `apps/api/test/reportes-critica/` (salvo las de `packages/dominio`, en `packages/dominio/test/reportes/`). Usan la app real, `RelojManual` (para el día operativo y las horas de corte), empresas por `POST /plataforma/empresas`, usuarios por `POST /usuarios`, la carta de ejemplo de 004 y las cuentas de 006 creadas **por las rutas de la API**: los cobros, anulaciones, descuentos, cortesías y notas de crédito se hacen con las rutas de 004 y 006 (nunca por SQL). Toda escritura por SQL (solo para fabricar volumen en propiedades, si hace falta) fija antes un actor. Los nombres de archivo son sugeridos.

- [x] P1a · test-writer · Aislamiento, en `aislamiento-reportes.spec.ts`: con las ventas y la anulación de B, ningún reporte de A trae datos de B y viceversa (42); `sucursalId` de B 404, `usuarioId` de B 200 vacío, cursor de B en A 400, UUID repetidos entre empresas (43); 100 peticiones a los cinco reportes alternando A y B con pool de 2 (44); la carpeta `apps/api/src/modulos/reportes/` sin SQL ni conexión (45). (criterios 42 a 45)
- [x] P2a · test-writer · Alcance, en `alcance-reportes.spec.ts`: rutas `GET` bajo `/reportes` con su guarda, sin públicas y ninguna nueva bajo los prefijos cerrados (1); Mozo, Cocina/Barra y Cajero 403 con contraseña y con PIN, el X del Cajero sin cambios, el rol de la sucursal activa (2); 401, 409, 403 de módulo y el orden de rechazos (3); Supervisor con `sucursalId` 400 y nunca S2 (4); Administrador consolidado, una sucursal, `sucursalesSinModulo`, 404 con el mismo cuerpo, 403 de módulo (5); rango por defecto, inválido, invertido, de 94 días y futuro (6); suspendida (7); solo lectura: sin filas nuevas de auditoría, idempotencia ni turnos, `no-store`, y un cobro simultáneo que no espera (8). Antes de escribir, buscar si alguna prueba protegida de 001 a 008 exige que toda ruta tenga `@Permiso`, `@SoloAdministrador` o `@Publica`; si la hay, avisar al orquestador. (criterios 1 a 8)
- [x] P3a · test-writer · Cuadre de montos:
  - `packages/dominio/test/reportes/cuadre.spec.ts`: `combinarVentas` y `sumarMontosPorClave` con ejemplos y propiedades (suma asociativa, nunca coma flotante, 2 decimales).
  - `apps/api/test/reportes-critica/ventas-resumen.spec.ts`: forma (11); qué cuenta: reemisión, nota de crédito, factura de cambio, simulados y estados (12); el ejemplo de T1 igual al X (13); Σ `porMedio` + `redondeos` = total y Σ `porTipo`, con propiedad de cobros al azar (14); desgloses con ceros y el ejemplo de tipo de orden y canal (15); notas de crédito, devuelto y ventas netas (16); consolidado igual a la suma de sucursales, con el ejemplo y con propiedad (17); día operativo guardado y cambio de hora de corte (18); 20 cobros simultáneos con 20 resúmenes (19); turno abierto y cierre (20).
  - `ventas-turnos.spec.ts`: cada turno igual a `GET /turnos/:id/reporte` (abierto y cerrado, con diferencias) (22).
  - `ventas-productos-mozos.spec.ts`: el ejemplo de dos cuentas C (26); partes iguales en `sinDesglose` (27); cuadre con propiedad en `TOTAL`, `ITEMS` e `IGUALES` con descuentos y cortesías (29); el ejemplo de mozos con "Sin mozo" y mesas unidas (31); cuadre de mozos (32).
  (criterios 11 a 20, 22, 26, 27, 29, 31, 32)
- [x] P4a · test-writer · Control:
  - `packages/dominio/test/reportes/control.spec.ts`: acción → tipo, `montoDeDetalle`, `cantidadDeDetalle` y `descripcionDeDetalle` para cada acción, y `null` con un `detalle` incompleto (36).
  - `apps/api/test/reportes-critica/control.spec.ts`: forma (33); secuencia al azar de acciones con y sin clave, réplicas y rechazos: el conjunto de ids de todas las páginas igual al de las filas de auditoría (34); solicitante, autorizador, `conClave`, soporte y equipo, con el ejemplo de Ana y Carlos (35); montos, descripciones, destino y `totales` de todo el filtro (36); el borde de las 02:00 con la hora de corte (37); filtros de usuario como solicitante o autorizador, tipo, `usuarios` (38); usuario de B, inexistente o sin eventos con el mismo cuerpo (39); paginado sin repetir ni perder con eventos nuevos en medio, cursor alterado (40); el rol o el nombre cambiados después no cambian el evento (41).
  (criterios 33 a 41)
- [x] R1 · tester · Confirmar que P1a a P4a fallan por la razón esperada ("No implementado", rutas sin guarda que responden 200 o 500 en lugar de 403) y no por importación, sintaxis, configuración o tiempo de espera; y que las pruebas de 001 a 008 siguen en verde. La fase B se commitea entera.

### Fase C · Implementación por grupo

Las tareas de backend y frontend no modifican, borran ni debilitan las pruebas de la fase B. El frontend usa la skill `impeccable` y sigue `DESIGN.md` y `PRODUCT.md` (tipo "Operate").

#### C1 · Reglas puras, índices, alcance (matriz, fila Reportes)

- [x] T5 · backend · Implementar `cuadre.ts` y `control.ts` hasta que pasen las pruebas de dominio de P3a y P4a. (criterio 36)
- [x] T6 · backend · Migración 1 de `plan.md` (índices), con el ciclo subir, revertir y subir y las pruebas de catálogo de 001 y 002 en verde.
- [x] T7 · backend · `@AlcanceDeReportes` con su interceptor y `ResolutorDeAlcanceDeReportes` en seguridad; `alcance.ts` de reportes; guardas en todas las rutas de 9a; cursor firmado. (criterios 1 a 8)
- [x] T8 · tester · Suite, lint y tipos; P2a y las pruebas de dominio en verde; las demás de P1a, P3a y P4a pueden seguir en rojo.

#### C2 · Ventas (HU-35, RF-79)

- [x] T9 · backend · `ComprobantesConsultaService` (`ventasAgrupadas`, `notasDelRango`, `resumenDeTurnos`, `lineasPorItem`) y `resumenDeTurno` delegando en `resumenDeTurnos([id])` sin cambiar su resultado (las protegidas de 006 en verde); `CobrosConsultaService` (`pagosPorGrupo`, `turnosDelRango`, `devueltoDeNotas`); `PedidosConsultaService.datosDeOrdenes` y `productosDeItems`; `CartaConsultaService.productosParaReporte`. (criterios 12, 13, 16, 22, 26)
- [x] T10 · backend · `ventas.controller.ts`, `ventas.service.ts`, `turnos.service.ts`, `productos.service.ts` y `mozos.service.ts` con el flujo de `plan.md`. (criterios 9 a 32)
- [x] T11 · backend · T-medición: los tres escenarios de "Mediciones" de `plan.md` que tocan 9a, anotados en `plan.md`; si no se cumplen, avisar al orquestador antes de cambiar el rango máximo. (criterio 10)
- [x] T12 · tester · Suite, lint y tipos; P3a en verde; P1a y P4a pueden seguir en rojo.

#### C3 · Control (HU-36, RF-80)

- [x] T13 · backend · `AuditoriaService.eventosDeControl`, `totalesDeControl` y `usuariosDeControl`; `EquiposConsultaService.nombres`; `control.controller.ts` y `control.service.ts`. (criterios 33 a 41)
- [x] T14 · tester · Suite, lint y tipos; P1a a P4a en verde.

#### C4 · PWA (HU-35, HU-36)

- [x] T15 · frontend · Navegación (`veLosReportes`, los accesos movidos a Cocina y Ajustes; si la prueba de `destinosDeNavegacion` es protegida, avisar al orquestador antes de cambiarla) y la página de Reportes con sus filtros. (criterios 46, 47)
- [x] T16 · frontend · Ventas: Resumen, Turnos, Productos y Mozos. (criterios 48, 49, 51)
- [x] T17 · frontend · Control. (criterios 50, 51)
- [x] T18 · frontend · E2E del criterio 53 con Playwright; presupuesto. (criterios 52, 53)
- [x] T19 · tester · Suite completa, lint, tipos, presupuesto de la PWA y E2E.

### Fase D · Ataque, revisión y cierre

- [x] T20 · adversarial · Recibe `spec.md`, `plan.md` y el código de 9a (no las notas de quien implementó). Buscar al menos: datos de B por cualquier parámetro, cursor o combinación de filtros; un Supervisor que vea otra sucursal (por `sucursalId`, cursor, cambio de sucursal activa entre páginas o rol de otra sucursal); un Cajero, Mozo o Cocina que llegue a un reporte; un resumen que no cuadre con el X, entre sus desgloses o con el consolidado (cobros en curso, partes, redondeos, reemisiones, notas de crédito, simulados, cambios de hora de corte); productos o mozos que no sumen el total; un evento de control omitido, repetido entre páginas o con el autorizador cambiado; un cursor manipulado que salte filtros; un reporte que escriba o bloquee un cobro. Cada falla se convierte en una prueba nueva (test-writer) y se vuelve a la fase C.
- [x] T21 · orquestador · `git diff` desde el commit de la fase B: ningún commit de implementación tocó los archivos de P1a a P4a (ni las protegidas de 001 a 008).
**Notas del orquestador (2026-12-07).** T19: la PWA (vitest, presupuesto) y el E2E completo los corrió `frontend` en T18 (109 de 109) y el resto `tester` en T12/T14; `tester` los repite en T23. T20: dos rondas; la ronda 1 dio F1 a F3 (decisiones en `plan.md`, pruebas en `apps/api/test/reportes-critica/ronda1-*` y `packages/dominio/test/reportes/ronda1-*`, corrección en `6647c33`); la ronda 2 no encontró fallas. T21: desde la fase B (`9dfdff8`) solo cuatro commits tocaron pruebas protegidas, todos de test-writer: `926aadf`, `e05db9f`, `70a6661` y `5958a96`.

- [x] T22 · revisor · Comparar el cambio con `spec.md` (criterios 1 a 53) y con `CLAUDE.md`: el módulo de reportes sin SQL, montos sin coma flotante, nada de Redis, índices sin escribir datos.
- [x] T23 · tester · Suite completa de la API en grupos (ver `CLAUDE.md`), dominio, contratos, PWA, lint, tipos, presupuesto y E2E.
- [x] T24 · documentador · Commit de cierre de 9a y documentación del repositorio (README del módulo `reportes`, estado en `spec.md` y `plan.md`).

**Cierre de 9a (T23, 2026-12-07).** Suite completa de la API en tres grupos: 7590/7590 (392 archivos) sobre `4a25bf2`. Reverificación sobre `c855db1`, en verde (pruebas): `reportes-critica` 182, `reportes` 23, `seguridad` 223, `caja-critica` 367 y dominio 1623; PWA 1786, contratos 537, UI 113 y web 295; E2E 109/109 (84 de celular y 25 de tableta). Presupuesto de la PWA: 164.2 kB gzip de 170 kB.

---

## Entrega 9b · Stock, comprobantes y Excel · 9b cerrada (2026-12-07)

### Fase A · Firmas (backend)

- [x] T25 · backend · `exceljs` en `apps/api`; esquemas de 9b en `packages/contratos/src/reportes.ts` y `EXPORTACION_DEMASIADO_GRANDE` en `errores.ts`; firmas que lanzan `Error('No implementado')`: controladores de 9b sin guardas, `InventarioConsultaService.stockDeSucursal`, `kardexDeSucursal` y `mermas`, `ComprobantesConsultaService.estadoDelMes`, `contarParaExportar` y `filasDeExportacion`, `SuscripcionService.consumoDeSucursales`, `ExportacionService`. (criterios 54, 57, 60, 65)

### Fase B · Pruebas primero (ruta crítica de 9b)

Mismas reglas que la fase B de 9a; archivos en `apps/api/test/reportes-critica/`.

- [x] P1b · test-writer · `aislamiento-exportacion.spec.ts`: ninguna fila, nombre ni RUC de B en el archivo de A, con 20 exportaciones de A y B a la vez; `sucursalId` de B 404 sin archivo. (criterio 72)
- [x] P2b · test-writer · `alcance-reportes-9b.spec.ts`: el estado del mes para Supervisor, Administrador y Cajero, sucursal de B (63); la exportación solo para el Administrador, los demás roles 403, encabezados (65); con sucursales suspendidas (73). (criterios 63, 65, 73)
- [x] P3b · test-writer · `exportacion-montos.spec.ts`: una fila por comprobante no simulado del mes por fecha de emisión, en orden, con las columnas exactas (66); montos leídos de vuelta iguales a los guardados con montos al azar, notas en negativo, fechas como fecha (67); "Resumen" igual a la suma de las filas (69). (criterios 66, 67, 69)
- [x] P4b · test-writer · `exportacion-auditoria.spec.ts`: una fila `exportar_comprobantes` exacta por exportación con 200, ninguna con rechazos ni con el 422. (criterio 71)
- [x] R2 · tester · Confirmar que P1b a P4b fallan por la razón esperada y que todo lo demás sigue en verde. La fase B se commitea entera.

### Fase C · Implementación por grupo

#### C5 · Stock, kardex y mermas (RF-81)

- [x] T26 · backend · `stockDeSucursal`, `kardexDeSucursal` (los actuales delegan sin cambiar su resultado; las protegidas de 007 en verde) y `mermas` con el cierre pendiente; `inventario.controller.ts` de reportes con el filtro de `INVENTARIO`. Pruebas del desarrollador de 54 a 59. (criterios 54 a 59)
- [x] T27 · tester · Suite, lint y tipos; P1b a P4b pueden seguir en rojo.

#### C6 · Estado de comprobantes, cuota y Excel (RF-82, RF-83, HU-37)

- [x] T28 · backend · Migración 2 (índice por fecha de emisión); `estadoDelMes`; `consumoDeSucursales`; `comprobantes.controller.ts` y `comprobantes.service.ts`. Pruebas del desarrollador de 60 a 62 y 64. (criterios 60 a 64)
- [x] T29 · backend · `ExportacionService` con `exceljs` según "Excel" de `plan.md` (conteo previo y 422, páginas de 2 000, resumen con `decimal.js`, auditoría, encabezados); medición del Excel de 20 000 comprobantes anotada en `plan.md`. (criterios 65 a 73)
- [x] T30 · tester · Suite, lint y tipos; P1b a P4b en verde.

#### C7 · PWA (RF-81, RF-82, RF-83)

- [x] T31 · frontend · Reportes › Inventario y Reportes › Comprobantes con el enlace al panel; "Exportar a Excel" para el Administrador. (criterios 74 a 76)
- [x] T32 · frontend · Presupuesto (sin librería de Excel en la PWA). (criterio 77)
- [x] T33 · tester · Suite completa, lint, tipos, presupuesto y E2E.

### Fase D · Ataque, revisión y cierre

- [x] T34 · adversarial · Recibe `spec.md`, `plan.md` y el código de 9b. Buscar al menos: filas de B o de sucursales fuera del alcance en el Excel; un Supervisor o Cajero que exporte; montos del Excel distintos de los guardados (redondeos de coma flotante, signos, notas, reemisiones); simulados que se cuelen; un archivo que se genere sin auditoría o con dos filas; un mes que tome comprobantes de otro por la zona horaria; agotar memoria o la conexión con meses grandes. Cada falla se convierte en una prueba nueva y se vuelve a la fase C.
- [x] T35 · orquestador · `git diff` desde el commit de la fase B de 9b: ningún commit de implementación tocó P1b a P4b ni las protegidas anteriores.
- [x] T36 · revisor · Comparar con `spec.md` (criterios 54 a 77) y `CLAUDE.md`.
- [x] T37 · tester · Suite completa en grupos, lint, tipos, presupuesto y E2E.

**Notas del orquestador (2026-12-07).** T33: el E2E de Reportes › Inventario y Comprobantes quedó en 117 de 117 (`b485411`). Para llegar ahí, el E2E encontró una falla ajena a 9b en Inventario (la búsqueda del ingreso de un documento repetido desde el día anterior no encontraba los ingresos de madrugada), corregida en `75216f2`. T34: dos rondas de ataque. La ronda 1 dio F1 (paginación de la exportación con clave repetida entre tipos), F2 (caracteres que XML prohíbe en el Excel) y O3 (`HEAD` a la exportación auditaba): pruebas `ronda1b-*` en `47f1a69` y corrección en `bfb970c`, que también corrige O6 (`Content-Disposition` en CORS); O7 (la PWA reintentaba la descarga) se corrigió en `165b80e`. La ronda 2 no encontró fallas. T35: los tres commits que tocan `apps/api/test/reportes-critica/` después de la fase B (`b7504d4`) solo agregan pruebas o corrigen el armado: `47f1a69` y `9e43921` agregan pruebas nuevas en rojo, y `173a4a3`, que su mensaje atribuye a test-writer, corrige el armado de S4 en `exportacion-montos.spec.ts` y `exportacion-auditoria.spec.ts` (15 líneas añadidas, ninguna borrada, sin cambiar aserciones). En la propia fase B, `b7504d4` ya había ampliado el criterio 1 de `alcance-reportes.spec.ts` a las diez rutas de 9a y 9b. T36: sin bloqueantes. El hallazgo 1 (criterio 68, reemisión de una nota) tiene prueba en `9e43921` y corrección en `2ec292a`; `sucursalesSinModulo` en `GET /reportes/comprobantes` (`2ec292a`), con su aviso en la PWA (`85c1bca`, que trae también «Sin plan asignado» y claves únicas en la lista de mermas). T37: corrida final sobre `85c1bca` (cifras en `plan.md`, «Medición de cierre de 9b»); `dd6c647` solo reformatea dos pruebas de la PWA.

- [x] T38 · documentador · Commit de cierre de 9b y documentación; el orquestador lleva "Cambios propuestos a los documentos compartidos" a los documentos (paso 8).

**Cierre de 9b (T37, 2026-12-07).** Suite completa de la API en tres grupos: 7704/7704 (406 archivos) sobre `85c1bca`. Dominio 1629, contratos 552, UI 113, PWA 1851 y web 294 de 295 (la falla es la prueba conocida del reloj, `apps/web/test/pedido-web.spec.tsx`, ajena a 009). E2E 117/117. Presupuesto de la PWA: 164.3 kB gzip de 170 kB.

---

## Entrega 9c · Cierre de pendientes · 9c cerrada (2026-12-08)

Decisiones del usuario del 2026-12-08 sobre los pendientes (a), (b) y (d). Diseño en `plan.md`, «Entrega 9c». El pendiente (b) (notas en negativo en el Excel) no lleva tareas: se cerró en `spec.md` sin código. Ruta crítica (`spec.md`, «Clasificación de ruta crítica»): P3 (78 a 82), P4 (83 y los rechazos sin auditoría de 86 y 90) y P1 (86 a 91).

### Fase A · Firmas (backend)

- [x] T39 · backend · Lo mínimo para que las pruebas de la fase B compilen y corran, sin implementar reglas:
  - `CODIGOS_ERROR` con `EXPORTACION_OCUPADA` y `EXPORTACION_DEMORADA` (`packages/contratos/src/errores.ts`), y `pnpm build:compartidos`;
  - `EXPORTACIONES_SIMULTANEAS` y `EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS` en `entornoSchema`, con sus valores por defecto (2 y 30 000) y sus rangos;
  - en `packages/dominio/src/reportes/control.ts`, `TIPO_NOTA_CAMBIO_A_FACTURA` y la firma de `esCambioAFactura`, que lanza `Error('No implementado')` (exportada por `@restaurante/dominio/reportes`; `montoDeDetalle` y `descripcionDeDetalle` todavía no la llaman);
  - `ContextoEmpresa.limitarDuracionDeSentencias(ms)`, que lanza `Error('No implementado')`; `CupoDeExportaciones` con `entrar()`, que lanza `Error('No implementado')`, registrado en `ReportesModule` y **sin** llamarlo desde `ExportacionService`.
  
  Ninguna exportación ni reporte cambia de comportamiento en esta fase: la suite sigue en verde. (criterios 86, 90, 91, firmas)

### Fase B · Pruebas primero (ruta crítica de 9c)

Mismas reglas que las fases B de 9a y 9b: test-writer escribe a partir de `spec.md` (criterios 78 a 92 y las notas «Actualización (9c)») y de los contratos públicos, sin mirar la implementación de 9c. Los archivos nuevos llevan `// spec: 009-reportes (pruebas protegidas)` y viven en `apps/api/test/reportes-critica/` (salvo el de dominio, en `packages/dominio/test/reportes/`). Datos por las rutas de la API (cobros, notas de crédito con `CAMBIO_A_FACTURA`, rechazos del PSE de prueba, reemisiones); por SQL solo el `LOCK TABLE` de las pruebas del cupo y del tope (con la conexión de administración, soltado siempre en un `finally`). Los nombres de archivo son sugeridos.

- [x] P3c · test-writer · `9c-cambio-a-factura-ventas.spec.ts`:
  - qué nota es del cambio: la que emitió el cambio y su reemisión sí; las notas sobre la factura del cambio y las de otra boleta, no (78);
  - el ejemplo del criterio 79: la respuesta del resumen de S1 igual antes y después del cambio (salvo `generadoEn`), con la devolución de 1 Lomo (`notasCredito { 1, "28.00", "28.00" }`, `ventasNetas "282.14"`), el consolidado (`ventasNetas "351.34"`, igual a la suma de sucursales) y el cambio emitido el día D+1 sobre una boleta del día D (79);
  - `ventas`, `porTipo` (sin `FACTURA`), `porDia`, `porTipoOrden`, `porCanal`, productos y mozos iguales; la devolución sobre la factura del cambio sí cuenta (`notasCredito { 2, "56.00", "56.00" }`, `ventasNetas "254.14"`) (80);
  - nota del cambio rechazada sin reemisión, rechazada y reemitida, factura del cambio rechazada y reemitida, cambio sobre la reemisión de una boleta rechazada: `ventas` y `notasCredito` iguales a los de antes del cambio en cada paso (81);
  - el X de T1 (`ventas`, `notasCredito`, `esperado`) y su fila de `GET /reportes/ventas/turnos` iguales antes y después del cambio, y la fila igual al X (82);
  - propiedad: con ventas al azar en S1 y S3, algunas cambiadas a factura y algunas con devoluciones (sobre boletas y sobre facturas de cambio), `notasCredito.total` = Σ de las notas que no son del cambio (calculado en la prueba a partir de lo que respondieron las rutas de 006) y `ventasNetas` = `ventas.total` − ese total (78 a 80).
  (criterios 78 a 82)
- [x] P4c · test-writer ·
  - `packages/dominio/test/reportes/9c-cambio-a-factura.spec.ts`: `esCambioAFactura` (sí con `tipoNota: 'CAMBIO_A_FACTURA'`; no con `ANULACION`, `DEVOLUCION`, otra acción o un `detalle` que no es objeto); `montoDeDetalle` `null` para un cambio aunque traiga `total`; `descripcionDeDetalle` con los tres formatos del criterio 83; las notas `ANULACION` y `DEVOLUCION` como antes.
  - `apps/api/test/reportes-critica/9c-cambio-a-factura-control.spec.ts`: el ejemplo del criterio 83 (evento único `NOTA_CREDITO` con `monto: null`, la descripción exacta, solicitante, autorizador y `conClave` con y sin clave del Supervisor); `totales[NOTA_CREDITO]` con la cantidad +1 y el monto sin cambio, y `monto` = Σ `monto` de los eventos del filtro con cambios, anulaciones y devoluciones mezclados; el filtro `tipo=NOTA_CREDITO` lo incluye; reemitir la nota del cambio no agrega eventos.
  (criterio 83)
- [x] P1c · test-writer ·
  - `9c-exportacion-cupo.spec.ts`: con `comprobante` bloqueada y dos exportaciones de A detenidas, una tercera de A y una de B responden 429 `EXPORTACION_OCUPADA` en menos de 1 s, con `Retry-After: 5`, `reintentarEnSegundos: 5`, sin archivo, sin datos de ninguna empresa y sin fila de auditoría; al soltar, las dos primeras responden 200 con exactamente dos filas `exportar_comprobantes` nuevas (86); el orden de rechazos con el cupo lleno: sin sesión 401, Supervisor 403, `mes=2026-13` 400, `sucursalId` de B 404, `HEAD` 405, ninguno 429 ni ocupa lugar; 50 rechazos 429 seguidos no impiden la siguiente exportación (87); diez exportaciones en serie 200; dos a la vez 200 después de un 422 y después de un 503; corte del cliente con la exportación detenida y, a lo más 5 s después de soltar el bloqueo, dos a la vez 200 (88); con `DB_POOL_MAX=3`, dos exportaciones de A detenidas y `GET /reportes/control` de B y de A 200 en menos de 2 s (89); con sucursales suspendidas, el cupo funciona igual (73 actualizado).
  - `9c-exportacion-tiempo.spec.ts` (app propia con `EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS=300`): con `comprobante` bloqueada 2 s, 503 `EXPORTACION_DEMORADA` antes de soltar el bloqueo, con el mensaje exacto, sin detalles de PostgreSQL, sin archivo y sin fila de auditoría; sin bloqueo, 200; con el pool más chico con el que arranque la API, después de un 200 y de un 503, `GET /reportes/ventas/resumen` con `comprobante` bloqueada 1 s responde 200 (el límite no se queda en la conexión) (90).
  - `9c-guarda-duracion.spec.ts`: `limitarDuracionDeSentencias` sin contexto (`ContextoEmpresaAusenteError`), con 99, 300 001, 1,5, `NaN` o texto (`RangeError`, sin consultar), dos veces en la misma transacción (`ContextoEmpresaConflictoError`); con 500 ms, `SELECT current_setting('statement_timeout')` dentro del mismo contexto da `500ms` y `SELECT pg_sleep(1)` se cancela con `57014`, y en un contexto nuevo (con la misma conexión, pool de una) vuelve al valor por defecto y `pg_sleep(1)` termina (hoy la guarda no prohíbe `current_setting` ni `pg_sleep`; si T42 los prohibiera, usar el `LOCK TABLE` de las otras pruebas para tener una sentencia que espere); el texto exacto `SQL_LIMITAR_DURACION` mandado por el código de un contexto (sin registro), con `is_local` `false`, con `search_path`, `app.empresa_id` o `role`, con bind fuera de rango, no numérico o con dos elementos, y `SET LOCAL statement_timeout = 100` reciben `ConsultaProhibidaError` sin llegar a la base; `empresa_actual()` igual antes y después de fijar el tope (91). Si `pg_sleep` también lo rechaza la guarda, usar el `LOCK TABLE` de las otras pruebas para tener una sentencia que espere.
  (criterios 86 a 91)
- [x] T40 · test-writer · **Pruebas protegidas existentes que fijan el comportamiento viejo** y que el propio test-writer actualiza en esta fase (nadie más las toca), sin debilitar lo demás que comprueban:
  - `apps/api/test/reportes-critica/ventas-resumen.spec.ts`, caso «criterio 12: un cambio a factura crea una nota y una factura de cambio que no son ventas»: hoy exige `r.notasCredito.cantidad` = `durante.notasCredito.cantidad + 1`; pasa a exigir `r.notasCredito` igual a `durante.notasCredito` y `r.ventasNetas` igual a `durante.ventasNetas` (A, criterio 79).
  - `apps/api/test/reportes-critica/aislamiento-exportacion.spec.ts`, caso «20 exportaciones de A y B a la vez, con un pool de 2 conexiones: cada archivo trae solo lo de su empresa y las mismas filas que pedido de a uno»: en la ráfaga, cada respuesta es 200 o 429 `EXPORTACION_OCUPADA` (al menos dos 200), y el cuerpo de cada 429 no trae marcas ni ids de ninguna empresa; cada 429 se repite (en serie) hasta su 200, y los 20 archivos se comprueban como hoy (B, criterio 72).
  - `apps/api/test/reportes-critica/exportacion-auditoria.spec.ts`, caso «seis exportaciones a la vez dejan exactamente seis filas, cada una con las filas de su archivo»: las que reciben 429 no dejan fila; se repiten hasta tener seis 200, y siguen siendo exactamente seis filas nuevas, una por archivo (B, criterio 71).
  - `apps/api/test/reportes-critica/alcance-reportes-9b.spec.ts`, caso «la exportación (consolidada y de una sucursal suspendida) y el estado del mes responden igual que antes de suspender»: los dos `Promise.all(consultas.map(archivo))` lanzan tres exportaciones a la vez y exigen 200 en todas; pasan a pedirse en serie (B, criterio 73).
  - Sin cambio, pero en el límite: `alcance-reportes-9b.spec.ts`, «con sucursalId el nombre del archivo lleva la sucursal y el mes», lanza dos a la vez; entra con el valor por defecto (2).
  - Revisadas y sin cambio: `control.spec.ts` (sus notas son `ANULACION`), `packages/dominio/test/reportes/control.spec.ts` (usa `tipoNota: 'DEVOLUCION'`), `ventas-turnos.spec.ts`, `exportacion-montos.spec.ts` (el Excel no cambia) y `facturacion-critica/reporte-con-6b.spec.ts` de 006 (el X no cambia). Antes de cerrar la fase, buscar en las protegidas de 001 y 002 alguna que enumere los textos exactos que admite la guarda o los nombres que exporta `fijar-contexto.ts`, y alguna regla de ESLint que prohíba `set_config` en `src/nucleo/`; si la hay, avisar al orquestador antes de seguir.
  (criterios 71 a 73 y 79)
- [x] R3 · tester · Confirmar que P1c, P3c y P4c fallan por la razón esperada («No implementado», la nota del cambio contada en `notasCredito`, el monto del cambio sumado en Control, 200 donde se espera 429 o 503) y no por importación, sintaxis, configuración o tiempo de espera; que los tres casos de exportación de T40 ya pasan (aceptan 200 o 429) y que el de `ventas-resumen` falla, por contar la nota del cambio, hasta T41; y que todo lo demás sigue en verde. Correr la suite de la API en grupos y nunca en paralelo con otra corrida (ver `CLAUDE.md`). La fase B se commitea entera.

### Fase C · Implementación

Las tareas de backend y frontend no modifican, borran ni debilitan las pruebas de la fase B ni las de T40.

#### C8 · Cambio a factura (P3 y P4)

- [x] T41 · backend · `esCambioAFactura`, `montoDeDetalle` y `descripcionDeDetalle` en dominio; `notasDelRango` con la condición de `plan.md` (sin tocar `notasQueCuentan` ni `resumenDeTurnos`); `totalesDeControl` sin el monto del cambio, con la constante de dominio; `pnpm build:compartidos`. Medición del resumen consolidado con notas de cambio, anotada en `plan.md`. (criterios 78 a 84)

#### C9 · Cupo y tope de la exportación (P1)

- [x] T42 · backend · Núcleo: `SQL_LIMITAR_DURACION`, el registro pendiente, la rama de la guarda y `ContextoEmpresa.limitarDuracionDeSentencias`; `SQLSTATE.SENTENCIA_CANCELADA`. Las protegidas de la guarda de 001 y 002 en verde sin tocarlas. (criterio 91)
- [x] T43 · backend · `CupoDeExportaciones` y `ExportacionService` con el flujo de `plan.md` (cupo, tope, 503, `finally`); los errores `exportacionOcupada` y `exportacionDemorada`; nada de `conexion`, `SELECT` ni `sequelize` en `reportes/` (criterio 45). Documentar las dos variables en el `.env` de ejemplo si existe. (criterios 86 a 90)
- [x] T44 · tester · Suite en grupos, lint y tipos; P1c, P3c, P4c y T40 en verde.

#### C10 · PWA (no crítica)

- [x] T45 · frontend · Mensajes del 429 y del 503 en `BotonExportar` (vía `mensajeDeExportacion`), `EXPORTACION_DEMORADA` sin reintento en `api.ts`, la línea de ayuda del resumen; pruebas de la lógica de los mensajes; presupuesto. Usa la skill `impeccable` (tipo «Operate»). (criterios 85 y 92)
- [x] T46 · tester · Suite completa (API en grupos, dominio, contratos, PWA), lint, tipos, presupuesto y E2E (antes del E2E, `pnpm db:preparar` si la suite de la API cambió las contraseñas de los roles; ver `CLAUDE.md`).

### Fase D · Ataque, revisión y cierre

- [x] T47 · adversarial · Recibe `spec.md`, `plan.md` y el código de 9c (no las notas de quien implementó). Buscar al menos: una nota que devolvió dinero y quedó fuera de `notasCredito`, o una nota del cambio que se cuela (reemisiones, rechazos, cambio sobre una reemisión, devoluciones sobre la factura del cambio, cambios de otro día o de otra sucursal, el consolidado); el X, la Z o la lista de turnos que cambian; `totales` de Control distintos de la suma de sus eventos; un cupo que no se libera (errores, 422, 503, cortes del cliente, `HEAD`, peticiones inválidas, réplicas rápidas) o que deja pasar más de dos; un 429 que cuenta filas, audita o revela datos de otra empresa; un 503 que deja auditoría o que da 500; un `statement_timeout` que se queda en la conexión del pool y corta otra ruta u otra empresa; cualquier forma de usar la rama nueva de la guarda desde el código de un módulo o de cambiar con ella otro parámetro de la sesión. No correr a la vez que una corrida del tester. Cada falla se convierte en una prueba nueva (test-writer) y se vuelve a la fase C.
- [x] T48 · orquestador · `git diff` desde el commit de la fase B de 9c: ningún commit de implementación tocó P1c, P3c, P4c, los cuatro archivos de T40 ni las protegidas anteriores (001 a 008 y 9a, 9b).
- [x] T49 · revisor · Comparar con `spec.md` (criterios 78 a 92 y las notas «Actualización (9c)») y con `CLAUDE.md`: reportes sin SQL, montos sin coma flotante, nada de Redis, el límite local a la transacción, la guarda igual de estricta para los módulos.
- [x] T50 · tester · Suite completa en grupos, lint, tipos, presupuesto y E2E.
**Notas del orquestador (2026-12-08).** T44 y T46 se hicieron junto con T50 (la corrida final sobre `c7a426c`). R3 la confirmó test-writer al escribir las pruebas de la fase B (la tarea figura a nombre de tester). T47 tuvo dos rondas de ataque. La ronda 1 dio F1 (el tope de tiempo se podía fijar otra vez desde otra instancia de `ContextoEmpresa`): prueba en `902fcf6`, corrección en `5a910c9`. La ronda 2 dio una falla crítica y preexistente del núcleo de 001: las guardas de la API y de plataforma revisaban un texto, y Sequelize volvía a leer el objeto al enviarlo, así que a PostgreSQL podía llegar otro texto. No es explotable desde fuera (exige código de un módulo que llame a `sequelize.query` con un objeto manipulado). Prueba en `3f2526b` (`apps/api/test/guarda-texto-enviado.spec.ts`) y corrección en `c7a426c` (`instantanea-consulta.ts`). Queda una tarea aparte, sin probar: un parámetro con método `replace` podría inyectar SQL tras la revisión de la guarda. T49: el revisor no encontró bloqueantes; los menores se corrigieron en `c7a426c`, y queda sin prueba de PWA la fila de Control «Sin monto» (hueco de cobertura aceptado). T50: la corrida final dio 7807 de 7809 pruebas de la API en 414 archivos. Una de las dos que fallaron, `reportes-critica/exportacion-auditoria.spec.ts`, se interfería con `reportes/medicion-ventas.spec.ts`, que copiaba boletas sin filtrar por empresa: se corrigió en `935455c` y se verificó con `inventario-critica`, `reportes-critica` y `reportes` juntos (89 archivos, 872 de 872). La otra, `inventario-critica/ronda9-pool-cierre-aparte.spec.ts`, es intermitente por carga (depende de que el pool aparte consiga conexión en 2 s y el candado en 1 s): pasa sola 5 de 5 y con toda su carpeta, y no se modificó.

- [x] T51 · documentador · Commit de cierre de 9c y documentación (README del módulo `reportes`, las dos variables de entorno, el estado en `spec.md` y `plan.md`); el orquestador lleva «Cambios propuestos a los documentos compartidos», subtítulo «9c», a los documentos (paso 8).

**Cierre de 9c (T50, 2026-12-08).** Corrida final sobre `c7a426c`, con la corrección de `935455c`. API: 7807 de 7809 pruebas en 414 archivos en la corrida completa; las dos restantes pasan solas (ver arriba). Vitest: dominio 1646, contratos 552, UI 113, web 295 y PWA 1859. E2E de `apps/app`: 117 de 117. Presupuesto de la PWA: 164.3 kB gzip de 170 kB. Lint y tipos limpios en los seis paquetes; `format:check` solo falla en los 32 archivos preexistentes, ajenos a 009.
