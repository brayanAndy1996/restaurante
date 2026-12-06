# 008 · Tareas

Cada tarea indica su rol y los criterios de `spec.md` que cubre. Ruta crítica confirmada por el orquestador (2026-12-01): P1 a P6 en 8a; 8b no es crítica.

**Orden de ejecución.** Primero **8a · API, bandeja y pedidos por teléfono** completa (fases A, B, C y D, y su commit de cierre); después **8b · Pedir desde la carta web** (fases A, C y D). Cada grupo de la fase C termina con un commit propio (lo hace el documentador) y la suite en verde, salvo las pruebas protegidas de 008 que se ponen en verde en un grupo posterior (cada tarea del tester dice cuáles pueden seguir en rojo). Las pruebas protegidas de 001 a 007 nunca quedan en rojo en un commit.

**Qué lleva pruebas protegidas.** Lo propuesto como ruta crítica en `spec.md`: P1 aislamiento (15, 31, 32, 74, 81 a 85), P2 pedido web (6 a 8, 14, 16 a 30, 35 a 51), P3 pedido por teléfono (53 a 57), P4 montos (9 a 11, 19, 39, 55, 60, 61), P5 cierre de caja (65, 66) y P6 permisos y trazabilidad (76 a 80). Las escribe test-writer en la fase B, antes de implementar, y nadie más las toca. Lo demás lleva las pruebas que decida quien implementa.

**Nombres.** `T` son tareas de implementación, revisión y cierre; `P1` a `P6`, las pruebas protegidas; `R1`, la confirmación en rojo del tester.

---

## Entrega 8a · API, bandeja y pedidos por teléfono

### Fase A · Armado mínimo y firmas públicas (backend)

Deja lo necesario para que las pruebas protegidas compilen y corran. No implementa reglas, permisos ni tablas.

- [x] T1 · backend · Línea de base: medir el presupuesto de la PWA (`pnpm build --force` y `pnpm --filter @restaurante/app presupuesto`) y anotar el margen en `plan.md` ("PWA"). (criterio 93)
- [x] T2 · backend · `packages/contratos`: `src/delivery.ts` con los esquemas de "Contrato" (entradas estrictas, límites de líneas, cantidades, textos y montos; uniones por `tipo`); `comandaKdsSchema.orden` con `tipo`, `numeroPedido` y `cliente` opcionales; `PEDIDO` en `TIPOS_TRABAJO`; los códigos nuevos y `faltante` y `confirmadoPor` en `src/errores.ts`. Pruebas unitarias de los esquemas. (criterios 1 a 4, 15, 16, 18, 32 a 34, 36, 47, 52, 53, 60, 63, 64, 67; validación de datos)
- [x] T3 · backend · `packages/dominio/src/delivery/`: `catalogos.ts` implementado (constantes del criterio 14, `PLANTILLAS_POR_DEFECTO`, `TEXTO_CONSENTIMIENTO`, `VERSION_CONSENTIMIENTO`); firmas de `estados.ts`, `aceptacion.ts`, `montos.ts`, `telefono.ts` y `mensajes.ts` que lanzan `Error('No implementado')`; `ESTADOS_ORDEN` con los tres estados nuevos (si `packages/dominio/test/salon/catalogos.spec.ts` es protegida, avisar al orquestador antes de cambiarla); las entradas `@restaurante/dominio/delivery` y `…/delivery/montos`. (criterios 6 a 14, firmas)
- [x] T4 · backend · Firmas que lanzan `Error('No implementado')`, en las rutas de archivo de `plan.md`: `DeliveryModule` registrado en `AppModule` con todos los controladores y rutas de la tabla de endpoints **sin** `@Permiso`, `@RequiereModulo` ni `@Publica` (se agregan en la fase C; las públicas sin `@Publica` responden 401, que es el rojo esperado); `OrdenesSinMesaService` (todos sus métodos), `CartaVentaService.prepararCargo`, `CartaConsultaService.esProductoDeEnvioValido`, `SucursalesConsultaService.contactoPublico`, `documentoDePedido`; `hayOrdenesAbiertas` con el tercer parámetro opcional `ahora` (sin cambiar su comportamiento todavía). Sin migraciones.

### Fase B · Pruebas primero (ruta crítica: P1 a P6)

