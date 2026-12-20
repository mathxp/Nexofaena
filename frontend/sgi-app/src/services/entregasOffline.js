import api from '../api';
import { db } from '../db';

export const contarPendientes = () => db.entregas_pendientes.where({ sincronizado: 0 }).count();

/** Guarda en el equipo una entrega hecha sin señal, con su hora real. */
export const guardarEntregaPendiente = (payload) =>
  db.entregas_pendientes.add({
    payload, trabajador_id: payload.trabajador, fecha: payload.fecha_sin_conexion, sincronizado: 0,
  });

// Formato anterior a guardar el payload completo: puede quedar alguna en un equipo.
const convertirAntigua = (e) => ({
  trabajador: e.trabajador_id,
  bodega: e.bodega_id,
  firma_base64: e.firma_base64,
  observacion: e.observacion || '',
  canal: e.canal || 'BODEGA',
  latitud: e.latitud,
  longitud: e.longitud,
  precision_metros: e.precision_metros,
  geolocalizacion_capturada_en: e.geolocalizacion_capturada_en,
  fecha_sin_conexion: e.fecha,
  clave_cliente: `local-${e.trabajador_id}-${e.fecha}`.slice(0, 40),
  detalles: Object.keys(e.productos || {}).map((id) => ({ inventario: parseInt(id, 10), cantidad: e.productos[id], talla: '' })),
});

let enCurso = null;

/**
 * Envía las entregas guardadas en el equipo. Cada una lleva su clave, así que
 * reenviarla no la duplica. Devuelve { enviadas, rechazadas }: una rechazada
 * (ej. ya no había stock) queda guardada con su motivo para resolverla.
 */
export function sincronizarEntregasPendientes() {
  enCurso ??= (async () => {
    const pendientes = await db.entregas_pendientes.where({ sincronizado: 0 }).toArray();
    const rechazadas = [];
    let enviadas = 0;
    for (const entrega of pendientes) {
      try {
        await api.post('/entregas-epp/', entrega.payload || convertirAntigua(entrega));
        await db.entregas_pendientes.delete(entrega.id);
        enviadas += 1;
      } catch (err) {
        if (err.response?.status === 400) rechazadas.push(err.response.data?.detail || 'Entrega rechazada.');
        else break; // sin señal o servidor caído: se intenta después
      }
    }
    return { enviadas, rechazadas };
  })().finally(() => { enCurso = null; });
  return enCurso;
}
