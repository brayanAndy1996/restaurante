# Cómo levantar el sistema en tu computadora

Esta guía deja funcionando en tu computadora la versión de la rama `main`. En `main` solo entran las
secciones ya aprobadas y cerradas. Hoy son:

- **Sección 1, Plataforma y acceso:** empresas, sucursales, usuarios por rol, ingreso con contraseña
  y con PIN, equipos recordados, horario de acceso, clave de supervisor y auditoría.
- **Sección 2, Carta:** estaciones, familias, productos, fotos, modificadores, combos, menú del día,
  precio y disponibilidad por sucursal, y agotados.
- **Sección 3a, Salón y Cocina:** mapa de mesas, abrir mesa, comandero, envío a cocina por estación,
  tiempos 1 y 2, pantalla de cocina (KDS) con avisos de "Listo", anulaciones con clave, mover y unir
  mesas, y pre-cuenta en pantalla, todo en tiempo real.
- **Sección 3b, Impresión básica:** impresoras de red por estación y de caja, vinculación del puente por
  QR, cola de trabajos con reenvío, tickets ESC/POS y un simulador del puente para probarla sin Android
  (la app Android llega en la 3c).
- **Sección 5a, Carta web y llamados desde la mesa:** la API, los QR de las mesas (en Ajustes › Mapa de mesas) y los llamados (en Salón › Llamados).
- **Sección 5b, Carta web y pedido desde la mesa:** la carta pública de cada sucursal y el modo mesa, que abre el QR de cada mesa (`apps/web`).
- **Sección 6a, Caja, cobro y comprobante:** apertura y cierre de caja (X y Z), cobro con varios medios y vuelto, división de cuenta, descuentos y cortesías con clave, venta de mostrador y boleta o factura con su número.
- **Sección 6b, Facturación electrónica:** envío de los comprobantes a un PSE simulado, padrón de RUC, notas de crédito, panel de comprobantes, PDF y enlace por WhatsApp. Para que se envíen, el emisor tiene que estar en modo `SIMULADO` y el worker tiene que correr (ver «Facturación electrónica (6b)» en el README); sin eso, quedan «por enviar». El adaptador del PSE real todavía no existe: no se usa con clientes reales.
- **Sección 7a, Inventario (stock en la operación):** descuento de stock al enviar a cocina (porciones y unidades, con combos y modificadores ligados), bloqueo y agotado automático de porciones, cargas, ajustes y mermas, cierre del día con el barrido del worker, kardex y la pantalla Inventario de la PWA (ver «Inventario: stock en la operación (7a)» en el README). Con el módulo `INVENTARIO` activo en el plan de la sucursal; sin él, el comportamiento es el de antes de esta sección. Las compras, los proveedores, el costo promedio y las alertas de stock mínimo son de la 7b (ver la viñeta siguiente).
- **Sección 7b, Compras y costo promedio:** proveedores, ingreso de mercadería con su documento y su costo (en Caja, para el Cajero, y en Inventario), anulación de un ingreso, costo promedio en el stock y el kardex, y stock mínimo con alertas en la lista de Alertas y en el aviso del inicio de Supervisor y Administrador (ver «Inventario: compras y costo promedio (7b)» en el README). Con el módulo `INVENTARIO` activo en el plan de la sucursal.
- **Sección 8a y 8b, Para llevar y delivery:** pedido web (confirmación, vencimiento a los 30 minutos, protección contra pedidos falsos) y pedido por teléfono, bandeja con aviso sonoro, costo de envío, ticket del pedido, comanda marcada "DELIVERY"/"PARA LLEVAR", mensajes al cliente por WhatsApp, clientes con consentimiento y bloqueo del cierre Z con pedidos pendientes; y, desde la carta web (`apps/web`), que el cliente arme su propio pedido sin hablar con nadie: carrito, mínimo de pedido, formulario de datos, envío idempotente, confirmación por WhatsApp y una página que avisa cuando el local lo confirma (ver «Para llevar y delivery (8a y 8b)» en el README). Con el módulo `PEDIDOS_WEB` activo en el plan de la sucursal.

