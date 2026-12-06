# 9. Para llevar y delivery

> **Estado:** las entregas 8a (API, bandeja y pedidos por teléfono) y 8b (pedir desde la carta web) están
> terminadas. Este capítulo cubre el lado del Cajero y, en la sección 9.2, lo que hace el cliente desde su
> celular. Sin la carta, el pedido web también se puede simular con `curl` (sección 9.7).

Necesitas la carta del capítulo 2, el mapa de mesas y la cocina del capítulo 3, la caja del capítulo 6 y
la carta web del capítulo 7 (publicada, con WhatsApp y horario cargados).

## Para qué sirve

Hasta ahora, un cliente solo podía pedir desde su mesa. Con esta sección, el restaurante también recibe
pedidos que **no van a una mesa**: para **recoger** en el local o para **delivery**, que el propio
restaurante entrega con su gente. El pedido puede llegar por la carta web, donde el cliente lo arma y lo envía solo (sección 9.2), o lo
registra el Cajero cuando el cliente llama por teléfono (sección 9.5).

Un pedido web nace **pendiente**: no llega a cocina hasta que el Cajero lo revisa y lo confirma con un
clic. Un pedido por teléfono, en cambio, nace ya confirmado, porque el Cajero lo está escribiendo
mientras habla con el cliente. Desde que se confirma, sigue el mismo camino de siempre: comanda a
cocina, descuento de stock, cobro y comprobante.

## 9.1 Configurar el delivery de la sucursal

Como `fogon.admin`, ve a **Ajustes › Delivery**.

**Arriba, lo que falta para recibir pedidos por la web** (si falta algo, aparece en palabras, con un
enlace a dónde arreglarlo): el WhatsApp y el horario de la sucursal (en «Contacto y horario», al final
de esta página), la carta publicada, el módulo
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

## 9.2 Pedir desde la carta web (el cliente)

Desde la entrega 8b, el cliente pide solo, desde su celular, sin hablar con nadie. Abre la carta de la
sucursal (la misma dirección del capítulo 7; en local, por ejemplo `http://localhost:3001/el-fogon/miraflores`),
arma su pedido, llena sus datos, acepta el uso de sus datos y lo envía. No necesita cuenta ni instalar nada.
El pedido aparece en la bandeja del Cajero (sección 9.3) en cuanto se envía, como pendiente, y el cliente sigue
su estado en una página propia.

Para hacer de cliente en tu computadora, abre la carta en una **ventana privada** y ponla en vista de celular
(`F12` y `Ctrl + Shift + M`), igual que en el capítulo 7 (7.3).

### Cómo se ve la carta

Si la sucursal **recibe pedidos por la web**, cada plato tiene el botón **"Agregar"**. Al agregar el primero
aparece abajo una barra fija:

> **Tu pedido · 3 · S/ 54.80**

El número es la cantidad de platos distintos, no la suma de unidades. Cada plato que ya está en el pedido
muestra "2 en tu pedido" en su fila.

Si no la recibe, la carta sigue siendo de solo lectura y arriba aparece un aviso:

- **"Cerrado ahora · abre a las 12:00"**: el local está fuera de su horario (la hora es la de Lima).
- **"Este local no está recibiendo pedidos por la web"**: falta algo de la configuración de la sección 9.1
  (el WhatsApp, el horario o alguna modalidad), o el Administrador apagó "Recibir pedidos por la web".

### Armar el carrito

1. Toca un plato. Se abre la misma hoja que en el modo mesa (capítulo 7): las opciones obligatorias, la
   cantidad (de 1 a 20) y las indicaciones (hasta 140 caracteres). El botón dice **"Agregar al pedido"**, o
   **"Guardar cambios"** si estás editando una línea.
2. Si agregas otra vez el mismo plato, con las mismas opciones e indicaciones, la cantidad se suma a la línea
   que ya existe.
3. Toca la barra **"Tu pedido"** para ver la hoja. Cada línea muestra sus opciones, su precio, **"Editar"** y
   **"Quitar"**. Abajo está el subtotal.
4. El pedido admite hasta **30 platos distintos**. Al llegar al tope, la hoja de un plato nuevo dice: "Tu
   pedido ya tiene 30 platos distintos. Quita uno para agregar otro."
