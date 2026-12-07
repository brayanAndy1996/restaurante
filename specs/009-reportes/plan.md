# 009 · Plan técnico

Entregas 9a (ventas y control) y 9b (stock, comprobantes y Excel). Los números entre paréntesis son criterios de `spec.md`; "pregunta N" remite a "Preguntas abiertas" y "decisión N" a "Decisiones del especificador". Se ejecuta 9a completa y después 9b. **Estado (2026-12-07):** 9a cerrada: implementada, atacada en dos rondas (la segunda sin fallas) y verificada en T23. 9b cerrada: implementada, atacada en dos rondas (la segunda sin fallas), revisada en T36 y verificada en T37. Los nombres de esta sección son los del código de 9a.

## Módulos afectados

### Entrega 9a

- `packages/dominio`:
  - `src/reportes/rango.ts`: `MAXIMO_DIAS_REPORTE = 93`, `validarRango(desde, hasta)` (fechas válidas, orden, máximo), `diasDelRango(desde, hasta)` (para `porDia` con ceros, criterio 15), `periodosRapidos(hoy)` (Hoy, Ayer, Esta semana de lunes a hoy, Este mes, Mes anterior; criterio 47).
  - `src/reportes/instantes.ts`: `intervaloDeDiasOperativos(desde, hasta, horaCorte)` → `[inicioDeDiaOperativo(desde), inicioDeDiaOperativo(hasta + 1))` (criterio 37).
  - `src/reportes/cuadre.ts`: `sumarMontosPorClave`, `combinarVentas` (suma campo a campo de dos resúmenes con `decimal.js`, para el consolidado y los desgloses; criterios 14, 15, 17).
  - `src/reportes/control.ts`: `TIPOS_EVENTO_CONTROL`, `tipoDeAccion` y `accionDeTipo` (la correspondencia acción de auditoría → tipo), `CAMPO_DE_MONTO_POR_ACCION`, y `montoDeDetalle(accion, detalle)`, `cantidadDeDetalle`, `descripcionDeDetalle` (criterio 36), puras y tolerantes a filas viejas (`null` si falta el campo).
  - Entrada `@restaurante/dominio/reportes`: exporta `rango`, `instantes`, `control` y `cuadre`. La PWA no importa `cuadre`, que es el único módulo de la entrada que usa `decimal.js`.
  - Pruebas unitarias en `test/reportes/` (las de `cuadre.ts` y `control.ts` son protegidas: P3 y P4).
- `packages/contratos`:
  - `src/reportes.ts` (nuevo): esquemas zod con sufijo `Schema`: `rangoReporteEntradaSchema` (estricto; `desde`, `hasta`, `sucursalId?`; refina con `validarRango`), `turnosReporteEntradaSchema`, `productosReporteEntradaSchema`, `controlReporteEntradaSchema` (`tipo` como arreglo), `reporteVentasSchema`, `reporteTurnosSchema`, `turnoDeReporteSchema`, `reporteProductosSchema`, `reporteMozosSchema`, `reporteControlSchema`, `eventoDeControlSchema`; además `LIMITE_PAGINA_REPORTE` (50) y `montoDeReporteSchema` (texto con 2 decimales).
- `apps/api`:
  - `src/modulos/reportes/` (nuevo, sin tablas): ver "Estructura".
  - `src/modulos/seguridad/`: `decoradores.ts` gana `@AlcanceDeReportes(minimo)`; `alcance-reportes.interceptor.ts` (nuevo); `alcance-de-reportes.ts` (nuevo: `ResolutorDeAlcanceDeReportes`, a partir del patrón de `facturacion/alcance-del-panel.ts`; usa `sesiones.sucursalesElegibles`, los módulos de cada sucursal (`modulosDeSucursales`) y las horas de corte (`horasDeCorte`)); `equipos-consulta.service.ts` (nuevo: `nombres(ids)`), exportado.
  - `src/modulos/facturacion/`: `comprobantes-consulta.service.ts` (nuevo; ver "Servicios de consulta"); `ComprobantesService.resumenDeTurno` delega en `resumenDeTurnos([id])` (decisión 6).
  - `src/modulos/caja/`: `cobros-consulta.service.ts` (nuevo).
  - `src/modulos/pedidos/`: `PedidosConsultaService.datosDeOrdenes`, `productosDeItems`.
  - `src/modulos/carta/`: `CartaConsultaService.productosParaReporte`.
  - `src/modulos/auditoria/`: `AuditoriaService.eventosDeControl`, `totalesDeControl`, `usuariosDeControl`.
  - `src/modulos/plataforma/`: `SucursalesConsultaService.horasDeCorte(ids)` (por lote, para el consolidado) y `horaCorte(id)` (para el día operativo actual de la sucursal activa).
  - `src/migraciones/`: ver "Migraciones".
  - Pruebas protegidas en `test/reportes-critica/`; no protegidas en `test/reportes/`.
