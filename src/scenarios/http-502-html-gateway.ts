import type { FaultScenario } from "../types.js";

const HTML_502_BODY = [
  "<!DOCTYPE html>",
  '<html lang="en">',
  "<head><title>502 Bad Gateway</title></head>",
  "<body>",
  "<center><h1>502 Bad Gateway</h1></center>",
  "<hr><center>cloudflare</center>",
  "</body>",
  "</html>",
].join("\n");

export const http502HtmlGatewayScenario: FaultScenario = {
  id: "http-502-html-gateway",
  name: "HTML 502 Bad Gateway (Cloudflare / Load Balancer)",
  aliases: ["502", "html-502", "bad-gateway"],
  description:
    "Returns HTTP 502 with Content-Type: text/html (HTML error page instead of JSON) to test non-JSON error handling.",
  execute() {
    return {
      type: "response",
      payload: {
        status: 502,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-faultwire-injected": "true",
        },
        body: HTML_502_BODY,
      },
      summary: "HTTP 502 Bad Gateway (text/html error page)",
    };
  },
};
