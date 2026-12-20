import { entero } from './numeros';
import { cuando, diaHora, hora } from './fechas';
import { rutVisible } from './rut';
import { cargarPdf, datosEnColumnas, encabezado, ESTILO_TABLA, GRIS, pieDePagina, recortarFirma, TINTA } from './pdf';

export const folioDe = (entrega) => `E-${new Date(entrega.fecha_entrega).getFullYear()}-${String(entrega.id).padStart(6, '0')}`;

const tipoDe = (d) => {
  if (!d.es_devolutivo) return d.fecha_vencimiento_vida_util ? `Entrega · cambiar antes del ${d.fecha_vencimiento_vida_util.split('-').reverse().join('-')}` : 'Entrega';
  return d.devolver_antes_de ? `Préstamo · devolver ${diaHora(d.devolver_antes_de)}` : 'Préstamo';
};

/**
 * Registro de una entrega con la firma del trabajador, un QR para comprobar
 * que es auténtico y la huella (SHA-256) de lo firmado.
 */
export async function descargarComprobante(entrega) {
  const [{ doc, autoTable }, firma, { default: QRCode }] = await Promise.all([
    cargarPdf(),
    entrega.firma_base64 ? recortarFirma(entrega.firma_base64) : null,
    import('qrcode'),
  ]);
  const ancho = doc.internal.pageSize.getWidth();
  const alto = doc.internal.pageSize.getHeight();
  const M = 16;
  const folio = folioDe(entrega);

  let y = encabezado(
    doc, 'Registro de entrega de EPP y herramientas',
    'Ley 16.744 art. 68 · D.S. N° 594 art. 53 · Documento electrónico según Ley 19.799',
    [`Folio ${folio}`, diaHora(entrega.fecha_entrega)],
  );
  y = datosEnColumnas(doc, y, [
    ['Trabajador', entrega.trabajador_nombre], ['RUT', rutVisible(entrega.trabajador_rut)], ['Cargo', entrega.trabajador_cargo],
    ['Fecha y hora', diaHora(entrega.fecha_entrega)], ['Bodega', entrega.bodega_nombre], ['Entregado por', entrega.usuario_nombre],
  ]);

  autoTable(doc, {
    ...ESTILO_TABLA,
    startY: y,
    head: [['ELEMENTO', 'CÓDIGO', 'CANT.', 'TIPO']],
    body: (entrega.detalles || []).map((d) => [
      d.producto_nombre + (d.talla && d.talla !== 'N/A' ? ` · T${d.talla}` : ''),
      d.unidad_activo_codigo || d.producto_codigo, entero(d.cantidad), tipoDe(d),
    ]),
    columnStyles: { 0: { fontStyle: 'bold' }, 1: { cellWidth: 30 }, 2: { cellWidth: 16, halign: 'center' }, 3: { cellWidth: 62 } },
  });

  // Declaración, firma y QR van siempre juntos en la misma hoja.
  y = doc.lastAutoTable.finalY + 8;
  if (y + 84 > alto - 18) {
    doc.addPage();
    y = 20;
  }
  doc.setFillColor(246, 249, 253).roundedRect(M, y, ancho - M * 2, 17, 2, 2, 'F');
  doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(...TINTA);
  doc.text(doc.splitTextToSize('El trabajador declara recibir los elementos individualizados en buen estado, se compromete a usarlos correctamente y a devolver las herramientas prestadas en la fecha indicada.', ancho - M * 2 - 10), M + 5, y + 7);
  if (entrega.estado && entrega.estado !== 'COMPLETADA') {
    doc.setFont('helvetica', 'bold').setTextColor(190, 30, 30).text(`ENTREGA ${entrega.estado}`, M, y + 25);
  }

  const base = y + 55;
  const caja = { w: 92, h: 27 };
  if (firma) {
    const escala = Math.min(caja.w / firma.ancho, caja.h / firma.alto);
    doc.addImage(firma.src, 'PNG', M + (caja.w - firma.ancho * escala) / 2, base - 2 - firma.alto * escala, firma.ancho * escala, firma.alto * escala);
  } else {
    doc.setFont('helvetica', 'normal').setTextColor(...GRIS).text('Sin firma registrada', M, base - 4);
  }
  doc.setDrawColor(...TINTA).setLineWidth(0.3).line(M, base, M + 118, base);
  doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(...TINTA).text('Firma del trabajador', M, base + 5);
  if (firma) doc.setFont('helvetica', 'normal').setTextColor(...GRIS).text(`capturada en pantalla a las ${hora(entrega.fecha_entrega)}`, M + 34, base + 5);

  const qr = await QRCode.toDataURL(`${window.location.origin}/verificar/${entrega.id}/${entrega.huella}`, { margin: 0, width: 320 });
  doc.addImage(qr, 'PNG', ancho - M - 32, base - 29, 32, 32);
  doc.setFontSize(8).setTextColor(...GRIS).text('Escanee para verificar', ancho - M - 16, base + 7, { align: 'center' });

  doc.setFontSize(7.5);
  const evidencia = [
    entrega.observacion === 'Datos de demostración' ? 'DATOS DE DEMOSTRACIÓN: trabajador, entrega y firma ficticios' : null,
    entrega.latitud ? `Ubicación al firmar (GPS): ${Number(entrega.latitud).toFixed(5)}, ${Number(entrega.longitud).toFixed(5)}` : null,
    entrega.sincronizada_en ? `Registrado sin conexión · sincronizado ${cuando(entrega.sincronizada_en)} (${diaHora(entrega.sincronizada_en)})` : null,
    `Huella del documento (SHA-256): ${entrega.huella}`,
  ].filter(Boolean);
  evidencia.forEach((linea, i) => doc.text(linea, M, base + 16 + i * 4.5));

  pieDePagina(doc, `Folio ${folio}`);
  doc.save(`Comprobante_${folio}_${String(entrega.trabajador_nombre).replace(/\s+/g, '_')}.pdf`);
}
