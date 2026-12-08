import type { StockProducto } from '@restaurante/contratos';
import { EtiquetaDeEstado, IconoAlerta } from '@restaurante/ui';
import { costoEnSoles, totalEnSoles } from './compras';
import { ETIQUETA_DE_CONTROL } from './inventario';
import './inventario.css';

/**
 * Las piezas de una fila de stock que comparten la lista de Inventario (007) y el reporte de stock de Reportes (009,
 * criterio 74): la segunda línea, los costos y el saldo. Solo muestran; lo que cambia datos (el mínimo) es de Inventario.
 */

/** La segunda línea de una fila: de qué familia es, cómo se controla y, si está dado de baja, que lo está. */
export function ayudaDeProducto(p: StockProducto): string {
  const partes = [p.familia.nombre, ETIQUETA_DE_CONTROL[p.tipoControlStock]];
  if (!p.activo) partes.push('Dado de baja');
  return partes.join(' · ');
}

/** Lo que cuesta y vale lo que hay, y si está bajo su mínimo: la segunda línea de una fila en celular. */
export function CostosDeProducto({ producto: p }: { producto: StockProducto }) {
  const conCosto = p.costoPromedio !== null;
  if (!conCosto && p.stockMinimo === null) return null;
  return (
    <span className="inventario__costos">
      {conCosto ? (
        <span>
          Costo {costoEnSoles(p.costoPromedio)} · Valor {totalEnSoles(p.valorizado)}
        </span>
      ) : null}
      {p.stockMinimo !== null ? <span>Mínimo {p.stockMinimo}</span> : null}
      {p.bajoMinimo ? (
        <EtiquetaDeEstado tono="alerta" icono={IconoAlerta}>
          Bajo su mínimo
        </EtiquetaDeEstado>
      ) : null}
    </span>
  );
}

/** El saldo en grande y, si no hay, lo dicho con palabras: nunca solo el color. */
export function Saldo({ producto }: { producto: StockProducto }) {
  const { saldo } = producto;
  return (
    <span className="inventario__saldo">
      <span
        className={
          saldo < 0
            ? 'inventario__cifra inventario__cifra--debe'
            : saldo === 0
              ? 'inventario__cifra inventario__cifra--cero'
              : 'inventario__cifra'
        }
      >
        {saldo < 0 ? `−${Math.abs(saldo)}` : saldo}
      </span>
      {saldo < 0 ? (
        <EtiquetaDeEstado tono="alerta" icono={IconoAlerta}>
          Vendido de más
        </EtiquetaDeEstado>
      ) : saldo === 0 ? (
        <EtiquetaDeEstado tono="mal">Sin stock</EtiquetaDeEstado>
      ) : null}
    </span>
  );
}
