# 009 · Reportes

- **Historias y requerimientos:**
  - **Entrega 9a (ventas y control, API y PWA):** HU-35 y HU-36 completas; RF-79 (ventas por día, turno, producto, familia, mozo, medio de pago y sucursal, con el consolidado) y RF-80 (anulaciones, descuentos y cortesías con quién autorizó); la fila **Reportes** de la matriz de permisos (Cajero "Su turno (X)", Supervisor "Su sucursal", Administrador "Todas las sucursales", Mozo y Cocina/Barra nada); "el resumen de ventas queda en el panel de reportes" (diseño, Cierre); "Aun suspendido, el cliente puede consultar […] sus datos" (diseño, Suspensión). RNF que aplican: los de seguridad y aislamiento (RLS), montos y rendimiento ya citados en `specs/006-caja-cobro/fuentes.md` y `specs/007-inventario/fuentes.md` (esta carpeta no los repite).
  - **Entrega 9b (stock, comprobantes y Excel):** HU-37 completa; RF-81 (stock, kardex y mermas), RF-82 (estado de los comprobantes y consumo de la cuota del plan) y RF-83 (Excel de los comprobantes del mes para el contador); "Aun suspendido, el cliente puede […] exportar sus datos" en lo que toca a ese Excel (pregunta 20).
  - **Entrega 9c (cierre de pendientes, 2026-12-08):** decisiones del usuario sobre los pendientes (a), (b) y (d): el cambio de boleta a factura no afecta las ventas netas (RF-79, RF-80; pendiente (a)), un cupo de exportaciones simultáneas y un tope de tiempo para la exportación a Excel (RF-83; pendiente (d)) y el signo negativo de las notas de crédito en el Excel, confirmado sin cambio de código (HU-37; pendiente (b)). Criterios 78 a 92.
  - **Quedan fuera (según los documentos):** la "Exportación contable" (fuera del MVP; HU-37 es solo el Excel de comprobantes del mes), los reportes de pedidos web (embudo, tiempos de confirmación), cambios de precio y de permisos en el reporte de control (pregunta 7) y la exportación de "todos los datos" de una sucursal (pregunta 20).
  - Fuente de negocio: `fuentes.md` de esta carpeta (parte A, texto literal entregado por el orquestador). Lo que dejaron dicho las secciones anteriores sale de sus `spec.md` ("Notas para otras secciones" de 006, 007 y 008, criterio 43 y la nota del reporte de control de 002). Donde las fuentes no alcanzan, los criterios están escritos con la recomendación de cada pregunta de "Preguntas abiertas" y la citan como "pregunta N".
- **Ruta crítica:** sí, en parte. Confirmado por el orquestador (paso 3, 2026-12-06): P1 a P4 (aislamiento, alcance por rol, cuadre de montos con lo guardado por caja y facturación, y fidelidad del reporte de control a la auditoría). Las pantallas, el stock, las mermas, el estado de los comprobantes y el formato del Excel no lo son. Ver "Clasificación de ruta crítica".
- **Estado:** 9a y 9b implementadas, atacadas y cerradas el 2026-12-07 (9a en dos rondas de ataque; 9b en dos rondas y una revisión). Aprobada por el usuario (2026-12-06), con las 21 preguntas de "Preguntas abiertas" resueltas según la recomendación de cada una.
  - **Actualización (2026-12-07, cierre de 9a):** la entrega 9a pasó dos rondas de ataque adversarial. La ronda 1 dio F1 a F3, corregidas en `6647c33`, con sus pruebas en `apps/api/test/reportes-critica/ronda1-*` y `packages/dominio/test/reportes/ronda1-*`. La ronda 2 no encontró fallas: sus observaciones O2 y O4 se corrigieron (`413b916` y `1b13439`), y sus observaciones O1 y O3 se aceptaron sin cambio de código, igual que las O1 a O8 de la ronda 1. Las decisiones están en `plan.md` ("Decisiones tras la ronda 1 de ataque de 9a" y "Ronda 2 de ataque de 9a") y se reflejan aquí como notas "Actualización (cierre de 9a)" debajo de cada criterio afectado, sin reescribir el criterio original. Donde una nota y el criterio original se contradicen, manda la nota. Lo que queda abierto está en "Pendientes al cierre de 9a".
  - **Actualización (2026-12-07, cierre de 9b):** la entrega 9b pasó dos rondas de ataque adversarial y una revisión. La ronda 1 dio F1 (la paginación del Excel perdía una fila cuando (RUC, serie, número) se repetía entre tipos), F2 (caracteres que XML 1.0 prohíbe en el Excel) y O3 (un `HEAD` a la exportación auditaba). Se corrigieron en `bfb970c`, con sus pruebas en `apps/api/test/reportes-critica/ronda1b-*` (`47f1a69`); ese mismo commit corrige O6 (`Content-Disposition` expuesto en CORS), y O7 (la PWA reintentaba la descarga) se corrigió en `165b80e`. La ronda 2 no encontró fallas. La revisión (T36) no encontró bloqueantes: su hallazgo sobre la reemisión de una nota (criterio 68) tiene prueba en `9e43921` y corrección en `2ec292a`, y `GET /reportes/comprobantes` devuelve `sucursalesSinModulo` (`2ec292a`, con el aviso en la PWA desde `85c1bca`). Las decisiones están en `plan.md` («Decisiones tras la ronda 1 de ataque de 9b», «Ronda 2 de ataque de 9b» y «Revisión de 9b (T36)») y se reflejan aquí como notas «Actualización (cierre de 9b)» debajo de cada criterio afectado, sin reescribir el criterio original. Lo que queda abierto está en «Pendientes al cierre de 9a» (a y b) y en «Pendientes al cierre de 9b» (d a h).
  - **Actualización (2026-12-08, entrega 9c):** el usuario aceptó las recomendaciones del orquestador para los pendientes (a), (b) y (d) y pidió cerrarlos. La sección «Entrega 9c» los concreta en los criterios 78 a 92; los criterios cerrados que cambian llevan una nota «Actualización (9c)» y, donde una nota y el criterio original se contradicen, manda la nota. 9c es de ruta crítica (ver «Clasificación de ruta crítica»). **Estado de 9c:** cerrada el 2026-12-08. Implementada, atacada en dos rondas, revisada (T49) y verificada (T50); lo que queda abierto está en «Pendientes al cierre de 9c».
  - **Actualización (2026-12-08, cierre de 9c):** la entrega 9c pasó dos rondas de ataque adversarial y una revisión. La ronda 1 dio F1 (el tope de tiempo se podía fijar otra vez desde otra instancia de `ContextoEmpresa`), corregida en `5a910c9` con su prueba `902fcf6`. La ronda 2 dio una falla crítica y preexistente de las guardas del núcleo de 001 (revisaban un texto y Sequelize volvía a leer el objeto al enviarlo; afectaba a la guarda de la API y a la de plataforma), corregida en `c7a426c` (`instantanea-consulta.ts`) con su prueba `3f2526b` (`apps/api/test/guarda-texto-enviado.spec.ts`). La revisión (T49) no encontró bloqueantes. Las decisiones están en `plan.md` («Decisiones tras la ronda 1 de ataque de 9c» y «Ronda 2 de ataque de 9c») y se reflejan aquí como notas «Actualización (9c)» debajo de cada criterio afectado.

## Objetivo

Que el dueño (Administrador) y el Supervisor vean, sin cambiar nada, cuánto se vendió y cómo: por día operativo, turno, producto, familia, mozo, medio de pago y sucursal, con el consolidado de la empresa para el Administrador; que vean cada anulación, descuento y cortesía con quién la pidió y quién la autorizó, para detectar pérdidas; que consulten el stock valorizado, el kardex y las mermas de cualquiera de sus sucursales; que sepan en qué estado están sus comprobantes ante SUNAT y cuánto de la cuota del plan llevan; y que el Administrador baje en Excel los comprobantes del mes para su contador. Todo sale de lo que caja, facturación, pedidos, inventario, auditoría y plataforma ya guardaron: los reportes **no recalculan** IGV, ICBPER, descuentos ni redondeos, solo suman montos guardados, y sus totales cuadran con el reporte X y la Z de cada turno. Nada de esto escribe datos de negocio, y una empresa nunca ve datos de otra.

## Entregas: 9a y 9b

La sección tiene 77 criterios: 53 en 9a (1 a 53) y 24 en 9b (54 a 77).

| Entrega | Qué entrega | Criterios | Por qué así |
| --- | --- | --- | --- |
| **9a · Ventas y control** | El módulo `reportes` de la API (sin tablas), el alcance por rol, los servicios de consulta nuevos en caja, facturación, pedidos, carta, auditoría y seguridad, los reportes de ventas (resumen con desgloses, turnos, productos y familias, mozos) y el reporte de control, los índices que hacen falta, y el destino "Reportes" de la PWA con esas pantallas | 1 a 53 | Cubre HU-35 y HU-36 (lo que pide el dueño para decidir y para detectar pérdidas) y concentra casi toda la ruta crítica propuesta (P1 a P4). Se prueba entera por HTTP con los cobros, anulaciones, descuentos y cortesías que ya existen. |
| **9b · Stock, comprobantes y Excel** | Stock valorizado, kardex y mermas por sucursal y consolidados; estado de los comprobantes del mes con la cuota del plan; la exportación a Excel para el contador; las pestañas de la PWA | 54 a 77 | Depende de 9a (alcance, filtros, pantallas) y suma una dependencia nueva (la librería de Excel). Su parte crítica es chica (el aislamiento del Excel, quién exporta y que los montos sean los guardados). |

Se ejecutan en ese orden: 9a completa (fases A a D y su commit de cierre) y después 9b (pregunta 1).

**Actualización (9c):** se suma una tercera entrega, corta, después del cierre de 9b, con 15 criterios (78 a 92); la sección queda con 92.

| Entrega | Qué entrega | Criterios | Por qué así |
| --- | --- | --- | --- |
| **9c · Cierre de pendientes** | La nota de crédito de un cambio de boleta a factura sale de las notas de crédito y de las ventas netas de Reportes, y se ve en Control como «Cambio a factura» sin monto; un cupo de dos exportaciones a Excel en curso por instancia de la API (429 al resto) y un tope de 30 s por sentencia en la transacción de la exportación (503); los mensajes de la PWA | 78 a 92 | Son las decisiones del usuario del 2026-12-08 sobre los pendientes (a) y (d); el (b) se cierra sin código. Las dos partes tocan la ruta crítica (P3, P4 y P1). |

## Límites con otras secciones

| Tema | Entra aquí | Queda para | Lo que esta sección deja listo |
| --- | --- | --- | --- |
| Reporte X y Z (006) | Nada nuevo: el Cajero sigue viendo solo el X de sus turnos en Caja (pregunta 2). El reporte de turnos de esta sección repite, por turno, las cifras del X o de la Z | — | `ComprobantesService.resumenDeTurnos` (por lotes), que el X usa también para un turno |
| Panel de comprobantes (006, 6b) | El resumen del mes por estado y tipo, y la cuota; el detalle de cada comprobante sigue en el panel de 006 (la PWA enlaza ahí) | — | — |
| Kardex y stock (007) | Leer el stock, el kardex y las mermas de cualquier sucursal del alcance, delegando en Inventario; las pantallas de Inventario no cambian | — | Lecturas de `InventarioConsultaService` con la sucursal como parámetro |
| Auditoría (002) | La lectura de las filas de anulaciones, descuentos, cortesías y notas de crédito | Pantalla general de auditoría | `AuditoriaService.eventosDeControl` |
| Plataforma, plan y cuota (002) | Leer el consumo de comprobantes de un mes por sucursal | — | `SuscripcionService.consumoDeSucursales` |
| Pedidos web (008) | Las ventas por tipo de orden y canal (pregunta 6) | Embudo de pedidos web (recibidos, rechazados, vencidos, tiempos) | — |
| Exportación contable | No (fuera del MVP) | Después del MVP | Las columnas del Excel de HU-37 |

## Clasificación de ruta crítica

Propuesta del especificador; la confirma el orquestador en el paso 3. `CLAUDE.md` pone en la ruta crítica el aislamiento entre empresas, el cálculo de montos, "cobro y caja: … reportes X y Z", y los permisos con su trazabilidad de autor y auditoría; deja fuera "pantallas de reportes".

| Parte | Entrega | Crítica | Motivo |
| --- | --- | --- | --- |
| P1 · Aislamiento: ningún dato de B en ningún reporte ni en el Excel, ids de B en parámetros, peticiones concurrentes de A y B, el módulo `reportes` sin SQL propio (criterios 42 a 45 y 72) | 9a y 9b | sí | Los reportes leen de casi todas las tablas con datos de clientes; el Excel lleva datos personales. |
| P2 · Alcance por rol: rechazos por rol, sucursal y módulo, el Supervisor solo su sucursal, el Administrador todas y el consolidado, solo lectura, la sucursal suspendida, quién exporta (criterios 1 a 8, 63, 65 y 73) | 9a y 9b | sí | "Permisos" y la fila Reportes de la matriz: un Cajero o un Supervisor que ve otra sucursal es una fuga dentro de la empresa. |
| P3 · Cuadre de montos: lo que cuenta como venta, el cuadre por medio de pago y por desgloses, el consolidado igual a la suma de sucursales, cada turno igual a su X o su Z, productos y mozos que cuadran con el total, día operativo, cuadre bajo concurrencia, montos exactos del Excel (criterios 11 a 20, 22, 26, 27, 29, 31, 32, 66, 67 y 69) | 9a y 9b | sí | "Cálculo de montos" y "reportes X y Z": el dueño decide con estas cifras y deben ser las mismas que la caja. |
| P4 · Fidelidad del reporte de control: cada evento de la auditoría aparece una vez, con su solicitante, su autorizador, su motivo y su monto exactos, con los filtros y el paginado sin perder filas; la exportación queda auditada (criterios 33 a 41 y 71) | 9a y 9b | sí | "Trazabilidad de autor y auditoría": un reporte de control que omite o atribuye mal una anulación esconde justo la pérdida que busca el dueño. |
| Rango y respuestas (9, 10), turnos salvo su cuadre (21, 23, 24), productos y mozos en su forma (25, 28, 30), PWA (46 a 53), stock, kardex y mermas (54 a 59), estado de comprobantes y cuota (60 a 62, 64), formato del Excel (68, 70), PWA de 9b (74 a 77) | 9a y 9b | no | Pantallas y lecturas. Lo que tienen de crítico (quién ve qué, qué empresa, que cuadren) lo cubren P1 a P4. |
| P3 (9c) · El cambio de boleta a factura no cambia las ventas netas: qué nota se excluye, en el resumen, el consolidado y por sucursal, con rechazos y reemisiones; el X, la Z y los turnos sin cambio (criterios 78 a 82) | 9c | sí | «Cálculo de montos» y «reportes X y Z»: es la cifra de ventas netas que mira el dueño, y debe seguir cuadrando con lo guardado. |
| P4 (9c) · El cambio en el reporte de control: aparece una vez, identificado, sin monto de pérdida, y los totales siguen siendo la suma de los eventos (criterio 83); los rechazos nuevos de la exportación no auditan (criterios 86 y 90) | 9c | sí | «Trazabilidad de autor y auditoría». |
| P1 (9c) · Aislamiento de recursos entre empresas: el cupo de exportaciones, su liberación, el tope de tiempo por sentencia y la vía única para fijarlo en la transacción (criterios 86 a 91) | 9c | sí | Una empresa que exporta no puede dejar sin conexiones a otra; y el tope se fija con una vía nueva de la guarda de la API, que es la pieza del aislamiento (RLS). El orquestador lo propuso como «P4/aislamiento»; aquí queda en P1, que es la parte de aislamiento, y la auditoría de los rechazos en P4. |
| PWA de 9c (85, 92) | 9c | no | Textos y mensajes. |

