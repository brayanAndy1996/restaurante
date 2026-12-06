---
name: Carta web del restaurante
description: Interfaz de operación sobria para el cliente sentado a la mesa. Neutra y legible, firmada por el logo, el nombre y el color del restaurante.
colors:
  marca: '#CB4D29'
  sobre-marca: '#FFFFFF'
  sobre-marca-clara: '#111111'
  indicador: '#CB4D29'
  fondo: '#FFFFFF'
  hundido: '#F4F5F6'
  tinta: '#16191D'
  tinta-suave: '#4A5058'
  tinta-tenue: '#666C74'
  junta: '#E2E5E8'
  junta-fuerte: '#C3C8CD'
  borde-control: '#7A8088'
  inactivo: '#E7E9EB'
  exito: '#17653F'
  exito-suave: '#E5F3EB'
  exito-oscuro: '#0F4A2D'
  aviso-suave: '#FFF1D0'
  aviso-oscuro: '#7A4A00'
  error: '#B3261E'
  error-suave: '#FCE8E6'
  error-oscuro: '#7F1A14'
typography:
  nombre-restaurante:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '1.375rem'
    fontWeight: 700
    lineHeight: '1.75rem'
    letterSpacing: '-0.005em'
  familia:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '1.1875rem'
    fontWeight: 700
    lineHeight: '1.5rem'
  titulo-hoja:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '1.25rem'
    fontWeight: 700
    lineHeight: '1.625rem'
  producto:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '1.0625rem'
    fontWeight: 600
    lineHeight: '1.375rem'
  precio:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '1.0625rem'
    fontWeight: 700
    lineHeight: '1.375rem'
    fontFeature: 'tnum'
  cuerpo:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '1rem'
    fontWeight: 400
    lineHeight: '1.5rem'
  descripcion:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '0.9375rem'
    fontWeight: 400
    lineHeight: '1.3125rem'
  ayuda:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 400
    lineHeight: '1.25rem'
  etiqueta:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '0.8125rem'
    fontWeight: 700
    lineHeight: '1.125rem'
  boton:
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'
    fontSize: '1.0625rem'
    fontWeight: 600
    lineHeight: '1.5rem'
rounded:
  etiqueta: '4px'
  control: '8px'
  logo: '12px'
  hoja: '16px'
spacing:
  xs: '4px'
  sm: '8px'
  md: '12px'
  lg: '16px'
  xl: '24px'
  xxl: '32px'
components:
  cabecera:
    backgroundColor: '{colors.marca}'
    textColor: '{colors.sobre-marca}'
    padding: '16px 16px 20px'
  boton-principal:
    backgroundColor: '{colors.marca}'
    textColor: '{colors.sobre-marca}'
    rounded: '{rounded.control}'
    padding: '0 16px'
    height: '56px'
    typography: '{typography.boton}'
  boton-secundario:
    backgroundColor: '{colors.fondo}'
    textColor: '{colors.tinta}'
    rounded: '{rounded.control}'
    padding: '0 8px'
    height: '48px'
  boton-desactivado:
    backgroundColor: '{colors.inactivo}'
    textColor: '{colors.tinta-suave}'
    rounded: '{rounded.control}'
    height: '48px'
  fila-de-familias:
    backgroundColor: '{colors.fondo}'
    padding: '8px 40px 8px 16px'
    height: '65px'
  enlace-de-familia:
    backgroundColor: '{colors.fondo}'
    textColor: '{colors.tinta}'
    rounded: '{rounded.control}'
    padding: '0 14px'
    height: '48px'
  enlace-de-familia-actual:
    backgroundColor: '{colors.tinta}'
    textColor: '{colors.fondo}'
    rounded: '{rounded.control}'
    padding: '0 14px'
    height: '48px'
  dato-de-cabecera:
    backgroundColor: '{colors.fondo}'
    textColor: '{colors.tinta}'
    rounded: '{rounded.etiqueta}'
    padding: '4px 10px 4px 8px'
    height: '32px'
  fila-de-producto:
    backgroundColor: '{colors.fondo}'
    textColor: '{colors.tinta}'
    padding: '16px'
  hoja-inferior:
    backgroundColor: '{colors.fondo}'
    textColor: '{colors.tinta}'
    rounded: '{rounded.hoja}'
    padding: '8px 16px 16px'
  aviso:
    textColor: '{colors.tinta}'
    rounded: '{rounded.control}'
    padding: '12px'
  campo:
    backgroundColor: '{colors.fondo}'
    textColor: '{colors.tinta}'
    rounded: '{rounded.control}'
    padding: '12px'
    height: '72px'
---