5. Si algo se agotó mientras el cliente arma el pedido, su línea aparece marcada en rojo: "Se agotó", o "Ya no
   se vende" si el plato ya no está en la carta. Una línea agotada solo se puede quitar. Si lo agotado es una
   opción del plato (por ejemplo, "Huevo frito ya no está disponible"), la línea sí se puede editar. Mientras
   haya algo marcado, **"Continuar"** no avanza y la hoja dice qué hacer.

El carrito se guarda en el navegador de ese celular, por sucursal: sobrevive a una recarga y a cerrar la
pestaña. Se borra **24 horas después de su último cambio** (abrir la carta no cuenta como cambio) o al enviar
el pedido.

### El pedido mínimo

El mínimo se exige solo en **delivery** (para recoger nunca hay mínimo) y se calcula sobre el subtotal de los
platos, sin el envío.

- Si la sucursal ofrece **solo delivery**, la hoja del pedido ya lo aplica: dice "Te faltan S/ 12.00 para el
  delivery" y **"Continuar"** no avanza hasta llegar al mínimo.
- Si ofrece **recoger y delivery**, la hoja no bloquea por el mínimo, porque el cliente todavía no eligió. Eso
  se decide en la página de datos: si elige delivery y falta, la página dice "El pedido mínimo para delivery es
  S/ 30.00. Te faltan S/ 12.00" y no envía hasta llegar al mínimo o hasta que elija "Para recoger".
- La API vuelve a exigir el mínimo al recibir el pedido.

Para probarlo, arma un pedido por debajo del mínimo de delivery, mira el aviso y después agrega platos hasta
llegar.

### Tus datos: la página del pedido

**"Continuar"** lleva a `/el-fogon/miraflores/pedido`. Si el carrito está vacío, la página dice "Tu pedido está
vacío" y ofrece "Ver la carta". El título cambia según la modalidad: "Tus datos para el delivery" o "Tus datos
para recoger".

Primero aparece **"¿Cómo quieres tu pedido?"**, con "Para recoger" y "Delivery" (solo las que tiene la
sucursal). Si solo hay una, ya viene elegida y no se pregunta.

Cada campo se revisa con las mismas reglas que usa el servidor:

| Campo                                       | Qué se escribe                                                         | Regla                                                            | Mensaje si falla                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Tu nombre                                   | El nombre de quien recibe                                              | Obligatorio, hasta 80 caracteres                                 | "Escribe tu nombre"                                                                                  |
| Tu celular                                  | Celular de 9 dígitos que empieza con 9 (se muestra como "987 111 222") | Un celular peruano; si se escribe "+51" o "51" delante, se quita | "Escribe un celular de 9 dígitos"                                                                    |
| Dirección (delivery)                        | Calle y número                                                         | Obligatoria, hasta 200 caracteres                                | "Escribe tu dirección"                                                                               |
| Referencia (delivery)                       | Un punto para encontrarlo                                              | Obligatoria, hasta 200 caracteres                                | "Escribe una referencia para encontrarte"                                                            |
| Distrito (delivery, con costo por distrito) | Se elige de la lista de la sucursal                                    | Obligatorio                                                      | "Elige tu distrito"                                                                                  |
| Forma de pago                               | Efectivo, Yape, Plin o Tarjeta (las de la sucursal)                    | Obligatoria                                                      | "Elige cómo vas a pagar"                                                                             |
| ¿Con cuánto pagas? (solo efectivo)          | Un monto en soles, por ejemplo `100` o `100,50`                        | Opcional; si se escribe, tiene que alcanzar para el total        | "Escribe un monto en soles, por ejemplo 100", o "Lo que escribiste no alcanza para pagar el pedido." |
| ¿Necesitas factura?                         | RUC de 11 dígitos, al marcar la casilla                                | Un RUC válido: se revisa su dígito verificador                   | "Escribe un RUC válido de 11 dígitos"                                                                |
| Nota para el pedido                         | Lo que quiera decir                                                    | Opcional, hasta 140 caracteres                                   | Sin mensaje: el contador muestra el largo                                                            |
| Casilla de consentimiento                   | Marcarla                                                               | Obligatoria                                                      | "Acepta el uso de tus datos para enviar tu pedido"                                                   |

