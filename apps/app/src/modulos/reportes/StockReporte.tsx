import type { StockProducto } from '@restaurante/contratos';
import {
  CampoTexto,
  ContenidoDeFila,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  IconoAlerta,
  IconoBuscar,
  IconoInventario,
  Segmentos,
  TablaResponsiva,
  claseFila,
  type OpcionDeSegmento,
} from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { soles } from '../caja/turno';
import { costoEnSoles, totalEnSoles } from '../inventario/compras';
import { filtrarPorTexto, textoDeSaldo } from '../inventario/inventario';
import { ayudaDeProducto, CostosDeProducto, Saldo } from '../inventario/PiezasDeStock';
import {
  AvisoDeDatosViejos,
  AvisoDeSucursalesSinModulo,
  BloqueDeReporte,
  ErrorDeReporte,
  FilaDeLibro,
  Libro,
  PieDeDatos,
} from './piezas';
import {
  CLAVES_REPORTES,
  consultarStockReporte,
  plural,
  productosSinStock,
  type ControlDeStockReporte,
} from './reportes';

/** Más productos que esto en total y aparece la búsqueda. */
const PRODUCTOS_PARA_BUSCAR = 8;

const CONTROLES: readonly OpcionDeSegmento<ControlDeStockReporte>[] = [
  { valor: 'todos', etiqueta: 'Todos' },
  { valor: 'UNIDADES', etiqueta: 'Unidades' },
  { valor: 'PORCIONES', etiqueta: 'Porciones' },
];

export const ERRORES_DE_INVENTARIO = {
  MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
  PROHIBIDO: 'Tu usuario no puede ver el inventario en los reportes.',
};

interface Props {
  alcance: string;
  /** La sucursal que eligió el Administrador; `null` son todas las suyas con Inventario. */
  sucursalId: string | null;
  control: ControlDeStockReporte;
  onControl: (control: ControlDeStockReporte) => void;
  buscar: string;
  onBuscar: (texto: string) => void;
  /** El nombre de cada sucursal: el stock trae solo su id. */
  nombreDe: (sucursalId: string) => string;
  /** A dónde lleva tocar un producto: su kardex en esa sucursal. */
  direccionDeKardex: (productoId: string, sucursalId: string) => string;
}

/**
 * Reportes › Inventario › Stock (criterio 74): el stock valorizado de cada sucursal con Inventario, con el saldo vigente de
 * cada producto al costo promedio; cada producto lleva a su kardex. Son las mismas cifras de la lista de Inventario
 * (criterio 55): aquí solo se muestran, y el Administrador las ve de todas sus sucursales sin cambiar la activa.
 */
export function StockReporte({
  alcance,
  sucursalId,
  control,
  onControl,
  buscar,
  onBuscar,
  nombreDe,
  direccionDeKardex,
}: Props) {
  const consulta = useQuery({
    queryKey: CLAVES_REPORTES.stock(alcance, sucursalId, control),
    queryFn: ({ signal }) => consultarStockReporte(sucursalId, control, signal),
  });
  const r = consulta.data;

  const totalDeProductos = useMemo(
    () => r?.sucursales.reduce((suma, s) => suma + s.productos.length, 0) ?? 0,
    [r],
  );

  if (consulta.isPending)
    return <EsqueletoDeLista filas={6} conInicial={false} etiqueta="Cargando el stock" />;
  if (!r)
    return (
      <ErrorDeReporte
        error={consulta.error}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
        porCodigo={ERRORES_DE_INVENTARIO}
      />
    );

  const variasSucursales = r.sucursales.length > 1;
  const conBusqueda = totalDeProductos > PRODUCTOS_PARA_BUSCAR || buscar !== '';

  return (
    <>
      {consulta.isError ? <AvisoDeDatosViejos /> : null}
      <PieDeDatos
        generadoEn={r.generadoEn}
        actualizando={consulta.isFetching}
        onActualizar={() => void consulta.refetch()}
      />
      <AvisoDeSucursalesSinModulo sucursales={r.sucursalesSinModulo} modulo="Inventario" />

      <div className="reportes__filtros-stock">
        {conBusqueda ? (
          <CampoTexto
            etiqueta="Buscar"
            type="search"
            value={buscar}
            onChange={(e) => onBuscar(e.target.value)}
            placeholder="Nombre o familia"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        ) : null}
        <Segmentos
          etiqueta="Tipo de control"
          opciones={CONTROLES}
          valor={control}
          onCambio={onControl}
        />
      </div>

      {r.sucursales.length === 0 ? (
        <EstadoVacio icono={IconoInventario} titulo="Todavía no hay stock que mostrar">
          Ninguna de tus sucursales tiene Inventario en su plan, o todavía no controlan el stock de
          ningún producto.
        </EstadoVacio>
      ) : (
        <>
          <Libro etiqueta="Valor del stock">
            <FilaDeLibro
              etiqueta="Valorizado al costo promedio"
              ayuda={variasSucursales ? 'Suma de todas las sucursales' : undefined}
              valor={soles(r.totalValorizado)}
              grande
            />
          </Libro>

          {r.sucursales.map((s) => (
            <SucursalDeStock
              key={s.sucursalId}
              nombre={nombreDe(s.sucursalId)}
              stock={s}
              buscar={buscar}
              conSubtotal={variasSucursales}
              direccionDeKardex={direccionDeKardex}
            />
          ))}
        </>
      )}
    </>
  );
}

