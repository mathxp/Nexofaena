import { entero } from './numeros';
import { dia, diaHora, hora } from './fechas';
import { rutVisible } from './rut';
import { cargarPdf, datosEnColumnas, encabezado, ESTILO_TABLA, pieDePagina, recortarFirma } from './pdf';

/**
 * Hoja del trabajador: la misma tabla del formulario en papel (elementos,
 * fecha y firma), con todo lo que ha recibido. Es la carpeta para auditorías.
 */
export async function descargarHojaTrabajador(trabajador, entregas) {
  const { doc, autoTable } = await cargarPdf();
  const orden = [...entregas].sort((a, b) => new Date(a.fecha_entrega) - new Date(b.fecha_entrega));
  const firmas = await Promise.all(orden.map((e) => (e.firma_base64 ? recortarFirma(e.firma_base64) : null)));
  const nombre = [trabajador.nombres, trabajador.apellido_paterno, trabajador.apellido_materno].filter(Boolean).join(' ');

  const demo = orden.some((e) => e.observacion === 'Datos de demostración');
  let y = encabezado(doc, 'Entrega de elementos de protección personal', `Historial completo del trabajador, con la firma de cada entrega${demo ? ' · Datos de demostración' : ''}`, [
    `${orden.length} entregas`, orden.length ? `${dia(orden[0].fecha_entrega)} a ${dia(orden[orden.length - 1].fecha_entrega)}` : 'Sin entregas',
  ]);
  y = datosEnColumnas(doc, y, [['Nombre trabajador', nombre], ['RUT', rutVisible(trabajador.rut)], ['Cargo', trabajador.cargo]]);

  autoTable(doc, {
    ...ESTILO_TABLA,
    startY: y,
    head: [['ELEMENTOS', 'FECHA', 'FIRMA']],
    body: orden.map((e) => [
      (e.detalles || []).map((d) => {
        const extra = d.unidad_activo_codigo ? ` ${d.unidad_activo_codigo} (préstamo)` : d.talla && d.talla !== 'N/A' ? ` T${d.talla}` : '';
        return `${entero(d.cantidad)} × ${d.producto_nombre}${extra}`;
      }).join('\n'),
      `${dia(e.fecha_entrega)}\n${hora(e.fecha_entrega)}`,
      firmas[orden.indexOf(e)] ? '' : 'Sin firma',
    ]),
    rowPageBreak: 'avoid',
    columnStyles: { 1: { cellWidth: 30 }, 2: { cellWidth: 50, minCellHeight: 15, halign: 'center' } },
    didDrawCell: ({ section, column, row, cell }) => {
      const firma = section === 'body' && column.index === 2 ? firmas[row.index] : null;
      if (!firma) return;
      const escala = Math.min((cell.width - 6) / firma.ancho, (cell.height - 3) / firma.alto, 11 / firma.alto);
      const w = firma.ancho * escala;
      const h = firma.alto * escala;
      doc.addImage(firma.src, 'PNG', cell.x + (cell.width - w) / 2, cell.y + (cell.height - h) / 2, w, h);
    },
  });
  pieDePagina(doc, `${nombre} · RUT ${rutVisible(trabajador.rut)}`);
  doc.save(`Hoja_EPP_${nombre.replace(/\s+/g, '_')}.pdf`);
}

/** Reporte del turno: lo entregado hoy en un turno ("dia" o "noche"). */
export async function descargarReporteTurno(entregas, turno) {
  const { doc, autoTable } = await cargarPdf();
  const orden = [...entregas].sort((a, b) => new Date(a.fecha_entrega) - new Date(b.fecha_entrega));
  const y = encabezado(doc, `Reporte del turno de ${turno === 'noche' ? 'noche' : 'día'}`, 'Entregas y préstamos registrados en el pañol', [
    dia(new Date()), `${orden.length} entregas · ${orden.filter((e) => e.firma_base64).length} con firma`,
  ]);
  autoTable(doc, {
    ...ESTILO_TABLA,
    startY: y,
    head: [['HORA', 'TRABAJADOR', 'RUT', 'QUÉ RETIRÓ', 'FIRMA']],
    body: orden.length ? orden.map((e) => [
      hora(e.fecha_entrega), e.trabajador_nombre, rutVisible(e.trabajador_rut),
      (e.detalles || []).map((d) => `${entero(d.cantidad)} × ${d.producto_nombre}${d.unidad_activo_codigo ? ` ${d.unidad_activo_codigo}` : ''}`).join(', '),
      e.firma_base64 ? 'Sí' : 'No',
    ]) : [[{ content: 'Sin entregas en este turno.', colSpan: 5 }]],
    columnStyles: { 0: { cellWidth: 16 }, 1: { cellWidth: 42 }, 2: { cellWidth: 28 }, 4: { cellWidth: 16, halign: 'center' } },
  });
  pieDePagina(doc, `Turno ${turno === 'noche' ? 'noche' : 'día'} ${diaHora(new Date())}`);
  doc.save(`Reporte_turno_${turno}_${dia(new Date())}.pdf`);
}
