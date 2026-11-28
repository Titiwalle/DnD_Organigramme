# Déploie le Registre sur le VPS OVH (https://dnd.watch.jp.net).
# Usage, depuis la racine du projet :  .\deploy.ps1
# Envoie le code (fichiers suivis par Git + nouveaux fichiers non ignorés), puis reconstruit
# et relance les conteneurs dans /srv/registre. Les données (volume MongoDB) ne sont pas touchées.
param([string]$SshHost = "ovh-vps")
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$archive = Join-Path $env:TEMP "registre-src.tgz"
$list = Join-Path $env:TEMP "registre-files.txt"
# (fichiers supprimés mais pas encore commités exclus : tar échouerait dessus)
git ls-files -co --exclude-standard | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } |
  Set-Content -Encoding ASCII $list
tar -czf $archive -T $list
if ($LASTEXITCODE -ne 0) { throw "Création de l'archive impossible." }
Remove-Item $list

scp -q $archive "${SshHost}:/tmp/registre-src.tgz"
if ($LASTEXITCODE -ne 0) { throw "Envoi vers le VPS impossible." }
Remove-Item $archive

$remote = @'
set -euo pipefail
sudo install -d -o deploy -g deploy -m 750 /srv/registre /srv/registre/mongo-init /srv/registre/backups
sudo -u deploy bash -s <<'EOS'
set -euo pipefail
cd /srv/registre
test -f .env || { echo "ERREUR : /srv/registre/.env manquant"; exit 1; }
rm -rf src.new && mkdir src.new && tar -xzf /tmp/registre-src.tgz -C src.new
rm -rf src && mv src.new src
cp src/deploy/docker-compose.prod.yml src/deploy/backup-mongo.sh .
cp src/deploy/mongo-init/*.js mongo-init/
chmod +x backup-mongo.sh && chmod 755 mongo-init && chmod 644 mongo-init/*.js
docker compose -f docker-compose.prod.yml up -d --build --remove-orphans
for i in $(seq 1 30); do
  s=$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose -f docker-compose.prod.yml ps -q app)" 2>/dev/null || echo starting)
  if [ "$s" = healthy ]; then echo "OK : le Registre répond et joint sa base."; docker image prune -f >/dev/null; exit 0; fi
  sleep 3
done
echo "ÉCHEC : l'app n'est pas saine après 90 s."; docker compose -f docker-compose.prod.yml logs --tail=40 app; exit 1
EOS
rm -f /tmp/registre-src.tgz
'@
$OutputEncoding = New-Object System.Text.UTF8Encoding $false  # pas de BOM envoyé à bash
# Windows PowerShell peut préfixer l'entrée d'un BOM : sed le retire avant bash.
$remote -replace "`r", "" | ssh $SshHost "sed '1s/^\xEF\xBB\xBF//' | bash -s"
if ($LASTEXITCODE -ne 0) { throw "Le déploiement a échoué." }
Write-Host "Registre déployé : https://dnd.watch.jp.net" -ForegroundColor Green
