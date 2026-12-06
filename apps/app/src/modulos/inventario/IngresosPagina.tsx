import {
  Aviso,
  Boton,
  CampoSeleccion,
  CampoTexto,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  IconoDelivery,
  IconoMas,
  IconoPlan,
  Plegable,
  claseBoton,
  Icono,
} from '@restaurante/ui';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { formatearFecha } from '../../lib/formato';
import { useSesionActiva } from '../acceso/sesion';
import { CLAVES_COMPRAS, consultarIngresos, consultarProveedores } from './compras';
import { IngresosLista } from './IngresosLista';
import { rutasDeMercaderia, type LugarDeMercaderia } from './rutas';
import { SeccionesDeInventario } from './SeccionesDeInventario';
import './inventario.css';

/** Lo que dejó la pantalla anterior (por ejemplo, un ingreso anulado) al volver a la lista. */
interface EstadoDeLlegada {
  hecho?: string;
}

/**
 * La lista de ingresos de mercadería (007, criterios 75 y 92): del más nuevo al más viejo, con filtro por proveedor y por
 * fechas, y "Registrar ingreso" abajo, al alcance del pulgar. La ven el Cajero (en Caja), el Supervisor y el Administrador
 * (en Inventario): todos ven todos los ingresos de la sucursal. Se vuelve a pedir con cada aviso de inventario.
 */
