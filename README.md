# Sistema de Presupuesto — COAC Los Andes Latinos

Presupuesto anual por agencia (Norte, Durán, Matriz), presupuesto general
consolidado, reformas con acta de aprobación y comparación mensual contra el
reporte contable. Mismo stack que el sistema de nómina (RRHH):

**Vite + React + TypeScript + shadcn/Tailwind + react-query** sobre
**Supabase autoalojado (PostgREST + Auth + Storage + Edge Functions)**, en la
misma VM (192.168.2.150) pero con **instancia y base propias**.

- App: `https://192.168.2.150:8443` (solo red interna)
- Nómina sigue en `https://192.168.2.150` y no se toca.

## Roles

| Rol | Qué hace |
|---|---|
| Gerencia | Ve todo. Aplica y anula reformas (con acta). Define tolerancia, catálogo y agencias. |
| Contabilidad | Carga el reporte contable mensual de cada agencia. Ve todo; del personal, solo totales (sin nombres ni sueldos). |
| Jefe de agencia | Ve solo el presupuesto, la ejecución y el personal de **su** agencia. |
| Auditoría | Solo lectura de todo, incluida la bitácora. |
| Superadministrador | Crea cuentas y asigna roles. **No** ve el presupuesto. |

Segregación de funciones (la base lo impide): Gerencia ≠ Contabilidad ≠ Auditoría
en la misma cuenta; el superadministrador no tiene otro rol.

## Reglas que garantiza la base de datos

La seguridad no depende de la pantalla: todo se valida en Postgres.

- **RLS** en todas las tablas: un jefe de agencia recibe solo las filas de su agencia.
- Nadie escribe el presupuesto por la API directa. Solo por funciones:
  - `aplicar_reforma()` — exige Gerencia, ejercicio aprobado, número, fecha (no futura),
    motivo y **el archivo del acta ya subido**; toma el valor "antes" de la base;
    en un traspaso la suma debe ser cero; todo en una transacción.
  - `anular_reforma()` — solo la última aplicada, y solo si el vigente no cambió desde entonces: restaura el valor exacto.
  - `registrar_ejecucion()` / `eliminar_ejecucion()` — Contabilidad o Gerencia; un reporte
    acumulado se convierte a movimiento del mes restando los meses anteriores.
- El **presupuesto inicial** queda inmutable al aprobarse; el **vigente** = inicial + reformas.
- Valores con 6 decimales, sin redondear: se respetan los del Excel aprobado (cuadre al centavo verificado al cargar).
- **Personal (pestaña COLABORADORES):** cada colaborador se calcula con las fórmulas de la hoja
  PERSONAL (comisiones 20 %, horas extras 30 % de comisiones, aporte 12,15 %, fondo 8,33 %,
  décimos, vacaciones ÷24, SECAP 1 %) y cada concepto alimenta su cuenta 4.5.01. Los valores que
  en el Excel no seguían la fórmula se guardan como "valor propio", así el costo cuadra al centavo.
  Contratar, cambiar sueldo, trasladar o dar de baja es `aplicar_cambio_personal()`: calcula la
  diferencia mes a mes y la aplica como reforma con acta. Anular esa reforma devuelve también la nómina.
- **Bitácora** de solo agregar (triggers): reformas, cargas, parámetros, catálogo, accesos y descargas.

## Estructura

```
src/                     app React (pantallas en src/pages, cálculo en src/lib)
  lib/presupuesto.ts     totales, presupuesto comparable, indicadores SEPS, semáforo
  lib/importador.ts      lectura del reporte contable (cuentas, subcuentas, grupos, signo)
  lib/reforma.ts         reparto mensual de reformas
  lib/personal.ts        costo por colaborador y vista previa de cambios de personal
supabase/migrations/     esquema, RLS, bitácora, funciones y presupuesto 2027
supabase/functions/      admin-crear-usuario (alta de cuentas por el superadmin)
supabase/pruebas/        prueba de migraciones y reglas en PGlite (sin Docker)
herramientas/            Excel aprobado → migración SQL (con validación al centavo)
pruebas/visual/          revisión de pantallas con datos de demostración, sin servidor
infra/                   Apache :8443, instancia de Supabase, despliegue y respaldos
prototipo-estatico/      primera versión (HTML sin servidor), solo como referencia
```

## Desarrollo

```bash
npm install
npm test               # lógica (vitest)
npm run test:sql       # migraciones + RLS + reformas + ejecución en PGlite
npm run typecheck
npm run build
```

Revisar pantallas sin servidor (datos reales del Excel + ejecución simulada):

```bash
python pruebas/visual/generar_datos.py
npx vite --config pruebas/visual/vite.config.ts
# http://localhost:8090/?rol=gerencia   (o contabilidad, jefe_agencia, auditoria, superadmin)
```

Contra el servidor: copiar `.env.example` a `.env.local` con la anon key y `npm run dev`.

## Presupuesto de un año nuevo

1. Dejar el Excel consolidado aprobado en `Presupuesto/`.
2. `python herramientas/generar_migracion_presupuesto.py "Presupuesto/<archivo>.xlsx" 2028`
   (valida al centavo contra los totales del Excel y RESUMEN PERSONAL y genera la migración,
   con presupuesto y colaboradores). Revisar `PARAMETROS_PERSONAL` en `herramientas/presupuesto_excel.py`
   (sueldo básico del año y porcentajes).
3. `npm run test:sql` y `infra/scripts/desplegar.sh migraciones`.

Las agencias y cuentas nuevas se agregan solas al catálogo; las existentes no se tocan.

## Instalación en el servidor (una vez)

Ver `infra/README.md`.
