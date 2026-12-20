import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { saveAs } from 'file-saver';
import { LuChevronDown, LuChevronUp, LuFileSpreadsheet, LuFileText, LuMoon, LuSearch, LuSun } from 'react-icons/lu';

import api from '../../api';
import { db } from '../../db';
import { cuando, dia, diaISO, hora } from '../../utils/fechas';
import { cargarPdf, encabezado, ESTILO_TABLA, pieDePagina } from '../../utils/pdf';
import { rutVisible } from '../../utils/rut';
import { contiene, plural } from '../../utils/texto';
import BotonComprobante from '../BotonComprobante';
import Paginas from '../Paginas';

const POR_PAGINA = 15;
const CACHE = 'entregas_y_consumo';
const hace = (dias) => { const f = new Date(); f.setDate(f.getDate() - dias); return diaISO(f); };
const inicioMes = () => `${diaISO().slice(0, 8)}01`;
const PERIODOS = [['Hoy', () => hace(0)], ['7 días', () => hace(6)], ['Este mes', inicioMes], ['30 días', () => hace(29)]];

const esPrestamo = (d) => !!d.unidad_activo_codigo;
const itemsDe = (e) => (e.detalles || []).map((d) => `${d.producto_nombre}${Number(d.cantidad) > 1 ? ` ×${Number(d.cantidad)}` : ''}${esPrestamo(d) ? ` ${d.unidad_activo_codigo}` : ''}`).join(', ');
// Los préstamos vuelven: no cuentan como consumo.
const unidadesDe = (e) => (e.detalles || []).reduce((t, d) => t + (esPrestamo(d) ? 0 : Number(d.cantidad)), 0);

