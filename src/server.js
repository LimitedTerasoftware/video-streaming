require("dotenv").config();

const app = require("./app");
const pool = require("./db");
const config = require("./config");

async function start() {
  await pool.query("SELECT 1");
  app.listen(config.port, () => {
    console.log(`Video API listening on port ${config.port}`);
  });
}

start().catch(async (error) => {
  console.error("Failed to start video API", error);
  await pool.end();
  process.exitCode = 1;
});
