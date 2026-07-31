const app = require("./app");
const env = require("./config/env");
const { connectDB } = require("./config/db");

async function main() {
  await connectDB(env.mongodbUri);
  console.log(`Connected to MongoDB at ${env.mongodbUri}`);

  app.listen(env.port, () => {
    console.log(`Auth server listening on http://localhost:${env.port}`);
  });
}

main().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