- `apps/app`:
  - `src/modulos/reportes/` (nuevo, bajo demanda): `ReportesPagina` (segmentos Ventas y Control; dentro de Ventas, Resumen, Turnos, Productos y Mozos), `FiltrosDeReporte`, `VentasResumen`, `VentasTurnos`, `VentasProductos`, `VentasMozos`, `ControlReporte` (la sección de Control), `piezas.tsx` (bloques, libros, barras con CSS y avisos), `reportes.css` y `reportes.ts` (las consultas a la API con `api.get`; las pantallas las piden con TanStack Query y no guardan nada).
  - `src/modulos/caja/TurnoReportePagina.tsx`: la ruta `/caja/turnos/:id`, el reporte X o Z de un turno (criterio 49).
  - `src/modulos/acceso/navegacion.ts`: `veLosReportes(sesion)` (`alcanceReportes(rol)` en `SUCURSAL` o `EMPRESA` y el módulo `REPORTES`), destino `reportes`, "Disponibilidad" del Supervisor a Cocina y "Carta" del Administrador a Ajustes (pregunta 12).
  - `src/modulos/cocina/` y `src/modulos/administracion/`: los accesos movidos.
  - E2E en `apps/app/e2e/reportes.spec.ts` (53).

### Entrega 9b

- `packages/contratos/src/reportes.ts`: `reporteStock`, `reporteMermas`, `mermasReporteEntrada`, `reporteComprobantes`, `exportacionEntrada`; `src/errores.ts` con `EXPORTACION_DEMASIADO_GRANDE`.
- `packages/dominio/src/reportes/exportacion.ts` (nuevo, puro): el signo de las notas de crédito en el Excel y el resumen por tipo y por estado, con `decimal.js` (criterios 66, 67 y 69); pruebas en `packages/dominio/test/reportes/exportacion.spec.ts`.
- `apps/api`:
  - `package.json`: dependencia `exceljs`.
  - `src/modulos/reportes/`: `inventario.controller.ts`, `comprobantes.controller.ts`, `excel/` (ver "Excel").
  - `src/modulos/inventario/`: `InventarioConsultaService.stockDeSucursal(sucursalId, consulta)`, `kardexDeSucursal(productoId, sucursalId, consulta)` (los métodos actuales delegan en ellos con la sucursal activa), `mermas(filtro)`.
  - `src/modulos/facturacion/`: `ComprobantesConsultaService.estadoDelMes`, `contarParaExportar`, `filasDeExportacion`.
  - `src/modulos/plataforma/`: `SuscripcionService.consumoDeSucursales(sucursalIds, periodo)`.
  - Migración del índice 5.
- `apps/app/src/modulos/reportes/`: `StockReporte`, `MermasReporte`, `KardexReporte`, `ComprobantesReporte`, `BotonExportar` (descarga con `fetch` y `Blob`) y `exportacion.ts`; el stock y el kardex reusan las piezas `PiezasDeStock` y `PiezasDeKardex` de `modulos/inventario/`.

## Diseño

### Estructura

```
apps/api/src/modulos/reportes/
  reportes.module.ts            importa Facturación, Caja, Pedidos, Carta, Auditoría, Plataforma y Seguridad (9a); Inventario, en 9b
  alcance.ts                    AlcanceDeReporteService: valida el rango (400) y arma { desde, hasta, sucursales[{id,nombre,horaCorte}],
                                sucursalesSinModulo[], consolidado } con el resolutor de seguridad, a partir de la sesión y `sucursalId`
  ventas.controller.ts          /reportes/ventas/(resumen|turnos|productos|mozos)
  ventas.service.ts             resumen y desgloses (compone facturación + caja + pedidos)
  turnos.service.ts             lista de turnos (caja + facturación)
  productos.service.ts          ventas por producto y familia (facturación + pedidos + carta)
  mozos.service.ts              ventas por mozo (facturación + pedidos + seguridad)
  control.controller.ts         /reportes/control
  control.service.ts            ReporteControlService: auditoría + nombres de personas, equipos y sucursales
  cursor.ts                     CursorDeReportes: cursor firmado con HMAC-SHA256 (clave derivada por HKDF de `PIN_PEPPER`); 400 si no verifica
  lotes.ts                      enLotes y porLotes: partir arreglos de ids en lotes de 5 000
  montos.ts                     sumas de montos en texto (`sumar`, `sumarPorClave`, `centimos`), con `sumarMontosPorClave` de dominio
  encabezado.ts                 `encabezadoDe`: generadoEn, desde, hasta, sucursales y sucursalesSinModulo
  index.ts                      barrel: exporta `ReportesModule`
  (9b)
  inventario.controller.ts      /reportes/inventario/(stock|kardex/:productoId|mermas)
  comprobantes.controller.ts    /reportes/comprobantes, /reportes/comprobantes/exportacion
  comprobantes.service.ts       estado del mes + cuota
  solo-get.interceptor.ts       SoloGetInterceptor: 405 a `HEAD` en la exportación, sin tocar la base (ronda 1 de 9b, O3)
  excel/exportacion.service.ts  arma el libro (exceljs) por páginas; auditoría
  excel/columnas.ts             columnas, encabezados y formatos (criterio 66)
```

Ningún archivo de `reportes/` importa `CONEXION_API` ni escribe SQL (criterio 45; la prueba de P1 busca `conexion`, `query(`, `SELECT`, `QueryTypes` en esa carpeta).

### Alcance (criterios 1 a 7)

