import { useMutation } from '@tanstack/react-query';
import { Aviso, Boton, IconoDescargar } from '@restaurante/ui';
import { useEffect, useRef } from 'react';
import { MUTACION_SIN_PAUSA } from '../../lib/envios';
import { nombreDelMes } from '../../lib/formato';
import { descargarExportacion, guardarArchivo, mensajeDeExportacion } from './exportacion';

/**
 * "Exportar a Excel" (HU-37, criterios 65 y 76): solo el Administrador lo ve. Baja el archivo del mes y la sucursal que
 * están elegidos arriba; la API lo arma y la PWA solo lo entrega a la persona. Un segundo toque mientras se prepara no
 * pide otro archivo (cada exportación deja una fila de auditoría). Los fallos dicen qué pasó y qué hacer.
 */
export function BotonExportar({
  mes,
  sucursal,
}: {
  mes: string;
  /** La sucursal elegida arriba; `null` son todas las del Administrador. */
  sucursal: { id: string; nombre: string } | null;
}) {
  const enCurso = useRef(false);
  const resultado = useRef<HTMLDivElement>(null);
  const exportacion = useMutation({
    ...MUTACION_SIN_PAUSA,
    mutationFn: async () => {
      const { archivo, nombre } = await descargarExportacion(mes, sucursal);
      guardarArchivo(archivo, nombre);
      return nombre;
    },
    onSettled: () => {
      enCurso.current = false;
    },
  });
  const { reset, isPending } = exportacion;

  // Otro mes u otra sucursal es otro archivo: el aviso del anterior ya no corresponde.
  useEffect(() => {
    if (!isPending) reset();
    // Solo cambia cuando cambia lo que se exporta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes, sucursal?.id]);

  // El resultado aparece bajo el botón: en un celular pequeño se acerca a la vista para que no pase inadvertido.
  const hayResultado = exportacion.isSuccess || exportacion.isError;
  useEffect(() => {
    if (hayResultado) resultado.current?.scrollIntoView?.({ block: 'nearest' });
  }, [hayResultado]);

  const exportar = () => {
    if (enCurso.current) return;
    enCurso.current = true;
    exportacion.mutate();
  };

  const falla = exportacion.isError
    ? mensajeDeExportacion(exportacion.error, { conSucursal: sucursal !== null })
    : null;

  return (
    <section className="reportes__exportar" aria-label="Exportar a Excel">
      <h2 className="reportes__subtitulo">Excel para tu contador</h2>
      <p className="texto-ayuda reportes__ayuda">
        Los comprobantes de {nombreDelMes(mes)} de{' '}
        {sucursal ? sucursal.nombre : 'todas tus sucursales'}, sin los simulados. Las notas de
        crédito van en negativo. El archivo trae el documento y el nombre de tus clientes.
      </p>
      <Boton
        icono={IconoDescargar}
        bloque
        onClick={exportar}
        cargando={exportacion.isPending}
        textoCargando="Preparando el archivo…"
      >
        Exportar a Excel
      </Boton>
      <div ref={resultado} className="reportes__resultado">
        {exportacion.isSuccess ? (
          <Aviso tipo="ok" titulo="Archivo descargado">
            Se guardó {exportacion.data}. Búscalo en las descargas de este equipo.
          </Aviso>
        ) : null}
        {falla ? (
          <Aviso tipo="error" titulo={falla.titulo}>
            {falla.texto}
          </Aviso>
        ) : null}
      </div>
    </section>
  );
}
