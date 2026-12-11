#!/bin/bash
# Respaldo diario del sistema de presupuesto (su instancia de Supabase + Apache).
# Una carpeta por día en /var/backups/presupuesto; se conservan 30 días.
# Si existe /mnt/respaldo-externo (montado por TI), copia ahí también.
# Se instala en /opt/presupuesto/respaldar.sh (root, 700); lo corre /etc/cron.d/presupuesto-respaldos.
set -euo pipefail
PROY=/home/rrhh/supabase-presupuesto
DB=presupuesto-db
DEST=/var/backups/presupuesto
EXTERNO=/mnt/respaldo-externo
DIAS=30
F=$(date +%F_%H%M)
T="$DEST/$F"
umask 077
mkdir -p "$T"
exec > >(tee -a "$DEST/respaldos.log") 2>&1
echo "== $(date '+%F %T') inicio $F"

# 1) Base completa: presupuesto, reformas, ejecución, usuarios, bitácora
docker exec $DB pg_dump -U supabase_admin -d postgres -Fc -Z 6 > "$T/postgres.dump"
docker exec $DB pg_dumpall -U supabase_admin --roles-only > "$T/roles.sql"
docker exec $DB tar czf - -C /etc/postgresql-custom pgsodium_root.key > "$T/pgsodium-key.tgz"
# 2) Archivos: actas firmadas y reportes contables originales
tar czf "$T/storage.tgz" -C "$PROY/volumes" storage
# 3) Configuración y la app publicada
CONFIG=(
  "${PROY#/}/.env" "${PROY#/}/.env.funciones" "${PROY#/}/docker-compose.yml" "${PROY#/}/volumes/functions"
  etc/apache2/ports.conf etc/apache2/sites-available/presupuesto-interno.conf etc/apache2/conf-available/presupuesto-app.conf
  opt/presupuesto etc/cron.d/presupuesto-respaldos var/www/presupuesto
)
EXISTE=()
for c in "${CONFIG[@]}"; do [ -e "/$c" ] && EXISTE+=("$c"); done
tar czf "$T/config.tgz" -C / "${EXISTE[@]}"

# 4) Verificar que el volcado se puede leer
docker exec -i $DB pg_restore --list < "$T/postgres.dump" > /dev/null
(cd "$T" && sha256sum * > SHA256SUMS)
echo "   tamaño: $(du -sh "$T" | cut -f1)"

find "$DEST" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +$DIAS -exec rm -rf {} +

if mountpoint -q "$EXTERNO"; then
  rsync -a --delete "$DEST/" "$EXTERNO/presupuesto/" && echo "   copiado a $EXTERNO"
else
  echo "   AVISO: $EXTERNO no está montado; el respaldo solo está en la VM"
fi
echo "== $(date '+%F %T') fin OK"
