// Historia 007 · inventario, entrega 7a, ronda 4 de ataque adversarial (criterios 12, 13, 21 y 27): el candado de producto
// del envío como un punto fijo.
//
// El envío necesita tomar `FOR KEY SHARE` sobre todos los productos que sus líneas pueden tocar (los de las líneas, los
// componentes de combos y menús y los ligados por modificador) ANTES de leer el `tipoControlStock` de cada uno, y en una
// sola pasada ascendente por id (el orden global que evita los abrazos mortales con los `PATCH` de la carta). Pero qué
// productos toca una línea depende de la estructura de la carta, que otro `PATCH` puede cambiar mientras el envío espera un
// cerrojo: el conjunto calculado antes de esperar puede quedar corto.
//
// `public.bloquear_productos_de_venta(raices)` resuelve eso dentro de la base: calcula el conjunto (raíces más su
// estructura), lo bloquea ascendente por id, y con los cerrojos ya tomados vuelve a calcular la estructura; si apareció algo
// que no se bloqueó, el bloque `BEGIN … EXCEPTION` se revierte (un bloque con `EXCEPTION` es un subtransacción: PostgreSQL
// suelta los cerrojos de fila tomados dentro) y se repite con el conjunto ampliado, siempre desde cero y en una sola pasada
// ascendente. Devuelve los ids bloqueados, o `NULL` si en 5 intentos no convergió (sin ningún cerrojo tomado). La API no
// puede mandar `SAVEPOINT` (la guarda de `ContextoEmpresa` lo rechaza, criterio 22b), y una función no necesita hacerlo.
//
// - No es `SECURITY DEFINER`: corre con la empresa de la transacción y la RLS de `producto` y de las tablas de la carta.
// - Solo `restaurante_api` puede ejecutarla.
//
// `down` la quita.
import type { ContextoMigracion } from './tipos';

const SQL_UP = `
CREATE FUNCTION public.bloquear_productos_de_venta(p_raices uuid[]) RETURNS text[]
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $fn$
DECLARE
  v_raices uuid[];
  v_conjunto uuid[];
  v_nuevos uuid[];
  v_intento integer := 0;
BEGIN
  SELECT coalesce(array_agg(DISTINCT r), '{}'::uuid[]) INTO v_raices FROM unnest(p_raices) AS r;
  IF cardinality(v_raices) = 0 THEN
    RETURN '{}'::text[];
  END IF;

  -- El conjunto candidato: las raíces y lo que la estructura de la carta dice que tocan (sin ningún cerrojo todavía).
  v_conjunto := v_raices;
  SELECT coalesce(array_agg(DISTINCT x.id), '{}'::uuid[]) INTO v_nuevos
    FROM (
      SELECT cc.producto_id AS id FROM public.componente_combo cc WHERE cc.combo_id = ANY (v_raices)
      UNION
      SELECT m.producto_id
        FROM public.producto_grupo pg
        JOIN public.modificador m ON m.grupo_id = pg.grupo_id AND m.activo
       WHERE pg.producto_id = ANY (v_raices) AND m.producto_id IS NOT NULL
    ) x
   WHERE x.id <> ALL (v_conjunto);
  v_conjunto := v_conjunto || v_nuevos;

  LOOP
    v_intento := v_intento + 1;
    BEGIN
      -- Una sola pasada, ascendente por id (el orden de todos los cerrojos de producto).
      PERFORM p.id FROM public.producto p WHERE p.id = ANY (v_conjunto) ORDER BY p.id FOR KEY SHARE OF p;
      -- Con los cerrojos tomados, la estructura que se ve es la que sigue vigente para esos productos: si trae algo más,
      -- se sueltan todos (se revierte el bloque) y se repite con el conjunto ampliado.
      SELECT coalesce(array_agg(DISTINCT x.id), '{}'::uuid[]) INTO v_nuevos
        FROM (
          SELECT cc.producto_id AS id FROM public.componente_combo cc WHERE cc.combo_id = ANY (v_raices)
          UNION
          SELECT m.producto_id
            FROM public.producto_grupo pg
            JOIN public.modificador m ON m.grupo_id = pg.grupo_id AND m.activo
           WHERE pg.producto_id = ANY (v_raices) AND m.producto_id IS NOT NULL
        ) x
       WHERE x.id <> ALL (v_conjunto);
      IF cardinality(v_nuevos) = 0 THEN
        RETURN v_conjunto::text[];
      END IF;
      v_conjunto := v_conjunto || v_nuevos;
      RAISE EXCEPTION 'La estructura de la carta cambió mientras se bloqueaba' USING ERRCODE = 'R4001';
    EXCEPTION WHEN SQLSTATE 'R4001' THEN
      NULL;
    END;
    IF v_intento >= 5 THEN
      RETURN NULL;
    END IF;
  END LOOP;
END
$fn$;
REVOKE ALL ON FUNCTION public.bloquear_productos_de_venta(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bloquear_productos_de_venta(uuid[]) TO restaurante_api;
`;

const SQL_DOWN = `
DROP FUNCTION public.bloquear_productos_de_venta(uuid[]);
`;

export async function up({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_UP, { transaction });
}

export async function down({ sequelize, transaction }: ContextoMigracion): Promise<void> {
  await sequelize.query(SQL_DOWN, { transaction });
}
