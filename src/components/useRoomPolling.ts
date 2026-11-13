import { useEffect } from 'react';

export function useRoomPolling(refresh: () => void, enabled: boolean, interval: number) {
  useEffect(() => {
    if (!enabled) return;
    function check() {
      if (!document.hidden && navigator.onLine) refresh();
    }
    check();
    const timer = window.setInterval(check, interval);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [refresh, enabled, interval]);
}