<!-- Dirección de diseño de la historia 005 (T21), aprobada por el usuario el 2026-11-03 con tres ajustes: presupuesto de 140 kB, color de la marca conservado con texto blanco o casi negro, y familias en una fila fija que se desliza de lado. La muestra visual es `diseno/carta-web.html` (se abre directo en el navegador; ver su comentario inicial). Los valores de color son los de la muestra con la marca de ejemplo `#CB4D29`; en la aplicación real salen de `packages/dominio` (`colorDeMarcaAccesible` y `colorDeMarcaSobreBlanco`), nunca escritos a mano.

     Ampliación de la historia 008, entrega 8b (T34, 2026-12-05), para pedir desde la carta de la sucursal (no el
     modo mesa): la barra "Tu pedido" y la hoja del pedido de esa carta (criterios 95, 96), la página de datos
     `/pedido` (criterio 97), la página de estado `/pedido/<id>` (criterios 99, 100) y el aviso de "no recibimos
     pedidos" (criterio 95). No cambia nada del modo mesa ni de la carta de solo lectura; reusa sus mismos
     componentes, tokens y tono. Aprobada por el usuario el 2026-12-05. -->

# Design System: Carta web del restaurante

## Overview

**Creative North Star: "La carta de la casa"**

La carta web es la carta del restaurante pasada al celular del cliente: el local pone su logo, su nombre y su color, y lo demás se aparta para que se lea. Es una superficie de tipo **Operate**: el cliente ya está sentado y viene a elegir y pedir rápido, con una mano y con señal débil, así que manda la claridad (lista, foto, precio, botón) y no la persuasión. No es la PWA del personal ("Azulejo", cobalto, Atkinson): esa es nuestra y esta es del restaurante, por eso no usa `packages/ui` ni sus tokens.

La marca entra por **tres sitios y solo esos**: una cabecera a todo el ancho en el color del restaurante con su logo y su nombre, el botón principal de cada pantalla y la selección (la cantidad elegida, la opción marcada). Todo lo demás es neutro: papel blanco, juntas finas y tinta casi negra con un matiz de la marca. Como el color del restaurante lo elige un Administrador y puede ser cualquiera, el sistema se construye para que **cualquier** color funcione: el color **no se toca** (si es claro, como el ají amarillo `#F2A900`, se queda amarillo); lo que cambia es el texto encima, que es blanco o casi negro según cuál contraste mejor (`colorDeMarcaAccesible`), y nunca se usa como texto sobre fondo claro.

Sobriedad: sin degradados, vidrio ni sombras decorativas (la única sombra es la de la hoja inferior), sin fuentes web (pila del sistema, para que la primera vista pese poco), un solo movimiento (la hoja sube en 220 ms). La única transparencia es el desvanecido del borde derecho de la fila de familias, que avisa que hay más para deslizar. Hay **una sola cosa que se toca por fila**, y es toda la fila.

**Key Characteristics:**

- Cabecera con el color, el logo y el nombre del restaurante; neutro todo lo demás.
- Una fila de familias que se desliza de lado y queda fija arriba al bajar.
- Lista de filas: nombre, descripción de hasta dos líneas y precio a la izquierda; foto de 96 px a la derecha.
- Fuentes del sistema, cifras tabulares, precios siempre en negrita.
- Dos hojas inferiores (producto y "Tu pedido") y una barra fija abajo en el modo mesa.
- Estados dichos con palabras y un icono; el color solo los acompaña.
- **(8b)** La carta de la sucursal (no la de mesa) gana la misma barra y la misma hoja de producto cuando el local
  recibe pedidos web; sin eso, un aviso sobre la carta de solo lectura lo dice. Pedir ahí termina en dos páginas
  propias (`/pedido` y `/pedido/<id>`), no en hojas, porque el cliente puede cerrar la pestaña y volver.

## Colors

Paleta neutra y fría, casi blanca, con un único color de marca que cambia de restaurante a restaurante. Los neutros llevan un matiz azul muy leve (tinta `#16191D`) y no cambian con la marca; los tonos suaves de la marca se calculan con `color-mix` sobre blanco, de modo que cada carta se siente de su dueño sin perder contraste.

### Primary

- **Color del restaurante** (`#CB4D29` en la muestra; es el `fondo` que devuelve `colorDeMarcaAccesible`, igual al elegido): la cabecera, el botón principal y el "+" de cada producto. **Texto sobre la marca** (`sobre-marca`): blanco `#FFFFFF` si contrasta 4.5:1 o más con el color; si no, un casi negro fijo `#111111` (`sobre-marca-clara`; con el ají amarillo `#F2A900` da 9.4:1); y negro puro `#000000` en la franja estrecha donde tampoco llega (con `#2E8B57` da 4.95:1). El color nunca se oscurece. **Indicador** (`indicador`, de `colorDeMarcaSobreBlanco`): el color para lo que va sobre fondo blanco (el radio y la casilla marcados, los iconos de aviso, el borde de lo presionado); es la marca si contrasta 3:1 o más con el blanco y, si no, el color del texto (con `#F2A900`, `#111111`). **Marca suave** (8 % de la marca sobre blanco): fondo de la opción elegida y del aviso informativo. **Borde de marca** (30 %): borde del aviso informativo y de la etiqueta "en tu pedido". **Marca hundida** (80 % + negro): botón principal presionado.

