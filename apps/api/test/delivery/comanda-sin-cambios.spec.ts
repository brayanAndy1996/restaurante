import { createHash } from 'node:crypto';
import type { AnchoPapelMm, JuegoCaracteres } from '@restaurante/contratos';
import { describe, expect, it } from 'vitest';
import {
  documentoDeComanda,
  renderizarTicket,
  type ComandaParaTicket,
  type ContextoDeComanda,
} from '../../src/modulos/impresion/escpos';

// Historia 008, T14 (criterio 64; riesgo de `plan.md` "Cambiar la cabecera de la comanda"). Prueba del desarrollador, no
// protegida: la rama nueva de "DELIVERY" y "PARA LLEVAR" de la plantilla de la comanda no cambia ni un byte de las
// comandas de mesa y de mostrador. La foto (`comanda-sin-cambios.snap.json`) se tomó con la plantilla de 004/006 **antes**
// de tocarla: el documento lógico completo y los bytes ESC/POS (sha-256 y largo) de cada caso, en 58 y 80 mm.

const lineas = [
  {
    cantidad: 2,
    nombre: 'Combo hamburguesa',
    contexto: null,
    modificadores: ['Inca Kola', 'Papas'],
    observacion: 'sin cebolla',
    paraLlevar: false,
    esperar: false,
  },
  {
    cantidad: 1,
    nombre: 'Lomo saltado',
    contexto: 'Menú del día',
    modificadores: ['3/4'],
    observacion: null,
    paraLlevar: true,
    esperar: true,
  },
] as const;

const TIPOS = ['COMANDA', 'ADICION', 'MARCHAR', 'ANULACION'] as const;

const CONTEXTOS_DE_MESA: Record<string, ContextoDeComanda> = {
  'mesa 4': { mesas: ['Mesa 4'], mozo: 'Luis Ríos', hora: '20:15', envioNumero: 1 },
  'dos mesas unidas': {
    mesas: ['Mesa 4', 'Mesa 5'],
    mozo: 'Luis Ríos',
    hora: '20:15',
    envioNumero: 2,
  },
  'sin mesa ni número': { mesas: [], mozo: 'Luis Ríos', hora: '20:15', envioNumero: null },
  'mostrador 23': { mesas: [], mozo: '', hora: '20:15', envioNumero: 1, numeroLlamado: 23 },
  'mostrador sin envío': {
    mesas: [],
    mozo: '',
    hora: '21:02',
    envioNumero: null,
    numeroLlamado: 7,
  },
};

const IMPRESORAS: { ancho: AnchoPapelMm; juego: JuegoCaracteres }[] = [
  { ancho: 58, juego: 'PC858' },
  { ancho: 80, juego: 'PC858' },
  { ancho: 80, juego: 'SIN_TILDES' },
];

function foto() {
  const salida: Record<string, unknown> = {};
  for (const [nombre, contexto] of Object.entries(CONTEXTOS_DE_MESA)) {
    for (const tipo of TIPOS) {
      const comanda: ComandaParaTicket = {
        tipo,
        estacion: 'Cocina',
        lineas,
        motivo: tipo === 'ANULACION' ? 'Se cayó el plato' : null,
      };
      const documento = documentoDeComanda(comanda, contexto);
      const bytes = IMPRESORAS.map(({ ancho, juego }) => {
        const crudo = renderizarTicket(documento, { anchoMm: ancho, juegoCaracteres: juego });
        return {
          ancho,
          juego,
          largo: crudo.length,
          sha256: createHash('sha256').update(crudo).digest('hex'),
        };
      });
      salida[`${nombre} · ${tipo}`] = { documento, bytes };
    }
  }
  return salida;
}

describe('la comanda de mesa y de mostrador no cambia (criterio 64)', () => {
  it('el documento lógico y los bytes de cada caso son idénticos a los de antes de la rama de pedidos', async () => {
    await expect(JSON.stringify(foto(), null, 2)).toMatchFileSnapshot(
      './comanda-sin-cambios.snap.json',
    );
  });

  it('una comanda de pedido lleva "DELIVERY N" y "Cliente: …" en lugar de la mesa y del mozo; la de mesa no', () => {
    const comanda: ComandaParaTicket = { tipo: 'COMANDA', estacion: 'Cocina', lineas: [...lineas] };
    const delivery = documentoDeComanda(comanda, {
      mesas: [],
      mozo: '',
      hora: '20:15',
      envioNumero: 1,
      tipoOrden: 'DELIVERY',
      numeroPedido: 1,
      cliente: 'Rosa Quispe',
    });
    const textoDelivery = JSON.stringify(delivery.bloques);
    expect(delivery.bloques.filter((b) => b.tipo === 'titulo').map((b) => b.texto)).toEqual([
      'COCINA · COMANDA',
      'DELIVERY 1',
    ]);
    expect(textoDelivery).toContain('Cliente: Rosa Quispe');
    expect(textoDelivery).not.toContain('Mozo:');
    expect(textoDelivery).not.toContain('LLAMADO');

    const llevar = documentoDeComanda(comanda, {
      mesas: [],
      mozo: '',
      hora: '20:15',
      envioNumero: 1,
      tipoOrden: 'PARA_LLEVAR',
      numeroPedido: 12,
      cliente: 'Juan Pérez',
    });
    expect(llevar.bloques.filter((b) => b.tipo === 'titulo').map((b) => b.texto)).toEqual([
      'COCINA · COMANDA',
      'PARA LLEVAR 12',
    ]);
    expect(JSON.stringify(llevar.bloques)).toContain('Cliente: Juan Pérez');

    const mesa = documentoDeComanda(comanda, {
      mesas: ['Mesa 4'],
      mozo: 'Luis',
      hora: '20:15',
      envioNumero: 1,
    });
    expect(JSON.stringify(mesa.bloques)).toContain('Mozo: Luis');
    expect(JSON.stringify(mesa.bloques)).not.toContain('Cliente:');
  });
});
