import { invoke, isTauri } from "@tauri-apps/api/core";

export const desktop = isTauri();

export async function engineRequest(path: string, init?: RequestInit): Promise<Response> {
  if (!desktop) return fetch(path, init);
  init?.signal?.throwIfAborted();
  try {
    const bytes = await invoke<ArrayBuffer>("api_request", { path, post: init?.method === "POST" });
    init?.signal?.throwIfAborted();
    return new Response(bytes, { headers: { "Content-Type": "application/json" } });
  } catch (error) {
    if (!Array.isArray(error)) throw error;
    const [status, body] = error as [number, string];
    return new Response(status === 503 ? JSON.stringify({ detail: body }) : body, { status });
  }
}