- `@AlcanceDeReportes('SUCURSAL' | 'EMPRESA')` deja metadatos; su interceptor corre después de `@RequiereModulo` (respeta el orden de rechazos del criterio 3: 401, 409, 403 de rol, 403 de módulo). Con `alcanceReportes(rol)` `null` o `TURNO`, 403 `PROHIBIDO`; con mínimo `EMPRESA` y alcance `SUCURSAL`, 403.
- `ResolutorDeAlcanceDeReportes.resolver(sucursalId, modulo)` (seguridad): Supervisor → la activa (con `sucursalId`, 400: «Solo el Administrador puede elegir la sucursal»); Administrador → sin `sucursalId`, las sucursales en las que es Administrador (`sesiones.sucursalesElegibles`) más la activa (consolidado); con `sucursalId`, solo esa, 404 si no está entre ellas. `modulosDeSucursales` (una consulta) separa las que tienen el módulo de `sinModulo`; si la sucursal pedida (o la activa del Supervisor) no lo tiene, 403 `MODULO_NO_INCLUIDO`. Devuelve la hora de corte de cada una (`horasDeCorte`, por lote).
- `AlcanceDeReporteService.resolver(entrada, modulo)` (`reportes/alcance.ts`): valida el rango primero (400 con `campos`) y después llama al resolutor. Sin `desde` y `hasta`, o con uno solo, el que falta toma el día operativo actual de la sucursal activa, con su hora de corte.
- Para stock, kardex y mermas, se filtra además por `INVENTARIO` (pregunta 10).

### Servicios de consulta

Todos corren en la transacción de la petición (RLS con la empresa fijada), no bloquean, suman en `NUMERIC` y devuelven texto. Reciben ids por lotes (`unnest($1::uuid[])`).

**Facturación, `ComprobantesConsultaService`:**

- `ventasAgrupadas(sucursalIds, desde, hasta)` → `{ grupos, comprobantes }`, en una sola sentencia con un CTE `MATERIALIZED`, así las sumas y la lista leen exactamente los mismos comprobantes. `grupos` son las sumas por (`sucursal_id`, `dia_operativo`, `tipo`, `simulado`): `cantidad`, `total`, `descuentos`, `cortesias`, `igv` e `icbper`. `comprobantes` es uno por cobro, con `id`, `cobroId`, `sucursalId`, `diaOperativo`, `ordenId` y `total`, para caja y pedidos. Solo cuentan los comprobantes con `cobro_id` (no las notas, las reemisiones ni las facturas de cambio).
- `notasDelRango(sucursalIds, desde, hasta)` → `{ id, sucursalId, total, idsDeDevolucion }` de las notas sin reemplazo (misma condición que `resumenDeTurno`). `idsDeDevolucion` son los comprobantes donde caja guardó lo devuelto: la nota y las notas rechazadas que reemplazó, en cadena.
- `resumenDeTurnos(turnoIds)` → `Map<turnoId, ResumenTributarioDeTurno>` con la consulta actual de `resumenDeTurno` agrupada también por `turno_id`, más `cobroIds` e `idsDeDevolucion` de cada turno. `resumenDeTurno(id)` delega en ella sin cambiar su resultado.
- `lineasPorItem(sucursalIds, desde, hasta)` → `{ filas: [{ itemId, cantidad, cantidadGratuita, neto, comprobantes }], icbper }`, con tres orígenes que no se solapan: las líneas con ítem tal como se guardaron (las cortesías van en `cantidadGratuita`); las líneas «por consumo» de `TOTAL` e `ITEMS` en formato `CONSUMO`, atribuidas con `detalle_parte.porItem` sin las bolsas (que tienen su línea con ítem); y las de partes `IGUALES`, con `itemId` `null` (Sin desglose) y `comprobantes` = cuántos comprobantes las tienen. Une `comprobante_linea` con `comprobante` (ambas de facturación).
- (9b) `estadoDelMes(sucursalIds, mes)`, `contarParaExportar(sucursalIds, mes)`, `filasDeExportacion(sucursalIds, mes, despuesDe, limite)` (orden por RUC del emisor, serie, número; incluye la serie y número del documento afectado o reemplazado).

**Caja, `CobrosConsultaService`:**

- `pagosPorGrupo(grupos: { clave, cobroIds }[])` → por clave: `porMedio` (cinco medios), `redondeos`, `vueltos`. Una consulta: `unnest($claves, $cobroIds)` unido a `pago` y `cobro`. Reportes arma las claves (por sucursal y día, o una sola) a partir de la lista de facturación (decisión 4).
- `turnosDelRango(sucursalIds, desde, hasta, despuesDe, limite)` → los turnos cuyo día operativo de apertura está en el rango, del más reciente al más antiguo; `despuesDe` es la posición del cursor (`abiertoEn`, `id`). Trae caja, responsable, estado, instantes y `diferencias` de `turno_conteo`.
- `devueltoDeNotas(notaIds)` → Σ de los egresos de `movimiento_caja` con esos `comprobante_id`, por nota.
- Para el turno: `porMedio`, `redondeos` y `vueltos` de cada turno con `pagosPorGrupo` usando los cobros que devuelve `resumenDeTurnos` (mismo conjunto, decisión 4).

**Pedidos:** `datosDeOrdenes(ordenIds)` → `{ ordenId, tipo, canal, mozoId }`; `productosDeItems(itemIds)` → `{ itemId, productoId, nombre }`.

**Carta:** `productosParaReporte(productoIds)` → `{ id, nombre, familia: { id, nombre } | null }`, también inactivos.

**Auditoría:**

