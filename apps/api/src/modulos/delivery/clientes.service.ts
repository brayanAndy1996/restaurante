import { Inject, Injectable } from '@nestjs/common';
import type { ClienteConsulta, ClienteRespuesta } from '@restaurante/contratos';
import { normalizarTelefono } from '@restaurante/dominio';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { AuditoriaService } from '../auditoria';
import { claveDeDireccion } from './claves';
import { noEncontrado, telefonoInvalido } from './errores-delivery';

/** Cuántas direcciones guarda la ficha de un cliente (criterio 71): al pasar de 5, se borra la menos reciente. */
export const MAXIMO_DIRECCIONES_CLIENTE = 5;

/** Lo que se guarda de un cliente al confirmar un pedido web o registrar uno por teléfono con su consentimiento. */
export interface DatosDeCliente {
  nombre: string;
  /** Celular o fijo en formato E.164. */
  telefono: string;
  /** Solo en un delivery; con `null` la ficha no gana dirección. */
  direccion: string | null;
  referencia: string | null;
  distrito: string | null;
  canal: 'WEB' | 'TELEFONO';
  consentimiento: { version: string; en: Date };
  /** El instante de la confirmación o del registro: el `usadaEn` de la dirección y la actualización de la ficha. */
  en: Date;
}

/**
 * Los clientes de la empresa (historia 008, criterios 40, 52 y 70 a 74; ruta crítica P1 en su aislamiento). Dueño de
 * `cliente` y `cliente_direccion`; corre en la transacción de quien llama, bajo la RLS de la empresa. La ficha solo existe
 * con consentimiento y solo se escribe al confirmar un pedido web o al registrar uno por teléfono (nunca al crear el
 * pedido web: un pedido falso no cambia la ficha de nadie).
 *
 * Orden de los cerrojos (plan): el consultivo `cliente:<e164>` se toma después de la orden y de la entrega, y `olvidar`
 * toma la ficha y no pide ninguna entrega con espera, así confirmar y olvidar nunca se cruzan en un abrazo mortal.
 */
