import { Inject, Injectable } from '@nestjs/common';
import type {
  CondicionesInternas,
  DeliverySucursalEntrada,
  DeliverySucursalRespuesta,
  PlantillasEntrada,
  PlantillasRespuesta,
} from '@restaurante/contratos';
import {
  FORMAS_PAGO_PEDIDO,
  PLANTILLAS_POR_DEFECTO,
  TIPOS_PLANTILLA,
  modalidadesDisponibles,
  sumarMontos,
  type ConfigDeliveryParaAceptar,
  type FaltanteDelivery,
  type FormaPagoPedido,
  type ModoCostoEnvio,
  type TipoPlantilla,
} from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { AuditoriaService } from '../auditoria';
import { CartaConsultaService } from '../carta';
import { CartaWebConsultaService } from '../carta-web';
import { SucursalesConsultaService, SuscripcionService } from '../plataforma';
import { SesionActual } from '../seguridad';
import { claveDeDistrito } from './claves';
import { datosInvalidos, noEncontrado, referenciaInvalida } from './errores-delivery';

/** El módulo del plan del que depende todo el delivery (pregunta 18). */
const MODULO_PEDIDOS_WEB = 'PEDIDOS_WEB';

interface FilaDelivery {
  id: string;
  recibe_pedidos_web: boolean;
  recojo: boolean;
  envio: boolean;
  modo_costo_envio: ModoCostoEnvio;
  costo_envio_fijo: string | null;
  pedido_minimo: string | null;
  formas_pago: FormaPagoPedido[];
  producto_envio_id: string | null;
  tiempo_estimado_minutos: number | null;
}

/** Una tarifa por distrito tal como se guarda y se devuelve. */
interface Tarifa {
  nombre: string;
  costo: string;
}

/** La configuración de delivery de una sucursal, con lo que no se guardó en sus valores por defecto (criterio 1). */
export interface ConfiguracionDelivery {
  sucursalId: string;
  recibePedidosWeb: boolean;
  recojo: boolean;
  envio: boolean;
  costoEnvio: { modo: ModoCostoEnvio; fijo: string | null; distritos: Tarifa[] };
  pedidoMinimo: string | null;
  formasPago: FormaPagoPedido[];
  /** Lo que se guardó: puede ser un producto que dejó de servir. Ver `productoEnvio`. */
  productoEnvioId: string | null;
  /** El producto de envío si todavía sirve (activo, simple, sin estación ni control de stock); si no, `null`. */
  productoEnvio: { id: string; nombre: string } | null;
  tiempoEstimadoMinutos: number | null;
}

/** Lo que vale una sucursal sin fila guardada (criterio 1). */
const POR_DEFECTO = {
  recibePedidosWeb: false,
  recojo: true,
  envio: false,
  costoEnvio: { modo: 'A_COORDINAR' as ModoCostoEnvio, fijo: null, distritos: [] },
  pedidoMinimo: null,
  formasPago: [...FORMAS_PAGO_PEDIDO] as FormaPagoPedido[],
  productoEnvioId: null,
  tiempoEstimadoMinutos: null,
};

/** Un monto de texto con 2 decimales (`"5"` y `"5.5"` pasan a `"5.00"` y `"5.50"`). */
const dos = (monto: string): string => sumarMontos([monto]);

/** El mismo contenido, sin importar el orden de las claves de los objetos. */
const igual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Configuración de delivery de una sucursal y mensajes de la empresa (historia 008, criterios 1 a 5). Dueño de
 * `delivery_sucursal`, `tarifa_envio` y `plantilla_mensaje`. Corre dentro de la transacción de la petición.
 *
 * Sin fila guardada, la sucursal vale los valores por defecto del criterio 1 y no se crea una fila hasta que el
 * Administrador guarda algo distinto. Cada cambio deja una fila de auditoría con el antes y el después; repetir lo mismo
 * no deja ninguna. Los guardados de la misma sucursal (o de los mensajes de la empresa) se turnan con un cerrojo de la
 * transacción, para que el "antes" de la auditoría sea exacto.
 */
