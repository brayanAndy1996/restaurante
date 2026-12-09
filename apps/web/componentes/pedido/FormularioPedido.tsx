'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { CondicionesPedido, PedidoWebEntrada } from '@restaurante/contratos';
import { ErrorApi } from '@/lib/api';
import {
  CARRITO_VACIO,
  guardarCarrito,
  leerCarrito,
  type CarritoGuardado,
} from '@/lib/carrito-guardado';
import {
  AVISO_REINTENTO_AGOTADO,
  AVISO_SIN_CONEXION,
  FORMULARIO_VACIO,
  LARGO_DIRECCION,
  LARGO_NOMBRE,
  LARGO_RUC,
  NOMBRE_DE_FORMA_DE_PAGO,
  NOMBRE_DE_MODALIDAD,
  ORDEN_DE_CAMPOS,
  celularConMascara,
  cuerpoDelPedido,
  digitosDeCelular,
  digitosDeRuc,
  firmaDelPedido,
  modalidadesDe,
  montoEscrito,
  motivoDeBloqueo,
  traducirRechazo,
  type AvisoDeFormulario,
  type CampoFormulario,
  type DatosFormulario,
  type ErroresFormulario,
  type Modalidad,
  type Rechazo,
} from '@/lib/formulario-pedido';
import { ESPERAS_REINTENTO_MS, REINTENTOS_DE_SERVIDOR, esReintentable } from '@/lib/llamados';
import { nuevoId, nombresDeOpciones, type LineaPedido, type ProductoMesa } from '@/lib/pedido';
import {
  borrarEnvioPendiente,
  crearPedidoWeb,
  guardarCliente,
  guardarEnvioPendiente,
  guardarResumenWhatsapp,
  guardarUltimoPedido,
  leerCliente,
  leerEnvioPendiente,
  leerUltimoPedido,
  olvidarCliente,
  type PedidoCreado,
} from '@/lib/pedido-web';
import type { ProductoParaPrecio } from '@/lib/reglas';
import { Icono } from '../Iconos';
import { CampoDeTexto, Casilla, GrupoDeOpciones, MensajeDeError, describedBy } from './Campos';
import { cargarCalculos, type Calculos } from './cargar-calculos';

/** Lo que el formulario necesita de cada plato: el nombre y lo que `calcularLinea` pide (no la foto ni la descripción). */
export type ProductoDeFormulario = ProductoParaPrecio & Pick<ProductoMesa, 'nombre'>;

interface Props {
  empresaSlug: string;
  sucursalSlug: string;
  /**
   * El texto del consentimiento (`TEXTO_CONSENTIMIENTO` de `packages/dominio`) con el nombre del restaurante en su
   * lugar: lo arma la página en el servidor, así este archivo no importa nada de `packages/dominio` que comparta
   * archivo con `decimal.js` (criterio 102).
   */
  textoConsentimiento: string;
  /** `largoNota`: lo más que cabe en la nota del pedido (140). */
  largoNota: number;
  condiciones: CondicionesPedido;
  productos: ProductoDeFormulario[];
  /** `POLITICA_PRIVACIDAD_URL`; sin ella, la frase se dice igual pero sin el enlace. */
  politicaUrl: string | null;
}

const SOLO_DIGITOS = 'numeric' as const;
const SIN_PROBLEMAS: ReadonlyMap<string, string> = new Map();

/** El monto tal como llegó, mientras se descargan los cálculos (`calculos.ts`) que lo dan formato y lo leen en voz alta. */
function MontoProvisional({ valor }: { valor: string }) {
  return <>S/&nbsp;{valor}</>;
}

/** Espera `ms`, o menos si se cancela. */
function esperar(ms: number, señal: AbortSignal): Promise<void> {
  return new Promise((resolver) => {
    const temporizador = setTimeout(resolver, ms);
    señal.addEventListener(
      'abort',
      () => {
        clearTimeout(temporizador);
        resolver();
      },
      { once: true },
    );
  });
}