- `eventosDeControl({ intervalos: [{ sucursalId, desde, hasta }], acciones, usuarioId?, despuesDe?, limite })` → filas `{ id, accion, ocurridoEn, sucursalId, actorUsuarioId, actorSuperadministradorId, actorSistema, equipoId, autorizadoPorId, autorizacionId, motivo, entidad, entidadId, detalle }` ordenadas por (`ocurrido_en` DESC, `id` DESC). `usuarioId` filtra `actor_usuario_id = $u OR autorizado_por_id = $u`.
- `totalesDeControl(mismo filtro sin cursor)` → por acción, `count` y Σ del monto del `detalle` en SQL (en `NUMERIC`, con el campo de cada acción que sale de `CAMPO_DE_MONTO_POR_ACCION` de `control.ts`, la misma tabla que usa `montoDeDetalle`).
- `usuariosDeControl(filtro sin usuario)` → ids distintos de actor y autorizador.

**Inventario (9b):** `stockDeSucursal`, `kardexDeSucursal` y `mermas({ sucursalIds, desde, hasta, origen?, cursor, limite })` (movimientos `MERMA` guardados más los cierres pendientes calculados como en el kardex, con el mismo `cierreDe`).

**Plataforma (9b):** `consumoDeSucursales(sucursalIds, periodo)` → por sucursal `{ plan: { id, nombre }, periodo, emitidos, cuota, excedente }` con `consumoDe`.

**Seguridad:** `UsuariosConsultaService.nombres` (existe) y `EquiposConsultaService.nombres` (nuevo).

### Resumen de ventas (criterios 11 a 20)

1. Resolver el alcance.
2. Facturación: `ventasAgrupadas` (sumas por sucursal, día, tipo y simulado + lista de cobros con sucursal, día y orden) y `notasDelRango`.
3. Caja: `pagosPorGrupo` con una clave por (sucursal, día) — así salen `porMedio` total y por sucursal — y `devueltoDeNotas`.
4. Pedidos: `datosDeOrdenes` de las órdenes de la lista (por lotes) para `porTipoOrden` y `porCanal`; los montos por tipo de orden se suman en memoria con `decimal.js` a partir de los totales por comprobante (la lista trae `total`).
5. Componer con `combinarVentas`; `porDia` con `diasDelRango`.

Número de consultas: 2 de facturación, 2 de caja, ⌈órdenes / 5 000⌉ de pedidos, 1 de plataforma. Sin bloqueo.

### Productos y mozos (criterios 25 a 32)

- Productos: `lineasPorItem` → `productosDeItems` (por lotes) → `productosParaReporte` → agrupar por producto o familia con `decimal.js`. El cuadre del criterio 29 se cumple porque `comprobante.total` = Σ `neto` + Σ `icbper` de sus líneas (`totalesDeLineas` de `packages/dominio/src/caja/partes.ts`); la prueba de propiedad lo confirma con cobros reales. En `TOTAL` e `ITEMS` con formato `CONSUMO`, lo que se atribuye a cada producto sale de `detalle_parte.porItem` (falla F2 de la ronda 1).
- Mozos: la lista de comprobantes (`ventasAgrupadas`) → `datosDeOrdenes` por lotes → agrupar por `mozoId` → `usuarios.nombres`.

### Control (criterios 33 a 41)

1. Alcance → por sucursal, `intervaloDeDiasOperativos` con su hora de corte.
2. Auditoría: `eventosDeControl` (página de 50 + 1 para saber si hay siguiente), `totalesDeControl` (todos los filtros salvo `tipo`) y `usuariosDeControl` (todos salvo `usuarioId`, así que respeta `tipo`; falla F3 de la ronda 1).
3. Nombres de personas (también inactivas) y equipos; sucursales del alcance.
4. Armar cada `eventoDeControl` (`ReporteControlService`, en `control.service.ts`) con las funciones puras de `control.ts`. El solicitante es `PERSONA`; `SOPORTE` si la fila guarda un superadministrador, y `SISTEMA` si no hubo persona. `ordenId` sale del `detalle` o, en una anulación de orden, de la entidad de la fila (`entidad` y `entidadId` de `FilaDeControl`).

El cursor lo firma `CursorDeReportes` (`cursor.ts`) con HMAC-SHA256 y una clave derivada por HKDF de `PIN_PEPPER` (`cursor-reportes:v1`). Lleva el último (`ocurrido_en`, `id`) y la huella del filtro (`huellaDeFiltro`): lista, empresa, sucursales, rango, `usuarioId` en minúsculas y tipos. Uno alterado o de otro filtro no verifica (400). La empresa va dentro de la huella (criterio 43). La huella no incluye la hora de corte (ronda 2, O3): un cursor sigue valiendo si la hora de corte cambia entre páginas.

### Excel (9b, criterios 65 a 73; decisión 8)