@Injectable()
export class DeliveryConfiguracionService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(CartaConsultaService) private readonly carta: CartaConsultaService,
    @Inject(CartaWebConsultaService) private readonly cartaWeb: CartaWebConsultaService,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
    @Inject(SesionActual) private readonly sesion: SesionActual,
  ) {}

  // ---- Configuración de una sucursal (criterios 1, 2 y 4) --------------------------------------

  /** `GET /sucursales/:sucursalId/delivery` (criterio 1): 404 si la sucursal no existe o es de otra empresa. */
  async obtener(sucursalId: string): Promise<DeliverySucursalRespuesta> {
    const contacto = await this.sucursales.contactoPublico(sucursalId);
    if (contacto === null) throw noEncontrado('La sucursal');
    const config = await this.configuracion(sucursalId);
    return this.aRespuesta(config, await this.faltantes(config, contacto));
  }

  /**
   * `PUT /sucursales/:sucursalId/delivery` (criterio 2). Orden de los rechazos: 400 de forma (el esquema), 404 de la
   * sucursal, 422 `REFERENCIA_INVALIDA` del producto de envío, 422 `DATOS_INVALIDOS` si falta el producto con un costo que
   * puede ser mayor que cero o si no queda ninguna modalidad. Un guardado sin cambios responde 200 sin fila de auditoría.
   */
  async guardar(
    sucursalId: string,
    entrada: DeliverySucursalEntrada,
  ): Promise<DeliverySucursalRespuesta> {
    const contacto = await this.sucursales.contactoPublico(sucursalId);
    if (contacto === null) throw noEncontrado('La sucursal');
    this.validarEntrada(entrada, await this.productoValido(entrada.productoEnvioId));

    await this.cerrojo(`delivery:${sucursalId}`);
    const antes = await this.configuracion(sucursalId, true);
    const despues = {
      recibePedidosWeb: entrada.recibePedidosWeb,
      recojo: entrada.recojo,
      envio: entrada.envio,
      costoEnvio: {
        modo: entrada.costoEnvio.modo,
        fijo: entrada.costoEnvio.fijo === null ? null : dos(entrada.costoEnvio.fijo),
        distritos: entrada.costoEnvio.distritos.map((d) => ({
          nombre: d.nombre,
          costo: dos(d.costo),
        })),
      },
      pedidoMinimo: entrada.pedidoMinimo === null ? null : dos(entrada.pedidoMinimo),
      formasPago: [...entrada.formasPago],
      productoEnvioId: entrada.productoEnvioId,
      tiempoEstimadoMinutos: entrada.tiempoEstimadoMinutos,
    };

    const cambios: Record<string, { antes: unknown; despues: unknown }> = {};
    for (const campo of Object.keys(despues) as (keyof typeof despues)[]) {
      if (!igual(antes[campo], despues[campo])) {
        cambios[campo] = { antes: antes[campo], despues: despues[campo] };
      }
    }
    if (Object.keys(cambios).length > 0) {
      const id = await this.escribir(sucursalId, despues, 'costoEnvio' in cambios);
      await this.auditoria.registrar({
        accion: 'configurar_delivery_sucursal',
        entidad: 'delivery_sucursal',
        entidadId: id,
        sucursalId,
        detalle: { cambios },
      });
    }

    const producto =
      despues.productoEnvioId === null
        ? null
        : await this.carta.productoDeEnvio(despues.productoEnvioId);
    const config: ConfiguracionDelivery = {
      sucursalId,
      ...despues,
      productoEnvio: producto,
    };
    return this.aRespuesta(config, await this.faltantes(config, contacto));
  }

  /**
   * La configuración de la sucursal tal como la usan las reglas de aceptación (criterio 8): lo guardado o los valores por
   * defecto. Es la lectura que usan el pedido web, el teléfono y la confirmación; el 404 de una sucursal ajena lo da
   * quien la llama (por `SucursalesConsultaService`).
   */
  async configuracion(sucursalId: string, bloquear = false): Promise<ConfiguracionDelivery> {
    const filas = await this.conexion.query<FilaDelivery>(
      `SELECT id, recibe_pedidos_web, recojo, envio, modo_costo_envio, costo_envio_fijo::text,
              pedido_minimo::text, formas_pago, producto_envio_id, tiempo_estimado_minutos
         FROM delivery_sucursal WHERE sucursal_id = $1${bloquear ? ' FOR UPDATE' : ''}`,
      { bind: [sucursalId], type: QueryTypes.SELECT },
    );
    const fila = filas[0];
    if (fila === undefined) {
      return { sucursalId, ...POR_DEFECTO, productoEnvio: null };
    }
    const distritos =
      fila.modo_costo_envio === 'POR_DISTRITO'
        ? await this.conexion.query<Tarifa>(
            `SELECT distrito AS nombre, costo::text AS costo FROM tarifa_envio
              WHERE sucursal_id = $1 ORDER BY creado_en, distrito_normalizado`,
            { bind: [sucursalId], type: QueryTypes.SELECT },
          )
        : [];
    const producto =
      fila.producto_envio_id === null
        ? null
        : await this.carta.productoDeEnvio(fila.producto_envio_id);
    return {
      sucursalId,
      recibePedidosWeb: fila.recibe_pedidos_web,
      recojo: fila.recojo,
      envio: fila.envio,
      costoEnvio: { modo: fila.modo_costo_envio, fijo: fila.costo_envio_fijo, distritos },
      pedidoMinimo: fila.pedido_minimo,
      formasPago: fila.formas_pago,
      productoEnvioId: fila.producto_envio_id,
      productoEnvio: producto,
      tiempoEstimadoMinutos: fila.tiempo_estimado_minutos,
    };
  }

  /**
   * La parte de la configuración que usa `aceptaPedidosWeb`, con el producto de envío en `null` si ya no sirve: un
   * producto desactivado no deja entrar un delivery que podría costar más que cero (criterios 8 y 39).
   */
  paraAceptar(config: ConfiguracionDelivery): ConfigDeliveryParaAceptar {
    return {
      recibePedidosWeb: config.recibePedidosWeb,
      recojo: config.recojo,
      envio: config.envio,
      costoEnvio: config.costoEnvio,
      productoEnvioId: config.productoEnvio?.id ?? null,
    };
  }

  /** `GET /delivery/condiciones` (criterio 4): las condiciones de la sucursal activa para la PWA. */
  async condiciones(): Promise<CondicionesInternas> {
    const sucursalId = this.sesion.sucursalActiva();
    const config = await this.configuracion(sucursalId);
    return {
      sucursalId,
      recojo: config.recojo,
      envio: config.envio,
      costoEnvio: config.costoEnvio,
      pedidoMinimo: config.pedidoMinimo,
      formasPago: config.formasPago,
      tiempoEstimadoMinutos: config.tiempoEstimadoMinutos,
      productoEnvioConfigurado: config.productoEnvio !== null,
    };
  }

  // ---- Mensajes de la empresa (criterio 3) -----------------------------------------------------

  /** `GET /delivery/mensajes` (criterio 3): los cuatro tipos, con el texto de la empresa o el de por defecto. */
  async plantillas(): Promise<PlantillasRespuesta> {
    const guardadas = await this.plantillasGuardadas(false);
    return {
      plantillas: TIPOS_PLANTILLA.map((tipo) => {
        const texto = guardadas.get(tipo);
        return {
          tipo,
          texto: texto ?? PLANTILLAS_POR_DEFECTO[tipo],
          porDefecto: texto === undefined,
        };
      }),
    };
  }

  /**
   * `PUT /delivery/mensajes` (criterio 3): cambia las plantillas que vienen (`null` vuelve al texto por defecto) y deja
   * la fila `configurar_mensajes_delivery` con el antes y el después si algo cambió.
   */
  async guardarPlantillas(entrada: PlantillasEntrada): Promise<PlantillasRespuesta> {
    await this.cerrojo('delivery-mensajes');
    const guardadas = await this.plantillasGuardadas(true);
    const ahora = this.reloj.ahora();
    const cambios: {
      tipo: TipoPlantilla;
      antes: { texto: string; porDefecto: boolean };
      despues: { texto: string; porDefecto: boolean };
    }[] = [];
    for (const { tipo, texto } of entrada.plantillas) {
      const actual = guardadas.get(tipo);
      if (texto === null) {
        if (actual === undefined) continue;
        await this.conexion.query('DELETE FROM plantilla_mensaje WHERE tipo = $1', {
          bind: [tipo],
          type: QueryTypes.DELETE,
        });
      } else {
        if (actual === texto) continue;
        await this.conexion.query(
          `INSERT INTO plantilla_mensaje (empresa_id, tipo, texto, creado_en, actualizado_en)
           VALUES ($1, $2, $3, $4, $4)
           ON CONFLICT (empresa_id, tipo)
           DO UPDATE SET texto = EXCLUDED.texto, actualizado_en = EXCLUDED.actualizado_en`,
          { bind: [this.contexto.empresaActual(), tipo, texto, ahora], type: QueryTypes.INSERT },
        );
      }
      cambios.push({
        tipo,
        antes: { texto: actual ?? PLANTILLAS_POR_DEFECTO[tipo], porDefecto: actual === undefined },
        despues: {
          texto: texto ?? PLANTILLAS_POR_DEFECTO[tipo],
          porDefecto: texto === null,
        },
      });
    }
    if (cambios.length > 0) {
      await this.auditoria.registrar({
        accion: 'configurar_mensajes_delivery',
        entidad: 'plantilla_mensaje',
        detalle: { cambios },
      });
    }
    return this.plantillas();
  }

  // ---- Apoyo -----------------------------------------------------------------------------------

  /** Los textos que la empresa cambió, por tipo. */
  private async plantillasGuardadas(bloquear: boolean): Promise<Map<TipoPlantilla, string>> {
    const filas = await this.conexion.query<{ tipo: TipoPlantilla; texto: string }>(
      `SELECT tipo, texto FROM plantilla_mensaje${bloquear ? ' FOR UPDATE' : ''}`,
      { type: QueryTypes.SELECT },
    );
    return new Map(filas.map((f) => [f.tipo, f.texto]));
  }

  /** Cerrojo de la transacción: los guardados de la misma clave se turnan. */
  private async cerrojo(clave: string): Promise<void> {
    await this.conexion.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', {
      bind: [`${this.contexto.empresaActual()}:${clave}`],
      type: QueryTypes.SELECT,
    });
  }

  /** El producto de envío si sirve; `null` si no se pidió ninguno. 422 si se pidió uno que no sirve. */
  private async productoValido(
    productoEnvioId: string | null,
  ): Promise<{ id: string; nombre: string } | null> {
    if (productoEnvioId === null) return null;
    const producto = await this.carta.productoDeEnvio(productoEnvioId);
    if (producto === null) {
      throw referenciaInvalida([
        {
          campo: 'productoEnvioId',
          mensaje: 'Elige un producto activo, simple, sin estación y sin control de stock',
        },
      ]);
    }
    return producto;
  }

  /** Las reglas entre campos del criterio 2 que el esquema no ve. */
  private validarEntrada(entrada: DeliverySucursalEntrada, producto: { id: string } | null): void {
    const sinProducto = modalidadesDisponibles({
      recibePedidosWeb: entrada.recibePedidosWeb,
      recojo: entrada.recojo,
      envio: entrada.envio,
      costoEnvio: entrada.costoEnvio,
      productoEnvioId: null,
    });
    // Con el envío encendido y un costo que puede ser mayor que cero, el envío solo está disponible con producto.
    if (entrada.envio && !sinProducto.envio && producto === null) {
      throw datosInvalidos('Elige el producto con el que se cobra el envío', [
        {
          campo: 'productoEnvioId',
          mensaje: 'Elige el producto con el que se cobra el envío',
        },
      ]);
    }
    if (entrada.recibePedidosWeb && !entrada.recojo && !entrada.envio) {
      throw datosInvalidos('Para recibir pedidos por la web enciende el recojo o el delivery', [
        {
          campo: 'recojo',
          mensaje: 'Para recibir pedidos por la web enciende el recojo o el delivery',
        },
      ]);
    }
  }

  /** Inserta o actualiza la fila de la sucursal y, si cambió el costo de envío, reemplaza su lista de distritos. */
  private async escribir(
    sucursalId: string,
    datos: {
      recibePedidosWeb: boolean;
      recojo: boolean;
      envio: boolean;
      costoEnvio: { modo: ModoCostoEnvio; fijo: string | null; distritos: Tarifa[] };
      pedidoMinimo: string | null;
      formasPago: FormaPagoPedido[];
      productoEnvioId: string | null;
      tiempoEstimadoMinutos: number | null;
    },
    cambioElCosto: boolean,
  ): Promise<string> {
    const ahora = this.reloj.ahora();
    const empresaId = this.contexto.empresaActual();
    const filas = await this.conexion.query<{ id: string }>(
      `INSERT INTO delivery_sucursal
         (empresa_id, sucursal_id, recibe_pedidos_web, recojo, envio, modo_costo_envio, costo_envio_fijo,
          pedido_minimo, formas_pago, producto_envio_id, tiempo_estimado_minutos, creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10, $11, $12, $12)
       ON CONFLICT (empresa_id, sucursal_id) DO UPDATE SET
         recibe_pedidos_web = EXCLUDED.recibe_pedidos_web, recojo = EXCLUDED.recojo,
         envio = EXCLUDED.envio, modo_costo_envio = EXCLUDED.modo_costo_envio,
         costo_envio_fijo = EXCLUDED.costo_envio_fijo, pedido_minimo = EXCLUDED.pedido_minimo,
         formas_pago = EXCLUDED.formas_pago, producto_envio_id = EXCLUDED.producto_envio_id,
         tiempo_estimado_minutos = EXCLUDED.tiempo_estimado_minutos,
         actualizado_en = EXCLUDED.actualizado_en
       RETURNING id`,
      {
        bind: [
          empresaId,
          sucursalId,
          datos.recibePedidosWeb,
          datos.recojo,
          datos.envio,
          datos.costoEnvio.modo,
          datos.costoEnvio.fijo,
          datos.pedidoMinimo,
          datos.formasPago,
          datos.productoEnvioId,
          datos.tiempoEstimadoMinutos,
          ahora,
        ],
        type: QueryTypes.SELECT,
      },
    );
    if (cambioElCosto) {
      await this.conexion.query('DELETE FROM tarifa_envio WHERE sucursal_id = $1', {
        bind: [sucursalId],
        type: QueryTypes.DELETE,
      });
      // El orden de la lista se conserva con la hora de creación (un milisegundo de diferencia por distrito).
      for (const [indice, distrito] of datos.costoEnvio.distritos.entries()) {
        await this.conexion.query(
          `INSERT INTO tarifa_envio
             (empresa_id, sucursal_id, distrito, distrito_normalizado, costo, creado_en, actualizado_en)
           VALUES ($1, $2, $3, $4, $5, $6, $6)`,
          {
            bind: [
              empresaId,
              sucursalId,
              distrito.nombre,
              claveDeDistrito(distrito.nombre),
              distrito.costo,
              new Date(ahora.getTime() + indice),
            ],
            type: QueryTypes.INSERT,
          },
        );
      }
    }
    return filas[0]!.id;
  }

  /**
   * Lo que impide recibir pedidos web, en el orden del criterio 1: carta sin publicar, módulo fuera del plan, sin WhatsApp,
   * sin horario, ninguna modalidad disponible y el envío encendido sin un producto de envío que sirva (pregunta 16).
   */
  private async faltantes(
    config: ConfiguracionDelivery,
    contacto: { whatsapp: string | null; horario: readonly unknown[] },
  ): Promise<FaltanteDelivery[]> {
    const faltantes: FaltanteDelivery[] = [];
    if ((await this.cartaWeb.sucursalPublicada(config.sucursalId)) === null) {
      faltantes.push('CARTA_NO_PUBLICADA');
    }
    const modulos: readonly string[] = await this.suscripciones.modulosDeSucursal(
      config.sucursalId,
    );
    if (!modulos.includes(MODULO_PEDIDOS_WEB)) faltantes.push('MODULO_NO_INCLUIDO');
    if (contacto.whatsapp === null) faltantes.push('WHATSAPP');
    if (contacto.horario.length === 0) faltantes.push('HORARIO');
    const disponibles = modalidadesDisponibles(this.paraAceptar(config));
    if (!disponibles.recojo && !disponibles.envio) faltantes.push('MODALIDAD');
    if (config.envio && !disponibles.envio) faltantes.push('PRODUCTO_ENVIO');
    return faltantes;
  }

  private aRespuesta(
    config: ConfiguracionDelivery,
    faltantes: FaltanteDelivery[],
  ): DeliverySucursalRespuesta {
    return {
      sucursalId: config.sucursalId,
      recibePedidosWeb: config.recibePedidosWeb,
      recojo: config.recojo,
      envio: config.envio,
      costoEnvio: config.costoEnvio,
      pedidoMinimo: config.pedidoMinimo,
      formasPago: config.formasPago,
      productoEnvio: config.productoEnvio,
      tiempoEstimadoMinutos: config.tiempoEstimadoMinutos,
      faltantes,
    };
  }
}