export function IngresosPagina({ lugar }: { lugar: LugarDeMercaderia }) {
  const rutas = rutasDeMercaderia(lugar);
  const sucursalId = useSesionActiva().sucursal?.id ?? '';
  const hecho = (useLocation().state as EstadoDeLlegada | null)?.hecho ?? null;
  const [filtros, setFiltros] = useState({ proveedorId: '', desde: '', hasta: '' });
  const [abierto, setAbierto] = useState(false);
  const hayFiltros = filtros.proveedorId !== '' || filtros.desde !== '' || filtros.hasta !== '';
  const fechasAlReves =
    filtros.desde !== '' && filtros.hasta !== '' && filtros.desde > filtros.hasta;

  const proveedores = useQuery({
    queryKey: CLAVES_COMPRAS.proveedores(true),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => consultarProveedores({ incluirInactivos: true }, signal),
    staleTime: 30_000,
  });

  const consulta = useInfiniteQuery({
    queryKey: [...CLAVES_COMPRAS.ingresos(sucursalId), filtros],
    enabled: sucursalId !== '' && !fechasAlReves,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      consultarIngresos(
        {
          ...(filtros.proveedorId ? { proveedorId: filtros.proveedorId } : {}),
          ...(filtros.desde ? { desde: filtros.desde } : {}),
          ...(filtros.hasta ? { hasta: filtros.hasta } : {}),
          antesDe: pageParam,
        },
        signal,
      ),
    getNextPageParam: (ultima) => ultima.siguiente,
    staleTime: 0,
  });
  const ingresos = consulta.data?.pages.flatMap((p) => p.ingresos);

  const pie = (
    <Link to={rutas.nueva} className={claseBoton('principal', true)}>
      <Icono icono={IconoMas} tamano={20} />
      Registrar ingreso
    </Link>
  );

  const filtrosAbiertos = (
    <Plegable
      titulo="Filtrar"
      resumen={
        hayFiltros
          ? [
              filtros.proveedorId
                ? (proveedores.data?.find((p) => p.id === filtros.proveedorId)?.nombre ??
                  'Un proveedor')
                : null,
              filtros.desde ? `desde ${formatearFecha(filtros.desde)}` : null,
              filtros.hasta ? `hasta ${formatearFecha(filtros.hasta)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')
          : 'Todos los ingresos'
      }
      abierto={abierto}
      onCambio={setAbierto}
    >
      <div className="ingresos__filtros">
        <CampoSeleccion
          etiqueta="Proveedor"
          value={filtros.proveedorId}
          onChange={(e) => setFiltros((f) => ({ ...f, proveedorId: e.target.value }))}
        >
          <option value="">Todos los proveedores</option>
          {(proveedores.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre}
              {p.activo ? '' : ' (inactivo)'}
            </option>
          ))}
        </CampoSeleccion>
        <div className="ingresos__fechas">
          <CampoTexto
            etiqueta="Registrado desde"
            type="date"
            value={filtros.desde}
            onChange={(e) => setFiltros((f) => ({ ...f, desde: e.target.value }))}
          />
          <CampoTexto
            etiqueta="Registrado hasta"
            type="date"
            value={filtros.hasta}
            onChange={(e) => setFiltros((f) => ({ ...f, hasta: e.target.value }))}
            {...(fechasAlReves ? { error: 'La fecha final es anterior a la inicial.' } : {})}
          />
        </div>
        {hayFiltros ? (
          <Boton
            variante="texto"
            onClick={() => setFiltros({ proveedorId: '', desde: '', hasta: '' })}
          >
            Quitar filtros
          </Boton>
        ) : null}
      </div>
    </Plegable>
  );

  let contenido;
  if (sucursalId === '') {
    contenido = (
      <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
        La mercadería se recibe en una sucursal. Elígela arriba, junto a tu nombre.
      </Aviso>
    );
  } else if (consulta.isPending && !fechasAlReves) {
    contenido = <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando los ingresos" />;
  } else if (!ingresos && !fechasAlReves) {
    contenido = (
      <ErrorDeCarga
        titulo={
          consulta.error instanceof ErrorApi && consulta.error.sinConexion
            ? 'Sin conexión'
            : 'No pudimos cargar los ingresos'
        }
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {mensajeDeError(consulta.error, {
          MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
          PROHIBIDO: 'Tu usuario no puede ver los ingresos de mercadería.',
          SUCURSAL_NO_ELEGIDA: 'Elige primero tu sucursal.',
        })}
      </ErrorDeCarga>
    );
  } else if (fechasAlReves || !ingresos || ingresos.length === 0) {
    contenido = hayFiltros ? (
      <EstadoVacio icono={IconoPlan} titulo="No hay ingresos con ese filtro">
        {fechasAlReves
          ? 'Corrige las fechas para ver los ingresos.'
          : 'Prueba con otro proveedor u otras fechas.'}
      </EstadoVacio>
    ) : (
      <EstadoVacio
        icono={IconoDelivery}
        titulo="Aún no hay ingresos de mercadería"
        accion={
          <Link to={rutas.nueva} className={claseBoton('principal')}>
            Registrar ingreso
          </Link>
        }
      >
        Cuando llegue mercadería, regístrala con la factura del proveedor: el stock y el costo
        promedio se actualizan solos.
      </EstadoVacio>
    );
  } else {
    contenido = (
      <>
        {consulta.isError ? (
          <Aviso tipo="alerta" titulo="No pudimos actualizar la lista">
            Lo que ves puede estar desactualizado. Seguimos intentando.
          </Aviso>
        ) : null}
        <IngresosLista ingresos={ingresos} rutaDeIngreso={rutas.ingreso} />
        {consulta.hasNextPage ? (
          <Boton
            bloque
            onClick={() => void consulta.fetchNextPage()}
            cargando={consulta.isFetchingNextPage}
            textoCargando="Cargando…"
          >
            Ver ingresos anteriores
          </Boton>
        ) : null}
      </>
    );
  }

  return (
    <Pagina
      titulo={lugar === 'caja' ? 'Mercadería' : 'Inventario'}
      ancho="ancho"
      {...(rutas.atrasDeLista ? { atras: rutas.atrasDeLista } : {})}
      {...(sucursalId !== '' ? { pie } : {})}
    >
      {lugar === 'inventario' ? <SeccionesDeInventario actual="mercaderia" /> : null}
      {hecho ? (
        <Aviso tipo="ok" titulo={hecho}>
          El stock y el kardex ya lo muestran.
        </Aviso>
      ) : null}
      {sucursalId !== '' ? filtrosAbiertos : null}
      {lugar === 'caja' ? (
        <Link to={rutas.proveedores} className={claseBoton('secundario', true)}>
          Proveedores
        </Link>
      ) : null}
      {contenido}
    </Pagina>
  );
}