- Librería: **`exceljs`** (MIT, escribe `.xlsx` con tipos, formatos y paneles fijos, y tiene un escritor por streaming). Se agrega solo a `apps/api`. Ojo: la versión 4.4.0 (diciembre de 2024) es la última publicada y sigue sin nuevas versiones, así que no se puede decir que esté activamente mantenida; ver "Revisión de 9b" para el resultado de `pnpm audit`.
- Flujo en la petición: resolver el alcance (Administrador) → `contarParaExportar`; si pasa de 50 000, 422 sin generar → `ExcelJS.stream.xlsx.WorkbookWriter` con `stream` = un `PassThrough` que se junta en un `Buffer` → por páginas de 2 000 (`filasDeExportacion` con cursor por (RUC, serie, número, tipo, id)), `addRow(...).commit()` → hoja "Resumen" con totales acumulados en `decimal.js` → `workbook.commit()` → auditoría `exportar_comprobantes` → responder el `Buffer` con los encabezados. Todo dentro de la transacción de la petición (la RLS sigue vigente mientras se lee); el archivo nunca se escribe a disco.
- Por qué no pg-boss: habría que guardar el archivo (almacenamiento y enlaces que caduquen), avisar cuando está listo y limpiar; para un mes de un restaurante pequeño (miles de filas) no hace falta, y un archivo con datos personales no debe quedar guardado.
- Montos: el texto `NUMERIC` se convierte a número (`Number(texto)`) solo al escribir la celda, con `numFmt: '#,##0.00'`; en notas de crédito se escribe `-valor` (pregunta 16). Una prueba lee el archivo con `exceljs` y compara `valor.toFixed(2)` con el texto guardado (criterio 67).

### PWA

- Destino nuevo bajo demanda (`React.lazy`), sin librerías nuevas. Barras con `div` y ancho en porcentaje.
- Filtros en la dirección; `generadoEn` visible; "Actualizar" invalida la consulta.
- La navegación cambia según la pregunta 12; `veLosReportes` sale de `alcanceReportes(sesion.rol)` y `sesion.modulos`.
- **Presupuesto:** T1 mide la línea de base (`pnpm build --force` y `pnpm --filter @restaurante/app presupuesto`) y la anota aquí; el pedazo inicial no debe crecer más que el código de la barra.
- **Línea de base (T1, 2026-12-06, `pnpm build --force` y `pnpm --filter @restaurante/app presupuesto`):** paquete inicial **163.7 kB gzip** de un límite de 170 kB, es decir un **margen de 6.3 kB**, con 170 bloques bajo demanda. Pedazos iniciales: `index` 96.2 kB, `identidad` 44.0 kB, `sesion` 20.4 kB, `salon` 2.0 kB, `preload-helper` 0.8 kB y `rolldown-runtime` 0.4 kB (gzip). La entrada de dominio `@restaurante/dominio/reportes` va aparte y la PWA la carga solo desde la pantalla de Reportes.

## Migraciones

Todas solo índices, con `up` y `down`, sin escribir datos:

1. (9a) `202612070001-indices-reportes.ts`: `comprobante_sucursal_dia_idx` (`comprobante (sucursal_id, dia_operativo)`), `turno_sucursal_dia_idx` (`turno (sucursal_id, dia_operativo)`) y `auditoria_empresa_accion_ocurrido_idx` (`auditoria (empresa_id, accion, ocurrido_en DESC, id DESC)`). El índice de `movimiento_caja (comprobante_id)` no se creó: ya existe desde 6b (`movimiento_caja_comprobante_idx`, en `202611060001-facturacion-electronica`).
2. (9b) `202612070002-indices-reportes-comprobantes.ts`: `comprobante (sucursal_id, fecha_emision)`.

Comprobar que las pruebas de catálogo de 001 y 002 (si enumeran índices) siguen en verde y el ciclo subir, revertir y subir.

## Decisiones técnicas y riesgos

| Decisión | Por qué | Riesgo |
| --- | --- | --- |
| Cuadre por conjunto de cobros (decisión 4) | Sin `REPEATABLE READ` ni bloqueos, cada respuesta cuadra | Listas largas de ids entre módulos; se mide (T-medición) |
| Sumas en SQL, combinaciones con `decimal.js` | Nunca coma flotante (convención) | — |
| Turnos con `resumenDeTurnos` compartido con el X | Igualdad con el X por construcción | Cambiar `resumenDeTurno` toca la ruta crítica de 006: sus pruebas protegidas deben seguir en verde sin tocarlas |
| Control desde auditoría | Inmutable, con solicitante, autorizador y equipo | Filas viejas sin algún campo del `detalle`: `monto: null` |
| Cursor firmado | No filtra datos ni permite saltar filtros | Cambiar `PIN_PEPPER` invalida los cursores en uso (solo pide recargar) |
| Excel en la petición con `exceljs` | Simple, sin almacenamiento | Petición larga con 50 000 filas; se mide |
| Navegación cambiada | Lugar para Reportes | Costumbre de los usuarios actuales; lo decide el usuario (pregunta 12) |

## Decisiones tras la ronda 1 de ataque de 9a (T20, 2026-12-07)

La ronda 1 encontró tres fallas (F1 a F3) y ocho observaciones. Decisiones del orquestador; las pruebas protegidas de cada falla van en `apps/api/test/reportes-critica/ronda1-*.spec.ts`.

- **F1 · Rango que termina en 9999-12-29 a 31.** `GET /reportes/control` respondía 500 al calcular el día siguiente al último del calendario. Ningún rango válido para el contrato puede dar 500: las cinco rutas responden 200 con ceros (criterio 6).
- **F2 · Comprobantes con formato `CONSUMO`.** Lo cobrado en modo `TOTAL` o `ITEMS` con formato "por consumo" caía en "Sin desglose". Decisión: `sinDesglose` es solo para cobros en partes `IGUALES` (pregunta 3 y criterio 27). En `TOTAL` e `ITEMS`, cada producto se atribuye con lo guardado en `comprobante.detalle_parte.porItem`; el total de productos sigue cuadrando con el resumen (criterio 29). Facturación entrega ese desglose por su servicio de consulta; reportes no lee tablas.
- **F3 · `usuarios` del reporte de control.** Lectura confirmada del criterio 38: `totales` aplica todos los filtros salvo `tipo`; `usuarios` aplica todos salvo `usuarioId` (por lo tanto respeta `tipo`). La prueba protegida de la fase B que afirmaba lo contrario la corrige test-writer.

