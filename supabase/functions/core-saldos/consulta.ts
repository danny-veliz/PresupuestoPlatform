// Saldos del mes de las cuentas de resultados (4 y 5), leídos directo del core
// FBS (SQL Server) con un usuario de solo lectura.
//
// Reemplaza el procedimiento que TI corría cada mes (cursor que actualizaba
// fbs_parametros.dbo.baseconta2 y luego se exportaba a Excel): da los mismos
// valores —verificado cuenta por cuenta contra "Plan de cuentas Septiembre
// 2026.xlsx"— pero solo con SELECT, sin tocar nada en el core.
//
//   débito / crédito  suma de los movimientos diarios del mes   (paso 2 del script)
//   saldo inicial     saldo al cierre del día anterior al mes    (fecha de corte anterior)
//   saldo final       saldo al cierre del último día con datos del mes
//
// Solo cuentas de último nivel (ESDETOTAL = 0): los totales se arman en el
// sistema de presupuesto; traerlos duplicaría.

import sql from "npm:mssql@11.0.1";

export interface ConfigCore {
  servidor: string;
  puerto?: number;
  instancia?: string;
  usuario: string;
  clave: string;
  base: string;
}

export interface FilaCore {
  org: number;
  codigo: string;
  nombre: string;
  saldoInicial: number;
  debito: number;
  credito: number;
  saldoFinal: number;
}

export interface SaldosMes {
  filas: FilaCore[];
  /** Último día del mes con movimientos en el core (null si el mes no tiene datos). */
  ultimaFecha: string | null;
}

const CONSULTA = `
DECLARE @ini DATE = DATEFROMPARTS(@anio, @mes, 1);
DECLARE @fin DATE = EOMONTH(@ini);
DECLARE @ant DATE = DATEADD(DAY, -1, @ini);

SELECT sc.SECUENCIALCUENTACONTABLE AS cta, sc.SECUENCIALDIVISIONORGANIZACION AS org, sc.FECHA,
       sc.SALDOINICIAL, sc.TOTALDEBITO, sc.TOTALCREDITO
INTO #s
FROM FBS_CONTABILIDADES.SALDOCONTABLE sc
JOIN FBS_CONTABILIDADES.CUENTACONTABLE c ON c.SECUENCIALDIVISION = sc.SECUENCIALCUENTACONTABLE
JOIN FBS_GENERALES.DIVISION d ON d.SECUENCIAL = c.SECUENCIALDIVISION
WHERE sc.FECHA BETWEEN @ant AND @fin
  AND sc.SECUENCIALDIVISIONORGANIZACION IN (SELECT value FROM OPENJSON(@orgs))
  AND c.ESDETOTAL = 0
  AND LEFT(d.CODIGO, 1) IN ('4', '5');

DECLARE @ultima DATE = (SELECT MAX(FECHA) FROM #s WHERE FECHA >= @ini);

SELECT CONVERT(CHAR(10), @ultima, 23) AS ultima;

SELECT k.org, d.CODIGO AS codigo, d.NOMBRE AS nombre,
       ISNULL(a.saldo, 0) AS saldoInicial,
       ISNULL(m.deb, 0)   AS debito,
       ISNULL(m.cre, 0)   AS credito,
       ISNULL(f.saldo, 0) AS saldoFinal
FROM (SELECT DISTINCT cta, org FROM #s) k
JOIN FBS_GENERALES.DIVISION d ON d.SECUENCIAL = k.cta
LEFT JOIN (SELECT cta, org, SUM(TOTALDEBITO) deb, SUM(TOTALCREDITO) cre FROM #s WHERE FECHA >= @ini GROUP BY cta, org) m
  ON m.cta = k.cta AND m.org = k.org
LEFT JOIN (SELECT cta, org, SUM(SALDOINICIAL + TOTALDEBITO - TOTALCREDITO) saldo FROM #s WHERE FECHA = @ant GROUP BY cta, org) a
  ON a.cta = k.cta AND a.org = k.org
LEFT JOIN (SELECT cta, org, SUM(SALDOINICIAL + TOTALDEBITO - TOTALCREDITO) saldo FROM #s WHERE FECHA = @ultima GROUP BY cta, org) f
  ON f.cta = k.cta AND f.org = k.org
ORDER BY k.org, d.CODIGO;

DROP TABLE #s;`;

export async function saldosDelMes(cfg: ConfigCore, anio: number, mes: number, orgs: number[]): Promise<SaldosMes> {
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw new Error("Año inválido");
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new Error("Mes inválido");
  if (!orgs.length || !orgs.every(Number.isInteger)) throw new Error("Agencias inválidas");

  const pool = new sql.ConnectionPool({
    server: cfg.servidor,
    port: cfg.puerto,
    user: cfg.usuario,
    password: cfg.clave,
    database: cfg.base,
    connectionTimeout: 20_000,
    requestTimeout: 120_000,
    options: {
      // Con puerto fijo no se consulta al SQL Browser (UDP 1434).
      instanceName: cfg.puerto ? undefined : cfg.instancia,
      encrypt: false,
      trustServerCertificate: true,
      readOnlyIntent: true,
    },
  });
  await pool.connect();
  try {
    const r = await pool.request()
      .input("anio", sql.Int, anio)
      .input("mes", sql.Int, mes)
      .input("orgs", sql.NVarChar(200), JSON.stringify(orgs))
      .query(CONSULTA);
    const sets = r.recordsets as unknown as Record<string, unknown>[][];
    const ultima = (sets[0]?.[0]?.ultima as string | null) ?? null;
    const filas = (sets[1] ?? []).map((x) => ({
      org: Number(x.org),
      codigo: String(x.codigo).trim(),
      nombre: String(x.nombre ?? "").trim(),
      saldoInicial: Number(x.saldoInicial),
      debito: Number(x.debito),
      credito: Number(x.credito),
      saldoFinal: Number(x.saldoFinal),
    }));
    return { filas, ultimaFecha: ultima };
  } finally {
    await pool.close();
  }
}

/** "51031510" → "5.1.03.15.10" (como el paso 3 del script de TI). */
export function puntearCodigo(dig: string): string {
  const d = dig.replace(/\D/g, "");
  const partes = [d.slice(0, 1), d.slice(1, 2)];
  for (let i = 2; i < d.length; i += 2) partes.push(d.slice(i, i + 2));
  return partes.filter(Boolean).join(".");
}
