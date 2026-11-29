import { Injectable } from '@nestjs/common';

/**
 * El barrido del cierre del día de las porciones (historia 007, criterios 35 a 38): el worker lo corre cada 5
 * minutos. Recorre las empresas activas, cada una con su contexto y el actor `sistema:cierre-porciones`, y registra
 * los cierres pendientes con su agotado. Una empresa que falla no detiene a las demás.
 *
 * Fase A: solo la firma. La implementación llega en la fase C.
 */
@Injectable()
export class CierrePorciones {
  /**
   * Una vuelta del barrido; con `NODE_ENV=test` las pruebas la llaman a mano. Devuelve cuántas empresas recorrió y
   * cuántos cierres registró (decisión del plan). El "hoy" de cada sucursal sale del reloj inyectado.
   */
  async barrer(): Promise<{ empresas: number; cierres: number }> {
    throw new Error('No implementado');
  }
}
