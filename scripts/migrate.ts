// Applique les migrations en attente, puis se ferme. Sans danger à exécuter plusieurs fois.
import { connectDatabase } from '../server/db/index.ts';

const database = await connectDatabase();
console.log('Base de données à jour : toutes les migrations sont appliquées.');
await database.close();
