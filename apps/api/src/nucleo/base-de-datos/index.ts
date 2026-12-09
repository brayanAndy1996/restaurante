/**
 * API pública de `nucleo/base-de-datos`.
 *
 * - `CONEXION_API`: token de Nest de la instancia de Sequelize de la API (`restaurante_api`). Toda
 *   consulta por ella, incluidas las crudas (`sequelize.query`), exige un contexto de empresa
 *   (`ContextoEmpresa.ejecutar`); sin él lanza `ContextoEmpresaAusenteError` antes de tocar la base.
 *   Ver `apps/api/test/README.md`.
 * - La conexión de plataforma NO se exporta aquí (ver `conexion-plataforma.ts`).
 * - Tampoco se exporta nada del estado de la operación ni de la `Transaction` de la API (`estado-operacion.ts`,
 *   `transacciones-abiertas.ts`, `cierre-propio.ts`): la guarda protege en ejecución contra errores de un módulo y contra las opciones
 *   ordinarias de Sequelize (la regla de lint prohíbe el acceso crudo y los patrones nombrados de manipulación, spec 001; un módulo que manipula a propósito objetos compartidos de una forma que el lint no ve queda como riesgo residual, cubierto por la revisión de código), y lo que se exporta aquí no deja a un módulo recibir la
 *   transacción de una petición ni crear, anidar o terminar un estado. Los módulos registran trabajo para después de confirmar con
 *   `ContextoEmpresa.alConfirmar`, `alConfirmarUnaVez` y `acumularAlConfirmar`. El núcleo importa lo interno por su ruta, y una regla
 *   de ESLint prohíbe importar fuera de `src/nucleo/` cualquier ruta de esta carpeta que no sea este índice.
 */
export { CONEXION_API, CONEXION_APARTE } from './token-api';
export { BaseDeDatosModule } from './base-de-datos.module';
export { ConsultaProhibidaError, RolPrivilegiadoError, TransaccionAbortadaError } from './errores';
export { SQLSTATE, restriccionDe, sqlstateDe } from './errores-pg';
export { TIEMPO_LIMITE_SALUD_MS, comprobarConexion } from './salud';
export {
  verificarRolDeConexion,
  verificarRolDeFacturacion,
  verificarRolDePool,
} from './verificar-roles';
export type { MotivoSinEmpresa } from './consultas-sin-empresa';
export {
  buscarEmpresaDeCarta,
  buscarEmpresaDeCodigoMesa,
  buscarEmpresaDeUsuario,
} from './consultas-sin-empresa';
