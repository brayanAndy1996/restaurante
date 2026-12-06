# Guía de uso con ejemplos: El Fogón, de cero a la primera mesa cobrada

Esta guía recorre todo lo que hoy existe en `main` (plataforma y acceso, carta, salón y cocina,
impresión, caja y cobro, carta web con pedidos desde la mesa, facturación electrónica en modo
simulado y pedidos para llevar y delivery, desde la carta web y por teléfono), con datos concretos para escribir y con
la explicación de **para qué sirve** cada cosa en un restaurante real.

Es más detallada que el recorrido de `DESPLIEGUE-LOCAL.md`, sección 5. Antes de empezar, el sistema
tiene que estar corriendo en tu computadora (ver `docs/aprendizaje/00-levantar-el-proyecto.md`).

## El caso de ejemplo

Usaremos la empresa de demostración **"Demo · Restaurante El Fogón"**, sucursal **"El Fogón ·
Miraflores"**. Vamos a dejarla lista para atender: personal, carta con modificadores y combos, mapa de
mesas, cocina, impresión, caja y carta web. Atenderemos la mesa 4 de principio a fin, hasta cobrarla.

## Orden recomendado

| Paso | Archivo                                                        | Qué haces                                                                                                                                      | Tiempo |
| ---- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1    | [01-acceso-y-usuarios.md](01-acceso-y-usuarios.md)             | Primer ingreso, PIN, equipos recordados, crear personal, horarios                                                                              | 20 min |
| 2    | [02-carta.md](02-carta.md)                                     | Estaciones, familias, productos, modificadores, combos, menú                                                                                   | 40 min |
| 3    | [03-salon-y-cocina.md](03-salon-y-cocina.md)                   | Mapa de mesas y una atención completa con la cocina                                                                                            | 30 min |
| 4    | [04-impresion.md](04-impresion.md)                             | Impresoras, destinos y el simulador de puente                                                                                                  | 20 min |
| 5    | [05-plataforma.md](05-plataforma.md)                           | Lo que hace nuestro equipo: empresas, suscripciones y soporte                                                                                  | 15 min |
| 6    | [06-caja-y-cobro.md](06-caja-y-cobro.md)                       | Caja: tasa, cajas y series, turno, cobro, descuentos, mostrador, X y Z                                                                         | 40 min |
| 7    | [07-carta-web-y-llamados.md](07-carta-web-y-llamados.md)       | Publicar la carta web, QR de las mesas y pedidos desde la mesa                                                                                 | 30 min |
| 8    | [08-facturacion-electronica.md](08-facturacion-electronica.md) | Envío a SUNAT (simulado), padrón de RUC, panel de comprobantes, notas de crédito, PDF y WhatsApp                                               | 40 min |
| 9    | [09-para-llevar-y-delivery.md](09-para-llevar-y-delivery.md)   | Configurar delivery, pedir desde la carta web (el cliente), bandeja de pedidos web, confirmar o rechazar, pedido por teléfono y cierre de caja | 40 min |

Los pasos 3 y 4 necesitan la carta del paso 2: la base de datos empieza **sin carta, sin mesas y sin
impresoras**.

El paso 6 necesita la carta del paso 2 y una mesa con comanda (paso 3). La caja empieza sin cajas, sin series y sin tasa de IGV: el capítulo las crea. El paso 7 necesita la carta y las mesas de los pasos 2 y 3. El paso 8 necesita la caja del paso 6 y una preparación única que el capítulo explica. El paso 9 necesita la carta web del paso 7 (publicada, con WhatsApp y horario) y la caja del paso 6.

## Datos de demostración que ya existen

Los crea `pnpm local:preparar`. Todos los usuarios empiezan con la contraseña temporal
`Temporal-Demo-1`. Los PIN se imprimieron en la terminal al final de ese comando: tenlos a mano.

| Usuario            | Persona      | Rol                                     | Sucursales              |
| ------------------ | ------------ | --------------------------------------- | ----------------------- |
| `fogon.admin`      | Marta Pérez  | Administrador                           | Todas las de El Fogón   |
| `fogon.supervisor` | Rosa Quispe  | Supervisor                              | Miraflores              |
| `fogon.cajero`     | Carlos Ramos | Cajero                                  | Miraflores              |
| `fogon.mozo`       | Lucía Torres | Mozo                                    | Miraflores y San Isidro |
| `fogon.cocina`     | Pedro Flores | Cocina/Barra, con horario 11:00 a 23:00 | Miraflores              |
| `marea.admin`      | Luis Vega    | Administrador                           | Las de La Marea         |
| `marea.cajero`     | Ana Huamán   | Cajero                                  | La Marea · Surquillo    |
| `marea.mozo`       | Jorge Salas  | Mozo                                    | La Marea · Surquillo    |

Sucursales de El Fogón: "El Fogón · Miraflores", "El Fogón · San Isidro" y "El Fogón · Kiosco
Barranco" (esta última con un RUC del Nuevo RUS). El superadministrador es `superadmin` con la
contraseña `Superadmin-Demo-1`.

## Qué ve cada rol en el menú

| Rol           | Menú                                 |
| ------------- | ------------------------------------ |
| Mozo          | Salón                                |
| Cajero        | Salón, Caja y Carta                  |
| Cocina/Barra  | Cocina y Disponibilidad              |
| Supervisor    | Salón, Caja, Cocina y Disponibilidad |
| Administrador | Salón, Caja, Cocina, Carta y Ajustes |

- **Caja** aparece solo si el plan de la sucursal incluye ese módulo (el plan base lo incluye).
- Para el Administrador, **Disponibilidad** está dentro de Cocina.
- Los **llamados** de los clientes no son un menú aparte: están en Salón, en el selector "Mesas" /
  "Llamados".
- **Ajustes** tiene las pestañas "Usuarios", "Acceso", "Mapa de mesas", "Impresión", "Carta web",
  "Cajas" y "Emisores".

## Consejos para practicar

- La app está pensada para celular. En Chrome, `F12` y luego `Ctrl + Shift + M` la muestra en tamaño
  de celular.
- Para ver a dos personas a la vez (el mozo y la cocina, por ejemplo), abre una **ventana privada**
  (`Ctrl + Shift + N`) o otro navegador: cada ventana tiene su propia sesión.
- `fogon.cocina` solo puede ingresar de 11:00 a 23:00, hora de Lima. Fuera de ese horario usa
  `fogon.supervisor` o `fogon.admin` para ver la cocina.
- Si quieres empezar de cero: `docker compose down -v` y `pnpm local:preparar`.
