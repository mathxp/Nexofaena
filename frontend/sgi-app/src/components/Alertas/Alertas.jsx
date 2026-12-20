import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { saveAs } from 'file-saver';
import { LuBellRing, LuCheck, LuCheckCheck, LuClock, LuCopy, LuFileSpreadsheet, LuPackage, LuSearch, LuSend, LuTriangleAlert, LuWrench } from 'react-icons/lu';

import api from '../../api';
import { cuando, diaHora, diaISO, hora } from '../../utils/fechas';
import { contiene, plural, primerError } from '../../utils/texto';
import Paginas from '../Paginas';

const POR_PAGINA = 12;
// El color solo marca la urgencia, en el ícono. El resto es texto tranquilo.
const TIPOS = {
  STOCK_CRITICO: ['np-rojo', LuPackage], STOCK_BAJO: ['np-ambar', LuPackage], VENCIMIENTO: ['np-rojo', LuClock], CIERRE_TURNO: ['np-ambar', LuClock],
  ANOMALIA_CONSUMO: ['np-ambar', LuTriangleAlert], MANTENIMIENTO: ['np-ambar', LuWrench], SISTEMA: ['np-azul', LuBellRing],
};

const Telegram = () => {
  const [estado, setEstado] = useState(null);
  const [codigo, setCodigo] = useState(null);
  const [error, setError] = useState('');
  const [copiado, setCopiado] = useState(false);
  useEffect(() => { api.get('/telegram/estado/').then((r) => setEstado(r.data)).catch(() => {}); }, []);
  if (!estado) return null;
  if (estado.vinculado) return <small className="np-telegram"><LuSend /> También te llegan por Telegram{estado.telegram_username ? ` (@${estado.telegram_username})` : ''}.</small>;

  const comando = codigo && `/vincular ${codigo.codigo}`;
  return (
    <section className="np-tarjeta np-fila np-envuelve">
      <span><strong>Recibe las alertas en tu Telegram</strong><small>{codigo ? `Envía este mensaje al bot antes de las ${hora(codigo.expira_en)}:` : 'Te avisa al instante y puedes marcarlas como atendidas desde ahí.'}</small></span>
      {codigo ? (
        <div className="np-acciones">
          <button type="button" className="np-boton" onClick={() => { navigator.clipboard?.writeText(comando); setCopiado(true); }}><LuCopy /> {copiado ? 'Copiado' : comando}</button>
          {codigo.deep_link && <a className="np-boton azul" href={codigo.deep_link} target="_blank" rel="noreferrer">Abrir el bot</a>}
        </div>
      ) : <button type="button" className="np-boton" onClick={() => api.post('/telegram/generar-codigo/').then((r) => setCodigo(r.data)).catch((err) => setError(primerError(err, 'No se pudo generar el código.')))}><LuSend /> Vincular</button>}
      {error && <small className="np-texto-rojo">{error}</small>}
    </section>
  );
};