**Resumen.** Debajo de los campos, "Tu pedido" repite las líneas con su precio y un enlace **"Cambiar mi
pedido"** que vuelve a la carta. Luego vienen el **Subtotal**, el **Envío** (solo en delivery: el monto; "a
coordinar" si el Cajero lo fijará al confirmar; "elige tu distrito" si el costo depende del distrito y todavía
no se eligió), el **Total** y el **Vuelto**, que aparece solo si escribió con cuánto paga y el envío no está por
coordinar.

**Consentimiento.** La casilla viene sin marcar y dice: "Acepto que El Fogón use mis datos para atender este
pedido y recordarlos en mis próximos pedidos, según su política de privacidad." (El nombre es el de la carta.)
Las palabras "política de privacidad" son un enlace a la política del local, que se configura con
`POLITICA_PRIVACIDAD_URL` en `apps/web`. En desarrollo, ese enlace va a `/privacidad`, una página de ejemplo que
no es la política de ningún restaurante.

**Recordar mis datos.** La casilla "Recordar mis datos en este celular" guarda en el navegador el nombre, el
celular y la dirección, para la próxima vez. No guarda el consentimiento: la casilla de consentimiento se vuelve
a marcar en cada pedido. Si ya hay datos guardados, la página los llena y marca esta casilla sola. Desmarcarla
borra lo guardado en el momento, y enviar un pedido sin marcarla también lo borra.

**Enviar pedido.** Mientras algo falta, el botón se ve apagado y, justo arriba, se dice qué falta, en palabras:
"Revisa tu nombre, tu celular y cómo pagas.", "Vuelve a la carta y quita lo que ya no está disponible.", "Agrega
más platos para llegar al pedido mínimo del delivery." o "Acepta el uso de tus datos para enviar tu pedido." Al
tocarlo con algo pendiente, el foco va al primer campo con error.

### Enviar el pedido: reintentos y mensajes

Al tocar **"Enviar pedido"**, la página crea un identificador (`id`) del pedido y lo envía junto con los datos.
El botón dice "Enviando…" mientras tanto. El `id` no cambia en los reintentos, así que el local no recibe dos
veces el mismo pedido, aunque la red se corte justo después de que el servidor lo guardó.

- **Sin conexión:** la página dice "Sin conexión. Lo enviaremos cuando vuelva." y reintenta sola, con esperas de
  1, 2 y 5 segundos y después de 10 en 10 segundos, hasta que haya respuesta. Si cierras la página, el envío
  queda guardado en el celular durante 24 horas con su `id`: al volver y tocar otra vez "Enviar pedido" con los
  mismos datos, sale con el mismo `id`.
- **Error del servidor** (un 5xx, o un 409 "conflicto", que aparece cuando dos envíos del mismo pedido llegan a
  la vez): reintenta hasta tres veces, con esperas de 1, 2 y 5 segundos. Si sigue igual, dice "Inténtalo otra
  vez en un momento. Si sigue igual, escríbele por WhatsApp al local." Tocar "Enviar pedido" de nuevo reutiliza
  el mismo `id`.
- **Respuesta final** (el servidor rechazó el pedido): no se reintenta, el `id` se descarta, y el motivo se dice
  en palabras junto al campo que lo causó o arriba del formulario:

| Código de la API          | Lo que ve el cliente                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `FUERA_DE_HORARIO`        | "El local acaba de cerrar. Vuelve a pedir en su horario."                                                           |
| `PEDIDOS_NO_DISPONIBLES`  | "El local dejó de recibir pedidos por la web. Escríbele por WhatsApp."                                              |
| `PEDIDO_PENDIENTE`        | "Ya tienes un pedido esperando confirmación con este celular…", con "Ver mi pedido" si se hizo desde este navegador |
| `DEMASIADOS_PEDIDOS`      | "Enviaste varios pedidos seguidos. Espera … y vuelve a intentarlo.", con el tiempo en minutos o segundos            |
| `DISTRITO_SIN_COBERTURA`  | "No llegamos a ese distrito. Elige otro o escríbele por WhatsApp."                                                  |
| `MODALIDAD_NO_DISPONIBLE` | "Ese local ya no ofrece esa opción. Elige «Para recoger» o «Delivery»."                                             |
| `PEDIDO_MINIMO`           | El mínimo y lo que falta, junto al resumen                                                                          |
| `MONTO_FUERA_DE_RANGO`    | "Tu pedido es demasiado grande. Quita algo e inténtalo otra vez.", con "Volver a la carta"                          |
| 422 con platos rechazados | "Hay platos que ya no se pueden pedir…", y cada plato con su motivo ("Se agotó"…)                                   |
| 404                       | "Esta carta ya no está disponible."                                                                                 |
| Cualquier otro            | "No pudimos enviar tu pedido. Escríbele por WhatsApp al local."                                                     |

