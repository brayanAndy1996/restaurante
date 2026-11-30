import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import type { Sequelize, Transaction } from 'sequelize';
import { ENTORNO, type Entorno } from '../../config/entorno';
import { ColaPorTransaccion } from './cola-por-transaccion';
import { crearSequelize } from './crear-sequelize';
import { instalarGuardaApi } from './guarda-api';
import { CONEXION_API, CONEXION_APARTE } from './token-api';
import { verificarRolDeConexion } from './verificar-roles';

/** Pool separado de las transacciones independientes (ronda 9): pequeño y con una espera corta, para no colgar nunca la petición. */
const POOL_APARTE = 2;
const ESPERA_APARTE_MS = 2_000;
/**
 * Límite de espera de un candado de fila en el pool separado (ronda 10): es compartido por todas las empresas, así que una
 * transacción que espera un candado no puede retener su conexión indefinidamente. Menor que `ESPERA_APARTE_MS` a propósito.
 */
const ESPERA_CANDADO_APARTE_MS = 1_000;

/** Estado de la guarda compartido por la instancia principal y el pool aparte (ronda 10): se crea una sola vez. */
const autorizadas = new WeakSet<Transaction>();
const cola = new ColaPorTransaccion();

/**
 * Conexión de la API (`restaurante_api`). Instala la guarda de consultas, verifica al arrancar que el
 * rol no pueda saltarse la RLS (criterio 10) y cierra el pool al apagar. La conexión de plataforma
 * la provee `PlataformaModule`, no este módulo.
 */
@Global()
@Module({
  providers: [
    {
      provide: CONEXION_APARTE,
      inject: [ENTORNO],
      useFactory: (entorno: Entorno): Sequelize => {
        const aparte = crearSequelize({
          url: entorno.DATABASE_URL,
          poolMax: POOL_APARTE,
          aplicacion: 'restaurante-api-aparte',
          esperaMs: ESPERA_APARTE_MS,
          esperaCandadoMs: ESPERA_CANDADO_APARTE_MS,
        });
        // Sin hermanas: sola, nada de lo que se le pida sin una transacción autorizada llega a la base. Comparte con la principal
        // el registro de transacciones autorizadas y la cola, para que valgan por cualquiera de las dos instancias.
        instalarGuardaApi(aparte, { autorizadas, cola });
        return aparte;
      },
    },
    {
      provide: CONEXION_API,
      inject: [ENTORNO, CONEXION_APARTE],
      useFactory: (entorno: Entorno, aparte: Sequelize): Sequelize => {
        const sequelize = crearSequelize({
          url: entorno.DATABASE_URL,
          poolMax: entorno.DB_POOL_MAX,
          aplicacion: 'restaurante-api',
        });
        instalarGuardaApi(sequelize, { hermanas: [aparte], autorizadas, cola });
        return sequelize;
      },
    },
  ],
  exports: [CONEXION_API, CONEXION_APARTE],
})
export class BaseDeDatosModule implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(BaseDeDatosModule.name);

  constructor(
    @Inject(CONEXION_API) private readonly conexion: Sequelize,
    @Inject(CONEXION_APARTE) private readonly aparte: Sequelize,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await verificarRolDeConexion(this.conexion, 'DATABASE_URL');
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.conexion.close();
    await this.aparte.close();
  }
}
