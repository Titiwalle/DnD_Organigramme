# Le Registre des Compagnons

Application D&D qui regroupe les fiches de personnages de la campagne.
En ligne sur **https://dnd.watch.jp.net** (VPS OVH, voir [DEPLOY.md](DEPLOY.md)).

- **Backend** : Python (Flask), données dans **MongoDB**.
- **Frontend** : React (JSX) + Vite, CSS séparé.

## Fonctionnalités

- Fiches partagées : nom, rôle, classe, avatar, affectation, description générale.
- Témoignages : chaque compte écrit, modifie ou supprime son propre avis sur une fiche.
- Fiches « Not Release » : visibles seulement par leur créatrice et le compte Maitre.
- Onglet **Liens** : canvas des relations entre personnages et affectations, disposition mémorisée par compte.
- Mascotte Thêtas, personnalisable par le compte Thêtas Skoupa.
- Comptes avec rôles : `admin`, `member`, `lecteur` (lecture seule). Seul le compte **Admin** gère les comptes.
- Onglet Admin : listes (rôles, statuts, affectations, types de liens) et export ZIP des données.

## Lancer en local

Il faut **Python 3.12+**, **Node.js 20+** et un MongoDB local. Le plus simple pour MongoDB, avec Docker :

```powershell
docker run -d --name registre-mongo -p 127.0.0.1:27018:27017 mongo:8
```

**Backend**, sur http://localhost:5000 :

```powershell
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
$env:MONGODB_URI = "mongodb://localhost:27018/registre"
$env:ADMIN_PASSWORD = "un-mot-de-passe-de-dev"   # crée le compte Admin si la base est vide
python app.py
```

**Frontend**, dans un autre terminal, sur http://localhost:5173 :

```powershell
cd frontend
npm install
npm run dev
```

Vite renvoie `/api` vers `http://localhost:5000` : pas de CORS à configurer.

Pour partir de vraies données, importe un export ZIP de l'onglet Admin, ou un dossier contenant les anciens `.json` :

```powershell
cd backend
python import_json.py C:\chemin\registre-sauvegarde.zip --replace
```

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `MONGODB_URI` | Connexion MongoDB (défaut : `mongodb://localhost:27017/registre`) |
| `SECRET_KEY` | Signe les cookies de session. Absente : clé aléatoire à chaque démarrage |
| `ADMIN_PASSWORD` | Crée le compte Admin si la base n'a aucun compte. `import_json.py` l'utilise aussi pour remplacer son mot de passe |
| `COOKIE_SECURE` | `1` en production : cookie de session envoyé en HTTPS seulement |
| `BEHIND_PROXY` | `1` derrière Caddy : lit la vraie adresse du visiteur |
| `FLASK_DEBUG` | `1` pour le mode debug de `python app.py` (développement uniquement) |

## Sécurité

- Les mots de passe ne sont **jamais** stockés en clair : seul leur hachage (scrypt) est en base. L'API et l'export ne le renvoient jamais.
- Aucun mot de passe par défaut dans le code.
- Cookies de session `HttpOnly`, `SameSite=Lax` et `Secure` en production.
- Après 10 échecs de connexion en 15 minutes, par adresse IP ou par pseudo, les essais sont bloqués.

## Structure

```
backend/
  app.py            API Flask (routes) + service du frontend construit
  db.py             accès MongoDB (collections décrites en tête de fichier)
  import_json.py    import des anciennes données JSON / d'un export ZIP
frontend/           React + Vite (src/, public/)
deploy/             production : docker compose, init MongoDB, sauvegarde
Dockerfile          image unique : construit le frontend puis lance gunicorn
deploy.ps1          envoie le code sur le VPS et relance les conteneurs
```
