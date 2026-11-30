import { Inject, Injectable, Logger } from '@nestjs/common';
import { ACTOR_CIERRE } from '@restaurante/dominio/inventario';
import { ContextoEmpresa } from '../../nucleo/contexto-empresa';
import { EmpresasConsulta, SucursalesConsultaService, SuscripcionService } from '../plataforma';
import { MovimientosDeStock } from './movimientos';

/** Cada cuánto corre el barrido del cierre en el worker (criterio 37): 5 minutos. */
export const INTERVALO_DEL_CIERRE_MS = 5 * 60_000;

/**
 * El barrido del cierre del día de las porciones (historia 007, criterios 35 a 38): el worker lo corre cada 5
 * minutos. Recorre las empresas (la lista de ids la da `EmpresasConsulta.ids()`) y, con el contexto de cada una y el
 * actor `sistema:cierre-porciones`, registra los cierres pendientes con su agotado.
 *
 * Una transacción por sucursal: toma con `FOR UPDATE SKIP LOCKED` las filas de stock con un día de saldo anterior al
 * `hoy` de esa sucursal (el reloj inyectado y su hora de corte, nunca la hora del sistema ni la de la base) y, con
 * `MovimientosDeStock`, registra la `MERMA` de lo que sobra o pasa el saldo al día nuevo. Una fila que una operación
 * tiene bloqueada se salta: esa operación registra el cierre y el barrido nunca frena una venta. Un cierre ya
 * registrado no se repite (el índice único por producto, sucursal y día cerrado y el cambio de `dia_saldo`).
 *
 * Una sucursal sin el módulo `INVENTARIO` no se toca (criterio 10). Una sucursal o una empresa que falla se registra y no
 * detiene a las demás. Es el único proceso que escribe el kardex sin una petición: no hay sesión, solo el actor del
 * sistema, y cada empresa corre en su propia transacción con su RLS (criterio 62).
 */
@Injectable()
export class CierrePorciones {
  private readonly logger = new Logger(CierrePorciones.name);
  private temporizador: NodeJS.Timeout | null = null;
  private vueltaEnCurso: Promise<unknown> | null = null;

  constructor(
    @Inject(ContextoEmpresa) private readonly contexto: ContextoEmpresa,
    @Inject(EmpresasConsulta) private readonly empresas: EmpresasConsulta,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
    @Inject(SuscripcionService) private readonly suscripciones: SuscripcionService,
    @Inject(MovimientosDeStock) private readonly movimientos: MovimientosDeStock,
  ) {}

  /**
   * Una vuelta del barrido; con `NODE_ENV=test` las pruebas la llaman a mano. Devuelve cuántas empresas recorrió y
   * cuántos cierres con merma registró (decisión del plan). El "hoy" de cada sucursal sale del reloj inyectado.
   */
  async barrer(): Promise<{ empresas: number; cierres: number }> {
    const resultado = { empresas: 0, cierres: 0 };
    for (const empresaId of await this.empresas.ids()) {
      resultado.empresas += 1;
      try {
        resultado.cierres += await this.barrerEmpresa(empresaId);
      } catch (error) {
        this.registrarFallo(empresaId, null, error);
      }
    }
    return resultado;
  }

  /** Arranca el temporizador de 5 minutos del worker (`unref`). Una vuelta no empieza si la anterior sigue. */
  iniciar(): void {
    if (this.temporizador !== null) return;
    this.temporizador = setInterval(() => {
      if (this.vueltaEnCurso !== null) return;
      const vuelta = this.barrer();
      this.vueltaEnCurso = vuelta;
      void vuelta
        .catch((error: unknown) => this.registrarFallo(null, null, error))
        .finally(() => {
          this.vueltaEnCurso = null;
        });
    }, INTERVALO_DEL_CIERRE_MS);
    this.temporizador.unref();
  }

  /** Detiene el temporizador y espera la vuelta en curso, si la hay. */
  async detener(): Promise<void> {
    if (this.temporizador !== null) clearInterval(this.temporizador);
    this.temporizador = null;
    await this.vueltaEnCurso?.catch(() => undefined);
  }

  /** Las sucursales de la empresa (con su contexto) y el cierre de cada una en su propia transacción. */
  private async barrerEmpresa(empresaId: string): Promise<number> {
    const actor = { sistema: ACTOR_CIERRE };
    const sucursales = await this.contexto.ejecutar(empresaId, () => this.sucursales.listar(null), {
      actor,
    });
    let cierres = 0;
    for (const sucursal of sucursales) {
      try {
        cierres += await this.contexto.ejecutar(empresaId, () => this.cerrarSucursal(sucursal.id), {
          actor,
        });
      } catch (error) {
        this.registrarFallo(empresaId, sucursal.id, error);
      }
    }
    return cierres;
  }

  /** Registra los cierres pendientes de una sucursal; devuelve cuántas porciones se mermearon. */
  private async cerrarSucursal(sucursalId: string): Promise<number> {
    if (!(await this.suscripciones.modulosDeSucursal(sucursalId)).includes('INVENTARIO')) return 0;
    const dia = await this.movimientos.diaDe(sucursalId);
    const lote = await this.movimientos.abrirVencidas(sucursalId, dia);
    if (lote === null) return 0;
    const mermas = [...lote.productos.values()].filter((p) => p.cierre?.accion === 'MERMA').length;
    await this.movimientos.registrar(lote, []);
    return mermas;
  }

  private registrarFallo(
    empresaId: string | null,
    sucursalId: string | null,
    error: unknown,
  ): void {
    this.logger.warn(
      JSON.stringify({
        evento: 'inventario.cierre_fallido',
        empresaId,
        sucursalId,
        error: error instanceof Error ? error.name : 'error desconocido',
      }),
    );
  }
}
