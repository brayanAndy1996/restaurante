import { Injectable } from '@nestjs/common';

/** Lo que cambia cuando el `PATCH` de un producto cambia su `tipoControlStock` (historia 007). */
export interface CambioDeControlDeStock {
  productoId: string;
  desde: string;
  hacia: string;
  /**
   * El destino de los sobrantes que tenía el producto ANTES del `PATCH` y el que tiene ahora (puede cambiar en el mismo
   * `PATCH` que el tipo). Quien mide cómo se veía el producto antes del cambio necesita el par anterior (ronda 3, falla 1).
   */
  destinoDesde: string;
  destinoHacia: string;
}

type AlCambiarControl = (cambio: CambioDeControlDeStock) => Promise<void>;

/**
 * Enganches de la carta para quien necesita reaccionar, dentro de la misma transacción, a un cambio de un producto sin
 * que la carta dependa de él (el inventario depende de la carta, nunca al revés). El inventario registra el suyo al
 * arrancar; sin él (las pruebas de carta sin inventario) no hay nada que llamar.
 */
@Injectable()
export class GanchosDeProducto {
  private readonly alCambiarControl: AlCambiarControl[] = [];

  /** Registra quien debe enterarse, en la transacción del `PATCH`, de que el producto cambió su tipo de control. */
  registrarAlCambiarControl(gancho: AlCambiarControl): void {
    this.alCambiarControl.push(gancho);
  }

  async cambioDeControl(cambio: CambioDeControlDeStock): Promise<void> {
    for (const gancho of this.alCambiarControl) await gancho(cambio);
  }
}