### Secondary (estado)

- **Éxito** (`#17653F` sobre `#E5F3EB`, texto `#0F4A2D`): "El mozo viene a tu mesa", "El mozo tomó tu pedido".
- **Aviso** (texto `#7A4A00` sobre `#FFF1D0`): cerrado, vencido, sin conexión, precio cambiado.
- **Error** (`#B3261E`, texto `#7F1A14` sobre `#FCE8E6`): "No pudimos atender este pedido", "Se agotó", "Quitar".
  Estos tres tienen los mismos valores del sistema del personal, a propósito: el significado (verde bien, ámbar espera, rojo problema) es el mismo; la marca del restaurante nunca se usa para estado.

### Neutral

- **Fondo** (`#FFFFFF`): toda la pantalla y las hojas; a pleno sol el blanco puro lee mejor.
- **Hundido** (`#F4F5F6`): etiquetas neutras ("Obligatorio").
- **Junta** (`#E2E5E8`): divisor entre filas; **junta fuerte** (`#C3C8CD`): borde de los grupos de opciones y borde superior de la barra.
- **Borde de control** (`#7A8088`): borde de todo lo que se toca (3.9:1).
- **Tinta** (`#16191D`, 17:1): texto principal; **tinta suave** (`#4A5058`, 8:1): descripciones; **tinta tenue** (`#666C74`, 5.4:1): ejemplos en los campos. **Inactivo** (`#E7E9EB`): fondo de un botón apagado.

### Named Rules

**The Fill-Only Rule.** El color del restaurante es un relleno con texto blanco o casi negro encima (cabecera, botón, "+"). Nunca es el color de un texto sobre blanco. Sobre blanco solo entra como indicador (radio, casilla, icono) y únicamente si contrasta 3:1; si no, ese indicador toma el color del texto. Así cualquier color, claro u oscuro, cumple el contraste sin cambiarlo.
**The Not-Our-Brand Rule.** Ningún elemento lleva la marca de nuestro producto ni los colores de `apps/app`. El restaurante firma la pantalla.
**The Words Beside Color Rule.** Ningún estado se dice solo con color: va con texto y un icono ("Se agotó", "Cerrado ahora", "Ya avisamos al mozo"). Quitar el color no debe quitar información.

## Typography

**Familia única:** la pila del sistema, `system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`. Sin fuentes web: ni un byte tipográfico en la primera carga. **Cifras:** siempre tabulares (`font-variant-numeric: tabular-nums`) en precios, cantidades y totales.

**Character:** la letra del propio celular del cliente, que ya le resulta familiar y legible a su tamaño. La personalidad no está en la letra sino en el peso: nombres en 600, precios en 700, y títulos en 700. Escala corta con paso de 1.125 a 1.2 (13, 14, 15, 16, 17, 19, 20, 22 px); no hay tamaños fluidos.

### Hierarchy

- **Nombre del restaurante** (700, 22/28): una vez, en la cabecera, es el `h1`. La sucursal va debajo en 600, 16/24.
- **Familia** (700, 19/24): `h2` de cada sección ("Entradas").
- **Título de hoja** (700, 20/26): nombre del producto o "Tu pedido".
- **Producto** (600, 17/22): nombre en la lista y en las líneas del pedido. **Precio** (700, 17/22, tabular).
- **Descripción** (400, 15/21, tinta suave): hasta dos líneas en la lista. **Cuerpo** (400, 16/24). **Ayuda** (400, 14/20).
- **Etiqueta** (700, 13/18): "Obligatorio", "Se agotó", "2 en tu pedido". Es el mínimo absoluto.
- **Botón** (600, 17/24; 15/22 en los dos de abajo). Campos a 16 px para que iPhone no haga zoom.

### Named Rules

**The Precio Entero Rule.** Un precio nunca se parte en dos líneas ni se abrevia: `S/ 28.00`, y para el lector de pantalla "28 soles".
**The Sin Mayúsculas Rule.** Nada en mayúsculas sostenidas ni con espaciado ancho; el énfasis se hace con peso.

## Layout

Móvil primero, una sola columna desde 320 px; se diseña a 360 × 740. Escala de 4, 8, 12, 16, 24, 32. Márgenes laterales de 16 px (24 desde 768 px); separación entre secciones de 24 px. Desde 768 px la carta se limita a una columna de lectura de 640 px centrada; la cabecera sigue a todo el ancho. Nunca hay desplazamiento horizontal.