const Reportes = () => {
  const [desde, setDesde] = useState(hace(29));
  const [hasta, setHasta] = useState(diaISO());
  const [texto, setTexto] = useState('');
  const [turno, setTurno] = useState('');
  const [bodega, setBodega] = useState('');
  const [vista, setVista] = useState('trabajador');
  const [entregas, setEntregas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [local, setLocal] = useState(null);
  const [abierto, setAbierto] = useState(null);
  const [pagina, setPagina] = useState(1);

  useEffect(() => {
    if (!desde || !hasta) return undefined;
    let vigente = true;
    setCargando(true);
    setError('');
    api.get('/entregas-epp/', { params: { desde, hasta, sin_firma: 1 } })
      .then((r) => {
        if (!vigente) return;
        setEntregas(r.data);
        setLocal(null);
        db.cache_reportes.put({ clave: CACHE, data: { desde, hasta, entregas: r.data }, sincronizado_en: new Date().toISOString() }).catch(() => {});
      })
      .catch(async () => {
        const copia = await db.cache_reportes.get(CACHE).catch(() => null);
        if (!vigente) return;
        if (copia) { setEntregas(copia.data.entregas); setLocal(copia); } else setError('No se pudo cargar el reporte. Revisa la conexión.');
      })
      .finally(() => vigente && setCargando(false));
    return () => { vigente = false; };
  }, [desde, hasta]);

  useEffect(() => { setPagina(1); setAbierto(null); }, [desde, hasta, texto, turno, bodega, vista]);

  const bodegas = [...new Map(entregas.map((e) => [e.bodega, e.bodega_nombre])).entries()];
  const filtradas = useMemo(() => entregas.filter((e) => e.estado !== 'ANULADA'
    && (!turno || e.turno === turno) && (!bodega || String(e.bodega) === bodega)
    && (!texto.trim() || contiene(texto, e.trabajador_nombre, e.trabajador_rut, rutVisible(e.trabajador_rut), e.trabajador_cargo, e.usuario_nombre, itemsDe(e)))), [entregas, texto, turno, bodega]);

  const trabajadores = useMemo(() => {
    const mapa = new Map();
    filtradas.forEach((e) => {
      const t = mapa.get(e.trabajador) || { id: e.trabajador, nombre: e.trabajador_nombre, rut: e.trabajador_rut, cargo: e.trabajador_cargo || 'Sin cargo', entregas: [], unidades: 0, dia: 0, noche: 0, productos: new Map() };
      t.entregas.push(e);
      t.unidades += unidadesDe(e);
      t[e.turno === 'noche' ? 'noche' : 'dia'] += 1;
      e.detalles.filter((d) => !esPrestamo(d)).forEach((d) => t.productos.set(d.producto_nombre, (t.productos.get(d.producto_nombre) || 0) + Number(d.cantidad)));
      mapa.set(e.trabajador, t);
    });
    const lista = [...mapa.values()];
    const porCargo = {};
    lista.forEach((t) => { (porCargo[t.cargo] ||= []).push(t.unidades); });
    return lista.map((t) => {
      const grupo = porCargo[t.cargo];
      const promedio = grupo.reduce((a, b) => a + b, 0) / grupo.length;
      // Con menos de 3 personas en el cargo no hay con quién comparar.
      return { ...t, productos: [...t.productos].sort((a, b) => b[1] - a[1]), promedio: Math.round(promedio), sobre: grupo.length >= 3 && t.unidades > promedio * 1.5 };
    }).sort((a, b) => b.unidades - a.unidades);
  }, [filtradas]);

  const total = { unidades: filtradas.reduce((t, e) => t + unidadesDe(e), 0), dia: filtradas.filter((e) => e.turno !== 'noche').length, sinFirma: filtradas.filter((e) => !e.firmada).length };
  const noche = filtradas.length - total.dia;
  const filas = vista === 'trabajador' ? trabajadores : filtradas;
  const paginas = Math.max(1, Math.ceil(filas.length / POR_PAGINA));
  const visibles = filas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  const excel = async () => {
    const { default: ExcelJS } = await import('exceljs');
    const libro = new ExcelJS.Workbook();
    const hoja = (nombre, columnas, datos) => {
      const h = libro.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
      h.columns = columnas.map(([header, width]) => ({ header, width }));
      h.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      h.getRow(1).eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2138' } }; });
      datos.forEach((d) => h.addRow(d));
      h.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnas.length } };
    };
    hoja('Por trabajador', [['Trabajador', 28], ['RUT', 15], ['Cargo', 20], ['Entregas', 10], ['Unidades', 10], ['Promedio de su cargo', 20], ['Turno día', 10], ['Turno noche', 12], ['Qué retiró', 80]],
      trabajadores.map((t) => [t.nombre, rutVisible(t.rut), t.cargo, t.entregas.length, t.unidades, t.promedio, t.dia, t.noche, t.productos.map(([n, c]) => `${n} (${c})`).join(', ')]));
    hoja('Entregas', [['N°', 8], ['Fecha', 12], ['Hora', 8], ['Turno', 8], ['Trabajador', 28], ['RUT', 15], ['Cargo', 20], ['Bodega', 20], ['Entregó', 16], ['Qué retiró', 70], ['Unidades', 10], ['Firma', 8]],
      filtradas.map((e) => [e.id, dia(e.fecha_entrega), hora(e.fecha_entrega), e.turno === 'noche' ? 'Noche' : 'Día', e.trabajador_nombre, rutVisible(e.trabajador_rut), e.trabajador_cargo, e.bodega_nombre, e.usuario_nombre, itemsDe(e), unidadesDe(e), e.firmada ? 'Sí' : 'No']));
    saveAs(new Blob([await libro.xlsx.writeBuffer()]), `Entregas_${desde}_a_${hasta}.xlsx`);
  };

  const pdf = async () => {
    const { doc, autoTable } = await cargarPdf();
    const y = encabezado(doc, 'Entregas y consumo del pañol', vista === 'trabajador' ? 'Resumen por trabajador' : 'Detalle por entrega', [`${desde.split('-').reverse().join('-')} a ${hasta.split('-').reverse().join('-')}`, `${filtradas.length} entregas · ${total.unidades} unidades`]);
    autoTable(doc, vista === 'trabajador' ? {
      ...ESTILO_TABLA, startY: y, head: [['TRABAJADOR', 'CARGO', 'ENTREGAS', 'UNIDADES', 'LO QUE MÁS RETIRA']],
      body: trabajadores.map((t) => [`${t.nombre}\n${rutVisible(t.rut)}`, t.cargo, t.entregas.length, t.unidades, t.productos.slice(0, 4).map(([n, c]) => `${n} (${c})`).join(', ')]),
      columnStyles: { 0: { cellWidth: 44 }, 1: { cellWidth: 28 }, 2: { halign: 'center', cellWidth: 21 }, 3: { halign: 'center', cellWidth: 21 } },
    } : {
      ...ESTILO_TABLA, startY: y, head: [['FECHA', 'TRABAJADOR', 'QUÉ RETIRÓ', 'ENTREGÓ', 'FIRMA']],
      body: filtradas.map((e) => [`${dia(e.fecha_entrega)}\n${hora(e.fecha_entrega)}`, `${e.trabajador_nombre}\n${rutVisible(e.trabajador_rut)}`, itemsDe(e), e.usuario_nombre, e.firmada ? 'Sí' : 'No']),
      columnStyles: { 0: { cellWidth: 24 }, 1: { cellWidth: 42 }, 3: { cellWidth: 26 }, 4: { cellWidth: 15, halign: 'center' } },
    });
    pieDePagina(doc, 'Entregas y consumo');
    doc.save(`Entregas_${desde}_a_${hasta}.pdf`);
  };

  const exportar = (fn) => () => fn().catch((err) => { console.error(err); setError('No se pudo generar el archivo.'); });

  return (
    <div className="np">
      <header className="np-cabecera">
        <div><small>Quién retiró qué, cuándo y cuánto</small><h1>Entregas y consumo</h1></div>
        <div className="np-acciones">
          <button type="button" className="np-boton" onClick={exportar(excel)} disabled={!filtradas.length}><LuFileSpreadsheet /> Excel</button>
          <button type="button" className="np-boton" onClick={exportar(pdf)} disabled={!filtradas.length}><LuFileText /> PDF</button>
        </div>
      </header>
      {error && <div className="np-aviso np-rojo" role="alert">{error}</div>}
      {local && <div className="np-aviso np-ambar">Sin conexión: se muestra lo guardado {cuando(local.sincronizado_en)}, del {local.data.desde.split('-').reverse().join('-')} al {local.data.hasta.split('-').reverse().join('-')}.</div>}

      <section className="np-tarjeta np-filtros">
        <label className="np-buscar np-crece"><LuSearch /><input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Trabajador, RUT, cargo o producto" aria-label="Buscar" /></label>
        <div className="np-segmentos">{PERIODOS.map(([nombre, fn]) => <button key={nombre} type="button" className={desde === fn() && hasta === diaISO() ? 'activa' : ''} onClick={() => { setDesde(fn()); setHasta(diaISO()); }}>{nombre}</button>)}</div>
        <div className="np-rango"><input type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} aria-label="Desde" /><span>a</span><input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} aria-label="Hasta" /></div>
        <select value={turno} onChange={(e) => setTurno(e.target.value)} aria-label="Turno"><option value="">Ambos turnos</option><option value="dia">Turno de día</option><option value="noche">Turno de noche</option></select>
        {bodegas.length > 1 && <select value={bodega} onChange={(e) => setBodega(e.target.value)} aria-label="Bodega"><option value="">Todas las bodegas</option>{bodegas.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>}
      </section>

      <section className="np-tarjeta np-resumen">
        <div><dt>Entregas</dt><dd>{filtradas.length.toLocaleString('es-CL')}</dd></div>
        <div><dt>Unidades</dt><dd>{total.unidades.toLocaleString('es-CL')}</dd></div>
        <div><dt>Trabajadores</dt><dd>{trabajadores.length}</dd></div>
        <div><dt>Sin firma</dt><dd className={total.sinFirma ? 'np-texto-ambar' : ''}>{total.sinFirma}</dd></div>
        <div className="np-turnos"><dt>Por turno</dt>
          <i aria-hidden="true"><em style={{ width: `${filtradas.length ? (total.dia / filtradas.length) * 100 : 50}%` }} /></i>
          <small><LuSun /> Día {total.dia} <LuMoon /> Noche {noche}</small>
        </div>
      </section>

      <section className="np-tarjeta np-sin-relleno">
        <div className="np-barra-tabla">
          <div className="np-segmentos">{[['trabajador', 'Por trabajador'], ['entrega', 'Por entrega']].map(([id, n]) => <button key={id} type="button" className={vista === id ? 'activa' : ''} onClick={() => setVista(id)}>{n}</button>)}</div>
          <small>{vista === 'trabajador' ? 'Toca una fila para ver sus entregas y comprobantes' : plural(filtradas.length, 'entrega', 'entregas')}</small>
        </div>
        {cargando ? <p className="np-vacio">Cargando…</p> : filas.length === 0 ? <p className="np-vacio">No hay entregas con estos filtros.</p> : vista === 'trabajador' ? (
          <table className="np-tabla">
            <thead><tr><th>Trabajador</th><th>Entregas</th><th>Unidades</th><th>Lo que más retira</th><th aria-label="Abrir" /></tr></thead>
            <tbody>{visibles.map((t) => (
              <Fragment key={t.id}>
                <tr className={`tocable ${abierto === t.id ? 'abierta' : ''}`} tabIndex={0} aria-expanded={abierto === t.id} onClick={() => setAbierto(abierto === t.id ? null : t.id)} onKeyDown={(e) => e.key === 'Enter' && setAbierto(abierto === t.id ? null : t.id)}>
                  <td data-label="Trabajador"><strong>{t.nombre}</strong><small>{t.cargo} · {rutVisible(t.rut)}</small></td>
                  <td data-label="Entregas">{t.entregas.length}</td>
                  <td data-label="Unidades"><strong>{t.unidades}</strong>{t.sobre && <small className="np-texto-ambar">Su cargo promedia {t.promedio}</small>}</td>
                  <td data-label="Lo que más retira">{t.productos.slice(0, 3).map(([n, c]) => `${n} (${c})`).join(', ') || 'Solo préstamos'}</td>
                  <td>{abierto === t.id ? <LuChevronUp /> : <LuChevronDown />}</td>
                </tr>
                {abierto === t.id && (
                  <tr className="np-detalle"><td colSpan={5}>
                    <div>
                      <div><h3>Todo lo que retiró</h3><ul className="np-lista">{t.productos.map(([n, c]) => <li key={n}><span>{n}</span><b>{c}</b></li>)}</ul><Link to={`/personas/${t.id}`}>Abrir su ficha</Link></div>
                      <div><h3>Sus entregas</h3><ul className="np-lista">{t.entregas.slice(0, 12).map((e) => <li key={e.id}><span>{itemsDe(e)}<small>{cuando(e.fecha_entrega)} · {e.bodega_nombre}{e.firmada ? '' : ' · sin firma'}</small></span><BotonComprobante id={e.id} /></li>)}</ul>{t.entregas.length > 12 && <small>Y {t.entregas.length - 12} más en su ficha.</small>}</div>
                    </div>
                  </td></tr>
                )}
              </Fragment>
            ))}</tbody>
          </table>
        ) : (
          <table className="np-tabla">
            <thead><tr><th>Fecha</th><th>Trabajador</th><th>Qué retiró</th><th>Entregó</th><th>Firma</th><th>Comprobante</th></tr></thead>
            <tbody>{visibles.map((e) => (
              <tr key={e.id}>
                <td data-label="Fecha">{dia(e.fecha_entrega)}<small>{hora(e.fecha_entrega)} · {e.turno === 'noche' ? 'noche' : 'día'}</small></td>
                <td data-label="Trabajador"><strong>{e.trabajador_nombre}</strong><small>{e.trabajador_cargo}</small></td>
                <td data-label="Qué retiró">{itemsDe(e)}</td>
                <td data-label="Entregó">{e.usuario_nombre}<small>{e.bodega_nombre}</small></td>
                <td data-label="Firma"><span className={`np-pill ${e.firmada ? 'np-verde' : 'np-ambar'}`}>{e.firmada ? 'Sí' : 'No'}</span></td>
                <td data-label="Comprobante"><BotonComprobante id={e.id} /></td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <Paginas pagina={pagina} total={paginas} cambiar={setPagina} />
      </section>
    </div>
  );
};

export default Reportes;