/** Los productos de una sucursal, en tabla desde 768 px y en filas en celular. */
function SucursalDeStock({
  nombre,
  stock,
  buscar,
  conSubtotal,
  direccionDeKardex,
}: {
  nombre: string;
  stock: { sucursalId: string; productos: StockProducto[]; totalValorizado: string };
  buscar: string;
  conSubtotal: boolean;
  direccionDeKardex: Props['direccionDeKardex'];
}) {
  const { productos } = stock;
  const visibles = useMemo(() => filtrarPorTexto(productos, buscar), [productos, buscar]);
  const sinStock = productosSinStock(productos);
  const enlace = (p: StockProducto) => direccionDeKardex(p.productoId, stock.sucursalId);

  const resumen = [
    visibles.length === productos.length
      ? plural(productos.length, 'producto', 'productos')
      : `${visibles.length} de ${plural(productos.length, 'producto', 'productos')}`,
    sinStock === 0 ? 'ninguno sin stock' : `${sinStock} sin stock`,
    conSubtotal ? `valorizado ${soles(stock.totalValorizado)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <BloqueDeReporte titulo={nombre} ayuda={resumen}>
      {productos.length === 0 ? (
        <EstadoVacio icono={IconoInventario} titulo="Sin productos con control">
          Esta sucursal todavía no controla el stock de ningún producto.
        </EstadoVacio>
      ) : visibles.length === 0 ? (
        <EstadoVacio icono={IconoBuscar} titulo="No encontramos productos">
          {buscar.trim() !== ''
            ? `Ninguno se llama «${buscar.trim()}». Prueba con otra palabra.`
            : 'No hay productos con ese tipo de control.'}
        </EstadoVacio>
      ) : (
        <TablaResponsiva
          etiqueta={`Stock de ${nombre}`}
          filas={visibles}
          clave={(p) => p.productoId}
          apagada={(p) => !p.activo}
          filaEnLista={(p) => (
            <Link
              to={enlace(p)}
              className={claseFila(!p.activo)}
              aria-label={`${p.nombre}, ${textoDeSaldo(p)}. Ver movimientos`}
            >
              <ContenidoDeFila
                titulo={p.nombre}
                ayuda={ayudaDeProducto(p)}
                apagada={!p.activo}
                derecha={<Saldo producto={p} />}
                extra={<CostosDeProducto producto={p} />}
              />
            </Link>
          )}
          columnas={[
            {
              id: 'nombre',
              encabezado: 'Producto',
              celda: (p) => (
                <span className="inventario__producto">
                  <Link to={enlace(p)} className="enlace-texto inventario__nombre">
                    {p.nombre}
                  </Link>
                  <span className="texto-ayuda">{ayudaDeProducto(p)}</span>
                </span>
              ),
            },
            {
              id: 'saldo',
              encabezado: 'Saldo',
              alinear: 'derecha',
              celda: (p) => <Saldo producto={p} />,
            },
            {
              id: 'costo',
              encabezado: 'Costo promedio',
              alinear: 'derecha',
              sinSaltos: true,
              celda: (p) => costoEnSoles(p.costoPromedio),
            },
            {
              id: 'valorizado',
              encabezado: 'Valorizado',
              alinear: 'derecha',
              sinSaltos: true,
              celda: (p) => totalEnSoles(p.valorizado),
            },
            {
              id: 'minimo',
              encabezado: 'Mínimo',
              alinear: 'derecha',
              celda: (p) =>
                p.tipoControlStock === 'SIN_CONTROL' ? (
                  '—'
                ) : (
                  <span className="inventario__minimo">
                    {p.bajoMinimo ? (
                      <EtiquetaDeEstado tono="alerta" icono={IconoAlerta}>
                        Bajo mínimo
                      </EtiquetaDeEstado>
                    ) : null}
                    {p.stockMinimo ?? 'Sin mínimo'}
                  </span>
                ),
            },
          ]}
        />
      )}
    </BloqueDeReporte>
  );
}
