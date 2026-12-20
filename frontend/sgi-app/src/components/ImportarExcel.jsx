import { useState } from 'react';
import { saveAs } from 'file-saver';
import { LuDownload, LuFileSpreadsheet } from 'react-icons/lu';

import api from '../api';
import { bodegaInicial } from '../utils/elegirBodega';
import { plural } from '../utils/texto';
import Modal from './Modal';

const PLANTILLAS = {
  trabajadores: {
    titulo: 'Cargar trabajadores desde Excel',
    columnas: ['RUT', 'Nombres', 'Apellido paterno', 'Apellido materno', 'Cargo', 'Turno', 'Teléfono', 'Correo', 'Fecha ingreso', 'Talla guantes', 'Talla calzado', 'Talla ropa'],
    ejemplo: ['12.345.678-5', 'María José', 'Soto', 'Díaz', 'Rigger', 'Día', '+56912345678', 'maria@empresa.cl', '05-03-2024', '8', '38', 'M'],
    obligatorias: 'RUT, Nombres, Apellido paterno y Cargo',
    reconoce: ['rut', 'run'],
  },
  productos: {
    titulo: 'Cargar productos desde Excel',
    columnas: ['Código', 'Nombre', 'Categoría', 'Marca', 'Modelo', 'Unidad', 'Stock', 'Stock mínimo', 'Stock máximo', 'Precio', 'Ubicación', 'Vida útil (días)'],
    ejemplo: ['G-001', 'Guantes de cabritilla', 'EPP', 'Steelpro', 'Classic', 'PAR', 120, 20, 200, 3990, 'Estante A-1', 15],
    obligatorias: 'Nombre (si no hay código, se asigna uno)',
    reconoce: ['nombre', 'producto', 'articulo', 'elemento'],
  },
};
const CLASES = { nuevo: ['np-verde', 'Nuevo'], actualiza: ['np-azul', 'Actualiza'], error: ['np-rojo', 'Error'] };
const clave = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Una celda puede traer fecha, fórmula, hipervínculo o texto con formato.
const valorDe = (celda) => {
  let v = celda.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) v = v.result ?? v.text ?? v.richText?.map((t) => t.text).join('') ?? '';
  if (v && typeof v === 'object' && v.richText) v = v.richText.map((t) => t.text).join('');
  if (v instanceof Date) return v.toISOString().slice(0, 10); // exceljs entrega las fechas en UTC
  return v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim();
};

const leerPlanilla = async (archivo, reconoce) => {
  const { default: ExcelJS } = await import('exceljs');
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(await archivo.arrayBuffer());
  for (const hoja of libro.worksheets) {
    let encabezados = null;
    const filas = [];
    hoja.eachRow((fila, n) => {
      const celdas = [];
      fila.eachCell({ includeEmpty: false }, (c, col) => { celdas[col] = valorDe(c); });
      if (!encabezados) {
        // Sobre los encabezados puede haber un título: se busca la fila que los tiene.
        if (n <= 15 && celdas.some((c) => c && reconoce.some((r) => clave(c).split(' ').includes(r))) && celdas.filter(Boolean).length > 1) encabezados = celdas;
        return;
      }
      const datos = { __fila: n };
      encabezados.forEach((h, i) => { if (h) datos[h] = celdas[i] ?? ''; });
      if (Object.entries(datos).some(([k, v]) => k !== '__fila' && v !== '')) filas.push(datos);
    });
    if (encabezados) return filas;
  }
  return null;
};

