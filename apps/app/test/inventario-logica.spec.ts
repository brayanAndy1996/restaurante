import type { ProductoRespuesta, StockProducto } from '@restaurante/contratos';
import { permisosDeRol, type Modulo, type Rol } from '@restaurante/dominio';
import { describe, expect, it } from 'vitest';
import {
  destinosDeNavegacion,
  inventarioVaEnCocina,
  inventarioVaEnLaBarra,
  veElInventario,
} from '../src/modulos/acceso/navegacion';
import {
  conDigito,
  sinUltimoDigito,
  textoDeDestino,
} from '../src/modulos/disponibilidad/porciones';
import {
  seccionDeDisponibilidadPedida,
  seccionesDeDisponibilidad,
} from '../src/modulos/disponibilidad/disponibilidad';
import {
  cantidadConSigno,
  filtrarPorTexto,
  textoDeAutor,
  textoDeSaldo,
} from '../src/modulos/inventario/inventario';
import {
  cambiosDelProducto,
  entradaDeCreacion,
  formularioDeProducto,
  formularioVacio,
} from '../src/modulos/carta/producto-form';

// spec: 007-inventario, criterio 52 (pantallas de inventario; pruebas no protegidas, no es ruta crítica).

const de = (rol: Rol, modulos: Modulo[]) => ({
  permisos: permisosDeRol(rol),
  modulos,
  esAdministrador: rol === 'ADMINISTRADOR',
});
const PLAN: Modulo[] = ['SALON', 'COCINA', 'CAJA', 'INVENTARIO'];

describe('navegación a Inventario', () => {
  it('el Supervisor lo tiene en la barra con el módulo; son cinco destinos', () => {
    const destinos = destinosDeNavegacion(de('SUPERVISOR', PLAN)).map((d) => d.etiqueta);
    expect(destinos).toEqual(['Salón', 'Caja', 'Cocina', 'Disponibilidad', 'Inventario']);
  });

  it('sin el módulo, o sin AJUSTAR_STOCK, no aparece', () => {
    expect(veElInventario(de('SUPERVISOR', ['SALON', 'COCINA', 'CAJA']))).toBe(false);
    for (const rol of ['MOZO', 'CAJERO', 'COCINA_BARRA'] as const) {
      expect(veElInventario(de(rol, PLAN))).toBe(false);
      expect(destinosDeNavegacion(de(rol, PLAN)).map((d) => d.etiqueta)).not.toContain(
        'Inventario',
      );
    }
  });

  it('el Administrador no lo tiene en la barra (ya son cinco): entra por Cocina', () => {
    const admin = de('ADMINISTRADOR', PLAN);
    expect(veElInventario(admin)).toBe(true);
    expect(inventarioVaEnLaBarra(admin)).toBe(false);
    expect(inventarioVaEnCocina(admin)).toBe(true);
    expect(destinosDeNavegacion(admin)).toHaveLength(5);
    expect(inventarioVaEnCocina(de('ADMINISTRADOR', ['SALON', 'CAJA', 'INVENTARIO']))).toBe(false);
  });
});

describe('Disponibilidad › Porciones del día', () => {
  it('la sección solo existe con Inventario en el plan', () => {
    expect(seccionesDeDisponibilidad(false).map((s) => s.valor)).toEqual(['agotados', 'menu']);
    expect(seccionesDeDisponibilidad(true).map((s) => s.valor)).toContain('porciones');
    expect(seccionDeDisponibilidadPedida('porciones', true)).toBe('porciones');
    expect(seccionDeDisponibilidadPedida('porciones', false)).toBe('agotados');
  });

  it('el teclado escribe hasta 9999, sin ceros a la izquierda, y borra de a un dígito', () => {
    expect(conDigito('', '0')).toBe('0');
    expect(conDigito('0', '5')).toBe('5');
    expect(conDigito('99', '9')).toBe('999');
    expect(conDigito('999', '9')).toBe('9999');
    expect(conDigito('9999', '1')).toBe('9999');
    expect(sinUltimoDigito('125')).toBe('12');
    expect(sinUltimoDigito('')).toBe('');
  });

  it('dice qué pasa con lo que sobra', () => {
    expect(textoDeDestino('MERMA')).toBe('Se mermea al cierre');
    expect(textoDeDestino('DIA_SIGUIENTE')).toBe('Pasa a mañana');
  });
});