### La confirmación: "Recibimos tu pedido"

Cuando el servidor acepta el pedido (201), el carrito se vacía y la página pasa a
`/el-fogon/miraflores/pedido/<id>`, con el título **"Recibimos tu pedido N"**. N es el número del día en esa
sucursal (vuelve a 1 cada día). Debajo aparece:

- El estado **"Esperando confirmación del local · vence en 25 min"**. El pedido vence a los 30 minutos si nadie
  lo confirma.
- **"Para confirmarlo, envíanos el resumen por WhatsApp"** y el botón **"Enviar por WhatsApp"**. Abre WhatsApp
  con el resumen ya escrito: la cabecera ("Hola, quiero hacer este pedido en El Fogón · Miraflores."), el número
  y la modalidad, los platos, el subtotal, el envío, el total, la forma de pago, el RUC si lo pidió, el nombre,
  el celular, la dirección, la referencia y la nota. Si hay muchos platos, los últimos se resumen en una línea
  ("… y 2 productos más"). WhatsApp se abre con un toque del cliente: el navegador no deja abrirlo solo.
- **"Escribir al local"**, que abre WhatsApp con el mensaje "Hola, consulto por mi pedido N".

El local ve el pedido en su bandeja desde que se envió, lo mande el cliente el WhatsApp o no: el sistema no sabe
si el cliente lo envió. Si abre esta página desde otra pestaña o desde otro celular, "Enviar por WhatsApp" abre
el mensaje "Hola, consulto por mi pedido N", porque el resumen completo solo queda guardado en la pestaña donde
se envió.

### La página del pedido: su estado

La página consulta el estado al abrirse, cada 15 segundos mientras el pedido espera y al volver a la pestaña.
Lo dice con palabras:

| Estado     | Lo que dice la página                                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| Pendiente  | "Esperando confirmación del local · vence en 25 min" (sin "vence" cuando el plazo ya se cumplió)                      |
| Confirmado | "¡Confirmado! Estará listo en unos 40 minutos" (o "¡Confirmado! Ya lo estamos preparando" si el local no puso tiempo) |
| Rechazado  | "El local no pudo aceptar tu pedido. Escríbele por WhatsApp" (sin el motivo, que no se muestra)                       |
| Vencido    | "El local no confirmó a tiempo. Escríbele por WhatsApp o vuelve a pedir", con el botón "Volver a pedir"               |
| Anulado    | "Tu pedido fue anulado"                                                                                               |

Hay dos avisos de error:

- Si se corta la conexión mientras espera: "Sin conexión. Seguimos intentando.", y queda lo último que se supo.
- Si el pedido ya no existe o la carta se despublicó: "No encontramos tu pedido. Escríbele al local por
  WhatsApp.", y la página deja de preguntar.

"Escribir al local" aparece siempre. Un pedido rechazado, vencido o anulado ya no se vuelve a consultar. Uno
confirmado se consulta una vez más al volver a la pestaña, por si lo anulan. Cuando el Cajero confirma, la
página cambia sola en menos de 15 segundos, sin recargar.

### Probarlo de punta a punta

**A mano, en local.** Con `pnpm local:preparar` y `pnpm dev` corriendo:

