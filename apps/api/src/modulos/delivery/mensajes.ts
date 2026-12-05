import { Inject, Injectable } from '@nestjs/common';
import type { MensajeAlCliente } from '@restaurante/contratos';
import {
  enlaceWhatsapp,
  normalizarTelefono,
  TIPOS_PLANTILLA,
  textoDePlantilla,
  type TipoPlantilla,
} from '@restaurante/dominio';
import { CartaWebConsultaService } from '../carta-web';
import { SucursalesConsultaService } from '../plataforma';
import { DeliveryConfiguracionService } from './configuracion.service';

/** Los datos del pedido que llenan los marcadores de una plantilla (criterio 67). */
export interface DatosDeMensaje {
  sucursalId: string;
  nombre: string;
  /** Celular o fijo en formato E.164. */
  telefono: string;
  numero: number;
  /** El total de la cuenta, o del pedido si todavía está pendiente. */
  total: string;
  tiempoEstimadoMinutos?: number | null;
  motivo?: string | null;
}

/**
 * Los mensajes de WhatsApp al cliente con las plantillas de la empresa (historia 008, criterios 41, 47 y 67). Llena los
 * marcadores con los datos del pedido y arma el enlace `wa.me` al celular del cliente (`null` con un teléfono fijo). La API
 * no envía nada: la persona abre el enlace en su equipo (criterio 68).
 */
@Injectable()
export class MensajesDePedido {
  constructor(
    @Inject(DeliveryConfiguracionService)
    private readonly configuracion: DeliveryConfiguracionService,
    @Inject(CartaWebConsultaService) private readonly cartaWeb: CartaWebConsultaService,
    @Inject(SucursalesConsultaService) private readonly sucursales: SucursalesConsultaService,
  ) {}

  /** El mensaje de ese tipo, con el texto de la plantilla de la empresa (o el de por defecto). */
  async de(tipo: TipoPlantilla, datos: DatosDeMensaje): Promise<MensajeAlCliente> {
    const [mensaje] = await this.varios([tipo], datos);
    return mensaje!;
  }

  /** Los cuatro mensajes del pedido (criterio 67), en el orden de `TIPOS_PLANTILLA`, con una sola lectura de las plantillas. */
  todos(datos: DatosDeMensaje): Promise<MensajeAlCliente[]> {
    return this.varios(TIPOS_PLANTILLA, datos);
  }

  private async varios(
    tipos: readonly TipoPlantilla[],
    datos: DatosDeMensaje,
  ): Promise<MensajeAlCliente[]> {
    const plantillas = await this.configuracion.plantillas();
    const sucursal = await this.sucursales.contactoPublico(datos.sucursalId);
    const carta = await this.cartaWeb.deLaEmpresa();
    const nombreSucursal = sucursal?.nombre ?? '';
    const telefono = normalizarTelefono(datos.telefono);
    const valores = {
      nombre: datos.nombre,
      numero: datos.numero,
      total: datos.total,
      tiempo:
        datos.tiempoEstimadoMinutos === undefined || datos.tiempoEstimadoMinutos === null
          ? null
          : `${datos.tiempoEstimadoMinutos} minutos`,
      motivo: datos.motivo ?? null,
      // El nombre de la carta web; sin carta, el de la sucursal.
      restaurante: carta?.nombre ?? nombreSucursal,
      sucursal: nombreSucursal,
    };
    return tipos.map((tipo) => {
      const plantilla = plantillas.plantillas.find((p) => p.tipo === tipo)!;
      const texto = textoDePlantilla(plantilla.texto, valores);
      return {
        tipo,
        texto,
        url: telefono !== null && telefono.celular ? enlaceWhatsapp(telefono.e164, texto) : null,
      };
    });
  }
}
