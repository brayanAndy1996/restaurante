# Fuentes: Para llevar y delivery

- **Fecha de armado:** 2026-11-30
- **Requerimientos e historias de usuario:** https://claude.ai/artifact/SfRCerAMxTQsFNL23bTuQq
- **Documento de diseño:** https://claude.ai/artifact/1YzRwiYqDapgyVCBsHK2Gd

> Extracto para el especificador; ante discrepancia, mandan los documentos compartidos.

Notas de extracción (no forman parte de los documentos):

- **El especificador no pudo abrir los documentos compartidos en esta sesión** (no tenía disponible la herramienta de documentos). Este archivo reúne el texto literal que ya estaba copiado en `specs/002-plataforma-y-acceso/fuentes.md`, `specs/004-salon-cocina/fuentes.md`, `specs/005-carta-web-mesa/fuentes.md`, `specs/006-caja-cobro/fuentes.md` y `specs/007-inventario/fuentes.md`, cada bloque con su origen. Lo que no estaba copiado en ninguno se lista en la parte D ("Texto que falta extraer"): **el orquestador debe pegarlo aquí antes de la aprobación** y avisar si cambia algún criterio.
- `[…]` marca texto omitido entre fragmentos de una misma sección.

---

## A. Documento de requerimientos

### A.1 Actores (de `002-plataforma-y-acceso/fuentes.md`)

| Actor | Qué hace |
| --- | --- |
| Cajero | Todo lo del mozo, y además cobra, emite comprobantes, maneja la caja y los pedidos web y telefónicos |
| Cliente final | Pide desde la carta web y coordina con el restaurante por WhatsApp |

### A.2 Requerimientos funcionales · **Delivery, carta web y pedidos desde la mesa** (de `005-carta-web-mesa/fuentes.md`, `004-salon-cocina/fuentes.md` y `006-caja-cobro/fuentes.md`)

| ID | Requerimiento |
|---|---|
| RF-40 | Publicar una carta web por empresa y sucursal (dominio/empresa/sucursal) con logo, colores, fotos, horario y vista previa al compartir el enlace |
| RF-41 | Ocultar en la carta web los productos agotados o no disponibles en la sucursal |
| RF-42 | Permitir al cliente armar su pedido con modificadores y combos, e indicar nombre, teléfono, entrega o recojo, dirección con referencia, forma de pago, monto con que paga y, si quiere factura, su RUC |
| RF-43 | Pedir el consentimiento para el tratamiento de datos personales |
| RF-44 | Guardar el pedido como pendiente con un código y abrir WhatsApp hacia el número de la sucursal con el resumen |
| RF-45 | Aceptar pedidos solo dentro del horario de la sucursal, aplicando el pedido mínimo y el costo de envío configurados |
| RF-46 | Mostrar los pedidos pendientes en la bandeja con alerta sonora, confirmarlos o rechazarlos, y vencerlos a los 30 minutos |
| RF-47 | Registrar pedidos telefónicos desde la bandeja |
| RF-48, RF-49 | Solo se tiene el resumen de `005-carta-web-mesa/fuentes.md`: "RF-47 a RF-49 · Pedidos telefónicos, reconocer al cliente por teléfono, mensajes predefinidos por WhatsApp". **Falta el texto literal** (parte D) |

RF-40 y RF-41 ya están implementados (005). RF-84 a RF-88 (pedido desde la mesa) también, en 005.

### A.3 Requerimientos funcionales de otras tablas que tocan esta sección

| ID | Requerimiento | Origen |
|---|---|---|
| RF-02 | Configurar cada sucursal: emisor, código de establecimiento SUNAT, dirección, horario, número de WhatsApp y hora de corte del día operativo | `006-caja-cobro/fuentes.md` A.5 |
| RF-26 | Agregar a cada ítem modificadores, observaciones libres, tiempo de servicio (1 o 2) y marca de para llevar | `004-salon-cocina/fuentes.md` |
| RF-35 | Anular una orden abierta con clave de supervisor; una mesa abierta sin nada enviado se libera sin clave, con registro en la auditoría | `006-caja-cobro/fuentes.md` A.4 |
| RF-51 | Cobrar con uno o varios medios de pago (efectivo, tarjeta de crédito o débito, Yape, Plin), calculando el vuelto y registrando el número de operación o voucher | `006-caja-cobro/fuentes.md` A.2 |
| RF-55 | Cerrar el turno con Z: conteo físico por medio de pago y motivo obligatorio para cada diferencia; impedir el cierre del último turno si hay mesas o pedidos abiertos | `006-caja-cobro/fuentes.md` A.2 |
| RF-64 | Imprimir el comprobante con su QR y compartir su PDF por WhatsApp | `006-caja-cobro/fuentes.md` A.3 |
| RF-68 | Descontar el stock al enviar a cocina, incluidos los componentes de combos y los modificadores ligados a productos | `007-inventario/fuentes.md` |