## 1. Lo que necesitas instalar

| Programa                                                          | Versión             | Para qué                                            |
| ----------------------------------------------------------------- | ------------------- | --------------------------------------------------- |
| [Git](https://git-scm.com/downloads)                              | cualquiera reciente | Descargar el código                                 |
| [Node.js](https://nodejs.org/)                                    | 22 o superior       | Correr la API y la app                              |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | cualquiera reciente | La base de datos PostgreSQL 16, con un solo comando |

pnpm no hace falta instalarlo aparte: viene con Node y se activa con `corepack` (paso 2).

Si prefieres no usar Docker, mira la sección 6, "Sin Docker".

Comprueba lo instalado en una terminal (en Windows, PowerShell o Git Bash):

```bash
git --version
node --version     # debe decir v22.x o superior
docker --version
```

Docker Desktop tiene que estar **abierto** (en marcha) antes del paso 3.

## 2. Descargar el código e instalar dependencias

```bash
git clone https://github.com/brayanAndy1996/restaurante.git
cd restaurante
git checkout main
corepack enable                     # activa pnpm con la versión del proyecto
pnpm install --frozen-lockfile      # instala las dependencias (tarda unos minutos la primera vez)
```

Si `corepack enable` falla por permisos, en Windows abre la terminal "como administrador". En Mac o
Linux, antepón `sudo`.

## 3. Preparar la base de datos y los datos de demostración

```bash
pnpm local:preparar
```

Este comando hace todo por ti:

1. Crea el archivo `.env` a partir de `.env.example`, con las variables de desarrollo, y `apps/web/.env.local` a partir de `apps/web/.env.example` (la carta web).
2. Levanta PostgreSQL 16 en Docker, en el **puerto 5433** para no chocar con otro PostgreSQL que
   tengas instalado.
3. Crea los roles y la base `restaurante`, y aplica las migraciones.
4. Carga los datos de demostración: un superadministrador y dos empresas con un usuario por rol.

Al final, **la terminal imprime los PIN** de los usuarios de demostración. Cópialos, porque solo se
muestran esta vez. Si los pierdes, mira la sección 7.

Puedes repetir el comando cuando quieras: no duplica nada.

## 4. Arrancar

```bash
pnpm dev
```

Arranca tres cosas:

- La **API** en http://localhost:3000. Para comprobarla, abre http://localhost:3000/health en el
  navegador; debe responder `ok`.
- La **app del personal** en http://localhost:5173.
- La **carta web** (la que ve el cliente al escanear el QR de su mesa) en http://localhost:3001. Lee la
  API de `apps/web/.env.local`, que `pnpm local:preparar` crea a partir de `apps/web/.env.example`
  (ver «Carta web y pedido desde la mesa» más abajo).

Para detener todo, `Ctrl + C` en esa terminal. La base de datos sigue en Docker y conserva los datos.

## 5. Probarlo

Abre http://localhost:5173. Es una app pensada para celular: en la computadora puedes verla en la
vista de celular del navegador (en Chrome, `F12` y luego el ícono del celular, o `Ctrl + Shift + M`).

### Usuarios de demostración

Todos empiezan con la contraseña temporal `Temporal-Demo-1`, y la app te pide cambiarla la primera
vez.

| Usuario            | Empresa  | Rol                                                |
| ------------------ | -------- | -------------------------------------------------- |
| `fogon.admin`      | El Fogón | Administrador                                      |
| `fogon.supervisor` | El Fogón | Supervisor                                         |
| `fogon.cajero`     | El Fogón | Cajero                                             |
| `fogon.mozo`       | El Fogón | Mozo                                               |
| `fogon.cocina`     | El Fogón | Cocina/Barra (con un horario de acceso de ejemplo) |
| `marea.admin`      | La Marea | Administrador                                      |
| `marea.cajero`     | La Marea | Cajero                                             |
| `marea.mozo`       | La Marea | Mozo                                               |

El panel de nuestro equipo (superadministrador) está en http://localhost:5173/plataforma/ingreso,
con el usuario `superadmin` y la contraseña `Superadmin-Demo-1`.

### Un recorrido sugerido

Para una versión paso a paso, con datos de ejemplo para cada pantalla y para qué sirve cada función,
mira [`docs/guia-de-uso/`](docs/guia-de-uso/README.md).

1. **Ingreso y PIN.** Entra como `fogon.admin`, cambia la contraseña y acepta que el equipo te
   recuerde. Cierra la sesión: la próxima vez basta el PIN.
2. **Otra persona en el mismo equipo.** Desde la pantalla de PIN, agrega a `fogon.mozo`. Luego cambia
   de usuario con el PIN, sin escribir contraseñas.
3. **Usuarios y acceso.** Como Administrador, en _Usuarios_, crea un trabajador, dale un rol y un
   horario, y revisa sus equipos recordados. En _Acceso_, cambia los minutos de cierre por
   inactividad, también el de Cocina y Barra.
4. **Carta.** Como Administrador:
   - crea las estaciones (por ejemplo, Cocina y Barra), las familias y algunos productos con foto;
   - arma un grupo de modificadores ("Término de la carne") y un combo;
   - cambia el precio de un producto solo en una sucursal.

   La base empieza **sin carta**, así que esto es lo primero que tienes que crear.

5. **Menú del día y agotados.** Como `fogon.cocina` (dentro de su horario) o como Administrador:
   - en _Disponibilidad_, arma el menú de hoy;
   - marca un plato como agotado y comprueba que aparece agotado en la carta.
6. **Clave de supervisor.** Cuando una acción pide la clave, el PIN de `fogon.supervisor` la
   autoriza, y queda registrado quién pidió y quién autorizó.
7. **Aislamiento.** Entra como `marea.admin`: no debe ver nada de El Fogón.
8. **Plataforma.** Como `superadmin`, crea una empresa nueva (su primer Administrador recibe un PIN
   que se muestra una sola vez) y abre una sesión de soporte, que queda auditada.

#### Salón y cocina (sección 3a)

Hazlo después del paso 4, porque la comanda necesita productos y estaciones.

1. **Mapa de mesas.** Como `fogon.admin`, en _Ajustes › Mapa de mesas_, crea una zona (por ejemplo, Salón) y tres mesas: toca una celda para crear una mesa y dale nombre, capacidad y forma.
2. **Abrir una mesa.** Entra como `fogon.mozo`. Si te pide la sucursal, elige _El Fogón · Miraflores_. En _Salón_, toca una mesa libre y ábrela con sus comensales.
3. **Comandar.** En la mesa, agrega un combo y un lomo en segundo tiempo, y pulsa _Enviar_.
4. **Ver la comanda en la cocina.** Abre otra ventana (otro navegador o una ventana privada) y entra a `/cocina` como `fogon.cocina`, o como otro usuario de Cocina/Barra. El horario de `fogon.cocina` es de ejemplo: de 11:00 a 23:00, hora de Lima; fuera de él no puede ingresar. La comanda aparece sin recargar.
5. **Marchar.** Vuelve al celular del mozo y pulsa _Marchar_ para mandar el segundo tiempo a la cocina.
6. **Marcar listo.** En la cocina, pasa cada línea a _Preparando_ y luego a _Listo_, o usa _Todo listo_. El mozo recibe el aviso en el salón.
7. **Pre-cuenta.** Pide la pre-cuenta: la mesa pasa a _Pre-cuenta_. Si después agregas otra adición, la pre-cuenta deja de valer y hay que pedir otra.
8. **Anular con la clave del supervisor.** Anula un ítem, o una parte de él (1 de 2 unidades). La app pide la clave de supervisor: ingresa el PIN de `fogon.supervisor`. Queda registrado quién pidió la anulación y quién la autorizó, y la cocina la ve.
9. **Mover y unir.** En la cuenta, usa _Mover la cuenta_ para llevarla a otra mesa libre, o _Unir mesas_ para juntar otra mesa a la cuenta.

Las fotos de la carta se guardan en la carpeta `archivos/` del proyecto.

#### Impresión sin un Android (sección 3b)

La app del puente (Android) llega en la entrega 3c. Mientras tanto puedes probar la impresión con un puente de mentira que corre en tu computadora y una impresora falsa que muestra los tickets en la consola.

1. **Crea la impresora apuntando al emulador.** Como `fogon.admin`, en _Ajustes › Impresión_, crea una impresora de red con host `127.0.0.1` y puerto `9100`. Elígela como destino de la estación Cocina (y, si quieres, como impresora de caja).
2. **Copia el texto del QR.** En _Ajustes › Impresión_, pulsa _Vincular puente_ y copia el texto del código (empieza con `restaurante-puente://vincular?…`). Sirve una sola vez y dura 10 minutos.
3. **Vincula el simulador.** En una terminal nueva, dentro de la carpeta del proyecto, pega el texto entre comillas:

   ```
   pnpm puente:simular --emulador --qr "restaurante-puente://vincular?api=…&t=vi.…"
   ```

   La consola dice que el puente está conectado y que espera trabajos. Déjala abierta.

4. **Ver los tickets.** Pide la _página de prueba_ de la impresora, o comanda como `fogon.mozo` (paso 3 de «Salón y cocina», sección 3a): el ticket aparece en la consola como texto, tal como saldría en el papel. Ctrl+C detiene el puente; para volver a conectarlo sin pedir otro código, corre `pnpm puente:simular --emulador`.

Si el texto del QR trae una dirección que tu computadora no alcanza, agrega `--api http://localhost:3000`. Más opciones: `pnpm puente:simular --ayuda`.

#### Carta web y pedido desde la mesa (sección 5b)

La carta web es otra aplicación (`apps/web`, Next.js) que corre en el **puerto 3001**. La ve el cliente del
restaurante en su propio celular, sin cuenta y sin instalar nada. Hazlo después del paso 4 de la carta, porque
necesita platos disponibles.

1. **Publica la carta.** Como `fogon.admin`, en _Ajustes › Carta web_, escribe el nombre que verán tus
   clientes, la dirección de tu carta (por ejemplo `el-fogon`) y la de la sucursal (por ejemplo
   `miraflores`), activa _Publicada_ y guarda. La carta queda en http://localhost:3001/el-fogon/miraflores.
2. **Crea las mesas y sus QR.** En _Ajustes › Mapa de mesas_ crea una zona y unas mesas, y abre _QR de las
   mesas_. Cada mesa tiene un código (22 caracteres): el QR lleva a `http://localhost:3001/m/<código>`.
   La pantalla no muestra esa dirección en texto: para abrirla en la computadora sin escanear el QR, usa el comando de `docs/guia-de-uso/07-carta-web-y-llamados.md`, paso 7.3.
3. **Haz de cliente.** Abre esa dirección de la mesa en el celular (o en la vista de celular del navegador).
   Toca un plato, elige sus opciones, mira _Tu pedido_ y pulsa _Enviar al mozo_. También puedes pulsar
   _Llamar al mozo_ o _Pedir la cuenta_. La pantalla dice con palabras qué pasó con tu llamado:
   _Avisamos al mozo_, _El mozo viene a tu mesa_, _El mozo tomó tu pedido_…
4. **Haz de mozo.** En otra ventana, entra como `fogon.mozo`: te llega el aviso al instante (con la PWA abierta). Ábrelo, _Atender_
   (si la mesa está libre, la abre con los comensales), ajusta lo que haga falta y _Pasar a la cuenta_. El
   cliente ve el cambio en su pantalla en unos 10 segundos. **Nada llega a cocina hasta que el mozo pulsa
   _Enviar_ en la cuenta.**

Para pedir para llevar o delivery desde la carta (sección 8b), `apps/web/.env.local` lleva además
`POLITICA_PRIVACIDAD_URL`: la dirección (`https://…`) de la política de privacidad, que es el enlace del
consentimiento en `/<empresa>/<sucursal>/pedido`. `apps/web/.env.example` ya trae una de ejemplo
(`http://localhost:3001/privacidad`). Next la lee en cada petición, no al construir. Sin ella (o con algo que no
sea `http` o `https`) la frase del consentimiento sale igual, sin enlace.

Para ver las fotos de los platos con `pnpm dev`, `apps/web/.env.local` debe llevar `IMAGENES_PERMITIR_IP_LOCAL=1`:
`pnpm local:preparar` la deja puesta al crear el archivo. Si lo copiaste a mano desde `apps/web/.env.example`, donde
va comentada, quita el `#`. Esa variable es **solo para desarrollo y pruebas**: en producción no se define, y la carta
web no construye ni arranca si vale 1 y sus direcciones públicas no son `localhost` ni `127.0.0.1`.

##### Con Docker (la imagen de la carta web)

Si quieres probar la imagen de Docker en vez del servidor de desarrollo, deja la API corriendo con `pnpm dev`
(o solo con `pnpm --filter @restaurante/api dev`) y, en otra terminal, desde la raíz del proyecto:

```bash
docker compose --profile web up -d --build web
```

La carta web queda en http://localhost:3001 (si el 3001 está ocupado, cambia `WEB_PUERTO_LOCAL` en `.env`).
Con Docker, `POLITICA_PRIVACIDAD_URL` se toma del `.env` de la raíz (está comentada en `.env.example`) y el contenedor
la lee al arrancar; si no la defines, el consentimiento de `/pedido` sale sin enlace.
El contenedor llega a la API de tu computadora por `host.docker.internal`; en Linux, Docker Compose ya lo
configura. Construir la imagen tarda unos minutos la primera vez. Para detenerla: `docker compose --profile web stop web`.
Con Docker, las fotos pueden no verse en la carta: el optimizador de imágenes corre dentro del contenedor y
`localhost:3000` no es tu computadora desde ahí. Para revisar las fotos usa el servidor de desarrollo.

#### Caja, cobro y comprobante (sección 6a)

Hazla después de «Salón y cocina» (sección 3a), porque cobrar necesita una mesa con comanda. La demostración no trae cajas, series ni tasa de IGV: las creas tú en los pasos 1 y 2. El recorrido completo, pantalla por pantalla, está en [`docs/guia-de-uso/06-caja-y-cobro.md`](docs/guia-de-uso/06-caja-y-cobro.md).

1. **Pon la tasa de IGV.** Como `fogon.admin`, en _Ajustes › Emisores_, elige el emisor «El Fogón Restaurante S.A.C.» (régimen General, el de Miraflores), toca _Agregar tasa_, escribe la fecha «Desde» (por ejemplo, `2026-01-01`) y la tasa, `18`, y pulsa _Guardar tasa_. Sin tasa no se cobra. El valor es de prueba: la tasa de tu negocio la confirma tu contador.
2. **Crea la caja y sus series.** En _Ajustes › Cajas_, toca _Agregar caja_, escribe el nombre (por ejemplo, «Caja 1») y, si tienes una impresora de la 3b, elígela en _Impresora de la caja_. En el mismo formulario, pon la serie de boleta `B001` y la de factura `F001`, con el _Primer número_ en 1, y pulsa _Crear caja_. Sin una serie de cada tipo, ese comprobante no se emite.
3. **Abre la caja.** Entra como `fogon.cajero` y ve a _Caja_. Elige «Caja 1», escribe el _Fondo inicial_ (por ejemplo, `200.00`) y pulsa _Abrir caja_. Si la impresora tiene gaveta, la gaveta se abre.
4. **Cobra una mesa.** Como `fogon.mozo`, abre una mesa y envía una comanda (paso 3 de «Salón y cocina»). Como `fogon.cajero`, abre la cuenta de la mesa o _Por cobrar_ en _Caja_, toca _Cobrar_ y elige _Boleta_. Escribe lo que recibes en efectivo (la app calcula el vuelto), toca _Agregar otro pago_ para sumar Yape o una tarjeta, con su número de operación, y confirma. La mesa queda libre y el ticket sale por la impresora, si hay una.
5. **Divide y descuenta (opcional).** En la cuenta, divide por _Por ítems_ o por _Partes iguales_. Un descuento pide la clave del supervisor: ingresa el PIN de `fogon.supervisor`, como en «Salón y cocina», paso 8.
6. **Venta de mostrador (opcional).** En _Caja_, toca _Vender en el mostrador_, arma el pedido y pulsa _Cobrar y enviar_. La comanda sale a cocina con su «Llamado N», que verás en la pantalla de cocina.
7. **Reporte X y cierre.** En _Caja_, _Reporte X_ muestra el turno sin cerrarlo. Para cerrar, toca _Cerrar caja_: cuenta cada medio sin ver lo esperado; si algo no cuadra, escribe el motivo de cada medio y pulsa _Cerrar con Z_. Si es el último turno de la sucursal y quedan cuentas abiertas, el cierre se bloquea y la pantalla las lista.
8. **Reimprime (opcional).** En un comprobante, _Imprimir otra vez_ saca una copia marcada REIMPRESIÓN. Si creaste la impresora de la 3b, los tickets salen en la consola del simulador (`pnpm puente:simular --emulador`).

#### Compras y costo promedio (sección 7b)

Puedes hacerla sin las secciones anteriores, pero necesitas la carta con un producto por unidades. La demostración trae el módulo `INVENTARIO` en el plan, pero **la carta empieza vacía**. Si tu base es de antes de la 7b, corre `pnpm local:preparar`: aplica las migraciones nuevas y no duplica datos. Las librerías `packages/dominio` y `packages/contratos` se usan desde su `dist`; después de cambiarlas, corre `pnpm build:compartidos`.

1. **Crea un producto por unidades.** Como `fogon.admin`, en _Carta_ crea un producto (por ejemplo, «Cerveza Pilsen») y elige el control _Por unidades_.
2. **Registra un ingreso.** Entra como `fogon.cajero` y abre _Caja_ › _Mercadería_; no hace falta turno abierto. Toca _Registrar ingreso_, elige el proveedor o crea uno con _Nuevo proveedor_, escribe el documento (por ejemplo, una factura con su número), la fecha, la cantidad (24) y el costo de la línea, y confirma. El resumen muestra el saldo nuevo.
3. **Mira el costo.** Entra como `fogon.supervisor` y ve a _Inventario_: _Stock_ muestra el costo promedio y el valor. En el kardex del producto, el ingreso aparece con su proveedor, su documento y su costo.
4. **Fija un mínimo y mira la alerta.** En el kardex del producto, toca _Fijar mínimo_ y escribe 30. Con 24 en stock, queda bajo su mínimo: aparece en _Alertas_ y en el aviso del inicio.
5. **Anula el ingreso (opcional).** Como `fogon.supervisor`, en _Mercadería_ abre el ingreso, toca _Anular ingreso_ y escribe el motivo. Sale la misma cantidad al costo de ese ingreso, y el documento queda libre para registrarse otra vez.
6. **Proveedores.** En _Inventario_ › _Proveedores_ puedes editar un proveedor o desactivarlo. Un proveedor inactivo no aparece al registrar un ingreso.
7. **Aislamiento.** Entra como `marea.admin`: no debe ver los proveedores ni los ingresos de El Fogón.

### Probar desde tu celular (opcional)

Tu celular tiene que estar en la misma red Wi-Fi que la computadora.

1. Averigua la IP de tu computadora en la red. En Windows: `ipconfig`, línea "Dirección IPv4". En
   Mac: `ipconfig getifaddr en0`. Por ejemplo, `192.168.1.20`.
2. En el archivo `.env`, cambia (o agrega) estas dos líneas con tu IP:

   ```
   ORIGENES_PERMITIDOS=http://localhost:5173,http://192.168.1.20:5173
   VITE_API_URL=http://192.168.1.20:3000
   ```

3. Para probar también la carta web desde el celular, en `apps/web/.env.local` pon tu IP en
   `NEXT_PUBLIC_API_URL=http://192.168.1.20:3000` y `CARTA_WEB_URL=http://192.168.1.20:3001`, y en `.env`
   la misma `CARTA_WEB_URL` (es la que llevan los QR). Quita `IMAGENES_PERMITIR_IP_LOCAL=1` de
   `apps/web/.env.local`: con una dirección que no es `localhost`, la carta web no construye ni arranca con esa
   variable. Sin ella, las fotos no se ven en el celular; para revisarlas, vuelve a `localhost` y pon otra vez la
   variable.
4. Vuelve a arrancar con `pnpm dev` y abre `http://192.168.1.20:5173` (el personal) o
   `http://192.168.1.20:3001/m/<código>` (la carta de una mesa) en el celular.

Si el firewall de la computadora pregunta, permite las conexiones de Node en la red privada. Sin
HTTPS, el celular no instala la app como aplicación, pero sí la puedes usar desde el navegador.

## 6. Sin Docker (con un PostgreSQL 16 propio)

Necesitas un usuario administrador de PostgreSQL que pueda crear roles y bases (por ejemplo, el
usuario `postgres`).

1. Copia `.env.example` a `.env`.
2. En `.env`, cambia el puerto `5433` por el de tu PostgreSQL (normalmente `5432`) en todas las URL,
   y pon la contraseña de tu usuario administrador en `DATABASE_ADMIN_URL`.
3. Copia `apps/web/.env.example` a `apps/web/.env.local` (`pnpm local:preparar` lo hace sola; sin él, la carta web falla con «Falta la variable API_URL_INTERNA»).
4. Ejecuta:

   ```bash
   pnpm db:preparar     # roles y base `restaurante`
   pnpm db:migrar       # tablas
   pnpm db:semilla      # datos de demostración (imprime los PIN)
   pnpm dev
   ```

## 7. Problemas frecuentes

| Problema                                                                                | Qué hacer                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker: command not found`, o `local:preparar` no conecta con Docker                   | Abre Docker Desktop y espera a que diga que está en marcha. Luego repite el comando                                                                                                                                              |
| El puerto 5433, 3000, 3001 o 5173 ya está en uso                                        | Cierra el programa que lo usa, o cambia el puerto en `.env`: para la base, `DB_PUERTO_LOCAL` y las URL (ver `.env.example`)                                                                                                      |
| `node --version` muestra una versión menor que 22                                       | Instala Node 22 o superior                                                                                                                                                                                                       |
| La carta web dice «Esta carta no está disponible»                                       | Revisa que la carta esté _Publicada_ en Ajustes › Carta web, que la dirección sea la misma de la URL (en minúsculas) y que, en el modo mesa, el QR sea el vigente: _Cambiar QR_ deja de servir el anterior                       |
| La carta web falla con «Falta la variable API_URL_INTERNA»                              | No existe `apps/web/.env.local`: corre `pnpm local:preparar` o copia `apps/web/.env.example` a `apps/web/.env.local`                                                                                                             |
| Las fotos de la carta web no se ven                                                     | Pon `IMAGENES_PERMITIR_IP_LOCAL=1` (sin `#`) en `apps/web/.env.local` y reinicia (solo desarrollo)                                                                                                                               |
| La app dice "No hay conexión con el servidor"                                           | Revisa que `pnpm dev` siga corriendo y que http://localhost:3000/health responda                                                                                                                                                 |
| Perdiste los PIN de demostración                                                        | Borra la base y vuelve a crearla: `docker compose down -v` y luego `pnpm local:preparar`                                                                                                                                         |
| La app muestra "useSesion debe usarse dentro de SesionProvider"                         | Pasa a veces tras recompilar los paquetes: detén `pnpm dev` y vuelve a arrancarlo                                                                                                                                                |
| La API no arranca: «DATABASE_TIEMPO_REAL_URL es obligatoria con TIEMPO_REAL=habilitado» | Tu `.env` es anterior a la sección 3a. Copia desde `.env.example` `DB_PASSWORD_TIEMPO_REAL`, `DATABASE_TIEMPO_REAL_URL` y `TIEMPO_REAL=habilitado`, y luego ejecuta `pnpm local:preparar` (crea el rol y aplica las migraciones) |
| El KDS o el salón no se actualizan solos                                                | Deja la pantalla en primer plano: en un iPad o una tableta, el navegador en segundo plano corta la conexión. Sin conexión, la pantalla se refresca cada 30 segundos                                                              |
| Una cuenta quedó bloqueada por 5 intentos fallidos                                      | Espera 15 minutos o, si es el superadministrador, `pnpm plataforma:superadmin desbloquear superadmin`                                                                                                                            |
| `pnpm puente:simular` dice «El código del QR no sirve»                                  | El código dura 10 minutos y sirve una sola vez; pedir otro invalida el anterior. Pide uno nuevo en Ajustes › Impresión y copia el texto completo, entre comillas.                                                                |
| `pnpm puente:simular` dice «La API no reconoce la credencial del puente»                | Se revocó esta vinculación, porque se vinculó otro puente en la sucursal o se revocó desde la app. Borra `.puente-simulador.json` y vincula con un código nuevo.                                                                 |
| La app dice «La impresora … no responde»                                                | Comprueba que `pnpm puente:simular --emulador` siga corriendo y que la impresora apunte a `127.0.0.1` y al puerto del emulador (9100 por defecto).                                                                               |
| Cobrar dice «Falta la tasa de IGV de la empresa»                                        | Agrégala en Ajustes › Emisores (_Agregar tasa_), con la fecha «Desde» que indique tu contador                                                                                                                                    |
| Cobrar dice «Esta caja no tiene una serie activa para este comprobante»                 | Pon la serie de ese tipo en la caja, en Ajustes › Cajas                                                                                                                                                                          |
| El cierre dice «Aún quedan cuentas abiertas»                                            | Cobra o anula esas cuentas antes de cerrar. El bloqueo solo aplica al último turno de la sucursal                                                                                                                                |
| No aparece Caja en el menú                                                              | Solo lo ven el Cajero, el Supervisor y el Administrador, y solo si el plan de la sucursal incluye el módulo Caja                                                                                                                 |

## 8. Empezar de cero

Para borrar la base de datos y los datos de demostración:

```bash
docker compose down -v
pnpm local:preparar
```

## 9. Comandos útiles

| Comando                                          | Qué hace                                                                                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                       | Arranca la API y la app                                                                                                      |
| `pnpm local:preparar`                            | Prepara la base en Docker con los datos de demostración                                                                      |
| `pnpm puente:simular --qr "…"`                   | Puente de impresión de mentira para probar la impresión sin Android (ver «Impresión sin un Android»)                         |
| `pnpm test`                                      | Corre todas las pruebas automáticas; tarda varios minutos (ver la sección "Pruebas" del `README.md`)                         |
| `pnpm --filter @restaurante/app e2e`             | Pruebas de punta a punta en el navegador (la primera vez: `pnpm --filter @restaurante/app exec playwright install chromium`) |
| `pnpm --filter @restaurante/web e2e`             | Pruebas de la carta web en el navegador, con una API falsa (carta, modo mesa, peso, accesibilidad y compatibilidad)          |
| `docker compose --profile web up -d --build web` | La carta web en Docker, en el puerto 3001                                                                                    |
| `docker compose stop`                            | Detiene PostgreSQL sin borrar los datos                                                                                      |
| `docker compose down -v`                         | Detiene PostgreSQL y borra la base                                                                                           |

El `README.md` tiene los detalles técnicos: variables de entorno, producción, PostgreSQL
administrado y la arquitectura.