- **Orden:** cabecera de la marca, familias, lista, y en el modo mesa una barra fija abajo. El "Ir a la carta" salta a la lista.
- **Cabecera:** logo de 56 px en una baldosa blanca (los logos con fondo transparente se leen igual), nombre y sucursal; debajo, la dirección y una etiqueta blanca con el horario ("Abierto ahora · hasta las 23:00"). En el modo mesa no se repite la dirección y se suma la etiqueta "Mesa 4".
- **Familias:** una sola fila de enlaces de 48 px (65 px con el relleno y la junta inferior) que se desliza de lado y queda fija arriba (`position: sticky`) al bajar por la carta; en el modo mesa gasta una fila, no media pantalla. Son enlaces a `#id`, así que funciona **sin JavaScript**; con JavaScript, la familia que está en pantalla queda marcada (`aria-current`, tinta llena con letras blancas, que no depende del color de la marca) y centrada en la fila. Para que el deslizamiento no esconda familias sin avisar: el borde derecho se desvanece a blanco (32 px; es lo único con degradado) y el relleno final de 40 px deja la última familia libre de él al llegar al final; además un enlace cortado por el borde izquierdo o derecho ya dice por sí mismo que hay más, y al soltar el dedo la fila se alinea al inicio de un enlace (`scroll-snap`, cercano). Los nombres no se parten en dos líneas. La barra de desplazamiento se oculta; los títulos de familia llevan `scroll-padding` para no quedar tapados al saltar.
- **Fila de producto:** nombre, descripción de hasta dos líneas y precio a la izquierda; foto de 96 × 96 a la derecha (solo si el producto tiene); divisor de 1 px. Sin foto, el texto ocupa todo el ancho. Combos y menú del día suman una línea "Incluye…" o la lista de sus partes.
- **Modo mesa:** cada fila entera es un botón (un `<button>` estirado sobre la fila, sin controles anidados) con un "+" de 44 px sobre la esquina de la foto; "N en tu pedido" aparece junto al precio.
- **Barra fija (modo mesa):** de abajo hacia arriba, "Llamar al mozo" y "Pedir la cuenta" (48 px, lado a lado) y encima "Ver tu pedido · 4 platos · S/ 132.00" (56 px) cuando hay pedido, o el estado del llamado cuando lo hay. Si hay las dos cosas (un pedido nuevo mientras el anterior sigue pendiente), el estado va encima de "Ver tu pedido": el cliente no pierde el acceso a lo que está armando. Es la zona del pulgar y respeta `env(safe-area-inset-bottom)`. La isla mide su alto y lo deja en `--altura-barra` para que la carta no quede tapada.
- **Barra fija (carta de la sucursal, 8b; criterio 95):** la misma barra del modo mesa, pero sin "Llamar al mozo" ni "Pedir la cuenta" (no hay mozo ni mesa en este flujo): un solo botón, "Tu pedido · 3 · S/ 54.80" (56 px, texto centrado en las dos partes: cantidad de líneas y total con `totalOrden`), que abre la hoja del pedido. Aparece solo cuando `condiciones-pedido` dice que el local recibe pedidos (`recibePedidos`) y hay al menos una línea; antes de eso no ocupa espacio. Si el local no recibe pedidos, no hay barra: el aviso va arriba de la carta (ver "Avisos y estados del pedido web").
- **Hojas inferiores:** suben desde abajo con asa de 40 × 4 px, esquinas superiores de 16 px y cortina de tinta al 45 %; alto máximo del 92 % de la pantalla, con el cuerpo desplazable y el pie (total y botón principal) siempre a la vista. Desde 768 px siguen siendo hojas de 560 px centradas.
- **Hoja de producto:** foto de 72 px, nombre y precio base; descripción; un grupo por cada grupo de modificadores (nombre, etiqueta "Obligatorio" u "Opcional" y la regla en palabras: "Elige 1", "Elige hasta 2"; opciones de 56 px con control nativo de 24 px y el extra a la derecha); cantidad de 1 a 20 con − y + de 48 px; indicaciones (hasta 140); pie con "Agregar al pedido" y el precio de la línea.
- **Hoja "Tu pedido":** una línea por plato ("2 × Lomo saltado", opciones, indicaciones, precio, "Editar" y "Quitar" de 48 px), nota para el mozo (hasta 140) y, en el pie, el total, la frase "El mozo revisará tu pedido contigo antes de mandarlo a cocina" y "Enviar al mozo".
- **Hoja del pedido web (8b; criterio 96):** el mismo patrón que "Tu pedido" (mismo `Hoja`, misma lista de líneas con "Editar" y "Quitar", mismas 48 px), con tres diferencias porque aquí no hay mozo que revise nada en el momento: (1) sin nota para el mozo — la nota del pedido se pide después, en `/pedido`; (2) debajo del total, si es delivery y el subtotal no llega al mínimo, una línea de aviso ("Te faltan S/ 12.00 para el delivery") en vez de la frase "El mozo revisará…"; (3) el botón del pie dice **"Continuar"**, no "Enviar al mozo", porque no envía nada todavía: lleva a `/pedido` a llenar los datos. "Continuar" se apaga con el mismo criterio que hoy apaga "Enviar al mozo" (una línea agotada marcada "Se agotó", motivo visible) más el pedido mínimo sin alcanzar. El carrito vive en `localStorage` (no `sessionStorage`: el cliente de delivery suele cerrar y volver) por sucursal, y se descarta 24 horas después de su último cambio o al enviar el pedido.