## Glosario

- **Día operativo:** el día de trabajo de la sucursal según su hora de corte (002, `diaOperativo`): un cobro a las 02:00 del 5 con corte a las 05:00 es del día 4. Los reportes de ventas agrupan por el día operativo **guardado** en el comprobante (006, criterio 74), no lo recalculan.
- **Fecha de emisión:** la fecha de Lima del cobro, la que ve SUNAT (006, criterio 74). La usan el estado de comprobantes del mes y el Excel (pregunta 14).
- **Venta:** un comprobante nacido de un cobro (`cobro_id` no nulo), con cualquier estado ante SUNAT (006, criterio 136). Las notas de crédito, las reemisiones y las facturas de cambio **no** son ventas.
- **Rango:** `desde` y `hasta`, días operativos `AAAA-MM-DD`, inclusive (pregunta 9).
- **Alcance:** las sucursales que una persona puede ver en reportes: la activa para el Supervisor; para el Administrador, las de su empresa en las que es Administrador (`sucursalesElegibles`, como el panel de 006) con el módulo `REPORTES` (preguntas 10 y 11).
- **Consolidado:** el reporte de todas las sucursales del alcance del Administrador a la vez (sin `sucursalId`).
- **Sin mozo:** las ventas de órdenes `MOSTRADOR`, `PARA_LLEVAR` y `DELIVERY`, que no tienen mozo (008).
- **Sin desglose:** el importe de las líneas "por consumo" de los cobros en partes iguales (`IGUALES`), que no dicen de qué producto son (pregunta 3).
- **Evento de control:** una fila de auditoría de anulación de ítem, anulación de orden, descuento aplicado o quitado, cortesía aplicada o quitada, o nota de crédito emitida (pregunta 7).
- **Solicitante:** quien hizo la acción (el actor de la fila de auditoría). **Autorizador:** quien dio su clave (`autorizado_por_id`); si no hubo clave, la persona lo hizo con el permiso de su rol.
- **Merma:** un movimiento `MERMA` del kardex, manual, de una anulación o del cierre del día (007).
- **Cuota:** la cantidad de comprobantes del mes que incluye el plan de la sucursal (002); **emitidos** y **excedente**, los del consumo que guarda plataforma.
- **Nota del cambio (9c):** la nota de crédito de un cambio de boleta a factura, y sus reemisiones (criterio 78). No cuenta en las notas de crédito ni en las ventas netas de Reportes.

## Criterios de aceptación

Rigen las convenciones de 004 a 008: empresas **A** y **B** dadas de alta por la vía de plataforma, cada una con dos sucursales (S1 y S2 en A) y usuarios de cada rol; "el Supervisor" es una sesión de un usuario de A con rol `SUPERVISOR` en S1 activa (igual los demás roles); "el Administrador" es Administrador de A en S1 y S2, con S1 activa; horas con el reloj de la API, de Lima; errores `{ codigo, mensaje, campos? }` sin detalles de PostgreSQL; montos como texto con 2 decimales, sumados en `NUMERIC` o con `decimal.js` (nunca con números de coma flotante); ids UUID en minúsculas; entradas estrictas (un parámetro desconocido es 400 `DATOS_INVALIDOS`) que nunca aceptan `empresaId`. "Reportes" es la guarda de todas las rutas de esta sección: `@RequiereModulo('REPORTES')` (implica sucursal activa) más `@AlcanceDeReportes('SUCURSAL')` (Supervisor o Administrador según `alcanceReportes`); "Reportes de empresa" es lo mismo con `@AlcanceDeReportes('EMPRESA')` (solo Administrador).

**Datos de ejemplo.** La carta y las cuentas de 006: emisor E1 en S1 y E2 en S2, "Caja 1" en S1, hora de corte 05:00 en las dos sucursales, plan con todos los módulos (también `REPORTES`). **Día D** = día operativo `2026-12-03`. **Turno T1** (Caja 1 de S1, del Cajero, abierto el día D): las cinco boletas del ejemplo del criterio 29 de 006 (cuenta C en efectivo, cuenta "Lomo + producto gravado" de `"33.34"` en efectivo con redondeo `"0.04"`, cuenta C con tarjeta de crédito, cuenta C con débito `"40.00"` + Yape `"29.20"` y cuenta C con Plin). Las tres primeras cuentas C son de mesas del mozo **Ana**, la de Plin de una mesa del mozo **Luis**, y la de `"33.34"` es una venta de mostrador. Su X es `ventas { total "310.14", cantidad 5, porTipo [{ BOLETA, 5, "310.14" }], descuentos "0.00", cortesias "0.00", igv "44.84", icbper "4.00", redondeos "0.04", vueltos "47.50" }` y `porMedio` EFECTIVO `{ 2, "102.50" }`, TARJETA_CREDITO `{ 1, "69.20" }`, TARJETA_DEBITO `{ 1, "40.00" }`, YAPE `{ 1, "29.20" }`, PLIN `{ 1, "69.20" }`. **Turno T2** (S2, día D): una cuenta C cobrada en efectivo (`"69.20"`, recibido `"70.00"`, vuelto `"0.80"`). **B** tiene el mismo día una venta de `"500.00"` y una anulación con clave.

---

## Entrega 9a · Ventas y control

### Acceso y alcance (matriz, fila Reportes; P2)

1. **Rutas.** Todas las rutas de esta sección son `GET` bajo `/reportes/…` (tabla de endpoints), llevan "Reportes" (o "Reportes de empresa" donde se indica), ninguna es pública (la lista cerrada de rutas públicas de 002 no cambia) y ninguna cuelga de los prefijos que cierran las pruebas de clasificación de 004 a 008 (`/turnos`, `/cajas`, `/cuentas`, `/comprobantes`, `/facturacion`, `/inventario`, `/pedidos`, `/ordenes`, `/sucursales/:id/…` y los demás). Una prueba recorre las rutas registradas en Nest y falla si una ruta de `/reportes` no tiene la guarda o si aparece una ruta nueva fuera de `/reportes` en este módulo.
2. **Rechazos por rol.** El Mozo y Cocina/Barra reciben 403 `PROHIBIDO` en todas las rutas de `/reportes`, con contraseña y con PIN. El **Cajero** también recibe 403 `PROHIBIDO` en todas (pregunta 2): su reporte sigue siendo el X de sus turnos (006, criterios 29 y 100), que no cambia: `GET /turnos/:id/reporte` de su turno responde 200 igual que antes y el de otro turno, 403. El Supervisor y el Administrador reciben 200. El rol que cuenta es el de la sucursal activa: un usuario que es Cajero en S1 y Supervisor en S2 recibe 403 con S1 activa y 200 con S2.
3. **Sesión, sucursal y módulo.** Sin sesión, 401 `NO_AUTENTICADO`; sin sucursal activa, 409 `SUCURSAL_NO_ELEGIDA`; con la sucursal activa sin el módulo `REPORTES` en su plan, 403 `MODULO_NO_INCLUIDO` (pregunta 10). Orden de los rechazos: 401, 409, 403 de rol, 403 de módulo, 400 de entrada, 404. Ningún rechazo escribe nada.
   - **Actualización (9c):** en `GET /reportes/comprobantes/exportacion` el orden completo es 401, 409, 403 de rol, 403 de módulo, 405 (`HEAD`), 400, 404 (y 403 `MODULO_NO_INCLUIDO` de la sucursal pedida), **429 `EXPORTACION_OCUPADA`**, 422 `EXPORTACION_DEMASIADO_GRANDE` y **503 `EXPORTACION_DEMORADA`** (criterio 87). Las demás rutas no cambian.
4. **Alcance del Supervisor.** El Supervisor ve solo la sucursal activa. Si manda `sucursalId` (aunque sea la activa), 400 `DATOS_INVALIDOS` con `campos.sucursalId` ("Solo el Administrador puede elegir la sucursal"), como el panel de 006 (criterio 169). Con S1 activa nunca ve nada de S2.
5. **Alcance del Administrador** (HU-35: "ve todas sus sucursales y el consolidado"). Sin `sucursalId`, el reporte es el **consolidado** de su alcance (pregunta 11): las sucursales de A en las que es Administrador (`sucursalesElegibles`), más la activa, que tienen el módulo `REPORTES`; la respuesta lista en `sucursales` las incluidas y en `sucursalesSinModulo` las que se dejaron fuera por el plan (pregunta 10). Con `sucursalId` de una de ellas, el reporte de esa sola, sin cambiar la sucursal activa. Con `sucursalId` de una sucursal de B, inexistente o en la que no es Administrador, 404 `NO_ENCONTRADO` con el mismo cuerpo en los tres casos; con una suya sin el módulo `REPORTES`, 403 `MODULO_NO_INCLUIDO`.
6. **Rango.** `desde` y `hasta` son días operativos `AAAA-MM-DD`, inclusive. Por defecto, los dos son el día operativo actual de la sucursal activa (con su hora de corte). `desde` posterior a `hasta`, una fecha inválida o un rango de más de 93 días (pregunta 9) responden 400 `DATOS_INVALIDOS` con `campos`. Un rango en el futuro responde 200 con todo en cero.
   - **Actualización (cierre de 9a):** con un solo extremo (`desde` o `hasta`), el que falta toma el día operativo actual de la sucursal activa y el rango completo se valida después: un rango invertido o de más de 93 días responde 400, también así. `hasta=9999-12-31` responde 200 con todo en cero en las cinco rutas de 9a (falla F1 de la ronda 1).
7. **Suspensión** (diseño: "Aun suspendido, el cliente puede consultar y exportar sus datos"). Con la sucursal activa o alguna del alcance suspendida, todas las rutas de esta sección responden como sin suspensión (la suspensión solo bloquea abrir caja, 002, criterio 82).
8. **Solo lectura.** Ninguna ruta de 9a escribe (ni auditoría, ni idempotencia, ni eventos) ni bloquea filas (`FOR UPDATE` o `FOR NO KEY UPDATE`): una prueba cuenta las filas de auditoría, idempotencia y turnos antes y después, y un cobro simultáneo a un reporte no espera por él. Las respuestas llevan `Cache-Control: private, no-store`. No piden `Idempotency-Key` ni clave de supervisor.

### Respuestas comunes (no crítica)

9. **Montos y formato.** Todo monto es texto con 2 decimales que sale de una suma en `NUMERIC` (o de `decimal.js` al combinar resultados de dos módulos); ningún reporte calcula IGV, ICBPER, descuentos, cortesías ni redondeos: suma los guardados en `comprobante`, `cobro`, `pago`, `movimiento_caja` y `comprobante_linea`. Cada respuesta trae `generadoEn` (instante de la API), `desde`, `hasta` y `sucursales: [{ id, nombre }]` (las incluidas).
10. **Consultas acotadas.** Cada reporte hace un número de consultas que no depende de cuántos comprobantes, turnos o eventos hay (consultas por lotes de a lo más 5 000 ids); las listas largas (turnos, eventos de control, mermas) van paginadas de a 50 con cursor. Medición en `plan.md` (T-medición): el resumen de un consolidado de dos sucursales con 20 000 comprobantes en 93 días responde en menos de 3 s en el entorno de pruebas.

### Resumen de ventas (HU-35, RF-79; P3)

11. **Forma.** `GET /reportes/ventas/resumen?desde&hasta&sucursalId` (Reportes) responde 200 `reporteVentas` `{ generadoEn, desde, hasta, sucursales, sucursalesSinModulo, ventas: { total, cantidad, porTipo: [{ tipo, cantidad, total }], porMedio: [{ medio, cantidad, monto }], descuentos, cortesias, igv, icbper, redondeos, vueltos }, simulados: { cantidad, total }, notasCredito: { cantidad, total, devuelto }, ventasNetas, porDia: [{ dia, cantidad, total }], porSucursal: [{ sucursalId, nombre, cantidad, total, notasCredito }], porTipoOrden: [{ tipo, cantidad, total }], porCanal: [{ canal, cantidad, total }] }`.
12. **Qué cuenta como venta.** Los comprobantes con `cobro_id` no nulo de las sucursales del alcance cuyo `dia_operativo` guardado está en el rango, con cualquier estado ante SUNAT (también `RECHAZADO` o `ANULADO`) y simulados o no. No cuentan las notas de crédito, las reemisiones ni las facturas de cambio (006, criterio 136): reemitir un comprobante rechazado del día D no cambia `ventas`, y una nota de crédito sobre una boleta del día D tampoco (va en `notasCredito`, criterio 16). `simulados` cuenta los de ese conjunto emitidos con el PSE en modo simulado (ya están dentro de `ventas`).
   - **Actualización (9c):** la nota de crédito de un cambio de boleta a factura tampoco va a `notasCredito` (criterios 78 y 79). La factura del cambio sigue sin ser venta (no tiene `cobro_id`) y la boleta cambiada sigue contando una vez, en su día operativo, aunque quede `ANULADO`.
