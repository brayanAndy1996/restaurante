import type { PlantillasEntrada } from '@restaurante/contratos';
import {
  MARCADORES_PLANTILLA,
  PLANTILLAS_POR_DEFECTO,
  textoDePlantilla,
  type TipoPlantilla,
} from '@restaurante/dominio/delivery';
import { Aviso, Boton, CampoAreaTexto, ErrorDeCarga, EsqueletoDeLista } from '@restaurante/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AvisoPendiente } from '../../../componentes/PendienteDeEnvio';
import { useEnvioPendiente } from '../../../lib/envios';
import { mensajeDeError } from '../../../lib/errores';
import { MarcoDeAjustes } from '../MarcoDeAjustes';
import { clavePlantillas, guardarPlantillas, leerPlantillas } from './delivery-ajustes';
import '../../delivery/delivery.css';

const TITULO_DE_TIPO: Record<TipoPlantilla, string> = {
  CONFIRMADO: 'Confirmado',
  RECHAZADO: 'Rechazado',
  LISTO_PARA_RECOGER: 'Listo para recoger',
  EN_CAMINO: 'En camino',
};

const DATOS_DE_EJEMPLO = {
  nombre: 'Rosa Quispe',
  numero: 1,
  total: '59.80',
  tiempo: '40 minutos',
  motivo: 'Se agotó un producto',
  restaurante: 'Sabor Norteño',
  sucursal: 'Miraflores',
};

/** `/administracion/mensajes-delivery` (criterios 3, 69 y 92): las cuatro plantillas de WhatsApp. */
export function MensajesAlClientePagina() {
  const consulta = useQuery({
    queryKey: clavePlantillas,
    queryFn: ({ signal }) => leerPlantillas(signal),
  });
  return (
    <MarcoDeAjustes actual="mensajes-delivery" ancho="estrecho">
      {consulta.isPending ? (
        <EsqueletoDeLista etiqueta="Cargando las plantillas" filas={4} conInicial={false} />
      ) : consulta.isError ? (
        <ErrorDeCarga
          titulo="No pudimos cargar las plantillas"
          onReintentar={() => void consulta.refetch()}
          reintentando={consulta.isFetching}
        >
          {mensajeDeError(consulta.error)}
        </ErrorDeCarga>
      ) : consulta.data ? (
        <Formulario plantillas={consulta.data.plantillas} />
      ) : null}
    </MarcoDeAjustes>
  );
}

function Formulario({
  plantillas,
}: {
  plantillas: { tipo: TipoPlantilla; texto: string; porDefecto: boolean }[];
}) {
  const clientes = useQueryClient();
  const envio = useEnvioPendiente();
  const [textos, setTextos] = useState<Record<TipoPlantilla, string>>(
    () =>
      Object.fromEntries(plantillas.map((p) => [p.tipo, p.texto])) as Record<TipoPlantilla, string>,
  );
  const [fallo, setFallo] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState('');
  const [guardando, setGuardando] = useState(false);

  /** Agrega el marcador al final del texto (criterio 92): simple y predecible en celular. */
  function insertarMarcador(tipo: TipoPlantilla, marcador: string) {
    setTextos((t) => ({ ...t, [tipo]: `${t[tipo] ?? ''}${marcador}` }));
  }

  async function guardar() {
    if (guardando) return;
    setFallo(null);
    setConfirmacion('');
    setGuardando(true);
    const entrada: PlantillasEntrada = {
      plantillas: plantillas.map((p) => ({
        tipo: p.tipo,
        texto: textos[p.tipo] === PLANTILLAS_POR_DEFECTO[p.tipo] ? null : textos[p.tipo],
      })),
    };
    try {
      const nueva = await envio.enviar((extra) => guardarPlantillas(entrada, extra));
      clientes.setQueryData(clavePlantillas, nueva);
      setTextos(
        Object.fromEntries(nueva.plantillas.map((p) => [p.tipo, p.texto])) as Record<
          TipoPlantilla,
          string
        >,
      );
      setConfirmacion('Plantillas guardadas.');
    } catch (error) {
      if (envio.sigueMontada()) setFallo(mensajeDeError(error));
    } finally {
      if (envio.sigueMontada()) setGuardando(false);
    }
  }

  return (
    <div className="formulario">
      <p className="texto-ayuda">
        Estos textos se usan para armar el enlace de WhatsApp al cliente. Los marcadores se
        reemplazan con los datos de cada pedido.
      </p>
      <AvisoPendiente pendiente={envio.pendiente} />
      {Object.keys(TITULO_DE_TIPO).map((clave) => {
        const tipo = clave as TipoPlantilla;
        const texto = textos[tipo] ?? '';
        return (
          <div key={tipo} className="formulario__grupo">
            <CampoAreaTexto
              etiqueta={TITULO_DE_TIPO[tipo]}
              value={texto}
              onChange={(e) => setTextos((t) => ({ ...t, [tipo]: e.target.value }))}
              rows={3}
            />
            <div className="pedidos__marcadores">
              {MARCADORES_PLANTILLA.map((m) => (
                <button
                  key={m}
                  type="button"
                  className="pedidos__marcador"
                  onClick={() => insertarMarcador(tipo, m)}
                >
                  {m}
                </button>
              ))}
            </div>
            {texto !== PLANTILLAS_POR_DEFECTO[tipo] ? (
              <Boton
                variante="texto"
                onClick={() => setTextos((t) => ({ ...t, [tipo]: PLANTILLAS_POR_DEFECTO[tipo] }))}
              >
                Volver al texto original
              </Boton>
            ) : null}
            <p className="pedidos__vista-previa">{textoDePlantilla(texto, DATOS_DE_EJEMPLO)}</p>
          </div>
        );
      })}
      {fallo ? (
        <Aviso tipo="error" titulo="No pudimos guardar">
          {fallo}
        </Aviso>
      ) : null}
      {confirmacion ? <Aviso tipo="ok" titulo={confirmacion} /> : null}
      <Boton
        variante="principal"
        bloque
        cargando={guardando}
        textoCargando={envio.pendiente ? 'Pendiente de envío' : 'Guardando…'}
        onClick={() => void guardar()}
      >
        Guardar
      </Boton>
    </div>
  );
}
