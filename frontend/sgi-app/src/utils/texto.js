// Para buscar: "Guantes Nitrilo" y "guantes nitrilo" son lo mismo.
export const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const contiene = (consulta, ...textos) => {
  const palabras = sinTildes(consulta).split(/\s+/).filter(Boolean);
  const todo = textos.map(sinTildes).join(' ');
  return palabras.every((p) => todo.includes(p));
};

export const iniciales = (nombre) => {
  const p = String(nombre || '?').split(' ').filter(Boolean);
  return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
};

export const plural = (n, uno, varios) => `${Number(n).toLocaleString('es-CL')} ${Number(n) === 1 ? uno : varios}`;
export const clp = (n) => Number(n || 0).toLocaleString('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

export const primerError = (err, porDefecto) => {
  const datos = err.response?.data;
  if (!datos || typeof datos !== 'object') return porDefecto;
  const valor = datos.detail || Object.values(datos)[0];
  return Array.isArray(valor) ? String(valor[0]) : String(valor || porDefecto);
};