type ResultadoDelEnvio =
  | { tipo: 'creado'; pedido: PedidoCreado }
  | { tipo: 'rechazado'; error: ErrorApi }
  | { tipo: 'agotado' }
  | { tipo: 'cancelado' };

/**
 * El texto del consentimiento con el nombre del restaurante en su lugar y "política de privacidad" como enlace
 * (subrayado, dentro de la etiqueta: tocarlo abre la política, no marca la casilla).
 */
function textoDelConsentimiento(texto: string, politicaUrl: string | null): ReactNode {
  const frase = 'política de privacidad';
  const posicion = texto.indexOf(frase);
  if (politicaUrl === null || posicion < 0) return texto;
  return (
    <>
      {texto.slice(0, posicion)}
      <a href={politicaUrl} target="_blank" rel="noopener noreferrer">
        {frase}
      </a>
      {texto.slice(posicion + frase.length)}
    </>
  );
}

function AvisoDelFormulario({
  aviso,
  hrefCarta,
  hrefPedido,
}: {
  aviso: AvisoDeFormulario;
  hrefCarta: string;
  hrefPedido: string | null;
}) {
  return (
    <div className={`aviso aviso--${aviso.tono}`} role={aviso.rol}>
      <Icono nombre={aviso.icono} />
      <div className="aviso__cuerpo">
        <p>{aviso.texto}</p>
        {aviso.conEnlaceAlPedido && hrefPedido ? (
          <a className="enlace" href={hrefPedido}>
            Ver mi pedido
          </a>
        ) : null}
        {aviso.conEnlaceALaCarta ? (
          <a className="enlace" href={hrefCarta}>
            Volver a la carta
          </a>
        ) : null}
      </div>
    </div>
  );
}

/**
 * La página de datos del pedido web (8b, criterios 97, 98 y 104): lee el carrito de `localStorage`, pide la modalidad
 * y los datos, enseña el resumen con los montos de `packages/dominio` y envía el pedido. El `id` se genera al pulsar
 * "Enviar pedido" y se conserva hasta una respuesta final (201 o 4xx): sin red, o con un 409 `CONFLICTO` o un 5xx, se
 * reintenta con el mismo `id` (1, 2 y 5 s; sin red, hasta 10 s), así el local nunca recibe dos veces el mismo pedido.
 * Con el 201 el carrito se vacía y la página pasa a `/pedido/<id>` (T38).
 */
