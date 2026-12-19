import { entero } from './numeros';

const AZUL = [15, 38, 71];
const GRIS = [95, 107, 125];
const TEXTO = [25, 32, 44];

// El recuadro de firma es mucho más ancho que el trazo: se recorta al trazo
// para que en el papel se vea del tamaño de una firma.
const recortarFirma = (src) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      const lienzo = document.createElement('canvas');
      lienzo.width = img.width;
      lienzo.height = img.height;
      const ctx = lienzo.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, img.width, img.height);

      let x1 = img.width, y1 = img.height, x2 = -1, y2 = -1;
      for (let y = 0; y < img.height; y += 1) {
        for (let x = 0; x < img.width; x += 1) {
          const i = (y * img.width + x) * 4;
          const esTrazo = data[i + 3] > 40 && data[i] + data[i + 1] + data[i + 2] < 700;
          if (esTrazo) {
            x1 = Math.min(x1, x); x2 = Math.max(x2, x);
            y1 = Math.min(y1, y); y2 = Math.max(y2, y);
          }
        }
      }
      if (x2 < 0) return resolve(null);

      const margen = 6;
      const ancho = x2 - x1 + 1 + margen * 2;
      const alto = y2 - y1 + 1 + margen * 2;
      const recorte = document.createElement('canvas');
      recorte.width = ancho;
      recorte.height = alto;
      recorte.getContext('2d').drawImage(img, x1 - margen, y1 - margen, ancho, alto, 0, 0, ancho, alto);
      return resolve({ src: recorte.toDataURL('image/png'), ancho, alto });
    };
    img.src = src;
  });

const fechaHora = (iso) =>
  new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const fechaCorta = (iso) => iso.split('-').reverse().join('-');

const observacionDe = (d) => {
  const notas = [];
  if (d.unidad_activo_codigo) notas.push(`Equipo ${d.unidad_activo_codigo}`);
  if (d.es_devolutivo) notas.push(d.devuelto ? 'Devuelto' : 'Se debe devolver');
  if (d.fecha_vencimiento_vida_util) notas.push(`Cambiar antes del ${fechaCorta(d.fecha_vencimiento_vida_util)}`);
  return notas.join(' · ') || '-';
};

/**
 * Comprobante de una entrega con la firma del trabajador: reemplaza el
 * formulario en papel. Recibe la entrega tal como la devuelve la API.
 */
export async function descargarComprobante(entrega) {
  // Bajo demanda: jsPDF pesa y la mayoría de las entregas no lo necesita.
  const [{ jsPDF }, { default: autoTable }, firma] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    entrega.firma_base64 ? recortarFirma(entrega.firma_base64) : null,
  ]);

  const doc = new jsPDF({ format: 'letter' });
  const ancho = doc.internal.pageSize.getWidth();
  const alto = doc.internal.pageSize.getHeight();
  const M = 18;
  const numero = String(entrega.id).padStart(6, '0');

  doc.setFillColor(...AZUL).rect(0, 0, ancho, 28, 'F');
  doc.setTextColor(255, 255, 255).setFont('helvetica', 'bold').setFontSize(15);
  doc.text('Comprobante de entrega de EPP y materiales', M, 13);
  doc.setFont('helvetica', 'normal').setFontSize(9).text('NexoFaena SGI · Control de pañol', M, 20);
  doc.setFont('helvetica', 'bold').setFontSize(13).text(`N° ${numero}`, ancho - M, 16, { align: 'right' });

  const datos = [
    ['Trabajador', entrega.trabajador_nombre],
    ['RUT', entrega.trabajador_rut],
    ['Cargo', entrega.trabajador_cargo || '-'],
    ['Fecha y hora', fechaHora(entrega.fecha_entrega)],
    ['Bodega', entrega.bodega_nombre],
    ['Entregado por', entrega.usuario_nombre],
  ];
  datos.forEach(([etiqueta, valor], i) => {
    const x = i < 3 ? M : ancho / 2 + 4;
    const y = 40 + (i % 3) * 11;
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...GRIS).text(etiqueta, x, y);
    doc.setFont('helvetica', 'bold').setFontSize(10.5).setTextColor(...TEXTO).text(String(valor ?? '-'), x, y + 5);
  });

  autoTable(doc, {
    startY: 76,
    margin: { left: M, right: M, bottom: 22 },
    head: [['Código', 'Producto', 'Cantidad', 'Observación']],
    body: (entrega.detalles || []).map((d) => [d.producto_codigo, d.producto_nombre, entero(d.cantidad), observacionDe(d)]),
    theme: 'grid',
    headStyles: { fillColor: AZUL, textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 9.5, cellPadding: 3, textColor: TEXTO, lineColor: [215, 221, 230] },
    columnStyles: { 0: { cellWidth: 28 }, 2: { cellWidth: 22, halign: 'center' }, 3: { cellWidth: 58 } },
  });

  // La declaración y la firma van siempre juntas en la misma hoja.
  let y = doc.lastAutoTable.finalY + 12;
  if (y + 62 > alto - 16) {
    doc.addPage();
    y = 24;
  }

  if (entrega.estado && entrega.estado !== 'COMPLETADA') {
    doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(190, 30, 30).text(`ENTREGA ${entrega.estado}`, ancho - M, y, { align: 'right' });
  }
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(...TEXTO);
  doc.text('Declaro haber recibido conforme los elementos detallados en este comprobante.', M, y);

  const cajaAncho = 80;
  const cajaAlto = 30;
  const base = y + 8 + cajaAlto;
  if (firma) {
    const escala = Math.min(cajaAncho / firma.ancho, cajaAlto / firma.alto);
    const w = firma.ancho * escala;
    const h = firma.alto * escala;
    doc.addImage(firma.src, 'PNG', M + (cajaAncho - w) / 2, base - h, w, h);
  } else {
    doc.setTextColor(...GRIS).text('Sin firma registrada', M + cajaAncho / 2, base - 4, { align: 'center' });
  }
  doc.setDrawColor(...GRIS).setLineWidth(0.3).line(M, base + 2, M + cajaAncho, base + 2);
  doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(...TEXTO).text(entrega.trabajador_nombre, M + cajaAncho / 2, base + 7, { align: 'center' });
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...GRIS).text(`RUT ${entrega.trabajador_rut} · Firma del trabajador`, M + cajaAncho / 2, base + 12, { align: 'center' });

  const paginas = doc.getNumberOfPages();
  for (let p = 1; p <= paginas; p += 1) {
    doc.setPage(p).setFontSize(7.5).setTextColor(...GRIS);
    doc.text(`Comprobante N° ${numero} · Descargado el ${fechaHora(new Date())}`, M, alto - 10);
    doc.text(`Página ${p} de ${paginas}`, ancho - M, alto - 10, { align: 'right' });
  }

  doc.save(`Comprobante_${numero}_${String(entrega.trabajador_nombre).replace(/\s+/g, '_')}.pdf`);
}
