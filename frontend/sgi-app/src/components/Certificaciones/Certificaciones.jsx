import { useEffect, useMemo, useState } from 'react';
import { FaIdCard, FaPlus, FaEdit, FaTrash, FaTimes, FaSearch } from 'react-icons/fa';

import api from '../../api';
import SelectorBuscable from '../SelectorBuscable/SelectorBuscable';
import './Certificaciones.css';

// Las más comunes en faena minera; se puede escribir cualquier otra.
const SUGERENCIAS = [
  'Inducción de faena',
  'Trabajo en altura física',
  'Licencia interna de conducción',
  'Primeros auxilios',
  'Rigger / Izaje de cargas',
  'Espacios confinados',
  'Examen ocupacional (altura geográfica)',
  'Uso y manejo de extintores',
  'Bloqueo y etiquetado (LOTO)',
];

const ESTADOS = {
  VENCIDA: { texto: 'Vencida', clase: 'cert-rojo' },
  POR_VENCER: { texto: 'Por vencer', clase: 'cert-ambar' },
  VIGENTE: { texto: 'Vigente', clase: 'cert-verde' },
};

const FORM_VACIO = {
  trabajador: '', nombre: '', entidad_emisora: '', codigo: '', fecha_emision: '', fecha_vencimiento: '', observacion: '',
};

const formatearFecha = (iso) => {
  if (!iso) return '—';
  const [a, m, d] = iso.split('-');
  return `${d}-${m}-${a}`;
};

const textoPlazo = (dias) => {
  if (dias < 0) return `venció hace ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'día' : 'días'}`;
  if (dias === 0) return 'vence hoy';
  return `vence en ${dias} ${dias === 1 ? 'día' : 'días'}`;
};

const normalizar = (texto) =>
  String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const primerError = (data) => {
  if (!data || typeof data !== 'object') return 'No se pudo guardar la certificación.';
  if (data.detail) return data.detail;
  const valor = Object.values(data)[0];
  return Array.isArray(valor) ? valor[0] : String(valor);
};