13. **Misma definición que el X.** Cada campo de `ventas` se define como en el X (006, criterio 29): `total` = Σ `total` de los comprobantes (con ICBPER, sin restar el redondeo); `cantidad` = cuántos; `porTipo` en el orden de `TIPOS_COMPROBANTE` (solo los que tienen alguno); `porMedio` = los cinco medios en el orden de `MEDIOS_PAGO`, con `cantidad` = cuántos pagos y `monto` = Σ `pago.monto` de los cobros de esos comprobantes (un medio sin pagos, `{ cantidad: 0, monto: "0.00" }`); `descuentos` = Σ `descuentos`; `cortesias` = Σ (`op_gratuitas` + `igv_gratuitas`); `igv`, `icbper`; `redondeos` y `vueltos` = Σ de los cobros. Con solo el turno T1 en S1 el día D, `GET /reportes/ventas/resumen?desde=2026-12-03&hasta=2026-12-03` (Supervisor) responde exactamente los `ventas` y `porMedio` del X de T1 (datos de ejemplo).
14. **Cuadre por medio de pago.** En toda respuesta, Σ `porMedio.monto` + `redondeos` = `ventas.total` (en el ejemplo, 310.10 + 0.04 = 310.14) y Σ `porTipo.total` = `ventas.total`. Prueba de propiedad: con cobros al azar (medios combinados, efectivo con redondeo, partes por ítems e iguales, descuentos y cortesías), la igualdad se cumple siempre.
15. **Desgloses que cuadran.** `porDia` trae cada día del rango en orden, también los días sin ventas (`{ dia, cantidad: 0, total: "0.00" }`); `porSucursal`, cada sucursal incluida (también sin ventas) por nombre; `porTipoOrden`, los cuatro de `TIPOS_ORDEN` y `porCanal`, los tres de `CANALES_ORDEN`, siempre todos y en ese orden (pregunta 6), con el tipo y el canal de la orden de cada comprobante. Σ de cada desglose = `ventas.total` y Σ de sus `cantidad` = `ventas.cantidad`. En el ejemplo (S1, día D): `porTipoOrden` MESA `{ 4, "276.80" }`, MOSTRADOR `{ 1, "33.34" }`, PARA_LLEVAR y DELIVERY en cero; `porCanal` SALON `{ 5, "310.14" }`.
16. **Notas de crédito y ventas netas** (pregunta 5). `notasCredito` = las notas de crédito de las sucursales del alcance con `dia_operativo` en el rango, sin contar la que fue reemplazada por una reemisión (la misma regla del X, 006 criterio 136): `cantidad`, `total` = Σ `total` y `devuelto` = Σ de los egresos de caja ligados a ellas. `ventasNetas` = `ventas.total` − `notasCredito.total`. Ejemplo: una nota de crédito de 1 Lomo (`"28.00"`) del día D devuelta en efectivo → `notasCredito { 1, "28.00", "28.00" }`, `ventasNetas "282.14"`, y `ventas` no cambia. `porSucursal.notasCredito` es el `total` de las de cada sucursal.
   - **Actualización (cierre de 9a):** `devuelto` suma los egresos de caja de la nota y de las notas rechazadas que reemplazó, en cadena, porque ahí quedó lo devuelto (006, criterio 134).
   - **Actualización (9c, pendiente (a)):** `notasCredito` (`cantidad`, `total` y `devuelto`), `ventasNetas` y `porSucursal.notasCredito` no cuentan la nota de crédito de un cambio de boleta a factura (criterios 78 y 79): un cambio no devuelve dinero ni cambia lo vendido, así que no baja las ventas netas. Las notas de crédito emitidas después **sobre la factura del cambio** sí cuentan, como cualquier otra (criterio 80). El consolidado sigue siendo la suma de las sucursales (criterio 17).
17. **Consolidado = suma de sucursales.** El Administrador sin `sucursalId` el día D recibe `ventas.total "379.34"`, `cantidad 6`, EFECTIVO `{ 3, "171.70" }`, `vueltos "48.30"` y `porSucursal` S1 `"310.14"`, S2 `"69.20"`; cada campo de `ventas`, `porMedio`, `simulados`, `notasCredito` y cada fila de `porDia`, `porTipoOrden` y `porCanal` es la suma exacta de los mismos campos pedidos con `sucursalId` de cada sucursal (prueba de propiedad con ventas al azar en S1 y S2).
18. **Día operativo guardado.** Un cobro de S1 a las 02:00 del 4 de diciembre (Lima) cuenta en el día D (`2026-12-03`) y no en el 4; uno a las 05:00 del 4, en el 4. El reporte usa el `dia_operativo` del comprobante: si después se cambia la hora de corte de S1, los comprobantes ya emitidos no cambian de día.
19. **Cuadre bajo concurrencia.** Con 20 cobros de S1 en curso mientras se piden 20 resúmenes de S1 a la vez, cada respuesta cumple los cuadres de los criterios 14 y 15 (cada comprobante cuenta con todos sus pagos o no cuenta), y una vez terminados los cobros, el resumen incluye los 20. El reporte no bloquea los cobros (criterio 8).
20. **Turno abierto.** Los cobros ya confirmados de un turno abierto cuentan igual que los de uno cerrado; cerrar el turno (Z) no cambia el resumen de ese día.

### Ventas por turno (RF-79; cuadre P3)

21. **Lista.** `GET /reportes/ventas/turnos?desde&hasta&sucursalId&cursor` (Reportes) responde 200 `{ generadoEn, desde, hasta, sucursales, sucursalesSinModulo, turnos: [turnoDeReporte], siguiente }` con los turnos de las sucursales del alcance cuyo **día operativo de apertura** está en el rango (pregunta 21), del más reciente al más antiguo por `abiertoEn` (y por id ante empate), 50 por página, con `siguiente` (cursor opaco) o `null`. `turnoDeReporte` es `{ id, sucursal: { id, nombre }, caja: { id, nombre }, responsable: { id, nombre }, diaOperativo, estado, abiertoEn, cerradoEn, cerradoPor: { id, nombre } | null, ventas: { total, cantidad, porMedio, redondeos, vueltos }, notasCredito: { cantidad, total, devuelto }, diferencias: [{ medio, diferencia }] | null }`. Un cursor alterado o de otra consulta responde 400 `DATOS_INVALIDOS`.
22. **Cada turno igual a su X o su Z.** Para cada turno de la lista, `ventas.total`, `ventas.cantidad`, `porMedio`, `redondeos`, `vueltos` y `notasCredito` son exactamente los de `GET /turnos/:id/reporte` de ese turno (el X si está abierto, la Z si está cerrado) pedidos en el mismo momento sin cobros en curso; `diferencias` es `null` en un turno abierto y, en uno cerrado, la diferencia guardada de cada medio con conteo (006, criterio 31). T1 del ejemplo: `ventas.total "310.14"`, `cantidad 5`, el mismo `porMedio`.
   - **Actualización (cierre de 9a):** en `notasCredito` de cada turno, `devuelto` suma lo mismo que en el criterio 16.
   - **Actualización (9c):** no cambia. La nota de un cambio a factura se emite sin devolución y por eso sin turno (006, criterios 144 y 150), así que nunca estuvo en el X, en la Z ni en `turnos[].notasCredito`; cada turno sigue siendo igual a su X o su Z (criterio 82).
23. **Turno que cruza días.** Un turno abierto el día D que cobra después de la hora de corte aparece una sola vez, en el día D, con todas sus ventas; esas ventas tardías sí cuentan en el resumen del día siguiente (criterio 18). La PWA lo explica bajo la lista ("Cada turno aparece en el día en que se abrió").
24. **Responsables inactivos.** Un turno de un usuario desactivado o eliminado muestra su nombre (como `UsuariosConsultaService.nombres`).

### Ventas por producto y familia (RF-79; cuadre P3)

25. **Forma.** `GET /reportes/ventas/productos?desde&hasta&sucursalId&agrupar=PRODUCTO|FAMILIA` (Reportes; `agrupar` por defecto `PRODUCTO`) responde 200 `{ generadoEn, desde, hasta, sucursales, sucursalesSinModulo, agrupar, filas: [{ id, nombre, familia: { id, nombre } | null, cantidad, cantidadCortesia, importe }], sinDesglose: { comprobantes, importe }, icbper, total }`, con las filas ordenadas por `importe` de mayor a menor y luego por nombre, sin paginar (una fila por producto o familia con ventas). Con `agrupar=FAMILIA`, `id` y `nombre` son de la familia y `familia` es `null`.
26. **De dónde sale** (pregunta 3). De las líneas guardadas de los comprobantes del criterio 12 (`comprobante_linea`), con su ítem: `cantidad` = Σ unidades de las líneas no gratuitas, `cantidadCortesia` = Σ unidades de las gratuitas, `importe` = Σ `neto` de las líneas (lo cobrado con IGV, ya con descuentos; una cortesía suma 0). El producto de cada ítem lo da pedidos y su nombre y familia vigentes los da carta (también de un producto desactivado). Un combo cuenta como su producto (no sus componentes) y los modificadores van dentro del precio de su línea. Ejemplo: dos cuentas C cobradas en S1 con modo `TOTAL` → Lomo saltado `{ cantidad 4, importe "112.00" }`, Gaseosa 1 L `{ 2, "18.00" }`, Mandarina `{ 2, "6.00" }`, Bolsa plástica `{ 4, "0.40" }`, `icbper "2.00"`, `total "138.40"`.
   - **Actualización (cierre de 9a, criterios 26 y 27):** en los cobros `TOTAL` e `ITEMS` con formato `CONSUMO`, el importe por producto sale de `comprobante.detalle_parte.porItem`, sin las bolsas (que tienen su línea con ítem). `sinDesglose` es solo para los cobros en partes `IGUALES` (falla F2 de la ronda 1).
27. **Partes iguales.** Las líneas "por consumo" de un cobro en partes iguales (sin ítem) suman en `sinDesglose` (`comprobantes` = cuántos comprobantes tienen alguna, `importe` = Σ su `neto`); las líneas con ítem de esos mismos comprobantes (por ejemplo, las bolsas) van a su producto.
   - **Actualización (cierre de 9a):** ver la nota del criterio 26: solo las partes `IGUALES` van a `sinDesglose`.
28. **Por familia.** Con `agrupar=FAMILIA`, cada fila suma las de los productos de esa familia; las sumas de `cantidad`, `cantidadCortesia` e `importe` son iguales a las de `agrupar=PRODUCTO` con los mismos filtros.
29. **Cuadre con el resumen.** En toda respuesta, Σ `filas.importe` + `sinDesglose.importe` + `icbper` = `total`, y `total` = `ventas.total` del resumen con los mismos filtros (prueba de propiedad con cobros al azar en modo `TOTAL`, `ITEMS` e `IGUALES`, descuentos por ítem y por cuenta, y cortesías).

### Ventas por mozo (RF-79, HU-35; cuadre P3)

30. **Forma.** `GET /reportes/ventas/mozos?desde&hasta&sucursalId` (Reportes) responde 200 `{ generadoEn, desde, hasta, sucursales, sucursalesSinModulo, filas: [{ mozo: { id, nombre } | null, ordenes, comprobantes, total }], total }`, con los mozos por `total` de mayor a menor y la fila "Sin mozo" (`mozo: null`) al final si tiene ventas.
31. **Atribución** (pregunta 4). Cada comprobante del criterio 12 suma al mozo de su orden (el `mozo_id` vigente de la orden al leer; la orden de un comprobante de mesas unidas es la principal). Las órdenes `MOSTRADOR`, `PARA_LLEVAR` y `DELIVERY` van a "Sin mozo" (008). `ordenes` = cuántas órdenes distintas; `comprobantes` = cuántos comprobantes. Un mozo desactivado muestra su nombre. Ejemplo (S1, día D): Ana `{ ordenes 3, comprobantes 3, "207.60" }`, Luis `{ 1, 1, "69.20" }`, Sin mozo `{ 1, 1, "33.34" }`.
32. **Cuadre.** Σ `filas.total` = `total` = `ventas.total` del resumen con los mismos filtros, y Σ `comprobantes` = `ventas.cantidad`.

### Reporte de control (HU-36, RF-80; P4)

33. **Forma.** `GET /reportes/control?desde&hasta&sucursalId&usuarioId&tipo&cursor` (Reportes) responde 200 `reporteControl` `{ generadoEn, desde, hasta, sucursales, sucursalesSinModulo, totales: [{ tipo, cantidad, monto }], usuarios: [{ id, nombre }], eventos: [eventoDeControl], siguiente }`. `eventoDeControl` es `{ id, tipo, ocurridoEn, sucursal: { id, nombre }, solicitante: { tipo: 'PERSONA', id, nombre } | { tipo: 'SOPORTE' } | { tipo: 'SISTEMA' }, autorizadoPor: { id, nombre } | null, conClave, motivo, descripcion, cantidad, monto, destinoStock, mesas, ordenId, equipo: { id, nombre } | null }`. `tipo` es uno de `TIPOS_EVENTO_CONTROL`: `ANULACION_ITEM`, `ANULACION_ORDEN`, `DESCUENTO`, `DESCUENTO_QUITADO`, `CORTESIA`, `CORTESIA_QUITADA` y `NOTA_CREDITO` (pregunta 7).
34. **Cada evento, una vez.** Cada fila de auditoría de las acciones `anular_item`, `anular_orden`, `aplicar_descuento`, `quitar_descuento`, `aplicar_cortesia`, `quitar_cortesia` y `emitir_nota_credito` de las sucursales del alcance, con `ocurrido_en` dentro del rango (criterio 37), aparece exactamente una vez, y ninguna otra cosa aparece. Prueba: tras una secuencia al azar de esas acciones (con y sin clave, por el Mozo con clave del Supervisor, por el Supervisor y el Administrador sin clave, réplicas y rechazos), el conjunto de `id` de todas las páginas es igual al de las filas de auditoría de esas acciones; las réplicas y los rechazos no agregan eventos (la auditoría ya no los registra).
35. **Quién pidió y quién autorizó.** `solicitante` es el actor guardado en la fila (persona con su nombre, `SOPORTE` para una sesión de soporte, `SISTEMA` si no hubo persona); `autorizadoPor` es la persona de `autorizado_por_id` y `conClave: true` si la fila trae `autorizacion_id`; sin clave, `autorizadoPor: null` y `conClave: false` (lo hizo con el permiso de su rol). `equipo` es el equipo recordado desde el que se hizo (con su nombre) o `null`. Ejemplo: el Mozo Ana anula 1 Lomo saltado enviado con la clave del Supervisor Carlos y motivo "Cliente se retiró" → `{ tipo: 'ANULACION_ITEM', solicitante: Ana, autorizadoPor: Carlos, conClave: true, motivo: 'Cliente se retiró', descripcion: 'Lomo saltado', cantidad: 1, monto: "28.00", destinoStock: 'VUELVE' o 'MERMA' (de `DESTINOS_STOCK`), … }`. Los nombres son los vigentes, también de usuarios desactivados.
   - **Actualización (cierre de 9a):** `SOPORTE` solo si la fila guarda un superadministrador como actor; `SISTEMA` si no hubo persona ni superadministrador.
36. **Montos y detalle.** `monto` sale del `detalle` guardado en la fila, sin recalcular: `totalAnulado` (anulaciones), `monto` (descuentos, el del momento en que se aplicó o quitó), `valorReferencial` (cortesías) y `total` (notas de crédito); `cantidad`, de `cantidadAnulada` o `cantidad` (null en descuentos por cuenta y anulación de orden); `descripcion`, el nombre del producto, "Toda la cuenta" para un descuento por cuenta, "Orden de Mesa 4" (con las mesas) o "Venta de mostrador" para una anulación de orden, y el número de la nota (`BC01-00000003`) para una nota de crédito; `destinoStock` solo en anulaciones. Una fila con un `detalle` sin el monto (filas viejas) sale con `monto: null` y no suma. `totales` trae los siete tipos en el orden de `TIPOS_EVENTO_CONTROL`, con `cantidad` y `monto` = Σ (con `decimal.js` o `NUMERIC`) de **todos** los eventos del filtro, no solo de la página.
   - **Actualización (9c, pendiente (a)):** la nota de crédito de un cambio de boleta a factura (`detalle.tipoNota = 'CAMBIO_A_FACTURA'`) sigue siendo un evento `NOTA_CREDITO`, pero con `monto: null` (no es una pérdida) y la descripción `BC01-00000003 · Cambio a factura de B001-00000124 por F001-00000010`; cuenta en `totales[NOTA_CREDITO].cantidad` y no en su `monto` (criterio 83).
