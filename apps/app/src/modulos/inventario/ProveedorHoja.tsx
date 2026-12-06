import type { ProveedorModificarEntrada, ProveedorRespuesta } from '@restaurante/contratos';
import { Aviso, Boton, CampoTexto, Hoja } from '@restaurante/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { nuevaClaveDeIdempotencia } from '../../lib/api';
import { useEnvioPendiente } from '../../lib/envios';
import { erroresPorCampo, mensajeDeError } from '../../lib/errores';
import { CLAVES_TIEMPO_REAL } from '../../lib/tiempo-real';
import {
  crearProveedor,
  erroresDeProveedorRepetido,
  modificarProveedor,
  revisarProveedor,
  type ErroresDeProveedor,
} from './compras';

interface Props {
  abierta: boolean;
  onCerrar: () => void;
  /** Con un proveedor se edita; sin él se crea uno nuevo. */
  proveedor?: ProveedorRespuesta | null;
  /** El nombre con el que empieza un proveedor nuevo (lo que se buscaba cuando no apareció). */
  nombreInicial?: string;
  onGuardado: (proveedor: ProveedorRespuesta) => void;
}

/**
 * Crear o editar un proveedor (007, criterios 63 y 64) en una hoja: nombre, RUC y teléfono, y para uno existente,
 * desactivarlo o reactivarlo. El RUC y el teléfono se pueden dejar vacíos. El contenido solo existe mientras la hoja está
 * abierta, así que cada apertura empieza limpia.
 */
export function ProveedorHoja({ abierta, onCerrar, proveedor, nombreInicial, onGuardado }: Props) {
  return (
    <Hoja
      abierta={abierta}
      onCerrar={onCerrar}
      titulo={proveedor ? 'Editar proveedor' : 'Nuevo proveedor'}
    >
      <FormularioDeProveedor
        proveedor={proveedor ?? null}
        nombreInicial={nombreInicial ?? ''}
        onCerrar={onCerrar}
        onGuardado={onGuardado}
      />
    </Hoja>
  );
}

