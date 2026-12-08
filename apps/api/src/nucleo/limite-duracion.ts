/**
 * Rango en milisegundos que admite `ContextoEmpresa.limitarDuracionDeSentencias` y que acepta la guarda (historia 009, criterio 91).
 * Vive aparte de `fijar-contexto.ts` (que `src/config/` no puede importar) para que `config/entorno.ts` derive de él el rango de
 * `EXPORTACION_TIEMPO_MAXIMO_SENTENCIA_MS` en lugar de repetirlo. `fijar-contexto.ts` lo re-exporta.
 */
export const LIMITE_DURACION_MS = { minimo: 100, maximo: 300_000 } as const;
