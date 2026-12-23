import { connection } from "next/server";
import { serverConfig, type ServerConfig } from "@/lib/server-config";

/**
 * Whether this server lends its key and whether it replays the demo, read at request
 * time (not baked in at build), so the key dialog says what the server will really do.
 */
export async function GET() {
  await connection();
  return Response.json(serverConfig(process.env) satisfies ServerConfig);
}
