import { diaHora } from './fechas';

export const TINTA = [20, 32, 50];
export const GRIS = [92, 107, 130];
export const LINEA = [222, 229, 239];

export const cargarPdf = async () => {
  // Bajo demanda: jsPDF pesa y la mayoría de las visitas no lo necesita.
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  return { doc: new jsPDF({ format: 'letter' }), autoTable };
};

// Encabezado común: marca a la izquierda, datos del documento a la derecha.
export const encabezado = (doc, titulo, bajada, derecha) => {
  const ancho = doc.internal.pageSize.getWidth();
  const M = 16;
  // Isotipo: hexágono con la N
  doc.setDrawColor(...TINTA).setLineWidth(0.9);
  doc.lines([[5.2, 3], [0, 6], [-5.2, 3], [-5.2, -3], [0, -6], [5.2, -3]], M + 5.4, 13, [1, 1], 'S', true);
  doc.setDrawColor(35, 112, 214).setLineWidth(1.2).lines([[0, -4.6], [4.2, 4.6], [0, -4.6]], M + 3.3, 21.3);
  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...TINTA).text('NexoFaena', M + 14, 18.5);
  doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...GRIS).text('SGI · PAÑOL', M + 14, 23);

  doc.setFontSize(9);
  derecha.forEach((texto, i) => {
    doc.setFont('helvetica', i === 0 ? 'bold' : 'normal').setTextColor(...(i === 0 ? TINTA : GRIS));
    doc.text(texto, ancho - M, 16 + i * 5, { align: 'right' });
  });

  doc.setFont('helvetica', 'bold').setFontSize(18).setTextColor(...TINTA).text(titulo, M, 39);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...GRIS).text(bajada, M, 45);
  doc.setDrawColor(...TINTA).setLineWidth(0.6).line(M, 49, ancho - M, 49);
  return 58;
};

// Pares etiqueta/valor en tres columnas. Devuelve la siguiente posición.
export const datosEnColumnas = (doc, y, datos) => {
  const paso = (doc.internal.pageSize.getWidth() - 32) / 3;
  datos.forEach(([etiqueta, valor], i) => {
    const x = 16 + (i % 3) * paso;
    const fila = y + Math.floor(i / 3) * 13;
    doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...GRIS).text(etiqueta.toUpperCase(), x, fila);
    doc.setFont('helvetica', 'bold').setFontSize(10.5).setTextColor(...TINTA).text(doc.splitTextToSize(String(valor || '-'), paso - 4)[0], x, fila + 5);
  });
  return y + Math.ceil(datos.length / 3) * 13 + 2;
};

export const pieDePagina = (doc, texto) => {
  const total = doc.getNumberOfPages();
  const alto = doc.internal.pageSize.getHeight();
  const ancho = doc.internal.pageSize.getWidth();
  for (let p = 1; p <= total; p += 1) {
    doc.setPage(p).setDrawColor(...LINEA).setLineWidth(0.3).line(16, alto - 16, ancho - 16, alto - 16);
    doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...GRIS);
    doc.text(`${texto} · Generado por NexoFaena SGI el ${diaHora(new Date())}`, 16, alto - 11);
    doc.text(`Página ${p} de ${total}`, ancho - 16, alto - 11, { align: 'right' });
  }
};

export const ESTILO_TABLA = {
  theme: 'grid',
  margin: { left: 16, right: 16, bottom: 22 },
  headStyles: { fillColor: [241, 245, 250], textColor: GRIS, fontStyle: 'bold', fontSize: 8 },
  styles: { fontSize: 9, cellPadding: 2.8, textColor: TINTA, lineColor: LINEA, lineWidth: 0.25, valign: 'middle' },
};

// El recuadro de firma es mucho más ancho que el trazo: se recorta al trazo
// para que en el papel se vea del tamaño de una firma.
export const recortarFirma = (src) =>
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
