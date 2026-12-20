import { useEffect, useRef, useState } from 'react';
import { LuCheck, LuMapPin, LuMinus, LuPlus } from 'react-icons/lu';

import api from '../../api';
import { bodegaInicial, recordarBodega } from '../../utils/elegirBodega';
import { PROPS_ENTERO } from '../../utils/numeros';
import { AJUSTAN_STOCK, rolActual } from '../../utils/roles';
import Firma from '../Firma';

const clp = (n) => Number(n).toLocaleString('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

const ConteoDelDia = () => {
  const firma = useRef(null);
  const [bodegas, setBodegas] = useState([]);
  const [bodega, setBodega] = useState('');
  const [conteo, setConteo] = useState(null);
  const [saltados, setSaltados] = useState([]);
  const [cantidad, setCantidad] = useState('');
  const [mensaje, setMensaje] = useState(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    api.get('/bodegas/').then((r) => { setBodegas(r.data); setBodega(bodegaInicial(r.data)); }).catch(() => setMensaje({ clase: 'np-rojo', texto: 'No se pudo cargar el conteo. Revisa la conexión.' }));
  }, []);
  const cargar = (id) => api.get(`/conteo-del-dia/?bodega=${id}`).then((r) => setConteo(r.data)).catch(() => setMensaje({ clase: 'np-rojo', texto: 'No se pudo cargar el conteo. Revisa la conexión.' }));
  useEffect(() => { if (bodega) { setConteo(null); setSaltados([]); setCantidad(''); cargar(bodega); } }, [bodega]);

  const productos = conteo?.productos || [];
  const faltan = productos.filter((p) => !p.contado);
  // Los saltados vuelven al final.
  const actual = faltan.find((p) => !saltados.includes(p.id)) || faltan[0];
  const resultado = conteo?.resultado;

  const guardar = async () => {
    if (cantidad === '') { setMensaje({ clase: 'np-rojo', texto: 'Escribe cuántos hay. Si no queda ninguno, pon 0.' }); return; }
    setGuardando(true);
    try {
      await api.post('/conteo-del-dia/', { bodega: Number(bodega), inventario: actual.id, cantidad });
      setMensaje(null);
      setCantidad('');
      await cargar(bodega);
    } catch (err) {
      setMensaje({ clase: 'np-rojo', texto: err.response?.data?.detail || 'No se guardó. Se necesita conexión.' });
    } finally {
      setGuardando(false);
    }
  };

  const corregir = async () => {
    if (resultado.requiere_firma && firma.current.vacia()) { setMensaje({ clase: 'np-rojo', texto: 'Hay una diferencia importante: firma quien autoriza la corrección.' }); return; }
    setGuardando(true);
    try {
      await api.post(`/auditorias-inventario/${resultado.auditoria}/ajustar_stock/`, { firma_autorizacion: resultado.requiere_firma ? firma.current.imagen() : null });
      setMensaje({ clase: 'np-verde', texto: 'El stock quedó igual a lo contado.' });
      await cargar(bodega);
    } catch (err) {
      setMensaje({ clase: 'np-rojo', texto: err.response?.data?.detail || 'No se pudo corregir el stock.' });
    } finally {
      setGuardando(false);
    }
  };

  const sumar = (n) => setCantidad((c) => Math.max(0, Number(c || 0) + n));
  const diferencia = resultado?.filas.reduce((t, f) => t + f.valor_clp, 0) || 0;

  return (
    <div className="np np-angosta">
      <header className="np-cabecera">
        <div><h1>Conteo del día</h1></div>
        {actual ? <strong>{conteo.contados + 1} de {productos.length}</strong> : null}
      </header>
      {productos.length > 0 && <div className="np-progreso" aria-hidden="true">{productos.map((p, i) => <i key={p.id} className={i < conteo.contados ? 'hecho' : i === conteo.contados ? 'actual' : ''} />)}</div>}
      {bodegas.length > 1 && <label className="np-campo">Bodega<select value={bodega} onChange={(e) => { setBodega(e.target.value); recordarBodega(e.target.value); }}>{bodegas.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}</select></label>}
      {mensaje && <div className={`np-aviso ${mensaje.clase}`} role="status">{mensaje.texto}</div>}

      {actual && (
        <>
          <section className="np-tarjeta">
            <span className="np-pill np-azul">{actual.motivo}</span>
            <h2 className="np-grande">{actual.nombre}</h2>
            <small><LuMapPin /> {actual.ubicacion || 'Sin ubicación'} · {actual.codigo}</small>
          </section>
          <div className="np-contar">
            <span>¿Cuántos hay en el estante?</span>
            <div>
              <button type="button" onClick={() => sumar(-1)} aria-label="Uno menos"><LuMinus /></button>
              <input type="number" min="0" {...PROPS_ENTERO} value={cantidad} onChange={(e) => setCantidad(e.target.value)} placeholder="0" aria-label="Cantidad contada" />
              <button type="button" onClick={() => sumar(1)} aria-label="Uno más"><LuPlus /></button>
            </div>
            <small>No mostramos cuánto debería haber, para que el conteo sea real. La diferencia se calcula después.</small>
          </div>
          <div className="np-pie np-pie-doble">
            <button type="button" className="np-boton grande" disabled={faltan.length < 2} onClick={() => { setSaltados((s) => [...s.filter((x) => x !== actual.id), actual.id].slice(-(faltan.length - 1))); setCantidad(''); }}>Saltar</button>
            <button type="button" className="np-boton azul grande" onClick={guardar} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar y seguir'}</button>
          </div>
        </>
      )}

      {resultado && (
        <section className="np-tarjeta">
          <h2><LuCheck /> Conteo terminado</h2>
          <p>{diferencia === 0 && resultado.filas.every((f) => !f.diferencia) ? 'Todo calza con el sistema.' : `Diferencia total: ${clp(diferencia)}.`}</p>
          <ul className="np-lista">
            {resultado.filas.map((f) => (
              <li key={f.producto}><span>{f.producto}<small>Sistema {f.sistema} · contado {f.contado}</small></span>
                <b className={f.diferencia < 0 ? 'np-texto-rojo' : f.diferencia > 0 ? 'np-texto-ambar' : 'np-texto-verde'}>{f.diferencia === 0 ? 'Calza' : `${f.diferencia > 0 ? '+' : ''}${f.diferencia} (${clp(f.valor_clp)})`}</b></li>
            ))}
          </ul>
          {resultado.auditoria && (AJUSTAN_STOCK.includes(rolActual()) ? (
            <>
              {resultado.requiere_firma && <div className="np-firma-corta"><Firma ref={firma} /></div>}
              <button type="button" className="np-boton azul grande" onClick={corregir} disabled={guardando}>Corregir el stock según el conteo</button>
            </>
          ) : <small>Un administrador o encargado de bodega debe autorizar la corrección del stock.</small>)}
        </section>
      )}
      {conteo && productos.length === 0 && <p className="np-vacio">Esta bodega no tiene productos por contar hoy.</p>}
      {!conteo && !mensaje && <p className="np-vacio">Cargando…</p>}
    </div>
  );
};

export default ConteoDelDia;
