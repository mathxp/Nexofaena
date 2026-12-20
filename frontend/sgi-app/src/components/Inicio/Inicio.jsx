import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CategoryScale, Chart as ChartJS, Filler, LinearScale, LineElement, PointElement, Tooltip } from 'chart.js';
import { Line } from 'react-chartjs-2';
import { LuDownload } from 'react-icons/lu';

import api from '../../api';
import { contarPendientes } from '../../services/entregasOffline';
import { cuando, diaISO, hora } from '../../utils/fechas';
import { descargarReporteTurno } from '../../utils/hojaTrabajador';
import { ENTREGAN, PANOL, rolActual } from '../../utils/roles';
import { plural } from '../../utils/texto';
import BotonComprobante from '../BotonComprobante';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip);

const CLASE_TIPO = { Entrega: 'np-azul', Préstamo: 'np-ambar', 'Entrega + préstamo': 'np-ambar', Devolución: 'np-verde', Recepción: 'np-morado' };
const DURACION = { agotado: ['np-rojo', 'Agotado'], pedir_ya: ['np-rojo', 'Pedir ya'], pronto: ['np-ambar', 'Pronto'], ok: ['np-verde', 'Alcanza'] };
const diaMes = (iso) => iso.slice(0, 10).split('-').reverse().slice(0, 2).join('-');
const urgencia = (p) => (p >= 70 ? ['np-rojo', 'Urgente'] : ['np-ambar', 'Pronto']);
const turnoDe = (f) => { const h = new Date(f).getHours(); return h >= 8 && h < 20 ? 'dia' : 'noche'; };

const Tarjeta = ({ clase, etiqueta, valor, que, detalle, boton, ir }) => (
  <article className="np-tarjeta np-pendiente">
    <span className={`np-pill ${clase}`}>{etiqueta}</span>
    <p><b>{valor}</b> {que}</p>
    <small>{detalle}</small>
    {ir && <button type="button" className="np-boton" onClick={ir}>{boton}</button>}
  </article>
);

const Grafico = ({ semanal }) => {
  const reales = semanal.historico.data;
  const ultimo = reales.length - 1;
  const vacio = { borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 5, tension: 0.35 };
  return (
    <div className="np-grafico">
      <Line
        data={{
          labels: [...semanal.historico.labels, 'Próxima'],
          datasets: [
            { ...vacio, label: 'Entregadas', data: [...reales, null], borderColor: '#5aaefb', backgroundColor: 'rgba(90, 174, 251, 0.14)', fill: true },
            { ...vacio, label: 'Estimado', data: [...reales.map((_, i) => (i === ultimo ? reales[i] : null)), semanal.proyeccion_proxima_semana], borderColor: '#fbbf24', borderDash: [6, 6], pointRadius: (c) => (c.dataIndex > ultimo ? 5 : 0), pointBackgroundColor: '#fbbf24' },
          ],
        }}
        options={{
          responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { display: false }, tooltip: { displayColors: false, filter: (i) => i.raw !== null && !(i.datasetIndex === 1 && i.dataIndex <= ultimo), callbacks: { label: (i) => `${i.dataset.label}: ${i.formattedValue} unidades` } } },
          scales: {
            y: { beginAtZero: true, border: { display: false }, grid: { color: '#1c3354' }, ticks: { maxTicksLimit: 5, color: '#93a4bd' } },
            x: { border: { display: false }, grid: { display: false }, ticks: { color: '#93a4bd', maxRotation: 0, autoSkipPadding: 12 } },
          },
        }}
      />
    </div>
  );
};