- **Página de datos (`/pedido`, 8b; criterio 97):** no es una hoja — el cliente puede cerrarla y volver, así que es una página propia, de una sola columna, con la misma cabecera de marca reducida (logo y nombre, sin la fila de familias) para que no se sienta ajena a la carta. De arriba abajo: "Para recoger" / "Delivery" como dos botones de 48 px lado a lado (solo las modalidades que la sucursal tiene disponibles; con una sola, no hay elección); los campos "Tu nombre", "Tu celular" (con la máscara de 9 dígitos); en delivery, "Dirección", "Referencia" y, si la sucursal cobra `POR_DISTRITO`, "Distrito" (una lista, no texto libre: no tiene sentido escribir un distrito que no se va a cobrar); "Forma de pago" como grupo de opciones (igual que un grupo de modificadores) con las de la sucursal; "¿Con cuánto pagas?" solo con efectivo elegido; "¿Necesitas factura?" como casilla que revela "RUC"; "Nota para el pedido" (hasta 140, opcional); el resumen (subtotal, envío — "a coordinar" en vez de un monto cuando corresponde — total y, si hay "con cuánto pagas", el vuelto); la casilla de consentimiento (sin marcar) con el texto exacto de `TEXTO_CONSENTIMIENTO` y el nombre del restaurante puesto en su lugar ("Acepto que Sabor Norteño use mis datos para atender este pedido y recordarlos en mis próximos pedidos, según su política de privacidad."), con "política de privacidad" como enlace subrayado a `POLITICA_PRIVACIDAD_URL`; y "Recordar mis datos en este celular" (sin marcar, aparte del consentimiento: guarda solo nombre, celular y dirección en el navegador, nunca sustituye al consentimiento del pedido siguiente). El pie es fijo, como en las hojas: "Enviar pedido", apagado hasta que el formulario esté completo (motivo visible: "Acepta el uso de tus datos para enviar tu pedido" es el único que de verdad bloquea sin que haya un campo vacío que señalar, porque la casilla puede estar al fondo de una pantalla larga). Cada error de un campo va debajo de él, en rojo, enlazado con `aria-describedby` (criterio 104); un error que no es de un campo (ver "Avisos y estados del pedido web") va arriba del formulario.
- **Página del pedido (`/pedido/<id>`, 8b; criterios 99–101):** una sola pantalla, sin cabecera de marca completa (basta el nombre de la sucursal en chico): el número del pedido como título ("Pedido 1"), el estado actual con su icono y su frase (ver "Avisos y estados del pedido web"), y el botón principal de la pantalla, que cambia con el estado: "Enviar por WhatsApp" mientras espera confirmación (abre `whatsapp.url` con un toque, nunca solo; los navegadores bloquean el `window.open` que no viene de un toque), o nada si ya se resolvió. Debajo, siempre visible y de texto, "Escribir al local" (mismo enlace de WhatsApp, reconstruido con "consulto por mi pedido N"). Sin cabecera de marca a todo color aquí porque esta página no tiene que convencer de nada: el cliente ya pidió, solo necesita la respuesta. `Cache-Control: private, no-store`, sin indexar.

## Elevation & Depth

Plano por defecto: la profundidad se dice con juntas y bordes. Hay tres capas: el papel, las barras fijas (la de familias arriba y la del modo mesa abajo, con un borde de 1 px y sin sombra) y la hoja.

### Shadow Vocabulary

- **Hoja** (`box-shadow: 0 -8px 24px rgba(22, 25, 29, 0.16)`): solo la hoja inferior; sobre una cortina de `rgba(22, 25, 29, 0.45)`. Nada más lleva sombra.

### Named Rules

**The Tres Capas Rule.** Papel, barra y hoja. Una cuarta capa es señal de que la pantalla está mal.
**The Sin Vidrio Rule.** Nada de desenfoque, transparencias decorativas ni degradados. Única excepción, funcional: el desvanecido del borde de la fila de familias.

## Shapes

Esquinas cortas: 8 px en botones, enlaces, campos, grupos de opciones y fotos; 4 px en etiquetas; 12 px en la baldosa del logo; 16 px arriba de las hojas. Los iconos son de contorno (24 px, trazo de 1.75 px, esquinas redondeadas), siempre acompañados de texto salvo la X de cerrar y el + y − de la cantidad, que llevan `aria-label`. Sin emojis ni glifos de texto como iconos.

## Components

### Botón principal

Relleno del color del restaurante, texto de 17 px peso 600 en blanco o casi negro según la marca, 56 px de alto, a todo el ancho de la columna. Dos zonas: la acción a la izquierda y el monto a la derecha ("Agregar al pedido · S/ 78.00"); "Enviar al mozo" va centrado. Presionado: marca hundida (80 % de la marca sobre negro) y 1 px hacia abajo. Apagado: relleno `inactivo`, texto de tinta suave y siempre una frase cerca que dice por qué ("Quita lo que se agotó para poder enviar"). Uno por pantalla u hoja.

