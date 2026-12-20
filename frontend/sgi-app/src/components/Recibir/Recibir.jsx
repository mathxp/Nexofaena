import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LuCamera, LuCheck, LuMinus, LuPlus, LuTrash2 } from 'react-icons/lu';

import api from '../../api';
import { bodegaInicial, recordarBodega } from '../../utils/elegirBodega';
import { cuando } from '../../utils/fechas';
import { entero, PROPS_ENTERO } from '../../utils/numeros';
import SelectorBuscable from '../SelectorBuscable/SelectorBuscable';

// La foto del celular pesa varios MB: se achica hasta que la guía siga legible.
const achicar = (archivo) =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => {
      const escala = Math.min(1, 1400 / Math.max(img.width, img.height));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(img.width * escala);
      lienzo.height = Math.round(img.height * escala);
      lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
      URL.revokeObjectURL(url);
      resolve(lienzo.toDataURL('image/jpeg', 0.65));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('imagen')); };
    img.src = url;
  });

const Recibir = () => {
  const [parametros, setParametros] = useSearchParams();
  const enviando = useRef(false);
  const [bodegas, setBodegas] = useState([]);
  const [productos, setProductos] = useState([]);
  const [recientes, setRecientes] = useState([]);
  const [bodega, setBodega] = useState('');
  const [guia, setGuia] = useState({ numero: '', proveedor: '', foto: '' });
  const [lineas, setLineas] = useState([]); // { id, nombre, guia, recibida }
  const [mensaje, setMensaje] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [detalle, setDetalle] = useState(null);

  const cargar = () => Promise.all([api.get('/bodegas/'), api.get('/inventario/'), api.get('/recepciones/')])
    .then(([b, p, r]) => { setBodegas(b.data); setProductos(p.data); setRecientes(r.data); setBodega((x) => x || bodegaInicial(b.data)); })
    .catch(() => setMensaje({ clase: 'np-rojo', texto: 'No se pudieron cargar los datos. Revisa la conexión.' }));
  useEffect(() => { cargar(); }, []);

  const ver = parametros.get('ver');
  useEffect(() => {
    setDetalle(null);
    if (ver) api.get(`/recepciones/${ver}/`).then((r) => setDetalle(r.data)).catch(() => setMensaje({ clase: 'np-rojo', texto: 'No se encontró esa guía.' }));
  }, [ver]);

  const opciones = productos
    .filter((p) => String(p.bodega) === String(bodega) && !p.es_devolutivo && !lineas.some((l) => l.id === p.id))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .map((p) => ({ valor: p.id, etiqueta: p.nombre, detalle: p.codigo, busqueda: p.codigo }));

  const agregar = (id) => {
    const p = productos.find((x) => x.id === id);
    setLineas((prev) => [...prev, { id, nombre: p.nombre, guia: '', recibida: 0 }]);
  };
  const cambiarGuia = (id, valor) => setLineas((prev) => prev.map((l) => {
    if (l.id !== id) return l;
    const n = valor === '' ? '' : Math.max(0, Math.trunc(Number(valor) || 0));
    // Mientras no se corrija a mano, lo recibido sigue a lo que dice la guía.
    return { ...l, guia: n, recibida: l.recibida === (l.guia || 0) ? n || 0 : l.recibida };
  }));
  const cambiarRecibida = (id, delta) => setLineas((prev) => prev.map((l) => (l.id === id ? { ...l, recibida: Math.max(0, l.recibida + delta) } : l)));

  const tomarFoto = async (e) => {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;
    try {
      const foto = await achicar(archivo);
      setGuia((g) => ({ ...g, foto }));
    } catch {
      setMensaje({ clase: 'np-rojo', texto: 'No se pudo leer esa imagen. Intenta con otra foto.' });
    }
  };

  const total = lineas.reduce((t, l) => t + l.recibida, 0);
  const faltan = lineas.filter((l) => l.recibida < (l.guia || 0));

  const ingresar = async () => {
    if (enviando.current) return;
    if (!guia.numero.trim() || !guia.proveedor.trim()) { setMensaje({ clase: 'np-rojo', texto: 'Escribe el número de guía y el proveedor.' }); return; }
    if (lineas.some((l) => !l.guia)) { setMensaje({ clase: 'np-rojo', texto: 'Escribe cuánto dice la guía en cada producto.' }); return; }
    enviando.current = true;
    setGuardando(true);
    try {
      const { data } = await api.post('/recepciones/', {
        bodega: Number(bodega), numero_guia: guia.numero, proveedor: guia.proveedor, foto_guia: guia.foto,
        detalles: lineas.map((l) => ({ inventario: l.id, cantidad_guia: l.guia, cantidad_recibida: l.recibida })),
      });
      setMensaje({ clase: data.faltantes.length ? 'np-ambar' : 'np-verde', texto: `Guía ${guia.numero} ingresada: ${total} unidades al stock.${data.faltantes.length ? ` Quedó un aviso por lo que faltó: ${data.faltantes.join(', ')}.` : ''}` });
      setGuia({ numero: '', proveedor: '', foto: '' });
      setLineas([]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      cargar();
    } catch (err) {
      setMensaje({ clase: 'np-rojo', texto: err.response?.data?.detail || 'No se pudo ingresar. Se necesita conexión: los datos siguen aquí.' });
    } finally {
      enviando.current = false;
      setGuardando(false);
    }
  };

  return (
    <div className="np np-angosta">
      <header className="np-cabecera"><div><small>Contra la guía de despacho</small><h1>Recibir mercadería</h1></div></header>
      {mensaje && <div className={`np-aviso ${mensaje.clase}`} role="status">{mensaje.texto}</div>}

      {detalle && (
        <section className="np-tarjeta">
          <div className="np-fila"><h2>Guía N° {detalle.numero_guia}</h2><button type="button" className="np-boton" onClick={() => setParametros({})}>Cerrar</button></div>
          <small>{detalle.proveedor} · {detalle.bodega_nombre} · recibió {detalle.usuario_nombre}, {cuando(detalle.fecha)}</small>
          <ul className="np-lista">{detalle.detalles.map((d) => <li key={d.id}><span>{d.producto}</span><b className={Number(d.cantidad_recibida) < Number(d.cantidad_guia) ? 'np-texto-ambar' : ''}>{entero(d.cantidad_recibida)} de {entero(d.cantidad_guia)}</b></li>)}</ul>
          {detalle.foto_guia ? <img className="np-guia-grande" src={detalle.foto_guia} alt={`Guía de despacho ${detalle.numero_guia}`} /> : <p className="np-vacio">Se ingresó sin foto.</p>}
        </section>
      )}

      <section className="np-tarjeta np-form">
        <div className="np-guia">
          <label className="np-foto">
            {guia.foto ? <img src={guia.foto} alt="Guía de despacho" /> : <><LuCamera /> Foto de la guía</>}
            <input type="file" accept="image/*" capture="environment" onChange={tomarFoto} />
          </label>
          <div>
            <label>N° de guía<input value={guia.numero} maxLength={40} onChange={(e) => setGuia({ ...guia, numero: e.target.value })} inputMode="numeric" placeholder="48213" /></label>
            <label>Proveedor<input value={guia.proveedor} maxLength={120} onChange={(e) => setGuia({ ...guia, proveedor: e.target.value })} list="np-proveedores" /></label>
            <datalist id="np-proveedores">{[...new Set(recientes.map((r) => r.proveedor))].map((p) => <option key={p} value={p} />)}</datalist>
            <label>Bodega<select value={bodega} onChange={(e) => { setBodega(e.target.value); recordarBodega(e.target.value); setLineas([]); }}>{bodegas.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}</select></label>
          </div>
        </div>
      </section>

      <p className="np-ayuda">Agregue los productos de la guía y revise que lo que llegó coincida. Si falta algo, cambie la cantidad.</p>
      {lineas.map((l) => {
        const falta = (l.guia || 0) - l.recibida;
        return (
          <article key={l.id} className={`np-tarjeta np-linea ${falta > 0 ? 'falta' : ''}`}>
            <div className="np-fila"><strong>{l.nombre}</strong><button type="button" className="np-quitar" onClick={() => setLineas(lineas.filter((x) => x.id !== l.id))} aria-label={`Sacar ${l.nombre}`}><LuTrash2 /></button></div>
            <div className="np-fila">
              <label>Guía <input type="number" min="1" {...PROPS_ENTERO} value={l.guia} onChange={(e) => cambiarGuia(l.id, e.target.value)} /></label>
              <span className={!l.guia ? '' : falta > 0 ? 'np-texto-ambar' : 'np-texto-verde'}>{!l.guia ? '' : falta > 0 ? `Faltan ${falta}` : falta < 0 ? `Sobran ${-falta}` : 'Coincide'}</span>
              <div className="np-contador">
                <button type="button" className="np-mas" onClick={() => cambiarRecibida(l.id, -1)} aria-label="Uno menos"><LuMinus /></button><b>{l.recibida}</b>
                <button type="button" className="np-mas" onClick={() => cambiarRecibida(l.id, 1)} aria-label="Uno más"><LuPlus /></button>
              </div>
            </div>
          </article>
        );
      })}
      <SelectorBuscable key={lineas.length} opciones={opciones} valor="" onCambio={agregar} placeholder="Agregar producto de la guía" placeholderBusqueda="Nombre o código…" sinResultados="Ningún producto coincide. Si es nuevo, créalo en Stock." />

      <div className="np-pie">
        {faltan.length > 0 && <small>Se avisará que faltaron {faltan.map((l) => `${l.guia - l.recibida} de ${l.nombre}`).join(', ')}.</small>}
        <button type="button" className="np-boton verde grande" onClick={ingresar} disabled={guardando || lineas.length === 0}><LuCheck /> {guardando ? 'Ingresando…' : `Ingresar al stock (${total})`}</button>
      </div>

      {recientes.length > 0 && (
        <section className="np-tarjeta">
          <h2>Últimas guías</h2>
          <ul className="np-lista">
            {recientes.map((r) => <li key={r.id}><button type="button" className="np-enlace" onClick={() => { setParametros({ ver: r.id }); window.scrollTo({ top: 0 }); }}>N° {r.numero_guia} · {r.proveedor}</button><small>{cuando(r.fecha)}</small></li>)}
          </ul>
        </section>
      )}
    </div>
  );
};

export default Recibir;
