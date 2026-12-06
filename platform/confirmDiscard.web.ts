export function confirmDiscard(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(true);
  return Promise.resolve(window.confirm('放弃未保存的修改？\n\n离开后，未保存的照片和文字改动都会丢失。'));
}
