import type { IncomingMessage, ServerResponse } from "node:http";
import { createAddonHandler } from "../src/router.ts";

const handler = createAddonHandler();

export default async function vercelHandler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  await handler(req, res);
}
