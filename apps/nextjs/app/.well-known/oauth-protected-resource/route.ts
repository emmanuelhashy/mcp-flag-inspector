import {
  AUTH_SERVER_URL,
  metadataCorsOptionsRequestHandler,
  protectedResourceHandler,
} from "@demo/mcp-server";

const handler = protectedResourceHandler({ authServerUrls: [AUTH_SERVER_URL] });
const corsHandler = metadataCorsOptionsRequestHandler();

export const GET = handler;
export const OPTIONS = corsHandler;