Las escribe test-writer a partir de `spec.md` y de los contratos públicos, sin mirar la implementación. Todos los archivos nuevos llevan al inicio `// spec: 008-para-llevar-y-delivery (pruebas protegidas)` y viven en `apps/api/test/delivery-critica/` (salvo las de `packages/dominio`, en `packages/dominio/test/delivery/`). Usan la app real con `crearAplicacion({ inventario: 'real' })` donde se prueba stock, `RelojManual`, `PublicadorEnMemoria` (o el tiempo real habilitado donde se prueban salas), `ClientePublico` de 005 para las rutas públicas, la carta de ejemplo de 004 creada por las rutas de 003 (más "Táper" y "Delivery"), la carta web publicada por las rutas de 005, empresas por `POST /plataforma/empresas` y usuarios por `POST /usuarios`. La configuración de delivery, el horario y el WhatsApp de la sucursal se fijan **por las rutas públicas de la API**, nunca por SQL. Toda escritura por SQL (solo para las pruebas de RLS y del trigger) fija antes un actor. Los nombres son sugeridos.

- [x] P1 · test-writer · Aislamiento, en `rls-delivery.spec.ts`, `referencias-delivery.spec.ts`, `publico-delivery.spec.ts` y `aislamiento-delivery.spec.ts`: lectura, actualización, borrado e inserción entre empresas en cada tabla del criterio 81 con actor de A y el mensaje de la política (82); cada referencia cruzada del 83; las claves exactas de `condicionesPedido`, `pedidoPublico` y `estadoPedidoPublico` con esquemas estrictos y el mismo 404 para todo lo que no se ve (15, 31, 32); ids de B en rutas y cuerpos, ids de cliente repetidos entre empresas, el estado de un pedido de B con las direcciones de A, el mismo teléfono en A y en B como dos clientes (74, 84); 100 peticiones concurrentes alternando A y B con pool de 2 y eventos solo en su sala (85). Antes de escribir, ajustar `RUTAS_PUBLICAS` de `apps/api/test/acceso/fabrica-sesiones.ts` con las tres rutas nuevas y la línea `// Ajustado por 008-para-llevar-y-delivery: rutas públicas del pedido web.`, sin tocar nada más; si otra prueba protegida afirma la lista de rutas públicas, avisar al orquestador. (criterios 15, 31, 32, 74, 81 a 85)
- [x] P2 · test-writer · Pedido web:
  - En `packages/dominio/test/delivery/`: `estados.spec.ts` (6, 7, con los bordes de 29:59.999 y 30:00.000), `aceptacion.spec.ts` (8) y `limites.spec.ts` (constantes y `RangeError` del 14).
  - `crear-pedido.spec.ts`: W1 y W2 con su respuesta exacta y lo guardado (orden, `pedido_web`, entrega, sin cliente) (16, 21); líneas rechazadas con todo o nada (17); datos inválidos, consentimiento, modalidad y forma de pago (18); horario y sucursal sin pedidos, también sin WhatsApp y sin horario (20); el número del día, concurrente y revertido (22); nada a cocina, ni en salón, cuentas ni KDS, y la orden pendiente rechazada por envíos, anulaciones, mover, unir, pre-cuenta y cobro (23); el enlace de WhatsApp con el texto exacto del criterio 13 (24); el orden de los rechazos (29); el evento solo en S1 y nunca en réplicas ni rechazos (30).
  - `crear-pedido-replicas-y-limites.spec.ts`: réplica por id con el mismo cuerpo aunque ya esté confirmado o vencido, otra entrada u otra sucursal, diez simultáneas (25); uno pendiente por teléfono, el vencido que no bloquea y dos simultáneos (26); límite por conexión con IPv4, IPv6 del mismo /64 y escrituras distintas de la misma IP, diez simultáneas (27); tope de 30 pendientes de la sucursal (28).
  - `confirmar.spec.ts`: confirmar W1 tal cual y con cantidades cambiadas y una línea quitada, con los ítems a precio del sistema, las comandas por estación con "DELIVERY 1", el descuento de stock de 007 y la orden `ABIERTA` (36 a 38, 41); un precio cambiado; una línea agotada y `STOCK_INSUFICIENTE` sin guardar nada y con el pedido pendiente (37, 38); vencido al leer en la lista, el detalle y el estado público (35); vencido en el borde y guardado al confirmar (43); rechazado, por teléfono y de otra sucursal (43); la persona que repite y la otra persona, dos simultáneas, confirmar y rechazar a la vez, nunca dos envíos ni dos descuentos (42, 44); eventos (45); sin mozo y autor del envío (46).
  - `rechazar-y-vencer.spec.ts`: rechazo con su registro y su mensaje, réplica de la misma persona, sobre confirmado y vencido (47); sin efectos en stock, cocina ni clientes (48); anular un `DELIVERY` confirmado con la ruta de 004 (49); vencer al leer, `descartada_en` igual a `venceEn` sin importar quién lo guarda, sin evento, y no se revive (50, 51); el trigger rechaza volver a `PENDIENTE` y salir de `RECHAZADA` o `VENCIDA` por SQL.
  (criterios 6 a 8, 14, 16 a 30, 35 a 51)
