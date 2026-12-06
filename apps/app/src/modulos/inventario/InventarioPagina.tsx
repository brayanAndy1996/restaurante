import type { StockProducto } from '@restaurante/contratos';
import {
  Aviso,
  Boton,
  CampoTexto,
  ContenidoDeFila,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  IconoAlerta,
  IconoBuscar,
  IconoContar,
  IconoInventario,
  IconoMerma,
  Icono,
  Segmentos,
  TablaResponsiva,
  claseBoton,
  claseFila,
  type OpcionDeSegmento,
} from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Pagina } from '../../componentes/Pagina';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { fechaHoraDeLima } from '../../lib/formato';
import { useSesionActiva } from '../acceso/sesion';
import { costoEnSoles, totalEnSoles } from './compras';
import { MinimoHoja } from './MinimoHoja';
import { SeccionesDeInventario } from './SeccionesDeInventario';
import {
  CLAVES_INVENTARIO,
  consultarStock,
  filtrarPorTexto,
  textoDeSaldo,
  type ControlDeStock,
} from './inventario';
import './inventario.css';

/** Más productos que esto y aparece la búsqueda. */
const PRODUCTOS_PARA_BUSCAR = 8;

const CONTROLES: readonly OpcionDeSegmento<ControlDeStock>[] = [
  { valor: 'todos', etiqueta: 'Todos' },
  { valor: 'UNIDADES', etiqueta: 'Unidades' },
  { valor: 'PORCIONES', etiqueta: 'Porciones' },
];

const ETIQUETA_DE_CONTROL = {
  UNIDADES: 'Unidades',
  PORCIONES: 'Porciones del día',
  SIN_CONTROL: 'Sin control',
} as const;

/** Lo que dejó la pantalla anterior ("Conteo guardado") al volver a la lista. */
interface EstadoDeLlegada {
  hecho?: string;
}

/**
 * `/inventario`: el stock de la sucursal activa (007, criterio 52). Cada producto con su saldo vigente, filtro por tipo
 * de control y búsqueda por nombre; tocar uno abre su kardex. "Contar" y "Merma" quedan abajo, al alcance del pulgar:
 * son lo que el Supervisor viene a hacer. La lista se vuelve a pedir con cada aviso `inventario.stock`.
 */
