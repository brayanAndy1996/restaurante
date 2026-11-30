# Fuentes: Inventario

- **Fecha de extracción:** 2026-11-29
- **Requerimientos e historias de usuario:** https://claude.ai/artifact/SfRCerAMxTQsFNL23bTuQq
- **Documento de diseño:** https://claude.ai/artifact/1YzRwiYqDapgyVCBsHK2Gd

> Extracto para el especificador; ante discrepancia, mandan los documentos compartidos.

Notas de extracción (no forman parte de los documentos):

- La parte A la entregó el orquestador el 2026-11-29. Las partes B y C repiten texto literal que ya está en `specs/003-carta/fuentes.md`, `specs/004-salon-cocina/fuentes.md` y `specs/006-caja-cobro/fuentes.md` (allí con su revisión), porque toca a esta sección.
- `[…]` marca texto omitido entre fragmentos de una misma sección.

---

## A. Lo que entregó el orquestador

### Requerimientos funcionales · **Inventario**

| ID | Requerimiento |
| --- | --- |
| RF-67 | Llevar el stock por sucursal según el tipo de control de cada producto: por unidades, por porciones del día o sin control. |
| RF-68 | Descontar el stock al enviar a cocina, incluidos los componentes de combos y los modificadores ligados a productos. |
| RF-69 | Bloquear la venta en cero para los productos por porciones; para los productos por unidades, avisar y permitir, o bloquear si la sucursal lo configura. |
| RF-70 | Marcar como agotado, automáticamente, un producto por porciones que llega a cero. |
| RF-71 | Registrar ingresos de mercadería con proveedor, documento y costo, y recalcular el costo promedio. |
| RF-72 | Registrar ajustes por conteo y mermas, con motivo. |
| RF-73 | Al cierre del día, pasar las porciones sobrantes a merma o al día siguiente, según cada producto. |
| RF-74 | Mostrar el kardex de cada producto y alertar cuando su stock baja del mínimo. |

RF-81 "Stock, kardex y mermas" es de **Reportes** (otra sección): consume los datos de esta.

### Historias de usuario · **Inventario**

- **HU-32 Ingreso de mercadería.** Como cajero, quiero registrar las gaseosas que trae el proveedor, para mantener el stock al día.
  - Se registran el proveedor, el documento, las cantidades y el costo.
  - El costo promedio se recalcula.
- **HU-33 Ajuste y merma.** Como supervisor, quiero ajustar el stock tras un conteo o registrar mermas, para que el sistema refleje la realidad.
  - Cada ajuste exige un motivo y queda en el kardex.
- **HU-34 Kardex y alertas.** Como administrador, quiero ver el kardex y recibir alertas de stock mínimo, para comprar a tiempo.
  - Cada movimiento muestra fecha, tipo, cantidad, costo y saldo.

### Diseño · Inventario

- Resumen: "Inventario: stock por unidades y por porciones del día, ingresos de mercadería, ajustes, mermas y kardex al costo promedio."
- "Kardex: entra por compras, sale por ventas y se corrige con ajustes y mermas."
- "Operaciones del MVP: ingreso de mercadería con proveedor y costo, ajustes por conteo, mermas, carga de porciones y kardex por producto. Las recetas y las transferencias entre sucursales quedan para después."
- Modelo de datos, fila Inventario: "Stock por sucursal, Movimiento de kardex, Ingreso de mercadería, Proveedor, Carga de porciones".

---

## B. Documento de requerimientos (texto ya extraído en secciones anteriores)

### Salón y pedidos / Cocina (de `004-salon-cocina/fuentes.md`)

| ID | Requerimiento |
| --- | --- |
| RF-25 | Tomar pedidos buscando por familia y mostrando el stock disponible de cada producto |
| RF-29 | Editar o borrar sin clave los ítems no enviados; anular los enviados, en todo o en parte de su cantidad (por defecto, toda), con clave, motivo y destino del stock, con un ticket de anulación en la estación |
| RF-38 | Cargar las porciones del día de cada plato |
| RF-39 | Reportar quiebres de stock marcando productos como agotados |

- **HU-11** (tomar pedido): "Cada producto con control de stock muestra su cantidad disponible." (004 la dejó para esta sección, decisión 2.)
- **HU-20 Porciones del día.** Como cocinero, quiero cargar cuántas porciones preparé, para que el sistema avise y bloquee la venta al agotarse.
  - Cada venta descuenta una porción; en cero, el plato se marca agotado.

### Auditoría (de `002-plataforma-y-acceso/fuentes.md`)

| ID | Requerimiento |
| --- | --- |
| RF-13 | Registrar en la auditoría las anulaciones, descuentos, cortesías, notas de crédito, ajustes de stock y cambios de configuración |

### Carta (de `003-carta/fuentes.md`)