const ImportarExcel = ({ tipo, bodegas = [], alCerrar, alTerminar }) => {
  const plantilla = PLANTILLAS[tipo];
  const [bodega, setBodega] = useState(() => bodegaInicial(bodegas));
  const [archivo, setArchivo] = useState(null);
  const [filas, setFilas] = useState(null);
  const [revision, setRevision] = useState(null);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const bajarPlantilla = async () => {
    const { default: ExcelJS } = await import('exceljs');
    const libro = new ExcelJS.Workbook();
    const hoja = libro.addWorksheet(tipo === 'productos' ? 'Productos' : 'Trabajadores');
    const ejemplo = libro.addWorksheet('Ejemplo');
    [hoja, ejemplo].forEach((h) => {
      h.addRow(plantilla.columnas);
      h.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      h.getRow(1).eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2138' } }; });
      h.columns.forEach((c) => { c.width = 20; });
    });
    ejemplo.addRow(plantilla.ejemplo);
    saveAs(new Blob([await libro.xlsx.writeBuffer()]), `Plantilla_${tipo}.xlsx`);
  };

  const enviar = async (datos, confirmar, enBodega = bodega) => {
    setOcupado(true);
    setError('');
    try {
      const { data } = await api.post(`/importar/${tipo}/`, { filas: datos, bodega: enBodega || null, confirmar });
      setRevision(data);
      if (data.guardado) alTerminar();
    } catch (err) {
      setRevision(null);
      setError(err.response?.data?.detail || 'No se pudo revisar la planilla. Revisa la conexión e intenta de nuevo.');
    } finally {
      setOcupado(false);
    }
  };

  const elegir = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setArchivo(f.name);
    setRevision(null);
    setFilas(null);
    setError('');
    if (!/\.xlsx$/i.test(f.name)) { setError('Tiene que ser un Excel .xlsx. Si es .xls o .csv, ábrelo en Excel y usa "Guardar como" → Libro de Excel.'); return; }
    setOcupado(true);
    try {
      const leidas = await leerPlanilla(f, plantilla.reconoce);
      if (!leidas) { setError(`No encontré los encabezados. La planilla debe tener una fila con: ${plantilla.obligatorias}.`); return; }
      if (leidas.length === 0) { setError('La planilla tiene encabezados, pero ninguna fila con datos.'); return; }
      setFilas(leidas);
      await enviar(leidas, false);
    } catch (err) {
      console.error(err);
      setError('No se pudo leer el archivo. ¿Está protegido con clave o dañado?');
    } finally {
      setOcupado(false);
    }
  };

  const buenas = revision ? revision.nuevos + revision.actualizados : 0;
  const conDetalle = revision ? [...revision.filas].sort((a, b) => (b.accion === 'error') - (a.accion === 'error') || !!b.detalle - !!a.detalle) : [];

  return (
    <Modal titulo={plantilla.titulo} alCerrar={alCerrar} ancho={820}>
      {revision?.guardado ? (
        <>
          <div className="np-aviso np-verde">Listo: {plural(revision.nuevos, 'nuevo', 'nuevos')} y {plural(revision.actualizados, 'actualizado', 'actualizados')}.{revision.errores > 0 && ` ${plural(revision.errores, 'fila quedó', 'filas quedaron')} fuera por errores.`}</div>
          {revision.errores > 0 && <ul className="np-lista">{revision.filas.filter((f) => f.accion === 'error').slice(0, 50).map((f) => <li key={f.fila}><span>Fila {f.fila} · {f.nombre || f.clave}<small>{f.detalle}</small></span></li>)}</ul>}
          <button type="button" className="np-boton azul" onClick={alCerrar}>Cerrar</button>
        </>
      ) : (
        <>
          <p className="np-ayuda">Sirve tu propia planilla si tiene encabezados. Obligatorio: {plantilla.obligatorias}. Antes de guardar te muestro qué va a pasar con cada fila.</p>
          {tipo === 'productos' && <label className="np-campo">¿A qué bodega entran?<select value={bodega} onChange={(e) => { setBodega(e.target.value); if (filas) enviar(filas, false, e.target.value); }}>{bodegas.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}</select></label>}
          <div className="np-acciones">
            <label className={`np-boton ${revision ? '' : 'azul'}`}><LuFileSpreadsheet /> {archivo ? 'Elegir otro archivo' : 'Elegir archivo Excel'}<input type="file" accept=".xlsx" onChange={elegir} className="np-oculto" /></label>
            <button type="button" className="np-boton" onClick={bajarPlantilla}><LuDownload /> Bajar plantilla</button>
          </div>
          {error && <div className="np-aviso np-rojo" role="alert">{error}</div>}
          {ocupado && <p className="np-vacio">Revisando {archivo}…</p>}
          {revision && !ocupado && (
            <>
              <div className="np-acciones">
                <span className="np-pill np-verde">{plural(revision.nuevos, 'nuevo', 'nuevos')}</span>
                <span className="np-pill np-azul">{plural(revision.actualizados, 'se actualiza', 'se actualizan')}</span>
                {revision.errores > 0 && <span className="np-pill np-rojo">{plural(revision.errores, 'con error', 'con errores')}</span>}
              </div>
              <div className="np-desliza">
                <table className="np-tabla">
                  <thead><tr><th>Fila</th><th>Nombre</th><th>Resultado</th></tr></thead>
                  <tbody>{conDetalle.slice(0, 200).map((f) => (
                    <tr key={f.fila}><td data-label="Fila">{f.fila}</td><td data-label="Nombre"><strong>{f.nombre || '—'}</strong><small>{f.clave}</small></td><td data-label="Resultado"><span className={`np-pill ${CLASES[f.accion][0]}`}>{CLASES[f.accion][1]}</span>{f.detalle && <small>{f.detalle}</small>}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              {conDetalle.length > 200 && <small>Se muestran las primeras 200 filas de {conDetalle.length}.</small>}
              <button type="button" className="np-boton verde grande" disabled={!buenas} onClick={() => enviar(filas, true)}>{buenas ? `Guardar ${plural(buenas, 'fila', 'filas')}${revision.errores ? ' y omitir las que tienen error' : ''}` : 'No hay filas para guardar'}</button>
            </>
          )}
        </>
      )}
    </Modal>
  );
};

export default ImportarExcel;
