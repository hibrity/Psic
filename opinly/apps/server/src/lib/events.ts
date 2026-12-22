import { EventEmitter } from "node:events";

/** Barramento em processo para SSE — dashboard atualiza em tempo real. */
export const bus = new EventEmitter();
bus.setMaxListeners(0);

export function emitResponse(surveyId: number): void {
  bus.emit("response", { surveyId, at: new Date().toISOString() });
}