const Alertas = () => {
  const [alertas, setAlertas] = useState(null);
  const [error, setError] = useState('');
  const [vista, setVista] = useState('pendientes');
  const [tipo, setTipo] = useState('');
  const [texto, setTexto] = useState('');
  const [pagina, setPagina] = useState(1);
  const [ocupado, setOcupado] = useState(false);

  const cargar = () => api.get('/alertas/').then((r) => setAlertas(r.data)).catch(() => setError('No se pudieron cargar las alertas.'));
  useEffect(() => { cargar(); }, []);
  useEffect(() => { setPagina(1); }, [vista, tipo, texto]);

  const lista = alertas || [];
  const pendientes = lista.filter((a) => !a.leida);
  const base = vista === 'pendientes' ? pendientes : lista.filter((a) => a.leida);
  const tipos = [...base.reduce((m, a) => m.set(a.tipo_alerta, [a.tipo_nombre, (m.get(a.tipo_alerta)?.[1] || 0) + 1]), new Map())];
  const elegido = tipos.some(([t]) => t === tipo) ? tipo : '';
  const filtradas = base.filter((a) => (!elegido || a.tipo_alerta === elegido) && (!texto.trim() || contiene(texto, a.mensaje, a.inventario_nombre, a.bodega_nombre, a.tipo_nombre)));
  const paginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const actual = Math.min(pagina, paginas);

  const marcar = async (cuales, leida = true) => {
    setOcupado(true);
    setError('');
    try {
      await Promise.all(cuales.map((a) => api.patch(`/alertas/${a.id}/`, { leida })));
    } catch (err) {
      setError(primerError(err, 'No se pudo actualizar la alerta.'));
    }
    await cargar();
    setOcupado(false);
  };

  const excel = async () => {
    const { default: ExcelJS } = await import('exceljs');
    const libro = new ExcelJS.Workbook();
    const h = libro.addWorksheet('Alertas', { views: [{ state: 'frozen', ySplit: 1 }] });
    h.columns = [['Fecha', 20], ['Tipo', 24], ['Producto', 30], ['Bodega', 22], ['Mensaje', 90], ['Estado', 14]].map(([header, width]) => ({ header, width }));
    h.getRow(1).font = { bold: true };
    lista.forEach((a) => h.addRow([diaHora(a.fecha_alerta), a.tipo_nombre, a.inventario_nombre || '', a.bodega_nombre || '', a.mensaje, a.leida ? 'Atendida' : 'Por atender']));
    saveAs(new Blob([await libro.xlsx.writeBuffer()]), `Alertas_${diaISO()}.xlsx`);
  };

  return (
    <div className="np np-media">
      <header className="np-cabecera">
        <div><small>Lo que el sistema detectó y alguien debe revisar</small><h1>Alertas</h1></div>
        <button type="button" className="np-boton" onClick={() => excel().catch(() => setError('No se pudo generar el Excel.'))} disabled={!lista.length}><LuFileSpreadsheet /> Excel</button>
      </header>
      {error && <div className="np-aviso np-rojo" role="alert">{error}</div>}
      <Telegram />

      <div className="np-fila np-envuelve">
        <div className="np-segmentos">
          <button type="button" className={vista === 'pendientes' ? 'activa' : ''} onClick={() => setVista('pendientes')}>Por atender ({pendientes.length})</button>
          <button type="button" className={vista === 'atendidas' ? 'activa' : ''} onClick={() => setVista('atendidas')}>Atendidas</button>
        </div>
        <label className="np-buscar"><LuSearch /><input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar en las alertas" aria-label="Buscar" /></label>
      </div>
      {tipos.length > 1 && <div className="np-chips"><button type="button" className={!elegido ? 'activa' : ''} onClick={() => setTipo('')}>Todas</button>{tipos.map(([t, [nombre, n]]) => <button key={t} type="button" className={elegido === t ? 'activa' : ''} onClick={() => setTipo(t)}>{nombre} <b>{n}</b></button>)}</div>}

      <section className="np-tarjeta np-sin-relleno">
        {vista === 'pendientes' && filtradas.length > 1 && <div className="np-barra-tabla"><small>{plural(filtradas.length, 'alerta', 'alertas')}</small><button type="button" className="np-enlace" disabled={ocupado} onClick={() => window.confirm(`¿Marcar ${filtradas.length} alertas como atendidas?`) && marcar(filtradas)}><LuCheckCheck /> Marcar todas como atendidas</button></div>}
        <ul className="np-alertas">
          {filtradas.slice((actual - 1) * POR_PAGINA, actual * POR_PAGINA).map((a) => {
            const [clase, Icono] = TIPOS[a.tipo_alerta] || TIPOS.SISTEMA;
            return (
              <li key={a.id}>
                <span className={`np-alerta-icono ${clase}`}><Icono /></span>
                <div><strong>{a.inventario_nombre || a.tipo_nombre}</strong><p>{a.mensaje}</p><small>{[a.inventario_nombre && a.tipo_nombre, a.bodega_nombre, cuando(a.fecha_alerta)].filter(Boolean).join(' · ')}</small></div>
                {a.leida ? <button type="button" className="np-enlace" disabled={ocupado} onClick={() => marcar([a], false)}>Reabrir</button> : <button type="button" className="np-boton" disabled={ocupado} onClick={() => marcar([a])}><LuCheck /> Atendida</button>}
              </li>
            );
          })}
        </ul>
        {alertas && filtradas.length === 0 && <p className="np-vacio">{vista === 'pendientes' && !texto ? 'No hay nada pendiente.' : 'No hay alertas que coincidan.'}</p>}
        {!alertas && !error && <p className="np-vacio">Cargando…</p>}
        <Paginas pagina={actual} total={paginas} cambiar={setPagina} />
      </section>
      <small>¿Buscas qué productos están bajo el mínimo? <Link to="/inventario?ver=reponer">Míralos en Stock</Link>.</small>
    </div>
  );
};

export default Alertas;