Observaciones que no cambian código en esta ronda: O1 (cambio de boleta a factura baja las ventas netas; consultada al usuario), O2 (nota reemitida otro día se cuenta en el día de la reemisión, según el criterio 16), O3 (anulación de una orden para llevar o delivery descrita como "Venta de mostrador"), O4 (solicitante sin actor, no alcanzable por la API), O5 y O6 (orden de rechazos con un solo extremo o con la sucursal pedida: se deja como está), O7 (ETag débil junto a `no-store`) y O8 (no existen "sucursal dada de baja" ni "Administrador parcial" en el modelo).

## Ronda 2 de ataque de 9a (T20, 2026-12-07)

Sin fallas. Dos observaciones de la ronda 2 se corrigieron y dos se aceptaron; las O1 a O8 de la ronda 1 siguen como estaban.

- **O2 · cursor de control con `usuarioId` en mayúsculas** (corregida en `413b916`): el reporte normaliza el UUID a minúsculas antes de la huella y de la consulta, así que el mismo filtro escrito en mayúsculas da el mismo cursor.
- **O4 · textos de la PWA** (corregida en `1b13439`): las cantidades con cortesía y el vacío de Control.
- **O1 · años 0001 a 0099** (aceptada): responden 400 «La fecha no existe». El esquema de fechas de `packages/contratos` (`fechaSchema`) usa `Date.UTC`, que lee esos años como 1900 a 1999; el dominio sí las acepta.
- **O3 · hora de corte fuera de la huella del cursor** (aceptada): la huella de turnos y de control no incluye la hora de corte.

## Decisiones tras la ronda 1 de ataque de 9b (2026-12-07)

Las pruebas protegidas de F1, F2 y O3 van en `apps/api/test/reportes-critica/ronda1b-*.spec.ts`.

- **F1 · paginación de la exportación con clave repetida.** El par (serie, número) no es único entre tipos: una Boleta y una Nota de crédito (boleta) pueden ser ambas `B001-2000` en el mismo emisor, y con el cursor por (RUC, serie, número) una fila caía fuera de la página siguiente. `filasDeExportacion` ordena y avanza ahora por (RUC del emisor, serie, número, tipo, id), un orden total; el orden visible sigue siendo por RUC, serie y número. `PosicionDeExportacion` lleva `tipo` e `id`. `contarParaExportar` y el Resumen no cambian (no dependen del cursor). Sin migración: el índice `comprobante_sucursal_emision_idx` solo filtra por sucursal y mes, y el orden por el RUC (un campo del JSON `emisor`) ya se hacía en memoria sobre las filas del mes; el desempate no cambia el plan.
- **F2 · caracteres que XML 1.0 prohíbe.** Un nombre de cliente o de sucursal con U+FFFE, U+FFFF, controles o sustitutos sueltos dejaba el `.xlsx` mal formado. `libro.ts` sanea al escribir (`textoParaXml`) todo texto que llega a una celda (serie, documento y nombre del cliente, moneda, documento relacionado, motivo, sucursal, RUC, y la lista de sucursales del Resumen): se eliminan esos caracteres y se conserva el resto. El cobro con ese nombre sigue aceptándose; `textoSchema` no cambia.
- **O3 · `HEAD` de la exportación.** Express atendía `HEAD` con la ruta del `GET`, armaba el libro y dejaba una fila `exportar_comprobantes` sin entregar archivo. No se declara una ruta `@Head` (la prueba protegida de 9a exige que el módulo solo tenga rutas `GET`): `GET /reportes/comprobantes/exportacion` lleva `@UseInterceptors(SoloGetInterceptor)` como decorador más alto, de modo que corre después de los interceptores de alcance y de módulo (el orden de rechazos 401, 409, 403 no cambia) y antes de validar la consulta y de llamar al servicio; responde 405 sin tocar la base, y la transacción de la petición no deja fila de auditoría. El `GET` no cambia.
- **O6 · `Content-Disposition` expuesto.** Las opciones CORS con sesión (`aplicacion.ts`) agregan `Content-Disposition` a `exposedHeaders`, para que la PWA (otro origen en desarrollo y en la nube) lea el nombre del archivo. Prueba no protegida en `apps/api/test/reportes/cors-content-disposition.spec.ts`.
- **O7 · la PWA ya no reintenta la descarga.** Un fallo de la descarga de la exportación se muestra y el usuario decide reintentar; la PWA no repite sola la petición, para no dejar más de una fila de auditoría por un mismo clic.
- **O1 y O2 (ronda 1), sin cambio de código.** No hay límite de exportaciones simultáneas ni tope de tiempo para la transacción de la exportación; es una decisión de diseño pendiente del usuario (`spec.md`, «Pendientes al cierre de 9b», (d)).

## Ronda 2 de ataque de 9b (T34, 2026-12-07)

Sin fallas. Sus observaciones se aceptaron sin cambio de código: la O2 de la ronda 2 (verificar en Excel los textos con forma `_xHHHH_`) está en `spec.md`, «Pendientes al cierre de 9b», (e), y las aceptadas, en (f).

## Revisión de 9b (T36, 2026-12-07)

