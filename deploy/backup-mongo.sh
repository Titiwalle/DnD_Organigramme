#!/usr/bin/env bash
# Sauvegarde quotidienne de la base du Registre (cron de l'utilisateur deploy, 03:45 UTC).
# Garde les 14 dernières dans /srv/registre/backups.
#
# Restaurer :
#   cd /srv/registre
#   docker compose -f docker-compose.prod.yml exec -T mongo \
#     sh -c 'mongorestore --archive --gzip --drop -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' \
#     < backups/registre-AAAA-MM-JJ_HHMM.archive.gz
set -euo pipefail

cd /srv/registre
mkdir -p backups
file="backups/registre-$(date -u +%F_%H%M).archive.gz"

docker compose -f docker-compose.prod.yml exec -T mongo \
  sh -c 'mongodump --archive --gzip --db registre -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' \
  < /dev/null > "$file"

if [ "$(stat -c %s "$file")" -lt 200 ]; then
  echo "ERREUR : sauvegarde anormalement petite ($file)" >&2
  exit 1
fi

ls -1t backups/registre-*.archive.gz | tail -n +15 | xargs -r rm --
echo "Sauvegarde OK : $file ($(du -h "$file" | cut -f1))"
