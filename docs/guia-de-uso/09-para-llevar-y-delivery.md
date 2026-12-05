# 9. Para llevar y delivery

> **Estado:** la entrega 8a (API, bandeja y pedidos por teléfono) está en `main`. Pedir desde la carta
> web (entrega 8b) todavía no existe: hasta entonces, el único pedido que llega por la web es el que tú
> mismo registras por teléfono, o uno que simules contra la API pública (ver 9.6).

Necesitas la carta del capítulo 2, el mapa de mesas y la cocina del capítulo 3, la caja del capítulo 6 y
la carta web del capítulo 7 (publicada, con WhatsApp y horario cargados).

## Para qué sirve

Hasta ahora, un cliente solo podía pedir desde su mesa. Con esta sección, el restaurante también recibe
pedidos que **no van a una mesa**: para **recoger** en el local o para **delivery**, que el propio
restaurante entrega con su gente. El pedido puede llegar por la carta web (por ahora, simulado con la
API) o lo registra el Cajero cuando el cliente llama por teléfono.

Un pedido web nace **pendiente**: no llega a cocina hasta que el Cajero lo revisa y lo confirma con un
clic. Un pedido por teléfono, en cambio, nace ya confirmado, porque el Cajero lo está escribiendo
mientras habla con el cliente. Desde que se confirma, sigue el mismo camino de siempre: comanda a
cocina, descuento de stock, cobro y comprobante.

## 9.1 Configurar el delivery de la sucursal

Como `fogon.admin`, ve a **Ajustes › Delivery**.

**Arriba, lo que falta para recibir pedidos por la web** (si falta algo, aparece en palabras, con un
enlace a dónde arreglarlo): el WhatsApp y el horario de la sucursal, la carta publicada, el módulo
`PEDIDOS_WEB` en el plan, al menos una modalidad activa y, si corresponde, el producto de envío. Sin
nada de esto resuelto, el pedido por teléfono sigue funcionando igual: solo el pedido web lo necesita.

**Modalidades**

- Enciende **"Recibir pedidos por la web"**.
- Marca **"Para recoger"**, **"Delivery"**, o ambas.

**Costo de envío** (solo si "Delivery" está marcado)