- **Criterio 68 · reemisión de una nota de crédito.** La reemisión de una nota rechazada copia `afecta_a_id` (la boleta o factura que la nota modifica) y además lleva `reemplaza_a_id` (la nota rechazada). `ComprobantesConsultaService.filasDeExportacion` elegía `afecta_a_id` antes y el Excel mostraba la boleta, no la nota que se reemplaza. Ahora une `reemplaza_a_id` y `afecta_a_id` por separado: si hay reemplazo, manda el reemplazo (como `origen` en el panel de 006, `lectura-comprobante.ts`), y `FilaDeExportacion` trae `tambienModifica` con el documento que la nota modifica. La celda de una reemisión de nota dice `Reemplaza Nota de crédito (boleta) BC01-00000005; modifica Boleta B001-00000123`; las demás filas no cambian (`Boleta B001-00000123`). El motivo no cambia: sigue siendo `motivo_nota` (la reemisión de una nota conserva el de la nota rechazada, y el panel de 006 muestra ese mismo `nota.motivo` con `origen = REEMISION`); `Reemisión` y `Cambio a factura` solo salen cuando no hay `motivo_nota`. Prueba protegida: `apps/api/test/reportes-critica/revision-b-reemision-de-nota.spec.ts`.
- **Criterio 5 contra 60 · `sucursalesSinModulo` en comprobantes.** `GET /reportes/comprobantes` no devolvía las sucursales del alcance sin el módulo `REPORTES`, a diferencia de ventas, stock y mermas. `reporteComprobantesSchema` trae ahora `sucursalesSinModulo: [{ id, nombre }]` (obligatorio, igual que en los demás reportes) y `ReporteComprobantesService` lo llena con `alcance.sucursalesSinModulo`. Prueba no protegida en `apps/api/test/reportes/comprobantes-reportes.spec.ts` y en `packages/contratos/test/reportes-9b.spec.ts`.
- **Aceptado sin cambio · pestaña Inventario (hallazgo 10).** `ReportesPagina` decide la pestaña Inventario por `sesion.modulos`, es decir por el plan de la sucursal activa, no por la sucursal que se elige en el filtro. En el consolidado de stock, las sucursales sin `REPORTES` o sin `INVENTARIO` salen en `sucursalesSinModulo` (`spec.md`, «Pendientes al cierre de 9b», (g)).
- **Menores.** (a) Se corrigió el comentario de `reportes.module.ts` ("Fase A (T25)"). (b) `ReporteComprobantesService` usa `ESTADOS_COMPROBANTE` de dominio y ya no repite la lista de estados. (c) `cors-content-disposition.spec.ts` pasa `prettier --check`.
- **Auditoría de `exceljs` 4.4.0 (`pnpm audit`, 2026-12-07).** Dos avisos moderados, ambos por dependencias transitivas: `uuid` <11.1.1 (GHSA-w5hq-g745-h8pq, falta de verificación de límites del búfer en v3/v5/v6 cuando se pasa `buf`; `exceljs` solo genera identificadores v4 sin `buf`) y `glob` <=14.0.5 (GHSA-c6wh-w8c3-cv3g, vía `archiver` y `archiver-utils`; solo afecta a rutas con llaves en `root`/`cwd`, que aquí no se usan, porque el libro se arma en memoria). Ninguno es de `exceljs` en sí ni se alcanza con el uso actual. Sin parche: `exceljs` 4.4.0 es la última versión publicada (diciembre de 2024); por eso se quitó "mantenida" de la sección "Excel". Si crece el riesgo, la salida es fijar versiones corregidas de `uuid` y `glob` con `pnpm.overrides`.

## Mediciones (T-medición)

- Resumen consolidado de 2 sucursales con 20 000 comprobantes en 93 días: menos de 3 s (criterio 10).
- Control con 10 000 eventos: primera página en menos de 1 s.
- Excel de 20 000 comprobantes: menos de 10 s y menos de 150 MB de memoria adicional. Si no se cumple, se baja el tope del criterio 70 o se pasa a pg-boss (consultar al orquestador).

**Resultados de 9a, C2 (T11, 2026-12-07).** Prueba no protegida `apps/api/test/reportes/medicion-ventas.spec.ts` (PostgreSQL 16 local, API y base en la misma máquina, pool de 6 conexiones, 3 repeticiones tras una de calentamiento). Siembra 20 000 boletas reales copiadas (10 000 por sucursal, S1 y S2, repartidas en los 93 días del 2026-09-01 al 2026-12-02), cada una con su orden, 4 ítems propios, cobro, pago en efectivo y 4 líneas (80 000 ítems y 80 000 líneas en total), y comprueba que los totales son exactos (`"1384000.00"`, 20 000 comprobantes, 93 filas de `porDia`).

| Escenario | Criterio | Resultado | Cumple |
| --- | --- | --- | --- |
| Resumen consolidado, Administrador, 2 sucursales, 20 000 comprobantes, 93 días | menos de 3 s | 444, 376 y 466 ms (mediana 444 ms) | sí |
| Productos, mismo rango (80 000 ítems distintos, 16 lotes de 5 000 hacia pedidos) | menos de 3 s (misma meta) | 1 125 ms | sí |
| Mozos, mismo rango (4 lotes de órdenes) | menos de 3 s (misma meta) | 245 ms | sí |
| Turnos, primera página, mismo rango | menos de 3 s (misma meta) | 12 ms (la siembra reutiliza el turno de cada ejemplo) | sí |
| Control con 10 000 eventos, primera página (T13, 2026-12-07) | menos de 1 s | 52, 58 y 78 ms (mediana 58 ms); las 200 páginas con cursor: la última 51 ms y la más lenta 149 ms | sí |
| Excel de 20 000 comprobantes (T29, 2026-12-07) | menos de 10 s y 150 MB | 2.89, 2.78 y 2.41 s (mediana 2.78 s); archivo de 1.29 MB; memoria adicional 16.6, 18.2 y 6.1 MB de heap (14.5, 0.3 y 4.8 MB de rss) | sí |

