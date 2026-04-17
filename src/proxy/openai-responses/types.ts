export interface OpenAIResponsesRequest {
  model: string;
  input: unknown[];
  stream: boolean;
  instructions?: string;
  prompt_cache_key?: string;
  previous_response_id?: string;
  tools?: unknown[];
  tool_choice?: unknown;
  parallel_tool_calls?: boolean;
  max_output_tokens?: number;
  reasoning?: {
    effort: string;
  };
  include?: string[];
  client_metadata?: Record<string, string>;
  metadata?: Record<string, string>;
  store?: boolean;
}

export interface AnthropicMessageResponse {
  id: string;
  type: "message";
  role: "assistant";
  model: string;
  content: AnthropicContentBlock[];
  stop_reason: "end_turn" | "tool_use" | "max_tokens";
  stop_sequence: null;
  usage: {
    input_tokens: number;
    output_tokens: number;
  };
}

export type AnthropicContentBlock =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "tool_use";
      id: string;
      name: string;
      input: Record<string, unknown>;
    };
