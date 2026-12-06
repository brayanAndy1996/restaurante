import type { ProveedorRespuesta } from '@restaurante/contratos';
import {
  Aviso,
  Boton,
  CampoTexto,
  ContenidoDeFila,
  ErrorDeCarga,
  EsqueletoDeLista,
  EstadoVacio,
  EtiquetaDeEstado,
  IconoBuscar,
  IconoEditar,
  IconoMas,
  IconoPlan,
  TablaResponsiva,
  claseFila,
} from '@restaurante/ui';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Pagina } from '../../componentes/Pagina';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { useSesionActiva } from '../acceso/sesion';
import {
  CLAVES_COMPRAS,
  buscarProveedores,
  consultarProveedores,
  datosDeProveedor,
} from './compras';
import { rutasDeMercaderia, type LugarDeMercaderia } from './rutas';
import { SeccionesDeInventario } from './SeccionesDeInventario';
import { ProveedorHoja } from './ProveedorHoja';
import './inventario.css';

/** Más proveedores que esto y aparece la búsqueda. */
const PROVEEDORES_PARA_BUSCAR = 8;

/**
 * Proveedores (007, criterios 63 y 64): crear, editar y desactivar. Los proveedores son de la empresa: los ven todas sus
 * sucursales. Un proveedor no se borra; inactivo, no se ofrece en un ingreso nuevo y sus ingresos lo siguen mostrando.
 * Se abre desde Inventario (Supervisor y Administrador) y desde Mercadería en Caja (Cajero).
 */