function FormularioDeProveedor({
  proveedor,
  nombreInicial,
  onCerrar,
  onGuardado,
}: {
  proveedor: ProveedorRespuesta | null;
  nombreInicial: string;
  onCerrar: () => void;
  onGuardado: (proveedor: ProveedorRespuesta) => void;
}) {
  const clientes = useQueryClient();
  const { enviar, pendiente } = useEnvioPendiente();
  const [nombre, setNombre] = useState(proveedor?.nombre ?? nombreInicial);
  const [ruc, setRuc] = useState(proveedor?.ruc ?? '');
  const [telefono, setTelefono] = useState(proveedor?.telefono ?? '');
  const [errores, setErrores] = useState<ErroresDeProveedor>({});
  const [fallo, setFallo] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [cambiandoEstado, setCambiandoEstado] = useState(false);
  // La clave de la escritura se conserva mientras no cambie lo que se manda: repetir el toque no duplica.
  const intento = useRef<{ firma: string; clave: string } | null>(null);

  const claveDe = (firma: string): string => {
    if (intento.current?.firma !== firma) {
      intento.current = { firma, clave: nuevaClaveDeIdempotencia() };
    }
    return intento.current.clave;
  };

  function alTerminar(guardado: ProveedorRespuesta) {
    void clientes.invalidateQueries({
      queryKey: [...CLAVES_TIEMPO_REAL.inventario, 'proveedores'],
    });
    onGuardado(guardado);
    onCerrar();
  }

  function falloDeProveedor(error: unknown): void {
    setGuardando(false);
    setCambiandoEstado(false);
    const repetidos = erroresDeProveedorRepetido(error);
    if (Object.keys(repetidos).length > 0) {
      setErrores(repetidos);
      return;
    }
    const deCampos = erroresPorCampo(error);
    if (deCampos.nombre || deCampos.ruc || deCampos.telefono) {
      const revisados = revisarProveedor({ nombre, ruc, telefono }).errores;
      setErrores(revisados);
      if (Object.keys(revisados).length > 0) return;
    }
    setFallo(
      mensajeDeError(error, {
        PROHIBIDO: 'Tu usuario no puede administrar proveedores.',
        MODULO_NO_INCLUIDO: 'El inventario no está incluido en el plan de esta sucursal.',
        NO_ENCONTRADO: 'Este proveedor ya no existe. Cierra y actualiza la lista.',
      }),
    );
  }

  async function guardar() {
    if (guardando) return;
    setFallo(null);
    const { errores: revisados, entrada } = revisarProveedor({ nombre, ruc, telefono });
    setErrores(revisados);
    if (!entrada) return;

    if (!proveedor) {
      setGuardando(true);
      try {
        const creado = await enviar(
          (extra) => crearProveedor(entrada, extra),
          undefined,
          undefined,
          claveDe(JSON.stringify(entrada)),
        );
        alTerminar(creado);
      } catch (error) {
        falloDeProveedor(error);
      }
      return;
    }

    // Se manda solo lo que cambió; vaciar el RUC o el teléfono es quitarlo (`null`).
    const cambios: ProveedorModificarEntrada = {
      ...(entrada.nombre !== proveedor.nombre ? { nombre: entrada.nombre } : {}),
      ...((entrada.ruc ?? null) !== proveedor.ruc ? { ruc: entrada.ruc ?? null } : {}),
      ...((entrada.telefono ?? null) !== proveedor.telefono
        ? { telefono: entrada.telefono ?? null }
        : {}),
    };
    if (Object.keys(cambios).length === 0) {
      onCerrar();
      return;
    }
    setGuardando(true);
    try {
      const modificado = await enviar(
        (extra) => modificarProveedor(proveedor.id, cambios, extra),
        undefined,
        undefined,
        claveDe(JSON.stringify(cambios)),
      );
      alTerminar(modificado);
    } catch (error) {
      falloDeProveedor(error);
    }
  }

  async function cambiarEstado(activo: boolean) {
    if (!proveedor || cambiandoEstado || guardando) return;
    setFallo(null);
    setCambiandoEstado(true);
    try {
      const modificado = await enviar(
        (extra) => modificarProveedor(proveedor.id, { activo }, extra),
        undefined,
        undefined,
        claveDe(JSON.stringify({ activo })),
      );
      alTerminar(modificado);
    } catch (error) {
      falloDeProveedor(error);
    }
  }

  return (
    <form
      className="proveedor__formulario"
      noValidate
      onSubmit={(evento) => {
        evento.preventDefault();
        void guardar();
      }}
    >
      {fallo ? (
        <Aviso tipo="error" titulo="No se guardó">
          {fallo}
        </Aviso>
      ) : null}
      <CampoTexto
        etiqueta="Nombre"
        value={nombre}
        maxLength={120}
        autoComplete="off"
        enterKeyHint="next"
        onChange={(e) => {
          setNombre(e.target.value);
          setErrores((previos) => ({ ...previos, nombre: undefined }));
        }}
        {...(!proveedor ? { 'data-foco-inicial': true } : {})}
        {...(errores.nombre ? { error: errores.nombre } : {})}
      />
      <CampoTexto
        etiqueta="RUC"
        opcional
        value={ruc}
        inputMode="numeric"
        maxLength={11}
        autoComplete="off"
        enterKeyHint="next"
        ayuda="11 dígitos. Sirve para reconocer al proveedor en sus facturas."
        onChange={(e) => {
          setRuc(e.target.value.replace(/\D/g, '').slice(0, 11));
          setErrores((previos) => ({ ...previos, ruc: undefined }));
        }}
        {...(errores.ruc ? { error: errores.ruc } : {})}
      />
      <CampoTexto
        etiqueta="Teléfono"
        opcional
        value={telefono}
        type="tel"
        maxLength={20}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(e) => {
          setTelefono(e.target.value.replace(/[^\d +]/g, '').slice(0, 20));
          setErrores((previos) => ({ ...previos, telefono: undefined }));
        }}
        {...(errores.telefono ? { error: errores.telefono } : {})}
      />
      <Boton
        type="submit"
        variante="principal"
        bloque
        cargando={guardando}
        textoCargando={pendiente ? 'Pendiente de envío' : 'Guardando…'}
      >
        {proveedor ? 'Guardar cambios' : 'Guardar proveedor'}
      </Boton>
      <Boton variante="texto" bloque disabled={guardando} onClick={onCerrar}>
        Cancelar
      </Boton>

      {proveedor ? (
        <div className="ui-acciones__separada proveedor__estado">
          <p className="texto-ayuda">
            {proveedor.activo
              ? 'Si lo desactivas, ya no se ofrece en los ingresos nuevos. Sus ingresos anteriores lo siguen mostrando.'
              : 'Está inactivo: no se ofrece en los ingresos nuevos. Reactívalo para volver a usarlo.'}
          </p>
          <Boton
            variante={proveedor.activo ? 'peligro' : 'secundario'}
            bloque
            cargando={cambiandoEstado}
            textoCargando={pendiente ? 'Pendiente de envío' : 'Guardando…'}
            disabled={guardando}
            onClick={() => void cambiarEstado(!proveedor.activo)}
          >
            {proveedor.activo ? 'Desactivar proveedor' : 'Reactivar proveedor'}
          </Boton>
        </div>
      ) : null}
    </form>
  );
}