- [x] P3 · test-writer · Pedido por teléfono, en `telefono.spec.ts`: T1 registrado con su número, entrega, envío, cargo, ticket y cliente (53); teléfono fijo sin mensaje, consentimiento `false` sin ficha, sin horario ni mínimo (54); todo o nada con una línea rechazada, `STOCK_INSUFICIENTE` y `MONTO_FUERA_DE_RANGO` (53); réplicas por IK, por `id` y diez simultáneas (56); eventos (57). (criterios 53 a 57)
- [x] P4 · test-writer · Montos:
  - `packages/dominio/test/delivery/montos.spec.ts`: cada ejemplo de los criterios 9 a 11 (distritos con tildes y espacios, `A_COORDINAR`, totales de W1 y W2, mínimo, falta, "paga con" exacto, insuficiente y por coordinar) y propiedades: para líneas y costos al azar, `total = subtotal + costo` con 2 decimales y nunca un número de coma flotante.
  - `apps/api/test/delivery-critica/montos-pedido.spec.ts`: el 422 de distrito, mínimo y "paga con" al crear (19) y al registrar por teléfono (55); el cargo de envío en la cuenta de W1 (`"59.80"`), su ausencia con costo `"0.00"`, el costo "a coordinar" obligatorio al confirmar, el producto de envío desactivado (39); agregar el costo después y sus 409 (60); W1 confirmado y cobrado con efectivo, el comprobante con tres líneas, el vuelto y la orden `CERRADA` (61).
  (criterios 9 a 11, 19, 39, 55, 60, 61)
- [x] P5 · test-writer · Cierre de caja, en `cierre-con-pedidos.spec.ts`: el último turno con un pedido web pendiente vigente responde 409 `CIERRE_BLOQUEADO` con `ordenes` contándolo; vencido (con `RelojManual`, sin guardarlo), rechazado o confirmado y cobrado no bloquea; un `DELIVERY` abierto bloquea como en 006. (criterios 65, 66)
- [x] P6 · test-writer · Permisos y trazabilidad, en `permisos-delivery.spec.ts`: clasificación de las rutas recorriendo las registradas en Nest, sin rutas nuevas bajo los prefijos del criterio 76 (76); rechazos por rol con contraseña y con PIN sin cambios, auditoría ni eventos, rol de la sucursal activa, sin sucursal y sin módulo (77); quién confirmó o rechazó con usuario, equipo y sesión, la creación con el actor `carta-web`, el teléfono con la persona y la sesión de soporte (78); filas `configurar_delivery_sucursal`, `configurar_mensajes_delivery` y `olvidar_cliente` exactas y ninguna en réplicas, rechazos ni en crear, confirmar o rechazar (79); ninguna ruta pide clave (80). (criterios 76 a 80)
- [x] R1 · tester · Confirmar que P1 a P6 fallan por la razón esperada ("No implementado", tablas o estados inexistentes, rutas sin `@Permiso` que no responden 403, rutas públicas sin `@Publica` que responden 401) y no por importación, sintaxis, configuración o tiempo de espera; y que las pruebas de 001 a 007 siguen en verde (con el ajuste de `RUTAS_PUBLICAS` y, si lo autorizó el orquestador, el de `ESTADOS_ORDEN`). La fase B se commitea entera.

### Fase C · Implementación por grupo

Las tareas de backend y frontend no modifican, borran ni debilitan las pruebas de la fase B. El frontend usa la skill `impeccable` y sigue `DESIGN.md` y `PRODUCT.md`.

#### C1 · Reglas puras, modelo y configuración (RF-45, RF-49)

