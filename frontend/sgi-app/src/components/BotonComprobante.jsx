import { useState } from 'react';
import { FaFilePdf } from 'react-icons/fa';

import { descargarComprobante } from '../utils/comprobanteEntrega';

// Descarga el comprobante firmado de una entrega.
const BotonComprobante = ({ entrega, texto = 'PDF' }) => {
  const [estado, setEstado] = useState('listo'); // listo | generando | error

  const descargar = async () => {
    setEstado('generando');
    try {
      await descargarComprobante(entrega);
      setEstado('listo');
    } catch (err) {
      console.error(err);
      setEstado('error');
    }
  };

  return (
    <button
      type="button"
      className="btn-comprobante"
      onClick={descargar}
      disabled={estado === 'generando'}
      title={`Descargar comprobante firmado de la entrega #${entrega.id}`}
    >
      <FaFilePdf /> {{ listo: texto, generando: 'Generando…', error: 'Reintentar' }[estado]}
    </button>
  );
};

export default BotonComprobante;
