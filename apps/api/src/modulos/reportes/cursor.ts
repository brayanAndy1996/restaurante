import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ENTORNO, type Entorno } from '../../config/entorno';
import { ErrorAplicacion } from '../../nucleo/errores/error-aplicacion';

/**
 * Posición de una lista de reportes: el último elemento entregado, por (`instante`, `id`) (turnos por `abiertoEn`,
 * eventos de control por `ocurrido_en`, mermas por `fecha`).
 */
export interface PosicionDeCursor {
  /** Instante ISO 8601 del último elemento. */
  instante: string;
  /** Id del último elemento. */
  id: string;
}

/**
 * Lo que identifica una consulta: de qué lista es, de qué empresa y con qué filtros. El cursor solo vale para la misma
 * consulta (criterios 21, 40 y 43): uno de otro filtro o de otra empresa no verifica.
 */
export interface FiltroDeCursor {
  lista: 'turnos' | 'control' | 'mermas';
  empresaId: string;
  sucursalIds: readonly string[];
  desde: string;
  hasta: string;
  usuarioId?: string | undefined;
  tipos?: readonly string[] | undefined;
}

function cursorInvalido(): ErrorAplicacion {
  return new ErrorAplicacion(400, 'DATOS_INVALIDOS', 'Los datos enviados no son válidos', [
    { campo: 'cursor', mensaje: 'El cursor no es válido para esta consulta' },
  ]);
}

/**
 * Huella canónica del filtro: las listas se ordenan y los UUID van en minúsculas, así el mismo filtro escrito en otro
 * orden o con otras mayúsculas da la misma huella.
 */
export function huellaDeFiltro(filtro: FiltroDeCursor): string {
  const canonico = JSON.stringify([
    filtro.lista,
    filtro.empresaId.toLowerCase(),
    [...new Set(filtro.sucursalIds.map((id) => id.toLowerCase()))].sort(),
    filtro.desde,
    filtro.hasta,
    filtro.usuarioId?.toLowerCase() ?? null,
    [...new Set(filtro.tipos ?? [])].sort(),
  ]);
  return createHash('sha256').update(canonico).digest('base64url');
}

/**
 * Firma y verifica los cursores opacos de las listas de reportes (historia 009, criterios 21, 40 y 43):
 * `base64url(JSON { h, i, d }) . base64url(HMAC-SHA256)`, con una clave derivada de `PIN_PEPPER`. Uno alterado, firmado con
 * otra clave o de otro filtro (también de otra empresa) responde 400 `DATOS_INVALIDOS`. Cambiar la clave invalida los
 * cursores en uso: la pantalla solo tiene que recargar. No toca la base.
 */
@Injectable()
export class CursorDeReportes {
  private readonly clave: Buffer;

  constructor(@Inject(ENTORNO) entorno: Entorno) {
    if (entorno.PIN_PEPPER === undefined) {
      throw new Error('PIN_PEPPER es obligatoria: sin ella no se pueden firmar los cursores');
    }
    this.clave = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(entorno.PIN_PEPPER, 'base64'),
        Buffer.alloc(0),
        'cursor-reportes:v1',
        32,
      ),
    );
  }

  /** El cursor de la página siguiente: la posición del último elemento entregado, atada al filtro. */
  firmar(filtro: FiltroDeCursor, posicion: PosicionDeCursor): string {
    const carga = Buffer.from(
      JSON.stringify({ h: huellaDeFiltro(filtro), i: posicion.instante, d: posicion.id }),
      'utf8',
    ).toString('base64url');
    return `${carga}.${this.firma(carga)}`;
  }

  /** La posición de un cursor recibido; 400 si no verifica o no es de este filtro. */
  verificar(cursor: string, filtro: FiltroDeCursor): PosicionDeCursor {
    const partes = cursor.split('.');
    if (partes.length !== 2) throw cursorInvalido();
    const [carga, firma] = partes as [string, string];
    const esperada = Buffer.from(this.firma(carga), 'utf8');
    const recibida = Buffer.from(firma, 'utf8');
    if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) {
      throw cursorInvalido();
    }
    let contenido: unknown;
    try {
      contenido = JSON.parse(Buffer.from(carga, 'base64url').toString('utf8'));
    } catch {
      throw cursorInvalido();
    }
    if (typeof contenido !== 'object' || contenido === null) throw cursorInvalido();
    const { h, i, d } = contenido as Record<string, unknown>;
    if (h !== huellaDeFiltro(filtro) || typeof i !== 'string' || typeof d !== 'string') {
      throw cursorInvalido();
    }
    return { instante: i, id: d };
  }

  private firma(carga: string): string {
    return createHmac('sha256', this.clave).update(carga).digest('base64url');
  }
}
