import { bajoMinimo } from '@restaurante/dominio/inventario';
import {
  Aviso,
  Boton,
  ErrorDeCarga,
  EsqueletoDeLista,
  EtiquetaDeEstado,
  IconoAlerta,
} from '@restaurante/ui';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { useSesionActiva } from '../acceso/sesion';
import { MinimoHoja } from './MinimoHoja';
import { CabeceraDeKardex, TablaDeKardex } from './PiezasDeKardex';
import { CLAVES_INVENTARIO, consultarKardex, consultarStock } from './inventario';
import './inventario.css';

/**
 * `/inventario/:productoId`: el kardex de un producto en la sucursal activa (007, criterio 52): fecha, tipo, cantidad,
 * saldo y autor de cada movimiento, del más nuevo al más viejo. El cierre del día que todavía no se registró aparece
 * arriba, marcado como pendiente: es lo que va a pasar al empezar el día y ya está contado en el saldo.
 */
export function KardexPagina() {
  const { productoId = '' } = useParams();
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';

  const consulta = useInfiniteQuery({
    queryKey: CLAVES_INVENTARIO.kardex(sucursalId, productoId),
    enabled: sucursalId !== '' && productoId !== '',
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) => consultarKardex(productoId, { antesDe: pageParam }, signal),
    getNextPageParam: (ultima) => ultima.siguiente,
    staleTime: 0,
  });

  // El mínimo no viene en el kardex: sale de la lista de stock, que ya está en caché si se llegó desde ella.
  const stock = useQuery({
    queryKey: CLAVES_INVENTARIO.stock(sucursalId, 'todos', ''),
    enabled: sucursalId !== '' && productoId !== '',
    queryFn: ({ signal }) => consultarStock({ control: 'todos', buscar: '' }, signal),
    staleTime: 0,
  });
  const [fijandoMinimo, setFijandoMinimo] = useState(false);

  const paginas = consulta.data?.pages;
  const primera = paginas?.[0];
  const delStock = stock.data?.productos.find((p) => p.productoId === productoId);
  const movimientos = paginas?.flatMap((p) => p.movimientos) ?? [];

  let contenido;
  if (consulta.isPending) {
    contenido = <EsqueletoDeLista filas={6} conInicial={false} etiqueta="Cargando el kardex" />;
  } else if (!primera) {
    const noExiste =
      consulta.error instanceof ErrorApi && consulta.error.codigo === 'NO_ENCONTRADO';
    contenido = (
      <ErrorDeCarga
        titulo={noExiste ? 'No encontramos este producto' : 'No pudimos cargar el kardex'}
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {noExiste
          ? 'Ya no existe o no es de tu empresa. Vuelve a la lista de inventario.'
          : mensajeDeError(consulta.error, {
              MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
              PROHIBIDO: 'Tu usuario no puede ver el kardex.',
            })}
      </ErrorDeCarga>
    );
  } else {
    contenido = (
      <>
        {consulta.isError ? (
          <Aviso tipo="alerta" titulo="No pudimos actualizar el kardex">
            Lo que ves puede estar desactualizado. Seguimos intentando.
          </Aviso>
        ) : null}
        <CabeceraDeKardex
          kardex={primera}
          {...(delStock ? { minimo: { valor: delStock.stockMinimo } } : {})}
        >
          {delStock && delStock.tipoControlStock !== 'SIN_CONTROL' ? (
            <div className="kardex__minimo">
              {bajoMinimo(primera.saldo, delStock.stockMinimo) ? (
                <EtiquetaDeEstado tono="alerta" icono={IconoAlerta}>
                  Bajo su mínimo
                </EtiquetaDeEstado>
              ) : null}
              <Boton onClick={() => setFijandoMinimo(true)}>
                {delStock.stockMinimo === null ? 'Fijar mínimo' : 'Cambiar mínimo'}
              </Boton>
            </div>
          ) : null}
        </CabeceraDeKardex>

        <TablaDeKardex nombre={primera.producto.nombre} movimientos={movimientos} />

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
      </>
    );
  }

  return (
    <Pagina
      titulo={primera?.producto.nombre ?? 'Kardex'}
      atras={{ a: '/inventario', etiqueta: 'Inventario' }}
      ancho="ancho"
    >
      {contenido}
      {fijandoMinimo && delStock ? (
        <MinimoHoja abierta onCerrar={() => setFijandoMinimo(false)} producto={delStock} />
      ) : null}
    </Pagina>
  );
}