### A.4 Historias de usuario · **Delivery y pedidos …**

- **HU-21 Pedido desde la carta web.** Solo se tiene un criterio: "La carta muestra solo los productos disponibles en la sucursal." (de `005-carta-web-mesa/fuentes.md`, que la resume como "delivery, por WhatsApp"). **Falta el enunciado y los demás criterios** (parte D).
- **HU-22 Bandeja de pedidos.** Como cajero, quiero ver los pedidos web con alerta sonora y confirmarlos con un clic, para no volver a escribirlos.
  - Al confirmarlo, el pedido pasa a cocina como una comanda marcada "DELIVERY".
  - Los pedidos sin confirmar vencen a los 30 minutos.
- **HU-23 Pedido por teléfono.** Como cajero, quiero registrar los pedidos que llegan por llamada, para que sigan el mismo circuito.
  - Si el teléfono ya existe, se cargan los datos y las direcciones del cliente.
- **HU-24 Mensajes al cliente.** **Falta todo el texto** (parte D). El orquestador la nombra así; RF-49 habla de "mensajes predefinidos por WhatsApp".

(HU-22 y HU-23 copiadas de `006-caja-cobro/fuentes.md` A.11, lista `mf796fv0n4v.17819`.)

### A.5 Requerimientos no funcionales que aplican (de `002-plataforma-y-acceso/fuentes.md` y `006-caja-cobro/fuentes.md`)

| ID | Categoría | Requerimiento |
| --- | --- | --- |
| RNF-02 | Rendimiento | La comanda se imprime o aparece en el KDS en menos de 5 segundos desde que se pulsa "Enviar" |
| RNF-03 | Rendimiento | Las pantallas de operación responden en menos de 1 segundo |
| RNF-06 | Seguridad | Aislamiento de los datos de cada empresa en la base de datos (RLS) |
| RNF-09 | Auditoría | Registro que no se puede modificar de las acciones protegidas: quién, qué, cuándo y quién autorizó |
| RNF-10 | Resiliencia | Reintento automático de operaciones ante microcortes, sin duplicados |
| RNF-11 | Compatibilidad | La PWA funciona en Chrome para Android y en Safari para iPhone y iPad, en versiones recientes |
| RNF-13 | Usabilidad | Interfaz táctil para tablets y celulares, y carta web liviana para datos móviles |
| RNF-14 | Idioma y moneda | Solo español y soles |
| RNF-15 | Legal | Consentimiento y tratamiento de datos personales según la Ley 29733 |
| RNF-17 | Mantenibilidad | TypeScript en todo el sistema, código compartido para los cálculos y pruebas automáticas de montos e impuestos |
| RNF-18 | Costos | Sin servicios externos de pago en el plan base, salvo el PSE |
| RNF-20 | Trazabilidad | Cada registro de datos de clientes guarda quién lo creó y quién lo modificó por última vez: usuario y equipo, superadministrador o proceso del sistema |

### A.6 Fuera del alcance del MVP (de `006-caja-cobro/fuentes.md` A.12)

Estos puntos quedan para fases siguientes o planes premium, y no tienen requerimientos en este documento.

- Modo offline con un servidor en el local, para clientes grandes.
- Inventario por recetas e insumos, y transferencias entre sucursales.
- **Delivery completo: repartidores, zonas con mapa y seguimiento en vivo.**
- **WhatsApp automático con la API oficial.**
- **Precios distintos por canal** y ventas al crédito.
- Exportación contable y puente de impresión para Windows.
- Dominio propio para la carta web, reservas y cobro automático de suscripciones.

No están previstos: propinas, **integración con Rappi o PedidosYa**, puente de impresión en iPhone ni otras monedas distintas del sol.

---

## B. Documento de diseño