37. **Rango por día operativo.** Un evento de una sucursal está en el rango si `ocurrido_en` ∈ [inicio del día operativo `desde`, inicio del día operativo siguiente a `hasta`), con la hora de corte vigente de **esa** sucursal (`inicioDeDiaOperativo`). Una anulación de S1 a las 02:00 del 4 de diciembre aparece con `desde=hasta=2026-12-03` y no con `2026-12-04`.
38. **Filtros** (HU-36: "por fecha, sucursal y usuario"). `sucursalId` sigue los criterios 4 y 5; `usuarioId` deja los eventos en los que esa persona es el solicitante **o** el autorizador (pregunta 8); `tipo` (uno o varios, repetido) deja esos tipos. `totales` y `usuarios` se calculan con los mismos filtros salvo `tipo` y `usuarioId` respectivamente, para que la pantalla pueda cambiar de filtro sin perder las cifras. `usuarios` = las personas que aparecen como solicitante o autorizador en el rango y las sucursales del filtro, por nombre.
   - **Actualización (cierre de 9a, falla F3 de la ronda 1):** `totales` aplica todos los filtros salvo `tipo`, y `usuarios` todos salvo `usuarioId`, así que `usuarios` sí respeta `tipo`. La prueba que decía lo contrario se corrigió.
39. **Usuario ajeno.** Un `usuarioId` de B, inexistente o sin eventos responde 200 con `eventos: []`, `totales` en cero y `siguiente: null`, el mismo cuerpo en los tres casos (no revela si existe). Un `usuarioId` que no es UUID, 400.
40. **Paginado.** Del más nuevo al más antiguo por (`ocurrido_en`, `id`), 50 por página, con cursor opaco: recorrer todas las páginas da cada evento una vez, aunque se registren eventos nuevos mientras tanto (aparecen al volver a la primera página). Un cursor alterado o de otra consulta (otro filtro), 400 `DATOS_INVALIDOS`.
41. **Fiel a la auditoría.** El reporte no lee las tablas `anulacion_item`, `descuento` ni `cortesia` de pedidos: sale de la auditoría, que es inmutable y guarda solicitante y autorizador (006, criterio 46). Ningún evento muestra un solicitante o un autorizador distinto del guardado en su fila, aunque después cambie el rol o el nombre de la sucursal (la sucursal es la de la fila).

### Aislamiento (P1)

42. **Nada de B.** Con las ventas y la anulación de B del ejemplo, ningún reporte de 9a de A (Supervisor y Administrador, por sucursal y consolidado) trae montos, eventos, nombres, mozos, productos ni usuarios de B, y sus totales son los del ejemplo. Con la sesión del Administrador de B, los reportes de B no traen nada de A.
43. **Ids de B.** Un `sucursalId` de B responde 404 (criterio 5); un `usuarioId` de B, 200 vacío (criterio 39); un cursor de una consulta de B usado en A, 400. El mismo UUID de producto o de orden repetido entre empresas no mezcla filas.
44. **Concurrencia entre empresas.** 100 peticiones a los cinco reportes de 9a alternando A y B con un pool de 2 conexiones: cada respuesta trae solo datos de su empresa y los mismos totales que pedidas de a una.
45. **Sin SQL propio.** Ningún archivo de `apps/api/src/modulos/reportes/` contiene SQL ni usa la conexión: todo pasa por los servicios de consulta de los módulos dueños, que corren en la transacción de la petición con la empresa fijada (una prueba revisa los fuentes). Ninguna consulta usa la conexión de plataforma.

### PWA (no crítica)

46. **Destino "Reportes"** (pregunta 12). Aparece en la barra para quien tiene `alcanceReportes(rol)` igual a `SUCURSAL` o `EMPRESA` y el módulo `REPORTES` en el plan de la sucursal activa: el Supervisor queda con Salón, Caja, Cocina, Inventario y Reportes ("Disponibilidad" pasa a ser un acceso dentro de Cocina, como ya es para el Administrador); el Administrador, con Salón, Caja, Cocina, Reportes y Ajustes ("Carta" pasa a Ajustes › Carta). El Cajero, el Mozo y Cocina/Barra no lo ven. La pantalla se carga bajo demanda.
47. **Filtros.** Arriba de cada reporte: periodo (Hoy, Ayer, Esta semana, Este mes, Mes anterior y Personalizado, con el máximo de 93 días), y para el Administrador la sucursal ("Todas" = consolidado, o una de las suyas). Los filtros viven en la dirección (`?desde&hasta&sucursal`) para compartir y volver. El Supervisor ve el nombre de su sucursal sin selector.
48. **Ventas › Resumen.** Total vendido grande, cantidad de comprobantes, ventas netas y notas de crédito; por medio de pago (cinco filas con monto y porcentaje, más redondeos y vueltos); por día (barras horizontales hechas con CSS, sin librería de gráficos); por sucursal (solo en el consolidado); por tipo de orden y canal; descuentos, cortesías, IGV e ICBPER; "Incluye N comprobantes simulados" cuando hay.
49. **Ventas › Turnos, Productos y Mozos.** Turnos: lista con caja, responsable, estado, ventas y diferencias de arqueo, "Cargar más" con el cursor y el enlace al X o la Z del turno en Caja. Productos: tabla con cantidad, cortesías e importe, el selector Producto/Familia y la fila "Sin desglose (partes iguales)". Mozos: tabla con "Sin mozo" al final.
   - **Actualización (cierre de 9a):** el enlace de cada turno dice «reporte X» (abierto) o «reporte Z» (cerrado) y lleva a `/caja/turnos/:id` (ver «Contrato»). Solo enlaza los turnos de la sucursal activa; los de otra sucursal aparecen sin enlace.
50. **Control.** Totales por tipo arriba (tocar uno filtra); filtros de usuario (de `usuarios`) y tipo; lista con hora, sucursal (en el consolidado), tipo, qué, monto, motivo, quién pidió, quién autorizó ("Con su rol" cuando no hubo clave) y equipo; "Cargar más".
51. **Estados.** Cargando, vacío ("No hay ventas en este periodo"), error con reintento, y sin conexión: "Los reportes necesitan conexión" (no se guardan en el equipo). La pantalla no se refresca sola; tiene "Actualizar" y muestra `generadoEn`.
52. **Presupuesto.** El código de Reportes va en su propio pedazo cargado bajo demanda, sin librerías nuevas en la PWA; el pedazo inicial no crece (presupuesto de 006, criterio 119). Se mide en T1 y en el cierre.
53. **E2E.** Con Playwright: el Cajero cobra una cuenta C en efectivo; el Supervisor abre Reportes › Ventas y ve `S/ 69.20` en el total y en Efectivo; anula un ítem con clave en otra mesa y lo ve en Control con su nombre como autorizador; el Cajero no ve "Reportes".

---

## Entrega 9b · Stock, comprobantes y Excel

### Stock, kardex y mermas (RF-81; no crítica salvo su aislamiento)

54. **Stock.** `GET /reportes/inventario/stock?sucursalId&control&buscar` (Reportes) responde 200 `{ generadoEn, sucursales: [stockSucursal], totalValorizado }`, con `stockSucursal` = la misma respuesta de `GET /inventario/stock` de 007 (criterios 46 y 85) para esa sucursal (`{ sucursalId, diaOperativo, productos, totalValorizado }`, con el saldo vigente y el valorizado al costo promedio), sin cambiar la sucursal activa; `totalValorizado` general = Σ de las sucursales. Para el Supervisor, solo la activa; para el Administrador sin `sucursalId`, cada sucursal de su alcance que tenga el módulo `INVENTARIO` (pregunta 10).
   - **Actualización (cierre de 9b):** la respuesta lleva `sucursalesSinModulo` (`reporteStockSchema`): las sucursales del alcance que carecen de `REPORTES` o de `INVENTARIO` (pregunta 10, que exige los dos; el texto del criterio solo nombra `INVENTARIO`). No entran en `sucursales` ni en `totalValorizado`.
55. **Igual que Inventario.** Para la sucursal activa, `sucursales[0]` es igual, campo por campo, a `GET /inventario/stock` con los mismos filtros. Una sucursal pedida sin el módulo `INVENTARIO`, 403 `MODULO_NO_INCLUIDO`.
56. **Kardex** (pregunta 13). `GET /reportes/inventario/kardex/:productoId?sucursalId&desde&hasta&antesDe&limite` (Reportes) responde lo mismo que `GET /inventario/productos/:productoId/kardex` de 007 (criterio 47) para esa sucursal (la activa para el Supervisor; la pedida o la activa para el Administrador), con el cierre pendiente arriba. Un producto de B o inexistente, 404 con el mismo cuerpo.
57. **Mermas.** `GET /reportes/inventario/mermas?desde&hasta&sucursalId&origen&cursor` (Reportes) responde 200 `{ generadoEn, desde, hasta, sucursales, totales: [{ origen, movimientos, cantidad, costo, sinCosto }], mermas: [{ sucursal, fecha, diaOperativo, pendiente, producto: { id, nombre, familia }, cantidad, origen, motivo, costoTotal, autor }], siguiente }` con los movimientos `MERMA` de las sucursales del alcance (con `INVENTARIO`) y día operativo en el rango, del más nuevo al más antiguo, 50 por página. `origen` es `MERMA` (manual), `ANULACION` o `CIERRE_DIA` (007); `cantidad` en positivo; `autor` como en el kardex.
58. **Cierre pendiente.** Un cierre del día de porciones que ya corresponde y no se registró aparece como lo muestra el kardex (`pendiente: true`, `fecha` y autor del sistema, sin costo), con el día operativo cerrado; el reporte no lo registra (no escribe).
59. **Costo.** `costoTotal` es el guardado en el movimiento (costo promedio de 7b); las porciones y los movimientos sin costo salen con `null`, no suman en `totales.costo` y se cuentan en `totales.sinCosto`. Σ de `totales.cantidad` de las mermas de un producto = Σ de las cantidades `MERMA` de su kardex en el mismo rango.

### Estado de los comprobantes y cuota (RF-82; no crítica salvo el alcance)

60. **Forma.** `GET /reportes/comprobantes?mes&sucursalId` (Reportes; `mes` `AAAA-MM`, por defecto el mes de Lima actual) responde 200 `{ generadoEn, mes, sucursales: [{ sucursal: { id, nombre }, porEstado: { POR_ENVIAR, ENVIADO, ACEPTADO, RECHAZADO, ANULADO }, porTipo: [{ tipo, cantidad, total }], simulados, alertas, cuota: { plan: { id, nombre }, cuota, emitidos, excedente } }], totales: { porEstado, cantidad } }`. Un `mes` inválido, 400.
   - **Actualización (cierre de 9b):** la respuesta lleva `sucursalesSinModulo` (`reporteComprobantesSchema`): las sucursales del alcance sin el módulo `REPORTES`, como en 9a (criterio 5). Lo encontró la revisión (T36) y se corrigió en `2ec292a`; la PWA avisa de esas sucursales desde `85c1bca`.
61. **Qué cuenta.** Todos los comprobantes de la sucursal con `fecha_emision` en el mes (pregunta 14): boletas, facturas, notas de crédito, reemisiones y facturas de cambio, simulados incluidos (contados también en `simulados`). `porEstado` cuenta por el estado actual; `porTipo` usa los tipos de comprobante (con `NOTA_CREDITO_BOLETA` y `NOTA_CREDITO_FACTURA`) con `cantidad` y Σ `total`; `alertas` cuenta los comprobantes de ese mes con alerta vigente según la misma regla del panel de 006.
   - **Actualización (9c):** no cambia. El estado del mes cuenta documentos ante SUNAT, no ventas: la nota y la factura de un cambio a factura siguen contando aquí y en la cuota (criterio 84).
62. **Cuota.** `cuota` sale de plataforma (`SuscripcionService.consumoDeSucursales`) con el consumo guardado de ese mes de Lima y la cuota del plan vigente (002, criterios 78 y 79; `cuota: null` y `excedente: 0` si el plan no tiene cuota); no se recuenta. En un mes sin fallas, `emitidos` = Σ `porEstado` de esa sucursal (prueba no crítica).
63. **Alcance.** El Supervisor ve su sucursal; el Administrador, una o todas las de su alcance (criterios 4 y 5); el Cajero, 403 (su panel de 006 no cambia). Una sucursal de B, 404.
64. **PWA.** Cada estado con alerta enlaza al panel de comprobantes de 006 filtrado por ese estado y mes (solo para quien ve el panel).

### Exportación a Excel para el contador (HU-37, RF-83)

65. **Quién y cómo.** `GET /reportes/comprobantes/exportacion?mes&sucursalId` (Reportes de empresa: solo el Administrador; pregunta 15) responde 200 con el archivo `.xlsx` (`Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="comprobantes-AAAA-MM.xlsx"` o `"comprobantes-<sucursal>-AAAA-MM.xlsx"` con `sucursalId`, `Cache-Control: private, no-store`). Sin `sucursalId`, todas las sucursales del alcance del Administrador en un solo archivo (pregunta 17). El Supervisor recibe 403 `PROHIBIDO`; Cajero, Mozo y Cocina/Barra, 403.
   - **Actualización (cierre de 9b, ronda 1 de ataque, O3):** un `HEAD` a la exportación responde 405 con `SoloGetInterceptor`, después de los rechazos de rol y de módulo y sin tocar la base: no deja fila de auditoría (`bfb970c`). El `GET` no cambia.
   - **Actualización (9c, pendiente (d)):** además de 200, la exportación puede responder 429 `EXPORTACION_OCUPADA` con `Retry-After` (a lo más dos exportaciones en curso por instancia de la API, criterio 86) y 503 `EXPORTACION_DEMORADA` (una sentencia pasó del tope de tiempo, criterio 90). Ninguno de los dos entrega archivo ni deja fila de auditoría.
66. **Hoja "Comprobantes"** (HU-37: "tipo, serie, número, fecha, cliente, montos y estado ante SUNAT"; pregunta 16). Una fila por comprobante de las sucursales pedidas con `fecha_emision` en el mes y **no simulado**, ordenadas por RUC del emisor, serie y número, con estas columnas en este orden: Fecha de emisión, Tipo (`Boleta`, `Factura`, `Nota de crédito (boleta)`, `Nota de crédito (factura)`), Serie, Número, Tipo de documento del cliente, Número de documento, Cliente, Moneda, Op. gravadas, Op. exoneradas, Op. inafectas, Op. gratuitas, Descuentos, IGV, ICBPER, Total, Estado ante SUNAT, Documento que modifica (tipo, serie y número de la nota) o reemplaza (reemisión), Motivo, Sucursal, RUC del emisor. Encabezados en la fila 1, fija al desplazar.
   - **Actualización (cierre de 9b, ronda 1 de ataque, F1 y F2):** el orden de las filas es total: RUC del emisor, serie, número, tipo e id (`bfb970c`). Serie y número no bastan, porque no son únicos entre tipos (una boleta y una nota de crédito pueden ser ambas `B001-2000` en el mismo emisor); la paginación del Excel avanza por ese orden completo, así que ninguna fila se repite ni se pierde. El orden visible sigue siendo RUC, serie y número. El texto que llega a una celda se sanea de los caracteres que XML 1.0 prohíbe (`libro.ts`, `textoParaXml`); el resto del texto se conserva.
