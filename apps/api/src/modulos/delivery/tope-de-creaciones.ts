import { Injectable } from '@nestjs/common';
import { demasiadosPedidos } from './errores-delivery';

/** Creaciones en curso con ids distintos que se aceptan para una misma sucursal. */
export const MAXIMO_CREACIONES_POR_SUCURSAL = 5;

/** Lo que está en curso para una sucursal. */
interface EnCursoDeLaSucursal {
  /** Por `id`, la huella del cuerpo de la primera petición en curso y cuántas réplicas exactas lleva. */
  ids: Map<string, { huella: string; peticiones: number }>;
  /** Peticiones en curso con un `id` que ya está en curso con otro cuerpo: cada una ocupa un lugar. */
  ajenas: number;
}

/**
 * Tope de **concurrencia** de las creaciones de pedidos web por sucursal (historia 008, plan "Crear un pedido web"; el
 * mismo patrón que `TopeDeCreaciones` de 005). Una ráfaga contra una sola sucursal no puede ocupar todas las conexiones
 * de la base: lo que excede el tope se rechaza al instante con 429 de 1 segundo, sin tocar la base. Cuenta lo que está
 * **en curso**, no los intentos. Solo recorta ráfagas; los límites exactos (5 pedidos cada 30 minutos por conexión, 30
 * pendientes por sucursal) son los de la base. Es por proceso: cada réplica de la API lleva el suyo.
 *
 * Una réplica (otra petición en curso con el mismo `id` **y** el mismo cuerpo) no cuenta como creación nueva y nunca se
 * rechaza (criterio 25: diez peticiones simultáneas con el mismo `id` responden todas 201). El mismo `id` con otro
 * cuerpo no es una réplica: cada petición así cuenta como una creación más.
 *
 * La sucursal se identifica con las direcciones de la ruta (`empresa/sucursal` en minúsculas): el tope corre antes de
 * abrir la transacción, cuando todavía no se sabe el id de la sucursal.
 */
@Injectable()
export class TopeDeCreaciones {
  private readonly enCurso = new Map<string, EnCursoDeLaSucursal>();

  /**
   * Reserva un lugar para crear el pedido `id` con ese cuerpo (`huellaCuerpo`) en `clave`; devuelve cómo soltarlo. 429 si
   * no hay lugar.
   */
  entrar(clave: string, id: string, huellaCuerpo: string): () => void {
    const idClave = id.toLowerCase();
    const estado = this.enCurso.get(clave) ?? { ids: new Map(), ajenas: 0 };
    const propia = estado.ids.get(idClave);
    const esReplica = propia !== undefined && propia.huella === huellaCuerpo;
    const esAjena = propia !== undefined && !esReplica;
    if (esReplica) {
      propia.peticiones += 1;
    } else {
      if (estado.ids.size + estado.ajenas >= MAXIMO_CREACIONES_POR_SUCURSAL) {
        throw demasiadosPedidos(1);
      }
      if (esAjena) estado.ajenas += 1;
      else estado.ids.set(idClave, { huella: huellaCuerpo, peticiones: 1 });
    }
    this.enCurso.set(clave, estado);
    let soltado = false;
    return () => {
      if (soltado) return;
      soltado = true;
      const actuales = this.enCurso.get(clave);
      if (actuales === undefined) return;
      if (esAjena) {
        actuales.ajenas -= 1;
      } else {
        const entrada = actuales.ids.get(idClave);
        if (entrada !== undefined && entrada.huella === huellaCuerpo) {
          entrada.peticiones -= 1;
          if (entrada.peticiones <= 0) actuales.ids.delete(idClave);
        }
      }
      if (actuales.ids.size === 0 && actuales.ajenas === 0) this.enCurso.delete(clave);
    };
  }
}
