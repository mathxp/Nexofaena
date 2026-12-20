import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  LuArrowRight, LuBox, LuCheck, LuChevronLeft, LuChevronRight, LuDelete, LuMinus, LuPlus, LuSearch, LuShield, LuTriangleAlert, LuWrench, LuX,
} from 'react-icons/lu';

import api from '../../api';
import { db } from '../../db';
import { useGeolocalizacion } from '../../hooks/useGeolocalizacion';
import { contarPendientes, guardarEntregaPendiente, sincronizarEntregasPendientes } from '../../services/entregasOffline';
import { bodegaInicial, recordarBodega } from '../../utils/elegirBodega';
import { cuando, diaHora, diaISO, finDeTurno } from '../../utils/fechas';
import { entero } from '../../utils/numeros';
import { formatearRut, normalizarRut } from '../../utils/rut';
import BotonComprobante from '../BotonComprobante';
import Firma from '../Firma';
import { MarcaNexoFaena } from '../Marca/LogoNexoFaena';
import './Entregas.css';

const PASOS = ['Quién retira', 'Qué se lleva', 'Firma'];
const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'K', '0', 'borrar'];
const PRESTAMOS = 'Préstamos';

const nombreDe = (t) => `${t.nombres} ${t.apellido_paterno}`;
const inicialesDe = (nombre) => nombre.split(' ').filter(Boolean).map((p) => p[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Qué talla de la ficha corresponde a cada producto.
const tallaSugerida = (producto, trabajador) => {
  const n = sinTildes(producto.nombre);
  if (/guante/.test(n)) return trabajador.talla_guantes || '';
  if (/zapato|bota|calzado/.test(n)) return trabajador.talla_calzado || '';
  if (/buzo|chaleco|overol|polera|pantalon|parka|chaqueta|camisa|traje/.test(n)) return trabajador.talla_ropa || '';
  return null; // no lleva talla
};

const Entregas = () => {
  const navigate = useNavigate();
  const [parametros, setParametros] = useSearchParams();
  const firma = useRef(null);
  const enviando = useRef(false);
  const clave = useRef(''); // la misma en cada reintento: el servidor no duplica
  const { capturar: capturarGps } = useGeolocalizacion();

  const [paso, setPaso] = useState(0); // 0, 1, 2 y 3 = lista
  const [enLinea, setEnLinea] = useState(navigator.onLine);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [porEnviar, setPorEnviar] = useState(0);

  const [datos, setDatos] = useState({ trabajadores: [], inventario: [], bodegas: [], unidades: [], prestados: [], hoy: [] });
  const [bodega, setBodega] = useState('');
  const [rut, setRut] = useState('');
  const [trabajador, setTrabajador] = useState(null);
  const [ficha, setFicha] = useState(null);
  const [carrito, setCarrito] = useState({}); // { [inventarioId]: { cantidad, talla, motivo, unidad } }
  const [categoria, setCategoria] = useState('Todo');
  const [busqueda, setBusqueda] = useState('');
  const [resultado, setResultado] = useState(null);

  const cargar = useCallback(async () => {
    try {
      if (!navigator.onLine) throw new Error('sin señal');
      const vacio = () => ({ data: [] });
      const [trab, inv, bod, uni, pres, hoy] = await Promise.all([
        api.get('/trabajadores/'), api.get('/inventario/'), api.get('/bodegas/'),
        api.get('/unidades-activo/?estado=DISPONIBLE').catch(vacio),
        api.get('/detalles-entrega-epp/?pendientes=true').catch(vacio),
        api.get(`/entregas-epp/?fecha=${diaISO()}&limite=12`).catch(vacio),
      ]);
      setDatos({ trabajadores: trab.data, inventario: inv.data, bodegas: bod.data, unidades: uni.data, prestados: pres.data, hoy: hoy.data });
      setBodega((b) => b || bodegaInicial(bod.data));
      await Promise.all([db.cache_trabajadores.bulkPut(trab.data), db.cache_inventario.bulkPut(inv.data), db.cache_bodegas.bulkPut(bod.data)]);
    } catch (err) {
      if (navigator.onLine && err.response) {
        setError('No se pudieron cargar los datos. Revisa tu sesión e intenta de nuevo.');
        return;
      }
      const [trabajadores, inventario, bodegas] = await Promise.all([db.cache_trabajadores.toArray(), db.cache_inventario.toArray(), db.cache_bodegas.toArray()]);
      setDatos({ trabajadores, inventario, bodegas, unidades: [], prestados: [], hoy: [] });
      setBodega((b) => b || bodegaInicial(bodegas));
    }
  }, []);

  const sincronizar = useCallback(async () => {
    if (!navigator.onLine || (await contarPendientes()) === 0) return;
    const { enviadas, rechazadas } = await sincronizarEntregasPendientes();
    if (enviadas) setAviso(`Se enviaron ${enviadas} entrega(s) que estaban guardadas en este equipo.`);
    if (rechazadas.length) setError(`${rechazadas.length} entrega(s) guardada(s) no se pudieron registrar: ${rechazadas[0]}`);
    setPorEnviar(await contarPendientes());
  }, []);

  useEffect(() => {
    const alVolver = async () => { setEnLinea(true); await sincronizar(); cargar(); };
    const alCaer = () => setEnLinea(false);
    window.addEventListener('online', alVolver);
    window.addEventListener('offline', alCaer);
    contarPendientes().then(setPorEnviar);
    sincronizar().finally(cargar);
    return () => {
      window.removeEventListener('online', alVolver);
      window.removeEventListener('offline', alCaer);
    };
  }, [cargar, sincronizar]);

  // ---------- Paso 1 ----------
  const elegir = useCallback((t) => {
    if (t.activo === false) return;
    setTrabajador(t);
    setFicha(null);
    setCarrito({});
    setCategoria('Todo');
    setBusqueda('');
    setError('');
    setAviso('');
    clave.current = crypto.randomUUID();
    setPaso(1);
    if (navigator.onLine) api.get(`/trabajadores/${t.id}/ficha/`).then((r) => setFicha(r.data)).catch(() => {});
  }, []);

  // Viene desde la ficha de una persona: se salta el primer paso.
  useEffect(() => {
    const id = parametros.get('trabajador');
    const t = id && datos.trabajadores.find((x) => String(x.id) === id);
    if (!t) return;
    setParametros({}, { replace: true });
    elegir(t);
  }, [datos.trabajadores, parametros, setParametros, elegir]);

  const coincidencias = useMemo(() => {
    const escrito = normalizarRut(rut);
    if (escrito.length < 4) return [];
    return datos.trabajadores.filter((t) => normalizarRut(t.rut).startsWith(escrito)).slice(0, 4);
  }, [rut, datos.trabajadores]);

  const atendidos = useMemo(() => {
    const ids = [...new Set(datos.hoy.map((e) => e.trabajador))].slice(0, 6);
    return ids.map((id) => datos.trabajadores.find((t) => t.id === id)).filter(Boolean);
  }, [datos.hoy, datos.trabajadores]);

  const teclear = (tecla) => setRut((r) => {
    const limpio = normalizarRut(r);
    return tecla === 'borrar' ? limpio.slice(0, -1) : (limpio + tecla).slice(0, 9);
  });

  const prestamosDe = (id) => datos.prestados.filter((d) => d.trabajador_id === id).length;

  // ---------- Paso 2 ----------
  const libresDe = (id) => datos.unidades.filter((u) => u.inventario === id);

  const productos = useMemo(() => datos.inventario
    .filter((p) => String(p.bodega) === String(bodega) && p.estado !== false)
    .filter((p) => (p.es_devolutivo ? datos.unidades.some((u) => u.inventario === p.id) : Number(p.stock_actual) > 0))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')), [datos.inventario, datos.unidades, bodega]);

  const categorias = useMemo(() => {
    const propias = [...new Set(productos.filter((p) => !p.es_devolutivo).map((p) => p.categoria || 'Otros'))].sort((a, b) => (b === 'EPP') - (a === 'EPP') || a.localeCompare(b, 'es'));
    return ['Todo', ...propias, ...(productos.some((p) => p.es_devolutivo) ? [PRESTAMOS] : [])];
  }, [productos]);

  const consulta = sinTildes(busqueda).trim();
  const visibles = productos.filter((p) => {
    if (consulta) return sinTildes(p.nombre).includes(consulta) || sinTildes(p.codigo).includes(consulta);
    if (categoria === 'Todo') return true;
    return categoria === PRESTAMOS ? p.es_devolutivo : !p.es_devolutivo && (p.categoria || 'Otros') === categoria;
  });

  const cambiar = (p, delta) => setCarrito((prev) => {
    const actual = prev[p.id];
    const cantidad = Math.min((actual?.cantidad || 0) + delta, p.es_devolutivo ? 1 : Number(p.stock_actual));
    const { [p.id]: _, ...resto } = prev;
    if (cantidad <= 0) return resto;
    return { ...prev, [p.id]: { talla: tallaSugerida(p, trabajador), motivo: '', unidad: p.es_devolutivo ? String(libresDe(p.id)[0]?.id) : null, ...actual, cantidad } };
  });
  const editar = (id, campo, valor) => setCarrito((prev) => ({ ...prev, [id]: { ...prev[id], [campo]: valor } }));

  const lleva = productos.filter((p) => carrito[p.id]).map((p) => ({ p, ...carrito[p.id], repite: ficha?.recientes?.[p.nombre] }));
  const faltaMotivo = lleva.find((i) => i.repite && !i.motivo.trim());
  const plazo = finDeTurno();

  const continuar = () => {
    if (faltaMotivo) return setError(`Escribe por qué repite ${faltaMotivo.p.nombre}.`);
    setError('');
    return setPaso(2);
  };

  // ---------- Paso 3 ----------
  const confirmar = async () => {
    if (enviando.current) return; // un doble toque no registra dos entregas
    if (firma.current.vacia()) { setError('Falta la firma del trabajador.'); return; }
    const prestamo = lleva.some((i) => i.unidad);
    if (prestamo && !navigator.onLine) {
      setError('Los préstamos necesitan señal, para no asignar el mismo equipo dos veces. Quita el préstamo o espera la conexión.');
      return;
    }

    enviando.current = true;
    setGuardando(true);
    setError('');
    const firmadaEn = new Date().toISOString();
    const imagen = firma.current.imagen();
    const gps = await capturarGps();
    const payload = {
      trabajador: trabajador.id,
      bodega: Number(bodega),
      firma_base64: imagen,
      observacion: '',
      estado: 'COMPLETADA',
      canal: 'BODEGA',
      clave_cliente: clave.current,
      ...(gps || {}),
      detalles: lleva.map((i) => ({
        inventario: i.p.id,
        cantidad: i.cantidad,
        talla: i.talla || '',
        ...(i.unidad ? { unidad_activo: Number(i.unidad) } : {}),
        ...(i.repite ? { observacion: `Repite a los ${i.repite.hace_dias} días: ${i.motivo.trim()}` } : {}),
      })),
    };

    try {
      if (!navigator.onLine) throw new Error('sin señal');
      const res = await api.post('/entregas-epp/', payload);
      setResultado({ entrega: res.data.data });
      setPaso(3);
    } catch (err) {
      if (err.response) {
        setError(err.response.data?.detail || 'No se pudo registrar la entrega. Intenta de nuevo.');
      } else if (prestamo) {
        setError('Se cortó la conexión. Vuelve a confirmar cuando haya señal: no se duplicará.');
      } else {
        await guardarEntregaPendiente({ ...payload, fecha_sin_conexion: firmadaEn });
        // Descuenta también en la copia local, para no entregar lo que ya no hay.
        await Promise.all(lleva.map((i) => db.cache_inventario.update(i.p.id, { stock_actual: String(Number(i.p.stock_actual) - i.cantidad) })));
        setPorEnviar(await contarPendientes());
        setResultado({ local: true });
        setPaso(3);
      }
    } finally {
      enviando.current = false;
      setGuardando(false);
    }
  };

  const reiniciar = () => {
    setPaso(0); setRut(''); setTrabajador(null); setFicha(null); setCarrito({}); setResultado(null); setError(''); setAviso('');
    cargar();
  };

  const bodegaActual = datos.bodegas.find((b) => String(b.id) === String(bodega));

  return (
    <div className="en">
      <header className="en-barra">
        {paso === 1 || paso === 2 ? (
          <button type="button" className="en-volver" onClick={() => { setError(''); setPaso(paso - 1); }}>
            <LuChevronLeft /> {paso === 1 ? 'Cambiar trabajador' : 'Volver a elementos'}
          </button>
        ) : (
          <button type="button" className="en-volver" onClick={() => navigate('/inicio')} aria-label="Volver al inicio">
            <MarcaNexoFaena /> <strong>Entregar</strong>
          </button>
        )}

        <ol className="en-pasos">
          {PASOS.map((texto, i) => (
            <li key={texto} className={i < paso ? 'hecho' : i === paso ? 'actual' : ''} aria-current={i === paso ? 'step' : undefined}>
              <span>{i < paso ? <LuCheck /> : i + 1}</span> <em>{texto}</em>
            </li>
          ))}
        </ol>

        <div className={`en-estado ${enLinea ? '' : 'sin-senal'}`}>
          <i /> {enLinea ? 'En línea' : 'Sin señal · se guarda en este equipo'}
          {porEnviar > 0 && <b>{porEnviar} por enviar</b>}
        </div>
      </header>

      {error && <div className="np-aviso np-rojo" role="alert"><LuTriangleAlert /> {error}</div>}
      {aviso && <div className="np-aviso np-verde">{aviso}</div>}

      {paso === 0 && (
        <main className="en-quien">
          <section className="np-tarjeta">
            <h1>¿Quién retira?</h1>
            <label htmlFor="rut">Escriba el RUT del trabajador</label>
            <input
              id="rut" className="en-rut" value={formatearRut(rut)} inputMode="none" autoComplete="off" autoFocus placeholder="12.345.678-9"
              onChange={(e) => setRut(normalizarRut(e.target.value).slice(0, 9))}
              onKeyDown={(e) => {
                const exacto = coincidencias.find((t) => normalizarRut(t.rut) === normalizarRut(rut));
                if (e.key === 'Enter' && exacto) elegir(exacto);
              }}
            />
            <div className="en-teclado">
              {TECLAS.map((t) => (
                <button key={t} type="button" onClick={() => teclear(t)} aria-label={t === 'borrar' ? 'Borrar' : t}>{t === 'borrar' ? <LuDelete /> : t}</button>
              ))}
            </div>
          </section>

          <section>
            <label className="en-bodega">
              Bodega
              <select value={bodega} onChange={(e) => { setBodega(e.target.value); recordarBodega(e.target.value); }}>
                {datos.bodegas.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
              </select>
            </label>

            <div className="np-fila"><h2>Coincidencias</h2><small>Toque el nombre para continuar</small></div>
            {coincidencias.map((t) => {
              const prestados = prestamosDe(t.id);
              return (
                <button key={t.id} type="button" className="en-persona destacada" onClick={() => elegir(t)} disabled={t.activo === false}>
                  <span className="np-avatar">{inicialesDe(nombreDe(t))}</span>
                  <span className="en-persona-datos"><strong>{nombreDe(t)}</strong><small>{formatearRut(t.rut)} · {t.cargo}</small></span>
                  <span className="en-persona-estado">
                    <span className={`np-pill ${t.activo === false ? 'np-rojo' : 'np-verde'}`}>{t.activo === false ? 'Inactivo' : 'Habilitado'}</span>
                    {prestados > 0 && <small>Tiene {prestados} {prestados === 1 ? 'préstamo' : 'préstamos'}</small>}
                  </span>
                  <LuChevronRight />
                </button>
              );
            })}
            {coincidencias.length === 0 && (
              <p className="np-vacio">{normalizarRut(rut).length < 4 ? 'Aparecen al escribir los primeros 4 números.' : 'Ningún trabajador tiene ese RUT. Revise los números o regístrelo en Personas.'}</p>
            )}

            {atendidos.length > 0 && (
              <>
                <h3>Atendidos hoy</h3>
                <div className="en-atendidos">
                  {atendidos.map((t) => (
                    <button key={t.id} type="button" className="en-persona" onClick={() => elegir(t)}>
                      <span className="np-avatar">{inicialesDe(nombreDe(t))}</span>
                      <span className="en-persona-datos"><strong>{nombreDe(t)}</strong><small>{t.cargo}</small></span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
        </main>
      )}

      {paso === 1 && (
        <main className="en-que">
          <section>
            <div className="en-filtros">
              <div className="np-pestanas">
                {categorias.map((c) => (
                  <button key={c} type="button" className={!consulta && c === categoria ? 'activa' : ''} onClick={() => { setCategoria(c); setBusqueda(''); }}>{c}</button>
                ))}
              </div>
              <label className="np-buscar"><LuSearch /><input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar elemento" aria-label="Buscar elemento" /></label>
            </div>

            <div className="en-productos">
              {visibles.map((p) => {
                const item = carrito[p.id];
                const quedan = p.es_devolutivo ? libresDe(p.id).length : entero(p.stock_actual);
                const bajo = !p.es_devolutivo && Number(p.stock_minimo) > 0 && Number(p.stock_actual) <= Number(p.stock_minimo);
                return (
                  <article key={p.id} className={`en-producto ${item ? 'elegido' : ''}`}>
                    <div className="en-producto-cabeza" onClick={() => !item && cambiar(p, 1)}>
                      <span className={`en-icono ${p.es_devolutivo ? 'prestamo' : ''}`}>{p.es_devolutivo ? <LuWrench /> : (p.categoria || '') === 'EPP' ? <LuShield /> : <LuBox />}</span>
                      <span><strong>{p.nombre}</strong><small>{[p.marca, p.modelo].filter(Boolean).join(' ') || p.codigo}</small></span>
                    </div>
                    <div className="en-producto-pie">
                      <span className={`np-pill ${bajo ? 'np-rojo' : ''}`}>{p.es_devolutivo ? 'Quedan' : 'Stock'} {quedan}</span>
                      {item && <button type="button" className="np-mas" onClick={() => cambiar(p, -1)} aria-label={`Quitar ${p.nombre}`}><LuMinus /></button>}
                      {item && <b>{item.cantidad}</b>}
                      <button type="button" className="np-mas azul" onClick={() => cambiar(p, 1)} disabled={item && item.cantidad >= (p.es_devolutivo ? 1 : Number(p.stock_actual))} aria-label={`Agregar ${p.nombre}`}><LuPlus /></button>
                    </div>
                  </article>
                );
              })}
              {visibles.length === 0 && <p className="np-vacio">No hay elementos con stock que coincidan.</p>}
            </div>
          </section>

          <aside className="en-lleva">
            <div className="en-para"><span className="np-avatar">{inicialesDe(nombreDe(trabajador))}</span><span><strong>{nombreDe(trabajador)}</strong><small>{trabajador.cargo}</small></span></div>
            <h2>Se lleva ({lleva.reduce((t, i) => t + i.cantidad, 0)})</h2>
            <div className="en-lista">
              {lleva.length === 0 && <p className="np-vacio">Toque los elementos que retira.</p>}
              {lleva.map((i) => (
                <div key={i.p.id} className="en-item">
                  <div className="np-fila"><strong>{i.p.nombre}</strong><span><b>×{i.cantidad}</b><button type="button" className="np-quitar" onClick={() => cambiar(i.p, -i.cantidad)} aria-label={`Sacar ${i.p.nombre}`}><LuX /></button></span></div>
                  {i.unidad ? (
                    <>
                      <small className="np-texto-ambar">Préstamo · devolver {cuando(plazo)}</small>
                      <label className="en-mini">Código <select value={i.unidad} onChange={(e) => editar(i.p.id, 'unidad', e.target.value)}>{libresDe(i.p.id).map((u) => <option key={u.id} value={u.id}>{u.codigo}</option>)}</select></label>
                    </>
                  ) : <small>Entrega definitiva</small>}
                  {i.talla !== null && !i.unidad && <label className="en-mini">Talla <input value={i.talla} maxLength={10} onChange={(e) => editar(i.p.id, 'talla', e.target.value)} placeholder="—" /></label>}
                  {i.repite && (
                    <div className="np-aviso np-ambar">
                      <LuTriangleAlert />
                      <label>Retiró esto {i.repite.hace_dias === 0 ? 'hoy' : `hace ${i.repite.hace_dias} día(s)`} y dura {i.repite.dura_dias}. ¿Por qué repite?
                        <input value={i.motivo} maxLength={200} onChange={(e) => editar(i.p.id, 'motivo', e.target.value)} placeholder="Ej: se rompió" />
                      </label>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <button type="button" className="np-boton azul grande" disabled={lleva.length === 0} onClick={continuar}>Continuar a la firma <LuArrowRight /></button>
          </aside>
        </main>
      )}

      {paso === 2 && (
        <main className="en-firma">
          <section className="np-tarjeta">
            <div className="en-para"><span className="np-avatar">{inicialesDe(nombreDe(trabajador))}</span><span><strong>{nombreDe(trabajador)}</strong><small>RUT {formatearRut(trabajador.rut)} · {trabajador.cargo}</small></span></div>
            <h3>Recibe</h3>
            <ul className="en-recibe">
              {lleva.map((i) => (
                <li key={i.p.id}>
                  <span>{i.p.nombre}{i.talla ? ` · T${i.talla}` : ''}{i.unidad ? ` · ${datos.unidades.find((u) => String(u.id) === i.unidad)?.codigo || ''}` : ''}{i.unidad && <small className="np-texto-ambar">Préstamo · devolver {cuando(plazo)}</small>}</span>
                  <b>×{i.cantidad}</b>
                </li>
              ))}
            </ul>
            <p>Declaro recibir estos elementos en buen estado, me comprometo a usarlos correctamente y a devolver las herramientas prestadas en la fecha indicada.</p>
            <dl><div><dt>Fecha</dt><dd>{diaHora(new Date())}</dd></div><div><dt>Entrega</dt><dd>{localStorage.getItem('username')}</dd></div><div><dt>Bodega</dt><dd>{bodegaActual?.nombre}</dd></div></dl>
          </section>
          <section className="en-firmar">
            <div className="np-fila"><h1>Firme con el dedo</h1><small>{trabajador.nombres.split(' ')[0]} firma, no el bodeguero</small></div>
            <Firma ref={firma} alFirmar={() => setError('')} />
            <div className="en-botones">
              <button type="button" className="np-boton grande" onClick={() => firma.current.borrar()}>Borrar firma</button>
              <button type="button" className="np-boton verde grande" onClick={confirmar} disabled={guardando}><LuCheck /> {guardando ? 'Guardando…' : 'Confirmar entrega'}</button>
            </div>
          </section>
        </main>
      )}

      {paso === 3 && (
        <main className="en-listo">
          <span className="en-listo-icono"><LuCheck /></span>
          <h1>{resultado.local ? 'Entrega guardada en este equipo' : 'Entrega registrada'}</h1>
          <p>{resultado.local
            ? 'Se enviará sola al volver la señal, con la hora en que se firmó. El comprobante estará disponible entonces.'
            : `${nombreDe(trabajador)} firmó ${lleva.length} ${lleva.length === 1 ? 'elemento' : 'elementos'}. El stock ya se descontó.`}</p>
          <div className="en-botones">
            {resultado.entrega && <BotonComprobante entrega={resultado.entrega} texto="Descargar comprobante" />}
            <button type="button" className="np-boton azul grande" onClick={reiniciar}><LuPlus /> Nueva entrega</button>
          </div>
        </main>
      )}
    </div>
  );
};

export default Entregas;