67. **Montos exactos.** Cada monto es el guardado en el comprobante, convertido a número de Excel solo al escribir la celda, con formato `#,##0.00`: leído de vuelta con dos decimales es igual al texto guardado (prueba con montos al azar de `"0.01"` a `"99999.99"`). En las notas de crédito, los montos van en negativo (pregunta 16). Fecha como fecha de Excel (`dd/mm/aaaa`), no como texto.
   - **Actualización (9c, pendiente (b)):** el usuario confirmó el 2026-12-08 que las notas de crédito van en negativo; no hay cambio de código. El Excel tampoco cambia por el pendiente (a): lleva todos los comprobantes no simulados del mes, también la nota del cambio (en negativo) y la factura del cambio (en positivo), porque es el registro para el contador (criterio 84).
68. **Estado.** "Estado ante SUNAT" es `Por enviar`, `Enviado`, `Aceptado`, `Rechazado` o `Anulado`, el estado al momento de exportar; los rechazados y anulados se incluyen con su estado y, si tienen reemisión, la reemisión es otra fila que dice a cuál reemplaza.
   - **Actualización (cierre de 9b, revisión T36):** la reemisión de una nota de crédito rechazada dice a cuál nota reemplaza y además qué documento modifica: `Reemplaza Nota de crédito (boleta) BC01-00000005; modifica Boleta B001-00000123`. La columna nombra primero el documento que reemplaza (si lo hay) y luego el que modifica; las demás filas no cambian (`Boleta B001-00000123`). Hallazgo 1 de la revisión: prueba en `apps/api/test/reportes-critica/revision-b-reemision-de-nota.spec.ts` (`9e43921`) y corrección en `2ec292a`.
69. **Hoja "Resumen".** Por tipo y por estado: cantidad y Σ de cada columna de montos, calculados con `decimal.js` como valores (no fórmulas), iguales a la suma de las filas de "Comprobantes"; más el mes, la fecha y hora de generación y las sucursales incluidas.
70. **Límites.** Un mes sin comprobantes devuelve el archivo con los encabezados y el resumen en cero. Más de 50 000 filas responde 422 `EXPORTACION_DEMASIADO_GRANDE` ("Exporta por sucursal") sin generar nada (pregunta 19). Se genera en la petición (decisión 8).
   - **Actualización (cierre de 9b, ronda 1 de ataque, O3):** un `HEAD` a la exportación responde 405 antes de validar la consulta, de contar las filas y de generar el archivo, así que tampoco llega al tope de 50 000 (`bfb970c`).
   - **Actualización (9c, pendiente (d)):** además del tope de filas hay un cupo de exportaciones en curso (criterio 86, 429) y un tope de tiempo por sentencia (criterio 90, 503). El 429 se decide antes de contar las filas, así que con el cupo lleno no se cuenta nada; el 503 puede llegar al contar o al leer cualquier página.
71. **Auditoría** (pregunta 18). Cada exportación que responde 200 deja exactamente una fila `exportar_comprobantes` con `{ mes, sucursalIds, filas }`; los rechazos no dejan filas.
   - **Actualización (9c):** el 429 `EXPORTACION_OCUPADA` y el 503 `EXPORTACION_DEMORADA` tampoco dejan filas. Con varias exportaciones a la vez, las que reciben 429 no dejan fila y cada 200 deja la suya (criterio 88).
72. **Aislamiento del Excel.** Ninguna fila, nombre ni RUC de B aparece en el archivo de A, también con 20 exportaciones de A y B a la vez; un `sucursalId` de B, 404 sin archivo.
   - **Actualización (9c):** con el cupo, de 20 exportaciones lanzadas a la vez algunas responden 429 `EXPORTACION_OCUPADA`, sin datos de nadie (`{ codigo, mensaje, reintentarEnSegundos }`). Cada una que responde 200 sigue trayendo solo lo de su empresa, y al repetir las rechazadas hasta obtener su archivo, las 20 traen exactamente lo de su empresa.
73. **Suspendido.** Con sucursales suspendidas, la exportación funciona igual (diseño: "Aun suspendido, el cliente puede consultar y exportar sus datos").
   - **Actualización (9c):** el cupo y el tope de tiempo valen igual con sucursales suspendidas; más de dos exportaciones a la vez responden 429 también ahí.

### PWA de 9b (no crítica)

74. **Reportes › Inventario.** Stock valorizado por sucursal (o la suya), mermas con totales por origen, y el kardex de un producto al tocarlo (para el Administrador, de cualquiera de sus sucursales).
   - **Actualización (cierre de 9b):** la pestaña Inventario se decide por el plan de la sucursal activa (`sesion.modulos`), no por la sucursal que se elige en el filtro: sin `INVENTARIO` en la activa, la pestaña dice que el inventario no está en el plan de esa sucursal. Es el hallazgo 10 de la revisión, aceptado sin cambio (pendiente (g)).
75. **Reportes › Comprobantes.** Selector de mes; por sucursal, estados con su cantidad (enlace al panel, criterio 64), tipos con su total y la cuota ("312 de 500 comprobantes del plan", "Excedente: 12" si pasa).
   - **Actualización (cierre de 9b):** si la sucursal no tiene suscripción, la línea del plan dice «Sin plan asignado» en vez de «Tu plan: …» (`85c1bca`). Si alguna sucursal del alcance no tiene `REPORTES`, la pantalla la nombra en un aviso («Faltan sucursales en este reporte») y dice que sus cifras no suman.
76. **Exportar a Excel.** Solo para el Administrador: "Exportar a Excel" con el mes y la sucursal elegidos; descarga el archivo con su nombre; el 422 muestra su mensaje.
   - **Actualización (cierre de 9b, ronda 1 de ataque, O6 y O7):** la descarga no se reintenta sola: un fallo se muestra y el usuario decide reintentar, para que cada clic deje como máximo una fila de auditoría (`165b80e`). `Content-Disposition` se expone en CORS para que la PWA lea el nombre del archivo (`bfb970c`).
   - **Actualización (9c):** el 429 y el 503 de la exportación muestran su mensaje y tampoco se reintentan solos (criterio 92).
77. **Presupuesto.** La PWA no incluye ninguna librería de Excel (el archivo lo arma la API) y el pedazo inicial no crece.

---

## Entrega 9c · Cierre de pendientes (2026-12-08)

Decisiones del usuario del 2026-12-08: acepta las recomendaciones del orquestador para los pendientes (a), (b) y (d). Rigen las convenciones y los datos de ejemplo de 9a. **Cambio** = cambio de boleta por factura (006, criterios 143 y 151): una nota de crédito `ANULACION` de la boleta (`tipo_nota = 'ANULACION'`, sin devolución y por eso sin turno) y una factura nueva con `reemplaza_a_id` = la boleta y `motivo_reemplazo = 'CAMBIO_A_FACTURA'`, sin `cobro_id`. Para los ejemplos, en T1 el día D el Supervisor cambia la boleta B001-00000124 de la cuenta C cobrada con tarjeta de crédito (`"69.20"`) por la factura F001-00000010, con la nota BC01-00000003 y el motivo «El cliente pidió factura».

### El cambio a factura no afecta las ventas netas (pendiente (a); P3 y P4)

78. **Qué nota es la de un cambio.** Una nota de crédito es «del cambio» si el documento que modifica (`afecta_a_id`) tiene una factura de cambio: un comprobante con `reemplaza_a_id` = ese documento y `motivo_reemplazo = 'CAMBIO_A_FACTURA'` (hay a lo más uno, por el índice único de `reemplaza_a_id`). Eso incluye la nota que emitió el cambio y sus reemisiones (que copian `afecta_a_id`). **No** son notas del cambio las que se emitan después sobre la factura del cambio (su `afecta_a_id` es la factura, que no tiene factura de cambio), ni las de cualquier otra boleta o factura. La regla vive en facturación y no depende de la tabla `nota_credito` de caja ni de la auditoría.
79. **Fuera de las notas de crédito y de las ventas netas.** En `GET /reportes/ventas/resumen` (por sucursal y consolidado), `notasCredito.cantidad`, `notasCredito.total`, `notasCredito.devuelto` (siempre `"0.00"` para un cambio, que no tiene devolución), `porSucursal[].notasCredito` y `ventasNetas` no cuentan las notas del cambio. Ejemplo (S1, día D, Supervisor): antes del cambio `ventas.total "310.14"`, `notasCredito { 0, "0.00", "0.00" }`, `ventasNetas "310.14"`; después del cambio, **la respuesta entera es igual** salvo `generadoEn` (hasta 9b daba `notasCredito { 1, "69.20", "0.00" }` y `ventasNetas "240.94"`). Con además la nota de devolución de 1 Lomo del criterio 16 (`"28.00"` en efectivo): `notasCredito { 1, "28.00", "28.00" }` y `ventasNetas "282.14"`, con cambio o sin él. Consolidado del Administrador el día D con lo mismo: `ventas.total "379.34"`, `notasCredito.total "28.00"`, `ventasNetas "351.34"`, y sigue siendo la suma exacta de las sucursales (criterio 17). Un cambio emitido el día D+1 sobre una boleta del día D tampoco cambia la respuesta del día D+1 (ni la del D).
80. **Lo demás sigue igual.** `ventas` (con `porMedio`, `porTipo`, `simulados`), `porDia`, `porTipoOrden`, `porCanal`, productos y mozos no cambian con un cambio: la boleta cambiada sigue contando una vez en su día operativo aunque quede `ANULADO`, y la factura del cambio no es venta (no tiene `cobro_id`; en `porTipo` no aparece una `FACTURA`). Una nota de crédito emitida después **sobre la factura del cambio** cuenta como cualquier otra: con una devolución de 1 Lomo de F001-00000010 (`"28.00"` en efectivo, el día D) y la del criterio 16, `notasCredito { 2, "56.00", "56.00" }` y `ventasNetas "254.14"`.
81. **Rechazos y reemisiones.** La nota del cambio no cuenta en ningún estado: `RECHAZADO` sin reemisión, reemitida (ni la rechazada ni su reemisión) o `ACEPTADO`. Si la que se rechaza es la factura del cambio y se reemite, la nota sigue sin contar y ni la factura ni su reemisión son ventas. Si la boleta cambiada era la reemisión de una boleta rechazada, la nota sobre esa reemisión es del cambio y la venta sigue siendo la boleta original, una vez. En cada paso de esas secuencias, `ventas` y `notasCredito` del resumen son iguales a los de antes del cambio.
82. **El X, la Z y los turnos no cambian** (decisión explícita). El X y la Z de 006 (criterio 136) y `turnos[].notasCredito` de `GET /reportes/ventas/turnos` siguen sumando las notas **emitidas con el turno** (`turno_id`). La nota de un cambio no lleva devolución (006, criterio 144) y por eso no tiene turno: nunca estuvo en el X ni en la Z, así que 9c no cambia el X, la Z, sus pruebas ni el cuadre del criterio 22, y no crea ninguna diferencia nueva entre Reportes y el X. Prueba: el X de T1 (`ventas`, `notasCredito`, `esperado`) y su fila en la lista de turnos son iguales antes y después del cambio, y la fila sigue igual al X. (Ya antes de 9c, Σ `turnos[].notasCredito` de un día podía diferir de `notasCredito` del resumen por las notas sin devolución, que no tienen turno; 9c no lo cambia.)
83. **En el reporte de control: un hecho, sin monto de pérdida.** El cambio sigue apareciendo una vez como evento `NOTA_CREDITO` (criterio 34; su fila `emitir_nota_credito` trae `detalle.tipoNota = 'CAMBIO_A_FACTURA'`), con su solicitante, su autorizador, `conClave`, motivo y equipo como cualquier nota (criterio 35), y además:
    - `monto: null`, aunque el `detalle` traiga `total`: no es una pérdida;
    - `descripcion`: `BC01-00000003 · Cambio a factura de B001-00000124 por F001-00000010` (número de la nota, `detalle.original.numero` y `detalle.factura.numero`); si al `detalle` le falta el número del original o el de la factura, `BC01-00000003 · Cambio a factura`; si le falta el de la nota, `Cambio a factura`;
    - en `totales`, cuenta en la `cantidad` de `NOTA_CREDITO` y no suma en su `monto`, así que `monto` sigue siendo la suma de los `monto` de los eventos del filtro (criterio 36);
    - el filtro `tipo=NOTA_CREDITO` lo incluye, y la reemisión de su nota no agrega eventos (no es una fila `emitir_nota_credito`).
    Las notas `ANULACION` y `DEVOLUCION` que no son de un cambio no cambian (monto = `total`, descripción = número). Ejemplo (S1, día D, sin otras notas de crédito): tras el cambio, `totales[NOTA_CREDITO]` pasa de `{ 0, "0.00" }` a `{ 1, "0.00" }` y el evento es `{ tipo: 'NOTA_CREDITO', solicitante: el Supervisor, autorizadoPor: null, conClave: false, motivo: 'El cliente pidió factura', descripcion: 'BC01-00000003 · Cambio a factura de B001-00000124 por F001-00000010', cantidad: null, monto: null, … }`.
84. **El estado del mes, la cuota y el Excel no cambian.** Cuentan documentos ante SUNAT, no ventas: la nota y la factura del cambio siguen en `GET /reportes/comprobantes` (criterio 61), en el consumo de la cuota (criterio 62) y en el Excel (criterios 66 a 69): la nota con sus montos en negativo y su motivo, y la factura en positivo, con «Reemplaza Boleta B001-00000124» y el motivo «Cambio a factura».
85. **PWA (no crítica).** En Reportes › Ventas › Resumen, junto a las notas de crédito, una línea de ayuda: «No incluye los cambios de boleta a factura: no devuelven dinero». En Control, la fila del cambio muestra su descripción y «Sin monto», como ya hace la pantalla con las filas sin monto (`ControlReporte`); no hace falta otro cambio.

### Cupo y tope de tiempo de la exportación (pendiente (d); P1 y P4)

