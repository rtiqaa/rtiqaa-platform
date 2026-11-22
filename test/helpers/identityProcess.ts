import { createApp } from "../../server.ts";
import { closePostgresPool } from "../../src/db/postgres.ts";

try {
  const app = await createApp();
  const server = app.listen(0, "127.0.0.1", () => {
    process.stdout.write(
      JSON.stringify({ port: (server.address() as any).port }) + "\n",
    );
  });
  process.on("SIGTERM", () => {
    server.closeAllConnections();
    server.close(async () => {
      await closePostgresPool();
      process.exit(0);
    });
  });
} catch {
  process.stderr.write("IDENTITY_PROCESS_START_FAILED\n");
  process.exit(1);
}