### B.1 Resumen y alcance

- Resumen (de `002`): "Cubre salón, cocina y barra, caja, delivery por WhatsApp, inventario y facturación electrónica."
- Alcance (de `002`): "El MVP cubre la operación completa de un restaurante: mesas, mostrador, para llevar y delivery por WhatsApp, con facturación electrónica e inventario sin recetas."
- Alcance, línea de la sección (de `005`): "**Para llevar y delivery:** carta web por sucursal, pedido enviado por WhatsApp, bandeja de pedidos y pedidos por teléfono."
- Después del MVP (de `002`): "Delivery completo: repartidores, zonas con mapa y seguimiento en vivo." "WhatsApp automático con la API oficial." "Precios distintos por canal y ventas al crédito."
- Fuera de alcance (de `002`): "propinas, integración con Rappi o PedidosYa, puente de impresión en iPhone y otras monedas distintas del sol."
- Decisiones de arquitectura (de `002`): "Tiempo real · WebSockets · Mapa de mesas, KDS y bandeja de pedidos al instante." "Carta web y web comercial · Next.js, una sola aplicación para todos los restaurantes · Vista previa del enlace en WhatsApp, carga rápida con datos móviles y posicionamiento en Google."
- Modelo comercial (de `002`): "**Planes:** cada plan activa módulos; al inicio habrá un solo plan. El sistema queda preparado para planes premium, como el delivery completo." "**Documentos legales:** […] Según la Ley 29733, nuestra empresa trata los datos personales por encargo de cada restaurante."

### B.2 Flujos de operación · **Delivery y …** (de `006-caja-cobro/fuentes.md` B.5, lista `meeb5spez7t.6196`, pasos 1, 3 y 4, y párrafo `meeb5spez7t.6887`)

1. El cliente abre la carta web de la sucursal, elige sus productos y llena sus datos: nombre, teléfono, entrega o recojo, dirección con referencia, forma de pago y con cuánto paga si es en efectivo.
2. **Falta el texto literal** (parte D).
3. El pedido aparece en la bandeja del cajero con una alerta sonora. Coordinan por WhatsApp y el cajero lo confirma con un clic; pasa a cocina como cualquier comanda.
4. Al despachar, el cajero cobra y emite el comprobante. El repartidor sale con el ticket y el vuelto.

Los pedidos por teléfono los registra el cajero directamente en la bandeja.

Además (de `004-salon-cocina/fuentes.md`): "Todos los pedidos (mesa, mostrador, para llevar y delivery) pasan por el mismo circuito: comanda, cocina o barra, caja y SUNAT."

### B.3 Reglas de negocio

**Delivery** (lista `meeb5spez7t.9677`; ítems 1 y 4 de `006-caja-cobro/fuentes.md` B.10; el de los datos del cliente, de `002-plataforma-y-acceso/fuentes.md`, sin su posición en la lista):

- El costo de envío es fijo por sucursal, por distrito o "a coordinar". El pedido mínimo es opcional.
- […] (**falta al menos un ítem**, parte D)
- Los datos del cliente se guardan por teléfono, con su consentimiento según la Ley 29733. Nunca se comparten entre restaurantes.
- El cliente puede pedir factura indicando su RUC.

**Otras reglas que aplican:**

- "La carta web solo acepta pedidos dentro del horario de la sucursal." (de `005-carta-web-mesa/fuentes.md`, sin su apartado exacto)
- "Stock visible: el comandero muestra cuántas unidades quedan, y la carta web oculta lo agotado." (Inventario, de `007-inventario/fuentes.md`)
- Ventas y precios (de `006-caja-cobro/fuentes.md` B.7): "Los precios de la carta incluyen IGV." "Solo se vende en soles." "**Un solo precio en todos los canales. En para llevar y delivery, el envase y el envío se cobran aparte.**" "Los combos tienen precio fijo, y algunas opciones pueden sumar un monto. Cada componente va a su estación y descuenta su propio stock."
- Comprobantes y caja (de `006-caja-cobro/fuentes.md` B.9): "Solo hay ventas al contado." "Con tarjeta, Yape o Plin se registra el número de operación o del voucher, sin conexión con el POS del banco." "El último turno abierto de una sucursal no puede cerrarse si quedan mesas o pedidos abiertos." "Cada sucursal tiene una hora de corte del día operativo […]".
- Rutina diaria, cierre (de `006-caja-cobro/fuentes.md` B.6): "comprobar que no queden mesas ni pedidos abiertos, hacer el arqueo […]".
- Inventario (de `007-inventario/fuentes.md`): "**Combos y modificadores:** un combo descuenta sus componentes. […]" y "**Anulaciones:** si se anula un ítem ya enviado, el supervisor decide si el stock vuelve o es merma."
- Salón y pedidos (de `002-plataforma-y-acceso/fuentes.md`): "Antes de enviar a cocina, un ítem se corrige libremente. Después, anularlo exige clave de supervisor, un motivo y decidir si el stock vuelve o es merma."
- Seguridad (de `006-caja-cobro/fuentes.md` B.11): "Cada registro guarda quién lo creó y quién lo cambió por última vez, y desde qué equipo." "Toda acción con clave queda en la auditoría: quién la pidió, quién la autorizó, el motivo y la hora."

