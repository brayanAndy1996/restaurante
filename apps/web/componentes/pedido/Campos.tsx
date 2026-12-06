import type { ReactNode } from 'react';
import { Icono } from '../Iconos';

/**
 * Las piezas del formulario de datos (8b, criterios 97 y 104; `DESIGN.md`, "Campos del formulario de datos"): cada
 * campo con su etiqueta siempre visible, su ayuda y su error enlazados con `aria-describedby`, y el error en una
 * región `aria-live` que ya existe (vacía) antes de que aparezca el texto, para que el lector de pantalla lo diga.
 */

/** Los ids que enlazan un control con su ayuda y su error. */
const idDeAyuda = (id: string) => `${id}-ayuda`;
const idDeError = (id: string) => `${id}-error`;

/** Lo que el control apunta con `aria-describedby`: la ayuda (si hay) y el error (siempre, aunque esté vacío). */
export function describedBy(id: string, conAyuda: boolean): string {
  return conAyuda ? `${idDeAyuda(id)} ${idDeError(id)}` : idDeError(id);
}

export function MensajeDeError({ id, error }: { id: string; error: string | undefined }) {
  return (
    <p id={idDeError(id)} className="campo__error" aria-live="polite">
      {error ? (
        <>
          <Icono nombre="alerta" pequeno />
          <span>{error}</span>
        </>
      ) : null}
    </p>
  );
}

interface PropsDeTexto {
  id: string;
  etiqueta: string;
  valor: string;
  alCambiar: (valor: string) => void;
  alSalir?: () => void;
  error?: string;
  ayuda?: string;
  autoComplete?: string;
  inputMode?: 'numeric' | 'text';
  type?: 'text' | 'tel';
  maxLength?: number;
  placeholder?: string;
  opcional?: boolean;
  /** Un texto fijo a la izquierda de lo que se escribe ("S/"). */
  prefijo?: string;
}

/** Un campo de una línea: "Tu nombre", "Tu celular", "Dirección", "Referencia", "RUC", "¿Con cuánto pagas?". */
export function CampoDeTexto({
  id,
  etiqueta,
  valor,
  alCambiar,
  alSalir,
  error,
  ayuda,
  autoComplete,
  inputMode,
  type = 'text',
  maxLength,
  placeholder,
  opcional,
  prefijo,
}: PropsDeTexto) {
  return (
    <div className="campo">
      <label htmlFor={id}>
        {etiqueta}
        {opcional ? <span className="campo__opcional"> (opcional)</span> : null}
      </label>
      {ayuda ? (
        <p id={idDeAyuda(id)} className="campo__ayuda">
          {ayuda}
        </p>
      ) : null}
      <div className={error ? 'campo__entrada campo__entrada--error' : 'campo__entrada'}>
        {prefijo ? (
          <span className="campo__prefijo" aria-hidden="true">
            {prefijo}
          </span>
        ) : null}
        <input
          id={id}
          name={id}
          type={type}
          value={valor}
          onChange={(evento) => alCambiar(evento.target.value)}
          onBlur={alSalir}
          autoComplete={autoComplete ?? 'off'}
          inputMode={inputMode}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, Boolean(ayuda))}
        />
      </div>
      <MensajeDeError id={id} error={error} />
    </div>
  );
}

interface Opcion<T extends string> {
  valor: T;
  etiqueta: string;
  /** A la derecha de la opción: lo que cuesta ("S/ 5.00"). */
  extra?: ReactNode;
}

interface PropsDeGrupo<T extends string> {
  /** El primer control lleva este `id`: es a donde va el foco cuando falta elegir. */
  id: string;
  leyenda: string;
  opciones: readonly Opcion<T>[];
  valor: T | null;
  alCambiar: (valor: T) => void;
  error?: string;
}

/** Un grupo de opciones del mismo patrón que un grupo de modificadores: `fieldset`, opciones de 56 px, radio nativo. */
export function GrupoDeOpciones<T extends string>({
  id,
  leyenda,
  opciones,
  valor,
  alCambiar,
  error,
}: PropsDeGrupo<T>) {
  return (
    <fieldset className="grupo" aria-describedby={idDeError(id)}>
      <legend>{leyenda}</legend>
      <div className={error ? 'lista-opciones lista-opciones--error' : 'lista-opciones'}>
        {opciones.map((opcion, i) => (
          <label key={opcion.valor} className="opcion">
            <input
              type="radio"
              id={i === 0 ? id : undefined}
              name={id}
              value={opcion.valor}
              checked={valor === opcion.valor}
              onChange={() => alCambiar(opcion.valor)}
            />
            <span>{opcion.etiqueta}</span>
            {opcion.extra ? <span className="opcion__extra">{opcion.extra}</span> : null}
          </label>
        ))}
      </div>
      <MensajeDeError id={id} error={error} />
    </fieldset>
  );
}

interface PropsDeCasilla {
  id: string;
  marcada: boolean;
  alCambiar: (marcada: boolean) => void;
  /** El texto completo es la etiqueta y la zona táctil; puede traer un enlace. */
  children: ReactNode;
  error?: string;
}

/** Una casilla de 48 px o más con su texto completo como etiqueta (consentimiento, recordar datos, factura). */
export function Casilla({ id, marcada, alCambiar, children, error }: PropsDeCasilla) {
  return (
    <div className="campo">
      <label className={error ? 'casilla casilla--error' : 'casilla'}>
        <input
          type="checkbox"
          id={id}
          name={id}
          checked={marcada}
          onChange={(evento) => alCambiar(evento.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={idDeError(id)}
        />
        <span>{children}</span>
      </label>
      <MensajeDeError id={id} error={error} />
    </div>
  );
}