- [x] T5 · backend · Implementar `packages/dominio/src/delivery/` hasta que pasen las pruebas de dominio de P2 y P4; pruebas del desarrollador de `telefono.ts` y `mensajes.ts` (12, 13, 69). (criterios 6 a 14, 69)
- [x] T6 · backend · Migraciones 1 a 3 de `plan.md` (orden con estados, columnas, `CHECK`, índices y trigger; `contador_pedido`; las siete tablas de delivery con RLS, trazabilidad, llaves compuestas, `CHECK`, índices y privilegios; el tipo `PEDIDO` de los trabajos). Comprobar que las pruebas de catálogo de 001 y 002 las recorren y el ciclo subir, revertir y subir. (criterios 21, 50, 81 a 83)
- [x] T7 · backend · Configuración: `/sucursales/:sucursalId/delivery` con `faltantes`, `/delivery/mensajes`, `/delivery/condiciones`, auditoría y 404 de B; `SucursalesConsultaService.contactoPublico`; `CartaConsultaService.esProductoDeEnvioValido`. (criterios 1 a 5)
- [x] T8 · tester · Suite, lint y tipos; las pruebas de dominio de P2 y P4 en verde; las demás de P1 a P6 pueden seguir en rojo.

#### C2 · Pedido web público (HU-21, RF-42 a RF-45)

- [x] T9 · backend · `OrdenesSinMesaService.crearPendiente`, `bloquear`, `guardarVencida` y el contador del día. (criterios 21 a 23)
- [x] T10 · backend · `publico.controller.ts` con `@Publica()` (y la lista cerrada de rutas públicas), `PedidosWebService.crear` con el flujo de `plan.md` (consultivos en orden, réplica por huella, límites, tope en curso, validación con `prepararLineas`, montos, inserciones, `resumenParaWhatsapp`, `pedido.nuevo`) y `estado`; condiciones con `ETag`. (criterios 15 a 32)
- [x] T11 · tester · Suite, lint y tipos; las partes de P1 y P2 de creación y estado en verde; las de confirmar, P3 a P6 pueden seguir en rojo.

#### C3 · Bandeja, confirmar, rechazar, vencer, cargo, ticket y comanda (HU-22, RF-46)

- [x] T12 · backend · `OrdenesSinMesaService.confirmarYEnviar`, `rechazar`, `agregarCargo`, `cargoVigente` y `resumenes`; `CartaVentaService.prepararCargo`; mover, unir y pre-cuenta con 409 `ORDEN_SIN_MESA`. Medir la confirmación de 30 líneas con el puerto real contra la cota del envío de 004 y anotarla en `plan.md`. (criterios 38, 39, 62)
- [x] T13 · backend · `BandejaService` (lista con `ETag` y consultas fijas, detalle con revisión, cliente conocido y cuenta), `ConfirmacionService` (confirmar y rechazar con el flujo de `plan.md`, réplica de la misma persona, vencido guardado con 409), `POST /pedidos/:id/costo-envio`. (criterios 33 a 48, 50, 51, 60)
- [x] T14 · backend · Ticket del pedido (`documentoDePedido`, trabajo `PEDIDO`, reimpresión) y la comanda y el KDS marcados (`comanda.ts`, `TicketsDePedidos`, `CocinaService`), sin cambiar ni un byte de las comandas de mesa y de mostrador (prueba de comparación exacta del desarrollador). (criterios 63, 64)
- [x] T15 · tester · Suite, lint y tipos; P2 en verde; P3 a P6 pueden seguir en rojo.

#### C4 · Teléfono, clientes, mensajes, cierre de caja y permisos (HU-23, HU-24, RF-47 a RF-49, RF-55)

- [x] T16 · backend · `OrdenesSinMesaService.abrirYEnviar` y `PedidosTelefonicosService` (todo o nada, réplicas por IK y por `id`, cargo, ticket, eventos). (criterios 53 a 57)
- [x] T17 · backend · `ClientesService`: búsqueda exacta, guardar al confirmar y al registrar (consentimiento, direcciones, tope de 5), olvidar con auditoría. (criterios 40, 52, 70 a 74)
- [x] T18 · backend · Mensajes de un pedido con las plantillas de la empresa. (criterios 67 a 69)
- [x] T19 · backend · `hayOrdenesAbiertas` con los pendientes vigentes y el reloj de la API, y su uso en el cierre de 006. (criterios 65, 66)
- [x] T20 · backend · `@Permiso`, `@RequiereModulo` y `@Publica` en todas las rutas según la tabla de endpoints; trazabilidad de quién confirmó o rechazó. (criterios 76 a 80)
- [x] T21 · tester · Suite, lint y tipos; P1 a P6 en verde.

