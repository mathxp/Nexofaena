import { useEffect } from 'react';

import api from '../api';

// Render (plan gratis) duerme el servidor tras 15 min sin tráfico. Con un
// aviso cada 10 min nunca llega a dormirse mientras la app esté abierta.
const INTERVALO_MS = 10 * 60 * 1000;

/**
 * Mantiene despierto el servidor mientras la app está abierta.
 *
 * Sin esto, tras un rato sin uso, la primera acción esperaba cerca de un
 * minuto (el servidor arrancando). El primer aviso sale al abrir la app,
 * incluso en el login, para que ya esté listo al entrar.
 */
export function useServidorDespierto() {
  useEffect(() => {
    const avisar = () => {
      if (!navigator.onLine) return;
      api.get('/salud/', { sinCache: true }).catch(() => {});
    };

    avisar();
    const intervalo = setInterval(avisar, INTERVALO_MS);
    window.addEventListener('online', avisar);

    return () => {
      clearInterval(intervalo);
      window.removeEventListener('online', avisar);
    };
  }, []);
}