86. **Cupo por instancia.** Cada instancia de la API deja a lo más `EXPORTACIONES_SIMULTANEAS` exportaciones (`GET /reportes/comprobantes/exportacion`) **en curso** a la vez, sumando todas las empresas (variable de entorno, entero de 1 a 10, por defecto **2**). Una exportación está en curso desde que pasó la validación y el alcance (criterio 87) hasta que el servicio termina, bien o mal. Si el cupo está lleno, responde al instante (sin esperar turno) **429 `EXPORTACION_OCUPADA`** con `{ codigo, mensaje: "Hay otra exportación en curso; inténtalo en unos segundos.", reintentarEnSegundos: 5 }` y la cabecera `Retry-After: 5`, sin contar filas ni leer `comprobante`, sin armar el libro, sin archivo y sin fila de auditoría. Ejemplo: con la tabla `comprobante` bloqueada por la prueba y dos exportaciones de A esperando, una tercera de A y una de B responden 429 en menos de 1 s; al soltar el bloqueo, las dos primeras responden 200 con su archivo y hay exactamente dos filas `exportar_comprobantes` nuevas. El cupo vive en la memoria del proceso (nada de Redis ni tablas): con varias instancias, el límite es por instancia (riesgo aceptado).
87. **Orden de los rechazos.** 401, 409, 403 de rol, 403 de módulo, 405 (`HEAD`), 400, 404 (y 403 `MODULO_NO_INCLUIDO` de la sucursal pedida), **429**, 422 `EXPORTACION_DEMASIADO_GRANDE`, **503** (criterio 90). Con el cupo lleno, una petición sin sesión, de un Supervisor, con `mes=2026-13`, con un `sucursalId` de B o con `HEAD` recibe su rechazo de siempre, no 429, y ninguna de ellas ocupa un lugar del cupo. Un 429 tampoco ocupa lugar: 50 peticiones rechazadas seguidas no impiden la siguiente exportación cuando se libera el cupo.
88. **El cupo siempre se libera.** El lugar se suelta cuando el servicio termina por cualquier camino: 200, 422, 503, un error inesperado (500) o el corte del cliente (la API termina de atender la petición y suelta el lugar; la fila de auditoría de esa exportación queda, como acepta la observación (f) de 9b). Pruebas: diez exportaciones en serie responden 200; después de un 422 y después de un 503, dos exportaciones a la vez responden 200; con una exportación detenida por el bloqueo cuyo cliente corta la conexión, a lo más 5 s después de soltar el bloqueo dos exportaciones a la vez responden 200.
89. **Aislamiento de recursos entre empresas.** Con `DB_POOL_MAX=3` y dos exportaciones de A detenidas (tabla `comprobante` bloqueada por la prueba), `GET /reportes/control` de B (y de A) responde 200 en menos de 2 s sin esperar a que terminen, y las exportaciones extra de A y de B reciben 429 sin retener conexiones. Una empresa puede ocupar los dos lugares del cupo: mientras tanto, la exportación de otra recibe 429 y reintenta (riesgo aceptado); sus demás reportes no se afectan.
90. **Tope de tiempo por sentencia.** Dentro de la transacción de la petición, antes de contar las filas, la exportación fija un `statement_timeout` **local a esa transacción** de `EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS` (variable de entorno, entero de 100 a 300 000, por defecto **30 000**, es decir 30 s por sentencia) con la vía del criterio 91. Si una sentencia lo pasa (PostgreSQL la cancela con SQLSTATE `57014`), responde **503 `EXPORTACION_DEMORADA`** con «La exportación tardó demasiado. Inténtalo en unos minutos o exporta por sucursal.», sin detalles de PostgreSQL, sin archivo, sin fila de auditoría (la transacción se revierte) y soltando el cupo; el registro de la API anota un aviso (no un error 500). El límite no sale de esa transacción: la conexión vuelve al pool sin él, y las demás rutas no lo tienen. Pruebas (con `EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS=300`): con `comprobante` bloqueada durante 2 s, la exportación responde 503 antes de que se suelte el bloqueo y sin fila de auditoría; sin bloqueo, la misma exportación responde 200; con un pool de una conexión, después de una exportación 200 y de una 503, `GET /reportes/ventas/resumen` con `comprobante` bloqueada durante 1 s responde 200 (espera y no se corta).
91. **Una sola vía para fijar el tope** (aislamiento; la guarda de 001 y 002, criterios 22b a 22e y 38e). La guarda de la API sigue rechazando, antes de llegar a la base, cualquier `set_config`, `SET`, `SET LOCAL`, `RESET` o mención de `pg_settings` que mande el código de un módulo, también `SET LOCAL statement_timeout = …` y `SELECT set_config('statement_timeout', …)`. La única vía es `ContextoEmpresa.limitarDuracionDeSentencias(ms)` (núcleo), que: exige un contexto de empresa activo con su transacción autorizada (si no, `ContextoEmpresaAusenteError`); acepta solo un entero de 100 a 300 000 (si no, `RangeError` y nada llega a la base); se usa una vez por transacción (la segunda, `ContextoEmpresaConflictoError`); y manda exactamente `SELECT set_config('statement_timeout', $1, true)` con el valor como texto, registrado como pendiente en el mismo instante, como `SQL_FIJAR_ACTOR`. Ese mismo texto mandado por el código de un módulo, con `is_local` `false`, con otro parámetro (`search_path`, `app.empresa_id`, `role`) o con un valor fuera de rango o no numérico, recibe `ConsultaProhibidaError` de la guarda. Fijar el tope no cambia la empresa: `empresa_actual()` es la misma antes y después, y la RLS sigue igual. Las pruebas protegidas de 001 y 002 sobre la guarda siguen en verde sin tocarlas.
92. **PWA (no crítica).** En «Exportar a Excel»: el 429 muestra «Hay otra exportación en curso» y «Inténtalo en unos segundos.»; el 503, «El archivo tardó demasiado en prepararse» y «Inténtalo en unos minutos o elige una sucursal arriba para exportar de a una.» (sin la segunda parte si ya hay una sucursal elegida). Ninguno se reintenta solo (`reintentos: 0`; `EXPORTACION_DEMORADA` se suma a los 503 que la PWA nunca reintenta): el botón queda listo para que la persona vuelva a tocarlo.

### Signo de las notas de crédito en el Excel (pendiente (b))

Resuelto por decisión del usuario (2026-12-08): las notas de crédito van en negativo (criterio 67 y pregunta 16). Sin cambio de código ni de pruebas.

## Acciones auditadas

| Acción | Cuándo | `detalle` |
| --- | --- | --- |
| `exportar_comprobantes` (9b) | Cada exportación con 200 (criterio 71) | `{ mes, sucursalIds, filas }` |

Ningún otro reporte deja filas de auditoría (criterio 8).

**Actualización (9c):** sin acciones nuevas. El 429 `EXPORTACION_OCUPADA` y el 503 `EXPORTACION_DEMORADA` no dejan filas (criterios 86 y 90).

## Casos límite

- Rango que empieza antes del alta de la sucursal: los días sin datos salen en cero.
- Hora de corte cambiada a mitad del rango: las ventas usan el día guardado en cada comprobante (criterio 18); el reporte de control usa la hora de corte vigente para convertir el rango en instantes (criterio 37), así que en el día del cambio puede correrse unas horas. Riesgo aceptado propuesto.
- Un cobro con dos comprobantes no existe (uno por cobro); una cuenta pagada en varias partes da un comprobante por parte, cada uno con su día operativo.
- Un comprobante rechazado y su reemisión: la venta cuenta una vez (el original, con `cobro_id`); en el estado del mes y en el Excel aparecen los dos.
- Una nota de crédito de un comprobante de otro mes o de otro día: cuenta en el día operativo y el mes de la nota, no en los del original.
- Un descuento por porcentaje cuyo monto cambió después en la cuenta: el reporte de control muestra el monto que guardó la auditoría al aplicarlo; el resumen de ventas, lo que el comprobante cobró.
- Un mozo reasignado en una orden: la venta va al mozo vigente de la orden al leer (pregunta 4).
- Un producto renombrado o cambiado de familia: el reporte usa el nombre y la familia actuales (criterio 26).
- Una línea con ítem de un producto borrado de la carta: se muestra con el nombre guardado en la línea y familia `null`.
- El Administrador deja de serlo en S2: deja de verla desde la siguiente petición.
- Una sucursal desactivada: sale del alcance (pregunta 11).
- Un turno sin cobros aparece en la lista de turnos con todo en cero.
- Exportar un mes en curso: trae lo emitido hasta ese momento, con el estado de ese momento.
- (9c) Boleta del día D cambiada a factura el día D+1: la venta sigue en D; ni D ni D+1 cuentan la nota del cambio (criterio 79).
- (9c) Devolución sobre la factura del cambio: cuenta como nota de crédito normal en el día de la nota (criterio 80).
- (9c) Nota del cambio rechazada y nunca reemitida: no cuenta en Reportes, aunque para lo que queda por acreditar de la boleta (006, criterio 148) sí cuenta (criterio 81).
- (9c) El Administrador toca «Exportar a Excel» en dos pestañas y un tercer usuario de otra empresa exporta a la vez en la misma instancia: el tercero recibe 429 y reintenta (criterio 86).
- (9c) El cliente corta la descarga mientras se arma: la API termina, deja su fila de auditoría y suelta el cupo (criterio 88).

## Reglas de negocio aplicables

- Matriz de permisos, fila Reportes: Cajero "Su turno (X)" (ya en 006), Supervisor "Su sucursal", Administrador "Todas las sucursales"; Mozo y Cocina/Barra nada. `alcanceReportes(rol)` de `packages/dominio/src/permisos.ts` ya la refleja (002, criterio 43).
- "La fecha de emisión del comprobante es la del cobro; el día operativo se guarda aparte para los reportes" (diseño).
- Las ventas cuentan solo los comprobantes con `cobro_id`; las notas de crédito y las reemisiones van aparte (006, criterio 136).
- Las ventas sin mozo: mostrador, para llevar y delivery (008).
- "con merma, el kardex registra la devolución y la merma, para que cuente en los reportes"; valorización al costo promedio y "las porciones no tienen costo" (diseño, Inventario).
- La cuota no bloquea y el excedente usa la cuota del plan vigente (002, criterios 78 y 79); se cuenta por mes de Lima del cobro (006, criterio 76).
- "Aun suspendido, el cliente puede consultar y exportar sus datos" (diseño).
- Los simulados no van a la exportación para el contador (nota de 006).
- (9c, decisión del usuario del 2026-12-08) El cambio de boleta a factura no afecta las ventas netas: no devuelve dinero ni cambia lo vendido. Sigue siendo un hecho de control y un documento ante SUNAT.
- (9c, decisión del usuario del 2026-12-08) A lo más dos exportaciones a Excel en curso por instancia, con un tope de tiempo por sentencia; las demás se reintentan en unos segundos.
- (9c, decisión del usuario del 2026-12-08) Las notas de crédito van en negativo en el Excel.

## Contrato

### Endpoints

"Reportes" = `@RequiereModulo('REPORTES')` + `@AlcanceDeReportes('SUCURSAL')`; "Reportes de empresa" = `@RequiereModulo('REPORTES')` + `@AlcanceDeReportes('EMPRESA')`. Todas son `GET`, sin IK, con `Cache-Control: private, no-store`.

| Ruta | Guarda | Entrada (query) | Respuesta | Entrega | Criterios |
| --- | --- | --- | --- | --- | --- |
| `/reportes/ventas/resumen` | Reportes | `rangoReporteEntrada` (`desde`, `hasta`, `sucursalId?`) | `reporteVentas` | 9a | 11 a 20 |
| `/reportes/ventas/turnos` | Reportes | rango + `cursor?` | `reporteTurnos` | 9a | 21 a 24 |
| `/reportes/ventas/productos` | Reportes | rango + `agrupar?` | `reporteProductos` | 9a | 25 a 29 |
| `/reportes/ventas/mozos` | Reportes | rango | `reporteMozos` | 9a | 30 a 32 |
| `/reportes/control` | Reportes | rango + `usuarioId?`, `tipo?` (repetible), `cursor?` | `reporteControl` | 9a | 33 a 41 |
| `/reportes/inventario/stock` | Reportes | `sucursalId?`, `control?`, `buscar?` | `reporteStock` | 9b | 54, 55 |
| `/reportes/inventario/kardex/:productoId` | Reportes | `sucursalId?` + los de 007 | `kardexRespuesta` (007) | 9b | 56 |
| `/reportes/inventario/mermas` | Reportes | rango + `origen?`, `cursor?` | `reporteMermas` | 9b | 57 a 59 |
| `/reportes/comprobantes` | Reportes | `mes?`, `sucursalId?` | `reporteComprobantes` | 9b | 60 a 63 |
| `/reportes/comprobantes/exportacion` | Reportes de empresa | `mes`, `sucursalId?` | archivo `.xlsx` | 9b | 65 a 73 |

**Actualización (9c):** ninguna ruta nueva ni cambio de esquema de respuesta. `/reportes/ventas/resumen` y `/reportes/control` cambian lo que cuentan (criterios 78 a 83, mismos esquemas); `/reportes/comprobantes/exportacion` suma el 429 y el 503 (criterios 86 a 91).

### Códigos de error

Existentes: `NO_AUTENTICADO`, `SUCURSAL_NO_ELEGIDA`, `PROHIBIDO`, `MODULO_NO_INCLUIDO`, `DATOS_INVALIDOS`, `NO_ENCONTRADO`. Nuevo (9b): `EXPORTACION_DEMASIADO_GRANDE` (422).

Nuevos (9c), en `CODIGOS_ERROR` de `packages/contratos/src/errores.ts`: `EXPORTACION_OCUPADA` (429, con `reintentarEnSegundos` y `Retry-After`) y `EXPORTACION_DEMORADA` (503).

### Configuración (9c)

Variables de entorno de la API, en `entornoSchema` (`apps/api/src/config/entorno.ts`), con valor por defecto en todos los entornos:

| Variable | Valores | Por defecto | Criterio |
| --- | --- | --- | --- |
| `EXPORTACIONES_SIMULTANEAS` | entero de 1 a 10 | 2 | 86 |
| `EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS` | entero de 100 a 300 000 | 30 000 | 90 |

Un valor fuera de rango hace fallar el arranque con el nombre de la variable, como las demás.

### Eventos en tiempo real

Ninguno. Los reportes se piden al abrir la pantalla o con "Actualizar" (decisión 10).

### Paquetes compartidos

- `packages/contratos/src/reportes.ts` (nuevo): `rangoReporteEntrada` (estricto, con el máximo de 93 días), `reporteVentas`, `reporteTurnos`, `reporteProductos`, `reporteMozos`, `reporteControl`, `eventoDeControl` (con `TIPOS_EVENTO_CONTROL` de dominio) (9a); `reporteStock`, `reporteMermas`, `reporteComprobantes`, `exportacionEntrada` (9b). `src/errores.ts` con `EXPORTACION_DEMASIADO_GRANDE`.
- `packages/dominio/src/reportes/` (nuevo, puro): `rango.ts` (`validarRango`, `diasDelRango`, `periodosRapidos(hoy)` para Hoy, Ayer, Esta semana, Este mes, Mes anterior; `MAXIMO_DIAS_REPORTE = 93`), `instantes.ts` (`intervaloDeDiasOperativos(desde, hasta, horaCorte)` con `inicioDeDiaOperativo`), `cuadre.ts` (`sumarMontosPorClave`, `combinarVentas` con `decimal.js`, usados por el consolidado y los desgloses), `control.ts` (`TIPOS_EVENTO_CONTROL`, acción de auditoría → tipo, `montoDeDetalle`, `cantidadDeDetalle`, `descripcionDeDetalle`). Pruebas unitarias (las de `cuadre.ts` y `control.ts`, protegidas).

### Interfaces de la API (servicios de consulta nuevos)

Reportes no consulta tablas ajenas: pide a cada módulo dueño (detalle en `plan.md`).