### B.4 Modelo de datos (de `002-plataforma-y-acceso/fuentes.md`)

| Módulo | Entidades |
| --- | --- |
| Pedidos | Orden, Mesas de la orden, Ítem, Comanda, **Datos de entrega, Cliente** |

**Decisiones clave:**

- **Cada orden tiene un tipo** (mesa, mostrador, para llevar o delivery) **y un canal** (salón, web o teléfono). **Los datos de entrega van en su propia tabla, para crecer al delivery completo sin tocar lo demás.**
- **El pedido web es una orden más, en estado pendiente.**
- **Las ventas guardan cómo eran al venderse:** el ítem guarda su precio y sus modificadores, y el comprobante, los datos del cliente. Un cambio de precio no altera las ventas pasadas.
- **Identificadores UUID** en todas las tablas. **Los montos se guardan con decimales exactos.**

### B.5 Estados (de `006-caja-cobro/fuentes.md` B.15, diagrama `meeb5spez7t.19943`)

- **Orden:** Pendiente (web) → Abierta → En pre-cuenta → Cerrada; excepciones: «Rechazada o vencida» (desde Pendiente) y «Anulada (con clave)» (desde Abierta).

### B.6 Roles y permisos (de `006-caja-cobro/fuentes.md` B.16)

| Acción | Mozo | Cajero | Cocina/Barra | Supervisor | Administrador |
|---|---|---|---|---|---|
| Abrir mesa, comandar, adiciones y pre-cuenta | ✓ | ✓ | — | ✓ | ✓ |
| Anular ítem enviado, aplicar descuento o cortesía | clave | clave | — | ✓ | ✓ |
| **Confirmar pedidos web y registrar pedidos por teléfono** | — | ✓ | — | ✓ | ✓ |
| Cobrar, dividir la cuenta y emitir comprobantes | — | ✓ | — | ✓ | ✓ |
| Editar la carta y los precios | — | ✓ (precio y disponibilidad por sucursal, solo donde es Cajero) | — | — | ✓ |
| Usuarios, sucursales, equipos y configuración | — | — | — | — | ✓ |

En `packages/dominio/src/permisos.ts` la fila en negrita ya existe como `GESTIONAR_PEDIDOS_WEB: [X, P, X, P, P]`, y el módulo de plan `PEDIDOS_WEB` en `packages/dominio/src/modulos.ts`.

---

## C. Lo que dejaron dicho las secciones anteriores (no son documentos compartidos)

- `005-carta-web-mesa/spec.md`, "Notas para otras secciones": "**Sección de delivery (RF-42 a RF-49):** reutilizar `cartaPublica`, `apps/web` y sus URL; el pedido web puede ser un `llamado` de otro tipo o una tabla propia, pero con la misma resolución pública (`empresa_de_carta`), la misma validación (`prepararLineas`), el mismo límite por conexión (`huella_ip`, `decidirLimite`) y el mismo vencimiento calculado al leer (30 minutos según RF-46). El consentimiento (RF-43) aplica a sus datos personales; el modo mesa no pide ninguno. El horario de RF-45 ya tiene `aceptaLlamados` como modelo. Orden `canal = 'WEB'` (ya en el `CHECK` de 004)."
- `006-caja-cobro/spec.md`, "Notas para otras secciones": "**Sección de delivery:** cobrar una orden `DELIVERY` con el mismo `POST /cuentas/:ordenId/cobros` al despachar (B.5); `hayOrdenesAbiertas` debe contar sus estados pendientes para el bloqueo del Z."
- `007-inventario/spec.md`, "Notas para otras secciones": "**Pedidos web y delivery:** al confirmar un pedido se envía con el mismo servicio de 004 y descuenta igual; si responde `STOCK_INSUFICIENTE`, el pedido no se confirma."
- `004-salon-cocina/spec.md`, "Límites": "Pedidos web y por teléfono (sección 5) · Los mismos servicios de órdenes, envío y ruteo; el canal `WEB` y `TELEFONO` en el `CHECK`."

