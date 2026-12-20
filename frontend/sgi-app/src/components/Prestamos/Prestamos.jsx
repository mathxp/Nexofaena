import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LuSearch } from 'react-icons/lu';

import api from '../../api';
import { cuando } from '../../utils/fechas';
import { ENTREGAN, rolActual } from '../../utils/roles';

const ESTADOS = [['OPERATIVA', 'Buena', 'np-verde'], ['DAÑADA', 'Dañada', 'np-ambar'], ['PERDIDA', 'Perdida', 'np-rojo']];
const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const atraso = (d) => {
  if (!d.devolver_antes_de) return null;
  const ms = Date.now() - new Date(d.devolver_antes_de).getTime();
  if (ms <= 0) return null;
  const horas = Math.max(1, Math.floor(ms / 3600000));
  if (horas < 24) return `Atrasada ${horas} h`;
  const dias = Math.floor(horas / 24);
  return `Atrasada ${dias} ${dias === 1 ? 'día' : 'días'}`;
};

const Prestamos = () => {
  const puedeRecibir = ENTREGAN.includes(rolActual());
  const [enTerreno, setEnTerreno] = useState([]);
  const [devueltas, setDevueltas] = useState([]);
  const [vista, setVista] = useState('terreno');
  const [busqueda, setBusqueda] = useState('');
  const [elegido, setElegido] = useState(null);
  const [estado, setEstado] = useState('OPERATIVA');
  const [motivo, setMotivo] = useState('');
  const [mensaje, setMensaje] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [cargando, setCargando] = useState(true);

  const cargar = async () => {
    try {
      const [a, b] = await Promise.all([api.get('/detalles-entrega-epp/?pendientes=true'), api.get('/detalles-entrega-epp/?devueltas=hoy')]);
      // Lo más atrasado primero.
      setEnTerreno([...a.data].sort((x, y) => new Date(x.devolver_antes_de || x.prestado_en) - new Date(y.devolver_antes_de || y.prestado_en)));
      setDevueltas(b.data);
    } catch {
      setMensaje({ clase: 'np-rojo', texto: 'No se pudieron cargar los préstamos.' });
    } finally {
      setCargando(false);
    }
  };
  useEffect(() => { cargar(); }, []);

  const elegir = (d) => { setElegido(d); setEstado('OPERATIVA'); setMotivo(''); setMensaje(null); };

  const confirmar = async () => {
    if (estado !== 'OPERATIVA' && !motivo.trim()) { setMensaje({ clase: 'np-rojo', texto: 'Escribe qué pasó con el equipo.' }); return; }
    setGuardando(true);
    try {
      await api.post(`/detalles-entrega-epp/${elegido.id}/devolver/`, { estado_devolucion: estado, observacion: motivo.trim() });
      const codigo = elegido.unidad_activo_codigo;
      setMensaje({ clase: 'np-verde', texto: { OPERATIVA: `${codigo} devuelta. Ya se puede volver a prestar.`, DAÑADA: `${codigo} quedó en mantención y se avisó.`, PERDIDA: `${codigo} quedó de baja y se avisó.` }[estado] });
      setElegido(null);
      await cargar();
    } catch (err) {
      setMensaje({ clase: 'np-rojo', texto: err.response?.data?.detail || 'No se pudo registrar la devolución. Se necesita conexión.' });
    } finally {
      setGuardando(false);
    }
  };

  const atrasadas = enTerreno.filter(atraso);
  const lista = { terreno: enTerreno, atrasadas, devueltas }[vista];
  const q = sinTildes(busqueda).trim();
  const visibles = lista.filter((d) => !q || [d.producto_nombre, d.unidad_activo_codigo, d.trabajador_nombre].some((t) => sinTildes(t).includes(q)));

  return (
    <div className="np">
      <header className="np-cabecera">
        <div><small>Herramientas y elementos que se devuelven</small><h1>Préstamos y devoluciones</h1></div>
        <label className="np-buscar"><LuSearch /><input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar herramienta, código o persona" aria-label="Buscar" /></label>
      </header>
      {mensaje && <div className={`np-aviso ${mensaje.clase}`} role="status">{mensaje.texto}</div>}

      <div className={puedeRecibir ? 'np-con-panel' : ''}>
        <section>
          <div className="np-pestanas">
            {[['terreno', 'En terreno', enTerreno.length], ['atrasadas', 'Atrasadas', atrasadas.length], ['devueltas', 'Devueltas hoy', devueltas.length]].map(([id, texto, n]) => (
              <button key={id} type="button" className={vista === id ? 'activa' : ''} onClick={() => setVista(id)}>{texto} ({n})</button>
            ))}
          </div>
          <div className="np-tarjeta np-sin-relleno">
            <table className="np-tabla">
              <thead><tr><th>Herramienta</th><th>{vista === 'devueltas' ? 'La tenía' : 'La tiene'}</th><th>{vista === 'devueltas' ? 'Devuelta' : 'Devolver'}</th><th>Estado</th></tr></thead>
              <tbody>
                {visibles.map((d) => {
                  const tarde = atraso(d);
                  const tocable = vista !== 'devueltas' && puedeRecibir;
                  return (
                    <tr
                      key={d.id} className={`${tocable ? 'tocable' : ''} ${elegido?.id === d.id ? 'elegida' : ''}`} tabIndex={tocable ? 0 : undefined}
                      onClick={tocable ? () => elegir(d) : undefined} onKeyDown={tocable ? (e) => e.key === 'Enter' && elegir(d) : undefined}
                    >
                      <td data-label="Herramienta"><strong>{d.producto_nombre}</strong><small>{d.unidad_activo_codigo}</small></td>
                      <td data-label="Persona"><Link to={`/personas/${d.trabajador_id}`} onClick={(e) => e.stopPropagation()}>{d.trabajador_nombre}</Link><small>Desde {cuando(d.prestado_en)}</small></td>
                      <td data-label="Devolver">{vista === 'devueltas' ? cuando(d.fecha_devolucion) : d.devolver_antes_de ? cuando(d.devolver_antes_de) : '—'}</td>
                      <td data-label="Estado">
                        {vista === 'devueltas'
                          ? <><span className={`np-pill ${ESTADOS.find(([e]) => e === d.estado_devolucion)?.[2]}`}>{ESTADOS.find(([e]) => e === d.estado_devolucion)?.[1]}</span>{d.motivo_devolucion && <small>{d.motivo_devolucion}</small>}</>
                          : <span className={`np-pill ${tarde ? 'np-rojo' : 'np-azul'}`}>{tarde || 'En terreno'}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {visibles.length === 0 && <p className="np-vacio">{cargando ? 'Cargando…' : q ? 'Nada coincide con la búsqueda.' : 'No hay nada en esta lista.'}</p>}
          </div>
        </section>

        {puedeRecibir && (
          <aside className="np-tarjeta np-devolver">
            <h2>Registrar devolución</h2>
            {!elegido ? <p className="np-vacio">Toque en la lista la herramienta que volvió, o busque su código.</p> : (
              <>
                <div className="np-recuadro"><strong>{elegido.producto_nombre} · {elegido.unidad_activo_codigo}</strong><small>Prestada a {elegido.trabajador_nombre} {cuando(elegido.prestado_en)}</small></div>
                <span>¿En qué estado vuelve?</span>
                <div className="np-opciones">
                  {ESTADOS.map(([id, texto, clase]) => <button key={id} type="button" className={estado === id ? clase : ''} aria-pressed={estado === id} onClick={() => setEstado(id)}>{texto}</button>)}
                </div>
                {estado !== 'OPERATIVA' && <label>¿Qué pasó?<textarea rows={3} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder={estado === 'PERDIDA' ? 'Ej: se quedó en el camión' : 'Ej: antena quebrada'} /></label>}
                <button type="button" className="np-boton verde grande" onClick={confirmar} disabled={guardando}>{guardando ? 'Guardando…' : 'Confirmar devolución'}</button>
              </>
            )}
            <small>Si vuelve dañada o se pierde, queda bloqueada para préstamo y se crea un aviso.</small>
          </aside>
        )}
      </div>
    </div>
  );
};

export default Prestamos;
