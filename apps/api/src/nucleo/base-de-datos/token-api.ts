/**
 * Token de Nest de la conexión de la API: la instancia de Sequelize de `restaurante_api`
 * (`DATABASE_URL`). Es el único acceso de la API a la base; todas sus consultas pasan por la guarda
 * de `guarda-api.ts`. Archivo sin dependencias para evitar ciclos de importación.
 */
export const CONEXION_API = Symbol('CONEXION_API');

/**
 * Token de Nest del pool separado y pequeño de la API (misma `DATABASE_URL`, mismo rol), dedicado a las transacciones
 * `independiente` de `ContextoEmpresa` (historia 007, ronda 9: el cierre del día de las porciones resuelto aparte). Nunca
 * se usa para consultar: solo abre y cierra esas transacciones; las sentencias pasan por la guarda de `CONEXION_API`.
 */
export const CONEXION_APARTE = Symbol('CONEXION_APARTE');
