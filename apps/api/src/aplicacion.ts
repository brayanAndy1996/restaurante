import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { INestApplication, LogLevel, Type } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import {
  cargarEntorno,
  exigirEntornoDeProduccion,
  exigirEntornoDelWorker,
  exigirEntornoDeTiempoReal,
} from './config/entorno';
import {
  AlmacenEnDisco,
  descartarCuerpoDeFotoAlResponder,
  type AlmacenArchivos,
  type AlmacenComprobantes,
} from './nucleo/archivos';
import type { ColaPse } from './nucleo/colas';
import type { ConectorPse } from './modulos/facturacion/pse';
import { rechazarSelloIlegible } from './modulos/facturacion/sello-ilegible';
import type { InventarioPuerto } from './modulos/pedidos';
import type { PublicadorEventos } from './nucleo/eventos';
import type { Reloj } from './nucleo/reloj';
import { LIMITE_CUERPO_BYTES, traducirErrorDeCuerpo } from './nucleo/errores/filtro-global-errores';
import {
  esRutaPublica,
  limitarCuerpoPublico,
  verificarCuerpoPublico,
  origenDe,
} from './nucleo/http/rutas-publicas';

export interface OpcionesAplicacion {
  /**
   * Controladores adicionales registrados en el módulo raíz. Pueden inyectar `ContextoEmpresa`,
   * `OperacionPlataforma`, `PlataformaEmpresasService`, `SucursalService`, etc.
   */
  controladoresExtra?: Type[];
  /** Registro de Nest; por defecto `false` con NODE_ENV=test y el normal en los demás casos. */
  logger?: false | LogLevel[];
  /**
   * Reloj de la API (`RELOJ`) del que toda regla de tiempo toma la hora; por defecto el del sistema.
   * Las pruebas pasan un `RelojManual` y lo mueven con `fijar` y `avanzar`.
   */
  reloj?: Reloj;
  /**
   * Publicador de eventos en tiempo real (`PUBLICADOR_EVENTOS`); por defecto el `PublicadorNulo`, que los
   * descarta hasta la sección 3. Las pruebas pasan un `PublicadorEnMemoria`.
   */
  publicadorEventos?: PublicadorEventos;
  /**
   * Almacén de archivos (`ALMACEN_ARCHIVOS`), por ejemplo el de las fotos de la carta. Las pruebas pasan un
   * `AlmacenEnMemoria`.
   */
  almacenArchivos?: AlmacenArchivos;
  /**
   * Puerto de inventario (`INVENTARIO`) que el envío y las anulaciones llaman dentro de su transacción: un objeto
   * (las pruebas pasan un `InventarioDePrueba`), `'real'` (el `InventarioService` de la historia 007) o, sin la
   * opción, el `InventarioNulo` con `NODE_ENV=test` (que no hace nada) y el real en los demás casos.
   */
  inventario?: InventarioPuerto | 'real';
  /**
   * Conector del PSE (`CONECTOR_PSE`, historia 006 6b): reemplaza el conector para todos los modos de los emisores
   * (`SIMULADO` y `REAL`). Por defecto un `SimuladorPse`. Las pruebas pasan uno propio para fijar sus reglas.
   */
  pse?: ConectorPse;
  /**
   * Cola de envíos al PSE (`COLA_PSE`). Por defecto, con `NODE_ENV=test` o sin `DATABASE_COLAS_URL`, la cola en memoria,
   * que guarda los trabajos sin procesarlos (criterio 137). Las pruebas pasan una `ColaEnMemoria` para inspeccionarla.
   */
  colaPse?: ColaPse;
  /** Almacén privado de comprobantes (`ALMACEN_COMPROBANTES`: XML, CDR y PDF); por defecto el del entorno. */
  almacenComprobantes?: AlmacenComprobantes;
  /**
   * Socket.IO (`/tiempo-real`): `habilitado` lo enciende o apaga; por defecto lo decide `TIEMPO_REAL` del
   * entorno (apagado con `NODE_ENV=test`). Las pruebas de tiempo real lo habilitan y escuchan un puerto con
   * `app.listen(0)`.
   */
  tiempoReal?: { habilitado: boolean };
}

