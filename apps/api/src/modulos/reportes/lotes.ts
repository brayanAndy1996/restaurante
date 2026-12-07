/** Cuántos ids lleva a lo más cada consulta a otro módulo (historia 009, criterio 10). */
export const TAMANO_DE_LOTE = 5000;

/** Parte una lista en lotes de a lo más `TAMANO_DE_LOTE` elementos, sin repetidos y sin cambiar el orden de aparición. */
export function enLotes(ids: Iterable<string>, tamano: number = TAMANO_DE_LOTE): string[][] {
  const unicos = [...new Set(ids)];
  const lotes: string[][] = [];
  for (let i = 0; i < unicos.length; i += tamano) lotes.push(unicos.slice(i, i + tamano));
  return lotes;
}

/** Junta lo que devuelve `consulta` para cada lote de ids (una consulta por lote, en serie). */
export async function porLotes<R>(
  ids: Iterable<string>,
  consulta: (lote: string[]) => Promise<R[]>,
): Promise<R[]> {
  const resultado: R[] = [];
  for (const lote of enLotes(ids)) resultado.push(...(await consulta(lote)));
  return resultado;
}