#### C5 · PWA (HU-22, HU-23, HU-24)

- [x] T22 · frontend · Aviso global con sonido repetido y "Silenciar 5 minutos"; segmento "Pedidos" en Caja; bandeja con sus tres segmentos y el refresco. (criterios 86 a 88)
- [x] T23 · frontend · Detalle por confirmar (líneas, revisión, costo "a coordinar", tiempo, confirmar, rechazar con atajos, WhatsApp) y en curso (cuenta, agregar con el comandero en modo pedido, cobrar con datos sugeridos, ticket, costo de envío, mensajes). (criterios 89, 90)
- [x] T24 · frontend · Pedido por teléfono con la búsqueda del cliente, el comandero en modo pedido y el reintento con el mismo `id`. (criterio 91)
- [x] T25 · frontend · Ajustes › Delivery y Mensajes al cliente; KDS con "Delivery 1 · Rosa Quispe". (criterios 64, 92)
- [x] T26 · frontend · E2E del criterio 94 con Playwright; compatibilidad y presupuesto. (criterios 93, 94)
- [x] T27 · tester · Suite completa, lint, tipos, presupuesto de la PWA y E2E. (Verificado directamente por el orquestador: ver `plan.md`, "C5 (PWA): verificación y desviaciones".)

### Fase D · Ataque, revisión y cierre

- [x] T28 · adversarial · Recibe `spec.md`, `plan.md` y el código de 8a (no las notas de quien implementó). Buscar al menos: pedidos falsos que lleguen a cocina sin confirmar; saltarse los límites (mismo celular escrito de otra forma, IPv6, réplicas con cuerpos distintos, ráfagas concurrentes); confirmar dos veces o confirmar y rechazar a la vez; confirmar en el instante del vencimiento; dos envíos, dos cargos o dos descuentos de stock del mismo pedido; un costo de envío o un precio manipulado desde la entrada; la ficha de un cliente real cambiada por un pedido falso; un pendiente que no bloquee la Z o un vencido que la bloquee; datos de otra empresa por las rutas públicas, la búsqueda de clientes o los eventos; rutas sin clasificar; abrazos mortales entre confirmar, el envío de 004, el inventario de 007 y olvidar un cliente. Cada falla se convierte en una prueba nueva (test-writer) y se vuelve a la fase C.
- [x] T29 · orquestador · `git diff` desde el commit de la fase B: ningún commit de implementación tocó los archivos de P1 a P6 (ni las protegidas de 001 a 007, salvo los ajustes autorizados de la fase B).
- [x] T30 · revisor · Comparar 8a con `spec.md`, `plan.md` y `CLAUDE.md` (módulos dueños de sus tablas, RLS, `decimal.js`, idempotencia, efectos después de confirmar, nombres en español).
- [x] T31 · tester · Suite completa, lint, tipos, presupuesto y E2E. (El E2E de 008 todavía no existe: depende de C5, que sigue pendiente. El E2E de 001 a 007 no se repitió: nada de la API tocada en 8a cambia sus contratos públicos ni sus pruebas protegidas, que ya quedaron 100% en verde.)
- [x] T32 · documentador · Commit de cierre de 8a; `README.md`, una guía nueva en `docs/guia-de-uso/` con el número que siga (configurar, bandeja, confirmar, teléfono, mensajes, clientes) y las notas de `docs/aprendizaje/` que correspondan.
- [x] T33 · orquestador · Llevar a los documentos compartidos los "Cambios propuestos" aprobados. (RF-44, RF-45, RF-46, RF-47, RF-55 y HU-22 en el documento de requerimientos; Reglas de negocio › Delivery y Modelo de datos › Pedidos en el de diseño. Nota añadida en "Estados": el diagrama de estados todavía no dibuja Pendiente/Rechazada/Vencida del pedido web, queda pendiente para quien lo mantenga.)

---

## Entrega 8b · Pedir desde la carta web

### Fase A · Diseño y línea de base

