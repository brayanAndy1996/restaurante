import type { AutorMovimiento } from '@restaurante/contratos';
import { UsuariosConsultaService } from '../seguridad';

/** Las columnas de autor de una fila trazable (`creado_por_*`), tal como las guarda la base. */
export interface AutorDeFila {
  creado_por_usuario_id: string | null;
  creado_por_superadministrador_id: string | null;
  creado_por_sistema: string | null;
}

/** El nombre con que se muestra a una sesión de soporte (el superadministrador no es una persona de la empresa). */
export const NOMBRE_DE_SOPORTE = 'Soporte';
const ID_DEL_SISTEMA = '00000000-0000-0000-0000-000000000000';

/** Los nombres de los usuarios que aparecen como autores en `filas`, en una sola consulta. */
export async function nombresDeAutores(
  usuarios: UsuariosConsultaService,
  filas: readonly AutorDeFila[],
): Promise<Map<string, string>> {
  const ids = filas.flatMap((f) =>
    f.creado_por_usuario_id === null ? [] : [f.creado_por_usuario_id],
  );
  return ids.length === 0 ? new Map() : usuarios.nombres(ids);
}

/** Quién hizo una fila: una persona (con el nombre de la empresa), soporte o el sistema (criterios 47 y 57). */
export function autorDe(fila: AutorDeFila, nombres: ReadonlyMap<string, string>): AutorMovimiento {
  if (fila.creado_por_usuario_id !== null) {
    return {
      tipo: 'PERSONA',
      id: fila.creado_por_usuario_id,
      nombre: nombres.get(fila.creado_por_usuario_id) ?? 'Usuario',
    };
  }
  if (fila.creado_por_superadministrador_id !== null) {
    return {
      tipo: 'PERSONA',
      id: fila.creado_por_superadministrador_id,
      nombre: NOMBRE_DE_SOPORTE,
    };
  }
  return { tipo: 'SISTEMA' };
}

/** Lo que muestra `registradaPor` de una operación: la persona, soporte o, si fuera del sistema, `Sistema`. */
export function personaDeOperacion(
  fila: AutorDeFila,
  nombres: ReadonlyMap<string, string>,
): { id: string; nombre: string } {
  const autor = autorDe(fila, nombres);
  return autor.tipo === 'PERSONA'
    ? { id: autor.id, nombre: autor.nombre }
    : { id: ID_DEL_SISTEMA, nombre: 'Sistema' };
}
