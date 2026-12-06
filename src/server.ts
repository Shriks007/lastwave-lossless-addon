import { createServer } from "node:http";
import { createAddonHandler } from "./router.ts";

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "0.0.0.0";

const handler = createAddonHandler();
const server = createServer((req, res) => {
  void handler(req, res);
});

server.listen(port, host, () => {
  console.log(`LastWave Lossless Addon listening on http://${host}:${port}`);
  console.log(`Manifest: http://localhost:${port}/manifest.json`);
});