describe('textos del inventario', () => {
  const producto = (nombre: string, saldo: number, familia = 'Bebidas'): StockProducto => ({
    productoId: crypto.randomUUID(),
    nombre,
    familia: { id: crypto.randomUUID(), nombre: familia },
    tipoControlStock: 'UNIDADES',
    activo: true,
    saldo,
    costoPromedio: null,
    valorizado: null,
    stockMinimo: null,
    bajoMinimo: false,
    ultimoMovimientoEn: null,
  });

  it('filtra por nombre o familia sin tildes ni mayúsculas', () => {
    const lista = [producto('Cerveza Pilsen', 3), producto('Hamburguesa clásica', 1, 'Fondos')];
    expect(filtrarPorTexto(lista, 'CLASICA').map((p) => p.nombre)).toEqual(['Hamburguesa clásica']);
    expect(filtrarPorTexto(lista, 'bebidas').map((p) => p.nombre)).toEqual(['Cerveza Pilsen']);
    expect(filtrarPorTexto(lista, '  ')).toHaveLength(2);
  });

  it('un saldo negativo se dice con palabras, no solo con el signo', () => {
    expect(textoDeSaldo(producto('x', -2))).toBe('Vendido de más: 2');
    expect(textoDeSaldo(producto('x', 0))).toBe('Sin stock');
    expect(textoDeSaldo(producto('x', 4))).toBe('4 unidades');
    expect(cantidadConSigno(7)).toBe('+7');
    expect(cantidadConSigno(-3)).toBe('−3');
    expect(cantidadConSigno(0)).toBe('0');
  });

  it('el autor es una persona o el sistema (el cierre)', () => {
    expect(textoDeAutor({ tipo: 'SISTEMA' })).toBe('Sistema');
    expect(textoDeAutor({ tipo: 'PERSONA', id: crypto.randomUUID(), nombre: 'Rosa' })).toBe('Rosa');
  });
});

describe('formulario de producto: sobrantes del día', () => {
  const original = {
    tipo: 'SIMPLE',
    nombre: 'Sopa',
    descripcion: null,
    familiaId: crypto.randomUUID(),
    seVendeSolo: true,
    precio: '10.00',
    estacionId: null,
    tipoControlStock: 'PORCIONES',
    destinoSobrantes: 'MERMA',
    afectacionIgv: 'GRAVADO',
    aplicaIcbper: false,
    grupos: [],
    componentes: [],
  } as unknown as ProductoRespuesta;

  it('lleva el destino guardado y solo manda el cambio si es por porciones', () => {
    const estado = formularioDeProducto(original);
    expect(estado.destinoSobrantes).toBe('MERMA');
    expect(cambiosDelProducto(original, estado)).toEqual({});
    expect(cambiosDelProducto(original, { ...estado, destinoSobrantes: 'DIA_SIGUIENTE' })).toEqual({
      destinoSobrantes: 'DIA_SIGUIENTE',
    });
    // Con otro tipo de control el destino no cuenta: no viaja.
    const unidades = {
      ...estado,
      tipoControlStock: 'UNIDADES' as const,
      destinoSobrantes: 'DIA_SIGUIENTE' as const,
    };
    expect(cambiosDelProducto(original, unidades)).toEqual({ tipoControlStock: 'UNIDADES' });
  });

  it('en el alta, el destino va solo con porciones', () => {
    const base = {
      ...formularioVacio([]),
      nombre: 'Sopa',
      familiaId: crypto.randomUUID(),
      precio: '10',
      estacionId: 'ninguna',
    };
    expect(
      entradaDeCreacion({
        ...base,
        tipoControlStock: 'PORCIONES',
        destinoSobrantes: 'DIA_SIGUIENTE',
      }),
    ).toMatchObject({
      destinoSobrantes: 'DIA_SIGUIENTE',
    });
    expect(entradaDeCreacion({ ...base, tipoControlStock: 'UNIDADES' })).not.toHaveProperty(
      'destinoSobrantes',
    );
  });
});
