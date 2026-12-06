import type { StockProducto } from '@restaurante/contratos';
import { bajoMinimo, LIMITE_SALDO } from '@restaurante/dominio/inventario';
import {
  Aviso,
  Boton,
  CampoTexto,
  EtiquetaDeEstado,
  Hoja,
  IconoAlerta,
  IconoOk,
} from '@restaurante/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import { useEnvioPendiente } from '../../lib/envios';
import { ErrorApi, mensajeDeError } from '../../lib/errores';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';
import { fijarMinimo, minimoEscrito } from './compras';

interface Props {
  abierta: boolean;
  onCerrar: () => void;
  /** El producto y lo que tiene ahora: su saldo y su mínimo actual. */
  producto: Pick<StockProducto, 'productoId' | 'nombre' | 'saldo' | 'stockMinimo'>;
  onGuardado?: (producto: StockProducto) => void;
}

/**
 * «Mínimo» de un producto (007, criterios 86 y 87): la cantidad bajo la cual se avisa en Alertas. Mientras se escribe,
 * dice si con ese mínimo el producto ya estaría bajo mínimo, con la regla de `packages/dominio` (`bajoMinimo`: con
 * mínimo 12, saldo 12 no está bajo y saldo 11 sí). Se puede quitar el mínimo. El contenido solo existe mientras la
 * hoja está abierta.
 */
export function MinimoHoja({ abierta, onCerrar, producto, onGuardado }: Props) {
  return (
    <Hoja abierta={abierta} onCerrar={onCerrar} titulo={`Mínimo de ${producto.nombre}`}>
      <FormularioDeMinimo producto={producto} onCerrar={onCerrar} onGuardado={onGuardado} />
    </Hoja>
  );
}

function FormularioDeMinimo({
  producto,
  onCerrar,
  onGuardado,
}: {
  producto: Props['producto'];
  onCerrar: () => void;
  onGuardado: Props['onGuardado'];
}) {
  const clientes = useQueryClient();
  const { enviar, pendiente } = useEnvioPendiente();
  const [texto, setTexto] = useState(
    producto.stockMinimo === null ? '' : String(producto.stockMinimo),
  );
  const [guardando, setGuardando] = useState<'fijar' | 'quitar' | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const intento = useRef<{ valor: number | null; clave: string } | null>(null);

  const minimo = minimoEscrito(texto);
  const invalido = texto !== '' && minimo === null;
  const sinCambio = minimo === producto.stockMinimo;

  async function guardar(valor: number | null) {
    if (guardando) return;
    setFallo(null);
    if (intento.current === null || intento.current.valor !== valor) {
      intento.current = { valor, clave: nuevaClaveDeIdempotencia() };
    }
    setGuardando(valor === null ? 'quitar' : 'fijar');
    try {
      const guardado = await enviar(
        (extra) => fijarMinimo(producto.productoId, valor, extra),
        undefined,
        undefined,
        intento.current.clave,
      );
      void clientes.invalidateQueries({ queryKey: CLAVES_TIEMPO_REAL.inventario });
      onGuardado?.(guardado);
      onCerrar();
    } catch (error) {
      setGuardando(null);
      setFallo(
        error instanceof ErrorApi && error.codigo === 'REFERENCIA_INVALIDA'
          ? 'Este producto ya no tiene control de stock, así que no admite un mínimo.'
          : mensajeDeError(error, {
              PROHIBIDO: 'Tu usuario no puede fijar el mínimo.',
              NO_ENCONTRADO: 'Este producto ya no existe.',
              MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
            }),
      );
    }
  }

  return (
    <form
      className="minimo__formulario"
      noValidate
      onSubmit={(evento) => {
        evento.preventDefault();
        if (minimo !== null) void guardar(minimo);
      }}
    >
      {fallo ? (
        <Aviso tipo="error" titulo="No se guardó">
          {fallo}
        </Aviso>
      ) : null}
      <p className="minimo__saldo">
        Ahora hay <b>{producto.saldo}</b>
        {producto.stockMinimo !== null ? (
          <>
            {' '}
            · mínimo actual <b>{producto.stockMinimo}</b>
          </>
        ) : (
          ' · sin mínimo'
        )}
      </p>
      <CampoTexto
        etiqueta="Avisar cuando queden menos de"
        value={texto}
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={7}
        autoComplete="off"
        enterKeyHint="done"
        placeholder="Por ejemplo, 30"
        ayuda={`De 1 a ${LIMITE_SALDO.toLocaleString('en-US')}. Con mínimo 12, avisa al bajar a 11.`}
        data-foco-inicial
        onChange={(e) => setTexto(e.target.value.replace(/\D/g, '').slice(0, 7))}
        {...(invalido ? { error: 'Escribe un número entero de 1 en adelante.' } : {})}
      />
      {minimo !== null ? (
        <p className="minimo__efecto" aria-live="polite">
          {bajoMinimo(producto.saldo, minimo) ? (
            <EtiquetaDeEstado tono="alerta" icono={IconoAlerta}>
              Ya estaría bajo su mínimo: saldría en Alertas
            </EtiquetaDeEstado>
          ) : (
            <EtiquetaDeEstado tono="ok" icono={IconoOk}>
              Todavía no está bajo su mínimo
            </EtiquetaDeEstado>
          )}
        </p>
      ) : null}
      <Boton
        type="submit"
        variante="principal"
        bloque
        disabled={minimo === null || sinCambio}
        cargando={guardando === 'fijar'}
        textoCargando={pendiente ? 'Pendiente de envío' : 'Guardando…'}
      >
        Guardar mínimo
      </Boton>
      {producto.stockMinimo !== null ? (
        <Boton
          bloque
          disabled={guardando === 'fijar'}
          cargando={guardando === 'quitar'}
          textoCargando={pendiente ? 'Pendiente de envío' : 'Quitando…'}
          onClick={() => void guardar(null)}
        >
          Quitar mínimo
        </Boton>
      ) : null}
      <Boton variante="texto" bloque disabled={guardando !== null} onClick={onCerrar}>
        Cancelar
      </Boton>
    </form>
  );
}