export function ProveedoresPagina({ lugar }: { lugar: LugarDeMercaderia }) {
  const rutas = rutasDeMercaderia(lugar);
  const sesion = useSesionActiva();
  const sucursalId = sesion.sucursal?.id ?? '';
  const [texto, setTexto] = useState('');
  const [edicion, setEdicion] = useState<ProveedorRespuesta | 'nuevo' | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);

  const consulta = useQuery({
    queryKey: CLAVES_COMPRAS.proveedores(true),
    enabled: sucursalId !== '',
    queryFn: ({ signal }) => consultarProveedores({ incluirInactivos: true }, signal),
    staleTime: 0,
  });
  const todos = consulta.data;
  const visibles = useMemo(() => buscarProveedores(todos ?? [], texto), [todos, texto]);
  const inactivos = (todos ?? []).filter((p) => !p.activo).length;

  const pie = (
    <Boton variante="principal" bloque icono={IconoMas} onClick={() => setEdicion('nuevo')}>
      Nuevo proveedor
    </Boton>
  );

  let contenido;
  if (consulta.isPending) {
    contenido = <EsqueletoDeLista filas={5} conInicial={false} etiqueta="Cargando proveedores" />;
  } else if (!todos) {
    contenido = (
      <ErrorDeCarga
        titulo={
          consulta.error instanceof ErrorApi && consulta.error.sinConexion
            ? 'Sin conexión'
            : 'No pudimos cargar los proveedores'
        }
        onReintentar={() => void consulta.refetch()}
        reintentando={consulta.isFetching}
      >
        {mensajeDeError(consulta.error, {
          MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
          PROHIBIDO: 'Tu usuario no puede ver los proveedores.',
        })}
      </ErrorDeCarga>
    );
  } else if (todos.length === 0) {
    contenido = (
      <EstadoVacio
        icono={IconoPlan}
        titulo="Aún no tienes proveedores"
        accion={
          <Boton variante="principal" icono={IconoMas} onClick={() => setEdicion('nuevo')}>
            Nuevo proveedor
          </Boton>
        }
      >
        Agrega a quien te vende la mercadería para registrar sus ingresos con su factura.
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
        {todos.length > PROVEEDORES_PARA_BUSCAR || texto !== '' ? (
          <CampoTexto
            className="inventario__busqueda"
            etiqueta="Buscar"
            type="search"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Nombre o RUC"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        ) : null}
        <p className="texto-ayuda" role="status">
          {todos.length === 1 ? '1 proveedor' : `${todos.length} proveedores`}
          {inactivos > 0 ? ` · ${inactivos === 1 ? '1 inactivo' : `${inactivos} inactivos`}` : ''}
        </p>
        {visibles.length === 0 ? (
          <EstadoVacio icono={IconoBuscar} titulo="No encontramos proveedores">
            Ninguno coincide con «{texto.trim()}». Prueba con otra palabra o con el RUC.
          </EstadoVacio>
        ) : (
          <TablaResponsiva
            etiqueta="Proveedores"
            filas={visibles}
            clave={(p) => p.id}
            apagada={(p) => !p.activo}
            filaEnLista={(p) => (
              <button
                type="button"
                className={claseFila(!p.activo)}
                onClick={() => setEdicion(p)}
                aria-label={`${p.nombre}${p.activo ? '' : ' (inactivo)'}. Editar`}
              >
                <ContenidoDeFila
                  titulo={p.nombre}
                  ayuda={datosDeProveedor(p) ?? 'Sin RUC ni teléfono'}
                  apagada={!p.activo}
                  derecha={
                    p.activo ? (
                      <EtiquetaDeEstado tono="ok">Activo</EtiquetaDeEstado>
                    ) : (
                      <EtiquetaDeEstado tono="neutro">Inactivo</EtiquetaDeEstado>
                    )
                  }
                />
              </button>
            )}
            columnas={[
              { id: 'nombre', encabezado: 'Proveedor', celda: (p) => <b>{p.nombre}</b> },
              { id: 'ruc', encabezado: 'RUC', sinSaltos: true, celda: (p) => p.ruc ?? '—' },
              {
                id: 'telefono',
                encabezado: 'Teléfono',
                sinSaltos: true,
                celda: (p) => p.telefono ?? '—',
              },
              {
                id: 'estado',
                encabezado: 'Estado',
                celda: (p) =>
                  p.activo ? (
                    <EtiquetaDeEstado tono="ok">Activo</EtiquetaDeEstado>
                  ) : (
                    <EtiquetaDeEstado tono="neutro">Inactivo</EtiquetaDeEstado>
                  ),
              },
              {
                id: 'editar',
                encabezado: 'Editar',
                encabezadoOculto: true,
                alinear: 'derecha',
                celda: (p) => (
                  <Boton
                    icono={IconoEditar}
                    onClick={() => setEdicion(p)}
                    aria-label={`Editar ${p.nombre}`}
                  >
                    Editar
                  </Boton>
                ),
              },
            ]}
          />
        )}
      </>
    );
  }

  return (
    <Pagina
      titulo={lugar === 'caja' ? 'Proveedores' : 'Inventario'}
      ancho="ancho"
      {...(lugar === 'caja' ? { atras: rutas.atrasDeProveedores } : {})}
      {...(sucursalId !== '' ? { pie } : {})}
    >
      {lugar === 'inventario' ? <SeccionesDeInventario actual="proveedores" /> : null}
      {hecho ? (
        <Aviso tipo="ok" titulo={hecho}>
          Ya se puede elegir al registrar un ingreso.
        </Aviso>
      ) : null}
      {sucursalId === '' ? (
        <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
          La mercadería se recibe en una sucursal. Elígela arriba, junto a tu nombre.
        </Aviso>
      ) : (
        contenido
      )}
      <ProveedorHoja
        abierta={edicion !== null}
        onCerrar={() => setEdicion(null)}
        proveedor={edicion === 'nuevo' ? null : edicion}
        onGuardado={(p) => {
          setHecho(
            edicion === 'nuevo'
              ? `Proveedor «${p.nombre}» creado`
              : p.activo
                ? `Cambios en «${p.nombre}» guardados`
                : `«${p.nombre}» quedó inactivo`,
          );
        }}
      />
    </Pagina>
  );
}