const Inicio = () => {
  const navigate = useNavigate();
  const rol = rolActual();
  const enPanol = PANOL.includes(rol);
  const [datos, setDatos] = useState(null);
  const [analisis, setAnalisis] = useState(null);
  const [error, setError] = useState('');
  const [sinEnviar, setSinEnviar] = useState(0);
  const [generando, setGenerando] = useState(false);

  useEffect(() => {
    api.get('/inicio/').then((r) => setDatos(r.data)).catch(() => setError('No se pudo cargar el resumen. Revisa la conexión e intenta de nuevo.'));
    // Aparte: el primer cálculo del día de los modelos toma unos segundos.
    if (enPanol) api.get('/inicio/analisis/').then((r) => setAnalisis(r.data)).catch(() => setAnalisis({ falla: true }));
    contarPendientes().then(setSinEnviar).catch(() => {});
  }, [enPanol]);

  const reporte = async () => {
    setGenerando(true);
    try {
      const turno = turnoDe(new Date());
      const { data } = await api.get(`/entregas-epp/?fecha=${diaISO()}`);
      await descargarReporteTurno(data.filter((e) => e.estado !== 'ANULADA' && turnoDe(e.fecha_entrega) === turno), turno);
    } catch {
      setError('No se pudo generar el reporte del turno.');
    } finally {
      setGenerando(false);
    }
  };

  const fecha = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
  const hoy = datos?.entregas_hoy;
  const atraso = datos?.prestamos_atrasados;
  const listo = analisis && !analisis.falla;
  const urgentes = listo ? analisis.comprar.filter((c) => c.probabilidad_quiebre >= 70).length : 0;

  return (
    <div className="np">
      <header className="np-cabecera">
        <div>
          <small>{fecha[0].toUpperCase() + fecha.slice(1)}{datos?.conteo.bodega_nombre ? ` · ${datos.conteo.bodega_nombre}` : ''} · Turno de {turnoDe(new Date()) === 'dia' ? 'día' : 'noche'}</small>
          <h1>Hoy en el pañol</h1>
        </div>
        {enPanol && <button type="button" className="np-boton" onClick={reporte} disabled={generando}><LuDownload /> {generando ? 'Generando…' : 'Reporte del turno (PDF)'}</button>}
      </header>

      {error && <div className="np-aviso np-rojo" role="alert">{error}</div>}
      {sinEnviar > 0 && <div className="np-aviso np-ambar">{plural(sinEnviar, 'entrega guardada en este equipo espera', 'entregas guardadas en este equipo esperan')} señal para enviarse. <Link to="/entregas">Ver</Link></div>}
      {!datos && !error && <p className="np-vacio">Cargando…</p>}

      {datos && (
        <div className="np-pendientes">
          {enPanol && (
            <Tarjeta
              clase={!listo ? '' : urgentes ? 'np-rojo' : 'np-verde'} etiqueta={!listo ? 'Calculando' : urgentes ? 'Requiere acción' : 'Al día'} valor={listo ? urgentes : '…'}
              que={urgentes === 1 ? 'producto por agotarse' : 'productos por agotarse'} detalle="Según el consumo y lo que tarda el proveedor." boton="Ver stock" ir={() => navigate('/inventario')}
            />
          )}
          <Tarjeta
            clase={atraso.cantidad ? 'np-rojo' : 'np-verde'} etiqueta={atraso.cantidad ? 'Atrasado' : 'Al día'} valor={atraso.cantidad} que={atraso.cantidad === 1 ? 'equipo sin devolver' : 'equipos sin devolver'}
            detalle={atraso.ejemplo ? `El más antiguo: ${atraso.ejemplo.codigo}, lo tiene ${atraso.ejemplo.trabajador}.` : `${datos.prestamos_en_terreno} en terreno, dentro de plazo.`}
            boton="Ver préstamos" ir={enPanol ? () => navigate('/prestamos') : null}
          />
          <Tarjeta
            clase={datos.conteo.pendientes ? 'np-azul' : 'np-verde'} etiqueta="Conteo del día" valor={datos.conteo.pendientes} que={datos.conteo.pendientes === 1 ? 'producto por contar' : 'productos por contar'}
            detalle={datos.conteo.pendientes ? 'Toma unos minutos desde el celular.' : 'El conteo de hoy está completo.'} boton={datos.conteo.pendientes ? 'Empezar conteo' : 'Ver resultado'} ir={enPanol ? () => navigate('/conteo') : null}
          />
          <Tarjeta
            clase={hoy.sin_firma ? 'np-ambar' : 'np-azul'} etiqueta={hoy.sin_firma ? `${hoy.sin_firma} sin firma` : 'Entregas de hoy'} valor={hoy.total} que={hoy.total === 1 ? 'entrega hoy' : 'entregas hoy'}
            detalle={`${hoy.dia} en turno de día y ${hoy.noche} de noche.`} boton="Nueva entrega" ir={ENTREGAN.includes(rol) ? () => navigate('/entregas') : null}
          />
        </div>
      )}

      {enPanol && datos?.alertas_abiertas > 0 && <div className="np-aviso np-ambar"><span>{plural(datos.alertas_abiertas, 'alerta sin atender', 'alertas sin atender')}. <Link to="/alertas">Revisar</Link></span></div>}

      {enPanol && !analisis && <p className="np-vacio">Calculando qué comprar y cuánto va a durar el stock…</p>}
      {analisis?.falla && <div className="np-aviso np-rojo">No se pudo calcular el análisis de stock. Recarga la página para intentar de nuevo.</div>}

      {listo && (
        <>
          <section className="np-tarjeta">
            <div className="np-fila"><h2>¿Qué hay que comprar?</h2>{analisis.comprar.length > 0 && <small>{plural(analisis.comprar.length, 'producto', 'productos')}</small>}</div>
            {analisis.comprar.length === 0 ? <p className="np-vacio">No hay que comprar nada por ahora.</p> : (
              <table className="np-tabla">
                <thead><tr><th>Producto</th><th>Pedir</th><th>Antes del</th><th>Urgencia</th></tr></thead>
                <tbody>{analisis.comprar.slice(0, 8).map((c) => (
                  <tr key={c.inventario_id}>
                    <td data-label="Producto"><strong>{c.producto_nombre}</strong><small>{c.bodega_nombre}</small></td><td data-label="Pedir">{c.cantidad_sugerida} unidades</td>
                    <td data-label="Antes del">{diaMes(c.fecha_sugerida_pedido)}</td><td data-label="Urgencia"><span className={`np-pill ${urgencia(c.probabilidad_quiebre)[0]}`}>{urgencia(c.probabilidad_quiebre)[1]}</span></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            <small className="np-nota">Regresión logística con los días de stock y el plazo del proveedor.</small>
          </section>

          <div className="np-dos">
            <section className="np-tarjeta">
              <div className="np-fila"><h2>¿Para cuántos días alcanza?</h2><Link to="/inventario">Ver todos</Link></div>
              {analisis.duracion.map((d) => {
                const [clase, texto] = DURACION[d.estado] || DURACION.ok;
                const escala = Math.max(d.tiempo_reposicion_dias * 2, 1);
                return (
                  <div key={d.inventario_id} className="np-dura" title={`Salen unas ${d.consumo_semanal} por semana. El proveedor tarda ${d.tiempo_reposicion_dias} días.`}>
                    <div className="np-fila"><strong>{d.producto_nombre}</strong><span className={`np-pill ${clase}`}>{d.estado === 'agotado' ? texto : `${plural(d.dias_restantes, 'día', 'días')}`}</span></div>
                    <i className={clase}><em style={{ width: `${Math.min(100, (d.dias_restantes / escala) * 100)}%` }} /><u style={{ left: '50%' }} /></i>
                  </div>
                );
              })}
              {analisis.duracion.length === 0 && <p className="np-vacio">Todavía no hay consumo suficiente para estimar.</p>}
              <small className="np-nota">Random Forest sobre el consumo. La marca es lo que tarda el proveedor.</small>
            </section>
            <section className="np-tarjeta">
              <h2>¿Cuánto se va a consumir?</h2>
              {analisis.semanal?.historico?.data?.length ? (
                <>
                  <p className="np-ayuda">La próxima semana se esperan unas <strong>{analisis.semanal.proyeccion_proxima_semana}</strong> unidades{analisis.semanal.confiable ? '' : ' (estimación preliminar)'}.</p>
                  <Grafico semanal={analisis.semanal} />
                  <ul className="np-lista">{analisis.por_producto.slice(0, 3).map((p) => <li key={p.id}><span>{p.nombre}</span><b>{p.mes} al mes</b></li>)}</ul>
                </>
              ) : <p className="np-vacio">Todavía no hay entregas suficientes para estimar.</p>}
              <small className="np-nota">Regresión lineal sobre las últimas 12 semanas.</small>
            </section>
          </div>
        </>
      )}

      {datos && (
        <section className="np-tarjeta">
          <div className="np-fila"><h2>Últimos movimientos</h2>{enPanol && <Link to="/movimientos">Ver todos</Link>}</div>
          <table className="np-tabla">
            <thead><tr><th>Hora</th><th>Quién</th><th>Qué</th><th>Tipo</th><th>Evidencia</th></tr></thead>
            <tbody>
              {datos.ultimos.slice(0, 6).map((m) => (
                <tr key={m.clave}>
                  <td data-label="Hora">{diaISO(new Date(m.fecha)) === diaISO() ? hora(m.fecha) : cuando(m.fecha)}</td>
                  <td data-label="Quién"><strong>{m.quien}</strong></td>
                  <td data-label="Qué">{m.que}</td>
                  <td data-label="Tipo"><span className={`np-pill ${CLASE_TIPO[m.tipo]}`}>{m.tipo}</span></td>
                  <td data-label="Evidencia">{m.entrega ? <BotonComprobante id={m.entrega} texto="Comprobante" /> : enPanol && <Link to={`/recibir?ver=${m.recepcion}`}>Ver guía</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {datos.ultimos.length === 0 && <p className="np-vacio">Todavía no hay movimientos.</p>}
        </section>
      )}
    </div>
  );
};

export default Inicio;