| Módulo | Servicio | Qué ofrece |
| --- | --- | --- |
| Facturación | `ComprobantesConsultaService` | Ventas del rango por sucursal (ids, `cobro_id`, `orden_id`, `turno_id`, día, tipo, montos), notas de crédito del rango, `resumenDeTurnos(turnoIds)`, líneas agregadas por ítem del rango, estado del mes por sucursal, filas del Excel por páginas |
| Caja | `CobrosConsultaService` | Pagos por medio, redondeos y vueltos por grupos de cobros; turnos del rango con su arqueo; devuelto de un conjunto de notas de crédito |
| Pedidos | `PedidosConsultaService` (nuevos métodos) | `datosDeOrdenes(ordenIds)` (tipo, canal, mozo) y `productosDeItems(itemIds)` |
| Carta | `CartaConsultaService.productosParaReporte(ids)` | Nombre y familia vigentes, también de inactivos |
| Auditoría | `AuditoriaService.eventosDeControl(filtro)` y `usuariosDeControl(filtro)` | Filas de control paginadas, totales por tipo, personas |
| Inventario | `InventarioConsultaService` | `stock`, `kardex` y `mermas` con la sucursal como parámetro |
| Plataforma | `SuscripcionService.consumoDeSucursales(ids, periodo)`, `SucursalesConsultaService` | Consumo y cuota del mes; nombres y hora de corte |
| Seguridad | `UsuariosConsultaService.nombres`, `EquiposConsultaService.nombres(ids)` | Nombres de personas y equipos |

**Actualización (9c):** `ComprobantesConsultaService.notasDelRango` deja fuera las notas del cambio (criterio 78) sin cambiar su firma; `resumenDeTurnos` no cambia (criterio 82). `AuditoriaService.totalesDeControl` no suma el monto de las notas del cambio. El núcleo gana `ContextoEmpresa.limitarDuracionDeSentencias(ms)` (criterio 91). Detalle en `plan.md`, «Entrega 9c».

### Permisos

Sin acciones nuevas en `ACCIONES` ni cambios a la matriz: el alcance sale de `alcanceReportes(rol)` (002, criterio 43). Ninguna ruta pide clave de supervisor. Decorador nuevo en seguridad: `@AlcanceDeReportes(minimo)` con su interceptor (rol sin alcance o con `TURNO`: 403 `PROHIBIDO`; `minimo: 'EMPRESA'` y alcance `SUCURSAL`: 403).

### Ruta de la PWA para el reporte X o Z (cierre de 9a)

**Actualización (cierre de 9a, criterio 49):** el reporte X (turno abierto) o Z (turno cerrado) de un turno se abre en la PWA en `/caja/turnos/:id` (`TurnoReportePagina`, en `apps/app/src/modulos/caja/`), que muestra lo mismo que `GET /turnos/:id/reporte`. Lo abren el Supervisor y el Administrador de la sucursal activa, y el Cajero el suyo; la API decide cada caso. La lista de turnos de Reportes no enlaza los turnos de otra sucursal.

## Cambios al modelo de datos

Ninguna tabla ni columna nueva. Solo índices (migraciones de 9a salvo el último):

1. `comprobante (sucursal_id, dia_operativo)` (ventas y notas de crédito del rango).
2. `turno (sucursal_id, dia_operativo)` (turnos del rango).
3. `auditoria (empresa_id, accion, ocurrido_en DESC, id DESC)` (reporte de control).
4. `movimiento_caja (comprobante_id) WHERE comprobante_id IS NOT NULL`, si no existe (devuelto de las notas de crédito).
5. (9b) `comprobante (sucursal_id, fecha_emision)` (estado del mes y Excel).

Sin cambios de RLS: las tablas ya tienen sus políticas. Las migraciones no escriben datos.

**Actualización (cierre de 9a):** el índice de `movimiento_caja (comprobante_id)` ya existía desde 6b (`movimiento_caja_comprobante_idx`, en la migración `202611060001-facturacion-electronica`), así que la migración de 9a no lo crea. La de 9a crea los de los puntos 1 a 3: `comprobante_sucursal_dia_idx`, `turno_sucursal_dia_idx` y `auditoria_empresa_accion_ocurrido_idx`.

**Actualización (9c):** sin migraciones. La nota del cambio se reconoce con columnas que ya existen (`afecta_a_id`, `reemplaza_a_id`, `motivo_reemplazo`) y el índice único parcial `(empresa_id, reemplaza_a_id)` de 6b; el tope de tiempo es un parámetro de la transacción, no un objeto de la base.

## Fuera de alcance

- Exportación contable (registro de ventas en formato PLE, asientos, conexión con sistemas contables): fuera del MVP.
- Reportes de pedidos web (recibidos, confirmados, rechazados, vencidos, tiempos): después; los datos ya existen (008).
- Cambios de precio, de permisos y de configuración en el reporte de control (pregunta 7); la pantalla general de auditoría.
- Exportar a Excel los demás reportes, o "todos los datos" de una sucursal (pregunta 20).
- Gráficos de librería, comparación con periodos anteriores, metas, costo de ventas y margen por producto.
- Reportes programados por correo o WhatsApp; impresión de reportes (salvo el X y la Z de 006).
- Reportes fuera de línea en la PWA.

## Impacto en especificaciones anteriores

- **006 (caja y facturación):** `ComprobantesService.resumenDeTurno` pasa a delegar en `resumenDeTurnos([id])` sin cambiar su resultado (las pruebas protegidas del X y la Z no cambian). Caja gana `CobrosConsultaService` y facturación `ComprobantesConsultaService`, de solo lectura. El panel no cambia.
- **007 (inventario):** `InventarioConsultaService.stock` y `kardex` ganan una variante con la sucursal como parámetro, a la que delegan sin cambiar su resultado; se agrega `mermas`. Las pantallas no cambian.
- **002 (plataforma y acceso):** `AuditoriaService` gana lecturas; `SuscripcionService.consumoDeSucursales`; seguridad gana `@AlcanceDeReportes` y `EquiposConsultaService.nombres`. La matriz no cambia. Las pruebas protegidas que enumeran rutas: test-writer busca si alguna exige que toda ruta tenga `@Permiso`, `@SoloAdministrador` o `@Publica` y, si la hay, avisa al orquestador antes de seguir.
- **004 (pedidos):** `PedidosConsultaService` gana `datosDeOrdenes` y `productosDeItems`.
- **003 (carta):** `CartaConsultaService.productosParaReporte`.
- **PWA:** la navegación del Supervisor y del Administrador cambia (pregunta 12); si la prueba de `destinosDeNavegacion` es protegida, se avisa al orquestador.
- **(9c) 001 y 002 (núcleo, guarda de la API):** se suma una vía única, del núcleo, para fijar `statement_timeout` local a la transacción (criterio 91). La guarda sigue rechazando todo `set_config` y `SET` del código de los módulos; las pruebas protegidas de la guarda no se tocan. Si alguna de ellas enumera los textos exactos que la guarda admite, o si una regla de ESLint prohíbe `set_config` en `src/nucleo/fijar-contexto.ts`, test-writer avisa al orquestador antes de seguir.
- **(9c) 006 (caja y facturación):** sin cambios. El X, la Z, el panel y las notas de crédito siguen igual; la nota de un cambio nunca estuvo en el X (criterio 82).

## Notas para otras secciones

- **Exportación contable (después del MVP):** puede partir de `ComprobantesConsultaService.filasDeExportacion`, que ya pagina el mes por emisor.
- **Reportes de pedidos web:** usar `estadoVigentePedido` (008) para no contar como pendientes los vencidos.
- **Quien agregue acciones sensibles a la auditoría** (cambios de precio, de permisos) puede sumarlas al reporte de control agregando el tipo a `TIPOS_EVENTO_CONTROL` y su lectura en `eventosDeControl`.

## Riesgos aceptados propuestos

Los decide el usuario con la aprobación.

- **Lecturas sin instantánea única.** Los reportes leen en `READ COMMITTED` (la guarda de la API no permite elegir el aislamiento). El cuadre se garantiza porque caja suma solo los pagos de los cobros que facturación devolvió (decisión 4), pero dos reportes pedidos a la vez durante cobros pueden diferir entre sí por los cobros que entraron en medio.
- **Atribuciones al leer.** El mozo, el nombre del producto y su familia son los vigentes al pedir el reporte, no los del momento de la venta (preguntas 3 y 4).
- **Hora de corte cambiada** en el reporte de control (casos límite).
- **Consultas por lotes grandes.** Un consolidado de 93 días con muchas sucursales pasa decenas de miles de ids entre módulos; se mide (criterio 10) y, si no alcanza, se acorta el rango máximo.
- **El Excel en la petición** ocupa la conexión y la transacción mientras se arma (hasta 50 000 filas); se mide en T-medición.
- **Datos personales en el Excel** (documento y nombre del cliente): solo el Administrador, sin guardar el archivo en el servidor y con la exportación auditada.

**9c** (propuestos con la entrega; los aprueba el usuario con ella):

- **Cupo por instancia y en memoria.** Con varias instancias de la API, el máximo es `EXPORTACIONES_SIMULTANEAS` por instancia, no en total; cada instancia protege su propio pool. Un cupo común exigiría una tabla o cerrojos consultivos de la base, y se descarta por ahora.
- **Cupo compartido entre empresas.** Una empresa puede ocupar los dos lugares mientras exporta; la exportación de otra recibe 429 y reintenta en unos segundos. Sus demás reportes no se afectan (criterio 89). El 429 dice que hay una exportación en curso en la instancia, sin decir de quién.
- **El tope es por sentencia, no por exportación.** Un archivo de 50 000 filas son unas 26 sentencias (el conteo y 25 páginas de 2 000); en el peor caso la transacción puede durar más que 30 s. Se acepta: la medición de 9b da 2,8 s para 20 000 filas, y el cupo acota a dos las conexiones que ocupan las exportaciones. PostgreSQL 16 no tiene `transaction_timeout`.
- **Sumas distintas entre reportes por diseño.** Las ventas netas no restan la nota de un cambio, pero el estado del mes, la cuota y el Excel sí la cuentan (son documentos, no ventas); y Σ de las notas de los turnos de un día puede diferir de las notas del resumen por las notas sin devolución, que no tienen turno (ya era así).

## Preguntas abiertas

Los criterios ya están escritos con la recomendación de cada una.

1. **¿Dividimos la sección en 9a (ventas y control) y 9b (stock, comprobantes y Excel)?** **Recomiendo sí** ("Entregas"): 9a tiene casi toda la ruta crítica y responde HU-35 y HU-36; 9b suma una dependencia nueva y lecturas de otros módulos que no son críticas.
2. **¿Qué ve el Cajero en Reportes?** La matriz dice "Su turno (X)". **Recomiendo** que siga siendo solo el X de sus turnos en Caja (006, ya construido) y que reciba 403 en `/reportes`: no hay nada nuevo que mostrarle. Alternativa: darle el resumen de ventas limitado a sus turnos (duplicaría el X).
3. **¿Cómo se valoriza la venta por producto?** **Recomiendo** sumar las líneas guardadas de los comprobantes con cobro (neto con IGV y con descuentos, por día operativo del comprobante), con el nombre y la familia vigentes del producto; lo cobrado en partes iguales no dice de qué producto es y va en una fila "Sin desglose". Así cuadra exacto con el total. Alternativa: repartir las partes iguales entre los productos de la cuenta (es un cálculo nuevo, no algo guardado).
4. **¿A qué mozo va una venta?** **Recomiendo** al mozo de la orden al pedir el reporte (si se reasignó la mesa, al último), y "Sin mozo" para mostrador, para llevar y delivery. Alternativa: al nombre de mozo que quedó impreso en el comprobante (es una copia sin id, frágil con nombres repetidos).
5. **¿Las notas de crédito restan de las ventas?** **Recomiendo** mostrar las ventas como el X (sin restar, para que cuadren con la caja) y aparte las notas de crédito del periodo con lo devuelto, más una línea de "ventas netas" = ventas − notas de crédito.
6. **¿Se desglosan las ventas por tipo de orden (mesa, mostrador, para llevar, delivery) y canal (salón, web, teléfono)?** 008 lo dejó listo. **Recomiendo sí**, en el resumen; el embudo de pedidos web (recibidos, rechazados, vencidos) queda para después.
7. **¿Qué entra en el reporte de control?** RF-80 dice anulaciones, descuentos y cortesías. **Recomiendo** sumar las notas de crédito (son la anulación de lo ya cobrado y piden motivo) y los descuentos y cortesías quitados; dejar fuera los cambios de precio y de permisos que sugería la nota de 002 (son otra cosa: la pantalla de auditoría).
8. **¿El filtro por usuario busca a quien pidió o a quien autorizó?** **Recomiendo** a los dos: el dueño quiere ver tanto lo que anula un mozo como lo que autoriza un supervisor.
9. **¿Qué rango se puede pedir?** **Recomiendo** días operativos, por defecto hoy, hasta 93 días (como el panel de 006); para un año, se piden varios.
10. **¿De qué módulo del plan dependen los reportes?** **Recomiendo** de `REPORTES` en la sucursal activa; el consolidado incluye solo las sucursales que lo tienen; stock, kardex y mermas además piden `INVENTARIO` en cada sucursal. Hoy hay un solo plan con todos los módulos, así que no cambia nada para los clientes.
11. **¿Qué sucursales entran en el consolidado del Administrador?** **Recomiendo** las mismas que el panel de comprobantes de 006 (las que puede elegir, más la activa); una sucursal dada de baja queda fuera. Alternativa: incluir también las dadas de baja para ver su historia (requiere otra lectura en plataforma).
12. **¿Dónde va "Reportes" en la PWA?** Las barras del Supervisor y del Administrador ya tienen cinco destinos. **Recomiendo**: Supervisor con Salón, Caja, Cocina, Inventario y Reportes ("Disponibilidad" dentro de Cocina, como ya la tiene el Administrador); Administrador con Salón, Caja, Cocina, Reportes y Ajustes ("Carta" dentro de Ajustes; el Cajero la sigue teniendo en su barra). Alternativa: "Reportes" dentro de Ajustes (escondido para el dueño, que es quien más lo usa).
13. **¿El kardex se ve en Reportes?** RF-81 lo pide junto al stock y las mermas. **Recomiendo** que Reportes muestre el mismo kardex de 007 delegando en Inventario, para que el Administrador lo vea de cualquier sucursal sin cambiar la activa; las pantallas de Inventario no cambian.
14. **¿Por qué fecha se arma "el mes" del estado de comprobantes y del Excel?** **Recomiendo** por fecha de emisión (es la que ve SUNAT y la que usa el contador); las ventas siguen por día operativo. Un cobro de las 02:00 del 1 de diciembre es venta del 30 de noviembre y comprobante de diciembre.
15. **¿Quién puede exportar?** HU-37 dice "como administrador". **Recomiendo** solo el Administrador (el archivo lleva datos personales de clientes); el Supervisor ve el estado y la cuota de su sucursal pero no exporta.
16. **¿Qué lleva el Excel?** **Recomiendo** una fila por comprobante (sin el detalle de productos) con las columnas del criterio 66; las notas de crédito con montos en negativo; los rechazados y anulados incluidos con su estado; sin los simulados. A confirmar con un contador (sobre todo el signo de las notas).
17. **¿Un archivo por sucursal o uno para todas?** **Recomiendo** uno para todas las sucursales del Administrador, con las columnas Sucursal y RUC del emisor, y la opción de filtrar una sucursal (si tienen RUC distintos, el contador puede pedir uno por RUC).
18. **¿Se audita la exportación?** **Recomiendo sí** (`exportar_comprobantes`), porque saca datos personales del sistema (Ley 29733).
19. **¿Hay un tope?** **Recomiendo** 50 000 filas por archivo (unos cinco meses de una sucursal muy activa en uno solo); más que eso responde "Exporta por sucursal".
20. **"Aun suspendido, el cliente puede consultar y exportar sus datos": ¿qué exporta?** **Recomiendo** que en el MVP sean los reportes (todos funcionan suspendidos) y el Excel de comprobantes de HU-37; una exportación completa de la empresa (carta, clientes, ventas) se atiende por soporte. Precisarlo en el diseño.
21. **¿En qué día se muestra un turno?** **Recomiendo** en el día operativo en que se abrió (el que guarda el turno), con todas sus ventas, como la Z; por eso la suma de los turnos de un día puede diferir del resumen de ese día si un turno cobró después del corte (criterio 23).