---

## D. Texto pegado por el orquestador (2026-12-01)

El orquestador leyó los dos documentos compartidos directamente (rev 62 de requerimientos, rev 45 de diseño) y confirma que nada de lo que sigue contradice lo que ya estaba escrito en `spec.md`: solo completa el texto literal que faltaba.

1. **HU-21 completa** (requerimientos, lista `mf796fv0n4v.17819`): "**HU-21 Pedido desde la carta web.** Como cliente, quiero armar mi pedido desde el enlace del restaurante y enviarlo por WhatsApp, sin instalar nada." Criterios:
   - La carta muestra solo los productos disponibles en la sucursal.
   - Fuera del horario no se aceptan pedidos.
   - Al enviar, se abre WhatsApp con el resumen y el código del pedido.
   - Mi celular recuerda mis datos para el próximo pedido.
2. **HU-24 completa**: "**HU-24 Mensajes al cliente.** Como cajero, quiero enviar mensajes predefinidos por WhatsApp, para avisar el estado del pedido sin escribirlos." Criterio: "El botón abre WhatsApp con el número del cliente y el texto listo."
3. **RF-48**: "Reconocer al cliente por su teléfono y recordar sus direcciones." **RF-49**: "Ofrecer mensajes predefinidos que abren WhatsApp hacia el cliente con el texto listo."
4. **Diseño, «Flujos de operación» › Delivery y para llevar desde la carta web**, lista `meeb5spez7t.6196` completa (ordinal):
   1. El cliente abre la carta web de la sucursal, elige sus productos y llena sus datos: nombre, teléfono, entrega o recojo, dirección con referencia, forma de pago y con cuánto paga si es en efectivo.
   2. Al tocar "Pedir por WhatsApp", el sistema guarda el pedido como pendiente, con un código. Luego abre WhatsApp hacia el número de la sucursal con el resumen del pedido.
   3. El pedido aparece en la bandeja del cajero con una alerta sonora. Coordinan por WhatsApp y el cajero lo confirma con un clic; pasa a cocina como cualquier comanda.
   4. Al despachar, el cajero cobra y emite el comprobante. El repartidor sale con el ticket y el vuelto.
   5. Los pedidos que nadie confirma vencen a los 30 minutos.
5. **Diseño, «Reglas de negocio» › Delivery**, lista `meeb5spez7t.9677` completa:
   - El costo de envío es fijo por sucursal, por distrito o "a coordinar". El pedido mínimo es opcional.
   - La carta web solo acepta pedidos dentro del horario de la sucursal.
   - Los pedidos pendientes vencen a los 30 minutos.
   - El cliente puede pedir factura indicando su RUC.
   - Los datos del cliente se guardan por teléfono, con su consentimiento según la Ley 29733. Nunca se comparten entre restaurantes.
6. **Barrido de "para llevar", "envase", "pedido mínimo", "costo de envío", "Ley 29733" y "privacidad"** en el resto de ambos documentos: nada adicional de peso. "Un solo precio en todos los canales. En para llevar y delivery, el envase y el envío se cobran aparte" (`.7718`, ya citado en B.3). "Documentos legales: términos y condiciones, contrato de servicio y política de privacidad. Según la Ley 29733, nuestra empresa trata los datos personales por encargo de cada restaurante" (`.18319`, "Modelo comercial") y "Redactar los términos y condiciones, el contrato de servicio y la política de privacidad" (`.19461`, "Pendientes de validar") — ambos ya reflejados en el criterio de consentimiento de `spec.md` ("el texto definitivo va con el abogado"; pregunta 12).

Ningún criterio de `spec.md` cambia con este texto; quita la marca "(texto por confirmar)" donde aparezca.
