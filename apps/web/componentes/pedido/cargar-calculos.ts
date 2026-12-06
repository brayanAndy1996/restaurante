/**
 * Descarga los cálculos del formulario (`calculos.ts`, con `decimal.js`). Una sola vez; si falla (sin red), la
 * próxima llamada vuelve a intentarlo. Misma idea que `componentes/mesa/cargar-perezoso.ts`.
 */
export type Calculos = typeof import('./calculos');

let promesa: Promise<Calculos> | null = null;

export function cargarCalculos(): Promise<Calculos> {
  if (promesa === null) {
    promesa = import('./calculos').catch((error: unknown) => {
      promesa = null;
      throw error;
    });
  }
  return promesa;
}
