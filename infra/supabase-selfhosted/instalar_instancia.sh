#!/usr/bin/env bash
# Crea la instancia de Supabase del sistema de presupuesto en la MISMA VM que
# nómina, pero separada: otra carpeta, otro proyecto de Docker Compose, otra
# base, otros secretos y otros puertos. Nómina no se modifica.
#
#   nómina       ~/supabase-project      proyecto "supabase"     gateway 127.0.0.1:8000  db 5432/6543
#   presupuesto  ~/supabase-presupuesto  proyecto "presupuesto"  gateway 127.0.0.1:8100  db 5433/6544
#
# Se ejecuta UNA vez, como rrhh, en la VM:  bash instalar_instancia.sh
# Parte de los archivos de la instancia de nómina para usar la MISMA versión de
# las imágenes (y sus parches: puertos en 127.0.0.1, .env.funciones).
set -euo pipefail
ORIGEN=/home/rrhh/supabase-project
DEST=/home/rrhh/supabase-presupuesto
IP=192.168.2.150
URL="https://$IP:8443"

[ -d "$DEST" ] && { echo "Ya existe $DEST: no se sobrescribe." >&2; exit 1; }
mkdir -p "$DEST"

echo "== 1. Copia de compose y configuración (sin datos ni secretos de nómina)"
cp "$ORIGEN/docker-compose.yml" "$DEST/"
rsync -a \
  --exclude 'db/data' --exclude 'storage' --exclude 'functions' --exclude 'logs' \
  "$ORIGEN/volumes/" "$DEST/volumes/"
mkdir -p "$DEST/volumes/storage" "$DEST/volumes/functions"
cp -r "$ORIGEN/volumes/functions/main" "$DEST/volumes/functions/"   # enrutador (con el parche de JWT)

echo "== 2. Nombres de contenedor propios (los del compose oficial son fijos)"
sed -i 's/container_name: supabase-/container_name: presupuesto-/' "$DEST/docker-compose.yml"
# Cualquier puerto publicado que haya quedado sin atar a localhost se ata.
sed -i -E 's/^(\s+- )"?([0-9]{2,5}:[0-9]{2,5}(\/tcp)?)"?$/\1127.0.0.1:\2/' "$DEST/docker-compose.yml"

echo "== 3. Secretos nuevos"
gen() { openssl rand -hex "$1"; }
JWT_SECRET=$(gen 32)
jwt() {  # firma HS256 con JWT_SECRET para el rol dado (10 años)
  python3 - "$JWT_SECRET" "$1" <<'PY'
import base64, hashlib, hmac, json, sys, time
s, rol = sys.argv[1], sys.argv[2]
b = lambda d: base64.urlsafe_b64encode(json.dumps(d, separators=(",", ":")).encode()).rstrip(b"=")
ahora = int(time.time())
h, p = b({"alg": "HS256", "typ": "JWT"}), b({"role": rol, "iss": "supabase", "iat": ahora, "exp": ahora + 10 * 365 * 86400})
f = base64.urlsafe_b64encode(hmac.new(s.encode(), h + b"." + p, hashlib.sha256).digest()).rstrip(b"=")
print((h + b"." + p + b"." + f).decode())
PY
}
cp "$ORIGEN/.env" "$DEST/.env.plantilla-nomina"
python3 - "$DEST/.env.plantilla-nomina" "$DEST/.env" <<PY
import sys, re
origen, destino = sys.argv[1], sys.argv[2]
nuevos = {
  "COMPOSE_PROJECT_NAME": "presupuesto",
  "POSTGRES_PASSWORD": "$(gen 24)",
  "JWT_SECRET": "$JWT_SECRET",
  "ANON_KEY": "$(jwt anon)",
  "SERVICE_ROLE_KEY": "$(jwt service_role)",
  "DASHBOARD_PASSWORD": "$(gen 16)",
  "SECRET_KEY_BASE": "$(gen 32)",
  "VAULT_ENC_KEY": "$(gen 16)",
  "PG_META_CRYPTO_KEY": "$(gen 16)",
  "LOGFLARE_PUBLIC_ACCESS_TOKEN": "$(gen 24)",
  "LOGFLARE_PRIVATE_ACCESS_TOKEN": "$(gen 24)",
  "POOLER_TENANT_ID": "presupuesto",
  "KONG_HTTP_PORT": "8100", "KONG_HTTPS_PORT": "8543", "API_GW_HTTP_PORT": "8100",
  "POSTGRES_PORT": "5433", "POOLER_PROXY_PORT_TRANSACTION": "6544",
  "SITE_URL": "$URL", "API_EXTERNAL_URL": "$URL", "SUPABASE_PUBLIC_URL": "$URL",
  "ADDITIONAL_REDIRECT_URLS": "",
  "DISABLE_SIGNUP": "true", "ENABLE_EMAIL_SIGNUP": "true", "ENABLE_ANONYMOUS_USERS": "false",
  "STUDIO_DEFAULT_ORGANIZATION": "COAC Los Andes Latinos", "STUDIO_DEFAULT_PROJECT": "Presupuesto",
}
vistos, out = set(), []
for linea in open(origen, encoding="utf-8"):
    m = re.match(r"^([A-Z0-9_]+)=", linea)
    if m and m.group(1) in nuevos:
        out.append(f"{m.group(1)}={nuevos[m.group(1)]}\n"); vistos.add(m.group(1))
    else:
        out.append(linea)
out += [f"{k}={v}\n" for k, v in nuevos.items() if k not in vistos]
open(destino, "w", encoding="utf-8").writelines(out)
PY
rm "$DEST/.env.plantilla-nomina"
# Las funciones de presupuesto no envían correo: .env.funciones vacío.
: > "$DEST/.env.funciones"
chmod 600 "$DEST/.env" "$DEST/.env.funciones"

echo "== 4. Verificación de puertos (todo debe estar en 127.0.0.1)"
cd "$DEST"
docker compose config --format json | python3 -c '
import json, sys
c = json.load(sys.stdin)
malos = []
for n, s in c["services"].items():
    for p in s.get("ports", []):
        print(f"   {n:12s} {p.get(\"host_ip\",\"*\")}:{p.get(\"published\")} -> {p.get(\"target\")}")
        if p.get("host_ip") not in ("127.0.0.1",): malos.append(n)
if malos: sys.exit("ERROR: puertos expuestos fuera de localhost en: " + ", ".join(malos))
'

echo "== 5. Arranque"
docker compose pull -q
docker compose up -d
echo
echo "Instancia creada en $DEST. Siguientes pasos (desde el repo, en Git Bash):"
echo "  infra/scripts/desplegar.sh todo"
echo "Luego el superadministrador inicial, en la VM:  bash crear_superadmin.sh correo@dominio"
