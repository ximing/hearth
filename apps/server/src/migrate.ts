import "dotenv/config";
import { connect, migrate } from "./db.js";
if (!process.env.DATABASE_URL) throw new Error("Missing DATABASE_URL");
const { db, pool } = connect(process.env.DATABASE_URL);
try {
  await migrate(db);
  console.info("Hearth schema ready");
} finally {
  await pool.end();
}
