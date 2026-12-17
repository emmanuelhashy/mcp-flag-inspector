import type { RequestHandler } from "./$types";
import {
  AUTH_SERVER_URL,
  metadataCorsOptionsRequestHandler,
  protectedResourceHandler,
} from "@demo/mcp-server";

const metadataHandler = protectedResourceHandler({
  authServerUrls: [AUTH_SERVER_URL],
});
const corsHandler = metadataCorsOptionsRequestHandler();

export const GET: RequestHandler = ({ request }) => metadataHandler(request);

export const OPTIONS: RequestHandler = () => corsHandler();
