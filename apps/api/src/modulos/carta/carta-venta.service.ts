import { Inject, Injectable } from '@nestjs/common';
import type { CartaSucursalRespuesta, LineaPreparada } from '@restaurante/contratos';
import {
  calcularLinea,
  diaOperativo,
  sumarMontos,
  type AfectacionIgv,
  type ProductoParaLinea,
} from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { ALMACEN_ARCHIVOS, type AlmacenArchivos } from '../../nucleo/archivos';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { SucursalesConsultaService } from '../plataforma';
import { armarProductoDeVenta, armarVista } from './armador-carta';
import { cargarCarta, type CartaCargada } from './cargador-carta';
import {
  ErrorProductoNoVendible,
  ErrorSeleccionInvalida,
  noEncontrado,
  productoEnvioNoConfigurado,
} from './errores-carta';
import { esUuid } from './util-carta';

/** Entrada de `CartaVentaService.prepararLinea` (criterio 52). */
export interface PrepararLineaEntrada {
  sucursalId: string;
  productoId: string;
  /** Ids de los modificadores elegidos, en cualquier orden. */
  modificadorIds: readonly string[];
  /** Entero de 1 a 999. */
  cantidad: number;
  /** Instante de la venta: define el día operativo (menú del día y agotados). */
  instante: Date;
}

/** Una línea para `CartaVentaService.prepararLineas`: lo mismo que `prepararLinea` sin la sucursal ni el instante. */
export type LineaParaPreparar = Pick<
  PrepararLineaEntrada,
  'productoId' | 'modificadorIds' | 'cantidad'
>;

/** El resultado de preparar una línea: la línea preparada o el error que `prepararLinea` habría lanzado. */
export type ResultadoPrepararLinea =
  { ok: true; linea: LineaPreparada } | { ok: false; error: unknown };

/**
 * Contrato de la carta para el comandero (sección 3) y la carta web (sección 5): la vista de una sucursal y el
 * armado de una línea de venta (criterios 47 a 52 y 58). Corre dentro de un contexto de empresa
 * (`ContextoEmpresa`), con o sin sesión: no usa el principal, así que sirve igual para un actor de sistema.
 * Solo lee; el precio sale de `packages/dominio` (`precioEfectivo` en la vista y `calcularLinea` en la línea).
 */
