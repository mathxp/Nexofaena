const CLAVE = 'bodega_panol';

// La bodega se elige una vez por equipo; si no, la que atiende al trabajador.
export const bodegaInicial = (bodegas) => {
  const guardada = localStorage.getItem(CLAVE);
  const elegida = bodegas.find((b) => String(b.id) === guardada) || bodegas.find((b) => b.tipo === 'CENTRAL') || bodegas[0];
  return elegida ? String(elegida.id) : '';
};
export const recordarBodega = (id) => localStorage.setItem(CLAVE, id);
