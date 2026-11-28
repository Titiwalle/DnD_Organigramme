// Exécuté UNE SEULE FOIS par l'image mongo, à la création du volume de données.
// Crée l'utilisateur applicatif, limité à la base du Registre.
const dbName = process.env.MONGO_APP_DB || "registre";
const appUser = process.env.MONGO_APP_USER;
const appPassword = process.env.MONGO_APP_PASSWORD;

if (!appUser || !appPassword) {
  throw new Error("MONGO_APP_USER et MONGO_APP_PASSWORD doivent être définis.");
}

db.getSiblingDB(dbName).createUser({
  user: appUser,
  pwd: appPassword,
  roles: [{ role: "readWrite", db: dbName }],
});

print(`Base "${dbName}" initialisée : utilisateur "${appUser}".`);