/**
 * Construye la aplicación Nest completa (filtro global de errores, interceptor global de contexto
 * de empresa y los módulos) y la deja inicializada, sin escuchar ningún puerto: lista para
 * `supertest(app.getHttpServer())`. Quien la llama debe cerrarla con `await app.close()`.
 *
 * La configuración se lee de `process.env` en cada llamada, así que se pueden crear aplicaciones
 * distintas en el mismo proceso cambiando las variables. Rechaza (con `EntornoInvalidoError`) un
 * entorno inválido, por ejemplo `EMPRESA_POR_HEADER=habilitado` con `NODE_ENV=production`.
 */
export async function crearAplicacion(
  opciones: OpcionesAplicacion = {},
): Promise<INestApplication> {
  const entorno = cargarEntorno(process.env); // falla antes de construir nada
  exigirEntornoDeProduccion(entorno); // en producción exige PIN_PEPPER y ORIGENES_PERMITIDOS
  const tiempoRealHabilitado =
    opciones.tiempoReal?.habilitado ?? entorno.TIEMPO_REAL === 'habilitado';
  exigirEntornoDeTiempoReal(entorno, tiempoRealHabilitado); // con el tiempo real exige DATABASE_TIEMPO_REAL_URL
  // `WORKER=habilitado` (nunca con NODE_ENV=test): la API trabaja los envíos al PSE y necesita las conexiones del worker.
  const workerEnLaApi = entorno.WORKER === 'habilitado';
  if (workerEnLaApi) exigirEntornoDelWorker(entorno);
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.registrar({
      controladoresExtra: opciones.controladoresExtra,
      reloj: opciones.reloj,
      publicadorEventos: opciones.publicadorEventos,
      almacenArchivos: opciones.almacenArchivos,
      inventario: opciones.inventario,
      pse: opciones.pse,
      colaPse: opciones.colaPse,
      almacenComprobantes: opciones.almacenComprobantes,
      tiempoReal: { habilitado: tiempoRealHabilitado },
      worker: { autoIniciar: workerEnLaApi, mantenimientoDeCola: workerEnLaApi },
    }),
    {
      // En pruebas se silencia el registro de Nest; los errores de arranque se propagan como excepción.
      // `abortOnError: false` evita que Nest llame a process.abort() y tumbe el proceso de pruebas.
      logger: opciones.logger ?? (entorno.NODE_ENV === 'test' ? false : ['error', 'warn', 'log']),
      abortOnError: false,
      // Los analizadores de cuerpo se registran abajo con el límite explícito (criterio 40b).
      bodyParser: false,
    },
  );
  // Sin la URL de la carta web no hay QR de mesas ni enlaces de la carta (005): la API arranca igual y las rutas de
  // QR responden 503 `CONFIGURACION_INCOMPLETA`.
  if (entorno.NODE_ENV === 'production' && entorno.CARTA_WEB_URL === undefined) {
    new Logger('Aplicacion').warn(
      'CARTA_WEB_URL no está configurada: los QR de las mesas y los enlaces de la carta web no están disponibles',
    );
  }
  // CORS por ruta (historia 005, criterio 16). Las rutas con sesión aceptan solo los orígenes de la PWA
  // (`ORIGENES_PERMITIDOS`), sin cookies: la autenticación va en `Authorization` y en `X-Equipo` (historia 002). Con
  // la lista vacía (solo en pruebas) no se permite ningún origen de navegador. Las rutas públicas `/publico/*`
  // aceptan además el origen de la carta web (`CARTA_WEB_URL`), solo con `GET`, `POST` y `OPTIONS` y las cabeceras
  // `Content-Type` e `If-None-Match`, también sin credenciales: el origen de la carta no recibe permiso en ninguna
  // otra ruta.
  const origenCartaWeb = origenDe(entorno.CARTA_WEB_URL);
  const opcionesCorsPublicas: CorsOptions = {
    origin:
      origenCartaWeb === undefined
        ? entorno.ORIGENES_PERMITIDOS
        : [...entorno.ORIGENES_PERMITIDOS, origenCartaWeb],
    credentials: false,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'If-None-Match'],
    exposedHeaders: ['ETag', 'Retry-After'],
    maxAge: 600,
  };
  const opcionesCorsConSesion: CorsOptions = {
    origin: entorno.ORIGENES_PERMITIDOS,
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Equipo',
      'X-Actividad',
      'X-Autorizacion',
      'Idempotency-Key',
      'If-None-Match',
    ],
    exposedHeaders: ['Retry-After', 'Date', 'ETag', 'Content-Disposition'],
    maxAge: 600,
  };
  app.enableCors(
    (peticion: { url?: string }, devolver: (e: Error | null, o: CorsOptions) => void) => {
      devolver(null, esRutaPublica(peticion.url) ? opcionesCorsPublicas : opcionesCorsConSesion);
    },
  );
  // Un sello de enlace que no se puede ni decodificar es el mismo 404 que uno alterado (criterio 160 de 006).
  app.use('/publico/comprobantes', rechazarSelloIlegible());
  // Un `POST` público de más de 16 KB responde 413 sin leer el cuerpo ni consultar la base (criterio 17).
  app.use(limitarCuerpoPublico());
  // La foto de un producto y el logo de la carta web (005) son las únicas rutas con cuerpo binario, con su propio
  // límite de 1 MB (historia 003). El
  // controlador lee ese cuerpo después del guard y del permiso (401 y 403 van antes que el 413); aquí solo se
  // asegura que, si se responde sin leerlo, lo que falte por llegar se descarte.
  app.use(descartarCuerpoDeFotoAlResponder());
  // Un cuerpo mayor a 100 KB responde 413 CUERPO_DEMASIADO_GRANDE (lo traduce el filtro global).
  // Los `POST` públicos se miden además con los bytes recibidos (`verify`, también con cuerpo por partes): más de
  // 16 KB responde 413 (criterio 17).
  app.useBodyParser('json', { limit: LIMITE_CUERPO_BYTES, verify: verificarCuerpoPublico });
  app.useBodyParser('urlencoded', {
    limit: LIMITE_CUERPO_BYTES,
    extended: true,
    verify: verificarCuerpoPublico,
  });
  // Un JSON mal formado responde 400 DATOS_INVALIDOS con un mensaje fijo, no el del analizador (40c).
  app.use(
    (error: unknown, _peticion: unknown, _respuesta: unknown, siguiente: (e?: unknown) => void) =>
      siguiente(traducirErrorDeCuerpo(error)),
  );
  // Solo en desarrollo y con el almacén en disco, la API sirve las fotos en `/archivos/*` con un servidor
  // estático de Express montado fuera del enrutador de Nest (no es una ruta de Nest). Nunca en otro entorno.
  if (
    entorno.NODE_ENV === 'development' &&
    entorno.ARCHIVOS_DRIVER === 'disco' &&
    opciones.almacenArchivos === undefined
  ) {
    app.useStaticAssets(new AlmacenEnDisco(entorno.ARCHIVOS_DIRECTORIO, '').directorio(), {
      prefix: '/archivos',
      index: false,
      dotfiles: 'ignore',
      setHeaders: (respuesta) => {
        respuesta.setHeader('X-Content-Type-Options', 'nosniff');
        respuesta.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    });
  }
  try {
    await app.init();
  } catch (error) {
    // Arranque rechazado (por ejemplo, un rol privilegiado): se cierran los pools que ya se crearon.
    await app.close().catch(() => undefined);
    throw error;
  }
  return app;
}
