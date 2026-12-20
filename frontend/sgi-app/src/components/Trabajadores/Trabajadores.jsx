import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LuFileSpreadsheet, LuPencil, LuScanFace, LuSearch, LuUndo2, LuUserPlus, LuUserX } from 'react-icons/lu';

import api from '../../api';
import { formatearRut, normalizarRut } from '../../utils/rut';
import { contiene, iniciales, plural, primerError } from '../../utils/texto';
import ImportarExcel from '../ImportarExcel';
import Modal from '../Modal';
import Paginas from '../Paginas';

const POR_PAGINA = 18;
const VACIO = { rut: '', nombres: '', apellido_paterno: '', apellido_materno: '', cargo: '', turno: '', telefono: '', correo: '', fecha_ingreso: '', talla_guantes: '', talla_calzado: '', talla_ropa: '' };
const nombreDe = (t) => [t.nombres, t.apellido_paterno, t.apellido_materno].filter(Boolean).join(' ');

const Formulario = ({ persona, cargos, alCerrar, alGuardar }) => {
  const [f, setF] = useState(() => Object.fromEntries(Object.keys(VACIO).map((k) => [k, persona?.[k] ?? ''])));
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  const guardar = async (e) => {
    e.preventDefault();
    setGuardando(true);
    setError('');
    const limpio = normalizarRut(f.rut);
    const datos = { ...f, rut: persona ? persona.rut : `${limpio.slice(0, -1)}-${limpio.slice(-1)}`, fecha_ingreso: f.fecha_ingreso || null, turno: f.turno || null };
    try {
      if (persona) await api.patch(`/trabajadores/${persona.id}/`, datos);
      else await api.post('/trabajadores/', datos);
      alGuardar(`${f.nombres} ${f.apellido_paterno} ${persona ? 'actualizado' : 'agregado'}.`);
    } catch (err) {
      setError(primerError(err, 'No se pudo guardar. Revisa la conexión.'));
      setGuardando(false);
    }
  };
  const campo = (name, etiqueta, extra = {}) => <label className="np-campo">{etiqueta}<input name={name} value={f[name]} onChange={(e) => setF((x) => ({ ...x, [name]: e.target.value }))} {...extra} /></label>;

  return (
    <Modal titulo={persona ? `Editar a ${persona.nombres} ${persona.apellido_paterno}` : 'Agregar persona'} alCerrar={alCerrar}>
      <form className="np-formulario" onSubmit={guardar}>
        {error && <div className="np-aviso np-rojo np-todo" role="alert">{error}</div>}
        {campo('rut', 'RUT', { required: true, disabled: !!persona, placeholder: '12.345.678-5', onBlur: () => setF((x) => ({ ...x, rut: formatearRut(x.rut) })) })}
        {campo('nombres', 'Nombres', { required: true, maxLength: 100 })}
        {campo('apellido_paterno', 'Apellido paterno', { required: true, maxLength: 100 })}
        {campo('apellido_materno', 'Apellido materno', { maxLength: 100 })}
        {campo('cargo', 'Cargo', { required: true, maxLength: 100, list: 'np-cargos', placeholder: 'Ej: Rigger' })}
        <datalist id="np-cargos">{cargos.map((c) => <option key={c} value={c} />)}</datalist>
        <label className="np-campo">Turno<select value={f.turno} onChange={(e) => setF((x) => ({ ...x, turno: e.target.value }))}><option value="">Sin definir</option><option value="dia">Día</option><option value="noche">Noche</option></select></label>
        <h3 className="np-todo">Tallas, para proponerlas al entregar</h3>
        {campo('talla_guantes', 'Guantes', { maxLength: 10, placeholder: '9' })}
        {campo('talla_calzado', 'Calzado', { maxLength: 10, placeholder: '42' })}
        {campo('talla_ropa', 'Ropa', { maxLength: 10, placeholder: 'L' })}
        <h3 className="np-todo">Contacto (opcional)</h3>
        {campo('telefono', 'Teléfono', { type: 'tel', maxLength: 20 })}
        {campo('correo', 'Correo', { type: 'email' })}
        {campo('fecha_ingreso', 'Fecha de ingreso', { type: 'date' })}
        <div className="np-acciones np-todo"><button type="submit" className="np-boton azul" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button><button type="button" className="np-boton" onClick={alCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  );
};

const Trabajadores = () => {
  const [personas, setPersonas] = useState(null);
  const [prestamos, setPrestamos] = useState({});
  const [texto, setTexto] = useState('');
  const [ver, setVer] = useState('activos');
  const [cargo, setCargo] = useState('');
  const [pagina, setPagina] = useState(1);
  const [ventana, setVentana] = useState(null);
  const [mensaje, setMensaje] = useState(null);

  const cargar = () => {
    api.get('/trabajadores/').then((r) => setPersonas(r.data)).catch(() => setMensaje({ clase: 'np-rojo', texto: 'No se pudo cargar la lista. Revisa la conexión.' }));
    api.get('/detalles-entrega-epp/?pendientes=true').then((r) => setPrestamos(r.data.reduce((m, d) => ({ ...m, [d.trabajador_id]: (m[d.trabajador_id] || 0) + 1 }), {}))).catch(() => {});
  };
  useEffect(cargar, []);
  useEffect(() => { setPagina(1); }, [texto, ver, cargo]);

  const todas = personas || [];
  const cargos = [...new Set(todas.map((t) => t.cargo))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));
  const activos = todas.filter((t) => t.activo).length;
  const lista = todas
    .filter((t) => (ver === 'activos' ? t.activo : !t.activo) && (!cargo || t.cargo === cargo) && (!texto.trim() || contiene(texto, nombreDe(t), t.cargo, t.rut, formatearRut(t.rut))))
    .sort((a, b) => nombreDe(a).localeCompare(nombreDe(b), 'es'));
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const actual = Math.min(pagina, paginas);

  const hacer = async (accion, bien, falla) => {
    try { await accion(); setMensaje({ clase: 'np-verde', texto: bien }); cargar(); } catch (err) { setMensaje({ clase: 'np-rojo', texto: primerError(err, falla) }); }
  };
  const cerrar = () => setVentana(null);

  return (
    <div className="np">
      <header className="np-cabecera">
        <div><small>{personas ? `${plural(activos, 'persona activa', 'personas activas')} en ${plural(cargos.length, 'cargo', 'cargos')}` : 'Quiénes retiran del pañol'}</small><h1>Personas</h1></div>
        <div className="np-acciones"><button type="button" className="np-boton" onClick={() => setVentana({ tipo: 'excel' })}><LuFileSpreadsheet /> Cargar desde Excel</button><button type="button" className="np-boton azul" onClick={() => setVentana({ tipo: 'form' })}><LuUserPlus /> Agregar persona</button></div>
      </header>
      {mensaje && <div className={`np-aviso ${mensaje.clase}`} role="status">{mensaje.texto}</div>}

      <div className="np-filtros">
        <label className="np-buscar np-crece"><LuSearch /><input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar por nombre, RUT o cargo" aria-label="Buscar persona" /></label>
        <select value={cargo} onChange={(e) => setCargo(e.target.value)} aria-label="Cargo"><option value="">Todos los cargos</option>{cargos.map((c) => <option key={c}>{c}</option>)}</select>
        <div className="np-segmentos"><button type="button" className={ver === 'activos' ? 'activa' : ''} onClick={() => setVer('activos')}>Activas <b>{activos}</b></button><button type="button" className={ver === 'inactivos' ? 'activa' : ''} onClick={() => setVer('inactivos')}>Inactivas <b>{todas.length - activos}</b></button></div>
      </div>

      <div className="np-personas">
        {lista.slice((actual - 1) * POR_PAGINA, actual * POR_PAGINA).map((t) => (
          <article key={t.id} className={`np-tarjeta ${t.activo ? '' : 'np-apagada'}`}>
            <Link to={`/personas/${t.id}`} className="np-persona-link">
              <span className="np-avatar">{iniciales(`${t.nombres} ${t.apellido_paterno}`)}</span>
              <span><strong>{t.nombres} {t.apellido_paterno}</strong><small>{t.cargo}{t.turno ? ` · ${t.turno === 'dia' ? 'Día' : 'Noche'}` : ''}</small></span>
            </Link>
            <dl><div><dt>RUT</dt><dd>{formatearRut(t.rut)}</dd></div><div><dt>Tallas</dt><dd>{[t.talla_guantes, t.talla_calzado, t.talla_ropa].some(Boolean) ? [t.talla_guantes || '–', t.talla_calzado || '–', t.talla_ropa || '–'].join(' / ') : 'Sin registrar'}</dd></div></dl>
            <div className="np-fila">
              {prestamos[t.id] ? <span className="np-pill np-ambar">{plural(prestamos[t.id], 'préstamo', 'préstamos')}</span> : <small>Sin préstamos</small>}
              <span className="np-botones">
                {__PLAN_FACIAL__ && t.face_descriptor && <button type="button" className="np-quitar" title="Reiniciar rostro" aria-label={`Reiniciar rostro de ${nombreDe(t)}`} onClick={() => window.confirm(`¿Reiniciar el rostro de ${nombreDe(t)}?`) && hacer(() => api.post(`/trabajadores/${t.id}/reiniciar-rostro/`), 'Rostro reiniciado.', 'No se pudo reiniciar.')}><LuScanFace /></button>}
                <button type="button" className="np-quitar" title="Editar" aria-label={`Editar a ${nombreDe(t)}`} onClick={() => setVentana({ tipo: 'form', persona: t })}><LuPencil /></button>
                {t.activo
                  ? <button type="button" className="np-quitar" title="Desactivar" aria-label={`Desactivar a ${nombreDe(t)}`} onClick={() => window.confirm(`¿Desactivar a ${nombreDe(t)}? No podrá retirar, y su historial se conserva.`) && hacer(() => api.delete(`/trabajadores/${t.id}/`), `${t.nombres} ya no puede retirar.`, 'No se pudo desactivar.')}><LuUserX /></button>
                  : <button type="button" className="np-quitar" title="Reactivar" aria-label={`Reactivar a ${nombreDe(t)}`} onClick={() => hacer(() => api.patch(`/trabajadores/${t.id}/`, { activo: true }), `${t.nombres} puede retirar de nuevo.`, 'No se pudo reactivar.')}><LuUndo2 /></button>}
              </span>
            </div>
          </article>
        ))}
      </div>
      {personas && lista.length === 0 && <p className="np-vacio">{todas.length ? 'Nadie coincide con los filtros.' : 'Todavía no hay personas. Agrégalas una a una o cárgalas desde un Excel.'}</p>}
      {!personas && !mensaje && <p className="np-vacio">Cargando…</p>}
      <Paginas pagina={actual} total={paginas} cambiar={setPagina} />

      {ventana?.tipo === 'form' && <Formulario persona={ventana.persona} cargos={cargos} alCerrar={cerrar} alGuardar={(t) => { cerrar(); setMensaje({ clase: 'np-verde', texto: t }); cargar(); }} />}
      {ventana?.tipo === 'excel' && <ImportarExcel tipo="trabajadores" alCerrar={cerrar} alTerminar={cargar} />}
    </div>
  );
};

export default Trabajadores;
