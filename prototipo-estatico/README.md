# Sistema de Presupuesto 2027 — Los Andes Latinos

Herramienta para que Gerencia revise el presupuesto general y el de cada agencia, registre reformas con su acta de aprobación y compare cada mes lo ejecutado por contabilidad.

## Cómo abrirlo
Doble clic en **`app/index.html`** (Chrome o Edge). No requiere instalación ni internet: las librerías (lectura de Excel e iconos) están incluidas en `app/js/vendor/`. Sin internet solo cambia la tipografía.

## Qué hace
| Pantalla | Para qué sirve |
|---|---|
| **Panel general** | Ingresos, gastos y utilidad consolidados, tarjeta por agencia, gráfico mensual y composición del gasto. |
| **Presupuesto general** | Suma automática de Norte + Durán + Matriz por cuenta contable. Vista por agencia o mensual; inicial aprobado vs vigente vs real 2026. |
| **Agencia Norte / Durán / Matriz** | Presupuesto de cada agencia con sus propias cuentas. Las cuentas que una agencia no usa se ocultan (casilla para mostrarlas). Clic en cualquier monto → reforma. |
| **Cargar reporte** | Se sube el reporte mensual que contabilidad saca del sistema (Excel/CSV). Detecta solas las columnas de código y valor, ignora totales/grupos y cuentas de balance, suma subcuentas a su cuenta, corrige el signo de los ingresos y avisa de cuentas con gasto no presupuestado. Acepta movimiento del mes o saldo acumulado. |
| **Ejecución vs presupuesto** | Presupuesto vs real por cuenta, mes o acumulado, con semáforo (dentro / en tolerancia / sobregiro) y exportación a Excel. |
| **Indicadores** | Cascada de márgenes (MNI, margen bruto y neto financiero, intermediación, operacional, ganancia) y KPIs: eficiencia operativa, costo de riesgo, margen de utilidad, gasto de personal/ingresos, costo de fondeo, ROA/ROE. |
| **Reformas y actas** | Historial de reformas con acta (órgano, N°, fecha, motivo, PDF escaneado), efecto en utilidad, detalle mes a mes y anulación de la última reforma. |
| **Ajustes y respaldo** | Usuario, tolerancia del semáforo, activos/patrimonio para ROA/ROE, exportar a Excel, respaldo/restauración `.json`. |

## Reglas de negocio
- **Ningún valor se cambia sin acta**: N° de acta, fecha, órgano que aprueba, motivo y el acta escaneada son obligatorios.
- Dos tipos de reforma: **ajuste de cuenta** (también habilita una cuenta que la agencia no usaba) y **traspaso** entre cuentas o agencias (no se puede pasar de ingresos a gastos ni dejar la cuenta origen en negativo).
- Siempre se conservan el **presupuesto inicial aprobado** y el **vigente** (codificado). Los meses que no se reforman mantienen su valor exacto del Excel.
- En la ejecución del consolidado, si una agencia aún no carga un mes, el presupuesto comparable excluye ese mes para no distorsionar el cumplimiento.

## Datos
- Los valores salen **sin redondear** de `Presupuesto/PRESUPUESTO_GENERAL_2027_CONSOLIDADO 2.xlsx` (hoja *PLAN DE CUENTAS UNICO*, más total 2026 y base de cálculo de cada hoja de agencia). Cuadre verificado al centavo: Norte $246.735,74 · Durán $31.200,24 · Matriz -$7.410,00 · Total $270.525,98.
- Si el Excel aprobado cambia, regenerar la base (valida el cuadre y se detiene si no cuadra):
  ```
  python herramientas/extraer_presupuesto.py
  ```
- Reformas, actas y ejecución se guardan **en el navegador del equipo** (IndexedDB). Descargar un respaldo periódicamente desde *Ajustes*. Para uso multiusuario se puede migrar el almacenamiento a Supabase, igual que el módulo de RRHH.

## Estructura
```
app/index.html            interfaz
app/css/app.css           estilos (Design System Los Andes Latinos)
app/js/datos-presupuesto.js  datos base generados desde el Excel
app/js/modelo.js          cálculos, reformas, ejecución, indicadores
app/js/tabla.js           tabla jerárquica de cuentas
app/js/vistas.js          pantallas
app/js/app.js             navegación, reformas, carga del reporte, exportaciones
herramientas/extraer_presupuesto.py
```