@Injectable()
export class CartaVentaService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(ALMACEN_ARCHIVOS) private readonly almacen: AlmacenArchivos,
  ) {}

  private urlFoto = (clave: string): string => this.almacen.urlPublica(clave);

  /**
   * Día operativo de la sucursal en `instante` con su hora de corte (calculado con el instante que llega, que
   * viene del reloj de la API, nunca con `now()` de la base). 404 si la sucursal no es de la empresa.
   */
  private async diaDe(sucursalId: string, instante: Date): Promise<string> {
    const horaCorte = esUuid(sucursalId) ? await this.sucursales.horaCorte(sucursalId) : null;
    if (horaCorte === null) throw noEncontrado('La sucursal');
    return diaOperativo(instante, horaCorte);
  }

  /**
   * La misma vista de `GET /carta/sucursal`, para cualquier sucursal de la empresa del contexto (criterio
   * 51). Seis consultas del cargador más la hora de corte de la sucursal, sin importar cuántos productos haya.
   */
  async cartaDeSucursal(sucursalId: string, instante: Date): Promise<CartaSucursalRespuesta> {
    const dia = await this.diaDe(sucursalId, instante);
    const carta = await cargarCarta(this.conexion, {
      sucursalId: sucursalId.toLowerCase(),
      diaOperativo: dia,
    });
    return armarVista(carta, this.urlFoto);
  }

  /**
   * El resultado de `prepararLinea` para cada línea, en el mismo orden, con **un solo cargador** (las consultas de
   * la carta restringidas a los productos de las líneas) en lugar de uno por línea (historia 005, plan "Costo de
   * `prepararLineas`"). Cada elemento es la línea preparada o el error que `prepararLinea` habría lanzado con esa
   * línea (`ErrorProductoNoVendible`, `ErrorSeleccionInvalida`, 404 o `RangeError` por la cantidad): quien llama
   * decide si es todo o nada. Una sucursal que no existe en la empresa lanza 404 para todo el lote. No escribe nada.
   */
  async prepararLineas(
    sucursalId: string,
    lineas: readonly LineaParaPreparar[],
    instante: Date,
  ): Promise<ResultadoPrepararLinea[]> {
    const dia = await this.diaDe(sucursalId, instante);
    if (lineas.length === 0) return [];
    const ids = [
      ...new Set(lineas.map((l) => l.productoId.toLowerCase()).filter((id) => esUuid(id))),
    ];
    const carta = await cargarCarta(this.conexion, {
      sucursalId: sucursalId.toLowerCase(),
      diaOperativo: dia,
      productoIds: ids,
    });
    return lineas.map((linea): ResultadoPrepararLinea => {
      try {
        return { ok: true, linea: this.armarLinea(carta, linea) };
      } catch (error) {
        return { ok: false, error };
      }
    });
  }

  /**
   * Toma el candado `FOR KEY SHARE` de todos los productos que las líneas pueden tocar, **antes** de leer la carta con
   * `prepararLinea` (historia 007, rondas 3 y 4 de ataque). Se determinan por estructura, sin mirar el tipo de control:
   * cada producto, los componentes de sus combos y menús, y los productos ligados por los modificadores de sus grupos (los
   * mismos que carga `cargarCarta`; puede ser un conjunto algo mayor al que elija la línea, nunca menor). Una sola pasada
   * ordenada por id, el mismo orden ascendente que usan `bloquearProductosDeLineas` de pedidos, la anulación, las
   * operaciones de inventario y los `PATCH` de la carta: no hay ciclo posible. Con el candado, el `PATCH` de
   * `tipoControlStock` se turna con el envío y la lectura que sigue ve el tipo que seguirá vigente hasta confirmar.
   *
   * Es un punto fijo (ronda 4): la estructura puede cambiar mientras se espera un cerrojo, así que con los cerrojos ya
   * tomados la función `bloquear_productos_de_venta` vuelve a mirar la estructura y, si aparece un producto que no se
   * bloqueó, suelta todo y repite desde cero con el conjunto ampliado (en la base, con un bloque `EXCEPTION`, porque la
   * API no puede mandar un `SAVEPOINT`). Cada intento es una sola pasada ascendente. Devuelve los ids bloqueados, o `null`
   * si en 5 intentos no convergió (no queda ningún cerrojo tomado y quien llama responde 409 `CONFLICTO`). Los ids que no
   * son uuid, no existen o son de otra empresa no se bloquean (el rechazo lo da `prepararLinea`).
   */
  async bloquearProductosDeLineas(productoIds: readonly string[]): Promise<Set<string> | null> {
    const ids = [...new Set(productoIds.map((id) => id.toLowerCase()).filter((id) => esUuid(id)))];
    if (ids.length === 0) return new Set();
    const [fila] = await this.conexion.query<{ ids: string[] | null }>(
      'SELECT public.bloquear_productos_de_venta($1::uuid[]) AS ids',
      { bind: [ids], type: QueryTypes.SELECT },
    );
    return fila?.ids == null ? null : new Set(fila.ids);
  }

  /**
   * Toma `FOR KEY SHARE` de los productos dados, esperando si hace falta, en una sola pasada `ORDER BY id` (ascendente: el
   * mismo orden global de `bloquearProductosDeLineas`, las operaciones de inventario y los `PATCH` de la carta, así que no
   * hay ciclo posible). Es el candado de la anulación de pedidos (historia 007, ronda 1 de ataque, falla 3), que ya tiene
   * los ids por estructura de las líneas guardadas del ítem: antes de agotar o reactivar un producto (`FOR NO KEY UPDATE`).
   * `producto` es tabla de este módulo, por eso la consulta vive aquí. Los ids deben ser uuid (vienen de líneas guardadas).
   */
  async bloquearProductosEnOrden(productoIds: readonly string[]): Promise<void> {
    const ids = [...new Set(productoIds.map((id) => id.toLowerCase()))];
    if (ids.length === 0) return;
    await this.conexion.query(
      'SELECT id FROM producto WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE',
      { bind: [ids], type: QueryTypes.SELECT },
    );
  }

  /**
   * Toma `FOR KEY SHARE` de los productos dados **sin esperar** (`SKIP LOCKED`): un cerrojo que no espera no puede cerrar
   * un ciclo, así que se puede pedir aunque ya se tengan otros de id mayor (la lectura de la carta descubrió un producto
   * después de la pasada ascendente, un caso de unos pocos milisegundos). Devuelve `false` si alguno estaba retenido por
   * otra transacción (o ya no existe): quien llama no puede fiarse de su tipo de control y responde 409 `CONFLICTO`.
   */
  async bloquearSinEsperar(productoIds: readonly string[]): Promise<boolean> {
    const ids = [...new Set(productoIds.map((id) => id.toLowerCase()).filter((id) => esUuid(id)))];
    if (ids.length === 0) return true;
    const filas = await this.conexion.query<{ id: string }>(
      'SELECT id FROM producto WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE SKIP LOCKED',
      { bind: [ids], type: QueryTypes.SELECT },
    );
    return filas.length === ids.length;
  }

  /**
   * Valida la selección y calcula el precio de una línea con `calcularLinea` de `packages/dominio`
   * (criterios 52 y 58). Orden de los rechazos: 404 (sucursal o producto que no existe en la empresa; uno de otra
   * empresa es igual), 422 `PRODUCTO_NO_VENDIBLE` (no se vende solo o con el motivo de `vendibilidad`) y 422
   * `SELECCION_INVALIDA` (con los errores de `validarSeleccion`; un modificador de otra empresa es
   * `MODIFICADOR_DESCONOCIDO`, como uno inexistente). Una cantidad fuera de 1 a 999 lanza `RangeError`. No
   * escribe nada.
   */
  async prepararLinea(entrada: PrepararLineaEntrada): Promise<LineaPreparada> {
    const dia = await this.diaDe(entrada.sucursalId, entrada.instante);
    const productoId = entrada.productoId.toLowerCase();
    if (!esUuid(productoId)) throw noEncontrado('El producto');
    const carta = await cargarCarta(this.conexion, {
      sucursalId: entrada.sucursalId.toLowerCase(),
      diaOperativo: dia,
      productoId,
    });
    return this.armarLinea(carta, entrada);
  }

  /**
   * La línea del cargo de envío (historia 008, criterios 39 y 60): un producto simple sin modificadores, con `precio`
   * como precio unitario y cantidad 1, para que el costo de envío entre a la cuenta como un ítem más. 409
   * `PRODUCTO_ENVIO_NO_CONFIGURADO` si el producto ya no es válido (desactivado, con estación o con control de stock, o
   * de otra empresa). `prepararLinea` no admite un precio libre: por eso el cargo tiene su propia puerta, que solo sirve
   * a un producto que cumple las condiciones de `CartaConsultaService.productoDeEnvio`. Toma `FOR KEY SHARE` del producto
   * (un `PATCH` que lo desactiva espera a esta transacción; plan, "Orden de los cerrojos"). El producto de envío no se
   * vende solo ni depende del menú del día o de los agotados: se cobra con el precio dado.
   */
  async prepararCargo(entrada: {
    sucursalId: string;
    productoId: string;
    precio: string;
    instante: Date;
  }): Promise<LineaPreparada> {
    // La sucursal tiene que ser de la empresa (404 como en `prepararLinea`); el instante solo la acompaña.
    await this.diaDe(entrada.sucursalId, entrada.instante);
    const productoId = entrada.productoId.toLowerCase();
    if (!esUuid(productoId)) throw productoEnvioNoConfigurado();
    const filas = await this.conexion.query<{
      id: string;
      nombre: string;
      afectacion_igv: AfectacionIgv;
      aplica_icbper: boolean;
    }>(
      `SELECT id, nombre, afectacion_igv, aplica_icbper FROM producto
        WHERE id = $1 AND activo AND tipo = 'SIMPLE' AND estacion_id IS NULL
          AND tipo_control_stock = 'SIN_CONTROL'
          FOR KEY SHARE`,
      { bind: [productoId], type: QueryTypes.SELECT },
    );
    const producto = filas[0];
    if (producto === undefined) throw productoEnvioNoConfigurado();
    const precio = sumarMontos([entrada.precio]);
    return {
      productoId: producto.id,
      nombre: producto.nombre,
      tipo: 'SIMPLE',
      cantidad: 1,
      precioUnitario: precio,
      total: precio,
      afectacionIgv: producto.afectacion_igv,
      aplicaIcbper: producto.aplica_icbper,
      estacionId: null,
      tipoControlStock: 'SIN_CONTROL',
      modificadores: [],
      componentes: [],
    };
  }

  /** La parte pura de `prepararLinea`: arma la línea con la carta ya cargada (compartida con `prepararLineas`). */
  private armarLinea(carta: CartaCargada, entrada: LineaParaPreparar): LineaPreparada {
    const productoId = entrada.productoId.toLowerCase();
    if (!esUuid(productoId)) throw noEncontrado('El producto');
    const producto = carta.porId.get(productoId);
    if (producto === undefined) throw noEncontrado('El producto');

    const venta = armarProductoDeVenta(carta, producto, this.urlFoto);
    if (!venta.seVendeSolo) throw new ErrorProductoNoVendible('NO_SE_VENDE_SOLO');
    if (!venta.vendible) throw new ErrorProductoNoVendible(venta.motivo ?? 'INACTIVO');

    const paraLinea: ProductoParaLinea = {
      precio: venta.precio,
      grupos: venta.grupos.map((g) => ({
        id: g.id,
        minimo: g.minimo,
        maximo: g.maximo,
        modificadores: g.modificadores.map((m) => ({
          id: m.id,
          precioExtra: m.precioExtra,
          disponible: m.disponible,
        })),
      })),
    };
    const elegidos = entrada.modificadorIds.map((id) => id.toLowerCase());
    const calculo = calcularLinea(paraLinea, elegidos, entrada.cantidad);
    if (!calculo.valido) {
      const errores = calculo.errores.flatMap((e) =>
        e.codigo === 'PRODUCTO_SIN_PRECIO' ? [] : [e],
      );
      if (errores.length === 0) throw new ErrorProductoNoVendible('NO_SE_VENDE_SOLO');
      throw new ErrorSeleccionInvalida(errores);
    }

    return {
      productoId: venta.id,
      nombre: venta.nombre,
      tipo: venta.tipo,
      cantidad: entrada.cantidad,
      precioUnitario: calculo.precioUnitario,
      total: calculo.total,
      afectacionIgv: venta.afectacionIgv,
      aplicaIcbper: venta.aplicaIcbper,
      estacionId: venta.estacionId,
      tipoControlStock: venta.tipoControlStock,
      modificadores: calculo.modificadores.map((elegido) =>
        modificadorDeLinea(carta, venta, elegido),
      ),
      componentes: venta.componentes.map((c) => ({
        productoId: c.productoId,
        nombre: c.nombre,
        cantidad: c.cantidad,
        estacionId: c.estacionId,
        tipoControlStock: carta.porId.get(c.productoId)?.tipoControlStock ?? 'SIN_CONTROL',
      })),
    };
  }
}

/** Un modificador elegido con su grupo y su producto ligado, tal como lo guarda la venta. */
function modificadorDeLinea(
  carta: CartaCargada,
  venta: ReturnType<typeof armarProductoDeVenta>,
  elegido: { id: string; precioExtra: string },
): LineaPreparada['modificadores'][number] {
  const grupo = venta.grupos.find((g) => g.modificadores.some((m) => m.id === elegido.id))!;
  const modificador = grupo.modificadores.find((m) => m.id === elegido.id)!;
  const ligado =
    modificador.productoId === null ? undefined : carta.porId.get(modificador.productoId);
  return {
    id: elegido.id,
    nombre: modificador.nombre,
    grupoId: grupo.id,
    grupoNombre: grupo.nombre,
    precioExtra: elegido.precioExtra,
    productoLigado:
      ligado === undefined
        ? null
        : {
            id: ligado.id,
            nombre: ligado.nombre,
            estacionId: ligado.estacionId,
            tipoControlStock: ligado.tipoControlStock,
          },
  };
}
