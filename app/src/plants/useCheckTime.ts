import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState } from 'react-native';

// The device can sleep through a due time with the plan still on screen.
export function useCheckTime() {
  const [now, setNow] = useState(() => new Date().toISOString());
  useFocusEffect(
    useCallback(() => {
      const refresh = () => setNow(new Date().toISOString());
      refresh();
      const timer = setInterval(refresh, 60_000);
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') refresh();
      });
      return () => {
        clearInterval(timer);
        sub.remove();
      };
    }, []),
  );
  return now;
}