@Injectable()
export class ClientesService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * El cliente guardado de la empresa con ese teléfono (E.164), para el detalle del pedido (criterio 34): su id, cuántos
   * pedidos suyos se confirmaron y cuándo fue el último. `null` si no hay ficha (sin consentimiento no se guarda).
   * Solo lee; la ficha se escribe al confirmar (`guardar`).
   */
  async conocidoDe(
    telefono: string,
  ): Promise<{ id: string; pedidosConfirmados: number; ultimoPedidoEn: Date | null } | null> {
    const filas = await this.conexion.query<{
      id: string;
      pedidos: number;
      ultimo: Date | null;
    }>(
      `SELECT c.id, count(e.id)::int AS pedidos, max(e.creado_en) AS ultimo
         FROM cliente c LEFT JOIN entrega e ON e.cliente_id = c.id AND e.empresa_id = c.empresa_id
        WHERE c.empresa_id = $2 AND c.telefono = $1
        GROUP BY c.id`,
      { bind: [telefono, this.contexto.empresaActual()], type: QueryTypes.SELECT },
    );
    const f = filas[0];
    if (f === undefined) return null;
    return {
      id: f.id,
      pedidosConfirmados: f.pedidos,
      ultimoPedidoEn: f.ultimo === null ? null : new Date(f.ultimo),
    };
  }

  /**
   * `GET /clientes?telefono=` (criterio 52): la búsqueda exacta por teléfono normalizado, con hasta 5 direcciones de la más
   * reciente a la más antigua. 400 si el teléfono no se puede normalizar; 404 si la empresa no tiene ese cliente (el mismo
   * cuerpo para un teléfono que solo existe en otra empresa).
   */
  async buscar(consulta: ClienteConsulta): Promise<ClienteRespuesta> {
    const telefono = normalizarTelefono(consulta.telefono);
    if (telefono === null) {
      throw telefonoInvalido(
        'telefono',
        'Escribe un teléfono de Perú: celular de 9 dígitos o fijo',
      );
    }
    const empresaId = this.contexto.empresaActual();
    const [cliente] = await this.conexion.query<{ id: string; nombre: string; telefono: string }>(
      'SELECT id, nombre, telefono FROM cliente WHERE empresa_id = $1 AND telefono = $2',
      { bind: [empresaId, telefono.e164], type: QueryTypes.SELECT },
    );
    if (cliente === undefined) throw noEncontrado('El cliente');
    const direcciones = await this.conexion.query<{
      id: string;
      direccion: string;
      referencia: string;
      distrito: string | null;
      usada_en: Date;
    }>(
      `SELECT id, direccion, referencia, distrito, usada_en FROM cliente_direccion
        WHERE empresa_id = $1 AND cliente_id = $2
        ORDER BY usada_en DESC, creado_en DESC, id DESC LIMIT ${MAXIMO_DIRECCIONES_CLIENTE}`,
      { bind: [empresaId, cliente.id], type: QueryTypes.SELECT },
    );
    const conocido = await this.conocidoDe(cliente.telefono);
    return {
      id: cliente.id,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      direcciones: direcciones.map((d) => ({
        id: d.id,
        direccion: d.direccion,
        referencia: d.referencia,
        distrito: d.distrito,
        usadaEn: new Date(d.usada_en).toISOString(),
      })),
      pedidosConfirmados: conocido?.pedidosConfirmados ?? 0,
      ultimoPedidoEn:
        conocido?.ultimoPedidoEn === null || conocido === null
          ? null
          : conocido.ultimoPedidoEn.toISOString(),
    };
  }

  /**
   * Crea o actualiza la ficha del cliente de la empresa con ese teléfono (criterios 40 y 71): su nombre y su consentimiento
   * (instante, canal y versión); en un delivery, agrega la dirección (o actualiza su `usadaEn` si ya estaba, comparando
   * dirección y distrito normalizados) y, si pasa de 5, borra las menos recientes. Devuelve el id del cliente, para que
   * la entrega quede con su `cliente_id`. Quien llama ya tomó la orden y la entrega.
   */
  async guardar(datos: DatosDeCliente): Promise<string> {
    const empresaId = this.contexto.empresaActual();
    await this.conexion.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', {
      bind: [`${empresaId}:cliente:${datos.telefono}`],
      type: QueryTypes.SELECT,
    });
    const [cliente] = await this.conexion.query<{ id: string }>(
      `INSERT INTO cliente (empresa_id, telefono, nombre, consentimiento_en, consentimiento_canal,
                            consentimiento_version, creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       ON CONFLICT (empresa_id, telefono) DO UPDATE
         SET nombre = EXCLUDED.nombre,
             consentimiento_en = EXCLUDED.consentimiento_en,
             consentimiento_canal = EXCLUDED.consentimiento_canal,
             consentimiento_version = EXCLUDED.consentimiento_version,
             actualizado_en = EXCLUDED.actualizado_en
       RETURNING id`,
      {
        bind: [
          empresaId,
          datos.telefono,
          datos.nombre,
          datos.consentimiento.en,
          datos.canal,
          datos.consentimiento.version,
          datos.en,
        ],
        type: QueryTypes.SELECT,
      },
    );
    const clienteId = cliente!.id;
    if (datos.direccion !== null && datos.referencia !== null) {
      await this.conexion.query(
        `INSERT INTO cliente_direccion (empresa_id, cliente_id, direccion, referencia, distrito, clave_normalizada,
                                        usada_en, creado_en, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $7)
         ON CONFLICT (empresa_id, cliente_id, clave_normalizada) DO UPDATE
           SET direccion = EXCLUDED.direccion,
               referencia = EXCLUDED.referencia,
               distrito = EXCLUDED.distrito,
               usada_en = EXCLUDED.usada_en,
               actualizado_en = EXCLUDED.actualizado_en`,
        {
          bind: [
            empresaId,
            clienteId,
            datos.direccion,
            datos.referencia,
            datos.distrito,
            claveDeDireccion(datos.direccion, datos.distrito),
            datos.en,
          ],
          type: QueryTypes.INSERT,
        },
      );
      // La ficha guarda las 5 más recientes: las que pasan se borran, de la menos reciente en adelante.
      await this.conexion.query(
        `DELETE FROM cliente_direccion
          WHERE empresa_id = $1 AND cliente_id = $2
            AND id IN (SELECT id FROM cliente_direccion
                        WHERE empresa_id = $1 AND cliente_id = $2
                        ORDER BY usada_en DESC, creado_en DESC, id DESC
                        OFFSET ${MAXIMO_DIRECCIONES_CLIENTE})`,
        { bind: [empresaId, clienteId], type: QueryTypes.DELETE },
      );
    }
    return clienteId;
  }

  /**
   * `DELETE /clientes/:id` (criterio 73): borra la ficha y sus direcciones (en cascada) y deja sin cliente las entregas que
   * lo tenían; los datos de entrega de los pedidos pasados se conservan. Deja la fila `olvidar_cliente` con
   * `{ clienteId, entregas }`, sin nombre, teléfono ni direcciones. 404 si no es de la empresa o ya se olvidó.
   *
   * Bloquea primero la fila del cliente (`FOR UPDATE`) y solo después cuenta sus entregas (ronda 1 de ataque, falla F3): a
   * un cliente solo se le asigna una entrega pasando por `guardar`, que toma esa misma fila, así que quien está por
   * asignarle una espera aquí en vez de colarse entre la cuenta y el borrado, y la cuenta es exactamente lo que el `ON
   * DELETE SET NULL` deja huérfano. Las entregas no se bloquean antes (como hacía la primera versión): una confirmación
   * en curso ya tiene su entrega y espera al cliente, y pedirlas después de tomar al cliente cerraría un ciclo con ella.
   */
  async olvidar(clienteId: string): Promise<void> {
    const id = clienteId.toLowerCase();
    const empresaId = this.contexto.empresaActual();
    const existe = await this.conexion.query<{ id: string }>(
      'SELECT id FROM cliente WHERE empresa_id = $1 AND id = $2 FOR UPDATE',
      { bind: [empresaId, id], type: QueryTypes.SELECT },
    );
    if (existe.length === 0) throw noEncontrado('El cliente');
    // Con la ficha bloqueada, la cuenta no puede crecer hasta que esta transacción termine.
    const [entregas] = await this.conexion.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM entrega WHERE empresa_id = $1 AND cliente_id = $2',
      { bind: [empresaId, id], type: QueryTypes.SELECT },
    );
    const borrado = await this.conexion.query<{ id: string }>(
      'DELETE FROM cliente WHERE empresa_id = $1 AND id = $2 RETURNING id',
      { bind: [empresaId, id], type: QueryTypes.SELECT },
    );
    // Con la ficha bloqueada no hay otro "olvidar" que la gane; por si acaso, ya no está.
    if (borrado.length === 0) throw noEncontrado('El cliente');
    await this.auditoria.registrar({
      accion: 'olvidar_cliente',
      entidad: 'cliente',
      entidadId: id,
      detalle: { clienteId: id, entregas: entregas?.total ?? 0 },
    });
  }
}