Consultas por petición (no dependen del volumen, criterio 10): resumen, 2 de facturación (`ventasAgrupadas` en una sola sentencia con el conjunto materializado, y `notasDelRango`), 2 de caja (`pagosPorGrupo` y `devueltoDeNotas`) y ⌈órdenes / 5 000⌉ de pedidos (4 aquí); mozos, 1 de facturación y los mismos lotes de pedidos más 1 de seguridad; productos, 1 de facturación, ⌈ítems / 5 000⌉ de pedidos y ⌈productos / 5 000⌉ de carta; turnos, 1 de caja (más 1 si hay turnos cerrados), 2 de facturación y 2 de caja por página de 50. El rango máximo (93 días) no cambia.

**Resultados de 9a, C3 (T13, 2026-12-07).** Prueba no protegida `apps/api/test/reportes/medicion-control.spec.ts` (misma máquina y pool que la de ventas). Siembra 10 000 eventos de auditoría de S1 (las siete acciones por turnos, uno cada 13 minutos desde el 2026-09-01, uno de cada tres con clave de supervisor) y pide el rango de 93 días del Administrador. Cada petición hace 3 lecturas de auditoría (`eventosDeControl` de 51 filas, `totalesDeControl` en una sola agregación sobre los 10 000 y `usuariosDeControl`), 1 de seguridad para los nombres de personas y 1 para los de equipos, sin depender del volumen. Los `totales` suman en SQL con `NUMERIC` y su campo de monto sale de `CAMPO_DE_MONTO_POR_ACCION` de dominio, la misma tabla que usa `montoDeDetalle`. Comprueba que los totales cubren los 10 000 eventos y que recorrer las páginas con el cursor da cada evento una vez.

**Resultados de 9b, C6 (T29, 2026-12-07).** Prueba no protegida `apps/api/test/reportes/medicion-excel.spec.ts` (misma máquina y pool de 6 conexiones que las de 9a; la API corre en el mismo proceso que la prueba, así que la memoria es la del proceso entero, muestreada cada 20 ms durante la descarga sobre una línea base tomada antes de pedirla, y cuenta también el archivo guardado por el cliente de la prueba). Fabrica 20 000 comprobantes de S1 copiando una boleta aceptada (sin cobro ni orden, sin disparadores) en diciembre de 2026, que con los del libro de ejemplo dan 20 018 no simulados; el Administrador exporta el mes completo (consolidado). Una repetición de calentamiento y tres medidas. El archivo trae las 20 018 filas. El conteo previo y las 10 páginas de 2 000 filas (keyset por RUC, serie y número, el de la medición; F1 lo amplió con tipo e id en `bfb970c` y no se volvió a medir) no dependen de la memoria: el libro se escribe por streaming (`WorkbookWriter`) a un `PassThrough` sin disco, y el cliente es el único que guarda el archivo entero. Con el tope de 50 000 filas no hace falta bajarlo ni pasar a pg-boss.

**Medición de cierre de 9a (T23, 2026-12-07).** Presupuesto de la PWA (`pnpm --filter @restaurante/app presupuesto`): paquete inicial de **164.2 kB gzip**, con un margen de 5.8 kB sobre el límite de 170 kB (línea base de T1: 163.7 kB) y 174 bloques bajo demanda.

**Medición de cierre de 9b (T37, 2026-12-07).** Corrida final sobre `85c1bca`, en verde. `dd6c647` solo reformatea dos pruebas de la PWA (`apps/app/test/reportes-9b-logica.spec.ts` y `reportes-9b.spec.tsx`), sin cambiar lo que comprueban.

- API: 7704 de 7704 pruebas en 406 archivos (grupos A 154, B 115 y C 137). Protegidas de 009 (`reportes-critica`): 17 archivos.
- E2E de `apps/app`: 117 de 117.
- vitest: dominio 1629, contratos 552, UI 113, PWA (`apps/app`) 1851 y web 294 de 295. La única falla es la prueba conocida que depende del reloj, `apps/web/test/pedido-web.spec.tsx`, ajena a 009.
- Lint y verificación de tipos limpios en los seis paquetes.
- Presupuesto de la PWA: 164.3 kB gzip de 170 (criterio 77), con 176 bloques bajo demanda (9a: 164.2 kB y 174 bloques).
- `pnpm exec prettier --check` (`format:check`) falla en 32 archivos preexistentes, ajenos a 009.
- Corrección ajena a 9b que encontró el E2E: `75216f2` (Inventario: la búsqueda del ingreso de un documento repetido desde el día anterior).

La medición del Excel de 20 000 comprobantes (C6, T29) es anterior al cambio de keyset de F1 (`bfb970c`) y no se volvió a medir. La descripción del keyset de esa medición vuelve a ser la de entonces (RUC, serie y número).
