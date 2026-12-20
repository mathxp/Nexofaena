const HORA = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
const DIA = { day: '2-digit', month: '2-digit', year: 'numeric' };

export const hora = (f) => new Date(f).toLocaleTimeString('es-CL', HORA);
export const dia = (f) => new Date(f).toLocaleDateString('es-CL', DIA);
export const diaHora = (f) => `${dia(f)} · ${hora(f)}`;

// AAAA-MM-DD en hora local (toISOString usa UTC y de noche salta al día siguiente).
export const diaISO = (f = new Date()) =>
  `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;

// "hoy 20:00", "mañana 08:00" o "mar 15-12 20:00"
export const cuando = (f) => {
  const fecha = new Date(f);
  const otro = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return diaISO(d) === diaISO(fecha); };
  if (otro(0)) return `hoy ${hora(fecha)}`;
  if (otro(1)) return `mañana ${hora(fecha)}`;
  if (otro(-1)) return `ayer ${hora(fecha)}`;
  const semana = fecha.toLocaleDateString('es-CL', { weekday: 'short' }).replace('.', '');
  return `${semana} ${dia(fecha).slice(0, 5)} ${hora(fecha)}`;
};

// Cambio de turno siguiente (igual que EntregaEPP.fin_de_turno en el servidor).
export const finDeTurno = () => {
  const f = new Date();
  if (f.getHours() >= 20) f.setDate(f.getDate() + 1);
  f.setHours(f.getHours() >= 8 && f.getHours() < 20 ? 20 : 8, 0, 0, 0);
  return f;
};
