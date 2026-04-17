import type { ServerResponse } from "node:http";

export type AnthropicErrorType =
  | "invalid_request_error"
  | "internal_server_error";

export class LocalError extends Error {
  public readonly statusCode: number;
  public readonly anthropicType: AnthropicErrorType;

  constructor(
    statusCode: number,
    anthropicType: AnthropicErrorType,
    message: string,
  ) {
    super(message);
    this.name = "LocalError";
    this.statusCode = statusCode;
    this.anthropicType = anthropicType;
  }
}

export function writeLocalError(response: ServerResponse, error: LocalError): void {
  response.statusCode = error.statusCode;
  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify({
      type: "error",
      error: {
        type: error.anthropicType,
        message: error.message,
      },
    }),
  );
}

export function toLocalError(error: unknown): LocalError {
  if (error instanceof LocalError) {
    return error;
  }

  return new LocalError(500, "internal_server_error", "internal server error");
}
