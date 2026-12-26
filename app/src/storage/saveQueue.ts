// Serialize writes that share a connection so an unrelated write cannot join a transaction.
let saveQueue: Promise<unknown> = Promise.resolve();

export function serializeSave<T>(op: () => Promise<T>): Promise<T> {
  const next = saveQueue.catch(() => {}).then(op);
  saveQueue = next;
  return next;
}