- [x] T34 · frontend · Con `impeccable`, ampliar `apps/web/PRODUCT.md` y `apps/web/DESIGN.md` con el carrito, el formulario de datos, la página del pedido y el aviso de "no recibimos pedidos"; el orquestador lo muestra al usuario para su aprobación. (criterio 103) — pendiente de aprobación.
- [x] T35 · frontend · Línea de base del presupuesto de `apps/web` (`pnpm --filter web presupuesto`) y límites nuevos del criterio 102 en el script. (criterio 102)

### Fase C · Implementación por grupo

- [x] T36 · frontend · C6 · Isla `PedidoEnCarta` cargada después de la primera vista: condiciones, "Agregar" con la hoja de producto del modo mesa, barra "Tu pedido", hoja del pedido con mínimo y agotados, carrito en `localStorage` con vencimiento de 24 horas. Pruebas de componentes. (criterios 95, 96) — orquestador corrigió el mínimo antes de saber la modalidad y subió el presupuesto de la carta a 141 kB; ver `plan.md`, "C6 (carta web)".
- [x] T37 · frontend · C7 · `/pedido`: formulario de datos con las reglas de `packages/dominio`, consentimiento con su enlace, "Recordar mis datos", envío con el mismo `id` hasta una respuesta final y los mensajes de cada código. Pruebas de componentes. (criterios 97, 98, 104) — verificado por el orquestador sin correcciones; ver `plan.md`, "C7 (carta web)". `Referrer-Policy`, `robots.txt` y `docker-compose`/`DESPLIEGUE-LOCAL.md` de `POLITICA_PRIVACIDAD_URL` quedan para T38.
- [x] T38 · frontend · C8 · `/pedido/<id>`: "Recibimos tu pedido", botón de WhatsApp, estado cada 15 segundos y al volver, cabeceras de caché y `robots`; E2E de punta a punta con la PWA; `POLITICA_PRIVACIDAD_URL` en `.env.example`, `docker-compose` y `DESPLIEGUE-LOCAL.md`. (criterios 99 a 101, 105, 106) — verificado por el orquestador (lint, tipos, 292/292, build, presupuesto y el E2E de la API falsa, 82/82, corridos de nuevo); ver `plan.md`, "C8 (carta web)".
- [x] T39 · tester · Suite de `apps/web`, lint, tipos, presupuesto, axe y E2E. — 386/386 en verde, incluido el E2E de punta a punta con PostgreSQL y la API real (008 y el de 005 sin regresión); margen de 0.7 kB en `/pedido`.

### Fase D · Revisión y cierre

- [x] T40 · revisor · Comparar 8b con `spec.md`, `plan.md` y los contratos de 8a (sin tocarlos). — 4 hallazgos importantes y 10 menores; remediación del orquestador en `plan.md`, sección "C9 (carta web)".
- [x] T41 · tester · Suite completa del monorepo, lint, tipos, presupuestos y E2E. — Encontró el carrito pasado de 30 kB tras el arreglo de las 24 horas de C9; corregido por el orquestador (`plan.md`, "C10"). Reverificado: 389/389 (295 unitarias + 82 E2E por defecto + 12 E2E de punta a punta con PostgreSQL y la API real), lint y tipos del monorepo en verde. Única falla conocida, fuera de alcance de 008: `apps/app/e2e/facturacion.spec.ts` por variables de entorno de la historia 006b que faltan en el `.env` local (decisión del usuario, no de un subagente).
- [x] T42 · documentador · Commit de cierre de 8b; guía de uso (pedir desde la carta) y README. — Hecha: `README.md` (estado de 8b, «Para llevar y delivery (8a y 8b)», pruebas de `apps/web` y `POLITICA_PRIVACIDAD_URL` en la tabla de variables); `docs/guia-de-uso/09-para-llevar-y-delivery.md` (sección 9.2 para el cliente, y las secciones del cajero renumeradas de la 9.3 a la 9.8) y su índice. Sin lecciones nuevas en `docs/aprendizaje/`: el límite para medir el presupuesto de `apps/web` ya está en `apps/web/README.md` y en `scripts/presupuesto.mjs`.

## Solo ruta crítica

- [x] Pruebas escritas por test-writer y confirmadas en rojo (P1 a P6, R1)
- [x] Pruebas en verde tras la implementación (T21)
- [x] Ataque adversarial sin fallas abiertas (T28)
