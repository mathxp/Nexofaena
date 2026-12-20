import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LuBarcode, LuFileSpreadsheet, LuPencil, LuPlus, LuSearch, LuTrash2, LuWrench } from 'react-icons/lu';

import api from '../../api';
import { entero, PROPS_ENTERO } from '../../utils/numeros';
import { ENTREGAN, rolActual } from '../../utils/roles';
import { clp, contiene, plural, primerError } from '../../utils/texto';
import ImportarExcel from '../ImportarExcel';
import Modal from '../Modal';
import Paginas from '../Paginas';

const POR_PAGINA = 15;
const CINCO_S = [['SEIRI', 'Seiri - Clasificar'], ['SEITON', 'Seiton - Ordenar'], ['SEISO', 'Seiso - Limpiar'], ['SEIKETSU', 'Seiketsu - Estandarizar'], ['SHITSUKE', 'Shitsuke - Disciplina']];
const VACIO = { bodega: '', codigo: '', nombre: '', categoria: '', marca: '', modelo: '', unidad_medida: 'UN', stock_actual: '', stock_minimo: '', stock_maximo: '', precio_unitario: '', ubicacion: '', vida_util_dias: '', tiempo_reposicion_dias: 7, clasificacion_5s: '', nota: '', es_devolutivo: false, es_activo_critico: false };
const ESTADO_UNIDAD = { DISPONIBLE: ['np-verde', 'En bodega'], ENTREGADA: ['np-azul', 'En terreno'], EN_MANTENCION: ['np-ambar', 'En mantención'], DE_BAJA: ['np-rojo', 'De baja'] };
const DIAS = { agotado: 'np-rojo', pedir_ya: 'np-rojo', pronto: 'np-ambar', ok: 'np-verde' };

const estadoDe = (p) => {
  const [actual, minimo, maximo] = [p.stock_actual, p.stock_minimo, p.stock_maximo].map(Number);
  if (actual <= 0) return ['np-rojo', 'Agotado'];
  if (minimo > 0 && actual <= minimo) return ['np-ambar', 'Reponer'];
  if (maximo > 0 && actual > maximo) return ['np-azul', 'De más'];
  return ['np-verde', 'Bien'];
};
const reponer = (p) => Number(p.stock_actual) <= 0 || (Number(p.stock_minimo) > 0 && Number(p.stock_actual) <= Number(p.stock_minimo));

// La categoría se guarda al principio de la descripción: "Casco — EPP, nota".
const separar = (descripcion) => {
  const m = /—\s*([^,]+),\s*(.*)$/s.exec(descripcion || '');
  return m ? { categoria: m[1].trim(), nota: m[2] } : { categoria: '', nota: descripcion || '' };
};

const Nivel = ({ p, duracion }) => {
  const tope = Number(p.stock_maximo) || Math.max(Number(p.stock_actual), Number(p.stock_minimo) * 2, 1);
  const ancho = (n) => `${Math.min(100, (Number(n) / tope) * 100)}%`;
  const d = duracion?.[p.id];
  return (
    <div className="np-nivel" title={`Mínimo ${entero(p.stock_minimo)}, máximo ${entero(p.stock_maximo)}`}>
      <div className="np-fila"><strong>{entero(p.stock_actual)}</strong>{d?.dias_restantes > 0 && <span className={`np-pill ${DIAS[d.estado] || ''}`}>{plural(d.dias_restantes, 'día', 'días')}</span>}</div>
      <i className={estadoDe(p)[0]}><em style={{ width: ancho(p.stock_actual) }} />{Number(p.stock_minimo) > 0 && <u style={{ left: ancho(p.stock_minimo) }} />}</i>
    </div>
  );
};

