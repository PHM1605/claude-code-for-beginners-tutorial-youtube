const { MongoMemoryServer } = require("mongodb-memory-server");

async function main() {
  const mongod = await MongoMemoryServer.create({
    instance: { port: 27117, dbName: "auth_demo" },
  });
  console.log("MONGO_READY " + mongod.getUri());

  process.on("SIGINT", async () => {
    await mongod.stop();
    process.exit(0);
  });
}

main();