**9c:** ninguna pregunta abierta. Las decisiones del usuario del 2026-12-08 cubren los tres pendientes; lo que el especificador tuvo que concretar está en «Decisiones del especificador» (13 a 18).

## Pendientes al cierre de 9a

Lo que queda abierto al cerrar 9a. Los puntos (a) y (b) esperan una decisión; el (c) son observaciones aceptadas.

- **(a) Consulta al usuario sin responder:** el cambio de boleta a factura baja las ventas netas aunque no se devuelva dinero (criterio 16; ronda 1, O1). Recomendación del orquestador: que el cambio no afecte las ventas netas. Hoy la API lo cuenta así.
  - **Actualización (2026-12-08): resuelto por decisión del usuario,** que acepta la recomendación. Se implementa en la entrega 9c (criterios 78 a 85): la nota del cambio sale de `notasCredito` y de `ventasNetas`, y en Control aparece como «Cambio a factura» sin monto.
- **(b) Por confirmar con el contador (9b):** el signo de las notas de crédito en el Excel, que van en negativo (criterio 67 y pregunta 16).
  - **Actualización (2026-12-08): resuelto por decisión del usuario:** quedan en negativo. Sin cambio de código.
- **(c) Observaciones aceptadas de las rondas de ataque:** las O1 a O8 de la ronda 1 (en `plan.md`) y, de la ronda 2, O1 (los años 0001 a 0099 responden 400 "La fecha no existe": el esquema de fechas de `packages/contratos` usa `Date.UTC`, que lee esos años como 1900 a 1999; el dominio sí las acepta) y O3 (la huella del cursor de turnos y de control no incluye la hora de corte).

## Pendientes al cierre de 9b

Tras las dos rondas de ataque de 9b y la revisión (la ronda 1 dio F1, F2 y O3, corregidas en `bfb970c` con sus pruebas `ronda1b-*`; la ronda 2 no encontró fallas). Siguen abiertos (a) y (b) de «Pendientes al cierre de 9a». Decisiones en `plan.md` ("Decisiones tras la ronda 1 de ataque de 9b", "Ronda 2 de ataque de 9b" y "Revisión de 9b (T36)").

**Actualización (2026-12-08):** (a), (b) y (d) quedan resueltos por decisión del usuario; (a) y (d) se implementan en la entrega 9c. Siguen abiertos (e) a (h).

- **(d) Decisión de diseño pendiente del usuario:** no hay límite de exportaciones simultáneas ni tope de tiempo para la transacción de la exportación (ronda 1, O1 y O2). Medido con un pool de 2 conexiones: dos exportaciones de 30 001 filas de una empresa demoraron una consulta de otra empresa de 17 ms a 5,4 s. Propuesta del orquestador: un semáforo por instancia (una o dos exportaciones a la vez, 429 con `Retry-After` al resto) y un `statement_timeout` para esa transacción.
  - **Actualización (2026-12-08): resuelto por decisión del usuario,** que acepta la propuesta con dos exportaciones a la vez. Se implementa en la entrega 9c (criterios 86 a 92): 429 `EXPORTACION_OCUPADA` con `Retry-After: 5` y 30 s por sentencia (503 `EXPORTACION_DEMORADA`).
- **(e) Por verificar abriendo el archivo en Excel:** un texto con la forma `_xHHHH_` (por ejemplo un cliente llamado `_x0041_`) podría verse como el carácter escapado (ronda 2, O2).
- **(f) Observaciones aceptadas:** el 405 del HEAD no trae cabecera `Allow`; la fila de auditoría queda aunque el cliente corte la descarga (el dato ya salió de la base); un cierre de porciones registrado entre dos lecturas de mermas podría contarse dos veces o ninguna (no reproducido); el kardex de Reportes con `desde` mayor que `hasta` responde 200 vacío, igual que el de 007 (criterio 56).
- **(g) Aviso de la pantalla:** `ReportesPagina` decide la pestaña Inventario por el plan de la sucursal activa (`sesion.modulos`), no por la sucursal que se elige en el filtro. Es el hallazgo 10 de la revisión (T36), aceptado sin cambio.
- **(h) Avisos de `pnpm audit` en `exceljs`:** dos avisos moderados, ambos en dependencias transitivas (`uuid` por debajo de 11.1.1 y `glob` hasta 14.0.5). No se alcanzan con el uso actual ni son de `exceljs` en sí. `exceljs` 4.4.0 es la última versión publicada, así que no hay parche directo; si crece el riesgo, la salida es fijar versiones corregidas con `pnpm.overrides` (`plan.md`, «Revisión de 9b (T36)»).

## Pendientes al cierre de 9c

Tras las dos rondas de ataque de 9c y la revisión (T49). Quedan resueltos (a), (b) y (d) de «Pendientes al cierre de 9a» y de «Pendientes al cierre de 9b». Siguen abiertos (e) a (h) de «Pendientes al cierre de 9b», y los de abajo.

- **(i) La vía del `replace` en la guarda (resuelta el 2026-12-09):** se confirmó con la prueba protegida `apps/api/test/guarda-parametros-con-replace.spec.ts` y se corrigió en el núcleo de 001 (commits `f7ae225` y `a5e7aac`), junto con el endurecimiento de los criterios 22f a 22k. Ver «Ronda 2 de ataque de 9c» en `plan.md`.
- **(j) Intermitencia de una prueba de inventario:** `apps/api/test/inventario-critica/ronda9-pool-cierre-aparte.spec.ts` falla a veces en la corrida completa, por carga: depende de que el pool aparte consiga conexión en 2 s y el candado en 1 s. Pasa sola 5 de 5 y con toda su carpeta. No se modificó en 9c.
- **(k) Hueco de prueba de la PWA en Control:** la fila del cambio, con «Sin monto» (criterio 85), no tiene prueba de la PWA. La revisión (T49) lo aceptó como hueco de cobertura.
- **(l) Riesgos aceptados de 9c (ya en la especificación):** el cupo es por instancia, no en total (con la configuración por defecto, N instancias dejan pasar hasta 2N exportaciones a la vez), y es compartido entre empresas: una empresa puede ocupar los dos lugares, y el 429 no dice de quién es la exportación en curso. El tope es por sentencia y no por exportación: un archivo de 50 000 filas son unas 26 sentencias. Ver «Riesgos aceptados propuestos».

## Decisiones del especificador

No son reglas de negocio nuevas, sino cómo se concretan las de las fuentes. Pendientes de la aprobación del usuario junto con la especificación.

1. **Módulo nuevo `reportes` sin tablas,** que solo compone lo que le dan los servicios de consulta de cada módulo dueño (regla del monolito modular); no tiene SQL (criterio 45).
2. **Todas las rutas bajo `/reportes/…`,** para no tocar las pruebas de clasificación de 004 a 008, que fallan con rutas nuevas bajo sus prefijos.
3. **`@AlcanceDeReportes`** en seguridad usa `alcanceReportes(rol)` de la matriz en vez de inventar una acción `VER_REPORTES`: la matriz ya dice el alcance por rol.
4. **Cuadre por conjunto de cobros:** facturación devuelve primero los comprobantes con cobro del rango y caja suma solo los pagos de esos cobros. Como el comprobante y los pagos se confirman en la misma transacción del cobro, cada respuesta cuadra aunque haya cobros en curso, sin `REPEATABLE READ` (que la guarda no permite) y sin bloquear.
5. **Sumar lo guardado:** ventas de `comprobante`, pagos de `pago` y `cobro`, productos de `comprobante_linea`, control de `auditoria`. Ningún reporte llama a `calcularCuenta` ni recalcula impuestos.
6. **El resumen de turnos reutiliza el cálculo del X:** `resumenDeTurno(id)` pasa a ser `resumenDeTurnos([id])`, así cada fila es igual al X por construcción.
7. **El reporte de control sale de la auditoría** y no de las tablas de pedidos, porque guarda solicitante, autorizador y equipo, y es inmutable.
8. **Excel con `exceljs`** (licencia MIT), generado en la petición con su escritor por streaming hacia un buffer, dentro de la transacción de la petición, leyendo los comprobantes por páginas de 2 000; sin pg-boss ni archivos guardados: el volumen de un mes es chico, no hace falta almacenamiento ni enlaces de descarga, y el archivo con datos personales nunca queda en el servidor. Se descartan SheetJS (ya no se publica en npm) y CSV (el contador pidió Excel y los montos y fechas quedan con tipo).
9. **Solo índices nuevos** (modelo de datos); ningún dato desnormalizado ni tablas de resumen: los volúmenes de un restaurante pequeño no lo piden.
10. **Sin tiempo real:** los reportes se piden al abrir y con "Actualizar"; nada se guarda en el equipo.
11. **Sin librería de gráficos** en la PWA: barras con CSS, por el presupuesto.
12. **Consultas por lotes** de hasta 5 000 ids entre módulos (con `unnest` de arreglos), para que el número de consultas no dependa del volumen.

**9c** (cómo se concretan las decisiones del usuario del 2026-12-08):

13. **La nota del cambio se reconoce en facturación por sus vínculos** (`afecta_a_id` → factura con `motivo_reemplazo = 'CAMBIO_A_FACTURA'`), no por `nota_credito.tipo` de caja ni por la auditoría: reportes sigue sin SQL y cada módulo lee solo sus tablas. Así cubre también las reemisiones de la nota, que copian `afecta_a_id`.
14. **El X y la Z no se tocan.** No hace falta: la nota del cambio no tiene turno. Reportes y el X siguen iguales turno por turno.
15. **En Control, el cambio sigue siendo `NOTA_CREDITO`** (no un octavo tipo): agregar un tipo cambiaría `TIPOS_EVENTO_CONTROL`, el contrato, los totales de siete tipos y la correspondencia uno a uno entre acción y tipo. Se marca con la descripción y con `monto: null`, que ya es la forma de «sin monto» del criterio 36.
16. **El cupo es configuración de la API, no una regla de `packages/dominio`:** es un límite de operación que la PWA no usa. Por defecto 2, como decidió el usuario.
17. **El 429 va después del alcance y antes de contar:** el 400 y el 404 siguen siendo deterministas con cupo lleno, y una exportación rechazada no toca `comprobante`. `Retry-After` de 5 s: la mediana medida de un archivo de 20 000 filas es 2,8 s.
18. **El tope de tiempo se fija por una vía nueva del núcleo** (`ContextoEmpresa.limitarDuracionDeSentencias`, con el mismo patrón que `SQL_FIJAR_ACTOR`), porque la guarda de la API rechaza `SET` y `set_config` en las transacciones con empresa y así debe seguir para el código de los módulos. Se descartan: un `statement_timeout` por conexión para todo el pool (afectaría todas las rutas), un pool aparte para las exportaciones (la exportación dejaría la transacción de la petición, con su sesión y su actor para la auditoría) y una función de la base que llame a `set_config` (cualquier módulo podría llamarla, contra el criterio 38e). El tiempo vencido responde 503 `EXPORTACION_DEMORADA`, no 500, y no se reintenta solo.

## Cambios propuestos a los documentos compartidos

Texto propuesto según las recomendaciones; se ajusta con las respuestas del usuario. El orquestador los lleva a los documentos en el paso 8.

**Aplicados (2026-12-07, cierre de 9b):** los cambios de abajo ya están en los dos documentos compartidos (requerimientos, revisión 77; diseño, revisión 55). El documento de diseño no tiene una sección de navegación: la ubicación de "Reportes" en la barra quedó en la viñeta del módulo Reportes.

**Requerimientos**

- **RF-79:** "…con el consolidado de la empresa. Las ventas son los comprobantes nacidos de un cobro, por día operativo; las notas de crédito se muestran aparte; también por tipo de orden y canal" (preguntas 5 y 6).
- **RF-80:** "Anulaciones, descuentos, cortesías y notas de crédito, con quién lo pidió y quién lo autorizó" (pregunta 7).
- **RF-81:** "Stock valorizado, kardex y mermas de cada sucursal" (pregunta 13).
- **RF-82:** "Estado de los comprobantes del mes (por fecha de emisión) y consumo de la cuota del plan" (pregunta 14).
- **RF-83:** "Exportar a Excel los comprobantes del mes para el contador (solo el administrador; sin los simulados)" (preguntas 15 y 16).
- **HU-36:** "Se puede filtrar por fecha, sucursal y usuario (quien lo pidió o quien lo autorizó)" (pregunta 8).
- **HU-37:** agregar "Las notas de crédito van en negativo; incluye todas las sucursales o una" (preguntas 16 y 17).

**Diseño**

- **Suspensión por falta de pago:** "Aun suspendido, el cliente puede consultar sus reportes y exportar los comprobantes a Excel; una exportación completa se pide a soporte" (pregunta 20).
- **Matriz de permisos, fila Reportes:** precisar "Cajero: su turno (X), en Caja" (pregunta 2).
- **Navegación de la PWA:** "Reportes" en la barra del Supervisor y del Administrador; "Disponibilidad" del Supervisor y "Carta" del Administrador pasan a Cocina y Ajustes (pregunta 12).

### 9c

Texto propuesto por las decisiones del usuario del 2026-12-08; el orquestador lo lleva a los documentos en el paso 8 de 9c.

**Aplicados (2026-12-08, cierre de 9c):** los cambios de abajo ya están en los dos documentos compartidos (requerimientos, revisión 80; diseño, revisión 56).

**Requerimientos**

- **RF-79:** donde dice «las notas de crédito se muestran aparte», decir «las notas de crédito se muestran aparte, con las ventas netas (ventas menos notas de crédito); el cambio de boleta a factura no cuenta como nota de crédito ni baja las ventas netas, porque no devuelve dinero».
- **RF-80:** «Anulaciones, descuentos, cortesías y notas de crédito, con quién lo pidió y quién lo autorizó; el cambio de boleta a factura aparece como tal, sin monto de pérdida».
- **RF-83:** agregar «Se preparan a lo más dos archivos a la vez; si hay otro en preparación, se pide intentarlo en unos segundos».
- **HU-37:** «Las notas de crédito van en negativo» queda confirmado por el usuario (2026-12-08); sin cambio de texto.

**Diseño**

- **Módulo Reportes, exportación a Excel:** «El archivo se arma en la petición, con a lo más dos exportaciones en curso por instancia de la API (las demás reciben 429 con `Retry-After`) y un tope de 30 s por sentencia de la base (si se pasa, 503 sin archivo y sin auditoría). El cupo es en memoria, por instancia; no usa Redis ni tablas».
- **Módulo Reportes, ventas:** «Las ventas netas no restan la nota de crédito de un cambio de boleta a factura; el estado del mes, la cuota y el Excel sí la cuentan, porque son documentos ante SUNAT».
