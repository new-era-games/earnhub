import { SqliteDriver } from '../src/db/sqlite-driver.js';
import { migrate } from '../src/db/migrate.js';

const driver = new SqliteDriver(process.env.DATABASE_PATH || 'data/earnhub.db');
const ran = await migrate(driver, (m) => console.log(m));
console.log(ran.length ? `migrations applied: ${ran.join(', ')}` : 'database already up to date');
