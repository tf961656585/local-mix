import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { LocalError } from "../errors/local-error.js";
import type { UpstreamRequest } from "./build-upstream-request.js";

export async function openUpstreamResponse(
  upstreamRequest: UpstreamRequest,
): Promise<IncomingMessage> {
  const url = new URL(upstreamRequest.url);
  const requestImpl = selectRequestImpl(url.protocol);
  const method = upstreamRequest.init.method ?? "GET";
  const headers = toNodeHeaders(upstreamRequest.init.headers);
  const body = upstreamRequest.init.body;

  return await new Promise<IncomingMessage>((resolve, reject) => {
    const request = requestImpl(url, { method, headers }, (response) => {
      resolve(response);
    });

    request.on("error", (error) => {
      reject(error);
    });

    if (typeof body === "string") {
      request.end(body);
      return;
    }

    reject(
      new LocalError(500, "internal_server_error", "unsupported upstream request body type"),
    );
  });
}

function selectRequestImpl(protocol: string) {
  if (protocol === "http:") {
    return requestHttp;
  }

  if (protocol === "https:") {
    return requestHttps;
  }

  throw new LocalError(500, "internal_server_error", `unsupported upstream protocol: ${protocol}`);
}

function toNodeHeaders(headersInit: RequestInit["headers"]): Record<string, string> {
  if (!headersInit) {
    return {};
  }

  const headers = new Headers(headersInit);
  const result: Record<string, string> = {};
  headers.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}