- **HU-05:** "Cada producto indica su estación de producción y su tipo de control de stock."
- **HU-07:** "Un modificador puede tener precio extra y estar ligado a un producto para descontar su stock."
- **HU-08:** "Cada componente va a su estación y descuenta su stock."

### Fuera del alcance del MVP

- Inventario por recetas e insumos, y transferencias entre sucursales.

### Requerimientos no funcionales que aplican

RNF-03 (pantallas de operación en menos de 1 segundo), RNF-06 (RLS), RNF-09 (auditoría inmodificable), RNF-10 (reintentos sin duplicados), RNF-13 (interfaz táctil), RNF-14 (español y soles), RNF-17 (TypeScript y código compartido para los cálculos), RNF-20 (trazabilidad de quién creó y modificó cada registro).

---

## C. Documento de diseño (texto ya extraído en secciones anteriores)

### "Inventario" (de `003-carta/fuentes.md`)

| Tipo de control | Ejemplos | Cómo funciona |
| --- | --- | --- |
| Por unidades | Gaseosas, cervezas, licores, agua, postres comprados | Kardex: entra por compras, sale por ventas y se corrige con ajustes y mermas |
| Por porciones del día | Ají de gallina, menú del día, pollo a la brasa | Cocina carga las porciones preparadas; cada venta descuenta una, y en cero el plato se marca agotado solo |
| Sin control | Platos que el restaurante no quiere contar | Se marca agotado a mano (86) |
| Por receta (después del MVP) | Platos con control de cada insumo | Cada venta descuenta los insumos de su receta |

**Reglas:**

- **Sin stock:** en los productos por porciones, la venta se bloquea al llegar a cero. En los productos por unidades, el sistema avisa pero deja vender; cada sucursal puede configurarlo para bloquear.
- **Anulaciones:** si se anula un ítem ya enviado, el supervisor decide si el stock vuelve o es merma.
- **Combos y modificadores:** un combo descuenta sus componentes. Un modificador ligado a un producto descuenta ese producto; por ejemplo, elegir Inca Kola en el combo descuenta una Inca Kola.
- **Cierre del día:** las porciones que sobran se registran como merma o pasan al día siguiente, según lo configurado en cada producto.
- **Stock visible:** el comandero muestra cuántas unidades quedan, y la carta web oculta lo agotado.
- **Alertas:** el panel avisa cuando un producto baja de su stock mínimo.
- **Valorización:** al costo promedio.

### Ventas y precios (fragmento)

- Los combos tienen precio fijo, y algunas opciones pueden sumar un monto. Cada componente va a su estación y descuenta su propio stock.
- El menú del día es un combo cuyas opciones cambian cada día y se controlan por porciones del día.
- Las cortesías requieren clave de supervisor; descuentan stock y no se cobran.

### Operación diaria (fragmento, de `006-caja-cobro/fuentes.md`)

- **Apertura:** revisar que el puente y las impresoras estén conectados, abrir la caja con el fondo inicial, cargar las porciones del día y marcar los productos agotados.
- **Cierre:** comprobar que no queden mesas ni pedidos abiertos, hacer el arqueo con conteo físico por medio de pago, cerrar con Z y revisar los comprobantes pendientes o rechazados. […]
- Cada sucursal tiene una hora de corte del día operativo, por ejemplo las 5 a. m. Las ventas de madrugada cuentan para el día anterior.

### Roles y permisos (filas que tocan a esta sección)

| Acción | Mozo | Cajero | Cocina/Barra | Supervisor | Administrador |
|---|---|---|---|---|---|
| Abrir mesa, comandar, adiciones y pre-cuenta | ✓ | ✓ | — | ✓ | ✓ |
| Marcar agotados (86), cargar porciones del día y elegir las opciones del menú del día | — | — | ✓ | ✓ | ✓ |
| Registrar ingresos de mercadería | — | ✓ | — | ✓ | ✓ |
| Ajustes de stock y mermas | — | — | — | ✓ | ✓ |
| Usuarios, sucursales, equipos y configuración | — | — | — | — | ✓ |
| Reportes | — | Su turno (X) | — | Su sucursal | Todas las sucursales |

Descripción del rol Supervisor (de `002-plataforma-y-acceso/fuentes.md`): "Autoriza acciones con su clave, ajusta stock y ve los reportes de su sucursal". Cocina/Barra: "Recibe las comandas en impresora o KDS, marca platos listos, agotados y porciones del día".

En `packages/dominio/src/permisos.ts` ya existen las acciones `GESTIONAR_DISPONIBILIDAD` (agotados y porciones), `REGISTRAR_INGRESO_MERCADERIA` y `AJUSTAR_STOCK` con esas celdas, y el módulo de plan `INVENTARIO` en `packages/dominio/src/modulos.ts`.
