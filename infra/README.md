# Infraestructura — Sistema de Presupuesto

Misma VM que nómina (Ubuntu26RRHH · 192.168.2.150), **instancia de Supabase
separada**: otra carpeta, otro proyecto de Docker Compose, otra base, otros
secretos. Se reutiliza Apache, el certificado de la CA interna y el esquema de
despliegue y respaldos de nómina. **Aquí no hay secretos**: los `.env` viven
solo en la VM.

| | Nómina | Presupuesto |
|---|---|---|
| URL | https://192.168.2.150 | https://192.168.2.150:8443 |
| Carpeta | ~/supabase-project | ~/supabase-presupuesto |
| Compose | `supabase` | `presupuesto` (contenedores `presupuesto-*`) |
| Gateway | 127.0.0.1:8000 | 127.0.0.1:8100 |
| Postgres / pooler | 5432 / 6543 | 5433 / 6544 (solo 127.0.0.1) |
| Web | /var/www/nomina | /var/www/presupuesto |
| Respaldos | /var/backups/nomina 23:30 | /var/backups/presupuesto 23:45 |

## Contenido

| Archivo | Qué es |
|---|---|
| `supabase-selfhosted/instalar_instancia.sh` | Crea la instancia: copia compose y configuración de nómina (misma versión), renombra contenedores, genera secretos y claves JWT nuevas, ata puertos a 127.0.0.1, verifica y arranca. |
| `supabase-selfhosted/crear_superadmin.sh` | Da el rol superadmin a una cuenta (lo único que se hace a mano). |
| `apache/presupuesto-interno.conf` | VirtualHost :8443 con el certificado de la CA interna. |
| `apache/presupuesto-app.conf` | App + proxy SOLO de rest/auth/storage/functions a 127.0.0.1:8100. |
| `apache/ports.conf` | Agrega `Listen 8443` (conserva 80 y 443 de nómina). |
| `scripts/desplegar.sh` | migraciones · funciones · apache · frontend · respaldos · todo |
| `respaldos/` | pg_dump + roles + llave pgsodium + actas/reportes + config, 30 días, copia externa si está montada. |

## Primera instalación

En la VM, como `rrhh`:

```bash
bash instalar_instancia.sh          # copiarlo antes con scp
```

Desde el repo (Git Bash):

```bash
infra/scripts/desplegar.sh todo     # respaldos, migraciones, función, Apache :8443 (UFW solo redes privadas), app
```

En la VM: `bash crear_superadmin.sh <correo>`. Ese usuario crea las demás
cuentas desde "Usuarios y roles".

## Firewall

8443 se abre solo a 10.0.0.0/8, 172.16.0.0/12 y 192.168.0.0/16 (igual que 443).
Los puertos de los contenedores quedan en 127.0.0.1: Docker no respeta UFW.

## Conexión con el sistema contable (core FBS)

La pantalla **Cargar reporte → Traer del sistema contable** usa la función
`core-saldos`, que lee los saldos del mes directo del SQL Server del core con un
usuario **de solo lectura** (reemplaza el script mensual de TI que actualizaba
`fbs_parametros.dbo.baseconta2`). Solo hace `SELECT`; verificada contra el Excel
de septiembre 2026: 388 de 388 cuentas iguales al centavo.

1. En la VM, agregar a `~/supabase-presupuesto/.env.funciones` (chmod 600; nunca en el repositorio):

   ```
   CORE_SQL_SERVIDOR=192.168.0.251
   CORE_SQL_PUERTO=49707
   CORE_SQL_INSTANCIA=SQL2019
   CORE_SQL_USUARIO=<usuario de solo lectura>
   CORE_SQL_CLAVE=<clave>
   CORE_SQL_BASE=FBS_LosAndesLatinos
   ```

2. `infra/scripts/desplegar.sh funciones` y reiniciar `functions`.
3. Red: la VM (192.168.2.150) debe llegar a 192.168.0.251 por **TCP 49707**.
   Probar desde la VM: `nc -vz 192.168.0.251 49707`.
4. **Puerto fijo:** 49707 es el puerto dinámico actual de la instancia `SQL2019`;
   si SQL Server se reinicia puede cambiar. Pedir a TI que lo fije en
   *SQL Server Configuration Manager → TCP/IP → IPAll → TCP Port*. Si se prefiere
   no fijarlo, quitar `CORE_SQL_PUERTO` (se usará el SQL Browser, UDP 1434, que
   debe estar abierto desde la VM).
5. Cada agencia se enlaza por `agencias.codigo_core` (SECUENCIALDIVISIONORGANIZACION:
   Matriz 1, Norte 27885, Durán 70031). Una agencia nueva necesita su código.

## Pendiente de validar en la VM

Los scripts siguen el patrón probado de nómina, pero **no se ejecutaron todavía
en el servidor**. Revisar en la primera instalación:

- `instalar_instancia.sh` paso 4 lista los puertos publicados: todos deben decir 127.0.0.1.
- Que el `docker-compose.yml` de nómina no tenga rutas absolutas a su carpeta.
- Memoria de la VM: una segunda instancia completa suma ~2–3 GB. Si falta, se
  pueden apagar servicios no usados de la instancia nueva (analytics/logflare, studio).
