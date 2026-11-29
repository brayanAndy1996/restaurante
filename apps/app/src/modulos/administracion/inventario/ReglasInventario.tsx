import {
  Aviso,
  ErrorDeCarga,
  EtiquetaDeEstado,
  EsqueletoDeLista,
  EstadoVacio,
  IconoInventario,
  Interruptor,
  claseBoton,
} from '@restaurante/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { EtiquetaPendiente } from '../../../componentes/PendienteDeEnvio';
import { useEnvioPendiente } from '../../../lib/envios';
import { mensajeDeError } from '../../../lib/errores';
import { useSesionActiva } from '../../acceso/sesion';
import {
  CLAVES_INVENTARIO,
  consultarReglasDeSucursal,
  guardarReglasDeSucursal,
} from '../../inventario/inventario';
import '../../inventario/inventario.css';
import { MarcoDeAjustes } from '../MarcoDeAjustes';

/**
 * Ajustes › Inventario (007, criterio 52): la regla de la sucursal activa, "Bloquear la venta de productos por unidades
 * sin stock", con una línea que dice qué pasa con cada opción. Las porciones del día siempre bloquean al llegar a 0
 * (RF-69): lo que se elige aquí es solo lo de las unidades. El cambio rige desde la siguiente petición de cada mozo.
 */
export function ReglasInventarioPagina() {
  const sesion = useSesionActiva();
  const conInventario = sesion.modulos.includes('INVENTARIO');
  const sucursal = sesion.sucursal;

  if (!sucursal) {
    return (
      <MarcoDeAjustes actual="inventario">
        <Aviso tipo="alerta" titulo="Elige primero tu sucursal">
          Esta regla es de una sucursal.{' '}
          <Link to="/sucursal" className="enlace-texto">
            Elegir sucursal
          </Link>
        </Aviso>
      </MarcoDeAjustes>
    );
  }
  if (!conInventario) {
    return (
      <MarcoDeAjustes actual="inventario">
        <EstadoVacio icono={IconoInventario} titulo="El inventario no está en tu plan">
          Esta sucursal no tiene el módulo de Inventario. Pídelo a quien administra tu suscripción.
        </EstadoVacio>
      </MarcoDeAjustes>
    );
  }
  return <Reglas sucursalId={sucursal.id} nombre={sucursal.nombre} />;
}

function Reglas({ sucursalId, nombre }: { sucursalId: string; nombre: string }) {
  const clientes = useQueryClient();
  const { enviar } = useEnvioPendiente();
  const [pendiente, setPendiente] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);

  const consulta = useQuery({
    queryKey: CLAVES_INVENTARIO.reglas(sucursalId),
    queryFn: ({ signal }) => consultarReglasDeSucursal(sucursalId, signal),
    staleTime: 0,
  });
  const bloquea = consulta.data?.bloquearUnidadesSinStock;

  async function cambiar(valor: boolean) {
    setFallo(null);
    // El cambio se ve al instante; si la API no lo acepta, vuelve a como estaba.
    const clave = CLAVES_INVENTARIO.reglas(sucursalId);
    const antes = clientes.getQueryData<typeof consulta.data>(clave);
    clientes.setQueryData(clave, { sucursalId, bloquearUnidadesSinStock: valor });
    try {
      const respuesta = await enviar(
        (extra) => guardarReglasDeSucursal(sucursalId, { bloquearUnidadesSinStock: valor }, extra),
        setPendiente,
      );
      clientes.setQueryData(clave, respuesta);
      // El comandero lee esta regla: la próxima vez que la pida ya trae el valor nuevo.
      void clientes.invalidateQueries({ queryKey: ['inventario', 'reglas', sucursalId] });
    } catch (error) {
      clientes.setQueryData(clave, antes);
      setFallo(
        mensajeDeError(error, {
          PROHIBIDO: 'Solo el Administrador puede cambiar esta regla.',
          NO_ENCONTRADO: 'Esta sucursal ya no existe.',
        }),
      );
    }
  }

  return (
    <MarcoDeAjustes actual="inventario">
      <section className="formulario" aria-labelledby="titulo-reglas">
        <h2 className="formulario__titulo" id="titulo-reglas">
          Productos por unidades sin stock
        </h2>
        <p className="texto-ayuda">
          Se aplica a la sucursal {nombre}. Cada sucursal tiene la suya.
        </p>

        {consulta.isPending ? (
          <EsqueletoDeLista filas={1} conInicial={false} etiqueta="Cargando la regla" />
        ) : bloquea === undefined ? (
          <ErrorDeCarga
            titulo="No pudimos cargar la regla"
            onReintentar={() => void consulta.refetch()}
            reintentando={consulta.isFetching}
          >
            {mensajeDeError(consulta.error, {
              PROHIBIDO: 'Solo el Administrador puede ver esta regla.',
            })}
          </ErrorDeCarga>
        ) : (
          <>
            <Interruptor
              etiqueta="Bloquear la venta de productos por unidades sin stock"
              marcado={bloquea}
              onCambio={(valor) => void cambiar(valor)}
              ayuda={pendiente ? <EtiquetaPendiente /> : undefined}
            />
            {fallo ? (
              <Aviso tipo="error" titulo="No se guardó el cambio">
                {fallo} Lo dejamos como estaba.
              </Aviso>
            ) : null}
            <ul className="reglas-inventario__opciones" aria-label="Qué pasa con cada opción">
              <li data-vigente={bloquea}>
                <b>Activado: se bloquea</b>
                {bloquea ? <EtiquetaDeEstado tono="info">Vigente ahora</EtiquetaDeEstado> : null}
                El mozo no puede agregar más de lo que queda. Si el pedido no alcanza, no se envía y
                se le dice cuánto queda.
              </li>
              <li data-vigente={!bloquea}>
                <b>Desactivado: se avisa y se vende igual</b>
                {!bloquea ? <EtiquetaDeEstado tono="info">Vigente ahora</EtiquetaDeEstado> : null}
                El mozo ve «Quedan 2. Se enviará igual.» y el pedido sale. El saldo queda en
                negativo hasta que alguien cuente.
              </li>
            </ul>
            <p className="texto-ayuda">
              Los productos por porciones del día siempre se bloquean al llegar a 0: no se puede
              vender lo que Cocina no preparó.
            </p>
            <Link to="/inventario" className={claseBoton('secundario')}>
              Ver el stock de la sucursal
            </Link>
          </>
        )}
      </section>
    </MarcoDeAjustes>
  );
}