### Botón secundario y de texto

Secundario: baldosa blanca, borde de control de 1 px, 48 px, texto de 15 px 600 e icono de 20 px ("Llamar al mozo", "Pedir la cuenta"). De texto: sin borde, subrayado fino, 48 px de alto ("Editar", "Quitar"; "Quitar" en rojo, con icono). Presionado: marca suave y borde de marca.

### Fila de producto

Ver Layout. Hover y presionado: un velo del 6 % de la marca sobre la fila. Foto con esquinas de 8 px; sin foto no se deja hueco ni se pone un marcador.

### Hoja y confirmación

Diálogo nativo (`<dialog>`) con foco atrapado y devuelto al cerrar; el foco inicial va al título, no al botón de cerrar. Se cierra con la X de 48 px, con `Escape` y tocando la cortina. "Llamar al mozo" y "Pedir la cuenta" abren una hoja corta: una pregunta en una línea, una frase que explica y dos botones apilados ("Sí, llamar al mozo" / "Ahora no").

### Avisos y estados del llamado

Baldosa de fondo suave, borde de 1 px, icono, título de 16 px en negrita y una frase. Sin borde lateral grueso. Los estados del llamado van en la barra de abajo, reemplazan a "Ver tu pedido" y apagan los tres envíos mientras esté pendiente:

- **Pendiente** (informativo, campana): "Avisamos al mozo" · "Puedes seguir viendo la carta."
- **Atendido** (éxito, check): "El mozo viene a tu mesa" · **Pasado a la cuenta** (éxito): "El mozo tomó tu pedido".
- **Descartado** (error, alerta): "No pudimos atender este pedido" · "Habla con el mozo."
- **Vencido** (aviso, reloj): "Nadie respondió a tiempo" · "Llama al mozo o vuelve a enviarlo."
  Los tres finales llevan "Entendido" (48 px); al cerrarlos vuelven los envíos. Un pedido atendido se sigue consultando mientras el aviso esté en pantalla, por si el mozo lo pasa a la cuenta ("El mozo tomó tu pedido"). Los errores de envío van en un aviso arriba del contenido con `role="alert"`: cerrado ("El local está cerrado ahora"), ya pendiente ("Ya avisamos al mozo"), demasiados ("Enviaste varios avisos seguidos · Espera 2 minutos…"), una línea rechazada (etiqueta roja "Se agotó", "Ya no se vende", "Huevo frito ya no está disponible" sobre la línea; el botón "Enviar al mozo" apagado), sin red ("Sin conexión · Lo enviaremos cuando vuelva") y error del servidor ("Inténtalo otra vez en un momento. Si sigue igual, habla con el mozo"). Nunca un código ni "ocurrió un error". Un 409 `CONFLICTO` (dos envíos del mismo `id` a la vez) no se le dice al cliente mientras se reintenta con las mismas esperas del error del servidor (1, 2 y 5 s); un 409 `LLAMADO_PENDIENTE` o `FUERA_DE_HORARIO` es final y se dice de una vez. Cada aviso trae su propio `role` (`status` o `alert`); la barra no es una región viva aparte, para que el lector de pantalla no lo diga dos veces.

**Pendiente (M5, revisión de 5b): textos de rechazo de la API.** Los 422 por línea (`AGOTADO`, `MODIFICADOR_NO_DISPONIBLE: <id>`, `MENOS_DEL_MINIMO`…) se traducen aquí a frases ("Se agotó", "Huevo frito ya no está disponible", "Cambiaron las opciones de este plato. Edítalo") leyendo el texto del campo `mensaje`, que la API arma para quien depura. Si la API cambia esos textos, `motivoDeLinea` (`lib/llamados.ts`) cae en "Ya no se vende" sin avisar. Conviene que la API entregue un código estable por línea; hoy no se cambia.

### Avisos y estados del pedido web (8b)

Mismo vocabulario visual que los avisos de arriba (baldosa, icono, título y frase; nunca solo color) para que el cliente no vea dos sistemas distintos en la misma carta, pero las frases son propias: "mozo" no aparece en ningún texto de este flujo porque no hay mozo. Cada código de la API (criterios 29 y 98) se traduce aquí; la interfaz **nunca** muestra el código.

**Sobre la carta, cuando no recibe pedidos (criterio 95).** Una baldosa fija arriba de la lista, antes de la primera familia (no una hoja: la carta sigue siendo de lectura y el cliente debe poder seguir viéndola):

- Fuera de horario (`motivo: 'FUERA_DE_HORARIO'`, de `condiciones-pedido`): "Cerrado ahora · abre a las 12:00" (informativo, reloj) — la hora sale del horario de la sucursal, siempre en el huso de Lima.
- Sin pedidos web (`motivo: 'NO_RECIBE_PEDIDOS'`): "Este local no está recibiendo pedidos por la web" (informativo, campana apagada). Sin una segunda frase: no hay nada que el cliente pueda hacer salvo volver otro día.

