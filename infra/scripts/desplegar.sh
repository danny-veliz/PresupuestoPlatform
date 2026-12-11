#!/usr/bin/env bash
# Despliega en la VM lo que está en el repositorio. Nada se edita a mano en el
# servidor: el repo es la fuente y este script la copia. Mismo esquema que el
# sistema de nómina, sobre la instancia propia del presupuesto.
#
# Uso (Git Bash, desde cualquier carpeta del repo):
#   infra/scripts/desplegar.sh migraciones   # supabase/migrations nuevas (con respaldo previo)
#   infra/scripts/desplegar.sh funciones     # supabase/functions → volumes/functions
#   infra/scripts/desplegar.sh frontend      # compila src/ y reemplaza /var/www/presupuesto
#   infra/scripts/desplegar.sh apache        # sitio :8443 (primera vez o cambios)
#   infra/scripts/desplegar.sh respaldos     # infra/respaldos → /opt/presupuesto y cron
#   infra/scripts/desplegar.sh todo
#
# Requiere: acceso SSH por llave a rrhh@192.168.2.150 y sudo en la VM.
set -euo pipefail

VM=rrhh@192.168.2.150
PROY=/home/rrhh/supabase-presupuesto
WWW=/var/www/presupuesto
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
HOY="$(date +%Y%m%d-%H%M)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
TMP_NODE="$(cygpath -m "$TMP" 2>/dev/null || echo "$TMP")"

psql_vm() {
  ssh "$VM" "cd $PROY && docker compose exec -T db psql -U postgres -X -v ON_ERROR_STOP=1 $*"
}

migraciones() {
  echo "== Migraciones"
  local aplicadas pendientes=()
  psql_vm -q -c "'create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, name text)'"
  aplicadas="$(psql_vm -tA -c "'select version from supabase_migrations.schema_migrations'")"
  for f in "$RAIZ"/supabase/migrations/*.sql; do
    local v; v="$(basename "$f" | cut -d_ -f1)"
    grep -qx "$v" <<<"$aplicadas" || pendientes+=("$f")
  done
  if [ ${#pendientes[@]} -eq 0 ]; then echo "   nada pendiente"; return; fi

  if ssh "$VM" "test -x /opt/presupuesto/respaldar.sh"; then
    echo "   respaldo previo..."
    ssh "$VM" "sudo /opt/presupuesto/respaldar.sh >/dev/null && sudo tail -1 /var/backups/presupuesto/respaldos.log"
  fi

  for f in "${pendientes[@]}"; do
    local base v nombre; base="$(basename "$f" .sql)"; v="${base%%_*}"; nombre="${base#*_}"
    echo "   aplicando $base"
    { cat "$f"
      echo "insert into supabase_migrations.schema_migrations (version, name) values ('$v', '$nombre');"
    } | psql_vm -q --single-transaction
  done
}

funciones() {
  echo "== Funciones"
  (cd "$RAIZ/supabase/functions" && tar -cf "$TMP/funciones.tar" -- *)
  scp -q "$TMP/funciones.tar" "$VM:/tmp/presupuesto-funciones-$HOY.tar"
  ssh "$VM" "set -e; cd $PROY/volumes/functions
    tar -cf /tmp/presupuesto-funciones-anteriores-$HOY.tar --exclude=main --exclude=hello .
    tar -xf /tmp/presupuesto-funciones-$HOY.tar && rm /tmp/presupuesto-funciones-$HOY.tar
    cd $PROY && docker compose restart functions >/dev/null && echo '   funciones reiniciadas'"
}

frontend() {
  echo "== Frontend"
  local anon
  anon="$(ssh "$VM" "grep '^ANON_KEY=' $PROY/.env | cut -d= -f2-")"
  (cd "$RAIZ" && VITE_SUPABASE_URL="" VITE_SUPABASE_PUBLISHABLE_KEY="$anon" \
    npx vite build --outDir "$TMP_NODE/dist" --emptyOutDir >/dev/null)
  tar -czf "$TMP/dist.tgz" -C "$TMP/dist" .
  scp -q "$TMP/dist.tgz" "$VM:/tmp/presupuesto-dist-$HOY.tgz"
  ssh "$VM" "set -e
    sudo rm -rf $WWW.nuevo && sudo mkdir $WWW.nuevo
    sudo tar -xzf /tmp/presupuesto-dist-$HOY.tgz -C $WWW.nuevo && rm /tmp/presupuesto-dist-$HOY.tgz
    if [ -d $WWW ]; then sudo mv $WWW $WWW.anterior-$HOY; fi
    sudo mv $WWW.nuevo $WWW
    echo '   publicado en https://192.168.2.150:8443'"
}

apache() {
  echo "== Apache (sitio :8443)"
  scp -q "$RAIZ/infra/apache/presupuesto-interno.conf" "$RAIZ/infra/apache/presupuesto-app.conf" "$RAIZ/infra/apache/ports.conf" "$VM:/tmp/"
  ssh "$VM" "set -e
    sudo cp -a /etc/apache2 /root/respaldos-config/apache2-antes-presupuesto-$HOY 2>/dev/null || true
    sudo install -m 644 /tmp/ports.conf /etc/apache2/ports.conf
    sudo install -m 644 /tmp/presupuesto-interno.conf /etc/apache2/sites-available/presupuesto-interno.conf
    sudo install -m 644 /tmp/presupuesto-app.conf /etc/apache2/conf-available/presupuesto-app.conf
    rm /tmp/presupuesto-interno.conf /tmp/presupuesto-app.conf /tmp/ports.conf
    sudo a2ensite -q presupuesto-interno
    sudo apache2ctl configtest && sudo systemctl reload apache2
    # Mismo criterio que nómina: solo redes privadas.
    for red in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16; do sudo ufw allow proto tcp from \$red to any port 8443 >/dev/null; done
    echo '   sitio habilitado y 8443 abierto solo a redes privadas'"
}

respaldos() {
  echo "== Scripts de respaldo"
  scp -q "$RAIZ/infra/respaldos/respaldar.sh" "$RAIZ/infra/respaldos/presupuesto-respaldos.cron" "$VM:/tmp/"
  ssh "$VM" "set -e
    sudo mkdir -p /opt/presupuesto
    sudo install -m 700 -o root -g root /tmp/respaldar.sh /opt/presupuesto/
    sudo install -m 644 -o root -g root /tmp/presupuesto-respaldos.cron /etc/cron.d/presupuesto-respaldos
    rm /tmp/respaldar.sh /tmp/presupuesto-respaldos.cron
    echo '   instalados en /opt/presupuesto y /etc/cron.d'"
}

case "${1:-}" in
  migraciones) migraciones ;;
  funciones)   funciones ;;
  frontend)    frontend ;;
  apache)      apache ;;
  respaldos)   respaldos ;;
  todo)        respaldos; migraciones; funciones; apache; frontend ;;
  *) echo "Uso: $0 migraciones|funciones|frontend|apache|respaldos|todo" >&2; exit 1 ;;
esac
echo "LISTO"