export function FormularioPedido({
  empresaSlug,
  sucursalSlug,
  textoConsentimiento,
  largoNota,
  condiciones,
  productos,
  politicaUrl,
}: Props) {
  const router = useRouter();
  const hrefCarta = `/${empresaSlug}/${sucursalSlug}`;
  const modalidades = useMemo(() => modalidadesDe(condiciones), [condiciones]);
  const mapa = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);
  const nombreDeOpcion = useMemo(
    () => (id: string) => {
      for (const p of productos) {
        for (const g of p.grupos) {
          const m = g.modificadores.find((o) => o.id === id);
          if (m) return m.nombre;
        }
      }
      return undefined;
    },
    [productos],
  );

  const [carrito, setCarrito] = useState<CarritoGuardado | null>(null);
  const [datos, setDatos] = useState<DatosFormulario>({
    ...FORMULARIO_VACIO,
    // Con una sola modalidad el formulario arranca ya decidido (`PRODUCT.md`, "Decisiones abiertas").
    modalidad: modalidades.length === 1 ? modalidades[0]! : null,
  });
  const [tocados, setTocados] = useState<ReadonlySet<CampoFormulario>>(new Set());
  const [intentado, setIntentado] = useState(false);
  const [erroresDeLaApi, setErroresDeLaApi] = useState<ErroresFormulario>({});
  const [minimoDeLaApi, setMinimoDeLaApi] = useState<string | null>(null);
  const [rechazadas, setRechazadas] = useState<ReadonlyMap<string, string>>(new Map());
  const [aviso, setAviso] = useState<AvisoDeFormulario | null>(null);
  const [fase, setFase] = useState<'libre' | 'enviando' | 'enviado'>('libre');
  const [ultimoPedido, setUltimoPedido] = useState<string | null>(null);
  const [calculos, setCalculos] = useState<Calculos | null>(null);
  const [falloLaCarga, setFalloLaCarga] = useState(false);
  const cancelar = useRef<AbortController | null>(null);
  const barra = useRef<HTMLDivElement>(null);
  const zonaDelAviso = useRef<HTMLDivElement>(null);

  // --- Lo que hay en el navegador (después de montar, para no desajustar el HTML del servidor) ---
  useEffect(() => {
    setCarrito(leerCarrito(empresaSlug, sucursalSlug));
    setUltimoPedido(leerUltimoPedido(empresaSlug, sucursalSlug));
    const guardado = leerCliente(empresaSlug, sucursalSlug);
    if (guardado) {
      setDatos((d) => ({
        ...d,
        nombre: guardado.nombre,
        celular: digitosDeCelular(guardado.celular),
        direccion: guardado.direccion,
        recordar: true,
      }));
    }
    const envio = cancelar;
    return () => envio.current?.abort();
  }, [empresaSlug, sucursalSlug]);

  // --- Los cálculos con `decimal.js` se bajan aparte, apenas monta (criterio 102): los campos ya se pueden llenar ---
  useEffect(() => {
    let activo = true;
    cargarCalculos().then(
      (bloque) => {
        if (activo) setCalculos(bloque);
      },
      () => {
        if (activo) setFalloLaCarga(true);
      },
    );
    return () => {
      activo = false;
    };
  }, []);
  const Monto = calculos?.Monto ?? MontoProvisional;

  const lineas = useMemo<readonly LineaPedido[]>(() => carrito?.lineas ?? [], [carrito]);

  // --- Montos y líneas: todo de `packages/dominio` (criterio 97), con la carta de hace 30 s como mucho ---
  const resumen = useMemo(
    () =>
      calculos
        ? calculos.resumir({
            lineas,
            productos: mapa,
            rechazadas,
            modalidad: datos.modalidad,
            distrito: datos.distrito,
            condiciones,
          })
        : null,
    [calculos, lineas, mapa, rechazadas, datos.modalidad, datos.distrito, condiciones],
  );
  const problemas = resumen?.problemas ?? SIN_PROBLEMAS;
  const totales = resumen?.totales ?? null;
  const faltaMinimo = resumen?.faltaMinimo ?? '0.00';
  const faltaElMinimo = faltaMinimo !== '0.00';

  const pagaConEscrito = datos.formaPago === 'EFECTIVO' ? montoEscrito(datos.pagaCon) : null;
  const errores = useMemo<ErroresFormulario>(
    () => (calculos ? calculos.validar(datos, condiciones, totales) : {}),
    [datos, condiciones, calculos, totales],
  );
  const hayProblemasEnLineas = problemas.size > 0;
  const motivo =
    resumen === null
      ? falloLaCarga
        ? 'No pudimos cargar tu pedido. Revisa tu conexión y vuelve a abrir esta página.'
        : 'Un momento, estamos calculando tu pedido.'
      : motivoDeBloqueo(errores, { hayProblemasEnLineas, faltaElMinimo });
  const bloqueado = motivo !== null || totales === null;
  const vuelto =
    calculos && totales && pagaConEscrito ? calculos.vueltoDe(totales, pagaConEscrito) : null;

  // --- El aviso va arriba del formulario y el cliente acaba de pulsar "Enviar" abajo: se le lleva hasta él ---
  useEffect(() => {
    if (!aviso) return;
    const sinMovimiento = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    zonaDelAviso.current?.scrollIntoView?.({
      block: 'center',
      behavior: sinMovimiento ? 'auto' : 'smooth',
    });
  }, [aviso]);

  // --- La barra fija mide su alto para que el último campo no quede tapado ---
  const hayBarra = carrito !== null && lineas.length > 0;
  useEffect(() => {
    const elemento = barra.current;
    const carta = elemento?.closest<HTMLElement>('.carta');
    if (!elemento || !carta || typeof ResizeObserver === 'undefined') return;
    const medir = () => carta.style.setProperty('--altura-barra', `${elemento.offsetHeight}px`);
    const observador = new ResizeObserver(medir);
    observador.observe(elemento);
    medir();
    return () => observador.disconnect();
  }, [hayBarra]);

  // --- Lo que se ve debajo de cada campo: lo de la API manda; el resto, cuando el cliente ya pasó por el campo ---
  const verError = (campo: CampoFormulario): string | undefined =>
    erroresDeLaApi[campo] ?? (tocados.has(campo) || intentado ? errores[campo] : undefined);
  const tocar = (campo: CampoFormulario) =>
    setTocados((previos) => (previos.has(campo) ? previos : new Set(previos).add(campo)));

  function cambiar<K extends keyof DatosFormulario>(campo: K, valor: DatosFormulario[K]) {
    setDatos((d) => ({ ...d, [campo]: valor }));
    // Lo que la API dijo de ese campo ya no vale: el cliente lo está corrigiendo (y al cambiar la forma de pago,
    // "con cuánto pagas" también).
    setErroresDeLaApi((e) => {
      const afectados: CampoFormulario[] =
        campo === 'formaPago' ? ['formaPago', 'pagaCon'] : [campo as CampoFormulario];
      if (!afectados.some((c) => e[c] !== undefined)) return e;
      const resto = { ...e };
      for (const c of afectados) delete resto[c];
      return resto;
    });
    if (campo === 'modalidad' || campo === 'distrito') setMinimoDeLaApi(null);
    setAviso((a) => (a && a.rol === 'alert' ? null : a));
  }

  function enfocarElPrimero() {
    const primero = ORDEN_DE_CAMPOS.find((campo) => errores[campo] !== undefined);
    if (primero) document.getElementById(`c-${primero}`)?.focus();
  }

  // --- El envío (criterio 98) ---
  async function intentarEnvio(
    cuerpo: PedidoWebEntrada,
    señal: AbortSignal,
  ): Promise<ResultadoDelEnvio> {
    let sinRed = 0;
    let delServidor = 0;
    for (;;) {
      try {
        const pedido = await crearPedidoWeb(empresaSlug, sucursalSlug, cuerpo);
        return { tipo: 'creado', pedido };
      } catch (causa) {
        if (señal.aborted) return { tipo: 'cancelado' };
        const error = causa instanceof ErrorApi ? causa : new ErrorApi(500, 'Error inesperado');
        if (error.esDeRed) {
          setAviso(AVISO_SIN_CONEXION);
          const espera = ESPERAS_REINTENTO_MS[Math.min(sinRed, ESPERAS_REINTENTO_MS.length - 1)]!;
          sinRed += 1;
          await esperar(espera, señal);
        } else if (esReintentable(error)) {
          if (delServidor >= REINTENTOS_DE_SERVIDOR) return { tipo: 'agotado' };
          const espera = ESPERAS_REINTENTO_MS[delServidor]!;
          delServidor += 1;
          await esperar(espera, señal);
        } else {
          return { tipo: 'rechazado', error };
        }
        if (señal.aborted) return { tipo: 'cancelado' };
      }
    }
  }

  function aplicarRechazo(rechazo: Rechazo) {
    setAviso(rechazo.aviso);
    setErroresDeLaApi(rechazo.campos);
    setMinimoDeLaApi(rechazo.minimo);
    if (rechazo.lineas.size > 0) {
      const marcadas = new Map(rechazadas);
      for (const [posicion, texto] of rechazo.lineas) {
        const linea = lineas[posicion];
        if (linea) marcadas.set(linea.clave, texto);
      }
      setRechazadas(marcadas);
    }
    const campo = ORDEN_DE_CAMPOS.find((c) => rechazo.campos[c] !== undefined);
    if (campo) setTimeout(() => document.getElementById(`c-${campo}`)?.focus(), 0);
  }

  async function enviar() {
    const cuerpo = cuerpoDelPedido(datos, lineas, condiciones);
    const firma = await firmaDelPedido(cuerpo);
    // El mismo pedido que un envío que quedó a medias, con el mismo `id`; otro pedido, un `id` nuevo.
    const previo = leerEnvioPendiente(empresaSlug, sucursalSlug);
    const id = previo && previo.firma === firma ? previo.id : nuevoId();
    guardarEnvioPendiente(empresaSlug, sucursalSlug, { id, firma });

    const control = new AbortController();
    cancelar.current?.abort();
    cancelar.current = control;
    const recordar = datos.recordar;
    const aRecordar = {
      nombre: datos.nombre.trim(),
      celular: datos.celular,
      direccion: datos.direccion.trim(),
    };
    setFase('enviando');
    setAviso(null);
    setErroresDeLaApi({});
    setMinimoDeLaApi(null);

    const resultado = await intentarEnvio({ ...cuerpo, id } as PedidoWebEntrada, control.signal);
    if (resultado.tipo === 'cancelado') return;
    if (resultado.tipo === 'creado') {
      borrarEnvioPendiente(empresaSlug, sucursalSlug);
      guardarUltimoPedido(empresaSlug, sucursalSlug, resultado.pedido.id);
      guardarResumenWhatsapp(
        empresaSlug,
        sucursalSlug,
        resultado.pedido.id,
        resultado.pedido.whatsappUrl,
      );
      if (recordar) guardarCliente(empresaSlug, sucursalSlug, aRecordar);
      else olvidarCliente(empresaSlug, sucursalSlug);
      guardarCarrito(empresaSlug, sucursalSlug, CARRITO_VACIO);
      setAviso(null);
      setFase('enviado');
      router.push(`${hrefCarta}/pedido/${resultado.pedido.id}`);
      return;
    }
    setFase('libre');
    if (resultado.tipo === 'agotado') {
      // Se conserva el envío (y su `id`): al pulsar otra vez se reintenta sin duplicar.
      setAviso(AVISO_REINTENTO_AGOTADO);
      return;
    }
    // Una respuesta final: el `id` ya no sirve. Un pedido corregido es otro envío.
    borrarEnvioPendiente(empresaSlug, sucursalSlug);
    aplicarRechazo(traducirRechazo(resultado.error, nombreDeOpcion));
  }

  function alEnviar(evento: FormEvent) {
    evento.preventDefault();
    if (fase !== 'libre') return;
    setIntentado(true);
    if (bloqueado) {
      enfocarElPrimero();
      return;
    }
    void enviar();
  }

  // ---------------------------------------------------------------------------------------------------
  if (carrito === null) {
    return (
      <p className="formulario__estado" role="status">
        Cargando tu pedido…
      </p>
    );
  }

  if (lineas.length === 0) {
    return (
      <div className="formulario__vacio">
        <div className="aviso aviso--info" role="status">
          <Icono nombre="info" />
          <div className="aviso__cuerpo">
            <p className="aviso__titulo">Tu pedido está vacío</p>
            <p>Elige tus platos en la carta y vuelve aquí para enviarlo.</p>
          </div>
        </div>
        <a className="boton-principal boton-principal--centro" href={hrefCarta}>
          Ver la carta
        </a>
      </div>
    );
  }

  const unaSolaModalidad = modalidades.length === 1;
  const tituloDeDatos = unaSolaModalidad
    ? datos.modalidad === 'ENVIO'
      ? 'Tus datos para el delivery'
      : 'Tus datos para recoger'
    : 'Tus datos';
  const enEnvio = datos.modalidad === 'ENVIO';
  const distritos = condiciones.costoEnvio.distritos;
  const porDistrito = enEnvio && condiciones.costoEnvio.modo === 'POR_DISTRITO';
  const textoDeMinimo =
    faltaElMinimo && condiciones.pedidoMinimo ? (
      <>
        El pedido mínimo para delivery es <Monto valor={condiciones.pedidoMinimo} />. Te faltan{' '}
        <Monto valor={faltaMinimo} />
      </>
    ) : (
      minimoDeLaApi
    );
  const enlaceAlPedido = ultimoPedido ? `${hrefCarta}/pedido/${ultimoPedido}` : null;
  const enviando = fase !== 'libre';

  return (
    <form className="formulario" onSubmit={alEnviar} noValidate>
      <a className="volver" href={hrefCarta}>
        Volver a la carta
      </a>

      <div ref={zonaDelAviso}>
        {aviso ? (
          <AvisoDelFormulario aviso={aviso} hrefCarta={hrefCarta} hrefPedido={enlaceAlPedido} />
        ) : null}
      </div>

      {!unaSolaModalidad ? (
        <section className="bloque" aria-labelledby="t-modalidad">
          <h2 id="t-modalidad" className="sr">
            Cómo quieres tu pedido
          </h2>
          <fieldset className="grupo" aria-describedby="c-modalidad-error">
            <legend>¿Cómo quieres tu pedido?</legend>
            <div className="segmentos">
              {modalidades.map((modalidad, i) => (
                <label key={modalidad} className="segmento">
                  <input
                    type="radio"
                    id={i === 0 ? 'c-modalidad' : undefined}
                    name="modalidad"
                    value={modalidad}
                    checked={datos.modalidad === modalidad}
                    onChange={() => cambiar('modalidad', modalidad as Modalidad)}
                  />
                  <span>
                    {datos.modalidad === modalidad ? <Icono nombre="check" pequeno /> : null}
                    {NOMBRE_DE_MODALIDAD[modalidad]}
                  </span>
                </label>
              ))}
            </div>
            <MensajeDeError id="c-modalidad" error={verError('modalidad')} />
          </fieldset>
        </section>
      ) : null}

      <section className="bloque" aria-labelledby="t-datos">
        <h2 id="t-datos">{tituloDeDatos}</h2>
        <CampoDeTexto
          id="c-nombre"
          etiqueta="Tu nombre"
          valor={datos.nombre}
          alCambiar={(v) => cambiar('nombre', v)}
          alSalir={() => tocar('nombre')}
          error={verError('nombre')}
          autoComplete="name"
          maxLength={LARGO_NOMBRE}
        />
        <CampoDeTexto
          id="c-celular"
          etiqueta="Tu celular"
          type="tel"
          inputMode={SOLO_DIGITOS}
          valor={celularConMascara(datos.celular)}
          alCambiar={(v) => cambiar('celular', digitosDeCelular(v))}
          alSalir={() => tocar('celular')}
          error={verError('celular')}
          autoComplete="tel"
          placeholder="987 111 222"
          ayuda="El local te escribe o te llama a este número para confirmar."
        />
        {enEnvio ? (
          <>
            <CampoDeTexto
              id="c-direccion"
              etiqueta="Dirección"
              valor={datos.direccion}
              alCambiar={(v) => cambiar('direccion', v)}
              alSalir={() => tocar('direccion')}
              error={verError('direccion')}
              autoComplete="street-address"
              maxLength={LARGO_DIRECCION}
              placeholder="Av. Larco 345, dpto. 502"
            />
            <CampoDeTexto
              id="c-referencia"
              etiqueta="Referencia"
              valor={datos.referencia}
              alCambiar={(v) => cambiar('referencia', v)}
              alSalir={() => tocar('referencia')}
              error={verError('referencia')}
              maxLength={LARGO_DIRECCION}
              placeholder="Frente al parque"
            />
            {porDistrito ? (
              distritos.length > 8 ? (
                <div className="campo">
                  <label htmlFor="c-distrito">Distrito</label>
                  <div
                    className={
                      verError('distrito')
                        ? 'campo__entrada campo__entrada--error'
                        : 'campo__entrada'
                    }
                  >
                    <select
                      id="c-distrito"
                      name="distrito"
                      value={datos.distrito}
                      onChange={(e) => cambiar('distrito', e.target.value)}
                      onBlur={() => tocar('distrito')}
                      aria-invalid={verError('distrito') ? true : undefined}
                      aria-describedby={describedBy('c-distrito', false)}
                    >
                      <option value="">Elige tu distrito</option>
                      {distritos.map((d) => (
                        <option key={d.nombre} value={d.nombre}>
                          {d.nombre}
                        </option>
                      ))}
                    </select>
                  </div>
                  <MensajeDeError id="c-distrito" error={verError('distrito')} />
                </div>
              ) : (
                <GrupoDeOpciones
                  id="c-distrito"
                  leyenda="Distrito"
                  opciones={distritos.map((d) => ({
                    valor: d.nombre,
                    etiqueta: d.nombre,
                    extra: <Monto valor={d.costo} />,
                  }))}
                  valor={datos.distrito || null}
                  alCambiar={(v) => cambiar('distrito', v)}
                  error={verError('distrito')}
                />
              )
            ) : null}
          </>
        ) : null}
      </section>

      <section className="bloque" aria-labelledby="t-pago">
        <h2 id="t-pago">Pago</h2>
        <GrupoDeOpciones
          id="c-formaPago"
          leyenda="Forma de pago"
          opciones={condiciones.formasPago.map((forma) => ({
            valor: forma,
            etiqueta: NOMBRE_DE_FORMA_DE_PAGO[forma],
          }))}
          valor={datos.formaPago}
          alCambiar={(v) => cambiar('formaPago', v)}
          error={verError('formaPago')}
        />
        {datos.formaPago === 'EFECTIVO' ? (
          <CampoDeTexto
            id="c-pagaCon"
            etiqueta="¿Con cuánto pagas?"
            opcional
            inputMode={SOLO_DIGITOS}
            valor={datos.pagaCon}
            alCambiar={(v) => cambiar('pagaCon', v)}
            alSalir={() => tocar('pagaCon')}
            error={verError('pagaCon')}
            prefijo="S/"
            placeholder="100"
            ayuda="Así el local lleva tu vuelto listo."
          />
        ) : null}
        <Casilla
          id="c-conFactura"
          marcada={datos.conFactura}
          alCambiar={(v) => cambiar('conFactura', v)}
        >
          ¿Necesitas factura?
        </Casilla>
        {datos.conFactura ? (
          <div className="revelar">
            <CampoDeTexto
              id="c-ruc"
              etiqueta="RUC"
              inputMode={SOLO_DIGITOS}
              valor={datos.ruc}
              alCambiar={(v) => cambiar('ruc', digitosDeRuc(v))}
              alSalir={() => tocar('ruc')}
              error={verError('ruc')}
              maxLength={LARGO_RUC}
              placeholder="20123456789"
            />
          </div>
        ) : null}
      </section>

      <div className="bloque campo">
        <label htmlFor="c-nota">
          Nota para el pedido<span className="campo__opcional"> (opcional)</span>
        </label>
        <textarea
          id="c-nota"
          name="nota"
          value={datos.nota}
          maxLength={largoNota}
          onChange={(e) => cambiar('nota', e.target.value)}
          aria-describedby="c-nota-contador"
          placeholder="Sin cebolla, el ají aparte…"
        />
        <p id="c-nota-contador" className="campo__contador">
          {datos.nota.length} de {largoNota}
        </p>
      </div>

      <section className="bloque" aria-labelledby="t-resumen">
        <h2 id="t-resumen">Tu pedido</h2>
        <ul className="lineas">
          {lineas.map((linea) => {
            const producto = mapa.get(linea.productoId);
            const problema = problemas.get(linea.clave);
            const precio = resumen?.precios.get(linea.clave) ?? null;
            const opciones = producto ? nombresDeOpciones(producto, linea.modificadorIds) : [];
            const nombre = producto?.nombre ?? 'Plato que ya no está en la carta';
            return (
              <li key={linea.clave} className={problema ? 'linea--agotada' : undefined}>
                <div className="linea__cabecera">
                  <h3 className="linea__nombre">
                    {linea.cantidad} × {nombre}
                  </h3>
                  {precio ? (
                    <p className="precio">
                      <Monto valor={precio} />
                    </p>
                  ) : null}
                </div>
                {opciones.length > 0 ? (
                  <p className="linea__detalle">{opciones.join(' · ')}</p>
                ) : null}
                {linea.observacion ? (
                  <p className="linea__detalle">Indicaciones: {linea.observacion}</p>
                ) : null}
                {problema ? (
                  <p className="linea__motivo">
                    <span className="etiqueta etiqueta--error">
                      <Icono nombre="alerta" />
                      {problema}
                    </span>
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
        <a className="boton-texto" href={hrefCarta}>
          Cambiar mi pedido
        </a>
        {totales ? (
          <dl className="montos">
            <div>
              <dt>Subtotal</dt>
              <dd>
                <Monto valor={totales.subtotal} />
              </dd>
            </div>
            {enEnvio ? (
              <div>
                <dt>Envío</dt>
                <dd>
                  {totales.pendiente === 'A_COORDINAR' ? (
                    'a coordinar'
                  ) : totales.pendiente === 'DISTRITO' ? (
                    'elige tu distrito'
                  ) : (
                    <Monto valor={totales.costoEnvio ?? '0.00'} />
                  )}
                </dd>
              </div>
            ) : null}
            <div className="montos__total">
              <dt>Total</dt>
              <dd>
                <Monto valor={totales.total} />
              </dd>
            </div>
            {vuelto !== null ? (
              <div>
                <dt>Vuelto</dt>
                <dd>
                  <Monto valor={vuelto} />
                </dd>
              </div>
            ) : null}
          </dl>
        ) : resumen === null ? (
          <p className="aviso-lineal" role="status">
            {falloLaCarga ? 'No pudimos cargar tu pedido.' : 'Calculando tu pedido…'}
          </p>
        ) : (
          <p className="aviso-lineal" role="alert">
            <Icono nombre="alerta" pequeno />
            <span>Tu pedido es demasiado grande. Quita algo para poder enviarlo.</span>
          </p>
        )}
        {textoDeMinimo ? (
          <p className="aviso-lineal" role="status">
            <Icono nombre="alerta" pequeno />
            <span>{textoDeMinimo}</span>
          </p>
        ) : null}
      </section>

      <div className="bloque">
        <Casilla
          id="c-consentimiento"
          marcada={datos.consentimiento}
          alCambiar={(v) => {
            cambiar('consentimiento', v);
            tocar('consentimiento');
          }}
          error={verError('consentimiento')}
        >
          {textoDelConsentimiento(textoConsentimiento, politicaUrl)}
        </Casilla>
        <Casilla
          id="c-recordar"
          marcada={datos.recordar}
          alCambiar={(v) => {
            cambiar('recordar', v);
            // Quitar la marca borra lo guardado de una vez: "recordar" es del cliente, no del local.
            if (!v) olvidarCliente(empresaSlug, sucursalSlug);
          }}
        >
          Recordar mis datos en este celular
        </Casilla>
      </div>

      <div className="barra" ref={barra}>
        <div className="barra__contenido">
          {motivo && !enviando ? (
            <p id="motivo-envio" className="barra__motivo">
              {motivo}
            </p>
          ) : null}
          <button
            type="submit"
            className="boton-principal boton-principal--centro"
            aria-disabled={bloqueado || enviando}
            aria-describedby={motivo && !enviando ? 'motivo-envio' : undefined}
          >
            {fase === 'libre'
              ? 'Enviar pedido'
              : fase === 'enviando'
                ? 'Enviando…'
                : 'Pedido enviado'}
          </button>
        </div>
      </div>
    </form>
  );
}