- **Fijo:** un monto único para cualquier dirección, por ejemplo `5.00`.
- **Por distrito:** una tarifa por cada distrito que entregues, por ejemplo Miraflores `5.00`, San
  Isidro `7.00` y Surquillo `6.00`. Un distrito que no está en la lista no se puede pedir ("No llegamos
  a esa zona").
- **A coordinar:** el Cajero pone el costo al confirmar, después de hablar con el cliente (por ejemplo,
  si el costo depende de qué tan lejos vive).

**Producto de envío:** el producto de la carta con el que el costo de envío entra a la cuenta y al
comprobante como una línea más. Elige uno existente (simple, sin estación, sin control de stock) o toca
**"Crear producto «Delivery»"**, que te lleva al formulario de producto ya abierto (complétalo como en
el capítulo 2: nombre "Delivery", tipo Simple, sin estación, sin control de stock). Es obligatorio si el
costo de envío puede ser mayor que cero.

**Pedido mínimo:** el subtotal mínimo que le pides a un delivery, por ejemplo `30.00`. Déjalo vacío si no
quieres mínimo. No aplica a "Para recoger".

**Formas de pago:** las que aceptas para estos pedidos (efectivo, Yape, Plin, tarjeta).

**Tiempo estimado:** los minutos que le dices al cliente que esperará su pedido, por ejemplo `40`. Se
puede cambiar pedido por pedido al confirmar.

Toca **"Guardar"**.

### Mensajes al cliente

Más abajo, en **"Mensajes al cliente"**, hay cuatro plantillas por defecto: confirmado, rechazado, listo
para recoger y en camino. Cada una tiene marcadores como `{nombre}`, `{numero}` o `{total}`, que se
muestran como fichas y se reemplazan por los datos del pedido real. Puedes escribir tu propio texto y
ver la vista previa con datos de ejemplo; **"Volver al texto original"** restaura el de fábrica. Estos
mensajes no se envían solos: abren WhatsApp con el texto listo, y la persona decide enviarlo.

## 9.2 Cómo llega un pedido web: el aviso y la bandeja

Cuando un pedido web nuevo llega a la sucursal, cualquier pantalla de quien tiene acceso a pedidos
(Cajero, Supervisor o Administrador) muestra un aviso: **"Pedido web 1 · Delivery · S/ 59.80"**, con un
sonido que se repite cada 30 segundos mientras queden pedidos por confirmar (toca la pantalla una vez
para activarlo, como en el capítulo 7) y un botón **"Ver"**. El aviso solo llega mientras la app está
abierta: no hay notificaciones push.

En **Caja**, el segmento **"Pedidos"** muestra el número de pendientes y lleva a la **bandeja**, con tres
partes:

- **Por confirmar:** los pedidos web que nadie ha revisado todavía, del más antiguo al más nuevo, con
  cuánto falta para que venzan ("vence en 12 min").
- **En curso:** los pedidos ya confirmados (de la web o por teléfono) que siguen abiertos, con su saldo.
- **Recientes:** los rechazados, vencidos, cobrados o anulados de la última hora.

## 9.3 Confirmar o rechazar un pedido web

Toca un pedido de **"Por confirmar"**. Verás los datos del cliente (si ya pidió antes, "Cliente conocido
· 3 pedidos"), cada línea con su cantidad (puedes subirla, bajarla o quitarla con los botones − y +), el
precio con el que se cobrará ahora (si cambió desde que el cliente pidió, se avisa: "El cliente vio
S/ 22.90"), y si algo ya no está disponible, aparece marcado con el motivo y no se puede confirmar hasta
quitarlo. Más abajo, el subtotal, el costo de envío (si quedó "a coordinar", aquí lo escribes), el
tiempo estimado (por defecto el de la configuración, pero lo puedes cambiar para este pedido) y el
total.

- **"Confirmar y enviar a cocina"**: el pedido pasa a cocina en el mismo paso. Sale la comanda por
  estación marcada "DELIVERY 1" o "PARA LLEVAR 1" (con "Cliente: Rosa Quispe" en vez del mozo), se
  descuenta el stock como cualquier comanda, y si hay impresora de caja, sale el ticket del pedido (no
  es un comprobante: lleva los datos de entrega, las líneas y los montos, para acompañar la bolsa).
- **"Escribir por WhatsApp"**: abre el chat con el cliente, sin texto, para coordinar algo antes de
  decidir (por ejemplo, confirmar la dirección o el costo de envío "a coordinar").
- **"Rechazar"**: pide un motivo, con atajos ("No llegamos a esa zona", "Se agotó", "No respondió por
  WhatsApp", "Pedido falso") o uno propio. El pedido queda rechazado, sin tocar cocina ni stock.

Después de confirmar o rechazar, la pantalla ofrece **"Enviar mensaje por WhatsApp"** con el texto ya
armado (confirmación o rechazo, según corresponda).

Un pedido que nadie confirma ni rechaza en **30 minutos** vence solo: pasa a "Recientes" como vencido y
ya no se puede confirmar. Si el cliente todavía lo quiere, se registra de nuevo por teléfono.

## 9.4 Registrar un pedido por teléfono

En **Caja › Pedidos**, toca **"Nuevo pedido por teléfono"**.

1. Escribe el **teléfono** primero. Al completar los dígitos, el sistema busca si ese número ya es
   cliente: si lo es, llena el nombre solo y muestra sus direcciones guardadas para elegir una.
2. Elige **"Para recoger"** o **"Delivery"**. Con delivery, completa dirección, referencia y distrito
   (si el costo es por distrito, aparece como una lista).
3. Arma el pedido con el mismo comandero que usa el mozo en el salón (capítulo 3): carta, modificadores
   y cantidades.
4. Forma de pago y, en efectivo, "¿Con cuánto paga?".
5. RUC si lleva factura, y una nota si hace falta.
6. Marca **"El cliente aceptó que guardemos sus datos"** (lee la frase si el cliente lo pide) o déjala
   sin marcar si no acepta: el pedido se registra igual, solo que no se guarda su ficha.
7. Toca **"Registrar y enviar a cocina"**.

El pedido queda confirmado de inmediato (nace así, porque ya hablaste con el cliente): va a cocina, se
descuenta el stock, y si hay WhatsApp, puedes enviarle la confirmación. Si el teléfono es fijo, no hay
WhatsApp y no se ofrece ese mensaje.

## 9.5 Cocina y el pedido en curso

En el **KDS** (capítulo 3), un pedido para llevar o delivery se ve igual que una comanda de mesa, pero
en lugar del número de mesa dice **"Delivery 1"** o **"Para llevar 1"**, y en lugar del mozo, el nombre
del cliente ("Cliente: Rosa Quispe"). Las líneas llevan la marca "PARA LLEVAR".

Mientras el pedido está **en curso** (ya confirmado, todavía sin cobrar), su detalle en la bandeja
ofrece:

- **"Agregar"**: abre el comandero sobre ese pedido para sumar algo más (una adición, como en el
  capítulo 3); sale como "DELIVERY 1" también.
- **"Cobrar"**: lleva a la pantalla de cobro del capítulo 6, con el tipo de comprobante sugerido
  (factura si hay RUC) y, en efectivo, el "paga con" que ya escribiste como "Recibido".
- **"Imprimir ticket"**: vuelve a sacar el ticket del pedido con los datos de ese momento.
- **"Agregar costo de envío"**, si el pedido quedó sin uno (por ejemplo, "a coordinar" y se olvidó).
- Los mensajes **"Listo para recoger"** o **"En camino"**, para avisar al cliente por WhatsApp.

Al cobrar, el costo de envío ya está en la cuenta como una línea más (el producto de envío que
configuraste), así que sale también en el comprobante. El resto del cobro es igual que cualquier mesa o
venta de mostrador: varios medios de pago, vuelto, boleta o factura.

**Lo que no se puede hacer con estos pedidos:** moverlos, unirlos con otra cuenta o pedir su pre-cuenta
(eso es solo de las mesas). Si lo intentas, la app avisa que esta orden no es de una mesa.

## 9.6 Simular un pedido web con `curl`

Hasta que exista la carta web del cliente (entrega 8b), puedes crear un pedido pendiente igual que lo
haría un navegador, contra la API pública. Necesitas la carta publicada del capítulo 7 y el delivery
configurado (9.1).

```bash
API=http://localhost:3000
EMPRESA=el-fogon
SUCURSAL=miraflores

# Condiciones: si la sucursal recibe pedidos ahora, modalidades, costo de envío, formas de pago…
curl -s "$API/publico/cartas/$EMPRESA/$SUCURSAL/condiciones-pedido" | jq
```

Toma el `id` de un producto de la carta pública (igual que en el capítulo 7) y crea el pedido:

```bash
PRODUCTO=<id de un producto>
ID=$(node -e 'console.log(require("node:crypto").randomUUID())')
curl -s -w '\n%{http_code}\n' -X POST "$API/publico/cartas/$EMPRESA/$SUCURSAL/pedidos" \
  -H 'content-type: application/json' \
  -d "{\"id\":\"$ID\",\"tipo\":\"RECOJO\",\"lineas\":[{\"productoId\":\"$PRODUCTO\",\"modificadorIds\":[],\"cantidad\":1}],\"cliente\":{\"nombre\":\"Rosa Quispe\",\"telefono\":\"987111222\"},\"pago\":{\"forma\":\"EFECTIVO\"},\"consentimiento\":true}"
```

La respuesta trae `whatsapp.url`: el enlace que el cliente abriría para avisar al local. El pedido
aparece de inmediato en la bandeja del Cajero, con su aviso y su sonido. Para delivery, cambia
`"tipo":"RECOJO"` por `"tipo":"ENVIO"` y agrega `"entrega": { "direccion": "Av. Larco 345", "referencia": "Frente al parque", "distrito": "Miraflores" }`.

Ver el estado del mismo pedido (lo que vería el cliente):

```bash
curl -s "$API/publico/cartas/$EMPRESA/$SUCURSAL/pedidos/$ID" | jq
```

## 9.7 Reglas que protegen al local

| Regla | Para qué |
| --- | --- |
| Nada llega a cocina hasta que el Cajero confirma el pedido web | Ningún pedido falso o equivocado se cocina |
| Un solo pedido pendiente por celular | Un mismo cliente no satura la bandeja |
| Hasta 5 pedidos por conexión cada 30 minutos, y un tope de 30 pendientes por sucursal | Frena ráfagas y pedidos falsos |
| El pedido vence a los 30 minutos sin confirmar | El cliente puede volver a pedir o llamar |
| Fuera del horario del local, o sin WhatsApp u horario cargados, no se aceptan pedidos web | No llegan pedidos con el local cerrado o sin cómo contactarlo |
| El pedido mínimo se exige solo en delivery | "Para recoger" nunca tiene mínimo |
| **"Cerrar caja" se bloquea con un pedido pendiente vigente** | El cajero no cierra el turno con algo por decidir |

Sobre el último punto: igual que con las mesas y las pre-cuentas abiertas (capítulo 6), si el último
turno de la sucursal tiene un pedido web pendiente (todavía sin confirmar ni rechazar, y sin vencer), el
cierre Z se bloquea hasta que se resuelva. Un pedido ya vencido, rechazado, o confirmado y cobrado no
bloquea nada.
