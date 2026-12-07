import {
  Aviso,
  Boton,
  ErrorDeCarga,
  EsqueletoDeLista,
  Icono,
  IconoIzquierda,
  claseBoton,
} from '@restaurante/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { CabeceraDeKardex, TablaDeKardex } from '../inventario/PiezasDeKardex';
import { CLAVES_REPORTES, consultarKardexReporte } from './reportes';

interface Props {
  alcance: string;
  productoId: string;
  /** La sucursal de la que se mira el kardex; `null` es la activa (lo único que ve el Supervisor). */
  sucursalId: string | null;
  /** El nombre de esa sucursal, si el Administrador tiene más de una y conviene decir de cuál es. */
  nombreDeSucursal: string | null;
  /** Solo el kardex de la sucursal activa lleva a sus ingresos de mercadería. */
  conEnlaces: boolean;
  /** De dónde se llegó (Stock o Mermas) y la dirección para volver. */
  volver: { a: string; etiqueta: string };
}

/**
 * Reportes › Inventario › Kardex de un producto (criterio 74): lo mismo que el kardex de Inventario, con el cierre
 * pendiente arriba. El Administrador lo ve de cualquiera de sus sucursales sin cambiar la activa; el Supervisor, de la
 * suya. Es una lectura: no se fija el mínimo desde aquí.
 */
export function KardexReporte({
  alcance,
  productoId,
  sucursalId,
  nombreDeSucursal,
  conEnlaces,
  volver,
}: Props) {
  const consulta = useInfiniteQuery({
    queryKey: CLAVES_REPORTES.kardex(alcance, sucursalId, productoId),
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) =>
      consultarKardexReporte(productoId, sucursalId, pageParam, signal),
    getNextPageParam: (ultima) => ultima.siguiente,
  });
  const paginas = consulta.data?.pages;
  const primera = paginas?.[0];

  const atras = (
    <Link to={volver.a} className={`${claseBoton('texto')} reportes__atras`}>
      <Icono icono={IconoIzquierda} tamano={20} />
      {volver.etiqueta}
    </Link>
  );

  if (consulta.isPending)
    return (
      <>
        {atras}
        <EsqueletoDeLista filas={6} conInicial={false} etiqueta="Cargando el kardex" />
      </>
    );

  if (!primera) {
    const noExiste =
      consulta.error instanceof ErrorApi && consulta.error.codigo === 'NO_ENCONTRADO';
    return (
      <>
        {atras}
        <ErrorDeCarga
          titulo={noExiste ? 'No encontramos este producto' : 'No pudimos cargar el kardex'}
          onReintentar={() => void consulta.refetch()}
          reintentando={consulta.isFetching}
        >
          {noExiste
            ? 'Ya no existe o no es de tu empresa. Vuelve a la lista.'
            : mensajeDeError(consulta.error, {
                MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
                PROHIBIDO: 'Tu usuario no puede ver el kardex en los reportes.',
              })}
        </ErrorDeCarga>
      </>
    );
  }

  const movimientos = paginas.flatMap((p) => p.movimientos);
  return (
    <>
      {atras}
      <div className="reportes__kardex-titulo">
        <h2 className="reportes__subtitulo">{primera.producto.nombre}</h2>
        {nombreDeSucursal ? <p className="texto-ayuda">{nombreDeSucursal}</p> : null}
      </div>
      {consulta.isError && !consulta.isFetchNextPageError ? (
        <Aviso tipo="alerta" titulo="No pudimos actualizar el kardex">
          Lo que ves puede estar desactualizado. Vuelve a abrir el producto para intentarlo de
          nuevo.
        </Aviso>
      ) : null}
      <CabeceraDeKardex kardex={primera} />
      <TablaDeKardex
        nombre={primera.producto.nombre}
        movimientos={movimientos}
        conEnlaces={conEnlaces}
      />
      {consulta.hasNextPage ? (
        <Boton
          bloque
          onClick={() => void consulta.fetchNextPage()}
          cargando={consulta.isFetchingNextPage}
          textoCargando="Cargando…"
        >
          Ver movimientos anteriores
        </Boton>
      ) : null}
      {consulta.isFetchNextPageError ? (
        <p className="texto-ayuda" role="alert">
          No pudimos cargar más movimientos. Toca «Ver movimientos anteriores» para intentarlo de
          nuevo.
        </p>
      ) : null}
    </>
  );
}
