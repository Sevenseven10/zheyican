export function showNotice(title: string, message?: string) {
  if (typeof window === 'undefined' || typeof window.alert !== 'function') return;
  window.alert(message ? `${title}\n\n${message}` : title);
}
