import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LuDownload } from 'react-icons/lu';

import api from '../../api';
import { contarPendientes } from '../../services/entregasOffline';
import { cuando, diaISO, hora } from '../../utils/fechas';
import { descargarReporteTurno } from '../../utils/hojaTrabajador';
import { ENTREGAN, PANOL, rolActual } from '../../utils/roles';
import BotonComprobante from '../BotonComprobante';

const CLASE_TIPO = { Entrega: 'np-azul', Préstamo: 'np-ambar', 'Entrega + préstamo': 'np-ambar', Devolución: 'np-verde', Recepción: 'np-morado' };
const clp = (n) => Number(n).toLocaleString('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const turnoActual = () => { const h = new Date().getHours(); return h >= 8 && h < 20 ? 'dia' : 'noche'; };

const Pendiente = ({ clase, etiqueta, cantidad, que, detalle, boton, ir }) => (
  <article className="np-tarjeta np-pendiente">
    <span className={`np-pill ${cantidad ? clase : 'np-verde'}`}>{cantidad ? etiqueta : 'Al día'}</span>
    <p><b>{cantidad}</b> {que}</p>
    <small>{detalle}</small>
    <button type="button" className="np-boton" onClick={ir}>{boton}</button>
  </article>
);

const Barra = ({ nombre, valor, maximo }) => (
  <div className="np-barra"><span>{nombre}</span><i><em style={{ width: `${maximo ? Math.round((valor / maximo) * 100) : 0}%` }} /></i><b>{valor}</b></div>
);

const Inicio = () => {
  const navigate = useNavigate();
  const rol = rolActual();
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [sinEnviar, setSinEnviar] = useState(0);
  const [generando, setGenerando] = useState(false);

  useEffect(() => {
    api.get('/inicio/').then((r) => setDatos(r.data)).catch(() => setError('No se pudo cargar el resumen. Revisa la conexión e intenta de nuevo.'));
    contarPendientes().then(setSinEnviar).catch(() => {});
  }, []);

  const reporte = async () => {
    setGenerando(true);
    try {
      const turno = turnoActual();
      const { data } = await api.get(`/entregas-epp/?fecha=${diaISO()}`);
      await descargarReporteTurno(data.filter((e) => e.estado !== 'ANULADA' && (new Date(e.fecha_entrega).getHours() >= 8 && new Date(e.fecha_entrega).getHours() < 20 ? 'dia' : 'noche') === turno), turno);
    } catch {
      setError('No se pudo generar el reporte del turno.');
    } finally {
      setGenerando(false);
    }
  };

  const fecha = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
  const hoy = datos?.entregas_hoy;
  const atraso = datos?.prestamos_atrasados;

  return (
    <div className="np">
      <header className="np-cabecera">
        <div>
          <small>{fecha[0].toUpperCase() + fecha.slice(1)}{datos?.conteo.bodega_nombre ? ` · ${datos.conteo.bodega_nombre}` : ''} · Turno de {turnoActual() === 'dia' ? 'día' : 'noche'}</small>
          <h1>Hoy en el pañol</h1>
        </div>
        {PANOL.includes(rol) && <button type="button" className="np-boton" onClick={reporte} disabled={generando}><LuDownload /> {generando ? 'Generando…' : 'Reporte del turno (PDF)'}</button>}
      </header>

      {error && <div className="np-aviso np-rojo" role="alert">{error}</div>}
      {sinEnviar > 0 && <div className="np-aviso np-ambar">{sinEnviar} entrega(s) guardada(s) en este equipo esperan señal para enviarse. <Link to="/entregas">Ver</Link></div>}
      {!datos && !error && <p className="np-vacio">Cargando…</p>}

      {datos && (
        <>
          <div className="np-fila"><h2>Lo que hay que resolver hoy</h2>{datos.alertas_abiertas > 0 && PANOL.includes(rol) && <Link to="/alertas">{datos.alertas_abiertas} alertas sin atender</Link>}</div>
          <div className="np-pendientes">
            <Pendiente
              clase="np-rojo" etiqueta="Atrasado" cantidad={atraso.cantidad} que={atraso.cantidad === 1 ? 'herramienta sin devolver' : 'herramientas sin devolver'}
              detalle={atraso.ejemplo ? `La más antigua: ${atraso.ejemplo.producto} ${atraso.ejemplo.codigo}, la tiene ${atraso.ejemplo.trabajador}.` : `${datos.prestamos_en_terreno} en terreno, todas dentro de plazo.`}
              boton="Ver préstamos" ir={() => navigate('/prestamos')}
            />
            <Pendiente
              clase="np-ambar" etiqueta="Reponer" cantidad={datos.bajo_minimo.cantidad} que={datos.bajo_minimo.cantidad === 1 ? 'producto bajo el mínimo' : 'productos bajo el mínimo'}
              detalle={datos.bajo_minimo.nombres.join(', ') || 'Todo sobre el stock mínimo.'} boton="Ver stock" ir={() => navigate('/inventario')}
            />
            <Pendiente
              clase="np-azul" etiqueta="Conteo del día" cantidad={datos.conteo.pendientes} que={datos.conteo.pendientes === 1 ? 'producto por contar' : 'productos por contar'}
              detalle={datos.conteo.pendientes ? 'Toma unos minutos desde el celular.' : 'El conteo de hoy está completo.'} boton={datos.conteo.pendientes ? 'Empezar conteo' : 'Ver resultado'} ir={() => navigate('/conteo')}
            />
          </div>

          <div className="np-dos">
            <section className="np-tarjeta">
              <div className="np-fila"><h2>Entregas de hoy</h2><small>{hoy.total} {hoy.total === 1 ? 'entrega' : 'entregas'}{hoy.total > 0 && (hoy.sin_firma ? ` · ${hoy.sin_firma} sin firma` : ' · todas con firma')}</small></div>
              <Barra nombre="Turno de día" valor={hoy.dia} maximo={Math.max(hoy.dia, hoy.noche)} />
              <Barra nombre="Turno de noche" valor={hoy.noche} maximo={Math.max(hoy.dia, hoy.noche)} />
              <dl className="np-cifras">
                {datos.gasto_mes_clp !== undefined && <div><dt>Entregado en el mes</dt><dd>{clp(datos.gasto_mes_clp)}</dd></div>}
                <div><dt>En préstamo</dt><dd>{datos.prestamos_en_terreno}</dd></div>
                <div><dt>Sin sincronizar</dt><dd>{sinEnviar}</dd></div>
              </dl>
            </section>
            <section className="np-tarjeta">
              <div className="np-fila"><h2>Lo más retirado esta semana</h2>{PANOL.includes(rol) && <Link to="/inventario">Ver stock</Link>}</div>
              {datos.mas_retirado.map((p) => <Barra key={p.nombre} nombre={p.nombre} valor={p.total} maximo={datos.mas_retirado[0].total} />)}
              {datos.mas_retirado.length === 0 && <p className="np-vacio">Sin entregas en los últimos 7 días.</p>}
            </section>
          </div>

          <section className="np-tarjeta">
            <div className="np-fila"><h2>Últimos movimientos</h2>{PANOL.includes(rol) && <Link to="/movimientos">Ver todos</Link>}</div>
            <table className="np-tabla">
              <thead><tr><th>Hora</th><th>Quién</th><th>Qué</th><th>Tipo</th><th>Evidencia</th></tr></thead>
              <tbody>
                {datos.ultimos.map((m) => (
                  <tr key={m.clave}>
                    <td data-label="Hora">{diaISO(new Date(m.fecha)) === diaISO() ? hora(m.fecha) : cuando(m.fecha)}</td>
                    <td data-label="Quién"><strong>{m.quien}</strong></td>
                    <td data-label="Qué">{m.que}</td>
                    <td data-label="Tipo"><span className={`np-pill ${CLASE_TIPO[m.tipo]}`}>{m.tipo}</span></td>
                    <td data-label="Evidencia">{m.entrega ? <BotonComprobante id={m.entrega} texto="Comprobante" /> : PANOL.includes(rol) && <Link to={`/recibir?ver=${m.recepcion}`}>Ver guía</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {datos.ultimos.length === 0 && <p className="np-vacio">Todavía no hay movimientos.{ENTREGAN.includes(rol) && ' Empieza con una entrega.'}</p>}
          </section>
        </>
      )}
    </div>
  );
};

export default Inicio;
