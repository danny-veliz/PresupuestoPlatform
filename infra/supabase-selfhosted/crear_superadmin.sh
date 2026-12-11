#!/usr/bin/env bash
# Otorga el rol superadmin a una cuenta YA creada (el superadmin no se reparte
# desde la pantalla, igual que en nómina). Uso en la VM, como rrhh:
#   bash crear_superadmin.sh correo@dominio
# Si la cuenta no existe, la crea con una contraseña temporal que se muestra una vez.
set -euo pipefail
EMAIL="${1:?Uso: $0 correo}"
cd /home/rrhh/supabase-presupuesto
existe=$(docker compose exec -T db psql -U postgres -tA -c "select id from auth.users where email = '$EMAIL'")
if [ -z "$existe" ]; then
  CLAVE=$(openssl rand -base64 12)
  SRK=$(grep '^SERVICE_ROLE_KEY=' .env | cut -d= -f2-)
  curl -sf -X POST "http://127.0.0.1:8100/auth/v1/admin/users" -H "apikey: $SRK" -H "Authorization: Bearer $SRK" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$CLAVE\",\"email_confirm\":true,\"user_metadata\":{\"nombre\":\"Administrador\"}}" >/dev/null
  echo "Cuenta creada. Contraseña temporal (cámbiala al entrar): $CLAVE"
fi
docker compose exec -T db psql -U postgres -v ON_ERROR_STOP=1 -c \
  "insert into public.user_roles (user_id, role) select id, 'superadmin' from auth.users where email = '$EMAIL' on conflict do nothing"
echo "Listo: $EMAIL es superadministrador del sistema de presupuesto."
