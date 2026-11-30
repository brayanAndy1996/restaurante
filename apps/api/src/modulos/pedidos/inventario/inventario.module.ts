import { DynamicModule, Global, Module, type Provider } from '@nestjs/common';
import { InventarioService } from '../../inventario/inventario.service';
import { INVENTARIO, InventarioNulo, type InventarioPuerto } from './inventario.puerto';

/**
 * Provee `INVENTARIO` a toda la aplicación (historia 004; historia 007, criterio 9). `crearAplicacion({ inventario })`
 * resuelve el token así:
 *
 * - un objeto (el `InventarioDePrueba` de las pruebas): ese puerto, por `useValue`;
 * - `'real'`: el `InventarioService` que exporta el `InventarioModule` (global), por `useExisting`;
 * - sin la opción: el `InventarioNulo` con `NODE_ENV=test`, para que las suites de 001 a 006 no cambien, y el
 *   `InventarioService` fuera de `test`.
 *
 * Pedidos no depende de inventario: solo conoce este token y la clase del servicio que lo resuelve. El módulo de
 * dominio de la entrega 7a se llama como su carpeta (`InventarioModule`, en `modulos/inventario`).
 */
@Global()
@Module({})
export class PuertoInventarioModule {
  static registrar(puerto?: InventarioPuerto | 'real'): DynamicModule {
    return {
      module: PuertoInventarioModule,
      providers: [proveedorDelPuerto(puerto)],
      exports: [INVENTARIO],
    };
  }
}

function proveedorDelPuerto(puerto: InventarioPuerto | 'real' | undefined): Provider {
  if (puerto === 'real') return { provide: INVENTARIO, useExisting: InventarioService };
  if (puerto !== undefined) return { provide: INVENTARIO, useValue: puerto };
  if (process.env.NODE_ENV === 'test')
    return { provide: INVENTARIO, useValue: new InventarioNulo() };
  return { provide: INVENTARIO, useExisting: InventarioService };
}