1. Como `fogon.admin` (la PWA está en http://localhost:5173), publica la carta de Miraflores (7.1) y configura
   el delivery (9.1), incluida la sección «Contacto y horario» con el WhatsApp y el horario de la sucursal. Si el
   delivery necesita un producto de envío y no hay uno, el delivery no se ofrece.
2. Abre http://localhost:3001/el-fogon/miraflores en una ventana privada, en vista de celular. Arma un pedido,
   llena los datos (por ejemplo, el celular `987 111 222`) y envíalo.
3. En otra ventana, entra como `fogon.cajero` y ve a **Caja › Pedidos**: el pedido aparece en "Por confirmar".
   Confírmalo (sección 9.4).
4. Vuelve a la ventana del cliente: en unos 15 segundos dice "¡Confirmado!…", sin recargar. La comanda sale en
   Cocina como «Delivery 1» (sección 9.6).
5. Para ver el aviso de cerrado, cambia el horario de «Contacto y horario» a un tramo que no incluya la hora
   actual, recarga la carta y verás "Cerrado ahora · abre a las …". Después devuelve el horario.

**Con pruebas automáticas.** El flujo del cliente tiene pruebas de componentes (sin base de datos) y dos E2E con
Playwright, en vista de celular de 360 × 740:

```bash
pnpm --filter @restaurante/web test                              # componentes: carrito, datos, envío y estado
pnpm --filter @restaurante/web exec playwright install chromium  # la primera vez
pnpm --filter @restaurante/web e2e pedido.spec.ts                # el pedido web con la API falsa (sin base de datos)
```

El E2E de punta a punta usa la API real y PostgreSQL. Antes, prepara la base
(`pnpm db:preparar && pnpm db:migrar && pnpm db:semilla`), agrega `http://localhost:5174` a
`ORIGENES_PERMITIDOS` en `.env` y corre:

```bash
E2E_API_URL=http://localhost:3000 pnpm --filter @restaurante/web e2e pedido-punta-a-punta.spec.ts
```

Abre dos navegadores (el cliente en la carta y el Cajero en la PWA del puerto 5174) y revisa que Cocina reciba
«Delivery 1». Levanta la API, la PWA y la carta si no están corriendo. Cada corrida crea una empresa nueva, así
que se puede repetir sobre la misma base.

Para el peso de `/pedido` (criterio 102), corre `pnpm --filter @restaurante/web build` y después
`pnpm --filter @restaurante/web presupuesto`. Los límites están en `apps/web/README.md`.

## 9.3 Cómo llega un pedido web: el aviso y la bandeja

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

## 9.4 Confirmar o rechazar un pedido web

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

## 9.5 Registrar un pedido por teléfono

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

## 9.6 Cocina y el pedido en curso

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

## 9.7 Simular un pedido web con `curl`

Esta sección hace desde la terminal lo mismo que el navegador del cliente (9.2), contra la API pública: sirve
para probar la API sin la carta. Necesitas la carta publicada del capítulo 7 y el delivery configurado (9.1).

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

## 9.8 Reglas que protegen al local

| Regla                                                                                     | Para qué                                                      |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Nada llega a cocina hasta que el Cajero confirma el pedido web                            | Ningún pedido falso o equivocado se cocina                    |
| Los reintentos del cliente usan el mismo `id`                                             | El mismo pedido no entra dos veces a la bandeja ni a cocina   |
| Sin la casilla de consentimiento marcada, el pedido web no se envía                       | No se guardan datos personales sin consentimiento (Ley 29733) |
| Un solo pedido pendiente por celular                                                      | Un mismo cliente no satura la bandeja                         |
| Hasta 5 pedidos por conexión cada 30 minutos, y un tope de 30 pendientes por sucursal     | Frena ráfagas y pedidos falsos                                |
| El pedido vence a los 30 minutos sin confirmar                                            | El cliente puede volver a pedir o llamar                      |
| Fuera del horario del local, o sin WhatsApp u horario cargados, no se aceptan pedidos web | No llegan pedidos con el local cerrado o sin cómo contactarlo |
| El pedido mínimo se exige solo en delivery                                                | "Para recoger" nunca tiene mínimo                             |
| **"Cerrar caja" se bloquea con un pedido pendiente vigente**                              | El cajero no cierra el turno con algo por decidir             |

Sobre el último punto: igual que con las mesas y las pre-cuentas abiertas (capítulo 6), si el último
turno de la sucursal tiene un pedido web pendiente (todavía sin confirmar ni rechazar, y sin vencer), el
cierre Z se bloquea hasta que se resuelva. Un pedido ya vencido, rechazado, o confirmado y cobrado no
bloquea nada.
