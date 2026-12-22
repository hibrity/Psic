import { newId, type Answer } from "@opinly/shared";

/**
 * Fila de envio offline-first: respostas ganham um clientResponseId,
 * são persistidas pelo chamador (localStorage/IndexedDB) e reenviadas quando online.
 * Dedup: o mesmo clientResponseId nunca é enfileirado duas vezes.
 */
export interface QueuedResponse {
  clientResponseId: string;
  publicId: string;
  answers: Answer[];
  startedAt: number;
  queuedAt: number;
  attempts: number;
}

export function enqueue(queue: QueuedResponse[], publicId: string, answers: Answer[], startedAt: number): QueuedResponse[] {
  return [...queue, { clientResponseId: newId(), publicId, answers, startedAt, queuedAt: Date.now(), attempts: 0 }];
}

/** Envia itens pendentes; confirmados saem da fila, falhas voltam com attempts+1. */
export async function flush(
  queue: QueuedResponse[],
  send: (item: QueuedResponse) => Promise<void>
): Promise<QueuedResponse[]> {
  const rest = [...queue];
  for (const item of queue) {
    try {
      await send(item);
      const i = rest.indexOf(item);
      if (i >= 0) rest.splice(i, 1);
    } catch {
      item.attempts += 1;
    }
  }
  return rest;
}
