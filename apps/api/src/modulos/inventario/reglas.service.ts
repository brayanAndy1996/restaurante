import { Inject, Injectable } from '@nestjs/common';
import type {
  ReglasComanderoRespuesta,
  ReglasInventarioEntrada,
  ReglasInventarioRespuesta,
} from '@restaurante/contratos';
import { QueryTypes, type Sequelize } from 'sequelize';
import { CONEXION_API } from '../../nucleo/base-de-datos';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { RELOJ, type Reloj } from '../../nucleo/reloj';
import { AuditoriaService } from '../auditoria';
import { SucursalesConsultaService, SuscripcionService } from '../plataforma';
import { SesionActual } from '../seguridad';
import { noEncontrado } from './errores-inventario';

interface FilaReglas {
  bloquear_unidades_sin_stock: boolean;
}

/**
 * Reglas de inventario de cada sucursal (historia 007, criterios 1 y 2): dueño de `inventario_sucursal`. Sin fila
 * guardada, `bloquearUnidadesSinStock` es `false`. Los cambios rigen desde la siguiente petición porque nadie
 * guarda la regla en memoria: el envío la lee de la base en su propia transacción.
 */
@Injectable()
export class ReglasInventarioService {
  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
    @Inject(SesionActual) private readonly sesion: SesionActual,
  ) {}

  /** Criterio 1: sin fila guardada, `bloquearUnidadesSinStock` es `false`. 404 si la sucursal no es de la empresa. */
  async obtener(sucursalId: string): Promise<ReglasInventarioRespuesta> {
    const sucursal = await this.exigirSucursal(sucursalId);
    return {
      sucursalId: sucursal,
      bloquearUnidadesSinStock:
        (await this.leer(sucursal, false))?.bloquear_unidades_sin_stock ?? false,
    };
  }

  /**
   * Criterio 1: guarda las reglas y deja la fila `configurar_inventario_sucursal` si algo cambió. La fila de la
   * sucursal se crea (si falta) y se bloquea `FOR UPDATE` antes de comparar: dos cambios simultáneos se serializan
   * y el antes de la auditoría es exacto. Repetir el valor guardado responde 200 sin auditoría.
   */
  async modificar(
    sucursalId: string,
    entrada: ReglasInventarioEntrada,
  ): Promise<ReglasInventarioRespuesta> {
    const sucursal = await this.exigirSucursal(sucursalId);
    let actual = await this.leer(sucursal, true);
    if (actual === undefined) {
      const ahora = this.reloj.ahora();
      await this.conexion.query(
        `INSERT INTO inventario_sucursal (empresa_id, sucursal_id, bloquear_unidades_sin_stock,
                                          creado_en, actualizado_en)
         VALUES ($1, $2, false, $3, $3)
         ON CONFLICT (sucursal_id) DO NOTHING`,
        { bind: [this.contexto.empresaActual(), sucursal, ahora] },
      );
      actual = (await this.leer(sucursal, true)) ?? { bloquear_unidades_sin_stock: false };
    }
    const antes = actual.bloquear_unidades_sin_stock;
    const despues = entrada.bloquearUnidadesSinStock;
    if (antes !== despues) {
      await this.conexion.query(
        `UPDATE inventario_sucursal SET bloquear_unidades_sin_stock = $2, actualizado_en = $3
          WHERE sucursal_id = $1`,
        { bind: [sucursal, despues, this.reloj.ahora()] },
      );
      await this.auditoria.registrar({
        accion: 'configurar_inventario_sucursal',
        entidad: 'sucursal',
        entidadId: sucursal,
        sucursalId: sucursal,
        detalle: {
          antes: { bloquearUnidadesSinStock: antes },
          despues: { bloquearUnidadesSinStock: despues },
        },
      });
    }
    return { sucursalId: sucursal, bloquearUnidadesSinStock: despues };
  }

  /**
   * Si la sucursal bloquea las unidades sin stock (criterio 14), para el envío: una sola consulta, sin comprobar la
   * sucursal (la sesión ya la trae) y sin escribir. Sin fila guardada, `false`.
   */
  async bloqueaUnidades(sucursalId: string): Promise<boolean> {
    return (await this.leer(sucursalId, false))?.bloquear_unidades_sin_stock ?? false;
  }

  /** Criterio 2: lo que necesita el comandero de la sucursal activa, también sin el módulo. */
  async paraComandero(): Promise<ReglasComanderoRespuesta> {
    const sucursalId = this.sesion.sucursalActiva();
    const modulos = await this.suscripciones.modulosDeSucursal(sucursalId);
    return {
      sucursalId,
      controlActivo: modulos.includes('INVENTARIO'),
      bloquearUnidadesSinStock:
        (await this.leer(sucursalId, false))?.bloquear_unidades_sin_stock ?? false,
    };
  }

  /** La sucursal de la empresa (404 si es de otra o no existe), con el id en minúsculas. */
  private async exigirSucursal(sucursalId: string): Promise<string> {
    const encontrada = (await this.sucursales.listar([sucursalId.toLowerCase()]))[0];
    if (encontrada === undefined) throw noEncontrado('La sucursal');
    return encontrada.id;
  }

  private async leer(sucursalId: string, bloquear: boolean): Promise<FilaReglas | undefined> {
    return (
      await this.conexion.query<FilaReglas>(
        `SELECT bloquear_unidades_sin_stock FROM inventario_sucursal
          WHERE sucursal_id = $1${bloquear ? ' FOR UPDATE' : ''}`,
        { bind: [sucursalId], type: QueryTypes.SELECT },
      )
    )[0];
  }
}