const Certificaciones = () => {
  const [certificaciones, setCertificaciones] = useState([]);
  const [trabajadores, setTrabajadores] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [exito, setExito] = useState('');
  const [filtroEstado, setFiltroEstado] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [form, setForm] = useState(FORM_VACIO);
  const [editandoId, setEditandoId] = useState(null);
  const [formAbierto, setFormAbierto] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const cargar = async () => {
    try {
      const [resCert, resTrab] = await Promise.all([
        api.get('/certificaciones/'),
        api.get('/trabajadores/?activo=true'),
      ]);
      setCertificaciones(resCert.data);
      setTrabajadores(resTrab.data);
    } catch (err) {
      console.error(err);
      setError('No se pudieron cargar las certificaciones.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => { cargar(); }, []);

  const conteo = useMemo(() => ({
    VENCIDA: certificaciones.filter((c) => c.estado === 'VENCIDA').length,
    POR_VENCER: certificaciones.filter((c) => c.estado === 'POR_VENCER').length,
    VIGENTE: certificaciones.filter((c) => c.estado === 'VIGENTE').length,
  }), [certificaciones]);

  const visibles = certificaciones.filter((c) => {
    if (filtroEstado && c.estado !== filtroEstado) return false;
    const consulta = normalizar(busqueda);
    if (!consulta) return true;
    return [c.trabajador_nombre, c.trabajador_cargo, c.nombre, c.entidad_emisora].some((t) => normalizar(t).includes(consulta));
  });

  const opcionesTrabajador = trabajadores
    .slice()
    .sort((a, b) => `${a.nombres} ${a.apellido_paterno}`.localeCompare(`${b.nombres} ${b.apellido_paterno}`, 'es'))
    .map((t) => ({
      valor: t.id,
      etiqueta: `${t.nombres} ${t.apellido_paterno}`,
      detalle: t.cargo || '',
      busqueda: `${t.rut} ${t.cargo || ''}`,
    }));

  const abrirNuevo = () => {
    setForm(FORM_VACIO);
    setEditandoId(null);
    setFormAbierto(true);
    setError('');
  };

  const abrirEdicion = (c) => {
    setForm({
      trabajador: String(c.trabajador), nombre: c.nombre, entidad_emisora: c.entidad_emisora || '', codigo: c.codigo || '',
      fecha_emision: c.fecha_emision || '', fecha_vencimiento: c.fecha_vencimiento, observacion: c.observacion || '',
    });
    setEditandoId(c.id);
    setFormAbierto(true);
    setError('');
  };

  const cerrarForm = () => {
    setFormAbierto(false);
    setEditandoId(null);
  };

  const cambiar = (e) => setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));

  const guardar = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.trabajador) return setError('Elige al trabajador.');

    setGuardando(true);
    const datos = { ...form, trabajador: Number(form.trabajador), fecha_emision: form.fecha_emision || null };
    try {
      if (editandoId) await api.put(`/certificaciones/${editandoId}/`, datos);
      else await api.post('/certificaciones/', datos);
      setExito(editandoId ? 'Certificación actualizada.' : 'Certificación registrada.');
      setTimeout(() => setExito(''), 3000);
      cerrarForm();
      await cargar();
    } catch (err) {
      setError(primerError(err.response?.data));
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async (c) => {
    if (!window.confirm(`¿Eliminar "${c.nombre}" de ${c.trabajador_nombre}?`)) return;
    try {
      await api.delete(`/certificaciones/${c.id}/`);
      await cargar();
    } catch {
      setError('No se pudo eliminar la certificación.');
    }
  };

  return (
    <div className="cert-pagina">
      <div className="cert-cabecera">
        <div>
          <h1><FaIdCard /> Certificaciones</h1>
          <p>Habilitaciones del personal con fecha de vencimiento. El sistema avisa en Alertas (y por Telegram) 30 días antes de que venzan y cuando vencen.</p>
        </div>
        <button type="button" className="cert-boton cert-boton-primario" onClick={abrirNuevo}>
          <FaPlus /> Nueva certificación
        </button>
      </div>

      {error && !formAbierto && <div className="cert-aviso cert-aviso-error">{error}</div>}
      {exito && <div className="cert-aviso cert-aviso-ok">{exito}</div>}

      <div className="cert-resumen">
        {[['', 'Todas', certificaciones.length, ''], ['VENCIDA', 'Vencidas', conteo.VENCIDA, 'cert-rojo'],
          ['POR_VENCER', 'Por vencer (30 días)', conteo.POR_VENCER, 'cert-ambar'], ['VIGENTE', 'Vigentes', conteo.VIGENTE, 'cert-verde']]
          .map(([valor, etiqueta, cantidad, clase]) => (
            <button
              key={etiqueta}
              type="button"
              className={`cert-filtro ${clase} ${filtroEstado === valor ? 'activo' : ''}`}
              onClick={() => setFiltroEstado(valor)}
              aria-pressed={filtroEstado === valor}
            >
              <span className="cert-filtro-num">{cantidad}</span>
              <span>{etiqueta}</span>
            </button>
          ))}
      </div>

      <div className="cert-buscador">
        <FaSearch />
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar por trabajador, cargo o certificación…"
          aria-label="Buscar certificaciones"
        />
      </div>

      {cargando ? (
        <div className="cert-vacio">Cargando…</div>
      ) : visibles.length === 0 ? (
        <div className="cert-vacio">
          {certificaciones.length === 0 ? 'Aún no hay certificaciones registradas.' : 'Ninguna certificación coincide con el filtro.'}
        </div>
      ) : (
        <div className="cert-tabla-contenedor">
          <table className="cert-tabla">
            <thead>
              <tr>
                <th>Trabajador</th>
                <th>Certificación</th>
                <th>Vence</th>
                <th>Estado</th>
                <th className="cert-der">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((c) => {
                const estado = ESTADOS[c.estado];
                return (
                  <tr key={c.id}>
                    <td data-label="Trabajador">
                      <strong>{c.trabajador_nombre}</strong>
                      <span className="cert-sub">{c.trabajador_cargo || 'Sin cargo'}</span>
                    </td>
                    <td data-label="Certificación">
                      {c.nombre}
                      {(c.entidad_emisora || c.codigo) && (
                        <span className="cert-sub">{[c.entidad_emisora, c.codigo && `N° ${c.codigo}`].filter(Boolean).join(' · ')}</span>
                      )}
                    </td>
                    <td data-label="Vence">
                      <span className="cert-num">{formatearFecha(c.fecha_vencimiento)}</span>
                      <span className="cert-sub">{textoPlazo(c.dias_para_vencer)}</span>
                    </td>
                    <td data-label="Estado">
                      <span className={`cert-pill ${estado.clase}`}>{estado.texto}</span>
                    </td>
                    <td className="cert-der" data-label="Acciones">
                      <button type="button" className="cert-icono" onClick={() => abrirEdicion(c)} title="Editar o renovar">
                        <FaEdit />
                      </button>
                      <button type="button" className="cert-icono cert-icono-peligro" onClick={() => eliminar(c)} title="Eliminar">
                        <FaTrash />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {formAbierto && (
        <div className="cert-modal-fondo" onClick={cerrarForm}>
          <form className="cert-modal" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
            <div className="cert-modal-cabecera">
              <h2>{editandoId ? 'Editar o renovar certificación' : 'Nueva certificación'}</h2>
              <button type="button" className="cert-icono" onClick={cerrarForm} aria-label="Cerrar"><FaTimes /></button>
            </div>

            {error && <div className="cert-aviso cert-aviso-error">{error}</div>}

            <label className="cert-campo cert-ancho">
              <span>Trabajador</span>
              <SelectorBuscable
                opciones={opcionesTrabajador}
                valor={form.trabajador}
                onCambio={(id) => setForm((prev) => ({ ...prev, trabajador: String(id) }))}
                placeholder="Buscar trabajador…"
                placeholderBusqueda="Nombre, RUT o cargo…"
                sinResultados="Ningún trabajador activo coincide."
                requerido
              />
            </label>

            <label className="cert-campo cert-ancho">
              <span>Certificación</span>
              <input name="nombre" list="cert-sugerencias" value={form.nombre} onChange={cambiar} required maxLength={120}
                placeholder="Ej: Trabajo en altura física" />
              <datalist id="cert-sugerencias">
                {SUGERENCIAS.map((s) => <option key={s} value={s} />)}
              </datalist>
            </label>

            <label className="cert-campo">
              <span>Entidad emisora (opcional)</span>
              <input name="entidad_emisora" value={form.entidad_emisora} onChange={cambiar} maxLength={120} placeholder="Ej: Mutual de Seguridad" />
            </label>

            <label className="cert-campo">
              <span>N° o código (opcional)</span>
              <input name="codigo" value={form.codigo} onChange={cambiar} maxLength={60} />
            </label>

            <label className="cert-campo">
              <span>Fecha de emisión (opcional)</span>
              <input type="date" name="fecha_emision" value={form.fecha_emision} onChange={cambiar} />
            </label>

            <label className="cert-campo">
              <span>Fecha de vencimiento</span>
              <input type="date" name="fecha_vencimiento" value={form.fecha_vencimiento} onChange={cambiar} required />
            </label>

            <label className="cert-campo cert-ancho">
              <span>Observación (opcional)</span>
              <input name="observacion" value={form.observacion} onChange={cambiar} />
            </label>

            <div className="cert-modal-acciones">
              <button type="button" className="cert-boton" onClick={cerrarForm}>Cancelar</button>
              <button type="submit" className="cert-boton cert-boton-primario" disabled={guardando}>
                {guardando ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default Certificaciones;