**Al enviar el pedido desde `/pedido` (criterio 98), arriba del formulario, con `role="alert"`:**

| Código                                                             | Frase                                                                                                                                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FUERA_DE_HORARIO`                                                 | "El local acaba de cerrar. Vuelve a pedir en su horario."                                                                                                                                                                       |
| `PEDIDOS_NO_DISPONIBLES`                                           | "El local dejó de recibir pedidos por la web. Escríbele por WhatsApp."                                                                                                                                                          |
| `PEDIDO_PENDIENTE`                                                 | "Ya tienes un pedido esperando confirmación con este celular. Escríbenos por WhatsApp si quieres cambiarlo." con un enlace a su página de estado (si se conoce el id guardado)                                                  |
| `DEMASIADOS_PEDIDOS`                                               | "Enviaste varios pedidos seguidos. Espera {reintentarEnSegundos en minutos} y vuelve a intentarlo" (mismo redondeo a minutos que 005 para no leer "127 segundos")                                                               |
| `CONSENTIMIENTO_REQUERIDO`                                         | No es un aviso arriba: la casilla sin marcar se enfoca y se le subraya el borde en rojo, con "Acepta el uso de tus datos para enviar tu pedido" debajo, como cualquier otro campo.                                              |
| `MODALIDAD_NO_DISPONIBLE`                                          | "Ese local ya no ofrece esa opción. Elige «Para recoger» o «Delivery»." (junto a los dos botones de modalidad)                                                                                                                  |
| `DISTRITO_SIN_COBERTURA`                                           | "No llegamos a ese distrito. Elige otro o escríbele por WhatsApp." (junto al campo "Distrito")                                                                                                                                  |
| `PEDIDO_MINIMO`                                                    | El texto que la API ya da en palabras ("El pedido mínimo para delivery es S/ 30.00. Te faltan S/ 12.00"), junto al resumen — se repite aquí lo mismo que ya se advirtió en la hoja del pedido, por si cambió algo en el camino. |
| `PAGA_CON_INSUFICIENTE`                                            | "Lo que escribiste no alcanza para pagar el pedido." junto al campo "¿Con cuánto pagas?"                                                                                                                                        |
| Una línea rechazada (`PRODUCTO_NO_VENDIBLE`, `SELECCION_INVALIDA`) | Igual que en la hoja del pedido ("Se agotó", "Ya no se vende"…): el cliente vuelve al carrito a corregirla, con "Enviar pedido" apagado mientras tanto.                                                                         |
| Sin red                                                            | "Sin conexión. Lo enviaremos cuando vuelva." (el `id` del pedido se guarda y reintenta solo, criterio 98)                                                                                                                       |
| `CONFLICTO` o 5xx                                                  | Reintento silencioso con las esperas de 005 (1, 2 y 5 s); si no se resuelve, "Inténtalo otra vez en un momento. Si sigue igual, escríbele por WhatsApp al local."                                                               |

**En `/pedido/<id>` (criterio 100), el estado con su icono y su frase (siempre con "Escribir al local" debajo):**

- `PENDIENTE` (informativo, reloj): **"Esperando confirmación del local · vence en 25 min"** — los minutos son `venceEn − ahora`, redondeados hacia arriba, y se recalculan en cada consulta (cada 15 s o al volver a la pestaña).
- `CONFIRMADO` (éxito, check): **"¡Confirmado! Estará listo en unos {tiempoEstimadoMinutos} minutos."** Sin tiempo estimado: "¡Confirmado! Ya lo estamos preparando."
- `RECHAZADO` (error, alerta): **"El local no pudo aceptar tu pedido. Escríbele por WhatsApp"** — nunca el motivo del cajero (el estado público no lo trae; criterio 32).
- `VENCIDO` (aviso, reloj): **"El local no confirmó a tiempo. Escríbele por WhatsApp o vuelve a pedir"** — con un enlace a la carta de la sucursal para armar el pedido otra vez.
- `ANULADO` (aviso, alerta): **"Tu pedido fue anulado"** — sin más detalle (la anulación es un caso raro, con clave de supervisor; el cliente ya habló con el local para llegar ahí).

**Botón de WhatsApp (criterio 99).** El mismo `boton-principal`, con el icono de WhatsApp a la izquierda del texto ("Enviar por WhatsApp" al recibir el pedido; "Escribir al local" como botón de texto en los demás estados, siempre presente). Abre `whatsapp.url` en una pestaña nueva (`target="_blank" rel="noopener"`), siempre desde el toque del cliente, nunca solo al cargar la página (los navegadores lo bloquean y, aunque no lo bloquearan, abrir WhatsApp sin que el cliente lo pida sería invasivo).

### Campos

Área de texto blanca, borde de control, 8 px de radio, 16 px de letra, etiqueta siempre visible arriba y contador "0 de 140" abajo a la derecha. Foco: contorno de tinta de 3 px con 2 px de separación. Cursor y selección con la marca.

**Campos del formulario de datos (8b; criterios 97, 104).** Mismo campo de texto para "Tu nombre", "Dirección", "Referencia" y "Nota"; el de celular y el de RUC usan el mismo campo pero con `inputmode="numeric"` (sin teclado de letras en un celular) y una máscara visual de espacios ("987 111 222") que no toca lo que se envía. `autocomplete`: `name` en el nombre, `tel` en el celular, `street-address` en la dirección — para que el navegador ofrezca autorrellenar, el mismo gesto que ya conoce de cualquier formulario de envío. "Modalidad", "Distrito" (cuando es una lista) y "Forma de pago" son grupos de opciones del mismo patrón que un grupo de modificadores (`fieldset`/`legend`, opciones de 56 px, control nativo): no hace falta un componente nuevo. "¿Necesitas factura?" es una casilla que, marcada, revela el campo "RUC" debajo (una transición de 150 ms, no instantánea, para que no parezca que el campo "salta"). Las casillas de "Recordar mis datos en este celular" y de consentimiento son filas de 48 px con el texto completo como etiqueta (todo el texto es la zona táctil, no solo el cuadrito), igual que las opciones de un grupo; la de consentimiento lleva el enlace a la política de privacidad subrayado dentro de su propio texto, que no dispara la casilla al tocarlo.

**Resumen del pedido (8b).** La misma tabla de montos que ya usa la hoja del pedido (línea "Subtotal", línea "Envío" — o "a coordinar" en letra, nunca un `—` ni un espacio vacío — y el total en negrita), más una línea final "Vuelto: S/ 40.20" solo cuando hay "con cuánto pagas" y el envío no está por coordinar (si está por coordinar, el vuelto todavía no se puede calcular, y no se muestra una cifra que luego cambiaría).

### Foco, selección y detalles del navegador

Foco visible de 3 px en tinta (en el color del texto de la marca, blanco o casi negro, sobre la cabecera y el botón principal). Los controles de opción son nativos (`radio`, `checkbox`) con el indicador (`accent-color`: la marca, o el color del texto si la marca es muy clara); la fila entera es la zona táctil y la elegida lleva marca suave.

## Do's and Don'ts

### Do:

- **Do** pasar siempre el color del restaurante por `colorDeMarcaAccesible` (texto encima) y `colorDeMarcaSobreBlanco` (indicadores sobre blanco), y usarlo solo de relleno con el texto que esas funciones devuelven.
- **Do** dar a todo control táctil 48 px o más (el "+" de 44 px de la foto es decorativo: la zona táctil es la fila).
- **Do** decir cada estado con palabras y un icono, y cada error con el problema y la salida.
- **Do** mostrar montos como `S/ 28.00` con cifras tabulares, calculados por `packages/dominio`, y leerlos como "28 soles".
- **Do** probar a 320 px y a 200 % de texto, con `prefers-reduced-motion` sin animación y con lector de pantalla en español.
- **Do** que la carta se lea completa sin JavaScript y que la primera vista pese poco (criterio 88).
- **Do** (8b) reusar `HojaDeProducto`, `Hoja` y `Monto` del modo mesa para el carrito de la carta de la sucursal, sin crear una hoja de producto distinta (criterio 95); mover esos tres a `componentes/comun/` si hace falta compartirlos, sin cambiar su comportamiento en el modo mesa (plan.md).
- **Do** (8b) decir siempre con palabras cada código de rechazo del pedido web (criterio 98) y cada estado de `/pedido/<id>` (criterio 100); nunca un código ni "ocurrió un error" aquí tampoco.

### Don't:

- **Don't** oscurecer ni aclarar el color del restaurante, ni usarlo como color de texto sobre blanco ni para un estado (éxito, aviso, error).
- **Don't** usar `packages/ui`, Atkinson ni los colores y componentes de `apps/app`: esta superficie no es el sistema del personal.
- **Don't** usar fuentes web, degradados (salvo el desvanecido de la fila de familias), vidrio, sombras fuera de la hoja ni animaciones de adorno.
- **Don't** dejar que las familias pasen a otra línea ni sacarlas de la fila fija, ni esconder familias al deslizar sin el desvanecido que lo avisa.
- **Don't** anidar controles dentro de la fila de producto ni abrir una hoja para lo que cabe en la pantalla.
- **Don't** dejar un botón apagado sin decir por qué, ni mostrar un código de error al cliente.
- **Don't** usar mayúsculas sostenidas, texto menor de 13 px ni campos de menos de 16 px.
- **Don't** inventar fotos: sin foto, la fila usa todo el ancho para el texto.
- **Don't** (8b) decir "mozo" en ningún texto del carrito, el formulario o la página del pedido: aquí no hay uno; se dice "el local".
- **Don't** (8b) dejar que "Enviar pedido" se apague sin una frase que diga qué falta, ni abrir WhatsApp sin que el cliente lo toque (los navegadores lo bloquean, y aunque no lo bloquearan, sería invasivo).
