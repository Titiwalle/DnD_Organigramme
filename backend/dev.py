"""Serveur de développement local (http://localhost:5000, avec Vite sur http://localhost:5173).

Lit backend/.env.dev (jamais commité) puis lance Flask en mode debug.
MongoDB de dev : conteneur Docker « registre-dev-mongo » sur le port 27018
(le 27017 est déjà pris par la base locale de WatchMe).

    docker run -d --name registre-dev-mongo --restart unless-stopped \
        -p 127.0.0.1:27018:27017 -v registre-dev-data:/data/db mongo:8
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ENV_FILE = os.path.join(HERE, ".env.dev")

if os.path.exists(ENV_FILE):
    with open(ENV_FILE, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip())

os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27018/registre")
os.environ.setdefault("SECRET_KEY", "dev-uniquement")

from app import app  # noqa: E402  (après l'environnement)

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