export function InventarioPagina() {
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';
  const ubicacion = useLocation();
  const hecho = (ubicacion.state as EstadoDeLlegada | null)?.hecho ?? null;

  const [control, setControl] = useState<ControlDeStock>('todos');
  const [texto, setTexto] = useState('');
  // El producto cuyo mínimo se está fijando (la hoja «Mínimo», 007 criterio 86).
  const [conMinimo, setConMinimo] = useState<StockProducto | null>(null);

  // Se pide todo el stock de la sucursal y se filtra en la pantalla: son decenas de productos y la búsqueda responde al instante.
  const consulta = useQuery({
    queryKey: CLAVES_INVENTARIO.stock(sucursalId, control, ''),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => consultarStock({ control, buscar: '' }, signal),
    staleTime: 0,
  });
  const todos = consulta.data?.productos;
  const visibles = useMemo(() => filtrarPorTexto(todos ?? [], texto), [todos, texto]);
  const sinStock = (todos ?? []).filter((p) => p.saldo <= 0).length;

  const pie = (
    <div className="inventario__acciones">
      <Link to="/inventario/contar" className={claseBoton('principal', true)}>
        <Icono icono={IconoContar} tamano={20} />
        Contar
      </Link>
      <Link to="/inventario/merma" className={claseBoton('secundario', true)}>
        <Icono icono={IconoMerma} tamano={20} />
        Merma
      </Link>
    </div>
  );

  let contenido;
  if (sucursalId === '') {
    contenido = (
      <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
        El inventario es de una sucursal.{' '}
        <Link to="/sucursal" className="enlace-texto">
          Elegir sucursal
        </Link>
      </Aviso>
    );
  } else if (consulta.isPending) {
    contenido = <EsqueletoDeLista filas={6} conInicial={false} etiqueta="Cargando el stock" />;
  } else if (!todos) {
    contenido = (
      <ErrorDeCarga
        titulo={
          consulta.error instanceof ErrorApi && consulta.error.sinConexion
            ? 'Sin conexión'
            : 'No pudimos cargar el stock'
        }
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {mensajeDeError(consulta.error, {
          SUCURSAL_NO_ELEGIDA: 'Elige primero tu sucursal.',
          MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
          PROHIBIDO: 'Tu usuario no puede ver el inventario.',
        })}
      </ErrorDeCarga>
    );
  } else if (todos.length === 0 && control === 'todos') {
    contenido = (
      <EstadoVacio
        icono={IconoInventario}
        titulo="Todavía no hay productos con control"
        accion={
          <Link to="/carta" className={claseBoton('secundario')}>
            Ir a la carta
          </Link>
        }
      >
        Carga las porciones y cuenta las unidades para empezar. Para controlar un producto, elige
        cómo se controla su stock en la carta.
      </EstadoVacio>
    );
  } else {
    const actualizada = consulta.dataUpdatedAt
      ? fechaHoraDeLima(new Date(consulta.dataUpdatedAt).toISOString())
      : null;
    contenido = (
      <>
        {consulta.isError ? (
          <Aviso tipo="alerta" titulo="No pudimos actualizar la lista" icono={IconoAlerta}>
            Lo que ves puede estar desactualizado. Seguimos intentando.
          </Aviso>
        ) : null}
        <div className="inventario__filtros">
          {(todos.length > PRODUCTOS_PARA_BUSCAR || texto !== '') && (
            <CampoTexto
              className="inventario__busqueda"
              etiqueta="Buscar"
              type="search"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder="Nombre o familia"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          )}
          <div className="inventario__que-ver">
            <Segmentos
              etiqueta="Tipo de control"
              opciones={CONTROLES}
              valor={control}
              onCambio={setControl}
            />
          </div>
        </div>

        <div className="inventario__resumen">
          <p className="texto-ayuda" role="status">
            {visibles.length === todos.length
              ? plural(todos.length, 'producto', 'productos')
              : `${visibles.length} de ${plural(todos.length, 'producto', 'productos')}`}
            {' · '}
            {sinStock === 0 ? 'ninguno sin stock' : `${sinStock} sin stock`}
          </p>
          {actualizada ? <p className="texto-ayuda">Actualizado: {actualizada}</p> : null}
        </div>
        {consulta.data && consulta.data.totalValorizado !== '0.00' ? (
          <p className="inventario__valorizado">
            <span>Valorizado al costo promedio</span>
            <b>{totalEnSoles(consulta.data.totalValorizado)}</b>
          </p>
        ) : null}

        {visibles.length === 0 ? (
          <EstadoVacio icono={IconoBuscar} titulo="No encontramos productos">
            {texto.trim() !== ''
              ? `Ninguno se llama «${texto.trim()}». Prueba con otra palabra.`
              : 'No hay productos con ese tipo de control.'}
          </EstadoVacio>
        ) : (
          <TablaResponsiva
            etiqueta="Stock de la sucursal"
            filas={visibles}
            clave={(p) => p.productoId}
            apagada={(p) => !p.activo}
            filaEnLista={(p) => (
              <Link
                to={`/inventario/${p.productoId}`}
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
                    <Link
                      to={`/inventario/${p.productoId}`}
                      className="enlace-texto inventario__nombre"
                    >
                      {p.nombre}
                    </Link>
                    <span className="texto-ayuda">
                      {[
                        p.familia.nombre,
                        ETIQUETA_DE_CONTROL[p.tipoControlStock],
                        p.ultimoMovimientoEn
                          ? `último movimiento ${fechaHoraDeLima(p.ultimoMovimientoEn)}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                ),
              },
              {
                id: 'saldo',
                encabezado: 'Saldo',
                alinear: 'derecha',
                sinSaltos: true,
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
                      <Boton
                        variante="texto"
                        onClick={() => setConMinimo(p)}
                        aria-label={`Mínimo de ${p.nombre}: ${p.stockMinimo ?? 'sin mínimo'}. Cambiar`}
                      >
                        {p.stockMinimo ?? 'Fijar'}
                      </Boton>
                    </span>
                  ),
              },
            ]}
          />
        )}
      </>
    );
  }

  return (
    <Pagina titulo="Inventario" ancho="ancho" {...(sucursalId !== '' ? { pie } : {})}>
      {sucursalId !== '' ? <SeccionesDeInventario actual="stock" /> : null}
      {hecho ? (
        <Aviso tipo="ok" titulo={hecho}>
          El kardex de cada producto ya lo muestra.
        </Aviso>
      ) : null}
      {contenido}
      {conMinimo ? (
        <MinimoHoja abierta onCerrar={() => setConMinimo(null)} producto={conMinimo} />
      ) : null}
    </Pagina>
  );
}

const plural = (cantidad: number, uno: string, varios: string) =>
  cantidad === 1 ? `${cantidad} ${uno}` : `${cantidad} ${varios}`;

/** La segunda línea de una fila: de qué familia es, cómo se controla y, si está dado de baja, que lo está. */
function ayudaDeProducto(p: StockProducto): string {
  const partes = [p.familia.nombre, ETIQUETA_DE_CONTROL[p.tipoControlStock]];
  if (!p.activo) partes.push('Dado de baja');
  return partes.join(' · ');
}

/** Lo que cuesta y vale lo que hay, y si está bajo su mínimo: la segunda línea de una fila en celular. */
function CostosDeProducto({ producto: p }: { producto: StockProducto }) {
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
function Saldo({ producto }: { producto: StockProducto }) {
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