const FormularioProducto = ({ producto, bodegas, categorias, alCerrar, alGuardar }) => {
  const [f, setF] = useState(() => {
    if (!producto) return { ...VACIO, bodega: bodegas[0]?.id || '' };
    const base = Object.fromEntries(Object.keys(VACIO).map((k) => [k, producto[k] ?? VACIO[k]]));
    ['stock_actual', 'stock_minimo', 'stock_maximo', 'precio_unitario'].forEach((k) => { base[k] = entero(producto[k]) ?? ''; });
    return { ...base, ...separar(producto.descripcion) };
  });
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const poner = (e) => setF((x) => ({ ...x, [e.target.name]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const guardar = async (e) => {
    e.preventDefault();
    if (Number(f.stock_maximo) && Number(f.stock_minimo) > Number(f.stock_maximo)) { setError('El stock mínimo no puede ser mayor que el máximo.'); return; }
    const nota = f.nota.trim();
    const datos = {
      bodega: f.bodega, codigo: f.codigo.trim().toUpperCase(), nombre: f.nombre.trim(), marca: f.marca.trim(), modelo: f.modelo.trim(), unidad_medida: f.unidad_medida.trim() || 'UN',
      descripcion: f.categoria.trim() ? `${f.nombre.trim()} — ${f.categoria.trim().replace(/,/g, ' ')}, ${nota || 'uso operacional en faena.'}` : nota,
      stock_minimo: Number(f.stock_minimo || 0), stock_maximo: Number(f.stock_maximo || 0), precio_unitario: Number(f.precio_unitario || 0), ubicacion: f.ubicacion.trim(),
      vida_util_dias: f.vida_util_dias === '' ? null : Number(f.vida_util_dias), tiempo_reposicion_dias: Number(f.tiempo_reposicion_dias || 7),
      clasificacion_5s: f.clasificacion_5s || null, es_devolutivo: f.es_devolutivo, es_activo_critico: f.es_activo_critico,
      // El stock de un producto existente solo cambia con movimientos, que dejan registro.
      ...(producto ? {} : { stock_actual: f.es_devolutivo ? 0 : Number(f.stock_actual || 0), estado: true }),
    };
    setGuardando(true);
    setError('');
    try {
      if (producto) await api.patch(`/inventario/${producto.id}/`, datos);
      else await api.post('/inventario/', datos);
      alGuardar(`${datos.nombre} ${producto ? 'actualizado' : 'creado'}.`);
    } catch (err) {
      setError(primerError(err, 'No se pudo guardar. Revisa la conexión.'));
      setGuardando(false);
    }
  };

  const campo = (name, etiqueta, extra = {}) => <label className="np-campo">{etiqueta}<input name={name} value={f[name]} onChange={poner} {...extra} /></label>;
  const numero = (name, etiqueta, extra = {}) => campo(name, etiqueta, { type: 'number', min: 0, ...PROPS_ENTERO, ...extra });

  return (
    <Modal titulo={producto ? `Editar ${producto.nombre}` : 'Nuevo producto'} alCerrar={alCerrar}>
      <form className="np-formulario" onSubmit={guardar}>
        {error && <div className="np-aviso np-rojo np-todo" role="alert">{error}</div>}
        <div className="np-todo">{campo('nombre', 'Nombre', { required: true, maxLength: 100, placeholder: 'Ej: Guantes de cabritilla' })}</div>
        {campo('codigo', 'Código', { required: true, maxLength: 30, placeholder: 'Ej: G-001' })}
        <label className="np-campo">Bodega<select name="bodega" value={f.bodega} onChange={poner} required>{bodegas.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}</select></label>
        {campo('categoria', 'Categoría', { list: 'np-categorias', maxLength: 40, placeholder: 'Ej: EPP' })}
        <datalist id="np-categorias">{categorias.map((c) => <option key={c} value={c} />)}</datalist>
        {campo('marca', 'Marca', { maxLength: 100 })}
        {campo('modelo', 'Modelo', { maxLength: 100 })}
        {campo('unidad_medida', 'Se entrega por', { maxLength: 20, placeholder: 'UN, PAR o CAJA' })}
        {!producto && !f.es_devolutivo && numero('stock_actual', 'Stock inicial')}
        {numero('stock_minimo', 'Stock mínimo')}
        {numero('stock_maximo', 'Stock máximo')}
        {numero('precio_unitario', 'Precio por unidad (CLP)')}
        {campo('ubicacion', 'Dónde está guardado', { maxLength: 100, placeholder: 'Ej: Estante A-3' })}
        {numero('tiempo_reposicion_dias', 'Días que tarda el proveedor', { min: 1 })}
        {numero('vida_util_dias', 'Cuántos días dura (vida útil)', { min: 1, placeholder: 'Vacío = sin control' })}
        <label className="np-campo">Clasificación 5S<select name="clasificacion_5s" value={f.clasificacion_5s || ''} onChange={poner}><option value="">Sin clasificar</option>{CINCO_S.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label className="np-check np-todo"><input type="checkbox" name="es_devolutivo" checked={f.es_devolutivo} onChange={poner} /><span>Se presta y se devuelve<small>Se controla por unidad, con un código cada una (radios, herramientas).</small></span></label>
        <label className="np-check np-todo"><input type="checkbox" name="es_activo_critico" checked={f.es_activo_critico} onChange={poner} /><span>Es de alto valor<small>Si falta en un conteo, se exige la firma de quien autoriza.</small></span></label>
        <div className="np-todo">{campo('nota', 'Nota (opcional)', { maxLength: 250 })}</div>
        {producto && <small className="np-todo">El stock se cambia con Recibir mercadería, Movimientos o un conteo, para que quede registro.</small>}
        <div className="np-acciones np-todo"><button type="submit" className="np-boton azul" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button><button type="button" className="np-boton" onClick={alCerrar}>Cancelar</button></div>
      </form>
    </Modal>
  );
};

const Unidades = ({ producto, alCerrar, alCambiar }) => {
  const [unidades, setUnidades] = useState(null);
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState('');
  const cargar = () => api.get(`/unidades-activo/?inventario=${producto.id}`).then((r) => setUnidades(r.data)).catch(() => setError('No se pudieron cargar las unidades.'));
  useEffect(() => { cargar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const hacer = async (accion, falla) => {
    setError('');
    try { await accion(); await cargar(); alCambiar(); return true; } catch (err) { setError(primerError(err, falla)); return false; }
  };
  const agregar = async (e) => {
    e.preventDefault();
    if (codigo.trim() && await hacer(() => api.post('/unidades-activo/', { inventario: producto.id, codigo: codigo.trim().toUpperCase() }), 'No se pudo agregar.')) setCodigo('');
  };

  return (
    <Modal titulo={`Unidades de ${producto.nombre}`} alCerrar={alCerrar} ancho={560}>
      {error && <div className="np-aviso np-rojo" role="alert">{error}</div>}
      <form className="np-fila" onSubmit={agregar}><input className="np-crece" value={codigo} onChange={(e) => setCodigo(e.target.value)} maxLength={50} placeholder="Código, ej: RADIO-031" aria-label="Código de la unidad" /><button type="submit" className="np-boton azul"><LuPlus /> Agregar</button></form>
      <ul className="np-lista np-desliza">
        {unidades?.map((u) => (
          <li key={u.id}><span><strong>{u.codigo}</strong></span><span className="np-acciones"><span className={`np-pill ${ESTADO_UNIDAD[u.estado]?.[0]}`}>{ESTADO_UNIDAD[u.estado]?.[1] || u.estado}</span>
            {u.estado === 'EN_MANTENCION' && <button type="button" className="np-quitar" title="Ya está reparada" aria-label={`${u.codigo} reparada`} onClick={() => hacer(() => api.post(`/unidades-activo/${u.id}/reparar/`), 'No se pudo marcar como reparada.')}><LuWrench /></button>}
            {['DISPONIBLE', 'EN_MANTENCION'].includes(u.estado) && <button type="button" className="np-quitar" title="Dar de baja" aria-label={`Dar de baja ${u.codigo}`} onClick={() => window.confirm(`¿Dar de baja ${u.codigo}? No se puede deshacer.`) && hacer(() => api.delete(`/unidades-activo/${u.id}/`), 'No se pudo dar de baja.')}><LuTrash2 /></button>}
          </span></li>
        ))}
      </ul>
      {unidades?.length === 0 && <p className="np-vacio">Todavía no tiene unidades.</p>}
    </Modal>
  );
};

const Inventario = () => {
  const [parametros] = useSearchParams();
  const puedeEditar = ENTREGAN.includes(rolActual());
  const esAdmin = rolActual() === 'Administrador';
  const [productos, setProductos] = useState(null);
  const [bodegas, setBodegas] = useState([]);
  const [duracion, setDuracion] = useState(null);
  const [texto, setTexto] = useState('');
  const [bodega, setBodega] = useState('');
  const [ver, setVer] = useState(parametros.get('ver') === 'reponer' ? 'reponer' : 'todos');
  const [categoria, setCategoria] = useState('');
  const [pagina, setPagina] = useState(1);
  const [ventana, setVentana] = useState(null); // { tipo: 'form' | 'unidades' | 'excel', producto }
  const [mensaje, setMensaje] = useState(null);

  const cargar = () => {
    Promise.all([api.get('/inventario/'), api.get('/bodegas/')]).then(([p, b]) => { setProductos(p.data); setBodegas(b.data); }).catch(() => setMensaje({ clase: 'np-rojo', texto: 'No se pudo cargar el stock. Revisa la conexión.' }));
    // Aparte: sale de los modelos y la primera vez del día toma unos segundos.
    api.get('/dashboard/duracion-stock/').then((r) => setDuracion(Object.fromEntries(r.data.map((d) => [d.inventario_id, d])))).catch(() => {});
  };
  useEffect(cargar, []);
  useEffect(() => { setPagina(1); }, [texto, bodega, ver, categoria]);

  const activos = (productos || []).filter((p) => p.estado !== false);
  const categorias = [...new Set(activos.map((p) => p.categoria))].filter((c) => c && c !== 'Otros').sort((a, b) => a.localeCompare(b, 'es'));
  const base = activos.filter((p) => (!bodega || String(p.bodega) === bodega) && (!categoria || p.categoria === categoria) && (!texto.trim() || contiene(texto, p.nombre, p.codigo, p.marca, p.modelo)));
  const grupos = { todos: base, reponer: base.filter(reponer), demas: base.filter((p) => estadoDe(p)[1] === 'De más'), prestamo: base.filter((p) => p.es_devolutivo) };
  const lista = [...grupos[ver]].sort((a, b) => (ver === 'reponer' ? Number(a.stock_actual) - Number(b.stock_actual) : 0) || a.nombre.localeCompare(b.nombre, 'es'));
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const actual = Math.min(pagina, paginas);

  const desactivar = async (p) => {
    if (!window.confirm(`¿Sacar ${p.nombre} del stock? Su historial se conserva.`)) return;
    try { await api.delete(`/inventario/${p.id}/`); setMensaje({ clase: 'np-verde', texto: `${p.nombre} ya no aparece en el stock.` }); cargar(); } catch (err) { setMensaje({ clase: 'np-rojo', texto: primerError(err, 'No se pudo quitar.') }); }
  };
  const cerrar = () => setVentana(null);

  return (
    <div className="np">
      <header className="np-cabecera">
        <div><small>{productos ? `${plural(lista.length, 'producto', 'productos')} · valen ${clp(lista.reduce((t, p) => t + Number(p.stock_actual) * Number(p.precio_unitario), 0))}` : 'Lo que hay en bodega'}</small><h1>Stock</h1></div>
        {puedeEditar && <div className="np-acciones"><button type="button" className="np-boton" onClick={() => setVentana({ tipo: 'excel' })}><LuFileSpreadsheet /> Cargar desde Excel</button><button type="button" className="np-boton azul" onClick={() => setVentana({ tipo: 'form' })}><LuPlus /> Nuevo producto</button></div>}
      </header>
      {mensaje && <div className={`np-aviso ${mensaje.clase}`} role="status">{mensaje.texto}</div>}

      <div className="np-filtros">
        <label className="np-buscar np-crece"><LuSearch /><input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar por nombre, código o marca" aria-label="Buscar producto" /></label>
        <select value={bodega} onChange={(e) => setBodega(e.target.value)} aria-label="Bodega"><option value="">Todas las bodegas</option>{bodegas.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}</select>
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Categoría"><option value="">Todas las categorías</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
      </div>
      <div className="np-segmentos">{[['todos', 'Todos'], ['reponer', 'Por reponer'], ['demas', 'De más'], ['prestamo', 'Se prestan']].map(([id, n]) => <button key={id} type="button" className={ver === id ? 'activa' : ''} onClick={() => setVer(id)}>{n} <b>{grupos[id].length}</b></button>)}</div>

      <section className="np-tarjeta np-sin-relleno">
        <table className="np-tabla">
          <thead><tr><th>Producto</th><th>Bodega</th><th>Stock y cuánto alcanza</th><th>Precio</th><th>Estado</th>{puedeEditar && <th aria-label="Acciones" />}</tr></thead>
          <tbody>{lista.slice((actual - 1) * POR_PAGINA, actual * POR_PAGINA).map((p) => (
            <tr key={p.id}>
              <td data-label="Producto"><strong>{p.nombre}</strong><small>{[p.codigo, [p.marca, p.modelo].filter(Boolean).join(' '), p.es_devolutivo && 'Se presta', p.es_activo_critico && 'Alto valor'].filter(Boolean).join(' · ')}</small></td>
              <td data-label="Bodega">{p.bodega_nombre}<small>{p.ubicacion}</small></td>
              <td data-label="Stock"><Nivel p={p} duracion={duracion} /></td>
              <td data-label="Precio">{clp(p.precio_unitario)}</td>
              <td data-label="Estado"><span className={`np-pill ${estadoDe(p)[0]}`}>{estadoDe(p)[1]}</span></td>
              {puedeEditar && <td className="np-botones">
                {p.es_devolutivo && <button type="button" className="np-quitar" title="Unidades" aria-label={`Unidades de ${p.nombre}`} onClick={() => setVentana({ tipo: 'unidades', producto: p })}><LuBarcode /></button>}
                <button type="button" className="np-quitar" title="Editar" aria-label={`Editar ${p.nombre}`} onClick={() => setVentana({ tipo: 'form', producto: p })}><LuPencil /></button>
                {esAdmin && <button type="button" className="np-quitar" title="Sacar del stock" aria-label={`Sacar ${p.nombre}`} onClick={() => desactivar(p)}><LuTrash2 /></button>}
              </td>}
            </tr>
          ))}</tbody>
        </table>
        {productos && lista.length === 0 && <p className="np-vacio">{activos.length ? 'Ningún producto coincide con los filtros.' : 'Todavía no hay productos. Agrégalos uno a uno o cárgalos desde un Excel.'}</p>}
        {!productos && !mensaje && <p className="np-vacio">Cargando…</p>}
        <Paginas pagina={actual} total={paginas} cambiar={setPagina} />
      </section>

      {ventana?.tipo === 'form' && <FormularioProducto producto={ventana.producto} bodegas={bodegas} categorias={categorias} alCerrar={cerrar} alGuardar={(t) => { cerrar(); setMensaje({ clase: 'np-verde', texto: t }); cargar(); }} />}
      {ventana?.tipo === 'unidades' && <Unidades producto={ventana.producto} alCerrar={cerrar} alCambiar={cargar} />}
      {ventana?.tipo === 'excel' && <ImportarExcel tipo="productos" bodegas={bodegas} alCerrar={cerrar} alTerminar={cargar} />}
    </div>
  );
};

export default Inventario;
