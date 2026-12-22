// The cursor, login, thread and model share one JSON column. Serialize only
// the database read/modify/write, including edits from the desktop.
let pendingWrite: Promise<void> = Promise.resolve();

export function writeWeixinConfig<T>(write: () => Promise<T>): Promise<T> {
  const result = pendingWrite.then(write);
  pendingWrite = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
