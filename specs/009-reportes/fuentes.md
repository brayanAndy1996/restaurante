# Fuentes: Reportes

- **Fecha de extracción:** 2026-12-06
- **Requerimientos e historias de usuario:** https://claude.ai/artifact/SfRCerAMxTQsFNL23bTuQq (revisión 70)
- **Documento de diseño:** https://claude.ai/artifact/1YzRwiYqDapgyVCBsHK2Gd (revisión 52)

> Extracto para el especificador; ante discrepancia, mandan los documentos compartidos.

Notas de extracción (no forman parte de los documentos):

- Esta parte A la entregó el orquestador el 2026-12-06 y es texto literal de los dos documentos.
- Los RNF no se repiten aquí: su texto literal está en `specs/007-inventario/fuentes.md` y `specs/006-caja-cobro/fuentes.md`.
- `[…]` marca texto omitido entre fragmentos de una misma sección.

---

## A. Lo que entregó el orquestador

### Requerimientos funcionales · **Reportes**

| ID | Requerimiento |
| --- | --- |
| RF-79 | Ventas por día, turno, producto, familia, mozo, medio de pago y sucursal, con el consolidado de la empresa |
| RF-80 | Anulaciones, descuentos y cortesías, con quién autorizó cada una |
| RF-81 | Stock, kardex y mermas |
| RF-82 | Estado de los comprobantes y consumo de la cuota del plan |
| RF-83 | Exportar a Excel los comprobantes del mes para el contador |

### Historias de usuario · **Reportes**

- **HU-35 Reportes de ventas.** Como dueño, quiero ver las ventas por día, producto, mozo, medio de pago y sucursal, para tomar decisiones.
  - El administrador ve todas sus sucursales y el consolidado.
- **HU-36 Reporte de control.** Como dueño, quiero ver las anulaciones, descuentos y cortesías con quién los autorizó, para detectar pérdidas.
  - Se puede filtrar por fecha, sucursal y usuario.
- **HU-37 Exportación para el contador.** Como administrador, quiero exportar a Excel los comprobantes del mes, para enviárselos al contador.
  - El archivo incluye tipo, serie, número, fecha, cliente, montos y estado ante SUNAT.

### Otros fragmentos del documento de requerimientos

- Roles, Supervisor: "Autoriza acciones con su clave, ajusta stock y ve los reportes de su sucursal".

### Documento de diseño

- Alcance del MVP: "**Reportes:** ventas, control de anulaciones, descuentos y cortesías, stock, estado de comprobantes y exportación a Excel para el contador."
- Fuera del MVP (lista de lo que queda para después): "Exportación contable y puente de impresión para Windows."
- Operación diaria, **Cierre:** "[…] El resumen diario de boletas lo envía el PSE, y el resumen de ventas queda en el panel de reportes."
- Reglas de caja y comprobantes: "La fecha de emisión del comprobante es la del cobro; el día operativo se guarda aparte para los reportes."
- Inventario, **Anulaciones:** "si se anula un ítem ya enviado, el supervisor decide si el stock vuelve o es merma; con merma, el kardex registra la devolución y la merma, para que cuente en los reportes."
- Inventario, **Valorización:** "al costo promedio, por producto y sucursal. Cada ingreso lo recalcula; las salidas se valorizan a ese promedio sin cambiarlo, y las porciones no tienen costo."
- Suspensión por falta de pago: "Aun suspendido, el cliente puede consultar y exportar sus datos."
- Matriz de permisos, fila **Reportes:** Mozo —; Cajero "Su turno (X)"; Cocina/Barra —; Supervisor "Su sucursal"; Administrador "Todas las sucursales".
